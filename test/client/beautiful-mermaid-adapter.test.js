import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const bundleSrc = readFileSync('plugins/markdown/client/vendor/markdown/beautiful-mermaid.bundle.js', 'utf8');
const markdownItSrc = readFileSync('plugins/markdown/client/vendor/markdown/markdown-it.min.js', 'utf8');
const adapterSrc = readFileSync('plugins/files/client/js/beautiful-mermaid-adapter.js', 'utf8');
const previewSrc = readFileSync('plugins/files/client/js/file-preview.js', 'utf8');
const themesSrc = readFileSync('plugins/ui/client/js/theme.js', 'utf8');

const windows = [];
afterEach(() => {
  windows.splice(0).forEach((w) => { try { w.close(); } catch (_) {} });
});

function createAdapterEnv({ loadBundle = true } = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'https://panel.test/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  windows.push(window);
  window.eval(themesSrc);
  if (loadBundle) window.eval(bundleSrc);
  window.eval(adapterSrc);
  return { window, adapter: window.AnymuxBeautifulMermaid };
}

describe('AnymuxBeautifulMermaid offline adapter', () => {
  it('renders all 6 supported Mermaid diagram types synchronously with live Anymux CSS vars and zero CDN font imports', () => {
    const { adapter } = createAdapterEnv();
    const cases = [
      ['flowchart', 'flowchart LR\n  A[Client] --> B{Gateway}\n  B -->|ok| C[(DB)]'],
      ['flowchart', '%% leading comment\ngraph TD\n  Start --> End'],
      ['flowchart', 'flowchart\n  One --> Two'],
      ['state', 'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Running: start\n  Running --> [*]'],
      ['state', 'stateDiagram\n  [*] --> Ready'],
      ['sequence', 'sequenceDiagram\n  Alice->>Bob: Request\n  Bob-->>Alice: Response'],
      ['class', 'classDiagram\n  class Service {\n    +run()\n  }\n  Service <|-- AuthService'],
      ['class', 'classDiagram-v2\n  class Node {\n    +id\n  }'],
      ['er', 'erDiagram\n  USER ||--o{ ORDER : places'],
      ['xychart', 'xychart-beta\n  title "Latency"\n  x-axis [p50, p95, p99]\n  bar [12, 34, 88]'],
    ];

    for (const [expectedType, code] of cases) {
      expect(adapter.detectType(code), code).toBe(expectedType);
      expect(adapter.isSupported(code), code).toBe(true);
      const svg = adapter.render(code);
      expect(typeof svg, code).toBe('string');
      expect(svg, code).toContain('<svg');
      expect(svg, code).toContain('var(--bg-primary');
      expect(svg, code).toContain('var(--text-primary');
      expect(svg, code).toContain('var(--bg-card');
      expect(svg, code).toContain('var(--border');
      expect(svg, code).toContain('var(--text-secondary');
      expect(svg, code).toContain('var(--accent-blue');
      // Zero external Google Fonts network requests!
      expect(svg, code).not.toContain('fonts.googleapis.com');
      expect(svg, code).not.toContain('@import');
    }
  });

  it('returns null cleanly for unsupported Mermaid diagram types, custom init directives, and syntax errors', () => {
    const { adapter } = createAdapterEnv();
    const unsupported = [
      'gantt\n  title A Gantt\n  section S\n  Task :a1, 2026-01-01, 5d',
      'pie title Pets\n  "Dogs" : 50\n  "Cats" : 50',
      'mindmap\n  root((Central))\n    Branch A',
      'timeline\n  title History\n  2024 : Launch',
      'gitGraph\n  commit\n  branch dev',
      'journey\n  title My day',
      '%%{init: {"theme": "forest"}}%%\nflowchart LR\n  A --> B',
      '',
    ];
    for (const code of unsupported) {
      expect(adapter.detectType(code), code).toBeNull();
      expect(adapter.isSupported(code), code).toBe(false);
      expect(adapter.render(code), code).toBeNull();
    }

    // Renderer exception inside an otherwise supported header returns null instead of throwing.
    const bm = createAdapterEnv({ loadBundle: false });
    bm.window.BeautifulMermaid = {
      renderMermaidSVG: () => { throw new Error('simulated parse failure'); },
    };
    expect(bm.adapter.render('flowchart LR\n  A --> B')).toBeNull();
  });

  it('safely normalizes semicolon-separated flowchart statements while preserving quoted/entity labels and falling back for unsupported semicolon syntax', () => {
    const { adapter } = createAdapterEnv();

    // Multi-statement line with trailing semicolon: must preserve ALL 3 nodes and BOTH edges!
    const svg1 = adapter.render('flowchart TD\nA --> B; B --> C;');
    expect(svg1).not.toBeNull();
    expect([...svg1.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1])).toEqual(['A', 'B', 'C']);
    expect([...svg1.matchAll(/class="edge"/g)]).toHaveLength(2);

    // Header + statements on a single semicolon-separated line.
    const svg2 = adapter.render('flowchart LR; A --> B; B --> C');
    expect(svg2).not.toBeNull();
    expect([...svg2.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1])).toEqual(['A', 'B', 'C']);
    expect([...svg2.matchAll(/class="edge"/g)]).toHaveLength(2);

    // Semicolons inside quotes, pipe edge labels, apostrophes, and HTML entities must NOT split statements!
    const svg3 = adapter.render('flowchart TD\nA["a;b"] -->|x;y| B[User\'s &amp; Co]; B --> C');
    expect(svg3).not.toBeNull();
    expect([...svg3.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1])).toEqual(['A', 'B', 'C']);
    expect([...svg3.matchAll(/class="edge"/g)]).toHaveLength(2);
    expect(svg3).toContain('a;b');
    expect(svg3).toContain('x;y');

    // Harmless trailing semicolon on style line works cleanly.
    const svgStyle = adapter.render('flowchart TD\nA --> B\nstyle A fill:#f00,stroke:#333;');
    expect(svgStyle).not.toBeNull();
    expect([...svgStyle.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1])).toEqual(['A', 'B']);

    // Unsupported mid-line semicolon syntax (stateDiagram / style) falls back cleanly to standard Mermaid instead of silently dropping nodes.
    expect(adapter.isSupported('stateDiagram-v2\n[*] --> A; A --> B')).toBe(false);
    expect(adapter.render('stateDiagram-v2\n[*] --> A; A --> B')).toBeNull();
    expect(adapter.isSupported('flowchart TD\nA --> B\nstyle A fill:#f00;stroke:#333')).toBe(false);
    expect(adapter.render('flowchart TD\nA --> B\nstyle A fill:#f00;stroke:#333')).toBeNull();
  });

  it('normalizes unspaced flowchart arrows while preserving quoted/bracket labels and falls back on unsupported arrow operators', () => {
    const { adapter } = createAdapterEnv();

    const arrowCases = [
      ['flowchart TD\nA-->B', ['A', 'B'], 1],
      ['flowchart TD\nA---B', ['A', 'B'], 1],
      ['flowchart TD\nA-.->B', ['A', 'B'], 1],
      ['flowchart TD\nA-.-B', ['A', 'B'], 1],
      ['flowchart TD\nA==>B', ['A', 'B'], 1],
      ['flowchart TD\nA<-->B', ['A', 'B'], 1],
      ['flowchart TD\nA-->|yes|B', ['A', 'B'], 1],
      ['flowchart TD\nA--yes-->B', ['A', 'B'], 1],
      ['flowchart TD\napi-gw-->db-1', ['api-gw', 'db-1'], 1],
      ['flowchart LR\nA-->B-->C', ['A', 'B', 'C'], 2],
      ['flowchart TD\nA[foo-->bar]-->B["x---y"]', ['A', 'B'], 1],
    ];
    for (const [src, expectedNodes, expectedEdges] of arrowCases) {
      expect(adapter.isSupported(src), src).toBe(true);
      const svg = adapter.render(src);
      expect(svg, src).not.toBeNull();
      expect([...svg.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]), src).toEqual(expectedNodes);
      expect([...svg.matchAll(/class="edge"/g)], src).toHaveLength(expectedEdges);
    }
    const labelPreserved = adapter.render('flowchart TD\nA[foo-->bar]-->B["x---y"]');
    expect(labelPreserved).toContain('foo--&gt;bar');
    expect(labelPreserved).toContain('x---y');

    // Unsupported arrow operators must return null instead of silently dropping nodes/edges.
    for (const unsupported of [
      'flowchart TD\nA o--o B',
      'flowchart TD\nA x--x B',
      'flowchart TD\nA~~~B',
      'flowchart TD\nA===>B',
    ]) {
      expect(adapter.isSupported(unsupported), unsupported).toBe(false);
      expect(adapter.render(unsupported), unsupported).toBeNull();
    }
  });

  it('conservatively falls back on non-ASCII bare flowchart IDs, Mermaid v11 @{...} shapes, and zero-size/empty SVGs while keeping Chinese labels', () => {
    const { adapter } = createAdapterEnv();

    // Chinese inside labels, pipe edge labels, inline edge labels, and subgraphs works natively!
    for (const validCn of [
      'flowchart TD\nA[用户] --> B[网关] --> C[(数据库)]',
      'flowchart TD\nA -->|中文标签| B[中文节点]',
      'flowchart TD\nA -- 中文标签 --> B',
      'flowchart TD\nsubgraph 中文分组\n  A[入口] --> B[出口]\nend',
    ]) {
      expect(adapter.isSupported(validCn), validCn).toBe(true);
      const svg = adapter.render(validCn);
      expect(svg, validCn).not.toBeNull();
      expect([...svg.matchAll(/class="edge"/g)].length, validCn).toBeGreaterThanOrEqual(1);
    }

    // Valid capitalized node IDs "End" / "END" must NOT be misclassified as lowercase subgraph "end" directive!
    for (const endValid of ['flowchart TD\nEnd-->B', 'flowchart TD\nEnd --> B']) {
      expect(adapter.isSupported(endValid), endValid).toBe(true);
      const svg = adapter.render(endValid);
      expect(svg, endValid).not.toBeNull();
      expect([...svg.matchAll(/data-id="([^"]+)"/g)].map((m) => m[1]), endValid).toEqual(['End', 'B']);
      expect([...svg.matchAll(/class="edge"/g)], endValid).toHaveLength(1);
    }

    // Bare non-ASCII node IDs and Mermaid v11 @{ shape: ... } syntax (including after "End" node!) must return null to fall back cleanly to standard Mermaid.
    for (const fallbackCase of [
      'flowchart TD\n用户 --> 网关 --> 数据库',
      'flowchart TD\nA --> 数据库',
      'flowchart TD\nEnd-->数据库',
      'flowchart TD\nA@{ shape: rect, label: "Hello World" } --> B',
      'flowchart TD\nEnd@{ shape: rect } --> B',
    ]) {
      expect(adapter.isSupported(fallbackCase), fallbackCase).toBe(false);
      expect(adapter.render(fallbackCase), fallbackCase).toBeNull();
    }

    // Zero-size or empty SVG shells emitted by renderer must be rejected cleanly.
    const emptyEnv = createAdapterEnv({ loadBundle: false });
    emptyEnv.window.BeautifulMermaid = {
      renderMermaidSVG: () => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 0 0" width="0" height="0"></svg>',
    };
    expect(emptyEnv.adapter.render('flowchart TD\nA --> B')).toBeNull();

    emptyEnv.window.BeautifulMermaid = {
      renderMermaidSVG: () => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" width="100" height="50"><defs><path d="M0 0"/></defs><style>text{}</style></svg>',
    };
    expect(emptyEnv.adapter.render('flowchart TD\nA --> B')).toBeNull();
  });

  it('updates SVG theme fallback variables in-place via syncThemeVars without replacing the SVG node', () => {
    const { window, adapter } = createAdapterEnv();
    window.Theme.apply('tokyo-night');
    const container = window.document.createElement('div');
    container.setAttribute('data-fp-beautiful-mermaid', '1');
    container.innerHTML = adapter.render('flowchart LR\n  A --> B');
    window.document.body.appendChild(container);
    const svgBefore = container.querySelector('svg');
    const darkBg = svgBefore.style.getPropertyValue('--bg');

    window.Theme.apply('frost-peak');
    expect(adapter.syncThemeVars(window.document)).toBe(1);
    const svgAfter = container.querySelector('svg');
    expect(svgAfter).toBe(svgBefore);
    expect(svgAfter.style.getPropertyValue('--bg')).not.toBe(darkBg);
    expect(svgAfter.style.getPropertyValue('--bg')).toContain('var(--bg-primary');
  });

  it('renders supported Mermaid offline in FilePreview with zoom/dialog preserved and falls back to Mermaid for gantt', async () => {
    const dom = new JSDOM('<div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div>', {
      url: 'https://panel.test/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const { window } = dom;
    windows.push(window);
    window.eval(themesSrc);
    window.eval(adapterSrc);

    const loadedScripts = [];
    const origAppend = window.document.head.appendChild.bind(window.document.head);
    window.document.head.appendChild = (node) => {
      const res = origAppend(node);
      if (node && node.tagName === 'SCRIPT' && node.src) {
        loadedScripts.push(node.getAttribute('src') || node.src);
        if (node.src.includes('beautiful-mermaid.bundle.js')) {
          window.eval(bundleSrc);
        } else if (node.src.includes('markdown-it.min.js')) {
          window.eval(markdownItSrc);
        }
        queueMicrotask(() => node.onload && node.onload());
      } else if (node && node.tagName === 'LINK') {
        queueMicrotask(() => node.onload && node.onload());
      }
      return res;
    };

    window.hljs = { getLanguage: () => false, highlight: (s) => ({ value: s }), highlightElement: vi.fn() };
    const cdnMermaidRender = vi.fn(async () => ({ svg: '<svg viewBox="0 0 200 100"><text>GANTT</text></svg>' }));
    window.mermaid = { initialize: vi.fn(), render: cdnMermaidRender };
    window.Api = { activeServerId: () => 'local', nodeUrl: (_s, p) => p };

    new Function('window', 'document', 'fetch', 'Auth', previewSrc)(window, window.document, vi.fn(), undefined);

    // 1. Supported diagram: uses offline beautiful-mermaid bundle, zero CDN mermaid.min.js load!
    const box = window.document.createElement('div');
    window.document.body.appendChild(box);
    await window.FilePreview.renderInto(box, {
      info: { absPath: '/repo/doc.md', isText: true, isMarkdown: true, size: 60, mtimeMs: 1 },
      name: '/repo/doc.md',
      content: '```mermaid\nflowchart LR\n  A[Start] --> B[End]\n```',
      language: 'markdown',
    });
    await new Promise((r) => setTimeout(r, 20));

    expect(loadedScripts.some((s) => s.includes('beautiful-mermaid.bundle.js'))).toBe(true);
    expect(loadedScripts.some((s) => s.includes('unpkg.com/mermaid'))).toBe(false);
    expect(cdnMermaidRender).not.toHaveBeenCalled();

    const embed = box.querySelector('.fp-mermaid-embed[data-fp-beautiful-mermaid="1"]');
    expect(embed).not.toBeNull();
    const svg = embed.querySelector('.fp-mermaid-canvas svg');
    expect(svg).not.toBeNull();

    // Existing zoom/lightbox toolbar UX is preserved!
    embed.querySelector('.fp-mermaid-open').click();
    expect(window.document.querySelector('.fp-mermaid-dialog')).not.toBeNull();
    expect(window.document.querySelector('.fp-mermaid-export')).not.toBeNull();
    window.document.querySelector('.fp-mermaid-close').click();

    // Theme change updates variables without calling window.mermaid.render!
    window.Theme.apply('frost-peak');
    await window.FilePreview._test.refreshMermaidTheme();
    expect(cdnMermaidRender).not.toHaveBeenCalled();
    expect(box.querySelector('.fp-mermaid-canvas svg')).toBe(svg);

    // 2. Unsupported diagram (gantt): falls back cleanly to standard Mermaid.
    const ganttBox = window.document.createElement('div');
    window.document.body.appendChild(ganttBox);
    await window.FilePreview.renderInto(ganttBox, {
      info: { absPath: '/repo/gantt.md', isText: true, isMarkdown: true, size: 60, mtimeMs: 1 },
      name: '/repo/gantt.md',
      content: '```mermaid\ngantt\n  title Plan\n  section S\n  Task :a1, 2026-01-01, 2d\n```',
      language: 'markdown',
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(cdnMermaidRender).toHaveBeenCalledTimes(1);
    expect(ganttBox.querySelector('.fp-mermaid-embed')).not.toBeNull();
    expect(ganttBox.querySelector('[data-fp-beautiful-mermaid="1"]')).toBeNull();
  });
});
