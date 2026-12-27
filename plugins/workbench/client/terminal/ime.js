// Unified terminal IME composition, swipe-clear, draft recovery, and textarea diff controller.
// Replaces xterm.js CompositionHelper's substring-replace/whole-value-reemit
// heuristic with a single grapheme-prefix diff against a synced shadow value,
// and coordinates mobile beforeinput line-break, replacement, swipe-clear,
// undo, and focus/restart draft restoration flows.

import { detectMobileInputZone } from '../mobile/input-zone.js';

const GRAPHEME_SEGMENTER = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

const LINE_BREAK_INPUT_TYPES = new Set(['insertLineBreak', 'insertParagraph']);
const BACKWARD_DELETE_INPUT_TYPES = new Set([
  'deleteContentBackward',
  'deleteWordBackward',
  'deleteSoftLineBackward',
]);
const DIRECT_BACKSPACE_IGNORE_INPUT_TYPES = new Set([
  'deleteContentBackward',
  'deleteWordBackward',
  'deleteSoftLineBackward',
  'deleteByCut',
  'deleteContent',
]);

const DRAFT_STORAGE_KEY = 'anymux:mobile-ime-drafts:v1';
const DRAFT_MAX_ENTRIES = 32;
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const DRAFT_MAX_CHARS = 2000;

