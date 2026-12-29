// Snap-paged Workbench primary mobile strip, Termux-style flick-up alternates,
// trackpad cursor scrubbing, and inline fallback paste sheet.

import { encodeTerminalKeyForModes } from './sticky-and-smart-keys.js';

export const FLICK_UP_THRESHOLD_PX = 18;
export const HOLD_REPEAT_DELAY_MS = 300;
export const HOLD_REPEAT_INTERVAL_MS = 70;
export const MOVE_CANCEL_THRESHOLD_PX = 10;
export const TRACKPAD_COL_PX = 14;
export const TRACKPAD_ROW_PX = 16;
export const TRACKPAD_HOLD_ENGAGE_MS = 160;
export const TRACKPAD_HAPTIC_MS = 4;

const CONTEXTUAL_FIFTH_KEYS = {
  terminal: { label: '|', ariaLabel: '管道符 |（上滑 &&）', seq: '|', popup: { label: '&&', seq: '&&', raw: true } },
  repl: { label: '|', ariaLabel: '管道符 |（上滑 &&）', seq: '|', popup: { label: '&&', seq: '&&', raw: true } },
  vim: { label: ':', ariaLabel: '冒号 :（上滑 /）', seq: ':', popup: { label: '/', seq: '/' } },
  tmux: { label: 'C-b', ariaLabel: 'tmux 前缀 C-b（上滑 copy-mode [）', seq: '\x02', raw: true, popup: { label: '[', seq: '\x02[', raw: true } },
  monitor: { label: 'q', ariaLabel: '退出 q（上滑 /）', seq: 'q', popup: { label: '/', seq: '/' } },
  lazygit: { label: 'q', ariaLabel: '退出 q（上滑 /）', seq: 'q', popup: { label: '/', seq: '/' } },
};

const AI_AGENT_SCENES = new Set([
  'claude', 'codex', 'gemini', 'opencode', 'aider', 'antigravity', 'agent',
]);

export function resolveContextualFifthKey(sceneId) {
  const id = String(sceneId || 'terminal').toLowerCase();
  if (Object.hasOwn(CONTEXTUAL_FIFTH_KEYS, id)) return CONTEXTUAL_FIFTH_KEYS[id];
  if (AI_AGENT_SCENES.has(id)) {
    return { label: '/', ariaLabel: 'Slash 命令 /（上滑 @）', seq: '/', popup: { label: '@', seq: '@' } };
  }
  return CONTEXTUAL_FIFTH_KEYS.terminal;
}

function createFlickPill(el, label, { doc = el.ownerDocument, previewHost = doc?.body } = {}) {
  if (!doc || !previewHost || !label) return null;
  const pill = doc.createElement('div');
  pill.className = 'wb-flick-preview';
  pill.textContent = label;
  const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
  if (rect && (rect.width > 0 || rect.height > 0)) {
    pill.style.left = `${(rect.left + rect.width / 2).toFixed(1)}px`;
    pill.style.top = `${Math.max(8, rect.top - 32).toFixed(1)}px`;
  }
  previewHost.append(pill);
  return pill;
}

/**
 * Bind tap, optional hold-repeat (300ms / 70ms w/ >10px move cancel), and
 * Termux-style flick-up (dy <= -18px) preview + release action on a button.
 */
