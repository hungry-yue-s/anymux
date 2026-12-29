# CLAUDE.md

通用 Agent 工作流程（含任务完成后自动提交与推送）见 [AGENTS.md](AGENTS.md)，执行本文件时同样遵守。

## 一切皆插件

面板跑在 Cordis 插件内核上（与 DeepSeek Harness 同一内核，vendor 在 `vendor/cordis` 等）。没有手写的组装入口：`profiles/panel.yml` 列出插件，`bin/panel.js` 按它组装并启动（`--dump-config` 打印组装结果）。每个功能是 `plugins/<id>/`：`index.js` 是服务端接线，`client/` 是它的前端（`page.json` 声明页面上的脚本和样式），业务模块在 `lib/`。插件注册的一切（路由、定时器、监听器、页面上的脚本）随插件撤销。约定、Cordis 的使用陷阱、HTTP 管线、tmux server 的选择和插件表见 [docs/plugins.md](docs/plugins.md)；新功能写成插件，不要往别处加组装代码。`server/index.js` 只是给旧服务单元留的兼容入口。

## 服务管理

**严禁使用 systemd 以外的方式启停服务。**

- 重启：`systemctl --user restart anymux`
- 状态：`systemctl --user status anymux`
- 日志：`journalctl --user -u anymux -f`

禁止的操作：
- `kill` / `pkill` 进程后手动 `node bin/panel.js`（或旧的 `node server/index.js`）
- `nohup node bin/panel.js &`
- 任何绕过 systemd 的手动启动方式

原因：systemd service 配置了 TLS 证书、认证凭据、HTTP 跳转端口等环境变量。手动启动会丢失这些配置，导致 HTTPS 不可用、认证失效。

**静态文件改动不需要重启。** `ui` 插件挂载各插件的 `client/` 目录并组装主页面：HTML 每次都校验（`no-cache` + ETag），并在渲染时把本地 JS/CSS/字体 URL 改写成带内容哈希的 `?h=...`，这些 URL 可缓存一年。所以改 `plugins/*/client/` 下的文件后用户刷新浏览器即生效，不再需要手动改 `?v=`——只有改服务端代码（`plugins/*/index.js`、`lib/`、`kernel/`）或 `page.json`/`profiles/` 才需要 `systemctl --user restart`。动态加载的本地资源不经过改写，只走 `no-cache` 校验。

源码提交与运行版更新分别验证。服务可能从 `~/.local/share/anymux/releases/<版本>/` 等安装目录运行；先核对服务的工作目录，再验证实际页面加载的资源内容与哈希。只更新、提交或推送源码，不能据此宣称运行中的面板已生效。旧安装版的合并脚本与当前插件文件可能不同，应只移植所需静态补丁并保留可核对的备份，不为静态更新重启 tmux。

**终端字体按 unicode-range 切片。** 完整字体每个字重约 6 MB，页面不得预载或引用 `AnymuxMono-*.woff2`（它们只是 `scripts/build-font-subsets.mjs` 的输入）。首屏只预载核心片。字体和渲染器都在打开终端 socket 之前定好，attach 带的就是最终网格（`_mountTerminal` 的 `rendererReady`），不要改回首个输出之后再换字体：那会改变网格，在 Windows 上等于再 attach 一次并清屏。终端最多等核心片 `CORE_FONT_WAIT_MS`，超时后这次挂载保持系统等宽字体，核心片晚到也不自动切换（`_applyLateCoreFont`），要等下一次真实尺寸变化或下一次挂载才用上。中文和 Nerd 图标片由 `plugins/terminal/client/js/terminal-fonts.js` 按需加载：xterm 画在 canvas 上不会触发 unicode-range 加载，必须经 `TerminalFonts.ensure()`，切片到达后调用 `term.clearTextureAtlas()`。切片和 `plugins/terminal/client/css/terminal-fonts.css`、`plugins/terminal/client/js/terminal-fonts-data.js` 都是生成文件，只有源字体变化时才重新生成并提交。

