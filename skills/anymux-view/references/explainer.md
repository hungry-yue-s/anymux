# 结构化讲解页（Tier 3）与自包含 HTML 主题 / Bridge v2 协议

本参考涵盖两部分：
1. **结构化 Explainer（Tier 3）**：用 8 块语义 IR 生成一页讲清的只读交互页面；
2. **自定义 HTML 主题与 Bridge v2 协议**：当需要手写自包含 HTML 报告/工具页时，如何接入 Anymux 的 `--pp-*` 主题、`native-glass` 光学规范与宿主 Bridge v2。

---

## 一、结构化 Explainer（严格按需）

> **克制原则（必须遵守）**：默认**不生成、不主动推销** Explainer！普通问答、评审或画架构图后，不要附带「要不要我帮你做成一页讲解页？」之类的推销语。只有在用户明确要求「做成一页」「用页面讲」「做讲解页」「整理成一页汇报」时才使用。

### 8 块语义结构（`type: "explainer"`）

运行 `ANYMUX viz guide explainer --json` 查看精确 Schema 与完整示例。顶层结论卡 + 7 类结构化面板构成 8 个语义块：

1. **顶层 `verdict`（结论锚点，必填）**：`{ summary, reasons?: string[], scope?: string[], tone?: 'info'|'success'|'warning'|'danger' }` — 一眼看清核心判断与适用范围。
2. **`diagram` 面板**：内嵌完整 Tier 2 图表 IR `spec`（或引用 `ref`），同页原生渲染为可缩放/可搜/可点 Passport 的交互图，**无嵌套 iframe**。
3. **`comparison` 面板**：多方案对比表，单元格支持 `good` / `caution` / `bad` 语义徽标。
4. **`metrics` 面板**：关键数值与 KPI 指标卡片。
5. **`steps` 面板**：编号执行步骤或验收检查清单。
6. **`diff-summary` 面板**：变更文件列表卡，支持点击 `SRC` 跳转源码。
7. **`callout` 面板**：`info` / `warning` / `danger` / `open-question` 提醒、边界或待决策问题。
8. **`evidence` 面板**：可折叠代码片段、命令回执与源码证据（带可点击 `SRC` 徽标）。

构建并打开：

```text
ANYMUX viz build explainer.json --repo-root . --open --json
```

省略 `-o` 时自动落盘到 `.anymux/docs/<slug>.explainer.html`，顶部来源栏自动标记为「讲解页」（不进 git）。

---

## 二、自定义自包含 HTML 的主题适配与 Bridge v2

当任务确实适合手写自包含 HTML（不引用相对路径外部 CDN 或框架）时，按以下协议让页面跟随 Anymux 配色并安全联动宿主。

### 1. 声明接入

在自包含 HTML 的 `<head>` 中加入：

```html
<meta name="anymux-presentation" content="1">
```

若是可视化视图，可附带视图种类标记：

```html
<meta name="anymux-view-kind" content="diagram"> <!-- 或 explainer -->
```

### 2. `--pp-*` 语义 CSS 变量

预览引擎会在首屏脚本执行前注入当前面板主题的 CSS 变量，并在用户切换 12 套主题（或自定义主题）时实时更新，不刷新页面、不丢交互状态：

| 变量 | 语义 |
| --- | --- |
| `--pp-bg` | 实色背景，适合图表等需要固定底色的区域 |
| `--pp-page-bg` | 当前容器的页面背景；桌面透明分栏中透出宿主，弹窗和普通浏览器中为实色 |
| `--pp-surface` / `--pp-surface-alt` | 内容表面 / 次级表面 |
| `--pp-glass-surface` | 可选的玻璃表面轻染色；不支持原生玻璃时退回实色表面 |
| `--pp-fg` / `--pp-muted` | 正文 / 次级文字 |
| `--pp-border` | 可见边界 |
| `--pp-accent` / `--pp-accent-fg` | 强调色 / 强调底色上的文字 |
| `--pp-success` / `--pp-warning` / `--pp-danger` | 成功 / 提醒 / 错误 |
| `--pp-purple` | 补充色 |

基础写法（提供 fallback，使原文件脱离面板仍可清晰阅读）：

```css
:root { color-scheme: light dark; }
body {
  background: var(--pp-page-bg, var(--pp-bg, Canvas));
  color: var(--pp-fg, CanvasText);
}
a { color: var(--pp-accent, LinkText); }
```

### 3. `native-glass` 与壁纸可读性规范

`window.PanelPresentation?.getTheme()` 与 `document` 的 `panel-theme-change` 事件（`event.detail` 为 `{ version, themeId, colorScheme, tokens, appearance, capabilities }`）提供当前外观信息：

