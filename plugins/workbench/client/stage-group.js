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

export function computeDropZone(rect, clientX, clientY, { railHeight = 30, edgeRatio = 0.2 } = {}) {
  if (!rect || ![rect.left, rect.top, rect.width, rect.height, clientX, clientY].every(Number.isFinite)) return null;
  const { left, top, width, height } = rect;
  if (width <= 0 || height <= 0) return null;
  const x = clientX - left;
  const y = clientY - top;
  if (x < 0 || x > width || y < 0 || y < railHeight || y > height) return null;
  const bodyHeight = Math.max(1, height - railHeight);
  const edges = [
    ['left', x / width], ['right', (width - x) / width],
    ['top', (y - railHeight) / bodyHeight], ['bottom', (height - y) / bodyHeight],
  ];
  let zone = 'center';
  let closest = edgeRatio;
  for (const [side, distance] of edges) {
    if (distance < closest || (distance === closest && zone === 'center')) {
      zone = side;
      closest = distance;
    }
  }
  return zone;
}
