import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { diffTextareaValue, installTerminalImeController, popLastGrapheme, splitGraphemes, verifyDraftPresentInTerminal } from '../../plugins/workbench/client/terminal/ime.js';
import { SeamWindowSession } from '../../plugins/workbench/client/seam-window-session.js';

const XTERM_SOURCE = readFileSync(new URL('../../plugins/terminal/client/vendor/xterm/xterm.js', import.meta.url), 'utf8');
const TERMINAL_LEGACY_SOURCE = readFileSync(new URL('../../plugins/terminal/client/js/terminal.js', import.meta.url), 'utf8');

function createRealXtermEnv({ userAgent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', mobile = true } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', {
    url: 'https://panel.test/',
    runScripts: 'dangerously',
  });
  const win = dom.window;
  Object.defineProperty(win.navigator, 'userAgent', { configurable: true, value: userAgent });
  win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  win.ResizeObserver = class { observe() {} disconnect() {} };
  win.requestAnimationFrame = (fn) => win.setTimeout(() => fn(Date.now()), 16);
  win.cancelAnimationFrame = (id) => win.clearTimeout(id);
  win.HTMLCanvasElement.prototype.getContext = function () {
    return {
      measureText: (t) => ({ width: (t || '').length * 8 }),
      fillRect() {}, clearRect() {}, save() {}, restore() {}, translate() {}, scale() {},
      beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, fillText() {},
      createImageData: () => ({ data: new Uint8ClampedArray(4) }),
      putImageData() {}, getImageData: () => ({ data: new Uint8ClampedArray(4) }),
    };
  };
  win.eval(XTERM_SOURCE);
  win.MobileUI = { isMobile: () => mobile };
  const host = win.document.getElementById('host');
  Object.defineProperties(host, {
    clientWidth: { configurable: true, value: 390 },
    clientHeight: { configurable: true, value: 640 },
  });
  return { dom, win, host, close: () => dom.window.close() };
}

function sendLayout(socket, { windowId = '@1', windowCols = 48, windowRows = 35, zoomed = true, activePaneId = '%1', panes, tree }) {
  socket.onmessage({
    data: JSON.stringify({
      type: 'layout',
      windowId,
      windowCols,
      windowRows,
      zoomed,
      activePaneId,
      layoutString: 'mock',
      panes,
      tree,
    }),
  });
}

function encodeSnapshotBinary({ paneId = '%1', seq = 0, cols = 48, rows = 35, text = '' }) {
  const paneNum = Number(String(paneId).replace('%', ''));
  const body = new TextEncoder().encode(text);
  const frame = new Uint8Array(21 + body.length);
  const view = new DataView(frame.buffer);
  view.setUint8(0, 0x02);
  view.setUint32(1, paneNum, false);
  view.setUint32(5, seq, false);
  view.setUint16(9, cols, false);
  view.setUint16(11, rows, false);
  view.setUint32(13, 0, false);
  view.setUint32(17, 0, false);
  frame.set(body, 21);
  return frame.buffer;
}

function encodeOutputBinary({ paneId = '%1', seq = 1, text = '' }) {
  const paneNum = Number(String(paneId).replace('%', ''));
  const body = new TextEncoder().encode(text);
  const frame = new Uint8Array(9 + body.length);
  const view = new DataView(frame.buffer);
  view.setUint8(0, 0x01);
  view.setUint32(1, paneNum, false);
  view.setUint32(5, seq, false);
  frame.set(body, 9);
  return frame.buffer;
}

