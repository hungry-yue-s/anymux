// Multi-view spatial layout neighbor computation, bounded ASCII map, and per-pane context aggregation.

import { AppError, ErrorCode } from '../servers/errors.js';

const VALID_VIEW_MODES = new Set(['tile', 'cockpit', 'deck', 'ribbon', 'workplane', 'mobile']);

function paneGeom(pane) {
  const g = pane?.geometry && typeof pane.geometry === 'object' ? pane.geometry : pane;
  return {
    x: Number(g?.x ?? 0),
    y: Number(g?.y ?? 0),
    width: Number(g?.width ?? 0),
    height: Number(g?.height ?? 0),
  };
}

function overlapSpan(aStart, aLen, bStart, bLen) {
  return Math.min(aStart + aLen, bStart + bLen) - Math.max(aStart, bStart);
}

function emptyNeighbors() {
  return { left: [], right: [], above: [], below: [] };
}

function summarizePane(pane, agentStatuses = {}) {
  const g = paneGeom(pane);
  return {
    id: pane.id,
    index: Number.isFinite(pane.index) ? pane.index : null,
    label: pane.label || null,
    name: pane.name || pane.label || pane.command || 'shell',
    command: pane.command || '',
    cwd: pane.cwd || '',
    kind: pane.kind || 'terminal',
    active: Boolean(pane.active),
    parked: Boolean(pane.parked),
    geometry: g,
    agentStatus: agentStatuses?.[pane.id] || null,
    stageRole: 'on_stage',
    onStage: true,
    groupId: null,
  };
}

function normalizeRatios(rawRatios, count) {
  if (count <= 0) return [];
  const weights = [];
  for (let i = 0; i < count; i += 1) {
    const val = Array.isArray(rawRatios) ? Number(rawRatios[i]) : NaN;
    weights.push(Number.isFinite(val) && val > 0 ? val : 1);
  }
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (!(total > 0)) return Array(count).fill(1 / count);
  return weights.map((w) => w / total);
}

/**
 * Prunes a stageGroup tree to only live pane IDs in the window, collapsing single-child splits.
 */
export function pruneStageTreeToLivePanes(node, livePaneSet) {
  if (!node || typeof node !== 'object' || !(livePaneSet instanceof Set)) return null;
  const seen = new Set();

  function walk(cur, depth) {
    if (!cur || typeof cur !== 'object' || depth > 16) return null;
    if (cur.type === 'pane') {
      if (typeof cur.paneId !== 'string' || !livePaneSet.has(cur.paneId) || seen.has(cur.paneId)) {
        return null;
      }
      seen.add(cur.paneId);
      return { type: 'pane', paneId: cur.paneId };
    }
    if (cur.type === 'split' && (cur.dir === 'row' || cur.dir === 'col') && Array.isArray(cur.children)) {
      const weights = normalizeRatios(cur.ratios, cur.children.length);
      const children = [];
      const ratios = [];
      for (let i = 0; i < cur.children.length; i += 1) {
        const next = walk(cur.children[i], depth + 1);
        if (next) {
          children.push(next);
          ratios.push(weights[i]);
        }
      }
      if (children.length === 0) return null;
      if (children.length === 1) return children[0];
      return {
        type: 'split',
        dir: cur.dir,
        children,
        ratios: normalizeRatios(ratios, children.length),
      };
    }
    return null;
  }

  return walk(node, 0);
}

export function collectStageTreePaneIds(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (node.type === 'pane' && typeof node.paneId === 'string') {
    out.push(node.paneId);
  } else if (node.type === 'split' && Array.isArray(node.children)) {
    for (const child of node.children) collectStageTreePaneIds(child, out);
  }
  return out;
}

function samePaneSet(idsA, idsB) {
  if (idsA.length !== idsB.length) return false;
  const setB = new Set(idsB);
  return idsA.every((id) => setB.has(id));
}