const BOX_RULE_LINE_RE = /^\s*[╭┌┏╔╰└┗╚]?[─━═⎯▔▁╌╍┄┅┈┉\s]+[╮┐┓╗╯┘┛╝]?\s*$/u;
const STATUS_LINE_RE = /^\s*[●○◆✓✔✅✗✘❌⚠\u2801-\u28FF]/u;
const TRAY_MORE_LINE_RE = /^\s*(?:[↓↑▸▾]\s*\d+\s+more\b|\+\d+\s+more\b)/i;
const FOOTER_LINE_RE = /(?:\?\s*for\s+shortcuts|\besc\s+(?:to\s+(?:cancel|interrupt)|中断|取消)|\bcontext\s+left\b|\bctx\s*[█▓░▒·\s]*\d+(?:\.\d+)?%|\bcontext:\s*\d+%|·\s*Orchestrator\s*·|\bPress\s+up\s+to\s+edit\s+queued\s+messages\b|\b(?:bypass\s+permissions|accept\s+edits|shift\+tab|ctrl\+c\s+to|f2\s+to\s+view)\b|\b\d+\s+task\(s\)\s*·\s*\/tasks\b)/i;
const PASSWORD_LINE_RE = /^\s*(?:\[sudo\]\s*)?(?:enter\s+)?(?:[\w.-]+\s+)*(?:password|passphrase|pin|otp|passcode|密码|口令)(?:\s+for\s+[^:：]+)?\s*[:：]\s*(?:[*•·\s]*)?$/i;
const PROMPT_PREFIX_RE = /^(?:(?:[^\s]{1,48}\s+){0,3}?[^\s]{0,48}?[❯›>$#%➜λ](?:\s+|$)|(?:⌸\s*)[❯›>$#%➜λ](?:\s+|$))/u;

/**
 * Split a string into user-perceived grapheme clusters so diffing never tears
 * UTF-16 surrogate pairs or emoji sequences.
 */
export function splitGraphemes(str) {
  if (!str) return [];
  if (GRAPHEME_SEGMENTER) {
    const units = [];
    for (const seg of GRAPHEME_SEGMENTER.segment(str)) units.push(seg.segment);
    return units;
  }
  return Array.from(str);
}

/**
 * Remove the last user-perceived grapheme cluster from a string.
 */
export function popLastGrapheme(str) {
  if (!str) return '';
  const units = splitGraphemes(str);
  if (units.length <= 1) return '';
  units.pop();
  return units.join('');
}

/**
 * Compute the minimal terminal input sequence (leading DELs + new suffix)
 * required to transform `oldValue` into `newValue` without re-emitting
 * unchanged prefixes.
 */
export function diffTextareaValue(oldValue, newValue) {
  const prev = typeof oldValue === 'string' ? oldValue : '';
  const next = typeof newValue === 'string' ? newValue : '';
  if (prev === next) return '';
  if (!prev) return next;
  const oldUnits = splitGraphemes(prev);
  const newUnits = splitGraphemes(next);
  const minLen = Math.min(oldUnits.length, newUnits.length);
  let prefix = 0;
  while (prefix < minLen && oldUnits[prefix] === newUnits[prefix]) prefix++;
  const delCount = oldUnits.length - prefix;
  const suffix = newUnits.slice(prefix).join('');
  return (delCount > 0 ? '\x7f'.repeat(delCount) : '') + suffix;
}

function readRowVisibleText(line, cols, { stopAtCol = null, preserveTrailingSpaces = false } = {}) {
  if (!line) return '';
  if (typeof line.getCell !== 'function') {
    const raw = line.translateToString?.(true) || '';
    return preserveTrailingSpaces ? raw : raw.replace(/\s+$/u, '');
  }

  let limit = cols;
  if (Number.isInteger(stopAtCol) && stopAtCol >= 0 && stopAtCol < cols) {
    let hasTrailingContent = false;
    for (let c = stopAtCol; c < cols; c++) {
      const cell = line.getCell(c);
      if (!cell) break;
      const width = typeof cell.getWidth === 'function' ? cell.getWidth() : 1;
      if (width === 0) continue;
      const isDim = typeof cell.isDim === 'function' && Boolean(cell.isDim());
      if (isDim) continue;
      const ch = typeof cell.getChars === 'function' ? cell.getChars() : '';
      if (ch && ch.trim() && !/^[│┃║▌▎]$/.test(ch)) {
        hasTrailingContent = true;
        break;
      }
    }
    if (!hasTrailingContent) limit = stopAtCol;
  }

  let out = '';
  for (let c = 0; c < limit; c++) {
    const cell = line.getCell(c);
    if (!cell) break;
    const width = typeof cell.getWidth === 'function' ? cell.getWidth() : 1;
    if (width === 0) continue;
    const isDim = typeof cell.isDim === 'function' && Boolean(cell.isDim());
    if (isDim) {
      out += ' ';
      continue;
    }
    const ch = typeof cell.getChars === 'function' ? cell.getChars() : '';
    out += ch === '' ? ' ' : ch;
  }
  return preserveTrailingSpaces ? out : out.replace(/\s+$/u, '');
}

function stripBoxBorders(text, { preserveTrailingSpaces = false } = {}) {
  let out = String(text || '').replace(/^\s*[│┃║▌▎]\s?/u, '');
  out = out.replace(/\s?[│┃║▌▎]\s*$/u, '');
  return preserveTrailingSpaces ? out : out.replace(/\s+$/u, '');
}

function stripPromptPrefix(text) {
  return String(text || '').replace(PROMPT_PREFIX_RE, '');
}

function findInverseCursorStopCol(line, cols) {
  if (!line || typeof line.getCell !== 'function') return null;
  let invCol = -1;
  for (let c = 0; c < cols; c++) {
    const cell = line.getCell(c);
    if (!cell) break;
    if (typeof cell.isInverse === 'function' && cell.isInverse()) {
      invCol = c;
    }
  }
  if (invCol < 0) return null;
  for (let c = invCol + 1; c < cols; c++) {
    const cell = line.getCell(c);
    if (!cell) break;
    const isDim = typeof cell.isDim === 'function' && Boolean(cell.isDim());
    if (isDim) continue;
    const ch = typeof cell.getChars === 'function' ? cell.getChars() : '';
    if (ch && ch.trim() && !/^[│┃║▌▎]$/.test(ch)) return null;
  }
  return invCol;
}

/**
 * Verify that `draft` is still visibly present at the tail of the terminal's
 * active input box (excluding dim placeholder/ghost cells, chat history above
 * the composer, and password prompts).
 */
export function verifyDraftPresentInTerminal(term, draft, { agentKind = '' } = {}) {
  if (typeof draft !== 'string' || !draft || !draft.trim() || draft.length > DRAFT_MAX_CHARS) {
    return false;
  }
  const buf = term?.buffer?.active;
  const rows = Number(term?.rows) || 0;
  const cols = Number(term?.cols) || 0;
  if (!buf || rows <= 0 || cols <= 0 || typeof buf.getLine !== 'function') return false;

  const zone = detectMobileInputZone(term, { agentKind });
  if (!zone) return false;

  const baseY = Math.max(0, Number(buf.baseY) || 0);
  const cursorY = Number.isInteger(buf.cursorY) ? buf.cursorY : -1;
  const cursorX = Number.isInteger(buf.cursorX) ? buf.cursorX : -1;
  const cursorHidden = Boolean(term._core?.coreService?.isCursorHidden);
  const cursorAbsRow = !cursorHidden && cursorY >= 0 && cursorY < rows ? baseY + cursorY : -1;

  let startRow = Math.max(baseY, zone.topAbsRow);
  let endRow = Math.min(baseY + rows - 1, zone.bottomAbsRow);
  if (zone.kind === 'cursor' && cursorAbsRow >= baseY && cursorAbsRow < baseY + rows) {
    startRow = cursorAbsRow;
    endRow = cursorAbsRow;
  }
  let climbed = 0;
  while (startRow > baseY && climbed < 12) {
    const cur = buf.getLine(startRow);
    if (!cur?.isWrapped) break;
    startRow -= 1;
    climbed += 1;
  }

  const rawContentRows = [];
  for (let r = startRow; r <= endRow; r++) {
    if (cursorAbsRow >= startRow && r > cursorAbsRow) break;
    const line = buf.getLine(r);
    if (!line) continue;

    const rawTrimmed = readRowVisibleText(line, cols);
    if (!rawTrimmed) continue;
    if (BOX_RULE_LINE_RE.test(rawTrimmed)) continue;

    const isCursorRow = r === cursorAbsRow && cursorX >= 0;
    const invStopCol = !isCursorRow && cursorHidden ? findInverseCursorStopCol(line, cols) : null;
    const stopCol = isCursorRow ? cursorX : invStopCol;
    const preserveSpace = stopCol != null && /[ \t]$/u.test(draft);

    const rowText = stripBoxBorders(
      readRowVisibleText(line, cols, { stopAtCol: stopCol, preserveTrailingSpaces: preserveSpace }),
      { preserveTrailingSpaces: preserveSpace },
    );
    if (!rowText.trim()) continue;
    if (STATUS_LINE_RE.test(rowText) || TRAY_MORE_LINE_RE.test(rowText) || FOOTER_LINE_RE.test(rowText)) {
      continue;
    }
    if ((zone.kind === 'cursor' || zone.kind === 'prompt') && PASSWORD_LINE_RE.test(rowText)) {
      return false;
    }
    rawContentRows.push({ row: r, text: rowText, isWrapped: Boolean(line.isWrapped) });
  }

  if (rawContentRows.length === 0) return false;

  let sliceFrom = 0;
  if (zone.kind === 'prompt' || zone.kind === 'shaded-box') {
    // Discard any history line pulled in above the active prompt by cushion:true.
    for (let i = rawContentRows.length - 1; i >= 0; i--) {
      if (!rawContentRows[i].isWrapped && PROMPT_PREFIX_RE.test(rawContentRows[i].text)) {
        sliceFrom = i;
        break;
      }
    }
  }
  const contentRows = rawContentRows.slice(sliceFrom).map((item) => item.text);

  const firstStripped = stripPromptPrefix(contentRows[0]);
  if (zone.kind === 'cursor' || zone.kind === 'prompt') {
    const beforeDraft = firstStripped.slice(0, Math.max(0, firstStripped.length - draft.length));
    if (PASSWORD_LINE_RE.test(beforeDraft)) return false;
  }

  const normalizedRows = [firstStripped, ...contentRows.slice(1)];
  const candidates = [
    normalizedRows.join(''),
    normalizedRows.join(' '),
    normalizedRows.join('\n'),
  ];
  const lastRow = normalizedRows[normalizedRows.length - 1];
  if (lastRow) candidates.push(lastRow);

  for (const candidate of candidates) {
    if (!candidate) continue;
    if (candidate.endsWith(draft)) return true;
  }
  return false;
}

function getSafeStorage(globalObj) {
  try {
    return globalObj?.localStorage || null;
  } catch {
    return null;
  }
}

function readDraftStore(storage, now = Date.now()) {
  if (!storage) return {};
  try {
    const raw = storage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!v || typeof v !== 'object') continue;
      if (typeof v.draft !== 'string' || !v.draft || v.draft.length > DRAFT_MAX_CHARS) continue;
      const updatedAt = Number(v.updatedAt) || 0;
      if (updatedAt <= 0 || now - updatedAt > DRAFT_TTL_MS) continue;
      clean[k] = { draft: v.draft, updatedAt };
    }
    return clean;
  } catch {
    return {};
  }
}

