import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import xterm from '@xterm/headless';

describe('file modal beside workbench tool tabs', () => {
  it('keeps the modal source and tool draft when a breakpoint hides/reparents the dock', async () => {
    const dom = new JSDOM('<div id="main-layout"><div id="content"><div class="terminal-view"></div></div></div>', { url: 'https://panel.test' });
    const win = dom.window;
    Object.defineProperty(win, 'innerWidth', { configurable: true, value: 1440 });
    const fetch = vi.fn(async (url) => ({ status: 200, json: async () => ({ success: true, data: String(url).includes('/info')
      ? { isDirectory: true, absPath: '/tmp/source', mtimeMs: 1, size: 0 }
      : { absPath: '/tmp/source', parent: '/tmp', entries: [], truncated: false } }) }));
    new Function('window', 'document', 'fetch', 'Auth', readFileSync('plugins/files/client/js/file-preview.js', 'utf8'))(win, win.document, fetch, { headers: () => ({}) });
    const preview = win.FilePreview;
    const frame = win.document.createElement('section');
    const draft = win.document.createElement('textarea'); draft.value = 'unfinished commit'; frame.append(draft);
    const block = { key: 'git1', persistKey: 'git:/tmp/repo', title: 'Git', element: frame, active: true, onClose: vi.fn() };
    try {
      preview.switchViewContext('local', 'view-one'); preview.blockDock.sync([block]);
      await preview.openFile('/tmp/source', '%1', { source: { serverId: 'local', paneId: '%1' } });
      const modal = win.document.querySelector('.fp-overlay:not(.fp-dock)');
      expect(modal).not.toBeNull();
      Object.defineProperty(win, 'innerWidth', { value: 600 }); win.dispatchEvent(new win.Event('resize'));
      preview.blockDock.sync([]);
      expect(modal.isConnected).toBe(true);
      Object.defineProperty(win, 'innerWidth', { value: 1440 }); win.dispatchEvent(new win.Event('resize'));
      preview.blockDock.sync([block]);
      expect(modal.isConnected).toBe(true);
      modal.querySelector('.fp-btn-close').click();
      expect(modal.isConnected).toBe(false);
      expect(block.onClose).not.toHaveBeenCalled();
      expect(draft.value).toBe('unfinished commit');
    } finally { preview.closeDocked(); win.close(); }
  });

  it('invalidates an old native file link source after the client loses its verified instance', async () => {
    const dom = new JSDOM('', { url: 'https://panel.test' }); const win = dom.window;
    const fetch = vi.fn();
    new Function('window', readFileSync('plugins/terminal/client/js/link-detect.js', 'utf8'))(win);
    new Function('window', 'document', 'fetch', 'Auth', 'LinkDetect', readFileSync('plugins/files/client/js/file-preview.js', 'utf8'))(win, win.document, fetch, { headers: () => ({}) }, win.LinkDetect);
    const term = new xterm.Terminal({ cols: 80, rows: 24, allowProposedApi: true }); let provider, verified = true;
    const registration = { dispose: vi.fn() };
    term.registerLinkProvider = (value) => { provider = value; return registration; };
    const linksRegistration = win.FilePreview.registerLinkProvider(term, '%1', () => '%1', { serverId: 'remote', paneId: '%1', isCurrent: () => verified });
    try {
      await new Promise((resolve) => term.write('./src/main.js:12', resolve));
      const links = await new Promise((resolve) => provider.provideLinks(1, resolve));
      expect(links).toHaveLength(1);
      verified = false;
      links[0].activate();
      await Promise.resolve();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      linksRegistration.dispose();
      term.dispose();
      win.close();
    }
    expect(registration.dispose).toHaveBeenCalledOnce();
  });

  it('keeps file modals opened from inside the mobile dock drawer stacked above the drawer (A-GIT-2)', () => {
    const filesCss = readFileSync('plugins/files/client/css/files.css', 'utf8');
    const mobileFilesCss = readFileSync('plugins/files/client/css/mobile-files.css', 'utf8');
    const dom = new JSDOM(
      '<!doctype html><html><head><style>' + filesCss + '\n' + mobileFilesCss + '</style></head>'
      + '<body class="fp-mobile-drawer-open">'
      + '<div class="fp-overlay fp-side fp-dock fp-dock-mobile-drawer"></div>'
      + '<div class="fp-overlay"></div>'
      + '</body></html>',
      { url: 'https://panel.test' },
    );
    const win = dom.window;
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    win.matchMedia = (q) => ({ matches: q.includes('767px'), media: q });
    const drawer = win.document.querySelector('.fp-dock-mobile-drawer');
    const modal = win.document.querySelector('.fp-overlay:not(.fp-side)');
    expect(filesCss).toMatch(/\.fp-dock\.fp-dock-mobile-drawer\s*\{[^}]*z-index:\s*var\(--z-mobile-drawer,\s*12000\)/);
    expect(mobileFilesCss).toMatch(/body\.fp-mobile-drawer-open\s*>\s*\.fp-overlay:not\(\.fp-side\):not\(\.fp-chooser\)/);
    expect(mobileFilesCss).toMatch(/body\.fp-mobile-drawer-closing\s*>\s*\.fp-overlay:not\(\.fp-side\):not\(\.fp-chooser\)[\s\S]*z-index:\s*12600/);
    const stripped = mobileFilesCss.replace(/@media[^{]*\{([\s\S]*)\}\s*$/m, '$1');
    const style = win.document.createElement('style');
    style.textContent = stripped;
    win.document.head.appendChild(style);
    expect(win.getComputedStyle(modal).zIndex).toBe('12600');
    expect(Number(win.getComputedStyle(modal).zIndex)).toBeGreaterThan(12000);
    expect(drawer).not.toBeNull();
    win.close();
  });
});