function synthesizeRowTree(paneIds) {
  const unique = [...new Set((Array.isArray(paneIds) ? paneIds : []).filter(Boolean))];
  if (unique.length === 0) return null;
  if (unique.length === 1) return { type: 'pane', paneId: unique[0] };
  return {
    type: 'split',
    dir: 'row',
    children: unique.map((paneId) => ({ type: 'pane', paneId })),
    ratios: Array(unique.length).fill(1 / unique.length),
  };
}

/**
 * Projects a stageGroup split tree into virtual bounding rectangles with shared edges
 * so 4-way neighbor computation and ASCII rendering reflect the real on-stage split topology.
 */
export function layoutStageTree(root, paneById, { width = 1000, height = 1000 } = {}) {
  if (!root) return [];
  const placed = [];

  function walk(node, x, y, w, h) {
    if (!node || w <= 0 || h <= 0) return;
    if (node.type === 'pane') {
      const base = paneById instanceof Map ? paneById.get(node.paneId) : paneById?.[node.paneId];
      if (!base) return;
      placed.push({
        ...base,
        geometry: { x, y, width: w, height: h },
      });
      return;
    }
    if (node.type === 'split' && Array.isArray(node.children) && node.children.length > 0) {
      const ratios = normalizeRatios(node.ratios, node.children.length);
      let cum = 0;
      let prevEdge = node.dir === 'col' ? y : x;
      const start = prevEdge;
      const span = node.dir === 'col' ? h : w;
      for (let i = 0; i < node.children.length; i += 1) {
        cum += ratios[i];
        const nextEdge = i === node.children.length - 1
          ? start + span
          : Math.max(prevEdge + 1, Math.min(start + span - (node.children.length - 1 - i), Math.round(start + span * cum)));
        const childSpan = Math.max(1, nextEdge - prevEdge);
        if (node.dir === 'col') {
          walk(node.children[i], x, prevEdge, w, childSpan);
        } else {
          walk(node.children[i], prevEdge, y, childSpan, h);
        }
        prevEdge = nextEdge;
      }
    }
  }

  walk(root, 0, 0, width, height);
  return placed;
}

/**
 * Computes immediately adjacent neighbor panes (`left`, `right`, `above`, `below`)
 * in the same tmux window, accounting for tmux's 1-cell border (0..2 cell gap tolerance).
 */
export function computeNeighbors(panes, currentPaneId) {
  const empty = emptyNeighbors();
  if (!Array.isArray(panes) || !currentPaneId) return empty;
  const current = panes.find((p) => p?.id === currentPaneId);
  if (!current) return empty;

  const cur = paneGeom(current);
  const left = [];
  const right = [];
  const above = [];
  const below = [];

  for (const other of panes) {
    if (!other || other.id === currentPaneId) continue;
    const og = paneGeom(other);
    const vOverlap = overlapSpan(cur.y, cur.height, og.y, og.height) > 0;
    const hOverlap = overlapSpan(cur.x, cur.width, og.x, og.width) > 0;

    if (vOverlap && og.x >= cur.x + cur.width && og.x <= cur.x + cur.width + 2) {
      right.push(other);
    }
    if (vOverlap && og.x + og.width <= cur.x && og.x + og.width >= cur.x - 2) {
      left.push(other);
    }
    if (hOverlap && og.y >= cur.y + cur.height && og.y <= cur.y + cur.height + 2) {
      below.push(other);
    }
    if (hOverlap && og.y + og.height <= cur.y && og.y + og.height >= cur.y - 2) {
      above.push(other);
    }
  }

  left.sort((a, b) => paneGeom(a).y - paneGeom(b).y);
  right.sort((a, b) => paneGeom(a).y - paneGeom(b).y);
  above.sort((a, b) => paneGeom(a).x - paneGeom(b).x);
  below.sort((a, b) => paneGeom(a).x - paneGeom(b).x);

  return { left, right, above, below };
}

