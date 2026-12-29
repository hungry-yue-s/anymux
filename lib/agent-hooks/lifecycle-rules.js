// Shared lifecycle rules for lead/child status folding, background task parsing,
// Antigravity concurrent feedback/swarm tracking, and terminal keystroke intent inference.

export const AGENT_STATUS_STALE_AFTER_MS = 30 * 60 * 1000;
export const ANTIGRAVITY_PARENT_WAKE_GRACE_MS = 2_000;
export const ANTIGRAVITY_ASK_PERMISSION_DEBOUNCE_MS = 350;
export const AGENT_INTERRUPT_SETTLE_MS = 500;
export const DOUBLE_ESCAPE_WINDOW_MS = 3_000;
export const CLAUDE_OWED_WAKEUP_GRACE_MS = 2_000;

export const ANTIGRAVITY_CONVERSATION_UUID_RE = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

export function isAntigravityConversationUuid(value) {
  return typeof value === 'string' && ANTIGRAVITY_CONVERSATION_UUID_RE.test(value.trim());
}

export function isStartupDialogKind(kind) {
  return kind === 'trust' || kind === 'menu';
}

const CLAUDE_TERMINAL_BG_STATUSES = new Set([
  'idle', 'done', 'success', 'succeeded', 'complete', 'completed', 'finished',
  'failed', 'error', 'terminated', 'exited', 'aborted', 'expired', 'skipped',
  'crashed', 'killed', 'cancelled', 'canceled', 'timed_out',
]);

const CLAUDE_AMBIENT_MONITOR_PREFIXES = [
  'live updates for artifact ',
  'presence on artifact ',
];

const EXPLICIT_WAIT_OR_TIMER_RE = /\b(?:timer|cron|countdown|remind|alarm|sleep)\b|倒计时|定时/i;

const ENV_ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
const DAEMON_SCRIPT_BASENAME_RE = /^(?:dev[-_]?server|preview[-_]?server|http[-_]?server|static[-_]?server|serve|server)\.(?:[cm]?[jt]s|py|rb|go|sh)$/i;
const SINGLE_LAUNCHERS = new Set(['nohup', 'exec', 'command', 'setsid', 'caffeinate']);
const NPX_VALUE_FLAGS = new Set(['-p', '--package', '-c', '--call']);
const ENV_VALUE_FLAGS = new Set(['-u', '--unset', '-C', '--chdir', '-S', '--split-string']);
const NODE_NON_SERVER_FLAGS = new Set(['-e', '--eval', '-p', '--print', '-c', '--check', '--test', '-v', '--version', '-h', '--help']);
const NODE_VALUE_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--env-file', '--conditions', '-C']);
const PYTHON_NON_SERVER_FLAGS = new Set(['-c', '-h', '--help', '-V', '--version']);
const PYTHON_VALUE_FLAGS = new Set(['-W', '-X']);
const SHELL_NON_SERVER_FLAGS = new Set(['-n', '--version', '--help']);
const PKG_MANAGER_VALUE_FLAGS = new Set(['--filter', '-F', '--prefix', '-C', '--dir', '--workspace', '-w', '--cwd', '--config']);
const DAEMON_PKG_SCRIPTS = new Set(['dev', 'start', 'serve', 'preview', 'storybook']);
const PKG_NON_DAEMON_SUBCOMMANDS = new Set([
  'install', 'i', 'add', 'remove', 'rm', 'uninstall', 'update', 'up', 'upgrade',
  'test', 't', 'build', 'lint', 'fmt', 'format', 'check', 'typecheck',
  'publish', 'pack', 'audit', 'outdated', 'ci', 'init', 'create', 'link', 'unlink',
  'list', 'ls', 'why', 'info', 'view', 'config', 'cache', 'login', 'logout', 'whoami',
  'version', 'help', 'dlx', 'prune', 'dedupe', 'rebuild', 'patch', 'doctor',
]);
const HELP_OR_VERSION_FLAGS = new Set(['-h', '--help', '-v', '-V', '--version']);
const VITE_NON_SERVER_ARGS = new Set(['build', 'optimize', 'init', 'upgrade', '-v', '--version', '-h', '--help']);
const STORYBOOK_NON_SERVER_ARGS = new Set([
  'build', 'init', 'upgrade', 'automigrate', 'doctor', 'info', 'add', 'remove', '-v', '--version', '-h', '--help',
]);
const NGINX_NON_SERVER_ARGS = new Set(['-t', '-T', '-v', '-V', '-h', '-?', '-s']);
const CADDY_NON_SERVER_ARGS = new Set([
  'validate', 'fmt', 'version', 'list-modules', 'build-info', 'environ', 'hash-password',
  'adapt', 'reload', 'stop', 'trust', 'untrust', 'upgrade', 'help', '-v', '--version', '-h', '--help',
]);
const DIRECT_DAEMON_SERVERS = new Set([
  'webpack-dev-server',
  'http-server',
  'live-server',
  'browser-sync',
  'serve',
  'uvicorn',
  'gunicorn',
  'nodemon',
  'ts-node-dev',
  'localtunnel',
]);
const NGROK_NON_SERVER_SUBCOMMANDS = new Set(['config', 'update', 'diagnose', 'credits', 'version', 'help']);
const FRPC_NON_SERVER_SUBCOMMANDS = new Set(['verify', 'status', 'reload', 'version', 'help']);
const CLOUDFLARED_NON_SERVER_SUBCOMMANDS = new Set(['login', 'list', 'create', 'delete', 'route', 'info', 'cleanup', 'version', 'help']);

