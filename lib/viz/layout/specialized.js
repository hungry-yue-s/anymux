// Dedicated deterministic layout engines for specialized diagram types:
// sequence, erd, tree, timeline, waterfall.

import {
  estimateWrappedLines,
  measureTextWidth,
  normalizeSceneViewport,
  placeEdgeLabels,
  rectsOverlap,
  routeEdgesAndLabels,
} from './elk-graph.js';

const DEFAULT_PADDING = 44;

function buildBaseNode(n, dim, extra = {}) {
  return {
    id: n.id,
    label: n.label,
    sublabel: n.sublabel || '',
    role: n.role || 'neutral',
    kind: n.kind || 'node',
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
    ...extra,
  };
}

// ============================================================================
// 1. SEQUENCE DIAGRAM
// ============================================================================

export function layoutSequence(spec) {
  const rawNodes = spec.nodes || [];
  const rawEdges = spec.edges || [];
  const rawBlocks = spec.blocks || [];
  const rawGroups = spec.groups || [];

  // Keep grouped participants contiguous if groups exist
  let orderedRawNodes = [...rawNodes];
  if (rawGroups.length > 0) {
    const groupOrder = new Map(rawGroups.map((g, i) => [g.id, i]));
    orderedRawNodes.sort((a, b) => {
      const ga = a.groupId && groupOrder.has(a.groupId) ? groupOrder.get(a.groupId) : 9999;
      const gb = b.groupId && groupOrder.has(b.groupId) ? groupOrder.get(b.groupId) : 9999;
      if (ga !== gb) return ga - gb;
      return rawNodes.indexOf(a) - rawNodes.indexOf(b);
    });
  }

  const participants = orderedRawNodes.map((n) => {
    const lw = measureTextWidth(n.label, 13);
    const sw = n.sublabel ? measureTextWidth(n.sublabel, 11) : 0;
    const width = Math.max(136, Math.min(260, Math.max(lw, sw) + 38));
    const height = n.sublabel ? 56 : 44;
    return buildBaseNode(n, { width: Math.ceil(width), height }, { kind: n.kind || 'participant' });
  });

  const idxById = new Map(participants.map((p, i) => [p.id, i]));
  const nCount = participants.length;

  // Minimum center-to-center spacing between adjacent participants [i -> i+1]
  const adjGap = Array.from({ length: Math.max(0, nCount - 1) }, (_, i) => {
    return Math.ceil((participants[i].width + participants[i + 1].width) / 2 + 48);
  });

  // Expand gaps to comfortably fit message labels & self-call loops
  for (const e of rawEdges) {
    const i = idxById.get(e.from);
    const j = idxById.get(e.to);
    if (i === undefined || j === undefined) continue;
    const labelW = e.label ? measureTextWidth(e.label, 11) + 28 : 0;

    if (i === j) {
      // Self-call protrudes to the right by 44px + label
      if (i < adjGap.length) {
        adjGap[i] = Math.max(adjGap[i], 68 + labelW + 28);
      }
    } else {
      const lo = Math.min(i, j);
      const hi = Math.max(i, j);
      const needed = labelW + 44;
      let current = 0;
      for (let k = lo; k < hi; k++) current += adjGap[k];
      if (current < needed) {
        const extra = Math.ceil((needed - current) / (hi - lo));
        for (let k = lo; k < hi; k++) adjGap[k] += extra;
      }
    }
  }

  // Assign X centers
  const hasGroups = rawGroups.length > 0;
  const topHeaderY = DEFAULT_PADDING + (hasGroups ? 36 : 0);
  const centers = [];
  let curCenterX = DEFAULT_PADDING + (participants[0] ? Math.ceil(participants[0].width / 2) : 80);
  for (let i = 0; i < nCount; i++) {
    centers.push(curCenterX);
    participants[i].x = Math.round(curCenterX - participants[i].width / 2);
    participants[i].y = topHeaderY;
    if (i < adjGap.length) curCenterX += adjGap[i];
  }

  const maxHeaderBottom = Math.max(topHeaderY + 56, ...participants.map((p) => p.y + p.height));

  // Pre-compute which steps start a block so we leave vertical clearance for the block header
  const blockStartsAt = new Map();
  const blockEndsAt = new Map();
  for (const b of rawBlocks) {
    blockStartsAt.set(b.fromStep, (blockStartsAt.get(b.fromStep) || 0) + 1);
    blockEndsAt.set(b.toStep, (blockEndsAt.get(b.toStep) || 0) + 1);
  }

  const stepPitch = 62;
  const selfLoopDrop = 24;
  let curY = maxHeaderBottom + 54;
  const stepYs = [];
  const stepIsSelf = [];

  const edges = rawEdges.map((e, step) => {
    const startBlocks = blockStartsAt.get(step) || 0;
    if (startBlocks > 0) curY += startBlocks * 44;

    const i = idxById.get(e.from);
    const j = idxById.get(e.to);
    const isSelf = i === j;
    const y = curY;
    stepYs.push(y);
    stepIsSelf.push(isSelf);

    const cxFrom = centers[i] ?? DEFAULT_PADDING;
    const cxTo = centers[j] ?? DEFAULT_PADDING;

    let points;
    let labelPos = null;
    const lw = e.label ? Math.ceil(measureTextWidth(e.label, 11) + 18) : 0;
    const lh = 22;

    if (isSelf) {
      const loopW = 44;
      points = [
        { x: cxFrom, y },
        { x: cxFrom + loopW, y },
        { x: cxFrom + loopW, y: y + selfLoopDrop },
        { x: cxFrom, y: y + selfLoopDrop },
      ];
      if (e.label) {
        labelPos = {
          x: Math.round(cxFrom + loopW + 10),
          y: Math.round(y + (selfLoopDrop - lh) / 2),
          width: lw,
          height: lh,
        };
      }
      curY += stepPitch + selfLoopDrop;
    } else {
      points = [
        { x: cxFrom, y },
        { x: cxTo, y },
      ];
      if (e.label) {
        const midX = (cxFrom + cxTo) / 2;
        labelPos = {
          x: Math.round(midX - lw / 2),
          y: Math.round(y - lh - 7),
          width: lw,
          height: lh,
        };
      }
      curY += stepPitch;
    }

    const endBlocks = blockEndsAt.get(step) || 0;
    if (endBlocks > 0) curY += endBlocks * 18;

    return {
      id: e.id,
      from: e.from,
      to: e.to,
      label: e.label || '',
      role: e.role || 'neutral',
      style: e.style || (e.isReturn || e.return ? 'dashed' : 'solid'),
      directed: e.directed ?? true,
      async: Boolean(e.async),
      isReturn: Boolean(e.isReturn ?? e.return ?? false),
      cardinality: null,
      points,
      labelPos,
      change: e.change || 'unchanged',
      sources: e.sources || [],
    };
  });

  // Compute alt/loop/opt blocks
  const blocks = rawBlocks.map((b, bIdx) => {
    const involved = new Set();
    for (let s = b.fromStep; s <= b.toStep && s < rawEdges.length; s++) {
      const fi = idxById.get(rawEdges[s].from);
      const ti = idxById.get(rawEdges[s].to);
      if (fi !== undefined) involved.add(fi);
      if (ti !== undefined) involved.add(ti);
    }
    const indices = involved.size > 0 ? [...involved] : participants.map((_, i) => i);
    const minIdx = Math.min(...indices);
    const maxIdx = Math.max(...indices);

    let minX = (centers[minIdx] ?? DEFAULT_PADDING) - 52;
    let maxX = (centers[maxIdx] ?? DEFAULT_PADDING) + 52;
    for (let s = b.fromStep; s <= b.toStep && s < edges.length; s++) {
      for (const p of edges[s].points) {
        minX = Math.min(minX, p.x - 16);
        maxX = Math.max(maxX, p.x + 16);
      }
      if (edges[s].labelPos) {
        minX = Math.min(minX, edges[s].labelPos.x - 12);
        maxX = Math.max(maxX, edges[s].labelPos.x + edges[s].labelPos.width + 12);
      }
    }

    const headerLabelW = measureTextWidth(`[${b.kind}] ${b.label}`, 11) + 48;
    if (maxX - minX < headerLabelW) maxX = minX + headerLabelW;

    const topY = (stepYs[b.fromStep] ?? (maxHeaderBottom + 40)) - 58 - bIdx * 4;
    const bottomStepY = stepYs[b.toStep] ?? topY + 60;
    const bottomY = bottomStepY + (stepIsSelf[b.toStep] ? selfLoopDrop + 18 : 20) + bIdx * 4;

    return {
      kind: b.kind,
      label: b.label,
      x: Math.round(minX),
      y: Math.round(topY),
      width: Math.ceil(maxX - minX),
      height: Math.ceil(bottomY - topY),
    };
  });

  const lifelineEndY = Math.max(curY + 24, maxHeaderBottom + 120);

  // Groups around participant headers (if provided)
  const groups = [];
  for (const g of rawGroups) {
    const members = participants.filter((p) => p.groupId === g.id);
    if (members.length === 0) continue;
    const gx1 = Math.min(...members.map((m) => m.x)) - 16;
    const gx2 = Math.max(...members.map((m) => m.x + m.width)) + 16;
    groups.push({
      id: g.id,
      label: g.label,
      role: g.role || 'neutral',
      parentId: g.parentId || null,
      x: Math.round(gx1),
      y: topHeaderY - 32,
      width: Math.ceil(gx2 - gx1),
      height: Math.ceil(lifelineEndY - (topHeaderY - 32)),
      depth: 0,
      change: g.change || 'unchanged',
    });
  }

  const scene = {
    kind: 'sequence',
    title: spec.title,
    subtitle: spec.subtitle || '',
    meta: {
      ...(spec.meta || {}),
      direction: 'LR',
      sequence: {
        headerBottom: maxHeaderBottom,
        lifelineEndY,
        stepCount: edges.length,
      },
    },
    width: 0,
    height: 0,
    groups,
    nodes: participants,
    edges,
    lanes: [],
    blocks,
    legend: spec.meta?.legend || [],
    cards: spec.cards || [],
  };

  normalizeSceneViewport(scene, DEFAULT_PADDING);
  scene.height = Math.max(scene.height, lifelineEndY + DEFAULT_PADDING);
  return scene;
}

