import { afterEach, describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { SeamWindowSession } from '../../plugins/workbench/client/seam-window-session.js';
import { createWorkbench } from '../../plugins/workbench/client/index.js';
import { registerWorkbenchShell } from '../../plugins/workbench/client/shell.js';

function encodeSnapshotBinary({ paneId = '%1', seq = 0, cols = 120, rows = 40, text = '' } = {}) {
  const payload = new TextEncoder().encode(text);
  const buf = new ArrayBuffer(21 + payload.byteLength);
  const view = new DataView(buf);
  view.setUint8(0, 0x02);
  view.setUint32(1, Number(String(paneId).replace('%', '')), false);
  view.setUint32(5, seq, false);
  view.setUint16(9, cols, false);
  view.setUint16(11, rows, false);
  view.setUint32(13, 0, false);
  view.setUint32(17, 0, false);
  new Uint8Array(buf, 21).set(payload);
  return buf;
}

function makeSessionFixture({ isMobile = false, hostWidth = 1280, hostHeight = 760 } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', {
    url: 'https://panel.test/',
  });
  const win = dom.window;
  const host = win.document.getElementById('host');
  let mobileFlag = isMobile;
  Object.defineProperty(host, 'clientWidth', { configurable: true, get: () => hostWidth });
  Object.defineProperty(host, 'clientHeight', { configurable: true, get: () => hostHeight });
  const sockets = [];
  const terminals = [];

  win.WebSocket = class {
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.sent = [];
      sockets.push(this);
      queueMicrotask(() => this.onopen?.());
    }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() { this.readyState = 3; }
  };

  win.Terminal = class {
    constructor(opts = {}) {
      this.options = { ...opts };
      this.cols = 80;
      this.rows = 24;
      this.modes = { mouseTrackingMode: 'none' };
      this.buffer = { active: { type: 'normal', baseY: 0, viewportY: 0, cursorY: 0, length: 24, getLine: () => null } };
      this.parser = { registerOscHandler: () => ({ dispose() {} }) };
      this.resizeCalls = [];
      this._core = {
        coreService: { triggerDataEvent() {} },
        _renderService: {
          dimensions: { css: { cell: { width: 8, height: 18 } }, device: { cell: { width: 8, height: 18 } } },
        },
      };
      terminals.push(this);
    }
    open(el) {
      this.element = win.document.createElement('div');
      this.element.className = 'xterm';
      this.textarea = win.document.createElement('textarea');
      this.element.append(this.textarea);
      el.append(this.element);
    }
    loadAddon() {}
    onData() { return { dispose() {} }; }
    onBinary() { return { dispose() {} }; }
    onTitleChange() { return { dispose() {} }; }
    onRender() { return { dispose() {} }; }
    onScroll() { return { dispose() {} }; }
    onWriteParsed() { return { dispose() {} }; }
    attachCustomKeyEventHandler() {}
    attachCustomWheelEventHandler() {}
    scrollLines() {}
    scrollToLine() {}
    scrollToBottom() {}
    clearSelection() {}
    getSelection() { return ''; }
    reset() {}
    write(_d, cb) { cb?.(); }
    resize(c, r) { this.cols = c; this.rows = r; this.resizeCalls.push([c, r]); }
    refresh() {}
    focus() {}
    dispose() { this.disposed = true; }
  };

  win.Api = { nodeUrl: (_s, p) => p };
  win.MobileUI = { isMobile: () => mobileFlag };
  win.Theme = { getTerminalTheme: () => ({}), getTerminalTypography: () => ({ fontSize: 13 }), getColorScheme: () => 'dark' };
  win.TerminalFonts = { coreReady: () => Promise.resolve(true), ensure: () => Promise.resolve(false) };

  return {
    dom,
    win,
    host,
    sockets,
    terminals,
    setMobile(v) { mobileFlag = Boolean(v); },
    close() { dom.window.close(); },
  };
}

function emitReady(socket, { parkedStage = true, soloClient = true, sizeLease = 'owner', stageLayout = true, multiClientLayout = true, paneLevelLease = true } = {}) {
  socket.onmessage({
    data: JSON.stringify({
      type: 'ready',
      protocol: 1,
      instanceId: '1:1',
      sizeLease,
      soloClient,
      stageLayout,
      parkedStage,
      multiClientLayout,
      paneLevelLease,
    }),
  });
}

function emitC2Layout(socket, {
  stagePaneIds = ['%1'],
  activePaneId = '%1',
  panes = null,
  tree = null,
  windowCols = 148,
  windowRows = 40,
  zoomed = false,
} = {}) {
  const stageSet = new Set(stagePaneIds);
  const allPanes = panes || [
    { id: '%1', index: 0, logicalOrder: 0, x: 0, y: 0, width: 148, height: 40, active: activePaneId === '%1', command: 'agy', parked: !stageSet.has('%1'), physicalWindowId: stageSet.has('%1') ? '@0' : '@41' },
    { id: '%2', index: 1, logicalOrder: 1, x: 0, y: 0, width: 148, height: 40, active: activePaneId === '%2', command: 'claude', parked: !stageSet.has('%2'), physicalWindowId: stageSet.has('%2') ? '@0' : '@42' },
    { id: '%3', index: 2, logicalOrder: 2, x: 0, y: 0, width: 148, height: 40, active: activePaneId === '%3', command: 'codex', parked: !stageSet.has('%3'), physicalWindowId: stageSet.has('%3') ? '@0' : '@43' },
  ];
  const stageTree = tree || (stagePaneIds.length === 1
    ? { type: 'pane', paneId: stagePaneIds[0], x: 0, y: 0, width: windowCols, height: windowRows }
    : {
        type: 'split',
        dir: 'row',
        width: windowCols,
        height: windowRows,
        children: stagePaneIds.map((pid, idx) => ({
          type: 'pane',
          paneId: pid,
          x: idx * Math.floor(windowCols / stagePaneIds.length),
          y: 0,
          width: Math.floor(windowCols / stagePaneIds.length),
          height: windowRows,
        })),
      });
  socket.onmessage({
    data: JSON.stringify({
      type: 'layout',
      windowId: '@0',
      windowCols,
      windowRows,
      zoomed,
      activePaneId,
      layoutString: `c2:${stagePaneIds.join(',')}`,
      stagePaneIds,
      tree: stageTree,
      panes: allPanes,
    }),
  });
}

const baseTarget = { serverId: 'local', instanceId: '1:1', sessionId: '$0', windowId: '@0', clientId: 'c1' };

