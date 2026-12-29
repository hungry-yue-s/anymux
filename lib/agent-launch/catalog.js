/**
 * Allowlisted interactive TUI agents that can be launched into a tmux pane.
 * Detection inspects PATH plus standard install bins, returning safe metadata
 * for the UI (`toPublicAgent`) while keeping launch commands server-side.
 */

import { access, constants, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const CACHE_TTL_MS = 30_000;

export const LAUNCHABLE_AGENTS = Object.freeze([
  { id: 'antigravity', label: 'Antigravity', cliBins: ['agy'], icon: 'antigravity' },
  { id: 'claude', label: 'Claude Code', cliBins: ['claude'], icon: 'claude' },
  { id: 'codex', label: 'Codex', cliBins: ['codex'], icon: 'codex' },
  // Use qodercli strictly: qoder can dispatch to the GUI IDE launcher.
  { id: 'qoder', label: 'Qoder', cliBins: ['qodercli'], icon: 'qoder' },
  { id: 'dsh', label: 'DeepSeek', cliBins: ['dsh', 'dsh-tui'], icon: 'dsh' },
  { id: 'gemini', label: 'Gemini CLI', cliBins: ['gemini'], icon: 'gemini' },
  { id: 'opencode', label: 'OpenCode', cliBins: ['opencode'], icon: 'opencode' },
  // Use cursor-agent strictly: cursor launches the desktop editor.
  { id: 'cursor', label: 'Cursor Agent', cliBins: ['cursor-agent'], icon: 'cursor' },
  { id: 'aider', label: 'Aider', cliBins: ['aider'], icon: 'aider' },
  { id: 'kimi', label: 'Kimi CLI', cliBins: ['kimi', 'kimi-cli'], icon: 'kimi' },
  { id: 'qwen-code', label: 'Qwen Code', cliBins: ['qwen'], icon: 'qwen-code' },
  { id: 'kiro', label: 'Kiro CLI', cliBins: ['kiro-cli'], icon: 'kiro' },
  { id: 'goose', label: 'Goose', cliBins: ['goose'], icon: 'goose' },
  { id: 'amp', label: 'Amp', cliBins: ['amp'], icon: 'amp' },
  { id: 'cline', label: 'Cline', cliBins: ['cline'], icon: 'cline' },
  { id: 'copilot', label: 'Copilot CLI', cliBins: ['copilot'], icon: 'copilot' },
  { id: 'pi', label: 'Pi', cliBins: ['pi'], icon: 'pi' },
].map((entry) => Object.freeze({ ...entry, cliBins: Object.freeze([...entry.cliBins]) })));

const AGENT_BY_ID = new Map(LAUNCHABLE_AGENTS.map((entry) => [entry.id, entry]));

let cachedResult = null;
let inflightScan = null;
let cacheGen = 0;
let scanSeq = 0;
let latestCacheSeq = 0;

function extraSearchDirs(home, platform) {
  if (platform === 'win32') return [];
  return [
    join(home, '.local', 'bin'),
    join(home, '.gemini', 'antigravity-cli', 'bin'),
    join(home, '.npm-global', 'bin'),
    join(home, '.bun', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];
}

function shSingleQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

function cmdDoubleQuote(value) {
  return '"' + String(value).replace(/"/g, '\\"') + '"';
}

function quoteLaunchPath(filePath, platform) {
  return platform === 'win32' ? cmdDoubleQuote(filePath) : shSingleQuote(filePath);
}

async function isExecutableFile(filePath, platform) {
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return false;
    if (platform === 'win32') return true;
    await access(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function normalizeDirKey(dir, platform) {
  const abs = resolve(dir);
  return platform === 'win32' ? abs.toLowerCase() : abs;
}

function collectSearchDirs(home, env, platform, customExtraDirs) {
  const delimiter = platform === 'win32' ? ';' : ':';
  const rawPath = String(env?.PATH || '');
  const pathDirs = [];
  const extraDirs = [];
  const seen = new Set();

  for (const dir of rawPath.split(delimiter)) {
    if (!dir) continue;
    const key = normalizeDirKey(dir, platform);
    if (seen.has(key)) continue;
    seen.add(key);
    pathDirs.push(dir);
  }
  const extraList = Array.isArray(customExtraDirs) ? customExtraDirs : extraSearchDirs(home, platform);
  for (const dir of extraList) {
    if (!dir) continue;
    const key = normalizeDirKey(dir, platform);
    if (seen.has(key)) continue;
    seen.add(key);
    extraDirs.push(dir);
  }
  return { pathDirs, extraDirs };
}

async function detectOneAgent(spec, pathDirs, extraDirs, platform) {
  const exts = platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];

  for (const bin of spec.cliBins) {
    for (const dir of pathDirs) {
      for (const ext of exts) {
        const candidate = join(dir, bin + ext);
        if (await isExecutableFile(candidate, platform)) {
          return Object.freeze({
            id: spec.id,
            label: spec.label,
            bin,
            icon: spec.icon,
            path: candidate,
            launchCommand: bin,
          });
        }
      }
    }
  }

  for (const bin of spec.cliBins) {
    for (const dir of extraDirs) {
      for (const ext of exts) {
        const candidate = join(dir, bin + ext);
        if (await isExecutableFile(candidate, platform)) {
          return Object.freeze({
            id: spec.id,
            label: spec.label,
            bin,
            icon: spec.icon,
            path: candidate,
            launchCommand: quoteLaunchPath(candidate, platform),
          });
        }
      }
    }
  }

  return null;
}

async function scanInstalledAgents({ home, env, platform, extraDirs }) {
  const dirs = collectSearchDirs(home, env, platform, extraDirs);
  const detected = await Promise.all(
    LAUNCHABLE_AGENTS.map((spec) => detectOneAgent(spec, dirs.pathDirs, dirs.extraDirs, platform)),
  );
  return Object.freeze(detected.filter(Boolean));
}

export function clearInstalledAgentsCache() {
  cacheGen += 1;
  cachedResult = null;
  inflightScan = null;
}

export function toPublicAgent(entry) {
  if (!entry) return null;
  return {
    id: entry.id,
    label: entry.label,
    bin: entry.bin,
    icon: entry.icon,
  };
}

export async function detectInstalledAgents({
  home,
  env,
  platform,
  extraDirs,
  force = false,
} = {}) {
  const customEnv = home !== undefined || env !== undefined || platform !== undefined || extraDirs !== undefined;
  const resolvedHome = home ?? homedir();
  const resolvedEnv = env ?? process.env;
  const resolvedPlatform = platform ?? process.platform;

  if (customEnv) {
    return scanInstalledAgents({ home: resolvedHome, env: resolvedEnv, platform: resolvedPlatform, extraDirs });
  }

  const now = Date.now();
  if (!force && cachedResult && now < cachedResult.expiresAt) {
    return cachedResult.agents;
  }
  if (!force && inflightScan) {
    return inflightScan;
  }

  const gen = cacheGen;
  const seq = ++scanSeq;
  if (force) inflightScan = null;
  const scanPromise = scanInstalledAgents({
    home: resolvedHome,
    env: resolvedEnv,
    platform: resolvedPlatform,
  }).then((agents) => {
    if (gen === cacheGen && seq >= latestCacheSeq) {
      latestCacheSeq = seq;
      cachedResult = { agents, expiresAt: Date.now() + CACHE_TTL_MS };
    }
    return agents;
  }).finally(() => {
    if (inflightScan === scanPromise) inflightScan = null;
  });
  inflightScan = scanPromise;
  return scanPromise;
}

export async function resolveLaunchableAgent(agentId, opts = {}) {
  if (typeof agentId !== 'string') return null;
  const cleanId = agentId.trim();
  if (!cleanId || !AGENT_BY_ID.has(cleanId)) return null;
  const installed = await detectInstalledAgents(opts);
  return installed.find((entry) => entry.id === cleanId) || null;
}
