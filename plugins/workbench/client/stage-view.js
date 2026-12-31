// Spatial Stage View Engine: unified Workbench (tile + cockpit), Scheme 1 drag-drop, and 60fps WAAPI FLIP transitions.

import {
  actionTargetFor,
  actionVerbFor,
  buildPaneCardModel,
  cleanTerminalLines,
  isWaitingForChildWork,
  parseInteractivePromptMeta,
  resolveWorkerSummary,
} from './stage-card-model.js';
import {
  collectStagePaneIds,
  computeDropZone,
  resolveStageDropTarget,
  serializeStageGroup,
} from './stage-group.js';

export const STAGE_MODES = [
  ['tile', '平铺', '1'],
  ['cockpit', '驾驶舱', '2'],
];

export const STAGE_MODE_LABELS = {
  tile: '平铺',
  cockpit: '驾驶舱',
};

export const STAGE_MODE_ICONS = {
  tile: '<svg class="wb-mode-thumb" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M13.5 4.5v15M13.5 12H21"/></svg>',
  cockpit: '<svg class="wb-mode-thumb" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="12" height="15" rx="2.5"/><path d="M19.5 6v4.5M19.5 13.5V18"/></svg>',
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

function stageIcon(contents) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + contents + '</svg>';
}

export const STAGE_ACTION_ICONS = {
  addPane: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  splitRight: stageIcon('<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M12 4.5v15"/>'),
  splitBottom: stageIcon('<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M3 12h18"/>'),
  unstage: stageIcon('<path d="M11 20H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v6M13 14l8 7m-6 0h6v-6"/>'),
  dissolve: stageIcon('<path d="M16 4h4v4M20 4l-6 6M8 20H4v-4M4 20l6-6M15 15l5 5M4 4l5 5"/>'),
  close: stageIcon('<path d="M18 6 6 18M6 6l12 12"/>'),
  externalUrl: stageIcon('<path d="M14 3h7v7m0-7-9 9m8 1v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h6"/>'),
  defaultPane: stageIcon('<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="m7 9 3 3-3 3m6 0h4"/>'),
};

const STAGE_PANE_MIME = 'application/x-anymux-stage-pane';
const STAGE_PANE_PREFIX = 'stage-pane:';
const STAGE_TEAM_WORKER_MIME = 'application/x-anymux-team-worker';
const STAGE_TEAM_WORKER_PREFIX = 'stage-team-worker:';
const DOCK_TAB_MIME = 'application/x-anymux-tab';
const STATUS_RANK = {
  needs_you: 0,
  failed: 1,
  error: 1,
  working: 2,
  running: 2,
  monitoring: 3,
  unconfirmed: 4,
  interrupted: 5,
  done: 6,
  completed: 6,
  idle: 7,
};
const TIMED_STAGE_STATUSES = new Set(['working', 'needs_you', 'failed', 'monitoring', 'unconfirmed', 'interrupted', 'done']);
const ACTIVE_CHILD_STAGE_STATUSES = new Set(['working', 'monitoring', 'needs_you']);
const STAGE_SPINNER_PERIOD_MS = 850;
const STAGE_AURA_PERIOD_MS = 2200;
const STAGE_DONE_FRESH_MS = 30 * 60 * 1000;
const STAGE_SAFE_MENU_KEY_RE = /^(?:\x1b\[[AB])*\r$/;
const STAGE_RECOMMENDED_RE = /\s*(?:\(\s*recommended\s*\)|（\s*推荐\s*）|\[\s*recommended\s*\]|\[\s*推荐\s*\])\s*$/i;
const STAGE_TIMER_SVG = '<svg class="seam-wing-child-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8.5" r="5"/><path d="M8 5.8v2.9l2 1.2M6.2 2h3.6"/></svg>';
const STAGE_CMD_SVG = '<svg class="seam-wing-child-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4.5 5.5 3 2.5-3 2.5M9 10.5h3"/></svg>';
const STAGE_STAR_SVG = '<svg class="seam-wing-star" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1.6l1.95 4.02 4.43.62-3.22 3.1.78 4.41L8 11.64 4.06 13.75l.78-4.41-3.22-3.1 4.43-.62L8 1.6z"/></svg>';

function formatStageDurationCompact(ms, roundMode = 'round') {
  const val = Math.max(0, Number(ms) || 0);
  if (val < 60_000) return `${Math.max(1, Math.floor(val / 1000))}s`;
  if (val < 3_600_000) {
    const m = roundMode === 'floor' ? Math.max(1, Math.floor(val / 60_000)) : Math.max(1, Math.round(val / 60_000));
    return `${m}m`;
  }
  const totalMins = Math.floor(val / 60_000);
  const h = Math.floor(totalMins / 60);
  const rem = totalMins % 60;
  return rem > 0 && h < 10 ? `${h}h${rem}m` : `${h}h`;
}

function parseStageTimerMs(text) {
  if (typeof text !== 'string') return 0;
  const m = text.match(/(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|小时|m|min|mins|minute|minutes|分钟|分|s|sec|secs|second|seconds|秒)\b.*?(?:timer|countdown|remind|倒计时|定时)/i)
    || text.match(/(?:timer|countdown|remind|sleep|倒计时|定时)\s*[:：\-]?\s*(\d+(?:\.\d+)?)\s*(h|m|s|min|sec|小时|分钟|分|秒)?/i);
  if (!m) return 0;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const unit = String(m[2] || 's').toLowerCase();
  if (unit === 'h' || unit === 'hr' || unit === 'hrs' || unit === 'hour' || unit === 'hours' || unit === '小时') return Math.round(num * 3_600_000);
  if (unit === 'm' || unit === 'min' || unit === 'mins' || unit === 'minute' || unit === 'minutes' || unit === '分钟' || unit === '分') return Math.round(num * 60_000);
  return Math.round(num * 1000);
}

const STAGE_OPAQUE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAGE_OPAQUE_HEX_RE = /^(?:(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{6,15}|[0-9a-f]{16,40})$/i;
const STAGE_OPAQUE_SYNTHETIC_ID_RE = /^(?:sub-\d+-\d+|(?:sub|subagent|agent|task|worker|call|toolu)[-_](?:(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{6,15}|[0-9a-f]{16,40}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+-\d+))$/i;
const STAGE_SWARM_WORKER_WRAPPER_RE = /^swarm\s+worker\s*[(\uFF08]\s*(.+?)\s*[)\uFF09]$/i;
const STAGE_GENERIC_SUBAGENT_ROLE_RE = /^(?:worker|subagent|swarm\s+worker)$/i;
const STAGE_SUBAGENT_TOOL_VERBS = {
  edit: '编辑',
  edit_file: '编辑',
  replace_file_content: '编辑',
  multi_replace_file_content: '编辑',
  write: '写入',
  write_file: '写入',
  write_to_file: '写入',
  bash: '执行',
  run_command: '执行',
  terminal: '执行',
  read: '读取',
  read_file: '读取',
  view_file: '读取',
  search: '检索',
  grep: '检索',
  grep_search: '检索',
  rg: '检索',
  find: '检索',
  find_by_name: '检索',
  glob: '检索',
  search_web: '检索',
  run_workflow: '工作流',
  swarm: '协调团队',
  post_message: '汇报',
  send_message: '汇报',
  invoke_subagent: '派发子任务',
};
const STAGE_AGENT_DISPLAY_LABELS = {
  claude: 'Claude',
  'claude-code': 'Claude',
  codex: 'Codex',
  'codex-cli': 'Codex',
  antigravity: 'Antigravity',
  agy: 'Antigravity',
  gemini: 'Gemini',
  opencode: 'OpenCode',
  cursor: 'Cursor',
  qoder: 'Qoder CLI',
  aider: 'Aider',
  kimi: 'Kimi',
  'qwen-code': 'Qwen Code',
  qwen: 'Qwen Code',
};

function isOpaqueStageSubagentId(text) {
  if (typeof text !== 'string') return false;
  const s = text.trim();
  if (!s) return false;
  return STAGE_OPAQUE_UUID_RE.test(s) || STAGE_OPAQUE_HEX_RE.test(s) || STAGE_OPAQUE_SYNTHETIC_ID_RE.test(s);
}

function cleanStageSubagentName(raw) {
  if (typeof raw !== 'string') return '';
  let s = raw.trim();
  if (!s) return '';
  const wrapped = s.match(STAGE_SWARM_WORKER_WRAPPER_RE);
  if (wrapped) s = wrapped[1].trim();
  if (!s || isOpaqueStageSubagentId(s)) return '';
  return s;
}

function formatStageSubagentToolVerb(toolName) {
  if (typeof toolName !== 'string') return '';
  const clean = toolName.trim();
  if (!clean) return '';
  const norm = clean.toLowerCase().replace(/[\s-]+/g, '_');
  if (STAGE_SUBAGENT_TOOL_VERBS[norm]) return STAGE_SUBAGENT_TOOL_VERBS[norm];
  if (norm.startsWith('browser_') || norm === 'browser') return '浏览器';
  return clean;
}

function normalizeStageAgentKey(raw) {
  if (typeof raw !== 'string') return '';
  const norm = raw.trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (norm === 'agy' || norm === 'antigravity-cli') return 'antigravity';
  if (norm === 'claude-code' || norm === 'claudecode') return 'claude';
  if (norm === 'codex-cli' || norm === 'openai-codex') return 'codex';
  if (norm === 'gemini-cli') return 'gemini';
  return norm;
}

function resolveStageChildRows(win, model, maxRows = 2) {
  if (!model || typeof model !== 'object') return { rows: [], overflow: 0, total: 0 };
  if (typeof win?.AgentIcons?.formatChildRows === 'function') {
    return win.AgentIcons.formatChildRows(model, { maxRows });
  }
  const now = Date.now();
  const parentAgentNorm = normalizeStageAgentKey(model.agentType || '');
  const rows = [];
  const unnamedRows = [];
  for (const sub of (Array.isArray(model.subagents) ? model.subagents : [])) {
    if (!sub) continue;
    if (typeof sub === 'string') {
      const trimmed = sub.trim();
      if (!trimmed) continue;
      const cleanName = cleanStageSubagentName(trimmed);
      const strRow = { kind: 'subagent', status: 'working', name: cleanName, detail: '', timeText: '', expiresAt: 0 };
      if (!cleanName) unnamedRows.push(strRow);
      rows.push(strRow);
      continue;
    }
    if (typeof sub !== 'object') continue;
    const rawSt = String(sub.status || sub.state || 'working').trim().toLowerCase();
    if (rawSt === 'done' || rawSt === 'idle' || rawSt === 'ended' || rawSt === 'stopped' || rawSt === 'completed' || rawSt === 'agent_stopped') continue;
    const subStatus = normalizeStageStatus(rawSt);
    let name = cleanStageSubagentName(sub.name);
    if (!name) {
      const cleanedRole = cleanStageSubagentName(sub.role);
      if (cleanedRole && !STAGE_GENERIC_SUBAGENT_ROLE_RE.test(cleanedRole)) {
        name = cleanedRole;
      }
    }
    if (!name && typeof sub.label === 'string') {
      const rawLabel = sub.label.trim();
      if (rawLabel && !rawLabel.includes('\n') && !rawLabel.includes('\r')) {
        const cleanedLabel = cleanStageSubagentName(rawLabel);
        if (cleanedLabel && cleanedLabel.length <= 24) {
          name = cleanedLabel;
        }
      }
    }
    if (!name && typeof sub.agentType === 'string') {
      const rawSubAgent = sub.agentType.trim();
      const subAgentNorm = normalizeStageAgentKey(rawSubAgent);
      if (rawSubAgent && !isOpaqueStageSubagentId(rawSubAgent) && !STAGE_GENERIC_SUBAGENT_ROLE_RE.test(rawSubAgent) && subAgentNorm !== parentAgentNorm) {
        name = STAGE_AGENT_DISPLAY_LABELS[subAgentNorm] || rawSubAgent;
      }
    }
    let detail = '';
    const detailCandidates = [sub.toolDetail, sub.prompt, sub.lastMessage, sub.task, sub.label];
    for (const cand of detailCandidates) {
      if (typeof cand !== 'string') continue;
      const firstLine = cand.trim().split(/\r?\n/)[0]?.trim() || '';
      if (firstLine && !isOpaqueStageSubagentId(firstLine) && (!name || (firstLine !== name && cleanStageSubagentName(firstLine) !== name))) {
        detail = firstLine;
        break;
      }
    }
    if (!detail) {
      const toolVerb = formatStageSubagentToolVerb(sub.toolName);
      if (toolVerb && toolVerb !== name) detail = toolVerb;
    }
    if (!detail) {
      if (subStatus === 'needs_you') detail = '需确认';
      else if (subStatus === 'failed') detail = '异常';
      else if (subStatus === 'monitoring') detail = '监控中';
      else if (subStatus === 'unconfirmed') detail = '待确认';
    }
    const started = Number(sub.startedAt || 0) || 0;
    const timeText = started > 0 && now >= started + 1000 ? formatStageDurationCompact(now - started, 'floor') : '';
    const subRow = { kind: 'subagent', status: subStatus, name, detail, timeText, expiresAt: 0 };
    if (!name) unnamedRows.push(subRow);
    rows.push(subRow);
  }
  const anchorFallback = Number(model.stateStartedAt || model.startedAt || model.updatedAt || 0) || 0;
  for (const bg of (Array.isArray(model.backgroundCommands) ? model.backgroundCommands : [])) {
    if (!bg) continue;
    const label = typeof bg === 'string' ? bg.trim() : String(bg.label || bg.name || bg.command || bg.cmd || '').trim();
    if (!label) continue;
    const dur = (typeof bg === 'object' ? Number(bg.durationMs || 0) : 0) || parseStageTimerMs(label);
    const exp = typeof bg === 'object' ? Number(bg.expiresAt || 0) : 0;
    const anchor = (typeof bg === 'object' ? Number(bg.startedAt || bg.updatedAt || 0) : 0) || anchorFallback;
    const isTimer = exp > 0 || dur > 0 || /\b(?:timer|cron|countdown)\b|倒计时/i.test(label);
    let timeText = '';
    let detail = '';
    let expiresAt = exp;
    if (exp > 0) {
      timeText = exp > now ? `剩余 ${formatStageDurationCompact(exp - now)}` : '即将触发';
    } else if (dur > 0 && anchor > 0) {
      expiresAt = anchor + dur;
      timeText = expiresAt > now ? `剩余 ${formatStageDurationCompact(expiresAt - now)}` : '已到期';
    } else if (anchor > 0 && now > anchor + 1000) {
      timeText = `运行 ${formatStageDurationCompact(now - anchor, 'floor')}`;
    } else {
      detail = '后台运行';
    }
    rows.push({ kind: isTimer ? 'timer' : 'command', status: 'monitoring', name: label, detail, timeText, expiresAt });
  }
  const childRank = { needs_you: 0, permission: 0, failed: 1, working: 2, monitoring: 3, unconfirmed: 4 };
  rows.sort((a, b) => {
    const ra = childRank[a.status] ?? 5;
    const rb = childRank[b.status] ?? 5;
    if (ra !== rb) return ra - rb;
    if (a.kind !== b.kind) {
      if (a.kind === 'subagent') return -1;
      if (b.kind === 'subagent') return 1;
    }
    return 0;
  });
  if (unnamedRows.length > 0) {
    let unnamedIdx = 0;
    for (const item of rows) {
      if (item.kind === 'subagent' && !item.name) {
        unnamedIdx += 1;
        item.name = unnamedRows.length > 1 ? `子代理 ${unnamedIdx}` : '子代理';
        if (item.detail === item.name) item.detail = '';
      }
    }
  }
  return {
    rows: rows.slice(0, maxRows),
    overflow: Math.max(0, rows.length - maxRows),
    total: rows.length,
  };
}

function parseStageInteractivePrompt(win, rawPrompt, meta = {}) {
  if (typeof win?.AgentIcons?.parseInteractivePrompt === 'function') {
    return win.AgentIcons.parseInteractivePrompt(rawPrompt, meta);
  }
  if (!rawPrompt || typeof rawPrompt !== 'string') return null;
  const trimmed = rawPrompt.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return null;
  let parsed;
  try { parsed = JSON.parse(trimmed); } catch { return null; }
  if (!parsed || typeof parsed !== 'object') return null;
  const requiresTerminal = Boolean(parsed.requiresTerminal || String(meta.agentType || '').toLowerCase() === 'omp');
  if (Array.isArray(parsed.questions) && parsed.questions.length > 0) {
    const questions = parsed.questions.map((q) => {
      const qText = String(q?.question || q?.title || q?.prompt || q?.label || '').trim();
      const rawOpts = Array.isArray(q?.options) ? q.options : [];
      const options = rawOpts.map((opt, idx) => {
        const rawLabel = typeof opt === 'string' ? opt.trim() : String(opt?.label || opt?.title || opt?.text || '').trim();
        if (!rawLabel) return null;
        const recommended = Boolean((typeof opt === 'object' && (opt?.recommended || opt?.isRecommended)) || STAGE_RECOMMENDED_RE.test(rawLabel) || /^★/.test(rawLabel));
        const label = rawLabel.replace(/^★\s*/, '').replace(STAGE_RECOMMENDED_RE, '').trim() || rawLabel;
        return { index: idx, label, description: typeof opt === 'object' ? String(opt?.description || '').trim() : '', recommended };
      }).filter(Boolean);
      return qText ? { question: qText, multiSelect: Boolean(q?.multiSelect || q?.multi || q?.isMultiSelect), allowOther: q?.allowOther !== false, options } : null;
    }).filter(Boolean);
    if (questions.length) {
      return { kind: 'question', replyKind: 'question', structured: true, questions, summary: questions[0].question, requiresTerminal };
    }
  }
  if (typeof parsed.question === 'string' && parsed.question.trim()) {
    const rawOpts = Array.isArray(parsed.options) ? parsed.options : [];
    const options = rawOpts.map((opt, idx) => {
      const rawLabel = typeof opt === 'string' ? opt.trim() : String(opt?.label || opt?.title || opt?.text || '').trim();
      if (!rawLabel) return null;
      const recommended = Boolean((typeof opt === 'object' && (opt?.recommended || opt?.isRecommended)) || STAGE_RECOMMENDED_RE.test(rawLabel) || /^★/.test(rawLabel));
      const label = rawLabel.replace(/^★\s*/, '').replace(STAGE_RECOMMENDED_RE, '').trim() || rawLabel;
      return { index: idx, label, description: typeof opt === 'object' ? String(opt?.description || '').trim() : '', recommended };
    }).filter(Boolean);
    const qText = parsed.question.trim();
    return {
      kind: 'question',
      replyKind: 'question',
      structured: true,
      questions: [{ question: qText, multiSelect: Boolean(parsed.multiSelect || parsed.multi || parsed.isMultiSelect), allowOther: parsed.allowOther !== false, options }],
      summary: qText,
      requiresTerminal,
    };
  }
  if (parsed.approval && typeof parsed.approval === 'object') {
    return {
      kind: 'approval', replyKind: 'approval', structured: true,
      tool: String(parsed.approval.tool || meta.toolName || '').trim(),
      summary: String(parsed.approval.summary || '').trim(),
      requiresTerminal,
    };
  }
  if (parsed.folderTrust && typeof parsed.folderTrust === 'object') {
    const ft = parsed.folderTrust;
    const escBack = ft.escBack === true;
    let trustSend = null;
    if (Object.hasOwn(ft, 'trustSend') && ft.trustSend != null) {
      if (typeof ft.trustSend !== 'string' || !STAGE_SAFE_MENU_KEY_RE.test(ft.trustSend)) return null;
      trustSend = ft.trustSend;
    }
    const choices = [
      ...(trustSend ? [{ label: '信任目录', send: trustSend, primary: true, danger: false }] : []),
      { label: escBack ? '返回' : '退出', send: '\x1b', primary: false, danger: !escBack },
    ];
    return { kind: 'trust', replyKind: 'trust', structured: true, trustSend, escBack, choices, requiresTerminal: false };
  }
  if (parsed.startupMenu && typeof parsed.startupMenu === 'object' && Array.isArray(parsed.startupMenu.choices)) {
    const choices = [];
    for (const ch of parsed.startupMenu.choices.slice(0, 9)) {
      const label = typeof ch?.label === 'string' ? ch.label.trim() : '';
      const send = ch?.send;
      if (!label || typeof send !== 'string' || (send !== '\x1b' && !STAGE_SAFE_MENU_KEY_RE.test(send))) return null;
      choices.push({ label, send, primary: choices.length === 0 && send !== '\x1b', danger: send === '\x1b' });
    }
    return { kind: 'menu', replyKind: 'menu', structured: true, choices, requiresTerminal: choices.length === 0 };
  }
  if (parsed.interactive && typeof parsed.interactive === 'object') {
    const isPlan = /plan/i.test(String(parsed.interactive.tool || meta.toolName || ''));
    return { kind: isPlan ? 'plan' : 'approval', replyKind: 'approval', structured: true, isPlan, requiresTerminal };
  }
  return null;
}

function dispatchStageInteractiveReply(win, serverId, payload) {
  const sid = serverId || win?.Api?.activeServerId?.() || 'local';
  if (typeof win?.AgentStatus?.sendInteractiveReply === 'function') {
    return win.AgentStatus.sendInteractiveReply(sid, payload);
  }
  const workspace = win?.AppShell?.workspace?.(sid);
  const snap = win?.AgentStatus?.getSnapshot?.(sid);
  const body = { ...payload };
  if (!body.serverInstance) {
    const inst = snap?.serverInstance || workspace?.instanceId || '';
    if (inst) body.serverInstance = inst;
  }
  const cleanBody = {};
  for (const [k, v] of Object.entries(body)) {
    if (v !== undefined && v !== null && v !== '') cleanBody[k] = v;
  }
  const url = typeof win?.Api?.nodeUrl === 'function'
    ? win.Api.nodeUrl(sid, '/api/agent-events/interactive-reply')
    : '/api/agent-events/interactive-reply';
  const headers = {
    'Content-Type': 'application/json',
    ...(typeof win?.Auth?.headers === 'function' ? win.Auth.headers() : {}),
  };
  if (typeof win?.fetch !== 'function') {
    return Promise.resolve({ ok: false, status: 0, code: 'no_fetch', error: '无法发送请求' });
  }
  return win.fetch(url, { method: 'POST', headers, body: JSON.stringify(cleanBody) })
    .then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok !== false && data?.success !== false) {
        return { ok: true, status: res.status || 200, data };
      }
      const errMsg = data?.error || '';
      if (res.status === 409) {
        win?.AppShell?.toast?.(errMsg || '该提示已过期或已处理，已刷新状态');
        win?.AgentStatus?.fetch?.(sid);
        return { ok: false, status: 409, code: data?.code || 'stale_prompt', error: errMsg };
      }
      if (res.status === 422) {
        const msg = errMsg
          ? (errMsg.includes('跳转') ? errMsg : `${errMsg}，请点击「跳转终端」`)
          : '该 Agent 需在终端中直接回答，请点击「跳转终端」';
        win?.AppShell?.toast?.(msg);
        win?.AgentStatus?.fetch?.(sid);
        return { ok: false, status: 422, code: data?.code || 'terminal_required', error: errMsg, requiresTerminal: true };
      }
      win?.AppShell?.toast?.(errMsg || '发送回复失败，请重试');
      return { ok: false, status: res.status || 500, code: data?.code || 'error', error: errMsg };
    })
    .catch((err) => {
      const msg = err?.message ? `发送失败：${err.message}` : '发送失败';
      win?.AppShell?.toast?.(msg);
      return { ok: false, status: 0, code: 'network_error', error: msg };
    });
}

function openStageHoverDetailCard(win, anchorEl, { serverId = '', paneId = '' } = {}) {
  if (!paneId || typeof win?.AppShell?.showAgentHoverCard !== 'function') return false;
  const anchor = anchorEl?.closest?.('.seam-wing-card') || anchorEl;
  if (!anchor) return false;
  try {
    return Boolean(win.AppShell.showAgentHoverCard(anchor, {
      serverId: serverId || anchor.dataset?.serverId || '',
      paneId,
    }));
  } catch {
    return false;
  }
}

