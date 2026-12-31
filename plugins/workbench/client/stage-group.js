export const MIN_SPLIT_RATIO = 0.08;

function isPane(node) {
  return node?.type === 'pane' && typeof node.paneId === 'string' && node.paneId.length > 0;
}

function isSplit(node) {
  return node?.type === 'split' && (node.dir === 'row' || node.dir === 'col') && Array.isArray(node.children);
}

export function normalizeRatios(ratios, count) {
  if (!Number.isInteger(count) || count <= 0) return [];
  const equal = () => Array(count).fill(1 / count);
  if (!Array.isArray(ratios) || ratios.length !== count) return equal();
  const weights = Array.from(ratios);
  if (!weights.every((ratio) => Number.isFinite(ratio) && ratio > 0)) return equal();
  let total = weights.reduce((sum, ratio) => sum + ratio, 0);
  if (!Number.isFinite(total)) {
    const largest = weights.reduce((max, ratio) => Math.max(max, ratio), 0);
    for (let i = 0; i < weights.length; i += 1) weights[i] /= largest;
    total = weights.reduce((sum, ratio) => sum + ratio, 0);
  }
  if (Math.abs(total - 1) <= Number.EPSILON) return weights;
  const normalized = weights.map((ratio) => ratio / total);
  return normalized.every((ratio) => ratio > 0) ? normalized : equal();
}

export function createStageGroup(paneId) {
  return { type: 'pane', paneId };
}

function* leafIds(node) {
  if (isPane(node)) yield node.paneId;
  else if (isSplit(node)) {
    for (const child of node.children) yield* leafIds(child);
  }
}

export function collectStagePaneIds(root) {
  return new Set(leafIds(root));
}

export function countStagePanes(root) {
  let count = 0;
  for (const _paneId of leafIds(root)) count += 1;
  return count;
}

function findPanePath(node, paneId, path = []) {
  if (isPane(node)) return node.paneId === paneId ? path : null;
  if (isSplit(node)) {
    for (let index = 0; index < node.children.length; index += 1) {
      path.push(index);
      if (findPanePath(node.children[index], paneId, path)) return path;
      path.pop();
    }
  }
  return null;
}

export function containsStagePane(root, paneId) {
  return findPanePath(root, paneId) !== null;
}

function updateAtPath(node, path, update, depth = 0) {
  if (depth === path.length) return update(node);
  const index = path[depth];
  if (!isSplit(node) || !Number.isInteger(index) || index < 0 || index >= node.children.length) return node;
  const child = node.children[index];
  const next = updateAtPath(child, path, update, depth + 1);
  if (next === child) return node;
  const children = node.children.slice();
  children[index] = next;
  return { ...node, children };
}

export function insertPaneIntoStageGroup(root, targetPaneId, newPaneId, placement = 'right') {
  const newPane = createStageGroup(newPaneId);
  if (containsStagePane(root, newPaneId)) {
    if (targetPaneId === newPaneId) return root;
    root = removePaneFromStageGroup(root, newPaneId).root;
  }

  const firstPaneId = leafIds(root).next().value;
  if (firstPaneId === undefined) return newPane;
  const path = findPanePath(root, targetPaneId) ?? findPanePath(root, firstPaneId);
  const dir = placement === 'top' || placement === 'bottom' ? 'col' : 'row';
  const before = placement === 'left' || placement === 'top';
  const targetIndex = path.at(-1);
  const wrap = (target) => ({
    type: 'split', dir, ratios: [0.5, 0.5], children: before ? [newPane, target] : [target, newPane],
  });
  if (!path.length) return wrap(root);

  return updateAtPath(root, path.slice(0, -1), (parent) => {
    const children = parent.children.slice();
    if (parent.dir !== dir) {
      children[targetIndex] = wrap(children[targetIndex]);
      return { ...parent, children };
    }
    const ratios = normalizeRatios(parent.ratios, children.length);
    const half = ratios[targetIndex] / 2;
    ratios.splice(targetIndex, 1, half, half);
    children.splice(targetIndex + (before ? 0 : 1), 0, newPane);
    return { ...parent, children, ratios: half > 0 ? ratios : normalizeRatios(ratios, children.length) };
  });
}

