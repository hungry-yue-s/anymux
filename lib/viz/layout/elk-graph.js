// Pure zero-dependency ESM layered graph layout (Sugiyama + compound zone boxing
// + swimlanes + obstacle-aware orthogonal corridor routing + collision-free label placement).

const DEFAULT_PADDING = 44;
const GROUP_HEADER_H = 34;
const GROUP_PAD_X = 24;
const GROUP_PAD_Y = 22;
const LANE_HEADER_W = 148;
const LANE_PAD_Y = 24;

// --- CJK-aware text measurement ---

export function isWideChar(codePoint) {
  return (
    codePoint > 0xffff
    || (codePoint >= 0x1100 && codePoint <= 0x115f)
    || (codePoint >= 0x2e80 && codePoint <= 0x303e)
    || (codePoint >= 0x3040 && codePoint <= 0xa4cf)
    || (codePoint >= 0xac00 && codePoint <= 0xd7a3)
    || (codePoint >= 0xf900 && codePoint <= 0xfaff)
    || (codePoint >= 0xfe10 && codePoint <= 0xfe6f)
    || (codePoint >= 0xff00 && codePoint <= 0xff60)
    || (codePoint >= 0xffe0 && codePoint <= 0xffe6)
  );
}

/**
 * Estimates rendered pixel width of a single line of text with CJK ~1.8x Latin ratio.
 */
export function measureTextWidth(text, fontSize = 13) {
  if (!text) return 0;
  const str = String(text);
  let maxLine = 0;
  for (const line of str.split('\n')) {
    let w = 0;
    for (const ch of line) {
      const cp = ch.codePointAt(0);
      if (isWideChar(cp)) {
        w += fontSize * 1.04;
      } else if (ch === ' ') {
        w += fontSize * 0.34;
      } else if ('ilI1|.,:;\'`!'.includes(ch)) {
        w += fontSize * 0.36;
      } else if ('WMmw@%#'.includes(ch)) {
        w += fontSize * 0.80;
      } else if (cp >= 65 && cp <= 90) {
        w += fontSize * 0.68;
      } else {
        w += fontSize * 0.58;
      }
    }
    if (w > maxLine) maxLine = w;
  }
  return Math.ceil(maxLine * 1.04);
}

export function estimateWrappedLines(text, maxWidth, fontSize = 12) {
  if (!text) return 0;
  const rawLines = String(text).split('\n');
  let total = 0;
  for (const line of rawLines) {
    const w = measureTextWidth(line, fontSize);
    total += Math.max(1, Math.ceil(w / Math.max(40, maxWidth)));
  }
  return total;
}

// --- Geometry helpers ---

export function rectsOverlap(a, b, pad = 0) {
  return (
    a.x < b.x + b.width + pad
    && a.x + a.width + pad > b.x
    && a.y < b.y + b.height + pad
    && a.y + a.height + pad > b.y
  );
}

/**
 * Exact segment vs axis-aligned rectangle intersection (Liang-Barsky).
 */
export function segmentIntersectsRect(p1, p2, rect, shrink = 0) {
  const rx1 = rect.x + shrink;
  const ry1 = rect.y + shrink;
  const rx2 = rect.x + rect.width - shrink;
  const ry2 = rect.y + rect.height - shrink;
  if (rx2 <= rx1 || ry2 <= ry1) return false;

  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;

  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [p1.x - rx1, rx2 - p1.x, p1.y - ry1, ry2 - p1.y];

  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-9) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

export function simplifyPolyline(points) {
  if (!points || points.length <= 2) return points || [];
  const dedup = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = dedup[dedup.length - 1];
    if (Math.hypot(points[i].x - prev.x, points[i].y - prev.y) > 0.5) {
      dedup.push(points[i]);
    }
  }
  if (dedup.length <= 2) return dedup;
  const out = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const a = out[out.length - 1];
    const b = dedup[i];
    const c = dedup[i + 1];
    const sameX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5;
    const sameY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5;
    if (!sameX && !sameY) out.push(b);
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

// --- Node sizing for general graph types ---

export function measureGraphNode(node, diagramType) {
  const isClassLike = diagramType === 'class' || (node.fields?.length > 0 || node.methods?.length > 0);
  if (isClassLike) {
    const stereotypeW = node.kind ? measureTextWidth(`<<${node.kind}>>`, 11) : 0;
    const labelW = measureTextWidth(node.label, 14);
    const subW = node.sublabel ? measureTextWidth(node.sublabel, 11) : 0;
    let bodyW = Math.max(stereotypeW, labelW, subW);

    for (const f of node.fields || []) {
      const prefix = f.key ? `${f.key} ` : '';
      const suffix = f.type ? `: ${f.type}` : '';
      bodyW = Math.max(bodyW, measureTextWidth(`${prefix}${f.name}${suffix}`, 12) + 12);
    }
    for (const m of node.methods || []) {
      bodyW = Math.max(bodyW, measureTextWidth(m, 12) + 12);
    }

    const width = Math.max(196, Math.min(360, bodyW + 44));
    const headerH = 38 + (node.kind ? 16 : 0) + (node.sublabel ? 16 : 0);
    const fieldsH = (node.fields?.length || 0) > 0 ? 14 + node.fields.length * 22 : 0;
    const methodsH = (node.methods?.length || 0) > 0 ? 14 + node.methods.length * 22 : 0;
    const height = Math.max(64, headerH + fieldsH + methodsH + 10);
    return { width: Math.ceil(width), height: Math.ceil(height) };
  }

  const labelW = measureTextWidth(node.label, 14);
  const subW = node.sublabel ? measureTextWidth(node.sublabel, 12) : 0;
  let metricsW = 0;
  if (node.metrics?.length) {
    metricsW = node.metrics.reduce((acc, m) => acc + measureTextWidth(`${m.label}: ${m.value}`, 11) + 22, 0);
  }
  const changeBadgeW = node.change && node.change !== 'unchanged' ? 32 : 0;
  const contentW = Math.max(labelW + changeBadgeW, subW, metricsW);
  const minW = diagramType === 'lifecycle' ? 144 : 164;
  const maxW = 296;
  const width = Math.max(minW, Math.min(maxW, contentW + 44));
  const innerW = width - 36;

  const labelLines = estimateWrappedLines(node.label, innerW, 14);
  const subLines = node.sublabel ? estimateWrappedLines(node.sublabel, innerW, 12) : 0;
  const metricsH = node.metrics?.length ? 26 : 0;
  const height = Math.max(
    56,
    24 + labelLines * 20 + (subLines > 0 ? 4 + subLines * 17 : 0) + metricsH,
  );
  return { width: Math.ceil(width), height: Math.ceil(height) };
}

// --- Core Sugiyama layout for a flat set of items (nodes or compound groups) ---

