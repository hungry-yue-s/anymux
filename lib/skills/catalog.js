import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readFile, readlink, realpath, rename, symlink, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import pathModule from 'node:path';

export const CANONICAL_SKILLS = Object.freeze({
  anymux: Object.freeze({
    dir: 'skills/anymux',
    stubFile: 'SKILL.md',
    guideFile: 'guide.md',
    referencesDir: 'references',
    movedDirs: Object.freeze([
      'skills/anymux-cli',
      'skills/anymux-orchestration',
      'catalog/tmux-agent/skills/tmux-agent',
      'plugins/tmux-agent/skills/tmux-agent',
      'skills/tmux-panel',
    ]),
  }),
  'anymux-view': Object.freeze({
    dir: 'skills/anymux-view',
    stubFile: 'SKILL.md',
    guideFile: 'guide.md',
    referencesDir: 'references',
    movedDirs: Object.freeze([
      'skills/agent-docs',
      'skills/anymux-presentation',
      'skills/panel-presentation',
    ]),
  }),
});

export const DEPRECATED_SKILL_ALIASES = Object.freeze({
  'anymux-cli': Object.freeze({
    canonical: 'anymux',
    defaultReference: null,
    allowUngatedFallback: false,
  }),
  'anymux-orchestration': Object.freeze({
    canonical: 'anymux',
    defaultReference: 'orchestration',
    allowUngatedFallback: true,
    fallbackTitle: 'AnyMux Orchestration (Compatibility Notice)',
    fallbackRequirement: 'orchestration',
  }),
  'tmux-agent': Object.freeze({
    canonical: 'anymux',
    defaultReference: 'tmux-mcp',
    allowUngatedFallback: true,
    fallbackTitle: 'Tmux Agent MCP (Compatibility Notice)',
    fallbackRequirement: 'panel-plugins',
  }),
  'agent-docs': Object.freeze({
    canonical: 'anymux-view',
    defaultReference: null,
    allowUngatedFallback: false,
  }),
  'anymux-presentation': Object.freeze({
    canonical: 'anymux-view',
    defaultReference: 'explainer',
    allowUngatedFallback: false,
  }),
});

export const DEPRECATED_DISK_SKILLS = Object.freeze({
  'anymux-cli': Object.freeze({
    successor: 'anymux',
    relDirs: Object.freeze(['skills/anymux-cli']),
  }),
  'anymux-orchestration': Object.freeze({
    successor: 'anymux',
    relDirs: Object.freeze(['skills/anymux-orchestration']),
  }),
  'tmux-agent': Object.freeze({
    successor: 'anymux',
    relDirs: Object.freeze(['catalog/tmux-agent/skills/tmux-agent', 'plugins/tmux-agent/skills/tmux-agent']),
  }),
  'tmux-panel': Object.freeze({
    successor: 'anymux',
    relDirs: Object.freeze(['skills/tmux-panel']),
  }),
  'agent-docs': Object.freeze({
    successor: 'anymux-view',
    relDirs: Object.freeze(['skills/agent-docs']),
  }),
  'anymux-presentation': Object.freeze({
    successor: 'anymux-view',
    relDirs: Object.freeze(['skills/anymux-presentation']),
  }),
  'panel-presentation': Object.freeze({
    successor: 'anymux-view',
    relDirs: Object.freeze(['skills/panel-presentation']),
  }),
});

export const SKILL_TARGETS = Object.freeze({
  universal: Object.freeze({
    envVar: 'AGENTS_HOME',
    baseDir: '.agents',
    subDir: 'skills',
    label: 'Universal (~/.agents)',
  }),
  codex: Object.freeze({
    envVar: 'CODEX_HOME',
    baseDir: '.codex',
    subDir: 'skills',
    label: 'Codex',
  }),
  claude: Object.freeze({
    envVar: 'CLAUDE_CONFIG_DIR',
    baseDir: '.claude',
    subDir: 'skills',
    label: 'Claude',
  }),
  qoder: Object.freeze({
    envVar: 'QODER_CONFIG_DIR',
    baseDir: '.qoder',
    subDir: 'skills',
    label: 'Qoder',
  }),
  dsh: Object.freeze({
    envVar: 'DSH_HOME',
    baseDir: '.dsh',
    subDir: 'skills',
    label: 'DeepSeek Harness',
  }),
  gemini: Object.freeze({
    envVar: 'GEMINI_CLI_HOME',
    baseDir: '.gemini',
    subDir: 'skills',
    label: 'Gemini',
  }),
});