**Windows** 上服务管理器是计划任务（`\anymux\anymux` 与 `\anymux\tmux-server`），统一经 `scripts/install-service.ps1` 操作：`restart` / `status` / `logs`（加 `-Tmux` 针对 tmux server）。同样禁止手动 `node bin/panel.js` 或直接 `Stop-Process` 后自行启动——AUTH/TLS/端口配置在 `%USERPROFILE%\.config\anymux\windows-service.json`，只由 `scripts/windows/run-panel.ps1` 注入。`restart -Tmux` 会结束 tmux server 和所有会话；只更新包装脚本 `run-tmux-server.ps1` 时用 `reload`，它不碰 tmux。

## 多服务器：Hub 与 Node

完整说明见 [docs/architecture.md](docs/architecture.md)。每份安装都是一个 Node，只管本机；浏览器所用的那份面板同时是 Hub，经 `/n/:serverId` 把机器相关的请求原样转给对应的 Node。

不变量：

- **本机免登录仅信任直接回环请求**：同时核对 TCP peer、回环 Host/真实端口及同源 Origin/Referer，拒绝转发头和跨站 Fetch Metadata；HTTP、WebSocket 与 `/n/` 共用规则。Node-only 始终要 token；`auth.trustLocal: false` 可关闭本机免登录。不要只凭 Host 或 X-Forwarded-For 认定本机。
- **Node 的 API 不带 serverId**（`/api/workspace`、`/api/metrics/*`、`/api/files/*`、`/ws/terminal/:paneId` 等）。要访问其它机器，一律走 Hub 的 `/n/:serverId`（`lib/hub/proxy.js`）；前端统一用 `Api.nodeUrl` / `Api.activeUrl` 拼路径，不要再写死 `/api/servers/:id/...` 这种按服务器分的机器接口。
- **对已装 Node 的机器，日常功能由 Node 本地执行**。SSH 用于 sftp 读取配对文件 `~/.config/anymux/node.json`，以及分别为 API 和终端维持独立的 `ssh -N -L` 端口转发（`lib/transport/ssh-connection.js`、`lib/hub/node-link.js`）。唯一的安装维护例外是用户显式触发的 `NodeInstaller`：完整 Node 安装，或固定的 Mosh 组件准备脚本；组件补装不打包替换应用、不重启服务。不得把此例外用于 Git、文件、监控或任意远程命令入口。
- **基础模式**（能 SSH 登录、没装面板，`lib/hub/basic/`）只提供工作区和终端。发往远端的只能是 `sh -s`（脚本走 stdin），或单个单词的 pty 命令（经 sftp 上传的脚本路径）；不要拼接带参数的远程命令行，因为 Windows OpenSSH 在 pty 模式下会把它拆碎。文件、监控等功能不要在基础模式里另写远程实现，那些功能的入口是“安装 Node”（`lib/hub/node-installer.js`、`scripts/remote/install-node.*`）。
- **只在 Hub 上处理、不转发的接口**：`/api/auth`、`/api/servers`、`/api/plugins`、`/api/managed-resources`、`/api/share`（`isRelayable` / `Api.isHubPath` 两处须一致）。
- **node token**（配对文件里的令牌）只能用来访问那台 Node 自己的 API。`/n/` 转发入口只接受可信本机直连或登录令牌，node token 即使来自回环连接也不能获得本机免登录权限，防止链式转发。
- HTTPS Node 按配对文件里的证书指纹固定，升级请求（WebSocket）也走同样的固定证书 agent（`pinnedAgent`）；不要退回 `rejectUnauthorized: false` 却不校验指纹。Node 在恢复的 TLS 会话上报告空证书：`pinnedAgent` 只缓存通过指纹的连接的会话，恢复成功即视为同一证书；不要换成 https.Agent 自带的会话缓存（它会缓存未校验的会话，恢复时又过不了指纹检查，进而重置整条链路）。
- **直连是可选的**（`transport.api` / `transport.terminal` = `direct`，默认 `ssh`）：只在 TLS + 指纹固定下进行，令牌不离开 Hub，检查通过才用，失败回到转发；直连失败不得重置 SSH 链路。配对和健康检查始终走 SSH。
- **Mosh 终端是可选实验**（`transport.terminal = 'mosh'`，见 docs/architecture.md）：`/api/mosh` 只认 node token 加 `x-anymux-hub-call`，转发时剥掉该头且不转发该路径，密钥不进浏览器和日志。Windows 上必须看到 `list-clients` 里出现该 mosh-server 的子进程才释放客户端启动队列，不得改回“CONNECT 后等固定时间”。结束进程前核对记录的身份（`lib/mosh/processes.js`），不凭历史 PID；Node 没确认清理干净时 Hub 不得回退到另一个 attach。由 Node 拉起的 tmux（mosh-server 的命令）必须删掉继承的 `TMUX`/`TMUX_PANE`。Windows 不作 Mosh 客户端（ENV-6）。

