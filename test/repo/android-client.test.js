import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync('android/app/src/main/assets/native-client.js', 'utf8');
let win;
afterEach(() => win?.close());
function setup(hash = '#/settings') {
  win = new JSDOM('<main id="ms-view"></main>', {
    url: 'https://panel.example/' + hash, runScripts: 'outside-only', pretendToBeVisual: true,
  }).window;
  const messages = [];
  win.TmuxAndroid = { postMessage: raw => messages.push(JSON.parse(raw)) };
  win.eval(source);
  return messages;
}

describe('Android workspace integration', () => {
  it('provides connection settings after route rerenders without duplicating buttons', async () => {
    const messages = setup();
    const host = win.document.getElementById('ms-view');
    host.innerHTML = '<h1>设置</h1>';
    await new Promise(resolve => win.setTimeout(resolve, 0));
    win.dispatchEvent(new win.HashChangeEvent('hashchange'));
    expect(host.querySelectorAll('#android-client-settings')).toHaveLength(1);
    host.querySelector('button').click();
    expect(messages.at(-1)).toEqual({ type: 'settings' });
  });

  it('closes the foremost overlay before leaving a tmux workspace', () => {
    setup('#/terminal');
    let paletteOpen = true;
    let contextMenuOpen = true;
    win.CommandPalette = { isOpen: () => paletteOpen, close: () => { paletteOpen = false; } };
    win.ContextMenu = { isOpen: () => contextMenuOpen, close: vi.fn(() => { contextMenuOpen = false; }) };
    win.AppShell = {
      isMobileWorkspaceOpen: () => false,
      hideServerPicker: vi.fn(() => { win.document.getElementById('ms-server-popover').hidden = true; }),
    };
    win.FilePreview = { closeModal: vi.fn(() => win.document.querySelector('.fp-overlay').remove()) };
    const closeSvg = vi.fn(() => { win.document.__fpActiveSvgDialogClose = null; });
    const closeMermaid = vi.fn(() => { win.document.__fpActiveMermaidDialogClose = null; });
    win.document.__fpActiveSvgDialogClose = closeSvg;
    win.document.__fpActiveMermaidDialogClose = closeMermaid;
    win.document.body.insertAdjacentHTML(
      'beforeend',
      '<div class="fp-overlay"></div>'
        + '<div class="fp-share-overlay"></div>'
        + '<div class="modal-overlay"></div>'
        + '<div class="fab-form-overlay show"></div>'
        + '<div id="ms-server-popover"></div>',
    );
    const shareEl = win.document.querySelector('.fp-share-overlay');
    shareEl.addEventListener('click', () => shareEl.remove());
    const modalEl = win.document.querySelector('.modal-overlay');
    modalEl.addEventListener('click', () => modalEl.remove());
    const fabEl = win.document.querySelector('.fab-form-overlay');
    fabEl.addEventListener('click', () => fabEl.remove());

    expect(win.__tmuxAndroidBack()).toBe(true); // CommandPalette
    expect(closeSvg).not.toHaveBeenCalled();
    expect(win.__tmuxAndroidBack()).toBe(true); // SVG dialog
    expect(closeSvg).toHaveBeenCalledOnce();
    expect(win.__tmuxAndroidBack()).toBe(true); // Mermaid dialog
    expect(closeMermaid).toHaveBeenCalledOnce();
    expect(win.__tmuxAndroidBack()).toBe(true); // Share overlay
    expect(win.document.querySelector('.fp-share-overlay')).toBeNull();
    expect(win.__tmuxAndroidBack()).toBe(true); // ContextMenu
    expect(win.ContextMenu.close).toHaveBeenCalledOnce();
    expect(win.__tmuxAndroidBack()).toBe(true); // .modal-overlay
    expect(win.document.querySelector('.modal-overlay')).toBeNull();
    expect(win.__tmuxAndroidBack()).toBe(true); // .fab-form-overlay.show
    expect(win.document.querySelector('.fab-form-overlay.show')).toBeNull();
    expect(win.__tmuxAndroidBack()).toBe(true); // #ms-server-popover
    expect(win.AppShell.hideServerPicker).toHaveBeenCalledOnce();
    expect(win.FilePreview.closeModal).not.toHaveBeenCalled();
    expect(win.__tmuxAndroidBack()).toBe(true); // FilePreview modal
    expect(win.FilePreview.closeModal).toHaveBeenCalledOnce();
    expect(win.__tmuxAndroidBack()).toBe(false);
  });

  it('adapts existing text and PNG clipboard actions to the native channel', () => {
    const messages = setup();
    win.webkit.messageHandlers.anymuxClipboard.postMessage({ text: 'echo hello' });
    win.webkit.messageHandlers.anymuxClipboard.postMessage({ pngBase64: 'YWJj' });
    expect(messages.slice(-2)).toEqual([
      { type: 'clipboard', text: 'echo hello' }, { type: 'clipboard', pngBase64: 'YWJj' },
    ]);
  });

  it('restores the native client theme without syncing when no saved appearance exists and reports later manual theme changes', () => {
    const messages = setup();
    win.__tmuxAndroidInstalled = false;
    win.__tmuxAndroidTheme = 'oyster';
    win.Theme = { apply: vi.fn(id => { win.document.documentElement.dataset.theme = id; }) };
    win.eval(source);
    expect(win.Theme.apply).toHaveBeenCalledWith('oyster', { persist: false, sync: false });
    expect(messages.at(-1)).toMatchObject({ type: 'theme', id: 'oyster' });
    win.document.documentElement.dataset.theme = 'deep-current';
    win.document.dispatchEvent(new win.Event('tmux-theme-change'));
    expect(messages.at(-1)).toMatchObject({ type: 'theme', id: 'deep-current' });
  });

  it('does not overwrite saved v4 appearance with injected Android theme on page load', () => {
    const messages = setup();
    win.__tmuxAndroidInstalled = false;
    win.__tmuxAndroidTheme = 'oyster';
    win.localStorage.setItem('anymux_appearance_v4', JSON.stringify({ version: 4 }));
    win.Theme = { apply: vi.fn() };
    win.eval(source);
    expect(win.Theme.apply).not.toHaveBeenCalled();
    expect(messages.at(-1)).toMatchObject({ type: 'theme' });
  });

  it('exports renderer-owned Blob downloads through the Android document picker', async () => {
    const messages = setup();
    win.fetch = vi.fn(async () => ({ ok: true, blob: async () => new win.Blob(['hello'], { type: 'text/plain' }) }));
    const link = win.document.createElement('a');
    link.href = 'blob:https://panel.example/export'; link.download = 'notes.txt';
    win.document.body.append(link);
    const click = new win.MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(messages).toContainEqual({ type: 'download', name: 'notes.txt', mime: 'text/plain', data: 'aGVsbG8=' }));
  });

  it('rejects oversized in-memory exports with a visible explanation', async () => {
    const messages = setup();
    win.fetch = vi.fn(async () => ({ ok: true, blob: async () => ({ size: 17 * 1024 * 1024 }) }));
    const link = win.document.createElement('a');
    link.href = 'blob:https://panel.example/large'; link.download = 'large.zip';
    win.document.body.append(link); link.click();
    await vi.waitFor(() => expect(messages).toContainEqual({ type: 'notice', text: '文件超过 16 MB，请在浏览器中下载' }));
    expect(messages.some(message => message.type === 'download')).toBe(false);
  });

  it('streams same-origin HTTP downloads without copying them into JavaScript memory', () => {
    const messages = setup();
    win.fetch = vi.fn();
    const link = win.document.createElement('a');
    link.href = '/api/files/download?path=large.zip'; link.download = 'large.zip';
    win.document.body.append(link); link.click();
    expect(win.fetch).not.toHaveBeenCalled();
    expect(messages.at(-1)).toEqual({ type: 'downloadUrl', url: link.href, name: 'large.zip' });
  });

  it('dismisses stacked .modal-overlay topmost-first before .ms-modal-backdrop and L2 workspace sheet', () => {
    setup();
    const order = [];
    const closeWs = vi.fn(() => { order.push('workspace'); });
    win.AppShell = {
      isMobileWorkspaceOpen: () => !order.includes('workspace'),
      closeMobileWorkspaceSheet: closeWs,
    };
    win.document.body.insertAdjacentHTML(
      'beforeend',
      '<div class="ms-modal-backdrop"></div>'
      + '<div class="modal-overlay" data-id="first"></div>'
      + '<div class="modal-overlay" data-id="top"></div>',
    );
    const msModal = win.document.querySelector('.ms-modal-backdrop');
    msModal.addEventListener('click', () => { order.push('ms-modal'); msModal.hidden = true; });
    win.document.querySelectorAll('.modal-overlay').forEach((el) => {
      el.addEventListener('click', () => { order.push('modal:' + el.dataset.id); el.remove(); });
    });

    expect(win.__tmuxAndroidBack()).toBe(true);
    expect(win.__tmuxAndroidBack()).toBe(true);
    expect(win.__tmuxAndroidBack()).toBe(true);
    expect(win.__tmuxAndroidBack()).toBe(true);
    expect(win.__tmuxAndroidBack()).toBe(false);
    expect(order).toEqual(['modal:top', 'modal:first', 'ms-modal', 'workspace']);
  });

  it('handles 0-byte empty Blob exports and normalizes non-.txt text MIME types to application/octet-stream', async () => {
    const messages = setup();
    win.fetch = vi.fn(async (url) => {
      if (url === 'blob:https://panel.example/empty') {
        return { ok: true, blob: async () => new win.Blob([], { type: 'text/plain' }) };
      }
      if (url === 'blob:https://panel.example/html') {
        return { ok: true, blob: async () => new win.Blob(['<h1>hi</h1>'], { type: 'text/html' }) };
      }
      return { ok: true, blob: async () => new win.Blob(['# md'], { type: 'text/markdown' }) };
    });

    const linkEmpty = win.document.createElement('a');
    linkEmpty.href = 'blob:https://panel.example/empty';
    linkEmpty.download = 'empty.bin';
    win.document.body.append(linkEmpty);
    linkEmpty.click();
    await vi.waitFor(() => expect(messages).toContainEqual({
      type: 'download',
      name: 'empty.bin',
      mime: 'application/octet-stream',
      data: '',
    }));

    const linkHtml = win.document.createElement('a');
    linkHtml.href = 'blob:https://panel.example/html';
    linkHtml.download = 'report.html';
    win.document.body.append(linkHtml);
    linkHtml.click();
    await vi.waitFor(() => expect(messages).toContainEqual({
      type: 'download',
      name: 'report.html',
      mime: 'application/octet-stream',
      data: Buffer.from('<h1>hi</h1>').toString('base64'),
    }));

    const linkMd = win.document.createElement('a');
    linkMd.href = 'blob:https://panel.example/md';
    linkMd.download = 'SKILL.md';
    win.document.body.append(linkMd);
    linkMd.click();
    await vi.waitFor(() => expect(messages).toContainEqual({
      type: 'download',
      name: 'SKILL.md',
      mime: 'application/octet-stream',
      data: Buffer.from('# md').toString('base64'),
    }));
  });

  it('attaches optional Bearer auth on non-/dl/ same-origin HTTP downloads and omits it for /dl/ tickets', () => {
    const messages = setup();
    win.Auth = { getToken: () => 'tok-123' };

    const rawLink = win.document.createElement('a');
    rawLink.href = '/api/files/raw?path=%2Ftmp%2Fa.bin&download=1';
    rawLink.download = 'a.bin';
    win.document.body.append(rawLink);
    rawLink.click();
    expect(messages.at(-1)).toEqual({
      type: 'downloadUrl',
      url: rawLink.href,
      name: 'a.bin',
      auth: 'tok-123',
    });

    const ticketLink = win.document.createElement('a');
    ticketLink.href = '/dl/abcdef0123456789abcdef0123456789/a.bin';
    ticketLink.download = 'a.bin';
    win.document.body.append(ticketLink);
    ticketLink.click();
    expect(messages.at(-1)).toEqual({
      type: 'downloadUrl',
      url: ticketLink.href,
      name: 'a.bin',
    });
  });
});
