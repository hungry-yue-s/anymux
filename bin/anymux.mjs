#!/usr/bin/env node
// anymux — script the panel from inside a pane or over Hub /n/:serverId.

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, relative, resolve } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { assertLocalOnly, createPanelClient, resolveServerId } from '../lib/cli/client.js';
import { CliError, formatCliError, formatCliSuccess } from '../lib/cli/errors.js';
import { isAnymuxUri, resolveCommandTargets, resolveUriTarget } from '../lib/cli/pane-uri.js';
import {
  getBundledSkill,
  installBundledSkills,
  listBundledSkills,
  resolveEnabledCapabilities,
} from '../lib/cli/skills.js';
import {
  buildAgentContext,
  CLI_VERSION,
  COMMAND_SPECS,
  findCommandSpec,
  formatAgentContextSummary,
  formatCommandHelp,
  formatRootHelp,
  isCommandGroup,
  suggestCommands,
} from '../lib/cli/specs.js';

function tmux(args, options = {}) {
  return execFileSync('tmux', args, { encoding: 'utf8', ...options });
}

function currentPane(env = process.env) {
  return env?.TMUX_PANE || null;
}

export function parseTmuxServerPid(tmuxEnv = process.env.TMUX) {
  const parts = String(tmuxEnv || '').split(',');
  if (parts.length < 3) return null;
  const pid = parts[parts.length - 2].trim();
  return /^\d+$/.test(pid) && Number(pid) > 0 ? pid : null;
}

export function collectSourceContext({ explicitPane = null, env = process.env, pid = process.pid } = {}) {
  const trimmedExplicit = typeof explicitPane === 'string' && explicitPane.trim() ? explicitPane.trim() : null;
  const trimmedEnv = typeof env?.TMUX_PANE === 'string' && env.TMUX_PANE.trim() ? env.TMUX_PANE.trim() : null;
  const paneSource = trimmedExplicit ? 'arg' : (trimmedEnv ? 'env' : 'none');
  const paneId = trimmedExplicit || trimmedEnv || null;
  const tmuxServerPid = parseTmuxServerPid(env?.TMUX ?? '');
  const rawThread = env?.CODEX_THREAD_ID || env?.CODEX_SESSION_ID || '';
  const codexThreadId = typeof rawThread === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(rawThread.trim())
    ? rawThread.trim() : null;
  return {
    ...(paneId ? { paneId } : {}),
    paneSource,
    ...(tmuxServerPid ? { tmuxServerPid } : {}),
    ...(Number.isInteger(pid) && pid > 1 ? { callerPid: pid } : {}),
    ...(codexThreadId ? { codexThreadId } : {}),
  };
}

function quoteArg(value) {
  const str = String(value);
  return /^[A-Za-z0-9_./:@%+=,-]+$/.test(str) ? str : `'${str.replace(/'/g, `'\\''`)}'`;
}

export function formatRetryCommand(subcommandArgs, { scriptPath = process.argv[1] } = {}) {
  const prefix = scriptPath ? ['node', quoteArg(scriptPath)] : ['anymux'];
  return [...prefix, ...subcommandArgs.map(quoteArg)].join(' ');
}

function appendRetryHint(error, retryCommand) {
  const message = error?.message || '';
  if (/\bpreview_source_(?:ambiguous|untrusted|unavailable|invalid_pane)\b/.test(message) && message.includes('--pane')) {
    error.message = `${message}\nRetry command:\n  ${retryCommand}`;
    if (error instanceof CliError) {
      error.nextSteps = [`Run retry command: ${retryCommand}`];
    }
  }
  throw error;
}

function takeOption(args, names, { flag = false, allowEmpty = false } = {}) {
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === '--') return flag ? false : null;
    if (names.includes(token)) {
      if (flag) { args.splice(i, 1); return true; }
      const value = args[i + 1];
      if (value === undefined || value === '--') {
        throw new CliError('invalid_argument', `${token} needs a value`, { exitCode: 2 });
      }
      args.splice(i, 2);
      return value;
    }
    const eq = token.indexOf('=');
    if (eq > 2 && token.startsWith('--')) {
      const optName = token.slice(0, eq);
      if (names.includes(optName)) {
        if (flag) {
          throw new CliError('invalid_argument', `${optName} does not take a value`, { exitCode: 2 });
        }
        const value = token.slice(eq + 1);
        if (!allowEmpty && value === '') {
          throw new CliError('invalid_argument', `${optName} needs a non-empty value`, { exitCode: 2 });
        }
        args.splice(i, 1);
        return value;
      }
    }
  }
  return flag ? false : null;
}

function rejectUnknownOptions(args, commandPath = null) {
  for (const token of args) {
    if (token === '--') break;
    if (token.startsWith('-') && token.length > 1) {
      const nextSteps = commandPath?.length
        ? [`Run \`anymux ${commandPath.join(' ')} --help\` to see supported options.`]
        : ['Run `anymux --help` to see supported options.'];
      throw new CliError('invalid_argument', `Unknown option: ${token}`, {
        data: { option: token, ...(commandPath?.length ? { command: commandPath.join(' ') } : {}) },
        nextSteps,
        exitCode: 2,
      });
    }
  }
}

function rest(args) {
  const idx = args.indexOf('--');
  if (idx === -1) return args;
  return [...args.slice(0, idx), ...args.slice(idx + 1)];
}

function wrapTmuxError(commandName, err) {
  if (err instanceof CliError) return err;
  const stderr = typeof err?.stderr === 'string'
    ? err.stderr.trim()
    : (Buffer.isBuffer(err?.stderr) ? err.stderr.toString('utf8').trim() : '');
  const code = err?.code ? String(err.code) : '';
  if (code === 'ENOENT') {
    return new CliError('tmux_unavailable', `tmux binary not found while running \`anymux ${commandName}\``, {
      data: { command: commandName, code },
      nextSteps: ['Install tmux or ensure tmux is available on PATH.'],
      exitCode: 1,
    });
  }
  const detail = stderr || err?.message || `tmux ${commandName} failed`;
  const noServer = /no server running|failed to connect to server/i.test(detail);
  return new CliError(noServer ? 'tmux_unavailable' : 'tmux_error', detail, {
    data: {
      command: commandName,
      ...(typeof err?.status === 'number' ? { status: err.status } : {}),
      ...(code ? { code } : {}),
    },
    nextSteps: noServer || /can't find (?:pane|window|session)/i.test(detail)
      ? ['Check that a local tmux server and target pane exist (`tmux list-panes -a`).']
      : [],
    exitCode: 1,
  });
}

function runTmux(commandName, execTmux, tmuxArgs) {
  try {
    return execTmux(tmuxArgs);
  } catch (err) {
    throw wrapTmuxError(commandName, err);
  }
}

/** A path as the panel takes it: absolute, `~/...`, or relative to this shell's directory. */
function absolutePath(target, cwd = process.cwd()) {
  return target.startsWith('/') || target.startsWith('~') ? target : resolve(cwd, target);
}

/**
 * `notes.md#Next steps` -> the file and the heading, but only when that file
 * exists and the whole string does not (a name may contain `#`).
 */
export function splitFragment(target, exists = existsSync) {
  const at = target.lastIndexOf('#');
  if (at <= 0 || at === target.length - 1 || exists(target)) return { target, fragment: null };
  const file = target.slice(0, at);
  return exists(file) ? { target: file, fragment: target.slice(at + 1) } : { target, fragment: null };
}

/** Pane ids in a tmux layout string: leaves are `WxH,X,Y,ID`. */
export function layoutPanes(layout) {
  const ids = new Set();
  const re = /\d+x\d+,\d+,\d+,(\d+)/g;
  let match;
  while ((match = re.exec(layout))) ids.add('%' + match[1]);
  return ids;
}

/** Turns one control-mode line into zero or more events. */
export function controlEvents(line, panesByWindow) {
  const parts = line.split(' ');
  const at = new Date().toISOString();
  switch (parts[0]) {
    case '%layout-change': {
      const windowId = parts[1];
      const next = layoutPanes(parts[2] || '');
      const previous = panesByWindow.get(windowId) || new Set();
      panesByWindow.set(windowId, next);
      const events = [];
      for (const id of next) if (!previous.has(id) && previous.size) events.push({ event: 'pane_spawned', at, windowId, paneId: id });
      for (const id of previous) if (!next.has(id)) events.push({ event: 'pane_closed', at, windowId, paneId: id });
      events.push({ event: 'layout_changed', at, windowId, layout: parts[2] });
      return events;
    }
    case '%window-add': return [{ event: 'window_added', at, windowId: parts[1] }];
    case '%window-close':
    case '%unlinked-window-close':
      panesByWindow.delete(parts[1]);
      return [{ event: 'window_closed', at, windowId: parts[1] }];
    case '%window-renamed': return [{ event: 'window_renamed', at, windowId: parts[1], name: parts.slice(2).join(' ') }];
    case '%window-pane-changed': return [{ event: 'pane_focused', at, windowId: parts[1], paneId: parts[2] }];
    case '%session-window-changed': return [{ event: 'window_focused', at, sessionId: parts[1], windowId: parts[2] }];
    case '%sessions-changed': return [{ event: 'sessions_changed', at }];
    case '%session-renamed': return [{ event: 'session_renamed', at, sessionId: parts[1], name: parts.slice(2).join(' ') }];
    case '%pane-mode-changed': return [{ event: 'pane_mode_changed', at, paneId: parts[1] }];
    case '%exit': return [{ event: 'exit', at }];
    default: return [];
  }
}

export function parseWorkspaceArgs(argv) {
  const args = [...argv];
  const sub = (!args[0] || args[0].startsWith('-')) ? 'list' : args.shift();
  const name = takeOption(args, ['--name', '-n']);
  const cwd = takeOption(args, ['--cwd', '-c']);
  const session = takeOption(args, ['--session', '-s']);
  rejectUnknownOptions(args, ['workspace', sub]);
  return { sub, name, cwd, session };
}

export function parseWorktreeArgs(argv, cwdDefault = process.cwd()) {
  const args = [...argv];
  const sub = (!args[0] || args[0].startsWith('-')) ? 'list' : args.shift();
  const repo = takeOption(args, ['--repo', '-C']) || cwdDefault;
  const baseRef = takeOption(args, ['--base', '-b']);
  const openWindow = takeOption(args, ['--open'], { flag: true });
  const force = takeOption(args, ['--force', '-f'], { flag: true });
  rejectUnknownOptions(args, ['worktree', sub]);
  const target = rest(args)[0] || null;
  return { sub, repo, baseRef, openWindow, force, target };
}

export function parsePaneArgs(argv, envPane = currentPane()) {
  const args = [...argv];
  const sub = args.shift();
  const rawPane = takeOption(args, ['--pane', '-t']);
  const rawWindow = takeOption(args, ['--window', '-w']);
  const dir = takeOption(args, ['--dir', '--direction', '-d']) || 'horizontal';
  const payloadRaw = takeOption(args, ['--payload']);
  const url = takeOption(args, ['--url']);
  const path = takeOption(args, ['--path']);
  const optLabel = takeOption(args, ['--label']);
  rejectUnknownOptions(args, sub ? ['pane', sub] : ['pane']);
  const positionals = rest(args);
  const resolvedPane = rawPane ? resolveUriTarget({ raw: rawPane, expectedKind: 'pane', label: '--pane' }).id : null;
  const resolvedWindow = rawWindow ? resolveUriTarget({ raw: rawWindow, expectedKind: 'window', label: '--window' }).id : null;
  const pane = resolvedPane || envPane;
  const windowId = resolvedWindow;
  let payload = payloadRaw ?? '';
  if (url || path) {
    let base = {};
    if (payload) {
      try { base = JSON.parse(payload); } catch { base = {}; }
    }
    if (url) base.url = url;
    if (path) base.path = path;
    payload = JSON.stringify(base);
  }
  const kind = (sub === 'open' || sub === 'set-kind') ? (positionals[0] || '') : '';
  const label = optLabel ?? (sub === 'rename' ? positionals.join(' ').trim() : '');
  return {
    sub, pane, windowId, dir, label,
    ...(sub === 'open' || sub === 'set-kind' ? { kind, payload } : {}),
  };
}

export function parseSessionsArgs(argv) {
  const args = [...argv];
  const provider = takeOption(args, ['--provider', '-p']) || '';
  const q = takeOption(args, ['--q', '-q']) || '';
  const limit = Number(takeOption(args, ['--limit', '-l']) || '50') || 50;
  rejectUnknownOptions(args, ['sessions']);
  return { provider, q, limit };
}

function usageError(commandPath, reason = '') {
  const path = Array.isArray(commandPath) && commandPath.length ? commandPath : [];
  const spec = path.length ? findCommandSpec(path) : null;
  const help = path.length ? formatCommandHelp(path) : formatRootHelp();
  const cmdLabel = spec ? spec.command : path.join(' ');
  const concise = reason
    || (spec
      ? `Invalid usage for \`anymux ${spec.command}\`. Usage: ${spec.usage}`
      : (cmdLabel ? `Invalid usage for \`anymux ${cmdLabel}\`` : 'Invalid command usage'));
  const nextSteps = cmdLabel
    ? [`Run \`anymux ${cmdLabel} --help\` for usage and examples.`]
    : ['Run `anymux --help` or `anymux agent-context --json`.'];
  const err = new CliError('invalid_argument', help || formatRootHelp(), {
    data: {
      ...(cmdLabel ? { command: cmdLabel } : {}),
      ...(spec?.usage ? { usage: spec.usage } : {}),
    },
    nextSteps,
    exitCode: 2,
  });
  err._conciseMessage = concise;
  throw err;
}

function extractGlobalOptions(argv, env) {
  const args = [...argv];
  let json = false;
  let help = false;
  let version = false;
  let serverFlag = null;
  const clean = [];

  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token === '--') {
      clean.push(...args.slice(i));
      break;
    }
    const cmd = clean[0];
    const isRun = cmd === 'run';
    const isSplit = cmd === 'split';
    if (isRun || isSplit) {
      const takesValue = token === '-t' || token === '--pane'
        || (isSplit && (token === '-c' || token === '--cwd'));
      if (takesValue) {
        clean.push(token);
        if (i + 1 < args.length && args[i + 1] !== '--') {
          clean.push(args[i + 1]);
          i += 1;
        }
        continue;
      }
      const isLeadingOpt = token.startsWith('--pane=')
        || (isSplit && (
          token === '-h' || token === '--horizontal'
          || token === '-v' || token === '--vertical'
          || token.startsWith('--cwd=')
        ));
      if (isLeadingOpt) {
        clean.push(token);
        continue;
      }
      if (!token.startsWith('-') || token === '-') {
        clean.push(...args.slice(i));
        break;
      }
    }
    if (token === '--json') {
      json = true;
    } else if (token === '--help' || (token === '-h' && !isSplit)) {
      help = true;
    } else if ((token === '--version' || token === '-v') && clean.length === 0) {
      version = true;
    } else if (token === '--server' || token === '-S') {
      const value = args[i + 1];
      if (value === undefined || value === '--') {
        throw new CliError('invalid_argument', `${token} needs a value`, {
          nextSteps: ['Pass a server ID such as `--server local` or run `anymux server list --json`.'],
          exitCode: 2,
        });
      }
      serverFlag = value;
      i += 1;
    } else if (token.startsWith('--server=')) {
      serverFlag = token.slice('--server='.length);
      if (!serverFlag) {
        throw new CliError('invalid_argument', '--server needs a non-empty value', { exitCode: 2 });
      }
    } else {
      clean.push(token);
    }
  }

  const resolvedServerId = resolveServerId({ flagValue: serverFlag, env });
  return {
    args: clean,
    json,
    help,
    version,
    serverId: resolvedServerId,
    explicitServerId: serverFlag !== null ? resolvedServerId : null,
  };
}

