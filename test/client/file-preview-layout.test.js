import { describe, it, expect, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import { pageStyles } from '../helpers/pages.js';

const INSTANCE = '1873:1700000000';

const source = fs.readFileSync('plugins/files/client/js/file-preview.js', 'utf8');
const appSource = fs.readFileSync('plugins/ui/client/js/app.js', 'utf8');
const msAppSource = fs.readFileSync('plugins/ui/client/js/ms-app.js', 'utf8');
const styles = pageStyles();
const paletteSource = fs.readFileSync('plugins/ui/client/js/command-palette.js', 'utf8');
const workspaceStyles = fs.readFileSync('plugins/ui/client/css/workspace.css', 'utf8');

function createPreview({ storage = {}, missingPaths = [], context = ['local', '@0'], auth } = {}) {
  const dom = new JSDOM(
    '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div></body>',
    { url: 'https://panel.test/' }
  );
  Object.defineProperty(dom.window, 'innerWidth', { value: 1440, configurable: true });
  Object.entries(storage).forEach(([key, value]) => dom.window.localStorage.setItem(key, value));

  const fetch = vi.fn((url) => {
    const parsed = new URL(String(url), 'https://panel.test/');
    const path = parsed.searchParams.get('path') || '/tmp';
    if (String(url).includes('/api/files/info')) {
      if (missingPaths.includes(path)) {
        return Promise.resolve({
          status: 404,
          json: () => Promise.resolve({ success: false, data: null, error: 'File not found' }),
        });
      }
      return Promise.resolve({
        status: 200,
        json: () => Promise.resolve({ success: true, data: { isDirectory: true, absPath: path, mtimeMs: 1, size: 0 } }),
      });
    }
    return Promise.resolve({
      status: 200,
      json: () => Promise.resolve({
        success: true,
        data: { absPath: path, parent: '/', entries: [], truncated: false },
      }),
    });
  });

  new Function('window', 'document', 'fetch', 'Auth', source)(dom.window, dom.window.document, fetch, auth);
  const preview = dom.window.FilePreview;
  if (context) preview.switchDockContext(context[0], context[1], context[2] || INSTANCE);
  return { dom, preview, fetch };
}

function createLivePreview({ visible = false } = {}) {
  const dom = new JSDOM(
    '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div></body>',
    { url: 'https://panel.test/' }
  );
  Object.defineProperty(dom.window, 'innerWidth', { value: 1440, configurable: true });
  let hidden = !visible;
  Object.defineProperty(dom.window.document, 'hidden', { get: () => hidden, configurable: true });

  let content = 'name,value\nbefore,1';
  let mtimeMs = 1000;
  let contentFetches = 0;
  let infoError = null;
  let contentFailures = 0;
  let timerId = 0;
  const timers = new Map();
  dom.window.setTimeout = (fn, delay) => {
    const id = ++timerId;
    timers.set(id, { fn, delay });
    return id;
  };
  dom.window.clearTimeout = (id) => timers.delete(id);

  const fetch = vi.fn((url) => {
    const text = String(url);
    if (text.includes('/api/files/info')) {
      if (infoError) {
        return Promise.resolve({
          status: infoError.status || 403,
          json: () => Promise.resolve({ success: false, data: null, error: infoError.message }),
        });
      }
      return Promise.resolve({
        status: 200,
        json: () => Promise.resolve({
          success: true,
          data: {
            absPath: '/tmp/live.csv', size: content.length, mtimeMs,
            isText: true, isImage: false, isPdf: false, isXlsx: false,
            isMarkdown: false, language: null,
          },
        }),
      });
    }
    if (text.includes('/api/files/content')) {
      contentFetches++;
      if (contentFailures > 0) {
        contentFailures--;
        return Promise.resolve({
          status: 500,
          json: () => Promise.resolve({ success: false, data: null, error: 'temporary read failure' }),
        });
      }
      return Promise.resolve({
        status: 200,
        json: () => Promise.resolve({ success: true, data: { content, language: null } }),
      });
    }
    if (text.startsWith('/api/share')) {
      return Promise.resolve({ ok:true, status:200, json:() => Promise.resolve({ success:true,
        data:text.includes('/lan-host') ? { host:'panel.test' } : { shares:[] } }) });
    }
    throw new Error('Unexpected fetch: ' + text);
  });

  new Function('window', 'document', 'fetch', source)(dom.window, dom.window.document, fetch);
  dom.window.FilePreview.switchDockContext('local', '@0', INSTANCE);
  return {
    dom,
    preview: dom.window.FilePreview,
    fetch,
    setFile(next, nextMtime) { content = next; mtimeMs = nextMtime; },
    failNextContent() { contentFailures++; },
    setInfoError(message, status = 403) { infoError = { message, status }; },
    setHidden(next) { hidden = next; dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange')); },
    contentFetches: () => contentFetches,
    timers,
  };
}

function createDirectoryPreview() {
  const dom = new JSDOM(
    '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div></body>',
    { url: 'https://panel.test/' }
  );
  Object.defineProperty(dom.window, 'innerWidth', { value: 1440, configurable: true });

  let rootEntries = [
    { name: 'child', type: 'dir', targetType: null, size: 0, mtime: 1000, isHidden: false },
    { name: 'note.txt', type: 'file', targetType: null, size: 1, mtime: 1000, isHidden: false },
  ];
  let listFetches = 0;
  let heldRoot = null;

  const response = (data) => Promise.resolve({
    status: 200,
    json: () => Promise.resolve({ success: true, data }),
  });
  const fetch = vi.fn((url) => {
    const parsed = new URL(String(url), 'https://panel.test/');
    const path = parsed.searchParams.get('path');
    if (parsed.pathname === '/api/files/info') {
      if (path.endsWith('.txt')) return response({ isText:true, absPath:path, size:7, mtimeMs:2000 });
      return response({ isDirectory: true, absPath: path, size: 64, mtimeMs: 1000 });
    }
    if (parsed.pathname === '/api/files/content') return response({ content:'example', language:null });
    if (parsed.pathname === '/api/files/list') {
      listFetches++;
      if (path === '/root' && heldRoot) return heldRoot.promise;
      if (path === '/root/child') {
        return response({
          absPath: path, parent: '/root', truncated: false, totalCount: 1,
          entries: [{ name: 'inside.txt', type: 'file', targetType: null, size: 7, mtime: 2000, isHidden: false }],
        });
      }
      return response({
        absPath: '/root', parent: '/', entries: rootEntries,
        truncated: false, totalCount: rootEntries.length,
      });
    }
    throw new Error('Unexpected fetch: ' + String(url));
  });

  new Function('window', 'document', 'fetch', source)(dom.window, dom.window.document, fetch);
  return {
    dom,
    preview: dom.window.FilePreview,
    listFetches: () => listFetches,
    setNoteSize(size) { rootEntries = rootEntries.map((entry) => entry.name === 'note.txt' ? { ...entry, size, mtime: 3000 } : entry); },
    holdNextRootList() {
      let resolve;
      const promise = new Promise((done) => { resolve = (data) => done(response(data)); });
      heldRoot = { promise, resolve };
      return heldRoot;
    },
    releaseRootList(data) {
      const held = heldRoot;
      heldRoot = null;
      held.resolve(data);
    },
  };
}

function installPalette(dom) {
  const Router = { serialize: JSON.stringify, go: vi.fn() };
  dom.window.CommandPalette = new Function('window', 'document', 'Router', paletteSource + '; return CommandPalette;')(
    dom.window, dom.window.document, Router,
  );
  return { palette: dom.window.CommandPalette, go: Router.go };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function dockCurrent(dom) {
  dom.window.document.querySelector('[aria-label="在右侧分栏打开"]').click();
}

function openMore(dom) {
  const doc = dom.window.document;
  const trigger = doc.querySelector('.fp-overlay:not(.fp-dock) .fp-btn-more') || doc.querySelector('.fp-dock .fp-btn-more');
  trigger.click();
  return trigger;
}

function runPreviewAction(dom, label) {
  openMore(dom);
  const item = dom.window.document.querySelector('.fp-menu [aria-label="' + label + '"]');
  expect(item).not.toBeNull();
  item.click();
  return item;
}

describe('file preview dock tabs', () => {
  it('derives Mermaid colors from the current panel theme', () => {
    const { dom, preview } = createPreview();
    const root = dom.window.document.documentElement;
    root.style.setProperty('--bg-primary', '#ffffff');
    root.style.setProperty('--bg-deep', '#f0f2f5');
    root.style.setProperty('--bg-card', '#f6f8fa');
    root.style.setProperty('--bg-hover', '#eaeef2');
    root.style.setProperty('--border', '#d0d7de');
    root.style.setProperty('--border-subtle', '#e8ebef');
    root.style.setProperty('--text-primary', '#1f2328');
    root.style.setProperty('--text-secondary', '#59636e');
    root.style.setProperty('--accent-blue', '#0969da');

    expect(preview._test.mermaidThemeConfig()).toMatchObject({
      theme: 'base',
      themeVariables: {
        darkMode: false,
        background: '#ffffff',
        primaryColor: '#f6f8fa',
        primaryTextColor: '#1f2328',
        primaryBorderColor: '#0969da',
        clusterBkg: '#f0f2f5',
        clusterBorder: '#d0d7de',
        defaultLinkColor: '#0969da',
        edgeLabelBackground: '#ffffff',
      },
    });
  });

  it('adapts pastel Mermaid groups and nodes to dark surfaces while retaining semantic hues', () => {
    const { dom, preview } = createPreview();
    const root = dom.window.document.documentElement;
    root.style.setProperty('--bg-primary', '#121d17');
    root.style.setProperty('--bg-card', '#24332a');
    root.style.setProperty('--text-primary', '#e2ebde');
    const embed = dom.window.document.createElement('div');
    embed.innerHTML = '<svg viewBox="0 0 600 300">'
      + '<g class="cluster"><rect style="fill:#fff9f7;stroke:#cdb1aa"/><g class="cluster-label"><foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><span style="color:#e2ebde">故障链</span></div></foreignObject></g></g>'
      + '<g class="node"><rect style="fill:#eaf2fb;stroke:#547ca6"/><g class="label"><foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><span style="color:#172536">升级触发</span></div></foreignObject></g></g>'
      + '<g class="cluster"><rect fill="#f5f8fc"/><g class="cluster-label"><text style="fill:#e2ebde"><tspan style="fill:#e2ebde">升级路径</tspan></text></g></g>'
      + '<g class="node"><rect style="fill:#173b40"/><g class="label"><text style="fill:#111111">暗色节点</text></g></g>'
      + '<g class="node"><rect style="fill:#fff0ee;stroke:#111111"/><g class="label"><text style="fill:#3c2521">故障节点</text></g></g>'
      + '</svg>';
    dom.window.document.body.appendChild(embed);
    preview._test.prepareMermaid(embed);
    const labels = embed.querySelectorAll('.cluster-label span,.node span,.cluster-label text,.cluster-label tspan,.node text');
    expect(labels[0].style.color).toBe('rgb(226, 235, 222)');
    expect(labels[1].style.color).toBe('rgb(226, 235, 222)');
    expect(labels[1].style.getPropertyPriority('color')).toBe('important');
    expect(labels[2].style.fill).toBe('rgb(226, 235, 222)');
    expect(labels[3].style.fill).toBe('rgb(226, 235, 222)');
    expect(labels[4].style.fill).toBe('rgb(226, 235, 222)');
    expect(labels[5].style.fill).toBe('rgb(226, 235, 222)');
    const shapes = embed.querySelectorAll('rect');
    const rgb = shape => shape.style.fill.match(/\d+/g).map(Number);
    expect(rgb(shapes[0]).every(channel => channel < 80)).toBe(true);
    expect(rgb(shapes[1])[2]).toBeGreaterThan(rgb(shapes[1])[0]);
    expect(rgb(shapes[4])[0]).toBeGreaterThan(rgb(shapes[4])[2]);
    expect(shapes[3].style.fill).toBe('rgb(23, 59, 64)');
    expect(shapes[4].style.stroke).not.toBe('rgb(17, 17, 17)');
    expect(new dom.window.XMLSerializer().serializeToString(embed.querySelector('svg'))).toContain('color: rgb(226, 235, 222) !important');
  });

  it('preserves authored light Mermaid fills and readable text in light themes', () => {
    const { dom, preview } = createPreview();
    dom.window.document.documentElement.style.setProperty('--bg-primary', '#ffffff');
    dom.window.document.documentElement.style.setProperty('--text-primary', '#1f2328');
    const embed = dom.window.document.createElement('div');
    embed.innerHTML = '<svg viewBox="0 0 600 300">'
      + '<g class="cluster"><rect style="fill:#fff9f7"/><g class="cluster-label"><text style="fill:#eeeeee">故障链</text></g></g>'
      + '<g class="node"><rect style="fill:#eaf2fb"/><g class="label"><text style="fill:#172536">升级触发</text></g></g>'
      + '</svg>';
    dom.window.document.body.appendChild(embed);
    preview._test.prepareMermaid(embed);
    expect(embed.querySelector('.cluster rect').style.fill).toBe('rgb(255, 249, 247)');
    expect(embed.querySelector('.node rect').style.fill).toBe('rgb(234, 242, 251)');
    expect(embed.querySelector('.cluster-label text').style.fill).toBe('rgb(31, 35, 40)');
    expect(embed.querySelector('.label text').style.fill).toBe('rgb(23, 37, 54)');
  });

  it('keeps neutral Mermaid fills neutral when the theme supplies a colored outline', () => {
    const { dom, preview } = createPreview();
    const root = dom.window.document.documentElement;
    root.style.setProperty('--bg-card', '#24332a');
    root.style.setProperty('--accent-blue', '#a1b9ca');
    const embed = dom.window.document.createElement('div');
    embed.innerHTML = '<style>.node rect{stroke:#a1b9ca}</style><svg viewBox="0 0 300 200">'
      + ['#ffffff', '#eeeeee'].map(fill => '<g class="node"><rect style="fill:' + fill + '"/><g class="label"><text>neutral</text></g></g>').join('')
      + '</svg>';
    dom.window.document.body.appendChild(embed);
    preview._test.prepareMermaid(embed);
    embed.querySelectorAll('rect').forEach(shape => expect(shape.style.fill).toBe('rgb(36, 51, 42)'));
  });

  it('leaves gradients, translucent fills and non-flowchart diagrams authored', () => {
    const { dom, preview } = createPreview();
    const embed = dom.window.document.createElement('div');
    embed.innerHTML = '<svg viewBox="0 0 600 300">'
      + '<g class="node"><rect style="fill:rgba(255,255,255,.5)"/><g class="label"><text style="fill:#eeeeee">transparent</text></g></g>'
      + '<g class="node"><rect style="fill:url(#gradient)"/><g class="label"><text style="fill:#eeeeee">gradient</text></g></g>'
      + '<g class="actor"><rect style="fill:#ffffff"/><text style="fill:#eeeeee">sequence</text></g>'
      + '</svg>';
    dom.window.document.body.appendChild(embed);
    preview._test.prepareMermaid(embed);
    embed.querySelectorAll('text').forEach(label => expect(label.style.fill).toBe('rgb(238, 238, 238)'));
  });

  it('rerenders open Mermaid diagrams when the panel theme changes', async () => {
    const { dom, preview } = createPreview();
    const embed = dom.window.document.createElement('div');
    embed.className = 'mermaid fp-mermaid-embed';
    embed.__fpMermaidSource = 'flowchart TD\nA-->B';
    embed.innerHTML = '<svg viewBox="0 0 400 200"><text>old</text></svg>';
    dom.window.document.body.appendChild(embed);

    dom.window.mermaid = {
      initialize: vi.fn(),
      render: vi.fn(() => Promise.resolve({
        svg: '<svg viewBox="0 0 640 320"><g class="node"><rect style="fill:#ffffff"/><g class="label"><text style="fill:#111111">new</text></g></g></svg>',
      })),
    };
    dom.window.document.dispatchEvent(new dom.window.CustomEvent('tmux-theme-change'));
    await flush();

    expect(dom.window.mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ theme: 'base' }));
    expect(dom.window.mermaid.render).toHaveBeenCalledWith(
      expect.stringContaining('fp-mmd-theme-'), 'flowchart TD\nA-->B'
    );
    expect(embed.querySelector('text').textContent).toBe('new');
    expect(embed.querySelector('.fp-mermaid-open')).not.toBeNull();
    expect(embed.getAttribute('data-fp-width')).toBe('640');
    expect(embed.querySelector('rect').style.fill).not.toBe('rgb(255, 255, 255)');
    dom.window.document.documentElement.style.setProperty('--bg-primary', '#ffffff');
    dom.window.document.dispatchEvent(new dom.window.CustomEvent('tmux-theme-change'));
    await flush();
    expect(embed.querySelector('rect').style.fill).toBe('rgb(255, 255, 255)');
  });

  it('keeps wide Mermaid diagrams readable and opens the pan and zoom viewer', () => {
    const { dom, preview } = createPreview();
    dom.window.document.documentElement.setAttribute('data-native-transparency', '');
    const glassStyle = dom.window.document.createElement('style');
    glassStyle.textContent = fs.readFileSync('plugins/files/client/css/file-preview-workspace.css', 'utf8');
    dom.window.document.head.appendChild(glassStyle);
    const embed = dom.window.document.createElement('div');
    embed.className = 'mermaid';
    embed.innerHTML = '<svg viewBox="0 0 2000 600" width="100%" style="max-width: 2000px"></svg>';
    dom.window.document.body.appendChild(embed);

    expect(preview._test.prepareMermaid(embed)).toBe(true);
    const scroll = embed.querySelector('.fp-mermaid-scroll');
    Object.defineProperty(scroll, 'clientWidth', { value: 1000, configurable: true });
    preview._test.installMermaidInteractions(embed);

    const sourceSvg = embed.querySelector('svg');
    expect(sourceSvg.style.width).toBe('1500px');
    expect(sourceSvg.style.maxWidth).toBe('none');
    expect(embed.classList.contains('is-wide')).toBe(true);
    expect(embed.querySelector('[aria-label="放大查看 Mermaid 图表"]')).not.toBeNull();

    const toast = dom.window.document.createElement('div');
    toast.id = 'ms-toast';
    const cmdOverlay = dom.window.document.createElement('div');
    cmdOverlay.className = 'cmd-palette-overlay';
    dom.window.document.body.append(toast, cmdOverlay);

    embed.querySelector('[aria-label="放大查看 Mermaid 图表"]').click();
    const dialog = dom.window.document.querySelector('.fp-mermaid-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dom.window.getComputedStyle(embed).visibility).toBe('hidden');
    expect(dom.window.getComputedStyle(dialog).visibility).toBe('visible');
    expect(dom.window.getComputedStyle(toast).visibility).toBe('visible');
    expect(dom.window.getComputedStyle(cmdOverlay).visibility).toBe('visible');
    expect(dialog.querySelector('.fp-mermaid-percent').textContent).toBe('75%');

    dialog.querySelector('.fp-mermaid-zoom-in').click();
    expect(dialog.querySelector('.fp-mermaid-percent').textContent).toBe('90%');
    dialog.querySelector('.fp-mermaid-actual').click();
    expect(dialog.querySelector('.fp-mermaid-percent').textContent).toBe('100%');

    const viewport = dialog.querySelector('.fp-mermaid-dialog-viewport');
    viewport.dispatchEvent(new dom.window.WheelEvent('wheel', {
      bubbles: true, cancelable: true, ctrlKey: true, deltaY: -100,
    }));
    expect(dialog.querySelector('.fp-mermaid-percent').textContent).toBe('112%');
    viewport.scrollLeft = 300;
    viewport.scrollTop = 100;
    viewport.dispatchEvent(new dom.window.MouseEvent('pointerdown', {
      bubbles: true, button: 0, clientX: 100, clientY: 80,
    }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointermove', {
      bubbles: true, clientX: 40, clientY: 30,
    }));
    expect(viewport.scrollLeft).toBe(360);
    expect(viewport.scrollTop).toBe(150);
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true }));

    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
      key: 'Escape', bubbles: true, cancelable: true,
    }));
    expect(dom.window.document.querySelector('.fp-mermaid-dialog')).toBeNull();
    expect(dom.window.getComputedStyle(embed).visibility).toBe('visible');
  });

  it('exports a Mermaid diagram as a high-resolution PNG', async () => {
    const { dom, preview } = createPreview();
    const embed = dom.window.document.createElement('div');
    embed.className = 'mermaid';
    embed.setAttribute('data-fp-export-name', 'mermaid-diagram-2.png');
    embed.innerHTML = '<svg viewBox="0 0 1200 500"></svg>';
    dom.window.document.body.appendChild(embed);

    const drawImage = vi.fn();
    const fillRect = vi.fn();
    const getContext = vi.spyOn(dom.window.HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ drawImage, fillRect, fillStyle: '' });
    const toBlob = vi.spyOn(dom.window.HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation(function (callback) {
        callback(new dom.window.Blob(['png'], { type: 'image/png' }));
      });
    dom.window.URL.createObjectURL = vi.fn().mockReturnValue('blob:mermaid-png');
    dom.window.URL.revokeObjectURL = vi.fn();
    dom.window.Image = class {
      set src(value) { this.onload(); }
    };
    let downloaded = '';
    const click = vi.spyOn(dom.window.HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function () { downloaded = this.download; });

    preview._test.prepareMermaid(embed);
    preview._test.installMermaidInteractions(embed);
    embed.querySelector('.fp-mermaid-open').click();
    dom.window.document.querySelector('.fp-mermaid-export').click();
    await flush();

    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2400, 1000);
    expect(fillRect).toHaveBeenCalledWith(0, 0, 2400, 1000);
    expect(downloaded).toBe('mermaid-diagram-2.png');
    expect(dom.window.URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(dom.window.document.querySelector('.fp-mermaid-export').textContent).toBe('下载');

    getContext.mockRestore();
    toBlob.mockRestore();
    click.mockRestore();
  });

  it('restores Mermaid actions when canvas rendering throws', async () => {
    const { dom, preview } = createPreview();
    const embed = dom.window.document.createElement('div');
    embed.className = 'mermaid';
    embed.innerHTML = '<svg viewBox="0 0 400 200"></svg>';
    dom.window.document.body.appendChild(embed);

    const getContext = vi.spyOn(dom.window.HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({
        drawImage() { throw new Error('canvas failed'); },
        fillRect: vi.fn(),
        fillStyle: '',
      });
    dom.window.Image = class {
      set src(value) { this.onload(); }
    };
    dom.window.alert = vi.fn();

    preview._test.prepareMermaid(embed);
    preview._test.installMermaidInteractions(embed);
    embed.querySelector('.fp-mermaid-open').click();
    const exportButton = dom.window.document.querySelector('.fp-mermaid-export');
    exportButton.click();
    await flush();

    expect(exportButton.disabled).toBe(false);
    expect(exportButton.textContent).toBe('下载');
    expect(dom.window.alert).toHaveBeenCalledWith('下载失败: canvas failed');

    getContext.mockRestore();
  });

  it('copies a Mermaid PNG through the macOS clipboard bridge', async () => {
    const { dom, preview } = createPreview();
    const embed = dom.window.document.createElement('div');
    embed.className = 'mermaid';
    embed.innerHTML = '<svg viewBox="0 0 400 200"></svg>';
    dom.window.document.body.appendChild(embed);

    const postMessage = vi.fn();
    dom.window.webkit = {
      messageHandlers: { anymuxClipboard: { postMessage } },
    };
    const getContext = vi.spyOn(dom.window.HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ drawImage: vi.fn(), fillRect: vi.fn(), fillStyle: '' });
    const toBlob = vi.spyOn(dom.window.HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation(function (callback) {
        callback(new dom.window.Blob(['png'], { type: 'image/png' }));
      });
    dom.window.URL.createObjectURL = vi.fn().mockReturnValue('blob:mermaid-svg');
    dom.window.URL.revokeObjectURL = vi.fn();
    dom.window.Image = class {
      set src(value) { this.onload(); }
    };
    dom.window.FileReader = class {
      readAsDataURL() {
        this.result = 'data:image/png;base64,cG5n';
        this.onload();
      }
    };

    preview._test.prepareMermaid(embed);
    preview._test.installMermaidInteractions(embed);
    embed.querySelector('.fp-mermaid-open').click();
    const copyButton = dom.window.document.querySelector('.fp-mermaid-copy');
    copyButton.click();
    await flush();

    expect(postMessage).toHaveBeenCalledWith({ pngBase64: 'cG5n' });
    expect(copyButton.disabled).toBe(false);
    expect(copyButton.textContent).toBe('已复制');

    getContext.mockRestore();
    toBlob.mockRestore();
  });

  it('closes an open Mermaid viewer when its preview is disposed', () => {
    const { dom, preview } = createPreview();
    const root = dom.window.document.createElement('div');
    root.innerHTML = '<div class="mermaid"><svg viewBox="0 0 1200 500"></svg></div>';
    dom.window.document.body.appendChild(root);
    const embed = root.querySelector('.mermaid');

    preview._test.prepareMermaid(embed);
    preview._test.installMermaidInteractions(root);
    embed.querySelector('.fp-mermaid-open').click();
    expect(dom.window.document.querySelector('.fp-mermaid-dialog')).not.toBeNull();

    preview._test.disposeMermaid(root);
    expect(dom.window.document.querySelector('.fp-mermaid-dialog')).toBeNull();
    expect(embed.__fpMermaidBound).toBe(false);
  });

  it('ships the Mermaid interaction runtime with standalone HTML previews', () => {
    const { preview } = createPreview();
    const runtime = preview._test.mermaidStandaloneScript();
    expect(runtime).toContain('fp-mermaid-dialog');
    expect(runtime).toContain('fp-mermaid-export');
    expect(runtime).toContain('fp-mermaid-copy');
    expect(runtime).toContain('ResizeObserver');
    expect(runtime).toContain('Ctrl');

    const standalone = new JSDOM('<!doctype html><body>'
      + '<div class="fp-mermaid-embed" data-fp-width="1600" data-fp-height="500">'
      + '<div class="fp-mermaid-scroll"><div class="fp-mermaid-canvas">'
      + '<svg viewBox="0 0 1600 500"></svg></div></div>'
      + '<button class="fp-mermaid-open">open</button></div></body>');
    const js = runtime.replace(/^<script>/, '').replace(/<\/script>$/, '');
    new Function('window', 'document', js)(standalone.window, standalone.window.document);
    standalone.window.document.querySelector('.fp-mermaid-open').click();
    expect(standalone.window.document.querySelector('.fp-mermaid-dialog')).not.toBeNull();
  });

  it('pins Mermaid 11.17.2 and isolates horizontal-only scroll CSS', () => {
    expect(source).toContain("mermaid: 'https://unpkg.com/mermaid@11.17.2/dist/mermaid.min.js'");
    expect(source).toContain('.fp-mermaid-scroll{overflow-x:auto;overflow-y:hidden;padding:16px;overscroll-behavior-x:contain;overscroll-behavior-y:auto;}');
    expect(styles).toMatch(/\.fp-mermaid-scroll\s*\{[^}]*overflow-x:\s*auto;\s*overflow-y:\s*hidden;/);
    expect(styles).toMatch(/\.fp-mermaid-scroll\s*\{[^}]*overscroll-behavior-x:\s*contain;\s*overscroll-behavior-y:\s*auto;/);
  });

  it('forwards vertical wheel deltas through horizontally scrolled Mermaid embeds', () => {
    const { dom, preview } = createPreview();
    const wrap = dom.window.document.createElement('div');
    wrap.className = 'fp-md-wrap';
    wrap.style.overflowY = 'auto';
    Object.defineProperty(wrap, 'scrollHeight', { value: 2000, configurable: true });
    Object.defineProperty(wrap, 'clientHeight', { value: 500, configurable: true });
    wrap.scrollTop = 400;

    wrap.innerHTML = '<div class="mermaid"><svg viewBox="0 0 1800 500"></svg></div>';
    dom.window.document.body.appendChild(wrap);
    const embed = wrap.querySelector('.mermaid');
    preview._test.prepareMermaid(embed);
    const scroll = embed.querySelector('.fp-mermaid-scroll');
    Object.defineProperty(scroll, 'scrollWidth', { value: 1800, configurable: true });
    Object.defineProperty(scroll, 'clientWidth', { value: 600, configurable: true });
    scroll.scrollLeft = 240;

    preview._test.installMermaidInteractions(wrap);

    const dispatchWheel = (opts) => {
      const ev = new dom.window.WheelEvent('wheel', { bubbles: true, cancelable: true, ...opts });
      scroll.dispatchEvent(ev);
      return ev;
    };

    const pureVertical = dispatchWheel({ deltaX: 0, deltaY: 100 });
    expect(pureVertical.defaultPrevented).toBe(true);
    expect(wrap.scrollTop).toBe(500);

    const slightlyDiagonal = dispatchWheel({ deltaX: 3, deltaY: 100 });
    expect(slightlyDiagonal.defaultPrevented).toBe(true);
    expect(wrap.scrollTop).toBe(600);

    const lineMode = dispatchWheel({ deltaX: 0, deltaY: 3, deltaMode: 1 });
    expect(lineMode.defaultPrevented).toBe(true);
    expect(wrap.scrollTop).toBe(648);

    const horizontal = dispatchWheel({ deltaX: 80, deltaY: 5 });
    expect(horizontal.defaultPrevented).toBe(false);
    expect(wrap.scrollTop).toBe(648);

    const shiftWheel = dispatchWheel({ deltaX: 0, deltaY: 100, shiftKey: true });
    expect(shiftWheel.defaultPrevented).toBe(false);
    expect(wrap.scrollTop).toBe(648);

    const ctrlWheel = dispatchWheel({ deltaX: 0, deltaY: 100, ctrlKey: true });
    expect(ctrlWheel.defaultPrevented).toBe(false);
    expect(wrap.scrollTop).toBe(648);

    wrap.scrollTop = 0;
    const atTop = dispatchWheel({ deltaX: 0, deltaY: -50 });
    expect(atTop.defaultPrevented).toBe(false);
    expect(wrap.scrollTop).toBe(0);

    wrap.scrollTop = 1500;
    const atBottom = dispatchWheel({ deltaX: 0, deltaY: 50 });
    expect(atBottom.defaultPrevented).toBe(false);
    expect(wrap.scrollTop).toBe(1500);

    wrap.scrollTop = 400;
    preview._test.disposeMermaid(wrap);
    const afterDispose = dispatchWheel({ deltaX: 0, deltaY: 100 });
    expect(afterDispose.defaultPrevented).toBe(false);
    expect(wrap.scrollTop).toBe(400);
  });

  it('renders Obsidian heading wikilinks as safe in-document anchors', () => {
    const { preview } = createPreview();
    expect(preview._test.markdownHeadingSlug('1. 设计目标')).toBe('1-设计目标');
    expect(preview._test.markdownHeadingSlug('References')).toBe('references');

    const direct = preview._test.wikilinkHtml('#1. 设计目标', '#1. 设计目标', false);
    expect(direct).toContain('class="fp-wikilink fp-wikilink-heading"');
    expect(direct).toContain('href="#1-设计目标"');
    expect(direct).toContain('data-fp-heading-target="1. 设计目标"');
    expect(direct).toContain('>1. 设计目标</a>');

    const alias = preview._test.wikilinkHtml('#1. 设计目标', '开始阅读', true);
    expect(alias).toContain('>开始阅读</a>');
    expect(preview._test.wikilinkHtml('#目标', '<img src=x onerror=alert(1)>', true))
      .not.toContain('<img');

    const fileLink = preview._test.wikilinkHtml('other.md', '其他文档', true);
    expect(fileLink).toContain('class="fp-wikilink fp-wikilink-file"');
    expect(fileLink).toContain('href="other.md"');
    expect(fileLink).toContain('>其他文档</a>');
    expect(preview._test.wikilinkHtml('notes/bare', 'x', true)).toContain('href="notes/bare.md"');
    expect(preview._test.wikilinkHtml('other.md#sec', 'x', true)).toContain('href="other.md#sec"');
    expect(preview._test.wikilinkHtml('o.md', '<img src=x onerror=alert(1)>', true))
      .not.toContain('<img src=x');
  });

  it('opens Obsidian file wikilinks through the shared link handler', async () => {
    const { dom, preview, fetch } = createPreview();
    const wrap = dom.window.document.createElement('div');
    wrap.className = 'fp-md-wrap';
    wrap.innerHTML = preview._test.wikilinkHtml('sibling.md', '兄弟', true);
    dom.window.document.body.appendChild(wrap);
    preview._test.prepareMarkdownNavigation(wrap, '/notes/current.md', '%1');

    wrap.querySelector('a').click();
    await flush();

    const infoCalls = fetch.mock.calls.map((c) => String(c[0]))
      .filter((u) => u.includes('/api/files/info'));
    expect(infoCalls.some((u) => u.includes(encodeURIComponent('/notes/sibling.md')))).toBe(true);
  });

  it('resolves Markdown links against the current file, not the panel URL', () => {
    const { preview } = createPreview();
    const resolve = preview._test.resolveMarkdownHref;
    const sourcePath = '/Users/me/notes/current.md';

    expect(resolve(sourcePath, '#设计目标')).toEqual({ kind: 'heading', headingRef: '设计目标' });
    expect(resolve(sourcePath, 'next.md')).toEqual({
      kind: 'file', path: '/Users/me/notes/next.md', headingRef: null,
    });
    expect(resolve(sourcePath, '../research/%E4%B8%AA%E4%BA%BA.md?raw=1#%E9%AA%8C%E6%94%B6')).toEqual({
      kind: 'file', path: '/Users/me/research/个人.md', headingRef: '验收',
    });
    expect(resolve(sourcePath, 'current.md#References')).toEqual({ kind: 'heading', headingRef: 'References' });
    expect(resolve(sourcePath, 'https://example.com/doc')).toEqual({ kind: 'web', href: 'https://example.com/doc' });
    expect(resolve(sourcePath, '//example.com/doc')).toEqual({ kind: 'web', href: 'https://example.com/doc' });
    ['javascript:alert(1)', 'data:text/html,x', 'file:///tmp/x', 'blob:https://panel.test/x', 'bad%zz.md']
      .forEach((href) => expect(resolve(sourcePath, href)).toEqual({ kind: 'blocked' }));
  });

  it('opens relative Markdown links in FilePreview and never changes the page URL', async () => {
    const { dom, preview, fetch } = createPreview();
    const wrap = dom.window.document.createElement('div');
    wrap.innerHTML = '<a class="nested" href="../research/%E4%B8%AA%E4%BA%BA.md#%E9%AA%8C%E6%94%B6"><span>打开</span></a>'
      + '<a class="missing" href="#missing">missing</a>';
    dom.window.document.body.appendChild(wrap);
    preview._test.prepareMarkdownNavigation(wrap, '/Users/me/notes/current.md', '%42');
    const before = dom.window.location.href;

    const click = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
    wrap.querySelector('.nested span').dispatchEvent(click);
    await flush();
    expect(click.defaultPrevented).toBe(true);
    const infoURL = String(fetch.mock.calls.find(([url]) => String(url).includes('/api/files/info'))[0]);
    expect(new URL(infoURL, 'https://panel.test').searchParams.get('path')).toBe('/Users/me/research/个人.md');
    expect(new URL(infoURL, 'https://panel.test').searchParams.get('paneId')).toBe('%42');
    expect(dom.window.location.href).toBe(before);

    const missing = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
    wrap.querySelector('.missing').dispatchEvent(missing);
    expect(missing.defaultPrevented).toBe(true);
    expect(dom.window.location.href).toBe(before);
  });

  it('routes external Markdown links out and blocks unsafe schemes', () => {
    const { dom, preview } = createPreview();
    const opened = vi.fn();
    dom.window.open = opened;
    const wrap = dom.window.document.createElement('div');
    wrap.innerHTML = '<a class="web" href="https://example.com/docs">web</a>'
      + '<a class="unsafe" href="javascript:alert(1)">unsafe</a>';
    dom.window.document.body.appendChild(wrap);
    preview._test.prepareMarkdownNavigation(wrap, '/Users/me/notes/current.md', '%1');

    const webClick = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
    wrap.querySelector('.web').dispatchEvent(webClick);
    expect(webClick.defaultPrevented).toBe(true);
    expect(opened).toHaveBeenCalledWith('https://example.com/docs', '_blank', 'noopener');

    const unsafeClick = new dom.window.MouseEvent('click', { bubbles: true, cancelable: true });
    wrap.querySelector('.unsafe').dispatchEvent(unsafeClick);
    expect(unsafeClick.defaultPrevented).toBe(true);
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('jumps both Obsidian and standard Markdown anchors to generated heading ids', () => {
    const { dom, preview } = createPreview();
    const wrap = dom.window.document.createElement('div');
    wrap.innerHTML = '<a class="fp-wikilink-heading" href="#1-设计目标" data-fp-heading-target="1. 设计目标">设计目标</a>'
      + '<a href="#references">引用</a>'
      + '<h2>1. 设计目标</h2><h2>1. 设计目标</h2><h2>References</h2>';
    dom.window.document.body.appendChild(wrap);
    const headings = wrap.querySelectorAll('h2');
    const firstScroll = vi.fn();
    const referencesScroll = vi.fn();
    headings[0].scrollIntoView = firstScroll;
    headings[2].scrollIntoView = referencesScroll;

    preview._test.prepareMarkdownNavigation(wrap);
    expect(Array.from(headings).map((heading) => heading.id))
      .toEqual(['1-设计目标', '1-设计目标-1', 'references']);
    expect(Array.from(headings).every((heading) => heading.getAttribute('tabindex') === '-1')).toBe(true);

    wrap.querySelector('.fp-wikilink-heading').click();
    expect(firstScroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    wrap.querySelector('a[href="#references"]').click();
    expect(referencesScroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
  });

  it('opens files as modals first, then docks the current preview as a tab', async () => {
    const { dom, preview } = createPreview();
    preview.openFile('/tmp/one.md', '%1');
    await flush();

    const modalOverlay = dom.window.document.querySelector('.fp-overlay');
    expect(modalOverlay.classList.contains('fp-side')).toBe(false);
    expect(dom.window.document.querySelector('.fp-dock-tabs')).toBeNull();

    dockCurrent(dom);
    const dock = dom.window.document.querySelector('.fp-dock');
    expect(dock).not.toBeNull();
    expect(dock.parentElement.classList.contains('ms-main')).toBe(true);
    expect(dom.window.document.body.classList.contains('fp-side-open')).toBe(true);
    expect(dock.querySelectorAll('.fp-dock-tab-item')).toHaveLength(1);
    expect(dock.querySelector('.fp-dock-tab').textContent).toBe('one.md');
  });

  it('docks into the visible multi-server terminal shell', async () => {
    const dom = new JSDOM(
      '<!doctype html><body>'
      + '<div class="ms-app mode-terminal"><main class="ms-main"><header class="ms-topbar"></header>'
      + '<div class="ms-content terminal-mode"><section class="terminal-stage">'
      + '<div class="terminal-view"></div></section></div></main></div></body>',
      { url: 'https://panel.test/' },
    );
    Object.defineProperty(dom.window, 'innerWidth', { value: 1440, configurable: true });
    const fetch = vi.fn((url) => Promise.resolve({
      status: 200,
      json: () => Promise.resolve(String(url).includes('/api/files/info')
        ? { success: true, data: { isDirectory: true, absPath: '/tmp/one.md', mtimeMs: 1, size: 0 } }
        : { success: true, data: { absPath: '/tmp/one.md', parent: '/', entries: [], truncated: false } }),
    }));
    new Function('window', 'document', 'fetch', source)(dom.window, dom.window.document, fetch);
    dom.window.FilePreview.switchDockContext('local', '@0', INSTANCE);
    dom.window.FilePreview.openFile('/tmp/one.md', '%1');
    await flush();
    dockCurrent(dom);

    expect(dom.window.document.querySelector('.fp-dock').parentElement)
      .toBe(dom.window.document.querySelector('.ms-main'));
    expect(styles).toMatch(/\.ms-app\.mode-terminal \.fp-dock\s*\{[\s\S]*?grid-column:\s*2;[\s\S]*?grid-row:\s*1 \/ 3/);
  });

  it('keeps only four toolbar controls and exposes low-frequency operations as named menu actions', async () => {
    const { dom, preview } = createPreview();
    await preview.openFile('/tmp/one.md', '%1');
    const doc = dom.window.document;
    const overlay = doc.querySelector('.fp-overlay');
    expect(Array.from(overlay.querySelectorAll('.fp-actions > button')).map((b) => b.getAttribute('aria-label')))
      .toEqual(['刷新预览', '在右侧分栏打开', '更多文件操作', '关闭预览']);
    ['返回上级目录', '刷新预览', '在右侧分栏打开', '更多文件操作', '关闭预览'].forEach((label) => {
      const button = overlay.querySelector(`[aria-label="${label}"]`);
      expect(button.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      expect(button.title).not.toBe(''); expect(button.type).toBe('button');
    });
    const trigger = doc.querySelector('.fp-btn-more');
    expect(trigger.textContent).toBe('更多');
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    // This fixture is a directory: content-only commands must not be offered.
    openMore(dom);
    expect(Array.from(doc.querySelectorAll('.fp-menu-label')).map((e) => e.textContent)).toEqual(['最大化预览']);
    doc.querySelector('.fp-menu [aria-label="最大化预览"]').click();
    expect(overlay.querySelector('.fp-modal').classList.contains('fp-maximized')).toBe(true);
    expect(doc.activeElement).toBe(trigger);
    runPreviewAction(dom, '恢复预览');
    expect(overlay.querySelector('.fp-modal').classList.contains('fp-maximized')).toBe(false);
    dockCurrent(dom);
    const placement = doc.querySelector('[aria-label="隐藏右侧预览"]');
    expect(placement.getAttribute('aria-pressed')).toBe('true');
    expect(doc.querySelector('.fp-dock .fp-title').textContent).toBe('/tmp/one.md');
    expect(doc.querySelector('.fp-dock-tab').textContent).toBe('one.md');
    preview.closeDocked(); dom.window.close();
  });

  it('keeps the full current directory title and shows only the parent path for docked files', async () => {
    const directory = createPreview();
    await directory.preview.openFile('/root/child', '%1'); dockCurrent(directory.dom);
    expect(directory.dom.window.document.querySelector('.fp-title').textContent).toBe('/root/child');
    directory.preview.closeDocked(); directory.dom.window.close();
    const file = createLivePreview();
    await file.preview.openFile('/tmp/live.csv', '%1');
    expect(file.dom.window.document.querySelector('.fp-title').textContent).toBe('/tmp/live.csv');
    dockCurrent(file.dom);
    expect(file.dom.window.document.querySelector('.fp-title').textContent).toBe('/tmp');
    expect(file.dom.window.document.querySelector('.fp-title').title).toBe('/tmp/live.csv');
    file.preview.closeDocked(); file.dom.window.close();
  });

  it('gives phone readers a filename, parent path and predictable return to directory or workspace', async () => {
    const live = createDirectoryPreview();
    const { dom, preview } = live;
    const doc = dom.window.document;
    Object.defineProperty(dom.window, 'innerWidth', { value:375, configurable:true });
    await preview.openFile('/root', '%1');
    expect(doc.querySelector('.fp-btn-back').getAttribute('aria-label')).toBe('返回工作区');
    const note = Array.from(doc.querySelectorAll('.fp-dir-row')).find((row) => row.textContent.includes('note.txt'));
    expect(note.querySelector('.fp-dir-icon svg[aria-hidden="true"]')).not.toBeNull();
    note.click(); await flush();
    expect(doc.querySelector('.fp-title').textContent).toBe('note.txt');
    expect(doc.querySelector('.fp-title').getAttribute('data-parent')).toBe('/root');
    expect(doc.querySelector('.fp-title').title).toBe('/root/note.txt');
    expect(doc.querySelector('.fp-btn-back').getAttribute('aria-label')).toBe('返回上级目录');
    doc.querySelector('.fp-btn-back').click(); await flush();
    expect(doc.querySelector('.fp-title').textContent).toBe('root');
    expect(doc.querySelector('.fp-dir-list')).not.toBeNull();
    doc.querySelector('.fp-btn-back').click();
    expect(doc.querySelector('.fp-overlay')).toBeNull();
    dom.window.close();
  });

  it('uses a dismissible phone action sheet without redundant maximize and keeps direct Back simple', async () => {
    const { dom, preview } = createLivePreview();
    const doc = dom.window.document;
    Object.defineProperty(dom.window, 'innerWidth', { value:375, configurable:true });
    await preview.openFile('/tmp/live.csv', '%1');
    expect(doc.activeElement).toBe(doc.querySelector('.fp-btn-back'));
    const trigger = openMore(dom);
    expect(doc.querySelector('.fp-menu [aria-label="最大化预览"]')).toBeNull();
    expect(doc.querySelector('.fp-menu [aria-label="带格式复制"]')).not.toBeNull();
    expect(doc.querySelector('.fp-menu [aria-label="关闭预览"]')).not.toBeNull();
    doc.querySelector('.fp-menu-scrim').click();
    expect(doc.querySelector('.fp-menu')).toBeNull();
    expect(doc.querySelector('.fp-menu-scrim')).toBeNull();
    expect(doc.activeElement).toBe(trigger);
    doc.querySelector('.fp-btn-back').click();
    expect(doc.querySelector('.fp-overlay')).toBeNull();
    dom.window.close();
  });

  it('treats landscape touch devices as readers and preserves desktop dock tabs during viewport changes', async () => {
    const { dom, preview } = createLivePreview();
    const doc = dom.window.document;
    await preview.openFile('/tmp/live.csv', '%1'); dockCurrent(dom);
    Object.defineProperty(dom.window, 'innerWidth', { value:980, configurable:true });
    dom.window.MobileUI = { isMobile:() => true };
    dom.window.dispatchEvent(new dom.window.Event('resize'));
    expect(doc.querySelector('.fp-dock')).toBeNull();
    expect(doc.querySelector('.fp-dock-restore')).not.toBeNull();
    const key = preview._test.dockStateKey('local', '@0', INSTANCE);
    expect(JSON.parse(dom.window.localStorage.getItem(key)).tabs).toHaveLength(1);
    await preview.openFile('/tmp/live.csv', '%1');
    expect(doc.querySelector('.fp-title').textContent).toBe('live.csv');
    dockCurrent(dom);
    expect(doc.querySelector('.fp-dock')).toBeNull();
    preview.closeModal();
    dom.window.MobileUI.isMobile = () => false;
    Object.defineProperty(dom.window, 'innerWidth', { value:1440, configurable:true });
    doc.querySelector('.fp-dock-restore').click();
    expect(doc.querySelectorAll('.fp-dock-tab')).toHaveLength(1);
    expect(doc.querySelector('.fp-dock-tab').textContent).toBe('live.csv');
    preview.closeDocked(); dom.window.close();
  });

  it('owns share-dialog focus and Escape without closing the file or generating a share', async () => {
    const live = createLivePreview();
    const { dom, preview, fetch } = live;
    const doc = dom.window.document;
    await preview.openFile('/tmp/live.csv', '%1');
    preview._test.setLanHost('panel.test');
    fetch.mockResolvedValueOnce({ ok:true, status:200, json:() => Promise.resolve({ success:true,
      data:{ shares:[{ id:'existing-demo', filename:'演示.csv', expiresAt:Date.now() + 1000 }] } }) });
    runPreviewAction(dom, '生成内网分享链接'); await flush();
    const share = doc.querySelector('.fp-share-box');
    expect(share.getAttribute('role')).toBe('dialog');
    expect(share.getAttribute('aria-modal')).toBe('true');
    expect(doc.activeElement).toBe(share.querySelector('#fpShareCancel'));
    const copy = share.querySelector('[data-act="copy"]');
    doc.execCommand = vi.fn(() => {
      expect(doc.activeElement.tagName).toBe('TEXTAREA');
      expect(share.contains(doc.activeElement)).toBe(true);
      return true;
    });
    copy.focus(); copy.click();
    expect(doc.execCommand).toHaveBeenCalledWith('copy');
    expect(doc.activeElement).toBe(copy);
    const first = share.querySelector('#fpShareTtl'), last = share.querySelector('[data-act="revoke"]');
    last.focus(); last.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key:'Tab', bubbles:true, cancelable:true }));
    expect(doc.activeElement).toBe(first);
    first.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key:'Tab', shiftKey:true, bubbles:true, cancelable:true }));
    expect(doc.activeElement).toBe(last);
    doc.querySelector('.fp-btn-close').focus();
    expect(doc.activeElement).toBe(share.querySelector('#fpShareCancel'));
    doc.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key:'Escape', bubbles:true, cancelable:true }));
    expect(doc.querySelector('.fp-share-overlay')).toBeNull();
    expect(doc.querySelector('.fp-modal')).not.toBeNull();
    expect(doc.activeElement).toBe(doc.querySelector('.fp-btn-more'));
    preview.close();
    const outside = doc.createElement('button'); doc.body.appendChild(outside); outside.focus();
    expect(doc.activeElement).toBe(outside); // No stale share focus listener.
    expect(fetch.mock.calls.every(([, options]) => !options || !options.method || options.method === 'GET')).toBe(true);
    dom.window.close();
  });

  it('yields share-dialog focus to the palette and disposes it on navigation while retaining dock state', async () => {
    const live = createLivePreview();
    const { dom, preview, fetch } = live;
    const doc = dom.window.document;
    const { palette } = installPalette(dom);
    await preview.openFile('/tmp/live.csv', '%1'); dockCurrent(dom);
    const dock = doc.querySelector('.fp-dock');
    runPreviewAction(dom, '生成内网分享链接'); await flush();
    const cancel = doc.querySelector('#fpShareCancel');
    palette.open(cancel);
    expect(doc.activeElement).toBe(doc.querySelector('.cmd-palette-input'));
    doc.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key:'Escape', bubbles:true, cancelable:true }));
    expect(doc.querySelector('.fp-share-overlay')).not.toBeNull();
    expect(doc.activeElement).toBe(cancel);
    palette.open(cancel);
    const input = doc.querySelector('.cmd-palette-input');
    input.value='设置'; input.dispatchEvent(new dom.window.Event('input', { bubbles:true }));
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key:'Enter', bubbles:true, cancelable:true }));
    expect(doc.querySelector('.fp-share-overlay')).toBeNull();
    expect(doc.querySelector('.fp-dock')).toBe(dock);
    runPreviewAction(dom, '生成内网分享链接'); await flush();
    preview.closeDocked();
    expect(doc.querySelector('.fp-share-overlay')).toBeNull();
    expect(doc.querySelector('.fp-dock')).toBeNull();
    expect(fetch.mock.calls.every(([, options]) => !options || !options.method || options.method === 'GET')).toBe(true);
    dom.window.close();
  });

  it('uses one keyboard-accessible more menu for file operations without nested menu anchors', async () => {
    const { dom, preview } = createLivePreview();
    await preview.openFile('/tmp/live.csv', '%1');
    const doc = dom.window.document;
    const trigger = openMore(dom);
    const menu = doc.querySelector('.fp-menu');
    expect(menu.parentElement).toBe(doc.body);
    expect(menu.getAttribute('aria-label')).toBe('更多文件操作');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(Array.from(menu.querySelectorAll('.fp-menu-label')).map((el) => el.textContent))
      .toEqual(['最大化预览', '在新标签页打开', '带格式复制', '不带格式复制', '生成内网分享链接', '下载原文件', '导出渲染后的 HTML']);
    const press = (key) => doc.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles:true, cancelable:true }));
    expect(doc.activeElement.getAttribute('aria-label')).toBe('最大化预览');
    press('ArrowDown'); expect(doc.activeElement.getAttribute('aria-label')).toBe('在新标签页打开');
    press('End'); expect(doc.activeElement.getAttribute('aria-label')).toBe('导出渲染后的 HTML');
    press('Home'); expect(doc.activeElement.getAttribute('aria-label')).toBe('最大化预览');
    press('Escape');
    expect(doc.querySelector('.fp-menu')).toBeNull();
    expect(doc.querySelector('.fp-overlay')).not.toBeNull();
    expect(doc.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    openMore(dom);
    // Clicking the visible text, rather than the button box, still toggles once.
    trigger.querySelector('span').dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles:true }));
    trigger.querySelector('span').click();
    expect(doc.querySelector('.fp-menu')).toBeNull();
    openMore(dom); press('Tab');
    expect(doc.querySelector('.fp-menu')).toBeNull(); expect(doc.activeElement).toBe(trigger);
    expect(doc.querySelectorAll('.fp-btn-copy,.fp-btn-download')).toHaveLength(0);
    preview.close(); dom.window.close();
  });

  it('copies the full preview text with or without formatting', async () => {
    const live = createLivePreview();
    live.preview.openFile('/tmp/live.csv', '%1');
    await flush();

    const win = live.dom.window;
    const doc = win.document;
    const writeText = vi.fn(() => Promise.resolve());
    const write = vi.fn(() => Promise.resolve());
    Object.defineProperty(win.navigator, 'clipboard', {
      value: { writeText, write }, configurable: true,
    });

    openMore(live.dom);
    const items = doc.querySelectorAll('.fp-menu .fp-menu-item');
    expect(items).toHaveLength(7);

    // No ClipboardItem in this environment: degrade to plain text, never fail.
    doc.querySelector('.fp-menu [aria-label="带格式复制"]').click();
    await flush();
    expect(write).not.toHaveBeenCalled();
    expect(writeText).toHaveBeenCalledWith('name,value\nbefore,1');
    expect(doc.querySelector('.fp-menu')).toBeNull();

    win.ClipboardItem = class ClipboardItem {
      constructor(flavours) { this.flavours = flavours; }
    };
    runPreviewAction(live.dom, '带格式复制');
    await flush();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
    const flavours = write.mock.calls[0][0][0].flavours;
    expect(Object.keys(flavours).sort()).toEqual(['text/html', 'text/plain']);
    expect(await flavours['text/html'].text()).toContain('<table class="fp-xlsx-table"');
    expect(await flavours['text/plain'].text()).toBe('name,value\nbefore,1');
    runPreviewAction(live.dom, '不带格式复制');
    await flush();
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText).toHaveBeenLastCalledWith('name,value\nbefore,1');
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('keeps the dock open while a second file opens in a modal, then adds a tab', async () => {
    const { dom, preview } = createPreview();
    preview.openFile('/tmp/one.md', '%1');
    await flush();
    dockCurrent(dom);

    preview.openFile('/tmp/two.md', '%2');
    await flush();
    expect(dom.window.document.querySelector('.fp-dock')).not.toBeNull();
    const modal = Array.from(dom.window.document.querySelectorAll('.fp-overlay'))
      .find((el) => !el.classList.contains('fp-dock'));
    expect(modal).not.toBeNull();
    expect(modal.classList.contains('fp-side')).toBe(false);

    modal.querySelector('[aria-label="在右侧分栏打开"]').click();
    const dock = dom.window.document.querySelector('.fp-dock');
    expect(dock.querySelectorAll('.fp-dock-tab-item')).toHaveLength(2);
    expect(Array.from(dock.querySelectorAll('.fp-dock-tab')).map((el) => el.textContent))
      .toEqual(['one.md', 'two.md']);
    expect(dock.querySelector('.fp-dock-tab-item.active .fp-dock-tab').textContent).toBe('two.md');
  });

  it('switches and closes tabs without destroying the dock', async () => {
    const { dom, preview } = createPreview();
    preview.openFile('/tmp/one.md', '%1'); await flush(); dockCurrent(dom);
    preview.openFile('/tmp/two.md', '%2'); await flush();
    Array.from(dom.window.document.querySelectorAll('.fp-overlay'))
      .find((el) => !el.classList.contains('fp-dock'))
      .querySelector('[aria-label="在右侧分栏打开"]').click();

    const dock = dom.window.document.querySelector('.fp-dock');
    dock.querySelectorAll('.fp-dock-tab')[0].click();
    expect(dock.querySelector('.fp-dock-tab-item.active .fp-dock-tab').textContent).toBe('one.md');

    dock.querySelector('[aria-label="关闭 one.md"]').click();
    expect(dock.querySelectorAll('.fp-dock-tab-item')).toHaveLength(1);
    expect(dock.querySelector('.fp-dock-tab').textContent).toBe('two.md');
  });

  it('removes the dock after the last tab closes', async () => {
    const { dom, preview } = createPreview();
    preview.openFile('/tmp/one.md', '%1'); await flush(); dockCurrent(dom);

    dom.window.document.querySelector('[aria-label="关闭 one.md"]').click();
    expect(dom.window.document.querySelector('.fp-dock')).toBeNull();
    expect(dom.window.document.querySelector('[aria-label="展开右侧文件预览"]')).toBeNull();
    expect(dom.window.document.body.classList.contains('fp-side-open')).toBe(false);
    expect(dom.window.localStorage.getItem(preview._test.dockStateKey('local', '@0', INSTANCE))).toBeNull();
  });

  it('hides and restores the entire dock while retaining tabs', async () => {
    const { dom, preview } = createPreview();
    preview.openFile('/tmp/one.md', '%1'); await flush(); dockCurrent(dom);

    dom.window.document.querySelector('[aria-label="隐藏右侧预览"]').click();
    expect(dom.window.document.querySelector('.fp-dock')).toBeNull();
    expect(dom.window.document.body.classList.contains('fp-side-open')).toBe(false);
    const restore = dom.window.document.querySelector('[aria-label="展开右侧文件预览"]');
    expect(restore).not.toBeNull();
    expect(restore.textContent).toContain('1');

    restore.click();
    const dock = dom.window.document.querySelector('.fp-dock');
    expect(dock).not.toBeNull();
    expect(dock.querySelectorAll('.fp-dock-tab-item')).toHaveLength(1);
  });

  it('restores persisted tabs, active tab and width after a page reload', async () => {
    const first = createPreview();
    first.preview.openFile('/tmp/one.md', '%1'); await flush(); dockCurrent(first.dom);
    first.preview.openFile('/tmp/two.md', '%2'); await flush();
    Array.from(first.dom.window.document.querySelectorAll('.fp-overlay'))
      .find((el) => !el.classList.contains('fp-dock'))
      .querySelector('[aria-label="在右侧分栏打开"]').click();
    first.dom.window.document.querySelectorAll('.fp-dock-tab')[0].click();

    const key = first.preview._test.dockStateKey('local', '@0', INSTANCE);
    const saved = JSON.parse(first.dom.window.localStorage.getItem(key));
    saved.width = 510;
    const serialized = JSON.stringify(saved);
    expect(saved.tabs.map((tab) => tab.path)).toEqual(['/tmp/one.md', '/tmp/two.md']);
    expect(saved.activePath).toBe('/tmp/one.md');
    expect(saved.hidden).toBe(false);

    const reloaded = createPreview({ storage: { [key]: serialized } });
    expect(await reloaded.preview.restoreDocked()).toBe(true);

    const dock = reloaded.dom.window.document.querySelector('.fp-dock');
    expect(dock).not.toBeNull();
    expect(Array.from(dock.querySelectorAll('.fp-dock-tab')).map((el) => el.textContent))
      .toEqual(['one.md', 'two.md']);
    expect(dock.querySelector('.fp-dock-tab-item.active .fp-dock-tab').textContent).toBe('one.md');
    expect(dock.style.width).toBe('510px');
    expect(dock.classList.contains('fp-restoring')).toBe(false);
  });

  it('restores a hidden dock as a collapsed button after reopening the browser', async () => {
    const first = createPreview();
    first.preview.openFile('/tmp/one.md', '%1'); await flush(); dockCurrent(first.dom);
    first.preview.openFile('/tmp/two.md', '%2'); await flush();
    Array.from(first.dom.window.document.querySelectorAll('.fp-overlay'))
      .find((el) => !el.classList.contains('fp-dock'))
      .querySelector('[aria-label="在右侧分栏打开"]').click();
    first.dom.window.document.querySelector('[aria-label="隐藏右侧预览"]').click();

    const key = first.preview._test.dockStateKey('local', '@0', INSTANCE);
    const serialized = first.dom.window.localStorage.getItem(key);
    expect(JSON.parse(serialized).hidden).toBe(true);

    const reopened = createPreview({ storage: { [key]: serialized } });
    expect(await reopened.preview.restoreDocked()).toBe(true);
    expect(reopened.dom.window.document.querySelector('.fp-dock')).toBeNull();
    const restore = reopened.dom.window.document.querySelector('[aria-label="展开右侧文件预览"]');
    expect(restore).not.toBeNull();
    expect(restore.textContent).toContain('2');

    restore.click();
    expect(reopened.dom.window.document.querySelector('.fp-dock')).not.toBeNull();
    expect(JSON.parse(reopened.dom.window.localStorage.getItem(key)).hidden).toBe(false);
  });

  it('keeps a replacement tmux window from restoring the dock at its reused index', async () => {
    const reusedIndex = 1;
    const { dom, preview } = createPreview({ context: ['local', '@41'] });
    preview.openFile('/tmp/window-one.md', '%1'); await flush(); dockCurrent(dom);
    const firstKey = preview._test.dockStateKey('local', '@41', INSTANCE);
    dom.window.document.querySelector('.fp-dock').style.flexBasis = '410px';
    dom.window.document.querySelector('.fp-dock').style.width = '410px';
    preview._test.persistDockState(410);
    dom.window.document.querySelector('[aria-label="隐藏右侧预览"]').click();

    // tmux can reuse this display index after @41 is closed, but @42 is new.
    expect(reusedIndex).toBe(1);
    expect(await preview.switchDockContext('local', '@42', INSTANCE)).toBe(false);
    expect(dom.window.document.querySelector('.fp-dock')).toBeNull();
    expect(JSON.parse(dom.window.localStorage.getItem(firstKey)).tabs[0].path)
      .toBe('/tmp/window-one.md');

    preview.openFile('/tmp/window-two.md', '%2'); await flush(); dockCurrent(dom);
    const secondKey = preview._test.dockStateKey('local', '@42', INSTANCE);
    dom.window.document.querySelector('.fp-dock').style.flexBasis = '650px';
    dom.window.document.querySelector('.fp-dock').style.width = '650px';
    preview._test.persistDockState(650);
    expect(secondKey).not.toBe(firstKey);

    expect(await preview.switchDockContext('local', '@41', INSTANCE)).toBe(true);
    expect(dom.window.document.querySelector('.fp-dock')).toBeNull();
    dom.window.document.querySelector('[aria-label="展开右侧文件预览"]').click();
    expect(dom.window.document.querySelector('.fp-dock-tab').textContent).toBe('window-one.md');
    expect(dom.window.document.querySelector('.fp-dock').style.width).toBe('410px');

    expect(await preview.switchDockContext('local', '@42', INSTANCE)).toBe(true);
    expect(dom.window.document.querySelector('.fp-dock-tab').textContent).toBe('window-two.md');
    expect(dom.window.document.querySelector('.fp-dock').style.width).toBe('650px');

    expect(await preview.switchDockContext(null, null)).toBe(false);
    expect(dom.window.document.querySelector('.fp-dock')).toBeNull();
    expect(await preview.switchDockContext('local', '@42', INSTANCE)).toBe(true);
    expect(dom.window.document.querySelector('.fp-dock-tab').textContent).toBe('window-two.md');
  });

  it('does not carry a dock across servers that share an SSH window ID', async () => {
    const { dom, preview } = createPreview({ context: ['local', 'win_1'] });
    preview.openFile('/tmp/local-only.md', '%1'); await flush(); dockCurrent(dom);
    expect(dom.window.document.querySelector('.fp-dock-tab').textContent).toBe('local-only.md');

    expect(await preview.switchDockContext('api-linux', 'win_1', INSTANCE)).toBe(false);
    expect(dom.window.document.querySelector('.fp-dock')).toBeNull();
    expect(dom.window.document.querySelector('[aria-label="展开右侧文件预览"]')).toBeNull();
    expect(preview._test.dockStateKey('api-linux', 'win_1', INSTANCE))
      .not.toBe(preview._test.dockStateKey('local', 'win_1', INSTANCE));

    expect(await preview.switchDockContext('local', 'win_1', INSTANCE)).toBe(true);
    expect(dom.window.document.querySelector('.fp-dock-tab').textContent).toBe('local-only.md');
  });

  it('does not assign an unscoped legacy snapshot to a new window', async () => {
    const legacyKey = 'tmux_file_preview_dock_v1';
    const legacy = JSON.stringify({
      version: 1, tabs: [{ path: '/tmp/legacy.md', paneId: '%1' }],
      activePath: '/tmp/legacy.md', hidden: false, width: 470,
    });
    const migrated = createPreview({
      storage: { [legacyKey]: legacy }, context: ['local', '@3'],
    });

    expect(await migrated.preview.restoreDocked()).toBe(false);
    migrated.preview.reconcileWorkspace('local', { provider: 'tmux', instanceId: INSTANCE, complete: true,
      sessions: [{ windows: [{ id: '@3' }] }] });
    const scopedKey = migrated.preview._test.dockStateKey('local', '@3', INSTANCE);
    expect(migrated.dom.window.localStorage.getItem(legacyKey)).toBeNull();
    expect(migrated.dom.window.localStorage.getItem(scopedKey)).toBeNull();
    expect(migrated.dom.window.document.querySelector('.fp-dock')).toBeNull();
  });

  it('isolates reused window IDs across tmux restarts and keeps ordinary reloads', async () => {
    const first = createPreview({ context: ['local', '@6', INSTANCE] });
    await first.preview.openFile('/tmp/sensor.md', '%61'); dockCurrent(first.dom);
    const oldKey = first.preview._test.dockStateKey('local', '@6', INSTANCE);
    const serialized = first.dom.window.localStorage.getItem(oldKey);
    const oldV3 = 'tmux_file_preview_dock_v3:' + encodeURIComponent('local\u0000@6');
    const nextInstance = '1873:1700000100';
    const next = createPreview({ context: ['local', '@6', nextInstance],
      storage: { [oldKey]: serialized, [oldV3]: serialized } });
    expect(await next.preview.restoreDocked()).toBe(false);
    expect(next.fetch).not.toHaveBeenCalled();
    next.preview.reconcileWorkspace('local', { provider: 'tmux', instanceId: nextInstance, complete: true,
      sessions: [{ windows: [{ id: '@6' }] }] });
    expect(next.dom.window.localStorage.getItem(oldKey)).toBeNull();
    expect(next.dom.window.localStorage.getItem(oldV3)).toBeNull();
    // A browser/Node restart with the same tmux instance still restores its tabs.
    const reload = createPreview({ context: ['local', '@6', INSTANCE], storage: { [oldKey]: serialized } });
    expect(await reload.preview.restoreDocked()).toBe(true);
    expect(reload.dom.window.document.querySelector('.fp-dock-tab').textContent).toBe('sensor.md');
    first.dom.window.close(); next.dom.window.close(); reload.dom.window.close();
  });

  it('prunes deleted windows across sessions without touching live windows, other servers or tools', async () => {
    const { dom, preview } = createPreview({ context: ['local', '@6', INSTANCE] });
    await preview.openFile('/tmp/deleted.md', '%61'); dockCurrent(dom);
    const dead = preview._test.dockStateKey('local', '@6', INSTANCE);
    const live = preview._test.dockStateKey('local', '@7', INSTANCE);
    const remote = preview._test.dockStateKey('remote', '@6', INSTANCE);
    const state = dom.window.localStorage.getItem(dead);
    dom.window.localStorage.setItem(live, state);
    dom.window.localStorage.setItem(remote, state);
    dom.window.localStorage.setItem('anymux_blocks_v1:local', 'tool-state');
    preview.reconcileWorkspace('local', { provider: 'tmux', instanceId: INSTANCE, complete: true,
      sessions: [{ id: '$other', windows: [{ id: '@7' }] }] });
    expect(dom.window.localStorage.getItem(dead)).toBeNull();
    expect(dom.window.localStorage.getItem(live)).toBe(state);
    expect(dom.window.localStorage.getItem(remote)).toBe(state);
    expect(dom.window.localStorage.getItem('anymux_blocks_v1:local')).toBe('tool-state');
    expect(dom.window.document.querySelector('.fp-dock')).toBeNull();
    await preview.switchDockContext('local', '@8', INSTANCE);
    expect(dom.window.localStorage.getItem(dead)).toBeNull(); // switching cannot recreate it
    // Closing a session or its last pane removes every now-absent window too.
    preview.reconcileWorkspace('local', { provider: 'tmux', instanceId: INSTANCE, complete: true, sessions: [] });
    expect(dom.window.localStorage.getItem(live)).toBeNull();
    expect(dom.window.localStorage.getItem(remote)).toBe(state);
    dom.window.close();
  });

  it('does not prune a partial, failed or older-node snapshot', async () => {
    const { dom, preview } = createPreview();
    await preview.openFile('/tmp/keep.md', '%1'); dockCurrent(dom);
    const key = preview._test.dockStateKey('local', '@0', INSTANCE);
    const state = dom.window.localStorage.getItem(key);
    for (const workspace of [null, { provider: 'tmux', instanceId: INSTANCE, complete: false, sessions: [] },
      { provider: 'tmux', sessions: [] }, { provider: 'unavailable', complete: true, sessions: [] }]) {
      preview.reconcileWorkspace('local', workspace);
      expect(dom.window.localStorage.getItem(key)).toBe(state);
      expect(dom.window.document.querySelector('.fp-dock')).not.toBeNull();
    }
    dom.window.close();
  });

  it('forgets a confirmed deletion immediately without recreating its state on a switch', async () => {
    const { dom, preview } = createPreview();
    await preview.openFile('/tmp/deleted.md', '%1'); dockCurrent(dom);
    const key = preview._test.dockStateKey('local', '@0', INSTANCE);
    preview.forgetWindow('local', '@0', INSTANCE);
    expect(dom.window.localStorage.getItem(key)).toBeNull();
    expect(dom.window.document.querySelector('.fp-dock')).toBeNull();
    expect(await preview.switchDockContext('local', '@1', INSTANCE)).toBe(false);
    expect(dom.window.localStorage.getItem(key)).toBeNull();
    dom.window.close();
  });

  it('keeps a live window cache when it is renamed or moved to another session', async () => {
    const { dom, preview } = createPreview();
    await preview.openFile('/tmp/keep.md', '%1'); dockCurrent(dom);
    const key = preview._test.dockStateKey('local', '@0', INSTANCE);
    preview.reconcileWorkspace('local', { provider: 'tmux', instanceId: INSTANCE, complete: true,
      sessions: [{ id: '$new', windows: [{ id: '@0', name: 'renamed', index: 9 }] }] });
    expect(JSON.parse(dom.window.localStorage.getItem(key)).tabs[0].path).toBe('/tmp/keep.md');
    expect(dom.window.document.querySelector('.fp-dock-tab').textContent).toBe('keep.md');
    // An observed restart also discards the old in-memory tabs for the reused ID.
    preview.reconcileWorkspace('local', { provider: 'tmux', instanceId: '1874:1700000010', complete: true,
      sessions: [{ windows: [{ id: '@0' }] }] });
    expect(dom.window.localStorage.getItem(key)).toBeNull();
    expect(dom.window.document.querySelector('.fp-dock')).toBeNull();
    dom.window.close();
  });

  it('allows an in-memory dock on older Nodes without restoring or saving ambiguous IDs', async () => {
    const { dom, preview } = createPreview({ context: null });
    await preview.switchDockContext('local', '@6');
    await preview.openFile('/tmp/temporary.md', '%1'); dockCurrent(dom);
    expect(dom.window.document.querySelector('.fp-dock-tab').textContent).toBe('temporary.md');
    expect(dom.window.localStorage.length).toBe(0);
    dom.window.close();
  });

  it('does not let a pending restore recreate a deleted window cache', async () => {
    const key = 'tmux_file_preview_dock_v4:' + encodeURIComponent('local\u0000' + INSTANCE + '\u0000@6');
    const { dom, preview, fetch } = createPreview({ context: null, storage: {
      [key]: JSON.stringify({ version: 1, tabs: [{ path: '/tmp/deleted.md', paneId: '%61' }] }),
    } });
    let release;
    fetch.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const restoring = preview.switchDockContext('local', '@6', INSTANCE);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    preview.reconcileWorkspace('local', { provider: 'tmux', instanceId: INSTANCE, complete: true, sessions: [] });
    release({ status: 200, json: async () => ({ success: true, data: { isDirectory: true, absPath: '/tmp/deleted.md' } }) });
    expect(await restoring).toBe(false);
    expect(dom.window.localStorage.getItem(key)).toBeNull();
    expect(dom.window.document.querySelector('.fp-dock')).toBeNull();
    dom.window.close();
  });

  it('does not restore an index-keyed v2 snapshot into a new stable window', async () => {
    const v2Key = 'tmux_file_preview_dock_v2:' + encodeURIComponent('local\u0000main\u00001');
    const legacyState = JSON.stringify({
      version: 1, tabs: [{ path: '/tmp/old-window.md', paneId: '%1' }],
      activePath: '/tmp/old-window.md', hidden: false, width: 470,
    });
    const replacement = createPreview({ storage: { [v2Key]: legacyState }, context: ['local', '@42'] });

    expect(await replacement.preview.restoreDocked()).toBe(false);
    expect(replacement.dom.window.document.querySelector('.fp-dock')).toBeNull();
    expect(replacement.dom.window.localStorage.getItem(v2Key)).toBe(legacyState);
  });

  it('skips missing files and prunes them from persisted dock state', async () => {
    const key = 'tmux_file_preview_dock_v4:' + encodeURIComponent('local\u0000' + INSTANCE + '\u0000@0');
    const state = JSON.stringify({
      version: 1,
      tabs: [
        { path: '/tmp/missing.md', paneId: '%1' },
        { path: '/tmp/kept.md', paneId: '%2' },
      ],
      activePath: '/tmp/missing.md', hidden: false, width: 480,
    });
    const restored = createPreview({
      storage: { [key]: state }, missingPaths: ['/tmp/missing.md'],
    });

    expect(await restored.preview.restoreDocked()).toBe(true);
    const dock = restored.dom.window.document.querySelector('.fp-dock');
    expect(dock.querySelectorAll('.fp-dock-tab-item')).toHaveLength(1);
    expect(dock.querySelector('.fp-dock-tab').textContent).toBe('kept.md');
    const pruned = JSON.parse(restored.dom.window.localStorage.getItem(key));
    expect(pruned.tabs.map((tab) => tab.path)).toEqual(['/tmp/kept.md']);
    expect(pruned.activePath).toBe('/tmp/kept.md');
  });

  it.each(['unavailable', 'network', 'unauthorized', 'content'])(
    'keeps a saved Markdown tab on %s failure and lets it retry in place', async (failure) => {
      const path = '/Users/massachusetts/projects/windows-cloud-manager/docs/windows-capabilities-api-design.md';
      const key = 'tmux_file_preview_dock_v4:' + encodeURIComponent('local\u0000' + INSTANCE + '\u0000@1');
      const saved = { version: 1, tabs: [{ path, paneId: '%1' }], activePath: path, width: 510, hidden: false };
      const { dom, preview, fetch } = createPreview({ context: null, storage: { [key]: JSON.stringify(saved) } });
      let failing = true;
      const response = (data, status = 200) => Promise.resolve({ status, json: async () => data });
      fetch.mockImplementation((url) => {
        const info = String(url).includes('/info');
        if (failing && (info || failure === 'content')) {
          if (failure === 'network') return Promise.reject(new Error('Network unavailable'));
          if (failure !== 'content' || !info) return response({ success: false, error: 'Temporary read failure' }, failure === 'unauthorized' ? 401 : 503);
        }
        return response({ success: true, data: info
          ? { absPath: path, isText: true, isMarkdown: true, size: 20, mtimeMs: 1 }
          : { content: '# Windows API', language: 'markdown' } });
      });
      // An unavailable renderer CDN must still leave the plain-text fallback usable.
      const append = dom.window.document.head.appendChild.bind(dom.window.document.head);
      dom.window.document.head.appendChild = (node) => {
        const result = append(node);
        queueMicrotask(() => { if (node.onerror) node.onerror(new dom.window.Event('error')); });
        return result;
      };

      expect(await preview.switchDockContext('local', '@1', INSTANCE)).toBe(true);
      expect(JSON.parse(dom.window.localStorage.getItem(key)).tabs).toEqual(saved.tabs);
      expect(dom.window.document.querySelector('.fp-dock-tab').textContent).toBe('windows-capabilities-api-design.md');
      expect(dom.window.document.querySelector('.fp-dock').style.width).toBe('510px');
      const retry = dom.window.document.querySelector('.fp-error [aria-label="重试加载文件"]');
      expect(retry).not.toBeNull();
      expect(preview._test.hasAutoRefreshTimer()).toBe(false);

      if (failure === 'unauthorized') {
        retry.click();
        await flush();
        expect(JSON.parse(dom.window.localStorage.getItem(key)).tabs).toEqual(saved.tabs);
        expect(dom.window.document.querySelectorAll('.fp-dock-tab')).toHaveLength(1);
        expect(dom.window.document.querySelector('.fp-error')).not.toBeNull();
      }

      failing = false;
      retry.click();
      await flush();
      expect(dom.window.document.querySelector('.fp-error')).toBeNull();
      expect(dom.window.document.querySelector('.fp-dock .fp-code-wrap').textContent).toContain('# Windows API');
      expect(dom.window.document.querySelectorAll('.fp-dock-tab')).toHaveLength(1);
      expect(JSON.parse(dom.window.localStorage.getItem(key)).tabs).toEqual(saved.tabs);
      dom.window.close();
    },
  );

  it('keeps unavailable tabs alongside successful ones, including their order and collapsed state', async () => {
    const key = 'tmux_file_preview_dock_v4:' + encodeURIComponent('local\u0000' + INSTANCE + '\u0000@0');
    const saved = { version: 1, tabs: [{ path: '/tmp/one.md', paneId: '%1' }, { path: '/tmp/two.md', paneId: '%2' }],
      activePath: '/tmp/two.md', width: 510, hidden: true, order: ['file:/tmp/two.md', 'file:/tmp/one.md'] };
    const { dom, preview, fetch } = createPreview({ context: null, storage: { [key]: JSON.stringify(saved) } });
    const normalFetch = fetch.getMockImplementation();
    fetch.mockImplementation((url) => String(url).includes(encodeURIComponent('/tmp/two.md'))
      ? Promise.resolve({ status: 503, json: async () => ({ success: false, error: 'Temporary failure' }) })
      : normalFetch(url));

    expect(await preview.switchDockContext('local', '@0', INSTANCE)).toBe(true);
    expect(JSON.parse(dom.window.localStorage.getItem(key))).toMatchObject({
      tabs: [saved.tabs[1], saved.tabs[0]], activePath: saved.activePath, hidden: true, width: 510, order: saved.order,
    });
    expect(dom.window.document.querySelector('.fp-dock')).toBeNull();
    dom.window.document.querySelector('.fp-dock-restore').click();
    expect([...dom.window.document.querySelectorAll('.fp-dock-tab')].map((node) => node.textContent)).toEqual(['two.md', 'one.md']);
    const reloaded = createPreview({ context: null, storage: { [key]: dom.window.localStorage.getItem(key) } });
    expect(await reloaded.preview.switchDockContext('local', '@0', INSTANCE)).toBe(true);
    expect(JSON.parse(reloaded.dom.window.localStorage.getItem(key)).tabs).toEqual([saved.tabs[1], saved.tabs[0]]);
    dom.window.close(); reloaded.dom.window.close();
  });

  it('uses stable window IDs in the shell', () => {
    expect(appSource).not.toContain('switchDockContext');
    expect(msAppSource).toContain('this._setDockContext(serverId, win.id, workspace.instanceId)');
    expect(msAppSource.match(/_setDockContext\(null, null\)/g).length).toBeGreaterThanOrEqual(5);
  });

  it('ignores and removes a corrupted persisted dock snapshot', async () => {
    const key = 'tmux_file_preview_dock_v4:' + encodeURIComponent('local\u0000' + INSTANCE + '\u0000@0');
    const restored = createPreview({ storage: { [key]: '{broken-json' } });
    expect(await restored.preview.restoreDocked()).toBe(false);
    expect(restored.dom.window.localStorage.getItem(key)).toBeNull();
    expect(restored.dom.window.document.querySelector('.fp-dock')).toBeNull();
  });

  it('activates an existing tab instead of duplicating the same path', async () => {
    const { dom, preview } = createPreview();
    preview.openFile('/tmp/one.md', '%1'); await flush(); dockCurrent(dom);
    preview.openFile('/tmp/one.md', '%1'); await flush();
    Array.from(dom.window.document.querySelectorAll('.fp-overlay'))
      .find((el) => !el.classList.contains('fp-dock'))
      .querySelector('[aria-label="在右侧分栏打开"]').click();
    expect(dom.window.document.querySelectorAll('.fp-dock-tab-item')).toHaveLength(1);
  });

  it('clamps a stale saved width to the current desktop space', async () => {
    const { dom, preview } = createPreview();
    preview.openFile('/tmp/one.md', '%1'); await flush();
    const key = preview._test.dockStateKey('local', '@0', INSTANCE);
    dom.window.localStorage.setItem(key, JSON.stringify({
      version: 1, tabs: [{ path: '/tmp/one.md', paneId: '%1' }],
      activePath: '/tmp/one.md', hidden: false, width: 5000,
    }));
    dockCurrent(dom);

    const dock = dom.window.document.querySelector('.fp-dock');
    const cap = Math.floor(dom.window.innerWidth * 0.7);
    expect(parseInt(dock.style.flexBasis, 10)).toBeLessThanOrEqual(cap);
    expect(parseInt(dock.style.flexBasis, 10)).toBeGreaterThanOrEqual(320);
    expect(dock.style.width).toBe(dock.style.flexBasis);
  });

  it('defaults to 360px and allows 70 percent of the workstage beside the sidebar', async () => {
    const { dom, preview } = createPreview();
    const doc = dom.window.document;
    // .ms-main is the column beside the shell's 248px sidebar in a 1200px page.
    const layout = doc.querySelector('.ms-main');
    layout.getBoundingClientRect = () => ({ width: 1200 - 248 });
    await preview.openFile('/tmp/one.md', '%1'); dockCurrent(dom);
    const dock = doc.querySelector('.fp-dock');
    expect(dock.style.width).toBe('360px');
    const grip = dock.querySelector('[role="separator"]');
    grip.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    expect(dock.style.width).toBe('666px');
    const terminalWidth = 1200 - 248 - parseInt(dock.style.width, 10);
    expect(terminalWidth).toBe(286);
    expect(terminalWidth).toBeGreaterThanOrEqual((1200 - 248) * 0.3);
    preview.closeDocked(); dom.window.close();
  });

  it('clamps restored width against the modern workstage budget and falls back safely when narrowed', async () => {
    const { dom, preview } = createPreview();
    const doc = dom.window.document;
    Object.defineProperty(dom.window, 'innerWidth', { value: 1200, configurable: true });
    const main = doc.querySelector('.ms-app.mode-terminal .ms-main');
    let workstageWidth = 952;
    main.getBoundingClientRect = () => ({ width: workstageWidth });
    const key = preview._test.dockStateKey('local', '@0', INSTANCE);
    dom.window.localStorage.setItem(key, JSON.stringify({
      version: 1, tabs: [{ path: '/tmp/one.md', paneId: '%1' }],
      activePath: '/tmp/one.md', hidden: false, width: 1600,
    }));
    await preview.openFile('/tmp/one.md', '%1'); dockCurrent(dom);
    const dock = doc.querySelector('.fp-dock');
    expect(dock.style.width).toBe('666px');
    expect(workstageWidth - parseInt(dock.style.width, 10)).toBe(286);
    expect(workstageWidth - parseInt(dock.style.width, 10)).toBeGreaterThanOrEqual(workstageWidth * 0.3);
    expect(JSON.parse(dom.window.localStorage.getItem(key)).width).toBe(666);
    // An explicit drag cannot grow the inspector back over the terminal budget.
    dock.getBoundingClientRect = () => ({ width: parseFloat(dock.style.width) });
    const grip = dock.querySelector('.fp-side-resizer');
    grip.dispatchEvent(new dom.window.MouseEvent('pointerdown', { clientX: 800, bubbles: true }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointermove', { clientX: 0, bubbles: true }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true }));
    expect(dock.style.width).toBe('666px');
    expect(JSON.parse(dom.window.localStorage.getItem(key)).width).toBe(666);
    workstageWidth = 440;
    dom.window.dispatchEvent(new dom.window.Event('resize'));
    expect(doc.querySelector('.fp-dock')).toBeNull();
    expect(doc.querySelector('.fp-dock-restore')).not.toBeNull();
    await preview.openFile('/tmp/two.md', '%1');
    dockCurrent(dom);
    expect(doc.querySelector('.fp-dock')).toBeNull();
    expect(doc.querySelector('.fp-modal')).not.toBeNull();
    preview.close();
    workstageWidth = 952;
    doc.querySelector('.fp-dock-restore').click();
    expect(doc.querySelector('.fp-dock').style.width).toBe('666px');
    expect(doc.querySelectorAll('.fp-dock-tab')).toHaveLength(1);
    preview.closeDocked(); dom.window.close();
  });

  it('scales right dock proportionally by intent ratio on viewport resize without clobbering ratio', async () => {
    const { dom, preview } = createPreview();
    const doc = dom.window.document;
    Object.defineProperty(dom.window, 'innerWidth', { value: 1600, writable: true, configurable: true });
    const main = doc.querySelector('.ms-app.mode-terminal .ms-main');
    let workstageWidth = 1000;
    main.getBoundingClientRect = () => ({ width: workstageWidth });
    await preview.openFile('/tmp/one.md', '%1'); dockCurrent(dom);
    const dock = doc.querySelector('.fp-dock');
    const grip = dock.querySelector('.fp-side-resizer');
    dock.getBoundingClientRect = () => ({ width: parseFloat(dock.style.width) });

    // Drag wider by 140px => 360 + 140 = 500px (50% ratio of 1000px workstage)
    grip.dispatchEvent(new dom.window.MouseEvent('pointerdown', { clientX: 600, bubbles: true }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointermove', { clientX: 460, bubbles: true }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true }));
    expect(dock.style.width).toBe('500px');

    // Shrink workstage 1000 -> 800: scales proportionally to 400px (50%)
    workstageWidth = 800;
    dom.window.dispatchEvent(new dom.window.Event('resize'));
    expect(doc.querySelector('.fp-dock').style.width).toBe('400px');

    // Shrink below auto-hide threshold then expand back to 1400 -> restores at 700px (50%)
    workstageWidth = 440;
    dom.window.dispatchEvent(new dom.window.Event('resize'));
    expect(doc.querySelector('.fp-dock')).toBeNull();
    workstageWidth = 1400;
    doc.querySelector('.fp-dock-restore').click();
    expect(doc.querySelector('.fp-dock').style.width).toBe('700px');
    preview.closeDocked(); dom.window.close();
  });

  it('opens the palette above the file modal and returns focus on Escape without closing the file', async () => {
    const { dom, preview } = createPreview();
    const doc = dom.window.document;
    const { palette } = installPalette(dom);
    await preview.openFile('/tmp/one.md', '%1');
    const modal = doc.querySelector('.fp-modal');
    const opener = modal.querySelector('.fp-btn-close'); opener.focus();
    palette.open(opener);
    const input = doc.querySelector('.cmd-palette-input');
    const style = doc.createElement('style');
    style.textContent = styles.match(/\.fp-overlay\s*\{[^}]*\}/)[0]
      + workspaceStyles.match(/\.cmd-palette-overlay\s*\{[^}]*z-index[^}]*\}/)[0];
    doc.head.appendChild(style);
    expect(Number(dom.window.getComputedStyle(doc.querySelector('.cmd-palette-overlay')).zIndex))
      .toBeGreaterThan(Number(dom.window.getComputedStyle(modal.parentElement).zIndex));
    opener.focus(); // Only the top overlay may own focus while the palette is open.
    expect(doc.activeElement).toBe(input);
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(doc.activeElement).toBe(doc.querySelector('.cmd-palette-close'));
    doc.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(palette.isOpen()).toBe(false);
    expect(doc.querySelector('.fp-modal')).toBe(modal);
    expect(doc.activeElement).toBe(opener);
    preview.close(); dom.window.close();
  });

  it('lets palette Escape dismiss only the palette above a file action menu or diagram viewer', async () => {
    const { dom, preview } = createPreview();
    const doc = dom.window.document;
    const { palette } = installPalette(dom);
    await preview.openFile('/tmp/one.md', '%1');
    openMore(dom);
    const menu = doc.querySelector('.fp-menu');
    palette.open(doc.activeElement);
    doc.querySelector('.cmd-palette-input').dispatchEvent(new dom.window.KeyboardEvent('keydown', {
      key: 'Escape', bubbles: true, cancelable: true,
    }));
    expect(palette.isOpen()).toBe(false);
    expect(doc.querySelector('.fp-menu')).toBe(menu);
    expect(menu.contains(doc.activeElement)).toBe(true);
    doc.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    const embed = doc.createElement('div');
    embed.className = 'mermaid'; embed.innerHTML = '<svg viewBox="0 0 400 200"></svg>';
    doc.querySelector('.fp-body').appendChild(embed);
    preview._test.prepareMermaid(embed); preview._test.installMermaidInteractions(embed);
    embed.querySelector('.fp-mermaid-open').click();
    const viewer = doc.querySelector('.fp-mermaid-dialog');
    const viewerFocus = doc.activeElement;
    palette.open(viewerFocus);
    doc.querySelector('.cmd-palette-input').dispatchEvent(new dom.window.KeyboardEvent('keydown', {
      key: 'Escape', bubbles: true, cancelable: true,
    }));
    expect(palette.isOpen()).toBe(false);
    expect(doc.querySelector('.fp-mermaid-dialog')).toBe(viewer);
    expect(doc.activeElement).toBe(viewerFocus);
    preview.close(); dom.window.close();
  });

  it('dismisses only a transient modal when the palette selects a route, retaining dock tabs', async () => {
    const { dom, preview } = createPreview();
    const doc = dom.window.document;
    const { palette, go } = installPalette(dom);
    await preview.openFile('/tmp/one.md', '%1'); dockCurrent(dom);
    const dock = doc.querySelector('.fp-dock');
    const body = dock.querySelector('.fp-body'); body.scrollTop = 200;
    await preview.openFile('/tmp/two.md', '%1');
    palette.open(doc.querySelector('.fp-overlay:not(.fp-dock) .fp-btn-close'));
    const input = doc.querySelector('.cmd-palette-input');
    input.value = '设置'; input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(go).toHaveBeenCalledWith({ name: 'settings', params: {} });
    expect(doc.querySelector('.cmd-palette-overlay')).toBeNull();
    expect(doc.querySelector('.fp-overlay:not(.fp-dock)')).toBeNull();
    expect(doc.querySelector('.fp-dock')).toBe(dock);
    expect(doc.querySelector('.fp-body')).toBe(body);
    expect(body.scrollTop).toBe(200);
    expect(dock.querySelectorAll('.fp-dock-tab')).toHaveLength(1);
    // Selecting again while only docked must not close the active tab.
    palette.open(dock.querySelector('.fp-dock-tab'));
    doc.querySelector('.cmd-palette-input').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(doc.querySelector('.fp-dock')).toBe(dock);
    expect(dock.querySelectorAll('.fp-dock-tab')).toHaveLength(1);
    preview.closeDocked(); dom.window.close();
  });

  it('opens directory navigation from a dock in a modal without changing the retained tab', async () => {
    const { dom, preview } = createPreview();
    const doc = dom.window.document;
    await preview.openFile('/tmp/one.md', '%1'); dockCurrent(dom);
    const dock = doc.querySelector('.fp-dock');
    const body = dock.querySelector('.fp-body');
    body.scrollTop = 120;
    dock.querySelector('.fp-dir-parent').click(); await flush();
    const modalOverlay = Array.from(doc.querySelectorAll('.fp-overlay')).find((el) => !el.classList.contains('fp-dock'));
    expect(modalOverlay).not.toBeUndefined();
    expect(dock.querySelector('.fp-body')).toBe(body);
    expect(dock.querySelector('.fp-dock-tab').textContent).toBe('one.md');
    expect(body.scrollTop).toBe(120);
    preview.close();
    expect(doc.querySelector('.fp-dock')).toBe(dock);
    expect(doc.querySelector('.fp-body')).toBe(body);
    preview.closeDocked(); dom.window.close();
  });

  it('resizes with the keyboard and exposes a 70 percent limit without a fixed desktop cap', async () => {
    const { dom, preview } = createPreview();
    Object.defineProperty(dom.window, 'innerWidth', { value: 2560, configurable: true });
    await preview.openFile('/tmp/one.md', '%1'); dockCurrent(dom);
    const doc = dom.window.document;
    const dock = doc.querySelector('.fp-dock');
    const grip = dock.querySelector('[role="separator"]');
    const key = preview._test.dockStateKey('local', '@0', INSTANCE);
    const press = (key, shiftKey = false) => grip.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
      key, shiftKey, bubbles: true, cancelable: true,
    }));
    expect(grip.tabIndex).toBe(0);
    press('End');
    expect(dock.style.width).toBe('1792px');
    expect(grip.getAttribute('aria-valuemax')).toBe('1792');
    expect(dock.style.getPropertyValue('--fp-side-max-width')).toBe('1792px');
    press('ArrowRight', true);
    expect(grip.getAttribute('aria-valuenow')).toBe('1742');
    expect(JSON.parse(dom.window.localStorage.getItem(key)).width).toBe(1742);
    press('Home'); press('ArrowRight');
    expect(dock.style.width).toBe('320px');
    press('ArrowLeft');
    expect(dock.style.width).toBe('340px');
    preview.closeDocked();
    dom.window.close();
  });

  it('restores the modal opener on Escape and traps links and inputs, excluding hidden controls', async () => {
    const { dom, preview } = createPreview();
    const doc = dom.window.document;
    const opener = doc.createElement('button');
    doc.body.appendChild(opener); opener.focus();
    await preview.openFile('/tmp/one.md', '%1');
    const modal = doc.querySelector('.fp-modal');
    expect(modal.getAttribute('aria-modal')).toBe('true');
    modal.querySelector('.fp-btn-back').style.display = 'none';
    const input = doc.createElement('input');
    const disabled = doc.createElement('button'); disabled.disabled = true;
    modal.querySelector('.fp-body').append(input, disabled);
    input.focus();
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(doc.activeElement).toBe(modal.querySelector('.fp-btn-refresh'));
    doc.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    expect(doc.activeElement).toBe(input);
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(doc.querySelector('.fp-overlay')).toBeNull();
    expect(doc.activeElement).toBe(opener);
    dom.window.close();
  });

  it('keeps dock tabs and reading position when Escape hides the dock, and restores keyboard focus', async () => {
    const { dom, preview } = createPreview();
    const doc = dom.window.document;
    await preview.openFile('/tmp/one.md', '%1'); dockCurrent(dom);
    const body = doc.querySelector('.fp-body'); body.scrollTop = 240;
    doc.querySelector('.fp-dock-tab').focus();
    doc.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(doc.querySelector('.fp-dock')).toBeNull();
    const restore = doc.querySelector('.fp-dock-restore');
    expect(doc.activeElement).toBe(restore);
    restore.click();
    expect(doc.querySelector('.fp-body')).toBe(body);
    expect(body.scrollTop).toBe(240);
    expect(doc.activeElement).toBe(doc.querySelector('[role="tab"][aria-selected="true"]'));
    preview.closeDocked(); dom.window.close();
  });

  it('switches dock tabs with arrow keys and closes only the selected tab with Delete', async () => {
    const { dom, preview, fetch } = createPreview();
    const doc = dom.window.document;
    const opener = doc.createElement('button'); doc.body.appendChild(opener); opener.focus();
    await preview.openFile('/tmp/one.md', '%1'); dockCurrent(dom);
    const one = doc.querySelector('.fp-body'); one.scrollTop = 160;
    await preview.openFile('/tmp/two.md', '%1'); dockCurrent(dom);
    const count = fetch.mock.calls.length;
    const press = (key) => doc.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
      key, bubbles: true, cancelable: true,
    }));
    doc.querySelector('[role="tab"][aria-selected="true"]').focus();
    press('ArrowLeft');
    expect(doc.activeElement.textContent).toBe('one.md');
    expect(doc.querySelector('.fp-body')).toBe(one);
    expect(one.scrollTop).toBe(160);
    expect(doc.querySelector('[role="tabpanel"]').getAttribute('aria-labelledby')).toBe(doc.activeElement.id);
    expect(doc.querySelector('[role="tabpanel"]').hasAttribute('aria-modal')).toBe(false);
    expect(fetch.mock.calls.length).toBe(count);
    press('Delete');
    expect(doc.querySelectorAll('[role="tab"]')).toHaveLength(1);
    expect(doc.activeElement.textContent).toBe('two.md');
    press('Delete');
    expect(doc.querySelector('.fp-dock')).toBeNull();
    expect(doc.activeElement).toBe(opener);
    dom.window.close();
  });

  it('resizes the dock from the left grip and persists the width', async () => {
    const { dom, preview } = createPreview();
    preview.openFile('/tmp/one.md', '%1'); await flush(); dockCurrent(dom);

    const dock = dom.window.document.querySelector('.fp-dock');
    const grip = dock.querySelector('.fp-side-resizer');
    dock.style.flexBasis = '620px';
    dock.style.width = '620px';
    Object.defineProperty(dock, 'getBoundingClientRect', {
      value: () => ({ width: parseFloat(dock.style.width) || 620 }), configurable: true,
    });
    grip.dispatchEvent(new dom.window.MouseEvent('pointerdown', { clientX: 800, bubbles: true }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointermove', { clientX: 920, bubbles: true }));
    expect(dock.style.flexBasis).toBe('500px');
    expect(dock.style.width).toBe('500px');
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointerup', { clientX: 920, bubbles: true }));
    const key = preview._test.dockStateKey('local', '@0', INSTANCE);
    expect(JSON.parse(dom.window.localStorage.getItem(key)).width).toBe(500);
  });

  it('lets a dock with an inline width fill the viewport when maximized', async () => {
    const { dom, preview } = createPreview();
    const maximizedRule = styles.match(/\.fp-overlay\.fp-side\.fp-side-maximized\s*\{[^}]+\}/);
    expect(maximizedRule).not.toBeNull();
    const style = dom.window.document.createElement('style');
    style.textContent = maximizedRule[0];
    dom.window.document.head.appendChild(style);

    preview.openFile('/tmp/one.md', '%1'); await flush(); dockCurrent(dom);
    const dock = dom.window.document.querySelector('.fp-dock');
    dock.style.width = '500px';
    dock.style.flexBasis = '500px';

    runPreviewAction(dom, '最大化预览');
    expect(dock.classList.contains('fp-side-maximized')).toBe(true);
    expect(dom.window.getComputedStyle(dock).width).toBe('auto');
    runPreviewAction(dom, '恢复预览');
    expect(dock.classList.contains('fp-side-maximized')).toBe(false);
    expect(dom.window.getComputedStyle(dock).width).toBe('500px');
  });

  it('refreshes changed content in place while preserving scroll, maximize and the active dock tab', async () => {
    const live = createLivePreview();
    live.preview.openFile('/tmp/live.csv', '%1');
    await flush();

    const doc = live.dom.window.document;
    dockCurrent(live.dom);
    const dock = doc.querySelector('.fp-dock');
    runPreviewAction(live.dom, '最大化预览');
    const body = dock.querySelector('.fp-body');
    const scroll = body.querySelector('.fp-xlsx-wrap');
    scroll.scrollTop = 73;
    scroll.scrollLeft = 19;

    live.setFile('name,value\nafter,2', 2000);
    dock.querySelector('[aria-label="刷新预览"]').click();
    await flush();

    expect(dock.querySelector('.fp-xlsx-table').textContent).toContain('after');
    expect(scroll.isConnected).toBe(false);
    const refreshedScroll = dock.querySelector('.fp-xlsx-wrap');
    expect(refreshedScroll.scrollTop).toBe(73);
    expect(refreshedScroll.scrollLeft).toBe(19);
    expect(dock.querySelector('.fp-modal').classList.contains('fp-maximized')).toBe(true);
    expect(dock.querySelectorAll('.fp-dock-tab-item.active')).toHaveLength(1);
    expect(dock.querySelector('[aria-label="刷新预览"]').getAttribute('aria-busy')).toBe('false');
  });

  it('checks only the visible preview, skips unchanged content, and pauses when hidden', async () => {
    const live = createLivePreview({ visible: true });
    live.preview.openFile('/tmp/live.csv', '%1');
    await flush();

    expect(live.preview._test.autoRefreshMs).toBe(1500);
    expect(live.preview._test.hasAutoRefreshTimer()).toBe(true);
    expect(Array.from(live.timers.values()).some((timer) => timer.delay === 1500)).toBe(true);
    expect(live.contentFetches()).toBe(1);

    await live.preview._test.refreshCurrent(false);
    expect(live.contentFetches()).toBe(1);

    live.setFile('name,value\nauto,3', 3000);
    await live.preview._test.refreshCurrent(false);
    expect(live.contentFetches()).toBe(2);
    expect(live.dom.window.document.querySelector('.fp-xlsx-table').textContent).toContain('auto');

    live.setHidden(true);
    expect(live.preview._test.hasAutoRefreshTimer()).toBe(false);
    live.setHidden(false);
    expect(live.preview._test.hasAutoRefreshTimer()).toBe(true);

    live.preview.close();
    expect(live.preview._test.hasAutoRefreshTimer()).toBe(false);
  });

  it('retries the same changed signature after a transient render failure', async () => {
    const live = createLivePreview();
    live.preview.openFile('/tmp/live.csv', '%1');
    await flush();

    live.setFile('name,value\nretry,4', 4000);
    live.failNextContent();
    expect(await live.preview._test.refreshCurrent(false)).toBe(false);
    expect(live.dom.window.document.querySelector('.fp-xlsx-table').textContent).toContain('before');

    expect(await live.preview._test.refreshCurrent(false)).toBe(true);
    expect(live.contentFetches()).toBe(3);
    expect(live.dom.window.document.querySelector('.fp-xlsx-table').textContent).toContain('retry');
  });

  it('does not poll the previous file when opening the next preview fails', async () => {
    const live = createLivePreview({ visible: true });
    live.preview.openFile('/tmp/live.csv', '%1');
    await flush();
    expect(live.preview._test.hasAutoRefreshTimer()).toBe(true);

    live.setInfoError('Permission denied');
    live.preview.openFile('/tmp/denied.csv', '%1');
    await flush();

    expect(live.dom.window.document.querySelector('.fp-error').textContent).toContain('Permission denied');
    expect(live.preview._test.hasAutoRefreshTimer()).toBe(false);
    expect(await live.preview._test.refreshCurrent(false)).toBe(false);
  });

  it('refreshes directory rows even when the directory stat is unchanged', async () => {
    const live = createDirectoryPreview();
    live.preview.openFile('/root', '%1');
    await flush();
    expect(live.dom.window.document.querySelector('.fp-dir-size').textContent).toBe('');
    expect(live.dom.window.document.querySelectorAll('.fp-dir-size')[2].textContent).toBe('1 B');

    live.setNoteSize(99);
    expect(await live.preview._test.refreshCurrent(false)).toBe(true);
    expect(live.listFetches()).toBe(2);
    expect(live.dom.window.document.querySelectorAll('.fp-dir-size')[2].textContent).toBe('99 B');
  });

  it.each([false, true])('preserves the latest directory list scroll during refresh (docked: %s)', async (docked) => {
    const live = createDirectoryPreview();
    await live.preview.openFile('/root', '%1');
    if (docked) dockCurrent(live.dom);
    const doc = live.dom.window.document;

    for (const force of [false, true]) {
      const list = doc.querySelector('.fp-dir-list');
      list.scrollTop = 120;
      live.holdNextRootList();
      const refresh = live.preview._test.refreshCurrent(force);
      await flush();
      expect(list.isConnected).toBe(true);

      // Scrolling while the response is pending must survive the DOM replacement.
      list.scrollTop = 360;
      list.scrollLeft = 24;
      live.releaseRootList({
        absPath: '/root', parent: '/', truncated: false, totalCount: 1,
        entries: [{ name: 'updated.txt', type: 'file', size: 99, mtime: 3000 }],
      });
      expect(await refresh).toBe(true);

      const refreshedList = doc.querySelector('.fp-dir-list');
      expect(refreshedList).not.toBe(list);
      expect(refreshedList.textContent).toContain('updated.txt');
      expect(refreshedList.scrollTop).toBe(360);
      expect(refreshedList.scrollLeft).toBe(24);
    }
    live.preview.close();
    live.dom.window.close();
  });

  it('discards an old directory refresh after navigating to a child', async () => {
    const live = createDirectoryPreview();
    live.preview.openFile('/root', '%1');
    await flush();

    live.holdNextRootList();
    const staleRefresh = live.preview._test.refreshCurrent(false);
    await flush();
    live.dom.window.document.querySelector('.fp-dir-isdir').click();
    await flush();
    expect(live.dom.window.document.querySelector('.fp-title').textContent).toBe('/root/child');
    expect(live.dom.window.document.querySelector('.fp-dir-list').textContent).toContain('inside.txt');

    live.releaseRootList({
      absPath: '/root', parent: '/', truncated: false, totalCount: 1,
      entries: [{ name: 'stale.txt', type: 'file', targetType: null, size: 9, mtime: 4000, isHidden: false }],
    });
    expect(await staleRefresh).toBe(false);
    await flush();
    expect(live.dom.window.document.querySelector('.fp-title').textContent).toBe('/root/child');
    expect(live.dom.window.document.querySelector('.fp-dir-list').textContent).toContain('inside.txt');
    expect(live.dom.window.document.querySelector('.fp-dir-list').textContent).not.toContain('stale.txt');
  });
});

