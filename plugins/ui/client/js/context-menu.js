(function (global) {
  'use strict';

  var MENU_ID = 'seam-context-menu';
  var SUBMENU_ID = 'seam-context-submenu';
  var SCRIM_ID = 'seam-context-scrim';
  var BACK_ID = 'context-menu';
  var SUB_BACK_ID = 'context-menu-sub';
  var activeMenu = null;
  var activeSubmenu = null;
  var activeSubTrigger = null;
  var returnFocusEl = null;
  var activeOnClose = null;
  var cleanupListeners = null;
  var activeMobileSheet = false;
  var activeMobileSubmenuOpen = false;
  var suppressGhostClickUntil = 0;
  var scrimIgnoreUntil = 0;
  var cleanupGhostSuppression = null;

  function clearGhostSuppression() {
    suppressGhostClickUntil = 0;
    if (cleanupGhostSuppression) {
      cleanupGhostSuppression();
      cleanupGhostSuppression = null;
    }
  }

  function installGhostTapSuppression(doc) {
    if (!doc) return;
    clearGhostSuppression();
    suppressGhostClickUntil = Date.now() + 800;
    scrimIgnoreUntil = Date.now() + 350;
    var timer = global.setTimeout(clearGhostSuppression, 800);
    var onNewPointerOrTouch = function () {
      scrimIgnoreUntil = 0;
      clearGhostSuppression();
    };
    var onTouchEnd = function (event) {
      if (Date.now() > suppressGhostClickUntil) {
        clearGhostSuppression();
        return;
      }
      if (event && event.cancelable) event.preventDefault();
      if (event) event.stopPropagation();
    };
    var onClick = function (event) {
      var within = Date.now() <= suppressGhostClickUntil;
      clearGhostSuppression();
      if (!within) return;
      if (event && event.cancelable) event.preventDefault();
      if (event) {
        event.stopPropagation();
        if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
      }
    };
    doc.addEventListener('touchend', onTouchEnd, { capture: true, passive: false });
    doc.addEventListener('click', onClick, true);
    doc.addEventListener('touchstart', onNewPointerOrTouch, { capture: true, passive: true });
    doc.addEventListener('pointerdown', onNewPointerOrTouch, { capture: true, passive: true });
    cleanupGhostSuppression = function () {
      global.clearTimeout(timer);
      doc.removeEventListener('touchend', onTouchEnd, { capture: true });
      doc.removeEventListener('click', onClick, true);
      doc.removeEventListener('touchstart', onNewPointerOrTouch, { capture: true });
      doc.removeEventListener('pointerdown', onNewPointerOrTouch, { capture: true });
    };
  }

  function isMobileSheet() {
    if (global.MobileUI && typeof global.MobileUI.isMobile === 'function') {
      return Boolean(global.MobileUI.isMobile());
    }
    return (global.innerWidth || 1280) < 768;
  }

  function ensureScrimElement() {
    var doc = global.document;
    var el = doc.getElementById(SCRIM_ID);
    if (el) return el;
    el = doc.createElement('div');
    el.id = SCRIM_ID;
    el.className = 'seam-ctx-scrim';
    el.hidden = true;
    el.addEventListener('click', function (event) {
      event.stopPropagation();
      if (Date.now() < scrimIgnoreUntil) return;
      close({ restoreFocus: false });
    });
    doc.body.appendChild(el);
    return el;
  }

  function ensureMenuElement(id, baseClass) {
    var doc = global.document;
    var el = doc.getElementById(id || MENU_ID);
    if (el) return el;
    el = doc.createElement('div');
    el.id = id || MENU_ID;
    el.className = baseClass || 'seam-context-menu';
    el.setAttribute('role', 'menu');
    el.hidden = true;
    doc.body.appendChild(el);
    return el;
  }

  function closeSubmenu(options) {
    var doc = global.document;
    var restoreFocus = options && options.restoreFocus === true;
    var trigger = activeSubTrigger;
    var submenu = activeSubmenu || doc.getElementById(SUBMENU_ID);
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      trigger.classList.remove('is-submenu-open');
    }
    if (submenu) {
      submenu.hidden = true;
      submenu.replaceChildren();
    }
    activeSubmenu = null;
    activeSubTrigger = null;
    if (restoreFocus && trigger && trigger.isConnected && typeof trigger.focus === 'function') {
      try { trigger.focus({ preventScroll: true }); } catch (_) {}
    }
  }

  function close(options) {
    var doc = global.document;
    var restoreFocus = !options || options.restoreFocus !== false;
    var fromPopstate = Boolean(options && options.fromPopstate);
    var wasMobileSheet = activeMobileSheet;
    var hadSubmenu = activeMobileSubmenuOpen;
    activeMobileSheet = false;
    activeMobileSubmenuOpen = false;
    closeSubmenu({ restoreFocus: false });
    var scrim = doc.getElementById(SCRIM_ID);
    if (scrim) scrim.hidden = true;
    var menu = activeMenu || doc.getElementById(MENU_ID);
    if (cleanupListeners) {
      cleanupListeners();
      cleanupListeners = null;
    }
    if (menu) {
      menu.hidden = true;
      menu.classList.remove('is-mobile-sheet');
      menu.setAttribute('role', 'menu');
      menu.removeAttribute('aria-modal');
      menu.replaceChildren();
    }
    if (wasMobileSheet && global.AnymuxBackStack) {
      if (hadSubmenu && typeof global.AnymuxBackStack.removeMatching === 'function') {
        global.AnymuxBackStack.removeMatching(function (entry) {
          return entry && (entry.id === SUB_BACK_ID || entry.id === BACK_ID);
        }, { fromPopstate: fromPopstate });
      } else if (typeof global.AnymuxBackStack.remove === 'function') {
        if (hadSubmenu) global.AnymuxBackStack.remove(SUB_BACK_ID, { fromPopstate: fromPopstate });
        global.AnymuxBackStack.remove(BACK_ID, { fromPopstate: fromPopstate });
      }
    }
    var target = returnFocusEl;
    var onClose = activeOnClose;
    activeMenu = null;
    returnFocusEl = null;
    activeOnClose = null;
    if (typeof onClose === 'function') {
      try { onClose(); } catch (_) {}
    }
    if (restoreFocus && target && target.isConnected && typeof target.focus === 'function') {
      try { target.focus({ preventScroll: true }); } catch (_) {}
    }
  }

  function enabledItems(menu) {
    return Array.from(menu.querySelectorAll('[role="menuitem"]:not(:disabled)'));
  }

  function normalizeItems(items) {
    var normalized = [];
    (Array.isArray(items) ? items : []).forEach(function (entry) {
      if (!entry) return;
      if (entry.separator) {
        if (normalized.length > 0 && !normalized[normalized.length - 1].separator) {
          normalized.push({ separator: true });
        }
      } else {
        normalized.push(entry);
      }
    });
    while (normalized.length && normalized[normalized.length - 1].separator) normalized.pop();
    return normalized;
  }

  function positionMenu(menu, opts) {
    var gutter = 8;
    var vw = global.innerWidth || 1280;
    var vh = global.innerHeight || 800;
    menu.style.left = '0px';
    menu.style.top = '0px';
    menu.style.visibility = 'hidden';
    menu.hidden = false;

    var rect = menu.getBoundingClientRect();
    var w = rect.width || 210;
    var h = rect.height || 180;
    var left = Number.isFinite(opts.x) ? opts.x : 16;
    var top = Number.isFinite(opts.y) ? opts.y : 16;

    if (opts.anchor && typeof opts.anchor.getBoundingClientRect === 'function') {
      var anchor = opts.anchor.getBoundingClientRect();
      if (!Number.isFinite(opts.x)) left = anchor.right - w;
      if (!Number.isFinite(opts.y)) {
        top = anchor.bottom + 4;
        if (top + h > vh - gutter) top = anchor.top - h - 4;
      }
    }

    if (left + w > vw - gutter) left = vw - w - gutter;
    if (top + h > vh - gutter) top = vh - h - gutter;
    left = Math.max(gutter, left);
    top = Math.max(gutter, top);
    menu.style.left = Math.round(left) + 'px';
    menu.style.top = Math.round(top) + 'px';
    menu.style.visibility = '';
  }

  function positionSubmenu(submenu, trigger) {
    var gutter = 8;
    var vw = global.innerWidth || 1280;
    var vh = global.innerHeight || 800;
    submenu.style.left = '0px';
    submenu.style.top = '0px';
    submenu.style.visibility = 'hidden';
    submenu.hidden = false;

    var tr = trigger && typeof trigger.getBoundingClientRect === 'function'
      ? trigger.getBoundingClientRect()
      : { left: 16, right: 200, top: 16 };
    var sr = submenu.getBoundingClientRect();
    var w = sr.width || 180;
    var h = sr.height || 160;
    var left = (tr.right || 200) - 2;
    if (left + w > vw - gutter) {
      left = (tr.left || 200) - w + 2;
    }
    var top = (tr.top || 16) - 4;
    if (top + h > vh - gutter) top = vh - h - gutter;
    left = Math.max(gutter, Math.min(left, vw - w - gutter));
    top = Math.max(gutter, top);
    submenu.style.left = Math.round(left) + 'px';
    submenu.style.top = Math.round(top) + 'px';
    submenu.style.visibility = '';
  }

  function populateMenu(menu, normalized, menuOpts) {
    var doc = global.document;
    var isSubmenu = Boolean(menuOpts && menuOpts.isSubmenu);
    var hasCheckColumn = normalized.some(function (entry) {
      return !entry.separator && typeof entry.checked === 'boolean';
    });
    normalized.forEach(function (entry) {
      if (entry.separator) {
        var sep = doc.createElement('div');
        sep.className = 'seam-ctx-sep';
        sep.setAttribute('role', 'separator');
        menu.appendChild(sep);
        return;
      }
      var childItems = !isSubmenu && Array.isArray(entry.children) ? normalizeItems(entry.children) : [];
      var hasSubmenu = childItems.length > 0;
      var hasCheck = typeof entry.checked === 'boolean';
      var btn = doc.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'menuitem');
      if (hasCheck) btn.setAttribute('aria-checked', entry.checked ? 'true' : 'false');
      btn.className = 'seam-ctx-item'
        + (entry.danger ? ' is-danger' : '')
        + (entry.checked === true ? ' is-checked' : '')
        + (hasSubmenu ? ' has-submenu' : '');
      if (entry.id) btn.dataset.ctxAction = entry.id;
      if (entry.disabled) btn.disabled = true;

      if (hasCheckColumn) {
        var checkSpan = doc.createElement('span');
        checkSpan.className = 'seam-ctx-check';
        checkSpan.setAttribute('aria-hidden', 'true');
        if (entry.checked === true) checkSpan.textContent = '✓';
        btn.appendChild(checkSpan);
      }

      if (entry.icon) {
        var iconSpan = doc.createElement('span');
        iconSpan.className = 'seam-ctx-icon';
        iconSpan.setAttribute('aria-hidden', 'true');
        if (entry.icon.indexOf('<') >= 0) iconSpan.innerHTML = entry.icon;
        else iconSpan.textContent = entry.icon;
        btn.appendChild(iconSpan);
      }

      var labelSpan = doc.createElement('span');
      labelSpan.className = 'seam-ctx-label';
      labelSpan.textContent = entry.label || '';
      btn.appendChild(labelSpan);

      if (entry.hint) {
        var hintSpan = doc.createElement('span');
        hintSpan.className = 'seam-ctx-hint';
        hintSpan.textContent = entry.hint;
        btn.appendChild(hintSpan);
      }

      if (hasSubmenu) {
        btn.setAttribute('aria-haspopup', 'menu');
        btn.setAttribute('aria-expanded', 'false');
        var arrow = doc.createElement('span');
        arrow.className = 'seam-ctx-arrow';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.textContent = '▸';
        btn.appendChild(arrow);

        var openSub = function (focusFirst) {
          if (btn.disabled) return null;
          if (activeSubTrigger === btn && activeSubmenu && !activeSubmenu.hidden) {
            if (focusFirst) {
              var firstChild = enabledItems(activeSubmenu)[0];
              if (firstChild) firstChild.focus({ preventScroll: true });
            }
            return activeSubmenu;
          }
          closeSubmenu({ restoreFocus: false });
          var submenu = ensureMenuElement(SUBMENU_ID, 'seam-context-menu seam-ctx-submenu');
          submenu.className = 'seam-context-menu seam-ctx-submenu';
          submenu.setAttribute('aria-label', entry.label || '子菜单');
          submenu.replaceChildren();
          populateMenu(submenu, childItems, { isSubmenu: true });
          activeSubmenu = submenu;
          activeSubTrigger = btn;
          btn.setAttribute('aria-expanded', 'true');
          btn.classList.add('is-submenu-open');
          positionSubmenu(submenu, btn);
          if (focusFirst) {
            var firstItem = enabledItems(submenu)[0];
            if (firstItem) firstItem.focus({ preventScroll: true });
          }
          return submenu;
        };
        btn._openSubmenu = openSub;
        if (menuOpts && menuOpts.mobileSheet && typeof menuOpts.onDrill === 'function') {
          btn.addEventListener('click', function (event) {
            event.stopPropagation();
            if (btn.disabled) return;
            menuOpts.onDrill(entry, childItems);
          });
        } else {
          btn.addEventListener('mouseenter', function () { openSub(false); });
          btn.addEventListener('click', function (event) {
            event.stopPropagation();
            openSub(true);
          });
        }
      } else {
        if (!isSubmenu) {
          btn.addEventListener('mouseenter', function () {
            if (activeSubmenu) closeSubmenu({ restoreFocus: false });
          });
        }
        if (entry.shortcut) {
          var shortcut = doc.createElement('span');
          shortcut.className = 'seam-ctx-shortcut';
          shortcut.textContent = entry.shortcut;
          btn.appendChild(shortcut);
        }
        btn.addEventListener('click', function (event) {
          event.stopPropagation();
          if (btn.disabled) return;
          close({ restoreFocus: false });
          var handler = typeof entry.action === 'function'
            ? entry.action
            : (typeof entry.onSelect === 'function' ? entry.onSelect : null);
          if (handler) {
            Promise.resolve(handler(entry)).catch(function () {});
          }
        });
      }
      menu.appendChild(btn);
    });
  }

  function open(options) {
    var opts = options || {};
    var normalized = normalizeItems(opts.items);
    if (!normalized.length) return null;

    var doc = global.document;
    var prevFocus = opts.returnFocus !== undefined ? opts.returnFocus : doc.activeElement;
    close({ restoreFocus: false });

    var menuLabel = (typeof opts.label === 'string' && opts.label)
      ? opts.label
      : ((typeof opts.title === 'string' && opts.title) ? opts.title : '');
    var mobileSheet = isMobileSheet();
    var menu = ensureMenuElement(MENU_ID, 'seam-context-menu');
    menu.className = 'seam-context-menu' + (mobileSheet ? ' is-mobile-sheet' : '') + (opts.className ? ' ' + opts.className : '');
    menu.setAttribute('aria-label', menuLabel || '上下文菜单');
    menu.replaceChildren();

    if (mobileSheet) {
      menu.setAttribute('role', 'dialog');
      menu.setAttribute('aria-modal', 'true');
      menu.style.left = '';
      menu.style.top = '';
      menu.style.visibility = '';
      var scrim = ensureScrimElement();
      scrim.hidden = false;
      var sheetHead = doc.createElement('div');
      sheetHead.className = 'seam-ctx-sheet-head';
      var sheetBody = doc.createElement('div');
      sheetBody.className = 'seam-ctx-sheet-body';
      menu.append(sheetHead, sheetBody);

      var renderSheetLevel = function (levelItems, title, parentTitle, shouldFocus) {
        sheetHead.replaceChildren();
        if (parentTitle != null) {
          var backBtn = doc.createElement('button');
          backBtn.type = 'button';
          backBtn.className = 'seam-ctx-sheet-back';
          backBtn.textContent = '‹ 返回';
          backBtn.addEventListener('click', function (event) {
            event.stopPropagation();
            if (activeMobileSubmenuOpen) {
              activeMobileSubmenuOpen = false;
              if (global.AnymuxBackStack && typeof global.AnymuxBackStack.remove === 'function') {
                global.AnymuxBackStack.remove(SUB_BACK_ID, { fromPopstate: false });
              }
            }
            renderSheetLevel(normalized, parentTitle, null, true);
          });
          sheetHead.appendChild(backBtn);
        }
        var heading = doc.createElement('strong');
        heading.className = 'seam-ctx-sheet-title';
        heading.textContent = title || '操作';
        var closeBtn = doc.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'seam-ctx-sheet-close';
        closeBtn.textContent = '×';
        closeBtn.setAttribute('aria-label', '关闭菜单');
        closeBtn.addEventListener('click', function (event) {
          event.stopPropagation();
          close({ restoreFocus: false });
        });
        sheetHead.append(heading, closeBtn);

        sheetBody.replaceChildren();
        populateMenu(sheetBody, levelItems, {
          isSubmenu: parentTitle != null,
          mobileSheet: true,
          onDrill: function (entry, childItems) {
            activeMobileSubmenuOpen = true;
            if (global.AnymuxBackStack && typeof global.AnymuxBackStack.push === 'function') {
              global.AnymuxBackStack.push({
                id: SUB_BACK_ID,
                level: 3,
                label: entry.label || '子菜单',
                onBack: function () {
                  activeMobileSubmenuOpen = false;
                  renderSheetLevel(normalized, title, null, true);
                },
              });
            }
            renderSheetLevel(childItems, entry.label, title, true);
          },
        });
        if (shouldFocus) {
          var nextTarget = enabledItems(menu)[0] || menu.querySelector('.seam-ctx-sheet-back, .seam-ctx-sheet-close');
          if (nextTarget) nextTarget.focus({ preventScroll: true });
        }
      };
      renderSheetLevel(normalized, menuLabel || '操作', null, false);
      menu.hidden = false;
      activeMobileSheet = true;
      activeMobileSubmenuOpen = false;
      if (global.AnymuxBackStack && typeof global.AnymuxBackStack.push === 'function') {
        global.AnymuxBackStack.push({
          id: BACK_ID,
          level: 3,
          label: menuLabel || '操作',
          onBack: function (ctx) {
            close({ restoreFocus: false, fromPopstate: Boolean(ctx && ctx.source === 'popstate') });
          },
        });
      }
    } else {
      menu.setAttribute('role', 'menu');
      menu.removeAttribute('aria-modal');
      if (typeof opts.header === 'string' && opts.header) {
        var head = doc.createElement('div');
        head.className = 'seam-ctx-head';
        head.textContent = opts.header;
        menu.appendChild(head);
      }
      populateMenu(menu, normalized, { isSubmenu: false });
      positionMenu(menu, opts);
    }

    activeMenu = menu;
    returnFocusEl = prevFocus;
    activeOnClose = opts.onClose || null;

    var onPointerDown = function (event) {
      if (!menu.contains(event.target) && !(activeSubmenu && activeSubmenu.contains(event.target))) {
        close({ restoreFocus: false });
      }
    };
    var onKeyDown = function (event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close({ restoreFocus: true });
        return;
      }
      var active = doc.activeElement;
      if (event.key === 'Tab') {
        var scope = (activeSubmenu && !activeSubmenu.hidden && activeSubmenu.contains(active)) ? activeSubmenu : menu;
        var focusables = Array.from(scope.querySelectorAll('button:not(:disabled), [tabindex]:not([tabindex="-1"]):not(:disabled)'));
        if (focusables.length) {
          event.preventDefault();
          event.stopPropagation();
          var curIdx = focusables.indexOf(active);
          var nextIdx = curIdx < 0
            ? (event.shiftKey ? focusables.length - 1 : 0)
            : (curIdx + (event.shiftKey ? focusables.length - 1 : 1)) % focusables.length;
          focusables[nextIdx].focus({ preventScroll: true });
        }
        return;
      }
      if (event.key === 'ArrowRight' && menu.contains(active) && typeof active._openSubmenu === 'function') {
        event.preventDefault();
        active._openSubmenu(true);
        return;
      }
      if (event.key === 'ArrowLeft' && activeSubmenu && !activeSubmenu.hidden
        && (activeSubmenu.contains(active) || active === activeSubTrigger)) {
        event.preventDefault();
        closeSubmenu({ restoreFocus: true });
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter'].includes(event.key)) return;
      var targetMenu = (activeSubmenu && !activeSubmenu.hidden && activeSubmenu.contains(active)) ? activeSubmenu : menu;
      var list = enabledItems(targetMenu);
      if (!list.length) return;
      if (event.key === 'Enter') {
        if (targetMenu.contains(active) && !active.disabled) {
          event.preventDefault();
          active.click();
        }
        return;
      }
      event.preventDefault();
      var at = list.indexOf(active);
      var next = 0;
      if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = list.length - 1;
      else if (event.key === 'ArrowDown') next = at < 0 ? 0 : (at + 1) % list.length;
      else next = at < 0 ? list.length - 1 : (at - 1 + list.length) % list.length;
      list[next].focus();
    };
    var onBlur = function () { close({ restoreFocus: false }); };
    var onResize = function () {
      if (activeMobileSheet && isMobileSheet()) return;
      close({ restoreFocus: false });
    };

    doc.addEventListener('pointerdown', onPointerDown, true);
    doc.addEventListener('keydown', onKeyDown, true);
    global.addEventListener('resize', onResize);
    global.addEventListener('blur', onBlur);
    cleanupListeners = function () {
      doc.removeEventListener('pointerdown', onPointerDown, true);
      doc.removeEventListener('keydown', onKeyDown, true);
      global.removeEventListener('resize', onResize);
      global.removeEventListener('blur', onBlur);
    };

    var first = enabledItems(menu)[0] || (mobileSheet ? menu.querySelector('.seam-ctx-sheet-close') : null);
    if (first) first.focus({ preventScroll: true });
    return menu;
  }

  /**
   * Binds 500ms touch long-press on matching descendants of `root`, cancelling on >10px drift.
   */
  function installLongPress(root, selector, handler, delayMs) {
    if (!root || typeof handler !== 'function') return function () {};
    var holdMs = delayMs || 500;
    var timer = null;
    var origin = null;
    var matchEl = null;

    function cancel() {
      if (timer) global.clearTimeout(timer);
      timer = null;
      origin = null;
      matchEl = null;
    }

    function onTouchStart(event) {
      if (!event.touches || event.touches.length !== 1) { cancel(); return; }
      var match = selector ? (event.target.closest && event.target.closest(selector)) : root;
      if (!match || !root.contains(match)) return;
      var touch = event.touches[0];
      origin = { x: touch.clientX, y: touch.clientY };
      matchEl = match;
      cancelTimerOnly();
      timer = global.setTimeout(function () {
        var el = matchEl;
        var pos = origin;
        cancel();
        if (!el || !el.isConnected) return;
        installGhostTapSuppression(global.document);
        handler(el, {
          clientX: pos ? pos.x : 16,
          clientY: pos ? pos.y : 16,
          longPress: true,
        }, event);
      }, holdMs);
    }

    function cancelTimerOnly() {
      if (timer) global.clearTimeout(timer);
      timer = null;
    }

    function onTouchMove(event) {
      if (!origin || !event.touches || event.touches.length !== 1) { cancel(); return; }
      var touch = event.touches[0];
      if (Math.hypot(touch.clientX - origin.x, touch.clientY - origin.y) > 10) cancel();
    }

    root.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    root.addEventListener('touchmove', onTouchMove, { passive: true, capture: true });
    root.addEventListener('touchend', cancel, { passive: true, capture: true });
    root.addEventListener('touchcancel', cancel, { passive: true, capture: true });

    return function () {
      cancel();
      root.removeEventListener('touchstart', onTouchStart, { capture: true });
      root.removeEventListener('touchmove', onTouchMove, { capture: true });
      root.removeEventListener('touchend', cancel, { capture: true });
      root.removeEventListener('touchcancel', cancel, { capture: true });
    };
  }

  global.ContextMenu = {
    open: open,
    close: close,
    isOpen: function () { return Boolean(activeMenu && !activeMenu.hidden); },
    installLongPress: installLongPress,
  };
})(typeof window !== 'undefined' ? window : globalThis);
