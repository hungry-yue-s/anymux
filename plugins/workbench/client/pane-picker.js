/**
 * Unified pane-type & agent picker:
 * - Desktop: lightweight anchored popover with mimicked pane-title header + native icons (Scheme 1)
 * - Mobile: bottom-sheet modal integrated with AnymuxBackStack
 */

export const PANE_PICKER_KINDS = Object.freeze([
  { kind: 'terminal', label: '终端', shortLabel: '终端', desc: '新建 Shell 窗格', paramType: null },
  { kind: 'browser', label: '网页预览', shortLabel: '网页', desc: '内嵌网页与本地开发服务', paramType: 'url', placeholder: 'https://localhost:3000 或端口号' },
  { kind: 'doc', label: '文档 / 目录', shortLabel: '文档', desc: '浏览目录树、源码与 Markdown', paramType: 'path', placeholder: '文件路径或目录（默认 .）' },
  { kind: 'diff', label: 'Git 变更', shortLabel: 'Git', desc: '差异、提交历史与工作区状态', paramType: 'git', placeholder: '仓库路径（默认当前目录）' },
  { kind: 'ports', label: '端口服务', shortLabel: '端口服务', desc: '扫描监听端口并一键网页分窗', paramType: null },
  { kind: 'worktrees', label: '工作树', shortLabel: '工作树', desc: '管理多分支 Worktree 并打开终端/Git', paramType: null },
  { kind: 'sessions', label: '会话归档', shortLabel: '会话归档', desc: '搜索与恢复历史 AI/终端会话', paramType: null },
  { kind: 'automations', label: '自动化任务', shortLabel: '自动化', desc: '查看并立即触发定时任务', paramType: null },
]);

export const MOBILE_PANE_PICKER_KINDS = Object.freeze(['terminal', 'doc', 'diff', 'browser']);

const DESKTOP_PRIMARY_KINDS = Object.freeze(['terminal', 'browser', 'doc', 'diff']);
const DESKTOP_MORE_KINDS = Object.freeze(['ports', 'worktrees', 'sessions', 'automations']);
const DEFAULT_ENGINE_STORAGE_KEY = 'anymux:pane-picker:default-engine';
const AGENT_CACHE_TTL_MS = 30_000;

const KIND_ICONS = Object.freeze({
  terminal: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 8 4 4-4 4M13 16h5"/></svg>',
  browser: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
  doc: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3v5h5M8 13h8M8 17h5"/></svg>',
  diff: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="2.2"/><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="8" r="2.2"/><path d="M6 8.2v7.6M18 10.2c0 3.6-4.8 3.2-9.8 5.6"/></svg>',
  ports: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v5M7 7h10v3a5 5 0 0 1-10 0V7ZM12 15v7"/></svg>',
  worktrees: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3v12M18 9v12M6 9a4 4 0 0 0 4 4h4a4 4 0 0 1 4 4"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/></svg>',
  sessions: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  automations: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z"/></svg>',
  ellipsis: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/></svg>',
  bot: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M12 8V4H8M2 14h2M20 14h2M15 13v2M9 13v2"/></svg>',
});

const KIND_ANYMUX_ICON = Object.freeze({
  terminal: 'terminal',
  browser: 'globe',
  doc: 'file-text',
  diff: 'file-diff',
  ports: 'server',
  worktrees: 'git-branch',
  sessions: 'clock',
  automations: 'activity',
});

const DOCK_KIND_BADGES = Object.freeze({
  doc: '文档',
  diff: 'Git',
  browser: '网页',
});

const activeClosers = new WeakMap();
const agentListCache = new Map();
const agentFetchInflight = new Map();
let agentCacheEpoch = 0;

export function clearInstalledAgentsCache() {
  agentCacheEpoch += 1;
  agentListCache.clear();
  agentFetchInflight.clear();
}

export function closeActivePanePicker(doc, { restoreFocus = false } = {}) {
  const prevClose = doc ? activeClosers.get(doc) : null;
  if (typeof prevClose === 'function') prevClose(null, { restoreFocus });
}

function uiIconSvg(global, name, fallbackKey, size = 16) {
  if (name && global?.AnymuxIcons && typeof global.AnymuxIcons.svg === 'function'
    && (!global.AnymuxIcons.has || global.AnymuxIcons.has(name))) {
    return global.AnymuxIcons.svg(name, { size });
  }
  return KIND_ICONS[fallbackKey] || KIND_ICONS.terminal;
}

function kindIconSvg(global, kind, size = 16) {
  return uiIconSvg(global, KIND_ANYMUX_ICON[kind], kind, size);
}

function agentIconHtml(global, agent) {
  const key = agent?.icon || agent?.id || 'bot';
  if (typeof global?.AgentIcons?.appIcon === 'function') {
    return global.AgentIcons.appIcon(key, 'wbpp-' + String(agent?.id || key));
  }
  if (global?.AnymuxIcons && typeof global.AnymuxIcons.svg === 'function'
    && (!global.AnymuxIcons.has || global.AnymuxIcons.has('bot'))) {
    return global.AnymuxIcons.svg('bot', { size: 15 });
  }
  return KIND_ICONS.bot;
}

function nodeUrl(global, serverId, path) {
  if (typeof global?.Api?.nodeUrl === 'function') {
    return global.Api.nodeUrl(serverId || 'local', path);
  }
  if (!serverId || serverId === 'local') return path;
  return '/n/' + encodeURIComponent(serverId) + path;
}

function isMobileViewport(global) {
  if (global?.MobileUI?.isMobile?.()) return true;
  return Number(global?.innerWidth || 1280) < 768;
}

function isComposingEvent(event) {
  return Boolean(event?.isComposing || event?.keyCode === 229);
}

function engineStorageKey(serverId) {
  return DEFAULT_ENGINE_STORAGE_KEY + ':' + encodeURIComponent(serverId || 'local');
}

function readRememberedEngine(global, serverId) {
  try {
    const value = global?.localStorage?.getItem(engineStorageKey(serverId));
    return typeof value === 'string' && value.trim() ? value.trim() : 'terminal';
  } catch {
    return 'terminal';
  }
}

function writeRememberedEngine(global, serverId, engine) {
  try {
    global?.localStorage?.setItem(engineStorageKey(serverId), engine || 'terminal');
  } catch {
    /* ignore restricted storage */
  }
}

function readFreshCachedAgents(global, serverId) {
  const entry = agentListCache.get(serverId);
  if (!entry) return null;
  if (entry.apiGet !== global?.Api?.get) return null;
  if (Date.now() - entry.at >= AGENT_CACHE_TTL_MS) return null;
  return entry.agents;
}