function remapNeighbors(virtualNeighbors, paneById) {
  const mapList = (list) => (list || []).map((item) => paneById.get(item.id) || item);
  return {
    left: mapList(virtualNeighbors.left),
    right: mapList(virtualNeighbors.right),
    above: mapList(virtualNeighbors.above),
    below: mapList(virtualNeighbors.below),
  };
}

/**
 * Projects pane rectangles onto a bounded ASCII grid labeled with pane IDs and names.
 */
export function renderLayoutAscii(panes, currentPaneId, { maxWidth = 56, maxHeight = 14 } = {}) {
  const list = Array.isArray(panes) ? panes : [];
  if (!list.length) return '';

  let totalW = 0;
  let totalH = 0;
  for (const p of list) {
    const g = paneGeom(p);
    totalW = Math.max(totalW, g.x + g.width);
    totalH = Math.max(totalH, g.y + g.height);
  }

  if (totalW <= 0 || totalH <= 0) {
    return list
      .map((p) => {
        const tag = p.id === currentPaneId ? `*${p.id}` : p.id;
        return `[${tag}:${p.label || p.command || 'shell'}]`;
      })
      .join(' ');
  }

  const gridW = Math.max(20, Math.min(Number(maxWidth) || 56, 100));
  const gridH = Math.max(6, Math.min(Number(maxHeight) || 14, 30));
  const grid = Array.from({ length: gridH }, () => Array(gridW).fill(' '));

  const scaleX = (vx) => Math.max(0, Math.min(gridW - 1, Math.round((vx / totalW) * (gridW - 1))));
  const scaleY = (vy) => Math.max(0, Math.min(gridH - 1, Math.round((vy / totalH) * (gridH - 1))));

  for (const pane of list) {
    const g = paneGeom(pane);
    const x0 = scaleX(g.x);
    const y0 = scaleY(g.y);
    const x1 = Math.max(x0 + 2, scaleX(g.x + g.width));
    const y1 = Math.max(y0 + 2, scaleY(g.y + g.height));
    const cx1 = Math.min(gridW - 1, x1);
    const cy1 = Math.min(gridH - 1, y1);

    for (let x = x0; x <= cx1; x += 1) {
      grid[y0][x] = x === x0 || x === cx1 ? '+' : '-';
      grid[cy1][x] = x === x0 || x === cx1 ? '+' : '-';
    }
    for (let y = y0 + 1; y < cy1; y += 1) {
      grid[y][x0] = '|';
      grid[y][cx1] = '|';
    }

    const prefix = pane.id === currentPaneId ? `*${pane.id}` : pane.id;
    const role = pane.label || pane.command || 'shell';
    const rawText = `${prefix}:${role}`;
    const innerW = Math.max(0, cx1 - x0 - 1);
    const labelY = Math.min(cy1 - 1, y0 + 1);
    if (innerW > 0 && labelY > y0 && labelY < cy1) {
      const clipped = rawText.slice(0, innerW);
      for (let i = 0; i < clipped.length; i += 1) {
        grid[labelY][x0 + 1 + i] = clipped[i];
      }
    }
  }

  return grid.map((row) => row.join('')).join('\n');
}

function renderRibbonAscii(panes, currentPaneId, onStagePaneIds) {
  if (!panes.length) return '';
  const curIdx = panes.findIndex((p) => p.id === currentPaneId);
  const start = curIdx >= 0 ? Math.max(0, Math.min(panes.length - 5, curIdx - 2)) : 0;
  const slice = panes.slice(start, start + 5);
  const items = slice.map((p) => {
    const mark = p.id === currentPaneId ? '*' : (onStagePaneIds.has(p.id) ? '+' : '');
    return `[${mark}${p.id}:${p.label || p.command || 'shell'}]`;
  });
  const prefix = start > 0 ? '... ' : '';
  const suffix = start + slice.length < panes.length ? ' ...' : '';
  return `ribbon: ${prefix}${items.join(' <-> ')}${suffix}`;
}