function splitPositionalUri(positionals) {
  const uris = [];
  const others = [];
  for (const item of positionals) {
    if (isAnymuxUri(item)) uris.push(item);
    else others.push(item);
  }
  if (uris.length > 1) {
    throw new CliError('invalid_argument', 'Only one anymux:// URI target may be provided', {
      data: { uris },
      exitCode: 2,
    });
  }
  return { posUri: uris[0] || null, others };
}

function scopedSourceContext({ explicitPane = null, serverId = 'local', env = process.env, pid = process.pid } = {}) {
  return collectSourceContext({
    explicitPane,
    env: serverId === 'local' ? env : {},
    pid,
  });
}

function helpPathFromTokens(tokens) {
  if (!tokens.length) return [];
  const two = tokens.slice(0, 2);
  if (findCommandSpec(two) || isCommandGroup(two)) return two;
  return [tokens[0]];
}

function formatStatusText(data) {
  const lines = [
    `server:   ${data.server}`,
    `version:  ${data.version || 'unknown'} (protocol ${data.protocol ?? '?'})`,
    `host:     ${data.hostname || 'unknown'} (${data.platform || '?'}/${data.arch || '?'})`,
    `tmux:     ${data.tmux?.available ? (data.tmux.version || 'available') : `unavailable (${data.tmux?.reason || 'missing'})`}`,
    `plugins:  ${Array.isArray(data.plugins) ? data.plugins.join(', ') : 'unknown'}`,
  ];
  const panes = data.agentStatus?.panes;
  if (panes) {
    const count = Array.isArray(panes) ? panes.length : (typeof panes === 'object' ? Object.keys(panes).length : 0);
    lines.push(`agents:   ${count} tracked pane(s)`);
  }
  return lines.join('\n');
}

function formatServerListText(data) {
  const servers = Array.isArray(data?.servers) ? data.servers : (Array.isArray(data) ? data : []);
  if (!servers.length) return 'No servers registered.';
  return servers.map((s) => {
    const id = s.id || '?';
    const name = s.name && s.name !== id ? ` (${s.name})` : '';
    const state = typeof s.status === 'string'
      ? s.status
      : (s.status?.state || s.state || (s.connected ? 'connected' : 'unknown'));
    const transport = s.mode || s.status?.workspace?.transport || (s.status?.node?.installed ? 'node' : '');
    const mode = transport ? ` [${transport}]` : '';
    return `${id}${name}: ${state}${mode}`;
  }).join('\n');
}

function formatSkillsListText(topics) {
  return topics.map((t) => `${t.name}: ${t.description}`).join('\n');
}

function formatSkillInstallText(result) {
  const lines = result.results.map((r) => `${r.status.padEnd(9)} ${r.name} -> ${r.target} (${r.path})`);
  if (result.warnings.length) {
    lines.push('', 'Warnings:');
    for (const w of result.warnings) lines.push(`  - ${w}`);
  }
  return lines.join('\n');
}

async function cmdStatus({ args = [], client, json, writeOut }) {
  rejectUnknownOptions(args, ['status']);
  const info = await client.requestJson('GET', '/api/node/info');
  let agentStatus = null;
  try {
    agentStatus = await client.requestJson('GET', '/api/agent-status', null, { timeoutMs: 2000 });
  } catch {
    agentStatus = null;
  }
  const payload = {
    server: client.serverId,
    reachable: true,
    ...info,
    ...(agentStatus ? { agentStatus } : {}),
  };
  writeOut(formatCliSuccess(payload, { json, formatText: formatStatusText }));
}

function cmdAgentContext({ args = [], serverId, json, writeOut }) {
  rejectUnknownOptions(args, ['agent-context']);
  assertLocalOnly('agent-context', serverId, ['Drop --server or pass `--server local`.']);
  const schema = buildAgentContext(COMMAND_SPECS);
  writeOut(formatCliSuccess(schema, { json, formatText: formatAgentContextSummary }));
}

async function cmdServer({ args, client, json, writeOut }) {
  const sub = (!args[0] || args[0].startsWith('-')) ? 'list' : args.shift();
  if (sub !== 'list') usageError(['server']);
  rejectUnknownOptions(args, ['server', 'list']);
  assertLocalOnly('server list', client.serverId, [
    'Server registry belongs to the local Hub; drop --server or pass `--server local`.',
  ]);
  const data = await client.requestJson('GET', '/api/servers', null, { scope: 'hub' });
  writeOut(formatCliSuccess(data, { json, formatText: formatServerListText }));
}

async function cmdSkills({ args, client, json, writeOut, writeErr = () => {}, projectDir, userHome, env }) {
  const sub = args.shift();
  if (!sub) usageError(['skills']);

  if (sub === 'list') {
    rejectUnknownOptions(args, ['skills', 'list']);
    const topics = await listBundledSkills({ projectDir });
    writeOut(formatCliSuccess({ topics }, { json, formatText: (d) => formatSkillsListText(d.topics) }));
    return;
  }

  if (sub === 'get') {
    const listReferences = takeOption(args, ['--references'], { flag: true });
    const full = takeOption(args, ['--full'], { flag: true });
    const reference = takeOption(args, ['--reference']);
    rejectUnknownOptions(args, ['skills', 'get']);
    const name = rest(args)[0];
    if (!name) usageError(['skills', 'get']);
    const caps = await resolveEnabledCapabilities({ client });
    const result = await getBundledSkill({
      name,
      reference,
      listReferences,
      full,
      projectDir,
      enabledCapabilities: caps.enabled,
      verified: caps.verified,
    });
    if (!json && result.warnings?.length) {
      for (const warning of result.warnings) writeErr(`[anymux] warning: ${warning}\n`);
    }
    writeOut(formatCliSuccess(result.data, {
      json,
      warnings: result.warnings,
      formatText: (data) => {
        if (result.mode === 'references') return data.references.join('\n');
        return data.markdown;
      },
    }));
    return;
  }

  if (sub === 'install' || sub === 'update') {
    assertLocalOnly(`skills ${sub}`, client.serverId, ['Skill symlinks can only be managed on the local machine.']);
    const agents = takeOption(args, ['--agent']);
    rejectUnknownOptions(args, ['skills', sub]);
    const names = rest(args).filter(Boolean);
    const result = await installBundledSkills({
      names: names.length ? names : null,
      agents,
      update: sub === 'update',
      projectDir,
      userHome,
      env,
    });
    writeOut(formatCliSuccess(result, {
      json,
      warnings: result.warnings,
      formatText: formatSkillInstallText,
    }));
    return;
  }

  usageError(['skills']);
}

async function cmdOpen({ args, serverId, explicitServerId = null, getClient, json, writeOut, env, pid, cwd, scriptPath }) {
  takeOption(args, ['--preview', '-p'], { flag: true });
  const dock = takeOption(args, ['--dock', '-d'], { flag: true });
  const split = takeOption(args, ['--split', '--in-pane'], { flag: true });
  const background = takeOption(args, ['--background', '-b'], { flag: true });
  const changed = takeOption(args, ['--changed'], { flag: true });
  const mode = takeOption(args, ['--mode']) || 'diff';
  const directionOpt = takeOption(args, ['--direction']);
  const standalone = takeOption(args, ['--standalone'], { flag: true });
  const label = takeOption(args, ['--label']);
  const repo = takeOption(args, ['--repo', '-C']);
  const replaces = takeOption(args, ['--replaces']);
  const kind = takeOption(args, ['--kind']);
  const owner = takeOption(args, ['--owner']);
  const explicitPane = takeOption(args, ['--pane', '-t']);
  rejectUnknownOptions(args, ['open']);
  const { posUri, others } = splitPositionalUri(rest(args));
  const resolved = resolveCommandTargets({
    explicitServerId,
    defaultServerId: serverId,
    optPane: explicitPane,
    posTarget: posUri,
    expectedPosKind: 'pane',
  });
  const activeClient = getClient(resolved.serverId);
  const sourceCtx = scopedSourceContext({ explicitPane: resolved.paneId, serverId: resolved.serverId, env, pid });

  let direction = null;
  if (directionOpt !== null) {
    if (directionOpt === 'vertical' || directionOpt === 'v') direction = 'vertical';
    else if (directionOpt === 'horizontal' || directionOpt === 'h') direction = 'horizontal';
    else throw new CliError('invalid_argument', '--direction must be horizontal|vertical', { exitCode: 2 });
  }

  if (changed) {
    if (others.length > 0) usageError(['open']);
    const absRepo = absolutePath(repo || '.', cwd);
    const retryArgs = [
      'open', '--changed', '--mode', mode, '--repo', absRepo, '--pane', '<PANE_ID>',
    ];
    const result = await activeClient.postJson('/api/open/changed', {
      repo: absRepo,
      cwd,
      mode,
      ...sourceCtx,
    }).catch((error) => appendRetryHint(error, formatRetryCommand(retryArgs, { scriptPath })));
    writeOut(formatCliSuccess(result, {
      json,
      formatText: (d) => `opened ${d.count} changed file(s) from ${d.repoRoot}`,
    }));
    return;
  }

  if (others.length > 1) usageError(['open']);
  const raw = others[0] || null;
  if (!raw) {
    usageError(['open'], posUri ? 'anymux open requires a <file | url> or --changed alongside the pane URI' : '');
  }
  let body;
  let retryArgs = null;
  if (/^https?:\/\//i.test(raw)) {
    body = { url: raw };
    if (split) {
      body.placement = 'pane';
      body.cwd = cwd;
      if (direction) body.direction = direction;
      if (standalone) body.standalone = true;
      if (label) body.label = label;
      Object.assign(body, sourceCtx);
      retryArgs = [
        'open', '--split', '--pane', '<PANE_ID>',
        ...(direction ? ['--direction', direction] : []),
        ...(standalone ? ['--standalone'] : []),
        ...(label ? ['--label', label] : []),
        raw,
      ];
    } else if (sourceCtx.paneId) {
      body.paneId = sourceCtx.paneId;
    }
  } else {
    const { target, fragment } = splitFragment(raw);
    body = { path: absolutePath(target, cwd) };
    if (split) {
      body.placement = 'pane';
      body.cwd = cwd;
      if (direction) body.direction = direction;
      if (standalone) body.standalone = true;
      if (label) body.label = label;
      Object.assign(body, sourceCtx);
      retryArgs = [
        'open', '--split', '--pane', '<PANE_ID>',
        ...(direction ? ['--direction', direction] : []),
        ...(standalone ? ['--standalone'] : []),
        ...(label ? ['--label', label] : []),
        ...(kind ? ['--kind', kind] : []),
        raw,
      ];
    } else if (dock || background) {
      body.placement = 'dock';
      body.cwd = cwd;
      if (background) body.activate = false;
      else if (/\.(?:viz|diagram|explainer)\.html?$/i.test(body.path)) body.activate = true;
      Object.assign(body, sourceCtx);
      retryArgs = [
        'open',
        background ? '--background' : '--dock',
        '--pane', '<PANE_ID>',
        ...(replaces ? ['--replaces', absolutePath(replaces, cwd)] : []),
        ...(kind ? ['--kind', kind] : []),
        ...(owner ? ['--owner', owner] : []),
        raw,
      ];
    } else if (sourceCtx.paneId) {
      body.paneId = sourceCtx.paneId;
    }
    if (fragment) body.fragment = fragment;
    if (replaces) body.replaces = absolutePath(replaces, cwd);
    if (kind) body.kind = kind;
    if (owner) body.owner = owner;
  }
  const result = await activeClient.postJson('/api/open', body).catch((error) => {
    if (retryArgs) appendRetryHint(error, formatRetryCommand(retryArgs, { scriptPath }));
    throw error;
  });
  writeOut(formatCliSuccess(result, {
    json,
    formatText: (res) => {
      if (body.placement === 'pane') {
        return `opened ${res.path || res.url} in pane ${res.paneId || ''} (window ${res.windowId || ''})`.trim();
      }
      if (body.placement === 'dock') {
        return `requested ${res.path || res.url} (side panel, window ${res.windowId}${res.paneId ? `, pane ${res.paneId}` : ''})`;
      }
      return `requested ${res.path || res.url}`;
    },
  }));
}

async function cmdGit({ args, serverId, explicitServerId = null, getClient, json, writeOut, env, pid, cwd, scriptPath }) {
  if (args.shift() !== 'show') usageError(['git', 'show']);
  const background = takeOption(args, ['--background', '-b'], { flag: true });
  const repo = takeOption(args, ['--repo', '-C']) || '.';
  const explicitPane = takeOption(args, ['--pane', '-t']);
  rejectUnknownOptions(args, ['git', 'show']);
  const { posUri, others: remaining } = splitPositionalUri(rest(args));
  const resolved = resolveCommandTargets({
    explicitServerId,
    defaultServerId: serverId,
    optPane: explicitPane,
    posTarget: posUri,
    expectedPosKind: 'pane',
  });
  const activeClient = getClient(resolved.serverId);
  const sourceCtx = scopedSourceContext({ explicitPane: resolved.paneId, serverId: resolved.serverId, env, pid });
  const commit = remaining[0] || 'HEAD';
  if (remaining.length > 1 || !/^(HEAD|[0-9a-f]{4,64})$/i.test(commit)) {
    throw new CliError('invalid_argument', 'expected a commit hash or HEAD', { exitCode: 2 });
  }
  const absRepo = absolutePath(repo, cwd);
  const retryArgs = [
    'git', 'show', commit,
    ...(background ? ['--background'] : []),
    '--repo', absRepo,
    '--pane', '<PANE_ID>',
  ];
  const data = await activeClient.postJson('/api/git/open', {
    path: absRepo,
    commit,
    cwd,
    activate: !background,
    ...sourceCtx,
  }).catch((error) => appendRetryHint(error, formatRetryCommand(retryArgs, { scriptPath })));

  writeOut(formatCliSuccess(data, {
    json,
    formatText: (d) => `requested commit ${d.commit} in ${d.path} (window ${d.windowId}${d.paneId ? `, pane ${d.paneId}` : ''}${background ? ', background' : ''})`,
  }));
}

