// Terminal color hex normalization, Mode 2031 theme-change notifications,
// OSC 52 microtask coalescing, and link-click PTY mouse suppression.

const MODE_2031_TAIL_LIMIT = 128;

export function mode2031SequenceFor(mode) {
  return mode === 'light' ? '\x1b[?997;2n' : '\x1b[?997;1n';
}

function isZeroAlpha(rawAlpha) {
  const token = String(rawAlpha || '').trim();
  if (!token) return false;
  const pct = /^(\d+(?:\.\d+)?)%$/.exec(token)?.[1];
  const val = pct !== undefined ? Number(pct) / 100 : (/^\d+(?:\.\d+)?$/.test(token) ? Number(token) : NaN);
  return Number.isFinite(val) && val <= 0;
}

/** Normalize `#rgb`, `#rrggbb`, or opaque `rgb()`/`rgba()` CSS color strings to lowercase `#rrggbb`. */
export function normalizeCssHexColor(value) {
  if (!value) return null;
  const trimmed = String(value).trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed)?.[1];
  if (hex) {
    const exp = hex.length === 3 ? hex.split('').map((c) => `${c}${c}`).join('') : hex;
    return `#${exp.toLowerCase()}`;
  }
  const rgb = /^rgba?\(\s*([^)]+)\)$/i.exec(trimmed)?.[1];
  if (!rgb) return null;
  const slashParts = rgb.split('/');
  if (slashParts.length > 2) return null;
  if (slashParts.length === 2 && isZeroAlpha(slashParts[1])) return null;
  const colorPart = slashParts[0]?.trim();
  if (!colorPart) return null;
  const parts = colorPart.includes(',') ? colorPart.split(',').map((p) => p.trim()) : colorPart.split(/\s+/);
  if (parts.length === 4) {
    if (isZeroAlpha(parts[3])) return null;
  } else if (parts.length !== 3) {
    return null;
  }
  const channels = [];
  for (let i = 0; i < 3; i++) {
    const p = parts[i];
    const pct = /^(\d+(?:\.\d+)?)%$/.exec(p)?.[1];
    const num = pct !== undefined ? (Number(pct) / 100) * 255 : (/^\d+(?:\.\d+)?$/.test(p) ? Number(p) : NaN);
    if (!Number.isFinite(num)) return null;
    channels.push(Math.min(255, Math.max(0, Math.round(num))).toString(16).padStart(2, '0'));
  }
  return `#${channels[0]}${channels[1]}${channels[2]}`;
}

/**
 * Stateful scanner for DEC private mode 2031 (`CSI ?2031h` subscribe / `CSI ?2031l` unsubscribe).
 * Holds provisional subscribe decisions if the chunk ends mid private-mode sequence so `;2031l` overrides cleanly.
 */