function createSeamWithRealXterm({ userAgent, initialStorage = null, snapshotText = '> ' } = {}) {
  const env = createRealXtermEnv({ userAgent, mobile: true });
  const { win, host } = env;
  if (initialStorage) {
    for (const [k, v] of Object.entries(initialStorage)) {
      win.localStorage.setItem(k, v);
    }
  }
  const sockets = [];
  class Socket {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(raw) { this.sent.push(JSON.parse(raw)); }
    close() { this.readyState = 3; }
  }
  win.WebSocket = Socket;
  win.FitAddon = { FitAddon: class { activate() {} dispose() {} fit() {} proposeDimensions() { return { cols: 48, rows: 35 }; } } };
  win.TerminalFonts = { coreReady: () => Promise.resolve(true), ensure: () => Promise.resolve(false) };
  win.Theme = { getTerminalTheme: () => ({ background: '#000' }), supportsTransparency: () => true };
  win.Auth = { wsTokenParam: () => 'token=secret' };
  win.Api = { nodeUrl: (server, path) => '/n/' + server + path };

  const target = { serverId: 'local', instanceId: '42:123', sessionId: '$1', windowId: '@1', clientId: 'c-test-1' };
  const session = new SeamWindowSession(win, { container: host, target });
  const sentInputs = (socket) => socket.sent.filter((m) => m.type === 'input').map((m) => m.data);

  return {
    ...env,
    sockets,
    session,
    sentInputs,
    async connect({ hydrate = true } = {}) {
      await session.ready;
      const socket = sockets[0];
      socket.readyState = 1;
      socket.onopen?.();
      socket.onmessage({
        data: JSON.stringify({
          type: 'ready',
          protocol: 1,
          instanceId: '42:123',
          sessionId: '$1',
          windowId: '@1',
          windowCols: 48,
          windowRows: 35,
          zoomed: true,
          sizeLease: 'owner',
          inputAllowed: true,
          foreignClient: false,
          soloClient: true,
        }),
      });
      sendLayout(socket, {
        panes: [{ id: '%1', index: 0, active: true, width: 48, height: 35, command: 'agy' }],
        tree: { type: 'pane', paneId: '%1', width: 48, height: 35 },
      });
      if (hydrate) {
        socket.onmessage({ data: encodeSnapshotBinary({ paneId: '%1', seq: 0, text: snapshotText }) });
        vi.advanceTimersByTime(50);
      }
      const entry = session.panes.get('%1');
      if (hydrate) expect(entry.hydrated).toBe(true);
      return { socket, entry, term: entry.term, ta: entry.term.textarea };
    },
  };
}

function dispatchKeydown(win, el, props) {
  const ev = new win.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...props });
  if ('keyCode' in props && ev.keyCode !== props.keyCode) {
    Object.defineProperty(ev, 'keyCode', { configurable: true, value: props.keyCode });
  }
  el.dispatchEvent(ev);
  return ev;
}

function dispatchInput(win, el, props) {
  const ev = new win.InputEvent('input', { bubbles: true, cancelable: false, ...props });
  el.dispatchEvent(ev);
  return ev;
}

function dispatchBeforeInput(win, el, props) {
  const ev = new win.InputEvent('beforeinput', { bubbles: true, cancelable: true, ...props });
  el.dispatchEvent(ev);
  return ev;
}

afterEach(() => vi.useRealTimers());