describe('FilePreview archive tree', () => {
  it('builds a nested tree and renders collapsible directories', () => {
    const { dom, preview } = createPreview();
    const tree = preview._test.buildArchiveTree([
      { name: 'src/nested/b.js', size: 50, isDir: false },
      { name: 'src/a.js', size: 100, isDir: false },
      { name: 'README.md', size: 10, isDir: false },
    ]);

    const container = dom.window.document.createElement('div');
    preview._test.renderArchiveTree(tree, container, 0);

    const topRows = [...container.children].filter((n) => n.classList.contains('fp-arch-row'));
    expect(topRows.map((r) => r.querySelector('.fp-dir-name').textContent))
      .toEqual(['src', 'README.md']);

    const allRows = container.querySelectorAll('.fp-arch-row');
    expect(allRows).toHaveLength(5);

    const srcRow = topRows[0];
    const srcSub = srcRow.nextElementSibling;
    expect(srcSub.classList.contains('fp-arch-sub')).toBe(true);
    const nestedRow = srcSub.querySelector('.fp-arch-dir');
    expect(nestedRow.querySelector('.fp-dir-name').textContent).toBe('nested');
    expect(parseInt(nestedRow.style.paddingLeft, 10))
      .toBeGreaterThan(parseInt(srcRow.style.paddingLeft, 10));

    srcRow.click();
    expect(srcSub.hidden).toBe(true);
    srcRow.click();
    expect(srcSub.hidden).toBe(false);
  });

  it('formats byte sizes for display', () => {
    const { preview } = createPreview();
    expect(preview._test.formatBytes(500)).toBe('500 B');
    expect(preview._test.formatBytes(2048)).toBe('2.0 KB');
    expect(preview._test.formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});

describe('Markdown task lists', () => {
  it('maps task list tokens to their physical source line after frontmatter', () => {
    const { preview } = createPreview();
    const extracted = preview._test.extractFrontmatter('---\ntitle: Tasks\n---\n- [ ] first\n');
    expect(extracted.lineOffset).toBe(3);

    let taskRule;
    preview._test.installMarkdownTasks({
      core: { ruler: { after: (_after, name, rule) => { expect(name).toBe('fp_task_lists'); taskRule = rule; } } },
    });
    const attrs = {};
    const token = {
      type: 'list_item_open', map: [0, 1],
      attrJoin: (name, value) => { attrs[name] = value; },
      attrSet: (name, value) => { attrs[name] = value; },
    };
    taskRule({ env: { fpTaskLines: extracted.body.split(/\r?\n/), fpTaskLineOffset: extracted.lineOffset }, tokens: [token] });

    expect(attrs).toEqual({
      class: 'fp-task-item',
      'data-fp-task-line': '3',
      'data-fp-task-expected': '- [ ] first',
    });
  });

  it('replaces task markers with native checkbox controls without changing task text', () => {
    const { dom, preview } = createPreview();
    const wrap = dom.window.document.createElement('div');
    wrap.innerHTML = '<ul><li class="fp-task-item" data-fp-task-line="3" data-fp-task-expected="- [ ] open"><p>[ ] open</p></li><li class="fp-task-item" data-fp-task-line="4" data-fp-task-expected="- [X] done"><p>[X] done</p></li></ul>';
    dom.window.document.body.appendChild(wrap);

    preview._test.replaceTaskMarkers(wrap);

    const boxes = wrap.querySelectorAll('.fp-task-checkbox');
    expect(boxes).toHaveLength(2);
    expect(boxes[0].checked).toBe(false);
    expect(boxes[1].checked).toBe(true);
    expect(Array.from(wrap.querySelectorAll('li')).map((item) => item.textContent)).toEqual(['open', 'done']);
    expect(styles).toContain('.fp-md-wrap li.fp-task-item { list-style: none; }');
    expect(styles).toContain('.fp-md-wrap li.fp-task-item > ul,');
    expect(styles).toContain('padding-inline-start: 1.8em;');
  });
});

describe('FilePreview failure notifications', () => {
  it('toasts and shows an inline error when the target cannot be opened', async () => {
    const { dom, preview } = createPreview({ missingPaths: ['/tmp/gone.md'] });
    const toast = vi.fn();
    dom.window.AppShell = { toast: toast };

    preview.openFile('/tmp/gone.md', '%1');
    await flush();

    expect(toast).toHaveBeenCalledWith('无法打开：/tmp/gone.md');
    expect(dom.window.document.querySelector('.fp-error')).not.toBeNull();
  });

  it('toasts when a heading jump finds no target', () => {
    const { dom, preview } = createPreview();
    const toast = vi.fn();
    dom.window.AppShell = { toast: toast };
    const wrap = dom.window.document.createElement('div');
    wrap.innerHTML = '<a href="#nope">x</a><h2>Other</h2>';
    dom.window.document.body.appendChild(wrap);
    preview._test.prepareMarkdownNavigation(wrap, '/n/c.md', '%1');

    wrap.querySelector('a').click();

    expect(toast).toHaveBeenCalledWith('未找到标题：nope');
  });

  it('toasts when a link is blocked as unsafe', () => {
    const { dom, preview } = createPreview();
    const toast = vi.fn();
    dom.window.AppShell = { toast: toast };
    const wrap = dom.window.document.createElement('div');
    wrap.innerHTML = '<a href="javascript:alert(1)">x</a>';
    dom.window.document.body.appendChild(wrap);
    preview._test.prepareMarkdownNavigation(wrap, '/n/c.md', '%1');

    wrap.querySelector('a').click();

    expect(toast).toHaveBeenCalledWith('已阻止不安全链接：javascript:alert(1)');
  });
});

describe('video previews', () => {
  it('opens video files without fetching text content and pauses when hidden or closed', async () => {
    const { dom, preview, fetch } = createPreview({
      auth: { headers: () => ({}), wsTokenParam: () => 'token=test-video' },
    });
    fetch.mockImplementation((url) => {
      expect(String(url)).toContain('/api/files/info');
      const path = new URL(String(url), 'https://panel.test').searchParams.get('path');
      return Promise.resolve({ status: 200, json: async () => ({
        success: true, data: { absPath: path, isVideo: true, isText: false, size: 32000000, mtimeMs: 42 },
      }) });
    });
    await preview.openFile('/tmp/视频.mp4', '%1');
    const video = dom.window.document.querySelector('.fp-video-wrap video');
    expect(video.controls).toBe(true);
    expect(video.preload).toBe('metadata');
    expect(video.hasAttribute('playsinline')).toBe(true);
    expect(video.autoplay).toBe(false);
    const url = new URL(video.src);
    expect(url.searchParams.get('path')).toBe('/tmp/视频.mp4');
    expect(url.searchParams.get('token')).toBe('test-video');
    expect(url.searchParams.get('v')).toBe('42');
    video.dispatchEvent(new dom.window.Event('error'));
    expect(video.nextElementSibling.textContent).toContain('下载原文件');
    const pause = vi.spyOn(video, 'pause').mockImplementation(() => {});
    dom.window.document.querySelector('.fp-btn-placement').click();
    dom.window.document.querySelector('.fp-btn-placement').click();
    expect(pause).toHaveBeenCalled();
    dom.window.document.querySelector('.fp-dock-restore').click();
    pause.mockClear();
    preview.close();
    expect(pause).toHaveBeenCalled();
    expect(dom.window.document.querySelector('video')).toBeNull();
  });

  it('resolves Markdown video embeds against the document and keeps remote queries intact', () => {
    const { dom, preview } = createPreview({
      auth: { headers: () => ({}), wsTokenParam: () => 'token=video-test' },
    });
    const wrap = dom.window.document.createElement('div');
    wrap.innerHTML = '<img src="../视频/clip%20one.MP4#t=5,10" alt="演示">'
      + '<img src="/tmp/absolute.webm">'
      + '<img src="https://cdn.test/clip.mov?sig=a&amp;key=b#t=2">'
      + '<img src="//cdn.test/clip.ogv">'
      + '<img src="javascript:evil.mp4" alt="无效视频">'
      + '<img src="cover.png">';
    preview._test.prepareMarkdownMedia(wrap, '/notes/docs/current.md');
    const videos = Array.from(wrap.querySelectorAll('video'));
    expect(videos).toHaveLength(4);
    expect(new URL(videos[0].src).searchParams.get('path')).toBe('/notes/视频/clip one.MP4');
    expect(new URL(videos[0].src).searchParams.get('token')).toBe('video-test');
    expect(new URL(videos[0].src).hash).toBe('#t=5,10');
    expect(videos[0].getAttribute('aria-label')).toBe('演示');
    expect(new URL(videos[1].src).searchParams.get('path')).toBe('/tmp/absolute.webm');
    expect(videos[2].src).toBe('https://cdn.test/clip.mov?sig=a&key=b#t=2');
    expect(videos[3].src).toBe('https://cdn.test/clip.ogv');
    expect(wrap.textContent).toContain('无效视频');
    expect(wrap.querySelectorAll('img')).toHaveLength(1);
    expect(new URL(wrap.querySelector('img').src).searchParams.get('path')).toBe('/notes/docs/cover.png');
  });

  it('renders Obsidian video embeds through the same media path', () => {
    const { dom, preview } = createPreview();
    const rules = {};
    preview._test.obsidianMarkdown({ inline: { ruler: {
      before: (_before, name, rule) => { rules[name] = rule; }, push: () => {},
    } } });
    const token = {};
    const state = { src: '![[clips/演示.mp4|播放演示]]', pos: 0, push: () => token };
    expect(rules.obs_embed(state, false)).toBe(true);
    const wrap = dom.window.document.createElement('div');
    wrap.innerHTML = token.content;
    preview._test.prepareMarkdownMedia(wrap, '/notes/current.md');
    const video = wrap.querySelector('video');
    expect(new URL(video.src).searchParams.get('path')).toBe('/notes/clips/演示.mp4');
    expect(video.getAttribute('aria-label')).toBe('播放演示');
  });

  it('shows inline players for the video links used in the defense document', () => {
    const { dom, preview } = createPreview();
    const wrap = dom.window.document.createElement('div');
    wrap.innerHTML = '<p><a href="演示素材/源视频.mp4">源视频</a>与'
      + '<a href="演示素材/注入后录像.mp4">注入后录像</a>。'
      + '<a href="参考资料/说明.md">参考资料</a></p>';
    preview._test.prepareMarkdownMedia(wrap, '/Users/me/workspace/转正答辩/转正答辩内容稿-30分钟.md');
    const videos = Array.from(wrap.querySelectorAll('video'));
    expect(videos.map((video) => video.getAttribute('aria-label'))).toEqual(['源视频', '注入后录像']);
    expect(videos.map((video) => new URL(video.src).searchParams.get('path'))).toEqual([
      '/Users/me/workspace/转正答辩/演示素材/源视频.mp4',
      '/Users/me/workspace/转正答辩/演示素材/注入后录像.mp4',
    ]);
    expect(wrap.querySelectorAll('a')).toHaveLength(3);
    expect(wrap.querySelector('a').nextElementSibling).toBe(videos[0]);
  });

  it('decodes Chinese and escaped image paths once before requesting the raw file', () => {
    const { dom, preview } = createPreview({
      auth: { headers: () => ({}), wsTokenParam: () => 'token=image-test' },
    });
    const wrap = dom.window.document.createElement('div');
    wrap.innerHTML = '<img src="' + encodeURI('演示素材/网页联调界面.png') + '">'
      + '<img src="' + encodeURI('../图片/空 格 & 截图.png') + '">'
      + '<img src="/tmp/绝对路径.png">'
      + '<img src="https://cdn.test/cover.png?key=a&amp;size=b">'
      + '<img src="data:image/png;base64,cG5n">';
    preview._test.prepareMarkdownMedia(wrap, '/workspace/转正答辩/文稿.md');
    const imgs = Array.from(wrap.querySelectorAll('img'));
    expect(imgs.slice(0, 3).map((img) => new URL(img.src).searchParams.get('path'))).toEqual([
      '/workspace/转正答辩/演示素材/网页联调界面.png',
      '/workspace/图片/空 格 & 截图.png',
      '/tmp/绝对路径.png',
    ]);
    expect(new URL(imgs[0].src).searchParams.get('token')).toBe('image-test');
    expect(imgs[3].src).toBe('https://cdn.test/cover.png?key=a&size=b');
    expect(imgs[4].src).toBe('data:image/png;base64,cG5n');
  });

  it('removes local video stream credentials from standalone snapshots without changing playback', async () => {
    const { dom, preview } = createLivePreview();
    await preview.openFile('/tmp/live.csv', '%1');
    const body = dom.window.document.querySelector('.fp-body');
    body.innerHTML = '<div class="fp-md-wrap">'
      + '<video src="/api/files/raw?path=%2Fprivate%2Fclip.mp4&amp;token=secret" aria-label="演示"></video>'
      + '<video src="https://cdn.test/clip.mp4" controls></video></div>';
    const snapshot = await preview._test.buildStandaloneDoc();
    expect(snapshot.html).not.toContain('token=secret');
    expect(snapshot.html).not.toContain('%2Fprivate');
    expect(snapshot.html).toContain('演示（请在文件预览中播放）');
    expect(snapshot.html).toContain('https://cdn.test/clip.mp4');
    expect(body.querySelector('video').getAttribute('src')).toContain('token=secret');
    vi.spyOn(dom.window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    preview.close();
  });

  it('keeps reading palettes and adapted dark SVG surfaces in standalone snapshots', async () => {
    const { dom, preview } = createLivePreview();
    dom.window.document.documentElement.style.setProperty('--accent-purple', '#c2acd0');
    await preview.openFile('/tmp/live.csv', '%1');
    const overlay = dom.window.document.querySelector('.fp-overlay');
    overlay.style.setProperty('--fp-panel', '#24332a');
    const body = overlay.querySelector('.fp-body');
    body.innerHTML = '<div class="fp-md-wrap"><pre><code><span class="hljs-keyword">const</span> value</code></pre><div class="mermaid">'
      + '<svg viewBox="0 0 300 200"><g class="cluster"><rect fill="#ffffff"/><g class="cluster-label"><text style="fill:#eeeeee">Title</text></g></g></svg>'
      + '</div></div>';
    preview._test.prepareMermaid(body.querySelector('.mermaid'));
    const glassStyle = dom.window.document.createElement('style');
    glassStyle.textContent = '[data-fp-surface="group"]{fill-opacity:.12}';
    dom.window.document.head.appendChild(glassStyle);
    const snapshot = await preview._test.buildStandaloneDoc();
    expect(snapshot.html).toContain('--fp-panel:#24332a;');
    expect(snapshot.html).toContain('--accent-purple:#c2acd0;');
    expect(snapshot.html).toContain('pre :is(.hljs-keyword');
    const exportedShape = new JSDOM(snapshot.html).window.document.querySelector('.cluster rect');
    expect(exportedShape.style.fill).toBe('rgb(26, 27, 38)');
    expect(exportedShape.style.getPropertyPriority('fill')).toBe('important');
    expect(exportedShape.style.fillOpacity).toBe('0.12');
    expect(body.querySelector('.cluster rect').style.fillOpacity).toBe('');
    preview.close();
  });
});

describe('FilePreview share link origin', () => {
  it('prefers the LAN host over the loopback origin', () => {
    const { dom, preview } = createPreview();
    preview._test.setLanHost(null);
    expect(preview._test.shareOrigin()).toBe(dom.window.location.origin);

    preview._test.setLanHost('192.168.1.50');
    const origin = preview._test.shareOrigin();
    expect(origin).toContain('192.168.1.50');
    expect(origin).not.toContain('127.0.0.1');
    preview._test.setLanHost(null);
  });
});

describe('Markdown image HTML tags', () => {
  function parse(markup, silent = false) {
    const { dom, preview } = createPreview();
    const rules = {};
    preview._test.installMarkdownImages({ inline: { ruler: {
      before: (anchor, name, rule) => { rules[name] = rule; },
    } } });
    const tokens = [];
    const state = { src: markup, pos: 0, push: () => {
      const token = {}; tokens.push(token); return token;
    } };
    const matched = rules.fp_image_tag(state, silent);
    const wrap = dom.window.document.createElement('div');
    wrap.innerHTML = tokens.map((token) => token.content).join('');
    return { dom, preview, state, tokens, matched, wrap };
  }

  it('preserves local source, escaped text and explicit image dimensions', () => {
    const ctx = parse('<img src="assets/a.png" alt="A &amp; B > C" title="&quot;image&quot;" width="200" height=48> trailing');
    expect(ctx.matched).toBe(true);
    const image = ctx.wrap.querySelector('img');
    expect(image.getAttribute('src')).toBe('assets/a.png');
    expect(image.alt).toBe('A & B > C');
    expect(image.title).toBe('"image"');
    expect(image.width).toBe(200);
    expect(image.height).toBe(48);
    expect(ctx.state.src.slice(ctx.state.pos)).toBe(' trailing');
    ctx.preview._test.prepareMarkdownMedia(ctx.wrap, '/notes/docs/icons.md');
    expect(new URL(image.src).searchParams.get('path')).toBe('/notes/docs/assets/a.png');
    ctx.dom.window.close();
  });

  it('accepts single quotes and self-closing tags in silent link-label scans', () => {
    const markup = "<IMG src='https://cdn.test/a.png' width='48' />";
    const ctx = parse(markup, true);
    expect(ctx.matched).toBe(true);
    expect(ctx.state.pos).toBe(markup.length);
    expect(ctx.tokens).toHaveLength(0);
    ctx.dom.window.close();
  });

  it('rebuilds only supported attributes and leaves other HTML unrecognized', () => {
    const ctx = parse('<img src="a.png" onerror="alert(1)" onload="bad()" style="position:fixed" srcset="bad 2x" class="bad" width="48">');
    expect(Array.from(ctx.wrap.querySelector('img').attributes, (attr) => attr.name)).toEqual(['src', 'width']);
    ctx.dom.window.close();
    for (const markup of ['<script>alert(1)</script>', '<iframe src="https://test/"></iframe>', '<image src="a.png">', '<img src="unclosed>']) {
      const blocked = parse(markup);
      expect(blocked.matched).toBe(false);
      expect(blocked.tokens).toHaveLength(0);
      blocked.dom.window.close();
    }
  });

  it('rejects unsafe or obfuscated source protocols', () => {
    for (const src of ['javascript:alert(1)', 'jav&#x61;script&#x3a;alert(1)', 'java&#x09;script:alert(1)', 'data:image/svg+xml,evil', 'file:///tmp/a.png', 'blob:https://test/id', 'vbscript:bad', '']) {
      const ctx = parse('<img src="' + src + '" width="48">');
      expect(ctx.matched, src).toBe(false);
      expect(ctx.tokens).toHaveLength(0);
      ctx.dom.window.close();
    }
  });

  it('supports px/percentage dimensions plus align/valign/loading and ignores invalid sizes', () => {
    const pct = parse('<img src="a.png" width="100%" height="50%" align="left" valign="middle" loading="lazy">');
    expect(pct.matched).toBe(true);
    const pctImg = pct.wrap.querySelector('img');
    expect(pctImg.hasAttribute('width')).toBe(false);
    expect(pctImg.style.width).toBe('100%');
    expect(pctImg.style.height).toBe('50%');
    expect(pctImg.getAttribute('align')).toBe('left');
    expect(pctImg.getAttribute('valign')).toBe('middle');
    expect(pctImg.getAttribute('loading')).toBe('lazy');
    pct.dom.window.close();

    const px = parse('<img src="a.png" width="48px" height="24PX" align="evil" valign="evil" loading="evil">');
    expect(px.matched).toBe(true);
    const pxImg = px.wrap.querySelector('img');
    expect(pxImg.getAttribute('width')).toBe('48');
    expect(pxImg.getAttribute('height')).toBe('24');
    expect(pxImg.hasAttribute('align')).toBe(false);
    expect(pxImg.hasAttribute('valign')).toBe(false);
    expect(pxImg.hasAttribute('loading')).toBe(false);
    px.dom.window.close();

    for (const width of ['0', '-1', '4097', '99999999999999999', '0%', '101%', '48em', '1.5', '48;position:fixed']) {
      const ctx = parse('<img src="a.png" width="' + width + '" height="48">');
      expect(ctx.matched).toBe(true);
      expect(ctx.wrap.querySelector('img').hasAttribute('width')).toBe(false);
      expect(ctx.wrap.querySelector('img').style.width).toBe('');
      expect(ctx.wrap.querySelector('img').height).toBe(48);
      ctx.dom.window.close();
    }
  });
});

describe('Markdown <br> line break tags', () => {
  function parseBreak(markup, silent = false) {
    const { dom, preview } = createPreview();
    const rules = {};
    preview._test.installMarkdownLineBreaks({ inline: { ruler: {
      before: (anchor, name, rule) => { rules[name] = rule; },
    } } });
    const tokens = [];
    const state = {
      src: markup,
      pos: 0,
      posMax: markup.length,
      push: (type, tag, nesting) => {
        const token = { type, tag, nesting };
        tokens.push(token);
        return token;
      },
    };
    const matched = rules.fp_br_tag(state, silent);
    return { dom, state, tokens, matched };
  }

  it('matches bare <br> variants and emits a native hardbreak token', () => {
    for (const tag of ['<br>', '<BR>', '<br/>', '<br />', '<br\t/>']) {
      const ctx = parseBreak(tag + ' next');
      expect(ctx.matched, tag).toBe(true);
      expect(ctx.tokens).toEqual([{ type: 'hardbreak', tag: 'br', nesting: 0 }]);
      expect(ctx.state.src.slice(ctx.state.pos)).toBe(' next');
      ctx.dom.window.close();
    }
  });

  it('advances pos without emitting tokens in silent mode', () => {
    const ctx = parseBreak('<br /> trailing', true);
    expect(ctx.matched).toBe(true);
    expect(ctx.tokens).toHaveLength(0);
    expect(ctx.state.src.slice(ctx.state.pos)).toBe(' trailing');
    ctx.dom.window.close();
  });

  it('rejects <br> tags with attributes and unrelated tags', () => {
    for (const bad of ['<br onclick="alert(1)">', '<br class="x">', '<brand>', '<br/extra>']) {
      const ctx = parseBreak(bad);
      expect(ctx.matched, bad).toBe(false);
      expect(ctx.tokens).toHaveLength(0);
      expect(ctx.state.pos).toBe(0);
      ctx.dom.window.close();
    }
  });
});

describe('dock hot cache, scroll persistence, and weighted eviction', () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('restores a parked window instantly with zero fetches, no fp-restoring blank, and preserved scrollTop', async () => {
    const { dom, preview, fetch } = createPreview({ context: ['local', '@0'] });
    await preview.openFile('/tmp/doc-a', '%1');
    await flush();
    expect(preview._test.dockCurrent()).toBe(true);
    const originalBody = dom.window.document.querySelector('.fp-dock .fp-body');
    originalBody.scrollTop = 320;
    preview._test.persistDockState();

    await preview.switchDockContext('local', '@1', INSTANCE);
    expect(preview._test.dockCacheKeys()).toContain('local\u0000' + INSTANCE + '\u0000@0');

    fetch.mockClear();
    const restored = await preview.switchDockContext('local', '@0', INSTANCE);
    expect(restored).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    const dock = dom.window.document.querySelector('.fp-dock');
    expect(dock).not.toBeNull();
    expect(dock.classList.contains('fp-restoring')).toBe(false);
    expect(dom.window.document.querySelector('.fp-dock .fp-body')).toBe(originalBody);
    expect(originalBody.scrollTop).toBe(320);

    preview.closeDocked();
    dom.window.close();
  });

  it('persists non-zero scroll positions for cold restore and omits scroll when at top', async () => {
    const { dom, preview } = createPreview({ context: ['local', '@0'] });
    await preview.openFile('/tmp/top-only', '%1');
    await flush();
    expect(preview._test.dockCurrent()).toBe(true);
    const key = preview._test.dockStateKey('local', '@0', INSTANCE);
    const atTop = JSON.parse(dom.window.localStorage.getItem(key));
    expect(atTop.tabs[0].scroll).toBeUndefined();

    const body = dom.window.document.querySelector('.fp-dock .fp-body');
    body.scrollTop = 240;
    await preview.switchDockContext('local', '@1', INSTANCE);
    const withScroll = JSON.parse(dom.window.localStorage.getItem(key));
    expect(withScroll.tabs[0].scroll).toEqual([{ s: null, t: 240, l: 0 }]);

    // Cold restore in a fresh page restores the persisted scrollTop.
    const cold = createPreview({
      context: null,
      storage: { [key]: dom.window.localStorage.getItem(key) },
    });
    expect(await cold.preview.switchDockContext('local', '@0', INSTANCE)).toBe(true);
    expect(cold.dom.window.document.querySelector('.fp-dock .fp-body').scrollTop).toBe(240);

    preview.closeDocked();
    dom.window.close();
    cold.preview.closeDocked();
    cold.dom.window.close();
  });

  it('enforces LRU window/weight budget, TTL eviction, and clears cache on forgetWindow/reconcileWorkspace', async () => {
    vi.useFakeTimers();
    try {
      const { dom, preview } = createPreview({ context: ['local', '@0'] });
      for (let i = 0; i < 9; i++) {
        await preview.switchDockContext('local', '@' + i, INSTANCE);
        await preview.openFile('/tmp/file-' + i, '%1');
        expect(preview._test.dockCurrent()).toBe(true);
      }
      // Switching to @9 parks @8; desktop maxWindows = 8 so @0 must be evicted.
      await preview.switchDockContext('local', '@9', INSTANCE);
      const keys = preview._test.dockCacheKeys();
      expect(keys).toHaveLength(8);
      expect(keys).not.toContain('local\u0000' + INSTANCE + '\u0000@0');
      expect(keys).toContain('local\u0000' + INSTANCE + '\u0000@8');

      // forgetWindow removes from cache immediately without reviving it.
      preview.forgetWindow('local', '@8', INSTANCE);
      expect(preview._test.dockCacheKeys()).not.toContain('local\u0000' + INSTANCE + '\u0000@8');

      // reconcileWorkspace evicts dead windows from cache.
      preview.reconcileWorkspace('local', {
        provider: 'tmux',
        instanceId: INSTANCE,
        complete: true,
        sessions: [{ id: '$0', windows: [{ id: '@7', panes: [{ id: '%1' }] }, { id: '@9', panes: [{ id: '%1' }] }] }],
      });
      expect(preview._test.dockCacheKeys()).toEqual(['local\u0000' + INSTANCE + '\u0000@7']);

      // TTL expires remaining parked windows after 5 minutes.
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 10);
      expect(preview._test.dockCacheKeys()).toEqual([]);

      preview.closeDocked();
      dom.window.close();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Wave 4B UI/UX cohesion fixes', () => {
  it('formats structured or missing errors cleanly without undefined or [object Object]', async () => {
    const live = createLivePreview();
    const toast = vi.fn();
    live.dom.window.AppShell = { toast };
    live.setInfoError(undefined, 500);
    await live.preview.openFile('/tmp/missing-err.csv', '%1');
    expect(toast).toHaveBeenLastCalledWith('预览打开失败：请稍后重试');
    expect(live.dom.window.document.querySelector('.fp-error').textContent).toBe('请稍后重试');

    live.setInfoError({ message: '磁盘暂时不可读' }, 503);
    await live.preview.openFile('/tmp/obj-err.csv', '%1');
    expect(toast).toHaveBeenLastCalledWith('预览打开失败：磁盘暂时不可读');
    expect(live.dom.window.document.querySelector('.fp-error').textContent).toBe('磁盘暂时不可读');
    live.preview.close();
    live.dom.window.close();
  });

  it('resolves named preview action icons via Blocks.ui.iconPaths instead of raw text', async () => {
    const { dom, preview } = createLivePreview();
    dom.window.Blocks = {
      rendererFor: () => null,
      previewActions: () => [{
        label: '自定义动作',
        icon: 'edit',
        run: vi.fn(),
      }],
      ui: {
        iconPaths: (name) => (name === 'edit' ? '<path d="M4 20h16"/>' : ''),
      },
    };
    await preview.openFile('/tmp/live.csv', '%1');
    openMore(dom);
    const item = dom.window.document.querySelector('.fp-menu [aria-label="自定义动作"]');
    expect(item).not.toBeNull();
    const svg = item.querySelector('.fp-menu-icon svg');
    expect(svg).not.toBeNull();
    expect(svg.innerHTML).toContain('<path d="M4 20h16"');
    expect(svg.textContent).toBe('');
    preview.close();
    dom.window.close();
  });

  it('closes file dock tabs on middle-click, guards dragleave flicker, and resets dock width on resizer dblclick', async () => {
    const { dom, preview } = createPreview();
    const doc = dom.window.document;
    await preview.openFile('/tmp/one.md', '%1'); dockCurrent(dom);
    await preview.openFile('/tmp/two.md', '%1'); dockCurrent(dom);
    const dock = doc.querySelector('.fp-dock');

    // Resizer double-click resets width to preferred default (360px)
    const grip = dock.querySelector('.fp-side-resizer');
    grip.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    expect(parseInt(dock.style.width, 10)).toBeGreaterThan(360);
    grip.dispatchEvent(new dom.window.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    expect(dock.style.width).toBe('360px');

    // Dragleave into a child element inside the tab item does not clear drop marks
    const items = dock.querySelectorAll('.fp-dock-tab-item');
    items[0].classList.add('fp-drop-before');
    items[0].dispatchEvent(new dom.window.MouseEvent('dragleave', {
      bubbles: true,
      relatedTarget: items[0].querySelector('.fp-dock-tab-label'),
    }));
    expect(items[0].classList.contains('fp-drop-before')).toBe(true);
    items[0].dispatchEvent(new dom.window.MouseEvent('dragleave', {
      bubbles: true,
      relatedTarget: items[1],
    }));
    expect(items[0].classList.contains('fp-drop-before')).toBe(false);

    // Middle-click closes file tab
    const firstTab = dock.querySelectorAll('.fp-dock-tab')[0];
    firstTab.dispatchEvent(new dom.window.MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }));
    expect(dock.querySelectorAll('.fp-dock-tab-item')).toHaveLength(1);
    expect(dock.querySelector('.fp-dock-tab').textContent).toBe('two.md');

    preview.closeDocked();
    dom.window.close();
  });

  it('wires keyboard and ARIA on column filters and archive directories', async () => {
    const live = createLivePreview();
    const doc = live.dom.window.document;
    await live.preview.openFile('/tmp/live.csv', '%1');
    const filterBtn = doc.querySelector('.fp-colfilter-btn');
    expect(filterBtn.getAttribute('role')).toBe('button');
    expect(filterBtn.tabIndex).toBe(0);
    expect(filterBtn.getAttribute('aria-expanded')).toBe('false');

    filterBtn.focus();
    filterBtn.dispatchEvent(new live.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(filterBtn.getAttribute('aria-expanded')).toBe('true');
    const pop = doc.querySelector('.fp-colfilter-pop');
    expect(pop).not.toBeNull();
    expect(pop.getAttribute('role')).toBe('dialog');
    doc.dispatchEvent(new live.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(doc.querySelector('.fp-colfilter-pop')).toBeNull();
    expect(filterBtn.getAttribute('aria-expanded')).toBe('false');
    expect(doc.activeElement).toBe(filterBtn);
    live.preview.close();

    // Archive tree keyboard toggle
    const tree = live.preview._test.buildArchiveTree([{ name: 'dir/a.txt', size: 10, isDir: false }]);
    const host = doc.createElement('div');
    live.preview._test.renderArchiveTree(tree, host, 0);
    const dirRow = host.querySelector('.fp-arch-dir');
    expect(dirRow.tabIndex).toBe(0);
    expect(dirRow.getAttribute('role')).toBe('button');
    expect(dirRow.getAttribute('aria-expanded')).toBe('true');
    dirRow.dispatchEvent(new live.dom.window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    expect(dirRow.getAttribute('aria-expanded')).toBe('false');
    expect(dirRow.nextElementSibling.hidden).toBe(true);
    live.dom.window.close();
  });
});

describe('Wave 7F-5 directory diff, popover & highlight timer cleanup', () => {
  it('skips rebuilding an unchanged directory list and restores focus when entries change', async () => {
    const live = createDirectoryPreview();
    const doc = live.dom.window.document;
    await live.preview.openFile('/root', '%1');

    const initialList = doc.querySelector('.fp-dir-list');
    initialList.scrollTop = 140;
    const noteRow = doc.querySelector('.fp-dir-row[data-fp-dir-path="/root/note.txt"]');
    expect(noteRow).not.toBeNull();
    noteRow.focus();
    expect(doc.activeElement).toBe(noteRow);

    // Unchanged directory tick must NOT replace .fp-dir-list or wipe focus/scrollTop.
    expect(await live.preview._test.refreshCurrent(false)).toBe(false);
    expect(doc.querySelector('.fp-dir-list')).toBe(initialList);
    expect(initialList.scrollTop).toBe(140);
    expect(doc.activeElement).toBe(noteRow);

    // When an entry changes, rebuild .fp-dir-list and restore keyboard focus to matching path.
    live.setNoteSize(256);
    expect(await live.preview._test.refreshCurrent(false)).toBe(true);
    const updatedList = doc.querySelector('.fp-dir-list');
    expect(updatedList).not.toBe(initialList);
    const updatedNoteRow = doc.querySelector('.fp-dir-row[data-fp-dir-path="/root/note.txt"]');
    expect(updatedNoteRow).not.toBeNull();
    expect(updatedNoteRow.textContent).toContain('256 B');
    expect(doc.activeElement).toBe(updatedNoteRow);

    live.preview.close();
    live.dom.window.close();
  });

  it('cleans up CSV column filter popover, timer, and document listeners on close, refresh, and dock tab switch', async () => {
    const live = createLivePreview({ visible: true });
    const doc = live.dom.window.document;
    let mousedownCapture = 0;
    let keydownCapture = 0;
    const origAdd = doc.addEventListener.bind(doc);
    const origRemove = doc.removeEventListener.bind(doc);
    doc.addEventListener = function (type, fn, capture) {
      if (capture === true && type === 'mousedown') mousedownCapture++;
      if (capture === true && type === 'keydown') keydownCapture++;
      return origAdd(type, fn, capture);
    };
    doc.removeEventListener = function (type, fn, capture) {
      if (capture === true && type === 'mousedown') mousedownCapture--;
      if (capture === true && type === 'keydown') keydownCapture--;
      return origRemove(type, fn, capture);
    };

    try {
      // 1. Close modal BEFORE the 0ms mousedown-bind timer fires.
      await live.preview.openFile('/tmp/live.csv', '%1');
      doc.querySelector('.fp-colfilter-btn').click();
      expect(doc.querySelector('.fp-colfilter-pop')).not.toBeNull();
      expect(keydownCapture).toBe(1);
      expect(mousedownCapture).toBe(0);

      live.preview.close();
      expect(doc.querySelector('.fp-colfilter-pop')).toBeNull();
      expect(keydownCapture).toBe(0);
      // Fire any remaining 0ms timers — the cancelled timer must NOT attach mousedown.
      for (const [id, rec] of [...live.timers.entries()]) {
        if (rec.delay === 0) { live.timers.delete(id); rec.fn(); }
      }
      expect(mousedownCapture).toBe(0);

      // 2. Open popover, allow mousedown listener to bind, then trigger auto-refresh.
      await live.preview.openFile('/tmp/live.csv', '%1');
      doc.querySelector('.fp-colfilter-btn').click();
      for (const [id, rec] of [...live.timers.entries()]) {
        if (rec.delay === 0) { live.timers.delete(id); rec.fn(); }
      }
      expect(doc.querySelector('.fp-colfilter-pop')).not.toBeNull();
      expect(mousedownCapture).toBe(1);
      expect(keydownCapture).toBe(1);

      live.setFile('name,value\nafter,2', 2000);
      expect(await live.preview._test.refreshCurrent(false)).toBe(false);
      expect(doc.querySelector('.fp-colfilter-pop')).not.toBeNull();
      expect(mousedownCapture).toBe(1);
      expect(keydownCapture).toBe(1);

      expect(await live.preview._test.refreshCurrent(true)).toBe(true);
      expect(doc.querySelector('.fp-colfilter-pop')).toBeNull();
      expect(mousedownCapture).toBe(0);
      expect(keydownCapture).toBe(0);

      // 3. Dock tab switch closes open column filter popover cleanly.
      dockCurrent(live.dom);
      doc.querySelector('.fp-colfilter-btn').click();
      for (const [id, rec] of [...live.timers.entries()]) {
        if (rec.delay === 0) { live.timers.delete(id); rec.fn(); }
      }
      expect(doc.querySelector('.fp-colfilter-pop')).not.toBeNull();
      expect(mousedownCapture).toBe(1);

      live.preview.toggleDock();
      expect(doc.querySelector('.fp-colfilter-pop')).toBeNull();
      expect(mousedownCapture).toBe(0);
      expect(keydownCapture).toBe(0);

      live.preview.closeDocked();
    } finally {
      doc.addEventListener = origAdd;
      doc.removeEventListener = origRemove;
      live.dom.window.close();
    }
  });

  it('cancels pending tab-highlight timers when a tab is closed or dock is destroyed', async () => {
    const live = createLivePreview({ visible: true });
    const countHighlightTimers = () => [...live.timers.values()].filter((t) => t.delay === 7100).length;

    await live.preview.openDocked('/tmp/live.csv', '%1', { automatic: true });
    expect(countHighlightTimers()).toBe(1);

    // Re-highlighting the same tab replaces rather than stacks timers.
    await live.preview.openDocked('/tmp/live.csv', '%1', { automatic: true });
    expect(countHighlightTimers()).toBe(1);

    // Closing the tab cancels the pending 7100ms highlight timer.
    live.dom.window.document.querySelector('.fp-dock-tab-close').click();
    expect(countHighlightTimers()).toBe(0);

    // Destroying the dock also cancels pending highlight timers.
    await live.preview.openDocked('/tmp/live.csv', '%1', { automatic: true });
    expect(countHighlightTimers()).toBe(1);
    live.preview.closeDocked();
    expect(countHighlightTimers()).toBe(0);

    live.dom.window.close();
  });
});

describe('Wave M4-C Mermaid lightbox a11y, directory keyboard nav, share revoke guard & resizer perf', () => {
  it('traps Tab/Shift+Tab inside Mermaid lightbox, handles +/-/0/Escape with stopPropagation, pins close outside tools, and restores opener focus', () => {
    const { dom, preview } = createPreview();
    const doc = dom.window.document;
    const embed = doc.createElement('div');
    embed.className = 'mermaid';
    embed.innerHTML = '<svg viewBox="0 0 1200 600" width="100%"></svg>';
    doc.body.appendChild(embed);
    expect(preview._test.prepareMermaid(embed)).toBe(true);
    preview._test.installMermaidInteractions(embed);

    const openBtn = embed.querySelector('.fp-mermaid-open');
    openBtn.focus();
    openBtn.click();

    const dialog = doc.querySelector('.fp-mermaid-dialog');
    expect(dialog).not.toBeNull();
    expect(doc.body.classList.contains('fp-mermaid-dialog-open')).toBe(true);
    expect(doc.body.classList.contains('fp-mermaid-open')).toBe(false);

    // Close button is pinned directly in header outside scrollable tools strip
    const header = dialog.querySelector('.fp-mermaid-dialog-header');
    const tools = dialog.querySelector('.fp-mermaid-dialog-tools');
    const closeBtn = dialog.querySelector('.fp-mermaid-close');
    expect(closeBtn.parentElement).toBe(header);
    expect(tools.contains(closeBtn)).toBe(false);
    expect(doc.activeElement).toBe(closeBtn);

    // Tab wraps from last focusable (viewport) to first focusable (zoom-out button), and Shift+Tab wraps back
    const viewport = dialog.querySelector('.fp-mermaid-dialog-viewport');
    const zoomOut = dialog.querySelector('.fp-mermaid-zoom-out');
    viewport.focus();
    const tabFwd = new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    doc.dispatchEvent(tabFwd);
    expect(tabFwd.defaultPrevented).toBe(true);
    expect(doc.activeElement).toBe(zoomOut);

    const tabBack = new dom.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    doc.dispatchEvent(tabBack);
    expect(tabBack.defaultPrevented).toBe(true);
    expect(doc.activeElement).toBe(viewport);

    // Keyboard +, -, 0 zoom/reset and stop propagation before reaching bubble listeners
    const leaked = [];
    const onLeak = (e) => leaked.push(e.key);
    doc.body.addEventListener('keydown', onLeak);

    const pct = dialog.querySelector('.fp-mermaid-percent');
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: '0', bubbles: true, cancelable: true }));
    expect(pct.textContent).toBe('100%');
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: '+', bubbles: true, cancelable: true }));
    expect(pct.textContent).toBe('120%');
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: '-', bubbles: true, cancelable: true }));
    expect(pct.textContent).toBe('100%');

    // Escape closes dialog, clears body.fp-mermaid-dialog-open, does not leak, and restores focus to opener
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    doc.body.removeEventListener('keydown', onLeak);
    expect(leaked).toEqual([]);
    expect(doc.querySelector('.fp-mermaid-dialog')).toBeNull();
    expect(doc.body.classList.contains('fp-mermaid-dialog-open')).toBe(false);
    expect(doc.activeElement).toBe(openBtn);

    // Clicking close button closes dialog, clears body.fp-mermaid-dialog-open, and restores focus
    openBtn.focus();
    openBtn.click();
    const reopenedByClose = doc.querySelector('.fp-mermaid-dialog');
    expect(reopenedByClose).not.toBeNull();
    expect(doc.body.classList.contains('fp-mermaid-dialog-open')).toBe(true);
    expect(doc.body.classList.contains('fp-mermaid-open')).toBe(false);
    reopenedByClose.querySelector('.fp-mermaid-close').click();
    expect(doc.querySelector('.fp-mermaid-dialog')).toBeNull();
    expect(doc.body.classList.contains('fp-mermaid-dialog-open')).toBe(false);
    expect(doc.activeElement).toBe(openBtn);

    // Clicking overlay backdrop closes dialog, clears body.fp-mermaid-dialog-open, and restores focus
    openBtn.focus();
    openBtn.click();
    const reopenedByBackdrop = doc.querySelector('.fp-mermaid-dialog');
    expect(reopenedByBackdrop).not.toBeNull();
    reopenedByBackdrop.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    expect(doc.querySelector('.fp-mermaid-dialog')).toBeNull();
    expect(doc.body.classList.contains('fp-mermaid-dialog-open')).toBe(false);
    expect(doc.activeElement).toBe(openBtn);
    dom.window.close();
  });

  it('renders directory breadcrumbs as semantic <nav aria-current="page">, SVG up icon, and supports Arrow/Enter/Backspace keyboard navigation', async () => {
    const live = createDirectoryPreview();
    const doc = live.dom.window.document;
    await live.preview.openFile('/root', '%1');

    const nav = doc.querySelector('nav.fp-dir-crumb');
    expect(nav).not.toBeNull();
    expect(nav.getAttribute('aria-label')).toBe('目录路径');
    const currentCrumb = nav.querySelector('[aria-current="page"]');
    expect(currentCrumb).not.toBeNull();
    expect(currentCrumb.textContent).toBe('root');

    // Up-parent row uses inline SVG arrow instead of raw Unicode ↰
    const upRow = doc.querySelector('.fp-dir-parent');
    expect(upRow).not.toBeNull();
    expect(upRow.querySelector('.fp-dir-icon svg')).not.toBeNull();
    expect(upRow.textContent).not.toContain('↰');

    // ArrowDown / ArrowUp move focus across directory rows; Enter enters child directory
    const rows = [...doc.querySelectorAll('.fp-dir-row')];
    expect(rows).toHaveLength(3); // .., child, note.txt
    rows[0].focus();
    rows[0].dispatchEvent(new live.dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(doc.activeElement).toBe(rows[1]); // /root/child
    rows[1].dispatchEvent(new live.dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(doc.activeElement).toBe(rows[2]); // /root/note.txt
    rows[2].dispatchEvent(new live.dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    expect(doc.activeElement).toBe(rows[1]); // /root/child

    // Enter activates focused child directory
    rows[1].dispatchEvent(new live.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 15));
    expect(doc.querySelector('nav.fp-dir-crumb [aria-current="page"]').textContent).toBe('child');

    // Backspace navigates back up to parent directory /root
    const wrap = doc.querySelector('.fp-dir-wrap');
    wrap.dispatchEvent(new live.dom.window.KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 15));
    expect(doc.querySelector('nav.fp-dir-crumb [aria-current="page"]').textContent).toBe('root');

    live.preview.close();
    live.dom.window.close();
  });

  it('guards Share dialog Revoke button against double clicks and shows toast on failure, with modal-level z-index', async () => {
    const dom = new JSDOM(
      '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div></body>',
      { url: 'https://panel.test/' }
    );
    const doc = dom.window.document;
    const toasts = [];
    dom.window.showToast = (msg, type) => toasts.push({ msg, type });
    let rejectDelete;
    let deleteCalls = 0;
    const fetch = vi.fn((url, init = {}) => {
      const parsed = new URL(String(url), 'https://panel.test/');
      if (parsed.pathname === '/api/files/info') {
        return Promise.resolve({ status: 200, json: () => Promise.resolve({ success: true, data: { absPath: '/tmp/a.txt', isText: true, size: 4, mtimeMs: 1 } }) });
      }
      if (parsed.pathname === '/api/files/content') {
        return Promise.resolve({ status: 200, json: () => Promise.resolve({ success: true, data: { content: 'hi', language: null } }) });
      }
      if (parsed.pathname === '/api/share' && (!init.method || init.method === 'GET')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ success: true, data: { shares: [{ id: 's1', filename: 'a.txt', expiresAt: Date.now() + 3600000 }] } }),
        });
      }
      if (parsed.pathname === '/api/share/s1' && init.method === 'DELETE') {
        deleteCalls++;
        return new Promise((_resolve, reject) => { rejectDelete = reject; });
      }
      if (parsed.pathname === '/api/share/lan-host') {
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ success: true, data: {} }) });
      }
      return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({ success: false, error: 'not found' }) });
    });
    new Function('window', 'document', 'fetch', source)(dom.window, doc, fetch);
    await dom.window.FilePreview.openFile('/tmp/a.txt', '%1');

    // Open share dialog via "更多" menu item
    const moreBtn = doc.querySelector('.fp-btn-more');
    moreBtn.click();
    const shareItem = [...doc.querySelectorAll('.fp-menu-item')].find((el) => el.textContent.includes('分享'));
    expect(shareItem).not.toBeNull();
    shareItem.click();
    await new Promise((r) => setTimeout(r, 15));

    const revokeBtn = doc.querySelector('.fp-share-overlay [data-act="revoke"]');
    expect(revokeBtn).not.toBeNull();
    revokeBtn.click();
    revokeBtn.click(); // duplicate click while busy must be ignored
    expect(deleteCalls).toBe(1);
    expect(revokeBtn.disabled).toBe(true);

    rejectDelete(new Error('network down'));
    await new Promise((r) => setTimeout(r, 15));
    expect(revokeBtn.disabled).toBe(false);
    expect(revokeBtn.textContent).toBe('回收');
    expect(toasts.some((t) => t.msg.includes('回收失败'))).toBe(true);

    // CSS contract: .fp-share-overlay sits at modal layer above mobile sheets
    const filesCss = fs.readFileSync('plugins/files/client/css/files.css', 'utf8');
    expect(filesCss).toContain('.fp-share-overlay { z-index: var(--z-modal, 13000); }');

    dom.window.FilePreview.close();
    dom.window.close();
  });

  it('coalesces dock resizer pointermove via rAF with cached container bounds and preserves light-theme HLJS & SVG lightbox CSS contracts', async () => {
    const { dom, preview } = createPreview();
    const doc = dom.window.document;
    Object.defineProperty(dom.window, 'innerWidth', { value: 1440, writable: true, configurable: true });
    const main = doc.querySelector('.ms-app.mode-terminal .ms-main');
    let mainMeasures = 0;
    main.getBoundingClientRect = () => { mainMeasures++; return { width: 1000 }; };
    await preview.openFile('/tmp/one.md', '%1');
    dockCurrent(dom);
    const dock = doc.querySelector('.fp-dock');
    const grip = dock.querySelector('.fp-side-resizer');
    dock.getBoundingClientRect = () => ({ width: parseFloat(dock.style.width) });

    const rafQueue = [];
    dom.window.requestAnimationFrame = (cb) => { rafQueue.push(cb); return rafQueue.length; };
    dom.window.cancelAnimationFrame = () => {};

    mainMeasures = 0;
    grip.dispatchEvent(new dom.window.MouseEvent('pointerdown', { clientX: 600, bubbles: true }));
    expect(mainMeasures).toBe(1); // cached once on pointerdown

    // Rapid pointermove bursts coalesce into a single rAF with ZERO additional container layout reads
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointermove', { clientX: 550, bubbles: true }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointermove', { clientX: 500, bubbles: true }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointermove', { clientX: 460, bubbles: true }));
    expect(rafQueue).toHaveLength(1);
    expect(mainMeasures).toBe(1);
    rafQueue.shift()();
    expect(dock.style.width).toBe('500px');
    expect(mainMeasures).toBe(1);

    dom.window.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true }));
    expect(dock.style.width).toBe('500px');
    // At most one final bounds check on pointerup persist (zero during all pointermove frames)
    expect(mainMeasures).toBeLessThanOrEqual(2);

    // Light-theme HLJS tokens & SVG lightbox glass contracts
    const wsCss = fs.readFileSync('plugins/files/client/css/file-preview-workspace.css', 'utf8');
    expect(wsCss).not.toContain('body:has(> .fp-mermaid-dialog)');
    expect(wsCss).not.toContain('body.fp-mermaid-open');
    expect(wsCss).toContain('html[data-native-transparency] body.fp-mermaid-dialog-open > :not(.fp-mermaid-dialog):not(.fp-svg-dialog)');
    expect(wsCss).toContain('html[data-native-transparency] .fp-svg-dialog-panel');
    for (const cssPath of [
      'plugins/files/client/css/files.css',
      'plugins/files/client/css/mobile-files.css',
      'plugins/ui/client/css/style.css',
    ]) {
      expect(fs.readFileSync(cssPath, 'utf8')).not.toContain('fp-mermaid-dialog-open');
    }
    for (const tok of ['.hljs-property', '.hljs-punctuation', '.hljs-tag', '.hljs-char', '.hljs-emphasis', '.hljs-strong', '.hljs-operator', '.hljs-attr', '.hljs-attribute', '.hljs-built_in', '.hljs-variable', '.hljs-symbol']) {
      expect(wsCss).toContain(tok);
    }

    preview.closeDocked();
    dom.window.close();
  });

  it('registers mobile non-side modal with AnymuxBackStack and returns to parent directory before closing on back', async () => {
    const { dom, preview } = createDirectoryPreview();
    Object.defineProperty(dom.window, 'innerWidth', { value: 390, configurable: true });
    const stack = [];
    const backPush = vi.fn((entry) => {
      const idx = stack.findIndex((e) => e.id === entry.id);
      if (idx >= 0) stack.splice(idx, 1);
      stack.push(entry);
    });
    const backRemove = vi.fn((id) => {
      const idx = stack.findIndex((e) => e.id === id);
      if (idx >= 0) stack.splice(idx, 1);
    });
    dom.window.AnymuxBackStack = { push: backPush, remove: backRemove };

    // Open root directory in modal -> pushes fp-mobile-modal
    await preview.openFile('/root', '%1');
    await flush();
    expect(dom.window.document.querySelector('.fp-overlay:not(.fp-side)')).not.toBeNull();
    expect(backPush).toHaveBeenCalledWith(expect.objectContaining({ id: 'fp-mobile-modal', level: 1 }));

    // Open child file from directory (sets _dirContext = '/root')
    const noteRow = [...dom.window.document.querySelectorAll('.fp-dir-row')]
      .find((row) => row.textContent.includes('note.txt'));
    expect(noteRow).not.toBeNull();
    noteRow.click();
    await flush();
    expect(dom.window.document.querySelector('.fp-title').textContent).toContain('note.txt');

    // First system Back returns to parent directory '/root' and keeps modal open
    let topEntry = stack.find((e) => e.id === 'fp-mobile-modal');
    expect(topEntry).toBeTruthy();
    topEntry.onBack({ source: 'popstate', id: 'fp-mobile-modal' });
    await flush();
    expect(dom.window.document.querySelector('.fp-overlay:not(.fp-side)')).not.toBeNull();
    expect(dom.window.document.querySelector('.fp-dir-list')).not.toBeNull();

    // Second system Back closes the modal with fromPopstate: true
    backRemove.mockClear();
    topEntry = stack.find((e) => e.id === 'fp-mobile-modal');
    expect(topEntry).toBeTruthy();
    topEntry.onBack({ source: 'popstate', id: 'fp-mobile-modal' });
    expect(dom.window.document.querySelector('.fp-overlay:not(.fp-side)')).toBeNull();
    expect(backRemove).toHaveBeenCalledWith('fp-mobile-modal', { fromPopstate: true });

    // UI close removes fp-mobile-modal with fromPopstate: false
    backRemove.mockClear();
    await preview.openFile('/root/note.txt', '%1');
    await flush();
    preview.close();
    expect(backRemove).toHaveBeenCalledWith('fp-mobile-modal', { fromPopstate: false });
    dom.window.close();
  });
});

