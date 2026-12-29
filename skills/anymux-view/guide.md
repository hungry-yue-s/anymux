# Anymux View 操作指南 (`anymux-view`)

Anymux 在用户当前终端右侧提供统一分窗，支持富 Markdown、确定性交互图表与自包含主题自适应 HTML；文件写入后自动刷新。把长内容与可视化直接放进右侧分窗，让用户边看边对话，不再在终端历史中翻找。

## 1. 三层呈现路由（先选对形态，再动手）

| 层级 | 载体与命令 | 适用场景 |
| --- | --- | --- |
| **Tier 1 · 富 Markdown**（默认首选） | `ANYMUX doc path <主题>` + 写文件 + `ANYMUX open --dock <路径>` | 预计超一屏（约 40 行）的方案、设计、调研、评审结论、计划清单、对比表、常规流程图/时序图（面板内置离线主题原生 `beautiful-mermaid`） |
| **Tier 2 · 确定性交互图表** | `ANYMUX viz guide/extract/check/build --open/export`（生成 `.viz.html`） | 复杂系统架构、跨模块调用、状态机、协议时序、数据库 ERD、类关系、层级树、演进时间线、耗时瀑布图、PR 变更影响面，或需要点击源码证据（`SRC`）、上下游追踪与静态 SVG/2x PNG 导出 |
| **Tier 3 · 结构化讲解页 / 自定义主题 HTML** | `ANYMUX viz build <explainer.json> --open`（生成 `.explainer.html`）或带 `<meta name="anymux-presentation" content="1">` 的自包含 HTML | **严格按需**：仅当用户明确说「做成一页」「用页面讲」「做讲解页/汇报页」或要求自定义交互网页时使用。**绝不主动推销或默认生成讲解页** |

**不写文档 / 不建页面的情况**：简短回答、单条命令、是或否、报错的几行结论；代码改动本身（代码已在文件中，需要时直接 `ANYMUX open --dock <代码文件>`）；用户说「直接说」「不要文档」。用户的明确偏好永远优先。