export function scanMode2031ReplyDecision(previousState, data) {
  const prev = previousState || { tail: '', pendingSubscribe: false };
  if (!prev.pendingSubscribe && !prev.tail && (typeof data !== 'string' || (!data.includes('\x1b') && !data.includes('\x9b')))) {
    return { decision: null, state: { tail: '', pendingSubscribe: false } };
  }
  const input = prev.tail + (typeof data === 'string' ? data : '');
  const tailStart = Math.max(input.lastIndexOf('\x1b'), input.lastIndexOf('\x9b'));
  let nextTail = '';
  if (tailStart !== -1) {
    const candidate = input.slice(tailStart);
    if (candidate.length <= MODE_2031_TAIL_LIMIT) {
      if (candidate === '\x1b' || candidate === '\x1b[' || candidate === '\x9b'
        || ((candidate.startsWith('\x1b[?') || candidate.startsWith('\x9b?')) && /^[0-9;]*$/.test(candidate.slice(candidate.startsWith('\x1b') ? 3 : 2)))) {
        nextTail = candidate;
      }
    }
  }

  let finalState = null;
  const re = /\x1b\[\?([0-9;]+)([hl])|\x9b\?([0-9;]+)([hl])/g;
  let match;
  while ((match = re.exec(input)) !== null) {
    const params = match[1] ?? match[3];
    if (!params.split(';').some((p) => Number(p) === 2031)) continue;
    finalState = (match[2] ?? match[4]) === 'h' ? 'subscribed' : 'unsubscribed';
  }

  let decision = finalState;
  let pendingSubscribe = Boolean(prev.pendingSubscribe);
  if (finalState === 'unsubscribed') {
    pendingSubscribe = false;
  } else if (finalState === 'subscribed' || pendingSubscribe) {
    if (nextTail.length > 0) {
      decision = null;
      pendingSubscribe = true;
    } else {
      decision = 'subscribed';
      pendingSubscribe = false;
    }
  }
  return { decision, state: { tail: nextTail, pendingSubscribe } };
}

/**
 * Coalesces OSC 52 clipboard writes to the latest payload per microtask to avoid UI/IPC storms.
 */
export function createOsc52Coalescer(writeFn) {
  let pending = null;
  let scheduled = false;
  return (text) => {
    if (typeof text !== 'string' || !text) return;
    pending = text;
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      const value = pending;
      pending = null;
      if (value !== null) writeFn?.(value);
    });
  };
}

/** Check if data looks like an xterm X10 or SGR mouse click/release/drag sequence. */
export function isXtermMouseReport(data) {
  if (typeof data !== 'string' || data.length < 6) return false;
  return /^\x1b\[M[\s\S]{3}$/.test(data) || /^\x1b\[<\d+;\d+;\d+[Mm]$/.test(data);
}

/** Check if non-user xterm data is a DEC mode 1004 focus-in/focus-out event (`CSI I` / `CSI O`). */
export function isTerminalFocusReport(data) {
  return data === '\x1b[I' || data === '\x1b[O';
}

/**
 * Defers mouse button press/release PTY forwarding briefly on link-modifier clicks (Meta/Ctrl+click)
 * or claims & drops mouse reports once a terminal link activation fires.
 */
export function createLinkPtyMouseSuppressor(term, { isMac = false, globalObj = globalThis } = {}) {
  const el = term?.element;
  let suppressingDirect = false;
  let prevRequireAlt = null;
  let mouseDownDirect = false;

  const isDirectActivation = (e) => (isMac ? (e.metaKey && !e.ctrlKey && !e.altKey) : (e.ctrlKey && !e.metaKey && !e.altKey));

  const restore = () => {
    if (prevRequireAlt !== null && term?.options) {
      term.options.mouseEventsRequireAlt = prevRequireAlt;
      prevRequireAlt = null;
    }
    suppressingDirect = false;
    mouseDownDirect = false;
  };

  const onMouseDown = (e) => {
    if (e.button !== 0 || !isDirectActivation(e) || !term?.options) return;
    restore();
    prevRequireAlt = Boolean(term.options.mouseEventsRequireAlt);
    term.options.mouseEventsRequireAlt = true;
    suppressingDirect = true;
    mouseDownDirect = true;
  };

  const onMouseUp = () => {
    if (suppressingDirect) queueMicrotask(restore);
  };

  el?.addEventListener?.('mousedown', onMouseDown, true);
  el?.addEventListener?.('mouseup', onMouseUp, true);
  globalObj.addEventListener?.('blur', restore);

  return {
    claimAction() {
      if (!mouseDownDirect && !suppressingDirect) return false;
      return true;
    },
    shouldSuppressReport(data) {
      return (suppressingDirect || mouseDownDirect) && isXtermMouseReport(data);
    },
    dispose() {
      restore();
      el?.removeEventListener?.('mousedown', onMouseDown, true);
      el?.removeEventListener?.('mouseup', onMouseUp, true);
      globalObj.removeEventListener?.('blur', restore);
    },
  };
}
