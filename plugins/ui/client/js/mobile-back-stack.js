(function (global) {
  'use strict';

  var SUPPRESS_TIMEOUT_MS = 500;
  var _stack = [];
  var _seq = 0;
  var _suppressPopCount = 0;
  var _suppressTimer = null;
  var _pendingRecycle = 0;
  var _recycleTimer = null;
  var _recycleFromHref = '';
  var _suspendRecycleDepth = 0;
  var _pendingDrain = null;
  var _drainSeq = 0;
  var _enabledOverride = null;

  function isEnabled() {
    if (_enabledOverride !== null) return _enabledOverride;
    return Boolean(global.MobileUI && typeof global.MobileUI.isMobile === 'function' && global.MobileUI.isMobile());
  }

  function isAndroidBridge() {
    return Boolean(global.__anymuxAndroidBackBridge);
  }

  function currentHref() {
    try {
      return global.location ? String(global.location.href || '') : '';
    } catch (_err) {
      return '';
    }
  }

  function clearSuppressTimer() {
    if (_suppressTimer !== null) {
      clearTimeout(_suppressTimer);
      _suppressTimer = null;
    }
  }

  function clearRecycleTimer() {
    if (_recycleTimer !== null) {
      clearTimeout(_recycleTimer);
      _recycleTimer = null;
    }
  }

  function clearDrain() {
    if (!_pendingDrain) return;
    _pendingDrain.canceled = true;
    if (_pendingDrain.timer !== null) {
      clearTimeout(_pendingDrain.timer);
      _pendingDrain.timer = null;
    }
    _pendingDrain = null;
  }

  function cancelPendingRecycle() {
    clearRecycleTimer();
    _pendingRecycle = 0;
    _recycleFromHref = '';
  }

  function drainBeforeNavigation(fn) {
    if (typeof fn !== 'function') return;
    if (_pendingDrain && !_pendingDrain.finished) {
      _pendingDrain.callbacks.push(fn);
      return;
    }
    if (_recycleFromHref && currentHref() !== _recycleFromHref) {
      cancelPendingRecycle();
    }
    if (_pendingRecycle <= 1 || isAndroidBridge() || !global.history || typeof global.history.go !== 'function') {
      fn();
      return;
    }
    var count = _pendingRecycle;
    clearRecycleTimer();
    _pendingRecycle = 0;
    _recycleFromHref = '';
    var priorSuppress = _suppressPopCount;
    var drain = {
      token: ++_drainSeq,
      callbacks: [fn],
      remainingPops: priorSuppress + 1,
      timer: null,
      finished: false,
      canceled: false,
      finish: null,
    };
    function finish(fromTimeout) {
      if (drain.finished || drain.canceled) return;
      drain.finished = true;
      if (_pendingDrain === drain) {
        _pendingDrain = null;
      }
      if (drain.timer !== null) {
        clearTimeout(drain.timer);
        drain.timer = null;
      }
      if (fromTimeout) {
        decrementSuppress(1);
      }
      var cbs = drain.callbacks.slice();
      drain.callbacks.length = 0;
      for (var i = 0; i < cbs.length; i++) {
        cbs[i]();
      }
    }
    drain.finish = finish;
    bumpSuppress(1);
    _pendingDrain = drain;
    try {
      global.history.go(-count);
      if (!drain.finished && !drain.canceled && _pendingDrain === drain) {
        drain.timer = setTimeout(function () {
          if (_pendingDrain !== drain) return;
          finish(true);
        }, SUPPRESS_TIMEOUT_MS);
      }
    } catch (_err) {
      decrementSuppress(1);
      finish(false);
    }
  }

  function consumeOnePendingRecycle() {
    if (_pendingRecycle <= 0) return false;
    _pendingRecycle -= 1;
    if (_pendingRecycle === 0) {
      cancelPendingRecycle();
    } else if (_suspendRecycleDepth === 0 && _recycleTimer === null) {
      _recycleTimer = setTimeout(flushPendingRecycle, 0);
    }
    return true;
  }

  function bumpSuppress(count) {
    if (count <= 0) return;
    _suppressPopCount += count;
    clearSuppressTimer();
    _suppressTimer = setTimeout(function () {
      _suppressPopCount = 0;
      _suppressTimer = null;
    }, SUPPRESS_TIMEOUT_MS);
  }

  function decrementSuppress(count) {
    _suppressPopCount = Math.max(0, _suppressPopCount - count);
    if (_suppressPopCount === 0) {
      clearSuppressTimer();
    }
  }

  function snapshotEntry(entry) {
    return {
      id: entry.id,
      level: entry.level,
      label: entry.label,
      hasSentinel: entry.hasSentinel,
    };
  }

  function invokeOnBack(entry, source) {
    if (typeof entry.onBack !== 'function') return;
    try {
      entry.onBack({ source: source, id: entry.id });
    } catch (_err) {}
  }

  function recycleSentinel(count) {
    if (count <= 0 || isAndroidBridge() || !global.history) return;
    if (count === 1 && typeof global.history.back === 'function') {
      bumpSuppress(1);
      try {
        global.history.back();
      } catch (_err) {
        decrementSuppress(1);
      }
      return;
    }
    if (typeof global.history.go === 'function') {
      bumpSuppress(1);
      try {
        global.history.go(-count);
      } catch (_err) {
        decrementSuppress(1);
      }
    }
  }

  function flushPendingRecycle() {
    _recycleTimer = null;
    if (_pendingRecycle <= 0 || _suspendRecycleDepth > 0) return;
    if (_recycleFromHref && currentHref() !== _recycleFromHref) {
      cancelPendingRecycle();
      return;
    }
    var count = _pendingRecycle;
    cancelPendingRecycle();
    recycleSentinel(count);
  }

  function scheduleRecycle(count) {
    if (count <= 0 || isAndroidBridge() || !global.history) return;
    if (_pendingRecycle === 0) {
      _recycleFromHref = currentHref();
    }
    _pendingRecycle += count;
    if (_suspendRecycleDepth === 0 && _recycleTimer === null) {
      _recycleTimer = setTimeout(flushPendingRecycle, 0);
    }
  }

  function consumePendingSentinel() {
    return consumeOnePendingRecycle();
  }

  function suspendRecycle() {
    _suspendRecycleDepth += 1;
    clearRecycleTimer();
  }

  function resumeRecycle() {
    _suspendRecycleDepth = Math.max(0, _suspendRecycleDepth - 1);
    if (_suspendRecycleDepth > 0 || _pendingRecycle <= 0) return;
    if (_recycleFromHref && currentHref() !== _recycleFromHref) {
      cancelPendingRecycle();
      return;
    }
    if (_recycleTimer === null) {
      _recycleTimer = setTimeout(flushPendingRecycle, 0);
    }
  }

  function push(opts) {
    if (!isEnabled() || !opts || typeof opts.id !== 'string' || !opts.id) {
      return false;
    }
    var id = opts.id;
    var level = typeof opts.level === 'number' ? opts.level : 2;
    var label = typeof opts.label === 'string' ? opts.label : '';
    var onBack = typeof opts.onBack === 'function'
      ? opts.onBack
      : (typeof opts.close === 'function' ? opts.close : null);

    for (var i = 0; i < _stack.length; i++) {
      if (_stack[i].id === id) {
        var existing = _stack.splice(i, 1)[0];
        existing.level = level;
        existing.label = label;
        existing.onBack = onBack;
        _stack.push(existing);
        return true;
      }
    }

    var entry = {
      id: id,
      level: level,
      label: label,
      onBack: onBack,
      hasSentinel: false,
      seq: ++_seq,
    };

    if (!isAndroidBridge() && global.history) {
      if (_pendingRecycle > 0 && typeof global.history.replaceState === 'function') {
        // Reuse one pending sentinel slot instead of firing async history.back()
        // followed by pushState, which would race and pop the new overlay.
        consumeOnePendingRecycle();
        try {
          global.history.replaceState({ __anymuxBack: id, __anymuxSeq: entry.seq }, '');
          entry.hasSentinel = true;
        } catch (_err) {
          entry.hasSentinel = false;
        }
      } else if (typeof global.history.pushState === 'function') {
        try {
          global.history.pushState({ __anymuxBack: id, __anymuxSeq: entry.seq }, '');
          entry.hasSentinel = true;
        } catch (_err) {
          entry.hasSentinel = false;
        }
      }
    }

    _stack.push(entry);
    return true;
  }

  function remove(id, opts) {
    if (typeof id !== 'string' || !id) {
      return false;
    }
    var idx = -1;
    for (var i = _stack.length - 1; i >= 0; i--) {
      if (_stack[i].id === id) {
        idx = i;
        break;
      }
    }
    if (idx === -1) return false;

    var options = opts || {};
    var fromPopstate = Boolean(options.fromPopstate);
    var syncHistory = options.syncHistory !== false;
    var entry = _stack.splice(idx, 1)[0];

    if (!fromPopstate && syncHistory && entry.hasSentinel) {
      scheduleRecycle(1);
    }
    return true;
  }

  function removeMatching(predicate, opts) {
    if (typeof predicate !== 'function') {
      return 0;
    }
    var options = opts || {};
    var fromPopstate = Boolean(options.fromPopstate);
    var syncHistory = options.syncHistory !== false;
    var kept = [];
    var removedCount = 0;
    var sentinelCount = 0;

    for (var i = 0; i < _stack.length; i++) {
      var entry = _stack[i];
      var matched = false;
      try {
        matched = Boolean(predicate(snapshotEntry(entry)));
      } catch (_err) {
        matched = false;
      }
      if (matched) {
        removedCount += 1;
        if (entry.hasSentinel) sentinelCount += 1;
      } else {
        kept.push(entry);
      }
    }

    if (removedCount === 0) return 0;
    _stack = kept;

    if (!fromPopstate && syncHistory && sentinelCount > 0) {
      scheduleRecycle(sentinelCount);
    }

    return removedCount;
  }

  function handleBack(opts) {
    if (!isEnabled() || _stack.length === 0) {
      return false;
    }
    var options = opts || {};
    var syncHistory = options.syncHistory !== false;
    var entry = _stack.pop();
    if (syncHistory && entry.hasSentinel) {
      scheduleRecycle(1);
    }
    invokeOnBack(entry, 'back');
    return true;
  }

  function onHashChange() {
    if (_pendingRecycle > 0) {
      cancelPendingRecycle();
    }
  }

  function onPopstate(event) {
    if (_suppressPopCount > 0) {
      decrementSuppress(1);
      if (_pendingDrain && !_pendingDrain.finished && !_pendingDrain.canceled) {
        _pendingDrain.remainingPops -= 1;
        if (_pendingDrain.remainingPops <= 0) {
          _pendingDrain.finish(false);
        }
      }
      return;
    }
    if (_stack.length === 0) return;

    var top = _stack[_stack.length - 1];
    if (!top.hasSentinel) return;

    var state = event && event.state;
    if (state && state.__anymuxBack === top.id && state.__anymuxSeq === top.seq) {
      return;
    }

    _stack.pop();
    invokeOnBack(top, 'popstate');
  }

  if (typeof global.addEventListener === 'function') {
    global.addEventListener('popstate', onPopstate);
    global.addEventListener('hashchange', onHashChange);
  }

  var AnymuxBackStack = {
    push: push,
    remove: remove,
    removeMatching: removeMatching,
    handleBack: handleBack,
    consumePendingSentinel: consumePendingSentinel,
    drainBeforeNavigation: drainBeforeNavigation,
    suspendRecycle: suspendRecycle,
    resumeRecycle: resumeRecycle,
    depth: function () {
      return _stack.length;
    },
    top: function () {
      if (_stack.length === 0) return null;
      return snapshotEntry(_stack[_stack.length - 1]);
    },
    has: function (id) {
      if (typeof id !== 'string' || !id) return false;
      for (var i = 0; i < _stack.length; i++) {
        if (_stack[i].id === id) return true;
      }
      return false;
    },
    list: function () {
      return _stack.map(snapshotEntry);
    },
    reset: function () {
      _stack = [];
      _suppressPopCount = 0;
      clearSuppressTimer();
      clearDrain();
      cancelPendingRecycle();
      _suspendRecycleDepth = 0;
    },
    _setEnabledForTest: function (value) {
      _enabledOverride = (value === null || value === undefined) ? null : Boolean(value);
    },
  };

  var _overlays = [];

  function findOverlayIndex(id) {
    for (var i = 0; i < _overlays.length; i++) {
      if (_overlays[i].id === id) return i;
    }
    return -1;
  }

  function closeLevel(level, opts) {
    var targetLevel = typeof level === 'number' ? level : 2;
    var options = opts || {};
    var exceptId = typeof options.exceptId === 'string' ? options.exceptId : null;
    var reason = typeof options.reason === 'string' ? options.reason : 'close-level';
    var snapshot = _overlays.slice();
    var closed = [];

    for (var i = 0; i < snapshot.length; i++) {
      var item = snapshot[i];
      if (item.level !== targetLevel || item.id === exceptId) continue;
      var open = false;
      try {
        open = Boolean(item.isOpen());
      } catch (_err) {
        open = false;
      }
      if (!open) continue;
      closed.push(item.id);
      try {
        item.close({ reason: reason, replacedBy: exceptId });
      } catch (_err) {}
    }

    return closed;
  }

  var AnymuxMobileOverlay = {
    register: function (id, opts) {
      if (typeof id !== 'string' || !id) return false;
      var options = opts || {};
      var record = {
        id: id,
        level: typeof options.level === 'number' ? options.level : 2,
        isOpen: typeof options.isOpen === 'function' ? options.isOpen : function () { return false; },
        close: typeof options.close === 'function' ? options.close : function () {},
      };
      var idx = findOverlayIndex(id);
      if (idx !== -1) {
        _overlays[idx] = record;
      } else {
        _overlays.push(record);
      }
      return true;
    },
    unregister: function (id) {
      var idx = findOverlayIndex(id);
      if (idx === -1) return false;
      _overlays.splice(idx, 1);
      return true;
    },
    willOpen: function (id, opts) {
      var options = opts || {};
      var level = typeof options.level === 'number' ? options.level : null;
      if (level === null) {
        var idx = findOverlayIndex(id);
        level = idx !== -1 ? _overlays[idx].level : 2;
      }
      return closeLevel(level, { exceptId: id, reason: 'replaced' });
    },
    closeLevel: closeLevel,
    list: function () {
      return _overlays.map(function (item) {
        return { id: item.id, level: item.level };
      });
    },
    reset: function () {
      _overlays = [];
    },
  };

  global.AnymuxBackStack = AnymuxBackStack;
  global.AnymuxMobileOverlay = AnymuxMobileOverlay;
})(typeof window !== 'undefined' ? window : globalThis);
