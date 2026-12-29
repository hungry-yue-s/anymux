# Anymux 视图与可视化（`anymux-view`）

`anymux-view` 统一替代原有的 `agent-docs` 技能，为终端内的任何 CLI Agent（Claude、Codex、Qoder、DeepSeek Harness、Gemini CLI 等）提供三层右侧分窗呈现能力：

1. **Tier 1 · 富 Markdown 文档（默认）**：方案、设计、调研、评审结论、计划清单、对比表与离线主题原生 `beautiful-mermaid` 图表；支持勾选写回、划词批注/引用、草稿路径与入库提案，规则针对 `360–560px` 右侧竖屏分窗做了排版约束（`<= 3–4` 列表格、默认 `flowchart TD`）。
2. **Tier 2 · 确定性交互图表（`anymux viz`）**：纯 ESM 零原生依赖管线，支持 10 类图表（`architecture`、`workflow`、`sequence`、`dataflow`、`lifecycle`、`erd`、`class`、`tree`、`timeline`、`waterfall`），默认采用竖向 `TB` 布局（含垂直泳道列，保留显式 `LR` 覆盖），内置三阶段门禁（Schema 与文本预算 → 仓库源码行号校验 → 纯数学零碰撞几何门禁），产出单文件离线 `.viz.html`，自动跟随 Anymux 12 套明暗/壁纸磨砂主题；窄屏侧栏下自动切换为底部 Passport 抽屉、单行滑动滤镜栏与默认折叠雷达缩略图，同时保留源码跳转与静态 SVG/2x PNG 导出。
3. **Tier 3 · 结构化讲解页（Explainer，严格按需）与自定义主题 HTML**：仅在用户明确要求「做成一页」「用页面讲」时生成 8 块语义 `.explainer.html`（顶层结论 + 内嵌交互图表/对比表/指标/步骤/Diff/提示/证据，无嵌套 iframe，窄屏下 2 列紧凑 KPI 与不撑破宽度表格），或按 `<meta name="anymux-presentation" content="1">` + `--pp-*` + Presentation Bridge v2 协议编写单栏响应式自包含 HTML。

## 组成

| 部分 | 位置 | 作用 |
| --- | --- | --- |
| skill `anymux-view` | `skills/anymux-view/{SKILL.md,guide.md,references/*,assets/example.html}` | 三层呈现路由、文档放置与入库提案、富 Markdown、10 类图表与 Explainer/HTML 协议 |
| 常驻规则 | `skills/anymux-view/instructions.md` | 写进各 Agent 全局指令的一小段（约 12 行）；`{{anymux}}` 在安装时替换为实际 CLI 命令 |
| 可视化引擎 | `lib/viz/*` | Schema、10 类确定性布局、三阶段校验门禁、轻量代码与 Diff 提取、主题自适应 SVG/Viewer/Explainer 渲染与导出 |
| CLI | `bin/anymux.mjs` | `anymux doc path`、`anymux open --dock/--background/--replaces`、`anymux viz guide/extract/check/build/export`、`anymux git show` |
| 宿主桥接与预览 | `plugins/files/client/js/panel-presentation.js`、`lib/api/html-preview.js`、`plugins/files/client/js/beautiful-mermaid-adapter.js` | `--pp-*` 主题与 `native-glass` 注入、Presentation Bridge v2（`open-source`/`open-sibling`/`prefill-terminal`/`export-artifact`）、Markdown 离线 `beautiful-mermaid` |
| 文档服务端与侧栏 | `plugins/agent-docs`、`lib/agent-docs/`、`lib/api/agent-docs.js`、`FilePreview.openDocked` | `/api/agent-docs/*` 接口、草稿目录与 `diagram`/`explainer`/`draft` 分类、往窗格填字（不回车）、自动发现新文件 |

## 安装与从 `agent-docs` 无损迁移

在 **设置 → 管理中心 → Anymux 视图与可视化（文档 · 图表 · 主题适配）** 中可一键为全部或单个 Agent 安装/更新/移除，也可通过 CLI 运行 `anymux skills install` / `anymux skills update`：

| Agent | Skill 链接 | 常驻规则写在 |
| --- | --- | --- |
| Universal | `~/.agents/skills/anymux-view` | —（仅 Skill） |
| Claude | `~/.claude/skills/anymux-view` | `~/.claude/CLAUDE.md` |
| Codex | `~/.codex/skills/anymux-view` | `~/.codex/AGENTS.md` |
| Qoder | `~/.qoder/skills/anymux-view` | `~/.qoder/AGENTS.md` |
| DeepSeek Harness | `~/.dsh/skills/anymux-view` | `~/.dsh/AGENTS.md` |
| Gemini | `~/.gemini/skills/anymux-view` | —（仅 Skill） |

面板启动时若带有 `AGENTS_HOME`、`CODEX_HOME`、`CLAUDE_CONFIG_DIR`、`QODER_CONFIG_DIR`、`DSH_HOME` 或 `GEMINI_CLI_HOME`，会遵循这些变量并自动去重指向同一物理目录的目标。

### 旧版无缝兼容与迁移