async function fetchInstalledAgents(global, serverId) {
  const cached = readFreshCachedAgents(global, serverId);
  if (cached) return cached;
  const apiGet = global?.Api?.get;
  if (typeof apiGet !== 'function') return [];

  const cacheKey = serverId;
  const existing = agentFetchInflight.get(cacheKey);
  if (existing && existing.apiGet === apiGet) return existing.promise;

  const epoch = agentCacheEpoch;
  const promise = Promise.resolve()
    .then(() => apiGet(nodeUrl(global, serverId, '/api/workspace/agents')))
    .then((data) => {
      const rawAgents = Array.isArray(data?.agents)
        ? data.agents
        : (Array.isArray(data?.data?.agents) ? data.data.agents : []);
      const list = rawAgents.filter((a) => a && typeof a.id === 'string' && a.id);
      const cur = agentFetchInflight.get(cacheKey);
      if (epoch === agentCacheEpoch && (!cur || cur.promise === promise)) {
        agentListCache.set(cacheKey, { at: Date.now(), apiGet, agents: list });
      }
      return list;
    })
    .catch(() => [])
    .finally(() => {
      const cur = agentFetchInflight.get(cacheKey);
      if (cur && cur.promise === promise) agentFetchInflight.delete(cacheKey);
    });

  agentFetchInflight.set(cacheKey, { apiGet, promise });
  return promise;
}

