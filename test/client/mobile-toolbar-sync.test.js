import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const appSource = readFileSync('plugins/ui/client/js/app.js', 'utf8');
const mobileUiSource = readFileSync('plugins/ui/client/js/mobile-ui.js', 'utf8');
const mobileCss = readFileSync('plugins/ui/client/css/mobile.css', 'utf8');
const mobileTerminalCss = readFileSync('plugins/terminal/client/css/mobile-terminal.css', 'utf8');
const terminalSource = readFileSync('plugins/terminal/client/js/terminal.js', 'utf8');
const sceneSource = readFileSync('plugins/keypad/client/js/fab-scene.js', 'utf8');
const heatSource = readFileSync('plugins/keypad/client/js/fab-heat.js', 'utf8');
const drawerSource = readFileSync('plugins/keypad/client/js/fab-drawer.js', 'utf8');

const cleanups = [];
afterEach(() => {
  vi.useRealTimers();
  while (cleanups.length) {
    try { cleanups.pop()(); } catch {}
  }
});

function createPointerLikeEvent(win, type, props = {}) {
  const ev = new win.Event(type, { bubbles: true, cancelable: true });
  for (const [k, v] of Object.entries(props)) {
    Object.defineProperty(ev, k, { value: v, configurable: true });
  }
  return ev;
}

function bootLegacyDeck({ panes = [{ id: '%1', command: 'zsh' }, { id: '%2', command: 'nvim' }], currentPane = '%1', serverId = 'local', withDrawerStub = false } = {}) {
  const dom = new JSDOM('<div class="terminal-view" id="host"></div><nav class="mobile-dock"></nav>', {
    url: 'http://localhost/',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const win = dom.window;
  cleanups.push(() => dom.window.close());

  win.innerWidth = 360;
  win.localStorage.setItem('fab-discover-v1', '1');
  win.localStorage.setItem('fab-builtin-seeded-v1', '1');

  win.eval(sceneSource);
  win.eval(heatSource);
  if (!withDrawerStub) {
    win.eval(drawerSource);
  }

  const sent = [];
  const ws = { readyState: 1, send: vi.fn((raw) => sent.push(JSON.parse(raw).data)) };
  const textarea = win.document.createElement('textarea');
  textarea.className = 'xterm-helper-textarea';
  const host = win.document.getElementById('host');
  host.appendChild(textarea);

  const term = {
    textarea,
    options: {},
    modes: { applicationCursorKeysMode: false },
    focus: vi.fn(() => textarea.focus()),
    paste: vi.fn((txt) => sent.push(txt)),
    dispose: vi.fn(),
  };

  win.state = { currentPane, panes };
  win.terminalState = { ws, term, termContainer: host };
  win.TerminalTarget = { serverId, hasNode: () => true };
  win.Api = { activeServerId: () => serverId, activeUrl: (p) => p };
  win._syncTerminalSize = vi.fn();
  win._showToast = vi.fn();
  win._copyToClipboard = vi.fn();

  const fabCode = terminalSource.slice(
    terminalSource.indexOf('function _sendTermData'),
    terminalSource.indexOf('// === Terminal State ==='),
  );
  win.eval(fabCode);

  return { dom, win, host, textarea, term, ws, sent };
}

describe('pane-cmd WS isolation in app.js', () => {
  it('updates _paneSceneMap and dispatches pane-cmd-changed without hijacking _fabDrawerInstance', () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://localhost/',
      runScripts: 'outside-only',
    });
    const win = dom.window;
    cleanups.push(() => dom.window.close());

    const statusStart = appSource.indexOf('class StatusSocket {');
    const statusEnd = appSource.indexOf('// === Init ===');

    const setSceneSpy = vi.fn();
    win._fabDrawerInstance = { setScene: setSceneSpy };
    win.FabScene = {
      loadScenes: () => [{ id: 'vim', detect: ['nvim'] }, { id: 'terminal', detect: [] }],
      matchScene: (cmd) => (String(cmd).includes('nvim') ? 'vim' : 'terminal'),
    };
    const fakeWs = {};
    win.WebSocket = class {
      constructor() { return fakeWs; }
    };
    win.Api = { activeServerId: () => 'srv-a', activeUrl: (p) => p };
    win.Auth = { wsTokenParam: () => '' };
    win.MobileUI = { isMobile: () => true };

    const StatusSocket = new Function(
      'window', 'document', 'location', 'FabScene', 'MobileUI', 'Api', 'Auth', 'WebSocket', 'CustomEvent',
      appSource.slice(statusStart, statusEnd) + '; return StatusSocket;',
    )(win, win.document, win.location, win.FabScene, win.MobileUI, win.Api, win.Auth, win.WebSocket, win.CustomEvent);

    const events = [];
    win.addEventListener('pane-cmd-changed', (e) => events.push(e.detail));

    const sock = new StatusSocket();
    sock.connect();
    fakeWs.onmessage({ data: JSON.stringify({ type: 'pane-cmd', paneId: '%9', cmd: 'nvim' }) });

    expect(win._paneSceneMap['%9']).toBe('vim');
    expect(setSceneSpy).not.toHaveBeenCalled();
    expect(events).toEqual([{ serverId: 'srv-a', paneId: '%9', cmd: 'nvim', sceneId: 'vim' }]);
  });
});