export function replacePaneInStageGroup(root, targetPaneId, nextPaneId) {
  if (!root) return createStageGroup(nextPaneId);
  if (targetPaneId === nextPaneId) return root;
  if (containsStagePane(root, nextPaneId)) return swapPanesInStageGroup(root, targetPaneId, nextPaneId);
  const path = findPanePath(root, targetPaneId);
  return path ? updateAtPath(root, path, () => createStageGroup(nextPaneId)) : root;
}

export function swapPanesInStageGroup(root, paneA, paneB) {
  if (paneA === paneB) return root;
  const pathA = findPanePath(root, paneA);
  const pathB = findPanePath(root, paneB);
  if (!pathA || !pathB) return root;
  const next = updateAtPath(root, pathA, () => createStageGroup(paneB));
  return updateAtPath(next, pathB, () => createStageGroup(paneA));
}

export function removePaneFromStageGroup(root, paneId) {
  const path = findPanePath(root, paneId);
  if (!path) return { root: root ?? null, nextActivePaneId: null };
  const ordered = [...leafIds(root)];
  const index = ordered.indexOf(paneId);
  const nextActivePaneId = ordered[index + 1] ?? ordered[index - 1] ?? null;

  function remove(node, depth) {
    if (depth === path.length) return null;
    const childIndex = path[depth];
    const children = node.children.slice();
    const remaining = remove(children[childIndex], depth + 1);
    if (remaining) {
      children[childIndex] = remaining;
      return children.length === 1 ? remaining : { ...node, children };
    }
    children.splice(childIndex, 1);
    if (children.length <= 1) return children[0] ?? null;
    const ratios = normalizeRatios(node.ratios, node.children.length);
    ratios.splice(childIndex, 1);
    return { ...node, children, ratios: normalizeRatios(ratios, children.length) };
  }

  return { root: remove(root, 0), nextActivePaneId };
}

export function resizeStageGroupDivider(root, path = [], dividerIndex, deltaRatio) {
  if (!Number.isInteger(dividerIndex) || dividerIndex < 0 || !Number.isFinite(deltaRatio) || deltaRatio === 0) return root;
  return updateAtPath(root, path, (branch) => {
    if (!isSplit(branch) || dividerIndex >= branch.children.length - 1) return branch;
    const ratios = normalizeRatios(branch.ratios, branch.children.length);
    const combined = ratios[dividerIndex] + ratios[dividerIndex + 1];
    // Narrow pairs may share less than 16% of the branch. Keep the pair's total in that case.
    const floor = Math.min(MIN_SPLIT_RATIO, combined / 2);
    const maximum = combined - floor;
    const leading = Math.max(floor, Math.min(maximum, ratios[dividerIndex] + deltaRatio));
    const trailing = leading === maximum ? floor : combined - leading;
    if (leading === ratios[dividerIndex] && trailing === ratios[dividerIndex + 1]) return branch;
    ratios[dividerIndex] = leading;
    ratios[dividerIndex + 1] = trailing;
    return { ...branch, ratios };
  });
}

export function equalizeStageGroupBranch(root, path = []) {
  return updateAtPath(root, path, (branch) => isSplit(branch)
    ? { ...branch, ratios: normalizeRatios(null, branch.children.length) }
    : branch);
}

function cleanTree(root, live) {
  const panes = new Set();
  const visited = new Set();

  function clean(node) {
    if (isPane(node)) {
      const { paneId } = node;
      if (panes.has(paneId) || (live && !live.has(paneId))) return null;
      panes.add(paneId);
      return createStageGroup(paneId);
    }
    if (!isSplit(node) || visited.has(node)) return null;
    visited.add(node);
    const weights = normalizeRatios(node.ratios, node.children.length);
    const children = [];
    const ratios = [];
    node.children.forEach((child, index) => {
      const next = clean(child);
      if (next) {
        children.push(next);
        ratios.push(weights[index]);
      }
    });
    if (children.length <= 1) return children[0] ?? null;
    return { type: 'split', dir: node.dir, children, ratios: normalizeRatios(ratios, children.length) };
  }

  return clean(root);
}