async function cmdAnnotations({ args, serverId, explicitServerId = null, getClient, json, writeOut, env, pid }) {
  const sub = (!args[0] || args[0].startsWith('-')) ? 'list' : args.shift();
  if (sub === 'list') {
    const scopeKey = takeOption(args, ['--scope']) || '';
    const pathFilter = takeOption(args, ['--path']) || '';
    const explicitWindow = takeOption(args, ['--window']) || null;
    const explicitPane = takeOption(args, ['--pane', '-t']);
    rejectUnknownOptions(args, ['annotations']);
    const resolved = resolveCommandTargets({
      explicitServerId,
      defaultServerId: serverId,
      optPane: explicitPane,
      optWindow: explicitWindow,
    });
    const windowId = resolved.windowId || '';
    const query = new URLSearchParams();
    if (scopeKey) query.set('scopeKey', scopeKey);
    if (pathFilter) query.set('path', pathFilter);
    if (windowId) query.set('windowId', windowId);
    const qs = query.toString();
    const data = await getClient(resolved.serverId).requestJson('GET', `/api/dock/annotations${qs ? `?${qs}` : ''}`);
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => {
        const list = d.annotations || [];
        if (!list.length) return '(no annotations)';
        return list.map((a) => `${a.id}  ${a.path || a.scopeKey}:L${a.startLine}${a.endLine > a.startLine ? `-L${a.endLine}` : ''}  ${a.comment}`).join('\n');
      },
    }));
    return;
  }
  if (sub === 'add') {
    const scopeKey = takeOption(args, ['--scope']) || 'default';
    const path = takeOption(args, ['--path']) || '';
    const startLine = Number(takeOption(args, ['--line']) || '1') || 1;
    const endLine = Number(takeOption(args, ['--end-line']) || String(startLine)) || startLine;
    const explicitPane = takeOption(args, ['--pane', '-t']);
    const explicitWindow = takeOption(args, ['--window']) || null;
    const commentOpt = takeOption(args, ['--comment']);
    rejectUnknownOptions(args, ['annotations']);
    const comment = commentOpt ?? rest(args).join(' ');
    if (!comment) usageError(['annotations']);
    const resolved = resolveCommandTargets({
      explicitServerId,
      defaultServerId: serverId,
      optPane: explicitPane,
      optWindow: explicitWindow,
    });
    const sourceCtx = scopedSourceContext({ explicitPane: resolved.paneId, serverId: resolved.serverId, env, pid });
    const windowId = resolved.windowId;
    const data = await getClient(resolved.serverId).postJson('/api/dock/annotations', {
      scopeKey,
      path,
      startLine,
      endLine,
      comment,
      ...(sourceCtx.paneId ? { paneId: sourceCtx.paneId } : {}),
      ...(windowId ? { windowId } : {}),
    });
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `added ${d.annotation?.id} (${d.annotation?.path || d.annotation?.scopeKey}:L${d.annotation?.startLine})`,
    }));
    return;
  }
  if (sub === 'delete') {
    const idOpt = takeOption(args, ['--id']);
    rejectUnknownOptions(args, ['annotations']);
    const id = idOpt || rest(args)[0];
    if (!id) usageError(['annotations']);
    const data = await getClient(serverId).requestJson('DELETE', `/api/dock/annotations/${encodeURIComponent(id)}`);
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => (d.removed ? `deleted annotation ${id}` : `annotation ${id} not found`),
    }));
    return;
  }
  usageError(['annotations']);
}

async function cmdDoc({ args, client, json, writeOut, cwd, platform }) {
  const [action, ...more] = args;
  if (action !== 'path') usageError(['doc', 'path']);
  const html = takeOption(more, ['--html'], { flag: true });
  rejectUnknownOptions(more, ['doc', 'path']);
  const name = rest(more).join(' ').trim();
  if (!name) usageError(['doc', 'path']);
  const result = await client.postJson('/api/agent-docs/draft', { cwd, name, ext: html ? 'html' : undefined });
  writeOut(formatCliSuccess(result, {
    json,
    formatText: (res) => (platform === 'win32' ? res.nativePath : res.path),
  }));
}

async function openFileInDock({
  targetPath,
  background = false,
  replaces = null,
  kind = null,
  owner = null,
  explicitPane = null,
  client,
  env,
  pid,
  cwd,
  scriptPath,
}) {
  const sourceCtx = collectSourceContext({ explicitPane, env, pid });
  const { target, fragment } = splitFragment(targetPath);
  const body = {
    path: absolutePath(target, cwd),
    placement: 'dock',
    cwd,
    activate: !background,
    ...sourceCtx,
    ...(fragment ? { fragment } : {}),
    ...(replaces ? { replaces: absolutePath(replaces, cwd) } : {}),
    ...(kind ? { kind } : {}),
    ...(owner ? { owner } : {}),
  };
  const retryArgs = [
    'open',
    background ? '--background' : '--dock',
    '--pane', '<PANE_ID>',
    ...(replaces ? ['--replaces', absolutePath(replaces, cwd)] : []),
    ...(kind ? ['--kind', kind] : []),
    ...(owner ? ['--owner', owner] : []),
    targetPath,
  ];
  return client.postJson('/api/open', body).catch((error) => {
    appendRetryHint(error, formatRetryCommand(retryArgs, { scriptPath }));
  });
}

function readVizTextInput(filePath, cwd) {
  try {
    return filePath === '-'
      ? readFileSync(0, 'utf8')
      : readFileSync(absolutePath(filePath, cwd), 'utf8');
  } catch (error) {
    throw new CliError('invalid_argument', `Unable to read input file "${filePath}": ${error?.message || error}`, {
      data: { file: filePath },
      exitCode: 2,
    });
  }
}

function readVizJsonInput(filePath, cwd) {
  const raw = readVizTextInput(filePath, cwd);
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new CliError('invalid_argument', `Invalid JSON in "${filePath}": ${error?.message || error}`, {
      data: { file: filePath },
      exitCode: 2,
    });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CliError('invalid_argument', `Visualization IR in "${filePath}" must be a JSON object`, {
      data: { file: filePath },
      exitCode: 2,
    });
  }
  return parsed;
}

function vizSlugFromSpec(spec, irFile) {
  const fallbackName = irFile && irFile !== '-' ? basename(irFile, extname(irFile)) : '';
  const raw = String(spec?.title || fallbackName || spec?.type || 'diagram')
    .normalize('NFC')
    .trim()
    .replace(/\.(viz|explainer|diagram)(\.html?)?$/i, '')
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 64)
    .replace(/[-.]+$/g, '');
  return raw || (spec?.type === 'explainer' ? 'explainer' : 'diagram');
}

