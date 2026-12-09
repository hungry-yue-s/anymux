// Spatial Stage View Engine: 5 stage modes, 3-tier Spatial Zoom, and 60fps WAAPI FLIP transitions.

export const STAGE_MODES = [
  ['tile', '平铺', '1'],
  ['cockpit', '驾驶舱', '2'],
  ['deck', '纵深卡', '3'],
  ['ribbon', '卷轴', '4'],
  ['workplane', '画布', '5'],
];

export const STAGE_MODE_LABELS = {
  tile: '平铺',
  cockpit: '驾驶舱',
  deck: '纵深卡',
  ribbon: '卷轴',
  workplane: '画布',
};

export const STAGE_MODE_ICONS = {
  tile: '<svg class="wb-mode-thumb" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M13.5 4.5v15M13.5 12H21"/></svg>',
  cockpit: '<svg class="wb-mode-thumb" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="12" height="15" rx="2.5"/><path d="M19.5 6v4.5M19.5 13.5V18"/></svg>',
  deck: '<svg class="wb-mode-thumb" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.5 4.5h9M5.25 7.5h13.5"/><rect x="3" y="10.5" width="18" height="9" rx="2.2"/></svg>',
  ribbon: '<svg class="wb-mode-thumb" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7.5" y="4.5" width="9" height="15" rx="2.2"/><path d="M3.75 7.5v9M20.25 7.5v9"/></svg>',
  workplane: '<svg class="wb-mode-thumb" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="7.5" height="6" rx="1.6"/><rect x="13.5" y="4.5" width="7.5" height="6" rx="1.6"/><rect x="8.25" y="13.5" width="7.5" height="6" rx="1.6"/><path d="M10.5 7.5h3M12 7.5v6"/></svg>',
};

export const STAGE_PRESET_ICONS = {
  'main-vertical': '<svg class="vp-param-icon" viewBox="0 0 28 18" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1" y="1" width="15" height="16" rx="1.8" fill="currentColor" fill-opacity="0.18"/><rect x="18" y="1" width="9" height="7" rx="1.5"/><rect x="18" y="10" width="9" height="7" rx="1.5"/></svg>',
  tiled: '<svg class="vp-param-icon" viewBox="0 0 28 18" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1" y="1" width="12" height="7" rx="1.5" fill="currentColor" fill-opacity="0.18"/><rect x="15" y="1" width="12" height="7" rx="1.5"/><rect x="1" y="10" width="12" height="7" rx="1.5"/><rect x="15" y="10" width="12" height="7" rx="1.5"/></svg>',
  'even-horizontal': '<svg class="vp-param-icon" viewBox="0 0 28 18" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1" y="1" width="6" height="16" rx="1.5"/><rect x="9" y="1" width="10" height="16" rx="1.5" fill="currentColor" fill-opacity="0.18"/><rect x="21" y="1" width="6" height="16" rx="1.5"/></svg>',
  'main-horizontal': '<svg class="vp-param-icon" viewBox="0 0 28 18" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1" y="1" width="26" height="9.5" rx="1.8" fill="currentColor" fill-opacity="0.18"/><rect x="1" y="12.5" width="12" height="4.5" rx="1.2"/><rect x="15" y="12.5" width="12" height="4.5" rx="1.2"/></svg>',
  right: '<svg class="vp-param-icon" viewBox="0 0 28 18" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1" y="1" width="17" height="16" rx="1.8" fill="currentColor" fill-opacity="0.18"/><rect x="20" y="1" width="7" height="16" rx="1.5"/></svg>',
  left: '<svg class="vp-param-icon" viewBox="0 0 28 18" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1" y="1" width="7" height="16" rx="1.5"/><rect x="10" y="1" width="17" height="16" rx="1.8" fill="currentColor" fill-opacity="0.18"/></svg>',
  both: '<svg class="vp-param-icon" viewBox="0 0 28 18" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1" y="1" width="5" height="16" rx="1.2"/><rect x="8" y="1" width="12" height="16" rx="1.8" fill="currentColor" fill-opacity="0.18"/><rect x="22" y="1" width="5" height="16" rx="1.2"/></svg>',
  edge: '<svg class="vp-param-icon" viewBox="0 0 28 18" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1" y="1" width="22" height="16" rx="1.8" fill="currentColor" fill-opacity="0.18"/><path d="M26 2v14" stroke-width="2"/></svg>',
  spine: '<svg class="vp-param-icon" viewBox="0 0 28 18" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="5" y="1" width="18" height="8" rx="1.5"/><rect x="3" y="4" width="22" height="8" rx="1.5" fill="var(--workspace-panel, #1e202c)"/><rect x="1" y="7" width="26" height="10" rx="1.8" fill="var(--workspace-panel, #1e202c)"/><rect x="1" y="7" width="26" height="10" rx="1.8" fill="currentColor" fill-opacity="0.18"/></svg>',
};

const STATUS_RANK = { needs_you: 0, failed: 1, error: 1, working: 2, running: 2, done: 3, completed: 3, idle: 4 };

