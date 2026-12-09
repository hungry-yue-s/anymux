import { AppError, ErrorCode } from '../../servers/errors.js';
import { normalizeAgentType } from '../../agent-status.js';

const PANE_RE = /^%\d+$/;
const PANE_ADDR_RE = /^pane:(%\d+)$/;
const DISPATCH_ADDR_RE = /^dispatch:([A-Za-z0-9._-]+)$/;
const RUN_ADDR_RE = /^run:([A-Za-z0-9._-]+)$/;
const SERVER_ADDR_RE = /^server:([a-z0-9][a-z0-9._-]{0,63})\/(pane:%\d+|dispatch:[A-Za-z0-9._-]+|run:[A-Za-z0-9._-]+)$/;
const GROUP_ADDR_RE = /^@([A-Za-z0-9._-]+)$/;

const INACTIVE_DISPATCH_STATES = new Set(['stopped', 'cancelled', 'exited']);
const WORKING_STATUSES = new Set(['working', 'agent_running', 'starting', 'monitoring']);
const ATTENTION_STATUSES = new Set(['permission', 'waiting_attention']);

export function isGroupAddress(addr) {
  return typeof addr === 'string' && addr.trim().startsWith('@');
}

export function normalizeAddress(raw) {
  if (typeof raw !== 'string') {
    throw new AppError(ErrorCode.VALIDATION_ERROR, 'Mailbox address must be a string');
  }
  const trimmed = raw.trim();
  if (!trimmed || /[\x00-\x1f\x7f\s]/.test(trimmed)) {
    throw new AppError(ErrorCode.VALIDATION_ERROR, `Invalid mailbox address: ${JSON.stringify(raw)}`);
  }
  if (PANE_RE.test(trimmed)) return `pane:${trimmed}`;
  if (PANE_ADDR_RE.test(trimmed)) return trimmed;
  if (DISPATCH_ADDR_RE.test(trimmed)) return trimmed;
  if (RUN_ADDR_RE.test(trimmed)) return trimmed;
  if (SERVER_ADDR_RE.test(trimmed)) return trimmed;
  if (GROUP_ADDR_RE.test(trimmed)) return trimmed.toLowerCase();
  throw new AppError(ErrorCode.VALIDATION_ERROR, `Unsupported mailbox address format: ${trimmed}`);
}

export function extractLocalPaneId(addr) {
  if (typeof addr !== 'string') return null;
  const trimmed = addr.trim();
  if (PANE_RE.test(trimmed)) return trimmed;
  const match = trimmed.match(PANE_ADDR_RE);
  return match ? match[1] : null;
}

export function parseServerAddress(addr) {
  if (typeof addr !== 'string') return null;
  const match = addr.trim().match(SERVER_ADDR_RE);
  if (!match) return null;
  return { serverId: match[1], localAddr: match[2] };
}

export function addressAliasesForPane(paneId) {
  if (typeof paneId !== 'string' || !PANE_RE.test(paneId.trim())) return [];
  const clean = paneId.trim();
  return [`pane:${clean}`];
}

function normalizeOptionalAddress(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    return normalizeAddress(raw);
  } catch {
    return '';
  }
}

function dispatchLiveStatus(dispatch, paneStatuses) {
  const paneState = dispatch.pane_id && paneStatuses ? paneStatuses[dispatch.pane_id] : null;
  if (paneState && paneState.status) return paneState.status;
  return dispatch.state || 'idle';
}