function createStageChildStrip(doc, win, model, maxRows = 2, opts = {}) {
  const formatted = resolveStageChildRows(win, model, maxRows);
  if (!formatted?.rows?.length) return null;
  const box = doc.createElement('div');
  box.className = 'seam-wing-children';
  box.setAttribute('role', 'list');
  box.setAttribute('aria-label', '子任务与后台任务');
  for (const row of formatted.rows) {
    const item = doc.createElement('div');
    item.className = `seam-wing-child is-kind-${row.kind} is-${row.status || 'working'}`;
    item.setAttribute('role', 'listitem');
    item.title = [row.name, row.detail, row.timeText].filter(Boolean).join(' · ');
    const ico = doc.createElement('span');
    ico.className = row.kind === 'timer'
      ? 'seam-wing-child-ico is-timer'
      : (row.kind === 'command' ? 'seam-wing-child-ico is-cmd' : `seam-wing-child-ico is-dot is-${row.status || 'working'}`);
    ico.setAttribute('aria-hidden', 'true');
    if (row.kind === 'timer') ico.innerHTML = STAGE_TIMER_SVG;
    else if (row.kind === 'command') ico.innerHTML = STAGE_CMD_SVG;
    const name = doc.createElement('span');
    name.className = 'seam-wing-child-name';
    name.textContent = row.name;
    item.append(ico, name);
    if (row.detail) {
      const detail = doc.createElement('span');
      detail.className = 'seam-wing-child-detail';
      detail.textContent = '· ' + row.detail;
      item.append(detail);
    }
    if (row.timeText) {
      const time = doc.createElement('span');
      time.className = 'seam-wing-child-time agent-child-time';
      if (row.expiresAt > 0) time.dataset.expiresAt = String(row.expiresAt);
      time.textContent = row.timeText;
      item.append(time);
    }
    box.append(item);
  }
  if (formatted.overflow > 0) {
    const paneId = opts.paneId || model?.paneId || '';
    const serverId = opts.serverId || model?.serverId || '';
    const canOpenHover = Boolean(paneId);
    const more = doc.createElement(canOpenHover ? 'button' : 'span');
    more.className = 'seam-wing-child-more' + (canOpenHover ? ' is-interactive' : '');
    more.textContent = `+${formatted.overflow}`;
    if (canOpenHover) {
      more.type = 'button';
      more.title = '查看全部子任务';
      more.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openStageHoverDetailCard(win, opts.anchorCard || box, { serverId, paneId });
      });
    }
    box.append(more);
  }
  return box;
}

function appendPaneInteractiveActions(doc, parent, {
  paneId,
  serverId = '',
  interactivePrompt = '',
  interactiveKind = '',
  agentType = '',
  toolName = '',
  reason = '',
  asyncAttention = false,
  updatedAt = 0,
  stateStartedAt = 0,
  anchorCard = null,
  onJump = null,
} = {}) {
  if (!paneId) return null;
  const win = doc.defaultView;
  const hoverAnchor = anchorCard || parent?.closest?.('.seam-wing-card') || parent;
  const parsed = parseStageInteractivePrompt(win, interactivePrompt, {
    agentType,
    toolName,
    interactiveKind,
    reason,
    asyncAttention,
  });
  const actions = doc.createElement('div');
  actions.className = 'seam-wing-actions is-interactive';
  actions.addEventListener('click', (event) => event.stopPropagation());

  let busy = false;
  const setDisabled = (flag) => {
    busy = flag;
    actions.querySelectorAll('button').forEach((b) => { b.disabled = flag; });
  };
  const showJumpFallback = () => {
    if (actions.querySelector('.seam-wing-jump-btn') || typeof onJump !== 'function') return;
    const jump = doc.createElement('button');
    jump.type = 'button';
    jump.className = 'am-btn is-primary seam-wing-jump-btn';
    jump.textContent = '跳转终端';
    jump.addEventListener('click', (ev) => {
      ev.stopPropagation();
      onJump();
    });
    actions.append(jump);
  };
  const openHoverOrJump = () => {
    if (!openStageHoverDetailCard(win, hoverAnchor, { serverId, paneId })) {
      onJump?.();
    }
  };
  const send = (extra) => {
    if (busy) return;
    setDisabled(true);
    dispatchStageInteractiveReply(win, serverId, {
      paneId,
      baselineUpdatedAt: updatedAt || undefined,
      baselineStateStartedAt: stateStartedAt || undefined,
      ...extra,
    }).then((res) => {
      if (!actions.isConnected) return;
      if (res?.ok) return;
      setDisabled(false);
      if (res?.requiresTerminal) showJumpFallback();
    });
  };

  if (parsed?.requiresTerminal) {
    showJumpFallback();
    if (actions.childNodes.length) parent.append(actions);
    return actions;
  }

  if (parsed?.kind === 'question' && Array.isArray(parsed.questions) && parsed.questions.length > 0) {
    actions.classList.add('is-question-choices');
    const draft = { step: 0, selections: [] };
    const renderStep = () => {
      actions.replaceChildren();
      const total = parsed.questions.length;
      const step = Math.max(0, Math.min(draft.step, total - 1));
      const q = parsed.questions[step];
      const sel = draft.selections[step] || (draft.selections[step] = { indices: [] });
      if (total > 1) {
        const metaRow = doc.createElement('div');
        metaRow.className = 'seam-wing-q-step';
        metaRow.textContent = `${step + 1}/${total} ${q.question}`;
        actions.append(metaRow);
      }
      const visibleOpts = (q.options || []).slice(0, 3);
      const overflowOpts = Math.max(0, (q.options || []).length - visibleOpts.length);
      visibleOpts.forEach((opt) => {
        const picked = sel.indices.includes(opt.index);
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'am-btn seam-wing-opt'
          + (opt.recommended ? ' is-recommended' : '')
          + (picked ? ' is-primary' : '');
        btn.dataset.optIndex = String(opt.index);
        if (opt.recommended) {
          const star = doc.createElement('span');
          star.className = 'seam-wing-star-wrap';
          star.innerHTML = STAGE_STAR_SVG;
          btn.append(star);
        }
        const lbl = doc.createElement('span');
        lbl.className = 'seam-wing-opt-label';
        lbl.textContent = opt.label;
        btn.append(lbl);
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (busy) return;
          if (q.multiSelect) {
            const idx = sel.indices.indexOf(opt.index);
            if (idx >= 0) sel.indices.splice(idx, 1);
            else sel.indices.push(opt.index);
            sel.indices.sort((a, b) => a - b);
            renderStep();
            return;
          }
          draft.selections[step] = { indices: [opt.index] };
          if (step < total - 1) {
            draft.step = step + 1;
            renderStep();
            return;
          }
          const selections = parsed.questions.map((_q, qi) => ({
            indices: Array.isArray(draft.selections[qi]?.indices) ? draft.selections[qi].indices : [],
          }));
          send({ kind: 'question', selections });
        });
        actions.append(btn);
      });
      const showConfirm = Boolean(q.multiSelect);
      const showMore = overflowOpts > 0;
      const showCustom = q.allowOther !== false;
      if (showConfirm || showMore || showCustom) {
        const footer = doc.createElement('div');
        footer.className = 'seam-wing-opt-footer';
        if (showConfirm) {
          const confirmBtn = doc.createElement('button');
          confirmBtn.type = 'button';
          confirmBtn.className = 'am-btn is-primary seam-wing-multi-submit';
          confirmBtn.textContent = step < total - 1 ? '下一步' : '确认';
          confirmBtn.disabled = sel.indices.length === 0;
          confirmBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            if (busy || sel.indices.length === 0) return;
            if (step < total - 1) {
              draft.step = step + 1;
              renderStep();
              return;
            }
            const selections = parsed.questions.map((_q, qi) => ({
              indices: Array.isArray(draft.selections[qi]?.indices) ? draft.selections[qi].indices : [],
            }));
            send({ kind: 'question', selections });
          });
          footer.append(confirmBtn);
        }
        if (showMore) {
          const moreBtn = doc.createElement('button');
          moreBtn.type = 'button';
          moreBtn.className = 'am-btn seam-wing-opt-more';
          moreBtn.textContent = `+${overflowOpts}`;
          moreBtn.title = '查看全部选项';
          moreBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            openHoverOrJump();
          });
          footer.append(moreBtn);
        }
        if (showCustom) {
          const customBtn = doc.createElement('button');
          customBtn.type = 'button';
          customBtn.className = 'am-btn seam-wing-opt-custom';
          customBtn.textContent = '自定义';
          customBtn.title = '查看详情并输入自定义回复';
          customBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            openHoverOrJump();
          });
          footer.append(customBtn);
        }
        actions.append(footer);
      }
    };
    renderStep();
    parent.append(actions);
    return actions;
  }

  if ((parsed?.kind === 'trust' || parsed?.kind === 'menu') && Array.isArray(parsed.choices) && parsed.choices.length > 0) {
    parsed.choices.slice(0, 3).forEach((ch) => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'am-btn' + (ch.primary ? ' is-primary' : '') + (ch.danger ? ' is-deny' : '');
      btn.dataset.choiceSend = ch.send;
      btn.textContent = ch.label;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        send({ kind: parsed.replyKind || parsed.kind, choiceSend: ch.send });
      });
      actions.append(btn);
    });
    parent.append(actions);
    return actions;
  }

  const allowBtn = doc.createElement('button');
  allowBtn.type = 'button';
  allowBtn.className = 'am-btn is-primary';
  allowBtn.dataset.decision = 'allow';
  allowBtn.textContent = '允许';
  allowBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    send({ kind: 'approval', decision: 'allow' });
  });
  const denyBtn = doc.createElement('button');
  denyBtn.type = 'button';
  denyBtn.className = 'am-btn is-deny';
  denyBtn.dataset.decision = 'deny';
  denyBtn.textContent = '拒绝';
  denyBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    send({ kind: 'approval', decision: 'deny' });
  });
  actions.append(allowBtn, denyBtn);
  parent.append(actions);
  return actions;
}

export function normalizeStageStatus(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (
    s === 'needs_you' || s === 'needs-you' || s === 'permission'
    || s === 'waiting' || s === 'waiting_attention' || s === 'attention'
    || s === 'approval' || s === 'question' || s === 'plan'
  ) return 'needs_you';
  if (s === 'failed' || s === 'error') return 'failed';
  if (s === 'working' || s === 'running' || s === 'busy' || s === 'agent_running' || s === 'starting') return 'working';
  if (s === 'monitoring') return 'monitoring';
  if (s === 'unconfirmed') return 'unconfirmed';
  if (s === 'interrupted' || s === 'cancelled' || s === 'canceled' || s === 'aborted') return 'interrupted';
  if (s === 'done' || s === 'completed' || s === 'agent_stopped') return 'done';
  return 'idle';
}

export function resolvePaneStatus(global, serverId, paneId, fallbackMeta = null) {
  const info = global?.AgentStatus?.getPane?.(serverId, paneId)
    || (fallbackMeta ? global?.AgentIcons?.detectFromPane?.(fallbackMeta) : null);
  return normalizeStageStatus(info?.status);
}

export function sortBackgroundEntries(entries, getStatus) {
  return [...entries].sort((a, b) => {
    const sa = STATUS_RANK[normalizeStageStatus(getStatus(a))] ?? STATUS_RANK.idle;
    const sb = STATUS_RANK[normalizeStageStatus(getStatus(b))] ?? STATUS_RANK.idle;
    if (sa !== sb) return sa - sb;
    const ia = Number.isInteger(a.meta?.index) ? a.meta.index : 0;
    const ib = Number.isInteger(b.meta?.index) ? b.meta.index : 0;
    return ia - ib;
  });
}

export function extractPaneTail(entry, maxLines = 3) {
  const lines = [];
  const buf = entry?.term?.buffer?.active;
  if (buf && typeof buf.getLine === 'function' && Number.isInteger(buf.length)) {
    for (let i = Math.max(0, buf.length - 40); i < buf.length; i += 1) {
      lines.push(buf.getLine(i)?.translateToString?.(true));
    }
  }
  const cleaned = cleanTerminalLines(lines, maxLines);
  if (cleaned.length) return cleaned.join('\n');
  const { title, command, cwd } = entry?.meta || {};
  return cleanTerminalLines([title === command ? null : title, command, cwd], maxLines).join('\n');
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
      const role = el.dataset.flipRole || '';
      const flipId = el.dataset.flipId;
      const rectInfo = {
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height,
        role,
      };
      if (role) map.set(role + ':' + flipId, rectInfo);
      if (!map.has(flipId) || (role !== 'wing' && map.get(flipId).role === 'wing')) {
        map.set(flipId, rectInfo);
      }
    }
  });
  root.querySelectorAll('.seam-wing-group-wrap[data-flip-role]').forEach((card) => {
    const r = card.getBoundingClientRect?.();
    if (!r || r.width <= 0 || r.height <= 0) return;
    const role = card.dataset.flipRole || '';
    const rectInfo = {
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
      role,
    };
    card.querySelectorAll('[data-pane-id]').forEach((member) => {
      const pid = member.dataset.paneId;
      if (!pid) return;
      const flipKey = 'seam-pane-' + pid;
      if (role && !map.has(role + ':' + flipKey)) {
        map.set(role + ':' + flipKey, rectInfo);
      }
      if (!map.has(flipKey) || (role !== 'wing' && map.get(flipKey).role === 'wing')) {
        map.set(flipKey, rectInfo);
      }
    });
  });
  return map;
}

export function flushStageGhosts(root) {
  if (!root) return;
  root.querySelectorAll?.('.seam-stage-ghost').forEach((g) => {
    g.getAnimations?.().forEach((a) => {
      a._anymuxSuperseded = true;
      a.cancel();
    });
    if (typeof g._flushGhost === 'function') g._flushGhost();
    else g.remove();
  });
}

export function flushActiveFlipAnimations(root, { keepTransitioning = false } = {}) {
  if (!root) return;
  if (typeof root._flipResumeCancel === 'function') {
    const cancelResume = root._flipResumeCancel;
    root._flipResumeCancel = null;
    cancelResume();
  }
  if (!keepTransitioning) {
    root.classList?.remove('is-stage-transitioning');
  }
  root.querySelectorAll?.('[data-flip-id], .seam-split.is-stage-entering').forEach((el) => {
    el.getAnimations?.().forEach((a) => {
      a._anymuxSuperseded = true;
      a.cancel();
    });
    if (el.classList?.contains('is-stage-entering')) {
      el.classList.remove('is-stage-entering');
      if (Object.hasOwn(el, '_flipPrevZ')) {
        el.style.zIndex = el._flipPrevZ ?? '';
        delete el._flipPrevZ;
      } else if (el.style.zIndex === '30' || el.style.zIndex === '40') {
        el.style.zIndex = '';
      }
    }
  });
}

export function captureOutgoingStageGhost(root, { reducedMotion = false, nativeMode = false, nativeTransitions = false, getPaneLines = null, preserveRealStage = false } = {}) {
  if (!root || reducedMotion || (nativeMode && !nativeTransitions)) return null;
  const stageEl = root.querySelector?.('.seam-cockpit-stage');
  if (!stageEl) return null;
  const r = stageEl.getBoundingClientRect?.();
  if (!r || r.width <= 0 || r.height <= 0) return null;
  const realStageNodes = (!nativeMode && preserveRealStage)
    ? [...stageEl.children].filter((c) => !c.classList?.contains('seam-stage-ghost'))
    : [];
  const stagePanes = [...stageEl.querySelectorAll('.seam-pane[data-pane-id]')].filter((e) => !e.closest?.('.seam-stage-ghost'));
  const stagePaneIds = stagePanes.map((e) => e.dataset.paneId).filter(Boolean);
  if (!stagePaneIds.length) return null;

  const stagePaneRects = new Map();
  for (const paneEl of stagePanes) {
    const pid = paneEl.dataset.paneId;
    if (!pid) continue;
    const pr = paneEl.getBoundingClientRect?.();
    const ph = paneEl.querySelector?.('.seam-native-terminal');
    const phr = ph?.getBoundingClientRect?.();
    if (pr && pr.width > 0 && pr.height > 0) {
      stagePaneRects.set(pid, {
        left: pr.left,
        top: pr.top,
        width: pr.width,
        height: pr.height,
        placeholderRect: phr && phr.width > 0 && phr.height > 0
          ? { left: phr.left, top: phr.top, width: phr.width, height: phr.height }
          : null,
      });
    }
  }

  const doc = root.ownerDocument;
  const primaryPane = stagePanes.find((e) => e.classList?.contains('is-active')) || stagePanes[0];
  const primaryPaneId = primaryPane?.dataset?.paneId || stagePaneIds[0];
  const ghostEl = doc.createElement('div');
  ghostEl.className = 'seam-stage-ghost' + (nativeMode && nativeTransitions ? ' is-native-chrome' : '');
  ghostEl.setAttribute('aria-hidden', 'true');
  let fallbackBuilt = false;
  const buildFallbackGhost = () => {
    if (fallbackBuilt) return;
    fallbackBuilt = true;
    const ghostPane = doc.createElement('div');
    ghostPane.className = 'seam-stage-ghost-pane';
    const rail = primaryPane?.querySelector?.('.seam-rail');
    if (rail) {
      const clonedRail = rail.cloneNode(true);
      clonedRail.removeAttribute?.('id');
      clonedRail.querySelectorAll?.('[id]').forEach((node) => node.removeAttribute('id'));
      ghostPane.append(clonedRail);
    }
    if (!nativeMode && typeof getPaneLines === 'function') {
      const text = getPaneLines(primaryPaneId, 40);
      if (text) {
        const pre = doc.createElement('pre');
        pre.className = 'seam-stage-ghost-body';
        pre.textContent = text;
        ghostPane.append(pre);
      }
    }
    ghostEl.append(ghostPane);
  };
  const willPreserveRealStage = !nativeMode && preserveRealStage && realStageNodes.length > 0;
  if (!willPreserveRealStage) {
    buildFallbackGhost();
  }

  return {
    ghostEl,
    mode: 'cockpit',
    stagePaneIds,
    primaryPaneId,
    rect: { left: r.left, top: r.top, width: r.width, height: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 },
    stagePaneRects,
    realStageNodes,
    buildFallbackGhost,
  };
}

