# 原生工作台与终端交互契约

由 [CLAUDE.md](../CLAUDE.md) 拆出，修改原生工作台、终端首屏、工具盘、选中复制、粘贴图片或终端链接模块前必须完整阅读本文件。

## 原生工作台契约

完整设计见 [docs/local-workbench-design.md](docs/local-workbench-design.md)。工作台为主数据面，使用单控制通道复用的 `/ws/window-stream/:windowId` 二进制协议与「轨线 · Seam」多窗格渲染引擎（含 `scripts/tmux-patches/rich-pane.patch` 服务端 `@pane_kind`/`@pane_payload` 与 `TileRegistry` 富窗格混合排版）；布局结构、prefix、快捷键、copy-mode 仍以 tmux 为唯一权威，前端通过 `ControlPool` + `WindowStreamGateway` 增量同步并在各窗格内独立渲染。旧 `/ws/terminal/:paneId`（ConPTY / `attach-session` 路径）已冻结为仅限基础 SSH 与链接窗口的兼容回退通道，节点可通过 `ANYMUX_DISABLE_LEGACY_TERMINAL=1` 彻底关停。

- `ControlPool` 以单条持久化 control-mode 管道管理窗口内所有窗格的实时输出（二进制 `0x01`/`0x02`）与布局树变更，避免额外 attach-session 客户端重绘卡顿；普通 focus 切换不触发无关 reset，关闭页面标签不终止 tmux 窗格。
- `--panel-pty`（仅保留用于独立测试与运维工具）不作为网页工作台实时数据通道；前述 ConPTY 禁令及 Windows 客户端替换队列仍适用于冻结的旧 `/ws/terminal` 兼容回退路径，不能因此放宽。
- 原生握手应答通过 response 回到同一 PTY；用户 input 等恢复完成。快照验证实例和 pid，按完整 begin/end 边界与直播串行解析，不能以 capture-pane 文本或分块 reset 代替。
- Git 等焦点相关操作必须 context-request 即时查询真实 pid/tty；轮询缓存不能作为点击当刻的答案。viewId 只标识本地工具归属，不冒充 tmux windowId。
- `native_client_protocol` 检查运行中的 server。只更新二进制不代表旧 server 已升级；不得为了开启工作台结束现有任务。
- 终端与 API 的 SSH 转发使用独立物理连接；终端禁用 ControlMaster 复用。身份或证书改变时才整体失效，单条通道的迟到错误不能断开另一条健康通道。

## 终端首屏契约

打开一个窗口要尽快到稳定画面，最贵的是无谓的第二次 attach：Windows 上换尺寸就是换 tmux 客户端并清屏重画。所以：