export function pruneStageGroup(root, liveIds, fallbackPaneId = null) {
  const live = liveIds instanceof Set ? liveIds : new Set(liveIds);
  const pruned = cleanTree(root, live);
  if (pruned) return pruned;
  if (live.has(fallbackPaneId) && typeof fallbackPaneId === 'string' && fallbackPaneId) return createStageGroup(fallbackPaneId);
  for (const paneId of live) {
    if (typeof paneId === 'string' && paneId) return createStageGroup(paneId);
  }
  return null;
}

export function serializeStageGroup(root) {
  return cleanTree(root, null);
}

export function deserializeStageGroup(raw, liveIds) {
  let root = raw;
  if (typeof raw === 'string') {
    try { root = JSON.parse(raw); } catch { root = null; }
  }
  return liveIds == null ? serializeStageGroup(root) : pruneStageGroup(root, liveIds);
}

export function stageGroupTopologyKey(root) {
  function encode(node) {
    if (isPane(node)) return node.paneId;
    if (!isSplit(node)) return null;
    const ratios = normalizeRatios(node.ratios, node.children.length);
    return [node.dir, ratios.map((ratio) => Math.round(ratio * 1000) / 1000), ...node.children.map(encode)];
  }
  return JSON.stringify(encode(root));
}

function normalizeStructureTree(root) {
  const seenPanes = new Set();
  const visited = new Set();

  function walk(node) {
    if (isPane(node)) {
      if (seenPanes.has(node.paneId)) return null;
      seenPanes.add(node.paneId);
      return createStageGroup(node.paneId);
    }
    if (!isSplit(node) || visited.has(node)) return null;
    visited.add(node);
    const children = [];
    for (const child of node.children) {
      const next = walk(child);
      if (!next) continue;
      if (next.type === 'split' && next.dir === node.dir) {
        for (const grand of next.children) children.push(grand);
      } else {
        children.push(next);
      }
    }
    visited.delete(node);
    if (!children.length) return null;
    if (children.length === 1) return children[0];
    return { type: 'split', dir: node.dir, children };
  }

  return walk(root);
}

export function stageGroupStructureSignature(node) {
  const normalized = normalizeStructureTree(node);
  if (!normalized) return '';
  function encode(cur) {
    if (cur.type === 'pane') return cur.paneId;
    return [cur.dir, ...cur.children.map(encode)];
  }
  return JSON.stringify(encode(normalized));
}

function firstStructureLeaf(node) {
  let cur = node;
  while (cur && cur.type === 'split' && cur.children.length) {
    cur = cur.children[0];
  }
  return cur?.type === 'pane' ? cur.paneId : null;
}

export function planStageGroupJoins(root, seedPaneId) {
  if (typeof seedPaneId !== 'string' || !seedPaneId) return [];
  const normalized = normalizeStructureTree(root);
  if (!normalized || !containsStagePane(normalized, seedPaneId)) return [];
  const steps = [];

  function build(node, repPaneId) {
    if (!node || node.type !== 'split' || node.children.length < 2) return;
    const seedIndex = node.children.findIndex((child) => containsStagePane(child, repPaneId));
    if (seedIndex < 0) return;
    const direction = node.dir === 'col' ? 'vertical' : 'horizontal';
    const reps = node.children.map((child, idx) => (idx === seedIndex ? repPaneId : firstStructureLeaf(child)));
    for (let j = seedIndex - 1; j >= 0; j -= 1) {
      if (reps[j] && reps[j + 1]) {
        steps.push({ paneId: reps[j], anchorPaneId: reps[j + 1], direction, before: true });
      }
    }
    for (let j = seedIndex + 1; j < node.children.length; j += 1) {
      if (reps[j] && reps[j - 1]) {
        steps.push({ paneId: reps[j], anchorPaneId: reps[j - 1], direction, before: false });
      }
    }
    for (let m = 0; m < node.children.length; m += 1) {
      if (reps[m]) build(node.children[m], reps[m]);
    }
  }

  build(normalized, seedPaneId);
  return steps;
}