function clampVal(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

const STAGE_EASING = 'cubic-bezier(0.32, 0.72, 0, 1)';

function isWebKitEngine(win) {
  if (!win) return false;
  if (win.webkit?.messageHandlers) return true;
  const ua = String(win.navigator?.userAgent || '');
  return /AppleWebKit\//i.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Android/i.test(ua);
}

function resolveStageRoleVector(root, stageEl, prev, next, { nativeMode = false } = {}) {
  const cxDiff = prev
    ? (prev.left + prev.width / 2) - (next.left + next.width / 2)
    : (root.querySelector?.('.seam-cockpit-layout.wing-left') ? -560 : 560);
  const cyDiff = prev
    ? (prev.top + prev.height / 2) - (next.top + next.height / 2)
    : 64;

  if (prev?.role === 'wing' || (!prev && stageEl?.classList?.contains('seam-cockpit-stage'))) {
    return {
      tx: nativeMode ? clampVal(cxDiff * 0.34, -220, 220) : clampVal(cxDiff * 0.24, -180, 180),
      ty: nativeMode ? clampVal(cyDiff * 0.42, -160, 160) : clampVal(cyDiff * 0.18, -72, 72),
      scale: nativeMode ? 0.86 : 0.93,
      opacity: nativeMode ? 0.15 : 0.55,
      tilt: 0,
      duration: nativeMode ? 340 : 240,
      kind: 'wing',
    };
  }
  if (prev?.role === 'deck-back') {
    return {
      tx: 0,
      ty: prev ? clampVal(prev.top - next.top, -100, -48) : -72,
      scale: 0.92,
      opacity: 0.55,
      tilt: 0,
      duration: nativeMode ? 340 : 240,
      kind: 'deck-back',
    };
  }
  if (prev?.role === 'sheet') {
    return {
      tx: clampVal(cxDiff * 0.35, -130, 130),
      ty: clampVal(cyDiff * 0.35, -90, 90),
      scale: 0.86,
      opacity: 0.55,
      tilt: 0,
      duration: 220,
      kind: 'sheet',
    };
  }
  return {
    tx: clampVal(cxDiff * 0.25, -80, 80),
    ty: clampVal(cyDiff * 0.25, -50, 50),
    scale: 0.94,
    opacity: 0.4,
    tilt: 0,
    duration: 200,
    kind: 'other',
  };
}

function resolveOutgoingStageVector(root, stageEl, outgoingGhost, { nativeMode = false } = {}) {
  const destEl = outgoingGhost.primaryPaneId
    ? (root.querySelector?.('.seam-cockpit-wing [data-flip-id="seam-pane-' + outgoingGhost.primaryPaneId + '"], .seam-cockpit-wing [data-pane-id="' + outgoingGhost.primaryPaneId + '"]')
      || [...(root.querySelectorAll?.('[data-flip-id="seam-pane-' + outgoingGhost.primaryPaneId + '"]') || [])].find((n) => !n.closest?.('.seam-stage-ghost')))
    : null;
  const dr = destEl?.getBoundingClientRect?.();
  const sr = outgoingGhost.rect;
  const dirX = dr && dr.width > 0
    ? (Math.sign((dr.left + dr.width / 2) - sr.cx) || 1)
    : (root.querySelector?.('.seam-cockpit-layout.wing-left') ? -1 : 1);
  const dirY = dr && dr.height > 0
    ? clampVal(((dr.top + dr.height / 2) - sr.cy) * 0.28, -72, 72)
    : 0;
  return {
    tx: dirX * (nativeMode ? 130 : 120),
    ty: dirY,
    scale: nativeMode ? 0.88 : 0.94,
    opacity: 0,
    tilt: 0,
    duration: nativeMode ? 300 : 200,
    isDeck: false,
  };
}

export function computeNativeStageTransition(root, beforeMap, { reducedMotion = false, nativeTransitions = false, outgoingGhost = null } = {}) {
  if (!root || reducedMotion || !nativeTransitions || !beforeMap || !beforeMap.size) return null;
  const stageEl = root.querySelector?.('.seam-cockpit-stage');
  if (!stageEl) return null;
  const stageRect = stageEl.getBoundingClientRect?.();
  if (!stageRect || stageRect.width <= 0 || stageRect.height <= 0) return null;

  const prevStageIds = new Set(outgoingGhost?.stagePaneIds || []);
  const stagePanes = [...stageEl.querySelectorAll('.seam-pane[data-pane-id]')];
  const nextStageIds = new Set(stagePanes.map((e) => e.dataset.paneId).filter(Boolean));
  const incoming = [];
  for (const el of stagePanes) {
    const paneId = el.dataset.paneId;
    const role = el.dataset.flipRole || '';
    if (!paneId) continue;
    const next = el.getBoundingClientRect?.();
    if (!next || next.width <= 0 || next.height <= 0) continue;
    const prev = beforeMap.get(el.dataset.flipId || ('seam-pane-' + paneId));
    const enteredStage = outgoingGhost ? !prevStageIds.has(paneId) : Boolean(prev && prev.role !== role);
    if (!enteredStage && (!prev || prev.role === role)) continue;
    const vec = resolveStageRoleVector(root, stageEl, prev, next, { nativeMode: true });
    const ph = el.querySelector?.('.seam-native-terminal')?.getBoundingClientRect?.();
    const box = ph && ph.width > 0 && ph.height > 0 ? ph : next;
    incoming.push({
      paneId,
      dx: vec.tx,
      dy: vec.ty,
      scale: vec.scale,
      opacity: vec.opacity,
      pivotX: (next.left + next.width / 2) - box.left,
      pivotY: (next.top + next.height / 2) - box.top,
    });
  }

  const outgoing = [];
  if (outgoingGhost && nextStageIds.size > 0) {
    const outVec = resolveOutgoingStageVector(root, stageEl, outgoingGhost, { nativeMode: true });
    for (const paneId of outgoingGhost.stagePaneIds) {
      if (nextStageIds.has(paneId)) continue;
      const paneInfo = outgoingGhost.stagePaneRects?.get?.(paneId);
      const base = paneInfo || outgoingGhost.rect;
      const ph = paneInfo?.placeholderRect || base;
      outgoing.push({
        paneId,
        dx: outVec.tx,
        dy: outVec.ty,
        scale: outVec.scale,
        opacity: outVec.opacity,
        pivotX: (base.left + base.width / 2) - ph.left,
        pivotY: (base.top + base.height / 2) - ph.top,
      });
    }
  }

  if (!incoming.length && !outgoing.length) return null;
  return {
    durationMs: 340,
    stageClip: { x: stageRect.left, y: stageRect.top, width: stageRect.width, height: stageRect.height },
    incoming,
    outgoing,
  };
}

export function playFlip(root, beforeMap, { reducedMotion = false, activePaneId = null, nativeMode = false, nativeTransitions = false, outgoingGhost = null, onDone = null, onOutgoingDone = null } = {}) {
  if (!root) {
    onOutgoingDone?.();
    onDone?.();
    return;
  }
  const flipGen = (root._flipGen = (root._flipGen || 0) + 1);
  if (typeof root._flipResumeCancel === 'function') {
    const cancelResume = root._flipResumeCancel;
    root._flipResumeCancel = null;
    cancelResume();
  }
  flushStageGhosts(root);
  if (!beforeMap || !beforeMap.size || reducedMotion) {
    root.classList?.remove('is-stage-transitioning');
    onOutgoingDone?.();
    onDone?.();
    return;
  }
  const win = root.ownerDocument?.defaultView;
  const skipNativeDom = nativeMode && !nativeTransitions;
  // WebKit stamps WAAPI startTime before finishing the initial WebGL layer commit (20-40ms on 6K),
  // swallowing the steepest 50-75% of STAGE_EASING so the pane appears to flash/snap in.
  // Hold the batch at currentTime=0 for two rAFs on WebKit stage swaps so the clock starts after commit.
  const holdForWebKitCommit = Boolean(
    !skipNativeDom
    && outgoingGhost
    && isWebKitEngine(win)
    && !win?.document?.hidden
    && typeof win?.requestAnimationFrame === 'function',
  );
  const heldAnims = holdForWebKitCommit ? [] : null;
  let pendingAnims = 0;
  let doneCalled = false;
  let outgoingHandled = false;
  const finishOne = () => {
    pendingAnims -= 1;
    if (pendingAnims <= 0 && !doneCalled) {
      doneCalled = true;
      if (root._flipGen === flipGen) {
        if (typeof root._flipResumeCancel === 'function') {
          const cancelResume = root._flipResumeCancel;
          root._flipResumeCancel = null;
          cancelResume();
        }
        root.classList?.remove('is-stage-transitioning');
        onDone?.();
      }
    }
  };
  const trackAnim = (anim, extraCleanup = null) => {
    if (!anim) {
      extraCleanup?.();
      return;
    }
    pendingAnims += 1;
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      if (!anim._anymuxSuperseded && root._flipGen === flipGen) {
        extraCleanup?.();
      }
      finishOne();
    };
    anim.onfinish = settle;
    anim.oncancel = settle;
    if (heldAnims && typeof anim.pause === 'function' && typeof anim.play === 'function') {
      try {
        anim.pause();
        heldAnims.push(anim);
      } catch { /* ignore */ }
    }
  };

  const stageEl = root.querySelector?.('.seam-cockpit-stage');
  const hasGhostPlan = Boolean(!skipNativeDom && outgoingGhost?.ghostEl && stageEl);
  let ghostNewStageIds = null;
  let ghostDisjoint = false;
  let ghostStageSplit = null;
  if (hasGhostPlan) {
    ghostNewStageIds = [...stageEl.querySelectorAll('.seam-pane[data-pane-id]')]
      .filter((e) => !e.closest?.('.seam-stage-ghost'))
      .map((e) => e.dataset.paneId)
      .filter(Boolean);
    if (ghostNewStageIds.length && ghostNewStageIds.join(',') !== outgoingGhost.stagePaneIds.join(',')) {
      ghostDisjoint = outgoingGhost.stagePaneIds.every((id) => !ghostNewStageIds.includes(id));
      ghostStageSplit = (ghostDisjoint && ghostNewStageIds.length > 1)
        ? [...stageEl.children].find((c) => !c.classList?.contains('seam-stage-ghost') && c.classList?.contains('seam-split'))
        : null;
    } else {
      ghostNewStageIds = null;
    }
  }
  const animatedStageSplit = (ghostStageSplit && typeof ghostStageSplit.animate === 'function') ? ghostStageSplit : null;

  const candidates = [];
  root.querySelectorAll('[data-flip-id]').forEach((el) => {
    if (el.closest?.('.seam-stage-ghost')) return;
    if (animatedStageSplit && animatedStageSplit.contains(el)) return;
    if (typeof el.animate !== 'function') return;
    const role = el.dataset.flipRole || '';
    if (skipNativeDom && (role === 'main' || role === 'stage' || role === 'tile' || role === 'ribbon' || el.querySelector?.('.seam-native-terminal'))) {
      return;
    }
    candidates.push({ el, role });
  });

  // Batch animation cancellations before any geometry reads so layout invalidates once.
  if (animatedStageSplit) {
    animatedStageSplit.getAnimations?.().forEach((a) => {
      a._anymuxSuperseded = true;
      a.cancel();
    });
  }
  for (const item of candidates) {
    item.el.getAnimations?.().forEach((a) => {
      a._anymuxSuperseded = true;
      a.cancel();
    });
  }

  // Pass 1 (read-only): measure stage split and every target rect before mutating DOM or prepending ghostEl.
  const preMeasuredSplitRect = animatedStageSplit ? animatedStageSplit.getBoundingClientRect?.() : null;
  let stageSplitPrevHit = null;
  if (animatedStageSplit && ghostNewStageIds) {
    for (const pid of ghostNewStageIds) {
      const hit = beforeMap.get('seam-pane-' + pid);
      if (hit) { stageSplitPrevHit = hit; break; }
    }
  }
  const measurements = [];
  for (const { el, role } of candidates) {
    const next = el.getBoundingClientRect?.();
    if (!next || next.width <= 0 || next.height <= 0) continue;
    const prev = (role === 'wing' && beforeMap.get('wing:' + el.dataset.flipId))
      || beforeMap.get(el.dataset.flipId);
    const computedStyle = win?.getComputedStyle?.(el);
    const computedT = computedStyle?.transform;
    const computedOrigin = computedStyle?.transformOrigin || 'center center';
    const hasEndT = Boolean(computedT && computedT !== 'none');
    measurements.push({ el, role, next, prev, computedT, computedOrigin, hasEndT, prevZ: el.style.zIndex });
  }

  if (ghostNewStageIds) {
    const ghostEl = outgoingGhost.ghostEl;
    const useRealStage = !nativeMode && ghostDisjoint && Array.isArray(outgoingGhost.realStageNodes) && outgoingGhost.realStageNodes.length > 0;
    const outVec = resolveOutgoingStageVector(root, stageEl, outgoingGhost, { nativeMode });
    if (useRealStage) {
      ghostEl.classList.add('is-real-stage');
      ghostEl.setAttribute('inert', '');
      ghostEl.replaceChildren(...outgoingGhost.realStageNodes);
      ghostEl.querySelectorAll?.('.seam-pane').forEach((p) => p.classList.add('is-stage-exiting'));
    } else {
      outgoingGhost.buildFallbackGhost?.();
    }
    stageEl.prepend(ghostEl);
    let ghostCleaned = false;
    const cleanupGhost = () => {
      if (ghostCleaned) return;
      ghostCleaned = true;
      if (useRealStage) {
        ghostEl.querySelectorAll?.('.seam-pane').forEach((p) => p.classList.remove('is-stage-exiting'));
        ghostEl.replaceChildren();
      }
      ghostEl.remove();
      onOutgoingDone?.();
    };
    ghostEl._flushGhost = cleanupGhost;
    outgoingHandled = true;
    const endTransform = outVec.tilt
      ? `perspective(1200px) translate3d(${outVec.tx.toFixed(1)}px, ${outVec.ty.toFixed(1)}px, 0) scale(${outVec.scale}) rotateY(${outVec.tilt}deg)`
      : `translate3d(${outVec.tx.toFixed(1)}px, ${outVec.ty.toFixed(1)}px, 0) scale(${outVec.scale})`;
    const startTransform = outVec.tilt
      ? 'perspective(1200px) translate3d(0px, 0px, 0) scale(1) rotateY(0deg)'
      : 'translate3d(0px, 0px, 0) scale(1)';
    const keyframes = [
      { opacity: 0.96, transform: startTransform },
      { opacity: outVec.opacity, transform: endTransform },
    ];
    if (typeof ghostEl.animate === 'function') {
      const anim = ghostEl.animate(keyframes, { duration: outVec.duration, easing: STAGE_EASING, fill: 'forwards' });
      trackAnim(anim, cleanupGhost);
    } else {
      cleanupGhost();
    }

    if (animatedStageSplit) {
      const nextRect = preMeasuredSplitRect;
      if (nextRect && nextRect.width > 0 && nextRect.height > 0) {
        const vec = resolveStageRoleVector(root, stageEl, stageSplitPrevHit, nextRect, { nativeMode });
        const prevZ = animatedStageSplit.style.zIndex;
        animatedStageSplit._flipPrevZ = prevZ;
        animatedStageSplit.style.zIndex = '30';
        animatedStageSplit.classList.add('is-stage-entering');
        const startT = `translate3d(${vec.tx.toFixed(1)}px, ${vec.ty.toFixed(1)}px, 0) scale(${vec.scale})`;
        const anim = animatedStageSplit.animate(
          [
            { opacity: vec.opacity, transform: startT },
            { opacity: 1, transform: 'translate3d(0px, 0px, 0) scale(1)' },
          ],
          { duration: vec.duration, easing: STAGE_EASING },
        );
        trackAnim(anim, () => {
          animatedStageSplit.classList.remove('is-stage-entering');
          animatedStageSplit.style.zIndex = prevZ;
          delete animatedStageSplit._flipPrevZ;
        });
      }
    }
  }
  if (!outgoingHandled) {
    onOutgoingDone?.();
  }

  // Pass 2 (write-only): mutate styles/classes and launch WAAPI animations without forcing reflows.
  for (const { el, role, next, prev, computedT, computedOrigin, hasEndT, prevZ } of measurements) {
    if (!prev) {
      if ((role === 'main' || role === 'stage') && outgoingGhost) {
        const vec = resolveStageRoleVector(root, stageEl, null, next, { nativeMode });
        el._flipPrevZ = prevZ;
        el.style.zIndex = '30';
        el.classList.add('is-stage-entering');
        const startTransform = vec.tilt
          ? `perspective(1200px) translate3d(${vec.tx.toFixed(1)}px, ${vec.ty.toFixed(1)}px, 0) scale(${vec.scale}) rotateY(${vec.tilt}deg)`
          : `translate3d(${vec.tx.toFixed(1)}px, ${vec.ty.toFixed(1)}px, 0) scale(${vec.scale})`;
        const endTransform = vec.tilt
          ? 'perspective(1200px) translate3d(0px, 0px, 0) scale(1) rotateY(0deg)'
          : 'translate3d(0px, 0px, 0) scale(1)';
        const anim = el.animate(
          [
            { opacity: vec.opacity, transform: startTransform },
            { opacity: 1, transform: endTransform },
          ],
          { duration: vec.duration, easing: STAGE_EASING },
        );
        trackAnim(anim, () => {
          el.classList.remove('is-stage-entering');
          el.style.zIndex = prevZ;
          delete el._flipPrevZ;
        });
        continue;
      }
      const anim = el.animate(
        [
          { opacity: 0, transform: (hasEndT ? computedT + ' ' : '') + 'scale(0.95) translateY(10px)' },
          { opacity: 1, transform: hasEndT ? computedT : 'none' },
        ],
        { duration: 180, easing: STAGE_EASING },
      );
      trackAnim(anim);
      continue;
    }

    if (prev.role !== role) {
      const cxDiff = (prev.left + prev.width / 2) - (next.left + next.width / 2);
      const cyDiff = (prev.top + prev.height / 2) - (next.top + next.height / 2);
      if (role === 'main' || role === 'stage') {
        el._flipPrevZ = prevZ;
        el.style.zIndex = '30';
        el.classList.add('is-stage-entering');
        const vec = resolveStageRoleVector(root, stageEl, prev, next, { nativeMode });
        const startTransform = vec.tilt
          ? `perspective(1200px) translate3d(${vec.tx.toFixed(1)}px, ${vec.ty.toFixed(1)}px, 0) scale(${vec.scale}) rotateY(${vec.tilt}deg)`
          : `translate3d(${vec.tx.toFixed(1)}px, ${vec.ty.toFixed(1)}px, 0) scale(${vec.scale})`;
        const endTransform = vec.tilt
          ? 'perspective(1200px) translate3d(0px, 0px, 0) scale(1) rotateY(0deg)'
          : 'translate3d(0px, 0px, 0) scale(1)';
        const anim = el.animate(
          [
            { opacity: vec.opacity, transform: startTransform },
            { opacity: 1, transform: endTransform },
          ],
          { duration: vec.duration, easing: STAGE_EASING },
        );
        trackAnim(anim, () => {
          el.classList.remove('is-stage-entering');
          el.style.zIndex = prevZ;
          delete el._flipPrevZ;
        });
      } else if (role === 'wing') {
        const tx = clampVal(cxDiff * 0.22, -120, 120);
        const ty = clampVal(cyDiff * 0.18, -56, 56);
        const anim = el.animate(
          [
            { opacity: 0.5, transform: `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)` },
            { opacity: 1, transform: hasEndT ? computedT : 'none' },
          ],
          { duration: 220, easing: STAGE_EASING },
        );
        trackAnim(anim);
      } else if (role === 'deck-back') {
        const ty = clampVal(prev.top - next.top, 28, 86);
        const anim = el.animate(
          [
            { opacity: 0.28, transform: `translate3d(0px, ${ty.toFixed(1)}px, 0) scale(1.06)` },
            { opacity: 1, transform: hasEndT ? computedT : 'none' },
          ],
          { duration: 220, easing: STAGE_EASING },
        );
        trackAnim(anim);
      } else {
        const tx = clampVal(cxDiff * 0.28, -110, 110);
        const ty = clampVal(cyDiff * 0.28, -80, 80);
        const startScale = role === 'sheet' ? 1.08 : 0.96;
        const anim = el.animate(
          [
            { opacity: 0.5, transform: `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${startScale})` },
            { opacity: 1, transform: hasEndT ? computedT : 'none' },
          ],
          { duration: 220, easing: STAGE_EASING },
        );
        trackAnim(anim);
      }
      continue;
    }

    const dx = prev.left - next.left;
    const dy = prev.top - next.top;
    const sx = clampVal(prev.width / Math.max(1, next.width), 0.2, 4);
    const sy = clampVal(prev.height / Math.max(1, next.height), 0.2, 4);
    if (Math.abs(dx) < 1.5 && Math.abs(dy) < 1.5 && Math.abs(sx - 1) < 0.015 && Math.abs(sy - 1) < 0.015) continue;

    const isPromoted = role === 'main' || role === 'stage' || (activePaneId && el.dataset.paneId === activePaneId);
    if (isPromoted) {
      el._flipPrevZ = prevZ;
      el.style.zIndex = '40';
    }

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
        { transformOrigin: computedOrigin, transform: `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0) ${computedT}`, opacity: 1 },
        { transformOrigin: computedOrigin, transform: computedT, opacity: 1 },
      ];
    }

    const anim = el.animate(keyframes, { duration: 220, easing: STAGE_EASING });
    trackAnim(anim, () => {
      if (isPromoted) {
        el.style.zIndex = prevZ;
        delete el._flipPrevZ;
      }
    });
  }

  if (pendingAnims > 0) {
    root.classList?.add('is-stage-transitioning');
    if (heldAnims?.length) {
      let raf1 = null;
      let raf2 = null;
      let fallbackTimer = null;
      let released = false;
      const cancelPending = () => {
        if (raf1 != null) { win.cancelAnimationFrame?.(raf1); raf1 = null; }
        if (raf2 != null) { win.cancelAnimationFrame?.(raf2); raf2 = null; }
        if (fallbackTimer != null) { win.clearTimeout?.(fallbackTimer); fallbackTimer = null; }
      };
      const release = () => {
        if (released) return;
        released = true;
        cancelPending();
        if (root._flipResumeCancel === cancelPending) root._flipResumeCancel = null;
        if (doneCalled || root._flipGen !== flipGen) return;
        for (const anim of heldAnims) {
          if (anim._anymuxSuperseded || anim.playState !== 'paused') continue;
          try { anim.play(); } catch { /* ignore */ }
        }
      };
      root._flipResumeCancel = cancelPending;
      raf1 = win.requestAnimationFrame(() => {
        raf1 = null;
        if (released || doneCalled || root._flipGen !== flipGen) return;
        raf2 = win.requestAnimationFrame(() => {
          raf2 = null;
          release();
        });
      });
      if (typeof win.setTimeout === 'function') {
        fallbackTimer = win.setTimeout(release, 120);
      }
    }
  } else if (!doneCalled) {
    doneCalled = true;
    root.classList?.remove('is-stage-transitioning');
    if (root._flipGen === flipGen) onDone?.();
  }
}

function isQuestionInteractiveKind(kind) {
  return kind === 'question' || kind === 'plan';
}

function stageBadgeTitle(norm, { interactiveKind = '', unread = false } = {}) {
  const isQuestion = norm === 'needs_you' && isQuestionInteractiveKind(interactiveKind);
  if (isQuestion) return interactiveKind === 'plan' ? '等待审批方案' : '等待回答';
  if (norm === 'needs_you') return '等待确认';
  if (norm === 'failed') return '异常失败';
  if (norm === 'working') return '正在执行';
  if (norm === 'monitoring') return '后台监控';
  if (norm === 'unconfirmed') return '待确认状态';
  if (norm === 'interrupted') return '已中断';
  if (norm === 'done') return unread ? '已完成（未读）' : '已完成';
  return '';
}

function stageStatusBadgeSpec(norm, { interactiveKind = '', unread = false, staleDone = false, updatedAt = 0 } = {}) {
  const isQuestion = norm === 'needs_you' && isQuestionInteractiveKind(interactiveKind);
  if (isQuestion) {
    const qTitle = interactiveKind === 'plan' ? '等待审批方案' : '等待回答';
    return {
      key: 'question',
      title: qTitle,
      html: `<span class="agent-state-ico is-question is-badge" aria-hidden="true" title="${qTitle}">`
        + '<svg viewBox="0 0 12 12" fill="none" aria-hidden="true" focusable="false">'
        + '<circle cx="6" cy="6" r="5.5" fill="currentColor"/>'
        + '<path d="M4.65 4.45a1.38 1.38 0 1 1 2.02 1.2c-.5.28-.67.55-.67 1.05v.18M6 8.95h.01" stroke="var(--agent-badge-ink, #0b1018)" stroke-width="1.45" stroke-linecap="round"/></svg>'
        + '</span>',
    };
  }
  if (norm === 'needs_you') {
    return {
      key: 'permission',
      title: '等待确认',
      html: '<span class="agent-state-ico is-permission is-badge" aria-hidden="true" title="等待确认">'
        + '<svg viewBox="0 0 12 12" fill="none" aria-hidden="true" focusable="false">'
        + '<circle cx="6" cy="6" r="5.5" fill="currentColor"/>'
        + '<path d="M6 3.05v3.4M6 8.75h.01" stroke="var(--agent-badge-ink, #0b1018)" stroke-width="1.65" stroke-linecap="round"/></svg>'
        + '</span>',
    };
  }
  if (norm === 'failed') {
    return {
      key: 'failed',
      title: '异常失败',
      html: '<span class="agent-state-ico is-failed is-badge" aria-hidden="true" title="异常失败">'
        + '<svg viewBox="0 0 12 12" fill="none" aria-hidden="true" focusable="false">'
        + '<circle cx="6" cy="6" r="5.5" fill="currentColor"/>'
        + '<path d="M3.9 3.9 8.1 8.1M8.1 3.9 3.9 8.1" stroke="var(--agent-badge-ink, #0b1018)" stroke-width="1.55" stroke-linecap="round"/></svg>'
        + '</span>',
    };
  }
  if (norm === 'monitoring') {
    return {
      key: 'monitoring',
      title: '后台监控',
      html: '<span class="agent-state-ico is-monitoring is-badge" aria-hidden="true" title="后台监控">'
        + '<svg viewBox="0 0 12 12" fill="none" aria-hidden="true" focusable="false">'
        + '<circle cx="6" cy="6" r="4.85" fill="var(--agent-badge-cutout, var(--workspace-panel, #161822))" stroke="currentColor" stroke-width="1.3"/>'
        + '<circle cx="6" cy="6" r="2.2" fill="currentColor"/></svg>'
        + '</span>',
    };
  }
  if (norm === 'unconfirmed') {
    return {
      key: 'unconfirmed',
      title: '待确认状态',
      html: '<span class="agent-state-ico is-unconfirmed is-badge" aria-hidden="true" title="待确认状态">'
        + '<svg viewBox="0 0 12 12" fill="none" aria-hidden="true" focusable="false">'
        + '<circle cx="6" cy="6" r="4.85" fill="var(--agent-badge-cutout, var(--workspace-panel, #161822))" stroke="currentColor" stroke-width="1.35" stroke-dasharray="2.4 1.8"/></svg>'
        + '</span>',
    };
  }
  if (norm === 'interrupted') {
    return {
      key: 'interrupted',
      title: '已中断',
      html: `<span class="agent-state-ico is-interrupted${unread ? ' is-unread' : ''} is-badge" aria-hidden="true" title="已中断">`
        + '<svg viewBox="0 0 12 12" fill="none" aria-hidden="true" focusable="false">'
        + '<circle cx="6" cy="6" r="4.85" fill="var(--agent-badge-cutout, var(--workspace-panel, #161822))" stroke="currentColor" stroke-width="1.25"/>'
        + '<rect x="4.15" y="4.15" width="3.7" height="3.7" rx="0.65" fill="currentColor"/></svg>'
        + '</span>',
    };
  }
  if (norm === 'done' && !staleDone) {
    if (unread) {
      return {
        key: 'done',
        title: '已完成（未读）',
        html: '<span class="agent-state-ico is-done is-unread is-badge" aria-hidden="true" title="已完成（未读）">'
          + '<svg viewBox="0 0 12 12" fill="none" aria-hidden="true" focusable="false">'
          + '<circle cx="6" cy="6" r="5.5" fill="currentColor"/>'
          + '<path d="m3.55 6.1 1.55 1.55 3.35-3.4" stroke="var(--agent-badge-ink, #0b1018)" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/></svg>'
          + '</span>',
      };
    }
    const ts = Number(updatedAt || 0);
    if (ts > 0 && Date.now() - ts >= STAGE_DONE_FRESH_MS) return null;
    const expiresAt = ts > 0 ? ts + STAGE_DONE_FRESH_MS : 0;
    const expAttr = expiresAt > 0 ? ` data-done-expires-at="${expiresAt}"` : '';
    return {
      key: 'done',
      title: '已完成',
      html: `<span class="agent-state-ico is-done is-read is-badge"${expAttr} aria-hidden="true" title="已完成">`
        + '<svg viewBox="0 0 12 12" fill="none" aria-hidden="true" focusable="false">'
        + '<circle cx="6" cy="6" r="4.85" fill="var(--agent-badge-cutout, var(--workspace-panel, #161822))" stroke="currentColor" stroke-width="1.3"/>'
        + '<path d="m3.85 6.1 1.35 1.35 2.95-3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        + '</span>',
    };
  }
  return null;
}

function resolveEntryIconSvg(win, entry) {
  const icons = win?.AgentIcons ?? globalThis.AgentIcons;
  if (!icons) return '';
  const meta = entry?.meta || {};
  const paneId = entry?.paneId || meta.id || '';
  const info = meta.agentInfo
    || (paneId ? win?.AgentStatus?.getPane?.(meta.serverId || '', paneId) : null)
    || icons.detectFromPane?.(meta);
  const isRich = Boolean(entry?.isRich || (meta.kind && meta.kind !== 'terminal'));
  const command = String(meta.command || info?.command || '').trim();
  const kind = isRich
    ? (meta.kind || entry?.kind || 'shell')
    : (info?.appKind || info?.agentType || meta.agentType || icons.resolveKind?.(command) || 'shell');
  return icons.appIcon?.(kind, `stage-${paneId || 'pane'}`) || icons.get?.(kind) || '';
}