function normalizeBrowserPayload(raw) {
  const value = String(raw || '').trim();
  if (!value) return {};
  const portOnly = /^:?(\d{1,5})(?:([/?#].*))?$/.exec(value);
  if (portOnly) {
    const port = Number(portOnly[1]);
    if (port >= 1 && port <= 65535) {
      return { url: `http://localhost:${port}${portOnly[2] || ''}` };
    }
  }
  if (/^(localhost|127\.|0\.0\.0\.0|\[::1\])(?::\d{1,5})?(?:[/?#].*)?$/i.test(value)) {
    return { url: `http://${value}` };
  }
  return { url: value };
}

function getFocusableElements(container) {
  return Array.from(
    container.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'),
  ).filter((node) => !node.hidden && !node.closest('[hidden]'));
}

function collectKnownPorts(global, serverId, apiData) {
  const ports = new Map();
  const statusSessions = global?.__anymuxStatus?.sessions || [];
  for (const session of statusSessions) {
    for (const win of session?.windowDetails || []) {
      for (const pane of win?.panes || []) {
        for (const port of pane?.ports || []) {
          if (port) ports.set(Number(port), { port: Number(port), label: pane.command || '' });
        }
      }
    }
  }
  if (apiData?.byPane) {
    for (const paneInfo of Object.values(apiData.byPane)) {
      for (const port of paneInfo?.ports || []) {
        if (port) ports.set(Number(port), { port: Number(port), label: paneInfo.command || ports.get(Number(port))?.label || '' });
      }
    }
  }
  if (Array.isArray(apiData?.ports)) {
    for (const entry of apiData.ports) {
      const p = typeof entry === 'number' ? entry : Number(entry?.port);
      if (p) ports.set(p, { port: p, label: entry?.command || ports.get(p)?.label || '' });
    }
  }
  const ownPort = serverId === 'local' ? Number(global?.location?.port) : 0;
  return [...ports.values()]
    .filter((item) => item.port > 0 && (!ownPort || item.port !== ownPort))
    .sort((a, b) => a.port - b.port)
    .slice(0, 8);
}

async function populateSuggestions({ global, serverId, paneId, defaultCwd, paramInput, suggestions, spec, isClosedOrStale }) {
  suggestions.replaceChildren();
  if (!spec?.paramType) {
    suggestions.hidden = true;
    return;
  }

  const addChip = (text, value) => {
    const chip = global.document.createElement('button');
    chip.type = 'button';
    chip.className = 'wb-pane-picker-chip';
    chip.textContent = text;
    chip.title = value;
    chip.addEventListener('click', () => {
      paramInput.value = value;
      paramInput.focus();
    });
    suggestions.append(chip);
  };

  if (spec.paramType === 'url') {
    for (const item of collectKnownPorts(global, serverId, null)) {
      addChip(item.label ? `:${item.port} · ${item.label}` : `:${item.port}`, `http://localhost:${item.port}`);
    }
    suggestions.hidden = suggestions.childElementCount === 0;
    if (typeof global.Api?.get === 'function') {
      try {
        const data = await global.Api.get(nodeUrl(global, serverId, '/api/ports'));
        if (isClosedOrStale()) return;
        suggestions.replaceChildren();
        for (const item of collectKnownPorts(global, serverId, data)) {
          addChip(item.label ? `:${item.port} · ${item.label}` : `:${item.port}`, `http://localhost:${item.port}`);
        }
        suggestions.hidden = suggestions.childElementCount === 0;
      } catch { /* best effort */ }
    }
    return;
  }

  if (spec.paramType === 'path') {
    if (defaultCwd) addChip('当前目录: ' + defaultCwd, defaultCwd);
    addChip('工作区根目录 (.)', '.');
    suggestions.hidden = false;
    if (typeof global.Api?.get === 'function') {
      try {
        const qs = '?path=.' + (paneId ? '&paneId=' + encodeURIComponent(paneId) : '');
        const data = await global.Api.get(nodeUrl(global, serverId, '/api/files/index' + qs));
        if (isClosedOrStale()) return;
        const root = typeof data?.root === 'string' ? data.root.replace(/\/$/, '') : '';
        const files = Array.isArray(data?.files) ? data.files : [];
        const docsFirst = [
          ...files.filter((f) => /\.(md|mdx|txt)$/i.test(f)),
          ...files.filter((f) => !/\.(md|mdx|txt)$/i.test(f)),
        ].slice(0, 6);
        for (const rel of docsFirst) {
          addChip(rel, root ? `${root}/${rel}` : rel);
        }
        suggestions.hidden = suggestions.childElementCount === 0;
      } catch { /* best effort */ }
    }
    return;
  }

  if (spec.paramType === 'git') {
    if (defaultCwd) addChip(defaultCwd, defaultCwd);
    suggestions.hidden = suggestions.childElementCount === 0;
    if (typeof global.Api?.get === 'function') {
      try {
        const qs = '?path=.' + (paneId ? '&paneId=' + encodeURIComponent(paneId) : '');
        const status = await global.Api.get(nodeUrl(global, serverId, '/api/git/status' + qs));
        if (isClosedOrStale()) return;
        if (status?.root) {
          suggestions.replaceChildren();
          addChip('Git 仓库: ' + status.root, status.root);
          if (!paramInput.value.trim()) paramInput.value = status.root;
        }
        suggestions.hidden = suggestions.childElementCount === 0;
      } catch { /* best effort */ }
    }
  }
}

const STAGE_HOST_SELECTOR = '.seam-cockpit-layout, .seam-edge-stage, .seam-deck-stage, .seam-ribbon-wrap, .seam-workplane-viewport, .wb-stage';
const SCROLL_CLIP_SELECTOR = '.seam-cockpit-wing, .seam-edge-drawer, .seam-ribbon-track, .seam-ribbon-mini-panes';
const TRIGGER_SELECTOR_CANDIDATES = Object.freeze([
  '.seam-wing-add-slot',
  '.seam-wing-add-rail',
  '.seam-edge-add',
  '.seam-deck-add-cap',
  '.seam-ribbon-add-col',
  '.seam-ribbon-mini-add',
  '.seam-wp-pill.is-add',
  '[data-stage-action="add-pane"]',
]);

function normalizeAnchorRect(raw) {
  if (!raw) return null;
  const left = Number(raw.left) || 0;
  const top = Number(raw.top) || 0;
  const width = Number(raw.width) || 0;
  const height = Number(raw.height) || 0;
  if (!(width > 0 || height > 0)) return null;
  const right = Number.isFinite(raw.right) ? raw.right : (left + width);
  const bottom = Number.isFinite(raw.bottom) ? raw.bottom : (top + height);
  return { left, top, right, bottom, width, height };
}

function classifyAnchorTrigger(anchorEl, rect, winW) {
  const isSideTrigger = Boolean(
    anchorEl.matches?.('.seam-wing-add-slot, .seam-wing-add-rail, .seam-edge-add, .seam-ribbon-add-col')
    || anchorEl.closest?.('.seam-cockpit-wing, .seam-edge-strip, .seam-edge-drawer'),
  );
  if (isSideTrigger) {
    let side;
    if (anchorEl.closest?.('.seam-cockpit-layout.wing-left, .seam-cockpit-wing.wing-side-left')) {
      side = 'left';
    } else if (anchorEl.closest?.('.seam-cockpit-wing, .seam-cockpit-layout, .seam-edge-strip, .seam-edge-drawer, .seam-edge-stage')) {
      side = 'right';
    } else {
      side = (rect.left + rect.width / 2) < winW / 2 ? 'left' : 'right';
    }
    return { placementKind: 'side', side };
  }
  const placementKind = anchorEl.matches?.('.seam-deck-add-cap') ? 'center-below' : 'vertical';
  return { placementKind, side: null };
}

function captureAnchorMeta(anchorEl) {
  if (!anchorEl) return null;
  const stageHost = anchorEl.closest?.(STAGE_HOST_SELECTOR) || null;
  const triggerSelector = TRIGGER_SELECTOR_CANDIDATES.find((sel) => anchorEl.matches?.(sel)) || null;
  const fromEdgeDrawer = Boolean(anchorEl.closest?.('.seam-edge-drawer'));
  return stageHost && triggerSelector ? { stageHost, triggerSelector, fromEdgeDrawer } : null;
}

function resolveAnchorMetrics(global, anchorEl) {
  const winW = Number(global?.innerWidth || 1280);
  const winH = Number(global?.innerHeight || 800);
  if (!anchorEl?.isConnected || typeof anchorEl.getBoundingClientRect !== 'function') {
    return null;
  }
  if (anchorEl.closest?.('.seam-edge-drawer:not(.is-open)')) {
    return null;
  }
  const rect = normalizeAnchorRect(anchorEl.getBoundingClientRect());
  if (!rect) return null;
  const intersectsViewport = rect.right > 0 && rect.left < winW && rect.bottom > 0 && rect.top < winH;
  if (!intersectsViewport) return null;
  const scrollClip = anchorEl.closest?.(SCROLL_CLIP_SELECTOR);
  const clipRect = scrollClip && typeof scrollClip.getBoundingClientRect === 'function'
    ? normalizeAnchorRect(scrollClip.getBoundingClientRect())
    : null;
  if (clipRect) {
    const visibleInClip = rect.right > clipRect.left && rect.left < clipRect.right
      && rect.bottom > clipRect.top && rect.top < clipRect.bottom;
    if (!visibleInClip) return null;
  }
  return {
    rect,
    ...classifyAnchorTrigger(anchorEl, rect, winW),
  };
}

function findReplacementAnchor(global, state) {
  const meta = state?.meta;
  if (!meta?.stageHost?.isConnected || !meta.triggerSelector) return null;
  if (meta.fromEdgeDrawer) {
    const drawer = meta.stageHost.querySelector?.('.seam-edge-drawer');
    if (drawer && !drawer.classList?.contains('is-open')) return null;
  }
  const candidate = meta.stageHost.querySelector?.(meta.triggerSelector);
  if (!candidate) return null;
  const metrics = resolveAnchorMetrics(global, candidate);
  if (!metrics) return null;
  return { el: candidate, metrics };
}

/**
 * Resolve fresh anchor geometry when connected and visible; rebinds recreated stage triggers
 * after view refreshes and keeps the last valid snapshot when detached or scrolled/slid offscreen.
 */
function inspectAnchorGeometry(global, anchorState) {
  const el = anchorState?.el || null;
  const prevSnapshot = anchorState?.snapshot || null;
  const direct = resolveAnchorMetrics(global, el);
  if (direct) {
    return {
      el,
      meta: anchorState?.meta || captureAnchorMeta(el),
      snapshot: direct,
    };
  }
  if (!el?.isConnected) {
    const rebound = findReplacementAnchor(global, anchorState);
    if (rebound) {
      return {
        el: rebound.el,
        meta: captureAnchorMeta(rebound.el) || anchorState?.meta || null,
        snapshot: rebound.metrics,
      };
    }
  }
  return {
    el,
    meta: anchorState?.meta || null,
    snapshot: prevSnapshot,
  };
}

function positionPopover(global, box, anchorState) {
  const winW = Number(global?.innerWidth || 1280);
  const winH = Number(global?.innerHeight || 800);
  const topMargin = 52;
  const sideMargin = 10;
  const bottomMargin = 12;
  const sideGap = 8;
  const verticalGap = 6;
  const popW = Math.min(272, Math.max(236, winW - sideMargin * 2));
  const maxAvailH = Math.max(0, winH - topMargin - bottomMargin);

  box.style.position = 'fixed';
  box.style.transform = '';
  // Reset any earlier maxHeight constraint before reading intrinsic layout height.
  box.style.maxHeight = maxAvailH + 'px';
  const measuredH = Math.min(box.offsetHeight || 280, maxAvailH);

  const nextState = inspectAnchorGeometry(global, anchorState);
  const snap = nextState.snapshot;

  if (!snap) {
    let top = Math.max(topMargin, Math.min(84, Math.round(winH * 0.14)));
    if (top + measuredH > winH - bottomMargin) {
      top = Math.max(topMargin, winH - bottomMargin - measuredH);
    }
    const maxH = Math.max(0, Math.min(maxAvailH, winH - top - bottomMargin));
    box.style.left = Math.max(sideMargin, Math.round((winW - popW) / 2)) + 'px';
    box.style.top = Math.round(top) + 'px';
    box.style.maxHeight = Math.round(maxH) + 'px';
    box.style.transformOrigin = 'top center';
    return nextState;
  }

  const { rect, placementKind, side } = snap;

  if (placementKind === 'side') {
    let left;
    const rightCandidate = rect.right + sideGap;
    const leftCandidate = rect.left - popW - sideGap;
    if (side === 'left') {
      if (rightCandidate + popW <= winW - sideMargin) {
        left = rightCandidate;
      } else if (leftCandidate >= sideMargin || (rect.left - sideMargin) > (winW - sideMargin - rect.right)) {
        left = leftCandidate;
      } else {
        left = rightCandidate;
      }
    } else if (leftCandidate >= sideMargin) {
      left = leftCandidate;
    } else if (rightCandidate + popW <= winW - sideMargin || (winW - sideMargin - rect.right) > (rect.left - sideMargin)) {
      left = rightCandidate;
    } else {
      left = leftCandidate;
    }
    left = Math.max(sideMargin, Math.min(left, winW - popW - sideMargin));

    let top;
    let originY;
    const maxTop = Math.max(topMargin, winH - bottomMargin - measuredH);
    if (rect.height > 120) {
      top = Math.max(topMargin, Math.min(rect.top + (rect.height - measuredH) / 2, maxTop));
      originY = 'center';
    } else {
      // Keep top-aligned and nudge upward minimally via maxTop instead of flipping above the trigger.
      const topStart = Math.max(topMargin, rect.top);
      top = Math.max(topMargin, Math.min(topStart, maxTop));
      originY = top < topStart ? 'bottom' : 'top';
    }

    const maxH = Math.max(0, Math.min(maxAvailH, winH - bottomMargin - top));
    const originX = left >= rect.right ? 'left' : 'right';
    box.style.left = Math.round(left) + 'px';
    box.style.top = Math.round(top) + 'px';
    box.style.maxHeight = Math.round(maxH) + 'px';
    box.style.transformOrigin = `${originX} ${originY}`;
    return nextState;
  }

  let left;
  if (placementKind === 'center-below') {
    left = rect.left + (rect.width - popW) / 2;
  } else {
    left = (rect.left + rect.width / 2) >= winW / 2 ? (rect.right - popW) : rect.left;
  }
  left = Math.max(sideMargin, Math.min(left, winW - popW - sideMargin));

  const availBelow = Math.max(0, winH - bottomMargin - (rect.bottom + verticalGap));
  const availAbove = Math.max(0, (rect.top - verticalGap) - topMargin);
  let top;
  let maxH;
  let originY;
  if (availBelow >= measuredH || availBelow >= availAbove) {
    top = Math.max(topMargin, Math.min(rect.bottom + verticalGap, Math.max(topMargin, winH - bottomMargin)));
    maxH = Math.max(0, Math.min(maxAvailH, winH - bottomMargin - top));
    originY = 'top';
  } else {
    maxH = Math.min(maxAvailH, availAbove);
    top = Math.max(topMargin, rect.top - verticalGap - Math.min(measuredH, maxH));
    originY = 'bottom';
  }

  const originX = placementKind === 'center-below'
    ? 'center'
    : ((rect.left + rect.width / 2) >= winW / 2 ? 'right' : 'left');
  box.style.left = Math.round(left) + 'px';
  box.style.top = Math.round(top) + 'px';
  box.style.maxHeight = Math.round(maxH) + 'px';
  box.style.transformOrigin = `${originX} ${originY}`;
  return nextState;
}

function renderMobileSheet({
  global, doc, resolve, prevFocus, options, currentDirection, maxLabelLen, serverId, paneId, defaultCwd, defaultPayload,
}) {
  const isSwitchMode = Boolean(options.mode === 'switch' || options.hideAgents);
  const visibleKinds = MOBILE_PANE_PICKER_KINDS
    .map((k) => PANE_PICKER_KINDS.find((item) => item.kind === k))
    .filter(Boolean);
  const titleText = options.title || '新建 / 打开';
  let currentKind = visibleKinds.some((item) => item.kind === options.defaultKind) ? options.defaultKind : 'terminal';
  let closed = false;
  let suggestionToken = 0;

  const overlay = doc.createElement('div');
  overlay.className = 'modal-overlay wb-pane-picker-overlay is-mobile-sheet';

  const box = doc.createElement('div');
  box.className = 'modal-box wb-pane-picker-box';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  const titleId = 'wb-pane-picker-title-' + Date.now();
  box.setAttribute('aria-labelledby', titleId);

  const head = doc.createElement('div');
  head.className = 'wb-pane-picker-head';
  const titleEl = doc.createElement('h2');
  titleEl.id = titleId;
  titleEl.className = 'wb-pane-picker-title';
  titleEl.textContent = titleText;
  head.append(titleEl);
  box.append(head);

  const grid = doc.createElement('div');
  grid.className = 'wb-pane-picker-grid';
  grid.setAttribute('role', 'listbox');
  grid.setAttribute('aria-label', '窗格类型');

  const cardEls = [];
  for (const spec of visibleKinds) {
    const card = doc.createElement('button');
    card.type = 'button';
    card.className = 'wb-pane-picker-card';
    card.dataset.pickerKind = spec.kind;
    card.setAttribute('role', 'option');

    const iconWrap = doc.createElement('span');
    iconWrap.className = 'wb-pane-picker-card-icon';
    iconWrap.innerHTML = kindIconSvg(global, spec.kind, 18);

    const body = doc.createElement('span');
    body.className = 'wb-pane-picker-card-body';
    const labelEl = doc.createElement('span');
    labelEl.className = 'wb-pane-picker-card-label';
    labelEl.textContent = spec.label;
    const descEl = doc.createElement('span');
    descEl.className = 'wb-pane-picker-card-desc';
    descEl.textContent = spec.desc;
    body.append(labelEl, descEl);

    card.append(iconWrap, body);
    card.addEventListener('click', () => {
      selectKind(spec.kind);
    });
    cardEls.push(card);
    grid.append(card);
  }
  box.append(grid);

  const config = doc.createElement('div');
  config.className = 'wb-pane-picker-config';

  const paramRow = doc.createElement('div');
  paramRow.className = 'wb-pane-picker-param-row';
  const paramInput = doc.createElement('input');
  paramInput.type = 'text';
  paramInput.className = 'modal-input wb-pane-picker-param';
  const suggestions = doc.createElement('div');
  suggestions.className = 'wb-pane-picker-suggestions';
  paramRow.append(paramInput, suggestions);

  const labelInput = doc.createElement('input');
  labelInput.type = 'text';
  labelInput.className = 'wb-pane-picker-label';
  labelInput.maxLength = maxLabelLen;
  labelInput.value = typeof options.defaultLabel === 'string' ? options.defaultLabel.slice(0, maxLabelLen) : '';

  config.append(paramRow, labelInput);
  box.append(config);

  const agentDivider = doc.createElement('div');
  agentDivider.className = 'wb-pane-picker-divider';
  agentDivider.hidden = true;
  const agentsWrap = doc.createElement('div');
  agentsWrap.className = 'wb-pane-picker-agents is-mobile';
  agentsWrap.setAttribute('role', 'listbox');
  agentsWrap.setAttribute('aria-label', 'Agent');
  agentsWrap.hidden = true;
  box.append(agentDivider, agentsWrap);

  const actions = doc.createElement('div');
  actions.className = 'modal-actions';
  const cancelBtn = doc.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'modal-btn wb-pane-picker-cancel';
  cancelBtn.textContent = '取消';
  cancelBtn.addEventListener('click', () => close(null));
  const confirmBtn = doc.createElement('button');
  confirmBtn.type = 'button';
  confirmBtn.className = 'modal-btn modal-btn-primary wb-pane-picker-confirm';
  confirmBtn.textContent = '创建终端';
  confirmBtn.addEventListener('click', () => submit());
  actions.append(cancelBtn, confirmBtn);
  box.append(actions);

  overlay.append(box);

  let agentPreviewEls = [];
  function syncAgentPreviews() {
    const text = labelInput.value.trim();
    const preview = text ? ('→ ' + text) : '';
    for (const el of agentPreviewEls) el.textContent = preview;
  }
  labelInput.addEventListener('input', syncAgentPreviews);

  function renderAgentRows(agents) {
    agentsWrap.replaceChildren();
    agentPreviewEls = [];
    if (!agents.length) {
      agentDivider.hidden = true;
      agentsWrap.hidden = true;
      return;
    }
    const labelText = labelInput.value.trim();
    const previewText = labelText ? ('→ ' + labelText) : '';
    for (const agent of agents) {
      const row = doc.createElement('button');
      row.type = 'button';
      row.className = 'wb-pane-picker-agent-row';
      row.dataset.pickerAgent = agent.id;
      row.setAttribute('role', 'option');

      const iconWrap = doc.createElement('span');
      iconWrap.className = 'wb-pane-picker-agent-icon';
      iconWrap.innerHTML = agentIconHtml(global, agent);

      const nameEl = doc.createElement('span');
      nameEl.className = 'wb-pane-picker-agent-name';
      nameEl.textContent = agent.label;

      const previewEl = doc.createElement('span');
      previewEl.className = 'wb-pane-picker-agent-preview';
      previewEl.textContent = previewText;
      agentPreviewEls.push(previewEl);

      row.append(iconWrap, nameEl, previewEl);
      row.addEventListener('click', () => {
        const label = labelInput.value.trim().slice(0, maxLabelLen);
        writeRememberedEngine(global, serverId, agent.id);
        close({
          kind: 'terminal',
          agent: agent.id,
          direction: currentDirection,
          label,
          payload: '',
        });
      });
      agentsWrap.append(row);
    }
    agentDivider.hidden = false;
    agentsWrap.hidden = false;
  }

  function selectKind(kind) {
    const spec = visibleKinds.find((item) => item.kind === kind) || visibleKinds[0];
    currentKind = spec.kind;
    for (const card of cardEls) {
      const selected = card.dataset.pickerKind === currentKind;
      card.classList.toggle('is-selected', selected);
      card.setAttribute('aria-selected', String(selected));
    }
    if (spec.paramType) {
      paramRow.hidden = false;
      paramInput.placeholder = spec.placeholder || '';
      paramInput.setAttribute('aria-label', spec.label);
      if (spec.paramType === 'url') {
        paramInput.value = typeof defaultPayload.url === 'string' ? defaultPayload.url : '';
      } else {
        paramInput.value = typeof defaultPayload.path === 'string' ? defaultPayload.path : defaultCwd;
      }
      labelInput.placeholder = '名称（可选）';
    } else {
      paramRow.hidden = true;
      paramInput.value = '';
      suggestions.replaceChildren();
      suggestions.hidden = true;
      labelInput.placeholder = spec.kind === 'terminal'
        ? '名称（可留空，回车立即创建终端）'
        : '窗格名称（可选）';
    }
    confirmBtn.textContent = spec.kind === 'terminal' ? '创建终端' : '打开';
    suggestionToken += 1;
    const token = suggestionToken;
    void populateSuggestions({
      global,
      serverId,
      paneId,
      defaultCwd,
      paramInput,
      suggestions,
      spec,
      isClosedOrStale: () => closed || token !== suggestionToken,
    });
  }

  function submit() {
    const spec = visibleKinds.find((item) => item.kind === currentKind) || visibleKinds[0];
    const label = labelInput.value.trim().slice(0, maxLabelLen);
    const rawParam = paramInput.value.trim();
    const payload = !spec.paramType
      ? ''
      : (spec.paramType === 'url' ? normalizeBrowserPayload(rawParam) : { path: rawParam || defaultCwd || '.' });
    close({
      kind: spec.kind,
      direction: currentDirection,
      label,
      payload,
    });
  }

  const PICKER_BACK_ID = 'wb-pane-picker';
  function close(result, closeOpts) {
    if (closed) return;
    closed = true;
    if (activeClosers.get(doc) === close) activeClosers.delete(doc);
    if (global?.AnymuxBackStack && typeof global.AnymuxBackStack.remove === 'function') {
      global.AnymuxBackStack.remove(PICKER_BACK_ID, { fromPopstate: Boolean(closeOpts && closeOpts.fromPopstate) });
    }
    overlay.remove();
    void prevFocus;
    resolve(result);
  }

  activeClosers.set(doc, close);
  if (global?.AnymuxBackStack && typeof global.AnymuxBackStack.push === 'function') {
    global.AnymuxBackStack.push({
      id: PICKER_BACK_ID,
      level: 3,
      label: titleText,
      onBack: (ctx) => close(null, { fromPopstate: Boolean(ctx && ctx.source === 'popstate') }),
    });
  }

  overlay.addEventListener('pointerdown', (event) => {
    if (event.target === overlay) close(null);
  });
  box.addEventListener('keydown', (event) => {
    if (isComposingEvent(event)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(null);
      return;
    }
    if (event.key === 'Enter' && (event.target === paramInput || event.target === labelInput)) {
      event.preventDefault();
      submit();
      return;
    }
    if (event.key === 'Tab') {
      const focusable = getFocusableElements(box);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (doc.activeElement === first || !box.contains(doc.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && doc.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  selectKind(currentKind);
  if (!isSwitchMode) {
    const cached = readFreshCachedAgents(global, serverId);
    if (cached) renderAgentRows(cached);
    else {
      void fetchInstalledAgents(global, serverId).then((agents) => {
        if (!closed) renderAgentRows(agents);
      });
    }
  }
  doc.body.append(overlay);
}

function renderDesktopPopover({
  global, doc, resolve, prevFocus, options, currentDirection, maxLabelLen, serverId, paneId, defaultCwd, dockTabs, defaultPayload,
}) {
  const isSwitchMode = Boolean(options.mode === 'switch' || options.hideAgents || options.hidePlacement);
  let currentKind = PANE_PICKER_KINDS.some((item) => item.kind === options.defaultKind) ? options.defaultKind : 'terminal';
  const explicitKind = Boolean(options.defaultKind && options.defaultKind !== 'terminal');
  let defaultAgent = null;
  let agentRowEntries = [];
  let kbdIndex = -1;
  let closed = false;
  let suggestionToken = 0;

  const box = doc.createElement('div');
  box.className = 'wb-pane-picker-popover wb-pane-picker-box';
  box.setAttribute('role', 'dialog');
  let anchorState = {
    el: options.anchorEl || null,
    meta: captureAnchorMeta(options.anchorEl || null),
    snapshot: null,
  };
  let scrollRafId = null;
  const cancelScrollReposition = () => {
    if (scrollRafId == null) return;
    if (typeof global.cancelAnimationFrame === 'function') global.cancelAnimationFrame(scrollRafId);
    else global.clearTimeout?.(scrollRafId);
    scrollRafId = null;
  };
  const reposition = () => {
    if (closed || !box.isConnected) return;
    anchorState = positionPopover(global, box, anchorState);
  };
  const onAncestorScroll = (event) => {
    if (closed || !box.isConnected) return;
    const target = event?.target;
    if (!target || box.contains(target)) return;
    const isDocScroll = target === doc || target === doc.documentElement || target === doc.body || target === global;
    const activeEl = anchorState.el;
    const hostEl = anchorState.meta?.stageHost;
    const affectsAnchor = isDocScroll || (typeof target.contains === 'function' && (
      activeEl?.isConnected
        ? target.contains(activeEl)
        : Boolean(hostEl?.isConnected && target.contains(hostEl))
    ));
    if (!affectsAnchor || scrollRafId != null) return;
    const schedule = typeof global.requestAnimationFrame === 'function'
      ? (cb) => global.requestAnimationFrame(cb)
      : (cb) => global.setTimeout(cb, 0);
    scrollRafId = schedule(() => {
      scrollRafId = null;
      reposition();
    });
  };
  const titleId = 'wb-pane-picker-title-' + Date.now();
  box.setAttribute('aria-labelledby', titleId);

  const a11yTitle = doc.createElement('span');
  a11yTitle.id = titleId;
  a11yTitle.className = 'wb-pane-picker-sr-title';
  a11yTitle.textContent = options.title || (isSwitchMode ? '切换窗格类型' : '新建 / 分窗');
  box.append(a11yTitle);

  // Scheme 1: mimicked pane title header
  const titleHead = doc.createElement('div');
  titleHead.className = 'wb-pane-picker-titlehead';

  const titleIcon = doc.createElement('span');
  titleIcon.className = 'wb-pane-picker-titlehead-icon';
  titleIcon.setAttribute('aria-hidden', 'true');

  const labelInput = doc.createElement('input');
  labelInput.type = 'text';
  labelInput.className = 'wb-pane-picker-label';
  labelInput.maxLength = maxLabelLen;
  labelInput.value = typeof options.defaultLabel === 'string' ? options.defaultLabel.slice(0, maxLabelLen) : '';
  labelInput.placeholder = isSwitchMode ? '窗格名称（可选）' : '窗格名称（留空默认）';
  labelInput.setAttribute('aria-label', '窗格名称');

  const confirmBtn = doc.createElement('button');
  confirmBtn.type = 'button';
  confirmBtn.className = 'wb-pane-picker-confirm';
  confirmBtn.textContent = isSwitchMode ? '切换类型' : '↵';
  confirmBtn.title = isSwitchMode ? '切换窗格类型' : '创建';
  confirmBtn.setAttribute('aria-label', isSwitchMode ? '切换窗格类型' : '创建');
  if (isSwitchMode) confirmBtn.classList.add('is-text-confirm');

  titleHead.append(titleIcon, labelInput, confirmBtn);
  box.append(titleHead);

  // Expandable inline parameter row for rich kinds needing input (browser/doc, and diff in switch mode)
  const paramRow = doc.createElement('div');
  paramRow.className = 'wb-pane-picker-param-row';
  paramRow.hidden = true;
  const paramLine = doc.createElement('div');
  paramLine.className = 'wb-pane-picker-param-line';
  const paramInput = doc.createElement('input');
  paramInput.type = 'text';
  paramInput.className = 'modal-input wb-pane-picker-param';
  const paramCloseBtn = doc.createElement('button');
  paramCloseBtn.type = 'button';
  paramCloseBtn.className = 'wb-pane-picker-param-close';
  paramCloseBtn.textContent = '×';
  paramCloseBtn.title = '收起参数';
  paramCloseBtn.setAttribute('aria-label', '收起参数');
  paramCloseBtn.hidden = isSwitchMode;
  paramLine.append(paramInput, paramCloseBtn);
  const suggestions = doc.createElement('div');
  suggestions.className = 'wb-pane-picker-suggestions';
  suggestions.hidden = true;
  paramRow.append(paramLine, suggestions);
  box.append(paramRow);

  // Compact icon strip + expandable low-frequency tool grid
  const toolsSection = doc.createElement('div');
  toolsSection.className = 'wb-pane-picker-tools';

  const iconBar = doc.createElement('div');
  iconBar.className = 'wb-pane-picker-iconbar';
  iconBar.setAttribute('role', 'listbox');
  iconBar.setAttribute('aria-label', '窗格类型');

  const moreGrid = doc.createElement('div');
  moreGrid.className = 'wb-pane-picker-more-grid';
  moreGrid.hidden = true;

  const toolButtons = new Map();
  function makeToolButton(spec, { compact = false } = {}) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = compact ? 'wb-pane-picker-iconbtn is-more-item' : 'wb-pane-picker-iconbtn';
    btn.dataset.pickerKind = spec.kind;
    btn.setAttribute('role', 'option');
    btn.title = spec.label;

    const iconSpan = doc.createElement('span');
    iconSpan.className = 'wb-pane-picker-iconbtn-svg';
    iconSpan.innerHTML = kindIconSvg(global, spec.kind, 16);

    const textSpan = doc.createElement('span');
    textSpan.className = 'wb-pane-picker-iconbtn-label';
    textSpan.textContent = spec.shortLabel || spec.label;

    btn.append(iconSpan, textSpan);
    btn.addEventListener('click', () => handleKindClick(spec));
    btn.addEventListener('dblclick', () => {
      if (isSwitchMode) {
        currentKind = spec.kind;
        submit();
      }
    });
    toolButtons.set(spec.kind, btn);
    return btn;
  }

  for (const kind of DESKTOP_PRIMARY_KINDS) {
    const spec = PANE_PICKER_KINDS.find((k) => k.kind === kind);
    if (spec) iconBar.append(makeToolButton(spec));
  }

  const moreBtn = doc.createElement('button');
  moreBtn.type = 'button';
  moreBtn.className = 'wb-pane-picker-iconbtn wb-pane-picker-more-btn';
  moreBtn.title = '更多工具';
  moreBtn.setAttribute('aria-expanded', 'false');
  const moreSvg = doc.createElement('span');
  moreSvg.className = 'wb-pane-picker-iconbtn-svg';
  moreSvg.innerHTML = uiIconSvg(global, 'ellipsis', 'ellipsis', 16);
  const moreLbl = doc.createElement('span');
  moreLbl.className = 'wb-pane-picker-iconbtn-label';
  moreLbl.textContent = '更多';
  moreBtn.append(moreSvg, moreLbl);
  moreBtn.addEventListener('click', () => {
    const nextOpen = moreGrid.hidden;
    moreGrid.hidden = !nextOpen;
    moreBtn.classList.toggle('is-open', nextOpen);
    moreBtn.setAttribute('aria-expanded', String(nextOpen));
    reposition();
  });
  iconBar.append(moreBtn);

  for (const kind of DESKTOP_MORE_KINDS) {
    const spec = PANE_PICKER_KINDS.find((k) => k.kind === kind);
    if (spec) moreGrid.append(makeToolButton(spec, { compact: true }));
  }

  toolsSection.append(iconBar, moreGrid);
  box.append(toolsSection);

  // Hairline divider + installed agents list (hidden in switch mode or when none detected)
  const agentDivider = doc.createElement('div');
  agentDivider.className = 'wb-pane-picker-divider';
  agentDivider.hidden = true;
  const agentsWrap = doc.createElement('div');
  agentsWrap.className = 'wb-pane-picker-agents';
  agentsWrap.setAttribute('role', 'listbox');
  agentsWrap.setAttribute('aria-label', 'Agent');
  agentsWrap.hidden = true;
  box.append(agentDivider, agentsWrap);

  // Optional right-dock tab promotion drawer at bottom (collapsed by default to keep popover compact)
  if (!isSwitchMode && dockTabs.length > 0) {
    const dockSection = doc.createElement('div');
    dockSection.className = 'wb-pane-picker-dock';

    const dockToggle = doc.createElement('button');
    dockToggle.type = 'button';
    dockToggle.className = 'wb-pane-picker-dock-toggle';
    dockToggle.setAttribute('aria-expanded', 'false');
    const toggleTitle = doc.createElement('span');
    toggleTitle.textContent = '从右侧栏移入';
    const toggleMeta = doc.createElement('span');
    toggleMeta.className = 'wb-pane-picker-dock-meta';
    toggleMeta.textContent = `${dockTabs.length} ▸`;
    dockToggle.append(toggleTitle, toggleMeta);

    const dockList = doc.createElement('div');
    dockList.className = 'wb-pane-picker-dock-list';
    dockList.hidden = true;

    dockToggle.addEventListener('click', () => {
      const opening = dockList.hidden;
      dockList.hidden = !opening;
      dockToggle.setAttribute('aria-expanded', String(opening));
      toggleMeta.textContent = `${dockTabs.length} ${opening ? '▾' : '▸'}`;
      reposition();
    });

    for (const tab of dockTabs) {
      const chip = doc.createElement('button');
      chip.type = 'button';
      chip.className = 'wb-pane-picker-chip is-dock-tab';
      const dockKind = tab.richKind
        || (tab.kind && tab.kind !== 'dock-tab' ? tab.kind : '')
        || (tab.tabType === 'file' ? 'doc' : '');
      if (tab.tabId != null) chip.dataset.dockTabId = String(tab.tabId);
      if (dockKind) chip.dataset.dockKind = dockKind;
      const badge = doc.createElement('span');
      badge.className = 'wb-pane-picker-chip-badge';
      badge.textContent = DOCK_KIND_BADGES[dockKind] || '标签';
      const text = doc.createElement('span');
      text.className = 'wb-pane-picker-chip-text';
      text.textContent = tab.label || tab.path || tab.payload?.path || tab.payload?.url || dockKind || '标签';
      chip.append(badge, text);
      chip.addEventListener('click', () => {
        close({ action: 'promote-dock', dockTab: tab, direction: currentDirection });
      });
      dockList.append(chip);
    }
    dockSection.append(dockToggle, dockList);
    box.append(dockSection);
  }

  function syncTitleHeadIcon() {
    if (currentKind !== 'terminal') {
      titleIcon.innerHTML = kindIconSvg(global, currentKind, 15);
      return;
    }
    if (!isSwitchMode && kbdIndex >= 0 && agentRowEntries[kbdIndex]) {
      titleIcon.innerHTML = agentIconHtml(global, agentRowEntries[kbdIndex].agent);
      return;
    }
    if (!isSwitchMode && defaultAgent) {
      titleIcon.innerHTML = agentIconHtml(global, defaultAgent);
      return;
    }
    titleIcon.innerHTML = kindIconSvg(global, 'terminal', 15);
  }

  function syncToolButtons() {
    for (const [kind, btn] of toolButtons.entries()) {
      const selected = kind === currentKind && (isSwitchMode || !paramRow.hidden);
      btn.classList.toggle('is-selected', selected);
      btn.setAttribute('aria-selected', String(selected));
    }
  }

  function syncAgentPreviews() {
    const trimmed = labelInput.value.trim();
    const preview = trimmed ? ('→ ' + trimmed) : '';
    for (const entry of agentRowEntries) {
      entry.previewEl.textContent = preview;
    }
  }
  labelInput.addEventListener('input', syncAgentPreviews);

  function setKbdIndex(nextIdx) {
    kbdIndex = nextIdx;
    agentRowEntries.forEach((entry, i) => {
      const active = i === kbdIndex;
      entry.row.classList.toggle('is-kbd-active', active);
      entry.row.setAttribute('aria-selected', String(active));
    });
    if (kbdIndex >= 0) {
      agentRowEntries[kbdIndex]?.row?.scrollIntoView?.({ block: 'nearest' });
    }
    syncTitleHeadIcon();
  }

  function renderAgentRows(agents) {
    agentsWrap.replaceChildren();
    agentRowEntries = [];

    if (!isSwitchMode && !explicitKind && (!options.defaultKind || options.defaultKind === 'terminal')) {
      const remembered = readRememberedEngine(global, serverId);
      defaultAgent = remembered && remembered !== 'terminal'
        ? (agents.find((a) => a.id === remembered) || null)
        : null;
    } else {
      defaultAgent = null;
    }

    syncTitleHeadIcon();

    if (isSwitchMode || !agents.length) {
      agentDivider.hidden = true;
      agentsWrap.hidden = true;
      return;
    }

    const trimmed = labelInput.value.trim();
    const preview = trimmed ? ('→ ' + trimmed) : '';

    for (const agent of agents) {
      const row = doc.createElement('button');
      row.type = 'button';
      row.className = 'wb-pane-picker-agent-row';
      if (defaultAgent && defaultAgent.id === agent.id) row.classList.add('is-default');
      row.dataset.pickerAgent = agent.id;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false');

      const iconWrap = doc.createElement('span');
      iconWrap.className = 'wb-pane-picker-agent-icon';
      iconWrap.innerHTML = agentIconHtml(global, agent);

      const nameEl = doc.createElement('span');
      nameEl.className = 'wb-pane-picker-agent-name';
      nameEl.textContent = agent.label;

      const previewEl = doc.createElement('span');
      previewEl.className = 'wb-pane-picker-agent-preview';
      previewEl.textContent = preview;

      row.append(iconWrap, nameEl, previewEl);
      row.addEventListener('click', () => launchAgent(agent.id));
      agentsWrap.append(row);
      agentRowEntries.push({ agent, row, previewEl });
    }
    agentDivider.hidden = false;
    agentsWrap.hidden = false;
    reposition();
  }

  function needsInlineParam(kind) {
    if (kind === 'browser' || kind === 'doc') return true;
    return isSwitchMode && kind === 'diff';
  }

  function collapseParamRow({ focusLabel = false } = {}) {
    suggestionToken += 1;
    currentKind = 'terminal';
    paramRow.hidden = true;
    paramInput.value = '';
    suggestions.replaceChildren();
    suggestions.hidden = true;
    syncToolButtons();
    syncTitleHeadIcon();
    reposition();
    if (focusLabel) labelInput.focus({ preventScroll: true });
  }

  function selectKind(kind, { focusInput = false } = {}) {
    const spec = PANE_PICKER_KINDS.find((item) => item.kind === kind) || PANE_PICKER_KINDS[0];
    currentKind = spec.kind;
    if (DESKTOP_MORE_KINDS.includes(spec.kind) && moreGrid.hidden) {
      moreGrid.hidden = false;
      moreBtn.classList.add('is-open');
      moreBtn.setAttribute('aria-expanded', 'true');
    }
    const showParam = needsInlineParam(spec.kind);
    paramRow.hidden = !showParam;
    setKbdIndex(-1);
    syncToolButtons();
    syncTitleHeadIcon();

    if (showParam) {
      paramInput.placeholder = spec.placeholder || '';
      paramInput.setAttribute('aria-label', spec.label);
      if (spec.paramType === 'url') {
        paramInput.value = typeof defaultPayload.url === 'string' ? defaultPayload.url : '';
      } else {
        paramInput.value = typeof defaultPayload.path === 'string' ? defaultPayload.path : defaultCwd;
      }
      suggestionToken += 1;
      const token = suggestionToken;
      void populateSuggestions({
        global,
        serverId,
        paneId,
        defaultCwd,
        paramInput,
        suggestions,
        spec,
        isClosedOrStale: () => closed || token !== suggestionToken,
      }).then(() => {
        if (!closed && token === suggestionToken) reposition();
      });
      reposition();
      if (focusInput) paramInput.focus({ preventScroll: true });
    } else {
      suggestionToken += 1;
      paramInput.value = '';
      suggestions.replaceChildren();
      suggestions.hidden = true;
      reposition();
      if (focusInput) labelInput.focus({ preventScroll: true });
    }
  }

  function handleKindClick(spec) {
    if (isSwitchMode) {
      selectKind(spec.kind, { focusInput: true });
      return;
    }
    if (needsInlineParam(spec.kind)) {
      if (currentKind === spec.kind && !paramRow.hidden) {
        collapseParamRow({ focusLabel: true });
      } else {
        selectKind(spec.kind, { focusInput: true });
      }
      return;
    }
    const label = labelInput.value.trim().slice(0, maxLabelLen);
    if (spec.kind === 'terminal') {
      writeRememberedEngine(global, serverId, 'terminal');
      close({
        kind: 'terminal',
        direction: currentDirection,
        label,
        payload: '',
      });
      return;
    }
    close({
      kind: spec.kind,
      direction: currentDirection,
      label,
      payload: '',
    });
  }

  function launchAgent(agentId) {
    const label = labelInput.value.trim().slice(0, maxLabelLen);
    writeRememberedEngine(global, serverId, agentId);
    close({
      kind: 'terminal',
      agent: agentId,
      direction: currentDirection,
      label,
      payload: '',
    });
  }

  function submit() {
    if (!isSwitchMode && paramRow.hidden && kbdIndex >= 0 && agentRowEntries[kbdIndex]) {
      launchAgent(agentRowEntries[kbdIndex].agent.id);
      return;
    }
    if (!isSwitchMode && paramRow.hidden && currentKind === 'terminal' && defaultAgent) {
      launchAgent(defaultAgent.id);
      return;
    }
    const spec = PANE_PICKER_KINDS.find((item) => item.kind === currentKind) || PANE_PICKER_KINDS[0];
    const label = labelInput.value.trim().slice(0, maxLabelLen);
    const rawParam = paramInput.value.trim();
    const payload = !spec.paramType
      ? ''
      : (spec.paramType === 'url' ? normalizeBrowserPayload(rawParam) : { path: rawParam || defaultCwd || '.' });
    close({
      kind: spec.kind,
      direction: currentDirection,
      label,
      payload,
    });
  }

  function onOutsidePointerDown(event) {
    if (closed) return;
    if (!box.contains(event.target)) close(null);
  }

  function close(result, closeOpts = {}) {
    if (closed) return;
    closed = true;
    cancelScrollReposition();
    if (activeClosers.get(doc) === close) activeClosers.delete(doc);
    doc.removeEventListener('pointerdown', onOutsidePointerDown, true);
    doc.removeEventListener('scroll', onAncestorScroll, true);
    global.removeEventListener?.('resize', reposition);
    box.remove();
    const shouldRestoreFocus = closeOpts.restoreFocus !== false;
    if (shouldRestoreFocus && prevFocus && prevFocus.isConnected !== false && typeof prevFocus.focus === 'function') {
      try { prevFocus.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
    resolve(result);
  }

  activeClosers.set(doc, close);

  paramCloseBtn.addEventListener('click', () => collapseParamRow({ focusLabel: true }));
  confirmBtn.addEventListener('click', () => submit());

  box.addEventListener('keydown', (event) => {
    if (isComposingEvent(event)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (!isSwitchMode && !paramRow.hidden && !explicitKind) {
        collapseParamRow({ focusLabel: true });
      } else {
        close(null);
      }
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (event.target === labelInput && paramRow.hidden && !isSwitchMode && agentRowEntries.length > 0) {
        event.preventDefault();
        const total = agentRowEntries.length + 1; // index 0 maps to -1 (default header engine)
        const curSlot = kbdIndex + 1;
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const nextSlot = (curSlot + delta + total) % total;
        setKbdIndex(nextSlot - 1);
        return;
      }
    }
    if (event.key === 'Enter' && (event.target === labelInput || event.target === paramInput)) {
      event.preventDefault();
      submit();
      return;
    }
    if (event.key === 'Tab') {
      const focusable = getFocusableElements(box);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (doc.activeElement === first || !box.contains(doc.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && doc.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  if (isSwitchMode || explicitKind) {
    selectKind(currentKind, { focusInput: false });
  } else {
    syncToolButtons();
    syncTitleHeadIcon();
  }

  if (!isSwitchMode) {
    const cached = readFreshCachedAgents(global, serverId);
    if (cached) {
      renderAgentRows(cached);
    } else {
      void fetchInstalledAgents(global, serverId).then((agents) => {
        if (!closed) renderAgentRows(agents);
      });
    }
  }

  doc.body.append(box);
  reposition();
  doc.addEventListener('pointerdown', onOutsidePointerDown, true);
  doc.addEventListener('scroll', onAncestorScroll, true);
  global.addEventListener?.('resize', reposition);

  const initialFocus = !paramRow.hidden && explicitKind ? paramInput : labelInput;
  initialFocus.focus({ preventScroll: true });
}

export function openPanePicker(global = globalThis, options = {}) {
  const doc = global?.document;
  if (!doc?.body) return Promise.resolve(null);

  const prevClose = activeClosers.get(doc);
  if (typeof prevClose === 'function') prevClose(null, { restoreFocus: false });

  const mobileSheet = isMobileViewport(global);
  const allowStandalone = Boolean(options.allowStandalone);
  const validDirections = allowStandalone ? ['horizontal', 'vertical', 'standalone'] : ['horizontal', 'vertical'];
  const currentDirection = validDirections.includes(options.defaultDirection) ? options.defaultDirection : 'horizontal';
  const maxLabelLen = Number.isInteger(options.maxLabelLen) && options.maxLabelLen > 0 ? options.maxLabelLen : 64;
  const serverId = options.serverId || 'local';
  const paneId = options.paneId || null;
  const defaultCwd = typeof options.cwd === 'string' ? options.cwd.trim() : '';
  const dockTabs = (!mobileSheet && Array.isArray(options.dockTabs)) ? options.dockTabs.filter(Boolean) : [];
  const defaultPayload = options.defaultPayload && typeof options.defaultPayload === 'object' ? options.defaultPayload : {};

  return new Promise((resolve) => {
    const prevFocus = doc.activeElement && typeof doc.activeElement.focus === 'function' ? doc.activeElement : null;
    const shared = {
      global,
      doc,
      resolve,
      prevFocus,
      options,
      currentDirection,
      maxLabelLen,
      serverId,
      paneId,
      defaultCwd,
      dockTabs,
      defaultPayload,
    };
    if (mobileSheet) renderMobileSheet(shared);
    else renderDesktopPopover(shared);
  });
}