export function normalizeStageStatus(raw) {
  const s = String(raw || '').toLowerCase();
  if (s === 'needs_you' || s === 'needs-you' || s === 'waiting' || s === 'approval') return 'needs_you';
  if (s === 'failed' || s === 'error') return 'failed';
  if (s === 'working' || s === 'running' || s === 'busy') return 'working';
  if (s === 'done' || s === 'completed') return 'done';
  return 'idle';
}

export function resolvePaneStatus(global, serverId, paneId) {
  const info = global?.AgentStatus?.getPane?.(serverId, paneId);
  return normalizeStageStatus(info?.status);
}

export function sortBackgroundEntries(entries, getStatus) {
  return [...entries].sort((a, b) => {
    const sa = STATUS_RANK[getStatus(a)] ?? 4;
    const sb = STATUS_RANK[getStatus(b)] ?? 4;
    if (sa !== sb) return sa - sb;
    const ia = Number.isInteger(a.meta?.index) ? a.meta.index : 0;
    const ib = Number.isInteger(b.meta?.index) ? b.meta.index : 0;
    return ia - ib;
  });
}

export function extractPaneTail(entry, maxLines = 3) {
  const out = [];
  const buf = entry?.term?.buffer?.active;
  if (buf && typeof buf.getLine === 'function' && Number.isInteger(buf.length)) {
    const start = Math.max(0, buf.length - 40);
    for (let i = buf.length - 1; i >= start && out.length < maxLines; i -= 1) {
      const line = buf.getLine(i)?.translateToString?.(true)?.trim();
      if (line) out.unshift(line);
    }
  }
  if (!out.length) {
    if (entry?.meta?.title && entry.meta.title !== entry.meta.command) out.push(entry.meta.title);
    if (entry?.meta?.command) out.push(entry.meta.command);
    if (entry?.meta?.cwd) out.push(entry.meta.cwd);
  }
  return out.slice(-maxLines).join('\n');
}

export function paneDisplayLabel(entry) {
  return String(entry?.titleEl?.textContent || entry?.meta?.title || entry?.meta?.command || entry?.paneId || '终端');
}

export function captureFlipRects(root, { reducedMotion = false } = {}) {
  const map = new Map();
  if (!root || reducedMotion) return map;
  root.querySelectorAll('[data-flip-id]').forEach((el) => {
    const r = el.getBoundingClientRect?.();
    if (r && r.width > 0 && r.height > 0) {
      map.set(el.dataset.flipId, {
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height,
        role: el.dataset.flipRole || '',
      });
    }
  });
  return map;
}

