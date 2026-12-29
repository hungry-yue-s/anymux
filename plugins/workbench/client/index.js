import { createViewStore, newId, validateWindowTarget } from './model.js';
import { SeamWindowSession } from './seam-window-session.js';
import { TileRegistry, TILE_KIND_META, isDockableTileKind, parseTilePayload } from './tile-registry.js';
import { closeActivePanePicker, openPanePicker, PANE_PICKER_KINDS } from './pane-picker.js';
import { openHistory } from './history.js';
import { registerWorkbenchShell } from './shell.js';
import { STAGE_MODE_ICONS, STAGE_MODE_LABELS } from './stage-view.js';
import {
  containsStagePane,
  countStagePanes,
  deserializeStageGroup,
  findStageGroupByPane,
  pruneStageGroup,
  removePaneFromStageGroup,
  removePaneFromStageGroups,
  serializeStageGroup,
  serializeStageGroups,
  upsertStageGroup,
} from './stage-group.js';
import {
  STICKY_MODIFIER_DOUBLE_TAP_MS,
  encodeTerminalKeyForModes,
  resolveAgentSmartKeys,
  sendSmartKeySequence,
} from './mobile/sticky-and-smart-keys.js';
import { createPrimaryStrip } from './mobile/toolbar-strip.js';
export { registerWorkbenchShell, TileRegistry };

export const name = 'workbench';
export const inject = ['api'];

const TAB_KEY = 'anymux_native_tab';
const LOCK_PREFIX = 'anymux_native_';
// Before the rename (twp): a tab opened then keeps its id across the reload
// that brings in this code, and one still running the old code holds its lock
// under the old prefix.
const LEGACY_TAB_KEY = 'twp_native_tab';
const LEGACY_LOCK_PREFIX = 'twp_native_';
const VISIBILITY_HIDE_DELAY_MS = 10_000;
const PASSIVE_BLUR_DELAY_MS = 3_500;
const NARROW_SPLIT_COLS_THRESHOLD = 24;
const NARROW_SPLIT_MIN_ROWS = 10;
const PANE_LABEL_MAX_LEN = 32;
const NON_KEYBOARD_INPUT_TYPES = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'file', 'color', 'image', 'hidden']);