function isPanelOfflineError(error) {
  if (!error) return false;
  if (error instanceof CliError) {
    // Never treat an explicit HTTP/API rejection from the panel as offline.
    if (error.data && (typeof error.data.status === 'number' || typeof error.data.serverCode === 'string')) {
      return false;
    }
    return error.code === 'panel_unavailable' || error.code === 'transport_error';
  }
  const code = String(error.code || '');
  return ['ECONNREFUSED', 'ENOENT', 'ETIMEDOUT', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE'].includes(code);
}

function verifyGitIgnored(projectFsRoot, relPath) {
  const cleanEnv = { ...process.env };
  delete cleanEnv.GIT_DIR;
  delete cleanEnv.GIT_WORK_TREE;
  delete cleanEnv.GIT_INDEX_FILE;
  delete cleanEnv.GIT_COMMON_DIR;
  try {
    execFileSync('git', ['-C', projectFsRoot, 'check-ignore', '-q', '--', relPath], {
      stdio: 'ignore',
      timeout: 5000,
      env: cleanEnv,
    });
    return { ok: true };
  } catch (error) {
    if (error?.status === 1) {
      return { ok: false, reason: 'path is not ignored by Git (check for negation rules in .gitignore)' };
    }
    const detail = error?.code === 'ENOENT'
      ? 'git binary not found'
      : (error?.message || `git check-ignore exited with ${error?.status ?? 'error'}`);
    return { ok: false, reason: detail };
  }
}

async function resolveVizOutputPath({ outOpt, spec, irFile, client, cwd, draftCwd = cwd, platform }) {
  if (outOpt) {
    const abs = absolutePath(outOpt, cwd);
    mkdirSync(dirname(abs), { recursive: true });
    return { outputPath: abs, openPath: abs, source: 'explicit' };
  }
  const suffix = spec?.type === 'explainer' ? 'explainer' : 'viz';
  const draftName = `${vizSlugFromSpec(spec, irFile)}.${suffix}`;
  try {
    const draft = await client.postJson('/api/agent-docs/draft', { cwd: draftCwd, name: draftName, ext: 'html' });
    const fsPath = platform === 'win32' ? (draft?.nativePath || draft?.path) : draft?.path;
    if (!fsPath) {
      throw new CliError('api_error', 'Panel draft endpoint returned an empty path', {
        nextSteps: ['Pass `-o <out.html>` to choose an explicit output path.'],
        exitCode: 1,
      });
    }
    if (draft?.inProject === true) {
      if (draft?.excluded === false) {
        throw new CliError(
          'draft_not_excluded',
          `Panel allocated an in-project draft (${fsPath}), but Git exclusion (/.anymux/) failed; refusing to write an untracked file into the repository.`,
          {
            data: { path: fsPath, project: draft.project || null, inProject: true, excluded: false },
            nextSteps: ['Pass `-o <out.html>` to specify an explicit output path, or check permissions on `.git/info/exclude`.'],
            exitCode: 1,
          },
        );
      }
      const { findProjectRoot, pathSpace } = await import('../lib/agent-docs/project.js');
      const projectFsRoot = draft.project
        ? pathSpace.toFs(draft.project)
        : await findProjectRoot(dirname(fsPath)).then((p) => (p ? pathSpace.toFs(p.root) : null)).catch(() => null);
      const relDraftPath = projectFsRoot ? relative(projectFsRoot, fsPath).replace(/\\/g, '/') : '';
      const validRel = Boolean(relDraftPath && !relDraftPath.startsWith('..') && !relDraftPath.startsWith('/'));
      const ignoreCheck = projectFsRoot && validRel
        ? verifyGitIgnored(projectFsRoot, relDraftPath)
        : { ok: false, reason: 'unable to resolve Git repository root for in-project draft' };
      if (!ignoreCheck.ok) {
        throw new CliError(
          'draft_not_excluded',
          `Panel allocated an in-project draft (${fsPath}), but Git does not ignore "${relDraftPath || fsPath}" (${ignoreCheck.reason}); refusing to write an untracked file into the repository.`,
          {
            data: { path: fsPath, project: projectFsRoot || draft.project || null, inProject: true, excluded: Boolean(draft.excluded) },
            nextSteps: ['Pass `-o <out.html>` to specify an explicit output path, or remove negation rules overriding `/.anymux/` in `.gitignore`.'],
            exitCode: 1,
          },
        );
      }
    }
    mkdirSync(dirname(fsPath), { recursive: true });
    return { outputPath: fsPath, openPath: draft.path || fsPath, source: 'draft' };
  } catch (error) {
    if (!isPanelOfflineError(error)) throw error;
    // Only fall back locally when the panel is genuinely offline/unreachable,
    // and only inside a Git repository whose ignore rules actually exclude the draft path.
    const { ensureExcluded, excludeFile, findProjectRoot, pathSpace } = await import('../lib/agent-docs/project.js');
    const project = await findProjectRoot(draftCwd).catch(() => null);
    if (!project) {
      throw new CliError(
        'draft_unavailable',
        'Panel is offline and current directory is not inside a Git repository; refusing to write an untracked draft.',
        {
          data: { cwd: draftCwd },
          nextSteps: ['Pass `-o <out.html>` to specify an explicit output path, or start the AnyMux panel service.'],
          exitCode: 1,
        },
      );
    }
    const excludePath = await excludeFile(project).catch(() => null);
    let excluded = false;
    let excludeErr = '';
    if (excludePath) {
      try {
        excluded = await ensureExcluded(excludePath);
      } catch (err) {
        excludeErr = err?.message || String(err);
      }
    }
    if (!excluded) {
      throw new CliError(
        'draft_unavailable',
        `Panel is offline and could not ensure "/.anymux/" is excluded in Git info/exclude${excludeErr ? `: ${excludeErr}` : ''}.`,
        {
          data: { cwd: draftCwd, projectRoot: project.root, excludePath: excludePath || null },
          nextSteps: ['Pass `-o <out.html>` to specify an explicit output path, or check permissions on `.git/info/exclude`.'],
          exitCode: 1,
        },
      );
    }
    const projectFsRoot = pathSpace.toFs(project.root);
    const relDraftPath = `.anymux/docs/${draftName}.html`;
    const ignoreCheck = verifyGitIgnored(projectFsRoot, relDraftPath);
    if (!ignoreCheck.ok) {
      throw new CliError(
        'draft_not_excluded',
        `Panel is offline and Git does not ignore "${relDraftPath}" (${ignoreCheck.reason}); refusing to write an untracked draft.`,
        {
          data: { cwd: draftCwd, projectRoot: projectFsRoot, path: resolve(projectFsRoot, relDraftPath) },
          nextSteps: ['Pass `-o <out.html>` to specify an explicit output path, or remove negation rules overriding `/.anymux/` in `.gitignore`.'],
          exitCode: 1,
        },
      );
    }
    const fallbackPath = resolve(projectFsRoot, '.anymux', 'docs', `${draftName}.html`);
    mkdirSync(dirname(fallbackPath), { recursive: true });
    return { outputPath: fallbackPath, openPath: fallbackPath, source: 'local_fallback' };
  }
}

function formatVizIssue(item) {
  if (!item || typeof item !== 'object') return String(item || '');
  const code = item.code ? `[${item.code}] ` : '';
  const loc = item.path ? `${item.path}: ` : '';
  const msg = item.message || String(item);
  const hint = item.hint ? ` (${item.hint})` : '';
  return `${code}${loc}${msg}${hint}`;
}

function formatVizWarnings(warnings) {
  if (!Array.isArray(warnings)) return [];
  return warnings.map(formatVizIssue).filter(Boolean);
}

function formatVizCheckErrorSummary(result) {
  const errors = Array.isArray(result?.errors) ? result.errors : [];
  if (!errors.length) {
    return result?.message || 'Visualization check failed';
  }
  const lines = errors.slice(0, 12).map((e) => `- ${formatVizIssue(e)}`);
  if (errors.length > 12) lines.push(`- ... and ${errors.length - 12} more error(s)`);
  return `Visualization check failed (${errors.length} error(s)):\n${lines.join('\n')}`;
}

function collectVizHints(result) {
  const errors = Array.isArray(result?.errors) ? result.errors : [];
  const hints = [];
  for (const e of errors) {
    if (e?.hint && !hints.includes(e.hint)) hints.push(e.hint);
    if (hints.length >= 5) break;
  }
  return hints;
}

function formatVizGuideText(data) {
  if (data && typeof data === 'object' && Array.isArray(data.types)) {
    const guides = data.guides || {};
    const lines = ['Supported visualization types:'];
    for (const type of data.types) {
      const g = guides[type];
      const title = g?.title ? ` — ${g.title}` : '';
      const summary = g?.summary ? `: ${g.summary}` : '';
      lines.push(`  ${type.padEnd(14)}${title}${summary}`);
    }
    lines.push('', 'Run `anymux viz guide <type> --json` for exact fields, text budgets, and a valid example.');
    return lines.join('\n');
  }
  const lines = [`# ${data.title || data.type} (${data.type})`];
  if (data.summary) lines.push('', data.summary);
  if (data.budgets) lines.push('', `Budgets: ${JSON.stringify(data.budgets)}`);
  if (data.fields) lines.push('', `Fields: ${JSON.stringify(data.fields, null, 2)}`);
  if (data.example) lines.push('', 'Example:', JSON.stringify(data.example, null, 2));
  return lines.join('\n');
}

function formatVizExtractText(data) {
  const lines = [
    `repo:    ${data.repoRoot || '.'}`,
    ...(data.branch || data.commit ? [`git:     ${[data.branch, data.commit?.slice?.(0, 12) || data.commit].filter(Boolean).join(' @ ')}`] : []),
    `files:   ${Array.isArray(data.files) ? data.files.length : 0}`,
    `edges:   ${Array.isArray(data.edges) ? data.edges.length : 0}`,
  ];
  if (data.diff) {
    lines.push(`diff:    ${data.diff.range || ''} (${Array.isArray(data.diff.files) ? data.diff.files.length : 0} file(s))`);
  }
  if (typeof data.summary === 'string' && data.summary.trim()) {
    lines.push('', data.summary.trim());
  }
  return lines.join('\n');
}

function formatVizCheckText(data) {
  const stats = data.stats || {};
  const parts = [
    `ok (${data.kind || 'viz'})`,
    ...(stats.nodeCount != null ? [`nodes=${stats.nodeCount}`] : []),
    ...(stats.edgeCount != null ? [`edges=${stats.edgeCount}`] : []),
    ...(stats.width != null && stats.height != null ? [`size=${Math.round(stats.width)}x${Math.round(stats.height)}`] : []),
  ];
  const lines = [parts.join(' · ')];
  const warnings = formatVizWarnings(data.warnings);
  if (warnings.length) {
    lines.push(`warnings (${warnings.length}):`);
    for (const w of warnings) lines.push(`  - ${w}`);
  }
  return lines.join('\n');
}

async function loadVizModule(loadVizFn) {
  try {
    return typeof loadVizFn === 'function' ? await loadVizFn() : await import('../lib/viz/index.js');
  } catch (error) {
    throw new CliError('viz_unavailable', `Visualization engine unavailable: ${error?.message || error}`, {
      nextSteps: ['Ensure lib/viz/index.js is installed in this AnyMux checkout or runtime.'],
      exitCode: 1,
    });
  }
}

async function cmdViz({ args, getClient, serverId, explicitServerId = null, json, writeOut, env, pid, cwd, platform, scriptPath, loadViz }) {
  const sub = args.shift();
  if (!sub) usageError(['viz']);
  if (sub !== 'build') {
    assertLocalOnly(`viz ${sub}`, serverId, ['Visualization commands run locally; drop --server or pass `--server local`.']);
  }

  if (sub === 'guide') {
    rejectUnknownOptions(args, ['viz', 'guide']);
    const pos = rest(args);
    if (pos.length > 1) usageError(['viz', 'guide']);
    const type = pos[0] || null;
    const viz = await loadVizModule(loadViz);
    let result;
    try {
      result = await viz.guideViz(type);
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw new CliError('invalid_argument', error?.message || `Unknown visualization type: ${type}`, {
        data: { type },
        nextSteps: ['Run `anymux viz guide --json` to list all supported types.'],
        exitCode: 2,
      });
    }
    if (!result) {
      throw new CliError('invalid_argument', `Unknown visualization type: ${type}`, {
        data: { type },
        nextSteps: ['Run `anymux viz guide --json` to list all supported types.'],
        exitCode: 2,
      });
    }
    writeOut(formatCliSuccess(result, { json, formatText: formatVizGuideText }));
    return;
  }

  if (sub === 'extract') {
    const repo = takeOption(args, ['--repo', '-C']);
    const scope = takeOption(args, ['--scope']);
    const entry = takeOption(args, ['--entry']);
    const diff = takeOption(args, ['--diff']);
    const maxFilesRaw = takeOption(args, ['--max-files']);
    rejectUnknownOptions(args, ['viz', 'extract']);
    if (rest(args).length > 0) usageError(['viz', 'extract']);
    let maxFiles = null;
    if (maxFilesRaw !== null) {
      const parsed = Number(maxFilesRaw);
      if (!Number.isInteger(parsed) || parsed <= 0 || String(parsed) !== String(maxFilesRaw).trim()) {
        throw new CliError('invalid_argument', '--max-files must be a positive integer', { exitCode: 2 });
      }
      maxFiles = parsed;
    }
    const repoRoot = absolutePath(repo || '.', cwd);
    const viz = await loadVizModule(loadViz);
    let result;
    try {
      result = await viz.extractViz({
        repoRoot,
        ...(scope ? { scope } : {}),
        ...(entry ? { entry } : {}),
        ...(diff ? { diff } : {}),
        ...(maxFiles !== null ? { maxFiles } : {}),
      });
    } catch (error) {
      if (error instanceof CliError) throw error;
      const msg = error?.message || String(error || 'Repository extraction failed');
      const nextSteps = [];
      if (diff || /\b(diff|revision|git)\b/i.test(msg)) {
        nextSteps.push('Verify the git diff range exists in the repository (for example `HEAD~1..HEAD`).');
      }
      if (scope || entry || /\b(escape|outside|symlink|scope|entry)\b/i.test(msg)) {
        nextSteps.push('Ensure `--scope` and `--entry` stay inside `--repo`.');
      }
      if (!nextSteps.length) {
        nextSteps.push('Verify `--repo` points to a readable directory and retry.');
      }
      throw new CliError('viz_extract_failed', msg, {
        data: {
          repoRoot,
          ...(scope ? { scope } : {}),
          ...(entry ? { entry } : {}),
          ...(diff ? { diff } : {}),
          ...(error?.code ? { causeCode: String(error.code) } : {}),
        },
        nextSteps,
        exitCode: 1,
      });
    }
    writeOut(formatCliSuccess(result, { json, formatText: formatVizExtractText }));
    return;
  }

  if (sub === 'check') {
    const repoRootOpt = takeOption(args, ['--repo-root', '--repo', '-C']);
    rejectUnknownOptions(args, ['viz', 'check']);
    const pos = rest(args);
    if (pos.length !== 1) usageError(['viz', 'check']);
    const spec = readVizJsonInput(pos[0], cwd);
    const repoRoot = repoRootOpt ? absolutePath(repoRootOpt, cwd) : undefined;
    const viz = await loadVizModule(loadViz);
    const result = await viz.checkViz(spec, repoRoot ? { repoRoot } : {});
    if (!result?.ok) {
      throw new CliError('viz_check_failed', formatVizCheckErrorSummary(result), {
        data: result,
        nextSteps: collectVizHints(result),
        exitCode: 1,
      });
    }
    writeOut(formatCliSuccess(result, {
      json,
      warnings: formatVizWarnings(result.warnings),
      formatText: formatVizCheckText,
    }));
    return;
  }

  if (sub === 'build') {
    const outOpt = takeOption(args, ['-o', '--out']);
    const repoRootOpt = takeOption(args, ['--repo-root', '--repo', '-C']);
    const open = takeOption(args, ['--open'], { flag: true });
    const background = takeOption(args, ['--background', '-b'], { flag: true });
    const explicitPane = takeOption(args, ['--pane', '-t']);
    const replaces = takeOption(args, ['--replaces']);
    rejectUnknownOptions(args, ['viz', 'build']);
    const resolvedPane = resolveCommandTargets({
      explicitServerId,
      defaultServerId: serverId,
      optPane: explicitPane,
    });
    assertLocalOnly('viz build', resolvedPane.serverId, ['Visualization commands run locally; drop --server or pass `--server local`.']);
    const activeClient = getClient(resolvedPane.serverId);
    const pos = rest(args);
    if (pos.length !== 1) usageError(['viz', 'build']);
    const spec = readVizJsonInput(pos[0], cwd);
    const repoRoot = repoRootOpt ? absolutePath(repoRootOpt, cwd) : undefined;
    const draftCwd = repoRoot || cwd;
    const resolvedOut = await resolveVizOutputPath({ outOpt, spec, irFile: pos[0], client: activeClient, cwd, draftCwd, platform });
    const viz = await loadVizModule(loadViz);
    const built = await viz.buildViz(spec, {
      ...(repoRoot ? { repoRoot } : {}),
      outputPath: resolvedOut.outputPath,
    });
    if (!built?.ok) {
      const checkData = built?.check || built;
      throw new CliError('viz_build_failed', formatVizCheckErrorSummary(checkData), {
        data: built,
        nextSteps: collectVizHints(checkData),
        exitCode: 1,
      });
    }
    const finalOutputPath = built.outputPath || resolvedOut.outputPath;
    let opened = null;
    if (open || background) {
      opened = await openFileInDock({
        targetPath: resolvedOut.openPath || finalOutputPath,
        background,
        replaces,
        explicitPane: resolvedPane.paneId,
        client: activeClient,
        env,
        pid,
        cwd,
        scriptPath,
      });
    }
    const payload = {
      kind: built.kind || spec.type || 'diagram',
      outputPath: finalOutputPath,
      pathSource: resolvedOut.source,
      ...(typeof built.html === 'string' ? { bytes: Buffer.byteLength(built.html, 'utf8') } : {}),
      ...(built.check?.stats ? { stats: built.check.stats } : {}),
      ...(built.provenance || built.check?.provenance ? { provenance: built.provenance || built.check.provenance } : {}),
      ...(opened ? { opened } : {}),
    };
    writeOut(formatCliSuccess(payload, {
      json,
      warnings: formatVizWarnings(built.check?.warnings),
      formatText: (d) => {
        const base = `built ${d.kind} -> ${d.outputPath}${d.bytes ? ` (${(d.bytes / 1024).toFixed(1)} KB)` : ''}`;
        if (d.opened) {
          return `${base}\nrequested ${d.opened.path || d.outputPath} (side panel, window ${d.opened.windowId || ''}${d.opened.paneId ? `, pane ${d.opened.paneId}` : ''})`;
        }
        return base;
      },
    }));
    return;
  }

  if (sub === 'export') {
    const outOpt = takeOption(args, ['-o', '--out']);
    const theme = takeOption(args, ['--theme']) || 'auto';
    const formatOpt = takeOption(args, ['--format']);
    rejectUnknownOptions(args, ['viz', 'export']);
    const pos = rest(args);
    if (pos.length !== 1 || !outOpt) usageError(['viz', 'export']);
    if (!['auto', 'light', 'dark'].includes(theme)) {
      throw new CliError('invalid_argument', '--theme must be auto|light|dark', { exitCode: 2 });
    }
    const outputPath = absolutePath(outOpt, cwd);
    const format = String(formatOpt || extname(outputPath).slice(1)).toLowerCase();
    if (format !== 'svg' && format !== 'png') {
      throw new CliError('invalid_argument', 'Output file must end with .svg or .png (or pass --format svg|png)', { exitCode: 2 });
    }
    const rawInput = readVizTextInput(pos[0], cwd);
    const input = (/\.html?$/i.test(pos[0]) || rawInput.trimStart().startsWith('<'))
      ? rawInput
      : (() => {
        let parsed;
        try {
          parsed = JSON.parse(rawInput);
        } catch (error) {
          throw new CliError('invalid_argument', `Invalid JSON in "${pos[0]}": ${error?.message || error}`, {
            data: { file: pos[0] },
            exitCode: 2,
          });
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new CliError('invalid_argument', `Visualization input in "${pos[0]}" must be HTML or a JSON object`, {
            data: { file: pos[0] },
            exitCode: 2,
          });
        }
        return parsed;
      })();
    mkdirSync(dirname(outputPath), { recursive: true });
    const viz = await loadVizModule(loadViz);
    const result = await viz.exportViz(input, { format, theme, outputPath });
    if (!result?.ok) {
      throw new CliError(result?.code || 'viz_export_failed', result?.message || result?.error || 'Export failed', {
        data: result,
        nextSteps: result?.hint ? [result.hint] : [],
        exitCode: 1,
      });
    }
    const payload = {
      format: result.format || format,
      theme,
      outputPath: result.outputPath || outputPath,
      ...(result.content != null ? { bytes: Buffer.byteLength(result.content) } : {}),
    };
    writeOut(formatCliSuccess(payload, {
      json,
      formatText: (d) => `exported ${d.format.toUpperCase()} (${d.theme}) -> ${d.outputPath}`,
    }));
    return;
  }

  usageError(['viz']);
}

async function cmdSplit({ args, getClient, serverId, explicitServerId = null, json, writeOut, env, cwd, execTmux }) {
  let horizontal = false;
  let vertical = false;
  let standalone = false;
  let localJson = false;
  let label = null;
  let targetCwd = null;
  let target = null;
  const remaining = [...args];
  while (remaining.length) {
    const token = remaining[0];
    if (token === '--') {
      remaining.shift();
      break;
    }
    if (!token.startsWith('-') || token === '-') break;
    if (token === '-h' || token === '--horizontal') {
      horizontal = true;
      remaining.shift();
    } else if (token === '-v' || token === '--vertical') {
      vertical = true;
      remaining.shift();
    } else if (token === '--standalone') {
      standalone = true;
      remaining.shift();
    } else if (token === '--json') {
      localJson = true;
      remaining.shift();
    } else if (token === '--label') {
      if (remaining.length < 2 || remaining[1] === '--') {
        throw new CliError('invalid_argument', `${token} needs a value`, { exitCode: 2 });
      }
      label = remaining[1];
      remaining.splice(0, 2);
    } else if (token.startsWith('--label=')) {
      label = token.slice('--label='.length);
      if (!label) {
        throw new CliError('invalid_argument', '--label needs a non-empty value', { exitCode: 2 });
      }
      remaining.shift();
    } else if (token === '-c' || token === '--cwd') {
      if (remaining.length < 2 || remaining[1] === '--') {
        throw new CliError('invalid_argument', `${token} needs a value`, { exitCode: 2 });
      }
      targetCwd = remaining[1];
      remaining.splice(0, 2);
    } else if (token.startsWith('--cwd=')) {
      targetCwd = token.slice('--cwd='.length);
      if (!targetCwd) {
        throw new CliError('invalid_argument', '--cwd needs a non-empty value', { exitCode: 2 });
      }
      remaining.shift();
    } else if (token === '-t' || token === '--pane') {
      if (remaining.length < 2 || remaining[1] === '--') {
        throw new CliError('invalid_argument', `${token} needs a value`, { exitCode: 2 });
      }
      target = remaining[1];
      remaining.splice(0, 2);
    } else if (token.startsWith('--pane=')) {
      target = token.slice('--pane='.length);
      if (!target) {
        throw new CliError('invalid_argument', '--pane needs a non-empty value', { exitCode: 2 });
      }
      remaining.shift();
    } else {
      rejectUnknownOptions([token], ['split']);
    }
  }
  const resolved = resolveCommandTargets({
    explicitServerId,
    defaultServerId: serverId,
    optPane: target,
  });
  assertLocalOnly('split', resolved.serverId, ['Use `anymux pane new --server <id>` for remote windows.']);
  const activeClient = getClient(resolved.serverId);
  const effectiveJson = Boolean(json || localJson);
  const effectiveCwd = targetCwd || cwd;
  const effectiveTarget = resolved.paneId || currentPane(env);
  const direction = vertical && !horizontal ? 'vertical' : 'horizontal';
  const command = remaining.length > 1 ? remaining : (remaining.length === 1 ? remaining[0] : null);

  if (activeClient) {
    try {
      const apiRes = await activeClient.postJson('/api/workbench/split', {
        ...(effectiveTarget ? { paneId: effectiveTarget } : {}),
        direction,
        standalone,
        ...(effectiveCwd ? { cwd: effectiveCwd } : {}),
        ...(command ? { command } : {}),
        ...(label ? { label } : {}),
      });
      if (apiRes && typeof apiRes.paneId === 'string' && apiRes.paneId) {
        writeOut(formatCliSuccess(apiRes, { json: effectiveJson, formatText: (d) => d.paneId }));
        return;
      }
      if (standalone) {
        throw new CliError('panel_unavailable', 'View-aware `--standalone` split requires a running AnyMux panel with `/api/workbench/split`.', { exitCode: 1 });
      }
    } catch (err) {
      const recoverable = err?.code === 'panel_unavailable'
        || err?.status === 404
        || err?.status === 501
        || err?.code === 'not_found'
        || err?.code === 'unsupported';
      if (standalone || !recoverable) throw err;
    }
  }

  const tmuxArgs = ['split-window', '-P', '-F', '#{pane_id}', '-c', effectiveCwd];
  if (horizontal && !vertical) tmuxArgs.push('-h');
  else if (vertical && !horizontal) tmuxArgs.push('-v');
  if (effectiveTarget) tmuxArgs.push('-t', effectiveTarget);
  if (remaining.length > 1) tmuxArgs.push('--', ...remaining);
  else if (remaining.length === 1) tmuxArgs.push(remaining[0]);
  const out = runTmux('split', execTmux, tmuxArgs);
  const paneId = out.trim();
  writeOut(formatCliSuccess({ paneId }, { json: effectiveJson, formatText: () => out.trimEnd() }));
}

function cmdRun({ args, serverId, explicitServerId = null, json, writeOut, env, execTmux }) {
  let target = null;
  const remaining = [...args];
  while (remaining.length) {
    const token = remaining[0];
    if (token === '--') {
      remaining.shift();
      break;
    }
    if (!token.startsWith('-') || token === '-') break;
    if (token === '-t' || token === '--pane') {
      if (remaining.length < 2 || remaining[1] === '--') {
        throw new CliError('invalid_argument', `${token} needs a value`, { exitCode: 2 });
      }
      target = remaining[1];
      remaining.splice(0, 2);
    } else if (token.startsWith('--pane=')) {
      target = token.slice('--pane='.length);
      if (!target) {
        throw new CliError('invalid_argument', '--pane needs a non-empty value', { exitCode: 2 });
      }
      remaining.shift();
    } else {
      rejectUnknownOptions([token], ['run']);
    }
  }
  const resolved = resolveCommandTargets({
    explicitServerId,
    defaultServerId: serverId,
    optPane: target,
  });
  assertLocalOnly('run', resolved.serverId, [
    '`run` targets local tmux directly. For remote panes, use `anymux pane` or `anymux mail send`.',
  ]);
  const effectiveTarget = resolved.paneId || currentPane(env);
  const command = remaining.join(' ');
  if (!command) usageError(['run']);
  const base = effectiveTarget ? ['-t', effectiveTarget] : [];
  runTmux('run', execTmux, ['send-keys', ...base, '-l', command]);
  runTmux('run', execTmux, ['send-keys', ...base, 'Enter']);
  if (json) writeOut(formatCliSuccess({ paneId: effectiveTarget, sent: true }, { json: true }));
}

async function cmdCapture({ args, serverId, explicitServerId = null, getClient, json, writeOut, env, execTmux }) {
  const optPane = takeOption(args, ['-t', '--pane']);
  const screen = takeOption(args, ['--screen'], { flag: true });
  const lines = Number.parseInt(takeOption(args, ['-n', '--lines']) || '0', 10);
  rejectUnknownOptions(args, ['capture']);
  const positionals = rest(args);
  if (positionals.length > 1 || (positionals.length === 1 && !isAnymuxUri(positionals[0]))) {
    usageError(['capture']);
  }
  const resolved = resolveCommandTargets({
    explicitServerId,
    defaultServerId: serverId,
    optPane,
    posTarget: positionals[0] || null,
    expectedPosKind: 'pane',
  });
  const effectiveServerId = resolved.serverId;
  const target = resolved.paneId || (effectiveServerId === 'local' ? currentPane(env) : null);

  if (effectiveServerId !== 'local') {
    if (!target) {
      throw new CliError('invalid_argument', 'pane id required (--pane %N or anymux://pane/<serverId>/<paneNum>) for remote capture', {
        nextSteps: ['Pass `--pane %N` with `--server <id>` or pass `anymux://pane/<serverId>/<paneNum>`.'],
        exitCode: 2,
      });
    }
    const data = await getClient(effectiveServerId).requestJson(
      'GET',
      `/api/workspace/panes/${encodeURIComponent(target)}/capture`,
    );
    let content = typeof data?.content === 'string' ? data.content : '';
    if (screen) content = content.replace(/\n+$/, '\n');
    if (json) {
      writeOut(formatCliSuccess({ server: effectiveServerId, paneId: target, screen, content }, { json: true }));
    } else {
      writeOut(content);
    }
    return;
  }

  const tmuxArgs = ['capture-pane', '-p', '-J'];
  if (target) tmuxArgs.push('-t', target);
  if (!screen && lines > 0) tmuxArgs.push('-S', String(-lines));
  let content = runTmux('capture', execTmux, tmuxArgs);
  if (screen) content = String(content || '').replace(/\n+$/, '\n');
  if (json) {
    writeOut(formatCliSuccess({ paneId: target, screen, content }, { json: true }));
  } else {
    writeOut(content);
  }
}

async function cmdEvents({ args, serverId, writeOut, execTmux = tmux, spawnTmux = spawn }) {
  assertLocalOnly('events', serverId, ['`events` streams local tmux control mode directly.']);
  const filter = takeOption(args, ['--filter', '-f']);
  rejectUnknownOptions(args, ['events']);
  const wanted = filter ? new Set(filter.split(',').map((name) => name.trim()).filter(Boolean)) : null;
  const panesByWindow = new Map();
  try {
    for (const row of execTmux(['list-windows', '-a', '-F', '#{window_id} #{window_layout}']).split('\n')) {
      const [id, layout] = row.split(' ');
      if (id) panesByWindow.set(id, layoutPanes(layout || ''));
    }
  } catch {
    throw new CliError('panel_unavailable', 'no tmux server', { exitCode: 1 });
  }
  const child = spawnTmux('tmux', ['-C', 'attach-session', '-f', 'read-only,ignore-size,no-output'], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  let buffered = '';
  child.stdout?.on('data', (chunk) => {
    buffered += chunk.toString('utf8');
    let newline;
    while ((newline = buffered.indexOf('\n')) !== -1) {
      const line = buffered.slice(0, newline).replace(/\r$/, '');
      buffered = buffered.slice(newline + 1);
      for (const event of controlEvents(line, panesByWindow)) {
        if (!wanted || wanted.has(event.event)) writeOut(JSON.stringify(event) + '\n');
      }
    }
  });
  return await new Promise((resolveExit, rejectExit) => {
    let settled = false;
    const onSigint = () => {
      try { child.stdin?.end(); } catch { /* ignore */ }
      try { child.kill(); } catch { /* ignore */ }
    };
    const cleanup = () => {
      process.off('SIGINT', onSigint);
    };
    process.on('SIGINT', onSigint);
    child.once('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectExit(wrapTmuxError('events', err));
    });
    child.once('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolveExit(signal === 'SIGINT' ? 0 : (code || 0));
    });
  });
}