function renderWorkplaneAscii(panes, currentPaneId, onStagePaneIds) {
  if (!panes.length) return '';
  const items = panes.map((p) => {
    const mark = p.id === currentPaneId ? '*' : (onStagePaneIds.has(p.id) ? '+' : '');
    return `[${mark}${p.id}:${p.label || p.command || 'shell'}]`;
  });
  return `workplane: ${items.join(' ')}`;
}

function resolveEffectiveViewMode(owner, stageView) {
  if (owner) {
    if (VALID_VIEW_MODES.has(owner.stageMode)) {
      return { mode: owner.stageMode, source: 'size-lease-owner' };
    }
    if (owner.viewportMode === 'mobile' || owner.device === 'mobile') {
      return { mode: 'mobile', source: 'size-lease-owner' };
    }
    if (owner.viewportMode === 'tile') {
      return { mode: 'tile', source: 'size-lease-owner' };
    }
    if (owner.viewportMode === 'spatial') {
      const spatialMode = ['cockpit', 'deck', 'ribbon', 'workplane'].includes(stageView?.mode)
        ? stageView.mode
        : 'cockpit';
      return { mode: spatialMode, source: 'size-lease-owner' };
    }
    if (VALID_VIEW_MODES.has(stageView?.mode)) {
      return { mode: stageView.mode, source: 'size-lease-owner' };
    }
    return { mode: 'tile', source: 'size-lease-owner' };
  }
  if (VALID_VIEW_MODES.has(stageView?.mode)) {
    return { mode: stageView.mode, source: 'persisted-stage-view' };
  }
  return { mode: 'tile', source: 'default-tile' };
}

function sanitizeViewers(liveView) {
  if (!liveView || !Array.isArray(liveView.viewers)) return [];
  return liveView.viewers
    .filter((v) => v && typeof v === 'object')
    .map((v) => ({
      device: v.device || 'desktop',
      viewportMode: v.viewportMode || null,
      stageMode: VALID_VIEW_MODES.has(v.stageMode) ? v.stageMode : null,
      focusedPaneId: typeof v.focusedPaneId === 'string' ? v.focusedPaneId : null,
      visiblePaneIds: Array.isArray(v.visiblePaneIds) ? [...v.visiblePaneIds] : [],
      isOwner: Boolean(v.isOwner),
      sizeLease: v.sizeLease || 'observer',
    }));
}

function resolveSelfVisibility({ paneId, active, onStagePaneIds, liveView, owner, viewers }) {
  if (!liveView || typeof liveView !== 'object') {
    if (active && onStagePaneIds.has(paneId)) return 'focused';
    return onStagePaneIds.has(paneId) ? 'visible' : 'offstage';
  }
  if (owner) {
    if (owner.focusedPaneId === paneId) return 'focused';
    const ownerVisible = Array.isArray(owner.visiblePaneIds) && owner.visiblePaneIds.includes(paneId);
    if (ownerVisible || onStagePaneIds.has(paneId)) return 'visible';
    const peerViewing = viewers.some((v) => v.focusedPaneId === paneId || v.visiblePaneIds.includes(paneId));
    return peerViewing ? 'visible' : 'offstage';
  }
  if (viewers.length > 0) {
    if (viewers.some((v) => v.focusedPaneId === paneId)) return 'focused';
    if (viewers.some((v) => v.visiblePaneIds.includes(paneId))) return 'visible';
    return 'offstage';
  }
  return liveView.anyWindowActive ? 'background_window' : 'detached';
}

