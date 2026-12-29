import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

import {
  applyXtermSelectionRange,
  createMobileSelectionOverlay,
  orderedSelectionRange,
} from '../../plugins/workbench/client/mobile/selection-handles.js';
import {
  createMobileModeTracker,
  encodeMobileTouchScrollInput,
  encodeMobileTouchTapInput,
  readOsc8UriAtCell,
  scanMobileTerminalModes,
} from '../../plugins/workbench/client/mobile/mouse-and-osc8.js';
import {
  detectMobileInputZone,
  isTapInMobileInputZone,
} from '../../plugins/workbench/client/mobile/input-zone.js';
import {
  MOMENTUM_FRICTION_PER_16MS,
  RELEASE_VELOCITY_MAX_AGE_MS,
  computeActiveTerminalKeyboardLift,
  resolveHorizontalPaneSwipe,
  resolvePinchScaleBounds,
  resolvePinchTargetFontSize,
  smoothTouchVelocity,
  startMomentumScroll,
} from '../../plugins/workbench/client/mobile/gestures-and-keyboard.js';
import {
  AGENT_SMART_KEY_STEP_MS,
  applyStickyModifiersToInput,
  consumeOneShotModifiers,
  createStickyModifiersState,
  encodeTerminalKeyForModes,
  resolveAgentSmartKeys,
  sendSmartKeySequence,
  tapStickyModifier,
} from '../../plugins/workbench/client/mobile/sticky-and-smart-keys.js';
import {
  bindFlickGesture,
  createPrimaryStrip,
  createTrackpadScrubber,
  openFallbackPasteSheet,
} from '../../plugins/workbench/client/mobile/toolbar-strip.js';
import {
  createPaneSearchController,
  syncViewportSearchState,
} from '../../plugins/workbench/client/terminal/search.js';
import { createWorkbench } from '../../plugins/workbench/client/index.js';
import { SeamWindowSession } from '../../plugins/workbench/client/seam-window-session.js';

function createDomStub() {
  const dom = new JSDOM('<!doctype html><html><body><div class="seam-pane"><div class="pane-body"><div class="xterm"><div class="xterm-screen"></div></div></div></div></body></html>');
  const win = dom.window;
  const doc = win.document;
  const paneEl = doc.querySelector('.seam-pane');
  const bodyEl = doc.querySelector('.pane-body');
  const xtermEl = doc.querySelector('.xterm');
  const screenEl = doc.querySelector('.xterm-screen');

  paneEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 480 });
  screenEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 480 });

  const selections = [];
  let cleared = false;
  let selectionText = '  12 hello\u2502  world  \n  34 line2 ';
  const term = {
    cols: 80,
    rows: 24,
    element: xtermEl,
    buffer: { active: { viewportY: 0, type: 'normal' } },
    select: vi.fn((col, row, len) => { selections.push({ col, row, len }); }),
    clearSelection: vi.fn(() => { cleared = true; }),
    getSelection: vi.fn(() => selectionText),
    scrollLines: vi.fn((delta) => {
      term.buffer.active.viewportY = Math.max(0, Math.min(200, term.buffer.active.viewportY + delta));
    }),
  };

  return { win, doc, paneEl, bodyEl, screenEl, term, selections, wasCleared: () => cleared, setSelectionText: (v) => { selectionText = v; } };
}

