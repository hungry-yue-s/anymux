import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { parseSessions } from '../../lib/tmux.js';
import { sshGroupSessionName } from '../../lib/ssh-group.js';
import { TmuxProvider } from '../../lib/workspace/tmux-provider.js';
import { indexSource } from '../helpers/pages.js';

const windows = [];
const source = path => readFileSync(path, 'utf8');
const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function fixture() {
  const dom = new JSDOM('<div class="seam-pane"><textarea></textarea></div>', { url: 'https://panel.test/', runScripts: 'outside-only' });
  const window = dom.window;
  windows.push(window);
  window.Router = { current: () => ({ name: 'workbench' }) };
  window.AppShell = { toast: vi.fn() };
  const context = { key: 'same-window', serverId: 'remote', windowId: '@3', paneId: '%9' };
  window.Workbench = { currentContext: () => context, focusedContext: vi.fn(async () => ({ ...context })),
    split: vi.fn(async () => ({})), closePane: vi.fn(async () => ({})) };
  window.Api = { workspaceUrl: (id, path) => `/n/${id}/api/workspace${path}`,
    get: vi.fn(async () => ({ panes: [{ id: '%8' }, { id: '%9' }] })) };
  window.eval(source('plugins/ssh-manager/client/js/pane-shortcuts.js'));
  const press = (key, extra = {}) => {
    const event = new window.KeyboardEvent('keydown', { key, metaKey: true, bubbles: true, cancelable: true, ...extra });
    window.document.querySelector('textarea').dispatchEvent(event);
    return event;
  };
  return { window, context, press };
}
afterEach(() => windows.splice(0).forEach(window => window.close()));

