import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { loadSlots } from '../helpers/slots.js';
import { registerWorkbenchShell } from '../../plugins/workbench/client/shell.js';
import { BLOCKS, WORKSPACE_BLOCKS } from '../helpers/blocks.js';

const ROUTER = readFileSync('plugins/ui/client/js/router.js', 'utf8');
const STORE = readFileSync('plugins/ui/client/js/store.js', 'utf8');
const SHELL = readFileSync('plugins/ui/client/js/app-shell.js', 'utf8');
const SERVERS = readFileSync('plugins/ui/client/js/servers.js', 'utf8');

const SHELL_DOM = `<!DOCTYPE html><html><body>
  <div class="ms-app">
    <aside class="ms-sidebar">
      <div class="sidebar-resizer"></div>
      <button class="sidebar-toggle"></button>
      <div class="server-context" id="ms-server-context"></div>
    </aside>
    <main class="ms-main">
      <header class="mobile-header">
        <button type="button" class="mobile-back-btn" id="ms-mobile-back" data-action="mobile-back" hidden><span id="ms-mobile-back-label">终端</span></button>
        <button class="mobile-workspace-trigger" data-action="mobile-workspace" aria-expanded="false"><span class="mobile-workspace-mark" aria-hidden="true"></span><span id="ms-mobile-title"></span><small id="ms-mobile-subtitle"></small></button>
        <div class="mobile-push-center" id="ms-mobile-push-center" hidden>
          <strong class="mobile-push-title" id="ms-mobile-push-title"></strong>
          <button type="button" class="mobile-host-pill" id="ms-mobile-status-host" data-action="mobile-status-host-picker" aria-expanded="false" hidden></button>
        </div>
        <button type="button" class="mobile-header-action mobile-push-more" id="ms-mobile-status-more" data-action="mobile-status-more" hidden></button>
        <div id="ms-mobile-tools"></div>
      </header>
      <header class="ms-topbar" id="ms-topbar">
        <div class="crumbs"><div class="window-context" id="ms-window-context"><div class="crumb" id="ms-crumb"></div><h1 id="ms-page-title"></h1></div></div>
        <div class="top-working-set" id="ms-top-working-set"></div>
        <div id="ms-top-actions"></div>
        <div class="fp-dock-restore-slot" id="ms-fp-dock-restore-slot"></div>
      </header>
      <div id="ms-view"></div>
    </main>
  </div>
  <button data-route="#/terminal/local" data-terminal-home></button>
  <button data-route="#/servers"></button>
  <button data-route="#/settings"></button>
  <div id="ms-server-popover" hidden></div>
  <div class="ms-window-matrix-scrim" id="ms-window-matrix" hidden></div>
  <div id="ms-toast"></div>
</body></html>`;

const TMUX_ACTIONS = {
  createSession: true,
  renameSession: true,
  closeSession: true,
  createWindow: true,
  renameWindow: true,
  closeWindow: true,
  splitPane: true,
  closePane: true,
  renamePane: true,
  tmuxLayout: true,
  capturePane: true,
  persistentAfterRestart: true,
};


function loadShell({ sections = true } = {}) {
  const dom = new JSDOM(SHELL_DOM, { url: 'http://localhost/', runScripts: 'outside-only' });
  const win = dom.window;
  loadSlots(win, { sections });
  win.eval(ROUTER);
  win.eval(STORE);
  win.eval(SHELL);
  return { win, Shell: win.AppShell, Store: win.Store, document: win.document };
}

function seedLocalTmux(Store, { sessions } = {}) {
  Store.setServers([{ id: 'local', name: '本机', kind: 'local', immutable: true, address: { host: '127.0.0.1' } }]);
  Store.setHealth('local', {
    state: 'online',
    latencyMs: 3,
    checkedAt: new Date().toISOString(),
    facts: { platform: 'darwin', arch: 'arm64' },
    capabilities: { ssh: { available: true }, tmux: { available: true, version: '3.5a' } },
  });
  Store.setWorkspace('local', {
    serverId: 'local',
    provider: 'tmux',
    transport: 'local',
    persistence: 'tmux',
    pendingProvider: null,
    revision: 1,
    actions: TMUX_ACTIONS,
    sessions: sessions || [
      {
        id: '$0',
        name: 'DataAnt',
        active: true,
        windows: [
          { id: '@0', index: 1, name: '三绿', active: true, panes: [{ id: '%95', command: 'codex' }] },
          { id: '@2', index: 2, name: '风控点总结', active: false, panes: [{ id: '%12', command: 'fish' }] },
        ],
      },
    ],
  });
  Store.setRoute({ name: 'terminal', params: { serverId: 'local', sessionId: '$0', windowId: '@0', paneId: '%95' } });
}