## 旧名兼容（tmux-web-panel → Anymux）

项目原名 tmux-web-panel（缩写 twp，原生 App 叫 Tmux Panel）。旧安装、未升级的 Hub/Node 和旧版原生 App 还带着旧名字，所以新代码**读两套名字、只写新名字**，对照表见 [docs/architecture.md](docs/architecture.md)「改名兼容」。不变量：

- 不得删除读旧名的兼容代码：`lib/legacy-names.js`（环境变量、目录）、`scripts/legacy-env.sh`、`x-twp-*` 请求头、`@twp-*` tmux 选项、`legacy-storage.js`、旧的托管标记和原生桥名。
- 应用目录一律经 `appDir()` / `anymux_dir` 取，不要再写死 `~/.config/anymux`：迁移没完成时旧目录才是真的。
- Windows 上旧目录只由 `install-service.ps1` 迁移（`Move-LegacyInstallation`），面板进程不碰：计划任务按路径引用设置文件，tmux 也占着旧目录里的日志。迁移只停旧 tmux 的包装脚本，不得结束 tmux。
- macOS 桌面版的旧安装继续用旧标签和 `/tmp/tmux-panel-*` socket 目录，不得替它改名。

## tmux server 守护与会话持久化

Linux 使用用户级 `tmux-server.service`，macOS 使用 `com.anymux.tmux-server.plist`；它们都由 `install-service.sh` 生成在用户服务目录中。这是为了让重启电脑后网页面板立刻能看到上次保存的会话。

工作链路：
1. 开机 → tmux companion service 跑 `tmux start-server`（macOS 为前台模式 `tmux -D`，Windows 为 `setsid -w tmux -D`）→ 加载 `~/.tmux.conf`
2. 面板服务启动，“会话保护”（`lib/session-protection/`）每 20 秒看一次 tmux：第一次看到某个 server 实例时，如果它没有会话或刚启动（2 分钟内），就用 `last` 快照自动恢复它还缺的 sessions/windows/panes，并在该 server 上记下 `@anymux-restored-at`（页面据此提示“已自动恢复”）
3. 面板每 5 分钟调用项目自带的 tmux-resurrect（`vendor/tmux-plugins/tmux-resurrect`）的 `save.sh` 保存；快照仍是 resurrect 标准格式，在 `~/.local/share/tmux/resurrect/`
4. 网页打开 → `lib/tmux.js` 的 `listSessions()` 跑 `tmux list-sessions`，看到所有 restored 会话

设置在每台服务器的“会话”页面（`/api/session-protection`，经 `/n/:serverId` 远程同样可用），存于 `~/.config/anymux/session-protection.json`。不用 tmux-continuum，也不需要往 `~/.tmux.conf` 加插件配置。

不变量：

- **部署必须使用 `vendor/tmux` 子模块构建的 tmux**：`install-service.sh install` 会调用 `scripts/build-tmux.sh`，原子部署到 `~/.local/share/anymux/bin/tmux`，不得退回系统 `PATH` 中的 tmux
  - Windows 同样构建 vendor 源码与项目补丁：`scripts/build-tmux-windows.ps1` 在 MSYS2 中构建，按内容哈希安装到不可变路径，避免覆盖运行中的 exe。DLL、cat、setsid 等从 MSYS2 根目录定位，不能按托管 tmux.exe 的父目录推断。`msysExecArgs` 必须传入真实 argv0 并启用 `MSYS=noglob`，否则路径引号或 `#{session_id}` 会被错误解释。pane 路径经 `toNativePath` 转换。