describe('local features on the plugin workbench', () => {
  it('keeps SSH in the main navigation immediately after Terminal on desktop and mobile', () => {
    const dom = new JSDOM(indexSource());
    for (const selector of ['.sidebar-footer', '.mobile-dock']) {
      const routes = [...dom.window.document.querySelectorAll(selector + ' > button')].map(button => button.dataset.route);
      expect(routes.slice(0, 2)).toEqual(['#/terminal/local', '#/ssh']);
    }
    dom.window.close();
  });

  it('never relays local SSH credentials to the server in view', () => {
    const { window } = fixture();
    window.TerminalTarget = { serverId: 'remote' };
    window.eval(source('plugins/ui/client/js/api.js'));
    expect(window.Api.activeUrl('/api/ssh/connections')).toBe('/api/ssh/connections');
    window.eval(source('plugins/ui/client/js/router.js'));
    expect(window.Router.parse('#/ssh')).toEqual({ name: 'ssh', params: {} });
    expect(window.Router.serialize({ name: 'ssh' })).toBe('#/ssh');
  });

  it('splits the current workbench in both directions without an intermediate label dialog', async () => {
    const { window, press } = fixture();
    expect(press('d').defaultPrevented).toBe(true);
    await tick();
    press('D', { shiftKey: true });
    await tick();
    expect(window.Workbench.split.mock.calls).toEqual([
      ['horizontal', null, { label: '' }], ['vertical', null, { label: '' }],
    ]);
  });

  it('closes the focused pane on the owning node and protects the last pane', async () => {
    const { window, press } = fixture();
    press('X', { shiftKey: true });
    await tick();
    expect(window.Api.get).toHaveBeenCalledWith('/n/remote/api/workspace/windows/%403/panes');
    expect(window.Workbench.closePane).toHaveBeenCalledWith('%9');
    window.Workbench.closePane.mockClear();
    window.Api.get.mockResolvedValue({ panes: [{ id: '%9' }] });
    press('X', { shiftKey: true });
    await tick();
    expect(window.Workbench.closePane).not.toHaveBeenCalled();
  });

  it('ignores close results after switching focus to another window', async () => {
    const { window, context, press } = fixture();
    let resolve;
    window.Api.get = () => new Promise(done => { resolve = done; });
    press('X', { shiftKey: true });
    await tick();
    context.key = 'another-window';
    resolve({ panes: [{ id: '%8' }, { id: '%9' }] });
    await tick();
    expect(window.Workbench.closePane).not.toHaveBeenCalled();
  });

  it('keeps group display names separate from encoded tmux targets in both workspace read paths', async () => {
    const name = sshGroupSessionName('生产 | #(literal)');
    expect(parseSessions(`${name}|2|1|123`)[0]).toMatchObject({ name, sshGroup: '生产 | #(literal)' });
    const tmux = { listSessions: async () => [{ id: '$3', name, windows: 0 }], listWindows: async () => [],
      readSnapshot: async () => ({ instanceId: '1:2', sessions: [{ id: '$3', name, windows: 0, windowList: [] }] }) };
    const provider = new TmuxProvider({ tmux });
    for (const sessions of [await provider.getTree(), (await provider.readSnapshot()).sessions]) {
      expect(sessions[0]).toMatchObject({ id: '$3', name, sshGroup: '生产 | #(literal)' });
    }
  });

  it('localizes SSH manager with key-round icon, mobile overflow menu, touch/glass CSS, and exposes listQuickConnections + connectQuick', async () => {
    const css = source('plugins/ssh-manager/client/css/ssh-manager.css');
    expect(css).toContain('html[data-backdrop-active] .ssh-connection');
    expect(css).toContain('.ssh-header-more');
    expect(css).toContain('.ssh-password-input-wrap');
    expect(css).toMatch(/@media\s*\(max-width:\s*767px\)[\s\S]*min-height:\s*44px/);

    const dom = new JSDOM('<main id="content"></main>', { url: 'https://panel.test/', runScripts: 'outside-only' });
    const win = dom.window;
    windows.push(win);
    win.eval(source('plugins/ui/client/js/icon-registry.js'));
    win.state = { sessions: [] };
    win.navigate = vi.fn();
    win.ContextMenu = { open: vi.fn() };
    win.api = {
      get: vi.fn(async () => ({
        data: {
          connections: [{ id: 'ssh-1', label: '跳板机', group: '', host: '10.0.0.8', port: 2222, username: 'ops' }],
          keychains: [],
        },
      })),
      post: vi.fn(async () => ({ data: { session: 'ssh-jump', window: 0, pane: '%3' } })),
    };
    win.eval(source('plugins/ssh-manager/client/js/ssh-manager.js'));

    // Quick API works even before render()
    const quick = await win.SshManager.listQuickConnections();
    expect(quick).toHaveLength(1);
    expect(quick[0].label).toBe('跳板机');
    expect(win.SshManager.getCachedQuickConnections()).toHaveLength(1);

    await win.SshManager.connectQuick('ssh-1');
    expect(win.api.post).toHaveBeenCalledWith('/api/ssh/connections/ssh-1/connect', {});
    expect(win.navigate).toHaveBeenCalledWith('terminal', { currentSession: 'ssh-jump', currentWindow: 0, currentPane: '%3' });

    // Rendered view is localized, uses key-round icon, and routes mobile ⋯ button to ContextMenu
    await win.SshManager.render(win.document.getElementById('content'));
    await tick();
    const rootText = win.document.querySelector('.ssh-view').textContent;
    expect(rootText).toContain('快捷 SSH 书签');
    expect(rootText).toContain('连接');
    expect(rootText).toContain('密钥链');
    expect(rootText).toContain('+ 添加书签');
    expect(rootText).toContain('未分组');
    expect(win.document.querySelector('.ssh-host-mark svg')).not.toBeNull();

    win.document.querySelector('[data-action="more"]').click();
    expect(win.ContextMenu.open).toHaveBeenCalledWith(expect.objectContaining({
      items: expect.arrayContaining([
        expect.objectContaining({ label: '导入备份' }),
        expect.objectContaining({ label: '导出备份' }),
      ]),
    }));
    win.SshManager.cleanup();

    // A-SHELL-5/6/9/16: coarse-landscape CSS, 44px targets, Escape on fallback more-menu, cleanup({syncHistory:false})
    expect(css).toContain('(pointer: coarse) and (max-height: 560px) and (max-width: 1023px)');
    expect(css).toContain('.ssh-group summary { min-height: 44px;');
    expect(css).toContain('.ssh-replace { min-height: 44px;');
    expect(css).toContain('--mobile-viewport-height');

    const removeCalls = [];
    win.ContextMenu = undefined;
    win.AnymuxBackStack = { push: vi.fn(), remove: (id, opts) => removeCalls.push([id, opts]) };
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    await win.SshManager.render(win.document.getElementById('content'));
    await tick();
    const moreBtn = win.document.querySelector('[data-action="more"]');
    moreBtn.click();
    expect(win.document.querySelector('.ssh-more-menu')).not.toBeNull();
    win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(win.document.querySelector('.ssh-more-menu')).toBeNull();
    expect(win.document.activeElement).toBe(moreBtn);

    win.document.querySelector('[data-action="add"]').click();
    expect(win.document.querySelector('.ssh-overlay')).not.toBeNull();
    win.SshManager.cleanup();
    expect(win.document.querySelector('.ssh-overlay')).toBeNull();
    expect(removeCalls).toContainEqual(['ssh-modal', { fromPopstate: false, syncHistory: false }]);
  });
});
