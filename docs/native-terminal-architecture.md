# macOS 原生 Metal 终端

Anymux 的 macOS 应用可以在现有 Seam 布局内渲染原生终端。设置菜单中的 **原生 Metal 终端渲染** 会记住选择。切换时用同一个 tmux 窗口的快照恢复画布，Web 页面和右侧 Dock 保留当前实例。首装使用 xterm。SwiftTerm 1.20.0 是目前通过多窗格实测的原生引擎。

## 布局、输入与工具

每个活动窗口通过一条 Swift WebSocket 接收二进制 `window-stream`。`NativeTerminalWindowWire` 在核对 tmux 实例、会话和窗口后，按 pane number 分发快照、快照分片和实时 VT 字节。SwiftTerm 直接解析并绘制，Swift 按已消费字节确认流量。按键在输入租约和快照状态允许时直接进入 Swift socket。远端窗格使用相同的帧格式。

Web 仍负责会话、Seam 树、尺寸取舍、分隔线、工具 Dock 和接管按钮。原生窗格只创建 Web 占位节点。Swift 接收视口矩形、舞台裁剪、可见性和遮挡位置，在 WKWebView 之上放置独立的 AppKit 画布。分隔线拖动先改变裁剪范围，待 tmux 确认网格后再调整终端缓冲。原生画布通过 AppKit responder 处理输入法，点按后把窗格标识交回 Web 发出既有焦点与工具上下文事件。菜单与浮层按遮挡矩形让出绘制和命中，Web 模态框打开时让出完整终端区。

SwiftTerm 的鼠标模式服务于 tmux。Option 拖动切换本地选区，支持本地复制。OSC 8 交回 Web 识别目标，HTTP(S) 交给系统浏览器，文件路径走既有 scoped FilePreview。拖入文件或粘贴图片时，Web 的 TerminalUpload 校验原始 pane 与连接，目标切换后把上传路径留在剪贴板。颜色和字号由 Web 主题更新，Metal 默认背景可以透出 WebKit 和 PanelBackgroundView 的玻璃效果。AppKit 使用系统已注册的等宽字体，Web 专用字体格式缺失时用系统等宽字体。

## 连接与隔离

方案 1 的回环监听默认是 `127.0.0.1:7682`，该监听关闭 WebSocket 压缩。原生窗格复用当前页面来源，HTTPS 或 Hub 地址由既有 Web 控制面选择。Swift 接受同源的 `/ws/window-stream/@N` 和 `/n/:serverId/ws/window-stream/@N`，复用 WK 的目标 Cookie 或 Web 传入的 token。回环 HTTPS 使用已配置的证书固定，其他 HTTPS 按系统信任验证。连接拒绝重定向。Web 沿用断线重连、接管与快照流程。

验收使用私有 patched tmux、随机回环端口、一次性 HTTPS 证书和私有 Hub/Node。私有 Hub 经过实际的 NodeLink 认证、证书固定与 WebSocket 代理，测试中的端口转发对端在同一台 Mac。测试程序核对 tmux socket 和 PID 后回收夹具。选择随机端口可以与运行中的 7681、7682 监听并行运行。

## 渲染器选型

| 引擎 | 本机验证与取舍 |
| --- | --- |
| SwiftTerm 1.20.0 | 固定 SwiftPM 版本，AppKit 负责键鼠、IME 和选区，Metal 负责出图。arm64 构建、资源包、签名与双窗格实际输出通过。MIT，约 1.8 MiB 终端源码 |
| libghostty-vt | 官方 1.0.2 XCFramework 在 Apple M5 Pro 上通过 Swift 导入、链接、创建 VT 和写入 ANSI。Zig 0.17.1 也从源码 `5207048` 构建出 1.0.3 arm64，动态库约 2.1 MiB、静态库约 12 MiB。MIT，需要另外接入 AppKit、渲染和输入 |
| GhosttyKit | Swift 与 Zig 工具就绪，完整 macOS 构建依赖 Xcode。当前安装为 CLT，待 `/Applications/Xcode.app` 可用后测完整渲染器 |
| 自研 Metal 网格 | CoreText 字形与 2×2 Metal 着色网格已通过 GPU 像素回读。要自行承担 VT、字形与选区等兼容面 |