function writeDraftStore(storage, store) {
  if (!storage) return;
  try {
    const entries = Object.entries(store);
    if (entries.length === 0) {
      storage.removeItem(DRAFT_STORAGE_KEY);
      return;
    }
    entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    const trimmed = Object.fromEntries(entries.slice(0, DRAFT_MAX_ENTRIES));
    storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(trimmed));
  } catch { /* storage may be unavailable or full */ }
}

/**
 * Install the IME composition & input controller on an xterm Terminal instance
 * (works with both real vendored xterm.js and lightweight test doubles).
 */
export function installTerminalImeController(term, {
  globalObj = globalThis,
  isMobile = () => false,
  sendInput = () => {},
  deferredNewline = null,
  isDisposed = () => false,
  getComposing = null,
  setComposing = null,
  onComposingChange = () => {},
  draftKey = '',
  getAgentKind = () => '',
  isHydrated = () => true,
} = {}) {
  const area = term?.textarea;
  const core = term?._core || null;
  const helper = core?._compositionHelper || null;

  let internalComposing = false;
  const readComposing = typeof getComposing === 'function'
    ? () => Boolean(getComposing())
    : () => internalComposing;
  const writeComposing = (value) => {
    const next = Boolean(value);
    internalComposing = next;
    if (typeof setComposing === 'function') setComposing(next);
    onComposingChange(next);
  };

  if (!area) {
    return {
      isComposing: readComposing,
      normalizeInputData: (payload) => payload,
      shouldSuppressData: () => false,
      restoreDraftBeforeFocus: () => false,
      flushPending: () => '',
      resetBuffer: () => {},
      dispose: () => {},
    };
  }

  // Use enterkeyhint="enter" (never "send"): xterm keeps its hidden textarea empty
  // between commits and on blur/reopen, and Android IMEs gray out IME_ACTION_SEND
  // whenever the input box is empty.
  for (const [key, value] of Object.entries({
    autocapitalize: 'off',
    autocomplete: 'off',
    autocorrect: 'off',
    spellcheck: 'false',
    enterkeyhint: 'enter',
  })) {
    area.setAttribute(key, value);
  }

  const ua = String(globalObj.navigator?.userAgent || '');
  const imeGuardMs = /Android/i.test(ua) ? 300 : 150;

  let syncedValue = area.value || '';
  let suspendedDraft = '';
  let resetGen = 0;
  let pendingFlushTimer = null;
  let pendingFromComposition = false;
  let inDiffEmit = false;
  let imeUntil = 0;
  let imeText = '';
  let imeSent = false;
  let mobileLineBreakUntil = 0;
  let mobileLineBreakTimer = null;
  let persistTimer = null;
  let directBackspaceInTask = false;
  let directBackspaceTimer = null;
  let disposed = false;

  const normalizedDraftKey = typeof draftKey === 'string' ? draftKey.trim() : '';

  const loadPersistedDraft = () => {
    if (!normalizedDraftKey) return '';
    const storage = getSafeStorage(globalObj);
    const store = readDraftStore(storage);
    return store[normalizedDraftKey]?.draft || '';
  };

  const deletePersistedDraft = () => {
    if (!normalizedDraftKey) return;
    const storage = getSafeStorage(globalObj);
    if (!storage) return;
    const store = readDraftStore(storage);
    if (!(normalizedDraftKey in store)) return;
    delete store[normalizedDraftKey];
    writeDraftStore(storage, store);
  };

  const savePersistedDraft = (draftText) => {
    if (!normalizedDraftKey) return;
    if (!draftText || !draftText.trim() || draftText.length > DRAFT_MAX_CHARS) {
      deletePersistedDraft();
      return;
    }
    const storage = getSafeStorage(globalObj);
    if (!storage) return;
    const store = readDraftStore(storage);
    store[normalizedDraftKey] = { draft: draftText, updatedAt: Date.now() };
    writeDraftStore(storage, store);
  };

  const clearPersistTimer = () => {
    if (persistTimer != null) {
      globalObj.clearTimeout?.(persistTimer);
      persistTimer = null;
    }
  };

  const persistDraftNow = (candidate = null) => {
    clearPersistTimer();
    if (!normalizedDraftKey || !isMobile()) return;
    const text = typeof candidate === 'string' ? candidate : (syncedValue || suspendedDraft);
    if (!text || !text.trim() || text.length > DRAFT_MAX_CHARS) {
      deletePersistedDraft();
      return;
    }
    if (!isHydrated()) return;
    if (verifyDraftPresentInTerminal(term, text, { agentKind: getAgentKind() })) {
      savePersistedDraft(text);
    } else {
      deletePersistedDraft();
    }
  };

  const schedulePersistDraft = () => {
    if (!normalizedDraftKey || !isMobile()) return;
    clearPersistTimer();
    const candidate = syncedValue;
    if (!candidate || !candidate.trim() || candidate.length > DRAFT_MAX_CHARS) {
      deletePersistedDraft();
      return;
    }
    persistTimer = globalObj.setTimeout?.(() => {
      persistTimer = null;
      if (!disposed && !isDisposed() && !readComposing()) {
        persistDraftNow(syncedValue || suspendedDraft);
      }
    }, 150) ?? null;
  };

  const clearDirectBackspaceTask = () => {
    directBackspaceInTask = false;
    if (directBackspaceTimer != null) {
      globalObj.clearTimeout?.(directBackspaceTimer);
      directBackspaceTimer = null;
    }
  };

  const armDirectBackspaceInTask = () => {
    clearDirectBackspaceTask();
    directBackspaceInTask = true;
    directBackspaceTimer = globalObj.setTimeout?.(() => {
      directBackspaceTimer = null;
      directBackspaceInTask = false;
    }, 0) ?? null;
  };

  const clearPendingFlush = () => {
    if (pendingFlushTimer != null) {
      globalObj.clearTimeout?.(pendingFlushTimer);
      pendingFlushTimer = null;
    }
    pendingFromComposition = false;
  };

  const clearMobileLineBreak = () => {
    mobileLineBreakUntil = 0;
    if (mobileLineBreakTimer != null) {
      globalObj.clearTimeout?.(mobileLineBreakTimer);
      mobileLineBreakTimer = null;
    }
  };

  const moveCaretToEnd = () => {
    const len = area.value.length;
    try {
      if (typeof area.setSelectionRange === 'function') {
        area.setSelectionRange(len, len);
      }
    } catch { /* ignore on non-selectable DOM stubs */ }
  };

  const syncHelperPositions = () => {
    if (!helper) return;
    const len = area.value.length;
    if (helper._compositionPosition) {
      helper._compositionPosition.start = len;
      helper._compositionPosition.end = len;
    }
    helper._dataAlreadySent = '';
  };

  const emitTerminalData = (data) => {
    if (!data || disposed || isDisposed()) return;
    if (typeof core?.coreService?.triggerDataEvent === 'function') {
      core.coreService.triggerDataEvent(data, true);
    } else {
      sendInput(data);
    }
  };

  const resetBuffer = ({ force = false, clearDom = true, clearDraft = true } = {}) => {
    if (!force && readComposing()) return;
    clearPendingFlush();
    clearMobileLineBreak();
    clearPersistTimer();
    resetGen += 1;
    syncedValue = '';
    if (clearDraft) {
      suspendedDraft = '';
      deletePersistedDraft();
    }
    if (clearDom && area.value !== '') {
      area.value = '';
    }
    if (helper) {
      helper._isSendingComposition = false;
      syncHelperPositions();
    }
  };

  const restoreDraftBeforeFocus = () => {
    if (disposed || isDisposed() || !isMobile() || readComposing()) return false;
    if (area.value !== '') return false;
    if (!isHydrated()) return false;
    const candidate = suspendedDraft || loadPersistedDraft();
    if (!candidate || !candidate.trim() || candidate.length > DRAFT_MAX_CHARS) {
      suspendedDraft = '';
      deletePersistedDraft();
      return false;
    }
    if (!verifyDraftPresentInTerminal(term, candidate, { agentKind: getAgentKind() })) {
      suspendedDraft = '';
      deletePersistedDraft();
      return false;
    }
    suspendedDraft = candidate;
    area.value = candidate;
    syncedValue = candidate;
    moveCaretToEnd();
    syncHelperPositions();
    return true;
  };

  const flushTextareaDiff = ({ fromComposition = false } = {}) => {
    if (disposed || isDisposed() || readComposing()) return '';
    const currentValue = area.value;
    const delta = diffTextareaValue(syncedValue, currentValue);
    syncedValue = currentValue;
    syncHelperPositions();
    if (currentValue && currentValue.trim() && currentValue.length <= DRAFT_MAX_CHARS) {
      suspendedDraft = currentValue;
      schedulePersistDraft();
    } else {
      suspendedDraft = '';
      clearPersistTimer();
      deletePersistedDraft();
    }
    if (!delta) return '';
    if (fromComposition && imeText) {
      imeSent = true;
    } else if (!fromComposition) {
      // Real post-composition edits advance beyond the candidate-confirm window
      // so a subsequent Enter on the edited text is not swallowed.
      imeUntil = 0;
    }
    inDiffEmit = true;
    try {
      emitTerminalData(delta);
    } finally {
      inDiffEmit = false;
    }
    return delta;
  };

  const flushPending = () => {
    if (pendingFlushTimer == null && !helper?._isSendingComposition) return '';
    const fromComposition = pendingFromComposition || Boolean(helper?._isSendingComposition);
    clearPendingFlush();
    if (helper) helper._isSendingComposition = false;
    return flushTextareaDiff({ fromComposition });
  };

  const scheduleFlush = ({ fromComposition = false } = {}) => {
    if (disposed || isDisposed()) return;
    if (fromComposition) pendingFromComposition = true;
    if (pendingFlushTimer != null) return;
    const expectedGen = resetGen;
    pendingFlushTimer = globalObj.setTimeout?.(() => {
      pendingFlushTimer = null;
      const wasFromComposition = pendingFromComposition;
      pendingFromComposition = false;
      if (disposed || isDisposed() || resetGen !== expectedGen || readComposing()) return;
      if (helper) helper._isSendingComposition = false;
      flushTextareaDiff({ fromComposition: wasFromComposition });
    }, 0) ?? null;
  };

  const shouldSuppressData = (data) => {
    if (!(imeUntil > Date.now())) return false;
    if (data === '\r') return true;
    if (!inDiffEmit && imeText && data === imeText) {
      if (imeSent) return true;
      imeSent = true;
    }
    return false;
  };

  const normalizeInputData = (payload) => {
    if (typeof payload !== 'string') return payload;
    if (mobileLineBreakUntil > Date.now() && (payload === '\n' || payload.endsWith('\n'))) {
      clearMobileLineBreak();
      const converted = payload === '\n' ? '\r' : `${payload.slice(0, -1)}\r`;
      resetBuffer();
      return converted;
    }
    return payload;
  };

  // Patch real xterm.js CompositionHelper and CoreBrowserTerminal handlers cleanly
  // without editing the vendored bundle, and restore them on dispose().
  const patchedCleanups = [];
  if (helper) {
    const origCompositionStart = helper.compositionstart;
    const origCompositionUpdate = helper.compositionupdate;
    const origCompositionEnd = helper.compositionend;
    const origFinalizeComposition = helper._finalizeComposition;
    const origHandleAnyTextareaChanges = helper._handleAnyTextareaChanges;
    const origHelperKeydown = helper.keydown;

    helper.compositionstart = function patchedCompositionStart() {
      // Flush any previous commit whose setTimeout(0) hasn't run yet before
      // entering composing=true for the next word.
      if (pendingFlushTimer != null || this._isSendingComposition) {
        const fromComp = pendingFromComposition || Boolean(this._isSendingComposition);
        clearPendingFlush();
        this._isSendingComposition = false;
        if (!readComposing()) flushTextareaDiff({ fromComposition: fromComp });
      }
      if (!readComposing() && area.value === '' && syncedValue !== '') {
        syncedValue = '';
      }
      clearMobileLineBreak();
      imeSent = false;
      imeText = '';
      writeComposing(true);
      this._isComposing = true;
      this._dataAlreadySent = '';
      if (this._compositionPosition) {
        this._compositionPosition.start = area.value.length;
        this._compositionPosition.end = area.value.length;
      }
      if (this._compositionView) {
        this._compositionView.textContent = '';
        this._compositionView.classList?.add('active');
      }
    };

    helper.compositionupdate = function patchedCompositionUpdate(e) {
      if (this._compositionView) this._compositionView.textContent = e?.data ?? '';
      this.updateCompositionElements?.();
    };

    helper.compositionend = function patchedCompositionEnd() {
      this._finalizeComposition(true);
    };

    helper._finalizeComposition = function patchedFinalizeComposition(waitForPropagation) {
      this._compositionView?.classList?.remove('active');
      this._isComposing = false;
      writeComposing(false);
      if (waitForPropagation) {
        this._isSendingComposition = true;
        scheduleFlush({ fromComposition: true });
      } else {
        clearPendingFlush();
        this._isSendingComposition = false;
        flushTextareaDiff({ fromComposition: true });
      }
    };

    helper._handleAnyTextareaChanges = function patchedHandleAnyTextareaChanges() {
      scheduleFlush({ fromComposition: false });
    };

    helper.keydown = function patchedHelperKeydown(e) {
      if (readComposing() || this._isComposing || e?.isComposing) {
        if (e?.key === 'Enter' || e?.keyCode === 13 || e?.key === 'Backspace' || e?.keyCode === 8) {
          return false;
        }
        if (e?.keyCode === 20 || e?.keyCode === 229 || e?.keyCode === 16 || e?.keyCode === 17 || e?.keyCode === 18) {
          return false;
        }
        this._finalizeComposition(false);
      } else if (this._isSendingComposition) {
        if (e?.keyCode === 20 || e?.keyCode === 229 || e?.keyCode === 16 || e?.keyCode === 17 || e?.keyCode === 18) {
          return false;
        }
        this._finalizeComposition(false);
      }
      if (e?.keyCode === 229) {
        this._handleAnyTextareaChanges();
        return false;
      }
      return true;
    };

    patchedCleanups.push(() => {
      helper.compositionstart = origCompositionStart;
      helper.compositionupdate = origCompositionUpdate;
      helper.compositionend = origCompositionEnd;
      helper._finalizeComposition = origFinalizeComposition;
      helper._handleAnyTextareaChanges = origHandleAnyTextareaChanges;
      helper.keydown = origHelperKeydown;
    });
  }

  if (core && typeof core._inputEvent === 'function') {
    const origInputEvent = core._inputEvent;
    const patchedInputEvent = function (e) {
      if (this.optionsService?.rawOptions?.screenReaderMode) {
        return origInputEvent.call(this, e);
      }
      if (readComposing() || helper?._isComposing || e?.isComposing || e?.inputType === 'insertCompositionText') {
        return false;
      }
      if (e?.inputType === 'insertFromPaste' || e?.inputType === 'insertFromDrop') {
        return false;
      }
      if (helper?._isSendingComposition) {
        return false;
      }
      if (this._keyPressHandled) {
        if (area.value !== syncedValue) {
          syncedValue = area.value;
          syncHelperPositions();
        }
        return false;
      }
      this._unprocessedDeadKey = false;
      if (area.value !== syncedValue) {
        clearPendingFlush();
        if (helper) helper._isSendingComposition = false;
        flushTextareaDiff({ fromComposition: false });
        this.cancel?.(e);
        return true;
      }
      if (e?.data && e.inputType === 'insertText' && (!e.composed || !this._keyDownSeen)) {
        if (shouldSuppressData(e.data)) return false;
        return origInputEvent.call(this, e);
      }
      return false;
    };
    core._inputEvent = patchedInputEvent;
    patchedCleanups.push(() => {
      if (core._inputEvent === patchedInputEvent) core._inputEvent = origInputEvent;
    });
  }

  if (core && typeof core._keyDown === 'function') {
    const origKeyDown = core._keyDown;
    const patchedKeyDown = function (e) {
      if (!readComposing() && !helper?._isComposing && e?.keyCode !== 229 && e?.key !== 'Process') {
        flushPending();
      }
      const result = origKeyDown.call(this, e);
      if (!readComposing() && !helper?._isComposing && e?.keyCode !== 229 && e?.key !== 'Process') {
        const isPlainBackspace = (e?.key === 'Backspace' || e?.keyCode === 8)
          && !e?.ctrlKey && !e?.altKey && !e?.metaKey;
        if (isPlainBackspace && (e?.defaultPrevented || result === false)) {
          armDirectBackspaceInTask();
          if (area.value !== '' || syncedValue !== '') {
            const nextVal = popLastGrapheme(area.value);
            clearPendingFlush();
            if (helper) helper._isSendingComposition = false;
            area.value = nextVal;
            syncedValue = nextVal;
            moveCaretToEnd();
            syncHelperPositions();
            if (nextVal && nextVal.trim()) {
              suspendedDraft = nextVal;
              schedulePersistDraft();
            } else {
              suspendedDraft = '';
              clearPersistTimer();
              deletePersistedDraft();
            }
          }
          return result;
        }
        if (e?.defaultPrevented || result === false || area.value === '') {
          if (area.value !== '' || syncedValue !== '') {
            resetBuffer();
          }
        }
      }
      return result;
    };
    core._keyDown = patchedKeyDown;
    patchedCleanups.push(() => {
      if (core._keyDown === patchedKeyDown) core._keyDown = origKeyDown;
    });
  }

  if (core && typeof core._keyPress === 'function') {
    const origKeyPress = core._keyPress;
    const patchedKeyPress = function (e) {
      const result = origKeyPress.call(this, e);
      if (this._keyPressHandled && !readComposing() && !helper?._isComposing) {
        if (e?.defaultPrevented) {
          resetBuffer();
        } else {
          globalObj.queueMicrotask?.(() => {
            if (!disposed && !isDisposed() && !readComposing() && !helper?._isComposing) {
              syncedValue = area.value;
              syncHelperPositions();
            }
          });
        }
      }
      return result;
    };
    core._keyPress = patchedKeyPress;
    patchedCleanups.push(() => {
      if (core._keyPress === patchedKeyPress) core._keyPress = origKeyPress;
    });
  }

  const onBlur = () => {
    writeComposing(false);
    if (helper) {
      helper._isComposing = false;
      helper._compositionView?.classList?.remove('active');
    }
    const snapshot = syncedValue || (area.value && area.value === syncedValue ? area.value : '');
    if (snapshot && snapshot.trim() && snapshot.length <= DRAFT_MAX_CHARS) {
      suspendedDraft = snapshot;
      persistDraftNow(snapshot);
    }
    resetBuffer({ force: true, clearDraft: false });
  };

  const onFocus = () => {
    if (readComposing()) return;
    if (area.value === '') {
      if (!restoreDraftBeforeFocus() && syncedValue !== '') {
        syncedValue = '';
        syncHelperPositions();
      }
    }
  };

  const onPaste = () => {
    globalObj.queueMicrotask?.(() => {
      if (!disposed && !isDisposed() && !readComposing()) {
        resetBuffer();
      }
    });
  };

  const onStart = () => {
    if (!helper) {
      if (pendingFlushTimer != null) flushPending();
      if (!readComposing() && area.value === '' && syncedValue !== '') {
        syncedValue = '';
      }
      writeComposing(true);
    }
    imeSent = false;
    imeText = '';
    clearMobileLineBreak();
  };

  const onEnd = (event) => {
    if (!helper) writeComposing(false);
    imeText = event?.data || '';
    imeSent = false;
    imeUntil = Date.now() + imeGuardMs;
    deferredNewline?.onCompositionEnd?.();
  };

  const onBeforeInput = (event) => {
    if (!isMobile() || readComposing() || event?.isComposing) return;
    const inputType = event?.inputType || '';
    const isLineBreak = LINE_BREAK_INPUT_TYPES.has(inputType)
      || (inputType === 'insertText' && event?.data === '\n');

    if (isLineBreak) {
      if (event.cancelable) {
        event.preventDefault();
        if (!shouldSuppressData('\r')) {
          clearPendingFlush();
          if (helper) helper._isSendingComposition = false;
          flushTextareaDiff({ fromComposition: false });
          sendInput('\r');
          resetBuffer();
        }
        return;
      }
      mobileLineBreakUntil = Date.now() + 120;
      if (mobileLineBreakTimer != null) globalObj.clearTimeout?.(mobileLineBreakTimer);
      mobileLineBreakTimer = globalObj.setTimeout?.(() => {
        mobileLineBreakTimer = null;
        if (disposed || isDisposed() || !(mobileLineBreakUntil > 0)) return;
        mobileLineBreakUntil = 0;
        const currentVal = area.value;
        const withoutTrailingNl = currentVal.endsWith('\n') ? currentVal.slice(0, -1) : currentVal;
        const extraDelta = diffTextareaValue(syncedValue, withoutTrailingNl);
        resetBuffer();
        if (!readComposing() && !shouldSuppressData('\r')) {
          if (extraDelta) emitTerminalData(extraDelta);
          sendInput('\r');
        }
      }, 20) ?? null;
      return;
    }

    if (directBackspaceInTask && DIRECT_BACKSPACE_IGNORE_INPUT_TYPES.has(inputType)) {
      if (event.cancelable) event.preventDefault();
      return;
    }

    if (BACKWARD_DELETE_INPUT_TYPES.has(inputType) && area.value === '' && syncedValue === '') {
      if (event.cancelable) event.preventDefault();
      clearPendingFlush();
      suspendedDraft = '';
      clearPersistTimer();
      deletePersistedDraft();
      if (inputType === 'deleteSoftLineBackward') sendInput('\x15');
      else if (inputType === 'deleteWordBackward') sendInput('\x17');
      else sendInput('\x7f');
    }
  };

  const onKeyDown = (event) => {
    if (!(readComposing() || event?.isComposing)) return;
    if (event.key === 'Enter' || event.keyCode === 13) {
      deferredNewline?.captureComposingKeydown?.(event);
      event.stopPropagation();
      event.preventDefault();
    } else if (event.key === 'Backspace' || event.keyCode === 8) {
      event.stopPropagation();
    }
  };

  const doc = globalObj.document || area.ownerDocument || null;
  const onVisibilityChange = () => {
    if (doc?.visibilityState === 'hidden') {
      persistDraftNow();
    }
  };
  const onPageHide = () => {
    persistDraftNow();
  };

  area.addEventListener('blur', onBlur);
  area.addEventListener('focus', onFocus);
  area.addEventListener('paste', onPaste);
  area.addEventListener('compositionstart', onStart);
  area.addEventListener('compositionend', onEnd);
  area.addEventListener('beforeinput', onBeforeInput);
  area.addEventListener('keydown', onKeyDown, true);
  doc?.addEventListener?.('visibilitychange', onVisibilityChange);
  globalObj.addEventListener?.('pagehide', onPageHide);

  return {
    isComposing: readComposing,
    normalizeInputData,
    shouldSuppressData,
    restoreDraftBeforeFocus,
    flushPending,
    resetBuffer,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      clearPendingFlush();
      clearMobileLineBreak();
      clearPersistTimer();
      clearDirectBackspaceTask();
      area.removeEventListener('blur', onBlur);
      area.removeEventListener('focus', onFocus);
      area.removeEventListener('paste', onPaste);
      area.removeEventListener('compositionstart', onStart);
      area.removeEventListener('compositionend', onEnd);
      area.removeEventListener('beforeinput', onBeforeInput);
      area.removeEventListener('keydown', onKeyDown, true);
      doc?.removeEventListener?.('visibilitychange', onVisibilityChange);
      globalObj.removeEventListener?.('pagehide', onPageHide);
      for (let i = patchedCleanups.length - 1; i >= 0; i -= 1) {
        patchedCleanups[i]();
      }
      patchedCleanups.length = 0;
    },
  };
}
