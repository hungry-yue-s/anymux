import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { diffTextareaValue, installTerminalImeController, popLastGrapheme, splitGraphemes, verifyDraftPresentInTerminal } from '../../plugins/workbench/client/terminal/ime.js';
import { SeamWindowSession } from '../../plugins/workbench/client/seam-window-session.js';

const XTERM_SOURCE = readFileSync(new URL('../../plugins/terminal/client/vendor/xterm/xterm.js', import.meta.url), 'utf8');
const TERMINAL_LEGACY_SOURCE = readFileSync(new URL('../../plugins/terminal/client/js/terminal.js', import.meta.url), 'utf8');
const TERMINAL_UPLOAD_SOURCE = readFileSync(new URL('../../plugins/upload/client/js/terminal-upload.js', import.meta.url), 'utf8');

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

function createSeamWithRealXterm({ userAgent, mobile = true, initialStorage = null, snapshotText = '> ' } = {}) {
  const env = createRealXtermEnv({ userAgent, mobile });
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

async function simulateBrowserPaste(win, targetEl, text, { textarea = targetEl, forceDefaultInsert = false } = {}) {
  const pasteEv = new win.Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(pasteEv, 'clipboardData', {
    configurable: true,
    value: {
      types: ['text/plain'],
      getData: (type) => (type === 'text/plain' ? text : ''),
    },
  });
  targetEl.dispatchEvent(pasteEv);
  // HTML event loop microtask checkpoint runs after paste listeners return,
  // before the browser's default textarea insertion / insertFromPaste input.
  await Promise.resolve();
  if (!pasteEv.defaultPrevented || forceDefaultInsert) {
    textarea.value += text;
    dispatchBeforeInput(win, textarea, { inputType: 'insertFromPaste', data: text, cancelable: true });
    dispatchInput(win, textarea, { inputType: 'insertFromPaste', data: text });
  }
  return pasteEv;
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

describe('Desktop & mobile paste + external textarea sync with real vendored xterm.js', () => {
  it('prevents duplicate paste on desktop after Cmd+V / paste followed by Chinese IME and punctuation input', async () => {
    vi.useFakeTimers();
    const ctx = createSeamWithRealXterm({
      mobile: false,
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
    });
    try {
      const { socket, ta } = await ctx.connect();

      // 1. Compose before paste
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '先输';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '先输' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['先输']);
      expect(ta.value).toBe('先输');

      // 2. Desktop Cmd+V paste: must preventDefault so browser never re-populates textarea, and reset syncedValue
      socket.sent.length = 0;
      const pasteEv = await simulateBrowserPaste(ctx.win, ta, '粘贴内容');
      expect(pasteEv.defaultPrevented).toBe(true);
      expect(ta.value).toBe('');
      expect(ctx.sentInputs(socket)).toEqual(['粘贴内容']);

      // 3. Subsequent Chinese IME composition (keydown 229 + compositionstart/end) and CJK punctuation
      socket.sent.length = 0;
      dispatchKeydown(ctx.win, ta, { key: 'Process', keyCode: 229 });
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = 'houshu';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'houshu' }));
      ta.value = '后输';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '后输' }));
      dispatchInput(ctx.win, ta, { inputType: 'insertFromComposition', data: '后输' });
      vi.advanceTimersByTime(10);

      dispatchKeydown(ctx.win, ta, { key: 'Process', keyCode: 229 });
      ta.value = '后输，';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '，' });
      vi.advanceTimersByTime(10);

      expect(ctx.sentInputs(socket)).toEqual(['后输', '，']);
      expect(ta.value).toBe('后输，');
    } finally {
      ctx.session.dispose();
      ctx.close();
    }
  });

  it('clears textarea and shadow state on forced insertFromPaste, insertFromDrop, term.element paste, and term.paste()', async () => {
    vi.useFakeTimers();
    const ctx = createSeamWithRealXterm({
      mobile: false,
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Safari/605.1.15',
    });
    try {
      const { socket, ta, term } = await ctx.connect();

      // 1. Browser ignores preventDefault() and still fires insertFromPaste
      await simulateBrowserPaste(ctx.win, ta, '强插文本', { forceDefaultInsert: true });
      expect(ta.value).toBe('');
      socket.sent.length = 0;
      dispatchKeydown(ctx.win, ta, { key: 'Process', keyCode: 229 });
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '继续';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '继续' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['继续']);

      // 2. Drag-drop text (insertFromDrop)
      socket.sent.length = 0;
      ta.value = '继续拖拽文本';
      dispatchInput(ctx.win, ta, { inputType: 'insertFromDrop', data: '拖拽文本' });
      expect(ta.value).toBe('');
      dispatchKeydown(ctx.win, ta, { key: 'Process', keyCode: 229 });
      ta.value = '再输';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '再输' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['再输']);

      // 3. Paste targeting term.element instead of textarea
      socket.sent.length = 0;
      const elPasteEv = await simulateBrowserPaste(ctx.win, term.element, '容器粘贴', { textarea: ta });
      expect(elPasteEv.defaultPrevented).toBe(true);
      expect(ta.value).toBe('');
      expect(ctx.sentInputs(socket)).toEqual(['容器粘贴']);

      // Real workbench search input (outside term.element) must receive paste with zero terminal leakage
      socket.sent.length = 0;
      ctx.session.openSearch();
      const searchInput = ctx.win.document.querySelector('.wb-pane-search-input');
      expect(searchInput).not.toBeNull();
      expect(term.element.contains(searchInput)).toBe(false);
      const searchPasteEv = await simulateBrowserPaste(ctx.win, searchInput, '搜索词');
      expect(searchPasteEv.defaultPrevented).toBe(false);
      expect(searchInput.value).toBe('搜索词');
      expect(ctx.sentInputs(socket)).toEqual([]);

      // Even if an editable element is placed inside term.element, IME controller must isolate it from xterm paste
      socket.sent.length = 0;
      const childInput = ctx.win.document.createElement('input');
      term.element.appendChild(childInput);
      const childEv = await simulateBrowserPaste(ctx.win, childInput, '内嵌输入');
      expect(childEv.defaultPrevented).toBe(false);
      expect(childInput.value).toBe('内嵌输入');
      expect(ctx.sentInputs(socket)).toEqual([]);
      childInput.remove();

      // 4. Programmatic term.paste() resets syncedValue after prior IME text
      socket.sent.length = 0;
      dispatchKeydown(ctx.win, ta, { key: 'Process', keyCode: 229 });
      ta.value = '前缀';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '前缀' });
      vi.advanceTimersByTime(10);
      expect(ta.value).toBe('前缀');

      socket.sent.length = 0;
      term.paste('接口粘贴');
      expect(ta.value).toBe('');
      expect(ctx.sentInputs(socket)).toEqual(['接口粘贴']);

      socket.sent.length = 0;
      dispatchKeydown(ctx.win, ta, { key: 'Process', keyCode: 229 });
      ta.value = '尾段';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '尾段' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['尾段']);
    } finally {
      ctx.session.dispose();
      ctx.close();
    }
  });

  it('keeps right-click & Linux selection text for Copy without leaking into subsequent IME or direct input', async () => {
    vi.useFakeTimers();
    const ctx = createSeamWithRealXterm({
      mobile: false,
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
    });
    try {
      const { socket, ta, term } = await ctx.connect();
      term.write('\r\nhello world');
      vi.advanceTimersByTime(50);

      // 1. Real xterm rightClickHandler populates textarea.value with selection and selects it
      term.select(0, 1, 5);
      expect(term.getSelection()).toBe('hello');
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('hello');

      // Pure modifier + copy chord (Ctrl+Insert) must NOT wipe selection before native copy runs
      dispatchKeydown(ctx.win, ta, { key: 'Control', keyCode: 17, ctrlKey: true });
      dispatchKeydown(ctx.win, ta, { key: 'Insert', keyCode: 45, ctrlKey: true });
      expect(ta.value).toBe('hello');

      // Subsequent Chinese IME keydown (229) clears stale selection text cleanly before composing
      socket.sent.length = 0;
      dispatchKeydown(ctx.win, ta, { key: 'Process', keyCode: 229 });
      expect(ta.value).toBe('');
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '新输入';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '新输入' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['新输入']);

      // 2. Direct input (e.g. Emoji/dictation without keydown) after Linux mouse selection must not emit selected text
      term._core._selectionService._onLinuxMouseSelection.fire('linux选区');
      expect(ta.value).toBe('linux选区');
      socket.sent.length = 0;
      ta.value = '😀';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '😀', composed: false });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['😀']);
      expect(ta.value).toBe('');

      // 3. Compositionstart directly after right-click selection (without prior keydown) uses selection state safely
      term.select(0, 1, 5);
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('hello');
      ta.setSelectionRange(0, 5);
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '直接拼';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '直接拼' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['直接拼']);

      // 4. Right-click with NO selection after typing resets syncedValue so next char emits no DELs
      ta.value = '你好';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '你好' });
      vi.advanceTimersByTime(10);
      term.clearSelection();
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('');
      socket.sent.length = 0;
      ta.value = '，';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '，' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['，']);

      // 5. Direct input variants after right-click/Linux selection (null data, Shift held, and canceled composition)
      term.select(0, 1, 5);
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('hello');
      socket.sent.length = 0;
      ta.value = '直输';
      dispatchInput(ctx.win, ta, { inputType: 'insertReplacementText', data: null });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['直输']);

      term._core._selectionService._onLinuxMouseSelection.fire('linux选区');
      expect(ta.value).toBe('linux选区');
      socket.sent.length = 0;
      ta.value = '直输二';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: null });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['直输二']);

      term.select(0, 1, 5);
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      socket.sent.length = 0;
      dispatchKeydown(ctx.win, ta, { key: 'Shift', keyCode: 16, shiftKey: true });
      ta.value = '😀';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '😀', composed: true });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['😀']);

      // Canceled composition after external selection must NOT emit original selection 'hello'
      term.select(0, 1, 5);
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('hello');
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = 'zz';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zz' }));
      ta.value = 'hello';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual([]);

      // 6. Same-text replacement on external selection ('中文') must still emit '中文', while canceled composition sends []
      term.write('\x1b[2J\x1b[H中文');
      vi.advanceTimersByTime(50);
      term.select(0, 0, 4);
      expect(term.getSelection()).toBe('中文');

      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('中文');
      socket.sent.length = 0;
      ta.value = '中文';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: null });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['中文']);

      term.select(0, 0, 4);
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('中文');
      socket.sent.length = 0;
      ta.value = '中文';
      dispatchInput(ctx.win, ta, { inputType: 'insertReplacementText', data: null });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['中文']);

      term.select(0, 0, 4);
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('中文');
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = 'zhongwen';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zhongwen' }));
      ta.value = '中文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '中文' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['中文']);

      term.select(0, 0, 4);
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('中文');
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = 'zz';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zz' }));
      ta.value = '中文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual([]);

      // 7. Pending keydown(229) cancels safely, while compositionend commit survives same-task Linux/mousedown selection
      dispatchKeydown(ctx.win, ta, { key: 'Process', keyCode: 229 });
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      socket.sent.length = 0;
      vi.advanceTimersByTime(20);
      expect(ctx.sentInputs(socket)).toEqual([]);
      dispatchKeydown(ctx.win, ta, { key: 'Escape', keyCode: 27 });

      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '确认';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '确认' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      vi.advanceTimersByTime(20);
      expect(ctx.sentInputs(socket)).toEqual(['确认']);
      dispatchKeydown(ctx.win, ta, { key: 'Escape', keyCode: 27 });

      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '确认二';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '确认二' }));
      term.select(0, 0, 4);
      term.element.dispatchEvent(new ctx.win.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2, buttons: 2, clientX: 5, clientY: 5 }));
      vi.advanceTimersByTime(20);
      expect(ctx.sentInputs(socket)).toEqual(['确认二']);
      dispatchKeydown(ctx.win, ta, { key: 'Escape', keyCode: 27 });

      // Linux selection during active composition followed by cancel must NOT emit selection text
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = 'zh';
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '' }));
      vi.advanceTimersByTime(20);
      expect(ctx.sentInputs(socket)).toEqual([]);
    } finally {
      ctx.session.dispose();
      ctx.close();
    }
  });

  it('does not swallow identical paste inside IME dedupe window, flushes pending commit, and handles mid-composition paste', async () => {
    vi.useFakeTimers();
    for (const opts of [
      { mobile: false, delayMs: 10, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36' },
      { mobile: true, delayMs: 180, userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36' },
    ]) {
      const ctx = createSeamWithRealXterm({ mobile: opts.mobile, userAgent: opts.userAgent });
      try {
        const { socket, ta, term } = await ctx.connect();
        term._core.coreService.decPrivateModes.bracketedPasteMode = false;

        // 1. Commit '同词' and paste identical '同词' inside imeUntil window (DOM paste)
        ta.dispatchEvent(new ctx.win.Event('compositionstart'));
        ta.value = '同词';
        ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '同词' }));
        vi.advanceTimersByTime(opts.delayMs);
        expect(ctx.sentInputs(socket)).toEqual(['同词']);

        socket.sent.length = 0;
        const pasteEv = await simulateBrowserPaste(ctx.win, ta, '同词');
        expect(pasteEv.defaultPrevented).toBe(true);
        expect(ctx.sentInputs(socket)).toEqual(['同词']);

        dispatchKeydown(ctx.win, ta, { key: 'Process', keyCode: 229 });
        ta.dispatchEvent(new ctx.win.Event('compositionstart'));
        ta.value = '后';
        ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '后' }));
        vi.advanceTimersByTime(10);
        expect(ctx.sentInputs(socket)).toEqual(['同词', '后']);

        // 2. Programmatic term.paste() with identical word inside imeUntil window
        socket.sent.length = 0;
        ta.dispatchEvent(new ctx.win.Event('compositionstart'));
        ta.value = '后复词';
        ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '复词' }));
        vi.advanceTimersByTime(opts.delayMs);
        expect(ctx.sentInputs(socket)).toEqual(['复词']);

        socket.sent.length = 0;
        term.paste('复词');
        expect(ctx.sentInputs(socket)).toEqual(['复词']);

        // 3. Immediate paste right after compositionend before setTimeout(0) flushes prior text
        socket.sent.length = 0;
        ta.dispatchEvent(new ctx.win.Event('compositionstart'));
        ta.value = '前字';
        ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '前字' }));
        await simulateBrowserPaste(ctx.win, ta, 'P');
        vi.advanceTimersByTime(10);
        expect(ctx.sentInputs(socket)).toEqual(['前字', 'P']);

        // 4. Mid-composition paste (including real Meta+V keydown chord) sends pasted text without leaking unconfirmed pinyin
        socket.sent.length = 0;
        ta.dispatchEvent(new ctx.win.Event('compositionstart'));
        ta.value = 'zh';
        ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
        if (!opts.mobile) {
          dispatchKeydown(ctx.win, ta, { key: 'Meta', keyCode: 91, metaKey: true });
          dispatchKeydown(ctx.win, ta, { key: 'v', code: 'KeyV', keyCode: 86, metaKey: true });
        }
        await simulateBrowserPaste(ctx.win, ta, '粘');
        ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '' }));
        vi.advanceTimersByTime(10);
        expect(ctx.sentInputs(socket)).toEqual(['粘']);
      } finally {
        ctx.session.dispose();
        ctx.close();
      }
    }
  });

  it('preserves mobile persisted draft and swipe-up clear across empty-selection contextmenu (with and without refocus)', async () => {
    vi.useFakeTimers();
    const draftBoxScreen = [
      '────────────────────────────────────────────────',
      '> 全部优化一下',
      '────────────────────────────────────────────────',
    ].join('\r\n');
    for (const userAgent of [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
    ]) {
      const ctx = createSeamWithRealXterm({ mobile: true, userAgent, snapshotText: draftBoxScreen });
      try {
        const { socket, ta, term } = await ctx.connect();
        ta.focus();
        ta.dispatchEvent(new ctx.win.Event('compositionstart'));
        ta.value = '全部优化一下';
        ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '全部优化一下' }));
        vi.advanceTimersByTime(10);
        socket.sent.length = 0;

        // 1. Opening empty-selection contextmenu 10ms after commit must NOT cancel 150ms persistence timer
        term.clearSelection();
        term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
        expect(ta.value).toBe('');
        vi.advanceTimersByTime(160);
        expect(ctx.win.localStorage.getItem('anymux:mobile-ime-drafts:v1')).toContain('全部优化一下');

        // 2. Direct swipe-up delete while still focused (without blur/focus) restores baseline and emits 6 DELs
        const directBsEv = dispatchBeforeInput(ctx.win, ta, { inputType: 'deleteContentBackward', cancelable: true });
        expect(directBsEv.defaultPrevented).toBe(false);
        expect(ta.value).toBe('全部优化一下');
        ta.value = '';
        dispatchInput(ctx.win, ta, { inputType: 'deleteContentBackward', data: null });
        expect(ctx.sentInputs(socket)).toEqual(['\x7f\x7f\x7f\x7f\x7f\x7f']);
        expect(ctx.win.localStorage.getItem('anymux:mobile-ime-drafts:v1')).toBeNull();

        // 3. Re-commit, reopen keyboard, trigger empty-selection contextmenu, then blur/focus still restores 6 DELs
        socket.sent.length = 0;
        ta.dispatchEvent(new ctx.win.Event('compositionstart'));
        ta.value = '全部优化一下';
        ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '全部优化一下' }));
        vi.advanceTimersByTime(10);
        socket.sent.length = 0;
        ta.dispatchEvent(new ctx.win.Event('blur'));
        ctx.session.focus('%1');
        expect(ta.value).toBe('全部优化一下');

        term.clearSelection();
        term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
        expect(ta.value).toBe('');
        expect(ctx.win.localStorage.getItem('anymux:mobile-ime-drafts:v1')).toContain('全部优化一下');

        ta.dispatchEvent(new ctx.win.Event('blur'));
        ctx.session.focus('%1');
        expect(ta.value).toBe('全部优化一下');
        const bsEv = dispatchBeforeInput(ctx.win, ta, { inputType: 'deleteContentBackward', cancelable: true });
        if (!bsEv.defaultPrevented) {
          ta.value = '';
          dispatchInput(ctx.win, ta, { inputType: 'deleteContentBackward', data: null });
        }
        expect(ctx.sentInputs(socket)).toEqual(['\x7f\x7f\x7f\x7f\x7f\x7f']);
      } finally {
        ctx.session.dispose();
        ctx.close();
      }
    }
  });

  it('prevents duplicate paste on mobile after native paste followed by Chinese IME', async () => {
    vi.useFakeTimers();
    const ctx = createSeamWithRealXterm({ mobile: true });
    try {
      const { socket, ta } = await ctx.connect();

      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '前面';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '前面' }));
      vi.advanceTimersByTime(10);

      await simulateBrowserPaste(ctx.win, ta, '粘贴一段');
      expect(ta.value).toBe('');

      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '后面';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '后面' }));
      vi.advanceTimersByTime(10);

      expect(ctx.sentInputs(socket)).toEqual(['前面', '粘贴一段', '后面']);
    } finally {
      ctx.session.dispose();
      ctx.close();
    }
  });

  it('preserves prior synced text across Linux selection during composition and restores uncommitted composition on dispose', async () => {
    vi.useFakeTimers();
    // 1. Prior synced text -> compose -> Linux selection -> cancel restores prior text without re-emitting
    const ctx = createSeamWithRealXterm({ mobile: false });
    try {
      const { socket, ta, term } = await ctx.connect();
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['原文']);

      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      ta.value = '原文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual([]);

      ta.value = '原文新';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '新' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['新']);

      // Empty Linux selection during composition also preserves prior synced text baseline on cancel
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文新zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('');
      ta.value = '原文新';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual([]);

      ta.value = '原文新再';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '再' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['再']);
    } finally {
      ctx.session.dispose();
      ctx.close();
    }

    // 2. dispose() with uncommitted 'zh' or '原文zh' restores ta.value so reinstall emits clean '新'
    const env = createRealXtermEnv({ mobile: false });
    try {
      const sent = [];
      const term = new env.win.Terminal({ cols: 40, rows: 12 });
      term.open(env.host);
      const ta = term.textarea;
      let ctrl = installTerminalImeController(term, {
        globalObj: env.win,
        isMobile: () => false,
        sendInput: (d) => sent.push(d),
      });
      term.onData((data) => {
        const payload = ctrl.normalizeInputData(data);
        if (ctrl.isComposing() || ctrl.shouldSuppressData(payload)) return;
        sent.push(payload);
      });

      ta.dispatchEvent(new env.win.Event('compositionstart'));
      ta.value = 'zh';
      ta.dispatchEvent(new env.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      ctrl.dispose();
      expect(ta.value).toBe('');
      expect(term._core._compositionHelper._isComposing).toBe(false);
      expect(term._core._compositionHelper._isSendingComposition).toBe(false);

      ctrl = installTerminalImeController(term, {
        globalObj: env.win,
        isMobile: () => false,
        sendInput: (d) => sent.push(d),
      });
      sent.length = 0;
      ta.value = '新';
      dispatchInput(env.win, ta, { inputType: 'insertText', data: '新' });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['新']);

      // Synced '原文' + uncommitted 'zh' -> dispose restores '原文'
      sent.length = 0;
      ta.dispatchEvent(new env.win.Event('compositionstart'));
      ta.value = '新zh';
      ta.dispatchEvent(new env.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      ctrl.dispose();
      expect(ta.value).toBe('新');

      ctrl = installTerminalImeController(term, {
        globalObj: env.win,
        isMobile: () => false,
        sendInput: (d) => sent.push(d),
      });
      sent.length = 0;
      ta.value = '新后';
      dispatchInput(env.win, ta, { inputType: 'insertText', data: '后' });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['后']);
      ctrl.dispose();
      term.dispose();
    } finally {
      env.close();
    }
  });

  it('does not swallow explicit external-selection same-text replacement inside imeGuard window and keeps same-task draft persistence', async () => {
    vi.useFakeTimers();
    // 1. Explicit external-selection same-text replacement within dedupe window
    const ctx = createSeamWithRealXterm({ mobile: false, snapshotText: '中文\r\n> ' });
    try {
      const { socket, ta, term } = await ctx.connect();
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '中文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '中文' }));
      vi.advanceTimersByTime(25);
      expect(ctx.sentInputs(socket)).toEqual(['中文']);

      socket.sent.length = 0;
      term.select(0, 0, 4);
      expect(term.getSelection()).toBe('中文');
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('中文');
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: null });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['中文']);

      socket.sent.length = 0;
      term.select(0, 0, 4);
      expect(term.getSelection()).toBe('中文');
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('中文');
      dispatchInput(ctx.win, ta, { inputType: 'insertReplacementText', data: null });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['中文']);
    } finally {
      ctx.session.dispose();
      ctx.close();
    }

    // 2. Mobile 0ms same-task compositionend -> empty-selection contextmenu still schedules draft persistence
    const draftBoxScreen = [
      '────────────────────────────────────────────────',
      '> 全部优化一下',
      '────────────────────────────────────────────────',
    ].join('\r\n');
    const mobileCtx = createSeamWithRealXterm({ mobile: true, snapshotText: draftBoxScreen });
    try {
      const { socket, ta, term } = await mobileCtx.connect();
      ta.focus();
      ta.dispatchEvent(new mobileCtx.win.Event('compositionstart'));
      ta.value = '全部优化一下';
      ta.dispatchEvent(new mobileCtx.win.CompositionEvent('compositionend', { data: '全部优化一下' }));
      term.clearSelection();
      term.element.dispatchEvent(new mobileCtx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(mobileCtx.sentInputs(socket)).toEqual(['全部优化一下']);
      expect(ta.value).toBe('');

      socket.sent.length = 0;
      vi.advanceTimersByTime(180);
      expect(mobileCtx.win.localStorage.getItem('anymux:mobile-ime-drafts:v1')).toContain('全部优化一下');

      const directBsEv = dispatchBeforeInput(mobileCtx.win, ta, { inputType: 'deleteContentBackward', cancelable: true });
      expect(directBsEv.defaultPrevented).toBe(false);
      expect(ta.value).toBe('全部优化一下');
      ta.value = '';
      dispatchInput(mobileCtx.win, ta, { inputType: 'deleteContentBackward', data: null });
      expect(mobileCtx.sentInputs(socket)).toEqual(['\x7f\x7f\x7f\x7f\x7f\x7f']);
    } finally {
      mobileCtx.session.dispose();
      mobileCtx.close();
    }
  });

  it('ignores pure image paste inside embedded editable children while preserving terminal helper textarea image upload', async () => {
    vi.useFakeTimers();
    const ctx = createSeamWithRealXterm({ mobile: false });
    try {
      const { socket, ta, term } = await ctx.connect();
      ctx.win.eval(TERMINAL_UPLOAD_SOURCE);
      let fetchCalls = 0;
      const uploadedPastes = [];
      ctx.win.fetch = async () => {
        fetchCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { path: '/tmp/paste-1.png', nativePath: '/tmp/paste-1.png' } }),
        };
      };
      const uninstallUpload = ctx.win.TerminalUpload.install(term.element, {
        serverId: () => 'local',
        isCurrent: () => true,
        paste: (text) => {
          uploadedPastes.push(text);
          return true;
        },
        notify: () => {},
      });

      const input = ctx.win.document.createElement('input');
      const disabledContentInput = ctx.win.document.createElement('input');
      disabledContentInput.setAttribute('contenteditable', 'false');
      const noteTextarea = ctx.win.document.createElement('textarea');
      noteTextarea.className = 'embedded-note';
      const disabledContentTextarea = ctx.win.document.createElement('textarea');
      disabledContentTextarea.setAttribute('contenteditable', 'false');
      const richBox = ctx.win.document.createElement('div');
      richBox.setAttribute('contenteditable', 'true');
      const richChild = ctx.win.document.createElement('span');
      const nonEditableIsland = ctx.win.document.createElement('span');
      nonEditableIsland.setAttribute('contenteditable', 'false');
      richBox.append(richChild, nonEditableIsland);
      term.element.append(input, disabledContentInput, noteTextarea, disabledContentTextarea, richBox);

      const dispatchImagePaste = (target) => {
        const img = new ctx.win.File(['png-bytes'], 'clipboard.png', { type: 'image/png' });
        const ev = new ctx.win.Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clipboardData', {
          configurable: true,
          value: {
            items: [{ kind: 'file', type: 'image/png', getAsFile: () => img }],
            files: [img],
            getData: () => '',
          },
        });
        target.dispatchEvent(ev);
        return ev;
      };

      for (const editableTarget of [input, disabledContentInput, noteTextarea, disabledContentTextarea, richBox, richChild]) {
        const ev = dispatchImagePaste(editableTarget);
        expect(ev.defaultPrevented).toBe(false);
        expect(fetchCalls).toBe(0);
        expect(uploadedPastes).toEqual([]);
        expect(ctx.sentInputs(socket)).toEqual([]);
      }

      const islandPasteEv = dispatchImagePaste(nonEditableIsland);
      expect(islandPasteEv.defaultPrevented).toBe(true);
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
      expect(fetchCalls).toBe(1);
      expect(uploadedPastes).toEqual(['/tmp/paste-1.png']);

      // Plain-text paste on nonEditableIsland (<span contenteditable="false">) bubbles cleanly to terminal host,
      // while editable children (<input>/<textarea>/[contenteditable="true"]/child <span>) stay isolated from terminal paste handling.
      const hostReceivedTexts = [];
      const hostBubblePaste = (ev) => {
        const txt = ev.clipboardData?.getData?.('text/plain') || '';
        if (txt) hostReceivedTexts.push(txt);
      };
      term.element.addEventListener('paste', hostBubblePaste);
      const dispatchTextPaste = (target, text) => {
        const ev = new ctx.win.Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'clipboardData', {
          configurable: true,
          value: {
            items: [{ kind: 'string', type: 'text/plain' }],
            files: [],
            getData: (type) => (type === 'text/plain' ? text : ''),
          },
        });
        target.dispatchEvent(ev);
        return ev;
      };
      for (const blockedTarget of [input, disabledContentInput, noteTextarea, disabledContentTextarea, richBox, richChild]) {
        dispatchTextPaste(blockedTarget, `blocked-${blockedTarget.tagName}`);
      }
      expect(hostReceivedTexts).toEqual([]);
      expect(ctx.sentInputs(socket)).toEqual([]);

      dispatchTextPaste(nonEditableIsland, 'helloSpan');
      expect(hostReceivedTexts).toEqual(['helloSpan']);
      expect(ctx.sentInputs(socket)).toEqual(['helloSpan']);
      socket.sent.length = 0;
      term.element.removeEventListener('paste', hostBubblePaste);

      const termPasteEv = dispatchImagePaste(ta);
      expect(termPasteEv.defaultPrevented).toBe(true);
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
      expect(fetchCalls).toBe(2);
      expect(uploadedPastes).toEqual(['/tmp/paste-1.png', '/tmp/paste-1.png']);
      expect(ctx.sentInputs(socket)).toEqual([]);
      uninstallUpload();
    } finally {
      ctx.session.dispose();
      ctx.close();
    }
  });

  it('handles immediate cancel/confirm after Linux selection, same-task incremental diffs, trailing insertFromComposition, and same-text dispose', async () => {
    vi.useFakeTimers();
    const ctx = createSeamWithRealXterm({ mobile: false, snapshotText: '原文\r\n> ' });
    try {
      const { socket, ta, term } = await ctx.connect();

      // 1a. P1 #1: Sync '原文' -> compose '原文zh' -> Linux select -> cancel -> immediate (0ms) insertText('新') -> ['新']
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['原文']);

      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      ta.value = '原文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '' }));
      // Zero timer advance before next direct input
      ta.value = '原文新';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '新' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['新']);

      // 1b. P1 #1: Confirm '原文新中' after Linux selection during active composition -> emits only ['中']
      for (const selText of ['hello', '']) {
        socket.sent.length = 0;
        const prior = ta.value;
        ta.dispatchEvent(new ctx.win.Event('compositionstart'));
        ta.value = `${prior}zh`;
        ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
        term._core._selectionService._onLinuxMouseSelection.fire(selText);
        ta.value = `${prior}中`;
        ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '中' }));
        vi.advanceTimersByTime(10);
        expect(ctx.sentInputs(socket)).toEqual(['中']);
      }

      // 1c. P1 #2 (Round 5): Sync '原文' -> replace '文' with Linux select 'hello' -> confirm '原字' emits '\x7f字'
      ta.dispatchEvent(new ctx.win.Event('blur'));
      ta.dispatchEvent(new ctx.win.Event('focus'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['原文']);

      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      ta.value = '原字';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '字' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['\x7f字']);

      // 1d. Important #1a & #1b: Canceled composition over external selection 'hello' + 0ms append '新', and '原文' -> '原文副本' cancel
      term.write('\x1b[2J\x1b[Hhello\r\n> ');
      vi.advanceTimersByTime(50);
      term.select(0, 0, 5);
      expect(term.getSelection()).toBe('hello');
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('hello');
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = 'hellozh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      ta.value = 'hello';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '' }));
      ta.value += '新';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '新' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['新']);

      // Direct insertText append over active externalSelection 'hello'
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      socket.sent.length = 0;
      ta.value = 'hello新';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '新' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['新']);

      // '原文' -> compose -> Linux select '原文副本' -> cancel leaving '原文副本' emits []
      ta.dispatchEvent(new ctx.win.Event('blur'));
      ta.dispatchEvent(new ctx.win.Event('focus'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['原文']);

      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('原文副本');
      ta.value = '原文副本';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual([]);

      // 2. P1 #3: Same-task (0ms) compositionend -> empty-selection contextmenu uses incremental diff
      // AND trailing insertFromComposition restoring full value must NOT re-emit '优化全域'
      ta.dispatchEvent(new ctx.win.Event('blur'));
      ta.dispatchEvent(new ctx.win.Event('focus'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '优化';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '优化' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['优化']);

      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '优化全域';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '全域' }));
      term.clearSelection();
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      ta.value = '优化全域';
      dispatchInput(ctx.win, ta, { inputType: 'insertFromComposition', data: '全域' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['全域']);

      socket.sent.length = 0;
      ta.value = '优化全域！';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '！' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['！']);

      // Trailing insertFromComposition with data: null (via lastCommittedValue match) also suppressed
      ta.dispatchEvent(new ctx.win.Event('blur'));
      ta.dispatchEvent(new ctx.win.Event('focus'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '优化';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '优化' }));
      vi.advanceTimersByTime(10);
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '优化全域';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '全域' }));
      term.clearSelection();
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      ta.value = '优化全域';
      dispatchInput(ctx.win, ta, { inputType: 'insertFromComposition', data: null });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['全域']);

      // Same-task replacement '原文' -> '原字' -> 0ms contextmenu emits '\x7f字'
      ta.dispatchEvent(new ctx.win.Event('blur'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('focus'));
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['原文']);

      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原字';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '原字' }));
      term.clearSelection();
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ctx.sentInputs(socket)).toEqual(['\x7f字']);

      // P1 #1 (Round 6): Cancel restoring pre-synced suffix '原文zh' must NOT strip 'zh'
      ta.dispatchEvent(new ctx.win.Event('blur'));
      ta.dispatchEvent(new ctx.win.Event('focus'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '原文zh' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['原文zh']);

      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      ta.value = '原文zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual([]);

      // P1 #2 (Round 6): Full right-click mousedown(button=2) -> contextmenu -> trailing insertFromComposition(data:null) + follow-up '！'
      ta.dispatchEvent(new ctx.win.Event('blur'));
      ta.dispatchEvent(new ctx.win.Event('focus'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '优化';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '优化' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['优化']);

      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '优化全域';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '全域' }));
      term.clearSelection();
      term.element.dispatchEvent(new ctx.win.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2, clientX: 5, clientY: 5 }));
      term.element.dispatchEvent(new ctx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      ta.value = '优化全域';
      dispatchInput(ctx.win, ta, { inputType: 'insertFromComposition', data: null });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['全域']);

      socket.sent.length = 0;
      ta.value = '优化全域！';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '！' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['！']);

      // P1 #3 (Round 6): Non-overlapping '文' -> '字' across Linux selection 'hello' emits '\x7f字'
      ta.dispatchEvent(new ctx.win.Event('blur'));
      ta.dispatchEvent(new ctx.win.Event('focus'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '文' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['文']);

      socket.sent.length = 0;
      ta.setSelectionRange(0, 1);
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = 'zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      ta.value = '字';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '字' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['\x7f字']);

      // P1 #4 (Round 6): Delayed DOM confirm ('原文zh' + compositionend('中')) corrects DOM and avoids '\x7fzh！' / 'zh' leak
      ta.dispatchEvent(new ctx.win.Event('blur'));
      ta.dispatchEvent(new ctx.win.Event('focus'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      socket.sent.length = 0;

      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '中' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['中']);
      expect(ta.value).toBe('原文中');

      socket.sent.length = 0;
      ta.value += '！';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '！' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['！']);

      // Immediate (0ms) next compositionstart after delayed DOM confirm also emits ['中', '新'] without 'zh'
      ta.dispatchEvent(new ctx.win.Event('blur'));
      ta.dispatchEvent(new ctx.win.Event('focus'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      socket.sent.length = 0;

      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '中' }));
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value += '新';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '新' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['中', '新']);

      // Round-7 P1 #1 (Workbench): Pre-synced '原文zh' with mid-edit replacing '文' -> '中' keeps original trailing 'zh'
      ta.dispatchEvent(new ctx.win.Event('blur'));
      ta.dispatchEvent(new ctx.win.Event('focus'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '原文zh' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['原文zh']);

      socket.sent.length = 0;
      ta.setSelectionRange(1, 2);
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      ta.value = '原中zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '中' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['\x7f\x7f\x7f中zh']);
      expect(ta.value).toBe('原中zh');

      // Round-7 P1 #2 (Workbench): Linux selection colliding with confirm suffix ('选中'/'中') or baseline ('中'/'hello'/'中')
      ta.dispatchEvent(new ctx.win.Event('blur'));
      ta.dispatchEvent(new ctx.win.Event('focus'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('选中');
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '中' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['中']);
      expect(ta.value).toBe('原文中');

      ta.dispatchEvent(new ctx.win.Event('blur'));
      ta.dispatchEvent(new ctx.win.Event('focus'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '中';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '中' }));
      vi.advanceTimersByTime(10);
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '中zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '中' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['中']);
      expect(ta.value).toBe('中中');

      // Round-7 P1 #3 (Workbench): 0ms direct insertText('！') after delayed-DOM compositionend('中')
      ta.dispatchEvent(new ctx.win.Event('blur'));
      ta.dispatchEvent(new ctx.win.Event('focus'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '中' }));
      ta.value = '原文zh！';
      dispatchInput(ctx.win, ta, { inputType: 'insertText', data: '！' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['中', '！']);
      expect(ta.value).toBe('原文中！');

      // Round-7 P1 #5 (Workbench): compositionend('中') or replacing '文' -> '字' while DOM still holds Linux selection 'hello'
      ta.dispatchEvent(new ctx.win.Event('blur'));
      ta.dispatchEvent(new ctx.win.Event('focus'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      socket.sent.length = 0;

      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      expect(ta.value).toBe('hello');
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '中' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['中']);
      expect(ta.value).toBe('原文中');

      // Replace '文' -> Linux 'hello' while DOM still holds 'hello' -> confirm '字' -> '\x7f字'
      ta.dispatchEvent(new ctx.win.Event('blur'));
      ta.dispatchEvent(new ctx.win.Event('focus'));
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      socket.sent.length = 0;

      ta.setSelectionRange(1, 2);
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '原zh';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      expect(ta.value).toBe('hello');
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '字' }));
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['\x7f字']);
      expect(ta.value).toBe('原字');

      // Delayed DOM update: compositionend('中') while area.value still holds preedit '原文zh' emits '中', NOT 'zh'
      for (const triggerSelection of [false, true]) {
        ta.dispatchEvent(new ctx.win.Event('blur'));
        ta.dispatchEvent(new ctx.win.Event('focus'));
        socket.sent.length = 0;
        ta.dispatchEvent(new ctx.win.Event('compositionstart'));
        ta.value = '原文';
        ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '原文' }));
        vi.advanceTimersByTime(10);
        socket.sent.length = 0;

        ta.dispatchEvent(new ctx.win.Event('compositionstart'));
        ta.value = '原文zh';
        ta.dispatchEvent(new ctx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
        ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '中' }));
        if (triggerSelection) {
          term._core._selectionService._onLinuxMouseSelection.fire('原文');
        }
        vi.advanceTimersByTime(10);
        expect(ctx.sentInputs(socket)).toEqual(['中']);
      }

      // 3. Important #1: compositionend('确认') -> 0ms Linux select 'hello' -> trailing insertFromComposition does NOT leak 'hello'
      socket.sent.length = 0;
      ta.dispatchEvent(new ctx.win.Event('focus'));
      ta.dispatchEvent(new ctx.win.Event('compositionstart'));
      ta.value = '确认';
      ta.dispatchEvent(new ctx.win.CompositionEvent('compositionend', { data: '确认' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      dispatchInput(ctx.win, ta, { inputType: 'insertFromComposition', data: '确认' });
      vi.advanceTimersByTime(10);
      expect(ctx.sentInputs(socket)).toEqual(['确认']);
      expect(ta.value).toBe('hello');
    } finally {
      ctx.session.dispose();
      ctx.close();
    }

    // 4. P1 #2: dispose() when area.value === syncedValue ('原文') with Linux selection collapses caret on reinstall (both composing and pending flush)
    const env = createRealXtermEnv({ mobile: false });
    try {
      const sent = [];
      const term = new env.win.Terminal({ cols: 40, rows: 12 });
      term.open(env.host);
      const ta = term.textarea;
      let ctrl = installTerminalImeController(term, {
        globalObj: env.win,
        isMobile: () => false,
        sendInput: (d) => sent.push(d),
      });
      term.onData((data) => {
        const payload = ctrl.normalizeInputData(data);
        if (ctrl.isComposing() || ctrl.shouldSuppressData(payload)) return;
        sent.push(payload);
      });

      for (const waitPendingFlush of [false, true]) {
        sent.length = 0;
        ta.value = '';
        ta.dispatchEvent(new env.win.Event('compositionstart'));
        ta.value = '原文';
        ta.dispatchEvent(new env.win.CompositionEvent('compositionend', { data: '原文' }));
        vi.advanceTimersByTime(10);
        expect(sent).toEqual(['原文']);

        sent.length = 0;
        ta.dispatchEvent(new env.win.Event('compositionstart'));
        ta.value = '原文zh';
        ta.dispatchEvent(new env.win.CompositionEvent('compositionupdate', { data: 'zh' }));
        if (waitPendingFlush) {
          ta.dispatchEvent(new env.win.CompositionEvent('compositionend', { data: '' }));
        }
        term._core._selectionService._onLinuxMouseSelection.fire('原文');
        expect(ta.selectionStart).toBe(0);
        expect(ta.selectionEnd).toBe(2);

        ctrl.dispose();
        expect(sent).toEqual([]);
        expect(ta.value).toBe('原文');
        expect(ta.selectionStart).toBe(2);
        expect(ta.selectionEnd).toBe(2);

        ctrl = installTerminalImeController(term, {
          globalObj: env.win,
          isMobile: () => false,
          sendInput: (d) => sent.push(d),
        });
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        ta.value = `${ta.value.slice(0, start)}新${ta.value.slice(end)}`;
        ta.setSelectionRange(start + 1, start + 1);
        dispatchInput(env.win, ta, { inputType: 'insertReplacementText', data: '新' });
        vi.advanceTimersByTime(10);
        expect(sent).toEqual(['新']);
      }
      ctrl.dispose();
      term.dispose();
    } finally {
      env.close();
    }

    // Important #2 (Mobile): Enter after right-click 'hello' does NOT leak 'hello', emits only '\r'
    const mobEnterCtx = createSeamWithRealXterm({ mobile: true, snapshotText: 'hello\r\n> ' });
    try {
      const { socket, ta, term } = await mobEnterCtx.connect();
      term.select(0, 0, 5);
      term.element.dispatchEvent(new mobEnterCtx.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('hello');
      socket.sent.length = 0;
      const enterEv = dispatchBeforeInput(mobEnterCtx.win, ta, { inputType: 'insertLineBreak', cancelable: true });
      expect(enterEv.defaultPrevented).toBe(true);
      vi.advanceTimersByTime(10);
      expect(mobEnterCtx.sentInputs(socket)).toEqual(['\r']);
    } finally {
      mobEnterCtx.session.dispose();
      mobEnterCtx.close();
    }

    // Important #1 & Round-7 #4 (ESM): verifyDraftPresentInTerminal skips agy footer ('ctx 44%'), preserves genuine dual-rule box,
    // and rejects history above single/adjacent rules for both visible & hidden cursor on 40/48 cols
    for (const cols of [40, 48]) {
      const ruleEnv = createRealXtermEnv({ mobile: true });
      try {
        const rule = '────────────────────────────────────────────────';
        const rTerm = new ruleEnv.win.Terminal({ cols, rows: 12 });
        rTerm.open(ruleEnv.host);
        for (const hiddenCursor of [false, true]) {
          rTerm._core.coreService.isCursorHidden = hiddenCursor;
          for (const validScreen of [
            [rule, '> 全部优化一下', rule].join('\r\n'),
            [rule, '> 全部优化一下', rule, 'ctx 44%'].join('\r\n'),
            [rule, '> 全部优化一下', '● Working', rule, 'ctx 44%'].join('\r\n'),
          ]) {
            rTerm.write(`\x1b[2J\x1b[H${validScreen}`);
            vi.advanceTimersByTime(50);
            expect(verifyDraftPresentInTerminal(rTerm, '全部优化一下')).toBe(true);
            expect(verifyDraftPresentInTerminal(rTerm, 'Working')).toBe(false);
          }

          for (const staleScreen of [
            ['> 全部优化一下', rule, '> ', rule].join('\r\n'),
            ['> 全部优化一下', rule, rule].join('\r\n'),
            ['> 全部优化一下', rule].join('\r\n'),
            ['> 全部优化一下', rule, 'ctx 44%'].join('\r\n'),
            ['> 全部优化一下', rule, '', 'ctx 44%'].join('\r\n'),
            ['> 全部优化一下', rule, rule, 'ctx 44%'].join('\r\n'),
            ['history: 全部优化一下', 'ctx 44%'].join('\r\n'),
            ['history: 全部优化一下', '', 'ctx 44%'].join('\r\n'),
            [rule, 'Password: 全部优化一下', rule, 'ctx 44%'].join('\r\n'),
            [rule, '> user', 'Password: 全部优化一下', rule, 'ctx 44%'].join('\r\n'),
            [rule, '> user', '│ Password: 全部优化一下 │', rule, 'ctx 44%'].join('\r\n'),
            [rule, '> user', '请输入密码：全部优化一下', rule, 'ctx 44%'].join('\r\n'),
            [rule, '> user', '│ 输入密码: 全部优化一下 │', rule, 'ctx 44%'].join('\r\n'),
            [rule, '> user', '请重新输入登录密码：全部优化一下', rule, 'ctx 44%'].join('\r\n'),
            ['❯ 1. 全部优化一下'].join('\r\n'),
            ['$ 全部优化一下', 'ctx 44%'].join('\r\n'),
            ['> 全部优化一下', ''].join('\r\n'),
            ...(hiddenCursor
              ? [
                [rule, '全部优化一下', rule].join('\r\n'),
                ['> 全部优化一下'].join('\r\n'),
                ['> 全部优化一下', '● Working'].join('\r\n'),
                ['> 全部优化一下', '', '● Working'].join('\r\n'),
              ]
              : []),
          ]) {
            rTerm.write(`\x1b[2J\x1b[H${staleScreen}`);
            vi.advanceTimersByTime(50);
            expect(verifyDraftPresentInTerminal(rTerm, '全部优化一下')).toBe(false);
          }
          rTerm.write(`\x1b[2J\x1b[H${[rule, '● Working', rule, 'ctx 44%'].join('\r\n')}`);
          vi.advanceTimersByTime(50);
          expect(verifyDraftPresentInTerminal(rTerm, 'Working')).toBe(false);
        }
        rTerm.dispose();
      } finally {
        ruleEnv.close();
      }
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

  it('prevents desktop duplicate paste in legacy terminal.js and restores patched methods on dispose()', async () => {
    vi.useFakeTimers();
    const env = createRealXtermEnv({
      mobile: false,
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
    });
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
      const origCorePaste = term._core.paste;
      const origCoreInputEvent = term._core._inputEvent;
      const origCoreKeyDown = term._core._keyDown;
      win.terminalState.term = term;
      term._imeController = win._installLegacyTerminalImeController(term);
      term.onData((data) => {
        const ime = term._imeController;
        const payload = ime.normalizeInputData(data);
        if (ime.isComposing() || ime.shouldSuppressData(payload)) return;
        sent.push(payload);
      });

      const ta = term.textarea;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '先输';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '先输' }));
      vi.advanceTimersByTime(10);

      sent.length = 0;
      const pasteEv = await simulateBrowserPaste(win, ta, '桌面粘贴');
      expect(pasteEv.defaultPrevented).toBe(true);
      expect(ta.value).toBe('');
      expect(sent).toEqual(['桌面粘贴']);

      // Forced insertFromPaste, insertFromDrop, term.paste(), contextmenu, and follow-up Chinese IME
      await simulateBrowserPaste(win, ta, '强插', { forceDefaultInsert: true });
      expect(ta.value).toBe('');

      ta.value = '拖拽';
      dispatchInput(win, ta, { inputType: 'insertFromDrop', data: '拖拽' });
      expect(ta.value).toBe('');

      sent.length = 0;
      term.paste('程序粘贴');
      expect(ta.value).toBe('');
      expect(sent).toEqual(['程序粘贴']);

      term.write('\r\nselectedText');
      vi.advanceTimersByTime(50);
      term.select(0, 1, 12);
      term.element.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('selectedText');

      sent.length = 0;
      dispatchKeydown(win, ta, { key: 'Process', keyCode: 229 });
      expect(ta.value).toBe('');
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '后输';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '后输' }));
      vi.advanceTimersByTime(10);

      dispatchKeydown(win, ta, { key: 'Process', keyCode: 229 });
      ta.value = '后输，';
      dispatchInput(win, ta, { inputType: 'insertText', data: '，' });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['后输', '，']);

      // Identical paste within imeUntil window + immediate post-compositionend paste + direct input after selection
      term._core.coreService.decPrivateModes.bracketedPasteMode = false;
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '后输，同词';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '同词' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['同词']);

      sent.length = 0;
      const samePasteEv = await simulateBrowserPaste(win, ta, '同词');
      expect(samePasteEv.defaultPrevented).toBe(true);
      expect(sent).toEqual(['同词']);

      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '前字';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '前字' }));
      await simulateBrowserPaste(win, ta, 'P');
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['前字', 'P']);

      term.select(0, 1, 12);
      term.element.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('selectedText');
      sent.length = 0;
      ta.value = '直输';
      dispatchInput(win, ta, { inputType: 'insertReplacementText', data: null });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['直输']);

      // Canceled composition after selection sends nothing, while same-text confirm sends 'selectedText'
      term.select(0, 1, 12);
      term.element.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = 'zz';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zz' }));
      ta.value = 'selectedText';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual([]);

      term.select(0, 1, 12);
      term.element.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      sent.length = 0;
      ta.value = 'selectedText';
      dispatchInput(win, ta, { inputType: 'insertReplacementText', data: null });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['selectedText']);

      // Mid-composition Cmd+V chord does not prematurely flush pinyin 'zh'
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = 'zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      dispatchKeydown(win, ta, { key: 'Meta', keyCode: 91, metaKey: true });
      dispatchKeydown(win, ta, { key: 'v', code: 'KeyV', keyCode: 86, metaKey: true });
      await simulateBrowserPaste(win, ta, '粘');
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['粘']);

      // Same-task compositionend + Linux selection keeps committed text
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '确认';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '确认' }));
      term._core._selectionService._onLinuxMouseSelection.fire('selectedText');
      vi.advanceTimersByTime(20);
      expect(sent).toEqual(['确认']);
      dispatchKeydown(win, ta, { key: 'Escape', keyCode: 27 });

      // Dispose mid-composition restores area.value to prior synced text and resets helper flags
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = 'zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      expect(term._core._compositionHelper._isComposing).toBe(true);
      term._imeController.dispose();
      expect(ta.value).toBe('');
      expect(term._core._compositionHelper._isComposing).toBe(false);
      expect(term._core._compositionHelper._isSendingComposition).toBe(false);
      expect(term._core.paste).toBe(origCorePaste);
      expect(term._core._inputEvent).toBe(origCoreInputEvent);
      expect(term._core._keyDown).toBe(origCoreKeyDown);

      term._imeController = win._installLegacyTerminalImeController(term);
      sent.length = 0;
      ta.value = '新';
      dispatchInput(win, ta, { inputType: 'insertText', data: '新' });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['新']);

      // Synced text + Linux selection during composition -> cancel restores prior text without re-emitting
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '新zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      ta.value = '新';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual([]);

      ta.value = '新后';
      dispatchInput(win, ta, { inputType: 'insertText', data: '后' });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['后']);

      // Dispose while composing over synced text restores synced value
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '新后zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._imeController.dispose();
      expect(ta.value).toBe('新后');

      term._imeController = win._installLegacyTerminalImeController(term);
      sent.length = 0;
      ta.value = '新后尾';
      dispatchInput(win, ta, { inputType: 'insertText', data: '尾' });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['尾']);

      // Explicit external-selection same-text replacement within imeGuard window is not swallowed
      term.write('\r\n中文');
      vi.advanceTimersByTime(50);
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '新后尾中文';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中文' }));
      vi.advanceTimersByTime(25);
      expect(sent).toEqual(['中文']);

      sent.length = 0;
      term.select(0, 2, 4);
      expect(term.getSelection()).toBe('中文');
      term.element.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('中文');
      dispatchInput(win, ta, { inputType: 'insertText', data: null });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['中文']);

      sent.length = 0;
      term.select(0, 2, 4);
      expect(term.getSelection()).toBe('中文');
      term.element.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('中文');
      dispatchInput(win, ta, { inputType: 'insertReplacementText', data: null });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['中文']);

      // Immediate cancel & confirm after Linux selection (P1 #1), 0ms contextmenu incremental diff (P1 #3), trailing insertFromComposition, and same-text dispose (P1 #2)
      // Round-7 P1 #1/#2/#3 (Legacy): suffix-strip regression, Linux selection colliding with suffix/baseline, and 0ms insertText after delayed DOM
      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '原文zh' }));
      vi.advanceTimersByTime(10);
      sent.length = 0;
      ta.setSelectionRange(1, 2);
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      ta.value = '原中zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['\x7f\x7f\x7f中zh']);
      expect(ta.value).toBe('原中zh');

      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('选中');
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['中']);
      expect(ta.value).toBe('原文中');

      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '中';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
      vi.advanceTimersByTime(10);
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '中zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['中']);
      expect(ta.value).toBe('中中');

      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
      ta.value = '原文zh！';
      dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['中', '！']);
      expect(ta.value).toBe('原文中！');

      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['原文']);

      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      ta.value = '原文';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
      ta.value = '原文新';
      dispatchInput(win, ta, { inputType: 'insertText', data: '新' });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['新']);

      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文新zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      ta.value = '原文新中';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['中']);

      // Replace '原文' -> '原字' across Linux selection + delayed DOM confirm '原文zh' + compositionend('中')
      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['原文']);

      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      ta.value = '原字';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '字' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['\x7f字']);

      for (const triggerSelection of [false, true]) {
        ta.dispatchEvent(new win.Event('blur'));
        ta.dispatchEvent(new win.Event('focus'));
        sent.length = 0;
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '原文' }));
        vi.advanceTimersByTime(10);
        sent.length = 0;

        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
        if (triggerSelection) {
          term._core._selectionService._onLinuxMouseSelection.fire('原文');
        }
        vi.advanceTimersByTime(10);
        expect(sent).toEqual(['中']);
      }

      // Canceled external selection append + '原文副本' cancel without leaking '副本'
      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = 'hellozh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      ta.value = 'hello';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
      ta.value += '新';
      dispatchInput(win, ta, { inputType: 'insertText', data: '新' });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['新']);

      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      sent.length = 0;
      ta.value = 'hello新';
      dispatchInput(win, ta, { inputType: 'insertText', data: '新' });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['新']);

      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('原文副本');
      ta.value = '原文副本';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual([]);

      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '优化';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '优化' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['优化']);

      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '优化全域';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '全域' }));
      term.clearSelection();
      term.element.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      ta.value = '优化全域';
      dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '全域' });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['全域']);

      sent.length = 0;
      ta.value = '优化全域！';
      dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['！']);

      // Full right-click mousedown(button=2) -> contextmenu -> trailing insertFromComposition(data:null) + follow-up '！' (Legacy P1 #2)
      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '优化';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '优化' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['优化']);

      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '优化全域';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '全域' }));
      term.clearSelection();
      term.element.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2, clientX: 5, clientY: 5 }));
      term.element.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      ta.value = '优化全域';
      dispatchInput(win, ta, { inputType: 'insertFromComposition', data: null });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['全域']);

      sent.length = 0;
      ta.value = '优化全域！';
      dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['！']);

      // Legacy P1 #1, #3, #4, #5: cancel restoring '原文zh', non-overlapping '文'->'字', delayed DOM + '！'/immediate next composition, and Linux 'hello' during compositionend('中')/'字'
      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '原文zh' }));
      vi.advanceTimersByTime(10);
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      ta.value = '原文zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual([]);

      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '文';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '文' }));
      vi.advanceTimersByTime(10);
      sent.length = 0;
      ta.setSelectionRange(0, 1);
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = 'zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      ta.value = '字';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '字' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['\x7f字']);

      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['中']);
      expect(ta.value).toBe('原文中');
      sent.length = 0;
      ta.value += '！';
      dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['！']);

      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value += '新';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '新' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['中', '新']);

      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['中']);
      expect(ta.value).toBe('原文中');

      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原文';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '原文' }));
      vi.advanceTimersByTime(10);
      sent.length = 0;
      ta.setSelectionRange(1, 2);
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '原zh';
      ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '字' }));
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['\x7f字']);
      expect(ta.value).toBe('原字');

      ta.dispatchEvent(new win.Event('blur'));
      ta.dispatchEvent(new win.Event('focus'));
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '确认';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '确认' }));
      term._core._selectionService._onLinuxMouseSelection.fire('hello');
      dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '确认' });
      vi.advanceTimersByTime(10);
      expect(sent).toEqual(['确认']);
      expect(ta.value).toBe('hello');

      for (const waitPendingFlush of [false, true]) {
        ta.dispatchEvent(new win.Event('blur'));
        ta.dispatchEvent(new win.Event('focus'));
        sent.length = 0;
        ta.value = '';
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '原文' }));
        vi.advanceTimersByTime(10);
        expect(sent).toEqual(['原文']);

        sent.length = 0;
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        if (waitPendingFlush) {
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
        }
        term._core._selectionService._onLinuxMouseSelection.fire('原文');
        expect(ta.selectionStart).toBe(0);
        expect(ta.selectionEnd).toBe(2);

        term._imeController.dispose();
        expect(sent).toEqual([]);
        expect(ta.value).toBe('原文');
        expect(ta.selectionStart).toBe(2);
        expect(ta.selectionEnd).toBe(2);

        term._imeController = win._installLegacyTerminalImeController(term);
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        ta.value = `${ta.value.slice(0, start)}新${ta.value.slice(end)}`;
        ta.setSelectionRange(start + 1, start + 1);
        dispatchInput(win, ta, { inputType: 'insertReplacementText', data: '新' });
        vi.advanceTimersByTime(10);
        expect(sent).toEqual(['新']);
      }

      term._imeController.dispose();
      term.dispose();
    } finally {
      env.close();
    }
  });

  it('preserves mobile persisted draft across empty-selection contextmenu in legacy terminal.js', async () => {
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
      term.write('> 全部优化一下');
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
      ta.focus();
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '全部优化一下';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '全部优化一下' }));
      vi.advanceTimersByTime(10);
      sent.length = 0;

      // 10ms menu -> 160ms persist check + direct swipe without refocus
      term.clearSelection();
      term.element.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('');
      vi.advanceTimersByTime(160);
      expect(win.localStorage.getItem('anymux:mobile-ime-drafts:v1')).toContain('全部优化一下');

      const directBsEv = dispatchBeforeInput(win, ta, { inputType: 'deleteContentBackward', cancelable: true });
      expect(directBsEv.defaultPrevented).toBe(false);
      ta.value = '';
      dispatchInput(win, ta, { inputType: 'deleteContentBackward', data: null });
      expect(sent).toEqual(['\x7f\x7f\x7f\x7f\x7f\x7f']);

      // Re-commit, reopen keyboard, contextmenu, blur/focus restore
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '全部优化一下';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '全部优化一下' }));
      vi.advanceTimersByTime(10);
      sent.length = 0;

      ta.dispatchEvent(new win.Event('blur'));
      expect(term._imeController.restoreDraftBeforeFocus()).toBe(true);
      expect(ta.value).toBe('全部优化一下');

      term.clearSelection();
      term.element.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(ta.value).toBe('');

      ta.dispatchEvent(new win.Event('blur'));
      expect(term._imeController.restoreDraftBeforeFocus()).toBe(true);
      expect(ta.value).toBe('全部优化一下');

      // Clear restored draft, then 0ms same-task compositionend -> empty-selection contextmenu also schedules persistence
      dispatchBeforeInput(win, ta, { inputType: 'deleteContentBackward', cancelable: true });
      ta.value = '';
      dispatchInput(win, ta, { inputType: 'deleteContentBackward', data: null });
      win.localStorage.clear();
      ta.focus();
      sent.length = 0;
      ta.dispatchEvent(new win.Event('compositionstart'));
      ta.value = '全部优化一下';
      ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '全部优化一下' }));
      term.clearSelection();
      term.element.dispatchEvent(new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      expect(sent).toEqual(['全部优化一下']);
      expect(ta.value).toBe('');
      sent.length = 0;
      vi.advanceTimersByTime(180);
      expect(win.localStorage.getItem('anymux:mobile-ime-drafts:v1')).toContain('全部优化一下');

      const directZeroBsEv = dispatchBeforeInput(win, ta, { inputType: 'deleteContentBackward', cancelable: true });
      expect(directZeroBsEv.defaultPrevented).toBe(false);
      expect(ta.value).toBe('全部优化一下');
      ta.value = '';
      dispatchInput(win, ta, { inputType: 'deleteContentBackward', data: null });
      expect(sent).toEqual(['\x7f\x7f\x7f\x7f\x7f\x7f']);

      term._imeController.dispose();
      term.dispose();
    } finally {
      env.close();
    }

    // Bordered dual-rule composer box draft verification and adjacent-rule history isolation in legacy terminal.js (Important #4 & Round-5 #2)
    for (const cols of [40, 48]) {
      const boxEnv = createRealXtermEnv({ mobile: true });
      try {
        const sent = [];
        boxEnv.win.eval(`
          var terminalState = { ws: { readyState: 1, _ended: false, send: function (raw) { window.__sentInputs.push(JSON.parse(raw).data); } }, term: null };
          function _sendTermData(d) { terminalState.ws.send(JSON.stringify({ type: 'input', data: d })); if (terminalState.term && terminalState.term._imeController) terminalState.term._imeController.resetBuffer(); }
        `);
        boxEnv.win.__sentInputs = sent;
        const imeSlice = TERMINAL_LEGACY_SOURCE.slice(
          TERMINAL_LEGACY_SOURCE.indexOf('var _imeSegmenter ='),
          TERMINAL_LEGACY_SOURCE.indexOf('// === Mount Terminal Instance ==='),
        );
        boxEnv.win.eval(imeSlice);

        const rule = '────────────────────────────────────────────────';
        const boxTerm = new boxEnv.win.Terminal({ cols, rows: 12 });
        boxTerm.open(boxEnv.host);
        boxTerm.write([rule, '> 全部优化一下', rule].join('\r\n'));
        vi.advanceTimersByTime(50);
        boxEnv.win.terminalState.term = boxTerm;
        boxTerm._imeController = boxEnv.win._installLegacyTerminalImeController(boxTerm, { draftKey: 'local|1|%1' });
        boxTerm.onData((data) => {
          const ime = boxTerm._imeController;
          const payload = ime.normalizeInputData(data);
          if (ime.isComposing() || ime.shouldSuppressData(payload)) return;
          sent.push(payload);
        });

        const ta = boxTerm.textarea;
        ta.focus();
        ta.dispatchEvent(new boxEnv.win.Event('compositionstart'));
        ta.value = '全部优化一下';
        ta.dispatchEvent(new boxEnv.win.CompositionEvent('compositionend', { data: '全部优化一下' }));
        boxTerm.clearSelection();
        boxTerm.element.dispatchEvent(new boxEnv.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
        expect(sent).toEqual(['全部优化一下']);
        sent.length = 0;
        vi.advanceTimersByTime(180);
        expect(boxEnv.win.localStorage.getItem('anymux:mobile-ime-drafts:v1')).toContain('全部优化一下');

        ta.dispatchEvent(new boxEnv.win.Event('blur'));
        expect(boxTerm._imeController.restoreDraftBeforeFocus()).toBe(true);
        expect(ta.value).toBe('全部优化一下');

        const bsEv = dispatchBeforeInput(boxEnv.win, ta, { inputType: 'deleteContentBackward', cancelable: true });
        expect(bsEv.defaultPrevented).toBe(false);
        ta.value = '';
        dispatchInput(boxEnv.win, ta, { inputType: 'deleteContentBackward', data: null });
        expect(sent).toEqual(['\x7f\x7f\x7f\x7f\x7f\x7f']);

        // Empty bordered box, adjacent double rule, single rule, and agy footer layouts must match (visible & hidden cursor)
        for (const hiddenCursor of [false, true]) {
          boxTerm._core.coreService.isCursorHidden = hiddenCursor;
          for (const validScreen of [
            [rule, '> 全部优化一下', rule].join('\r\n'),
            [rule, '> 全部优化一下', rule, 'ctx 44%'].join('\r\n'),
            [rule, '> 全部优化一下', '● Working', rule, 'ctx 44%'].join('\r\n'),
          ]) {
            boxTerm.write(`\x1b[2J\x1b[H${validScreen}`);
            vi.advanceTimersByTime(50);
            boxEnv.win.localStorage.setItem('anymux:mobile-ime-drafts:v1', JSON.stringify({
              'local|1|%1': { draft: '全部优化一下', updatedAt: Date.now() },
            }));
            ta.dispatchEvent(new boxEnv.win.Event('blur'));
            expect(boxTerm._imeController.restoreDraftBeforeFocus()).toBe(true);
            expect(ta.value).toBe('全部优化一下');
          }

          boxTerm.write(`\x1b[2J\x1b[H${[rule, '● Working', rule, 'ctx 44%'].join('\r\n')}`);
          vi.advanceTimersByTime(50);
          boxEnv.win.localStorage.setItem('anymux:mobile-ime-drafts:v1', JSON.stringify({
            'local|1|%1': { draft: 'Working', updatedAt: Date.now() },
          }));
          ta.dispatchEvent(new boxEnv.win.Event('blur'));
          expect(boxTerm._imeController.restoreDraftBeforeFocus()).toBe(false);
          expect(ta.value).toBe('');

          for (const staleScreen of [
            ['> 全部优化一下', rule, '> ', rule].join('\r\n'),
            ['> 全部优化一下', rule, rule].join('\r\n'),
            ['> 全部优化一下', rule].join('\r\n'),
            ['> 全部优化一下', rule, 'ctx 44%'].join('\r\n'),
            ['> 全部优化一下', rule, '', 'ctx 44%'].join('\r\n'),
            ['> 全部优化一下', rule, rule, 'ctx 44%'].join('\r\n'),
            ['history: 全部优化一下', 'ctx 44%'].join('\r\n'),
            ['history: 全部优化一下', '', 'ctx 44%'].join('\r\n'),
            [rule, 'Password: 全部优化一下', rule, 'ctx 44%'].join('\r\n'),
            [rule, '> user', 'Password: 全部优化一下', rule, 'ctx 44%'].join('\r\n'),
            [rule, '> user', '│ Password: 全部优化一下 │', rule, 'ctx 44%'].join('\r\n'),
            [rule, '> user', '请输入密码：全部优化一下', rule, 'ctx 44%'].join('\r\n'),
            [rule, '> user', '│ 输入密码: 全部优化一下 │', rule, 'ctx 44%'].join('\r\n'),
            [rule, '> user', '请重新输入登录密码：全部优化一下', rule, 'ctx 44%'].join('\r\n'),
            ['❯ 1. 全部优化一下'].join('\r\n'),
            ['$ 全部优化一下', 'ctx 44%'].join('\r\n'),
            ['> 全部优化一下', ''].join('\r\n'),
            ...(hiddenCursor
              ? [
                [rule, '全部优化一下', rule].join('\r\n'),
                ['> 全部优化一下'].join('\r\n'),
                ['> 全部优化一下', '● Working'].join('\r\n'),
                ['> 全部优化一下', '', '● Working'].join('\r\n'),
              ]
              : []),
          ]) {
            boxTerm.write(`\x1b[2J\x1b[H${staleScreen}`);
            vi.advanceTimersByTime(50);
            boxEnv.win.localStorage.setItem('anymux:mobile-ime-drafts:v1', JSON.stringify({
              'local|1|%1': { draft: '全部优化一下', updatedAt: Date.now() },
            }));
            ta.dispatchEvent(new boxEnv.win.Event('blur'));
            expect(boxTerm._imeController.restoreDraftBeforeFocus()).toBe(false);
            expect(ta.value).toBe('');
          }
        }

        // Legacy Mobile Enter after right-click 'hello' does NOT leak 'hello', emits only '\r'
        boxTerm.write('\x1b[2J\x1b[Hhello\r\n> ');
        vi.advanceTimersByTime(50);
        boxTerm.select(0, 0, 5);
        boxTerm.element.dispatchEvent(new boxEnv.win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
        expect(ta.value).toBe('hello');
        sent.length = 0;
        const enterEv = dispatchBeforeInput(boxEnv.win, ta, { inputType: 'insertLineBreak', cancelable: true });
        expect(enterEv.defaultPrevented).toBe(true);
        vi.advanceTimersByTime(10);
        expect(sent).toEqual(['\r']);

        boxTerm._imeController.dispose();
        boxTerm.dispose();
      } finally {
        boxEnv.close();
      }
    }
  });

  it('installTerminalImeController works cleanly with incomplete _core or element stubs', async () => {
    vi.useFakeTimers();
    const dom = new JSDOM('<!doctype html><html><body><textarea></textarea></body></html>', { url: 'https://panel.test/' });
    try {
      const ta = dom.window.document.querySelector('textarea');
      const sent = [];
      const ctrl = installTerminalImeController({ textarea: ta, _core: {}, element: {} }, {
        globalObj: dom.window,
        isMobile: () => true,
        sendInput: (d) => sent.push(d),
      });
      const pasteEv = await simulateBrowserPaste(dom.window, ta, 'stubPaste');
      expect(pasteEv.defaultPrevented).toBe(false);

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

  it('guards partial _core services and _compositionView stubs without classList across both controllers', async () => {
    vi.useFakeTimers();
    const dom = new JSDOM('<!doctype html><html><body><textarea></textarea><div id="host"></div></body></html>', { url: 'https://panel.test/' });
    try {
      const ta = dom.window.document.querySelector('textarea');
      const sent = [];
      const helperStub = {
        _isComposing: false,
        _isSendingComposition: false,
        _compositionView: {},
        compositionstart() {},
        compositionupdate() {},
        compositionend() {},
        _finalizeComposition() {},
        _handleAnyTextareaChanges() {},
        keydown() { return true; },
      };
      const partialCtrl = installTerminalImeController({
        textarea: ta,
        _core: { coreService: {}, optionsService: {}, _compositionHelper: helperStub },
        element: {},
      }, {
        globalObj: dom.window,
        isMobile: () => false,
        sendInput: (d) => sent.push(d),
      });
      const pasteEv = await simulateBrowserPaste(dom.window, ta, 'partialStub');
      expect(pasteEv.defaultPrevented).toBe(false);

      ta.dispatchEvent(new dom.window.Event('compositionstart'));
      helperStub.compositionstart();
      helperStub._finalizeComposition(true);
      expect(() => partialCtrl.dispose()).not.toThrow();

      // Legacy controller parity with partial _core and _compositionView lacking classList (including mobile beforeinput sendCr/sendSeq)
      const legacyEnv = createRealXtermEnv({ mobile: true });
      try {
        const legacySent = [];
        legacyEnv.win.__legacyPartialSent = legacySent;
        legacyEnv.win.eval(`
          var terminalState = { ws: { readyState: 1, _ended: false, send: function () {} }, term: null };
          function _sendTermData(d) { window.__legacyPartialSent.push(d); }
        `);
        const imeSlice = TERMINAL_LEGACY_SOURCE.slice(
          TERMINAL_LEGACY_SOURCE.indexOf('var _imeSegmenter ='),
          TERMINAL_LEGACY_SOURCE.indexOf('// === Mount Terminal Instance ==='),
        );
        legacyEnv.win.eval(imeSlice);
        const lta = legacyEnv.win.document.createElement('textarea');
        legacyEnv.host.appendChild(lta);
        const lHelper = {
          _isComposing: false,
          _isSendingComposition: false,
          _compositionView: {},
          compositionstart() {},
          compositionupdate() {},
          compositionend() {},
          _finalizeComposition() {},
          _handleAnyTextareaChanges() {},
          keydown() { return true; },
        };
        const legacyPartialCtrl = legacyEnv.win._installLegacyTerminalImeController({
          textarea: lta,
          _core: { coreService: {}, optionsService: {}, _compositionHelper: lHelper },
          element: {},
        });
        const lPasteEv = await simulateBrowserPaste(legacyEnv.win, lta, 'legacyPartialStub');
        expect(lPasteEv.defaultPrevented).toBe(false);
        lta.value = '';
        legacyPartialCtrl.resetBuffer();
        legacySent.length = 0;

        const lEnterEv = dispatchBeforeInput(legacyEnv.win, lta, { inputType: 'insertLineBreak', cancelable: true });
        expect(lEnterEv.defaultPrevented).toBe(true);
        const lDelEv = dispatchBeforeInput(legacyEnv.win, lta, { inputType: 'deleteContentBackward', cancelable: true });
        expect(lDelEv.defaultPrevented).toBe(true);
        const lLineDelEv = dispatchBeforeInput(legacyEnv.win, lta, { inputType: 'deleteSoftLineBackward', cancelable: true });
        expect(lLineDelEv.defaultPrevented).toBe(true);
        expect(legacySent).toEqual(['\r', '\x7f', '\x15']);

        lHelper.compositionstart();
        lHelper._finalizeComposition(true);
        expect(() => legacyPartialCtrl.dispose()).not.toThrow();
      } finally {
        legacyEnv.close();
      }
    } finally {
      dom.window.close();
    }
  });

  it('handles Round-9 candidate-prefix extensions, Linux selection post-composition edits/cancels, and Meta+V delayed DOM restoration across ESM, Seam, and Legacy', async () => {
    vi.useFakeTimers();
    const setupHarness = async (mode) => {
      const macUa = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
      if (mode === 'Seam') {
        const seamCtx = createSeamWithRealXterm({ mobile: false, userAgent: macUa });
        Object.defineProperty(seamCtx.win.navigator, 'platform', { configurable: true, value: 'MacIntel' });
        const { term, socket, ta } = await seamCtx.connect();
        return {
          win: seamCtx.win,
          term,
          ta,
          sent: () => seamCtx.sentInputs(socket),
          clear: () => { socket.sent.length = 0; },
          reset: () => {
            ta.dispatchEvent(new seamCtx.win.Event('blur'));
            ta.value = '';
            socket.sent.length = 0;
          },
          cleanup: () => {
            seamCtx.session.dispose();
            seamCtx.close();
          },
        };
      }
      const env = createRealXtermEnv({ mobile: false, userAgent: macUa });
      Object.defineProperty(env.win.navigator, 'platform', { configurable: true, value: 'MacIntel' });
      const out = [];
      const term = new env.win.Terminal({ cols: 48, rows: 12 });
      term.open(env.host);
      let ctrl;
      let off;
      if (mode === 'Legacy') {
        env.win.__round9Sent = out;
        env.win.eval(`
          var terminalState = { ws: { readyState: 1, _ended: false, send: function (raw) { window.__round9Sent.push(JSON.parse(raw).data); } }, term: null };
          function _sendTermData(d) { window.__round9Sent.push(d); }
        `);
        const imeSlice = TERMINAL_LEGACY_SOURCE.slice(
          TERMINAL_LEGACY_SOURCE.indexOf('var _imeSegmenter ='),
          TERMINAL_LEGACY_SOURCE.indexOf('// === Mount Terminal Instance ==='),
        );
        env.win.eval(imeSlice);
        env.win.terminalState.term = term;
        ctrl = env.win._installLegacyTerminalImeController(term, {});
        term._imeController = ctrl;
        off = term.onData((data) => {
          const payload = ctrl.normalizeInputData(data);
          if (!ctrl.isComposing() && !ctrl.shouldSuppressData(payload)) out.push(payload);
        });
      } else {
        ctrl = installTerminalImeController(term, {
          globalObj: env.win,
          isMobile: () => false,
          sendInput: (d) => out.push(d),
        });
        term._imeController = ctrl;
        off = term.onData((data) => {
          const payload = ctrl.normalizeInputData(data);
          if (!ctrl.isComposing() && !ctrl.shouldSuppressData(payload)) out.push(payload);
        });
      }
      return {
        win: env.win,
        term,
        ta: term.textarea,
        sent: () => out.slice(),
        clear: () => { out.length = 0; },
        reset: () => {
          ctrl.resetBuffer({ force: true });
          out.length = 0;
        },
        cleanup: () => {
          off.dispose();
          ctrl.dispose();
          term.dispose();
          env.close();
        },
      };
    };

    for (const mode of ['ESM', 'Seam', 'Legacy']) {
      const h = await setupHarness(mode);
      const { win, term, ta } = h;
      const syncBase = (base = '原文') => {
        h.reset();
        ta.value = base;
        dispatchInput(win, ta, { inputType: 'insertText', data: base });
        vi.advanceTimersByTime(10);
        expect(ta.value).toBe(base);
        expect(h.sent().join('')).toBe(base);
        h.clear();
      };
      try {
        // P1-1: preedit is a prefix of candidate ('中' -> '中国') + insertFromComposition + 0ms '！'
        syncBase('原文');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文中';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: '中' }));
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中国' }));
        ta.value = '原文中国';
        dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中国' });
        ta.value = '原文中国！';
        dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['中国', '！']);
        expect(ta.value).toBe('原文中国！');

        // Opposite cancel case with preedit '中': DOM stays '原文中' vs restored '原文', then 0ms '！'
        syncBase('原文');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文中';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: '中' }));
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
        ta.value = '原文中！';
        dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['！']);
        expect(ta.value).toBe('原文！');

        // P1-2: Linux selection ('hello' and '') during composition -> end('中') + setRangeText('！') / trailing insertFromComposition
        for (const selText of ['hello', '']) {
          // Repro A: setRangeText('！') on Linux selection + 0ms insertText('！')
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          term._core._selectionService._onLinuxMouseSelection.fire(selText);
          expect(ta.value).toBe(selText);
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
          ta.setRangeText('！', ta.selectionStart, ta.selectionEnd, 'end');
          dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['中', '！']);
          expect(ta.value).toBe('原文中！');

          // Repro B: trailing insertFromComposition replaces Linux selection with '中'
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          term._core._selectionService._onLinuxMouseSelection.fire(selText);
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
          ta.value = '中';
          dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['中']);
          expect(ta.value).toBe('原文中');

          // Combined Repro B+A: insertFromComposition ('中') + 0ms insertText('！') ('中！')
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          term._core._selectionService._onLinuxMouseSelection.fire(selText);
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
          ta.value = '中';
          dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
          ta.value = '中！';
          dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['中', '！']);
          expect(ta.value).toBe('原文中！');

          // P1-3: Linux selection during composition -> cancel end('') while DOM still holds selText -> delayed insertFromComposition(null) restoring '原文' -> input '新'
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          term._core._selectionService._onLinuxMouseSelection.fire(selText);
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
          ta.value = '原文';
          dispatchInput(win, ta, { inputType: 'insertFromComposition', data: null });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual([]);
          ta.value = '原文新';
          dispatchInput(win, ta, { inputType: 'insertText', data: '新' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['新']);
          expect(ta.value).toBe('原文新');
        }

        // P1-4: Meta+V and programmatic core.paste interrupting composition -> delayed end('') restoring '原文' / '原文zh' + trailing insertFromComposition
        for (const restoredDom of ['原文', '原文zh']) {
          for (const viaProgrammaticPaste of [false, true]) {
            syncBase('原文');
            ta.dispatchEvent(new win.Event('compositionstart'));
            ta.value = '原文zh';
            ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
            if (viaProgrammaticPaste) {
              term.paste('粘');
            } else {
              dispatchKeydown(win, ta, { key: 'Meta', keyCode: 91, metaKey: true });
              dispatchKeydown(win, ta, { key: 'v', code: 'KeyV', keyCode: 86, metaKey: true });
              await simulateBrowserPaste(win, ta, '粘');
            }
            ta.value = restoredDom;
            ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
            ta.value = restoredDom;
            dispatchInput(win, ta, { inputType: 'insertFromComposition', data: null });
            vi.advanceTimersByTime(10);
            expect(h.sent()).toEqual(['粘']);
            expect(ta.value).toBe('');

            // Next typed input and Enter must still flow normally
            ta.value = '新';
            dispatchInput(win, ta, { inputType: 'insertText', data: '新' });
            vi.advanceTimersByTime(10);
            dispatchKeydown(win, ta, { key: 'Enter', keyCode: 13 });
            expect(h.sent()).toEqual(['粘', '新', '\r']);
          }
        }

        // Round-10 P1-A: post-timer late insertFromComposition('中') after 8ms flush restores '原文中' instead of dropping '原文'
        for (const selText of ['hello', '']) {
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          term._core._selectionService._onLinuxMouseSelection.fire(selText);
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['中']);
          expect(ta.value).toBe('原文中');
          ta.value = '中';
          dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
          expect(ta.value).toBe('原文中');
          ta.setRangeText('！', ta.selectionStart, ta.selectionEnd, 'end');
          dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['中', '！']);
          expect(ta.value).toBe('原文中！');

          // Round-10 P1-C: DOM restores '原文zh' after Linux selection before compositionend('中') -> emits ['中'], DOM '原文中'
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          term._core._selectionService._onLinuxMouseSelection.fire(selText);
          ta.value = '原文zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['中']);
          expect(ta.value).toBe('原文中');
        }

        // Round-10 P1-B: same-text real insertText after Linux selection or cancel retype must not be swallowed
        for (const ch of ['！', '中']) {
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          term._core._selectionService._onLinuxMouseSelection.fire(ch);
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
          dispatchBeforeInput(win, ta, { inputType: 'insertText', data: ch });
          ta.setRangeText(ch, ta.selectionStart, ta.selectionEnd, 'end');
          dispatchInput(win, ta, { inputType: 'insertText', data: ch });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['中', ch]);
          expect(ta.value).toBe(`原文中${ch}`);
        }
        for (const ch of ['中', 'a']) {
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = `原文${ch}`;
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: ch }));
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
          ta.value = '原文';
          dispatchBeforeInput(win, ta, { inputType: 'insertText', data: ch });
          ta.setRangeText(ch, ta.selectionStart, ta.selectionEnd, 'end');
          dispatchInput(win, ta, { inputType: 'insertText', data: ch });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual([ch]);
          expect(ta.value).toBe(`原文${ch}`);
        }

        // Empty baseline + empty Linux selection ('') + end('中') + '！', and empty baseline + append to 'hello'
        syncBase('');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = 'zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        term._core._selectionService._onLinuxMouseSelection.fire('');
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
        ta.setRangeText('！', ta.selectionStart, ta.selectionEnd, 'end');
        dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['中', '！']);
        expect(ta.value).toBe('中！');

        syncBase('');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = 'zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        term._core._selectionService._onLinuxMouseSelection.fire('hello');
        ta.setSelectionRange(5, 5);
        ta.setRangeText('中', 5, 5, 'end');
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['中']);
        expect(ta.value).toBe('中');

        // Round-10 P1-D: toolbar/upload paste pattern calling term.paste(...) + resetBuffer() preserves interruptedComposition
        syncBase('原文');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        term.paste('/tmp/p.png');
        if (term._imeController) term._imeController.resetBuffer();
        ta.value = '原文zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
        ta.value = '原文zh';
        dispatchInput(win, ta, { inputType: 'insertFromComposition', data: null });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['/tmp/p.png']);
        expect(ta.value).toBe('');

        // Round-11 P1-A (175ms+ beyond 150ms imeUntil): late insertFromComposition('中') after timer flush still restores '原文中'
        for (const selText of ['hello', '']) {
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          term._core._selectionService._onLinuxMouseSelection.fire(selText);
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['中']);
          vi.advanceTimersByTime(175);
          ta.value = '中';
          dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
          expect(ta.value).toBe('原文中');
          ta.setRangeText('！', ta.selectionStart, ta.selectionEnd, 'end');
          dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['中', '！']);
          expect(ta.value).toBe('原文中！');
        }

        // Round-11 P1-B: B-repeat (empty baseline + empty sel + end('中') + real beforeinput+input '中') AND B-dup-noDOM/short/full (duplicate insertText without beforeinput)
        syncBase('');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = 'zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        term._core._selectionService._onLinuxMouseSelection.fire('');
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
        dispatchBeforeInput(win, ta, { inputType: 'insertText', data: '中' });
        ta.setRangeText('中', ta.selectionStart, ta.selectionEnd, 'end');
        dispatchInput(win, ta, { inputType: 'insertText', data: '中' });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['中', '中']);
        expect(ta.value).toBe('中中');

        for (const dupDom of ['优化', '原文优化']) {
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文youhua';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'youhua' }));
          term._core._selectionService._onLinuxMouseSelection.fire('hello');
          ta.value = dupDom;
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '优化' }));
          dispatchInput(win, ta, { inputType: 'insertText', data: '优化' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['优化']);
          expect(ta.value).toBe('原文优化');
        }

        // Round-11 P1-C: premature DOM restore to baseline ('原文') before end('中') + cancel/confirm late '原文zh'
        for (const selText of ['hello', '']) {
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          term._core._selectionService._onLinuxMouseSelection.fire(selText);
          ta.value = '原文';
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['中']);
          expect(ta.value).toBe('原文中');
          vi.advanceTimersByTime(12);
          ta.value = '中';
          dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
          ta.setRangeText('！', ta.selectionStart, ta.selectionEnd, 'end');
          dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['中', '！']);
          expect(ta.value).toBe('原文中！');

          // C-cancel + late preedit
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          term._core._selectionService._onLinuxMouseSelection.fire(selText);
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
          vi.advanceTimersByTime(20);
          ta.value = '原文zh';
          dispatchInput(win, ta, { inputType: 'insertFromComposition', data: null });
          ta.setRangeText('！', ta.selectionStart, ta.selectionEnd, 'end');
          dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['！']);
          expect(ta.value).toBe('原文！');

          // C-confirm + late preedit
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          term._core._selectionService._onLinuxMouseSelection.fire(selText);
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
          vi.advanceTimersByTime(20);
          ta.value = '原文zh';
          dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
          ta.setRangeText('！', ta.selectionStart, ta.selectionEnd, 'end');
          dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['中', '！']);
          expect(ta.value).toBe('原文中！');
        }

        // Round-11 P1-D: D-175, D-interleave (typing '新' before late '原文' cancel/restore), and D-delayedcommit
        syncBase('原文');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        dispatchKeydown(win, ta, { key: 'Meta', keyCode: 91, metaKey: true });
        dispatchKeydown(win, ta, { key: 'v', code: 'KeyV', keyCode: 86, metaKey: true });
        await simulateBrowserPaste(win, ta, '粘');
        ta.value = '原文zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
        vi.advanceTimersByTime(175);
        ta.value = '原文';
        dispatchInput(win, ta, { inputType: 'insertFromComposition', data: null });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['粘']);
        expect(ta.value).toBe('');

        syncBase('原文');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        term.paste('粘');
        ta.value = '原文zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
        dispatchBeforeInput(win, ta, { inputType: 'insertText', data: '新' });
        ta.setRangeText('新', ta.selectionStart, ta.selectionEnd, 'end');
        dispatchInput(win, ta, { inputType: 'insertText', data: '新' });
        vi.advanceTimersByTime(10);
        ta.value = '原文';
        dispatchInput(win, ta, { inputType: 'insertFromComposition', data: null });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['粘', '新']);
        expect(ta.value).toBe('新');

        syncBase('原文');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        term.paste('粘');
        ta.value = '原文中';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['粘', '中']);
        expect(ta.value).toBe('中');

        // Round-12 P1 #1: post-timer (12ms short DOM & 175ms+ full DOM) duplicate insertText without beforeinput,
        // while preserving genuine repeat input with beforeinput
        for (const selText of ['hello', '']) {
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文youhua';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'youhua' }));
          term._core._selectionService._onLinuxMouseSelection.fire(selText);
          ta.value = '优化';
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '优化' }));
          vi.advanceTimersByTime(12);
          expect(h.sent()).toEqual(['优化']);
          expect(ta.value).toBe('原文优化');

          ta.value = '优化';
          dispatchInput(win, ta, { inputType: 'insertText', data: '优化' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['优化']);
          expect(ta.value).toBe('原文优化');

          vi.advanceTimersByTime(175);
          ta.value = '原文优化';
          dispatchInput(win, ta, { inputType: 'insertText', data: '优化' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['优化']);
          expect(ta.value).toBe('原文优化');

          dispatchBeforeInput(win, ta, { inputType: 'insertText', data: '优化' });
          ta.setRangeText('优化', ta.selectionStart, ta.selectionEnd, 'end');
          dispatchInput(win, ta, { inputType: 'insertText', data: '优化' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['优化', '优化']);
          expect(ta.value).toBe('原文优化优化');
        }

        // Round-12 P1 #2: delayed commit ('中') after paste('粘') when DOM stays '原文zh', '', or '原文中' + trailing insertFromComposition
        for (const delayedDom of ['原文zh', '', '原文中']) {
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          term.paste('粘');
          ta.value = delayedDom;
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
          if (delayedDom === '原文中') {
            ta.value = '原文中';
            dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
          }
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['粘', '中']);
          expect(ta.value).toBe('中');
          vi.advanceTimersByTime(20);
          ta.value = '原文中';
          dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
          expect(h.sent()).toEqual(['粘', '中']);
          expect(ta.value).toBe('中');
        }

        // Round-12 P1 #3: late deleteCompositionText(null, DOM='') -> insertFromComposition('中') -> '！' emits zero stray DELs
        for (const selText of ['hello', '', null]) {
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          if (selText !== null) term._core._selectionService._onLinuxMouseSelection.fire(selText);
          ta.value = '原文中';
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
          vi.advanceTimersByTime(15);
          expect(h.sent()).toEqual(['中']);
          ta.value = '';
          dispatchInput(win, ta, { inputType: 'deleteCompositionText', data: null });
          ta.value = '中';
          dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
          expect(ta.value).toBe('原文中');
          ta.setRangeText('！', ta.selectionStart, ta.selectionEnd, 'end');
          dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['中', '！']);
          expect(ta.value).toBe('原文中！');
        }

        // Round-12 P1 #4: empty baseline '' -> update('zh') -> Linux sel ('hello' / '') -> cancel & confirm + late preedit 'zh'
        for (const selText of ['hello', '']) {
          syncBase('');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = 'zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          term._core._selectionService._onLinuxMouseSelection.fire(selText);
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
          vi.advanceTimersByTime(15);
          ta.value = 'zh';
          dispatchInput(win, ta, { inputType: 'insertFromComposition', data: null });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual([]);
          expect(ta.value).toBe('');

          syncBase('');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = 'zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          term._core._selectionService._onLinuxMouseSelection.fire(selText);
          ta.setRangeText('中', 0, ta.value.length, 'end');
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
          vi.advanceTimersByTime(15);
          expect(h.sent()).toEqual(['中']);
          ta.value = 'zh';
          dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['中']);
          expect(ta.value).toBe('中');
        }

        // Round-12 Important #1: Backspace clears committed '中' to '', late insertFromComposition('中') must not revive '中'
        syncBase('');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = 'zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        ta.value = '中';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['中']);
        expect(ta.value).toBe('中');
        dispatchBeforeInput(win, ta, { inputType: 'deleteContentBackward', data: null });
        ta.value = '';
        dispatchInput(win, ta, { inputType: 'deleteContentBackward', data: null });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['中', '\x7f']);
        expect(ta.value).toBe('');
        ta.value = '中';
        dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['中', '\x7f']);
        expect(ta.value).toBe('');

        // Round-11 Shadow DOM <input> paste & image upload isolation + Round-12 Important #2 (sibling non-editable <span> after inner stopPropagation)
        const shadowHost = win.document.createElement('div');
        term.element.appendChild(shadowHost);
        const shadow = shadowHost.attachShadow({ mode: 'open' });
        const shadowInput = win.document.createElement('input');
        const shadowStopInput = win.document.createElement('input');
        shadowStopInput.addEventListener('paste', (ev) => ev.stopPropagation());
        const shadowSpan = win.document.createElement('span');
        shadowSpan.textContent = 'badge';
        shadow.appendChild(shadowInput);
        shadow.appendChild(shadowStopInput);
        shadow.appendChild(shadowSpan);
        let shadowImgUploadCount = 0;
        let uninstallUpload = null;
        if (mode !== 'Seam') {
          win.eval(TERMINAL_UPLOAD_SOURCE);
          uninstallUpload = win.TerminalUpload.install(term.element, {
            terminal: term,
            serverId: () => 'local',
            isCurrent: () => true,
            paste: (txt) => { term.paste(txt); return true; },
          });
          win.fetch = () => {
            shadowImgUploadCount += 1;
            return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: { path: '/tmp/shadow.png' } }) });
          };
        }
        syncBase('');
        const textEv = new win.Event('paste', { bubbles: true, cancelable: true, composed: true });
        Object.defineProperty(textEv, 'clipboardData', {
          value: { types: ['text/plain'], getData: (t) => (t === 'text/plain' ? 'shadowText' : '') },
        });
        shadowInput.dispatchEvent(textEv);
        expect(textEv.defaultPrevented).toBe(false);

        const png = new win.File([new Uint8Array([1, 2, 3])], 'clip.png', { type: 'image/png' });
        const imgEv = new win.Event('paste', { bubbles: true, cancelable: true, composed: true });
        Object.defineProperty(imgEv, 'clipboardData', {
          value: {
            types: ['Files'],
            files: [png],
            items: [{ kind: 'file', type: 'image/png', getAsFile: () => png }],
            getData: () => '',
          },
        });
        shadowInput.dispatchEvent(imgEv);
        expect(imgEv.defaultPrevented).toBe(false);
        expect(h.sent()).toEqual([]);
        expect(shadowImgUploadCount).toBe(0);

        const stopInputEv = new win.Event('paste', { bubbles: true, cancelable: true, composed: true });
        Object.defineProperty(stopInputEv, 'clipboardData', {
          value: { types: ['text/plain'], getData: (t) => (t === 'text/plain' ? 'fromStopInput' : '') },
        });
        shadowStopInput.dispatchEvent(stopInputEv);
        expect(stopInputEv.defaultPrevented).toBe(false);
        expect(h.sent()).toEqual([]);

        const spanSyncEv = new win.Event('paste', { bubbles: true, cancelable: true, composed: true });
        Object.defineProperty(spanSyncEv, 'clipboardData', {
          value: { types: ['text/plain'], getData: (t) => (t === 'text/plain' ? 'ontoSpanSync' : '') },
        });
        shadowSpan.dispatchEvent(spanSyncEv);
        expect(spanSyncEv.defaultPrevented).toBe(true);
        expect(h.sent()).toEqual(['ontoSpanSync']);

        await Promise.resolve();
        const spanAsyncEv = new win.Event('paste', { bubbles: true, cancelable: true, composed: true });
        Object.defineProperty(spanAsyncEv, 'clipboardData', {
          value: { types: ['text/plain'], getData: (t) => (t === 'text/plain' ? 'ontoSpanAsync' : '') },
        });
        shadowSpan.dispatchEvent(spanAsyncEv);
        expect(spanAsyncEv.defaultPrevented).toBe(true);
        expect(h.sent()).toEqual(['ontoSpanSync', 'ontoSpanAsync']);

        if (uninstallUpload) uninstallUpload();
        shadowHost.remove();

        // Round-13 P1 #1 (>2000ms lifecycle survival at 2150ms) across duplicate insertText, delayed paste commit,
        // late deleteCompositionText, late empty-baseline cancel preedit, and Backspace + late insertFromComposition
        syncBase('原文');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文youhua';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'youhua' }));
        term._core._selectionService._onLinuxMouseSelection.fire('hello');
        ta.value = '优化';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '优化' }));
        vi.advanceTimersByTime(2150);
        expect(h.sent()).toEqual(['优化']);
        ta.value = '优化';
        dispatchInput(win, ta, { inputType: 'insertText', data: '优化' });
        ta.value = '原文优化';
        dispatchInput(win, ta, { inputType: 'insertText', data: '优化' });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['优化']);
        expect(ta.value).toBe('原文优化');

        for (const delayedDom of ['原文zh', '', '原文中']) {
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文zh';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
          term.paste('粘');
          vi.advanceTimersByTime(2150);
          ta.value = delayedDom;
          ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
          vi.advanceTimersByTime(2150);
          ta.value = '原文中';
          dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['粘', '中']);
          expect(ta.value).toBe('中');
        }

        syncBase('原文');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        term._core._selectionService._onLinuxMouseSelection.fire('hello');
        ta.value = '原文中';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
        vi.advanceTimersByTime(2150);
        ta.value = '';
        dispatchInput(win, ta, { inputType: 'deleteCompositionText', data: null });
        ta.value = '中';
        dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
        ta.setRangeText('！', ta.selectionStart, ta.selectionEnd, 'end');
        dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['中', '！']);
        expect(ta.value).toBe('原文中！');

        syncBase('');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = 'zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        term._core._selectionService._onLinuxMouseSelection.fire('hello');
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
        vi.advanceTimersByTime(2150);
        ta.value = 'zh';
        dispatchInput(win, ta, { inputType: 'insertFromComposition', data: null });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual([]);
        expect(ta.value).toBe('');

        syncBase('');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = 'zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        ta.value = '中';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
        vi.advanceTimersByTime(10);
        dispatchBeforeInput(win, ta, { inputType: 'deleteContentBackward', data: null });
        ta.value = '';
        dispatchInput(win, ta, { inputType: 'deleteContentBackward', data: null });
        vi.advanceTimersByTime(2150);
        ta.value = '中';
        dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['中', '\x7f']);
        expect(ta.value).toBe('');

        // Round-13 P1 #2: same-task deleteCompositionText(null, DOM='') during _isSendingComposition preserves pending commit
        syncBase('原文');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文中';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
        ta.value = '';
        dispatchInput(win, ta, { inputType: 'deleteCompositionText', data: null });
        vi.advanceTimersByTime(12);
        ta.value = '中';
        dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
        ta.setRangeText('！', ta.selectionStart, ta.selectionEnd, 'end');
        dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['中', '！']);
        expect(ta.value).toBe('原文中！');

        // Round-13 P1 #3: Linux selection matching settledValue ('原文优化') + real repeat without beforeinput ('原文优化优化')
        syncBase('原文');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文youhua';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'youhua' }));
        term._core._selectionService._onLinuxMouseSelection.fire('原文优化');
        ta.value = '优化';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '优化' }));
        vi.advanceTimersByTime(12);
        expect(h.sent()).toEqual(['优化']);
        expect(ta.value).toBe('原文优化');
        ta.value = '原文优化优化';
        dispatchInput(win, ta, { inputType: 'insertText', data: '优化' });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['优化', '优化']);
        expect(ta.value).toBe('原文优化优化');

        // Round-13 Important #1: empty baseline + Linux sel 'hello' + empty DOM '' at compositionend('中') + late 'zh'
        syncBase('');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = 'zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        term._core._selectionService._onLinuxMouseSelection.fire('hello');
        ta.value = '';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
        vi.advanceTimersByTime(12);
        expect(h.sent()).toEqual(['中']);
        ta.value = 'zh';
        dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['中']);
        expect(ta.value).toBe('中');
      } finally {
        h.cleanup();
      }
    }

    // Round-13 Important #2: visible-cursor footerless multiline prompt vs approval menu parity (ESM == Legacy)
    for (const cols of [48]) {
      const visEnv = createRealXtermEnv({ mobile: true });
      try {
        visEnv.win.eval(`
          var terminalState = { ws: { readyState: 1, _ended: false, send: function () {} }, term: null };
          function _sendTermData() {}
        `);
        visEnv.win.eval(TERMINAL_LEGACY_SOURCE.slice(
          TERMINAL_LEGACY_SOURCE.indexOf('var _imeSegmenter ='),
          TERMINAL_LEGACY_SOURCE.indexOf('// === Mount Terminal Instance ==='),
        ));
        const vTerm = new visEnv.win.Terminal({ cols, rows: 12 });
        vTerm.open(visEnv.host);
        vTerm._core.coreService.isCursorHidden = false;

        vTerm.write('\x1b[2J\x1b[H❯ 全部优化\r\n一下');
        vi.advanceTimersByTime(50);
        expect(verifyDraftPresentInTerminal(vTerm, '全部优化一下')).toBe(true);
        expect(visEnv.win._verifyLegacyDraftPresentInTerminal(vTerm, '全部优化一下')).toBe(true);

        vTerm.write('\x1b[2J\x1b[H❯ 1. 全部优化一下');
        vi.advanceTimersByTime(50);
        expect(verifyDraftPresentInTerminal(vTerm, '全部优化一下')).toBe(false);
        expect(visEnv.win._verifyLegacyDraftPresentInTerminal(vTerm, '全部优化一下')).toBe(false);
        vTerm.dispose();
      } finally {
        visEnv.close();
      }
    }

    // Round-13 P1 #5: boxed Chinese password prompt does NOT persist demo42 to localStorage in either ESM or Legacy (and recreates empty)
    for (const useLegacy of [false, true]) {
      const pwdEnv = createRealXtermEnv({ mobile: true });
      try {
        const rule = '────────────────────────────────────────────────';
        const screen = [rule, '> user', '请输入密码：demo42', rule, 'ctx 44%'].join('\r\n');
        const ls = pwdEnv.win.localStorage;
        if (useLegacy) {
          pwdEnv.win.eval(`
            var terminalState = { ws: { readyState: 1, _ended: false, send: function () {} }, term: null };
            function _sendTermData() {}
          `);
          pwdEnv.win.eval(TERMINAL_LEGACY_SOURCE.slice(
            TERMINAL_LEGACY_SOURCE.indexOf('var _imeSegmenter ='),
            TERMINAL_LEGACY_SOURCE.indexOf('// === Mount Terminal Instance ==='),
          ));
        }
        const pTerm = new pwdEnv.win.Terminal({ cols: 48, rows: 12 });
        pTerm.open(pwdEnv.host);
        pTerm.write(`\x1b[2J\x1b[H${screen}`);
        vi.advanceTimersByTime(50);
        const makeCtrl = () => (useLegacy
          ? pwdEnv.win._installLegacyTerminalImeController(pTerm, { draftKey: 'local|1|%pwd', isHydrated: () => true })
          : installTerminalImeController(pTerm, {
            globalObj: pwdEnv.win,
            isMobile: () => true,
            draftKey: 'local|1|%pwd',
            isHydrated: () => true,
            emitTerminalData: () => {},
            sendInput: () => {},
          }));
        let ctrl = makeCtrl();
        pTerm.textarea.value = 'demo42';
        dispatchInput(pwdEnv.win, pTerm.textarea, { inputType: 'insertText', data: 'demo42' });
        vi.advanceTimersByTime(200);
        pTerm.textarea.dispatchEvent(new pwdEnv.win.Event('blur'));
        expect(ls.getItem('anymux:mobile-ime-drafts:v1')).toBeNull();
        ctrl.dispose();
        ctrl = makeCtrl();
        expect(ctrl.restoreDraftBeforeFocus()).toBe(false);
        expect(pTerm.textarea.value).toBe('');
        ctrl.dispose();

        // Positive control without password still persists & restores across controller recreation
        const okScreen = [rule, '> demo42', rule, 'ctx 44%'].join('\r\n');
        pTerm.write(`\x1b[2J\x1b[H${okScreen}`);
        vi.advanceTimersByTime(50);
        ctrl = makeCtrl();
        pTerm.textarea.value = 'demo42';
        dispatchInput(pwdEnv.win, pTerm.textarea, { inputType: 'insertText', data: 'demo42' });
        vi.advanceTimersByTime(200);
        expect(JSON.parse(ls.getItem('anymux:mobile-ime-drafts:v1'))['local|1|%pwd']?.draft).toBe('demo42');
        ctrl.dispose();
        pTerm.textarea.value = '';
        ctrl = makeCtrl();
        expect(ctrl.restoreDraftBeforeFocus()).toBe(true);
        expect(pTerm.textarea.value).toBe('demo42');
        ctrl.dispose();
        pTerm.dispose();
      } finally {
        pwdEnv.close();
      }
    }

    // Verify Legacy pasteToTerminal fallback branch (when term.paste is absent -> _sendTermData) interrupts composition cleanly
    const fallbackEnv = createRealXtermEnv({ mobile: false });
    try {
      const fbSent = [];
      fallbackEnv.win.__fbSent = fbSent;
      fallbackEnv.win.eval(`
        var terminalState = { ws: { readyState: 1, _ended: false, send: function (raw) { window.__fbSent.push(JSON.parse(raw).data); } }, term: null };
      `);
      fallbackEnv.win.eval(TERMINAL_LEGACY_SOURCE.slice(
        TERMINAL_LEGACY_SOURCE.indexOf('function _sendTermData('),
        TERMINAL_LEGACY_SOURCE.indexOf('function _prepareLegacyTerminalFocus('),
      ));
      fallbackEnv.win.eval(TERMINAL_LEGACY_SOURCE.slice(
        TERMINAL_LEGACY_SOURCE.indexOf('var _imeSegmenter ='),
        TERMINAL_LEGACY_SOURCE.indexOf('// === Mount Terminal Instance ==='),
      ));
      fallbackEnv.win.eval(TERMINAL_LEGACY_SOURCE.slice(
        TERMINAL_LEGACY_SOURCE.indexOf('function pasteToTerminal('),
        TERMINAL_LEGACY_SOURCE.indexOf('function closePasteSheet('),
      ));
      const fbTerm = new fallbackEnv.win.Terminal({ cols: 48, rows: 12 });
      fbTerm.open(fallbackEnv.host);
      fallbackEnv.win.terminalState.term = fbTerm;
      fbTerm._imeController = fallbackEnv.win._installLegacyTerminalImeController(fbTerm, {});
      fbTerm.paste = undefined;
      const fbTa = fbTerm.textarea;

      fbTa.value = '原文';
      dispatchInput(fallbackEnv.win, fbTa, { inputType: 'insertText', data: '原文' });
      vi.advanceTimersByTime(10);
      fbSent.length = 0;

      fbTa.dispatchEvent(new fallbackEnv.win.Event('compositionstart'));
      fbTa.value = '原文zh';
      fbTa.dispatchEvent(new fallbackEnv.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      expect(fallbackEnv.win.pasteToTerminal('粘')).toBe(true);
      expect(fbTerm._imeController.isComposing()).toBe(false);
      fbTa.value = '原文zh';
      fbTa.dispatchEvent(new fallbackEnv.win.CompositionEvent('compositionend', { data: '' }));
      fbTa.value = '原文';
      dispatchInput(fallbackEnv.win, fbTa, { inputType: 'insertFromComposition', data: null });
      vi.advanceTimersByTime(10);
      expect(fbSent).toEqual(['粘']);
      expect(fbTa.value).toBe('');

      fbTerm._imeController.dispose();
      fbTerm.dispose();
    } finally {
      fallbackEnv.close();
    }

    // Also verify SeamWindowSession.paste() and Legacy _sendTermData-style resetBuffer() during interrupted composition
    const seamPasteCtx = createSeamWithRealXterm({ mobile: false });
    try {
      const { term, socket, ta } = await seamPasteCtx.connect();
      ta.value = '原文';
      dispatchInput(seamPasteCtx.win, ta, { inputType: 'insertText', data: '原文' });
      vi.advanceTimersByTime(10);
      socket.sent.length = 0;

      ta.dispatchEvent(new seamPasteCtx.win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new seamPasteCtx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      expect(seamPasteCtx.session.paste('粘')).toBe(true);
      ta.value = '原文zh';
      ta.dispatchEvent(new seamPasteCtx.win.CompositionEvent('compositionend', { data: '' }));
      ta.value = '原文';
      dispatchInput(seamPasteCtx.win, ta, { inputType: 'insertFromComposition', data: null });
      vi.advanceTimersByTime(10);
      expect(seamPasteCtx.sentInputs(socket)).toEqual(['粘']);
      expect(ta.value).toBe('');

      // Round-13 P1 #4: SeamWindowSession.paste() fallback when term.paste is absent AND forceBracketedPaste: true
      socket.sent.length = 0;
      const origPaste = term.paste;
      term.paste = undefined;
      ta.value = '原文';
      dispatchInput(seamPasteCtx.win, ta, { inputType: 'insertText', data: '原文' });
      vi.advanceTimersByTime(10);
      socket.sent.length = 0;
      ta.dispatchEvent(new seamPasteCtx.win.Event('compositionstart'));
      ta.value = '原文zh';
      ta.dispatchEvent(new seamPasteCtx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      expect(seamPasteCtx.session.paste('粘')).toBe(true);
      vi.advanceTimersByTime(12);
      ta.value = '';
      ta.dispatchEvent(new seamPasteCtx.win.CompositionEvent('compositionend', { data: '中' }));
      vi.advanceTimersByTime(10);
      expect(seamPasteCtx.sentInputs(socket)).toEqual(['\x1b[200~粘\x1b[201~', '中']);
      expect(ta.value).toBe('中');

      term.paste = origPaste;
      socket.sent.length = 0;
      ta.dispatchEvent(new seamPasteCtx.win.Event('compositionstart'));
      ta.value = '中zh';
      ta.dispatchEvent(new seamPasteCtx.win.CompositionEvent('compositionupdate', { data: 'zh' }));
      expect(seamPasteCtx.session.paste('图', undefined, { forceBracketedPaste: true })).toBe(true);
      ta.value = '';
      ta.dispatchEvent(new seamPasteCtx.win.CompositionEvent('compositionend', { data: '好' }));
      vi.advanceTimersByTime(10);
      expect(seamPasteCtx.sentInputs(socket)).toEqual(['\x1b[200~图\x1b[201~', '好']);
      expect(ta.value).toBe('好');
    } finally {
      seamPasteCtx.session.dispose();
      seamPasteCtx.close();
    }
  });

  it('handles Round-14 wrapped Chinese passwords, linear-time regex perf, Tab/ArrowLeft mid-composition, same-task delete+insertFromComposition, blur->focus Enter, closed Shadow DOM opt-out, and ESM/Legacy matrix parity', async () => {
    vi.useFakeTimers();

    // 1. P1-A & Important-A: narrow-width wrapped Chinese password variants + unboxed blank/status-separated prompts
    for (const useLegacy of [false, true]) {
      const env = createRealXtermEnv({ mobile: true });
      try {
        if (useLegacy) {
          env.win.eval(`
            var terminalState = { ws: { readyState: 1, _ended: false, send: function () {} }, term: null };
            function _sendTermData() {}
          `);
          env.win.eval(TERMINAL_LEGACY_SOURCE.slice(
            TERMINAL_LEGACY_SOURCE.indexOf('var _imeSegmenter ='),
            TERMINAL_LEGACY_SOURCE.indexOf('// === Mount Terminal Instance ==='),
          ));
        }
        const runDraftCase = (cols, screen, draft) => {
          const term = new env.win.Terminal({ cols, rows: 12 });
          term.open(env.host);
          term.write(`\x1b[2J\x1b[H${screen}`);
          vi.advanceTimersByTime(50);
          env.win.localStorage.clear();
          const makeCtrl = () => (useLegacy
            ? env.win._installLegacyTerminalImeController(term, { draftKey: 'local|1|%r14', isHydrated: () => true })
            : installTerminalImeController(term, {
              globalObj: env.win,
              isMobile: () => true,
              draftKey: 'local|1|%r14',
              isHydrated: () => true,
              emitTerminalData: () => {},
              sendInput: () => {},
            }));
          let ctrl = makeCtrl();
          term.textarea.value = draft;
          dispatchInput(env.win, term.textarea, { inputType: 'insertText', data: draft });
          vi.advanceTimersByTime(200);
          term.textarea.dispatchEvent(new env.win.Event('blur'));
          const storedAfterBlur = env.win.localStorage.getItem('anymux:mobile-ime-drafts:v1');
          ctrl.dispose();
          term.textarea.value = '';
          ctrl = makeCtrl();
          const restored = ctrl.restoreDraftBeforeFocus();
          const valueAfterRestore = term.textarea.value;
          ctrl.dispose();
          term.dispose();
          return { storedAfterBlur, restored, valueAfterRestore };
        };

        const rule16 = '────────────────';
        for (const p16 of ['请重新输入登录密码：demo42', '[sudo] password for alice: demo42']) {
          expect(runDraftCase(16, [rule16, '> user', p16, rule16, 'ctx 44%'].join('\r\n'), 'demo42')).toEqual({
            storedAfterBlur: null,
            restored: false,
            valueAfterRestore: '',
          });
        }

        const rule48 = '────────────────────────────────────────────────';
        for (const pwdPrompt of [
          '请再次输入密码：demo42',
          '请输入支付密码：demo42',
          '请输入 密码：demo42',
          '请先输入密码：demo42',
          `Password for ${'a'.repeat(65)}: demo42`,
          "Enter passphrase for key '/Users/example/very/deep/nested/directory/id_ed25519_prod_2026': demo42",
        ]) {
          expect(runDraftCase(48, [rule48, '> user', pwdPrompt, rule48, 'ctx 44%'].join('\r\n'), 'demo42')).toEqual({
            storedAfterBlur: null,
            restored: false,
            valueAfterRestore: '',
          });
        }

        // Important-A & Important-2: blank/status-separated unboxed & pipe-bordered prompts must not persist in ESM or Legacy
        for (const gapScreen of [
          ['❯ 全部优化', '', '一下', 'ctx 44%'].join('\r\n'),
          ['❯ 全部优化', '● Running', '一下', 'ctx 44%'].join('\r\n'),
          ['│ ❯ 全部优化 │', '│ ● Running │', '│ 一下 │', 'ctx 44%'].join('\r\n'),
        ]) {
          expect(runDraftCase(48, gapScreen, '全部优化一下')).toEqual({
            storedAfterBlur: null,
            restored: false,
            valueAfterRestore: '',
          });
        }

        // Important-2: inverse hidden-cursor trailing-space and multi-dimension ESM vs Legacy draft parity check
        const parityTerm = new env.win.Terminal({ cols: 48, rows: 12 });
        parityTerm.open(env.host);
        parityTerm.write(`\x1b[2J\x1b[H${[rule48, '> hi \x1b[7m \x1b[27m', rule48, 'ctx 44%'].join('\r\n')}`);
        vi.advanceTimersByTime(50);
        parityTerm._core.coreService.isCursorHidden = true;
        expect(verifyDraftPresentInTerminal(parityTerm, 'hi ')).toBe(true);
        if (useLegacy) expect(env.win._verifyLegacyDraftPresentInTerminal(parityTerm, 'hi ')).toBe(true);
        parityTerm.dispose();

        // Positive control persists and restores across controller recreation
        const okRes = runDraftCase(48, [rule48, '> demo42', rule48, 'ctx 44%'].join('\r\n'), 'demo42');
        expect(JSON.parse(okRes.storedAfterBlur)['local|1|%r14']?.draft).toBe('demo42');
        expect(okRes.restored).toBe(true);
        expect(okRes.valueAfterRestore).toBe('demo42');
      } finally {
        env.close();
      }
    }

    // 2. P1-C, P1-D, Important-B, Important-C across ESM, Seam, and Legacy
    const setupR14Harness = async (mode) => {
      const macUa = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
      if (mode === 'Seam') {
        const seamCtx = createSeamWithRealXterm({ mobile: false, userAgent: macUa });
        Object.defineProperty(seamCtx.win.navigator, 'platform', { configurable: true, value: 'MacIntel' });
        const { term, socket, ta } = await seamCtx.connect();
        return {
          win: seamCtx.win,
          term,
          ta,
          sent: () => seamCtx.sentInputs(socket),
          clear: () => { socket.sent.length = 0; },
          cleanup: () => { seamCtx.session.dispose(); seamCtx.close(); },
        };
      }
      const env = createRealXtermEnv({ mobile: false, userAgent: macUa });
      Object.defineProperty(env.win.navigator, 'platform', { configurable: true, value: 'MacIntel' });
      const out = [];
      const term = new env.win.Terminal({ cols: 48, rows: 12 });
      term.open(env.host);
      let ctrl;
      if (mode === 'Legacy') {
        env.win.__r14Sent = out;
        env.win.eval(`
          var terminalState = { ws: { readyState: 1, _ended: false, send: function (raw) { window.__r14Sent.push(JSON.parse(raw).data); } }, term: null };
          function _sendTermData(d) { window.__r14Sent.push(d); }
        `);
        env.win.eval(TERMINAL_LEGACY_SOURCE.slice(
          TERMINAL_LEGACY_SOURCE.indexOf('var _imeSegmenter ='),
          TERMINAL_LEGACY_SOURCE.indexOf('// === Mount Terminal Instance ==='),
        ));
        env.win.terminalState.term = term;
        ctrl = env.win._installLegacyTerminalImeController(term, {});
        term._imeController = ctrl;
      } else {
        ctrl = installTerminalImeController(term, {
          globalObj: env.win,
          isMobile: () => false,
          sendInput: (d) => out.push(d),
        });
        term._imeController = ctrl;
      }
      const off = term.onData((data) => {
        const payload = ctrl.normalizeInputData(data);
        if (!ctrl.isComposing() && !ctrl.shouldSuppressData(payload)) out.push(payload);
      });
      return {
        win: env.win,
        term,
        ta: term.textarea,
        sent: () => out.slice(),
        clear: () => { out.length = 0; },
        cleanup: () => { off.dispose(); ctrl.dispose(); term.dispose(); env.close(); },
      };
    };

    for (const mode of ['ESM', 'Seam', 'Legacy']) {
      const h = await setupR14Harness(mode);
      const { win, term, ta } = h;
      const syncBase = (base) => {
        ta.dispatchEvent(new win.Event('blur'));
        ta.value = '';
        h.clear();
        if (base) {
          ta.value = base;
          dispatchInput(win, ta, { inputType: 'insertText', data: base });
          vi.advanceTimersByTime(10);
          expect(h.sent().join('')).toBe(base);
          h.clear();
        }
      };
      try {
        // P1-C: Tab & ArrowLeft during mid-composition commit candidate '中' before emitting key
        for (const [keyInit, expectedSeq] of [
          [{ key: 'Tab', keyCode: 9 }, '\t'],
          [{ key: 'ArrowLeft', keyCode: 37 }, '\x1b[D'],
        ]) {
          syncBase('原文');
          ta.dispatchEvent(new win.Event('compositionstart'));
          ta.value = '原文中';
          ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: '中' }));
          dispatchKeydown(win, ta, keyInit);
          vi.advanceTimersByTime(10);
          expect(h.sent()).toEqual(['中', expectedSeq]);
        }

        // Explicit cancel still drops stale preedit
        syncBase('原文');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual([]);
        expect(ta.value).toBe('原文');

        // P1-D + P1-2: same-task deleteCompositionText(null, '') + insertFromComposition('中', '中'),
        // both before 12ms timer AND immediately before consecutive compositionstart() + cancel->compositionstart()
        syncBase('原文');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文中';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
        ta.value = '';
        dispatchInput(win, ta, { inputType: 'deleteCompositionText', data: null });
        ta.value = '中';
        dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
        vi.advanceTimersByTime(12);
        ta.setRangeText('！', ta.selectionStart, ta.selectionEnd, 'end');
        dispatchInput(win, ta, { inputType: 'insertText', data: '！' });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['中', '！']);
        expect(ta.value).toBe('原文中！');

        syncBase('原文');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文中';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
        ta.value = '';
        dispatchInput(win, ta, { inputType: 'deleteCompositionText', data: null });
        ta.value = '中';
        dispatchInput(win, ta, { inputType: 'insertFromComposition', data: '中' });
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文中好';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '好' }));
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['中', '好']);
        expect(ta.value).toBe('原文中好');

        syncBase('原文');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文zh';
        ta.dispatchEvent(new win.CompositionEvent('compositionupdate', { data: 'zh' }));
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '' }));
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '原文好';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '好' }));
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['好']);
        expect(ta.value).toBe('原文好');

        // P1-3 & Important-B: quick blur -> focus -> Enter (both same-task 0ms and 12ms after compositionend) commits '中' & emits '\r'
        syncBase('');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '中';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
        vi.advanceTimersByTime(12);
        ta.dispatchEvent(new win.Event('blur'));
        ta.dispatchEvent(new win.Event('focus'));
        dispatchKeydown(win, ta, { key: 'Enter', keyCode: 13 });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['中', '\r']);

        syncBase('');
        ta.dispatchEvent(new win.Event('compositionstart'));
        ta.value = '中';
        ta.dispatchEvent(new win.CompositionEvent('compositionend', { data: '中' }));
        ta.dispatchEvent(new win.Event('blur'));
        ta.dispatchEvent(new win.Event('focus'));
        dispatchKeydown(win, ta, { key: 'Enter', keyCode: 13 });
        vi.advanceTimersByTime(10);
        expect(h.sent()).toEqual(['中', '\r']);

        // P1-4 & Important-C: both direct and nested open->host[data-anymux-ignore-paste]->closed Shadow DOM isolate text & async image upload across ESM, Seam, Legacy
        const outerOpenHost = win.document.createElement('div');
        const outerOpenShadow = outerOpenHost.attachShadow({ mode: 'open' });
        const closedHost = win.document.createElement('div');
        closedHost.setAttribute('data-anymux-ignore-paste', '');
        const closedShadow = closedHost.attachShadow({ mode: 'closed' });
        const closedInput = win.document.createElement('input');
        closedShadow.appendChild(closedInput);
        outerOpenShadow.appendChild(closedHost);
        term.element.appendChild(outerOpenHost);
        let closedImgUploads = 0;
        win.eval(TERMINAL_UPLOAD_SOURCE);
        const uninstallClosedUpload = win.TerminalUpload.install(term.element, {
          terminal: term,
          serverId: () => 'local',
          isCurrent: () => true,
          paste: (txt) => { term.paste(txt); return true; },
        });
        win.fetch = () => {
          closedImgUploads += 1;
          return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: { path: '/tmp/closed.png' } }) });
        };
        syncBase('');
        const cTextEv = new win.Event('paste', { bubbles: true, cancelable: true, composed: true });
        Object.defineProperty(cTextEv, 'clipboardData', {
          value: { types: ['text/plain'], getData: (t) => (t === 'text/plain' ? 'closedSecret' : '') },
        });
        closedInput.dispatchEvent(cTextEv);
        expect(cTextEv.defaultPrevented).toBe(false);

        const cPng = new win.File([new Uint8Array([1, 2, 3])], 'closed.png', { type: 'image/png' });
        const cImgEv = new win.Event('paste', { bubbles: true, cancelable: true, composed: true });
        Object.defineProperty(cImgEv, 'clipboardData', {
          value: {
            types: ['Files'],
            files: [cPng],
            items: [{ kind: 'file', type: 'image/png', getAsFile: () => cPng }],
            getData: () => '',
          },
        });
        closedInput.dispatchEvent(cImgEv);
        await Promise.resolve();
        await Promise.resolve();
        expect(cImgEv.defaultPrevented).toBe(false);
        expect(h.sent()).toEqual([]);
        expect(closedImgUploads).toBe(0);
        uninstallClosedUpload();
        outerOpenHost.remove();
      } finally {
        h.cleanup();
      }
    }
  });

  it('maintains sub-5ms real-timer password/box verification and full ESM/Legacy draft parity across screen variants', async () => {
    vi.useRealTimers();
    const env = createRealXtermEnv({ mobile: true });
    try {
      env.win.eval(`
        var terminalState = { ws: { readyState: 1, _ended: false, send: function () {} }, term: null };
        function _sendTermData() {}
      `);
      env.win.eval(TERMINAL_LEGACY_SOURCE.slice(
        TERMINAL_LEGACY_SOURCE.indexOf('var _imeSegmenter ='),
        TERMINAL_LEGACY_SOURCE.indexOf('// === Mount Terminal Instance ==='),
      ));
      const pt = new env.win.Terminal({ cols: 260, rows: 12 });
      pt.open(env.host);
      const waitW = (t, s) => new Promise((r) => t.write(s, r));
      for (const line of [
        'a'.repeat(200),
        `${' '.repeat(200)} password: demo`,
      ]) {
        await waitW(pt, `\x1b[2J\x1b[H> user\r\n${line}`);
        const esmTimes = [];
        const legTimes = [];
        for (let i = 0; i < 9; i += 1) {
          let s = performance.now();
          verifyDraftPresentInTerminal(pt, 'aaaa');
          esmTimes.push(performance.now() - s);
          s = performance.now();
          env.win._verifyLegacyDraftPresentInTerminal(pt, 'aaaa');
          legTimes.push(performance.now() - s);
        }
        esmTimes.sort((x, y) => x - y);
        legTimes.sort((x, y) => x - y);
        expect(esmTimes[4]).toBeLessThan(5);
        expect(legTimes[4]).toBeLessThan(5);
      }
      pt.dispose();

      // Compact multi-dimensional ESM == Legacy draft parity sweep inside unit suite
      const mTerm = new env.win.Terminal({ cols: 40, rows: 12 });
      mTerm.open(env.host);
      const rule = '─'.repeat(40);
      for (const border of ['none', 'pipe', 'rule', 'box']) {
        for (const footer of ['none', 'ctx 44%']) {
          for (const hidden of [false, true]) {
            for (const [draft, lines] of [
              ['全部优化', ['❯ 全部优化']],
              ['全部优化一下', ['❯ 全部优化', '● Running', '一下']],
              ['demo42', ['> user', '请先输入密码：demo42']],
              ['hi ', ['> hi \x1b[7m \x1b[27m']],
            ]) {
              let outRows = lines.slice();
              if (border === 'pipe') outRows = outRows.map((l) => `│ ${l} │`);
              else if (border === 'rule') outRows = [rule, ...outRows, rule];
              else if (border === 'box') outRows = [`┌${'─'.repeat(38)}┐`, ...outRows.map((l) => `│ ${l}`), `└${'─'.repeat(38)}┘`];
              if (footer !== 'none') outRows.push(footer);
              await waitW(mTerm, `\x1b[2J\x1b[H${outRows.join('\r\n')}`);
              mTerm._core.coreService.isCursorHidden = hidden;
              expect(env.win._verifyLegacyDraftPresentInTerminal(mTerm, draft)).toBe(verifyDraftPresentInTerminal(mTerm, draft));
            }
          }
        }
      }
      mTerm.dispose();
    } finally {
      env.close();
    }
  });
});