引擎接在 `NativeTerminalSurfaceProtocol` 下。GhosttyKit 对比需使用同一套窗口流数据、相同窗口矩形、字体与采样程序。在 Ghostty checkout 内构建时可指定 `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer`，并用 `zig build -Doptimize=ReleaseFast -Demit-macos-app=true` 验证完整工具链。当前分支以已实际通过集成的 SwiftTerm Metal 提供原生模式。[SwiftTerm Metal](https://migueldeicaza.github.io/SwiftTerm/documentation/swiftterm/gpurendering/) · [Ghostty VT 工具链](https://lib.ghostty.org/vt/installing.html)

## 复现验收和基准

```sh
env -u TMUX -u TMUX_PANE node test/helpers/verify-native-terminal-workbench.mjs
ANYMUX_CODESIGN_IDENTITY='Anymux Dev' ANYMUX_BUNDLE_RUNTIME=0 bash scripts/build-macos-app.sh
codesign --verify --deep --strict dist/macos/Anymux.app
ANYMUX_CODESIGN_IDENTITY='Anymux Dev' bash scripts/test-native-terminal-surface.sh
env -u TMUX -u TMUX_PANE node test/helpers/run-native-terminal-benchmark.mjs metal xterm-loopback xterm-https metal-hub
ANYMUX_BENCHMARK_INTERACTION_SMOKE=1 ANYMUX_BENCHMARK_SAMPLES=5 ANYMUX_BENCHMARK_BURST_MS=2500 \
  env -u TMUX -u TMUX_PANE node test/helpers/run-native-terminal-benchmark.mjs metal
```

基准对每条链路启动同一个签名应用和一个全新的双窗格夹具。程序向本次应用 PID 注入按键，私有 tmux 内的 raw-mode 程序转换为 ANSI 色块。用同一个单调时钟计算按键注入到 ScreenCaptureKit 捕获的可见帧。持续输出混合 ANSI、Unicode 和 DEC 2026 同步重绘，并连续调整应用窗口尺寸。判定依据包括实际颜色、末尾文本、压缩扩展、网格变化及快照计数。

最终签名包（可执行文件 SHA-256 前缀 `2bd0d29e118f`）另通过双窗格交互验收。点按第二个 Metal 画布时，Web 激活态与 `workbench-focus-changed` 的工具来源都切到第二窗格，真实输入只到达该窗格。`⌘K` 打开命令面板时，ScreenCaptureKit 验证后方终端色块被遮挡。关闭面板后可点回第一窗格继续输入。输入法组合与提交、选区、OSC 8、粘贴、透明度和鼠标穿透由 SwiftTerm 表面测试覆盖。上传目标锁定、FilePreview 来源和运行时渲染器切换由 Web 自动化测试覆盖。

### Apple M5 Pro 实测

macOS 27.2.1（26B131），Swift 6.3.3，arm64 macOS 13.5 部署目标。四条链路都使用 SHA-256 前缀 `7c845566ae62` 的签名应用，分别执行 500 次随机间隔按键和 30 秒刷屏。帧率指捕获到画面实际变化的帧。吞吐是服务端送入窗口流的 VT 字节。

| 链路 | p50 / p95 / p99（ms） | 漏回显 | 30 秒 MiB/s | 变化帧/s | 帧间隔 p95（ms） | 网格数 / 恢复快照 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Metal · 本机无压缩 | 20.06 / 29.97 / 36.54 | 0 / 500 | 0.657 | 56.2 | 32.14 | 15 / 0 |
| Metal · 私有 HTTPS Hub → Node | 19.63 / 28.85 / 37.10 | 0 / 500 | 0.652 | 50.2 | 32.99 | 15 / 0 |
| WKWebView + xterm WebGL · 本机无压缩 | 25.53 / 35.85 / 40.00 | 0 / 500 | 0.643 | 58.2 | 30.02 | 15 / 0 |
| WKWebView + xterm WebGL · HTTPS/deflate | 26.09 / 35.56 / 42.61 | 0 / 500 | 0.646 | 57.9 | 30.00 | 15 / 0 |

| 链路 | 应用主进程 CPU / 峰值 RSS | 私有 tmux CPU / 峰值 RSS | 设备 GPU 均值 |
| --- | ---: | ---: | ---: |
| Metal · 本机 | 29.6% / 165.9 MiB | 6.0% / 7.0 MiB | 58.3% |
| Metal · Hub | 32.2% / 166.9 MiB | 6.4% / 6.9 MiB | 57.3% |
| xterm WebGL · 本机 | 8.1% / 117.0 MiB | 7.5% / 7.0 MiB | 56.7% |
| xterm WebGL · HTTPS | 7.3% / 99.3 MiB | 7.2% / 8.3 MiB | 54.9% |

本机 Metal 的输入延迟 p50 比同条件 xterm 低 5.47 ms，xterm 的变化帧率高 2.0 帧/s。CPU 以单核为 100%，应用主进程数字不含 WebKit 辅助进程。GPU 是整机采样。截图确认两窗格分开绘制，主窗格显示最终 ANSI 色块与 Unicode 标记，tmux 最终捕获保留逐字节文本。两项 xterm 对照另核对了实际视口缓冲。