export function stripTrailingRunningSuffix(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  if (s.length > 7 && s.slice(-7).toLowerCase() === 'running' && /\s/.test(s[s.length - 8])) {
    return s.slice(0, -7).trimEnd();
  }
  return s;
}

function tokenBasename(tok) {
  const s = String(tok || '');
  const idx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return idx >= 0 ? s.slice(idx + 1) : s;
}

function splitShellSegments(command) {
  const segments = [];
  let current = '';
  let quote = '';
  let escaped = false;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      current += ch;
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = '';
      current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '\n' || ch === ';') {
      if (current.trim()) segments.push(current.trim());
      current = '';
      continue;
    }
    if (ch === '|' || ch === '&') {
      const prev = i > 0 ? command[i - 1] : '';
      const next = i + 1 < command.length ? command[i + 1] : '';
      if (ch === '&' && (prev === '>' || prev === '<')) {
        current += ch;
        continue;
      }
      if (next === ch) i += 1;
      if (current.trim()) segments.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) segments.push(current.trim());
  return segments;
}

function tokenizeShellSegment(segment) {
  const tokens = [];
  let current = '';
  let hasToken = false;
  let quote = '';
  let escaped = false;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (escaped) {
      current += ch;
      escaped = false;
      hasToken = true;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true;
      hasToken = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = '';
      else current += ch;
      hasToken = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }
  if (hasToken) tokens.push(current);
  return tokens;
}

function stripRedirectionTokens(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (/^(?:\d+)?(?:>>?|<<?|<>|&>>?)$/.test(tok)) {
      i += 1;
      continue;
    }
    if (/^(?:\d+)?(?:>>?|<<?|&>>?)\S+$/.test(tok) || /^\d+>&\d+$/.test(tok)) {
      continue;
    }
    out.push(tok);
  }
  return out;
}

