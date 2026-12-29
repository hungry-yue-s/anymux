(function (global) {
  var landscape = global.matchMedia && global.matchMedia('(pointer: coarse) and (max-height: 560px) and (max-width: 1023px)');
  var viewportWidth = global.innerWidth;
  var expandedHeight = global.innerHeight;
  var lastMobile = null;
  var lastKeyboardOpen = null;
  var lastViewportHeight = null;
  var syncRaf = 0;

  function schedulePostResizeSync() {
    if (syncRaf || typeof global.requestAnimationFrame !== 'function') return;
    syncRaf = global.requestAnimationFrame(function () {
      syncRaf = 0;
      if (!global.document || !global.document.documentElement) return;
      MobileUI.syncViewport();
    });
  }

  var MobileUI = {
    isMobile: function () { return global.innerWidth < 768 || !!(landscape && landscape.matches); },
    prepareTerminalFocus: function (term, opts) {
      var doc = global.document;
      var root = doc && doc.documentElement;
      var blurIfStale = !opts || opts.blurIfStale !== false;
      var ta = term && term.textarea ? term.textarea : term;
      if (ta && ta.nodeType === 1) {
        if (blurIfStale && doc.activeElement === ta && !(root && root.classList && root.classList.contains('mobile-keyboard-open'))) {
          try { ta.blur(); } catch (_e) { /* ignore */ }
        }
        if (typeof ta.removeAttribute === 'function') {
          ta.removeAttribute('inputmode');
        }
      }
      if (term && term._imeController && typeof term._imeController.restoreDraftBeforeFocus === 'function') {
        term._imeController.restoreDraftBeforeFocus();
      }
    },
    syncViewport: function () {
      var viewport = global.visualViewport;
      var root = global.document.documentElement;
      var mobile = MobileUI.isMobile();
      var prevMobile = root.classList.contains('mobile-layout');
      if (prevMobile !== mobile) {
        global.document.querySelectorAll('.mobile-server-operations').forEach(function (operations) { operations.open = !mobile; });
      }
      var focused = global.document.activeElement;
      var editing = !!(focused && focused.matches('input,textarea,[contenteditable="true"]'));
      var viewportHeight = (viewport && typeof viewport.height === 'number') ? viewport.height : global.innerHeight;
      var viewportTop = (viewport && typeof viewport.offsetTop === 'number') ? viewport.offsetTop : 0;
      // Some keyboards resize both viewports, leaving innerHeight === viewport.height.
      // A width change starts a fresh baseline so rotation does not look like an IME.
      var widthChanged = viewportWidth !== global.innerWidth;
      if (widthChanged) {
        viewportWidth = global.innerWidth;
        expandedHeight = Math.max(global.innerHeight, viewportHeight);
      }
      var notPinchZoomed = !viewport || (viewport.scale ?? 1) === 1;
      if (!editing && notPinchZoomed) {
        // Recalibrate baseline when idle so opening or rotating with IME open cannot leave it stuck low.
        expandedHeight = Math.max(global.innerHeight, viewportHeight);
      } else if (notPinchZoomed) {
        expandedHeight = Math.max(expandedHeight, global.innerHeight, viewportHeight);
      }
      var wasKeyboardOpen = root.classList.contains('mobile-keyboard-open');
      var keyboardOpen = !!(mobile && viewport && notPinchZoomed && editing && expandedHeight - viewportHeight > 120);
      root.classList.toggle('mobile-layout', mobile);
      root.classList.toggle('mobile-keyboard-open', keyboardOpen);
      if (wasKeyboardOpen && !keyboardOpen && notPinchZoomed && focused && focused.matches && focused.matches('.xterm-helper-textarea')) {
        focused.setAttribute('inputmode', 'none');
        focused.blur();
      }
      root.style.setProperty('--mobile-viewport-height', viewportHeight + 'px');
      root.style.setProperty('--mobile-viewport-top', viewportTop + 'px');
      if (mobile !== lastMobile || keyboardOpen !== lastKeyboardOpen || viewportHeight !== lastViewportHeight) {
        lastMobile = mobile;
        lastKeyboardOpen = keyboardOpen;
        lastViewportHeight = viewportHeight;
        if (typeof global.dispatchEvent === 'function' && typeof global.CustomEvent === 'function') {
          global.dispatchEvent(new global.CustomEvent('anymux:mobile-viewport-changed', {
            detail: {
              mobile: mobile,
              keyboardOpen: keyboardOpen,
              viewportHeight: viewportHeight,
              viewportTop: viewportTop,
              expandedHeight: expandedHeight,
            },
          }));
        }
      }
      if (prevMobile !== mobile || widthChanged) {
        schedulePostResizeSync();
      }
    },
  };
  global.MobileUI = MobileUI;
  global.addEventListener('resize', MobileUI.syncViewport);
  global.addEventListener('orientationchange', MobileUI.syncViewport);
  if (landscape && typeof landscape.addEventListener === 'function') {
    landscape.addEventListener('change', MobileUI.syncViewport);
  }
  global.document.addEventListener('focusin', MobileUI.syncViewport);
  global.document.addEventListener('focusout', function () { global.requestAnimationFrame(MobileUI.syncViewport); });
  if (global.visualViewport) {
    global.visualViewport.addEventListener('resize', MobileUI.syncViewport);
    global.visualViewport.addEventListener('scroll', MobileUI.syncViewport);
  }
  MobileUI.syncViewport();
})(window);