describe('mobile-ui.js baseline recalibration & viewport event', () => {
  it('recalibrates expandedHeight when idle and dispatches anymux:mobile-viewport-changed', () => {
    const dom = new JSDOM('<textarea></textarea><button>btn</button>', {
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const win = dom.window;
    cleanups.push(() => dom.window.close());

    // Simulate opening page with IME already shrinking Android WebView height
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    Object.defineProperty(win, 'innerHeight', { value: 420, configurable: true });
    const viewport = new win.EventTarget();
    viewport.height = 420;
    viewport.offsetTop = 0;
    win.visualViewport = viewport;

    win.eval(mobileUiSource);
    const changes = [];
    win.addEventListener('anymux:mobile-viewport-changed', (e) => changes.push(e.detail));

    // IME closes while idle -> expandedHeight recalibrates up to 844
    Object.defineProperty(win, 'innerHeight', { value: 844, configurable: true });
    viewport.height = 844;
    viewport.dispatchEvent(new win.Event('resize'));
    expect(changes.at(-1)).toEqual({
      mobile: true,
      keyboardOpen: false,
      viewportHeight: 844,
      viewportTop: 0,
      expandedHeight: 844,
    });

    // Focus textarea and reopen IME -> keyboardOpen becomes true cleanly
    win.document.querySelector('textarea').focus();
    viewport.height = 420;
    viewport.dispatchEvent(new win.Event('resize'));
    expect(win.document.documentElement.classList.contains('mobile-keyboard-open')).toBe(true);
    expect(changes.at(-1)).toEqual({
      mobile: true,
      keyboardOpen: true,
      viewportHeight: 420,
      viewportTop: 0,
      expandedHeight: 844,
    });

    // Pure scroll (offsetTop change) with same keyboardOpen/viewportHeight does not emit duplicate event
    const countBeforeScroll = changes.length;
    viewport.offsetTop = 10;
    viewport.dispatchEvent(new win.Event('scroll'));
    expect(changes.length).toBe(countBeforeScroll);
  });

  it('recovers from rotating while IME is open once IME closes', () => {
    const dom = new JSDOM('<textarea></textarea><button>btn</button>', {
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const win = dom.window;
    cleanups.push(() => dom.window.close());

    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    Object.defineProperty(win, 'innerHeight', { value: 844, configurable: true });
    const media = { matches: false };
    win.matchMedia = () => media;
    const viewport = new win.EventTarget();
    viewport.height = 844;
    viewport.offsetTop = 0;
    win.visualViewport = viewport;

    win.eval(mobileUiSource);
    win.document.querySelector('textarea').focus();
    viewport.height = 420;
    viewport.dispatchEvent(new win.Event('resize'));
    expect(win.document.documentElement.classList.contains('mobile-keyboard-open')).toBe(true);

    // Rotate while IME stays open (shorter landscape IME height 230px)
    Object.defineProperty(win, 'innerWidth', { value: 844, configurable: true });
    Object.defineProperty(win, 'innerHeight', { value: 230, configurable: true });
    media.matches = true;
    viewport.height = 230;
    win.MobileUI.syncViewport();

    // IME closes in landscape -> baseline rises to 390
    Object.defineProperty(win, 'innerHeight', { value: 390, configurable: true });
    viewport.height = 390;
    win.MobileUI.syncViewport();
    expect(win.document.documentElement.classList.contains('mobile-keyboard-open')).toBe(false);

    // Next IME open in landscape detects keyboardOpen = true properly
    Object.defineProperty(win, 'innerHeight', { value: 230, configurable: true });
    viewport.height = 230;
    win.MobileUI.syncViewport();
    expect(win.document.documentElement.classList.contains('mobile-keyboard-open')).toBe(true);
  });
});

describe('legacy terminal mobile toolbar parity & active-pane sync', () => {
  it('renders 3 snap pages of quick keys with tabindex=-1 and mousedown preventDefault', () => {
    const { win, host, textarea } = bootLegacyDeck();
    const cleanup = win._createFabPanel(host);
    cleanups.push(cleanup);

    const pages = host.querySelectorAll('.mobile-terminal-quick-keys .mobile-key-page');
    expect(pages).toHaveLength(3);
    const keyIds = [...host.querySelectorAll('.mobile-terminal-quick-keys button')].map((b) => b.getAttribute('data-terminal-key'));
    expect(keyIds).toEqual([
      'esc', 'tab', 'ctrl-mod', 'alt-mod', 'enter',
      'shift-mod', 'ctrl-c', 'ctrl-l', 'backspace', 'paste',
      'left', 'down', 'up', 'right', 'ctx',
    ]);
    expect(host.querySelectorAll('.mobile-quick-dot')).toHaveLength(3);

    textarea.focus();
    for (const btn of host.querySelectorAll('.mobile-terminal-controls button')) {
      expect(btn.tabIndex).toBe(-1);
      const md = new win.MouseEvent('mousedown', { bubbles: true, cancelable: true });
      btn.dispatchEvent(md);
      expect(md.defaultPrevented).toBe(true);
    }
    expect(win.document.activeElement).toBe(textarea);
  });

  it('supports Termux-style flick-up popups, 120ms Escx2 spacing, and DECCKM-aware arrows with hold-repeat & scroll-cancel', () => {
    vi.useFakeTimers();
    const { win, host, term, sent } = bootLegacyDeck();
    const cleanup = win._createFabPanel(host);
    cleanups.push(cleanup);

    const escBtn = host.querySelector('[data-terminal-key="esc"]');
    escBtn.dispatchEvent(createPointerLikeEvent(win, 'pointerdown', { pointerId: 1, clientX: 20, clientY: 100 }));
    escBtn.dispatchEvent(createPointerLikeEvent(win, 'pointermove', { pointerId: 1, clientX: 20, clientY: 78 }));
    const preview = host.querySelector('.mobile-flick-preview');
    expect(preview).not.toBeNull();
    expect(preview.classList.contains('show')).toBe(true);
    expect(preview.textContent).toBe('Esc×2');
    escBtn.dispatchEvent(createPointerLikeEvent(win, 'pointerup', { pointerId: 1, clientX: 20, clientY: 78 }));
    expect(preview.classList.contains('show')).toBe(false);
    expect(sent).toEqual(['\x1b']);
    vi.advanceTimersByTime(125);
    expect(sent).toEqual(['\x1b', '\x1b']);

    // Tab flick-up sends Shift+Tab
    sent.length = 0;
    const tabBtn = host.querySelector('[data-terminal-key="tab"]');
    tabBtn.dispatchEvent(createPointerLikeEvent(win, 'pointerdown', { pointerId: 2, clientX: 50, clientY: 100 }));
    tabBtn.dispatchEvent(createPointerLikeEvent(win, 'pointermove', { pointerId: 2, clientX: 50, clientY: 75 }));
    tabBtn.dispatchEvent(createPointerLikeEvent(win, 'pointerup', { pointerId: 2, clientX: 50, clientY: 75 }));
    expect(sent).toEqual(['\x1b[Z']);

    // Hold-repeat on up arrow (DECCKM enabled -> \x1bOA)
    sent.length = 0;
    term.modes.applicationCursorKeysMode = true;
    const upBtn = host.querySelector('[data-terminal-key="up"]');
    upBtn.dispatchEvent(createPointerLikeEvent(win, 'pointerdown', { pointerId: 3, clientX: 100, clientY: 100 }));
    vi.advanceTimersByTime(450);
    upBtn.dispatchEvent(createPointerLikeEvent(win, 'pointerup', { pointerId: 3, clientX: 100, clientY: 100 }));
    expect(sent.length).toBeGreaterThanOrEqual(3);
    expect(sent.every((s) => s === '\x1bOA')).toBe(true);

    // Horizontal swipe (>10px) cancels hold-repeat and suppresses tap
    sent.length = 0;
    upBtn.dispatchEvent(createPointerLikeEvent(win, 'pointerdown', { pointerId: 4, clientX: 100, clientY: 100 }));
    upBtn.dispatchEvent(createPointerLikeEvent(win, 'pointermove', { pointerId: 4, clientX: 118, clientY: 100 }));
    vi.advanceTimersByTime(450);
    upBtn.dispatchEvent(createPointerLikeEvent(win, 'pointerup', { pointerId: 4, clientX: 118, clientY: 100 }));
    expect(sent).toEqual([]);
  });

  it('supports 3-state sticky modifiers (once + double-tap locked) synced with FabDrawer', () => {
    vi.useFakeTimers();
    const { win, host, sent } = bootLegacyDeck({ withDrawerStub: true });
    let capturedOpts = null;
    const syncStickyModifiers = vi.fn();
    win.FabDrawer = {
      mount: vi.fn((_el, opts) => {
        capturedOpts = opts;
        return {
          setScene: vi.fn(),
          setPaneKey: vi.fn(),
          syncStickyModifiers,
          destroy: vi.fn(),
        };
      }),
    };

    const cleanup = win._createFabPanel(host);
    cleanups.push(cleanup);
    host.querySelector('.fab-tool').click();

    expect(capturedOpts.paneKey).toBe('local:%1');
    expect(typeof capturedOpts.getStickyModifiers).toBe('function');
    expect(typeof capturedOpts.onToggleModifier).toBe('function');

    const ctrlBtn = host.querySelector('[data-terminal-key="ctrl-mod"]');
    const shiftBtn = host.querySelector('[data-terminal-key="shift-mod"]');
    const upBtn = host.querySelector('[data-terminal-key="up"]');
    const tabBtn = host.querySelector('[data-terminal-key="tab"]');

    // Single tap Shift -> once -> Shift+Tab sends \x1b[Z and disarms
    shiftBtn.click();
    expect(shiftBtn.classList.contains('is-active')).toBe(true);
    expect(shiftBtn.classList.contains('is-locked')).toBe(false);
    expect(syncStickyModifiers).toHaveBeenLastCalledWith({ ctrl: 'off', alt: 'off', shift: 'once' });
    tabBtn.click();
    expect(sent.at(-1)).toBe('\x1b[Z');
    expect(shiftBtn.classList.contains('is-active')).toBe(false);

    // Double-tap Ctrl within 350ms -> locked -> multiple arrow keys stay Ctrl-modified
    ctrlBtn.click();
    vi.advanceTimersByTime(120);
    ctrlBtn.click();
    expect(ctrlBtn.classList.contains('is-active')).toBe(true);
    expect(ctrlBtn.classList.contains('is-locked')).toBe(true);
    expect(syncStickyModifiers).toHaveBeenLastCalledWith({ ctrl: 'locked', alt: 'off', shift: 'off' });

    upBtn.click();
    upBtn.click();
    expect(sent.slice(-2)).toEqual(['\x1b[1;5A', '\x1b[1;5A']);
    expect(ctrlBtn.classList.contains('is-locked')).toBe(true);

    // Drawer onToggleModifier can disarm Ctrl
    capturedOpts.onToggleModifier('ctrl', 'off');
    expect(ctrlBtn.classList.contains('is-locked')).toBe(false);
    expect(ctrlBtn.classList.contains('is-active')).toBe(false);
  });

  it('provides fallback paste sheet when clipboard read fails or is empty and swaps keyboard/dismiss buttons cleanly', async () => {
    const { win, host, textarea, term, sent } = bootLegacyDeck();
    Object.defineProperty(win.navigator, 'clipboard', {
      value: { readText: vi.fn().mockRejectedValue(new Error('denied')) },
      configurable: true,
    });
    const cleanup = win._createFabPanel(host);
    cleanups.push(cleanup);

    // Clicking paste opens fallback paste sheet
    host.querySelector('[data-terminal-key="paste"]').click();
    await vi.waitFor(() => expect(win.document.querySelector('.mobile-paste-sheet')).not.toBeNull());
    const pasteTa = win.document.querySelector('.mobile-paste-textarea');
    pasteTa.value = 'echo hello';
    win.document.querySelector('.mobile-paste-send').click();
    expect(term.paste).toHaveBeenCalledWith('echo hello');
    expect(sent).toContain('echo hello');
    expect(win.document.querySelector('.mobile-paste-sheet')).toBeNull();

    // Keyboard button removes inputmode=none and focuses synchronously; dismiss button locks inputmode=none and blurs
    textarea.setAttribute('inputmode', 'none');
    host.querySelector('.mobile-terminal-keyboard').click();
    expect(textarea.hasAttribute('inputmode')).toBe(false);
    expect(win.document.activeElement).toBe(textarea);

    host.querySelector('.wb-mobile-kbd-dismiss').click();
    expect(textarea.getAttribute('inputmode')).toBe('none');
    expect(win.document.activeElement).not.toBe(textarea);
  });

  it('isolates pane-cmd-changed & agent-status-changed to the active pane and cleans up listeners', () => {
    const { win, host } = bootLegacyDeck({ withDrawerStub: true });
    const setScene = vi.fn();
    const setPaneKey = vi.fn();
    const resolveScene = vi.fn((ctx) => {
      if (ctx.agentInfo?.agentType === 'claude') return { sceneId: 'claude', source: 'agent', pinned: false };
      if (String(ctx.command || '').includes('nvim')) return { sceneId: 'vim', source: 'command', pinned: false };
      return { sceneId: 'terminal', source: 'fallback', pinned: false };
    });
    win.FabScene = {
      loadScenes: () => [{ id: 'terminal' }, { id: 'vim' }, { id: 'claude' }],
      matchScene: (cmd) => (String(cmd).includes('nvim') ? 'vim' : 'terminal'),
      resolveScene,
    };
    win.FabDrawer = {
      mount: vi.fn(() => ({ setScene, setPaneKey, syncStickyModifiers: vi.fn(), destroy: vi.fn() })),
    };
    let activeAgent = null;
    win.AgentStatus = {
      getPane: (sid, pid) => (sid === 'local' && pid === '%1' ? activeAgent : null),
    };

    const cleanup = win._createFabPanel(host);
    cleanups.push(cleanup);
    host.querySelector('.fab-tool').click();
    setScene.mockClear();

    // Background pane %2 update must NOT hijack active pane %1
    win.dispatchEvent(new win.CustomEvent('pane-cmd-changed', { detail: { serverId: 'local', paneId: '%2', cmd: 'nvim', sceneId: 'vim' } }));
    expect(setScene).not.toHaveBeenCalled();

    // Cross-server %1 update must NOT hijack local %1
    win.dispatchEvent(new win.CustomEvent('pane-cmd-changed', { detail: { serverId: 'remote', paneId: '%1', cmd: 'nvim', sceneId: 'vim' } }));
    expect(setScene).not.toHaveBeenCalled();

    // Active pane %1 update calls resolveScene + setScene(..., { auto: true })
    win.dispatchEvent(new win.CustomEvent('pane-cmd-changed', { detail: { serverId: 'local', paneId: '%1', cmd: 'nvim', sceneId: 'vim' } }));
    expect(resolveScene).toHaveBeenCalled();
    expect(setScene).toHaveBeenLastCalledWith('vim', { auto: true });

    // Background agent-status-changed ignored; active pane agent-status-changed updates scene
    setScene.mockClear();
    win.dispatchEvent(new win.CustomEvent('agent-status-changed', { detail: { serverId: 'local', paneId: '%2' } }));
    expect(setScene).not.toHaveBeenCalled();

    activeAgent = { agentType: 'claude', status: 'working' };
    win.dispatchEvent(new win.CustomEvent('agent-status-changed'));
    expect(setScene).toHaveBeenLastCalledWith('claude', { auto: true });

    // Cleanup removes listeners cleanly
    setScene.mockClear();
    cleanup();
    win.dispatchEvent(new win.CustomEvent('pane-cmd-changed', { detail: { serverId: 'local', paneId: '%1', cmd: 'vim', sceneId: 'vim' } }));
    win.dispatchEvent(new win.CustomEvent('agent-status-changed'));
    expect(setScene).not.toHaveBeenCalled();
  });

  it('preserves 8fb844e Android IME enterkeyhint="enter" and beforeinput normalization in terminal.js', () => {
    expect(terminalSource).toContain("term.textarea.setAttribute('enterkeyhint', 'enter');");
    expect(terminalSource).toContain("e.inputType === 'insertLineBreak'");
    expect(terminalSource).toContain("term._core.coreService.triggerDataEvent('\\r', true)");
  });
});

describe('mobile.css & mobile-terminal.css layout, touch targets, shadow, and glass rules', () => {
  it('keeps >=44px touch targets at <=420px in mobile.css', () => {
    const narrowBlock = mobileCss.slice(mobileCss.indexOf('@media (max-width:420px)'));
    expect(narrowBlock).toMatch(/\.mobile-header-action[\s\S]*?\.terminal-refresh-btn[\s\S]*?\.wb-actions-mobile \.wb-icon-button\s*\{[^}]*min-width:\s*44px;\s*min-height:\s*44px/);
    expect(narrowBlock).not.toContain('min-width:36px');
    expect(narrowBlock).toMatch(/\.mobile-title\s*\{[^}]*flex:\s*1 1 0;\s*min-width:\s*0/);
  });

  it('fixes tools height, light-mode sheet shadow, glass transparency, and keyboard swap in mobile-terminal.css', () => {
    expect(mobileTerminalCss).toContain('--mobile-tools-height: min(42dvh, 356px);');
    expect(mobileTerminalCss).toMatch(/@media[\s\S]*\(pointer:\s*coarse\)\s*and\s*\(max-height:\s*560px\)[\s\S]*--mobile-tools-height:\s*min\(62dvh,\s*280px\)/);
    expect(mobileTerminalCss).toContain('box-shadow: var(--ui-shadow-sheet, 0 -10px 32px rgba(0, 0, 0, 0.28));');
    expect(mobileTerminalCss).not.toContain('color-mix(in srgb, var(--workspace-bg, var(--bg-primary)) 36%');
    expect(mobileTerminalCss).toContain('html[data-wallpaper-active] .mobile-terminal-controls');
    expect(mobileTerminalCss).toContain('html[data-wallpaper-active] .fab-drawer-mount > .fab-drawer');
    expect(mobileTerminalCss).toContain('html[data-native-transparency] .mobile-terminal-controls');
    expect(mobileTerminalCss).toContain('html[data-native-transparency] .fab-drawer-mount > .fab-drawer');
    expect(mobileTerminalCss).toContain('@media (prefers-reduced-transparency: reduce)');
    expect(mobileTerminalCss).toMatch(/html\.mobile-keyboard-open \.mobile-terminal-controls\s*\{\s*padding-bottom:\s*3px;/);
    expect(mobileTerminalCss).toMatch(/html\.mobile-keyboard-open \.mobile-terminal-controls \.mobile-terminal-keyboard\s*\{\s*display:\s*none;/);
    expect(mobileTerminalCss).toMatch(/html\.mobile-keyboard-open \.mobile-terminal-controls \.wb-mobile-kbd-dismiss\s*\{\s*display:\s*inline-flex;/);
    // Must not clobber keypad.css Phase-2 drawer rules loaded earlier (order 50.3 < 54)
    expect(mobileTerminalCss).not.toContain('.fab-drawer button:active');
    expect(mobileTerminalCss).not.toContain('.fab-drawer-header .scene-inline');
    expect(mobileTerminalCss).not.toContain('.fab-drawer-body .fab-section:first-child .fab-fixture-wrap');
  });

  it('syncs contextual key on drawer manual scene change / pin and suppresses delayed browser click after pointerup', async () => {
    vi.useFakeTimers();
    const { win, host, sent } = bootLegacyDeck();
    const cleanup = win._createFabPanel(host);
    cleanups.push(cleanup);

    // Real touch tap fires pointerdown -> pointerup -> click (~20ms later): must fire Esc only once
    const escBtn = host.querySelector('[data-terminal-key="esc"]');
    escBtn.dispatchEvent(createPointerLikeEvent(win, 'pointerdown', { pointerId: 11, clientX: 20, clientY: 100 }));
    escBtn.dispatchEvent(createPointerLikeEvent(win, 'pointerup', { pointerId: 11, clientX: 20, clientY: 100 }));
    await vi.advanceTimersByTimeAsync(20);
    escBtn.click();
    expect(sent).toEqual(['\x1b']);

    // Manual scene switch and pin in FabDrawer updates contextual key in Legacy Terminal immediately
    host.querySelector('.fab-tool').click();
    host.querySelector('.scene-inline').click();
    const vimOption = [...host.querySelectorAll('.fab-override-grid .mitem')].find((b) => b.textContent.includes('Vim'));
    vimOption.click();
    expect(host.querySelector('[data-terminal-key="ctx"] .mobile-key-label').textContent).toBe(':');

    // Pinning keeps scene across auto updates; unpinning reverts to active pane command
    host.querySelector('.scene-inline').click();
    host.querySelector('.mitem.pin-toggle').click();
    expect(win.FabScene.getPinnedScene('local:%1')).toBe('vim');
    win.dispatchEvent(new win.CustomEvent('pane-cmd-changed', { detail: { serverId: 'local', paneId: '%1', cmd: 'zsh' } }));
    expect(host.querySelector('[data-terminal-key="ctx"] .mobile-key-label').textContent).toBe(':');
    host.querySelector('.scene-inline').click();
    host.querySelector('.mitem.pin-toggle').click();
    expect(host.querySelector('[data-terminal-key="ctx"] .mobile-key-label').textContent).toBe('|');

    // Background agent-status-changed tick with unchanged auto-scene must NOT clobber open manual scene choice
    host.querySelector('.scene-inline').click();
    const lazygitOption = [...host.querySelectorAll('.fab-override-grid .mitem')].find((b) => b.textContent.includes('Lazygit'));
    lazygitOption.click();
    expect(host.querySelector('[data-terminal-key="ctx"] .mobile-key-label').textContent).toBe('q');
    expect(win._fabDrawerInstance.getState().currentScene).toBe('lazygit');
    win.dispatchEvent(new win.CustomEvent('agent-status-changed'));
    expect(win._fabDrawerInstance.getState().currentScene).toBe('lazygit');
    expect(host.querySelector('[data-terminal-key="ctx"] .mobile-key-label').textContent).toBe('q');
  });

  it('A-WB-4: closes legacy keypad drawer on external editable focusin, excludes checkbox/fab-form-overlay, and integrates AnymuxMobileOverlay + AnymuxBackStack', async () => {
    const { win, host } = bootLegacyDeck();
    win.MobileUI = { isMobile: () => true };
    win.eval(readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8'));
    const cleanup = win._createFabPanel(host);
    cleanups.push(cleanup);

    const fab = host.querySelector('.fab-tool');

    // Open drawer -> registered in AnymuxMobileOverlay (L2) and AnymuxBackStack (L2)
    fab.click();
    const drawerMount = host.querySelector('#terminal-key-drawer');
    expect(drawerMount.classList.contains('open')).toBe(true);
    expect(win.AnymuxBackStack.has('fab-drawer')).toBe(true);
    expect(win.AnymuxBackStack.top().level).toBe(2);

    // AnymuxBackStack back pops and closes drawer
    expect(win.AnymuxBackStack.handleBack()).toBe(true);
    expect(drawerMount.classList.contains('open')).toBe(false);
    expect(win.AnymuxBackStack.has('fab-drawer')).toBe(false);

    // Sibling L2 overlay mutual exclusion closes drawer
    const siblingClose = vi.fn();
    win.AnymuxMobileOverlay.register('sibling-drawer', { level: 2, isOpen: () => true, close: siblingClose });
    fab.click();
    expect(siblingClose).toHaveBeenCalledOnce();
    expect(drawerMount.classList.contains('open')).toBe(true);

    // Focusing .iq-input or .wb-pane-search-input outside drawer closes drawer
    const iqInput = win.document.createElement('input');
    iqInput.className = 'iq-input';
    win.document.body.append(iqInput);
    iqInput.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true }));
    expect(drawerMount.classList.contains('open')).toBe(false);

    fab.click();
    const searchInput = win.document.createElement('input');
    searchInput.className = 'wb-pane-search-input';
    win.document.body.append(searchInput);
    searchInput.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true }));
    expect(drawerMount.classList.contains('open')).toBe(false);

    // Focusing non-keyboard checkbox or .fab-form-overlay keeps drawer open
    fab.click();
    const checkbox = win.document.createElement('input');
    checkbox.type = 'checkbox';
    win.document.body.append(checkbox);
    checkbox.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true }));
    expect(drawerMount.classList.contains('open')).toBe(true);

    const formOverlay = win.document.createElement('div');
    formOverlay.className = 'fab-form-overlay';
    const formInput = win.document.createElement('input');
    formOverlay.append(formInput);
    win.document.body.append(formOverlay);
    formInput.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true }));
    expect(drawerMount.classList.contains('open')).toBe(true);

    // Cleanup & hashchange close drawer and remove back-stack entry WITHOUT invoking history.back()
    const backSpy = vi.spyOn(win.history, 'back');
    fab.click();
    expect(win.AnymuxBackStack.has('fab-drawer')).toBe(true);
    win.dispatchEvent(new win.HashChangeEvent('hashchange'));
    expect(drawerMount.classList.contains('open')).toBe(false);
    expect(win.AnymuxBackStack.has('fab-drawer')).toBe(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(backSpy).not.toHaveBeenCalled();

    fab.click();
    expect(win.AnymuxBackStack.has('fab-drawer')).toBe(true);
    cleanup();
    expect(win.AnymuxBackStack.has('fab-drawer')).toBe(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(backSpy).not.toHaveBeenCalled();
  });

  it('A-WB-10: applies sticky modifiers on legacy term.onData and activates web links synchronously in touchend', () => {
    const { win, host, term, ws } = bootLegacyDeck();
    const cleanup = win._createFabPanel(host);
    cleanups.push(cleanup);

    let onDataCb = null;
    term.onData = vi.fn((fn) => { onDataCb = fn; return { dispose: vi.fn() }; });
    term._socketListeners = [];
    win.WebSocket = class { constructor() { this.readyState = 1; this.sent = []; } send(d) { this.sent.push(JSON.parse(d)); } close() {} };
    Object.assign(win.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
    win.TerminalTarget.wsUrl = () => 'wss://panel/ws/terminal/%1';
    win.eval(terminalSource.slice(
      terminalSource.indexOf('var TERMINAL_CONNECT_TIMEOUT_MS'),
      terminalSource.indexOf('/** The core slice'),
    ));
    win.eval(terminalSource.slice(
      terminalSource.indexOf('function _syncTerminalSize('),
      terminalSource.indexOf('var terminalState ='),
    ));
    win.eval(terminalSource.slice(
      terminalSource.indexOf('function connectTerminalWs('),
      terminalSource.indexOf('// === Render Terminal View'),
    ));

    const sock = win.connectTerminalWs('%1', term, false);
    sock.readyState = 1;
    const ctrlBtn = host.querySelector('[data-terminal-key="ctrl-mod"]');
    ctrlBtn.click();
    expect(ctrlBtn.classList.contains('is-active')).toBe(true);

    // Typing 'c' through soft keyboard (term.onData) emits \x03 and disarms one-shot Ctrl
    onDataCb('c');
    expect(sock.sent.at(-1)).toEqual({ type: 'input', data: '\x03' });
    expect(ctrlBtn.classList.contains('is-active')).toBe(false);

    // Multi-char paste does not get mangled or consume sticky Ctrl
    ctrlBtn.click();
    onDataCb('git status');
    expect(sock.sent.at(-1)).toEqual({ type: 'input', data: 'git status' });
    expect(ctrlBtn.classList.contains('is-active')).toBe(true);
    expect(ws.readyState).toBe(1);

    // Verify touchend synchronous FilePreview.activateHit branch for tapHit.kind === 'web'
    const touchendSlice = terminalSource.slice(
      terminalSource.indexOf("overlay.addEventListener('touchend', function (e) {"),
      terminalSource.indexOf('// No file path hit'),
    );
    expect(touchendSlice).toContain("if (tapHit.kind === 'web')");
    expect(touchendSlice).toContain('FilePreview.activateHit(tapHit, state.currentPane)');
  });

  it('A-WB-6: resets legacy terminal vpHandler baseline across portrait-to-landscape rotation and orientationchange', () => {
    const source = terminalSource.slice(
      terminalSource.indexOf('  // The shell follows visualViewport height.'),
      terminalSource.indexOf('  // Store references for cleanup'),
    );
    const vpListeners = {};
    const winListeners = {};
    const viewport = {
      height: 844,
      offsetTop: 0,
      scale: 1,
      addEventListener: (t, fn) => { vpListeners[t] = fn; },
    };
    const controls = { getBoundingClientRect: () => ({ height: 60 }) };
    const container = {
      style: {},
      getBoundingClientRect: () => ({ top: 48 }),
      closest: () => ({ querySelector: () => controls }),
    };
    const stubWin = {
      innerWidth: 390,
      innerHeight: 844,
      visualViewport: viewport,
      addEventListener: (t, fn) => { winListeners[t] = fn; },
    };
    const install = new Function('window', 'termContainer', 'term', 'terminalState', 'fitAddon', '_syncTerminalSize', '_isMobileTerminal', 'requestAnimationFrame', source);
    install(stubWin, container, {}, {}, { fit: vi.fn() }, vi.fn(), () => true, (fn) => fn());

    // Portrait keyboard opens -> maxHeight clamped
    viewport.height = 420;
    vpListeners.resize();
    expect(container.style.maxHeight).not.toBe('');

    // Rotate to landscape (844x390) with keyboard closed -> baseline must reset, NOT stay locked at 844!
    stubWin.innerWidth = 844;
    stubWin.innerHeight = 390;
    viewport.height = 390;
    vpListeners.resize();
    expect(container.style.maxHeight).toBe('');

    // Orientationchange also resets baseline
    stubWin.innerWidth = 390;
    stubWin.innerHeight = 844;
    viewport.height = 844;
    winListeners.orientationchange?.();
    expect(container.style.maxHeight).toBe('');
  });

  it('W3-CODEX-L7: legacy terminal overlay tap clears inputmode=none synchronously, reopens keyboard after dismissal, keeps links & focusin sentinel intact', () => {
    const { win, host, textarea, term } = bootLegacyDeck();
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    Object.defineProperty(win, 'innerHeight', { value: 844, configurable: true });
    const viewport = new win.EventTarget();
    viewport.height = 844;
    viewport.offsetTop = 0;
    win.visualViewport = viewport;
    win.eval(mobileUiSource);

    const restoreDraftBeforeFocus = vi.fn();
    term._imeController = { restoreDraftBeforeFocus, resetBuffer: vi.fn() };
    const cleanup = win._createFabPanel(host);
    cleanups.push(cleanup);

    // Mount real legacy overlay touch/click block from terminal.js
    const overlay = win.document.createElement('div');
    overlay.className = 'terminal-touch-overlay';
    host.appendChild(overlay);
    let hitResult = null;
    const activateHit = vi.fn();
    win.FilePreview = {
      hitTest: () => hitResult,
      activateHit,
    };
    win.state.panes = [{ id: '%1', command: 'zsh' }];
    const touchBlock = terminalSource.slice(
      terminalSource.indexOf('  var ts = {'),
      terminalSource.indexOf('  // ResizeObserver for auto-fit'),
    );
    const installOverlay = new Function(
      'overlay', 'term', 'longPress', 'sel', 'FilePreview', 'state',
      'LONG_PRESS_MS', 'LONG_PRESS_MOVE_TOLERANCE', 'FLING_IDLE_CANCEL_MS', 'FLING_START_V',
      '_stopFling', '_enterSelectionMode', '_extendSelection', '_exitSelectionMode',
      '_isMobileTerminal', '_setFontOffset', 'fitAddon', '_syncTerminalSize', 'terminalState',
      '_cellMetrics', '_sendWheelLines', 'vSamples', '_trackVelocity', '_windowVelocity', '_startFling',
      '_touchToCell', '_getLineText', '_resolvePreviewPaneId', 'switchPaneByDirection',
      '_focusLegacyTerminal', 'MOBILE_MIN_FONT_SIZE', 'MOBILE_BASE_FONT_SIZE', 'DESKTOP_BASE_FONT_SIZE',
      touchBlock,
    );
    installOverlay(
      overlay, term, { timer: null, active: false }, { dragging: false }, win.FilePreview, win.state,
      500, 10, 100, 0.08,
      vi.fn(), vi.fn(), vi.fn(), vi.fn(),
      () => true, vi.fn(), { fit: vi.fn() }, vi.fn(), win.terminalState,
      () => ({ w: 8, h: 16 }), vi.fn(() => true), [], vi.fn(), () => 0, vi.fn(),
      () => ({ col: 2, row: 2 }), () => 'https://example.com plain', () => Promise.resolve('%1'), vi.fn(),
      win._focusLegacyTerminal, 11, 13, 14,
    );

    // 1. Dismiss keyboard via system viewport shrink->expand (MobileUI sets inputmode=none)
    textarea.focus();
    viewport.height = 420;
    viewport.dispatchEvent(new win.Event('resize'));
    expect(win.document.documentElement.classList.contains('mobile-keyboard-open')).toBe(true);
    viewport.height = 844;
    viewport.dispatchEvent(new win.Event('resize'));
    expect(textarea.getAttribute('inputmode')).toBe('none');
    expect(win.document.activeElement).not.toBe(textarea);

    // 2. Tap a link -> activates link WITHOUT clearing inputmode=none or focusing textarea
    hitResult = { kind: 'web', href: 'https://example.com' };
    const touchEv = (type, touches, changedTouches = touches) => {
      const ev = new win.Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'touches', { value: touches });
      Object.defineProperty(ev, 'changedTouches', { value: changedTouches });
      return ev;
    };
    overlay.dispatchEvent(touchEv('touchstart', [{ clientX: 20, clientY: 20 }]));
    overlay.dispatchEvent(touchEv('touchend', [], [{ clientX: 20, clientY: 20 }]));
    expect(activateHit).toHaveBeenCalledTimes(1);
    expect(term.focus).not.toHaveBeenCalled();
    expect(textarea.getAttribute('inputmode')).toBe('none');

    // 3. Dismiss via panel button too, open fab-drawer, then tap plain terminal text:
    //    clears inputmode=none, restores draft, calls synchronous term.focus(), and closes drawer via focusin sentinel
    hitResult = null;
    host.querySelector('.wb-mobile-kbd-dismiss').click();
    expect(textarea.getAttribute('inputmode')).toBe('none');
    host.querySelector('.fab-tool').click();
    expect(host.querySelector('#terminal-key-drawer').classList.contains('open')).toBe(true);

    const blurSpy = vi.spyOn(textarea, 'blur');
    term.focus.mockClear();
    restoreDraftBeforeFocus.mockClear();
    overlay.dispatchEvent(touchEv('touchstart', [{ clientX: 80, clientY: 80 }]));
    overlay.dispatchEvent(touchEv('touchend', [], [{ clientX: 80, clientY: 80 }]));
    expect(textarea.hasAttribute('inputmode')).toBe(false);
    expect(restoreDraftBeforeFocus).toHaveBeenCalledOnce();
    expect(term.focus).toHaveBeenCalledTimes(1);
    expect(win.document.activeElement).toBe(textarea);
    expect(host.querySelector('#terminal-key-drawer').classList.contains('open')).toBe(false);

    // Compatibility click follow-up must NOT blur an already-focused textarea before iOS opens IME
    blurSpy.mockClear();
    overlay.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(blurSpy).not.toHaveBeenCalled();
    expect(textarea.hasAttribute('inputmode')).toBe(false);
    expect(win.document.activeElement).toBe(textarea);
  });

  it('W3-CODEX-V13 & W3-CODEX-V24: legacy mobile paste sheet scrolls body above keyboard and controls preserve contrast in glass modes', async () => {
    const { win, host } = bootLegacyDeck();
    Object.defineProperty(win.navigator, 'clipboard', {
      value: { readText: vi.fn().mockRejectedValue(new Error('denied')) },
      configurable: true,
    });
    const cleanup = win._createFabPanel(host);
    cleanups.push(cleanup);

    host.querySelector('[data-terminal-key="paste"]').click();
    await vi.waitFor(() => {
      expect(win.document.querySelector('.mobile-paste-sheet')).not.toBeNull();
    });
    const sheet = win.document.querySelector('.mobile-paste-sheet');
    expect(sheet).not.toBeNull();
    const body = sheet.querySelector('.mobile-paste-body');
    expect(body).not.toBeNull();
    expect(body.querySelector('.mobile-paste-textarea')).not.toBeNull();
    expect(sheet.children[0].classList.contains('mobile-paste-head')).toBe(true);
    expect(sheet.children[1]).toBe(body);
    expect(sheet.children[2].classList.contains('mobile-paste-actions')).toBe(true);

    expect(mobileTerminalCss).toMatch(/\.mobile-paste-overlay\s*\{[^}]*top:\s*var\(--mobile-viewport-top,\s*0px\);[^}]*height:\s*var\(--mobile-viewport-height,\s*100dvh\);/);
    expect(mobileTerminalCss).toMatch(/\.mobile-paste-sheet\s*\{[^}]*max-height:\s*100%;[^}]*overflow:\s*hidden;/);
    expect(mobileTerminalCss).toMatch(/\.mobile-paste-body\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/);
    expect(mobileTerminalCss).toContain('html.mobile-keyboard-open .mobile-paste-sheet');

    // W3-CODEX-V24: wallpaper & native glass contrast floor on .mobile-terminal-controls
    expect(mobileTerminalCss).toMatch(/html\[data-wallpaper-active\] \.mobile-terminal-controls\s*\{[^}]*78%,\s*transparent\)/);
    expect(mobileTerminalCss).toMatch(/html\[data-wallpaper-active\]\[data-color-scheme="light"\] \.mobile-terminal-controls\s*\{[^}]*84%,/);
    expect(mobileTerminalCss).toMatch(/html\[data-native-transparency\] \.mobile-terminal-controls\s*\{[^}]*82%,\s*transparent\)[^}]*backdrop-filter:/);
    expect(mobileTerminalCss).toMatch(/html\[data-native-transparency\]\[data-color-scheme="light"\] \.mobile-terminal-controls\s*\{[^}]*86%,/);
    const reducedStart = mobileTerminalCss.indexOf('@media (prefers-reduced-transparency: reduce)');
    expect(reducedStart).toBeGreaterThan(-1);
    const reducedBlock = mobileTerminalCss.slice(reducedStart);
    expect(reducedBlock).toContain('html[data-wallpaper-active][data-color-scheme="light"] .mobile-terminal-controls');
    expect(reducedBlock).toContain('html[data-native-transparency][data-color-scheme="light"] .mobile-terminal-controls');
  });
});
