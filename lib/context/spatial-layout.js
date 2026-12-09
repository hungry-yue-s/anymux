// Spatial layout neighbor computation, bounded ASCII map, and per-pane context aggregation.

import { AppError, ErrorCode } from '../servers/errors.js';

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
    geometry: g,
    agentStatus: agentStatuses?.[pane.id] || null,
  };
}

/**
 * Computes immediately adjacent neighbor panes (`left`, `right`, `above`, `below`)
 * in the same tmux window, accounting for tmux's 1-cell border (0..2 cell gap tolerance).
 */
export function computeNeighbors(panes, currentPaneId) {
  const empty = { left: [], right: [], above: [], below: [] };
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
 * Aggregates spatial neighbors, active team dispatches, pending decision gates,
 * open dock tabs, and optional listening ports around a target pane.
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
} = {}) {
  const { session, window: win, pane } = locatePaneInWorkspace(workspace, paneId);
  const windowPanes = (win.panes || []).map((p) => summarizePane(p, agentStatuses));
  const selfSummary = windowPanes.find((p) => p.id === pane.id) || summarizePane(pane, agentStatuses);

  const neighbors = computeNeighbors(windowPanes, pane.id);
  const asciiLayout = renderLayoutAscii(windowPanes, pane.id);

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
    neighbors,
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
