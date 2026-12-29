/* global Terminal, FitAddon, WebglAddon, Theme, Auth, api, state, navigate, escapeHtml, renderPaneLayout, renderPanePills, updatePanePills, _promptSetActivePaneLabel, FilePreview, LinkDetect */

// === Clipboard Helper ===

function _postNativeClipboard(text) {
  try {
    var handlers = window.webkit && window.webkit.messageHandlers;
    // tmuxPanelClipboard: a native app from before the rename.
    var handler = handlers && (handlers.anymuxClipboard || handlers.tmuxPanelClipboard);
    if (!handler || typeof handler.postMessage !== 'function') return false;
    handler.postMessage({ text: String(text) });
    return true;
  } catch (_err) {
    return false;
  }
}

function _execCommandCopy(text) {
  var ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  var ok = false;
  try { ok = document.execCommand('copy'); } catch (_e) { ok = false; }
  document.body.removeChild(ta);
  return ok;
}

function _copyToClipboard(text, opts) {
  opts = opts || {};
  var silent = opts.silent;
  var n = text ? text.length : 0;
  function ok() { if (!silent) _showToast('已复制 ' + n + ' 字符'); }
  function fail(reason) { if (!silent) _showToast('复制失败' + (reason ? ' (' + reason + ')' : '')); }

  // WKWebView rejects async Clipboard API writes (notably tmux OSC 52) once
  // the original user gesture is gone. The macOS shell exposes a same-origin
  // native bridge that writes NSPasteboard directly; browsers stay on the
  // standard Clipboard API and execCommand fallback below.
  if (_postNativeClipboard(text)) {
    ok();
    return;
  }

  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(ok).catch(function (err) {
      // Async context lost user activation, or permission denied.
      // Fall back to execCommand (may also fail without gesture, but try).
      if (_execCommandCopy(text)) ok();
      else fail(err && err.name);
    });
    return;
  }
  if (_execCommandCopy(text)) ok();
  else fail();
}

// === Toast Notification ===

function _showToast(message, duration) {
  duration = duration || 2000;
  var existing = document.querySelector('.upload-toast');
  if (existing) existing.remove();

  var toast = document.createElement('div');
  toast.className = 'upload-toast';
  toast.textContent = message;
  document.body.appendChild(toast);

  requestAnimationFrame(function () {
    toast.classList.add('show');
  });

  setTimeout(function () {
    toast.classList.remove('show');
    setTimeout(function () { toast.remove(); }, 300);
  }, duration);
}

// === FAB Tool Panel ===

function _sendTermData(data) {
  if (terminalState.ws && !terminalState.ws._ended && terminalState.ws.readyState === WebSocket.OPEN) {
    terminalState.ws.send(JSON.stringify({ type: 'input', data: data }));
    if (terminalState.term && terminalState.term._imeController) {
      terminalState.term._imeController.resetBuffer();
    }
  }
}

function _prepareLegacyTerminalFocus(term, opts) {
  if (!term) return;
  if (window.MobileUI && typeof window.MobileUI.prepareTerminalFocus === 'function') {
    window.MobileUI.prepareTerminalFocus(term, opts);
    return;
  }
  var blurIfStale = !opts || opts.blurIfStale !== false;
  var ta = term.textarea;
  if (ta) {
    if (blurIfStale && document.activeElement === ta && !document.documentElement.classList.contains('mobile-keyboard-open')) {
      try { ta.blur(); } catch (_e) { /* ignore */ }
    }
    if (typeof ta.removeAttribute === 'function') ta.removeAttribute('inputmode');
  }
  if (term._imeController && term._imeController.restoreDraftBeforeFocus) {
    term._imeController.restoreDraftBeforeFocus();
  }
}

function _focusLegacyTerminal(term, opts) {
  if (!term) return;
  _prepareLegacyTerminalFocus(term, opts);
  try { term.focus(); } catch (_e) { /* ignore */ }
}


