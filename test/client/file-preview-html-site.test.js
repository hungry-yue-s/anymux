import { describe, it, expect, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const source = readFileSync('plugins/files/client/js/file-preview.js', 'utf8');
const filesCss = readFileSync('plugins/files/client/css/files.css', 'utf8');
const themes = readFileSync('plugins/ui/client/js/theme.js', 'utf8');
const presentation = readFileSync('plugins/files/client/js/panel-presentation.js', 'utf8');

function setup({
  previewSiteResponse = { grantId: 'grant1234', url: '/p/grant1234/style-board-review.html', entryName: 'style-board-review.html', isPresentation: false },
  rawHtml = '<!doctype html><h1>Board</h1><img src="./direction-a/A-T2.png">',
  markdownRaw = '# Notes\n\nBody\n',
  openBrowserHandler = null,
  nativeShell = false,
  isolatedPreviewPopups = false,
  width = null,
  injectDockStyles = false,
} = {}) {
  const dom = new JSDOM('<div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div>', {
    url: 'https://panel.test/',
    runScripts: 'outside-only',
  });
  const { window } = dom;
  if (typeof width === 'number') {
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  }
  if (injectDockStyles) {
    const style = window.document.createElement('style');
    style.textContent = [
      '.fp-dock-panels { display: flex; flex: 1 1 auto; min-height: 0; overflow: hidden; }',
      '.fp-dock-panels > .fp-modal { width: 100%; height: 100%; }',
      '.fp-dock-panels > [hidden] { display: none !important; }',
      '.fp-modal { display: flex; flex-direction: column; }',
      '.fp-modal[hidden] { display: none !important; }',
      '.blk-frame { display: flex; flex-direction: column; }',
      '.blk-frame[hidden] { display: none !important; }',
    ].join('\n');
    window.document.head.appendChild(style);
  }
  const headers = { Authorization: 'Bearer tok-html' };
  const fetch = vi.fn(async (url, opts) => {
    const parsed = new URL(url, window.location.href);
    if (parsed.pathname === '/api/preview-sites' && opts?.method === 'POST') {
      const body = JSON.parse(opts.body || '{}');
      const res = typeof previewSiteResponse === 'function' ? previewSiteResponse(body) : previewSiteResponse;
      if (res instanceof Error) throw res;
      if (!res) return { ok: false, status: 404 };
      return { ok: true, status: 200, json: async () => ({ success: true, data: res }) };
    }
    const path = parsed.searchParams.get('path') || '';
    if (parsed.pathname.endsWith('/api/files/info')) {
      const isHtml = /\.(html?|xhtml)$/i.test(path);
      const isMd = /\.(md|markdown)$/i.test(path);
      return {
        status: 200,
        json: async () => ({
          success: true,
          data: {
            absPath: path,
            isText: true,
            isHtml,
            isMarkdown: isMd,
            language: isHtml ? 'html' : (isMd ? 'markdown' : 'text'),
            size: isMd ? markdownRaw.length : rawHtml.length,
            mtimeMs: 42,
          },
        }),
      };
    }
    if (parsed.pathname.endsWith('/api/files/content')) {
      const isMd = /\.(md|markdown)$/i.test(path);
      return {
        status: 200,
        json: async () => ({
          success: true,
          data: { content: isMd ? markdownRaw : rawHtml, language: isMd ? 'markdown' : 'html' },
        }),
      };
    }
    if (parsed.pathname.endsWith('/api/files/raw')) {
      const isMd = /\.(md|markdown)$/i.test(path);
      return { ok: true, status: 200, text: async () => (isMd ? markdownRaw : rawHtml) };
    }
    throw new Error('Unexpected fetch: ' + url);
  });

  window.Api = { activeServerId: () => 'remote', nodeUrl: (id, path) => (id === 'local' ? path : '/n/' + id + path) };
  if (nativeShell) {
    window.document.documentElement.classList.add('tmux-native-shell');
  }
  if (isolatedPreviewPopups) {
    window.__anymuxIsolatedPreviewPopups = true;
  }
  if (openBrowserHandler) {
    window.webkit = { messageHandlers: { anymuxOpenBrowser: openBrowserHandler } };
  }
  window.eval(themes);
  window.eval(presentation);
  new Function('window', 'document', 'fetch', 'Auth', source)(window, window.document, fetch, {
    headers: () => headers,
    wsTokenParam: () => 'token=tok-html',
  });
  return { window, preview: window.FilePreview, fetch, headers };
}

describe('multi-file HTML site preview client', () => {
  it('mounts capability URL via iframe.src without fetching /raw eagerly, then lazily fetches source on toggle and builds standalone export', async () => {
    const { window, preview, fetch } = setup();
    await preview.openFile('/srv/art/style-board-review.html', '%1');

    const siteCall = fetch.mock.calls.find(([url]) => url === '/api/preview-sites');
    expect(siteCall).toBeDefined();
    expect(JSON.parse(siteCall[1].body)).toMatchObject({ path: '/srv/art/style-board-review.html', serverId: 'remote' });
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/raw'))).toBe(false);

    const frame = window.document.querySelector('.fp-html-wrap iframe');
    expect(frame.getAttribute('src')).toBe('/p/grant1234/style-board-review.html');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-forms allow-popups');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin');

    // Open in new tab uses the capability URL directly.
    window.open = vi.fn();
    window.document.querySelector('.fp-btn-more').click();
    window.document.querySelector('.fp-menu [aria-label="在新标签页打开"]').click();
    expect(window.open).toHaveBeenCalledWith('/p/grant1234/style-board-review.html', '_blank', 'noopener');

    // Toggle source lazily fetches /raw once.
    window.document.querySelector('.fp-btn-more').click();
    window.document.querySelector('.fp-menu [aria-label="查看源码"]').click();
    await vi.waitFor(() => {
      expect(window.document.querySelector('.fp-html-source code')?.textContent).toContain('<h1>Board</h1>');
    });
    expect(fetch.mock.calls.filter(([url]) => String(url).includes('/raw'))).toHaveLength(1);

    // Export / share still builds an isolated srcdoc snapshot.
    const doc = await preview._test.buildStandaloneDoc();
    expect(doc.html).toContain('sandbox="allow-scripts allow-popups"');
    expect(doc.html).toContain('Board');
    preview.close();
    window.close();
  });

  it('omits allow-popups for /p/ previews inside legacy macOS native shells without __anymuxIsolatedPreviewPopups', async () => {
    const legacy = setup({ nativeShell: true, isolatedPreviewPopups: false });
    await legacy.preview.openFile('/srv/art/legacy-board.html', '%1');
    expect(legacy.window.document.querySelector('.fp-html-wrap iframe').getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect((await legacy.preview._test.buildStandaloneDoc()).html).toContain('sandbox="allow-scripts"');
    legacy.preview.close();
    legacy.window.close();

    const upgraded = setup({ nativeShell: true, isolatedPreviewPopups: true });
    await upgraded.preview.openFile('/srv/art/upgraded-board.html', '%1');
    expect(upgraded.window.document.querySelector('.fp-html-wrap iframe').getAttribute('sandbox')).toBe('allow-scripts allow-forms allow-popups');
    expect((await upgraded.preview._test.buildStandaloneDoc()).html).toContain('sandbox="allow-scripts allow-popups"');
    upgraded.preview.close();
    upgraded.window.close();
  });

  it('passes capability URL directly to macOS anymuxOpenBrowser', async () => {
    const postMessage = vi.fn();
    const { window, preview } = setup({ openBrowserHandler: { postMessage } });
    await preview.openFile('/srv/art/style-board-review.html', '%1');
    window.document.querySelector('.fp-btn-more').click();
    window.document.querySelector('.fp-menu [aria-label="在浏览器中打开"]').click();
    expect(postMessage).toHaveBeenCalledWith({ url: '/p/grant1234/style-board-review.html' });
    preview.close();
    window.close();
  });

  it('syncs theme updates into presentation-enabled capability frames without changing frame.src', async () => {
    const { window, preview } = setup({
      previewSiteResponse: {
        grantId: 'grantPres',
        url: '/p/grantPres/report.html',
        entryName: 'report.html',
        isPresentation: true,
      },
    });
    await preview.openFile('/srv/report.html', '%1');
    const frame = window.document.querySelector('.fp-html-wrap iframe');
    expect(frame.getAttribute('data-panel-presentation')).toBe('1');
    const post = vi.spyOn(frame.contentWindow, 'postMessage');
    window.Theme.apply('frost-peak');
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ themeId: 'frost-peak' }), '*');
    expect(frame.getAttribute('src')).toBe('/p/grantPres/report.html');
    preview.close();
    window.close();
  });

  it('keeps versioned previews on srcdoc and falls back cleanly when /api/preview-sites fails', async () => {
    const { window, preview, fetch } = setup({ previewSiteResponse: null });
    await preview.openFile('/srv/art/fallback.html', '%1');
    const frame = window.document.querySelector('.fp-html-wrap iframe');
    expect(frame.srcdoc).toContain('<h1>Board</h1>');
    expect(frame.getAttribute('src')).toBeNull();

    const box = window.document.createElement('div');
    window.document.body.appendChild(box);
    const beforeCount = fetch.mock.calls.length;
    await preview.renderInto(box, {
      info: { isText: true, isHtml: true, language: 'html' },
      name: '/srv/art/old.html',
      content: '<h1>Versioned</h1>',
      versioned: true,
    });
    expect(fetch.mock.calls.length).toBe(beforeCount);
    expect(box.querySelector('iframe').srcdoc).toBe('<h1>Versioned</h1>');
    preview.close();
    window.close();
  });

  it('hides inactive kept HTML preview modals in CSS and DOM when switching right-dock tabs', async () => {
    expect(filesCss).toMatch(/\.fp-dock-panels\s*>\s*\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
    expect(filesCss).toMatch(/\.fp-modal\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);

    const { window, preview } = setup({
      width: 1440,
      injectDockStyles: true,
      previewSiteResponse: (body) => {
        const name = String(body.path || '').split('/').pop();
        return {
          grantId: 'grant-' + name.replace(/\W+/g, ''),
          url: '/p/grant-' + name.replace(/\W+/g, '') + '/' + name,
          entryName: name,
          isPresentation: false,
        };
      },
    });
    const { document } = window;
    preview.switchDockContext('remote', '@1', '1:1000');

    const blockEl = document.createElement('section');
    blockEl.className = 'blk-frame';
    blockEl.textContent = 'Git';
    preview.blockDock.sync([{
      key: 'git:1',
      persistKey: 'git',
      kind: 'git',
      title: 'Git',
      element: blockEl,
      active: false,
      unread: false,
      onClose: () => {},
      onDoubleClick: () => {},
    }]);

    expect(await preview.openDocked('/srv/art/a.html', '%1')).toBe('activated');
    expect(await preview.openDocked('/srv/art/b.html', '%1')).toBe('activated');
    expect(await preview.openDocked('/srv/art/notes.txt', '%1')).toBe('activated');

    const panels = document.querySelector('.fp-dock-panels');
    const modalForUrl = (urlPart) => Array.from(panels.querySelectorAll('.fp-modal')).find((modal) => {
      const iframe = modal.querySelector('iframe[data-fp-preview-url]');
      return iframe && iframe.getAttribute('data-fp-preview-url')?.includes(urlPart);
    });
    const tabButtons = () => Array.from(document.querySelectorAll('.fp-dock-tab'));
    const clickTab = (label) => tabButtons().find((btn) => btn.textContent?.includes(label))?.click();

    const modalA = modalForUrl('a.html');
    const modalB = modalForUrl('b.html');
    expect(modalA).toBeDefined();
    expect(modalB).toBeDefined();

    // Currently on notes.txt: both kept HTML modals must stay hidden with display: none.
    const textModal = Array.from(panels.querySelectorAll('.fp-modal')).find((m) => m.querySelector('.fp-code-wrap'));
    expect(textModal).toBeDefined();
    expect(textModal.hidden).toBe(false);
    expect(window.getComputedStyle(textModal).display).toBe('flex');
    expect(modalA.hidden).toBe(true);
    expect(modalB.hidden).toBe(true);
    expect(window.getComputedStyle(modalA).display).toBe('none');
    expect(window.getComputedStyle(modalB).display).toBe('none');

    // Switch to HTML tab B: B becomes visible, A stays hidden, notes.txt leaves panels unless held.
    clickTab('b.html');
    expect(modalB.hidden).toBe(false);
    expect(window.getComputedStyle(modalB).display).toBe('flex');
    expect(modalA.hidden).toBe(true);
    expect(window.getComputedStyle(modalA).display).toBe('none');
    expect(textModal.parentNode).toBeNull();

    // Switch to docked block (Git): HTML tabs B & A both stay hidden with display: none.
    clickTab('Git');
    expect(blockEl.hidden).toBe(false);
    expect(window.getComputedStyle(blockEl).display).toBe('flex');
    expect(modalA.hidden).toBe(true);
    expect(modalB.hidden).toBe(true);
    expect(window.getComputedStyle(modalA).display).toBe('none');
    expect(window.getComputedStyle(modalB).display).toBe('none');

    // Switch back to HTML tab A, then click A again: it stays visible without toggling hidden/re-attaching.
    clickTab('a.html');
    expect(modalA.hidden).toBe(false);
    expect(window.getComputedStyle(modalA).display).toBe('flex');
    expect(modalB.hidden).toBe(true);
    expect(blockEl.hidden).toBe(true);

    const hiddenWrites = [];
    const desc = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, 'hidden');
    Object.defineProperty(modalA, 'hidden', {
      configurable: true,
      get() { return desc.get.call(this); },
      set(val) {
        hiddenWrites.push(Boolean(val));
        desc.set.call(this, val);
      },
    });
    clickTab('a.html');
    expect(hiddenWrites).toEqual([false]);

    preview.close();
    window.close();
  });

  it('shows 编辑 and 复制源码 lazily for HTML /p/ previews and scopes dock snapshots to the active tab', async () => {
    let curSize = 128;
    const { window, preview, fetch } = setup({
      width: 1440,
      injectDockStyles: true,
      previewSiteResponse: (body) => ({
        grantId: body.path.includes('b.html') ? 'grantB' : 'grantA',
        url: '/p/' + (body.path.includes('b.html') ? 'grantB/b.html' : 'grantA/a.html'),
        entryName: body.path.split('/').pop(),
      }),
    });
    const origFetch = fetch.getMockImplementation();
    fetch.mockImplementation(async (url, opts) => {
      const parsed = new URL(url, window.location.href);
      const path = parsed.searchParams.get('path') || '';
      if (parsed.pathname.endsWith('/api/files/info')) {
        const isBig = path.includes('big.html');
        return {
          status: 200,
          json: async () => ({
            success: true,
            data: { absPath: path, isText: true, isHtml: true, language: 'html', size: isBig ? 3 * 1024 * 1024 : curSize, mtimeMs: 42 },
          }),
        };
      }
      if (parsed.pathname.endsWith('/api/files/raw')) {
        return { ok: true, status: 200, text: async () => '<h1>' + path + '</h1>' };
      }
      return origFetch(url, opts);
    });

    window.eval(readFileSync('plugins/ui/client/js/blocks-kit.js', 'utf8'));
    window.eval(readFileSync('plugins/files/client/js/file-blocks.js', 'utf8'));
    preview.switchDockContext('remote', '@1', '1:1000');
    const copied = [];
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText: vi.fn((t) => { copied.push(t); return Promise.resolve(); }) },
      configurable: true,
    });

    await preview.openDocked('/srv/art/a.html', '%1');
    await preview.openDocked('/srv/art/b.html', '%1');

    // No eager /raw fetch on open even with 编辑 & 复制源码 available
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/raw'))).toBe(false);

    const activeMoreBtn = () => window.document.querySelector('.fp-dock .fp-modal:not([hidden]) .fp-btn-more');

    // Active tab is b.html while a.html stays attached as hidden sibling: export & newTab target b.html
    window.open = vi.fn();
    activeMoreBtn().click();
    const labels = Array.from(window.document.querySelectorAll('.fp-menu .fp-menu-label')).map((el) => el.textContent);
    expect(labels).toContain('编辑');
    expect(labels).toContain('复制源码');
    expect(labels).not.toContain('带格式复制');
    expect(labels).not.toContain('导出渲染后的 HTML');
    window.document.querySelector('.fp-menu [aria-label="在新标签页打开"]').click();
    expect(window.open).toHaveBeenCalledWith('/p/grantB/b.html', '_blank', 'noopener');

    const bDoc = await preview._test.buildStandaloneDoc();
    expect(bDoc.filename).toBe('b.html');
    expect(bDoc.html).toContain('/srv/art/b.html');
    expect(bDoc.html).not.toContain('/srv/art/a.html');

    // Copy source on a.html lazily fetches /raw once without toggling view
    const aTab = Array.from(window.document.querySelectorAll('.fp-dock-tab')).find((t) => t.textContent.includes('a.html'));
    aTab.click();
    activeMoreBtn().click();
    window.document.querySelector('.fp-menu [aria-label="复制源码"]').click();
    await vi.waitFor(() => expect(copied).toEqual(['<h1>/srv/art/a.html</h1>']));

    // Edit on a.html opens plain editor with loaded HTML source and clears Edit from menu
    activeMoreBtn().click();
    window.document.querySelector('.fp-menu [aria-label="编辑"]').click();
    await vi.waitFor(() => expect(window.document.querySelector('.blk-editor-text')).not.toBeNull());
    expect(window.document.querySelector('.blk-editor-text').value).toBe('<h1>/srv/art/a.html</h1>');
    activeMoreBtn().click();
    const editModeLabels = Array.from(window.document.querySelectorAll('.fp-menu .fp-menu-label')).map((el) => el.textContent);
    expect(editModeLabels).not.toContain('编辑');
    expect(editModeLabels).not.toContain('复制源码');
    expect(editModeLabels).not.toContain('生成内网分享链接');

    // Oversized HTML (>2MB) hides 编辑
    await preview.openFile('/srv/art/big.html', '%1');
    window.document.querySelector('.fp-overlay:not(.fp-dock) .fp-btn-more').click();
    const bigLabels = Array.from(window.document.querySelectorAll('.fp-menu .fp-menu-label')).map((el) => el.textContent);
    expect(bigLabels).not.toContain('编辑');
    expect(bigLabels).toContain('复制源码');

    preview.closeModal();
    preview.closeDocked();
    window.close();
  });
});
