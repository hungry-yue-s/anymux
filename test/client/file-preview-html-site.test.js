import { describe, it, expect, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const source = readFileSync('plugins/files/client/js/file-preview.js', 'utf8');
const themes = readFileSync('plugins/ui/client/js/theme.js', 'utf8');
const presentation = readFileSync('plugins/files/client/js/panel-presentation.js', 'utf8');

function setup({
  previewSiteResponse = { grantId: 'grant1234', url: '/p/grant1234/style-board-review.html', entryName: 'style-board-review.html', isPresentation: false },
  rawHtml = '<!doctype html><h1>Board</h1><img src="./direction-a/A-T2.png">',
  openBrowserHandler = null,
} = {}) {
  const dom = new JSDOM('<div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div>', {
    url: 'https://panel.test/',
    runScripts: 'outside-only',
  });
  const { window } = dom;
  const headers = { Authorization: 'Bearer tok-html' };
  const fetch = vi.fn(async (url, opts) => {
    const parsed = new URL(url, window.location.href);
    if (parsed.pathname === '/api/preview-sites' && opts?.method === 'POST') {
      if (previewSiteResponse instanceof Error) throw previewSiteResponse;
      if (!previewSiteResponse) return { ok: false, status: 404 };
      return { ok: true, status: 200, json: async () => ({ success: true, data: previewSiteResponse }) };
    }
    const path = parsed.searchParams.get('path');
    if (parsed.pathname.endsWith('/api/files/info')) {
      return {
        status: 200,
        json: async () => ({
          success: true,
          data: { absPath: path, isText: true, isHtml: true, language: 'html', size: rawHtml.length, mtimeMs: 42 },
        }),
      };
    }
    if (parsed.pathname.endsWith('/api/files/raw')) {
      return { ok: true, status: 200, text: async () => rawHtml };
    }
    throw new Error('Unexpected fetch: ' + url);
  });

  window.Api = { activeServerId: () => 'remote', nodeUrl: (id, path) => (id === 'local' ? path : '/n/' + id + path) };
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
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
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
    expect(doc.html).toContain('sandbox="allow-scripts"');
    expect(doc.html).toContain('Board');
    preview.close();
    window.close();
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
    window.Theme.apply('github-light');
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ themeId: 'github-light' }), '*');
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
});