function breakCyclesAndRank(items, edges) {
  const idSet = new Set(items.map((it) => it.id));
  const orderIdx = new Map(items.map((it, i) => [it.id, i]));
  const adj = new Map(items.map((it) => [it.id, []]));
  const indeg = new Map(items.map((it) => [it.id, 0]));

  const validEdges = [];
  for (const e of edges) {
    if (e.from === e.to) continue;
    if (!idSet.has(e.from) || !idSet.has(e.to)) continue;
    validEdges.push(e);
    adj.get(e.from).push(e);
    indeg.set(e.to, indeg.get(e.to) + 1);
  }

  // Deterministic DFS cycle breaking starting from roots (indeg === 0), then spec order
  const state = new Map(); // 0=unvisited, 1=visiting, 2=done
  const reversedSet = new Set();

  const roots = items
    .filter((it) => indeg.get(it.id) === 0)
    .sort((a, b) => orderIdx.get(a.id) - orderIdx.get(b.id));
  const visitOrder = [...roots, ...items.filter((it) => indeg.get(it.id) > 0)];

  function dfs(u) {
    state.set(u, 1);
    for (const e of adj.get(u) || []) {
      const s = state.get(e.to) || 0;
      if (s === 1) {
        reversedSet.add(e);
      } else if (s === 0) {
        dfs(e.to);
      }
    }
    state.set(u, 2);
  }

  for (const it of visitOrder) {
    if (!state.get(it.id)) dfs(it.id);
  }

  // Build DAG adjacency
  const dagOut = new Map(items.map((it) => [it.id, []]));
  const dagIn = new Map(items.map((it) => [it.id, []]));
  const dagIndeg = new Map(items.map((it) => [it.id, 0]));

  for (const e of validEdges) {
    const u = reversedSet.has(e) ? e.to : e.from;
    const v = reversedSet.has(e) ? e.from : e.to;
    if (u === v) continue;
    dagOut.get(u).push(v);
    dagIn.get(v).push(u);
    dagIndeg.set(v, dagIndeg.get(v) + 1);
  }

  // Kahn topological sort + longest-path rank assignment
  const queue = items
    .filter((it) => dagIndeg.get(it.id) === 0)
    .map((it) => it.id);
  const rank = new Map(items.map((it) => [it.id, 0]));
  const topo = [];

  while (queue.length > 0) {
    const u = queue.shift();
    topo.push(u);
    const ru = rank.get(u);
    for (const v of dagOut.get(u)) {
      if (ru + 1 > rank.get(v)) rank.set(v, ru + 1);
      const nextDeg = dagIndeg.get(v) - 1;
      dagIndeg.set(v, nextDeg);
      if (nextDeg === 0) queue.push(v);
    }
  }

  // Pull isolated-source nodes closer to their minimum target rank - 1 for cleaner alignment
  for (const u of topo) {
    const outs = dagOut.get(u);
    const ins = dagIn.get(u);
    if (ins.length === 0 && outs.length > 0) {
      const minChildRank = Math.min(...outs.map((v) => rank.get(v)));
      if (minChildRank > 1) {
        rank.set(u, minChildRank - 1);
      }
    }
  }

  return { rank, dagOut, dagIn, orderIdx };
}

function orderLayers(items, rank, dagOut, dagIn, orderIdx) {
  const maxRank = Math.max(0, ...items.map((it) => rank.get(it.id) || 0));
  const layers = Array.from({ length: maxRank + 1 }, () => []);
  for (const it of items) {
    layers[rank.get(it.id) || 0].push(it.id);
  }
  // Initial deterministic sort
  for (const layer of layers) {
    layer.sort((a, b) => orderIdx.get(a) - orderIdx.get(b));
  }

  // Barycenter sweeps to minimize edge crossings
  for (let sweep = 0; sweep < 6; sweep++) {
    // Forward sweep
    for (let r = 1; r < layers.length; r++) {
      const prevPos = new Map(layers[r - 1].map((id, idx) => [id, idx]));
      const curPos = new Map(layers[r].map((id, idx) => [id, idx]));
      layers[r].sort((a, b) => {
        const na = (dagIn.get(a) || []).filter((p) => prevPos.has(p));
        const nb = (dagIn.get(b) || []).filter((p) => prevPos.has(p));
        const ba = na.length ? na.reduce((s, p) => s + prevPos.get(p), 0) / na.length : curPos.get(a);
        const bb = nb.length ? nb.reduce((s, p) => s + prevPos.get(p), 0) / nb.length : curPos.get(b);
        if (Math.abs(ba - bb) > 1e-6) return ba - bb;
        return orderIdx.get(a) - orderIdx.get(b);
      });
    }
    // Backward sweep
    for (let r = layers.length - 2; r >= 0; r--) {
      const nextPos = new Map(layers[r + 1].map((id, idx) => [id, idx]));
      const curPos = new Map(layers[r].map((id, idx) => [id, idx]));
      layers[r].sort((a, b) => {
        const na = (dagOut.get(a) || []).filter((p) => nextPos.has(p));
        const nb = (dagOut.get(b) || []).filter((p) => nextPos.has(p));
        const ba = na.length ? na.reduce((s, p) => s + nextPos.get(p), 0) / na.length : curPos.get(a);
        const bb = nb.length ? nb.reduce((s, p) => s + nextPos.get(p), 0) / nb.length : curPos.get(b);
        if (Math.abs(ba - bb) > 1e-6) return ba - bb;
        return orderIdx.get(a) - orderIdx.get(b);
      });
    }
  }

  return layers;
}