- **先定尺寸，再开 socket。** 字体（见上）、WebGL 渲染器、右侧分窗占位都在 `connectTerminalWs` 之前定好。分窗恢复时立刻按保存的宽度占位（`_reserveDockSpace`），标签内容随后异步加载；保存为隐藏的分窗全程在 DOM 外构建，不得占位。`renderTerminal` 即使拿到已知窗格也要异步挂载，这样 `MsApp._mountTerminal` 同步设置分窗后，终端量到的才是最终宽度。
- **能不等就不等。** 工作区里已有目标窗格时直接挂载（`MsApp._knownPanes`），超过 `PANES_FRESH_MS` 或来自不完整读取的，在后台再核对一次；缺失或读取失败才阻塞查询。服务端挂载前的 `resolvePane` 不能省。
- **过时结果不落地。** `MsApp._routeGeneration` 每次路由递增，所有在 await 之后继续的路由入口（`_renderTerminal`、`refreshCurrentTerminal`、`server` 路由）都要校验，过时就不得写 DOM、`TerminalTarget`、`state` 或分窗。同一目标重复路由时如果 `isTerminalLive()` 就不重建。
- **工作区请求合并。** 路由和读取用 `refreshWorkspace(id, { shared: true })`；刚做完修改的调用方不能加 `shared`，那次进行中的读取可能早于修改。服务端 `getWorkspace` 同样单飞，`_mutate` 后作废。一次 `readSnapshot` 就读完整棵树和实例 ID；窗口缺窗格、读取失败都必须 `complete: false`，否则分窗和 block 的回收会误删。
- **取消一路到底。** 浏览器走了就不能再 attach：`attach-session -d` 会抢走当前画面。前端 `_cleanupTerminalResources` 关闭 pending socket 和重试定时器；`TerminalGateway.handle`、`attachBasicTerminal`、`TerminalManager.create` 和 Hub 的 `relayNodeUpgrade`、`proxyUpgrade` 都要在继续前检查 socket 还活着。升级中的 socket 要 `watchUpgradeSocket` 才能发现对端离开。
- **等待都有上限，但只限等待本身。** `Api.request` 默认读 45 秒、写 5 分钟，长传输不走它。`NodeLink` 的 `stallGuard` 分别限制排队、连接和等响应头；只有连接超时才判定转发已死并丢弃隧道，排队超时只取消那一个请求，开始传输后不限时。TLS 固定指纹和认证不因此放宽。终端 socket 收到任何帧后不得盲目重试。
- **一次失败的请求不能判隧道死刑。** 隧道一断，上面所有终端和下载都跟着断。健康探针 `NodeLink.info()` 失败后在新连接上再确认一次，还不通才 `reset`；只有这个只读探针重试，写请求和转发请求都不重试，401 和证书变化不需要第二次确认。凡是 `await` 之后要 `reset` 的地方都用 `_resetIfCurrent(tunnel, …)`，旧隧道的迟到结果不得影响新隧道。每次隧道失效 `logLinkLost` 记一行（时间、`serverId`、原因、错误码、退出码或信号），不写 URL、请求头、令牌、SSH 参数或 stderr。
- `plugins/terminal/client/js/terminal-trace.js` 记录每次打开的时间线（`TerminalTrace.enable()` 开启，`.last()` 读取），默认关闭，只存时间、网格和计数。`marks.stable` 是启发式，验收以真实界面截图和独立时序为准。

## 移动端工具盘交互契约

移动输入工具台 + 底部工具盘（drawer）在 `plugins/terminal/client/js/terminal.js` 的 `_createFabPanel` 和 `plugins/keypad/client/js/fab-drawer.js`（`keypad` 插件，关掉时终端没有工具盘）中实现；`.fab-tool` 保留为工具触发器的兼容类。修改时必须尊重以下约定：

- **软键盘与工具盘互斥**：xterm 的 `.xterm-helper-textarea` focus = 系统软键盘唤起的唯一信号。`document.addEventListener('focusin', ...)` 哨兵监听：drawer open 且 focus 命中 textarea 时自动 `toggleDrawer(false)`。不要引入绕过这个哨兵的 focus 调用。
- **iOS 手势上下文**：`term.focus()` 必须在用户 tap 的 touchend/click 回调里**直接同步调用**——塞进 `setTimeout` 会让 iOS Safari 判定非用户手势而拒绝唤起软键盘。
- **抽屉按键不退出**：工具盘里按键发送后 drawer 保持打开（像软键盘一样）。只有 ×、backdrop、或终端 focus 会关闭。不要在按键处理里加 `toggleDrawer(false)`。
- **不要恢复已删的 FAB popup 面板**：`.fab-panel` / `togglePanel` / `positionPanel` / `_startVoice` / `_stopVoice` 等已全部移除。“工具”按钮点击直接开 drawer，操作台在正常布局中占位，不能遮挡终端。

## 桌面端选中复制契约

`~/.tmux.conf` 是 `set -g mouse on`，所以 xterm 会把所有左键拖动转发给 tmux，并**关掉自己的本地选区**（`_selectionService.disable()`）。tmux 收到后再分流：进 copy-mode，**或**——如果 pane 里跑着抢鼠标的程序（claude/vim/htop/带 mouse 的 less）——直接把拖动透传给那个**程序**。程序的弱/无文本选择就是"选几个字符就断"的来源，**在原生终端里同样会断**（"tmux 内部异常时浏览器也异常"），因为这是 tmux 的路由，不是网页面板的问题。

两条选择路径，改动时不要混淆：

