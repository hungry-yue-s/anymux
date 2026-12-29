---
name: anymux-view
description: 在 Anymux 面板右侧分窗中以三层方式呈现长内容与可视化：Tier 1 富 Markdown 文档（表格、Callout、任务勾选写回、离线主题原生 Mermaid、草稿路径与入库提案），Tier 2 `anymux viz` 确定性交互图表（architecture/workflow/sequence/dataflow/lifecycle/erd/class/tree/timeline/waterfall 共 10 类，含源码证据、语义护照与 SVG/2x PNG 静态导出），以及 Tier 3 严格按需的结构化讲解页（Explainer）与自包含 HTML 的 `--pp-*` 主题与 Bridge v2 适配。回答预计超过一屏、用户提到「写成文档」「侧栏」「分窗」「画架构图/时序图/ERD/数据流/状态机」「做成一页」，或生成随面板配色的自包含 HTML 时使用。
---

# Anymux View (`anymux-view`)

此发现存根通过 `anymux` CLI 按需加载与当前版本匹配的操作指南与参考文档。

## 解析当前会话的 CLI 命令

选定一次可执行命令并在后续复用：

1. 若设置了 `ANYMUX_CLI_COMMAND`，直接使用其值。
2. 否则，若全局指令（`AGENTS.md` / `CLAUDE.md`）中给出了面板 CLI（形如 `node ".../bin/anymux.mjs"`），使用该精确命令。
3. 否则使用 `anymux`。

下面用 `ANYMUX` 代表该命令；不要静默切换到其它检出目录或发行版。

## 先加载操作指南

```text
ANYMUX skills get anymux-view
```

按任务类型按需加载专题参考：

```text
ANYMUX skills get anymux-view --references
ANYMUX skills get anymux-view --reference <name>
```

可用参考：
- `docs`：文档放置优先级、草稿入库判断、`anymux:` frontmatter 提案协议与 `git show` 交付边界
- `markdown`：面板原生富 Markdown 语法、勾选写回、离线主题原生 `beautiful-mermaid` 与安全白名单 HTML
- `diagrams`：`anymux viz` 完整流水线、10 类图表选型路由、源码行号校验、PR Diff 标记与跨图下钻
- `explainer`：8 块结构化 Explainer IR（严格按需，不主动推销）以及自定义 HTML `--pp-*` 主题与 Bridge v2 协议

操作工作区、tmux 窗格、多 Agent 编排或 Git worktree 请使用 `anymux` skill。
