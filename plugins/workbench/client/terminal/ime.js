// Unified terminal IME composition and textarea diff controller.
// Replaces xterm.js CompositionHelper's substring-replace/whole-value-reemit
// heuristic with a single grapheme-prefix diff against a synced shadow value,
// and coordinates mobile beforeinput line-break, replacement, and backspace flows.

const GRAPHEME_SEGMENTER = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

const LINE_BREAK_INPUT_TYPES = new Set(['insertLineBreak', 'insertParagraph']);
const BACKWARD_DELETE_INPUT_TYPES = new Set([
  'deleteContentBackward',
  'deleteWordBackward',
  'deleteSoftLineBackward',
]);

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
  let resetGen = 0;
  let pendingFlushTimer = null;
  let pendingFromComposition = false;
  let inDiffEmit = false;
  let imeUntil = 0;
  let imeText = '';
  let imeSent = false;
  let mobileLineBreakUntil = 0;
  let mobileLineBreakTimer = null;
  let lastDirectBackspaceAt = 0;
  let disposed = false;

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

  const resetBuffer = ({ force = false, clearDom = true } = {}) => {
    if (!force && readComposing()) return;
    clearPendingFlush();
    clearMobileLineBreak();
    resetGen += 1;
    syncedValue = '';
    if (clearDom && area.value !== '') {
      area.value = '';
    }
    if (helper) {
      helper._isSendingComposition = false;
      syncHelperPositions();
    }
  };

  const flushTextareaDiff = ({ fromComposition = false } = {}) => {
    if (disposed || isDisposed() || readComposing()) return '';
    const currentValue = area.value;
    const delta = diffTextareaValue(syncedValue, currentValue);
    syncedValue = currentValue;
    syncHelperPositions();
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
      const result = origKeyDown.call(this, e);
      if (!readComposing() && !helper?._isComposing && e?.keyCode !== 229 && e?.key !== 'Process') {
        if ((e?.key === 'Backspace' || e?.keyCode === 8) && (e?.defaultPrevented || result === false)) {
          lastDirectBackspaceAt = Date.now();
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
    resetBuffer({ force: true });
  };

  const onFocus = () => {
    if (!readComposing() && area.value === '' && syncedValue !== '') {
      syncedValue = '';
      syncHelperPositions();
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

    if (
      BACKWARD_DELETE_INPUT_TYPES.has(inputType)
      && area.value === ''
      && syncedValue === ''
      && Date.now() - lastDirectBackspaceAt > 50
    ) {
      if (event.cancelable) event.preventDefault();
      clearPendingFlush();
      sendInput('\x7f');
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

  area.addEventListener('blur', onBlur);
  area.addEventListener('focus', onFocus);
  area.addEventListener('paste', onPaste);
  area.addEventListener('compositionstart', onStart);
  area.addEventListener('compositionend', onEnd);
  area.addEventListener('beforeinput', onBeforeInput);
  area.addEventListener('keydown', onKeyDown, true);

  return {
    isComposing: readComposing,
    normalizeInputData,
    shouldSuppressData,
    flushPending,
    resetBuffer,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      clearPendingFlush();
      clearMobileLineBreak();
      area.removeEventListener('blur', onBlur);
      area.removeEventListener('focus', onFocus);
      area.removeEventListener('paste', onPaste);
      area.removeEventListener('compositionstart', onStart);
      area.removeEventListener('compositionend', onEnd);
      area.removeEventListener('beforeinput', onBeforeInput);
      area.removeEventListener('keydown', onKeyDown, true);
      for (let i = patchedCleanups.length - 1; i >= 0; i -= 1) {
        patchedCleanups[i]();
      }
      patchedCleanups.length = 0;
    },
  };
}
