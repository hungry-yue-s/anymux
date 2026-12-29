import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import zlib from 'node:zlib';
import { JSDOM } from 'jsdom';

import {
  DARK_FALLBACK_TOKENS,
  LIGHT_FALLBACK_TOKENS,
  PP_TOKEN_KEYS,
  SEMANTIC_ROLES,
  buildCanonicalSvgStyle,
  buildLiveSvgCss,
  buildPresentationMetaTags,
  buildThemeCss,
  mixHex,
  resolveThemePalette,
} from '../../lib/viz/theme.js';
import {
  inlineSvgThemeVariables,
  renderSceneSvg,
  sanitizeSvgForExport,
  wrapTextLines,
} from '../../lib/viz/svg-renderer.js';
import {
  buildViewerClientScript,
  buildViewerCss,
  compactCss,
  renderDiagramHtml,
  sanitizeHref,
} from '../../lib/viz/viewer-runtime.js';
import { buildExplainerCss, renderExplainerHtml } from '../../lib/viz/explainer.js';
import {
  buildChromeRasterizerArgs,
  buildChromeRasterizerWrapperHtml,
  buildViz,
  exportViz,
  extractPrimarySvgFromHtml,
  guideViz,
} from '../../lib/viz/index.js';

const panelPresentationEngine = readFileSync('plugins/files/client/js/panel-presentation.js', 'utf8');
const anymuxThemesScript = readFileSync('plugins/ui/client/js/theme.js', 'utf8');

const openWindows = [];
const tempDirs = [];