function locatePaneInWorkspace(workspace, paneId = null) {
  const sessions = Array.isArray(workspace?.sessions) ? workspace.sessions : [];
  if (paneId) {
    for (const session of sessions) {
      for (const win of session.windows || []) {
        for (const pane of win.panes || []) {
          if (pane.id === paneId) return { session, window: win, pane };
        }
      }
    }
    throw new AppError(ErrorCode.PANE_NOT_FOUND, `Pane ${paneId} not found`);
  }

  let fallback = null;
  for (const session of sessions) {
    for (const win of session.windows || []) {
      for (const pane of win.panes || []) {
        if (!fallback) fallback = { session, window: win, pane };
        if (win.active && pane.active) return { session, window: win, pane };
      }
    }
  }
  if (fallback) return fallback;
  throw new AppError(ErrorCode.PANE_NOT_FOUND, 'No active panes found in workspace');
}

/**
 * Aggregates multi-view spatial neighbors, stage/offstage roles, live viewers,
 * active team dispatches, pending decision gates, open dock tabs, and optional listening ports.
 */
export function buildPaneContext({
  workspace,
  paneId = null,
  agentStatuses = {},
  dispatches = [],
  gates = [],
  dockSnapshot = null,
  portsByPane = new Map(),
  serverId = 'local',
  stageView = null,
  liveView = null,
} = {}) {
  const { session, window: win, pane } = locatePaneInWorkspace(workspace, paneId);
  const windowPanes = (win.panes || []).map((p) => summarizePane(p, agentStatuses));
  const paneById = new Map(windowPanes.map((p) => [p.id, p]));
  const livePaneSet = new Set(paneById.keys());
  const selfSummary = paneById.get(pane.id) || summarizePane(pane, agentStatuses);

  const viewers = sanitizeViewers(liveView);
  const owner = liveView?.owner && typeof liveView.owner === 'object' ? liveView.owner : null;
  const { mode: effectiveMode, source: viewSource } = resolveEffectiveViewMode(owner, stageView);

  // Prune persisted saved stageGroups to live panes.
  const prunedStageGroups = [];
  if (Array.isArray(stageView?.stageGroups)) {
    for (const group of stageView.stageGroups) {
      if (!group || typeof group !== 'object' || !group.id) continue;
      const root = pruneStageTreeToLivePanes(group.root, livePaneSet);
      if (!root) continue;
      const leafIds = collectStageTreePaneIds(root);
      if (leafIds.length < 2) continue;
      prunedStageGroups.push({
        id: group.id,
        ...(group.name ? { name: group.name } : {}),
        root,
        paneIds: leafIds,
      });
    }
  }

  const persistedStageTree = pruneStageTreeToLivePanes(stageView?.stageGroup, livePaneSet);
  const physicalStagePanes = windowPanes.filter((p) => !p.parked);
  const effectivePhysicalStage = physicalStagePanes.length > 0 ? physicalStagePanes : windowPanes;
  const fallbackActivePane = effectivePhysicalStage.find((p) => p.active) || effectivePhysicalStage[0] || selfSummary;

  let activeStageTree = null;
  let onStagePaneIds = new Set();
  let neighbors = emptyNeighbors();
  let asciiLayout = '';

  if (effectiveMode === 'tile') {
    onStagePaneIds = new Set(effectivePhysicalStage.map((p) => p.id));
    if (onStagePaneIds.has(pane.id)) {
      neighbors = computeNeighbors(effectivePhysicalStage, pane.id);
    }
    asciiLayout = renderLayoutAscii(effectivePhysicalStage, pane.id);
    if (!onStagePaneIds.has(pane.id) && asciiLayout) {
      asciiLayout += `\n(self ${pane.id} is parked/offstage; above shows active tile stage)`;
    }
  } else if (effectiveMode === 'mobile') {
    const ownerFocus = owner?.focusedPaneId && livePaneSet.has(owner.focusedPaneId)
      ? owner.focusedPaneId
      : ((owner?.visiblePaneIds || []).find((id) => livePaneSet.has(id)) || fallbackActivePane.id);
    activeStageTree = { type: 'pane', paneId: ownerFocus };
    onStagePaneIds = new Set([ownerFocus]);
    const virtualStage = layoutStageTree(activeStageTree, paneById);
    asciiLayout = renderLayoutAscii(virtualStage, pane.id, { maxWidth: 44, maxHeight: 7 });
    if (ownerFocus !== pane.id && asciiLayout) {
      asciiLayout += `\n(self ${pane.id} is offstage; mobile client viewing ${ownerFocus})`;
    }
  } else if (effectiveMode === 'cockpit' || effectiveMode === 'deck') {
    if (owner) {
      const ownerTree = pruneStageTreeToLivePanes(owner.stageGroup, livePaneSet);
      if (ownerTree) {
        activeStageTree = ownerTree;
      } else {
        const ownerVisible = (Array.isArray(owner.visiblePaneIds) ? owner.visiblePaneIds : [])
          .filter((id) => livePaneSet.has(id));
        if (ownerVisible.length > 1) {
          const persistedIds = persistedStageTree ? collectStageTreePaneIds(persistedStageTree) : [];
          if (persistedStageTree && samePaneSet(persistedIds, ownerVisible)) {
            activeStageTree = persistedStageTree;
          } else {
            const matchedGroup = prunedStageGroups.find((g) => samePaneSet(g.paneIds, ownerVisible));
            activeStageTree = matchedGroup ? matchedGroup.root : synthesizeRowTree(ownerVisible);
          }
        } else if (ownerVisible.length === 1) {
          activeStageTree = { type: 'pane', paneId: ownerVisible[0] };
        } else if (owner.focusedPaneId && livePaneSet.has(owner.focusedPaneId)) {
          activeStageTree = { type: 'pane', paneId: owner.focusedPaneId };
        }
      }
    }
    if (!activeStageTree) {
      if (persistedStageTree) {
        activeStageTree = persistedStageTree;
      } else if (effectivePhysicalStage.length > 1) {
        activeStageTree = synthesizeRowTree(effectivePhysicalStage.map((p) => p.id));
      } else if (fallbackActivePane) {
        activeStageTree = { type: 'pane', paneId: fallbackActivePane.id };
      }
    }
    const stageIds = collectStageTreePaneIds(activeStageTree);
    onStagePaneIds = new Set(stageIds);
    const virtualStage = layoutStageTree(activeStageTree, paneById);
    if (onStagePaneIds.has(pane.id)) {
      neighbors = remapNeighbors(computeNeighbors(virtualStage, pane.id), paneById);
    }
    asciiLayout = renderLayoutAscii(virtualStage, pane.id);
    if (!onStagePaneIds.has(pane.id) && asciiLayout) {
      asciiLayout += `\n(self ${pane.id} is offstage; above shows active ${effectiveMode} stage)`;
    }
  } else if (effectiveMode === 'ribbon') {
    const ownerVisible = (Array.isArray(owner?.visiblePaneIds) ? owner.visiblePaneIds : [])
      .filter((id) => livePaneSet.has(id));
    if (ownerVisible.length) {
      onStagePaneIds = new Set(ownerVisible);
    } else if (owner?.focusedPaneId && livePaneSet.has(owner.focusedPaneId)) {
      onStagePaneIds = new Set([owner.focusedPaneId]);
    } else {
      onStagePaneIds = new Set([fallbackActivePane.id]);
    }
    const curIdx = windowPanes.findIndex((p) => p.id === pane.id);
    neighbors = {
      left: curIdx > 0 ? [windowPanes[curIdx - 1]] : [],
      right: curIdx >= 0 && curIdx < windowPanes.length - 1 ? [windowPanes[curIdx + 1]] : [],
      above: [],
      below: [],
    };
    asciiLayout = renderRibbonAscii(windowPanes, pane.id, onStagePaneIds);
  } else if (effectiveMode === 'workplane') {
    const ownerVisible = (Array.isArray(owner?.visiblePaneIds) ? owner.visiblePaneIds : [])
      .filter((id) => livePaneSet.has(id));
    onStagePaneIds = new Set(ownerVisible.length ? ownerVisible : windowPanes.map((p) => p.id));
    asciiLayout = renderWorkplaneAscii(windowPanes, pane.id, onStagePaneIds);
  }

  // Resolve group membership & stage roles across all logical window panes.
  const paneGroupMap = new Map();
  for (const g of prunedStageGroups) {
    for (const id of g.paneIds) {
      if (!paneGroupMap.has(id)) paneGroupMap.set(id, g.id);
    }
  }

  let activeGroupId = null;
  const onStagePaneIdList = windowPanes.filter((p) => onStagePaneIds.has(p.id)).map((p) => p.id);
  if ((effectiveMode === 'cockpit' || effectiveMode === 'deck') && onStagePaneIdList.length > 1) {
    const candidateId = owner?.activeStageGroupId || stageView?.activeStageGroupId || null;
    const matchedById = candidateId ? prunedStageGroups.find((g) => g.id === candidateId && samePaneSet(g.paneIds, onStagePaneIdList)) : null;
    const matchedBySet = matchedById || prunedStageGroups.find((g) => samePaneSet(g.paneIds, onStagePaneIdList)) || null;
    activeGroupId = matchedBySet ? matchedBySet.id : 'stage-active';
    for (const id of onStagePaneIdList) {
      paneGroupMap.set(id, activeGroupId);
    }
  }

  for (const p of windowPanes) {
    const onStage = onStagePaneIds.has(p.id);
    p.onStage = onStage;
    p.groupId = paneGroupMap.get(p.id) || null;
    if (!onStage) {
      p.stageRole = 'offstage';
    } else if (onStagePaneIds.size > 1 && (effectiveMode === 'cockpit' || effectiveMode === 'deck')) {
      p.stageRole = 'in_group';
    } else {
      p.stageRole = 'on_stage';
    }
  }

  let groupNeighbors = null;
  if (selfSummary.stageRole === 'in_group') {
    groupNeighbors = neighbors;
  } else if (selfSummary.stageRole === 'offstage' && selfSummary.groupId) {
    const savedGroup = prunedStageGroups.find((g) => g.id === selfSummary.groupId);
    if (savedGroup) {
      const virtualGroup = layoutStageTree(savedGroup.root, paneById);
      groupNeighbors = remapNeighbors(computeNeighbors(virtualGroup, pane.id), paneById);
    }
  }

  const offstagePanes = windowPanes.filter((p) => !p.onStage);
  const visibility = resolveSelfVisibility({
    paneId: pane.id,
    active: selfSummary.active,
    onStagePaneIds,
    liveView,
    owner,
    viewers,
  });

  const activeDispatches = (Array.isArray(dispatches) ? dispatches : []).filter((d) => d && !d.settled_at);
  const children = activeDispatches
    .filter((d) => d.parent_pane_id === pane.id)
    .map((d) => ({
      ...d,
      agentStatus: d.pane_id ? (agentStatuses?.[d.pane_id] || null) : null,
    }));
  const selfDispatch = activeDispatches.find((d) => d.pane_id === pane.id) || null;
  const childDispatchIds = new Set(children.map((c) => c.id));
  const childPaneIds = new Set(children.map((c) => c.pane_id).filter(Boolean));

  const pendingGates = (Array.isArray(gates) ? gates : []).filter((g) => {
    if (!g || g.status !== 'pending') return false;
    if (g.pane_id === pane.id) return true;
    if (g.dispatch_id && (childDispatchIds.has(g.dispatch_id) || selfDispatch?.id === g.dispatch_id)) return true;
    if (g.pane_id && childPaneIds.has(g.pane_id)) return true;
    if (g.run_id && selfDispatch?.run_id && g.run_id === selfDispatch.run_id) return true;
    return false;
  });

  const winDock = dockSnapshot?.windows?.[win.id] || null;
  const unreadNoticesCount = Array.isArray(dockSnapshot?.notices)
    ? dockSnapshot.notices.filter((n) => !n.read && (!n.target?.windowId || n.target.windowId === win.id)).length
    : 0;
  const dock = {
    activeKey: winDock?.activeKey || null,
    items: Array.isArray(winDock?.items) ? winDock.items : [],
    unreadNoticesCount,
  };

  const ports = {};
  for (const p of windowPanes) {
    const list = portsByPane instanceof Map ? portsByPane.get(p.id) : portsByPane?.[p.id];
    if (Array.isArray(list) && list.length) {
      ports[p.id] = list;
    }
  }

  return {
    self: {
      serverId,
      sessionId: session.id,
      sessionName: session.name || '',
      windowId: win.id,
      windowIndex: win.index ?? null,
      windowName: win.name || '',
      paneId: selfSummary.id,
      paneIndex: selfSummary.index,
      label: selfSummary.label,
      name: selfSummary.name,
      command: selfSummary.command,
      cwd: selfSummary.cwd,
      kind: selfSummary.kind,
      active: selfSummary.active,
      parked: selfSummary.parked,
      stageRole: selfSummary.stageRole,
      onStage: selfSummary.onStage,
      groupId: selfSummary.groupId,
      visibility,
      geometry: selfSummary.geometry,
      agentStatus: selfSummary.agentStatus,
      ports: ports[selfSummary.id] || [],
    },
    window: {
      id: win.id,
      index: win.index ?? null,
      name: win.name || '',
      layout: win.layout || null,
      zoomed: Boolean(win.zoomed),
      paneCount: windowPanes.length,
      panes: windowPanes,
      asciiLayout,
    },
    view: {
      mode: effectiveMode,
      source: viewSource,
      cockpitLayout: stageView?.cockpitLayout || 'right',
      activeGroupId,
      stageGroup: activeStageTree,
      stageGroups: prunedStageGroups,
      onStagePaneIds: onStagePaneIdList,
      offstagePaneIds: offstagePanes.map((p) => p.id),
      ownerDevice: owner?.device || null,
    },
    neighbors,
    groupNeighbors,
    offstagePanes,
    viewers,
    team: {
      children,
      selfDispatch,
      parentPaneId: selfDispatch?.parent_pane_id || null,
      pendingGates,
    },
    dock,
    ports,
  };
}