function unwrapCommandTokens(rawTokens) {
  const tokens = stripRedirectionTokens(rawTokens);
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (ENV_ASSIGN_RE.test(tok)) {
      i += 1;
      continue;
    }
    const base = tokenBasename(tok).toLowerCase();
    if (base === 'env') {
      i += 1;
      while (i < tokens.length) {
        const arg = tokens[i];
        if (arg === '--') { i += 1; break; }
        if (ENV_ASSIGN_RE.test(arg)) { i += 1; continue; }
        if (arg.startsWith('-')) {
          i += (ENV_VALUE_FLAGS.has(arg) && i + 1 < tokens.length) ? 2 : 1;
          continue;
        }
        break;
      }
      continue;
    }
    if (SINGLE_LAUNCHERS.has(base)) {
      i += 1;
      while (i < tokens.length && tokens[i].startsWith('-')) {
        if (tokens[i] === '--') { i += 1; break; }
        i += 1;
      }
      continue;
    }
    if (base === 'npx' || base === 'bunx' || base === 'pnpx') {
      i += 1;
      while (i < tokens.length && tokens[i].startsWith('-')) {
        const arg = tokens[i];
        if (arg === '--') { i += 1; break; }
        i += (NPX_VALUE_FLAGS.has(arg) && i + 1 < tokens.length) ? 2 : 1;
      }
      continue;
    }
    if ((base === 'uv' || base === 'poetry' || base === 'pipenv') && String(tokens[i + 1] || '').toLowerCase() === 'run') {
      i += 2;
      while (i < tokens.length && tokens[i].startsWith('-')) {
        if (tokens[i] === '--') { i += 1; break; }
        i += 1;
      }
      continue;
    }
    if (base === 'bundle' && String(tokens[i + 1] || '').toLowerCase() === 'exec') {
      i += 2;
      continue;
    }
    if (base === 'bun' && String(tokens[i + 1] || '').toLowerCase() === 'x') {
      i += 2;
      continue;
    }
    if ((base === 'pnpm' || base === 'yarn' || base === 'npm') && String(tokens[i + 1] || '').toLowerCase() === 'exec') {
      i += 2;
      if (tokens[i] === '--') i += 1;
      continue;
    }
    break;
  }
  return tokens.slice(i);
}

function hasAnyLowerToken(args, set) {
  return args.some((arg) => set.has(arg.toLowerCase()));
}

function hasHelpOrVersionArg(args) {
  return args.some((arg) => HELP_OR_VERSION_FLAGS.has(arg));
}

function firstPositionalArg(args, valueFlags = null) {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--') return i + 1 < args.length ? { value: args[i + 1], index: i + 1 } : null;
    if (arg.startsWith('-')) {
      if (valueFlags && valueFlags.has(arg) && i + 1 < args.length) i += 1;
      continue;
    }
    return { value: arg, index: i };
  }
  return null;
}

function isDaemonScriptPath(arg) {
  return DAEMON_SCRIPT_BASENAME_RE.test(tokenBasename(arg));
}