export const INSTRUCTION_TARGETS = Object.freeze({
  codex: 'AGENTS.md',
  claude: 'CLAUDE.md',
  qoder: 'AGENTS.md',
  dsh: 'AGENTS.md',
});

function pathApiFor(platform = process.platform) {
  return platform === 'win32' ? pathModule.win32 : pathModule.posix;
}

export function normalizeComparablePath(input, platform = process.platform) {
  if (!input || typeof input !== 'string') return '';
  let raw = input.trim();
  if (!raw) return '';
  const api = pathApiFor(platform);
  if (platform === 'win32') {
    raw = raw.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '');
    raw = raw.replace(/\//g, '\\');
    const resolved = api.resolve(raw).replace(/\\+$/, '');
    return (resolved || raw).toLowerCase();
  }
  const resolved = api.resolve(raw);
  return resolved.length > 1 ? resolved.replace(/\/+$/, '') : resolved;
}

export function samePath(a, b, platform = process.platform) {
  if (!a || !b) return false;
  return normalizeComparablePath(a, platform) === normalizeComparablePath(b, platform);
}

export function isSubpathOrEqual(child, parent, platform = process.platform) {
  const normChild = normalizeComparablePath(child, platform);
  const normParent = normalizeComparablePath(parent, platform);
  if (!normChild || !normParent) return false;
  if (normChild === normParent) return true;
  const sep = platform === 'win32' ? '\\' : '/';
  const prefix = normParent.endsWith(sep) ? normParent : `${normParent}${sep}`;
  return normChild.startsWith(prefix);
}

async function realpathSafe(targetPath) {
  try {
    return await realpath(targetPath);
  } catch {
    return null;
  }
}

async function isReadableSkillDir(dirPath, { api = pathModule } = {}) {
  try {
    await readFile(api.join(dirPath, 'SKILL.md'), 'utf8');
    return true;
  } catch {
    return false;
  }
}

export function resolveTargetHome(target, { userHome = homedir(), env = process.env, platform = process.platform } = {}) {
  const spec = SKILL_TARGETS[target];
  if (!spec) return null;
  const api = pathApiFor(platform);
  const moved = env?.[spec.envVar];
  if (typeof moved === 'string' && moved.trim()) return api.resolve(moved.trim());
  return api.join(userHome, spec.baseDir);
}

export function resolveSkillDest(name, target, options = {}) {
  const api = pathApiFor(options.platform);
  const home = resolveTargetHome(target, options);
  const spec = SKILL_TARGETS[target];
  if (!home || !spec) return null;
  return api.join(home, spec.subDir, name);
}

/**
 * Deduplicate physical skill directories across target aliases while preserving first-seen target key.
 */
export function resolveUniqueSkillTargets(targets, { userHome = homedir(), env = process.env, platform = process.platform } = {}) {
  const seenDirs = new Set();
  const list = [];
  const api = pathApiFor(platform);
  for (const target of targets) {
    const home = resolveTargetHome(target, { userHome, env, platform });
    if (!home) continue;
    const skillsDir = api.join(home, SKILL_TARGETS[target].subDir);
    const key = normalizeComparablePath(skillsDir, platform);
    if (seenDirs.has(key)) continue;
    seenDirs.add(key);
    list.push({ target, home, skillsDir });
  }
  return list;
}

/**
 * Classify how AnyMux is installed at `projectDir`: release-tree, desktop-runtime, or checkout.
 */