export function bindFlickGesture(el, {
  repeatable = false,
  popupLabel = '',
  onTap = () => {},
  onFlick = null,
  globalObj = globalThis,
  previewHost = null,
} = {}) {
  const doc = el?.ownerDocument || globalObj.document;
  const host = previewHost || doc?.body;
  const handledEvents = new WeakSet();
  let holdTimer = null;
  let repeatTimer = null;
  let resetClickTimer = null;
  let pointerHandled = false;
  let suppressNextClick = false;
  let tracking = false;
  let activePointerId = null;
  let startX = 0;
  let startY = 0;
  let flickActive = false;
  let movedOut = false;
  let repeated = false;
  let pillEl = null;

  const hidePill = () => {
    if (pillEl) {
      pillEl.remove();
      pillEl = null;
    }
    el.classList?.remove('is-flick-armed');
  };

  const stopRepeat = () => {
    if (holdTimer != null) {
      globalObj.clearTimeout?.(holdTimer);
      holdTimer = null;
    }
    if (repeatTimer != null) {
      globalObj.clearInterval?.(repeatTimer);
      repeatTimer = null;
    }
  };

  const scheduleResetFlags = () => {
    if (resetClickTimer != null) globalObj.clearTimeout?.(resetClickTimer);
    resetClickTimer = globalObj.setTimeout?.(() => {
      resetClickTimer = null;
      pointerHandled = false;
      suppressNextClick = false;
    }, 350) ?? null;
  };

  const unbindDocTracking = () => {
    if (!doc) return;
    doc.removeEventListener('pointermove', onPointerMove);
    doc.removeEventListener('pointerup', onPointerUp);
    doc.removeEventListener('pointercancel', onPointerCancel);
  };

  const onMouseDown = (event) => {
    event.preventDefault();
  };

  const onPointerDown = (event) => {
    event.preventDefault();
    stopRepeat();
    hidePill();
    if (resetClickTimer != null) {
      globalObj.clearTimeout?.(resetClickTimer);
      resetClickTimer = null;
    }
    pointerHandled = false;
    tracking = true;
    activePointerId = event.pointerId ?? null;
    if (activePointerId != null) {
      try { el.setPointerCapture?.(activePointerId); } catch { /* optional */ }
    }
    if (doc) {
      doc.addEventListener('pointermove', onPointerMove);
      doc.addEventListener('pointerup', onPointerUp);
      doc.addEventListener('pointercancel', onPointerCancel);
    }
    startX = Number(event.clientX) || 0;
    startY = Number(event.clientY) || 0;
    flickActive = false;
    movedOut = false;
    repeated = false;
    suppressNextClick = false;

    if (repeatable) {
      holdTimer = globalObj.setTimeout?.(() => {
        holdTimer = null;
        if (flickActive || movedOut) return;
        repeated = true;
        onTap();
        repeatTimer = globalObj.setInterval?.(() => {
          onTap();
        }, HOLD_REPEAT_INTERVAL_MS) ?? null;
      }, HOLD_REPEAT_DELAY_MS) ?? null;
    }
  };

  function onPointerMove(event) {
    if (!tracking || handledEvents.has(event)) return;
    if (activePointerId !== null && event.pointerId != null && event.pointerId !== activePointerId) return;
    handledEvents.add(event);
    const x = Number(event.clientX);
    const y = Number(event.clientY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const dx = x - startX;
    const dy = y - startY;

    if (onFlick && dy <= -FLICK_UP_THRESHOLD_PX && Math.abs(dx) <= Math.max(24, Math.abs(dy))) {
      stopRepeat();
      if (!flickActive) {
        flickActive = true;
        el.classList?.add('is-flick-armed');
        pillEl = createFlickPill(el, popupLabel, { doc, previewHost: host });
      }
      return;
    }

    if (flickActive && dy > -12) {
      flickActive = false;
      hidePill();
    }

    if (!flickActive && Math.hypot(dx, dy) > MOVE_CANCEL_THRESHOLD_PX) {
      stopRepeat();
      movedOut = true;
    }
  }

  function finishPointer(event, canceled) {
    if (!tracking || (event && handledEvents.has(event))) return;
    if (activePointerId !== null && event?.pointerId != null && event.pointerId !== activePointerId) return;
    if (event) handledEvents.add(event);
    tracking = false;
    activePointerId = null;
    unbindDocTracking();
    stopRepeat();
    const shouldFlick = !canceled && flickActive && typeof onFlick === 'function';
    const wasMoved = movedOut;
    const wasRepeated = repeated;
    flickActive = false;
    movedOut = false;
    repeated = false;
    hidePill();
    if (shouldFlick) {
      suppressNextClick = true;
      scheduleResetFlags();
      onFlick();
      return;
    }
    if (canceled) {
      pointerHandled = false;
      return;
    }
    if (wasMoved || wasRepeated) {
      suppressNextClick = true;
      scheduleResetFlags();
      return;
    }
    suppressNextClick = true;
    scheduleResetFlags();
    onTap();
  }

  function onPointerUp(event) { finishPointer(event, false); }
  function onPointerCancel(event) { finishPointer(event, true); }
  const onLostPointerCapture = () => {
    stopRepeat();
  };

  const onClick = () => {
    if (suppressNextClick) {
      if (resetClickTimer != null) { globalObj.clearTimeout?.(resetClickTimer); resetClickTimer = null; }
      suppressNextClick = false;
      pointerHandled = false;
      return;
    }
    if (pointerHandled) {
      if (resetClickTimer != null) { globalObj.clearTimeout?.(resetClickTimer); resetClickTimer = null; }
      pointerHandled = false;
      return;
    }
    onTap();
  };

  el.addEventListener('mousedown', onMouseDown);
  el.addEventListener('pointerdown', onPointerDown);
  el.addEventListener('pointermove', onPointerMove);
  el.addEventListener('pointerup', onPointerUp);
  el.addEventListener('pointercancel', onPointerCancel);
  el.addEventListener('lostpointercapture', onLostPointerCapture);
  el.addEventListener('click', onClick);

  return () => {
    tracking = false;
    unbindDocTracking();
    stopRepeat();
    hidePill();
    if (resetClickTimer != null) {
      globalObj.clearTimeout?.(resetClickTimer);
      resetClickTimer = null;
    }
    el.removeEventListener('mousedown', onMouseDown);
    el.removeEventListener('pointerdown', onPointerDown);
    el.removeEventListener('pointermove', onPointerMove);
    el.removeEventListener('pointerup', onPointerUp);
    el.removeEventListener('pointercancel', onPointerCancel);
    el.removeEventListener('lostpointercapture', onLostPointerCapture);
    el.removeEventListener('click', onClick);
  };
}

/**
 * Bind Trackpad Scrub gesture onto the ⌖ Enter key:
 * - Tap sends ↵
 * - Quick flick-up (dy <= -18px before scrub engages) shows .wb-flick-preview & fires ^J
 * - Drag (or 160ms hold + drag) scrubs ←→↑↓ (14px/col, 16px/row, DECCKM-aware, 4ms haptic),
 *   or Home/End/PgUp/PgDn when Alt or Shift is armed.
 */
export function createTrackpadScrubber(el, {
  popupLabel = '^J',
  onTap = () => {},
  onFlick = null,
  onStep = () => {},
  onScrubEnd = () => {},
  getModes = () => ({}),
  getStickyModifiers = () => ({}),
  globalObj = globalThis,
  previewHost = null,
} = {}) {
  const doc = el?.ownerDocument || globalObj.document;
  const host = previewHost || doc?.body;
  const handledEvents = new WeakSet();
  let active = false;
  let activePointerId = null;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let accX = 0;
  let accY = 0;
  let scrubbing = false;
  let flickActive = false;
  let suppressNextClick = false;
  let holdTimer = null;
  let resetClickTimer = null;
  let pillEl = null;

  const hidePill = () => {
    if (pillEl) {
      pillEl.remove();
      pillEl = null;
    }
  };

  const clearHoldTimer = () => {
    if (holdTimer != null) {
      globalObj.clearTimeout?.(holdTimer);
      holdTimer = null;
    }
  };

  const unbindDocTracking = () => {
    if (!doc) return;
    doc.removeEventListener('pointermove', onPointerMove);
    doc.removeEventListener('pointerup', onPointerUp);
    doc.removeEventListener('pointercancel', onPointerCancel);
  };

  const engageScrub = () => {
    if (scrubbing) return;
    scrubbing = true;
    flickActive = false;
    hidePill();
    el.classList?.add('is-scrubbing');
  };

  const emitStep = (dir) => {
    const mods = getStickyModifiers() || {};
    const modes = getModes() || {};
    const navArmed = (mods.alt && mods.alt !== 'off') || (mods.shift && mods.shift !== 'off');
    let rawSeq;
    let raw = false;
    if (navArmed) {
      raw = true;
      if (dir === 'left') rawSeq = encodeTerminalKeyForModes('\x1b[H', modes);
      else if (dir === 'right') rawSeq = encodeTerminalKeyForModes('\x1b[F', modes);
      else if (dir === 'up') rawSeq = '\x1b[5~';
      else rawSeq = '\x1b[6~';
    } else {
      const base = dir === 'left' ? '\x1b[D' : dir === 'right' ? '\x1b[C' : dir === 'up' ? '\x1b[A' : '\x1b[B';
      rawSeq = encodeTerminalKeyForModes(base, modes);
    }
    try { globalObj.navigator?.vibrate?.(TRACKPAD_HAPTIC_MS); } catch { /* ignore */ }
    onStep(rawSeq, { raw, dir, navArmed });
  };

  const onMouseDown = (event) => {
    event.preventDefault();
  };

  const onPointerDown = (event) => {
    event.preventDefault();
    clearHoldTimer();
    hidePill();
    if (resetClickTimer != null) {
      globalObj.clearTimeout?.(resetClickTimer);
      resetClickTimer = null;
    }
    active = true;
    activePointerId = event.pointerId ?? null;
    if (activePointerId != null) {
      try { el.setPointerCapture?.(activePointerId); } catch { /* optional */ }
    }
    if (doc) {
      doc.addEventListener('pointermove', onPointerMove);
      doc.addEventListener('pointerup', onPointerUp);
      doc.addEventListener('pointercancel', onPointerCancel);
    }
    startX = Number(event.clientX) || 0;
    startY = Number(event.clientY) || 0;
    lastX = startX;
    lastY = startY;
    accX = 0;
    accY = 0;
    scrubbing = false;
    flickActive = false;
    suppressNextClick = false;
    holdTimer = globalObj.setTimeout?.(() => {
      holdTimer = null;
      if (active && !flickActive) engageScrub();
    }, TRACKPAD_HOLD_ENGAGE_MS) ?? null;
  };

  function onPointerMove(event) {
    if (!active || handledEvents.has(event)) return;
    if (activePointerId !== null && event.pointerId != null && event.pointerId !== activePointerId) return;
    handledEvents.add(event);
    const x = Number(event.clientX);
    const y = Number(event.clientY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const totalDx = x - startX;
    const totalDy = y - startY;

    if (!scrubbing) {
      if (typeof onFlick === 'function' && totalDy <= -FLICK_UP_THRESHOLD_PX && Math.abs(totalDx) < 12) {
        clearHoldTimer();
        if (!flickActive) {
          flickActive = true;
          el.classList?.add('is-flick-armed');
          pillEl = createFlickPill(el, popupLabel, { doc, previewHost: host });
        }
        lastX = x;
        lastY = y;
        return;
      }
      if (flickActive && totalDy > -12) {
        flickActive = false;
        hidePill();
        el.classList?.remove('is-flick-armed');
      }
      if (Math.abs(totalDx) >= 10 || totalDy >= 12 || (typeof onFlick !== 'function' && Math.abs(totalDy) >= 12)) {
        clearHoldTimer();
        engageScrub();
        accX = totalDx;
        accY = totalDy;
      } else {
        lastX = x;
        lastY = y;
        return;
      }
    } else {
      accX += x - lastX;
      accY += y - lastY;
    }

    lastX = x;
    lastY = y;

    while (Math.abs(accX) >= TRACKPAD_COL_PX) {
      const dir = accX > 0 ? 'right' : 'left';
      accX += accX > 0 ? -TRACKPAD_COL_PX : TRACKPAD_COL_PX;
      emitStep(dir);
    }
    while (Math.abs(accY) >= TRACKPAD_ROW_PX) {
      const dir = accY > 0 ? 'down' : 'up';
      accY += accY > 0 ? -TRACKPAD_ROW_PX : TRACKPAD_ROW_PX;
      emitStep(dir);
    }
  }

  function finish(event, canceled) {
    if (!active || (event && handledEvents.has(event))) return;
    if (activePointerId !== null && event?.pointerId != null && event.pointerId !== activePointerId) return;
    if (event) handledEvents.add(event);
    active = false;
    activePointerId = null;
    unbindDocTracking();
    clearHoldTimer();
    const wasScrubbing = scrubbing;
    const wasFlick = !canceled && flickActive && typeof onFlick === 'function';
    scrubbing = false;
    flickActive = false;
    hidePill();
    el.classList?.remove('is-scrubbing', 'is-flick-armed');
    if (wasScrubbing) {
      suppressNextClick = true;
      onScrubEnd();
    } else if (wasFlick) {
      suppressNextClick = true;
      onFlick();
    }
    if (suppressNextClick) {
      if (resetClickTimer != null) globalObj.clearTimeout?.(resetClickTimer);
      resetClickTimer = globalObj.setTimeout?.(() => {
        resetClickTimer = null;
        suppressNextClick = false;
      }, 350) ?? null;
    }
  }

  function onPointerUp(event) { finish(event, false); }
  function onPointerCancel(event) { finish(event, true); }
  const onClick = () => {
    if (suppressNextClick) {
      if (resetClickTimer != null) { globalObj.clearTimeout?.(resetClickTimer); resetClickTimer = null; }
      suppressNextClick = false;
      return;
    }
    onTap();
  };

  el.addEventListener('mousedown', onMouseDown);
  el.addEventListener('pointerdown', onPointerDown);
  el.addEventListener('pointermove', onPointerMove);
  el.addEventListener('pointerup', onPointerUp);
  el.addEventListener('pointercancel', onPointerCancel);
  el.addEventListener('click', onClick);

  return () => {
    active = false;
    unbindDocTracking();
    clearHoldTimer();
    hidePill();
    el.classList?.remove('is-scrubbing', 'is-flick-armed');
    if (resetClickTimer != null) {
      globalObj.clearTimeout?.(resetClickTimer);
      resetClickTimer = null;
    }
    el.removeEventListener('mousedown', onMouseDown);
    el.removeEventListener('pointerdown', onPointerDown);
    el.removeEventListener('pointermove', onPointerMove);
    el.removeEventListener('pointerup', onPointerUp);
    el.removeEventListener('pointercancel', onPointerCancel);
    el.removeEventListener('click', onClick);
  };
}

/**
 * Open an inline fallback paste sheet with <textarea> when navigator.clipboard.readText()
 * throws or returns empty on mobile browsers / WebViews.
 */
export function openFallbackPasteSheet({
  container,
  doc = container?.ownerDocument || globalThis.document,
  onSubmit = () => {},
  onClose = () => {},
} = {}) {
  if (!doc || !container) return null;
  const existing = container.querySelector('.wb-paste-sheet');
  if (existing) {
    existing.querySelector('.wb-paste-input')?.focus();
    return {
      el: existing,
      textarea: existing.querySelector('.wb-paste-input'),
      close: () => existing.remove(),
    };
  }

  const sheet = doc.createElement('div');
  sheet.className = 'wb-paste-sheet';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-label', '粘贴到终端');

  const card = doc.createElement('div');
  card.className = 'wb-paste-sheet-card';

  const head = doc.createElement('div');
  head.className = 'wb-paste-sheet-head';
  const title = doc.createElement('span');
  title.textContent = '粘贴到终端';
  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'wb-paste-sheet-close';
  closeBtn.setAttribute('aria-label', '关闭粘贴面板');
  const winObj = doc.defaultView || globalThis;
  closeBtn.innerHTML = (winObj.AnymuxIcons && typeof winObj.AnymuxIcons.svg === 'function')
    ? winObj.AnymuxIcons.svg('x', { size: 18 })
    : '×';
  head.append(title, closeBtn);

  const body = doc.createElement('div');
  body.className = 'wb-paste-sheet-body';

  const textarea = doc.createElement('textarea');
  textarea.className = 'wb-paste-input';
  textarea.rows = 3;
  textarea.placeholder = '长按此处粘贴文本…';
  body.append(textarea);

  const actions = doc.createElement('div');
  actions.className = 'wb-paste-sheet-actions';
  const cancelBtn = doc.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'wb-paste-sheet-btn';
  cancelBtn.textContent = '取消';
  const sendBtn = doc.createElement('button');
  sendBtn.type = 'button';
  sendBtn.className = 'wb-paste-sheet-btn is-primary';
  sendBtn.textContent = '发送';
  actions.append(cancelBtn, sendBtn);

  card.append(head, body, actions);
  sheet.append(card);

  let closed = false;
  const close = (closeOpts = {}) => {
    if (closed) return;
    closed = true;
    doc.removeEventListener('keydown', onKeyDown, true);
    sheet.remove();
    if (winObj.AnymuxBackStack && typeof winObj.AnymuxBackStack.remove === 'function') {
      winObj.AnymuxBackStack.remove('wb-paste-sheet', {
        fromPopstate: Boolean(closeOpts && closeOpts.fromPopstate),
      });
    }
    onClose();
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };

  closeBtn.addEventListener('click', () => close());
  cancelBtn.addEventListener('click', () => close());
  sheet.addEventListener('click', (event) => {
    if (event.target === sheet) close();
  });
  sendBtn.addEventListener('click', () => {
    const text = textarea.value;
    if (!text) {
      textarea.focus();
      return;
    }
    onSubmit(text);
    close();
  });

  doc.addEventListener('keydown', onKeyDown, true);
  container.append(sheet);
  if (winObj.AnymuxBackStack && typeof winObj.AnymuxBackStack.push === 'function') {
    winObj.AnymuxBackStack.push({
      id: 'wb-paste-sheet',
      level: 3,
      label: '粘贴到终端',
      onBack: (ctx) => close({ fromPopstate: Boolean(ctx && ctx.source === 'popstate') }),
    });
  }
  textarea.focus();
  return { el: sheet, textarea, close };
}

/**
 * Create the 3-page × 5-key snap-paged Workbench primary toolbar strip with
 * subtle page indicator dots, Termux-style flick-up alternates, and trackpad Enter.
 */
export function createPrimaryStrip({
  doc = globalThis.document,
  globalObj = globalThis,
  previewHost = null,
  pasteSheetHost = null,
  scene = 'terminal',
  getModes = () => ({}),
  getStickyModifiers = () => ({ ctrl: 'off', alt: 'off', shift: 'off' }),
  onToggleModifier = () => {},
  onConsumeStickyOneShots = () => {},
  onSend = () => {},
  onSendSequence = () => {},
  onPaste = async () => {},
  onUpload = () => {},
  onNotify = () => {},
} = {}) {
  const slotEl = doc.createElement('div');
  slotEl.className = 'wb-quick-keys-slot';

  const keysEl = doc.createElement('div');
  keysEl.className = 'mobile-terminal-quick-keys';

  const dotsEl = doc.createElement('div');
  dotsEl.className = 'wb-page-dots';
  dotsEl.setAttribute('aria-hidden', 'true');

  const cleanups = [];
  const modButtons = { ctrl: null, alt: null, shift: null };
  const pageEls = [];
  const dotEls = [];
  let smartPageEl = null;
  let smartDotEl = null;
  let smartKeysSignature = '';
  let currentSmartHandler = null;
  let lastSmartState = null;
  let lastSmartPaneKey = null;
  let activePageIndex = 0;
  let pendingScrollPage = null;
  let rafScrollId = 0;
  let resizeObserver = null;
  let activePasteSheet = null;
  let activeScene = scene || 'terminal';
  let ctxBtn = null;
  let ctxMainEl = null;
  let ctxSubEl = null;

  const allPages = () => (smartPageEl ? [smartPageEl, ...pageEls] : pageEls);
  const allDots = () => (smartDotEl ? [smartDotEl, ...dotEls] : dotEls);
  const isUrgentSmartState = (st) => st === 'permission' || st === 'copy-mode';
  const isWorkingSmartState = (st) => st === 'working';

  const syncWorkingDot = () => {
    if (!smartDotEl) return;
    const working = isWorkingSmartState(lastSmartState);
    smartDotEl.classList.toggle('is-working', working);
    smartDotEl.classList.toggle('has-working-dot', working && activePageIndex !== 0);
  };

  const updateDots = (index) => {
    activePageIndex = index;
    allDots().forEach((dot, idx) => dot.classList.toggle('is-active', idx === index));
    syncWorkingDot();
  };

  const performScrollToLeft = (idx, instant) => {
    const w = keysEl.clientWidth || 0;
    if (w <= 0) return false;
    pendingScrollPage = null;
    const left = idx * w;
    if (instant || typeof keysEl.scrollTo !== 'function') {
      const prevBehavior = keysEl.style.scrollBehavior;
      keysEl.style.scrollBehavior = 'auto';
      keysEl.scrollLeft = left;
      keysEl.style.scrollBehavior = prevBehavior;
    } else {
      try {
        keysEl.scrollTo({ left, behavior: 'smooth' });
      } catch {
        const prevBehavior = keysEl.style.scrollBehavior;
        keysEl.style.scrollBehavior = 'auto';
        keysEl.scrollLeft = left;
        keysEl.style.scrollBehavior = prevBehavior;
      }
    }
    return true;
  };

  const applyScrollLeft = (idx, instant) => {
    if (performScrollToLeft(idx, instant)) return;
    pendingScrollPage = idx;
    if (!rafScrollId && typeof globalObj.requestAnimationFrame === 'function') {
      rafScrollId = globalObj.requestAnimationFrame(() => {
        rafScrollId = 0;
        if (pendingScrollPage != null) {
          performScrollToLeft(pendingScrollPage, true);
        }
      });
    }
  };

  const scrollToPage = (index, { instant = false } = {}) => {
    const pages = allPages();
    const clamped = Math.max(0, Math.min(pages.length - 1, index));
    updateDots(clamped);
    applyScrollLeft(clamped, instant);
  };

  if (typeof globalObj.ResizeObserver === 'function') {
    resizeObserver = new globalObj.ResizeObserver(() => {
      if (pendingScrollPage != null && (keysEl.clientWidth || 0) > 0) {
        performScrollToLeft(pendingScrollPage, true);
      }
    });
    resizeObserver.observe(keysEl);
  }

  const makeKeyButton = (def) => {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.tabIndex = -1;
    btn.dataset.wbKey = def.id;
    btn.setAttribute('aria-label', def.ariaLabel || def.label);
    if (def.extraClass) btn.className = def.extraClass;

    const mainSpan = doc.createElement('span');
    mainSpan.className = 'wb-key-main';
    mainSpan.textContent = def.label;
    btn.append(mainSpan);

    let subSpan = null;
    const subText = def.subLabel ?? def.popup?.label;
    if (subText) {
      subSpan = doc.createElement('span');
      subSpan.className = 'wb-key-sub';
      subSpan.setAttribute('aria-hidden', 'true');
      subSpan.textContent = subText;
      btn.append(subSpan);
    }
    if (def.trackpad) {
      const trackpadDots = doc.createElement('span');
      trackpadDots.className = 'wb-key-trackpad-dots';
      trackpadDots.setAttribute('aria-hidden', 'true');
      trackpadDots.innerHTML = '<i></i><i></i><i></i>';
      btn.append(trackpadDots);
    }
    return { btn, mainSpan, subSpan };
  };

  const dispatchAction = (action) => {
    if (!action) return;
    try {
      if (typeof action.run === 'function') {
        Promise.resolve(action.run()).catch(onNotify);
        return;
      }
      if (Array.isArray(action.writes)) {
        onSendSequence(action.writes, { raw: Boolean(action.raw) });
        return;
      }
      if (typeof action.seq === 'string') {
        const seq = action.modeAware
          ? encodeTerminalKeyForModes(action.seq, getModes())
          : action.seq;
        onSend(seq, action.raw ? { raw: true } : undefined);
      }
    } catch (error) {
      onNotify(error);
    }
  };

  const pagesDef = [
    [
      {
        id: 'esc',
        label: 'Esc',
        subLabel: '×2',
        ariaLabel: 'Escape（上滑 Esc×2）',
        seq: '\x1b',
        popup: { label: 'Esc×2', writes: ['\x1b', '\x1b'], raw: true },
      },
      {
        id: 'tab',
        label: 'Tab',
        subLabel: '⇧T',
        ariaLabel: 'Tab（上滑 ⇧Tab）',
        seq: '\t',
        popup: { label: '⇧Tab', seq: '\x1b[Z', raw: true },
      },
      {
        id: 'ctrl-mod',
        label: 'Ctrl',
        subLabel: '^C',
        ariaLabel: 'Ctrl 修饰键（双击锁定，上滑 ^C）',
        mod: 'ctrl',
        popup: { label: '^C', seq: '\x03', raw: true },
      },
      {
        id: 'alt-mod',
        label: 'Alt',
        subLabel: '^J',
        ariaLabel: 'Alt 修饰键（双击锁定，上滑 ^J）',
        mod: 'alt',
        popup: { label: '^J', seq: '\n', raw: true },
      },
      {
        id: 'enter',
        label: '↵',
        subLabel: '^J',
        ariaLabel: '回车 / 滑动移动光标（上滑 ^J）',
        extraClass: 'wb-trackpad-key',
        trackpad: true,
        seq: '\r',
        modeAware: true,
        popup: { label: '^J', seq: '\n', raw: true },
      },
    ],
    [
      {
        id: 'shift-mod',
        label: 'Shift',
        ariaLabel: 'Shift 修饰键（双击锁定，上滑 ⇧Tab）',
        mod: 'shift',
        popup: { label: '⇧Tab', seq: '\x1b[Z', raw: true },
      },
      {
        id: 'ctrl-d',
        label: '^D',
        ariaLabel: 'Ctrl+D（上滑 ^Z）',
        seq: '\x04',
        raw: true,
        popup: { label: '^Z', seq: '\x1a', raw: true },
      },
      {
        id: 'ctrl-l',
        label: '^L',
        ariaLabel: 'Ctrl+L（上滑 ^R）',
        seq: '\x0c',
        raw: true,
        popup: { label: '^R', seq: '\x12', raw: true },
      },
      {
        id: 'backspace',
        label: '⌫',
        ariaLabel: '退格（上滑 Del）',
        seq: '\x7f',
        repeatable: true,
        popup: { label: 'Del', seq: '\x1b[3~', raw: true },
      },
      {
        id: 'paste',
        label: '粘贴',
        ariaLabel: '粘贴（上滑 上传）',
        run: () => onPaste(),
        popup: { label: '上传', run: () => onUpload() },
      },
    ],
    [
      {
        id: 'left',
        label: '←',
        ariaLabel: '向左方向键（上滑 Home）',
        seq: '\x1b[D',
        repeatable: true,
        modeAware: true,
        popup: { label: 'Home', seq: '\x1b[H', modeAware: true },
      },
      {
        id: 'down',
        label: '↓',
        ariaLabel: '向下方向键（上滑 PgDn）',
        seq: '\x1b[B',
        repeatable: true,
        modeAware: true,
        popup: { label: 'PgDn', seq: '\x1b[6~', raw: true },
      },
      {
        id: 'up',
        label: '↑',
        ariaLabel: '向上方向键（上滑 PgUp）',
        seq: '\x1b[A',
        repeatable: true,
        modeAware: true,
        popup: { label: 'PgUp', seq: '\x1b[5~', raw: true },
      },
      {
        id: 'right',
        label: '→',
        ariaLabel: '向右方向键（上滑 End）',
        seq: '\x1b[C',
        repeatable: true,
        modeAware: true,
        popup: { label: 'End', seq: '\x1b[F', modeAware: true },
      },
      {
        id: 'ctx',
        label: '|',
        ariaLabel: '上下文快捷键',
        contextual: true,
        popup: { label: '&&', seq: '&&', raw: true },
      },
    ],
  ];

  pagesDef.forEach((items, pageIndex) => {
    const pageEl = doc.createElement('div');
    pageEl.className = 'wb-key-page';
    pageEl.dataset.page = String(pageIndex);

    for (const def of items) {
      const { btn, mainSpan, subSpan } = makeKeyButton(def);
      if (def.mod) {
        modButtons[def.mod] = btn;
        btn.setAttribute('aria-pressed', 'false');
      }
      if (def.contextual) {
        ctxBtn = btn;
        ctxMainEl = mainSpan;
        ctxSubEl = subSpan;
      }

      if (def.trackpad) {
        cleanups.push(createTrackpadScrubber(btn, {
          popupLabel: def.popup?.label || '^J',
          getModes,
          getStickyModifiers,
          globalObj,
          previewHost,
          onTap: () => dispatchAction(def),
          onFlick: def.popup ? () => dispatchAction(def.popup) : null,
          onStep: (seq, meta) => onSend(seq, meta?.raw ? { raw: true } : undefined),
          onScrubEnd: () => onConsumeStickyOneShots(),
        }));
      } else {
        cleanups.push(bindFlickGesture(btn, {
          repeatable: Boolean(def.repeatable),
          popupLabel: def.popup?.label || '',
          globalObj,
          previewHost,
          onTap: () => {
            if (def.mod) {
              onToggleModifier(def.mod);
            } else if (def.contextual) {
              dispatchAction(resolveContextualFifthKey(activeScene));
            } else {
              dispatchAction(def);
            }
          },
          onFlick: def.popup
            ? () => {
                if (def.contextual) {
                  dispatchAction(resolveContextualFifthKey(activeScene).popup);
                } else {
                  dispatchAction(def.popup);
                }
              }
            : null,
        }));
      }

      pageEl.append(btn);
    }

    keysEl.append(pageEl);
    pageEls.push(pageEl);

    const dot = doc.createElement('span');
    dot.className = 'wb-page-dot' + (pageIndex === 0 ? ' is-active' : '');
    dot.dataset.page = String(pageIndex);
    dot.addEventListener('click', () => {
      scrollToPage(smartPageEl ? pageIndex + 1 : pageIndex);
    });
    dotsEl.append(dot);
    dotEls.push(dot);
  });

  const onScroll = () => {
    const w = keysEl.clientWidth || 0;
    if (w <= 0) return;
    pendingScrollPage = null;
    const pages = allPages();
    const idx = Math.max(0, Math.min(pages.length - 1, Math.round((keysEl.scrollLeft || 0) / w)));
    updateDots(idx);
  };
  keysEl.addEventListener('scroll', onScroll, { passive: true });

  const setSmartKeys = (resolved, onSendSmartKey, opts = {}) => {
    const paneKey = (opts && 'paneKey' in opts) ? opts.paneKey : lastSmartPaneKey;
    const paneChanged = paneKey !== lastSmartPaneKey;
    const hadSmartPage = Boolean(smartPageEl);
    const hasKeys = Boolean(resolved && Array.isArray(resolved.keys) && resolved.keys.length);
    currentSmartHandler = typeof onSendSmartKey === 'function' ? onSendSmartKey : null;

    if (!hasKeys) {
      if (smartPageEl) {
        smartPageEl.remove();
        smartDotEl?.remove();
        smartPageEl = null;
        smartDotEl = null;
        smartKeysSignature = '';
        lastSmartState = null;
        lastSmartPaneKey = paneKey;
        scrollToPage(Math.max(0, activePageIndex - 1), { instant: true });
      } else {
        lastSmartState = null;
        lastSmartPaneKey = paneKey;
      }
      return;
    }

    const state = resolved.state || null;
    const isUrgent = isUrgentSmartState(state);
    const sig = `${resolved.agent || ''}|${state || ''}|${resolved.keys.map((k) => `${k.id}:${k.label}:${k.combo}:${k.primary ? 1 : 0}`).join(',')}`;

    if (!smartPageEl) {
      smartPageEl = doc.createElement('div');
      smartPageEl.className = 'wb-smart-page';
      keysEl.prepend(smartPageEl);
      smartDotEl = doc.createElement('span');
      smartDotEl.className = 'wb-page-dot is-smart';
      smartDotEl.addEventListener('click', () => scrollToPage(0));
      dotsEl.prepend(smartDotEl);
    }

    if (sig !== smartKeysSignature) {
      smartKeysSignature = sig;
      smartPageEl.dataset.smartState = state || '';
      smartPageEl.classList.toggle('is-compact', resolved.keys.length >= 4);
      smartPageEl.classList.toggle('is-urgent', isUrgent);
      smartPageEl.classList.toggle('is-working', isWorkingSmartState(state));
      smartDotEl.classList.toggle('is-urgent', isUrgent);
      const nodes = resolved.keys.map((item) => {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.tabIndex = -1;
        btn.className = 'wb-smart-key' + (item.primary ? ' is-primary' : '');
        btn.dataset.smartKey = item.id;
        btn.setAttribute('aria-label', `${item.label} (${item.combo})`);
        const title = doc.createElement('span');
        title.className = 'wb-smart-key-label';
        title.textContent = item.label;
        const combo = doc.createElement('kbd');
        combo.className = 'wb-smart-key-combo';
        combo.textContent = item.combo;
        btn.append(title, combo);
        btn.addEventListener('mousedown', (event) => event.preventDefault());
        btn.addEventListener('click', () => currentSmartHandler?.(item));
        return btn;
      });
      smartPageEl.replaceChildren(...nodes);
    }

    const stateChanged = state !== lastSmartState;
    const wasUrgent = isUrgentSmartState(lastSmartState);
    lastSmartState = state;
    lastSmartPaneKey = paneKey;

    if (!hadSmartPage) {
      scrollToPage(isUrgent ? 0 : (paneChanged ? 1 : activePageIndex + 1), { instant: true });
    } else if (paneChanged) {
      scrollToPage(isUrgent ? 0 : 1, { instant: true });
    } else if (stateChanged) {
      if (isUrgent) scrollToPage(0, { instant: false });
      else if (wasUrgent) scrollToPage(1, { instant: false });
    }
    syncWorkingDot();
  };

  const setScene = (sceneId) => {
    activeScene = sceneId || 'terminal';
    const ctxDef = resolveContextualFifthKey(activeScene);
    if (ctxMainEl) ctxMainEl.textContent = ctxDef.label;
    if (ctxSubEl) ctxSubEl.textContent = ctxDef.popup?.label || '';
    if (ctxBtn) ctxBtn.setAttribute('aria-label', ctxDef.ariaLabel || ctxDef.label);
  };
  setScene(activeScene);

  const syncStickyModifiers = (state = {}) => {
    const modes = state.modes || state;
    for (const name of ['ctrl', 'alt', 'shift']) {
      const btn = modButtons[name];
      if (!btn) continue;
      const raw = modes[name];
      const mode = raw === 'locked' ? 'locked' : ((raw === 'once' || raw === true) ? 'once' : 'off');
      const active = mode !== 'off';
      btn.classList.toggle('is-active', active);
      btn.classList.toggle('is-locked', mode === 'locked');
      btn.setAttribute('aria-pressed', String(active));
    }
  };

  const openPasteSheet = (onSubmit) => {
    activePasteSheet?.close?.();
    activePasteSheet = openFallbackPasteSheet({
      container: pasteSheetHost || doc.body,
      doc,
      onSubmit,
      onClose: () => { activePasteSheet = null; },
    });
    return activePasteSheet;
  };

  slotEl.append(keysEl, dotsEl);

  return {
    slotEl,
    keysEl,
    dotsEl,
    modButtons,
    setScene,
    setSmartKeys,
    scrollToPage,
    getActivePageIndex: () => activePageIndex,
    syncStickyModifiers,
    openPasteSheet,
    destroy() {
      keysEl.removeEventListener('scroll', onScroll);
      if (rafScrollId && typeof globalObj.cancelAnimationFrame === 'function') {
        globalObj.cancelAnimationFrame(rafScrollId);
      }
      rafScrollId = 0;
      pendingScrollPage = null;
      resizeObserver?.disconnect();
      resizeObserver = null;
      for (const stop of cleanups) stop();
      activePasteSheet?.close?.();
      activePasteSheet = null;
    },
  };
}