describe('Option C2 frontend integration', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('auto-enters cockpit for parked windows, uses stage-switch (never zoom-pane), and preserves parked pane full size without skipping resize', async () => {
    const f = makeSessionFixture();
    const session = new SeamWindowSession(f.win, { container: f.host, target: baseTarget });
    await session.ready;
    const socket = f.sockets[0];

    emitReady(socket, { parkedStage: true });
    emitC2Layout(socket, { stagePaneIds: ['%1'], activePaneId: '%1' });
    for (const id of ['%1', '%2', '%3']) {
      socket.onmessage({ data: encodeSnapshotBinary({ paneId: id, seq: 1, cols: 148, rows: 40, text: id }) });
    }

    expect(session.parkedStageSupported).toBe(true);
    expect(session.stageMode).toBe('cockpit');
    expect(session.serverStagePaneIds).toEqual(['%1']);
    expect(session.getStageViewState().panes.map((p) => [p.id, p.parked, p.physicalWindowId])).toEqual([
      ['%1', false, '@0'],
      ['%2', true, '@42'],
      ['%3', true, '@43'],
    ]);
    // Never sends zoom-pane on C2 windows
    expect(socket.sent.some((m) => m.type === 'zoom-pane')).toBe(false);

    // Parked panes are NOT subject to the legacy _shouldSkipOffstageLayoutResize workaround
    const parkedEntry = session.panes.get('%2');
    expect(session._shouldSkipOffstageLayoutResize(parkedEntry, { width: 148, height: 40 })).toBe(false);

    // Switching to parked card %2 sends stage-switch instead of zoom-pane
    socket.sent.length = 0;
    session.selectPane('%2');
    expect(socket.sent).toContainEqual({ type: 'stage-switch', paneId: '%2' });
    expect(socket.sent.some((m) => m.type === 'zoom-pane')).toBe(false);

    // Stale pre-switch layout echo does not bounce activePaneId back to %1 while _pendingStageSwitch is active
    emitC2Layout(socket, { stagePaneIds: ['%1'], activePaneId: '%1' });
    expect(session.activePaneId).toBe('%2');

    // Confirmed layout frame clears _pendingStageSwitch
    emitC2Layout(socket, { stagePaneIds: ['%2'], activePaneId: '%2' });
    expect(session._pendingStageSwitch).toBeNull();
    expect(session.activePaneId).toBe('%2');

    session.dispose();
    f.close();
  });

  it('evacuates extra unparked panes on cockpit hot-migration, joins/parks/swaps stage splits cleanly without sync-stage-panes, and joins back on Tile', async () => {
    const f = makeSessionFixture();
    const session = new SeamWindowSession(f.win, {
      container: f.host,
      target: baseTarget,
      stageMode: 'cockpit',
      hasSavedStageView: true,
    });
    await session.ready;
    const socket = f.sockets[0];

    emitReady(socket, { parkedStage: true });
    // Existing pre-migration window: all 3 panes still physically on @0
    emitC2Layout(socket, { stagePaneIds: ['%1', '%2', '%3'], activePaneId: '%1' });
    for (const id of ['%1', '%2', '%3']) {
      socket.onmessage({ data: encodeSnapshotBinary({ paneId: id, seq: 1, cols: 48, rows: 40, text: id }) });
    }
    // Zero-downtime hot migration automatically evacuates offstage panes
    expect(socket.sent).toContainEqual({ type: 'evacuate-offstage', keepPaneIds: ['%1'] });
    expect(socket.sent.some((m) => m.type === 'zoom-pane')).toBe(false);

    // Server confirms evacuation
    socket.sent.length = 0;
    emitC2Layout(socket, { stagePaneIds: ['%1'], activePaneId: '%1' });

    // Drag-in %2 to right of %1 sends stage-join (horizontal, before=false) and NEVER sync-stage-panes
    session.splitPaneIntoStage('%2', 'right', '%1');
    expect(socket.sent).toContainEqual({ type: 'stage-join', paneId: '%2', anchorPaneId: '%1', direction: 'horizontal' });
    expect(socket.sent.some((m) => m.type === 'sync-stage-panes')).toBe(false);

    // Server confirms 2-pane stage split
    emitC2Layout(socket, { stagePaneIds: ['%1', '%2'], activePaneId: '%2' });

    // Center drop of parked %3 onto %2 sends targeted slot stage-switch
    socket.sent.length = 0;
    session.handleStageDrop({ sourcePaneId: '%3', targetPaneId: '%2', zone: 'center' });
    expect(socket.sent).toContainEqual({ type: 'stage-switch', paneId: '%3', targetPaneId: '%2' });

    emitC2Layout(socket, { stagePaneIds: ['%1', '%3'], activePaneId: '%3' });

    // Unstaging %3 sends stage-park
    socket.sent.length = 0;
    session.unstagePane('%3');
    expect(socket.sent).toContainEqual({ type: 'stage-park', paneId: '%3' });

    emitC2Layout(socket, { stagePaneIds: ['%1'], activePaneId: '%1' });

    // Switching Cockpit -> Tile joins readable parked panes back via stage-join
    socket.sent.length = 0;
    session.setStageMode('tile');
    const joinMsgs = socket.sent.filter((m) => m.type === 'stage-join');
    expect(joinMsgs.map((m) => m.paneId)).toEqual(['%2', '%3']);
    expect(joinMsgs[0].direction).toBe('horizontal');
    expect(joinMsgs[1].direction).toBe('vertical');

    session.dispose();
    f.close();
  });

  it('routes mobile and ribbon parked-pane resizes to resize-backing-pane without touching @0', async () => {
    vi.useFakeTimers();
    const f = makeSessionFixture({ isMobile: true, hostWidth: 400, hostHeight: 680 });
    const session = new SeamWindowSession(f.win, { container: f.host, target: baseTarget });
    Object.defineProperty(session.treeHost, 'clientWidth', { configurable: true, get: () => 400 });
    Object.defineProperty(session.treeHost, 'clientHeight', { configurable: true, get: () => 680 });
    await session.ready;
    const socket = f.sockets[0];

    emitReady(socket, { parkedStage: true, soloClient: false, sizeLease: 'follow-peer' });
    emitC2Layout(socket, { stagePaneIds: ['%1'], activePaneId: '%1', windowCols: 148, windowRows: 40 });
    for (const id of ['%1', '%2', '%3']) {
      socket.onmessage({ data: encodeSnapshotBinary({ paneId: id, seq: 1, cols: 148, rows: 40, text: id }) });
    }

    socket.sent.length = 0;
    session.selectPane('%2');
    await vi.advanceTimersByTimeAsync(60);

    // Mobile viewing parked pane %2 sends resize-backing-pane (NOT resize-window or zoom-pane)
    const backingResizes = socket.sent.filter((m) => m.type === 'resize-backing-pane' && m.paneId === '%2');
    expect(backingResizes.length).toBe(1);
    expect(backingResizes[0].cols).toBeLessThan(60);
    expect(socket.sent.some((m) => m.type === 'resize-window')).toBe(false);
    expect(socket.sent.some((m) => m.type === 'zoom-pane')).toBe(false);

    // Desktop follower Cockpit mode viewing parked pane %3 also routes resize to resize-backing-pane
    f.setMobile(false);
    session.soloClient = false;
    session.sizeLease = 'follow-peer';
    session.setStageMode('cockpit');
    session.selectPane('%3');
    Object.defineProperty(session.treeHost, 'clientWidth', { configurable: true, get: () => 816 });
    Object.defineProperty(session.treeHost, 'clientHeight', { configurable: true, get: () => 580 });
    socket.sent.length = 0;
    session.fit();
    await vi.advanceTimersByTimeAsync(60);
    const desktopParkedResize = socket.sent.find((m) => m.type === 'resize-backing-pane' && m.paneId === '%3');
    expect(desktopParkedResize).toEqual({ type: 'resize-backing-pane', paneId: '%3', cols: 100, rows: 30 });
    expect(socket.sent.some((m) => m.type === 'resize-window')).toBe(false);

    session.dispose();
    f.close();
  });

  it('preserves legacy zoom-pane fallback when talking to an older remote node without parkedStage', async () => {
    const f = makeSessionFixture();
    const session = new SeamWindowSession(f.win, {
      container: f.host,
      target: baseTarget,
      stageMode: 'cockpit',
      hasSavedStageView: true,
    });
    await session.ready;
    const socket = f.sockets[0];

    emitReady(socket, { parkedStage: false });
    emitC2Layout(socket, { stagePaneIds: ['%1', '%2', '%3'], activePaneId: '%1', zoomed: true });
    for (const id of ['%1', '%2', '%3']) {
      socket.onmessage({ data: encodeSnapshotBinary({ paneId: id, seq: 1, cols: 148, rows: 40, text: id }) });
    }

    socket.sent.length = 0;
    session.selectPane('%2');
    expect(socket.sent).toContainEqual({ type: 'zoom-pane', paneId: '%2', zoomed: true });
    expect(socket.sent.some((m) => m.type === 'stage-switch')).toBe(false);

    session.dispose();
    f.close();
  });

  it('passes mode: standalone + stage grid on C2 add-pane and enforces default warm-cache cap=4 & 5m full eviction', async () => {
    vi.useFakeTimers();
    const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', {
      url: 'https://panel.test/',
    });
    const win = dom.window;
    const posts = [];
    const sessions = [];
    win.Api = {
      nodeUrl: (_s, p) => p,
      get: vi.fn(async () => ({ available: true, protocol: 1 })),
      post: vi.fn(async (url, body) => {
        posts.push({ url, body });
        return { id: '%99', parked: false, physicalWindowId: '@1' };
      }),
    };
    win.Router = { go: vi.fn() };
    win.MobileUI = { isMobile: () => false };

    class FakeSession {
      constructor(_g, opts) {
        this.options = opts;
        this.target = opts.target;
        this.status = 'live';
        this.context = { ...opts.target, paneId: '%1' };
        this.parkedStageSupported = true;
        this.ready = Promise.resolve();
        this.disposed = false;
        this.parked = false;
        sessions.push(this);
      }
      measureStageTargetGrid() { return { cols: 148, rows: 63 }; }
      getPaneLayoutSize() { return { width: 10, height: 40 }; } // narrow! must be ignored under C2 standalone
      requestContext() { return Promise.resolve(this.context); }
      setParked(v) { this.parked = v; }
      setVisible() {}
      setActivity() {}
      fit() {}
      focus() {}
      dispose() { this.disposed = true; }
    }

    const wb = createWorkbench(win, { storageScope: 'c2-warm-defaults-test', Session: FakeSession });
    const host = win.document.getElementById('host');
    const views = [];
    for (let i = 1; i <= 6; i++) {
      views.push(await wb.create({
        serverId: 'local',
        instanceId: '1:1',
        sessionId: '$0',
        windowId: '@' + i,
        title: 'w' + i,
      }));
    }

    // Mount view 1 and invoke add-pane with mode: standalone -> sends mode:'standalone' + stage cols/rows without narrow split guessing
    await wb.render('local', views[0].id, { container: host });
    await sessions[0].options.onAction('add-pane', { paneId: '%1', kind: 'terminal', mode: 'standalone', label: '' });
    expect(posts.at(-1)).toEqual({
      url: '/api/workspace/windows/%401/panes',
      body: { paneId: '%1', direction: 'horizontal', mode: 'standalone', cols: 148, rows: 63 },
    });

    // Visit all 6 views sequentially -> default maxWarmViews=4 evicts the oldest parked view (@1) immediately
    for (let i = 1; i < views.length; i++) {
      await wb.render('local', views[i].id, { container: host });
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(sessions[0].disposed).toBe(true);
    expect(wb.isWarm(views[0].id)).toBe(false);
    // Views 2..5 (4 warm) + mounted view 6 are warm right now
    expect(views.slice(1).every((v) => wb.isWarm(v.id))).toBe(true);

    // Advance 5m -> ALL parked views (including the 1 hot slot) are evicted so xterm & warm WS aren't pinned indefinitely
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 + 2_000);
    for (let i = 1; i <= 4; i++) {
      expect(sessions[i].disposed).toBe(true);
      expect(wb.isWarm(views[i].id)).toBe(false);
    }
    // Currently mounted view 6 stays alive
    expect(sessions[5].disposed).toBe(false);
    expect(wb.isWarm(views[5].id)).toBe(true);

    wb.dispose();
    dom.window.close();
  });

  it('mobile + button creates standalone parked pane without stage-switch or stageView persistence, keeping desktop stageGroup intact in both cockpit and tile modes across both REST/WS orders', async () => {
    for (const initialMode of ['cockpit', 'tile']) {
      for (const order of ['rest-first', 'ws-first']) {
        const f = makeSessionFixture({ isMobile: true, hostWidth: 400, hostHeight: 680 });
        let resolveAction;
        const actionCalls = [];
        const stageViewCalls = [];
        const session = new SeamWindowSession(f.win, {
          container: f.host,
          target: baseTarget,
          stageMode: initialMode,
          hasSavedStageView: true,
          onStageViewChange: (state, meta) => {
            stageViewCalls.push({ state, meta });
          },
          onAction: (action, detail) => {
            actionCalls.push({ action, detail });
            return new Promise((resolve) => { resolveAction = resolve; });
          },
        });
        await session.ready;
        const socket = f.sockets[0];

        emitReady(socket, { parkedStage: true, soloClient: false, sizeLease: 'follow-peer' });
        emitC2Layout(socket, { stagePaneIds: ['%1'], activePaneId: '%1', windowCols: 148, windowRows: 40 });
        for (const id of ['%1', '%2', '%3']) {
          socket.onmessage({ data: encodeSnapshotBinary({ paneId: id, seq: 1, cols: 148, rows: 40, text: id }) });
        }
        const initialStageGroup = JSON.parse(JSON.stringify(session.stageGroup));
        session.selectPane('%2'); // mobile viewing parked pane %2 while desktop has %1 on stage
        socket.sent.length = 0;
        stageViewCalls.length = 0;

        const addBtn = session.mobilePaneBar.querySelector('.seam-mobile-pane-add');
        expect(addBtn.getAttribute('aria-label')).toBe('新建窗格');
        addBtn.click();

        // Must dispatch add-pane with mode:'standalone' (NEVER raw split!)
        expect(actionCalls).toEqual([
          { action: 'add-pane', detail: { paneId: '%2', kind: 'terminal', mode: 'standalone' } },
        ]);

        const nextPanes = [
          { id: '%1', index: 0, logicalOrder: 0, x: 0, y: 0, width: 148, height: 40, active: true, command: 'agy', parked: false, physicalWindowId: '@0' },
          { id: '%2', index: 1, logicalOrder: 1, x: 0, y: 0, width: 57, height: 36, active: false, command: 'claude', parked: true, physicalWindowId: '@42' },
          { id: '%3', index: 2, logicalOrder: 2, x: 0, y: 0, width: 148, height: 40, active: false, command: 'codex', parked: true, physicalWindowId: '@43' },
          { id: '%4', index: 3, logicalOrder: 3, x: 0, y: 0, width: 57, height: 36, active: false, command: 'fish', label: '移动端快捷键', parked: true, physicalWindowId: '@44' },
        ];

        if (order === 'rest-first') {
          resolveAction({ id: '%4', parked: true, physicalWindowId: '@44' });
          await Promise.resolve();
          emitC2Layout(socket, { stagePaneIds: ['%1'], activePaneId: '%1', panes: nextPanes });
        } else {
          emitC2Layout(socket, { stagePaneIds: ['%1'], activePaneId: '%1', panes: nextPanes });
          resolveAction({ id: '%4', parked: true, physicalWindowId: '@44' });
          await Promise.resolve();
        }

        expect(session.activePaneId).toBe('%4');
        expect(session.stageGroup).toEqual(initialStageGroup);
        expect(stageViewCalls.filter((c) => c.meta?.persist === true)).toEqual([]);
        expect(socket.sent.some((m) => m.type === 'stage-switch')).toBe(false);
        expect(socket.sent.some((m) => m.type === 'zoom-pane')).toBe(false);
        expect(socket.sent.some((m) => m.type === 'pane-focus' && m.paneId === '%4')).toBe(true);

        session.dispose();
        f.close();
      }
    }
  });

  it('workbench shell new-pane forwards clicked data-pane into anymux-new-pane options.paneId', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://panel.test/' });
    const win = dom.window;
    let registered = null;
    const dispatched = [];
    win.addEventListener('anymux-new-pane', (ev) => dispatched.push(ev.detail));
    win.PanelSlots = {
      hasPlugin: () => true,
      terminalViews: {
        register: (entry) => { registered = entry; return () => {}; },
      },
    };
    win.AppShell = {
      escape: (v) => String(v),
      health: () => ({ capabilities: { windowStream: { available: true } } }),
      workspace: () => ({
        instanceId: '1:1',
        sessions: [{
          id: '$0',
          name: '工作环境管理',
          windows: [{ id: '@3', name: 'Anymux', panes: [{ id: '%19' }, { id: '%18', parked: true }] }],
        }],
      }),
      _findSession: (ws, sid) => ws.sessions.find((s) => s.id === sid),
      noteRecent: () => {},
    };
    const fakeApi = {
      list: () => [{ id: 'v1', serverId: 'local', instanceId: '1:1', sessionId: '$0', windowId: '@3', title: 'Anymux' }],
      open: vi.fn(),
      selectPane: vi.fn(),
      unmount: vi.fn(),
      focusedSession: () => ({ target: { serverId: 'local', windowId: '@3' } }),
    };

    const unregister = registerWorkbenchShell(win, fakeApi);
    const btn = win.document.createElement('button');
    btn.dataset.session = '$0';
    btn.dataset.window = '@3';
    btn.dataset.pane = '%18';
    await registered.actions['new-pane']({ serverId: 'local', node: btn, row: null, isCurrent: () => true });

    expect(dispatched).toEqual([{
      serverId: 'local',
      windowId: '@3',
      options: { mode: 'standalone', kind: 'terminal', paneId: '%18' },
    }]);

    unregister();
    dom.window.close();
  });

  it('workbench add-pane sends mode:standalone + keepStage:true on mobile', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', {
      url: 'https://panel.test/',
    });
    const win = dom.window;
    const posts = [];
    const sessions = [];
    win.Api = {
      nodeUrl: (_s, p) => p,
      get: vi.fn(async () => ({ available: true, protocol: 1 })),
      post: vi.fn(async (url, body) => {
        posts.push({ url, body });
        return { id: '%66', parked: true, physicalWindowId: '@41' };
      }),
    };
    win.Router = { go: vi.fn() };
    win.MobileUI = { isMobile: () => true };

    class FakeSession {
      constructor(_g, opts) {
        this.options = opts;
        this.target = opts.target;
        this.status = 'live';
        this.context = { ...opts.target, paneId: '%18' };
        this.parkedStageSupported = true;
        this.ready = Promise.resolve();
        sessions.push(this);
      }
      _isMobile() { return true; }
      measureStageTargetGrid() { return { cols: 57, rows: 36 }; }
      requestContext() { return Promise.resolve(this.context); }
      setParked() {}
      setVisible() {}
      setActivity() {}
      fit() {}
      focus() {}
      dispose() {}
    }

    const wb = createWorkbench(win, { storageScope: 'c2-mobile-add-pane-test', Session: FakeSession });
    const host = win.document.getElementById('host');
    const view = await wb.create({
      serverId: 'local',
      instanceId: '1:1',
      sessionId: '$0',
      windowId: '@3',
      title: 'Anymux',
    });
    await wb.render('local', view.id, { container: host });
    await sessions[0].options.onAction('add-pane', { paneId: '%18', kind: 'terminal', mode: 'standalone', label: '移动端快捷键' });
    expect(posts.at(-1)).toEqual({
      url: '/api/workspace/windows/%403/panes',
      body: { paneId: '%18', direction: 'horizontal', mode: 'standalone', keepStage: true, cols: 57, rows: 36, label: '移动端快捷键' },
    });

    wb.dispose();
    dom.window.close();
  });

  it('restores vertical col 2-pane stage group via vertical stage-join (never horizontal) from either seed pane', async () => {
    const colGroup = {
      type: 'split',
      dir: 'col',
      ratios: [0.5, 0.5],
      children: [{ type: 'pane', paneId: '%2' }, { type: 'pane', paneId: '%3' }],
    };
    const f = makeSessionFixture();
    const session = new SeamWindowSession(f.win, {
      container: f.host,
      target: baseTarget,
      stageMode: 'cockpit',
      stageGroup: { type: 'pane', paneId: '%1' },
      stageGroups: [{ id: 'g-col', root: colGroup, activePaneId: '%2' }],
      hasSavedStageView: true,
    });
    await session.ready;
    const socket = f.sockets[0];

    emitReady(socket, { parkedStage: true });
    emitC2Layout(socket, { stagePaneIds: ['%1'], activePaneId: '%1' });
    for (const id of ['%1', '%2', '%3']) {
      socket.onmessage({ data: encodeSnapshotBinary({ paneId: id, seq: 1, cols: 148, rows: 40, text: id }) });
    }

    // Switching from %1 to vertical group col([%2, %3]) -> stage-switch %2 + vertical stage-join %3 (NEVER horizontal)
    socket.sent.length = 0;
    session.selectPane('%2');
    const stageOps = socket.sent.filter((m) => m.type === 'stage-switch' || m.type === 'stage-join' || m.type === 'evacuate-offstage');
    expect(stageOps).toEqual([
      { type: 'stage-switch', paneId: '%2' },
      { type: 'stage-join', paneId: '%3', anchorPaneId: '%2', direction: 'vertical' },
    ]);
    expect(stageOps.some((m) => m.direction === 'horizontal')).toBe(false);

    // Bottom pane %3 already on stage, top pane %2 parked -> joins %2 vertically BEFORE %3 without stage-switch
    session.dispose();
    f.close();

    const f2 = makeSessionFixture();
    const session2 = new SeamWindowSession(f2.win, {
      container: f2.host,
      target: baseTarget,
      stageMode: 'cockpit',
      stageGroup: colGroup,
      stageGroups: [{ id: 'g-col', root: colGroup, activePaneId: '%3' }],
      activeStageGroupId: 'g-col',
      hasSavedStageView: true,
    });
    await session2.ready;
    const socket2 = f2.sockets[0];
    emitReady(socket2, { parkedStage: true });
    emitC2Layout(socket2, { stagePaneIds: ['%3'], activePaneId: '%3' });
    const stageOps2 = socket2.sent.filter((m) => m.type === 'stage-switch' || m.type === 'stage-join' || m.type === 'evacuate-offstage');
    expect(stageOps2).toEqual([
      { type: 'stage-join', paneId: '%2', anchorPaneId: '%3', direction: 'vertical', before: true },
    ]);

    session2.dispose();
    f2.close();
  });

  it('restores nested 3-pane row([%1, col([%2, %3])]) and col([row([%1, %2]), %3]) with exact join steps and zero mid-flight evacuation oscillation', async () => {
    const nestedA = {
      type: 'split',
      dir: 'row',
      ratios: [0.5, 0.5],
      children: [
        { type: 'pane', paneId: '%1' },
        {
          type: 'split',
          dir: 'col',
          ratios: [0.5, 0.5],
          children: [{ type: 'pane', paneId: '%2' }, { type: 'pane', paneId: '%3' }],
        },
      ],
    };
    const f = makeSessionFixture();
    const session = new SeamWindowSession(f.win, {
      container: f.host,
      target: baseTarget,
      stageMode: 'cockpit',
      stageGroup: nestedA,
      stageGroups: [{ id: 'g-nested', root: nestedA, activePaneId: '%1' }],
      activeStageGroupId: 'g-nested',
      hasSavedStageView: true,
    });
    await session.ready;
    const socket = f.sockets[0];

    emitReady(socket, { parkedStage: true });
    emitC2Layout(socket, { stagePaneIds: ['%1'], activePaneId: '%1' });
    for (const id of ['%1', '%2', '%3']) {
      socket.onmessage({ data: encodeSnapshotBinary({ paneId: id, seq: 1, cols: 148, rows: 40, text: id }) });
    }

    const initialOps = socket.sent.filter((m) => m.type === 'stage-switch' || m.type === 'stage-join' || m.type === 'evacuate-offstage');
    expect(initialOps).toEqual([
      { type: 'stage-join', paneId: '%2', anchorPaneId: '%1', direction: 'horizontal' },
      { type: 'stage-join', paneId: '%3', anchorPaneId: '%2', direction: 'vertical' },
    ]);

    // Intermediate layout after first join (row([%1, %2])) must NOT evacuate %2 or re-emit joins mid-flight!
    socket.sent.length = 0;
    emitC2Layout(socket, {
      stagePaneIds: ['%1', '%2'],
      activePaneId: '%1',
      tree: {
        type: 'split',
        dir: 'row',
        width: 148,
        height: 40,
        children: [
          { type: 'pane', paneId: '%1', x: 0, y: 0, width: 74, height: 40 },
          { type: 'pane', paneId: '%2', x: 75, y: 0, width: 73, height: 40 },
        ],
      },
    });
    expect(socket.sent.filter((m) => m.type === 'stage-switch' || m.type === 'stage-join' || m.type === 'evacuate-offstage')).toEqual([]);

    // Final layout arrives -> settles cleanly without extra ops
    emitC2Layout(socket, {
      stagePaneIds: ['%1', '%2', '%3'],
      activePaneId: '%1',
      tree: {
        type: 'split',
        dir: 'row',
        width: 148,
        height: 40,
        children: [
          { type: 'pane', paneId: '%1', x: 0, y: 0, width: 74, height: 40 },
          {
            type: 'split',
            dir: 'col',
            x: 75,
            y: 0,
            width: 73,
            height: 40,
            children: [
              { type: 'pane', paneId: '%2', x: 75, y: 0, width: 73, height: 20 },
              { type: 'pane', paneId: '%3', x: 75, y: 21, width: 73, height: 19 },
            ],
          },
        ],
      },
    });
    expect(socket.sent.filter((m) => m.type === 'stage-switch' || m.type === 'stage-join' || m.type === 'evacuate-offstage')).toEqual([]);

    session.dispose();
    f.close();

    // Now verify col([row([%1, %2]), %3]) starting with %3 on stage
    const nestedB = {
      type: 'split',
      dir: 'col',
      ratios: [0.5, 0.5],
      children: [
        {
          type: 'split',
          dir: 'row',
          ratios: [0.5, 0.5],
          children: [{ type: 'pane', paneId: '%1' }, { type: 'pane', paneId: '%2' }],
        },
        { type: 'pane', paneId: '%3' },
      ],
    };
    const f2 = makeSessionFixture();
    const session2 = new SeamWindowSession(f2.win, {
      container: f2.host,
      target: baseTarget,
      stageMode: 'cockpit',
      stageGroup: nestedB,
      stageGroups: [{ id: 'g-nested-b', root: nestedB, activePaneId: '%3' }],
      activeStageGroupId: 'g-nested-b',
      hasSavedStageView: true,
    });
    await session2.ready;
    const socket2 = f2.sockets[0];
    emitReady(socket2, { parkedStage: true });
    emitC2Layout(socket2, { stagePaneIds: ['%3'], activePaneId: '%3' });
    const opsB = socket2.sent.filter((m) => m.type === 'stage-switch' || m.type === 'stage-join' || m.type === 'evacuate-offstage');
    expect(opsB).toEqual([
      { type: 'stage-join', paneId: '%1', anchorPaneId: '%3', direction: 'vertical', before: true },
      { type: 'stage-join', paneId: '%2', anchorPaneId: '%1', direction: 'horizontal' },
    ]);

    session2.dispose();
    f2.close();
  });

  it('recovers physical topology mismatch (row on @0 vs col stageGroup) by evacuating to seed and rejoining vertically without looping', async () => {
    const colGroup = {
      type: 'split',
      dir: 'col',
      ratios: [0.5, 0.5],
      children: [{ type: 'pane', paneId: '%1' }, { type: 'pane', paneId: '%2' }],
    };
    const f = makeSessionFixture();
    const session = new SeamWindowSession(f.win, {
      container: f.host,
      target: baseTarget,
      stageMode: 'cockpit',
      stageGroup: colGroup,
      stageGroups: [{ id: 'g-col', root: colGroup, activePaneId: '%1' }],
      activeStageGroupId: 'g-col',
      hasSavedStageView: true,
    });
    await session.ready;
    const socket = f.sockets[0];

    emitReady(socket, { parkedStage: true });
    // Physical @0 has [%1, %2] in a ROW split (mismatching desired COL split!)
    const rowTree = {
      type: 'split',
      dir: 'row',
      width: 148,
      height: 40,
      children: [
        { type: 'pane', paneId: '%1', x: 0, y: 0, width: 74, height: 40 },
        { type: 'pane', paneId: '%2', x: 75, y: 0, width: 73, height: 40 },
      ],
    };
    emitC2Layout(socket, { stagePaneIds: ['%1', '%2'], activePaneId: '%1', tree: rowTree });
    for (const id of ['%1', '%2', '%3']) {
      socket.onmessage({ data: encodeSnapshotBinary({ paneId: id, seq: 1, cols: 74, rows: 40, text: id }) });
    }

    const repairOps = socket.sent.filter((m) => m.type === 'stage-switch' || m.type === 'stage-join' || m.type === 'evacuate-offstage');
    expect(repairOps).toEqual([
      { type: 'evacuate-offstage', keepPaneIds: ['%1'] },
      { type: 'stage-join', paneId: '%2', anchorPaneId: '%1', direction: 'vertical' },
    ]);

    // Server confirms vertical layout with slightly uneven ratio -> NO further evacuate/join loop!
    socket.sent.length = 0;
    const colTree = {
      type: 'split',
      dir: 'col',
      width: 148,
      height: 40,
      children: [
        { type: 'pane', paneId: '%1', x: 0, y: 0, width: 148, height: 18 },
        { type: 'pane', paneId: '%2', x: 0, y: 19, width: 148, height: 21 },
      ],
    };
    emitC2Layout(socket, { stagePaneIds: ['%1', '%2'], activePaneId: '%1', tree: colTree });
    emitC2Layout(socket, { stagePaneIds: ['%1', '%2'], activePaneId: '%1', tree: colTree });
    expect(socket.sent.filter((m) => m.type === 'stage-switch' || m.type === 'stage-join' || m.type === 'evacuate-offstage')).toEqual([]);

    session.dispose();
    f.close();
  });

  it('cold-entry with single initialPaneId belonging to a 2-pane col group restores BOTH panes via _applyLayout and _becameReady (never solo stageSwitch)', async () => {
    const colGroup = {
      type: 'split',
      dir: 'col',
      ratios: [0.5, 0.5],
      children: [{ type: 'pane', paneId: '%2' }, { type: 'pane', paneId: '%3' }],
    };

    // Case 1: first layout arrives while connecting (`serverReady: true`), clicking parked bottom pane %3 while %2 is on @0
    const f1 = makeSessionFixture();
    const s1 = new SeamWindowSession(f1.win, {
      container: f1.host,
      target: baseTarget,
      initialPaneId: '%3',
      stageMode: 'cockpit',
      stageGroup: colGroup,
      stageGroups: [{ id: 'g-col', root: colGroup, activePaneId: '%2' }],
      activeStageGroupId: 'g-col',
      hasSavedStageView: true,
    });
    await s1.ready;
    const sock1 = f1.sockets[0];
    emitReady(sock1, { parkedStage: true });
    emitC2Layout(sock1, { stagePaneIds: ['%2'], activePaneId: '%2' });
    for (const id of ['%1', '%2', '%3']) {
      sock1.onmessage({ data: encodeSnapshotBinary({ paneId: id, seq: 1, cols: 148, rows: 40, text: id }) });
    }
    const ops1 = sock1.sent.filter((m) => m.type === 'stage-switch' || m.type === 'stage-join' || m.type === 'evacuate-offstage');
    expect(ops1).toEqual([
      { type: 'stage-join', paneId: '%3', anchorPaneId: '%2', direction: 'vertical' },
    ]);
    expect(ops1.some((m) => m.type === 'stage-switch' && m.paneId === '%3')).toBe(false);
    s1.dispose();
    f1.close();

    // Case 2: _pendingSelectPane resolved inside _becameReady() (e.g. layout arrived before ready, %1 on @0, clicking parked %3 of saved group col([%2, %3]))
    const f2 = makeSessionFixture();
    const s2 = new SeamWindowSession(f2.win, {
      container: f2.host,
      target: baseTarget,
      initialPaneId: '%3',
      stageMode: 'cockpit',
      stageGroup: { type: 'pane', paneId: '%1' },
      stageGroups: [{ id: 'g-col', root: colGroup, activePaneId: '%2' }],
      hasSavedStageView: true,
    });
    await s2.ready;
    const sock2 = f2.sockets[0];
    // Emit layout BEFORE ready so _pendingSelectPane = '%3' defers to _becameReady()
    emitC2Layout(sock2, { stagePaneIds: ['%1'], activePaneId: '%1' });
    emitReady(sock2, { parkedStage: true });
    for (const id of ['%1', '%2', '%3']) {
      sock2.onmessage({ data: encodeSnapshotBinary({ paneId: id, seq: 1, cols: 148, rows: 40, text: id }) });
    }
    const ops2 = sock2.sent.filter((m) => m.type === 'stage-switch' || m.type === 'stage-join' || m.type === 'evacuate-offstage');
    expect(ops2).toEqual([
      { type: 'stage-switch', paneId: '%2' },
      { type: 'stage-join', paneId: '%3', anchorPaneId: '%2', direction: 'vertical' },
    ]);
    expect(ops2.some((m) => m.type === 'stage-switch' && m.paneId === '%3')).toBe(false);
    s2.dispose();
    f2.close();

    // Case 3: post-join layout arrives BEFORE hydration finishes (`status === 'connecting'`) -> defers select-pane %3 to _becameReady() instead of dropping it
    const f3 = makeSessionFixture();
    const s3 = new SeamWindowSession(f3.win, {
      container: f3.host,
      target: baseTarget,
      initialPaneId: '%3',
      stageMode: 'cockpit',
      stageGroup: colGroup,
      stageGroups: [{ id: 'g-col', root: colGroup, activePaneId: '%2' }],
      activeStageGroupId: 'g-col',
      hasSavedStageView: true,
    });
    await s3.ready;
    const sock3 = f3.sockets[0];
    emitReady(sock3, { parkedStage: true });
    // Layout 1 (`connecting`): %2 on @0, %3 parked -> sends stage-join %3 and arms _pendingStageSync(focusPaneId: '%3')
    emitC2Layout(sock3, { stagePaneIds: ['%2'], activePaneId: '%2' });
    expect(s3.status).toBe('connecting');
    // Layout 2 (`connecting`, BEFORE snapshots): server reconciled col([%2, %3]) with activePaneId still '%2'
    const col23Tree = {
      type: 'split',
      dir: 'col',
      width: 148,
      height: 40,
      children: [
        { type: 'pane', paneId: '%2', x: 0, y: 0, width: 148, height: 20 },
        { type: 'pane', paneId: '%3', x: 0, y: 21, width: 148, height: 19 },
      ],
    };
    sock3.sent.length = 0;
    emitC2Layout(sock3, { stagePaneIds: ['%2', '%3'], activePaneId: '%2', tree: col23Tree });
    expect(s3.status).toBe('connecting');
    expect(s3._pendingStageSync).toBeNull();
    expect(s3._pendingSelectPane).toBe('%3');
    expect(s3.activePaneId).toBe('%3');
    // Snapshots hydrate -> _becameReady() transitions to 'live' and sends select-pane '%3'!
    for (const id of ['%1', '%2', '%3']) {
      sock3.onmessage({ data: encodeSnapshotBinary({ paneId: id, seq: 1, cols: 148, rows: 20, text: id }) });
    }
    expect(s3.status).toBe('live');
    expect(sock3.sent).toContainEqual({ type: 'select-pane', paneId: '%3' });
    s3.dispose();
    f3.close();
  });

  it('suppresses premature _scheduleStageSplitPaneSizes during _pendingStageSync and clears _lastStageSplitSizeSig on topoMatched', async () => {
    vi.useFakeTimers();
    const asymmetricCol = {
      type: 'split',
      dir: 'col',
      ratios: [0.3, 0.7],
      children: [{ type: 'pane', paneId: '%1' }, { type: 'pane', paneId: '%2' }],
    };
    const f = makeSessionFixture();
    const session = new SeamWindowSession(f.win, {
      container: f.host,
      target: baseTarget,
      stageMode: 'cockpit',
      stageGroup: asymmetricCol,
      stageGroups: [{ id: 'g-asym', root: asymmetricCol, activePaneId: '%1' }],
      activeStageGroupId: 'g-asym',
      hasSavedStageView: true,
    });
    await session.ready;
    const socket = f.sockets[0];

    emitReady(socket, { parkedStage: true });
    // Start with matching col so session hydrates to live
    const colInitial = {
      type: 'split',
      dir: 'col',
      width: 148,
      height: 40,
      children: [
        { type: 'pane', paneId: '%1', x: 0, y: 0, width: 148, height: 12 },
        { type: 'pane', paneId: '%2', x: 0, y: 13, width: 148, height: 27 },
      ],
    };
    emitC2Layout(socket, {
      stagePaneIds: ['%1', '%2'],
      activePaneId: '%1',
      tree: colInitial,
      panes: [
        { id: '%1', index: 0, logicalOrder: 0, x: 0, y: 0, width: 148, height: 12, active: true, command: 'agy', parked: false, physicalWindowId: '@0' },
        { id: '%2', index: 1, logicalOrder: 1, x: 0, y: 13, width: 148, height: 27, active: false, command: 'claude', parked: false, physicalWindowId: '@0' },
        { id: '%3', index: 2, logicalOrder: 2, x: 0, y: 0, width: 148, height: 40, active: false, command: 'codex', parked: true, physicalWindowId: '@43' },
      ],
    });
    for (const id of ['%1', '%2', '%3']) {
      socket.onmessage({ data: encodeSnapshotBinary({ paneId: id, seq: 1, cols: 148, rows: 20, text: id }) });
    }
    vi.spyOn(session, '_measureStagePaneTargets').mockReturnValue([
      { paneId: '%1', cols: 148, rows: 12 },
      { paneId: '%2', cols: 148, rows: 27 },
    ]);
    // Cache stale _lastStageSplitSizeSig first
    session._lastStageSplitSizeSig = '%1:148x12,%2:148x27';

    // Now physical @0 drifts into a ROW split [%1, %2] (topology mismatch!) -> triggers evacuate + vertical join + _pendingStageSync
    socket.sent.length = 0;
    const rowDrift = {
      type: 'split',
      dir: 'row',
      width: 148,
      height: 40,
      children: [
        { type: 'pane', paneId: '%1', x: 0, y: 0, width: 74, height: 40 },
        { type: 'pane', paneId: '%2', x: 75, y: 0, width: 73, height: 40 },
      ],
    };
    emitC2Layout(socket, {
      stagePaneIds: ['%1', '%2'],
      activePaneId: '%1',
      tree: rowDrift,
      panes: [
        { id: '%1', index: 0, logicalOrder: 0, x: 0, y: 0, width: 74, height: 40, active: true, command: 'agy', parked: false, physicalWindowId: '@0' },
        { id: '%2', index: 1, logicalOrder: 1, x: 75, y: 0, width: 73, height: 40, active: false, command: 'claude', parked: false, physicalWindowId: '@0' },
        { id: '%3', index: 2, logicalOrder: 2, x: 0, y: 0, width: 148, height: 40, active: false, command: 'codex', parked: true, physicalWindowId: '@43' },
      ],
    });
    expect(session._pendingStageSync).not.toBeNull();
    // Advance past 40ms debounce while _pendingStageSync is active -> MUST NOT dispatch premature resize-pane-size!
    await vi.advanceTimersByTimeAsync(100);
    expect(socket.sent.filter((m) => m.type === 'resize-pane-size')).toEqual([]);

    // Rebuilt 50/50 col layout arrives -> topoMatched clears _pendingStageSync AND _lastStageSplitSizeSig so real ratio resize fires!
    socket.sent.length = 0;
    const col5050 = {
      type: 'split',
      dir: 'col',
      width: 148,
      height: 40,
      children: [
        { type: 'pane', paneId: '%1', x: 0, y: 0, width: 148, height: 20 },
        { type: 'pane', paneId: '%2', x: 0, y: 21, width: 148, height: 19 },
      ],
    };
    emitC2Layout(socket, {
      stagePaneIds: ['%1', '%2'],
      activePaneId: '%1',
      tree: col5050,
      panes: [
        { id: '%1', index: 0, logicalOrder: 0, x: 0, y: 0, width: 148, height: 20, active: true, command: 'agy', parked: false, physicalWindowId: '@0' },
        { id: '%2', index: 1, logicalOrder: 1, x: 0, y: 21, width: 148, height: 19, active: false, command: 'claude', parked: false, physicalWindowId: '@0' },
        { id: '%3', index: 2, logicalOrder: 2, x: 0, y: 0, width: 148, height: 40, active: false, command: 'codex', parked: true, physicalWindowId: '@43' },
      ],
    });
    expect(session._pendingStageSync).toBeNull();
    await vi.advanceTimersByTimeAsync(100);
    expect(socket.sent.filter((m) => m.type === 'resize-pane-size')).toEqual([
      { type: 'resize-pane-size', paneId: '%1', rows: 12 },
    ]);

    session.dispose();
    f.close();
  });

  it('warm reveal setParked(false) and setVisible(true) verify parked-stage membership/topology, schedule split sizes when matched, and avoid duplicate ops when pendingRevealSync already ran', async () => {
    const colGroup = {
      type: 'split',
      dir: 'col',
      ratios: [0.5, 0.5],
      children: [{ type: 'pane', paneId: '%1' }, { type: 'pane', paneId: '%2' }],
    };
    const colTree = {
      type: 'split',
      dir: 'col',
      width: 148,
      height: 40,
      children: [
        { type: 'pane', paneId: '%1', x: 0, y: 0, width: 148, height: 20 },
        { type: 'pane', paneId: '%2', x: 0, y: 21, width: 148, height: 19 },
      ],
    };
    const f = makeSessionFixture();
    const session = new SeamWindowSession(f.win, {
      container: f.host,
      target: baseTarget,
      stageMode: 'cockpit',
      stageGroup: colGroup,
      stageGroups: [{ id: 'g-col', root: colGroup, activePaneId: '%1' }],
      activeStageGroupId: 'g-col',
      hasSavedStageView: true,
    });
    await session.ready;
    const socket = f.sockets[0];

    emitReady(socket, { parkedStage: true });
    emitC2Layout(socket, { stagePaneIds: ['%1', '%2'], activePaneId: '%1', tree: colTree });
    for (const id of ['%1', '%2', '%3']) {
      socket.onmessage({ data: encodeSnapshotBinary({ paneId: id, seq: 1, cols: 148, rows: 20, text: id }) });
    }

    // 1. Park -> unpark WITHOUT pendingRevealSync while membership already matches -> schedules _scheduleStageSplitPaneSizes({ immediate: true })
    const splitSizeSpy = vi.spyOn(session, '_scheduleStageSplitPaneSizes');
    session.setParked(true);
    socket.sent.length = 0;
    splitSizeSpy.mockClear();
    session.setParked(false);
    expect(splitSizeSpy).toHaveBeenCalledWith({ immediate: true });
    expect(socket.sent.filter((m) => m.type === 'stage-switch' || m.type === 'stage-join')).toEqual([]);

    // 2. Park -> stage drifted to solo %1 while parked -> setParked(false) repairs via vertical stage-join %2
    session.setParked(true);
    emitC2Layout(socket, { stagePaneIds: ['%1'], activePaneId: '%1' });
    socket.sent.length = 0;
    session.setParked(false);
    expect(socket.sent.filter((m) => m.type === 'stage-switch' || m.type === 'stage-join')).toEqual([
      { type: 'stage-join', paneId: '%2', anchorPaneId: '%1', direction: 'vertical' },
    ]);

    // 3. Park -> pre-select %3 (pendingRevealSync) -> setParked(false) sends stage-switch %3 EXACTLY ONCE (no duplicate storm)
    emitC2Layout(socket, { stagePaneIds: ['%1', '%2'], activePaneId: '%1', tree: colTree });
    session.setParked(true);
    session.selectPane('%3', { animate: false, focusNative: false });
    socket.sent.length = 0;
    session.setParked(false);
    expect(socket.sent.filter((m) => m.type === 'stage-switch' || m.type === 'stage-join')).toEqual([
      { type: 'stage-switch', paneId: '%3' },
    ]);

    // 4. Hide tab -> restore visibility on drifted multi-pane stage -> setVisible(true) repairs membership
    emitC2Layout(socket, { stagePaneIds: ['%3'], activePaneId: '%3' });
    session.selectPane('%1');
    emitC2Layout(socket, { stagePaneIds: ['%1', '%2'], activePaneId: '%1', tree: colTree });
    session.setVisible(false);
    emitC2Layout(socket, { stagePaneIds: ['%1'], activePaneId: '%1' });
    socket.sent.length = 0;
    session.setVisible(true);
    expect(socket.sent.filter((m) => m.type === 'stage-switch' || m.type === 'stage-join')).toEqual([
      { type: 'stage-join', paneId: '%2', anchorPaneId: '%1', direction: 'vertical' },
    ]);

    session.dispose();
    f.close();
  });
});
