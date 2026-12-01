import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import * as workbench from '../../plugins/workbench/client/index.js';

const source = name => readFileSync(name, 'utf8');
const windows = [];
function setup() {
  const dom = new JSDOM('<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div id="ms-view"><div class="wb-stage"></div></div></main></div></body>', { url: 'https://panel.test/', runScripts: 'outside-only' });
  const w = dom.window;
  windows.push(w);
  Object.defineProperty(w, 'innerWidth', { value: 1440 });
  w.Auth = { headers: () => ({ Authorization: 'Bearer test' }) };
  w.Api = { activeServerId: () => 'remote', nodeUrl: (id, path) => id === 'local' ? path : '/n/' + id + path };
  w.eval(source('plugins/ui/client/js/slots.js'));
  let api;
  Object.defineProperty(w, 'Workbench', { configurable: true, get: () => api, set(value) { api = value; workbench.registerWorkbenchShell(w, value); } });
  w.fetch = vi.fn(async url => {
    const path = new URL(url, w.location.href).searchParams.get('path');
    return { status: 200, json: async () => ({ success: true, data: String(url).includes('/info')
      ? { isDirectory: true, absPath: path, mtimeMs: 1, size: 0 }
      : { absPath: path, parent: '/', entries: [], truncated: false } }) };
  });
  return w;
}
afterEach(() => { windows.splice(0).forEach(w => w.close()); });

