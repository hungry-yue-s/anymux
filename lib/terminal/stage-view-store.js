import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { replaceFile } from '../atomic-file.js';
import { AppError, ErrorCode } from '../servers/errors.js';

export const STAGE_VIEW_VERSION = 1;
export const MAX_WINDOWS = 128;
export const MAX_ARCHIVED_INSTANCES = 1;
export const ARCHIVE_TTL_MS = 24 * 60 * 60 * 1000;

const VALID_MODES = new Set(['tile', 'cockpit']);
const LEGACY_SPATIAL_MODES = new Set(['deck', 'ribbon', 'workplane']);
const VALID_COCKPIT_LAYOUTS = new Set(['right', 'left', 'both', 'edge']);
const VALID_RIBBON_WIDTHS = new Set([55, 68, 82]);
const MAX_TAGS = 32;
const MAX_CATEGORY_LEN = 64;
const MAX_TAG_LEN = 48;

export function normalizeStageViewMode(raw) {
  if (typeof raw !== 'string') return null;
  if (VALID_MODES.has(raw)) return raw;
  if (LEGACY_SPATIAL_MODES.has(raw)) return 'cockpit';
  return null;
}

export function resolveEffectiveStageMode(owner, persistedView = null) {
  if (owner?.stageMode === 'mobile') return 'mobile';
  const ownerMode = normalizeStageViewMode(owner?.stageMode);
  if (ownerMode) return ownerMode;
  if (owner?.viewportMode === 'tile') return 'tile';
  if (owner?.viewportMode === 'mobile' || owner?.device === 'mobile') return 'mobile';
  if (owner?.viewportMode === 'spatial') return 'cockpit';
  return normalizeStageViewMode(persistedView?.mode) || 'tile';
}
const WINDOW_ID_RE = /^@\d+$/;
const PANE_ID_RE = /^%\d+$/;
const CONTROL_RE = /[\x00-\x1f\x7f]/;
const MAX_STAGE_DEPTH = 16;
const MAX_STAGE_NODES = 64;
const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