describe('AppShell sidebar tree', () => {
  let ctx;

  beforeEach(() => {
    ctx = loadShell();
    seedLocalTmux(ctx.Store);
    ctx.Shell.render();
  });

  it('renders the server switcher in the topbar with the health dot and latency metadata', () => {
    const switcher = ctx.document.querySelector('#ms-crumb .crumb-host.server-switcher');
    expect(switcher).toBeTruthy();
    expect(ctx.document.querySelector('#ms-server-context .server-switcher')).toBeNull();
    expect(switcher.querySelector('.dot').className).toContain('online');
    expect(switcher.textContent).toContain('本机');
    expect(switcher.dataset.latency).toBe('3ms');
    expect(switcher.title).toContain('3ms');
  });

  it('shows a TMUX provider badge', () => {
    expect(ctx.document.querySelector('.provider-badge').textContent).toBe('TMUX');
  });

  it('renders sessions as groups with their window list', () => {
    const groups = ctx.document.querySelectorAll('.tree-session-group');
    expect(groups).toHaveLength(1);
    expect(groups[0].classList.contains('active')).toBe(true);
    expect(ctx.document.querySelectorAll('.tree-window-row')).toHaveLength(2);
  });

  it('puts stable server, provider and entity identity on sidebar rows', () => {
    const session = ctx.document.querySelector('.tree-session-row');
    const win = ctx.document.querySelector('.tree-window-row');
    expect(session.dataset).toMatchObject({
      sidebarEntity: 'session', serverId: 'local', provider: 'tmux', session: '$0', entityName: 'DataAnt',
    });
    expect(win.dataset).toMatchObject({
      sidebarEntity: 'window', serverId: 'local', provider: 'tmux', session: '$0', window: '@0', entityName: '三绿',
    });
  });

  it('escapes row attributes while preserving the dataset value', () => {
    seedLocalTmux(ctx.Store, { sessions: [{
      id: '$8', name: 'A&B "team"', active: true,
      windows: [{ id: '@9', index: 1, name: 'docs <draft>', active: true, panes: [] }],
    }] });
    ctx.Store.setRoute({ name: 'terminal', params: { serverId: 'local', sessionId: '$8', windowId: '@9' } });
    ctx.Shell.render();
    expect(ctx.document.querySelector('.tree-session-row').dataset.entityName).toBe('A&B "team"');
    expect(ctx.document.querySelector('.tree-window-row').dataset.entityName).toBe('docs <draft>');
  });

  it('shows full window names with no first-character or ordinal anchor', () => {
    const rows = [...ctx.document.querySelectorAll('.tree-window-row')];
    const labels = rows.map((row) => row.querySelector('.tree-item-name').textContent);

    expect(labels).toEqual(['三绿', '风控点总结']);
    expect(ctx.document.querySelectorAll('.tree-window-list .index')).toHaveLength(0);
    rows.forEach((row) => {
      const text = row.querySelector('.tree-item').textContent;
      expect(text.startsWith('三绿') || text.startsWith('风控点总结')).toBe(true);
    });
    // Neither the bare first character nor the tmux index may stand in for a name.
    expect(labels).not.toContain('三');
    expect(labels).not.toContain('风');
    expect(labels).not.toContain('1');
    expect(labels).not.toContain('2');
  });

  it('keeps window names visible and ellipsised while the sidebar is collapsed', () => {
    // The fixture is already .sidebar-collapsed, but JSDOM applies no stylesheet,
    // so the collapsed rules are asserted against the CSS source.
    const styles = readFileSync('plugins/ui/client/css/style.css', 'utf8');

    expect(styles).not.toMatch(/sidebar-collapsed \.tree-window-list \.tree-item-name[\s\S]*?display:\s*none/);
    expect(styles).not.toContain('.tree-window-list .index');
    expect(styles).toMatch(/\.tree-window-list \.tree-item-name\s*\{[^}]*text-overflow:\s*ellipsis/);
    expect(styles).toMatch(/\.tree-window-list \.tree-item-name\s*\{[^}]*white-space:\s*nowrap/);
  });

  it('leads with the window name and shows its process as a bare name, once', () => {
    seedLocalTmux(ctx.Store, { sessions: [{
      id: '$8', name: '环境部署', active: true,
      windows: [
        // A node not yet updated still sends the path MSYS2 tmux reports.
        { id: '@1', index: 1, name: 'Anymux', active: true, panes: [{ id: '%1', command: 'C:\\\\Users\\\\me\\\\.local\\\\bin\\\\claude.exe' }] },
        { id: '@0', index: 0, name: 'bash', panes: [{ id: '%0', command: 'bash' }] },
      ],
    }] });
    ctx.Store.setRoute({ name: 'terminal', params: { serverId: 'local', sessionId: '$8', windowId: '@1' } });
    ctx.Shell.render();
    const rows = [...ctx.document.querySelectorAll('.tree-window-row')];
    const named = rows.find((row) => row.dataset.window === '@1');
    expect(named.querySelector('.tree-item-name').textContent).toBe('Anymux');
    expect(named.querySelector('.cmd').textContent).toBe('claude');
    expect(named.textContent).not.toContain('Users');
    const auto = rows.find((row) => row.dataset.window === '@0');
    expect(auto.querySelector('.tree-item-name').textContent).toBe('bash');
    expect(auto.querySelector('.cmd')).toBeNull();
  });

  it('never lets the process squeeze the window name away', () => {
    const styles = readFileSync('plugins/ui/client/css/workspace.css', 'utf8');
    const cmdRules = styles.match(/[^}]*\.cmd\s*\{[^}]*\}/g).filter((rule) => rule.includes('tree-window'));
    expect(cmdRules.join('\n')).not.toMatch(/flex-shrink:\s*0/);
    expect(styles).toMatch(/\.tree-window-row \.cmd \{[^}]*text-overflow:\s*ellipsis/);
    expect(styles).toMatch(/\.tree-window-row \.cmd \{[^}]*max-width:\s*45%/);
  });

  it('keeps the full name as the tooltip', () => {
    const first = ctx.document.querySelector('.tree-window-row .tree-item');
    expect(first.getAttribute('title')).toBe('三绿');
    expect(first.querySelector('.tree-item-name').textContent).toBe('三绿');
  });

  it('marks the routed window as current', () => {
    const activeWindows = ctx.document.querySelectorAll('.tree-window-list .tree-item.active');
    expect(activeWindows).toHaveLength(1);
    const active = activeWindows[0];
    expect(active.getAttribute('aria-current')).toBe('page');
    expect(active.getAttribute('title')).toBe('三绿');
  });

  it('routes window entries to encoded stable ids', () => {
    const route = ctx.document.querySelector('.tree-window-row .tree-item').dataset.route;
    expect(route).toBe('#/terminal/local/%240/%400/%2595');
    expect(ctx.win.Router.parse(route).params).toEqual({
      serverId: 'local', sessionId: '$0', windowId: '@0', paneId: '%95',
    });
  });

  it('keeps creation direct and exposes permitted lifecycle actions through row menus', () => {
    expect(ctx.document.querySelector('[data-action="new-session"]')).toBeTruthy();
    expect(ctx.document.querySelector('[data-action="new-window"]').dataset.session).toBe('$0');
    const menus = [...ctx.document.querySelectorAll('[data-action="workspace-entity-menu"]')];
    expect(menus).toHaveLength(3);
    expect(menus.map(button => button.closest('[data-sidebar-entity]').dataset.window || '$0')).toEqual(['$0', '@0', '@2']);
    menus.forEach(button => {
      expect(button.getAttribute('aria-haspopup')).toBe('menu');
      expect(button.getAttribute('aria-controls')).toBe('ms-sidebar-context-menu');
    });
    expect(ctx.document.querySelector('[data-action^="rename-"],[data-action^="close-"]')).toBeNull();
    ctx.Store.setWorkspace('local', { ...ctx.Shell.workspace('local'), actions: { createSession: true } });
    ctx.Shell.render();
    expect(ctx.document.querySelector('[data-action="new-session"]')).toBeTruthy();
    expect(ctx.document.querySelector('[data-action="new-window"],[data-action="workspace-entity-menu"]')).toBeNull();
  });

  it('restores the same sidebar keyboard target on refresh without stealing terminal focus', () => {
    const original = ctx.document.querySelector('[data-window="@2"] .tree-item');
    original.focus();
    ctx.Store.setHealth('local', { state: 'online', latencyMs: 4, capabilities: {} });
    ctx.Shell.render();
    expect(ctx.document.querySelector('[data-window="@2"] .tree-item')).toBe(original);
    expect(ctx.document.activeElement).toBe(original);

    ctx.Store.setWorkspace('local', {
      serverId: 'local',
      provider: 'tmux',
      transport: 'local',
      persistence: 'tmux',
      pendingProvider: null,
      revision: 2,
      actions: TMUX_ACTIONS,
      sessions: [
        {
          id: '$0',
          name: 'DataAnt',
          active: true,
          windows: [
            { id: '@0', index: 1, name: '三绿-v2', active: true, panes: [{ id: '%95', command: 'codex' }] },
            { id: '@2', index: 2, name: '风控点总结', active: false, panes: [{ id: '%12', command: 'fish' }] },
          ],
        },
      ],
    });
    ctx.Shell.render();
    const replacement = ctx.document.querySelector('[data-window="@2"] .tree-item');
    expect(replacement).not.toBe(original);
    expect(original.isConnected).toBe(false);
    expect(ctx.document.activeElement).toBe(replacement);
    const terminalInput = ctx.document.createElement('textarea');
    ctx.document.getElementById('ms-view').append(terminalInput);
    terminalInput.focus();
    ctx.Store.setHealth('local', { state: 'online', latencyMs: 5, capabilities: {} });
    ctx.Shell.render();
    expect(ctx.document.activeElement).toBe(terminalInput);

    // Re-rendering with unchanged state preserves sidebar DOM identity without replacing innerHTML.
    const stableNode = ctx.document.querySelector('[data-window="@2"] .tree-item');
    ctx.Shell.render();
    expect(ctx.document.querySelector('[data-window="@2"] .tree-item')).toBe(stableNode);
  });

  it('escapes a hostile session name', () => {
    seedLocalTmux(ctx.Store, {
      sessions: [{ id: '$9', name: '<img src=x onerror=alert(1)>', windows: [] }],
    });
    ctx.Shell.render();

    const context = ctx.document.getElementById('ms-server-context');
    expect(context.querySelector('img')).toBeNull();
    expect(context.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});

describe('AppShell unavailable workspace', () => {
  it('offers a connection repair route for an auth failure, not a retry', () => {
    const ctx = loadShell();
    ctx.Store.setServers([{ id: 'edge', name: 'edge-lab', kind: 'remote', address: { host: '192.168.8.31' } }]);
    ctx.Store.setHealth('edge', {
      state: 'auth_required',
      checkedAt: new Date().toISOString(),
      error: { code: 'SSH_AUTH_REQUIRED', message: 'denied', action: 'edit_connection' },
      capabilities: {},
    });
    ctx.Store.setRoute({ name: 'terminal', params: { serverId: 'edge' } });
    ctx.Shell.render();

    const missing = ctx.document.querySelector('.workspace-missing');
    expect(missing.textContent).toContain('认证失败');
    expect(missing.querySelector('[data-route]').dataset.route).toBe('#/servers/edge/connection');
  });

  it('offers a retry for an offline server', () => {
    const ctx = loadShell();
    ctx.Store.setServers([{ id: 'archive', name: 'archive-node', kind: 'remote', address: { host: '10.24.8.39' } }]);
    ctx.Store.setHealth('archive', { state: 'offline', checkedAt: new Date().toISOString(), capabilities: {} });
    ctx.Store.setRoute({ name: 'terminal', params: { serverId: 'archive' } });
    ctx.Shell.render();

    expect(ctx.document.querySelector('.workspace-missing [data-action="probe"]')).toBeTruthy();
  });
});

describe('AppShell sidebar preferences', () => {
  it('writes the namespaced width variable the stylesheet reads', () => {
    const ctx = loadShell();
    ctx.Shell.setSidebarWidth(300);

    const app = ctx.document.querySelector('.ms-app');
    // The unprefixed name belongs to the legacy sidebar.
    expect(app.style.getPropertyValue('--ms-sidebar-width')).toBe('300px');
    expect(app.style.getPropertyValue('--sidebar-width')).toBe('');
    expect(ctx.Store.getState().ui.sidebarWidth).toBe(300);
  });

  it('clamps the width to the resizer range', () => {
    const ctx = loadShell();
    expect(ctx.Shell.setSidebarWidth(50)).toBe(220);
    expect(ctx.Shell.setSidebarWidth(9999)).toBe(420);
    expect(ctx.Shell.setSidebarWidth(248.6)).toBe(249);
  });

  it('toggles the collapsed class and the toggle affordance', () => {
    const ctx = loadShell();
    const toggle = ctx.document.querySelector('.sidebar-toggle');
    toggle.innerHTML = '<svg aria-hidden="true"><path d="M9 4v16"/></svg>';
    const icon = toggle.firstElementChild;
    ctx.Shell.setSidebarCollapsed(false);

    const app = ctx.document.querySelector('.ms-app');
    expect(app.classList.contains('sidebar-collapsed')).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-label')).toBe('收起侧边栏');
    expect(toggle.firstElementChild).toBe(icon);

    ctx.Shell.setSidebarCollapsed(true);
    expect(app.classList.contains('sidebar-collapsed')).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toBe('展开侧边栏');
    expect(toggle.firstElementChild).toBe(icon);
  });
});

/** The terminal has caught up with the seeded route, with this pane selected. */
function terminalIn(ctx, paneId) {
  ctx.win.TerminalTarget = { serverId: 'local', sessionId: '$0', windowId: '@0' };
  ctx.win.state = { currentPane: paneId };
  ctx.win.Api = { activeServerId: () => ctx.win.TerminalTarget.serverId, nodeUrl: (_id, path) => path };
}

describe('AppShell window bar', () => {
  it('does not mount a global .pane-git-chip in .ms-topbar .crumbs and keeps title copy intact', async () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store);
    ctx.Shell.render();
    ctx.Shell.setTerminalHeader('local', ctx.Shell.workspace('local'), { sessionId: '$0', windowId: '@0' });
    ctx.win._copyToClipboard = vi.fn();
    ctx.win.eval(BLOCKS);
    ctx.win.BlockHost = { register: vi.fn(), render: vi.fn(), open: vi.fn() };
    const data = { root: '/tmp/repo', branch: 'feat/header-copy', files: [], detached: false };
    ctx.win.Blocks.ui.client = () => ({ get: async () => data });
    terminalIn(ctx, '%95');
    Object.defineProperty(ctx.document, 'visibilityState', { value: 'visible' });
    ctx.win.eval(WORKSPACE_BLOCKS);
    ctx.document.dispatchEvent(new ctx.win.Event('DOMContentLoaded'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ctx.document.querySelector('.ms-topbar .crumbs .pane-git-chip')).toBeNull();
    expect(ctx.document.getElementById('ms-window-context-copy')).toBeNull();
    ctx.document.getElementById('ms-page-title').click();
    expect(ctx.win._copyToClipboard).not.toHaveBeenCalled();
    expect(ctx.Shell.copyPaneUri('local', '%95')).toBe(true);
    expect(ctx.win._copyToClipboard).toHaveBeenCalledExactlyOnceWith('anymux://pane/local/95');
    ctx.win.close();
  });

  describe('restored vs opened Git blocks', () => {
    it('lets a restored Git block wait for the terminal, and an opened one load at once', async () => {
      const ctx = loadShell();
      seedLocalTmux(ctx.Store);
      ctx.Shell.render();
      ctx.win.eval(BLOCKS);
      ctx.win.BlockHost = { register: vi.fn(), render: vi.fn(), open: vi.fn() };
      const get = vi.fn(async () => ({ root: '/repo', branch: 'main', files: [], detached: false }));
      ctx.win.Blocks.ui.client = vi.fn(() => ({ get, send: vi.fn() }));
      terminalIn(ctx, '%1');
      Object.defineProperty(ctx.document, 'visibilityState', { value: 'visible', configurable: true });
      ctx.win.eval(WORKSPACE_BLOCKS);

      const definition = ctx.win.BlockHost.register.mock.calls.find(([kind]) => kind === 'git')[1];
      const api = (restored) => new Proxy({ restored, params: { path: '/repo' }, serverId: 'local', id: 'b' }, {
        get: (target, name) => (name in target ? target[name] : () => undefined),
      });
      const blockReads = () => get.mock.calls.filter(([, query]) => query && query.path === '/repo');

      const restored = definition.create(api(true));
      expect(blockReads()).toHaveLength(0);
      restored.onShow();
      expect(blockReads()).toHaveLength(0);
      await vi.waitFor(() => expect(blockReads()).toHaveLength(1), { timeout: 3000 });
      restored.dispose();

      get.mockClear();
      const opened = definition.create(api(false));
      expect(blockReads()).toHaveLength(1);
      opened.dispose();

      get.mockClear();
      const gone = definition.create(api(true));
      gone.dispose();
      await new Promise((resolve) => { setTimeout(resolve, 1000); });
      expect(blockReads()).toHaveLength(0);
      ctx.win.close();
    });
  });

  describe('Git following the pane in focus', () => {
    const repo = (root) => ({ root, branch: root, files: [], detached: false });
    const notARepo = () => Object.assign(new Error('not_a_git_repository'), { status: 404 });

    /** Every default entry on the real blocks code. The route stays on %95 throughout. */
    function focusSetup({ selected = '%95', focused = selected } = {}) {
      const ctx = loadShell();
      seedLocalTmux(ctx.Store);
      ctx.Shell.render();
      ctx.Shell.setTerminalHeader('local', ctx.Shell.workspace('local'), { sessionId: '$0', windowId: '@0' });
      ctx.win.eval(BLOCKS);
      ctx.win.BlockHost = { register: vi.fn(), render: vi.fn(), open: vi.fn() };
      const repos = { '%95': repo('/repo/first'), '%7': repo('/repo/focused') };
      const get = vi.fn(async (_path, query) => {
        const answer = repos[query.paneId];
        if (answer instanceof Error) throw answer;
        return answer || Promise.reject(notARepo());
      });
      ctx.win.Blocks.ui.client = vi.fn(() => ({ get }));
      terminalIn(ctx, selected);
      const focus = { pane: focused, split: true };
      ctx.win._focusFollowsTmux = () => focus.split;
      ctx.win._resolveFocusedPaneId = vi.fn(() => (focus.pane instanceof Error ? Promise.reject(focus.pane) : Promise.resolve(focus.pane)));
      Object.defineProperty(ctx.document, 'visibilityState', { value: 'visible', configurable: true });
      ctx.win.eval(WORKSPACE_BLOCKS);
      const open = ctx.win.BlockHost.open;
      return { ctx, get, repos, focus, open };
    }
    const settled = () => new Promise((resolve) => { setTimeout(resolve, 0); });
    const entries = (ctx) => ({
      'the shortcut': () => ctx.document.dispatchEvent(new ctx.win.KeyboardEvent('keydown', { altKey: true, shiftKey: true, code: 'KeyG', bubbles: true })),
      'the command palette': () => ctx.win.PanelSlots.commands.get('git').run(),
      'Blocks.openGit': () => ctx.win.Blocks.openGit(),
    });

    it('accepts a fresh native focus reply on the first click without cancelling its own updated key', async () => {
      const { ctx, get, open } = focusSetup();
      ctx.Store.setRoute({ name: 'workbench', params: { serverId: 'local', viewId: 'v1' } });
      let current = { onTerminal: true, serverId: 'local', viewId: 'v1', clientId: 'native', paneId: '%95', key: 'cached' };
      ctx.win.Workbench = { currentContext: () => current, focusedContext: async () => {
        current = { ...current, paneId: '%7', key: 'fresh' };
        return { ...current, focusRequestKey: 'cached' };
      } };
      registerWorkbenchShell(ctx.win, ctx.win.Workbench);
      ctx.win.Blocks.openGit();
      await vi.waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith('git', { path: '/repo/focused' }));
      expect(get.mock.calls[0][1].paneId).toBe('%7'); ctx.win.close();
    });

    it('asks about the tmux active pane, not the pane in the route or the one attached with', async () => {
      const { ctx, get, open } = focusSetup({ focused: '%7' });
      ctx.win.Blocks.openGit();
      await vi.waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith('git', { path: '/repo/focused' }));
      expect(get.mock.calls[0][1]).toEqual({ path: '.', paneId: '%7' });
      ctx.win.close();
    });

    it('reaches the same repository from every default entry', async () => {
      for (const name of ['the shortcut', 'the command palette', 'Blocks.openGit']) {
        const { ctx, open } = focusSetup({ focused: '%7' });
        entries(ctx)[name]();
        await vi.waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith('git', { path: '/repo/focused' }));
        ctx.win.close();
      }
    });

    it('uses the selected pane when the route is left behind, as tabs and phones do', async () => {
      const { ctx, get, open } = focusSetup({ selected: '%7', focused: '%7' });
      expect(ctx.Store.getState().route.params.paneId).toBe('%95');
      ctx.win.Blocks.openGit();
      await vi.waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith('git', { path: '/repo/focused' }));
      expect(get.mock.calls[0][1].paneId).toBe('%7');
      ctx.win.close();
    });

    it('opens what the pane is in now after cd in the same pane', async () => {
      const { ctx, repos, open } = focusSetup();
      ctx.win.Blocks.openGit();
      await vi.waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith('git', { path: '/repo/first' }));

      // cd in the same pane, with nothing to announce it.
      repos['%95'] = repo('/repo/moved');
      open.mockClear();
      ctx.win.Blocks.openGit();
      await vi.waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith('git', { path: '/repo/moved' }));
      ctx.win.close();
    });

    it('never falls back to the last repository outside one: the block says so itself', async () => {
      const { ctx, repos, open } = focusSetup();
      ctx.win.Blocks.openGit();
      await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
      open.mockClear();

      repos['%95'] = notARepo();
      ctx.win.Blocks.openGit();
      await vi.waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith('git', { path: '.', paneId: '%95' }));
      ctx.win.close();
    });

    it('opens nothing when tmux cannot say which pane has focus, and does not guess the first one', async () => {
      const { ctx, get, focus, open } = focusSetup();
      focus.pane = new Error('tmux 没有报告活动窗格');
      ctx.win.Blocks.openGit();
      await vi.waitFor(() => expect(ctx.document.body.textContent).toContain('无法确定当前窗格'));
      expect(get).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
      ctx.win.close();
    });

    describe('moving on during the lookup', () => {
      const moves = {
        'another pane': (ctx) => { ctx.win.state.currentPane = '%9'; },
        'tabs from a split, on the same pane': (ctx) => { ctx.win._focusFollowsTmux = () => false; },
        'another window': (ctx) => {
          ctx.Store.setRoute({ name: 'terminal', params: { serverId: 'local', sessionId: '$0', windowId: '@2' } });
        },
        'another server': (ctx) => {
          ctx.Store.setRoute({ name: 'terminal', params: { serverId: 'remote', sessionId: '$5', windowId: '@8' } });
        },
        'another page': (ctx) => {
          ctx.Store.setRoute({ name: 'settings', params: {} });
          ctx.win.state.currentPane = null;
        },
      };

      for (const [name, move] of Object.entries(moves)) {
        it(`drops the answer about focus after moving to ${name}`, async () => {
          const { ctx, get, open } = focusSetup({ focused: '%7' });
          let answer;
          ctx.win._resolveFocusedPaneId.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
          ctx.win.Blocks.openGit();
          await settled();
          move(ctx);
          answer('%7');
          await settled();
          expect(get).not.toHaveBeenCalled();
          expect(open).not.toHaveBeenCalled();
          ctx.win.close();
        });

        it(`drops the repository found after moving to ${name}`, async () => {
          const { ctx, open } = focusSetup({ focused: '%7' });
          let answer;
          ctx.win.Blocks.ui.client = () => ({ get: () => new Promise((resolve) => { answer = resolve; }) });
          ctx.win.Blocks.openGit();
          await settled();
          move(ctx);
          answer(repo('/repo/focused'));
          await settled();
          expect(open).not.toHaveBeenCalled();
          ctx.win.close();
        });
      }

      it('only the latest request opens anything', async () => {
        const { ctx, open } = focusSetup({ focused: '%7' });
        const answers = [];
        ctx.win.Blocks.ui.client = () => ({ get: () => new Promise((resolve) => { answers.push(resolve); }) });
        ctx.win.Blocks.openGit();
        await settled();
        ctx.win.Blocks.openGit();
        await settled();
        answers[1](repo('/repo/second'));
        answers[0](repo('/repo/first'));
        await settled();
        expect(open).toHaveBeenCalledExactlyOnceWith('git', { path: '/repo/second' });
        ctx.win.close();
      });
    });

    describe('while the terminal has not caught up with the route', () => {
      it('never sends the old server\'s pane to the new server', async () => {
        const { ctx, get, open } = focusSetup({ focused: '%7' });
        // MsApp has set the server the route names; the window comes with the mount.
        ctx.Store.setRoute({ name: 'terminal', params: { serverId: 'remote', sessionId: '$5', windowId: '@8' } });
        ctx.win.TerminalTarget = { serverId: 'remote', sessionId: null, windowId: null };

        ctx.win.Blocks.openGit();
        await settled();

        expect(ctx.win._resolveFocusedPaneId).not.toHaveBeenCalled();
        expect(get).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
        expect(ctx.document.body.textContent).toContain('还没打开好');
        ctx.win.close();
      });

      it('does not ask about the window being left either', async () => {
        const { ctx, get, open } = focusSetup({ focused: '%7' });
        ctx.Store.setRoute({ name: 'terminal', params: { serverId: 'local', sessionId: '$0', windowId: '@2' } });
        ctx.win.Blocks.openGit();
        await settled();
        expect(ctx.win._resolveFocusedPaneId).not.toHaveBeenCalled();
        expect(get).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
        ctx.win.close();
      });
    });

    it('leaves an explicit path from a file alone and opens file/directory history', async () => {
      const { ctx, get, open } = focusSetup({ focused: '%7' });
      const items = ctx.win.Blocks.previewActions({ isDirectory: false, absPath: '/elsewhere/repo/a.txt' }, { paneId: '%3' });
      items.find((item) => item.label === '文件历史').run();
      expect(open).toHaveBeenCalledExactlyOnceWith('git', { path: '/elsewhere/repo/a.txt', filePath: '/elsewhere/repo/a.txt', isDirectory: false, paneId: '%3' });
      const dirItems = ctx.win.Blocks.previewActions({ isDirectory: true, absPath: '/elsewhere/repo/src' }, { paneId: '%3' });
      dirItems.find((item) => item.label === '目录历史').run();
      expect(open).toHaveBeenNthCalledWith(2, 'git', { path: '/elsewhere/repo/src', filePath: '/elsewhere/repo/src', isDirectory: true, paneId: '%3' });
      expect(ctx.win._resolveFocusedPaneId).not.toHaveBeenCalled();
      expect(get).not.toHaveBeenCalled();
      ctx.win.close();
    });
  });

  it('removes #ms-window-context-copy and exposes buildPaneUri / copyPaneUri on AppShell', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store);
    const workspace = ctx.Store.getState().entities.workspaceByServerId.local;
    ctx.win._copyToClipboard = vi.fn();
    expect(ctx.document.getElementById('ms-window-context-copy')).toBeNull();
    ctx.Shell.setTerminalHeader('local', workspace, { sessionId: '$0', windowId: '@0' });
    expect(ctx.Shell.buildPaneUri('local', '%114')).toBe('anymux://pane/local/114');
    expect(ctx.Shell.copyPaneUri('local', '%114')).toBe(true);
    expect(ctx.win._copyToClipboard).toHaveBeenLastCalledWith('anymux://pane/local/114');
    expect(ctx.document.getElementById('ms-toast').textContent).toContain('anymux://pane/local/114');
    expect(ctx.Shell.copyPaneUri('local', '')).toBe(false);
    ctx.win.close();
  });

  it('keeps SSH group labels and stable targets through breadcrumb title-only updates', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store);
    const workspace = ctx.Store.getState().entities.workspaceByServerId.local;
    workspace.sessions[0].name = 'ssh-group-encoded-target';
    workspace.sessions[0].sshGroup = '开发环境';
    const params = { sessionId: '$0', windowId: '@0', paneId: '%95' };
    ctx.Shell.setTerminalHeader('local', workspace, params);
    const trigger = ctx.document.querySelector('#ms-page-title .crumb-trigger');
    expect(trigger.dataset.session).toBe('$0');
    expect(ctx.document.getElementById('ms-crumb').textContent).toContain('开发环境');
    expect(ctx.document.getElementById('ms-crumb').textContent).not.toContain('ssh-group-encoded-target');
    ctx.Shell.setTerminalHeader('local', workspace, { ...params, titleOnly: true, paneTitle: '新标题' });
    expect(ctx.document.querySelector('#ms-page-title .crumb-trigger')).toBe(trigger);
    expect(trigger.querySelector('.crumb-trigger-name').textContent).toBe('新标题');
    ctx.win.close();
  });

  it('emphasizes the window title while retaining server and session in the breadcrumb', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store);
    const workspace = ctx.Store.getState().entities.workspaceByServerId.local;

    ctx.Shell.setTerminalHeader('local', workspace, { sessionId: '$0', windowId: '@0' });

    expect(ctx.document.getElementById('ms-topbar').classList.contains('terminal-layout')).toBe(true);
    expect(ctx.document.getElementById('ms-page-title').textContent).toBe('codex');
    expect(ctx.document.getElementById('ms-crumb').textContent).toBe('本机 / DataAnt / 三绿');
    expect(ctx.document.querySelector('#ms-crumb .crumb-window')?.textContent).toBe('三绿');
    expect(ctx.document.querySelector('.terminal-back-btn')).toBeNull();
  });

  it('keeps window navigation server-scoped in the single sidebar', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store);
    const local = ctx.Store.getState().entities.workspaceByServerId.local;
    ctx.Store.setServers([{ id: 'local', name: '本机', kind: 'local' }, { id: 'edge', name: '远端', kind: 'remote' }]);
    ctx.Store.setWorkspace('edge', { ...local, serverId: 'edge', sessions: [{
      id: '$0', name: '远端会话', windows: [{ id: '@0', index: 1, name: '远端任务', panes: [{ id: '%95' }] }],
    }] });
    ctx.Store.setRoute({ name: 'terminal', params: { serverId: 'edge', sessionId: '$0', windowId: '@0' } });
    ctx.Shell.render();
    const links = ctx.document.querySelectorAll('#ms-server-context .tree-window-row > .tree-item');
    expect(links).toHaveLength(1);
    expect(links[0].textContent).toContain('远端任务');
    expect(ctx.win.Router.parse(links[0].dataset.route)).toEqual({ name: 'terminal', params: {
      serverId: 'edge', sessionId: '$0', windowId: '@0', paneId: '%95',
    } });
    expect(links[0].classList.contains('active')).toBe(true);
    ctx.win.close();
  });

  it('keeps useful context when a routed window or session disappears', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store);
    const workspace = ctx.Store.getState().entities.workspaceByServerId.local;
    ctx.Shell.setTerminalHeader('local', workspace, { sessionId: '$0', windowId: '@gone' });
    expect(ctx.document.getElementById('ms-page-title').textContent).toBe('DataAnt');
    expect(ctx.document.getElementById('ms-crumb').textContent).toBe('本机 / DataAnt');
    ctx.Shell.setTerminalHeader('local', workspace, { sessionId: '$gone' });
    expect(ctx.document.getElementById('ms-page-title').textContent).toBe('终端工作台');
    expect(ctx.document.getElementById('ms-crumb').textContent).toBe('本机');
  });

  it('drops the terminal layout for a non-terminal page', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store);
    ctx.Shell.setTerminalHeader('local', ctx.Store.getState().entities.workspaceByServerId.local, {});
    ctx.Shell.setHeader('全局', '状态', '');

    expect(ctx.document.getElementById('ms-topbar').classList.contains('terminal-layout')).toBe(false);
    expect(ctx.document.getElementById('ms-page-title').textContent).toBe('状态');
  });

  it('renders structured host/session breadcrumb segments while preserving textContent and literal slashes', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store);
    const workspace = ctx.Store.getState().entities.workspaceByServerId.local;
    workspace.sessions[0].name = 'work / main';
    ctx.Shell.setTerminalHeader('local', workspace, { sessionId: '$0', windowId: '@0' });

    const crumb = ctx.document.getElementById('ms-crumb');
    expect(crumb.textContent).toBe('本机 / work / main / 三绿');
    expect(crumb.querySelector('.crumb-host')?.textContent).toBe('本机');
    expect(crumb.querySelector('.crumb-session')?.textContent).toBe('work / main');
    expect(crumb.querySelector('.crumb-window')?.textContent).toBe('三绿');
    expect(ctx.document.getElementById('ms-page-title').textContent).toBe('codex');
    expect(crumb.querySelectorAll('.crumb-sep')).toHaveLength(2);
    expect(crumb.querySelector('.crumb-sep')?.getAttribute('aria-hidden')).toBe('true');
    ctx.win.close();
  });

  it('tracks focused pane switches, explicit paneTitle overrides, single-pane deduplication, and empty panes fallback', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store, {
      sessions: [
        {
          id: '$9',
          name: '工作环境管理',
          active: true,
          windows: [
            {
              id: '@4',
              index: 1,
              name: 'tmux panel',
              active: true,
              panes: [
                { id: '%84', index: 1, active: true, command: 'agy', label: '工作视图优化' },
                { id: '%130', index: 2, active: false, command: 'agy', label: '窗口卡顿优化' },
              ],
            },
            { id: '@8', index: 2, name: 'agy', active: false, panes: [{ id: '%158', index: 0, command: 'agy', title: 'agy' }] },
            { id: '@9', index: 3, name: '空窗格窗口', active: false, panes: [] },
          ],
        },
      ],
    });
    const workspace = ctx.Store.getState().entities.workspaceByServerId.local;
    const crumb = ctx.document.getElementById('ms-crumb');
    const pageTitle = ctx.document.getElementById('ms-page-title');

    ctx.Shell.setTerminalHeader('local', workspace, { sessionId: '$9', windowId: '@4', paneId: '%84' });
    expect(crumb.textContent).toBe('本机 / 工作环境管理 / tmux panel');
    expect(pageTitle.textContent).toBe('工作视图优化');

    ctx.Shell.setTerminalHeader('local', workspace, { sessionId: '$9', windowId: '@4', paneId: '%130' });
    expect(crumb.textContent).toBe('本机 / 工作环境管理 / tmux panel');
    expect(pageTitle.textContent).toBe('窗口卡顿优化');

    ctx.Shell.setTerminalHeader('local', workspace, { sessionId: '$9', windowId: '@4', paneId: '%999', paneTitle: '临时终端' });
    expect(crumb.textContent).toBe('本机 / 工作环境管理 / tmux panel');
    expect(pageTitle.textContent).toBe('临时终端');

    ctx.Shell.setTerminalHeader('local', workspace, { sessionId: '$9', windowId: '@8', paneId: '%158' });
    expect(crumb.textContent).toBe('本机 / 工作环境管理');
    expect(pageTitle.textContent).toBe('agy');

    ctx.Shell.setTerminalHeader('local', workspace, { sessionId: '$9', windowId: '@9' });
    expect(crumb.textContent).toBe('本机 / 工作环境管理');
    expect(pageTitle.textContent).toBe('空窗格窗口');
    ctx.win.close();
  });

  it('renders structured non-terminal breadcrumb segments and clears empty crumbs', () => {
    const ctx = loadShell();
    ctx.Shell.setHeader('服务器 / api-linux', '连接', '');

    const crumb = ctx.document.getElementById('ms-crumb');
    expect(crumb.textContent).toBe('服务器 / api-linux');
    expect([...crumb.querySelectorAll('.crumb-seg')].map((n) => n.textContent)).toEqual(['服务器', 'api-linux']);
    expect(crumb.querySelectorAll('.crumb-sep')).toHaveLength(1);

    ctx.Shell.setHeader('', '空', '');
    expect(crumb.textContent).toBe('');
    expect(crumb.children).toHaveLength(0);
    ctx.win.close();
  });

  it('leaves crumb/title header layout clean when switching between terminal and non-terminal pages', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store);
    const workspace = ctx.Store.getState().entities.workspaceByServerId.local;

    ctx.Shell.setTerminalHeader('local', workspace, { sessionId: '$0', windowId: '@0' });
    expect(ctx.document.getElementById('ms-topbar').classList.contains('terminal-layout')).toBe(true);

    ctx.Shell.setHeader('全局', '设置', '');
    expect(ctx.document.getElementById('ms-topbar').classList.contains('terminal-layout')).toBe(false);
    expect(ctx.document.getElementById('ms-top-working-set').hidden).toBe(true);
    ctx.win.close();
  });
});

describe('AppShell recent targets', () => {
  it('keys recents by server so two hosts never collide', () => {
    const ctx = loadShell();
    ctx.Shell.noteRecent({ serverId: 'local', sessionId: '$0', windowId: '@1', paneId: '%1' });
    ctx.Shell.noteRecent({ serverId: 'api-linux', sessionId: '$0', windowId: '@1', paneId: '%1' });

    const recents = ctx.Shell.recentTargets();
    expect(recents).toHaveLength(2);
    expect(recents.map((r) => r.serverId)).toEqual(['api-linux', 'local']);
  });

  it('resolves a bare server route to its most recent window', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store);
    ctx.Shell.noteRecent({ serverId: 'local', sessionId: '$0', windowId: '@2', paneId: '%12' });

    expect(ctx.Shell.resolveDefaultTarget('local').params).toEqual({
      serverId: 'local', sessionId: '$0', windowId: '@2', paneId: '%12',
    });
  });

  it('falls back to the first window when there is no history', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store);

    expect(ctx.Shell.resolveDefaultTarget('local').params.windowId).toBe('@0');
  });

  it('returns null when the server has no windows at all', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store, { sessions: [] });

    expect(ctx.Shell.resolveDefaultTarget('local')).toBeNull();
  });

  it('preserves recent paneId when an incomplete noteRecent update arrives and restores preferred/active pane', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store, {
      sessions: [{
        id: '$0',
        name: 'DataAnt',
        active: true,
        windows: [
          { id: '@0', index: 1, name: 'first', active: true, panes: [{ id: '%1', active: true }] },
          {
            id: '@2',
            index: 2,
            name: 'second',
            active: false,
            panes: [
              { id: '%11', active: false, command: 'bash' },
              { id: '%12', active: true, command: 'codex' },
              { id: '%13', active: false, command: 'claude' },
            ],
          },
        ],
      }],
    });
    ctx.Shell.noteRecent({ serverId: 'local', sessionId: '$0', windowId: '@2', paneId: '%13' });
    // Early mount before pane confirmation must not wipe out recorded paneId.
    ctx.Shell.noteRecent({ serverId: 'local', sessionId: '$0', windowId: '@2', paneId: null });
    expect(ctx.Shell.resolveDefaultTarget('local').params).toEqual({
      serverId: 'local', sessionId: '$0', windowId: '@2', paneId: '%13',
    });

    // If that pane closed, fall back to the window's active pane before panes[0].
    ctx.Shell.noteRecent({ serverId: 'local', sessionId: '$0', windowId: '@2', paneId: '%999' });
    expect(ctx.Shell.resolveDefaultTarget('local').params).toEqual({
      serverId: 'local', sessionId: '$0', windowId: '@2', paneId: '%12',
    });
  });

  it('falls back to an earlier still-existing recent window when the latest recent window was closed', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store, {
      sessions: [{
        id: '$0',
        name: 'DataAnt',
        active: true,
        windows: [
          { id: '@0', index: 1, name: 'first', active: true, panes: [{ id: '%1' }] },
          { id: '@2', index: 2, name: 'second', active: false, panes: [{ id: '%12' }] },
        ],
      }],
    });
    ctx.Shell.noteRecent({ serverId: 'local', sessionId: '$0', windowId: '@2', paneId: '%12' });
    ctx.Shell.noteRecent({ serverId: 'local', sessionId: '$0', windowId: '@99', paneId: '%99' });

    expect(ctx.Shell.resolveDefaultTarget('local').params).toEqual({
      serverId: 'local', sessionId: '$0', windowId: '@2', paneId: '%12',
    });
  });

  it('keeps [data-terminal-home] pointing to the remote server across settings and falls back if removed', () => {
    const ctx = loadShell();
    seedTwoServers(ctx.Store);
    ctx.win.PanelSlots.terminalViews.register({ id: 'workbench', currentContext: () => ({}), title: () => '工作台' });
    const homeBtn = ctx.document.querySelector('[data-terminal-home]');

    ctx.Store.setRoute({ name: 'workbench', params: { serverId: 'api-linux', viewId: 'v1' } });
    ctx.Shell.render();
    expect(homeBtn.dataset.route).toBe('#/terminal/api-linux');

    ctx.Store.setRoute({ name: 'settings', params: {} });
    ctx.Shell.render();
    expect(homeBtn.dataset.route).toBe('#/terminal/api-linux');

    // Removing the remembered server safely falls back to local.
    ctx.Store.removeServer('api-linux');
    ctx.Shell.render();
    expect(homeBtn.dataset.route).toBe('#/terminal/local');
    ctx.win.close();
  });
});