describe('IME grapheme diff helper', () => {
  it('computes minimal DEL + suffix deltas without re-emitting unchanged prefixes', () => {
    expect(diffTextareaValue('', '')).toBe('');
    expect(diffTextareaValue('优化', '优化')).toBe('');
    expect(diffTextareaValue('', '全部review')).toBe('全部review');
    expect(diffTextareaValue('优化', '优化全部')).toBe('全部');
    expect(diffTextareaValue('优化全域', '优化全部')).toBe('\x7f部');
    expect(diffTextareaValue('优化测试', '优化全部')).toBe('\x7f\x7f全部');
    expect(diffTextareaValue('优化全域', '优化全部review优化')).toBe('\x7f部review优化');
    expect(diffTextareaValue('hi ', 'hi。')).toBe('\x7f。');
    expect(diffTextareaValue('优化全域', '')).toBe('\x7f\x7f\x7f\x7f');
    expect(diffTextareaValue('好😀', '好😁')).toBe('\x7f😁');
    expect(splitGraphemes('好😀')).toEqual(['好', '😀']);
    expect(popLastGrapheme('好😀')).toBe('好');
    expect(popLastGrapheme('优化')).toBe('优');
    expect(popLastGrapheme('优')).toBe('');
    expect(popLastGrapheme('')).toBe('');
  });

  it('verifies drafts strictly inside active composer box while skipping dim placeholders, passwords, history, and bare prompts', async () => {
    const env = createRealXtermEnv({ mobile: true });
    try {
      const term = new env.win.Terminal({ cols: 36, rows: 14 });
      term.open(env.host);

      // 1. agy dual-rule box with wrapped text, history above, and dim placeholder inside box
      const agyOutput = [
        'history: 全部优化一下\r\n',
        '────────────────────────────────────\r\n',
        '> 全部优化\r\n',
        '一下\x1b[2mplaceholder\x1b[0m\r\n',
        '────────────────────────────────────\r\n',
        'ctx 44%',
      ].join('');
      await new Promise((r) => term.write(agyOutput, r));
      expect(verifyDraftPresentInTerminal(term, '全部优化一下', { agentKind: 'agy' })).toBe(true);
      expect(verifyDraftPresentInTerminal(term, 'placeholder', { agentKind: 'agy' })).toBe(false);
      expect(verifyDraftPresentInTerminal(term, 'history: 全部优化一下', { agentKind: 'agy' })).toBe(false);

      // 2. Empty composer box with earlier history must not match
      await new Promise((r) => term.write('\x1b[2J\x1b[H> 全部优化一下\r\n────────────────────────────────────\r\n> \x1b[2m输入消息...\x1b[0m\r\n────────────────────────────────────', r));
      expect(verifyDraftPresentInTerminal(term, '全部优化一下', { agentKind: 'agy' })).toBe(false);

      // 3. Password prompt blocks verification even if characters exist
      await new Promise((r) => term.write('\x1b[2J\x1b[HPassword: ', r));
      expect(verifyDraftPresentInTerminal(term, 'secret')).toBe(false);
      await new Promise((r) => term.write('\x1b[2J\x1b[H请输入密码：', r));
      expect(verifyDraftPresentInTerminal(term, '1234')).toBe(false);

      // 4. Bare shell prompt `mac% ` must not mistake `%` for single-char draft `%`
      await new Promise((r) => term.write('\x1b[2J\x1b[Hmac% 全部优化一下\r\nmac% ', r));
      expect(verifyDraftPresentInTerminal(term, '%')).toBe(false);
      expect(verifyDraftPresentInTerminal(term, '全部优化一下')).toBe(false);
      await new Promise((r) => term.write('a', r));
      expect(verifyDraftPresentInTerminal(term, 'a')).toBe(true);
    } finally {
      env.close();
    }
  });
});

