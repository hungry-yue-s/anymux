# 确定性交互图表参考（Tier 2 · `anymux viz`）

`anymux viz` 是 Anymux 内置的纯 ESM 零原生依赖可视化管线：输入结构化 JSON IR，自动完成确定性布局、仓库源码行号校验、零碰撞几何门禁与离线单文件 HTML 生成，原生适配 Anymux 12 套明暗/壁纸磨砂主题与 Presentation Bridge v2。

## 1. 标准工作流

```text
1. 选型并查 Schema: ANYMUX viz guide [type] --json
2. 采集代码事实:    ANYMUX viz extract --repo . [--scope <dir>] [--entry <path>] [--diff <range>] --json
3. 编写 IR JSON:    写入临时或草稿 JSON（如 .anymux/docs/<slug>.ir.json）
4. 三阶段门禁校验:  ANYMUX viz check <ir.json> --repo-root . --json
5. 构建并侧栏打开:  ANYMUX viz build <ir.json> --repo-root . --open [--pane %N] --json
6. 按需静态导出:    ANYMUX viz export <ir.json|file.html> -o <out.svg|out.png> --theme auto|light|dark
```

- 省略 `build` 的 `-o` 时，CLI 会自动通过 `/api/agent-docs/draft`（离线时本地回退）分配 `.anymux/docs/<slug>.viz.html`，面板顶部来源栏自动标记为「图表」（不进 git）。
- `check` 与 `build` 未通过三阶段门禁时返回非零退出码并附带修复建议（`code`/`path`/`message`/`hint`），**不会写入半成品 HTML**；按诊断微调 IR 后重跑即可。

## 2. 10 类图表选型路由

先看要表达什么，再选最贴切的类型（执行 `ANYMUX viz guide <type> --json` 获取完整字段、文本预算与零碰撞示例）：

| `type` | 适用表达 | 关键结构特征 |
| --- | --- | --- |
| `architecture` | 系统分层、服务/插件边界、网络与数据拓扑 | `groups` 分区套盒 + Sugiyama 分层布局 + 避障正交连线 |
| `workflow` | 业务流程、CI/CD 管道、审批与异常回退 | 突出 `guard` 校验节点与 `failure` 失败/降级分支 |
| `sequence` | 跨角色/跨进程请求时序与协议握手 | `lanes` 生命线、同步/异步/返回消息、`blocks`（`alt`/`loop`/`opt`） |
| `dataflow` | 数据流转、事件总线、ETL/状态管道 | 清晰呈现来源 → 转换 → 持久化/外部出口 |
| `lifecycle` | 状态机、对象生命周期与迁移守卫 | 状态节点 + 带守卫条件和异常转移的有向边 |
| `erd` | 数据库/存储实体与外键关系 | 实体 `fields`（`PK`/`FK`/`UK`）+ 连线 `cardinality` 基数 |
| `class` | 模块类层次、接口实现与组合依赖 | `fields` + `methods` 分区展示 |
| `tree` | 目录/组件/权限/依赖层级树 | 节点 `parentId` 构树，自顶向下层次展开 |
| `timeline` | 架构演进、发布里程碑与时间事件轴 | 按 `timestamp` / `startMs` 比例排布的时间轴 |
| `waterfall` | 请求链路耗时、启动阶段与构建瀑布 | 按 `startMs` + `durationMs` 绘制比例耗时条 |

## 3. 语义角色与画布预算

节点、分组与连线通过 6 个语义角色自动绑定 Anymux `--pp-*` 主题色，**不要手写死十六进制颜色**：

| `role` | 绑定令牌 | 典型用途 |
| --- | --- | --- |
| `primary` | `--pp-accent` | 核心主路径、关键服务、主控模块 |
| `storage` | `--pp-purple` | 数据库、缓存、持久化存储、状态文件 |
| `external` | `--pp-success` | 外部系统、第三方 API、客户端入口 |
| `guard` | `--pp-warning` | 鉴权、限流、校验门禁、人工审批闸门 |
| `failure` | `--pp-danger` | 报错路径、回滚、超时熔断、降级分支 |
| `neutral` | `--pp-muted` / `--pp-border` | 辅助组件、普通上下文节点 |