describe('AppShell server picker', () => {
  it('opens above a low anchor, clamps the actual width and toggles the same trigger', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store);
    const anchor = ctx.document.querySelector('.sidebar-toggle');
    const popover = ctx.document.getElementById('ms-server-popover');
    anchor.getBoundingClientRect = () => ({ left: 950, top: 730, bottom: 760 });
    popover.getBoundingClientRect = () => ({ width: 306, height: 200 });
    ctx.Shell.showServerPicker(anchor);
    expect(popover.hidden).toBe(false);
    expect(popover.style.top).toBe('524px');
    expect(popover.style.left).toBe('706px');
    expect(anchor.getAttribute('aria-expanded')).toBe('true');
    ctx.Shell.showServerPicker(anchor);
    expect(popover.hidden).toBe(true);
    expect(anchor.getAttribute('aria-expanded')).toBe('false');
    anchor.getBoundingClientRect = () => ({ left: -20, top: 30, bottom: 60 });
    ctx.Shell.showServerPicker(anchor);
    expect(popover.style.left).toBe('12px');
    expect(popover.style.top).toBe('66px');
    ctx.Shell.hideServerPicker();
    ctx.win.MobileUI = { isMobile: () => true };
    ctx.Shell.showServerPicker(anchor);
    expect(popover.style.maxHeight).toBe('');
    ctx.win.close();
  });

  it('sends an unreachable server to its connection page instead of a terminal', () => {
    const ctx = loadShell();
    ctx.Store.setServers([
      { id: 'local', name: '本机', kind: 'local' },
      { id: 'archive', name: 'archive-node', kind: 'remote', address: { host: '10.24.8.39' } },
    ]);
    ctx.Store.setHealth('local', { state: 'online', latencyMs: 2, capabilities: {} });
    ctx.Store.setHealth('archive', { state: 'offline', capabilities: {} });

    ctx.Shell.showServerPicker(ctx.document.querySelector('.sidebar-toggle'));

    const options = [...ctx.document.querySelectorAll('#ms-server-popover .server-option')];
    const routes = options.map((option) => option.dataset.route);
    expect(routes).toContain('#/terminal/local');
    expect(routes).toContain('#/servers/archive/connection');
  });

  it('renders expandable session and window crumb triggers with menu metadata and preserves plain text', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store);
    const workspace = ctx.Store.getState().entities.workspaceByServerId.local;

    ctx.Shell.setTerminalHeader('local', workspace, { sessionId: '$0', windowId: '@0' });

    const sessionBtn = ctx.document.querySelector('#ms-crumb .crumb-session.crumb-trigger[data-action="session-switcher"]');
    const windowBtn = ctx.document.querySelector('#ms-crumb .crumb-window.crumb-trigger[data-action="window-switcher"]');
    expect(sessionBtn).not.toBeNull();
    expect(sessionBtn.dataset.serverId).toBe('local');
    expect(sessionBtn.dataset.session).toBe('$0');
    expect(sessionBtn.getAttribute('aria-haspopup')).toBe('menu');
    expect(sessionBtn.getAttribute('aria-controls')).toBe('ms-server-popover');
    expect(sessionBtn.getAttribute('aria-expanded')).toBe('false');
    expect(sessionBtn.textContent).toBe('DataAnt');

    expect(windowBtn).not.toBeNull();
    expect(windowBtn.dataset.serverId).toBe('local');
    expect(windowBtn.dataset.session).toBe('$0');
    expect(windowBtn.dataset.window).toBe('@0');
    expect(windowBtn.getAttribute('aria-haspopup')).toBe('menu');
    expect(windowBtn.getAttribute('aria-controls')).toBe('ms-server-popover');
    expect(windowBtn.getAttribute('aria-expanded')).toBe('false');
    expect(windowBtn.textContent).toBe('三绿');
    ctx.win.close();
  });

  it('opens session picker excluding _anymux-internal, marks current session, toggles, and handles keyboard focus', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store, {
      sessions: [
        {
          id: '$0',
          name: 'DataAnt',
          active: true,
          windows: [
            { id: '@0', name: '三绿', active: true, panes: [{ id: '%95', command: 'codex' }] },
            { id: '@2', name: '风控', active: false, panes: [{ id: '%12', command: 'fish' }] },
          ],
        },
        {
          id: '$1',
          name: '工作环境管理',
          active: false,
          windows: [{ id: '@4', name: 'tmux panel', active: true, panes: [{ id: '%84', command: 'agy' }] }],
        },
        {
          id: '$99',
          name: '_anymux-internal',
          internal: true,
          windows: [{ id: '@99', name: 'team', panes: [{ id: '%99' }] }],
        },
      ],
    });
    const workspace = ctx.Store.getState().entities.workspaceByServerId.local;
    ctx.Shell.setTerminalHeader('local', workspace, { sessionId: '$0', windowId: '@0' });
    const sessionBtn = ctx.document.querySelector('#ms-crumb .crumb-session.crumb-trigger');
    const popover = ctx.document.getElementById('ms-server-popover');

    ctx.Shell.showSessionPicker(sessionBtn, 'local', '$0');
    expect(popover.hidden).toBe(false);
    expect(popover.classList.contains('is-crumb-menu')).toBe(true);
    expect(popover.dataset.pickerKind).toBe('session');
    expect(sessionBtn.getAttribute('aria-expanded')).toBe('true');

    const options = [...popover.querySelectorAll('.crumb-option')];
    expect(options).toHaveLength(2);
    expect(options[0].classList.contains('is-current')).toBe(true);
    expect(options[0].getAttribute('aria-checked')).toBe('true');
    expect(options[0].querySelector('.crumb-option-meta')?.textContent).toBe('2 窗口');
    expect(options[1].dataset.route).toBe('#/terminal/local/%241/%404');
    expect(popover.querySelector('.crumb-popover-action[data-action="new-session"]')).not.toBeNull();

    // Arrow key navigation cycles through options
    options[0].focus();
    popover.dispatchEvent(new ctx.win.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(ctx.document.activeElement).toBe(options[1]);

    // Calling setTerminalHeader while open keeps session picker rebound & expanded
    ctx.Shell.setTerminalHeader('local', workspace, { sessionId: '$0', windowId: '@0' });
    const reboundBtn = ctx.document.querySelector('#ms-crumb .crumb-session.crumb-trigger');
    expect(reboundBtn.getAttribute('aria-expanded')).toBe('true');
    expect(popover.hidden).toBe(false);

    // Second click on same trigger toggles closed
    ctx.Shell.showSessionPicker(reboundBtn, 'local', '$0');
    expect(popover.hidden).toBe(true);
    expect(reboundBtn.getAttribute('aria-expanded')).toBe('false');
    ctx.win.close();
  });

  it('opens window picker with workbench action (without data-pane), multi-pane count, and new-window footer', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store, {
      sessions: [
        {
          id: '$0',
          name: 'DataAnt',
          active: true,
          windows: [
            { id: '@0', name: 'Windows', active: true, panes: [{ id: '%81' }, { id: '%152' }] },
            { id: '@30', name: 'taoxi', active: false, panes: [{ id: '%107' }] },
          ],
        },
      ],
    });
    ctx.win.PanelSlots.terminalViews.register({
      id: 'workbench',
      mount: vi.fn(),
      unmount: vi.fn(),
      windowAction: () => 'open-workbench',
    });
    const workspace = ctx.Store.getState().entities.workspaceByServerId.local;
    ctx.Shell.setTerminalHeader('local', workspace, { sessionId: '$0', windowId: '@0', paneId: '%152' });
    const windowBtn = ctx.document.querySelector('#ms-crumb .crumb-window.crumb-trigger');
    const popover = ctx.document.getElementById('ms-server-popover');

    ctx.Shell.showWindowPicker(windowBtn, 'local', '$0', '@0');
    expect(popover.hidden).toBe(false);
    expect(popover.dataset.pickerKind).toBe('window');
    expect(windowBtn.getAttribute('aria-expanded')).toBe('true');

    const options = [...popover.querySelectorAll('.crumb-option')];
    expect(options).toHaveLength(2);
    expect(options[0].classList.contains('is-current')).toBe(true);
    expect(options[0].dataset.action).toBe('open-workbench');
    expect(options[0].dataset.window).toBe('@0');
    expect(options[0].hasAttribute('data-pane')).toBe(false);
    expect(options[0].querySelector('.crumb-option-meta')?.textContent).toBe('2 窗格');
    expect(options[1].querySelector('.crumb-option-meta')).toBeNull();
    expect(popover.querySelector('.crumb-popover-action[data-action="new-window"]')?.dataset.session).toBe('$0');

    // Switching straight from window picker to session picker clears window expanded state
    const sessionBtn = ctx.document.querySelector('#ms-crumb .crumb-session.crumb-trigger');
    ctx.Shell.showSessionPicker(sessionBtn, 'local', '$0');
    expect(windowBtn.getAttribute('aria-expanded')).toBe('false');
    expect(sessionBtn.getAttribute('aria-expanded')).toBe('true');
    expect(popover.dataset.pickerKind).toBe('session');
    ctx.win.close();
  });
});

function seedTwoServers(Store) {
  Store.setServers([
    { id: 'local', name: '本机', kind: 'local', immutable: true, address: { host: '127.0.0.1' } },
    { id: 'api-linux', name: 'api-linux', kind: 'remote', address: { host: '10.0.0.21', port: 22 } },
  ]);
  Store.setHealth('local', { state: 'online', latencyMs: 2, capabilities: {} });
  Store.setHealth('api-linux', { state: 'degraded', latencyMs: 41, capabilities: {} });
  Store.setMetrics('local', { cpuPercent: 33, memPercent: 88, sampledAt: '2026-08-31T00:00:00Z' });
}

describe('AppShell shell modes', () => {
  it.each(['status', 'agents'])('focuses the entire status page for standalone=%s and restores the shell when leaving', (standalone) => {
    const ctx = loadShell();
    seedTwoServers(ctx.Store);
    ctx.win.history.replaceState(null, '', '/?standalone=' + standalone);
    const status = { name: 'server', params: { serverId: 'local', section: 'performance' } };
    expect(ctx.Shell.isStandaloneStatus(status)).toBe(true);
    ctx.Shell._syncMode(status);
    expect(ctx.document.documentElement.classList.contains('status-standalone')).toBe(true);

    for (const name of ['terminal', 'settings', 'servers']) {
      const route = { name, params: {} };
      expect(ctx.Shell.isStandaloneStatus(route)).toBe(false);
      ctx.Shell._syncMode(route);
      expect(ctx.document.documentElement.classList.contains('status-standalone')).toBe(false);
    }
    ctx.Shell._syncMode(status);
    expect(ctx.document.documentElement.classList.contains('status-standalone')).toBe(true);
    ctx.win.close();
  });

  it('keeps ordinary and unrecognized standalone URLs in the complete shell', () => {
    const ctx = loadShell();
    const route = { name: 'server', params: { serverId: 'local', section: 'agents' } };
    for (const search of ['', '?standalone=terminal']) {
      ctx.win.history.replaceState(null, '', '/' + search);
      expect(ctx.Shell.isStandaloneStatus(route)).toBe(false);
      ctx.Shell._syncMode(route);
      expect(ctx.document.documentElement.classList.contains('status-standalone')).toBe(false);
    }
    ctx.win.close();
  });

  it('maps each route to its mode', () => {
    const { Shell } = loadShell();
    expect(Shell.mode({ name: 'terminal', params: {} })).toBe('terminal');
    expect(Shell.mode({ name: 'servers', params: {} })).toBe('status');
    expect(Shell.mode({ name: 'server', params: { serverId: 'local' } })).toBe('status');
    expect(Shell.mode({ name: 'settings', params: {} })).toBe('settings');
    expect(Shell.mode({})).toBe('terminal');
  });

  it('marks the mode on the shell element so CSS can scope the sidebar width', () => {
    const ctx = loadShell();
    seedTwoServers(ctx.Store);
    const app = ctx.document.querySelector('.ms-app');

    ctx.Store.setRoute({ name: 'server', params: { serverId: 'local', section: 'performance' } });
    ctx.Shell.render();
    expect(app.classList.contains('mode-status')).toBe(true);
    expect(app.classList.contains('mode-terminal')).toBe(false);

    ctx.Store.setRoute({ name: 'settings', params: {} });
    ctx.Shell.render();
    expect(app.classList.contains('mode-settings')).toBe(true);
    expect(app.classList.contains('mode-status')).toBe(false);

    seedLocalTmux(ctx.Store);
    ctx.Shell.render();
    expect(app.classList.contains('mode-terminal')).toBe(true);
    expect(app.classList.contains('mode-status')).toBe(false);
    expect(app.classList.contains('mode-settings')).toBe(false);
  });

  it('scopes the status width to its own property so terminal width is untouched', () => {
    // Visiting 状态 must not overwrite the width the user chose for the tree.
    const styles = readFileSync('plugins/ui/client/css/style.css', 'utf8');
    expect(styles).toMatch(/--ms-status-sidebar-width:\s*\d+px/);
    expect(styles).toMatch(/\.ms-app\.mode-status[\s\S]{0,120}--ms-sidebar-effective-width:\s*var\(--ms-status-sidebar-width\)/);
    // The resizer writes --ms-sidebar-width, so it must not be reachable there.
    expect(styles).toContain('.ms-app.mode-status .sidebar-resizer');
    const hideBlock = styles.slice(
      styles.indexOf('.ms-app.mode-status .sidebar-resizer'),
      styles.indexOf('.brand {'),
    );
    expect(hideBlock).toMatch(/display:\s*none/);
  });
});

describe('AppShell status server rail', () => {
  let ctx;

  beforeEach(() => {
    ctx = loadShell();
    seedTwoServers(ctx.Store);
    ctx.Store.setRoute({ name: 'server', params: { serverId: 'api-linux', section: 'performance' } });
    ctx.Shell.render();
  });

  it('replaces the session tree with a server overview list', () => {
    expect(ctx.document.querySelector('.server-rail')).toBeTruthy();
    expect(ctx.document.querySelector('.tree-window-row')).toBeNull();
    expect(ctx.document.querySelector('.server-switcher')).toBeNull();
    expect(ctx.document.querySelectorAll('.server-rail-item')).toHaveLength(2);
  });

  it('shows name, state, address and latency for each server', () => {
    const rows = [...ctx.document.querySelectorAll('.server-rail-item')];
    expect(rows[0].textContent).toContain('本机');
    expect(rows[0].querySelector('.dot').className).toContain('online');
    expect(rows[1].textContent).toContain('api-linux');
    expect(rows[1].textContent).toContain('10.0.0.21');
    expect(rows[1].textContent).toContain('41ms');
    expect(rows[1].querySelector('.dot').className).toContain('warn');
  });

  it('shows a known metric as a percentage and an unknown one as an em dash', () => {
    const rows = [...ctx.document.querySelectorAll('.server-rail-item')];
    expect(rows[0].querySelector('.server-rail-metrics').textContent).toContain('33%');
    expect(rows[0].querySelector('.server-rail-metrics').textContent).toContain('88%');
    // A server with no sample must never read as 0%.
    const remote = rows[1].querySelector('.server-rail-metrics').textContent;
    expect(remote).toContain('—');
    expect(remote).not.toContain('0%');
  });

  it('marks the routed server as selected', () => {
    const selected = ctx.document.querySelectorAll('.server-rail-item.selected');
    expect(selected).toHaveLength(1);
    expect(selected[0].dataset.railServer).toBe('api-linux');
    expect(selected[0].getAttribute('aria-current')).toBe('true');
  });

  it('routes each row to that server detail, keeping the current section', () => {
    ctx.Store.setRoute({ name: 'server', params: { serverId: 'api-linux', section: 'performance' } });
    ctx.Shell.render();
    const routes = [...ctx.document.querySelectorAll('.server-rail-item')].map((n) => n.dataset.route);
    // Switching servers while comparing performance must stay on performance.
    expect(routes).toEqual(['#/servers/local/performance', '#/servers/api-linux/performance']);
  });

  it('gives every server the same status sections, the Agent console included', () => {
    ctx.Store.setRoute({ name: 'server', params: { serverId: 'local', section: 'codex' } });
    ctx.Shell.render();
    const routes = [...ctx.document.querySelectorAll('.server-rail-item')].map((n) => n.dataset.route);
    // Every server runs the full panel, so a remote row links like the local one.
    expect(routes).toEqual(['#/servers/local/agents', '#/servers/api-linux/agents']);
    expect(ctx.Shell._titleFor({ name: 'server', params: { section: 'agents' } })).toBe('Agent 控制台');
  });

  it('falls back to the first visible local monitor section in rail links', () => {
    ctx.Store.setUi({ showPerformance: false, showClaude: true, showCodex: false });
    ctx.Store.setRoute({ name: 'server', params: { serverId: 'local', section: 'performance' } });
    ctx.Shell.render();

    expect(ctx.Shell.localStatusSections()).toEqual(['agents']);
    expect(ctx.Shell.defaultStatusSection('local')).toBe('agents');
    expect(ctx.Shell.resolveStatusSection('local', 'performance')).toBe('agents');
    expect(ctx.Shell.resolveStatusSection('api-linux', 'claude')).toBe('agents');
    expect([...ctx.document.querySelectorAll('.server-rail-item')].map((n) => n.dataset.route))
      .toEqual(['#/servers/local/agents', '#/servers/api-linux/agents']);
    expect(ctx.Shell._titleFor({ name: 'server', params: { section: 'agents' } })).toBe('Agent 控制台');
  });

  it('offers an add-server entry', () => {
    expect(ctx.document.querySelector('.server-rail, .tree-section-head')).toBeTruthy();
    expect(ctx.document.querySelector('[data-action="add-server"]')).toBeTruthy();
  });

  it('restores the session tree when going back to the terminal', () => {
    seedLocalTmux(ctx.Store);
    ctx.Shell.render();
    expect(ctx.document.querySelector('.server-rail')).toBeNull();
    expect(ctx.document.querySelector('.server-switcher')).toBeTruthy();
    expect(ctx.document.querySelectorAll('.tree-window-row')).toHaveLength(2);
  });
});

describe('AppShell status server resolution', () => {
  it('prefers the routed server', () => {
    const ctx = loadShell();
    seedTwoServers(ctx.Store);
    expect(ctx.Shell.statusServerId({ name: 'server', params: { serverId: 'api-linux' } })).toBe('api-linux');
  });

  it('falls back to the remembered server when the route has none', () => {
    const ctx = loadShell();
    seedTwoServers(ctx.Store);
    ctx.Store.setUi({ lastStatusServerId: 'api-linux' });
    expect(ctx.Shell.statusServerId({ name: 'servers', params: {} })).toBe('api-linux');
  });

  it('falls back to local when the remembered server no longer exists', () => {
    const ctx = loadShell();
    seedTwoServers(ctx.Store);
    ctx.Store.setUi({ lastStatusServerId: 'deleted-host' });
    expect(ctx.Shell.statusServerId({ name: 'servers', params: {} })).toBe('local');
  });

  it('falls back to local with no preference at all', () => {
    const ctx = loadShell();
    seedTwoServers(ctx.Store);
    expect(ctx.Shell.statusServerId({ name: 'servers', params: {} })).toBe('local');
  });
});

describe('AppShell sections from the plugins on the page (PanelSlots)', () => {
  it('shows no tab, settings section or default for a plugin whose scripts are not there', () => {
    const ctx = loadShell({ sections: false });
    ctx.win.eval(SERVERS);
    seedTwoServers(ctx.Store);
    // Only the shell's own: the connection tab and three settings sections.
    expect(ctx.Shell.statusSections().map((s) => s.id)).toEqual(['connection']);
    expect(ctx.Shell.localStatusSections()).toEqual([]);
    expect(ctx.Shell.defaultStatusSection('local')).toBe('connection');
    expect(ctx.Shell.resolveStatusSection('local', 'performance')).toBe('connection');
    expect(ctx.Shell.settingsSections().map((s) => s.id)).toEqual(['appearance', 'workspace', 'security', 'about']);
    expect(ctx.Shell.settingsSection('management').id).toBe('appearance');

    // The metrics plugin's registration alone brings its tab back, first.
    ctx.win.eval(readFileSync('plugins/metrics/client/js/perf-section.js', 'utf8'));
    expect(ctx.Shell.statusSections().map((s) => s.id)).toEqual(['performance', 'connection']);
    expect(ctx.Shell.defaultStatusSection('local')).toBe('performance');
  });

  it('orders every plugin section and resolves the former usage pages to the Agent console', () => {
    const ctx = loadShell();
    ctx.win.eval(SERVERS);
    seedTwoServers(ctx.Store);
    expect(ctx.Shell.statusSections().map((s) => s.id)).toEqual(['performance', 'agents', 'sessions', 'connection']);
    expect(ctx.Shell.resolveStatusSection('local', 'codex')).toBe('agents');
    ctx.Store.setUi({ showPerformance: false, showClaude: false, showCodex: true });
    expect(ctx.Shell.statusSections().map((s) => s.id)).toEqual(['agents', 'sessions', 'connection']);
  });
});

describe('AppShell settings navigation', () => {
  it('renders a settings nav instead of the server tree', () => {
    const ctx = loadShell();
    ctx.win.eval(SERVERS);
    seedTwoServers(ctx.Store);
    ctx.Store.setRoute({ name: 'settings', params: {} });
    ctx.Shell.render();

    const items = [...ctx.document.querySelectorAll('.settings-nav-item')];
    expect(items.map((n) => n.dataset.settingsSection)).toEqual(['appearance', 'workspace', 'management', 'security', 'about']);
    expect(items.map((n) => n.textContent)).toEqual(['外观', '工作区', '管理中心', '连接与安全', '关于']);
    expect(ctx.document.querySelector('.server-rail')).toBeNull();
    expect(ctx.document.querySelector('.tree-window-row')).toBeNull();
  });

  it('marks the active settings section', () => {
    const ctx = loadShell();
    ctx.win.eval(SERVERS);
    ctx.win.ServersPage = { settingsSection: 'about' };
    ctx.Store.setRoute({ name: 'settings', params: {} });
    ctx.Shell.render();
    const selected = ctx.document.querySelectorAll('.settings-nav-item.selected');
    expect(selected).toHaveLength(1);
    expect(selected[0].dataset.settingsSection).toBe('about');
  });
});