function _createFabPanel(container) {
  var STICKY_DOUBLE_TAP_MS = 350;
  var SMART_STEP_MS = 120;
  var HOLD_DELAY_MS = 300;
  var HOLD_REPEAT_MS = 70;
  var FLICK_UP_PX = -18;
  var SWIPE_CANCEL_PX = 10;

  var activeTimeouts = new Set();
  var activeIntervals = new Set();
  var repeatStops = [];
  var pasteOverlayEl = null;
  var pasteKeyHandler = null;
  var flickPreviewEl = null;

  function addTimeout(fn, delay) {
    var id = setTimeout(function () {
      activeTimeouts.delete(id);
      fn();
    }, delay);
    activeTimeouts.add(id);
    return id;
  }

  function clearAllTimers() {
    activeTimeouts.forEach(function (id) { clearTimeout(id); });
    activeTimeouts.clear();
    activeIntervals.forEach(function (id) { clearInterval(id); });
    activeIntervals.clear();
  }

  function getActiveServerId() {
    if (typeof TerminalTarget !== 'undefined' && TerminalTarget.serverId) return TerminalTarget.serverId;
    if (typeof Api !== 'undefined' && typeof Api.activeServerId === 'function') return Api.activeServerId();
    return 'local';
  }

  function getCurrentPaneKey() {
    if (typeof state === 'undefined' || !state || !state.currentPane) return '';
    return getActiveServerId() + ':' + state.currentPane;
  }

  function getCurrentPaneRecord() {
    if (typeof state === 'undefined' || !state || !state.panes) return null;
    for (var i = 0; i < state.panes.length; i++) {
      if (state.panes[i] && state.panes[i].id === state.currentPane) return state.panes[i];
    }
    return null;
  }

  function getPaneModes() {
    var t = terminalState.term;
    var modes = t && t.modes;
    return {
      applicationCursorKeysMode: Boolean(modes && modes.applicationCursorKeysMode),
      kittyKeyboardFlags: 0,
      modifyOtherKeys: 0,
    };
  }

  function encodeForModes(bytes) {
    var modes = getPaneModes();
    if (bytes === '\x1b[13;2u') {
      if (modes.kittyKeyboardFlags > 0) return '\x1b[13;2u';
      return modes.modifyOtherKeys > 0 ? '\x1b[27;2;13~' : '\x1b\r';
    }
    if (bytes === '\x1b[13;3u') {
      if (modes.kittyKeyboardFlags > 0) return '\x1b[13;3u';
      return modes.modifyOtherKeys > 0 ? '\x1b[27;3;13~' : '\x1b\r';
    }
    if (bytes === '\x1b[13;5u') {
      return modes.kittyKeyboardFlags > 0 ? '\x1b[13;5u' : '\r';
    }
    if (modes.applicationCursorKeysMode && modes.kittyKeyboardFlags === 0) {
      var m = /^\x1b\[([ABCDHF])$/.exec(bytes);
      if (m) return '\x1bO' + m[1];
    }
    return bytes;
  }

  var stickyModifiers = { ctrl: 'off', alt: 'off', shift: 'off' };
  var lastModTap = { ctrl: 0, alt: 0, shift: 0 };
  var modButtons = { ctrl: null, alt: null, shift: null };

  function getStickyModifiers() {
    return { ctrl: stickyModifiers.ctrl, alt: stickyModifiers.alt, shift: stickyModifiers.shift };
  }

  function syncModifierButtons() {
    ['ctrl', 'alt', 'shift'].forEach(function (name) {
      var btn = modButtons[name];
      if (!btn) return;
      var mode = stickyModifiers[name];
      var active = mode !== 'off';
      btn.classList.toggle('is-active', active);
      btn.classList.toggle('is-locked', mode === 'locked');
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function setStickyModifierState(name, nextMode) {
    if (!(name in stickyModifiers)) return;
    if (stickyModifiers[name] === nextMode) return;
    stickyModifiers[name] = nextMode;
    syncModifierButtons();
    if (fabDrawerApi && typeof fabDrawerApi.syncStickyModifiers === 'function') {
      fabDrawerApi.syncStickyModifiers(getStickyModifiers());
    }
  }

  function toggleModifier(name, explicitMode) {
    if (!(name in stickyModifiers)) return stickyModifiers[name];
    if (explicitMode === 'off' || explicitMode === 'once' || explicitMode === 'locked') {
      setStickyModifierState(name, explicitMode);
      return explicitMode;
    }
    if (typeof explicitMode === 'boolean') {
      var nextBoolMode = explicitMode ? 'once' : 'off';
      setStickyModifierState(name, nextBoolMode);
      return nextBoolMode;
    }
    var now = Date.now();
    var isDoubleTap = now - lastModTap[name] <= STICKY_DOUBLE_TAP_MS;
    lastModTap[name] = isDoubleTap ? 0 : now;
    var nextMode = isDoubleTap ? 'locked' : (stickyModifiers[name] === 'off' ? 'once' : 'off');
    setStickyModifierState(name, nextMode);
    return nextMode;
  }

  function hasActiveSticky() {
    return stickyModifiers.ctrl !== 'off' || stickyModifiers.alt !== 'off' || stickyModifiers.shift !== 'off';
  }

  function consumeOnceModifiers() {
    var changed = false;
    ['ctrl', 'alt', 'shift'].forEach(function (name) {
      if (stickyModifiers[name] === 'once') {
        stickyModifiers[name] = 'off';
        changed = true;
      }
    });
    if (changed) {
      syncModifierButtons();
      if (fabDrawerApi && typeof fabDrawerApi.syncStickyModifiers === 'function') {
        fabDrawerApi.syncStickyModifiers(getStickyModifiers());
      }
    }
  }

  function applyStickyToKey(data) {
    if (!data || !hasActiveSticky()) return { data: encodeForModes(data), consumed: false };
    var hasCtrl = stickyModifiers.ctrl !== 'off';
    var hasAlt = stickyModifiers.alt !== 'off';
    var hasShift = stickyModifiers.shift !== 'off';

    if (data === '\t') {
      if (hasShift && !hasCtrl && !hasAlt) return { data: '\x1b[Z', consumed: true };
      if (hasAlt && !hasCtrl) return { data: '\x1b\t', consumed: true };
      return { data: data, consumed: false };
    }
    if (data === '\r') {
      if (hasCtrl) return { data: encodeForModes('\x1b[13;5u'), consumed: true };
      if (hasAlt) return { data: encodeForModes('\x1b[13;3u'), consumed: true };
      if (hasShift) return { data: encodeForModes('\x1b[13;2u'), consumed: true };
    }
    if (data.length === 1) {
      var code = data.charCodeAt(0);
      if (code < 32) return { data: data, consumed: false };
      var ch = data;
      if (hasCtrl) {
        if (ch === ' ') ch = '\x00';
        else if (ch === '/' || ch === '_') ch = '\x1f';
        else if (ch === '?') ch = '\x7f';
        else if (ch === '[') ch = '\x1b';
        else if (ch === '\\') ch = '\x1c';
        else if (ch === ']') ch = '\x1d';
        else if (ch === '^') ch = '\x1e';
        else {
          if (hasShift && ch >= 'a' && ch <= 'z') ch = ch.toUpperCase();
          var c = ch.charCodeAt(0);
          if ((c >= 64 && c <= 95) || (c >= 97 && c <= 122)) ch = String.fromCharCode(c & 0x1f);
        }
      } else if (hasShift && ch >= 'a' && ch <= 'z') {
        ch = ch.toUpperCase();
      }
      return { data: encodeForModes(hasAlt ? ('\x1b' + ch) : ch), consumed: true };
    }
    var cursorMatch = /^\x1b(?:\[|O)([ABCDHF])$/.exec(data);
    if (cursorMatch) {
      var mod = 1 + (hasShift ? 1 : 0) + (hasAlt ? 2 : 0) + (hasCtrl ? 4 : 0);
      if (mod > 1) return { data: '\x1b[1;' + mod + cursorMatch[1], consumed: true };
    }
    return { data: encodeForModes(data), consumed: false };
  }

  function sendKeyData(seq, opts) {
    if (!seq) return;
    if (opts && opts.raw) {
      _sendTermData(opts.modeAware ? encodeForModes(seq) : seq);
      return;
    }
    var applied = applyStickyToKey(seq);
    if (applied.consumed) consumeOnceModifiers();
    _sendTermData(applied.data);
  }

  function sendKeyWrites(writes) {
    if (!Array.isArray(writes) || !writes.length) return;
    _sendTermData(writes[0]);
    for (var i = 1; i < writes.length; i++) {
      (function (chunk, idx) {
        addTimeout(function () { _sendTermData(chunk); }, idx * SMART_STEP_MS);
      })(writes[i], i);
    }
  }

  // -- File input for upload --
  var fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.tabIndex = -1;
  fileInput.setAttribute('aria-hidden', 'true');
  fileInput.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
  container.appendChild(fileInput);
  var uploadEnabled = typeof PanelSlots === 'undefined' || typeof Api === 'undefined' || PanelSlots.hasPlugin('upload', Api.activeServerId());
  var keypadEnabled = typeof PanelSlots === 'undefined' || typeof Api === 'undefined' || PanelSlots.hasPlugin('keypad', Api.activeServerId());
  function openFilePicker() {
    if (fileInput.value) {
      try { fileInput.value = ''; } catch (_e) { /* ignore */ }
    }
    fileInput.click();
  }

  fileInput.addEventListener('change', function () {
    var files = Array.prototype.slice.call(fileInput.files || []);
    try { fileInput.value = ''; } catch (_e) { /* ignore */ }
    if (!files.length) return;
    toggleDrawer(false);
    if (typeof TerminalTarget !== 'undefined' && typeof TerminalTarget.hasNode === 'function' && !TerminalTarget.hasNode()) {
      if (typeof _showToast === 'function') _showToast('该服务器未安装面板服务，暂不支持上传');
      return;
    }
    var kind = files.every(function (file) {
      return /^image\//i.test(file.type || '') || /\.(?:png|jpe?g|gif|webp|heic|heif|bmp|avif|tiff?)$/i.test(file.name || '');
    }) ? 'image' : 'file';
    var targetEl = (terminalState.term && terminalState.term.element) || terminalState.termContainer || container;
    if (window.TerminalUpload && window.TerminalUpload.submit && window.TerminalUpload.submit(targetEl, files, kind)) {
      return;
    }
    if (fabEl) fabEl.classList.add('uploading');
    Promise.all(files.map(function (file) {
      var formData = new FormData();
      formData.append('file', file);
      return fetch(Api.activeUrl('/api/upload'), {
        method: 'POST',
        headers: Auth.headers(),
        body: formData,
      })
        .then(function (res) {
          if (!res.ok) return res.json().then(function (j) { throw new Error(j.error || '上传失败'); });
          return res.json();
        })
        .then(function (result) { return result.data.nativePath || result.data.path; });
    }))
      .then(function (paths) {
        var joined = paths.join(' ');
        if (typeof _copyToClipboard === 'function') _copyToClipboard(joined);
        if (typeof _showToast === 'function') _showToast('路径已复制: ' + joined);
      })
      .catch(function (err) {
        if (typeof _showToast === 'function') _showToast('上传失败: ' + err.message, 3000);
      })
      .finally(function () {
        if (fabEl) fabEl.classList.remove('uploading');
      });
  });

  function pasteToTerminal(text) {
    if (!text) return false;
    var ws = terminalState.ws;
    if (!ws || ws._ended || ws.readyState !== WebSocket.OPEN) {
      if (typeof _showToast === 'function') _showToast('终端尚未连接，内容未发送');
      return false;
    }
    var term = terminalState.term;
    if (term && typeof term.paste === 'function' && !(term.options && term.options.disableStdin)) {
      term.paste(text);
      if (term._imeController) term._imeController.resetBuffer();
    } else {
      if (term && term._imeController && typeof term._imeController.interruptForPaste === 'function') {
        term._imeController.interruptForPaste();
      }
      _sendTermData(text);
    }
    return true;
  }

  function closePasteSheet() {
    if (pasteKeyHandler) {
      document.removeEventListener('keydown', pasteKeyHandler, true);
      pasteKeyHandler = null;
    }
    if (pasteOverlayEl && pasteOverlayEl.parentNode) {
      pasteOverlayEl.parentNode.removeChild(pasteOverlayEl);
    }
    pasteOverlayEl = null;
  }

  function openPasteSheet() {
    if (pasteOverlayEl && pasteOverlayEl.isConnected) {
      var existingTa = pasteOverlayEl.querySelector('.mobile-paste-textarea');
      if (existingTa) existingTa.focus();
      return;
    }
    closePasteSheet();
    var overlay = document.createElement('div');
    overlay.className = 'mobile-paste-overlay';
    overlay.setAttribute('role', 'presentation');
    overlay.innerHTML =
      '<div class="mobile-paste-sheet" role="dialog" aria-modal="true" aria-label="粘贴内容到终端">' +
      '<div class="mobile-paste-head"><strong>粘贴到终端</strong>' +
      '<button type="button" class="mobile-paste-close" aria-label="关闭粘贴面板">&times;</button></div>' +
      '<div class="mobile-paste-body">' +
      '<textarea class="mobile-paste-textarea" rows="4" placeholder="长按此处粘贴内容…"></textarea></div>' +
      '<div class="mobile-paste-actions">' +
      '<button type="button" class="mobile-paste-cancel">取消</button>' +
      '<button type="button" class="mobile-paste-send">发送</button></div></div>';
    var ta = overlay.querySelector('.mobile-paste-textarea');
    overlay.querySelector('.mobile-paste-close').addEventListener('click', closePasteSheet);
    overlay.querySelector('.mobile-paste-cancel').addEventListener('click', closePasteSheet);
    overlay.querySelector('.mobile-paste-send').addEventListener('click', function () {
      var val = ta.value;
      if (val) pasteToTerminal(val);
      closePasteSheet();
    });
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) closePasteSheet();
    });
    pasteKeyHandler = function (e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closePasteSheet();
      }
    };
    document.addEventListener('keydown', pasteKeyHandler, true);
    document.body.appendChild(overlay);
    pasteOverlayEl = overlay;
    ta.focus();
  }

  function triggerPaste() {
    var clip = navigator && navigator.clipboard;
    if (clip && typeof clip.read === 'function' && uploadEnabled) {
      clip.read().then(function (items) {
        if (Array.isArray(items) && items.length) {
          var images = [];
          var textItem = null;
          for (var i = 0; i < items.length; i++) {
            var types = items[i] && items[i].types;
            if (!types) continue;
            var imgType = null;
            for (var ti = 0; ti < types.length; ti++) {
              if (/^image\//i.test(types[ti])) { imgType = types[ti]; break; }
            }
            if (imgType) {
              images.push({ item: items[i], type: imgType });
            } else if (!textItem && types.indexOf('text/plain') >= 0) {
              textItem = items[i];
            }
          }
          if (images.length) {
            return Promise.all(images.map(function (entry) {
              return entry.item.getType(entry.type).then(function (blob) {
                var ext = entry.type.split('/')[1] ? entry.type.split('/')[1].replace(/[^a-z0-9]/gi, '') : 'png';
                return typeof File === 'function'
                  ? new File([blob], 'clipboard.' + (ext || 'png'), { type: entry.type })
                  : blob;
              });
            })).then(function (files) {
              var targetEl = (terminalState.term && terminalState.term.element) || terminalState.termContainer || container;
              if (window.TerminalUpload && window.TerminalUpload.submit) {
                window.TerminalUpload.submit(targetEl, files, 'image');
              }
            });
          }
          if (textItem) {
            return textItem.getType('text/plain').then(function (blob) { return blob.text(); }).then(function (txt) {
              if (txt) pasteToTerminal(txt);
              else openPasteSheet();
            });
          }
        }
        return Promise.reject(new Error('empty'));
      }).catch(function () {
        if (clip && typeof clip.readText === 'function') {
          clip.readText().then(function (txt) {
            if (txt) pasteToTerminal(txt);
            else openPasteSheet();
          }).catch(openPasteSheet);
        } else {
          openPasteSheet();
        }
      });
      return;
    }
    if (clip && typeof clip.readText === 'function') {
      clip.readText().then(function (txt) {
        if (txt) pasteToTerminal(txt);
        else openPasteSheet();
      }).catch(openPasteSheet);
      return;
    }
    openPasteSheet();
  }

  function showFlickPreview(btn, label) {
    if (!label) return;
    if (!flickPreviewEl) {
      flickPreviewEl = document.createElement('div');
      flickPreviewEl.className = 'mobile-flick-preview';
      flickPreviewEl.setAttribute('aria-hidden', 'true');
      controlsEl.appendChild(flickPreviewEl);
    }
    flickPreviewEl.textContent = label;
    var rect = btn.getBoundingClientRect ? btn.getBoundingClientRect() : { left: 0, top: 0, width: 44 };
    var cx = Math.max(28, Math.min((window.innerWidth || 390) - 28, (rect.left || 0) + (rect.width || 44) / 2));
    var top = Math.max(36, (rect.top || 48) - 8);
    flickPreviewEl.style.left = cx + 'px';
    flickPreviewEl.style.top = top + 'px';
    flickPreviewEl.classList.add('show');
  }

  function hideFlickPreview() {
    if (flickPreviewEl) flickPreviewEl.classList.remove('show');
  }

  // The input deck stays in the layout, so no terminal cells sit behind a FAB.
  var controlsEl = document.createElement('div');
  controlsEl.className = 'mobile-terminal-controls';
  controlsEl.setAttribute('role', 'toolbar');
  controlsEl.setAttribute('aria-label', '终端输入');

  var TOOL_GRID_SVG = '<svg class="wb-tool-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/></svg>';

  var fabEl = null;
  if (keypadEnabled) {
    fabEl = document.createElement('button');
    fabEl.type = 'button';
    fabEl.tabIndex = -1;
    fabEl.className = 'fab-tool';
    fabEl.setAttribute('aria-label', '打开终端工具');
    fabEl.setAttribute('aria-expanded', 'false');
    fabEl.setAttribute('aria-controls', 'terminal-key-drawer');
    fabEl.innerHTML =
      '<span class="wb-tool-icon-slot" aria-hidden="true">' + TOOL_GRID_SVG + '</span>' +
      '<span class="wb-tool-dot" aria-hidden="true"></span>';
    fabEl.addEventListener('mousedown', function (e) { e.preventDefault(); });
    fabEl.addEventListener('click', function () { toggleDrawer(true); });
    controlsEl.appendChild(fabEl);
  }

  var quickWrap = document.createElement('div');
  quickWrap.className = 'mobile-quick-wrap';
  var quickKeysEl = document.createElement('div');
  quickKeysEl.className = 'mobile-terminal-quick-keys';
  quickKeysEl.setAttribute('role', 'group');
  quickKeysEl.setAttribute('aria-label', '常用按键');
  var dotsEl = document.createElement('div');
  dotsEl.className = 'mobile-quick-dots';
  dotsEl.setAttribute('aria-hidden', 'true');

  var SCENE_CTX_KEYS = {
    claude: { label: '/', send: '/', popup: { label: '@', send: '@' } },
    codex: { label: '/', send: '/', popup: { label: '@', send: '@' } },
    gemini: { label: '/', send: '/', popup: { label: '!', send: '!' } },
    opencode: { label: '/', send: '/', popup: { label: '@', send: '@' } },
    aider: { label: '/', send: '/', popup: { label: '@', send: '@' } },
    antigravity: { label: '/', send: '/', popup: { label: '@', send: '@' } },
    agent: { label: '/', send: '/', popup: { label: '@', send: '@' } },
    vim: { label: ':', send: ':', popup: { label: '/', send: '/' } },
    tmux: { label: 'C-b', send: '\x02', raw: true, popup: { label: '[', send: '\x02[', raw: true } },
    monitor: { label: 'q', send: 'q', popup: { label: '/', send: '/' } },
    lazygit: { label: 'q', send: 'q', popup: { label: '/', send: '/' } },
    repl: { label: '|', send: '|', popup: { label: '&&', send: '&&', raw: true } },
    terminal: { label: '|', send: '|', popup: { label: '&&', send: '&&', raw: true } },
  };
  var currentCtxKey = SCENE_CTX_KEYS.terminal;

  function buildQuickButton(spec) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.tabIndex = -1;
    btn.setAttribute('data-terminal-key', spec.id);
    btn.setAttribute('aria-label', spec.ariaLabel || spec.label);
    if (spec.isMod) btn.setAttribute('aria-pressed', 'false');

    var labelSpan = document.createElement('span');
    labelSpan.className = 'mobile-key-label';
    labelSpan.textContent = spec.label;
    btn.appendChild(labelSpan);

    var subSpan = null;
    var subText = spec.subLabel || (spec.popup && spec.popup.label);
    if (subText) {
      subSpan = document.createElement('span');
      subSpan.className = 'mobile-key-sub';
      subSpan.setAttribute('aria-hidden', 'true');
      subSpan.textContent = subText;
      btn.appendChild(subSpan);
    }

    btn.addEventListener('mousedown', function (e) { e.preventDefault(); });

    var startX = 0;
    var startY = 0;
    var hasActivePointer = false;
    var pointerId = null;
    var flickActive = false;
    var swipeCancelled = false;
    var repeated = false;
    var holdTimer = null;
    var repeatTimer = null;
    var suppressTimer = null;
    var suppressNextClick = false;
    var handledPointerEvents = typeof WeakSet === 'function' ? new WeakSet() : null;

    function unbindDocPointer() {
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', finishPointer);
      document.removeEventListener('pointercancel', onPointerCancel);
    }

    function clearSuppressTimer() {
      if (suppressTimer) {
        clearTimeout(suppressTimer);
        activeTimeouts.delete(suppressTimer);
        suppressTimer = null;
      }
    }

    function clearHold() {
      if (holdTimer) {
        clearTimeout(holdTimer);
        activeTimeouts.delete(holdTimer);
        holdTimer = null;
      }
      if (repeatTimer) {
        clearInterval(repeatTimer);
        activeIntervals.delete(repeatTimer);
        repeatTimer = null;
      }
    }
    repeatStops.push(function () {
      clearHold();
      clearSuppressTimer();
      unbindDocPointer();
    });

    function resetGesture() {
      clearHold();
      unbindDocPointer();
      hasActivePointer = false;
      pointerId = null;
      flickActive = false;
      swipeCancelled = false;
      repeated = false;
      btn.classList.remove('is-flick-active');
      hideFlickPreview();
    }

    function runPopup() {
      var pop = spec.getPopup ? spec.getPopup() : spec.popup;
      if (pop && pop.run) pop.run();
    }

    btn.addEventListener('pointerdown', function (e) {
      if (e.button && e.button !== 0) return;
      clearHold();
      clearSuppressTimer();
      suppressNextClick = false;
      hasActivePointer = true;
      pointerId = e.pointerId;
      if (pointerId != null && typeof btn.setPointerCapture === 'function') {
        try { btn.setPointerCapture(pointerId); } catch (_e) { /* optional */ }
      }
      document.addEventListener('pointermove', onPointerMove);
      document.addEventListener('pointerup', finishPointer);
      document.addEventListener('pointercancel', onPointerCancel);
      startX = e.clientX || 0;
      startY = e.clientY || 0;
      flickActive = false;
      swipeCancelled = false;
      repeated = false;
      if (spec.repeatable) {
        holdTimer = addTimeout(function () {
          holdTimer = null;
          if (flickActive || swipeCancelled) return;
          repeated = true;
          spec.run();
          repeatTimer = setInterval(spec.run, HOLD_REPEAT_MS);
          activeIntervals.add(repeatTimer);
        }, HOLD_DELAY_MS);
      }
    });

    function onPointerMove(e) {
      if (!hasActivePointer || e.pointerId !== pointerId) return;
      if (handledPointerEvents) {
        if (handledPointerEvents.has(e)) return;
        handledPointerEvents.add(e);
      }
      var dx = (e.clientX || 0) - startX;
      var dy = (e.clientY || 0) - startY;
      var pop = spec.getPopup ? spec.getPopup() : spec.popup;
      if (pop && dy <= FLICK_UP_PX && Math.abs(dy) > Math.abs(dx)) {
        if (!flickActive) {
          flickActive = true;
          clearHold();
          btn.classList.add('is-flick-active');
          showFlickPreview(btn, pop.label);
        }
        return;
      }
      if (flickActive && dy > FLICK_UP_PX / 2) {
        flickActive = false;
        btn.classList.remove('is-flick-active');
        hideFlickPreview();
      }
      if (!flickActive && Math.abs(dx) > SWIPE_CANCEL_PX) {
        swipeCancelled = true;
        clearHold();
      }
    }

    function finishPointer(e) {
      if (!hasActivePointer || (e.pointerId !== undefined && e.pointerId !== pointerId)) return;
      if (handledPointerEvents) {
        if (handledPointerEvents.has(e)) return;
        handledPointerEvents.add(e);
      }
      var wasFlick = flickActive;
      var wasCancelled = swipeCancelled;
      var wasRepeated = repeated;
      resetGesture();
      suppressNextClick = true;
      clearSuppressTimer();
      suppressTimer = addTimeout(function () {
        suppressTimer = null;
        suppressNextClick = false;
      }, 350);
      if (wasFlick) {
        runPopup();
      } else if (!wasCancelled && !wasRepeated) {
        spec.run();
      }
    }

    function onPointerCancel(e) {
      if (!hasActivePointer || (e.pointerId !== undefined && e.pointerId !== pointerId)) return;
      resetGesture();
    }

    btn.addEventListener('pointermove', onPointerMove);
    btn.addEventListener('pointerup', finishPointer);
    btn.addEventListener('pointercancel', onPointerCancel);
    btn.addEventListener('lostpointercapture', clearHold);
    btn.addEventListener('click', function () {
      if (suppressNextClick) {
        clearSuppressTimer();
        suppressNextClick = false;
        return;
      }
      spec.run();
    });

    return btn;
  }

  var pages = [
    [
      { id: 'esc', label: 'Esc', subLabel: '×2', ariaLabel: '发送 Escape', run: function () { sendKeyData('\x1b'); }, popup: { label: 'Esc×2', run: function () { sendKeyWrites(['\x1b', '\x1b']); } } },
      { id: 'tab', label: 'Tab', subLabel: '⇧', ariaLabel: '发送 Tab', run: function () { sendKeyData('\t'); }, popup: { label: '⇧Tab', run: function () { sendKeyData('\x1b[Z', { raw: true }); } } },
      { id: 'ctrl-mod', label: 'Ctrl', subLabel: '^C', ariaLabel: 'Ctrl 修饰键（双击锁定）', isMod: true, run: function () { toggleModifier('ctrl'); }, popup: { label: '^C', run: function () { sendKeyData('\x03', { raw: true }); } } },
      { id: 'alt-mod', label: 'Alt', subLabel: '^J', ariaLabel: 'Alt 修饰键（双击锁定）', isMod: true, run: function () { toggleModifier('alt'); }, popup: { label: '^J', run: function () { sendKeyData('\n', { raw: true }); } } },
      { id: 'enter', label: '↵', subLabel: '^J', ariaLabel: 'Enter', run: function () { sendKeyData('\r'); }, popup: { label: '^J', run: function () { sendKeyData('\n', { raw: true }); } } },
    ],
    [
      { id: 'shift-mod', label: 'Shift', ariaLabel: 'Shift 修饰键（双击锁定）', isMod: true, run: function () { toggleModifier('shift'); }, popup: { label: '⇧Tab', run: function () { sendKeyData('\x1b[Z', { raw: true }); } } },
      { id: 'ctrl-c', label: '^C', ariaLabel: '发送 Ctrl+C', run: function () { sendKeyData('\x03', { raw: true }); }, popup: { label: '^D', run: function () { sendKeyData('\x04', { raw: true }); } } },
      { id: 'ctrl-l', label: '^L', ariaLabel: '发送 Ctrl+L', run: function () { sendKeyData('\x0c', { raw: true }); }, popup: { label: '^R', run: function () { sendKeyData('\x12', { raw: true }); } } },
      { id: 'backspace', label: '⌫', ariaLabel: '退格', repeatable: true, run: function () { sendKeyData('\x7f', { raw: true }); }, popup: { label: 'Del', run: function () { sendKeyData('\x1b[3~', { raw: true }); } } },
      { id: 'paste', label: '粘贴', ariaLabel: '粘贴', run: triggerPaste, popup: uploadEnabled ? { label: '上传', run: openFilePicker } : null },
    ],
    [
      { id: 'left', label: '←', ariaLabel: '向左方向键', repeatable: true, run: function () { sendKeyData('\x1b[D'); }, popup: { label: 'Home', run: function () { sendKeyData('\x1b[H', { raw: true, modeAware: true }); } } },
      { id: 'down', label: '↓', ariaLabel: '向下方向键', repeatable: true, run: function () { sendKeyData('\x1b[B'); }, popup: { label: 'PgDn', run: function () { sendKeyData('\x1b[6~', { raw: true }); } } },
      { id: 'up', label: '↑', ariaLabel: '向上方向键', repeatable: true, run: function () { sendKeyData('\x1b[A'); }, popup: { label: 'PgUp', run: function () { sendKeyData('\x1b[5~', { raw: true }); } } },
      { id: 'right', label: '→', ariaLabel: '向右方向键', repeatable: true, run: function () { sendKeyData('\x1b[C'); }, popup: { label: 'End', run: function () { sendKeyData('\x1b[F', { raw: true, modeAware: true }); } } },
      {
        id: 'ctx',
        label: currentCtxKey.label,
        ariaLabel: '场景常用键',
        run: function () { sendKeyData(currentCtxKey.send, { raw: Boolean(currentCtxKey.raw) }); },
        popup: currentCtxKey.popup,
        getPopup: function () {
          return {
            label: currentCtxKey.popup.label,
            run: function () { sendKeyData(currentCtxKey.popup.send, { raw: Boolean(currentCtxKey.popup.raw) }); },
          };
        },
      },
    ],
  ];

  pages.forEach(function (pageSpecs, pageIdx) {
    var pageEl = document.createElement('div');
    pageEl.className = 'mobile-key-page';
    pageSpecs.forEach(function (spec) {
      var btn = buildQuickButton(spec);
      if (spec.id === 'ctrl-mod') modButtons.ctrl = btn;
      else if (spec.id === 'alt-mod') modButtons.alt = btn;
      else if (spec.id === 'shift-mod') modButtons.shift = btn;
      pageEl.appendChild(btn);
    });
    quickKeysEl.appendChild(pageEl);

    var dot = document.createElement('span');
    dot.className = 'mobile-quick-dot' + (pageIdx === 0 ? ' is-active' : '');
    dotsEl.appendChild(dot);
  });

  function updatePageDots() {
    var w = quickKeysEl.clientWidth || 1;
    var activePage = Math.max(0, Math.min(pages.length - 1, Math.round(quickKeysEl.scrollLeft / w)));
    var dots = dotsEl.children;
    for (var i = 0; i < dots.length; i++) {
      dots[i].classList.toggle('is-active', i === activePage);
    }
  }
  quickKeysEl.addEventListener('scroll', updatePageDots, { passive: true });

  quickWrap.appendChild(quickKeysEl);
  quickWrap.appendChild(dotsEl);
  controlsEl.appendChild(quickWrap);

  var keyboardBtn = document.createElement('button');
  keyboardBtn.type = 'button';
  keyboardBtn.tabIndex = -1;
  keyboardBtn.className = 'mobile-terminal-keyboard';
  keyboardBtn.title = '打开键盘输入';
  keyboardBtn.setAttribute('aria-label', '打开键盘输入');
  keyboardBtn.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 12h.01M10 12h.01M14 12h.01M18 12h.01M7 15h10"/></svg>';
  keyboardBtn.addEventListener('mousedown', function (e) { e.preventDefault(); });
  keyboardBtn.addEventListener('click', focusKeyboard);
  controlsEl.appendChild(keyboardBtn);

  var dismissBtn = document.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.tabIndex = -1;
  dismissBtn.className = 'wb-mobile-kbd-dismiss';
  dismissBtn.title = '收起键盘';
  dismissBtn.setAttribute('aria-label', '收起键盘');
  dismissBtn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  dismissBtn.addEventListener('mousedown', function (e) { e.preventDefault(); });
  dismissBtn.addEventListener('click', function () {
    var ta = terminalState.term && terminalState.term.textarea;
    if (ta) {
      ta.setAttribute('inputmode', 'none');
      if (document.activeElement === ta && ta.blur) {
        try { ta.blur(); } catch (_e) { /* ignore */ }
      }
    }
    if (document.activeElement && document.activeElement.blur) {
      try { document.activeElement.blur(); } catch (_e) { /* ignore */ }
    }
  });
  controlsEl.appendChild(dismissBtn);

  container.appendChild(controlsEl);

  // -- Scene-aware drawer (FabDrawer) --
  var fabDrawerApi = null;
  var drawerVisible = false;
  var drawerMountEl = null;
  var fitTimer = null;
  var lastAutoSceneId = null;
  var lastSyncedPaneKey = '';
  var lastActiveKind = null;

  function resolveActiveIconKind(agentInfo, cmd, title, sceneId) {
    if (!sceneId || sceneId === 'terminal') return null;
    if (agentInfo && agentInfo.agentType) return agentInfo.agentType;
    if (agentInfo && agentInfo.appKind) return agentInfo.appKind;
    if (cmd && window.AgentIcons && typeof window.AgentIcons.detectFromPane === 'function') {
      var detected = window.AgentIcons.detectFromPane({ command: cmd, title: title || '' });
      if (detected && detected.appKind) return detected.appKind;
    }
    if (cmd && window.AgentIcons && typeof window.AgentIcons.resolveKind === 'function') {
      return window.AgentIcons.resolveKind(cmd, null) || null;
    }
    return null;
  }

  function resolveActiveSceneId(cmdOverride) {
    if (!window.FabScene) return 'terminal';
    var scenes = window.FabScene.loadScenes();
    var pane = getCurrentPaneRecord();
    var cmd = typeof cmdOverride === 'string' ? cmdOverride : ((pane && pane.command) || '');
    var title = (pane && pane.title) || '';
    var paneInMode = Boolean(pane && (pane.inMode || pane.paneInMode));
    var serverId = getActiveServerId();
    var paneId = typeof state !== 'undefined' && state ? state.currentPane : '';
    var agentInfo = (paneId && window.AgentStatus && typeof window.AgentStatus.getPane === 'function')
      ? window.AgentStatus.getPane(serverId, paneId)
      : null;
    var isAlt = Boolean(terminalState.term && terminalState.term.buffer && terminalState.term.buffer.active && terminalState.term.buffer.active.type === 'alternate');
    var hasPaneSignal = Boolean(cmd || agentInfo || title || paneInMode);

    if (typeof window.FabScene.resolveScene === 'function') {
      var res = window.FabScene.resolveScene({
        paneKey: getCurrentPaneKey(),
        agentInfo: agentInfo,
        command: cmd,
        title: title,
        paneInMode: paneInMode,
        isAlternateScreen: isAlt,
      }, scenes);
      if (res && (res.pinned || hasPaneSignal)) return res.sceneId || 'terminal';
      if (paneId && window._paneSceneMap && window._paneSceneMap[paneId]) {
        return window._paneSceneMap[paneId];
      }
      return (res && res.sceneId) || 'terminal';
    }

    if (cmd) return window.FabScene.matchScene(cmd, scenes);
    if (paneId && window._paneSceneMap && window._paneSceneMap[paneId]) {
      return window._paneSceneMap[paneId];
    }
    return 'terminal';
  }

  function resolveActiveSceneInfo(cmdOverride) {
    var sceneId = resolveActiveSceneId(cmdOverride);
    var scenes = window.FabScene ? window.FabScene.loadScenes() : [];
    var sceneObj = null;
    for (var i = 0; i < scenes.length; i++) {
      if (scenes[i] && scenes[i].id === sceneId) {
        sceneObj = scenes[i];
        break;
      }
    }
    var pane = getCurrentPaneRecord();
    var cmd = typeof cmdOverride === 'string' ? cmdOverride : ((pane && pane.command) || '');
    var title = (pane && pane.title) || '';
    var serverId = getActiveServerId();
    var paneId = typeof state !== 'undefined' && state ? state.currentPane : '';
    var agentInfo = (paneId && window.AgentStatus && typeof window.AgentStatus.getPane === 'function')
      ? window.AgentStatus.getPane(serverId, paneId)
      : null;
    return {
      sceneId: sceneId,
      sceneObj: sceneObj,
      activeKind: resolveActiveIconKind(agentInfo, cmd, title, sceneId),
    };
  }

  function updateContextKeyForScene(sceneId, sceneObj, activeKind) {
    var resolvedId = sceneId || 'terminal';
    currentCtxKey = SCENE_CTX_KEYS[resolvedId] || SCENE_CTX_KEYS.terminal;
    var ctxBtn = quickKeysEl.querySelector('[data-terminal-key="ctx"]');
    if (ctxBtn) {
      var lbl = ctxBtn.querySelector('.mobile-key-label');
      var sub = ctxBtn.querySelector('.mobile-key-sub');
      if (lbl) lbl.textContent = currentCtxKey.label;
      if (sub && currentCtxKey.popup) sub.textContent = currentCtxKey.popup.label;
    }
    if (fabEl) {
      fabEl.dataset.scene = resolvedId;
      fabEl.classList.toggle('has-scene', Boolean(resolvedId && resolvedId !== 'terminal'));
      var realIconHtml = (resolvedId !== 'terminal' && window.FabScene && typeof window.FabScene.renderIconHtml === 'function')
        ? window.FabScene.renderIconHtml(sceneObj || resolvedId, {
          agentKind: activeKind,
          uid: 'term-tool-' + resolvedId,
          preferRealOnly: true,
        })
        : '';
      fabEl.classList.toggle('has-app-icon', Boolean(realIconHtml));
      var slot = fabEl.querySelector('.wb-tool-icon-slot');
      if (slot) slot.innerHTML = realIconHtml || TOOL_GRID_SVG;
    }
  }

  function syncSceneForActivePane(cmdOverride, auto, forceSync) {
    var paneKey = getCurrentPaneKey();
    var paneChanged = paneKey !== lastSyncedPaneKey;
    if (paneChanged) {
      lastSyncedPaneKey = paneKey;
      lastAutoSceneId = null;
      lastActiveKind = null;
    }
    var info = resolveActiveSceneInfo(cmdOverride);
    var sceneId = info.sceneId;
    var autoChanged = sceneId !== lastAutoSceneId;
    var kindChanged = info.activeKind !== lastActiveKind;
    lastAutoSceneId = sceneId;
    lastActiveKind = info.activeKind;
    if (forceSync || autoChanged || kindChanged || paneChanged || !drawerVisible) {
      updateContextKeyForScene(sceneId, info.sceneObj, info.activeKind);
      if (fabDrawerApi) {
        if (typeof fabDrawerApi.setPaneKey === 'function') {
          fabDrawerApi.setPaneKey(paneKey);
        }
        if (typeof fabDrawerApi.setScene === 'function') {
          fabDrawerApi.setScene(sceneId, auto ? { auto: true } : undefined);
        }
        if (typeof fabDrawerApi.setActiveAgentKind === 'function') {
          fabDrawerApi.setActiveAgentKind(info.activeKind);
        }
      }
    }
    return sceneId;
  }

  function focusKeyboard() {
    toggleDrawer(false);
    // Keep this synchronous in the trusted click: iOS otherwise rejects IME focus.
    _focusLegacyTerminal(terminalState.term);
  }

  var panelDisposed = false;
  var registeredFabOverlayCoord = null;
  var NON_KEYBOARD_INPUT_TYPES = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'file', 'color', 'image', 'hidden']);

  function isExternalKeyboardInput(target) {
    if (!target || target.nodeType !== 1) return false;
    if (drawerMountEl && drawerMountEl.contains(target)) return false;
    if (target.closest && target.closest('.fab-drawer-mount, .fab-form-overlay')) return false;
    if (target.classList && target.classList.contains('xterm-helper-textarea')) return true;
    if (target.isContentEditable || (target.hasAttribute && target.hasAttribute('contenteditable') && target.getAttribute('contenteditable') !== 'false')) {
      return true;
    }
    var tag = String(target.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'SELECT') return !target.disabled && !target.readOnly;
    if (tag === 'INPUT') {
      if (target.disabled || target.readOnly) return false;
      var type = String(target.type || 'text').toLowerCase();
      return !NON_KEYBOARD_INPUT_TYPES.has(type);
    }
    return false;
  }

  function ensureFabOverlayRegistration() {
    var coord = window.AnymuxMobileOverlay;
    if (!coord || typeof coord.register !== 'function') return;
    if (registeredFabOverlayCoord === coord) return;
    registeredFabOverlayCoord = coord;
    coord.register('fab-drawer', {
      level: 2,
      isOpen: function () { return drawerVisible; },
      close: function () { toggleDrawer(false); },
    });
  }

  function applyStickyInputFromTerminal(data) {
    if (!hasActiveSticky()) return data;
    var applied = applyStickyToKey(data);
    if (applied.consumed) consumeOnceModifiers();
    return applied.data;
  }
  if (typeof terminalState !== 'undefined' && terminalState) {
    terminalState._applyStickyInput = applyStickyInputFromTerminal;
  }

  function toggleDrawer(open, toggleOpts) {
    var willOpen = typeof open === 'boolean' ? open : !drawerVisible;
    if (willOpen === drawerVisible) return;

    if (willOpen) {
      ensureFabOverlayRegistration();
      if (window.AnymuxMobileOverlay && typeof window.AnymuxMobileOverlay.willOpen === 'function') {
        window.AnymuxMobileOverlay.willOpen('fab-drawer', { level: 2 });
      }
      // Mutually exclusive with soft keyboard: blur xterm textarea to
      // collapse the system keyboard before sliding the drawer up.
      var ta = terminalState.term && terminalState.term.textarea;
      if (ta && document.activeElement === ta) {
        ta.setAttribute('inputmode', 'none');
      }
      if (document.activeElement && document.activeElement.blur) {
        try { document.activeElement.blur(); } catch (_e) { /* ignore */ }
      }
    }

    if (!drawerMountEl) {
      drawerMountEl = document.createElement('div');
      drawerMountEl.className = 'fab-drawer-mount';
      drawerMountEl.id = 'terminal-key-drawer';
      drawerMountEl.setAttribute('aria-label', '终端工具');
      container.appendChild(drawerMountEl);
    }

    if (!fabDrawerApi && window.FabDrawer) {
      // Run migration on first mount
      if (window.FabMigrate) window.FabMigrate.runOnce();

      fabDrawerApi = window.FabDrawer.mount(drawerMountEl, {
        paneKey: getCurrentPaneKey(),
        agentKind: resolveActiveSceneInfo().activeKind,
        getPaneModes: getPaneModes,
        getStickyModifiers: getStickyModifiers,
        onToggleModifier: toggleModifier,
        onScenePinned: function () { syncSceneForActivePane(null, true, true); },
        onSceneChange: function (sceneId) {
          var scenes = window.FabScene ? window.FabScene.loadScenes() : [];
          var sceneObj = null;
          for (var i = 0; i < scenes.length; i++) {
            if (scenes[i] && scenes[i].id === sceneId) {
              sceneObj = scenes[i];
              break;
            }
          }
          updateContextKeyForScene(sceneId, sceneObj, null);
        },
        sendKey: function (seq) {
          if (seq === '__upload__') {
            openFilePicker();
          } else {
            sendKeyData(seq);
          }
        },
        onUpload: uploadEnabled ? function () { openFilePicker(); } : null,
        onKeyboard: focusKeyboard,
        onClose: function () { toggleDrawer(false); },
      });
    }

    // Resolve on every open so switching panes cannot leave the drawer on the previous scene.
    if (willOpen) {
      syncSceneForActivePane(null, true, true);
    }

    var restoreTriggerFocus = !willOpen && drawerMountEl.contains(document.activeElement);
    drawerMountEl.classList.toggle('open', willOpen);
    drawerVisible = willOpen;
    if (fabEl) fabEl.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    drawerMountEl.setAttribute('aria-hidden', willOpen ? 'false' : 'true');
    drawerMountEl.inert = !willOpen;
    document.documentElement.classList.toggle('mobile-tools-open', willOpen);
    document.querySelectorAll('.mobile-dock').forEach(function (dock) { dock.inert = willOpen; });

    // Hide the FAB itself while the drawer is open
    if (fabEl) fabEl.classList.toggle('hidden-by-drawer', willOpen);

    // Push .terminal-view up so the terminal re-fits above the drawer
    var tv = container.classList && container.classList.contains('terminal-view')
      ? container
      : (container.closest ? container.closest('.terminal-view') : null);
    if (tv) tv.classList.toggle('drawer-pushed', willOpen);
    if (willOpen) {
      if (window.AnymuxBackStack && typeof window.AnymuxBackStack.push === 'function') {
        window.AnymuxBackStack.push({
          id: 'fab-drawer',
          level: 2,
          label: '快捷抽屉',
          onBack: function (ctx) {
            toggleDrawer(false, { fromPopstate: Boolean(ctx && ctx.source === 'popstate') });
          },
        });
      }
    } else if (window.AnymuxBackStack && typeof window.AnymuxBackStack.remove === 'function') {
      var removeOpts = {
        fromPopstate: Boolean(toggleOpts && toggleOpts.fromPopstate),
      };
      if (toggleOpts && toggleOpts.syncHistory === false) removeOpts.syncHistory = false;
      window.AnymuxBackStack.remove('fab-drawer', removeOpts);
    }
    if (restoreTriggerFocus && fabEl) {
      fabEl.focus({ preventScroll: true });
    }

    // Re-fit xterm after the drawer transition, then tell tmux
    // about the new cols/rows so the pane redraws at the right size.
    clearTimeout(fitTimer);
    if (panelDisposed) return;
    fitTimer = setTimeout(function () {
      if (panelDisposed) return;
      if (terminalState.fitAddon) {
        try { terminalState.fitAddon.fit(); } catch (_e) { /* ignore */ }
      }
      var tws = terminalState.ws, tterm = terminalState.term;
      _syncTerminalSize(tws, tterm);
    }, 270);
  }

  // Auto-close drawer when the user taps the terminal or any external text input:
  // soft keyboard activation is mutually exclusive with the drawer.
  function _onTerminalFocus(e) {
    if (!drawerVisible) return;
    if (isExternalKeyboardInput(e && e.target)) {
      toggleDrawer(false);
    }
  }
  document.addEventListener('focusin', _onTerminalFocus);

  function onPaneCmdChanged(e) {
    var detail = e && e.detail;
    if (!detail || typeof state === 'undefined' || !state || detail.paneId !== state.currentPane) return;
    if (detail.serverId && detail.serverId !== getActiveServerId()) return;
    var nextCmd = typeof detail.cmd === 'string' ? detail.cmd : '';
    var pane = getCurrentPaneRecord();
    if (pane && typeof detail.cmd === 'string') pane.command = nextCmd;
    syncSceneForActivePane(nextCmd, true, true);
  }

  function onAgentStatusChanged(e) {
    var detail = e && e.detail;
    if (detail && detail.paneId && (typeof state === 'undefined' || !state || detail.paneId !== state.currentPane)) return;
    if (detail && detail.serverId && detail.serverId !== getActiveServerId()) return;
    syncSceneForActivePane(null, true, false);
  }

  function onPaneSelected() {
    syncSceneForActivePane(null, true, true);
  }

  function onHashChange() {
    toggleDrawer(false, { syncHistory: false });
  }

  window.addEventListener('pane-cmd-changed', onPaneCmdChanged);
  window.addEventListener('agent-status-changed', onAgentStatusChanged);
  window.addEventListener('terminal-pane-selected', onPaneSelected);
  window.addEventListener('hashchange', onHashChange);

  syncSceneForActivePane(null, true);

  // Return cleanup function
  return function () {
    panelDisposed = true;
    if (typeof terminalState !== 'undefined' && terminalState && terminalState._applyStickyInput === applyStickyInputFromTerminal) {
      terminalState._applyStickyInput = null;
    }
    toggleDrawer(false, { syncHistory: false });
    if (registeredFabOverlayCoord && typeof registeredFabOverlayCoord.unregister === 'function') {
      registeredFabOverlayCoord.unregister('fab-drawer');
    }
    registeredFabOverlayCoord = null;
    clearTimeout(fitTimer);
    clearAllTimers();
    repeatStops.forEach(function (stop) { stop(); });
    repeatStops = [];
    hideFlickPreview();
    closePasteSheet();
    document.removeEventListener('focusin', _onTerminalFocus);
    window.removeEventListener('pane-cmd-changed', onPaneCmdChanged);
    window.removeEventListener('agent-status-changed', onAgentStatusChanged);
    window.removeEventListener('terminal-pane-selected', onPaneSelected);
    window.removeEventListener('hashchange', onHashChange);
    if (fabDrawerApi && fabDrawerApi.destroy) fabDrawerApi.destroy();
    fabDrawerApi = null;
    controlsEl.remove();
    fileInput.remove();
    container.classList.remove('drawer-pushed');
    document.documentElement.classList.remove('mobile-tools-open');
    document.querySelectorAll('.mobile-dock').forEach(function (dock) { dock.inert = false; });
    if (drawerMountEl && drawerMountEl.parentNode) {
      drawerMountEl.parentNode.removeChild(drawerMountEl);
    }
  };
}

// === Terminal State ===

var RESIZE_DEBOUNCE_MS = 120;

// Single funnel for pty resize. TUIs that keep a full transcript (qodercli,
// codex) reprint everything on SIGWINCH, so a redundant resize costs a full
// replay. Never send a no-op, and collapse bursts into one send.
function _syncTerminalSize(ws, term, immediate) {
  if (!ws || !term) return;
  clearTimeout(ws._resizeTimer);
  ws._resizeTimer = null;

  function flush() {
    ws._resizeTimer = null;
    if (ws._ended || ws.readyState !== WebSocket.OPEN) return;
    if (!term.cols || !term.rows) return;
    if (term.cols === ws._sentCols && term.rows === ws._sentRows) return;
    ws._sentCols = term.cols;
    ws._sentRows = term.rows;
    ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
  }

  if (immediate) flush();
  else ws._resizeTimer = setTimeout(flush, RESIZE_DEBOUNCE_MS);
}

var terminalState = {
  term: null,
  ws: null,
  fitAddon: null,
  resizeObserver: null,
  isFullscreen: false,
  ownsBrowserFullscreen: false,
  // The element renderTerminal was given; re-renders go through _terminalContainer.
  mountContainer: null,
};

function _updateTerminalTheme() {
  if (!terminalState.term) return;
  terminalState.term.options.theme = Theme.getTerminalTheme();
  terminalState.term.options.allowTransparency = !!(
    (Theme.isBackdropActive && Theme.isBackdropActive())
    || (Theme.getTransparency && Theme.getTransparency() > 0)
  );
}
function _updateTerminalTypography() {
  if (!terminalState.term || !Theme.getTerminalTypography) return;
  var typo = Theme.getTerminalTypography();
  terminalState.term.options.fontSize = _isMobileTerminal()
    ? Math.max(MOBILE_MIN_FONT_SIZE, Math.min(22, MOBILE_BASE_FONT_SIZE + _getFontOffset()))
    : Math.max(8, Math.min(22, (typo.fontSize || DESKTOP_BASE_FONT_SIZE) + _getFontOffset()));
  terminalState.term.options.lineHeight = typo.lineHeight || 1.2;
  terminalState.term.options.cursorStyle = typo.cursorStyle || 'block';
  terminalState.term.options.cursorBlink = typo.cursorBlink !== false;
  if (typeof terminalState.term.clearTextureAtlas === 'function') terminalState.term.clearTextureAtlas();
  if (terminalState.fitAddon && typeof terminalState.fitAddon.fit === 'function') terminalState.fitAddon.fit();
}
document.addEventListener('tmux-theme-change', _updateTerminalTheme);
document.addEventListener('tmux-transparency-change', _updateTerminalTheme);
document.addEventListener('tmux-wallpaper-change', _updateTerminalTheme);
document.addEventListener('tmux-typography-change', _updateTerminalTypography);
document.addEventListener('anymux-reset-font-offsets', function () {
  _fontOffsets = {};
  _saveFontOffsets();
  _updateTerminalTypography();
});