describe('wave 2 mobile selection handles, auto-scroll, and gutter strip', () => {
  it('orders inverted anchor/focus pairs and computes xterm select length across rows', () => {
    const ordered = orderedSelectionRange({ anchor: { row: 5, col: 10 }, focus: { row: 3, col: 4 } });
    expect(ordered).toEqual({ start: { row: 3, col: 4 }, end: { row: 5, col: 10 } });
    const term = { cols: 80, select: vi.fn() };
    applyXtermSelectionRange(term, { anchor: { row: 5, col: 10 }, focus: { row: 3, col: 4 } });
    // (80 - 4) + 1*80 + (10 + 1) = 76 + 80 + 11 = 167
    expect(term.select).toHaveBeenCalledWith(4, 3, 167);
  });

  it('supports handle drag, crossing start past end, edge auto-scroll, and stripped copy', () => {
    vi.useFakeTimers();
    try {
      const stub = createDomStub();
      const copied = [];
      let cleared = 0;
      const overlay = createMobileSelectionOverlay({
        entry: { el: stub.paneEl, body: stub.bodyEl, term: stub.term },
        globalObj: stub.win,
        pointToCell: ({ clientX, clientY }) => ({
          col: Math.max(0, Math.min(79, Math.floor(clientX / 4))),
          row: stub.term.buffer.active.viewportY + Math.max(0, Math.min(23, Math.floor(clientY / 20))),
        }),
        onCopy: (text) => copied.push(text),
        onClear: () => { cleared += 1; },
      });

      overlay.show({ row: 4, col: 10 }, { row: 4, col: 20 });
      expect(overlay.isActive()).toBe(true);
      const startHandle = stub.paneEl.querySelector('.wb-sel-handle.is-start');
      const endHandle = stub.paneEl.querySelector('.wb-sel-handle.is-end');
      expect(startHandle).not.toBeNull();
      expect(endHandle).not.toBeNull();

      const touchEv = (type, clientX, clientY) => {
        const ev = new stub.win.Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'touches', { value: [{ clientX, clientY }] });
        return ev;
      };

      // Drag start handle forward past end (row 6, col 5) and near bottom edge (y=470 > 440) -> triggers +1 auto-scroll
      stub.term.buffer.active.viewportY = 10;
      startHandle.dispatchEvent(touchEv('touchstart', 40, 80));
      expect(overlay.isDraggingHandle()).toBe(true);
      startHandle.dispatchEvent(touchEv('touchmove', 20, 470));
      vi.advanceTimersByTime(130);
      expect(stub.term.scrollLines).toHaveBeenCalledWith(1);
      startHandle.dispatchEvent(touchEv('touchend', 20, 470));
      expect(overlay.isDraggingHandle()).toBe(false);

      // Copy strips shared leading gutter whitespace before calling onCopy
      stub.setSelectionText('    alpha\n      beta');
      stub.paneEl.querySelector('.wb-touch-copy-inline').click();
      expect(copied).toEqual(['alpha\n  beta']);
      expect(overlay.isActive()).toBe(false);
      expect(cleared).toBe(1);

      overlay.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('wave 2 DECCKM, mouse wheel protocols, and OSC 8 lookup', () => {
  it('tracks DECCKM, SGR 1006, SGR-Pixels 1016, and X10/VT200 across chunks', () => {
    const modes = createMobileModeTracker();
    scanMobileTerminalModes(modes, '\x1b[?1h\x1b[?1002');
    scanMobileTerminalModes(modes, ';1016h');
    expect(modes.applicationCursorKeysMode).toBe(true);
    expect(modes.mouseTrackingMode).toBe('drag');
    expect(modes.sgrMousePixelsMode).toBe(true);
    expect(encodeMobileTouchScrollInput({
      term: { buffer: { active: { type: 'normal' } } },
      trackedModes: modes,
      lines: 2,
      cell: { col: 5, row: 7 },
      pixelX: 120.4,
      pixelY: 240.6,
    })).toBe('\x1b[<65;120;241M\x1b[<65;120;241M');

    // Switch to legacy X10/VT200 without SGR 1006 (SGR disabled, mouseEncodingKnown remains true)
    scanMobileTerminalModes(modes, '\x1b[?1000;1006l\x1b[?1000h');
    expect(modes.sgrMouseMode).toBe(false);
    expect(modes.sgrMousePixelsMode).toBe(false);
    expect(encodeMobileTouchScrollInput({
      term: { modes: { mouseTrackingMode: 'vt200' }, buffer: { active: { type: 'normal' } } },
      trackedModes: modes,
      lines: -1,
      cell: { col: 2, row: 3 },
    })).toBe(`\x1b[M${String.fromCharCode(64 + 32)}${String.fromCharCode(3 + 32)}${String.fromCharCode(4 + 32)}`);

    // Alt-screen without mouse tracking uses DECCKM SS3 vs CSI arrows
    scanMobileTerminalModes(modes, '\x1b[?1000l\x1b[?1h');
    expect(encodeMobileTouchScrollInput({
      term: { buffer: { active: { type: 'alternate' } } },
      trackedModes: modes,
      lines: -2,
    })).toBe('\x1bOA\x1bOA');
    scanMobileTerminalModes(modes, '\x1b[?1l');
    expect(encodeMobileTouchScrollInput({
      term: { buffer: { active: { type: 'alternate' } } },
      trackedModes: modes,
      lines: 1,
    })).toBe('\x1b[B');
  });

  it('reads OSC 8 URI from xterm cell link service safely', () => {
    const term = {
      buffer: { active: { getLine: (r) => (r === 3 ? { getCell: (c) => (c === 5 ? { extended: { urlId: 42 } } : {}) } : null) } },
      _core: { _oscLinkService: { getLinkData: (id) => (id === 42 ? { uri: 'https://example.com/docs' } : null) } },
    };
    expect(readOsc8UriAtCell(term, 5, 3)).toBe('https://example.com/docs');
    expect(readOsc8UriAtCell(term, 0, 3)).toBeNull();
  });
});

describe('wave 2 120Hz EMA momentum, pinch reflow, and keyboard avoidance lift', () => {
  it('smooths velocity and applies frame-rate-independent friction with 100ms rest cutoff', () => {
    let v = smoothTouchVelocity(0, 20, 10);
    v = smoothTouchVelocity(v, 10, 10);
    expect(v).toBeCloseTo(2 * 0.55 + 1 * 0.45, 4);

    // Cutoff after >100ms pause between last move and release
    const scrolled = [];
    const cancelStale = startMomentumScroll({
      globalObj: { requestAnimationFrame: () => 1 },
      initialVelocity: 1.5,
      lastMoveTime: 1000,
      cellHeight: 18,
      onScrollLines: (l) => scrolled.push(l),
      nowEpoch: () => 1000 + RELEASE_VELOCITY_MAX_AGE_MS + 10,
    });
    cancelStale();
    expect(scrolled).toEqual([]);

    // 120Hz (8ms step) decays with (0.945 ** (8/16)) per frame
    const callbacks = [];
    let rafSeq = 0;
    const fakeGlobal = {
      requestAnimationFrame: (cb) => { callbacks.push(cb); return ++rafSeq; },
      cancelAnimationFrame: vi.fn(),
    };
    let perfNow = 100;
    const cancel = startMomentumScroll({
      globalObj: fakeGlobal,
      initialVelocity: 2.5,
      lastMoveTime: 5000,
      cellHeight: 18,
      onScrollLines: (l) => scrolled.push(l),
      now: () => perfNow,
      nowEpoch: () => 5020,
    });
    perfNow += 8;
    callbacks.shift()(perfNow);
    const firstBatch = scrolled.reduce((a, b) => a + b, 0);
    expect(firstBatch).toBeGreaterThanOrEqual(1);
    expect(MOMENTUM_FRICTION_PER_16MS).toBeCloseTo(0.945, 3);
    cancel();
    expect(fakeGlobal.cancelAnimationFrame).toHaveBeenCalled();
  });

  it('computes snapped pinch font size, pinch scale bounds, and soft-keyboard cursor/footer lift', () => {
    expect(resolvePinchTargetFontSize(14, 1.35)).toBe(19);
    expect(resolvePinchTargetFontSize(14, 4)).toBe(22);
    expect(resolvePinchTargetFontSize(12, 0.5)).toBe(11);

    const midBounds = resolvePinchScaleBounds(14, { reflow: true });
    expect(midBounds.min).toBeCloseTo(11 / 14, 4);
    expect(midBounds.max).toBeCloseTo(22 / 14, 4);
    expect(resolvePinchScaleBounds(11, { reflow: true })).toEqual({ min: 1, max: 2 });
    expect(resolvePinchScaleBounds(22, { reflow: true })).toEqual({ min: 0.5, max: 1 });
    expect(resolvePinchScaleBounds(14, { reflow: false })).toEqual({ min: 1, max: 3 });

    // Cursor well above keyboard dock -> 0 lift needed in normal mode
    expect(computeActiveTerminalKeyboardLift({
      keyboardLift: 280,
      rows: 24,
      cursorY: 4,
      rowPitch: 20,
      terminalFrameHeight: 700,
      altScreen: false,
    })).toBe(0);

    // Cursor near bottom hidden behind keyboard -> lifts proportionally up to keyboardLift
    expect(computeActiveTerminalKeyboardLift({
      keyboardLift: 280,
      rows: 24,
      cursorY: 22,
      rowPitch: 20,
      terminalFrameHeight: 480,
      altScreen: false,
    })).toBeGreaterThan(0);

    // Alt-screen TUI fills frame -> full keyboard lift
    expect(computeActiveTerminalKeyboardLift({
      keyboardLift: 280,
      rows: 24,
      cursorY: 5,
      rowPitch: 20,
      terminalFrameHeight: 480,
      altScreen: true,
    })).toBe(280);
  });
});

describe('wave 2 3-state sticky modifiers and Agent Smart Keys', () => {
  it('supports one-shot and double-tap locked modifiers with mode-aware encoding', () => {
    let state = createStickyModifiersState();
    state = tapStickyModifier(state, 'ctrl', false);
    expect(state.ctrl).toBe('once');
    state = tapStickyModifier(state, 'alt', true);
    expect(state.alt).toBe('locked');
    state = tapStickyModifier(state, 'shift', false);
    expect(state.shift).toBe('once');

    // Ctrl + Shift + Alt + 'a' -> \x1b + (\x41 & 0x1f = \x01)
    expect(applyStickyModifiersToInput('a', state, {})).toBe('\x1b\x01');
    // CSI cursor with modifiers -> \x1b[1;<mod>A (1 + shift:1 + alt:2 + ctrl:4 = 8)
    expect(applyStickyModifiersToInput('\x1b[A', state, {})).toBe('\x1b[1;8A');

    // Consume one-shot clears ctrl/shift but keeps locked alt
    state = consumeOneShotModifiers(state);
    expect(state).toEqual({ ctrl: 'off', alt: 'locked', shift: 'off' });

    expect(encodeTerminalKeyForModes('\x1b[A', { applicationCursorKeysMode: true, kittyKeyboardFlags: 0 })).toBe('\x1bOA');
    expect(encodeTerminalKeyForModes('\x1b[13;2u', { kittyKeyboardFlags: 0, modifyOtherKeys: 0 })).toBe('\x1b\r');
    expect(encodeTerminalKeyForModes('\x1b[13;2u', { kittyKeyboardFlags: 1, modifyOtherKeys: 0 })).toBe('\x1b[13;2u');
  });

  it('resolves smart keys per agent/state and spaces multi-write sequences by 120ms', () => {
    vi.useFakeTimers();
    try {
      const claudePerm = resolveAgentSmartKeys({ agentType: 'claude', status: 'permission' });
      expect(claudePerm.keys.map((k) => k.id)).toEqual(['yes', 'always', 'no']);
      expect(claudePerm.keys[0].primary).toBe(true);

      const codexWork = resolveAgentSmartKeys({ agentType: 'codex', status: 'working' });
      expect(codexWork.keys.map((k) => k.writes[0])).toEqual(['\x1b', '\t', '\x1b[1;2D']);

      expect(resolveAgentSmartKeys({ appKind: 'opencode', status: 'waiting_attention' }).agent).toBe('opencode');
      expect(resolveAgentSmartKeys({ agentType: 'agy', status: 'working' }).agent).toBe('antigravity');

      const sent = [];
      sendSmartKeySequence(['\x1b', '\x1b'], (seq) => sent.push(seq), globalThis);
      expect(sent).toEqual(['\x1b']);
      vi.advanceTimersByTime(AGENT_SMART_KEY_STEP_MS - 1);
      expect(sent).toEqual(['\x1b']);
      vi.advanceTimersByTime(1);
      expect(sent).toEqual(['\x1b', '\x1b']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('mobile agent/shell input-zone detection and touch tap click encoding', () => {
  function makeTerm(lines, {
    cols = 48,
    rows = lines.length,
    baseY = 0,
    viewportY = baseY,
    cursorY = rows - 1,
    cursorHidden = false,
    type = 'normal',
    shadedRows = new Set(),
    inverseRows = new Set(),
  } = {}) {
    const padded = Array.from({ length: baseY }, (_, i) => `scrollback-${i}`).concat(lines);
    return {
      cols,
      rows,
      _core: { coreService: { isCursorHidden: cursorHidden } },
      buffer: {
        active: {
          type,
          baseY,
          viewportY,
          cursorY,
          getLine: (absRow) => {
            if (absRow < 0 || absRow >= padded.length) return null;
            const text = padded[absRow] || '';
            const relRow = absRow - baseY;
            const isShaded = shadedRows.has(relRow);
            const isInverse = inverseRows.has(relRow);
            return {
              translateToString: () => text,
              getCell: (c) => ({
                getChars: () => text[c] || ' ',
                isBgDefault: () => !isShaded,
                getBgColorMode: () => (isShaded ? 0x02000000 : 0),
                getBgColor: () => (isShaded ? 0x262626 : 0),
                isInverse: () => isInverse && c === 2,
              }),
            };
          },
        },
      },
    };
  }

  it('detects Antigravity (agy) dual-rule and bare prompt input boxes while rejecting output and approval menus', () => {
    const agyBox = Array.from({ length: 24 }, (_, i) => `Agent response line ${i}`);
    agyBox[20] = '─'.repeat(48);
    agyBox[21] = '> fix mobile keyboard';
    agyBox[22] = '─'.repeat(48);
    agyBox[23] = '? for shortcuts   auto · Orchestrator · Gemini 4 Neon';
    const termBox = makeTerm(agyBox, { cursorY: 23, cursorHidden: true });
    const zoneBox = detectMobileInputZone(termBox, { agentKind: 'antigravity' });
    expect(zoneBox).toEqual({ topAbsRow: 20, bottomAbsRow: 22, kind: 'box' });
    expect(isTapInMobileInputZone(termBox, { col: 10, row: 5 }, { agentKind: 'antigravity' })).toBe(false);
    expect(isTapInMobileInputZone(termBox, { col: 10, row: 21 }, { agentKind: 'antigravity' })).toBe(true);

    const agyBare = Array.from({ length: 24 }, (_, i) => `Output ${i}`);
    agyBare[21] = '>';
    agyBare[22] = '● [14:01:50] 5m timer running';
    agyBare[23] = '? for shortcuts   auto · Orchestrator · Gemini 4 Neon';
    const termBare = makeTerm(agyBare, { cursorY: 23, cursorHidden: true });
    expect(isTapInMobileInputZone(termBare, { col: 4, row: 8 }, { agentKind: 'antigravity' })).toBe(false);
    expect(isTapInMobileInputZone(termBare, { col: 4, row: 21 }, { agentKind: 'antigravity' })).toBe(true);

    const agyApproval = Array.from({ length: 20 }, (_, i) => `Log ${i}`);
    agyApproval[16] = 'Run shell command?';
    agyApproval[17] = '❯ 1. Allow once';
    agyApproval[18] = '  2. Deny';
    agyApproval[19] = 'esc to cancel   auto · Orchestrator · Gemini 4 Neon';
    const termApproval = makeTerm(agyApproval, { cursorY: 17, cursorHidden: false });
    expect(detectMobileInputZone(termApproval, { agentKind: 'antigravity' })).toBeNull();
  });

  it('targets the actual agy prompt box when background-task, subagent, or queued-message trays sit below it', () => {
    // 1. Single-line background command tray below composer (3 horizontal rules)
    const bgTray = Array.from({ length: 31 }, (_, i) => `Output ${i}`);
    bgTray[24] = '─'.repeat(44);
    bgTray[25] = '>';
    bgTray[26] = '─'.repeat(44);
    bgTray[27] = '  ● [17:31:45] set -e SCRATCH="/U... running';
    bgTray[28] = '─'.repeat(44);
    bgTray[29] = '● READY [AUTO] ╱ Orchestrator (Neon) ╱ repo';
    bgTray[30] = 'ctx ██······ 28.8% · 5h 98% · wk 73% · sub 3';
    for (const cursorHidden of [false, true]) {
      const termBg = makeTerm(bgTray, { cursorY: 25, cursorHidden });
      expect(detectMobileInputZone(termBg, { agentKind: 'antigravity' })).toEqual({
        topAbsRow: 24,
        bottomAbsRow: 26,
        kind: 'box',
      });
      expect(isTapInMobileInputZone(termBg, { col: 4, row: 25 }, { agentKind: 'antigravity' })).toBe(true);
      expect(isTapInMobileInputZone(termBg, { col: 4, row: 27 }, { agentKind: 'antigravity' })).toBe(false);
    }

    // 2. Tall subagent tray (bottom rule of composer is lastContentRow - 7) + history prompt above
    const subTray = Array.from({ length: 34 }, (_, i) => `Output ${i}`);
    subTray[18] = '─'.repeat(57);
    subTray[19] = '> older user message';
    subTray[24] = '─'.repeat(57);
    subTray[25] = '> 都按推荐开始';
    subTray[26] = '─'.repeat(57);
    subTray[27] = '  ● Agent(self: Implementer 1) Running · 4m23s';
    subTray[28] = '  ● Agent(self: Implementer 2) Running · 4m24s';
    subTray[29] = '  ● Agent(self: Implementer 3) Running · 4m25s';
    subTray[30] = '  ↓ 3 more';
    subTray[31] = '─'.repeat(57);
    subTray[32] = '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ windows';
    subTray[33] = 'ctx ██······ 27.7% · 5h 90% · wk 89% · sub 3/6';
    for (const cursorHidden of [false, true]) {
      const termSub = makeTerm(subTray, { cursorY: 25, cursorHidden });
      expect(detectMobileInputZone(termSub, { agentKind: 'antigravity' })).toEqual({
        topAbsRow: 24,
        bottomAbsRow: 26,
        kind: 'box',
      });
      expect(isTapInMobileInputZone(termSub, { col: 8, row: 25 }, { agentKind: 'antigravity' })).toBe(true);
      expect(isTapInMobileInputZone(termSub, { col: 8, row: 28 }, { agentKind: 'antigravity' })).toBe(false);
      expect(isTapInMobileInputZone(termSub, { col: 8, row: 19 }, { agentKind: 'antigravity' })).toBe(false);
    }

    // 3. Non-bullet queued-message tray below composer still loses to the actual prompt box
    const queuedTray = Array.from({ length: 31 }, (_, i) => `Output ${i}`);
    queuedTray[23] = '─'.repeat(52);
    queuedTray[24] = '> next prompt';
    queuedTray[25] = '─'.repeat(52);
    queuedTray[26] = '  Queued: run integration suite';
    queuedTray[27] = '  Press up to edit queued messages';
    queuedTray[28] = '─'.repeat(52);
    queuedTray[29] = '● READY [AUTO] ╱ Orchestrator (Neon) ╱ repo';
    queuedTray[30] = 'ctx ████···· 52.3%';
    const termQueued = makeTerm(queuedTray, { cursorY: 24, cursorHidden: true });
    expect(detectMobileInputZone(termQueued, { agentKind: 'antigravity' })).toEqual({
      topAbsRow: 23,
      bottomAbsRow: 25,
      kind: 'box',
    });
  });

  it('detects Codex shaded and bare prompt boxes, Claude dual-rule boxes, and dsh prompts', () => {
    const codexShaded = Array.from({ length: 24 }, (_, i) => `Codex output ${i}`);
    codexShaded[21] = '› Ask Codex to do anything';
    codexShaded[22] = '  multiline input';
    codexShaded[23] = 'GPT-5-codex · 100% context left';
    const termCodex = makeTerm(codexShaded, {
      cursorY: 21,
      cursorHidden: true,
      shadedRows: new Set([21, 22]),
    });
    expect(detectMobileInputZone(termCodex, { agentKind: 'codex' })).toMatchObject({ kind: 'shaded-box' });
    expect(isTapInMobileInputZone(termCodex, { col: 10, row: 4 }, { agentKind: 'codex' })).toBe(false);
    expect(isTapInMobileInputZone(termCodex, { col: 10, row: 21 }, { agentKind: 'codex' })).toBe(true);

    const claudeLines = Array.from({ length: 24 }, (_, i) => `Claude output ${i}`);
    claudeLines[20] = '─'.repeat(48);
    claudeLines[21] = '❯ ';
    claudeLines[22] = '─'.repeat(48);
    claudeLines[23] = '? for shortcuts   context: 18%';
    const termClaude = makeTerm(claudeLines, { cursorY: 21, cursorHidden: true });
    expect(detectMobileInputZone(termClaude, { agentKind: 'claude' })).toEqual({ topAbsRow: 20, bottomAbsRow: 22, kind: 'box' });
    expect(isTapInMobileInputZone(termClaude, { col: 3, row: 10 }, { agentKind: 'claude' })).toBe(false);
    expect(isTapInMobileInputZone(termClaude, { col: 3, row: 21 }, { agentKind: 'claude' })).toBe(true);

    const dshLines = Array.from({ length: 20 }, (_, i) => `dsh log ${i}`);
    dshLines[18] = '⌸ ❯ 自动';
    dshLines[19] = 'glm-5.3 · ● 1 · max';
    const termDsh = makeTerm(dshLines, { cursorY: 18, cursorHidden: true });
    expect(isTapInMobileInputZone(termDsh, { col: 2, row: 3 }, { agentKind: 'dsh' })).toBe(false);
    expect(isTapInMobileInputZone(termDsh, { col: 2, row: 18 }, { agentKind: 'dsh' })).toBe(true);
  });

  it('matches active shell cursor row at bottom, rejects scrolled-up scrollback, and ignores hidden-cursor viewers', () => {
    const shellLines = Array.from({ length: 20 }, (_, i) => (i === 19 ? 'user@host ~/repo $ ' : `stdout line ${i}`));
    const scrolledUp = makeTerm(shellLines, { baseY: 50, viewportY: 20, cursorY: 19, cursorHidden: false });
    expect(isTapInMobileInputZone(scrolledUp, { col: 5, row: 25 })).toBe(false);
    expect(isTapInMobileInputZone(scrolledUp, { col: 5, row: 69 })).toBe(true);

    const viewer = makeTerm(Array.from({ length: 20 }, (_, i) => `CPU ${i}%`), {
      type: 'alternate',
      cursorY: 0,
      cursorHidden: true,
    });
    expect(detectMobileInputZone(viewer)).toBeNull();
  });

  it('encodes single-tap clicks only when terminal mouse tracking is active', () => {
    const state = createMobileModeTracker();
    expect(encodeMobileTouchTapInput({ term: {}, trackedModes: state, cell: { col: 4, row: 2 } })).toBeNull();
    scanMobileTerminalModes(state, '\x1b[?1000;1006h');
    expect(encodeMobileTouchTapInput({ term: {}, trackedModes: state, cell: { col: 4, row: 2 } })).toBe('\x1b[<0;5;3M\x1b[<0;5;3m');
    scanMobileTerminalModes(state, '\x1b[?1016h');
    expect(encodeMobileTouchTapInput({ term: {}, trackedModes: state, cell: { col: 4, row: 2 }, pixelX: 35, pixelY: 52 })).toBe('\x1b[<0;35;52M\x1b[<0;35;52m');
  });

  it('resolves horizontal pane swipe distance, fast flick, zero-elapsed jitter, and diagonal rejection', () => {
    expect(resolveHorizontalPaneSwipe(-80, 6, 300)).toBe(1);
    expect(resolveHorizontalPaneSwipe(80, -4, 300)).toBe(-1);
    expect(resolveHorizontalPaneSwipe(-40, 4, 70)).toBe(1);
    expect(resolveHorizontalPaneSwipe(40, 4, 70)).toBe(-1);
    expect(resolveHorizontalPaneSwipe(-45, 4, 300)).toBe(0);
    expect(resolveHorizontalPaneSwipe(45, 4, 0)).toBe(0);
    expect(resolveHorizontalPaneSwipe(-70, 68, 120)).toBe(0);
    expect(resolveHorizontalPaneSwipe(-30, 0, 40)).toBe(0);
  });
});

describe('wave 3 sticky encoding fixes, expanded smart keys, and toolbar strip', () => {
  it('applies sticky Ctrl/Alt/Shift to DECCKM SS3 arrows, special Ctrl chords, Tab/Enter combos, and leaves macros untouched', () => {
    const ctrlOnce = { ctrl: 'once', alt: 'off', shift: 'off' };
    const altOnce = { ctrl: 'off', alt: 'once', shift: 'off' };
    const shiftOnce = { ctrl: 'off', alt: 'off', shift: 'once' };
    const allLocked = { ctrl: 'locked', alt: 'locked', shift: 'locked' };

    // DECCKM SS3 cursor keys + sticky modifiers -> modified CSI
    expect(applyStickyModifiersToInput('\x1bOA', ctrlOnce, { applicationCursorKeysMode: true })).toBe('\x1b[1;5A');
    expect(applyStickyModifiersToInput('\x1bOB', altOnce, { applicationCursorKeysMode: true })).toBe('\x1b[1;3B');
    expect(applyStickyModifiersToInput('\x1bOC', shiftOnce, { applicationCursorKeysMode: true })).toBe('\x1b[1;2C');
    expect(applyStickyModifiersToInput('\x1bOD', allLocked, { applicationCursorKeysMode: true })).toBe('\x1b[1;8D');
    expect(applyStickyModifiersToInput('\x1bOH', ctrlOnce, { applicationCursorKeysMode: true })).toBe('\x1b[1;5H');
    expect(applyStickyModifiersToInput('\x1bOF', shiftOnce, { applicationCursorKeysMode: true })).toBe('\x1b[1;2F');

    // Special Ctrl chords
    expect(applyStickyModifiersToInput(' ', ctrlOnce)).toBe('\x00');
    expect(applyStickyModifiersToInput('/', ctrlOnce)).toBe('\x1f');
    expect(applyStickyModifiersToInput('?', ctrlOnce)).toBe('\x7f');
    expect(applyStickyModifiersToInput('[', ctrlOnce)).toBe('\x1b');
    expect(applyStickyModifiersToInput(']', ctrlOnce)).toBe('\x1d');
    expect(applyStickyModifiersToInput('\\', ctrlOnce)).toBe('\x1c');
    expect(applyStickyModifiersToInput('^', ctrlOnce)).toBe('\x1e');
    expect(applyStickyModifiersToInput('_', ctrlOnce)).toBe('\x1f');

    // Shift+Tab and modified Enter encodings
    expect(applyStickyModifiersToInput('\t', shiftOnce)).toBe('\x1b[Z');
    expect(applyStickyModifiersToInput('\r', shiftOnce, { kittyKeyboardFlags: 1 })).toBe('\x1b[13;2u');
    expect(applyStickyModifiersToInput('\r', shiftOnce, { modifyOtherKeys: 2 })).toBe('\x1b[27;2;13~');
    expect(applyStickyModifiersToInput('\r', shiftOnce, {})).toBe('\x1b\r');

    expect(applyStickyModifiersToInput('\r', altOnce, { kittyKeyboardFlags: 1 })).toBe('\x1b[13;3u');
    expect(applyStickyModifiersToInput('\r', altOnce, { modifyOtherKeys: 2 })).toBe('\x1b[27;3;13~');
    expect(applyStickyModifiersToInput('\r', altOnce, {})).toBe('\x1b\r');

    expect(applyStickyModifiersToInput('\r', ctrlOnce, { kittyKeyboardFlags: 1 })).toBe('\x1b[13;5u');
    expect(applyStickyModifiersToInput('\r', ctrlOnce, { modifyOtherKeys: 2 })).toBe('\x1b[27;5;13~');
    expect(applyStickyModifiersToInput('\r', ctrlOnce, {})).toBe('\r');

    // Never mangle multi-char macros/commands or single-byte control chords (<32)
    expect(applyStickyModifiersToInput('/compact\r', allLocked, {})).toBe('/compact\r');
    expect(applyStickyModifiersToInput('\x1b[5~', allLocked, {})).toBe('\x1b[5~');
    expect(applyStickyModifiersToInput('git status', altOnce, {})).toBe('git status');
    expect(applyStickyModifiersToInput('\x03', altOnce, {})).toBe('\x03');
  });

  it('resolves expanded smart keys for idle/failed/interrupted, interactiveKind, generic agents, and tmux copy-mode', () => {
    const codexIdle = resolveAgentSmartKeys({ agentType: 'codex', status: 'idle' });
    expect(codexIdle.keys.map((k) => k.label)).toEqual(['模式', '历史', '回退']);
    expect(codexIdle.keys[0].writes).toEqual(['\x1b[Z']);
    expect(codexIdle.keys[1].writes).toEqual(['\x1b[A']);
    expect(codexIdle.keys[2].writes).toEqual(['\x1b', '\x1b']);

    expect(resolveAgentSmartKeys({ agentType: 'gemini', status: 'working' }).agent).toBe('gemini');
    expect(resolveAgentSmartKeys({ agentType: 'gemini', status: 'permission' }).keys[0].primary).toBe(true);
    expect(resolveAgentSmartKeys({ agentType: 'gemini', status: 'idle' }).keys.map((k) => k.id)).toContain('yolo');
    expect(resolveAgentSmartKeys({ agentType: 'opencode', status: 'idle' }).agent).toBe('opencode');
    expect(resolveAgentSmartKeys({ agentType: 'aider', status: 'idle' }).agent).toBe('aider');
    expect(resolveAgentSmartKeys({ agentType: 'antigravity', status: 'done' }).agent).toBe('antigravity');

    for (const agent of ['dsh', 'qoder', 'cursor', 'goose', 'amp', 'kiro', 'cline', 'kimi', 'qwen', 'trae']) {
      const res = resolveAgentSmartKeys({ agentType: agent, status: 'working' });
      expect(res).not.toBeNull();
      expect(res.keys.length).toBeGreaterThanOrEqual(2);
    }

    expect(resolveAgentSmartKeys({ agentType: 'claude', status: 'failed' }).state).toBe('failed');
    expect(resolveAgentSmartKeys({ agentType: 'claude', status: 'interrupted' }).state).toBe('interrupted');

    // interactiveKind awareness
    expect(resolveAgentSmartKeys({ agentType: 'claude', status: 'permission', interactiveKind: 'plan' }).keys[0].id).toBe('approve');
    expect(resolveAgentSmartKeys({ agentType: 'claude', status: 'permission', interactiveKind: 'question' }).keys.map((k) => k.id)).toContain('toggle');
    expect(resolveAgentSmartKeys({ agentType: 'claude', status: 'permission', interactiveKind: 'trust' }).keys[0].id).toBe('trust');
    expect(resolveAgentSmartKeys({ agentType: 'claude', status: 'permission', interactiveKind: 'menu' }).keys[0].id).toBe('up');
    expect(resolveAgentSmartKeys({ agentType: 'claude', status: 'permission', interactiveKind: 'auth' }).keys[0].id).toBe('confirm');
    // approval preserves agent-specific claude 1/2/Esc
    expect(resolveAgentSmartKeys({ agentType: 'claude', status: 'permission', interactiveKind: 'approval' }).keys.map((k) => k.id)).toEqual(['yes', 'always', 'no']);

    // tmux copy-mode overrides agent
    const copyMode = resolveAgentSmartKeys({ agentType: 'claude', status: 'working', paneInMode: true });
    expect(copyMode).toMatchObject({ agent: 'tmux', state: 'copy-mode' });
    expect(copyMode.keys.map((k) => k.writes[0])).toEqual(['\x1b[5~', '\x1b[6~', '/', 'q']);
  });

  it('supports flick-up preview, hold-repeat scroll cancel, trackpad scrubbing, and fallback paste sheet', () => {
    vi.useFakeTimers();
    try {
      const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>');
      const win = dom.window;
      const doc = win.document;
      const host = doc.getElementById('host');
      const ptr = (type, x, y) => Object.assign(
        new win.Event(type, { bubbles: true, cancelable: true }),
        { clientX: x, clientY: y, pointerId: 1 },
      );

      // 1. bindFlickGesture: flick-up fires popup and cancels hold-repeat/tap; >10px move cancels repeat
      const flickBtn = doc.createElement('button');
      host.append(flickBtn);
      let taps = 0;
      let flicks = 0;
      const stopFlick = bindFlickGesture(flickBtn, {
        repeatable: true,
        popupLabel: 'Home',
        onTap: () => { taps += 1; },
        onFlick: () => { flicks += 1; },
        globalObj: win,
        previewHost: host,
      });

      // Horizontal move > 10px cancels hold-repeat and suppresses tap (no eager pointerdown tap!)
      flickBtn.dispatchEvent(ptr('pointerdown', 100, 100));
      flickBtn.dispatchEvent(ptr('pointermove', 115, 100));
      vi.advanceTimersByTime(450);
      flickBtn.dispatchEvent(ptr('pointerup', 115, 100));
      expect(taps).toBe(0);
      expect(flicks).toBe(0);

      // Flick up (dy <= -18px) shows .wb-flick-preview and triggers ONLY onFlick on release
      taps = 0;
      flickBtn.dispatchEvent(ptr('pointerdown', 100, 100));
      flickBtn.dispatchEvent(ptr('pointermove', 100, 76));
      expect(host.querySelector('.wb-flick-preview')?.textContent).toBe('Home');
      vi.advanceTimersByTime(450);
      flickBtn.dispatchEvent(ptr('pointerup', 100, 76));
      expect(host.querySelector('.wb-flick-preview')).toBeNull();
      expect(flicks).toBe(1);
      expect(taps).toBe(0);

      // Clean short tap fires once on pointerup and suppresses browser click at +20ms
      flickBtn.dispatchEvent(ptr('pointerdown', 100, 100));
      flickBtn.dispatchEvent(ptr('pointerup', 100, 100));
      vi.advanceTimersByTime(20);
      flickBtn.click();
      expect(taps).toBe(1);
      stopFlick();

      // 2. createTrackpadScrubber: DECCKM scrub, Alt/Shift Home/End/PgUp/PgDn, 4ms haptic, flick-up ^J
      const tpBtn = doc.createElement('button');
      host.append(tpBtn);
      const vibrate = vi.fn();
      Object.defineProperty(win.navigator, 'vibrate', { value: vibrate, configurable: true });
      const steps = [];
      let tpTaps = 0;
      let tpFlicks = 0;
      let scrubEnds = 0;
      let modState = { ctrl: 'off', alt: 'off', shift: 'off' };
      let modes = { applicationCursorKeysMode: true, kittyKeyboardFlags: 0 };
      const stopTp = createTrackpadScrubber(tpBtn, {
        popupLabel: '^J',
        onTap: () => { tpTaps += 1; },
        onFlick: () => { tpFlicks += 1; },
        onStep: (seq, meta) => steps.push({ seq, meta }),
        onScrubEnd: () => { scrubEnds += 1; },
        getModes: () => modes,
        getStickyModifiers: () => modState,
        globalObj: win,
        previewHost: host,
      });

      // Drag right 28px -> 2 right DECCKM steps (\x1bOC)
      tpBtn.dispatchEvent(ptr('pointerdown', 50, 50));
      tpBtn.dispatchEvent(ptr('pointermove', 78, 50));
      tpBtn.dispatchEvent(ptr('pointerup', 78, 50));
      expect(steps.map((s) => s.seq)).toEqual(['\x1bOC', '\x1bOC']);
      expect(vibrate).toHaveBeenCalledWith(4);
      expect(scrubEnds).toBe(1);

      // Hold 160ms + drag up 16px with Alt armed -> PgUp (\x1b[5~), left 14px -> Home (\x1bOH)
      steps.length = 0;
      modState = { ctrl: 'off', alt: 'once', shift: 'off' };
      tpBtn.dispatchEvent(ptr('pointerdown', 50, 50));
      vi.advanceTimersByTime(170);
      expect(tpBtn.classList.contains('is-scrubbing')).toBe(true);
      tpBtn.dispatchEvent(ptr('pointermove', 50, 34));
      tpBtn.dispatchEvent(ptr('pointermove', 36, 34));
      tpBtn.dispatchEvent(ptr('pointerup', 36, 34));
      expect(steps.map((s) => s.seq)).toEqual(['\x1b[5~', '\x1bOH']);
      expect(steps.every((s) => s.meta.raw)).toBe(true);
      expect(scrubEnds).toBe(2);

      // Quick flick up -> ^J
      tpBtn.dispatchEvent(ptr('pointerdown', 50, 50));
      tpBtn.dispatchEvent(ptr('pointermove', 50, 26));
      expect(host.querySelector('.wb-flick-preview')?.textContent).toBe('^J');
      tpBtn.dispatchEvent(ptr('pointerup', 50, 26));
      expect(tpFlicks).toBe(1);
      expect(tpTaps).toBe(0);
      stopTp();

      // 3. createPrimaryStrip: 3 pages × 5 keys, 3 dots, contextual 5th key across scenes
      const sent = [];
      const strip = createPrimaryStrip({
        doc,
        globalObj: win,
        previewHost: host,
        pasteSheetHost: host,
        onSend: (seq, opts) => sent.push({ seq, opts }),
      });
      host.append(strip.slotEl);
      expect(strip.keysEl.querySelectorAll('.wb-key-page')).toHaveLength(3);
      for (const page of strip.keysEl.querySelectorAll('.wb-key-page')) {
        expect(page.querySelectorAll('button')).toHaveLength(5);
      }
      expect(strip.dotsEl.querySelectorAll('.wb-page-dot')).toHaveLength(3);
      for (const btn of strip.keysEl.querySelectorAll('button')) {
        expect(btn.tabIndex).toBe(-1);
      }
      expect(strip.keysEl.querySelector('[data-wb-key="ctx"] .wb-key-main')?.textContent).toBe('|');
      strip.setScene('claude');
      expect(strip.keysEl.querySelector('[data-wb-key="ctx"] .wb-key-main')?.textContent).toBe('/');
      strip.setScene('vim');
      expect(strip.keysEl.querySelector('[data-wb-key="ctx"] .wb-key-main')?.textContent).toBe(':');
      strip.setScene('tmux');
      expect(strip.keysEl.querySelector('[data-wb-key="ctx"] .wb-key-main')?.textContent).toBe('C-b');
      strip.setScene('monitor');
      expect(strip.keysEl.querySelector('[data-wb-key="ctx"] .wb-key-main')?.textContent).toBe('q');
      strip.keysEl.querySelector('[data-wb-key="ctx"]').click();
      expect(sent.at(-1).seq).toBe('q');

      // B-WB-1 Option 2: setSmartKeys merges smart keys as Page 0 without replacing standard keys;
      // 'working' updates Page 0 silently + sets .has-working-dot without yanking user off Page 1+,
      // while blocking states ('permission', 'copy-mode') auto-snap to Page 0 and return to Esc/Tab on idle.
      let clientW = 280;
      let scrollLeftVal = 0;
      Object.defineProperty(strip.keysEl, 'clientWidth', { get: () => clientW, configurable: true });
      Object.defineProperty(strip.keysEl, 'scrollLeft', {
        get: () => scrollLeftVal,
        set: (v) => { scrollLeftVal = Number(v) || 0; },
        configurable: true,
      });
      strip.keysEl.scrollTo = ({ left }) => { scrollLeftVal = Number(left) || 0; };

      const workingSmart = resolveAgentSmartKeys({ agentType: 'claude', status: 'working' });
      const permissionSmart = resolveAgentSmartKeys({ agentType: 'claude', status: 'permission' });
      const copyModeSmart = resolveAgentSmartKeys({ agentType: 'claude', status: 'working', paneInMode: true });
      const idleSmart = resolveAgentSmartKeys({ agentType: 'claude', status: 'idle' });

      // Initial 'working' state keeps toolbar on Esc/Tab (Page 1) and lights Page 0 indicator dot
      strip.setSmartKeys(workingSmart, (item) => sent.push({ seq: item.writes?.[0] }), { paneKey: 'dev:%1' });
      expect(strip.keysEl.querySelectorAll('.wb-key-page')).toHaveLength(3);
      expect(strip.keysEl.querySelector('.wb-smart-page')).not.toBeNull();
      expect(strip.keysEl.firstElementChild).toBe(strip.keysEl.querySelector('.wb-smart-page'));
      expect(strip.dotsEl.querySelectorAll('.wb-page-dot')).toHaveLength(4);
      const smartDot = strip.dotsEl.querySelector('.wb-page-dot.is-smart');
      expect(smartDot.classList.contains('is-urgent')).toBe(false);
      expect(smartDot.classList.contains('is-working')).toBe(true);
      expect(smartDot.classList.contains('has-working-dot')).toBe(true);
      expect(strip.getActivePageIndex()).toBe(1);
      expect(scrollLeftVal).toBe(280);

      // Compact class applied when 4+ smart keys fit on one strip page, and Page 0 keys still work
      expect(strip.keysEl.querySelector('.wb-smart-page').classList.contains('is-compact')).toBe(true);
      strip.keysEl.querySelector('.wb-smart-key[data-smart-key="stop"]').click();
      expect(sent.at(-1).seq).toBe('\x1b');

      // Idle -> working while user is on Page 2 must NOT yank toolbar away from Page 2;
      // Page 0 smart actions update silently and pager dot shows running indicator.
      strip.setSmartKeys(idleSmart, (item) => sent.push({ seq: item.writes?.[0] }), { paneKey: 'dev:%1' });
      strip.scrollToPage(2, { instant: true });
      expect(strip.getActivePageIndex()).toBe(2);
      strip.setSmartKeys(workingSmart, (item) => sent.push({ seq: item.writes?.[0] }), { paneKey: 'dev:%1' });
      expect(strip.getActivePageIndex()).toBe(2);
      expect(scrollLeftVal).toBe(560);
      expect(strip.keysEl.querySelector('.wb-smart-page')?.dataset.smartState).toBe('working');
      expect(strip.keysEl.querySelector('.wb-smart-key[data-smart-key="stop"]')).not.toBeNull();
      expect(smartDot.classList.contains('has-working-dot')).toBe(true);

      // Navigating to Page 0 clears away-indicator; navigating back to Page 1 restores it while working
      strip.scrollToPage(0, { instant: true });
      expect(smartDot.classList.contains('has-working-dot')).toBe(false);
      strip.scrollToPage(1, { instant: true });
      expect(smartDot.classList.contains('has-working-dot')).toBe(true);

      // Blocking 'permission' state auto-snaps to Page 0 with is-urgent, and returning to idle snaps back to Page 1
      strip.setSmartKeys(permissionSmart, (item) => sent.push({ seq: item.writes?.[0] }), { paneKey: 'dev:%1' });
      expect(strip.getActivePageIndex()).toBe(0);
      expect(scrollLeftVal).toBe(0);
      expect(smartDot.classList.contains('is-urgent')).toBe(true);
      expect(smartDot.classList.contains('has-working-dot')).toBe(false);

      strip.setSmartKeys(idleSmart, (item) => sent.push({ seq: item.writes?.[0] }), { paneKey: 'dev:%1' });
      expect(strip.getActivePageIndex()).toBe(1);
      expect(scrollLeftVal).toBe(280);
      expect(smartDot.classList.contains('is-urgent')).toBe(false);

      // Blocking 'copy-mode' also auto-snaps to Page 0
      strip.scrollToPage(2, { instant: true });
      strip.setSmartKeys(copyModeSmart, (item) => sent.push({ seq: item.writes?.[0] }), { paneKey: 'dev:%1' });
      expect(strip.getActivePageIndex()).toBe(0);
      expect(smartDot.classList.contains('is-urgent')).toBe(true);

      // Same idle state update must not hijack user who swiped to Page 2
      strip.setSmartKeys(idleSmart, (item) => sent.push({ seq: item.writes?.[0] }), { paneKey: 'dev:%1' });
      strip.scrollToPage(2, { instant: true });
      expect(strip.getActivePageIndex()).toBe(2);
      strip.setSmartKeys(idleSmart, (item) => sent.push({ seq: item.writes?.[0] }), { paneKey: 'dev:%1' });
      expect(strip.getActivePageIndex()).toBe(2);

      // Removing smart keys removes Page 0 cleanly and keeps index in bounds
      strip.setSmartKeys(null);
      expect(strip.keysEl.querySelector('.wb-smart-page')).toBeNull();
      expect(strip.dotsEl.querySelectorAll('.wb-page-dot')).toHaveLength(3);
      expect(strip.getActivePageIndex()).toBe(1);

      strip.destroy();

      // 4. openFallbackPasteSheet: submits text & closes
      const pasted = [];
      const sheet = openFallbackPasteSheet({ container: host, doc, onSubmit: (t) => pasted.push(t) });
      expect(host.querySelector('.wb-paste-sheet')).not.toBeNull();
      sheet.textarea.value = 'pasted-line';
      host.querySelector('.wb-paste-sheet-btn.is-primary').click();
      expect(pasted).toEqual(['pasted-line']);
      expect(host.querySelector('.wb-paste-sheet')).toBeNull();

      dom.window.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('wires SeamWindowSession.send raw bypass & DECCKM+sticky order, active-pane-only scene sync, viewport lift, and fallback paste in Workbench', async () => {
    const dom = new JSDOM('<main id="host"></main><nav class="mobile-dock"></nav>', { url: 'https://panel.test' });
    const win = dom.window;
    const remote = { instanceId: '42:123', sessionId: '$1', windowId: '@1', paneId: '%1' };
    win.Api = {
      nodeUrl: (server, path) => '/n/' + server + path,
      workspaceUrl: (server, path) => '/n/' + server + '/api/workspace' + path,
      get: vi.fn(async () => ({ available: true, protocol: 1 })),
      post: vi.fn(async () => ({})),
      del: vi.fn(),
    };
    win.Router = { go: vi.fn() };
    win.MobileUI = { isMobile: () => true };

    const drawerCalls = [];
    const drawerApi = {
      setScene: vi.fn(),
      setPaneKey: vi.fn(),
      syncStickyModifiers: vi.fn(),
      setSmartKeys: vi.fn(),
      destroy: vi.fn(),
    };
    win.FabDrawer = {
      mount: (_node, opts) => {
        drawerCalls.push(opts);
        return drawerApi;
      },
    };
    win.FabScene = {
      loadScenes: () => [
        { id: 'terminal', name: '终端', icon: '>_', detect: [] },
        { id: 'vim', name: 'Vim', icon: '⌨', detect: ['vim'] },
        { id: 'claude', name: 'Claude', icon: '✦', detect: ['claude'] },
      ],
      matchScene: (cmd) => (String(cmd || '').includes('vim') ? 'vim' : 'terminal'),
      resolveScene: (ctx) => ({
        sceneId: ctx?.agentInfo?.agentType === 'claude' ? 'claude' : (String(ctx?.command || '').includes('vim') ? 'vim' : 'terminal'),
        source: 'command',
        pinned: false,
      }),
    };
    win.AgentStatus = {
      getPane: vi.fn((_sid, pid) => (pid === '%1' ? { agentType: 'claude', status: 'working' } : null)),
    };

    const sessions = [];
    class MockSession {
      constructor(globalObj, options) {
        this.options = options;
        this.target = options.target;
        this.status = 'live';
        this.activePaneId = '%1';
        this.context = { ...options.target, paneId: '%1', command: 'claude' };
        this.term = { options: { fontSize: 14 }, textarea: globalObj.document.createElement('textarea'), getSelection: () => '' };
        this.term.textarea.className = 'xterm-helper-textarea';
        options.container.append(this.term.textarea);
        this.ready = Promise.resolve();
        this.stickyModifiers = createStickyModifiersState();
        this.modes = { applicationCursorKeysMode: true, kittyKeyboardFlags: 0, modifyOtherKeys: 0 };
        sessions.push(this);
      }
      requestContext() { return Promise.resolve(this.context); }
      getPaneMeta() { return { command: this.context.command, cwd: '/srv/repo' }; }
      getActivePaneModes() { return this.modes; }
      setStickyModifier(name, mode) {
        this.stickyModifiers = { ...this.stickyModifiers, [name]: mode === 'locked' ? 'locked' : (mode ? 'once' : 'off') };
      }
      applyMobileKeyboardLift = vi.fn();
      fit() {}
      setVisible() {}
      focus() { this.term.textarea.focus(); }
      paste = vi.fn(() => true);
      send = vi.fn(() => true);
      dispose() { this.disposed = true; }
    }

    const host = win.document.getElementById('host');
    const api = createWorkbench(win, { storageScope: 'test-wave3', Session: MockSession });
    const view = await api.create({ serverId: 'dev', ...remote });
    await api.render('dev', view.id, { container: host });
    const session = sessions[0];
    session.options.onContext(session.context);

    // Smart keys live inside the single-row strip (.wb-mobile-tools), with no stacked sibling bar
    expect(host.querySelector('.wb-smart-keys')).toBeNull();
    const smartStop = host.querySelector('.wb-mobile-tools .wb-smart-page .wb-smart-key[data-smart-key="stop"]');
    expect(smartStop).not.toBeNull();
    smartStop.click();
    expect(session.send).toHaveBeenCalledWith('\x1b', { raw: true });

    // Open drawer -> passes paneKey, getPaneModes, getStickyModifiers, onToggleModifier
    host.querySelector('.fab-tool').click();
    expect(drawerCalls[0].paneKey).toBe('dev:%1');
    expect(typeof drawerCalls[0].getPaneModes).toBe('function');
    expect(typeof drawerCalls[0].getStickyModifiers).toBe('function');
    expect(typeof drawerCalls[0].onToggleModifier).toBe('function');
    expect(drawerApi.setScene).toHaveBeenCalledWith('claude', { auto: true });

    // Background pane pane-cmd-changed must NOT hijack active pane %1
    drawerApi.setScene.mockClear();
    win.dispatchEvent(new win.CustomEvent('pane-cmd-changed', {
      detail: { serverId: 'dev', paneId: '%99', cmd: 'vim', sceneId: 'vim' },
    }));
    expect(drawerApi.setScene).not.toHaveBeenCalled();

    // Active pane %1 pane-cmd-changed updates .fab-tool glyph, contextual 5th key, and drawer scene
    win.AgentStatus.getPane.mockReturnValue(null);
    win.dispatchEvent(new win.CustomEvent('pane-cmd-changed', {
      detail: { serverId: 'dev', paneId: '%1', cmd: 'vim', sceneId: 'vim' },
    }));
    expect(drawerApi.setScene).toHaveBeenCalledWith('vim', { auto: true });
    expect(host.querySelector('.fab-tool .wb-tool-glyph').textContent).toBe('⌨');
    expect(host.querySelector('[data-wb-key="ctx"] .wb-key-main').textContent).toBe(':');

    // Empty cmd in pane-cmd-changed must reset back to shell even if cached command is stale
    win.dispatchEvent(new win.CustomEvent('pane-cmd-changed', {
      detail: { serverId: 'dev', paneId: '%1', cmd: '' },
    }));
    expect(drawerApi.setScene).toHaveBeenLastCalledWith('terminal', { auto: true });
    expect(host.querySelector('[data-wb-key="ctx"] .wb-key-main').textContent).toBe('|');

    // Manual onSceneChange from FabDrawer updates .fab-tool glyph and contextual 5th key immediately
    drawerCalls[0].onSceneChange('vim');
    expect(host.querySelector('.fab-tool .wb-tool-glyph').textContent).toBe('⌨');
    expect(host.querySelector('[data-wb-key="ctx"] .wb-key-main').textContent).toBe(':');

    // anymux:mobile-viewport-changed drives applyMobileKeyboardLift and resets when closed
    win.dispatchEvent(new win.CustomEvent('anymux:mobile-viewport-changed', {
      detail: { mobile: true, keyboardOpen: true, viewportHeight: 500, expandedHeight: 800 },
    }));
    expect(session.applyMobileKeyboardLift).toHaveBeenCalledWith(300);
    win.dispatchEvent(new win.CustomEvent('anymux:mobile-viewport-changed', {
      detail: { mobile: true, keyboardOpen: false, viewportHeight: 800, expandedHeight: 800 },
    }));
    expect(session.applyMobileKeyboardLift).toHaveBeenLastCalledWith(0);

    // Clipboard readText error opens fallback paste sheet
    Object.defineProperty(win.navigator, 'clipboard', {
      value: { readText: vi.fn(async () => { throw new Error('blocked'); }) },
      configurable: true,
    });
    host.querySelector('[data-wb-key="paste"]').click();
    await vi.waitFor(() => expect(host.querySelector('.wb-paste-sheet')).not.toBeNull());
    host.querySelector('.wb-paste-input').value = 'fallback text';
    host.querySelector('.wb-paste-sheet-btn.is-primary').click();
    expect(session.paste).toHaveBeenCalledWith('fallback text');

    // Real SeamWindowSession.send raw bypass + DECCKM + sticky modifier ordering
    const protoSent = [];
    const fakeSess = {
      disposed: false,
      stickyModifiers: { ctrl: 'once', alt: 'off', shift: 'off' },
      stickyCtrl: true,
      inputVersion: 0,
      panes: new Map([['%1', { paneId: '%1', hydrated: true, term: { modes: { applicationCursorKeysMode: true } } }]]),
      activePaneId: '%1',
      global: { performance: { now: () => 100 } },
      _canSendPaneInput: () => true,
      getActivePaneModes: SeamWindowSession.prototype.getActivePaneModes,
      _emitStickyState: vi.fn(),
      _sendInput: (_pid, data) => { protoSent.push(data); return true; },
    };
    // { raw: true } bypasses sticky Ctrl and keeps it armed
    expect(SeamWindowSession.prototype.send.call(fakeSess, '/help\r', { raw: true })).toBe(true);
    expect(protoSent.at(-1)).toBe('/help\r');
    expect(fakeSess.stickyModifiers.ctrl).toBe('once');

    // Unmodified drawer commands/control keys do NOT consume sticky one-shots
    expect(SeamWindowSession.prototype.send.call(fakeSess, '/status\r')).toBe(true);
    expect(SeamWindowSession.prototype.send.call(fakeSess, '\x03')).toBe(true);
    expect(fakeSess.stickyModifiers.ctrl).toBe('once');

    // Normal send('\x1b[A') with DECCKM + sticky Ctrl -> \x1b[1;5A (and consumes once)
    expect(SeamWindowSession.prototype.send.call(fakeSess, '\x1b[A')).toBe(true);
    expect(protoSent.at(-1)).toBe('\x1b[1;5A');
    expect(fakeSess.stickyModifiers.ctrl).toBe('off');

    // Normal send('\x1b[A') with DECCKM & no sticky modifier -> \x1bOA
    expect(SeamWindowSession.prototype.send.call(fakeSess, '\x1b[A')).toBe(true);
    expect(protoSent.at(-1)).toBe('\x1bOA');

    // CSS contract checks: 44px targets, keyboard/dismiss swap, landscape IME fold, glass backdrop
    const css = readFileSync('plugins/workbench/client/css/workbench.css', 'utf8');
    expect(css).toMatch(/\.seam-mobile-pane-bar\s*\{[^}]*height:\s*48px;/);
    expect(css).toMatch(/\.seam-mobile-pane-step\s*\{[^}]*width:\s*44px;\s*height:\s*44px;/);
    expect(css).toMatch(/\.pane-btn\.is-pane-menu,\s*\.pane-btn\.is-close\s*\{\s*width:\s*44px;\s*height:\s*44px;/);
    expect(css).toMatch(/\.wb-smart-key\s*\{[^}]*min-height:\s*44px;/);
    expect(css).toContain('html.mobile-keyboard-open .wb-mobile .wb-mobile-tools .mobile-terminal-keyboard { display: none; }');
    expect(css).toContain('html.mobile-keyboard-open .wb-mobile .wb-mobile-tools .wb-mobile-kbd-dismiss { display: inline-flex; }');
    expect(css).toContain('.wb-mobile .wb-smart-page');
    expect(css).not.toContain('.wb-smart-keys');
    expect(css).toContain('html[data-wallpaper-active] .wb-mobile .wb-mobile-tools');
    expect(css).toContain('html[data-native-transparency] .wb-mobile .wb-mobile-tools');
    expect(css).toContain('@media (prefers-reduced-transparency: reduce)');

    // SeamWindowSession._syncMobileViewportTransform avoids double-lifting already-shrunk alt-screen panes
    const altEl = win.document.createElement('div');
    let bodyClientH = 611;
    const altBody = { clientWidth: 390, get clientHeight() { return bodyClientH; } };
    const altEntry = {
      isRich: false,
      body: altBody,
      fitScale: 1,
      userScale: 1,
      panX: 0,
      panY: 0,
      term: {
        cols: 40,
        rows: 38,
        element: altEl,
        buffer: { active: { type: 'alternate', cursorY: 37 } },
      },
    };
    const fakeLiftSess = {
      global: win,
      _mobileKeyboardLift: 0,
      _isMobile: () => true,
      _cellMetrics: () => ({ width: 8, height: 18 }),
      _syncMobileViewportTransform: SeamWindowSession.prototype._syncMobileViewportTransform,
    };
    // Initial expanded baseline (availH = 611 - MOBILE_PANE_PAD_Y(4) = 607)
    fakeLiftSess._syncMobileViewportTransform(altEntry);
    expect(altEntry._expandedAvailH).toBe(607);
    // Simulate CSS --mobile-viewport-height shrinking container by 300px when keyboard opens
    win.document.documentElement.classList.add('mobile-keyboard-open');
    bodyClientH = 311;
    fakeLiftSess._mobileKeyboardLift = 300;
    fakeLiftSess._syncMobileViewportTransform(altEntry);
    // Alt-screen panY already shifts by 307 - 684 = -377; must NOT double-subtract another 300px!
    expect(altEl.style.transform).toContain('translate3d(0.0px, -377.0px, 0)');
    // Unshrunk container (iOS visual-only resize): remainingLift lifts by 300px so bottom row reaches 307
    altEntry.panY = 0;
    bodyClientH = 611;
    fakeLiftSess._syncMobileViewportTransform(altEntry);
    expect(altEl.style.transform).toContain('translate3d(0.0px, -377.0px, 0)');
    win.document.documentElement.classList.remove('mobile-keyboard-open');

    // bindFlickGesture suppresses browser click arriving ~20ms after pointerup on repeatable & flick keys
    vi.useFakeTimers();
    try {
      const stripHost = win.document.createElement('div');
      win.document.body.append(stripHost);
      let bkspCalls = 0;
      const bkspBtn = win.document.createElement('button');
      stripHost.append(bkspBtn);
      const stopBksp = bindFlickGesture(bkspBtn, {
        repeatable: true,
        onTap: () => { bkspCalls += 1; },
        globalObj: win,
        previewHost: stripHost,
      });
      const ptrEv = (type, x, y) => Object.assign(
        new win.Event(type, { bubbles: true, cancelable: true }),
        { clientX: x, clientY: y, pointerId: 9 },
      );
      bkspBtn.dispatchEvent(ptrEv('pointerdown', 30, 30));
      bkspBtn.dispatchEvent(ptrEv('pointerup', 30, 30));
      await vi.advanceTimersByTimeAsync(20);
      bkspBtn.click();
      expect(bkspCalls).toBe(1);
      stopBksp();
    } finally {
      vi.useRealTimers();
    }

    api.unmount();
    dom.window.close();
  });

  it('keeps .fab-tool pinned to linear layout-grid (no double brand logo), aligns Page 0 sublabels/trackpad dots, and wires FabDrawer & paste sheet into AnymuxBackStack/Overlay', async () => {
    const dom = new JSDOM('<main id="host"></main><nav class="mobile-dock"></nav>', {
      url: 'https://panel.test',
      runScripts: 'outside-only',
    });
    const win = dom.window;
    win.eval(readFileSync('plugins/ui/client/js/icon-registry.js', 'utf8'));
    win.eval(readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8'));
    win.eval(readFileSync('plugins/ui/client/js/agent-icons-data.js', 'utf8'));
    win.eval(readFileSync('plugins/ui/client/js/agent-status.js', 'utf8'));
    win.eval(readFileSync('plugins/keypad/client/js/fab-scene.js', 'utf8'));

    const remote = { instanceId: '42:123', sessionId: '$1', windowId: '@1', paneId: '%1' };
    win.Api = {
      nodeUrl: (server, path) => '/n/' + server + path,
      workspaceUrl: (server, path) => '/n/' + server + '/api/workspace' + path,
      get: vi.fn(async () => ({ available: true, protocol: 1 })),
      post: vi.fn(async () => ({})),
      del: vi.fn(),
    };
    win.Router = { go: vi.fn() };
    win.MobileUI = { isMobile: () => true };

    let currentAgent = { agentType: 'claude', status: 'working' };
    win.AgentStatus.getPane = vi.fn((_sid, pid) => (pid === '%1' ? currentAgent : null));

    const drawerApi = {
      setScene: vi.fn(),
      setPaneKey: vi.fn(),
      setActiveAgentKind: vi.fn(),
      syncStickyModifiers: vi.fn(),
      setSmartKeys: vi.fn(),
      destroy: vi.fn(),
    };
    win.FabDrawer = { mount: () => drawerApi };

    const sessions = [];
    class MockSession {
      constructor(globalObj, options) {
        this.options = options;
        this.target = options.target;
        this.status = 'live';
        this.activePaneId = '%1';
        this.context = { ...options.target, paneId: '%1', command: 'claude' };
        this.term = { options: { fontSize: 14 }, textarea: globalObj.document.createElement('textarea'), getSelection: () => '' };
        options.container.append(this.term.textarea);
        this.ready = Promise.resolve();
        this.stickyModifiers = createStickyModifiersState();
        this.modes = { applicationCursorKeysMode: true, kittyKeyboardFlags: 0, modifyOtherKeys: 0 };
        sessions.push(this);
      }
      requestContext() { return Promise.resolve(this.context); }
      getPaneMeta() { return { command: this.context.command, cwd: '/srv/repo' }; }
      getActivePaneModes() { return this.modes; }
      setStickyModifier() {}
      applyMobileKeyboardLift() {}
      fit() {}
      setVisible() {}
      focus() {}
      paste() { return true; }
      send() { return true; }
      dispose() { this.disposed = true; }
    }

    const host = win.document.getElementById('host');
    const api = createWorkbench(win, { storageScope: 'test-phase2-mobile', Session: MockSession });
    const view = await api.create({ serverId: 'dev', ...remote });
    await api.render('dev', view.id, { container: host });
    sessions[0].options.onContext(sessions[0].context);

    // Left wing .fab-tool stays unified linear layout-grid (no brand logo collision), signals scene via dataset + dot
    const fab = host.querySelector('.fab-tool');
    expect(fab.dataset.scene).toBe('claude');
    expect(fab.classList.contains('has-scene')).toBe(true);
    expect(fab.classList.contains('has-app-icon')).toBe(false);
    expect(fab.querySelector('.wb-tool-icon-slot svg[data-icon="layout-grid"]')).not.toBeNull();
    expect(fab.querySelector('.wb-tool-dot')).not.toBeNull();

    // Right wing keyboard / keyboard-hide pair uses AnymuxIcons
    expect(host.querySelector('.mobile-terminal-keyboard svg[data-icon="keyboard"]')).not.toBeNull();
    expect(host.querySelector('.wb-mobile-kbd-dismiss svg[data-icon="keyboard-hide"]')).not.toBeNull();

    // Page 0 sublabels strictly follow "top-right = flick-up output" + 3 micro-dots on trackpad Enter
    const subFor = (key) => host.querySelector(`.wb-key-page[data-page="0"] button[data-wb-key="${key}"] .wb-key-sub`)?.textContent;
    expect(subFor('esc')).toBe('×2');
    expect(subFor('tab')).toBe('⇧T');
    expect(subFor('ctrl-mod')).toBe('^C');
    expect(subFor('alt-mod')).toBe('^J');
    expect(subFor('enter')).toBe('^J');
    expect(host.querySelectorAll('button[data-wb-key="enter"] .wb-key-trackpad-dots i')).toHaveLength(3);

    // Switching agents keeps layout-grid on bottom bar while forwarding activeKind into FabDrawer when opened
    currentAgent = { agentType: 'antigravity', status: 'idle' };
    sessions[0].context.command = 'agy';
    win.dispatchEvent(new win.CustomEvent('pane-cmd-changed', {
      detail: { serverId: 'dev', paneId: '%1', cmd: 'agy' },
    }));
    expect(fab.dataset.scene).toBe('antigravity');
    expect(fab.classList.contains('has-app-icon')).toBe(false);
    expect(fab.querySelector('.wb-tool-icon-slot svg[data-icon="layout-grid"]')).not.toBeNull();

    // Opening FabDrawer coordinates with AnymuxMobileOverlay (L2 mutual exclusion) and AnymuxBackStack (L2)
    const siblingClose = vi.fn();
    win.AnymuxMobileOverlay.register('sibling-l2', { level: 2, isOpen: () => true, close: siblingClose });
    fab.click();
    expect(siblingClose).toHaveBeenCalledOnce();
    expect(drawerApi.setActiveAgentKind).toHaveBeenLastCalledWith('antigravity');
    expect(host.querySelector('#workbench-key-drawer').classList.contains('open')).toBe(true);
    expect(win.AnymuxBackStack.has('fab-drawer')).toBe(true);
    expect(win.AnymuxBackStack.handleBack()).toBe(true);
    expect(host.querySelector('#workbench-key-drawer').classList.contains('open')).toBe(false);
    expect(win.AnymuxBackStack.has('fab-drawer')).toBe(false);

    // A-WB-4: Workbench focusin sentinel closes #workbench-key-drawer on external text inputs (.iq-input / .wb-pane-search-input)
    fab.click();
    expect(host.querySelector('#workbench-key-drawer').classList.contains('open')).toBe(true);
    const wbIqInput = win.document.createElement('input');
    wbIqInput.className = 'iq-input';
    win.document.body.append(wbIqInput);
    wbIqInput.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true }));
    expect(host.querySelector('#workbench-key-drawer').classList.contains('open')).toBe(false);

    fab.click();
    const wbSearchInput = win.document.createElement('input');
    wbSearchInput.className = 'wb-pane-search-input';
    win.document.body.append(wbSearchInput);
    wbSearchInput.dispatchEvent(new win.FocusEvent('focusin', { bubbles: true }));
    expect(host.querySelector('#workbench-key-drawer').classList.contains('open')).toBe(false);

    // A-WB-5: Mobile "..." menu exposes 查找内容
    const searchMenuItem = [...win.document.querySelectorAll('.wb-command-menu .wb-menu-item')].find((b) => b.textContent.trim() === '查找内容');
    expect(searchMenuItem).not.toBeUndefined();
    expect(searchMenuItem.hidden).toBe(false);

    // Teardown / hashchange closes open fab-drawer with syncHistory: false (never triggers history.back)
    const backSpy = vi.spyOn(win.history, 'back');
    fab.click();
    expect(win.AnymuxBackStack.has('fab-drawer')).toBe(true);
    win.dispatchEvent(new win.HashChangeEvent('hashchange'));
    expect(host.querySelector('#workbench-key-drawer').classList.contains('open')).toBe(false);
    expect(win.AnymuxBackStack.has('fab-drawer')).toBe(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(backSpy).not.toHaveBeenCalled();

    // Switching back to plain zsh clears has-scene while preserving layout-grid
    currentAgent = null;
    sessions[0].context.command = 'zsh';
    win.dispatchEvent(new win.CustomEvent('pane-cmd-changed', {
      detail: { serverId: 'dev', paneId: '%1', cmd: 'zsh' },
    }));
    expect(fab.dataset.scene).toBe('terminal');
    expect(fab.classList.contains('has-scene')).toBe(false);
    expect(fab.querySelector('.wb-tool-icon-slot svg[data-icon="layout-grid"]')).not.toBeNull();

    // CSS contracts: baseline alignment, 6px dot track, 44px scroll-bottom + footer-slot lift, no <=420px negative margins
    const wbCss = readFileSync('plugins/workbench/client/css/workbench.css', 'utf8');
    const mobileCss = readFileSync('plugins/ui/client/css/mobile.css', 'utf8');
    expect(wbCss).toContain('align-items: flex-start;');
    expect(wbCss).toContain('.wb-key-trackpad-dots');
    expect(wbCss).toMatch(/\.wb-page-dots\s*\{[^}]*height:\s*6px;/);
    expect(wbCss).toMatch(/\.wb-mobile \.wb-scroll-bottom\s*\{\s*min-height:\s*44px;\s*\}/);
    expect(wbCss).toContain('.am-footer-slot:not([hidden])) .wb-scroll-bottom');
    expect(mobileCss).not.toContain('margin-inline:-3px');
    expect(mobileCss).not.toContain('margin-right:-4px');
    expect(mobileCss).not.toContain('.mobile-workspace-mark::after {\n    content:none;');
    expect(wbCss).not.toContain('.seam-mobile-rich-jump');
    expect(wbCss).not.toContain('.seam-mobile-preview-badge');
    expect(wbCss).toContain('.seam-mobile-preview-icon');

    // Mobile "+ 文档" action routes directory browsing straight into FilePreview.openMobileDirInDock
    const openMobileDirInDock = vi.fn(() => Promise.resolve(true));
    const openFile = vi.fn(() => Promise.resolve(true));
    win.FilePreview = { openMobileDirInDock, openFile };
    await sessions[0].options.onAction('mobile-open-preview', { kind: 'doc', paneId: '%1' });
    expect(openMobileDirInDock).toHaveBeenCalledWith('.', '%1', { source: { serverId: 'dev', paneId: '%1' } });
    expect(openFile).not.toHaveBeenCalled();

    // Quick files button in mobile workbench also routes into FilePreview.openMobileDirInDock
    openMobileDirInDock.mockClear();
    const quickFilesBtn = host.querySelector('[data-wb-quick="files"]');
    if (quickFilesBtn) {
      quickFilesBtn.click();
      expect(openMobileDirInDock).toHaveBeenCalledWith('.', '%1', { source: { serverId: 'dev', paneId: '%1' } });
    }

    // Mobile header "..." menu (.wb-workbench-menu) wires AnymuxBackStack (L3) and falls back to inline paste sheet
    const wbMenu = win.document.querySelector('.wb-workbench-menu');
    expect(wbMenu).not.toBeNull();
    wbMenu.open = true;
    wbMenu.dispatchEvent(new win.Event('toggle'));
    expect(win.AnymuxBackStack.has('wb-workbench-menu')).toBe(true);
    expect(win.AnymuxBackStack.top().level).toBe(3);
    expect(win.AnymuxBackStack.handleBack()).toBe(true);
    expect(wbMenu.open).toBe(false);
    expect(win.AnymuxBackStack.has('wb-workbench-menu')).toBe(false);

    // Clicking "粘贴" when navigator.clipboard.readText() fails opens fallback .wb-paste-sheet instead of throwing
    Object.defineProperty(win.navigator, 'clipboard', {
      value: { readText: vi.fn().mockRejectedValue(new Error('NotAllowedError')) },
      configurable: true,
    });
    wbMenu.open = true;
    wbMenu.dispatchEvent(new win.Event('toggle'));
    const pasteItem = [...wbMenu.querySelectorAll('.wb-menu-item')].find((b) => b.textContent.trim() === '粘贴');
    expect(pasteItem).not.toBeUndefined();
    pasteItem.click();
    await new Promise((r) => setTimeout(r, 15));
    expect(wbMenu.open).toBe(false);
    expect(host.querySelector('.wb-paste-sheet')).not.toBeNull();

    // Mobile close-pane requires danger confirmation before calling Api.del
    const delSpy = vi.fn().mockResolvedValue({});
    const postSpy = vi.fn().mockResolvedValue({ id: '%99' });
    win.Api.del = delSpy;
    win.Api.post = postSpy;
    win.showConfirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await sessions[0].options.onAction('close-pane', { paneId: '%1' });
    expect(win.showConfirm).toHaveBeenCalledTimes(1);
    expect(delSpy).not.toHaveBeenCalled();
    await sessions[0].options.onAction('close-pane', { paneId: '%1' });
    expect(win.showConfirm).toHaveBeenCalledTimes(2);
    expect(delSpy).toHaveBeenCalledWith(expect.stringContaining('/panes/%251'));

    // Mobile "新建 / 打开…" uses mobile title and standalone direction (never horizontal desktop split)
    sessions[0].parkedStageSupported = true;
    const splitPromise = api.split('horizontal', '%1', { interactive: true, allowStandalone: true });
    await new Promise((r) => setTimeout(r, 15));
    expect(win.document.querySelector('.wb-pane-picker-title')?.textContent).toBe('新建 / 打开');
    expect(win.AnymuxBackStack.has('wb-pane-picker')).toBe(true);
    win.document.querySelector('.wb-pane-picker-confirm').click();
    await splitPromise;
    expect(postSpy).toHaveBeenCalledWith(
      expect.stringContaining('/panes'),
      expect.objectContaining({ mode: 'standalone' }),
    );

    fab.click();
    expect(win.AnymuxBackStack.has('fab-drawer')).toBe(true);
    api.park();
    expect(host.querySelector('#workbench-key-drawer').classList.contains('open')).toBe(false);
    expect(win.AnymuxBackStack.has('fab-drawer')).toBe(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(backSpy).not.toHaveBeenCalled();

    api.unmount();
    dom.window.close();
  });

  it('switches mobile view to the newly created pane from header "..." -> "新建 / 打开…" and handles mobile PanePicker rich kinds cleanly', async () => {
    const dom = new JSDOM('<header class="mobile-header"></header><main id="host"></main>', {
      url: 'https://panel.test',
      runScripts: 'outside-only',
    });
    const win = dom.window;
    win.eval(readFileSync('plugins/ui/client/js/icon-registry.js', 'utf8'));
    win.eval(readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8'));

    const remote = { instanceId: '42:123', sessionId: '$1', windowId: '@3', paneId: '%15' };
    const postSpy = vi.fn(async (_url, body) => ({
      id: body?.mode === 'standalone' ? '%99' : '%100',
      parked: body?.mode === 'standalone',
      physicalWindowId: body?.mode === 'standalone' ? '@44' : '@3',
    }));
    win.Api = {
      nodeUrl: (server, path) => '/n/' + server + path,
      workspaceUrl: (server, path) => '/n/' + server + '/api/workspace' + path,
      get: vi.fn(async (url) => {
        if (url.includes('/api/files/info')) return { success: true, data: { absPath: '/srv/repo', isDirectory: true } };
        if (url.includes('/api/files/index')) return { root: '/srv/repo', files: ['README.md'] };
        if (url.includes('/api/git/status')) return { root: '/srv/repo' };
        return { available: true, protocol: 1 };
      }),
      post: postSpy,
      del: vi.fn(),
    };
    win.Router = { go: vi.fn() };
    win.MobileUI = { isMobile: () => true };

    const openMobileDirInDock = vi.fn(async () => 'activated');
    const openDocked = vi.fn(async () => 'activated');
    const blockOpen = vi.fn(() => ({ id: 'blk-1' }));
    win.FilePreview = { openMobileDirInDock, openDocked };
    win.BlockHost = { open: blockOpen };

    const events = [];
    const sessions = [];
    class MockSession {
      constructor(globalObj, options) {
        this.options = options;
        this.target = options.target;
        this.status = 'live';
        this.activePaneId = '%15';
        this.parkedStageSupported = true;
        this.context = { ...options.target, paneId: '%15', command: 'agy', cwd: '/srv/repo' };
        this.term = { options: { fontSize: 14 }, textarea: globalObj.document.createElement('textarea'), getSelection: () => '' };
        options.container.append(this.term.textarea);
        this.ready = Promise.resolve();
        this.focusSpy = vi.fn();
        sessions.push(this);
      }
      requestContext() { return Promise.resolve(this.context); }
      getPaneMeta() { return { command: 'agy', cwd: '/srv/repo' }; }
      measureStageTargetGrid() { return { cols: 57, rows: 39 }; }
      recordStageNewPaneIntent(intent) { events.push(['record', intent]); }
      confirmStageNewPane(paneId, intent) { events.push(['confirm', paneId, intent]); }
      setStickyModifier() {}
      applyMobileKeyboardLift() {}
      fit() {}
      setVisible() {}
      focus() { this.focusSpy(); }
      paste() { return true; }
      send() { return true; }
      dispose() { this.disposed = true; }
    }

    const host = win.document.getElementById('host');
    const api = createWorkbench(win, { storageScope: 'test-mobile-new-pane', Session: MockSession });
    const view = await api.create({ serverId: 'local', ...remote });
    await api.render('local', view.id, { container: host });
    sessions[0].options.onContext(sessions[0].context);

    // 1. Entry B: "..." menu -> "新建 / 打开…" -> PanePicker -> "创建终端" records intent before POST and confirms created id
    const wbMenu = win.document.querySelector('.wb-workbench-menu');
    const newItem = [...wbMenu.querySelectorAll('.wb-menu-item')].find((b) => b.dataset.wbRole === 'new-or-split');
    expect(newItem.textContent.trim()).toBe('新建 / 打开…');
    newItem.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(win.document.querySelector('.wb-pane-picker-title')?.textContent).toBe('新建 / 打开');
    win.document.querySelector('.wb-pane-picker-confirm').click();
    await vi.waitFor(() => {
      expect(events).toContainEqual(['confirm', '%99', { mode: 'standalone' }]);
    });
    expect(events[0]).toEqual(['record', { mode: 'standalone' }]);
    expect(postSpy).toHaveBeenCalledWith(
      expect.stringContaining('/windows/%403/panes'),
      expect.objectContaining({ paneId: '%15', direction: 'horizontal', mode: 'standalone', keepStage: true, cols: 57, rows: 39 }),
    );

    // 2. Cancelling PanePicker on mobile never steals focus / pops soft keyboard
    const cancelPromise = api.split('horizontal', '%15', { interactive: true, allowStandalone: true });
    await new Promise((r) => setTimeout(r, 10));
    win.document.querySelector('.wb-pane-picker-cancel').click();
    await expect(cancelPromise).resolves.toBeNull();
    expect(sessions[0].focusSpy).not.toHaveBeenCalled();

    // 3. Legacy non-parked fallback split on mobile STILL records & confirms the created pane so preserveLocalPane yields
    events.length = 0;
    sessions[0].parkedStageSupported = false;
    await api.split('horizontal', '%15', { skipPicker: true });
    expect(events).toEqual([
      ['record', { mode: 'split' }],
      ['confirm', '%100', { mode: 'split' }],
    ]);
    sessions[0].parkedStageSupported = true;

    // 4. Mobile PanePicker -> "doc" with directory defaultCwd routes to openMobileDirInDock (not openDocked)
    const suspendSpy = vi.spyOn(win.AnymuxBackStack, 'suspendRecycle');
    const resumeSpy = vi.spyOn(win.AnymuxBackStack, 'resumeRecycle');
    const docPromise = api.split('horizontal', '%15', { interactive: true, allowStandalone: true });
    await new Promise((r) => setTimeout(r, 10));
    win.document.querySelector('[data-picker-kind="doc"]').click();
    expect(win.document.querySelector('.wb-pane-picker-param').value).toBe('/srv/repo');
    win.document.querySelector('.wb-pane-picker-confirm').click();
    await docPromise;
    expect(openMobileDirInDock).toHaveBeenCalledWith('/srv/repo', '%15', { source: { serverId: 'local', paneId: '%15' } });
    expect(openDocked).not.toHaveBeenCalled();
    expect(suspendSpy).toHaveBeenCalled();
    expect(resumeSpy).toHaveBeenCalled();

    // 5. Mobile PanePicker -> "diff" respects explicit path input
    const diffPromise = api.split('horizontal', '%15', { interactive: true, allowStandalone: true });
    await new Promise((r) => setTimeout(r, 10));
    win.document.querySelector('[data-picker-kind="diff"]').click();
    win.document.querySelector('.wb-pane-picker-param').value = '/srv/custom-repo';
    win.document.querySelector('.wb-pane-picker-confirm').click();
    await diffPromise;
    expect(blockOpen).toHaveBeenCalledWith('git', { path: '/srv/custom-repo', paneId: '%15' }, { mode: 'dock' });

    // 6. Mobile PanePicker -> "browser" with empty URL opens browser start page directly without re-opening PanePicker
    blockOpen.mockClear();
    const browserPromise = api.split('horizontal', '%15', { interactive: true, allowStandalone: true });
    await new Promise((r) => setTimeout(r, 10));
    win.document.querySelector('[data-picker-kind="browser"]').click();
    win.document.querySelector('.wb-pane-picker-param').value = '';
    win.document.querySelector('.wb-pane-picker-confirm').click();
    await browserPromise;
    expect(win.document.querySelector('.wb-pane-picker-overlay')).toBeNull();
    expect(blockOpen).toHaveBeenCalledWith('browser', { paneId: '%15' }, { mode: 'dock' });

    api.unmount();
    dom.window.close();
  });

  it('A-WB-3 & A-WB-9: clears selection overlay on tap without leaking link/keyboard/SGR click, and scales ?1016h SGR pixels by totalScale', async () => {
    const dom = new JSDOM('<div id="host"></div>', { url: 'https://panel.test' });
    const win = dom.window;
    const sockets = [];
    const terminals = [];
    class Terminal {
      constructor(opts) {
        this.options = opts;
        this.cols = 80;
        this.rows = 24;
        this.focus = vi.fn(() => this.textarea.focus());
        this.parser = { registerOscHandler: () => ({ dispose() {} }) };
        this._core = {
          coreService: { isCursorHidden: false, triggerDataEvent: vi.fn() },
          _renderService: { dimensions: { css: { cell: { width: 8, height: 18 } } } },
        };
        const lines = Array.from({ length: 24 }, (_, r) => (r === 23 ? '> https://example.com/docs' : `line ${r}`));
        this.buffer = {
          active: {
            type: 'normal',
            baseY: 0,
            viewportY: 0,
            cursorY: 23,
            getLine: (r) => (lines[r] != null ? {
              translateToString: () => lines[r],
              getCell: (c) => ({ getChars: () => lines[r][c] || ' ', isBgDefault: () => true, getBgColorMode: () => 0, getBgColor: () => 0, isInverse: () => false }),
            } : null),
          },
        };
        this.modes = { mouseTrackingMode: 'any' };
        terminals.push(this);
      }
      open(host) {
        this.element = win.document.createElement('div');
        this.element.className = 'xterm';
        const screen = win.document.createElement('div');
        screen.className = 'xterm-screen';
        this.element.append(screen);
        this.textarea = win.document.createElement('textarea');
        this.textarea.className = 'xterm-helper-textarea';
        this.element.append(this.textarea);
        host.append(this.element);
      }
      loadAddon() {}
      attachCustomWheelEventHandler() {}
      onData() { return { dispose() {} }; }
      onBinary() { return { dispose() {} }; }
      onTitleChange() { return { dispose() {} }; }
      onWriteParsed() { return { dispose() {} }; }
      onScroll() { return { dispose() {} }; }
      scrollLines() {}
      clearSelection() {}
      getSelection() { return ''; }
      select() {}
      write(data, done) { done?.(); }
      reset() {}
      resize(c, r) { this.cols = c; this.rows = r; }
      dispose() {}
    }
    class Socket {
      constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
      send(raw) { this.sent.push(JSON.parse(raw)); }
      close() { this.readyState = 3; }
    }
    win.Terminal = Terminal;
    win.WebSocket = Socket;
    win.FitAddon = { FitAddon: class { fit() {} } };
    win.ResizeObserver = class { observe() {} disconnect() {} };
    win.TerminalFonts = { coreReady: () => Promise.resolve(true), ensure: () => Promise.resolve(false) };
    win.Theme = { getTerminalTheme: () => ({ background: '#000' }), supportsTransparency: () => true };
    win.Auth = { wsTokenParam: () => 'token=secret' };
    win.Api = { nodeUrl: (server, path) => '/n/' + server + path };
    win.MobileUI = { isMobile: () => true };
    const activateHit = vi.fn();
    win.FilePreview = {
      hitTest: () => ({ kind: 'web', href: 'https://example.com/docs' }),
      activateHit,
    };

    const host = win.document.getElementById('host');
    const session = new SeamWindowSession(win, {
      container: host,
      target: { serverId: 'dev', instanceId: '42:123', sessionId: '$1', windowId: '@1', clientId: 'c-tap' },
    });
    try {
      await session.ready;
      const socket = sockets[0];
      socket.readyState = 1;
      socket.onopen?.();
      socket.onmessage({ data: JSON.stringify({
        type: 'ready', protocol: 1, instanceId: '42:123', sessionId: '$1', windowId: '@1',
        windowCols: 80, windowRows: 24, zoomed: false, sizeLease: 'owner', inputAllowed: true,
      }) });
      socket.onmessage({ data: JSON.stringify({
        type: 'layout', windowId: '@1', windowCols: 80, windowRows: 24, zoomed: false, activePaneId: '%1',
        layoutString: 'mock', tree: { type: 'pane', paneId: '%1', width: 80, height: 24 },
        panes: [{ id: '%1', index: 0, active: true, width: 80, height: 24, command: 'claude' }],
      }) });
      expect({ status: session.status, message: session.message, onmsg: typeof socket.onmessage }).toEqual({ status: 'connecting', message: '正在连接', onmsg: 'function' });
      const snapPayload = new TextEncoder().encode('\x1b[?1000;1006;1016h> https://example.com/docs');
      const snapBuf = new ArrayBuffer(21 + snapPayload.byteLength);
      const dv = new DataView(snapBuf);
      dv.setUint8(0, 0x02);
      dv.setUint32(1, 1, false);
      dv.setUint32(5, 1, false);
      dv.setUint16(9, 80, false);
      dv.setUint16(11, 24, false);
      new Uint8Array(snapBuf, 21).set(snapPayload);
      socket.onmessage({ data: snapBuf });
      expect(session.status).toBe('live');

      const modeOutPayload = new TextEncoder().encode('\x1b[?1000;1006;1016h');
      const modeOutBuf = new ArrayBuffer(9 + modeOutPayload.byteLength);
      const mdv = new DataView(modeOutBuf);
      mdv.setUint8(0, 0x01);
      mdv.setUint32(1, 1, false);
      mdv.setUint32(5, 2, false);
      new Uint8Array(modeOutBuf, 9).set(modeOutPayload);
      socket.onmessage({ data: modeOutBuf });

      const entry = session.panes.get('%1');
      const screen = entry.term.element.querySelector('.xterm-screen');
      entry.fitScale = 1;
      entry.userScale = 2;
      // Scaled 2x rect: 1280x864 for 80x24 cells
      screen.getBoundingClientRect = () => ({ left: 10, top: 20, width: 1280, height: 864 });

      const touchEv = (type, touches) => {
        const ev = new win.Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'touches', { value: touches });
        return ev;
      };

      // A-WB-3: Show selection overlay, tap on input-zone link cell -> dismisses selection ONLY
      entry.selectionOverlay.show({ row: 1, col: 0 }, { row: 1, col: 4 });
      expect(entry.selectionOverlay.isActive()).toBe(true);
      socket.sent.length = 0;
      entry.term.focus.mockClear();
      entry.body.dispatchEvent(touchEv('touchstart', [{ clientX: 90, clientY: 850 }]));
      entry.body.dispatchEvent(touchEv('touchend', []));

      expect(entry.selectionOverlay.isActive()).toBe(false);
      expect(activateHit).not.toHaveBeenCalled();
      expect(entry.term.focus).not.toHaveBeenCalled();
      expect(socket.sent.filter((m) => m.type === 'input')).toHaveLength(0);

      // A-WB-9: Next tap with userScale=2 sends unscaled SGR-Pixels (?1016h) coordinates
      // (clientX=90, left=10 -> delta=80 / 2 = 40; clientY=120, top=20 -> delta=100 / 2 = 50)
      activateHit.mockClear();
      win.FilePreview.hitTest = () => null;
      entry.body.dispatchEvent(touchEv('touchstart', [{ clientX: 90, clientY: 120 }]));
      entry.body.dispatchEvent(touchEv('touchend', []));
      const tapMsgs = socket.sent.filter((m) => m.type === 'input');
      expect(tapMsgs.at(-1)?.data).toBe('\x1b[<0;40;50M\x1b[<0;40;50m');

      // A-WB-9: Touch scroll with fitScale=0.5, userScale=1 (totalScale=0.5) scales pixel coordinates up by 2x
      socket.sent.length = 0;
      entry.fitScale = 0.5;
      entry.userScale = 1;
      screen.getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 216 });
      entry.body.dispatchEvent(touchEv('touchstart', [{ clientX: 40, clientY: 100 }]));
      entry.body.dispatchEvent(touchEv('touchmove', [{ clientX: 40, clientY: 60 }]));
      entry.body.dispatchEvent(touchEv('touchend', []));
      const scrollMsgs = socket.sent.filter((m) => m.type === 'input');
      expect(scrollMsgs.some((m) => m.data.includes(';80;120M'))).toBe(true);
    } finally {
      session.dispose();
      dom.window.close();
    }
  });

  it('A-WB-5, A-WB-6 & A-WB-7: enforces mobile >=44px targets, 16px search/picker inputs, and coarse-landscape PanePicker CSS', () => {
    const wbCss = readFileSync('plugins/workbench/client/css/workbench.css', 'utf8');
    // A-WB-5 mobile search sizing & placement
    expect(wbCss).toMatch(/\.wb-pane-search-input,\s*\.wb-history-search\s*\{[^}]*font-size:\s*16px;\s*min-height:\s*44px;/);
    expect(wbCss).toMatch(/\.wb-pane-search-btn\s*\{[^}]*min-width:\s*44px;\s*min-height:\s*44px;/);
    // A-WB-6 coarse landscape PanePicker media query & sizing
    expect(wbCss).toMatch(/@media \(max-width:\s*767px\),\s*\(pointer:\s*coarse\)\s*and\s*\(max-height:\s*560px\)\s*and\s*\(max-width:\s*1023px\)\s*\{\s*\.wb-pane-picker-overlay\.is-mobile-sheet/);
    expect(wbCss).toMatch(/\.wb-pane-picker-overlay\.is-mobile-sheet \.wb-pane-picker-param,\s*\.wb-pane-picker-overlay\.is-mobile-sheet \.wb-pane-picker-label\s*\{[^}]*min-height:\s*44px;\s*font-size:\s*16px;/);
    // A-WB-7 & B-WB-2 takeover / lease buttons >= 44px on mobile, relocated out of bottom prompt area
    expect(wbCss).toMatch(/\.seam-takeover-min\s*\{\s*width:\s*44px;\s*height:\s*44px;\s*min-width:\s*44px;\s*min-height:\s*44px;/);
    expect(wbCss).toMatch(/\.seam-lease-btn\s*\{\s*min-height:\s*44px;/);
    expect(wbCss).toMatch(/\.seam-lease-btn\.is-compact\s*\{\s*min-height:\s*44px;/);
    expect(wbCss).toMatch(/\.seam-mobile-header-lease\s+\.seam-lease-btn\.is-compact\s*\{[^}]*min-height:\s*44px;/);
    expect(wbCss).toContain('.wb-page-dot.is-smart.has-working-dot');
    const mobileMediaSlice = wbCss.slice(wbCss.indexOf('@media (max-width: 767px)'));
    expect(mobileMediaSlice).not.toContain('bottom: 64px;');
    expect(mobileMediaSlice).not.toContain('bottom: 48px;');
    expect(mobileMediaSlice).toContain('top: 8px;');
  });

  it('B-WB-3 Option 2: peer closing active mobile pane in Workbench switches to neighbor, closes keypad drawer, dismisses keyboard, and toasts', async () => {
    const dom = new JSDOM('<header class="mobile-header"></header><main id="host"></main><nav class="mobile-dock"></nav>', {
      url: 'https://panel.test',
      runScripts: 'outside-only',
    });
    const win = dom.window;
    win.eval(readFileSync('plugins/ui/client/js/icon-registry.js', 'utf8'));
    win.eval(readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8'));

    const remote = { instanceId: '42:123', sessionId: '$1', windowId: '@1', paneId: '%2' };
    win.Api = {
      nodeUrl: (server, path) => '/n/' + server + path,
      workspaceUrl: (server, path) => '/n/' + server + '/api/workspace' + path,
      get: vi.fn(async () => ({ available: true, protocol: 1 })),
      post: vi.fn(async () => ({})),
      del: vi.fn(),
    };
    win.Router = { go: vi.fn() };
    win.MobileUI = { isMobile: () => true };
    const toasts = [];
    win.AppShell = { toast: (msg) => toasts.push(msg) };
    win.FabDrawer = {
      mount: () => ({
        setScene: vi.fn(),
        setPaneKey: vi.fn(),
        setActiveAgentKind: vi.fn(),
        syncStickyModifiers: vi.fn(),
        setSmartKeys: vi.fn(),
        destroy: vi.fn(),
      }),
    };

    const sockets = [];
    class Terminal {
      constructor(opts) {
        this.options = opts;
        this.cols = 48;
        this.rows = 24;
        this.parser = { registerOscHandler: () => ({ dispose() {} }) };
        this._core = {
          coreService: { isCursorHidden: false, triggerDataEvent: vi.fn() },
          _renderService: { dimensions: { css: { cell: { width: 8, height: 18 } } } },
        };
        this.buffer = { active: { type: 'normal', baseY: 0, viewportY: 0, cursorY: 0, getLine: () => null } };
        this.modes = {};
      }
      open(host) {
        this.element = win.document.createElement('div');
        this.element.className = 'xterm';
        const screen = win.document.createElement('div');
        screen.className = 'xterm-screen';
        this.element.append(screen);
        this.textarea = win.document.createElement('textarea');
        this.textarea.className = 'xterm-helper-textarea';
        this.element.append(this.textarea);
        host.append(this.element);
      }
      focus() { this.textarea?.focus(); }
      loadAddon() {}
      attachCustomWheelEventHandler() {}
      onData() { return { dispose() {} }; }
      onBinary() { return { dispose() {} }; }
      onTitleChange() { return { dispose() {} }; }
      onWriteParsed() { return { dispose() {} }; }
      onScroll() { return { dispose() {} }; }
      scrollLines() {}
      clearSelection() {}
      getSelection() { return ''; }
      select() {}
      write(_d, done) { done?.(); }
      reset() {}
      resize(c, r) { this.cols = c; this.rows = r; }
      dispose() {}
    }
    class Socket {
      constructor(url) { this.url = url; this.readyState = 1; this.sent = []; sockets.push(this); }
      send(raw) { this.sent.push(JSON.parse(raw)); }
      close() { this.readyState = 3; }
    }
    win.Terminal = Terminal;
    win.WebSocket = Socket;
    win.FitAddon = { FitAddon: class { fit() {} } };
    win.ResizeObserver = class { observe() {} disconnect() {} };
    win.TerminalFonts = { coreReady: () => Promise.resolve(true), ensure: () => Promise.resolve(false) };
    win.Theme = { getTerminalTheme: () => ({ background: '#000' }), supportsTransparency: () => true };
    win.Auth = { wsTokenParam: () => 'token=secret' };

    const host = win.document.getElementById('host');
    const api = createWorkbench(win, { storageScope: 'test-b-wb-3', Session: SeamWindowSession });
    const view = await api.create({ serverId: 'dev', ...remote });
    await api.render('dev', view.id, { container: host });

    const socket = sockets[0];
    socket.onopen?.();
    socket.onmessage({ data: JSON.stringify({
      type: 'ready', protocol: 1, instanceId: '42:123', sessionId: '$1', windowId: '@1',
      windowCols: 48, windowRows: 24, zoomed: false, sizeLease: 'owner', inputAllowed: true,
    }) });
    socket.onmessage({ data: JSON.stringify({
      type: 'layout', windowId: '@1', windowCols: 48, windowRows: 24, zoomed: false, activePaneId: '%2',
      layoutString: 'mock',
      tree: { type: 'split', dir: 'row', width: 48, height: 24, children: [{ type: 'pane', paneId: '%1', width: 24, height: 24 }, { type: 'pane', paneId: '%2', width: 24, height: 24 }] },
      panes: [
        { id: '%1', index: 0, active: false, width: 24, height: 24, command: 'zsh', label: 'DevShell' },
        { id: '%2', index: 1, active: true, width: 23, height: 24, command: 'claude' },
      ],
    }) });

    const session = api.focusedSession();
    session.selectPane('%2');
    const ta2 = session.panes.get('%2').term.textarea;
    ta2.removeAttribute('inputmode');
    ta2.focus();
    expect(win.document.activeElement).toBe(ta2);

    // Open keypad drawer
    host.querySelector('.fab-tool').click();
    expect(host.querySelector('#workbench-key-drawer').classList.contains('open')).toBe(true);
    expect(win.AnymuxBackStack.has('fab-drawer')).toBe(true);

    // Peer closes active pane %2 -> switches to %1, dismisses keyboard, closes drawer, and shows toast
    socket.onmessage({ data: JSON.stringify({ type: 'pane-exit', paneId: '%2', reason: 'pane_closed' }) });
    expect(session.activePaneId).toBe('%1');
    expect(ta2.getAttribute('inputmode')).toBe('none');
    expect(win.document.activeElement).not.toBe(ta2);
    expect(host.querySelector('#workbench-key-drawer').classList.contains('open')).toBe(false);
    expect(win.AnymuxBackStack.has('fab-drawer')).toBe(false);
    expect(toasts.at(-1)).toBe('当前窗格已关闭，已切换到 DevShell');

    api.unmount();
    dom.window.close();
  });

  it('W3-CODEX-V10 & W3-VIS-9: avoids .wb-pane-search orphan wrapping at 375/390px and offsets .seam-pane-takeover cleanly while search is open', () => {
    const dom = new JSDOM('<div class="seam-viewport"><div class="seam-pane"><div class="seam-pane-takeover is-overlay"></div></div></div>');
    const win = dom.window;
    const viewport = win.document.querySelector('.seam-viewport');
    const paneEl = win.document.querySelector('.seam-pane');
    const ctrl = createPaneSearchController({
      entry: {
        el: paneEl,
        term: { getSelection: () => '', focus: vi.fn(), loadAddon: vi.fn() },
      },
      globalObj: win,
    });

    ctrl.open();
    const bar = paneEl.querySelector('.wb-pane-search');
    Object.defineProperty(bar, 'offsetHeight', { value: 108, configurable: true });
    ctrl.open();
    expect(paneEl.classList.contains('is-search-open')).toBe(true);
    expect(viewport.classList.contains('is-pane-search-open')).toBe(true);
    expect(paneEl.style.getPropertyValue('--wb-search-offset')).toBe('108px');
    expect(viewport.style.getPropertyValue('--wb-search-offset')).toBe('108px');
    expect(bar.querySelector('.wb-pane-search-btn.is-case')).not.toBeNull();
    expect(bar.querySelector('.wb-pane-search-btn.is-regex')).not.toBeNull();
    expect(bar.querySelector('.wb-pane-search-btn.is-prev')).not.toBeNull();
    expect(bar.querySelector('.wb-pane-search-btn.is-next')).not.toBeNull();
    expect(bar.querySelector('.wb-pane-search-btn.is-close')).not.toBeNull();

    // Detaching paneEl (e.g. mobile pane switch) clears viewport state without losing paneEl's offset,
    // re-attaching restores viewport state, and disposing while detached cleans lastViewport.
    const paneB = win.document.createElement('div');
    paneB.className = 'seam-pane is-active';
    viewport.replaceChildren(paneB);
    expect(syncViewportSearchState(viewport)).toBe(false);
    expect(viewport.classList.contains('is-pane-search-open')).toBe(false);
    expect(viewport.style.getPropertyValue('--wb-search-offset')).toBe('');

    viewport.replaceChildren(paneEl);
    expect(syncViewportSearchState(viewport)).toBe(true);
    expect(viewport.classList.contains('is-pane-search-open')).toBe(true);
    expect(viewport.style.getPropertyValue('--wb-search-offset')).toBe('108px');

    viewport.replaceChildren(paneB);
    expect(viewport.classList.contains('is-pane-search-open')).toBe(true);
    expect(viewport.style.getPropertyValue('--wb-search-offset')).toBe('108px');
    ctrl.dispose();
    expect(viewport.classList.contains('is-pane-search-open')).toBe(false);
    expect(viewport.style.getPropertyValue('--wb-search-offset')).toBe('');
    expect(paneEl.classList.contains('is-search-open')).toBe(false);
    expect(paneEl.style.getPropertyValue('--wb-search-offset')).toBe('');

    const wbCss = readFileSync('plugins/workbench/client/css/workbench.css', 'utf8');
    expect(wbCss).toContain('.seam-pane:is(.is-search-open, :has(> .wb-pane-search:not([hidden]))) > :is(.seam-pane-takeover.is-overlay, .seam-pane-takeover.is-chip)');
    expect(wbCss).toContain('top: calc(14px + var(--wb-search-offset, 112px));');
    expect(wbCss).toContain('flex: 1 1 90px;');
    expect(wbCss).toContain('min-width: 80px;');
    expect(wbCss).toMatch(/@media \(max-width: 480px\)\s*\{\s*\.wb-pane-search\s*\{[\s\S]*display:\s*grid;[\s\S]*grid-row:\s*2;/);
    dom.window.close();
  });

  it('W3-CODEX-V13 & W3-VIS-12: keeps Workbench paste actions scrollable above keyboard and handles anymux:mobile-viewport-changed breakpoint transition', async () => {
    const wbCss = readFileSync('plugins/workbench/client/css/workbench.css', 'utf8');
    expect(wbCss).toMatch(/\.wb-paste-sheet\s*\{[^}]*top:\s*var\(--mobile-viewport-top,\s*0px\);[^}]*height:\s*var\(--mobile-viewport-height,\s*100dvh\);/);
    expect(wbCss).toMatch(/\.wb-paste-sheet-card\s*\{[^}]*max-height:\s*100%;[^}]*overflow:\s*hidden;/);
    expect(wbCss).toMatch(/\.wb-paste-sheet-body\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/);
    expect(wbCss).toMatch(/\.wb-pane-picker-overlay\.is-mobile-sheet \.wb-pane-picker-box\s*\{[^}]*env\(safe-area-inset-right,\s*0px\)[^}]*env\(safe-area-inset-left,\s*0px\)/);
    expect(wbCss).toContain('html:is([data-wallpaper-active], [data-native-transparency])[data-color-scheme="light"] .wb-mobile .wb-mobile-tools');

    const dom = new JSDOM('<header class="mobile-header"></header><div id="ms-top-actions"></div><main id="host"></main>', {
      url: 'https://panel.test',
    });
    const win = dom.window;
    const pasteHost = win.document.createElement('div');
    win.document.body.append(pasteHost);
    const sheet = openFallbackPasteSheet({ container: pasteHost, doc: win.document });
    expect(sheet.el.querySelector('.wb-paste-sheet-body .wb-paste-input')).not.toBeNull();
    sheet.close();

    // Breakpoint transition via anymux:mobile-viewport-changed updates .wb-mobile and calls syncViewportBreakpoint + fit
    let isMob = false;
    win.MobileUI = { isMobile: () => isMob, syncViewport: vi.fn() };
    win.Api = {
      nodeUrl: (server, path) => '/n/' + server + path,
      workspaceUrl: (server, path) => '/n/' + server + '/api/workspace' + path,
      get: vi.fn(async () => ({ available: true, protocol: 1 })),
      post: vi.fn(async () => ({})),
      del: vi.fn(),
    };
    win.Router = { go: vi.fn() };

    const sessions = [];
    class MockSession {
      constructor(globalObj, options) {
        this.options = options;
        this.target = options.target;
        this.status = 'live';
        this.activePaneId = '%1';
        this.context = { ...options.target, paneId: '%1', command: 'zsh' };
        this.term = { options: { fontSize: 14 }, textarea: globalObj.document.createElement('textarea'), getSelection: () => '' };
        options.container.append(this.term.textarea);
        this.ready = Promise.resolve();
        this.syncViewportBreakpoint = vi.fn(() => true);
        this.applyMobileKeyboardLift = vi.fn();
        this.fit = vi.fn();
        sessions.push(this);
      }
      requestContext() { return Promise.resolve(this.context); }
      getPaneMeta() { return { command: 'zsh', cwd: '/srv/repo' }; }
      getActivePaneModes() { return {}; }
      setStickyModifier() {}
      setVisible() {}
      focus() {}
      paste() { return true; }
      send() { return true; }
      dispose() {}
    }

    const host = win.document.getElementById('host');
    const api = createWorkbench(win, { storageScope: 'test-w3-vis-12', Session: MockSession });
    const view = await api.create({ serverId: 'dev', instanceId: '42:123', sessionId: '$1', windowId: '@1', paneId: '%1' });
    await api.render('dev', view.id, { container: host });
    const sess = sessions[0];
    expect(host.querySelector('.wb-stage').classList.contains('wb-mobile')).toBe(false);

    isMob = true;
    win.dispatchEvent(new win.CustomEvent('anymux:mobile-viewport-changed', {
      detail: { mobile: true, keyboardOpen: false, viewportHeight: 844, viewportTop: 0, expandedHeight: 844 },
    }));
    expect(host.querySelector('.wb-stage').classList.contains('wb-mobile')).toBe(true);
    expect(sess.syncViewportBreakpoint).toHaveBeenCalled();
    expect(sess.fit).toHaveBeenCalledWith({ resizeSettleMs: 200 });

    api.unmount();
    dom.window.close();
  });
});