export function resolveRecipients({ to, fromAddr = '', dispatches = [], paneStatuses = {} } = {}) {
  if (typeof to !== 'string' || !to.trim()) {
    throw new AppError(ErrorCode.VALIDATION_ERROR, 'Recipient address (--to) is required');
  }
  const cleanTo = to.trim();
  const senderNorm = normalizeOptionalAddress(fromAddr);
  const senderPane = extractLocalPaneId(senderNorm);

  if (isGroupAddress(cleanTo)) {
    const token = cleanTo.toLowerCase();
    const reachable = (Array.isArray(dispatches) ? dispatches : []).filter((d) => {
      if (!d || INACTIVE_DISPATCH_STATES.has(d.state) || d.settled_at) return false;
      if (senderPane && d.pane_id === senderPane) return false;
      if (senderNorm && (`dispatch:${d.id}` === senderNorm)) return false;
      return true;
    });

    let matched;
    if (token === '@all') {
      matched = reachable;
    } else if (token === '@working') {
      matched = reachable.filter((d) => WORKING_STATUSES.has(dispatchLiveStatus(d, paneStatuses)));
    } else if (token === '@idle') {
      matched = reachable.filter((d) => {
        const st = dispatchLiveStatus(d, paneStatuses);
        return !WORKING_STATUSES.has(st) && !ATTENTION_STATUSES.has(st);
      });
    } else {
      const targetAgent = normalizeAgentType(token.slice(1)) || token.slice(1);
      matched = reachable.filter((d) => {
        const dAgent = normalizeAgentType(d.agent_type) || String(d.agent_type || '').toLowerCase();
        return dAgent === targetAgent;
      });
    }

    const addrs = [];
    const seen = new Set();
    for (const d of matched) {
      const target = d.pane_id ? `pane:${d.pane_id}` : `dispatch:${d.id}`;
      if (!seen.has(target)) {
        seen.add(target);
        addrs.push(target);
      }
    }
    return addrs;
  }

  // Allow addressing a worker directly by its dispatch name (e.g., "db-mig")
  if (!cleanTo.includes(':') && !cleanTo.startsWith('%')) {
    const list = Array.isArray(dispatches) ? dispatches : [];
    const match = list.find((d) => d && !d.settled_at && d.name === cleanTo)
      || list.find((d) => d && d.name === cleanTo)
      || list.find((d) => d && d.id === cleanTo);
    if (match) {
      return [match.pane_id ? `pane:${match.pane_id}` : `dispatch:${match.id}`];
    }
  }

  return [normalizeAddress(cleanTo)];
}

export function resolvePaneIdForAddress(addr, db) {
  const norm = normalizeOptionalAddress(addr);
  if (!norm) return null;
  const directPane = extractLocalPaneId(norm);
  if (directPane) return directPane;
  if (!db) return null;

  const dispatchMatch = norm.match(DISPATCH_ADDR_RE);
  if (dispatchMatch) {
    const row = db.prepare('SELECT pane_id FROM dispatches WHERE id = ?').get(dispatchMatch[1]);
    return row?.pane_id && PANE_RE.test(row.pane_id) ? row.pane_id : null;
  }

  const runMatch = norm.match(RUN_ADDR_RE);
  if (runMatch) {
    const row = db.prepare(`
      SELECT parent_pane_id FROM dispatches
      WHERE run_id = ? AND parent_pane_id != ''
      ORDER BY created_at DESC LIMIT 1
    `).get(runMatch[1]);
    if (row?.parent_pane_id && PANE_RE.test(row.parent_pane_id)) return row.parent_pane_id;
    const runRow = db.prepare('SELECT meta_json FROM runs WHERE id = ?').get(runMatch[1]);
    if (runRow?.meta_json) {
      try {
        const meta = JSON.parse(runRow.meta_json);
        const cand = meta.coordinatorPaneId || meta.parentPaneId || '';
        if (PANE_RE.test(cand)) return cand;
      } catch { /* ignore malformed meta_json */ }
    }
  }

  return null;
}

export function buildAliasAddressesForPane(paneId, db) {
  const cleanPane = extractLocalPaneId(String(paneId || ''));
  if (!cleanPane) return [];
  const set = new Set([`pane:${cleanPane}`]);
  if (!db) return [...set];

  const dispatches = db.prepare('SELECT id FROM dispatches WHERE pane_id = ?').all(cleanPane);
  for (const d of dispatches) {
    set.add(`dispatch:${d.id}`);
  }
  const parentDispatches = db.prepare('SELECT DISTINCT run_id FROM dispatches WHERE parent_pane_id = ? AND run_id != \'\'').all(cleanPane);
  for (const r of parentDispatches) {
    set.add(`run:${r.run_id}`);
  }
  return [...set];
}
