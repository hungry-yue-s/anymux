import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const SLOTS_SRC = readFileSync('plugins/ui/client/js/slots.js', 'utf8');
const MACOS_JS = readFileSync('plugins/macos-permissions/client/js/macos-permissions.js', 'utf8');
const MACOS_CSS = readFileSync('plugins/macos-permissions/client/css/macos-permissions.css', 'utf8');

const doms = [];
afterEach(() => {
  while (doms.length) doms.pop().window.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function samplePayload(fdaStatus = 'granted') {
  return {
    supported: true,
    tmuxFda: fdaStatus,
    panelFda: fdaStatus,
    appPath: '/Applications/Anymux.app',
    guiSession: { supported: true, state: 'attached' },
    permissions: {
      'full-disk-access': { status: fdaStatus, probed: true },
    },
  };
}

describe('macos-permissions mobile UX & deep-link lifecycle (A-SHELL-9/15)', () => {
  it('fetches immediately on cold #/settings/macos-permissions deep-link and mounts view once supported resolves', async () => {
    vi.useFakeTimers();
    const dom = new JSDOM('<div class="ms-content"><div id="ms-view"></div></div>', {
      url: 'https://panel.test/#/settings/macos-permissions',
      runScripts: 'outside-only',
    });
    doms.push(dom);
    const win = dom.window;

    let currentPayload = samplePayload('granted');
    let resolveStatus;
    const statusRequests = [];
    win.Api = {
      get: vi.fn((url) => {
        statusRequests.push(url);
        return new Promise((resolve) => { resolveStatus = () => resolve(currentPayload); });
      }),
      post: vi.fn(async () => ({})),
    };
    win.Router = { current: () => ({ name: 'settings', params: { section: 'macos-permissions' } }) };
    win.AppShell = { render: vi.fn(), escape: (s) => String(s ?? ''), toast: vi.fn() };
    const mountedRoutes = [];
    win.MsApp = {
      _onRoute: vi.fn((route) => {
        mountedRoutes.push(route);
        const view = win.document.getElementById('ms-view');
        const entry = win.PanelSlots.settingsSections.get('macos-permissions');
        view.innerHTML = entry.render();
        return entry.mount(view);
      }),
    };

    win.eval(SLOTS_SRC);
    win.eval(MACOS_JS);

    // Cold deep-link does NOT wait 1200ms before fetching status
    expect(statusRequests).toEqual(['/api/macos-permissions/status']);
    resolveStatus();
    await vi.advanceTimersByTimeAsync(0);

    expect(win.AppShell.render).toHaveBeenCalled();
    expect(mountedRoutes).toContainEqual({ name: 'settings', params: { section: 'macos-permissions' } });
    expect(win.document.querySelector('#macos-permissions-root .macos-perm-row')).not.toBeNull();
  });

  it('skips DOM rewrite on window focus when status HTML is unchanged and preserves scrollTop when status changes', async () => {
    const dom = new JSDOM('<div class="ms-content"><div id="ms-view"><div id="macos-permissions-root"></div></div></div>', {
      url: 'https://panel.test/#/settings/macos-permissions',
      runScripts: 'outside-only',
    });
    doms.push(dom);
    const win = dom.window;

    let payload = samplePayload('denied');
    win.Api = {
      get: vi.fn(async () => payload),
      post: vi.fn(async () => ({})),
    };
    win.AppShell = { render: vi.fn(), escape: (s) => String(s ?? ''), toast: vi.fn() };
    win.eval(SLOTS_SRC);
    win.eval(MACOS_JS);

    await win.PanelSlots.settingsSections.get('macos-permissions').mount(win.document.getElementById('ms-view'));
    const content = win.document.querySelector('.ms-content');
    const host = win.document.getElementById('macos-permissions-root');
    const firstRowBefore = host.querySelector('.macos-perm-row');
    content.scrollTop = 110;

    // Focus with identical status keeps exact same DOM nodes and scrollTop
    win.dispatchEvent(new win.Event('focus'));
    await new Promise((r) => win.setTimeout(r, 10));
    expect(host.querySelector('.macos-perm-row')).toBe(firstRowBefore);
    expect(content.scrollTop).toBe(110);

    // Focus after permission changes updates DOM while preserving scrollTop
    payload = samplePayload('granted');
    win.dispatchEvent(new win.Event('focus'));
    await new Promise((r) => win.setTimeout(r, 10));
    expect(host.querySelector('.macos-perm-row')).not.toBe(firstRowBefore);
    expect(content.scrollTop).toBe(110);
    expect(host.textContent).toContain('已授权');

    expect(MACOS_CSS).toContain('(pointer: coarse) and (max-height: 560px) and (max-width: 1023px)');
  });

  it('does not hijack another settings section if user navigates away from cold deep-link before fetchStatus resolves', async () => {
    vi.useFakeTimers();
    const dom = new JSDOM('<div class="ms-content"><div id="ms-view"></div></div>', {
      url: 'https://panel.test/#/settings/macos-permissions',
      runScripts: 'outside-only',
    });
    doms.push(dom);
    const win = dom.window;

    let currentRoute = { name: 'settings', params: { section: 'macos-permissions' } };
    let resolveStatus;
    win.Api = {
      get: vi.fn(() => new Promise((resolve) => { resolveStatus = () => resolve(samplePayload('granted')); })),
      post: vi.fn(async () => ({})),
    };
    win.Router = { current: () => currentRoute };
    win.AppShell = { render: vi.fn(), escape: (s) => String(s ?? ''), toast: vi.fn() };
    const onRouteSpy = vi.fn();
    win.MsApp = { _onRoute: onRouteSpy };

    win.eval(SLOTS_SRC);
    win.eval(MACOS_JS);

    // User switches to #/settings/terminal before cold deep-link fetch resolves
    currentRoute = { name: 'settings', params: { section: 'terminal' } };
    win.location.hash = '#/settings/terminal';
    win.dispatchEvent(new win.Event('hashchange'));

    resolveStatus();
    await vi.advanceTimersByTimeAsync(0);

    expect(onRouteSpy).not.toHaveBeenCalled();
  });
});
