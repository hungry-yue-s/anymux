/* Scene-aware terminal tool drawer. Depends on FabScene and FabHeat. */
(function (global) {
  'use strict';

  var DOUBLE_TAP_MS = 350;
  var SMART_STEP_MS = 120;
  var FLICK_THRESHOLD_PX = 18;
  var SCROLL_CANCEL_PX = 10;
  var LONG_PRESS_CANCEL_PX = 8;
  var REPEAT_DELAY_MS = 300;
  var REPEAT_INTERVAL_MS = 70;
  var LONG_PRESS_MS = 600;

  var DRAWER_ICON_FALLBACKS = {
    upload: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/></svg>',
    keyboard: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M10 13h.01M14 13h.01M18 13h.01M8 16h8"/></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    'chevron-down': '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>',
    edit: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    pin: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
    'corner-down-left': '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/></svg>',
    'arrow-up-right': '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10v10"/><path d="M7 17 17 7"/></svg>',
  };

  function drawerIcon(name, size) {
    if (global.AnymuxIcons && typeof global.AnymuxIcons.svg === 'function'
      && (!global.AnymuxIcons.has || global.AnymuxIcons.has(name))) {
      return global.AnymuxIcons.svg(name, { size: size || 18 });
    }
    return DRAWER_ICON_FALLBACKS[name] || '';
  }

  function escapeSceneGlyph(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function renderSceneIconHtml(scene, opts) {
    if (global.FabScene && typeof global.FabScene.renderIconHtml === 'function') {
      return global.FabScene.renderIconHtml(scene, opts);
    }
    var glyph = scene && typeof scene === 'object' ? scene.icon : '';
    return glyph ? '<span class="agent-app-icon is-scene-glyph" aria-hidden="true">' + escapeSceneGlyph(glyph) + '</span>' : '';
  }

  /**
   * Minimal virtual-DOM helper: creates a DOM element with attrs and children.
   * Supports: class, style (object), onXxx (event listeners), html (innerHTML),
   * and any other attribute via setAttribute.
   */
  function h(tag, attrs, children) {
    var el = document.createElement(tag);
    attrs = attrs || {};
    if (tag === 'button' && !attrs.type) el.type = 'button';
    children = children || [];
    var keys = Object.keys(attrs);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var v = attrs[k];
      if (k === 'class') {
        el.className = v;
      } else if (k.length > 2 && k.slice(0, 2) === 'on' && typeof v === 'function') {
        el.addEventListener(k.slice(2), v);
      } else if (k === 'html') {
        el.innerHTML = v;
      } else if (k === 'style' && typeof v === 'object') {
        var styleKeys = Object.keys(v);
        for (var j = 0; j < styleKeys.length; j++) {
          el.style[styleKeys[j]] = v[styleKeys[j]];
        }
      } else if (v != null) {
        el.setAttribute(k, v);
      }
    }
    for (var ci = 0; ci < children.length; ci++) {
      var c = children[ci];
      if (c == null) continue;
      el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return el;
  }

  function normalizeStickyState(raw) {
    if (!raw || typeof raw !== 'object') return { ctrl: 'off', alt: 'off', shift: 'off' };
    var src = raw.modes && typeof raw.modes === 'object' ? raw.modes : raw;
    function norm(v) {
      if (v === 'locked' || v === 'once' || v === 'off') return v;
      return v ? 'once' : 'off';
    }
    return {
      ctrl: norm(src.ctrl),
      alt: norm(src.alt),
      shift: norm(src.shift),
    };
  }

  /**
   * mount(container, options) — renders the drawer into `container`.
   *
   * options:
   *   sendKey(str)             — called when a key sequence is emitted
   *   onUpload()               — optional upload trigger
   *   onKeyboard()             — called when the keyboard icon button is tapped
   *   onClose()                — called when the x button or backdrop is tapped
   *   paneKey                  — active pane identifier for session-scoped pinning
   *   getPaneModes()           — optional getter returning { applicationCursorKeysMode, kittyKeyboardFlags, modifyOtherKeys }
   *   getStickyModifiers()     — optional getter returning { ctrl, alt, shift } or { modes }
   *   onToggleModifier(name, mode) — optional handler when a modifier in .fab-mod-rail is tapped
   *   onScenePinned(paneKey, sceneId|null) — optional callback when pane pin toggles
   */
  function mount(container, options) {
    options = options || {};

    seedBuiltinFallbackHeat();

    var hasModControls = Boolean(
      typeof options.onToggleModifier === 'function' ||
      typeof options.getStickyModifiers === 'function'
    );

    var state = {
      currentScene: 'terminal',
      currentTab: 0,
      scenes: global.FabScene ? global.FabScene.loadScenes() : [],
      sendKey: options.sendKey || options.send || function () {},
      overrideMenuOpen: false,
      editMode: false,
      paneKey: options.paneKey || null,
      activeAgentKind: options.agentKind ? String(options.agentKind).trim().toLowerCase() : null,
      manualPin: false,
      hasSyncedModifiers: hasModControls,
      stickyModifiers: typeof options.getStickyModifiers === 'function'
        ? normalizeStickyState(options.getStickyModifiers())
        : { ctrl: 'off', alt: 'off', shift: 'off' },
      smartKeys: null,
      onSendSmartKey: null,
    };

    if (state.paneKey && global.FabScene && typeof global.FabScene.getPinnedScene === 'function') {
      var initialPinned = global.FabScene.getPinnedScene(state.paneKey);
      if (initialPinned && state.scenes.some(function (s) { return s.id === initialPinned; })) {
        state.currentScene = initialPinned;
      }
    }

    var destroyed = false;
    var repeatCleanups = [];
    var pendingTimers = new Set();
    var formOverlays = [];
    var lastModTap = { ctrl: 0, alt: 0, shift: 0 };

    function scheduleTimer(fn, delayMs) {
      var id = setTimeout(function () {
        pendingTimers.delete(id);
        if (!destroyed) fn();
      }, delayMs);
      pendingTimers.add(id);
      return id;
    }

    function stopRepeats() {
      repeatCleanups.forEach(function (stop) { stop(); });
      repeatCleanups = [];
    }

    /* ── DOM skeleton ─────────────────────────────────────────────── */
    var drawerEl = h('div', { class: 'fab-drawer', role: 'region', 'aria-label': '终端工具台' });
    var grabberEl = h('div', { class: 'fab-drawer-grabber', 'aria-hidden': 'true' });
    var headerEl = h('div', { class: 'fab-drawer-header' });
    var overrideEl = h('div', { class: 'fab-override-menu' });
    var tabbarEl = h('div', { class: 'fab-drawer-tabbar', role: 'group', 'aria-label': '快捷操作分类' });
    var modRailEl = h('div', { class: 'fab-mod-rail', hidden: 'hidden' });
    var bodyEl = h('div', { class: 'fab-drawer-body' });
    var flickPreviewEl = h('div', { class: 'fab-flick-preview', 'aria-hidden': 'true', hidden: 'hidden' });

    drawerEl.appendChild(grabberEl);
    drawerEl.appendChild(overrideEl);
    drawerEl.appendChild(headerEl);
    drawerEl.appendChild(tabbarEl);
    drawerEl.appendChild(modRailEl);
    drawerEl.appendChild(bodyEl);
    drawerEl.appendChild(flickPreviewEl);
    container.appendChild(drawerEl);

    /* ── Helpers ──────────────────────────────────────────────────── */

    function getScene() {
      var scenes = state.scenes;
      for (var i = 0; i < scenes.length; i++) {
        if (scenes[i].id === state.currentScene) return scenes[i];
      }
      return scenes[0] || null;
    }

    function isScenePinned() {
      if (state.paneKey && global.FabScene && typeof global.FabScene.getPinnedScene === 'function') {
        return Boolean(global.FabScene.getPinnedScene(state.paneKey));
      }
      return Boolean(state.manualPin);
    }

    function getEffectivePinnedSceneId() {
      if (state.paneKey && global.FabScene && typeof global.FabScene.getPinnedScene === 'function') {
        return global.FabScene.getPinnedScene(state.paneKey);
      }
      return state.manualPin ? state.currentScene : null;
    }

    function encodeSequence(seq, modeAware) {
      if (!modeAware || typeof seq !== 'string') return seq;
      var modes = typeof options.getPaneModes === 'function' ? (options.getPaneModes() || {}) : {};
      var kitty = Number(modes.kittyKeyboardFlags || 0);
      var mok = Number(modes.modifyOtherKeys || 0);
      if (seq === '\x1b[13;2u') {
        if (kitty > 0) return '\x1b[13;2u';
        return mok > 0 ? '\x1b[27;2;13~' : '\x1b\r';
      }
      if (seq === '\x1b[13;3u') {
        if (kitty > 0) return '\x1b[13;3u';
        return mok > 0 ? '\x1b[27;3;13~' : '\x1b\r';
      }
      if (seq === '\x1b[13;5u') {
        if (kitty > 0) return '\x1b[13;5u';
        return mok > 0 ? '\x1b[27;5;13~' : '\r';
      }
      if (modes.applicationCursorKeysMode === true && kitty === 0) {
        var match = /^\x1b\[([ABCDHF])$/.exec(seq);
        if (match) return '\x1bO' + match[1];
      }
      return seq;
    }

    function dispatchWrites(writes, modeAware) {
      if (!Array.isArray(writes) || !writes.length) return;
      state.sendKey(encodeSequence(writes[0], modeAware));
      for (var i = 1; i < writes.length; i++) {
        (function (seq, delay) {
          scheduleTimer(function () {
            state.sendKey(encodeSequence(seq, modeAware));
          }, delay);
        })(writes[i], i * SMART_STEP_MS);
      }
    }

    function dispatchKeyDef(def) {
      if (!def) return;
      if (Array.isArray(def.writes) && def.writes.length) {
        dispatchWrites(def.writes, def.modeAware);
      } else if (def.send != null) {
        state.sendKey(encodeSequence(def.send, def.modeAware));
      } else {
        return;
      }
      if (navigator.vibrate) {
        try { navigator.vibrate(10); } catch (_e) {}
      }
    }

    function showFlickPreview(btn, text) {
      if (!flickPreviewEl || !text) return;
      flickPreviewEl.textContent = text;
      flickPreviewEl.removeAttribute('hidden');
      flickPreviewEl.classList.add('show');
      try {
        var btnRect = btn.getBoundingClientRect();
        var drawerRect = drawerEl.getBoundingClientRect();
        if (drawerRect.width > 0 && btnRect.width > 0) {
          var left = Math.max(36, Math.min(drawerRect.width - 36, btnRect.left - drawerRect.left + btnRect.width / 2));
          var top = Math.max(30, btnRect.top - drawerRect.top - 8);
          flickPreviewEl.style.left = left + 'px';
          flickPreviewEl.style.top = top + 'px';
        } else {
          flickPreviewEl.style.left = '50%';
          flickPreviewEl.style.top = '48px';
        }
      } catch (_e) {
        flickPreviewEl.style.left = '50%';
        flickPreviewEl.style.top = '48px';
      }
    }

    function hideFlickPreview() {
      if (!flickPreviewEl) return;
      flickPreviewEl.classList.remove('show');
      flickPreviewEl.setAttribute('hidden', 'hidden');
    }

    /* ── Scene badge & header ─────────────────────────────────────── */

    function renderBadge() {
      var s = getScene();
      if (!s) return h('span');
      var pinned = isScenePinned();
      var children = [];
      var iconHtml = renderSceneIconHtml(s, { agentKind: state.activeAgentKind, uid: 'fab-badge-' + s.id });
      if (iconHtml) {
        children.push(h('span', { class: 'scene-icon', 'aria-hidden': 'true', html: iconHtml }));
      }
      children.push(h('span', { class: 'scene-name' }, [s.name]));
      if (pinned) {
        children.push(h('span', {
          class: 'scene-pin-icon',
          title: '已固定到当前窗格',
          'aria-hidden': 'true',
          html: drawerIcon('pin', 14),
        }));
      }
      children.push(h('span', {
        class: 'scene-chevron',
        'aria-hidden': 'true',
        html: drawerIcon('chevron-down', 14),
      }));
      return h('button', {
        class: 'scene-inline' + (pinned ? ' is-pinned' : ''),
        'aria-label': '切换工具场景，当前' + s.name + (pinned ? '（已固定）' : '（自动）'),
        'aria-expanded': state.overrideMenuOpen ? 'true' : 'false',
        onclick: function () {
          state.overrideMenuOpen = !state.overrideMenuOpen;
          renderOverride();
        },
      }, children);
    }

    function renderTabbar() {
      tabbarEl.innerHTML = '';
      headerEl.innerHTML = '';
      drawerEl.classList.toggle('is-edit-mode', state.editMode);

      headerEl.appendChild(h('div', { class: 'fab-drawer-heading' }, [renderBadge()]));

      // Show concise Done action in header only while Edit Mode is active; entry lives inside scene menu.
      if (state.editMode) {
        headerEl.appendChild(h('button', {
          class: 'fab-drawer-done-btn',
          title: '完成编辑',
          'aria-label': '完成编辑',
          onclick: function () {
            state.editMode = false;
            state.overrideMenuOpen = false;
            rerender();
          },
        }, ['完成']));
      }

      if (typeof options.onUpload === 'function') {
        headerEl.appendChild(h('button', {
          class: 'fab-drawer-upload-btn',
          title: '上传文件或图片',
          'aria-label': '上传文件或图片',
          html: drawerIcon('upload', 18),
          onclick: function () {
            options.onUpload();
          },
        }));
      }

      headerEl.appendChild(h('button', {
        class: 'fab-drawer-kbd-btn',
        'aria-label': '切换到键盘输入',
        html: drawerIcon('keyboard', 18),
        onclick: function () {
          if (options.onKeyboard) options.onKeyboard();
        },
      }));

      headerEl.appendChild(h('button', {
        class: 'fab-drawer-close',
        'aria-label': '收起终端工具',
        html: drawerIcon('x', 18),
        onclick: function () {
          if (options.onClose) options.onClose();
        },
      }));

      var s = getScene();
      if (s && s.tabs) {
        s.tabs.forEach(function (t, i) {
          var btn = h('button', {
            class: i === state.currentTab ? 'fab-drawer-tab active' : 'fab-drawer-tab',
            'aria-pressed': i === state.currentTab ? 'true' : 'false',
            onclick: function () {
              var restoreFocus = document.activeElement === btn;
              state.currentTab = i;
              renderBody();
              renderTabbar();
              if (restoreFocus && tabbarEl.children[i]) tabbarEl.children[i].focus({ preventScroll: true });
            },
          }, [t.name]);
          tabbarEl.appendChild(btn);
        });
      }
    }

    /* ── Synced Modifier & Smart Sub-rail ─────────────────────────── */

    function handleModifierTap(modName) {
      var prev = state.stickyModifiers[modName] || 'off';
      var now = Date.now();
      var isDoubleTap = now - lastModTap[modName] <= DOUBLE_TAP_MS;
      lastModTap[modName] = isDoubleTap ? 0 : now;
      var nextMode = isDoubleTap ? 'locked' : (prev === 'off' ? 'once' : 'off');
      state.stickyModifiers[modName] = nextMode;
      state.hasSyncedModifiers = true;

      if (typeof options.onToggleModifier === 'function') {
        options.onToggleModifier(modName, nextMode);
        if (typeof options.getStickyModifiers === 'function') {
          var polled = options.getStickyModifiers();
          if (polled) state.stickyModifiers = normalizeStickyState(polled);
        }
      }
      renderModRail();
    }

    function renderModRail() {
      modRailEl.innerHTML = '';
      var hasSmart = Boolean(state.smartKeys && Array.isArray(state.smartKeys.keys) && state.smartKeys.keys.length > 0);
      if (!state.hasSyncedModifiers && !hasSmart) {
        modRailEl.setAttribute('hidden', 'hidden');
        return;
      }
      modRailEl.removeAttribute('hidden');

      if (state.hasSyncedModifiers) {
        var modGroup = h('div', { class: 'fab-mod-group', role: 'group', 'aria-label': '修饰键' });
        var mods = [
          { key: 'ctrl', label: 'Ctrl', aria: 'Ctrl 修饰键（双击锁定）' },
          { key: 'alt', label: 'Alt', aria: 'Alt 修饰键（双击锁定）' },
          { key: 'shift', label: 'Shift', aria: 'Shift 修饰键（双击锁定）' },
        ];
        mods.forEach(function (m) {
          var mode = state.stickyModifiers[m.key] || 'off';
          var active = mode !== 'off';
          var locked = mode === 'locked';
          var btn = h('button', {
            class: 'fab-mod-btn' + (active ? ' is-active' : '') + (locked ? ' is-locked' : ''),
            tabindex: '-1',
            'data-mod': m.key,
            'aria-label': m.aria,
            'aria-pressed': active ? 'true' : 'false',
            onmousedown: function (e) { e.preventDefault(); },
            onclick: function () { handleModifierTap(m.key); },
          }, [m.label]);
          modGroup.appendChild(btn);
        });

        modRailEl.appendChild(modGroup);
      }

      if (hasSmart) {
        var isPerm = state.smartKeys.state === 'permission';
        var banner = h('div', {
          class: 'fab-smart-banner' + (isPerm ? ' is-permission' : ''),
          role: 'group',
          'aria-label': isPerm ? '等待确认操作' : '智能快捷操作',
        });
        state.smartKeys.keys.forEach(function (k) {
          var sbtn = h('button', {
            class: 'fab-smart-btn' + (k.primary ? ' is-primary' : ''),
            tabindex: '-1',
            'data-smart-key': k.id || '',
            'aria-label': k.label + (k.combo ? ' (' + k.combo + ')' : ''),
            onmousedown: function (e) { e.preventDefault(); },
            onclick: function () {
              if (typeof state.onSendSmartKey === 'function') {
                state.onSendSmartKey(k);
              } else if (Array.isArray(k.writes) && k.writes.length) {
                dispatchWrites(k.writes, true);
              } else if (k.send != null) {
                state.sendKey(encodeSequence(k.send, true));
              }
            },
          }, [
            h('span', { class: 'fab-smart-label' }, [k.label]),
            k.combo ? h('kbd', { class: 'fab-smart-combo' }, [k.combo]) : null,
          ]);
          banner.appendChild(sbtn);
        });
        modRailEl.appendChild(banner);
      }
    }

    /* ── Override (scene picker) menu ─────────────────────────────── */

    function renderOverride() {
      overrideEl.innerHTML = '';
      var badge = headerEl.querySelector('.scene-inline');
      if (badge) badge.setAttribute('aria-expanded', state.overrideMenuOpen ? 'true' : 'false');
      if (!state.overrideMenuOpen) {
        overrideEl.classList.remove('show');
        return;
      }
      overrideEl.classList.add('show');

      overrideEl.appendChild(h('div', { class: 'mtitle' }, ['切换场景']));

      var grid = h('div', { class: 'fab-override-grid' });
      state.scenes.forEach(function (s) {
        var isCurrent = s.id === state.currentScene;
        grid.appendChild(h('button', {
          class: 'mitem' + (isCurrent ? ' current' : ''),
          'aria-current': isCurrent ? 'true' : 'false',
          onclick: function () {
            state.currentScene = s.id;
            state.currentTab = 0;
            state.overrideMenuOpen = false;
            state.activeAgentKind = null;
            var pinnedNow = isScenePinned();
            if (pinnedNow) {
              if (state.paneKey && global.FabScene && typeof global.FabScene.setPinnedScene === 'function') {
                global.FabScene.setPinnedScene(state.paneKey, s.id);
              }
              if (typeof options.onScenePinned === 'function') {
                options.onScenePinned(state.paneKey, s.id);
              }
            }
            if (typeof options.onSceneChange === 'function') {
              options.onSceneChange(s.id, { manual: true, pinned: pinnedNow });
            }
            rerender();
          },
        }, [
          h('span', { class: 'mitem-icon', 'aria-hidden': 'true', html: renderSceneIconHtml(s, { uid: 'fab-menu-' + s.id }) }),
          h('span', { class: 'mitem-label' }, [s.name]),
        ]));
      });
      overrideEl.appendChild(grid);

      var pinnedNow = isScenePinned();
      overrideEl.appendChild(h('button', {
        class: 'mitem pin-toggle' + (pinnedNow ? ' is-pinned' : ''),
        'aria-pressed': pinnedNow ? 'true' : 'false',
        onclick: function () {
          var nextPinned = !pinnedNow;
          var targetSceneId = nextPinned ? state.currentScene : null;
          state.manualPin = nextPinned;
          if (state.paneKey && global.FabScene && typeof global.FabScene.setPinnedScene === 'function') {
            global.FabScene.setPinnedScene(state.paneKey, targetSceneId);
          }
          if (typeof options.onScenePinned === 'function') {
            options.onScenePinned(state.paneKey, targetSceneId);
          }
          state.overrideMenuOpen = false;
          rerender();
        },
      }, [
        h('span', { class: 'mitem-icon', 'aria-hidden': 'true', html: drawerIcon('pin', 16) }),
        h('span', { class: 'mitem-label' }, [pinnedNow ? '已固定当前窗格（点击恢复自动）' : '固定当前窗格']),
      ]));

      overrideEl.appendChild(h('button', {
        class: 'mitem edit-toggle' + (state.editMode ? ' is-active' : ''),
        'aria-pressed': state.editMode ? 'true' : 'false',
        onclick: function () {
          state.editMode = !state.editMode;
          state.overrideMenuOpen = false;
          rerender();
        },
      }, [
        h('span', { class: 'mitem-icon', 'aria-hidden': 'true', html: drawerIcon('edit', 16) }),
        h('span', { class: 'mitem-label' }, [state.editMode ? '完成编辑按键' : '编辑快捷按键']),
      ]));

      overrideEl.appendChild(h('button', {
        class: 'mitem add',
        onclick: function () {
          state.overrideMenuOpen = false;
          renderOverride();
          showSceneForm(null, function (def) {
            global.FabScene.addScene(def);
            state.scenes = global.FabScene.loadScenes();
            state.currentScene = def.id;
            state.currentTab = 0;
            rerender();
          });
        },
      }, [
        h('span', { class: 'mitem-icon', 'aria-hidden': 'true', html: drawerIcon('plus', 16) }),
        h('span', { class: 'mitem-label' }, ['添加新场景']),
      ]));
    }

    function onOutsideClick(e) {
      if (!state.overrideMenuOpen) return;
      if (overrideEl.contains(e.target)) return;
      var badge = headerEl.querySelector('.scene-inline');
      if (badge && badge.contains(e.target)) return;
      state.overrideMenuOpen = false;
      renderOverride();
    }
    document.addEventListener('click', onOutsideClick);

    /* ── Scene form (add / edit) ─────────────────────────────────── */

    function registerFormOverlay(overlay, onClose) {
      var prevFocus = document.activeElement;
      var cleaned = false;
      var backId = 'fab-form-modal-' + (formOverlays.length + 1);
      function onKeyDown(e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          cleanup();
        }
      }
      function cleanup(cleanupOpts) {
        if (cleaned) return;
        cleaned = true;
        document.removeEventListener('keydown', onKeyDown, true);
        overlay.remove();
        formOverlays = formOverlays.filter(function (entry) { return entry.overlay !== overlay; });
        if (global.AnymuxBackStack && typeof global.AnymuxBackStack.remove === 'function') {
          global.AnymuxBackStack.remove(backId, {
            fromPopstate: Boolean(cleanupOpts && cleanupOpts.fromPopstate),
          });
        }
        if (prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') prevFocus.focus();
        if (onClose) onClose();
      }
      document.addEventListener('keydown', onKeyDown, true);
      overlay.addEventListener('click', function (e) { if (e.target === overlay) cleanup(); });
      formOverlays.push({ overlay: overlay, cleanup: cleanup });
      if (global.AnymuxBackStack && typeof global.AnymuxBackStack.push === 'function') {
        global.AnymuxBackStack.push({
          id: backId,
          level: 3,
          label: '快捷表单',
          onBack: function (ctx) {
            cleanup({ fromPopstate: Boolean(ctx && ctx.source === 'popstate') });
          },
        });
      }
      return cleanup;
    }

    function showSceneForm(existingScene, onSave) {
      var overlay = h('div', { class: 'fab-form-overlay show' });
      var titleText = existingScene ? '编辑场景' : '添加场景';
      var modal = h('div', { class: 'fab-form-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': titleText });

      var nameInput = h('input', { type: 'text', value: existingScene ? existingScene.name : '', placeholder: '场景名称' });
      var iconInput = h('input', { type: 'text', value: existingScene ? (existingScene.icon || '') : '', placeholder: '图标（可选，如 ⌘）' });
      var detectInput = h('input', { type: 'text', value: existingScene ? (existingScene.detect || []).join(',') : '', placeholder: '进程名，逗号分隔 (如 python,ipython)' });

      var fixtureSel = h('select');
      [
        { value: 'terminal-set', label: '终端套（方向+Tab+C-c）' },
        { value: 'vim-set',      label: 'Vim 套（Esc+方向+:w）' },
        { value: 'claude-set',   label: 'Claude 套（方向+Alt+T）' },
        { value: 'codex-set',    label: 'Codex 套（方向+Tab+历史）' },
        { value: 'arrow-only',   label: '纯方向键' },
        { value: 'none',         label: '无' },
      ].forEach(function (opt) {
        fixtureSel.appendChild(h('option', { value: opt.value }, [opt.label]));
      });

      var inheritSel = h('select');
      var builtins = global.FabScene ? global.FabScene.getBuiltinScenes() : [];
      builtins.forEach(function (b) {
        inheritSel.appendChild(h('option', { value: b.id }, [b.name]));
      });
      inheritSel.appendChild(h('option', { value: 'empty' }, ['空白']));

      var close = registerFormOverlay(overlay);

      var cancelBtn = h('button', { class: 'fab-form-btn cancel', onclick: close }, ['取消']);
      var saveBtn = h('button', { class: 'fab-form-btn save', onclick: function () {
        var name = nameInput.value.trim();
        if (!name) { nameInput.focus(); return; }
        var inheritedScene = global.FabScene.getBuiltinScenes().find(function (scene) {
          return scene.id === inheritSel.value;
        });
        var def = {
          id: existingScene ? existingScene.id : ('custom-' + Date.now()),
          name: name,
          icon: iconInput.value.trim() || '⌘',
          detect: detectInput.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean),
          fixtures: getFixtureTemplate(fixtureSel.value),
          tabs: inheritedScene ? inheritedScene.tabs : [
            { key: 'common', name: '常用' },
            { key: 'keys', name: '按键' },
            { key: 'commands', name: '命令' },
            { key: 'templates', name: '模板' },
          ],
          defaultItems: getInheritedItems(inheritSel.value),
        };
        onSave(def);
        close();
      }}, ['保存']);

      modal.appendChild(h('h3', {}, [titleText]));
      modal.appendChild(h('label', {}, ['场景名']));
      modal.appendChild(nameInput);
      modal.appendChild(h('label', {}, ['图标']));
      modal.appendChild(iconInput);
      modal.appendChild(h('label', {}, ['识别进程名（逗号分隔）']));
      modal.appendChild(detectInput);
      modal.appendChild(h('label', {}, ['固定按键组']));
      modal.appendChild(fixtureSel);
      modal.appendChild(h('label', {}, ['继承布局自']));
      modal.appendChild(inheritSel);
      modal.appendChild(h('div', { class: 'fab-form-actions' }, [cancelBtn, saveBtn]));

      overlay.appendChild(modal);
      document.body.appendChild(overlay);
      scheduleTimer(function () { nameInput.focus(); }, 100);
    }

    function getFixtureTemplate(kind) {
      var pad = { type: 'arrow-pad' };
      var builtins = global.FabScene ? global.FabScene.getBuiltinScenes() : [];
      function findBuiltin(id) {
        return builtins.find(function (scene) { return scene.id === id; });
      }
      if (kind === 'terminal-set') {
        var term = findBuiltin('terminal');
        return term ? term.fixtures : [pad, { id: 'tab', label: 'Tab', send: '\t' }, { id: 'c-c', label: 'C-c', send: '\x03', color: 'red' }];
      }
      if (kind === 'vim-set') {
        var vim = findBuiltin('vim');
        return vim ? vim.fixtures : [{ id: 'esc-big', label: 'Esc', send: '\x1b', color: 'red', size: 'wide' }, pad, { id: 'colon-w', label: ':w', send: ':w\r' }];
      }
      if (kind === 'claude-set') {
        var claude = findBuiltin('claude');
        return claude ? claude.fixtures : [pad, { id: 'alt-t', label: 'Alt+T', send: '\x1bt', color: 'orange' }, { id: 'c-o', label: 'Ctrl+O', send: '\x0f', color: 'orange' }];
      }
      if (kind === 'codex-set') {
        var codex = findBuiltin('codex');
        return codex ? codex.fixtures : [pad];
      }
      if (kind === 'arrow-only') return [pad];
      return [];
    }

    function getInheritedItems(sourceId) {
      if (sourceId === 'empty') return { common: [], keys: [], commands: [], templates: [] };
      var builtins = global.FabScene ? global.FabScene.getBuiltinScenes() : [];
      for (var i = 0; i < builtins.length; i++) {
        if (builtins[i].id === sourceId) return JSON.parse(JSON.stringify(builtins[i].defaultItems));
      }
      return { common: [], keys: [], commands: [], templates: [] };
    }

    /* ── Body rendering & Gestures ────────────────────────────────── */

    function renderSection(title, meta, contentEl) {
      var sec = h('div', { class: 'fab-section' });
      if (title || meta) {
        var lbl = h('div', { class: 'fab-section-label' });
        if (title) lbl.appendChild(h('span', {}, [title]));
        if (meta) lbl.appendChild(h('span', { class: 'meta' }, [meta]));
        sec.appendChild(lbl);
      }
      sec.appendChild(contentEl);
      return sec;
    }

    function bindButtonGestures(btn, item, opts) {
      opts = opts || {};
      var hasPopup = Boolean(item.popup && (item.popup.send != null || (Array.isArray(item.popup.writes) && item.popup.writes.length)));
      var repeatable = Boolean(opts.repeatable || item.repeatable);
      var allowLongPress = Boolean(opts.allowLongPressDelete && !state.editMode);

      var active = false;
      var source = null;
      var pointerId = null;
      var startX = 0;
      var startY = 0;
      var flicking = false;
      var scrollCanceled = false;
      var repeatTimer = null;
      var repeatInterval = null;
      var repeatFired = false;
      var lpTimer = null;
      var lpFired = false;
      var suppressTimer = null;
      var suppressNextClick = false;
      var handledDocEvents = typeof WeakSet === 'function' ? new WeakSet() : null;

      function unbindDocPointer() {
        document.removeEventListener('pointermove', onDocPointerMove);
        document.removeEventListener('pointerup', onDocPointerUp);
        document.removeEventListener('pointercancel', onDocPointerCancel);
      }

      function clearTimers() {
        if (repeatTimer !== null) { clearTimeout(repeatTimer); repeatTimer = null; }
        if (repeatInterval !== null) { clearInterval(repeatInterval); repeatInterval = null; }
        if (lpTimer !== null) { clearTimeout(lpTimer); lpTimer = null; }
      }

      function clearSuppressTimer() {
        if (suppressTimer !== null) {
          clearTimeout(suppressTimer);
          pendingTimers.delete(suppressTimer);
          suppressTimer = null;
        }
      }

      function cleanupGesture() {
        clearTimers();
        clearSuppressTimer();
        unbindDocPointer();
        if (flicking) {
          flicking = false;
          btn.classList.remove('is-flicking');
          hideFlickPreview();
        }
        active = false;
        source = null;
        pointerId = null;
      }
      repeatCleanups.push(cleanupGesture);

      function startGesture(src, cx, cy, pid) {
        clearTimers();
        clearSuppressTimer();
        suppressNextClick = false;
        active = true;
        source = src;
        pointerId = pid != null ? pid : null;
        startX = cx;
        startY = cy;
        flicking = false;
        scrollCanceled = false;
        repeatFired = false;
        lpFired = false;

        if (repeatable && !state.editMode) {
          repeatTimer = setTimeout(function () {
            repeatTimer = null;
            if (flicking || scrollCanceled) return;
            repeatFired = true;
            dispatchItem(item);
            repeatInterval = setInterval(function () {
              dispatchItem(item);
            }, REPEAT_INTERVAL_MS);
          }, REPEAT_DELAY_MS);
        } else if (allowLongPress) {
          lpTimer = setTimeout(function () {
            lpTimer = null;
            if (flicking || scrollCanceled) return;
            lpFired = true;
            if (navigator.vibrate) {
              try { navigator.vibrate(30); } catch (_e) {}
            }
            confirmDeleteItem(item.label, function () {
              deleteOrHideItem(state.currentScene, opts.tabKey, item.id);
              rerender();
            });
          }, LONG_PRESS_MS);
        }
      }

      function moveGesture(cx, cy, rawEvent) {
        if (!active) return;
        var dx = cx - startX;
        var dy = cy - startY;
        var distSq = dx * dx + dy * dy;

        if (hasPopup && !state.editMode) {
          if (dy <= -FLICK_THRESHOLD_PX && Math.abs(dy) >= Math.abs(dx)) {
            clearTimers();
            if (!flicking) {
              flicking = true;
              btn.classList.add('is-flicking');
              showFlickPreview(btn, item.popup.label || '');
            }
            if (rawEvent && rawEvent.cancelable) rawEvent.preventDefault();
            return;
          }
          if (flicking && dy > -12) {
            flicking = false;
            btn.classList.remove('is-flicking');
            hideFlickPreview();
          }
        }

        if (lpTimer !== null && distSq > LONG_PRESS_CANCEL_PX * LONG_PRESS_CANCEL_PX) {
          clearTimeout(lpTimer);
          lpTimer = null;
          scrollCanceled = true;
        }
        if (distSq > SCROLL_CANCEL_PX * SCROLL_CANCEL_PX) {
          if (repeatTimer !== null) { clearTimeout(repeatTimer); repeatTimer = null; }
          if (repeatInterval !== null) { clearInterval(repeatInterval); repeatInterval = null; }
          scrollCanceled = true;
        }
      }

      function endGesture(canceled) {
        clearTimers();
        unbindDocPointer();
        var wasFlicking = flicking;
        var wasRepeat = repeatFired;
        var wasLp = lpFired;
        var wasScrolled = scrollCanceled;

        if (flicking) {
          flicking = false;
          btn.classList.remove('is-flicking');
          hideFlickPreview();
        }
        active = false;
        source = null;
        pointerId = null;

        if (!canceled) {
          if (wasFlicking && hasPopup) {
            suppressNextClick = true;
            clearSuppressTimer();
            suppressTimer = scheduleTimer(function () { suppressTimer = null; suppressNextClick = false; }, 350);
            dispatchKeyDef(item.popup);
            if (opts.trackHeat !== false && item.id && global.FabHeat) {
              global.FabHeat.touch(state.currentScene, item.id);
            }
          } else if (wasRepeat || wasLp || wasScrolled) {
            suppressNextClick = true;
            clearSuppressTimer();
            suppressTimer = scheduleTimer(function () { suppressTimer = null; suppressNextClick = false; }, 350);
          }
        }
        return wasLp;
      }

      function onDocPointerMove(e) {
        if (!active || source !== 'pointer') return;
        if (pointerId != null && e.pointerId !== pointerId) return;
        if (handledDocEvents) {
          if (handledDocEvents.has(e)) return;
          handledDocEvents.add(e);
        }
        moveGesture(e.clientX || 0, e.clientY || 0, e);
      }

      function onDocPointerUp(e) {
        if (!active || source !== 'pointer') return;
        if (pointerId != null && e.pointerId !== pointerId) return;
        if (handledDocEvents) {
          if (handledDocEvents.has(e)) return;
          handledDocEvents.add(e);
        }
        endGesture(false);
      }

      function onDocPointerCancel(e) {
        if (!active || source !== 'pointer') return;
        if (pointerId != null && e.pointerId !== pointerId) return;
        if (handledDocEvents) {
          if (handledDocEvents.has(e)) return;
          handledDocEvents.add(e);
        }
        endGesture(true);
      }

      btn.addEventListener('mousedown', function (e) { e.preventDefault(); });

      btn.addEventListener('pointerdown', function (e) {
        if (active) return;
        startGesture('pointer', e.clientX || 0, e.clientY || 0, e.pointerId);
        if (e.pointerId != null && typeof btn.setPointerCapture === 'function') {
          try { btn.setPointerCapture(e.pointerId); } catch (_e) {}
        }
        document.addEventListener('pointermove', onDocPointerMove);
        document.addEventListener('pointerup', onDocPointerUp);
        document.addEventListener('pointercancel', onDocPointerCancel);
      });
      btn.addEventListener('pointermove', onDocPointerMove);
      btn.addEventListener('pointerup', onDocPointerUp);
      btn.addEventListener('pointercancel', onDocPointerCancel);
      btn.addEventListener('lostpointercapture', clearTimers);

      btn.addEventListener('touchstart', function (e) {
        var touch = e.touches && e.touches[0];
        if (!active) {
          startGesture('touch', touch ? touch.clientX : 0, touch ? touch.clientY : 0, null);
        }
      }, { passive: true });
      btn.addEventListener('touchmove', function (e) {
        if (!active) return;
        var touch = e.touches && e.touches[0];
        if (!touch) return;
        if (source === 'touch') {
          moveGesture(touch.clientX, touch.clientY, e);
        } else if (source === 'pointer' && hasPopup && !state.editMode && (touch.clientY - startY) <= -12) {
          if (e.cancelable) e.preventDefault();
        }
      }, { passive: false });
      btn.addEventListener('touchend', function (e) {
        if (!active || source !== 'touch') return;
        var wasLp = endGesture(false);
        if (wasLp) { e.preventDefault(); e.stopPropagation(); }
      });
      btn.addEventListener('touchcancel', function () {
        if (!active || source !== 'touch') return;
        endGesture(true);
      });

      btn.addEventListener('click', function () {
        if (suppressNextClick) {
          clearSuppressTimer();
          suppressNextClick = false;
          return;
        }
        if (state.editMode && opts.ignoreClickInEdit) return;
        dispatchKeyDef(item);
        if (opts.trackHeat !== false && item.id && global.FabHeat) {
          global.FabHeat.touch(state.currentScene, item.id);
        }
      });

      if (allowLongPress) {
        btn.addEventListener('contextmenu', function (e) {
          e.preventDefault();
          confirmDeleteItem(item.label, function () {
            deleteOrHideItem(state.currentScene, opts.tabKey, item.id);
            rerender();
          });
        });
      }
    }

    function createDrawerKeyButton(item, opts) {
      opts = opts || {};
      var isTemplate = opts.layout === 'template';
      var cls = 'fab-drawer-btn';
      if (item.color) cls += ' ' + item.color;
      if (item.size === 'wide') cls += ' fab-fixture-wide';
      if (item.popup && item.popup.label) cls += ' has-popup';
      if (item.discovered) cls += ' is-discovered';
      if (isTemplate) cls += ' is-template';

      var children = isTemplate
        ? [h('span', { class: 'fab-tpl-text' }, [item.label])]
        : [item.label];
      if (isTemplate && !state.editMode) {
        var isSubmit = typeof item.send === 'string' && /[\r\n]$/.test(item.send);
        children.push(h('span', {
          class: 'fab-tpl-cue',
          'aria-hidden': 'true',
          html: drawerIcon(isSubmit ? 'corner-down-left' : 'arrow-up-right', 14),
        }));
      }
      if (item.popup && item.popup.label) {
        children.push(h('span', { class: 'fab-key-sub', 'aria-hidden': 'true' }, [item.popup.label]));
      }
      if (typeof opts.heatScore === 'number' && opts.heatScore >= 1 && !state.editMode) {
        var badgeCls = 'fab-heat-badge' + (opts.heatScore < 5 ? ' dim' : '');
        children.push(h('span', { class: badgeCls }, [String(Math.round(opts.heatScore))]));
      }
      if (state.editMode && opts.allowEditDelete && item.id) {
        var delBadge = h('span', {
          class: 'fab-edit-del',
          role: 'button',
          tabindex: '0',
          'aria-label': '删除 ' + item.label,
          onclick: function (e) {
            e.stopPropagation();
            e.preventDefault();
            confirmDeleteItem(item.label, function () {
              hideItemViaPatch(state.currentScene, item.id);
              rerender();
            });
          },
          onkeydown: function (e) {
            if (e.key === 'Enter' || e.key === ' ') {
              e.stopPropagation();
              e.preventDefault();
              confirmDeleteItem(item.label, function () {
                hideItemViaPatch(state.currentScene, item.id);
                rerender();
              });
            }
          },
        }, ['×']);
        children.push(delBadge);
      }

      var b = h('button', { class: cls }, children);
      bindButtonGestures(b, item, opts);
      return b;
    }

    function dispatchItem(item) {
      dispatchKeyDef(item);
    }

    function renderArrowPad() {
      var pad = h('div', { class: 'fab-arrow-pad' });
      var cells = [
        { id: 'pad-esc',   label: 'Esc', name: 'Escape', send: '\x1b',   repeatable: false, modeAware: false, popup: { label: 'Esc×2', writes: ['\x1b', '\x1b'] } },
        { id: 'pad-up',    label: '↑',   name: '向上',   send: '\x1b[A', repeatable: true,  modeAware: true },
        { id: 'pad-enter', label: '↵',   name: '回车',   send: '\r',     repeatable: false, modeAware: true,  popup: { label: '⇧↵', send: '\x1b[13;2u', modeAware: true } },
        { id: 'pad-left',  label: '←',   name: '向左',   send: '\x1b[D', repeatable: true,  modeAware: true },
        { id: 'pad-down',  label: '↓',   name: '向下',   send: '\x1b[B', repeatable: true,  modeAware: true },
        { id: 'pad-right', label: '→',   name: '向右',   send: '\x1b[C', repeatable: true,  modeAware: true },
      ];
      cells.forEach(function (c) {
        var children = [c.label];
        if (c.popup && c.popup.label) {
          children.push(h('span', { class: 'fab-key-sub', 'aria-hidden': 'true' }, [c.popup.label]));
        }
        var b = h('button', {
          class: 'fab-drawer-btn' + (c.popup ? ' has-popup' : ''),
          'aria-label': '发送' + c.name,
        }, children);
        bindButtonGestures(b, c, { repeatable: c.repeatable, trackHeat: false });
        pad.appendChild(b);
      });
      return pad;
    }

    function renderFixtureItem(f) {
      return createDrawerKeyButton(f, {
        repeatable: Boolean(f.repeatable),
        allowEditDelete: false,
      });
    }

    function renderHeatBtn(item, opts) {
      opts = opts || {};
      var scoreVal = global.FabHeat ? global.FabHeat.score(state.currentScene, item.id) : 0;
      return createDrawerKeyButton(item, {
        heatScore: scoreVal,
        repeatable: Boolean(item.repeatable),
        allowLongPressDelete: opts.allowLongPressDelete,
        allowEditDelete: opts.allowEditDelete,
        tabKey: opts.tabKey,
        layout: opts.layout,
      });
    }

    function getAllItems(scene) {
      var all = [];
      var seen = {};
      var tabKeys = Object.keys(scene.defaultItems || {});
      for (var i = 0; i < tabKeys.length; i++) {
        var items = scene.defaultItems[tabKeys[i]] || [];
        for (var j = 0; j < items.length; j++) {
          if (items[j] && !seen[items[j].id]) {
            seen[items[j].id] = true;
            all.push(items[j]);
          }
        }
      }
      return all;
    }

    function renderCommonTab(scene) {
      var frag = document.createDocumentFragment();

      // --- Side-by-side above-the-fold Fixture block (<= 104px, 0 orphan rows) ---
      var fixtures = Array.isArray(scene.fixtures) ? scene.fixtures : [];
      var hasArrow = false;
      var rightFixtures = [];
      fixtures.forEach(function (f) {
        if (f && f.type === 'arrow-pad') hasArrow = true;
        else if (f) rightFixtures.push(f);
      });

      if (hasArrow || rightFixtures.length > 0) {
        var rowCls = 'fab-fixture-wrap fab-fixtures-row' + (hasArrow ? '' : ' no-arrows');
        var fxWrap = h('div', { class: rowCls });
        if (hasArrow) {
          fxWrap.appendChild(renderArrowPad());
        }
        if (rightFixtures.length > 0) {
          var fxGrid = h('div', {
            class: 'fab-fixture-grid is-count-' + rightFixtures.length,
          });
          rightFixtures.forEach(function (f) {
            fxGrid.appendChild(renderFixtureItem(f));
          });
          fxWrap.appendChild(fxGrid);
        }
        frag.appendChild(renderSection('', '', fxWrap));
      }

      // --- Heat Top 8 ---
      var fixtureIds = {};
      fixtures.forEach(function (f) { if (f && f.id) fixtureIds[f.id] = true; });
      if (hasArrow) {
        fixtureIds.esc = true;
        fixtureIds.enter = true;
      }
      var allItems = getAllItems(scene).filter(function (it) { return !fixtureIds[it.id]; });
      var top8 = global.FabHeat
        ? global.FabHeat.topN(state.currentScene, allItems, 8)
        : allItems.slice(0, 8);

      var heatGrid = h('div', { class: 'fab-drawer-grid' });
      top8.forEach(function (item) {
        heatGrid.appendChild(renderHeatBtn(item, { allowEditDelete: true }));
      });
      frag.appendChild(renderSection('', '', heatGrid));

      if (state.editMode) {
        var firstEditableTab = Array.isArray(scene.tabs)
          ? scene.tabs.find(function (t) { return t && t.key && t.key !== 'common'; })
          : null;
        frag.appendChild(renderEditFooter(scene, (firstEditableTab && firstEditableTab.key) || 'keys'));
      }

      return frag;
    }

    function parseEscSequences(str) {
      return String(str || '')
        .replace(/\\x([0-9a-fA-F]{2})/g, function (_, hex) {
          return String.fromCharCode(parseInt(hex, 16));
        })
        .replace(/\\r/g, '\r')
        .replace(/\\n/g, '\n')
        .replace(/\\t/g, '\t');
    }

    function parseComboOrMacro(kind, rawText, autoEnter) {
      var trimmed = String(rawText || '').trim();
      if (kind === 'macro') {
        var steps = trimmed.split(/\s*(?:\n|;;|,(?=\s*(?:\\x|Esc|Enter|Tab|[A-Za-z0-9/])))\s*/).filter(Boolean);
        var writes = steps.map(function (step) {
          if (/^esc$/i.test(step)) return '\x1b';
          if (/^tab$/i.test(step)) return '\t';
          if (/^enter$/i.test(step)) return '\r';
          return parseEscSequences(step);
        }).filter(Boolean);
        if (autoEnter && writes.length) writes.push('\r');
        return writes.length > 1 ? { writes: writes } : { send: writes[0] || '\r' };
      }
      if (kind === 'combo') {
        var m = /^(?:ctrl|c)[+-]([a-zA-Z\[\\\]\^_\/?])$/i.exec(trimmed);
        if (m) {
          var ch = m[1];
          if (ch === '/') return { send: '\x1f' };
          if (ch === '?') return { send: '\x7f' };
          var code = ch.toUpperCase().charCodeAt(0) & 0x1f;
          return { send: String.fromCharCode(code) };
        }
        var altM = /^(?:alt|m)[+-]([a-zA-Z0-9.])$/i.exec(trimmed);
        if (altM) return { send: '\x1b' + altM[1].toLowerCase() };
        if (/^shift\+tab$/i.test(trimmed)) return { send: '\x1b[Z' };
        var parsed = parseEscSequences(trimmed);
        return { send: autoEnter ? (parsed + '\r') : parsed };
      }
      // command
      var cmdText = parseEscSequences(trimmed);
      return { send: autoEnter && !cmdText.endsWith('\r') ? (cmdText + '\r') : cmdText };
    }

    function showAddItemForm(sceneId, tabKey, onDone) {
      var overlay = h('div', { class: 'fab-form-overlay show' });
      var modal = h('div', { class: 'fab-form-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '添加按键或宏' });
      var labelInput = h('input', { type: 'text', placeholder: '显示名称（如 测试 / C-x / /review）' });

      var typeSel = h('select');
      [
        { value: 'command', label: '指令（文本 / Slash）' },
        { value: 'combo',   label: '组合键（如 Ctrl+X / \\x03）' },
        { value: 'macro',   label: '多步宏（120ms 间隔，如 Esc,Esc）' },
      ].forEach(function (opt) {
        typeSel.appendChild(h('option', { value: opt.value }, [opt.label]));
      });

      var sendInput = h('input', { type: 'text', placeholder: '发送内容（指令留空默认同名称）' });
      var autoEnterCb = h('input', { type: 'checkbox', checked: 'checked', style: { width: 'auto', minHeight: 'auto' } });
      var autoEnterRow = h('label', { class: 'fab-form-check' }, [autoEnterCb, ' 自动发送回车 (Enter)']);

      var popupLabelInput = h('input', { type: 'text', placeholder: '上滑备选键名称（可选，如 Esc×2）' });
      var popupSendInput = h('input', { type: 'text', placeholder: '上滑备选发送内容（可选）' });

      typeSel.addEventListener('change', function () {
        autoEnterCb.checked = typeSel.value === 'command';
      });

      var hint = h('div', { style: { fontSize: '11px', color: 'var(--workspace-muted, var(--text-muted))', marginTop: '2px' } },
        ['支持 \\x03=C-c  \\x1b=Esc  \\r=回车  Ctrl+X  或逗号分隔多步宏']);

      var close = registerFormOverlay(overlay);

      var cancelBtn = h('button', { class: 'fab-form-btn cancel', onclick: close }, ['取消']);
      var saveBtn = h('button', { class: 'fab-form-btn save', onclick: function () {
        var label = labelInput.value.trim();
        if (!label) { labelInput.focus(); return; }
        var rawSend = sendInput.value.trim();
        var itemPayload;
        if (!rawSend && typeSel.value === 'command') {
          itemPayload = { send: autoEnterCb.checked ? (label + '\r') : label };
        } else {
          itemPayload = parseComboOrMacro(typeSel.value, rawSend || label, autoEnterCb.checked);
        }

        var id = 'user-' + Date.now() + '-' + label.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10);
        var newItem = Object.assign({ id: id, label: label }, itemPayload);

        var pLabel = popupLabelInput.value.trim();
        var pSend = popupSendInput.value.trim();
        if (pLabel && pSend) {
          newItem.popup = Object.assign({ label: pLabel }, parseComboOrMacro(typeSel.value === 'macro' ? 'macro' : 'combo', pSend, false));
        }

        if (global.FabScene && typeof global.FabScene.patchSceneAddItem === 'function') {
          global.FabScene.patchSceneAddItem(sceneId, tabKey, newItem);
          if (global.FabHeat) global.FabHeat.seedHeat(sceneId, id, 12);
          state.scenes = global.FabScene.loadScenes();
        } else {
          addItemToScene(sceneId, tabKey, newItem);
        }
        close();
        if (onDone) onDone();
      }}, ['保存']);

      modal.appendChild(h('h3', {}, ['添加按键 / 宏']));
      modal.appendChild(h('label', {}, ['显示名称']));
      modal.appendChild(labelInput);
      modal.appendChild(h('label', {}, ['类型']));
      modal.appendChild(typeSel);
      modal.appendChild(h('label', {}, ['发送内容']));
      modal.appendChild(sendInput);
      modal.appendChild(autoEnterRow);
      modal.appendChild(h('label', {}, ['上滑备选名称（可选）']));
      modal.appendChild(popupLabelInput);
      modal.appendChild(h('label', {}, ['上滑备选内容（可选）']));
      modal.appendChild(popupSendInput);
      modal.appendChild(hint);
      modal.appendChild(h('div', { class: 'fab-form-actions' }, [cancelBtn, saveBtn]));
      overlay.appendChild(modal);
      document.body.appendChild(overlay);
      scheduleTimer(function () { labelInput.focus(); }, 100);
    }

    function loadCustomScenes() {
      var customs = [];
      try {
        var raw = localStorage.getItem('fab-scenes-v1');
        if (raw) {
          var parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) customs = parsed;
        }
      } catch (_e) {}
      return customs;
    }

    function ensureCustomScene(customs, sceneId) {
      for (var i = 0; i < customs.length; i++) {
        if (customs[i] && customs[i].id === sceneId) return customs[i];
      }
      var builtins = global.FabScene && typeof global.FabScene.getBuiltinScenes === 'function'
        ? global.FabScene.getBuiltinScenes() : [];
      for (var bi = 0; bi < builtins.length; bi++) {
        if (builtins[bi].id === sceneId) {
          var clone = JSON.parse(JSON.stringify(builtins[bi]));
          clone.builtin = false;
          customs.push(clone);
          return clone;
        }
      }
      return null;
    }

    function addItemToScene(sceneId, tabKey, item) {
      var customs = loadCustomScenes();
      var target = ensureCustomScene(customs, sceneId);
      if (!target) return;
      if (!target.defaultItems) target.defaultItems = {};
      if (!target.defaultItems[tabKey]) target.defaultItems[tabKey] = [];
      target.defaultItems[tabKey].push(item);
      localStorage.setItem('fab-scenes-v1', JSON.stringify(customs));
      if (global.FabHeat) global.FabHeat.seedHeat(sceneId, item.id, 10);
      state.scenes = global.FabScene.loadScenes();
    }

    function removeItemFromScene(sceneId, tabKey, itemId) {
      var customs = loadCustomScenes();
      var target = ensureCustomScene(customs, sceneId);
      if (!target || !target.defaultItems || !Array.isArray(target.defaultItems[tabKey])) return;
      target.defaultItems[tabKey] = target.defaultItems[tabKey].filter(function (it) { return it.id !== itemId; });
      localStorage.setItem('fab-scenes-v1', JSON.stringify(customs));
      if (global.FabScene && typeof global.FabScene.patchSceneHideItem === 'function') {
        global.FabScene.patchSceneHideItem(sceneId, itemId);
      }
      state.scenes = global.FabScene.loadScenes();
    }

    function hideItemViaPatch(sceneId, itemId) {
      if (global.FabScene && typeof global.FabScene.patchSceneHideItem === 'function') {
        global.FabScene.patchSceneHideItem(sceneId, itemId);
        state.scenes = global.FabScene.loadScenes();
      }
    }

    function deleteOrHideItem(sceneId, tabKey, itemId) {
      if (global.FabScene && typeof global.FabScene.patchSceneHideItem === 'function') {
        hideItemViaPatch(sceneId, itemId);
        return;
      }
      removeItemFromScene(sceneId, tabKey, itemId);
    }

    function confirmDeleteItem(label, onConfirmed) {
      var opts = {
        title: '删除快捷项',
        message: '确定删除「' + label + '」？',
        confirmText: '删除',
        danger: true,
      };
      if (typeof global.showConfirm === 'function') {
        global.showConfirm(opts).then(function (ok) { if (ok) onConfirmed(); });
      } else if (typeof global.confirm === 'function' && global.confirm(opts.message)) {
        onConfirmed();
      }
    }

    function renderEditFooter(scene, tabKey) {
      var bar = h('div', { class: 'fab-edit-bar' });
      var addFullBtn = h('button', {
        class: 'fab-drawer-btn fab-add-btn fab-edit-add-btn',
        onclick: function () {
          showAddItemForm(scene.id, tabKey, function () { rerender(); });
        },
      }, ['+ 添加按键/宏']);
      bar.appendChild(addFullBtn);

      if (global.FabScene && typeof global.FabScene.getScenePatch === 'function') {
        var patch = global.FabScene.getScenePatch(scene.id);
        var hasPatch = patch.hiddenIds.length > 0 || Object.keys(patch.added).length > 0;
        if (hasPatch) {
          bar.appendChild(h('button', {
            class: 'fab-drawer-btn fab-reset-patch-btn',
            onclick: function () {
              var msg = { title: '恢复默认', message: '恢复当前场景的默认按键？', confirmText: '恢复', danger: true };
              var applyReset = function () {
                global.FabScene.resetScenePatch(scene.id);
                state.scenes = global.FabScene.loadScenes();
                rerender();
              };
              if (typeof global.showConfirm === 'function') {
                global.showConfirm(msg).then(function (ok) { if (ok) applyReset(); });
              } else if (typeof global.confirm === 'function' && global.confirm(msg.message)) {
                applyReset();
              } else {
                applyReset();
              }
            },
          }, ['↺ 恢复默认']));
        }
      }
      return bar;
    }

    function renderOtherTab(scene, tabKey) {
      var normTabKey = global.FabScene && typeof global.FabScene.normalizeTabKey === 'function'
        ? global.FabScene.normalizeTabKey(scene, tabKey)
        : tabKey;
      var items = (scene.defaultItems && scene.defaultItems[normTabKey]) || [];
      if (global.FabHeat) {
        items = global.FabHeat.topN(state.currentScene, items, items.length);
      }
      var isTemplates = normTabKey === 'templates';
      var isWideChips = normTabKey === 'commands' || normTabKey === 'slash';
      var grid = h('div', {
        class: 'fab-drawer-grid' + (isTemplates ? ' is-templates' : (isWideChips ? ' is-wide-chips' : '')),
      });
      items.forEach(function (item) {
        var btn = renderHeatBtn(item, {
          allowLongPressDelete: true,
          allowEditDelete: true,
          tabKey: normTabKey,
          layout: isTemplates ? 'template' : 'key',
        });
        grid.appendChild(btn);
      });

      var addBtn = h('button', {
        class: 'fab-drawer-btn fab-add-btn' + (isTemplates ? ' is-template-add' : ''),
        'aria-label': isTemplates ? '添加模板' : '添加按键或宏',
        onclick: function () {
          showAddItemForm(state.currentScene, normTabKey, function () { rerender(); });
        },
      }, [isTemplates ? '+ 添加模板' : (state.editMode ? '+ 添加按键/宏' : '+')]);
      grid.appendChild(addBtn);

      var sec = renderSection('', null, grid);
      if (state.editMode) {
        sec.appendChild(renderEditFooter(scene, normTabKey));
      }
      return sec;
    }

    function renderBody() {
      stopRepeats();
      hideFlickPreview();
      bodyEl.innerHTML = '';
      var scene = getScene();
      if (!scene || !Array.isArray(scene.tabs)) {
        bodyEl.classList.remove('is-common-tab');
        return;
      }
      var tab = scene.tabs[state.currentTab] || scene.tabs[0];
      if (!tab) {
        bodyEl.classList.remove('is-common-tab');
        return;
      }

      bodyEl.classList.toggle('is-common-tab', tab.key === 'common');
      if (tab.key === 'common') {
        bodyEl.appendChild(renderCommonTab(scene));
      } else {
        bodyEl.appendChild(renderOtherTab(scene, tab.key));
      }
    }

    /* ── Full re-render ───────────────────────────────────────────── */

    function rerender() {
      if (destroyed) return;
      if (global.FabScene) state.scenes = global.FabScene.loadScenes();
      renderTabbar();
      renderModRail();
      renderOverride();
      renderBody();
    }

    /* ── Public API ───────────────────────────────────────────────── */

    function setScene(sceneId, opts) {
      opts = opts || {};
      if (opts.auto && getEffectivePinnedSceneId()) {
        return;
      }
      if (!state.scenes.some(function (s) { return s.id === sceneId; }) && global.FabScene) {
        state.scenes = global.FabScene.loadScenes();
      }
      if (!state.scenes.some(function (s) { return s.id === sceneId; })) {
        return;
      }
      if (state.currentScene === sceneId) return;
      state.currentScene = sceneId;
      state.currentTab = 0;
      rerender();
      var badge = headerEl.querySelector('.scene-inline');
      if (badge) {
        badge.classList.remove('flash');
        void badge.offsetWidth;
        badge.classList.add('flash');
      }
    }

    function setPaneKey(paneKey) {
      var normalized = paneKey || null;
      var pinned = normalized && global.FabScene && typeof global.FabScene.getPinnedScene === 'function'
        ? global.FabScene.getPinnedScene(normalized)
        : null;
      if (normalized === state.paneKey && (!pinned || pinned === state.currentScene)) {
        return;
      }
      if (normalized !== state.paneKey) {
        state.manualPin = false;
        state.activeAgentKind = null;
      }
      state.paneKey = normalized;
      if (pinned && pinned !== state.currentScene && state.scenes.some(function (s) { return s.id === pinned; })) {
        state.currentScene = pinned;
        state.currentTab = 0;
      }
      rerender();
    }

    function setActiveAgentKind(kind) {
      var next = kind ? String(kind).trim().toLowerCase() : null;
      if (next === state.activeAgentKind) return;
      state.activeAgentKind = next;
      renderTabbar();
    }

    function syncStickyModifiers(stickyState) {
      state.hasSyncedModifiers = true;
      state.stickyModifiers = normalizeStickyState(stickyState);
      renderModRail();
    }

    function setSmartKeys(resolved, onSendSmartKey) {
      state.smartKeys = resolved && Array.isArray(resolved.keys) && resolved.keys.length ? resolved : null;
      state.onSendSmartKey = typeof onSendSmartKey === 'function' ? onSendSmartKey : null;
      renderModRail();
    }

    // Initial render + asynchronous discovery
    rerender();
    runDiscoveryIfNeeded(function () {
      if (destroyed || !global.FabScene) return;
      state.scenes = global.FabScene.loadScenes();
      rerender();
    });

    function setEditMode(next) {
      var val = Boolean(next);
      if (state.editMode === val) return;
      state.editMode = val;
      state.overrideMenuOpen = false;
      rerender();
    }

    var api = {
      setScene: setScene,
      setPaneKey: setPaneKey,
      setActiveAgentKind: setActiveAgentKind,
      setEditMode: setEditMode,
      syncStickyModifiers: syncStickyModifiers,
      setSmartKeys: setSmartKeys,
      getState: function () { return state; },
      rerender: rerender,
      destroy: function () {
        destroyed = true;
        stopRepeats();
        pendingTimers.forEach(function (id) { clearTimeout(id); });
        pendingTimers.clear();
        formOverlays.slice().forEach(function (entry) { entry.cleanup(); });
        formOverlays = [];
        document.removeEventListener('click', onOutsideClick);
        drawerEl.remove();
        if (global._fabDrawerInstance === api) global._fabDrawerInstance = null;
      },
    };
    global._fabDrawerInstance = api;
    return api;
  }

  /* ── First-run discovery + baseline heat seeding ─────────────── */

  var DISCOVER_MARK_KEY = 'fab-discover-v1';

  function getCurrentServerKey() {
    if (global.Api && typeof global.Api.activeServerId === 'function') {
      var sid = global.Api.activeServerId();
      if (sid) return String(sid);
    }
    if (global.Api && typeof global.Api.activeUrl === 'function') {
      var url = global.Api.activeUrl('');
      if (url) return String(url);
    }
    return 'local';
  }

  function hasServerDiscovery(serverKey) {
    try {
      var raw = localStorage.getItem(DISCOVER_MARK_KEY);
      if (!raw) return false;
      if (raw === '1') return true;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return false;
      if (parsed.servers && typeof parsed.servers === 'object') {
        return Boolean(parsed.servers[serverKey]);
      }
      return Boolean(parsed.at);
    } catch (_e) {
      return false;
    }
  }

  function saveServerDiscovery(serverKey) {
    var now = Date.now();
    var payload = { at: now, servers: {} };
    try {
      var raw = localStorage.getItem(DISCOVER_MARK_KEY);
      if (raw && raw !== '1') {
        var existing = JSON.parse(raw);
        if (existing && typeof existing === 'object') {
          if (existing.servers && typeof existing.servers === 'object') {
            payload.servers = existing.servers;
          }
        }
      }
    } catch (_e) {}
    payload.servers[serverKey] = { at: now };
    localStorage.setItem(DISCOVER_MARK_KEY, JSON.stringify(payload));
  }

  function runDiscoveryIfNeeded(onComplete) {
    var serverKey = getCurrentServerKey();
    if (hasServerDiscovery(serverKey)) return;
    if (!global.Api || typeof global.Api.get !== 'function' || typeof global.Api.activeUrl !== 'function') return;
    global.Api.get(global.Api.activeUrl('/api/scene/discover')).then(function (data) {
      applyDiscovery(data);
      saveServerDiscovery(serverKey);
      if (onComplete) onComplete();
    }).catch(function () { /* silent: drawer works without discovery seeds */ });
  }

  function convertVimNotation(keyStr, leaderKey) {
    var out = String(keyStr || '');
    if (leaderKey) {
      out = out.replace(/<leader>/gi, leaderKey);
    }
    out = out.replace(/<CR>/gi, '\r').replace(/<Esc>/gi, '\x1b').replace(/<Tab>/gi, '\t').replace(/<Space>/gi, ' ');
    out = out.replace(/<C-([a-zA-Z])>/g, function (_, ch) {
      return String.fromCharCode(ch.toUpperCase().charCodeAt(0) & 0x1f);
    });
    return out;
  }

  function findMatchingItemInScene(scene, predicate) {
    if (!scene || !scene.defaultItems) return null;
    var tabKeys = Object.keys(scene.defaultItems);
    for (var i = 0; i < tabKeys.length; i++) {
      var list = scene.defaultItems[tabKeys[i]] || [];
      for (var j = 0; j < list.length; j++) {
        if (list[j] && predicate(list[j])) return list[j];
      }
    }
    return null;
  }

  function mergeDiscoveredItem(scenes, sceneId, tabKey, matchFn, makeItem, heatScore) {
    var scene = scenes.find(function (s) { return s.id === sceneId; });
    if (!scene) return;
    var existing = findMatchingItemInScene(scene, matchFn);
    if (existing) {
      if (global.FabHeat) global.FabHeat.seedHeat(sceneId, existing.id, heatScore);
      return;
    }
    var newItem = makeItem();
    if (!newItem || !newItem.id || !newItem.label) return;
    newItem.discovered = true;
    if (global.FabScene && typeof global.FabScene.patchSceneAddItem === 'function') {
      global.FabScene.patchSceneAddItem(sceneId, tabKey, newItem);
      // Keep local snapshot in sync for subsequent entries in the same discovery batch
      scene.defaultItems = scene.defaultItems || {};
      scene.defaultItems[tabKey] = scene.defaultItems[tabKey] || [];
      scene.defaultItems[tabKey].push(newItem);
    }
    if (global.FabHeat) global.FabHeat.seedHeat(sceneId, newItem.id, heatScore);
  }

  function applyDiscovery(data) {
    if (!data || typeof data !== 'object') return;
    var scenes = global.FabScene ? global.FabScene.loadScenes() : [];

    // Terminal — top full commands merged into terminal.commands and seeded on actual IDs
    var termCmds = (data.terminal && data.terminal.topFullCommands) || [];
    termCmds.slice(0, 8).forEach(function (entry, rank) {
      if (!entry || !entry.command) return;
      var cmdText = String(entry.command).trim();
      if (!cmdText) return;
      var score = Math.max(8, 20 - rank * 1.5);
      mergeDiscoveredItem(
        scenes,
        'terminal',
        'commands',
        function (it) { return it.label === cmdText || it.send === cmdText + '\r'; },
        function () {
          return {
            id: 'disc-term-' + slugify(cmdText),
            label: cmdText.slice(0, 24),
            send: cmdText + '\r',
          };
        },
        score
      );
    });

    // Claude — slash commands merged into claude.slash
    var claudeCmds = (data.claude && data.claude.slashCommands) || [];
    claudeCmds.slice(0, 8).forEach(function (cmd, rank) {
      if (!cmd || !cmd.id) return;
      var slashLabel = '/' + String(cmd.id).replace(/^\/+/, '');
      var score = Math.max(8, 20 - rank * 1.5);
      mergeDiscoveredItem(
        scenes,
        'claude',
        'slash',
        function (it) { return it.label === slashLabel || it.id === cmd.id; },
        function () {
          return {
            id: 'disc-claude-' + slugify(cmd.id),
            label: slashLabel,
            send: slashLabel + '\r',
          };
        },
        score
      );
    });

    // Vim — custom keymaps merged into vim.keys
    var vimLeader = (data.vim && data.vim.leaderKey) || '';
    var vimKeys = (data.vim && data.vim.customKeymaps) || [];
    vimKeys.slice(0, 8).forEach(function (k, rank) {
      if (!k || !k.key) return;
      var sendSeq = convertVimNotation(k.key, vimLeader);
      var label = k.desc ? (k.key + ' ' + k.desc).slice(0, 20) : k.key;
      var score = Math.max(8, 20 - rank * 1.5);
      mergeDiscoveredItem(
        scenes,
        'vim',
        'keys',
        function (it) { return it.label === k.key || it.label === label || it.send === sendSeq; },
        function () {
          return {
            id: 'disc-vim-' + slugify(k.key),
            label: label,
            send: sendSeq,
          };
        },
        score
      );
    });

    // Lazygit — custom commands merged into lazygit.actions
    var lgCmds = (data.lazygit && data.lazygit.customCommands) || [];
    lgCmds.slice(0, 6).forEach(function (c, rank) {
      if (!c || !c.key) return;
      var sendSeq = convertVimNotation(c.key, '');
      var label = c.description ? (c.key + ' ' + c.description).slice(0, 20) : c.key;
      var score = Math.max(8, 18 - rank * 1.5);
      mergeDiscoveredItem(
        scenes,
        'lazygit',
        'actions',
        function (it) { return it.label === label || it.send === sendSeq; },
        function () {
          return {
            id: 'disc-lg-' + slugify(c.key),
            label: label,
            send: sendSeq,
          };
        },
        score
      );
    });
  }

  function slugify(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'item';
  }

  function seedBuiltinFallbackHeat() {
    var seededKey = 'fab-builtin-seeded-v1';
    if (localStorage.getItem(seededKey)) return;
    if (!global.FabScene || !global.FabHeat) return;
    var scenes = global.FabScene.getBuiltinScenes();
    scenes.forEach(function (scene) {
      var tabKeys = Object.keys(scene.defaultItems || {});
      for (var i = 0; i < tabKeys.length; i++) {
        var items = scene.defaultItems[tabKeys[i]] || [];
        items.forEach(function (item) {
          global.FabHeat.seedHeat(scene.id, item.id, 10);
        });
      }
    });
    localStorage.setItem(seededKey, '1');
  }

  global.FabDrawer = { mount: mount };
})(typeof window !== 'undefined' ? window : globalThis);