export function playFlip(root, beforeMap, { reducedMotion = false, activePaneId = null, nativeMode = false } = {}) {
  if (!root || !beforeMap || !beforeMap.size || reducedMotion) return;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const win = root.ownerDocument?.defaultView;
  root.querySelectorAll('[data-flip-id]').forEach((el) => {
    if (typeof el.animate !== 'function') return;
    el.getAnimations?.().forEach((a) => a.cancel());
    const role = el.dataset.flipRole || '';
    if (nativeMode && (role === 'main' || role === 'tile' || role === 'ribbon' || el.querySelector?.('.seam-native-terminal'))) {
      return;
    }
    const next = el.getBoundingClientRect?.();
    if (!next || next.width <= 0 || next.height <= 0) return;
    const prev = beforeMap.get(el.dataset.flipId);
    const computedT = win?.getComputedStyle?.(el)?.transform;
    const hasEndT = Boolean(computedT && computedT !== 'none');

    if (!prev) {
      el.animate(
        [
          { opacity: 0, transform: (hasEndT ? computedT + ' ' : '') + 'scale(0.96) translateY(8px)' },
          { opacity: 1, transform: hasEndT ? computedT : 'none' },
        ],
        { duration: 210, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
      return;
    }

    if (prev.role !== role) {
      if (role === 'main') {
        el.animate(
          [
            { opacity: 0.84, transform: 'translate3d(0, 6px, 0) scale(0.992)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 190, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        );
      } else {
        el.animate(
          [
            { opacity: 0, transform: (hasEndT ? computedT + ' ' : '') + 'translateY(8px) scale(0.96)' },
            { opacity: 1, transform: hasEndT ? computedT : 'none' },
          ],
          { duration: 210, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        );
      }
      return;
    }

    const dx = prev.left - next.left;
    const dy = prev.top - next.top;
    const sx = clamp(prev.width / Math.max(1, next.width), 0.2, 4);
    const sy = clamp(prev.height / Math.max(1, next.height), 0.2, 4);
    if (Math.abs(dx) < 1.5 && Math.abs(dy) < 1.5 && Math.abs(sx - 1) < 0.015 && Math.abs(sy - 1) < 0.015) return;

    const isPromoted = role === 'main' || (activePaneId && el.dataset.paneId === activePaneId);
    const prevZ = el.style.zIndex;
    if (isPromoted) el.style.zIndex = '40';

    let keyframes;
    if (!hasEndT) {
      keyframes = [
        { transformOrigin: '0 0', transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`, opacity: 1 },
        { transformOrigin: '0 0', transform: 'translate(0px, 0px) scale(1, 1)', opacity: 1 },
      ];
    } else {
      const cx = (prev.left + prev.width / 2) - (next.left + next.width / 2);
      const cy = (prev.top + prev.height / 2) - (next.top + next.height / 2);
      keyframes = [
        { transformOrigin: 'center center', transform: `translate(${cx.toFixed(1)}px, ${cy.toFixed(1)}px)`, opacity: 1 },
        { transformOrigin: 'center center', transform: computedT, opacity: 1 },
      ];
    }

    const anim = el.animate(keyframes, { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    const cleanup = () => { if (isPromoted) el.style.zIndex = prevZ; };
    anim.onfinish = cleanup;
    anim.oncancel = cleanup;
  });
}

function createWingCard(doc, entry, { status, onSelect }) {
  const card = doc.createElement('button');
  card.type = 'button';
  card.className = 'seam-wing-card' + (status === 'needs_you' ? ' is-needs-you' : '');
  card.dataset.paneId = entry.paneId;
  card.dataset.status = status;
  card.dataset.flipId = 'seam-pane-' + entry.paneId;
  card.dataset.flipRole = 'wing';
  const label = paneDisplayLabel(entry);
  card.setAttribute('aria-label', label);

  const head = doc.createElement('div');
  head.className = 'seam-wing-head';
  const dot = doc.createElement('span');
  dot.className = 'seam-stage-dot ' + status;
  dot.setAttribute('aria-hidden', 'true');
  const idx = doc.createElement('span');
  idx.className = 'seam-wing-num';
  idx.textContent = '#' + ((entry.meta?.index ?? 0) + 1);
  const title = doc.createElement('span');
  title.className = 'seam-wing-title';
  title.textContent = label;
  head.append(dot, idx, title);

  const tail = doc.createElement('div');
  tail.className = 'seam-wing-tail';
  const tailText = doc.createElement('span');
  tailText.className = 'seam-wing-tail-text';
  tailText.textContent = extractPaneTail(entry, 2) || label;
  tail.append(tailText);

  card.append(head, tail);
  card.addEventListener('click', (event) => {
    event.stopPropagation();
    onSelect(entry.paneId);
  });
  return card;
}

function teamWorkerStatus(doc, worker) {
  const modelFn = doc.defaultView?.AnymuxTeamModel?.normalizeWorkerStatus;
  if (typeof modelFn === 'function') return modelFn(worker);
  if (worker?.unread_attention) return 'needs_you';
  const raw = String(worker?.agentStatus?.status || worker?.agentStatus?.state || worker?.state || '').toLowerCase();
  if (raw === 'permission' || raw === 'waiting_attention' || raw === 'needs_you' || raw === 'attention') return 'needs_you';
  if (raw === 'failed' || raw === 'error') return 'failed';
  if (raw === 'working' || raw === 'agent_running' || raw === 'running' || raw === 'starting') return 'working';
  if (raw === 'done' || raw === 'agent_stopped' || raw === 'completed' || worker?.checkpoint_status === 'done') return 'done';
  return 'idle';
}

function shortWorktreeBadge(wtPath) {
  if (!wtPath) return 'current';
  const parts = String(wtPath).replace(/\/+$/, '').split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : 'worktree';
}

function createTeamWingCard(doc, worker, { gates = [], onTeamAction, targetPaneId } = {}) {
  const status = teamWorkerStatus(doc, worker);
  const matchedGate = gates.find((g) => g && g.status === 'pending' && (g.dispatch_id === worker.id || (worker.pane_id && g.pane_id === worker.pane_id))) || null;
  const needsAttention = status === 'needs_you' || Boolean(matchedGate);
  const isSplit = worker.place_mode === 'split-right' || worker.place_mode === 'split-bottom';

  const card = doc.createElement('div');
  card.className = 'seam-wing-card is-team' + (needsAttention ? ' is-needs-you' : '') + (isSplit ? ' is-split' : '');
  card.dataset.workerId = worker.id;
  if (worker.pane_id) card.dataset.paneId = worker.pane_id;
  card.dataset.status = status;

  const head = doc.createElement('div');
  head.className = 'seam-wing-head';
  const dot = doc.createElement('span');
  dot.className = 'seam-stage-dot ' + (needsAttention ? 'needs_you' : status);
  dot.setAttribute('aria-hidden', 'true');
  const title = doc.createElement('span');
  title.className = 'seam-wing-title';
  title.textContent = worker.name || worker.id;
  const wt = doc.createElement('span');
  wt.className = 'seam-wing-num';
  wt.textContent = shortWorktreeBadge(worker.worktree_path);

  const splits = doc.createElement('span');
  splits.className = 'seam-wing-splits';
  const makeSplitBtn = (label, dir, active) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'am-slot-icon-btn' + (active ? ' is-active' : '');
    b.title = label;
    b.setAttribute('aria-label', label);
    b.textContent = dir === 'right' ? '｜' : '—';
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      onTeamAction?.('join', { worker, direction: dir, targetPaneId });
    });
    return b;
  };
  splits.append(
    makeSplitBtn('向右拉入分屏', 'right', worker.place_mode === 'split-right'),
    makeSplitBtn('向下拉入分屏', 'bottom', worker.place_mode === 'split-bottom'),
  );
  head.append(dot, title, wt, splits);

  const tail = doc.createElement('div');
  tail.className = 'seam-wing-tail';
  const tailText = doc.createElement('span');
  tailText.className = 'seam-wing-tail-text';
  tailText.textContent = matchedGate?.question || worker.checkpoint_text || worker.agentStatus?.prompt || worker.name || worker.id;
  tail.append(tailText);

  card.append(head, tail);

  if (matchedGate) {
    const act = doc.createElement('div');
    act.className = 'seam-wing-actions';
    const opts = Array.isArray(matchedGate.options) && matchedGate.options.length ? matchedGate.options.slice(0, 2) : ['确认'];
    opts.forEach((opt, i) => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'am-btn' + (i === 0 ? ' is-primary' : '');
      btn.textContent = String(opt);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onTeamAction?.('resolve-gate', { gate: matchedGate, choice: String(opt) });
      });
      act.append(btn);
    });
    card.append(act);
  } else if (status === 'needs_you') {
    const act = doc.createElement('div');
    act.className = 'seam-wing-actions';
    const allowBtn = doc.createElement('button');
    allowBtn.type = 'button';
    allowBtn.className = 'am-btn is-primary';
    allowBtn.textContent = '允许';
    allowBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onTeamAction?.('approve', { worker, allow: true });
    });
    act.append(allowBtn);
    card.append(act);
  }

  return card;
}

function appendWingContents(doc, wingEl, { activePaneId, bgEntries, teamWorkers, gates, getStatus, onSelect, onTeamAction }) {
  if (!teamWorkers.length) {
    bgEntries.forEach((entry) => wingEl.append(createWingCard(doc, entry, { status: getStatus(entry), onSelect })));
    return;
  }
  const teamGroup = doc.createElement('div');
  teamGroup.className = 'seam-wing-group is-team-group';
  teamWorkers.forEach((w) => teamGroup.append(createTeamWingCard(doc, w, { gates, onTeamAction, targetPaneId: activePaneId })));
  wingEl.append(teamGroup);

  if (bgEntries.length) {
    const rule = doc.createElement('div');
    rule.className = 'seam-wing-gap-rule';
    rule.setAttribute('aria-hidden', 'true');
    const paneGroup = doc.createElement('div');
    paneGroup.className = 'seam-wing-group is-pane-group';
    bgEntries.forEach((entry) => paneGroup.append(createWingCard(doc, entry, { status: getStatus(entry), onSelect })));
    wingEl.append(rule, paneGroup);
  }
}

export function renderCockpitView({ doc, host, activeEntry, bgEntries, cockpitLayout, edgeOpen, onSelect, onEdgeOpenChange, getStatus, teamWorkers = null, pendingGates = null, onTeamAction = null }) {
  const dockSnap = doc.defaultView?.AnymuxTeamDock?.getSnapshotForPane?.(activeEntry.paneId);
  const resolvedWorkers = Array.isArray(teamWorkers) ? teamWorkers : (dockSnap?.workers || []);
  const resolvedGates = Array.isArray(pendingGates) ? pendingGates : (dockSnap?.gates || []);
  const teamActionHandler = onTeamAction || ((action, payload) => doc.defaultView?.AnymuxTeamDock?.performAction?.(action, payload));

  activeEntry.el.dataset.flipId = 'seam-pane-' + activeEntry.paneId;
  activeEntry.el.dataset.flipRole = 'main';

  if (cockpitLayout === 'edge') {
    const wrap = doc.createElement('div');
    wrap.className = 'seam-edge-stage';
    const mainWrap = doc.createElement('div');
    mainWrap.className = 'seam-cockpit-stage';
    activeEntry.el.style.flex = '1 1 auto';
    mainWrap.append(activeEntry.el);

    const strip = doc.createElement('div');
    strip.className = 'seam-edge-strip';
    strip.setAttribute('aria-label', '后台窗格');
    bgEntries.forEach((entry) => {
      const seg = doc.createElement('button');
      seg.type = 'button';
      const status = getStatus(entry);
      seg.className = 'seam-edge-seg ' + status;
      seg.dataset.paneId = entry.paneId;
      seg.title = paneDisplayLabel(entry);
      seg.setAttribute('aria-label', paneDisplayLabel(entry));
      seg.addEventListener('click', (e) => { e.stopPropagation(); onSelect(entry.paneId); });
      strip.append(seg);
    });

    const zone = doc.createElement('div');
    zone.className = 'seam-edge-hover-zone';
    const drawer = doc.createElement('aside');
    drawer.className = 'seam-edge-drawer' + (edgeOpen ? ' is-open' : '');
    drawer.setAttribute('aria-label', '后台窗格');
    appendWingContents(doc, drawer, {
      activePaneId: activeEntry.paneId,
      bgEntries,
      teamWorkers: resolvedWorkers,
      gates: resolvedGates,
      getStatus,
      onSelect,
      onTeamAction: teamActionHandler,
    });

    let hideTimer = null;
    const win = doc.defaultView;
    const openDrawer = () => {
      win?.clearTimeout?.(hideTimer);
      drawer.classList.add('is-open');
      onEdgeOpenChange?.(true);
    };
    const closeDrawer = () => {
      win?.clearTimeout?.(hideTimer);
      hideTimer = win?.setTimeout?.(() => {
        drawer.classList.remove('is-open');
        onEdgeOpenChange?.(false);
      }, 200);
    };
    zone.addEventListener('mouseenter', openDrawer);
    strip.addEventListener('mouseenter', openDrawer);
    drawer.addEventListener('mouseenter', () => win?.clearTimeout?.(hideTimer));
    zone.addEventListener('mouseleave', closeDrawer);
    drawer.addEventListener('mouseleave', closeDrawer);

    wrap.append(mainWrap, zone, strip, drawer);
    host.replaceChildren(wrap);
    return;
  }

  const layout = doc.createElement('div');
  layout.className = 'seam-cockpit-layout' + (cockpitLayout === 'left' ? ' wing-left' : '');
  const stage = doc.createElement('div');
  stage.className = 'seam-cockpit-stage';
  activeEntry.el.style.flex = '1 1 auto';
  stage.append(activeEntry.el);

  if (cockpitLayout === 'both' && bgEntries.length >= 2) {
    const half = Math.ceil(bgEntries.length / 2);
    const leftWing = doc.createElement('aside');
    leftWing.className = 'seam-cockpit-wing is-compact wing-side-left';
    leftWing.setAttribute('aria-label', '后台窗格');
    bgEntries.slice(0, half).forEach((entry) => leftWing.append(createWingCard(doc, entry, { status: getStatus(entry), onSelect })));

    const rightWing = doc.createElement('aside');
    rightWing.className = 'seam-cockpit-wing is-compact';
    rightWing.setAttribute('aria-label', '后台窗格');
    bgEntries.slice(half).forEach((entry) => rightWing.append(createWingCard(doc, entry, { status: getStatus(entry), onSelect })));

    layout.append(leftWing, stage, rightWing);
  } else {
    layout.append(stage);
    if (bgEntries.length || resolvedWorkers.length) {
      const wing = doc.createElement('aside');
      wing.className = 'seam-cockpit-wing';
      wing.setAttribute('aria-label', '后台窗格');
      appendWingContents(doc, wing, {
        activePaneId: activeEntry.paneId,
        bgEntries,
        teamWorkers: resolvedWorkers,
        gates: resolvedGates,
        getStatus,
        onSelect,
        onTeamAction: teamActionHandler,
      });
      layout.append(wing);
    }
  }
  host.replaceChildren(layout);
}

export function renderDeckView({ doc, host, activeEntry, bgEntries, viewportWidth, getStatus, onSelect }) {
  const stage = doc.createElement('div');
  stage.className = 'seam-deck-stage';
  const visibleBack = bgEntries.slice(0, 5).reverse();
  const narrow = viewportWidth > 0 && viewportWidth < 760;
  const stepY = narrow ? 34 : 38;
  const stepX = narrow ? 12 : 18;

  visibleBack.forEach((entry, i) => {
    const depth = visibleBack.length - i;
    const status = getStatus(entry);
    const card = doc.createElement('div');
    card.className = 'seam-deck-back' + (status === 'needs_you' ? ' is-needs-you' : '');
    card.dataset.paneId = entry.paneId;
    card.dataset.status = status;
    card.dataset.flipId = 'seam-pane-' + entry.paneId;
    card.dataset.flipRole = 'deck-back';
    Object.assign(card.style, {
      top: (i * stepY) + 'px',
      left: (depth * stepX) + 'px',
      right: (depth * stepX) + 'px',
      bottom: (depth * 8) + 'px',
      zIndex: String(i + 1),
    });
    if (status !== 'needs_you') {
      card.style.filter = 'brightness(' + Math.max(0.76, 1 - depth * 0.06).toFixed(2) + ')';
    }

    const row = doc.createElement('div');
    row.className = 'seam-deck-spine';
    const dot = doc.createElement('span');
    dot.className = 'seam-stage-dot ' + status;
    dot.setAttribute('aria-hidden', 'true');
    const title = doc.createElement('strong');
    title.textContent = '#' + ((entry.meta?.index ?? 0) + 1) + ' ' + paneDisplayLabel(entry);
    const tailText = extractPaneTail(entry, 3);
    const singleTail = doc.createElement('span');
    singleTail.className = 'seam-deck-tail';
    singleTail.textContent = tailText.split('\n').pop() || '';
    row.append(dot, title, singleTail);

    const body = doc.createElement('div');
    body.className = 'seam-deck-body';
    body.textContent = tailText;

    card.append(row, body);
    card.addEventListener('click', (e) => { e.stopPropagation(); onSelect(entry.paneId); });
    stage.append(card);
  });

  const front = doc.createElement('div');
  front.className = 'seam-deck-front';
  front.style.top = (visibleBack.length * stepY) + 'px';
  activeEntry.el.dataset.flipId = 'seam-pane-' + activeEntry.paneId;
  activeEntry.el.dataset.flipRole = 'main';
  activeEntry.el.style.flex = '1 1 auto';
  front.append(activeEntry.el);
  stage.append(front);
  host.replaceChildren(stage);
}

export function renderRibbonView({ doc, host, entries, activePaneId, ribbonWidthPct, nativeMode, getStatus, onSelect }) {
  const wrap = doc.createElement('div');
  wrap.className = 'seam-ribbon-wrap';
  const track = doc.createElement('div');
  track.className = 'seam-ribbon-track';
  const cols = [];

  entries.forEach((entry) => {
    const col = doc.createElement('div');
    col.className = 'seam-ribbon-col';
    col.style.width = ribbonWidthPct + '%';
    col.dataset.paneId = entry.paneId;
    col.dataset.flipId = 'seam-pane-' + entry.paneId;
    col.dataset.flipRole = 'ribbon';
    delete entry.el.dataset.flipId;
    entry.el.style.flex = '1 1 auto';
    col.append(entry.el);
    track.append(col);
    cols.push(col);
  });

  const minimap = doc.createElement('div');
  minimap.className = 'seam-ribbon-minimap';
  entries.forEach((entry) => {
    const item = doc.createElement('button');
    item.type = 'button';
    item.className = 'seam-ribbon-mini-item' + (entry.paneId === activePaneId ? ' is-active' : '');
    const dot = doc.createElement('span');
    dot.className = 'seam-stage-dot ' + getStatus(entry);
    const label = doc.createElement('span');
    label.textContent = '#' + ((entry.meta?.index ?? 0) + 1) + ' ' + paneDisplayLabel(entry);
    item.append(dot, label);
    item.addEventListener('click', (e) => {
      e.stopPropagation();
      onSelect(entry.paneId);
      const col = cols.find((c) => c.dataset.paneId === entry.paneId);
      col?.scrollIntoView?.({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    });
    minimap.append(item);
  });

  const updatePerspective = () => {
    const tr = track.getBoundingClientRect?.();
    if (!tr || !tr.width) return;
    const centerX = tr.left + tr.width / 2;
    cols.forEach((col) => {
      const r = col.getBoundingClientRect();
      const norm = Math.max(-1.4, Math.min(1.4, ((r.left + r.width / 2) - centerX) / Math.max(240, tr.width * 0.55)));
      if (Math.abs(norm) < 0.16) {
        col.style.transform = 'none';
        col.style.opacity = '1';
      } else if (nativeMode) {
        col.style.transform = 'none';
        col.style.opacity = String(Math.max(0.68, 1 - Math.abs(norm) * 0.2).toFixed(2));
      } else {
        col.style.transform = `rotateY(${(-norm * 13).toFixed(2)}deg) scale(${Math.max(0.88, 1 - Math.abs(norm) * 0.08).toFixed(3)})`;
        col.style.opacity = String(Math.max(0.64, 1 - Math.abs(norm) * 0.25).toFixed(2));
      }
    });
  };

  track.addEventListener('scroll', () => doc.defaultView?.requestAnimationFrame?.(updatePerspective));
  wrap.append(track, minimap);
  host.replaceChildren(wrap);
  const targetCol = cols.find((c) => c.dataset.paneId === activePaneId);
  if (targetCol && track.clientWidth > 0) {
    track.scrollLeft = Math.max(0, targetCol.offsetLeft - (track.clientWidth - targetCol.offsetWidth) / 2);
  }
  updatePerspective();
}

function bezierEdgeD(fromPos, toPos, toW = 300, fromW = 340, fromH = 232, toH = 164) {
  const x1 = Math.round(fromPos.x + fromW);
  const y1 = Math.round(fromPos.y + fromH / 2);
  const x2 = Math.round(toPos.x);
  const y2 = Math.round(toPos.y + toH / 2);
  const dx = Math.max(48, Math.round(Math.abs(x2 - x1) * 0.45));
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

export function renderWorkplaneView({ doc, host, entries, activePaneId, workplaneState, getStatus, onZoomPane, onZoomChange, onReset, teamWorkers = null, pendingGates = null, onTeamAction = null }) {
  const dockSnap = doc.defaultView?.AnymuxTeamDock?.getSnapshot?.();
  const entryPaneIds = new Set(entries.map((e) => e.paneId));
  const resolvedWorkers = (Array.isArray(teamWorkers) ? teamWorkers : (dockSnap?.workers || []))
    .filter((w) => w && !w.settled_at && w.state !== 'stopped' && w.parent_pane_id && entryPaneIds.has(w.parent_pane_id));
  const resolvedGates = Array.isArray(pendingGates) ? pendingGates : (dockSnap?.gates || []);
  const teamActionHandler = onTeamAction || ((action, payload) => doc.defaultView?.AnymuxTeamDock?.performAction?.(action, payload));

  const wp = doc.createElement('div');
  wp.className = 'seam-workplane-viewport';
  wp.dataset.stageOverview = '1';
  const canvas = doc.createElement('div');
  canvas.className = 'seam-workplane-canvas';
  const applyT = () => {
    canvas.style.transform = `translate(${workplaneState.panX}px, ${workplaneState.panY}px) scale(${workplaneState.zoom})`;
  };
  applyT();

  const edgeBindings = [];
  const updateEdges = () => {
    for (const b of edgeBindings) {
      b.path.setAttribute('d', bezierEdgeD(b.fromPos, b.toPos, 340, 340, 232, b.toHeight));
    }
  };

  let svgEl = null;
  if (resolvedWorkers.length > 0) {
    svgEl = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svgEl.setAttribute('class', 'seam-wp-edges');
    svgEl.setAttribute('width', '2200');
    svgEl.setAttribute('height', '1400');
    svgEl.setAttribute('viewBox', '0 0 2200 1400');
    svgEl.setAttribute('aria-hidden', 'true');
    canvas.append(svgEl);
  }

  const win = doc.defaultView;
  entries.forEach((entry, i) => {
    if (!workplaneState.positions.has(entry.paneId)) {
      workplaneState.positions.set(entry.paneId, { x: 56 + (i % 3) * 380, y: 52 + Math.floor(i / 3) * 276 });
    }
    const pos = workplaneState.positions.get(entry.paneId);
    const status = getStatus(entry);
    const sheet = doc.createElement('div');
    sheet.className = 'seam-wp-sheet' + (entry.paneId === activePaneId ? ' is-active' : '') + (status === 'needs_you' ? ' is-needs-you' : '');
    sheet.dataset.paneId = entry.paneId;
    sheet.dataset.flipId = 'seam-pane-' + entry.paneId;
    sheet.dataset.flipRole = 'sheet';
    sheet.style.left = pos.x + 'px';
    sheet.style.top = pos.y + 'px';

    const head = doc.createElement('div');
    head.className = 'seam-wp-head';
    const dot = doc.createElement('span');
    dot.className = 'seam-stage-dot ' + status;
    const title = doc.createElement('strong');
    title.textContent = '#' + ((entry.meta?.index ?? i) + 1) + ' ' + paneDisplayLabel(entry);
    const focusBtn = doc.createElement('button');
    focusBtn.type = 'button';
    focusBtn.className = 'pane-btn seam-wp-focus';
    focusBtn.title = '聚焦';
    focusBtn.setAttribute('aria-label', '聚焦 ' + paneDisplayLabel(entry));
    focusBtn.innerHTML = '<svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/></svg>';
    focusBtn.addEventListener('click', (e) => { e.stopPropagation(); onZoomPane(entry.paneId); });
    head.append(dot, title, focusBtn);

    const tail = doc.createElement('div');
    tail.className = 'seam-wp-tail';
    tail.textContent = extractPaneTail(entry, 4);

    sheet.append(head, tail);
    sheet.addEventListener('dblclick', (e) => { e.stopPropagation(); onZoomPane(entry.paneId); });
    sheet.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      e.stopPropagation();
      const sx = e.clientX, sy = e.clientY, ox = pos.x, oy = pos.y;
      const onMove = (ev) => {
        pos.x = Math.round(ox + (ev.clientX - sx) / workplaneState.zoom);
        pos.y = Math.round(oy + (ev.clientY - sy) / workplaneState.zoom);
        sheet.style.left = pos.x + 'px';
        sheet.style.top = pos.y + 'px';
        updateEdges();
      };
      const onUp = () => {
        win?.removeEventListener?.('mousemove', onMove);
        win?.removeEventListener?.('mouseup', onUp);
      };
      win?.addEventListener?.('mousemove', onMove);
      win?.addEventListener?.('mouseup', onUp);
    });
    canvas.append(sheet);
  });

  if (resolvedWorkers.length > 0 && svgEl) {
    const workersByParent = new Map();
    resolvedWorkers.forEach((w) => {
      const list = workersByParent.get(w.parent_pane_id) || [];
      list.push(w);
      workersByParent.set(w.parent_pane_id, list);
    });

    workersByParent.forEach((list, parentPaneId) => {
      const parentPos = workplaneState.positions.get(parentPaneId);
      if (!parentPos) return;
      list.forEach((w, idx) => {
        const key = 'worker:' + w.id;
        let toPos = w.pane_id && entryPaneIds.has(w.pane_id) ? workplaneState.positions.get(w.pane_id) : null;
        let toHeight = 232;

        if (!toPos) {
          toHeight = 164;
          if (!workplaneState.positions.has(key)) {
            workplaneState.positions.set(key, { x: parentPos.x + 410, y: parentPos.y + idx * 186 });
          }
          toPos = workplaneState.positions.get(key);

          const st = teamWorkerStatus(doc, w);
          const matchedGate = resolvedGates.find((g) => g && g.status === 'pending' && (g.dispatch_id === w.id || (w.pane_id && g.pane_id === w.pane_id)));
          const needsAttention = st === 'needs_you' || Boolean(matchedGate);

          const wSheet = doc.createElement('div');
          wSheet.className = 'seam-wp-sheet is-team-worker' + (needsAttention ? ' is-needs-you' : '');
          wSheet.dataset.workerId = w.id;
          wSheet.style.left = toPos.x + 'px';
          wSheet.style.top = toPos.y + 'px';

          const wHead = doc.createElement('div');
          wHead.className = 'seam-wp-head';
          const wDot = doc.createElement('span');
          wDot.className = 'seam-stage-dot ' + (needsAttention ? 'needs_you' : st);
          const wTitle = doc.createElement('strong');
          wTitle.textContent = (w.name || w.id) + ' · ' + shortWorktreeBadge(w.worktree_path);
          wHead.append(wDot, wTitle);

          const wTail = doc.createElement('div');
          wTail.className = 'seam-wp-tail';
          wTail.textContent = matchedGate?.question || w.checkpoint_text || w.agentStatus?.prompt || '运行中';

          wSheet.append(wHead, wTail);
          if (needsAttention) {
            const actBtn = doc.createElement('button');
            actBtn.type = 'button';
            actBtn.className = 'am-btn is-primary seam-wp-worker-btn';
            actBtn.textContent = matchedGate ? String(matchedGate.options?.[0] || '决策') : '允许';
            actBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              if (matchedGate) {
                teamActionHandler?.('resolve-gate', { gate: matchedGate, choice: matchedGate.options?.[0] || '确认' });
              } else {
                teamActionHandler?.('approve', { worker: w, allow: true });
              }
            });
            wSheet.append(actBtn);
          }

          wSheet.addEventListener('mousedown', (e) => {
            if (e.target.closest('button')) return;
            e.stopPropagation();
            const sx = e.clientX, sy = e.clientY, ox = toPos.x, oy = toPos.y;
            const onMove = (ev) => {
              toPos.x = Math.round(ox + (ev.clientX - sx) / workplaneState.zoom);
              toPos.y = Math.round(oy + (ev.clientY - sy) / workplaneState.zoom);
              wSheet.style.left = toPos.x + 'px';
              wSheet.style.top = toPos.y + 'px';
              updateEdges();
            };
            const onUp = () => {
              win?.removeEventListener?.('mousemove', onMove);
              win?.removeEventListener?.('mouseup', onUp);
            };
            win?.addEventListener?.('mousemove', onMove);
            win?.addEventListener?.('mouseup', onUp);
          });

          canvas.append(wSheet);
        }

        const st = teamWorkerStatus(doc, w);
        const matchedGate = resolvedGates.find((g) => g && g.status === 'pending' && (g.dispatch_id === w.id || (w.pane_id && g.pane_id === w.pane_id)));
        const isAttention = st === 'needs_you' || Boolean(matchedGate);
        const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('class', 'seam-wp-edge ' + (isAttention ? 'is-attention' : 'is-lineage'));
        path.dataset.workerId = w.id;
        svgEl.append(path);
        edgeBindings.push({ path, fromPos: parentPos, toPos, toHeight });
      });
    });
    updateEdges();
  }

  wp.addEventListener('mousedown', (e) => {
    if (e.target.closest('.seam-wp-sheet') || e.target.closest('.seam-wp-zoom-controls')) return;
    const sx = e.clientX, sy = e.clientY, px = workplaneState.panX, py = workplaneState.panY;
    const onMove = (ev) => {
      workplaneState.panX = px + (ev.clientX - sx);
      workplaneState.panY = py + (ev.clientY - sy);
      applyT();
    };
    const onUp = () => {
      win?.removeEventListener?.('mousemove', onMove);
      win?.removeEventListener?.('mouseup', onUp);
    };
    win?.addEventListener?.('mousemove', onMove);
    win?.addEventListener?.('mouseup', onUp);
  });

  const ctrls = doc.createElement('div');
  ctrls.className = 'seam-wp-zoom-controls';
  [0.75, 1, 1.25].forEach((z) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'seam-wp-pill' + (workplaneState.zoom === z ? ' is-active' : '');
    b.textContent = Math.round(z * 100) + '%';
    b.addEventListener('click', (e) => { e.stopPropagation(); onZoomChange(z); });
    ctrls.append(b);
  });
  const resetBtn = doc.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'seam-wp-pill icon-only';
  resetBtn.title = '重置视角';
  resetBtn.setAttribute('aria-label', '重置视角');
  resetBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';
  resetBtn.addEventListener('click', (e) => { e.stopPropagation(); onReset(); });
  ctrls.append(resetBtn);

  wp.append(canvas, ctrls);
  host.replaceChildren(wp);
}

export function createRatioBubble(doc) {
  const bubble = doc.createElement('div');
  bubble.className = 'seam-ratio-bubble';
  doc.body?.appendChild(bubble);
  return {
    update(clientX, clientY, leftRatio) {
      const pctA = Math.max(1, Math.min(99, Math.round(leftRatio * 100)));
      bubble.textContent = pctA + '% | ' + (100 - pctA) + '%';
      bubble.style.left = Math.round(clientX + 14) + 'px';
      bubble.style.top = Math.round(clientY - 26) + 'px';
    },
    remove() {
      bubble.remove();
    },
  };
}