export function computeDropZone(rect, clientX, clientY, {
  railHeight = 30,
  edgeRatio = 0.32,
  sideRatio = edgeRatio,
  prevZone = null,
  hysteresis = 0.035,
} = {}) {
  if (!rect || ![rect.left, rect.top, rect.width, rect.height, clientX, clientY].every(Number.isFinite)) return null;
  const { left, top, width, height } = rect;
  if (width <= 0 || height <= 0) return null;
  const x = clientX - left;
  const y = clientY - top;
  if (x < 0 || x > width || y < 0 || y < railHeight || y > height) return null;
  const bodyHeight = Math.max(1, height - railHeight);
  const dist = {
    left: x / width,
    right: (width - x) / width,
    top: (y - railHeight) / bodyHeight,
    bottom: (height - y) / bodyHeight,
  };
  const limit = {
    left: sideRatio,
    right: sideRatio,
    top: edgeRatio,
    bottom: edgeRatio,
  };
  const sides = ['left', 'right', 'top', 'bottom'];
  if (prevZone && Object.prototype.hasOwnProperty.call(dist, prevZone) && dist[prevZone] <= limit[prevZone] + hysteresis) {
    let better = null;
    let bestBeat = dist[prevZone] - hysteresis;
    for (const side of sides) {
      if (side === prevZone) continue;
      if (dist[side] <= limit[side] && dist[side] < bestBeat) {
        bestBeat = dist[side];
        better = side;
      }
    }
    return better || prevZone;
  }
  let zone = 'center';
  let closest = Infinity;
  for (const side of sides) {
    if (dist[side] <= limit[side] && dist[side] < closest) {
      zone = side;
      closest = dist[side];
    }
  }
  return zone;
}

export function resolveStageDropTarget({
  stageRect,
  leafRects = [],
  clientX,
  clientY,
  sourcePaneIds = [],
  prevTarget = null,
  railHeight = 30,
  edgeRatio = 0.32,
  sideRatio = edgeRatio,
  hysteresis = 0.035,
} = {}) {
  if (!stageRect || ![stageRect.left, stageRect.top, stageRect.width, stageRect.height, clientX, clientY].every(Number.isFinite)) {
    return null;
  }
  const { left, top, width, height } = stageRect;
  if (width <= 0 || height <= 0) return null;
  const right = left + width;
  const bottom = top + height;
  if (clientX < left || clientX > right || clientY < top || clientY > bottom) return null;

  const srcSet = new Set((Array.isArray(sourcePaneIds) ? sourcePaneIds : []).filter(Boolean));
  const stagePaneIds = leafRects.map((item) => item?.paneId).filter(Boolean);
  const hasRemainingStagePanes = stagePaneIds.some((id) => !srcSet.has(id));

  if (leafRects.length >= 2 && hasRemainingStagePanes) {
    const band = Math.max(16, Math.min(26, Math.min(width, height) * 0.055));
    const bandHyst = 8;
    const d = {
      left: clientX - left,
      right: right - clientX,
      top: clientY - top,
      bottom: bottom - clientY,
    };
    const rootSides = ['left', 'right', 'top', 'bottom'];
    if (prevTarget?.scope === 'root' && Object.prototype.hasOwnProperty.call(d, prevTarget.zone) && d[prevTarget.zone] <= band + bandHyst) {
      let better = null;
      let bestDist = d[prevTarget.zone] - bandHyst;
      for (const side of rootSides) {
        if (side === prevTarget.zone) continue;
        if (d[side] <= band && d[side] < bestDist) {
          bestDist = d[side];
          better = side;
        }
      }
      return { scope: 'root', zone: better || prevTarget.zone, targetPaneId: null };
    }
    let rootZone = null;
    let bestRoot = Infinity;
    for (const side of rootSides) {
      if (d[side] <= band && d[side] < bestRoot) {
        bestRoot = d[side];
        rootZone = side;
      }
    }
    if (rootZone) {
      return { scope: 'root', zone: rootZone, targetPaneId: null };
    }
  }

  for (const item of leafRects) {
    const rect = item?.rect;
    const targetPaneId = item?.paneId;
    if (!rect || !targetPaneId) continue;
    if (clientX < rect.left || clientX > rect.left + rect.width || clientY < rect.top || clientY > rect.top + rect.height) {
      continue;
    }
    if (srcSet.has(targetPaneId)) return null;
    const prevLeafZone = (prevTarget?.scope === 'leaf' && prevTarget?.targetPaneId === targetPaneId) ? prevTarget.zone : null;
    const zone = computeDropZone(rect, clientX, clientY, {
      railHeight,
      edgeRatio,
      sideRatio,
      prevZone: prevLeafZone,
      hysteresis,
    });
    if (!zone) return null;
    return { scope: 'leaf', zone, targetPaneId };
  }
  return null;
}

