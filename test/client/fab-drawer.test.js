import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const sceneSource = readFileSync('plugins/keypad/client/js/fab-scene.js', 'utf8');
const heatSource = readFileSync('plugins/keypad/client/js/fab-heat.js', 'utf8');
const drawerSource = readFileSync('plugins/keypad/client/js/fab-drawer.js', 'utf8');
const terminalSource = readFileSync('plugins/terminal/client/js/terminal.js', 'utf8');
let dom;

function boot() {
  dom = new JSDOM('<div class="terminal-view" id="host"></div>', {
    url: 'http://localhost/', runScripts: 'outside-only',
  });
  const win = dom.window;
  win.innerWidth = 375;
  // Existing users have already run discovery and heat seeding.
  win.localStorage.setItem('fab-discover-v1', '1');
  win.localStorage.setItem('fab-builtin-seeded-v1', '1');
  win.eval(sceneSource);
  win.eval(heatSource);
  win.eval(drawerSource);
  return win;
}

function button(win, label, selector = '.fab-drawer-btn') {
  const found = Array.from(win.document.querySelectorAll(selector))
    .find(el => el.firstChild && el.firstChild.textContent === label);
  expect(found, label).toBeDefined();
  return found;
}

afterEach(() => {
  vi.useRealTimers();
  dom?.window.close();
  dom = null;
});