describe('local workbench bridges', () => {
  it('refreshes the tree for a newly focused native pane without remounting the terminal', async () => {
    const w = setup();
    w.eval(source('plugins/ui/client/js/router.js')); w.eval(source('plugins/ui/client/js/store.js'));
    const route = { name: 'workbench', params: { serverId: 'remote', viewId: 'v1' } };
    w.Store.setRoute(route);
    const previous = { provider: 'tmux', instanceId: '1:2', complete: true, sessions: [{ id: '$1', windows: [{ id: '@1', panes: [{ id: '%1' }] }] }] };
    const current = { ...previous, sessions: [{ id: '$1', windows: [{ id: '@1', panes: [{ id: '%1' }, { id: '%2' }] }] }] };
    w.Store.setWorkspace('remote', previous);
    w.Api.workspaceUrl = id => '/n/' + id + '/api/workspace';
    w.Api.get = vi.fn(async () => current);
    w.eval(source('plugins/ui/client/js/app-shell.js')); w.eval(source('plugins/ui/client/js/ms-app.js'));
    const context = { onTerminal: true, serverId: 'remote', viewId: 'v1', instanceId: '1:2', sessionId: '$1', windowId: '@1', paneId: '%2', key: 'fresh' };
    w.Workbench = { currentContext: () => context };
    w.dispatchEvent(new w.CustomEvent('terminal-context-changed', { detail: context }));
    await vi.waitFor(() => expect(w.AppShell.workspace('remote').sessions[0].windows[0].panes).toHaveLength(2));
    expect(w.Api.get).toHaveBeenCalledExactlyOnceWith('/n/remote/api/workspace', expect.any(Object));
  });
  it('round trips a local view route separately from a tmux window route', () => {
    const w = setup();
    w.eval(source('plugins/ui/client/js/router.js'));
    expect(w.Router.parse('#/workbench/remote/view%20one')).toEqual({ name: 'workbench', params: { serverId: 'remote', viewId: 'view one' } });
    expect(w.Router.serialize({ name: 'workbench', params: { serverId: 'remote', viewId: 'view one' } })).toBe('#/workbench/remote/view%20one');
  });

  it('takes tool targets from verified local focus without querying the legacy tmux focus', async () => {
    const w = setup();
    const focus = { onTerminal: true, serverId: 'remote', viewId: 'v1', paneId: '%7', windowId: '@6', sessionId: '$2', instanceId: '19:20', key: 'v1:leaf1' };
    w.Store = { getState: () => ({ route: { name: 'workbench', params: { serverId: 'remote', viewId: 'v1' } } }) };
    w.Workbench = { currentContext: () => focus, focusedContext: () => focus };
    w._resolveFocusedPaneId = () => { throw new Error('legacy focus must not be consulted'); };
    w.eval(source('plugins/ui/client/js/blocks-kit.js'));
    expect(w.Blocks.ui.currentContext()).toMatchObject({ viewId: 'v1', paneId: '%7', serverId: 'remote' });
    expect(w.Blocks.ui.selectedContext().key).toBe('v1:leaf1');
    expect(await w.Blocks.ui.focusedContext()).toMatchObject({ paneId: '%7', serverId: 'remote' });
  });

  it('never falls back to a stale legacy pane while a local view is loading', async () => {
    const w = setup();
    w.Store = { getState: () => ({ route: { name: 'workbench', params: { serverId: 'remote', viewId: 'v1' } } }) };
    w.Workbench = { currentContext: () => null, focusedContext: () => null };
    w.state = { currentPane: '%99' };
    w.TerminalTarget = { serverId: 'remote', sessionId: '$old', windowId: '@old' };
    w.eval(source('plugins/ui/client/js/blocks-kit.js'));
    expect(w.Blocks.ui.currentContext()).toMatchObject({ serverId: 'remote', viewId: 'v1', paneId: null });
    expect(w.Blocks.ui.selectedContext()).toMatchObject({ onTerminal: true, paneId: null });
    await expect(w.Blocks.ui.focusedContext()).rejects.toThrow('尚未确认');
  });

  it('keeps a local view dock alive while tmux focus and the complete remote tree change', async () => {
    const w = setup();
    w.eval(source('plugins/files/client/js/file-preview.js'));
    await w.FilePreview.switchViewContext('remote', 'v1');
    await w.FilePreview.openFile('/repo', '%7', { source: { serverId: 'remote', paneId: '%7' } });
    w.FilePreview._test.dockCurrent();
    const panel = w.document.querySelector('.fp-dock');
    expect(panel).not.toBeNull();
    const key = w.FilePreview.blockDock.context();
    w.FilePreview.reconcileWorkspace('remote', { provider: 'tmux', instanceId: '30:40', complete: true, sessions: [] });
    await w.FilePreview.switchViewContext('remote', 'v1');
    expect(w.FilePreview.blockDock.context()).toBe(key);
    expect(w.document.querySelector('.fp-dock')).toBe(panel);
    expect([...Array(w.localStorage.length)].map((_, i) => w.localStorage.key(i)).some(k => k.startsWith('tmux_file_preview_view_dock_v1:'))).toBe(true);
  });

  it('keeps the file source server and pane when another pane gains focus', async () => {
    const w = setup();
    w.eval(source('plugins/files/client/js/file-preview.js'));
    await w.FilePreview.openFile('/repo', '%7', { source: { serverId: 'origin', paneId: '%7' } });
    w.Api.activeServerId = () => 'other';
    await w.FilePreview._test.refreshCurrent(true);
    expect(w.fetch.mock.calls.map(([url]) => String(url)).filter(url => url.includes('/api/files/'))
      .every(url => url.startsWith('/n/origin/'))).toBe(true);
    expect(w.fetch.mock.calls[0][0]).toContain('paneId=%257');
  });

  it('keeps docked directory navigation on its source host after the active server changes', async () => {
    const w = setup();
    w.eval(source('plugins/files/client/js/file-preview.js'));
    await w.FilePreview.switchViewContext('origin', 'v1');
    await w.FilePreview.openFile('/repo', '%7', { source: { serverId: 'origin', paneId: '%7' } });
    w.FilePreview._test.dockCurrent();
    w.Api.activeServerId = () => 'other';
    w.document.querySelector('.fp-dir-parent').click();
    await Promise.resolve();
    expect(String(w.fetch.mock.calls.at(-1)[0])).toMatch(/^\/n\/origin\//);
  });

  it('mounts the workbench route and retains its DOM across a workspace refresh', async () => {
    const w = setup();
    w.eval(source('plugins/ui/client/js/router.js'));
    w.eval(source('plugins/ui/client/js/store.js'));
    w.Store.setRoute({ name: 'workbench', params: { serverId: 'remote', viewId: 'v1' } });
    w.eval(source('plugins/ui/client/js/terminal-target.js'));
    w.eval(source('plugins/ui/client/js/app-shell.js'));
    w.eval(source('plugins/ui/client/js/ms-app.js'));
    const target = { onTerminal: true, serverId: 'remote', viewId: 'v1', paneId: '%7', windowId: '@6', sessionId: '$2', key: 'v1:1' };
    w.Workbench = {
      get: () => ({ id: 'v1', serverId: 'remote', title: '编辑区' }),
      render: async (_server, _view, { container }) => { container.innerHTML = '<textarea aria-label="editor">draft</textarea>'; },
      currentContext: () => target,
      unmount: () => {},
    };
    w.FilePreview = { switchViewContext: () => {}, switchDockContext: () => {} };
    w.cleanupTerminal = () => {};
    w.state = {};
    const route = w.Store.getState().route;
    await w.MsApp._onRoute(route);
    const draft = w.document.querySelector('textarea');
    expect(draft).not.toBeNull();
    draft.value = 'keep this draft';
    await w.MsApp._onRoute(route);
    expect(w.document.querySelector('textarea')).toBe(draft);
    expect(draft.value).toBe('keep this draft');
    expect(w.TerminalTarget.serverId).toBe('remote');
    expect(w.TerminalTarget.viewId).toBe('v1');
  });

  it('renders only the tmux session tree without duplicating saved workbench views in the sidebar', () => {
    const w = setup();
    w.eval(source('plugins/ui/client/js/router.js'));
    w.eval(source('plugins/ui/client/js/store.js'));
    w.Store.setHealth('remote', { capabilities: { windowStream: { available: true } } });
    w.Store.setWorkspace('remote', { provider: 'tmux', instanceId: '1:2', actions: {}, sessions: [{ id: '$2', name: '开发', windows: [] }] });
    w.Workbench = { list: () => [{ id: 'v1', serverId: 'remote', title: '我的布局' }] };
    w.eval(source('plugins/ui/client/js/app-shell.js'));
    w.document.body.insertAdjacentHTML('beforeend', w.AppShell._renderTree('remote', { name: 'workbench', params: { serverId: 'remote', viewId: 'v1' } }));
    expect(w.document.querySelector('[data-route^="#/workbench/"]')).toBeNull();
    expect(w.document.querySelector('[data-action="new-workbench"]')).toBeNull();
    expect(w.document.querySelector('[data-sidebar-entity="session"]').dataset.session).toBe('$2');
  });

  it('opens an existing multi-pane window through the default native workbench entry', async () => {
    const w = setup(); w.eval(source('plugins/ui/client/js/router.js')); w.eval(source('plugins/ui/client/js/store.js'));
    const remoteWindow = { id: '@3', name: '编辑', index: 3, active: true, panes: [{ id: '%7' }, { id: '%8' }] };
    w.Store.setHealth('remote', { capabilities: { windowStream: { available: true } } });
    w.Store.setWorkspace('remote', { provider: 'tmux', instanceId: '1:2', actions: {}, sessions: [{ id: '$2', name: '开发', windows: [remoteWindow] }] });
    w.Workbench = { list: () => [], create: vi.fn(async () => ({ id: 'native-view' })), open: vi.fn() };
    w.eval(source('plugins/ui/client/js/app-shell.js')); w.eval(source('plugins/ui/client/js/ms-app.js'));
    w.document.body.insertAdjacentHTML('beforeend', w.AppShell._renderWindows('remote', w.AppShell.workspace('remote').sessions[0], {}, false));
    const button = w.document.querySelector('[data-action="open-workbench"]'); expect(button).not.toBeNull();
    await w.MsApp._handleAction('open-workbench', button);
    expect(w.Workbench.create).toHaveBeenCalledWith(expect.objectContaining({ serverId: 'remote', instanceId: '1:2', sessionId: '$2', windowId: '@3' }));
    expect(w.Workbench.open).toHaveBeenCalledWith('native-view');
  });

  it('retains a saved view from a previous tmux lifetime in Workbench without cluttering the sidebar', () => {
    const w = setup(); w.eval(source('plugins/ui/client/js/router.js')); w.eval(source('plugins/ui/client/js/store.js'));
    w.Store.setWorkspace('remote', { provider: 'tmux', instanceId: '3:4', complete: true, actions: {}, sessions: [] });
    const views = [{ id: 'old', title: '开发', instanceId: '1:2' }, { id: 'current', title: '开发', instanceId: '3:4' }];
    w.Workbench = { list: () => views }; w.eval(source('plugins/ui/client/js/app-shell.js'));
    w.document.body.insertAdjacentHTML('beforeend', w.AppShell._renderTree('remote', { name: 'workbench', params: { serverId: 'remote', viewId: 'current' } }));
    expect(w.document.querySelector('.wb-view-stale')).toBeNull();
    expect(w.document.querySelectorAll('[data-route^="#/workbench/"]')).toHaveLength(0);
    expect(views).toHaveLength(2);
  });

  it('keeps a view-owned tool draft across remote pane collection', async () => {
    const w = setup();
    w.eval(source('plugins/files/client/js/file-preview.js'));
    await w.FilePreview.switchViewContext('remote', 'v1');
    w.eval(source('plugins/ui/client/js/block-host.js'));
    w.BlockHost.register('draft', { title: '草稿', perWindow: true, create() {
      const node = w.document.createElement('textarea');
      node.value = 'keep draft';
      return { el: node };
    } });
    w.BlockHost.open('draft');
    const draft = w.document.querySelector('textarea');
    expect(draft).not.toBeNull();
    w.FilePreview.reconcileWorkspace('remote', { provider: 'tmux', instanceId: '8:9', complete: true, sessions: [] });
    expect(w.document.querySelector('textarea')).toBe(draft);
    expect([...Array(w.localStorage.length)].map((_, i) => w.localStorage.key(i)).some(k => k.startsWith('anymux_view_blocks_v1:'))).toBe(true);
  });

  it('finishes creating a layout without navigating over a newer user route', async () => {
    const w = setup();
    w.eval(source('plugins/ui/client/js/router.js'));
    w.eval(source('plugins/ui/client/js/store.js'));
    w.eval(source('plugins/ui/client/js/app-shell.js'));
    w.eval(source('plugins/ui/client/js/ms-app.js'));
    w.Store.setWorkspace('remote', { provider: 'tmux', instanceId: '1:2', sessions: [{ id: '$2', name: '开发', windows: [] }] });
    let resolve;
    w.Workbench = { create: () => new Promise(done => { resolve = done; }), open: id => w.Router.go({ name: 'workbench', params: { serverId: 'remote', viewId: id } }) };
    w.location.hash = '#/terminal/remote';
    const button = w.document.createElement('button');
    button.dataset.serverId = 'remote';
    button.dataset.session = '$2';
    const creating = w.MsApp._handleAction('new-workbench', button);
    w.location.hash = '#/settings';
    w.MsApp._routeGeneration++;
    resolve({ id: 'new-view' });
    await creating;
    expect(w.location.hash).toBe('#/settings');
  });

  it('loads the server workspace in the background when opening a saved local layout', async () => {
    const w = setup();
    w.eval(source('plugins/ui/client/js/router.js'));
    w.eval(source('plugins/ui/client/js/store.js'));
    w.eval(source('plugins/ui/client/js/terminal-target.js'));
    w.eval(source('plugins/ui/client/js/app-shell.js'));
    w.eval(source('plugins/ui/client/js/ms-app.js'));
    const workspace = { provider: 'tmux', instanceId: '1:2', sessions: [], complete: true };
    w.Api.workspaceUrl = id => '/n/' + id + '/api/workspace';
    w.Api.get = async url => { expect(url).toBe('/n/remote/api/workspace'); return workspace; };
    w.Workbench = { get: () => ({ id: 'v1', serverId: 'remote' }), render: async () => {}, unmount() {}, currentContext: () => null };
    await w.MsApp._onRoute({ name: 'workbench', params: { serverId: 'remote', viewId: 'v1' } });
    await Promise.resolve();
    expect(w.AppShell.workspace('remote')).toEqual(workspace);
  });

  it('upgrades bare and window terminal routes to Seam workbench when windowStream is available', async () => {
    const w = setup();
    w.eval(source('plugins/ui/client/js/router.js'));
    w.eval(source('plugins/ui/client/js/store.js'));
    w.eval(source('plugins/ui/client/js/terminal-target.js'));
    w.eval(source('plugins/ui/client/js/app-shell.js'));
    w.eval(source('plugins/ui/client/js/ms-app.js'));
    const remoteWindow = { id: '@3', name: '编辑', index: 3, active: true, panes: [{ id: '%7' }] };
    w.Store.setHealth('remote', { capabilities: { windowStream: { available: true } } });
    w.Store.setWorkspace('remote', { provider: 'tmux', instanceId: '1:2', actions: {}, sessions: [{ id: '$2', name: '开发', windows: [remoteWindow] }] });
    w.renderTerminal = vi.fn(() => { throw new Error('legacy terminal should not render when upgrading'); });
    const views = [];
    const workbenchApi = {
      list: () => views,
      create: vi.fn(async (input) => {
        const view = { id: 'seam-view', ...input };
        views.push(view);
        return view;
      }),
      open: vi.fn((id) => w.Store.setRoute({ name: 'workbench', params: { serverId: 'remote', viewId: id } })),
      selectPane: vi.fn(),
      get: (id) => views.find((v) => v.id === id),
      render: async () => {},
      unmount() {},
      currentContext: () => null,
    };

    // Async plugin boot simulation: initially landed on bare #/terminal/remote before Workbench loaded.
    w.Store.setRoute({ name: 'terminal', params: { serverId: 'remote' } });
    w.Router.current = () => w.Store.getState().route;
    w.MsApp._bindEvents();
    w.Workbench = workbenchApi;
    await vi.waitFor(() => expect(workbenchApi.open).toHaveBeenCalledWith('seam-view', { replace: true }));
    expect(workbenchApi.create).toHaveBeenCalledWith(expect.objectContaining({
      serverId: 'remote', instanceId: '1:2', sessionId: '$2', windowId: '@3',
    }));

    // Explicit window route #/terminal/remote/$2/@3/%7 also upgrades and focuses pane %7.
    workbenchApi.open.mockClear();
    w.Store.setRoute({ name: 'terminal', params: { serverId: 'remote', sessionId: '$2', windowId: '@3', paneId: '%7' } });
    await w.MsApp._onRoute(w.Store.getState().route);
    expect(workbenchApi.open).toHaveBeenCalledWith('seam-view', { replace: true });
    expect(workbenchApi.selectPane).toHaveBeenCalledWith('%7');
  });

  it('stays on legacy terminal when opened explicitly via open-legacy-terminal', async () => {
    const w = setup();
    w.eval(source('plugins/ui/client/js/router.js'));
    w.eval(source('plugins/ui/client/js/store.js'));
    w.eval(source('plugins/ui/client/js/terminal-target.js'));
    w.eval(source('plugins/ui/client/js/app-shell.js'));
    w.eval(source('plugins/ui/client/js/ms-app.js'));
    const remoteWindow = { id: '@3', name: '编辑', index: 3, active: true, panes: [{ id: '%7' }] };
    w.Store.setHealth('remote', { capabilities: { windowStream: { available: true } } });
    w.Store.setWorkspace('remote', { provider: 'tmux', instanceId: '1:2', actions: {}, sessions: [{ id: '$2', name: '开发', windows: [remoteWindow] }] });
    w.renderTerminal = vi.fn();
    w.state = {};
    const workbenchApi = {
      list: () => [],
      create: vi.fn(async () => ({ id: 'seam-view' })),
      open: vi.fn(),
      get: () => null,
      render: async () => {},
      unmount() {},
      currentContext: () => null,
    };
    w.Workbench = workbenchApi;
    w.Router.go = (next) => { w.Store.setRoute(next); return w.MsApp._onRoute(next); };
    const btn = w.document.createElement('button');
    btn.dataset.serverId = 'remote';
    btn.dataset.session = '$2';
    btn.dataset.window = '@3';
    await w.MsApp._handleAction('open-legacy-terminal', btn);
    expect(w.renderTerminal).toHaveBeenCalledOnce();
    expect(workbenchApi.create).not.toHaveBeenCalled();
    expect(workbenchApi.open).not.toHaveBeenCalled();
  });

  it('renders legacy-terminal banner safely with string TerminalTarget.serverId and switches to workbench', async () => {
    const w = setup();
    w.eval(source('plugins/ui/client/js/terminal-target.js'));
    class FakeTerm {
      constructor() { this.options = {}; this.cols = 80; this.rows = 24; this.buffer = { active: { viewportY: 0, getLine: () => null } }; }
      open(el) { el.appendChild(w.document.createElement('div')); }
      loadAddon() {}
      onData() { return { dispose() {} }; }
      onWriteParsed() { return { dispose() {} }; }
      onScroll() { return { dispose() {} }; }
      onRender() { return { dispose() {} }; }
      onResize() { return { dispose() {} }; }
      refresh() {}
      clearTextureAtlas() {}
      focus() {}
      write() {}
      dispose() {}
    }
    w.Terminal = FakeTerm;
    w.FitAddon = { FitAddon: class { activate() {} fit() {} } };
    w.WebglAddon = { WebglAddon: class { onContextLoss() {} activate() {} dispose() {} } };
    w.WebSocket = class { constructor() { this.readyState = 0; } close() {} send() {} };
    w.ResizeObserver = class { observe() {} disconnect() {} };
    w.TerminalFonts = { coreReady: async () => true, ensure: async () => false };
    w.Theme = { getTerminalTheme: () => ({}), supportsTransparency: () => false };
    w.renderPanePills = vi.fn();
    w._isValidWindowIndex = () => true;
    w.escapeHtml = s => String(s ?? '');
    w.state = { currentSession: 'DataAnt', currentWindow: '2', currentPane: '%4', currentTab: 'terminal' };
    w.TerminalTarget.set({ serverId: 'local', sessionId: '$1', windowId: '@2' });
    w.TerminalTarget.listPanes = async () => [{ id: '%4' }];
    const workspace = {
      provider: 'tmux', instanceId: '70691:1',
      sessions: [{ id: '$1', name: 'DataAnt', windows: [{ id: '@2', index: 2, name: '机型库', panes: [{ id: '%4' }] }] }],
    };
    w.AppShell = {
      health: id => (id === 'local' ? { capabilities: { windowStream: { available: true } } } : null),
      workspace: id => (id === 'local' ? workspace : null),
      _findSession: (ws, sid) => ws?.sessions?.find(s => s.id === sid),
    };
    w.Workbench = {
      list: () => [],
      create: vi.fn(async (input) => ({ id: 'wb-1', ...input })),
      open: vi.fn(),
    };
    w.eval(source('plugins/terminal/client/js/terminal.js'));
    const host = w.document.getElementById('ms-view');
    w.renderTerminal(host);
    const notice = host.querySelector('.legacy-terminal-notice');
    expect(notice).not.toBeNull();
    notice.querySelector('.legacy-terminal-switch').click();
    await vi.waitFor(() => expect(w.Workbench.open).toHaveBeenCalledWith('wb-1'));
    expect(w.Workbench.create).toHaveBeenCalledWith(expect.objectContaining({
      serverId: 'local', sessionId: '$1', windowId: '@2', instanceId: '70691:1',
    }));
  });

  it('returns to the same remote server, window, and pane after visiting settings and ignores redundant terminal-home clicks', async () => {
    const dom = new JSDOM(`<!doctype html><body>
      <div class="ms-app mode-terminal">
        <aside class="ms-sidebar">
          <div id="ms-server-context"></div>
          <div class="sidebar-footer">
            <button class="nav-item" data-route="#/terminal/local" data-terminal-home></button>
            <button class="nav-item" data-route="#/settings"></button>
          </div>
        </aside>
        <main class="ms-main"><div id="ms-view"></div></main>
      </div>
    </body>`, { url: 'https://panel.test/', runScripts: 'outside-only' });
    const w = dom.window;
    windows.push(w);
    Object.defineProperty(w, 'innerWidth', { value: 1440 });
    w.Auth = { headers: () => ({ Authorization: 'Bearer test' }) };
    w.Api = { activeServerId: () => 'remote', nodeUrl: (id, path) => id === 'local' ? path : '/n/' + id + path };
    w.eval(source('plugins/ui/client/js/slots.js'));
    let api;
    Object.defineProperty(w, 'Workbench', { configurable: true, get: () => api, set(value) { api = value; workbench.registerWorkbenchShell(w, value); } });
    w.eval(source('plugins/ui/client/js/router.js'));
    w.eval(source('plugins/ui/client/js/store.js'));
    w.eval(source('plugins/ui/client/js/terminal-target.js'));
    w.eval(source('plugins/ui/client/js/app-shell.js'));
    w.eval(source('plugins/ui/client/js/ms-app.js'));

    w.Store.setServers([
      { id: 'local', name: '本机', kind: 'local' },
      { id: 'remote', name: '远端', kind: 'remote', address: { host: '10.0.0.2' } },
    ]);
    w.Store.setHealth('remote', { state: 'online', capabilities: { windowStream: { available: true } } });
    w.Store.setWorkspace('remote', {
      provider: 'tmux',
      instanceId: '1:2',
      actions: {},
      sessions: [{
        id: '$2',
        name: '开发',
        windows: [
          { id: '@1', name: '首窗', index: 1, active: false, panes: [{ id: '%1' }] },
          { id: '@2', name: '目标窗', index: 2, active: true, panes: [{ id: '%7', active: false }, { id: '%8', active: true }] },
        ],
      }],
    });
    w.ServersPage = { settingsSection: 'appearance', renderSettings: () => '<div id="settings-stub"></div>' };
    w.FilePreview = { switchViewContext: () => {}, switchDockContext: () => {} };
    w.cleanupTerminal = () => {};
    w.state = {};

    const views = [{ id: 'wb-2', serverId: 'remote', instanceId: '1:2', sessionId: '$2', windowId: '@2', title: '目标窗' }];
    let currentCtx = {
      onTerminal: true, serverId: 'remote', viewId: 'wb-2', instanceId: '1:2',
      sessionId: '$2', windowId: '@2', paneId: '%8', key: 'wb-2:%8',
    };
    const workbenchApi = {
      list: () => views,
      get: (id) => views.find((v) => v.id === id),
      create: vi.fn(),
      open: vi.fn((id) => {
        w.location.hash = w.Router.serialize({ name: 'workbench', params: { serverId: 'remote', viewId: id } });
      }),
      selectPane: vi.fn(),
      render: vi.fn(async (_serverId, _viewId, { container }) => { container.innerHTML = '<div class="wb-live"></div>'; }),
      unmount: vi.fn(),
      currentContext: () => currentCtx,
    };
    w.Workbench = workbenchApi;
    w.Router.subscribe((route) => {
      w.Store.setRoute(route);
      w.AppShell.render();
      w.MsApp._onRoute(route);
    });
    w.MsApp._bindEvents();
    w.location.hash = '#/workbench/remote/wb-2';
    w.Router.start();

    await vi.waitFor(() => expect(workbenchApi.render).toHaveBeenCalledOnce());
    w.dispatchEvent(new w.CustomEvent('terminal-context-changed', { detail: currentCtx }));

    // Clicking [data-terminal-home] while already on the active workbench view must be a no-op.
    const homeBtn = w.document.querySelector('[data-terminal-home]');
    homeBtn.click();
    expect(w.location.hash).toBe('#/workbench/remote/wb-2');
    expect(workbenchApi.unmount).not.toHaveBeenCalled();

    // Navigate to settings and ensure [data-terminal-home] remembers remote server.
    w.document.querySelector('[data-route="#/settings"]').click();
    await vi.waitFor(() => expect(w.Store.getState().route.name).toBe('settings'));
    expect(homeBtn.dataset.route).toBe('#/terminal/remote');
    expect(workbenchApi.unmount).toHaveBeenCalledOnce();

    // Click terminal home button to return: must upgrade back to remote @2 / %8, not @1.
    workbenchApi.open.mockClear();
    workbenchApi.selectPane.mockClear();
    homeBtn.click();
    await vi.waitFor(() => expect(workbenchApi.open).toHaveBeenCalledWith('wb-2', { replace: true }));
    expect(workbenchApi.selectPane).toHaveBeenCalledWith('%8');
  });

  it('prefers park() over unmount() when leaving workbench for settings', async () => {
    const w = setup();
    w.eval(source('plugins/ui/client/js/router.js'));
    w.eval(source('plugins/ui/client/js/store.js'));
    w.eval(source('plugins/ui/client/js/terminal-target.js'));
    w.eval(source('plugins/ui/client/js/app-shell.js'));
    w.eval(source('plugins/ui/client/js/ms-app.js'));
    const park = vi.fn();
    const unmount = vi.fn();
    w.Workbench = {
      get: () => ({ id: 'v1', serverId: 'remote', title: '工作台' }),
      render: async () => {},
      park,
      unmount,
      currentContext: () => null,
    };
    w.ServersPage = { settingsSection: 'appearance', renderSettings: () => '<div id="settings-stub"></div>' };
    w.FilePreview = { switchViewContext: () => {}, switchDockContext: () => {} };
    w.cleanupTerminal = () => {};
    w.state = {};

    await w.MsApp._onRoute({ name: 'workbench', params: { serverId: 'remote', viewId: 'v1' } });
    await w.MsApp._onRoute({ name: 'settings', params: {} });
    expect(park).toHaveBeenCalledOnce();
    expect(unmount).not.toHaveBeenCalled();
  });
});
