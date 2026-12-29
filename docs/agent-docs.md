# Agent 文档分窗（已升级为 Anymux View）

> **说明**：原 `agent-docs` 技能已升级并整合为 **[`anymux-view`](anymux-view.md)**，涵盖 Tier 1 富 Markdown 文档、Tier 2 `anymux viz` 10 类确定性交互图表、Tier 3 按需结构化讲解页（Explainer）以及 `--pp-*` 主题与 Presentation Bridge v2。完整说明请参阅 **[docs/anymux-view.md](anymux-view.md)**。

## 兼容保留项

服务端插件（`plugins/agent-docs`）与以下 Node API 路径保持不变，以确保既有 CLI、远程节点与管理中心平滑过渡：

| 接口 | 调用方 | 说明 |
| --- | --- | --- |
| `POST /api/agent-docs/draft` | CLI（node token） | `{cwd, name, ext}` → `{path, nativePath, project, inProject, excluded, exists}`；`anymux doc path` 与 `anymux viz build` 均复用此接口 |
| `GET /api/agent-docs/info` | 页面 | `?path&paneId` → `{path, doc: {kind, label, owner, open, proposal} \| null}`；支持识别 `draft`、`diagram`、`explainer`、`spec`、`plan`、`progress` |
| `POST /api/agent-docs/reply` | 页面（同源） | `{paneId, text}`，单行 ≤2000 字、绝不回车 |
| `POST /api/agent-docs/prefill` | 页面（同源） | 安全预填至来源窗格、绝不回车 |

旧技能名与旧全局指令标记的自动无损迁移：
- `anymux skills get agent-docs`、`--reference html-theme`、`--reference markdown-syntax` 继续作为兼容别名工作并发出弃用警告。
- 管理中心与 `anymux skills install` / `update` 采用后继优先迁移：先确认 `anymux-view` 链接可读再清理归属本安装的旧 `agent-docs` 软链，并在备份后把 `<!-- >>> anymux agent-docs >>> -->` 原地升级为 `<!-- >>> anymux anymux-view >>> -->`。

详细架构、命令与安全边界见 **[docs/anymux-view.md](anymux-view.md)**。