/** The element the terminal is mounted in, while it is still in the page. */
function _terminalContainer() {
  if (terminalState.mountContainer && terminalState.mountContainer.isConnected) {
    return terminalState.mountContainer;
  }
  return null;
}

// === Cleanup ===

function _cleanupTerminalResources(preserveMobileControls) {
  terminalState.renderVersion = (terminalState.renderVersion || 0) + 1;
  if (terminalState._reconnectCleanup) {
    terminalState._reconnectCleanup();
    terminalState._reconnectCleanup = null;
  }
  if (terminalState.term && terminalState.term._statusNotice) terminalState.term._statusNotice.remove();
  terminalState.termContainer = null;
  if (!preserveMobileControls) {
    terminalState._applyStickyInput = null;
  }
  if (!preserveMobileControls && terminalState._mobileControlsCleanup) {
    terminalState._mobileControlsCleanup();
    terminalState._mobileControlsCleanup = null;
  }
  if (terminalState._resizeHandler) {
    window.removeEventListener('resize', terminalState._resizeHandler);
    terminalState._resizeHandler = null;
  }
  if (terminalState._vpHandler && window.visualViewport) {
    window.visualViewport.removeEventListener('resize', terminalState._vpHandler);
    window.visualViewport.removeEventListener('scroll', terminalState._vpHandler);
    terminalState._vpHandler = null;
  }
  if (terminalState._vpOrientationHandler) {
    window.removeEventListener('orientationchange', terminalState._vpOrientationHandler);
    terminalState._vpOrientationHandler = null;
  }
  if (terminalState.resizeObserver) {
    terminalState.resizeObserver.disconnect();
    terminalState.resizeObserver = null;
  }
  // A reconnect under way is cancelled too. Left alone it would finish attaching
  // later, and `attach-session -d` would take the pane from whatever replaced it.
  clearTimeout(terminalState.reconnectTimer);
  terminalState.reconnectTimer = null;
  if (terminalState.pendingWs) {
    _closeTerminalWs(terminalState.pendingWs);
    terminalState.pendingWs = null;
  }
  if (terminalState.ws) {
    _closeTerminalWs(terminalState.ws);
    terminalState.ws = null;
  }
  if (terminalState.term) {
    if (terminalState.term._imeController) {
      try { terminalState.term._imeController.dispose(); } catch (_imeErr) {}
      terminalState.term._imeController = null;
    }
    if (window.Diagnostics) window.Diagnostics.releaseTerminal(terminalState.term);
    try { terminalState.term.dispose(); } catch (_e) {}
    terminalState.term = null;
  }
  terminalState.fitAddon = null;
}

function _closeTerminalWs(ws) {
  if (!ws) return;
  clearTimeout(ws._resizeTimer);
  clearTimeout(ws._connectTimer);
  ws._aborted = true;
  ws.onopen = ws.onmessage = ws.onerror = null;
  ws.onclose = function () {};
  ws.close();
}

function cleanupTerminal() {
  _cleanupTerminalResources();
  document.body.classList.remove('terminal-active');
  exitFullscreen();

}

/**
 * Reuse the current surface while attached, connecting, or deliberately paused.
 * Showing the same target must not implicitly reclaim it from another client.
 */
function isTerminalLive() {
  if (!terminalState.term || !terminalState.termContainer || !terminalState.termContainer.isConnected) return false;
  if (terminalState.term._statusNotice && terminalState.term._statusNotice.isConnected) return true;
  var ws = terminalState.ws;
  if (!ws || terminalState.pendingWs || terminalState.reconnectTimer) return true;
  return ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING;
}

// === Fullscreen ===

function enterFullscreen() {
  terminalState.isFullscreen = true;
  document.body.classList.add('terminal-fullscreen');
  // Request browser fullscreen
  var el = document.documentElement;
  var currentFullscreen = document.fullscreenElement || document.webkitFullscreenElement;
  terminalState.ownsBrowserFullscreen = !currentFullscreen;
  var rfs = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
  if (rfs && terminalState.ownsBrowserFullscreen) {
    try {
      var request = rfs.call(el);
      if (request && request.catch) {
        request.catch(function () { terminalState.ownsBrowserFullscreen = false; });
      }
    } catch (_err) {
      terminalState.ownsBrowserFullscreen = false;
    }
  }
}

function exitFullscreen() {
  var shouldExitBrowserFullscreen = terminalState.ownsBrowserFullscreen;
  terminalState.isFullscreen = false;
  terminalState.ownsBrowserFullscreen = false;
  document.body.classList.remove('terminal-fullscreen');
  // Exit browser fullscreen
  var efsDoc = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
  var currentFullscreen = document.fullscreenElement || document.webkitFullscreenElement;
  if (efsDoc && currentFullscreen && shouldExitBrowserFullscreen) {
    try {
      var exit = efsDoc.call(document);
      if (exit && exit.catch) exit.catch(function () {});
    } catch (_err) {}
  }
}

function toggleFullscreen() {
  if (terminalState.isFullscreen) {
    exitFullscreen();
  } else {
    enterFullscreen();
  }
  // Re-fit after layout change
  if (terminalState.fitAddon) {
    setTimeout(function () { terminalState.fitAddon.fit(); }, 100);
  }
}

// Sync state when user exits browser fullscreen via Escape or browser UI
document.addEventListener('fullscreenchange', function () {
  var currentFullscreen = document.fullscreenElement || document.webkitFullscreenElement;
  if (!currentFullscreen && terminalState.isFullscreen) {
    terminalState.isFullscreen = false;
    terminalState.ownsBrowserFullscreen = false;
    document.body.classList.remove('terminal-fullscreen');
    var btn = document.querySelector('.terminal-exit-fullscreen-btn');
    if (btn) btn.style.display = 'none';
    if (terminalState.fitAddon) {
      setTimeout(function () { terminalState.fitAddon.fit(); }, 100);
    }
  }
});

// === Pane Switching ===

function _focusFollowsTmux() {
  return _terminalMode === 'split' && !_isMobileTerminal() && TerminalTarget.supportsTmuxActions();
}

// state.currentPane identifies the pane used to attach the terminal client.
// In native split mode that client renders the entire window, so currentPane
// may remain the first pane even after tmux focus moves elsewhere. Resolve the
// live active pane before any action whose relative paths depend on pane cwd.
// state.panes is not consulted: it is as old as the mount, and tmux may have split
// the window since. Rejects when tmux cannot say: the attach pane is not an answer.
function _resolveFocusedPaneId() {
  if (!_focusFollowsTmux()) return Promise.resolve(state.currentPane);
  if (!state.currentSession || state.currentWindow == null) {
    return Promise.reject(new Error('没有打开的窗口'));
  }

  return TerminalTarget.listPanes(state.currentSession, state.currentWindow).then(function (panes) {
    for (var i = 0; i < panes.length; i++) {
      if (panes[i].active) return panes[i].id;
    }
    throw new Error('tmux 没有报告活动窗格');
  });
}

// A relative path in a preview can still be tried against the attach pane.
function _resolvePreviewPaneId() {
  var fallback = state.currentPane;
  return _resolveFocusedPaneId().catch(function () {
    return fallback;
  });
}

function _openFilePreviewFromBuffer() {
  if (typeof FilePreview === 'undefined' || !state.currentPane) return Promise.resolve();
  return _resolvePreviewPaneId().then(function (paneId) {
    if (paneId) FilePreview.openFromBuffer(paneId);
  });
}

function switchPane(newPaneId) {
  if (newPaneId === state.currentPane) return;
  state.currentPane = newPaneId;
  if (typeof AppShell !== 'undefined' && typeof AppShell.setTerminalHeader === 'function'
    && typeof TerminalTarget !== 'undefined' && TerminalTarget.serverId && TerminalTarget.windowId) {
    AppShell.setTerminalHeader(TerminalTarget.serverId, AppShell.workspace?.(TerminalTarget.serverId), {
      sessionId: TerminalTarget.sessionId,
      windowId: TerminalTarget.windowId,
      paneId: newPaneId,
    });
  }

  // Keep the mobile strip mounted so its scroll position animates across panes.
  var strip = document.querySelector('.mobile-pane-strip .pane-pills');
  var previous = terminalState.termContainer;
  if (_isMobileTerminal() && strip && previous && previous.isConnected) {
    _cleanupTerminalResources(true);
    var next = document.createElement('div');
    next.className = 'terminal-container';
    previous.replaceWith(next);
    terminalState.termContainer = next;
    updatePanePills(strip, newPaneId, true);
    _mountTerminal(next, false);
    return;
  }

  // Always do full reconnect so the new pane gets zoomed
  var content = _terminalContainer();
  if (content) {
    cleanupTerminal();
    renderTerminal(content);
  }
}

// Switch to adjacent pane by direction (-1 = prev, +1 = next)
function switchPaneByDirection(direction) {
  if (!state.panes || state.panes.length <= 1) return;
  var currentIndex = -1;
  for (var i = 0; i < state.panes.length; i++) {
    if (state.panes[i].id === state.currentPane) { currentIndex = i; break; }
  }
  if (currentIndex < 0) return;
  var newIndex = currentIndex + direction;
  if (newIndex < 0) newIndex = state.panes.length - 1;
  if (newIndex >= state.panes.length) newIndex = 0;
  switchPane(state.panes[newIndex].id);
}

// === Pane Navigation Bar (with arrows) ===

function renderPaneNavBar(container, panes, activePaneId, onSwitch) {
  container.innerHTML = '';
  if (!panes || panes.length <= 1) {
    // Still render pills for single pane (no arrows needed)
    renderPanePills(container, panes, activePaneId, onSwitch);
    return;
  }

  var nav = document.createElement('div');
  nav.className = 'pane-nav-bar';

  var prevBtn = document.createElement('button');
  prevBtn.className = 'btn pane-nav-arrow';
  prevBtn.textContent = '‹';
  prevBtn.addEventListener('click', function () { switchPaneByDirection(-1); });

  var pillsWrap = document.createElement('div');
  pillsWrap.className = 'pane-nav-pills';
  renderPanePills(pillsWrap, panes, activePaneId, onSwitch);

  var nextBtn = document.createElement('button');
  nextBtn.className = 'btn pane-nav-arrow';
  nextBtn.textContent = '›';
  nextBtn.addEventListener('click', function () { switchPaneByDirection(1); });

  // Current pane indicator
  var currentIdx = 0;
  for (var i = 0; i < panes.length; i++) {
    if (panes[i].id === activePaneId) { currentIdx = i; break; }
  }
  var indicator = document.createElement('div');
  indicator.className = 'pane-nav-indicator';
  indicator.textContent = (currentIdx + 1) + ' / ' + panes.length;

  nav.appendChild(prevBtn);
  nav.appendChild(pillsWrap);
  nav.appendChild(nextBtn);
  container.appendChild(nav);
  container.appendChild(indicator);
}

// === Per-pane/window Font Size Offset ===
//
// In tab mode, font offset is stored per server/pane.
// In split mode, font offset is stored per server/session/window.
// All offsets are stored in a single localStorage JSON object under 'tmux_font_offsets'.