afterEach(async () => {
  openWindows.splice(0).forEach((w) => w.close());
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

function createArchitectureScene() {
  return {
    kind: 'architecture',
    title: 'Anymux 请求与呈现架构',
    subtitle: '含分组域、语义角色、变更标注与源码证据',
    meta: {
      parentHref: './overview.explainer.html#arch',
      direction: 'LR',
      diffBase: 'main',
      diffHead: 'feat/viz',
      provenance: { commit: 'a1b2c3d4e5f6', verifiedAt: '2026-12-29T07:00:00Z' },
    },
    width: 920,
    height: 440,
    groups: [
      { id: 'g-host', label: '宿主控制面', role: 'primary', x: 30, y: 30, width: 520, height: 320, depth: 0, change: 'unchanged' },
      { id: 'g-store', label: '持久层', role: 'storage', x: 600, y: 30, width: 280, height: 320, depth: 0, change: 'added' },
    ],
    nodes: [
      {
        id: 'gateway',
        label: 'HTML 预览网关',
        sublabel: 'sandbox + bridge v2',
        role: 'primary',
        kind: 'service',
        x: 60, y: 80, width: 190, height: 74,
        groupId: 'g-host',
        explanation: '校验路径并注入主题桥，确保不暴露同源凭据。',
        sources: [{ file: 'lib/api/html-preview.js', lines: [220, 295], symbol: 'injectPresentationBridge' }],
        drilldowns: [{ label: '查看桥接时序', href: './bridge.viz.html#seq' }],
        change: 'modified',
        metrics: [{ label: 'TTL', value: '30m' }],
      },
      {
        id: 'guard',
        label: '路径与协议守卫',
        sublabel: 'reject traversal',
        role: 'guard',
        kind: 'guard',
        x: 310, y: 80, width: 190, height: 74,
        groupId: 'g-host',
        explanation: '阻止越权路径、危险协议与非法 MIME。',
        sources: [{ file: 'lib/api/html-preview.js', lines: [106, 145] }],
        change: 'unchanged',
      },
      {
        id: 'reject',
        label: '403 拒绝响应',
        sublabel: 'plain text CSP',
        role: 'failure',
        kind: 'error',
        x: 310, y: 220, width: 190, height: 68,
        groupId: 'g-host',
        explanation: '遇到非法路径时直接返回纯文本 403。',
        change: 'unchanged',
      },
      {
        id: 'grant-db',
        label: 'Grant LRU 存储',
        sublabel: '内存临时授权',
        role: 'storage',
        kind: 'database',
        x: 640, y: 80, width: 200, height: 74,
        groupId: 'g-store',
        explanation: '按 LRU 管理预览授权句柄。',
        change: 'added',
      },
      {
        id: 'ext-client',
        label: '浏览器沙箱 iframe',
        sublabel: 'opaque origin',
        role: 'external',
        kind: 'external',
        x: 640, y: 220, width: 200, height: 68,
        groupId: 'g-store',
        explanation: '独立隔离运行图表交互与画布导出。',
        change: 'removed',
      },
    ],
    edges: [
      {
        id: 'e1', from: 'gateway', to: 'guard', label: '校验路径', role: 'primary', style: 'solid', directed: true,
        points: [{ x: 250, y: 117 }, { x: 310, y: 117 }],
        labelPos: { x: 256, y: 90, width: 48, height: 20 },
        change: 'modified',
      },
      {
        id: 'e2', from: 'guard', to: 'grant-db', label: '签发 Grant', role: 'storage', style: 'solid', directed: true,
        points: [{ x: 500, y: 117 }, { x: 570, y: 117 }, { x: 570, y: 117 }, { x: 640, y: 117 }],
        labelPos: null,
        change: 'added',
      },
      {
        id: 'e3', from: 'guard', to: 'reject', label: '越权拦截', role: 'failure', style: 'dashed', directed: true,
        points: [{ x: 405, y: 154 }, { x: 405, y: 220 }],
        labelPos: null,
        change: 'unchanged',
      },
      {
        id: 'e4', from: 'grant-db', to: 'ext-client', label: '返回 HTML', role: 'external', style: 'solid', directed: true,
        points: [{ x: 740, y: 154 }, { x: 740, y: 220 }],
        labelPos: null,
        change: 'unchanged',
      },
    ],
    lanes: [],
    blocks: [],
    legend: [
      { role: 'primary', label: '核心服务' },
      { role: 'guard', label: '安全守卫' },
      { role: 'storage', label: '存储层' },
      { role: 'external', label: '外部沙箱' },
      { role: 'failure', label: '异常分支' },
    ],
    cards: [
      { title: '安全边界已验证', body: 'iframe 保持 opaque origin，不启用 allow-same-origin。', tone: 'success' },
    ],
  };
}

function createAllTenScenes() {
  return [
    createArchitectureScene(),
    {
      kind: 'workflow',
      title: '发布审批工作流',
      subtitle: '泳道 + 决策 + 终态',
      width: 780, height: 320,
      lanes: [
        { id: 'l1', label: '开发提交', role: 'primary', x: 20, y: 20, width: 740, height: 130 },
        { id: 'l2', label: '校验发布', role: 'guard', x: 20, y: 165, width: 740, height: 130 },
      ],
      nodes: [
        { id: 'start', label: '开始构建', role: 'primary', kind: 'start', x: 60, y: 65, width: 120, height: 42 },
        { id: 'check', label: '门禁校验？', role: 'guard', kind: 'decision', x: 280, y: 200, width: 150, height: 56 },
        { id: 'done', label: '原子写入', role: 'external', kind: 'end', x: 540, y: 206, width: 140, height: 44 },
      ],
      edges: [
        { id: 'w1', from: 'start', to: 'check', label: '提交 IR', points: [{ x: 180, y: 86 }, { x: 230, y: 86 }, { x: 230, y: 228 }, { x: 280, y: 228 }] },
        { id: 'w2', from: 'check', to: 'done', label: '通过', role: 'external', points: [{ x: 430, y: 228 }, { x: 540, y: 228 }] },
      ],
    },
    {
      kind: 'sequence',
      title: 'Presentation Bridge v2 时序',
      subtitle: '生命线 + 激活条 + ALT 片段',
      width: 760, height: 420,
      nodes: [
        { id: 'iframe', label: '图表 iframe', sublabel: 'sandbox', role: 'external', x: 50, y: 30, width: 150, height: 50 },
        { id: 'host', label: '宿主面板', sublabel: 'PanelPresentation', role: 'primary', x: 300, y: 30, width: 160, height: 50 },
        { id: 'api', label: '文件服务', sublabel: 'Node API', role: 'storage', x: 550, y: 30, width: 150, height: 50 },
      ],
      blocks: [
        { kind: 'alt', label: '路径在项目根目录内', x: 36, y: 150, width: 688, height: 170 },
      ],
      edges: [
        { id: 's1', from: 'iframe', to: 'host', label: 'invoke(open-source)', role: 'primary', points: [{ x: 125, y: 125 }, { x: 380, y: 125 }] },
        { id: 's2', from: 'host', to: 'host', label: '校验 origin & 路径', role: 'guard', points: [{ x: 380, y: 185 }, { x: 380, y: 210 }] },
        { id: 's3', from: 'host', to: 'api', label: 'openFile(line)', role: 'storage', async: true, points: [{ x: 380, y: 245 }, { x: 625, y: 245 }] },
        { id: 's4', from: 'api', to: 'host', label: '文件内容', isReturn: true, style: 'dashed', points: [{ x: 625, y: 295 }, { x: 380, y: 295 }] },
      ],
    },
    {
      kind: 'dataflow',
      title: '源码事实提取数据流',
      width: 720, height: 240,
      nodes: [
        { id: 'repo', label: 'Git 仓库', role: 'external', kind: 'source', x: 30, y: 80, width: 140, height: 60 },
        { id: 'extract', label: '提取器', role: 'primary', kind: 'process', x: 260, y: 80, width: 160, height: 60 },
        { id: 'cache', label: 'SceneGraph 存储', role: 'storage', kind: 'store', x: 510, y: 80, width: 170, height: 60 },
      ],
      edges: [
        { id: 'd1', from: 'repo', to: 'extract', label: 'AST / diff', role: 'primary', points: [{ x: 170, y: 110 }, { x: 260, y: 110 }] },
        { id: 'd2', from: 'extract', to: 'cache', label: 'JSON IR', role: 'storage', points: [{ x: 420, y: 110 }, { x: 510, y: 110 }] },
      ],
    },
    {
      kind: 'lifecycle',
      title: '预览 Grant 生命周期',
      width: 700, height: 260,
      nodes: [
        { id: 'created', label: 'Created', kind: 'initial', role: 'primary', x: 40, y: 100, width: 140, height: 54 },
        { id: 'active', label: 'Active', role: 'external', x: 270, y: 100, width: 140, height: 54 },
        { id: 'expired', label: 'Expired', kind: 'final', role: 'failure', x: 500, y: 100, width: 140, height: 54 },
      ],
      edges: [
        { id: 'lc1', from: 'created', to: 'active', label: 'first GET', points: [{ x: 180, y: 127 }, { x: 270, y: 127 }] },
        { id: 'lc2', from: 'active', to: 'active', label: 'slide TTL', role: 'guard', points: [{ x: 340, y: 100 }, { x: 340, y: 100 }] },
        { id: 'lc3', from: 'active', to: 'expired', label: '30m timeout', role: 'failure', points: [{ x: 410, y: 127 }, { x: 500, y: 127 }] },
      ],
    },
    {
      kind: 'erd',
      title: '会话与预览实体关系',
      width: 740, height: 300,
      nodes: [
        {
          id: 'session', label: 'sessions', sublabel: 'tmux 会话表', role: 'primary', x: 40, y: 40, width: 240, height: 156,
          fields: [
            { name: 'id', type: 'uuid', key: 'PK' },
            { name: 'name', type: 'varchar(64)', key: 'UK' },
            { name: 'created_at', type: 'timestamp' },
          ],
        },
        {
          id: 'pane', label: 'panes', role: 'storage', x: 430, y: 40, width: 250, height: 156,
          fields: [
            { name: 'id', type: 'varchar(16)', key: 'PK' },
            { name: 'session_id', type: 'uuid', key: 'FK' },
            { name: 'cwd', type: 'text' },
          ],
        },
      ],
      edges: [
        { id: 'erd1', from: 'session', to: 'pane', label: 'contains', cardinality: ['1', '0..*'], points: [{ x: 280, y: 118 }, { x: 430, y: 118 }] },
      ],
    },
    {
      kind: 'class',
      title: '渲染器类层次',
      width: 680, height: 320,
      nodes: [
        {
          id: 'base', label: 'BaseRenderer', kind: 'interface', role: 'primary', x: 40, y: 40, width: 230, height: 160,
          fields: [{ name: 'theme', type: 'ThemePalette' }],
          methods: ['render(scene): string', 'sanitize(svg): string'],
        },
        {
          id: 'svg', label: 'SvgRenderer', role: 'storage', x: 390, y: 40, width: 230, height: 170,
          fields: [{ name: 'idPrefix', type: 'string' }],
          methods: ['render(scene): string', 'renderErd(node): string'],
        },
      ],
      edges: [
        { id: 'c1', from: 'svg', to: 'base', label: 'implements', style: 'dashed', points: [{ x: 390, y: 120 }, { x: 270, y: 120 }] },
      ],
    },
    {
      kind: 'tree',
      title: 'anymux-view 模块树',
      width: 680, height: 280,
      nodes: [
        { id: 'root', label: 'lib/viz', role: 'primary', depth: 0, x: 40, y: 105, width: 140, height: 54 },
        { id: 'c1', label: 'theme.js', role: 'external', depth: 1, parentId: 'root', x: 280, y: 40, width: 160, height: 50 },
        { id: 'c2', label: 'svg-renderer.js', role: 'storage', depth: 1, parentId: 'root', x: 280, y: 170, width: 160, height: 50 },
      ],
      edges: [
        { id: 't1', from: 'root', to: 'c1', points: [{ x: 180, y: 132 }, { x: 280, y: 65 }] },
        { id: 't2', from: 'root', to: 'c2', points: [{ x: 180, y: 132 }, { x: 280, y: 195 }] },
      ],
    },
    {
      kind: 'timeline',
      title: '交付里程碑时间线',
      width: 780, height: 280,
      nodes: [
        { id: 'm1', label: '协议定案', sublabel: 'Bridge v2', timestamp: 'T+0h', role: 'primary', x: 40, y: 40, width: 180, height: 74 },
        { id: 'm2', label: '渲染器完成', sublabel: '10 图种 SVG', timestamp: 'T+2h', role: 'storage', x: 290, y: 165, width: 180, height: 74 },
        { id: 'm3', label: '视觉验收', sublabel: 'Chromium 截图', timestamp: 'T+4h', role: 'external', x: 540, y: 40, width: 180, height: 74 },
      ],
      edges: [],
    },
    {
      kind: 'waterfall',
      title: '首屏渲染耗时瀑布图',
      width: 760, height: 250,
      nodes: [
        { id: 'sp1', label: 'validateSpec', role: 'primary', startMs: 0, durationMs: 4.2, x: 40, y: 50, width: 22, height: 28 },
        { id: 'sp2', label: 'layoutDiagram', role: 'storage', startMs: 4.2, durationMs: 28.5, x: 62, y: 92, width: 180, height: 28 },
        { id: 'sp3', label: 'renderSceneSvg', role: 'external', startMs: 32.7, durationMs: 12.1, x: 242, y: 134, width: 96, height: 28 },
        { id: 'sp4', label: 'atomicWrite', role: 'guard', startMs: 44.8, durationMs: 15.2, x: 338, y: 176, width: 110, height: 28 },
      ],
      edges: [
        { id: 'wf1', from: 'sp1', to: 'sp2', points: [{ x: 62, y: 64 }, { x: 62, y: 106 }] },
        { id: 'wf2', from: 'sp2', to: 'sp3', points: [{ x: 242, y: 106 }, { x: 242, y: 148 }] },
      ],
    },
  ];
}

function createExplainerFixture() {
  const archScene = createArchitectureScene();
  return {
    spec: {
      type: 'explainer',
      title: 'Anymux 原生可视化引擎改造讲解',
      subtitle: '单源主题派生 + 只读交互画布 + 安全 Bridge v2',
      meta: {
        parentHref: './index.viz.html',
        diffBase: 'main',
        diffHead: 'HEAD',
        provenance: { commit: '9876543210ab' },
      },
      verdict: {
        summary: '采用内置三层可视化引擎取代外部依赖，零 CDN、原生跟随 Anymux 全套主题与壁纸毛玻璃。',
        reasons: [
          '所有 --av-* 语义色由 12 个 --pp-* 变量实时 color-mix 派生',
          '内联交互图表直接挂载在 Explainer DOM 中，杜绝嵌套 iframe',
        ],
        scope: ['lib/viz/*', 'Presentation Bridge v2', 'CLI anymux viz'],
        tone: 'success',
      },
      panels: [
        { kind: 'diagram', title: '核心架构全景', caption: '点击任意节点打开语义护照，支持链路追踪与导出。', scene: archScene },
        {
          kind: 'comparison',
          title: '方案对比',
          columns: ['维度', '内置 anymux-view', '外部重型 CDN 方案'],
          rows: [
            { label: '离线可用性', cells: [{ text: '100% 本地自包含', badge: 'good' }, { text: '依赖外部字体/CDN', badge: 'bad' }] },
            { label: '壁纸可读性', cells: [{ text: '实色卡片 + 透明画布留白', badge: 'good' }, { text: '易透字', badge: 'caution' }] },
          ],
        },
        {
          kind: 'metrics',
          title: '关键指标',
          items: [
            { label: '支持图种', value: '10', unit: '种', delta: '+10', tone: 'success' },
            { label: '运行态体积', value: '< 35', unit: 'KB', note: '远低于 80KB 上限', tone: 'primary' },
          ],
        },
        {
          kind: 'steps',
          title: '验收清单',
          mode: 'checklist',
          items: [
            { title: '验证 10 种图表 SVG 渲染', body: '含 sequence 生命线与 ERD 主外键徽标', checked: true, sources: [{ file: 'lib/viz/svg-renderer.js', lines: [1, 40] }] },
            { title: '验证主题热切换不丢状态', body: '缩放、选区、折叠卡片保持原状', checked: false },
          ],
        },
        {
          kind: 'diff-summary',
          title: '本次核心变更文件',
          files: [
            { path: 'lib/viz/theme.js', status: 'added', summary: '单源 --pp-* 派生与静态导出烘焙', additions: 260, deletions: 0, line: 1 },
            { path: 'lib/viz/viewer-runtime.js', status: 'modified', summary: '只读交互画布与 Bridge v2 集成', additions: 420, deletions: 12, line: 45, endLine: 90 },
          ],
        },
        {
          kind: 'callout',
          title: '是否需要在 CLI 默认探测 Chrome 导出 PNG？',
          tone: 'open-question',
          body: '无本地光栅化工具时给出清晰指引，浏览器预览内 Canvas 2x PNG 始终可用。',
          items: ['优先 resvg / rsvg-convert', '其次本机 Chrome headless'],
        },
        {
          kind: 'evidence',
          title: '关键实现证据',
          items: [
            {
              title: '主题注入元数据声明',
              kind: 'source',
              file: 'lib/viz/theme.js',
              lines: [10, 24],
              symbol: 'buildPresentationMetaTags',
              content: '<meta name="anymux-presentation" content="1">\n<meta name="anymux-view-kind" content="explainer">',
              summary: '确保宿主文件预览与 /p/:grantId 路由双通道识别接入。',
              open: true,
            },
          ],
        },
      ],
    },
    archScene,
  };
}

function mountInAnymuxHost(html, { native = false, transparency = 0, glass = 80, capabilities = ['open-source', 'open-sibling', 'prefill-terminal', 'export-artifact'], innerWidth } = {}) {
  const hostWin = new JSDOM('', { url: 'https://panel.test', runScripts: 'outside-only' }).window;
  openWindows.push(hostWin);
  if (native) {
    hostWin.__anymuxTransparency = true;
    hostWin.webkit = { messageHandlers: { anymuxAppearance: { postMessage: vi.fn() } } };
  }
  hostWin.localStorage.setItem('tmux_native_transparency', String(transparency));
  hostWin.localStorage.setItem('tmux_native_glass_intensity', String(glass));
  hostWin.eval(anymuxThemesScript);
  hostWin.eval(panelPresentationEngine);

  const dock = hostWin.document.createElement('div');
  dock.className = 'fp-dock';
  const frame = hostWin.document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  dock.appendChild(frame);
  hostWin.document.body.appendChild(dock);

  hostWin.PanelPresentation.mount(frame, html);

  const invokeSpy = vi.fn();
  const childWin = new JSDOM(frame.srcdoc, {
    url: 'about:blank',
    runScripts: 'dangerously',
    beforeParse(window) {
      Object.defineProperty(window, 'parent', { value: hostWin });
      if (typeof innerWidth === 'number') {
        Object.defineProperty(window, 'innerWidth', { value: innerWidth, configurable: true });
      }
      window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    },
  }).window;
  openWindows.push(childWin);

  // Wrap PanelPresentation without mutating frozen objects (works with both v1 and frozen v2 bridge)
  if (childWin.PanelPresentation) {
    const orig = childWin.PanelPresentation;
    const capSet = new Set(capabilities);
    Object.defineProperty(childWin, 'PanelPresentation', {
      value: Object.freeze({
        getTheme: () => orig.getTheme(),
        hasCapability: (cap) => capSet.has(cap),
        invoke: invokeSpy,
      }),
      configurable: true,
    });
  }

  return { hostWin, frame, childWin, invokeSpy };
}

describe('lib/viz/theme.js — single-source Anymux theme derivation & wallpaper safety', () => {
  it('emits required presentation meta tags for diagram and explainer', () => {
    const diagMeta = buildPresentationMetaTags('diagram');
    expect(diagMeta).toContain('<meta name="anymux-presentation" content="1">');
    expect(diagMeta).toContain('<meta name="anymux-view-kind" content="diagram">');

    const expMeta = buildPresentationMetaTags('explainer');
    expect(expMeta).toContain('<meta name="anymux-presentation" content="1">');
    expect(expMeta).toContain('<meta name="anymux-view-kind" content="explainer">');
  });

  it('derives all --av-* variables from the 12 --pp-* tokens via color-mix without full-page backdrop-filter', () => {
    const css = buildThemeCss();
    for (const token of PP_TOKEN_KEYS) {
      expect(css).toContain(token);
    }
    expect(css).toContain('--pp-page-bg');
    expect(css).toContain('--pp-glass-surface');
    expect(css).toContain('color-mix(in srgb,');
    expect(css).toContain('color-mix(in srgb, var(--pp-surface) 94%, var(--pp-bg))');
    expect(css).not.toContain('backdrop-filter');
    for (const role of SEMANTIC_ROLES) {
      expect(css).toContain(`--av-role-${role}:`);
      expect(css).toContain(`--av-role-${role}-bg:`);
      expect(css).toContain(`--av-role-${role}-border:`);
    }
    expect(css).toContain('--av-diff-added:');
    expect(css).toContain('--av-diff-modified:');
    expect(css).toContain('--av-diff-removed:');
    expect(css).toContain('@media (prefers-color-scheme: dark)');
    expect(css).toContain('[data-av-theme="dark"]');
    expect(css).toContain('[data-av-theme="light"]');
  });

  it('bakes concrete hex colors with zero color-mix() for canonical SVG export across light, dark, auto and custom tokens', () => {
    expect(mixHex('#000000', 50, '#ffffff')).toBe('#808080');
    const light = resolveThemePalette('light');
    const dark = resolveThemePalette('dark');
    expect(light.vars['--av-bg']).toBe(LIGHT_FALLBACK_TOKENS['--pp-bg']);
    expect(dark.vars['--av-bg']).toBe(DARK_FALLBACK_TOKENS['--pp-bg']);
    for (const val of Object.values(light.vars)) {
      expect(val).toMatch(/^#[\da-f]{6}$/i);
    }

    const autoStyle = buildCanonicalSvgStyle({ theme: 'auto' });
    expect(autoStyle).toContain('@media (prefers-color-scheme: dark)');
    expect(autoStyle).not.toContain('color-mix(');

    const customStyle = buildCanonicalSvgStyle({
      tokens: { ...DARK_FALLBACK_TOKENS, '--pp-bg': '#1c181b', '--pp-accent': '#ebb08c' },
    });
    expect(customStyle).toContain('--av-bg: #1c181b;');
    expect(customStyle).toContain('--av-accent: #ebb08c;');
    expect(customStyle).not.toContain('color-mix(');
  });
});

describe('lib/viz/svg-renderer.js — all 10 diagram types & canonical SVG cleanliness', () => {
  it('renders crisp, distinct, well-formed SVGs for all 10 diagram types', () => {
    const scenes = createAllTenScenes();
    expect(scenes).toHaveLength(10);

    for (const scene of scenes) {
      const svg = renderSceneSvg(scene, { standalone: true, theme: 'auto' });
      expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
      expect(svg).toContain(`data-diagram-kind="${scene.kind}"`);
      expect(svg).toContain('<title>');
      expect(svg).toContain('class="av-canvas-backdrop"');
      expect(svg).not.toContain('data-av-transient="1"');
      expect(svg).not.toContain('tabindex=');
      expect(svg).not.toMatch(/https?:\/\/[^\s"']*cdn/i);
    }

    // Spot-check dedicated visual features per diagram kind
    const byKind = Object.fromEntries(scenes.map((s) => [s.kind, renderSceneSvg(s, { standalone: true })]));
    expect(byKind.architecture).toContain('class="av-group ');
    expect(byKind.architecture).toContain('av-diff-pill-added');
    expect(byKind.workflow).toContain('class="av-lane ');
    expect(byKind.sequence).toContain('class="av-lifeline"');
    expect(byKind.sequence).toContain('class="av-activation"');
    expect(byKind.sequence).toContain('class="av-block-tab"');
    expect(byKind.sequence).toContain('>ALT<');
    expect(byKind.erd).toContain('av-key-pk-bg');
    expect(byKind.erd).toContain('av-key-fk-bg');
    expect(byKind.erd).toContain('av-key-uk-bg');
    expect(byKind.erd).toContain('>0..*<');
    expect(byKind.class).toContain('«interface»');
    expect(byKind.class).toContain('marker-end="url(#av-inherit-');
    expect(byKind.tree).toMatch(/d="M [\d.]+ [\d.]+ C /);
    expect(byKind.timeline).toContain('class="av-timeline-axis"');
    expect(byKind.timeline).toContain('>T+0h<');
    expect(byKind.waterfall).toContain('class="av-waterfall-grid"');
    expect(byKind.waterfall).toContain('class="av-node-card av-span-bar"');
  });

  it('places ERD cardinality badges completely outside entity cards on short stubs and sizes monospace metric pills generously', () => {
    const erdScene = {
      kind: 'erd',
      title: 'Short Stub ERD',
      width: 680, height: 280,
      nodes: [
        { id: 'sessions', label: 'tmux_sessions', role: 'primary', x: 44, y: 73, width: 216, height: 150, fields: [{ name: 'id', type: 'uuid', key: 'PK' }] },
        { id: 'windows', label: 'tmux_windows', role: 'storage', x: 392, y: 73, width: 216, height: 150, fields: [{ name: 'id', type: 'uuid', key: 'PK' }] },
      ],
      edges: [
        {
          id: 'e1', from: 'sessions', to: 'windows', label: 'owns', cardinality: ['1..N', '0..N'],
          points: [{ x: 260, y: 103 }, { x: 280, y: 103 }, { x: 280, y: 148 }, { x: 392, y: 148 }],
          labelPos: { x: 295, y: 137, width: 48, height: 22 },
        },
      ],
    };
    const svg = renderSceneSvg(erdScene, { standalone: true });
    const dom = new JSDOM(svg, { contentType: 'image/svg+xml' });
    const badgeRects = Array.from(dom.window.document.querySelectorAll('.av-edge .av-card-badge-bg'));
    expect(badgeRects).toHaveLength(2);
    for (const rect of badgeRects) {
      const rx = Number(rect.getAttribute('x'));
      const rw = Number(rect.getAttribute('width'));
      // Must stay strictly clear of sessions [44..260] and windows [392..608]
      expect(rx).toBeGreaterThanOrEqual(260);
      expect(rx + rw).toBeLessThanOrEqual(392);
    }

    // Metric pill width for monospace CJK + ASCII label ("隧道: SSH/TLS") must comfortably fit without truncation
    const metricScene = {
      kind: 'architecture',
      title: 'Metric Width',
      width: 400, height: 160,
      nodes: [
        { id: 'hub', label: 'Hub 转发网关', sublabel: 'proxy', role: 'primary', x: 40, y: 40, width: 220, height: 84, metrics: [{ label: '隧道', value: 'SSH/TLS' }] },
      ],
      edges: [],
    };
    const mSvg = renderSceneSvg(metricScene, { standalone: true });
    expect(mSvg).toContain('>隧道: SSH/TLS<');
    const mDom = new JSDOM(mSvg, { contentType: 'image/svg+xml' });
    const mRect = mDom.window.document.querySelector('.av-node .av-card-badge-bg');
    expect(Number(mRect.getAttribute('width'))).toBeGreaterThanOrEqual(96);
  });

  it('prefers scene.meta.timeAxis for waterfall axis bounds without stretching from short-span min width', () => {
    const wfScene = {
      kind: 'waterfall',
      title: 'True Time Axis Waterfall',
      width: 720, height: 220,
      meta: { timeAxis: { minMs: 0, maxMs: 200, axisStartX: 200, axisWidth: 400 } },
      nodes: [
        { id: 's1', label: 'init', role: 'primary', startMs: 0, durationMs: 100, x: 200, y: 60, width: 200, height: 28 },
        // Short span near end visually widened to 40px (x=590..630 extends past axis end 600)
        { id: 's2', label: 'flush', role: 'guard', startMs: 195, durationMs: 5, x: 590, y: 110, width: 40, height: 28 },
      ],
      edges: [],
    };
    const svg = renderSceneSvg(wfScene, { standalone: true });
    const dom = new JSDOM(svg, { contentType: 'image/svg+xml' });
    const axisDivider = dom.window.document.querySelector('.av-waterfall-grid .av-erd-divider');
    expect(Number(axisDivider.getAttribute('x1'))).toBe(200);
    expect(Number(axisDivider.getAttribute('x2'))).toBe(600);
    const ticks = Array.from(dom.window.document.querySelectorAll('.av-waterfall-grid .av-axis-tick')).map((t) => t.textContent);
    expect(ticks).toEqual(['0ms', '50ms', '100ms', '150ms', '200ms']);
  });

  it('strips active scripts, foreignObject, event handlers, and javascript: URLs and expands all var(--av-*) into hex', () => {
    const hostileSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" onload="alert(1)">'
      + '<script>alert(1)</script>'
      + '<foreignObject width="100" height="50"><body onload="evil()">hi</body></foreignObject>'
      + '<a xlink:href="javascript:alert(2)" href="&#106;avascript:alert(3)" onclick="alert(4)"><rect width="40" height="20" fill="var(--av-role-primary)"/></a>'
      + '</svg>';
    const sanitized = sanitizeSvgForExport(hostileSvg, { theme: 'light' });
    expect(sanitized).not.toMatch(/<script/i);
    expect(sanitized).not.toMatch(/<foreignObject/i);
    expect(sanitized).not.toMatch(/\bonload=/i);
    expect(sanitized).not.toMatch(/\bonclick=/i);
    expect(sanitized).not.toMatch(/javascript:/i);

    const inlinedLight = inlineSvgThemeVariables(sanitized, { theme: 'light' });
    const inlinedDark = inlineSvgThemeVariables(sanitized, { theme: 'dark' });
    expect(inlinedLight).not.toContain('var(--av-');
    expect(inlinedDark).not.toContain('var(--av-');
    expect(inlinedLight).toContain(LIGHT_FALLBACK_TOKENS['--pp-bg']);
    expect(inlinedDark).toContain(DARK_FALLBACK_TOKENS['--pp-bg']);

    // Benign "online=true" inside attribute values and text nodes must stay intact & valid XML!
    const benignSvg = renderSceneSvg({
      kind: 'architecture',
      title: 'status online=true',
      width: 360,
      height: 150,
      nodes: [{ id: 'n1', label: 'status online=true', role: 'primary', x: 20, y: 20, width: 220, height: 60 }],
      edges: [],
    });
    const cleanedBenign = sanitizeSvgForExport(benignSvg, { theme: 'light' });
    expect(cleanedBenign).toContain('aria-label="status online=true"');
    expect(cleanedBenign).toContain('>status online=true<');
    const xmlDom = new JSDOM(cleanedBenign, { contentType: 'image/svg+xml' });
    expect(xmlDom.window.document.querySelector('parsererror')).toBeNull();
    expect(xmlDom.window.document.querySelector('.av-node')?.getAttribute('aria-label')).toBe('status online=true');
  });

  it('wraps long unbroken CJK labels onto the final line without dropping tail characters', () => {
    expect(wrapTextLines('架构管理与用户连线图', 70, 13, 2)).toEqual(['架构管理与', '用户连线图']);
    const longWrapped = wrapTextLines('架构管理与用户连线图扩展详情说明', 70, 13, 2);
    expect(longWrapped).toHaveLength(2);
    expect(longWrapped[0]).toBe('架构管理与');
    expect(longWrapped[1]).toMatch(/^用户连线.*…$/);
  });

  it('escapes XML special characters and sanitizes transient interactive viewer state from exported SVG', () => {
    const xssScene = {
      kind: 'architecture',
      title: 'Test <script>alert(1)</script> & "Quotes"',
      width: 420, height: 180,
      nodes: [
        { id: 'n1', label: '<img onerror=alert(1)>', sublabel: 'a & b', role: 'primary', x: 40, y: 40, width: 160, height: 60 },
      ],
      edges: [],
    };
    const liveSvg = renderSceneSvg(xssScene, { standalone: false });
    expect(liveSvg).not.toContain('<script>alert(1)');
    expect(liveSvg).not.toContain('<img onerror');
    expect(liveSvg).toContain('&lt;img onerror=alert(1)&gt;');

    const dirtySvg = liveSvg
      .replace('class="av-svg', 'class="av-svg av-live')
      .replace('class="av-node ', 'class="av-node av-focus av-dim av-search-hit ');
    const clean = sanitizeSvgForExport(dirtySvg, { theme: 'dark' });
    expect(clean).not.toContain('av-live');
    expect(clean).not.toContain('av-focus');
    expect(clean).not.toContain('av-dim');
    expect(clean).not.toContain('av-search-hit');
    expect(clean).not.toContain('data-av-transient');
    expect(clean).not.toContain('tabindex=');
    expect(clean).toContain('data-av-style="canonical"');
    expect(clean).toContain(DARK_FALLBACK_TOKENS['--pp-bg']);
  });
});

describe('lib/viz/viewer-runtime.js — interactive viewer, theme adaptation, Bridge v2 & size budget', () => {
  it('stays self-contained, zero external CDN/fonts, and strictly under 80KB runtime overhead', () => {
    const diagramRuntimeBytes = Buffer.byteLength(
      compactCss(buildThemeCss()) + compactCss(buildLiveSvgCss()) + buildViewerCss() + buildViewerClientScript(),
      'utf8',
    );
    const explainerRuntimeBytes = diagramRuntimeBytes + Buffer.byteLength(buildExplainerCss(), 'utf8');
    expect(diagramRuntimeBytes).toBeLessThan(80 * 1024);
    expect(explainerRuntimeBytes).toBeLessThan(80 * 1024);

    const html = renderDiagramHtml(createArchitectureScene());
    expect(html).toContain('<meta name="anymux-presentation" content="1">');
    expect(html).toContain('<meta name="anymux-view-kind" content="diagram">');
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=["']https?:/i);
    expect(html).not.toContain('fonts.googleapis.com');
    expect(html).not.toContain('backdrop-filter');
  });

  it('sanitizes dangerous href schemes while allowing safe relative and http(s) links', () => {
    expect(sanitizeHref('javascript:alert(1)')).toBeNull();
    expect(sanitizeHref('DATA:text/html,<script>1</script>')).toBeNull();
    expect(sanitizeHref('vbscript:msgbox(1)')).toBeNull();
    expect(sanitizeHref('//evil.example/a.html')).toBeNull();
    expect(sanitizeHref('./child.viz.html#sec')).toBe('./child.viz.html#sec');
    expect(sanitizeHref('#panel-2')).toBe('#panel-2');
    expect(sanitizeHref('https://example.com/doc')).toBe('https://example.com/doc');
  });

  it('shows Light/Dark toggle outside Anymux and toggles data-av-theme cleanly', () => {
    const html = renderDiagramHtml(createArchitectureScene());
    const win = new JSDOM(html, {
      url: 'https://offline.local/diagram.html',
      runScripts: 'dangerously',
      beforeParse(window) {
        window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
      },
    }).window;
    openWindows.push(win);

    const toggleBtn = win.document.querySelector('[data-av-action="toggle-theme"]');
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn.hidden).toBe(false);
    toggleBtn.click();
    expect(win.document.documentElement.getAttribute('data-av-theme')).toBe('dark');
    toggleBtn.click();
    expect(win.document.documentElement.getAttribute('data-av-theme')).toBe('light');
  });

  it('adapts inside Anymux (including native-glass), hides theme toggle, and preserves interactive state on panel-theme-change', () => {
    const html = renderDiagramHtml(createArchitectureScene());
    const { hostWin, frame, childWin } = mountInAnymuxHost(html, { native: true, transparency: 35, glass: 65 });

    // Inside Anymux: theme toggle hidden, data-av-theme synced to host colorScheme, native-glass page bg transparent
    expect(childWin.document.documentElement.getAttribute('data-av-host')).toBe('anymux');
    expect(childWin.document.documentElement.getAttribute('data-av-theme')).toBe('dark');
    expect(childWin.document.querySelector('[data-av-action="toggle-theme"]').hidden).toBe(true);
    expect(childWin.document.documentElement.style.getPropertyValue('--pp-page-bg')).toBe('transparent');
    expect(childWin.document.documentElement.style.backdropFilter).toBe('');

    const inst = childWin.__AnymuxViz.getInstances()[0];
    expect(inst).toBeDefined();
    // Starts Still by default
    expect(inst.state.live).toBe(false);
    expect(inst.svgEl.classList.contains('av-live')).toBe(false);

    // Mutate interactive viewer state: zoom, search, open Passport on gateway
    childWin.document.querySelector('[data-av-action="zoom-in"]').click();
    const searchInput = childWin.document.querySelector('[data-av-search]');
    searchInput.value = '守卫';
    searchInput.dispatchEvent(new childWin.Event('input'));
    expect(inst.state.searchHits).toEqual(['guard']);

    inst.selectNode('gateway', false);
    expect(childWin.document.querySelector('[data-av-passport]').hidden).toBe(false);

    // Snapshot viewport transform right before switching Anymux theme
    const scaleBefore = inst.state.scale;
    const txBefore = inst.state.tx;
    const tyBefore = inst.state.ty;

    // Switch live Anymux theme (aurora-starlight -> frost-peak) via postMessage
    hostWin.Theme.apply('frost-peak');
    const nextTheme = hostWin.PanelPresentation.getTheme(frame);
    childWin.dispatchEvent(new childWin.MessageEvent('message', {
      source: hostWin,
      origin: 'https://panel.test',
      data: nextTheme,
    }));

    // Verify theme updated AND interactive state is 100% preserved!
    expect(childWin.PanelPresentation.getTheme().themeId).toBe('frost-peak');
    expect(childWin.document.documentElement.getAttribute('data-av-theme')).toBe('light');
    expect(childWin.document.documentElement.style.getPropertyValue('--pp-bg')).toBe('#f2f5fa');
    expect(inst.state.scale).toBe(scaleBefore);
    expect(inst.state.tx).toBe(txBefore);
    expect(inst.state.ty).toBe(tyBefore);
    expect(inst.state.selectedId).toBe('gateway');
    expect(childWin.document.querySelector('[data-av-passport]').hidden).toBe(false);
    expect(searchInput.value).toBe('守卫');

    // Switch back to dark with partial tokens -> data-av-theme returns to 'dark' so missing tokens use DARK_FALLBACK_TOKENS
    hostWin.Theme.apply('aurora-starlight');
    const partialDark = hostWin.PanelPresentation.getTheme(frame);
    childWin.dispatchEvent(new childWin.MessageEvent('message', {
      source: hostWin,
      origin: 'https://panel.test',
      data: { ...partialDark, tokens: { '--pp-bg': partialDark.tokens['--pp-bg'], '--pp-fg': partialDark.tokens['--pp-fg'] } },
    }));
    expect(childWin.document.documentElement.getAttribute('data-av-theme')).toBe('dark');
    expect(inst.state.selectedId).toBe('gateway');
  });

  it('respects prefers-reduced-motion for Live flow and supports keyboard shortcuts (/ and 0) plus offline fallbacks', () => {
    const html = renderDiagramHtml(createArchitectureScene());
    const clipboardSpy = vi.fn().mockResolvedValue(undefined);
    const win = new JSDOM(html, {
      url: 'https://offline.local/diagram.html',
      runScripts: 'dangerously',
      beforeParse(window) {
        window.matchMedia = (q) => ({
          matches: String(q).includes('prefers-reduced-motion'),
          addEventListener() {},
          removeEventListener() {},
        });
        Object.defineProperty(window.navigator, 'clipboard', {
          value: { writeText: clipboardSpy },
          configurable: true,
        });
      },
    }).window;
    openWindows.push(win);

    const inst = win.__AnymuxViz.getInstances()[0];
    // Reduced-motion blocks Live edge animation
    win.document.querySelector('[data-av-action="toggle-live"]').click();
    expect(inst.state.live).toBe(false);
    expect(inst.svgEl.classList.contains('av-live')).toBe(false);

    // Hotkey '/' focuses search input
    win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: '/' }));
    expect(win.document.activeElement).toBe(win.document.querySelector('[data-av-search]'));
    win.document.activeElement.blur();

    // Zoom in then hotkey '0' resets/fits canvas
    const fittedScale = inst.state.scale;
    win.document.querySelector('[data-av-action="zoom-in"]').click();
    expect(inst.state.scale).toBeGreaterThan(fittedScale);
    win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: '0' }));
    expect(inst.state.scale).toBeCloseTo(fittedScale, 4);

    // Offline SRC & prefill-terminal gracefully fall back to clipboard copy
    inst.selectNode('gateway', false);
    const passport = win.document.querySelector('[data-av-passport]');
    passport.querySelector('.av-src-chip').click();
    expect(clipboardSpy).toHaveBeenCalledWith('lib/api/html-preview.js:220-295');
    Array.from(passport.querySelectorAll('button')).find((b) => b.textContent === '发给终端').click();
    expect(clipboardSpy).toHaveBeenCalledWith(expect.stringContaining('HTML 预览网关'));

    // Without navigator.clipboard.writeText, fallback warns clearly instead of falsely claiming copy success
    Object.defineProperty(win.navigator, 'clipboard', { value: undefined, configurable: true });
    passport.querySelector('.av-src-chip').click();
    expect(win.document.getElementById('av-toast')?.textContent).toContain('不支持自动复制');
  });

  it('supports Passport, Upstream/Downstream Reach, 2-node Route tracing, Lens pills, Bridge v2 actions, and clean canonical SVG/PNG export', () => {
    const html = renderDiagramHtml(createArchitectureScene());
    const { childWin, invokeSpy } = mountInAnymuxHost(html);
    const inst = childWin.__AnymuxViz.getInstances()[0];

    // 1. Semantic Lens filter by role and diff change
    const storagePill = childWin.document.querySelector('[data-av-lens-role="storage"]');
    storagePill.click();
    expect(storagePill.getAttribute('aria-pressed')).toBe('true');
    expect(inst.svgEl.querySelector('[data-node-id="grant-db"]').classList.contains('av-dim')).toBe(false);
    expect(inst.svgEl.querySelector('[data-node-id="gateway"]').classList.contains('av-dim')).toBe(true);
    storagePill.click(); // reset

    const addedPill = childWin.document.querySelector('[data-av-lens-change="added"]');
    addedPill.click();
    expect(inst.svgEl.querySelector('[data-node-id="grant-db"]').classList.contains('av-dim')).toBe(false);
    addedPill.click();

    // 2. Open Passport & test Upstream/Downstream Reach + 2-node Route tracing
    inst.selectNode('gateway', false);
    const passport = childWin.document.querySelector('[data-av-passport]');
    expect(passport.hidden).toBe(false);
    expect(passport.textContent).toContain('HTML 预览网关');

    // Downstream reach from gateway should reach ext-client transitively
    const downBtn = Array.from(passport.querySelectorAll('button')).find((b) => b.textContent === '下游闭包');
    downBtn.click();
    expect(inst.svgEl.querySelector('[data-node-id="ext-client"]').classList.contains('av-reach')).toBe(true);

    // 2-node directed Route tracing: gateway -> ext-client
    const routeBtn = Array.from(passport.querySelectorAll('button')).find((b) => b.textContent === '追踪路径');
    routeBtn.click();
    expect(inst.state.routePicking).toBe(true);
    inst.selectNode('ext-client', false);
    expect(inst.state.routeNodes).toEqual(['gateway', 'guard', 'grant-db', 'ext-client']);
    expect(inst.svgEl.querySelector('[data-node-id="grant-db"]').classList.contains('av-route')).toBe(true);
    expect(inst.svgEl.querySelector('[data-node-id="reject"]').classList.contains('av-dim')).toBe(true);

    // 3. Bridge v2 invocations: open-source, open-sibling, prefill-terminal
    inst.selectNode('gateway', false);
    const srcBtn = passport.querySelector('.av-src-chip');
    srcBtn.click();
    expect(invokeSpy).toHaveBeenCalledWith('open-source', {
      path: 'lib/api/html-preview.js',
      line: 220,
      endLine: 295,
    });

    const drillLink = Array.from(passport.querySelectorAll('a')).find((a) => a.textContent.includes('查看桥接时序'));
    drillLink.click();
    expect(invokeSpy).toHaveBeenCalledWith('open-sibling', {
      href: './bridge.viz.html',
      fragment: 'seq',
    });

    const backBtn = childWin.document.querySelector('[data-av-open-sibling="./overview.explainer.html#arch"]');
    backBtn.click();
    expect(invokeSpy).toHaveBeenCalledWith('open-sibling', {
      href: './overview.explainer.html',
      fragment: 'arch',
    });

    const termBtn = Array.from(passport.querySelectorAll('button')).find((b) => b.textContent === '发给终端');
    termBtn.click();
    expect(invokeSpy).toHaveBeenCalledWith('prefill-terminal', {
      text: expect.stringContaining('HTML 预览网关'),
    });
    expect(childWin.document.getElementById('av-toast')?.textContent).toBe('已请求宿主确认填入终端');

    // 4. Canonical SVG Export cleanliness while focus + live animation are active!
    childWin.document.querySelector('[data-av-action="toggle-live"]').click();
    expect(inst.svgEl.classList.contains('av-live')).toBe(true);

    childWin.document.querySelector('[data-av-export="svg-current"]').click();
    const svgExportCall = invokeSpy.mock.calls.find((c) => c[0] === 'export-artifact' && c[1].mime === 'image/svg+xml');
    expect(svgExportCall).toBeDefined();
    const exportedSvg = svgExportCall[1].payload;
    expect(svgExportCall[1].mode).toBe('download');
    expect(exportedSvg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(exportedSvg).toContain('data-av-style="canonical"');
    expect(exportedSvg).toContain('class="av-canvas-backdrop"');
    expect(exportedSvg).not.toContain('av-live');
    expect(exportedSvg).not.toContain('av-focus');
    expect(exportedSvg).not.toContain('av-dim');
    expect(exportedSvg).not.toContain('av-edge-flow');
    expect(exportedSvg).not.toContain('data-av-transient');
    expect(exportedSvg).not.toContain('av-passport');
    expect(exportedSvg).not.toContain('av-radar');
    expect(exportedSvg).not.toContain('color-mix(');

    // Dual-theme export includes prefers-color-scheme: dark
    const dualSvg = inst.exportCanonicalSvg('dual');
    expect(dualSvg).toContain('@media (prefers-color-scheme: dark)');

    // 5. 2x PNG Canvas Export -> Bridge v2 export-artifact
    childWin.URL.createObjectURL = () => 'blob:mock-svg';
    childWin.URL.revokeObjectURL = () => {};
    childWin.HTMLCanvasElement.prototype.getContext = () => ({ fillRect() {}, drawImage() {} });
    childWin.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,iVBORw0KGgo=';
    childWin.Image = class MockImage {
      set src(_v) { if (this.onload) this.onload(); }
    };
    childWin.document.querySelector('[data-av-export="png-2x"]').click();
    expect(invokeSpy).toHaveBeenCalledWith('export-artifact', {
      filename: expect.stringMatching(/-2x\.png$/),
      mime: 'image/png',
      payload: 'data:image/png;base64,iVBORw0KGgo=',
      mode: 'download',
    });

    // 6. Esc closes Passport
    childWin.document.dispatchEvent(new childWin.KeyboardEvent('keydown', { key: 'Escape' }));
    expect(passport.hidden).toBe(true);
    expect(inst.state.selectedId).toBeNull();
  });

  it('completes 2-node Route tracing under real pointerdown->pointerup->click sequence, fits wide diagrams in 320px docks, and matches group Lens filters', () => {
    const baseScene = createArchitectureScene();
    // Make diagram wide (2400px) and give g-store a neutral member node so group Lens filtering is exercised
    const scene = {
      ...baseScene,
      width: 2400,
      height: 600,
      nodes: [
        ...baseScene.nodes,
        { id: 'member-neutral', label: '存储辅助节点', role: 'neutral', x: 920, y: 80, width: 160, height: 60, groupId: 'g-store', change: 'unchanged' },
      ],
    };
    const html = renderDiagramHtml(scene);
    const { childWin } = mountInAnymuxHost(html);
    const inst = childWin.__AnymuxViz.getInstances()[0];
    const viewport = childWin.document.querySelector('[data-av-viewport]');
    const passport = childWin.document.querySelector('[data-av-passport]');

    // 1. Wide diagram fits completely inside a narrow 320px dock without clamping to 0.25
    Object.defineProperty(viewport, 'clientWidth', { value: 320, configurable: true });
    Object.defineProperty(viewport, 'clientHeight', { value: 420, configurable: true });
    inst.fitToView();
    expect(inst.state.scale).toBeLessThan(0.15);
    expect(2400 * inst.state.scale).toBeLessThanOrEqual(320);
    const fitted = inst.state.scale;
    childWin.document.querySelector('[data-av-action="zoom-out"]').click();
    expect(inst.state.scale).toBeLessThan(fitted);

    // 2. Group-level Lens filter matches BOTH g-store (role: storage, change: added) AND its neutral member node,
    //    while remaining strictly order-independent for non-matching sibling nodes inside a non-matching group!
    const addedPill = childWin.document.querySelector('[data-av-lens-change="added"]');
    addedPill.click();
    expect(inst.svgEl.querySelector('[data-group-id="g-store"]').classList.contains('av-dim')).toBe(false);
    expect(inst.svgEl.querySelector('[data-group-id="g-host"]').classList.contains('av-dim')).toBe(true);
    expect(inst.svgEl.querySelector('[data-node-id="member-neutral"]').classList.contains('av-dim')).toBe(false);
    addedPill.click();

    // g-host has role 'primary' & change 'unchanged'; 'modified' lens matches gateway (first node in g-host)
    // and keeps container g-host visible, but MUST dim later sibling node 'guard' (change 'unchanged') in g-host!
    const modPill = childWin.document.querySelector('[data-av-lens-change="modified"]');
    modPill.click();
    expect(inst.svgEl.querySelector('[data-node-id="gateway"]').classList.contains('av-dim')).toBe(false);
    expect(inst.svgEl.querySelector('[data-group-id="g-host"]').classList.contains('av-dim')).toBe(false);
    expect(inst.svgEl.querySelector('[data-node-id="guard"]').classList.contains('av-dim')).toBe(true);
    modPill.click();

    // 3. Full pointerdown -> pointerup -> click on destination node completes 2-node Route tracing!
    inst.selectNode('gateway', false);
    const routeBtn = Array.from(passport.querySelectorAll('button')).find((b) => b.textContent === '追踪路径');
    routeBtn.click();
    expect(inst.state.routePicking).toBe(true);

    const targetNode = inst.svgEl.querySelector('[data-node-id="ext-client"]');
    targetNode.dispatchEvent(new childWin.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
    targetNode.dispatchEvent(new childWin.MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 50, clientY: 50 }));
    targetNode.dispatchEvent(new childWin.MouseEvent('click', { bubbles: true, button: 0 }));
    expect(inst.state.routePicking).toBe(false);
    expect(inst.state.routeNodes).toEqual(['gateway', 'guard', 'grant-db', 'ext-client']);
    expect(passport.hidden).toBe(false);

    // 4. Dragging blank canvas (> 4px) does NOT close Passport; clean tap on blank canvas DOES close it
    viewport.dispatchEvent(new childWin.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    viewport.dispatchEvent(new childWin.MouseEvent('pointermove', { bubbles: true, button: 0, clientX: 45, clientY: 20 }));
    viewport.dispatchEvent(new childWin.MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 45, clientY: 20 }));
    expect(passport.hidden).toBe(false);

    viewport.dispatchEvent(new childWin.MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    viewport.dispatchEvent(new childWin.MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    expect(passport.hidden).toBe(true);
  });

  it('includes portrait-sidebar responsive CSS rules, auto-collapses radar on <=640px, and re-fits across breakpoint resizes', () => {
    const vCss = buildViewerCss();
    expect(vCss).toContain('@media (max-width:720px)');
    expect(vCss).toContain('.av-passport{top:auto;left:8px;right:8px;bottom:8px;width:auto;max-height:min(48vh,calc(100% - 16px))}');
    expect(vCss).toContain('.av-lensbar{flex-wrap:nowrap;overflow-x:auto');

    // compactCss preserves CSS string literals containing colons/commas/semicolons/comment tokens
    expect(compactCss('/* drop */ .a{content:"x: y /* keep */, z; w";width:calc(100% - 16px)} .b :hover{color:red}')).toBe(
      '.a{content:"x: y /* keep */, z; w";width:calc(100% - 16px)}.b :hover{color:red}',
    );

    const eCss = buildExplainerCss();
    expect(eCss).toContain('@media (max-width:680px)');
    expect(eCss).toContain('.av-kpi-grid{grid-template-columns:repeat(auto-fit,minmax(132px,1fr))');
    expect(eCss).toContain('.av-exp-toc{flex-wrap:nowrap;overflow-x:auto');

    const html = renderDiagramHtml(createArchitectureScene());
    // Narrow 420px dock -> radar collapses by default and toggles cleanly
    const narrow = mountInAnymuxHost(html, { innerWidth: 420 });
    const narrowRadar = narrow.childWin.document.querySelector('[data-av-radar]');
    const narrowBtn = narrow.childWin.document.querySelector('[data-av-action="toggle-radar"]');
    expect(narrowRadar.hidden).toBe(true);
    expect(narrowBtn.getAttribute('aria-pressed')).toBe('false');
    narrowBtn.click();
    expect(narrowRadar.hidden).toBe(false);
    expect(narrowBtn.getAttribute('aria-pressed')).toBe('true');

    // Wide 1024px dock -> resize down to 360px re-fits untouched canvas & collapses untouched radar,
    // while wide-back then respects manual zoom & manual radar toggle!
    const wide = mountInAnymuxHost(html, { innerWidth: 1024 });
    const wideInst = wide.childWin.__AnymuxViz.getInstances()[0];
    const wideVp = wide.childWin.document.querySelector('[data-av-viewport]');
    const wideRadar = wide.childWin.document.querySelector('[data-av-radar]');
    const wideBtn = wide.childWin.document.querySelector('[data-av-action="toggle-radar"]');
    let vpW = 1024;
    Object.defineProperty(wideVp, 'clientWidth', { get: () => vpW, configurable: true });
    Object.defineProperty(wideVp, 'clientHeight', { value: 600, configurable: true });
    wide.childWin.dispatchEvent(new wide.childWin.Event('resize'));
    const scaleWide = wideInst.state.scale;
    expect(wideRadar.hidden).toBe(false);

    // Resize narrow (untransformed & untoggled): fits narrower dock AND hides radar
    vpW = 360;
    wide.childWin.dispatchEvent(new wide.childWin.Event('resize'));
    expect(wideInst.state.scale).toBeLessThan(scaleWide);
    expect(wideRadar.hidden).toBe(true);
    expect(wideBtn.getAttribute('aria-pressed')).toBe('false');

    // After manual zoom & manual radar open, resize preserves BOTH user preferences
    wideBtn.click();
    wide.childWin.document.querySelector('[data-av-action="zoom-in"]').click();
    const manualScale = wideInst.state.scale;
    vpW = 900;
    wide.childWin.dispatchEvent(new wide.childWin.Event('resize'));
    expect(wideInst.state.scale).toBe(manualScale);
    expect(wideRadar.hidden).toBe(false);
  });
});

describe('lib/viz/explainer.js — editorial layout, 8 semantic blocks, inline diagram (no iframe) & Bridge v2', () => {
  it('renders Verdict + all 7 panel kinds natively with zero nested iframes and full Bridge v2 & theme preservation', () => {
    const { spec } = createExplainerFixture();
    const html = renderExplainerHtml(spec);

    expect(html).toContain('<meta name="anymux-presentation" content="1">');
    expect(html).toContain('<meta name="anymux-view-kind" content="explainer">');
    expect(html).not.toMatch(/<iframe\b/i);
    expect(html).toContain('data-av-viewer="embedded"');
    expect(html).toContain('av-cmp-good');
    expect(html).toContain('av-cmp-caution');
    expect(html).toContain('av-cmp-bad');
    expect(html).toContain('data-panel-kind="metrics"');
    expect(html).toContain('data-panel-kind="steps"');
    expect(html).toContain('data-panel-kind="diff-summary"');
    expect(html).toContain('data-panel-kind="callout"');
    expect(html).toContain('data-panel-kind="evidence"');

    const { hostWin, frame, childWin, invokeSpy } = mountInAnymuxHost(html);

    // Inline Tier 2 diagram boots natively in same DOM
    const instances = childWin.__AnymuxViz.getInstances();
    expect(instances).toHaveLength(1);
    instances[0].selectNode('guard', false);
    expect(instances[0].state.selectedId).toBe('guard');

    // Diff summary card invokes open-source
    const diffCard = childWin.document.querySelector('.av-diff-card[data-av-open-source="lib/viz/viewer-runtime.js"]');
    diffCard.click();
    expect(invokeSpy).toHaveBeenCalledWith('open-source', {
      path: 'lib/viz/viewer-runtime.js',
      line: 45,
      endLine: 90,
    });

    // Evidence SRC badge invokes open-source without closing <details open>
    const details = childWin.document.querySelector('.av-evidence-card');
    expect(details.open).toBe(true);
    const evSrc = details.querySelector('.av-src-chip');
    evSrc.click();
    expect(invokeSpy).toHaveBeenCalledWith('open-source', {
      path: 'lib/viz/theme.js',
      line: 10,
      endLine: 24,
    });
    expect(details.open).toBe(true);

    // Open-question callout invokes prefill-terminal
    const discussBtn = childWin.document.querySelector('.av-callout[data-tone="open-question"] [data-av-prefill-terminal]');
    discussBtn.click();
    expect(invokeSpy).toHaveBeenCalledWith('prefill-terminal', {
      text: expect.stringContaining('Chrome'),
    });

    // Theme change preserves <details open>, checkbox state, AND inline diagram selection!
    const checkboxes = childWin.document.querySelectorAll('.av-step-check');
    checkboxes[1].checked = true;
    hostWin.Theme.apply('misty-ink');
    childWin.dispatchEvent(new childWin.MessageEvent('message', {
      source: hostWin,
      origin: 'https://panel.test',
      data: hostWin.PanelPresentation.getTheme(frame),
    }));
    expect(details.open).toBe(true);
    expect(checkboxes[1].checked).toBe(true);
    expect(instances[0].state.selectedId).toBe('guard');
  });

  it('supports embeddedScenes passed as Map/Array/Object and blocks malicious href/XSS in Explainer fields', () => {
    const { archScene } = createExplainerFixture();
    const xssExplainer = {
      type: 'explainer',
      title: 'Safe <script>window.__xss=1</script> Title',
      meta: { parentHref: 'javascript:alert(1)' },
      verdict: { summary: '<img src=x onerror="window.__xss=2">', tone: 'warning' },
      panels: [
        { kind: 'diagram', title: '内联图 1', ref: 'javascript:evil()' },
        { kind: 'callout', tone: 'danger', title: '警告', body: '<b>raw</b>' },
      ],
    };

    for (const embeddedScenes of [
      new Map([[0, archScene]]),
      [{ panelIndex: 0, scene: archScene }],
      { 0: archScene },
    ]) {
      const html = renderExplainerHtml(xssExplainer, { embeddedScenes });
      expect(html).toContain('data-av-viewer="embedded"');
      expect(html).not.toContain('javascript:');
      expect(html).not.toContain('<script>window.__xss=1');
      expect(html).not.toContain('<img src=x onerror');
      expect(html).not.toContain('<iframe');
    }
  });

  it('prevents ref-only diagram panels from stealing later panelIndex scenes and aligns mixed-label comparison rows', () => {
    const { archScene } = createExplainerFixture();
    const spec = {
      type: 'explainer',
      title: 'Panel Index & Table Alignment',
      verdict: { summary: 'Strict alignment checks', tone: 'info' },
      panels: [
        { kind: 'diagram', title: '外部链接图', ref: './external.viz.html' },
        { kind: 'diagram', title: '内联交互图', spec: { type: 'architecture', title: 'Inline' } },
        {
          kind: 'comparison',
          title: '混合行标签对比表',
          columns: ['方案 A', '方案 B'],
          rows: [
            { label: '延迟', cells: ['10ms', '50ms'] },
            { cells: ['无标签行值1', '无标签行值2'] },
          ],
        },
      ],
    };
    const html = renderExplainerHtml(spec, {
      embeddedScenes: [{ panelIndex: 1, panelId: 'panel-1', scene: archScene }],
    });
    const dom = new JSDOM(html);
    const panel0 = dom.window.document.getElementById('av-panel-0');
    const panel1 = dom.window.document.getElementById('av-panel-1');
    // Panel 0 (ref-only) must NOT render Panel 1's inline SVG!
    expect(panel0.querySelector('[data-av-viewer="embedded"]')).toBeNull();
    expect(panel0.querySelector('[data-av-open-sibling="./external.viz.html"]')).not.toBeNull();
    // Panel 1 renders its own inline diagram
    expect(panel1.querySelector('[data-av-viewer="embedded"]')).not.toBeNull();

    // Comparison table: thead has 3 columns (维度 + 方案 A + 方案 B), EVERY tbody row has 3 <td> cells!
    const table = dom.window.document.querySelector('.av-table');
    const thCount = table.querySelectorAll('thead th').length;
    expect(thCount).toBe(3);
    const rows = Array.from(table.querySelectorAll('tbody tr'));
    expect(rows).toHaveLength(2);
    for (const tr of rows) {
      expect(tr.querySelectorAll('td').length).toBe(thCount);
    }

    // Panel 0 has id='panel-0' (ref-only), while embeddedScenes has { panelIndex: 1, panelId: 'panel-0' }!
    // Strict panelIndex priority ensures Panel 0 NEVER steals Panel 1's scene via colliding panelId.
    const collidingSpec = {
      type: 'explainer',
      title: 'PanelIndex Priority & Diff Source Match',
      verdict: { summary: 'Collision & diff line checks', tone: 'info' },
      panels: [
        { id: 'panel-0', kind: 'diagram', title: '外部链接图', ref: './external.viz.html' },
        { id: 'panel-1', kind: 'diagram', title: '内联交互图', spec: { type: 'architecture', title: 'Inline' } },
        {
          kind: 'diff-summary',
          title: '变更文件',
          files: [
            { path: 'lib/a.js', status: 'modified', sources: [{ file: 'lib/other.js', lines: [99, 120] }] },
            { path: 'lib/b.js', status: 'modified', sources: [{ file: 'lib/b.js', lines: [12, 20] }] },
          ],
        },
      ],
    };
    const colHtml = renderExplainerHtml(collidingSpec, {
      embeddedScenes: [{ panelIndex: 1, panelId: 'panel-0', scene: archScene }],
    });
    const colDom = new JSDOM(colHtml);
    expect(colDom.window.document.getElementById('av-panel-0').querySelector('[data-av-viewer="embedded"]')).toBeNull();
    expect(colDom.window.document.getElementById('av-panel-1').querySelector('[data-av-viewer="embedded"]')).not.toBeNull();

    // Diff card lib/a.js must NOT adopt line 99 from unrelated lib/other.js; lib/b.js DOES adopt its matching lines 12-20
    const diffA = colDom.window.document.querySelector('.av-diff-card[data-av-open-source="lib/a.js"]');
    const diffB = colDom.window.document.querySelector('.av-diff-card[data-av-open-source="lib/b.js"]');
    expect(diffA.hasAttribute('data-av-line')).toBe(false);
    expect(diffB.getAttribute('data-av-line')).toBe('12');
    expect(diffB.getAttribute('data-av-end-line')).toBe('20');
  });
});

describe('lib/viz/index.js — exportViz pipeline & optional full buildViz integration', () => {
  it('extracts ONLY the canonical diagram SVG from built HTML (excluding radar & chrome) and writes atomically', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'anymux-viz-render-test-'));
    tempDirs.push(dir);
    const scene = createArchitectureScene();
    const html = renderDiagramHtml(scene);

    const extracted = extractPrimarySvgFromHtml(html);
    expect(extracted).toContain('data-av-svg="canonical"');
    expect(extracted).not.toContain('av-radar-svg');
    expect(extracted).not.toContain('av-hud');

    const outSvg = join(dir, 'nested', 'arch.svg');
    const res = await exportViz(html, { format: 'svg', theme: 'dark', outputPath: outSvg });
    expect(res.ok).toBe(true);
    expect(res.format).toBe('svg');
    expect(res.outputPath).toBe(resolve(outSvg));
    expect(res.content).toContain(DARK_FALLBACK_TOKENS['--pp-bg']);
    expect(res.content).not.toContain('data-av-transient');
    expect(res.content).not.toContain('av-radar');
    expect(await readFile(outSvg, 'utf8')).toBe(res.content);

    // Direct SceneGraph export with auto dual-theme
    const sgRes = await exportViz(scene, { format: 'svg', theme: 'auto' });
    expect(sgRes.ok).toBe(true);
    expect(sgRes.content).toContain('@media (prefers-color-scheme: dark)');
    expect(sgRes.content).toContain('Anymux 请求与呈现架构');
  });

  it('returns an actionable diagnostic when PNG export is requested without a local CLI rasterizer', async () => {
    const res = await exportViz(createArchitectureScene(), {
      format: 'png',
      _rasterizerOverride: null,
    });
    expect(res.ok).toBe(false);
    expect(res.format).toBe('png');
    expect(res.code).toBe('NO_PNG_RASTERIZER');
    expect(res.message).toBeTruthy();
    expect(res.hint).toContain('PNG');
    expect(res.error.code).toBe('NO_PNG_RASTERIZER');
    expect(res.error.hint).toContain('PNG');
  });

  it('hardens Chrome PNG rasterizer wrapper with strict CSP, static base64 <img>, and no --no-sandbox flag', () => {
    const args = buildChromeRasterizerArgs('file:///tmp/render.html', '/tmp/out.png', { width: 800, height: 500 });
    expect(args).not.toContain('--no-sandbox');
    expect(args).toContain('--headless=new');

    const wrapper = buildChromeRasterizerWrapperHtml('<svg xmlns="http://www.w3.org/2000/svg"></svg>', { width: 800, height: 500 });
    expect(wrapper).toContain("default-src 'none'; img-src data:; style-src 'unsafe-inline'");
    expect(wrapper).toContain('<img src="data:image/svg+xml;base64,');
    expect(wrapper).not.toContain('<svg');
  });

  const hasResvg = existsSync('/opt/homebrew/bin/resvg') || existsSync('/usr/local/bin/resvg');
  it.skipIf(!hasResvg)('exports non-all-black PNGs matching exact light and dark theme RGB pixels via resvg', async () => {
    const resvgBin = existsSync('/opt/homebrew/bin/resvg') ? '/opt/homebrew/bin/resvg' : '/usr/local/bin/resvg';
    const decodeTopLeftAndNonBlack = (buf) => {
      expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      let offset = 8, width = 0, height = 0, colorType = 0;
      const idats = [];
      while (offset < buf.length) {
        const len = buf.readUInt32BE(offset);
        const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
        const data = buf.subarray(offset + 8, offset + 8 + len);
        if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); colorType = data[9]; }
        else if (type === 'IDAT') idats.push(data);
        offset += 12 + len;
      }
      const raw = zlib.inflateSync(Buffer.concat(idats));
      const bpp = colorType === 6 ? 4 : 3;
      const stride = width * bpp + 1;
      const prev = Buffer.alloc(width * bpp);
      const curr = Buffer.alloc(width * bpp);
      const paeth = (a, b, c) => {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      };
      let firstRgb = null, nonBlack = 0, total = 0;
      const buckets = new Set();
      for (let y = 0; y < Math.min(height, 400); y++) {
        const f = raw[y * stride];
        for (let i = 0; i < width * bpp; i++) {
          const x = raw[y * stride + 1 + i];
          const a = i >= bpp ? curr[i - bpp] : 0;
          const b = prev[i];
          const c = i >= bpp ? prev[i - bpp] : 0;
          curr[i] = f === 0 ? x : f === 1 ? (x + a) & 255 : f === 2 ? (x + b) & 255 : f === 3 ? (x + ((a + b) >> 1)) & 255 : (x + paeth(a, b, c)) & 255;
        }
        curr.copy(prev);
        if (y === 2) firstRgb = [curr[2 * bpp], curr[2 * bpp + 1], curr[2 * bpp + 2]];
        if (y % 8 === 0) {
          for (let x = 0; x < width; x += 8) {
            const r = curr[x * bpp], g = curr[x * bpp + 1], b = curr[x * bpp + 2];
            total++;
            if (r > 5 || g > 5 || b > 5) nonBlack++;
            buckets.add(`${r >> 4},${g >> 4},${b >> 4}`);
          }
        }
      }
      return { firstRgb, nonBlackRatio: nonBlack / total, distinctBuckets: buckets.size };
    };

    const scene = createArchitectureScene();
    const lightPng = await exportViz(scene, { format: 'png', theme: 'light', _rasterizerOverride: { kind: 'resvg', bin: resvgBin } });
    const darkPng = await exportViz(scene, { format: 'png', theme: 'dark', _rasterizerOverride: { kind: 'resvg', bin: resvgBin } });
    expect(lightPng.ok).toBe(true);
    expect(darkPng.ok).toBe(true);

    const lightStats = decodeTopLeftAndNonBlack(lightPng.content);
    const darkStats = decodeTopLeftAndNonBlack(darkPng.content);
    expect(lightStats.firstRgb).toEqual([242, 245, 250]); // #f2f5fa
    expect(darkStats.firstRgb).toEqual([7, 25, 29]);       // #07191d
    expect(lightStats.nonBlackRatio).toBeGreaterThan(0.95);
    expect(darkStats.nonBlackRatio).toBeGreaterThan(0.95);
    expect(lightStats.distinctBuckets).toBeGreaterThanOrEqual(15);
    expect(darkStats.distinctBuckets).toBeGreaterThanOrEqual(15);
  });

  const hasVizCore = existsSync(resolve('lib/viz/schemas.js'));
  it.skipIf(!hasVizCore)('runs full end-to-end guideViz + buildViz + exportViz when viz-core is integrated', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'anymux-viz-e2e-'));
    tempDirs.push(dir);
    const all = guideViz();
    expect(all.types.length).toBeGreaterThanOrEqual(11);
    for (const type of all.types) {
      const guide = guideViz(type);
      const outHtml = join(dir, `${type}.html`);
      const built = await buildViz(guide.example, { outputPath: outHtml });
      expect(built.ok).toBe(true);
      expect(built.html).toContain('<meta name="anymux-presentation" content="1">');
      expect(await readFile(outHtml, 'utf8')).toBe(built.html);
    }
  });
});