export function buildBalancedStageGroup(paneIds, layoutMode = 'grid') {
  const unique = [];
  const seen = new Set();
  for (const pid of (Array.isArray(paneIds) ? paneIds : [])) {
    if (typeof pid !== 'string' || !pid || seen.has(pid)) continue;
    seen.add(pid);
    unique.push(pid);
  }
  if (!unique.length) return null;
  if (unique.length === 1) return createStageGroup(unique[0]);
  if (layoutMode === 'row' || layoutMode === 'col') {
    return {
      type: 'split',
      dir: layoutMode,
      ratios: normalizeRatios(null, unique.length),
      children: unique.map(createStageGroup),
    };
  }
  const cols = Math.ceil(Math.sqrt(unique.length));
  const rowNodes = [];
  for (let i = 0; i < unique.length; i += cols) {
    const slice = unique.slice(i, i + cols);
    if (slice.length === 1) rowNodes.push(createStageGroup(slice[0]));
    else {
      rowNodes.push({
        type: 'split',
        dir: 'row',
        ratios: normalizeRatios(null, slice.length),
        children: slice.map(createStageGroup),
      });
    }
  }
  if (rowNodes.length === 1) return rowNodes[0];
  return {
    type: 'split',
    dir: 'col',
    ratios: normalizeRatios(null, rowNodes.length),
    children: rowNodes,
  };
}

export function insertSubtreeIntoStageGroup(root, targetPaneId, subtree, placement = 'right') {
  const cleanSub = serializeStageGroup(subtree);
  if (!cleanSub) return root ?? null;
  const draggedIds = collectStagePaneIds(cleanSub);
  if (draggedIds.has(targetPaneId)) return root ?? null;
  let working = root ? serializeStageGroup(root) : null;
  if (working) {
    for (const pid of draggedIds) {
      if (containsStagePane(working, pid)) working = removePaneFromStageGroup(working, pid).root;
    }
  }
  if (!working) return cleanSub;
  const firstPaneId = leafIds(working).next().value;
  if (!firstPaneId) return cleanSub;
  const resolvedTarget = containsStagePane(working, targetPaneId) ? targetPaneId : firstPaneId;
  const dir = placement === 'top' || placement === 'bottom' ? 'col' : 'row';
  const before = placement === 'left' || placement === 'top';
  if (countStagePanes(cleanSub) === 1 && isPane(cleanSub)) {
    return insertPaneIntoStageGroup(working, resolvedTarget, cleanSub.paneId, placement);
  }
  const path = findPanePath(working, resolvedTarget);
  if (!path || !path.length) {
    return {
      type: 'split',
      dir,
      ratios: [0.5, 0.5],
      children: before ? [cleanSub, working] : [working, cleanSub],
    };
  }
  const targetIndex = path.at(-1);
  return updateAtPath(working, path.slice(0, -1), (parent) => {
    const children = parent.children.slice();
    if (parent.dir !== dir) {
      children[targetIndex] = {
        type: 'split',
        dir,
        ratios: [0.5, 0.5],
        children: before ? [cleanSub, children[targetIndex]] : [children[targetIndex], cleanSub],
      };
      return { ...parent, children };
    }
    const ratios = normalizeRatios(parent.ratios, children.length);
    const half = ratios[targetIndex] / 2;
    ratios.splice(targetIndex, 1, half, half);
    children.splice(targetIndex + (before ? 0 : 1), 0, cleanSub);
    return { ...parent, children, ratios: half > 0 ? ratios : normalizeRatios(ratios, children.length) };
  });
}

