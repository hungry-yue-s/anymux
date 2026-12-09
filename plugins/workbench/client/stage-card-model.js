import { parseTilePayload } from './tile-registry.js';

export const DONE_FRESH_MS = 30 * 60 * 1000;

const SCAN_LINES = 40;
const EXCERPT_WIDTH = 140;
const SHELLS = new Set(['zsh', 'bash', 'sh', 'fish', 'dash', 'ksh', 'csh', 'tcsh', 'nu', 'nushell', 'pwsh', 'powershell', 'cmd', 'login']);
const STATUS_ALIASES = {
  'needs-you': 'needs_you', permission: 'needs_you', waiting: 'needs_you', approval: 'needs_you',
  error: 'failed', running: 'working', busy: 'working', completed: 'done',
};
const STATUS_RANK = { needs_you: 0, failed: 1, working: 2, done: 3, idle: 4 };
const TUI_FOOTER = /\b(?:WORK|READY)\s+\[(?:AUTO|MANUAL|PLAN)\]|^\s*[◆●•]\s*(?:WORK|READY)\b|Orchestrator\s*\(|\?\s*for\s+shortcuts|esc\s+to\s+interrupt|shift\+tab|bypass\s+permissions|^\s*ctrl\+|\bctrl\+[a-z]\b.*\bctrl\+[a-z]\b|^\s*context:\s*\d+%/i;
const LEADING_DECORATION = /^[\s\u2800-\u28ff◐◓◑◒◴◵◶◷◆●•·✓✔✅✗✘❌✳✶✻✽✦✧›>]+/u;
const BARE_PROMPT = /^[~\/\w.:\\\-()@\s]*[❯$%#]$/u;
const SERVER_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d{1,5}(?![\d\w])(?:[/?#][^\s'"<>\])│]*)?/i;
const LISTENING_PORT = /\blistening on\s+(?:port\s+)?\s*:?\s*(\d{1,5})\b/i;
const ERROR_LINE = /\b(?:[\w]*error|failed|exception|traceback|panic|fatal)\b|\bexit(?:ed with)?\s+code\s+[1-9]/i;

function normalizeStatus(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  const status = Object.hasOwn(STATUS_ALIASES, value) ? STATUS_ALIASES[value] : value;
  return Object.hasOwn(STATUS_RANK, status) ? status : 'idle';
}

function stripAnsi(line) {
  return line.replace(/(?:\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[ -/]*[@-Z\\-_])/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
}

function cleanLines(rawOrLines, maxLines) {
  const lines = typeof rawOrLines === 'string' ? rawOrLines.split(/\r?\n/) : rawOrLines;
  if (!Array.isArray(lines)) return [];
  const result = [];
  const first = Math.max(0, lines.length - SCAN_LINES);
  for (let index = lines.length - 1; index >= first && result.length < maxLines; index -= 1) {
    const rawLine = lines[index];
    if (typeof rawLine !== 'string') continue;
    const overwrite = rawLine.split('\r').filter(Boolean).at(-1) ?? '';
    const line = stripAnsi(overwrite).trim().replace(/^[│┃║]\s*|\s*[│┃║]$/g, '');
    if (!line || TUI_FOOTER.test(line)) continue;
    const excerpt = line.replace(LEADING_DECORATION, '').trim();
    if (!excerpt || TUI_FOOTER.test(excerpt) || BARE_PROMPT.test(excerpt)) continue;
    const characters = [...excerpt.replace(/\s/gu, '')];
    const symbols = characters.filter((char) => /[\p{P}\p{S}\u2800-\u28ff]/u.test(char)).length;
    if (symbols / characters.length >= 0.7) continue;
    result.push(excerpt);
  }
  return result.reverse();
}

function excerptText(lines) {
  return lines.map((line) => line.length > EXCERPT_WIDTH ? `${line.slice(0, EXCERPT_WIDTH - 1)}…` : line);
}

export function cleanTerminalLines(rawOrLines, maxLines = 2) {
  return excerptText(cleanLines(rawOrLines, Math.floor(maxLines)));
}

function terminalLines(entry) {
  const buffer = entry?.term?.buffer?.active;
  if (!Number.isInteger(buffer?.length) || typeof buffer.getLine !== 'function') return [];
  const lines = [];
  for (let index = Math.max(0, buffer.length - SCAN_LINES); index < buffer.length; index += 1) {
    lines.push(buffer.getLine(index)?.translateToString?.(true));
  }
  return cleanLines(lines, SCAN_LINES);
}

function basename(path) {
  return typeof path === 'string' ? path.split(/[\\/]/).filter(Boolean).at(-1) ?? '' : '';
}

function httpUrl(raw) {
  if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw.trim())) return '';
  try {
    const url = new URL(raw);
    return url.username || url.password ? '' : raw.trim();
  } catch {
    return '';
  }
}

function localPortUrl(raw) {
  const port = Number(raw);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? `http://localhost:${port}` : '';
}

function announcedUrl(line) {
  return httpUrl(line.match(SERVER_URL)?.[0]) || localPortUrl(line.match(LISTENING_PORT)?.[1]);
}

function portListUrl(ports, paneId) {
  const scoped = Array.isArray(ports) ? ports : ports?.get?.(paneId) ?? ports?.byPane?.[paneId]?.ports;
  if (!Array.isArray(scoped)) return '';
  for (const item of scoped) {
    if (item?.paneId && item.paneId !== paneId) continue;
    const url = httpUrl(item?.url ?? item) || localPortUrl(item?.port ?? item);
    if (url) return url;
  }
  return '';
}

function richCardText(kind, raw, title) {
  const payload = parseTilePayload(raw);
  if (kind === 'browser') {
    const url = httpUrl(payload.url);
    if (url) {
      const { host, pathname } = new URL(url);
      return host + (pathname === '/' ? '' : pathname);
    }
  } else if (kind === 'doc') {
    const [path, fragment] = String(payload.path ?? '').split('#', 2);
    return [basename(path), payload.section || fragment].filter(Boolean).join(' · ') || title;
  } else if (kind === 'diff') {
    const { stats } = payload;
    const changeCount = typeof stats === 'string' ? stats : [
      Number.isInteger(stats?.additions) ? `+${stats.additions}` : '',
      Number.isInteger(stats?.deletions) ? `−${stats.deletions}` : '',
    ].filter(Boolean).join(' ');
    return [payload.file || payload.filePath || payload.path || payload.repoPath || payload.repo,
      payload.commit?.slice?.(0, 8), changeCount].filter(Boolean).join(' · ') || title;
  }
  return payload.title || payload.path || title;
}

function paneIdOf(entry) {
  return entry?.paneId ?? entry?.meta?.id ?? entry?.id;
}

export function buildPaneCardModel(entry, ctx = {}) {
  const meta = entry?.meta ?? {};
  const paneId = ctx.paneId ?? paneIdOf(entry) ?? '';
  const index = Number.isInteger(meta.index) ? meta.index : 0;
  const agentStatus = ctx.agentStatus ?? ctx.global?.AgentStatus ?? globalThis.AgentStatus;
  const icons = ctx.globalAgentIcons ?? ctx.global?.AgentIcons ?? globalThis.AgentIcons;
  const info = ctx.agentInfo ?? meta.agentInfo ?? agentStatus?.getPane?.(ctx.serverId, paneId) ?? icons?.detectFromPane?.(meta);
  const status = normalizeStatus(ctx.status ?? info?.status ?? meta.status);
  const command = String(meta.command || info?.command || '').trim();
  const commandName = basename(command.split(/\s+/, 1)[0]).replace(/^-+|\.exe$/gi, '').toLowerCase();
  const isShell = !commandName || SHELLS.has(commandName);
  const isRich = Boolean(entry?.isRich || (meta.kind && meta.kind !== 'terminal'));
  const kind = isRich ? (meta.kind || entry?.kind) : info?.appKind || info?.agentType || meta.agentType
    || icons?.resolveKind?.(command) || (isShell ? 'shell' : commandName);
  const title = String(entry?.titleEl?.textContent?.trim() || meta.label || meta.title || info?.label || command || paneId);
  const iconSvg = icons?.appIcon?.(kind, `stage-${paneId}`) || icons?.get?.(kind) || '';
  const shortCwd = basename(meta.cwd || info?.cwd);
  const branch = ctx.gitInfo?.branch || meta.branch
    || entry?.el?.querySelector?.('.prg-branch')?.textContent?.trim()
    || entry?.el?.querySelector?.('.pane-rail-git-chip')?.textContent?.trim();
  const shortModel = info?.shortModel || icons?.formatShortModel?.(info?.model) || basename(info?.model);
  const subagents = info?.subagentCount > 0 ? `+${info.subagentCount}` : '';
  const summary = ctx.serverSummary;
  const summaryLines = cleanLines(summary?.text ?? summary?.lines ?? summary, SCAN_LINES);
  const summaryText = excerptText(summaryLines.slice(-2)).join('\n');
  const terminal = terminalLines(entry);
  const terminalText = excerptText(terminal.slice(-2)).join('\n');
  const lastMessage = cleanTerminalLines(info?.lastMessage, SCAN_LINES).join('\n');
  const prompt = cleanTerminalLines(info?.prompt, SCAN_LINES).join('\n');
  const agentMeta = [shortModel, subagents, branch || shortCwd];

  let scenario = 'shell_or_tool';
  let compact = false;
  let staleDone = false;
  let primaryText = '';
  let primaryTone = 'default';
  let progress = null;
  let metaItems = [shortCwd, branch];
  let openUrl = null;

  if (isRich) {
    scenario = 'rich';
    primaryTone = 'accent';
    primaryText = richCardText(kind, ctx.richPayload ?? meta.payload, title);
    metaItems = [];
  } else if (status === 'needs_you') {
    scenario = 'agent_needs_you';
    primaryTone = 'attention';
    primaryText = lastMessage || prompt || summaryText || terminalText;
    metaItems = agentMeta;
  } else if (status === 'failed') {
    scenario = 'agent_failed';
    primaryTone = 'danger';
    const reason = cleanTerminalLines(info?.reason, SCAN_LINES);
    const error = [...summaryLines, ...terminal, ...reason, ...lastMessage.split('\n')].find((line) => ERROR_LINE.test(line));
    primaryText = error ? excerptText([error])[0] : reason.join('\n') || lastMessage || (summary?.kindHint === 'error' ? summaryText : '');
    metaItems = [shortModel, branch || shortCwd];
  } else if (status === 'working') {
    scenario = 'agent_working';
    const checkpoint = cleanTerminalLines(ctx.teamWorker?.checkpoint_text, SCAN_LINES).join('\n');
    const activity = checkpoint || lastMessage || prompt || summaryText || terminalText;
    compact = !activity && !shortModel;
    primaryText = activity || (compact ? '' : shortCwd);
    if (Number.isFinite(info?.progress) && info.progress >= 0 && info.progress <= 100) progress = info.progress;
    metaItems = agentMeta;
  } else if (status === 'done') {
    scenario = 'agent_done';
    staleDone = Boolean(info?.updatedAt && (ctx.now ?? Date.now()) - info.updatedAt > DONE_FRESH_MS);
    primaryText = lastMessage || summaryText || terminalText;
    compact = !primaryText;
    if (!compact && !staleDone) primaryTone = 'success';
    metaItems = [shortModel, branch || shortCwd];
  } else {
    const isAgent = Boolean(info?.agentType || meta.agentType || icons?.isAgentKind?.(kind));
    const output = [...(terminal.length ? terminal : summaryLines)].reverse();
    const detectedUrl = !isAgent && (httpUrl(summary?.url) || output.map(announcedUrl).find(Boolean)
      || portListUrl(ctx.ports ?? meta.ports, paneId));
    if (detectedUrl) {
      scenario = 'dev_server';
      primaryTone = 'accent';
      openUrl = detectedUrl;
      const { port } = new URL(detectedUrl);
      const lastOutput = output[0];
      primaryText = [detectedUrl, lastOutput && !announcedUrl(lastOutput) && !lastOutput.includes(detectedUrl)
        ? excerptText([lastOutput])[0] : ''].filter(Boolean).join('\n');
      metaItems = [command, port && `:${port}`, shortCwd];
    } else {
      primaryTone = summary?.kindHint === 'error' || output.some((line) => ERROR_LINE.test(line)) ? 'danger' : 'mono';
      primaryText = terminalText || summaryText;
      compact = !primaryText;
      if (!isShell) metaItems.unshift(command);
    }
  }

  metaItems = metaItems.filter(Boolean);
  const [spineSnippet] = excerptText([primaryText.replace(/\s+/g, ' ').trim() || metaItems.join(' · ') || shortCwd]);
  return { paneId, index, title, status, scenario, compact, staleDone, iconSvg, primaryText, primaryTone, progress, metaItems, spineSnippet, openUrl };
}

function sameOrder(left, right) {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

export function createStableOrderController({ settleMs = 3000 } = {}) {
  let frozen = false;
  let visible = [];
  let pending = [];
  let pendingSince = 0;

  return {
    freeze() { frozen = true; pending = []; },
    unfreeze() { frozen = false; },
    isFrozen() { return frozen; },
    reset() { frozen = false; visible = []; pending = []; pendingSince = 0; },
    sort(entries, getStatus, now = Date.now()) {
      const current = new Map(entries.map((entry) => [paneIdOf(entry) ?? entry, entry]));
      const remaining = visible.filter((id) => current.has(id));
      const known = new Set(remaining);
      if (frozen) {
        visible = remaining.concat([...current.keys()].filter((id) => !known.has(id)));
      } else {
        const ranked = [...current].map(([id, entry]) => ({
          id, rank: STATUS_RANK[normalizeStatus(getStatus(entry))], index: entry?.meta?.index ?? entry?.index ?? 0,
        })).sort((a, b) => a.rank - b.rank || a.index - b.index);
        const urgent = ranked.filter(({ rank }) => rank < STATUS_RANK.working).map(({ id }) => id);
        const candidate = ranked.filter(({ rank }) => rank >= STATUS_RANK.working).map(({ id }) => id);
        const regular = new Set(candidate);
        const held = remaining.filter((id) => regular.has(id)).concat(candidate.filter((id) => !known.has(id)));
        if (sameOrder(held, candidate)) {
          pending = [];
        } else if (!sameOrder(pending, candidate)) {
          pending = candidate;
          pendingSince = now;
        }
        visible = urgent.concat(pending.length && now - pendingSince < settleMs ? held : candidate);
      }
      return visible.map((id) => current.get(id));
    },
  };
}