function validationError(message) {
  return new AppError(ErrorCode.VALIDATION_ERROR, message);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function normalizeText(value, maxLen = 256) {
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(/[\r\n\t\x00-\x1f\x7f]+/g, ' ').trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function normalizeWindowIndex(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isInteger(num) && num >= 0 ? num : String(value).slice(0, 32);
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

export function sanitizeStageGroup(raw) {
  if (!isPlainObject(raw)) return null;
  const seenPanes = new Set();
  const visited = new Set();
  let nodeCount = 0;

  function clean(node, depth) {
    if (!isPlainObject(node) || visited.has(node) || depth > MAX_STAGE_DEPTH || nodeCount >= MAX_STAGE_NODES) {
      return null;
    }
    visited.add(node);
    nodeCount += 1;

    if (node.type === 'pane') {
      if (typeof node.paneId !== 'string' || !PANE_ID_RE.test(node.paneId) || seenPanes.has(node.paneId)) {
        return null;
      }
      seenPanes.add(node.paneId);
      return { type: 'pane', paneId: node.paneId };
    }

    if (node.type === 'split' && (node.dir === 'row' || node.dir === 'col') && Array.isArray(node.children)) {
      const weights = normalizeRatios(node.ratios, node.children.length);
      const children = [];
      const ratios = [];
      for (let i = 0; i < node.children.length; i += 1) {
        const next = clean(node.children[i], depth + 1);
        if (next) {
          children.push(next);
          ratios.push(weights[i]);
        }
      }
      if (children.length <= 1) return children[0] || null;
      return {
        type: 'split',
        dir: node.dir,
        children,
        ratios: normalizeRatios(ratios, children.length),
      };
    }

    return null;
  }

  return clean(raw, 0);
}

function collectLeafPaneIds(node, out = []) {
  if (!isPlainObject(node)) return out;
  if (node.type === 'pane' && typeof node.paneId === 'string') {
    out.push(node.paneId);
  } else if (node.type === 'split' && Array.isArray(node.children)) {
    for (const child of node.children) collectLeafPaneIds(child, out);
  }
  return out;
}

function findPanePathInTree(node, paneId, path = []) {
  if (!isPlainObject(node)) return null;
  if (node.type === 'pane') return node.paneId === paneId ? path : null;
  if (node.type === 'split' && Array.isArray(node.children)) {
    for (let i = 0; i < node.children.length; i += 1) {
      path.push(i);
      if (findPanePathInTree(node.children[i], paneId, path)) return path;
      path.pop();
    }
  }
  return null;
}

function removePaneFromTree(node, paneId) {
  if (!isPlainObject(node)) return null;
  if (node.type === 'pane') return node.paneId === paneId ? null : node;
  if (node.type === 'split' && Array.isArray(node.children)) {
    const weights = normalizeRatios(node.ratios, node.children.length);
    const children = [];
    const ratios = [];
    for (let i = 0; i < node.children.length; i += 1) {
      const next = removePaneFromTree(node.children[i], paneId);
      if (next) {
        children.push(next);
        ratios.push(weights[i]);
      }
    }
    if (children.length === 0) return null;
    if (children.length === 1) return children[0];
    return { type: 'split', dir: node.dir, children, ratios: normalizeRatios(ratios, children.length) };
  }
  return null;
}

export function remapStageTree(rawNode, paneIdMap) {
  if (!isPlainObject(rawNode) || !(paneIdMap instanceof Map) || paneIdMap.size === 0) return null;
  if (rawNode.type === 'pane') {
    const mapped = paneIdMap.get(rawNode.paneId);
    return mapped && PANE_ID_RE.test(mapped) ? { type: 'pane', paneId: mapped } : null;
  }
  if (rawNode.type === 'split' && (rawNode.dir === 'row' || rawNode.dir === 'col') && Array.isArray(rawNode.children)) {
    const weights = normalizeRatios(rawNode.ratios, rawNode.children.length);
    const children = [];
    const ratios = [];
    for (let i = 0; i < rawNode.children.length; i += 1) {
      const mappedChild = remapStageTree(rawNode.children[i], paneIdMap);
      if (mappedChild) {
        children.push(mappedChild);
        ratios.push(weights[i]);
      }
    }
    if (children.length === 0) return null;
    if (children.length === 1) return children[0];
    return {
      type: 'split',
      dir: rawNode.dir,
      children,
      ratios: normalizeRatios(ratios, children.length),
    };
  }
  return null;
}

function updateTreeAtPath(node, path, update, depth = 0) {
  if (depth === path.length) return update(node);
  const idx = path[depth];
  if (!isPlainObject(node) || node.type !== 'split' || !Array.isArray(node.children) || idx < 0 || idx >= node.children.length) {
    return node;
  }
  const child = node.children[idx];
  const next = updateTreeAtPath(child, path, update, depth + 1);
  if (next === child) return node;
  const children = node.children.slice();
  children[idx] = next;
  return { ...node, children };
}

/**
 * Inserts `newPaneId` next to `targetPaneId` in a stageGroup tree using the same
 * split semantics as client `insertPaneIntoStageGroup`.
 */
export function insertPaneIntoStageTree(rawRoot, targetPaneId, newPaneId, placement = 'right') {
  if (!PANE_ID_RE.test(String(newPaneId || ''))) return sanitizeStageGroup(rawRoot);
  const newPane = { type: 'pane', paneId: newPaneId };
  let root = rawRoot ? sanitizeStageGroup(rawRoot) : null;
  if (!root) {
    if (targetPaneId && PANE_ID_RE.test(String(targetPaneId)) && targetPaneId !== newPaneId) {
      root = { type: 'pane', paneId: targetPaneId };
    } else {
      return newPane;
    }
  }
  if (findPanePathInTree(root, newPaneId)) {
    if (targetPaneId === newPaneId) return root;
    root = removePaneFromTree(root, newPaneId);
    if (!root) return newPane;
  }
  const firstId = collectLeafPaneIds(root)[0];
  const path = (targetPaneId ? findPanePathInTree(root, targetPaneId) : null) || (firstId ? findPanePathInTree(root, firstId) : null);
  const dir = placement === 'top' || placement === 'bottom' ? 'col' : 'row';
  const before = placement === 'left' || placement === 'top';
  const wrap = (target) => ({
    type: 'split',
    dir,
    ratios: [0.5, 0.5],
    children: before ? [newPane, target] : [target, newPane],
  });
  if (!path || path.length === 0) return wrap(root);
  const targetIndex = path[path.length - 1];
  return updateTreeAtPath(root, path.slice(0, -1), (parent) => {
    const children = parent.children.slice();
    if (parent.dir !== dir) {
      children[targetIndex] = wrap(children[targetIndex]);
      return { ...parent, children };
    }
    const ratios = normalizeRatios(parent.ratios, children.length);
    const half = ratios[targetIndex] / 2;
    ratios.splice(targetIndex, 1, half, half);
    children.splice(targetIndex + (before ? 0 : 1), 0, newPane);
    return { ...parent, children, ratios: normalizeRatios(ratios, children.length) };
  });
}

/**
 * Applies a view-aware split result to a Cockpit stage view payload, joining the new pane
 * into either the active stageGroup (when target is on-stage) or a saved offstage group.
 */
export function applySplitToStageView(existingView, {
  mode = null,
  targetPaneId,
  newPaneId,
  direction = 'horizontal',
  targetOnStage = true,
  activeStageGroup = null,
  now = () => Date.now(),
} = {}) {
  const effectiveMode = normalizeStageViewMode(mode)
    || normalizeStageViewMode(existingView?.mode)
    || 'cockpit';
  const placement = direction === 'vertical' ? 'bottom' : 'right';
  const baseGroups = Array.isArray(existingView?.stageGroups) ? clone(existingView.stageGroups) : [];
  const nextGroups = [];
  for (const g of baseGroups) {
    if (!g || !g.id || !g.root) continue;
    const pruned = removePaneFromTree(g.root, newPaneId);
    if (pruned && collectLeafPaneIds(pruned).length >= 2) {
      nextGroups.push({ ...g, root: pruned });
    }
  }

  const genGroupId = () => {
    let id = `grp-${Number(now()).toString(36)}`;
    let suffix = 1;
    while (nextGroups.some((g) => g.id === id)) {
      id = `grp-${Number(now()).toString(36)}-${suffix}`;
      suffix += 1;
    }
    return id;
  };

  if (targetOnStage) {
    const seedTree = sanitizeStageGroup(activeStageGroup)
      || sanitizeStageGroup(existingView?.stageGroup)
      || { type: 'pane', paneId: targetPaneId };
    const nextStageGroup = insertPaneIntoStageTree(seedTree, targetPaneId, newPaneId, placement);
    let groupId = existingView?.activeStageGroupId && nextGroups.some((g) => g.id === existingView.activeStageGroupId)
      ? existingView.activeStageGroupId
      : (nextGroups.find((g) => findPanePathInTree(g.root, targetPaneId))?.id || null);
    if (groupId) {
      const idx = nextGroups.findIndex((g) => g.id === groupId);
      if (idx >= 0) nextGroups[idx] = { ...nextGroups[idx], root: nextStageGroup };
    } else {
      groupId = genGroupId();
      nextGroups.push({ id: groupId, root: nextStageGroup, createdAt: now() });
    }
    return {
      groupId,
      stageView: {
        mode: effectiveMode,
        cockpitLayout: existingView?.cockpitLayout || 'right',
        ribbonWidthPct: existingView?.ribbonWidthPct || 68,
        stageGroup: nextStageGroup,
        stageGroups: nextGroups.slice(-16),
        activeStageGroupId: groupId,
      },
    };
  }

  // Target is offstage: keep current active stageGroup untouched and join/create a saved group for target + newPane.
  const existingTargetIdx = nextGroups.findIndex((g) => findPanePathInTree(g.root, targetPaneId));
  let groupId;
  if (existingTargetIdx >= 0) {
    groupId = nextGroups[existingTargetIdx].id;
    nextGroups[existingTargetIdx] = {
      ...nextGroups[existingTargetIdx],
      root: insertPaneIntoStageTree(nextGroups[existingTargetIdx].root, targetPaneId, newPaneId, placement),
    };
  } else {
    groupId = genGroupId();
    nextGroups.push({
      id: groupId,
      root: insertPaneIntoStageTree({ type: 'pane', paneId: targetPaneId }, targetPaneId, newPaneId, placement),
      createdAt: now(),
    });
  }
  const preservedStageGroup = sanitizeStageGroup(activeStageGroup) || sanitizeStageGroup(existingView?.stageGroup);
  const preservedActiveGroupId = existingView?.activeStageGroupId && nextGroups.some((g) => g.id === existingView.activeStageGroupId)
    ? existingView.activeStageGroupId
    : null;
  return {
    groupId,
    stageView: {
      mode: effectiveMode,
      cockpitLayout: existingView?.cockpitLayout || 'right',
      ribbonWidthPct: existingView?.ribbonWidthPct || 68,
      ...(preservedStageGroup ? { stageGroup: preservedStageGroup } : {}),
      stageGroups: nextGroups.slice(-16),
      ...(preservedActiveGroupId ? { activeStageGroupId: preservedActiveGroupId } : {}),
    },
  };
}

function sanitizeStageViewPayload(raw, { strict = false } = {}) {
  if (!isPlainObject(raw)) {
    if (strict) throw validationError('invalid_stage_view');
    return null;
  }
  const mode = normalizeStageViewMode(raw.mode);
  if (!mode) {
    if (strict) throw validationError('invalid_stage_mode');
    return null;
  }
  const cockpitLayout = typeof raw.cockpitLayout === 'string' && VALID_COCKPIT_LAYOUTS.has(raw.cockpitLayout)
    ? raw.cockpitLayout
    : 'right';
  const numWidth = Number(raw.ribbonWidthPct);
  const ribbonWidthPct = VALID_RIBBON_WIDTHS.has(numWidth) ? numWidth : 68;
  const stageGroup = raw.stageGroup ? sanitizeStageGroup(raw.stageGroup) : null;
  let stageGroups = [];
  if (Array.isArray(raw.stageGroups)) {
    const seenGroupIds = new Set();
    for (const item of raw.stageGroups) {
      if (!isPlainObject(item)) continue;
      const id = typeof item.id === 'string' && !CONTROL_RE.test(item.id) ? item.id.trim().slice(0, 64) : '';
      const root = item.root ? sanitizeStageGroup(item.root) : null;
      if (!id || seenGroupIds.has(id) || !root) continue;
      seenGroupIds.add(id);
      const name = typeof item.name === 'string' ? normalizeText(item.name, 64) : '';
      const createdAt = Number.isFinite(Number(item.createdAt)) && Number(item.createdAt) > 0 ? Number(item.createdAt) : null;
      stageGroups.push({
        id,
        ...(name ? { name } : {}),
        root,
        ...(createdAt != null ? { createdAt } : {}),
      });
      if (stageGroups.length >= 16) break;
    }
  }
  const activeStageGroupId = typeof raw.activeStageGroupId === 'string' && stageGroups.some((g) => g.id === raw.activeStageGroupId)
    ? raw.activeStageGroupId
    : null;
  return {
    mode,
    cockpitLayout,
    ribbonWidthPct,
    ...(stageGroup ? { stageGroup } : {}),
    ...(stageGroups.length ? { stageGroups } : {}),
    ...(activeStageGroupId ? { activeStageGroupId } : {}),
  };
}

function emptyState() {
  return {
    version: STAGE_VIEW_VERSION,
    instanceId: null,
    windows: {},
    windowMeta: {},
    archivedInstances: [],
  };
}

function normalizeAnchor(rawAnchor, fallbackAnchor = null) {
  const src = isPlainObject(rawAnchor) ? rawAnchor : {};
  const fb = isPlainObject(fallbackAnchor) ? fallbackAnchor : {};
  return {
    sessionName: src.sessionName !== undefined ? normalizeText(src.sessionName) : normalizeText(fb.sessionName),
    windowIndex: src.windowIndex !== undefined ? normalizeWindowIndex(src.windowIndex) : normalizeWindowIndex(fb.windowIndex),
    windowName: src.windowName !== undefined ? normalizeText(src.windowName) : normalizeText(fb.windowName),
  };
}

function hasValidAnchor(anchor) {
  return Boolean(anchor && anchor.sessionName && (anchor.windowIndex != null || anchor.windowName));
}

function sanitizeWindowMetaPayload(raw, { strict = false, prev = null, anchorHint = null, fallbackNow = Date.now() } = {}) {
  if (!isPlainObject(raw)) {
    if (strict) throw validationError('invalid_window_meta');
    return null;
  }
  let category = prev?.category || '';
  if ('category' in raw) {
    if (raw.category === null || raw.category === undefined) {
      category = '';
    } else if (typeof raw.category === 'string') {
      category = normalizeText(raw.category, MAX_CATEGORY_LEN);
    } else {
      if (strict) throw validationError('invalid_window_meta');
      category = '';
    }
  }

  let tags = Array.isArray(prev?.tags) ? [...prev.tags] : [];
  if ('tags' in raw) {
    if (raw.tags === null || raw.tags === undefined) {
      tags = [];
    } else if (!Array.isArray(raw.tags)) {
      if (strict) throw validationError('invalid_window_meta');
      tags = [];
    } else {
      const seen = new Set();
      const cleaned = [];
      for (const item of raw.tags) {
        if (typeof item !== 'string') {
          if (strict) throw validationError('invalid_window_meta');
          continue;
        }
        const tag = normalizeText(item, MAX_TAG_LEN);
        if (!tag || seen.has(tag)) continue;
        seen.add(tag);
        cleaned.push(tag);
        if (cleaned.length >= MAX_TAGS) break;
      }
      tags = cleaned;
    }
  }

  let pinned = Boolean(prev?.pinned);
  if ('pinned' in raw) {
    if (typeof raw.pinned !== 'boolean') {
      if (strict) throw validationError('invalid_window_meta');
      pinned = Boolean(raw.pinned);
    } else {
      pinned = raw.pinned;
    }
  }

  if (raw.anchor !== undefined && raw.anchor !== null && !isPlainObject(raw.anchor)) {
    if (strict) throw validationError('invalid_window_meta');
  }
  const mergedHint = normalizeAnchor(anchorHint, prev?.anchor);
  const anchor = normalizeAnchor(raw.anchor, mergedHint);
  const updatedAt = Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) > 0
    ? Number(raw.updatedAt)
    : fallbackNow;

  return {
    category,
    tags,
    pinned,
    anchor,
    updatedAt,
  };
}

function sameWindowMeta(a, b) {
  if (!a || !b) return false;
  return a.category === b.category
    && a.pinned === b.pinned
    && JSON.stringify(a.tags || []) === JSON.stringify(b.tags || [])
    && (a.anchor?.sessionName || '') === (b.anchor?.sessionName || '')
    && (a.anchor?.windowIndex ?? null) === (b.anchor?.windowIndex ?? null)
    && (a.anchor?.windowName || '') === (b.anchor?.windowName || '');
}

function getArchiveAnchor(archive, id) {
  const metaAnchor = archive?.windowMeta?.[id]?.anchor;
  const win = archive?.windows?.[id];
  return normalizeAnchor(metaAnchor, win ? {
    sessionName: win.sessionName,
    windowIndex: win.windowIndex,
    windowName: win.windowName,
  } : null);
}

function scoreAnchorMatch(targetAnchor, candAnchor, { allowLoose = true } = {}) {
  const targetSession = normalizeText(targetAnchor?.sessionName);
  const candSession = normalizeText(candAnchor?.sessionName);
  if (!targetSession || !candSession || targetSession !== candSession) return 0;

  const targetIndex = normalizeWindowIndex(targetAnchor?.windowIndex);
  const candIndex = normalizeWindowIndex(candAnchor?.windowIndex);
  const targetName = normalizeText(targetAnchor?.windowName);
  const candName = normalizeText(candAnchor?.windowName);

  const idxMatch = targetIndex != null && candIndex != null && String(targetIndex) === String(candIndex);
  const nameMatch = Boolean(targetName && candName && targetName === candName);

  if (idxMatch && nameMatch) return 3;
  if (!allowLoose) {
    if (idxMatch && (!targetName || !candName)) return 2;
    return 0;
  }
  if (nameMatch) return 2;
  if (idxMatch) return 1;
  return 0;
}

function matchTargetsToArchive(targets, archive, { allowOrigWindowId = false, allowLoose = true } = {}) {
  const candidateIds = [
    ...new Set([
      ...Object.keys(archive?.windows || {}),
      ...Object.keys(archive?.windowMeta || {}),
    ]),
  ];
  const consumedIds = new Set();
  const matched = new Map();

  if (allowOrigWindowId) {
    for (const target of targets) {
      if (matched.has(target)) continue;
      if (target.origWindowId && candidateIds.includes(target.origWindowId) && !consumedIds.has(target.origWindowId)) {
        consumedIds.add(target.origWindowId);
        matched.set(target, target.origWindowId);
      }
    }
  }

  const minScores = allowLoose ? [3, 2, 1] : [3, 2];
  for (const minScore of minScores) {
    for (const target of targets) {
      if (matched.has(target) || !hasValidAnchor(target.anchor)) continue;
      let bestId = null;
      let bestScore = 0;
      for (const id of candidateIds) {
        if (consumedIds.has(id)) continue;
        const score = scoreAnchorMatch(target.anchor, getArchiveAnchor(archive, id), { allowLoose });
        if (score >= minScore && score > bestScore) {
          bestScore = score;
          bestId = id;
          if (score === 3) break;
        }
      }
      if (bestId) {
        consumedIds.add(bestId);
        matched.set(target, bestId);
      }
    }
  }

  return matched;
}

function remapWindowEntryForRestore(sourceWin, map, now) {
  const cloned = {
    mode: normalizeStageViewMode(sourceWin.mode) || 'cockpit',
    cockpitLayout: VALID_COCKPIT_LAYOUTS.has(sourceWin.cockpitLayout) ? sourceWin.cockpitLayout : 'right',
    ribbonWidthPct: VALID_RIBBON_WIDTHS.has(Number(sourceWin.ribbonWidthPct)) ? Number(sourceWin.ribbonWidthPct) : 68,
    sessionName: normalizeText(map.restoredSessionName || map.sessionName || sourceWin.sessionName),
    windowIndex: normalizeWindowIndex(map.windowIndex ?? sourceWin.windowIndex),
    windowName: normalizeText(map.windowName || sourceWin.windowName),
    updatedAt: now,
  };
  const paneIdMap = new Map();
  if (Array.isArray(map.paneMappings)) {
    for (const pair of map.paneMappings) {
      if (pair && PANE_ID_RE.test(String(pair.origPaneId || '')) && PANE_ID_RE.test(String(pair.newPaneId || ''))) {
        paneIdMap.set(pair.origPaneId, pair.newPaneId);
      }
    }
  }
  if (paneIdMap.size > 0) {
    if (sourceWin.stageGroup) {
      const remappedRoot = sanitizeStageGroup(remapStageTree(sourceWin.stageGroup, paneIdMap));
      if (remappedRoot) cloned.stageGroup = remappedRoot;
    }
    if (Array.isArray(sourceWin.stageGroups) && sourceWin.stageGroups.length > 0) {
      const remappedGroups = [];
      for (const g of sourceWin.stageGroups) {
        if (!g || !g.id || !g.root) continue;
        const remappedRoot = sanitizeStageGroup(remapStageTree(g.root, paneIdMap));
        if (!remappedRoot || collectLeafPaneIds(remappedRoot).length < 2) continue;
        remappedGroups.push({
          id: g.id,
          ...(g.name ? { name: g.name } : {}),
          root: remappedRoot,
          ...(g.createdAt != null ? { createdAt: g.createdAt } : {}),
        });
      }
      if (remappedGroups.length > 0) {
        cloned.stageGroups = remappedGroups;
        if (sourceWin.activeStageGroupId && remappedGroups.some((g) => g.id === sourceWin.activeStageGroupId)) {
          cloned.activeStageGroupId = sourceWin.activeStageGroupId;
        }
      }
    }
  }
  return cloned;
}

function normalizeInstanceId(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128 || CONTROL_RE.test(trimmed)) return '';
  return trimmed;
}

function sanitizeWindowEntry(raw, fallbackNow = Date.now()) {
  const view = sanitizeStageViewPayload(raw, { strict: false });
  if (!view) return null;
  return {
    ...view,
    sessionName: normalizeText(raw.sessionName),
    windowIndex: normalizeWindowIndex(raw.windowIndex),
    windowName: normalizeText(raw.windowName),
    updatedAt: Number.isFinite(Number(raw.updatedAt)) && Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : fallbackNow,
  };
}

function sameEntry(a, b) {
  if (!a || !b) return false;
  return a.mode === b.mode
    && a.cockpitLayout === b.cockpitLayout
    && a.ribbonWidthPct === b.ribbonWidthPct
    && a.sessionName === b.sessionName
    && a.windowIndex === b.windowIndex
    && a.windowName === b.windowName
    && (a.activeStageGroupId || null) === (b.activeStageGroupId || null)
    && JSON.stringify(a.stageGroup || null) === JSON.stringify(b.stageGroup || null)
    && JSON.stringify(a.stageGroups || null) === JSON.stringify(b.stageGroups || null);
}

function trimWindowMap(map, protectedWindowId, compareEntries) {
  const entries = Object.entries(map);
  if (entries.length <= MAX_WINDOWS) return map;
  entries.sort(compareEntries);
  const kept = [];
  if (protectedWindowId && map[protectedWindowId]) {
    kept.push([protectedWindowId, map[protectedWindowId]]);
  }
  for (const pair of entries) {
    if (kept.length >= MAX_WINDOWS) break;
    if (pair[0] === protectedWindowId) continue;
    kept.push(pair);
  }
  return Object.fromEntries(kept);
}

const compareByUpdatedAt = (a, b) => Number(b[1]?.updatedAt || 0) - Number(a[1]?.updatedAt || 0);
const compareMetaEntries = (a, b) => {
  const pinDiff = Number(Boolean(b[1]?.pinned)) - Number(Boolean(a[1]?.pinned));
  return pinDiff !== 0 ? pinDiff : compareByUpdatedAt(a, b);
};

/**
 * Server-side disk persistence for per-window Stage View layouts (`stage-views.json`).
 *
 * Uses a serialized promise queue and atomic file replacement (`replaceFile`).
 */
export class StageViewStore {
  constructor(filePath, { now = () => Date.now() } = {}) {
    this.filePath = filePath;
    this._now = now;
    this._state = emptyState();
    this._queue = Promise.resolve();
    this._loaded = false;
    this._loadPromise = null;
  }

  load() {
    if (this._loaded) return Promise.resolve(this.getSnapshot());
    if (!this._loadPromise) {
      this._loadPromise = this._loadFromDisk();
    }
    return this._loadPromise;
  }

  async _loadFromDisk() {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (isPlainObject(parsed) && parsed.version === STAGE_VIEW_VERSION) {
        const next = emptyState();
        next.instanceId = normalizeInstanceId(parsed.instanceId) || null;
        const now = this._now();
        if (isPlainObject(parsed.windows)) {
          for (const [winId, winRaw] of Object.entries(parsed.windows)) {
            if (!WINDOW_ID_RE.test(winId)) continue;
            const entry = sanitizeWindowEntry(winRaw, now);
            if (entry) next.windows[winId] = entry;
          }
        }
        if (isPlainObject(parsed.windowMeta)) {
          for (const [winId, metaRaw] of Object.entries(parsed.windowMeta)) {
            if (!WINDOW_ID_RE.test(winId)) continue;
            const metaEntry = sanitizeWindowMetaPayload(metaRaw, { strict: false, fallbackNow: now });
            if (metaEntry) next.windowMeta[winId] = metaEntry;
          }
        }
        if (Array.isArray(parsed.archivedInstances)) {
          const cutoff = this._now() - ARCHIVE_TTL_MS;
          const archives = [];
          for (const entry of parsed.archivedInstances) {
            if (!isPlainObject(entry)) continue;
            const instId = normalizeInstanceId(entry.instanceId);
            const archivedAt = Number(entry.archivedAt);
            if (!instId || !(archivedAt > cutoff)) continue;
            const windows = {};
            if (isPlainObject(entry.windows)) {
              for (const [winId, winRaw] of Object.entries(entry.windows)) {
                if (!WINDOW_ID_RE.test(winId)) continue;
                const cleanWin = sanitizeWindowEntry(winRaw, archivedAt);
                if (cleanWin) windows[winId] = cleanWin;
              }
            }
            const windowMeta = {};
            if (isPlainObject(entry.windowMeta)) {
              for (const [winId, metaRaw] of Object.entries(entry.windowMeta)) {
                if (!WINDOW_ID_RE.test(winId)) continue;
                const cleanMeta = sanitizeWindowMetaPayload(metaRaw, { strict: false, fallbackNow: archivedAt });
                if (cleanMeta) windowMeta[winId] = cleanMeta;
              }
            }
            if (Object.keys(windows).length > 0 || Object.keys(windowMeta).length > 0) {
              archives.push({ instanceId: instId, archivedAt, windows, windowMeta });
            }
          }
          next.archivedInstances = archives.slice(-MAX_ARCHIVED_INSTANCES);
        }
        this._state = next;
        this._trimWindowsUnsafe();
        this._trimWindowMetaUnsafe();
      }
    } catch (err) {
      if (err && err.code !== 'ENOENT') {
        this._state = emptyState();
      }
    }
    this._loaded = true;
    return this.getSnapshot();
  }

  getSnapshot({ windowId = null } = {}) {
    const windows = {};
    const windowMeta = {};
    if (windowId && WINDOW_ID_RE.test(String(windowId))) {
      if (this._state.windows[windowId]) {
        windows[windowId] = clone(this._state.windows[windowId]);
      }
      if (this._state.windowMeta[windowId]) {
        windowMeta[windowId] = clone(this._state.windowMeta[windowId]);
      }
    } else {
      for (const [id, win] of Object.entries(this._state.windows)) {
        windows[id] = clone(win);
      }
      for (const [id, meta] of Object.entries(this._state.windowMeta)) {
        windowMeta[id] = clone(meta);
      }
    }
    return {
      version: STAGE_VIEW_VERSION,
      instanceId: this._state.instanceId,
      windows,
      windowMeta,
    };
  }

  setServerInstance(nextInstanceId) {
    const next = normalizeInstanceId(nextInstanceId);
    if (!next) return Promise.resolve({ changed: false, instanceId: this._state.instanceId });
    return this._enqueue(async () => {
      await this.load();
      const result = this._setServerInstanceUnsafe(next);
      if (result.changed) await this._writeUnsafe();
      return result;
    });
  }

  _setServerInstanceUnsafe(nextInstanceId) {
    const prev = this._state.instanceId;
    if (prev === nextInstanceId) {
      return { changed: false, instanceId: prev };
    }
    const now = this._now();
    const cutoff = now - ARCHIVE_TTL_MS;
    this._state.archivedInstances = this._state.archivedInstances
      .filter((entry) => Number(entry.archivedAt) > cutoff);

    if (prev && (Object.keys(this._state.windows).length > 0 || Object.keys(this._state.windowMeta).length > 0)) {
      this._state.archivedInstances = [
        {
          instanceId: prev,
          archivedAt: now,
          windows: clone(this._state.windows),
          windowMeta: clone(this._state.windowMeta),
        },
      ].slice(-MAX_ARCHIVED_INSTANCES);
    }

    this._state.instanceId = nextInstanceId;
    this._state.windows = {};
    this._state.windowMeta = {};
    return { changed: true, prevInstance: prev, nextInstance: nextInstanceId };
  }

  setWindowStageView(windowId, stageView, meta = {}) {
    if (!WINDOW_ID_RE.test(String(windowId || ''))) {
      return Promise.reject(validationError('invalid_window_id'));
    }
    let cleanView;
    try {
      cleanView = sanitizeStageViewPayload(stageView, { strict: true });
      if (meta.windowMeta !== undefined) {
        sanitizeWindowMetaPayload(meta.windowMeta, { strict: true });
      }
    } catch (err) {
      return Promise.reject(err);
    }
    return this._enqueue(async () => {
      await this.load();
      let changed = false;
      const reqInstanceId = normalizeInstanceId(meta.instanceId);
      if (reqInstanceId && this._state.instanceId !== reqInstanceId) {
        const res = this._setServerInstanceUnsafe(reqInstanceId);
        if (res.changed) changed = true;
      }

      const now = this._now();
      const prev = this._state.windows[windowId] || null;
      const prevMeta = this._state.windowMeta[windowId] || null;
      const sessionName = meta.sessionName !== undefined
        ? normalizeText(meta.sessionName)
        : (prev?.sessionName || prevMeta?.anchor?.sessionName || '');
      const windowIndex = meta.windowIndex !== undefined
        ? normalizeWindowIndex(meta.windowIndex)
        : (prev?.windowIndex ?? prevMeta?.anchor?.windowIndex ?? null);
      const windowName = meta.windowName !== undefined
        ? normalizeText(meta.windowName)
        : (prev?.windowName || prevMeta?.anchor?.windowName || '');

      const candidate = {
        ...cleanView,
        sessionName,
        windowIndex,
        windowName,
        updatedAt: now,
      };

      if (!prev || !sameEntry(prev, candidate)) {
        this._state.windows[windowId] = candidate;
        this._trimWindowsUnsafe(windowId);
        changed = true;
      }

      const anchorHint = { sessionName, windowIndex, windowName };
      if (meta.windowMeta !== undefined) {
        const candidateMeta = sanitizeWindowMetaPayload(meta.windowMeta, {
          strict: true,
          prev: prevMeta,
          anchorHint,
          fallbackNow: now,
        });
        if (!prevMeta || !sameWindowMeta(prevMeta, candidateMeta)) {
          this._state.windowMeta[windowId] = candidateMeta;
          this._trimWindowMetaUnsafe(windowId);
          changed = true;
        }
      } else if (prevMeta) {
        const nextAnchor = normalizeAnchor(anchorHint, prevMeta.anchor);
        if ((prevMeta.anchor?.sessionName || '') !== nextAnchor.sessionName
          || (prevMeta.anchor?.windowIndex ?? null) !== nextAnchor.windowIndex
          || (prevMeta.anchor?.windowName || '') !== nextAnchor.windowName) {
          this._state.windowMeta[windowId] = { ...prevMeta, anchor: nextAnchor, updatedAt: now };
          changed = true;
        }
      }

      if (changed) await this._writeUnsafe();
      return {
        changed,
        instanceId: this._state.instanceId,
        windowId,
        window: clone(this._state.windows[windowId]),
        ...(this._state.windowMeta[windowId] ? { windowMeta: clone(this._state.windowMeta[windowId]) } : {}),
      };
    });
  }

  setWindowMeta(windowId, rawMeta, context = {}) {
    if (!WINDOW_ID_RE.test(String(windowId || ''))) {
      return Promise.reject(validationError('invalid_window_id'));
    }
    try {
      sanitizeWindowMetaPayload(rawMeta, { strict: true });
    } catch (err) {
      return Promise.reject(err);
    }
    return this._enqueue(async () => {
      await this.load();
      let changed = false;
      const reqInstanceId = normalizeInstanceId(context.instanceId);
      if (reqInstanceId && this._state.instanceId !== reqInstanceId) {
        const res = this._setServerInstanceUnsafe(reqInstanceId);
        if (res.changed) changed = true;
      }

      const now = this._now();
      const prevWin = this._state.windows[windowId] || null;
      const prevMeta = this._state.windowMeta[windowId] || null;
      const anchorHint = {
        sessionName: context.sessionName !== undefined
          ? context.sessionName
          : (prevMeta?.anchor?.sessionName || prevWin?.sessionName || ''),
        windowIndex: context.windowIndex !== undefined
          ? context.windowIndex
          : (prevMeta?.anchor?.windowIndex ?? prevWin?.windowIndex ?? null),
        windowName: context.windowName !== undefined
          ? context.windowName
          : (prevMeta?.anchor?.windowName || prevWin?.windowName || ''),
      };
      const candidateMeta = sanitizeWindowMetaPayload(rawMeta, {
        strict: true,
        prev: prevMeta,
        anchorHint,
        fallbackNow: now,
      });

      if (!prevMeta || !sameWindowMeta(prevMeta, candidateMeta)) {
        this._state.windowMeta[windowId] = candidateMeta;
        this._trimWindowMetaUnsafe(windowId);
        changed = true;
      }

      if (changed) await this._writeUnsafe();
      return {
        changed,
        instanceId: this._state.instanceId,
        windowId,
        ...(prevWin ? { window: clone(prevWin) } : {}),
        windowMeta: clone(this._state.windowMeta[windowId]),
      };
    });
  }

  deleteWindowStageView(windowId, { scope = 'all' } = {}) {
    if (!WINDOW_ID_RE.test(String(windowId || ''))) {
      return Promise.reject(validationError('invalid_window_id'));
    }
    return this._enqueue(async () => {
      await this.load();
      let changed = false;
      if (scope !== 'meta' && this._state.windows[windowId]) {
        delete this._state.windows[windowId];
        changed = true;
      }
      if (scope !== 'view' && this._state.windowMeta[windowId]) {
        delete this._state.windowMeta[windowId];
        changed = true;
      }
      if (changed) await this._writeUnsafe();
      return { changed, instanceId: this._state.instanceId, windowId };
    });
  }

  forgetWindow(windowId) {
    if (!WINDOW_ID_RE.test(String(windowId || ''))) return Promise.resolve({ changed: false });
    return this._enqueue(async () => {
      await this.load();
      let changed = false;
      if (this._state.windows[windowId]) {
        delete this._state.windows[windowId];
        changed = true;
      }
      if (this._state.windowMeta[windowId]) {
        delete this._state.windowMeta[windowId];
        changed = true;
      }
      if (changed) await this._writeUnsafe();
      return { changed };
    });
  }

  forgetSessionWindows(windowIds) {
    const ids = new Set((Array.isArray(windowIds) ? windowIds : []).filter((id) => WINDOW_ID_RE.test(String(id || ''))));
    if (ids.size === 0) return Promise.resolve({ changed: false });
    return this._enqueue(async () => {
      await this.load();
      let changed = false;
      for (const id of ids) {
        if (this._state.windows[id]) {
          delete this._state.windows[id];
          changed = true;
        }
        if (this._state.windowMeta[id]) {
          delete this._state.windowMeta[id];
          changed = true;
        }
      }
      if (changed) await this._writeUnsafe();
      return { changed };
    });
  }

  sweepLiveWindows(instanceId, liveWindowIds, windowMetaById = null) {
    const cleanInstanceId = normalizeInstanceId(instanceId);
    if (!cleanInstanceId || !(liveWindowIds instanceof Set)) return Promise.resolve({ changed: false });
    return this._enqueue(async () => {
      await this.load();
      let changed = false;
      if (this._state.instanceId && this._state.instanceId !== cleanInstanceId) {
        this._setServerInstanceUnsafe(cleanInstanceId);
        changed = true;
      }
      if (!this._state.instanceId) this._state.instanceId = cleanInstanceId;

      const staleArchive = { windows: {}, windowMeta: {} };
      for (const windowId of Object.keys(this._state.windows)) {
        if (!liveWindowIds.has(windowId)) {
          staleArchive.windows[windowId] = this._state.windows[windowId];
          delete this._state.windows[windowId];
          changed = true;
        }
      }
      for (const windowId of Object.keys(this._state.windowMeta)) {
        if (!liveWindowIds.has(windowId)) {
          staleArchive.windowMeta[windowId] = this._state.windowMeta[windowId];
          delete this._state.windowMeta[windowId];
          changed = true;
        }
      }

      if (windowMetaById instanceof Map) {
        const now = this._now();
        const unmatchedLive = [];
        for (const windowId of liveWindowIds) {
          if (!WINDOW_ID_RE.test(windowId)) continue;
          const meta = windowMetaById.get(windowId);
          if (!meta) continue;
          const win = this._state.windows[windowId];
          if (win) {
            if (meta.sessionName && win.sessionName !== meta.sessionName) {
              win.sessionName = normalizeText(meta.sessionName);
              changed = true;
            }
            if (meta.windowIndex !== undefined && win.windowIndex !== normalizeWindowIndex(meta.windowIndex)) {
              win.windowIndex = normalizeWindowIndex(meta.windowIndex);
              changed = true;
            }
            if (meta.windowName && win.windowName !== meta.windowName) {
              win.windowName = normalizeText(meta.windowName);
              changed = true;
            }
          }
          const winMeta = this._state.windowMeta[windowId];
          if (winMeta) {
            const nextAnchor = normalizeAnchor(meta, winMeta.anchor);
            if ((winMeta.anchor?.sessionName || '') !== nextAnchor.sessionName
              || (winMeta.anchor?.windowIndex ?? null) !== nextAnchor.windowIndex
              || (winMeta.anchor?.windowName || '') !== nextAnchor.windowName) {
              winMeta.anchor = nextAnchor;
              changed = true;
            }
          }
          if (!win || !winMeta) {
            const anchor = normalizeAnchor(meta);
            if (hasValidAnchor(anchor)) {
              unmatchedLive.push({ newWindowId: windowId, anchor });
            }
          }
        }

        const claimFromArchive = (archive, { allowLoose, deferPaneGroups }) => {
          if (!archive || unmatchedLive.length === 0) return;
          const stillUnmatched = unmatchedLive.filter(
            (t) => !this._state.windows[t.newWindowId] || !this._state.windowMeta[t.newWindowId],
          );
          if (stillUnmatched.length === 0) return;
          const matches = matchTargetsToArchive(stillUnmatched, archive, { allowOrigWindowId: false, allowLoose });
          for (const [target, sourceId] of matches.entries()) {
            const sourceWin = archive.windows?.[sourceId];
            const sourceMeta = archive.windowMeta?.[sourceId];
            if (sourceWin && !this._state.windows[target.newWindowId]) {
              this._state.windows[target.newWindowId] = {
                mode: normalizeStageViewMode(sourceWin.mode) || 'cockpit',
                cockpitLayout: VALID_COCKPIT_LAYOUTS.has(sourceWin.cockpitLayout) ? sourceWin.cockpitLayout : 'right',
                ribbonWidthPct: VALID_RIBBON_WIDTHS.has(Number(sourceWin.ribbonWidthPct)) ? Number(sourceWin.ribbonWidthPct) : 68,
                sessionName: target.anchor.sessionName || sourceWin.sessionName || '',
                windowIndex: target.anchor.windowIndex ?? sourceWin.windowIndex ?? null,
                windowName: target.anchor.windowName || sourceWin.windowName || '',
                updatedAt: now,
              };
              changed = true;
              const hasStageGroups = Boolean(sourceWin.stageGroup || (Array.isArray(sourceWin.stageGroups) && sourceWin.stageGroups.length));
              if (!deferPaneGroups || !hasStageGroups) {
                delete archive.windows[sourceId];
              }
            }
            if (sourceMeta && !this._state.windowMeta[target.newWindowId]) {
              this._state.windowMeta[target.newWindowId] = {
                category: sourceMeta.category || '',
                tags: Array.isArray(sourceMeta.tags) ? [...sourceMeta.tags] : [],
                pinned: Boolean(sourceMeta.pinned),
                anchor: normalizeAnchor(target.anchor, sourceMeta.anchor),
                updatedAt: now,
              };
              delete archive.windowMeta[sourceId];
              changed = true;
            }
          }
        };

        if (Object.keys(staleArchive.windows).length > 0 || Object.keys(staleArchive.windowMeta).length > 0) {
          claimFromArchive(staleArchive, { allowLoose: false, deferPaneGroups: false });
        }

        const cutoff = now - ARCHIVE_TTL_MS;
        const validArchives = this._state.archivedInstances.filter((entry) => Number(entry.archivedAt) > cutoff);
        const latestArchive = validArchives[validArchives.length - 1];
        if (latestArchive) {
          claimFromArchive(latestArchive, { allowLoose: true, deferPaneGroups: true });
          this._state.archivedInstances = this._state.archivedInstances.filter(
            (entry) => Object.keys(entry.windows || {}).length > 0 || Object.keys(entry.windowMeta || {}).length > 0,
          );
        }
      }

      if (changed) {
        this._trimWindowsUnsafe();
        this._trimWindowMetaUnsafe();
        await this._writeUnsafe();
      }
      return { changed };
    });
  }

  migrateRestoredWindows(nextInstanceId, mappings = []) {
    const cleanNext = normalizeInstanceId(nextInstanceId);
    if (!cleanNext || !Array.isArray(mappings) || mappings.length === 0) {
      return Promise.resolve({ migratedWindows: 0 });
    }
    return this._enqueue(async () => {
      await this.load();
      if (this._state.instanceId !== cleanNext) {
        this._setServerInstanceUnsafe(cleanNext);
      }
      const cutoff = this._now() - ARCHIVE_TTL_MS;
      const validArchives = this._state.archivedInstances.filter((entry) => Number(entry.archivedAt) > cutoff);
      const archive = validArchives[validArchives.length - 1];
      if (!archive) return { migratedWindows: 0 };

      const archiveWindows = archive.windows || {};
      const archiveWindowMeta = archive.windowMeta || {};
      const targets = mappings
        .filter((map) => map && WINDOW_ID_RE.test(String(map.newWindowId || '')))
        .map((map) => ({
          map,
          origWindowId: map.origWindowId || null,
          anchor: normalizeAnchor({
            sessionName: map.anchor?.sessionName ?? map.sessionName,
            windowIndex: map.anchor?.windowIndex ?? map.windowIndex,
            windowName: map.anchor?.windowName ?? map.windowName,
          }),
        }));

      const matched = matchTargetsToArchive(targets, archive, { allowOrigWindowId: true, allowLoose: true });
      const consumedWinIds = new Set();
      let migratedWindows = 0;
      const now = this._now();

      for (const [target, sourceWinId] of matched.entries()) {
        const { map } = target;
        consumedWinIds.add(sourceWinId);
        let restoredAny = false;

        const sourceWin = archiveWindows[sourceWinId];
        if (sourceWin) {
          const existingWin = this._state.windows[map.newWindowId];
          const remapped = remapWindowEntryForRestore(sourceWin, map, now);
          if (!existingWin) {
            this._state.windows[map.newWindowId] = remapped;
            restoredAny = true;
          } else if (!existingWin.stageGroup && !existingWin.stageGroups && (remapped.stageGroup || remapped.stageGroups)) {
            this._state.windows[map.newWindowId] = {
              ...existingWin,
              ...(remapped.stageGroup ? { stageGroup: remapped.stageGroup } : {}),
              ...(remapped.stageGroups ? { stageGroups: remapped.stageGroups } : {}),
              ...(remapped.activeStageGroupId ? { activeStageGroupId: remapped.activeStageGroupId } : {}),
              updatedAt: now,
            };
            restoredAny = true;
          }
        }

        const sourceMeta = archiveWindowMeta[sourceWinId];
        if (sourceMeta && !this._state.windowMeta[map.newWindowId]) {
          this._state.windowMeta[map.newWindowId] = {
            category: sourceMeta.category || '',
            tags: Array.isArray(sourceMeta.tags) ? [...sourceMeta.tags] : [],
            pinned: Boolean(sourceMeta.pinned),
            anchor: normalizeAnchor({
              sessionName: map.restoredSessionName || map.sessionName || target.anchor.sessionName,
              windowIndex: map.windowIndex ?? target.anchor.windowIndex,
              windowName: map.windowName || target.anchor.windowName,
            }, sourceMeta.anchor),
            updatedAt: now,
          };
          restoredAny = true;
        }

        if (restoredAny) migratedWindows += 1;
      }

      for (const usedId of consumedWinIds) {
        delete archiveWindows[usedId];
        delete archiveWindowMeta[usedId];
      }
      if (Object.keys(archiveWindows).length === 0 && Object.keys(archiveWindowMeta).length === 0) {
        this._state.archivedInstances = this._state.archivedInstances.filter((entry) => entry !== archive);
      }

      if (migratedWindows > 0) {
        this._trimWindowsUnsafe();
        this._trimWindowMetaUnsafe();
        await this._writeUnsafe();
      }
      return { migratedWindows };
    });
  }

  _trimWindowMetaUnsafe(protectedWindowId = null) {
    this._state.windowMeta = trimWindowMap(this._state.windowMeta, protectedWindowId, compareMetaEntries);
  }

  _trimWindowsUnsafe(protectedWindowId = null) {
    this._state.windows = trimWindowMap(this._state.windows, protectedWindowId, compareByUpdatedAt);
  }

  _enqueue(fn) {
    const next = this._queue.then(fn, fn);
    this._queue = next.catch(() => {});
    return next;
  }

  async _writeUnsafe() {
    await mkdir(dirname(this.filePath), { recursive: true, mode: DIR_MODE });
    const tmp = `${this.filePath}.tmp.${process.pid}`;
    await writeFile(tmp, JSON.stringify(this._state), { mode: FILE_MODE });
    await replaceFile(tmp, this.filePath);
  }
}