export async function detectInstallLayout(projectDir, { platform = process.platform } = {}) {
  const api = pathApiFor(platform);
  const resolvedProject = api.resolve(String(projectDir || ''));
  const realProject = (await realpathSafe(resolvedProject)) || resolvedProject;
  const normalizedReal = normalizeComparablePath(realProject, platform);

  const parentOfProject = api.dirname(realProject);
  if (api.basename(parentOfProject) === 'releases') {
    const realInstallRoot = api.dirname(parentOfProject);
    const resolvedParent = api.dirname(resolvedProject);
    const resolvedInstallRoot = api.basename(resolvedParent) === 'releases'
      ? api.dirname(resolvedParent)
      : (api.basename(resolvedProject) === 'current' ? api.dirname(resolvedProject) : realInstallRoot);
    const currentCandidates = [...new Set([
      api.join(resolvedInstallRoot, 'current'),
      api.join(realInstallRoot, 'current'),
    ])];
    let currentLink = currentCandidates[0];
    let currentReal = null;
    for (const candidate of currentCandidates) {
      const cr = await realpathSafe(candidate);
      if (cr) {
        currentLink = candidate;
        currentReal = cr;
        break;
      }
    }
    const isActiveCurrent = Boolean(currentReal && samePath(currentReal, normalizedReal, platform));
    const installRoots = [...new Set([resolvedInstallRoot, realInstallRoot].map((r) => normalizeComparablePath(r, platform)))];
    return {
      kind: 'release-tree',
      platform,
      projectDir: resolvedProject,
      realProjectDir: realProject,
      installRoot: resolvedInstallRoot,
      realInstallRoot,
      installRoots,
      currentLink,
      isActiveCurrent,
      stableRoot: isActiveCurrent ? currentLink : resolvedProject,
      allowAutoMigration: isActiveCurrent,
    };
  }

  if (api.basename(realProject) === 'app') {
    const versionDir = api.dirname(realProject);
    const runtimeContainer = api.dirname(versionDir);
    if (api.basename(runtimeContainer) === 'runtime') {
      const resolvedRuntimeRoot = api.basename(api.dirname(api.dirname(resolvedProject))) === 'runtime'
        ? api.dirname(api.dirname(resolvedProject))
        : runtimeContainer;
      const runtimeRoots = [...new Set([resolvedRuntimeRoot, runtimeContainer].map((r) => normalizeComparablePath(r, platform)))];
      return {
        kind: 'desktop-runtime',
        platform,
        projectDir: resolvedProject,
        realProjectDir: realProject,
        runtimeRoot: resolvedRuntimeRoot,
        realRuntimeRoot: runtimeContainer,
        runtimeRoots,
        stableRoot: resolvedProject,
        allowAutoMigration: true,
      };
    }
  }

  return {
    kind: 'checkout',
    platform,
    projectDir: resolvedProject,
    realProjectDir: realProject,
    stableRoot: resolvedProject,
    allowAutoMigration: true,
  };
}

export async function resolveCanonicalSkillSource(name, projectDir, layout = null, { platform = process.platform } = {}) {
  const skill = CANONICAL_SKILLS[name];
  if (!skill) return null;
  const api = pathApiFor(platform);
  const resolvedLayout = layout || await detectInstallLayout(projectDir, { platform });
  if (resolvedLayout.kind === 'release-tree' && resolvedLayout.isActiveCurrent) {
    const stableSource = api.join(resolvedLayout.currentLink, skill.dir);
    if (await isReadableSkillDir(stableSource, { api })) {
      return stableSource;
    }
  }
  return api.join(api.resolve(projectDir), skill.dir);
}

export async function resolveStableCliScript(projectDir, layout = null, { platform = process.platform } = {}) {
  const api = pathApiFor(platform);
  const resolvedLayout = layout || await detectInstallLayout(projectDir, { platform });
  const candidate = api.join(resolvedLayout.stableRoot, 'bin', 'anymux.mjs');
  try {
    await readFile(candidate, 'utf8');
    return candidate.replace(/\\/g, '/');
  } catch {
    return api.join(api.resolve(projectDir), 'bin', 'anymux.mjs').replace(/\\/g, '/');
  }
}