- **`~/.tmux.conf` 必须保留 `set -g exit-empty off`**：否则开机启动的空 server 等不到面板来恢复就自己退出了
- **不要在 `tmux-server.service` 里预创建会话**（如 `tmux new-session -d -s main`）：同名会话不会被恢复，启动超过 2 分钟后才看到的 server 也不再恢复
- **旧 `/ws/terminal` 的 Windows ConPTY 路径不得 resize 运行中的 tmux 客户端，也不得用 node-pty 的 `kill` 关闭它**：两者都可能带走整个 tmux server 和所有会话（`docs/known-issues.md` ENV-1）。尺寸变化走 `TerminalManager._setClientSize`（新客户端替换旧的），断开走 `_endClient`（只结束客户端进程），`conhost.exe` 由 `ConsoleReaper` 延后回收
- **Windows 上面板的 tmux 客户端一次只变更一个**：server 逐字节读新客户端的终端应答，这期间有客户端离开（别的会话的也算）就可能丢字节，剩下的会当按键进窗格（`docs/known-issues.md` ENV-3）。所以新接入和替换都排队经 `TerminalManager.whenClientCanStart` / `_inClientTurn`：确认旧客户端的进程已消失才启动，启动窗口内不结束别的客户端（`_endClient` 排队）。不要改回先启动新的、靠 `-d` 踢旧的；换 ConPTY DLL 也不是修复，实测同样漏。排队期间已取消的请求不得产生任何副作用。结束后超时仍活着就让接入失败并可重试（`TERMINAL_BUSY`，关闭码 1011），不并排启动；不要对同一个 pid 再结束一次（可能已被复用），只等 `onExit` 或确认 pid 已不存在。`onExit` 之后任何路径都不得再结束它
- **Windows 上被接管的连接立即失效，不等 `onExit`**：`onExit` 可能比进程消失晚约 1 秒，这段时间里旧 socket 的 resize 会反过来把会话抢回去。`_takeOver` / `_retire` 立刻把连接移出 `connections`、关闭 socket（接管用 1000，页面不再重连），`_leaving` 等待和 `onExit` 里的释放照常进行；消息入口先校验连接仍有效
- **客户端变更期间的输入留给下一个客户端**：网关的 `early`（接入前）和连接的 `heldInput`（从接受一次改变尺寸的 resize 起，到新客户端建立或尺寸改回）都只投递一次，总量受 `MAX_HELD_INPUT_BYTES` 限制，超过就以 1009 关闭并清空。不要把输入写给马上要结束的客户端。已经写入的，`_killClient` 按字节数等 server 读完（`INPUT_READ_*`，有上限）：这是尽力保护，不保证长粘贴，也不是 DA 问题的修复，不要拿它替代排队；没写过输入的客户端不等
- **Windows 上新窗格依赖 tmux 全局环境里的 `MSYS2_PATH_TYPE=inherit`**：没有它，MSYS2 登录 shell 会把 PATH 重置到最小集，窗格里找不到 claude、Node、Git（`docs/known-issues.md` ENV-2）。`run-tmux-server.ps1`、`lib/msys.js` 和会话保护的 `_applyOptions` 三处保证，不要去掉
- **Windows 上结束终端控制台要能证明没人在用**：`conhost.exe` 只能按 `pty.spawn` 的精确时间窗认领，不加余量（实测 30 个全部落在窗内）。进程里每个 `pty.spawn` 都必须经 `trackConsoleSpawn`（`lib/terminal/console-reaper.js`），它把时间窗记到 pty 退出；一个控制台还可能属于活着的 pty、或一个窗里不止一个控制台，就不结束。宁可漏清，不扩大窗口，也不要批量清理来历不明的 `conhost.exe`
- **环境问题要记录并由服务管理**：现象、证据和结论写进 `docs/known-issues.md`，检测和恢复做进服务，不靠人工救场。不要在默认 tmux server 上做接入、resize、断开实验。每条实验命令显式带 `tmux -S <私有 socket>` 或 `-L <唯一名称>`，并从实验及全部子进程环境移除 `TMUX` / `TMUX_PANE`；仅设置 `TMUX_TMPDIR` 不能隔离继承了 `TMUX` 的进程。清理前用同一组参数核对 `socket_path` 和 server PID 确实属于本次实验，无法确认归属就不结束。Windows 的绝对 tmux 路径会绕过 PATH 中的 shell 包装，不能把 POSIX 包装当作 Windows 隔离证明。
- **没有会话时绝不保存**：那次空快照会成为 `last`，下次重启就什么也恢复不了。`save.sh` 只能由 `SessionProtection` 在有会话时调用
- **`last` 不得停在空的或没写完的快照上**：保存时 tmux 不应答，`save.sh` 会写出空的或只有窗格的文件，并让 `last` 指向它（`docs/known-issues.md` ENV-13）。每次保存后和每个 server 实例第一次处理时，`repairLast` 把这样的 `last` 指回最近一份可用的快照（`isUsable`：有会话、有 `state` 行、至少有一行窗口）；`readLatest` 同样回退。不要去掉这两处，也不要改 vendored 的 `save.sh`
- **用户自己在 `~/.tmux.conf` 里加载了 tmux-resurrect（常见于 TPM + continuum）时，面板不自动保存和恢复**（`mode: 'external'`），只提供立即保存和找回会话，避免两套机制互相覆盖或重复恢复
- **从 Windows 的 Node 调 MSYS2 程序（tmux）必须用 `msysExecArgs`**（`lib/msys.js`）：Node 默认把 `"` 转义成 `\"`，MSYS 不认，布局字符串、带引号的命令或名字会被拆碎
- **`lib/tmux.js` 的 `listSessions()` 是只读**：不会自动创建/启动 tmux server。如果 server 不存在，网页就是空——这是设计意图，恢复责任在 companion service + 会话保护