function isExternalKeyboardInput(target, drawerEl) {
  if (!target || target.nodeType !== 1) return false;
  if (drawerEl && drawerEl.contains(target)) return false;
  if (target.closest?.('.fab-drawer-mount, .fab-form-overlay')) return false;
  if (target.classList?.contains('xterm-helper-textarea')) return true;
  if (target.isContentEditable || (target.hasAttribute?.('contenteditable') && target.getAttribute('contenteditable') !== 'false')) {
    return true;
  }
  const tag = String(target.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return !target.disabled && !target.readOnly;
  if (tag === 'INPUT') {
    if (target.disabled || target.readOnly) return false;
    const type = String(target.type || 'text').toLowerCase();
    return !NON_KEYBOARD_INPUT_TYPES.has(type);
  }
  return false;
}

function richPanePromptTitle(kind) {
  const title = TILE_KIND_META[kind]?.title;
  return title ? ('新建' + title + '窗格') : '新建窗格';
}

/**
 * Asks for a Web Lock without waiting: true when it was free (and, with
 * `hold`, is now this tab's for good), false when another tab holds it, null
 * when locks do not work here.
 */
function claimLock(global, name, hold) {
  return new Promise((resolve) => {
    global.navigator.locks.request(name, { ifAvailable: true }, (lock) => {
      resolve(!!lock);
      return lock && hold ? new Promise(() => {}) : undefined;
    }).catch(() => resolve(null));
  });
}

// A duplicated tab may inherit sessionStorage. Holding its Web Lock prevents
// both tabs from typing through the same native tmux client; reload keeps it.
function tabIdentity(global) {
  if (global.__workbenchTabIdentity) return global.__workbenchTabIdentity;
  global.__workbenchTabIdentity = (async () => {
    let id;
    let inherited = false;
    try {
      id = global.sessionStorage.getItem(TAB_KEY);
      if (!id) { id = global.sessionStorage.getItem(LEGACY_TAB_KEY); inherited = !!id; }
    } catch { /* private webview */ }
    if (!/^[A-Za-z0-9_-]{1,48}$/.test(id || '')) id = newId('t');
    if (global.navigator.locks) {
      if (inherited && await claimLock(global, LEGACY_LOCK_PREFIX + id, false) === false) id = newId('t');
      for (;;) {
        const available = await claimLock(global, LOCK_PREFIX + id, true);
        if (available !== false) { if (available !== true) id = newId('t'); break; }
        id = newId('t');
      }
    } else id = newId('t'); // Without a lock, a copied sessionStorage id is unsafe.
    try {
      global.sessionStorage.setItem(TAB_KEY, id);
      global.sessionStorage.removeItem(LEGACY_TAB_KEY);
    } catch { /* current tab still works */ }
    return id;
  })();
  return global.__workbenchTabIdentity;
}

export function createWorkbench(global, options = {}) {
  const doc = global.document;
  let storage; try { storage = global.localStorage; } catch { /* memory-only */ }
  const store = createViewStore(storage, options.storageScope || 'local');
  const Session = options.Session || SeamWindowSession;
  const maxWarmViews = Number.isInteger(options.maxWarmViews) && options.maxWarmViews >= 0 ? options.maxWarmViews : 4;
  const PARK_IDLE_MS = Number.isInteger(options.parkIdleMs) && options.parkIdleMs >= 0 ? options.parkIdleMs : 5 * 60 * 1000;
  const WARM_HOT_COUNT = Number.isInteger(options.warmHotCount) && options.warmHotCount >= 0 ? options.warmHotCount : 1;
  const WARM_IDLE_EVICT_MS = Number.isInteger(options.warmIdleEvictMs) && options.warmIdleEvictMs >= 0 ? options.warmIdleEvictMs : 5 * 60 * 1000;
  const WARM_HOT_IDLE_EVICT_MS = Number.isInteger(options.warmHotIdleEvictMs) && options.warmHotIdleEvictMs >= 0
    ? options.warmHotIdleEvictMs
    : (options.warmIdleEvictMs !== undefined
      ? (WARM_IDLE_EVICT_MS > 0 ? WARM_IDLE_EVICT_MS * 2 : 0)
      : 5 * 60 * 1000);
  const tab = tabIdentity(global), pending = new Map(), warmCache = new Map(), supportedCache = new Map();
  const serverStageViews = new Map(), stageViewFetchPromises = new Map(), stageViewsUnsupported = new Set(), pendingStageViewSaves = new Map();
  const movingSourceWindows = new Set(), pendingTargetStageViews = new Map();
  let mounted = null, generation = 0, pendingFocusPane = null, pendingOpenViewId = null, parkIdleTimer = null, warmEvictTimer = null, lastAnnouncedSig = null, lastHeaderTitleSig = null, lastRenderedStageModeSig = null;
  function consumePendingFocusPane(session, confirmedPaneId = null, selectOptions = undefined) {
    const target = pendingFocusPane;
    if (!target) return false;
    if (confirmedPaneId && confirmedPaneId === target) {
      pendingFocusPane = null;
      return true;
    }
    if (!session || typeof session.selectPane !== 'function') return false;
    // Clear before calling selectPane because SeamWindowSession.selectPane synchronously
    // invokes _syncActivePaneState -> _syncChromelessState -> onPaneCount, which would
    // otherwise re-enter selectPane(pendingFocusPane) infinitely.
    pendingFocusPane = null;
    const selected = Boolean(selectOptions ? session.selectPane(target, selectOptions) : session.selectPane(target));
    if (!selected && pendingFocusPane === null) {
      pendingFocusPane = target;
    }
    return selected;
  }
  const VALID_STAGE_MODES = new Set(['tile', 'cockpit', 'deck', 'ribbon', 'workplane']);
  const normalizeStageMode = (raw) => (VALID_STAGE_MODES.has(raw) ? raw : null);
  function syncSidebarStageMode(owner, st) {
    if (mounted !== owner) return;
    const mode = normalizeStageMode(st?.mode) || normalizeStageMode(owner?.session?.stageMode) || normalizeStageMode(store.get(owner?.viewId)?.stageView?.mode);
    if (!mode) return;
    const view = store.get(owner.viewId);
    const winId = view?.windowId || owner.session?.target?.windowId || '';
    const sig = owner.serverId + '\u0000' + winId + '\u0000' + mode;
    if (sig === lastRenderedStageModeSig) return;
    lastRenderedStageModeSig = sig;
    global.AppShell?.render?.();
  }
  function clearParkIdleTimer() {
    if (parkIdleTimer != null) {
      global.clearTimeout(parkIdleTimer);
      parkIdleTimer = null;
    }
  }
  function clearWarmEvictTimer() {
    if (warmEvictTimer != null) {
      global.clearTimeout(warmEvictTimer);
      warmEvictTimer = null;
    }
  }
  const mobile = () => global.MobileUI?.isMobile() ?? global.innerWidth < 768;
  function syncLayoutBtn(owner, st) {
    if (mounted !== owner || !owner?.layoutBtn) return;
    const mode = st?.mode || 'tile';
    const label = '视图 · ' + (STAGE_MODE_LABELS[mode] || '平铺') + ' (⌘L)';
    owner.layoutBtn.title = label;
    owner.layoutBtn.setAttribute('aria-label', label);
    owner.layoutBtn.innerHTML = STAGE_MODE_ICONS[mode] || STAGE_MODE_ICONS.tile;
    owner.layoutBtn.hidden = (st?.paneCount || 0) < 2 && mode === 'tile';
  }
  const emit = (name, detail) => global.dispatchEvent(new global.CustomEvent(name, { detail }));
  const changed = () => emit('workbench-views-changed', {});
  const nodeUrl = (serverId, path) => global.Api.nodeUrl(serverId, path);
  const hasPlugin = (id, serverId) => global.PanelSlots?.hasPlugin(id, serverId) ?? true;
  const viewNow = () => mounted && store.get(mounted.viewId);
  function normalizeStageViewSnapshot(st) {
    if (!st || typeof st !== 'object') return null;
    const mode = ['tile', 'cockpit', 'deck', 'ribbon', 'workplane'].includes(st.mode) ? st.mode : null;
    if (!mode) return null;
    const stageGroups = Array.isArray(st.stageGroups) && st.stageGroups.length ? st.stageGroups : null;
    const activeStageGroupId = typeof st.activeStageGroupId === 'string' && st.activeStageGroupId ? st.activeStageGroupId : null;
    return {
      mode,
      cockpitLayout: ['right', 'left', 'both', 'edge'].includes(st.cockpitLayout) ? st.cockpitLayout : 'right',
      ribbonWidthPct: [55, 68, 82].includes(Number(st.ribbonWidthPct)) ? Number(st.ribbonWidthPct) : 68,
      ...(st.stageGroup ? { stageGroup: st.stageGroup } : {}),
      ...(stageGroups ? { stageGroups } : {}),
      ...(activeStageGroupId ? { activeStageGroupId } : {}),
    };
  }
  function isStageViewsUnsupportedError(error) {
    return error?.status === 404 || error?.status === 405 || error?.status === 501 || error?.code === 'UNSUPPORTED';
  }
  function stageViewsSupported(serverId) {
    if (!serverId || !hasPlugin('control-terminal', serverId) || stageViewsUnsupported.has(serverId)) return false;
    if (typeof global.Api?.get !== 'function' || typeof global.Api?.put !== 'function') return false;
    if (typeof global.AppShell?.health === 'function') {
      const caps = global.AppShell.health(serverId)?.capabilities;
      if (caps && caps.stageViews?.available !== true) return false;
    }
    return true;
  }
  function windowMetaFor(serverId, sessionId, windowId) {
    const ws = global.AppShell?.workspace?.(serverId);
    const session = ws?.sessions?.find((s) => s.id === sessionId);
    const win = session?.windows?.find((w) => w.id === windowId);
    if (!session && !win) return {};
    return {
      ...(session?.name ? { sessionName: session.name } : {}),
      ...(win?.index != null ? { windowIndex: win.index } : {}),
      ...(win?.name ? { windowName: win.name } : {}),
    };
  }
  function ensureServerStageViews(serverId) {
    if (!stageViewsSupported(serverId)) return Promise.resolve(null);
    if (serverStageViews.has(serverId)) return Promise.resolve(serverStageViews.get(serverId));
    if (stageViewFetchPromises.has(serverId)) return stageViewFetchPromises.get(serverId);
    const req = Promise.resolve(global.Api.get(nodeUrl(serverId, '/api/workbench/stage-views'))).then((res) => {
      if (!res || res.version !== 1 || !res.windows || typeof res.windows !== 'object') return null;
      const snap = { instanceId: res.instanceId || null, windows: { ...res.windows } };
      serverStageViews.set(serverId, snap);
      return snap;
    }).catch((error) => {
      if (isStageViewsUnsupportedError(error)) stageViewsUnsupported.add(serverId);
      return null;
    }).finally(() => {
      stageViewFetchPromises.delete(serverId);
    });
    stageViewFetchPromises.set(serverId, req);
    return req;
  }
  function scheduleSaveStageView(view, stageView) {
    if (!view?.serverId || !view?.windowId || !stageViewsSupported(view.serverId)) return;
    const clean = normalizeStageViewSnapshot(stageView);
    if (!clean) return;
    const key = view.serverId + '\u0000' + view.windowId;
    const existingPending = pendingStageViewSaves.get(key);
    if (existingPending) global.clearTimeout(existingPending.timer);
    const body = {
      instanceId: view.instanceId,
      ...clean,
      ...windowMetaFor(view.serverId, view.sessionId, view.windowId),
    };
    const cached = serverStageViews.get(view.serverId);
    if (cached) {
      cached.instanceId = view.instanceId || cached.instanceId;
      cached.windows[view.windowId] = body;
    } else {
      serverStageViews.set(view.serverId, { instanceId: view.instanceId || null, windows: { [view.windowId]: body } });
    }
    const timer = global.setTimeout(() => {
      pendingStageViewSaves.delete(key);
      Promise.resolve(global.Api.put(nodeUrl(view.serverId, '/api/workbench/stage-views/' + encodeURIComponent(view.windowId)), body))
        .catch((error) => {
          if (isStageViewsUnsupportedError(error)) stageViewsUnsupported.add(view.serverId);
        });
    }, 150);
    pendingStageViewSaves.set(key, { timer, serverId: view.serverId, windowId: view.windowId, body });
  }
  function flushPendingStageViewSaves({ keepalive = false } = {}) {
    if (!pendingStageViewSaves.size) return;
    for (const [key, item] of [...pendingStageViewSaves.entries()]) {
      global.clearTimeout(item.timer);
      pendingStageViewSaves.delete(key);
      if (!stageViewsSupported(item.serverId)) continue;
      const url = nodeUrl(item.serverId, '/api/workbench/stage-views/' + encodeURIComponent(item.windowId));
      if (keepalive && typeof global.fetch === 'function') {
        global.fetch(url, {
          method: 'PUT',
          keepalive: true,
          headers: { 'Content-Type': 'application/json', ...(global.Auth?.headers?.() || {}) },
          body: JSON.stringify(item.body),
        }).catch(() => {});
      } else {
        Promise.resolve(global.Api.put(url, item.body)).catch(() => {});
      }
    }
  }
  async function hydrateStageViewFromServer(owner, view) {
    if (!view?.windowId || !stageViewsSupported(view.serverId)) return;
    const snap = await ensureServerStageViews(view.serverId);
    if (!snap || (snap.instanceId && snap.instanceId !== view.instanceId)) return;
    const remoteRaw = snap.windows?.[view.windowId];
    const currentView = store.get(view.id);
    if (!currentView) return;
    const localStage = currentView.stageView || null;
    if (!localStage && remoteRaw) {
      const restored = normalizeStageViewSnapshot(remoteRaw);
      if (!restored || mounted !== owner || !owner.session || owner.session.disposed || owner.stageViewDirty) return;
      if (owner.initialTargetPaneId && restored.stageGroup && !containsStagePane(restored.stageGroup, owner.initialTargetPaneId)) {
        const matched = findStageGroupByPane(restored.stageGroups, owner.initialTargetPaneId);
        if (matched) {
          restored.stageGroup = matched.root;
          restored.activeStageGroupId = matched.id;
        } else {
          restored.stageGroup = { type: 'pane', paneId: owner.initialTargetPaneId };
          delete restored.activeStageGroupId;
        }
      }
      store.update(view.id, (saved) => { saved.stageView = restored; });
      owner.session.applyStageViewPrefs?.(restored);
      const nextSt = owner.session.getStageViewState?.() || restored;
      syncLayoutBtn(owner, nextSt);
      syncSidebarStageMode(owner, nextSt);
    } else if (localStage && !remoteRaw) {
      scheduleSaveStageView(currentView, localStage);
    }
  }
  const onPageHide = () => flushPendingStageViewSaves({ keepalive: true });
  global.addEventListener?.('pagehide', onPageHide);
  let promptingPaneLabel = false;
  let promptingPaneChoice = false;
  function buildStandalonePaneOpts(owner) {
    const stageGrid = owner?.session?.measureStageTargetGrid?.() || null;
    const keepStage = Boolean(owner?.session?._isMobile?.() || global.MobileUI?.isMobile?.());
    return {
      mode: 'standalone',
      ...(keepStage ? { keepStage: true } : {}),
      ...(Number.isInteger(stageGrid?.cols) && stageGrid.cols >= 2 ? { cols: stageGrid.cols } : {}),
      ...(Number.isInteger(stageGrid?.rows) && stageGrid.rows >= 2 ? { rows: stageGrid.rows } : {}),
    };
  }
  async function promptPaneChoice(options = {}) {
    if (promptingPaneChoice) return null;
    promptingPaneChoice = true;
    try {
      const cur = context();
      const openOwner = mounted;
      const openGeneration = generation;
      const openServerId = cur.serverId || 'local';
      const openWindowId = cur.windowId || '';
      const openInstanceId = openOwner?.session?.target?.instanceId || viewNow()?.instanceId || '';
      const targetPane = options.paneId || cur.paneId || null;
      const paneMeta = targetPane ? openOwner?.session?.getPaneMeta?.(targetPane) : null;
      const dockTabs = typeof global.FilePreview?.listDockTabs === 'function'
        ? global.FilePreview.listDockTabs()
        : [];
      const consumedAnchor = openOwner?.session?.consumeInteractiveAnchor?.() || null;
      const fallbackActive = (doc.activeElement && doc.activeElement !== doc.body && doc.activeElement !== doc.documentElement)
        ? doc.activeElement
        : null;
      const choice = await openPanePicker(global, {
        title: options.title || '新建 / 分窗',
        mode: options.mode || undefined,
        anchorEl: options.anchorEl || consumedAnchor || fallbackActive,
        defaultDirection: options.defaultDirection || 'horizontal',
        defaultKind: options.defaultKind || 'terminal',
        allowStandalone: Boolean(options.allowStandalone),
        hidePlacement: Boolean(options.hidePlacement),
        hideAgents: Boolean(options.hideAgents || options.mode === 'switch'),
        serverId: openServerId,
        paneId: targetPane,
        cwd: options.cwd || paneMeta?.cwd || cur.cwd || '',
        dockTabs,
        defaultPayload: options.defaultPayload || null,
        maxLabelLen: PANE_LABEL_MAX_LEN,
      });
      const afterCtx = context();
      const afterInst = mounted?.session?.target?.instanceId || viewNow()?.instanceId || '';
      const stillSameContext = mounted === openOwner
        && generation === openGeneration
        && (afterCtx.serverId || 'local') === openServerId
        && (afterCtx.windowId || '') === openWindowId
        && afterInst === openInstanceId;
      if (!stillSameContext) return null;
      if (choice === null) {
        if (!mobile()) mounted?.session?.focus?.();
        return null;
      }
      return choice;
    } finally {
      promptingPaneChoice = false;
    }
  }
  async function promptPaneLabel(explicitLabel, { title = '新建窗格' } = {}) {
    if (explicitLabel !== undefined) {
      return typeof explicitLabel === 'string' ? explicitLabel.trim().slice(0, PANE_LABEL_MAX_LEN) : '';
    }
    if (typeof global.showPrompt !== 'function') return '';
    if (promptingPaneLabel) return null;
    promptingPaneLabel = true;
    try {
      const raw = await global.showPrompt({
        title,
        placeholder: '名称（可留空）',
        value: '',
        confirmText: '确定',
        maxLength: PANE_LABEL_MAX_LEN,
      });
      if (raw === null) {
        if (!mobile()) mounted?.session?.focus?.();
        return null;
      }
      return String(raw).trim().slice(0, PANE_LABEL_MAX_LEN);
    } finally {
      promptingPaneLabel = false;
    }
  }
  function element(tag, className, text) {
    const node = doc.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node;
  }
  function button(text, title, run, className = '') {
    const node = element('button', 'wb-button ' + className, text); node.type = 'button'; node.title = title; node.setAttribute('aria-label', title);
    node.addEventListener('click', () => { try { Promise.resolve(run()).catch(notify); } catch (error) { notify(error); } }); return node;
  }
  const WB_ICON_FALLBACKS = {
    'layout-grid': '<svg class="wb-tool-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    keyboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M10 13h.01M14 13h.01M18 13h.01M8 16h8"/></svg>',
    'keyboard-hide': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="12" rx="2"/><path d="M7 7h.01M11 7h.01M15 7h.01M7 11h.01M17 11h.01M10 11h4M9 19l3 3 3-3"/></svg>',
    ellipsis: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/></svg>',
    'chevron-left': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
  };
  function wbIcon(name, opts) {
    if (global.AnymuxIcons && typeof global.AnymuxIcons.svg === 'function'
      && (!global.AnymuxIcons.has || global.AnymuxIcons.has(name))) {
      return global.AnymuxIcons.svg(name, Object.assign({ size: 20 }, opts || {}));
    }
    return WB_ICON_FALLBACKS[name] || '';
  }
  function glyph(name) {
    if (name === 'more') return wbIcon('ellipsis', { size: 20 });
    const known = global.Blocks?.icon(name); if (known) return known;
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true">'
      + '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/></svg>';
  }
  function ensureWorkbenchInlineStyles() {
    if (!doc?.head || doc.getElementById('wb-notice-controls-style')) return;
    const style = doc.createElement('style');
    style.id = 'wb-notice-controls-style';
    style.textContent = [
      '.wb-notice:not([hidden]){display:flex;align-items:center;justify-content:space-between;gap:8px;}',
      '.wb-notice-text{flex:1 1 auto;min-width:0;}',
      '.wb-notice-close{flex:none;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:0;border-radius:4px;background:transparent;color:inherit;cursor:pointer;font-size:15px;line-height:1;opacity:.72;}',
      '.wb-notice-close:hover{opacity:1;background:var(--workspace-hover,var(--bg-hover));}',
      '.wb-notice-close:focus-visible{outline:2px solid var(--workspace-accent,var(--accent-blue));outline-offset:-1px;}',
      '.wb-upload-input{position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;}',
    ].join('\n');
    doc.head.appendChild(style);
  }
  function clearNotice(owner) {
    if (!owner) return;
    if (owner.noticeTimer != null) {
      global.clearTimeout(owner.noticeTimer);
      owner.noticeTimer = null;
    }
    if (owner.notice) owner.notice.hidden = true;
    if (owner.noticeText) owner.noticeText.textContent = '';
  }
  function notify(error, opts = {}) {
    const isError = error instanceof Error || opts.level === 'error';
    const message = typeof error === 'string' ? error : (error?.message || String(error || '操作失败'));
    if (mounted) {
      if (mounted.noticeTimer != null) {
        global.clearTimeout(mounted.noticeTimer);
        mounted.noticeTimer = null;
      }
      if (mounted.noticeText) mounted.noticeText.textContent = message;
      else mounted.notice.textContent = message;
      mounted.notice.hidden = false;
      mounted.notice.setAttribute('role', isError ? 'alert' : 'status');
      const autoClearMs = opts.persistent ? 0 : (typeof opts.duration === 'number' ? opts.duration : (isError ? 0 : 5000));
      if (autoClearMs > 0) {
        const targetOwner = mounted;
        targetOwner.noticeTimer = global.setTimeout(() => {
          targetOwner.noticeTimer = null;
          clearNotice(targetOwner);
        }, autoClearMs);
      }
    }
    global._showToast?.(message, 3500);
  }
  function showMoveToast(message, isError = false) {
    if (typeof global.showToast === 'function') {
      global.showToast(message, isError ? 'error' : 'info');
      return;
    }
    if (typeof global.Blocks?.ui?.toast === 'function') {
      global.Blocks.ui.toast(message, isError ? { error: true } : undefined);
      return;
    }
    if (typeof global.AppShell?.toast === 'function') {
      global.AppShell.toast(message);
      return;
    }
    if (typeof global._showToast === 'function') {
      global._showToast(message, isError ? 3500 : 2500);
      return;
    }
    notify(message, isError ? { level: 'error' } : {});
  }
  function remapStageGroupLeafIds(node, idMap) {
    if (!node || typeof node !== 'object') return null;
    if (node.type === 'pane') {
      const mapped = idMap.get(node.paneId) || node.paneId;
      return mapped ? { type: 'pane', paneId: mapped } : null;
    }
    if (node.type === 'split' && Array.isArray(node.children)) {
      return {
        ...node,
        children: node.children.map((child) => remapStageGroupLeafIds(child, idMap)).filter(Boolean),
      };
    }
    return null;
  }
  function pruneMovedPanesFromStageView(stageView, movedSet) {
    if (!stageView || typeof stageView !== 'object') return null;
    let nextGroups = Array.isArray(stageView.stageGroups) ? stageView.stageGroups : [];
    for (const pid of movedSet) {
      nextGroups = removePaneFromStageGroups(nextGroups, pid);
    }
    const cleanGroups = serializeStageGroups(nextGroups);
    let nextStageGroup = stageView.stageGroup ? deserializeStageGroup(stageView.stageGroup) : null;
    if (nextStageGroup) {
      for (const pid of movedSet) {
        if (!nextStageGroup) break;
        if (containsStagePane(nextStageGroup, pid)) {
          nextStageGroup = removePaneFromStageGroup(nextStageGroup, pid).root;
        }
      }
    }
    const cleanStageGroup = nextStageGroup ? serializeStageGroup(nextStageGroup) : null;
    const nextActiveGroupId = (typeof stageView.activeStageGroupId === 'string'
      && cleanGroups.some((g) => g.id === stageView.activeStageGroupId))
      ? stageView.activeStageGroupId
      : null;
    return {
      mode: ['tile', 'cockpit', 'deck', 'ribbon', 'workplane'].includes(stageView.mode) ? stageView.mode : 'tile',
      cockpitLayout: ['right', 'left', 'both', 'edge'].includes(stageView.cockpitLayout) ? stageView.cockpitLayout : 'right',
      ribbonWidthPct: [55, 68, 82].includes(Number(stageView.ribbonWidthPct)) ? Number(stageView.ribbonWidthPct) : 68,
      ...(cleanStageGroup ? { stageGroup: cleanStageGroup } : {}),
      ...(cleanGroups.length ? { stageGroups: cleanGroups } : {}),
      ...(nextActiveGroupId ? { activeStageGroupId: nextActiveGroupId } : {}),
    };
  }
  function cancelPendingStageViewSave(serverId, windowId) {
    if (!serverId || !windowId) return;
    const key = serverId + '\u0000' + windowId;
    const pendingItem = pendingStageViewSaves.get(key);
    if (pendingItem) {
      global.clearTimeout(pendingItem.timer);
      pendingStageViewSaves.delete(key);
    }
    const cached = serverStageViews.get(serverId);
    if (cached?.windows && Object.hasOwn(cached.windows, windowId)) {
      delete cached.windows[windowId];
    }
  }
  function context() {
    const session = mounted?.session;
    const target = session?.status === 'live' ? session.context : null;
    // The shell checks this on keydown. The live session already has the confirmed identity.
    const identity = target || viewNow();
    const viewId = target ? mounted.viewId : identity?.id;
    return Object.freeze({ onTerminal: !!mounted, serverId: identity?.serverId || null, viewId: viewId || null,
      instanceId: identity?.instanceId || null, sessionId: identity?.sessionId || null,
      windowId: identity?.windowId || null, paneId: target?.paneId || null, clientId: target?.clientId || null,
      paneTitle: target?.paneTitle || null, paneLabel: target?.label || null,
      target, key: [generation, viewId, target?.instanceId, target?.clientId, target?.sessionId, target?.windowId, target?.paneId, session?.status].join('\u0000'),
      source: target ? Object.freeze({ serverId: target.serverId, paneId: target.paneId }) : null });
  }
  const workspaceApiUrl = (serverId, path) => global.Api.workspaceUrl ? global.Api.workspaceUrl(serverId, path) : nodeUrl(serverId, '/api/workspace' + path);
  const announceFocus = () => {
    const ctx = context();
    const sig = (ctx.onTerminal ? '1' : '0') + '\u0000' + ctx.key;
    if (sig === lastAnnouncedSig) return;
    lastAnnouncedSig = sig;
    lastHeaderTitleSig = ctx.key + '\u0000' + (ctx.paneTitle || '');
    emit('terminal-context-changed', ctx);
    emit('workbench-focus-changed', ctx);
  };
  async function supported(serverId) {
    if (!hasPlugin('control-terminal', serverId)) throw new Error('此服务器未启用原生终端插件');
    const hasShellHealth = typeof global.AppShell?.health === 'function';
    const known = hasShellHealth ? global.AppShell.health(serverId)?.capabilities?.windowStream : null;
    if (known?.available === true && known.protocol === 1) {
      supportedCache.set(serverId, Date.now());
      return true;
    }
    if (hasShellHealth) {
      const cachedAt = supportedCache.get(serverId);
      if (cachedAt && Date.now() - cachedAt < 60_000) return true;
    }
    const capability = await global.Api.get(nodeUrl(serverId, '/api/workbench/window-capability'));
    if (!capability?.available || capability.protocol !== 1) throw new Error('请更新 Node 和正在运行的 tmux。仅替换 tmux 程序不会更新已有服务，请在下一次安全重启 tmux 后启用；当前可使用兼容终端。');
    if (hasShellHealth) supportedCache.set(serverId, Date.now());
    return true;
  }
  async function ensureWindow(viewId) {
    if (pending.has(viewId)) return pending.get(viewId);
    const view = store.get(viewId); if (!view || view.windowId) return view;
    const request = global.Api.post(nodeUrl(view.serverId, '/api/workbench/windows'), {
      instanceId: view.instanceId, sessionId: view.sessionId, requestId: view.requestId, ...view.create,
    }).then((response) => {
      if (response?.requestId && response.requestId !== view.requestId) throw new Error('创建窗口的响应不匹配');
      if (!store.get(viewId)) return null; // A late create remains a normal remote window.
      const saved = store.bind(viewId, { ...response, serverId: view.serverId }); changed(); return saved;
    }).finally(() => pending.delete(viewId));
    pending.set(viewId, request); return request;
  }
  function syncMobileMenuItems(owner) {
    if (!owner?.menu) return;
    const isMob = mobile();
    const isRichActive = Boolean(owner.session?.isActivePaneRich?.());
    for (const item of owner.menu.querySelectorAll('.wb-menu-item')) {
      if (item.dataset.wbRole === 'new-or-split') {
        item.textContent = isMob ? '新建 / 打开…' : '新建 / 分窗…';
      }
      const hideDesktopOnly = item.dataset.wbDesktopOnly === '1' && isMob;
      const hideTerminalOnly = item.dataset.wbTerminalOnly === '1' && isMob && isRichActive;
      item.hidden = Boolean(hideDesktopOnly || hideTerminalOnly);
    }
  }
  function syncMobileToolsVisibility(owner) {
    const isMob = mobile();
    const isRichActive = Boolean(owner?.session?.isActivePaneRich?.());
    if (owner?.tools) owner.tools.hidden = !isMob || isRichActive;
    if (owner?.richBar) {
      owner.richBar.hidden = !isMob || !isRichActive;
      if (!owner.richBar.hidden) owner.syncRichBar?.();
    }
    syncMobileMenuItems(owner);
  }
  async function openMobilePreview(kind, { paneId = null, payload = null, fromPicker = false } = {}) {
    const current = context();
    const targetPane = paneId || current.paneId;
    if (!current.serverId || !targetPane) return null;
    const backStack = global.AnymuxBackStack;
    const suspended = Boolean(backStack && typeof backStack.suspendRecycle === 'function' && typeof backStack.resumeRecycle === 'function');
    if (suspended) backStack.suspendRecycle();
    try {
      if (kind === 'doc') {
        const rawPath = typeof payload?.path === 'string' ? payload.path.trim() : '';
        if (!rawPath || rawPath === '.') {
          if (typeof global.FilePreview?.openMobileDirInDock === 'function') {
            return global.FilePreview.openMobileDirInDock('.', targetPane, { source: { serverId: current.serverId, paneId: targetPane } });
          }
          if (typeof global.FilePreview?.openFile === 'function') {
            return global.FilePreview.openFile('.', targetPane, { source: { serverId: current.serverId, paneId: targetPane } });
          }
          return null;
        }
        let absPath = rawPath;
        let isDirectory = false;
        if (typeof global.Api?.get === 'function') {
          try {
            const qs = '?path=' + encodeURIComponent(rawPath) + '&paneId=' + encodeURIComponent(targetPane);
            const info = await global.Api.get(nodeUrl(current.serverId, '/api/files/info' + qs));
            const resolved = info?.data && typeof info.data === 'object' ? info.data : info;
            if (resolved?.absPath || resolved?.path) absPath = resolved.absPath || resolved.path;
            isDirectory = Boolean(resolved?.isDirectory);
          } catch { /* fall back to rawPath */ }
        }
        if (isDirectory && typeof global.FilePreview?.openMobileDirInDock === 'function') {
          return global.FilePreview.openMobileDirInDock(absPath, targetPane, { source: { serverId: current.serverId, paneId: targetPane } });
        }
        if (typeof global.FilePreview?.openDocked === 'function') {
          const res = await global.FilePreview.openDocked(absPath, targetPane, {
            ...(payload?.fragment ? { fragment: payload.fragment } : {}),
            activate: true,
            revealOverlay: true,
            source: { serverId: current.serverId, paneId: targetPane },
          });
          if (res && res !== 'busy' && res !== 'unavailable') return res;
        }
        if (typeof global.FilePreview?.openFile === 'function') {
          return global.FilePreview.openFile(absPath, targetPane, { source: { serverId: current.serverId, paneId: targetPane } });
        }
        return null;
      }
      if (kind === 'diff') {
        const explicitPath = typeof payload?.path === 'string' ? payload.path.trim() : '';
        if (explicitPath && explicitPath !== '.' && typeof global.BlockHost?.open === 'function') {
          return global.BlockHost.open('git', { path: explicitPath, paneId: targetPane }, { mode: 'dock' });
        }
        return api.openGitPreview({ paneId: targetPane, mode: 'sidebar' });
      }
      if (kind === 'browser') {
        let url = typeof payload?.url === 'string' ? payload.url.trim() : '';
        if (!url && !fromPicker) {
          const choice = await promptPaneChoice({
            title: '打开网页预览',
            defaultKind: 'browser',
            hidePlacement: true,
            hideAgents: true,
            paneId: targetPane,
          });
          if (!choice) return null;
          url = typeof choice.payload?.url === 'string' ? choice.payload.url.trim() : '';
        }
        if (typeof global.BlockHost?.open !== 'function') {
          throw new Error('当前环境未加载网页预览');
        }
        return global.BlockHost.open('browser', { ...(url ? { url } : {}), paneId: targetPane }, { mode: 'dock' });
      }
      return null;
    } finally {
      if (suspended) backStack.resumeRecycle();
    }
  }
  function placeToolbar(owner) {
    const topbar = doc.getElementById('ms-topbar');
    if (topbar) { if (!topbar.classList.contains('terminal-layout')) owner.addedTerminalLayout = true; topbar.classList.add('terminal-layout'); }
    const target = mobile() ? doc.querySelector('.mobile-header') : doc.getElementById('ms-top-actions');
    owner.actions.classList.toggle('wb-actions-mobile', mobile());
    const dest = target || owner.toolbar;
    if (!mobile() && dest && dest.id === 'ms-top-actions') {
      Array.from(dest.children).forEach((child) => {
        if (child !== owner.actions && child.matches('.terminal-header-actions, .workspace-pane-picker, .ms-hoisted-pills')) {
          child.remove();
        }
      });
    }
    if (owner.actions.parentElement !== dest) dest.append(owner.actions);
    owner.toolbar.hidden = !!target;
    owner.root.classList.toggle('wb-mobile', mobile());
    syncMobileToolsVisibility(owner);
    if (!mobile()) { owner.closeDrawer(); owner.primaryStrip?.setSmartKeys?.(null); }
    else owner.refreshSmartKeys?.();
  }
  const isImageUploadFile = (file) => /^image\//i.test(file?.type || '')
    || /\.(?:png|jpe?g|gif|webp|heic|heif|bmp|avif|tiff?)$/i.test(file?.name || '');
  function wakeSessionForUpload(owner, session) {
    if (!session) return;
    if (owner?.hideTimer != null) {
      global.clearTimeout(owner.hideTimer);
      owner.hideTimer = null;
    }
    session.setVisible?.(true);
    session.setActivity?.('active');
    if (session.status === 'disconnected') session.refresh?.();
  }
  function pasteUploadedText(owner, session, text, paneId) {
    const tryOnce = () => {
      if (mounted !== owner || owner.session !== session) return null;
      if (paneId && session.activePaneId && paneId !== session.activePaneId) return null;
      if (paneId && !session.activePaneId && session.status !== 'live') return false;
      const result = paneId
        ? session.paste(text, paneId, { preserveBracketedPaste: true })
        : session.paste(text, undefined, { preserveBracketedPaste: true });
      return result !== false;
    };
    const immediate = tryOnce();
    if (immediate === true) return true;
    if (immediate === null) return false;
    if (session.status === 'disconnected') wakeSessionForUpload(owner, session);
    const shouldWait = session.status === 'connecting'
      || session.status === 'disconnected'
      || (session.status === 'live' && typeof session.canSendInput === 'function' && !session.canSendInput(paneId || session.activePaneId));
    if (!shouldWait) return false;
    return new Promise((resolve) => {
      const deadline = Date.now() + 4500;
      const poll = () => {
        if (mounted !== owner || owner.session !== session || ['exited', 'invalid', 'detached'].includes(session.status)) {
          resolve(false);
          return;
        }
        const res = tryOnce();
        if (res === true) { resolve(true); return; }
        if (res === null || Date.now() >= deadline) { resolve(false); return; }
        global.setTimeout(poll, 60);
      };
      global.setTimeout(poll, 60);
    });
  }
  function installTools(owner) {
    const SCENE_GLYPHS = {
      terminal: 'terminal',
      claude: 'claude',
      codex: 'codex',
      antigravity: 'antigravity',
      gemini: 'gemini',
      opencode: 'opencode',
      agent: 'bot',
      tmux: 'columns-3',
      vim: 'edit',
      lazygit: 'git-branch',
      monitor: 'activity',
      repl: 'repl',
    };
    const renderToolGridIcon = () => wbIcon('layout-grid', { size: 20, className: 'wb-tool-icon' });
    const tools = element('div', 'mobile-terminal-controls wb-mobile-tools');
    tools.setAttribute('role', 'toolbar');
    tools.setAttribute('aria-label', '移动端终端快捷键');
    const upload = element('input', 'wb-upload-input');
    upload.type = 'file';
    upload.multiple = true;
    upload.tabIndex = -1;
    upload.setAttribute('aria-hidden', 'true');
    const drawer = element('div', 'fab-drawer-mount'); drawer.id = 'workbench-key-drawer'; drawer.inert = true;
    let drawerApi;
    let drawerOpen = false;
    const triggerUpload = () => {
      if (mounted !== owner) return;
      if (!hasPlugin('upload', owner.serverId)) { notify('此服务器未启用上传插件'); return; }
      // Keep synchronous inside the trusted click gesture for iOS Safari.
      if (upload.value) {
        try { upload.value = ''; } catch { /* ignore */ }
      }
      upload.click();
    };
    const handleFiles = async (fileList, kind) => {
      const files = Array.from(fileList || []).filter(Boolean);
      if (!files.length || mounted !== owner) return;
      toggleDrawer(false);
      wakeSessionForUpload(owner, owner.session);
      const ctx = context();
      const serverId = ctx.source?.serverId || owner.serverId;
      const paneId = ctx.source?.paneId || owner.session?.activePaneId || owner.session?.context?.paneId || viewNow()?.paneId || null;
      if (!serverId || !hasPlugin('upload', serverId)) {
        notify('此服务器未启用上传插件');
        return;
      }
      const uploadKind = kind || (files.every(isImageUploadFile) ? 'image' : 'file');
      if (global.TerminalUpload?.submit?.(owner.terminal, files, uploadKind, paneId)) return;
      try {
        const uploadedPaths = [];
        for (const file of files) {
          const form = new global.FormData(); form.append('file', file);
          const response = await global.fetch(nodeUrl(serverId, '/api/upload'), { method: 'POST', headers: global.Auth?.headers?.() || {}, body: form });
          if (!response.ok) throw new Error('上传失败');
          const result = await response.json();
          const uploadedPath = typeof result.data?.nativePath === 'string' && result.data.nativePath
            ? result.data.nativePath
            : result.data?.path;
          if (uploadedPath) uploadedPaths.push(uploadedPath);
        }
        if (uploadedPaths.length) {
          const joined = uploadedPaths.join(' ');
          const activeSession = owner.session;
          const pasted = activeSession ? await pasteUploadedText(owner, activeSession, joined, paneId) : false;
          global._copyToClipboard?.(joined);
          if (pasted) {
            notify('已插入并复制路径：' + joined);
          } else {
            notify('路径已复制：' + joined);
          }
        }
      } catch (error) { notify(error); }
    };
    const send = (data, opts) => {
      if (mounted !== owner) return false;
      if (data === '__upload__' || data === '__upload_image__') {
        triggerUpload();
        return true;
      }
      const ok = opts?.raw
        ? owner.session?.send(data, { raw: true })
        : owner.session?.send(data);
      if (!ok) notify('终端尚未连接，按键未发送');
      return Boolean(ok);
    };
    const sendRawSmartKey = (item) => {
      if (!item?.writes?.length) return;
      const modes = owner.session?.getActivePaneModes?.();
      sendSmartKeySequence(
        item.writes,
        (seq) => send(encodeTerminalKeyForModes(seq, modes), { raw: true }),
        global,
      );
    };

    const resolveActivePaneSignal = () => {
      const ctx = context();
      const serverId = ctx.serverId || owner.serverId || null;
      const paneId = ctx.paneId || owner.session?.activePaneId || null;
      const paneKey = (serverId && paneId) ? `${serverId}:${paneId}` : null;
      const meta = paneId ? owner.session?.getPaneMeta?.(paneId) : null;
      const workspace = serverId ? global.AppShell?.workspace?.(serverId) : null;
      const wsPane = workspace?.sessions?.find((item) => item.id === ctx.sessionId)
        ?.windows?.find((item) => item.id === ctx.windowId)
        ?.panes?.find((item) => item.id === paneId) || null;
      const agentInfo = (serverId && paneId) ? global.AgentStatus?.getPane?.(serverId, paneId) : null;
      const modes = paneId ? owner.session?.getActivePaneModes?.(paneId) : owner.session?.getActivePaneModes?.();
      const command = meta?.command || ctx.target?.command || wsPane?.command || '';
      const title = meta?.title || ctx.paneTitle || wsPane?.title || '';
      const paneInMode = Boolean(meta?.paneInMode ?? meta?.inMode ?? wsPane?.paneInMode ?? wsPane?.inMode ?? agentInfo?.paneInMode);
      const isAlternateScreen = Boolean(modes?.isAlternateScreen);
      return { ctx, serverId, paneId, paneKey, agentInfo, command, title, paneInMode, isAlternateScreen };
    };

    const resolveActiveIconKind = (signal, cmd, sceneId) => {
      if (!sceneId || sceneId === 'terminal') return null;
      if (signal?.agentInfo?.agentType) return signal.agentInfo.agentType;
      if (signal?.agentInfo?.appKind) return signal.agentInfo.appKind;
      if (cmd && global.AgentIcons?.detectFromPane) {
        const detected = global.AgentIcons.detectFromPane({ command: cmd, title: signal?.title || '' });
        if (detected?.appKind) return detected.appKind;
      }
      if (cmd && global.AgentIcons?.resolveKind) {
        return global.AgentIcons.resolveKind(cmd, null) || null;
      }
      return null;
    };

    const resolveActiveScene = (overrideCmd = null, fallbackSceneId = null) => {
      const signal = resolveActivePaneSignal();
      const cmd = overrideCmd != null ? overrideCmd : signal.command;
      let sceneId = 'terminal';
      let sceneObj = null;
      if (global.FabScene) {
        const scenes = global.FabScene.loadScenes?.() || [];
        if (typeof global.FabScene.resolveScene === 'function') {
          const resolved = global.FabScene.resolveScene({
            paneKey: signal.paneKey,
            agentInfo: signal.agentInfo,
            command: cmd,
            title: signal.title,
            paneInMode: signal.paneInMode,
            isAlternateScreen: signal.isAlternateScreen,
          }, scenes);
          sceneId = typeof resolved === 'string' ? resolved : (resolved?.sceneId || 'terminal');
        } else if (cmd && typeof global.FabScene.matchScene === 'function') {
          sceneId = global.FabScene.matchScene(cmd, scenes) || 'terminal';
        } else if (fallbackSceneId) {
          sceneId = fallbackSceneId;
        }
        sceneObj = scenes.find((item) => item.id === sceneId) || null;
      } else if (fallbackSceneId) {
        sceneId = fallbackSceneId;
      }
      return { signal, sceneId, sceneObj, activeKind: resolveActiveIconKind(signal, cmd, sceneId) };
    };

    const modStates = { ctrl: 'off', alt: 'off', shift: 'off' };
    const lastModTap = { ctrl: 0, alt: 0, shift: 0 };

    const pasteFromClipboardOrSheet = async () => {
      const fallbackSheet = () => {
        primaryStrip.openPasteSheet((text) => {
          if (!owner.session?.paste(text)) notify('终端尚未连接，内容未发送');
        });
      };
      if (typeof global.navigator.clipboard?.read === 'function' && hasPlugin('upload', owner.serverId)) {
        try {
          const items = await global.navigator.clipboard.read();
          if (Array.isArray(items) && items.length) {
            const images = [];
            let textBlob = null;
            for (const item of items) {
              const imgType = item?.types?.find((t) => /^image\//i.test(t));
              if (imgType) {
                const blob = await item.getType(imgType);
                const ext = imgType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'png';
                images.push(typeof global.File === 'function' ? new global.File([blob], `clipboard.${ext}`, { type: imgType }) : blob);
              } else if (!textBlob && item?.types?.includes('text/plain')) {
                textBlob = await item.getType('text/plain');
              }
            }
            if (images.length) { await handleFiles(images, 'image'); return; }
            if (textBlob) {
              const text = await textBlob.text();
              if (text) {
                if (!owner.session?.paste(text)) notify('终端尚未连接，内容未发送');
                return;
              }
            }
          }
        } catch { /* fall back to readText / paste sheet */ }
      }
      if (!global.navigator.clipboard?.readText) {
        fallbackSheet();
        return;
      }
      try {
        const text = await global.navigator.clipboard.readText();
        if (!text) {
          fallbackSheet();
          return;
        }
        if (!owner.session?.paste(text)) notify('终端尚未连接，内容未发送');
      } catch {
        fallbackSheet();
      }
    };

    const toggleStickyMod = (name, explicitMode = null) => {
      if (explicitMode === 'off' || explicitMode === 'once' || explicitMode === 'locked') {
        owner.session?.setStickyModifier?.(name, explicitMode);
        applyModVisual(name, explicitMode);
        return;
      }
      const now = Date.now();
      const isDoubleTap = now - lastModTap[name] <= STICKY_MODIFIER_DOUBLE_TAP_MS;
      lastModTap[name] = isDoubleTap ? 0 : now;
      if (isDoubleTap) {
        owner.session?.setStickyModifier?.(name, 'locked');
        applyModVisual(name, 'locked');
        return;
      }
      const nextBool = modStates[name] === 'off';
      owner.session?.setStickyModifier?.(name, nextBool);
      applyModVisual(name, nextBool ? 'once' : 'off');
    };

    const primaryStrip = createPrimaryStrip({
      doc,
      globalObj: global,
      previewHost: owner.root,
      pasteSheetHost: owner.root,
      scene: 'terminal',
      getModes: () => owner.session?.getActivePaneModes?.(),
      getStickyModifiers: () => ({ ...modStates }),
      onToggleModifier: (name) => toggleStickyMod(name),
      onConsumeStickyOneShots: () => {
        if (typeof owner.session?.consumeStickyOneShots === 'function') {
          owner.session.consumeStickyOneShots();
        } else {
          for (const k of ['ctrl', 'alt', 'shift']) {
            if (modStates[k] === 'once') {
              owner.session?.setStickyModifier?.(k, false);
              applyModVisual(k, 'off');
            }
          }
        }
      },
      onSend: send,
      onSendSequence: (writes, opts) => sendSmartKeySequence(
        writes,
        (seq) => send(seq, opts?.raw ? { raw: true } : undefined),
        global,
      ),
      onPaste: pasteFromClipboardOrSheet,
      onUpload: triggerUpload,
      onNotify: notify,
    });
    owner.pasteFromClipboardOrSheet = pasteFromClipboardOrSheet;

    const applyModVisual = (name, mode) => {
      modStates[name] = mode;
      primaryStrip.syncStickyModifiers({ modes: modStates });
      drawerApi?.syncStickyModifiers?.({ ...modStates });
    };

    owner.syncStickyModifiers = (state = {}) => {
      if (state.modes) {
        for (const k of ['ctrl', 'alt', 'shift']) applyModVisual(k, state.modes[k] || 'off');
        return;
      }
      if ('ctrl' in state) applyModVisual('ctrl', state.ctrl === 'locked' ? 'locked' : (state.ctrl ? 'once' : 'off'));
      if ('alt' in state) applyModVisual('alt', state.alt === 'locked' ? 'locked' : (state.alt ? 'once' : 'off'));
      if ('shift' in state) applyModVisual('shift', state.shift === 'locked' ? 'locked' : (state.shift ? 'once' : 'off'));
    };

    const trigger = element('button', 'fab-tool');
    trigger.type = 'button';
    trigger.tabIndex = -1;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', drawer.id);
    trigger.setAttribute('aria-label', '打开终端工具');
    const triggerIconSlot = element('span', 'wb-tool-icon-slot');
    triggerIconSlot.setAttribute('aria-hidden', 'true');
    triggerIconSlot.innerHTML = renderToolGridIcon();
    const triggerDot = element('span', 'wb-tool-dot');
    triggerDot.setAttribute('aria-hidden', 'true');
    const triggerGlyph = element('span', 'wb-tool-glyph', 'terminal');
    triggerGlyph.setAttribute('aria-hidden', 'true');
    trigger.append(triggerIconSlot, triggerDot, triggerGlyph);
    trigger.addEventListener('mousedown', (event) => event.preventDefault());

    let lastAutoSceneId = null;
    let lastResolvedPaneKey = null;
    let lastActiveKind = null;

    const applySceneVisuals = (sceneId, sceneObj = null) => {
      const resolvedId = sceneId || 'terminal';
      trigger.dataset.scene = resolvedId;
      trigger.classList.toggle('has-scene', resolvedId !== 'terminal');
      trigger.classList.remove('has-app-icon');
      triggerGlyph.textContent = sceneObj?.icon || SCENE_GLYPHS[resolvedId] || 'terminal';
      triggerIconSlot.innerHTML = renderToolGridIcon();
      primaryStrip.setScene(resolvedId);
    };

    const syncSceneIndicators = (overrideCmd = null, fallbackSceneId = null, { forceDrawerSync = false } = {}) => {
      if (mounted !== owner) return { signal: resolveActivePaneSignal(), sceneId: 'terminal', sceneObj: null, activeKind: null };
      const { signal, sceneId, sceneObj, activeKind } = resolveActiveScene(overrideCmd, fallbackSceneId);
      const paneChanged = signal.paneKey !== lastResolvedPaneKey;
      if (paneChanged) {
        lastResolvedPaneKey = signal.paneKey;
        lastAutoSceneId = null;
        lastActiveKind = null;
      }
      const autoChanged = sceneId !== lastAutoSceneId;
      const kindChanged = activeKind !== lastActiveKind;
      lastAutoSceneId = sceneId;
      lastActiveKind = activeKind;
      if (forceDrawerSync || autoChanged || kindChanged || paneChanged || !drawerOpen) {
        applySceneVisuals(sceneId, sceneObj, activeKind);
        if (drawerApi) {
          drawerApi.setPaneKey?.(signal.paneKey);
          drawerApi.setScene?.(sceneId, { auto: true });
          drawerApi.setActiveAgentKind?.(activeKind);
        }
      }
      return { signal, sceneId, sceneObj, activeKind };
    };

    const refreshSmartKeys = () => {
      if (mounted !== owner || !mobile()) {
        primaryStrip.setSmartKeys(null);
        drawerApi?.setSmartKeys?.(null, sendRawSmartKey);
        return;
      }
      const { signal } = syncSceneIndicators();
      const smartInput = signal.paneInMode
        ? { ...(signal.agentInfo || {}), paneInMode: true }
        : signal.agentInfo;
      const resolved = resolveAgentSmartKeys(smartInput);
      primaryStrip.setSmartKeys(resolved, sendRawSmartKey, { paneKey: signal.paneKey });
      drawerApi?.setSmartKeys?.(resolved, sendRawSmartKey);
    };
    owner.refreshSmartKeys = refreshSmartKeys;
    owner.syncActivePaneScene = (overrideCmd = null) => syncSceneIndicators(overrideCmd);

    let registeredFabOverlayCoord = null;
    const ensureFabOverlayRegistration = () => {
      const coord = global.AnymuxMobileOverlay;
      if (!coord || typeof coord.register !== 'function') return;
      if (registeredFabOverlayCoord === coord) return;
      registeredFabOverlayCoord = coord;
      coord.register('fab-drawer', {
        level: 2,
        isOpen: () => drawerOpen,
        close: () => toggleDrawer(false),
      });
    };

    const toggleDrawer = (open, toggleOpts = {}) => {
      if (mounted && mounted !== owner) return;
      const next = Boolean(open);
      if (next === drawerOpen) return;
      if (next && !hasPlugin('keypad', owner.serverId)) return;
      const restoreTriggerFocus = !next && drawer.contains(doc.activeElement);
      if (next) {
        ensureFabOverlayRegistration();
        if (global.AnymuxMobileOverlay && typeof global.AnymuxMobileOverlay.willOpen === 'function') {
          global.AnymuxMobileOverlay.willOpen('fab-drawer', { level: 2 });
        }
      }
      drawerOpen = next;
      if (open && owner.closeMenu) owner.closeMenu();
      else if (open && owner.menu) owner.menu.open = false;
      if (open) doc.activeElement?.blur?.();
      if (open && !drawerApi && global.FabDrawer) {
        global.FabMigrate?.runOnce();
        const { signal, activeKind } = resolveActiveScene();
        drawerApi = global.FabDrawer.mount(drawer, {
          sendKey: send,
          onUpload: hasPlugin('upload', owner.serverId) ? () => triggerUpload() : null,
          onKeyboard: focusKeyboard,
          onClose: () => toggleDrawer(false),
          paneKey: signal.paneKey,
          agentKind: activeKind,
          getPaneModes: () => owner.session?.getActivePaneModes?.(),
          getStickyModifiers: () => ({ ...modStates }),
          onToggleModifier: (name, mode) => toggleStickyMod(name, mode),
          onScenePinned: () => syncSceneIndicators(null, null, { forceDrawerSync: true }),
          onSceneChange: (manualSceneId) => {
            const scenes = global.FabScene?.loadScenes?.() || [];
            const sceneObj = scenes.find((item) => item.id === manualSceneId) || null;
            applySceneVisuals(manualSceneId, sceneObj);
          },
        });
      }
      if (open && drawerApi) {
        const { signal, sceneId, activeKind } = syncSceneIndicators(null, null, { forceDrawerSync: true });
        drawerApi.setPaneKey?.(signal.paneKey);
        drawerApi.setScene?.(sceneId, { auto: true });
        drawerApi.setActiveAgentKind?.(activeKind);
        drawerApi.syncStickyModifiers?.({ ...modStates });
        const smartInput = signal.paneInMode
          ? { ...(signal.agentInfo || {}), paneInMode: true }
          : signal.agentInfo;
        drawerApi.setSmartKeys?.(resolveAgentSmartKeys(smartInput), sendRawSmartKey);
      }
      drawer.classList.toggle('open', next); drawer.inert = !next;
      drawer.setAttribute('aria-hidden', String(!next));
      trigger.setAttribute('aria-expanded', String(next));
      owner.root.classList.toggle('drawer-pushed', next);
      doc.documentElement.classList.toggle('mobile-tools-open', next);
      doc.querySelectorAll('.mobile-dock').forEach((node) => { node.inert = next; });
      if (next) {
        if (global.AnymuxBackStack && typeof global.AnymuxBackStack.push === 'function') {
          global.AnymuxBackStack.push({
            id: 'fab-drawer',
            level: 2,
            label: '快捷抽屉',
            onBack: (ctx) => {
              toggleDrawer(false, { fromPopstate: Boolean(ctx && ctx.source === 'popstate') });
            },
          });
        }
      } else if (global.AnymuxBackStack && typeof global.AnymuxBackStack.remove === 'function') {
        const removeOpts = {
          fromPopstate: Boolean(toggleOpts && toggleOpts.fromPopstate),
        };
        if (toggleOpts && toggleOpts.syncHistory === false) removeOpts.syncHistory = false;
        global.AnymuxBackStack.remove('fab-drawer', removeOpts);
      }
      if (restoreTriggerFocus) trigger.focus?.({ preventScroll: true });
      global.clearTimeout(owner.fitTimer);
      owner.fitTimer = global.setTimeout(() => { if (mounted === owner) owner.session?.fit(); }, 270);
    };
    function focusKeyboard() {
      if (mounted !== owner) return;
      toggleDrawer(false);
      // Direct synchronous call in the trusted click, required by iOS Safari.
      owner.session?.focus();
    }
    trigger.addEventListener('click', () => toggleDrawer(true));

    const keyboard = element('button', 'mobile-terminal-keyboard');
    keyboard.type = 'button';
    keyboard.tabIndex = -1;
    keyboard.setAttribute('aria-label', '打开键盘输入');
    keyboard.title = '打开键盘输入';
    keyboard.innerHTML = wbIcon('keyboard', { size: 20 });
    keyboard.addEventListener('mousedown', (event) => event.preventDefault());
    keyboard.addEventListener('click', focusKeyboard);

    const dismissKbd = element('button', 'wb-mobile-kbd-dismiss');
    dismissKbd.type = 'button';
    dismissKbd.tabIndex = -1;
    dismissKbd.title = '收起键盘';
    dismissKbd.setAttribute('aria-label', '收起键盘');
    dismissKbd.innerHTML = wbIcon('keyboard-hide', { size: 20 });
    dismissKbd.addEventListener('mousedown', (event) => event.preventDefault());
    dismissKbd.addEventListener('click', () => { doc.activeElement?.blur?.(); });

    tools.append(
      ...(hasPlugin('keypad', owner.serverId) ? [trigger] : []),
      primaryStrip.slotEl,
      keyboard,
      dismissKbd,
    );
    owner.root.append(tools, upload, drawer);
    const sentinel = (event) => {
      if (drawerOpen && isExternalKeyboardInput(event.target, drawer)) toggleDrawer(false);
    };
    doc.addEventListener('focusin', sentinel);
    const onAgentStatusChanged = () => refreshSmartKeys();
    const onPaneCmdChanged = (event) => {
      if (mounted !== owner) return;
      const detail = event?.detail;
      if (!detail?.paneId) return;
      const ctx = context();
      const activeServer = ctx.serverId || owner.serverId;
      const activePane = ctx.paneId || owner.session?.activePaneId;
      if (!activePane || detail.paneId !== activePane) return;
      if (detail.serverId && activeServer && detail.serverId !== activeServer) return;
      const nextCmd = typeof detail.cmd === 'string' ? detail.cmd : null;
      syncSceneIndicators(nextCmd, detail.sceneId || null, { forceDrawerSync: true });
    };
    let lastMobileState = mobile();
    let lastViewportHeightState = null;
    const onMobileViewportChanged = (event) => {
      if (mounted !== owner) return;
      const detail = event?.detail || {};
      const nextMobile = typeof detail.mobile === 'boolean' ? detail.mobile : mobile();
      const nextHeight = typeof detail.viewportHeight === 'number' ? detail.viewportHeight : null;
      const breakpointChanged = nextMobile !== lastMobileState;
      const heightChanged = nextHeight !== null && nextHeight !== lastViewportHeightState;
      lastMobileState = nextMobile;
      if (nextHeight !== null) lastViewportHeightState = nextHeight;
      if (breakpointChanged || heightChanged) {
        placeToolbar(owner);
        owner.session?.syncViewportBreakpoint?.();
      }
      const lift = (detail.mobile && detail.keyboardOpen)
        ? Math.max(0, (Number(detail.expandedHeight) || 0) - (Number(detail.viewportHeight) || 0))
        : 0;
      owner.session?.applyMobileKeyboardLift?.(lift);
      if (breakpointChanged || heightChanged) {
        owner.session?.fit?.(nextMobile ? { resizeSettleMs: 200 } : undefined);
      }
    };
    const onRemoteStageViewUpdated = (event) => {
      const detail = event?.detail || {};
      if (!detail.windowId || !detail.stageView) return;
      const srv = detail.serverId || 'local';
      const restored = normalizeStageViewSnapshot(detail.stageView);
      if (!restored) return;
      const cached = serverStageViews.get(srv);
      if (cached) {
        cached.windows[detail.windowId] = restored;
      } else {
        serverStageViews.set(srv, { instanceId: detail.instanceId || null, windows: { [detail.windowId]: restored } });
      }
      const curView = store.get(owner.viewId);
      if (mounted !== owner || !curView || curView.serverId !== srv || curView.windowId !== detail.windowId) return;
      store.update(curView.id, (saved) => { saved.stageView = restored; });
      const createdId = typeof detail.createdPaneId === 'string' && detail.createdPaneId ? detail.createdPaneId : null;
      if (createdId && owner.session?.panes && !owner.session.panes.has(createdId)) {
        owner.pendingRemoteStageView = { stageView: restored, createdPaneId: createdId, expiresAt: Date.now() + 3000 };
        return;
      }
      owner.pendingRemoteStageView = null;
      owner.session?.applyStageViewPrefs?.(restored);
    };
    const onHashChange = () => toggleDrawer(false, { syncHistory: false });
    global.addEventListener?.('agent-status-changed', onAgentStatusChanged);
    global.addEventListener?.('pane-cmd-changed', onPaneCmdChanged);
    global.addEventListener?.('anymux:mobile-viewport-changed', onMobileViewportChanged);
    global.addEventListener?.('anymux:stage-view-updated', onRemoteStageViewUpdated);
    global.addEventListener?.('hashchange', onHashChange);
    upload.addEventListener('change', () => {
      const picked = Array.from(upload.files || []).filter(Boolean);
      try { upload.value = ''; } catch { /* ignore */ }
      void handleFiles(picked);
    });
    owner.triggerUpload = triggerUpload;
    owner.tools = tools; owner.primaryStrip = primaryStrip; owner.closeDrawer = (opts) => toggleDrawer(false, opts);
    const richBar = element('div', 'wb-mobile-rich-bar');
    richBar.hidden = true;
    const findBackTerminalPaneId = () => {
      const panes = owner.session?.panes;
      if (!panes || typeof panes.get !== 'function') return null;
      if (owner.lastTerminalPaneId && panes.has(owner.lastTerminalPaneId) && !panes.get(owner.lastTerminalPaneId)?.isRich) {
        return owner.lastTerminalPaneId;
      }
      for (const entry of panes.values()) {
        if (!entry.isRich) return entry.paneId;
      }
      return null;
    };
    const richBack = button('终端', '返回终端', () => {
      const targetId = findBackTerminalPaneId();
      if (targetId) owner.session?.selectPane?.(targetId);
    }, 'wb-mobile-rich-back');
    richBack.innerHTML = wbIcon('chevron-left', { size: 18 }) + '<span>终端</span>';
    const richActions = element('div', 'wb-mobile-rich-actions');
    const richSwitch = button('切换', '切换终端与预览', () => owner.session?.toggleMobilePaneDrawer?.(), 'wb-mobile-rich-action');
    const richRevert = button('切回终端', '将当前窗格切回终端', () => {
      const curId = owner.session?.activePaneId || context().paneId;
      if (curId) void api.setPaneKind({ paneId: curId, kind: 'terminal' }).catch(notify);
    }, 'wb-mobile-rich-action');
    richActions.append(richSwitch, richRevert);
    richBar.append(richBack, richActions);
    owner.richBar = richBar;
    owner.syncRichBar = () => {
      const backTermId = findBackTerminalPaneId();
      const paneCount = owner.session?.panes?.size ?? 1;
      richBack.hidden = !backTermId;
      richRevert.hidden = Boolean(backTermId && paneCount > 1);
    };
    owner.root.append(richBar);
    owner.toolsCleanup = () => {
      primaryStrip.destroy();
      global.removeEventListener?.('agent-status-changed', onAgentStatusChanged);
      global.removeEventListener?.('pane-cmd-changed', onPaneCmdChanged);
      global.removeEventListener?.('anymux:mobile-viewport-changed', onMobileViewportChanged);
      global.removeEventListener?.('anymux:stage-view-updated', onRemoteStageViewUpdated);
      global.removeEventListener?.('hashchange', onHashChange);
      owner.session?.applyMobileKeyboardLift?.(0);
      toggleDrawer(false, { syncHistory: false });
      if (registeredFabOverlayCoord && typeof registeredFabOverlayCoord.unregister === 'function') {
        registeredFabOverlayCoord.unregister('fab-drawer');
      }
      registeredFabOverlayCoord = null;
      doc.removeEventListener('focusin', sentinel); drawerApi?.destroy();
    };
  }

  function mountSession(owner, view, tabId) {
    if (!view?.windowId || mounted !== owner || owner.session) return;
    const target = validateWindowTarget({ ...view, clientId: view.clientId + '-' + tabId });
    const pendingKey = view.serverId + '\u0000' + view.windowId;
    const pendingStageView = pendingTargetStageViews.get(pendingKey) || null;
    if (pendingStageView) {
      pendingTargetStageViews.delete(pendingKey);
      if (store.get(view.id)) {
        store.update(view.id, (saved) => { saved.stageView = pendingStageView; });
      }
    }
    const savedStageView = pendingStageView || view.stageView || null;
    const initialPaneId = pendingFocusPane || null;
    owner.initialTargetPaneId = initialPaneId;
    owner.stageViewDirty = false;
    owner.session = new Session(global, { container: owner.terminal, target,
      stageMode: savedStageView?.mode || 'tile',
      cockpitLayout: savedStageView?.cockpitLayout || 'right',
      ribbonWidthPct: savedStageView?.ribbonWidthPct || 68,
      stageGroup: savedStageView?.stageGroup || null,
      stageGroups: savedStageView?.stageGroups || null,
      activeStageGroupId: savedStageView?.activeStageGroupId || null,
      initialPaneId,
      hasSavedStageView: Boolean(savedStageView),
      fontDelta: Number.isFinite(view.fontDelta) ? view.fontDelta : 0,
      fontSize: Number.isFinite(view.fontDelta) ? undefined : view.fontSize,
      onFontDelta: (fontDelta) => {
        if (store.get(view.id)) {
          store.update(view.id, (saved) => {
            saved.fontDelta = fontDelta;
            delete saved.fontSize;
          });
        }
      },
      onStickyModifierChange: (state) => { owner.syncStickyModifiers?.(state); },
      onStickyStateChange: (state) => { owner.syncStickyModifiers?.(state); },
      onMobilePaneClosed: () => {
        if (mounted !== owner) return;
        owner.closeDrawer?.();
      },
      onPaneCount: (count) => {
        if (mounted === owner) {
          if (owner.pendingRemoteStageView) {
            const pend = owner.pendingRemoteStageView;
            if (Date.now() > pend.expiresAt) {
              owner.pendingRemoteStageView = null;
            } else if (!pend.createdPaneId || owner.session?.panes?.has?.(pend.createdPaneId)) {
              owner.pendingRemoteStageView = null;
              owner.session?.applyStageViewPrefs?.(pend.stageView);
            }
          }
          consumePendingFocusPane(owner.session);
          if (owner.layoutBtn) {
            const st = owner.session?.getStageViewState?.();
            owner.layoutBtn.hidden = count < 2 && (!st || st.mode === 'tile');
          }
        }
      },
      onStageViewChange: (st, meta) => {
        if (meta?.persist && st && store.get(view.id)) {
          owner.stageViewDirty = true;
          const nextStageView = {
            mode: ['tile', 'cockpit', 'deck', 'ribbon', 'workplane'].includes(st.mode) ? st.mode : 'tile',
            cockpitLayout: ['right', 'left', 'both', 'edge'].includes(st.cockpitLayout) ? st.cockpitLayout : 'right',
            ribbonWidthPct: [55, 68, 82].includes(Number(st.ribbonWidthPct)) ? Number(st.ribbonWidthPct) : 68,
            ...(st.stageGroup ? { stageGroup: st.stageGroup } : {}),
            ...(st.stageGroups?.length ? { stageGroups: st.stageGroups } : {}),
            ...(st.activeStageGroupId ? { activeStageGroupId: st.activeStageGroupId } : {}),
          };
          store.update(view.id, (saved) => {
            saved.stageView = nextStageView;
          });
          scheduleSaveStageView(store.get(view.id) || view, nextStageView);
        }
        syncLayoutBtn(owner, st);
        syncSidebarStageMode(owner, st);
      },
      onContext: (confirmed) => {
        if (mounted !== owner || !store.get(view.id)) return;
        const saved = store.get(view.id);
        if (saved.sessionId !== confirmed.sessionId || saved.windowId !== confirmed.windowId) { store.follow(view.id, confirmed); changed(); }
        if (confirmed?.paneId && !owner.session?.isActivePaneRich?.()) {
          owner.lastTerminalPaneId = confirmed.paneId;
        }
        consumePendingFocusPane(owner.session, confirmed.paneId);
        announceFocus();
        const ctx = context();
        const titleSig = ctx.key + '\u0000' + (ctx.paneTitle || '');
        if (titleSig !== lastHeaderTitleSig) {
          lastHeaderTitleSig = titleSig;
          emit('workbench-pane-title-changed', ctx);
        }
        owner.refreshSmartKeys?.();
        syncMobileToolsVisibility(owner);
      },
      onAction: (action, detail = {}) => {
        if (mounted !== owner) return;
        const uiInteractive = Boolean(owner.session?.consumeInteractiveAction?.(action)) || Boolean(detail.interactive);
        const consumedAnchor = owner.session?.consumeInteractiveAnchor?.() || null;
        const uiAnchor = detail.anchorEl || consumedAnchor;
        const run = async () => {
          if (action === 'add-pane') {
            let { kind, paneId, label, mode, payload, agent } = detail;
            let resolvedDirection = null;
            if (uiInteractive) {
              const allowStandalone = Boolean(owner.session?.parkedStageSupported);
              const choice = await promptPaneChoice({
                title: mobile() ? '新建 / 打开' : '新建 / 分窗',
                defaultDirection: (mode === 'standalone' || mobile()) && allowStandalone ? 'standalone' : 'horizontal',
                allowStandalone,
                paneId,
                defaultKind: kind || 'terminal',
                anchorEl: uiAnchor,
              });
              if (!choice) return null;
              if (choice.action === 'promote-dock') {
                return api.promoteDockTab(choice.dockTab, { targetPaneId: paneId, direction: choice.direction });
              }
              kind = choice.kind;
              label = choice.label;
              payload = choice.payload;
              agent = choice.agent || '';
              resolvedDirection = choice.direction;
            }
            if (mobile() && kind && kind !== 'terminal') {
              return openMobilePreview(kind, { paneId, payload, fromPicker: uiInteractive });
            }
            const useStandaloneParked = Boolean(owner.session?.parkedStageSupported)
              && (resolvedDirection === 'standalone' || (!resolvedDirection && mode === 'standalone'));
            if (useStandaloneParked) {
              const parkedOpts = buildStandalonePaneOpts(owner);
              if (kind === 'diff' && (!payload || !payload.path)) {
                return api.openGitPreview({
                  paneId,
                  mode: 'split-right',
                  label,
                  skipPicker: true,
                  paneMode: 'standalone',
                  keepStage: parkedOpts.keepStage,
                  cols: parkedOpts.cols,
                  rows: parkedOpts.rows,
                });
              }
              if (kind && kind !== 'terminal') {
                return api.splitRich({ direction: 'horizontal', paneId, kind, payload, label, skipPicker: true, ...parkedOpts });
              }
              return api.split('horizontal', paneId, { label, ...(agent ? { agent } : {}), skipPicker: true, ...parkedOpts });
            }
            let direction = resolvedDirection === 'vertical' || resolvedDirection === 'horizontal' ? resolvedDirection : null;
            if (!direction) {
              const targetId = paneId || context().paneId;
              const size = targetId ? (owner.session?.getPaneLayoutSize?.(targetId) || owner.session?.getPaneMeta?.(targetId)) : null;
              const preferVertical = Boolean(
                size
                && Number(size.width) > 0
                && Number(size.width) < NARROW_SPLIT_COLS_THRESHOLD
                && Number(size.height) >= NARROW_SPLIT_MIN_ROWS,
              );
              direction = preferVertical ? 'vertical' : 'horizontal';
            }
            if (kind === 'diff' && (!payload || !payload.path)) {
              return api.openGitPreview({ paneId, mode: direction === 'vertical' ? 'split-down' : 'split-right', label, skipPicker: true });
            }
            if (kind && kind !== 'terminal') {
              return api.splitRich({ direction, paneId, kind, payload, label, skipPicker: true });
            }
            return api.split(direction, paneId, { label, ...(agent ? { agent } : {}), skipPicker: true });
          }
          if (action === 'split') {
            return api.split(detail.direction || 'horizontal', detail.paneId, {
              label: detail.label,
              interactive: uiInteractive,
              anchorEl: uiAnchor,
              skipPicker: detail.skipPicker,
              allowStandalone: detail.allowStandalone,
              cwd: detail.cwd,
              command: detail.command,
              agent: detail.agent,
              onBeforeRequest: () => owner.session?.recordStageSplitIntent?.(detail.direction === 'vertical' ? 'bottom' : 'right', detail.paneId),
            });
          }
          if (action === 'split-rich') {
            return api.splitRich({
              ...detail,
              onBeforeRequest: () => owner.session?.recordStageSplitIntent?.(detail.direction === 'vertical' ? 'bottom' : 'right', detail.paneId),
            });
          }
          if (action === 'open-in-pane') {
            const targetPane = detail.paneId || context().paneId;
            const direction = detail.direction === 'vertical' ? 'vertical' : 'horizontal';
            return api.splitRich({
              direction,
              paneId: targetPane,
              kind: detail.kind,
              payload: detail.payload,
              label: detail.label || '',
              skipPicker: true,
              onBeforeRequest: () => owner.session?.recordStageSplitIntent?.(direction === 'vertical' ? 'bottom' : 'right', targetPane),
            });
          }
          if (action === 'split-terminal') {
            const targetPane = detail.paneId || context().paneId;
            const direction = detail.direction === 'vertical' ? 'vertical' : 'horizontal';
            return api.split(direction, targetPane, {
              label: detail.label || '',
              cwd: detail.cwd,
              command: detail.command,
              skipPicker: true,
              onBeforeRequest: () => owner.session?.recordStageSplitIntent?.(direction === 'vertical' ? 'bottom' : 'right', targetPane),
            });
          }
          if (action === 'switch-pane-kind') {
            const targetPane = detail.paneId || context().paneId;
            const choice = await promptPaneChoice({
              title: '切换窗格类型',
              mode: 'switch',
              hidePlacement: true,
              hideAgents: true,
              anchorEl: uiAnchor,
              defaultKind: detail.currentKind || 'terminal',
              paneId: targetPane,
              defaultPayload: detail.defaultPayload || null,
            });
            if (!choice || choice.action === 'promote-dock') return null;
            return api.setPaneKind({
              paneId: targetPane,
              kind: choice.kind,
              payload: choice.kind === 'terminal' ? '' : (choice.payload || ''),
              ...(choice.label ? { label: choice.label } : {}),
            });
          }
          if (action === 'set-pane-kind') return api.setPaneKind(detail);
          if (action === 'set-pane-payload') return api.setPaneKind({ paneId: detail.paneId, payload: detail.payload });
          if (action === 'mobile-open-preview') return openMobilePreview(detail.kind, detail);
          if (action === 'promote-dock-tab') return api.promoteDockTab(detail.dockDrag || detail, { targetPaneId: detail.targetPaneId, zone: detail.zone, direction: detail.direction });
          if (action === 'reclaim-dock') return api.reclaimPaneToDock(detail.paneId);
          if (action === 'close-pane') {
            if (mobile()) {
              const ok = typeof global.showConfirm === 'function'
                ? await global.showConfirm({ title: '关闭当前窗格？', message: '将终止此窗格中的进程并关闭窗格。', confirmText: '关闭窗格', danger: true })
                : (typeof global.Blocks?.ui?.confirmAction === 'function'
                  ? await global.Blocks.ui.confirmAction({ title: '关闭当前窗格？', message: '将终止此窗格中的进程并关闭窗格。', confirmLabel: '关闭窗格', danger: true })
                  : true);
              if (!ok) return;
            }
            return api.closePane(detail.paneId);
          }
          if (action === 'break-pane') return api.breakPane(detail.paneId);
          if (action === 'clear-pane') return api.clearPane(detail.paneId);
          if (action === 'respawn-pane') return api.respawnPane(detail.paneId);
          if (action === 'open-git-preview') {
            const splitDir = (detail.mode === 'split-right' || detail.mode === 'split-down' || detail.split === 'split-right' || detail.split === 'split-down')
              ? ((detail.mode === 'split-down' || detail.split === 'split-down') ? 'bottom' : 'right')
              : null;
            return api.openGitPreview({
              ...detail,
              ...(splitDir ? { onBeforeRequest: () => owner.session?.recordStageSplitIntent?.(splitDir, detail.paneId) } : {}),
            });
          }
          if (action === 'rename-pane') return api.renamePane(detail.paneId, detail.label);
          if (action === 'equalize') return api.equalizeLayout(detail.layout || 'tiled');
          if (action === 'swap-panes') return api.swapPanes(detail.paneId, detail.targetPaneId);
          if (action === 'move-to-window') return api.movePanesToTarget(detail).catch(() => null);
          if (action === 'history') return api.openHistory(detail.paneId);
          if (action === 'close-window') {
            if (mobile()) {
              const ok = typeof global.showConfirm === 'function'
                ? await global.showConfirm({ title: '关闭当前窗口？', message: '关闭最后一个窗格将同时关闭此窗口及其中的进程。', confirmText: '关闭窗口', danger: true })
                : (typeof global.Blocks?.ui?.confirmAction === 'function'
                  ? await global.Blocks.ui.confirmAction({ title: '关闭当前窗口？', message: '关闭最后一个窗格将同时关闭此窗口及其中的进程。', confirmLabel: '关闭窗口', danger: true })
                  : true);
              if (!ok) return;
            }
            const closingView = viewNow() || view;
            await global.Api.del(workspaceApiUrl(owner.serverId, '/windows/' + encodeURIComponent(closingView.windowId)));
            global.FilePreview?.forgetWindow?.(owner.serverId, closingView.windowId, closingView.instanceId);
            api.closeView(closingView.id);
            await global.MsApp?.refreshWorkspace?.(owner.serverId);
            const target = global.AppShell?.resolveDefaultTarget?.(owner.serverId)
              || { name: 'terminal', params: { serverId: owner.serverId } };
            global.Router.go(target, { replace: true });
          }
        };
        return run().catch(notify);
      },
      onState: ({ status, message, reason }) => {
        if (mounted !== owner) {
          if (warmCache.get(owner.viewId) === owner && status !== 'live') {
            warmCache.delete(owner.viewId);
            disposeOwner(owner);
          }
          return;
        }
        owner.root.dataset.status = status; owner.message.hidden = status === 'live';
        owner.message.textContent = message || ({ connecting: '正在连接工作台…', disconnected: '连接已断开，正在重连…', invalid: '无法连接此窗口', exited: '终端会话已结束' }[status] || '');
        const reconnectStalled = status === 'disconnected'
          && Boolean(owner.session && !owner.session.retryTimer && !owner.session.ws && owner.session.attempt > 10);
        const showStatusCard = status === 'detached' || reconnectStalled;
        owner.message.classList.toggle('terminal-status-notice', showStatusCard);
        owner.message.classList.toggle('is-prominent', showStatusCard);
        owner.message.classList.remove('is-collapsed');
        owner.message.setAttribute('role', showStatusCard ? 'alert' : 'status');
        if (showStatusCard) {
          const isDetached = status === 'detached';
          const takenOver = isDetached && (reason === 'taken_over' || reason === 'detached');
          const detailText = isDetached ? owner.message.textContent : (message || '自动重连已暂停，请检查网络后重试');
          const card = element('div', 'terminal-status-card');
          const iconWrap = element('div', 'terminal-status-icon');
          iconWrap.innerHTML = isDetached
            ? '<svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M11 18h2"/></svg>'
            : '<svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg>';
          const main = element('div', 'terminal-status-main');
          const copy = element('div', 'terminal-status-copy');
          const titleEl = element('strong', '', isDetached ? (takenOver ? '会话已被其他端接管' : '此窗口已暂停') : '连接已断开');
          titleEl.addEventListener('click', () => {
            if (!owner.message.classList.contains('is-collapsed')) return;
            owner.message.classList.remove('is-collapsed');
            owner.message.setAttribute('role', 'alert');
          });
          copy.append(titleEl, element('span', '', detailText));
          const actions = element('div', 'terminal-status-actions');
          const resume = button(
            isDetached ? (takenOver ? '重新接管' : '重新连接') : '立即重连',
            isDetached ? '在此窗口恢复终端连接' : '立即重试连接工作台',
            () => {
              if (mounted === owner && (owner.session?.status === 'detached' || owner.session?.status === 'disconnected')) {
                owner.session.refresh();
              }
            },
            'terminal-status-primary',
          );
          actions.append(resume);
          main.append(copy, actions);
          const minimize = button('', '最小化查看最后画面', () => {
            if (mounted !== owner || (owner.session?.status !== 'detached' && owner.session?.status !== 'disconnected')) return;
            owner.message.classList.add('is-collapsed'); owner.message.setAttribute('role', 'status');
            resume.focus({ preventScroll: true });
          }, 'terminal-status-secondary is-minimize');
          minimize.innerHTML = '<svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg>';
          card.append(iconWrap, main, minimize);
          owner.message.replaceChildren(card);
        }
        announceFocus();
        if (status === 'exited' && reason === 'window_closed' && global.MsApp && global.Router) {
          const closedView = viewNow() || view;
          const closedWinId = closedView?.windowId || view?.windowId || null;
          if (closedWinId && movingSourceWindows.has(owner.serverId + '\u0000' + closedWinId)) {
            return;
          }
          const routeBefore = global.Router.current();
          if (closedView) {
            global.FilePreview?.forgetWindow?.(owner.serverId, closedView.windowId, closedView.instanceId);
            api.closeView(closedView.id);
          }
          Promise.resolve(global.MsApp.refreshWorkspace?.(owner.serverId)).finally(() => {
            if (routeBefore && !global.Router.isSame?.(global.Router.current(), routeBefore)) return;
            const target = global.AppShell?.resolveDefaultTarget?.(owner.serverId)
              || { name: 'terminal', params: { serverId: owner.serverId } };
            if (global.Router.isSame?.(global.Router.current(), target)) return;
            global.Router.go(target, { replace: true });
          });
        }
      },
    });
    // A pasted image (or a dropped file) goes to this window's machine; its path is pasted.
    const session = owner.session;
    const initialStageState = session.getStageViewState?.() || (savedStageView ? { mode: savedStageView.mode } : { mode: session.stageMode || 'tile' });
    syncLayoutBtn(owner, initialStageState);
    syncSidebarStageMode(owner, initialStageState);
    hydrateStageViewFromServer(owner, view).catch(() => {});
    owner.uploadCleanup = global.TerminalUpload?.install(owner.terminal, {
      serverId: () => (hasPlugin('upload', owner.serverId) ? owner.serverId : null),
      resolvePaneId: (event) => event.target?.closest?.('.seam-pane')?.dataset.paneId || session.activePaneId,
      isCurrent: (paneId) => mounted === owner && owner.session === session && (!paneId || !session.activePaneId || paneId === session.activePaneId),
      paste: (text, paneId) => pasteUploadedText(owner, session, text, paneId),
      copy: (text) => session.copy(text),
      notify: (message, duration) => global._showToast?.(message, duration),
    });
    owner.session.ready.then(() => {
      if (mounted !== owner) return;
      announceFocus(); if (!mobile() && (doc.activeElement === doc.body || owner.root.contains(doc.activeElement))) owner.session.focus();
    }).catch((error) => { if (mounted === owner) notify(error); });
  }

  function bindOwnerEvents(owner) {
    if (owner.eventsBound) return;
    owner.eventsBound = true;
    doc.addEventListener('pointerdown', owner.dismissMenu, true);
    doc.addEventListener('keydown', owner.dismissMenu);
    doc.addEventListener('pointerdown', owner.onInteraction, true);
    doc.addEventListener('keydown', owner.onInteraction, true);
    global.addEventListener('resize', owner.resize);
    global.visualViewport?.addEventListener?.('resize', owner.resize);
    global.addEventListener('online', owner.onOnline);
    global.addEventListener('pageshow', owner.onPageShow);
    global.addEventListener('blur', owner.onBlur);
    global.addEventListener('focus', owner.onFocus);
    doc.addEventListener('visibilitychange', owner.visibility);
    doc.addEventListener('anymux-native-activity', owner.onNativeActivity);
  }
  function unbindOwnerEvents(owner) {
    if (!owner.eventsBound) return;
    owner.eventsBound = false;
    doc.removeEventListener('pointerdown', owner.dismissMenu, true);
    doc.removeEventListener('keydown', owner.dismissMenu);
    doc.removeEventListener('pointerdown', owner.onInteraction, true);
    doc.removeEventListener('keydown', owner.onInteraction, true);
    global.removeEventListener('resize', owner.resize);
    global.visualViewport?.removeEventListener?.('resize', owner.resize);
    global.removeEventListener('online', owner.onOnline);
    global.removeEventListener('pageshow', owner.onPageShow);
    global.removeEventListener('blur', owner.onBlur);
    global.removeEventListener('focus', owner.onFocus);
    doc.removeEventListener('visibilitychange', owner.visibility);
    doc.removeEventListener('anymux-native-activity', owner.onNativeActivity);
    if (owner.addedTerminalLayout) {
      doc.getElementById('ms-topbar')?.classList.remove('terminal-layout');
      owner.addedTerminalLayout = false;
    }
  }
  function isRetainedStage(node) {
    if (!node || typeof node !== 'object') return false;
    if (mounted?.root === node) return true;
    for (const cached of warmCache.values()) {
      if (cached?.root === node) return true;
    }
    return false;
  }
  function clearNonStageChildren(container) {
    if (!container?.childNodes) return;
    for (const child of [...container.childNodes]) {
      if (!isRetainedStage(child)) child.remove?.();
    }
  }
  function disposeOwner(owner) {
    if (!owner) return;
    if (owner === mounted) closeActivePanePicker(doc, { restoreFocus: false });
    owner.toolsCleanup?.(); owner.uploadCleanup?.(); for (const reader of owner.histories.values()) reader.close();
    global.clearTimeout(owner.fitTimer);
    global.clearTimeout(owner.hideTimer);
    clearNotice(owner);
    global.clearTimeout(owner.passiveTimer);
    unbindOwnerEvents(owner);
    owner.session?.dispose(); owner.actions.remove(); owner.root.remove();
  }
  function peekPendingWindowTransition(windowId) {
    const entry = global.__anymuxPendingWindowTransition;
    if (!entry || !(entry.until > Date.now())) return null;
    if (windowId && entry.windowId && entry.windowId !== windowId) return null;
    return entry;
  }
  function consumePendingWindowTransition(windowId) {
    const entry = peekPendingWindowTransition(windowId);
    if (!entry) return null;
    global.__anymuxPendingWindowTransition = null;
    return entry;
  }
  function parkOwner(owner, { exitTransition = null } = {}) {
    if (!owner) return;
    closeActivePanePicker(doc, { restoreFocus: false });
    owner.closeDrawer?.({ syncHistory: false });
    if (owner.closeMenu) owner.closeMenu({ syncHistory: false });
    else if (owner.menu) owner.menu.open = false;
    global.clearTimeout(owner.fitTimer); owner.fitTimer = null;
    global.clearTimeout(owner.hideTimer); owner.hideTimer = null;
    if (owner.noticeTimer != null) { global.clearTimeout(owner.noticeTimer); owner.noticeTimer = null; }
    global.clearTimeout(owner.passiveTimer); owner.passiveTimer = null;
    unbindOwnerEvents(owner);
    owner.actions.remove();
    if (exitTransition && owner.session?.nativeTerminal && owner.session?.nativeTransitions) {
      owner.session?.setParked?.(true, { exitTransition });
    } else {
      owner.session?.setParked?.(true);
    }
    owner.root.classList.add('is-parked');
    owner.root.hidden = true;
    owner.root.inert = true;
    owner.parkedAt = Date.now();
    warmCache.delete(owner.viewId);
    warmCache.set(owner.viewId, owner);
    while (warmCache.size > maxWarmViews) {
      const oldestKey = warmCache.keys().next().value;
      const oldest = warmCache.get(oldestKey);
      warmCache.delete(oldestKey);
      disposeOwner(oldest);
    }
    evictStaleWarmViews();
    scheduleWarmEvictTimer();
  }
  function evictStaleWarmViews(now = Date.now()) {
    if (!warmCache.size) return;
    const entries = [...warmCache.entries()];
    const hotStartIdx = Math.max(0, entries.length - WARM_HOT_COUNT);
    for (let i = 0; i < entries.length; i++) {
      const [cachedId, cached] = entries[i];
      const ttl = i < hotStartIdx ? WARM_IDLE_EVICT_MS : WARM_HOT_IDLE_EVICT_MS;
      if (ttl > 0 && now - (cached.parkedAt || 0) >= ttl) {
        warmCache.delete(cachedId);
        disposeOwner(cached);
      }
    }
  }
  function scheduleWarmEvictTimer() {
    clearWarmEvictTimer();
    if (!warmCache.size) return;
    const entries = [...warmCache.values()];
    const hotStartIdx = Math.max(0, entries.length - WARM_HOT_COUNT);
    const now = Date.now();
    let nextRemaining = Infinity;
    for (let i = 0; i < entries.length; i++) {
      const ttl = i < hotStartIdx ? WARM_IDLE_EVICT_MS : WARM_HOT_IDLE_EVICT_MS;
      if (ttl <= 0) continue;
      const rem = ttl - (now - (entries[i].parkedAt || 0));
      if (rem < nextRemaining) nextRemaining = rem;
    }
    if (!Number.isFinite(nextRemaining)) return;
    warmEvictTimer = global.setTimeout(() => {
      warmEvictTimer = null;
      evictStaleWarmViews();
      scheduleWarmEvictTimer();
    }, Math.max(50, nextRemaining));
  }
  function clearWarmCache() {
    clearWarmEvictTimer();
    if (!warmCache.size) return;
    for (const cached of warmCache.values()) disposeOwner(cached);
    warmCache.clear();
  }

  const api = {
    list: (serverId) => store.list(serverId), get: (id) => store.get(id), supported,
    isWarm: (id) => Boolean(id && (mounted?.viewId === id || warmCache.has(id))),
    getStageMode(serverId, windowId) {
      if (!serverId) {
        if (!mounted) return null;
        return normalizeStageMode(mounted.session?.getStageViewState?.()?.mode)
          || normalizeStageMode(mounted.session?.stageMode)
          || normalizeStageMode(viewNow()?.stageView?.mode)
          || null;
      }
      if (!windowId) {
        if (mounted?.serverId !== serverId) return null;
        return normalizeStageMode(mounted.session?.getStageViewState?.()?.mode)
          || normalizeStageMode(mounted.session?.stageMode)
          || normalizeStageMode(viewNow()?.stageView?.mode)
          || null;
      }
      const ownerMatches = (owner) => {
        if (!owner || owner.serverId !== serverId) return false;
        const saved = store.get(owner.viewId);
        return (saved?.windowId || owner.session?.target?.windowId) === windowId;
      };
      if (ownerMatches(mounted)) {
        const mode = normalizeStageMode(mounted.session?.getStageViewState?.()?.mode)
          || normalizeStageMode(mounted.session?.stageMode);
        if (mode) return mode;
      }
      for (const cached of warmCache.values()) {
        if (!ownerMatches(cached)) continue;
        const mode = normalizeStageMode(cached.session?.getStageViewState?.()?.mode)
          || normalizeStageMode(cached.session?.stageMode);
        if (mode) return mode;
      }
      const wsInstanceId = global.AppShell?.workspace?.(serverId)?.instanceId
        || global.Store?.getState?.()?.entities?.workspaceByServerId?.[serverId]?.instanceId
        || null;
      const savedViews = store.list(serverId).filter((v) => v.windowId === windowId);
      const preferredView = (wsInstanceId && savedViews.find((v) => v.instanceId === wsInstanceId)) || savedViews[0] || null;
      const savedMode = normalizeStageMode(preferredView?.stageView?.mode);
      if (savedMode) return savedMode;
      const pendingMode = normalizeStageMode(pendingTargetStageViews.get(serverId + '\u0000' + windowId)?.mode);
      if (pendingMode) return pendingMode;
      const cachedServer = serverStageViews.get(serverId);
      const remoteMode = (!wsInstanceId || !cachedServer?.instanceId || cachedServer.instanceId === wsInstanceId)
        ? normalizeStageMode(cachedServer?.windows?.[windowId]?.mode)
        : null;
      return remoteMode || null;
    },
    currentContext: context,
    async focusedContext() {
      const owner = mounted, selected = context();
      if (!owner?.session || !selected.source) throw new Error('原生终端尚未确认当前窗格');
      await owner.session.requestContext();
      if (mounted !== owner) throw new Error('工作台已切换，请重试');
      const fresh = context(); if (!fresh.source) throw new Error('原生终端未能确认当前窗格');
      return Object.freeze({ ...fresh, focusRequestKey: selected.key });
    },
    focusedSession: () => mounted?.session || null,
    open(id, opts) {
      const view = store.get(id);
      if (!view) throw new Error('工作台不存在');
      if (mounted?.viewId !== id) {
        pendingOpenViewId = id;
        pendingFocusPane = null;
      }
      global.Router.go({ name: 'workbench', params: { serverId: view.serverId, viewId: id } }, opts);
    },
    async create(input) {
      input = { ...input, ...(input.target || {}) }; await supported(input.serverId);
      if (input.serverId && input.windowId && !input.stageView) {
        const pendingKey = input.serverId + '\u0000' + input.windowId;
        const pendingStageView = pendingTargetStageViews.get(pendingKey);
        if (pendingStageView) {
          pendingTargetStageViews.delete(pendingKey);
          input = { ...input, stageView: pendingStageView };
        }
      }
      const view = store.create(input); changed();
      if (!view.windowId) await ensureWindow(view.id).catch(notify);
      return store.get(view.id);
    },
    async render(serverId, viewId, { container } = {}) {
      if (!container) throw new Error('缺少工作台容器');
      clearParkIdleTimer();
      if (pendingOpenViewId === viewId) pendingOpenViewId = null;
      if (mounted?.viewId === viewId && mounted.host === container && mounted.root.isConnected) { mounted.session?.fit(); return; }
      const view = store.get(viewId);
      if (!view || view.serverId !== serverId) {
        api.unmount();
        container.replaceChildren(element('div', 'wb-empty', '此浏览器没有保存这个原生工作台。旧版原型布局数据仍保留；请从会话中的现有窗口打开工作台。')); return;
      }
      let switchedDir = null;
      if (mounted) {
        closeActivePanePicker(doc, { restoreFocus: false });
        const prev = mounted;
        mounted = null;
        generation++;
        const sameWindow = prev.serverId === view.serverId
          && prev.session?.target?.instanceId === view.instanceId
          && prev.session?.target?.windowId === view.windowId;
        const canPark = maxWarmViews > 0
          && prev.viewId !== viewId
          && prev.session
          && !prev.session.disposed
          && prev.session.status === 'live'
          && !sameWindow;
        if (!sameWindow && prev.viewId !== viewId) {
          switchedDir = peekPendingWindowTransition(view.windowId)?.dir || 1;
        }
        if (canPark) {
          const useNativeSlide = Boolean(prev.session?.nativeTerminal && prev.session?.nativeTransitions);
          parkOwner(prev, useNativeSlide ? { exitTransition: { dir: switchedDir || 1 } } : undefined);
        } else {
          disposeOwner(prev);
        }
      }
      const cached = warmCache.get(viewId);
      if (cached) {
        warmCache.delete(viewId);
        scheduleWarmEvictTimer();
        const stillMatches = cached.serverId === serverId
          && cached.session
          && !cached.session.disposed
          && cached.session.status === 'live'
          && cached.session.target?.instanceId === view.instanceId
          && cached.session.target?.sessionId === view.sessionId
          && cached.session.target?.windowId === view.windowId;
        if (stillMatches) {
          mounted = cached;
          cached.host = container;
          cached.root.setAttribute('aria-label', view.title);
          cached.root.classList.remove('is-parked');
          cached.root.hidden = false;
          cached.root.inert = false;
          clearNonStageChildren(container);
          if (cached.root.parentNode !== container) container.append(cached.root);
          doc.body.classList.add('terminal-active');
          placeToolbar(cached);
          bindOwnerEvents(cached);
          // Pre-select any pending target pane while still parked so setParked(false, { enterTransition })
          // measures and animates the final stage panes once, instead of colliding the window-slide
          // enter animation with an immediate secondary stage FLIP transition.
          consumePendingFocusPane(cached.session, null, { animate: false, focusNative: false });
          const enterTrans = consumePendingWindowTransition(view.windowId)
            || (switchedDir != null ? { dir: switchedDir } : null);
          if (enterTrans && cached.session?.nativeTerminal && cached.session?.nativeTransitions) {
            cached.session.setParked?.(false, { enterTransition: { dir: enterTrans.dir || 1 } });
          } else {
            cached.session.setParked?.(false);
          }
          if (!doc.hidden) {
            cached.session.setVisible?.(true);
            cached.session.setActivity?.('active');
          }
          const cachedStageState = cached.session.getStageViewState?.() || (view.stageView ? { mode: view.stageView.mode } : { mode: cached.session.stageMode || 'tile' });
          syncLayoutBtn(cached, cachedStageState);
          syncSidebarStageMode(cached, cachedStageState);
          announceFocus();
          if (!mobile() && (doc.activeElement === doc.body || cached.root.contains(doc.activeElement))) {
            cached.session.focus();
          }
          return;
        }
        disposeOwner(cached);
      }
      const owner = { serverId, viewId, host: container, histories: new Map(), session: null, root: element('section', 'wb-stage terminal-view'), eventsBound: false, noticeTimer: null, closeDrawer() {} };
      mounted = owner; const version = generation;
      ensureWorkbenchInlineStyles();
      owner.root.dataset.viewId = viewId; owner.root.setAttribute('aria-label', view.title);
      owner.toolbar = element('header', 'wb-toolbar'); owner.actions = element('div', 'wb-toolbar-actions');
      owner.actions.setAttribute('role', 'toolbar'); owner.actions.setAttribute('aria-label', '原生终端操作');
      const more = element('details', 'wb-workbench-menu'); const summary = element('summary', 'wb-icon-button');
      summary.innerHTML = glyph('more'); summary.setAttribute('aria-label', '更多终端操作');
      summary.setAttribute('aria-haspopup', 'menu');
      summary.setAttribute('aria-expanded', 'false');
      const menu = element('div', 'wb-command-menu');
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', '更多终端操作');
      const MENU_BACK_ID = 'wb-workbench-menu';
      let menuPopClosing = false;
      const closeMenu = ({ fromPopstate = false, syncHistory = true, restoreFocus = false } = {}) => {
        const wasOpen = Boolean(more.open);
        menuPopClosing = fromPopstate;
        more.open = false;
        summary.setAttribute('aria-expanded', 'false');
        if (global.AnymuxBackStack && typeof global.AnymuxBackStack.remove === 'function') {
          const removeOpts = { fromPopstate: Boolean(fromPopstate) };
          if (!syncHistory) removeOpts.syncHistory = false;
          global.AnymuxBackStack.remove(MENU_BACK_ID, removeOpts);
        }
        menuPopClosing = false;
        if (wasOpen && restoreFocus && summary.isConnected) summary.focus({ preventScroll: true });
      };
      owner.closeMenu = closeMenu;
      const command = (label, run, { desktopOnly = false, terminalOnly = false, roleKey = '' } = {}) => {
        const item = button(label, label, () => { closeMenu(); return run(); }, 'wb-menu-item');
        item.setAttribute('role', 'menuitem');
        if (desktopOnly) item.dataset.wbDesktopOnly = '1';
        if (terminalOnly) item.dataset.wbTerminalOnly = '1';
        if (roleKey) item.dataset.wbRole = roleKey;
        return item;
      };
      menu.append(
        command('新建 / 分窗…', () => api.split('horizontal', null, { interactive: true, allowStandalone: Boolean(owner.session?.parkedStageSupported), anchorEl: summary }), { roleKey: 'new-or-split' }),
        command('左右分割', () => api.split('horizontal', null, { interactive: true, anchorEl: summary }), { desktopOnly: true }),
        command('上下分割', () => api.split('vertical', null, { interactive: true, anchorEl: summary }), { desktopOnly: true }),
        command('切换窗格类型…', async () => {
          const cur = context();
          const curMeta = cur.paneId ? owner.session?.getPaneMeta?.(cur.paneId) : null;
          const curKind = curMeta?.kind || 'terminal';
          const choice = await promptPaneChoice({
            title: '切换窗格类型',
            mode: 'switch',
            hidePlacement: true,
            hideAgents: true,
            anchorEl: summary,
            defaultKind: curKind,
            paneId: cur.paneId,
            defaultPayload: curKind !== 'terminal' ? parseTilePayload(curMeta?.payload) : null,
          });
          if (!choice || choice.action === 'promote-dock') return null;
          return api.setPaneKind({
            paneId: cur.paneId,
            kind: choice.kind,
            payload: choice.kind === 'terminal' ? '' : (choice.payload || ''),
            ...(choice.label ? { label: choice.label } : {}),
          });
        }, { desktopOnly: true }),
        command('快速调整布局 (⌘L)', () => global.LayoutPicker?.open?.(), { desktopOnly: true }),
        command('拆分富窗格: 网页', () => api.splitRich({ kind: 'browser' }), { desktopOnly: true }),
        command('拆分富窗格: 文档', () => api.splitRich({ kind: 'doc' }), { desktopOnly: true }),
        command('拆分富窗格: Git 变更', () => api.splitRich({ kind: 'diff' }), { desktopOnly: true }),
        command('拆分富窗格: 端口服务', () => api.splitRich({ kind: 'ports' }), { desktopOnly: true }),
        command('拆分富窗格: 工作树', () => api.splitRich({ kind: 'worktrees' }), { desktopOnly: true }),
        command('拆分富窗格: 会话归档', () => api.splitRich({ kind: 'sessions' }), { desktopOnly: true }),
        command('拆分富窗格: 自动化任务', () => api.splitRich({ kind: 'automations' }), { desktopOnly: true }),
        command('打开 Git 预览', () => api.openGitPreview({ mode: 'sidebar' }), { desktopOnly: true }),
        command('重新连接', () => owner.session?.refresh()),
        ...(hasPlugin('upload', serverId) ? [command('上传图片 / 文件', () => owner.triggerUpload?.())] : []),
        command('粘贴', async () => {
          if (mobile() && typeof owner.pasteFromClipboardOrSheet === 'function') {
            return owner.pasteFromClipboardOrSheet();
          }
          const selected = context(); const text = await global.navigator.clipboard.readText();
          if (context().key !== selected.key) throw new Error('原生焦点已变化，请重新粘贴');
          if (!owner.session?.paste(text)) throw new Error('终端尚未连接，内容未发送');
        }, { terminalOnly: true }),
        command('查找内容', () => owner.session?.openSearch?.(), { terminalOnly: true }),
        command('更多历史', () => api.openHistory(), { terminalOnly: true }),
        command('重置窗格', () => api.respawnPane(), { terminalOnly: true }),
        command('减小字号', () => owner.session?.setFontSize(owner.session.fontSize - 1), { terminalOnly: true }),
        command('增大字号', () => owner.session?.setFontSize(owner.session.fontSize + 1), { terminalOnly: true }),
        command('重命名工作台', () => api.renameView(viewId), { desktopOnly: true }),
        command('关闭本地工作台', () => {
          const closing = viewNow() || view;
          global.MsApp?.allowLegacyTerminal?.(serverId, closing?.sessionId, closing?.windowId);
          api.closeView(viewId);
          global.Router.go({ name: 'terminal', params: { serverId } });
        }, { desktopOnly: true }));
      const getMenuItems = () => Array.from(menu.querySelectorAll('.wb-menu-item:not([disabled]):not([hidden])'));
      more.addEventListener('toggle', () => {
        summary.setAttribute('aria-expanded', String(more.open));
        if (more.open) {
          syncMobileMenuItems(owner);
          if (mobile() && global.AnymuxBackStack && typeof global.AnymuxBackStack.push === 'function') {
            global.AnymuxBackStack.push({
              id: MENU_BACK_ID,
              level: 3,
              label: '更多终端操作',
              onBack: (ctx) => {
                closeMenu({ fromPopstate: Boolean(ctx && ctx.source === 'popstate') });
              },
            });
          }
          if (doc.activeElement === summary) {
            getMenuItems()[0]?.focus({ preventScroll: true });
          }
        } else if (global.AnymuxBackStack && typeof global.AnymuxBackStack.remove === 'function') {
          global.AnymuxBackStack.remove(MENU_BACK_ID, { fromPopstate: menuPopClosing });
        }
      });
      more.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && more.open) {
          event.preventDefault();
          event.stopPropagation();
          closeMenu({ restoreFocus: true });
          return;
        }
        if (!more.open) {
          if (event.target === summary && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            event.stopPropagation();
            more.open = true;
            const items = getMenuItems();
            const target = event.key === 'ArrowUp' ? items[items.length - 1] : items[0];
            target?.focus({ preventScroll: true });
          }
          return;
        }
        const items = getMenuItems();
        if (!items.length) return;
        const idx = items.indexOf(doc.activeElement);
        let next = -1;
        if (event.key === 'ArrowDown') next = idx < 0 ? 0 : (idx + 1) % items.length;
        else if (event.key === 'ArrowUp') next = idx < 0 ? items.length - 1 : (idx - 1 + items.length) % items.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = items.length - 1;
        else return;
        event.preventDefault();
        event.stopPropagation();
        items[next]?.focus({ preventScroll: true });
      });
      const quickIconBtn = (id, title, svg, run) => {
        const node = element('button', 'wb-icon-button wb-quick-action');
        node.type = 'button';
        node.dataset.wbQuick = id;
        node.title = title;
        node.setAttribute('aria-label', title);
        node.innerHTML = svg;
        node.addEventListener('mousedown', (event) => event.preventDefault());
        node.addEventListener('click', () => {
          try { Promise.resolve(run()).catch(notify); } catch (error) { notify(error); }
        });
        return node;
      };
      const quickLayout = quickIconBtn('layout', '视图 · 平铺 (⌘L)', STAGE_MODE_ICONS.tile, () => global.LayoutPicker?.toggle?.(quickLayout));
      quickLayout.hidden = true;
      quickLayout.setAttribute('aria-haspopup', 'dialog');
      quickLayout.setAttribute('aria-expanded', 'false');
      owner.layoutBtn = quickLayout;
      const quickFiles = quickIconBtn('files', '浏览文件', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9H3Z"/></svg>', () => {
        const cur = context();
        const paneId = cur.paneId || view?.paneId;
        if (!paneId || !global.FilePreview) return;
        const source = cur.source || { serverId, paneId };
        if (mobile() && typeof global.FilePreview.openMobileDirInDock === 'function') {
          return global.FilePreview.openMobileDirInDock('.', paneId, { source });
        }
        if (typeof global.FilePreview.openFile === 'function') {
          return global.FilePreview.openFile('.', paneId, { source });
        }
      });
      more.append(summary, menu); owner.menu = more; owner.actions.append(quickLayout, quickFiles, more); owner.toolbar.append(owner.actions);
      owner.dismissMenu = (event) => {
        if (!more.open) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closeMenu({ restoreFocus: true });
          return;
        }
        if (event.type === 'pointerdown' && !more.contains(event.target)) {
          closeMenu();
        }
      };
      owner.notice = element('p', 'wb-notice'); owner.notice.hidden = true; owner.notice.setAttribute('role', 'status');
      owner.noticeText = element('span', 'wb-notice-text');
      const noticeClose = element('button', 'wb-notice-close', '×');
      noticeClose.type = 'button';
      noticeClose.setAttribute('aria-label', '关闭提示');
      noticeClose.title = '关闭提示';
      noticeClose.addEventListener('click', () => clearNotice(owner));
      owner.notice.append(owner.noticeText, noticeClose);
      owner.terminal = element('div', 'wb-window-terminal');
      owner.message = element('div', 'wb-window-message', '正在准备原生终端…'); owner.message.setAttribute('role', 'status');
      owner.root.append(owner.toolbar, owner.notice, owner.terminal, owner.message); installTools(owner);
      clearNonStageChildren(container); container.append(owner.root); doc.body.classList.add('terminal-active'); placeToolbar(owner);
      owner.resize = () => {
        if (mounted !== owner) return;
        global.MobileUI?.syncViewport?.();
        placeToolbar(owner);
        owner.session?.syncViewportBreakpoint?.();
        owner.session?.fit(mobile() ? { resizeSettleMs: 200 } : undefined);
      };
      owner.onOnline = () => {
        if (mounted !== owner || doc.hidden) return;
        owner.session?.recoverConnection?.({ forceImmediate: true });
      };
      owner.onPageShow = (event) => {
        if (mounted !== owner || doc.hidden) return;
        owner.session?.setVisible?.(true);
        owner.session?.recoverConnection?.({ forceImmediate: Boolean(event?.persisted) });
      };
      const clearPassiveTimer = () => {
        if (owner.passiveTimer != null) {
          global.clearTimeout(owner.passiveTimer);
          owner.passiveTimer = null;
        }
      };
      const schedulePassive = (delayMs = PASSIVE_BLUR_DELAY_MS) => {
        clearPassiveTimer();
        if (delayMs <= 0) {
          owner.session?.setActivity?.('passive');
          return;
        }
        owner.passiveTimer = global.setTimeout(() => {
          owner.passiveTimer = null;
          if (mounted === owner) owner.session?.setActivity?.('passive');
        }, delayMs);
      };
      const markActive = () => {
        if (mounted !== owner || doc.hidden) return;
        clearPassiveTimer();
        if (owner.hideTimer != null) {
          global.clearTimeout(owner.hideTimer);
          owner.hideTimer = null;
        }
        owner.session?.setVisible?.(true);
        owner.session?.setActivity?.('active');
        owner.session?.recoverConnection?.();
      };
      owner.onFocus = () => markActive();
      owner.onInteraction = () => markActive();
      owner.onBlur = () => {
        if (mounted !== owner || doc.hidden || mobile()) return;
        schedulePassive(PASSIVE_BLUR_DELAY_MS);
      };
      owner.visibility = () => {
        global.clearTimeout(owner.hideTimer);
        if (!doc.hidden) {
          owner.hideTimer = null;
          clearPassiveTimer();
          owner.session?.setVisible?.(true);
          owner.session?.setActivity?.('active');
          owner.session?.recoverConnection?.();
          return;
        }
        // Yield size authority immediately when tab is hidden, while debouncing full
        // stream suspension so brief tab switches keep warm rendering intact.
        clearPassiveTimer();
        owner.session?.setActivity?.('passive');
        owner.hideTimer = global.setTimeout(() => {
          owner.hideTimer = null;
          if (mounted === owner && doc.hidden) {
            owner.session?.setVisible?.(false);
          }
        }, VISIBILITY_HIDE_DELAY_MS);
      };
      owner.onNativeActivity = (event) => {
        if (mounted !== owner) return;
        const detail = event?.detail || {};
        const state = detail.state;
        const immediate = Boolean(detail.immediate);
        if (state === 'active') {
          if (owner.hideTimer != null) {
            global.clearTimeout(owner.hideTimer);
            owner.hideTimer = null;
          }
          clearPassiveTimer();
          owner.session?.setVisible?.(true);
          owner.session?.setActivity?.('active');
          owner.session?.recoverConnection?.();
          return;
        }
        if (state === 'passive') {
          if (mobile()) return;
          schedulePassive(immediate ? 0 : PASSIVE_BLUR_DELAY_MS);
          return;
        }
        if (state === 'hidden') {
          clearPassiveTimer();
          owner.session?.setActivity?.('passive');
          global.clearTimeout(owner.hideTimer);
          if (immediate) {
            owner.hideTimer = null;
            owner.session?.setVisible?.(false);
          } else {
            owner.hideTimer = global.setTimeout(() => {
              owner.hideTimer = null;
              if (mounted === owner) owner.session?.setVisible?.(false);
            }, VISIBILITY_HIDE_DELAY_MS);
          }
        }
      };
      bindOwnerEvents(owner);
      try {
        const [, tabId] = await Promise.all([supported(serverId), tab]);
        if (mounted !== owner || generation !== version) return;
        const bound = view.windowId ? view : await ensureWindow(viewId);
        if (mounted !== owner || generation !== version) return;
        if (!store.persistent) notify('浏览器未允许保存，本次工作台仅在此页面保留。');
        mountSession(owner, bound, tabId);
      } catch (error) {
        if (mounted !== owner || generation !== version) return;
        notify(error); owner.message.hidden = true;
        owner.root.append(button('重新尝试', '重新尝试连接同一个窗口', () => { api.unmount(); return api.render(serverId, viewId, { container }); }),
          button('打开兼容终端', '打开服务器原有终端', () => {
            global.MsApp?.allowLegacyTerminal?.(serverId, view.sessionId, view.windowId);
            global.Router.go({ name: 'terminal', params: { serverId, sessionId: view.sessionId, windowId: view.windowId } });
          }));
      }
    },
    park({ idleMs = PARK_IDLE_MS } = {}) {
      clearParkIdleTimer();
      generation++;
      pendingOpenViewId = null;
      pendingFocusPane = null;
      closeActivePanePicker(doc, { restoreFocus: false });
      generation++;
      lastRenderedStageModeSig = null;
      const prev = mounted;
      mounted = null;
      if (prev) {
        const canPark = maxWarmViews > 0
          && prev.session
          && !prev.session.disposed
          && prev.session.status === 'live';
        if (canPark) parkOwner(prev);
        else disposeOwner(prev);
      }
      doc.body.classList.remove('terminal-active');
      announceFocus();
      if (warmCache.size > 0 && idleMs > 0) {
        parkIdleTimer = global.setTimeout(() => {
          parkIdleTimer = null;
          if (!mounted) clearWarmCache();
        }, idleMs);
      }
    },
    unmount() {
      closeActivePanePicker(doc, { restoreFocus: false });
      flushPendingStageViewSaves({ keepalive: false });
      clearParkIdleTimer();
      generation++; const owner = mounted; mounted = null;
      pendingOpenViewId = null;
      pendingFocusPane = null;
      lastRenderedStageModeSig = null;
      disposeOwner(owner);
      clearWarmCache();
      doc.body.classList.remove('terminal-active');
      announceFocus();
    },
    openPanePicker(options = {}) {
      return promptPaneChoice(options);
    },
    async split(direction = 'horizontal', targetPaneId = null, options = {}) {
      if (!['horizontal', 'vertical'].includes(direction)) throw new Error('无效分割方向');
      const preOwner = mounted;
      const preGeneration = generation;
      const preCtx = context();
      const preServerId = preCtx.serverId || 'local';
      const preWindowId = preCtx.windowId || '';
      const preInstanceId = preOwner?.session?.target?.instanceId || viewNow()?.instanceId || '';
      const shouldPick = options?.interactive === true
        || (options?.label === undefined && !options?.skipPicker && typeof global.showPrompt === 'function');
      let resolvedKind = 'terminal';
      let resolvedDirection = direction;
      let label = '';
      let payload = '';
      let agent = typeof options?.agent === 'string' ? options.agent.trim() : '';
      if (shouldPick) {
        const allowStandalone = options?.allowStandalone ?? Boolean(preOwner?.session?.parkedStageSupported);
        const choice = await promptPaneChoice({
          title: mobile() ? '新建 / 打开' : '新建 / 分窗',
          defaultDirection: (options?.allowStandalone || mobile()) && allowStandalone ? 'standalone' : direction,
          allowStandalone,
          anchorEl: options?.anchorEl || null,
          paneId: targetPaneId,
        });
        if (!choice) return null;
        if (choice.action === 'promote-dock') {
          return api.promoteDockTab(choice.dockTab, {
            targetPaneId,
            direction: choice.direction,
          });
        }
        resolvedKind = choice.kind || 'terminal';
        resolvedDirection = choice.direction || direction;
        label = choice.label || '';
        payload = choice.payload ?? '';
        agent = choice.agent || '';
      } else {
        const prompted = await promptPaneLabel(options?.label, { title: '新建窗格' });
        if (prompted === null) return null;
        label = prompted;
      }
      const afterCtx = context();
      const afterInst = mounted?.session?.target?.instanceId || viewNow()?.instanceId || '';
      if (mounted !== preOwner || generation !== preGeneration
        || (afterCtx.serverId || 'local') !== preServerId
        || (afterCtx.windowId || '') !== preWindowId
        || afterInst !== preInstanceId) {
        return null;
      }
      if (resolvedKind !== 'terminal') {
        if (mobile()) {
          return openMobilePreview(resolvedKind, { paneId: targetPaneId, payload, fromPicker: shouldPick });
        }
        const splitDir = resolvedDirection === 'vertical' ? 'vertical' : 'horizontal';
        const standaloneOpts = resolvedDirection === 'standalone' && mounted?.session?.parkedStageSupported
          ? buildStandalonePaneOpts(mounted)
          : {};
        if (resolvedKind === 'diff' && (!payload || !payload.path)) {
          return api.openGitPreview({
            paneId: targetPaneId,
            mode: splitDir === 'vertical' ? 'split-down' : 'split-right',
            label,
            skipPicker: true,
            paneMode: standaloneOpts.mode || options?.mode,
            keepStage: standaloneOpts.keepStage ?? options?.keepStage,
            cols: standaloneOpts.cols ?? options?.cols,
            rows: standaloneOpts.rows ?? options?.rows,
            onBeforeRequest: resolvedDirection === 'standalone' ? undefined : options?.onBeforeRequest,
          });
        }
        return api.splitRich({
          direction: splitDir,
          paneId: targetPaneId,
          kind: resolvedKind,
          payload,
          label,
          skipPicker: true,
          mode: standaloneOpts.mode || options?.mode,
          keepStage: standaloneOpts.keepStage ?? options?.keepStage,
          cols: standaloneOpts.cols ?? options?.cols,
          rows: standaloneOpts.rows ?? options?.rows,
          cwd: options?.cwd,
          command: options?.command,
          onBeforeRequest: resolvedDirection === 'standalone' ? undefined : options?.onBeforeRequest,
        });
      }
      const selected = await api.focusedContext();
      if (mounted !== preOwner || generation !== preGeneration
        || (selected.serverId || 'local') !== preServerId
        || context().key !== selected.key) {
        throw new Error('工作台焦点已变化，请重新分窗');
      }
      const owner = mounted;
      const standaloneOpts = resolvedDirection === 'standalone' && owner?.session?.parkedStageSupported
        ? buildStandalonePaneOpts(owner)
        : {};
      const effectiveMode = (standaloneOpts.mode || options?.mode) === 'standalone' ? 'standalone' : 'split';
      const shouldFocusNewPane = effectiveMode === 'standalone' || mobile();
      if (resolvedDirection !== 'standalone') options?.onBeforeRequest?.();
      if (shouldFocusNewPane) {
        owner?.session?.recordStageNewPaneIntent?.({ mode: effectiveMode });
      }
      const postDir = resolvedDirection === 'vertical' ? 'vertical' : 'horizontal';
      const path = '/windows/' + encodeURIComponent(selected.windowId) + '/panes';
      const created = await global.Api.post(workspaceApiUrl(selected.serverId, path), {
        paneId: targetPaneId || selected.paneId,
        direction: postDir,
        ...(standaloneOpts.mode || options?.mode ? { mode: standaloneOpts.mode || options.mode } : {}),
        ...(standaloneOpts.keepStage ?? options?.keepStage ? { keepStage: true } : {}),
        ...(Number.isInteger(standaloneOpts.cols ?? options?.cols) && (standaloneOpts.cols ?? options?.cols) >= 2 ? { cols: standaloneOpts.cols ?? options.cols } : {}),
        ...(Number.isInteger(standaloneOpts.rows ?? options?.rows) && (standaloneOpts.rows ?? options?.rows) >= 2 ? { rows: standaloneOpts.rows ?? options.rows } : {}),
        ...(options?.cwd ? { cwd: options.cwd } : {}),
        ...(options?.command ? { command: options.command } : {}),
        ...(label ? { label } : {}),
        ...(agent ? { agent } : {}),
      });
      if (created?.id && shouldFocusNewPane && mounted === owner) {
        owner?.session?.confirmStageNewPane?.(created.id, { mode: effectiveMode });
      }
      if (created?.agentLaunchStatus === 'failed') {
        const agentName = created.agent || agent || 'Agent';
        notify(`窗格已创建，但启动 ${agentName} 失败，请在窗格内手动核对${created.agentLaunchError ? `：${created.agentLaunchError}` : ''}`);
      }
      return created;
    },
    async splitRich({ direction = 'horizontal', paneId = null, kind = 'browser', payload = '', label, mode, keepStage, cols, rows, cwd, command, skipPicker = false, onBeforeRequest } = {}) {
      if (!['horizontal', 'vertical'].includes(direction)) throw new Error('无效分割方向');
      const richOwner = mounted;
      const richGeneration = generation;
      const richServerId = context().serverId || 'local';
      const resolvedLabel = skipPicker
        ? (typeof label === 'string' ? label.trim().slice(0, PANE_LABEL_MAX_LEN) : '')
        : await promptPaneLabel(label, { title: richPanePromptTitle(kind) });
      if (resolvedLabel === null) return null;
      const selected = await api.focusedContext();
      if (mounted !== richOwner || generation !== richGeneration
        || (selected.serverId || 'local') !== richServerId
        || context().key !== selected.key) {
        throw new Error('工作台焦点已变化，请重新分窗');
      }
      const owner = mounted;
      const effectiveMode = mode === 'standalone' ? 'standalone' : 'split';
      const shouldFocusNewPane = effectiveMode === 'standalone' || mobile();
      onBeforeRequest?.();
      if (shouldFocusNewPane) {
        owner?.session?.recordStageNewPaneIntent?.({ mode: effectiveMode });
      }
      const path = '/windows/' + encodeURIComponent(selected.windowId) + '/panes';
      const created = await global.Api.post(workspaceApiUrl(selected.serverId, path), {
        paneId: paneId || selected.paneId,
        direction,
        kind,
        ...(mode ? { mode } : {}),
        ...(keepStage ? { keepStage: true } : {}),
        ...(Number.isInteger(cols) && cols >= 2 ? { cols } : {}),
        ...(Number.isInteger(rows) && rows >= 2 ? { rows } : {}),
        ...(cwd ? { cwd } : {}),
        ...(command ? { command } : {}),
        ...(payload ? { payload } : {}),
        ...(resolvedLabel ? { label: resolvedLabel } : {}),
      });
      if (created?.id && shouldFocusNewPane && mounted === owner) {
        owner?.session?.confirmStageNewPane?.(created.id, { mode: effectiveMode });
      }
      return created;
    },
    async setPaneKind({ paneId = null, kind, payload, label } = {}) {
      const current = context();
      const targetPane = paneId || current.paneId;
      if (!current.serverId || !targetPane) return;
      const result = await global.Api.patch(workspaceApiUrl(current.serverId, '/panes/' + encodeURIComponent(targetPane)), {
        ...(kind !== undefined ? { kind } : {}),
        ...(payload !== undefined ? { payload } : {}),
        ...(label !== undefined && label !== '' ? { label } : {}),
      });
      mounted?.session?.requestResync?.(targetPane, kind === 'terminal');
      syncMobileToolsVisibility(mounted);
      return result;
    },
    async promoteDockTab(input, options = {}) {
      const item = input?.dockDrag || input?.dockTab || input;
      if (!item) return null;
      const richKind = item.richKind || (item.kind !== 'dock-tab' ? item.kind : '') || (item.tabType === 'file' ? 'doc' : '');
      if (!isDockableTileKind(richKind)) return null;
      const selected = await api.focusedContext();
      const targetPane = options.targetPaneId || item.paneId || selected.paneId;
      const zone = options.zone || input?.zone || (options.direction === 'vertical' ? 'bottom' : (options.direction === 'horizontal' ? 'right' : null)) || 'right';
      const rawPayload = item.payload
        || (item.path ? { path: item.path, ...(item.fragment ? { fragment: item.fragment } : {}) } : {});
      const payload = { ...(rawPayload && typeof rawPayload === 'object' ? rawPayload : {}), fromDock: true };
      const label = typeof item.label === 'string' ? item.label.trim().slice(0, PANE_LABEL_MAX_LEN) : '';
      let result = null;
      if (zone === 'center') {
        result = await api.setPaneKind({
          paneId: targetPane,
          kind: richKind,
          payload,
          ...(label ? { label } : {}),
        });
      } else if (options.direction === 'standalone' && mounted?.session?.parkedStageSupported) {
        const parkedOpts = buildStandalonePaneOpts(mounted);
        result = await api.splitRich({
          direction: 'horizontal',
          paneId: targetPane,
          kind: richKind,
          payload,
          label,
          skipPicker: true,
          ...parkedOpts,
        });
      } else {
        const splitDirection = (zone === 'top' || zone === 'bottom' || options.direction === 'vertical') ? 'vertical' : 'horizontal';
        const intentDir = ['left', 'right', 'top', 'bottom'].includes(zone)
          ? zone
          : (splitDirection === 'vertical' ? 'bottom' : 'right');
        result = await api.splitRich({
          direction: splitDirection,
          paneId: targetPane,
          kind: richKind,
          payload,
          label,
          skipPicker: true,
          onBeforeRequest: () => mounted?.session?.recordStageSplitIntent?.(intentDir, targetPane),
        });
      }
      global.FilePreview?.consumeDockTab?.(item);
      mounted?.session?._resetResizeGuard?.();
      mounted?.session?.fit?.();
      return result;
    },
    async reclaimPaneToDock(paneId = null) {
      const current = context();
      const targetPane = paneId || current.paneId;
      if (!current.serverId || !targetPane) return null;
      await mounted?.session?.flushRichPayload?.(targetPane);
      const entry = mounted?.session?.panes?.get?.(targetPane) || null;
      const meta = mounted?.session?.getPaneMeta?.(targetPane) || entry?.meta || null;
      const kind = (entry?.isRich ? entry.renderedKind : null) || meta?.kind || 'terminal';
      if (!isDockableTileKind(kind)) return null;
      const rawPayload = (entry?.isRich && entry.renderedPayload !== undefined && entry.renderedPayload !== null)
        ? entry.renderedPayload
        : (meta?.payload || '');
      const payloadData = parseTilePayload(rawPayload);
      const { fromDock: _omitFromDock, ...dockPayload } = payloadData;
      if (kind === 'doc') {
        if (typeof global.FilePreview?.openDocked !== 'function') {
          throw new Error('当前环境未加载右侧文档栏');
        }
        const rawPath = dockPayload.path || dockPayload.raw || meta?.cwd || '.';
        let absPath = rawPath;
        if (!rawPath.startsWith('/')) {
          const qs = '?path=' + encodeURIComponent(rawPath) + '&paneId=' + encodeURIComponent(targetPane);
          const info = await global.Api.get(nodeUrl(current.serverId, '/api/files/info' + qs));
          absPath = info?.absPath || info?.path || rawPath;
        }
        const docked = await global.FilePreview.openDocked(absPath, targetPane, {
          ...(dockPayload.fragment ? { fragment: dockPayload.fragment } : {}),
          activate: true,
          source: { serverId: current.serverId, paneId: targetPane },
        });
        if (docked === false || docked === 'unavailable' || docked === 'busy') return null;
      } else if (kind === 'diff') {
        if (typeof global.BlockHost?.open !== 'function') {
          throw new Error('当前环境未加载右侧 Git 栏');
        }
        const opened = global.BlockHost.open('git', { path: dockPayload.path || '.', ...dockPayload, paneId: targetPane }, { mode: 'dock' });
        if (!opened) return null;
      } else if (kind === 'browser') {
        if (typeof global.BlockHost?.open !== 'function') {
          throw new Error('当前环境未加载右侧浏览器栏');
        }
        const opened = global.BlockHost.open('browser', { ...dockPayload, paneId: targetPane }, { mode: 'dock' });
        if (!opened) return null;
      }
      const paneCount = mounted?.session?.panes?.size ?? 1;
      const result = paneCount <= 1
        ? await api.respawnPane(targetPane, { skipConfirm: true })
        : await api.closePane(targetPane);
      mounted?.session?._resetResizeGuard?.();
      mounted?.session?.fit?.();
      return result;
    },
    selectPane(paneId) {
      if (!paneId) return false;
      if (pendingOpenViewId && mounted?.viewId !== pendingOpenViewId) {
        pendingFocusPane = paneId;
        return false;
      }
      pendingFocusPane = null;
      if (mounted?.session?.selectPane?.(paneId)) {
        return true;
      }
      if (pendingFocusPane === null) pendingFocusPane = paneId;
      return false;
    },
    async closePane(paneId) {
      const current = context();
      const targetPane = paneId || current.paneId;
      if (!current.serverId || !targetPane) return;
      await global.Api.del(workspaceApiUrl(current.serverId, '/panes/' + encodeURIComponent(targetPane)));
    },
    async breakPane(paneId) {
      const current = context();
      const targetPane = paneId || current.paneId;
      if (!current.serverId || !targetPane) return;
      return global.Api.post(workspaceApiUrl(current.serverId, '/panes/' + encodeURIComponent(targetPane) + '/break'), {});
    },
    async clearPane(paneId) {
      const current = context();
      const targetPane = paneId || current.paneId;
      if (!current.serverId || !targetPane) return;
      await global.Api.post(workspaceApiUrl(current.serverId, '/panes/' + encodeURIComponent(targetPane) + '/clear'), {});
    },
    async respawnPane(paneId, { skipConfirm = false } = {}) {
      const current = context();
      const targetPane = paneId || current.paneId;
      if (!current.serverId || !targetPane) return;
      if (!skipConfirm) {
        let confirmed = true;
        if (typeof global.showConfirm === 'function') {
          confirmed = await global.showConfirm({
            title: '重置窗格？',
            message: '这会终止当前窗格中运行的进程并重新启动一个新的 shell。',
            confirmText: '重置',
            danger: true,
          });
        } else if (typeof global.Blocks?.ui?.confirmAction === 'function') {
          confirmed = await global.Blocks.ui.confirmAction({
            title: '重置窗格？',
            message: '这会终止当前窗格中运行的进程并重新启动一个新的 shell。',
            confirmLabel: '重置',
            danger: true,
          });
        }
        if (!confirmed) {
          mounted?.session?.focus?.();
          return null;
        }
      }
      const result = await global.Api.post(workspaceApiUrl(current.serverId, '/panes/' + encodeURIComponent(targetPane) + '/respawn'), {});
      mounted?.session?.requestResync?.(targetPane, true);
      return result;
    },
    async openGitPreview({ paneId = null, mode = 'sidebar', label, paneMode, keepStage, cols, rows, skipPicker = false, onBeforeRequest } = {}) {
      const owner = mounted;
      const current = context();
      const targetPane = paneId || current.paneId;
      const serverId = current.serverId;
      if (!serverId || !targetPane) return;
      let resolvedLabel;
      if (mode === 'split-down' || mode === 'split-right') {
        resolvedLabel = skipPicker
          ? (typeof label === 'string' ? label.trim().slice(0, PANE_LABEL_MAX_LEN) : '')
          : await promptPaneLabel(label, { title: richPanePromptTitle('diff') });
        if (resolvedLabel === null) return null;
      }
      let status = null;
      try {
        status = await global.Api.get(nodeUrl(serverId, '/api/git/status?path=.&paneId=' + encodeURIComponent(targetPane)));
      } catch { /* fall back to pane cwd */ }
      if (mounted !== owner) throw new Error('工作台已切换，请重试');
      const hasRepo = Boolean(status?.root);
      const paneCwd = owner?.session?.getPaneMeta?.(targetPane)?.cwd || '';
      const tilePayload = hasRepo ? { path: status.root } : { path: paneCwd || '.', paneId: targetPane };
      if (mode === 'sidebar') {
        if (!global.BlockHost?.open) throw new Error('当前环境未加载 Git 侧边栏');
        return global.BlockHost.open('git', hasRepo ? { path: status.root } : { path: '.', paneId: targetPane });
      }
      if (mode === 'replace') {
        return api.setPaneKind({ paneId: targetPane, kind: 'diff', payload: tilePayload });
      }
      if (mode === 'split-down') {
        return api.splitRich({ direction: 'vertical', paneId: targetPane, kind: 'diff', payload: tilePayload, label: resolvedLabel, skipPicker: true, mode: paneMode, keepStage, cols, rows, onBeforeRequest });
      }
      if (mode === 'split-right') {
        return api.splitRich({ direction: 'horizontal', paneId: targetPane, kind: 'diff', payload: tilePayload, label: resolvedLabel, skipPicker: true, mode: paneMode, keepStage, cols, rows, onBeforeRequest });
      }
      throw new Error('无效的 Git 预览位置: ' + mode);
    },
    async renamePane(paneId, label) {
      const current = context();
      const targetPane = paneId || current.paneId;
      if (!current.serverId || !targetPane) return;
      const result = await global.Api.patch(workspaceApiUrl(current.serverId, '/panes/' + encodeURIComponent(targetPane)), { label });
      const trimmed = typeof label === 'string' ? label.trim() : '';
      const ws = global.Store?.getState?.()?.entities?.workspaceByServerId?.[current.serverId];
      if (ws && Array.isArray(ws.sessions)) {
        for (const sess of ws.sessions) {
          for (const win of sess.windows || []) {
            for (const p of win.panes || []) {
              if (p.id === targetPane) {
                p.label = trimmed || null;
                p.name = trimmed || p.command || 'shell';
              }
            }
          }
        }
        global.AppShell?.render?.();
      }
      global.MsApp?.refreshWorkspace?.(current.serverId, { shared: true })?.catch?.(() => {});
      return result;
    },
    async equalizeLayout(layout = 'tiled') {
      const current = context();
      if (!current.serverId || !current.windowId) return;
      return global.Api.post(workspaceApiUrl(current.serverId, '/windows/' + encodeURIComponent(current.windowId) + '/layout'), { layout });
    },
    async swapPanes(paneId, targetPaneId) {
      const current = context();
      if (!current.serverId || !paneId || !targetPaneId || paneId === targetPaneId) return;
      return global.Api.post(workspaceApiUrl(current.serverId, '/panes/' + encodeURIComponent(paneId) + '/swap'), { target: targetPaneId });
    },
    async movePanesToTarget(options = {}) {
      if (global.__anymuxPaneDrag?.kind === 'stage-pane') {
        global.__anymuxPaneDrag = null;
      }
      doc?.body?.classList?.remove('is-dragging-pane');

      const current = context();
      const serverId = options.serverId || current.serverId;
      const sourceWindowId = options.sourceWindowId || current.windowId || null;
      const rawIds = Array.isArray(options.paneIds) && options.paneIds.length
        ? options.paneIds
        : (options.paneId ? [options.paneId] : []);
      const ids = [];
      const seenIds = new Set();
      for (const raw of rawIds) {
        const id = typeof raw === 'string' ? raw.trim() : '';
        if (!id || seenIds.has(id)) continue;
        seenIds.add(id);
        ids.push(id);
      }
      const requestedPaneId = typeof options.paneId === 'string' ? options.paneId.trim() : '';
      if (requestedPaneId && !seenIds.has(requestedPaneId)) {
        seenIds.add(requestedPaneId);
        ids.unshift(requestedPaneId);
      }
      const primaryPaneId = (requestedPaneId && seenIds.has(requestedPaneId)) ? requestedPaneId : (ids[0] || '');
      const hasTargetWindow = Boolean(options.targetWindowId);
      const hasTargetSession = Boolean(options.targetSessionId);

      const fail = (error) => {
        const err = error instanceof Error ? error : new Error(String(error || '移动失败'));
        showMoveToast('移动窗格失败：' + (err.message || '操作失败'), true);
        throw err;
      };

      if (!serverId || !ids.length) fail('缺少待移动的窗格信息');
      if (hasTargetWindow === hasTargetSession) fail('必须指定目标窗口或目标会话');
      if (hasTargetWindow && sourceWindowId && options.targetWindowId === sourceWindowId) {
        fail('窗格已在目标窗口中');
      }

      const sourceGuardKey = sourceWindowId ? (serverId + '\u0000' + sourceWindowId) : null;
      if (sourceGuardKey) movingSourceWindows.add(sourceGuardKey);

      let resolvedSourceWindowId = sourceWindowId;
      let resolvedSourceSessionId = null;
      let resolvedTargetWindowId = hasTargetWindow ? options.targetWindowId : null;
      let resolvedTargetSessionId = hasTargetSession ? options.targetSessionId : null;
      let sourceWindowClosed = false;
      let createdWindowId = null;
      const movedIds = [];
      const idRemap = new Map();
      let moveError = null;

      try {
        for (let i = 0; i < ids.length; i += 1) {
          const id = ids[i];
          let body;
          if (hasTargetWindow) {
            body = { targetWindowId: options.targetWindowId };
            if (options.direction) body.direction = options.direction;
          } else if (i === 0) {
            body = { targetSessionId: options.targetSessionId };
            if (options.windowName) body.windowName = options.windowName;
          } else {
            if (createdWindowId && resolvedSourceWindowId && createdWindowId === resolvedSourceWindowId) {
              movedIds.push(id);
              idRemap.set(id, id);
              continue;
            }
            body = { targetWindowId: createdWindowId };
          }
          try {
            const res = await global.Api.post(
              workspaceApiUrl(serverId, '/panes/' + encodeURIComponent(id) + '/move'),
              body,
            );
            const movedPaneId = res?.paneId || id;
            movedIds.push(movedPaneId);
            idRemap.set(id, movedPaneId);
            if (res?.sourceWindowId) {
              resolvedSourceWindowId = res.sourceWindowId;
              movingSourceWindows.add(serverId + '\u0000' + resolvedSourceWindowId);
            }
            if (res?.sourceSessionId) resolvedSourceSessionId = res.sourceSessionId;
            if (res?.targetWindowId) resolvedTargetWindowId = res.targetWindowId;
            if (res?.targetSessionId) resolvedTargetSessionId = res.targetSessionId;
            if (i === 0 && !hasTargetWindow) {
              createdWindowId = res?.targetWindowId || null;
              if (!createdWindowId && ids.length > 1) {
                throw new Error('创建目标窗口失败，未能合并剩余窗格');
              }
            }
            if (res?.sourceWindowClosed) sourceWindowClosed = true;
          } catch (error) {
            moveError = error;
            break;
          }
        }

        if (!movedIds.length && moveError) {
          fail(moveError);
        }

        const resolvedPrimaryPaneId = idRemap.get(primaryPaneId) || movedIds[0] || primaryPaneId;
        const workspaceNow = global.AppShell?.workspace?.(serverId)
          || global.Store?.getState?.()?.entities?.workspaceByServerId?.[serverId]
          || null;
        const allServerViews = store.list(serverId);
        const sourceViews = resolvedSourceWindowId
          ? allServerViews.filter((v) => v.windowId === resolvedSourceWindowId)
          : [];
        const resolvedInstanceId = sourceViews[0]?.instanceId
          || (mounted?.serverId === serverId ? mounted.session?.target?.instanceId : null)
          || workspaceNow?.instanceId
          || null;

        const matchingOwnersForWindow = (winId) => {
          if (!winId) return [];
          const out = [];
          const check = (owner) => {
            if (!owner || owner.serverId !== serverId) return;
            const saved = store.get(owner.viewId);
            const ownerWinId = saved?.windowId || owner.session?.target?.windowId;
            if (ownerWinId === winId) out.push(owner);
          };
          check(mounted);
          for (const cached of warmCache.values()) check(cached);
          return out;
        };

        // 1. Source window state synchronization
        if (resolvedSourceWindowId) {
          if (sourceWindowClosed) {
            cancelPendingStageViewSave(serverId, resolvedSourceWindowId);
            if (sourceViews.length) {
              for (const v of sourceViews) {
                global.FilePreview?.forgetWindow?.(serverId, v.windowId, v.instanceId);
                api.closeView(v.id);
              }
            } else {
              global.FilePreview?.forgetWindow?.(serverId, resolvedSourceWindowId, resolvedInstanceId);
              for (const owner of matchingOwnersForWindow(resolvedSourceWindowId)) {
                if (owner === mounted) {
                  generation++;
                  mounted = null;
                  lastRenderedStageModeSig = null;
                  disposeOwner(owner);
                  doc.body.classList.remove('terminal-active');
                  announceFocus();
                } else if (warmCache.get(owner.viewId) === owner) {
                  warmCache.delete(owner.viewId);
                  disposeOwner(owner);
                  scheduleWarmEvictTimer();
                }
              }
            }
          } else if (resolvedSourceWindowId === resolvedTargetWindowId) {
            // Single-pane (or whole) window moved across sessions with tmux move-window.
            if (resolvedTargetSessionId && /^\$\d+$/.test(resolvedTargetSessionId)) {
              for (const v of sourceViews) {
                if (v.sessionId !== resolvedTargetSessionId) {
                  store.follow(v.id, {
                    serverId,
                    instanceId: v.instanceId,
                    sessionId: resolvedTargetSessionId,
                    windowId: resolvedTargetWindowId,
                  });
                  changed();
                }
              }
              for (const owner of matchingOwnersForWindow(resolvedSourceWindowId)) {
                const ownerSessionId = owner.session?.target?.sessionId || null;
                if (ownerSessionId === resolvedTargetSessionId) continue;
                if (owner === mounted) {
                  generation++;
                  mounted = null;
                  lastRenderedStageModeSig = null;
                  disposeOwner(owner);
                  doc.body.classList.remove('terminal-active');
                  announceFocus();
                } else if (warmCache.get(owner.viewId) === owner) {
                  warmCache.delete(owner.viewId);
                  disposeOwner(owner);
                  scheduleWarmEvictTimer();
                }
              }
            }
          } else {
            const movedSet = new Set([...idRemap.keys(), ...movedIds]);
            const handledViewIds = new Set();
            for (const owner of matchingOwnersForWindow(resolvedSourceWindowId)) {
              if (owner.viewId) handledViewIds.add(owner.viewId);
              if (typeof owner.session?.removeMovedPanesFromStage === 'function') {
                owner.session.removeMovedPanesFromStage([...movedSet]);
              } else if (owner.viewId) {
                const saved = store.get(owner.viewId);
                if (saved?.stageView) {
                  const pruned = pruneMovedPanesFromStageView(saved.stageView, movedSet);
                  store.update(owner.viewId, (next) => { next.stageView = pruned; });
                  scheduleSaveStageView(store.get(owner.viewId) || saved, pruned);
                }
              }
            }
            for (const v of sourceViews) {
              if (handledViewIds.has(v.id) || !v.stageView) continue;
              const pruned = pruneMovedPanesFromStageView(v.stageView, movedSet);
              store.update(v.id, (next) => { next.stageView = pruned; });
              scheduleSaveStageView(store.get(v.id) || v, pruned);
            }
          }
        }

        // 2. Target window multi-pane group topology transfer
        if (movedIds.length >= 2 && options.stageGroup && resolvedTargetWindowId && resolvedTargetWindowId !== resolvedSourceWindowId) {
          const remapped = remapStageGroupLeafIds(deserializeStageGroup(options.stageGroup), idRemap);
          const cleanedGroup = pruneStageGroup(remapped, new Set(movedIds), resolvedPrimaryPaneId);
          if (cleanedGroup && countStagePanes(cleanedGroup) >= 2) {
            const targetViews = store.list(serverId).filter(
              (v) => v.windowId === resolvedTargetWindowId && (!resolvedInstanceId || v.instanceId === resolvedInstanceId),
            );
            const targetView = targetViews[0] || null;
            if (!targetView && hasTargetWindow && stageViewsSupported(serverId) && !serverStageViews.has(serverId)) {
              await ensureServerStageViews(serverId);
            }
            const cachedRemote = normalizeStageViewSnapshot(serverStageViews.get(serverId)?.windows?.[resolvedTargetWindowId]);
            const baseStageView = targetView?.stageView || cachedRemote || null;
            const merged = upsertStageGroup(baseStageView?.stageGroups || [], {
              id: options.groupId || null,
              root: cleanedGroup,
              activePaneId: resolvedPrimaryPaneId,
            });
            const targetMode = (baseStageView?.mode === 'cockpit' || baseStageView?.mode === 'deck')
              ? baseStageView.mode
              : 'cockpit';
            const nextTargetStageView = {
              mode: targetMode,
              cockpitLayout: baseStageView?.cockpitLayout || 'right',
              ribbonWidthPct: baseStageView?.ribbonWidthPct || 68,
              stageGroup: serializeStageGroup(cleanedGroup),
              stageGroups: serializeStageGroups(merged.groups),
              activeStageGroupId: merged.activeGroupId,
            };

            if (targetView) {
              store.update(targetView.id, (saved) => { saved.stageView = nextTargetStageView; });
              if (mounted?.viewId === targetView.id) {
                mounted.session?.applyStageViewPrefs?.(nextTargetStageView);
              }
              if (warmCache.has(targetView.id)) {
                const cached = warmCache.get(targetView.id);
                warmCache.delete(targetView.id);
                disposeOwner(cached);
                scheduleWarmEvictTimer();
              }
              scheduleSaveStageView(store.get(targetView.id) || targetView, nextTargetStageView);
              flushPendingStageViewSaves({ keepalive: false });
            } else {
              pendingTargetStageViews.set(serverId + '\u0000' + resolvedTargetWindowId, nextTargetStageView);
              scheduleSaveStageView({
                serverId,
                instanceId: resolvedInstanceId,
                sessionId: resolvedTargetSessionId,
                windowId: resolvedTargetWindowId,
              }, nextTargetStageView);
              flushPendingStageViewSaves({ keepalive: false });
            }
          }
        }

        // 3. Refresh sidebar workspace tree
        await global.MsApp?.refreshWorkspace?.(serverId);

        if (moveError) {
          fail(moveError);
        }

        // Resolve targetSessionId from refreshed workspace if backend omitted it
        const refreshedWorkspace = global.AppShell?.workspace?.(serverId)
          || global.Store?.getState?.()?.entities?.workspaceByServerId?.[serverId]
          || workspaceNow;
        if (!resolvedTargetSessionId && resolvedTargetWindowId && Array.isArray(refreshedWorkspace?.sessions)) {
          const ownerSess = refreshedWorkspace.sessions.find(
            (s) => Array.isArray(s.windows) && s.windows.some((w) => w.id === resolvedTargetWindowId),
          );
          if (ownerSess?.id) resolvedTargetSessionId = ownerSess.id;
        }

        // 4. Auto-switch and focus moved pane (Option 2)
        global.Router?.go?.({
          name: 'terminal',
          params: {
            serverId,
            ...(resolvedTargetSessionId ? { sessionId: resolvedTargetSessionId } : {}),
            ...(resolvedTargetWindowId ? { windowId: resolvedTargetWindowId } : {}),
            ...(resolvedPrimaryPaneId ? { paneId: resolvedPrimaryPaneId } : {}),
          },
        }, { replace: Boolean(sourceWindowClosed) });

        // 5. Concise success toast
        let targetDisplay = typeof options.targetLabel === 'string' && options.targetLabel.trim()
          ? options.targetLabel.trim()
          : '';
        if (!targetDisplay && Array.isArray(refreshedWorkspace?.sessions)) {
          const targetSess = refreshedWorkspace.sessions.find((s) => s.id === resolvedTargetSessionId);
          const targetWin = targetSess?.windows?.find((w) => w.id === resolvedTargetWindowId);
          targetDisplay = hasTargetWindow
            ? (targetWin?.name || resolvedTargetWindowId || '')
            : (targetSess?.name || resolvedTargetSessionId || '');
        }
        if (!targetDisplay) targetDisplay = resolvedTargetWindowId || resolvedTargetSessionId || '目标窗口';
        const toastMsg = hasTargetWindow
          ? (movedIds.length >= 2 ? `已将 ${movedIds.length} 个窗格移至「${targetDisplay}」` : `已将窗格移至「${targetDisplay}」`)
          : (movedIds.length >= 2 ? `已将 ${movedIds.length} 个窗格移至「${targetDisplay}」新窗口` : `已将窗格移至「${targetDisplay}」新窗口`);
        showMoveToast(toastMsg, false);

        return {
          paneId: resolvedPrimaryPaneId,
          paneIds: movedIds,
          sourceWindowId: resolvedSourceWindowId,
          sourceSessionId: resolvedSourceSessionId,
          sourceWindowClosed,
          targetSessionId: resolvedTargetSessionId,
          targetWindowId: resolvedTargetWindowId,
        };
      } finally {
        if (sourceGuardKey) movingSourceWindows.delete(sourceGuardKey);
        if (resolvedSourceWindowId) movingSourceWindows.delete(serverId + '\u0000' + resolvedSourceWindowId);
      }
    },
    async renameView(id, title) {
      const view = store.get(id); if (!view) return;
      if (title === undefined) title = global.showPrompt ? await global.showPrompt({ title: '重命名工作台', value: view.title }) : global.prompt('工作台名称', view.title);
      if (title == null) return; if (typeof title !== 'string' || !title.trim() || title.length > 120) throw new Error('名称需为 1–120 个字符');
      store.update(id, (saved) => { saved.title = title.trim(); }); changed();
    },
    async openHistory(targetPaneId = null) {
      const selected = await api.focusedContext();
      if (!mounted || context().key !== selected.key) throw new Error('原生终端焦点已变化，请重新打开历史');
      const owner = mounted, id = targetPaneId || selected.paneId;
      if (owner.histories.has(id)) { owner.histories.get(id).dialog.focus(); return owner.histories.get(id); }
      owner.closeDrawer(); const reader = openHistory(global, { ...selected.target, paneId: id }, { title: store.get(owner.viewId).title, onClose: () => owner.histories.delete(id) });
      owner.histories.set(id, reader); return reader;
    },
    closeView(id) {
      if (pendingOpenViewId === id) {
        pendingOpenViewId = null;
        pendingFocusPane = null;
      }
      if (mounted?.viewId === id) {
        closeActivePanePicker(doc, { restoreFocus: false });
        generation++; const owner = mounted; mounted = null;
        pendingFocusPane = null;
        lastRenderedStageModeSig = null;
        disposeOwner(owner);
        doc.body.classList.remove('terminal-active');
        announceFocus();
      }
      if (warmCache.has(id)) {
        const cached = warmCache.get(id);
        warmCache.delete(id);
        disposeOwner(cached);
        scheduleWarmEvictTimer();
      }
      store.close(id); changed(); emit('workbench-view-closed', { viewId: id });
    },
    reconcileWorkspace(serverId, workspace) {
      if (workspace?.complete !== true) return;
      for (const [cachedId, cached] of [...warmCache.entries()]) {
        if (cached.serverId !== serverId) continue;
        const cachedView = store.get(cachedId);
        if (workspace.instanceId !== cachedView?.instanceId) {
          warmCache.delete(cachedId);
          disposeOwner(cached);
        }
      }
      scheduleWarmEvictTimer();
      if (mounted?.serverId !== serverId) return;
      const view = viewNow();
      if (workspace.instanceId !== view?.instanceId) mounted.session?.invalidate('tmux 实例已变化，原工作台身份已保留。请从当前窗口新建工作台。');
      // Native context/exit is authoritative. A delayed workspace tree must not
      // override a prefix-driven window switch or destroy a still-live client.
    },
    dispose() {
      api.unmount();
      global.removeEventListener?.('pagehide', onPageHide);
    },
  };
  return api;
}
export function apply(ctx, config = {}) {
  const api = createWorkbench(globalThis, config); ctx.provide('workbench', api);
  ctx.effect(() => {
    const previous = globalThis.Workbench; globalThis.Workbench = api;
    const previousRegistry = globalThis.TileRegistry; globalThis.TileRegistry = TileRegistry;
    const previousPicker = globalThis.PanePicker;
    globalThis.PanePicker = { open: (opts) => openPanePicker(globalThis, opts), kinds: PANE_PICKER_KINDS };
    globalThis.dispatchEvent(new CustomEvent('workbench-ready'));
    const unregister = registerWorkbenchShell(globalThis, api);
    return () => {
      unregister();
      api.dispose();
      if (globalThis.Workbench === api) globalThis.Workbench = previous;
      if (globalThis.TileRegistry === TileRegistry) globalThis.TileRegistry = previousRegistry;
      if (globalThis.PanePicker && globalThis.PanePicker.kinds === PANE_PICKER_KINDS) globalThis.PanePicker = previousPicker;
    };
  });
}