function splitTailRelDir(relDir, platform) {
  return String(relDir || '').split(/[\\/]+/).filter(Boolean);
}

function matchSingleSegmentUnder(targetPath, rootDir, middleParts, tailParts, platform) {
  const normTarget = normalizeComparablePath(targetPath, platform);
  const normRoot = normalizeComparablePath(rootDir, platform);
  if (!normTarget || !normRoot) return null;
  const sep = platform === 'win32' ? '\\' : '/';
  const prefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`;
  if (!normTarget.startsWith(prefix)) return null;
  const rel = normTarget.slice(prefix.length);
  const segs = rel.split(sep).filter(Boolean);
  const expectedLen = middleParts.length + 1 + tailParts.length;
  if (segs.length !== expectedLen) return null;
  for (let i = 0; i < middleParts.length; i += 1) {
    if (segs[i] !== (platform === 'win32' ? middleParts[i].toLowerCase() : middleParts[i])) return null;
  }
  const idSeg = segs[middleParts.length];
  if (!idSeg || idSeg === '.' || idSeg === '..') return null;
  for (let j = 0; j < tailParts.length; j += 1) {
    const expect = platform === 'win32' ? tailParts[j].toLowerCase() : tailParts[j];
    if (segs[middleParts.length + 1 + j] !== expect) return null;
  }
  return { root: normRoot, idSeg };
}

/**
 * Determine whether a resolved symlink target belongs to this AnyMux installation.
 */
export async function isOwnedSkillLinkTarget(resolvedTarget, relDirs, layout, { platform = process.platform } = {}) {
  if (!resolvedTarget || !layout) return false;
  const api = pathApiFor(platform);
  const normTarget = normalizeComparablePath(resolvedTarget, platform);
  const dirs = Array.isArray(relDirs) ? relDirs : [relDirs];

  for (const rawRelDir of dirs) {
    const rel = String(rawRelDir || '').trim();
    if (!rel) continue;
    const directCandidates = [
      api.join(layout.projectDir, rel),
      api.join(layout.realProjectDir, rel),
    ];
    if (directCandidates.some((c) => samePath(c, normTarget, platform))) {
      const realResolved = await realpathSafe(resolvedTarget);
      if (!realResolved) return true;
      if (isSubpathOrEqual(realResolved, layout.realProjectDir, platform)) return true;
      return false;
    }

    const tailParts = splitTailRelDir(rel, platform);
    if (layout.kind === 'release-tree') {
      const roots = layout.installRoots || [layout.installRoot];
      for (const root of roots) {
        const currentCand = api.join(root, 'current', rel);
        if (samePath(currentCand, normTarget, platform)) {
          const realResolved = await realpathSafe(resolvedTarget);
          if (!realResolved) return true;
          return isSubpathOrEqual(realResolved, layout.realInstallRoot, platform);
        }
        const matched = matchSingleSegmentUnder(normTarget, root, ['releases'], tailParts, platform);
        if (matched) {
          const realResolved = await realpathSafe(resolvedTarget);
          if (!realResolved) return true;
          return isSubpathOrEqual(realResolved, layout.realInstallRoot, platform);
        }
      }
    } else if (layout.kind === 'desktop-runtime') {
      const roots = layout.runtimeRoots || [layout.runtimeRoot];
      for (const root of roots) {
        // runtime/<versionId>/app/<relDir>
        const normRoot = normalizeComparablePath(root, platform);
        const sep = platform === 'win32' ? '\\' : '/';
        const prefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`;
        if (!normTarget.startsWith(prefix)) continue;
        const segs = normTarget.slice(prefix.length).split(sep).filter(Boolean);
        if (segs.length !== 2 + tailParts.length) continue;
        const idSeg = segs[0];
        if (!idSeg || idSeg === '.' || idSeg === '..') continue;
        if (segs[1] !== 'app') continue;
        const tailMatches = tailParts.every((part, idx) => segs[2 + idx] === (platform === 'win32' ? part.toLowerCase() : part));
        if (!tailMatches) continue;
        const realResolved = await realpathSafe(resolvedTarget);
        if (!realResolved) return true;
        return isSubpathOrEqual(realResolved, layout.realRuntimeRoot, platform);
      }
    }
  }
  return false;
}