- `appearance` 包含 `material`（`solid` / `native-glass`）、`transparency`（0–50）和 `glassIntensity`（0–100），变更时同样触发 `panel-theme-change`。
- 页面外层使用 `--pp-page-bg`，侧栏/工具栏可按需选用 `--pp-glass-surface` 或实色表面。
- **宿主已经实现窗口毛玻璃**：**禁止**再按滑块值叠加整页 `opacity`、半透明文字或全页 `backdrop-filter`；文字必须保持不透明。
- 图表节点卡与数据密集区域必须使用高对比实色表面（例如 `--pp-surface` 或 `color-mix(in srgb, var(--pp-surface) 94%, var(--pp-bg))`），防止壁纸透底影响可读性。
- Canvas 等将颜色固化到像素的渲染层：首绘时读取当前变量或 `getTheme()`，并在 `panel-theme-change` 中仅重绘颜色、保留缩放/选中/输入状态。

### 4. Presentation Bridge v2（`window.PanelPresentation`）

在 Anymux 预览宿主（含 `srcdoc` 与 `/p/:grantId/*` 本地/远程站点预览）中，受控 iframe 始终保持沙盒隔离（**不开启 `allow-same-origin`**），同时提供只读/受控的 Bridge v2 能力：

```js
const pp = window.PanelPresentation;
if (pp && typeof pp.hasCapability === 'function' && pp.hasCapability('open-source')) {
  pp.invoke('open-source', { path: 'lib/auth.js', line: 12, endLine: 48 });
}
```

| 动作 (`action`) | 参数 (`payload`) | 宿主行为与安全边界 |
| --- | --- | --- |
| `open-source` | `{ path, line?, endLine? }` | 相对项目根路径（禁止 `..` 逃逸与 `.git/` 内部文件），在宿主打开源码并定位行号 |
| `open-sibling` | `{ href, fragment? }` | 仅允许同目录相对 `.html` / `.htm` / `.md`（禁止 `/`、`..`、`javascript:`/`http:`），在右侧分窗打开关联文档/子图 |
| `prefill-terminal` | `{ text }` | 单行 ≤2000 字符、不含控制字符与前导 `-`；只填进来源终端输入框，**绝不自动回车** |
| `export-artifact` | `{ filename, mime, payload, mode }` | 仅允许 `image/svg+xml` 或 `image/png`（≤10MB），`mode` 为 `'download'` 或 `'copy'`；由宿主执行安全下载或系统剪贴板写入 |

**降级规则**：在普通浏览器独立打开时 `window.PanelPresentation` 不存在或 `hasCapability(...)` 为 `false`，代码必须干净回退到普通 `<a href>`、Blob 下载或 `navigator.clipboard`，不得抛错。

### 5. 竖屏侧栏响应式规范（360–560px 优先）

Anymux 分窗典型宽度为 `360px–560px`（最小 `320px`）：

- **Explainer IR 撰写约束**：`comparison` 表格控在 `<= 3–4` 列、表头与单元格简短；`metrics` 指标卡标签简洁（窄屏自动 2 列排布，避免长标签把数值挤换行）；内嵌 `diagram` 默认使用 `direction: "TB"`。
- **自定义 HTML 单栏流式优先**：默认按窄侧栏可用（`360–560px` 零整页横向滚动条）设计，不要假设 `1200px` 桌面全宽。
- **自适应网格与局部滚动**：卡片网格使用 `repeat(auto-fit, minmax(min(100%, 220px), 1fr))`（或小指标卡 `132px`），禁止写死固定宽多栏、`min-width > 300px` 或固定宽侧边浮层；代码块与宽表格用容器内部 `overflow-x: auto`。
- **窄屏空间收紧（`@media (max-width: 680px)`）**：缩减页面外边距至 `12px–16px`、标题用 `clamp()` 避免折行占满半屏；多标签/滤镜栏设为单行 `overflow-x: auto` 横滑；辅助详情优先做底部抽屉或 `<details>`，不与主视图争抢水平宽度。

### 6. 设计自由与验证

- 这是一份颜色与宿主通信协议，不是版式模板。可自由决定排版、信息架构、字体、间距与组件。
- 用户要求独立视觉风格时优先满足用户；品牌色、领域约定色和语义数据色可按需保留，并配合文字或形状确保无障碍辨识。
- 不要把当前某套主题色写死成唯一配色，不要在 Anymux 面板内接管主题选择器（在 `window.PanelPresentation` 存在时应隐藏自定义明暗切换按钮）。

[可选示例](../assets/example.html) 展示了 `--pp-*`、`native-glass`、`panel-theme-change` 与 Bridge v2 `hasCapability`/`invoke` 的最小接入方式。