/**
 * Compresses full pane context into a lightweight orientation summary for `anymux whereami`.
 */
export function buildWhereAmI(context) {
  const s = context?.self || {};
  const n = context?.neighbors || {};
  const t = context?.team || {};
  const v = context?.view || {};
  return {
    serverId: s.serverId || 'local',
    sessionId: s.sessionId || '',
    sessionName: s.sessionName || '',
    windowId: s.windowId || '',
    windowIndex: s.windowIndex ?? null,
    windowName: s.windowName || '',
    paneId: s.paneId || '',
    label: s.label || null,
    command: s.command || '',
    cwd: s.cwd || '',
    geometry: s.geometry || null,
    viewMode: v.mode || 'tile',
    viewSource: v.source || 'default-tile',
    stageRole: s.stageRole || 'on_stage',
    onStage: s.onStage !== undefined ? Boolean(s.onStage) : true,
    groupId: s.groupId || null,
    visibility: s.visibility || 'focused',
    onStagePaneIds: Array.isArray(v.onStagePaneIds) ? v.onStagePaneIds : [],
    offstageCount: Array.isArray(context?.offstagePanes) ? context.offstagePanes.length : 0,
    viewerCount: Array.isArray(context?.viewers) ? context.viewers.length : 0,
    neighborIds: {
      left: (n.left || []).map((p) => p.id),
      right: (n.right || []).map((p) => p.id),
      above: (n.above || []).map((p) => p.id),
      below: (n.below || []).map((p) => p.id),
    },
    teamCount: Array.isArray(t.children) ? t.children.length : 0,
    pendingGateCount: Array.isArray(t.pendingGates) ? t.pendingGates.length : 0,
  };
}