// ============================================================================
// 2. ERD DIAGRAM
// ============================================================================

function measureErdNode(n) {
  const fields = n.fields || [];
  const headerW = Math.max(
    measureTextWidth(n.label, 14),
    n.sublabel ? measureTextWidth(n.sublabel, 11) : 0,
  ) + 40;

  let maxFieldW = 0;
  for (const f of fields) {
    const keyW = f.key ? 34 : 0;
    const nameW = measureTextWidth(f.name, 12);
    const typeW = f.type ? measureTextWidth(f.type, 11) + 20 : 0;
    maxFieldW = Math.max(maxFieldW, keyW + nameW + typeW + 32);
  }

  const width = Math.max(216, Math.min(360, Math.max(headerW, maxFieldW)));
  const headerH = n.sublabel ? 52 : 40;
  const rowH = 24;
  const height = headerH + Math.max(1, fields.length) * rowH + 14;
  return { width: Math.ceil(width), height: Math.ceil(height) };
}

function orderByConnectivity(nodes, edges) {
  if (nodes.length <= 2) return [...nodes];
  const adj = new Map(nodes.map((n) => [n.id, new Set()]));
  for (const e of edges) {
    if (e.from !== e.to && adj.has(e.from) && adj.has(e.to)) {
      adj.get(e.from).add(e.to);
      adj.get(e.to).add(e.from);
    }
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const remaining = new Set(nodes.map((n) => n.id));
  const ordered = [];

  while (remaining.size > 0) {
    // Pick highest-degree unvisited node (tie-break by spec order)
    let start = null;
    let bestDeg = -1;
    for (const id of remaining) {
      const deg = adj.get(id).size;
      if (deg > bestDeg) {
        bestDeg = deg;
        start = id;
      }
    }
    const queue = [start];
    remaining.delete(start);
    while (queue.length > 0) {
      const cur = queue.shift();
      ordered.push(byId.get(cur));
      const neighbors = [...adj.get(cur)].filter((id) => remaining.has(id));
      neighbors.sort((a, b) => adj.get(b).size - adj.get(a).size);
      for (const nb of neighbors) {
        remaining.delete(nb);
        queue.push(nb);
      }
    }
  }
  return ordered;
}

function placeGridNodes(nodeList, startX, startY, gapX = 128, gapY = 96) {
  const count = nodeList.length;
  const cols = count <= 3 ? count : Math.ceil(Math.sqrt(count * 1.25));
  const rows = Math.ceil(count / cols);

  const colWidths = Array(cols).fill(0);
  const rowHeights = Array(rows).fill(0);
  nodeList.forEach((n, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    colWidths[c] = Math.max(colWidths[c], n.width);
    rowHeights[r] = Math.max(rowHeights[r], n.height);
  });

  const colX = [];
  let cx = startX;
  for (let c = 0; c < cols; c++) {
    colX.push(cx);
    cx += colWidths[c] + gapX;
  }

  const rowY = [];
  let cy = startY;
  for (let r = 0; r < rows; r++) {
    rowY.push(cy);
    cy += rowHeights[r] + gapY;
  }

  nodeList.forEach((n, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    n.x = Math.round(colX[c] + (colWidths[c] - n.width) / 2);
    n.y = Math.round(rowY[r] + (rowHeights[r] - n.height) / 2);
  });

  const totalW = colWidths.reduce((s, w) => s + w, 0) + Math.max(0, cols - 1) * gapX;
  const totalH = rowHeights.reduce((s, h) => s + h, 0) + Math.max(0, rows - 1) * gapY;
  return { width: totalW, height: totalH };
}

export function layoutErd(spec) {
  const rawNodes = spec.nodes || [];
  const rawEdges = spec.edges || [];
  const rawGroups = spec.groups || [];

  const measured = rawNodes.map((n) => buildBaseNode(n, measureErdNode(n), { kind: n.kind || 'table' }));
  const groups = [];

  if (rawGroups.length > 0) {
    let curX = DEFAULT_PADDING;
    const ungrouped = measured.filter((n) => !n.groupId);
    for (const g of rawGroups) {
      const members = orderByConnectivity(measured.filter((n) => n.groupId === g.id), rawEdges);
      if (members.length === 0) continue;
      const padX = 28;
      const padY = 24;
      const headerH = 34;
      const dim = placeGridNodes(members, curX + padX, DEFAULT_PADDING + headerH + padY, 112, 88);
      const gw = Math.max(measureTextWidth(g.label, 12) + 44, dim.width + padX * 2);
      const gh = headerH + dim.height + padY * 2;
      groups.push({
        id: g.id,
        label: g.label,
        role: g.role || 'neutral',
        parentId: g.parentId || null,
        x: Math.round(curX),
        y: DEFAULT_PADDING,
        width: Math.ceil(gw),
        height: Math.ceil(gh),
        depth: 0,
        change: g.change || 'unchanged',
      });
      curX += gw + 88;
    }
    if (ungrouped.length > 0) {
      placeGridNodes(orderByConnectivity(ungrouped, rawEdges), curX, DEFAULT_PADDING, 112, 88);
    }
  } else {
    const ordered = orderByConnectivity(measured, rawEdges);
    placeGridNodes(ordered, DEFAULT_PADDING, DEFAULT_PADDING, 132, 96);
  }

  const routedEdges = routeEdgesAndLabels(measured, rawEdges, 'LR', { obstaclePad: 10, stubLen: 20 });

  const scene = {
    kind: 'erd',
    title: spec.title,
    subtitle: spec.subtitle || '',
    meta: { ...(spec.meta || {}), direction: 'LR' },
    width: 0,
    height: 0,
    groups,
    nodes: measured,
    edges: routedEdges,
    lanes: [],
    blocks: [],
    legend: spec.meta?.legend || [],
    cards: spec.cards || [],
  };

  return normalizeSceneViewport(scene, DEFAULT_PADDING);
}

// ============================================================================
// 3. TREE DIAGRAM (Tidy Subtree Layout — TB & LR)
// ============================================================================

function measureTreeNode(n) {
  const lw = measureTextWidth(n.label, 13);
  const sw = n.sublabel ? measureTextWidth(n.sublabel, 11) : 0;
  const width = Math.max(148, Math.min(268, Math.max(lw, sw) + 38));
  const innerW = width - 32;
  const lLines = estimateWrappedLines(n.label, innerW, 13);
  const sLines = n.sublabel ? estimateWrappedLines(n.sublabel, innerW, 11) : 0;
  const height = Math.max(52, 22 + lLines * 19 + (sLines > 0 ? 4 + sLines * 16 : 0));
  return { width: Math.ceil(width), height: Math.ceil(height) };
}

export function layoutTree(spec) {
  const direction = spec.meta?.direction || 'TB';
  const rawNodes = spec.nodes || [];
  const rawEdges = spec.edges || [];

  const nodes = rawNodes.map((n) => buildBaseNode(n, measureTreeNode(n), { kind: n.kind || 'tree-node' }));
  const byId = new Map(nodes.map((n) => [n.id, n]));

  // Build parent -> children map from parentId + edges
  const childrenMap = new Map(nodes.map((n) => [n.id, []]));
  const parentOf = new Map();
  const edgeMetaByPair = new Map();

  for (const e of rawEdges) {
    edgeMetaByPair.set(`${e.from}->${e.to}`, e);
  }

  for (const n of nodes) {
    if (n.parentId && byId.has(n.parentId) && n.parentId !== n.id) {
      parentOf.set(n.id, n.parentId);
      childrenMap.get(n.parentId).push(n.id);
    }
  }

  const crossEdges = [];
  for (const e of rawEdges) {
    if (!byId.has(e.from) || !byId.has(e.to) || e.from === e.to) continue;
    if (parentOf.get(e.to) === e.from) continue;
    if (!parentOf.has(e.to)) {
      // Check ancestor to avoid cycle
      let anc = e.from;
      let makesCycle = false;
      while (anc) {
        if (anc === e.to) { makesCycle = true; break; }
        anc = parentOf.get(anc);
      }
      if (!makesCycle) {
        parentOf.set(e.to, e.from);
        childrenMap.get(e.from).push(e.to);
        continue;
      }
    }
    crossEdges.push(e);
  }

  const roots = nodes.filter((n) => !parentOf.has(n.id)).map((n) => n.id);
  const siblingGap = direction === 'TB' ? 32 : 28;
  const levelGap = direction === 'TB' ? 86 : 100;
  const forestGap = 64;

  // Compute depth & max depth-level thickness
  const depthOf = new Map();
  const levelSize = [];
  function measureDepth(id, d) {
    depthOf.set(id, d);
    const n = byId.get(id);
    const primary = direction === 'TB' ? n.height : n.width;
    levelSize[d] = Math.max(levelSize[d] || 0, primary);
    for (const cid of childrenMap.get(id)) {
      measureDepth(cid, d + 1);
    }
  }
  for (const r of roots) measureDepth(r, 0);

  // Compute level offsets along primary axis
  const levelOffset = [];
  let acc = DEFAULT_PADDING;
  for (let d = 0; d < levelSize.length; d++) {
    levelOffset[d] = acc;
    acc += levelSize[d] + levelGap;
  }

  // Bottom-up subtree breadth along secondary axis
  const subtreeSpan = new Map();
  function computeSpan(id) {
    const n = byId.get(id);
    const own = direction === 'TB' ? n.width : n.height;
    const kids = childrenMap.get(id);
    if (kids.length === 0) {
      subtreeSpan.set(id, own);
      return own;
    }
    let kidsTotal = 0;
    kids.forEach((cid, i) => {
      kidsTotal += computeSpan(cid) + (i > 0 ? siblingGap : 0);
    });
    const span = Math.max(own, kidsTotal);
    subtreeSpan.set(id, span);
    return span;
  }
  for (const r of roots) computeSpan(r);

  // Top-down placement
  function placeSubtree(id, secondaryStart) {
    const n = byId.get(id);
    const d = depthOf.get(id) || 0;
    const span = subtreeSpan.get(id);
    const ownSec = direction === 'TB' ? n.width : n.height;
    const ownPri = direction === 'TB' ? n.height : n.width;
    const centerSec = secondaryStart + Math.round((span - ownSec) / 2);

    if (direction === 'TB') {
      n.x = centerSec;
      n.y = levelOffset[d] + Math.round((levelSize[d] - ownPri) / 2);
    } else {
      n.x = levelOffset[d] + Math.round((levelSize[d] - ownPri) / 2);
      n.y = centerSec;
    }

    const kids = childrenMap.get(id);
    if (kids.length > 0) {
      const kidsTotal = kids.reduce((s, cid, i) => s + subtreeSpan.get(cid) + (i > 0 ? siblingGap : 0), 0);
      let cursor = secondaryStart + Math.round((span - kidsTotal) / 2);
      for (const cid of kids) {
        placeSubtree(cid, cursor);
        cursor += subtreeSpan.get(cid) + siblingGap;
      }
    }
  }

  let secCursor = DEFAULT_PADDING;
  for (const r of roots) {
    placeSubtree(r, secCursor);
    secCursor += subtreeSpan.get(r) + forestGap;
  }

  // Build crisp orthogonal tree bus connectors
  const treeEdges = [];
  let autoEdgeIdx = 1;
  for (const [childId, parentId] of parentOf.entries()) {
    const p = byId.get(parentId);
    const c = byId.get(childId);
    const meta = edgeMetaByPair.get(`${parentId}->${childId}`);
    let points;
    if (direction === 'TB') {
      const px = Math.round(p.x + p.width / 2);
      const py = p.y + p.height;
      const cx = Math.round(c.x + c.width / 2);
      const cy = c.y;
      const midY = Math.round(py + (cy - py) * 0.5);
      points = Math.abs(px - cx) < 1
        ? [{ x: px, y: py }, { x: cx, y: cy }]
        : [{ x: px, y: py }, { x: px, y: midY }, { x: cx, y: midY }, { x: cx, y: cy }];
    } else {
      const px = p.x + p.width;
      const py = Math.round(p.y + p.height / 2);
      const cx = c.x;
      const cy = Math.round(c.y + c.height / 2);
      const midX = Math.round(px + (cx - px) * 0.5);
      points = Math.abs(py - cy) < 1
        ? [{ x: px, y: py }, { x: cx, y: cy }]
        : [{ x: px, y: py }, { x: midX, y: py }, { x: midX, y: cy }, { x: cx, y: cy }];
    }

    treeEdges.push({
      id: meta?.id || `tree-e${autoEdgeIdx++}`,
      from: parentId,
      to: childId,
      label: meta?.label || '',
      role: meta?.role || 'neutral',
      style: meta?.style || 'solid',
      directed: meta?.directed ?? true,
      async: Boolean(meta?.async),
      isReturn: Boolean(meta?.isReturn ?? meta?.return ?? false),
      cardinality: meta?.cardinality || null,
      points,
      labelPos: null,
      change: meta?.change || 'unchanged',
      sources: meta?.sources || [],
    });
  }

  placeEdgeLabels(treeEdges, nodes);

  const routedCross = crossEdges.length > 0
    ? routeEdgesAndLabels(nodes, crossEdges, direction)
    : [];

  const scene = {
    kind: 'tree',
    title: spec.title,
    subtitle: spec.subtitle || '',
    meta: { ...(spec.meta || {}), direction },
    width: 0,
    height: 0,
    groups: [],
    nodes,
    edges: [...treeEdges, ...routedCross],
    lanes: [],
    blocks: [],
    legend: spec.meta?.legend || [],
    cards: spec.cards || [],
  };

  return normalizeSceneViewport(scene, DEFAULT_PADDING);
}

// ============================================================================
// 4. TIMELINE DIAGRAM
// ============================================================================

function parseTimestampValue(ts, startMs) {
  if (typeof startMs === 'number' && Number.isFinite(startMs)) return startMs;
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (typeof ts !== 'string' || !ts.trim()) return null;

  const trimmed = ts.trim();
  // Pure numeric string
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  // ISO date/time
  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) return parsed;
  // Quarter: Q1 2026 / 2026-Q2
  const qMatch = trimmed.match(/^(?:Q([1-4])\s*(\d{4})|(\d{4})[-\s]?Q([1-4]))$/i);
  if (qMatch) {
    const q = Number(qMatch[1] || qMatch[4]);
    const y = Number(qMatch[2] || qMatch[3]);
    return Date.UTC(y, (q - 1) * 3, 1);
  }
  // Relative T+5m / +30s / T+2h
  const relMatch = trimmed.match(/^T?\+?(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)$/i);
  if (relMatch) {
    const val = Number(relMatch[1]);
    const unit = relMatch[2].toLowerCase();
    const mult = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 }[unit] || 1;
    return val * mult;
  }
  return null;
}