function updateStagePaneIcon(container, { status, interactiveKind = '', unread = false, staleDone = false, updatedAt = 0, iconSvg = '', size = 'md' } = {}) {
  const doc = container.ownerDocument;
  const win = doc?.defaultView;
  const norm = normalizeStageStatus(status);
  const isQuestion = norm === 'needs_you' && isQuestionInteractiveKind(interactiveKind);
  const isSm = size === 'sm';
  const ts = Number(updatedAt || 0);
  const effectiveStaleDone = Boolean(!unread && (staleDone || (norm === 'done' && ts > 0 && Date.now() - ts >= STAGE_DONE_FRESH_MS)));
  const resolvedSvg = iconSvg || STAGE_ACTION_ICONS.defaultPane;

  let icoWrap = container.querySelector(':scope > .seam-wing-ico');
  if (!icoWrap) {
    icoWrap = doc.createElement('span');
    icoWrap.className = 'seam-wing-ico';
    icoWrap.setAttribute('aria-hidden', 'true');
    container.append(icoWrap);
  }
  if (container.dataset.iconSvgKey !== resolvedSvg) {
    container.dataset.iconSvgKey = resolvedSvg;
    icoWrap.innerHTML = resolvedSvg;
  }

  let badgeSpec = null;
  if (norm !== 'working' && norm !== 'idle') {
    if (typeof win?.AgentIcons?.appStatusIcon === 'function' && typeof win?.AgentIcons?.statusIcon === 'function') {
      const mappedStatus = norm === 'needs_you' ? 'permission' : norm;
      const badgeHtml = win.AgentIcons.statusIcon(mappedStatus, Boolean(unread), {
        surface: 'pane',
        badge: true,
        interactiveKind,
        updatedAt: ts,
        staleDone: effectiveStaleDone,
        allowUndatedDone: true,
      });
      if (badgeHtml) {
        badgeSpec = {
          key: isQuestion ? 'question' : mappedStatus,
          title: stageBadgeTitle(norm, { interactiveKind, unread }),
          html: badgeHtml,
        };
      }
    } else {
      badgeSpec = stageStatusBadgeSpec(norm, {
        interactiveKind,
        unread,
        staleDone: effectiveStaleDone,
        updatedAt: ts,
      });
    }
  }

  const iKindKey = isQuestion ? String(interactiveKind || '').trim().toLowerCase() : '';
  const stateKey = `${norm}:${iKindKey}:${unread ? 1 : 0}:${effectiveStaleDone ? 1 : 0}:${norm === 'done' && !unread && !effectiveStaleDone ? ts : 0}:${isSm ? 1 : 0}:${badgeSpec ? 1 : 0}`;
  if (norm === 'working') {
    container.className = 'seam-stage-ico agent-ico-unit agent-ico-aura is-working-aura is-status-working' + (isSm ? ' is-sm' : '');
    container.dataset.status = 'working';
    container.title = '正在执行';
    container.setAttribute('aria-hidden', 'true');
    if (container.dataset.iconStateKey !== stateKey) {
      container.dataset.iconStateKey = stateKey;
      container.querySelectorAll(':scope > .agent-state-ico:not(.is-working.is-aura)').forEach((n) => n.remove());
      let aura = container.querySelector(':scope > .agent-state-ico.is-working.is-aura');
      if (!aura) {
        const tmp = doc.createElement('div');
        tmp.innerHTML = '<span class="agent-state-ico is-working is-aura" aria-hidden="true" title="Agent 正在执行"><span class="agent-aura-glow"></span><span class="agent-aura-wave"></span></span>';
        aura = tmp.firstElementChild;
        container.insertBefore(aura, icoWrap);
      }
      const now = typeof win?.performance?.now === 'function' ? win.performance.now() : Date.now();
      const auraDelay = '-' + Math.round(now % STAGE_AURA_PERIOD_MS) + 'ms';
      aura.querySelectorAll('.agent-aura-glow, .agent-aura-wave').forEach((n) => {
        if (!n.style.animationDelay) n.style.animationDelay = auraDelay;
      });
    }
    return container;
  }

  if (badgeSpec) {
    const statusKey = badgeSpec.key;
    container.className = 'seam-stage-ico agent-ico-unit has-status-badge is-status-' + statusKey
      + (isQuestion ? ' is-question' : '')
      + (norm === 'done' ? (unread ? ' is-unread' : ' is-read') : '')
      + (norm === 'interrupted' && unread ? ' is-unread' : '')
      + (isSm ? ' is-sm' : '');
    container.dataset.status = statusKey;
    container.title = badgeSpec.title;
    container.setAttribute('aria-hidden', 'true');
    if (container.dataset.iconStateKey !== stateKey) {
      container.dataset.iconStateKey = stateKey;
      container.querySelectorAll(':scope > .agent-state-ico').forEach((n) => n.remove());
      const tmp = doc.createElement('div');
      tmp.innerHTML = badgeSpec.html;
      const badgeEl = tmp.firstElementChild;
      if (badgeEl) container.append(badgeEl);
    }
    return container;
  }

  container.className = 'seam-stage-ico agent-ico-unit is-status-idle'
    + (norm === 'done' && effectiveStaleDone ? ' is-stale-done' : '')
    + (isSm ? ' is-sm' : '');
  container.dataset.status = 'idle';
  container.removeAttribute('title');
  container.setAttribute('aria-hidden', 'true');
  if (container.dataset.iconStateKey !== stateKey) {
    container.dataset.iconStateKey = stateKey;
    container.querySelectorAll(':scope > .agent-state-ico').forEach((n) => n.remove());
  }
  return container;
}

function createStagePaneIcon(doc, opts = {}) {
  return updateStagePaneIcon(doc.createElement('span'), opts);
}

function createStageAction(doc, action, label, icon, onClick, className = '') {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'seam-stage-action' + className;
  button.dataset.wingAction = action;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.innerHTML = icon;
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick();
  });
  return button;
}

const addPaneTriggerAnchors = new WeakMap();

/**
 * Look up the trigger button recorded when an add-pane payload was created.
 * Kept in a WeakMap rather than on `detail` so callers expecting plain `{ mode }` objects stay unaffected.
 */
export function getAddPaneTriggerAnchor(detail) {
  return detail && typeof detail === 'object' ? (addPaneTriggerAnchors.get(detail) || null) : null;
}

function createAddPaneButton(doc, className, mode, onAddPane, getPosition) {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = className;
  button.dataset.stageAction = 'add-pane';
  button.dataset.stageAddMode = mode;
  button.title = '新建窗格';
  button.setAttribute('aria-label', button.title);
  button.innerHTML = STAGE_ACTION_ICONS.addPane;
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    const detail = { mode, ...(getPosition ? { pos: getPosition() } : {}) };
    addPaneTriggerAnchors.set(detail, button);
    onAddPane(detail);
  });
  return button;
}

function createStageSeparator(doc, className) {
  const separator = doc.createElement('span');
  separator.className = className;
  separator.setAttribute('aria-hidden', 'true');
  return separator;
}

function getFocusedAddButton(root) {
  const button = root.ownerDocument.activeElement;
  return root.contains(button) && button.dataset.stageAction === 'add-pane' ? button : null;
}

function restoreAddButtonFocus(root, button) {
  if (button && !button.isConnected) {
    root.querySelector('.' + button.classList[0])?.focus({ preventScroll: true });
  }
}

function captureWingFocus(view) {
  const { layout, stage } = view;
  const active = layout?.ownerDocument?.activeElement;
  if (!active || !layout.contains(active) || (stage && stage.contains(active))) return null;
  if (active.dataset?.stageAction === 'add-pane') {
    return { el: active, kind: 'add-pane', className: active.classList?.[0] || '' };
  }
  if (active.classList?.contains('seam-edge-seg')) {
    return {
      el: active,
      kind: 'edge-seg',
      workerId: active.dataset.workerId || '',
      groupId: active.dataset.groupId || '',
      paneId: active.dataset.paneId || '',
    };
  }
  const card = active.closest?.('.seam-wing-card');
  if (!card || !layout.contains(card) || (stage && stage.contains(card))) return null;
  const memberRow = active.closest?.('.seam-group-member-row') || null;
  const snapshot = {
    el: active,
    kind: 'wing-card',
    groupId: card.dataset.groupId || '',
    workerId: card.dataset.workerId || '',
    paneId: card.dataset.paneId || '',
    isTeam: card.classList.contains('is-team'),
    target: 'card',
    wingAction: '',
    memberKey: '',
    memberPaneId: '',
    memberWorkerId: '',
    btnIndex: -1,
    btnText: '',
  };
  if (memberRow && card.contains(memberRow)) {
    snapshot.memberKey = memberRow.dataset.memberKey || '';
    snapshot.memberPaneId = memberRow.dataset.paneId || '';
    snapshot.memberWorkerId = memberRow.dataset.workerId || '';
    if (active === memberRow) {
      snapshot.target = 'member-row';
    } else if (active.dataset?.wingAction) {
      snapshot.target = 'member-action';
      snapshot.wingAction = active.dataset.wingAction;
    } else if (active.matches?.('button')) {
      const btns = Array.from(memberRow.querySelectorAll('button'));
      snapshot.target = 'member-btn';
      snapshot.btnIndex = btns.indexOf(active);
      snapshot.btnText = active.textContent || '';
    }
  } else if (active !== card) {
    if (active.dataset?.wingAction) {
      snapshot.target = 'card-action';
      snapshot.wingAction = active.dataset.wingAction;
    } else if (active.matches?.('button')) {
      const btns = Array.from(card.querySelectorAll('.seam-wing-actions button'));
      const idx = btns.indexOf(active);
      if (idx >= 0) {
        snapshot.target = 'worker-action';
        snapshot.btnIndex = idx;
        snapshot.btnText = active.textContent || '';
      }
    }
  }
  return snapshot;
}

function restoreWingFocus(view, snapshot) {
  if (!snapshot || (snapshot.el?.isConnected && view.layout.ownerDocument?.activeElement === snapshot.el)) return false;
  const { layout, stage } = view;
  const isFocusableTarget = (el) => Boolean(el && !(stage && stage.contains(el)) && !el.closest?.('[inert]'));
  if (snapshot.kind === 'add-pane') {
    const addButtons = Array.from(layout.querySelectorAll('[data-stage-action="add-pane"]')).filter(isFocusableTarget);
    const next = (snapshot.className && addButtons.find((el) => el.classList.contains(snapshot.className)))
      || addButtons[0]
      || null;
    if (!next) return false;
    next.focus?.({ preventScroll: true });
    return true;
  }
  if (snapshot.kind === 'edge-seg') {
    const segs = Array.from(view.strip?.querySelectorAll?.('.seam-edge-seg') || []).filter(isFocusableTarget);
    const next = (snapshot.workerId && segs.find((el) => el.dataset.workerId === snapshot.workerId))
      || (snapshot.groupId && segs.find((el) => el.dataset.groupId === snapshot.groupId))
      || (snapshot.paneId && segs.find((el) => el.dataset.paneId === snapshot.paneId))
      || null;
    if (!next) return false;
    next.focus?.({ preventScroll: true });
    return true;
  }
  if (snapshot.kind !== 'wing-card') return false;
  const cards = Array.from(layout.querySelectorAll('.seam-wing-card')).filter(isFocusableTarget);
  let nextCard = null;
  if (snapshot.groupId) {
    nextCard = cards.find((c) => c.dataset.groupId === snapshot.groupId) || null;
  }
  if (!nextCard && snapshot.workerId) {
    nextCard = cards.find((c) => c.dataset.workerId === snapshot.workerId) || null;
  }
  if (!nextCard && snapshot.paneId) {
    nextCard = cards.find((c) => c.dataset.paneId === snapshot.paneId && c.classList.contains('is-team') === snapshot.isTeam)
      || cards.find((c) => c.dataset.paneId === snapshot.paneId)
      || null;
  }
  if (!nextCard) return false;
  let targetEl = nextCard;
  if (snapshot.target === 'member-row' || snapshot.target === 'member-action' || snapshot.target === 'member-btn') {
    const rows = Array.from(nextCard.querySelectorAll('.seam-group-member-row'));
    const nextRow = (snapshot.memberKey && rows.find((r) => r.dataset.memberKey === snapshot.memberKey))
      || (snapshot.memberPaneId && rows.find((r) => r.dataset.paneId === snapshot.memberPaneId))
      || (snapshot.memberWorkerId && rows.find((r) => r.dataset.workerId === snapshot.memberWorkerId))
      || null;
    if (nextRow) {
      targetEl = nextRow;
      if (snapshot.target === 'member-action' && snapshot.wingAction) {
        const btn = Array.from(nextRow.querySelectorAll('button[data-wing-action]'))
          .find((b) => b.dataset.wingAction === snapshot.wingAction);
        if (btn) targetEl = btn;
      } else if (snapshot.target === 'member-btn') {
        const btns = Array.from(nextRow.querySelectorAll('button'));
        const btn = (snapshot.btnText && btns.find((b) => b.textContent === snapshot.btnText && !b.dataset.wingAction))
          || (snapshot.btnIndex >= 0 ? btns[snapshot.btnIndex] : null);
        if (btn) targetEl = btn;
      }
    }
  } else if (snapshot.target === 'card-action' && snapshot.wingAction) {
    const btn = Array.from(nextCard.querySelectorAll('button[data-wing-action]'))
      .find((b) => !b.closest('.seam-group-member-row') && b.dataset.wingAction === snapshot.wingAction);
    if (btn) targetEl = btn;
  } else if (snapshot.target === 'worker-action') {
    const btns = Array.from(nextCard.querySelectorAll('.seam-wing-actions button'));
    const btn = (snapshot.btnText && btns.find((b) => b.textContent === snapshot.btnText))
      || (snapshot.btnIndex >= 0 ? btns[snapshot.btnIndex] : null);
    if (btn) targetEl = btn;
  }
  targetEl.focus?.({ preventScroll: true });
  return true;
}

function createSplitActions(doc, onSplit, placeMode, onClose = null) {
  const splits = doc.createElement('span');
  splits.className = 'seam-wing-splits';
  if (typeof onSplit === 'function') {
    splits.append(
      createStageAction(doc, 'split-right', '向右拉入分屏', STAGE_ACTION_ICONS.splitRight,
        () => onSplit('right'), placeMode === 'split-right' ? ' is-active' : ''),
      createStageAction(doc, 'split-bottom', '向下拉入分屏', STAGE_ACTION_ICONS.splitBottom,
        () => onSplit('bottom'), placeMode === 'split-bottom' ? ' is-active' : ''),
    );
  }
  if (typeof onClose === 'function') {
    splits.append(createStageAction(doc, 'close', '关闭窗格', STAGE_ACTION_ICONS.close, onClose, ' is-close'));
  }
  return splits;
}

function bindPaneCardSelection(card, paneId, onSelect, onSplitIn, onToggleSelect = null) {
  card.setAttribute('role', 'button');
  card.tabIndex = 0;
  card.addEventListener('keydown', (event) => {
    if (event.target !== card || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    event.stopPropagation();
    onSelect?.(paneId);
  });
  card.addEventListener('click', (event) => {
    if (event.target.closest('button')) return;
    event.stopPropagation();
    if (onToggleSelect && (event.metaKey || event.ctrlKey)) {
      onToggleSelect(paneId, { paneIds: [paneId], additive: true });
      return;
    }
    if (onSplitIn && event.altKey) onSplitIn(paneId, 'right');
    else if (onSplitIn && event.shiftKey) onSplitIn(paneId, 'bottom');
    else onSelect?.(paneId);
  });
}

function buildPaneDragPayload(paneId, extra = null) {
  const rawIds = Array.isArray(extra?.paneIds) && extra.paneIds.length ? extra.paneIds : (paneId ? [paneId] : []);
  const paneIds = [];
  const seen = new Set();
  for (const id of rawIds) {
    if (typeof id !== 'string' || !id || seen.has(id)) continue;
    seen.add(id);
    paneIds.push(id);
  }
  const primaryPaneId = (typeof paneId === 'string' && paneId && (seen.has(paneId) || !paneIds.length))
    ? paneId
    : (paneIds[0] || '');
  if (primaryPaneId && !seen.has(primaryPaneId)) paneIds.unshift(primaryPaneId);
  const serializedGroup = paneIds.length >= 2 && extra?.stageGroup
    ? serializeStageGroup(extra.stageGroup)
    : null;
  const isGroup = paneIds.length >= 2 && Boolean(serializedGroup);
  return {
    kind: 'stage-pane',
    serverId: extra?.serverId ?? null,
    sessionId: extra?.sessionId ?? null,
    windowId: extra?.windowId ?? null,
    paneId: primaryPaneId,
    paneIds,
    groupId: isGroup ? (extra?.groupId || null) : null,
    stageGroup: isGroup ? serializedGroup : null,
    sourcePaneCount: Number.isInteger(extra?.sourcePaneCount) ? extra.sourcePaneCount : Math.max(1, paneIds.length),
  };
}

function collectRealGroupPaneIds(groupModel, explicitStageGroup = null, explicitPaneIds = null) {
  if (Array.isArray(explicitPaneIds) && explicitPaneIds.length) {
    return [...new Set(explicitPaneIds.filter((id) => typeof id === 'string' && id))];
  }
  if (explicitStageGroup) {
    const fromTree = [...collectStagePaneIds(explicitStageGroup)].filter((id) => typeof id === 'string' && id);
    if (fromTree.length) return fromTree;
  }
  const list = Array.isArray(groupModel?.members) && groupModel.members.length
    ? groupModel.members
    : (Array.isArray(groupModel?.visibleMembers) ? groupModel.visibleMembers : []);
  const seen = new Set();
  const ids = [];
  for (const member of list) {
    if (!member || typeof member.paneId !== 'string' || !member.paneId) continue;
    if (member.kind === 'subagent' && !member.isJoined) continue;
    if (seen.has(member.paneId)) continue;
    seen.add(member.paneId);
    ids.push(member.paneId);
  }
  if (!ids.length && typeof groupModel?.primaryPaneId === 'string' && groupModel.primaryPaneId) {
    ids.push(groupModel.primaryPaneId);
  }
  return ids;
}

function bindCardMicroDrag(card, { onMicroClick = null, onDragStart, onDragEnd = null } = {}) {
  card.draggable = true;
  let press = null;
  if (typeof onMicroClick === 'function') {
    card.addEventListener('pointerdown', (event) => {
      if ((event.button !== undefined && event.button !== 0) || event.target?.closest?.('button')) {
        press = null;
        return;
      }
      press = {
        x: Number(event.clientX) || 0,
        y: Number(event.clientY) || 0,
        time: Date.now(),
        altKey: Boolean(event.altKey),
        shiftKey: Boolean(event.shiftKey),
        metaKey: Boolean(event.metaKey),
        ctrlKey: Boolean(event.ctrlKey),
        memberRow: event.target?.closest?.('.seam-group-member-row') || null,
      };
    });
    card.addEventListener('click', () => { press = null; }, true);
  }
  card.addEventListener('dragstart', (event) => {
    if (event.target?.closest?.('button')) {
      event.preventDefault();
      return;
    }
    onDragStart?.(event);
  });
  card.addEventListener('dragend', (event) => {
    onDragEnd?.(event);
    if (typeof onMicroClick !== 'function') return;
    const p = press;
    press = null;
    if (!p) return;
    if (event.dataTransfer && event.dataTransfer.dropEffect && event.dataTransfer.dropEffect !== 'none') return;
    if (Date.now() - p.time > 450) return;
    const cx = event.clientX;
    const cy = event.clientY;
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || (cx === 0 && cy === 0)) return;
    if (Math.hypot(cx - p.x, cy - p.y) <= 12) {
      onMicroClick(p);
    }
  });
}

function enablePaneDrag(card, paneId, { getPayload = null, onMicroClick = null } = {}) {
  bindCardMicroDrag(card, {
    onMicroClick,
    onDragStart: (event) => {
      const win = card.ownerDocument?.defaultView;
      const extra = typeof getPayload === 'function' ? getPayload() : getPayload;
      const payload = buildPaneDragPayload(paneId, extra);
      if (win) win.__anymuxPaneDrag = payload;
      card.ownerDocument?.body?.classList?.add('is-dragging-pane');
      const { dataTransfer } = event;
      if (!dataTransfer) return;
      dataTransfer.effectAllowed = 'move';
      dataTransfer.setData('text/plain', STAGE_PANE_PREFIX + payload.paneId);
      try {
        dataTransfer.setData(STAGE_PANE_MIME, JSON.stringify(payload));
      } catch {
        // The plain-text payload remains available when custom types are restricted.
      }
    },
    onDragEnd: () => {
      const win = card.ownerDocument?.defaultView;
      if (win && win.__anymuxPaneDrag?.kind === 'stage-pane') {
        win.__anymuxPaneDrag = null;
      }
      card.ownerDocument?.body?.classList?.remove('is-dragging-pane');
    },
  });
}

function enableTeamWorkerDrag(card, worker, { getContext = null, onMicroClick = null } = {}) {
  const workerId = String(worker?.id || '');
  if (!workerId) return;
  let activePayload = null;
  let clearWindowDrag = null;
  const cleanup = () => {
    const win = card.ownerDocument?.defaultView;
    if (clearWindowDrag) {
      win?.removeEventListener?.('dragend', clearWindowDrag);
      clearWindowDrag = null;
    }
    if (win && activePayload && win.__anymuxTeamWorkerDrag === activePayload) {
      win.__anymuxTeamWorkerDrag = null;
    }
    activePayload = null;
  };
  bindCardMicroDrag(card, {
    onMicroClick,
    onDragStart: (event) => {
      cleanup();
      const win = card.ownerDocument?.defaultView;
      const ctx = typeof getContext === 'function' ? getContext() : getContext;
      const paneId = worker?.pane_id || '';
      const serverId = ctx?.serverId || worker?.server_id || null;
      const windowId = ctx?.windowId || null;
      const payload = {
        kind: 'stage-team-worker',
        workerId,
        paneId,
        worker,
        serverId,
        windowId,
      };
      activePayload = payload;
      if (win) {
        win.__anymuxTeamWorkerDrag = payload;
        clearWindowDrag = () => {
          clearWindowDrag = null;
          if (win.__anymuxTeamWorkerDrag === payload) win.__anymuxTeamWorkerDrag = null;
        };
        win.addEventListener?.('dragend', clearWindowDrag, { once: true });
      }
      const { dataTransfer } = event;
      if (!dataTransfer) return;
      dataTransfer.effectAllowed = 'move';
      dataTransfer.setData('text/plain', STAGE_TEAM_WORKER_PREFIX + workerId);
      try {
        dataTransfer.setData(STAGE_TEAM_WORKER_MIME, JSON.stringify({
          kind: 'stage-team-worker',
          workerId,
          paneId,
          serverId,
          windowId,
        }));
      } catch {
        // The plain-text payload remains available when custom types are restricted.
      }
    },
    onDragEnd: cleanup,
  });
}

function createPerfChip(doc, paneId, { groupIds = null, clickable = Boolean(paneId) } = {}) {
  const el = doc.createElement(clickable ? 'button' : 'span');
  if (clickable) el.type = 'button';
  el.className = 'seam-perf-chip';
  if (groupIds) el.dataset.perfGroup = groupIds;
  else if (paneId) el.dataset.perfPane = paneId;
  el.dataset.perfVariant = 'chip';
  if (clickable) {
    el.dataset.perfClickable = '1';
    el.setAttribute('aria-haspopup', 'dialog');
    el.setAttribute('aria-expanded', 'false');
  }
  el.hidden = true;
  return el;
}

function createCardMetaRow(doc, { model, status, paneId }) {
  const metaItems = model.metaItems || [];
  const telemetryAt = model.updatedAt || model.startedAt;
  const showTime = Boolean(telemetryAt && TIMED_STAGE_STATUSES.has(status));
  const hasMetaOther = Boolean(metaItems.length || model.contextLevel || showTime);
  const meta = doc.createElement('div');
  meta.className = 'seam-wing-meta' + (hasMetaOther ? '' : ' is-perf-only');
  const left = doc.createElement('span');
  left.className = 'seam-wing-meta-left';
  left.textContent = metaItems.join(' · ');
  const right = doc.createElement('span');
  right.className = 'seam-wing-meta-right';
  if (paneId) right.append(createPerfChip(doc, paneId));
  if (model.contextLevel) {
    const chip = doc.createElement('span');
    chip.className = 'seam-ctx-chip is-' + model.contextLevel;
    chip.textContent = Math.round(model.contextPct) + '%';
    right.append(chip);
  }
  if (showTime) {
    const time = doc.createElement('span');
    time.className = 'seam-wing-time';
    time.dataset.ts = String(telemetryAt);
    time.textContent = stageRelativeTime(telemetryAt);
    right.append(time);
  }
  meta.append(left, right);
  return { meta, hasMetaOther };
}

function collectGroupMemberPaneIds(groupModel) {
  const list = groupModel?.members?.length
    ? groupModel.members
    : (Array.isArray(groupModel?.visibleMembers) ? groupModel.visibleMembers : []);
  const seen = new Set();
  const ids = [];
  for (const member of list) {
    const pid = member?.paneId;
    if (!pid || seen.has(pid)) continue;
    seen.add(pid);
    ids.push(pid);
  }
  return ids;
}

function appendStageActionBadge(doc, container, { verb = '', target = '', waitingChildWork = false } = {}) {
  const cleanVerb = typeof verb === 'string' ? verb.trim() : '';
  const cleanTarget = typeof target === 'string' ? target.trim() : '';
  if (!cleanVerb && !cleanTarget) return null;
  if (cleanVerb && cleanTarget) {
    const row = doc.createElement('div');
    row.className = 'seam-wing-action-row';
    const verbEl = doc.createElement('span');
    verbEl.className = 'seam-wing-verb' + (waitingChildWork ? ' is-waiting-child' : '');
    verbEl.textContent = cleanVerb;
    const targetEl = doc.createElement('span');
    targetEl.className = 'seam-wing-action-target';
    targetEl.textContent = cleanTarget;
    targetEl.title = cleanTarget;
    row.append(verbEl, targetEl);
    container.append(row);
    return row;
  }
  if (cleanVerb) {
    const verbEl = doc.createElement('span');
    verbEl.className = 'seam-wing-verb' + (waitingChildWork ? ' is-waiting-child' : '');
    verbEl.textContent = cleanVerb;
    container.append(verbEl);
    return verbEl;
  }
  const targetEl = doc.createElement('span');
  targetEl.className = 'seam-wing-action-target';
  targetEl.textContent = cleanTarget;
  targetEl.title = cleanTarget;
  container.append(targetEl);
  return targetEl;
}

function createCardSelectCheck(doc, label, onToggle) {
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = 'seam-card-check';
  btn.setAttribute('aria-label', label);
  btn.setAttribute('aria-pressed', 'false');
  btn.innerHTML = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="2.5 6.2 5 8.7 9.5 3.5"/></svg>';
  btn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onToggle?.();
  });
  return btn;
}