export async function inspectManagedSkillLink({
  name,
  destPath,
  projectDir,
  layout = null,
  platform = process.platform,
} = {}) {
  const api = pathApiFor(platform);
  const skill = CANONICAL_SKILLS[name];
  if (!skill) {
    return { state: 'conflict', expectedSource: null, resolvedTarget: null };
  }
  const resolvedLayout = layout || await detectInstallLayout(projectDir, { platform });
  const expectedSource = await resolveCanonicalSkillSource(name, projectDir, resolvedLayout, { platform });

  let info;
  try {
    info = await lstat(destPath);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { state: 'not_installed', expectedSource, resolvedTarget: null };
    }
    throw error;
  }
  if (!info.isSymbolicLink()) {
    return { state: 'conflict', expectedSource, resolvedTarget: null };
  }

  const rawTarget = await readlink(destPath);
  const resolvedTarget = api.resolve(api.dirname(destPath), rawTarget);
  const expectedCandidates = [expectedSource];
  if (resolvedLayout.kind === 'release-tree' && resolvedLayout.isActiveCurrent) {
    expectedCandidates.push(api.join(resolvedLayout.realInstallRoot, 'current', skill.dir));
  } else {
    expectedCandidates.push(api.join(resolvedLayout.realProjectDir, skill.dir));
  }

  const lexicallyExpected = expectedCandidates.some((c) => samePath(c, resolvedTarget, platform));
  if (lexicallyExpected && await isReadableSkillDir(destPath, { api })) {
    return { state: 'managed', expectedSource, resolvedTarget };
  }

  const relDirs = [skill.dir, ...(skill.movedDirs || [])];
  if (await isOwnedSkillLinkTarget(resolvedTarget, relDirs, resolvedLayout, { platform })) {
    return { state: 'outdated', expectedSource, resolvedTarget };
  }

  return { state: 'conflict', expectedSource, resolvedTarget };
}

export async function inspectDeprecatedSkillLink({
  oldName,
  destPath,
  layout,
  platform = process.platform,
} = {}) {
  const spec = DEPRECATED_DISK_SKILLS[oldName];
  if (!spec) return { state: 'conflict', resolvedTarget: null };
  const api = pathApiFor(platform);

  let info;
  try {
    info = await lstat(destPath);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { state: 'not_installed', resolvedTarget: null };
    }
    throw error;
  }
  if (!info.isSymbolicLink()) {
    return { state: 'conflict', resolvedTarget: null };
  }

  const rawTarget = await readlink(destPath);
  const resolvedTarget = api.resolve(api.dirname(destPath), rawTarget);
  if (await isOwnedSkillLinkTarget(resolvedTarget, spec.relDirs, layout, { platform })) {
    return { state: 'managed_legacy', resolvedTarget };
  }
  return { state: 'conflict', resolvedTarget };
}

export async function writeManagedSymlink(source, dest, { existingState = 'not_installed', platform = process.platform } = {}) {
  const api = pathApiFor(platform);
  await readFile(api.join(source, 'SKILL.md'), 'utf8');
  await mkdir(api.dirname(dest), { recursive: true });
  const linkType = platform === 'win32' ? 'junction' : 'dir';

  if (existingState === 'not_installed') {
    await symlink(source, dest, linkType);
  } else if (platform === 'win32') {
    const info = await lstat(dest);
    if (!info.isSymbolicLink()) {
      throw new Error(`Refusing to overwrite non-symlink skill path: ${dest}`);
    }
    await unlink(dest);
    await symlink(source, dest, 'junction');
  } else {
    const tmpLink = api.join(api.dirname(dest), `.anymux-skill-${randomBytes(6).toString('hex')}`);
    await symlink(source, tmpLink, linkType);
    try {
      const info = await lstat(dest);
      if (!info.isSymbolicLink()) {
        throw new Error(`Refusing to overwrite non-symlink skill path: ${dest}`);
      }
      await rename(tmpLink, dest);
    } catch (error) {
      await unlink(tmpLink).catch(() => {});
      throw error;
    }
  }

  await readFile(api.join(dest, 'SKILL.md'), 'utf8');
}