describe('scene discovery', () => {
  it('asks each server once, merges discovered items into selectable scene entries, and seeds their real IDs', async () => {
    const win = boot();
    win.localStorage.removeItem('fab-discover-v1');
    let serverId = 'box';
    const send = vi.fn();
    const get = vi.fn(() => Promise.resolve({
      terminal: { topFullCommands: [{ command: 'npm test' }] },
      claude: { slashCommands: [{ id: 'review-pr', description: 'Review PR' }] },
      vim: { leaderKey: ' ', customKeymaps: [{ key: '<leader>ff', desc: 'Find' }] },
    }));
    win.Api = {
      activeServerId: () => serverId,
      activeUrl: (path) => '/n/' + serverId + path,
      get,
    };

    const api = win.FabDrawer.mount(win.document.getElementById('host'), { sendKey: send });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(get).toHaveBeenCalledWith('/n/box/api/scene/discover');
    expect(win.localStorage.getItem('fab-discover-v1')).toContain('"at"');
    expect(win.localStorage.getItem('fab-discover-v1')).toContain('"box"');

    // Discovered item is selectable right on the drawer and sends its command
    button(win, 'npm test').click();
    expect(send).toHaveBeenLastCalledWith('npm test\r');

    // Second mount on same server skips fetch
    win.FabDrawer.mount(win.document.getElementById('host'));
    expect(get).toHaveBeenCalledTimes(1);

    // Different server fetches once for that server
    serverId = 'prod';
    api.destroy();
    win.FabDrawer.mount(win.document.getElementById('host'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(get).toHaveBeenCalledWith('/n/prod/api/scene/discover');
    expect(get).toHaveBeenCalledTimes(2);
  });
});

describe('Codex mobile drawer', () => {
  it('selects the active pane in the multi-server shell and sends real input frames', () => {
    const win = boot();
    const send = vi.fn();
    win.state = { currentPane: '%1', panes: [{ id: '%1', command: 'codex' }, { id: '%2', command: 'nvim' }] };
    win.terminalState = { ws: { readyState: 1, send } };
    // Pane ids can overlap across servers: current pane data must take priority.
    win._paneSceneMap = { '%1': 'claude' };
    win._syncTerminalSize = vi.fn();
    const fabCode = terminalSource.slice(terminalSource.indexOf('function _sendTermData'), terminalSource.indexOf('// === Terminal State ==='));
    win.eval(fabCode);
    const host = win.document.getElementById('host');
    win._createFabPanel(host);
    const open = () => host.querySelector('.fab-tool').click();
    open();
    expect(win._fabDrawerInstance.getState().currentScene).toBe('codex');

    for (const [label, data] of [['Tab 排队', '\t'], ['C-r 历史', '\x12'], ['C-o 复制', '\x0f'], ['C-g 编辑', '\x07']]) {
      button(win, label).click();
      expect(send).toHaveBeenLastCalledWith(JSON.stringify({ type: 'input', data }));
    }
    expect(win.document.querySelector('.fab-drawer-mount.open')).not.toBeNull();

    button(win, 'Shift+←').click();
    expect(send).toHaveBeenLastCalledWith(JSON.stringify({ type: 'input', data: '\x1b[1;2D' }));
    expect(host.textContent).not.toContain('Shift+→');
    button(win, '按键', '.fab-drawer-tab').click();
    button(win, 'Shift+←').click();
    expect(send).toHaveBeenLastCalledWith(JSON.stringify({ type: 'input', data: '\x1b[1;2D' }));
    expect(host.textContent).not.toContain('Shift+→');

    host.querySelector('.fab-drawer-close').click();
    win.state.currentPane = '%2';
    open();
    expect(win._fabDrawerInstance.getState().currentScene).toBe('vim');
    host.querySelector('.fab-drawer-close').click();
    win.state.currentPane = '%1';
    win.state.panes[0].command = 'zsh';
    open();
    expect(win._fabDrawerInstance.getState().currentScene).toBe('terminal');
  });

  it('submits slash commands and inserts prefixes without submitting', () => {
    const win = boot();
    const send = vi.fn();
    const api = win.FabDrawer.mount(win.document.getElementById('host'), { sendKey: send });
    api.setScene('codex');
    button(win, 'Slash', '.fab-drawer-tab').click();
    button(win, '/model').click();
    expect(send).toHaveBeenLastCalledWith('/model\r');
    button(win, '/compact').click();
    expect(send).toHaveBeenLastCalledWith('/compact\r');
    button(win, '按键', '.fab-drawer-tab').click();
    button(win, '@ 文件').click();
    expect(send).toHaveBeenLastCalledWith('@');
    button(win, '! 命令').click();
    expect(send).toHaveBeenLastCalledWith('!');
    win.document.querySelector('.scene-inline').click();
    expect(win.document.querySelector('.fab-override-menu').textContent).toContain('Codex');
  });

  it('inherits Codex fixtures and reachable tabs into a persistent custom scene with normalized tab keys', () => {
    const win = boot();
    const api = win.FabDrawer.mount(win.document.getElementById('host'));
    win.document.querySelector('.scene-inline').click();
    win.document.querySelector('.mitem.add').click();
    const form = win.document.querySelector('.fab-form-modal');
    form.querySelector('input').value = 'My Codex';
    const selects = form.querySelectorAll('select');
    selects[0].value = 'codex-set';
    selects[1].value = 'codex';
    form.querySelector('.save').click();

    expect(api.getState().currentScene).toMatch(/^custom-/);
    expect(win.FabScene.loadScenes().find(s => s.id === api.getState().currentScene).name).toBe('My Codex');
    expect(win.FabScene.loadScenes().find(s => s.id === 'codex').builtin).toBe(true);
    button(win, 'C-r 历史');
    button(win, 'Slash', '.fab-drawer-tab').click();
    button(win, '/model');
    button(win, '模板', '.fab-drawer-tab').click();
    button(win, '运行相关测试并修复失败项');

    // Empty fallback scene must use 'commands'/'templates', never 'cmd'/'tpl'
    win.document.querySelector('.scene-inline').click();
    win.document.querySelector('.mitem.add').click();
    const emptyForm = win.document.querySelector('.fab-form-modal');
    emptyForm.querySelector('input').value = 'Blank Scene';
    const emptySelects = emptyForm.querySelectorAll('select');
    emptySelects[0].value = 'none';
    emptySelects[1].value = 'empty';
    emptyForm.querySelector('.save').click();
    const created = win.FabScene.loadScenes().find(s => s.name === 'Blank Scene');
    expect(created.tabs.map(t => t.key)).toEqual(['common', 'keys', 'commands', 'templates']);
    expect(Object.keys(created.defaultItems)).toEqual(['common', 'keys', 'commands', 'templates']);
  });
});

describe('mobile input deck', () => {
  function start() {
    const win = boot();
    const send = vi.fn();
    const dock = win.document.createElement('nav');
    dock.className = 'mobile-dock';
    win.document.body.appendChild(dock);
    const textarea = win.document.createElement('textarea');
    textarea.className = 'xterm-helper-textarea';
    win.document.getElementById('host').appendChild(textarea);
    win.state = { currentPane: '%1', panes: [{ id: '%1', command: 'zsh' }] };
    win.terminalState = { ws: { readyState: 1, send, close: vi.fn() } };
    win._syncTerminalSize = vi.fn();
    const fabCode = terminalSource.slice(terminalSource.indexOf('function _sendTermData'), terminalSource.indexOf('// === Terminal State ==='));
    win.eval(fabCode);
    win.eval(terminalSource.slice(terminalSource.indexOf('function _cleanupTerminalResources('), terminalSource.indexOf('function cleanupTerminal()')));
    const host = win.document.getElementById('host');
    win.terminalState._mobileControlsCleanup = win._createFabPanel(host);
    return { win, host, textarea, send };
  }

  it('keeps semantic input controls in the layout and focuses the keyboard during the click', () => {
    const { win, host, textarea, send } = start();
    const deck = host.querySelector('.mobile-terminal-controls');
    expect(deck.getAttribute('role')).toBe('toolbar');
    expect(host.querySelector('.fab-tool').tagName).toBe('BUTTON');
    deck.querySelector('[data-terminal-key="esc"]').click();
    expect(send).toHaveBeenLastCalledWith(JSON.stringify({ type: 'input', data: '\x1b' }));
    deck.querySelector('[data-terminal-key="tab"]').click();
    expect(send).toHaveBeenLastCalledWith(JSON.stringify({ type: 'input', data: '\t' }));
    expect(win.document.activeElement).not.toBe(textarea);

    const focus = vi.fn(() => textarea.focus());
    win.terminalState.term = { focus, dispose: vi.fn() };
    deck.querySelector('.mobile-terminal-keyboard').click();
    // No timer or promise may move this out of iOS's trusted user gesture.
    expect(focus).toHaveBeenCalledOnce();
    expect(win.document.activeElement).toBe(textarea);
    expect(deck.querySelector('.mobile-terminal-upload')).toBeNull();
    expect(host.querySelector('.fab-drawer-mount')).toBeNull();
  });

  it('keeps key taps open, blurs the keyboard on opening, and closes only on terminal focus or explicit controls', () => {
    const { win, host, textarea, send } = start();
    win.terminalState.term = { focus: () => textarea.focus(), dispose: vi.fn() };
    const tools = host.querySelector('.fab-tool');
    textarea.focus();
    tools.click();
    expect(win.document.activeElement).not.toBe(textarea);
    expect(tools.getAttribute('aria-expanded')).toBe('true');
    expect(host.classList.contains('drawer-pushed')).toBe(true);
    const mount = host.querySelector('.fab-drawer-mount');
    expect(mount.inert).toBe(false);
    expect(win.document.querySelector('.mobile-dock').inert).toBe(true);
    expect(win.document.documentElement.classList.contains('mobile-tools-open')).toBe(true);
    expect(mount.getAttribute('aria-hidden')).toBe('false');
    expect(mount.querySelector('.scene-inline').tagName).toBe('BUTTON');
    const drawerUpload = mount.querySelector('.fab-drawer-upload-btn');
    expect(drawerUpload).not.toBeNull();
    const drawerFileInput = host.querySelector('input[type="file"]');
    const drawerClickSpy = vi.spyOn(drawerFileInput, 'click');
    drawerUpload.click();
    expect(drawerClickSpy).toHaveBeenCalledOnce();
    button(win, '↑').click();
    expect(send).toHaveBeenLastCalledWith(JSON.stringify({ type: 'input', data: '\x1b[A' }));
    expect(mount.classList.contains('open')).toBe(true);
    expect(win.document.activeElement).not.toBe(textarea);

    mount.querySelector('.fab-drawer-kbd-btn').click();
    expect(win.document.activeElement).toBe(textarea);
    expect(mount.classList.contains('open')).toBe(false);
    expect(mount.inert).toBe(true);
    expect(win.document.querySelector('.mobile-dock').inert).toBe(false);
    tools.click();
    textarea.focus();
    expect(mount.classList.contains('open')).toBe(false);
    expect(tools.getAttribute('aria-expanded')).toBe('false');
    tools.click();
    const close = mount.querySelector('.fab-drawer-close');
    close.focus();
    close.click();
    expect(win.document.activeElement).toBe(tools);
  });

  it('destroys any shortcut editor when leaving its terminal', () => {
    const { win, host } = start();
    host.querySelector('.fab-tool').click();
    host.querySelector('.scene-inline').click();
    host.querySelector('.mitem.add').click();
    expect(win.document.querySelector('.fab-form-overlay')).not.toBeNull();
    win._cleanupTerminalResources();
    expect(win.document.querySelector('.fab-form-overlay')).toBeNull();
  });

  it('preserves the deck across pane reconnection and destroys it when leaving the terminal', () => {
    const { win, host } = start();
    host.querySelector('.fab-tool').click();
    const deck = host.querySelector('.mobile-terminal-controls');
    const instance = win._fabDrawerInstance;
    win._cleanupTerminalResources(true);
    expect(host.querySelector('.mobile-terminal-controls')).toBe(deck);
    expect(win._fabDrawerInstance).toBe(instance);
    win._cleanupTerminalResources();
    expect(host.querySelector('.mobile-terminal-controls')).toBeNull();
    expect(host.querySelector('.fab-drawer-mount')).toBeNull();
    expect(host.querySelector('input[type="file"]')).toBeNull();
    expect(host.classList.contains('drawer-pushed')).toBe(false);
    expect(win._fabDrawerInstance).toBeNull();
    expect(win.document.querySelector('.mobile-dock').inert).toBe(false);
    expect(win.document.documentElement.classList.contains('mobile-tools-open')).toBe(false);
    expect(win.terminalState._mobileControlsCleanup).toBeNull();
  });

  it('closes form overlays via Escape or backdrop and uses showConfirm for shortcut deletion', async () => {
    const win = boot();
    const api = win.FabDrawer.mount(win.document.getElementById('host'));
    api.setScene('vim');
    expect(win.document.querySelector('.fab-drawer-btn.red.fab-fixture-wide')).not.toBeNull();

    win.document.querySelector('.scene-inline').click();
    win.document.querySelector('.mitem.add').click();
    const modal = win.document.querySelector('.fab-form-modal');
    expect(modal.getAttribute('role')).toBe('dialog');
    expect(modal.getAttribute('aria-modal')).toBe('true');
    win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(win.document.querySelector('.fab-form-overlay')).toBeNull();

    button(win, '按键', '.fab-drawer-tab').click();
    win.showConfirm = vi.fn().mockResolvedValue(true);
    const keyBtn = button(win, 'i');
    keyBtn.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(win.showConfirm).toHaveBeenCalledOnce();
    api.destroy();
  });
});

describe('upgraded FabDrawer features (pinning, sub-rail, flick-up, DECCKM, 120ms writes, edit mode)', () => {
  it('respects paneKey pinning on setScene(..., { auto: true }) and toggles pin from override menu', () => {
    const win = boot();
    const onScenePinned = vi.fn();
    const api = win.FabDrawer.mount(win.document.getElementById('host'), {
      paneKey: 'box:%9',
      onScenePinned,
    });

    api.setScene('codex', { auto: true });
    expect(api.getState().currentScene).toBe('codex');

    win.document.querySelector('.scene-inline').click();
    win.document.querySelector('.mitem.pin-toggle').click();
    expect(win.FabScene.getPinnedScene('box:%9')).toBe('codex');
    expect(onScenePinned).toHaveBeenLastCalledWith('box:%9', 'codex');

    // Auto update must keep pinned scene
    api.setScene('vim', { auto: true });
    expect(api.getState().currentScene).toBe('codex');

    // Unpin restores auto updates
    win.document.querySelector('.scene-inline').click();
    win.document.querySelector('.mitem.pin-toggle').click();
    expect(win.FabScene.getPinnedScene('box:%9')).toBeNull();
    api.setScene('vim', { auto: true });
    expect(api.getState().currentScene).toBe('vim');

    api.setPaneKey('box:%10');
    expect(api.getState().paneKey).toBe('box:%10');
  });

  it('renders synced modifier & smart sub-rail with 3-state modifiers and permission banner', () => {
    const win = boot();
    const send = vi.fn();
    const onToggleModifier = vi.fn();
    const onSendSmartKey = vi.fn();
    const api = win.FabDrawer.mount(win.document.getElementById('host'), {
      sendKey: send,
      getStickyModifiers: () => ({ ctrl: 'once', alt: 'off', shift: 'off' }),
      onToggleModifier,
    });

    const rail = win.document.querySelector('.fab-mod-rail');
    expect(rail.hasAttribute('hidden')).toBe(false);
    const ctrlBtn = rail.querySelector('[data-mod="ctrl"]');
    expect(ctrlBtn.classList.contains('is-active')).toBe(true);
    expect(ctrlBtn.classList.contains('is-locked')).toBe(false);

    api.syncStickyModifiers({ ctrl: 'locked', alt: 'off', shift: 'once' });
    expect(rail.querySelector('[data-mod="ctrl"]').classList.contains('is-locked')).toBe(true);
    expect(rail.querySelector('[data-mod="shift"]').classList.contains('is-active')).toBe(true);

    rail.querySelector('[data-mod="alt"]').click();
    expect(onToggleModifier).toHaveBeenCalledWith('alt', 'once');

    api.setSmartKeys({
      agent: 'claude',
      state: 'permission',
      keys: [
        { id: 'yes', label: '允许', combo: '1', writes: ['1'], primary: true },
        { id: 'no', label: '拒绝', combo: 'Esc', writes: ['\x1b'] },
      ],
    }, onSendSmartKey);

    const banner = rail.querySelector('.fab-smart-banner.is-permission');
    expect(banner).not.toBeNull();
    banner.querySelector('[data-smart-key="yes"]').click();
    expect(onSendSmartKey).toHaveBeenCalledWith(expect.objectContaining({ id: 'yes' }));
  });

  it('encodes DECCKM arrows, paces 120ms multi-writes, supports flick-up popups, and cancels repeat on scroll move', async () => {
    vi.useFakeTimers();
    const win = boot();
    const send = vi.fn();
    let appCursor = true;
    const api = win.FabDrawer.mount(win.document.getElementById('host'), {
      sendKey: send,
      getPaneModes: () => ({ applicationCursorKeysMode: appCursor, kittyKeyboardFlags: 0 }),
    });
    api.setScene('claude');

    // DECCKM arrow encoding
    button(win, '↑').click();
    expect(send).toHaveBeenLastCalledWith('\x1bOA');
    appCursor = false;
    button(win, '↑').click();
    expect(send).toHaveBeenLastCalledWith('\x1b[A');

    // Flick-up on Ctrl+O fires Esc×2 paced 120ms apart without firing Ctrl+O
    send.mockClear();
    const ctrlOBtn = button(win, 'Ctrl+O');
    const down = new win.Event('touchstart', { bubbles: true, cancelable: true });
    down.touches = [{ clientX: 100, clientY: 120 }];
    ctrlOBtn.dispatchEvent(down);

    const moveUp = new win.Event('touchmove', { bubbles: true, cancelable: true });
    moveUp.touches = [{ clientX: 100, clientY: 90 }];
    ctrlOBtn.dispatchEvent(moveUp);

    const preview = win.document.querySelector('.fab-flick-preview');
    expect(preview.hasAttribute('hidden')).toBe(false);
    expect(preview.textContent).toBe('Esc×2');

    const up = new win.Event('touchend', { bubbles: true, cancelable: true });
    ctrlOBtn.dispatchEvent(up);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith('\x1b');
    await vi.advanceTimersByTimeAsync(125);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith('\x1b');

    // Hold repeat on ↑ vs scroll move > 10px cancel
    send.mockClear();
    const upArrow = button(win, '↑');
    const s1 = new win.Event('touchstart', { bubbles: true });
    s1.touches = [{ clientX: 50, clientY: 50 }];
    upArrow.dispatchEvent(s1);
    await vi.advanceTimersByTimeAsync(380);
    expect(send.mock.calls.length).toBeGreaterThanOrEqual(2);
    upArrow.dispatchEvent(new win.Event('touchend', { bubbles: true }));

    send.mockClear();
    const s2 = new win.Event('touchstart', { bubbles: true });
    s2.touches = [{ clientX: 50, clientY: 50 }];
    upArrow.dispatchEvent(s2);
    const scrollMove = new win.Event('touchmove', { bubbles: true });
    scrollMove.touches = [{ clientX: 50, clientY: 66 }]; // >10px downward scroll
    upArrow.dispatchEvent(scrollMove);
    await vi.advanceTimersByTimeAsync(450);
    expect(send).not.toHaveBeenCalled();
  });

  it('supports inline Edit Mode non-destructive hide/add/reset via fab-scene-patches-v1', async () => {
    const win = boot();
    const send = vi.fn();
    const api = win.FabDrawer.mount(win.document.getElementById('host'), { sendKey: send });
    api.setScene('claude');

    win.showConfirm = vi.fn().mockResolvedValue(true);
    // Edit pencil is no longer permanently pinned in the header; enter Edit Mode from the scene menu
    expect(win.document.querySelector('.fab-drawer-edit-btn')).toBeNull();
    win.document.querySelector('.scene-inline').click();
    win.document.querySelector('.fab-override-menu .edit-toggle').click();
    expect(win.document.querySelector('.fab-drawer.is-edit-mode')).not.toBeNull();
    expect(win.document.querySelector('.fab-drawer-done-btn')).not.toBeNull();

    button(win, 'Slash', '.fab-drawer-tab').click();
    const doctorBtn = button(win, '/doctor');
    doctorBtn.querySelector('.fab-edit-del').click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(win.showConfirm).toHaveBeenCalledOnce();
    expect(win.localStorage.getItem('fab-scenes-v1')).toBeNull();
    expect(win.FabScene.getScenePatch('claude').hiddenIds).toContain('doctor');
    expect(win.document.querySelector('.fab-drawer-body').textContent).not.toContain('/doctor');

    // Add a multi-step macro via + 添加按键/宏
    win.document.querySelector('.fab-edit-add-btn').click();
    const modal = win.document.querySelector('.fab-form-modal');
    const inputs = modal.querySelectorAll('input');
    modal.querySelector('select').value = 'macro';
    inputs[0].value = 'DoubleEsc';
    inputs[1].value = 'Esc,Esc';
    inputs[2].checked = false;
    modal.querySelector('.save').click();

    const macroBtn = button(win, 'DoubleEsc');
    expect(macroBtn).toBeDefined();
    expect(win.FabScene.getScenePatch('claude').added.slash.some(it => it.label === 'DoubleEsc')).toBe(true);

    // Exiting edit mode via header Done button and tapping the new macro dispatches its writes spaced 120ms apart
    win.document.querySelector('.fab-drawer-done-btn').click();
    expect(win.document.querySelector('.fab-drawer-done-btn')).toBeNull();
    vi.useFakeTimers();
    button(win, 'DoubleEsc').click();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenLastCalledWith('\x1b');
    await vi.advanceTimersByTimeAsync(125);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith('\x1b');
    vi.useRealTimers();

    // Reset patch restores /doctor
    win.document.querySelector('.scene-inline').click();
    win.document.querySelector('.fab-override-menu .edit-toggle').click();
    win.document.querySelector('.fab-reset-patch-btn').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(win.FabScene.getScenePatch('claude').hiddenIds).toEqual([]);
    button(win, '/doctor');
  });

  it('keeps mod-rail compact (Ctrl/Alt/Shift only), deduplicates Esc/Enter in common tab, avoids no-op setPaneKey rerender, and tracks document pointer release', async () => {
    vi.useFakeTimers();
    const win = boot();
    const send = vi.fn();
    const api = win.FabDrawer.mount(win.document.getElementById('host'), {
      paneKey: 'box:%1',
      sendKey: send,
      getStickyModifiers: () => ({ ctrl: 'off', alt: 'off', shift: 'off' }),
      onToggleModifier: vi.fn(),
    });
    api.setScene('claude');

    const rail = win.document.querySelector('.fab-mod-rail');
    expect([...rail.querySelectorAll('.fab-mod-btn')].map((b) => b.getAttribute('data-mod'))).toEqual(['ctrl', 'alt', 'shift']);
    expect(rail.querySelector('[data-mod-action]')).toBeNull();

    // Common tab hides redundant caption and excludes duplicate esc/enter from heat grid when D-pad is present
    const body = win.document.querySelector('.fab-drawer-body');
    expect(body.classList.contains('is-common-tab')).toBe(true);
    expect(body.textContent).not.toContain('常用操作');
    const heatBtns = [...body.querySelectorAll('.fab-drawer-grid .fab-drawer-btn')].map((b) => b.firstChild.textContent);
    expect(heatBtns).not.toContain('Esc');
    expect(heatBtns).not.toContain('Enter');

    // No-op setPaneKey('box:%1') must NOT clear scroll or rebuild DOM
    const firstGrid = body.querySelector('.fab-drawer-grid');
    api.setPaneKey('box:%1');
    expect(body.querySelector('.fab-drawer-grid')).toBe(firstGrid);

    // Document-level pointerup stops hold-repeat even when released outside btn, and suppresses delayed click within 350ms
    send.mockClear();
    const upBtn = button(win, '↑');
    const pDown = new win.Event('pointerdown', { bubbles: true, cancelable: true });
    Object.defineProperty(pDown, 'pointerId', { value: 7 });
    Object.defineProperty(pDown, 'clientX', { value: 20 });
    Object.defineProperty(pDown, 'clientY', { value: 20 });
    upBtn.dispatchEvent(pDown);
    await vi.advanceTimersByTimeAsync(380);
    const countOnRelease = send.mock.calls.length;
    expect(countOnRelease).toBeGreaterThanOrEqual(2);

    const pUp = new win.Event('pointerup', { bubbles: true, cancelable: true });
    Object.defineProperty(pUp, 'pointerId', { value: 7 });
    win.document.dispatchEvent(pUp);
    await vi.advanceTimersByTimeAsync(80);
    upBtn.click();
    await vi.advanceTimersByTimeAsync(200);
    expect(send).toHaveBeenCalledTimes(countOnRelease);

    // Common tab edit footer on lazygit adds into 'actions' (first non-common tab), not an unreachable 'keys' bucket
    api.setScene('lazygit');
    win.document.querySelector('.scene-inline').click();
    win.document.querySelector('.fab-override-menu .edit-toggle').click();
    win.document.querySelector('.fab-edit-add-btn').click();
    const addModal = win.document.querySelector('.fab-form-modal');
    addModal.querySelector('input').value = 'Stage';
    addModal.querySelectorAll('input')[1].value = 'a';
    addModal.querySelectorAll('input')[2].checked = false;
    addModal.querySelector('.save').click();
    expect(win.FabScene.getScenePatch('lazygit').added.actions.some((it) => it.label === 'Stage')).toBe(true);
    expect(win.FabScene.getScenePatch('lazygit').added.keys).toBeUndefined();
    api.destroy();
  });
});

describe('bundled real app icons', () => {
  it('renders bundled SVG/PNG icons in FabScene.renderIconHtml, FabDrawer badge, override grid, and dynamic agent kind updates', () => {
    const agentIconsDataSource = readFileSync('plugins/ui/client/js/agent-icons-data.js', 'utf8');
    const agentStatusSource = readFileSync('plugins/ui/client/js/agent-status.js', 'utf8');
    const win = boot();
    win.eval(agentIconsDataSource);
    win.eval(agentStatusSource);

    expect(typeof win.AgentIcons?.appIcon).toBe('function');
    expect(win.FabScene.renderIconHtml('claude')).toContain('is-kind-claude');
    expect(win.FabScene.renderIconHtml('claude')).toContain('<svg');
    expect(win.FabScene.renderIconHtml('codex')).toContain('is-kind-codex');
    expect(win.FabScene.renderIconHtml('antigravity')).toContain('data:image/png;base64,');
    expect(win.FabScene.renderIconHtml('gemini')).toContain('data:image/png;base64,');
    expect(win.FabScene.renderIconHtml('opencode')).toContain('is-kind-opencode');
    expect(win.FabScene.renderIconHtml('vim')).toContain('is-kind-editor');
    expect(win.FabScene.renderIconHtml('lazygit')).toContain('is-kind-git');
    expect(win.FabScene.renderIconHtml('terminal')).toContain('is-kind-shell');
    expect(win.FabScene.renderIconHtml('repl')).toContain('is-kind-db');
    expect(win.FabScene.renderIconHtml('repl', { agentKind: 'python' })).toContain('is-kind-python');
    expect(win.FabScene.renderIconHtml('agent', { agentKind: 'cursor' })).toContain('is-kind-cursor');
    expect(win.FabScene.renderIconHtml('agent')).toContain('is-kind-agent');
    expect(win.FabScene.renderIconHtml('tmux')).toContain('#1BB91F');

    const api = win.FabDrawer.mount(win.document.getElementById('host'), {
      paneKey: 'box:%1',
      agentKind: 'cursor',
      sendKey: vi.fn(),
    });
    api.setScene('agent');

    // Badge displays dynamic cursor icon inside .scene-icon
    expect(win.document.querySelector('.scene-inline .scene-icon .agent-app-icon.is-kind-cursor img.agent-app-img')).not.toBeNull();

    // Runtime switch to kimi updates badge icon cleanly
    api.setActiveAgentKind('kimi');
    expect(win.document.querySelector('.scene-inline .scene-icon .agent-app-icon.is-kind-kimi img.agent-app-img')).not.toBeNull();

    // Override menu renders bundled icons across grid & SVG icons on pin/add rows (no raw 📌 emoji)
    win.document.querySelector('.scene-inline').click();
    expect(win.document.querySelectorAll('.fab-override-grid .mitem .mitem-icon .agent-app-icon').length).toBeGreaterThanOrEqual(12);
    const pinBtn = win.document.querySelector('.mitem.pin-toggle');
    expect(pinBtn.textContent).not.toContain('📌');
    expect(pinBtn.querySelector('.mitem-icon svg')).not.toBeNull();
    expect(win.document.querySelector('.mitem.add .mitem-icon svg')).not.toBeNull();

    // Manual scene click clears activeAgentKind back to canonical generic icon
    const agentOption = [...win.document.querySelectorAll('.fab-override-grid .mitem')]
      .find((b) => b.querySelector('.mitem-label')?.textContent === 'AI Agent');
    expect(agentOption).toBeDefined();
    agentOption.click();
    expect(win.document.querySelector('.scene-inline .scene-icon .agent-app-icon.is-kind-agent svg')).not.toBeNull();
    api.destroy();
  });
});

describe('templates and wide chip layouts', () => {
  it('renders readable 1-col template cards with trailing submit/insert cues and 3-col wide chips for slash/commands', () => {
    const win = boot();
    const send = vi.fn();
    const api = win.FabDrawer.mount(win.document.getElementById('host'), {
      paneKey: 'box:%1',
      sendKey: send,
    });
    api.setScene('claude');

    // Keys tab keeps compact grid
    button(win, '按键', '.fab-drawer-tab').click();
    const keysGrid = win.document.querySelector('.fab-drawer-grid');
    expect(keysGrid.classList.contains('is-wide-chips')).toBe(false);
    expect(keysGrid.classList.contains('is-templates')).toBe(false);

    // Slash tab applies wide 3-column grid
    button(win, 'Slash', '.fab-drawer-tab').click();
    expect(win.document.querySelector('.fab-drawer-grid').classList.contains('is-wide-chips')).toBe(true);

    // Templates tab renders full-width list items preserving firstChild label matching + cue SVG
    button(win, '模板', '.fab-drawer-tab').click();
    const tplGrid = win.document.querySelector('.fab-drawer-grid');
    expect(tplGrid.classList.contains('is-templates')).toBe(true);
    expect(win.document.querySelector('.fab-drawer-body .fab-section-label')).toBeNull();

    const tplBtn = button(win, '用 TDD 实现这个功能');
    expect(tplBtn.classList.contains('is-template')).toBe(true);
    expect(tplBtn.firstChild.classList.contains('fab-tpl-text')).toBe(true);
    expect(tplBtn.querySelector('.fab-tpl-cue svg')).not.toBeNull();
    tplBtn.click();
    expect(send).toHaveBeenLastCalledWith('用 TDD 实现这个功能\r');

    const addTpl = win.document.querySelector('.fab-add-btn.is-template-add');
    expect(addTpl).not.toBeNull();
    expect(addTpl.textContent).toBe('+ 添加模板');

    // Terminal commands tab uses wide chips & fill-in template without trailing \r shows insert cue
    api.setScene('terminal');
    button(win, '命令', '.fab-drawer-tab').click();
    expect(win.document.querySelector('.fab-drawer-grid').classList.contains('is-wide-chips')).toBe(true);
    button(win, '模板', '.fab-drawer-tab').click();
    const tailTpl = button(win, 'tail -f ');
    expect(tailTpl.querySelector('.fab-tpl-cue svg')).not.toBeNull();
    tailTpl.click();
    expect(send).toHaveBeenLastCalledWith('tail -f ');

    api.destroy();
  });

  it('uses AnymuxIcons for drawer actions, strips stray decorative Unicode icons in builtin scenes, and wires form modals to AnymuxBackStack', () => {
    const win = boot();
    win.MobileUI = { isMobile: () => true };
    win.eval(readFileSync('plugins/ui/client/js/icon-registry.js', 'utf8'));
    win.eval(readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8'));

    // Builtin scenes contain no stray decorative Unicode glyphs
    const decorativeRe = /[✦◎▲✧◈⚡⊞⌨⎇◔λ]/;
    for (const s of win.FabScene.getBuiltinScenes()) {
      expect(s.icon).toBeTruthy();
      expect(decorativeRe.test(s.icon)).toBe(false);
    }
    // Without AgentIcons, FabScene falls back to AnymuxIcons linear SVG instead of raw glyphs
    expect(win.FabScene.renderIconHtml('lazygit')).toContain('<svg');

    const api = win.FabDrawer.mount(win.document.getElementById('host'), {
      sendKey: vi.fn(),
      onUpload: vi.fn(),
      onKeyboard: vi.fn(),
      onClose: vi.fn(),
    });
    const uploadBtn = win.document.querySelector('.fab-drawer-upload-btn');
    expect(uploadBtn.getAttribute('aria-label')).toBe('上传文件或图片');
    expect(uploadBtn.innerHTML).toContain('data-icon="upload"');
    expect(win.document.querySelector('.fab-drawer-kbd-btn').innerHTML).toContain('data-icon="keyboard"');
    expect(win.document.querySelector('.fab-drawer-close').innerHTML).toContain('data-icon="x"');

    // Pin and template cue SVGs use unified 24x24 / 1.75px stroke (no legacy 16x16 / 1.6px icons)
    win.document.querySelector('.scene-inline').click();
    const pinSvg = win.document.querySelector('.mitem-icon svg');
    expect(pinSvg).not.toBeNull();
    expect(pinSvg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(pinSvg.getAttribute('stroke-width')).toBe('1.75');
    button(win, '模板', '.fab-drawer-tab').click();
    const tplSvg = win.document.querySelector('.fab-tpl-cue svg');
    expect(tplSvg).not.toBeNull();
    expect(tplSvg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(tplSvg.getAttribute('stroke-width')).toBe('1.75');

    // Opening add-item modal registers on AnymuxBackStack (level 3) and closes cleanly on handleBack
    api.setEditMode(true);
    win.document.querySelector('.fab-edit-add-btn').click();
    expect(win.document.querySelector('.fab-form-overlay')).not.toBeNull();
    expect(win.AnymuxBackStack.depth()).toBe(1);
    expect(win.AnymuxBackStack.handleBack()).toBe(true);
    expect(win.document.querySelector('.fab-form-overlay')).toBeNull();
    expect(win.AnymuxBackStack.depth()).toBe(0);
    api.destroy();
  });
});
