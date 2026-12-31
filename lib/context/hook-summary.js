// Change-triggered compact window/view context hints for Agent lifecycle hooks.

export const CONTEXT_INJECTION_EVENTS = new Set([
  'session_start',
  'user_prompt_submit',
  'pre_invocation',
]);

const PANE_ID_RE = /^%\d+$/;
const MAX_TRACKER_KEYS = 512;
const LEGACY_SPATIAL_MODES = new Set(['deck', 'ribbon', 'workplane']);

function normalizeViewMode(mode) {
  if (LEGACY_SPATIAL_MODES.has(mode)) return 'cockpit';
  return mode || 'tile';
}

function firstString(...values) {
  for (const val of values) {
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

function shortLabel(pane) {
  const raw = String(pane?.label || pane?.command || 'shell')
    .replace(/[\r\n\t\x00-\x1f\x7f]+/g, ' ')
    .trim();
  return raw.length > 20 ? `${raw.slice(0, 19)}…` : raw;
}

function neighborSignature(neighbors) {
  if (!neighbors || typeof neighbors !== 'object') return '';
  const dirs = ['left', 'right', 'above', 'below'];
  const parts = [];
  for (const dir of dirs) {
    const ids = Array.isArray(neighbors[dir]) ? neighbors[dir].map((p) => p?.id).filter(Boolean) : [];
    if (ids.length) parts.push(`${dir}:${ids.join(',')}`);
  }
  return parts.join(';');
}

/**
 * Checks whether an incoming hook payload is eligible for compact window context injection.
 * Skips mid-turn Antigravity PreInvocation calls (`invocationNum > 0`) and subagent child conversations.
 */
export function isContextInjectionEligible(payload) {
  if (!payload || typeof payload !== 'object') return false;
  const paneId = firstString(payload.paneId, payload.pane_id);
  if (!PANE_ID_RE.test(paneId)) return false;

  const event = firstString(payload.event, payload.hook_event_name, payload.hookEventName).toLowerCase();
  if (!CONTEXT_INJECTION_EVENTS.has(event)) return false;

  if (event === 'pre_invocation') {
    const inv = payload.invocationNum ?? payload.invocation_num;
    if (inv !== undefined && inv !== null && inv !== '' && Number(inv) > 0) {
      return false;
    }
  }

  const sessionId = firstString(
    payload.conversationId,
    payload.conversation_id,
    payload.sessionId,
    payload.session_id,
    payload.threadId,
    payload.thread_id,
  );
  const rootId = firstString(payload.rootConversationId, payload.root_conversation_id);
  const parentId = firstString(payload.parentConversationId, payload.parent_conversation_id);
  if (sessionId && ((rootId && rootId !== sessionId) || (parentId && parentId !== sessionId))) {
    return false;
  }

  return true;
}

/**
 * Formats a resolved `buildPaneContext` result into a 1-line compact context hint
 * plus a structural signature for change deduplication.
 */
export function formatWindowContextHint(context) {
  if (!context || !context.self || !context.window) {
    return { text: '', signature: '' };
  }
  const s = context.self;
  const w = context.window;
  const v = context.view || { mode: 'tile', source: 'default-tile', onStagePaneIds: [] };
  const panes = Array.isArray(w.panes) ? w.panes : [];
  const paneById = new Map(panes.map((p) => [p.id, p]));

  const winTitle = s.sessionName && w.name
    ? `${s.sessionName}/${w.name}`
    : (w.name || s.sessionName || w.id);
  const ownerSuffix = v.source === 'size-lease-owner' && v.ownerDevice ? `(${v.ownerDevice})` : '';
  const roleTag = s.groupId ? `${s.stageRole}:${s.groupId}` : (s.stageRole || 'on_stage');
  const onStageIds = Array.isArray(v.onStagePaneIds) ? v.onStagePaneIds : [];
  const viewMode = normalizeViewMode(v.mode);

  const parts = [
    `[Anymux] pane=${s.paneId}`,
    `win=${w.id}(${winTitle})`,
    `view=${viewMode}${ownerSuffix}`,
    `role=${roleTag}`,
    `vis=${s.visibility || 'focused'}`,
  ];

  if (onStageIds.length > 0 && (viewMode === 'cockpit' || viewMode === 'mobile')) {
    const shown = onStageIds.slice(0, 4).map((id) => {
      const p = paneById.get(id);
      return `${id}:${shortLabel(p)}`;
    });
    const more = onStageIds.length > 4 ? `|+${onStageIds.length - 4}` : '';
    parts.push(`stage=[${shown.join('|')}${more}]`);
  }

  const nSig = neighborSignature(context.neighbors);
  if (nSig) {
    parts.push(`neighbors={${nSig}}`);
  }
  const gSig = s.stageRole === 'offstage' ? neighborSignature(context.groupNeighbors) : '';
  if (gSig) {
    parts.push(`groupNeighbors={${gSig}}`);
  }

  const offCount = Array.isArray(context.offstagePanes) ? context.offstagePanes.length : 0;
  if (offCount > 0) {
    parts.push(`offstage=${offCount}`);
  }

  const signature = [
    w.id,
    viewMode,
    s.stageRole || 'on_stage',
    s.groupId || '',
    s.visibility || 'focused',
    onStageIds.join(','),
    nSig,
    gSig,
  ].join('|');

  return {
    text: `${parts.join(' ')} | run \`anymux context\` for full view`,
    signature,
  };
}

/**
 * Tracks the last injected window-context signature per `(paneId, conversationId)` so
 * hooks emit a compact summary on SessionStart and ONLY when view/group/visibility changes.
 */
export class WindowContextHintTracker {
  constructor({ maxEntries = MAX_TRACKER_KEYS } = {}) {
    this.maxEntries = maxEntries;
    this._lastByKey = new Map();
  }

  evaluate({ paneId, event = '', conversationId = '', context }) {
    const formatted = formatWindowContextHint(context);
    if (!formatted.text || !formatted.signature) {
      return { changed: false, text: null, signature: '' };
    }
    const key = `${paneId || context?.self?.paneId || ''}\0${conversationId || 'default'}`;
    const normEvent = String(event || '').toLowerCase();
    const prevSig = this._lastByKey.get(key);
    const shouldEmit = normEvent === 'session_start' || prevSig !== formatted.signature;

    // Refresh LRU order.
    this._lastByKey.delete(key);
    this._lastByKey.set(key, formatted.signature);
    while (this._lastByKey.size > this.maxEntries) {
      const oldest = this._lastByKey.keys().next().value;
      if (oldest === undefined) break;
      this._lastByKey.delete(oldest);
    }

    return {
      changed: shouldEmit,
      text: shouldEmit ? formatted.text : null,
      signature: formatted.signature,
    };
  }

  clear() {
    this._lastByKey.clear();
  }
}