export function createWingCard(doc, entry, { status, cardModel, onSelect, onSplitIn, onOpenUrl, onClosePane, onToggleSelect = null, isSelected = false, enableDrag = false, isActive = false, getDragPayload = null } = {}) {
  const model = cardModel || buildPaneCardModel(entry, { status });
  status = normalizeStageStatus(status ?? model.status);
  const interactiveKind = status === 'needs_you' ? (model.interactiveKind || '') : '';
  const isQuestion = status === 'needs_you' && isQuestionInteractiveKind(interactiveKind);
  const card = doc.createElement('div');
  card.className = 'seam-wing-card'
    + (isActive ? ' is-active' : '')
    + (isSelected ? ' is-selected' : '')
    + (model.compact ? ' is-compact' : '')
    + (status === 'needs_you' ? ' is-needs-you' : '')
    + (isQuestion ? ' is-question' : '')
    + ((status === 'done' || status === 'interrupted') ? (model.unread ? ' is-unread' : ' is-read') : '')
    + (model.staleDone ? ' is-stale-done' : '');
  card.dataset.paneId = entry.paneId;
  if (model.serverId) card.dataset.serverId = model.serverId;
  card.dataset.status = status;
  if (interactiveKind) card.dataset.interactiveKind = interactiveKind;
  card.dataset.flipId = 'seam-pane-' + entry.paneId;
  card.dataset.flipRole = 'wing';
  card.setAttribute('aria-label', model.title);
  if (isActive) card.setAttribute('aria-current', 'true');

  const head = doc.createElement('div');
  head.className = 'seam-wing-head';
  const checkBtn = createCardSelectCheck(doc, '选择窗格', () => onToggleSelect?.(entry.paneId, { paneIds: [entry.paneId], additive: true }));
  if (isSelected) checkBtn.setAttribute('aria-pressed', 'true');
  const title = doc.createElement('span');
  title.className = 'seam-wing-title';
  title.textContent = model.title;
  head.append(
    checkBtn,
    createStagePaneIcon(doc, {
      status,
      interactiveKind,
      unread: model.unread,
      staleDone: model.staleDone,
      updatedAt: model.updatedAt,
      iconSvg: model.iconSvg,
    }),
    title,
  );
  if (model.openUrl && onOpenUrl) {
    head.append(createStageAction(doc, 'open-url', '打开链接', STAGE_ACTION_ICONS.externalUrl,
      () => onOpenUrl(model.openUrl), ' seam-wing-url-btn'));
  }
  const effectiveSplitIn = isActive ? null : onSplitIn;
  if (effectiveSplitIn || onClosePane) {
    head.append(createSplitActions(
      doc,
      effectiveSplitIn ? (dir) => effectiveSplitIn(entry.paneId, dir) : null,
      null,
      onClosePane ? () => onClosePane(entry.paneId) : null,
    ));
  }

  const metaItems = model.metaItems || [];
  const hasProgress = Number.isFinite(model.progress);
  card.append(head);
  if (model.compact && metaItems.length) {
    const badge = doc.createElement('span');
    badge.className = 'seam-wing-compact-meta seam-wing-tail-text';
    badge.textContent = metaItems[0];
    head.append(badge);
  }
  const telemetryAt = model.updatedAt || model.startedAt;
  const showTime = Boolean(telemetryAt && TIMED_STAGE_STATUSES.has(status));
  if (model.compact) {
    const hasCompactOther = Boolean(model.contextLevel || showTime);
    const compactMeta = doc.createElement('span');
    compactMeta.className = 'seam-wing-compact-telemetry' + (hasCompactOther ? '' : ' is-perf-only');
    if (entry.paneId) compactMeta.append(createPerfChip(doc, entry.paneId));
    if (model.contextLevel) {
      const chip = doc.createElement('span');
      chip.className = 'seam-ctx-chip is-' + model.contextLevel;
      chip.textContent = Math.round(model.contextPct) + '%';
      compactMeta.append(chip);
    }
    if (showTime) {
      const time = doc.createElement('span');
      time.className = 'seam-wing-time';
      time.dataset.ts = String(telemetryAt);
      time.textContent = stageRelativeTime(telemetryAt);
      compactMeta.append(time);
    }
    head.append(compactMeta);
  }
  if (!model.compact) {
    const hasSummaryBody = Boolean(model.actionVerb || model.actionTarget || model.primaryText || hasProgress);
    const { meta, hasMetaOther } = createCardMetaRow(doc, { model, status, paneId: entry.paneId });
    const summary = doc.createElement('div');
    summary.className = 'seam-wing-summary is-' + (model.primaryTone || 'default')
      + (!hasSummaryBody && !hasMetaOther ? ' is-perf-only' : '');
    appendStageActionBadge(doc, summary, {
      verb: model.actionVerb,
      target: model.actionTarget,
      waitingChildWork: Boolean(model.waitingChildWork),
    });
    if (model.primaryText) {
      const text = doc.createElement('span');
      text.className = 'seam-wing-tail-text';
      text.textContent = model.primaryText;
      summary.append(text);
    }
    if (hasProgress) {
      const progress = doc.createElement('progress');
      progress.className = 'seam-wing-progress';
      progress.max = 100;
      progress.value = model.progress;
      progress.setAttribute('aria-label', '进度');
      summary.append(progress);
    }
    summary.append(meta);
    card.append(summary);
  }
  if (ACTIVE_CHILD_STAGE_STATUSES.has(status)) {
    const childStrip = createStageChildStrip(doc, doc.defaultView, model, 2, { anchorCard: card });
    if (childStrip) card.append(childStrip);
  }
  if (status === 'needs_you' && entry.paneId) {
    appendPaneInteractiveActions(doc, card, {
      paneId: entry.paneId,
      serverId: model.serverId || '',
      interactivePrompt: model.interactivePrompt || '',
      interactiveKind,
      agentType: model.agentType || '',
      toolName: model.toolName || '',
      reason: model.primaryText || '',
      asyncAttention: Boolean(model.asyncAttention),
      updatedAt: model.updatedAt || 0,
      stateStartedAt: model.stateStartedAt || 0,
      anchorCard: card,
      onJump: onSelect ? () => onSelect(entry.paneId) : null,
    });
  }
  bindPaneCardSelection(card, entry.paneId, onSelect, effectiveSplitIn, onToggleSelect);
  if (enableDrag) {
    enablePaneDrag(card, entry.paneId, {
      getPayload: getDragPayload,
      onMicroClick: (p) => {
        if (onToggleSelect && (p.metaKey || p.ctrlKey)) {
          onToggleSelect(entry.paneId, { paneIds: [entry.paneId], additive: true });
          return;
        }
        if (effectiveSplitIn && p.altKey) effectiveSplitIn(entry.paneId, 'right');
        else if (effectiveSplitIn && p.shiftKey) effectiveSplitIn(entry.paneId, 'bottom');
        else onSelect?.(entry.paneId);
      },
    });
  }
  return card;
}

function stageRelativeTime(timestamp) {
  const age = Math.max(0, Date.now() - Number(timestamp));
  if (age < 60_000) return '刚刚';
  if (age < 3_600_000) return `${Math.floor(age / 60_000)} 分钟`;
  if (age < 86_400_000) return `${Math.floor(age / 3_600_000)} 小时`;
  return `${Math.floor(age / 86_400_000)} 天`;
}

function teamWorkerStatus(doc, worker) {
  const modelFn = doc.defaultView?.AnymuxTeamModel?.normalizeWorkerStatus;
  if (typeof modelFn === 'function') return normalizeStageStatus(modelFn(worker));
  if (worker?.unread_attention) return 'needs_you';
  const raw = String(worker?.agentStatus?.status || worker?.agentStatus?.state || worker?.state || '').toLowerCase();
  if (raw === 'permission' || raw === 'waiting_attention' || raw === 'needs_you' || raw === 'attention' || raw === 'question' || raw === 'plan') return 'needs_you';
  if (raw === 'failed' || raw === 'error') return 'failed';
  if (raw === 'monitoring') return 'monitoring';
  if (raw === 'unconfirmed') return 'unconfirmed';
  if (raw === 'interrupted' || raw === 'cancelled' || raw === 'canceled' || raw === 'aborted') return 'interrupted';
  if (raw === 'working' || raw === 'agent_running' || raw === 'running' || raw === 'starting') return 'working';
  if (raw === 'done' || raw === 'agent_stopped' || raw === 'completed' || worker?.checkpoint_status === 'done') return 'done';
  return 'idle';
}

function shortWorktreeBadge(wtPath) {
  if (!wtPath) return '当前';
  const parts = String(wtPath).replace(/\/+$/, '').split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '工作树';
}

function findWorkerGate(worker, gates) {
  return gates.find((g) => g && g.status === 'pending' && (g.dispatch_id === worker.id || (worker.pane_id && g.pane_id === worker.pane_id)));
}

function resolveWorkerIconSvg(win, worker) {
  const icons = win?.AgentIcons ?? globalThis.AgentIcons;
  const kind = worker?.agentStatus?.appKind
    || worker?.agentStatus?.agentType
    || worker?.agent_type
    || '';
  if (!kind || !icons) return '';
  return icons.appIcon?.(kind, `stage-${worker?.pane_id || worker?.id || 'worker'}`) || icons.get?.(kind) || '';
}

function workerSummary(worker, gate, status = null) {
  return resolveWorkerSummary(worker, gate, { status, maxLines: 2, joiner: '\n' });
}

function resolveWorkerVisualMeta(win, worker, matchedGate, status) {
  const needsAttention = status === 'needs_you' || Boolean(matchedGate);
  const effectiveStatus = needsAttention ? 'needs_you' : status;
  const info = worker?.agentStatus || {};
  const interactiveMeta = effectiveStatus === 'needs_you' && !matchedGate
    ? parseInteractivePromptMeta(info, info.status || worker?.state)
    : { kind: matchedGate ? 'approval' : '', verb: matchedGate ? '待确认' : '', summary: '' };
  const interactiveKind = effectiveStatus === 'needs_you'
    ? (matchedGate ? 'approval' : (interactiveMeta.kind || String(info.interactiveKind || '')))
    : '';
  const isQuestion = effectiveStatus === 'needs_you' && isQuestionInteractiveKind(interactiveKind);
  const waitingChildWork = effectiveStatus === 'needs_you' ? false : isWaitingForChildWork(info, effectiveStatus);
  const actionVerb = effectiveStatus === 'needs_you'
    ? (matchedGate ? '待确认' : interactiveMeta.verb)
    : actionVerbFor(info, effectiveStatus);
  const actionTarget = effectiveStatus === 'needs_you'
    ? ''
    : actionTargetFor(info, effectiveStatus, actionVerb);
  let primaryTone = 'default';
  if (effectiveStatus === 'needs_you') primaryTone = isQuestion ? 'question' : 'attention';
  else if (effectiveStatus === 'failed') primaryTone = 'danger';
  else if (effectiveStatus === 'monitoring') primaryTone = 'monitoring';
  else if (effectiveStatus === 'unconfirmed') primaryTone = 'attention';
  else if (effectiveStatus === 'interrupted') primaryTone = 'muted';
  else if (effectiveStatus === 'done') primaryTone = 'success';

  const icons = win?.AgentIcons ?? globalThis.AgentIcons;
  const rawModel = info.shortModel
    || icons?.formatShortModel?.(info.model)
    || (typeof info.model === 'string' ? info.model.split(/[\\/]/).filter(Boolean).at(-1) || '' : '');
  const subCount = info.subagentCount > 0 ? `+${info.subagentCount}` : '';
  const metaItems = [rawModel, subCount].filter(Boolean);
  const rawCtx = info.contextPct;
  const normCtx = rawCtx == null ? null : Number(String(rawCtx).replace(/%$/, ''));
  const contextPct = Number.isFinite(normCtx) && normCtx >= 0 && normCtx <= 100 ? normCtx : null;
  const contextLevel = contextPct != null ? (contextPct >= 85 ? 'danger' : (contextPct >= 70 ? 'warn' : null)) : null;
  const updatedAt = Number(info.updatedAt ?? worker?.updated_at ?? 0) || null;
  const startedAt = Number(info.startedAt ?? worker?.started_at ?? 0) || null;
  const stateStartedAt = Number(info.stateStartedAt ?? 0) || null;
  const subagents = Array.isArray(info.subagents) ? info.subagents : [];
  const backgroundCommands = Array.isArray(info.backgroundCommands) ? info.backgroundCommands : [];
  const summary = workerSummary(worker, matchedGate, effectiveStatus);
  const iconSvg = resolveWorkerIconSvg(win, worker);

  return {
    needsAttention,
    effectiveStatus,
    interactiveKind,
    isQuestion,
    actionVerb,
    actionTarget,
    waitingChildWork,
    primaryTone,
    summary,
    iconSvg,
    metaModel: {
      paneId: worker?.pane_id || '',
      serverId: String(worker?.server_id || ''),
      agentType: String(info.agentType || worker?.agent_type || '').trim(),
      metaItems,
      contextPct,
      contextLevel,
      updatedAt,
      startedAt,
      stateStartedAt,
      subagents,
      backgroundCommands,
      status: effectiveStatus,
    },
  };
}

function createTeamSplitActions(doc, worker, targetPaneId, onTeamAction) {
  const splits = createSplitActions(doc, (direction) => onTeamAction?.('join', { worker, direction, targetPaneId }), worker.place_mode);
  if (worker.place_mode === 'split-right' || worker.place_mode === 'split-bottom') {
    splits.append(createStageAction(doc, 'break', '收回到后台', STAGE_ACTION_ICONS.unstage,
      () => onTeamAction?.('break', { worker })));
  }
  return splits;
}

function appendWorkerActions(doc, parent, worker, matchedGate, status, onTeamAction, { anchorCard = null, onJump = null } = {}) {
  if (!matchedGate && status !== 'needs_you') return null;
  if (!matchedGate && worker?.pane_id && worker?.agentStatus?.interactivePrompt) {
    const parsed = parseStageInteractivePrompt(doc.defaultView, worker.agentStatus.interactivePrompt, {
      agentType: worker.agentStatus.agentType || worker.agent_type || '',
      toolName: worker.agentStatus.toolName || '',
      interactiveKind: worker.agentStatus.interactiveKind || '',
      reason: worker.agentStatus.reason || '',
      asyncAttention: Boolean(worker.agentStatus.asyncAttention),
    });
    if (parsed) {
      return appendPaneInteractiveActions(doc, parent, {
        paneId: worker.pane_id,
        serverId: worker.server_id || '',
        interactivePrompt: worker.agentStatus.interactivePrompt,
        interactiveKind: worker.agentStatus.interactiveKind || '',
        agentType: worker.agentStatus.agentType || worker.agent_type || '',
        toolName: worker.agentStatus.toolName || '',
        reason: worker.agentStatus.reason || '',
        asyncAttention: Boolean(worker.agentStatus.asyncAttention),
        updatedAt: worker.agentStatus.updatedAt || 0,
        stateStartedAt: worker.agentStatus.stateStartedAt || 0,
        anchorCard,
        onJump: onJump || (() => onTeamAction?.('join', { worker, direction: 'right' })),
      });
    }
  }
  const actions = doc.createElement('div');
  actions.className = 'seam-wing-actions';
  const choices = matchedGate?.options;
  const options = matchedGate
    ? (Array.isArray(choices) && choices.length ? choices.slice(0, 2) : ['确认'])
    : ['允许', '拒绝'];
  options.forEach((option, index) => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'am-btn' + (index === 0 ? ' is-primary' : (!matchedGate && index === 1 ? ' is-deny' : ''));
    button.textContent = String(option);
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      if (matchedGate) onTeamAction?.('resolve-gate', { gate: matchedGate, choice: String(option) });
      else onTeamAction?.('approve', { worker, allow: index === 0 });
    });
    actions.append(button);
  });
  parent.append(actions);
  return actions;
}