function layoutFlatItems(items, edges, direction, opts = {}) {
  if (items.length === 0) return { positions: new Map(), width: 0, height: 0 };

  const itemMap = new Map(items.map((it) => [it.id, it]));
  const nodeGap = opts.nodeGap ?? (direction === 'LR' ? 42 : 48);

  // If no edges among items, stack them perpendicular to parent direction for compact zones!
  const internalEdges = edges.filter((e) => e.from !== e.to && itemMap.has(e.from) && itemMap.has(e.to));
  if (internalEdges.length === 0 && opts.compactUnlinked) {
    const positions = new Map();
    if (direction === 'LR') {
      // Stack vertically as a crisp single column inside an LR parent
      const maxW = Math.max(...items.map((it) => it.width));
      let y = 0;
      for (const it of items) {
        positions.set(it.id, { x: Math.round((maxW - it.width) / 2), y });
        y += it.height + nodeGap;
      }
      return { positions, width: maxW, height: Math.max(0, y - nodeGap) };
    }
    // Stack horizontally as a crisp single row inside a TB parent
    const maxH = Math.max(...items.map((it) => it.height));
    let x = 0;
    for (const it of items) {
      positions.set(it.id, { x, y: Math.round((maxH - it.height) / 2) });
      x += it.width + nodeGap;
    }
    return { positions, width: Math.max(0, x - nodeGap), height: maxH };
  }

  const { rank, dagOut, dagIn, orderIdx } = breakCyclesAndRank(items, internalEdges);
  const layers = orderLayers(items, rank, dagOut, dagIn, orderIdx);

  // Calculate rank gaps accounting for edge label widths between adjacent layers
  const rankGaps = [];
  for (let r = 0; r < layers.length - 1; r++) {
    const leftSet = new Set(layers[r]);
    const rightSet = new Set(layers[r + 1]);
    let maxLabelW = 0;
    for (const e of internalEdges) {
      if ((leftSet.has(e.from) && rightSet.has(e.to)) || (leftSet.has(e.to) && rightSet.has(e.from))) {
        if (e.label) maxLabelW = Math.max(maxLabelW, measureTextWidth(e.label, 11) + 32);
      }
    }
    const baseGap = opts.rankGap ?? (direction === 'LR' ? 104 : 84);
    rankGaps.push(direction === 'LR' ? Math.max(baseGap, Math.min(200, maxLabelW + 24)) : baseGap);
  }

  const positions = new Map();

  if (direction === 'LR') {
    const colWidths = layers.map((layer) => Math.max(0, ...layer.map((id) => itemMap.get(id).width)));
    const colHeights = layers.map((layer) => {
      if (layer.length === 0) return 0;
      return layer.reduce((sum, id) => sum + itemMap.get(id).height, 0) + (layer.length - 1) * nodeGap;
    });
    const maxColH = Math.max(0, ...colHeights);

    let x = 0;
    for (let r = 0; r < layers.length; r++) {
      const layer = layers[r];
      let y = Math.round((maxColH - colHeights[r]) / 2);
      for (const id of layer) {
        const it = itemMap.get(id);
        const ix = x + Math.round((colWidths[r] - it.width) / 2);
        positions.set(id, { x: ix, y });
        y += it.height + nodeGap;
      }
      x += colWidths[r] + (r < rankGaps.length ? rankGaps[r] : 0);
    }
    return { positions, width: x, height: maxColH };
  }

  // TB direction
  const rowHeights = layers.map((layer) => Math.max(0, ...layer.map((id) => itemMap.get(id).height)));
  const rowWidths = layers.map((layer) => {
    if (layer.length === 0) return 0;
    return layer.reduce((sum, id) => sum + itemMap.get(id).width, 0) + (layer.length - 1) * nodeGap;
  });
  const maxRowW = Math.max(0, ...rowWidths);

  let y = 0;
  for (let r = 0; r < layers.length; r++) {
    const layer = layers[r];
    let x = Math.round((maxRowW - rowWidths[r]) / 2);
    for (const id of layer) {
      const it = itemMap.get(id);
      const iy = y + Math.round((rowHeights[r] - it.height) / 2);
      positions.set(id, { x, y: iy });
      x += it.width + nodeGap;
    }
    y += rowHeights[r] + (r < rankGaps.length ? rankGaps[r] : 0);
  }
  return { positions, width: maxRowW, height: y };
}

// --- Recursive compound group layout ---