function isDaemonTokens(rawTokens, depth = 0) {
  const tokens = unwrapCommandTokens(rawTokens);
  if (tokens.length === 0) return false;
  const rawCmd = tokens[0];
  const cmd = tokenBasename(rawCmd).toLowerCase();
  const args = tokens.slice(1);

  // Direct script execution (e.g. ./scripts/serve.mjs, /app/server.py)
  if (isDaemonScriptPath(rawCmd)) {
    return !args.some((arg) => arg === '--help' || arg === '-h' || arg === '--version');
  }

  // Node / TS runtimes
  if (cmd === 'node' || cmd === 'tsx' || cmd === 'ts-node') {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (arg === '--') {
        const script = args[i + 1];
        return Boolean(script && isDaemonScriptPath(script));
      }
      if (arg.startsWith('-')) {
        const flagName = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg;
        if (NODE_NON_SERVER_FLAGS.has(flagName)) return false;
        if (!arg.includes('=') && NODE_VALUE_FLAGS.has(flagName) && i + 1 < args.length) i += 1;
        continue;
      }
      const rest = args.slice(i + 1);
      return isDaemonScriptPath(arg) && !rest.some((r) => r === '--help' || r === '-h' || r === '--version');
    }
    return false;
  }

  // Python runtimes
  if (cmd === 'python' || cmd === 'python3') {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (arg === '-m') {
        const mod = String(args[i + 1] || '').toLowerCase();
        const rest = args.slice(i + 2);
        if (hasHelpOrVersionArg(rest)) return false;
        if (mod === 'http.server' || mod === 'simplehttpserver' || mod === 'uvicorn' || mod === 'gunicorn') {
          return true;
        }
        if (mod === 'flask') return firstPositionalArg(rest, new Set(['--app', '-A', '--env-file']))?.value?.toLowerCase() === 'run';
        if (mod === 'mkdocs') return firstPositionalArg(rest)?.value?.toLowerCase() === 'serve';
        return false;
      }
      if (arg.startsWith('-')) {
        if (PYTHON_NON_SERVER_FLAGS.has(arg)) return false;
        if (PYTHON_VALUE_FLAGS.has(arg) && i + 1 < args.length) i += 1;
        continue;
      }
      const rest = args.slice(i + 1);
      if (rest.some((r) => r === '--help' || r === '-h' || r === '--version')) return false;
      const base = tokenBasename(arg).toLowerCase();
      if (base === 'manage.py') {
        return firstPositionalArg(rest)?.value?.toLowerCase() === 'runserver';
      }
      return isDaemonScriptPath(arg);
    }
    return false;
  }

  // PHP runtime
  if (cmd === 'php') {
    if (args.includes('-S')) return true;
    const pos = firstPositionalArg(args, new Set(['-c', '-d']));
    if (!pos) return false;
    const rest = args.slice(pos.index + 1);
    if (rest.some((r) => r === '--help' || r === '-h' || r === '--version')) return false;
    if (tokenBasename(pos.value).toLowerCase() === 'artisan') {
      return firstPositionalArg(rest)?.value?.toLowerCase() === 'serve';
    }
    return isDaemonScriptPath(pos.value);
  }

  // Ruby runtime
  if (cmd === 'ruby') {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (arg.startsWith('-')) {
        if (arg === '-e' || arg === '-c' || HELP_OR_VERSION_FLAGS.has(arg)) return false;
        if ((arg === '-r' || arg === '-I') && i + 1 < args.length) i += 1;
        continue;
      }
      const rest = args.slice(i + 1);
      return isDaemonScriptPath(arg) && !rest.some((r) => r === '--help' || r === '-h' || r === '--version');
    }
    return false;
  }

  // Shell script runtimes
  if (cmd === 'sh' || cmd === 'bash' || cmd === 'zsh') {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (arg === '-c' || arg === '-lc') {
        const inner = args[i + 1];
        return depth < 1 && typeof inner === 'string' && isDaemonServerCommandInternal(inner, depth + 1);
      }
      if (arg.startsWith('-')) {
        if (SHELL_NON_SERVER_FLAGS.has(arg)) return false;
        continue;
      }
      const rest = args.slice(i + 1);
      return isDaemonScriptPath(arg) && !rest.some((r) => r === '--help' || r === '-h' || r === '--version');
    }
    return false;
  }

  // Go runtime (`go run server.go` only; never `go test` / `go build`)
  if (cmd === 'go') {
    if (String(args[0] || '').toLowerCase() !== 'run') return false;
    for (let i = 1; i < args.length; i += 1) {
      const arg = args[i];
      if (arg.startsWith('-')) continue;
      if (isDaemonScriptPath(arg)) return true;
    }
    return false;
  }

  // Package managers (npm, pnpm, yarn, bun, deno)
  if (cmd === 'npm' || cmd === 'pnpm' || cmd === 'yarn' || cmd === 'bun' || cmd === 'deno') {
    let idx = 0;
    while (idx < args.length && args[idx].startsWith('-')) {
      const arg = args[idx];
      if (arg === '--') { idx += 1; break; }
      if (HELP_OR_VERSION_FLAGS.has(arg)) return false;
      idx += (PKG_MANAGER_VALUE_FLAGS.has(arg) && idx + 1 < args.length) ? 2 : 1;
    }
    const subRaw = args[idx];
    if (!subRaw) return false;
    const sub = subRaw.toLowerCase();
    const rest = args.slice(idx + 1);

    if (cmd === 'deno') {
      if (sub === 'serve') return !hasHelpOrVersionArg(rest);
      if (sub === 'task') {
        const taskPos = firstPositionalArg(rest, new Set(['--cwd', '-c', '--config']));
        return Boolean(taskPos && DAEMON_PKG_SCRIPTS.has(taskPos.value.toLowerCase()));
      }
      if (sub === 'run') {
        const targetPos = firstPositionalArg(rest, new Set(['-c', '--config', '--import-map', '--env-file']));
        if (!targetPos) return false;
        return DAEMON_PKG_SCRIPTS.has(targetPos.value.toLowerCase()) || isDaemonScriptPath(targetPos.value);
      }
      return false;
    }

    if (sub === 'exec') {
      const execArgs = rest[0] === '--' ? rest.slice(1) : rest;
      return depth < 1 && execArgs.length > 0 && isDaemonTokens(execArgs, depth + 1);
    }
    if (PKG_NON_DAEMON_SUBCOMMANDS.has(sub)) return false;
    if (sub === 'run' || sub === 'run-script') {
      const scriptPos = firstPositionalArg(rest, PKG_MANAGER_VALUE_FLAGS);
      if (!scriptPos) return false;
      return DAEMON_PKG_SCRIPTS.has(scriptPos.value.toLowerCase())
        || (cmd === 'bun' && isDaemonScriptPath(scriptPos.value));
    }
    if (DAEMON_PKG_SCRIPTS.has(sub)) return true;
    if (cmd === 'bun' && isDaemonScriptPath(subRaw)) return true;
    return false;
  }

  // Known dev / HTTP servers, tunnels, hot-reload runners, and tail -f
  if (cmd === 'vite') return !hasAnyLowerToken(args, VITE_NON_SERVER_ARGS);
  if (cmd === 'storybook') return !hasAnyLowerToken(args, STORYBOOK_NON_SERVER_ARGS);
  if (cmd === 'next') {
    if (hasHelpOrVersionArg(args) || hasAnyLowerToken(args, new Set(['build']))) return false;
    const sub = firstPositionalArg(args)?.value?.toLowerCase() || '';
    return sub === 'dev' || sub === 'start';
  }
  if (cmd === 'nuxt' || cmd === 'nuxi' || cmd === 'astro' || cmd === 'svelte-kit') {
    if (hasHelpOrVersionArg(args) || hasAnyLowerToken(args, new Set(['build']))) return false;
    const sub = firstPositionalArg(args)?.value?.toLowerCase() || '';
    return sub === 'dev' || sub === 'preview';
  }
  if (DIRECT_DAEMON_SERVERS.has(cmd)) return !hasHelpOrVersionArg(args);
  if (cmd === 'ngrok') {
    if (hasHelpOrVersionArg(args)) return false;
    const sub = firstPositionalArg(args)?.value?.toLowerCase() || '';
    return Boolean(sub) && !NGROK_NON_SERVER_SUBCOMMANDS.has(sub);
  }
  if (cmd === 'frpc') {
    if (hasHelpOrVersionArg(args)) return false;
    const sub = firstPositionalArg(args, new Set(['-c', '--config']))?.value?.toLowerCase() || '';
    return !FRPC_NON_SERVER_SUBCOMMANDS.has(sub);
  }
  if (cmd === 'cloudflared') {
    if (hasHelpOrVersionArg(args)) return false;
    const tunnelIdx = args.findIndex((a) => a.toLowerCase() === 'tunnel');
    if (tunnelIdx < 0) return false;
    const afterTunnel = args.slice(tunnelIdx + 1);
    return !hasAnyLowerToken(afterTunnel, CLOUDFLARED_NON_SERVER_SUBCOMMANDS);
  }
  if (cmd === 'flask') {
    if (hasHelpOrVersionArg(args)) return false;
    return firstPositionalArg(args, new Set(['--app', '-A', '--env-file']))?.value?.toLowerCase() === 'run';
  }
  if (cmd === 'rails') {
    if (hasHelpOrVersionArg(args)) return false;
    const sub = firstPositionalArg(args)?.value?.toLowerCase() || '';
    return sub === 's' || sub === 'server';
  }
  if (cmd === 'jekyll') {
    if (hasHelpOrVersionArg(args)) return false;
    const sub = firstPositionalArg(args)?.value?.toLowerCase() || '';
    return sub === 'serve' || sub === 's';
  }
  if (cmd === 'hugo') {
    if (hasHelpOrVersionArg(args)) return false;
    const sub = firstPositionalArg(args)?.value?.toLowerCase() || '';
    return sub === 'server' || sub === 'serve';
  }
  if (cmd === 'mkdocs') {
    if (hasHelpOrVersionArg(args)) return false;
    return firstPositionalArg(args)?.value?.toLowerCase() === 'serve';
  }
  if (cmd === 'nginx') {
    return !args.some((arg) => NGINX_NON_SERVER_ARGS.has(arg));
  }
  if (cmd === 'caddy') {
    return args.length > 0 && !hasAnyLowerToken(args, CADDY_NON_SERVER_ARGS);
  }
  if (cmd === 'esbuild') {
    if (hasHelpOrVersionArg(args)) return false;
    return args.some((arg) => /^--serve(?:=|$)/i.test(arg));
  }
  if (cmd === 'tail') {
    if (hasHelpOrVersionArg(args)) return false;
    return args.some((arg) => /^-[a-zA-Z]*[fF]$/.test(arg) || /^--follow(?:=|$)/.test(arg));
  }

  return false;
}