describe('AppShell sidebar width applies immediately', () => {
  const styles = readFileSync('plugins/ui/client/css/style.css', 'utf8');

  it('does not transition a width that comes from a custom property', () => {
    // A transitioned property whose value is substituted from an unregistered
    // custom property keeps its stale used value when only that property
    // changes: collapsing the sidebar, or entering status mode, kept painting
    // the previous width even though the property already resolved to the new one.
    const shellGrid = styles.slice(
      styles.indexOf('.ms-app {'),
      styles.indexOf('.ms-app.sidebar-collapsed {'),
    );
    expect(shellGrid).toContain('grid-template-columns: var(--ms-sidebar-effective-width)');
    expect(shellGrid).not.toMatch(/transition:[^;]*grid-template-columns/);

    const sidebar = styles.slice(styles.indexOf('.ms-sidebar {'), styles.indexOf('.sidebar-toggle {'));
    expect(sidebar).toContain('width: var(--ms-sidebar-effective-width)');
    expect(sidebar).not.toMatch(/transition:[^;]*\bwidth\b/);
  });

  it('hides the controls that cannot change a mode-scoped width', () => {
    // In status and settings mode the width is fixed by the mode, so a collapse
    // toggle there would only flip a preference with no visible effect.
    const block = styles.slice(
      styles.indexOf('.ms-app.mode-status .sidebar-resizer'),
      styles.indexOf('.brand {'),
    );
    expect(block).toContain('.ms-app.mode-status .sidebar-toggle');
    expect(block).toContain('.ms-app.mode-settings .sidebar-toggle');
    expect(block).toContain('.ms-app.mode-status .sidebar-resizer');
    expect(block).toContain('.ms-app.mode-settings .sidebar-resizer');
    expect(block).toMatch(/display:\s*none/);
  });
});