- **裸拖（plain drag）= tmux copy-mode / 或被 pane 内程序吃掉**：copy-mode 高亮是 tmux 服务端画的反显，松手 `MouseDragEnd1Pane send -X copy-selection-and-cancel` → OSC 52 → `lib/terminal.js` 的 `extractOsc52` 拦截 → 浏览器剪贴板。不要再并行调用 `pbcopy`，否则异步 pasteboard 写入可能在浏览器成功后把剪贴板覆盖为空。copy-mode 是**按 pane 隔离**的（拖到 pane 边界就停，是正确行为）。pane 跑抢鼠标程序时裸拖根本进不了 copy-mode。
- **修饰键拖动 = xterm 本地选区（绕开 tmux 和程序）**：靠 `macOptionClickForcesSelection`（`createTerminalInstance`）打开。**Mac 用 Option/Alt+拖动，Linux/Win 用 Shift+拖动**。这是原生终端里"按 Shift 绕过程序鼠标"的网页等价物，不受重绘/边缘/copy-mode 状态影响，但只覆盖可见视口（不含 tmux 滚动历史）。

不变量：

- **`macOptionClickForcesSelection` 只在 zoom/tab 模式开（`!nozoom`）**：tab 模式 xterm 只渲染单个 zoom 后的 pane，本地线性选区干净。**split（nozoom）模式必须关掉它**——此时网格里是整个窗口的所有 pane + 边框，xterm 的**线性选区不认 pane**，Option+拖动会越过 `│` 边框选到隔壁 pane（垃圾）。split 模式只能用 tmux 自己的按-pane copy-mode（裸拖 / 键盘 `prefix + [`）。
- **Mac 删不得**：Mac 上 xterm 的 `shouldForceSelection` 是 `altKey && macOptionClickForcesSelection`，没这选项 Mac 就再没有任何键能本地选区（**Shift 在 Mac 被忽略，还会把 SGR 按钮码 32→36 连 tmux 也不认**）。Linux/Win 用 Shift，该选项 no-op。`shouldColumnSelect` 在该选项开时会被 xterm 自动禁用，所以 Option+拖动是普通线性选区、不是矩形选区。
- **本地选区靠 `mouseup` 复制**：xterm 选区在 canvas 上、非 DOM 文本，Cmd/Ctrl+C 抓不到，所以 `connectTerminalWs` 里给 `term.element` 挂了 `mouseup` → `term.getSelection()` → `_copyToClipboard`。裸拖 / split 模式时 xterm 选区为空，所以**不会与 OSC 52 双重复制**，split 模式下自动失效。
- **mouseup 复制限桌面**（`window.innerWidth >= 768`）：移动端有自己的长按选择 + Copy 按钮 UI，不走这条。
- 别给 Mac 用户建议"按 Shift 选择"——那是 Linux/Win 的行为，Mac 上无效。任何平台/任何模式下最可靠的是键盘 copy-mode：`prefix + [` → `v` 选 → `y` 复制（按 pane，且走 OSC 52）。

## 终端粘贴图片契约

窗格里的 Claude Code / Codex 读的是窗格所在机器的剪贴板，不是浏览器的；⌘V 一张截图原来只到达一次空粘贴。`plugins/upload/client/js/terminal-upload.js`（`TerminalUpload`，旧终端和原生工作台共用）改为把图片传到窗格所在的机器（`/api/upload`），再把路径当作一次粘贴发给终端，两个 agent 都会把粘贴的图片路径变成附件。拖到终端上的文件同样处理。

- **在 xterm 之前截下。** 监听装在 `term.element` 的捕获阶段并 `stopImmediatePropagation`：漏给 xterm 就会多发一次空的 bracketed paste，agent 会去读它自己机器的剪贴板。
- **有文字就是文字。** 表格、文档复制时在文字旁边附一张选区图片，那次粘贴是文字；只有文字为空、或只是这些图片自己的文件名/路径/网址时（Finder 复制文件、浏览器“复制图片”）才按图片处理。
- **粘贴 `nativePath`，不粘贴 `path`。** Windows 上 `path` 是 MSYS 路径（`/tmp/…`），原生的 Claude Code 读不到，实测原样留成文字；`nativePath` 是正斜杠盘符路径（`C:/msys64/tmp/…`），实测成为 `[Image #1]`，MSYS shell 也认。老 Node 没有 `nativePath` 时才退回 `path`。
- **一次粘贴一个路径。** Claude Code 不会把一次粘贴里空格分开的几个 `C:/` 路径拆开；多张图片按顺序分别粘贴，中间带空格好让 shell 分开。文件名在页面上取成一个词（不含空格和 shell 字符），扩展名是 agent 认的 png/jpg/gif/webp，其它图片格式先转成 PNG。
- **上传期间终端换了就不粘贴。** 上传完成时终端已换窗格、窗口或断开，路径只复制到剪贴板并提示，不写进别的窗格。