describe('mobile file-preview audit fixes (A-GIT-6, A-GIT-8, A-GIT-9, A-GIT-11, A-GIT-12)', () => {
  it('guards dirty plain-text .blk-editor on mobile back (A-GIT-6)', async () => {
    const dom = new JSDOM('<!doctype html><body><div class="ms-app mode-terminal"></div></body>', {
      url: 'https://panel.test/',
      runScripts: 'outside-only',
    });
    const win = dom.window;
    const doc = win.document;
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    win.Api = { activeServerId: () => 'local', nodeUrl: (_s, p) => p };
    win.fetch = vi.fn(async (url) => {
      const s = String(url);
      if (s.includes('/api/files/info')) {
        return { status: 200, json: async () => ({ success: true, data: { absPath: '/tmp/live.csv', isText: true, isMarkdown: false, size: 19, mtimeMs: 1000 } }) };
      }
      if (s.includes('/api/files/content')) {
        return { status: 200, json: async () => ({ success: true, data: { content: 'name,value\nbefore,1', language: null } }) };
      }
      throw new Error('Unexpected fetch: ' + s);
    });
    win.eval(fs.readFileSync('plugins/ui/client/js/blocks-kit.js', 'utf8'));
    win.eval(fs.readFileSync('plugins/files/client/js/file-blocks.js', 'utf8'));
    win.eval(source);

    const showConfirmSpy = vi.fn().mockResolvedValue(false);
    win.showConfirm = showConfirmSpy;
    const backStack = [];
    win.AnymuxBackStack = {
      push: vi.fn((e) => {
        const idx = backStack.findIndex((x) => x.id === e.id);
        if (idx >= 0) backStack.splice(idx, 1);
        backStack.push(e);
        return true;
      }),
      remove: vi.fn((id) => {
        const idx = backStack.findIndex((x) => x.id === id);
        if (idx >= 0) backStack.splice(idx, 1);
        return true;
      }),
    };

    await win.FilePreview.openFile('/tmp/live.csv', '%1');
    await flush();
    const body = doc.querySelector('.fp-overlay .fp-body');
    const actions = win.Blocks.previewActions({
      absPath: '/tmp/live.csv',
      filename: 'live.csv',
      isText: true,
      isMarkdown: false,
      rawContent: 'name,value\nbefore,1',
      size: 19,
      mtimeMs: 1000,
    }, { body, refresh: vi.fn() });
    actions.find((a) => a.label === '编辑').run();
    const ta = body.querySelector('.blk-editor-text');
    expect(ta).not.toBeNull();
    ta.value = 'dirty draft';
    ta.dispatchEvent(new win.Event('input', { bubbles: true }));
    expect(body.querySelector('.blk-editor').getAttribute('data-fp-dirty')).toBe('1');

    // Triggering mobile modal back invokes confirm dialog via __fpEditorCancel instead of silently discarding
    const entry = backStack.find((e) => e.id === 'fp-mobile-modal');
    expect(entry).toBeTruthy();
    entry.onBack({ source: 'popstate', id: 'fp-mobile-modal' });
    await flush();
    const dlgTitle = doc.querySelector('.blk-dialog-overlay .blk-dialog-title');
    expect(dlgTitle && dlgTitle.textContent).toBe('放弃未保存的修改？');
    expect(doc.querySelector('.fp-overlay .blk-editor')).not.toBeNull();
    const cancelConfirm = [...doc.querySelectorAll('.blk-dialog-overlay button')].find((b) => b.textContent.trim() === '取消');
    cancelConfirm.click();
    await flush();
    expect(doc.querySelector('.fp-overlay .blk-editor')).not.toBeNull();

    win.FilePreview.close({ force: true });
    win.close();
  });

  it('protects mobile dir tab and active dirty/sub-overlay drawer tabs across applyServerWindow (A-GIT-8)', async () => {
    const dom = new JSDOM(
      '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div></body>',
      { url: 'https://panel.test/' }
    );
    const win = dom.window;
    const doc = win.document;
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    const csvText = 'colA,colB\n1,2\n3,4';
    const customFetch = vi.fn((url) => {
      const parsed = new URL(String(url), 'https://panel.test/');
      const p = parsed.searchParams.get('path') || '';
      if (parsed.pathname === '/api/files/info') {
        if (p === '/root') {
          return Promise.resolve({ status: 200, json: async () => ({ success: true, data: { isDirectory: true, absPath: '/root', size: 64, mtimeMs: 1000 } }) });
        }
        return Promise.resolve({
          status: 200,
          json: async () => ({ success: true, data: { absPath: p, isText: true, isMarkdown: false, size: 12, mtimeMs: 5 } }),
        });
      }
      if (parsed.pathname === '/api/files/list') {
        return Promise.resolve({
          status: 200,
          json: async () => ({ success: true, data: { absPath: '/root', parent: '/', entries: [], truncated: false, totalCount: 0 } }),
        });
      }
      if (parsed.pathname === '/api/files/content') {
        return Promise.resolve({
          status: 200,
          json: async () => ({ success: true, data: { content: p === '/table.csv' ? csvText : 'hello', language: null } }),
        });
      }
      throw new Error('Unexpected fetch: ' + url);
    });
    new Function('window', 'document', 'fetch', source)(win, doc, customFetch);
    const preview = win.FilePreview;

    preview.switchDockContext('local', '@0', INSTANCE);
    await preview.openMobileDirInDock('/root', '%1');
    await flush();
    expect(preview.isMobileDrawerOpen()).toBe(true);
    expect(preview.listDockTabs().some((t) => t.path === '/root')).toBe(true);

    // 1. Server window omits mobile dir tab -> dir tab MUST stay
    preview.applyServerWindow('local', INSTANCE, '@0', {
      items: [{ type: 'file', path: '/other.txt', paneId: '%1' }],
      activeKey: 'file:/other.txt',
    });
    await flush();
    expect(preview.listDockTabs().some((t) => t.path === '/root')).toBe(true);

    // 2. Dirty editor inside open drawer -> kept in tabs and prevents active tab hijack, marking incoming tab unread
    await preview.openDocked('/dirty.md', '%1');
    await flush();
    const dirtyTabBtn = [...doc.querySelectorAll('.fp-dock-tab')].find((t) => t.textContent.includes('dirty.md'));
    expect(dirtyTabBtn).toBeTruthy();
    dirtyTabBtn.click();
    await flush();
    const dirtyPanel = doc.querySelector('.fp-dock-panels .fp-modal:not([hidden])');
    const ed = doc.createElement('div');
    ed.className = 'fp-md-editor';
    ed.setAttribute('data-fp-dirty', '1');
    dirtyPanel.querySelector('.fp-body').appendChild(ed);

    preview.applyServerWindow('local', INSTANCE, '@0', {
      items: [
        { type: 'file', path: '/dirty.md', paneId: '%1' },
        { type: 'file', path: '/other.txt', paneId: '%1' },
      ],
      activeKey: 'file:/other.txt',
    });
    expect(preview.listDockTabs().some((t) => t.path === '/dirty.md')).toBe(true);
    expect(doc.querySelector('.fp-dock-tab-item.active .fp-dock-tab').textContent).toContain('dirty.md');
    expect(doc.querySelector('.fp-dock-tab-item.is-unread .fp-dock-tab').textContent).toContain('other.txt');

    // 3. Active sub-overlay (.fp-colfilter-pop) on clean tab also defers auto-switch inside open drawer
    ed.remove();
    await preview.openDocked('/table.csv', '%1');
    await flush();
    const tableTabBtn = [...doc.querySelectorAll('.fp-dock-tab')].find((t) => t.textContent.includes('table.csv'));
    expect(tableTabBtn).toBeTruthy();
    tableTabBtn.click();
    await flush();
    doc.querySelector('.fp-dock .fp-colfilter-btn').click();
    expect(doc.querySelector('.fp-colfilter-pop')).not.toBeNull();

    preview.applyServerWindow('local', INSTANCE, '@0', {
      items: [
        { type: 'file', path: '/table.csv', paneId: '%1' },
        { type: 'file', path: '/other.txt', paneId: '%1' },
      ],
      activeKey: 'file:/other.txt',
    });
    expect(doc.querySelector('.fp-dock-tab-item.active .fp-dock-tab').textContent).toContain('table.csv');
    expect(doc.querySelector('.fp-dock-tab-item.is-unread .fp-dock-tab').textContent).toContain('other.txt');

    preview.closeDocked();
    win.close();
  });

  it('defers passive refresh for search focus, open outline, playing video, embedded review, and keeps XLSX sheet index (A-GIT-9)', async () => {
    const live = createLivePreview({ visible: true });
    const win = live.dom.window;
    const doc = win.document;

    // 1. Focused table search input defers passive refresh; blur resumes
    await live.preview.openFile('/tmp/live.csv', '%1');
    await flush();
    const searchInput = doc.querySelector('.fp-table-search-input');
    expect(searchInput).not.toBeNull();
    searchInput.focus();
    live.setFile('name,value\nupdated,2', 2000);
    expect(await live.preview._test.refreshCurrent(false)).toBe(false);
    searchInput.blur();
    searchInput.dispatchEvent(new win.Event('blur'));
    expect(await live.preview._test.refreshCurrent(false)).toBe(true);

    // 2. Open .fp-md-outline.is-open defers passive refresh
    const outlineMarker = doc.createElement('div');
    outlineMarker.className = 'fp-md-outline is-open';
    doc.querySelector('.fp-overlay .fp-body').appendChild(outlineMarker);
    live.setFile('name,value\noutline,3', 3000);
    expect(await live.preview._test.refreshCurrent(false)).toBe(false);
    outlineMarker.classList.remove('is-open');
    expect(await live.preview._test.refreshCurrent(false)).toBe(true);

    // 3. Playing <video> defers passive refresh
    const vid = doc.createElement('video');
    Object.defineProperty(vid, 'paused', { value: false, configurable: true });
    Object.defineProperty(vid, 'ended', { value: false, configurable: true });
    doc.querySelector('.fp-overlay .fp-body').appendChild(vid);
    live.setFile('name,value\nvideo,4', 4000);
    expect(await live.preview._test.refreshCurrent(false)).toBe(false);
    live.preview.close();

    // 4. XLSX active sheet > 0 preserved across re-render
    let xlsxMtime = 10;
    const xlsxFetch = vi.fn(async (url) => {
      const s = String(url);
      if (s.includes('/api/files/info')) {
        return { status: 200, json: async () => ({ success: true, data: { absPath: '/book.xlsx', isXlsx: true, size: 100, mtimeMs: xlsxMtime } }) };
      }
      if (s.includes('/api/files/raw')) {
        return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) };
      }
      return { status: 200, json: async () => ({ success: true, data: {} }) };
    });
    const domX = new JSDOM('<!doctype html><body></body>', { url: 'https://panel.test/' });
    const winX = domX.window;
    const origAppendChild = winX.HTMLHeadElement.prototype.appendChild;
    winX.HTMLHeadElement.prototype.appendChild = function (node) {
      const res = origAppendChild.call(this, node);
      if (node && node.tagName === 'SCRIPT') {
        queueMicrotask(() => node.dispatchEvent(new winX.Event('load')));
      }
      return res;
    };
    winX.ExcelJS = {
      Workbook: class {
        constructor() {
          const self = this;
          this.xlsx = {
            load: async () => self,
          };
        }
        eachSheet(fn) {
          const mk = (name) => ({
            name,
            actualRowCount: 2,
            actualColumnCount: 1,
            model: { merges: [] },
            getColumn: () => ({ width: 12 }),
            getRow: (r) => ({ getCell: () => ({ text: r === 1 ? 'Col' : name }) }),
          });
          fn(mk('First'));
          fn(mk('Second'));
        }
      },
    };
    new Function('window', 'document', 'fetch', source)(winX, winX.document, xlsxFetch);
    await winX.FilePreview.openFile('/book.xlsx', '%1');
    await flush();
    const sheetTabs = winX.document.querySelectorAll('.fp-xlsx-tab');
    expect(sheetTabs).toHaveLength(2);
    sheetTabs[1].click();
    expect(sheetTabs[1].classList.contains('active')).toBe(true);
    xlsxMtime = 20;
    expect(await winX.FilePreview._test.refreshCurrent(true)).toBe(true);
    const reloadedTabs = winX.document.querySelectorAll('.fp-xlsx-tab');
    expect(reloadedTabs[1].classList.contains('active')).toBe(true);
    expect(reloadedTabs[1].getAttribute('aria-selected')).toBe('true');
    winX.FilePreview.close();
    winX.close();

    // 5. mountEmbedded checks AnymuxMarkdownReview.shouldDeferRefresh during background refresh interval
    const domE = new JSDOM('<!doctype html><body><div id="host"></div></body>', { url: 'https://panel.test/' });
    const winE = domE.window;
    Object.defineProperty(winE.document, 'hidden', { value: false, configurable: true });
    const intervals = [];
    winE.setInterval = (fn) => { intervals.push(fn); return intervals.length; };
    winE.clearInterval = () => {};
    let mdInfoCalls = 0;
    const deferReview = vi.fn(() => true);
    winE.AnymuxMarkdownReview = { shouldDeferRefresh: deferReview, mount: () => () => {} };
    const embFetch = vi.fn(async (url) => {
      const s = String(url);
      if (s.includes('/api/files/info')) {
        mdInfoCalls += 1;
        return { status: 200, json: async () => ({ success: true, data: { absPath: '/emb.md', isText: true, isMarkdown: false, size: 5, mtimeMs: mdInfoCalls } }) };
      }
      return { status: 200, json: async () => ({ success: true, data: { content: 'hello', language: null } }) };
    });
    new Function('window', 'document', 'fetch', source)(winE, winE.document, embFetch);
    const emb = winE.FilePreview.mountEmbedded(winE.document.getElementById('host'), { serverId: 'local', path: '/emb.md', paneId: '%1' });
    await flush();
    const baselineCalls = mdInfoCalls;
    expect(intervals.length).toBeGreaterThan(0);
    intervals[0]();
    expect(deferReview).toHaveBeenCalled();
    expect(mdInfoCalls).toBe(baselineCalls);
    emb.dispose();
    winE.close();
    win.close();
  });

  it('enforces >=44px mobile dock targets in CSS and skips openFilter autofocus while registering BackStack on mobile (A-GIT-11, A-GIT-12)', async () => {
    const filesCss = fs.readFileSync('plugins/files/client/css/files.css', 'utf8');
    const wsCss = fs.readFileSync('plugins/files/client/css/file-preview-workspace.css', 'utf8');
    expect(filesCss).toMatch(/\.fp-mobile-edge-handle\.is-empty::before\s*\{[^}]*left:\s*-20px;/);
    expect(filesCss).toMatch(/\.fp-mobile-drawer-close\s*\{[^}]*height:\s*44px;\s*min-height:\s*44px;/);
    expect(filesCss).toMatch(/\.fp-dock\.fp-dock-mobile-drawer \.fp-dock-tab-item[^}]*height:\s*44px;\s*min-height:\s*44px;/);
    expect(filesCss).toMatch(/\.fp-dock\.fp-dock-mobile-drawer \.fp-dock-tab-close[^}]*width:\s*44px;\s*min-width:\s*44px;\s*height:\s*44px;/);
    expect(wsCss).toMatch(/\.fp-dock-tab-item\s*\{[^}]*height:\s*44px;\s*min-height:\s*44px;/);
    expect(wsCss).toMatch(/\.fp-dock-tab-close\s*\{[^}]*width:\s*44px;\s*min-width:\s*44px;\s*height:\s*44px;/);

    const live = createLivePreview({ visible: true });
    const win = live.dom.window;
    const doc = win.document;
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    const backStack = [];
    const removed = [];
    win.AnymuxBackStack = {
      push: vi.fn((entry) => { backStack.push(entry); return true; }),
      remove: vi.fn((id, opts) => {
        removed.push({ id, opts });
        const idx = backStack.findIndex((e) => e.id === id);
        if (idx >= 0) backStack.splice(idx, 1);
        return true;
      }),
    };

    await live.preview.openFile('/tmp/live.csv', '%1');
    await flush();
    doc.querySelector('.fp-colfilter-btn').click();
    const pop = doc.querySelector('.fp-colfilter-pop');
    const search = pop.querySelector('.fp-colfilter-search');
    expect(pop).not.toBeNull();
    // Does not pop soft keyboard automatically on mobile
    expect(doc.activeElement).not.toBe(search);
    expect(backStack.some((e) => e.id === 'fp-colfilter-pop' && e.level === 3)).toBe(true);

    // Resize while search is manually focused (mobile soft keyboard opening) keeps popover open
    search.focus();
    win.dispatchEvent(new win.Event('resize'));
    expect(doc.querySelector('.fp-colfilter-pop')).not.toBeNull();

    // Popstate closes popover via AnymuxBackStack
    const entry = backStack.find((e) => e.id === 'fp-colfilter-pop');
    entry.onBack({ source: 'popstate', id: 'fp-colfilter-pop' });
    expect(doc.querySelector('.fp-colfilter-pop')).toBeNull();
    expect(removed.at(-1)).toEqual({ id: 'fp-colfilter-pop', opts: { fromPopstate: true } });

    live.preview.close();
    win.close();
  });

  it('never hijacks clean mobile drawer tab on applyServerWindow or openDocked, showing dismissible banner instead (B-GIT-3 Option 1)', async () => {
    const dom = new JSDOM(
      '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div></body>',
      { url: 'https://panel.test/' }
    );
    const win = dom.window;
    const doc = win.document;
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    const customFetch = vi.fn((url) => {
      const parsed = new URL(String(url), 'https://panel.test/');
      const p = parsed.searchParams.get('path') || '';
      if (parsed.pathname === '/api/files/info') {
        return Promise.resolve({
          status: 200,
          json: async () => ({ success: true, data: { absPath: p, isText: true, isMarkdown: false, size: 12, mtimeMs: 5 } }),
        });
      }
      if (parsed.pathname === '/api/files/content') {
        return Promise.resolve({
          status: 200,
          json: async () => ({ success: true, data: { content: 'body of ' + p, language: null } }),
        });
      }
      throw new Error('Unexpected fetch: ' + url);
    });
    new Function('window', 'document', 'fetch', source)(win, doc, customFetch);
    const preview = win.FilePreview;

    preview.switchDockContext('local', '@0', INSTANCE);
    await preview.openDocked('/alpha.md', '%1');
    preview.openDockTab();
    await flush();
    expect(preview.isMobileDrawerOpen()).toBe(true);
    expect(doc.querySelector('.fp-dock-tab-item.active .fp-dock-tab').textContent).toContain('alpha.md');

    // 1. Clean idle tab must NOT be hijacked by applyServerWindow
    preview.applyServerWindow('local', INSTANCE, '@0', {
      items: [
        { type: 'file', path: '/alpha.md', paneId: '%1' },
        { type: 'file', path: '/beta.md', paneId: '%1' },
      ],
      activeKey: 'file:/beta.md',
    });
    expect(doc.querySelector('.fp-dock-tab-item.active .fp-dock-tab').textContent).toContain('alpha.md');
    expect(doc.querySelector('.fp-dock-tab-item.is-unread .fp-dock-tab').textContent).toContain('beta.md');
    const banner = doc.querySelector('.fp-dock-mobile-drawer .fp-mobile-arrival-banner');
    expect(banner).not.toBeNull();
    expect(banner.hidden).toBe(false);
    expect(banner.querySelector('.fp-mobile-arrival-text').textContent).toBe('新打开：beta.md');

    // Dismissing banner via × keeps alpha.md active and beta.md unread
    banner.querySelector('.fp-mobile-arrival-close').click();
    expect(banner.hidden).toBe(true);
    expect(doc.querySelector('.fp-dock-tab-item.active .fp-dock-tab').textContent).toContain('alpha.md');

    // 2. Clean idle tab must NOT be hijacked by openDocked (new tab) either; 1-tap 立即查看 switches & hydrates
    await expect(preview.openDocked('/gamma.md', '%1', { automatic: true })).resolves.toBe('added');
    expect(doc.querySelector('.fp-dock-tab-item.active .fp-dock-tab').textContent).toContain('alpha.md');
    expect(banner.hidden).toBe(false);
    expect(banner.querySelector('.fp-mobile-arrival-text').textContent).toBe('新打开：gamma.md');

    banner.querySelector('.fp-mobile-arrival-view').click();
    await flush();
    expect(banner.hidden).toBe(true);
    expect(doc.querySelector('.fp-dock-tab-item.active .fp-dock-tab').textContent).toContain('gamma.md');
    expect(doc.querySelector('.fp-dock-panels .fp-modal:not([hidden])').textContent).toContain('body of /gamma.md');

    // CSS enforces >=44px touch targets on arrival banner controls
    const filesCss = fs.readFileSync('plugins/files/client/css/files.css', 'utf8');
    expect(filesCss).toMatch(/\.fp-mobile-arrival-view\s*\{[^}]*min-height:\s*44px;/);
    expect(filesCss).toMatch(/\.fp-mobile-arrival-close\s*\{[^}]*min-width:\s*44px;[^}]*min-height:\s*44px;/);

    preview.closeDocked();
    win.close();
  });

  it('allows non-blocking mobile drawer minimize with dirty indicator dot and protects dirty parked docks from LRU/TTL eviction (B-GIT-5 Option 1)', async () => {
    vi.useFakeTimers();
    try {
      const dom = new JSDOM(
        '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div></body>',
        { url: 'https://panel.test/' }
      );
      const win = dom.window;
      const doc = win.document;
      Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
      win.MobileUI = { isMobile: () => true };
      const backStack = [];
      win.AnymuxBackStack = {
        push: vi.fn((e) => { backStack.push(e); return true; }),
        remove: vi.fn((id) => {
          const idx = backStack.findIndex((x) => x.id === id);
          if (idx >= 0) backStack.splice(idx, 1);
          return true;
        }),
      };
      const customFetch = vi.fn((url) => {
        const parsed = new URL(String(url), 'https://panel.test/');
        const p = parsed.searchParams.get('path') || '';
        if (parsed.pathname === '/api/files/info') {
          return Promise.resolve({
            status: 200,
            json: async () => ({ success: true, data: { absPath: p, isText: true, isMarkdown: false, size: 12, mtimeMs: 5 } }),
          });
        }
        if (parsed.pathname === '/api/files/content') {
          return Promise.resolve({
            status: 200,
            json: async () => ({ success: true, data: { content: 'content of ' + p, language: null } }),
          });
        }
        throw new Error('Unexpected fetch: ' + url);
      });
      new Function('window', 'document', 'fetch', source)(win, doc, customFetch);
      const preview = win.FilePreview;
      win.showConfirm = vi.fn();

      // Open dirty editor in window @0 on mobile
      preview.switchDockContext('local', '@0', INSTANCE);
      await preview.openDocked('/dirty-note.md', '%1');
      preview.openDockTab();
      await vi.advanceTimersByTimeAsync(0);
      const panel0 = doc.querySelector('.fp-dock-panels .fp-modal:not([hidden])');
      const dirtyEd = doc.createElement('div');
      dirtyEd.className = 'fp-md-editor';
      dirtyEd.setAttribute('data-fp-dirty', '1');
      panel0.querySelector('.fp-body').appendChild(dirtyEd);

      // Minimizing via < 终端 button AND via hardware Back is completely non-blocking and shows .is-dirty + .fp-mobile-edge-dirty-dot
      doc.querySelector('.fp-mobile-drawer-close').click();
      expect(win.showConfirm).not.toHaveBeenCalled();
      expect(preview.isMobileDrawerOpen()).toBe(false);
      preview.openDockTab();
      expect(preview.isMobileDrawerOpen()).toBe(true);
      const drawerEntry = backStack.find((e) => e.id === 'fp-mobile-drawer');
      expect(drawerEntry).toBeTruthy();
      drawerEntry.onBack({ source: 'popstate', id: 'fp-mobile-drawer' });
      expect(win.showConfirm).not.toHaveBeenCalled();
      expect(preview.isMobileDrawerOpen()).toBe(false);

      const handle = doc.querySelector('.fp-mobile-edge-handle');
      expect(handle.classList.contains('is-dirty')).toBe(true);
      expect(handle.querySelector('.fp-mobile-edge-dirty-dot').hidden).toBe(false);
      expect(handle.getAttribute('aria-label')).toContain('有未保存修改');

      // Park @0 and fill mobile LRU cache beyond constrained maxWindows = 3 with clean windows @1, @2, @3, @4
      for (let i = 1; i <= 4; i++) {
        await preview.switchDockContext('local', '@' + i, INSTANCE);
        await preview.openDocked('/clean-' + i + '.md', '%1');
        preview.openDockTab();
        await vi.advanceTimersByTimeAsync(0);
      }
      await preview.switchDockContext('local', '@5', INSTANCE);
      const cachedKeys = preview._test.dockCacheKeys();
      // @0 is dirty -> MUST be exempt from LRU eviction; oldest clean @1 (and @2) evicted first
      expect(cachedKeys).toContain('local\u0000' + INSTANCE + '\u0000@0');
      expect(cachedKeys).not.toContain('local\u0000' + INSTANCE + '\u0000@1');

      // Even after constrained TTL (3 minutes) + background hidden trim, dirty @0 is NEVER disposed
      Object.defineProperty(doc, 'visibilityState', { value: 'hidden', configurable: true });
      doc.dispatchEvent(new win.Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(4 * 60 * 1000);
      expect(preview._test.dockCacheKeys()).toContain('local\u0000' + INSTANCE + '\u0000@0');

      // Switching back to @0 restores the dirty editor intact and keeps handle dirty indicator
      await preview.switchDockContext('local', '@0', INSTANCE);
      expect(doc.querySelector('.fp-mobile-edge-handle').classList.contains('is-dirty')).toBe(true);
      preview.openDockTab();
      await vi.advanceTimersByTimeAsync(0);
      expect(doc.querySelector('.fp-dock .fp-md-editor[data-fp-dirty="1"]')).not.toBeNull();

      preview.closeDocked();
      win.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('saves outgoing dock tab before activating target tab (W3-CODEX-L3)', async () => {
    const dom = new JSDOM(
      '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div></body>',
      { url: 'https://panel.test/' }
    );
    const win = dom.window;
    const doc = win.document;
    Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
    const fetchMock = vi.fn(async (url) => {
      const parsed = new URL(String(url), 'https://panel.test/');
      const p = parsed.searchParams.get('path') || '/tmp/a.md';
      if (parsed.pathname === '/api/files/info') {
        return {
          status: 200,
          json: async () => ({ success: true, data: { absPath: p, isText: true, isMarkdown: false, size: 16, mtimeMs: 1 } }),
        };
      }
      if (parsed.pathname === '/api/files/content') {
        return {
          status: 200,
          json: async () => ({ success: true, data: { content: 'body:' + p, language: null } }),
        };
      }
      throw new Error('Unexpected fetch: ' + url);
    });
    new Function('window', 'document', 'fetch', source)(win, doc, fetchMock);
    const preview = win.FilePreview;
    preview.switchDockContext('local', '@0', INSTANCE);

    await preview.openDocked('/tmp/tab-a.md', '%1');
    await flush();
    await preview.openDocked('/tmp/tab-b.md', '%2');
    await flush();

    const tabsBefore = preview.listDockTabs();
    expect(tabsBefore).toHaveLength(2);
    const tabA = tabsBefore.find((t) => t.path === '/tmp/tab-a.md');
    const tabB = tabsBefore.find((t) => t.path === '/tmp/tab-b.md');
    expect(doc.querySelector('.fp-dock-tab-item.active .fp-dock-tab').textContent).toContain('tab-b.md');

    // Switch back from B -> A, then A -> B: neither tab metadata nor panel DOM may be cross-saved
    preview.openDockTab(tabA.tabId);
    await flush();
    let tabsAfterA = preview.listDockTabs();
    expect(tabsAfterA.find((t) => t.tabId === tabA.tabId)).toMatchObject({ path: '/tmp/tab-a.md', paneId: '%1' });
    expect(tabsAfterA.find((t) => t.tabId === tabB.tabId)).toMatchObject({ path: '/tmp/tab-b.md', paneId: '%2' });
    expect(doc.querySelector('.fp-dock-tab-item.active .fp-dock-tab').textContent).toContain('tab-a.md');

    preview.openDockTab(tabB.tabId);
    await flush();
    let tabsAfterB = preview.listDockTabs();
    expect(tabsAfterB.find((t) => t.tabId === tabA.tabId)).toMatchObject({ path: '/tmp/tab-a.md', paneId: '%1' });
    expect(tabsAfterB.find((t) => t.tabId === tabB.tabId)).toMatchObject({ path: '/tmp/tab-b.md', paneId: '%2' });
    expect(doc.querySelector('.fp-dock-tab-item.active .fp-dock-tab').textContent).toContain('tab-b.md');

    const activeBody = doc.querySelector('.fp-dock-panels .fp-modal:not([hidden]) .fp-body');
    expect(activeBody.textContent).toContain('body:/tmp/tab-b.md');

    preview.closeDocked();
    win.close();
  });

  it('scopes auto-refresh hold checks and async refresh commits strictly to the active dock tab (W3-CODEX-L4)', async () => {
    const dom = new JSDOM(
      '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div></body>',
      { url: 'https://panel.test/' }
    );
    const win = dom.window;
    const doc = win.document;
    Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
    Object.defineProperty(doc, 'hidden', { get: () => false, configurable: true });

    let liveMtime = 100;
    let liveBody = 'v1';
    let deferLiveInfo = null;
    const fetchMock = vi.fn((url) => {
      const parsed = new URL(String(url), 'https://panel.test/');
      const p = parsed.searchParams.get('path') || '';
      if (parsed.pathname === '/api/files/info') {
        if (p === '/tmp/tab-b.txt' && deferLiveInfo) return deferLiveInfo;
        return Promise.resolve({
          status: 200,
          json: async () => ({ success: true, data: { absPath: p, isText: true, isMarkdown: false, size: 8, mtimeMs: p === '/tmp/tab-b.txt' ? liveMtime : 10 } }),
        });
      }
      if (parsed.pathname === '/api/files/content') {
        return Promise.resolve({
          status: 200,
          json: async () => ({ success: true, data: { content: p === '/tmp/tab-b.txt' ? liveBody : 'STATIC_TAB_A', language: null } }),
        });
      }
      throw new Error('Unexpected fetch: ' + url);
    });
    new Function('window', 'document', 'fetch', source)(win, doc, fetchMock);
    const preview = win.FilePreview;
    preview.switchDockContext('local', '@0', INSTANCE);

    await preview.openDocked('/tmp/tab-a.txt', '%1');
    await flush();

    // Place a held editor marker inside Tab A's modal BEFORE opening Tab B so Tab A stays attached & hidden
    const tabAModal = doc.querySelector('.fp-dock-panels .fp-modal');
    expect(tabAModal).toBeTruthy();
    const holdEl = doc.createElement('div');
    holdEl.className = 'fp-md-editor';
    holdEl.setAttribute('data-fp-hold-refresh', '1');
    tabAModal.querySelector('.fp-body').appendChild(holdEl);

    await preview.openDocked('/tmp/tab-b.txt', '%1');
    await flush();

    const tabs = preview.listDockTabs();
    const tabA = tabs.find((t) => t.path === '/tmp/tab-a.txt');
    const hiddenModal = [...doc.querySelectorAll('.fp-dock-panels .fp-modal')].find((m) => m.hidden);
    expect(hiddenModal).toBe(tabAModal);

    // Active Tab B MUST NOT be blocked by hidden Tab A's hold element
    expect(preview._test.canAutoRefresh()).toBe(true);
    liveMtime = 200;
    liveBody = 'v2-refreshed';
    expect(await preview._test.refreshCurrent(false)).toBe(true);
    await flush();
    const activeModalAfterRefresh = doc.querySelector('.fp-dock-panels .fp-modal:not([hidden])');
    expect(activeModalAfterRefresh.querySelector('.fp-body').textContent).toContain('v2-refreshed');
    expect(hiddenModal.querySelector('.fp-body').textContent).toContain('STATIC_TAB_A');
    expect(hiddenModal.querySelector('.fp-md-editor')).not.toBeNull();

    // In-flight Tab B refresh finishing after user switches to Tab A MUST NOT overwrite Tab A
    let resolveDeferred;
    deferLiveInfo = new Promise((res) => { resolveDeferred = res; });
    liveMtime = 300;
    liveBody = 'v3-stale-after-switch';
    const pendingRefresh = preview._test.refreshCurrent(false);
    preview.openDockTab(tabA.tabId);
    resolveDeferred({
      status: 200,
      json: async () => ({ success: true, data: { absPath: '/tmp/tab-b.txt', isText: true, isMarkdown: false, size: 20, mtimeMs: liveMtime } }),
    });
    await pendingRefresh;
    await flush();

    const currentVisible = doc.querySelector('.fp-dock-panels .fp-modal:not([hidden])');
    expect(currentVisible.querySelector('.fp-body').textContent).toContain('STATIC_TAB_A');
    expect(currentVisible.querySelector('.fp-body').textContent).not.toContain('v3-stale-after-switch');

    preview.closeDocked();
    win.close();
  });

  it('clamps .fp-colfilter-pop within visualViewport and safe-area bounds on mobile resize (W3-CODEX-V22)', async () => {
    const live = createLivePreview({ visible: true });
    const win = live.dom.window;
    const doc = win.document;
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });

    const vvListeners = new Map();
    const vv = {
      width: 390,
      height: 360,
      offsetTop: 10,
      offsetLeft: 0,
      addEventListener: vi.fn((type, fn) => {
        if (!vvListeners.has(type)) vvListeners.set(type, new Set());
        vvListeners.get(type).add(fn);
      }),
      removeEventListener: vi.fn((type, fn) => {
        vvListeners.get(type)?.delete(fn);
      }),
    };
    Object.defineProperty(win, 'visualViewport', { value: vv, configurable: true });

    await live.preview.openFile('/tmp/live.csv', '%1');
    await flush();

    const btn = doc.querySelector('.fp-colfilter-btn');
    btn.getBoundingClientRect = () => ({ left: 320, right: 360, top: 310, bottom: 344, width: 40, height: 34 });
    btn.click();

    const pop = doc.querySelector('.fp-colfilter-pop');
    expect(pop).not.toBeNull();
    expect(parseFloat(pop.style.left)).toBeLessThanOrEqual(390 - 220);
    expect(parseFloat(pop.style.maxHeight)).toBeLessThanOrEqual(360);

    // Shrinking visualViewport (soft keyboard up) reclamps maxHeight cleanly
    vv.height = 240;
    vvListeners.get('resize')?.forEach((fn) => fn());
    expect(parseFloat(pop.style.maxHeight)).toBeLessThanOrEqual(240);

    live.preview.close();
    win.close();
  });

  it('aborts commit without acknowledging notices when a passive hold opens mid-fetch (#59 Item 2)', async () => {
    const dom = new JSDOM(
      '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div></body>',
      { url: 'https://panel.test/' }
    );
    const win = dom.window;
    const doc = win.document;
    Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
    Object.defineProperty(doc, 'hidden', { get: () => false, configurable: true });

    const previewViewed = vi.fn();
    win.NotificationPanel = {
      previewSnapshot: () => ({ ts: 1 }),
      previewViewed,
    };

    let mtimeMs = 100;
    let bodyText = 'initial';
    let deferContent = null;
    const fetchMock = vi.fn((url) => {
      const parsed = new URL(String(url), 'https://panel.test/');
      const p = parsed.searchParams.get('path') || '';
      if (parsed.pathname === '/api/files/info') {
        return Promise.resolve({
          status: 200,
          json: async () => ({ success: true, data: { absPath: p, isText: true, isMarkdown: false, size: bodyText.length, mtimeMs } }),
        });
      }
      if (parsed.pathname === '/api/files/content') {
        if (deferContent) return deferContent;
        return Promise.resolve({
          status: 200,
          json: async () => ({ success: true, data: { content: bodyText, language: null } }),
        });
      }
      throw new Error('Unexpected fetch: ' + url);
    });
    new Function('window', 'document', 'fetch', source)(win, doc, fetchMock);
    const preview = win.FilePreview;
    preview.switchDockContext('local', '@0', INSTANCE);

    await preview.openDocked('/tmp/hold-mid.txt', '%1');
    await flush();
    previewViewed.mockClear();

    // Start passive refresh while no hold exists; defer /api/files/content response
    mtimeMs = 200;
    bodyText = 'updated-from-disk';
    let resolveContent;
    deferContent = new Promise((res) => { resolveContent = res; });
    const pendingRefresh = preview._test.refreshCurrent(false);
    await flush();

    // User opens an editor / hold mid-fetch before commit() runs
    const activeModal = doc.querySelector('.fp-dock-panels .fp-modal:not([hidden])');
    const holdEl = doc.createElement('div');
    holdEl.className = 'fp-md-editor';
    holdEl.setAttribute('data-fp-hold-refresh', '1');
    activeModal.querySelector('.fp-body').appendChild(holdEl);

    resolveContent({
      status: 200,
      json: async () => ({ success: true, data: { content: bodyText, language: null } }),
    });
    const refreshed = await pendingRefresh;
    expect(refreshed).toBe(false);
    expect(activeModal.querySelector('.fp-md-editor[data-fp-hold-refresh="1"]')).not.toBeNull();
    expect(activeModal.querySelector('.fp-body').textContent).toContain('initial');
    expect(activeModal.querySelector('.fp-body').textContent).not.toContain('updated-from-disk');
    expect(previewViewed).not.toHaveBeenCalled();

    // Removing the hold allows the subsequent refresh to observe the still-pending update and commit
    deferContent = null;
    holdEl.remove();
    expect(await preview._test.refreshCurrent(false)).toBe(true);
    await flush();
    expect(activeModal.querySelector('.fp-body').textContent).toContain('updated-from-disk');

    preview.closeDocked();
    win.close();
  });

  it('scopes _setPreviewTitle and _refreshCurrent dedup per active dock tab (#59 Item 3)', async () => {
    const dom = new JSDOM(
      '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div></body>',
      { url: 'https://panel.test/' }
    );
    const win = dom.window;
    const doc = win.document;
    Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
    Object.defineProperty(doc, 'hidden', { get: () => false, configurable: true });

    const mtimes = { '/alpha/dir-a/a.md': 10, '/beta/dir-b/b.md': 10, '/gamma/dir-c/c.md': 10 };
    const contents = { '/alpha/dir-a/a.md': 'AAA', '/beta/dir-b/b.md': 'BBB_1', '/gamma/dir-c/c.md': 'CCC_1' };
    let deferBInfo = null;
    const fetchMock = vi.fn((url) => {
      const parsed = new URL(String(url), 'https://panel.test/');
      const p = parsed.searchParams.get('path') || '';
      if (parsed.pathname === '/api/files/info') {
        if (p === '/beta/dir-b/b.md' && deferBInfo) return deferBInfo;
        return Promise.resolve({
          status: 200,
          json: async () => ({ success: true, data: { absPath: p, isText: true, isMarkdown: false, size: 8, mtimeMs: mtimes[p] || 10 } }),
        });
      }
      if (parsed.pathname === '/api/files/content') {
        return Promise.resolve({
          status: 200,
          json: async () => ({ success: true, data: { content: contents[p] || '', language: null } }),
        });
      }
      throw new Error('Unexpected fetch: ' + url);
    });
    new Function('window', 'document', 'fetch', source)(win, doc, fetchMock);
    const preview = win.FilePreview;
    preview.switchDockContext('local', '@0', INSTANCE);

    // Tab A stays mounted (hidden) due to .fp-md-editor; Tab B & Tab C sit after it
    await preview.openDocked('/alpha/dir-a/a.md', '%1');
    await flush();
    const tabAModal = doc.querySelector('.fp-dock-panels .fp-modal');
    const holdA = doc.createElement('div');
    holdA.className = 'fp-md-editor';
    holdA.setAttribute('data-fp-hold-refresh', '1');
    tabAModal.querySelector('.fp-body').appendChild(holdA);
    expect(tabAModal.querySelector('.fp-title').textContent).toBe('/alpha/dir-a');

    await preview.openDocked('/beta/dir-b/b.md', '%1');
    await flush();
    await preview.openDocked('/gamma/dir-c/c.md', '%1');
    await flush();

    const tabs = preview.listDockTabs();
    const tabB = tabs.find((t) => t.path === '/beta/dir-b/b.md');
    const tabC = tabs.find((t) => t.path === '/gamma/dir-c/c.md');

    // Refreshing active Tab C MUST NOT overwrite hidden Tab A's .fp-title
    mtimes['/gamma/dir-c/c.md'] = 20;
    contents['/gamma/dir-c/c.md'] = 'CCC_2';
    expect(await preview._test.refreshCurrent(false)).toBe(true);
    await flush();
    expect(tabAModal.querySelector('.fp-title').textContent).toBe('/alpha/dir-a');
    expect(doc.querySelector('.fp-dock-panels .fp-modal:not([hidden]) .fp-title').textContent).toBe('/gamma/dir-c');

    // Start in-flight refresh on Tab B, switch to Tab C, and trigger Tab C refresh -> must NOT dedup onto Tab B's promise
    preview.openDockTab(tabB.tabId);
    await flush();
    let resolveBInfo;
    deferBInfo = new Promise((res) => { resolveBInfo = res; });
    const promiseB = preview._test.refreshCurrent(false);

    preview.openDockTab(tabC.tabId);
    await flush();
    mtimes['/gamma/dir-c/c.md'] = 30;
    contents['/gamma/dir-c/c.md'] = 'CCC_3';
    const promiseC = preview._test.refreshCurrent(false);
    expect(promiseC).not.toBe(promiseB);
    expect(await promiseC).toBe(true);
    await flush();
    expect(doc.querySelector('.fp-dock-panels .fp-modal:not([hidden]) .fp-body').textContent).toContain('CCC_3');

    deferBInfo = null;
    resolveBInfo({ status: 200, json: async () => ({ success: true, data: { absPath: '/beta/dir-b/b.md', isText: true, isMarkdown: false, size: 8, mtimeMs: 25 } }) });
    await promiseB;
    expect(doc.querySelector('.fp-dock-panels .fp-modal:not([hidden]) .fp-title').textContent).toBe('/gamma/dir-c');

    preview.closeDocked();
    win.close();
  });

  it('prevents an older settled refresh from clearing busy state of a newer in-flight refresh (#67 Item 3)', async () => {
    const dom = new JSDOM(
      '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div></body>',
      { url: 'https://panel.test/' }
    );
    const win = dom.window;
    const doc = win.document;
    Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
    Object.defineProperty(doc, 'hidden', { get: () => false, configurable: true });

    const deferredQueue = [];
    let deferBInfo = false;
    const fetchMock = vi.fn((url) => {
      const parsed = new URL(String(url), 'https://panel.test/');
      const p = parsed.searchParams.get('path') || '';
      if (parsed.pathname === '/api/files/info') {
        if (p === '/tmp/tab-b.md' && deferBInfo) {
          return new Promise((res) => deferredQueue.push(res));
        }
        return Promise.resolve({
          status: 200,
          json: async () => ({ success: true, data: { absPath: p, isText: true, isMarkdown: false, size: 6, mtimeMs: 10 } }),
        });
      }
      if (parsed.pathname === '/api/files/content') {
        return Promise.resolve({
          status: 200,
          json: async () => ({ success: true, data: { content: 'ok:' + p, language: null } }),
        });
      }
      throw new Error('Unexpected fetch: ' + url);
    });
    new Function('window', 'document', 'fetch', source)(win, doc, fetchMock);
    const preview = win.FilePreview;
    preview.switchDockContext('local', '@0', INSTANCE);

    await preview.openDocked('/tmp/tab-b.md', '%1');
    await flush();
    await preview.openDocked('/tmp/tab-c.md', '%1');
    await flush();
    const tabs = preview.listDockTabs();
    const tabB = tabs.find((t) => t.path === '/tmp/tab-b.md');
    const tabC = tabs.find((t) => t.path === '/tmp/tab-c.md');

    // Start refresh 1 on Tab B, switch away to C and back to B, then start refresh 2 on Tab B
    preview.openDockTab(tabB.tabId);
    await flush();
    deferBInfo = true;
    const refresh1 = preview._test.refreshCurrent(false);

    preview.openDockTab(tabC.tabId);
    await flush();
    preview.openDockTab(tabB.tabId);
    await flush();
    const refresh2 = preview._test.refreshCurrent(false);
    expect(refresh2).not.toBe(refresh1);
    expect(deferredQueue).toHaveLength(2);

    const refreshBtn = doc.querySelector('.fp-dock .fp-btn-refresh');
    const activeBody = doc.querySelector('.fp-dock-panels .fp-modal:not([hidden]) .fp-body');
    expect(refreshBtn.getAttribute('aria-busy')).toBe('true');
    expect(refreshBtn.classList.contains('is-refreshing')).toBe(true);
    expect(activeBody.classList.contains('fp-refreshing')).toBe(true);

    // Older refresh 1 settles first -> MUST keep button and body busy for newer refresh 2
    deferredQueue[0]({ status: 200, json: async () => ({ success: true, data: { absPath: '/tmp/tab-b.md', isText: true, isMarkdown: false, size: 6, mtimeMs: 10 } }) });
    await refresh1;
    await flush();
    expect(refreshBtn.getAttribute('aria-busy')).toBe('true');
    expect(refreshBtn.classList.contains('is-refreshing')).toBe(true);
    expect(activeBody.classList.contains('fp-refreshing')).toBe(true);

    // Newer refresh 2 settles -> clears busy state cleanly
    deferredQueue[1]({ status: 200, json: async () => ({ success: true, data: { absPath: '/tmp/tab-b.md', isText: true, isMarkdown: false, size: 6, mtimeMs: 10 } }) });
    await refresh2;
    await flush();
    expect(refreshBtn.getAttribute('aria-busy')).toBe('false');
    expect(refreshBtn.classList.contains('is-refreshing')).toBe(false);
    expect(activeBody.classList.contains('fp-refreshing')).toBe(false);

    preview.closeDocked();
    win.close();
  });

  it('keeps bodyB and button busy during 3-way interleaved refresh B1 -> B2 -> C1 until B2 and C1 settle (#74 Item 1)', async () => {
    const dom = new JSDOM(
      '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div></body>',
      { url: 'https://panel.test/' }
    );
    const win = dom.window;
    const doc = win.document;
    Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
    Object.defineProperty(doc, 'hidden', { get: () => false, configurable: true });

    const deferredB = [];
    const deferredC = [];
    let deferInfo = false;
    const fetchMock = vi.fn((url) => {
      const parsed = new URL(String(url), 'https://panel.test/');
      const p = parsed.searchParams.get('path') || '';
      if (parsed.pathname === '/api/files/info') {
        if (deferInfo) {
          if (p === '/tmp/tab-b.md') return new Promise((res) => deferredB.push(res));
          if (p === '/tmp/tab-c.md') return new Promise((res) => deferredC.push(res));
        }
        return Promise.resolve({
          status: 200,
          json: async () => ({ success: true, data: { absPath: p, isText: true, isMarkdown: false, size: 6, mtimeMs: 10 } }),
        });
      }
      if (parsed.pathname === '/api/files/content') {
        return Promise.resolve({
          status: 200,
          json: async () => ({ success: true, data: { content: 'ok:' + p, language: null } }),
        });
      }
      throw new Error('Unexpected fetch: ' + url);
    });
    new Function('window', 'document', 'fetch', source)(win, doc, fetchMock);
    const preview = win.FilePreview;
    preview.switchDockContext('local', '@0', INSTANCE);

    await preview.openDocked('/tmp/tab-b.md', '%1');
    await flush();
    const tabBModal = doc.querySelector('.fp-dock-panels .fp-modal');
    const bodyB = tabBModal.querySelector('.fp-body');
    const keepWrap = doc.createElement('div');
    keepWrap.className = 'fp-pdf-wrap';
    keepWrap.appendChild(doc.createElement('iframe'));
    bodyB.appendChild(keepWrap);

    await preview.openDocked('/tmp/tab-c.md', '%1');
    await flush();
    const tabCModal = doc.querySelector('.fp-dock-panels .fp-modal:not([hidden])');
    const bodyC = tabCModal.querySelector('.fp-body');

    const tabs = preview.listDockTabs();
    const tabB = tabs.find((t) => t.path === '/tmp/tab-b.md');
    const tabC = tabs.find((t) => t.path === '/tmp/tab-c.md');

    // Start B1 on Tab B, switch C -> B for B2, then switch to C for C1
    preview.openDockTab(tabB.tabId);
    await flush();
    deferInfo = true;
    const b1 = preview._test.refreshCurrent(false);

    preview.openDockTab(tabC.tabId);
    await flush();
    preview.openDockTab(tabB.tabId);
    await flush();
    const b2 = preview._test.refreshCurrent(false);

    preview.openDockTab(tabC.tabId);
    await flush();
    const c1 = preview._test.refreshCurrent(false);

    const btnB = tabBModal.querySelector('.fp-btn-refresh');
    const btnC = tabCModal.querySelector('.fp-btn-refresh');
    expect(deferredB).toHaveLength(2);
    expect(deferredC).toHaveLength(1);
    expect(bodyB.classList.contains('fp-refreshing')).toBe(true);
    expect(bodyC.classList.contains('fp-refreshing')).toBe(true);
    expect(btnB.getAttribute('aria-busy')).toBe('true');
    expect(btnC.getAttribute('aria-busy')).toBe('true');

    // B1 settles first while B2 and C1 remain in flight -> BOTH bodyB and btnB stay busy
    deferredB[0]({ status: 200, json: async () => ({ success: true, data: { absPath: '/tmp/tab-b.md', isText: true, isMarkdown: false, size: 6, mtimeMs: 10 } }) });
    await b1;
    await flush();
    expect(bodyB.classList.contains('fp-refreshing')).toBe(true);
    expect(bodyC.classList.contains('fp-refreshing')).toBe(true);
    expect(btnB.getAttribute('aria-busy')).toBe('true');
    expect(btnC.getAttribute('aria-busy')).toBe('true');

    // B2 settles while C1 remains in flight -> Tab B clears, Tab C keeps bodyC & btnC busy
    deferredB[1]({ status: 200, json: async () => ({ success: true, data: { absPath: '/tmp/tab-b.md', isText: true, isMarkdown: false, size: 6, mtimeMs: 10 } }) });
    await b2;
    await flush();
    expect(bodyB.classList.contains('fp-refreshing')).toBe(false);
    expect(btnB.getAttribute('aria-busy')).toBe('false');
    expect(bodyC.classList.contains('fp-refreshing')).toBe(true);
    expect(btnC.getAttribute('aria-busy')).toBe('true');

    // C1 settles -> Tab C clears cleanly
    deferredC[0]({ status: 200, json: async () => ({ success: true, data: { absPath: '/tmp/tab-c.md', isText: true, isMarkdown: false, size: 6, mtimeMs: 10 } }) });
    await c1;
    await flush();
    expect(bodyC.classList.contains('fp-refreshing')).toBe(false);
    expect(btnC.getAttribute('aria-busy')).toBe('false');

    preview.closeDocked();
    win.close();
  });

  it('keeps "导出渲染后的 HTML" alongside "下载原文件" for Markdown previews', async () => {
    const { dom, preview } = createLivePreview();
    await preview.openFile('/tmp/guide.md', '%1');
    const doc = dom.window.document;
    openMore(dom);
    const labels = Array.from(doc.querySelectorAll('.fp-menu .fp-menu-label')).map((el) => el.textContent);
    expect(labels).toContain('下载原文件');
    expect(labels).toContain('导出渲染后的 HTML');
    preview.close();
    dom.window.close();
  });

  it('guards dirty editors on manual refresh, syncs refresh is-live indicator, and scopes menu actions in editor and Kanban board states', async () => {
    const dom = new JSDOM(
      '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div></body>',
      { url: 'https://panel.test/', runScripts: 'outside-only' }
    );
    const { window } = dom;
    const doc = window.document;
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
    Object.defineProperty(doc, 'hidden', { get: () => false, configurable: true });

    let todoContent = '# Project Guide\n\nIntro paragraph.\n\n## Todo\n- [ ] Task A\n\n## Done\n- [x] Task B\n';
    let fileContent = 'line1\nline2';
    let version = 1;
    const fetchMock = vi.fn(async (url) => {
      const parsed = new URL(String(url), 'https://panel.test/');
      const p = parsed.searchParams.get('path') || '';
      const isTodo = p.endsWith('TODO.md');
      if (parsed.pathname.endsWith('/api/files/info')) {
        return {
          status: 200,
          json: async () => ({
            success: true,
            data: {
              absPath: p,
              isText: true,
              isMarkdown: isTodo,
              language: isTodo ? 'markdown' : 'text',
              size: isTodo ? todoContent.length : fileContent.length,
              mtimeMs: version,
            },
          }),
        };
      }
      if (parsed.pathname.endsWith('/api/files/content')) {
        return {
          status: 200,
          json: async () => ({
            success: true,
            data: { content: isTodo ? todoContent : fileContent, language: isTodo ? 'markdown' : 'text' },
          }),
        };
      }
      throw new Error('Unexpected fetch: ' + url);
    });

    window.Api = {
      activeServerId: () => 'local',
      nodeUrl: (_s, p) => p,
      get: async () => ({ tracked: false, changes: [] }),
    };
    new Function('window', 'document', 'fetch', 'Auth', source)(window, doc, fetchMock);
    window.eval(fs.readFileSync('plugins/ui/client/js/blocks-kit.js', 'utf8'));
    window.eval(fs.readFileSync('plugins/files/client/js/file-blocks.js', 'utf8'));
    const preview = window.FilePreview;
    preview.switchDockContext('local', '@0', INSTANCE);

    // 1. Kanban board (with overview .blk-board-overview-body.fp-md-wrap): no duplicate board button, no export HTML/rich copy/share, refresh is-live paused
    await preview.openFile('/tmp/TODO.md', '%1');
    expect(doc.querySelector('.blk-board')).not.toBeNull();
    expect(doc.querySelector('.blk-board-overview-body.fp-md-wrap')).not.toBeNull();
    expect(doc.querySelector('.fp-btn-refresh').classList.contains('is-live')).toBe(false);
    expect(await preview._test.buildStandaloneDoc()).toBeNull();
    openMore(dom);
    let labels = Array.from(doc.querySelectorAll('.fp-menu .fp-menu-label')).map((el) => el.textContent);
    expect(labels).toContain('编辑');
    expect(labels).not.toContain('看板视图');
    expect(labels).not.toContain('带格式复制');
    expect(labels).not.toContain('生成内网分享链接');
    expect(labels).not.toContain('导出渲染后的 HTML');
    doc.querySelector('.fp-btn-more').click();

    // 2. Normal code file: is-live ON -> enter editor -> is-live OFF & editor hides Edit/Copy/Share
    await preview.openFile('/tmp/script.txt', '%1');
    const refreshBtn = doc.querySelector('.fp-btn-refresh');
    expect(refreshBtn.classList.contains('is-live')).toBe(true);
    openMore(dom);
    doc.querySelector('.fp-menu [aria-label="编辑"]').click();
    expect(doc.querySelector('.blk-editor')).not.toBeNull();
    expect(refreshBtn.classList.contains('is-live')).toBe(false);
    openMore(dom);
    labels = Array.from(doc.querySelectorAll('.fp-menu .fp-menu-label')).map((el) => el.textContent);
    expect(labels).not.toContain('编辑');
    expect(labels).not.toContain('带格式复制');
    expect(labels).not.toContain('不带格式复制');
    expect(labels).not.toContain('生成内网分享链接');
    expect(labels).not.toContain('导出渲染后的 HTML');
    expect(labels).toContain('下载原文件');
    doc.querySelector('.fp-btn-more').click();

    // 3. Make editor dirty and click Refresh: confirm cancel preserves draft, confirm proceed reloads & restores is-live
    const textarea = doc.querySelector('.blk-editor-text');
    textarea.value = 'unsaved edit';
    textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
    let confirmDecision = false;
    const confirmSpy = vi.fn(() => Promise.resolve(confirmDecision));
    window.Blocks.ui.confirmAction = confirmSpy;

    refreshBtn.click();
    await flush();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy.mock.calls[0][0].confirmLabel).toBe('放弃并刷新');
    expect(doc.querySelector('.blk-editor-text').value).toBe('unsaved edit');

    confirmDecision = true;
    fileContent = 'line1\nupdated';
    version = 2;
    refreshBtn.click();
    await vi.waitFor(() => expect(doc.querySelector('.blk-editor')).toBeNull());
    expect(doc.querySelector('.fp-code-wrap code').textContent).toBe('line1\nupdated');
    expect(refreshBtn.classList.contains('is-live')).toBe(true);

    preview.close();
    dom.window.close();
  });

  it('offers 文件历史 in more menu for plain .js files and exposes history action in mountEmbedded toolbar', async () => {
    const dom = new JSDOM(
      '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div><div id="emb-host"></div></body>',
      { url: 'https://panel.test/', runScripts: 'outside-only' }
    );
    const { window } = dom;
    const doc = window.document;
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });

    window.Api = {
      activeServerId: () => 'local',
      nodeUrl: (_s, p) => p,
      get: async () => ({ tracked: false, changes: [] }),
    };
    window.Auth = { headers: () => ({}), wsTokenParam: () => 'token=t' };
    const fetchMock = vi.fn(async (url) => {
      const parsed = new URL(String(url), 'https://panel.test/');
      const p = parsed.searchParams.get('path') || '';
      if (parsed.pathname === '/api/files/info') {
        return {
          status: 200,
          json: async () => ({
            success: true,
            data: { absPath: p, isText: true, isMarkdown: false, language: 'javascript', size: 22, mtimeMs: 123 },
          }),
        };
      }
      if (parsed.pathname === '/api/files/content') {
        return {
          status: 200,
          json: async () => ({ success: true, data: { content: 'export const x = 1;\n', language: 'javascript' } }),
        };
      }
      throw new Error('Unexpected fetch: ' + url);
    });

    new Function('window', 'document', 'fetch', 'Auth', source)(window, doc, fetchMock);
    window.eval(fs.readFileSync('plugins/ui/client/js/blocks-kit.js', 'utf8'));
    window.eval(fs.readFileSync('plugins/ui/client/js/slots.js', 'utf8'));
    window.eval(fs.readFileSync('plugins/ui/client/js/block-host.js', 'utf8'));
    window.eval(fs.readFileSync('plugins/git/client/js/git-blame-view.js', 'utf8'));
    window.eval(fs.readFileSync('plugins/git/client/js/git-block.js', 'utf8'));

    const openSpy = vi.fn();
    window.BlockHost.open = openSpy;

    // 1. Modal / dock preview for plain .js file includes 文件历史 in ... menu
    await window.FilePreview.openFile('/repo/src/app.js', '%1');
    await flush();
    openMore(dom);
    const histItem = doc.querySelector('.fp-menu [aria-label="文件历史"]');
    expect(histItem).not.toBeNull();
    histItem.click();
    expect(openSpy).toHaveBeenCalledWith('git', {
      path: '/repo/src/app.js',
      filePath: '/repo/src/app.js',
      isDirectory: false,
      paneId: '%1',
    });

    // 2. Embedded pane viewer toolbar includes .fp-embedded-btn.is-history and triggers BlockHost.open
    openSpy.mockClear();
    const emb = window.FilePreview.mountEmbedded(doc.getElementById('emb-host'), {
      serverId: 'local',
      path: '/repo/src/app.js',
      paneId: '%2',
    });
    await flush();
    const embHistBtn = doc.querySelector('#emb-host .fp-embedded-btn.is-history');
    expect(embHistBtn).not.toBeNull();
    expect(embHistBtn.hidden).toBe(false);
    expect(embHistBtn.disabled).toBe(false);
    embHistBtn.click();
    expect(openSpy).toHaveBeenCalledWith('git', {
      path: '/repo/src/app.js',
      filePath: '/repo/src/app.js',
      isDirectory: false,
      paneId: '%2',
    });

    emb.dispose();
    window.FilePreview.close();
    dom.window.close();
  });

  it('mounts 3-zone .fp-dock-viewport, supports >=768px side-by-side + #ms-fp-dock-restore-slot custom width restore, isolates <768px mobile drawer state, and provides light-theme --term-code contrast', async () => {
    const { dom, preview } = createPreview();
    const doc = dom.window.document;
    const slot = doc.createElement('div');
    slot.id = 'ms-fp-dock-restore-slot';
    doc.body.appendChild(slot);

    const main = doc.querySelector('.ms-app.mode-terminal .ms-main');
    main.getBoundingClientRect = () => ({ width: 800 });
    Object.defineProperty(dom.window, 'innerWidth', { value: 800, writable: true, configurable: true });

    const layoutEvents = [];
    dom.window.addEventListener('anymux-dock-layout', (e) => { if (e.detail) layoutEvents.push(e.detail); });

    // 800px desktop allows side-by-side dock (M >= 448) inside .fp-dock-viewport
    await preview.openFile('/tmp/one.md', '%1');
    dockCurrent(dom);
    const dock = doc.querySelector('.fp-dock');
    expect(dock).not.toBeNull();
    expect(dock.querySelector(':scope > .fp-dock-viewport > .fp-dock-panels')).not.toBeNull();
    expect(layoutEvents.at(-1)).toMatchObject({ open: true, width: 360, availableWidth: 800, mainWidth: 440 });

    // Resize to custom 480px (60%), collapse into #ms-fp-dock-restore-slot, verify icon/count/dot & custom width restore (never hardcoded 42%)
    const grip = dock.querySelector('.fp-side-resizer');
    dock.getBoundingClientRect = () => ({ width: parseFloat(dock.style.width) });
    grip.dispatchEvent(new dom.window.MouseEvent('pointerdown', { clientX: 600, bubbles: true }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointermove', { clientX: 480, bubbles: true }));
    dom.window.dispatchEvent(new dom.window.MouseEvent('pointerup', { bubbles: true }));
    expect(dock.style.width).toBe('480px');

    doc.querySelector('[aria-label="隐藏右侧预览"]').click();
    await preview.openDocked('/tmp/two.md', '%1', { activate: false });
    const restoreBtn = slot.querySelector('.fp-dock-restore');
    expect(restoreBtn).not.toBeNull();
    expect(restoreBtn.querySelector('.fp-restore-ico')).not.toBeNull();
    expect(restoreBtn.querySelector('.fp-dock-restore-count').textContent).toBe('2');
    expect(restoreBtn.querySelector('.fp-restore-dot')).not.toBeNull();

    restoreBtn.click();
    expect(slot.querySelector('.fp-dock-restore')).toBeNull();
    expect(doc.querySelector('.fp-dock').style.width).toBe('480px');

    // <768px switches to mobile drawer and never writes desktop width/42 state
    const desktopKey = preview._test.dockStateKey('local', '@0', INSTANCE);
    const beforeMobile = JSON.parse(dom.window.localStorage.getItem(desktopKey));
    Object.defineProperty(dom.window, 'innerWidth', { value: 760, writable: true, configurable: true });
    dom.window.dispatchEvent(new dom.window.Event('resize'));
    expect(doc.querySelector('.fp-dock')).toBeNull();
    await preview.openDocked('/tmp/three.md', '%1');
    const edgeHandle = doc.querySelector('.fp-mobile-edge-handle');
    expect(edgeHandle).not.toBeNull();
    edgeHandle.click();
    expect(doc.querySelector('.fp-dock.fp-dock-mobile-drawer')).not.toBeNull();
    const afterMobile = JSON.parse(dom.window.localStorage.getItem(desktopKey));
    expect(afterMobile.width).toBe(beforeMobile.width);
    expect(afterMobile.hidden).toBe(false);

    const wsCss = fs.readFileSync('plugins/files/client/css/file-preview-workspace.css', 'utf8');
    expect(wsCss).toContain('--term-code: #0f4c5c;');
    expect(wsCss).toContain('.fp-dock-viewport');
    expect(wsCss).toContain('#ms-fp-dock-restore-slot .fp-dock-restore');

    preview.closeDocked();
    dom.window.close();
  });
});