describe('AppShell mobile workspace sheet', () => {
  it('synchronizes preview reminders when the menu first opens', () => {
    const { win, Shell, Store } = loadShell();
    Object.defineProperty(win, 'innerWidth', { value: 375, configurable: true });
    seedLocalTmux(Store);
    const syncAttention = vi.fn(); win.NotificationPanel = { syncAttention };
    Shell.openMobileWorkspaceSheet();
    expect(syncAttention).toHaveBeenCalledOnce();
    win.close();
  });

  it('makes the thumb rail follow the current server and resolves omitted pane IDs', () => {
    const ctx = loadShell();
    Object.defineProperty(ctx.win, 'innerWidth', { value: 375, configurable: true });
    seedLocalTmux(ctx.Store);
    ctx.document.querySelector('.ms-main').insertAdjacentHTML('beforeend', '<nav class="mobile-dock"><button data-route="#/terminal/local" data-terminal-home></button><button data-action="mobile-files"></button><button data-route="#/servers"></button></nav>');
    const route = { name: 'terminal', params: { serverId: 'local', sessionId: '$0', windowId: '@0' } };
    ctx.Store.setRoute(route);
    ctx.Shell.render();
    expect(ctx.Shell.mobilePaneId(route)).toBe('%95');
    expect(ctx.document.querySelector('.mobile-dock [data-action="mobile-files"]').disabled).toBe(false);
    expect(ctx.document.querySelector('.mobile-dock [data-terminal-home]').getAttribute('aria-current')).toBe('page');
    ctx.win.TerminalTarget = { serverId: 'local', sessionId: '$0', windowId: '@0' };
    ctx.win.state = { currentSession: 'DataAnt', currentWindow: '1', currentPane: '%live' };
    expect(ctx.Shell.mobilePaneId(route)).toBe('%live');
    ctx.win.TerminalTarget.serverId = 'remote';
    expect(ctx.Shell.mobilePaneId(route)).toBe('%95');
    ctx.Store.setRoute({ name: 'settings', params: {} });
    ctx.Shell.render();
    expect(ctx.document.querySelector('.mobile-dock [data-action="mobile-files"]').disabled).toBe(true);
    ctx.win.close();
  });

  it('contains focus in the sheet and restores the actual bottom trigger', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store);
    ctx.win.MobileUI = { isMobile: () => true };
    const bottom = ctx.document.createElement('button');
    bottom.dataset.action = 'mobile-workspace';
    ctx.document.querySelector('.ms-main').appendChild(bottom);
    bottom.focus();
    ctx.Shell.openMobileWorkspaceSheet();
    expect(ctx.document.querySelector('.ms-app').inert).toBe(true);
    expect(bottom.getAttribute('aria-expanded')).toBe('true');
    const sheet = ctx.document.getElementById('ms-mobile-workspace-sheet');
    const buttons = [...sheet.querySelectorAll('button')];
    buttons.at(-1).focus();
    ctx.document.dispatchEvent(new ctx.win.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(ctx.document.activeElement).toBe(buttons[0]);
    ctx.document.dispatchEvent(new ctx.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(ctx.document.querySelector('.ms-app').inert).toBe(false);
    expect(ctx.document.activeElement).toBe(bottom);
    expect(bottom.getAttribute('aria-expanded')).toBe('false');
    ctx.win.close();
  });

  it('exposes the same creation shortcuts and per-row menus on desktop and mobile', () => {
    const ctx = loadShell();
    Object.defineProperty(ctx.win, 'innerWidth', { value: 375, configurable: true });
    seedLocalTmux(ctx.Store);
    ctx.Shell.render();
    ctx.Shell.openMobileWorkspaceSheet();

    const sheet = ctx.document.getElementById('ms-mobile-workspace-sheet');
    expect(sheet.querySelector('.tree-section-head [data-action="new-session"]')).not.toBeNull();
    expect(sheet.querySelector('[data-action="new-window"]').dataset.session).toBe('$0');
    expect(sheet.querySelectorAll('[data-action="workspace-entity-menu"]')).toHaveLength(3);
    expect(sheet.querySelector('[data-action="close-session"]')).toBeNull();
    expect(sheet.querySelector('[data-action="close-window"]')).toBeNull();
    expect(ctx.document.querySelector('.ms-sidebar [data-action="close-session"]')).toBeNull();
    expect(ctx.document.querySelectorAll('.ms-sidebar .tree-menu-button')).toHaveLength(3);
    ctx.win.close();
  });

  it('offers session creation in an empty workspace and hides unsupported operations', () => {
    const ctx = loadShell();
    Object.defineProperty(ctx.win, 'innerWidth', { value: 375, configurable: true });
    seedLocalTmux(ctx.Store, { sessions: [] });
    ctx.Shell.render();
    ctx.Shell.openMobileWorkspaceSheet();
    const sheet = ctx.document.getElementById('ms-mobile-workspace-sheet');
    expect(sheet.querySelector('[data-action="new-session"]')).not.toBeNull();

    seedLocalTmux(ctx.Store);
    ctx.Store.setWorkspace('local', { ...ctx.Shell.workspace('local'), actions: {} });
    ctx.Shell.render();
    expect(sheet.querySelector('.tree-add-button')).toBeNull();
    expect(sheet.querySelectorAll('.tree-window-row')).toHaveLength(2);
    ctx.win.close();
  });

  it('uses the title trigger to expose active session and window navigation on phones', () => {
    const ctx = loadShell();
    Object.defineProperty(ctx.win, 'innerWidth', { value: 375, configurable: true });
    seedLocalTmux(ctx.Store);
    ctx.Shell.render();

    const trigger = ctx.document.querySelector('.mobile-workspace-trigger');
    expect(trigger.hidden).toBe(false);
    expect(trigger.textContent).toContain('1 三绿');
    expect(ctx.document.getElementById('ms-mobile-subtitle').textContent).toBe('DataAnt');
    expect(trigger.getAttribute('aria-label')).toContain('DataAnt / 1 三绿');

    ctx.Shell.openMobileWorkspaceSheet();
    const sheet = ctx.document.getElementById('ms-mobile-workspace-sheet');
    expect(sheet).not.toBeNull();
    const hostToggle = sheet.querySelector('#ms-mobile-workspace-host-toggle');
    expect(hostToggle).not.toBeNull();
    expect(hostToggle.textContent).toContain('本机');
    expect(sheet.querySelector('[data-action="mobile-server"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const active = sheet.querySelector('.tree-window-row .tree-item.active');
    expect(active.dataset.route).toContain('#/terminal/local/%240/%400');

    // Toggling the embedded host capsule switches to inline managed hosts list + add-server
    ctx.Shell.toggleMobileWorkspaceHostMode();
    expect(hostToggle.getAttribute('aria-expanded')).toBe('true');
    expect(sheet.querySelector('#ms-mobile-workspace-hosts').hidden).toBe(false);
    expect(sheet.querySelector('#ms-mobile-workspace-tree').hidden).toBe(true);
    expect(sheet.querySelector('[data-action="mobile-workspace-select-host"][data-server-id="local"]')).not.toBeNull();
    expect(sheet.querySelector('#ms-mobile-workspace-hosts [data-action="add-server"]')).not.toBeNull();
    ctx.Shell.toggleMobileWorkspaceHostMode();
    expect(sheet.querySelector('#ms-mobile-workspace-hosts').hidden).toBe(true);
    expect(sheet.querySelector('#ms-mobile-workspace-tree').hidden).toBe(false);

    ctx.Store.setSessionExpanded('local', '$0', false);
    ctx.Shell.render();
    expect(sheet.querySelectorAll('.tree-window-row')).toHaveLength(2);

    ctx.Shell.closeMobileWorkspaceSheet();
    expect(ctx.document.getElementById('ms-mobile-workspace-sheet')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(ctx.document.activeElement).toBe(trigger);
  });

  it('keeps Workspace Sheet free of legacy desktop toolbar and duplicate inline filter, and renders menu icon + 按目录 pill on mobile', () => {
    const ctx = loadShell();
    ctx.win.eval(readFileSync('plugins/ui/client/js/icon-registry.js', 'utf8'));
    Object.defineProperty(ctx.win, 'innerWidth', { value: 375, configurable: true });
    ctx.win.MobileUI = { isMobile: () => true };
    seedLocalTmux(ctx.Store);
    ctx.Shell.render();

    const trigger = ctx.document.querySelector('.mobile-workspace-trigger');
    expect(trigger.querySelector('.mobile-workspace-mark svg[data-icon="menu"]')).not.toBeNull();
    expect(trigger.getAttribute('aria-label')).toContain('导航与工作台');

    ctx.Shell.openMobileWorkspaceSheet();
    const sheet = ctx.document.getElementById('ms-mobile-workspace-sheet');
    expect(sheet.classList.contains('ms-mobile-sheet-top')).toBe(true);
    expect(ctx.document.getElementById('ms-mobile-workspace-tools')).toBeNull();
    expect(ctx.document.getElementById('ms-mobile-workspace-filter')).toBeNull();
    expect(sheet.querySelector('[data-action="mobile-search"]')).not.toBeNull();

    const wtPill = sheet.querySelector('#ms-mobile-workspace-tree .tree-view-toggle.is-mobile-pill');
    expect(wtPill).not.toBeNull();
    expect(wtPill.textContent).toContain('按目录');

    ctx.Shell.closeMobileWorkspaceSheet({ restoreFocus: false });
    ctx.win.close();
  });

  it('keeps 4-key bottom nav and Push header across settings, status, and ssh routes without legacy dock', () => {
    const ctx = loadShell();
    Object.defineProperty(ctx.win, 'innerWidth', { value: 375, configurable: true });
    seedLocalTmux(ctx.Store);
    ctx.Shell.render();
    ctx.Shell.openMobileWorkspaceSheet();

    // Settings root: Push < 终端 header, Workspace Sheet keeps always-visible 4-key nav
    ctx.Store.setRoute({ name: 'settings', params: {} });
    ctx.Shell.render();

    const sheet = ctx.document.getElementById('ms-mobile-workspace-sheet');
    expect(sheet).not.toBeNull();
    expect(sheet.classList.contains('has-terminal')).toBe(false);
    expect(sheet.querySelector('.mobile-menu-nav')).toBeNull();
    const navButtons = [...sheet.querySelectorAll('.ms-mobile-sheet-nav button')];
    expect(navButtons.map((b) => b.dataset.navKey)).toEqual(['files', 'host', 'tools', 'settings']);
    expect(sheet.querySelector('[data-nav-key="files"]').disabled).toBe(true);
    expect(sheet.querySelector('[data-nav-key="settings"]').classList.contains('active')).toBe(true);
    expect(sheet.querySelector('#ms-mobile-workspace-host-toggle')).not.toBeNull();
    expect(ctx.document.querySelector('.mobile-workspace-trigger').hidden).toBe(true);
    expect(ctx.document.getElementById('ms-mobile-back').hidden).toBe(false);
    expect(ctx.document.getElementById('ms-mobile-back').textContent).toContain('终端');
    expect(ctx.document.getElementById('ms-mobile-push-title').textContent).toBe('设置');

    // Settings subpage: Push < 设置 header
    ctx.Store.setRoute({ name: 'settings', params: { section: 'security' } });
    ctx.Shell.render();
    expect(ctx.document.getElementById('ms-mobile-back').textContent).toContain('设置');
    expect(ctx.document.getElementById('ms-mobile-back').dataset.backTarget).toBe('settings');

    // Status page: Push < 终端 + clickable host pill + right more button
    ctx.Store.setRoute({ name: 'server', params: { serverId: 'local', section: 'performance' } });
    ctx.Shell.render();
    expect(ctx.document.getElementById('ms-mobile-back').textContent).toContain('终端');
    expect(ctx.document.getElementById('ms-mobile-status-host').hidden).toBe(false);
    expect(ctx.document.getElementById('ms-mobile-status-host').textContent).toContain('本机');
    expect(ctx.document.getElementById('ms-mobile-status-more').hidden).toBe(false);

    // SSH route: mode is 'ssh' (never 'terminal'), Push < 终端 + SSH 管理 title
    ctx.Store.setRoute({ name: 'ssh', params: {} });
    ctx.Shell.render();
    expect(ctx.Shell.mode({ name: 'ssh', params: {} })).toBe('ssh');
    expect(ctx.document.querySelector('.ms-app').classList.contains('mode-ssh')).toBe(true);
    expect(ctx.document.querySelector('.ms-app').classList.contains('mode-terminal')).toBe(false);
    expect(ctx.document.getElementById('ms-mobile-back').hidden).toBe(false);
    expect(ctx.document.getElementById('ms-mobile-push-title').textContent).toBe('SSH 管理');
    expect(ctx.document.getElementById('ms-mobile-status-more').hidden).toBe(true);

    ctx.Shell.closeMobileWorkspaceSheet();
    ctx.win.close();
  });

  it('highlights workbench session, parks Workspace Sheet for nested Quick Tools (< 工作台), and exposes top-anchored Host Sheet with BackStack coordination', () => {
    const ctx = loadShell();
    ctx.win.eval(readFileSync('plugins/ui/client/js/icon-registry.js', 'utf8'));
    ctx.win.eval(readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8'));
    seedLocalTmux(ctx.Store, {
      sessions: [
        { id: '$0', name: 'DataAnt', active: true, windows: [{ id: '@0', index: 1, name: 'main-win', active: true, panes: [{ id: '%1', command: 'fish' }] }] },
        { id: '$1', name: 'Infra', active: false, windows: [{ id: '@1', index: 1, name: 'logs-win', active: false, panes: [{ id: '%2', command: 'zsh' }] }] },
      ],
    });
    ctx.win.Blocks = { ui: { selectedContext: () => ({ onTerminal: true, serverId: 'local', sessionId: '$1', windowId: '@1' }) } };
    ctx.Store.setRoute({ name: 'workbench', params: { serverId: 'local', viewId: 'v1' } });
    ctx.Shell.render();

    const activeGroup = ctx.document.querySelector('.ms-sidebar .tree-session-group.active');
    expect(activeGroup.querySelector('[data-session="$1"]')).not.toBeNull();
    expect(activeGroup.querySelector('.tree-window-row .tree-item.active')).not.toBeNull();

    Object.defineProperty(ctx.win, 'innerWidth', { value: 375, configurable: true });
    ctx.win.MobileUI = { isMobile: () => true };
    ctx.Shell.openMobileWorkspaceSheet();
    const sheet = ctx.document.getElementById('ms-mobile-workspace-sheet');
    expect(ctx.Shell.mode({ name: 'workbench', params: { serverId: 'local', viewId: 'v1' } })).toBe('terminal');
    expect(sheet.classList.contains('has-terminal')).toBe(true);
    expect(sheet.classList.contains('ms-mobile-sheet-top')).toBe(true);
    expect(sheet.querySelectorAll('.ms-mobile-sheet-nav button')).toHaveLength(4);
    expect(sheet.querySelector('#ms-mobile-workspace-filter')).toBeNull();
    expect(sheet.querySelector('#ms-mobile-workspace-tools')).toBeNull();
    expect(ctx.win.AnymuxBackStack.has('mobile-workspace-sheet')).toBe(true);

    // Preserve scroll position across nested Workspace -> Quick Tools -> Back round-trip
    const wsTree = ctx.document.getElementById('ms-mobile-workspace-tree');
    wsTree.scrollTop = 128;

    // Opening Quick Tools from Workspace Sheet parks Workspace Sheet, stays top-anchored, renders < 工作台, and includes ports
    ctx.Shell.openMobileToolsSheet();
    expect(ctx.Shell.isMobileWorkspaceOpen()).toBe(false);
    expect(sheet.hidden).toBe(true);
    expect(sheet.dataset.parked).toBe('1');
    expect(ctx.Shell.isMobileToolsSheetOpen()).toBe(true);
    const toolsSheet = ctx.document.getElementById('ms-mobile-tools-sheet');
    expect(toolsSheet.classList.contains('ms-mobile-sheet-top')).toBe(true);
    expect(toolsSheet.querySelector('[data-action="mobile-tools-back"]').textContent).toContain('工作台');
    const toolIds = [...toolsSheet.querySelectorAll('[data-tool-id]')].map((b) => b.dataset.toolId);
    expect(toolIds).toEqual(['search', 'worktrees', 'ports', 'session-vault', 'automations', 'orchestration', 'scratch-drawer', 'ssh']);
    expect(ctx.win.AnymuxBackStack.has('mobile-tools-sheet')).toBe(true);
    expect(ctx.win.AnymuxBackStack.has('mobile-workspace-sheet')).toBe(true);

    // First Back restores parked Workspace Sheet with preserved scrollTop
    expect(ctx.win.AnymuxBackStack.handleBack()).toBe(true);
    expect(ctx.Shell.isMobileToolsSheetOpen()).toBe(false);
    expect(ctx.Shell.isMobileWorkspaceOpen()).toBe(true);
    expect(sheet.hidden).toBe(false);
    expect(wsTree.scrollTop).toBe(128);
    expect(ctx.document.querySelector('.ms-app').inert).toBe(true);

    // Re-open Quick Tools and close both with closeParkedWorkspace: true -> restores app.inert = false
    ctx.Shell.openMobileToolsSheet();
    ctx.Shell.closeMobileToolsSheet({ closeParkedWorkspace: true });
    expect(ctx.Shell.isMobileToolsSheetOpen()).toBe(false);
    expect(ctx.Shell.isMobileWorkspaceOpen()).toBe(false);
    expect(ctx.document.getElementById('ms-mobile-workspace-sheet')).toBeNull();
    expect(ctx.document.querySelector('.ms-app').inert).toBe(false);

    // Standalone Quick Tools (when Workspace Sheet is not open) stays bottom-anchored without < 工作台
    ctx.Shell.openMobileToolsSheet();
    const standaloneTools = ctx.document.getElementById('ms-mobile-tools-sheet');
    expect(standaloneTools.classList.contains('ms-mobile-sheet-top')).toBe(false);
    expect(standaloneTools.querySelector('[data-action="mobile-tools-back"]')).toBeNull();
    expect(ctx.win.AnymuxBackStack.handleBack()).toBe(true);
    expect(ctx.Shell.isMobileToolsSheetOpen()).toBe(false);

    // Opening L2 Host Sheet on status page is top-anchored, lists managed hosts + add-server, and closes via BackStack
    ctx.Store.setRoute({ name: 'server', params: { serverId: 'local', section: 'performance' } });
    ctx.Shell.openMobileHostSheet({ mode: 'status' });
    expect(ctx.Shell.isMobileHostSheetOpen()).toBe(true);
    expect(ctx.document.getElementById('ms-mobile-host-sheet').classList.contains('ms-mobile-sheet-top')).toBe(true);
    expect(ctx.document.querySelector('#ms-mobile-host-sheet [data-action="mobile-status-select-host"][data-server-id="local"]')).not.toBeNull();
    expect(ctx.document.querySelector('#ms-mobile-host-sheet [data-action="add-server"]')).not.toBeNull();
    expect(ctx.win.AnymuxBackStack.handleBack()).toBe(true);
    expect(ctx.Shell.isMobileHostSheetOpen()).toBe(false);
    ctx.win.close();
  });

  it('splits mobile host sheets into 受管主机 (server) and 快速 SSH 书签 (key-round), supports quick connect/manage, and builds complete status ⋯ menu items', async () => {
    const ctx = loadShell();
    ctx.win.eval(readFileSync('plugins/ui/client/js/icon-registry.js', 'utf8'));
    ctx.win.eval(readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8'));
    ctx.Store.setServers([
      { id: 'local', name: '本机', kind: 'local', immutable: true },
      { id: 'gpu-1', name: 'GPU 节点', kind: 'remote', immutable: false },
    ]);
    ctx.Store.setHealth('local', { state: 'online', latencyMs: 12 });
    ctx.Store.setHealth('gpu-1', { state: 'online', latencyMs: 28 });
    ctx.Store.setWorkspace('gpu-1', { serverId: 'gpu-1', provider: 'tmux', sessions: [] });

    const quickList = [
      { id: 'b1', label: '生产跳板机', group: '运维', username: 'ops', host: '10.20.8.11', port: 2222 },
    ];
    const connectQuick = vi.fn(async () => ({ session: 'ssh-ops', window: 0, pane: '%1' }));
    const routerGo = vi.fn();
    ctx.win.Router.go = routerGo;
    ctx.win.SshManager = {
      getCachedQuickConnections: () => null,
      listQuickConnections: vi.fn(async () => quickList),
      connectQuick,
    };

    Object.defineProperty(ctx.win, 'innerWidth', { value: 390, configurable: true });
    ctx.win.MobileUI = { isMobile: () => true };
    ctx.Store.setRoute({ name: 'server', params: { serverId: 'gpu-1', section: 'performance' } });
    ctx.Shell.render();

    // Open status host sheet and await async quick SSH hydration
    ctx.Shell.openMobileHostSheet({ mode: 'status' });
    await new Promise((r) => setTimeout(r, 0));

    const sheet = ctx.document.getElementById('ms-mobile-host-sheet');
    expect(sheet.querySelector('[data-host-section="managed"]').textContent).toContain('受管主机');
    expect(sheet.querySelector('[data-host-section="quick-ssh"]').textContent).toContain('快速 SSH 书签');
    expect(sheet.querySelector('[data-host-section="managed"] .ms-mobile-host-kind-icon')).not.toBeNull();
    const sshItem = sheet.querySelector('[data-action="mobile-quick-ssh-connect"][data-ssh-id="b1"]');
    expect(sshItem).not.toBeNull();
    expect(sshItem.textContent).toContain('生产跳板机');
    expect(sshItem.textContent).toContain('ops@10.20.8.11:2222');
    expect(sshItem.querySelector('.ms-mobile-host-kind-icon')).not.toBeNull();

    // Clicking quick SSH bookmark closes sheet BEFORE connectQuick resolves (preventing async back-kick)
    let resolveQuick;
    connectQuick.mockImplementationOnce(() => new Promise((r) => { resolveQuick = r; }));
    sshItem.click();
    expect(ctx.Shell.isMobileHostSheetOpen()).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(connectQuick).toHaveBeenCalledWith('b1', quickList[0]);
    resolveQuick({ session: 'ssh-ops', window: 0, pane: '%1' });
    await new Promise((r) => setTimeout(r, 0));

    // Workspace Sheet inline host mode also exposes quick SSH + "管理书签" button routing to #/ssh
    ctx.Shell.openMobileWorkspaceSheet();
    ctx.Shell.setMobileWorkspaceHostMode(true);
    const manageBtn = ctx.document.querySelector('#ms-mobile-workspace-hosts [data-action="mobile-ssh-manage"]');
    expect(manageBtn).not.toBeNull();
    expect(manageBtn.textContent).toBe('管理书签');
    manageBtn.click();
    expect(ctx.Shell.isMobileWorkspaceOpen()).toBe(false);
    expect(routerGo).toHaveBeenCalledWith({ name: 'ssh', params: {} });

    // buildMobileStatusMoreItems provides demoted sessions/connection + probe/edit/workspace without desktop detach-status
    const onProbe = vi.fn();
    const onEdit = vi.fn();
    const items = ctx.Shell.buildMobileStatusMoreItems('gpu-1', { onProbe, onEdit });
    const labels = items.filter((i) => !i.separator).map((i) => i.label);
    expect(labels).toEqual(['tmux 快照与备份', '连接与组件', '立即检测', '编辑主机', '打开工作区']);
    items.find((i) => i.id === 'sessions').action();
    expect(routerGo).toHaveBeenLastCalledWith({ name: 'server', params: { serverId: 'gpu-1', section: 'sessions' } });
    items.find((i) => i.id === 'connection').action();
    expect(routerGo).toHaveBeenLastCalledWith({ name: 'server', params: { serverId: 'gpu-1', section: 'connection' } });
    items.find((i) => i.id === 'probe').action();
    expect(onProbe).toHaveBeenCalledWith('gpu-1');
    items.find((i) => i.id === 'edit-server').action();
    expect(onEdit).toHaveBeenCalledWith('gpu-1');

    // Local immutable server hides 编辑主机
    const localLabels = ctx.Shell.buildMobileStatusMoreItems('local', { onProbe, onEdit })
      .filter((i) => !i.separator).map((i) => i.label);
    expect(localLabels).not.toContain('编辑主机');
    expect(localLabels).toContain('tmux 快照与备份');
    expect(localLabels).toContain('连接与组件');
    ctx.win.close();
  });

  it('links mobile Quick Tools orchestration card to TeamDock mobile sheet with pending badge and falls back to OrchestrationUI', () => {
    const ctx = loadShell();
    ctx.win.eval(readFileSync('plugins/ui/client/js/icon-registry.js', 'utf8'));
    ctx.win.eval(readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8'));
    Object.defineProperty(ctx.win, 'innerWidth', { value: 390, configurable: true });
    ctx.win.MobileUI = { isMobile: () => true };

    const openTeamSheet = vi.fn();
    const openOrchUi = vi.fn();
    let summary = { total: 2, pendingCount: 3, gateCount: 1, hasAttention: true };
    ctx.win.TeamDock = {
      getMobileSummary: () => summary,
      openMobileSheet: openTeamSheet,
    };
    ctx.win.OrchestrationUI = { open: openOrchUi };

    // 1. Active team with pending approvals shows pending badge and opens TeamDock.openMobileSheet()
    ctx.Shell.openMobileToolsSheet();
    const card = ctx.document.querySelector('#ms-mobile-tools-sheet [data-tool-id="orchestration"]');
    expect(card.classList.contains('has-pending')).toBe(true);
    expect(card.querySelector('[data-team-pending-badge]').textContent).toBe('3');
    card.click();
    expect(ctx.Shell.isMobileToolsSheetOpen()).toBe(false);
    expect(openTeamSheet).toHaveBeenCalledTimes(1);
    expect(openOrchUi).not.toHaveBeenCalled();

    // 2. When no active team exists, clicking falls back to OrchestrationUI.open()
    summary = { total: 0, pendingCount: 0, gateCount: 0, hasAttention: false };
    ctx.Shell.openMobileToolsSheet();
    const card2 = ctx.document.querySelector('#ms-mobile-tools-sheet [data-tool-id="orchestration"]');
    expect(card2.querySelector('[data-team-pending-badge]')).toBeNull();
    card2.click();
    expect(ctx.Shell.isMobileToolsSheetOpen()).toBe(false);
    expect(openOrchUi).toHaveBeenCalledTimes(1);
    ctx.win.close();
  });
});


describe('native titlebar drag regions', () => {
  it('excludes only interactive header buttons like the matrix trigger and branch button, leaving text draggable', async () => {
    const dom = new JSDOM('<header class="workspace-chrome"><div id="ms-topbar"><div class="crumbs">'
      + '<div id="ms-window-context"><span>本机 / 会话 / 窗口</span></div><button id="ms-matrix-btn">5</button><button>feat/header-copy</button>'
      + '</div></div></header>', { url: 'http://localhost/', runScripts: 'outside-only' });
    const win = dom.window;
    win.document.querySelector('header').getBoundingClientRect = () => ({ height: 44, top: 0 });
    win.document.querySelector('.crumbs').getBoundingClientRect = () => ({ left: 200, top: 8, width: 600, height: 28 });
    win.document.getElementById('ms-window-context').getBoundingClientRect = () => ({ left: 200, top: 8, width: 150, height: 28 });
    win.document.getElementById('ms-matrix-btn').getBoundingClientRect = () => ({ left: 322, top: 10, width: 22, height: 22 });
    win.document.querySelector('.crumbs > button:last-child').getBoundingClientRect = () => ({ left: 360, top: 8, width: 100, height: 28 });
    const messages = [];
    win.webkit = { messageHandlers: { anymuxAction: { postMessage: message => messages.push(message) } } };
    win.requestAnimationFrame = callback => { callback(); return 1; };
    win.eval(SHELL);
    win.AppShell.setHeader('全局', '设置', '');
    await Promise.resolve();
    expect(messages.at(-1).exclusions).toEqual([
      { x: 322, y: 10, width: 22, height: 22 }, { x: 360, y: 8, width: 100, height: 28 },
    ]);
    expect(win.document.querySelector('.crumbs').hasAttribute('role')).toBe(false);
    dom.window.close();
  });

  it('keeps compact icon-only sidebar footer consistent across terminal, status, and settings views', () => {
    const css = readFileSync(new URL('../../plugins/ui/client/css/workspace.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.ms-app\s+\.ms-sidebar\s+\.sidebar-footer\s*,\s*\.ms-app\.sidebar-collapsed\s+\.ms-sidebar\s+\.sidebar-footer\s*\{[^}]*justify-content:\s*center;\s*height:\s*42px/);
    expect(css).toMatch(/\.ms-app\s+\.sidebar-footer\s+\.nav-item\s*\{[^}]*flex:\s*0\s+0\s+40px/);
    expect(css).toMatch(/\.ms-app\s+\.sidebar-footer\s+\.nav-item\s+span\s*\{\s*display:\s*none;\s*\}/);
    expect(css).toMatch(/\.ms-app\.mode-terminal\.sidebar-collapsed\s+\.ms-sidebar\s+\.sidebar-footer\s*\{[^}]*height:\s*auto/);
    expect(css).toMatch(/\.tree-view-toggle\s*,/);
    expect(css).toMatch(/\.ms-app\s+\.tree-row-actions\s*\{[^}]*position:\s*absolute/);
  });

  it('allows wrapped .preview-window-notice rows to expand cleanly and keeps row actions anchored to the primary line', () => {
    const css = readFileSync(new URL('../../plugins/ui/client/css/workspace.css', import.meta.url), 'utf8');
    const sessionRowRule = css.match(/\.ms-app\s+\.tree-session-row,\s*\.ms-app\s+\.tree-session-row\.active\s*\{[^}]*\}/)?.[0] || '';
    expect(sessionRowRule).toContain('height:auto;');
    expect(sessionRowRule).not.toMatch(/;\s*height:\s*22px\b/);

    const actionsRule = css.match(/\.ms-app\s+\.tree-row-actions\s*\{[^}]*\}/)?.[0] || '';
    expect(actionsRule).toContain('top:0;');
    expect(actionsRule).toContain('height:28px;');
    expect(actionsRule).not.toContain('top:50%');
    expect(css).toContain('.ms-app .tree-session-row > .tree-row-actions { height:22px; }');

    expect(css).toContain(':not(:has(> .preview-window-notice:is(:hover,:focus-within))) .tree-row-actions');
    const noticeRule = css.match(/\.ms-app\s+:is\(\.tree-session-row,\s*\.tree-window-row\)\s*>\s*\.preview-window-notice\s*\{[^}]*\}/)?.[0] || '';
    expect(noticeRule).toContain('flex:0 0 100%;');
    expect(noticeRule).toContain('margin:4px 0 2px;');
  });

  it('hides right badges and reserves padding-right for visible desktop .tree-row-actions when not dragging panes', () => {
    const css = readFileSync(new URL('../../plugins/ui/client/css/workspace.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.ms-app\s+:is\(\.tree-session-row,\.tree-window-row\):has\(>\s*\.tree-row-actions\s*>\s*button\)\s*\{\s*--tree-actions-pad:28px;\s*\}/);
    expect(css).toMatch(/\.ms-app\s+:is\(\.tree-session-row,\.tree-window-row\):has\(>\s*\.tree-row-actions\s*>\s*button:nth-child\(2\)\)\s*\{\s*--tree-actions-pad:52px;\s*\}/);
    expect(css).toMatch(/\.ms-app\s+:is\(\.tree-session-row,\.tree-window-row\):has\(>\s*\.tree-row-actions\s*>\s*button:nth-child\(3\)\)\s*\{\s*--tree-actions-pad:76px;\s*\}/);
    expect(css).toMatch(/body:not\(\.is-dragging-pane\)\s+\.ms-app\s+:is\(\.tree-session-row,\.tree-window-row\):has\(>\s*\.tree-row-actions\s*>\s*button\):is\(:hover,:focus-within\)[\s\S]*?:is\(\.tree-session-right,\.sb-win-right,\.sb-active-dot\)[\s\S]*?display:none;/);
    expect(css).toMatch(/body:not\(\.is-dragging-pane\)\s+\.ms-app\s+:is\(\.tree-session-row,\.tree-window-row\):has\(>\s*\.tree-row-actions\s*>\s*button\):is\(:hover,:focus-within\)[\s\S]*?>\s*\.tree-item\s*\{\s*padding-right:var\(--tree-actions-pad,28px\);\s*\}/);
  });

  it('scopes sidebar .server-switcher layout rules under .ms-sidebar and keeps topbar .crumb-host compact', () => {
    const workspaceCss = readFileSync(new URL('../../plugins/ui/client/css/workspace.css', import.meta.url), 'utf8');
    const styleCss = readFileSync(new URL('../../plugins/ui/client/css/style.css', import.meta.url), 'utf8');
    expect(workspaceCss).toMatch(/\.ms-app\s+\.ms-sidebar\s+\.server-switcher,\s*\.ms-app\.sidebar-collapsed\s+\.ms-sidebar\s+\.server-switcher\s*\{/);
    expect(workspaceCss).toMatch(/\.workspace-chrome\s+\.ms-topbar\s+\.crumb-host\s*\{[^}]*width:auto;[^}]*height:22px;\s*min-height:22px;\s*margin:0;/);
    expect(styleCss).toMatch(/\.ms-app\.sidebar-collapsed\s+\.ms-sidebar\s+\.server-switcher\s*>\s*:last-child/);
    expect(styleCss).not.toMatch(/\.ms-app\.sidebar-collapsed\s+\.server-switcher\s*>\s*:last-child/);
  });

  it('reports interactive holes and updates them after a toolbar change', async () => {
    const dom = new JSDOM('<header class="workspace-chrome"><span>工作台</span><button>通知</button><summary>更多</summary></header>',
      { url: 'http://localhost/', runScripts: 'outside-only' });
    const win = dom.window;
    const header = win.document.querySelector('header');
    const button = header.querySelector('button');
    const summary = header.querySelector('summary');
    header.getBoundingClientRect = () => ({ height: 44, top: 0 });
    button.getBoundingClientRect = () => ({ left: 900, top: 8, width: 28, height: 28 });
    summary.getBoundingClientRect = () => ({ left: 940, top: 8, width: 28, height: 28 });
    const messages = [];
    win.webkit = { messageHandlers: { anymuxAction: { postMessage: (message) => messages.push(message) } } };
    win.requestAnimationFrame = (callback) => { callback(); return 1; };
    win.eval(SHELL);
    expect(messages[0]).toMatchObject({ action: 'titlebarDragRegions', height: 44, viewportWidth: 1024,
      exclusions: [{ x: 900, y: 8, width: 28, height: 28 }, { x: 940, y: 8, width: 28, height: 28 }] });
    button.getBoundingClientRect = () => ({ left: 860, top: 8, width: 28, height: 28 });
    button.setAttribute('aria-pressed', 'true');
    await Promise.resolve();
    expect(messages.at(-1).exclusions[0].x).toBe(860);
    expect(messages.at(-1).exclusions).toHaveLength(2);
    const overlay = win.document.createElement('div'); overlay.className = 'fp-overlay';
    win.document.body.append(overlay);
    await Promise.resolve();
    expect(messages.at(-1)).toMatchObject({ height: 0, exclusions: [] });
    overlay.remove(); await Promise.resolve();
    expect(messages.at(-1).height).toBe(44);
    const notification = win.document.createElement('div'); notification.className = 'notification-panel';
    win.document.body.append(notification); await Promise.resolve();
    expect(messages.at(-1).height).toBe(0);
    notification.remove(); await Promise.resolve();
    const picker = win.document.createElement('div'); picker.id = 'ms-server-popover'; picker.hidden = true;
    win.document.body.append(picker); await Promise.resolve();
    expect(messages.at(-1).height).toBe(44);
    picker.hidden = false; await Promise.resolve();
    expect(messages.at(-1).height).toBe(0);
    picker.hidden = true; await Promise.resolve();
    expect(messages.at(-1).height).toBe(44);
    const dialog = win.document.createElement('dialog'); dialog.className = 'wb-history'; dialog.setAttribute('open', '');
    win.document.body.append(dialog); await Promise.resolve();
    expect(messages.at(-1).height).toBe(0);
    dialog.removeAttribute('open'); await Promise.resolve();
    expect(messages.at(-1).height).toBe(44);
    dialog.remove();
    header.getBoundingClientRect = () => ({ height: 0, top: 0 });
    header.hidden = true; await Promise.resolve();
    expect(messages.at(-1)).toMatchObject({ height: 0, exclusions: [] });
    dom.window.close();
  });

  it('ignores hidden .fp-restoring overlays, closed <details> menu items, off-titlebar/0x0 controls, and resyncs on native fullscreen', async () => {
    const dom = new JSDOM('<header class="workspace-chrome">'
      + '<button id="sidebar-btn">侧栏</button>'
      + '<button id="hidden-pill" hidden>0</button>'
      + '<details id="wb-more"><summary id="more-btn">更多</summary>'
      + '<div class="wb-command-menu"><button id="menu-item">分割</button></div>'
      + '</details>'
      + '</header>', { url: 'http://localhost/', runScripts: 'outside-only' });
    const win = dom.window;
    const header = win.document.querySelector('header');
    let sidebarLeft = 81;
    header.getBoundingClientRect = () => ({ height: 42, top: 0 });
    win.document.getElementById('sidebar-btn').getBoundingClientRect = () => ({ left: sidebarLeft, top: 6, width: 30, height: 30 });
    win.document.getElementById('hidden-pill').getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0 });
    win.document.getElementById('more-btn').getBoundingClientRect = () => ({ left: 840, top: 6, width: 30, height: 30 });
    win.document.getElementById('menu-item').getBoundingClientRect = () => ({ left: 700, top: 48, width: 168, height: 34 });

    const messages = [];
    win.webkit = { messageHandlers: { anymuxAction: { postMessage: (message) => messages.push(message) } } };
    win.requestAnimationFrame = (callback) => { callback(); return 1; };
    win.eval(SHELL);

    expect(messages.at(-1)).toMatchObject({
      action: 'titlebarDragRegions',
      height: 42,
      exclusions: [
        { x: 81, y: 6, width: 30, height: 30 },
        { x: 840, y: 6, width: 30, height: 30 },
      ],
    });

    // Invisible .fp-restoring overlay must NOT disable titlebar dragging
    const restoring = win.document.createElement('div');
    restoring.className = 'fp-overlay fp-restoring';
    win.document.body.append(restoring);
    await Promise.resolve();
    expect(messages.at(-1).height).toBe(42);

    // Visible .fp-overlay DOES disable titlebar dragging
    restoring.classList.remove('fp-restoring');
    await Promise.resolve();
    expect(messages.at(-1).height).toBe(0);
    restoring.remove();
    await Promise.resolve();
    expect(messages.at(-1).height).toBe(42);

    // Opening <details> still skips menu items located below the 42px titlebar
    const details = win.document.getElementById('wb-more');
    details.setAttribute('open', '');
    await Promise.resolve();
    expect(messages.at(-1).exclusions).toHaveLength(2);

    // Native fullscreen event triggers titlebar resync when layout shifts
    const countBefore = messages.length;
    sidebarLeft = 12;
    win.document.dispatchEvent(new win.CustomEvent('anymux-native-fullscreen', { detail: { active: true } }));
    expect(messages.length).toBeGreaterThan(countBefore);
    expect(messages.at(-1).exclusions[0].x).toBe(12);
    dom.window.close();
  });

  it('temporarily auto-collapses expanded sidebar in narrow desktop band (< 960px) and restores when widened', () => {
    const ctx = loadShell();
    const app = ctx.document.querySelector('.ms-app');
    Object.defineProperty(ctx.win, 'innerWidth', { value: 1200, writable: true, configurable: true });
    ctx.Shell.setSidebarCollapsed(false);
    ctx.Shell.syncResponsiveSidebar();
    expect(app.classList.contains('sidebar-collapsed')).toBe(false);
    expect(ctx.Store.getState().ui.sidebarCollapsed).toBe(false);

    // Shrink below 960px -> DOM collapses, but Store preference stays expanded (false)
    ctx.win.innerWidth = 840;
    ctx.win.dispatchEvent(new ctx.win.Event('resize'));
    expect(app.classList.contains('sidebar-collapsed')).toBe(true);
    expect(ctx.Store.getState().ui.sidebarCollapsed).toBe(false);

    // Widen back >= 960px -> restores expanded automatically
    ctx.win.innerWidth = 1100;
    ctx.win.dispatchEvent(new ctx.win.Event('resize'));
    expect(app.classList.contains('sidebar-collapsed')).toBe(false);

    // Manual expand inside narrow band stays respected while narrow
    ctx.win.innerWidth = 840;
    ctx.win.dispatchEvent(new ctx.win.Event('resize'));
    expect(app.classList.contains('sidebar-collapsed')).toBe(true);
    ctx.Shell.setSidebarCollapsed(false);
    ctx.Shell.syncResponsiveSidebar();
    expect(app.classList.contains('sidebar-collapsed')).toBe(false);
    ctx.win.close();
  });

  it('preserves sidebar session tree scrollTop across settings/status round-trips', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store);
    ctx.Shell.render();

    const subnav = ctx.document.querySelector('#ms-server-context .subnav');
    expect(subnav).not.toBeNull();
    subnav.scrollTop = 145;

    ctx.Store.setRoute({ name: 'settings', params: {} });
    ctx.Shell.render();
    expect(ctx.document.querySelector('#ms-server-context .subnav')).toBeNull();

    ctx.Store.setRoute({ name: 'terminal', params: { serverId: 'local', sessionId: '$0', windowId: '@0' } });
    ctx.Shell.render();
    expect(ctx.document.querySelector('#ms-server-context .subnav').scrollTop).toBe(145);
    ctx.win.close();
  });

  it('hides internal sessions from sidebar trees and default target resolution while keeping lookup by id intact', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store, {
      sessions: [
        {
          id: '$99',
          name: '_anymux-internal',
          internal: true,
          active: false,
          windows: [
            { id: '@99', index: 1, name: 'team-run_1', active: false, panes: [{ id: '%999', command: 'codex', cwd: '/repo' }] },
          ],
        },
        {
          id: '$0',
          name: 'DataAnt',
          active: true,
          windows: [
            { id: '@0', index: 1, name: 'Windows', active: true, panes: [{ id: '%95', command: 'agy', cwd: '/repo' }] },
          ],
        },
      ],
    });
    ctx.Shell.render();

    const treeText = ctx.document.querySelector('#ms-server-context').textContent;
    expect(treeText).toContain('DataAnt');
    expect(treeText).not.toContain('_anymux-internal');
    expect(treeText).not.toContain('team-run_1');

    ctx.Shell.setWorktreeGrouping(true);
    const groupedText = ctx.document.querySelector('#ms-server-context').textContent;
    expect(groupedText).toContain('Windows');
    expect(groupedText).not.toContain('team-run_1');
    expect(groupedText).not.toContain('_anymux-internal');

    const fallbackTarget = ctx.Shell.resolveDefaultTarget('local');
    expect(fallbackTarget?.params?.sessionId).toBe('$0');
    expect(fallbackTarget?.params?.windowId).toBe('@0');
    expect(ctx.Shell._findSession(ctx.Shell.workspace('local'), '$99')?.name).toBe('_anymux-internal');
    ctx.win.close();
  });

  it('includes #ms-sidebar, #ms-rail-radar, and #ms-rail-radar-popover in index.html and covers titlebar drag when radar/context overlays open', async () => {
    const html = readFileSync('plugins/ui/client/index.html', 'utf8');
    expect(html).toContain('<aside class="ms-sidebar" id="ms-sidebar">');
    expect(html).toContain('<div class="rail-radar" id="ms-rail-radar"');
    expect(html).toContain('<div class="rail-radar-popover" id="ms-rail-radar-popover" hidden></div>');

    const dom = new JSDOM(
      '<header class="workspace-chrome"><button id="sb-btn">侧栏</button></header>'
      + '<aside class="ms-sidebar" id="ms-sidebar"><div id="ms-server-context"></div></aside>'
      + '<div class="rail-radar-popover" id="ms-rail-radar-popover" hidden></div>'
      + '<div class="context-menu ms-sidebar-context-menu" id="ms-sidebar-context-menu" hidden></div>',
      { url: 'http://localhost/', runScripts: 'outside-only' },
    );
    const win = dom.window;
    win.document.querySelector('header').getBoundingClientRect = () => ({ height: 40, top: 0 });
    win.document.getElementById('sb-btn').getBoundingClientRect = () => ({ left: 10, top: 5, width: 28, height: 28 });
    const messages = [];
    win.webkit = { messageHandlers: { anymuxAction: { postMessage: (msg) => messages.push(msg) } } };
    win.requestAnimationFrame = (cb) => { cb(); return 1; };
    win.eval(SHELL);

    const baseCount = messages.length;
    expect(messages.at(-1).height).toBe(40);

    // Mutations inside #ms-sidebar are ignored and do not thrash titlebarDragRegions
    win.document.getElementById('ms-server-context').innerHTML = '<div class="subnav">updated</div>';
    await Promise.resolve();
    expect(messages).toHaveLength(baseCount);

    // Opening #ms-rail-radar-popover covers titlebar (height: 0)
    const radarPopover = win.document.getElementById('ms-rail-radar-popover');
    radarPopover.hidden = false;
    await Promise.resolve();
    expect(messages.at(-1).height).toBe(0);
    radarPopover.hidden = true;
    await Promise.resolve();
    expect(messages.at(-1).height).toBe(40);

    // Opening #ms-sidebar-context-menu covers titlebar (height: 0)
    const ctxMenu = win.document.getElementById('ms-sidebar-context-menu');
    ctxMenu.hidden = false;
    await Promise.resolve();
    expect(messages.at(-1).height).toBe(0);
    dom.window.close();
  });

  it('renders 2-level T1 sectioned sidebar with SVG actions, .sb-active-dot, pure .sb-icon-slot, and worktree grouping parity', () => {
    const ctx = loadShell();
    seedLocalTmux(ctx.Store, {
      sessions: [
        {
          id: '$0',
          name: 'DataAnt',
          active: true,
          windows: [
            { id: '@0', index: 0, name: 'Windows', active: true, panes: [{ id: '%1', command: 'codex', cwd: '/repo/app' }, { id: '%2', command: 'zsh', cwd: '/repo/app' }] },
            { id: '@1', index: 1, name: 'docs', active: false, panes: [{ id: '%3', command: 'fish', cwd: '/repo/docs' }] },
          ],
        },
        {
          id: '$1',
          name: 'bg-session',
          active: false,
          windows: [
            { id: '@2', index: 0, name: 'shell', active: false, panes: [{ id: '%4', command: 'fish', cwd: '/repo/bg' }] },
          ],
        },
      ],
    });
    ctx.win.PanelSlots.terminalViews.register({
      id: 'workbench',
      mount: vi.fn(),
      unmount: vi.fn(),
      windowAction: () => 'open-workbench',
    });
    ctx.Store.setRoute({ name: 'terminal', params: { serverId: 'local', sessionId: '$0', windowId: '@0' } });
    ctx.Shell.render();

    const sidebar = ctx.document.getElementById('ms-server-context');
    expect(sidebar.querySelector('.tree-agent-list')).toBeNull();
    expect(sidebar.querySelector('.tree-session-row .tree-chev')).toBeNull();
    expect(sidebar.querySelector('.tree-view-toggle svg.tree-act-svg')).not.toBeNull();
    expect(sidebar.querySelector('[data-action="new-session"] svg.tree-act-svg')).not.toBeNull();

    // Collapsed non-active session shows .sb-collapse-pill with window count
    const bgSession = sidebar.querySelector('.tree-session-row[data-session="$1"]');
    expect(bgSession.querySelector('.sb-collapse-pill')?.textContent).toBe('1');

    // Idle shell ('fish') is suppressed from .cmd
    const docsRow = sidebar.querySelector('.tree-window-row[data-window="@1"]');
    expect(docsRow.querySelector('.cmd')).toBeNull();

    const activeBtn = sidebar.querySelector('.tree-window-row > .tree-item.active');
    expect(activeBtn).not.toBeNull();
    expect(activeBtn.querySelector('.sb-active-bar.sb-active-dot')).not.toBeNull();

    // Worktree grouping parity keeps full .tree-window-row structure, action, collapsible group headers, and mobile filter compatibility
    ctx.Shell.setWorktreeGrouping(true);
    const wtRows = sidebar.querySelectorAll('.tree-window-row[data-sidebar-entity="window"]');
    expect(wtRows).toHaveLength(3);
    expect(wtRows[0].dataset.window).toBe('@0');
    expect(wtRows[0].querySelector('.tree-item')?.dataset.action).toBe('open-workbench');
    expect(wtRows[0].querySelector('.tree-row-actions .tree-menu-button svg.tree-dots-svg')).not.toBeNull();
    const firstWtToggle = sidebar.querySelector('[data-worktree-toggle]');
    expect(firstWtToggle).not.toBeNull();
    firstWtToggle.click();
    expect(sidebar.querySelectorAll('.tree-window-row[data-sidebar-entity="window"]')).toHaveLength(2);
    sidebar.querySelector('[data-worktree-toggle]').click();

    // Mobile worktree-grouped tree renders labeled 按目录 pill and preserves grouped window rows
    const mobileTree = ctx.document.createElement('div');
    mobileTree.id = 'ms-mobile-workspace-tree';
    mobileTree.innerHTML = ctx.Shell._renderTree('local', { name: 'terminal', params: { serverId: 'local', sessionId: '$0', windowId: '@0' } }, true);
    ctx.document.body.appendChild(mobileTree);
    const mobileWtBtn = mobileTree.querySelector('.tree-view-toggle.is-mobile-pill');
    expect(mobileWtBtn).not.toBeNull();
    expect(mobileWtBtn.textContent).toContain('按目录');
    expect(mobileWtBtn.getAttribute('aria-pressed')).toBe('true');
    expect(mobileTree.querySelectorAll('.tree-session-group')).toHaveLength(3);
    expect(mobileTree.querySelectorAll('.tree-window-row')).toHaveLength(3);
    ctx.win.close();
  });

  it('renders 4th-level pane-switcher in #ms-page-title, opens showPanePicker with + 新建窗格, and renders 54px rail radar', () => {
    const dom = new JSDOM(
      SHELL_DOM.replace(
        '<div id="ms-server-popover" hidden></div>',
        '<div id="ms-rail-radar"></div><div id="ms-server-popover" hidden></div><div id="ms-rail-radar-popover" hidden></div>',
      ),
      { url: 'http://localhost/', runScripts: 'outside-only' },
    );
    const win = dom.window;
    loadSlots(win);
    win.eval(ROUTER);
    win.eval(STORE);
    win.eval(SHELL);

    seedLocalTmux(win.Store, {
      sessions: [
        {
          id: '$0',
          name: 'DataAnt',
          active: true,
          windows: [
            {
              id: '@0',
              index: 0,
              name: 'Windows',
              active: true,
              panes: [
                { id: '%81', index: 0, command: 'claude', label: '主力窗格', active: true },
                { id: '%152', index: 1, command: 'zsh', active: false },
              ],
            },
          ],
        },
      ],
    });
    win.PanelSlots.terminalViews.register({
      id: 'workbench',
      mount: vi.fn(),
      unmount: vi.fn(),
      windowAction: () => 'open-workbench',
    });
    const workspace = win.Store.getState().entities.workspaceByServerId.local;
    win.Store.setRoute({ name: 'terminal', params: { serverId: 'local', sessionId: '$0', windowId: '@0', paneId: '%81' } });
    win.AppShell.render();
    win.AppShell.setTerminalHeader('local', workspace, { sessionId: '$0', windowId: '@0', paneId: '%81' });

    const topbar = win.document.getElementById('ms-topbar');
    const pageTitle = win.document.getElementById('ms-page-title');
    expect(topbar.classList.contains('has-pane-crumb')).toBe(true);
    const paneBtn = pageTitle.querySelector('.crumb-pane.crumb-trigger[data-action="pane-switcher"]');
    expect(paneBtn).not.toBeNull();
    expect(pageTitle.textContent).toBe('主力窗格');

    win.AppShell.showPanePicker(paneBtn, 'local', '$0', '@0', '%81');
    const popover = win.document.getElementById('ms-server-popover');
    expect(popover.hidden).toBe(false);
    expect(popover.dataset.pickerKind).toBe('pane');
    expect(paneBtn.getAttribute('aria-expanded')).toBe('true');
    const opts = [...popover.querySelectorAll('.crumb-option')];
    expect(opts).toHaveLength(2);
    expect(opts[0].classList.contains('is-current')).toBe(true);
    expect(opts[0].dataset.action).toBe('open-workbench');
    expect(opts[0].dataset.pane).toBe('%81');
    expect(opts[0].textContent).toContain('#1 主力窗格');
    expect(opts[1].textContent).toContain('#2 zsh');
    expect(popover.querySelector('.crumb-popover-action[data-action="new-pane"]')?.dataset.window).toBe('@0');

    // Refreshing header keeps pane-switcher rebound & expanded
    win.AppShell.setTerminalHeader('local', workspace, { sessionId: '$0', windowId: '@0', paneId: '%81' });
    expect(win.document.querySelector('#ms-page-title [data-action="pane-switcher"]')?.getAttribute('aria-expanded')).toBe('true');

    // 54px rail radar populates current window and popover displays window + panes
    const radarDot = win.document.querySelector('#ms-rail-radar .radar-dot-btn');
    expect(radarDot).not.toBeNull();
    expect(radarDot.classList.contains('is-current')).toBe(true);
    expect(radarDot.dataset.locate).toBe('1');
    win.AppShell.showRailRadarPopover(radarDot, 'local', '$0', '@0');
    const radarPop = win.document.getElementById('ms-rail-radar-popover');
    expect(radarPop.hidden).toBe(false);
    expect(radarPop.textContent).toContain('Windows');
    expect(radarPop.textContent).toContain('主力窗格');
    win.AppShell.hideRailRadarPopover();
    expect(radarPop.hidden).toBe(true);
    win.close();
  });

  it('records __anymuxPendingWindowTransition for native window switches, shows distinct radar monograms, and avoids redundant agent/working labels', () => {
    const dom = new JSDOM(
      SHELL_DOM.replace(
        '<div id="ms-server-popover" hidden></div>',
        '<div id="ms-rail-radar"></div><div id="ms-server-popover" hidden></div><div id="ms-rail-radar-popover" hidden></div>',
      ),
      { url: 'http://localhost/', runScripts: 'outside-only' },
    );
    const win = dom.window;
    loadSlots(win);
    win.eval(ROUTER);
    win.eval(STORE);
    win.eval(SHELL);

    win.AgentIcons = {
      isAgentKind: (k) => ['antigravity', 'claude', 'codex'].includes(k),
      resolveKind: (info, cmd) => (info?.agentType || (cmd === 'agy' ? 'antigravity' : cmd || 'terminal')),
      inferKind: (cmd) => (cmd === 'agy' ? 'antigravity' : cmd),
      appIcon: (k) => '<svg data-app="' + k + '"></svg>',
      paneIcon: (cmd) => '<svg data-kind="' + cmd + '"></svg>',
      windowIcon: (cmd) => '<svg data-win="' + cmd + '"></svg>',
      statusIcon: (s) => '<i data-status="' + s + '"></i>',
      formatRelativeTime: () => '刚刚',
    };
    const paneStatus = (_sid, pid) => (pid === '%1'
      ? { status: 'working', lastMessage: 'Working on task', updatedAt: Date.now() }
      : pid === '%2' ? { status: 'done', unread: true, updatedAt: Date.now() } : null);
    win.AgentStatus = {
      getPane: paneStatus,
      getWindowAgentPanes: (sid, w) => (w?.panes || [])
        .map((p) => ({ pane: p, info: paneStatus(sid, p.id) }))
        .filter((x) => x.info),
      subscribe: () => () => {},
    };

    seedLocalTmux(win.Store, {
      sessions: [
        {
          id: '$0',
          name: 'DataAnt',
          active: true,
          windows: [
            { id: '@0', index: 0, name: 'Windows', active: true, panes: [{ id: '%1', command: 'agy', active: true }] },
            { id: '@1', index: 1, name: 'tmux panel', active: false, panes: [{ id: '%2', command: 'agy', active: true }] },
          ],
        },
      ],
    });
    const workspace = win.Store.getState().entities.workspaceByServerId.local;
    win.Store.setRoute({ name: 'terminal', params: { serverId: 'local', sessionId: '$0', windowId: '@0' } });
    win.AppShell.render();

    // Collapsed radar displays recognizable window monograms instead of duplicated agent logos
    const badges = [...win.document.querySelectorAll('#ms-rail-radar .radar-window-badge')].map((b) => b.textContent);
    expect(badges).toEqual(['Wi', 'tm']);

    // Agent window row omits redundant 'agy' command label
    const firstWinCmd = win.document.querySelector('#ms-server-context .tree-window-item .cmd');
    expect(firstWinCmd).toBeNull();

    // Cross-window strip omits redundant '处理中' label for working panes
    win.Store.setRoute({ name: 'terminal', params: { serverId: 'local', sessionId: '$0', windowId: '@1' } });
    win.AppShell.render();
    const liveCue = win.document.querySelector('#ms-server-context .sb-live-item.is-working .sb-live-cue');
    expect(liveCue).toBeNull();

    // _animateTerminalWindowChange records pending native slide even when native terminal is active
    win.__anymuxNativeTerminal = true;
    const msView = win.document.getElementById('ms-view');
    const viewAnimSpy = vi.fn(() => ({ cancel: vi.fn() }));
    msView.animate = viewAnimSpy;

    win.AppShell.setTerminalHeader('local', workspace, { sessionId: '$0', windowId: '@0' });
    win.AppShell.setTerminalHeader('local', workspace, { sessionId: '$0', windowId: '@1' });
    expect(win.__anymuxPendingWindowTransition).toMatchObject({ windowId: '@1', dir: 1 });
    expect(viewAnimSpy).not.toHaveBeenCalled();

    // Switching upward sets dir: -1, and Web mode animates #ms-view directly
    win.__anymuxNativeTerminal = false;
    win.AppShell.setTerminalHeader('local', workspace, { sessionId: '$0', windowId: '@0' });
    expect(win.__anymuxPendingWindowTransition).toMatchObject({ windowId: '@0', dir: -1 });
    expect(viewAnimSpy).toHaveBeenCalledTimes(1);
    win.close();
  });

  it('resolves window landing panes by preferred > recent > running/attention > active > panes[0] and keeps radar buttons free of data-pane', () => {
    const dom = new JSDOM(
      SHELL_DOM.replace(
        '<div id="ms-server-popover" hidden></div>',
        '<div id="ms-rail-radar"></div><div id="ms-server-popover" hidden></div><div id="ms-rail-radar-popover" hidden></div>',
      ),
      { url: 'http://localhost/', runScripts: 'outside-only' },
    );
    const win = dom.window;
    loadSlots(win);
    win.eval(ROUTER);
    win.eval(STORE);
    win.eval(SHELL);

    const statusByPane = {
      '%5': { status: 'idle', updatedAt: 100 },
      '%84': { status: 'working', updatedAt: 200 },
      '%172': { status: 'done', unread: false, updatedAt: 300 },
      '%199': { status: 'permission', updatedAt: 400 },
    };
    win.AgentStatus = {
      getPane: (_sid, pid) => statusByPane[pid] || null,
      getWindowAgentPanes: (_sid, w) => (w?.panes || [])
        .map((p) => ({ pane: p, info: statusByPane[p.id] }))
        .filter((x) => x.info),
      subscribe: () => () => {},
    };
    win.AgentIcons = {
      isAgentKind: () => true,
      resolveKind: () => 'antigravity',
      appIcon: (k) => '<svg data-app="' + k + '"></svg>',
      statusIcon: (s) => '<i data-status="' + s + '"></i>',
      formatRelativeTime: () => 'now',
    };

    const targetWin = {
      id: '@4',
      index: 1,
      name: 'tmux panel',
      active: true,
      panes: [
        { id: '%5', index: 0, command: 'agy', active: false, label: '浏览器插件' },
        { id: '%84', index: 1, command: 'agy', active: false, label: '工作视图优化' },
        { id: '%172', index: 2, command: 'agy', active: true, label: 'markdown' },
      ],
    };
    seedLocalTmux(win.Store, {
      sessions: [{ id: '$1', name: '工作环境管理', active: true, windows: [targetWin] }],
    });

    // Priority 1: explicit preferredPaneId
    expect(win.AppShell.resolveWindowPane('local', targetWin, { preferredPaneId: '%5' })?.id).toBe('%5');

    // Priority 3 (no recent recorded yet): working pane %84 beats inactive %5 and read-done %172
    expect(win.AppShell.resolveWindowPane('local', targetWin)?.id).toBe('%84');

    // Needs_you/permission beats working
    const urgentWin = {
      ...targetWin,
      panes: [...targetWin.panes, { id: '%199', index: 3, command: 'agy', active: false }],
    };
    expect(win.AppShell.resolveWindowPane('local', urgentWin)?.id).toBe('%199');

    // When no pane is running/attention, falls back to tmux active pane (%172) before panes[0] (%5)
    statusByPane['%84'] = { status: 'idle', updatedAt: 200 };
    expect(win.AppShell.resolveWindowPane('local', targetWin)?.id).toBe('%172');

    // Priority 2: remembered leaving pane beats running/active
    win.AppShell.noteRecent({ serverId: 'local', sessionId: '$1', windowId: '@4', paneId: '%172', at: 500 });
    statusByPane['%84'] = { status: 'working', updatedAt: 600 };
    expect(win.AppShell.resolveWindowPane('local', targetWin)?.id).toBe('%172');

    // Fallback data-route in _renderWindowRow encodes the resolved pane (%172), not panes[0] (%5)
    win.Store.setSessionExpanded('local', '$1', true);
    win.Store.setRoute({ name: 'terminal', params: { serverId: 'local' } });
    win.AppShell.render();
    const rowBtn = win.document.querySelector('.tree-window-row[data-window="@4"] .tree-item');
    expect(win.Router.parse(rowBtn.dataset.route).params.paneId).toBe('%172');

    // Collapsed radar in workbench mode omits data-pane (and has no duplicate attributes)
    win.PanelSlots.terminalViews.register({
      id: 'workbench',
      mount: vi.fn(),
      unmount: vi.fn(),
      windowAction: () => 'open-workbench',
    });
    win.AppShell.render();
    const radarDot = win.document.querySelector('#ms-rail-radar .radar-dot-btn[data-window="@4"]');
    expect(radarDot).not.toBeNull();
    expect(radarDot.hasAttribute('data-pane')).toBe(false);
    win.close();
  });

  it('binds single-pane window title to window-switcher, unifies server picker & radar popover, caches recents, and preserves mobile sheet scroll', () => {
    const dom = new JSDOM(
      SHELL_DOM.replace(
        '<div id="ms-server-popover" hidden></div>',
        '<div id="ms-rail-radar"></div><div id="ms-server-popover" hidden></div><div id="ms-rail-radar-popover" hidden></div>',
      ),
      { url: 'http://localhost/', runScripts: 'outside-only' },
    );
    const win = dom.window;
    loadSlots(win);
    win.eval(ROUTER);
    win.eval(STORE);
    win.eval(SHELL);
    win.eval(SERVERS);

    seedLocalTmux(win.Store, {
      sessions: [{
        id: '$0',
        name: 'Work',
        active: true,
        windows: [
          { id: '@1', index: 0, name: 'zsh', active: true, panes: [{ id: '%1', index: 0, command: 'zsh', title: 'zsh', active: true }] },
          {
            id: '@2',
            index: 1,
            name: 'many',
            active: false,
            panes: [
              { id: '%10', index: 0, label: 'Alpha', active: true },
              { id: '%11', index: 1, command: 'node' },
              { id: '%12', index: 2 },
              { id: '%13', index: 3, label: 'Delta' },
              { id: '%14', index: 4, label: 'Echo' },
              { id: '%15', index: 5, label: 'Foxtrot' },
            ],
          },
        ],
      }],
    });
    const workspace = win.Store.getState().entities.workspaceByServerId.local;
    win.Store.setRoute({ name: 'terminal', params: { serverId: 'local', sessionId: '$0', windowId: '@1', paneId: '%1' } });
    win.AppShell.render();
    win.AppShell.setTerminalHeader('local', workspace, { sessionId: '$0', windowId: '@1', paneId: '%1' });

    // Single-pane matching window name uses window-switcher instead of 1-item pane-switcher
    const titleBtn = win.document.querySelector('#ms-page-title button');
    expect(titleBtn.dataset.action).toBe('window-switcher');
    expect(titleBtn.getAttribute('aria-label')).toBe('切换窗口，当前 zsh');
    expect(titleBtn.hasAttribute('data-pane')).toBe(false);

    // .tree-view-toggle uses type="button", accessible worktree-grouping label, and SVG icon
    const wtBtn = win.document.querySelector('.tree-view-toggle');
    expect(wtBtn.getAttribute('type')).toBe('button');
    expect(wtBtn.getAttribute('aria-label')).toBe('按工作区/Worktree 分组');
    expect(wtBtn.title).toBe('按工作区/Worktree 分组');
    expect(wtBtn.querySelector('svg.tree-act-svg')).not.toBeNull();
    expect(wtBtn.textContent).not.toContain('⎇');

    // Unified showServerPicker uses .is-crumb-menu / .crumb-option / .crumb-popover-footer and focuses current option
    const anchor = win.document.querySelector('.sidebar-toggle');
    win.AppShell.showServerPicker(anchor);
    const popover = win.document.getElementById('ms-server-popover');
    expect(popover.classList.contains('is-crumb-menu')).toBe(true);
    const serverOpt = popover.querySelector('.crumb-option.server-option');
    expect(serverOpt).not.toBeNull();
    expect(serverOpt.getAttribute('type')).toBe('button');
    expect(win.document.activeElement).toBe(serverOpt);
    expect(popover.querySelector('.crumb-popover-footer .crumb-popover-action[data-route="#/servers"]')).not.toBeNull();
    expect(popover.querySelector('[style*="padding:7px"]')).toBeNull();
    win.AppShell.hideServerPicker();

    // Radar dot omits duplicate title, includes aria-describedby, and radar popover renders clickable buttons + overflow count
    const radarDot = win.document.querySelector('#ms-rail-radar .radar-dot-btn');
    expect(radarDot.hasAttribute('title')).toBe(false);
    expect(radarDot.getAttribute('aria-describedby')).toBe('ms-rail-radar-popover');
    win.AppShell.showRailRadarPopover(radarDot, 'local', '$0', '@2');
    const radarPop = win.document.getElementById('ms-rail-radar-popover');
    const radarRows = [...radarPop.querySelectorAll('button.rail-radar-row')];
    expect(radarRows).toHaveLength(4);
    expect(radarRows[0].dataset.route).toContain('%2510');
    expect(radarRows[2].textContent.trim()).toBe('窗格 3');
    expect(radarPop.querySelector('.rail-radar-more')?.textContent).toBe('+2 个窗格');

    // Active settings nav item has aria-current="page" and type="button"
    win.Store.setRoute({ name: 'settings', params: {} });
    win.AppShell.render();
    const activeSetting = win.document.querySelector('.settings-nav-item.selected');
    expect(activeSetting.getAttribute('aria-current')).toBe('page');
    expect(activeSetting.getAttribute('type')).toBe('button');

    // _recentAll caches localStorage reads in memory and invalidates on storage event
    const getSpy = vi.spyOn(win.Storage.prototype, 'getItem');
    win.AppShell._recentCache = null;
    win.AppShell.recentPaneFor('local', '@1');
    win.AppShell.recentPaneFor('local', '@2');
    win.AppShell.recentTargets();
    expect(getSpy).toHaveBeenCalledTimes(1);
    win.dispatchEvent(new win.Event('storage'));
    win.AppShell.recentTargets();
    expect(getSpy).toHaveBeenCalledTimes(2);
    getSpy.mockRestore();

    // Mobile workspace sheet omits filler subtitle, diffs tree HTML, and preserves scrollTop
    Object.defineProperty(win, 'innerWidth', { value: 375, configurable: true });
    win.Store.setRoute({ name: 'terminal', params: { serverId: 'local', sessionId: '$0', windowId: '@1', paneId: '%1' } });
    win.AppShell.openMobileWorkspaceSheet();
    const sheet = win.document.getElementById('ms-mobile-workspace-sheet');
    expect(sheet.textContent).not.toContain('选择窗口，继续工作');
    const mTree = win.document.getElementById('ms-mobile-workspace-tree');
    const firstRow = mTree.querySelector('.tree-window-row');
    mTree.scrollTop = 120;
    win.AppShell.render();
    expect(mTree.querySelector('.tree-window-row')).toBe(firstRow);
    expect(mTree.scrollTop).toBe(120);

    // Empty sidebar tree offers direct + 新建会话 CTA
    seedLocalTmux(win.Store, { sessions: [] });
    win.AppShell.render();
    expect(win.document.querySelector('#ms-server-context .workspace-missing [data-action="new-session"]')).not.toBeNull();
    win.close();
  });

  it('syncs platform-aware shortcut hints, avoids pane picker numbering dissonance, traps drag exclusions, persists collapsible worktree groups, and expands matching sessions during mobile search', () => {
    const html = SHELL_DOM
      .replace('</body>', '<button class="nav-rail-search" title="⌘K"><kbd>⌘K</kbd></button></body>');
    const dom = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only' });
    const win = dom.window;
    Object.defineProperty(win.navigator, 'platform', { value: 'Linux x86_64', configurable: true });
    Object.defineProperty(win.navigator, 'userAgent', { value: 'Mozilla/5.0 (X11; Linux x86_64)', configurable: true });
    loadSlots(win);
    win.eval(ROUTER);
    win.eval(STORE);
    win.eval(SHELL);
    win.eval(SERVERS);

    // 1. Platform-aware shortcut hint updates ⌘K -> Ctrl+K on Linux/Windows
    win.AppShell.applyUiPrefs();
    expect(win.document.querySelector('.nav-rail-search kbd').textContent).toBe('Ctrl+K');
    expect(win.document.querySelector('.nav-rail-search').title).toContain('Ctrl+K');

    // 2. showPanePicker avoids "#3 窗格 2" dissonance for unnamed 0-indexed panes
    seedLocalTmux(win.Store, {
      sessions: [{
        id: '$0',
        name: 'Alpha',
        active: true,
        windows: [
          {
            id: '@1',
            index: 0,
            name: 'dev',
            cwd: '/repos/app',
            active: true,
            panes: [
              { id: '%1', index: 0, label: '主力', active: true },
              { id: '%2', index: 1, command: 'zsh' },
              { id: '%3', index: 2 },
            ],
          },
        ],
      }, {
        id: '$1',
        name: 'CollapsedSession',
        active: false,
        windows: [
          { id: '@9', index: 0, name: 'deploy-prod', cwd: '/repos/ops', active: false, panes: [{ id: '%9', index: 0, command: 'ssh' }] },
        ],
      }],
    });
    win.Store.setRoute({ name: 'terminal', params: { serverId: 'local', sessionId: '$0', windowId: '@1', paneId: '%1' } });
    win.AppShell.render();
    const anchor = win.document.querySelector('.sidebar-toggle');
    win.AppShell.showPanePicker(anchor, 'local', '$0', '@1', '%1');
    const paneOptions = [...win.document.querySelectorAll('#ms-server-popover .crumb-option')].map((el) => el.textContent.trim());
    expect(paneOptions[0]).toContain('#1');
    expect(paneOptions[0]).toContain('主力');
    expect(paneOptions[2]).toContain('#3');
    expect(paneOptions[2]).not.toContain('窗格 2');
    win.AppShell.hideServerPicker();

    // 3. Worktree grouping persists and group headers collapse/expand
    win.AppShell.setSidebarCollapsed(false);
    win.AppShell.setWorktreeGrouping(true);
    expect(win.localStorage.getItem('anymux_worktree_grouping_v1')).toBe('1');
    const wtToggle = win.document.querySelector('[data-worktree-toggle]');
    expect(wtToggle).not.toBeNull();
    expect(wtToggle.getAttribute('aria-expanded')).toBe('true');
    const groupKey = wtToggle.dataset.worktreeToggle;
    win.AppShell.toggleWorktreeGroup(groupKey);
    expect(win.document.querySelector(`[data-worktree-toggle="${groupKey}"]`).getAttribute('aria-expanded')).toBe('false');
    expect(JSON.parse(win.localStorage.getItem('anymux_worktree_collapsed_v1'))[groupKey]).toBe(true);
    win.AppShell.setWorktreeGrouping(false);

    // 4. Mobile workspace sheet uses unified CommandPalette trigger without duplicate inline filter input
    Object.defineProperty(win, 'innerWidth', { value: 375, configurable: true });
    win.AppShell.openMobileWorkspaceSheet();
    const collapsedToggle = win.document.querySelector('#ms-mobile-workspace-tree [data-session-toggle="$1"]');
    const collapsedGroup = collapsedToggle.closest('.tree-session-group');
    expect(collapsedToggle.getAttribute('aria-expanded')).toBe('false');
    expect(collapsedGroup.querySelector('.tree-window-list')).toBeNull();
    expect(win.document.getElementById('ms-mobile-workspace-filter')).toBeNull();
    expect(win.document.querySelector('#ms-mobile-workspace-sheet [data-action="mobile-search"]')).not.toBeNull();
    win.AppShell.closeMobileWorkspaceSheet();
    win.close();
  });

  it('drops native titlebar drag region while .am-roster-popover or .blk-picker-overlay is open', async () => {
    const dom = new JSDOM('<header class="workspace-chrome"><div id="ms-topbar"></div></header>', {
      url: 'http://localhost/', runScripts: 'outside-only',
    });
    const win = dom.window;
    win.document.querySelector('header').getBoundingClientRect = () => ({ height: 44, top: 0 });
    const messages = [];
    win.webkit = { messageHandlers: { anymuxAction: { postMessage: (msg) => messages.push(msg) } } };
    win.requestAnimationFrame = (cb) => { cb(); return 1; };
    win.eval(SHELL);

    const roster = win.document.createElement('div');
    roster.className = 'am-roster-popover';
    win.document.body.appendChild(roster);
    await Promise.resolve();
    expect(messages.at(-1)).toMatchObject({ height: 0 });
    roster.remove();
    await Promise.resolve();
    expect(messages.at(-1)).toMatchObject({ height: 44 });

    const pickerOverlay = win.document.createElement('div');
    pickerOverlay.className = 'blk-picker-overlay';
    win.document.body.appendChild(pickerOverlay);
    await Promise.resolve();
    expect(messages.at(-1)).toMatchObject({ height: 0 });
    pickerOverlay.remove();
    await Promise.resolve();
    expect(messages.at(-1)).toMatchObject({ height: 44 });

    // Round 4/5: .blk-dialog-overlay, .fp-svg-dialog, .fp-colfilter-pop, .fp-menu, .pane-git-popover, .perf-popover & #ms-sidebar-context-menu drop drag height to 0
    for (const cls of ['blk-dialog-overlay', 'fp-svg-dialog', 'fp-colfilter-pop', 'fp-menu', 'pane-git-popover', 'perf-popover']) {
      const el = win.document.createElement('div');
      el.className = cls;
      win.document.body.appendChild(el);
      await Promise.resolve();
      expect(messages.at(-1), cls).toMatchObject({ height: 0 });
      el.remove();
      await Promise.resolve();
      expect(messages.at(-1), cls).toMatchObject({ height: 44 });
    }
    const ctxMenu = win.document.createElement('div');
    ctxMenu.id = 'ms-sidebar-context-menu';
    ctxMenu.hidden = true;
    win.document.body.appendChild(ctxMenu);
    await Promise.resolve();
    expect(messages.at(-1)).toMatchObject({ height: 44 });
    ctxMenu.hidden = false;
    await Promise.resolve();
    expect(messages.at(-1)).toMatchObject({ height: 0 });
    ctxMenu.hidden = true;
    await Promise.resolve();
    expect(messages.at(-1)).toMatchObject({ height: 44 });
    ctxMenu.remove();

    dom.window.close();
  });

  it('skips sidebar tree rebuild while collapsed, skips _renderMobile on desktop, and avoids subtree:true on document.body', async () => {
    const ctx = loadShell();
    const { win, Shell, Store, document: doc } = ctx;
    Object.defineProperty(win, 'innerWidth', { value: 1280, configurable: true });
    seedLocalTmux(Store);
    const syncAttention = vi.fn();
    win.NotificationPanel = { syncAttention };

    // Collapsing sidebar skips rebuilding tree while collapsed
    Shell.setSidebarCollapsed(true);
    const ctxEl = doc.getElementById('ms-server-context');
    ctxEl.innerHTML = '<div id="stale-marker"></div>';
    Shell.render();
    expect(doc.getElementById('stale-marker')).not.toBeNull();

    // Expanding sidebar immediately rebuilds tree and syncs attention
    Shell.setSidebarCollapsed(false);
    expect(doc.getElementById('stale-marker')).toBeNull();
    expect(ctxEl.querySelectorAll('.tree-window-row').length).toBeGreaterThan(0);
    expect(syncAttention).toHaveBeenCalled();

    // Desktop viewport skips _renderMobile when sheet is closed
    const mobileTitle = doc.getElementById('ms-mobile-title');
    mobileTitle.textContent = 'untouched-desktop';
    Shell.render();
    expect(mobileTitle.textContent).toBe('untouched-desktop');
    win.close();

    // Titlebar MutationObserver never observes document.body with subtree: true
    const observeCalls = [];
    const dom2 = new JSDOM('<header class="workspace-chrome"><div id="ms-topbar"></div></header><div id="ms-view"></div>', {
      url: 'http://localhost/', runScripts: 'outside-only',
    });
    const w2 = dom2.window;
    w2.document.querySelector('header').getBoundingClientRect = () => ({ height: 44, top: 0 });
    const OrigMO = w2.MutationObserver;
    w2.MutationObserver = function TrackedMO(cb) {
      const inner = new OrigMO(cb);
      return {
        observe(target, opts) {
          observeCalls.push({ target, opts });
          return inner.observe(target, opts);
        },
        disconnect() { return inner.disconnect(); },
        takeRecords() { return inner.takeRecords(); },
      };
    };
    const msgs = [];
    w2.webkit = { messageHandlers: { anymuxAction: { postMessage: (m) => msgs.push(m) } } };
    w2.requestAnimationFrame = (cb) => { cb(); return 1; };
    w2.eval(SHELL);

    expect(observeCalls.some((c) => c.target === w2.document.body && c.opts?.subtree === true)).toBe(false);
    const countBefore = msgs.length;
    // Terminal output mutations inside #ms-view must NOT trigger syncTitlebar
    w2.document.getElementById('ms-view').appendChild(w2.document.createElement('span'));
    await Promise.resolve();
    expect(msgs.length).toBe(countBefore);
    dom2.window.close();
  });

  it('animates mobile workspace sheet appear/disappear without leaving stale IDs and animates desktop sidebar toggle in terminal mode', () => {
    const mobileCss = readFileSync('plugins/ui/client/css/mobile.css', 'utf8');
    const workspaceCss = readFileSync('plugins/ui/client/css/workspace.css', 'utf8');
    expect(mobileCss).toContain('@keyframes ms-mobile-sheet-in');
    expect(mobileCss).toContain('@keyframes ms-mobile-sheet-top-in');
    expect(mobileCss).toContain('@keyframes ms-mobile-overlay-in');
    expect(mobileCss).toContain('.ms-mobile-workspace-overlay.is-closing');
    expect(mobileCss).toContain('.ms-mobile-workspace-sheet.is-closing');
    expect(workspaceCss).toContain('@keyframes ms-sidebar-expand');
    expect(workspaceCss).toContain('@keyframes ms-sidebar-rail-in');
    expect(workspaceCss).toContain('.ms-app.mode-terminal .ms-sidebar.is-sb-expanding');
    expect(workspaceCss).toContain('.ms-app.mode-terminal .ms-sidebar.is-sb-collapsing');

    vi.useFakeTimers();
    try {
      const ctx = loadShell();
      const { win, Shell, Store, document: doc } = ctx;
      Object.defineProperty(win, 'innerWidth', { value: 375, writable: true, configurable: true });
      let reducedMotion = false;
      win.matchMedia = (q) => ({ matches: q.includes('prefers-reduced-motion') ? reducedMotion : false });
      const anims = [];
      win.HTMLElement.prototype.animate = function (keyframes, options) {
        const anim = { el: this, keyframes, options, onfinish: null, oncancel: null, cancel: vi.fn() };
        anims.push(anim);
        return anim;
      };

      seedLocalTmux(Store);
      Shell.render();

      const trigger = doc.querySelector('.mobile-workspace-trigger');
      trigger.focus();
      Shell.openMobileWorkspaceSheet();
      expect(doc.getElementById('ms-mobile-workspace-sheet')).not.toBeNull();
      expect(doc.getElementById('ms-mobile-workspace-sheet').classList.contains('ms-mobile-sheet-top')).toBe(true);

      Shell.closeMobileWorkspaceSheet();
      // Synchronously detaches IDs, restores focus/inert while animating top-anchored sheet upward
      expect(doc.getElementById('ms-mobile-workspace-sheet')).toBeNull();
      expect(doc.getElementById('ms-mobile-workspace-overlay')).toBeNull();
      expect(doc.querySelector('.ms-app').inert).toBe(false);
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(doc.activeElement).toBe(trigger);

      const closingSheet = doc.querySelector('.ms-mobile-workspace-sheet.is-closing');
      const closingOverlay = doc.querySelector('.ms-mobile-workspace-overlay.is-closing');
      expect(closingSheet).not.toBeNull();
      expect(closingOverlay).not.toBeNull();
      expect(closingSheet.querySelector('#ms-mobile-workspace-tree')).toBeNull();
      expect(closingSheet.inert).toBe(true);
      expect(anims).toHaveLength(2);
      expect(anims[0].keyframes[1]).toEqual({ transform: 'translate3d(0, -100%, 0)', opacity: 1 });

      anims[0].onfinish();
      expect(doc.querySelector('.ms-mobile-workspace-sheet.is-closing')).toBeNull();
      expect(doc.querySelector('.ms-mobile-workspace-overlay.is-closing')).toBeNull();

      // Standalone bottom-anchored Tools Sheet still retracts downward (translate3d(0, 100%, 0))
      Shell.openMobileToolsSheet();
      Shell.closeMobileToolsSheet();
      expect(anims.at(-2).keyframes[1]).toEqual({ transform: 'translate3d(0, 100%, 0)', opacity: 1 });
      anims.at(-2).onfinish();

      // Rapid reopen cancels in-flight close animation immediately
      Shell.openMobileWorkspaceSheet();
      Shell.closeMobileWorkspaceSheet();
      expect(doc.querySelectorAll('.ms-mobile-workspace-sheet.is-closing')).toHaveLength(1);
      const cancelSpy = anims.at(-2).cancel;
      Shell.openMobileWorkspaceSheet();
      expect(cancelSpy).toHaveBeenCalledTimes(1);
      expect(doc.querySelector('.ms-mobile-workspace-sheet.is-closing')).toBeNull();
      expect(doc.getElementById('ms-mobile-workspace-sheet')).not.toBeNull();

      // { instant: true } and prefers-reduced-motion bypass exit WAAPI animations
      const countBeforeInstant = anims.length;
      Shell.closeMobileWorkspaceSheet({ instant: true });
      expect(anims).toHaveLength(countBeforeInstant);
      expect(doc.querySelector('.ms-mobile-workspace-sheet.is-closing')).toBeNull();

      reducedMotion = true;
      Shell.openMobileWorkspaceSheet();
      Shell.closeMobileWorkspaceSheet();
      expect(anims).toHaveLength(countBeforeInstant);
      expect(doc.querySelector('.ms-mobile-workspace-sheet.is-closing')).toBeNull();

      // Desktop left sidebar collapse/expand applies & clears motion classes in mode-terminal
      win.innerWidth = 1280;
      const sidebar = doc.querySelector('.ms-sidebar');
      Shell.render();
      Shell.setSidebarCollapsed(true);
      expect(sidebar.classList.contains('is-sb-collapsing')).toBe(true);
      expect(sidebar.classList.contains('is-sb-expanding')).toBe(false);
      Shell.setSidebarCollapsed(false);
      expect(sidebar.classList.contains('is-sb-expanding')).toBe(true);
      expect(sidebar.classList.contains('is-sb-collapsing')).toBe(false);
      vi.advanceTimersByTime(250);
      expect(sidebar.classList.contains('is-sb-expanding')).toBe(false);

      win.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('memoizes mobile host/workspace sheets, enforces 44px manage action, and defers workspace tree rerenders during ContextMenu (A-SHELL-12/16)', () => {
    const ctx = loadShell();
    const { win, Shell, Store, document: doc } = ctx;
    try {
      Object.defineProperty(win, 'innerWidth', { value: 390, writable: true, configurable: true });
      win.MobileUI = { isMobile: () => true };
      seedLocalTmux(Store);
      Store.setRoute({ name: 'server', params: { serverId: 'local', section: 'overview' } });
      Shell.render();

      // Host sheet memoization & scroll preservation
      Shell.openMobileHostSheet({ mode: 'status' });
      const hostBody = doc.getElementById('ms-mobile-host-sheet-body');
      const hostCardBefore = hostBody.querySelector('[data-action="mobile-status-select-host"]');
      hostBody.scrollTop = 72;
      Shell._syncMobileHostSheet();
      expect(hostBody.querySelector('[data-action="mobile-status-select-host"]')).toBe(hostCardBefore);
      expect(hostBody.scrollTop).toBe(72);
      Shell.closeMobileHostSheet();

      // Workspace sheet host strip memoization + 44px manage button + ContextMenu deferral
      let menuOpen = false;
      win.ContextMenu = { isOpen: () => menuOpen, close: vi.fn() };
      Shell.openMobileWorkspaceSheet();
      const wsHosts = doc.getElementById('ms-mobile-workspace-hosts');
      wsHosts.scrollLeft = 40;
      const hostPillBefore = wsHosts.firstElementChild;
      Shell._syncMobileWorkspaceHostView();
      expect(wsHosts.firstElementChild).toBe(hostPillBefore);
      expect(wsHosts.scrollLeft).toBe(40);

      // Defer workspace tree rerender while ContextMenu is open on a tree row
      const tree = doc.getElementById('ms-mobile-workspace-tree');
      const firstRowBefore = tree.querySelector('.tree-item');
      win.MsApp = { _sidebarContextOrigin: firstRowBefore };
      menuOpen = true;
      Store.setWorkspace('local', {
        serverId: 'local',
        provider: 'tmux',
        sessions: [{
          id: '$0',
          name: 'Renamed Session',
          active: true,
          windows: [{ id: '@0', index: 0, name: 'new-win', active: true, panes: [{ id: '%0', active: true, command: 'zsh', cwd: '/tmp' }] }],
        }],
      });
      Shell._renderMobileWorkspaceTree();
      expect(tree.querySelector('.tree-item')).toBe(firstRowBefore);

      // Clearing menuOpen allows tree rerender to apply the updated workspace
      menuOpen = false;
      Shell._renderMobileWorkspaceTree();
      expect(tree.textContent).toContain('Renamed Session');
      expect(readFileSync('plugins/ui/client/js/app-shell.js', 'utf8')).toContain('min-height:44px');
    } finally {
      win.close();
    }
  });

  it('B-SHELL-1 Option 2: attaches vertical drag-down-to-dismiss ONLY on workspace sheet header/grabber', () => {
    const mobileCss = readFileSync('plugins/ui/client/css/mobile.css', 'utf8');
    expect(mobileCss).toContain('#ms-mobile-workspace-sheet .ms-mobile-workspace-head');
    expect(mobileCss).toContain('#ms-mobile-workspace-sheet .ms-mobile-sheet-head');
    expect(mobileCss).toMatch(/#ms-mobile-workspace-sheet \.ms-mobile-workspace-head[\s\S]*touch-action:\s*none/);

    vi.useFakeTimers();
    try {
      const ctx = loadShell();
      const { win, Shell, Store, document: doc } = ctx;
      Object.defineProperty(win, 'innerWidth', { value: 375, writable: true, configurable: true });
      win.MobileUI = { isMobile: () => true };
      seedLocalTmux(Store);
      Shell.render();

      const touchEv = (type, clientX, clientY) => {
        const ev = new win.Event(type, { bubbles: true, cancelable: true });
        const pt = { clientX, clientY };
        ev.touches = type === 'touchend' || type === 'touchcancel' ? [] : [pt];
        ev.changedTouches = [pt];
        return ev;
      };

      Shell.openMobileWorkspaceSheet();
      const sheet = doc.getElementById('ms-mobile-workspace-sheet');
      const head = sheet.querySelector('.ms-mobile-sheet-head');
      const tree = doc.getElementById('ms-mobile-workspace-tree');
      expect(head).not.toBeNull();
      expect(head.classList.contains('ms-mobile-workspace-head')).toBe(true);

      // 1. Touch dragging inside inner tree body does NOT translate or dismiss the sheet
      tree.dispatchEvent(touchEv('touchstart', 100, 180));
      tree.dispatchEvent(touchEv('touchmove', 100, 320));
      expect(sheet.style.transform).toBe('');
      tree.dispatchEvent(touchEv('touchend', 100, 320));
      expect(doc.getElementById('ms-mobile-workspace-sheet')).toBe(sheet);

      // 2. Small downward drag (dy <= 72, slow) on header translates and springs back cleanly
      head.dispatchEvent(touchEv('touchstart', 100, 20));
      vi.advanceTimersByTime(150);
      head.dispatchEvent(touchEv('touchmove', 100, 60));
      expect(sheet.style.transform).toBe('translateY(40px)');
      head.dispatchEvent(touchEv('touchend', 100, 60));
      expect(sheet.style.transform).toBe('');
      expect(doc.getElementById('ms-mobile-workspace-sheet')).toBe(sheet);

      // 3. Horizontal swipe on header cancels drag without closing
      head.dispatchEvent(touchEv('touchstart', 100, 20));
      head.dispatchEvent(touchEv('touchmove', 140, 22));
      expect(sheet.style.transform).toBe('');
      head.dispatchEvent(touchEv('touchend', 140, 22));
      expect(doc.getElementById('ms-mobile-workspace-sheet')).toBe(sheet);

      // 4. Downward drag dy > 72 dismisses sheet via normal closeMobileWorkspaceSheet flow
      head.dispatchEvent(touchEv('touchstart', 100, 20));
      vi.advanceTimersByTime(180);
      head.dispatchEvent(touchEv('touchmove', 100, 110));
      expect(sheet.style.transform).toBe('translateY(90px)');
      head.dispatchEvent(touchEv('touchend', 100, 110));
      expect(doc.getElementById('ms-mobile-workspace-sheet')).toBeNull();

      // 5. Fast downward velocity flick (dy = 48 over 30ms -> > 0.55 px/ms) also dismisses
      let fakeNow = 10_000;
      const nowSpy = vi.spyOn(win.Date, 'now').mockImplementation(() => fakeNow);
      try {
        Shell.openMobileWorkspaceSheet();
        const sheet2 = doc.getElementById('ms-mobile-workspace-sheet');
        const head2 = sheet2.querySelector('.ms-mobile-sheet-head');
        head2.dispatchEvent(touchEv('touchstart', 100, 20));
        fakeNow += 30;
        head2.dispatchEvent(touchEv('touchmove', 100, 68));
        head2.dispatchEvent(touchEv('touchend', 100, 68));
        expect(doc.getElementById('ms-mobile-workspace-sheet')).toBeNull();
      } finally {
        nowSpy.mockRestore();
      }

      win.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('W3-CODEX-L8: defers pending mobile workspace tree rebuild across touchend until synthetic click completes', () => {
    vi.useFakeTimers();
    const ctx = loadShell();
    const { win, Shell, Store, document: doc } = ctx;
    try {
      seedLocalTmux(Store);
      Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
      Shell.render();
      Shell.openMobileWorkspaceSheet();

      const tree = doc.getElementById('ms-mobile-workspace-tree');
      expect(tree).not.toBeNull();
      const targetBtn = tree.querySelector('[data-sidebar-entity="window"][data-window="@2"] .tree-item')
        || tree.querySelector('[data-sidebar-entity="window"][data-window="@2"]');
      expect(targetBtn).not.toBeNull();

      const clickedIds = [];
      tree.addEventListener('click', (ev) => {
        const hit = ev.target.closest('[data-sidebar-entity="window"]');
        if (hit && targetBtn.isConnected) clickedIds.push(hit.dataset.window);
      });

      const mkTouch = (type, x, y) => {
        const ev = new win.Event(type, { bubbles: true, cancelable: true });
        ev.touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
        ev.changedTouches = [{ clientX: x, clientY: y }];
        return ev;
      };

      // Finger touches down on row
      targetBtn.dispatchEvent(mkTouch('touchstart', 50, 90));
      expect(tree._holdingSidebarTouch).toBe(true);

      // Passive workspace poll arrives while finger is down
      Store.setWorkspace('local', {
        serverId: 'local',
        provider: 'tmux',
        transport: 'local',
        persistence: 'tmux',
        pendingProvider: null,
        revision: 2,
        actions: TMUX_ACTIONS,
        sessions: [{
          id: '$0',
          name: 'DataAnt',
          active: true,
          windows: [
            { id: '@0', index: 1, name: '三绿', active: true, panes: [{ id: '%95', command: 'codex' }] },
            { id: '@2', index: 2, name: '风控点总结-已刷新', active: false, panes: [{ id: '%12', command: 'fish' }] },
          ],
        }],
      });
      Shell._renderMobileWorkspaceTree();
      expect(tree._pendingTreeSync).toBe(true);
      expect(targetBtn.isConnected).toBe(true);

      // Finger lifts: row MUST remain mounted while browser prepares synthetic click
      targetBtn.dispatchEvent(mkTouch('touchend', 50, 90));
      expect(tree._holdingSidebarTouch).toBe(false);
      expect(tree._awaitingTapClick).toBe(true);
      expect(targetBtn.isConnected).toBe(true);
      expect(tree.textContent).not.toContain('风控点总结-已刷新');

      // Synthetic click fires against still-connected tapped button
      targetBtn.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(clickedIds).toEqual(['@2']);

      // Deferred tree update flushes right after click event loop tick
      vi.advanceTimersByTime(0);
      expect(tree._awaitingTapClick).toBe(false);
      expect(tree._pendingTreeSync).toBe(false);
      expect(tree.textContent).toContain('风控点总结-已刷新');

      // 400ms safety fallback flushes even if no synthetic click ever arrives
      const refreshedBtn = tree.querySelector('[data-sidebar-entity="window"][data-window="@2"]');
      refreshedBtn.dispatchEvent(mkTouch('touchstart', 50, 90));
      Store.setWorkspace('local', {
        serverId: 'local',
        provider: 'tmux',
        transport: 'local',
        persistence: 'tmux',
        pendingProvider: null,
        revision: 3,
        actions: TMUX_ACTIONS,
        sessions: [{
          id: '$0',
          name: 'DataAnt',
          active: true,
          windows: [
            { id: '@0', index: 1, name: '三绿', active: true, panes: [{ id: '%95', command: 'codex' }] },
            { id: '@2', index: 2, name: '二次轮询更新', active: false, panes: [{ id: '%12', command: 'fish' }] },
          ],
        }],
      });
      Shell._renderMobileWorkspaceTree();
      refreshedBtn.dispatchEvent(mkTouch('touchend', 50, 90));
      expect(tree.textContent).not.toContain('二次轮询更新');
      vi.advanceTimersByTime(400);
      expect(tree.textContent).toContain('二次轮询更新');
    } finally {
      win.close();
      vi.useRealTimers();
    }
  });
});

describe('WP-1 Plan A shell, working set, matrix, 4-key nav dock, and responsive contracts', () => {
  it('protects current + all pinned + all needs_you windows from LRU eviction and fills remaining slots by lastUsed', () => {
    const ctx = loadShell();
    const windows = [];
    for (let i = 0; i < 8; i++) {
      windows.push({
        id: `@${i}`,
        index: i + 1,
        name: `win-${i}`,
        active: i === 0,
        panes: [{ id: `%${10 + i}`, command: 'zsh', cwd: `/repo/wt-${i % 2}` }],
      });
    }
    ctx.Store.setServers([{ id: 'local', name: '本机', kind: 'local' }]);
    ctx.Store.setWorkspace('local', {
      serverId: 'local',
      provider: 'tmux',
      instanceId: '100:1000',
      sessions: [{ id: '$0', name: 'Main', active: true, windows }],
    });
    // Pin @2, @5; mark @4, @6 as needs_you (permission); give @7 highest normal lastUsed
    ctx.Shell.setWindowMeta('local', '@2', { pinned: true, category: '前端', tags: ['ui'] });
    ctx.Shell.setWindowMeta('local', '@5', { pinned: true, category: '后端' });
    ctx.win.AgentStatus = {
      getWindowAgentPanes: (_sid, win) => {
        if (win.id === '@4' || win.id === '@6') {
          return [{ pane: win.panes[0], info: { status: 'permission', unread: true } }];
        }
        return [];
      },
      getAttentionPanes: () => [],
    };
    ctx.Shell.noteRecent({ serverId: 'local', sessionId: '$0', windowId: '@1', at: 100 });
    ctx.Shell.noteRecent({ serverId: 'local', sessionId: '$0', windowId: '@3', at: 200 });
    ctx.Shell.noteRecent({ serverId: 'local', sessionId: '$0', windowId: '@7', at: 900 });

    // Even when capacity is tight (3 slots), current (@0) + 2 pinned (@2,@5) + 2 needs_you (@4,@6) are NEVER evicted
    const tight = ctx.Shell.computeWorkingSet('local', 3, { windowId: '@0' });
    expect(tight.map((item) => item.win.id)).toEqual(expect.arrayContaining(['@0', '@2', '@5', '@4', '@6']));
    expect(tight).toHaveLength(5);

    // With higher capacity (6 slots), remaining slot goes to highest-lastUsed candidate (@7)
    const roomy = ctx.Shell.computeWorkingSet('local', 6, { windowId: '@0' });
    expect(roomy.map((item) => item.win.id)).toEqual(['@0', '@4', '@6', '@2', '@5', '@7']);

    // Topbar renders pills, matrix button with total count, overflow badge, and quick add button
    ctx.Store.setRoute({ name: 'terminal', params: { serverId: 'local', sessionId: '$0', windowId: '@0' } });
    ctx.Shell.renderTopWorkingSet('local', { sessionId: '$0', windowId: '@0' });
    const matrixBtn = ctx.document.getElementById('ms-matrix-btn');
    expect(matrixBtn).not.toBeNull();
    expect(matrixBtn.textContent).toContain('8');
    expect(ctx.document.querySelectorAll('#ms-top-working-set .top-win-tab.is-pinned')).toHaveLength(2);
    expect(ctx.document.querySelectorAll('#ms-top-working-set .top-win-tab.is-needs-you')).toHaveLength(2);
    expect(ctx.document.getElementById('ms-top-add-win')).not.toBeNull();
    ctx.win.close();
  });

  it('reads/writes windowMeta (category/tags/pinned), degrades gracefully without stage-views API, and migrates across tmux restarts via anchor', async () => {
    const ctx = loadShell();
    ctx.Store.setServers([{ id: 'local', name: '本机', kind: 'local' }]);
    ctx.Store.setWorkspace('local', {
      serverId: 'local',
      provider: 'tmux',
      instanceId: '10:1',
      sessions: [{ id: '$0', name: 'Work', windows: [{ id: '@1', index: 1, name: 'dev', panes: [{ id: '%1' }] }] }],
    });
    const putCalls = [];
    ctx.win.Api = {
      nodeUrl: (_sid, p) => p,
      get: vi.fn(async () => ({
        version: 1,
        windows: {
          '@1': { mode: 'cockpit', windowMeta: { category: '后端', tags: ['api'], pinned: false, updatedAt: 50 } },
        },
      })),
      put: vi.fn(async (url, body) => {
        putCalls.push({ url, body });
        throw Object.assign(new Error('Not Found'), { status: 404 });
      }),
    };

    await ctx.Shell.ensureWindowMetaLoaded('local');
    expect(ctx.Shell.getWindowMeta('local', '@1')).toMatchObject({ category: '后端', tags: ['api'], pinned: false });

    const saved = ctx.Shell.setWindowMeta('local', '@1', { category: '核心', tags: 'a, b, a', pinned: true });
    expect(saved).toMatchObject({ category: '核心', tags: ['a', 'b'], pinned: true });
    await new Promise((r) => setTimeout(r, 150));
    expect(putCalls).toHaveLength(1);
    expect(putCalls[0].url).toBe('/api/workbench/stage-views/%401');
    expect(putCalls[0].body.windowMeta).toMatchObject({ category: '核心', tags: ['a', 'b'], pinned: true });

    // Second write after 404 falls back silently to localStorage without throwing or spamming network
    ctx.Shell.setWindowMeta('local', '@1', { tags: ['c'] });
    await new Promise((r) => setTimeout(r, 150));
    expect(putCalls).toHaveLength(1);

    // Tmux restart assigns new window id @88 with same (sessionName, windowIndex, windowName)
    ctx.Store.setWorkspace('local', {
      serverId: 'local',
      provider: 'tmux',
      instanceId: '20:2',
      sessions: [{ id: '$9', name: 'Work', windows: [{ id: '@88', index: 1, name: 'dev', panes: [{ id: '%99' }] }] }],
    });
    expect(ctx.Shell.getWindowMeta('local', '@88')).toMatchObject({ category: '核心', tags: ['c'], pinned: true });
    ctx.win.close();
  });

  it('opens ⌘E space matrix, filters by category/tag/worktree dir/query, renders git/document reminders & inline editor, and closes on Escape', () => {
    const ctx = loadShell();
    ctx.Store.setServers([{ id: 'local', name: '本机', kind: 'local' }]);
    ctx.Store.setWorkspace('local', {
      serverId: 'local',
      provider: 'tmux',
      sessions: [{
        id: '$0',
        name: 'RepoSession',
        windows: [
          { id: '@1', index: 1, name: 'alpha', active: true, panes: [{ id: '%1', cwd: '/proj/wt-alpha', active: true }] },
          { id: '@2', index: 2, name: 'beta', active: false, panes: [{ id: '%2', cwd: '/proj/wt-beta', active: true }] },
        ],
      }],
    });
    ctx.Shell.setWindowMeta('local', '@1', { category: '后端', tags: ['go'] });
    ctx.win.NotificationPanel = {
      getAll: () => [
        { id: 'git:1', type: 'git', serverId: 'local', windowId: '@2', message: '3 files staged', read: false },
      ],
    };

    expect(ctx.Shell.openWindowMatrix()).toBe(true);
    const matrix = ctx.document.getElementById('ms-window-matrix');
    expect(matrix.hidden).toBe(false);
    expect(matrix.textContent).toContain('3 files staged');
    expect(matrix.textContent).toContain('1 未读');
    expect(matrix.textContent).toContain('wt-alpha');
    expect(matrix.textContent).toContain('wt-beta');

    // Filter by uncategorized vs category vs tag vs dir
    matrix.querySelector('[data-matrix-filter-cat="__uncat__"]').click();
    expect(matrix.querySelectorAll('.matrix-win-wrap')).toHaveLength(1);
    expect(matrix.textContent).toContain('beta');

    matrix.querySelector('[data-matrix-filter-cat="all"]').click();
    matrix.querySelector('[data-matrix-filter-tag="go"]').click();
    expect(matrix.querySelectorAll('.matrix-win-wrap')).toHaveLength(1);
    expect(matrix.textContent).toContain('alpha');
    matrix.querySelector('[data-matrix-filter-tag="go"]').click();

    matrix.querySelector('[data-matrix-filter-dir="wt-beta"]').click();
    expect(matrix.querySelectorAll('.matrix-win-wrap')).toHaveLength(1);
    expect(matrix.textContent).toContain('beta');
    matrix.querySelector('[data-matrix-filter-dir="wt-beta"]').click();

    // Inline edit category & tags
    matrix.querySelector('[data-matrix-edit="@2"]').click();
    const form = matrix.querySelector('[data-matrix-edit-form="@2"]');
    form.querySelector('[data-matrix-cat-input]').value = '运维';
    form.querySelector('[data-matrix-tags-input]').value = 'k8s, deploy';
    form.dispatchEvent(new ctx.win.Event('submit', { bubbles: true, cancelable: true }));
    expect(ctx.Shell.getWindowMeta('local', '@2')).toMatchObject({ category: '运维', tags: ['k8s', 'deploy'] });

    // Escape closes matrix
    ctx.document.dispatchEvent(new ctx.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(ctx.Shell.isWindowMatrixOpen()).toBe(false);
    expect(matrix.hidden).toBe(true);
    ctx.win.close();
  });

  it('exposes shared AppShell.renderNavDockSlot for wing and rail variants with stopPropagation on rail click', () => {
    const ctx = loadShell();
    ctx.Store.setServers([{ id: 'local', name: '本机', kind: 'local' }]);
    ctx.Store.setRoute({ name: 'terminal', params: { serverId: 'local' } });
    const goSpy = vi.spyOn(ctx.win.Router, 'go');

    const wingSlot = ctx.document.createElement('div');
    const wingNav = ctx.Shell.renderNavDockSlot(wingSlot, { variant: 'wing' });
    expect(wingNav.classList.contains('wing-nav-dock')).toBe(true);
    expect(wingNav.classList.contains('glass-rim')).toBe(true);
    const wingBtns = [...wingNav.querySelectorAll('.wing-nav-btn')];
    expect(wingBtns.map((b) => b.dataset.appMode)).toEqual(['terminal', 'ssh', 'status', 'settings']);
    expect(wingBtns[0].classList.contains('is-active')).toBe(true);

    const railParent = ctx.document.createElement('div');
    const parentClick = vi.fn();
    railParent.addEventListener('click', parentClick);
    const railSlot = ctx.document.createElement('div');
    railParent.appendChild(railSlot);
    const railNav = ctx.Shell.renderNavDockSlot(railSlot, { variant: 'rail' });
    expect(railNav.classList.contains('edge-rail-nav')).toBe(true);
    const railBtns = [...railNav.querySelectorAll('.edge-rail-nav-btn')];
    expect(railBtns).toHaveLength(4);

    // Clicking SSH button inside rail calls stopPropagation so parent drawer trigger never opens
    railBtns[1].click();
    expect(parentClick).not.toHaveBeenCalled();
    expect(goSpy).toHaveBeenCalledWith({ name: 'ssh', params: {} });

    railBtns[2].click();
    expect(goSpy).toHaveBeenLastCalledWith({ name: 'server', params: { serverId: 'local', section: 'performance' } });
    railBtns[3].click();
    expect(goSpy).toHaveBeenLastCalledWith({ name: 'settings', params: {} });
    ctx.win.close();
  });

  it('collapses 204px non-terminal sidebar into top subbar when mainWidth < 720px and restores above 720px', () => {
    const ctx = loadShell();
    ctx.Store.setServers([{ id: 'local', name: '本机', kind: 'local' }, { id: 'edge', name: '边缘', kind: 'remote' }]);
    ctx.Store.setRoute({ name: 'server', params: { serverId: 'local', section: 'performance' } });
    Object.defineProperty(ctx.win, 'innerWidth', { value: 880, configurable: true }); // 880 - 204 = 676 < 720

    const narrow = ctx.Shell.syncNonTerminalResponsive();
    expect(narrow).toBe(true);
    expect(ctx.document.querySelector('.ms-app').classList.contains('is-narrow-non-terminal')).toBe(true);
    expect(ctx.document.querySelector('#ms-view > .ms-nonterminal-subbar')).not.toBeNull();
    expect(ctx.document.querySelector('#ms-view > .ms-nonterminal-subbar').textContent).toContain('边缘');

    Object.defineProperty(ctx.win, 'innerWidth', { value: 1200, configurable: true });
    expect(ctx.Shell.syncNonTerminalResponsive()).toBe(false);
    expect(ctx.document.querySelector('.ms-app').classList.contains('is-narrow-non-terminal')).toBe(false);
    expect(ctx.document.querySelector('#ms-view > .ms-nonterminal-subbar')).toBeNull();
    ctx.win.close();
  });

  it('verifies index.html de-clutter, #ms-fp-dock-restore-slot, CSS tokens/contrast, and Swift Metal occlusion selectors', async () => {
    const html = readFileSync('plugins/ui/client/index.html', 'utf8');
    const styleCss = readFileSync('plugins/ui/client/css/style.css', 'utf8');
    const workspaceCss = readFileSync('plugins/ui/client/css/workspace.css', 'utf8');

    expect(html).not.toContain('ms-window-context-copy');
    expect(html).not.toContain('class="brand-mark"');
    expect(html).toContain('id="ms-top-working-set"');
    expect(html).toContain('id="ms-fp-dock-restore-slot"');
    expect(html).toContain('id="ms-window-matrix"');
    expect(html.indexOf('id="ms-fp-dock-restore-slot"')).toBeGreaterThan(html.indexOf('workspace-notification'));

    expect(styleCss).toContain('--shadow-card:');
    expect(styleCss).toContain('html[data-color-scheme="light"] .bell-count');
    expect(styleCss).toContain('color: #ffffff;');
    expect(workspaceCss).toContain('grid-template-columns:repeat(auto-fit,minmax(125px,1fr))');
    expect(workspaceCss).toContain('.wing-nav-dock');
    expect(workspaceCss).toContain('.edge-rail-nav');
    expect(workspaceCss).toContain('box-shadow:var(--shadow-card)');
    expect(workspaceCss).toContain('html[data-color-scheme="light"] .bell-count');

    // Swift Metal occlusion drops titlebar drag height when #ms-window-matrix or .seam-batch-bar or .tag-pop is visible
    for (const overlayHtml of [
      '<div id="ms-window-matrix"></div>',
      '<div class="seam-batch-bar"></div>',
      '<div class="seam-rail-drawer is-open"></div>',
      '<div class="tag-pop"></div>',
    ]) {
      const dom = new JSDOM(
        `<header class="workspace-chrome"><div id="ms-topbar"></div></header>${overlayHtml}`,
        { url: 'http://localhost/', runScripts: 'outside-only' },
      );
      const win = dom.window;
      win.document.querySelector('header').getBoundingClientRect = () => ({ height: 44, top: 0 });
      const messages = [];
      win.webkit = { messageHandlers: { anymuxAction: { postMessage: (msg) => messages.push(msg) } } };
      win.requestAnimationFrame = (cb) => { cb(); return 1; };
      win.eval(SHELL);
      await Promise.resolve();
      expect(messages.at(-1).height).toBe(0);
      win.close();
    }
  });
});