async function cmdWorkspace({ args, client, serverId, explicitServerId = null, getClient, json, writeOut, cwd, env, pid }) {
  if (args[0] === 'checkpoint') {
    args.shift();
    const explicitPane = takeOption(args, ['--pane', '-t']);
    const dispatchId = takeOption(args, ['--dispatch']) || '';
    const status = takeOption(args, ['--status']) || '';
    const commentOpt = takeOption(args, ['--comment']);
    const unread = takeOption(args, ['--unread'], { flag: true });
    rejectUnknownOptions(args, ['workspace', 'checkpoint']);
    const comment = commentOpt ?? rest(args).join(' ');
    const resolved = resolveCommandTargets({
      explicitServerId,
      defaultServerId: serverId,
      optPane: explicitPane,
    });
    const sourceContext = scopedSourceContext({ explicitPane: resolved.paneId, serverId: resolved.serverId, env, pid });
    const data = await getClient(resolved.serverId).postJson('/api/orchestration/checkpoint', {
      paneId: sourceContext.paneId || '',
      dispatchId,
      status,
      comment,
      ...(unread ? { unreadAttention: true } : {}),
      sourceContext,
    });
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `checkpoint ${d.dispatch?.id} [${d.dispatch?.checkpoint_status}]: ${d.dispatch?.checkpoint_text || ''}`,
    }));
    return;
  }
  const parsed = parseWorkspaceArgs(args);
  if (parsed.sub === 'list') {
    const ws = await client.requestJson('GET', '/api/workspace');
    writeOut(formatCliSuccess(ws, { json }));
    return;
  }
  if (parsed.sub === 'new') {
    let sessionId = parsed.session;
    if (!sessionId) {
      const ws = await client.requestJson('GET', '/api/workspace');
      sessionId = ws?.sessions?.[0]?.id;
    }
    if (!sessionId) {
      const created = await client.requestJson('POST', '/api/workspace/sessions', {
        name: parsed.name || 'work',
        ...(parsed.cwd ? { cwd: absolutePath(parsed.cwd, cwd) } : {}),
      });
      writeOut(formatCliSuccess(created, { json }));
      return;
    }
    const created = await client.requestJson('POST', `/api/workspace/sessions/${encodeURIComponent(sessionId)}/windows`, {
      ...(parsed.name ? { name: parsed.name } : {}),
      ...(parsed.cwd ? { cwd: absolutePath(parsed.cwd, cwd) } : {}),
    });
    writeOut(formatCliSuccess(created, { json }));
    return;
  }
  usageError(['workspace']);
}

async function cmdWorktree({ args, client, json, writeOut, cwd }) {
  const parsed = parseWorktreeArgs(args, cwd);
  const repo = absolutePath(parsed.repo, cwd);
  if (parsed.sub === 'list') {
    const data = await client.requestJson('GET', `/api/worktrees?path=${encodeURIComponent(repo)}`);
    writeOut(formatCliSuccess(data, { json }));
    return;
  }
  if (parsed.sub === 'new' && parsed.target) {
    const data = await client.requestJson('POST', '/api/worktrees', {
      path: repo,
      branch: parsed.target,
      ...(parsed.baseRef ? { baseRef: parsed.baseRef } : {}),
      openWindow: parsed.openWindow,
    });
    writeOut(formatCliSuccess(data, { json }));
    return;
  }
  if (parsed.sub === 'remove' && parsed.target) {
    const data = await client.requestJson('DELETE', '/api/worktrees', {
      path: repo,
      worktreePath: absolutePath(parsed.target, cwd),
      force: parsed.force,
    });
    writeOut(formatCliSuccess(data, { json }));
    return;
  }
  usageError(['worktree']);
}

async function cmdSessions({ args, client, json, writeOut }) {
  const { provider, q, limit } = parseSessionsArgs(args);
  const query = new URLSearchParams();
  if (provider) query.set('provider', provider);
  if (q) query.set('q', q);
  if (limit) query.set('limit', String(limit));
  const data = await client.requestJson('GET', `/api/session-vault/sessions?${query}`);
  writeOut(formatCliSuccess(data, { json }));
}

async function cmdAutomation({ args, client, json, writeOut }) {
  const sub = (!args[0] || args[0].startsWith('-')) ? 'list' : args.shift();
  if (sub === 'list') {
    rejectUnknownOptions(args, ['automation', 'list']);
    const data = await client.requestJson('GET', '/api/automations');
    writeOut(formatCliSuccess(data, { json }));
    return;
  }
  if (sub === 'run') {
    rejectUnknownOptions(args, ['automation', 'run']);
    const id = rest(args)[0];
    if (!id) usageError(['automation', 'run']);
    const data = await client.requestJson('POST', `/api/automations/${encodeURIComponent(id)}/run`, {});
    writeOut(formatCliSuccess(data, { json }));
    return;
  }
  usageError(['automation']);
}

function resolveMailRecipient({ rawTo, baseResolved, explicitServerId }) {
  if (!rawTo || !isAnymuxUri(rawTo)) return { to: rawTo, serverId: baseResolved.serverId };
  const toRes = resolveUriTarget({
    raw: rawTo,
    expectedKind: 'pane',
    explicitServerId,
    label: '--to',
  });
  if (toRes.serverId === baseResolved.serverId) {
    return { to: toRes.id, serverId: baseResolved.serverId };
  }
  if (baseResolved.serverId === 'local' && explicitServerId === null && !baseResolved.hasUriServer) {
    return { to: `server:${toRes.serverId}/pane:${toRes.id}`, serverId: 'local' };
  }
  throw new CliError(
    'invalid_argument',
    `Conflicting server IDs between sender (${baseResolved.serverId}) and --to (${toRes.uri})`,
    { data: { senderServerId: baseResolved.serverId, toUri: toRes.uri }, exitCode: 2 },
  );
}