## 终端链接契约

终端里的路径和网址有两个来源：程序自己标出的超链接（OSC 8），和页面从文字里识别的。文字识别在 `plugins/terminal/client/js/link-detect.js`（纯函数），跨行合并和 `registerLinkProvider` 在 `plugins/files/client/js/file-preview.js`，OSC 8 的服务端部分在 `lib/terminal/hyperlinks.js`；来由和证据见 `docs/known-issues.md` ENV-14。

- **OSC 8 优先，目标不靠猜。** 程序给出的地址写在链接的每个字符格上，怎么换行都不会断；xterm 先问它，再问页面的识别。`registerLinkProvider` 设置的 `linkHandler` 只开三种：http(s) 在点击里同步打开新标签，`file:` 和不带协议的路径进文件预览，其它协议只提示、不打开。屏幕上的文字是程序选的，悬停时要显示真实目标。
- **OSC 8 链接跨行时，其余行的下划线由页面画。** xterm 按行报告 OSC 8 链接，tmux 又给每行分配不同的 id，所以悬停时 xterm 只给指针所在的行画下划线。`_hyperlinkRows` 把“相同地址、上一行以它结尾、下一行以它开头”的行认作同一条链接，`_underlineRows` 在 `.xterm-screen` 上画其余行（面板的 xterm 总在备用屏里，xterm 的 decoration 在那里不显示，不能用）。它读的是 xterm 内部的提供者列表（`_core._linkProviderService`）：换 xterm 版本后找不到就只画一行，不得报错，也不要改成把多行范围交还给 xterm——那样下划线和可点击区域会连同缩进、行尾空白和隔壁窗格一起算进去。
- **`-T hyperlinks` 只加在面板自己的 tmux 客户端上。** tmux 不认识 xterm.js，不声明这个特性就把 OSC 8 全部丢掉。不要改成 server 的 `terminal-features`：那会连带改变别的终端。旧路径只在确认 tmux ≥ 3.4 后才带（更老的 tmux 不认 `-T`，带上就接不进去）；Windows 上替换客户端时同样要带，否则第一次改尺寸后链接就没了。基础模式用的是远端系统里的 tmux，不带。
- **`FORCE_HYPERLINK` 只在没设过时才设。** 用 `HYPERLINK_ENV_COMMAND` 那一条 `if-shell`，不要拆成“先读再写”，也不要无条件 `set-environment`：用户在 `~/.tmux.conf` 里设成 `0` 就是关闭它的办法。它只影响之后新开的窗格。
- **TUI 自己换的行按接缝判断。** 软换行和原有的严格规则（行满且接缝是 `/ - _ %`、或对齐的悬挂缩进）直接合并，不需要确认。`_looseSeam` 再看其余的硬换行：续行去掉缩进和边框后，必须有一个链接跨过接缝。强接缝有两种。**行满**：上一行到达了右边界（终端最后一列、贴着边框，或这段文字里最靠右且离终端右缘不超过 8 列），并且续行的头比路径前面的文字宽（Claude Code 这类排版器只断开一行放不下的词）。**放不下**：上一行停在断点上（`/` 后接字母、字母数字之间的 `-`），续行的第一段（到它自己的第一个断点为止）接在上一行后面会超出右边界（终端最后一列或边框内缘），而且续行的头不是一个普通单词；Codex 这类按 Unicode 断行规则换行的排版器就是这样断路径的，行并不顶到右边界。其余是**弱**接缝。
- **路径由文件系统裁决，网址只能看结构。** 路径在任何宽松接缝上都先问那台机器：合并后的路径存在就合并；不存在、而上下两行各自的那一段有一个存在，就不合并（误合并会弄坏一个本来能点的链接）；都不存在或问不到时，强接缝按结构合并，弱接缝不合并。网址没有任何东西可以校验，只在“行满”的强接缝上合并（以 `/` 结尾的网址本身常常就是完整的，“放不下”不算）；右边界是估计出来的（不是终端最后一列，也不贴边框）时，还要求续行的头像网址的后半段（含 `/ . - _ = ? & #` 或数字），`for`、`and` 这样的词不算。放宽这些条件之前先想清楚误合并。
- **校验只回答存在与否。** `/api/files/exists` 和其它文件接口用同一套根目录与敏感路径规则，范围之外的一律算不存在；不要让它返回更多信息。相对路径按链接所在窗格的目录解析，见下一条。答案只短暂缓存，不存在的更短：agent 刚提到的文件可能马上就被创建。老版本 Node 没有这个接口时算“问不到”。
- **相对路径按链接所在的窗格解析。** 终端显示整个 tmux 窗口时（旧终端的分屏模式、原生工作台），调用方给 `registerLinkProvider` 的 `options.panes` 返回该窗口的窗格布局（工作区 API 的 `geometry`）；校验存在、点击打开（包括程序标出的 OSC 8 文件链接）都用链接第一个格子所在的窗格，每个窗格分别校验。状态栏在上方时的行偏移从屏幕上读：哪个偏移能让最多的窗格边框落在横线上。布局和屏幕对不上（窗口被放大、看的是别的窗口、边框不是竖线），或格子落在边框上，就退回原来的做法：调用方给的窗格或 `resolvePaneId`。布局缓存 `LAYOUT_FRESH_MS`，终端尺寸变了就重新取。Tab 模式和手机只显示一个窗格，不传布局。
- **异步的回答只给 xterm 还在等的那次请求。** xterm 在指针移动和每次重绘时都会重新要这一行的链接；被新请求取代的旧请求不得再调用回调，否则旧行的链接会落到新行上。回答到达后重新读缓冲区再算，不沿用请求时的结果。
- **手机上点按不能等。** `hitTest` 是同步的（终端必须在手势里同步取得焦点），所以需要问文件系统的路径以 `unverified` 交给 `activateHit`，由它校验后再决定打开合并后的路径还是严格规则找到的那一段。手机上的点按只走文字识别，不读 OSC 8。
- **制表符边框（U+2500–259F）是路径和网址的终止符**：tmux 的窗格边框和 TUI 的方框都用它。
- **一行按竖线分段读。** 分屏时 tmux 把整个窗口画在一屏里，一行里是并排的几个窗格，TUI 的方框也一样。一行在竖线处（包括边框交汇处的 `├ ┤ ┬ ┴ ┼` 及粗线、双线变体）切成段，每段单独识别；跨行只接到下一行左右边界完全相同的那一段。横线开头的行（规则线、带标题的窗格边框）不接在上一行后面，两头都是横线的行也不往下接。没有竖线的行就是一段，和原来一样读。窗格边框用 ASCII `|`（`pane-border-lines simple`）或空格时认不出窗格。
- **分屏里 tmux 的折行没有软换行标记。** 只有占满整个终端宽度的窗格，tmux 才让终端自己折行；其余窗格在窗格右边缘断开，终端看到的是硬换行。所以“上一行写满到窗格边缘、下一行从窗格第一列开始”算强接缝，不管上一行从哪一列开始：路径照样先问文件系统（某一行自己是个文件就不合并），网址直接合并；下一行以汉字开头时不算。
- **跨行的链接在分段里按行交给 xterm。** xterm 把一个链接的范围当作从起点到终点之间的所有格子，跨行时会把隔壁窗格（或方框的边）算进下划线和可点区域，指针在隔壁窗格上也会打开这个链接。所以只要链接经过的某一行不是整行，就拆成每行一个链接，目标相同，悬停时其余行的下划线由 `_underlineRows` 画。
- 位置换算走 `_advanceCol`：宽字符是两格一个字符，BMP 之外的字符是一格两个字符，两种都不能按“一格一个字符”数。