var _fontOffsets = (function () {
  try {
    // Remove legacy single-offset key
    localStorage.removeItem('tmux_font_offset');
  } catch (_e) {}
  try {
    var saved = JSON.parse(localStorage.getItem('tmux_font_offsets'));
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch (_e) { return {}; }
})();

function _fontOffsetKey() {
  var serverId = typeof TerminalTarget !== 'undefined' && TerminalTarget.serverId || 'local';
  var target = _terminalMode === 'split'
    ? (state.currentSession || '') + ':' + (state.currentWindow != null ? state.currentWindow : '')
    : state.currentPane || '';
  return serverId + ':' + target;
}

function _getFontOffset() {
  var key = _fontOffsetKey();
  var value = _fontOffsets[key];
  // Preserve old local preferences without sharing them with remote hosts.
  if (value === undefined && key.indexOf('local:') === 0) value = _fontOffsets[key.slice(6)];
  return typeof value === 'number' && isFinite(value) ? value : 0;
}

function _setFontOffset(val) {
  var key = _fontOffsetKey();
  if (key.indexOf('local:') === 0) delete _fontOffsets[key.slice(6)];
  if (val === 0) {
    delete _fontOffsets[key];
  } else {
    _fontOffsets[key] = val;
  }
  _saveFontOffsets();
}

function _saveFontOffsets() {
  try { localStorage.setItem('tmux_font_offsets', JSON.stringify(_fontOffsets)); } catch (_e) {}
}

function _adjustFontSize(dir) {
  if (!terminalState.term || !terminalState.fitAddon) return;
  var current = terminalState.term.options.fontSize || 14;
  var mobile = _isMobileTerminal();
  var baseDesktop = (typeof Theme !== 'undefined' && Theme.getTerminalTypography && Theme.getTerminalTypography().fontSize) || DESKTOP_BASE_FONT_SIZE;
  var next = Math.max(mobile ? MOBILE_MIN_FONT_SIZE : 8, Math.min(22, current + dir));
  if (next === current) return;
  _setFontOffset(next - (mobile ? MOBILE_BASE_FONT_SIZE : baseDesktop));
  _applyLateCoreFont(terminalState.term);
  terminalState.term.options.fontSize = next;
  terminalState.fitAddon.fit();
  _syncTerminalSize(terminalState.ws, terminalState.term);
}

// === Terminal View Mode (tab / split) ===

var _terminalMode = (function () {
  try { return localStorage.getItem('tmux_terminal_mode') || 'tab'; } catch (_e) { return 'tab'; }
})();

/** Readable starting point on phones, where fitting to a pane's geometry is wrong. */
var MOBILE_BASE_FONT_SIZE = 13;
var MOBILE_MIN_FONT_SIZE = 11;
var DESKTOP_BASE_FONT_SIZE = 14;
var TERMINAL_FONT_FAMILY = "'Anymux Mono', 'Maple Mono NF CN', 'JetBrains Mono', 'Fira Code', 'Cascadia Code', 'Symbols Nerd Font Mono', ui-monospace, 'SFMono-Regular', 'Menlo', monospace";
/** How long a new terminal waits for the core font slice before drawing with the fallback. */
var CORE_FONT_WAIT_MS = 1500;
/** How long a socket may take to bring up its attach client before it counts as dropped. */
var TERMINAL_CONNECT_TIMEOUT_MS = 20000;
/** An explicitly selected Mosh attempt may also need cleanup and a safe SSH fallback. */
var MOSH_TERMINAL_CONNECT_TIMEOUT_MS = 60000;

/** The core slice, at most CORE_FONT_WAIT_MS: true, false (unusable) or null (timed out). */
function _coreFontWait() {
  if (typeof TerminalFonts !== 'undefined') return TerminalFonts.coreReady(CORE_FONT_WAIT_MS);
  if (!document.fonts || !document.fonts.load) return Promise.resolve(false);
  var load = Promise.all([
    document.fonts.load("400 14px 'Anymux Mono'"),
    document.fonts.load("700 14px 'Anymux Mono'"),
  ]).then(function () { return true; }, function () { return false; });
  return Promise.race([load, new Promise(function (resolve) {
    setTimeout(function () { resolve(false); }, CORE_FONT_WAIT_MS);
  })]);
}

/**
 * A core font that arrived after this terminal attached in the fallback does not
 * get applied by itself: the new cell size would change the grid, which redraws
 * everything and on a Windows host clears the screen with a second tmux client.
 * It waits for a change of size that happens anyway, and the next mount has it.
 */
function _applyLateCoreFont(term) {
  if (!term._lateCoreFont) return;
  term._lateCoreFont = false;
  term.options.fontFamily = TERMINAL_FONT_FAMILY;
  if (typeof term.clearTextureAtlas === 'function') term.clearTextureAtlas();
  term.refresh(0, term.rows - 1);
}

/**
 * The canvas never triggers unicode-range font loads, so look at what is on
 * screen and load the CJK / icon slices it needs, then rebuild the glyph
 * cache once a slice arrives.
 */
function _watchFontSlices(term) {
  if (typeof TerminalFonts === 'undefined') return;
  var scheduled = null;
  function scan() {
    scheduled = null;
    if (terminalState.term !== term) return;
    var buffer = term.buffer.active;
    var regular = '';
    var bold = '';
    var cell;
    for (var y = buffer.viewportY; y < buffer.viewportY + term.rows; y++) {
      var line = buffer.getLine(y);
      if (!line || !/[^\x00-ჿ]/.test(line.translateToString(true))) continue;
      for (var x = 0; x < line.length; x++) {
        cell = line.getCell(x, cell);
        var chars = cell && cell.getChars();
        if (!chars || chars.charCodeAt(0) < 0x1100) continue;
        if (cell.isBold()) bold += chars; else regular += chars;
      }
    }
    Promise.all([TerminalFonts.ensure(regular, 400), TerminalFonts.ensure(bold, 700)]).then(function (loaded) {
      if ((loaded[0] || loaded[1]) && terminalState.term === term) {
        if (typeof term.clearTextureAtlas === 'function') term.clearTextureAtlas();
        term.refresh(0, term.rows - 1);
      }
    });
  }
  function schedule() { if (!scheduled) scheduled = setTimeout(scan, 120); }
  term.onWriteParsed(schedule);
  term.onScroll(schedule);
  schedule();
}

function _isMobileTerminal() {
  return window.MobileUI ? window.MobileUI.isMobile() : window.innerWidth < 768;
}


function _calcTerminalFontSize(paneCols, paneRows, containerEl) {
  // FitAddon changes the grid to fit the viewport. Old tmux geometry must not
  // change typography when switching windows or opening the document dock.
  if (_isMobileTerminal()) {
    var mobileSize = MOBILE_BASE_FONT_SIZE + _getFontOffset();
    return Math.max(MOBILE_MIN_FONT_SIZE, Math.min(22, mobileSize));
  }

  var baseDesktop = (typeof Theme !== 'undefined' && Theme.getTerminalTypography && Theme.getTerminalTypography().fontSize) || DESKTOP_BASE_FONT_SIZE;
  return Math.max(8, Math.min(22, baseDesktop + _getFontOffset()));
}

// === Create xterm Terminal ===

function createTerminalInstance(paneCols, paneRows, nozoom) {
  var typo = (Theme.getTerminalTypography && Theme.getTerminalTypography()) || {};
  var term = new Terminal({
    theme: Theme.getTerminalTheme(),
    // Resolve contrast against each cell background, including TUI colors.
    minimumContrastRatio: 4.5,
    allowTransparency: !!(
      (Theme.isBackdropActive && Theme.isBackdropActive())
      || (Theme.getTransparency && Theme.getTransparency() > 0)
    ),
    fontFamily: 'monospace',
    fontSize: _calcTerminalFontSize(paneCols, paneRows),
    lineHeight: typo.lineHeight || 1.2,
    cursorStyle: typo.cursorStyle || 'block',
    cursorBlink: typo.cursorBlink !== false,
    scrollback: 5000,
    overviewRuler: { width: 0 },
    rescaleOverlappingGlyphs: true,
    // tmux runs with `mouse on`, so xterm forwards every drag to tmux and
    // DISABLES its own local selection. tmux then routes the drag to copy-mode
    // OR — if the pane runs a mouse-grabbing app (claude/vim/htop/less) — to
    // that APP, whose weak/absent drag-select is what stalls after a few chars
    // (same break in a native terminal, hence "tmux 内部异常时浏览器也异常").
    // The escape hatch is xterm's force-selection modifier (macOS: Option +
    // this option; Linux/Win: Shift), which bypasses both tmux and the app for
    // a clean LOCAL selection.
    //
    // ONLY enable it in zoom/tab mode, where xterm renders a single pane.
    // In split (nozoom) mode the grid holds ALL panes + borders, and xterm's
    // LINEAR selection is not pane-aware — Option+drag would select straight
    // across the `│` border into the next pane. Split mode must use tmux's own
    // pane-aware copy-mode instead (plain drag, or keyboard prefix+[).
    macOptionClickForcesSelection: !nozoom,
  });
  return term;
}

// === Connect WebSocket ===

function connectTerminalWs(paneId, term, nozoom, onReady) {
  // The adapter decides between the server-scoped and the legacy address; a
  // hardcoded /ws/terminal/:paneId would always attach to the local host.
  // Attach at the real size: on a Windows host a later change costs a new client.
  var wsUrl = TerminalTarget.wsUrl(paneId, nozoom, term.cols, term.rows);

  // Only one socket feeds a terminal; a reconnect takes over from the last one.
  if (term._socketListeners) term._socketListeners.forEach(function (remove) { remove(); });
  term._socketListeners = [];

  var ws = new WebSocket(wsUrl);
  var diagnosticServerId = TerminalTarget.serverId;
  var connectTimeoutMs = TERMINAL_CONNECT_TIMEOUT_MS;
  var shell = window.AppShell;
  if (diagnosticServerId && diagnosticServerId !== 'local' && shell && shell.server) {
    var server = shell.server(diagnosticServerId);
    if (server && server.kind === 'remote' && server.transport && server.transport.terminal === 'mosh') {
      // Health is a snapshot: its old failure may expire or be explicitly retried
      // while this socket opens. The selected route, not that snapshot, owns the budget.
      connectTimeoutMs = MOSH_TERMINAL_CONNECT_TIMEOUT_MS;
    }
  }
  if (window.Diagnostics) window.Diagnostics.watchSocket(ws, term, diagnosticServerId);
  if (term._trace) term._trace.connecting(term.cols, term.rows);

  // A dead link can leave the handshake or the attach hanging. Closing makes that
  // an ordinary drop, which reconnects. Once anything has arrived it is attached,
  // and nothing here may retry blindly.
  ws._connectTimer = setTimeout(function () {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
  }, connectTimeoutMs);

  ws.onopen = function () {
    if (ws._aborted || terminalState.term !== term) { _closeTerminalWs(ws); return; }
    if (term._trace) term._trace.mark('wsOpen');
    // Send initial resize
    _syncTerminalSize(ws, term, true);
  };

  ws.onmessage = function (e) {
    if (ws._aborted || terminalState.term !== term) { _closeTerminalWs(ws); return; }
    if (ws._ended) return;
    clearTimeout(ws._connectTimer);
    try {
      var msg = JSON.parse(e.data);
      if (msg.type === 'output') {
        term._legacyHydrated = true;
        if (term._trace) term._trace.output(msg.data);
        if (window.Diagnostics) window.Diagnostics.writeTerminal(term, msg.data, diagnosticServerId);
        else term.write(msg.data);
      } else if (msg.type === 'clipboard') {
        _copyToClipboard(msg.data);
      } else if (msg.type === 'ready') {
        if (term.options) { term.options.disableStdin = false; term.options.cursorBlink = true; }
        if (term._statusNotice) { term._statusNotice.remove(); term._statusNotice = null; }
        // `open` fires before the async pane check has installed the server's
        // message listener, so an early resize can be lost. At `ready` the PTY
        // is guaranteed to accept the final fitted dimensions.
        if (term._trace) term._trace.mark('ready');
        ws._sentCols = null;
        ws._sentRows = null;
        _syncTerminalSize(ws, term, true);
        if (onReady) onReady();
      } else if (msg.type === 'exit') {
        // Mosh reports a local transport failure before closing with 1011.
        // Keep its existing reconnect policy unless the client exited cleanly.
        if (msg.reason === 'mosh_client_exit' && msg.code !== 0) return;
        ws._exitReason = msg.reason;
        ws._ended = true;
        _showTerminalStatus(term, paneId, nozoom, msg.reason);
      } else if (msg.type === 'error') {
        ws._exitError = msg.message;
      }
    } catch (_err) {
      // Ignore parse errors
    }
  };

  ws.onclose = function (event) {
    clearTimeout(ws._connectTimer);
    if (terminalState.pendingWs === ws) terminalState.pendingWs = null;
    if (ws._aborted || terminalState.term !== term) return;
    if (ws._ended) return;
    // Clean close (1000) = tmux detached us: another client attached with `-d`
    // and took over, or the session ended. Reconnecting would just kick that
    // client back — an endless ping-pong between two web views. 1008/1013 are
    // permanent rejections (bad paneId / connection limit). Only auto-reconnect
    // on abnormal closures (1006 network drop / server crash / restart).
    if (event && (event.code === 1000 || event.code === 1008 || event.code === 1013)) {
      ws._ended = true;
      _showTerminalStatus(term, paneId, nozoom,
        event.code === 1000 ? ws._exitReason : 'rejected', ws._exitError);
      return;
    }
    if (terminalState.term === term && state.currentTab === 'terminal') {
      _showReconnectOverlay(term, paneId, nozoom);
    }
  };

  ws.onerror = function () {
    // Will trigger onclose
  };

  // Suppress mouse-move reports after right-click so tmux popup menus stay open.
  // SGR mouse move: \x1b[<35;X;YM (button 35 = no-button movement)
  // SGR mouse drag: \x1b[<32..34;X;YM (button held + movement)
  var _suppressMouseMove = false;
  var _sgrMoveRe = /^\x1b\[<(35|32|33|34);\d+;\d+[Mm]$/;

  // Mouse reports (wheel ticks, drags) come in bursts. Over a slow link each
  // one costs a frame and a tmux redraw, so a burst goes out as one message a
  // frame later; consecutive motion reports keep only the latest position.
  // Keys flush pending mouse reports first, so the order never changes.
  var _pendingMouse = [];
  var _mouseTimer = null;
  var _sgrMouseRe = /^(?:\x1b\[<\d+;\d+;\d+[Mm])+$/;
  function _flushMouse() {
    if (_mouseTimer) { clearTimeout(_mouseTimer); _mouseTimer = null; }
    if (!_pendingMouse.length) return;
    var batch = _pendingMouse.join('');
    _pendingMouse = [];
    if (!ws._ended && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'input', data: batch }));
  }
  function _queueMouse(data) {
    data.match(/\x1b\[<\d+;\d+;\d+[Mm]/g).forEach(function (seq) {
      var last = _pendingMouse[_pendingMouse.length - 1];
      var button = seq.slice(3, seq.indexOf(';'));
      if (last && _sgrMoveRe.test(seq) && _sgrMoveRe.test(last) && last.slice(3, last.indexOf(';')) === button) {
        _pendingMouse[_pendingMouse.length - 1] = seq;
      } else {
        _pendingMouse.push(seq);
      }
    });
    if (!_mouseTimer) _mouseTimer = setTimeout(_flushMouse, 16);
  }

  var dataListener = term.onData(function (data) {
    if (ws._ended || ws.readyState !== WebSocket.OPEN) return;
    if (_suppressMouseMove && _sgrMoveRe.test(data)) return;
    if (_sgrMouseRe.test(data)) { _queueMouse(data); return; }
    _flushMouse();

    var ime = term._imeController;
    if (ime) {
      data = ime.normalizeInputData(data);
      if (ime.isComposing() || ime.shouldSuppressData(data)) return;
    } else if (term._imeComposing) {
      return;
    }

    if (typeof terminalState !== 'undefined' && terminalState && terminalState._applyStickyInput) {
      data = terminalState._applyStickyInput(data);
    }

    ws.send(JSON.stringify({ type: 'input', data: data }));
  });
  if (dataListener) term._socketListeners.push(function () { dataListener.dispose(); });

  // Track right-click on terminal element
  var termEl = term.element;
  if (termEl) {
    var onMouseDown = function (e) {
      if (e.button === 2) _suppressMouseMove = true;
      if (e.button === 0) _suppressMouseMove = false;
    };
    termEl.addEventListener('mousedown', onMouseDown, true);

    // Desktop local-selection copy. In zoom/tab mode (single pane rendered)
    // macOptionClickForcesSelection is on, so Option/Alt+drag (Mac) or
    // Shift+drag (Linux/Win) makes a LOCAL xterm selection that bypasses both
    // tmux and any mouse-grabbing app in the pane (immune to live-output
    // repaints, edge-drops, copy-mode state). xterm's selection lives on the
    // canvas, not the DOM, so Cmd/Ctrl+C can't grab it — copy it on release.
    //   - Plain drag forwards to tmux → xterm selection stays empty here → no
    //     double-copy against tmux's OSC 52 path.
    //   - Split (nozoom) mode: macOptionClickForcesSelection is OFF, so xterm
    //     never makes a selection → getSelection() is empty → this is inert.
    //     Split mode relies on tmux's pane-aware copy-mode instead.
    var onMouseUp = function () {
      if (_isMobileTerminal()) return; // mobile has its own selection UI
      var text = term.getSelection();
      if (text) _copyToClipboard(text);
    };
    termEl.addEventListener('mouseup', onMouseUp);
    term._socketListeners.push(function () {
      termEl.removeEventListener('mousedown', onMouseDown, true);
      termEl.removeEventListener('mouseup', onMouseUp);
    });
  }

  return ws;
}

// === Render Terminal View ===

function _terminalToolIcon(paths) {
  return '<svg class="terminal-tool-icon" viewBox="0 0 24 24" fill="none"'
    + ' stroke="currentColor" stroke-width="1.8" stroke-linecap="round"'
    + ' stroke-linejoin="round" aria-hidden="true" focusable="false">'
    + paths + '</svg>';
}

function _terminalFontIcon(sign) {
  return '<span class="terminal-font-glyph" aria-hidden="true">A'
    + '<span>' + sign + '</span></span>';
}

function _watchTerminalViewport(container) {
  if (terminalState._resizeHandler) window.removeEventListener('resize', terminalState._resizeHandler);
  var desktop = !_isMobileTerminal();
  terminalState._resizeHandler = function () {
    if (desktop === (!_isMobileTerminal())) return;
    if (state.currentTab !== 'terminal' || !container || !container.isConnected) return;
    renderTerminal(container);
  };
  window.addEventListener('resize', terminalState._resizeHandler);
}

/**
 * @param {Element} container
 * @param {{ panes?: Array, verifyPanes?: boolean }} [known] panes the caller already
 *   holds, so the attach need not wait for another request. The server still checks
 *   the pane before attaching. verifyPanes: they may be old, so ask in the background.
 */
function renderTerminal(container, known) {
  // Cleanup previous terminal resources without removing body class
  _cleanupTerminalResources();
  // Remember where we were mounted; cleanup leaves this alone so re-renders and
  // the resize handler can find the real container instead of hidden #content.
  if (container) terminalState.mountContainer = container;
  var renderVersion = terminalState.renderVersion;
  // Watch before fetching: a breakpoint can change while panes are loading.
  _watchTerminalViewport(container);
  var displayMode = _isMobileTerminal() ? 'tab' : _terminalMode;

  // Reset scroll position — if #content was scrolled (e.g. long window list),
  // the terminal header would be pushed above the visible area.
  container.scrollTop = 0;

  if (!state.currentSession || !_isValidWindowIndex(state.currentWindow)) {
    state.currentWindow = null;
    state.currentPane = null;
    if (typeof saveNavState === 'function') saveNavState();
    container.innerHTML =
      '<div class="terminal-empty-state" role="status">' +
      '<p>未选择终端窗口</p>' +
      '</div>';
    return;
  }

  // Reset page-level scroll (windows list may have scrolled <body>)
  // and lock body for mobile terminal layout
  window.scrollTo(0, 0);
  document.body.classList.add('terminal-active');

  // Build the terminal view structure
  container.innerHTML =
    '<div class="terminal-view">' +
    '<div class="terminal-header">' +
    '<div class="terminal-header-pills"></div>' +
    '<span class="terminal-header-title"></span>' +
    '<div class="terminal-header-actions" role="toolbar" aria-label="终端控制">' +
    '<button type="button" class="btn terminal-tool-btn terminal-refresh-btn" title="刷新终端" aria-label="刷新终端">' +
    _terminalToolIcon('<path d="M20 11a8 8 0 1 0-2.34 5.66"/><path d="M20 4v7h-7"/>') + '</button>' +
    '<div class="terminal-mode-toggle" role="group" aria-label="终端布局模式">' +
    '<button type="button" class="btn terminal-tool-btn terminal-mode-opt' + (displayMode === 'tab' ? ' active' : '') + '" data-mode="tab" title="标签页模式" aria-label="标签页模式" aria-pressed="' + (displayMode === 'tab' ? 'true' : 'false') + '">' +
    _terminalToolIcon('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><path d="M7 6.5h4"/>') + '</button>' +
    '<button type="button" class="btn terminal-tool-btn terminal-mode-opt' + (displayMode === 'split' ? ' active' : '') + '" data-mode="split" title="分屏模式 · 再点一次打开布局选择器" aria-label="分屏模式" aria-pressed="' + (displayMode === 'split' ? 'true' : 'false') + '">' +
    _terminalToolIcon('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18"/><path d="M3 12h18"/>') + '</button>' +
    '</div>' +
    '<div class="terminal-font-toggle" role="group" aria-label="终端字号">' +
    '<button type="button" class="btn terminal-tool-btn terminal-font-btn" data-dir="-1" title="减小字号" aria-label="减小字号">' + _terminalFontIcon('\u2212') + '</button>' +
    '<button type="button" class="btn terminal-tool-btn terminal-font-btn" data-dir="1" title="增大字号" aria-label="增大字号">' + _terminalFontIcon('+') + '</button>' +
    '</div>' +
    '<button type="button" class="btn terminal-tool-btn terminal-split-btn" title="新增分屏" aria-label="新增分屏">' +
    _terminalToolIcon('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18"/><path d="M16.5 9v6"/><path d="M13.5 12h6"/>') + '</button>' +
    '<button type="button" class="btn terminal-tool-btn terminal-label-btn" title="设置当前窗格标签" aria-label="设置当前窗格标签">' +
    _terminalToolIcon('<path d="M20.59 13.41 11 3.83V3H4v7h.83l9.58 9.59a2 2 0 0 0 2.82 0l3.36-3.36a2 2 0 0 0 0-2.82Z"/><circle cx="7.5" cy="6.5" r="1"/>') + '</button>' +
    '<button type="button" class="btn terminal-tool-btn terminal-open-buf-btn" title="从 tmux 缓冲区打开文件 (' + (/(Mac|iPhone|iPad|iPod)/i.test((navigator && (navigator.platform || navigator.userAgent)) || '') ? '⌘⇧O' : 'Ctrl+Shift+O') + ')" aria-label="从 tmux 缓冲区打开文件">' +
    _terminalToolIcon('<path d="M3 6h6l2 2h10v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M3 10h18"/>') + '</button>' +
    '<button type="button" class="btn terminal-tool-btn terminal-popout-btn" title="在新窗口打开" aria-label="在新窗口打开">' +
    _terminalToolIcon('<path d="M15 3h6v6"/><path d="m10 14 11-11"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>') + '</button>' +
    '<button type="button" class="btn terminal-tool-btn terminal-fullscreen-btn" title="全屏" aria-label="全屏">' +
    _terminalToolIcon('<path d="M8 3H3v5"/><path d="M16 3h5v5"/><path d="M8 21H3v-5"/><path d="M16 21h5v-5"/>') + '</button>' +
    '</div>' +
    '</div>' +
    '<div class="terminal-pane-switcher"></div>' +
    '<div class="terminal-container"></div>' +
    '<button type="button" class="btn terminal-exit-fullscreen-btn" title="退出全屏" aria-label="退出全屏" style="display:none;">&times; 退出全屏</button>' +
    '</div>';

  var view = container.querySelector('.terminal-view');
  if (_isMobileTerminal()) terminalState._mobileControlsCleanup = _createFabPanel(view);
  var titleEl = view.querySelector('.terminal-header-title');
  // Captured now rather than re-queried later: the shell may relocate this node
  // into the single Window Bar before the asynchronous pane fetch resolves.
  var headerPillsEl = view.querySelector('.terminal-header-pills');
  var paneSwitcher = view.querySelector('.terminal-pane-switcher');
  if (_isMobileTerminal() && !(window.MsApp && window.MsApp.embedTerminalChrome)) {
    headerPillsEl.classList.add('mobile-pane-strip');
  }
  var termContainer = view.querySelector('.terminal-container');
  terminalState.termContainer = termContainer;
  var resolveLegacyServerId = function () {
    var raw = window.TerminalTarget?.serverId;
    return (typeof raw === 'function' ? raw.call(window.TerminalTarget) : raw) || 'local';
  };
  if (!window.__anymuxLegacyBannerDismissed
    && window.AppShell?.health?.(resolveLegacyServerId())?.capabilities?.windowStream?.available === true
    && window.Workbench?.create) {
    var notice = document.createElement('div');
    notice.className = 'legacy-terminal-notice';
    notice.setAttribute('role', 'status');
    var msg = document.createElement('span');
    msg.textContent = '当前为兼容终端视图';
    var switchBtn = document.createElement('button');
    switchBtn.type = 'button';
    switchBtn.className = 'btn btn-sm legacy-terminal-switch';
    switchBtn.textContent = '切换到工作台';
    switchBtn.addEventListener('click', function () {
      var sid = resolveLegacyServerId();
      var ws = window.AppShell?.workspace?.(sid);
      var session = window.AppShell?._findSession?.(ws, window.TerminalTarget?.sessionId)
        || (ws?.sessions || []).find(function (s) { return s.id === state.currentSession || s.name === state.currentSession; });
      var win = (session?.windows || []).find(function (w) {
        return (window.TerminalTarget?.windowId && w.id === window.TerminalTarget.windowId)
          || String(w.index) === String(state.currentWindow)
          || w.id === state.currentWindow;
      });
      if (!session || !ws?.instanceId || !win) return;
      var existing = (window.Workbench.list?.(sid) || []).find(function (item) {
        return item.instanceId === ws.instanceId && item.sessionId === session.id && item.windowId === win.id;
      });
      Promise.resolve(existing || window.Workbench.create({
        serverId: sid,
        sessionId: session.id,
        instanceId: ws.instanceId,
        windowId: win.id,
        title: win.name || session.name,
      })).then(function (created) {
        if (created?.id) window.Workbench.open(created.id);
      }).catch(function () {});
    });
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn btn-sm legacy-terminal-dismiss';
    closeBtn.setAttribute('aria-label', '关闭提示');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', function () {
      window.__anymuxLegacyBannerDismissed = true;
      notice.remove();
    });
    notice.append(msg, switchBtn, closeBtn);
    termContainer.parentNode.insertBefore(notice, termContainer);
  }
  var exitFsBtn = view.querySelector('.terminal-exit-fullscreen-btn');

  // Set title
  titleEl.textContent = escapeHtml(state.currentSession) + ' : ' + state.currentWindow;

  // Font size buttons
  view.querySelectorAll('.terminal-font-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var dir = parseInt(btn.getAttribute('data-dir'), 10);
      _adjustFontSize(dir);
    });
  });

  // Split button
  async function doSplit(direction, extraOpts) {
    var label;
    if (typeof showPrompt === 'function') {
      var raw = await showPrompt({
        title: '新建窗格',
        placeholder: '名称（可留空）',
        value: '',
        confirmText: '确定',
        maxLength: 32,
      });
      if (raw === null) return;
      label = String(raw).trim().slice(0, 32);
    }
    TerminalTarget.splitPane(state.currentSession, state.currentWindow, state.currentPane, direction, label, extraOpts)
      .then(function (created) {
        if (created && (created.id || created.paneId)) {
          state.currentPane = created.id || created.paneId;
        }
        // Gone elsewhere meanwhile: rendering here would throw away that terminal.
        if (renderVersion === terminalState.renderVersion) renderTerminal(container);
      })
      .catch(function (err) {
        showAlert({ title: '分割窗格失败', message: err.message });
      });
  }

  view.querySelector('.terminal-refresh-btn').addEventListener('click', function () {
    // Refetch this server's workspace and re-render in place.
    if (window.MsApp && typeof window.MsApp.refreshCurrentTerminal === 'function') {
      window.MsApp.refreshCurrentTerminal();
    }
  });



  view.querySelector('.terminal-split-btn').addEventListener('click', function (e) {
    // Mobile: create standalone parked pane without yanking desktop's active stage pane
    if (_isMobileTerminal()) {
      doSplit('vertical', { mode: 'standalone', keepStage: true });
      return;
    }

    // Desktop: show popup to choose direction
    var btn = e.currentTarget;
    var existing = view.querySelector('.split-popup');
    if (existing) {
      if (typeof existing._closeSplitPopup === 'function') existing._closeSplitPopup(false);
      else existing.remove();
      return;
    }

    var popup = document.createElement('div');
    popup.className = 'split-popup';
    popup.setAttribute('role', 'menu');
    popup.setAttribute('aria-label', '选择分屏方向');
    popup.innerHTML =
      '<button type="button" role="menuitem" class="btn split-popup-btn" data-dir="horizontal">&#x2194; 水平分割</button>' +
      '<button type="button" role="menuitem" class="btn split-popup-btn" data-dir="vertical">&#x2195; 垂直分割</button>';

    btn.setAttribute('aria-expanded', 'true');
    btn.parentElement.appendChild(popup);

    function removePopup(restoreFocus) {
      if (!popup.isConnected) return;
      popup.remove();
      btn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('click', onOutsideClick, true);
      document.removeEventListener('keydown', onPopupKeydown, true);
      if (restoreFocus && btn.isConnected) btn.focus({ preventScroll: true });
    }
    popup._closeSplitPopup = removePopup;

    popup.querySelectorAll('.split-popup-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        removePopup(false);
        doSplit(b.getAttribute('data-dir'));
      });
    });

    function onOutsideClick(ev) {
      if (!popup.contains(ev.target) && ev.target !== btn) {
        removePopup(false);
      }
    }
    function onPopupKeydown(ev) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        removePopup(true);
      }
    }
    setTimeout(function () {
      if (!popup.isConnected) return;
      document.addEventListener('click', onOutsideClick, true);
      document.addEventListener('keydown', onPopupKeydown, true);
    }, 0);
  });

  // Set a label on the current pane — always available (works for single-pane
  // and split modes where no pane pills are shown).
  view.querySelector('.terminal-label-btn').addEventListener('click', function (e) {
    e.stopPropagation();
    if (typeof _promptSetActivePaneLabel === 'function') {
      _promptSetActivePaneLabel(state.currentSession, state.currentWindow);
    }
  });

  // Mode toggle: click to switch mode; if already in split mode, open layout picker
  view.querySelectorAll('.terminal-mode-opt').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var mode = btn.getAttribute('data-mode');
      if (mode === _terminalMode) {
        // Already in this mode — split button opens layout picker
        if (mode === 'split' && typeof LayoutPicker !== 'undefined') {
          LayoutPicker.open();
        }
        return;
      }
      _terminalMode = mode;
      try { localStorage.setItem('tmux_terminal_mode', mode); } catch (_e) {}
      renderTerminal(container);
    });
  });

  // Open file from tmux paste buffer
  view.querySelector('.terminal-open-buf-btn').addEventListener('click', function () {
    _openFilePreviewFromBuffer();
  });

  // Pop-out button
  view.querySelector('.terminal-popout-btn').addEventListener('click', function () {
    if (_isMobileTerminal() && window.Router) {
      // Reuse the complete phone workbench, including its input deck and server.
      var workspaceUrl = new URL(window.location.href);
      workspaceUrl.searchParams.delete('standalone');
      var currentRoute = window.Router.current();
      var popoutRoute = Object.assign({}, currentRoute, {
        params: Object.assign({}, currentRoute.params, { paneId: state.currentPane }),
      });
      workspaceUrl.hash = window.Router.serialize(popoutRoute);
      window.open(workspaceUrl.href, '_blank');
      return;
    }
    // terminal.html addresses a pane by id alone, which only means anything on
    // the local server.
    if (TerminalTarget.isRemote()) {
      _showToast('远端服务器暂不支持在新窗口打开');
      return;
    }
    if (state.currentPane) {
      var url = '/terminal.html?pane=' + encodeURIComponent(state.currentPane);
      var nativeWindow = window.webkit && window.webkit.messageHandlers
        && (window.webkit.messageHandlers.anymuxOpenWindow || window.webkit.messageHandlers.tmuxPanelOpenWindow);
      if (nativeWindow && typeof nativeWindow.postMessage === 'function') {
        nativeWindow.postMessage({ url: url, title: 'Tmux Terminal', width: 800, height: 600 });
      } else {
        window.open(url, '_blank', 'width=800,height=600');
      }
    }
  });

  // Fullscreen button
  view.querySelector('.terminal-fullscreen-btn').addEventListener('click', function () {
    toggleFullscreen();
    exitFsBtn.style.display = terminalState.isFullscreen ? 'block' : 'none';
  });

  // Exit fullscreen button (floating)
  exitFsBtn.addEventListener('click', function () {
    exitFullscreen();
    exitFsBtn.style.display = 'none';
    if (terminalState.fitAddon) {
      setTimeout(function () { terminalState.fitAddon.fit(); }, 100);
    }
  });

  // The shell owns the single Window Bar. This runs on every render — including
  // the re-renders triggered by pane switch, split, close and viewport changes —
  // so a second header can never reappear.
  if (window.MsApp && typeof window.MsApp.embedTerminalChrome === 'function') {
    window.MsApp.embedTerminalChrome(view);
  }

  // Fetch panes and set up terminal. Always asynchronous, known panes included: the
  // caller gets to set up the dock first, and the terminal measures the final space.
  var knownPanes = known && known.panes;
  (knownPanes ? Promise.resolve(knownPanes) : TerminalTarget.listPanes(state.currentSession, state.currentWindow))
    .then(function (panes) {
      if (renderVersion !== terminalState.renderVersion || !view.isConnected) return;
      if (typeof TerminalTrace !== 'undefined') TerminalTrace.mark('panes', { known: !!knownPanes });
      state.panes = panes;

      // If no current pane or current pane not in this window, pick first
      if (!state.currentPane || !panes.some(function (p) { return p.id === state.currentPane; })) {
        state.currentPane = panes.length > 0 ? panes[0].id : null;
      }

      var useSplit = _terminalMode === 'split' && panes.length > 1 && !_isMobileTerminal()
        && TerminalTarget.supportsTmuxActions();

      // Render pane pills only in tab mode — split mode shows all panes natively
      if (panes.length > 1 && !useSplit) {
        renderPanePills(headerPillsEl, panes, state.currentPane, switchPane);
      }

      // Hide mode toggle when only 1 pane
      if (panes.length <= 1) {
        var toggle = view.querySelector('.terminal-mode-toggle');
        if (toggle) toggle.style.display = 'none';
      }

      // Mount terminal — split mode uses nozoom (tmux renders native splits)
      if (state.currentPane) {
        _mountTerminal(termContainer, useSplit);
      } else {
        termContainer.innerHTML =
          '<div class="terminal-empty-state" role="status">暂无可用窗格</div>';
      }
    })
    .catch(function (err) {
      if (renderVersion !== terminalState.renderVersion || !view.isConnected) return;
      termContainer.innerHTML =
        '<div class="terminal-empty-state is-error" role="alert">' +
        '加载窗格失败：' + escapeHtml(err.message) +
        '</div>';
    });

  if (knownPanes && known.verifyPanes) {
    TerminalTarget.listPanes(state.currentSession, state.currentWindow).then(function (panes) {
      if (renderVersion !== terminalState.renderVersion || !view.isConnected) return;
      var ids = function (list) { return list.map(function (pane) { return pane.id; }).join(); };
      if (ids(panes) !== ids(knownPanes)) renderTerminal(container);
    }).catch(function () { /* the attach has its own check; this one only keeps the list current */ });
  }
}

var _imeSegmenter = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

function _splitImeGraphemes(str) {
  if (!str) return [];
  if (_imeSegmenter) {
    var units = [];
    var it = _imeSegmenter.segment(str)[Symbol.iterator]();
    for (var step = it.next(); !step.done; step = it.next()) {
      units.push(step.value.segment);
    }
    return units;
  }
  return Array.from(str);
}

function _popLastImeGrapheme(str) {
  if (!str) return '';
  var units = _splitImeGraphemes(str);
  if (units.length <= 1) return '';
  units.pop();
  return units.join('');
}

function _diffTextareaValue(oldValue, newValue) {
  var prev = typeof oldValue === 'string' ? oldValue : '';
  var next = typeof newValue === 'string' ? newValue : '';
  if (prev === next) return '';
  if (!prev) return next;
  var oldUnits = _splitImeGraphemes(prev);
  var newUnits = _splitImeGraphemes(next);
  var minLen = Math.min(oldUnits.length, newUnits.length);
  var prefix = 0;
  while (prefix < minLen && oldUnits[prefix] === newUnits[prefix]) prefix++;
  var delCount = oldUnits.length - prefix;
  var suffix = newUnits.slice(prefix).join('');
  return (delCount > 0 ? '\x7f'.repeat(delCount) : '') + suffix;
}