export function wrapStageRootWithSubtree(root, subtree, edge = 'right') {
  const cleanSub = serializeStageGroup(subtree);
  if (!cleanSub) return root ?? null;
  const draggedIds = collectStagePaneIds(cleanSub);
  let remaining = root ? serializeStageGroup(root) : null;
  if (remaining) {
    for (const pid of draggedIds) {
      if (containsStagePane(remaining, pid)) remaining = removePaneFromStageGroup(remaining, pid).root;
    }
  }
  if (!remaining) return cleanSub;
  const dir = edge === 'top' || edge === 'bottom' ? 'col' : 'row';
  const before = edge === 'left' || edge === 'top';
  return {
    type: 'split',
    dir,
    ratios: [0.5, 0.5],
    children: before ? [cleanSub, remaining] : [remaining, cleanSub],
  };
}

const VALID_GROUP_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function createStageGroupId(prefix = 'sg') {
  const rand = globalThis.crypto?.randomUUID?.().slice(0, 8)
    || (Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6));
  return `${prefix}-${rand}`;
}

export function computeStageLayoutRects(root, { width = 24, height = 16, gap = 1.6, inset = 0.75 } = {}) {
  const out = [];
  if (!root || width <= 0 || height <= 0) return out;
  const startX = inset;
  const startY = inset;
  const usableW = Math.max(2, width - inset * 2);
  const usableH = Math.max(2, height - inset * 2);

  function walk(node, x, y, w, h) {
    if (!node) return;
    if (isPane(node)) {
      out.push({ paneId: node.paneId, x, y, width: Math.max(1, w), height: Math.max(1, h) });
      return;
    }
    if (!isSplit(node) || !node.children.length) return;
    if (node.children.length === 1) {
      walk(node.children[0], x, y, w, h);
      return;
    }
    const ratios = normalizeRatios(node.ratios, node.children.length);
    if (node.dir === 'row') {
      const innerW = Math.max(1, w - gap * (node.children.length - 1));
      let curX = x;
      node.children.forEach((child, i) => {
        const cw = Math.max(1, innerW * ratios[i]);
        walk(child, curX, y, cw, h);
        curX += cw + gap;
      });
    } else {
      const innerH = Math.max(1, h - gap * (node.children.length - 1));
      let curY = y;
      node.children.forEach((child, i) => {
        const ch = Math.max(1, innerH * ratios[i]);
        walk(child, x, curY, w, ch);
        curY += ch + gap;
      });
    }
  }

  walk(root, startX, startY, usableW, usableH);
  return out;
}

export function findStageGroupByPane(groups, paneId) {
  if (!Array.isArray(groups) || typeof paneId !== 'string' || !paneId) return null;
  return groups.find((g) => g?.root && containsStagePane(g.root, paneId)) || null;
}

export function dissolveStageGroupById(groups, groupId) {
  if (!Array.isArray(groups) || !groupId) return Array.isArray(groups) ? groups.slice() : [];
  return groups.filter((g) => g && g.id !== groupId);
}

export function removePaneFromStageGroups(groups, paneId) {
  if (!Array.isArray(groups) || typeof paneId !== 'string' || !paneId) return Array.isArray(groups) ? groups.slice() : [];
  const next = [];
  for (const g of groups) {
    if (!g?.root) continue;
    if (!containsStagePane(g.root, paneId)) {
      if (countStagePanes(g.root) >= 2) next.push(g);
      continue;
    }
    const { root, nextActivePaneId } = removePaneFromStageGroup(g.root, paneId);
    if (!root || countStagePanes(root) < 2) continue;
    const activePaneId = g.activePaneId === paneId || !containsStagePane(root, g.activePaneId)
      ? (nextActivePaneId && containsStagePane(root, nextActivePaneId) ? nextActivePaneId : leafIds(root).next().value)
      : g.activePaneId;
    next.push({ id: g.id, root, activePaneId });
  }
  return next;
}

