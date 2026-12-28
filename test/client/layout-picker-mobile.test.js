import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const layoutPickerSrc = readFileSync('plugins/layouts/client/js/layout-picker.js', 'utf8');

let dom;
afterEach(() => {
  dom?.window.close();
  dom = null;
});

function setupLayoutPicker({ mobile = true } = {}) {
  dom = new JSDOM('<!doctype html><html><body><button data-wb-quick="layout">Layout</button></body></html>', {
    url: 'https://panel.example/',
    runScripts: 'outside-only',
  });
  const win = dom.window;
  win.MobileUI = { isMobile: () => mobile };
  win._showToast = vi.fn();
  win.TerminalTarget = { serverId: 'local', sessionId: '$1', windowId: '@0' };
  win.Api = {
    workspaceUrl: (_sid, p) => '/api/workspace' + p,
    get: vi.fn(async () => ({ panes: [], width: 80, height: 24 })),
    post: vi.fn(async () => ({})),
  };
  win.eval(layoutPickerSrc);
  return { win, doc: win.document };
}

describe('B-SHELL-4 Option 1: LayoutPicker mobile guard', () => {
  it('blocks open() and toggle() on mobile, shows concise toast, and never mounts #lp-view-popover', () => {
    const { win, doc } = setupLayoutPicker({ mobile: true });
    const trigger = doc.querySelector('[data-wb-quick="layout"]');

    win.LayoutPicker.open(trigger);
    expect(doc.getElementById('lp-view-popover')).toBeNull();
    expect(win._showToast).toHaveBeenCalledTimes(1);
    expect(win._showToast).toHaveBeenCalledWith('移动端暂不支持桌面布局切换', 2000);

    win.LayoutPicker.toggle(trigger);
    expect(doc.getElementById('lp-view-popover')).toBeNull();
    expect(win._showToast).toHaveBeenCalledTimes(2);
    expect(win._showToast).toHaveBeenLastCalledWith('移动端暂不支持桌面布局切换', 2000);
  });

  it('falls back to AppShell.toast if _showToast is absent and opens normally on desktop', () => {
    const { win, doc } = setupLayoutPicker({ mobile: false });
    win._showToast = undefined;
    const toastSpy = vi.fn();
    win.AppShell = { toast: toastSpy };
    win.MobileUI = { isMobile: () => true };

    win.LayoutPicker.toggle(doc.querySelector('[data-wb-quick="layout"]'));
    expect(doc.getElementById('lp-view-popover')).toBeNull();
    expect(toastSpy).toHaveBeenCalledWith('移动端暂不支持桌面布局切换');

    // Desktop allows opening normally
    win.MobileUI = { isMobile: () => false };
    win.LayoutPicker.open(doc.querySelector('[data-wb-quick="layout"]'));
    const pop = doc.getElementById('lp-view-popover');
    expect(pop).not.toBeNull();
    expect(pop.hidden).toBe(false);
    win.LayoutPicker.close();
    expect(pop.hidden).toBe(true);
  });
});