async function cmdMail({ args, serverId, explicitServerId = null, getClient, json, writeOut, env, pid }) {
  const sub = args.shift();
  if (sub === 'send') {
    const rawTo = takeOption(args, ['--to']);
    const rawFrom = takeOption(args, ['--from']);
    const explicitPane = takeOption(args, ['--pane', '-t']);
    const type = takeOption(args, ['--type']) || 'status';
    const priority = takeOption(args, ['--priority']) || 'normal';
    const subject = takeOption(args, ['--subject']) || '';
    const bodyOpt = takeOption(args, ['--body']);
    const runId = takeOption(args, ['--run']) || '';
    const threadId = takeOption(args, ['--thread']) || '';
    const replyTo = takeOption(args, ['--reply-to']) || '';
    rejectUnknownOptions(args, ['mail', 'send']);
    const body = bodyOpt ?? rest(args).join(' ');
    if (!rawTo) usageError(['mail', 'send']);
    const base = resolveCommandTargets({
      explicitServerId,
      defaultServerId: serverId,
      optPane: explicitPane,
      optFrom: rawFrom,
    });
    const { to, serverId: effectiveServerId } = resolveMailRecipient({ rawTo, baseResolved: base, explicitServerId });
    const from = base.from;
    const sourceContext = scopedSourceContext({ explicitPane: base.paneId, serverId: effectiveServerId, env, pid });
    const data = await getClient(effectiveServerId).postJson('/api/orchestration/mail/send', {
      to,
      ...(from ? { from } : {}),
      type,
      priority,
      subject,
      body,
      runId,
      threadId,
      replyTo,
      sourceContext,
    });
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `sent ${d.count ?? (d.messages || []).length} message(s): ${(d.messages || []).map((m) => m.id).join(', ')}`,
    }));
    return;
  }

  if (sub === 'reply') {
    const id = takeOption(args, ['--id']);
    const rawFrom = takeOption(args, ['--from']);
    const explicitPane = takeOption(args, ['--pane', '-t']);
    const subject = takeOption(args, ['--subject']) || '';
    const bodyOpt = takeOption(args, ['--body']);
    rejectUnknownOptions(args, ['mail', 'reply']);
    const body = bodyOpt ?? rest(args).join(' ');
    if (!id || !body) usageError(['mail', 'reply']);
    const resolved = resolveCommandTargets({
      explicitServerId,
      defaultServerId: serverId,
      optPane: explicitPane,
      optFrom: rawFrom,
    });
    const from = resolved.from;
    const sourceContext = scopedSourceContext({ explicitPane: resolved.paneId, serverId: resolved.serverId, env, pid });
    const data = await getClient(resolved.serverId).postJson('/api/orchestration/mail/reply', {
      id,
      ...(from ? { from } : {}),
      subject,
      body,
      sourceContext,
    });
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `replied ${d.message?.id} -> ${d.message?.to_addr}`,
    }));
    return;
  }

  if (sub === 'ask') {
    const rawTo = takeOption(args, ['--to']);
    const rawFrom = takeOption(args, ['--from']);
    const explicitPane = takeOption(args, ['--pane', '-t']);
    const questionOpt = takeOption(args, ['--question']);
    const rawOptions = takeOption(args, ['--options']) || '';
    const wait = takeOption(args, ['--wait'], { flag: true });
    const timeoutMs = Number(takeOption(args, ['--timeout']) || '30000') || 30000;
    const runId = takeOption(args, ['--run']) || '';
    const dispatchId = takeOption(args, ['--dispatch']) || '';
    const subject = takeOption(args, ['--subject']) || '';
    const priority = takeOption(args, ['--priority']) || 'high';
    rejectUnknownOptions(args, ['mail', 'ask']);
    const question = questionOpt ?? rest(args).join(' ');
    if (!rawTo || !question) usageError(['mail', 'ask']);
    const options = rawOptions ? rawOptions.split(',').map((o) => o.trim()).filter(Boolean) : [];
    const base = resolveCommandTargets({
      explicitServerId,
      defaultServerId: serverId,
      optPane: explicitPane,
      optFrom: rawFrom,
    });
    const { to, serverId: effectiveServerId } = resolveMailRecipient({ rawTo, baseResolved: base, explicitServerId });
    const from = base.from;
    const sourceContext = scopedSourceContext({ explicitPane: base.paneId, serverId: effectiveServerId, env, pid });
    const data = await getClient(effectiveServerId).postJson('/api/orchestration/mail/ask', {
      to,
      ...(from ? { from } : {}),
      question,
      options,
      wait,
      timeoutMs,
      runId,
      dispatchId,
      subject,
      priority,
      sourceContext,
    }, wait ? { timeoutMs: Math.max(15_000, timeoutMs + 5_000) } : undefined);
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => {
        if (d.replyBatch?.formatted) return d.replyBatch.formatted;
        return `asked ${d.message?.id} -> ${d.message?.to_addr}`;
      },
    }));
    return;
  }

  if (sub === 'check') {
    const explicitPane = takeOption(args, ['--pane', '-t']);
    const addr = takeOption(args, ['--addr']);
    const typeFilter = takeOption(args, ['--type']);
    const wait = takeOption(args, ['--wait'], { flag: true });
    const timeoutMs = Number(takeOption(args, ['--timeout']) || '30000') || 30000;
    const ackBatchId = takeOption(args, ['--ack']);
    const all = takeOption(args, ['--all'], { flag: true });
    const noMarkRead = takeOption(args, ['--no-mark-read'], { flag: true });
    const limit = Number(takeOption(args, ['--limit']) || '20') || 20;
    rejectUnknownOptions(args, ['mail', 'check']);
    const positionals = rest(args);
    if (positionals.length > 1 || (positionals.length === 1 && !isAnymuxUri(positionals[0]))) {
      usageError(['mail', 'check']);
    }
    const resolved = resolveCommandTargets({
      explicitServerId,
      defaultServerId: serverId,
      optPane: explicitPane,
      optAddr: addr,
      posTarget: positionals[0] || null,
      expectedPosKind: 'pane',
    });
    const sourceContext = scopedSourceContext({ explicitPane: resolved.paneId, serverId: resolved.serverId, env, pid });
    const targetAddr = resolved.addr || resolved.paneId || sourceContext.paneId;
    if (!targetAddr) usageError(['mail', 'check']);
    const data = await getClient(resolved.serverId).postJson('/api/orchestration/mail/check', {
      addr: targetAddr,
      ...(typeFilter ? { types: typeFilter.split(',').map((t) => t.trim()).filter(Boolean) } : {}),
      wait,
      timeoutMs,
      ...(ackBatchId ? { ackBatchId } : {}),
      unreadOnly: !all,
      markRead: !noMarkRead,
      limit,
      sourceContext,
    }, wait ? { timeoutMs: Math.max(15_000, timeoutMs + 5_000) } : undefined);
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => (d.messages?.length ? d.formatted : '(no unread messages)'),
    }));
    return;
  }

  if (sub === 'inbox') {
    const explicitPane = takeOption(args, ['--pane', '-t']);
    const addr = takeOption(args, ['--addr']);
    const unreadOnly = takeOption(args, ['--unread'], { flag: true });
    const limit = Number(takeOption(args, ['--limit']) || '50') || 50;
    rejectUnknownOptions(args, ['mail', 'inbox']);
    const positionals = rest(args);
    if (positionals.length > 1 || (positionals.length === 1 && !isAnymuxUri(positionals[0]))) {
      usageError(['mail', 'inbox']);
    }
    const resolved = resolveCommandTargets({
      explicitServerId,
      defaultServerId: serverId,
      optPane: explicitPane,
      optAddr: addr,
      posTarget: positionals[0] || null,
      expectedPosKind: 'pane',
    });
    const target = resolved.addr || resolved.paneId || (resolved.serverId === 'local' ? currentPane(env) : null);
    if (!target) usageError(['mail', 'inbox']);
    const query = new URLSearchParams();
    query.set('addr', target);
    if (unreadOnly) query.set('includeRead', 'false');
    if (limit) query.set('limit', String(limit));
    const data = await getClient(resolved.serverId).requestJson('GET', `/api/orchestration/mail/inbox?${query}`);
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => {
        const msgs = d.messages || [];
        if (!msgs.length) return '(empty inbox)';
        return msgs.map((m) => `${m.id}  [${m.read_at ? 'read' : 'unread'}]  from=${m.from_addr}  ${m.type}  ${m.subject}`).join('\n');
      },
    }));
    return;
  }

  usageError(['mail']);
}

async function cmdGate({ args, serverId, explicitServerId = null, getClient, json, writeOut, env, pid }) {
  const sub = (!args[0] || args[0].startsWith('-')) ? 'list' : args.shift();
  if (sub === 'list') {
    const status = takeOption(args, ['--status']) || '';
    const runId = takeOption(args, ['--run']) || '';
    rejectUnknownOptions(args, ['gate', 'list']);
    const query = new URLSearchParams();
    if (status) query.set('status', status);
    if (runId) query.set('runId', runId);
    const qs = query.toString();
    const data = await getClient(serverId).requestJson('GET', `/api/orchestration/gates${qs ? `?${qs}` : ''}`);
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => {
        const gates = d.gates || [];
        if (!gates.length) return '(no decision gates)';
        return gates.map((g) => `${g.id}  [${g.status}]  ${g.title}  (${g.question})`).join('\n');
      },
    }));
    return;
  }

  if (sub === 'create') {
    const title = takeOption(args, ['--title']) || '';
    const questionOpt = takeOption(args, ['--question']);
    const rawOptions = takeOption(args, ['--options']) || '';
    const explicitPane = takeOption(args, ['--pane', '-t']);
    const dispatchId = takeOption(args, ['--dispatch']) || '';
    const taskId = takeOption(args, ['--task']) || '';
    const runId = takeOption(args, ['--run']) || '';
    rejectUnknownOptions(args, ['gate', 'create']);
    const question = questionOpt ?? rest(args).join(' ');
    if (!question) usageError(['gate', 'create']);
    const options = rawOptions ? rawOptions.split(',').map((o) => o.trim()).filter(Boolean) : [];
    const resolved = resolveCommandTargets({
      explicitServerId,
      defaultServerId: serverId,
      optPane: explicitPane,
    });
    const sourceContext = scopedSourceContext({ explicitPane: resolved.paneId, serverId: resolved.serverId, env, pid });
    const data = await getClient(resolved.serverId).postJson('/api/orchestration/gates', {
      title,
      question,
      options,
      paneId: sourceContext.paneId || '',
      dispatchId,
      taskId,
      runId,
      sourceContext,
    });
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `gate ${d.gate?.id} [${d.gate?.status}]`,
    }));
    return;
  }

  if (sub === 'resolve') {
    const id = takeOption(args, ['--id']);
    const choice = takeOption(args, ['--choice']);
    const rationale = takeOption(args, ['--rationale']) || '';
    rejectUnknownOptions(args, ['gate', 'resolve']);
    if (!id || !choice) usageError(['gate', 'resolve']);
    const data = await getClient(serverId).postJson(`/api/orchestration/gates/${encodeURIComponent(id)}/resolve`, {
      chosenOption: choice,
      rationale,
    });
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `resolved ${d.gate?.id} -> ${d.gate?.chosen_option}`,
    }));
    return;
  }

  usageError(['gate']);
}

async function cmdWhereAmI({ args, serverId, explicitServerId = null, getClient, json, writeOut, env }) {
  const explicitPane = takeOption(args, ['--pane', '-t']);
  rejectUnknownOptions(args, ['whereami']);
  const positionals = rest(args);
  if (positionals.length > 1 || (positionals.length === 1 && !isAnymuxUri(positionals[0]))) {
    usageError(['whereami']);
  }
  const resolved = resolveCommandTargets({
    explicitServerId,
    defaultServerId: serverId,
    optPane: explicitPane,
    posTarget: positionals[0] || null,
    expectedPosKind: 'pane',
  });
  const pane = resolved.paneId || (resolved.serverId === 'local' ? currentPane(env) : null);
  const qs = pane ? `?pane=${encodeURIComponent(pane)}` : '';
  const data = await getClient(resolved.serverId).requestJson('GET', `/api/context/whereami${qs}`);
  writeOut(formatCliSuccess(data, {
    json,
    formatText: (d) => {
      const viewPart = d.viewMode ? ` view=${d.viewMode}` : '';
      const rolePart = d.stageRole ? ` role=${d.stageRole}${d.groupId ? `(${d.groupId})` : ''}` : '';
      const visPart = d.visibility ? ` vis=${d.visibility}` : '';
      const offPart = Number.isFinite(d.offstageCount) && d.offstageCount > 0 ? ` offstage=${d.offstageCount}` : '';
      return `${d.paneId} (${d.sessionName}:${d.windowIndex}:${d.windowName})${viewPart}${rolePart}${visPart}${offPart} cwd=${d.cwd} cmd=${d.command} team=${d.teamCount}`;
    },
  }));
}

async function cmdContext({ args, serverId, explicitServerId = null, getClient, json, writeOut, env }) {
  const explicitPane = takeOption(args, ['--pane', '-t']);
  const includePorts = takeOption(args, ['--ports'], { flag: true });
  rejectUnknownOptions(args, ['context']);
  const positionals = rest(args);
  if (positionals.length > 1 || (positionals.length === 1 && !isAnymuxUri(positionals[0]))) {
    usageError(['context']);
  }
  const resolved = resolveCommandTargets({
    explicitServerId,
    defaultServerId: serverId,
    optPane: explicitPane,
    posTarget: positionals[0] || null,
    expectedPosKind: 'pane',
  });
  const pane = resolved.paneId || (resolved.serverId === 'local' ? currentPane(env) : null);
  const query = new URLSearchParams();
  if (pane) query.set('pane', pane);
  if (includePorts) query.set('includePorts', '1');
  const qs = query.toString();
  const data = await getClient(resolved.serverId).requestJson('GET', `/api/context${qs ? `?${qs}` : ''}`);
  writeOut(formatCliSuccess(data, {
    json,
    formatText: (d) => {
      const viewMode = d.view?.mode || 'tile';
      const role = d.self?.stageRole ? ` role=${d.self.stageRole}${d.self.groupId ? `(${d.self.groupId})` : ''}` : '';
      const vis = d.self?.visibility ? ` vis=${d.self.visibility}` : '';
      const head = `${d.self?.paneId} (${d.self?.sessionName}:${d.window?.index}:${d.window?.name}) view=${viewMode}${role}${vis} cwd=${d.self?.cwd}`;
      const lines = [head];
      if (d.window?.asciiLayout) lines.push(d.window.asciiLayout);
      if (Array.isArray(d.offstagePanes) && d.offstagePanes.length > 0) {
        const summary = d.offstagePanes
          .slice(0, 8)
          .map((p) => `${p.id}:${p.label || p.command || 'shell'}${p.groupId ? `[${p.groupId}]` : ''}`)
          .join(', ');
        const more = d.offstagePanes.length > 8 ? ` (+${d.offstagePanes.length - 8} more)` : '';
        lines.push(`offstage (${d.offstagePanes.length}): ${summary}${more}`);
      }
      return lines.join('\n');
    },
  }));
}