function layoutCompoundGraph(spec, measuredNodes, direction) {
  const groups = spec.groups || [];
  const edges = spec.edges || [];
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const nodeById = new Map(measuredNodes.map((n) => [n.id, n]));

  // Map every node and group to its chain of ancestor group IDs (root -> leaf)
  const ancestorChain = new Map();
  function getGroupChain(gid) {
    const chain = [];
    let cur = gid;
    while (cur && groupById.has(cur)) {
      chain.unshift(cur);
      cur = groupById.get(cur).parentId;
    }
    return chain;
  }
  for (const g of groups) ancestorChain.set(`g:${g.id}`, getGroupChain(g.id));
  for (const n of measuredNodes) ancestorChain.set(`n:${n.id}`, n.groupId ? getGroupChain(n.groupId) : []);

  // Build direct children lists for root (null) and each groupId
  const childGroups = new Map([[null, []]]);
  const childNodes = new Map([[null, []]]);
  for (const g of groups) {
    childGroups.set(g.id, []);
    childNodes.set(g.id, []);
  }
  for (const g of groups) {
    const pid = g.parentId && groupById.has(g.parentId) ? g.parentId : null;
    childGroups.get(pid).push(g);
  }
  for (const n of measuredNodes) {
    const pid = n.groupId && groupById.has(n.groupId) ? n.groupId : null;
    childNodes.get(pid).push(n);
  }

  // Lift edges to the level of any parent container (null or groupId)
  function liftEdgesForContainer(containerId, directItemIds) {
    const lifted = [];
    const seen = new Set();
    const directSet = new Set(directItemIds);

    function directRepOfNode(nodeId) {
      const n = nodeById.get(nodeId);
      if (!n) return null;
      const chain = ancestorChain.get(`n:${nodeId}`) || [];
      if (containerId === null) {
        return chain.length > 0 ? `g:${chain[0]}` : `n:${nodeId}`;
      }
      const idx = chain.indexOf(containerId);
      if (idx === -1) return null;
      if (idx + 1 < chain.length) return `g:${chain[idx + 1]}`;
      return `n:${nodeId}`;
    }

    for (const e of edges) {
      const a = directRepOfNode(e.from);
      const b = directRepOfNode(e.to);
      if (!a || !b || a === b) continue;
      if (!directSet.has(a) || !directSet.has(b)) continue;
      const key = `${a}->${b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      lifted.push({ from: a, to: b, label: e.label });
    }
    return lifted;
  }

  // Recursively lay out each container bottom-up
  const containerLayouts = new Map();

  function computeContainer(containerId, depth, localDir) {
    const subGroups = childGroups.get(containerId) || [];
    const subNodes = childNodes.get(containerId) || [];
    const totalSiblings = subGroups.length + subNodes.length;
    // Inside a multi-item container, lay out child group interiors perpendicular to the
    // container's primary direction so multi-zone architecture/dataflow diagrams stay
    // balanced instead of stretching into ultra-wide single-row strips.
    const childGroupDir = totalSiblings >= 2 ? (localDir === 'LR' ? 'TB' : 'LR') : localDir;

    const items = [];
    for (const g of subGroups) {
      const sub = computeContainer(g.id, depth + 1, childGroupDir);
      const labelW = measureTextWidth(g.label, 12) + 40;
      const w = Math.max(labelW, sub.width + GROUP_PAD_X * 2);
      const h = GROUP_HEADER_H + sub.height + GROUP_PAD_Y * 2;
      items.push({ id: `g:${g.id}`, width: Math.ceil(w), height: Math.ceil(h), kind: 'group', raw: g, sub });
    }
    for (const n of subNodes) {
      items.push({ id: `n:${n.id}`, width: n.width, height: n.height, kind: 'node', raw: n });
    }

    const lifted = liftEdgesForContainer(containerId, items.map((it) => it.id));
    const flat = layoutFlatItems(items, lifted, localDir, {
      compactUnlinked: containerId !== null,
      rankGap: containerId === null ? (localDir === 'LR' ? 104 : 86) : (localDir === 'LR' ? 84 : 68),
      nodeGap: containerId === null ? 44 : 34,
    });

    const result = {
      items,
      positions: flat.positions,
      width: Math.max(flat.width, containerId !== null ? 140 : 0),
      height: Math.max(flat.height, containerId !== null ? 48 : 0),
      depth,
    };
    containerLayouts.set(containerId, result);
    return result;
  }

  const rootLayout = computeContainer(null, 0, direction);

  // Top-down absolute coordinate expansion
  const placedNodes = new Map();
  const placedGroups = [];

  function expand(containerId, offsetX, offsetY) {
    const layout = containerLayouts.get(containerId);
    for (const it of layout.items) {
      const pos = layout.positions.get(it.id) || { x: 0, y: 0 };
      const absX = offsetX + pos.x;
      const absY = offsetY + pos.y;
      if (it.kind === 'node') {
        placedNodes.set(it.raw.id, {
          ...it.raw,
          x: Math.round(absX),
          y: Math.round(absY),
        });
      } else {
        const g = it.raw;
        placedGroups.push({
          id: g.id,
          label: g.label,
          role: g.role || 'neutral',
          parentId: g.parentId || null,
          x: Math.round(absX),
          y: Math.round(absY),
          width: it.width,
          height: it.height,
          depth: it.sub.depth - 1,
          change: g.change || 'unchanged',
        });
        expand(g.id, absX + GROUP_PAD_X, absY + GROUP_HEADER_H + GROUP_PAD_Y);
      }
    }
  }

  expand(null, DEFAULT_PADDING, DEFAULT_PADDING);

  // Preserve original node order
  const orderedNodes = measuredNodes.map((n) => placedNodes.get(n.id));
  return { nodes: orderedNodes, groups: placedGroups, lanes: [] };
}

// --- Swimlane layout for workflow / dataflow with declared lanes ---

function layoutSwimlanes(spec, measuredNodes, direction = 'TB') {
  const lanes = spec.lanes || [];
  const edges = spec.edges || [];
  const laneIds = lanes.map((l) => l.id);
  const fallbackLane = laneIds[0];

  const items = measuredNodes.map((n) => ({ id: n.id, width: n.width, height: n.height }));
  const { rank, orderIdx } = breakCyclesAndRank(items, edges);

  const maxRank = Math.max(0, ...measuredNodes.map((n) => rank.get(n.id) || 0));

  // Bucket nodes by (laneId, rank)
  const cells = new Map();
  for (const lid of laneIds) {
    for (let r = 0; r <= maxRank; r++) {
      cells.set(`${lid}:${r}`, []);
    }
  }
  for (const n of measuredNodes) {
    const lid = n.lane && laneIds.includes(n.lane) ? n.lane : fallbackLane;
    const r = rank.get(n.id) || 0;
    cells.get(`${lid}:${r}`).push(n);
  }
  for (const list of cells.values()) {
    list.sort((a, b) => orderIdx.get(a.id) - orderIdx.get(b.id));
  }

  if (direction === 'TB') {
    const LANE_HEADER_H = 38;
    const LANE_COL_PAD_X = 20;
    const LANE_COL_PAD_BOTTOM = 24;
    const innerGapY = 24;
    const laneGapX = 24;

    const colWidths = lanes.map((lane) => {
      let maxNodeW = 140;
      for (let r = 0; r <= maxRank; r++) {
        for (const n of cells.get(`${lane.id}:${r}`)) {
          if (n.width > maxNodeW) maxNodeW = n.width;
        }
      }
      return Math.max(176, Math.ceil(measureTextWidth(lane.label, 12) + 36), maxNodeW + LANE_COL_PAD_X * 2);
    });

    const rowHeights = Array.from({ length: maxRank + 1 }, (_, r) => {
      let maxH = 64;
      for (const lid of laneIds) {
        const list = cells.get(`${lid}:${r}`);
        if (list.length > 0) {
          const h = list.reduce((s, n) => s + n.height, 0) + (list.length - 1) * innerGapY;
          if (h > maxH) maxH = h;
        }
      }
      return maxH;
    });

    const rowGap = 74;

    const rowY = [];
    let cy = DEFAULT_PADDING + LANE_HEADER_H + 18;
    for (let r = 0; r <= maxRank; r++) {
      rowY.push(cy);
      cy += rowHeights[r] + (r < maxRank ? rowGap : 0);
    }
    const totalLaneH = Math.ceil((cy - DEFAULT_PADDING) + LANE_COL_PAD_BOTTOM);

    const placedLanes = [];
    const placedMap = new Map();
    let curX = DEFAULT_PADDING;

    lanes.forEach((lane, idx) => {
      const colW = colWidths[idx];
      placedLanes.push({
        id: lane.id,
        label: lane.label,
        role: lane.role || 'neutral',
        orientation: 'vertical',
        x: curX,
        y: DEFAULT_PADDING,
        width: Math.ceil(colW),
        height: totalLaneH,
      });

      for (let r = 0; r <= maxRank; r++) {
        const list = cells.get(`${lane.id}:${r}`);
        if (list.length === 0) continue;
        const cellH = list.reduce((s, n) => s + n.height, 0) + (list.length - 1) * innerGapY;
        let ny = rowY[r] + Math.round((rowHeights[r] - cellH) / 2);
        for (const n of list) {
          const nx = curX + Math.round((colW - n.width) / 2);
          placedMap.set(n.id, { ...n, x: nx, y: ny });
          ny += n.height + innerGapY;
        }
      }

      curX += colW + laneGapX;
    });

    return {
      nodes: measuredNodes.map((n) => placedMap.get(n.id)),
      groups: [],
      lanes: placedLanes,
    };
  }

  // Column widths & edge-label-aware rank gaps (horizontal LR lanes)
  const colWidths = Array.from({ length: maxRank + 1 }, (_, r) => {
    let w = 160;
    for (const lid of laneIds) {
      for (const n of cells.get(`${lid}:${r}`)) {
        if (n.width > w) w = n.width;
      }
    }
    return w;
  });

  const colGaps = [];
  for (let r = 0; r < maxRank; r++) {
    let maxLabelW = 0;
    for (const e of edges) {
      const rf = rank.get(e.from);
      const rt = rank.get(e.to);
      if ((rf === r && rt === r + 1) || (rt === r && rf === r + 1)) {
        if (e.label) maxLabelW = Math.max(maxLabelW, measureTextWidth(e.label, 11) + 32);
      }
    }
    colGaps.push(Math.max(100, Math.min(200, maxLabelW + 24)));
  }

  const colX = [];
  let cx = DEFAULT_PADDING + LANE_HEADER_W + 28;
  for (let r = 0; r <= maxRank; r++) {
    colX.push(cx);
    cx += colWidths[r] + (r < colGaps.length ? colGaps[r] : 0);
  }
  const totalTrackRight = cx + 28;
  const laneWidth = totalTrackRight - DEFAULT_PADDING;

  const placedLanes = [];
  const placedMap = new Map();
  let curY = DEFAULT_PADDING;
  const innerGapY = 28;

  for (const lane of lanes) {
    let maxCellH = 68;
    for (let r = 0; r <= maxRank; r++) {
      const list = cells.get(`${lane.id}:${r}`);
      if (list.length > 0) {
        const h = list.reduce((s, n) => s + n.height, 0) + (list.length - 1) * innerGapY;
        if (h > maxCellH) maxCellH = h;
      }
    }
    const laneH = Math.ceil(maxCellH + LANE_PAD_Y * 2);
    placedLanes.push({
      id: lane.id,
      label: lane.label,
      role: lane.role || 'neutral',
      orientation: 'horizontal',
      x: DEFAULT_PADDING,
      y: curY,
      width: Math.ceil(laneWidth),
      height: laneH,
    });

    for (let r = 0; r <= maxRank; r++) {
      const list = cells.get(`${lane.id}:${r}`);
      if (list.length === 0) continue;
      const cellH = list.reduce((s, n) => s + n.height, 0) + (list.length - 1) * innerGapY;
      let ny = curY + Math.round((laneH - cellH) / 2);
      for (const n of list) {
        const nx = colX[r] + Math.round((colWidths[r] - n.width) / 2);
        placedMap.set(n.id, { ...n, x: nx, y: ny });
        ny += n.height + innerGapY;
      }
    }

    curY += laneH + 16;
  }

  return {
    nodes: measuredNodes.map((n) => placedMap.get(n.id)),
    groups: [],
    lanes: placedLanes,
  };
}

// --- Obstacle-aware Orthogonal Corridor Router (A* on Hanan-style Corridor Grid) ---

function chooseSide(fromNode, toNode, direction) {
  const fcx = fromNode.x + fromNode.width / 2;
  const fcy = fromNode.y + fromNode.height / 2;
  const tcx = toNode.x + toNode.width / 2;
  const tcy = toNode.y + toNode.height / 2;
  const dx = tcx - fcx;
  const dy = tcy - fcy;

  if (direction === 'TB') {
    if (dy >= fromNode.height * 0.25) return { fromSide: 'bottom', toSide: 'top' };
    if (dy <= -toNode.height * 0.25) return { fromSide: 'top', toSide: 'bottom' };
    return dx >= 0 ? { fromSide: 'right', toSide: 'left' } : { fromSide: 'left', toSide: 'right' };
  }

  // LR
  if (dx >= fromNode.width * 0.25) return { fromSide: 'right', toSide: 'left' };
  if (dx <= -toNode.width * 0.25) return { fromSide: 'left', toSide: 'right' };
  return dy >= 0 ? { fromSide: 'bottom', toSide: 'top' } : { fromSide: 'top', toSide: 'bottom' };
}

function dedupSortedCoords(values, eps = 3) {
  const sorted = [...values].sort((a, b) => a - b);
  const out = [];
  for (const v of sorted) {
    if (out.length === 0 || v - out[out.length - 1] > eps) {
      out.push(Math.round(v));
    }
  }
  return out;
}

function buildCorridorGrid(nodes, extraXs, extraYs, obstaclePad = 9) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const xs = [...extraXs];
  const ys = [...extraYs];
  const corridorOffset = obstaclePad + 8;

  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);

    xs.push(n.x - corridorOffset, n.x + n.width + corridorOffset);
    ys.push(n.y - corridorOffset, n.y + n.height + corridorOffset);
  }

  if (!Number.isFinite(minX)) {
    minX = 0; minY = 0; maxX = 400; maxY = 300;
  }

  // Add outer perimeter channels (guaranteed escape routes around all obstacles)
  xs.push(minX - 44, minX - 24, maxX + 24, maxX + 44);
  ys.push(minY - 44, minY - 24, maxY + 24, maxY + 44);

  // Add mid-channel coordinates between sorted node edges for clean centered routing
  const sortedLefts = [...new Set(nodes.map((n) => n.x))].sort((a, b) => a - b);
  const sortedRights = [...new Set(nodes.map((n) => n.x + n.width))].sort((a, b) => a - b);
  for (const r of sortedRights) {
    const nextL = sortedLefts.find((l) => l > r + 16);
    if (nextL !== undefined) xs.push((r + nextL) / 2);
  }

  const sortedTops = [...new Set(nodes.map((n) => n.y))].sort((a, b) => a - b);
  const sortedBottoms = [...new Set(nodes.map((n) => n.y + n.height))].sort((a, b) => a - b);
  for (const b of sortedBottoms) {
    const nextT = sortedTops.find((t) => t > b + 16);
    if (nextT !== undefined) ys.push((b + nextT) / 2);
  }

  return {
    xs: dedupSortedCoords(xs, 2),
    ys: dedupSortedCoords(ys, 2),
    bounds: { minX, minY, maxX, maxY },
  };
}

function pointInsideAnyObstacle(x, y, obstacles) {
  for (const r of obstacles) {
    if (x > r.x && x < r.x + r.width && y > r.y && y < r.y + r.height) return true;
  }
  return false;
}

function segmentClearOfObstacles(p1, p2, obstacles) {
  for (const r of obstacles) {
    if (segmentIntersectsRect(p1, p2, r, 0)) return false;
  }
  return true;
}

class MinHeap {
  constructor() {
    this.arr = [];
  }
  get size() {
    return this.arr.length;
  }
  push(item) {
    this.arr.push(item);
    let i = this.arr.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.arr[p].f <= this.arr[i].f) break;
      [this.arr[p], this.arr[i]] = [this.arr[i], this.arr[p]];
      i = p;
    }
  }
  pop() {
    const top = this.arr[0];
    const last = this.arr.pop();
    if (this.arr.length > 0) {
      this.arr[0] = last;
      let i = 0;
      const n = this.arr.length;
      while (true) {
        let s = i;
        const l = i * 2 + 1;
        const r = l + 1;
        if (l < n && this.arr[l].f < this.arr[s].f) s = l;
        if (r < n && this.arr[r].f < this.arr[s].f) s = r;
        if (s === i) break;
        [this.arr[i], this.arr[s]] = [this.arr[s], this.arr[i]];
        i = s;
      }
    }
    return top;
  }
}

function segmentOverlapPenalty(a, b, usedSegments) {
  const isH = Math.abs(a.y - b.y) < 1;
  const isV = Math.abs(a.x - b.x) < 1;
  if (!isH && !isV) return 0;
  const x1 = Math.min(a.x, b.x);
  const x2 = Math.max(a.x, b.x);
  const y1 = Math.min(a.y, b.y);
  const y2 = Math.max(a.y, b.y);
  let hits = 0;
  for (const s of usedSegments) {
    if (isH && s.isH && Math.abs(s.y1 - y1) < 1.5) {
      if (Math.min(x2, s.x2) - Math.max(x1, s.x1) > 1) hits++;
    } else if (isV && !s.isH && Math.abs(s.x1 - x1) < 1.5) {
      if (Math.min(y2, s.y2) - Math.max(y1, s.y1) > 1) hits++;
    }
  }
  return hits;
}

function routeSingleEdgeAStar(startPort, startStub, endStub, endPort, xs, ys, obstacles, usedSegments) {
  // Fast path: direct L-shape or straight segment if completely clear
  const directCandidates = [
    [startPort, startStub, endStub, endPort],
    [startPort, startStub, { x: startStub.x, y: endStub.y }, endStub, endPort],
    [startPort, startStub, { x: endStub.x, y: startStub.y }, endStub, endPort],
  ];
  for (const cand of directCandidates) {
    const simp = simplifyPolyline(cand);
    let isOrtho = true;
    let isClear = true;
    let congestion = 0;
    for (let i = 0; i < simp.length - 1; i++) {
      const a = simp[i];
      const b = simp[i + 1];
      if (Math.abs(a.x - b.x) > 0.5 && Math.abs(a.y - b.y) > 0.5) {
        isOrtho = false;
        break;
      }
      if (!segmentClearOfObstacles(a, b, obstacles)) {
        isClear = false;
        break;
      }
      congestion += segmentOverlapPenalty(a, b, usedSegments);
    }
    if (isOrtho && isClear && congestion === 0) {
      return simp;
    }
  }

  // Locate nearest grid indices for startStub and endStub
  const findNearest = (arr, target) => {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < arr.length; i++) {
      const d = Math.abs(arr[i] - target);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  };

  const sx = findNearest(xs, startStub.x);
  const sy = findNearest(ys, startStub.y);
  const tx = findNearest(xs, endStub.x);
  const ty = findNearest(ys, endStub.y);

  const nx = xs.length;
  const ny = ys.length;
  const stateKey = (ix, iy, dir) => ((ix * ny + iy) * 3) + dir; // dir: 0=none, 1=H, 2=V

  const gScore = new Map();
  const cameFrom = new Map();
  const open = new MinHeap();

  const startK = stateKey(sx, sy, 0);
  gScore.set(startK, 0);
  open.push({
    ix: sx,
    iy: sy,
    dir: 0,
    g: 0,
    f: Math.abs(xs[tx] - xs[sx]) + Math.abs(ys[ty] - ys[sy]),
  });

  const dirs = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 2],
    [0, -1, 2],
  ];

  let foundKey = null;
  let expansions = 0;
  const maxExpansions = nx * ny * 4;

  while (open.size > 0 && expansions < maxExpansions) {
    const cur = open.pop();
    const curK = stateKey(cur.ix, cur.iy, cur.dir);
    if (cur.g > (gScore.get(curK) ?? Infinity) + 1e-6) continue;
    expansions++;

    if (cur.ix === tx && cur.iy === ty) {
      foundKey = curK;
      break;
    }

    const p1 = { x: xs[cur.ix], y: ys[cur.iy] };
    for (const [dx, dy, nextDir] of dirs) {
      const nix = cur.ix + dx;
      const niy = cur.iy + dy;
      if (nix < 0 || nix >= nx || niy < 0 || niy >= ny) continue;
      const p2 = { x: xs[nix], y: ys[niy] };
      if (!segmentClearOfObstacles(p1, p2, obstacles)) continue;

      const dist = Math.abs(p2.x - p1.x) + Math.abs(p2.y - p1.y);
      const bendPenalty = cur.dir !== 0 && cur.dir !== nextDir ? 38 : 0;
      const usagePenalty = segmentOverlapPenalty(p1, p2, usedSegments) * 180;
      const ng = cur.g + dist + bendPenalty + usagePenalty;
      const nk = stateKey(nix, niy, nextDir);

      if (ng < (gScore.get(nk) ?? Infinity)) {
        gScore.set(nk, ng);
        cameFrom.set(nk, { prevKey: curK, ix: nix, iy: niy });
        const h = Math.abs(xs[tx] - p2.x) + Math.abs(ys[ty] - p2.y);
        open.push({ ix: nix, iy: niy, dir: nextDir, g: ng, f: ng + h });
      }
    }
  }

  if (foundKey !== null) {
    const gridPts = [];
    let k = foundKey;
    while (cameFrom.has(k)) {
      const step = cameFrom.get(k);
      gridPts.push({ x: xs[step.ix], y: ys[step.iy] });
      k = step.prevKey;
    }
    gridPts.push({ x: xs[sx], y: ys[sy] });
    gridPts.reverse();

    const full = [startPort, startStub, ...gridPts, endStub, endPort];
    return simplifyPolyline(full);
  }

  // Perimeter guaranteed fallback (above all obstacles)
  const safeTopY = ys[0];
  return simplifyPolyline([
    startPort,
    startStub,
    { x: startStub.x, y: safeTopY },
    { x: endStub.x, y: safeTopY },
    endStub,
    endPort,
  ]);
}

function recordSegmentUsage(points, usedSegments) {
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const isH = Math.abs(a.y - b.y) < 1;
    const isV = Math.abs(a.x - b.x) < 1;
    if (!isH && !isV) continue;
    usedSegments.push({
      x1: Math.min(a.x, b.x),
      y1: Math.min(a.y, b.y),
      x2: Math.max(a.x, b.x),
      y2: Math.max(a.y, b.y),
      isH,
    });
  }
}

function routeSelfLoop(node, loopIndex, obstacles) {
  const offset = 28 + loopIndex * 24;
  const x1 = Math.round(node.x + node.width * 0.34);
  const x2 = Math.round(node.x + node.width * 0.66);

  // Try looping above the node first; if blocked by another node, try below, then right
  const candidates = [
    [
      { x: x1, y: node.y },
      { x: x1, y: node.y - offset },
      { x: x2, y: node.y - offset },
      { x: x2, y: node.y },
    ],
    [
      { x: x1, y: node.y + node.height },
      { x: x1, y: node.y + node.height + offset },
      { x: x2, y: node.y + node.height + offset },
      { x: x2, y: node.y + node.height },
    ],
    [
      { x: node.x + node.width, y: Math.round(node.y + node.height * 0.32) },
      { x: node.x + node.width + offset, y: Math.round(node.y + node.height * 0.32) },
      { x: node.x + node.width + offset, y: Math.round(node.y + node.height * 0.68) },
      { x: node.x + node.width, y: Math.round(node.y + node.height * 0.68) },
    ],
  ];

  for (const pts of candidates) {
    let ok = true;
    for (let i = 0; i < pts.length - 1; i++) {
      if (!segmentClearOfObstacles(pts[i], pts[i + 1], obstacles)) {
        ok = false;
        break;
      }
    }
    if (ok) return pts;
  }
  return candidates[0];
}

/**
 * Routes all edges orthogonally around non-endpoint nodes and places non-colliding edge labels.
 */
export function routeEdgesAndLabels(nodes, rawEdges, direction = 'LR', opts = {}) {
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const stubLen = opts.stubLen ?? 18;
  const obstaclePad = opts.obstaclePad ?? 8;

  // Determine side for each non-self edge so we can evenly space ports per (nodeId, side)
  // Use a nested Map (nodeId -> side -> list) so node IDs containing ':' (e.g. 'foo:a') never collide.
  const portBuckets = new Map(); // nodeId -> Map<side, Array<{ edgeIdx, isSource, sortCoord }>>
  rawEdges.forEach((e, idx) => {
    if (e.from === e.to) return;
    const fn = nodeById.get(e.from);
    const tn = nodeById.get(e.to);
    if (!fn || !tn) return;
    const sides = chooseSide(fn, tn, direction);
    const addPort = (nodeId, side, isSource, otherNode) => {
      let sideMap = portBuckets.get(nodeId);
      if (!sideMap) {
        sideMap = new Map();
        portBuckets.set(nodeId, sideMap);
      }
      let list = sideMap.get(side);
      if (!list) {
        list = [];
        sideMap.set(side, list);
      }
      list.push({
        edgeIdx: idx,
        isSource,
        sortCoord: (side === 'left' || side === 'right')
          ? otherNode.y + otherNode.height / 2
          : otherNode.x + otherNode.width / 2,
      });
    };
    addPort(e.from, sides.fromSide, true, tn);
    addPort(e.to, sides.toSide, false, fn);
  });

  // Sort ports on each side by target coordinate to prevent immediate crossings
  const portPointMap = new Map(); // `${edgeIdx}:from` | `${edgeIdx}:to` -> { port, stub }
  const extraXs = [];
  const extraYs = [];

  for (const [nodeId, sideMap] of portBuckets.entries()) {
    const node = nodeById.get(nodeId);
    if (!node) continue;
    for (const [side, list] of sideMap.entries()) {
      list.sort((a, b) => a.sortCoord - b.sortCoord || a.edgeIdx - b.edgeIdx);
      const count = list.length;

      list.forEach((entry, i) => {
        const frac = count === 1 ? 0.5 : (0.2 + (0.6 * i) / (count - 1));
        let port;
        let stub;
        if (side === 'right') {
          const y = Math.round(node.y + node.height * frac);
          port = { x: node.x + node.width, y };
          stub = { x: port.x + stubLen, y };
        } else if (side === 'left') {
          const y = Math.round(node.y + node.height * frac);
          port = { x: node.x, y };
          stub = { x: port.x - stubLen, y };
        } else if (side === 'bottom') {
          const x = Math.round(node.x + node.width * frac);
          port = { x, y: node.y + node.height };
          stub = { x, y: port.y + stubLen };
        } else {
          const x = Math.round(node.x + node.width * frac);
          port = { x, y: node.y };
          stub = { x, y: port.y - stubLen };
        }
        extraXs.push(stub.x);
        extraYs.push(stub.y);
        portPointMap.set(`${entry.edgeIdx}:${entry.isSource ? 'from' : 'to'}`, { port, stub });
      });
    }
  }

  const extraObstacles = Array.isArray(opts.extraObstacles) ? opts.extraObstacles : [];
  const extraLabelBlockers = Array.isArray(opts.extraLabelBlockers) ? opts.extraLabelBlockers : [];
  const grid = buildCorridorGrid([...nodes, ...extraObstacles], extraXs, extraYs, obstaclePad);
  const usedSegments = [];
  const selfLoopCount = new Map();

  const routedEdges = rawEdges.map((e, idx) => {
    const fn = nodeById.get(e.from);
    const tn = nodeById.get(e.to);
    if (!fn || !tn) {
      return { ...e, points: [], labelPos: null };
    }

    // Obstacles = all non-endpoint nodes + extra static obstacles (e.g. lane headers) inflated by obstaclePad
    const obstacles = [
      ...nodes
        .filter((n) => n.id !== e.from && n.id !== e.to)
        .map((n) => ({
          x: n.x - obstaclePad,
          y: n.y - obstaclePad,
          width: n.width + obstaclePad * 2,
          height: n.height + obstaclePad * 2,
        })),
      ...extraObstacles.map((r) => ({
        x: r.x - 4,
        y: r.y - 4,
        width: r.width + 8,
        height: r.height + 8,
      })),
    ];

    let points;
    if (e.from === e.to) {
      const k = selfLoopCount.get(e.from) || 0;
      selfLoopCount.set(e.from, k + 1);
      points = routeSelfLoop(fn, k, obstacles);
      recordSegmentUsage(points, usedSegments);
    } else {
      const fromInfo = portPointMap.get(`${idx}:from`);
      const toInfo = portPointMap.get(`${idx}:to`);

      // Ensure stubs themselves don't land inside another obstacle; pull slightly closer if needed
      let sStub = fromInfo.stub;
      let tStub = toInfo.stub;
      if (pointInsideAnyObstacle(sStub.x, sStub.y, obstacles)) {
        sStub = {
          x: Math.round((fromInfo.port.x + sStub.x) / 2),
          y: Math.round((fromInfo.port.y + sStub.y) / 2),
        };
      }
      if (pointInsideAnyObstacle(tStub.x, tStub.y, obstacles)) {
        tStub = {
          x: Math.round((toInfo.port.x + tStub.x) / 2),
          y: Math.round((toInfo.port.y + tStub.y) / 2),
        };
      }

      const localXs = dedupSortedCoords([...grid.xs, sStub.x, tStub.x], 1);
      const localYs = dedupSortedCoords([...grid.ys, sStub.y, tStub.y], 1);
      points = routeSingleEdgeAStar(
        fromInfo.port,
        sStub,
        tStub,
        toInfo.port,
        localXs,
        localYs,
        obstacles,
        usedSegments,
      );
      recordSegmentUsage(points, usedSegments);
    }

    return {
      id: e.id,
      from: e.from,
      to: e.to,
      label: e.label || '',
      role: e.role || 'neutral',
      style: e.style || 'solid',
      directed: e.directed ?? true,
      async: Boolean(e.async),
      isReturn: Boolean(e.isReturn ?? e.return ?? false),
      cardinality: e.cardinality || null,
      points,
      labelPos: null,
      change: e.change || 'unchanged',
      sources: e.sources || [],
    };
  });

  // Collision-free edge label placement
  placeEdgeLabels(routedEdges, nodes, extraLabelBlockers);

  return routedEdges;
}

export function placeEdgeLabels(edges, nodes, extraBlockers = []) {
  const placedLabels = [];
  const nodeRects = nodes.map((n) => ({ x: n.x, y: n.y, width: n.width, height: n.height }));

  function isFree(rect, ownEdge) {
    for (const nr of nodeRects) {
      if (rectsOverlap(rect, nr, 4)) return false;
    }
    for (const lr of placedLabels) {
      if (rectsOverlap(rect, lr, 4)) return false;
    }
    for (const br of extraBlockers) {
      if (rectsOverlap(rect, br, 2)) return false;
    }
    for (const other of edges) {
      if (other === ownEdge || !other.points || other.points.length < 2) continue;
      for (let i = 0; i < other.points.length - 1; i++) {
        if (segmentIntersectsRect(other.points[i], other.points[i + 1], rect, 2)) return false;
      }
    }
    return true;
  }

  for (const edge of edges) {
    if (!edge.label || !edge.points || edge.points.length < 2) {
      edge.labelPos = null;
      continue;
    }

    const lw = Math.ceil(measureTextWidth(edge.label, 11) + 18);
    const lh = 22;

    // Collect segments sorted by descending length
    const segments = [];
    let totalLen = 0;
    for (let i = 0; i < edge.points.length - 1; i++) {
      const a = edge.points[i];
      const b = edge.points[i + 1];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      segments.push({ a, b, len, isHorizontal: Math.abs(a.y - b.y) < 1 });
      totalLen += len;
    }
    segments.sort((u, v) => v.len - u.len);

    // Compute overall geometric midpoint along polyline as tie-breaker
    let midTarget = edge.points[0];
    let acc = 0;
    for (let i = 0; i < edge.points.length - 1; i++) {
      const a = edge.points[i];
      const b = edge.points[i + 1];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (acc + len >= totalLen / 2 && len > 0) {
        const f = (totalLen / 2 - acc) / len;
        midTarget = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
        break;
      }
      acc += len;
    }

    const candidates = [];
    const fracs = [0.5, 0.35, 0.65, 0.25, 0.75];
    const offsets = [0, -16, 16, -28, 28, -42, 42];

    for (const seg of segments) {
      if (seg.len < 8) continue;
      for (const f of fracs) {
        const px = seg.a.x + (seg.b.x - seg.a.x) * f;
        const py = seg.a.y + (seg.b.y - seg.a.y) * f;
        for (const off of offsets) {
          const cx = seg.isHorizontal ? px : px + off;
          const cy = seg.isHorizontal ? py + off : py;
          const rect = {
            x: Math.round(cx - lw / 2),
            y: Math.round(cy - lh / 2),
            width: lw,
            height: lh,
          };
          const score = Math.abs(off) * 2.5 + Math.hypot(cx - midTarget.x, cy - midTarget.y) * 0.15;
          candidates.push({ rect, score });
        }
      }
    }

    candidates.sort((a, b) => a.score - b.score);

    let chosen = null;
    for (const c of candidates) {
      if (isFree(c.rect, edge)) {
        chosen = c.rect;
        break;
      }
    }

    // Expanding spiral fallback around longest segment midpoint
    if (!chosen) {
      const seg = segments[0];
      const baseCx = (seg.a.x + seg.b.x) / 2;
      const baseCy = (seg.a.y + seg.b.y) / 2;
      outer: for (let radius = 24; radius <= 320; radius += 16) {
        for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 4) {
          const rect = {
            x: Math.round(baseCx + Math.cos(angle) * radius - lw / 2),
            y: Math.round(baseCy + Math.sin(angle) * radius - lh / 2),
            width: lw,
            height: lh,
          };
          if (isFree(rect, edge)) {
            chosen = rect;
            break outer;
          }
        }
      }
    }

    if (!chosen) {
      chosen = {
        x: Math.round(midTarget.x - lw / 2),
        y: Math.round(midTarget.y - lh / 2),
        width: lw,
        height: lh,
      };
    }

    edge.labelPos = chosen;
    placedLabels.push(chosen);
  }
}

// --- Normalize viewport so every element sits neatly inside [pad, width-pad] x [pad, height-pad] ---

export function normalizeSceneViewport(scene, padding = DEFAULT_PADDING, opts = {}) {
  const padTop = opts.padTop ?? padding;
  const padLeft = opts.padLeft ?? padding;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const includeRect = (r) => {
    if (!r) return;
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  };
  const includePt = (p) => {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  };

  for (const g of scene.groups) includeRect(g);
  for (const l of scene.lanes) includeRect(l);
  for (const b of scene.blocks) includeRect(b);
  for (const n of scene.nodes) includeRect(n);
  for (const e of scene.edges) {
    for (const p of e.points || []) includePt(p);
    if (e.labelPos) includeRect(e.labelPos);
  }

  if (!Number.isFinite(minX)) {
    scene.width = 480;
    scene.height = 320;
    return scene;
  }

  const shiftX = Math.round(padLeft - minX);
  const shiftY = Math.round(padTop - minY);

  if (shiftX !== 0 || shiftY !== 0) {
    for (const g of scene.groups) { g.x += shiftX; g.y += shiftY; }
    for (const l of scene.lanes) { l.x += shiftX; l.y += shiftY; }
    for (const b of scene.blocks) { b.x += shiftX; b.y += shiftY; }
    for (const n of scene.nodes) { n.x += shiftX; n.y += shiftY; }
    for (const e of scene.edges) {
      for (const p of e.points || []) { p.x += shiftX; p.y += shiftY; }
      if (e.labelPos) { e.labelPos.x += shiftX; e.labelPos.y += shiftY; }
    }
    if (scene.meta?.timeAxis) {
      scene.meta.timeAxis.axisStartX += shiftX;
    }
    if (scene.meta?.waterfall) {
      scene.meta.waterfall.trackLeft += shiftX;
      scene.meta.waterfall.headerY += shiftY;
      for (const t of scene.meta.waterfall.ticks || []) t.x += shiftX;
    }
    if (scene.meta?.timeline) {
      scene.meta.timeline.trackLeft += shiftX;
      scene.meta.timeline.axisY += shiftY;
      for (const t of scene.meta.timeline.ticks || []) t.x += shiftX;
    }
    if (scene.meta?.sequence) {
      scene.meta.sequence.headerBottom += shiftY;
      scene.meta.sequence.lifelineEndY += shiftY;
    }
  }

  scene.width = Math.max(360, Math.ceil((maxX - minX) + padLeft + padding));
  scene.height = Math.max(220, Math.ceil((maxY - minY) + padTop + padding));
  return scene;
}

// --- Entrypoint for the 5 general graph diagram types ---

export function layoutElkGraph(spec) {
  const direction = spec.meta?.direction || 'TB';
  const measuredNodes = spec.nodes.map((n) => {
    const dim = measureGraphNode(n, spec.type);
    return {
      id: n.id,
      label: n.label,
      sublabel: n.sublabel || '',
      role: n.role || 'neutral',
      kind: n.kind || (spec.type === 'class' ? 'class' : 'node'),
      x: 0,
      y: 0,
      width: dim.width,
      height: dim.height,
      groupId: n.groupId || null,
      explanation: n.explanation || '',
      sources: n.sources || [],
      href: n.href || null,
      drilldowns: n.drilldowns || [],
      change: n.change || 'unchanged',
      metrics: n.metrics || [],
      fields: n.fields || [],
      methods: n.methods || [],
      lane: n.lane || null,
      startMs: n.startMs ?? null,
      durationMs: n.durationMs ?? null,
      timestamp: n.timestamp ?? null,
      parentId: n.parentId || null,
    };
  });

  const useSwimlanes = (spec.lanes?.length || 0) > 0 && (spec.groups?.length || 0) === 0;
  const placed = useSwimlanes
    ? layoutSwimlanes(spec, measuredNodes, direction)
    : layoutCompoundGraph(spec, measuredNodes, direction);

  const laneHeaderBlockers = placed.lanes
    .filter((l) => l.orientation === 'vertical')
    .map((l) => ({ x: l.x, y: l.y, width: l.width, height: 32 }));

  const routedEdges = routeEdgesAndLabels(placed.nodes, spec.edges || [], direction, {
    extraObstacles: laneHeaderBlockers,
    extraLabelBlockers: laneHeaderBlockers,
  });

  const scene = {
    kind: spec.type,
    title: spec.title,
    subtitle: spec.subtitle || '',
    meta: { ...(spec.meta || {}), direction },
    width: 0,
    height: 0,
    groups: placed.groups,
    nodes: placed.nodes,
    edges: routedEdges,
    lanes: placed.lanes,
    blocks: [],
    legend: spec.meta?.legend || [],
    cards: spec.cards || [],
  };

  return normalizeSceneViewport(scene, DEFAULT_PADDING);
}