function createTeamWingCard(doc, worker, { gates = [], onTeamAction, onSelect, targetPaneId, canDrag = false, dragContext = null } = {}) {
  const status = teamWorkerStatus(doc, worker);
  const matchedGate = findWorkerGate(worker, gates);
  const {
    needsAttention,
    effectiveStatus,
    interactiveKind,
    isQuestion,
    actionVerb,
    actionTarget,
    waitingChildWork,
    primaryTone,
    summary,
    iconSvg,
    metaModel,
  } = resolveWorkerVisualMeta(doc.defaultView, worker, matchedGate, status);
  const isSplit = worker.place_mode === 'split-right' || worker.place_mode === 'split-bottom';

  const card = doc.createElement('div');
  card.className = 'seam-wing-card is-team'
    + (needsAttention ? ' is-needs-you' : '')
    + (isQuestion ? ' is-question' : '')
    + (isSplit ? ' is-split' : '');
  card.dataset.workerId = worker.id;
  if (worker.pane_id) card.dataset.paneId = worker.pane_id;
  if (worker.server_id) card.dataset.serverId = worker.server_id;
  card.dataset.status = effectiveStatus;
  if (interactiveKind) card.dataset.interactiveKind = interactiveKind;
  card.tabIndex = 0;
  card.setAttribute('aria-label', worker.name || worker.id);

  const head = doc.createElement('div');
  head.className = 'seam-wing-head';
  const title = doc.createElement('span');
  title.className = 'seam-wing-title';
  title.textContent = worker.name || worker.id;
  const wt = doc.createElement('span');
  wt.className = 'seam-wing-worktree';
  wt.textContent = shortWorktreeBadge(worker.worktree_path);
  wt.title = [worker.worktree_path, worker.branch].filter(Boolean).join(' · ');

  head.append(
    createStagePaneIcon(doc, {
      status: effectiveStatus,
      interactiveKind,
      unread: Boolean(worker?.agentStatus?.unread),
      updatedAt: metaModel.updatedAt,
      iconSvg,
    }),
    title,
    wt,
    createTeamSplitActions(doc, worker, targetPaneId, onTeamAction),
  );

  card.append(head);
  const { meta, hasMetaOther } = createCardMetaRow(doc, { model: metaModel, status: effectiveStatus, paneId: worker.pane_id || '' });
  const hasSummaryBody = Boolean(actionVerb || actionTarget || summary);
  const hasMetaRow = Boolean(worker.pane_id || hasMetaOther);
  if (hasSummaryBody || hasMetaRow) {
    const summaryEl = doc.createElement('div');
    summaryEl.className = 'seam-wing-summary is-' + primaryTone
      + (!hasSummaryBody && !hasMetaOther ? ' is-perf-only' : '');
    appendStageActionBadge(doc, summaryEl, {
      verb: actionVerb,
      target: actionTarget,
      waitingChildWork,
    });
    if (summary) {
      const text = doc.createElement('span');
      text.className = 'seam-wing-tail-text';
      text.textContent = summary;
      summaryEl.append(text);
    }
    if (hasMetaRow) {
      summaryEl.append(meta);
    }
    card.append(summaryEl);
  }
  if (ACTIVE_CHILD_STAGE_STATUSES.has(effectiveStatus)) {
    const childStrip = createStageChildStrip(doc, doc.defaultView, metaModel, 2, { anchorCard: card });
    if (childStrip) card.append(childStrip);
  }
  appendWorkerActions(doc, card, worker, matchedGate, status, onTeamAction, { anchorCard: card });

  const triggerTeamSelect = () => {
    if (worker.pane_id && typeof onSelect === 'function') {
      if (onSelect(worker.pane_id) !== false) return;
    }
    onTeamAction?.('join', { worker, direction: 'right', targetPaneId });
  };
  card.setAttribute('role', 'button');
  card.addEventListener('keydown', (event) => {
    if (event.target !== card || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    event.stopPropagation();
    triggerTeamSelect();
  });
  card.addEventListener('click', (event) => {
    if (event.target.closest('button')) return;
    event.stopPropagation();
    if (event.altKey) onTeamAction?.('join', { worker, direction: 'right', targetPaneId });
    else if (event.shiftKey) onTeamAction?.('join', { worker, direction: 'bottom', targetPaneId });
    else triggerTeamSelect();
  });
  if (canDrag && worker?.id && worker?.pane_id) {
    enableTeamWorkerDrag(card, worker, {
      getContext: () => dragContext,
      onMicroClick: (p) => {
        if (p.altKey) onTeamAction?.('join', { worker, direction: 'right', targetPaneId });
        else if (p.shiftKey) onTeamAction?.('join', { worker, direction: 'bottom', targetPaneId });
        else triggerTeamSelect();
      },
    });
  }

  return card;
}

export function dedupeBackgroundEntriesForTeam(bgEntries, teamWorkers = []) {
  const workerPaneIds = new Set(teamWorkers.map((worker) => worker?.pane_id).filter(Boolean));
  return bgEntries.filter((entry) => !workerPaneIds.has(entry.paneId));
}

function resolveCardTeam({ doc, activeEntry, teamWorkers, pendingGates, onTeamAction }) {
  const dock = doc.defaultView?.AnymuxTeamDock;
  const snapshot = dock?.getSnapshotForPane?.(activeEntry.paneId);
  return {
    workers: (Array.isArray(teamWorkers) ? teamWorkers : (snapshot?.workers || [])).filter(Boolean),
    gates: Array.isArray(pendingGates) ? pendingGates : (snapshot?.gates || []),
    onTeamAction: onTeamAction || ((action, payload) => dock?.performAction?.(action, payload)),
  };
}

function bindGroupCardSelection(card, groupModel, { onSelectGroup, onSelect, onSplitIn, onToggleSelect = null, realPaneIds = [] } = {}) {
  const triggerSelect = () => {
    if (typeof onSelectGroup === 'function') onSelectGroup(groupModel.groupId);
    else if (groupModel.primaryPaneId) onSelect?.(groupModel.primaryPaneId);
  };
  card.setAttribute('role', 'button');
  card.tabIndex = 0;
  card.addEventListener('keydown', (event) => {
    if (event.target !== card || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    event.stopPropagation();
    triggerSelect();
  });
  card.addEventListener('click', (event) => {
    if (event.target.closest('button, .seam-group-member-row')) return;
    event.stopPropagation();
    if (onToggleSelect && (event.metaKey || event.ctrlKey) && realPaneIds.length) {
      onToggleSelect(realPaneIds[0], { paneIds: realPaneIds, groupId: groupModel.groupId, additive: true });
      return;
    }
    if (groupModel.isImplicit && onSplitIn && groupModel.primaryPaneId) {
      if (event.altKey) {
        onSplitIn(groupModel.primaryPaneId, 'right');
        return;
      }
      if (event.shiftKey) {
        onSplitIn(groupModel.primaryPaneId, 'bottom');
        return;
      }
    }
    triggerSelect();
  });
}

function selectGroupAttentionMember(groupModel) {
  if (!groupModel?.hasNeedsYou) return null;
  const members = Array.isArray(groupModel.members) && groupModel.members.length
    ? groupModel.members
    : (Array.isArray(groupModel.visibleMembers) ? groupModel.visibleMembers : []);
  const gateWorker = members.find((m) => m && m.matchedGate && m.worker);
  if (gateWorker) return gateWorker;
  const promptMember = members.find((m) => (
    m && (m.status === 'needs_you' || m.needsAttention)
    && (m.interactivePrompt || m.worker?.agentStatus?.interactivePrompt)
    && (m.paneId || m.worker)
  ));
  if (promptMember) return promptMember;
  const anyNeedsYou = members.find((m) => (
    m && (m.status === 'needs_you' || m.needsAttention) && (m.paneId || m.worker)
  ));
  return anyNeedsYou || groupModel.primaryAttentionMember || null;
}

function appendGroupAttentionActions(doc, parent, groupModel, attnTarget, {
  onTeamAction = null,
  onSelectGroup = null,
  onSelectGroupMember = null,
  onSelect = null,
  anchorCard = null,
} = {}) {
  if (!attnTarget) return null;
  const jumpToMember = () => {
    if (typeof onSelectGroupMember === 'function') onSelectGroupMember(groupModel.groupId, attnTarget);
    else if (typeof onSelectGroup === 'function') onSelectGroup(groupModel.groupId);
    else if (attnTarget.paneId) onSelect?.(attnTarget.paneId);
    else if (attnTarget.worker) onTeamAction?.('join', { worker: attnTarget.worker, direction: 'right' });
  };
  const container = doc.createElement('div');
  container.className = 'seam-wing-attn-block';
  const memberCount = Number.isInteger(groupModel?.memberCount)
    ? groupModel.memberCount
    : (groupModel?.members?.length || groupModel?.visibleMembers?.length || 0);
  if (memberCount >= 2 && attnTarget.title) {
    const owner = doc.createElement('div');
    owner.className = 'seam-wing-attn-owner';
    owner.textContent = attnTarget.title;
    owner.title = attnTarget.title;
    container.append(owner);
  }
  let actionsEl = null;
  if (attnTarget.matchedGate && attnTarget.worker) {
    actionsEl = appendWorkerActions(doc, container, attnTarget.worker, attnTarget.matchedGate, attnTarget.status, onTeamAction, {
      anchorCard,
      onJump: jumpToMember,
    });
  } else if (attnTarget.worker) {
    const workerPrompt = attnTarget.interactivePrompt || attnTarget.worker.agentStatus?.interactivePrompt || '';
    if (attnTarget.paneId && workerPrompt) {
      const parsed = parseStageInteractivePrompt(doc.defaultView, workerPrompt, {
        agentType: attnTarget.agentType || attnTarget.worker.agentStatus?.agentType || attnTarget.worker.agent_type || '',
        toolName: attnTarget.toolName || attnTarget.worker.agentStatus?.toolName || '',
        interactiveKind: attnTarget.interactiveKind || attnTarget.worker.agentStatus?.interactiveKind || '',
        reason: attnTarget.excerpt || attnTarget.worker.agentStatus?.reason || '',
        asyncAttention: Boolean(attnTarget.asyncAttention ?? attnTarget.worker.agentStatus?.asyncAttention),
      });
      if (parsed) {
        actionsEl = appendPaneInteractiveActions(doc, container, {
          paneId: attnTarget.paneId,
          serverId: attnTarget.serverId || attnTarget.worker.server_id || '',
          interactivePrompt: workerPrompt,
          interactiveKind: attnTarget.interactiveKind || attnTarget.worker.agentStatus?.interactiveKind || '',
          agentType: attnTarget.agentType || attnTarget.worker.agentStatus?.agentType || attnTarget.worker.agent_type || '',
          toolName: attnTarget.toolName || attnTarget.worker.agentStatus?.toolName || '',
          reason: attnTarget.excerpt || attnTarget.worker.agentStatus?.reason || '',
          asyncAttention: Boolean(attnTarget.asyncAttention ?? attnTarget.worker.agentStatus?.asyncAttention),
          updatedAt: attnTarget.updatedAt || attnTarget.worker.agentStatus?.updatedAt || 0,
          stateStartedAt: attnTarget.stateStartedAt || attnTarget.worker.agentStatus?.stateStartedAt || 0,
          anchorCard,
          onJump: jumpToMember,
        });
      }
    }
    if (!actionsEl) {
      actionsEl = appendWorkerActions(doc, container, attnTarget.worker, null, attnTarget.status || 'needs_you', onTeamAction, {
        anchorCard,
        onJump: jumpToMember,
      });
    }
  } else if (attnTarget.paneId) {
    actionsEl = appendPaneInteractiveActions(doc, container, {
      paneId: attnTarget.paneId,
      serverId: attnTarget.serverId || '',
      interactivePrompt: attnTarget.interactivePrompt || '',
      interactiveKind: attnTarget.interactiveKind || '',
      agentType: attnTarget.agentType || '',
      toolName: attnTarget.toolName || '',
      reason: attnTarget.excerpt || '',
      asyncAttention: Boolean(attnTarget.asyncAttention),
      updatedAt: attnTarget.updatedAt || 0,
      stateStartedAt: attnTarget.stateStartedAt || 0,
      anchorCard,
      onJump: jumpToMember,
    });
  }
  if (!actionsEl) return null;
  parent.append(container);
  return container;
}

export function createGroupWingCard(doc, groupModel, {
  onSelect,
  onSelectGroup,
  onSelectGroupMember,
  onDissolveGroup,
  onSplitIn,
  onClosePane,
  onTeamAction,
  onToggleSelect = null,
  selectedPaneIds = null,
  enableDrag = false,
  isActive = false,
  activePaneId = null,
  stageGroup = null,
  paneIds = null,
  dragGroupId = null,
  getDragPayload = null,
} = {}) {
  const realPaneIds = collectRealGroupPaneIds(groupModel, stageGroup, paneIds);
  const selSet = selectedPaneIds instanceof Set
    ? selectedPaneIds
    : (Array.isArray(selectedPaneIds) ? new Set(selectedPaneIds) : null);
  const groupSelected = Boolean(selSet && realPaneIds.length && realPaneIds.every((id) => selSet.has(id)));
  const wrap = doc.createElement('div');
  wrap.className = 'seam-wing-group-wrap'
    + (isActive ? ' is-active' : '')
    + (groupSelected ? ' is-selected' : '');
  wrap.dataset.groupId = groupModel.groupId;
  wrap.dataset.status = groupModel.status;
  if (!groupModel.isImplicit) {
    wrap.dataset.stack = (realPaneIds.length >= 3 || groupModel.memberCount >= 3) ? '3' : '2';
  }
  wrap.dataset.flipId = groupModel.isImplicit && groupModel.primaryPaneId
    ? ('seam-pane-' + groupModel.primaryPaneId)
    : ('seam-group-' + groupModel.groupId);
  wrap.dataset.flipRole = 'wing';
  if (groupModel.isImplicit && groupModel.primaryPaneId) {
    wrap.dataset.paneId = groupModel.primaryPaneId;
  }

  const groupIsQuestion = Boolean(groupModel.hasQuestion || (groupModel.status === 'needs_you' && isQuestionInteractiveKind(groupModel.interactiveKind)));
  const card = doc.createElement('div');
  card.className = 'seam-wing-card is-pane-group'
    + (isActive ? ' is-active' : '')
    + (groupSelected ? ' is-selected' : '')
    + (groupModel.isImplicit ? ' is-implicit-group' : ' is-explicit-group')
    + (groupModel.hasTeam ? ' is-team' : '')
    + (groupModel.hasNeedsYou ? ' is-needs-you' : '')
    + (groupIsQuestion ? ' is-question' : '')
    + (groupModel.status === 'done' ? (groupModel.hasUnreadDone ? ' is-unread' : ' is-read') : '')
    + (groupModel.status === 'interrupted' ? (groupModel.hasUnreadInterrupted ? ' is-unread' : ' is-read') : '')
    + (groupModel.staleDone ? ' is-stale-done' : '');
  card.dataset.groupId = groupModel.groupId;
  card.dataset.status = groupModel.status;
  card.dataset.paneIds = realPaneIds.join(',');
  if (groupModel.interactiveKind) card.dataset.interactiveKind = groupModel.interactiveKind;
  if (groupModel.isImplicit && groupModel.primaryPaneId) {
    card.dataset.paneId = groupModel.primaryPaneId;
  }
  const groupServerId = (groupModel.members || groupModel.visibleMembers || []).find((m) => m?.serverId)?.serverId || '';
  if (groupServerId) card.dataset.serverId = groupServerId;
  card.setAttribute('aria-label', groupModel.title);
  if (isActive) card.setAttribute('aria-current', 'true');

  const head = doc.createElement('div');
  head.className = 'seam-wing-head';
  const checkBtn = createCardSelectCheck(doc, '选择窗格组', () => {
    if (realPaneIds.length) {
      onToggleSelect?.(realPaneIds[0], { paneIds: realPaneIds, groupId: groupModel.groupId, additive: true });
    }
  });
  if (groupSelected) checkBtn.setAttribute('aria-pressed', 'true');
  const title = doc.createElement('span');
  title.className = 'seam-wing-title';
  title.textContent = groupModel.title;
  head.append(
    checkBtn,
    createStagePaneIcon(doc, {
      status: groupModel.status,
      interactiveKind: groupModel.interactiveKind,
      unread: groupModel.hasUnreadDone || groupModel.hasUnreadInterrupted,
      staleDone: groupModel.staleDone,
      updatedAt: groupModel.updatedAt,
      size: 'sm',
    }),
    title,
  );

  if (groupModel.canDissolve && onDissolveGroup) {
    const splits = doc.createElement('span');
    splits.className = 'seam-wing-splits';
    splits.append(createStageAction(doc, 'dissolve', '解散窗格组', STAGE_ACTION_ICONS.dissolve,
      () => onDissolveGroup(groupModel.groupId), ' is-dissolve'));
    head.append(splits);
  } else if (groupModel.isImplicit && groupModel.primaryPaneId && (onSplitIn || onClosePane)) {
    head.append(createSplitActions(
      doc,
      onSplitIn ? (dir) => onSplitIn(groupModel.primaryPaneId, dir) : null,
      null,
      onClosePane ? () => onClosePane(groupModel.primaryPaneId) : null,
    ));
  }

  const count = doc.createElement('span');
  count.className = 'seam-group-count';
  count.textContent = String(groupModel.memberCount);
  head.append(count);
  const groupPaneIds = collectGroupMemberPaneIds(groupModel);
  if (groupPaneIds.length > 0) {
    const groupPerf = doc.createElement('span');
    groupPerf.className = 'seam-group-perf';
    groupPerf.dataset.perfGroup = groupPaneIds.join(',');
    groupPerf.dataset.perfVariant = 'group-pill';
    groupPerf.hidden = true;
    head.append(groupPerf);
  }
  card.append(head);

  const attnTarget = selectGroupAttentionMember(groupModel);
  const membersBox = doc.createElement('div');
  membersBox.className = 'seam-group-members';
  for (const member of (groupModel.visibleMembers || [])) {
    const isActiveMember = Boolean(isActive && activePaneId && member.paneId === activePaneId);
    const memberIsQuestion = Boolean(member.isQuestion || (member.status === 'needs_you' && isQuestionInteractiveKind(member.interactiveKind)));
    const isMemberSelected = Boolean(selSet && member.paneId && !member.isSubagent && selSet.has(member.paneId));
    const row = doc.createElement('div');
    row.className = 'seam-group-member-row'
      + (isActiveMember ? ' is-active' : '')
      + (isMemberSelected ? ' is-selected' : '')
      + (member.isSubagent && !member.unparented ? ' is-subagent' : '')
      + (member.status === 'needs_you' || member.needsAttention ? ' is-needs-you' : '')
      + (memberIsQuestion ? ' is-question' : '')
      + (member.status === 'failed' ? ' is-failed' : '')
      + (member.openUrl ? ' is-url' : '');
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    row.dataset.memberKey = member.key;
    if (member.paneId) row.dataset.paneId = member.paneId;
    if (member.serverId) row.dataset.serverId = member.serverId;
    if (member.worker?.id) row.dataset.workerId = member.worker.id;
    if (isActiveMember) row.setAttribute('aria-current', 'true');

    const triggerMember = () => {
      if (typeof onSelectGroupMember === 'function') onSelectGroupMember(groupModel.groupId, member);
      else if (typeof onSelectGroup === 'function') onSelectGroup(groupModel.groupId);
      else if (member.paneId) onSelect?.(member.paneId);
    };
    row.addEventListener('click', (event) => {
      if (event.target.closest('button')) return;
      event.stopPropagation();
      if (onToggleSelect && (event.metaKey || event.ctrlKey) && member.paneId && !member.isSubagent) {
        onToggleSelect(member.paneId, { paneIds: [member.paneId], additive: true });
        return;
      }
      triggerMember();
    });
    row.addEventListener('keydown', (event) => {
      if (event.target !== row || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      event.stopPropagation();
      triggerMember();
    });

    if (member.isSubagent && !member.unparented) {
      const branch = doc.createElement('span');
      branch.className = 'seam-member-branch';
      branch.setAttribute('aria-hidden', 'true');
      row.append(branch);
    }
    const nameEl = doc.createElement('span');
    nameEl.className = 'seam-member-name';
    nameEl.textContent = member.title;
    const excerptEl = doc.createElement('span');
    excerptEl.className = 'seam-member-excerpt';
    excerptEl.textContent = member.excerpt || '';
    row.append(
      createStagePaneIcon(doc, {
        status: member.status,
        interactiveKind: member.interactiveKind,
        unread: member.unread,
        staleDone: member.staleDone,
        updatedAt: member.updatedAt,
        iconSvg: member.iconSvg,
        size: 'sm',
      }),
      nameEl,
      excerptEl,
    );
    if (member.paneId) {
      const memberPerf = doc.createElement('span');
      memberPerf.className = 'seam-member-perf';
      memberPerf.dataset.perfPane = member.paneId;
      memberPerf.dataset.perfVariant = 'inline';
      memberPerf.hidden = true;
      row.append(memberPerf);
    }

    const isPrimaryAttnTarget = Boolean(
      attnTarget && (member === attnTarget || (member.key && attnTarget.key && member.key === attnTarget.key)),
    );
    if (member.needsAttention && member.worker && !isPrimaryAttnTarget && (member.matchedGate || !memberIsQuestion)) {
      const choiceLabel = member.matchedGate ? String(member.matchedGate.options?.[0] || '确认') : '允许';
      const actBtn = doc.createElement('button');
      actBtn.type = 'button';
      actBtn.className = 'am-btn is-primary';
      actBtn.textContent = choiceLabel;
      actBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        if (member.matchedGate) onTeamAction?.('resolve-gate', { gate: member.matchedGate, choice: choiceLabel });
        else onTeamAction?.('approve', { worker: member.worker, allow: true });
      });
      row.append(actBtn);
    }
    if (!groupModel.isImplicit && onClosePane && member.kind === 'pane' && member.paneId) {
      const closeBtn = createStageAction(
        doc,
        'close',
        '关闭窗格',
        STAGE_ACTION_ICONS.close,
        () => onClosePane(member.paneId),
        ' is-close seam-member-close',
      );
      closeBtn.dataset.paneId = member.paneId;
      row.append(closeBtn);
    }
    membersBox.append(row);
    if (
      ACTIVE_CHILD_STAGE_STATUSES.has(member.status)
      && ((Array.isArray(member.subagents) && member.subagents.length > 0)
        || (Array.isArray(member.backgroundCommands) && member.backgroundCommands.length > 0))
    ) {
      const memberChildStrip = createStageChildStrip(doc, doc.defaultView, member, 2, { anchorCard: card });
      if (memberChildStrip) {
        memberChildStrip.classList.add('is-group-member-children');
        if (member.isSubagent && !member.unparented) {
          memberChildStrip.classList.add('is-subagent-children');
        }
        membersBox.append(memberChildStrip);
      }
    }
  }
  if (groupModel.overflowCount > 0) {
    const more = doc.createElement('div');
    more.className = 'seam-group-member-more';
    more.textContent = '+' + groupModel.overflowCount;
    membersBox.append(more);
  }
  card.append(membersBox);

  if (groupModel.hasNeedsYou && attnTarget) {
    appendGroupAttentionActions(doc, card, groupModel, attnTarget, {
      onTeamAction,
      onSelectGroup,
      onSelectGroupMember,
      onSelect,
      anchorCard: card,
    });
  }

  bindGroupCardSelection(card, groupModel, { onSelectGroup, onSelect, onSplitIn: isActive ? null : onSplitIn, onToggleSelect, realPaneIds });
  const dragPrimaryPaneId = (groupModel.primaryPaneId && realPaneIds.includes(groupModel.primaryPaneId))
    ? groupModel.primaryPaneId
    : (realPaneIds[0] || '');
  if (enableDrag && dragPrimaryPaneId) {
    const isMultiPaneGroup = !groupModel.isImplicit && realPaneIds.length >= 2;
    const serializedGroup = isMultiPaneGroup && stageGroup ? serializeStageGroup(stageGroup) : null;
    const resolvedGroupId = isMultiPaneGroup ? (dragGroupId ?? groupModel.groupId ?? null) : null;
    const effectiveSplitIn = groupModel.isImplicit && !isActive ? onSplitIn : null;
    enablePaneDrag(card, dragPrimaryPaneId, {
      getPayload: () => {
        const base = typeof getDragPayload === 'function' ? getDragPayload() : getDragPayload;
        return {
          ...(base || {}),
          paneId: dragPrimaryPaneId,
          paneIds: realPaneIds,
          groupId: resolvedGroupId,
          stageGroup: serializedGroup,
        };
      },
      onMicroClick: (p) => {
        if (onToggleSelect && (p.metaKey || p.ctrlKey)) {
          if (p.memberRow && p.memberRow.isConnected && !p.memberRow.classList.contains('is-subagent') && p.memberRow.dataset.paneId) {
            onToggleSelect(p.memberRow.dataset.paneId, { paneIds: [p.memberRow.dataset.paneId], additive: true });
            return;
          }
          if (realPaneIds.length) {
            onToggleSelect(realPaneIds[0], { paneIds: realPaneIds, groupId: groupModel.groupId, additive: true });
            return;
          }
        }
        if (p.memberRow && p.memberRow.isConnected) {
          p.memberRow.click();
          return;
        }
        if (effectiveSplitIn && p.altKey) effectiveSplitIn(dragPrimaryPaneId, 'right');
        else if (effectiveSplitIn && p.shiftKey) effectiveSplitIn(dragPrimaryPaneId, 'bottom');
        else if (typeof onSelectGroup === 'function') onSelectGroup(groupModel.groupId);
        else onSelect?.(dragPrimaryPaneId);
      },
    });
  }
  wrap.append(card);
  return wrap;
}

function resolveWingItems(options, team) {
  if (Array.isArray(options.wingItems)) return options.wingItems;
  return dedupeBackgroundEntriesForTeam(options.bgEntries || [], team.workers).map((entry) => ({
    kind: 'pane',
    orderKey: 'pane:' + entry.paneId,
    minIndex: entry.meta?.index ?? 0,
    entry,
    cardModel: options.getCardModel?.(entry),
  }));
}

const wingCardCache = new WeakMap();
const wingAddSlotCache = new WeakMap();

function syncChildrenInPlace(container, desired) {
  const desiredSet = new Set(desired);
  for (const child of [...container.children]) {
    if (!desiredSet.has(child)) child.remove();
  }
  let cursor = container.firstElementChild;
  for (const want of desired) {
    if (cursor === want) {
      cursor = cursor.nextElementSibling;
    } else {
      container.insertBefore(want, cursor);
    }
  }
}

function buildWingCardSignature(entry, { model, status, isActive, enableDrag, hasOpenUrl, hasSplitIn, hasClosePane }) {
  const normStatus = normalizeStageStatus(status);
  const telemetryAt = model.updatedAt || model.startedAt;
  const showTime = Boolean(telemetryAt && TIMED_STAGE_STATUSES.has(normStatus));
  const subSig = Array.isArray(model.subagents)
    ? model.subagents.map((s) => (typeof s === 'string'
      ? s
      : [
        s?.id || s?.agentId || '',
        s?.name || '',
        s?.role || '',
        s?.label || '',
        s?.agentType || '',
        s?.status || s?.state || '',
        s?.toolDetail || '',
        s?.prompt || '',
        s?.lastMessage || '',
        s?.task || '',
        s?.toolName || '',
        s?.startedAt || 0,
      ]))
    : [];
  const bgSig = Array.isArray(model.backgroundCommands)
    ? model.backgroundCommands.map((b) => (typeof b === 'string'
      ? b
      : [b?.id || '', b?.label || b?.name || b?.command || '', b?.status || '', b?.startedAt || 0, b?.durationMs || 0, b?.expiresAt || 0]))
    : [];
  const needsYouTimestamps = normStatus === 'needs_you'
    ? [model.updatedAt || 0, model.stateStartedAt || 0, model.agentType || '', model.toolName || '', model.asyncAttention ? 1 : 0]
    : null;
  return JSON.stringify([
    entry.paneId || '',
    model.serverId || '',
    model.agentType || '',
    normStatus || '',
    model.interactiveKind || '',
    model.interactivePrompt || '',
    needsYouTimestamps,
    isActive ? 1 : 0,
    enableDrag ? 1 : 0,
    hasOpenUrl ? 1 : 0,
    hasSplitIn ? 1 : 0,
    hasClosePane ? 1 : 0,
    model.compact ? 1 : 0,
    model.unread ? 1 : 0,
    model.staleDone ? 1 : 0,
    (normStatus === 'done' && !model.unread && !model.staleDone) ? (model.updatedAt || 0) : 0,
    model.index ?? 0,
    model.title || '',
    model.iconSvg || '',
    model.openUrl || '',
    model.metaItems || [],
    subSig,
    bgSig,
    Number.isFinite(model.progress) ? model.progress : null,
    model.contextLevel || '',
    model.contextLevel ? Math.round(model.contextPct) : null,
    model.actionVerb || '',
    model.actionTarget || '',
    model.waitingChildWork ? 1 : 0,
    model.primaryText || '',
    model.primaryTone || '',
    showTime ? stageRelativeTime(telemetryAt) : '',
  ]);
}

function buildWingItemNodes(container, items, options) {
  const {
    doc,
    getStatus,
    getCardModel,
    onSelect,
    onSelectGroup,
    onSelectGroupMember,
    onDissolveGroup,
    onSplitIn,
    onOpenUrl,
    onClosePane,
    onDropOnStage,
    onTeamAction,
    onToggleSelect,
    selectedPaneIds = null,
    dragContext = null,
  } = options;
  const canDrag = dragContext ? (dragContext.canMovePane !== false) : Boolean(onDropOnStage);
  let cache = wingCardCache.get(container);
  if (!cache) {
    cache = new Map();
    wingCardCache.set(container, cache);
  }
  const usedKeys = new Set();
  const nodes = [];
  items.forEach((item) => {
    const isActive = Boolean(item.isActive);
    if (item.kind === 'group' && item.groupModel) {
      nodes.push(createGroupWingCard(doc, item.groupModel, {
        onSelect,
        onSelectGroup,
        onSelectGroupMember,
        onDissolveGroup: item.canDissolveActive === false ? null : onDissolveGroup,
        onSplitIn,
        onClosePane,
        onTeamAction,
        onToggleSelect,
        selectedPaneIds,
        enableDrag: canDrag,
        isActive,
        activePaneId: item.activePaneId || null,
        stageGroup: item.stageGroup || null,
        paneIds: item.paneIds || null,
        dragGroupId: item.dragGroupId !== undefined ? item.dragGroupId : item.groupModel.groupId,
        getDragPayload: () => dragContext,
      }));
      return;
    }
    const entry = item.entry || item;
    const rawStatus = getStatus?.(entry);
    const cardModel = item.cardModel || getCardModel?.(entry);
    const model = cardModel || buildPaneCardModel(entry, { status: rawStatus });
    const status = rawStatus ?? model.status;
    const enableDrag = canDrag;
    const key = entry.paneId ? `pane:${entry.paneId}` : null;
    const sig = key && !usedKeys.has(key)
      ? buildWingCardSignature(entry, {
        model,
        status,
        isActive,
        enableDrag,
        hasOpenUrl: Boolean(onOpenUrl),
        hasSplitIn: Boolean(onSplitIn),
        hasClosePane: Boolean(onClosePane),
      })
      : null;
    const cached = sig ? cache.get(key) : null;
    if (cached && cached.sig === sig && cached.el.ownerDocument === doc) {
      cached.handlers.onSelect = onSelect;
      cached.handlers.onSplitIn = onSplitIn;
      cached.handlers.onOpenUrl = onOpenUrl;
      cached.handlers.onClosePane = onClosePane;
      cached.handlers.onToggleSelect = onToggleSelect;
      cached.handlers.dragContext = dragContext;
      usedKeys.add(key);
      nodes.push(cached.el);
      return;
    }
    const handlers = { onSelect, onSplitIn, onOpenUrl, onClosePane, onToggleSelect, dragContext };
    const card = createWingCard(doc, entry, {
      status,
      cardModel: model,
      onSelect: onSelect ? (pid) => handlers.onSelect?.(pid) : null,
      onSplitIn: onSplitIn ? (pid, dir) => handlers.onSplitIn?.(pid, dir) : null,
      onOpenUrl: onOpenUrl ? (url) => handlers.onOpenUrl?.(url) : null,
      onClosePane: onClosePane ? (pid) => handlers.onClosePane?.(pid) : null,
      onToggleSelect: (pid, meta) => handlers.onToggleSelect?.(pid, meta),
      isSelected: Boolean(selectedPaneIds?.has?.(entry.paneId)),
      enableDrag,
      isActive,
      getDragPayload: () => handlers.dragContext,
    });
    if (sig) {
      cache.set(key, { el: card, sig, handlers });
      usedKeys.add(key);
    }
    nodes.push(card);
  });
  for (const key of [...cache.keys()]) {
    if (!usedKeys.has(key)) cache.delete(key);
  }
  return nodes;
}

function renderWingItems(container, items, options) {
  const nodes = buildWingItemNodes(container, items, options);
  syncChildrenInPlace(container, nodes);
}

function appendWingContents(wing, items, { workers, gates, onTeamAction }, options) {
  const { doc, activeEntry, onAddPane } = options;
  if (!workers.length) {
    const nodes = buildWingItemNodes(wing, items, { ...options, onTeamAction });
    if (onAddPane) {
      let cachedAdd = wingAddSlotCache.get(wing);
      if (!cachedAdd || cachedAdd.el.ownerDocument !== doc) {
        const handlers = { onAddPane };
        cachedAdd = {
          el: createAddPaneButton(doc, 'seam-wing-add-slot', 'standalone', (detail) => handlers.onAddPane?.(detail)),
          handlers,
        };
        wingAddSlotCache.set(wing, cachedAdd);
      } else {
        cachedAdd.handlers.onAddPane = onAddPane;
      }
      nodes.push(cachedAdd.el);
    } else {
      wingAddSlotCache.delete(wing);
    }
    syncChildrenInPlace(wing, nodes);
    return;
  }
  wingCardCache.delete(wing);
  wingAddSlotCache.delete(wing);
  wing.replaceChildren();
  const canDrag = options.dragContext ? (options.dragContext.canMovePane !== false) : Boolean(options.onDropOnStage);
  const teamGroup = doc.createElement('div');
  teamGroup.className = 'seam-wing-group is-team-group';
  workers.forEach((worker) => teamGroup.append(createTeamWingCard(doc, worker, {
    gates,
    onTeamAction,
    onSelect: options.onSelect,
    targetPaneId: activeEntry.paneId,
    canDrag,
    dragContext: options.dragContext || null,
  })));
  wing.append(teamGroup);

  let paneGroup = wing;
  if (items.length) {
    const rule = doc.createElement('div');
    rule.className = 'seam-wing-gap-rule';
    rule.setAttribute('aria-hidden', 'true');
    paneGroup = doc.createElement('div');
    paneGroup.className = 'seam-wing-group is-pane-group';
    wing.append(rule, paneGroup);
    renderWingItems(paneGroup, items, { ...options, onTeamAction });
  }
  if (onAddPane) paneGroup.append(createAddPaneButton(doc, 'seam-wing-add-slot', 'standalone', onAddPane));
}

const cockpitViews = new WeakMap();

export function cancelWorkplaneDrag() {}

function mountStageContent(stage, { activeEntry, stageNode, renderStageNode }) {
  const active = activeEntry.el;
  active.dataset.flipId = 'seam-pane-' + activeEntry.paneId;
  active.dataset.flipRole = 'main';
  const content = stageNode && renderStageNode?.(stageNode);
  if (content) {
    stage.append(content);
  } else {
    active.style.flex = '1 1 auto';
    stage.append(active);
  }
}

function stageDragPayload(transfer, win = null) {
  const liveDrag = win?.__anymuxPaneDrag?.kind === 'stage-pane' && typeof win.__anymuxPaneDrag.paneId === 'string'
    ? win.__anymuxPaneDrag
    : null;
  if (transfer) {
    try {
      const data = JSON.parse(transfer.getData(STAGE_PANE_MIME) || 'null');
      if (data?.kind === 'stage-pane' && typeof data.paneId === 'string') {
        if (liveDrag && liveDrag.paneId === data.paneId) {
          return { ...liveDrag, ...data };
        }
        return data;
      }
    } catch {
      // Fall back to the plain text payload if the custom data is unreadable.
    }
    const text = transfer.getData('text/plain');
    if (text?.startsWith(STAGE_PANE_PREFIX)) {
      const paneId = text.slice(STAGE_PANE_PREFIX.length);
      if (liveDrag && liveDrag.paneId === paneId) return liveDrag;
      return { kind: 'stage-pane', paneId };
    }
  }
  return liveDrag;
}

function stageDragPaneId(transfer) {
  return stageDragPayload(transfer)?.paneId || '';
}

function isForeignStageDrag(payload, dragContext) {
  if (!payload || !dragContext) return false;
  if (payload.serverId && dragContext.serverId && payload.serverId !== dragContext.serverId) return true;
  if (payload.windowId && dragContext.windowId && payload.windowId !== dragContext.windowId) return true;
  return false;
}

function readDockDrag(transfer, win) {
  if (win?.__anymuxDockDrag && win.__anymuxDockDrag.kind === 'dock-tab') return win.__anymuxDockDrag;
  const raw = transfer?.getData?.(DOCK_TAB_MIME) || '';
  if (raw && win?.FilePreview?.listDockTabs) {
    return win.FilePreview.listDockTabs().find((item) => String(item.tabId) === String(raw)) || null;
  }
  return null;
}

function readTeamWorkerDrag(transfer, win = null, workers = null) {
  const list = Array.isArray(workers) ? workers : [];
  const resolveWorker = (id) => list.find((w) => String(w?.id || '') === String(id || '')) || null;
  const liveDrag = win?.__anymuxTeamWorkerDrag?.kind === 'stage-team-worker' && win.__anymuxTeamWorkerDrag.workerId
    ? win.__anymuxTeamWorkerDrag
    : null;
  if (transfer) {
    try {
      const data = JSON.parse(transfer.getData(STAGE_TEAM_WORKER_MIME) || 'null');
      if (data?.kind === 'stage-team-worker' && data.workerId) {
        const merged = liveDrag && String(liveDrag.workerId) === String(data.workerId)
          ? { ...liveDrag, ...data }
          : data;
        return merged.worker ? merged : { ...merged, worker: resolveWorker(merged.workerId) };
      }
    } catch {
      // Fall back to the plain text payload if the custom data is unreadable.
    }
    const text = transfer.getData('text/plain');
    if (text?.startsWith(STAGE_TEAM_WORKER_PREFIX)) {
      const workerId = text.slice(STAGE_TEAM_WORKER_PREFIX.length);
      if (liveDrag && String(liveDrag.workerId) === String(workerId)) return liveDrag;
      if (workerId) {
        const worker = resolveWorker(workerId);
        return { kind: 'stage-team-worker', workerId, paneId: worker?.pane_id || '', worker };
      }
    }
  }
  if (!liveDrag) return null;
  return liveDrag.worker ? liveDrag : { ...liveDrag, worker: resolveWorker(liveDrag.workerId) };
}

function bindStageDrop(stage, view) {
  let bpLayer = null;
  let prevTarget = null;
  const bpSlots = new Map();

  const clear = () => {
    prevTarget = null;
    bpSlots.clear();
    bpLayer?.remove();
    bpLayer = null;
  };

  const resolveLeafRects = () => {
    const out = [];
    for (const pane of stage.querySelectorAll('.seam-pane[data-pane-id]')) {
      if (pane.closest('.seam-stage-ghost-pane')) continue;
      const pid = pane.dataset.paneId;
      if (!pid) continue;
      const rect = pane.getBoundingClientRect();
      if (!(rect.width > 0 && rect.height > 0)) continue;
      const railHeight = pane.querySelector('.seam-rail')?.getBoundingClientRect().height || 0;
      const title = pane.querySelector('.pane-title')?.textContent?.trim() || pid;
      out.push({ paneId: pid, el: pane, rect, railHeight, title });
    }
    if (!out.length && view.options?.activeEntry?.paneId) {
      const rect = stage.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const pid = view.options.activeEntry.paneId;
        const railHeight = stage.querySelector('.seam-rail')?.getBoundingClientRect().height || 0;
        out.push({
          paneId: pid,
          el: stage,
          rect,
          railHeight,
          title: paneDisplayLabel(view.options.activeEntry) || pid,
        });
      }
    }
    return out;
  };

  const upsertBpSlot = (key, box, { title = '', incoming = false, replace = false } = {}) => {
    const doc = stage.ownerDocument;
    let slot = bpSlots.get(key);
    if (!slot) {
      slot = doc.createElement('div');
      slot.className = 'seam-bp-slot';
      const lbl = doc.createElement('span');
      lbl.className = 'seam-bp-label';
      slot.append(lbl);
      bpLayer.append(slot);
      bpSlots.set(key, slot);
    }
    slot.classList.toggle('is-incoming', Boolean(incoming));
    slot.classList.toggle('is-replace', Boolean(replace));
    const lbl = slot.firstElementChild;
    if (lbl && lbl.textContent !== title) lbl.textContent = title;
    Object.assign(slot.style, {
      left: Math.round(box.left) + 'px',
      top: Math.round(box.top) + 'px',
      width: Math.max(24, Math.round(box.width)) + 'px',
      height: Math.max(24, Math.round(box.height)) + 'px',
    });
  };

  const showBlueprint = (stageRect, leafRects, targetInfo, incomingTitle, dropKind = null) => {
    const doc = stage.ownerDocument;
    if (!bpLayer) {
      bpLayer = doc.createElement('div');
      bpLayer.className = 'seam-bp-layer seam-stage-drop-overlay';
      bpLayer.setAttribute('aria-hidden', 'true');
    }
    if (bpLayer.parentNode !== stage) stage.append(bpLayer);
    bpLayer.dataset.zone = targetInfo.zone;
    bpLayer.dataset.scope = targetInfo.scope;
    bpLayer.dataset.targetPaneId = targetInfo.targetPaneId || '';
    if (dropKind) bpLayer.dataset.dropKind = dropKind;
    else delete bpLayer.dataset.dropKind;

    const w = Math.max(1, stageRect.width);
    const h = Math.max(1, stageRect.height);
    const rel = (r) => ({
      left: r.left - stageRect.left,
      top: r.top - stageRect.top,
      width: r.width,
      height: r.height,
    });
    const wantedKeys = new Set(['incoming']);

    if (targetInfo.scope === 'root') {
      const zone = targetInfo.zone;
      let incBox;
      const scaleExisting = (box) => {
        if (zone === 'left') return { left: w * 0.5 + box.left * 0.5, top: box.top, width: box.width * 0.5, height: box.height };
        if (zone === 'right') return { left: box.left * 0.5, top: box.top, width: box.width * 0.5, height: box.height };
        if (zone === 'top') return { left: box.left, top: h * 0.5 + box.top * 0.5, width: box.width, height: box.height * 0.5 };
        return { left: box.left, top: box.top * 0.5, width: box.width, height: box.height * 0.5 };
      };
      if (zone === 'left') incBox = { left: 0, top: 0, width: w * 0.5, height: h };
      else if (zone === 'right') incBox = { left: w * 0.5, top: 0, width: w * 0.5, height: h };
      else if (zone === 'top') incBox = { left: 0, top: 0, width: w, height: h * 0.5 };
      else incBox = { left: 0, top: h * 0.5, width: w, height: h * 0.5 };
      for (const leaf of leafRects) {
        const key = 'leaf:' + leaf.paneId;
        wantedKeys.add(key);
        upsertBpSlot(key, scaleExisting(rel(leaf.rect)), { title: leaf.title });
      }
      upsertBpSlot('incoming', incBox, { title: incomingTitle, incoming: true });
    } else {
      const targetLeaf = leafRects.find((item) => item.paneId === targetInfo.targetPaneId) || leafRects[0];
      const base = targetLeaf ? rel(targetLeaf.rect) : { left: 0, top: 0, width: w, height: h };
      const zone = targetInfo.zone;
      for (const leaf of leafRects) {
        if (leaf === targetLeaf) continue;
        const key = 'leaf:' + leaf.paneId;
        wantedKeys.add(key);
        upsertBpSlot(key, rel(leaf.rect), { title: leaf.title });
      }
      if (zone === 'center') {
        upsertBpSlot('incoming', base, { title: incomingTitle, incoming: true, replace: true });
      } else {
        let keepBox;
        let incBox;
        if (zone === 'left') {
          incBox = { left: base.left, top: base.top, width: base.width * 0.5, height: base.height };
          keepBox = { left: base.left + base.width * 0.5, top: base.top, width: base.width * 0.5, height: base.height };
        } else if (zone === 'right') {
          keepBox = { left: base.left, top: base.top, width: base.width * 0.5, height: base.height };
          incBox = { left: base.left + base.width * 0.5, top: base.top, width: base.width * 0.5, height: base.height };
        } else if (zone === 'top') {
          incBox = { left: base.left, top: base.top, width: base.width, height: base.height * 0.5 };
          keepBox = { left: base.left, top: base.top + base.height * 0.5, width: base.width, height: base.height * 0.5 };
        } else {
          keepBox = { left: base.left, top: base.top, width: base.width, height: base.height * 0.5 };
          incBox = { left: base.left, top: base.top + base.height * 0.5, width: base.width, height: base.height * 0.5 };
        }
        if (targetLeaf) {
          const key = 'leaf:' + targetLeaf.paneId;
          wantedKeys.add(key);
          upsertBpSlot(key, keepBox, { title: targetLeaf.title });
        }
        upsertBpSlot('incoming', incBox, { title: incomingTitle, incoming: true });
      }
    }
    for (const [key, node] of bpSlots.entries()) {
      if (!wantedKeys.has(key)) {
        node.remove();
        bpSlots.delete(key);
      }
    }
  };

  const resolveTeamState = () => (view.options?.activeEntry
    ? resolveCardTeam(view.options)
    : { workers: view.options?.teamWorkers || [], gates: view.options?.pendingGates || [], onTeamAction: view.options?.onTeamAction });

  const resolveIncomingTitle = (paneId, paneIds = [], fallback = '') => {
    if (Array.isArray(paneIds) && paneIds.length >= 2) return fallback || ('窗格组 (' + paneIds.length + ')');
    const card = paneId ? view.layout?.querySelector?.(`.seam-wing-card[data-pane-id="${paneId}"] .seam-wing-title`) : null;
    if (card?.textContent?.trim()) return card.textContent.trim();
    const onStage = paneId ? stage.querySelector(`.seam-pane[data-pane-id="${paneId}"] .pane-title`) : null;
    return onStage?.textContent?.trim() || fallback || paneId || '新窗格';
  };

  const targetAt = (event, sourcePaneIds = []) => {
    const stageRect = stage.getBoundingClientRect();
    const leafRects = resolveLeafRects();
    const targetInfo = resolveStageDropTarget({
      stageRect,
      leafRects,
      clientX: event.clientX,
      clientY: event.clientY,
      sourcePaneIds,
      prevTarget,
      railHeight: leafRects[0]?.railHeight || 0,
      edgeRatio: 0.32,
      hysteresis: 0.035,
    });
    return { stageRect, leafRects, targetInfo };
  };

  stage.addEventListener('dragover', (event) => {
    const transfer = event.dataTransfer;
    const win = stage.ownerDocument?.defaultView;
    const dockDrag = readDockDrag(transfer, win);
    if (dockDrag && view.options.onDropDockTab && transfer) {
      const { stageRect, leafRects, targetInfo } = targetAt(event, []);
      if (!targetInfo?.zone) {
        clear();
        return;
      }
      prevTarget = targetInfo;
      event.preventDefault();
      transfer.dropEffect = 'move';
      const label = dockDrag.label || dockDrag.path || '文档标签';
      showBlueprint(stageRect, leafRects, targetInfo, label, 'dock-tab');
      return;
    }
    const dragContext = view.options.dragContext || null;
    const team = resolveTeamState();
    const teamDrag = readTeamWorkerDrag(transfer, win, team.workers);
    const hasTeamMime = Array.from(transfer?.types || []).includes(STAGE_TEAM_WORKER_MIME);
    if (teamDrag || hasTeamMime) {
      if (!transfer || isForeignStageDrag(teamDrag, dragContext)
        || (!view.options.onDropOnStage && typeof team.onTeamAction !== 'function')) {
        clear();
        return;
      }
      const srcIds = teamDrag?.paneId ? [teamDrag.paneId] : [];
      const { stageRect, leafRects, targetInfo } = targetAt(event, srcIds);
      if (!targetInfo?.zone || (targetInfo.scope === 'leaf' && teamDrag?.paneId && teamDrag.paneId === targetInfo.targetPaneId)) {
        clear();
        return;
      }
      prevTarget = targetInfo;
      event.preventDefault();
      transfer.dropEffect = 'move';
      showBlueprint(stageRect, leafRects, targetInfo, teamDrag?.worker?.name || teamDrag?.workerId || '子代理');
      return;
    }
    const liveDrag = win?.__anymuxPaneDrag?.kind === 'stage-pane' ? win.__anymuxPaneDrag : null;
    const dragInfo = liveDrag || stageDragPayload(transfer, null);
    if (!view.options.onDropOnStage || !transfer ||
        (!Array.from(transfer.types || []).includes(STAGE_PANE_MIME) && !stageDragPaneId(transfer) && !liveDrag)) {
      clear();
      return;
    }
    if (isForeignStageDrag(dragInfo, dragContext)) {
      clear();
      return;
    }
    const srcIds = Array.isArray(dragInfo?.paneIds) && dragInfo.paneIds.length
      ? dragInfo.paneIds
      : (dragInfo?.paneId ? [dragInfo.paneId] : []);
    const { stageRect, leafRects, targetInfo } = targetAt(event, srcIds);
    if (!targetInfo?.zone) {
      clear();
      return;
    }
    prevTarget = targetInfo;
    event.preventDefault();
    transfer.dropEffect = 'move';
    const incomingTitle = resolveIncomingTitle(dragInfo?.paneId, srcIds);
    showBlueprint(stageRect, leafRects, targetInfo, incomingTitle);
  });

  stage.addEventListener('dragleave', (event) => {
    if (!event.relatedTarget || !stage.contains(event.relatedTarget)) clear();
  });
  (view.layout || view.stage).addEventListener('dragend', clear);

  stage.addEventListener('drop', (event) => {
    const rememberedPrev = prevTarget;
    clear();
    const { onDropOnStage, onDropDockTab, dragContext = null } = view.options;
    const win = stage.ownerDocument?.defaultView;
    const dockDrag = readDockDrag(event.dataTransfer, win);
    if (dockDrag && onDropDockTab && event.dataTransfer) {
      prevTarget = rememberedPrev;
      const { targetInfo } = targetAt(event, []);
      prevTarget = null;
      const targetPaneId = targetInfo?.targetPaneId || view.options?.activeEntry?.paneId;
      if (!targetInfo?.zone || !targetPaneId) return;
      event.preventDefault();
      event.stopPropagation();
      if (win) win.__anymuxDockDrag = null;
      if (targetInfo.scope === 'root') {
        onDropDockTab({ dockDrag, targetPaneId, zone: targetInfo.zone, scope: 'root' });
      } else {
        onDropDockTab({ dockDrag, targetPaneId, zone: targetInfo.zone });
      }
      return;
    }
    const team = resolveTeamState();
    const teamDrag = readTeamWorkerDrag(event.dataTransfer, win, team.workers);
    if (teamDrag) {
      if (win && win.__anymuxTeamWorkerDrag?.kind === 'stage-team-worker') {
        win.__anymuxTeamWorkerDrag = null;
      }
      if (!event.dataTransfer || isForeignStageDrag(teamDrag, dragContext)) return;
      const srcIds = teamDrag.paneId ? [teamDrag.paneId] : [];
      prevTarget = rememberedPrev;
      const { targetInfo } = targetAt(event, srcIds);
      prevTarget = null;
      const targetPaneId = targetInfo?.targetPaneId || view.options?.activeEntry?.paneId;
      if (!targetInfo?.zone || !targetPaneId || (targetInfo.scope === 'leaf' && teamDrag.paneId && teamDrag.paneId === targetPaneId)) return;
      event.preventDefault();
      event.stopPropagation();
      const handled = teamDrag.paneId && typeof onDropOnStage === 'function'
        ? (targetInfo.scope === 'root'
          ? onDropOnStage(teamDrag.paneId, targetPaneId, targetInfo.zone, { scope: 'root' })
          : onDropOnStage(teamDrag.paneId, targetPaneId, targetInfo.zone))
        : false;
      if (handled) return;
      const worker = teamDrag.worker
        || team.workers.find((item) => String(item?.id || '') === String(teamDrag.workerId || ''));
      if (!worker || typeof team.onTeamAction !== 'function') return;
      const direction = ['left', 'right', 'top', 'bottom'].includes(targetInfo.zone) ? targetInfo.zone : 'right';
      team.onTeamAction('join', { worker, direction, targetPaneId });
      return;
    }
    if (!onDropOnStage || !event.dataTransfer) return;
    const payload = stageDragPayload(event.dataTransfer, stage.ownerDocument?.defaultView);
    if (!payload || isForeignStageDrag(payload, dragContext)) return;
    const srcIds = Array.isArray(payload.paneIds) && payload.paneIds.length
      ? payload.paneIds
      : (payload.paneId ? [payload.paneId] : []);
    const paneId = payload.paneId || srcIds[0] || '';
    prevTarget = rememberedPrev;
    const { targetInfo } = targetAt(event, srcIds);
    prevTarget = null;
    if (!paneId || !targetInfo?.zone) return;
    const targetPaneId = targetInfo.targetPaneId || view.options?.activeEntry?.paneId || '';
    if (targetInfo.scope === 'leaf' && srcIds.includes(targetPaneId)) return;
    event.preventDefault();
    event.stopPropagation();
    const isMultiPane = srcIds.length >= 2 && Boolean(payload.stageGroup);
    if (isMultiPane || targetInfo.scope === 'root') {
      onDropOnStage(paneId, targetPaneId, targetInfo.zone, {
        scope: targetInfo.scope,
        paneIds: srcIds,
        groupId: payload.groupId || null,
        stageGroup: payload.stageGroup || null,
      });
    } else {
      onDropOnStage(paneId, targetPaneId, targetInfo.zone);
    }
  });
}