async function cmdWorker({ args, serverId, explicitServerId = null, getClient, json, writeOut, env, pid, cwd }) {
  const sub = (!args[0] || args[0].startsWith('-')) ? 'list' : args.shift();
  if (sub === 'start') {
    const agentType = takeOption(args, ['--agent']) || 'codex';
    const name = takeOption(args, ['--name']) || '';
    const promptOpt = takeOption(args, ['--prompt']);
    const specFile = takeOption(args, ['--spec']) || '';
    const placeMode = takeOption(args, ['--place']) || 'background';
    const worktreeMode = takeOption(args, ['--worktree']) || 'current';
    const branch = takeOption(args, ['--branch']) || null;
    const baseRef = takeOption(args, ['--base']) || null;
    const repo = takeOption(args, ['--repo', '-C']);
    const model = takeOption(args, ['--model']) || '';
    const command = takeOption(args, ['--command']) || '';
    const runId = takeOption(args, ['--run']) || '';
    const taskId = takeOption(args, ['--task']) || '';
    const explicitPane = takeOption(args, ['--pane', '-t']);
    const keepOpen = takeOption(args, ['--keep-open'], { flag: true });
    rejectUnknownOptions(args, ['worker', 'start']);
    const prompt = promptOpt ?? rest(args).join(' ');
    const resolved = resolveCommandTargets({
      explicitServerId,
      defaultServerId: serverId,
      optPane: explicitPane,
    });
    const sourceContext = scopedSourceContext({ explicitPane: resolved.paneId, serverId: resolved.serverId, env, pid });
    const data = await getClient(resolved.serverId).postJson('/api/orchestration/workers/start', {
      parentPaneId: sourceContext.paneId || '',
      agentType,
      name,
      prompt,
      specFile: specFile ? absolutePath(specFile, cwd) : '',
      placeMode,
      worktreeMode,
      ...(branch ? { branch } : {}),
      ...(baseRef ? { baseRef } : {}),
      ...(repo ? { repoPath: absolutePath(repo, cwd) } : {}),
      model,
      command,
      runId,
      taskId,
      keepOpen,
      sourceContext,
    });
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `started ${d.dispatch?.id} (${d.dispatch?.name}) in ${d.dispatch?.pane_id} [${d.dispatch?.place_mode}]`,
    }));
    return;
  }

  if (sub === 'list') {
    const runId = takeOption(args, ['--run']) || '';
    const explicitPane = takeOption(args, ['--pane', '-t']);
    const all = takeOption(args, ['--all'], { flag: true });
    rejectUnknownOptions(args, ['worker', 'list']);
    const positionals = rest(args);
    if (positionals.length > 1 || (positionals.length === 1 && !isAnymuxUri(positionals[0]))) {
      usageError(['worker', 'list']);
    }
    const resolved = resolveCommandTargets({
      explicitServerId,
      defaultServerId: serverId,
      optPane: explicitPane,
      posTarget: positionals[0] || null,
      expectedPosKind: 'pane',
    });
    const pane = resolved.paneId || '';
    const query = new URLSearchParams();
    if (runId) query.set('runId', runId);
    if (pane) query.set('parentPaneId', pane);
    if (all) query.set('includeSettled', '1');
    const qs = query.toString();
    const data = await getClient(resolved.serverId).requestJson('GET', `/api/orchestration/workers${qs ? `?${qs}` : ''}`);
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => {
        const list = d.workers || [];
        if (!list.length) return '(no workers)';
        return list.map((w) => `${w.id}  ${w.name}  ${w.pane_id}  [${w.agentStatus?.status || w.state}]  ${w.place_mode}`).join('\n');
      },
    }));
    return;
  }

  if (sub === 'show') {
    rejectUnknownOptions(args, ['worker', 'show']);
    const id = rest(args)[0];
    if (!id) usageError(['worker', 'show']);
    const data = await getClient(serverId).requestJson('GET', `/api/orchestration/workers/${encodeURIComponent(id)}`);
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `${d.worker?.id}  ${d.worker?.name}  ${d.worker?.pane_id}  [${d.worker?.state}]`,
    }));
    return;
  }

  if (sub === 'read') {
    const lines = Number(takeOption(args, ['--lines', '-n']) || '80') || 80;
    rejectUnknownOptions(args, ['worker', 'read']);
    const id = rest(args)[0];
    if (!id) usageError(['worker', 'read']);
    const data = await getClient(serverId).requestJson('GET', `/api/orchestration/workers/${encodeURIComponent(id)}/read?lines=${lines}`);
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => d.content || '',
    }));
    return;
  }

  if (sub === 'join') {
    const dir = takeOption(args, ['--dir', '-d']) || 'right';
    const explicitPane = takeOption(args, ['--pane', '-t']);
    const size = takeOption(args, ['--size']);
    rejectUnknownOptions(args, ['worker', 'join']);
    const id = rest(args)[0];
    if (!id) usageError(['worker', 'join']);
    const resolved = resolveCommandTargets({
      explicitServerId,
      defaultServerId: serverId,
      optPane: explicitPane,
    });
    const sourceContext = scopedSourceContext({ explicitPane: resolved.paneId, serverId: resolved.serverId, env, pid });
    const data = await getClient(resolved.serverId).postJson(`/api/orchestration/workers/${encodeURIComponent(id)}/join`, {
      direction: dir,
      ...(sourceContext.paneId ? { targetPaneId: sourceContext.paneId } : {}),
      ...(size ? { size } : {}),
      sourceContext,
    });
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `joined ${d.dispatch?.id} (${d.direction})`,
    }));
    return;
  }

  if (sub === 'break') {
    rejectUnknownOptions(args, ['worker', 'break']);
    const id = rest(args)[0];
    if (!id) usageError(['worker', 'break']);
    const data = await getClient(serverId).postJson(`/api/orchestration/workers/${encodeURIComponent(id)}/break`, {});
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `collapsed ${d.dispatch?.id} to background`,
    }));
    return;
  }

  if (sub === 'approve') {
    const deny = takeOption(args, ['--deny'], { flag: true });
    const key = takeOption(args, ['--key']);
    rejectUnknownOptions(args, ['worker', 'approve']);
    const id = rest(args)[0];
    if (!id) usageError(['worker', 'approve']);
    const data = await getClient(serverId).postJson(`/api/orchestration/workers/${encodeURIComponent(id)}/approve`, {
      allow: !deny,
      ...(key ? { key } : {}),
    });
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `${d.allowed ? 'approved' : 'denied'} ${d.dispatch?.id} (${d.key})`,
    }));
    return;
  }

  if (sub === 'stop') {
    const keepPane = takeOption(args, ['--keep-pane'], { flag: true });
    rejectUnknownOptions(args, ['worker', 'stop']);
    const id = rest(args)[0];
    if (!id) usageError(['worker', 'stop']);
    const data = await getClient(serverId).postJson(`/api/orchestration/workers/${encodeURIComponent(id)}/stop`, {
      killPane: !keepPane,
    });
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `stopped ${d.dispatch?.id}`,
    }));
    return;
  }

  if (sub === 'keep-open') {
    const off = takeOption(args, ['--off'], { flag: true });
    rejectUnknownOptions(args, ['worker', 'keep-open']);
    const id = rest(args)[0];
    if (!id) usageError(['worker', 'keep-open']);
    const data = await getClient(serverId).requestJson('PATCH', `/api/orchestration/workers/${encodeURIComponent(id)}`, {
      keepOpen: !off,
    });
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `keepOpen=${Boolean(d.worker?.keep_open)} on ${d.worker?.id}`,
    }));
    return;
  }

  if (sub === 'sleep') {
    rejectUnknownOptions(args, ['worker', 'sleep']);
    const id = rest(args)[0];
    if (!id) usageError(['worker', 'sleep']);
    const data = await getClient(serverId).postJson(`/api/orchestration/workers/${encodeURIComponent(id)}/sleep`, {});
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `sleeping ${d.dispatch?.id}${d.sessionId ? ` (session ${d.sessionId})` : ''}`,
    }));
    return;
  }

  if (sub === 'resume') {
    const sessionId = takeOption(args, ['--session', '-s']) || null;
    rejectUnknownOptions(args, ['worker', 'resume']);
    const id = rest(args)[0];
    if (!id) usageError(['worker', 'resume']);
    const data = await getClient(serverId).postJson(`/api/orchestration/workers/${encodeURIComponent(id)}/resume`, {
      ...(sessionId ? { sessionId } : {}),
    });
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `resumed ${d.dispatch?.id} in ${d.dispatch?.pane_id}`,
    }));
    return;
  }

  usageError(['worker']);
}

function parseJsonArgOrFile(raw, label, cwd) {
  let source = raw;
  if (source.startsWith('@')) {
    const filePath = absolutePath(source.slice(1), cwd);
    try {
      source = readFileSync(filePath, 'utf8');
    } catch (err) {
      throw new CliError('invalid_argument', `Cannot read file for ${label} (${filePath}): ${err.message}`, {
        data: { label, path: filePath, ...(err?.code ? { code: err.code } : {}) },
        exitCode: 2,
      });
    }
  }
  try {
    return JSON.parse(source);
  } catch (err) {
    throw new CliError('invalid_argument', `Invalid JSON for ${label}: ${err.message}`, { exitCode: 2 });
  }
}

async function cmdTeam({ args, client, json, writeOut, cwd }) {
  const sub = (!args[0] || args[0].startsWith('-')) ? 'list' : args.shift();
  if (sub === 'list') {
    rejectUnknownOptions(args, ['team', 'list']);
    const data = await client.requestJson('GET', '/api/orchestration/runs');
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => {
        const runs = d.runs || [];
        if (!runs.length) return '(no teams)';
        return runs.map((r) => `${r.id}  [${r.status}]  ${r.title}`).join('\n');
      },
    }));
    return;
  }

  if (sub === 'show') {
    rejectUnknownOptions(args, ['team', 'show']);
    const runId = rest(args)[0];
    if (!runId) usageError(['team', 'show']);
    const data = await client.requestJson('GET', `/api/orchestration/runs/${encodeURIComponent(runId)}`);
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `${d.run?.id} [${d.run?.status}] ${d.run?.title} (${(d.tasks || []).length} tasks)`,
    }));
    return;
  }

  if (sub === 'create') {
    const title = takeOption(args, ['--title']) || '';
    const tasksRaw = takeOption(args, ['--tasks']);
    const edgesRaw = takeOption(args, ['--edges']);
    const rootCwdOpt = takeOption(args, ['--cwd', '-C']);
    rejectUnknownOptions(args, ['team', 'create']);
    if (!title || !tasksRaw) usageError(['team', 'create']);
    const tasks = parseJsonArgOrFile(tasksRaw, '--tasks', cwd);
    const edges = edgesRaw ? parseJsonArgOrFile(edgesRaw, '--edges', cwd) : [];
    const data = await client.postJson('/api/orchestration/runs', {
      title,
      rootCwd: rootCwdOpt ? absolutePath(rootCwdOpt, cwd) : cwd,
      tasks,
      edges,
    });
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `created ${d.run?.id}: ${d.run?.title} (${(d.tasks || []).length} tasks)`,
    }));
    return;
  }

  usageError(['team']);
}

const PANE_TARGET_SUBS = new Set(['set-kind', 'zoom', 'break', 'clear', 'rename']);

