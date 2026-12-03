# macOS 原生终端数据面

原型使用 **SwiftTerm 1.20.0 + Metal**，用 Swift WebSocket 直连本机的二进制 `window-stream`。当前实验支持固定的单终端窗格，原生画布放在左侧，右侧继续运行完整的 WKWebView。启动前设置 `ANYMUX_NATIVE_TERMINAL` 才启用实验，窗口内可随时关闭原生画布。

## 渲染选型

实测环境为 Apple M5 Pro（arm64）、macOS 27.2.1（26B131）、Swift 6.3.3、Command Line Tools、macOS SDK 26.5。实验构建沿用 Anymux 的 arm64 macOS 13.5 部署目标。

| 方案 | 本机证据 | 集成代价 |
| --- | --- | --- |
| SwiftTerm 1.20.0 | arm64 SwiftPM target 编译通过。AppKit 自测确认 `setUseMetal(true)` 启用 Metal，签名应用带 shader 资源包，应用共 6.5 MiB | MIT。约 1.8 MiB 终端源码，主包通过一个固定版本集成。锁文件额外解析 ArgumentParser，终端 target 本身无该依赖 |
| libghostty-vt 1.0.2 | 用官方 XCFramework 的 macOS 静态库，通过 Swift 直接导入、链接、创建 80×24 VT、写入 ANSI 并释放。压缩包 7.5 MiB，全部 slice 展开 51 MiB，macOS 通用静态库 26 MiB，最小 arm64 探针 2.6 MiB | MIT。SwiftPM 可用带 checksum 的 `binaryTarget` 接入。它提供 VT 状态与渲染 API，仍需实现 AppKit 视图、字形绘制、键鼠与选区 |
| GhosttyKit | 对 Ghostty `5207048` 源树执行 `xcodebuild -list -project macos/Ghostty.xcodeproj`，CLT 报需要完整 Xcode。本机缺 Zig，完整 GhosttyKit 构建和产物大小未验证 | MIT。完整 Zig/GhosttyKit 与应用自带视图深度耦合，需维护预构建 XCFramework 或 Zig + Xcode 链 |
| 自研 Metal 网格 | `swiftc` 编译 89 KiB arm64 探针，CoreText 绘制四个字形，运行时编译 Metal kernel 合成 2×2 网格，GPU 回读验证字形与格底色。CLT 没有离线 `metal` 命令 | 无第三方依赖。需自行支持 VT、宽字符、组合字形、双缓冲、历史、选区、IME、链接、可访问性与 atlas 生命周期 |