function measureTimelineNode(n) {
  const tsText = n.timestamp !== undefined && n.timestamp !== null ? String(n.timestamp) : '';
  const lw = measureTextWidth(n.label, 13);
  const sw = n.sublabel ? measureTextWidth(n.sublabel, 11) : 0;
  const tw = tsText ? measureTextWidth(tsText, 10) : 0;
  const width = Math.max(152, Math.min(264, Math.max(lw, sw, tw) + 36));
  const height = 22 + 20 + (n.sublabel ? 18 : 0) + (tsText ? 16 : 0);
  return { width: Math.ceil(width), height: Math.max(58, Math.ceil(height)) };
}

export function layoutTimeline(spec) {
  const rawNodes = spec.nodes || [];
  const rawEdges = spec.edges || [];

  // Resolve lanes
  let laneDefs = (spec.lanes || []).map((l) => ({ ...l }));
  if (laneDefs.length === 0) {
    const uniqueLanes = [...new Set(rawNodes.map((n) => n.lane).filter(Boolean))];
    if (uniqueLanes.length > 0) {
      laneDefs = uniqueLanes.map((id) => ({ id, label: id, role: 'neutral' }));
    } else {
      laneDefs = [{ id: 'timeline-main', label: '主时间轴', role: 'primary' }];
    }
  }
  const laneIds = laneDefs.map((l) => l.id);

  // Measure nodes and parse timestamps
  const items = rawNodes.map((n, idx) => {
    const node = buildBaseNode(n, measureTimelineNode(n), { kind: n.kind || 'event' });
    const parsedTime = parseTimestampValue(n.timestamp, n.startMs);
    return { node, idx, parsedTime };
  });

  const allParsed = items.every((it) => it.parsedTime !== null);
  const trackLeft = DEFAULT_PADDING + 156;
  const minTrackWidth = Math.max(640, items.length * 145);
  const maxCardW = Math.max(152, ...items.map((it) => it.node.width));
  // Compute a uniform center-anchor axis first so shorter later cards never appear left of
  // wider earlier cards; each card's x is derived from anchorX - width / 2.
  const axisStart = trackLeft + 24 + Math.ceil(maxCardW / 2);
  const axisSpan = Math.max(420, minTrackWidth - maxCardW - 48);

  if (allParsed && items.length > 1) {
    const minT = Math.min(...items.map((it) => it.parsedTime));
    const maxT = Math.max(...items.map((it) => it.parsedTime));
    const span = maxT - minT;
    for (const it of items) {
      const ratio = span > 0 ? (it.parsedTime - minT) / span : 0;
      it.anchorX = Math.round(axisStart + ratio * axisSpan);
      it.desiredX = Math.max(trackLeft + 20, Math.round(it.anchorX - it.node.width / 2));
    }
  } else {
    const stepX = items.length > 1 ? Math.max(190, Math.round(axisSpan / (items.length - 1))) : 0;
    items.forEach((it, i) => {
      it.anchorX = axisStart + i * stepX;
      it.desiredX = Math.max(trackLeft + 20, Math.round(it.anchorX - it.node.width / 2));
    });
  }

  // Group into lanes & pack into non-overlapping sub-rows
  const hGap = 32;
  const vGap = 20;
  const lanePadY = 22;
  const axisHeaderH = 44;

  const placedLanes = [];
  let curY = DEFAULT_PADDING + axisHeaderH;
  let maxRightX = trackLeft + minTrackWidth;

  for (const lane of laneDefs) {
    const laneItems = items
      .filter((it) => {
        const lid = it.node.lane && laneIds.includes(it.node.lane) ? it.node.lane : laneIds[0];
        return lid === lane.id;
      })
      .sort((a, b) => (a.anchorX - b.anchorX) || (a.idx - b.idx));

    // Greedy sub-row packing (prevents ANY overlap even for identical timestamps!)
    const rowEnds = []; // right edge X of last placed node in each sub-row
    const rowHeights = [];
    const assigned = [];

    for (const it of laneItems) {
      let chosenRow = -1;
      for (let r = 0; r < rowEnds.length; r++) {
        if (it.desiredX >= rowEnds[r] + hGap) {
          chosenRow = r;
          break;
        }
      }
      if (chosenRow === -1) {
        chosenRow = rowEnds.length;
        rowEnds.push(-Infinity);
        rowHeights.push(0);
      }

      const nx = Math.max(trackLeft + 20, it.desiredX);
      rowEnds[chosenRow] = nx + it.node.width;
      rowHeights[chosenRow] = Math.max(rowHeights[chosenRow], it.node.height);
      maxRightX = Math.max(maxRightX, nx + it.node.width + 32);
      assigned.push({ item: it, row: chosenRow, x: nx });
    }

    const totalRowsH = rowHeights.length > 0
      ? rowHeights.reduce((s, h) => s + h, 0) + (rowHeights.length - 1) * vGap
      : 68;
    const laneH = Math.ceil(totalRowsH + lanePadY * 2);

    // Row Y offsets inside lane
    const rowY = [];
    let ry = curY + lanePadY;
    for (let r = 0; r < rowHeights.length; r++) {
      rowY.push(ry);
      ry += rowHeights[r] + vGap;
    }

    for (const a of assigned) {
      a.item.node.x = Math.round(a.x);
      a.item.node.y = Math.round(rowY[a.row] + (rowHeights[a.row] - a.item.node.height) / 2);
    }

    placedLanes.push({
      id: lane.id,
      label: lane.label,
      role: lane.role || 'neutral',
      x: DEFAULT_PADDING,
      y: curY,
      width: 0, // filled once maxRightX is finalized
      height: laneH,
    });

    curY += laneH + 14;
  }

  const finalLaneW = Math.ceil(maxRightX - DEFAULT_PADDING);
  for (const pl of placedLanes) pl.width = finalLaneW;

  const nodes = items.map((it) => it.node);
  const routedEdges = rawEdges.length > 0
    ? routeEdgesAndLabels(nodes, rawEdges, 'LR', { obstaclePad: 8, stubLen: 16 })
    : [];

  // Build deduplicated axis tick metadata for renderer
  const seenTicks = new Set();
  const ticks = [];
  for (const it of items) {
    const x = Math.round(it.node.x + it.node.width / 2);
    const label = it.node.timestamp !== null ? String(it.node.timestamp) : it.node.label;
    const key = `${x}\0${label}`;
    if (seenTicks.has(key)) continue;
    seenTicks.add(key);
    ticks.push({ x, label });
  }

  const scene = {
    kind: 'timeline',
    title: spec.title,
    subtitle: spec.subtitle || '',
    meta: {
      ...(spec.meta || {}),
      direction: 'LR',
      timeline: {
        trackLeft,
        trackWidth: Math.ceil(maxRightX - trackLeft),
        axisY: DEFAULT_PADDING + 18,
        ticks,
      },
    },
    width: 0,
    height: 0,
    groups: [],
    nodes,
    edges: routedEdges,
    lanes: placedLanes,
    blocks: [],
    legend: spec.meta?.legend || [],
    cards: spec.cards || [],
  };

  return normalizeSceneViewport(scene, DEFAULT_PADDING, { padTop: DEFAULT_PADDING + axisHeaderH });
}

