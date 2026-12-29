## Anymux 视图与分窗

在 Anymux 面板的 tmux 窗格里工作时（`TMUX` 存在、以下命令可用），长内容与可视化直接输出到面板右侧分窗，不要整段刷在对话里。Anymux 命令：`{{anymux}}`。

- 三层呈现路由：默认用 **Tier 1 富 Markdown**（预计超一屏约 40 行、方案/设计/调研/评审/计划/对比/常规 Mermaid 图）；需要复杂架构、流程、时序、数据流、状态机、ERD、类图、树图、时间线或瀑布图时用 **Tier 2 `{{anymux}} viz`**（`guide`/`extract`/`check`/`build --open` 生成离线 `.viz.html`）；仅在用户明确要求「做成一页」「用页面讲」时才用 **Tier 3 Explainer** 或自定义 `--pp-*` 主题 HTML，不主动推销。简短回答、单条命令、代码改动本身及用户说「直接说」时留在对话里。
- 写在哪与怎么开：文档依次按用户指定路径 → 项目 `AGENTS.md`/`CLAUDE.md` 约定 → 当前 skill 规定位置（如 superpowers 的 `docs/superpowers/…`）→ `{{anymux}} doc path <主题>` 草稿（`.anymux/docs/`，不进 git）；写入后执行 `{{anymux}} open --dock <路径>`。图表 IR 用 `{{anymux}} viz build <ir.json> --repo-root <仓库> --open` 自动校验、落盘并打开。
- 来源窗格与容错：若报错提示来源窗格不可信或有歧义并给出候选 `--pane` 列表，按窗口名、标题或目录选出当前窗格加 `--pane %N` 重跑一次；其它面板不可用错误跳过打开、照常回答。
- 协作与可读性：对话里只写一行路径和三到五行要点；同一主题续写同一文件（先重读以保留用户的修改与勾选）；Markdown 可用 `> [!tip|warning][+-]`、`<details>`、`==高亮==`、`[^1]`、`- [ ]`、`` ```mermaid ``、`$...$`、`[[文档#标题]]`，普通文档避免混入原始 HTML/JSX 标签。按需查阅 `{{anymux}} skills get anymux-view --reference docs|markdown|diagrams|explainer`。
- 竖屏侧栏优先（360–560px 窄分窗）：写给右侧分窗的内容默认按竖屏排版：Markdown 表格控在 3–4 列内、多属性对比改分项小节或列表，Mermaid 默认用 `flowchart TD`；`{{anymux}} viz` 架构/流程/数据流/状态图默认竖向 `TB`（仅确需横排时显式写 `"direction": "LR"`）；自定义 HTML 必须单栏响应式、360px 宽无整页横向滚动条。
- 草稿放进项目、提交或推送之前，按 `anymux-view` skill（`--reference docs`）决定位置与是否先问用户。
- 一次代码任务完成且必要验证通过后，在最终交付前，每个实际仓库或 worktree 路径最多执行一次 `{{anymux}} git show <本次交付提交号> --background --repo <仓库或 worktree 路径>`，只登记最新待查看入口，不切换标签或替换正在阅读的提交。以一次用户请求为任务边界；中间提交、补丁重试、工作日志同步、纯文档任务不自动触发。使用实际提交号，不为预览重复提交；失败照常报告。用户明确要求查看时，执行不带 `--background` 的命令立即打开。