var _LEGACY_DRAFT_KEY = 'anymux:mobile-ime-drafts:v1';
var _LEGACY_DRAFT_MAX_ENTRIES = 32;
var _LEGACY_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
var _LEGACY_DRAFT_MAX_CHARS = 2000;
var _LEGACY_BOX_RULE_TRIMMED_RE = /^[╭┌┏╔╰└┗╚]?[─━═⎯▔▁╌╍┄┅┈┉]+(?:[ \t]+[─━═⎯▔▁╌╍┄┅┈┉]+)*[╮┐┓╗╯┘┛╝]?$/;
var _LEGACY_STATUS_LINE_RE = /^\s*[●○◆✓✔✅✗✘❌⚠\u2801-\u28FF]/;
var _LEGACY_TRAY_MORE_LINE_RE = /^\s*(?:[↓↑▸▾]\s*\d+\s+more\b|\+\d+\s+more\b)/i;
var _LEGACY_FOOTER_LINE_RE = /(?:\?\s*for\s+shortcuts|\besc\s+(?:to\s+(?:cancel|interrupt)|中断|取消)|\bcontext\s+left\b|\bctx\s*[█▓░▒·\s]*\d+(?:\.\d+)?%|\bcontext:\s*\d+%|·\s*Orchestrator\s*·|\bPress\s+up\s+to\s+edit\s+queued\s+messages\b|\b(?:bypass\s+permissions|accept\s+edits|shift\+tab|ctrl\+c\s+to|f2\s+to\s+view)\b|\b\d+\s+task\(s\)\s*·\s*\/tasks\b)/i;
var _LEGACY_PASSWORD_KEYWORD_RE = /(?:password|passphrase|pin|otp|passcode|密码|口令)/i;
var _LEGACY_EN_WORD_RE = /^[\w.-]+$/;
var _LEGACY_EN_CORE_WORD_RE = /^(?:password|passphrase|pin|otp|passcode)$/i;
var _LEGACY_ZH_VERB_RE = /^(?:\[sudo\]\s*)?(?:请(?:您)?)?\s*(?:先|再|重新|再次|继续)?\s*(?:输入|填写|提供|确认|验证|键入)/;
var _LEGACY_ZH_PLAIN_PREFIX_RE = /^(?:\[sudo\]\s*)?(?:(?:您的|当前|新的?|旧|管理员|用户|登录|系统|解锁|私钥|密钥|支付|交易|开机|锁屏|根|sudo|ssh|root)\s*){0,4}$/i;
var _LEGACY_PROMPT_RE = /^(?:(?:[^\s]{1,48}\s+){0,3}?[^\s]{0,48}?[❯›>$#%➜λ](?:\s+|$)|(?:⌸\s*)[❯›>$#%➜λ](?:\s+|$))/;

function _isLegacyBoxRuleLine(text) {
  var s = String(text || '').trim();
  return s.length > 0 && _LEGACY_BOX_RULE_TRIMMED_RE.test(s);
}

function _isLegacyPasswordPromptText(text) {
  var s = String(text || '').trim();
  if (!s) return false;
  var colonIdx = s.search(/[:：]/);
  if (colonIdx <= 0) return false;
  var label = s.slice(0, colonIdx).trim();
  if (!label || !_LEGACY_PASSWORD_KEYWORD_RE.test(label)) return false;

  var enLabel = label.replace(/^\[sudo\]\s+/i, '');
  var tokens = enLabel.split(/\s+/);
  var kwIdx = -1;
  for (var i = 0; i < tokens.length && i <= 8; i++) {
    if (_LEGACY_EN_CORE_WORD_RE.test(tokens[i])) {
      kwIdx = i;
      break;
    }
  }
  if (kwIdx >= 0) {
    var prefixOk = true;
    for (var j = 0; j < kwIdx; j++) {
      if (!_LEGACY_EN_WORD_RE.test(tokens[j])) {
        prefixOk = false;
        break;
      }
    }
    if (prefixOk && (kwIdx === tokens.length - 1 || (kwIdx + 1 < tokens.length && tokens[kwIdx + 1].toLowerCase() === 'for'))) {
      return true;
    }
  }

  if (/(?:密码|口令)$/.test(label)) {
    var beforeKw = label.slice(0, -2).trim();
    if (!beforeKw) return true;
    if (_LEGACY_ZH_VERB_RE.test(beforeKw)) {
      var afterVerb = beforeKw.replace(_LEGACY_ZH_VERB_RE, '').trim();
      if (afterVerb.length <= 24 && /^[\u4e00-\u9fffA-Za-z0-9._\-\s]*$/.test(afterVerb)) {
        return true;
      }
    }
    if (beforeKw.length <= 16 && _LEGACY_ZH_PLAIN_PREFIX_RE.test(beforeKw)) {
      return true;
    }
  }
  return false;
}
var _LEGACY_DISTINCTIVE_PROMPT_RE = /^\s*(?:[│┃║▌▎]\s*)?(?:⌸\s*❯|❯|›)(?:\s|$)/;
var _LEGACY_APPROVAL_OPTION_RE = /^\s*(?:[│┃║▌▎]\s*)?(?:❯|▸|›|>)\s*\d+\.\s*\S/;
var _LEGACY_AGENT_PROMPT_RE = /^\s*(?:[│┃║▌▎]\s*)?(?:⌸\s*)?(?:❯|›|>)(?:\s|$)/;

function _isLegacyFooterOrStatusLine(text) {
  var s = String(text || '')
    .replace(/^\s*[│┃║▌▎]\s?/, '')
    .replace(/\s?[│┃║▌▎]\s*$/, '')
    .trim();
  if (!s) return false;
  return _LEGACY_STATUS_LINE_RE.test(s) || _LEGACY_TRAY_MORE_LINE_RE.test(s) || _LEGACY_FOOTER_LINE_RE.test(s);
}

function _readLegacyRowVisible(line, cols, stopAtCol, preserveSpace) {
  if (!line) return '';
  if (typeof line.getCell !== 'function') {
    var raw = typeof line.translateToString === 'function' ? line.translateToString(true) : '';
    return preserveSpace ? raw : raw.replace(/\s+$/, '');
  }
  var limit = cols;
  if (typeof stopAtCol === 'number' && stopAtCol >= 0 && stopAtCol < cols) {
    var hasTrailing = false;
    for (var c = stopAtCol; c < cols; c++) {
      var tc = line.getCell(c);
      if (!tc) break;
      if (typeof tc.getWidth === 'function' && tc.getWidth() === 0) continue;
      if (typeof tc.isDim === 'function' && tc.isDim()) continue;
      var tch = typeof tc.getChars === 'function' ? tc.getChars() : '';
      if (tch && tch.trim() && !/^[│┃║▌▎]$/.test(tch)) {
        hasTrailing = true;
        break;
      }
    }
    if (!hasTrailing) limit = stopAtCol;
  }
  var out = '';
  for (var i = 0; i < limit; i++) {
    var cell = line.getCell(i);
    if (!cell) break;
    if (typeof cell.getWidth === 'function' && cell.getWidth() === 0) continue;
    if (typeof cell.isDim === 'function' && cell.isDim()) {
      out += ' ';
      continue;
    }
    var ch = typeof cell.getChars === 'function' ? cell.getChars() : '';
    out += ch === '' ? ' ' : ch;
  }
  return preserveSpace ? out : out.replace(/\s+$/, '');
}

function _findLegacyInverseCursorStopCol(line, cols) {
  if (!line || typeof line.getCell !== 'function') return null;
  var invCol = -1;
  for (var c = 0; c < cols; c++) {
    var cell = line.getCell(c);
    if (!cell) break;
    if (typeof cell.isInverse === 'function' && cell.isInverse()) {
      invCol = c;
    }
  }
  if (invCol < 0) return null;
  for (var c2 = invCol + 1; c2 < cols; c2++) {
    var cell2 = line.getCell(c2);
    if (!cell2) break;
    if (typeof cell2.isDim === 'function' && cell2.isDim()) continue;
    var ch = typeof cell2.getChars === 'function' ? cell2.getChars() : '';
    if (ch && ch.trim() && !/^[│┃║▌▎]$/.test(ch)) return null;
  }
  return invCol;
}

function _verifyLegacyDraftPresentInTerminal(term, draft) {
  if (typeof draft !== 'string' || !draft || !draft.trim() || draft.length > _LEGACY_DRAFT_MAX_CHARS) {
    return false;
  }
  var buf = term && term.buffer && term.buffer.active;
  var rows = Number(term && term.rows) || 0;
  var cols = Number(term && term.cols) || 0;
  if (!buf || rows <= 0 || cols <= 0 || typeof buf.getLine !== 'function') return false;

  var baseY = Math.max(0, Number(buf.baseY) || 0);
  var cursorY = Number.isInteger(buf.cursorY) ? buf.cursorY : -1;
  var cursorX = Number.isInteger(buf.cursorX) ? buf.cursorX : -1;
  var cursorHidden = Boolean(term._core && term._core.coreService && term._core.coreService.isCursorHidden);
  var cursorAbsRow = !cursorHidden && cursorY >= 0 && cursorY < rows ? baseY + cursorY : -1;

  var lastVisRow = -1;
  for (var vr = baseY + rows - 1; vr >= baseY; vr--) {
    if (_readLegacyRowVisible(buf.getLine(vr), cols, null, false)) {
      lastVisRow = vr;
      break;
    }
  }
  var anchorRow = cursorAbsRow >= baseY && cursorAbsRow < baseY + rows ? cursorAbsRow : lastVisRow;
  if (anchorRow < baseY || cursorAbsRow > lastVisRow) return false;

  var effectiveAnchor = anchorRow;
  var skippedFooter = 0;
  var sawFooter = false;
  while (effectiveAnchor > baseY && skippedFooter < 6) {
    var fVis = _readLegacyRowVisible(buf.getLine(effectiveAnchor), cols, null, false);
    if (_isLegacyBoxRuleLine(fVis)) break;
    if (fVis) {
      if (!_isLegacyFooterOrStatusLine(fVis)) break;
      if (_LEGACY_FOOTER_LINE_RE.test(fVis)) sawFooter = true;
    } else if (skippedFooter === 0) {
      break;
    }
    effectiveAnchor -= 1;
    skippedFooter += 1;
  }

  var startRow = baseY;
  var endRow = baseY + rows - 1;
  var isBoxed = false;
  var anchorVis = _readLegacyRowVisible(buf.getLine(effectiveAnchor), cols, null, false);
  if (_isLegacyBoxRuleLine(anchorVis)) {
    var minScan = Math.max(baseY, effectiveAnchor - 12);
    var boxEnd = effectiveAnchor;
    var skippedBottom = 0;
    while (boxEnd > minScan && skippedBottom < 4) {
      var bottomLine = buf.getLine(boxEnd);
      if (!bottomLine || !bottomLine.isWrapped) break;
      var bottomVis = _readLegacyRowVisible(bottomLine, cols, null, false);
      if (!bottomVis || !_isLegacyBoxRuleLine(bottomVis)) break;
      boxEnd -= 1;
      skippedBottom += 1;
    }
    boxEnd -= 1;
    var topRule = -1;
    for (var b = boxEnd; b >= minScan; b--) {
      var bVis = _readLegacyRowVisible(buf.getLine(b), cols, null, false);
      if (bVis && _isLegacyBoxRuleLine(bVis)) {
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
  } else if (cursorAbsRow >= baseY && cursorAbsRow < baseY + rows) {
    if (skippedFooter > 0) {
      var minVisScan = Math.max(baseY, effectiveAnchor - 6);
      var contiguousVisTop = effectiveAnchor;
      for (var vr2 = effectiveAnchor; vr2 >= minVisScan; vr2--) {
        var vVis2 = _readLegacyRowVisible(buf.getLine(vr2), cols, null, false);
        if (!vVis2 || _isLegacyBoxRuleLine(vVis2) || _isLegacyFooterOrStatusLine(vVis2)) {
          break;
        }
        contiguousVisTop = vr2;
      }
      startRow = contiguousVisTop;
      endRow = effectiveAnchor;
    } else {
      startRow = effectiveAnchor;
      endRow = effectiveAnchor;
      var climbed = 0;
      while (startRow > baseY && climbed < 12) {
        var cur = buf.getLine(startRow);
        if (!cur || !cur.isWrapped) break;
        startRow -= 1;
        climbed += 1;
      }
      var startVis = _readLegacyRowVisible(buf.getLine(startRow), cols, null, false);
      if (!_LEGACY_AGENT_PROMPT_RE.test(startVis)) {
        var minPromptRow = Math.max(baseY, effectiveAnchor - 8);
        for (var pr = startRow - 1; pr >= minPromptRow; pr--) {
          var pVis = _readLegacyRowVisible(buf.getLine(pr), cols, null, false);
          if (!pVis || _isLegacyBoxRuleLine(pVis) || _isLegacyFooterOrStatusLine(pVis) || _LEGACY_APPROVAL_OPTION_RE.test(pVis)) {
            break;
          }
          if (_LEGACY_AGENT_PROMPT_RE.test(pVis)) {
            var pNearCursor = Math.abs(cursorAbsRow - pr) <= 2;
            var pDistinctive = _LEGACY_DISTINCTIVE_PROMPT_RE.test(pVis) && (lastVisRow - pr) <= 6;
            if (pNearCursor || pDistinctive) {
              startRow = pr;
            }
            break;
          }
        }
      }
    }
  } else {
    var minHiddenScan = Math.max(baseY, effectiveAnchor - 12);
    var contiguousHiddenTop = effectiveAnchor;
    for (var hr = effectiveAnchor; hr >= minHiddenScan; hr--) {
      var hVis = _readLegacyRowVisible(buf.getLine(hr), cols, null, false);
      if (!hVis || _isLegacyBoxRuleLine(hVis) || _isLegacyFooterOrStatusLine(hVis)) {
        break;
      }
      contiguousHiddenTop = hr;
    }
    startRow = contiguousHiddenTop;
    endRow = effectiveAnchor;
  }

  var approvalCheckFrom = isBoxed ? startRow : Math.max(baseY, lastVisRow - 8);
  for (var ar = approvalCheckFrom; ar <= lastVisRow; ar++) {
    var aVis = _readLegacyRowVisible(buf.getLine(ar), cols, null, false);
    if (aVis && _LEGACY_APPROVAL_OPTION_RE.test(aVis)) return false;
  }

  var rawRows = [];
  var hasAgentPromptInBox = false;
  for (var r = startRow; r <= endRow; r++) {
    if (cursorAbsRow >= startRow && r > cursorAbsRow) break;
    var line = buf.getLine(r);
    if (!line) continue;
    var trimmed = _readLegacyRowVisible(line, cols, null, false);
    if (!trimmed || _isLegacyBoxRuleLine(trimmed)) continue;
    var isCursorRow = r === cursorAbsRow && cursorX >= 0;
    var invStopCol = !isCursorRow && cursorHidden ? _findLegacyInverseCursorStopCol(line, cols) : null;
    var stopCol = isCursorRow ? cursorX : invStopCol;
    var preserveSpace = stopCol !== null && /[ \t]$/.test(draft);
    var txt = _readLegacyRowVisible(line, cols, stopCol, preserveSpace)
      .replace(/^\s*[│┃║▌▎]\s?/, '')
      .replace(/\s?[│┃║▌▎]\s*$/, '');
    if (!preserveSpace) txt = txt.replace(/\s+$/, '');
    if (!txt.trim()) continue;
    if (_isLegacyFooterOrStatusLine(txt)) continue;
    var strippedForPwd = txt.replace(_LEGACY_PROMPT_RE, '');
    if (_isLegacyPasswordPromptText(txt) || _isLegacyPasswordPromptText(strippedForPwd)) {
      return false;
    }
    if (!_LEGACY_APPROVAL_OPTION_RE.test(txt) && _LEGACY_AGENT_PROMPT_RE.test(txt)) {
      hasAgentPromptInBox = true;
    }
    var nextLineWrapped = Boolean(r < endRow && buf.getLine(r + 1) && buf.getLine(r + 1).isWrapped);
    var logicalTxt = nextLineWrapped
      ? _readLegacyRowVisible(line, cols, stopCol, true)
        .replace(/^\s*[│┃║▌▎]\s?/, '')
        .replace(/\s?[│┃║▌▎]\s*$/, '')
      : txt;
    rawRows.push({ row: r, text: txt, logicalText: logicalTxt, isWrapped: Boolean(line.isWrapped) });
  }
  if (!rawRows.length) return false;
  var logicalRows = [];
  for (var li = 0; li < rawRows.length; li++) {
    if (rawRows[li].isWrapped && logicalRows.length > 0) {
      logicalRows[logicalRows.length - 1] += rawRows[li].logicalText;
    } else {
      logicalRows.push(rawRows[li].logicalText);
    }
  }
  for (var lj = 0; lj < logicalRows.length; lj++) {
    if (_isLegacyPasswordPromptText(logicalRows[lj]) || _isLegacyPasswordPromptText(logicalRows[lj].replace(_LEGACY_PROMPT_RE, ''))) {
      return false;
    }
  }
  if (isBoxed && cursorAbsRow < baseY && !sawFooter && !hasAgentPromptInBox) {
    return false;
  }

  var promptRowIdx = -1;
  var agentPromptRowIdx = -1;
  for (var k = rawRows.length - 1; k >= 0; k--) {
    if (!rawRows[k].isWrapped) {
      if (promptRowIdx < 0 && _LEGACY_PROMPT_RE.test(rawRows[k].text)) {
        promptRowIdx = k;
      }
      if (agentPromptRowIdx < 0 && !_LEGACY_APPROVAL_OPTION_RE.test(rawRows[k].text) && _LEGACY_AGENT_PROMPT_RE.test(rawRows[k].text)) {
        agentPromptRowIdx = k;
      }
      if (promptRowIdx >= 0 && agentPromptRowIdx >= 0) break;
    }
  }
  if (!isBoxed && (cursorAbsRow < baseY || skippedFooter > 0)) {
    if (agentPromptRowIdx < 0) return false;
    var promptLineText = rawRows[agentPromptRowIdx].text;
    var nearCursor = cursorAbsRow >= baseY && Math.abs(cursorAbsRow - rawRows[agentPromptRowIdx].row) <= 2;
    if (!nearCursor && !sawFooter && !_LEGACY_DISTINCTIVE_PROMPT_RE.test(promptLineText)) {
      return false;
    }
  }
  var sliceFrom = promptRowIdx >= 0 ? promptRowIdx : 0;
  var lines = [];
  for (var j = sliceFrom; j < rawRows.length; j++) lines.push(rawRows[j].text);
  lines[0] = lines[0].replace(_LEGACY_PROMPT_RE, '');
  var beforeDraft = lines[0].slice(0, Math.max(0, lines[0].length - draft.length));
  if (_isLegacyPasswordPromptText(beforeDraft)) return false;

  var candidates = [lines.join(''), lines.join(' '), lines.join('\n'), lines[lines.length - 1]];
  for (var m = 0; m < candidates.length; m++) {
    if (candidates[m] && candidates[m].endsWith(draft)) return true;
  }
  return false;
}

function _getLegacySafeStorage() {
  try { return window.localStorage || null; } catch (_e) { return null; }
}

function _readLegacyDraftStore() {
  var storage = _getLegacySafeStorage();
  if (!storage) return {};
  try {
    var raw = storage.getItem(_LEGACY_DRAFT_KEY);
    if (!raw) return {};
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    var now = Date.now();
    var clean = {};
    var keys = Object.keys(parsed);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var v = parsed[k];
      if (!v || typeof v !== 'object') continue;
      if (typeof v.draft !== 'string' || !v.draft || v.draft.length > _LEGACY_DRAFT_MAX_CHARS) continue;
      var updatedAt = Number(v.updatedAt) || 0;
      if (updatedAt <= 0 || now - updatedAt > _LEGACY_DRAFT_TTL_MS) continue;
      clean[k] = { draft: v.draft, updatedAt: updatedAt };
    }
    return clean;
  } catch (_e) {
    return {};
  }
}

function _writeLegacyDraftStore(store) {
  var storage = _getLegacySafeStorage();
  if (!storage) return;
  try {
    var keys = Object.keys(store);
    if (!keys.length) {
      storage.removeItem(_LEGACY_DRAFT_KEY);
      return;
    }
    keys.sort(function (a, b) { return store[b].updatedAt - store[a].updatedAt; });
    var trimmed = {};
    for (var i = 0; i < keys.length && i < _LEGACY_DRAFT_MAX_ENTRIES; i++) {
      trimmed[keys[i]] = store[keys[i]];
    }
    storage.setItem(_LEGACY_DRAFT_KEY, JSON.stringify(trimmed));
  } catch (_e) { /* ignore storage limits */ }
}

function _installLegacyTerminalImeController(term, options) {
  var opts = options || {};
  var area = term && term.textarea;
  var core = term && term._core;
  var helper = core && core._compositionHelper;
  term._imeComposing = false;
  if (!area) {
    return {
      isComposing: function () { return Boolean(term._imeComposing); },
      normalizeInputData: function (d) { return d; },
      shouldSuppressData: function () { return false; },
      restoreDraftBeforeFocus: function () { return false; },
      resetBuffer: function () {},
      dispose: function () {},
    };
  }

  var imeGuardMs = /Android/i.test(navigator.userAgent) ? 300 : 150;
  var draftKey = typeof opts.draftKey === 'string' ? opts.draftKey.trim() : '';
  var isHydrated = typeof opts.isHydrated === 'function' ? opts.isHydrated : function () { return term._legacyHydrated !== false; };
  var syncedValue = area.value || '';
  var suspendedDraft = '';
  var resetGen = 0;
  var pendingFlushTimer = null;
  var pendingFromComposition = false;
  var inDiffEmit = false;
  var imeUntil = 0;
  var imeText = '';
  var imeSent = false;
  var mobileLineBreakUntil = 0;
  var mobileLineBreakTimer = null;
  var persistTimer = null;
  var directBackspaceInTask = false;
  var directBackspaceTimer = null;
  var externalSelection = null;
  var composingFromExternal = null;
  var clearedByExternalEmpty = false;
  var pendingCompositionCommit = '';
  var pendingCompositionValue = '';
  var lastCompositionUpdate = '';
  var lastCommittedValue = '';
  var compBaseStart = 0;
  var compBaseEnd = 0;
  var compBaseStr = '';
  var pendingCompositionRaw = '';
  var pendingCompositionCorrected = false;
  var interruptedComposition = null;
  var pendingInterruptedStale = null;
  var explicitCompositionEnd = false;
  var lastSettledComp = null;
  var recentBeforeInsert = null;
  var disposed = false;

  var hasXtermPasteHandler = Boolean(
    core
    && typeof core.paste === 'function'
    && core.coreService
    && typeof core.coreService.triggerDataEvent === 'function'
    && core.optionsService
  );
  var termEl = (term && term.element) || null;
  var hasTermEl = Boolean(
    termEl
    && termEl !== area
    && typeof termEl.addEventListener === 'function'
    && typeof termEl.removeEventListener === 'function'
  );

  function isModifierOrCopyKey(e) {
    if (!e) return false;
    var kc = e.keyCode;
    var k = e.key;
    if (kc === 16 || kc === 17 || kc === 18 || kc === 20 || kc === 91 || kc === 92 || kc === 93) return true;
    if (k === 'Shift' || k === 'Control' || k === 'Alt' || k === 'Meta' || k === 'CapsLock' || k === 'AltGraph') return true;
    var lowerKey = typeof k === 'string' ? k.toLowerCase() : '';
    var isCopyChord = !e.altKey && (lowerKey === 'c' || e.code === 'KeyC') && (
      (e.metaKey && !e.ctrlKey && !e.shiftKey)
      || (e.ctrlKey && e.shiftKey && !e.metaKey)
    );
    var isCtrlInsert = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && (k === 'Insert' || kc === 45);
    return Boolean(isCopyChord || isCtrlInsert);
  }

  function isPasteShortcut(e) {
    if (!e) return false;
    var lower = typeof e.key === 'string' ? e.key.toLowerCase() : '';
    var isModV = !e.altKey && (lower === 'v' || e.code === 'KeyV' || e.keyCode === 86)
      && ((e.metaKey && !e.ctrlKey) || (e.ctrlKey && !e.metaKey));
    var isShiftInsert = Boolean(e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 'Insert' || e.keyCode === 45));
    return Boolean(isModV || isShiftInsert);
  }

  function extractExternalEditPayload(ext, currentValue, event) {
    if (!ext) return '';
    if (event && typeof event.inputType === 'string' && event.inputType.indexOf('delete') === 0) {
      return '';
    }
    if (ext.value && event && typeof event.data === 'string' && event.data && currentValue === ext.value + event.data) {
      return event.data;
    }
    var start = Math.max(0, Math.min(ext.start, ext.value.length));
    var end = Math.max(start, Math.min(ext.end, ext.value.length));
    var prefix = ext.value.slice(0, start);
    var suffix = ext.value.slice(end);
    if (
      currentValue.length >= prefix.length + suffix.length
      && currentValue.indexOf(prefix) === 0
      && (suffix === '' || currentValue.slice(currentValue.length - suffix.length) === suffix)
    ) {
      var replaced = currentValue.slice(prefix.length, currentValue.length - suffix.length);
      if (replaced) return replaced;
    }
    if (currentValue === ext.value) {
      if (event && event.inputType === 'insertText' && typeof event.data === 'string') {
        return event.data;
      }
      return '';
    }
    if (event && typeof event.data === 'string' && event.data) {
      return event.data;
    }
    return currentValue;
  }

  function readClipboardPlainText(event) {
    try {
      return (event && event.clipboardData && typeof event.clipboardData.getData === 'function' && event.clipboardData.getData('text/plain')) || '';
    } catch (_e) {
      return '';
    }
  }

  function isNativeFormInput(el) {
    var tag = el && typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
    return tag === 'INPUT' || tag === 'TEXTAREA';
  }

  function isIgnorePasteElement(el) {
    return Boolean(
      el
      && el.nodeType === 1
      && typeof el.hasAttribute === 'function'
      && el.hasAttribute('data-anymux-ignore-paste')
      && el.getAttribute('data-anymux-ignore-paste') !== 'false'
    );
  }

  function hasIgnorePasteHost(node) {
    if (!node || typeof node.closest !== 'function') return false;
    var ignored = node.closest('[data-anymux-ignore-paste]:not([data-anymux-ignore-paste="false"])');
    return Boolean(ignored && ignored !== area && ignored !== termEl && (!hasTermEl || termEl.contains(ignored)));
  }

  function isEditableChildInsideTermEl(target) {
    if (!target || target === area) return true;
    var node = target.nodeType === 3 ? target.parentElement : target;
    if (!node || node === area) return true;
    if (!hasTermEl || node === termEl) return false;
    if (isIgnorePasteElement(node) || hasIgnorePasteHost(node)) return true;
    if (isNativeFormInput(node)) return true;
    var editable = typeof node.closest === 'function' ? node.closest('input, textarea, [contenteditable]') : null;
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
  }

  function isEditableChildEventInsideTermEl(event) {
    var path = event && typeof event.composedPath === 'function' ? event.composedPath() : null;
    if (path && path.length) {
      for (var i = 0; i < path.length; i++) {
        var cur = path[i];
        if (!cur || cur === area) return true;
        if (hasTermEl && cur === termEl) return false;
        if (isIgnorePasteElement(cur)) return true;
        if (cur.nodeType === 1 || cur.nodeType === 3) {
          if (isEditableChildInsideTermEl(cur)) return true;
          if (cur.nodeType === 1 && !isNativeFormInput(cur) && typeof cur.getAttribute === 'function' && cur.getAttribute('contenteditable') === 'false') {
            return false;
          }
        }
      }
      return false;
    }
    return isEditableChildInsideTermEl(event && event.target);
  }

  function isMobileNow() {
    return window.MobileUI ? window.MobileUI.isMobile() : window.innerWidth < 768;
  }

  function loadPersistedDraft() {
    if (!draftKey) return '';
    var store = _readLegacyDraftStore();
    return (store[draftKey] && store[draftKey].draft) || '';
  }

  function deletePersistedDraft() {
    if (!draftKey) return;
    var store = _readLegacyDraftStore();
    if (!Object.prototype.hasOwnProperty.call(store, draftKey)) return;
    delete store[draftKey];
    _writeLegacyDraftStore(store);
  }

  function savePersistedDraft(text) {
    if (!draftKey) return;
    if (!text || !text.trim() || text.length > _LEGACY_DRAFT_MAX_CHARS) {
      deletePersistedDraft();
      return;
    }
    var store = _readLegacyDraftStore();
    store[draftKey] = { draft: text, updatedAt: Date.now() };
    _writeLegacyDraftStore(store);
  }

  function clearPersistTimer() {
    if (persistTimer !== null) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
  }

  function persistDraftNow(candidate) {
    clearPersistTimer();
    if (!draftKey || !isMobileNow()) return;
    var text = typeof candidate === 'string' ? candidate : (syncedValue || suspendedDraft);
    if (!text || !text.trim() || text.length > _LEGACY_DRAFT_MAX_CHARS) {
      deletePersistedDraft();
      return;
    }
    if (!isHydrated()) return;
    if (_verifyLegacyDraftPresentInTerminal(term, text)) savePersistedDraft(text);
    else deletePersistedDraft();
  }

  function schedulePersistDraft() {
    if (!draftKey || !isMobileNow()) return;
    clearPersistTimer();
    if (!syncedValue || !syncedValue.trim() || syncedValue.length > _LEGACY_DRAFT_MAX_CHARS) {
      deletePersistedDraft();
      return;
    }
    persistTimer = setTimeout(function () {
      persistTimer = null;
      if (!disposed && !term._imeComposing) persistDraftNow(syncedValue || suspendedDraft);
    }, 150);
  }

  function clearDirectBackspaceTask() {
    directBackspaceInTask = false;
    if (directBackspaceTimer !== null) {
      clearTimeout(directBackspaceTimer);
      directBackspaceTimer = null;
    }
  }

  function armDirectBackspaceInTask() {
    clearDirectBackspaceTask();
    directBackspaceInTask = true;
    directBackspaceTimer = setTimeout(function () {
      directBackspaceTimer = null;
      directBackspaceInTask = false;
    }, 0);
  }

  function clearPendingFlush() {
    if (pendingFlushTimer !== null) {
      clearTimeout(pendingFlushTimer);
      pendingFlushTimer = null;
    }
    pendingFromComposition = false;
  }

  function clearMobileLineBreak() {
    mobileLineBreakUntil = 0;
    if (mobileLineBreakTimer !== null) {
      clearTimeout(mobileLineBreakTimer);
      mobileLineBreakTimer = null;
    }
  }

  function moveCaretToEnd() {
    var len = area.value.length;
    try {
      if (typeof area.setSelectionRange === 'function') area.setSelectionRange(len, len);
    } catch (_e) { /* ignore */ }
  }

  function syncHelperPositions() {
    if (!helper) return;
    var len = area.value.length;
    if (helper._compositionPosition) {
      helper._compositionPosition.start = len;
      helper._compositionPosition.end = len;
    }
    helper._dataAlreadySent = '';
  }

  function emitTerminalData(data) {
    if (!data || disposed) return;
    if (core && core.coreService && typeof core.coreService.triggerDataEvent === 'function') {
      core.coreService.triggerDataEvent(data, true);
    } else {
      _sendTermData(data);
    }
  }

  function sendCr() {
    if (term._core && term._core.coreService && typeof term._core.coreService.triggerDataEvent === 'function') {
      term._core.coreService.triggerDataEvent('\r', true);
    } else {
      _sendTermData('\r');
    }
  }

  function sendSeq(seq) {
    if (term._core && term._core.coreService && typeof term._core.coreService.triggerDataEvent === 'function') {
      term._core.coreService.triggerDataEvent(seq, true);
    } else {
      _sendTermData(seq);
    }
  }

  function resetBuffer(optsReset) {
    var force = optsReset && optsReset.force;
    var clearDom = !optsReset || optsReset.clearDom !== false;
    var clearDraft = !optsReset || optsReset.clearDraft !== false;
    var preserveInterrupted = Boolean(optsReset && optsReset.preserveInterrupted);
    var clearInterrupted = Boolean(optsReset && optsReset.clearInterrupted);
    if (!force && term._imeComposing) return;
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
  }

  function restoreDraftBeforeFocus() {
    if (disposed || !isMobileNow() || term._imeComposing) return false;
    if (area.value !== '') return false;
    if (!isHydrated()) return false;
    var candidate = suspendedDraft || loadPersistedDraft();
    if (!candidate || !candidate.trim() || candidate.length > _LEGACY_DRAFT_MAX_CHARS) {
      suspendedDraft = '';
      deletePersistedDraft();
      return false;
    }
    if (!_verifyLegacyDraftPresentInTerminal(term, candidate)) {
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
  }

  function persistDraftForValue(value) {
    if (value && value.trim() && value.length <= _LEGACY_DRAFT_MAX_CHARS) {
      suspendedDraft = value;
      schedulePersistDraft();
    } else {
      suspendedDraft = '';
      clearPersistTimer();
      deletePersistedDraft();
    }
  }

  function endsWithStr(str, suffix) {
    if (!suffix) return true;
    if (!str || str.length < suffix.length) return false;
    return str.slice(str.length - suffix.length) === suffix;
  }

  function computeTextareaCommit(currentValue, optsCommit) {
    var fromComp = Boolean(optsCommit && optsCommit.fromComposition);
    var explicitCancel = Boolean(optsCommit && optsCommit.explicitCancel);
    var compText = optsCommit && optsCommit.compositionText !== undefined ? optsCommit.compositionText : imeText;
    var effectiveValue = currentValue;
    var correctedDom = false;
    var ext = composingFromExternal;
    var eStart = ext ? Math.max(0, Math.min(ext.start, ext.value.length)) : 0;
    var eEnd = ext ? Math.max(eStart, Math.min(ext.end, ext.value.length)) : 0;
    var extPrefix = ext ? ext.value.slice(0, eStart) : '';
    var extSuffix = ext ? ext.value.slice(eEnd) : '';
    var extStalePreedit = (ext && lastCompositionUpdate) ? (extPrefix + lastCompositionUpdate + extSuffix) : '';
    var bRawStart = (ext && ext.baseline) ? (typeof ext.baseStart === 'number' ? ext.baseStart : ext.baseline.length) : 0;
    var bRawEnd = (ext && ext.baseline) ? (typeof ext.baseEnd === 'number' ? ext.baseEnd : ext.baseline.length) : 0;
    var bStart = (ext && ext.baseline) ? Math.max(0, Math.min(bRawStart, ext.baseline.length)) : 0;
    var bEnd = (ext && ext.baseline) ? Math.max(bStart, Math.min(bRawEnd, ext.baseline.length)) : 0;
    var baselineStalePreedit = (ext && ext.baseline && lastCompositionUpdate)
      ? (ext.baseline.slice(0, bStart) + lastCompositionUpdate + ext.baseline.slice(bEnd))
      : '';

    var untouchedCancel = (!fromComp || !compText) && (
      ext
        ? ((Boolean(ext.baseline) && currentValue === ext.baseline) || currentValue === ext.value)
        : (currentValue === syncedValue)
    );

    if (!untouchedCancel && fromComp) {
      if (ext && compText) {
        var replacedExtValue = extPrefix + compText + extSuffix;
        var appendedExtValue = ext.value ? (ext.value + compText) : '';
        if (ext.baseline) {
          var matchesExtCommit = (
            currentValue === ext.value
            || currentValue === ''
            || currentValue === ext.baseline
            || currentValue === replacedExtValue
            || currentValue === compText
            || (Boolean(appendedExtValue) && currentValue === appendedExtValue)
            || (Boolean(extStalePreedit) && currentValue === extStalePreedit)
            || (Boolean(baselineStalePreedit) && currentValue === baselineStalePreedit)
          );
          if (matchesExtCommit) {
            effectiveValue = ext.baseline.slice(0, bStart) + compText + ext.baseline.slice(bEnd);
            correctedDom = effectiveValue !== currentValue;
          }
        } else if (currentValue === '') {
          effectiveValue = compText;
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
          var bStr = (ext && ext.baseline) ? ext.baseline : compBaseStr;
          var sRawStart = ext && ext.baseline ? (typeof ext.baseStart === 'number' ? ext.baseStart : bStr.length) : compBaseStart;
          var sRawEnd = ext && ext.baseline ? (typeof ext.baseEnd === 'number' ? ext.baseEnd : bStr.length) : compBaseEnd;
          var sStart = Math.max(0, Math.min(sRawStart, bStr.length));
          var sEnd = Math.max(sStart, Math.min(sRawEnd, bStr.length));
          var basePrefix = bStr.slice(0, sStart);
          var baseSuffix = bStr.slice(sEnd);
          var stalePreeditValue = basePrefix + lastCompositionUpdate + baseSuffix;
          if (currentValue === stalePreeditValue) {
            if (explicitCancel) {
              effectiveValue = bStr;
              correctedDom = effectiveValue !== currentValue;
            } else if (compText && compText !== lastCompositionUpdate) {
              effectiveValue = basePrefix + compText + baseSuffix;
              correctedDom = effectiveValue !== currentValue;
            }
          }
        }
      }
    }

    if (ext) {
      if (!fromComp || !compText) {
        if (ext.baseline && (effectiveValue === ext.baseline || effectiveValue === ext.value)) {
          return {
            delta: '',
            nextValue: ext.baseline,
            resetOnly: false,
            correctedDom: correctedDom || effectiveValue !== ext.baseline,
          };
        }
        if (effectiveValue === ext.value) {
          return { delta: '', nextValue: '', resetOnly: true, correctedDom: correctedDom };
        }
        if (ext.value && !ext.baseline && effectiveValue.indexOf(ext.value) === 0 && effectiveValue.length > ext.value.length) {
          return {
            delta: effectiveValue.slice(ext.value.length),
            nextValue: effectiveValue,
            resetOnly: false,
            correctedDom: correctedDom,
          };
        }
      }
      if (ext.baseline) {
        return {
          delta: _diffTextareaValue(ext.baseline, effectiveValue),
          nextValue: effectiveValue,
          resetOnly: false,
          correctedDom: correctedDom,
        };
      }
      return {
        delta: extractExternalEditPayload(ext, effectiveValue, null),
        nextValue: effectiveValue,
        resetOnly: false,
        correctedDom: correctedDom,
      };
    }
    return {
      delta: _diffTextareaValue(syncedValue, effectiveValue),
      nextValue: effectiveValue,
      resetOnly: false,
      correctedDom: correctedDom,
    };
  }

  function recordSettledComposition(info) {
    lastSettledComp = {
      kind: info.kind,
      imeText: info.text || '',
      settledValue: info.settledValue || '',
      baseline: info.baseline || '',
      preeditDom: info.preeditDom || '',
      extDom: info.extDom || '',
      hadExternal: Boolean(info.hadExternal),
      extraStaleDoms: (Array.isArray(info.extraStaleDoms) && info.extraStaleDoms.length) ? info.extraStaleDoms : null,
    };
  }

  function matchesSettledComposition(sc, val, event) {
    if (!sc) return false;
    return val === sc.settledValue
      || (Boolean(sc.imeText) && val === sc.imeText)
      || (Boolean(sc.preeditDom) && val === sc.preeditDom)
      || (Boolean(sc.baseline) && val === sc.baseline && (sc.kind === 'cancel' || sc.hadExternal))
      || (Boolean(sc.extDom) && val === sc.extDom && sc.hadExternal)
      || (Array.isArray(sc.extraStaleDoms) && sc.extraStaleDoms.indexOf(val) !== -1)
      || (event && event.inputType === 'deleteCompositionText' && (val === '' || (Boolean(sc.baseline) && val === sc.baseline)))
      || (Boolean(sc.imeText) && event && event.data === sc.imeText && endsWithStr(val, sc.imeText));
  }

  function flushTextareaDiff(optsFlush) {
    var fromComposition = Boolean(optsFlush && optsFlush.fromComposition);
    if (disposed || term._imeComposing) return '';
    clearedByExternalEmpty = false;
    recentBeforeInsert = null;
    pendingCompositionCommit = '';
    var prevPendingVal = pendingCompositionValue;
    var prevPendingRaw = pendingCompositionRaw;
    var prevPendingCorrected = pendingCompositionCorrected;
    pendingCompositionValue = '';
    pendingCompositionRaw = '';
    pendingCompositionCorrected = false;
    var prevInterruptedStale = fromComposition ? pendingInterruptedStale : null;
    pendingInterruptedStale = null;
    var wasExplicitEnd = explicitCompositionEnd;
    explicitCompositionEnd = false;
    var prevExt = composingFromExternal;
    var prevPreedit = lastCompositionUpdate;
    var prevBase = (prevExt && prevExt.baseline) || compBaseStr || '';
    var prevBaseStart = (prevExt && prevExt.baseline)
      ? (typeof prevExt.baseStart === 'number' ? prevExt.baseStart : prevBase.length)
      : compBaseStart;
    var prevBaseEnd = (prevExt && prevExt.baseline)
      ? (typeof prevExt.baseEnd === 'number' ? prevExt.baseEnd : prevBase.length)
      : compBaseEnd;
    var prevPreeditDom = '';
    if (prevPreedit) {
      var pStart = Math.max(0, Math.min(prevBaseStart, prevBase.length));
      var pEnd = Math.max(pStart, Math.min(prevBaseEnd, prevBase.length));
      prevPreeditDom = prevBase.slice(0, pStart) + prevPreedit + prevBase.slice(pEnd);
    }
    if (fromComposition && prevPendingCorrected && prevPendingVal && area.value === prevPendingRaw && area.value !== prevPendingVal) {
      area.value = prevPendingVal;
      moveCaretToEnd();
    }
    var currentValue = area.value;
    var commit = computeTextareaCommit(currentValue, {
      fromComposition: fromComposition,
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
          extDom: (prevExt && prevExt.value) || '',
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
    var delta = commit.delta;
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
        extDom: (prevExt && prevExt.value) || '',
        hadExternal: Boolean(prevExt),
        extraStaleDoms: prevInterruptedStale,
      });
    }
    if (!delta) return '';
    if (fromComposition && imeText) {
      imeSent = true;
    } else if (!fromComposition) {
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
  }

  function flushPending() {
    if (pendingFlushTimer === null && !(helper && helper._isSendingComposition)) return '';
    var fromComp = pendingFromComposition || Boolean(helper && helper._isSendingComposition);
    clearPendingFlush();
    if (helper) helper._isSendingComposition = false;
    return flushTextareaDiff({ fromComposition: fromComp });
  }

  function scheduleFlush(opts) {
    if (disposed) return;
    if (opts && opts.fromComposition) pendingFromComposition = true;
    if (pendingFlushTimer !== null) return;
    var expectedGen = resetGen;
    pendingFlushTimer = setTimeout(function () {
      pendingFlushTimer = null;
      var wasFromComposition = pendingFromComposition;
      pendingFromComposition = false;
      if (disposed || resetGen !== expectedGen || term._imeComposing) return;
      if (helper) helper._isSendingComposition = false;
      flushTextareaDiff({ fromComposition: wasFromComposition });
    }, 0);
  }

  function shouldSuppressData(data) {
    if (!(imeUntil > Date.now())) return false;
    if (data === '\r') return true;
    if (!inDiffEmit && imeText && data === imeText) {
      if (imeSent) return true;
      imeSent = true;
    }
    return false;
  }

  function normalizeInputData(payload) {
    if (typeof payload !== 'string') return payload;
    if (mobileLineBreakUntil > Date.now() && (payload === '\n' || payload.endsWith('\n'))) {
      clearMobileLineBreak();
      var converted = payload === '\n' ? '\r' : payload.slice(0, -1) + '\r';
      resetBuffer();
      return converted;
    }
    return payload;
  }

  function matchesInterruptedComposition(ic, val) {
    if (!ic) return false;
    return val === ''
      || (Boolean(ic.baseline) && val === ic.baseline)
      || (Boolean(ic.domValue) && val === ic.domValue)
      || (Boolean(ic.preeditDom) && val === ic.preeditDom);
  }

  function interruptCompositionForPaste() {
    var prevDom = area.value || '';
    var prevBase = (composingFromExternal && composingFromExternal.baseline) || syncedValue || compBaseStr || '';
    var basePrefix = prevBase;
    var baseSuffix = '';
    var prevPreeditDom = '';
    if (prevBase) {
      var pRawStart = (composingFromExternal && composingFromExternal.baseline)
        ? (typeof composingFromExternal.baseStart === 'number' ? composingFromExternal.baseStart : prevBase.length)
        : compBaseStart;
      var pRawEnd = (composingFromExternal && composingFromExternal.baseline)
        ? (typeof composingFromExternal.baseEnd === 'number' ? composingFromExternal.baseEnd : prevBase.length)
        : compBaseEnd;
      var pStart = Math.max(0, Math.min(pRawStart, prevBase.length));
      var pEnd = Math.max(pStart, Math.min(pRawEnd, prevBase.length));
      basePrefix = prevBase.slice(0, pStart);
      baseSuffix = prevBase.slice(pEnd);
      if (lastCompositionUpdate) {
        prevPreeditDom = basePrefix + lastCompositionUpdate + baseSuffix;
      }
    } else if (lastCompositionUpdate) {
      prevPreeditDom = lastCompositionUpdate;
    }
    term._imeComposing = false;
    if (helper) {
      helper._isComposing = false;
      if (helper._compositionView && helper._compositionView.classList) helper._compositionView.classList.remove('active');
    }
    resetBuffer({ force: true, clearDom: false, clearDraft: true });
    if (prevDom || prevBase || prevPreeditDom) {
      interruptedComposition = {
        domValue: prevDom,
        baseline: prevBase,
        basePrefix: basePrefix,
        baseSuffix: baseSuffix,
        preeditDom: prevPreeditDom,
      };
    }
  }

  function prepareForFallbackPaste() {
    if (disposed) return;
    if (!term._imeComposing) {
      flushPending();
      resetBuffer({ preserveInterrupted: true });
    } else {
      interruptCompositionForPaste();
      resetBuffer({ preserveInterrupted: true });
    }
    imeUntil = 0;
    imeText = '';
    imeSent = false;
  }

  function prepareBeforeXtermPaste(event) {
    if (disposed || !hasXtermPasteHandler || !event || !event.clipboardData || event.defaultPrevented) {
      return;
    }
    if (!term._imeComposing) {
      flushPending();
    } else if (readClipboardPlainText(event) !== '') {
      interruptCompositionForPaste();
    }
    imeUntil = 0;
    imeText = '';
    imeSent = false;
  }

  function syncAfterPaste(event, optsSync) {
    var allowPreventDefault = Boolean(optsSync && optsSync.allowPreventDefault);
    if (allowPreventDefault && hasXtermPasteHandler && event && event.clipboardData && !event.defaultPrevented && typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    if (disposed) return;
    if (term._imeComposing) {
      externalSelection = null;
      composingFromExternal = null;
      syncedValue = area.value || '';
      syncHelperPositions();
    } else {
      resetBuffer({ preserveInterrupted: true });
    }
  }

  function markExternalAreaState() {
    if (disposed) return;
    if (term._imeComposing) {
      var prevBaseline = composingFromExternal ? composingFromExternal.baseline : syncedValue;
      var prevBaseStart = composingFromExternal ? composingFromExternal.baseStart : compBaseStart;
      var prevBaseEnd = composingFromExternal ? composingFromExternal.baseEnd : compBaseEnd;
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
        var cLen = area.value.length;
        var cStart = typeof area.selectionStart === 'number' ? Math.max(0, Math.min(area.selectionStart, cLen)) : 0;
        var cEnd = typeof area.selectionEnd === 'number' ? Math.max(cStart, Math.min(area.selectionEnd, cLen)) : cLen;
        composingFromExternal = {
          value: area.value,
          start: cStart,
          end: cEnd,
          baseline: prevBaseline,
          baseStart: prevBaseStart,
          baseEnd: prevBaseEnd,
        };
      }
      return;
    }
    if ((pendingFromComposition || (helper && helper._isSendingComposition)) && pendingCompositionCommit) {
      var committed = pendingCompositionCommit;
      var committedDraft = pendingCompositionValue;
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
      var preservedCancelledBaseline = Boolean(
        composingFromExternal
        && composingFromExternal.baseline
        && !pendingCompositionCommit
        && pendingCompositionValue === composingFromExternal.baseline
      );
      var baselineDraft = preservedCancelledBaseline ? composingFromExternal.baseline : '';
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
      if (syncedValue && syncedValue.trim() && syncedValue.length <= _LEGACY_DRAFT_MAX_CHARS) {
        suspendedDraft = syncedValue;
        clearedByExternalEmpty = true;
      }
      if (syncedValue !== '' || externalSelection !== null) {
        resetBuffer({ clearDom: false, clearDraft: false });
      }
    } else {
      var len = area.value.length;
      var start = typeof area.selectionStart === 'number' ? Math.max(0, Math.min(area.selectionStart, len)) : 0;
      var end = typeof area.selectionEnd === 'number' ? Math.max(start, Math.min(area.selectionEnd, len)) : len;
      externalSelection = { value: area.value, start: start, end: end };
    }
  }

  var patchedCleanups = [];
  if (helper) {
    var origCompositionStart = helper.compositionstart;
    var origCompositionUpdate = helper.compositionupdate;
    var origCompositionEnd = helper.compositionend;
    var origFinalizeComposition = helper._finalizeComposition;
    var origHandleAnyTextareaChanges = helper._handleAnyTextareaChanges;
    var origHelperKeydown = helper.keydown;

    helper.compositionstart = function () {
      interruptedComposition = null;
      lastSettledComp = null;
      recentBeforeInsert = null;
      if (externalSelection && !term._imeComposing) {
        pendingInterruptedStale = null;
        explicitCompositionEnd = false;
        pendingCompositionCommit = '';
        pendingCompositionValue = '';
        pendingCompositionRaw = '';
        pendingCompositionCorrected = false;
        composingFromExternal = {
          value: externalSelection.value,
          start: externalSelection.start,
          end: externalSelection.end,
          baseline: '',
          baseStart: 0,
          baseEnd: 0,
        };
        externalSelection = null;
        clearPendingFlush();
        this._isSendingComposition = false;
        syncedValue = '';
        syncHelperPositions();
      } else if (pendingFlushTimer !== null || this._isSendingComposition) {
        var fromComp = pendingFromComposition || Boolean(this._isSendingComposition);
        clearPendingFlush();
        this._isSendingComposition = false;
        if (!term._imeComposing) flushTextareaDiff({ fromComposition: fromComp });
      }
      pendingInterruptedStale = null;
      explicitCompositionEnd = false;
      pendingCompositionCommit = '';
      pendingCompositionValue = '';
      pendingCompositionRaw = '';
      pendingCompositionCorrected = false;
      if (!term._imeComposing && area.value === '' && syncedValue !== '') {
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
        var baseLen = syncedValue.length;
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
      term._imeComposing = true;
      this._isComposing = true;
      this._dataAlreadySent = '';
      if (this._compositionPosition) {
        this._compositionPosition.start = area.value.length;
        this._compositionPosition.end = area.value.length;
      }
      if (this._compositionView) {
        this._compositionView.textContent = '';
        if (this._compositionView.classList) this._compositionView.classList.add('active');
      }
    };

    helper.compositionupdate = function (e) {
      lastCompositionUpdate = (e && e.data) || '';
      if (this._compositionView) this._compositionView.textContent = (e && e.data) || '';
      if (typeof this.updateCompositionElements === 'function') this.updateCompositionElements();
    };

    helper.compositionend = function () {
      this._finalizeComposition(true);
    };

    helper._finalizeComposition = function (waitForPropagation) {
      if (this._compositionView && this._compositionView.classList) this._compositionView.classList.remove('active');
      this._isComposing = false;
      term._imeComposing = false;
      if (waitForPropagation) {
        this._isSendingComposition = true;
        scheduleFlush({ fromComposition: true });
      } else {
        clearPendingFlush();
        this._isSendingComposition = false;
        flushTextareaDiff({ fromComposition: true });
      }
    };

    helper._handleAnyTextareaChanges = function () {
      scheduleFlush({ fromComposition: false });
    };

    helper.keydown = function (e) {
      if (term._imeComposing || this._isComposing || (e && e.isComposing)) {
        if (e && (e.key === 'Enter' || e.keyCode === 13 || e.key === 'Backspace' || e.keyCode === 8)) {
          return false;
        }
        if (e && (e.keyCode === 20 || e.keyCode === 229 || e.keyCode === 16 || e.keyCode === 17 || e.keyCode === 18
          || e.keyCode === 91 || e.keyCode === 92 || e.keyCode === 93 || e.key === 'Meta' || isPasteShortcut(e))) {
          return false;
        }
        this._finalizeComposition(false);
      } else if (this._isSendingComposition) {
        if (e && (e.keyCode === 20 || e.keyCode === 229 || e.keyCode === 16 || e.keyCode === 17 || e.keyCode === 18
          || e.keyCode === 91 || e.keyCode === 92 || e.keyCode === 93 || e.key === 'Meta')) {
          return false;
        }
        this._finalizeComposition(false);
      }
      if (e && e.keyCode === 229) {
        this._handleAnyTextareaChanges();
        return false;
      }
      return true;
    };

    patchedCleanups.push(function () {
      helper.compositionstart = origCompositionStart;
      helper.compositionupdate = origCompositionUpdate;
      helper.compositionend = origCompositionEnd;
      helper._finalizeComposition = origFinalizeComposition;
      helper._handleAnyTextareaChanges = origHandleAnyTextareaChanges;
      helper.keydown = origHelperKeydown;
    });
  }

  if (core && typeof core._inputEvent === 'function') {
    var origInputEvent = core._inputEvent;
    var patchedInputEvent = function (e) {
      if (this.optionsService && this.optionsService.rawOptions && this.optionsService.rawOptions.screenReaderMode) {
        return origInputEvent.call(this, e);
      }
      if (term._imeComposing || (helper && helper._isComposing) || (e && (e.isComposing || e.inputType === 'insertCompositionText'))) {
        return false;
      }
      if (e && (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromDrop')) {
        resetBuffer({ preserveInterrupted: true });
        return false;
      }
      var isCompInput = Boolean(e && (e.inputType === 'insertFromComposition' || e.inputType === 'deleteCompositionText'));
      var beforeInsert = recentBeforeInsert;
      recentBeforeInsert = null;
      var hasMatchingBeforeInput = Boolean(
        beforeInsert
        && e
        && e.inputType === 'insertText'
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
      if (helper && helper._isSendingComposition) {
        var isExplicitEdit = Boolean(
          e
          && e.inputType
          && e.inputType !== 'insertFromComposition'
          && e.inputType !== 'deleteCompositionText'
        );
        var isDuplicateInsertText = Boolean(
          e
          && e.inputType === 'insertText'
          && !hasMatchingBeforeInput
          && imeText
          && e.data === imeText
          && (
            area.value === pendingCompositionValue
            || area.value === imeText
            || (Boolean(composingFromExternal) && area.value === composingFromExternal.value)
          )
        );
        var isCompositionFollowup = (
          isCompInput
          || isDuplicateInsertText
          || (!isExplicitEdit && (area.value === pendingCompositionValue || area.value === pendingCompositionRaw))
        );
        if (isCompositionFollowup) {
          if (
            e
            && e.inputType === 'deleteCompositionText'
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
            e
            && e.inputType === 'insertFromComposition'
            && pendingCompositionValue
            && imeText
            && area.value === imeText
            && pendingCompositionValue !== imeText
            && endsWithStr(pendingCompositionValue, imeText)
          ) {
            pendingCompositionRaw = area.value;
            pendingCompositionCorrected = true;
          } else if (pendingCompositionCorrected && area.value === pendingCompositionValue) {
            pendingCompositionRaw = pendingCompositionValue;
            pendingCompositionCorrected = false;
          } else if (pendingCompositionCorrected && ((e && e.inputType === 'insertFromComposition') || isDuplicateInsertText) && area.value !== pendingCompositionRaw) {
            pendingCompositionRaw = area.value;
          }
          return false;
        }
        var rawBefore = pendingCompositionRaw;
        var settledVal = pendingCompositionValue;
        var settledDelta = pendingCompositionCommit;
        var wasCorrected = pendingCompositionCorrected;
        var preedit = lastCompositionUpdate;
        var extBefore = composingFromExternal;
        var prevInterruptedStale = pendingInterruptedStale;
        pendingInterruptedStale = null;
        explicitCompositionEnd = false;
        var baseStr = (extBefore && extBefore.baseline) ? extBefore.baseline : compBaseStr;
        var baseRawStart = extBefore && extBefore.baseline
          ? (typeof extBefore.baseStart === 'number' ? extBefore.baseStart : baseStr.length)
          : compBaseStart;
        var baseRawEnd = extBefore && extBefore.baseline
          ? (typeof extBefore.baseEnd === 'number' ? extBefore.baseEnd : baseStr.length)
          : compBaseEnd;
        var baseStart = Math.max(0, Math.min(baseRawStart, baseStr.length));
        var baseEnd = Math.max(baseStart, Math.min(baseRawEnd, baseStr.length));
        var rawPrefixWithPreedit = baseStr.slice(0, baseStart) + preedit;
        var preeditDomFull = preedit ? (baseStr.slice(0, baseStart) + preedit + baseStr.slice(baseEnd)) : '';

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

        var beforeWasUncorrected = Boolean(
          hasMatchingBeforeInput
          && wasCorrected
          && beforeInsert.valueBefore === rawBefore
          && beforeInsert.valueBefore !== settledVal
        );
        var isDirectInsertOntoSettled = Boolean(
          !beforeWasUncorrected
          && e
          && e.inputType === 'insertText'
          && typeof e.data === 'string'
          && e.data
          && area.value === (settledVal + e.data)
        );
        var alreadySettled = Boolean(
          !beforeWasUncorrected
          && (
            isDirectInsertOntoSettled
            || (
              settledVal
              && area.value.indexOf(settledVal) === 0
              && !(rawBefore.length > settledVal.length && area.value.indexOf(rawBefore) === 0)
            )
          )
        );
        if (wasCorrected && settledVal !== rawBefore && !alreadySettled) {
          if (rawBefore && area.value.indexOf(rawBefore) === 0 && area.value.length > rawBefore.length) {
            area.value = settledVal + area.value.slice(rawBefore.length);
            moveCaretToEnd();
          } else if (extBefore) {
            var extEdit = extractExternalEditPayload(extBefore, area.value, e);
            if (extEdit) {
              if (extBefore.baseline && typeof extBefore.baseEnd === 'number' && extBefore.baseEnd < extBefore.baseline.length) {
                var extBaseStart = typeof extBefore.baseStart === 'number' ? extBefore.baseStart : 0;
                var insPos = Math.max(0, Math.min(extBaseStart + (imeText ? imeText.length : 0), settledVal.length));
                area.value = settledVal.slice(0, insPos) + extEdit + settledVal.slice(insPos);
              } else {
                area.value = settledVal + extEdit;
              }
              moveCaretToEnd();
            } else if (e && typeof e.inputType === 'string' && e.inputType.indexOf('delete') === 0) {
              area.value = e.inputType === 'deleteContentBackward' ? _popLastImeGrapheme(settledVal) : settledVal;
              moveCaretToEnd();
            }
          } else if (preedit && area.value.indexOf(rawPrefixWithPreedit) === 0) {
            var replacement = imeText || '';
            area.value = baseStr.slice(0, baseStart) + replacement + area.value.slice(rawPrefixWithPreedit.length);
            moveCaretToEnd();
          }
        } else if (!alreadySettled && prevInterruptedStale) {
          for (var si = 0; si < prevInterruptedStale.length; si++) {
            var staleItem = prevInterruptedStale[si];
            if (staleItem && staleItem.length > settledVal.length && area.value.indexOf(staleItem) === 0 && area.value.length > staleItem.length) {
              area.value = settledVal + area.value.slice(staleItem.length);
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
          extDom: (extBefore && extBefore.value) || '',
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
        if (e && (e.inputType === 'insertFromComposition' || e.inputType === 'deleteCompositionText')) {
          if (area.value !== externalSelection.value) {
            resetBuffer();
          }
          return false;
        }
        var ext = externalSelection;
        var currentValue = area.value;
        clearPendingFlush();
        if (helper) helper._isSendingComposition = false;
        var payload = extractExternalEditPayload(ext, currentValue, e);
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
          if (typeof this.cancel === 'function') this.cancel(e);
          return true;
        }
        return false;
      }
      if (lastSettledComp) {
        var isPostTimerDupInsertText = Boolean(
          e
          && e.inputType === 'insertText'
          && !hasMatchingBeforeInput
          && lastSettledComp.kind === 'commit'
          && lastSettledComp.imeText
          && e.data === lastSettledComp.imeText
          && (syncedValue === lastSettledComp.settledValue || clearedByExternalEmpty)
          && area.value !== (lastSettledComp.settledValue + e.data)
          && (
            area.value === lastSettledComp.settledValue
            || area.value === lastSettledComp.imeText
            || (
              lastSettledComp.hadExternal
              && (
                area.value === lastSettledComp.extDom
                || (lastSettledComp.extDom && area.value === (lastSettledComp.extDom + lastSettledComp.imeText))
              )
            )
          )
        );
        if ((isCompInput && matchesSettledComposition(lastSettledComp, area.value, e)) || isPostTimerDupInsertText) {
          var targetValue = clearedByExternalEmpty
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
        e
        && e.inputType === 'insertFromComposition'
        && imeSent
        && imeUntil > Date.now()
        && (
          (imeText && area.value === imeText)
          || (lastCommittedValue && area.value === lastCommittedValue)
          || (imeText && e.data === imeText && endsWithStr(area.value, imeText))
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
        if (typeof this.cancel === 'function') this.cancel(e);
        return true;
      }
      if (e && e.data && e.inputType === 'insertText' && (!e.composed || !this._keyDownSeen)) {
        if (shouldSuppressData(e.data)) return false;
        return origInputEvent.call(this, e);
      }
      return false;
    };
    core._inputEvent = patchedInputEvent;
    patchedCleanups.push(function () {
      if (core._inputEvent === patchedInputEvent) core._inputEvent = origInputEvent;
    });
  }

  if (core && typeof core._keyDown === 'function') {
    var origKeyDown = core._keyDown;
    var patchedKeyDown = function (e) {
      if (!isModifierOrCopyKey(e) && (!e || (e.keyCode !== 229 && e.key !== 'Process'))) {
        recentBeforeInsert = null;
      }
      if (externalSelection && !term._imeComposing && !(helper && helper._isComposing) && !isModifierOrCopyKey(e)) {
        resetBuffer();
      }
      if (!term._imeComposing && !(helper && helper._isComposing) && (!e || (e.keyCode !== 229 && e.key !== 'Process'))) {
        if (!isModifierOrCopyKey(e)) clearedByExternalEmpty = false;
        flushPending();
      }
      var result = origKeyDown.call(this, e);
      if (!term._imeComposing && !(helper && helper._isComposing) && (!e || (e.keyCode !== 229 && e.key !== 'Process'))) {
        var isPlainBackspace = e && (e.key === 'Backspace' || e.keyCode === 8) && !e.ctrlKey && !e.altKey && !e.metaKey;
        if (isPlainBackspace && (e.defaultPrevented || result === false)) {
          armDirectBackspaceInTask();
          if (area.value !== '' || syncedValue !== '') {
            var nextVal = _popLastImeGrapheme(area.value);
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
        if ((e && e.defaultPrevented) || result === false || area.value === '') {
          if (area.value !== '' || syncedValue !== '') {
            resetBuffer();
          }
        }
      }
      return result;
    };
    core._keyDown = patchedKeyDown;
    patchedCleanups.push(function () {
      if (core._keyDown === patchedKeyDown) core._keyDown = origKeyDown;
    });
  }

  if (core && typeof core._keyPress === 'function') {
    var origKeyPress = core._keyPress;
    var patchedKeyPress = function (e) {
      var result = origKeyPress.call(this, e);
      if (this._keyPressHandled && !term._imeComposing && !(helper && helper._isComposing)) {
        if (e && e.defaultPrevented) {
          resetBuffer();
        } else if (typeof queueMicrotask === 'function') {
          queueMicrotask(function () {
            if (!disposed && !term._imeComposing && !(helper && helper._isComposing)) {
              syncedValue = area.value;
              syncHelperPositions();
            }
          });
        }
      }
      return result;
    };
    core._keyPress = patchedKeyPress;
    patchedCleanups.push(function () {
      if (core._keyPress === patchedKeyPress) core._keyPress = origKeyPress;
    });
  }

  if (core && typeof core.paste === 'function') {
    var origPaste = core.paste;
    var patchedPaste = function (data) {
      if (!disposed) {
        if (!term._imeComposing) {
          flushPending();
        } else if (typeof data === 'string' && data !== '') {
          interruptCompositionForPaste();
        }
        imeUntil = 0;
        imeText = '';
        imeSent = false;
      }
      var result = origPaste.call(this, data);
      if (!disposed) {
        if (term._imeComposing) {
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
    patchedCleanups.push(function () {
      if (core.paste === patchedPaste) core.paste = origPaste;
    });
  }

  if (core && core._selectionService && typeof core._selectionService.onLinuxMouseSelection === 'function') {
    var linuxSelDisp = core._selectionService.onLinuxMouseSelection(function () {
      markExternalAreaState();
    });
    if (linuxSelDisp && typeof linuxSelDisp.dispose === 'function') {
      patchedCleanups.push(function () { linuxSelDisp.dispose(); });
    }
  }

  function onBlur() {
    if (!term._imeComposing && explicitCompositionEnd && (pendingFlushTimer !== null || pendingFromComposition || (helper && helper._isSendingComposition))) {
      if (area.value === '' && pendingCompositionValue) {
        area.value = pendingCompositionValue;
      }
      flushPending();
    }
    term._imeComposing = false;
    if (helper) {
      helper._isComposing = false;
      if (helper._compositionView && helper._compositionView.classList) helper._compositionView.classList.remove('active');
    }
    var snapshot = syncedValue || (area.value && area.value === syncedValue ? area.value : '') || suspendedDraft;
    if (snapshot && snapshot.trim() && snapshot.length <= _LEGACY_DRAFT_MAX_CHARS) {
      suspendedDraft = snapshot;
      persistDraftNow(snapshot);
    }
    imeUntil = 0;
    imeText = '';
    imeSent = false;
    resetBuffer({ force: true, clearDraft: false });
  }

  function onFocus() {
    if (term._imeComposing) return;
    if (area.value === '') {
      if (!restoreDraftBeforeFocus() && syncedValue !== '') {
        syncedValue = '';
        syncHelperPositions();
      }
    }
  }

  function onPasteCapture(e) {
    prepareBeforeXtermPaste(e);
  }

  function onPaste(e) {
    syncAfterPaste(e, { allowPreventDefault: true });
  }

  function onStart() {
    interruptedComposition = null;
    lastSettledComp = null;
    recentBeforeInsert = null;
    if (!helper) {
      if (externalSelection && !term._imeComposing) {
        composingFromExternal = {
          value: externalSelection.value,
          start: externalSelection.start,
          end: externalSelection.end,
          baseline: '',
          baseStart: 0,
          baseEnd: 0,
        };
        externalSelection = null;
        clearPendingFlush();
        syncedValue = '';
        syncHelperPositions();
      } else {
        if (pendingFlushTimer !== null) {
          clearPendingFlush();
          flushTextareaDiff({ fromComposition: false });
        }
        if (!term._imeComposing && area.value === '' && syncedValue !== '') {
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
        var baseLen = syncedValue.length;
        compBaseStart = typeof area.selectionStart === 'number'
          ? Math.max(0, Math.min(area.selectionStart, baseLen))
          : baseLen;
        compBaseEnd = typeof area.selectionEnd === 'number'
          ? Math.max(compBaseStart, Math.min(area.selectionEnd, baseLen))
          : baseLen;
      }
      term._imeComposing = true;
    }
    imeSent = false;
    imeText = '';
    clearMobileLineBreak();
  }

  function onUpdate(e) {
    if (!helper) lastCompositionUpdate = (e && e.data) || '';
  }

  function onEnd(e) {
    if (!helper) term._imeComposing = false;
    explicitCompositionEnd = true;
    imeText = (e && e.data) || '';
    imeSent = false;
    if (interruptedComposition) {
      var ic = interruptedComposition;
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
        return;
      }
      var interruptedCommitDom = (imeText && ic.baseline) ? (ic.basePrefix + imeText + ic.baseSuffix) : '';
      var interruptedExtCommitDom = (imeText && ic.domValue && ic.domValue !== ic.baseline && ic.domValue !== ic.preeditDom)
        ? (ic.domValue + imeText)
        : '';
      if (imeText) {
        var staleList = [];
        if (ic.domValue) staleList.push(ic.domValue);
        if (ic.preeditDom && staleList.indexOf(ic.preeditDom) === -1) staleList.push(ic.preeditDom);
        if (ic.baseline && staleList.indexOf(ic.baseline) === -1) staleList.push(ic.baseline);
        if (interruptedCommitDom && staleList.indexOf(interruptedCommitDom) === -1) staleList.push(interruptedCommitDom);
        if (interruptedExtCommitDom && staleList.indexOf(interruptedExtCommitDom) === -1) staleList.push(interruptedExtCommitDom);
        pendingInterruptedStale = staleList.length ? staleList : null;
        var isStaleCommitDom = (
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
          area.value = syncedValue + imeText;
          moveCaretToEnd();
        }
      } else {
        interruptedComposition = null;
        pendingInterruptedStale = null;
      }
    }
    imeUntil = Date.now() + imeGuardMs;
    if (pendingFromComposition || (helper && helper._isSendingComposition)) {
      if (!imeText) {
        var commit = computeTextareaCommit(area.value, {
          fromComposition: true,
          compositionText: '',
          explicitCancel: true,
        });
        if (composingFromExternal && composingFromExternal.baseline && commit.nextValue === composingFromExternal.baseline) {
          var prevExt = composingFromExternal;
          var prevPreedit = lastCompositionUpdate;
          var baseline = prevExt.baseline;
          var pRawStart = typeof prevExt.baseStart === 'number' ? prevExt.baseStart : baseline.length;
          var pRawEnd = typeof prevExt.baseEnd === 'number' ? prevExt.baseEnd : baseline.length;
          var pStart = Math.max(0, Math.min(pRawStart, baseline.length));
          var pEnd = Math.max(pStart, Math.min(pRawEnd, baseline.length));
          var preeditDom = prevPreedit ? (baseline.slice(0, pStart) + prevPreedit + baseline.slice(pEnd)) : '';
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
            baseline: baseline,
            preeditDom: preeditDom,
            extDom: prevExt.value || '',
            hadExternal: true,
          });
          pendingCompositionCommit = '';
          pendingCompositionValue = '';
        } else if (composingFromExternal && commit.resetOnly) {
          var prevResetExt = composingFromExternal;
          var prevResetPreedit = lastCompositionUpdate;
          resetBuffer({ clearDraft: false });
          recordSettledComposition({
            kind: 'cancel',
            text: '',
            settledValue: '',
            baseline: '',
            preeditDom: prevResetPreedit || '',
            extDom: prevResetExt.value || '',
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
        var commit = computeTextareaCommit(area.value, { fromComposition: true, compositionText: imeText });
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
  }

  function onBeforeInput(e) {
    if (!term._imeComposing && !(e && e.isComposing) && e && e.inputType === 'insertText' && typeof e.data === 'string' && e.data) {
      recentBeforeInsert = { data: e.data, valueBefore: area.value, at: Date.now() };
    }
    var isMobile = window.MobileUI ? window.MobileUI.isMobile() : window.innerWidth < 768;
    if (!isMobile || term._imeComposing || (e && e.isComposing)) return;
    var inputType = (e && e.inputType) || '';
    var isLineBreak = e.inputType === 'insertLineBreak' || inputType === 'insertParagraph' || (inputType === 'insertText' && e.data === '\n');
    if (isLineBreak) {
      if (e.cancelable) {
        e.preventDefault();
        if (!shouldSuppressData('\r')) {
          if (externalSelection) resetBuffer();
          clearPendingFlush();
          if (helper) helper._isSendingComposition = false;
          flushTextareaDiff({ fromComposition: false });
          sendCr();
          resetBuffer();
        }
        return;
      }
      if (externalSelection) resetBuffer();
      mobileLineBreakUntil = Date.now() + 120;
      clearTimeout(mobileLineBreakTimer);
      mobileLineBreakTimer = setTimeout(function () {
        mobileLineBreakTimer = null;
        if (disposed || !(mobileLineBreakUntil > 0)) return;
        mobileLineBreakUntil = 0;
        var currentVal = area.value;
        var withoutTrailingNl = currentVal.endsWith('\n') ? currentVal.slice(0, -1) : currentVal;
        var extraDelta = _diffTextareaValue(syncedValue, withoutTrailingNl);
        resetBuffer();
        if (!term._imeComposing && !shouldSuppressData('\r')) {
          if (extraDelta) emitTerminalData(extraDelta);
          sendCr();
        }
      }, 20);
      return;
    }

    if (directBackspaceInTask && (inputType === 'deleteContentBackward' || inputType === 'deleteWordBackward' || inputType === 'deleteSoftLineBackward' || inputType === 'deleteByCut' || inputType === 'deleteContent')) {
      if (e.cancelable) e.preventDefault();
      return;
    }

    if ((inputType === 'deleteContentBackward' || inputType === 'deleteWordBackward' || inputType === 'deleteSoftLineBackward')
      && area.value === ''
      && syncedValue === '') {
      if (clearedByExternalEmpty) {
        clearedByExternalEmpty = false;
        if (restoreDraftBeforeFocus()) return;
      }
      if (e.cancelable) e.preventDefault();
      clearPendingFlush();
      suspendedDraft = '';
      clearPersistTimer();
      deletePersistedDraft();
      if (inputType === 'deleteSoftLineBackward') sendSeq('\x15');
      else if (inputType === 'deleteWordBackward') sendSeq('\x17');
      else sendSeq('\x7f');
    }
  }

  function onKeyDown(e) {
    var composing = term._imeComposing || (e && e.isComposing);
    if (!composing) return;
    if (e.key === 'Enter' || e.keyCode === 13) {
      e.stopPropagation();
      e.preventDefault();
    } else if (e.key === 'Backspace' || e.keyCode === 8) {
      e.stopPropagation();
    }
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') persistDraftNow();
  }

  function onPageHide() {
    persistDraftNow();
  }

  function onElementPasteCapture(e) {
    if (isEditableChildEventInsideTermEl(e)) {
      var target = e && e.target;
      if (target && target !== area && target !== termEl && e && e.bubbles !== false) {
        var stopHost = target.nodeType === 1 ? target : target.parentElement;
        if (stopHost && typeof stopHost.addEventListener === 'function') {
          var cleanupStop = function () {
            if (typeof stopHost.removeEventListener === 'function') {
              stopHost.removeEventListener('paste', onStop);
            }
          };
          var onStop = function (ev) {
            if (ev === e) {
              ev.stopPropagation();
              cleanupStop();
            }
          };
          stopHost.addEventListener('paste', onStop);
          if (typeof queueMicrotask === 'function') {
            queueMicrotask(cleanupStop);
          } else if (typeof setTimeout === 'function') {
            setTimeout(cleanupStop, 0);
          }
        }
      }
      return;
    }
    prepareBeforeXtermPaste(e);
  }
  function onElementPaste(e) {
    if (isEditableChildEventInsideTermEl(e)) return;
    syncAfterPaste(e, { allowPreventDefault: true });
  }
  function onElementContextMenu() {
    markExternalAreaState();
  }
  function onElementMouseDown(e) {
    if (e && e.button === 2) markExternalAreaState();
  }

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
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', onPageHide);

  return {
    isComposing: function () { return Boolean(term._imeComposing); },
    normalizeInputData: normalizeInputData,
    shouldSuppressData: shouldSuppressData,
    restoreDraftBeforeFocus: restoreDraftBeforeFocus,
    interruptForPaste: prepareForFallbackPaste,
    resetBuffer: resetBuffer,
    dispose: function () {
      if (disposed) return;
      disposed = true;
      interruptedComposition = null;
      pendingInterruptedStale = null;
      explicitCompositionEnd = false;
      lastSettledComp = null;
      recentBeforeInsert = null;
      var hadPending = Boolean(
        term._imeComposing
        || (helper && helper._isComposing)
        || pendingFlushTimer !== null
        || (helper && helper._isSendingComposition)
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
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      term._imeComposing = false;
      if (helper) {
        helper._isComposing = false;
        helper._isSendingComposition = false;
        if (helper._compositionView && helper._compositionView.classList) helper._compositionView.classList.remove('active');
      }
      for (var i = patchedCleanups.length - 1; i >= 0; i--) {
        patchedCleanups[i]();
      }
      patchedCleanups.length = 0;
    },
  };
}

// === Mount Terminal Instance ===

function _mountTerminal(termContainer, nozoom) {
  var term = createTerminalInstance(null, null, nozoom);
  var fitAddon = new FitAddon.FitAddon();
  var paneId = state.currentPane;
  if (typeof TerminalTrace !== 'undefined') term._trace = TerminalTrace.attach(term);
  // Selecting a pane changes no route, and what follows it needs to hear about that.
  if (window.CustomEvent) window.dispatchEvent(new window.CustomEvent('terminal-pane-selected'));

  term.loadAddon(fitAddon);
  // URL + file-path links are both handled by FilePreview's unified provider
  // (link-detect.js, terminal plugin), which merges soft-wrapped rows — something the
  // old WebLinksAddon (per display row) could not do. No web-links addon.
  if (typeof FilePreview !== 'undefined' && TerminalTarget.hasNode()) {
    // Paths resolve on the pane's own machine: FilePreview calls go through the
    // server in view (Api.activeUrl). A basic-mode host has no file API.
    // Split mode shows the whole window: a relative path is resolved in the
    // pane it is printed in, found from the window's layout.
    FilePreview.registerLinkProvider(term, state.currentPane, _resolvePreviewPaneId, undefined,
      nozoom ? { panes: function () { return TerminalTarget.listPanes(); } } : undefined);
  }

  term.open(termContainer);

  // A pasted image (or a dropped file) is uploaded to the pane's machine and
  // its path pasted: the program in the pane cannot read this browser's
  // clipboard. The listeners live on term.element and go with it.
  if (window.TerminalUpload && term.element) {
    TerminalUpload.install(term.element, {
      serverId: function () {
        var id = TerminalTarget.serverId || 'local';
        var slots = window.PanelSlots;
        if (!TerminalTarget.hasNode() || (slots && !slots.hasPlugin('upload', id))) return null;
        return id;
      },
      isCurrent: function () { return terminalState.term === term; },
      paste: function (text) {
        var ws = terminalState.ws;
        if (!ws || ws._ended || ws.readyState !== WebSocket.OPEN) return false;
        if (term.options && term.options.disableStdin) return false; // xterm would drop it
        term.paste(text);
        if (term._imeController) term._imeController.resetBuffer();
        return true;
      },
      copy: function (text) { _copyToClipboard(text); },
      notify: _showToast,
    });
  }

  // Disable mobile soft keyboard autocorrect/autocomplete to reduce
  // IME composition interference (Enter interpreted as delete, etc.)
  if (term.textarea) {
    term.textarea.setAttribute('autocapitalize', 'off');
    term.textarea.setAttribute('autocomplete', 'off');
    term.textarea.setAttribute('autocorrect', 'off');
    term.textarea.setAttribute('spellcheck', 'false');
    // Use enterkeyhint="enter" (never "send"): Android IMEs gray out IME_ACTION_SEND
    // when xterm's hidden textarea is empty (e.g. after closing & reopening the keyboard).
    term.textarea.setAttribute('enterkeyhint', 'enter');
    var legacyDraftKey = [
      typeof TerminalTarget !== 'undefined' ? (TerminalTarget.serverId || 'local') : 'local',
      typeof TerminalTarget !== 'undefined' ? (TerminalTarget.instanceId || '') : '',
      paneId || (typeof TerminalTarget !== 'undefined' ? (TerminalTarget.paneId || '') : ''),
    ].filter(Boolean).join('|');
    term._legacyHydrated = false;
    term._imeController = _installLegacyTerminalImeController(term, {
      draftKey: legacyDraftKey,
      isHydrated: function () { return Boolean(term._legacyHydrated); },
    });
  }

  // Whatever decides the cell size settles before the socket opens, because the
  // size sent with the attach has to be the final one: a later change costs a full
  // redraw, and on a Windows host a second tmux client that clears the screen. The
  // renderer counts too, as WebGL rounds cells differently from the default one.
  // WebGL comes after the font: a slow webfont finishing after WebGL has built its
  // glyph atlas leaves the buffer populated but the canvas blank (most visible on
  // phones). Only the small core slice is awaited, and only briefly: on a slow link
  // (null = timed out) this terminal stays in the fallback monospace it attached
  // with; see _applyLateCoreFont. CJK and icon slices load on demand.
  var rendererReady = _coreFontWait().then(function (fontState) {
    if (terminalState.term !== term) return;
    if (term._trace) term._trace.mark('font', { state: String(fontState) });
    if (fontState === true) term.options.fontFamily = TERMINAL_FONT_FAMILY;
    if (fontState === null) {
      TerminalFonts.coreReady(0).then(function (loaded) {
        if (loaded && terminalState.term === term) term._lateCoreFont = true;
      });
    }
    if (typeof WebglAddon !== 'undefined') {
      try {
        var webglAddon = new WebglAddon.WebglAddon();
        webglAddon.onContextLoss(function () {
          webglAddon.dispose();
          if (terminalState.term === term) term.refresh(0, term.rows - 1);
        });
        term.loadAddon(webglAddon);
        var webglRenderer = term._core && term._core._renderService && term._core._renderService._renderer && term._core._renderService._renderer.value;
        if (webglRenderer && typeof webglRenderer.renderRows === 'function' && !webglRenderer._anymuxClearBeforeRenderPatched) {
          var origRenderRows = webglRenderer.renderRows;
          webglRenderer._anymuxClearBeforeRenderPatched = true;
          webglRenderer.renderRows = function anymuxClearBeforeRenderRows(start, end) {
            var gl = this._gl;
            if (gl && this._isAttached && this._glyphRenderer && this._glyphRenderer.value
              && this._rectangleRenderer && this._rectangleRenderer.value
              && typeof gl.clearColor === 'function' && typeof gl.clear === 'function'
              && (typeof gl.isContextLost !== 'function' || !gl.isContextLost())) {
              gl.clearColor(0, 0, 0, 0);
              gl.clear(gl.COLOR_BUFFER_BIT);
            }
            return origRenderRows.call(this, start, end);
          };
        }
      } catch (_e) {
        if (webglAddon) {
          try { webglAddon.dispose(); } catch (_disposeError) {}
        }
        // WebGL not available — keep the default renderer
      }
    }
    if (typeof term.clearTextureAtlas === 'function') {
      term.clearTextureAtlas();
    }
    term.refresh(0, term.rows - 1);
    // Last: a slice problem must never cost the terminal its renderer.
    _watchFontSlices(term);
  }).catch(function () { /* keep the working default renderer and font */ });

  // Small delay to ensure DOM is ready for fitting
  setTimeout(function () {
    if (terminalState.term !== term || !termContainer.clientWidth || !termContainer.clientHeight) return;
    fitAddon.fit();
    // The socket can open before this final fit. Send the fitted dimensions
    // again so tmux never keeps drawing at the default/narrow PTY width.
    _syncTerminalSize(terminalState.ws, term, true);
    // On mobile, don't auto-focus to avoid browser scroll-to-focus pushing header away
    if (!_isMobileTerminal()) {
      term.focus();
    }
    // Reset the mount container's scroll after mount — focus or xterm layout
    // may have caused scroll.
    var contentEl = _terminalContainer();
    if (contentEl) contentEl.scrollTop = 0;
  }, 50);


  // Connect WebSocket (nozoom = split mode, shows full window with native tmux splits)
  // Reconnecting replaces the socket, so everything below reads terminalState.ws
  // when it runs; a socket captured here would be closed after the first drop.
  rendererReady.then(function () {
    if (terminalState.term !== term || !termContainer.isConnected) return;
    if (termContainer.clientWidth && termContainer.clientHeight) fitAddon.fit();
    terminalState.ws = connectTerminalWs(paneId, term, nozoom);
  });

  function _openTerminalWs() {
    var current = terminalState.term === term ? terminalState.ws : null;
    return current && current.readyState === WebSocket.OPEN ? current : null;
  }

  // Enable touch scrolling on mobile.
  // xterm.js preventDefault()s all touch events on its canvas, and tmux uses
  // the alternate screen buffer so xterm's local scrollback is empty.
  // Solution: overlay intercepts touch gestures and sends mouse wheel escape
  // sequences through the WebSocket so tmux handles the scrolling directly.
  var overlay = document.createElement('div');
  overlay.className = 'terminal-touch-overlay';
  termContainer.appendChild(overlay);

  // Long-press to select text: convert touch coordinates to terminal row/col,
  // use term.select() to highlight word, allow drag to extend selection.
  var longPress = { timer: null, active: false };
  var sel = { anchorRow: 0, anchorCol: 0, dragging: false };
  var LONG_PRESS_MS = 500;
  var LONG_PRESS_MOVE_TOLERANCE = 10; // px

  // Cell metrics in on-screen px. Cached per gesture: getBoundingClientRect()
  // forces synchronous layout, and touchmove fires on every frame.
  var cellCache = null;

  function _cellMetrics() {
    if (cellCache) return cellCache;
    var screen = termContainer.querySelector('.xterm-screen');
    if (!screen) return null;
    var rect = screen.getBoundingClientRect();
    if (!rect.height || !term.cols || !term.rows) return null;
    cellCache = {
      left: rect.left,
      top: rect.top,
      w: rect.width / term.cols,
      h: rect.height / term.rows,
    };
    return cellCache;
  }

  // Convert touch clientX/Y to terminal col/row
  function _touchToCell(clientX, clientY) {
    var m = _cellMetrics();
    if (!m) return null;
    var col = Math.floor((clientX - m.left) / m.w);
    var row = Math.floor((clientY - m.top) / m.h);
    col = Math.max(0, Math.min(term.cols - 1, col));
    row = Math.max(0, Math.min(term.rows - 1, row));
    return { col: col, row: row };
  }

  // Get line text from buffer at a viewport row
  function _getLineText(viewportRow) {
    var bufRow = term.buffer.active.viewportY + viewportRow;
    var line = term.buffer.active.getLine(bufRow);
    return line ? line.translateToString() : '';
  }

  // Find word boundaries at col in lineText
  function _wordBounds(lineText, col) {
    if (col >= lineText.length || /\s/.test(lineText[col])) {
      // On whitespace — select single char
      return { start: col, end: col + 1 };
    }
    var start = col, end = col;
    while (start > 0 && /\S/.test(lineText[start - 1])) start--;
    while (end < lineText.length && /\S/.test(lineText[end])) end++;
    return { start: start, end: end };
  }

  function _enterSelectionMode(clientX, clientY) {
    var cell = _touchToCell(clientX, clientY);
    if (!cell) return;
    longPress.active = true;
    if (navigator.vibrate) navigator.vibrate(30);

    // Select word at long-press position
    var lineText = _getLineText(cell.row);
    var bounds = _wordBounds(lineText, cell.col);
    var bufRow = term.buffer.active.viewportY + cell.row;
    term.select(bounds.start, bufRow, bounds.end - bounds.start);

    sel.anchorRow = cell.row;
    sel.anchorCol = cell.col;
    sel.dragging = true;

    _showCopyButton();
    _updatePreview();
  }

  // Extend selection from anchor to current touch position (character-level,
  // works across lines via xterm's select() length wrapping)
  function _extendSelection(clientX, clientY) {
    var cell = _touchToCell(clientX, clientY);
    if (!cell) return;

    // Determine start and end in viewport coordinates
    var startRow, startCol, endRow, endCol;
    if (cell.row < sel.anchorRow || (cell.row === sel.anchorRow && cell.col < sel.anchorCol)) {
      sel.dragDirection = 'up';
      startRow = cell.row; startCol = cell.col;
      endRow = sel.anchorRow; endCol = sel.anchorCol;
    } else {
      sel.dragDirection = 'down';
      startRow = sel.anchorRow; startCol = sel.anchorCol;
      endRow = cell.row; endCol = cell.col;
    }

    // Snap start to word beginning, end to word end
    var startLine = _getLineText(startRow);
    var endLine = _getLineText(endRow);
    var sBounds = _wordBounds(startLine, startCol);
    var eBounds = _wordBounds(endLine, endCol);

    var selCol = sBounds.start;
    var selBufRow = term.buffer.active.viewportY + startRow;
    // Total length = remaining chars on start line + full middle lines + chars on end line
    var length;
    if (startRow === endRow) {
      length = eBounds.end - sBounds.start;
    } else {
      length = (term.cols - sBounds.start); // rest of start line
      for (var r = startRow + 1; r < endRow; r++) length += term.cols;
      length += eBounds.end; // end line
    }
    term.select(selCol, selBufRow, length);
    _showCopyButton();
    _updatePreview();
  }

  function _updatePreview() {
    var text = term.getSelection();
    if (!text) { _hidePreview(); return; }
    var el = termContainer.querySelector('.term-sel-preview');
    if (!el) {
      el = document.createElement('textarea');
      el.className = 'term-sel-preview';
      el.spellcheck = false;
      el.autocomplete = 'off';
      // Stop touch events on preview from propagating to overlay
      el.addEventListener('touchstart', function (ev) { ev.stopPropagation(); });
      el.addEventListener('touchmove', function (ev) { ev.stopPropagation(); });
      el.addEventListener('touchend', function (ev) { ev.stopPropagation(); });
      termContainer.appendChild(el);
    }
    // Only update value while dragging; once user lifts finger they can edit freely
    if (sel.dragging) {
      el.value = text;
      if (sel.dragDirection === 'up') {
        el.scrollTop = 0;
      } else {
        el.scrollTop = el.scrollHeight;
      }
    }
  }

  // Get the current preview text (user may have edited it)
  function _getPreviewText() {
    var el = termContainer.querySelector('.term-sel-preview');
    return el ? el.value : '';
  }

  function _hidePreview() {
    var el = termContainer.querySelector('.term-sel-preview');
    if (el) el.remove();
  }

  function _exitSelectionMode() {
    if (!longPress.active) return;
    longPress.active = false;
    sel.dragging = false;
    _hideCopyButton();
    _hidePreview();
    term.clearSelection();
  }

  function _showCopyButton() {
    if (!term.getSelection()) return;
    var existing = termContainer.querySelector('.term-copy-btn');
    if (existing) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'term-copy-btn';
    btn.textContent = '复制';
    btn.setAttribute('aria-label', '复制选中内容');
    var handled = false;
    function handleCopy(ev) {
      if (handled) return;
      handled = true;
      ev.stopPropagation();
      ev.preventDefault();
      var text = _getPreviewText() || term.getSelection();
      if (text) _copyToClipboard(text);
      term.clearSelection();
      longPress.active = false;
      sel.dragging = false;
      _hideCopyButton();
      _hidePreview();
    }
    btn.addEventListener('touchend', handleCopy);
    btn.addEventListener('click', handleCopy);
    termContainer.appendChild(btn);
  }

  function _hideCopyButton() {
    var btn = termContainer.querySelector('.term-copy-btn');
    if (btn) btn.remove();
  }

  // Emit `lines` worth of SGR wheel events at the given screen point.
  // Shared by finger-tracking drag and inertial fling.
  function _sendWheelLines(lines, clientX, clientY) {
    var ws = _openTerminalWs();
    if (!ws) return false;
    // Send the wheel event at the finger's terminal cell, NOT 1;1 — tmux
    // treats the 1;1 corner as outside any pane and drops WheelUpPane, so
    // a hard-coded 1;1 never scrolls. Cell coords are 1-based; clamp to >=2
    // to stay clear of the dead corner. Targeting the touched cell also
    // routes the scroll to the correct pane in split layouts.
    var cell = _touchToCell(clientX, clientY);
    var mx = Math.max(2, (cell ? cell.col : 1) + 1);
    var my = Math.max(2, (cell ? cell.row : 1) + 1);
    var btn = lines > 0 ? 65 : 64;
    var seq = '\x1b[<' + btn + ';' + mx + ';' + my + 'M';
    var batch = '';
    for (var j = 0; j < Math.abs(lines); j++) { batch += seq; }
    ws.send(JSON.stringify({ type: 'input', data: batch }));
    return true;
  }

  // Inertial scrolling. Without it the view stops dead the instant the finger
  // lifts, which is the bulk of what reads as "not smooth" on touch.
  // Decay is exponential: v(t) = v0 * e^(-t/tau), so the glide distance is
  // tau * (v0 - FLING_MIN_V). 0.9672 per frame puts tau near 500ms, matching
  // UIScrollView's normal deceleration rate.
  var FLING_START_V = 0.08;        // px/ms — below this a lift is not a flick
  var FLING_MIN_V = 0.015;         // px/ms — decay floor, stop here
  var FLING_DECAY = 0.9672;        // per 16.67ms frame => tau ~500ms
  var FLING_IDLE_CANCEL_MS = 100;  // finger paused before lifting = no fling
  var FLING_VELOCITY_WINDOW_MS = 90;
  var FLING_MAX_LINES_PER_FRAME = 8;
  var flingRaf = null;

  function _stopFling() {
    if (flingRaf !== null) {
      cancelAnimationFrame(flingRaf);
      flingRaf = null;
    }
  }

  // Velocity from a short trailing window rather than an exponential average:
  // an EMA starts at zero and chases the finger's natural slow-down just before
  // release, which underestimates the launch velocity.
  var vSamples = [];

  function _trackVelocity(now, clientY) {
    vSamples.push({ t: now, y: clientY });
    while (vSamples.length > 2 && now - vSamples[0].t > FLING_VELOCITY_WINDOW_MS) {
      vSamples.shift();
    }
  }

  function _windowVelocity() {
    if (vSamples.length < 2) return 0;
    var first = vSamples[0];
    var last = vSamples[vSamples.length - 1];
    var span = last.t - first.t;
    if (span <= 0) return 0;
    return (first.y - last.y) / span;
  }

  function _startFling(initialVelocity, clientX, clientY) {
    _stopFling();
    var velocity = initialVelocity;
    var accum = 0;
    var lastT = 0;

    function step(t) {
      flingRaf = null;
      if (!_openTerminalWs()) return;
      if (!lastT) {
        lastT = t;
        flingRaf = requestAnimationFrame(step);
        return;
      }
      var dt = t - lastT;
      lastT = t;

      accum += velocity * dt;
      var m = _cellMetrics();
      var lineH = m ? m.h : 16;
      var lines = Math.trunc(accum / lineH);
      if (lines !== 0) {
        var capped = Math.max(-FLING_MAX_LINES_PER_FRAME,
          Math.min(FLING_MAX_LINES_PER_FRAME, lines));
        if (!_sendWheelLines(capped, clientX, clientY)) return;
        accum -= lines * lineH;
      }

      velocity *= Math.pow(FLING_DECAY, dt / 16.67);
      if (Math.abs(velocity) < FLING_MIN_V) return;
      flingRaf = requestAnimationFrame(step);
    }

    flingRaf = requestAnimationFrame(step);
  }

  // Unified touch handler: vertical = tmux scroll; horizontal = adjacent pane.
  var ts = {
    startX: 0, startY: 0, lastY: 0,
    moved: false, scrollAccum: 0,
    direction: null,  // null | 'vertical' | 'horizontal'
    startTime: 0,
    cancelled: false,
    lastMoveTime: 0,
  };
  var refocusOnClick = false;
  var LOCK_DISTANCE = 12;         // px before direction locks
  // Pinch-to-zoom state
  var pinch = { active: false, startDist: 0, startFontSize: 0 };

  function _pinchDist(e) {
    var t0 = e.touches[0], t1 = e.touches[1];
    var dx = t1.clientX - t0.clientX, dy = t1.clientY - t0.clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }

  overlay.addEventListener('touchstart', function (e) {
    _stopFling();
    if (e.touches.length > 1) ts.cancelled = true;
    if (e.touches.length === 2) {
      // Start pinch-to-zoom
      clearTimeout(longPress.timer);
      pinch.active = true;
      pinch.startDist = _pinchDist(e);
      pinch.startFontSize = term.options.fontSize || 14;
      ts.direction = null;
      e.preventDefault();
      return;
    }
    if (e.touches.length === 1) {
      pinch.active = false;
      ts.cancelled = false;
      cellCache = null;
      var t = e.touches[0];
      ts.startX = t.clientX;
      ts.startY = t.clientY;
      ts.lastY = t.clientY;
      ts.moved = false;
      ts.scrollAccum = 0;
      ts.direction = null;
      ts.startTime = Date.now();
      refocusOnClick = false;
      vSamples.length = 0;
      ts.lastMoveTime = ts.startTime;

      // Start long-press timer (only if not already in selection mode)
      if (!longPress.active) {
        var lpX = t.clientX, lpY = t.clientY;
        clearTimeout(longPress.timer);
        longPress.timer = setTimeout(function () {
          if (!ts.moved) {
            _enterSelectionMode(lpX, lpY);
          }
        }, LONG_PRESS_MS);
      }
    }
  });

  overlay.addEventListener('touchmove', function (e) {
    // In selection mode, drag to extend selection
    if (longPress.active && sel.dragging && e.touches.length === 1) {
      var dt = e.touches[0];
      _extendSelection(dt.clientX, dt.clientY);
      e.preventDefault();
      return;
    }

    // Cancel long-press if finger moved too far
    if (longPress.timer && e.touches.length === 1) {
      var lt = e.touches[0];
      var ldx = lt.clientX - ts.startX;
      var ldy = lt.clientY - ts.startY;
      if (Math.abs(ldx) > LONG_PRESS_MOVE_TOLERANCE || Math.abs(ldy) > LONG_PRESS_MOVE_TOLERANCE) {
        clearTimeout(longPress.timer);
        longPress.timer = null;
      }
    }

    // Pinch-to-zoom: adjust font size
    if (e.touches.length === 2 && pinch.active) {
      var dist = _pinchDist(e);
      var scale = dist / pinch.startDist;
      var newSize = Math.round(pinch.startFontSize * scale);
      newSize = Math.max(_isMobileTerminal() ? MOBILE_MIN_FONT_SIZE : 8, Math.min(22, newSize));
      if (newSize !== term.options.fontSize) {
        _setFontOffset(newSize - (_isMobileTerminal() ? MOBILE_BASE_FONT_SIZE : DESKTOP_BASE_FONT_SIZE));
        term.options.fontSize = newSize;
        fitAddon.fit();
        cellCache = null;
        _syncTerminalSize(terminalState.ws, term);
      }
      e.preventDefault();
      return;
    }
    if (e.touches.length !== 1 || pinch.active) return;
    var t = e.touches[0];
    var dx = t.clientX - ts.startX;
    var dy = t.clientY - ts.startY;

    // Lock direction after initial movement
    if (!ts.direction) {
      if (Math.abs(dx) >= LOCK_DISTANCE || Math.abs(dy) >= LOCK_DISTANCE) {
        ts.direction = Math.abs(dx) > Math.abs(dy) ? 'horizontal' : 'vertical';
      } else {
        return; // Not enough movement yet
      }
    }
    ts.moved = true;

    if (ts.direction === 'horizontal') {
      // Keep horizontal gestures local instead of triggering browser history.
      e.preventDefault();
    } else {
      // Vertical: tmux scroll
      var scrollDy = ts.lastY - t.clientY;
      ts.lastY = t.clientY;
      ts.scrollAccum += scrollDy;

      var mvNow = Date.now();
      if (mvNow > ts.lastMoveTime) {
        _trackVelocity(mvNow, t.clientY);
        ts.lastMoveTime = mvNow;
      }

      // One wheel event scrolls tmux by exactly one row, so the threshold must
      // be the row's real on-screen height. A fixed 16px drifts from the finger
      // because mobile font sizes land at 10-12px (row height ~12-14px).
      var metrics = _cellMetrics();
      var lineH = metrics ? metrics.h : 16;
      var lines = Math.trunc(ts.scrollAccum / lineH);
      if (lines !== 0) {
        if (_sendWheelLines(lines, t.clientX, t.clientY)) {
          ts.scrollAccum -= lines * lineH;
        }
      }
      e.preventDefault();
    }
  });

  overlay.addEventListener('touchend', function (e) {
    clearTimeout(longPress.timer);
    longPress.timer = null;

    // In selection mode
    if (longPress.active) {
      if (sel.dragging) {
        // Finger lifted after drag — stop dragging, keep selection visible
        sel.dragging = false;
      } else {
        // Tap while selection is showing — exit selection mode
        _exitSelectionMode();
      }
      return;
    }

    if (pinch.active) {
      pinch.active = false;
      return;
    }
    if (ts.cancelled || e.touches.length) return;
    if (!ts.moved) {
      // Tap: check if tapped on a link (file path OR URL) first
      if (typeof FilePreview !== 'undefined') {
        var tapTouch = e.changedTouches[0];
        var tapCell = _touchToCell(tapTouch.clientX, tapTouch.clientY);
        if (tapCell) {
          var tapLine = _getLineText(tapCell.row);
          var tapHit = FilePreview.hitTest(tapLine, tapCell.col, term, tapCell.row);
          if (tapHit) {
            if (tapHit.kind === 'web') {
              FilePreview.activateHit(tapHit, state.currentPane);
            } else {
              _resolvePreviewPaneId().then(function (paneId) {
                FilePreview.activateHit(tapHit, paneId);
              });
            }
            return;
          }
        }
      }
      // No file path hit — focus xterm directly. Temporarily disabling this
      // overlay could strand pointer-events:none if Chrome Android froze before
      // the old restore timer ran, which made later swipes dead.
      refocusOnClick = true;
      _focusLegacyTerminal(term);
      return;
    }

    if (ts.direction === 'horizontal' && _isMobileTerminal()) {
      var dx = e.changedTouches[0].clientX - ts.startX;
      if (Math.abs(dx) >= 56) {
        e.preventDefault();
        switchPaneByDirection(dx < 0 ? 1 : -1);
      }
      return;
    }

    if (ts.direction === 'vertical') {
      // A finger that paused before lifting is a deliberate stop, not a flick.
      var idleMs = Date.now() - ts.lastMoveTime;
      var launchV = _windowVelocity();
      if (idleMs < FLING_IDLE_CANCEL_MS && Math.abs(launchV) >= FLING_START_V) {
        var ft = e.changedTouches[0];
        _startFling(launchV, ft.clientX, ft.clientY);
      }
      return;
    }

  });

  overlay.addEventListener('touchcancel', function () {
    clearTimeout(longPress.timer);
    longPress.timer = null;
    ts.cancelled = true;
    pinch.active = false;
    sel.dragging = false;
    _stopFling();
  });

  // Chrome focuses the touched overlay while dispatching its compatibility
  // click, immediately blurring xterm after touchend and closing the keyboard.
  // Refocus at the end of that trusted click so the IME stays attached.
  overlay.addEventListener('click', function (e) {
    if (!refocusOnClick) return;
    refocusOnClick = false;
    e.preventDefault();
    _focusLegacyTerminal(term, { blurIfStale: false });
  });

  // ResizeObserver for auto-fit
  var seenWidth = termContainer.clientWidth;
  var seenHeight = termContainer.clientHeight;
  var resizeObserver = new ResizeObserver(function () {
    if (terminalState.term !== term || !termContainer.clientWidth || !termContainer.clientHeight) return;
    // It also fires once on observe, which is no change at all.
    if (termContainer.clientWidth !== seenWidth || termContainer.clientHeight !== seenHeight) {
      seenWidth = termContainer.clientWidth;
      seenHeight = termContainer.clientHeight;
      _applyLateCoreFont(term);
    }
    fitAddon.fit();
    cellCache = null;
    _syncTerminalSize(terminalState.ws, term);
  });
  resizeObserver.observe(termContainer);

  // Ctrl+wheel to zoom font size (desktop).
  // Debounce: a single scroll gesture triggers only one font size step.
  var _wheelZoomTimer = null;
  var _wheelZoomDir = 0;
  termContainer.addEventListener('wheel', function (e) {
    if (!e.ctrlKey) return;
    e.preventDefault();
    e.stopPropagation();
    _wheelZoomDir += e.deltaY;
    clearTimeout(_wheelZoomTimer);
    _wheelZoomTimer = setTimeout(function () {
      if (terminalState.term !== term) return;
      if (_wheelZoomDir !== 0) {
        _adjustFontSize(_wheelZoomDir < 0 ? 1 : -1);
      }
      _wheelZoomDir = 0;
    }, 150);
  }, { passive: false, capture: true });

  // The shell follows visualViewport height. Legacy terminal pages still need a
  // ceiling measured from their actual top edge, not a guessed header height.
  var vpHandler = null;
  var vpOrientationHandler = null;
  if (window.visualViewport && _isMobileTerminal()) {
    var lastVpWidth = window.innerWidth;
    var initialVpHeight = window.visualViewport.height;
    vpHandler = function () {
      var viewport = window.visualViewport;
      if (typeof window.innerWidth === 'number' && window.innerWidth !== lastVpWidth) {
        lastVpWidth = window.innerWidth;
        initialVpHeight = Math.max(typeof window.innerHeight === 'number' ? window.innerHeight : 0, viewport.height);
      }
      var notPinchZoomed = viewport.scale == null || viewport.scale === 1;
      var keyboardOpen = notPinchZoomed && (initialVpHeight - viewport.height > 100);
      var view = termContainer.closest('.terminal-view');
      var controls = view && view.querySelector('.mobile-terminal-controls');
      var controlsHeight = controls ? controls.getBoundingClientRect().height : 0;
      if (keyboardOpen) {
        var available = viewport.offsetTop + viewport.height
          - termContainer.getBoundingClientRect().top - controlsHeight;
        termContainer.style.maxHeight = Math.max(0, available) + 'px';
      } else {
        initialVpHeight = Math.max(initialVpHeight, typeof window.innerHeight === 'number' ? window.innerHeight : 0, viewport.height);
        termContainer.style.maxHeight = '';
      }
      // Other viewport listeners resize the shell in the same event turn.
      requestAnimationFrame(function () {
        if (terminalState.term !== term) return;
        fitAddon.fit();
        _syncTerminalSize(terminalState.ws, term);
      });
    };
    window.visualViewport.addEventListener('resize', vpHandler);
    window.visualViewport.addEventListener('scroll', vpHandler);
    if (typeof window.addEventListener === 'function') {
      vpOrientationHandler = function () {
        lastVpWidth = window.innerWidth;
        initialVpHeight = Math.max(
          typeof window.innerHeight === 'number' ? window.innerHeight : 0,
          window.visualViewport ? window.visualViewport.height : 0,
        );
        vpHandler();
      };
      window.addEventListener('orientationchange', vpOrientationHandler);
    }
  }

  // Store references for cleanup
  terminalState.term = term;
  terminalState.fitAddon = fitAddon;
  terminalState.resizeObserver = resizeObserver;
  terminalState._vpHandler = vpHandler;
  terminalState._vpOrientationHandler = vpOrientationHandler;

  _watchTerminalViewport(_terminalContainer());
}

// === Reconnect Overlay ===

function _showReconnectOverlay(term, paneId, nozoom) {
  var termContainer = terminalState.termContainer;
  if (!termContainer) return;
  if (terminalState._reconnectCleanup) {
    terminalState._reconnectCleanup();
    terminalState._reconnectCleanup = null;
  }
  if (term._statusNotice) { term._statusNotice.remove(); term._statusNotice = null; }

  // Create overlay
  var overlay = document.createElement('div');
  overlay.className = 'terminal-reconnect-overlay';
  overlay.innerHTML =
    '<div class="terminal-reconnect-box">' +
    '<div class="terminal-reconnect-spinner"></div>' +
    '<div class="terminal-reconnect-text">连接已断开，正在重连...</div>' +
    '<button type="button" class="terminal-reconnect-retry terminal-status-primary" hidden>立即重连</button>' +
    '</div>';
  termContainer.appendChild(overlay);

  var attempt = 0;
  var maxAttempts = 10;
  var baseDelay = 1000;
  var textEl = overlay.querySelector('.terminal-reconnect-text');
  var spinner = overlay.querySelector('.terminal-reconnect-spinner');
  var retryBtn = overlay.querySelector('.terminal-reconnect-retry');
  var disposed = false;
  var activeReconnectWs = null;

  function cleanupReconnectListeners() {
    if (disposed) return;
    disposed = true;
    activeReconnectWs = null;
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pageshow', onPageShow);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  }

  function restartReconnect(forceImmediate) {
    if (disposed || state.currentTab !== 'terminal' || terminalState.term !== term || !overlay.isConnected) return;
    if (terminalState.pendingWs) {
      if (!forceImmediate) return;
      activeReconnectWs = null;
      _closeTerminalWs(terminalState.pendingWs);
      terminalState.pendingWs = null;
    }
    clearTimeout(terminalState.reconnectTimer);
    terminalState.reconnectTimer = null;
    attempt = 0;
    if (spinner) spinner.style.display = '';
    if (retryBtn) retryBtn.hidden = true;
    tryReconnect();
  }

  function onOnline() {
    restartReconnect(true);
  }

  function onPageShow(event) {
    if (event && event.persisted) {
      restartReconnect(true);
    } else if (attempt > maxAttempts) {
      restartReconnect(false);
    }
  }

  function onVisibilityChange() {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (attempt > maxAttempts && !terminalState.pendingWs && !terminalState.reconnectTimer) {
      restartReconnect(false);
    }
  }

  if (retryBtn) {
    retryBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      restartReconnect(true);
    });
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('online', onOnline);
    window.addEventListener('pageshow', onPageShow);
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  terminalState._reconnectCleanup = cleanupReconnectListeners;

  function tryReconnect() {
    terminalState.reconnectTimer = null;
    if (disposed) return;
    attempt++;
    if (attempt > maxAttempts || state.currentTab !== 'terminal' || terminalState.term !== term) {
      if (textEl) textEl.textContent = '重连失败，请检查网络或手动重试';
      if (spinner) spinner.style.display = 'none';
      if (retryBtn && state.currentTab === 'terminal' && terminalState.term === term) {
        retryBtn.hidden = false;
      }
      return;
    }

    if (spinner) spinner.style.display = '';
    if (retryBtn) retryBtn.hidden = true;
    if (textEl) textEl.textContent = '正在重连... (' + attempt + '/' + maxAttempts + ')';

    // `open` only means the socket is up, it can still be refused. `ready` means
    // the pane is back, so the retries end and the next drop starts over.
    var ws = connectTerminalWs(paneId, term, nozoom, function () {
      if (disposed || ws._aborted || ws !== activeReconnectWs) return;
      clearTimeout(terminalState.reconnectTimer);
      terminalState.reconnectTimer = null;
      cleanupReconnectListeners();
      if (terminalState._reconnectCleanup === cleanupReconnectListeners) terminalState._reconnectCleanup = null;
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      if (terminalState.pendingWs === ws) terminalState.pendingWs = null;
      activeReconnectWs = null;
      terminalState.ws = ws;
      ws.onclose = onDropped;
    });
    var onDropped = ws.onclose;
    // Registered at once, so a cleanup before `ready` can still close it.
    terminalState.pendingWs = ws;
    activeReconnectWs = ws;

    ws.onclose = function (event) {
      clearTimeout(ws._connectTimer);
      if (terminalState.pendingWs === ws) terminalState.pendingWs = null;
      if (disposed || ws._aborted || ws !== activeReconnectWs) return;
      activeReconnectWs = null;
      // Stop retrying on a clean close — we were detached/taken over, not
      // dropped. Retrying here would re-trigger the ping-pong. (See the main
      // onclose handler for the full rationale.)
      if (ws._ended || (event && (event.code === 1000 || event.code === 1008 || event.code === 1013))) {
        clearTimeout(terminalState.reconnectTimer);
        terminalState.reconnectTimer = null;
        cleanupReconnectListeners();
        if (terminalState._reconnectCleanup === cleanupReconnectListeners) terminalState._reconnectCleanup = null;
        onDropped(event);
        return;
      }
      // Retry with exponential backoff
      if (state.currentTab === 'terminal' && terminalState.term === term) {
        var delay = Math.min(baseDelay * Math.pow(1.5, attempt - 1), 10000);
        terminalState.reconnectTimer = setTimeout(tryReconnect, delay);
      }
    };

    ws.onerror = function () {
      // onclose will fire
    };
  }

  terminalState.reconnectTimer = setTimeout(tryReconnect, baseDelay);
}

function _showTerminalStatus(term, paneId, nozoom, reason, errorMessage) {
  var container = terminalState.termContainer;
  if (!container || terminalState.term !== term) return;
  if (terminalState._reconnectCleanup) {
    terminalState._reconnectCleanup();
    terminalState._reconnectCleanup = null;
  }
  clearTimeout(terminalState.reconnectTimer);
  terminalState.reconnectTimer = null;
  container.querySelectorAll('.terminal-reconnect-overlay,.terminal-status-notice').forEach(function (el) { el.remove(); });
  if (term.options) { term.options.disableStdin = true; term.options.cursorBlink = false; }
  // Release remote mouse tracking so the frozen screen supports local copying.
  term.write('\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?25l');
  var takenOver = reason === 'taken_over' || reason === 'detached';
  var ended = reason === 'session_ended' || reason === 'remote_shell_exit';
  var notice = document.createElement('div');
  notice.className = 'terminal-status-notice' + (takenOver ? ' is-prominent' : '');
  notice.setAttribute('role', takenOver ? 'alert' : 'status');
  var card = document.createElement('div');
  card.className = 'terminal-status-card';
  var iconWrap = document.createElement('div');
  iconWrap.className = 'terminal-status-icon';
  iconWrap.innerHTML = takenOver
    ? '<svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M11 18h2"/></svg>'
    : '<svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg>';
  var main = document.createElement('div');
  main.className = 'terminal-status-main';
  var copy = document.createElement('div');
  copy.className = 'terminal-status-copy';
  var title = document.createElement('strong');
  title.textContent = takenOver ? '会话已被其他端接管' : ended ? '会话已结束' : reason === 'rejected' ? '无法连接此终端' : '终端连接已结束';
  var expandBtn = null;
  function expandNotice(restoreFocus) {
    if (!notice.classList.contains('is-collapsed')) return;
    notice.classList.remove('is-collapsed');
    notice.setAttribute('role', takenOver ? 'alert' : 'status');
    if (expandBtn && expandBtn.parentNode === copy) {
      copy.insertBefore(title, expandBtn);
      expandBtn.remove();
      expandBtn = null;
    }
    if (restoreFocus && button && button.isConnected) button.focus({ preventScroll: true });
  }
  var detail = document.createElement('span');
  detail.textContent = takenOver ? '画面已暂停更新，终端任务继续运行。' : ended ? '已保留最后画面，可查看和复制。' : errorMessage || '画面已暂停更新，可尝试重新连接。';
  copy.append(title, detail); main.appendChild(copy);
  var button = null;
  if (!ended && reason !== 'rejected') {
    var actions = document.createElement('div');
    actions.className = 'terminal-status-actions';
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'terminal-status-primary';
    button.textContent = takenOver ? '重新接管' : '重新连接';
    button.addEventListener('click', function (event) {
      event.stopPropagation();
      if (button.disabled || terminalState.term !== term || !notice.isConnected) return;
      button.disabled = true; button.textContent = '正在连接…';
      var ws = connectTerminalWs(paneId, term, nozoom, function () {
        if (terminalState.pendingWs === ws) terminalState.pendingWs = null;
        terminalState.ws = ws;
        term.focus();
      });
      terminalState.pendingWs = ws;
    });
    actions.appendChild(button);
    main.appendChild(actions);
  }
  card.append(iconWrap, main);
  if (takenOver && button) {
    var minimize = document.createElement('button');
    minimize.type = 'button';
    minimize.className = 'terminal-status-secondary is-minimize';
    minimize.title = '最小化查看最后画面';
    minimize.setAttribute('aria-label', '最小化查看最后画面');
    minimize.innerHTML = '<svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg>';
    minimize.addEventListener('click', function (event) {
      event.stopPropagation();
      if (terminalState.term !== term || !notice.isConnected) return;
      notice.classList.add('is-collapsed');
      notice.setAttribute('role', 'status');
      if (!expandBtn) {
        expandBtn = document.createElement('button');
        expandBtn.type = 'button';
        expandBtn.className = 'terminal-status-expand';
        expandBtn.setAttribute('aria-label', '展开连接状态');
        expandBtn.addEventListener('click', function (ev) {
          ev.stopPropagation();
          expandNotice(true);
        });
        copy.insertBefore(expandBtn, title);
        expandBtn.appendChild(title);
      }
      button.focus({ preventScroll: true });
    });
    card.appendChild(minimize);
  }
  notice.appendChild(card);
  term._statusNotice = notice;
  container.appendChild(notice);
}