// ============================================================================
// 5. WATERFALL DIAGRAM (Span / Latency Gantt Waterfall)
// ============================================================================

export function layoutWaterfall(spec) {
  const rawNodes = spec.nodes || [];
  const rawEdges = spec.edges || [];
  const rawById = new Map(rawNodes.map((n) => [n.id, n]));

  // Normalize timing (infer sequential defaults when omitted)
  let fallbackCursor = 0;
  const timed = rawNodes.map((n) => {
    const startMs = typeof n.startMs === 'number' && Number.isFinite(n.startMs) ? n.startMs : fallbackCursor;
    const durationMs = typeof n.durationMs === 'number' && Number.isFinite(n.durationMs) ? n.durationMs : 80;
    fallbackCursor = Math.max(fallbackCursor, startMs + durationMs);
    return { raw: n, startMs, durationMs };
  });
  const timedById = new Map(timed.map((t) => [t.raw.id, t]));

  // Build parent->children DFS ordering sorted by startMs
  const childrenMap = new Map(rawNodes.map((n) => [n.id, []]));
  const roots = [];
  for (const n of rawNodes) {
    if (n.parentId && rawById.has(n.parentId) && n.parentId !== n.id) {
      childrenMap.get(n.parentId).push(n.id);
    } else {
      roots.push(n.id);
    }
  }
  const sortByStart = (a, b) => (timedById.get(a).startMs - timedById.get(b).startMs);
  roots.sort(sortByStart);
  for (const kids of childrenMap.values()) kids.sort(sortByStart);

  const ordered = [];
  const visited = new Set();
  function dfs(id, depth) {
    if (visited.has(id)) return;
    visited.add(id);
    const t = timedById.get(id);
    const effectiveDepth = typeof t.raw.depth === 'number' ? t.raw.depth : depth;
    ordered.push({ ...t, depth: effectiveDepth });
    for (const cid of childrenMap.get(id) || []) dfs(cid, effectiveDepth + 1);
  }
  for (const r of roots) dfs(r, 0);
  for (const t of timed) {
    if (!visited.has(t.raw.id)) ordered.push({ ...t, depth: t.raw.depth || 0 });
  }

  // Compute true proportional time range (never stretched by visual minBarW)
  const minStartMs = Math.min(0, ...ordered.map((o) => o.startMs));
  const maxEndMs = Math.max(minStartMs + 1, ...ordered.map((o) => o.startMs + o.durationMs));
  const totalMs = Math.max(1, maxEndMs - minStartMs);

  // Compute left label gutter width + true proportional time axis track
  let maxLabelW = 160;
  for (const o of ordered) {
    const w = o.depth * 18 + measureTextWidth(o.raw.label, 12) + 28;
    if (w > maxLabelW) maxLabelW = w;
  }
  const labelColW = Math.min(300, Math.ceil(maxLabelW));
  const axisStartX = DEFAULT_PADDING + labelColW + 24;
  const axisWidth = 660;
  const headerH = 44;
  const barHeight = 30;
  const rowPitch = 56;
  const minBarW = 32;

  // Build row lanes (one horizontal track row per span so the left label gutter is explicitly inside bounds)
  const lanes = [];
  const nodes = [];
  let maxBarRight = axisStartX + axisWidth;

  ordered.forEach((o, rowIdx) => {
    const rowY = DEFAULT_PADDING + headerH + rowIdx * rowPitch;
    const xRatio = (o.startMs - minStartMs) / totalMs;
    const wRatio = o.durationMs / totalMs;
    const bx = Math.round(axisStartX + xRatio * axisWidth);
    const bw = Math.max(minBarW, Math.round(wRatio * axisWidth));
    maxBarRight = Math.max(maxBarRight, bx + bw + 32);

    const node = buildBaseNode(
      o.raw,
      { width: bw, height: barHeight },
      {
        kind: o.raw.kind || 'span',
        x: bx,
        y: Math.round(rowY + (rowPitch - barHeight) / 2),
        startMs: o.startMs,
        durationMs: o.durationMs,
        depth: o.depth,
      },
    );
    nodes.push(node);

    lanes.push({
      id: `row-${o.raw.id}`,
      label: o.raw.label,
      role: o.raw.role || 'neutral',
      x: DEFAULT_PADDING,
      y: rowY,
      width: 0, // finalized below
      height: rowPitch,
    });
  });

  const fullRowW = Math.ceil(maxBarRight - DEFAULT_PADDING);
  for (const l of lanes) l.width = fullRowW;

  // Route optional causal edges orthogonally around bars (tight obstaclePad fits inside row gutters)
  const routedEdges = rawEdges.length > 0
    ? routeEdgesAndLabels(nodes, rawEdges, 'LR', { obstaclePad: 4, stubLen: 12 })
    : [];

  // Time axis tick marks strictly aligned to [axisStartX .. axisStartX + axisWidth]
  const tickCount = 5;
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) => {
    const ms = Math.round(minStartMs + (totalMs * i) / tickCount);
    return {
      ms,
      x: Math.round(axisStartX + (axisWidth * i) / tickCount),
      label: `${ms}ms`,
    };
  });

  const scene = {
    kind: 'waterfall',
    title: spec.title,
    subtitle: spec.subtitle || '',
    meta: {
      ...(spec.meta || {}),
      direction: 'LR',
      timeAxis: {
        minMs: minStartMs,
        maxMs: maxEndMs,
        axisStartX,
        axisWidth,
      },
      waterfall: {
        minStartMs,
        maxEndMs,
        totalMs,
        trackLeft: axisStartX,
        trackWidth: axisWidth,
        headerY: DEFAULT_PADDING,
        rowPitch,
        barHeight,
        labelColW,
        ticks,
      },
    },
    width: 0,
    height: 0,
    groups: [],
    nodes,
    edges: routedEdges,
    lanes,
    blocks: [],
    legend: spec.meta?.legend || [],
    cards: spec.cards || [],
  };

  return normalizeSceneViewport(scene, DEFAULT_PADDING, { padTop: DEFAULT_PADDING + headerH });
}

export const SPECIALIZED_LAYOUTS = Object.freeze({
  sequence: layoutSequence,
  erd: layoutErd,
  tree: layoutTree,
  timeline: layoutTimeline,
  waterfall: layoutWaterfall,
});

export function layoutSpecialized(spec) {
  const fn = SPECIALIZED_LAYOUTS[spec.type];
  if (!fn) {
    throw new Error(`Unsupported specialized diagram type: ${spec.type}`);
  }
  return fn(spec);
}