<!-- plugin-capability: markdown -->
> Tier 1 富 Markdown 可用 `> [!note|tip|important|warning|caution][+-]`、`<details><summary>`、`==高亮==`、`[^1]`、`- [ ]` 原子写回、离线主题原生 ```` ```mermaid ````、`$...$`/`$$...$$`、双链 `[[文档#标题]]`；普通草稿避免混入原始 HTML/JSX 排版标签以免退化为源码编辑。细则加载 `ANYMUX skills get anymux-view --reference markdown`。
<!-- /plugin-capability -->

## 2. 核心命令速查

| 命令 | 作用 |
| --- | --- |
| `ANYMUX doc path <主题> [--html]` | 打印草稿路径（项目内 `.anymux/docs/<主题>.md`，自动写入 `.git/info/exclude` 不改 `.gitignore`；项目外放数据目录）；只建目录不建文件 |
| `ANYMUX open --dock <路径>[#标题]` | 在用户当前窗口右侧打开；已打开则复用并激活，`#标题` 直达对应小节 |
| `ANYMUX open --background <路径>` | 后台加入标签但不切走当前视图（适合进度/日志等持续更新文件） |
| `ANYMUX open --dock <新路径> --replaces <草稿>` | 草稿入库后就地替换原标签 |
| `ANYMUX viz guide [type] [--json]` | 查看全部 11 种类型目录或单个类型的字段、文本预算与零碰撞示例 |
| `ANYMUX viz extract [--repo <dir>] [--scope <dir>] [--entry <path>] [--diff <range>] [--json]` | 零依赖提取仓库目录、导入导出、符号与 `git diff` 事实 |
| `ANYMUX viz check <ir.json> [--repo-root <dir>] [--json]` | 执行三阶段门禁（Schema/文本预算 → 源码行号校验 → 零碰撞几何检测），通过退出 0，失败退出 1 并输出修复提示 |
| `ANYMUX viz build <ir.json> [-o <out.html>] [--repo-root <dir>] [--open\|--background] [--pane %N] [--json]` | 校验、布局并生成单文件离线主题自适应 HTML；省略 `-o` 时自动申请草稿路径 `.anymux/docs/<slug>.viz.html`（或 `.explainer.html`），`--open` 自动进右侧分窗 |
| `ANYMUX viz export <ir.json\|file.html> -o <file.svg\|file.png> [--theme auto\|light\|dark] [--json]` | 导出烘焙主题色的纯净静态 SVG/PNG（剥离交互浮层） |
| `ANYMUX git show <提交号> [--background] [--repo <路径>]` | 打开或后台登记代码提交详情与 diff |

## 3. 打开、容错与协作纪律

- **来源窗格纠偏**：若 `open --dock`、`viz build --open` 或 `git show` 报错提示 `preview_source_ambiguous` / `preview_source_untrusted` 并列出候选 `--pane`，按窗口名、标题或目录选出当前窗格并加 `--pane %N` 重跑一次；其它面板不可用错误则跳过打开、照常回答，不反复重试。
- **不刷屏、保留用户修改**：对话中只给一行路径（说明已在右侧打开）和 3–5 行核心要点。同一主题继续改同一文件，不另建 v2；用户可能已在右侧编辑或勾选复选框，续写前必须重新读取文件以保留其改动。
- **代码交付 `git show` 边界**：一次代码任务完成且必要验证通过后，在最终交付前，每个实际仓库或 worktree 路径最多执行一次 `ANYMUX git show <本次交付提交号> --background --repo <仓库或 worktree 路径>`。以一次用户请求为任务边界；中间提交、补丁重试、工作日志同步、纯文档任务不自动触发。用户明确要求查看时不带 `--background` 立即打开。

## 4. 竖屏侧栏排版原则（360–560px 优先）

Anymux 文档预览默认停靠在终端右侧窄分窗（`.fp-dock`，常见宽度 `360px–560px`，最小 `320px`）。三层内容默认优先顺应竖屏阅读与单栏流式排布：

| 层级 | 默认策略 | 避免坑点 |
| --- | --- | --- |
| **Tier 1 · 富 Markdown** | 表格控在 **3–4 列短单元格**；Mermaid 默认 `flowchart TD`；标题简洁，长命令适度折行，长日志/JSON 进 `<details>` | 5 列以上宽对比表、多参与者宽横向 `flowchart LR` |
| **Tier 2 · `ANYMUX viz`** | 架构/流程（含泳道）/数据流/状态图/类图/树图 **默认 `TB` 竖向生长**；`<= 720px` 切为底部 Passport 抽屉，`<= 640px` 自动折叠雷达（随拖拽重适配） | 无必要写死 `"direction": "LR"` 导致竖窗缩放字太小；单图塞进太多并行分支（应拆 `drilldowns`） |
| **Tier 3 · Explainer / HTML** | 单栏垂直流、`<= 680px` 启用紧凑布局与自适应多列 KPI（`minmax(132px, 1fr)`）、工具条横滑、360px 宽零整页横向溢出 | 写死桌面宽多栏布局、大 `min-width` 撑出页面级横向溢出、全高侧边悬浮栏 |

## 5. 按需加载专题参考

根据任务加载对应参考（`ANYMUX skills get anymux-view --reference <name>`）：

| Reference | 什么时候加载 |
| --- | --- |
| `docs` | 判断文档放置优先级、草稿是否应放进项目、编写 `anymux:` frontmatter 入库提案、合并与 `--replaces` 替换 |
| `markdown` | 使用面板原生富 Markdown 增强语法（Callout、折叠块、高亮、脚注、勾选写回、离线 `beautiful-mermaid`、KaTeX、GitHub 安全白名单 HTML） |
| `diagrams` | 用 `ANYMUX viz` 构建 10 类确定性交互图表、源码证据与 Git 溯源、可选 GitNexus MCP 互补、PR Diff 标记与跨图下钻 |
| `explainer` | 用户明确要求「做成一页/讲解页」时的 8 块 Explainer IR，或手写自定义 HTML 接入 `<meta name="anymux-presentation" content="1">`、`--pp-*` 与 Bridge v2 |