- **Skill 符号链接**：`lib/skills/catalog.js` 采用后继优先（successor-first）策略。启动自动修复或点击安装/更新时，先创建并校验 `anymux-view` 链接可读，再清理本安装归属的旧 `agent-docs`、`anymux-presentation`、`panel-presentation` 软链；若目标路径为个人自定义目录则拒绝覆盖并保留旧链不动。
- **全局指令标记**：常驻规则使用 `<!-- >>> anymux anymux-view >>> -->` 与 `<!-- <<< anymux anymux-view <<< -->`。当检测到旧标记 `<!-- >>> anymux agent-docs >>> -->` 时，管理中心会显示「可更新」，点击更新会在先写入备份（`backups/`）后原地替换为新标记块；移除操作可清理任一版本标记块；若标记损坏或新旧混杂则报冲突并拒绝覆写。
- **CLI 读取别名**：`anymux skills get agent-docs`、`anymux skills get anymux-presentation`、`--reference html-theme`（映射至 `explainer`）和 `--reference markdown-syntax`（映射至 `markdown`）继续可用并发出弃用警告。

## `anymux viz` 命令行接口

```bash
anymux viz guide [type] [--json]
anymux viz extract [--repo <dir>] [--scope <dir>] [--entry <path>] [--diff <range>] [--max-files <n>] [--json]
anymux viz check <ir.json> [--repo-root <dir>] [--json]
anymux viz build <ir.json> [-o <out.html>] [--repo-root <dir>] [--open|--background] [--pane %N] [--json]
anymux viz export <ir.json|file.html> -o <file.svg|file.png> [--theme auto|light|dark] [--json]
```

- `build` 省略 `-o` 时优先经 `/api/agent-docs/draft` 分配草稿路径（离线时回退至 `.anymux/docs/<slug>.viz.html` 或 `.explainer.html`）；传入 `--open` / `--background` 会复用与 `anymux open --dock` 相同的来源窗格校验与分窗打开逻辑。
- 生成的 HTML 均注入 `<meta name="anymux-presentation" content="1">` 和 `<meta name="anymux-view-kind" content="diagram|explainer">`，离线可独立浏览，在面板内自动随主题与原生磨砂外观实时更新。

## 文档放置、自动发现与顶部提示栏

文档放置按以下优先级取第一条适用：
1. 用户本次指定的路径；
2. 项目 `AGENTS.md` / `CLAUDE.md` 点名的规则；
3. 正在使用的 skill 自身目录（如 superpowers 的 `docs/superpowers/specs/`、`docs/superpowers/plans/`、`.superpowers/sdd/*/progress.md`）；
4. `anymux doc path <主题>` 分配的草稿（`<项目>/.anymux/docs/<主题>.md`，只写入 `.git/info/exclude` 而不修改 `.gitignore`；项目在预览根外时放到面板数据目录）。

Node 端 watcher（`lib/agent-docs/profiles.js`）自动识别新出现的文档与可视化产物：

| 文件模式 | 类型 (`kind`) | 显示标签 | 默认打开方式 |
| --- | --- | --- | --- |
| `.anymux/docs/*.viz.html`、`*.diagram.html` | `diagram` | 图表 | 切到它 |
| `.anymux/docs/*.explainer.html` | `explainer` | 讲解页 | 切到它 |
| `.anymux/docs/*.md`、`*.html` | `draft` | 草稿 | 切到它 |
| `docs/superpowers/specs/*.md` | `spec` | 设计 | 切到它 |
| `docs/superpowers/plans/*.md` | `plan` | 计划 | 切到它 |
| `.superpowers/sdd/*/progress.md` | `progress` | 进度 | 只加标签 |

草稿顶部若包含 `anymux:` frontmatter 提案，侧栏顶部提示栏会提供「确认 / 改位置… / 保持草稿」按钮，点击后经 `POST /api/agent-docs/reply` 把答复填进来源窗格（**绝不自动回车**）。

## 服务端与宿主接口

`/api/agent-docs/*` 路由继续保持向后兼容，经 Hub `/n/:serverId` 同样适用于远程节点：

| 接口 | 调用方 | 说明 |
| --- | --- | --- |
| `POST /api/open` | CLI（node token） | 支持 `placement: 'dock'`、`activate`、`replaces`、`fragment`、`kind`、`owner` |
| `POST /api/agent-docs/draft` | CLI（node token） | `{cwd, name, ext}` → `{path, nativePath, project, inProject, excluded, exists}` |
| `GET /api/agent-docs/info` | 页面 | `?path&paneId` → `{path, doc: {kind, label, owner, open, proposal} \| null}` |
| `POST /api/agent-docs/reply` | 页面（同源） | `{paneId, text}`，单行、≤2000 字符、拒绝控制字符与前导 `-`、绝不回车 |
| `POST /api/agent-docs/prefill` | 页面（同源） | 多行安全预填（≤16 KiB，转义 ESC、绝不回车） |
| `POST /api/git/open` | CLI（node token） | `{path, paneId, commit, activate}` 打开或后台登记提交预览 |

管理中心路由（仅 Hub 本地）：
- `POST /api/managed-resources/skills/anymux-view/:target/{install,uninstall}`（旧名 `agent-docs`/`anymux-presentation` 返回 400 并提示迁移到 `anymux-view`）
- `POST /api/managed-resources/instructions/:target/{install,uninstall}`（`target` 为 `codex`、`claude`、`qoder`、`dsh` 或 `all`）

### Presentation Bridge v2 安全边界

预览 iframe 始终保持沙盒隔离（**不加 `allow-same-origin`**）。宿主以 `WeakMap` 绑定 `frame -> { filePath, baseDir, projectRoot, paneId, source }`，校验 `event.source === frame.contentWindow`，且绝不信任 iframe 传入的 `paneId` 或越界路径，仅放行 4 个白名单动作：`open-source`、`open-sibling`、`prefill-terminal`、`export-artifact`。