**竖屏侧栏方向与画布预算**：
- **默认竖向 `TB` 适配右侧分窗**：`architecture`、`workflow`（含 `lanes` 垂直泳道列）、`dataflow`、`lifecycle`、`class`、`tree` 默认 `meta.direction = "TB"`，使图形在 `360–560px` 窄侧栏中自顶向下自然展开；确需宽屏横向拓扑或横排对比时，再显式指定 `meta.direction = "LR"`。
- **保持单图紧凑、善用下钻**：`sequence` 参与者建议 `<= 4–5` 个（窄标签），`workflow` 泳道建议 `<= 3–4` 列；画布上的 `label` 保持简短，`sublabel` 写 1 行角色或职责，详细原理解释写进 `explanation`（窄屏点击节点时在底部 **Semantic Passport** 抽屉展示，上半画布仍保持可见）。
- **每张图讲清一条完整行为**：主体角色 + 关键守卫/失败路径 + 最终结果；系统过大时拆成总览图 + 子图，用 `href` / `drilldowns` 下钻。

## 4. 源码证据、Git 溯源与可选 GitNexus 互补

### 源码证据校验（`sources`）

为节点或连线挂上真实代码证据：

```json
{
  "id": "auth",
  "label": "Token 校验",
  "role": "guard",
  "explanation": "校验回环直连与登录令牌，隔离 node token。",
  "sources": [
    { "file": "lib/auth.js", "lines": [12, 48], "symbol": "tokenAuth" }
  ]
}
```

- 传入 `--repo-root <仓库>` 后，`viz check` / `viz build` 逐条校验文件严格位于仓库内（禁止 `..` 路径逃逸）、行号未超出文件实际总行数，并自动把当前 Git `commit`、校验时间写入 `meta.provenance`。
- 在 Anymux 侧栏预览中点击 Passport 里的 `SRC` 徽标，将经 Bridge v2 的 `open-source` 直接在宿主打开对应源码文件并定位行号。

### 代码事实采集与 GitNexus MCP 互补

- 默认用内置 `ANYMUX viz extract --repo . [--scope <dir>] [--entry <path>] [--diff <range>] --json` 获取文件清单、导出/导入依赖边、符号表及 `git diff` 变更文件，完全零外部依赖。
- 若当前会话已接入 **GitNexus MCP** 等代码知识图谱工具，可将其作为**可选互补信号**（例如查询跨包调用图、影响半径或符号引用），再用 `ANYMUX viz check --repo-root .` 做最终源码行号与几何核验；不要假设用户环境已安装 GitNexus。

## 5. PR Diff 变更标记

配合 `ANYMUX viz extract --diff <base>..<head>`，可在节点、分组或连线上标注 `change`：

- `added`（`--pp-success` 绿标）
- `modified`（`--pp-warning` 黄标）
- `removed`（`--pp-danger` 红标）
- `unchanged`（常规展示）

同时在 `meta` 中填入 `diffBase`、`diffHead`，Viewer 顶栏会自动激活 Diff 语义滤镜药丸，方便评审时聚焦变更节点及其上下游影响面。

## 6. 跨图下钻与只读交互（Bridge v2）

- **跨图下钻**：给节点配置 `href: "./auth-sequence.viz.html"` 或 `drilldowns: [{ "label": "查看握手时序", "href": "./auth-sequence.viz.html" }]`，在子图设置 `meta.parentHref: "./overview.viz.html"` 即可显示返回上一级按钮。下钻链接限定为同目录相对 `.html` / `.htm` / `.md` 路径。
- **内置只读交互**：
  - 拖拽平移、滚轮缩放、自适应居中、重置（`0`）、Mini-Radar 缩略图；
  - `/` 节点搜索高亮跳转、按语义角色与 Diff 状态的滤镜药丸；
  - 点击节点展开 **Semantic Passport** 抽屉（角色、说明、上下游可点跳转芯片、`SRC` 源码徽标、下钻链接、「发给终端」按钮）；
  - 上下游 Reach 闭包高亮与双节点有向 Route 寻路；
  - 连线流动动画默认 **Still（静止）**，可手动切换 Live，并尊重 `prefers-reduced-motion`；
  - 导出菜单：Export SVG（当前主题 / 双主题）、Export 2x PNG、Copy SVG、Copy PNG（导出产物自动剥离交互浮层并烘焙实时主题色）。
- **宿主联动与降级**：在 Anymux 内运行时自动隐藏内置明暗开关并随 `panel-theme-change` 无损换色，点击 `SRC`/下钻/「发给终端」/导出通过 `PanelPresentation.invoke` 由宿主安全执行；脱离 Anymux 在普通浏览器打开时自动显示明暗切换并退回本地 Blob 下载与 `<a>` 导航。