function isDaemonServerCommandInternal(text, depth = 0) {
  const clean = stripTrailingRunningSuffix(text);
  if (!clean || isExplicitWaitOrTimerCommand(clean)) return false;
  const segments = splitShellSegments(clean);
  return segments.some((seg) => isDaemonTokens(tokenizeShellSegment(seg), depth));
}

export function isExplicitWaitOrTimerCommand(text) {
  const raw = String(text || '').trim();
  if (!raw) return false;
  return EXPLICIT_WAIT_OR_TIMER_RE.test(raw);
}

export function isDaemonServerCommand(text) {
  return isDaemonServerCommandInternal(text, 0);
}

const ANTIGRAVITY_SUBAGENT_TOOLS = new Set([
  'invoke_subagent',
  'send_message',
  'manage_subagents',
  'swarm',
  'swarm_wait',
  'post_message',
  'read_board',
  'run_workflow',
]);

const QUESTION_ENTER_INPUTS = new Set(['\r', '\n', '\r\n', '\x1b[13u', '\x1b[13;1u']);
const QUESTION_DIGIT_INPUTS = new Set('123456789');

// Terminal-generated passive reports (Focus, CPR, DA, OSC, DCS) are never user keystrokes.
// eslint-disable-next-line no-control-regex
const PASSIVE_TERMINAL_REPORT_RE = /^(?:\x1b\[[IO]|\x1b\[\d+;\d+R|\x1b\[\??[\d;]*c|\x1b\][\s\S]*(?:\x07|\x1b\\)|\x1bP[\s\S]*\x1b\\)$/;

const ESCAPE_NAVIGATES_AGENTS = new Set(['claude', 'codex', 'omp', 'pi', 'prime-agent']);
const DOUBLE_ESCAPE_AGENTS = new Set(['opencode', 'opencode2', 'copilot']);

export function isTerminalLeadStatus(status) {
  return status === 'done' || status === 'failed' || status === 'interrupted';
}

/**
 * Rank surviving child work: human-waiting > live subagent (working) > background shell/cron (monitoring) > null.
 */
export function classifyChildWorkLiveness({
  hasWaitingChild = false,
  hasLiveAgent = false,
  hasLiveNonAgent = false,
} = {}) {
  if (hasWaitingChild) return 'waiting';
  if (hasLiveAgent) return 'working';
  if (hasLiveNonAgent) return 'monitoring';
  return null;
}

/**
 * Fold lead agent status with surviving child work.
 * Lead verdicts never retire surviving subagents or background shells; only child exit or session death does.
 */
export function foldLeadWithChildWork({ leadStatus = 'idle', childWorkLiveness = null } = {}) {
  if (leadStatus === 'permission') {
    return { status: 'permission', heldByChildWork: false, workingMode: '' };
  }
  if (childWorkLiveness === 'waiting') {
    return {
      status: 'permission',
      heldByChildWork: isTerminalLeadStatus(leadStatus),
      workingMode: '',
    };
  }
  if (!isTerminalLeadStatus(leadStatus)) {
    return { status: leadStatus || 'idle', heldByChildWork: false, workingMode: '' };
  }
  if (childWorkLiveness === 'working') {
    return { status: 'working', heldByChildWork: true, workingMode: '' };
  }
  if (childWorkLiveness === 'monitoring') {
    return { status: 'monitoring', heldByChildWork: true, workingMode: 'monitoring' };
  }
  return { status: leadStatus, heldByChildWork: false, workingMode: '' };
}

function isClaudeAgentTaskType(taskType) {
  return taskType === 'agent'
    || taskType === 'subagent'
    || taskType === 'teammate'
    || taskType.includes('agent');
}

function isClaudeAmbientArtifactMonitor(taskType, description) {
  return taskType === 'monitor'
    && typeof description === 'string'
    && CLAUDE_AMBIENT_MONITOR_PREFIXES.some((prefix) => description.startsWith(prefix));
}

/**
 * Parse Claude Stop/SubagentStop `background_tasks` and `session_crons` inventories.
 * Absent/malformed `background_tasks` returns `present: false` so callers retain existing rosters.
 */
export function parseClaudeBackgroundTasks(raw) {
  const empty = {
    present: false,
    runningAgentIds: [],
    endedAgentIds: [],
    teammateIds: [],
    hasRunningNonAgentTask: false,
    runningNonAgentIds: [],
    runningNonAgentCommands: [],
  };
  if (!raw || typeof raw !== 'object') return empty;
  const crons = Array.isArray(raw.session_crons) ? raw.session_crons : (Array.isArray(raw.sessionCrons) ? raw.sessionCrons : null);
  const hasActiveCrons = Boolean(crons && crons.some((c) => {
    if (!c || typeof c !== 'object') return Boolean(c);
    const st = String(c.status || '').trim().toLowerCase();
    return !st || !CLAUDE_TERMINAL_BG_STATUSES.has(st);
  }));
  const list = Array.isArray(raw.background_tasks)
    ? raw.background_tasks
    : (Array.isArray(raw.backgroundTasks) ? raw.backgroundTasks : null);

  if (!list) {
    if (hasActiveCrons) {
      return { ...empty, hasRunningNonAgentTask: true, runningNonAgentIds: ['session-cron'] };
    }
    return empty;
  }

  const runningAgentIds = [];
  const endedAgentIds = [];
  const teammateIds = [];
  const runningNonAgentIds = [];
  const runningNonAgentCommands = [];
  let hasRunningNonAgentTask = hasActiveCrons;
  if (hasActiveCrons) runningNonAgentIds.push('session-cron');

  for (const item of list) {
    if (!item || typeof item !== 'object') {
      hasRunningNonAgentTask = true;
      continue;
    }
    const taskType = typeof item.type === 'string' ? item.type.trim().toLowerCase() : '';
    const taskStatus = typeof item.status === 'string' ? item.status.trim().toLowerCase() : '';
    const isTerminal = taskStatus.length > 0 && CLAUDE_TERMINAL_BG_STATUSES.has(taskStatus);
    if (!taskType) {
      if (!isTerminal) {
        const label = [item.command, item.description]
          .find((v) => typeof v === 'string' && v.trim().length > 0);
        if (
          item.is_daemon === true
          || item.isDaemon === true
          || (label && isDaemonServerCommand(label))
        ) {
          continue;
        }
        hasRunningNonAgentTask = true;
      }
      continue;
    }
    if (isClaudeAmbientArtifactMonitor(taskType, item.description)) {
      continue;
    }
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (isClaudeAgentTaskType(taskType)) {
      if (!id) continue;
      if (taskType === 'teammate') teammateIds.push(id);
      if (isTerminal) endedAgentIds.push(id);
      else runningAgentIds.push(id);
    } else if (!isTerminal) {
      const label = [item.command, item.description]
        .find((v) => typeof v === 'string' && v.trim().length > 0);
      const trimmedLabel = label ? label.trim() : '';
      const isCronTask = taskType === 'cron' || taskType.includes('cron');
      if (
        !isCronTask
        && (
          item.is_daemon === true
          || item.isDaemon === true
          || isDaemonServerCommand(trimmedLabel)
        )
      ) {
        continue;
      }
      hasRunningNonAgentTask = true;
      if (id) runningNonAgentIds.push(id);
      if (trimmedLabel) runningNonAgentCommands.push(trimmedLabel.slice(0, 120));
    }
  }

  return {
    present: true,
    runningAgentIds,
    endedAgentIds,
    teammateIds,
    hasRunningNonAgentTask,
    runningNonAgentIds,
    runningNonAgentCommands,
  };
}

export function isAntigravityFeedbackTool(toolName) {
  const norm = String(toolName || '').trim().toLowerCase();
  return norm === 'ask_question' || norm === 'ask_permission';
}

export function isAntigravitySwarmWaitTool(toolName) {
  return String(toolName || '').trim().toLowerCase() === 'swarm_wait';
}

export function isAntigravitySubagentTool(toolName) {
  return ANTIGRAVITY_SUBAGENT_TOOLS.has(String(toolName || '').trim().toLowerCase());
}

/**
 * Prefer an open `ask_question` over `ask_permission` so auto-approved permissions cannot hide a question.
 */
export function pickActiveFeedbackTool(openMap) {
  if (!openMap || openMap.size === 0) return null;
  let chosen = null;
  for (const entry of openMap.values()) {
    if (!entry) continue;
    if (String(entry.toolName || '').toLowerCase() === 'ask_question' || String(chosen?.toolName || '').toLowerCase() !== 'ask_question') {
      chosen = entry;
    }
  }
  return chosen;
}

export function isPassiveTerminalReport(data) {
  if (typeof data !== 'string' || !data) return false;
  return data.charCodeAt(0) === 0x1b && PASSIVE_TERMINAL_REPORT_RE.test(data);
}

export function isClaudePermissionApprovalInput(data) {
  return data === '1' || QUESTION_ENTER_INPUTS.has(data);
}

function readSingleSelectOptionCount(interactivePrompt) {
  if (!interactivePrompt || typeof interactivePrompt !== 'string') return null;
  try {
    const parsed = JSON.parse(interactivePrompt);
    if (!Array.isArray(parsed?.questions) || parsed.questions.length !== 1) return -1;
    const [question] = parsed.questions;
    if (!question || question.multiSelect === true || !Array.isArray(question.options)) return -1;
    const hasPreview = question.options.some((opt) => opt && typeof opt === 'object' && typeof opt.preview === 'string' && opt.preview.trim().length > 0);
    return hasPreview ? 0 : question.options.length;
  } catch {
    return -1;
  }
}

/**
 * True only when a single keystroke is enough to finish the whole interactive question prompt.
 */
export function isQuestionAnsweredSubmitInput(data, interactivePrompt) {
  if (typeof data !== 'string' || (!QUESTION_ENTER_INPUTS.has(data) && !QUESTION_DIGIT_INPUTS.has(data))) {
    return false;
  }
  const optionCount = readSingleSelectOptionCount(interactivePrompt);
  if (optionCount === -1) return false;
  if (QUESTION_ENTER_INPUTS.has(data)) return true;
  if (optionCount === null) return false;
  return Number(data) <= optionCount;
}

export function classifyInterruptInputIntent(data) {
  if (data === '\x1b') return 'plain-escape';
  if (data === '\x03') return 'ctrl-c';
  return null;
}

/**
 * Evaluate whether a terminal interrupt keystroke should be ignored, deferred, require a second Escape,
 * or arm an interrupt settlement timer.
 */
export function evaluateInterruptIntent({ agentType = '', intent = null, prevEscapeAt = 0, now = Date.now() } = {}) {
  if (!intent) return { action: 'ignore' };
  const agent = String(agentType || '').trim().toLowerCase();
  if (agent === 'grok') return { action: 'ignore' };
  if (intent === 'ctrl-c' && (agent === 'codex' || agent === 'droid')) {
    return { action: 'ignore' };
  }
  if (intent === 'plain-escape' && DOUBLE_ESCAPE_AGENTS.has(agent)) {
    if (prevEscapeAt > 0 && now - prevEscapeAt <= DOUBLE_ESCAPE_WINDOW_MS) {
      return { action: 'interrupt', settleMs: AGENT_INTERRUPT_SETTLE_MS };
    }
    return { action: 'need_second_escape' };
  }
  if (intent === 'plain-escape' && ESCAPE_NAVIGATES_AGENTS.has(agent)) {
    return { action: 'defer' };
  }
  return { action: 'interrupt', settleMs: AGENT_INTERRUPT_SETTLE_MS };
}

export function formatNoUpdateLabel(deltaMs) {
  const num = Number(deltaMs);
  if (!Number.isFinite(num) || num < 0) return '长时间无更新';
  const minutes = Math.max(1, Math.floor(num / 60_000));
  if (minutes < 60) return `${minutes}分钟无更新`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}小时无更新`;
  return `${Math.floor(hours / 24)}天无更新`;
}
