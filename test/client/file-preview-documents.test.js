import { describe, it, expect, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const INSTANCE = '1873:1700000000';

const source = readFileSync('plugins/files/client/js/file-preview.js', 'utf8');

function setup(width = 1440, native = false, { openBrowserHandler = null, isolatedPreviewPopups = false, sourceTransform = null } = {}) {
  const dom = new JSDOM('<div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div>', { url: 'https://panel.test/', runScripts: 'outside-only' });
  const { window } = dom;
  Object.defineProperty(window, 'innerWidth', { value: width });
  window.URL.createObjectURL = vi.fn().mockImplementation(() => 'blob:https://panel.test/' + window.URL.createObjectURL.mock.calls.length);
  window.URL.revokeObjectURL = vi.fn();
  const headers = { Authorization: 'Bearer document-test' };
  let content = '<!doctype html><h1>Report</h1><script>window.reportReady = true;</script>';
  let revision = 1;
  const fetch = vi.fn(async (url) => {
    const parsed = new URL(url, window.location.href);
    const path = parsed.searchParams.get('path');
    if (parsed.pathname.endsWith('/info')) {
      const isPdf = path.endsWith('.pdf');
      const isImage = /\.(png|jpe?g|webp)$/i.test(path);
      const isHtml = /\.html?$/i.test(path);
      return { status: 200, json: async () => ({ success: true, data: {
        absPath: path, isText: !isPdf && !isImage, isPdf, isImage, isHtml,
        language: isHtml ? 'html' : null, size: content.length, mtimeMs: revision,
      } }) };
    }
    if (parsed.pathname.endsWith('/content')) return { status: 200, json: async () => ({ success: true, data: { content, language: 'html' } }) };
    if (parsed.pathname.endsWith('/raw')) {
      if (/\.html?$/i.test(path)) return { ok: true, status: 200, text: async () => content };
      if (/\.(png|jpe?g|webp)$/i.test(path)) return { ok: true, status: 200, blob: async () => new window.Blob(['PNGDATA'], { type: 'image/png' }) };
      return { ok: true, status: 200, blob: async () => new window.Blob(['%PDF-1.7'], { type: 'application/pdf' }) };
    }
    throw new Error('Unexpected fetch: ' + url);
  });
  window.Api = { activeServerId: () => 'remote', nodeUrl: (_serverId, path) => '/n/remote' + path };
  if (native || openBrowserHandler) {
    window.webkit = { messageHandlers: {} };
    if (native) {
      window.__anymuxTransparency = true;
      window.webkit.messageHandlers.anymuxAppearance = { postMessage: vi.fn() };
    }
    if (openBrowserHandler) {
      window.webkit.messageHandlers.anymuxOpenBrowser = openBrowserHandler;
    }
  }
  if (isolatedPreviewPopups) {
    window.__anymuxIsolatedPreviewPopups = true;
  }
  window.eval(readFileSync('plugins/ui/client/js/theme.js', 'utf8'));
  window.eval(readFileSync('plugins/files/client/js/panel-presentation.js', 'utf8'));
  const evalSource = typeof sourceTransform === 'function' ? sourceTransform(source) : source;
  new Function('window', 'document', 'fetch', 'Auth', evalSource)(window, window.document, fetch, {
    headers: () => headers, wsTokenParam: () => 'token=document-test',
  });
  window.FilePreview.switchDockContext('remote', '@0', INSTANCE);
  return { window, preview: window.FilePreview, fetch, headers, setContent(next) { content = next; revision++; } };
}

describe('HTML and PDF previews', () => {
  it('syncs both native sliders into docked pages without changing srcdoc and exports an opaque snapshot', async () => {
    const { window, preview, setContent } = setup(1440, true);
    setContent('<meta name="anymux-presentation" content="1"><h1>Native report</h1>');
    await preview.openFile('/tmp/native.html');
    window.document.querySelector('.fp-btn-placement').click();
    const frame = window.document.querySelector('.fp-html-wrap iframe');
    const original = frame.srcdoc;
    const post = vi.spyOn(frame.contentWindow, 'postMessage');
    window.Theme.setTransparency(40);
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({
      appearance: { material: 'native-glass', transparency: 40, glassIntensity: 100 },
    }), '*');
    window.Theme.setGlassIntensity(25);
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({
      appearance: { material: 'native-glass', transparency: 40, glassIntensity: 25 },
    }), '*');
    expect(frame.srcdoc).toBe(original);
    const exported = new JSDOM((await preview._test.buildStandaloneDoc()).html);
    const reader = new JSDOM(exported.window.document.querySelector('iframe').srcdoc, { runScripts: 'dangerously' });
    expect(reader.window.PanelPresentation.getTheme().appearance.material).toBe('solid');
    reader.window.close(); exported.window.close();
    preview.closeDocked(); window.close();
  });

  it('syncs opt-in modal and detached dock tabs and exports the current palette while preserving raw source', async () => {
    const { window, preview, setContent } = setup();
    const content = '<meta name="anymux-presentation" content="1"><h1>Themed report</h1>';
    setContent(content);
    await preview.openFile('/tmp/one.html');
    const first = window.document.querySelector('.fp-html-wrap iframe');
    window.document.querySelector('.fp-btn-placement').click();
    await preview.openFile('/tmp/two.html');
    window.document.querySelector('.fp-overlay:not(.fp-dock) .fp-btn-placement').click();
    const second = window.document.querySelector('.fp-html-wrap iframe');
    expect(first.isConnected).toBe(false);
    const sync = vi.spyOn(window.PanelPresentation, 'sync');
    const srcdoc = second.srcdoc;
    window.Theme.apply('frost-peak');
    expect(sync.mock.calls.some(([root]) => root?.contains(first))).toBe(true);
    expect(sync.mock.calls.some(([root]) => root?.contains(second))).toBe(true);
    expect(second.srcdoc).toBe(srcdoc);
    window.document.querySelector('.fp-btn-more').click();
    window.document.querySelector('.fp-menu [aria-label="查看源码"]').click();
    expect(window.document.querySelector('.fp-html-source code').textContent).toBe(content);
    const exported = new JSDOM((await preview._test.buildStandaloneDoc()).html);
    const snapshot = exported.window.document.querySelector('iframe');
    expect(snapshot.srcdoc).toContain('frost-peak');
    expect(snapshot.getAttribute('sandbox')).toBe('allow-scripts allow-popups');
    expect(snapshot.hidden).toBe(false);
    exported.window.close();
    preview.closeDocked();
    window.close();
  });

  it.each([['report.html', 1440], ['report.HTM', 390]])('renders %s at width %i with the source toggle in More and preserves it through refresh', async (filename, width) => {
    const { window, preview, setContent } = setup(width);
    await preview.openFile('/tmp/' + filename, '%1');
    const frame = window.document.querySelector('.fp-html-wrap iframe');
    expect(frame.srcdoc).toContain('<h1>Report</h1>');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-popups');
    expect(frame.referrerPolicy).toBe('no-referrer');
    expect(frame.srcdoc).not.toContain('document-test');
    expect(window.document.querySelector('.fp-html-wrap .fp-document-toolbar')).toBeNull();
    window.document.querySelector('.fp-btn-more').click();
    window.document.querySelector('.fp-menu [aria-label="查看源码"]').click();
    expect(frame.hidden).toBe(true);
    expect(window.document.querySelector('.fp-menu')).toBeNull();
    expect(window.document.querySelector('.fp-html-source code').textContent).toBe(frame.srcdoc);
    const exported = new JSDOM((await preview._test.buildStandaloneDoc()).html);
    expect(exported.window.document.querySelector('iframe').getAttribute('sandbox')).toBe('allow-scripts allow-popups');
    expect(exported.window.document.querySelector('iframe').hidden).toBe(false);
    exported.window.close();
    setContent('<h1>Updated</h1>');
    await preview._test.refreshCurrent(false);
    expect(window.document.querySelector('.fp-html-source code').textContent).toBe('<h1>Updated</h1>');
    window.document.querySelector('.fp-btn-more').click();
    window.document.querySelector('.fp-menu [aria-label="查看预览"]').click();
    expect(window.document.querySelector('.fp-html-wrap iframe').hidden).toBe(false);
    preview.close();
    window.close();
  });

  it('opens HTML line references in source view', async () => {
    const { window, preview } = setup();
    await preview.openFile('/tmp/report.html', '%1', { lineRef: 2 });
    expect(window.document.querySelector('.fp-html-wrap iframe').hidden).toBe(true);
    expect(window.document.querySelector('.fp-html-source code')).not.toBeNull();
    preview.close();
    window.close();
  });

  it('loads remote PDFs with authentication and releases replaced and closed object URLs', async () => {
    const { window, preview, fetch, headers } = setup();
    await preview.openFile('/tmp/report.pdf', '%1');
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/n/remote/api/files/raw?'), {
      headers, cache: 'no-store',
    });
    const frame = window.document.querySelector('.fp-pdf-wrap iframe');
    expect(frame.src).toBe('blob:https://panel.test/1');
    expect(window.document.querySelector('.fp-document-toolbar button').textContent).toBe('下载 PDF');
    expect(fetch.mock.calls.some(([url]) => url.includes('/content'))).toBe(false);
    window.open = vi.fn();
    window.document.querySelector('.fp-btn-more').click();
    expect(window.document.querySelector('.fp-menu [aria-label="查看源码"]')).toBeNull();
    window.document.querySelector('.fp-menu [aria-label="在新标签页打开"]').click();
    expect(window.open).toHaveBeenCalledWith(frame.src, '_blank');
    await preview._test.refreshCurrent(true);
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:https://panel.test/1');
    preview.close();
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:https://panel.test/2');
    window.close();
  });

  it('retains PDF URLs while docked or hidden and releases all tabs on close', async () => {
    const { window, preview } = setup();
    await preview.openFile('/tmp/one.pdf');
    window.document.querySelector('.fp-btn-placement').click();
    await preview.openFile('/tmp/two.pdf');
    window.document.querySelector('.fp-overlay:not(.fp-dock) .fp-btn-placement').click();
    window.document.querySelector('.fp-dock .fp-btn-placement').click();
    expect(window.URL.revokeObjectURL).not.toHaveBeenCalled();
    preview.closeDocked();
    expect(window.URL.revokeObjectURL.mock.calls).toEqual([
      ['blob:https://panel.test/1'], ['blob:https://panel.test/2'],
    ]);
    window.close();
  });

  it('releases PDF URLs when a slow response arrives after closing', async () => {
    const { window, preview, fetch } = setup();
    const originalFetch = fetch.getMockImplementation();
    let release;
    fetch.mockImplementation((url, options) => url.includes('/raw')
      ? new Promise((resolve) => { release = () => resolve({ ok: true, blob: async () => new window.Blob(['pdf']) }); })
      : originalFetch(url, options));
    const opening = preview.openFile('/tmp/slow.pdf');
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    preview.close();
    release();
    await opening;
    expect(window.document.querySelector('.fp-overlay')).toBeNull();
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:https://panel.test/1');
    window.close();
  });

  it('reports a PDF authentication failure without creating a viewer URL', async () => {
    const { window, preview, fetch } = setup();
    const originalFetch = fetch.getMockImplementation();
    fetch.mockImplementation((url, options) => url.includes('/raw')
      ? Promise.resolve({ ok: false, status: 401 }) : originalFetch(url, options));
    await preview.openFile('/tmp/report.pdf');
    expect(window.document.querySelector('.fp-error').textContent).toContain('PDF 加载失败（HTTP 401）');
    expect(window.URL.createObjectURL).not.toHaveBeenCalled();
    preview.close();
    window.close();
  });

  it('streams large HTML files via /raw without /content and opens a new browser tab on the web', async () => {
    const { window, preview, fetch, headers, setContent } = setup();
    const big = '<!doctype html><html><head><title>Big</title></head><body><p>' + 'z'.repeat(3_500_000) + '</p></body></html>';
    setContent(big);
    await preview.openFile('/tmp/large-report.html', '%1');
    expect(fetch.mock.calls.some(([url]) => url.includes('/content'))).toBe(false);
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/n/remote/api/files/raw?'), {
      headers, cache: 'no-store',
    });
    const frame = window.document.querySelector('.fp-html-wrap iframe');
    expect(frame.srcdoc).toContain('z'.repeat(100));

    const popup = { location: '' };
    window.open = vi.fn(() => popup);
    window.document.querySelector('.fp-btn-more').click();
    expect(window.document.querySelector('.fp-menu [aria-label="在新标签页打开"]')).not.toBeNull();
    expect(window.document.querySelector('.fp-menu [aria-label="在浏览器中打开"]')).toBeNull();
    window.document.querySelector('.fp-menu [aria-label="在新标签页打开"]').click();
    await vi.waitFor(() => expect(popup.location).toMatch(/^blob:/));
    expect(window.open).toHaveBeenCalledWith('', '_blank');
    preview.close();
    window.close();
  });

  it('opens HTML, PDF and image previews in the macOS default browser via anymuxOpenBrowser', async () => {
    const postMessage = vi.fn();
    const { window, preview } = setup(1440, true, { openBrowserHandler: { postMessage }, isolatedPreviewPopups: true });
    window.open = vi.fn();

    await preview.openFile('/tmp/report.html', '%1');
    window.document.querySelector('.fp-btn-more').click();
    expect(window.document.querySelector('.fp-menu [aria-label="在新标签页打开"]')).toBeNull();
    const openBrowserItem = window.document.querySelector('.fp-menu [aria-label="在浏览器中打开"]');
    expect(openBrowserItem).not.toBeNull();
    openBrowserItem.click();
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));
    expect(postMessage.mock.calls[0][0]).toMatchObject({
      filename: 'report.html',
      html: expect.stringContaining('sandbox="allow-scripts allow-popups"'),
    });
    expect(window.open).not.toHaveBeenCalled();

    await preview.openFile('/tmp/doc.pdf', '%1');
    window.document.querySelector('.fp-btn-more').click();
    window.document.querySelector('.fp-menu [aria-label="在浏览器中打开"]').click();
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(2));
    expect(postMessage.mock.calls[1][0]).toEqual({
      dataBase64: Buffer.from('%PDF-1.7').toString('base64'),
      filename: 'doc.pdf',
    });

    await preview.openFile('/tmp/pic.png', '%1');
    window.document.querySelector('.fp-btn-more').click();
    window.document.querySelector('.fp-menu [aria-label="在浏览器中打开"]').click();
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledTimes(3));
    expect(postMessage.mock.calls[2][0]).toEqual({
      dataBase64: Buffer.from('PNGDATA').toString('base64'),
      filename: 'pic.png',
    });
    expect(window.open).not.toHaveBeenCalled();

    preview.close();
    window.close();
  });

  it('omits allow-popups for srcdoc and standalone exports inside legacy macOS native shells without __anymuxIsolatedPreviewPopups', async () => {
    const postMessage = vi.fn();
    const legacy = setup(1440, true, { openBrowserHandler: { postMessage }, isolatedPreviewPopups: false });
    await legacy.preview.openFile('/tmp/legacy-report.html', '%1');
    const legacyFrame = legacy.window.document.querySelector('.fp-html-wrap iframe');
    expect(legacyFrame.getAttribute('sandbox')).toBe('allow-scripts');
    const legacyExport = new JSDOM((await legacy.preview._test.buildStandaloneDoc()).html);
    expect(legacyExport.window.document.querySelector('iframe').getAttribute('sandbox')).toBe('allow-scripts');
    legacyExport.window.close();
    legacy.preview.close();
    legacy.window.close();

    const upgraded = setup(1440, true, { openBrowserHandler: { postMessage }, isolatedPreviewPopups: true });
    await upgraded.preview.openFile('/tmp/upgraded-report.html', '%1');
    const upgradedFrame = upgraded.window.document.querySelector('.fp-html-wrap iframe');
    expect(upgradedFrame.getAttribute('sandbox')).toBe('allow-scripts allow-popups');
    const upgradedExport = new JSDOM((await upgraded.preview._test.buildStandaloneDoc()).html);
    expect(upgradedExport.window.document.querySelector('iframe').getAttribute('sandbox')).toBe('allow-scripts allow-popups');
    upgradedExport.window.close();
    upgraded.preview.close();
    upgraded.window.close();
  });

  it('renders mobile PDF native new-tab card with eager blob fetch, sync window.open, retry on failure, and >=44px targets (B-GIT-6 Option 1)', async () => {
    const { window, preview, fetch, headers } = setup(390);
    const originalFetch = fetch.getMockImplementation();
    let releaseRaw;
    fetch.mockImplementation((url, options) => url.includes('/raw')
      ? new Promise((resolve) => {
        releaseRaw = () => resolve({ ok: true, status: 200, blob: async () => new window.Blob(['%PDF-1.7'], { type: 'application/pdf' }) });
      })
      : originalFetch(url, options));

    const opening = preview.openFile('/tmp/mobile-manual.pdf', '%1');
    await vi.waitFor(() => expect(releaseRaw).toBeTypeOf('function'));

    // Before commit finishes, slow fetch settles; check loading state inside rendered body if opened after failure/retry:
    releaseRaw();
    await opening;

    // No <iframe> on mobile; clean preview card with filename + primary open button + download button
    expect(window.document.querySelector('.fp-pdf-wrap iframe')).toBeNull();
    const wrap = window.document.querySelector('.fp-pdf-wrap.fp-pdf-wrap-mobile');
    expect(wrap).not.toBeNull();
    expect(wrap.querySelector('.fp-pdf-mobile-name').textContent).toBe('mobile-manual.pdf');
    const openBtn = wrap.querySelector('.fp-pdf-mobile-open');
    const downloadBtn = wrap.querySelector('.fp-pdf-mobile-download');
    expect(openBtn.textContent).toBe('在新标签页打开 PDF');
    expect(openBtn.disabled).toBe(false);
    expect(downloadBtn.textContent).toBe('下载 PDF');
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/n/remote/api/files/raw?'), {
      headers, cache: 'no-store',
    });

    // Tapping open button calls window.open(blobUrl, '_blank') synchronously inside click handler
    window.open = vi.fn();
    openBtn.click();
    expect(window.open).toHaveBeenCalledTimes(1);
    expect(window.open).toHaveBeenCalledWith('blob:https://panel.test/1', '_blank');

    // Header "在新标签页打开" action also works on mobile without iframe
    window.document.querySelector('.fp-btn-more').click();
    window.document.querySelector('.fp-menu [aria-label="在新标签页打开"]').click();
    expect(window.open).toHaveBeenCalledTimes(2);
    expect(window.open).toHaveBeenLastCalledWith('blob:https://panel.test/1', '_blank');

    // Closing revokes mobile PDF blob URL cleanly
    preview.close();
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:https://panel.test/1');

    // Failure & retry flow on mobile PDF card
    let attempts = 0;
    let releaseRetry;
    fetch.mockImplementation((url, options) => {
      if (!String(url).includes('/raw')) return originalFetch(url, options);
      attempts += 1;
      if (attempts === 1) return Promise.resolve({ ok: false, status: 500 });
      return new Promise((resolve) => {
        releaseRetry = () => resolve({ ok: true, status: 200, blob: async () => new window.Blob(['%PDF-1.7'], { type: 'application/pdf' }) });
      });
    });

    await preview.openFile('/tmp/retry-doc.pdf', '%1');
    const retryCard = window.document.querySelector('.fp-pdf-mobile-card');
    expect(retryCard).not.toBeNull();
    const retryOpenBtn = retryCard.querySelector('.fp-pdf-mobile-open');
    expect(retryOpenBtn.textContent).toBe('重试加载 PDF');
    expect(retryOpenBtn.disabled).toBe(false);
    expect(retryCard.querySelector('.fp-pdf-mobile-status').textContent).toContain('HTTP 500');

    // Click retry -> button enters disabled loading state until blob arrives, then opens synchronously
    retryOpenBtn.click();
    expect(retryOpenBtn.disabled).toBe(true);
    expect(retryOpenBtn.getAttribute('aria-busy')).toBe('true');
    await vi.waitFor(() => expect(releaseRetry).toBeTypeOf('function'));
    releaseRetry();
    await new Promise((r) => setTimeout(r, 0));
    expect(retryOpenBtn.disabled).toBe(false);
    expect(retryOpenBtn.textContent).toBe('在新标签页打开 PDF');
    retryOpenBtn.click();
    expect(window.open).toHaveBeenLastCalledWith('blob:https://panel.test/2', '_blank');

    // CSS enforces >=44px touch targets for mobile PDF actions
    const filesCss = readFileSync('plugins/files/client/css/files.css', 'utf8');
    expect(filesCss).toMatch(/\.fp-pdf-mobile-open,\s*\.fp-pdf-mobile-download\s*\{[^}]*min-width:\s*44px;\s*min-height:\s*44px;/);

    preview.close();
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:https://panel.test/2');

    // Slow fetch resolving after mobile PDF modal closed immediately revokes blob URL
    let releaseLate;
    fetch.mockImplementation((url, options) => String(url).includes('/raw')
      ? new Promise((resolve) => {
        releaseLate = () => resolve({ ok: true, status: 200, blob: async () => new window.Blob(['%PDF-1.7'], { type: 'application/pdf' }) });
      })
      : originalFetch(url, options));
    const lateOpen = preview.openFile('/tmp/late.pdf', '%1');
    await vi.waitFor(() => expect(releaseLate).toBeTypeOf('function'));
    preview.close();
    releaseLate();
    await lateOpen;
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:https://panel.test/3');

    window.close();
  });

  it('hides "导出渲染后的 HTML" for HTML, PDF and image previews while keeping "下载原文件"', async () => {
    for (const width of [1440, 390]) {
      const { window, preview } = setup(width);

      await preview.openFile('/tmp/report.html', '%1');
      window.document.querySelector('.fp-btn-more').click();
      let labels = Array.from(window.document.querySelectorAll('.fp-menu .fp-menu-label')).map((el) => el.textContent);
      expect(labels).toContain('下载原文件');
      expect(labels).not.toContain('导出渲染后的 HTML');
      window.document.querySelector('.fp-menu [aria-label="查看源码"]').click();
      window.document.querySelector('.fp-btn-more').click();
      labels = Array.from(window.document.querySelectorAll('.fp-menu .fp-menu-label')).map((el) => el.textContent);
      expect(labels).toContain('下载原文件');
      expect(labels).not.toContain('导出渲染后的 HTML');

      await preview.openFile('/tmp/doc.pdf', '%1');
      window.document.querySelector('.fp-btn-more').click();
      labels = Array.from(window.document.querySelectorAll('.fp-menu .fp-menu-label')).map((el) => el.textContent);
      expect(labels).toContain('下载原文件');
      expect(labels).not.toContain('导出渲染后的 HTML');

      await preview.openFile('/tmp/pic.png', '%1');
      window.document.querySelector('.fp-btn-more').click();
      labels = Array.from(window.document.querySelectorAll('.fp-menu .fp-menu-label')).map((el) => el.textContent);
      expect(labels).toContain('下载原文件');
      expect(labels).not.toContain('导出渲染后的 HTML');

      preview.close();
      window.close();
    }
  });

  it('uses POST /api/download-tickets on mobile (AnymuxAndroid link click vs iOS location.assign), falls back cleanly on old servers, and surfaces headered 404 errors', async () => {
    const spyAssign = (src) => src.replaceAll('window.location.assign(', 'window.__assignSpy(');

    // 1. Android WebView client: issues ticket and triggers <a href="/dl/..." download> without location.assign
    const androidEnv = setup(390, false, { sourceTransform: spyAssign });
    Object.defineProperty(androidEnv.window.navigator, 'userAgent', {
      value: 'Mozilla/5.0 AnymuxAndroid/1.0.0',
      configurable: true,
    });
    const androidAssign = vi.fn();
    androidEnv.window.__assignSpy = androidAssign;
    const androidClicks = [];
    const origClick = androidEnv.window.HTMLAnchorElement.prototype.click;
    androidEnv.window.HTMLAnchorElement.prototype.click = function () {
      androidClicks.push({ href: this.getAttribute('href'), download: this.download, connected: this.isConnected });
      return origClick.apply(this, arguments);
    };
    const origAndroidFetch = androidEnv.fetch.getMockImplementation();
    androidEnv.fetch.mockImplementation((url, options) => {
      if (url === '/api/download-tickets') {
        expect(options.method).toBe('POST');
        expect(JSON.parse(options.body)).toEqual({ path: '/tmp/report.html', serverId: 'remote' });
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: { get: (k) => (k.toLowerCase() === 'x-anymux-download-ticket' ? '1' : null) },
          json: async () => ({
            success: true,
            data: { ticket: 'a'.repeat(32), filename: 'report.html', url: '/dl/' + 'a'.repeat(32) + '/report.html' },
          }),
        });
      }
      return origAndroidFetch(url, options);
    });
    await androidEnv.preview.openFile('/tmp/report.html', '%1');
    androidEnv.window.document.querySelector('.fp-btn-more').click();
    androidEnv.window.document.querySelector('.fp-menu [aria-label="下载原文件"]').click();
    await vi.waitFor(() => expect(androidClicks).toHaveLength(1));
    expect(androidClicks[0]).toEqual({
      href: '/dl/' + 'a'.repeat(32) + '/report.html',
      download: 'report.html',
      connected: true,
    });
    expect(androidAssign).not.toHaveBeenCalled();
    androidEnv.preview.close();
    androidEnv.window.close();

    // 2. iOS Safari: issues ticket for mobile PDF download and navigates via location.assign
    const iosEnv = setup(390, false, { sourceTransform: spyAssign });
    Object.defineProperty(iosEnv.window.navigator, 'userAgent', {
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)',
      configurable: true,
    });
    const iosAssign = vi.fn();
    iosEnv.window.__assignSpy = iosAssign;
    const origIosFetch = iosEnv.fetch.getMockImplementation();
    iosEnv.fetch.mockImplementation((url, options) => {
      if (url === '/api/download-tickets') {
        expect(JSON.parse(options.body)).toEqual({ path: '/tmp/mobile.pdf', serverId: 'remote' });
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: { get: (k) => (k.toLowerCase() === 'x-anymux-download-ticket' ? '1' : null) },
          json: async () => ({
            success: true,
            data: { ticket: 'b'.repeat(32), filename: 'mobile.pdf', url: '/dl/' + 'b'.repeat(32) + '/mobile.pdf' },
          }),
        });
      }
      return origIosFetch(url, options);
    });
    await iosEnv.preview.openFile('/tmp/mobile.pdf', '%1');
    iosEnv.window.document.querySelector('.fp-pdf-mobile-download').click();
    await vi.waitFor(() => expect(iosAssign).toHaveBeenCalledWith('/dl/' + 'b'.repeat(32) + '/mobile.pdf'));
    iosEnv.preview.close();
    iosEnv.window.close();

    // 3. Un-restarted server 404 (missing X-Anymux-Download-Ticket header) falls back to hardened _blobDownload (application/octet-stream)
    const fallbackEnv = setup(390);
    const createdBlobs = [];
    const origCreateObjectURL = fallbackEnv.window.URL.createObjectURL;
    fallbackEnv.window.URL.createObjectURL = vi.fn((b) => {
      createdBlobs.push(b);
      return origCreateObjectURL(b);
    });
    const origFallbackFetch = fallbackEnv.fetch.getMockImplementation();
    const rawFetches = [];
    fallbackEnv.fetch.mockImplementation((url, options) => {
      if (url === '/api/download-tickets') {
        return Promise.resolve({ ok: false, status: 404, headers: { get: () => null }, json: async () => ({ success: false, error: 'Not found' }) });
      }
      if (String(url).includes('/api/files/raw') && String(url).includes('download=1')) {
        rawFetches.push(String(url));
        return Promise.resolve({
          ok: true,
          status: 200,
          blob: async () => new fallbackEnv.window.Blob(['<!doctype html><h1>Report</h1>'], { type: 'text/plain' }),
        });
      }
      return origFallbackFetch(url, options);
    });
    await fallbackEnv.preview.openFile('/tmp/report.html', '%1');
    fallbackEnv.window.document.querySelector('.fp-btn-more').click();
    fallbackEnv.window.document.querySelector('.fp-menu [aria-label="下载原文件"]').click();
    await vi.waitFor(() => expect(createdBlobs).toHaveLength(1));
    expect(rawFetches.some((u) => u.includes('download=1'))).toBe(true);
    expect(createdBlobs[0].type).toBe('application/octet-stream');
    fallbackEnv.preview.close();
    fallbackEnv.window.close();

    // 4. Real 404 WITH X-Anymux-Download-Ticket: 1 does NOT fall back to /api/files/raw and toasts error
    const missingEnv = setup(390);
    const toasts = [];
    missingEnv.window.AppShell = { toast: (msg) => toasts.push(msg) };
    const origMissingFetch = missingEnv.fetch.getMockImplementation();
    let rawDownloadCalls = 0;
    missingEnv.fetch.mockImplementation((url, options) => {
      if (url === '/api/download-tickets') {
        return Promise.resolve({
          ok: false,
          status: 404,
          headers: { get: (k) => (k.toLowerCase() === 'x-anymux-download-ticket' ? '1' : null) },
          json: async () => ({ success: false, error: 'Path not found' }),
        });
      }
      if (String(url).includes('/api/files/raw') && String(url).includes('download=1')) rawDownloadCalls += 1;
      return origMissingFetch(url, options);
    });
    await missingEnv.preview.openFile('/tmp/report.html', '%1');
    missingEnv.window.document.querySelector('.fp-btn-more').click();
    missingEnv.window.document.querySelector('.fp-menu [aria-label="下载原文件"]').click();
    await vi.waitFor(() => expect(toasts.some((m) => m.includes('Path not found'))).toBe(true));
    expect(rawDownloadCalls).toBe(0);
    missingEnv.preview.close();
    missingEnv.window.close();
  });

  it('aligns More menu capabilities across PDF, video, archive, SQLite, and error states without consecutive separators', async () => {
    const { window, preview, fetch } = setup(1440);
    const origFetch = fetch.getMockImplementation();
    window.eval(readFileSync('plugins/ui/client/js/blocks-kit.js', 'utf8'));
    window.eval(readFileSync('plugins/files/client/js/file-blocks.js', 'utf8'));
    window.Blocks.renderSqlite = vi.fn((body) => {
      const wrap = window.document.createElement('div');
      wrap.className = 'blk-db';
      wrap.setAttribute('data-fp-hold-refresh', '');
      body.replaceChildren(wrap);
      return true;
    });

    fetch.mockImplementation(async (url, opts) => {
      const parsed = new URL(url, window.location.href);
      const path = parsed.searchParams.get('path') || '';
      if (parsed.pathname.endsWith('/info')) {
        if (path.endsWith('.mp4')) return { status: 200, json: async () => ({ success: true, data: { absPath: path, isVideo: true, size: 100, mtimeMs: 1 } }) };
        if (path.endsWith('.zip')) return { status: 200, json: async () => ({ success: true, data: { absPath: path, isArchive: true, archiveType: 'zip', size: 100, mtimeMs: 1 } }) };
        if (path.endsWith('.db')) return { status: 200, json: async () => ({ success: true, data: { absPath: path, isSqlite: true, size: 100, mtimeMs: 1 } }) };
        if (path.endsWith('.broken')) return { status: 413, json: async () => ({ success: false, error: 'File too large', data: { absPath: path } }) };
      }
      if (parsed.pathname.endsWith('/archive')) {
        return { status: 200, json: async () => ({ success: true, data: { absPath: path, archiveType: 'zip', totalCount: 0, entries: [], truncated: false } }) };
      }
      return origFetch(url, opts);
    });

    const inspectMenu = () => {
      window.document.querySelector('.fp-btn-more').click();
      const children = Array.from(window.document.querySelectorAll('.fp-menu > *'));
      for (let i = 1; i < children.length; i++) {
        expect(children[i].classList.contains('fp-menu-sep') && children[i - 1].classList.contains('fp-menu-sep')).toBe(false);
      }
      const labels = Array.from(window.document.querySelectorAll('.fp-menu .fp-menu-label')).map((el) => el.textContent);
      window.document.querySelector('.fp-btn-more').click();
      return labels;
    };

    // PDF: only open-in-new-tab + download (no copy/share/export HTML)
    await preview.openFile('/tmp/spec.pdf', '%1');
    let labels = inspectMenu();
    expect(labels).toContain('在新标签页打开');
    expect(labels).toContain('下载原文件');
    for (const forbidden of ['带格式复制', '不带格式复制', '复制源码', '生成内网分享链接', '导出渲染后的 HTML']) {
      expect(labels).not.toContain(forbidden);
    }

    // Video, Archive, SQLite: only download (no open-in-new-tab / copy / share / export HTML)
    for (const p of ['/tmp/demo.mp4', '/tmp/bundle.zip', '/tmp/store.db']) {
      await preview.openFile(p, '%1');
      labels = inspectMenu();
      expect(labels).toContain('下载原文件');
      for (const forbidden of ['在新标签页打开', '在浏览器中打开', '带格式复制', '不带格式复制', '复制源码', '生成内网分享链接', '导出渲染后的 HTML']) {
        expect(labels).not.toContain(forbidden);
      }
    }
    expect(window.document.querySelector('.fp-btn-refresh').classList.contains('is-live')).toBe(false);

    // Restored failed preview (keepFailedPreview): only download, and share refuses
    const toasts = [];
    window.AppShell = { toast: (m) => toasts.push(m) };
    await preview.openFile('/tmp/huge.broken', '%1', { restoring: true });
    labels = inspectMenu();
    expect(labels).toEqual(['最大化预览', '下载原文件']);
    expect(window.document.querySelector('.fp-btn-refresh').classList.contains('is-live')).toBe(false);

    preview.close();
    window.close();
  });

  it('opens web image previews in a new tab via authenticated Blob snapshot instead of raw /api/files/raw URL', async () => {
    const { window, preview } = setup(1440);
    await preview.openFile('/tmp/pic.png', '%1');
    const popup = { location: '', close: vi.fn() };
    window.open = vi.fn(() => popup);

    window.document.querySelector('.fp-btn-more').click();
    const labels = Array.from(window.document.querySelectorAll('.fp-menu .fp-menu-label')).map((el) => el.textContent);
    expect(labels).toContain('在新标签页打开');
    expect(labels).toContain('生成内网分享链接');
    expect(labels).not.toContain('带格式复制');
    expect(labels).not.toContain('不带格式复制');
    expect(labels).not.toContain('复制源码');

    window.document.querySelector('.fp-menu [aria-label="在新标签页打开"]').click();
    expect(window.open).toHaveBeenCalledWith('', '_blank');
    expect(window.open.mock.calls.some(([url]) => String(url).includes('/api/files/raw'))).toBe(false);
    await vi.waitFor(() => expect(popup.location).toMatch(/^blob:/));

    preview.close();
    window.close();
  });
});
