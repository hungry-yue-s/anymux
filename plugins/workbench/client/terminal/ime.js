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

const BOX_RULE_TRIMMED_RE = /^[╭┌┏╔╰└┗╚]?[─━═⎯▔▁╌╍┄┅┈┉]+(?:[ \t]+[─━═⎯▔▁╌╍┄┅┈┉]+)*[╮┐┓╗╯┘┛╝]?$/;
const STATUS_LINE_RE = /^\s*[●○◆✓✔✅✗✘❌⚠\u2801-\u28FF]/u;
const TRAY_MORE_LINE_RE = /^\s*(?:[↓↑▸▾]\s*\d+\s+more\b|\+\d+\s+more\b)/i;
const FOOTER_LINE_RE = /(?:\?\s*for\s+shortcuts|\besc\s+(?:to\s+(?:cancel|interrupt)|中断|取消)|\bcontext\s+left\b|\bctx\s*[█▓░▒·\s]*\d+(?:\.\d+)?%|\bcontext:\s*\d+%|·\s*Orchestrator\s*·|\bPress\s+up\s+to\s+edit\s+queued\s+messages\b|\b(?:bypass\s+permissions|accept\s+edits|shift\+tab|ctrl\+c\s+to|f2\s+to\s+view)\b|\b\d+\s+task\(s\)\s*·\s*\/tasks\b)/i;
const PASSWORD_KEYWORD_RE = /(?:password|passphrase|pin|otp|passcode|密码|口令)/i;
const EN_WORD_RE = /^[\w.-]+$/;
const EN_CORE_WORD_RE = /^(?:password|passphrase|pin|otp|passcode)$/i;
const ZH_VERB_RE = /^(?:\[sudo\]\s*)?(?:请(?:您)?)?\s*(?:先|再|重新|再次|继续)?\s*(?:输入|填写|提供|确认|验证|键入)/;
const ZH_PLAIN_PREFIX_RE = /^(?:\[sudo\]\s*)?(?:(?:您的|当前|新的?|旧|管理员|用户|登录|系统|解锁|私钥|密钥|支付|交易|开机|锁屏|根|sudo|ssh|root)\s*){0,4}$/i;
const PROMPT_PREFIX_RE = /^(?:(?:[^\s]{1,48}\s+){0,3}?[^\s]{0,48}?[❯›>$#%➜λ](?:\s+|$)|(?:⌸\s*)[❯›>$#%➜λ](?:\s+|$))/u;

function isBoxRuleLine(text) {
  const s = String(text || '').trim();
  return s.length > 0 && BOX_RULE_TRIMMED_RE.test(s);
}

function isPasswordPromptText(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  const colonIdx = s.search(/[:：]/);
  if (colonIdx <= 0) return false;
  const label = s.slice(0, colonIdx).trim();
  if (!label || !PASSWORD_KEYWORD_RE.test(label)) return false;

  const enLabel = label.replace(/^\[sudo\]\s+/i, '');
  const tokens = enLabel.split(/\s+/);
  let kwIdx = -1;
  for (let i = 0; i < tokens.length && i <= 8; i += 1) {
    if (EN_CORE_WORD_RE.test(tokens[i])) {
      kwIdx = i;
      break;
    }
  }
  if (kwIdx >= 0) {
    let prefixOk = true;
    for (let i = 0; i < kwIdx; i += 1) {
      if (!EN_WORD_RE.test(tokens[i])) {
        prefixOk = false;
        break;
      }
    }
    if (prefixOk && (kwIdx === tokens.length - 1 || (kwIdx + 1 < tokens.length && tokens[kwIdx + 1].toLowerCase() === 'for'))) {
      return true;
    }
  }

  if (/(?:密码|口令)$/.test(label)) {
    const beforeKw = label.slice(0, -2).trim();
    if (!beforeKw) return true;
    if (ZH_VERB_RE.test(beforeKw)) {
      const afterVerb = beforeKw.replace(ZH_VERB_RE, '').trim();
      if (afterVerb.length <= 24 && /^[\u4e00-\u9fffA-Za-z0-9._\-\s]*$/.test(afterVerb)) {
        return true;
      }
    }
    if (beforeKw.length <= 16 && ZH_PLAIN_PREFIX_RE.test(beforeKw)) {
      return true;
    }
  }
  return false;
}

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

function isFooterOrStatusLine(text) {
  const s = stripBoxBorders(text).trim();
  if (!s) return false;
  return STATUS_LINE_RE.test(s) || TRAY_MORE_LINE_RE.test(s) || FOOTER_LINE_RE.test(s);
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

  let lastVisRow = -1;
  for (let r = baseY + rows - 1; r >= baseY; r--) {
    if (readRowVisibleText(buf.getLine(r), cols)) {
      lastVisRow = r;
      break;
    }
  }
  const anchorRow = cursorAbsRow >= baseY && cursorAbsRow < baseY + rows ? cursorAbsRow : lastVisRow;
  if (anchorRow < baseY || cursorAbsRow > lastVisRow) return false;

  let effectiveAnchor = anchorRow;
  let skippedFooter = 0;
  while (effectiveAnchor > baseY && skippedFooter < 6) {
    const vis = readRowVisibleText(buf.getLine(effectiveAnchor), cols);
    if (isBoxRuleLine(vis)) break;
    if (vis) {
      if (!isFooterOrStatusLine(vis)) break;
    } else if (skippedFooter === 0) {
      break;
    }
    effectiveAnchor -= 1;
    skippedFooter += 1;
  }

  let startRow = Math.max(baseY, zone.topAbsRow);
  let endRow = Math.min(baseY + rows - 1, zone.bottomAbsRow);
  let isBoxed = false;
  if (zone.kind === 'cursor' && cursorAbsRow >= baseY && cursorAbsRow < baseY + rows) {
    startRow = cursorAbsRow;
    endRow = cursorAbsRow;
  }
  const anchorVis = readRowVisibleText(buf.getLine(effectiveAnchor), cols);
  if (isBoxRuleLine(anchorVis)) {
    const minScan = Math.max(baseY, effectiveAnchor - 12);
    let boxEnd = effectiveAnchor;
    let skippedBottom = 0;
    while (boxEnd > minScan && skippedBottom < 4) {
      const bottomLine = buf.getLine(boxEnd);
      if (!bottomLine?.isWrapped) break;
      const bottomVis = readRowVisibleText(bottomLine, cols);
      if (!bottomVis || !isBoxRuleLine(bottomVis)) break;
      boxEnd -= 1;
      skippedBottom += 1;
    }
    boxEnd -= 1;
    let topRule = -1;
    for (let b = boxEnd; b >= minScan; b--) {
      const bVis = readRowVisibleText(buf.getLine(b), cols);
      if (bVis && isBoxRuleLine(bVis)) {
        topRule = b;
        break;
      }
    }
    if (topRule >= 0 && boxEnd > topRule) {
      startRow = topRule + 1;
      endRow = boxEnd;
      isBoxed = true;
    } else {
      return false;
    }
  } else {
    let lastRule = -1;
    for (let b = effectiveAnchor; b >= startRow; b--) {
      const bVis = readRowVisibleText(buf.getLine(b), cols);
      if (bVis && isBoxRuleLine(bVis)) {
        lastRule = b;
        break;
      }
    }
    if (lastRule >= 0) {
      startRow = lastRule + 1;
    }
    if (effectiveAnchor < endRow) {
      endRow = effectiveAnchor;
    }
    if (startRow <= endRow) {
      let contiguousTop = endRow;
      for (let b = endRow; b >= startRow; b--) {
        const bVis = readRowVisibleText(buf.getLine(b), cols);
        if (!bVis || isBoxRuleLine(bVis) || isFooterOrStatusLine(bVis)) {
          break;
        }
        contiguousTop = b;
      }
      startRow = contiguousTop;
    }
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
    if (isBoxRuleLine(rawTrimmed)) continue;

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
    if (isPasswordPromptText(rowText) || isPasswordPromptText(stripPromptPrefix(rowText))) {
      return false;
    }
    const nextIsWrapped = Boolean(r < endRow && buf.getLine(r + 1)?.isWrapped);
    const logicalText = nextIsWrapped
      ? stripBoxBorders(
        readRowVisibleText(line, cols, { stopAtCol: stopCol, preserveTrailingSpaces: true }),
        { preserveTrailingSpaces: true },
      )
      : rowText;
    rawContentRows.push({ row: r, text: rowText, logicalText, isWrapped: Boolean(line.isWrapped) });
  }

  if (rawContentRows.length === 0) return false;

  const logicalRows = [];
  for (let i = 0; i < rawContentRows.length; i += 1) {
    if (rawContentRows[i].isWrapped && logicalRows.length > 0) {
      logicalRows[logicalRows.length - 1] += rawContentRows[i].logicalText;
    } else {
      logicalRows.push(rawContentRows[i].logicalText);
    }
  }
  for (let i = 0; i < logicalRows.length; i += 1) {
    if (isPasswordPromptText(logicalRows[i]) || isPasswordPromptText(stripPromptPrefix(logicalRows[i]))) {
      return false;
    }
  }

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
  const beforeDraft = firstStripped.slice(0, Math.max(0, firstStripped.length - draft.length));
  if (isPasswordPromptText(beforeDraft)) return false;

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
      interruptForPaste: () => {},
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
  let externalSelection = null;
  let composingFromExternal = null;
  let clearedByExternalEmpty = false;
  let pendingCompositionCommit = '';
  let pendingCompositionValue = '';
  let lastCompositionUpdate = '';
  let lastCommittedValue = '';
  let compBaseStart = 0;
  let compBaseEnd = 0;
  let compBaseStr = '';
  let pendingCompositionRaw = '';
  let pendingCompositionCorrected = false;
  let interruptedComposition = null;
  let pendingInterruptedStale = null;
  let explicitCompositionEnd = false;
  let lastSettledComp = null;
  let recentBeforeInsert = null;
  let disposed = false;

  const hasXtermPasteHandler = Boolean(
    core
    && typeof core.paste === 'function'
    && typeof core.coreService?.triggerDataEvent === 'function'
    && core.optionsService
  );
  const termEl = term?.element || null;
  const hasTermEl = Boolean(
    termEl
    && termEl !== area
    && typeof termEl.addEventListener === 'function'
    && typeof termEl.removeEventListener === 'function'
  );

  const MODIFIER_KEY_CODES = new Set([16, 17, 18, 20, 91, 92, 93]);
  const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph']);
  const isModifierOrCopyKey = (e) => {
    if (!e) return false;
    if (MODIFIER_KEY_CODES.has(e.keyCode) || MODIFIER_KEYS.has(e.key)) return true;
    const lowerKey = typeof e.key === 'string' ? e.key.toLowerCase() : '';
    const isCopyChord = !e.altKey && (lowerKey === 'c' || e.code === 'KeyC') && (
      (e.metaKey && !e.ctrlKey && !e.shiftKey)
      || (e.ctrlKey && e.shiftKey && !e.metaKey)
    );
    const isCtrlInsert = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (e.key === 'Insert' || e.keyCode === 45);
    return Boolean(isCopyChord || isCtrlInsert);
  };

  const isPasteShortcut = (e) => {
    if (!e) return false;
    const lower = typeof e.key === 'string' ? e.key.toLowerCase() : '';
    const isModV = !e.altKey && (lower === 'v' || e.code === 'KeyV' || e.keyCode === 86)
      && ((e.metaKey && !e.ctrlKey) || (e.ctrlKey && !e.metaKey));
    const isShiftInsert = Boolean(e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 'Insert' || e.keyCode === 45));
    return Boolean(isModV || isShiftInsert);
  };

  const extractExternalEditPayload = (ext, currentValue, event) => {
    if (!ext) return '';
    if (typeof event?.inputType === 'string' && event.inputType.startsWith('delete')) {
      return '';
    }
    if (ext.value && typeof event?.data === 'string' && event.data && currentValue === ext.value + event.data) {
      return event.data;
    }
    const start = Math.max(0, Math.min(ext.start, ext.value.length));
    const end = Math.max(start, Math.min(ext.end, ext.value.length));
    const prefix = ext.value.slice(0, start);
    const suffix = ext.value.slice(end);
    if (
      currentValue.length >= prefix.length + suffix.length
      && currentValue.startsWith(prefix)
      && (suffix === '' || currentValue.endsWith(suffix))
    ) {
      const replaced = currentValue.slice(prefix.length, currentValue.length - suffix.length);
      if (replaced) return replaced;
    }
    if (currentValue === ext.value) {
      if (event?.inputType === 'insertText' && typeof event.data === 'string') {
        return event.data;
      }
      return '';
    }
    if (typeof event?.data === 'string' && event.data) {
      return event.data;
    }
    return currentValue;
  };

  const readClipboardPlainText = (event) => {
    try {
      return event?.clipboardData?.getData?.('text/plain') || '';
    } catch {
      return '';
    }
  };

  const isNativeFormInput = (el) => {
    const tag = typeof el?.tagName === 'string' ? el.tagName.toUpperCase() : '';
    return tag === 'INPUT' || tag === 'TEXTAREA';
  };

  const isIgnorePasteElement = (el) => Boolean(
    el
    && el.nodeType === 1
    && typeof el.hasAttribute === 'function'
    && el.hasAttribute('data-anymux-ignore-paste')
    && el.getAttribute('data-anymux-ignore-paste') !== 'false'
  );

  const hasIgnorePasteHost = (node) => {
    if (!node || typeof node.closest !== 'function') return false;
    const ignored = node.closest('[data-anymux-ignore-paste]:not([data-anymux-ignore-paste="false"])');
    return Boolean(ignored && ignored !== area && ignored !== termEl && (!hasTermEl || termEl.contains(ignored)));
  };

  const isEditableChildInsideTermEl = (target) => {
    if (!target || target === area) return true;
    const node = target.nodeType === 3 ? target.parentElement : target;
    if (!node || node === area) return true;
    if (!hasTermEl || node === termEl) return false;
    if (isIgnorePasteElement(node) || hasIgnorePasteHost(node)) return true;
    if (isNativeFormInput(node)) return true;
    const editable = typeof node.closest === 'function' ? node.closest('input, textarea, [contenteditable]') : null;
    if (editable) {
      if (editable === area) return true;
      if (editable === termEl) return false;
      if (isNativeFormInput(editable)) return true;
      if (typeof editable.getAttribute === 'function' && editable.getAttribute('contenteditable') === 'false') return false;
      return true;
    }
    if (typeof node.matches === 'function' && node.matches('[contenteditable]')) {
      return !node.getAttribute || node.getAttribute('contenteditable') !== 'false';
    }
    return Boolean(node.isContentEditable);
  };

  const isEditableChildEventInsideTermEl = (event) => {
    const path = event && typeof event.composedPath === 'function' ? event.composedPath() : null;
    if (path && path.length) {
      for (let i = 0; i < path.length; i += 1) {
        const cur = path[i];
        if (!cur || cur === area) return true;
        if (hasTermEl && cur === termEl) return false;
        if (isIgnorePasteElement(cur)) return true;
        if (cur.nodeType === 1 || cur.nodeType === 3) {
          if (isEditableChildInsideTermEl(cur)) return true;
          if (cur.nodeType === 1 && !isNativeFormInput(cur) && cur.getAttribute?.('contenteditable') === 'false') {
            return false;
          }
        }
      }
      return false;
    }
    return isEditableChildInsideTermEl(event?.target);
  };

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

  const resetBuffer = ({ force = false, clearDom = true, clearDraft = true, preserveInterrupted = false, clearInterrupted = false } = {}) => {
    if (!force && readComposing()) return;
    externalSelection = null;
    composingFromExternal = null;
    if ((force || clearInterrupted) && !preserveInterrupted) interruptedComposition = null;
    pendingInterruptedStale = null;
    explicitCompositionEnd = false;
    recentBeforeInsert = null;
    if (force || clearDraft) lastSettledComp = null;
    pendingCompositionCommit = '';
    pendingCompositionValue = '';
    pendingCompositionRaw = '';
    pendingCompositionCorrected = false;
    lastCompositionUpdate = '';
    compBaseStr = '';
    compBaseStart = 0;
    compBaseEnd = 0;
    clearPendingFlush();
    clearMobileLineBreak();
    resetGen += 1;
    syncedValue = '';
    if (clearDraft || force) {
      clearedByExternalEmpty = false;
      lastCommittedValue = '';
    }
    if (clearDraft) {
      clearPersistTimer();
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

  const persistDraftForValue = (value) => {
    if (value && value.trim() && value.length <= DRAFT_MAX_CHARS) {
      suspendedDraft = value;
      schedulePersistDraft();
    } else {
      suspendedDraft = '';
      clearPersistTimer();
      deletePersistedDraft();
    }
  };

  const computeTextareaCommit = (currentValue, { fromComposition = false, compositionText = imeText, explicitCancel = false } = {}) => {
    let effectiveValue = currentValue;
    let correctedDom = false;
    const ext = composingFromExternal;
    const eStart = ext ? Math.max(0, Math.min(ext.start, ext.value.length)) : 0;
    const eEnd = ext ? Math.max(eStart, Math.min(ext.end, ext.value.length)) : 0;
    const extPrefix = ext ? ext.value.slice(0, eStart) : '';
    const extSuffix = ext ? ext.value.slice(eEnd) : '';
    const extStalePreedit = ext && lastCompositionUpdate ? `${extPrefix}${lastCompositionUpdate}${extSuffix}` : '';
    const bStart = (ext && ext.baseline) ? Math.max(0, Math.min(ext.baseStart ?? ext.baseline.length, ext.baseline.length)) : 0;
    const bEnd = (ext && ext.baseline) ? Math.max(bStart, Math.min(ext.baseEnd ?? ext.baseline.length, ext.baseline.length)) : 0;
    const baselineStalePreedit = (ext && ext.baseline && lastCompositionUpdate)
      ? `${ext.baseline.slice(0, bStart)}${lastCompositionUpdate}${ext.baseline.slice(bEnd)}`
      : '';

    // Identify untouched cancel first so pre-synced text ending with lastCompositionUpdate
    // (e.g., syncedValue='原文zh', compose 'zh', cancel restoring '原文zh') is never stripped.
    const untouchedCancel = (!fromComposition || !compositionText) && (
      ext
        ? ((Boolean(ext.baseline) && currentValue === ext.baseline) || currentValue === ext.value)
        : (currentValue === syncedValue)
    );

    if (!untouchedCancel && fromComposition) {
      if (ext && compositionText) {
        const replacedExtValue = `${extPrefix}${compositionText}${extSuffix}`;
        const appendedExtValue = ext.value ? `${ext.value}${compositionText}` : '';
        if (ext.baseline) {
          const matchesExtCommit = (
            currentValue === ext.value
            || currentValue === ''
            || currentValue === ext.baseline
            || currentValue === replacedExtValue
            || currentValue === compositionText
            || (Boolean(appendedExtValue) && currentValue === appendedExtValue)
            || (Boolean(extStalePreedit) && currentValue === extStalePreedit)
            || (Boolean(baselineStalePreedit) && currentValue === baselineStalePreedit)
          );
          if (matchesExtCommit) {
            effectiveValue = `${ext.baseline.slice(0, bStart)}${compositionText}${ext.baseline.slice(bEnd)}`;
            correctedDom = effectiveValue !== currentValue;
          }
        } else if (currentValue === '') {
          effectiveValue = compositionText;
          correctedDom = effectiveValue !== currentValue;
        } else if (
          currentValue === ext.value
          || (Boolean(appendedExtValue) && currentValue === appendedExtValue)
          || (Boolean(extStalePreedit) && currentValue === extStalePreedit)
        ) {
          effectiveValue = replacedExtValue;
          correctedDom = effectiveValue !== currentValue;
        }
      } else if (lastCompositionUpdate) {
        if (explicitCancel && ext && extStalePreedit && currentValue === extStalePreedit) {
          effectiveValue = ext.baseline || ext.value;
          correctedDom = effectiveValue !== currentValue;
        } else {
          const bStr = ext?.baseline || compBaseStr;
          const bStart = Math.max(0, Math.min(ext?.baseline ? (ext.baseStart ?? bStr.length) : compBaseStart, bStr.length));
          const bEnd = Math.max(bStart, Math.min(ext?.baseline ? (ext.baseEnd ?? bStr.length) : compBaseEnd, bStr.length));
          const basePrefix = bStr.slice(0, bStart);
          const baseSuffix = bStr.slice(bEnd);
          const stalePreeditValue = `${basePrefix}${lastCompositionUpdate}${baseSuffix}`;
          if (currentValue === stalePreeditValue) {
            if (explicitCancel) {
              effectiveValue = bStr;
              correctedDom = effectiveValue !== currentValue;
            } else if (compositionText && compositionText !== lastCompositionUpdate) {
              effectiveValue = `${basePrefix}${compositionText}${baseSuffix}`;
              correctedDom = effectiveValue !== currentValue;
            }
          }
        }
      }
    }

    if (ext) {
      if (!fromComposition || !compositionText) {
        if (ext.baseline && (effectiveValue === ext.baseline || effectiveValue === ext.value)) {
          return {
            delta: '',
            nextValue: ext.baseline,
            resetOnly: false,
            correctedDom: correctedDom || effectiveValue !== ext.baseline,
          };
        }
        if (effectiveValue === ext.value) {
          return { delta: '', nextValue: '', resetOnly: true, correctedDom };
        }
        if (ext.value && !ext.baseline && effectiveValue.startsWith(ext.value) && effectiveValue.length > ext.value.length) {
          return {
            delta: effectiveValue.slice(ext.value.length),
            nextValue: effectiveValue,
            resetOnly: false,
            correctedDom,
          };
        }
      }
      if (ext.baseline) {
        return {
          delta: diffTextareaValue(ext.baseline, effectiveValue),
          nextValue: effectiveValue,
          resetOnly: false,
          correctedDom,
        };
      }
      return {
        delta: extractExternalEditPayload(ext, effectiveValue, null),
        nextValue: effectiveValue,
        resetOnly: false,
        correctedDom,
      };
    }
    return {
      delta: diffTextareaValue(syncedValue, effectiveValue),
      nextValue: effectiveValue,
      resetOnly: false,
      correctedDom,
    };
  };

  const recordSettledComposition = ({
    kind,
    text = '',
    settledValue = '',
    baseline = '',
    preeditDom = '',
    extDom = '',
    hadExternal = false,
    extraStaleDoms = null,
  }) => {
    lastSettledComp = {
      kind,
      imeText: text,
      settledValue,
      baseline,
      preeditDom,
      extDom,
      hadExternal,
      extraStaleDoms: Array.isArray(extraStaleDoms) && extraStaleDoms.length ? extraStaleDoms : null,
    };
  };

  const matchesSettledComposition = (sc, val, event) => {
    if (!sc) return false;
    return val === sc.settledValue
      || (Boolean(sc.imeText) && val === sc.imeText)
      || (Boolean(sc.preeditDom) && val === sc.preeditDom)
      || (Boolean(sc.baseline) && val === sc.baseline && (sc.kind === 'cancel' || sc.hadExternal))
      || (Boolean(sc.extDom) && val === sc.extDom && sc.hadExternal)
      || (Array.isArray(sc.extraStaleDoms) && sc.extraStaleDoms.indexOf(val) !== -1)
      || (event?.inputType === 'deleteCompositionText' && (val === '' || (Boolean(sc.baseline) && val === sc.baseline)))
      || (Boolean(sc.imeText) && event?.data === sc.imeText && val.endsWith(sc.imeText));
  };

  const flushTextareaDiff = ({ fromComposition = false } = {}) => {
    if (disposed || isDisposed() || readComposing()) return '';
    clearedByExternalEmpty = false;
    recentBeforeInsert = null;
    pendingCompositionCommit = '';
    const prevPendingVal = pendingCompositionValue;
    const prevPendingRaw = pendingCompositionRaw;
    const prevPendingCorrected = pendingCompositionCorrected;
    pendingCompositionValue = '';
    pendingCompositionRaw = '';
    pendingCompositionCorrected = false;
    const prevInterruptedStale = fromComposition ? pendingInterruptedStale : null;
    pendingInterruptedStale = null;
    const wasExplicitEnd = explicitCompositionEnd;
    explicitCompositionEnd = false;
    const prevExt = composingFromExternal;
    const prevPreedit = lastCompositionUpdate;
    const prevBase = prevExt?.baseline || compBaseStr || '';
    const prevBaseStart = prevExt?.baseline ? (prevExt.baseStart ?? prevBase.length) : compBaseStart;
    const prevBaseEnd = prevExt?.baseline ? (prevExt.baseEnd ?? prevBase.length) : compBaseEnd;
    let prevPreeditDom = '';
    if (prevPreedit) {
      const pStart = Math.max(0, Math.min(prevBaseStart, prevBase.length));
      const pEnd = Math.max(pStart, Math.min(prevBaseEnd, prevBase.length));
      prevPreeditDom = `${prevBase.slice(0, pStart)}${prevPreedit}${prevBase.slice(pEnd)}`;
    }
    if (fromComposition && prevPendingCorrected && prevPendingVal && area.value === prevPendingRaw && area.value !== prevPendingVal) {
      area.value = prevPendingVal;
      moveCaretToEnd();
    }
    const currentValue = area.value;
    const commit = computeTextareaCommit(currentValue, {
      fromComposition,
      explicitCancel: fromComposition && wasExplicitEnd && !imeText,
    });
    composingFromExternal = null;
    lastCompositionUpdate = '';
    compBaseStr = '';
    compBaseStart = 0;
    compBaseEnd = 0;
    if (commit.resetOnly) {
      lastCommittedValue = '';
      resetBuffer({ clearDraft: false });
      if (fromComposition) {
        recordSettledComposition({
          kind: 'cancel',
          text: '',
          settledValue: '',
          baseline: prevBase,
          preeditDom: prevPreeditDom,
          extDom: prevExt?.value || '',
          hadExternal: Boolean(prevExt),
          extraStaleDoms: prevInterruptedStale,
        });
      }
      return '';
    }
    if (commit.correctedDom && area.value !== commit.nextValue) {
      area.value = commit.nextValue;
      moveCaretToEnd();
    }
    const delta = commit.delta;
    syncedValue = commit.nextValue;
    syncHelperPositions();
    persistDraftForValue(commit.nextValue);
    lastCommittedValue = fromComposition && (delta || imeText) ? commit.nextValue : '';
    if (fromComposition) {
      recordSettledComposition({
        kind: (delta || imeText) ? 'commit' : 'cancel',
        text: imeText,
        settledValue: commit.nextValue,
        baseline: prevBase,
        preeditDom: prevPreeditDom,
        extDom: prevExt?.value || '',
        hadExternal: Boolean(prevExt),
        extraStaleDoms: prevInterruptedStale,
      });
    }
    if (!delta) return '';
    if (fromComposition && imeText) {
      imeSent = true;
    } else if (!fromComposition) {
      // Real post-composition edits advance beyond the candidate-confirm window
      // so a subsequent Enter on the edited text is not swallowed.
      imeUntil = 0;
      if (delta && !/^\x7f+$/.test(delta)) {
        lastSettledComp = null;
      }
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

  const matchesInterruptedComposition = (ic, val) => {
    if (!ic) return false;
    return val === ''
      || (Boolean(ic.baseline) && val === ic.baseline)
      || (Boolean(ic.domValue) && val === ic.domValue)
      || (Boolean(ic.preeditDom) && val === ic.preeditDom);
  };

  const interruptCompositionForPaste = () => {
    const prevDom = area.value || '';
    const prevBase = composingFromExternal?.baseline || syncedValue || compBaseStr || '';
    let basePrefix = prevBase;
    let baseSuffix = '';
    let prevPreeditDom = '';
    if (prevBase) {
      const pStart = Math.max(0, Math.min(composingFromExternal?.baseline ? (composingFromExternal.baseStart ?? prevBase.length) : compBaseStart, prevBase.length));
      const pEnd = Math.max(pStart, Math.min(composingFromExternal?.baseline ? (composingFromExternal.baseEnd ?? prevBase.length) : compBaseEnd, prevBase.length));
      basePrefix = prevBase.slice(0, pStart);
      baseSuffix = prevBase.slice(pEnd);
      if (lastCompositionUpdate) {
        prevPreeditDom = `${basePrefix}${lastCompositionUpdate}${baseSuffix}`;
      }
    } else if (lastCompositionUpdate) {
      prevPreeditDom = lastCompositionUpdate;
    }
    writeComposing(false);
    if (helper) {
      helper._isComposing = false;
      helper._compositionView?.classList?.remove('active');
    }
    resetBuffer({ force: true, clearDom: false, clearDraft: true });
    if (prevDom || prevBase || prevPreeditDom) {
      interruptedComposition = {
        domValue: prevDom,
        baseline: prevBase,
        basePrefix,
        baseSuffix,
        preeditDom: prevPreeditDom,
      };
    }
  };

  const prepareForFallbackPaste = () => {
    if (disposed || isDisposed()) return;
    if (!readComposing()) {
      flushPending();
      resetBuffer({ preserveInterrupted: true });
    } else {
      interruptCompositionForPaste();
      resetBuffer({ preserveInterrupted: true });
    }
    imeUntil = 0;
    imeText = '';
    imeSent = false;
  };

  const prepareBeforeXtermPaste = (event) => {
    if (disposed || isDisposed() || !hasXtermPasteHandler || !event?.clipboardData || event.defaultPrevented) {
      return;
    }
    if (!readComposing()) {
      flushPending();
    } else if (readClipboardPlainText(event) !== '') {
      interruptCompositionForPaste();
    }
    imeUntil = 0;
    imeText = '';
    imeSent = false;
  };

  const syncAfterPaste = (event, { allowPreventDefault = false } = {}) => {
    if (allowPreventDefault && hasXtermPasteHandler && event?.clipboardData && !event.defaultPrevented && typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    if (disposed || isDisposed()) return;
    if (readComposing()) {
      externalSelection = null;
      composingFromExternal = null;
      syncedValue = area.value || '';
      syncHelperPositions();
    } else {
      resetBuffer({ preserveInterrupted: true });
    }
  };

  const markExternalAreaState = () => {
    if (disposed || isDisposed()) return;
    if (readComposing()) {
      const prevBaseline = composingFromExternal ? composingFromExternal.baseline : syncedValue;
      const prevBaseStart = composingFromExternal ? composingFromExternal.baseStart : compBaseStart;
      const prevBaseEnd = composingFromExternal ? composingFromExternal.baseEnd : compBaseEnd;
      if (area.value === '') {
        composingFromExternal = {
          value: '',
          start: 0,
          end: 0,
          baseline: prevBaseline,
          baseStart: prevBaseStart,
          baseEnd: prevBaseEnd,
        };
        syncedValue = '';
        syncHelperPositions();
      } else {
        const len = area.value.length;
        const start = typeof area.selectionStart === 'number' ? Math.max(0, Math.min(area.selectionStart, len)) : 0;
        const end = typeof area.selectionEnd === 'number' ? Math.max(start, Math.min(area.selectionEnd, len)) : len;
        composingFromExternal = {
          value: area.value,
          start,
          end,
          baseline: prevBaseline,
          baseStart: prevBaseStart,
          baseEnd: prevBaseEnd,
        };
      }
      return;
    }
    if ((pendingFromComposition || helper?._isSendingComposition) && pendingCompositionCommit) {
      const committed = pendingCompositionCommit;
      const committedDraft = pendingCompositionValue;
      composingFromExternal = null;
      pendingCompositionCommit = '';
      pendingCompositionValue = '';
      pendingCompositionRaw = '';
      pendingCompositionCorrected = false;
      pendingInterruptedStale = null;
      explicitCompositionEnd = false;
      lastCompositionUpdate = '';
      compBaseStr = '';
      compBaseStart = 0;
      compBaseEnd = 0;
      lastCommittedValue = committedDraft;
      clearPendingFlush();
      if (helper) helper._isSendingComposition = false;
      syncedValue = committedDraft;
      syncHelperPositions();
      persistDraftForValue(committedDraft);
      imeSent = true;
      inDiffEmit = true;
      try {
        emitTerminalData(committed);
      } finally {
        inDiffEmit = false;
      }
    } else {
      const preservedCancelledBaseline = Boolean(
        composingFromExternal
        && composingFromExternal.baseline
        && !pendingCompositionCommit
        && pendingCompositionValue === composingFromExternal.baseline
      );
      const baselineDraft = preservedCancelledBaseline ? composingFromExternal.baseline : '';
      composingFromExternal = null;
      pendingCompositionCommit = '';
      pendingCompositionValue = '';
      pendingCompositionRaw = '';
      pendingCompositionCorrected = false;
      pendingInterruptedStale = null;
      explicitCompositionEnd = false;
      lastCompositionUpdate = '';
      compBaseStr = '';
      compBaseStart = 0;
      compBaseEnd = 0;
      clearPendingFlush();
      if (helper) helper._isSendingComposition = false;
      if (preservedCancelledBaseline) {
        lastCommittedValue = '';
        syncedValue = baselineDraft;
        syncHelperPositions();
        persistDraftForValue(baselineDraft);
      }
    }
    if (area.value === '') {
      if (syncedValue && syncedValue.trim() && syncedValue.length <= DRAFT_MAX_CHARS) {
        suspendedDraft = syncedValue;
        clearedByExternalEmpty = true;
      }
      if (syncedValue !== '' || externalSelection !== null) {
        resetBuffer({ clearDom: false, clearDraft: false });
      }
    } else {
      const len = area.value.length;
      const start = typeof area.selectionStart === 'number' ? Math.max(0, Math.min(area.selectionStart, len)) : 0;
      const end = typeof area.selectionEnd === 'number' ? Math.max(start, Math.min(area.selectionEnd, len)) : len;
      externalSelection = { value: area.value, start, end };
    }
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
      interruptedComposition = null;
      lastSettledComp = null;
      recentBeforeInsert = null;
      if (externalSelection && !readComposing()) {
        pendingInterruptedStale = null;
        explicitCompositionEnd = false;
        pendingCompositionCommit = '';
        pendingCompositionValue = '';
        pendingCompositionRaw = '';
        pendingCompositionCorrected = false;
        composingFromExternal = { ...externalSelection, baseline: '', baseStart: 0, baseEnd: 0 };
        externalSelection = null;
        clearPendingFlush();
        this._isSendingComposition = false;
        syncedValue = '';
        syncHelperPositions();
      } else if (pendingFlushTimer != null || this._isSendingComposition) {
        // Flush any previous commit whose setTimeout(0) hasn't run yet before
        // entering composing=true for the next word (while keeping pending state intact).
        const fromComp = pendingFromComposition || Boolean(this._isSendingComposition);
        clearPendingFlush();
        this._isSendingComposition = false;
        if (!readComposing()) flushTextareaDiff({ fromComposition: fromComp });
      }
      pendingInterruptedStale = null;
      explicitCompositionEnd = false;
      pendingCompositionCommit = '';
      pendingCompositionValue = '';
      pendingCompositionRaw = '';
      pendingCompositionCorrected = false;
      if (!readComposing() && area.value === '' && syncedValue !== '') {
        syncedValue = '';
      }
      lastCompositionUpdate = '';
      lastCommittedValue = '';
      if (composingFromExternal && !composingFromExternal.baseline) {
        compBaseStr = '';
        compBaseStart = 0;
        compBaseEnd = 0;
      } else {
        compBaseStr = syncedValue;
        const baseLen = syncedValue.length;
        compBaseStart = typeof area.selectionStart === 'number'
          ? Math.max(0, Math.min(area.selectionStart, baseLen))
          : baseLen;
        compBaseEnd = typeof area.selectionEnd === 'number'
          ? Math.max(compBaseStart, Math.min(area.selectionEnd, baseLen))
          : baseLen;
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
      lastCompositionUpdate = e?.data ?? '';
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
        if (e?.keyCode === 20 || e?.keyCode === 229 || e?.keyCode === 16 || e?.keyCode === 17 || e?.keyCode === 18
          || e?.keyCode === 91 || e?.keyCode === 92 || e?.keyCode === 93 || e?.key === 'Meta' || isPasteShortcut(e)) {
          return false;
        }
        this._finalizeComposition(false);
      } else if (this._isSendingComposition) {
        if (e?.keyCode === 20 || e?.keyCode === 229 || e?.keyCode === 16 || e?.keyCode === 17 || e?.keyCode === 18
          || e?.keyCode === 91 || e?.keyCode === 92 || e?.keyCode === 93 || e?.key === 'Meta') {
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
        resetBuffer({ preserveInterrupted: true });
        return false;
      }
      const isCompInput = e?.inputType === 'insertFromComposition' || e?.inputType === 'deleteCompositionText';
      const beforeInsert = recentBeforeInsert;
      recentBeforeInsert = null;
      const hasMatchingBeforeInput = Boolean(
        beforeInsert
        && e?.inputType === 'insertText'
        && beforeInsert.data === e.data
        && (Date.now() - beforeInsert.at) <= 50
      );
      if (interruptedComposition && isCompInput && matchesInterruptedComposition(interruptedComposition, area.value)) {
        clearPendingFlush();
        if (helper) helper._isSendingComposition = false;
        if (area.value !== syncedValue) {
          area.value = syncedValue;
          moveCaretToEnd();
        }
        syncHelperPositions();
        return false;
      }
      if (helper?._isSendingComposition) {
        const isExplicitEdit = Boolean(
          e?.inputType
          && e.inputType !== 'insertFromComposition'
          && e.inputType !== 'deleteCompositionText'
        );
        const isDuplicateInsertText = Boolean(
          e?.inputType === 'insertText'
          && !hasMatchingBeforeInput
          && imeText
          && e.data === imeText
          && (
            area.value === pendingCompositionValue
            || area.value === imeText
            || (Boolean(composingFromExternal) && area.value === composingFromExternal.value)
          )
        );
        const isCompositionFollowup = (
          isCompInput
          || isDuplicateInsertText
          || (!isExplicitEdit && (area.value === pendingCompositionValue || area.value === pendingCompositionRaw))
        );
        if (isCompositionFollowup) {
          if (
            e?.inputType === 'deleteCompositionText'
            && pendingCompositionValue
            && area.value !== pendingCompositionValue
          ) {
            area.value = pendingCompositionValue;
            moveCaretToEnd();
            pendingCompositionRaw = pendingCompositionValue;
            pendingCompositionCorrected = false;
          } else if (
            pendingInterruptedStale
            && pendingCompositionValue
            && (area.value === '' || pendingInterruptedStale.indexOf(area.value) !== -1)
          ) {
            area.value = pendingCompositionValue;
            moveCaretToEnd();
            pendingCompositionRaw = pendingCompositionValue;
            pendingCompositionCorrected = false;
          } else if (isDuplicateInsertText && pendingCompositionValue && area.value !== pendingCompositionValue) {
            area.value = pendingCompositionValue;
            moveCaretToEnd();
            pendingCompositionRaw = pendingCompositionValue;
            pendingCompositionCorrected = false;
          } else if (
            e?.inputType === 'insertFromComposition'
            && pendingCompositionValue
            && imeText
            && area.value === imeText
            && pendingCompositionValue !== imeText
            && pendingCompositionValue.endsWith(imeText)
          ) {
            pendingCompositionRaw = area.value;
            pendingCompositionCorrected = true;
          } else if (pendingCompositionCorrected && area.value === pendingCompositionValue) {
            pendingCompositionRaw = pendingCompositionValue;
            pendingCompositionCorrected = false;
          } else if (pendingCompositionCorrected && (e?.inputType === 'insertFromComposition' || isDuplicateInsertText) && area.value !== pendingCompositionRaw) {
            pendingCompositionRaw = area.value;
          }
          return false;
        }
        const rawBefore = pendingCompositionRaw;
        const settledVal = pendingCompositionValue;
        const settledDelta = pendingCompositionCommit;
        const wasCorrected = pendingCompositionCorrected;
        const preedit = lastCompositionUpdate;
        const extBefore = composingFromExternal;
        const prevInterruptedStale = pendingInterruptedStale;
        pendingInterruptedStale = null;
        explicitCompositionEnd = false;
        const baseStr = extBefore?.baseline || compBaseStr;
        const baseStart = Math.max(0, Math.min(extBefore?.baseline ? (extBefore.baseStart ?? baseStr.length) : compBaseStart, baseStr.length));
        const baseEnd = Math.max(baseStart, Math.min(extBefore?.baseline ? (extBefore.baseEnd ?? baseStr.length) : compBaseEnd, baseStr.length));
        const rawPrefixWithPreedit = `${baseStr.slice(0, baseStart)}${preedit}`;
        const preeditDomFull = preedit ? `${baseStr.slice(0, baseStart)}${preedit}${baseStr.slice(baseEnd)}` : '';

        composingFromExternal = null;
        pendingCompositionCommit = '';
        pendingCompositionValue = '';
        pendingCompositionRaw = '';
        pendingCompositionCorrected = false;
        lastCompositionUpdate = '';
        compBaseStr = '';
        compBaseStart = 0;
        compBaseEnd = 0;
        clearPendingFlush();
        helper._isSendingComposition = false;

        const beforeWasUncorrected = Boolean(
          hasMatchingBeforeInput
          && wasCorrected
          && beforeInsert.valueBefore === rawBefore
          && beforeInsert.valueBefore !== settledVal
        );
        const isDirectInsertOntoSettled = Boolean(
          !beforeWasUncorrected
          && e?.inputType === 'insertText'
          && typeof e.data === 'string'
          && e.data
          && area.value === `${settledVal}${e.data}`
        );
        const alreadySettled = Boolean(
          !beforeWasUncorrected
          && (
            isDirectInsertOntoSettled
            || (
              settledVal
              && area.value.startsWith(settledVal)
              && !(rawBefore.length > settledVal.length && area.value.startsWith(rawBefore))
            )
          )
        );
        if (wasCorrected && settledVal !== rawBefore && !alreadySettled) {
          if (rawBefore && area.value.startsWith(rawBefore) && area.value.length > rawBefore.length) {
            area.value = `${settledVal}${area.value.slice(rawBefore.length)}`;
            moveCaretToEnd();
          } else if (extBefore) {
            const extEdit = extractExternalEditPayload(extBefore, area.value, e);
            if (extEdit) {
              if (extBefore.baseline && typeof extBefore.baseEnd === 'number' && extBefore.baseEnd < extBefore.baseline.length) {
                const insPos = Math.max(0, Math.min((extBefore.baseStart ?? 0) + (imeText ? imeText.length : 0), settledVal.length));
                area.value = `${settledVal.slice(0, insPos)}${extEdit}${settledVal.slice(insPos)}`;
              } else {
                area.value = `${settledVal}${extEdit}`;
              }
              moveCaretToEnd();
            } else if (typeof e?.inputType === 'string' && e.inputType.startsWith('delete')) {
              area.value = e.inputType === 'deleteContentBackward' ? popLastGrapheme(settledVal) : settledVal;
              moveCaretToEnd();
            }
          } else if (preedit && area.value.startsWith(rawPrefixWithPreedit)) {
            const replacement = imeText || '';
            area.value = `${baseStr.slice(0, baseStart)}${replacement}${area.value.slice(rawPrefixWithPreedit.length)}`;
            moveCaretToEnd();
          }
        } else if (!alreadySettled && prevInterruptedStale) {
          for (let i = 0; i < prevInterruptedStale.length; i += 1) {
            const stale = prevInterruptedStale[i];
            if (stale && stale.length > settledVal.length && area.value.startsWith(stale) && area.value.length > stale.length) {
              area.value = `${settledVal}${area.value.slice(stale.length)}`;
              moveCaretToEnd();
              break;
            }
          }
        }
        syncedValue = settledVal;
        syncHelperPositions();
        persistDraftForValue(settledVal);
        lastCommittedValue = (settledDelta || imeText) ? settledVal : '';
        recordSettledComposition({
          kind: (settledDelta || imeText) ? 'commit' : 'cancel',
          text: imeText,
          settledValue: settledVal,
          baseline: baseStr,
          preeditDom: preeditDomFull,
          extDom: extBefore?.value || '',
          hadExternal: Boolean(extBefore),
          extraStaleDoms: prevInterruptedStale,
        });
        if (settledDelta) {
          if (imeText) imeSent = true;
          inDiffEmit = true;
          try {
            emitTerminalData(settledDelta);
          } finally {
            inDiffEmit = false;
          }
        }
      }
      if (this._keyPressHandled) {
        if (area.value !== syncedValue) {
          syncedValue = area.value;
          syncHelperPositions();
        }
        return false;
      }
      this._unprocessedDeadKey = false;
      if (externalSelection) {
        if (e?.inputType === 'insertFromComposition' || e?.inputType === 'deleteCompositionText') {
          if (area.value !== externalSelection.value) {
            resetBuffer();
          }
          return false;
        }
        const ext = externalSelection;
        const currentValue = area.value;
        clearPendingFlush();
        if (helper) helper._isSendingComposition = false;
        const payload = extractExternalEditPayload(ext, currentValue, e);
        resetBuffer();
        if (payload) {
          imeUntil = 0;
          imeText = '';
          imeSent = false;
          inDiffEmit = true;
          try {
            emitTerminalData(payload);
          } finally {
            inDiffEmit = false;
          }
          this.cancel?.(e);
          return true;
        }
        return false;
      }
      if (lastSettledComp) {
        const isPostTimerDupInsertText = Boolean(
          e?.inputType === 'insertText'
          && !hasMatchingBeforeInput
          && lastSettledComp.kind === 'commit'
          && lastSettledComp.imeText
          && e.data === lastSettledComp.imeText
          && (syncedValue === lastSettledComp.settledValue || clearedByExternalEmpty)
          && area.value !== `${lastSettledComp.settledValue}${e.data}`
          && (
            area.value === lastSettledComp.settledValue
            || area.value === lastSettledComp.imeText
            || (
              lastSettledComp.hadExternal
              && (
                area.value === lastSettledComp.extDom
                || (lastSettledComp.extDom && area.value === `${lastSettledComp.extDom}${lastSettledComp.imeText}`)
              )
            )
          )
        );
        if ((isCompInput && matchesSettledComposition(lastSettledComp, area.value, e)) || isPostTimerDupInsertText) {
          const targetValue = clearedByExternalEmpty
            ? (lastSettledComp.settledValue || '')
            : syncedValue;
          if (area.value !== targetValue) {
            area.value = targetValue;
            moveCaretToEnd();
          }
          syncedValue = area.value;
          syncHelperPositions();
          clearedByExternalEmpty = false;
          return false;
        }
      }
      if (
        e?.inputType === 'insertFromComposition'
        && imeSent
        && imeUntil > Date.now()
        && (
          (imeText && area.value === imeText)
          || (lastCommittedValue && area.value === lastCommittedValue)
          || (imeText && e?.data === imeText && area.value.endsWith(imeText))
        )
      ) {
        if (lastCommittedValue && area.value !== lastCommittedValue) {
          area.value = lastCommittedValue;
          moveCaretToEnd();
        }
        syncedValue = area.value;
        syncHelperPositions();
        clearedByExternalEmpty = false;
        return false;
      }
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
      if (!isModifierOrCopyKey(e) && e?.keyCode !== 229 && e?.key !== 'Process') {
        recentBeforeInsert = null;
      }
      if (externalSelection && !readComposing() && !helper?._isComposing && !isModifierOrCopyKey(e)) {
        resetBuffer();
      }
      if (!readComposing() && !helper?._isComposing && e?.keyCode !== 229 && e?.key !== 'Process') {
        if (!isModifierOrCopyKey(e)) clearedByExternalEmpty = false;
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

  if (core && typeof core.paste === 'function') {
    const origPaste = core.paste;
    const patchedPaste = function (data) {
      if (!disposed && !isDisposed()) {
        if (!readComposing()) {
          flushPending();
        } else if (typeof data === 'string' && data !== '') {
          interruptCompositionForPaste();
        }
        imeUntil = 0;
        imeText = '';
        imeSent = false;
      }
      const result = origPaste.call(this, data);
      if (!disposed && !isDisposed()) {
        if (readComposing()) {
          externalSelection = null;
          composingFromExternal = null;
          syncedValue = area.value || '';
          syncHelperPositions();
        } else {
          resetBuffer({ preserveInterrupted: true });
        }
      }
      return result;
    };
    core.paste = patchedPaste;
    patchedCleanups.push(() => {
      if (core.paste === patchedPaste) core.paste = origPaste;
    });
  }

  if (typeof core?._selectionService?.onLinuxMouseSelection === 'function') {
    const linuxSelDisp = core._selectionService.onLinuxMouseSelection(() => {
      markExternalAreaState();
    });
    if (linuxSelDisp && typeof linuxSelDisp.dispose === 'function') {
      patchedCleanups.push(() => linuxSelDisp.dispose());
    }
  }

  const onBlur = () => {
    if (!readComposing() && explicitCompositionEnd && (pendingFlushTimer != null || pendingFromComposition || helper?._isSendingComposition)) {
      if (area.value === '' && pendingCompositionValue) {
        area.value = pendingCompositionValue;
      }
      flushPending();
    }
    writeComposing(false);
    if (helper) {
      helper._isComposing = false;
      helper._compositionView?.classList?.remove('active');
    }
    const snapshot = syncedValue || (area.value && area.value === syncedValue ? area.value : '') || suspendedDraft;
    if (snapshot && snapshot.trim() && snapshot.length <= DRAFT_MAX_CHARS) {
      suspendedDraft = snapshot;
      persistDraftNow(snapshot);
    }
    imeUntil = 0;
    imeText = '';
    imeSent = false;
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

  const onPasteCapture = (event) => {
    prepareBeforeXtermPaste(event);
  };

  const onPaste = (event) => {
    syncAfterPaste(event, { allowPreventDefault: true });
  };

  const onStart = () => {
    interruptedComposition = null;
    lastSettledComp = null;
    recentBeforeInsert = null;
    if (!helper) {
      if (externalSelection && !readComposing()) {
        composingFromExternal = { ...externalSelection, baseline: '', baseStart: 0, baseEnd: 0 };
        externalSelection = null;
        clearPendingFlush();
        syncedValue = '';
        syncHelperPositions();
      } else {
        if (pendingFlushTimer != null) flushPending();
        if (!readComposing() && area.value === '' && syncedValue !== '') {
          syncedValue = '';
        }
      }
      pendingInterruptedStale = null;
      explicitCompositionEnd = false;
      pendingCompositionCommit = '';
      pendingCompositionValue = '';
      pendingCompositionRaw = '';
      pendingCompositionCorrected = false;
      lastCompositionUpdate = '';
      lastCommittedValue = '';
      if (composingFromExternal && !composingFromExternal.baseline) {
        compBaseStr = '';
        compBaseStart = 0;
        compBaseEnd = 0;
      } else {
        compBaseStr = syncedValue;
        const baseLen = syncedValue.length;
        compBaseStart = typeof area.selectionStart === 'number'
          ? Math.max(0, Math.min(area.selectionStart, baseLen))
          : baseLen;
        compBaseEnd = typeof area.selectionEnd === 'number'
          ? Math.max(compBaseStart, Math.min(area.selectionEnd, baseLen))
          : baseLen;
      }
      writeComposing(true);
    }
    imeSent = false;
    imeText = '';
    clearMobileLineBreak();
  };

  const onUpdate = (event) => {
    if (!helper) lastCompositionUpdate = event?.data || '';
  };

  const onEnd = (event) => {
    if (!helper) writeComposing(false);
    explicitCompositionEnd = true;
    imeText = event?.data || '';
    imeSent = false;
    if (interruptedComposition) {
      const ic = interruptedComposition;
      if (!imeText && matchesInterruptedComposition(ic, area.value)) {
        clearPendingFlush();
        if (helper) helper._isSendingComposition = false;
        if (area.value !== syncedValue) {
          area.value = syncedValue;
          moveCaretToEnd();
        }
        syncHelperPositions();
        imeUntil = 0;
        imeText = '';
        imeSent = false;
        deferredNewline?.onCompositionEnd?.();
        return;
      }
      const interruptedCommitDom = imeText && ic.baseline ? `${ic.basePrefix}${imeText}${ic.baseSuffix}` : '';
      const interruptedExtCommitDom = (imeText && ic.domValue && ic.domValue !== ic.baseline && ic.domValue !== ic.preeditDom)
        ? `${ic.domValue}${imeText}`
        : '';
      if (imeText) {
        const staleList = [];
        if (ic.domValue) staleList.push(ic.domValue);
        if (ic.preeditDom && staleList.indexOf(ic.preeditDom) === -1) staleList.push(ic.preeditDom);
        if (ic.baseline && staleList.indexOf(ic.baseline) === -1) staleList.push(ic.baseline);
        if (interruptedCommitDom && staleList.indexOf(interruptedCommitDom) === -1) staleList.push(interruptedCommitDom);
        if (interruptedExtCommitDom && staleList.indexOf(interruptedExtCommitDom) === -1) staleList.push(interruptedExtCommitDom);
        pendingInterruptedStale = staleList.length ? staleList : null;
        const isStaleCommitDom = (
          area.value === ''
          || area.value === syncedValue
          || (Boolean(ic.baseline) && area.value === ic.baseline)
          || (Boolean(ic.domValue) && area.value === ic.domValue)
          || (Boolean(ic.preeditDom) && area.value === ic.preeditDom)
          || (Boolean(interruptedCommitDom) && area.value === interruptedCommitDom)
          || (Boolean(interruptedExtCommitDom) && area.value === interruptedExtCommitDom)
        );
        interruptedComposition = null;
        if (isStaleCommitDom) {
          area.value = `${syncedValue}${imeText}`;
          moveCaretToEnd();
        }
      } else {
        interruptedComposition = null;
        pendingInterruptedStale = null;
      }
    }
    imeUntil = Date.now() + imeGuardMs;
    if (pendingFromComposition || helper?._isSendingComposition) {
      if (!imeText) {
        const commit = computeTextareaCommit(area.value, {
          fromComposition: true,
          compositionText: '',
          explicitCancel: true,
        });
        if (composingFromExternal?.baseline && commit.nextValue === composingFromExternal.baseline) {
          const prevExt = composingFromExternal;
          const prevPreedit = lastCompositionUpdate;
          const baseline = prevExt.baseline;
          const pStart = Math.max(0, Math.min(prevExt.baseStart ?? baseline.length, baseline.length));
          const pEnd = Math.max(pStart, Math.min(prevExt.baseEnd ?? baseline.length, baseline.length));
          const preeditDom = prevPreedit ? `${baseline.slice(0, pStart)}${prevPreedit}${baseline.slice(pEnd)}` : '';
          composingFromExternal = null;
          lastCompositionUpdate = '';
          lastCommittedValue = '';
          compBaseStr = '';
          compBaseStart = 0;
          compBaseEnd = 0;
          pendingCompositionRaw = '';
          pendingCompositionCorrected = false;
          clearPendingFlush();
          if (helper) helper._isSendingComposition = false;
          if (area.value !== baseline) area.value = baseline;
          syncedValue = baseline;
          moveCaretToEnd();
          syncHelperPositions();
          persistDraftForValue(baseline);
          recordSettledComposition({
            kind: 'cancel',
            text: '',
            settledValue: baseline,
            baseline,
            preeditDom,
            extDom: prevExt.value || '',
            hadExternal: true,
          });
          pendingCompositionCommit = '';
          pendingCompositionValue = '';
        } else if (composingFromExternal && commit.resetOnly) {
          const prevExt = composingFromExternal;
          const prevPreedit = lastCompositionUpdate;
          resetBuffer({ clearDraft: false });
          recordSettledComposition({
            kind: 'cancel',
            text: '',
            settledValue: '',
            baseline: '',
            preeditDom: prevPreedit || '',
            extDom: prevExt.value || '',
            hadExternal: true,
          });
          pendingCompositionCommit = '';
          pendingCompositionValue = '';
          pendingCompositionRaw = '';
          pendingCompositionCorrected = false;
        } else {
          pendingCompositionCommit = '';
          pendingCompositionValue = commit.resetOnly ? '' : commit.nextValue;
          pendingCompositionRaw = area.value;
          pendingCompositionCorrected = Boolean(commit.correctedDom);
        }
      } else {
        const commit = computeTextareaCommit(area.value, { fromComposition: true, compositionText: imeText });
        pendingCompositionCommit = commit.delta;
        pendingCompositionValue = commit.resetOnly ? '' : commit.nextValue;
        pendingCompositionRaw = area.value;
        pendingCompositionCorrected = Boolean(commit.correctedDom);
      }
    } else {
      pendingCompositionCommit = '';
      pendingCompositionValue = '';
      pendingCompositionRaw = '';
      pendingCompositionCorrected = false;
    }
    deferredNewline?.onCompositionEnd?.();
  };

  const onBeforeInput = (event) => {
    if (!readComposing() && !event?.isComposing && event?.inputType === 'insertText' && typeof event.data === 'string' && event.data) {
      recentBeforeInsert = { data: event.data, valueBefore: area.value, at: Date.now() };
    }
    if (!isMobile() || readComposing() || event?.isComposing) return;
    const inputType = event?.inputType || '';
    const isLineBreak = LINE_BREAK_INPUT_TYPES.has(inputType)
      || (inputType === 'insertText' && event?.data === '\n');

    if (isLineBreak) {
      if (event.cancelable) {
        event.preventDefault();
        if (!shouldSuppressData('\r')) {
          if (externalSelection) resetBuffer();
          clearPendingFlush();
          if (helper) helper._isSendingComposition = false;
          flushTextareaDiff({ fromComposition: false });
          sendInput('\r');
          resetBuffer();
        }
        return;
      }
      if (externalSelection) resetBuffer();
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
      if (clearedByExternalEmpty) {
        clearedByExternalEmpty = false;
        if (restoreDraftBeforeFocus()) return;
      }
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

  const onElementPasteCapture = (event) => {
    if (isEditableChildEventInsideTermEl(event)) {
      const target = event?.target;
      if (target && target !== area && target !== termEl && event?.bubbles !== false) {
        const stopHost = target.nodeType === 1 ? target : target.parentElement;
        if (stopHost && typeof stopHost.addEventListener === 'function') {
          const cleanupStop = () => {
            stopHost.removeEventListener?.('paste', onStop);
          };
          const onStop = (ev) => {
            if (ev === event) {
              ev.stopPropagation();
              cleanupStop();
            }
          };
          stopHost.addEventListener('paste', onStop);
          if (typeof globalObj.queueMicrotask === 'function') {
            globalObj.queueMicrotask(cleanupStop);
          } else if (typeof globalObj.setTimeout === 'function') {
            globalObj.setTimeout(cleanupStop, 0);
          }
        }
      }
      return;
    }
    prepareBeforeXtermPaste(event);
  };
  const onElementPaste = (event) => {
    if (isEditableChildEventInsideTermEl(event)) return;
    syncAfterPaste(event, { allowPreventDefault: true });
  };
  const onElementContextMenu = () => {
    markExternalAreaState();
  };
  const onElementMouseDown = (event) => {
    if (event?.button === 2) markExternalAreaState();
  };

  area.addEventListener('blur', onBlur);
  area.addEventListener('focus', onFocus);
  area.addEventListener('paste', onPasteCapture, true);
  area.addEventListener('paste', onPaste);
  area.addEventListener('compositionstart', onStart);
  area.addEventListener('compositionupdate', onUpdate);
  area.addEventListener('compositionend', onEnd);
  area.addEventListener('beforeinput', onBeforeInput);
  area.addEventListener('keydown', onKeyDown, true);
  if (hasTermEl) {
    termEl.addEventListener('paste', onElementPasteCapture, true);
    termEl.addEventListener('paste', onElementPaste);
    termEl.addEventListener('contextmenu', onElementContextMenu);
    termEl.addEventListener('mousedown', onElementMouseDown);
  }
  doc?.addEventListener?.('visibilitychange', onVisibilityChange);
  globalObj.addEventListener?.('pagehide', onPageHide);

  return {
    isComposing: readComposing,
    normalizeInputData,
    shouldSuppressData,
    restoreDraftBeforeFocus,
    interruptForPaste: prepareForFallbackPaste,
    flushPending,
    resetBuffer,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      interruptedComposition = null;
      pendingInterruptedStale = null;
      explicitCompositionEnd = false;
      lastSettledComp = null;
      recentBeforeInsert = null;
      const hadPending = Boolean(
        readComposing()
        || helper?._isComposing
        || pendingFlushTimer != null
        || helper?._isSendingComposition
      );
      if (hadPending && area.value !== syncedValue) {
        area.value = syncedValue;
      }
      if (hadPending || externalSelection || composingFromExternal) {
        moveCaretToEnd();
        syncHelperPositions();
      }
      clearPendingFlush();
      clearMobileLineBreak();
      clearPersistTimer();
      clearDirectBackspaceTask();
      area.removeEventListener('blur', onBlur);
      area.removeEventListener('focus', onFocus);
      area.removeEventListener('paste', onPasteCapture, true);
      area.removeEventListener('paste', onPaste);
      area.removeEventListener('compositionstart', onStart);
      area.removeEventListener('compositionupdate', onUpdate);
      area.removeEventListener('compositionend', onEnd);
      area.removeEventListener('beforeinput', onBeforeInput);
      area.removeEventListener('keydown', onKeyDown, true);
      if (hasTermEl) {
        termEl.removeEventListener('paste', onElementPasteCapture, true);
        termEl.removeEventListener('paste', onElementPaste);
        termEl.removeEventListener('contextmenu', onElementContextMenu);
        termEl.removeEventListener('mousedown', onElementMouseDown);
      }
      doc?.removeEventListener?.('visibilitychange', onVisibilityChange);
      globalObj.removeEventListener?.('pagehide', onPageHide);
      writeComposing(false);
      if (helper) {
        helper._isComposing = false;
        helper._isSendingComposition = false;
        helper._compositionView?.classList?.remove('active');
      }
      for (let i = patchedCleanups.length - 1; i >= 0; i -= 1) {
        patchedCleanups[i]();
      }
      patchedCleanups.length = 0;
    },
  };
}