describe('Mobile IME integration with real vendored xterm.js & SeamWindowSession', () => {
  it('eliminates cross-line leakage after mobile Enter and prevents snowball duplication on keyCode=229 replacement', async () => {
    vi.useFakeTimers();
    const ctx = createSeamWithRealXterm();
    try {
      const { socket, ta, term } = await ctx.connect();

      // Line 1: compose "全部" then type "review" via mobile InputEvent
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = 'quanbu';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'quanbu' }));
      ta.value = '全部';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '全部' }));
      dispatchInput(ctx.win, ta, { inputType: 'insertFromComposition', data: '全部' });
      vi.advanceTimersByTime(10);

      ta.value = '全部review';
      dispatchKeydown(ctx.win, ta, { key: 'Process', keyCode: 229 });
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: 'review' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['全部', 'review']);

      // Mobile cancelable Enter must send \r AND clear textarea so line 1 cannot leak into line 2
      socket.sent.length = 0;
      const enterEv = dispatchBeforeInput(ctx.win, ta, { inputType: 'insertLineBreak', cancelable: true });
      expect(enterEv.defaultPrevented).toBe(true);
      expect(ta.value).toBe('');
      expect(ctx.sentInputs(socket)).toEqual(['\r']);

      // Line 2: rapid Chinese composition (<120ms apart) + IME word replacement via keyCode=229
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '优化';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '优化' }));
      vi.advanceTimersByTime(50);

      // Start second word before 120ms without losing or wiping first word
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '优化全域';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '优化全域' }));
      vi.advanceTimersByTime(20);
      expect(ctx.sentInputs(socket)).toEqual(['优化', '全域']);
      expect(ta.value).toBe('优化全域');

      // IME autocorrects / replaces "全域" -> "全部review优化" while firing keyCode=229 (would snowball in stock xterm #6078)
      socket.sent.length = 0;
      dispatchKeydown(ctx.win, ta, { key: 'Process', keyCode: 229 });
      ta.value = '优化全部review优化';
      dispatchInput(ctx.win, ta, { inputType: 'insertReplacementText', data: null });
      vi.advanceTimersByTime(20);
      expect(ctx.sentInputs(socket)).toEqual(['\x7f部review优化']);
      expect(term.textarea.value).toBe('优化全部review优化');
    } finally {
      ctx.session.dispose();
      ctx.close();
    }
  });

  it('deduplicates concurrent keyCode=229 + insertText, compositionend + input, and fast consecutive compositions', async () => {
    vi.useFakeTimers();
    const ctx = createSeamWithRealXterm({
      userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
    });
    try {
      const { socket, ta } = await ctx.connect();

      // 1. Concurrent keydown(229) + input(insertText) for predictive text
      dispatchKeydown(ctx.win, ta, { key: 'Process', keyCode: 229 });
      ta.value = 'hello';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: 'hello' });
      vi.advanceTimersByTime(20);
      expect(ctx.sentInputs(socket)).toEqual(['hello']);

      // 2. compositionend immediately followed by input(insertText) and stray duplicate input
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = 'hello优化';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '优化' }));
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '优化' });
      vi.advanceTimersByTime(10);
      // Stray post-commit insertText without DOM growth (e.g. Android duplicate) must be dropped
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '优化' });
      expect(ctx.sentInputs(socket)).toEqual(['优化']);

      // 3. Very fast tap: next compositionstart fires BEFORE setTimeout(0) from previous compositionend
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = 'hello优化全部';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '全部' }));
      // Immediately start next composition before timers advance
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      expect(ctx.sentInputs(socket)).toEqual(['全部']);
      ta.value = 'hello优化全部继续';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '继续' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['全部', '继续']);

      // 4. Intentional repeated predictive chip ("继续" again) MUST still be emitted when textarea value actually grows
      socket.sent.length = 0;
      ta.value = 'hello优化全部继续继续';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '继续' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['继续']);
    } finally {
      ctx.session.dispose();
      ctx.close();
    }
  });

  it('handles iOS insertReplacementText with null data, double-space punctuation, empty-textarea Backspace, and canceled composition', async () => {
    vi.useFakeTimers();
    const ctx = createSeamWithRealXterm();
    try {
      const { socket, ta } = await ctx.connect();

      // 1. Empty textarea mobile backspace via beforeinput(deleteContentBackward)
      expect(ta.value).toBe('');
      const bsEv = dispatchBeforeInput(ctx.win, ta, { inputType: 'deleteContentBackward', cancelable: true });
      expect(bsEv.defaultPrevented).toBe(true);
      expect(ctx.sentInputs(socket)).toEqual(['\x7f']);

      // 2. If keydown(Backspace, 8) already handled it, immediate follow-up beforeinput must not double-delete
      socket.sent.length = 0;
      dispatchKeydown(ctx.win, ta, { key: 'Backspace', keyCode: 8 });
      dispatchBeforeInput(ctx.win, ta, { inputType: 'deleteContentBackward', cancelable: true });
      expect(ctx.sentInputs(socket)).toEqual(['\x7f']);

      // 3. Double-space -> Chinese period ("hi " -> "hi。") emits single DEL + "。"
      socket.sent.length = 0;
      ta.value = 'hi ';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: ' ' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['hi ']);

      socket.sent.length = 0;
      ta.value = 'hi。';
      dispatchInput(ctx.win, ta, { inputType: 'insertReplacementText', data: null });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['\x7f。']);

      // 4. Cancelled composition leaves baseline unchanged and sends nothing
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = 'hi。abc';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'abc' }));
      ta.value = 'hi。';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual([]);
    } finally {
      ctx.session.dispose();
      ctx.close();
    }
  });

  it('clears shadow buffer after toolbar send, direct terminal keydown, and blur so stale text never leaks', async () => {
    vi.useFakeTimers();
    const ctx = createSeamWithRealXterm();
    try {
      const { socket, ta } = await ctx.connect();

      ta.value = '优化';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '优化' });
      vi.advanceTimersByTime(10);
      expect(ta.value).toBe('优化');
      expect(ctx.sentInputs(socket)).toEqual(['优化']);

      // Toolbar Esc clears textarea buffer
      socket.sent.length = 0;
      ctx.session.send('\x1b', { raw: true });
      expect(ta.value).toBe('');
      expect(ctx.sentInputs(socket)).toEqual(['\x1b']);

      // Next IME input starts clean without sending DELs for cleared text
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '重构';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '重构' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['重构']);

      // Direct non-229 keydown (e.g. hardware keyboard Enter) clears buffer
      vi.advanceTimersByTime(200);
      expect(ta.value).toBe('重构');
      socket.sent.length = 0;
      dispatchKeydown(ctx.win, ta, { key: 'Enter', keyCode: 13 });
      expect(ta.value).toBe('');
      expect(ctx.sentInputs(socket)).toEqual(['\r']);

      // Blur resets buffer without leaking
      ta.value = '草稿';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '草稿' });
      vi.advanceTimersByTime(10);
      ta.dispatchEvent(new ctx.win.Event('blur'));
      expect(ta.value).toBe('');
    } finally {
      ctx.session.dispose();
      ctx.close();
    }
  });

  it('does not prematurely finalize composition on Enter/Backspace keydown inside real xterm', async () => {
    vi.useFakeTimers();
    const ctx = createSeamWithRealXterm();
    try {
      const { socket, ta, entry } = await ctx.connect();

      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      expect(entry.composing).toBe(true);
      ta.value = 'youhua';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'youhua' }));

      // Backspace during composition must not finalize or send \x7f
      dispatchKeydown(ctx.win, ta, { key: 'Backspace', keyCode: 8 });
      expect(entry.composing).toBe(true);
      expect(ctx.sentInputs(socket)).toEqual([]);

      // Enter during composition must not finalize or send \r
      const enterEv = dispatchKeydown(ctx.win, ta, { key: 'Enter', keyCode: 13 });
      expect(enterEv.defaultPrevented).toBe(true);
      expect(entry.composing).toBe(true);
      expect(ctx.sentInputs(socket)).toEqual([]);

      // Finishing composition emits only the final committed text
      ta.value = '优化';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '优化' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['优化']);
    } finally {
      ctx.session.dispose();
      ctx.close();
    }
  });

  it('supports swipe-up clear (both bulk delete and iOS loop backspace), swipe-down undo, and semantic empty-box deletes', async () => {
    vi.useFakeTimers();
    const ctx = createSeamWithRealXterm();
    try {
      const { socket, ta } = await ctx.connect();

      // 1. Bulk swipe-up clear + swipe-down undo
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '全部优化一下';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '全部优化一下' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['全部优化一下']);

      socket.sent.length = 0;
      const bulkBefore = dispatchBeforeInput(ctx.win, ta, { inputType: 'deleteContentBackward', cancelable: true });
      expect(bulkBefore.defaultPrevented).toBe(false);
      ta.value = '';
      dispatchInput(ctx.win, ta, { inputType: 'deleteContentBackward', data: null });
      expect(ctx.sentInputs(socket)).toEqual(['\x7f\x7f\x7f\x7f\x7f\x7f']);

      // Swipe-down undo restores the cleared text
      socket.sent.length = 0;
      ta.value = '全部优化一下';
      dispatchInput(ctx.win, ta, { inputType: 'historyUndo', data: null });
      expect(ctx.sentInputs(socket)).toEqual(['全部优化一下']);

      // 2. iOS WeChat/Sogou loop deleteBackward (6 rapid keydown Backspace events) pops 1 grapheme at a time
      socket.sent.length = 0;
      for (let i = 0; i < 6; i++) {
        dispatchKeydown(ctx.win, ta, { key: 'Backspace', keyCode: 8 });
        // Same-tick follow-up beforeinput must be suppressed without double deleting
        const dup = dispatchBeforeInput(ctx.win, ta, { inputType: 'deleteContentBackward', cancelable: true });
        expect(dup.defaultPrevented).toBe(true);
      }
      expect(ta.value).toBe('');
      expect(ctx.sentInputs(socket)).toEqual(['\x7f', '\x7f', '\x7f', '\x7f', '\x7f', '\x7f']);

      // Let single-tick task guard expire, then verify semantic deletes on empty textarea
      vi.advanceTimersByTime(1);
      socket.sent.length = 0;
      const lineDel = dispatchBeforeInput(ctx.win, ta, { inputType: 'deleteSoftLineBackward', cancelable: true });
      expect(lineDel.defaultPrevented).toBe(true);
      const wordDel = dispatchBeforeInput(ctx.win, ta, { inputType: 'deleteWordBackward', cancelable: true });
      expect(wordDel.defaultPrevented).toBe(true);
      const charDel = dispatchBeforeInput(ctx.win, ta, { inputType: 'deleteContentBackward', cancelable: true });
      expect(charDel.defaultPrevented).toBe(true);
      expect(ctx.sentInputs(socket)).toEqual(['\x15', '\x17', '\x7f']);
    } finally {
      ctx.session.dispose();
      ctx.close();
    }
  });

  it('restores verified draft on keyboard reopen (blur -> focus) and across app restart, and discards stale/password drafts', async () => {
    vi.useFakeTimers();
    let savedStorage = {};
    const draftBoxScreen = [
      '────────────────────────────────────────────────',
      '> 全部优化一下',
      '────────────────────────────────────────────────',
    ].join('\r\n');

    // Session 1: type text, echo into terminal, close keyboard (blur), reopen keyboard -> draft restored & swipe-cleared
    const ctx1 = createSeamWithRealXterm({ snapshotText: draftBoxScreen });
    try {
      const { socket, ta } = await ctx1.connect();
      ta.dispatchEvent(new ctx1.win.Event('compositionstart'));
      ta.value = '全部优化一下';
      ta.dispatchEvent(new ctx1.win.CompositionEvent('compositionend', { data: '全部优化一下' }));
      vi.advanceTimersByTime(10);
      socket.sent.length = 0;

      // Close keyboard (blur saves suspendedDraft + localStorage and clears DOM)
      ta.dispatchEvent(new ctx1.win.Event('blur'));
      expect(ta.value).toBe('');
      expect(ctx1.win.localStorage.getItem('anymux:mobile-ime-drafts:v1')).toContain('全部优化一下');

      // Reopen keyboard -> draft restores synchronously BEFORE focus without resending text
      ctx1.session.focus('%1');
      expect(ta.value).toBe('全部优化一下');
      expect(ctx1.sentInputs(socket)).toEqual([]);

      // Swipe-clear via loop backspace works immediately after reopening keyboard
      for (let i = 0; i < 6; i++) {
        dispatchKeydown(ctx1.win, ta, { key: 'Backspace', keyCode: 8 });
      }
      expect(ta.value).toBe('');
      expect(ctx1.sentInputs(socket)).toEqual(['\x7f', '\x7f', '\x7f', '\x7f', '\x7f', '\x7f']);
      expect(ctx1.win.localStorage.getItem('anymux:mobile-ime-drafts:v1')).toBeNull();

      // Re-type draft and simulate app kill/background via blur + pagehide
      ta.dispatchEvent(new ctx1.win.Event('compositionstart'));
      ta.value = '全部优化一下';
      ta.dispatchEvent(new ctx1.win.CompositionEvent('compositionend', { data: '全部优化一下' }));
      vi.advanceTimersByTime(10);
      ta.dispatchEvent(new ctx1.win.Event('blur'));
      ctx1.win.dispatchEvent(new ctx1.win.Event('pagehide'));
      savedStorage = { 'anymux:mobile-ime-drafts:v1': ctx1.win.localStorage.getItem('anymux:mobile-ime-drafts:v1') };
      expect(savedStorage['anymux:mobile-ime-drafts:v1']).toContain('全部优化一下');
    } finally {
      ctx1.session.dispose();
      ctx1.close();
    }

    // Session 2 (cold app restart): tap before hydration must NOT wipe persisted draft; after hydration, focus restores it
    const ctx2 = createSeamWithRealXterm({ initialStorage: savedStorage, snapshotText: draftBoxScreen });
    try {
      const { socket, ta, entry } = await ctx2.connect({ hydrate: false });
      expect(entry.hydrated).toBe(false);
      ctx2.session.focus('%1');
      expect(ta.value).toBe('');
      expect(ctx2.win.localStorage.getItem('anymux:mobile-ime-drafts:v1')).toContain('全部优化一下');

      // Now hydrate snapshot containing `> 全部优化一下`
      socket.onmessage({ data: encodeSnapshotBinary({ paneId: '%1', seq: 0, text: draftBoxScreen }) });
      vi.advanceTimersByTime(50);
      expect(entry.hydrated).toBe(true);
      socket.sent.length = 0;

      ctx2.session.focus('%1');
      expect(ta.value).toBe('全部优化一下');
      expect(ctx2.sentInputs(socket)).toEqual([]);

      // Swipe-up bulk clear works right after cold restart restore
      ta.value = '';
      dispatchInput(ctx2.win, ta, { inputType: 'deleteContentBackward', data: null });
      expect(ctx2.sentInputs(socket)).toEqual(['\x7f\x7f\x7f\x7f\x7f\x7f']);
      expect(ctx2.win.localStorage.getItem('anymux:mobile-ime-drafts:v1')).toBeNull();
    } finally {
      ctx2.session.dispose();
      ctx2.close();
    }

    // Session 3: if desktop already sent the line (now in history, composer box is empty), stale draft is discarded
    const staleScreen = [
      '> 全部优化一下',
      '────────────────────────────────────────────────',
      '> ',
      '────────────────────────────────────────────────',
    ].join('\r\n');
    const ctx3 = createSeamWithRealXterm({ initialStorage: savedStorage, snapshotText: staleScreen });
    try {
      const { ta } = await ctx3.connect();
      ctx3.session.focus('%1');
      expect(ta.value).toBe('');
      expect(ctx3.win.localStorage.getItem('anymux:mobile-ime-drafts:v1')).toBeNull();
    } finally {
      ctx3.session.dispose();
      ctx3.close();
    }

    // Session 4: un-echoed password prompt never writes or restores localStorage
    const ctx4 = createSeamWithRealXterm({ snapshotText: 'Password: ' });
    try {
      const { ta } = await ctx4.connect();
      ta.value = 'secret123';
      dispatchInput(ctx4.win, ta, { inputType: 'insertText', data: 'secret123' });
      vi.advanceTimersByTime(200);
      ta.dispatchEvent(new ctx4.win.Event('blur'));
      expect(ctx4.win.localStorage.getItem('anymux:mobile-ime-drafts:v1')).toBeNull();
      ctx4.session.focus('%1');
      expect(ta.value).toBe('');
    } finally {
      ctx4.session.dispose();
      ctx4.close();
    }
  });
});