export async function cleanupDeprecatedLinksForSuccessor({
  successorName,
  skillsDir,
  layout,
  platform = process.platform,
} = {}) {
  const api = pathApiFor(platform);
  const removed = [];
  const conflicts = [];

  for (const [oldName, spec] of Object.entries(DEPRECATED_DISK_SKILLS)) {
    if (spec.successor !== successorName) continue;
    const oldPath = api.join(skillsDir, oldName);
    const check = await inspectDeprecatedSkillLink({ oldName, destPath: oldPath, layout, platform });
    if (check.state === 'not_installed') continue;
    if (check.state === 'conflict') {
      conflicts.push(oldPath);
      continue;
    }
    try {
      const recheck = await inspectDeprecatedSkillLink({ oldName, destPath: oldPath, layout, platform });
      if (recheck.state === 'managed_legacy') {
        await unlink(oldPath);
        removed.push(oldPath);
      } else if (recheck.state === 'conflict') {
        conflicts.push(oldPath);
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }

  return { removed, conflicts };
}

export async function listOwnedDeprecatedLinksInDir({
  successorName,
  skillsDir,
  layout,
  platform = process.platform,
} = {}) {
  const api = pathApiFor(platform);
  const owned = [];
  for (const [oldName, spec] of Object.entries(DEPRECATED_DISK_SKILLS)) {
    if (spec.successor !== successorName) continue;
    const oldPath = api.join(skillsDir, oldName);
    const check = await inspectDeprecatedSkillLink({ oldName, destPath: oldPath, layout, platform });
    if (check.state === 'managed_legacy') {
      owned.push(oldPath);
    }
  }
  return owned;
}

/**
 * Successor-first migration:
 * 1. Refuse if `destPath` is a foreign conflict (leaving legacy links intact).
 * 2. Ensure `destPath` points cleanly to `expectedSource` and `SKILL.md` is readable.
 * 3. Only then remove verified owned deprecated links pointing at old names.
 */
export async function ensureCanonicalSkillWithMigration({
  name,
  destPath,
  projectDir,
  layout = null,
  update = false,
  platform = process.platform,
} = {}) {
  const api = pathApiFor(platform);
  const resolvedLayout = layout || await detectInstallLayout(projectDir, { platform });
  const inspection = await inspectManagedSkillLink({ name, destPath, projectDir, layout: resolvedLayout, platform });

  if (inspection.state === 'conflict') {
    return {
      status: 'conflict',
      source: inspection.expectedSource,
      removedLegacy: [],
      legacyConflicts: [],
    };
  }

  const prevState = inspection.state;
  const source = inspection.expectedSource;
  if (prevState === 'not_installed' || prevState === 'outdated') {
    await writeManagedSymlink(source, destPath, { existingState: prevState, platform });
  }

  // Confirm successor SKILL.md is readable before cleaning up deprecated entries.
  await readFile(api.join(destPath, 'SKILL.md'), 'utf8');

  const cleanup = await cleanupDeprecatedLinksForSuccessor({
    successorName: name,
    skillsDir: api.dirname(destPath),
    layout: resolvedLayout,
    platform,
  });

  let status;
  if (prevState === 'managed' && cleanup.removed.length === 0) {
    status = 'unchanged';
  } else if (prevState === 'not_installed') {
    status = update ? 'updated' : 'installed';
  } else {
    status = 'updated';
  }

  return {
    status,
    source,
    removedLegacy: cleanup.removed,
    legacyConflicts: cleanup.conflicts,
  };
}