function resolveViewSelectedSet(view) {
  const opt = view?.options?.selectedPaneIds;
  if (opt instanceof Set) return opt;
  if (Array.isArray(opt)) return new Set(opt.filter(Boolean));
  if (!view.localSelectedIds) view.localSelectedIds = new Set();
  return view.localSelectedIds;
}

function syncContainerSelectionClasses(container, selectedSet) {
  if (!container) return;
  for (const card of container.querySelectorAll('.seam-wing-card[data-pane-id]')) {
    if (card.classList.contains('is-pane-group')) continue;
    const selected = selectedSet.has(card.dataset.paneId);
    card.classList.toggle('is-selected', selected);
    card.querySelector('.seam-card-check')?.setAttribute('aria-pressed', String(selected));
  }
  for (const wrap of container.querySelectorAll('.seam-wing-group-wrap')) {
    const card = wrap.querySelector('.seam-wing-card.is-pane-group');
    const ids = String(card?.dataset?.paneIds || '').split(',').filter(Boolean);
    const groupSelected = ids.length > 0 && ids.every((id) => selectedSet.has(id));
    wrap.classList.toggle('is-selected', groupSelected);
    if (card) {
      card.classList.toggle('is-selected', groupSelected);
      card.querySelector('.seam-card-check')?.setAttribute('aria-pressed', String(groupSelected));
    }
    for (const row of wrap.querySelectorAll('.seam-group-member-row[data-pane-id]')) {
      if (row.classList.contains('is-subagent')) continue;
      row.classList.toggle('is-selected', selectedSet.has(row.dataset.paneId));
    }
  }
}

function renderBatchBar(batchBar, view) {
  if (!batchBar) return;
  const doc = batchBar.ownerDocument;
  const selected = [...resolveViewSelectedSet(view)];
  if (!selected.length) {
    batchBar.hidden = true;
    batchBar.replaceChildren();
    return;
  }
  batchBar.hidden = false;
  const layoutMode = view.batchLayoutMode || 'grid';
  const stageIds = new Set(collectStagePaneIds(view.options?.stageNode));
  const stagedSelected = selected.filter((id) => stageIds.has(id));
  const canUnstageSome = stagedSelected.length > 0 && (stageIds.size - stagedSelected.length) >= 1;

  batchBar.replaceChildren();
  const topRow = doc.createElement('div');
  topRow.className = 'seam-batch-row';
  const countEl = doc.createElement('span');
  countEl.className = 'seam-batch-count';
  countEl.textContent = '已选 ' + selected.length;
  const clearBtn = doc.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'seam-batch-close';
  clearBtn.title = '取消多选';
  clearBtn.setAttribute('aria-label', '取消多选');
  clearBtn.textContent = '×';
  clearBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    if (typeof view.options?.onClearSelection === 'function') {
      view.options.onClearSelection();
    } else {
      resolveViewSelectedSet(view).clear();
      refreshWingSelectionVisuals(view);
    }
  });
  topRow.append(countEl, clearBtn);

  const modesRow = doc.createElement('div');
  modesRow.className = 'seam-batch-modes';
  [['grid', '网格'], ['row', '横排'], ['col', '竖排']].forEach(([mode, label]) => {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'seam-batch-pill' + (layoutMode === mode ? ' is-active' : '');
    btn.dataset.batchLayout = mode;
    btn.textContent = label;
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      view.batchLayoutMode = mode;
      renderBatchBar(batchBar, view);
    });
    modesRow.append(btn);
  });

  const actionRow = doc.createElement('div');
  actionRow.className = 'seam-batch-actions';
  const applyBtn = doc.createElement('button');
  applyBtn.type = 'button';
  applyBtn.className = 'seam-batch-apply';
  applyBtn.disabled = selected.length < 2;
  applyBtn.textContent = '均匀排布';
  applyBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    if (selected.length < 2) return;
    view.options?.onApplyBatchLayout?.(selected, view.batchLayoutMode || 'grid');
  });
  actionRow.append(applyBtn);

  if (canUnstageSome && typeof view.options?.onUnstageSelection === 'function') {
    const unstageBtn = doc.createElement('button');
    unstageBtn.type = 'button';
    unstageBtn.className = 'seam-batch-pill';
    unstageBtn.textContent = '移回侧边';
    unstageBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      view.options.onUnstageSelection(stagedSelected);
    });
    actionRow.append(unstageBtn);
  }

  batchBar.append(topRow, modesRow, actionRow);
}

function refreshWingSelectionVisuals(view) {
  if (!view) return;
  const sel = resolveViewSelectedSet(view);
  const targets = [view.wingScroll, view.rightWing, view.drawer].filter(Boolean);
  for (const el of targets) syncContainerSelectionClasses(el, sel);
  renderBatchBar(view.batchBar, view);
}