describe('Legacy terminal.js mobile IME controller parity', () => {
  it('replaces xterm _handleAnyTextareaChanges with grapheme diffing, incremental backspace, and draft restore', async () => {
    vi.useFakeTimers();
    const env = createRealXtermEnv({ mobile: true });
    const { win, host } = env;
    try {
      const sent = [];
      win.eval(`
        var terminalState = { ws: { readyState: 1, _ended: false, send: function (raw) { window.__sentInputs.push(JSON.parse(raw).data); } }, term: null };
        function _sendTermData(d) { terminalState.ws.send(JSON.stringify({ type: 'input', data: d })); if (terminalState.term && terminalState.term._imeController) terminalState.term._imeController.resetBuffer(); }
      `);
      win.__sentInputs = sent;
      const imeSlice = TERMINAL_LEGACY_SOURCE.slice(
        TERMINAL_LEGACY_SOURCE.indexOf('var _imeSegmenter ='),
        TERMINAL_LEGACY_SOURCE.indexOf('// === Mount Terminal Instance ==='),
      );
      win.eval(imeSlice);

      const term = new win.Terminal({ cols: 40, rows: 12 });
      term.open(host);
      term.write('> ');
      vi.advanceTimersByTime(50);
      win.terminalState.term = term;
      term._imeController = win._installLegacyTerminalImeController(term, { draftKey: 'local|1|%1' });
      term.onData((data) => {
        const ime = term._imeController;
        const payload = ime.normalizeInputData(data);
        if (ime.isComposing() || ime.shouldSuppressData(payload)) return;
        sent.push(payload);
      });

      const ta = term.textarea;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '优化全域';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '优化全域' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['优化全域']);

      // Simulate keyCode=229 replacement on legacy terminal
      sent.length = 0;
      dispatchKeydown(win, ta, { key: 'Process', keyCode: 229 });
      ta.value = '优化全部';
      dispatchInput(win, ta, { inputType: 'insertReplacementText', data: null });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['\x7f部']);

      // Echo into buffer, blur, restoreDraftBeforeFocus, then incremental backspace clear
      term.write('优化全部');
      vi.advanceTimersByTime(50);
      ta.dispatchEvent(new win.Event('blur'));
      expect(ta.value).toBe('');
      expect(term._imeController.restoreDraftBeforeFocus()).toBe(true);
      expect(ta.value).toBe('优化全部');

      sent.length = 0;
      for (let i = 0; i < 4; i++) {
        dispatchKeydown(win, ta, { key: 'Backspace', keyCode: 8 });
      }
      expect(ta.value).toBe('');
      expect(sent).toEqual(['\x7f', '\x7f', '\x7f', '\x7f']);

      // Empty textarea deleteSoftLineBackward emits Ctrl+U (\x15)
      vi.advanceTimersByTime(1);
      sent.length = 0;
      dispatchBeforeInput(win, ta, { inputType: 'deleteSoftLineBackward', cancelable: true });
      expect(sent).toEqual(['\x15']);

      // Mobile cancelable Enter sends \r and clears textarea
      sent.length = 0;
      ta.value = 'hi';
      dispatchBeforeInput(win, ta, { inputType: 'insertLineBreak', cancelable: true });
      expect(ta.value).toBe('');
      expect(sent).toEqual(['hi', '\r']);

      term._imeController.dispose();
      term.dispose();
    } finally {
      env.close();
    }
  });

  it('installTerminalImeController works cleanly when terminal lacks _core._compositionHelper', () => {
    vi.useFakeTimers();
    const dom = new JSDOM('<!doctype html><html><body><textarea></textarea></body></html>', { url: 'https://panel.test/' });
    try {
      const ta = dom.window.document.querySelector('textarea');
      const sent = [];
      const ctrl = installTerminalImeController({ textarea: ta }, {
        globalObj: dom.window,
        isMobile: () => true,
        sendInput: (d) => sent.push(d),
      });
      ta.value = 'abc';
      const enterEv = new dom.window.InputEvent('beforeinput', { inputType: 'insertLineBreak', cancelable: true });
      ta.dispatchEvent(enterEv);
      expect(enterEv.defaultPrevented).toBe(true);
      expect(ta.value).toBe('');
      expect(sent).toEqual(['abc', '\r']);
      ctrl.dispose();
    } finally {
      dom.window.close();
    }
  });
});