async function cmdPane({ args, serverId, explicitServerId = null, getClient, json, writeOut, env }) {
  if (args[0] === 'list') {
    args.shift();
    const explicitWindow = takeOption(args, ['--window', '-w']);
    const explicitPane = takeOption(args, ['--pane', '-t']);
    rejectUnknownOptions(args, ['pane', 'list']);
    const positionals = rest(args);
    if (positionals.length > 1 || (positionals.length === 1 && !isAnymuxUri(positionals[0]))) {
      usageError(['pane', 'list']);
    }
    const resolved = resolveCommandTargets({
      explicitServerId,
      defaultServerId: serverId,
      optPane: explicitPane,
      optWindow: explicitWindow,
      posTarget: positionals[0] || null,
    });
    const activeClient = getClient(resolved.serverId);
    const resolvedWindow = resolved.windowId;
    let targetPane = resolved.paneId || null;
    if (!targetPane && resolvedWindow) {
      const ws = await activeClient.requestJson('GET', '/api/workspace');
      for (const session of ws?.sessions || []) {
        const win = (session.windows || []).find((w) => w.id === resolvedWindow);
        if (win) {
          const picked = (win.panes || []).find((p) => p.active) || win.panes?.[0];
          if (picked?.id) targetPane = picked.id;
          break;
        }
      }
      if (!targetPane) throw new CliError('not_found', `Window ${resolvedWindow} not found`, { exitCode: 1 });
    }
    if (!targetPane && resolved.serverId === 'local') targetPane = currentPane(env);
    const qs = targetPane ? `?pane=${encodeURIComponent(targetPane)}` : '';
    const ctx = await activeClient.requestJson('GET', `/api/context${qs}`);
    const payload = {
      windowId: ctx.window?.id || '',
      windowName: ctx.window?.name || '',
      viewMode: ctx.view?.mode || 'tile',
      viewSource: ctx.view?.source || 'default-tile',
      activeGroupId: ctx.view?.activeGroupId || null,
      panes: (ctx.window?.panes || []).map((p) => ({
        id: p.id,
        index: p.index,
        label: p.label,
        name: p.name,
        command: p.command,
        cwd: p.cwd,
        kind: p.kind,
        active: p.active,
        parked: Boolean(p.parked),
        stageRole: p.stageRole || 'on_stage',
        onStage: p.onStage !== undefined ? Boolean(p.onStage) : true,
        groupId: p.groupId || null,
        agentStatus: p.agentStatus || null,
      })),
    };
    writeOut(formatCliSuccess(payload, {
      json,
      formatText: (d) => {
        const header = `${d.windowId} (${d.windowName}) view=${d.viewMode} panes=${d.panes.length}`;
        const rows = d.panes.map((p) => {
          const mark = p.id === ctx.self?.paneId ? '*' : ' ';
          const roleTag = p.groupId ? `${p.stageRole}:${p.groupId}` : p.stageRole;
          const status = p.agentStatus?.status ? ` [${p.agentStatus.status}]` : '';
          return `${mark}${p.id}  [${roleTag}]  ${p.label || p.command || 'shell'}  (${p.command || 'shell'})${status}`;
        });
        return [header, ...rows].join('\n');
      },
    }));
    return;
  }
  if (args[0] === 'wait') {
    args.shift();
    const explicitPane = takeOption(args, ['--pane', '-t']);
    const targetState = takeOption(args, ['--for']) || 'idle';
    const timeoutMs = Number(takeOption(args, ['--timeout']) || '30000') || 30000;
    rejectUnknownOptions(args, ['pane', 'wait']);
    const positionals = rest(args);
    if (positionals.length > 1 || (positionals.length === 1 && !isAnymuxUri(positionals[0]))) {
      usageError(['pane', 'wait']);
    }
    const resolved = resolveCommandTargets({
      explicitServerId,
      defaultServerId: serverId,
      optPane: explicitPane,
      posTarget: positionals[0] || null,
      expectedPosKind: 'pane',
    });
    const targetPane = resolved.paneId || (resolved.serverId === 'local' ? currentPane(env) : null);
    if (!targetPane) throw new CliError('invalid_argument', 'pane id required (--pane %N or anymux://pane/<serverId>/<paneNum>)', { exitCode: 2 });
    const data = await getClient(resolved.serverId).postJson(`/api/orchestration/panes/${encodeURIComponent(targetPane)}/wait`, {
      target: targetState,
      timeoutMs,
    }, { timeoutMs: Math.max(15_000, timeoutMs + 5_000) });
    writeOut(formatCliSuccess(data, {
      json,
      formatText: (d) => `${d.paneId}: ${d.matched ? `matched ${d.target}` : `timed out waiting for ${d.target}`}`,
    }));
    return;
  }
  const probeArgs = [...args];
  const probeSub = probeArgs.shift();
  const rawPane = takeOption(probeArgs, ['--pane', '-t']);
  const rawWindow = takeOption(probeArgs, ['--window', '-w']);
  takeOption(probeArgs, ['--dir', '--direction', '-d']);
  takeOption(probeArgs, ['--payload']);
  takeOption(probeArgs, ['--url']);
  takeOption(probeArgs, ['--path']);
  takeOption(probeArgs, ['--label']);
  rejectUnknownOptions(probeArgs, probeSub ? ['pane', probeSub] : ['pane']);
  const probePos = rest(probeArgs);
  const posTarget = (probeSub === 'new' || probeSub === 'zoom' || probeSub === 'break' || probeSub === 'clear')
    ? (probePos.length === 1 && isAnymuxUri(probePos[0]) ? probePos[0] : null)
    : null;
  if ((probeSub === 'new' || probeSub === 'zoom' || probeSub === 'break' || probeSub === 'clear')
    && (probePos.length > 1 || (probePos.length === 1 && !posTarget))) {
    usageError(['pane', probeSub]);
  }
  const resolvedTarget = resolveCommandTargets({
    explicitServerId,
    defaultServerId: serverId,
    optPane: rawPane,
    optWindow: rawWindow,
    posTarget,
    expectedPosKind: probeSub === 'new' ? null : 'pane',
  });
  const activeClient = getClient(resolvedTarget.serverId);
  const parsed = parsePaneArgs(args, resolvedTarget.serverId === 'local' ? currentPane(env) : null);
  if (resolvedTarget.paneId) parsed.pane = resolvedTarget.paneId;
  if (resolvedTarget.windowId) parsed.windowId = resolvedTarget.windowId;
  if (parsed.sub === 'new' || parsed.sub === 'open') {
    const winId = parsed.windowId || (await activeClient.requestJson('GET', '/api/workspace'))?.sessions?.[0]?.windows?.[0]?.id;
    if (!winId) throw new CliError('invalid_argument', 'window id required (--window @id)', { exitCode: 2 });
    const direction = parsed.dir === 'v' || parsed.dir === 'vertical' ? 'vertical' : 'horizontal';
    if (parsed.sub === 'open' && !parsed.kind) {
      throw new CliError('invalid_argument', 'pane kind required (e.g. browser|diff|doc)', { exitCode: 2 });
    }
    const data = await activeClient.requestJson('POST', `/api/workspace/windows/${encodeURIComponent(winId)}/panes`, {
      ...(parsed.pane ? { paneId: parsed.pane } : {}),
      direction,
      ...(parsed.sub === 'open' ? { kind: parsed.kind, ...(parsed.payload ? { payload: parsed.payload } : {}), ...(parsed.label ? { label: parsed.label } : {}) } : {}),
    });
    writeOut(formatCliSuccess(data, { json }));
    return;
  }
  if (!PANE_TARGET_SUBS.has(parsed.sub)) {
    usageError(['pane']);
  }
  if (!parsed.pane) throw new CliError('invalid_argument', 'pane id required (--pane %N or anymux://pane/<serverId>/<paneNum>)', { exitCode: 2 });
  const encodedPane = encodeURIComponent(parsed.pane);
  if (parsed.sub === 'set-kind') {
    if (!parsed.kind) throw new CliError('invalid_argument', 'pane kind required (e.g. terminal|browser|diff|doc)', { exitCode: 2 });
    const body = { kind: parsed.kind, ...(parsed.payload !== '' ? { payload: parsed.payload } : {}) };
    const data = await activeClient.requestJson('PATCH', `/api/workspace/panes/${encodedPane}`, body);
    writeOut(formatCliSuccess(data, { json, formatText: (d) => JSON.stringify(d) }));
  } else if (parsed.sub === 'zoom') {
    const data = await activeClient.requestJson('POST', `/api/workspace/panes/${encodedPane}/zoom`, {});
    writeOut(formatCliSuccess(data, { json, formatText: (d) => JSON.stringify(d) }));
  } else if (parsed.sub === 'break') {
    const data = await activeClient.requestJson('POST', `/api/workspace/panes/${encodedPane}/break`, {});
    writeOut(formatCliSuccess(data, { json, formatText: (d) => JSON.stringify(d) }));
  } else if (parsed.sub === 'clear') {
    const data = await activeClient.requestJson('POST', `/api/workspace/panes/${encodedPane}/clear`, {});
    writeOut(formatCliSuccess(data, { json, formatText: (d) => JSON.stringify(d) }));
  } else if (parsed.sub === 'rename') {
    if (!parsed.label) usageError(['pane', 'rename']);
    const data = await activeClient.requestJson('PATCH', `/api/workspace/panes/${encodedPane}`, { label: parsed.label });
    writeOut(formatCliSuccess(data, { json, formatText: (d) => JSON.stringify(d) }));
  }
}

async function cmdBrowser({ args, client, json, writeOut, env }) {
  const sub = (!args[0] || args[0].startsWith('-')) ? 'status' : args.shift();
  if (sub === 'status') {
    rejectUnknownOptions(args, ['browser', 'status']);
    const status = await client.requestJson('GET', '/api/browser/agent-browser');
    writeOut(formatCliSuccess(status, { json }));
    return;
  }
  if (sub === 'open' || sub === 'snapshot' || sub === 'screenshot' || sub === 'get-url' || sub === 'close') {
    try {
      const result = await client.requestJson('POST', '/api/browser/agent-browser', { command: sub, args });
      writeOut(formatCliSuccess(result, { json }));
      return;
    } catch (err) {
      if (sub === 'open' && args[0] && /^https?:\/\//i.test(args[0])) {
        const opened = await client.postJson('/api/open', { url: args[0], ...(currentPane(env) ? { paneId: currentPane(env) } : {}) });
        writeOut(formatCliSuccess(opened, { json }));
        return;
      }
      throw err;
    }
  }
  usageError(['browser']);
}

export async function runCli(argv, deps = {}) {
  const env = deps.env || process.env;
  const cwd = deps.cwd || process.cwd();
  const pid = deps.pid ?? process.pid;
  const platform = deps.platform || process.platform;
  const scriptPath = deps.scriptPath !== undefined ? deps.scriptPath : process.argv[1];
  const writeOut = deps.writeOut || ((text) => process.stdout.write(text));
  const writeErr = deps.writeErr || ((text) => process.stderr.write(text));
  const execTmux = deps.execTmux || tmux;

  let jsonFlag = false;
  try {
    const parsed = extractGlobalOptions(argv, env);
    jsonFlag = parsed.json;
    const args = parsed.args;
    const serverId = parsed.serverId;
    const explicitServerId = parsed.explicitServerId;

    if (parsed.version && args.length === 0) {
      writeOut(formatCliSuccess({ version: CLI_VERSION }, {
        json: jsonFlag,
        formatText: (d) => d.version,
      }));
      return 0;
    }

    if (args[0] === 'help') {
      const target = helpPathFromTokens(args.slice(1));
      const helpText = target.length ? formatCommandHelp(target) : formatRootHelp();
      if (!helpText) {
        throw new CliError('unknown_command', `Unknown help topic: ${args.slice(1).join(' ')}`, {
          nextSteps: ['Run `anymux --help` to see available commands.'],
          exitCode: 2,
        });
      }
      writeOut(helpText + '\n');
      return 0;
    }

    if (parsed.help || args.length === 0) {
      const target = helpPathFromTokens(args);
      if (target.length) {
        const helpText = formatCommandHelp(target);
        if (!helpText) {
          const topic = target.join(' ');
          const candidates = suggestCommands(topic);
          const nextSteps = [];
          if (candidates.length) nextSteps.push(`Did you mean: ${candidates.join(', ')}?`);
          nextSteps.push('Run `anymux --help` to see available commands.');
          throw new CliError('unknown_command', `Unknown command: ${topic}`, {
            data: { command: topic, suggestions: candidates },
            nextSteps,
            exitCode: 2,
          });
        }
        writeOut(helpText + '\n');
        return 0;
      }
      writeOut(formatRootHelp() + '\n');
      return 0;
    }

    const clients = new Map();
    const getClient = (targetServerId = serverId) => {
      const sid = targetServerId || 'local';
      if (deps.client) {
        if (sid !== (deps.client.serverId || 'local')) {
          throw new CliError('invalid_argument', `Injected client targets ${deps.client.serverId || 'local'}, cannot target ${sid}`, { exitCode: 2 });
        }
        return deps.client;
      }
      if (!clients.has(sid)) {
        clients.set(sid, createPanelClient({
          serverId: sid,
          env,
          ...(deps.readPairingFn ? { readPairingFn: deps.readPairingFn } : {}),
          ...(deps.transport ? { transport: deps.transport } : {}),
        }));
      }
      return clients.get(sid);
    };
    const [command, ...restArgs] = args;
    switch (command) {
      case 'status':
        await cmdStatus({ args: restArgs, client: getClient(serverId), json: jsonFlag, writeOut });
        return 0;
      case 'agent-context':
        cmdAgentContext({ args: restArgs, serverId, json: jsonFlag, writeOut });
        return 0;
      case 'server':
      case 'servers':
        await cmdServer({ args: restArgs, client: getClient(serverId), json: jsonFlag, writeOut });
        return 0;
      case 'skills':
        await cmdSkills({
          args: restArgs,
          client: getClient(serverId),
          json: jsonFlag,
          writeOut,
          writeErr,
          projectDir: deps.projectDir,
          userHome: deps.userHome,
          env,
        });
        return 0;
      case 'open':
        await cmdOpen({ args: restArgs, serverId, explicitServerId, getClient, json: jsonFlag, writeOut, env, pid, cwd, scriptPath });
        return 0;
      case 'annotations':
        await cmdAnnotations({ args: restArgs, serverId, explicitServerId, getClient, json: jsonFlag, writeOut, env, pid });
        return 0;
      case 'doc':
        await cmdDoc({ args: restArgs, client: getClient(serverId), json: jsonFlag, writeOut, cwd, platform });
        return 0;
      case 'viz':
        await cmdViz({
          args: restArgs,
          getClient,
          serverId,
          explicitServerId,
          json: jsonFlag,
          writeOut,
          env,
          pid,
          cwd,
          platform,
          scriptPath,
          loadViz: deps.loadViz,
        });
        return 0;
      case 'git':
        await cmdGit({ args: restArgs, serverId, explicitServerId, getClient, json: jsonFlag, writeOut, env, pid, cwd, scriptPath });
        return 0;
      case 'workspace':
        await cmdWorkspace({ args: restArgs, client: getClient(serverId), serverId, explicitServerId, getClient, json: jsonFlag, writeOut, cwd, env, pid });
        return 0;
      case 'whereami':
        await cmdWhereAmI({ args: restArgs, serverId, explicitServerId, getClient, json: jsonFlag, writeOut, env });
        return 0;
      case 'context':
        await cmdContext({ args: restArgs, serverId, explicitServerId, getClient, json: jsonFlag, writeOut, env });
        return 0;
      case 'worktree':
        await cmdWorktree({ args: restArgs, client: getClient(serverId), json: jsonFlag, writeOut, cwd });
        return 0;
      case 'sessions':
        await cmdSessions({ args: restArgs, client: getClient(serverId), json: jsonFlag, writeOut });
        return 0;
      case 'automation':
        await cmdAutomation({ args: restArgs, client: getClient(serverId), json: jsonFlag, writeOut });
        return 0;
      case 'mail':
        await cmdMail({ args: restArgs, serverId, explicitServerId, getClient, json: jsonFlag, writeOut, env, pid });
        return 0;
      case 'gate':
        await cmdGate({ args: restArgs, serverId, explicitServerId, getClient, json: jsonFlag, writeOut, env, pid });
        return 0;
      case 'worker':
        await cmdWorker({ args: restArgs, serverId, explicitServerId, getClient, json: jsonFlag, writeOut, env, pid, cwd });
        return 0;
      case 'team':
        await cmdTeam({ args: restArgs, client: getClient(serverId), json: jsonFlag, writeOut, cwd });
        return 0;
      case 'pane':
        await cmdPane({ args: restArgs, serverId, explicitServerId, getClient, json: jsonFlag, writeOut, env });
        return 0;
      case 'browser':
        await cmdBrowser({ args: restArgs, client: getClient(serverId), json: jsonFlag, writeOut, env });
        return 0;
      case 'split':
        await cmdSplit({ args: restArgs, getClient, serverId, explicitServerId, json: jsonFlag, writeOut, env, cwd, execTmux });
        return 0;
      case 'run':
        cmdRun({ args: restArgs, serverId, explicitServerId, json: jsonFlag, writeOut, env, execTmux });
        return 0;
      case 'capture':
        await cmdCapture({ args: restArgs, serverId, explicitServerId, getClient, json: jsonFlag, writeOut, env, execTmux });
        return 0;
      case 'events':
        return await cmdEvents({ args: restArgs, serverId, writeOut, execTmux, spawnTmux: deps.spawnTmux });
      default: {
        const candidates = suggestCommands(command);
        const nextSteps = [];
        if (candidates.length) nextSteps.push(`Did you mean: ${candidates.join(', ')}?`);
        nextSteps.push('Run `anymux --help` or `anymux agent-context --json`.');
        throw new CliError('unknown_command', `Unknown command: ${command}`, {
          data: { command, suggestions: candidates },
          nextSteps,
          exitCode: 2,
        });
      }
    }
  } catch (error) {
    if (jsonFlag && error instanceof CliError && error._conciseMessage) {
      error.message = error._conciseMessage;
    }
    const formatted = formatCliError(error, { json: jsonFlag });
    if (formatted.stream === 'stdout') writeOut(formatted.text);
    else writeErr(formatted.text);
    return formatted.exitCode;
  }
}

const invokedDirectly = process.argv[1] && /anymux(\.mjs)?$/.test(process.argv[1].replace(/\\/g, '/'));
if (invokedDirectly) {
  runCli(process.argv.slice(2)).then((code) => {
    if (code) process.exit(code);
  });
}