function bindWingInteractions(wing, scrollEl, view) {
  const doc = wing.ownerDocument;
  const win = doc.defaultView;
  let dropSlot = null;

  const removeDropSlot = () => {
    dropSlot?.remove();
    dropSlot = null;
  };

  const resolveStageDropPaneId = (transfer) => {
    const liveDrag = win?.__anymuxPaneDrag?.kind === 'stage-pane' ? win.__anymuxPaneDrag : null;
    const info = liveDrag || stageDragPayload(transfer, win);
    if (!info || isForeignStageDrag(info, view.options?.dragContext || null)) return '';
    if (Array.isArray(info.paneIds) && info.paneIds.length >= 2) return '';
    const pid = info.paneId || '';
    if (!pid) return '';
    const stageIds = collectStagePaneIds(view.options?.stageNode);
    if (!stageIds.has(pid) || stageIds.size <= 1) return '';
    return pid;
  };

  wing.addEventListener('dragover', (event) => {
    if (!view.options?.onUnstagePane) return;
    const pid = resolveStageDropPaneId(event.dataTransfer);
    if (!pid) {
      removeDropSlot();
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    if (!dropSlot) {
      dropSlot = doc.createElement('div');
      dropSlot.className = 'seam-wing-drop-slot wing-drop-slot';
      dropSlot.setAttribute('aria-hidden', 'true');
      dropSlot.textContent = '松手退回侧翼';
    }
    const cards = [...scrollEl.querySelectorAll(':scope > .seam-wing-card, :scope > .seam-wing-group-wrap')];
    let beforeNode = scrollEl.querySelector(':scope > .seam-wing-add-slot') || null;
    for (const card of cards) {
      const r = card.getBoundingClientRect();
      if (event.clientY < r.top + r.height / 2) {
        beforeNode = card;
        break;
      }
    }
    if (beforeNode) scrollEl.insertBefore(dropSlot, beforeNode);
    else scrollEl.append(dropSlot);
  });

  wing.addEventListener('dragleave', (event) => {
    if (!event.relatedTarget || !wing.contains(event.relatedTarget)) removeDropSlot();
  });
  wing.addEventListener('dragend', removeDropSlot);
  wing.addEventListener('drop', (event) => {
    const pid = resolveStageDropPaneId(event.dataTransfer);
    removeDropSlot();
    if (!pid || !view.options?.onUnstagePane) return;
    event.preventDefault();
    event.stopPropagation();
    view.options.onUnstagePane(pid);
  });

  // Wing marquee lasso multi-select on empty space inside wing
  wing.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 && event.button !== undefined) return;
    if (event.target.closest('.seam-wing-card, .seam-wing-group-wrap, button, .seam-batch-bar, .seam-wing-nav-slot, .seam-wing-add-slot')) {
      return;
    }
    const startX = Number(event.clientX) || 0;
    const startY = Number(event.clientY) || 0;
    let lasso = null;
    let moved = false;

    const cleanup = () => {
      win?.removeEventListener?.('pointermove', onMove, true);
      win?.removeEventListener?.('pointerup', onUp, true);
      win?.removeEventListener?.('pointercancel', onUp, true);
      lasso?.remove();
      lasso = null;
    };

    const rectsOverlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

    const onMove = (ev) => {
      const curX = Number(ev.clientX) || 0;
      const curY = Number(ev.clientY) || 0;
      if (!moved && Math.hypot(curX - startX, curY - startY) < 6) return;
      moved = true;
      const wr = wing.getBoundingClientRect();
      if (!lasso) {
        lasso = doc.createElement('div');
        lasso.className = 'seam-wing-marquee wing-marquee';
        wing.append(lasso);
      }
      const left = Math.min(startX, curX);
      const right = Math.max(startX, curX);
      const top = Math.min(startY, curY);
      const bottom = Math.max(startY, curY);
      Object.assign(lasso.style, {
        left: (left - wr.left) + 'px',
        top: (top - wr.top) + 'px',
        width: (right - left) + 'px',
        height: (bottom - top) + 'px',
      });
      const box = { left, right, top, bottom };
      const picked = new Set();
      for (const el of scrollEl.querySelectorAll('.seam-wing-card[data-pane-id], .seam-wing-card.is-pane-group')) {
        const cr = el.getBoundingClientRect();
        if (!rectsOverlap(box, cr)) continue;
        if (el.classList.contains('is-pane-group')) {
          String(el.dataset.paneIds || '').split(',').filter(Boolean).forEach((id) => picked.add(id));
        } else if (el.dataset.paneId) {
          picked.add(el.dataset.paneId);
        }
      }
      if (typeof view.options?.onSetSelection === 'function') {
        view.options.onSetSelection([...picked]);
      } else {
        view.localSelectedIds = picked;
        refreshWingSelectionVisuals(view);
      }
    };

    const onUp = () => cleanup();
    win?.addEventListener?.('pointermove', onMove, true);
    win?.addEventListener?.('pointerup', onUp, true);
    win?.addEventListener?.('pointercancel', onUp, true);
  });
}

function bindWingHover(wing, view) {
  wing.addEventListener('pointerenter', () => {
    view.hovered = wing;
    view.options.onHoverFreezeChange?.(true);
  });
  wing.addEventListener('pointerleave', () => {
    if (view.hovered !== wing) return;
    view.hovered = null;
    view.options.onHoverFreezeChange?.(false);
  });
}

function updateEdgeControls(view, items, team, preRead = null, edgeSide = 'right') {
  const { doc, edgeOpen, onSelect, onSelectGroup, getStatus, onAddPane } = view.options;
  let { zone, strip, drawer, railNavSlot } = view;
  const isLeftEdge = edgeSide === 'left';
  if (!drawer) {
    zone = doc.createElement('div');
    zone.className = 'seam-edge-hover-zone';
    strip = doc.createElement('div');
    strip.className = 'seam-edge-strip';
    strip.setAttribute('aria-label', '后台窗格');
    drawer = doc.createElement('aside');
    drawer.className = 'seam-edge-drawer' + (edgeOpen ? ' is-open' : '');
    drawer.setAttribute('aria-label', '后台窗格');
    drawer.toggleAttribute('inert', !edgeOpen);

    const win = doc.defaultView;
    let hideTimer;
    const cancelClose = () => win?.clearTimeout(hideTimer);
    const isNavOrigin = (event) => Boolean(event?.target?.closest?.('.seam-edge-rail-nav-slot, .edge-rail-nav'));
    const openDrawer = (event) => {
      if (isNavOrigin(event)) return;
      cancelClose();
      drawer.classList.add('is-open');
      drawer.removeAttribute('inert');
      view.options.onEdgeOpenChange?.(true);
    };
    const closeDrawer = () => {
      cancelClose();
      hideTimer = win?.setTimeout(() => {
        if (!drawer.isConnected) return;
        drawer.classList.remove('is-open');
        drawer.setAttribute('inert', '');
        view.options.onEdgeOpenChange?.(false);
      }, 200);
    };
    zone.addEventListener('mouseenter', openDrawer);
    strip.addEventListener('mouseenter', openDrawer);
    strip.addEventListener('mouseover', openDrawer);
    drawer.addEventListener('mouseenter', cancelClose);
    zone.addEventListener('mouseleave', closeDrawer);
    strip.addEventListener('mouseleave', closeDrawer);
    drawer.addEventListener('mouseleave', closeDrawer);
    strip.addEventListener('focusin', openDrawer);
    bindWingHover(drawer, view);
    view.layout.append(zone, strip, drawer);
    Object.assign(view, { zone, strip, drawer, openDrawer, closeDrawer });
  }
  zone.classList.toggle('is-left', isLeftEdge);
  strip.classList.toggle('is-left', isLeftEdge);
  drawer.classList.toggle('is-left', isLeftEdge);

  const addSegment = (label, status, onClick, { isQuestion = false } = {}) => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'seam-edge-seg ' + normalizeStageStatus(status) + (isQuestion ? ' is-question' : '');
    button.title = label;
    button.setAttribute('aria-label', label);
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      onClick();
    });
    strip.append(button);
    return button;
  };
  strip.replaceChildren();
  team.workers.forEach((worker) => {
    const status = findWorkerGate(worker, team.gates) ? 'needs_you' : teamWorkerStatus(doc, worker);
    const isQuestion = status === 'needs_you' && isQuestionInteractiveKind(worker?.agentStatus?.interactiveKind);
    const seg = addSegment(worker.name || worker.id, status, () => {
      view.openDrawer();
      const card = Array.from(drawer.querySelectorAll('[data-worker-id]'))
        .find((element) => element.dataset.workerId === String(worker.id));
      card?.querySelector('button')?.focus();
    }, { isQuestion });
    seg.dataset.workerId = worker.id;
    if (worker.pane_id) {
      seg.dataset.perfVariant = 'edge';
      seg.dataset.perfPane = worker.pane_id;
    }
  });
  items.forEach((item) => {
    if (item.kind === 'group' && item.groupModel) {
      const gm = item.groupModel;
      const seg = addSegment(gm.title, gm.status, () => {
        if (typeof onSelectGroup === 'function') onSelectGroup(gm.groupId);
        else if (gm.primaryPaneId) onSelect?.(gm.primaryPaneId);
      }, { isQuestion: Boolean(gm.hasQuestion) });
      seg.dataset.groupId = gm.groupId;
      if (gm.isImplicit && gm.primaryPaneId) seg.dataset.paneId = gm.primaryPaneId;
      const groupPaneIds = collectGroupMemberPaneIds(gm);
      if (groupPaneIds.length > 0) {
        seg.dataset.perfVariant = 'edge';
        seg.dataset.perfGroup = groupPaneIds.join(',');
      }
      if (item.isActive) {
        seg.classList.add('is-active');
        seg.setAttribute('aria-current', 'true');
      }
      return;
    }
    const entry = item.entry || item;
    const cardModel = item.cardModel || view.options.getCardModel?.(entry);
    const segStatus = getStatus?.(entry) || cardModel?.status || 'idle';
    const isQuestion = normalizeStageStatus(segStatus) === 'needs_you' && isQuestionInteractiveKind(cardModel?.interactiveKind);
    const seg = addSegment(paneDisplayLabel(entry), segStatus, () => onSelect?.(entry.paneId), { isQuestion });
    seg.dataset.paneId = entry.paneId;
    if (entry.paneId) {
      seg.dataset.perfVariant = 'edge';
      seg.dataset.perfPane = entry.paneId;
    }
    if (item.isActive) {
      seg.classList.add('is-active');
      seg.setAttribute('aria-current', 'true');
    }
  });
  if (onAddPane) strip.append(createAddPaneButton(doc, 'seam-edge-add', 'standalone', onAddPane));
  const win = doc.defaultView;
  if (typeof win?.AppShell?.renderNavDockSlot === 'function') {
    if (!railNavSlot) {
      railNavSlot = doc.createElement('div');
      railNavSlot.className = 'seam-edge-rail-nav-slot';
      railNavSlot.addEventListener('mouseenter', (event) => { event.stopPropagation(); view.closeDrawer?.(); });
      railNavSlot.addEventListener('pointerdown', (event) => event.stopPropagation());
      railNavSlot.addEventListener('click', (event) => event.stopPropagation());
      view.railNavSlot = railNavSlot;
    }
    win.AppShell.renderNavDockSlot(railNavSlot, { variant: 'rail' });
    strip.append(railNavSlot);
  } else if (railNavSlot) {
    railNavSlot.remove();
    view.railNavSlot = null;
  }
  const preScroll = preRead?.drawerScrollTop;
  const prevDrawerScrollTop = Number.isFinite(preScroll) ? preScroll : (drawer.scrollTop || 0);
  appendWingContents(drawer, items, team, {
    ...view.options,
    onToggleSelect: (pid, meta) => {
      if (typeof view.options.onToggleSelect === 'function') {
        view.options.onToggleSelect(pid, meta);
      } else {
        const set = resolveViewSelectedSet(view);
        const ids = meta?.paneIds?.length ? meta.paneIds : [pid];
        const allIn = ids.every((id) => set.has(id));
        ids.forEach((id) => (allIn ? set.delete(id) : set.add(id)));
        refreshWingSelectionVisuals(view);
      }
    },
    selectedPaneIds: resolveViewSelectedSet(view),
  });
  syncContainerSelectionClasses(drawer, resolveViewSelectedSet(view));
  if (prevDrawerScrollTop > 0) drawer.scrollTop = prevDrawerScrollTop;
}

export function renderCockpitView(options) {
  const { doc, host } = options;
  cancelWorkplaneDrag(host);
  const existing = cockpitViews.get(host);
  if (existing && existing.layout.parentNode === host) {
    const skipWingFlip = Boolean(options._skipWingFlip);
    const wingNode = existing.rightWing;
    const preRead = {
      rightScrollTop: wingNode ? (wingNode.scrollTop || 0) : 0,
      wingInnerScrollTop: existing.wingScroll ? (existing.wingScroll.scrollTop || 0) : 0,
      drawerScrollTop: existing.drawer ? (existing.drawer.scrollTop || 0) : 0,
      rightCards: (!skipWingFlip && wingNode) ? captureWingCards(wingNode) : null,
    };
    existing.options = { ...options };
    existing.stage.replaceChildren();
    mountStageContent(existing.stage, options);
    refreshWingContainer(host, { _skipWingFlip: skipWingFlip, _preRead: preRead });
    return;
  }
  const layout = doc.createElement('div');
  const stage = doc.createElement('div');
  stage.className = 'seam-cockpit-stage';
  mountStageContent(stage, options);

  const view = { layout, stage, options: { ...options } };
  bindStageDrop(stage, view);
  layout.append(stage);
  host.replaceChildren(layout);
  cockpitViews.set(host, view);
  refreshWingContainer(host, { _skipWingFlip: Boolean(options._skipWingFlip) });
}

function captureWingCards(wing) {
  const order = [];
  const positions = new Map();
  wing?.querySelectorAll?.('[data-flip-id][data-flip-role="wing"]').forEach((el) => {
    const flipId = el.dataset.flipId;
    if (!flipId) return;
    order.push(flipId);
    const offsetTop = Number(el.offsetTop);
    const style = wing.ownerDocument?.defaultView?.getComputedStyle?.(el);
    positions.set(flipId, {
      offsetTop: Number.isFinite(offsetTop) ? offsetTop : 0,
      transform: style?.transform && style.transform !== 'none' ? style.transform : '',
      transformOrigin: style?.transformOrigin || 'center center',
    });
  });
  return { order, positions };
}

function animateWingCards({ wing, before, hadWing, hovered }, opts = {}) {
  const win = wing?.ownerDocument?.defaultView;
  if (!wing || opts._skipWingFlip || hovered
      || win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
  const cards = [...wing.querySelectorAll('[data-flip-id][data-flip-role="wing"]')];
  if (!hadWing) {
    // Pass 1 (read-only): batch computed style reads before launching WAAPI animations.
    const targets = [];
    for (const el of cards.slice(0, 6)) {
      if (typeof el.animate !== 'function') continue;
      const style = win?.getComputedStyle?.(el);
      const baseT = style?.transform && style.transform !== 'none' ? style.transform : '';
      targets.push({ el, suffix: baseT ? ' ' + baseT : '', endT: baseT || 'none', origin: style?.transformOrigin || 'center center' });
    }
    // Pass 2 (write-only): launch staggered entrance animations without interleaved reflows.
    targets.forEach(({ el, suffix, endT, origin }, index) => {
      el.animate([
        { opacity: 0, transform: `translateY(6px)${suffix}`, transformOrigin: origin },
        { opacity: 1, transform: endT, transformOrigin: origin },
      ], { duration: 180, delay: index * 18, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    });
    return;
  }
  const prevOrder = before?.order || [];
  const nextOrder = cards.map((el) => el.dataset.flipId).filter(Boolean);
  if (nextOrder.length === prevOrder.length && nextOrder.every((id, idx) => id === prevOrder[idx])) {
    return;
  }
  const positions = before?.positions;
  if (!positions || !positions.size) return;
  // Pass 1 (read-only): measure layout offsetTop and computed transform for reordered cards.
  const moves = [];
  for (const el of cards) {
    const prior = positions.get(el.dataset.flipId);
    if (!prior || typeof el.animate !== 'function') continue;
    const nextTop = Number(el.offsetTop);
    const delta = prior.offsetTop - nextTop;
    if (!Number.isFinite(delta) || Math.abs(delta) < 2 || Math.abs(delta) > 480) continue;
    const style = win?.getComputedStyle?.(el);
    const baseT = style?.transform && style.transform !== 'none' ? style.transform : '';
    moves.push({
      el,
      delta,
      suffix: baseT ? ' ' + baseT : '',
      endT: baseT || 'none',
      origin: style?.transformOrigin || prior.transformOrigin,
    });
  }
  // Pass 2 (write-only): launch Y-axis FLIP animations.
  for (const { el, delta, suffix, endT, origin } of moves) {
    el.animate([
      { transform: `translateY(${delta.toFixed(1)}px)${suffix}`, transformOrigin: origin },
      { transform: endT, transformOrigin: origin },
    ], { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }
}

function resolveEffectiveWingPlacement(doc, { cockpitLayout, viewportWidth, forceRightEdge = false }) {
  const configured = cockpitLayout === 'left' || cockpitLayout === 'edge' ? cockpitLayout : 'right';
  const dockExpanded = Boolean(
    forceRightEdge
    || (doc?.body?.classList?.contains('fp-side-open')
      && !doc.querySelector('.fp-dock.fp-side-maximized')
      && !doc.querySelector('.fp-dock.fp-dock-mobile-drawer')),
  );
  if (configured === 'edge') return { edge: true, side: 'right' };
  if (configured === 'left') {
    if (viewportWidth > 0 && viewportWidth < 720) return { edge: true, side: 'left' };
    return { edge: false, side: 'left' };
  }
  if (dockExpanded) return { edge: true, side: 'right' };
  return { edge: false, side: 'right' };
}

export function refreshWingContainer(host, opts = {}) {
  const view = cockpitViews.get(host);
  if (!view || view.layout.parentNode !== host) return false;
  const { layout, stage } = view;
  const focusedWing = captureWingFocus(view);
  const { _skipWingFlip = false, _preRead = null, ...persistOpts } = opts;
  Object.assign(view.options, persistOpts);
  const animOpts = { _skipWingFlip: Boolean(_skipWingFlip) };
  const { doc, cockpitLayout, onAddPane, viewportWidth = 0, forceRightEdge = false } = view.options;
  const team = resolveCardTeam(view.options);
  const items = resolveWingItems(view.options, team);
  const hasCards = items.length + team.workers.length > 0;
  const placement = resolveEffectiveWingPlacement(doc, { cockpitLayout, viewportWidth, forceRightEdge });
  const edge = placement.edge && (hasCards || Boolean(onAddPane));
  const preRead = _preRead || {
    rightScrollTop: (!edge && hasCards && view.rightWing) ? (view.rightWing.scrollTop || 0) : 0,
    wingInnerScrollTop: (!edge && hasCards && view.wingScroll) ? (view.wingScroll.scrollTop || 0) : 0,
    drawerScrollTop: (edge && view.drawer) ? (view.drawer.scrollTop || 0) : 0,
    rightCards: (!edge && hasCards && !_skipWingFlip && view.rightWing) ? captureWingCards(view.rightWing) : null,
  };
  const nextLayoutClass = edge
    ? ('seam-edge-stage' + (placement.side === 'left' ? ' is-left' : ''))
    : ('seam-cockpit-layout' + (placement.side === 'left' ? ' wing-left' : ''));
  if (layout.className !== nextLayoutClass) layout.className = nextLayoutClass;

  const remove = (key) => {
    const element = view[key];
    if (!element) return;
    if (view.hovered === element) {
      view.hovered = null;
      view.options.onHoverFreezeChange?.(false);
    }
    element.remove();
    view[key] = null;
  };
  if (!edge) ['zone', 'strip', 'drawer', 'railNavSlot'].forEach(remove);
  if (edge || !hasCards) {
    remove('rightWing');
    view.wingScroll = null;
    view.batchBar = null;
    view.wingNavSlot = null;
  }
  if (hasCards || edge || !onAddPane) remove('addRail');
  if (edge) {
    updateEdgeControls(view, items, team, preRead, placement.side);
    if (Object.hasOwn(opts, 'edgeOpen')) {
      view.drawer.classList.toggle('is-open', Boolean(opts.edgeOpen));
      view.drawer.toggleAttribute('inert', !opts.edgeOpen);
    }
    restoreWingFocus(view, focusedWing);
    doc.defaultView?.PerfTelemetry?.schedulePatch?.(host);
    return true;
  }
  if (!hasCards) {
    if (onAddPane && !view.addRail) {
      view.addRail = createAddPaneButton(doc, 'seam-wing-add-rail', 'standalone', (detail) => view.options.onAddPane?.(detail));
      layout.append(view.addRail);
    }
    restoreWingFocus(view, focusedWing);
    doc.defaultView?.PerfTelemetry?.schedulePatch?.(host);
    return true;
  }

  const hadWing = Boolean(view.rightWing);
  if (!view.rightWing) {
    const wing = doc.createElement('aside');
    wing.setAttribute('aria-label', '后台窗格');
    const wingScroll = doc.createElement('div');
    wingScroll.className = 'seam-wing-scroll';
    const batchBar = doc.createElement('div');
    batchBar.className = 'seam-batch-bar';
    batchBar.setAttribute('role', 'toolbar');
    batchBar.setAttribute('aria-label', '多选编排');
    batchBar.hidden = true;
    wing.append(wingScroll, batchBar);
    const win = doc.defaultView;
    if (typeof win?.AppShell?.renderNavDockSlot === 'function') {
      const wingNavSlot = doc.createElement('div');
      wingNavSlot.className = 'seam-wing-nav-slot';
      win.AppShell.renderNavDockSlot(wingNavSlot, { variant: 'wing' });
      wing.append(wingNavSlot);
      view.wingNavSlot = wingNavSlot;
    }
    bindWingHover(wing, view);
    bindWingInteractions(wing, wingScroll, view);
    layout.append(wing);
    view.rightWing = wing;
    view.wingScroll = wingScroll;
    view.batchBar = batchBar;
  } else if (doc.defaultView?.AppShell?.renderNavDockSlot) {
    if (!view.wingNavSlot) {
      const wingNavSlot = doc.createElement('div');
      wingNavSlot.className = 'seam-wing-nav-slot';
      view.rightWing.append(wingNavSlot);
      view.wingNavSlot = wingNavSlot;
    }
    doc.defaultView.AppShell.renderNavDockSlot(view.wingNavSlot, { variant: 'wing' });
  }
  const wing = view.rightWing;
  const nextWingClass = 'seam-cockpit-wing' + (placement.side === 'left' ? ' wing-side-left' : '');
  if (wing.className !== nextWingClass) wing.className = nextWingClass;

  const toggleSelectHandler = (pid, meta) => {
    if (typeof view.options.onToggleSelect === 'function') {
      view.options.onToggleSelect(pid, meta);
    } else {
      const set = resolveViewSelectedSet(view);
      const ids = meta?.paneIds?.length ? meta.paneIds : [pid];
      const allIn = ids.every((id) => set.has(id));
      ids.forEach((id) => (allIn ? set.delete(id) : set.add(id)));
      refreshWingSelectionVisuals(view);
    }
  };
  const selectedSet = resolveViewSelectedSet(view);
  appendWingContents(view.wingScroll, items, team, {
    ...view.options,
    onToggleSelect: toggleSelectHandler,
    selectedPaneIds: selectedSet,
  });
  syncContainerSelectionClasses(view.wingScroll, selectedSet);
  renderBatchBar(view.batchBar, view);
  if (preRead.rightScrollTop > 0) wing.scrollTop = preRead.rightScrollTop;
  if (preRead.wingInnerScrollTop > 0) view.wingScroll.scrollTop = preRead.wingInnerScrollTop;
  animateWingCards({
    wing,
    before: hadWing && !_skipWingFlip ? preRead.rightCards : null,
    hadWing,
    hovered: Boolean(view.hovered),
  }, animOpts);
  restoreWingFocus(view, focusedWing);
  doc.defaultView?.PerfTelemetry?.schedulePatch?.(host);
  return true;
}

export function createRatioBubble(doc) {
  const bubble = doc.createElement('div');
  bubble.className = 'seam-ratio-bubble';
  bubble.style.left = '0px';
  bubble.style.top = '0px';
  doc.body?.appendChild(bubble);
  const win = doc.defaultView;
  let rafId = null;
  let pendingX = 0;
  let pendingY = 0;
  const applyPos = () => {
    rafId = null;
    bubble.style.transform = `translate3d(${pendingX}px, ${pendingY}px, 0)`;
  };
  return {
    update(clientX, clientY, leftRatio) {
      const pctA = Math.max(1, Math.min(99, Math.round(leftRatio * 100)));
      bubble.textContent = pctA + '% | ' + (100 - pctA) + '%';
      pendingX = Math.round(clientX + 14);
      pendingY = Math.round(clientY - 26);
      if (typeof win?.requestAnimationFrame === 'function') {
        if (rafId === null) rafId = win.requestAnimationFrame(applyPos);
      } else {
        applyPos();
      }
    },
    remove() {
      if (rafId !== null && typeof win?.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(rafId);
      }
      rafId = null;
      bubble.remove();
    },
  };
}