SwiftTerm 已封装终端状态、字体测量、选区和 IME，适合先验证数据面。后续只有在基准确认 VT 解析或 renderer 成为瓶颈时，才值得拆成 libghostty-vt 与自有画布。探针可在 worktree 的 `.anymux/native-terminal/` 复跑。 [SwiftTerm Metal 文档](https://migueldeicaza.github.io/SwiftTerm/documentation/swiftterm/gpurendering/) · [Ghostty VT 安装与制品](https://lib.ghostty.org/vt/installing.html) · [Ghostty MIT 许可证](https://github.com/ghostty-org/ghostty/blob/main/LICENSE)

## 传输与实例边界

| 接入点 | 代价与适用范围 |
| --- | --- |
| Swift 经 `AnymuxTerminalHelper` 直连 tmux control-mode | 可少一层本机 WebSocket，但需复刻 `ControlProcess` 的结果/通知分流、`ControlPool` 的快照、暂停与输出积压恢复、尺寸/输入租约，以及身份校验。还需管理子进程和发现私有 socket 与补丁版本，本机实现天然与 Hub 的远程转发分开 |
| 本机二进制 `window-stream` | 复用 `lib/terminal/window-gateway.js` 和 `lib/terminal/control-pool.js`。原型没有改动服务端协议。今后可把同一协议接到 Hub 的 `/n/:serverId`，由现有 Node/SSH 链路转发，并补齐客户端登录凭据、证书固定和重连 |

`NativeTerminalConnection` 接受显式的 `ws://127.0.0.1:<port>/ws/window-stream/@N?instanceId=PID:START&sessionId=$N`，使用同源 Origin、拒绝转址和凭据参数。每次握手核对协议及 tmux 实例、会话、窗口，收到并应用完整的 `0x02` 快照或 `0x03` 分片组后开放输入。接收 `0x01` 后按应用字节数回 ACK。窗格/尺寸租约独立，原型在拥有尺寸租约时才发送 `resize-window`。AppKit 先裁剪旧网格，收到 tmux 发布的尺寸后才更新终端缓冲。实验使用独立窗口。把网页和原生客户端同时指向一个窗口时，新订阅可能按服务端租约成为输入或尺寸所有者。

本机无压缩由监听端决定。夹具明确关闭 `perMessageDeflate`，当前生产 WebSocket 配置仍由 `plugins/http/index.js` 管理。对比时须核对握手扩展，不能把 `ws:` 本身视为关闭了压缩。

## AppKit 与 WebKit 合成

当前切片用 `HSplitView` 拆分原生画布和 `PanelWebView`，两个区域各自接收事件。左侧保留顶部系统窗口区域，右侧沿用 `PanelTitlebarDragView`、`PanelBackgroundView`、`MaterialView` 与 WK 自己的模态框、Dock 和拖拽。原生端在 responder chain 内处理 Esc，未处理的取消动作由 `FullscreenEscapeGuard` 约束。单窗格内拖选后用 ⌘C 复制，⌘V 处理文本；OSC 8 的 HTTP(S) 链接走系统浏览器。右侧的文件、Git、浏览器等工具仍由 Web 工作台管理，它们的焦点来源独立于左侧实验窗格。

将来若把画布嵌入 Seam，建议由 Web 工作台继续管理布局树、分隔线拖拽、窗格焦点和工具上下文，Swift 用稳定的实例／窗口／窗格标识把每块终端画布挂到对应的内容矩形。矩形需随 resize、滚动、页面缩放、Dock 拖拽和标签切换更新，并受内容区裁剪。标题栏、菜单、浮层、Web 模态框出现时应撤掉对应画布的事件命中，关闭后再恢复。布局坐标从 Web 视口转 AppKit 点，Retina 像素换算留给 renderer。焦点变化由原生发送控制消息，关联工具时用服务端即时窗格上下文，避免异步操作错绑目标。

生产化时需把原生选区区分为 tmux 裸拖和 Option 本地选择。OSC 8 以单元格元数据优先，文件/相对路径交回现有 scoped 文件预览，保留来源窗格与目录校验。图片粘贴或拖入用 `TerminalUpload` 的上传分流与路径回执契约，使用发起时的 pane 和连接标识，切窗后将路径留在剪贴板。当前切片没有实现内嵌 Seam 画布、跨区模态、文件链接路由或图片上传。

## 可重复的延迟与刷屏基准

1. 用同一私有 patched tmux、同一字体/格子与同一显示器刷新率。用真实 `WindowStreamGateway` 的本机无压缩监听分别测原生和 xterm，Web 路径再加 TLS/压缩单独对照。每轮先等初始快照完成，固定是否可见、是否前台、是否有 Dock、行列数和输出字节数。
2. 用 raw-mode PTY 程序立即回显唯一 ASCII 序号。重复至少 500 次，输入间隔随机化避免锁到刷新周期。用同一单调时钟记录键事件、Socket 收到回显、VT 处理结束、实际帧呈现。Metal 用 drawable 的 presented handler/time 或 Instruments，Web 单靠 `requestAnimationFrame` 只可记录提交时点，两端的真实可见画面可用同一台外部高速摄像机核验。分别报告 p50、p95、p99 和丢失数。
3. 固定大小的 ANSI/Unicode 刷屏分别跑 30 秒，含普通滚动和 2026 同步输出全屏重绘，再加入持续 resize。记录有效输出 MiB/s、实际呈现帧数、帧间隔 p95、是否出现积压/快照恢复，以及应用／WebContent／Node 的 CPU、RSS 和 GPU 占用。对照结束后检查末尾序号与正文，防止把漏画当作高吞吐。当前已验证功能，尚未测量实际显示延迟或稳态帧率。

## 本地运行

先 `npm ci`，再在 worktree 根执行下列命令。夹具只运行真实 Gateway 和私有 tmux，并在回环临时端口提供测试网页。它直接读取已存在的 patched tmux 可执行文件，不安装组件。退出前会核对私有 socket 与 PID。

```sh
env -u TMUX -u TMUX_PANE \
  ANYMUX_CONTROL_TEST_TMUX="$HOME/.local/share/anymux/bin/tmux" \
  node test/helpers/native-terminal-fixture.mjs
```

使用夹具输出的两个 URL，在另一终端启动签名应用。单引号保留 `sessionId=$N` 的字面值。

```sh
ANYMUX_CODESIGN_IDENTITY="Anymux Dev" ANYMUX_BUNDLE_RUNTIME=0 bash scripts/build-macos-app.sh
codesign --verify --deep --strict dist/macos/Anymux.app

env -u TMUX -u TMUX_PANE \
  ANYMUX_URL='http://127.0.0.1:<port>/' \
  ANYMUX_NATIVE_TERMINAL='ws://127.0.0.1:<port>/ws/window-stream/@0?instanceId=<PID:START>&sessionId=$0' \
  dist/macos/Anymux.app/Contents/MacOS/Anymux
```

输入 `A` 时左侧应显示 `ECHO:41`。拉动中间分隔线时应看到新的 `GRID:列x行`。拖选并用 ⌘C 复制后可粘贴到右侧输入框，右侧按钮可打开 Web 模态框。退出应用或关闭左侧画布只释放实验连接。退出夹具会回收它自己的 tmux。

本机验收覆盖 Swift 二进制协议自测、真实 Gateway + 私有 tmux 的快照／UTF-8 输入／PTY resize，以及 AppKit 的 Metal 启用、键盘、选区和相邻 WKWebView 模态框。签名后的应用也连接了同一夹具，私有 PTY 回报了应用窗口请求的尺寸。验收页面使用夹具，真实右侧文档、Git 和浏览器的原生焦点联动仍待后续集成。

独立运行原生传输自测的命令如下。它需要一个刚启动、尚无其他连接的夹具。

```sh
swiftc -swift-version 6 -parse-as-library \
  macos/Anymux/Sources/Anymux/NativeTerminalWire.swift \
  macos/Anymux/Sources/Anymux/NativeTerminalConnection.swift \
  macos/Anymux/Tests/NativeTerminalStreamSmoke.swift -o .anymux/native-terminal-smoke
ANYMUX_NATIVE_TERMINAL='<夹具打印的 ws URL>' .anymux/native-terminal-smoke
```