排障：

- 启停 tmux server：`systemctl --user {start,stop,restart} tmux-server`
- 手动 `tmux kill-server` 后 unit 重启会拉起空 server，面板在下一次检查（≤20 秒）时自动恢复；也可以在“会话”页面的“找回会话”里按时间点恢复单个会话（作为新会话，不影响正在运行的）
- 只恢复窗口结构、目录，并按页面上勾选的程序重新打开（claude 用 `--continue`、codex 用 `resume --last` 接着上次的对话）；不恢复进程内存状态

## 交互与预览契约索引

为防止本文件超出规则加载上限而被截断，原生工作台、终端与分窗子系统的完整契约已拆入 `docs/`。修改对应模块前**必须先完整阅读相应契约文档**：

| 子系统 | 核心红线摘要 | 完整契约文档 |
| :--- | :--- | :--- |
| 原生工作台 | 单控制管道 `/ws/window-stream/:windowId` 复用；布局/快捷键以 tmux 为唯一权威；旧 `/ws/terminal` 冻结回退 | [terminal-interaction-contracts.md](docs/terminal-interaction-contracts.md#原生工作台契约) / [local-workbench-design.md](docs/local-workbench-design.md) |
| 终端首屏 | 先定尺寸与分窗占位再建连；路由按 `_routeGeneration` 防竞态；取消穿透至升级态；单飞读工作区 | [terminal-interaction-contracts.md](docs/terminal-interaction-contracts.md#终端首屏契约) |
| 移动端工具盘 | `.xterm-helper-textarea` focus 互斥关闭 drawer；`term.focus()` 须在点击回调同步调用 | [terminal-interaction-contracts.md](docs/terminal-interaction-contracts.md#移动端工具盘交互契约) |
| 桌面端选中复制 | 裸拖走 tmux copy-mode/OSC 52；`macOptionClickForcesSelection` 仅在 `!nozoom` 开，split 禁用 | [terminal-interaction-contracts.md](docs/terminal-interaction-contracts.md#桌面端选中复制契约) |
| 终端粘贴图片 | 捕获阶段截获防空 paste；粘贴 `nativePath`（Windows）且多图逐个分开粘贴 | [terminal-interaction-contracts.md](docs/terminal-interaction-contracts.md#终端粘贴图片契约) |
| 终端链接 | OSC 8 优先；跨行按 `_looseSeam` 与 `/api/files/exists` 裁决；分屏按竖线分段并用所在窗格 cwd | [terminal-interaction-contracts.md](docs/terminal-interaction-contracts.md#终端链接契约) |
| 文件预览与 Git 分窗 | Tab 按绝对路径去重；`FilePreview.blockDock` 统一托管右侧分窗；大 diff/长 Markdown 走懒渲染预算 | [dock-and-preview-contracts.md](docs/dock-and-preview-contracts.md#文件预览分窗契约) |
| Agent 文档分窗 | CLI 严格校验 `--pane`/唯一目录来源；只宣告新文件且不抢焦点；往窗格填字从不回车 | [dock-and-preview-contracts.md](docs/dock-and-preview-contracts.md#Agent-文档分窗契约) / [anymux-view.md](docs/anymux-view.md) |