function stripPanesFromGroupRoot(root, paneSet) {
  let cur = root;
  for (const pid of paneSet) {
    if (!cur) break;
    if (containsStagePane(cur, pid)) cur = removePaneFromStageGroup(cur, pid).root;
  }
  return cur;
}

export function upsertStageGroup(groups, { id = null, root, activePaneId = null } = {}) {
  const list = Array.isArray(groups) ? groups : [];
  const cleanRoot = serializeStageGroup(root);
  if (!cleanRoot || countStagePanes(cleanRoot) < 2) {
    const filtered = id ? dissolveStageGroupById(list, id) : list.slice();
    return { groups: filtered, activeGroupId: null };
  }
  const claimed = collectStagePaneIds(cleanRoot);
  const firstLeaf = leafIds(cleanRoot).next().value;
  const resolvedActive = (activePaneId && containsStagePane(cleanRoot, activePaneId)) ? activePaneId : firstLeaf;
  const targetId = typeof id === 'string' && VALID_GROUP_ID.test(id) ? id : null;
  const nextId = targetId || createStageGroupId();
  const next = [];
  let replaced = false;

  for (const g of list) {
    if (!g?.root) continue;
    if (targetId && g.id === targetId) {
      next.push({ id: targetId, root: cleanRoot, activePaneId: resolvedActive });
      replaced = true;
      continue;
    }
    const stripped = stripPanesFromGroupRoot(g.root, claimed);
    if (!stripped || countStagePanes(stripped) < 2) continue;
    const gActive = containsStagePane(stripped, g.activePaneId)
      ? g.activePaneId
      : leafIds(stripped).next().value;
    next.push({ id: g.id, root: stripped, activePaneId: gActive });
  }

  if (!replaced) {
    next.push({ id: nextId, root: cleanRoot, activePaneId: resolvedActive });
  }
  return { groups: next, activeGroupId: nextId };
}

export function pruneStageGroups(groups, liveIds, { preferGroupId = null } = {}) {
  if (!Array.isArray(groups) || !groups.length) return [];
  const live = liveIds instanceof Set ? liveIds : (liveIds != null ? new Set(liveIds) : null);
  const claimed = new Set();
  const seenIds = new Set();

  const normalizeEntry = (g) => {
    if (!g || typeof g !== 'object' || !g.root) return null;
    const rawId = typeof g.id === 'string' && VALID_GROUP_ID.test(g.id) ? g.id : createStageGroupId();
    const id = seenIds.has(rawId) ? createStageGroupId() : rawId;
    seenIds.add(id);
    const cleaned = serializeStageGroup(g.root);
    if (!cleaned) return null;
    const available = new Set();
    for (const pid of collectStagePaneIds(cleaned)) {
      if ((live && !live.has(pid)) || claimed.has(pid)) continue;
      available.add(pid);
    }
    if (available.size < 2) return null;
    const prunedRoot = cleanTree(cleaned, available);
    if (!prunedRoot || countStagePanes(prunedRoot) < 2) return null;
    for (const pid of collectStagePaneIds(prunedRoot)) claimed.add(pid);
    const activePaneId = (typeof g.activePaneId === 'string' && containsStagePane(prunedRoot, g.activePaneId))
      ? g.activePaneId
      : leafIds(prunedRoot).next().value;
    return { id, root: prunedRoot, activePaneId };
  };

  // Claim preferred group's panes first so an active group wins if persisted state ever had duplicates.
  let preferred = null;
  let preferredIndex = -1;
  if (preferGroupId) {
    preferredIndex = groups.findIndex((g) => g?.id === preferGroupId);
    if (preferredIndex >= 0) preferred = normalizeEntry(groups[preferredIndex]);
  }

  const out = [];
  groups.forEach((g, idx) => {
    if (idx === preferredIndex) {
      if (preferred) out.push(preferred);
      return;
    }
    const item = normalizeEntry(g);
    if (item) out.push(item);
  });
  return out;
}

export function serializeStageGroups(groups) {
  return pruneStageGroups(groups, null);
}

export function deserializeStageGroups(raw, liveIds = null, opts = {}) {
  let list = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch { list = []; }
  }
  return Array.isArray(list) ? pruneStageGroups(list, liveIds, opts) : [];
}
