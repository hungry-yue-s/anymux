/**
 * Version-matched skill guide registry, plugin-capability gating, transitional alias resolution,
 * and successor-first conflict-safe installer.
 */

import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import YAML from 'yaml';
import { repoPath } from '../paths.js';
import { CliError } from './errors.js';
import {
  CANONICAL_SKILLS,
  DEPRECATED_DISK_SKILLS,
  DEPRECATED_SKILL_ALIASES,
  SKILL_TARGETS,
  detectInstallLayout,
  ensureCanonicalSkillWithMigration,
  resolveTargetHome,
  resolveUniqueSkillTargets,
} from '../skills/catalog.js';

export const BUNDLED_SKILLS = CANONICAL_SKILLS;
export const CLI_SKILL_TARGETS = SKILL_TARGETS;

export const DEPRECATED_REFERENCE_ALIASES = Object.freeze({
  'anymux-view': Object.freeze({
    'html-theme': 'explainer',
    'markdown-syntax': 'markdown',
  }),
});

const CAPABILITY_BLOCK_RE = /<!--\s*plugin-capability:\s*([a-z0-9-]+)\s*-->\r?\n+([\s\S]*?)\r?\n+<!--\s*\/plugin-capability\s*-->(\r?\n*)/g;

/**
 * Splits optional YAML frontmatter from a Markdown document.
 */
export function parseFrontmatter(markdown) {
  const text = String(markdown || '').replace(/\r\n/g, '\n');
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!match) return { frontmatter: {}, body: text };
  let parsed = {};
  try {
    const loaded = YAML.parse(match[1]);
    if (loaded && typeof loaded === 'object' && !Array.isArray(loaded)) parsed = loaded;
  } catch {
    parsed = {};
  }
  return { frontmatter: parsed, body: match[2] };
}

export function hasCapabilityBlocks(markdown) {
  return /<!--\s*plugin-capability:\s*[a-z0-9-]+\s*-->/.test(String(markdown || ''));
}

/**
 * Filters `<!-- plugin-capability: <id> -->` blocks.
 * When `enabledSet` is null (host offline/unverified), strips markers while keeping body text.
 */
export function filterCapabilityBlocks(markdown, enabledSet) {
  const text = String(markdown || '').replace(/\r\n/g, '\n');
  if (!hasCapabilityBlocks(text)) return text;
  const filtered = text.replace(CAPABILITY_BLOCK_RE, (_full, cap, body, tail) => {
    if (enabledSet === null || enabledSet === undefined) {
      return `${body}${tail}`;
    }
    return enabledSet.has(cap) ? `${body}${tail}` : '';
  });
  return filtered.replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

export async function resolveEnabledCapabilities({ client = null } = {}) {
  if (!client || typeof client.requestJson !== 'function') {
    return { enabled: null, verified: false, plugins: null };
  }
  try {
    const info = await client.requestJson('GET', '/api/node/info', null, { timeoutMs: 2000 });
    if (Array.isArray(info?.plugins)) {
      return { enabled: new Set(info.plugins), verified: true, plugins: info.plugins };
    }
  } catch {
    // Offline or older node: fail gracefully to unverified mode for docs reading.
  }
  return { enabled: null, verified: false, plugins: null };
}

async function readOptional(path) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

async function loadReferences(skill, projectDir) {
  if (!skill.referencesDir) return [];
  const dir = join(projectDir, skill.dir, skill.referencesDir);
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const refs = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const name = entry.name.slice(0, -3);
    const markdown = await readFile(join(dir, entry.name), 'utf8');
    refs.push({ name, markdown });
  }
  refs.sort((a, b) => a.name.localeCompare(b.name));
  return refs;
}

export async function listBundledSkills({ projectDir = repoPath() } = {}) {
  const topics = [];
  for (const [name, skill] of Object.entries(CANONICAL_SKILLS)) {
    const raw = await readOptional(join(projectDir, skill.dir, skill.stubFile));
    if (raw === null) continue;
    const { frontmatter } = parseFrontmatter(raw);
    const refs = await loadReferences(skill, projectDir);
    topics.push({
      name,
      description: typeof frontmatter.description === 'string' ? frontmatter.description.trim() : '',
      hasGuide: Boolean(skill.guideFile),
      references: refs.map((r) => r.name),
    });
  }
  return topics;
}

function normalizeReferenceName(requested) {
  return String(requested || '')
    .trim()
    .replace(/^references\//, '')
    .replace(/\.md$/i, '');
}

function buildCompatibilityFallbackMarkdown(aliasSpec, selector) {
  return [
    `# ${aliasSpec.fallbackTitle || `${aliasSpec.canonical} (${selector})`}`,
    '',
    `This compatibility reference belongs to \`${aliasSpec.canonical}\` (\`--reference ${selector}\`), which requires the \`${aliasSpec.fallbackRequirement}\` plugin to be active on the target server.`,
    '',
    'Enable that plugin in Settings -> 管理中心 (or inspect offline / another `--server <id>`) to view full reference instructions.',
    '',
  ].join('\n');
}

export async function getBundledSkill({
  name,
  reference = null,
  listReferences = false,
  full = false,
  projectDir = repoPath(),
  enabledCapabilities = null,
  verified = false,
} = {}) {
  if (listReferences && full) {
    throw new CliError('invalid_argument', 'Use either --references or --full, not both.', { exitCode: 2 });
  }
  if (listReferences && reference !== null) {
    throw new CliError('invalid_argument', 'Use either --references or --reference, not both.', { exitCode: 2 });
  }
  if (full && reference !== null) {
    throw new CliError('invalid_argument', 'Use either --full or --reference, not both.', { exitCode: 2 });
  }

  let canonicalName = name;
  let aliasSpec = null;
  const warnings = [];
  if (!canonicalName || !Object.hasOwn(CANONICAL_SKILLS, canonicalName)) {
    if (canonicalName && Object.hasOwn(DEPRECATED_SKILL_ALIASES, canonicalName)) {
      aliasSpec = DEPRECATED_SKILL_ALIASES[canonicalName];
      warnings.push(`skill_alias_deprecated:${canonicalName}->${aliasSpec.canonical}`);
      canonicalName = aliasSpec.canonical;
    } else {
      throw new CliError('skill_not_found', `Unknown skill "${name || ''}".`, {
        data: { name: name || null },
        nextSteps: ['Run `anymux skills list --json` to see available skills.'],
        exitCode: 2,
      });
    }
  }

  const effectiveReference = reference !== null
    ? reference
    : ((!listReferences && !full && aliasSpec?.defaultReference) ? aliasSpec.defaultReference : null);

  const skill = CANONICAL_SKILLS[canonicalName];
  const guidePath = join(projectDir, skill.dir, skill.guideFile || skill.stubFile);
  const rawGuide = await readOptional(guidePath);
  if (rawGuide === null) {
    throw new CliError('skill_not_found', `Skill guide file missing for "${canonicalName}".`, { exitCode: 1 });
  }

  const rawRefs = await loadReferences(skill, projectDir);
  const gatedRefs = rawRefs
    .map((ref) => ({ name: ref.name, markdown: filterCapabilityBlocks(ref.markdown, enabledCapabilities) }))
    .filter((ref) => ref.markdown.trim().length > 0);
  if (!verified && (hasCapabilityBlocks(rawGuide) || rawRefs.some((r) => hasCapabilityBlocks(r.markdown)))) {
    warnings.push('host_capabilities_unverified');
  }

  if (listReferences) {
    if (!skill.referencesDir) {
      throw new CliError('invalid_argument', `Skill "${canonicalName}" has no bundled references.`, { exitCode: 2 });
    }
    return {
      mode: 'references',
      data: { name: canonicalName, references: gatedRefs.map((r) => r.name) },
      warnings,
    };
  }

  if (effectiveReference !== null) {
    if (!skill.referencesDir) {
      throw new CliError('invalid_argument', `Skill "${canonicalName}" has no bundled references.`, { exitCode: 2 });
    }
    let selector = normalizeReferenceName(effectiveReference);
    if (!selector) {
      throw new CliError('invalid_argument', 'Missing required --reference value.', { exitCode: 2 });
    }
    const refAliases = DEPRECATED_REFERENCE_ALIASES[canonicalName];
    if (refAliases && Object.hasOwn(refAliases, selector)) {
      const targetRef = refAliases[selector];
      warnings.push(`reference_alias_deprecated:${selector}->${targetRef}`);
      selector = targetRef;
    }
    const rawMatch = rawRefs.find((r) => r.name === selector);
    if (!rawMatch) {
      const available = gatedRefs.map((r) => r.name).join(', ');
      throw new CliError(
        'reference_not_found',
        `Unknown reference "${effectiveReference}" for ${canonicalName}.${available ? ` Available: ${available}` : ''}`,
        {
          data: { name: canonicalName, reference: effectiveReference, available: gatedRefs.map((r) => r.name) },
          nextSteps: [`Run \`anymux skills get ${canonicalName} --references\` to list available references.`],
          exitCode: 2,
        },
      );
    }
    const filtered = gatedRefs.find((r) => r.name === selector);
    if (!filtered) {
      if (aliasSpec?.allowUngatedFallback && reference === null) {
        warnings.push(`host_capability_disabled:${selector}`);
        return {
          mode: 'reference',
          data: {
            name: canonicalName,
            reference: selector,
            markdown: buildCompatibilityFallbackMarkdown(aliasSpec, selector),
          },
          warnings,
        };
      }
      throw new CliError(
        'reference_unavailable',
        `Reference "${effectiveReference}" for ${canonicalName} is unavailable because its plugin is not enabled on the target host.`,
        {
          data: { name: canonicalName, reference: selector },
          nextSteps: ['Enable the corresponding plugin in Settings -> 管理中心, or inspect with `--server`.'],
          exitCode: 1,
        },
      );
    }
    return {
      mode: 'reference',
      data: { name: canonicalName, reference: filtered.name, markdown: filtered.markdown },
      warnings,
    };
  }

  const mainMarkdown = filterCapabilityBlocks(rawGuide, enabledCapabilities);
  let markdown = mainMarkdown;
  if (full && gatedRefs.length > 0) {
    const docs = gatedRefs
      .map((ref) => `\n<!-- bundled-reference: references/${ref.name}.md -->\n\n${ref.markdown.trimEnd()}\n`)
      .join('');
    markdown = `${mainMarkdown.trimEnd()}\n\n---\n\n# Bundled references\n${docs}`;
  }

  return {
    mode: 'guide',
    data: { name: canonicalName, full: Boolean(full), markdown },
    warnings,
  };
}

function resolveInstallTargets(agentsArg, userHome, env, platform) {
  if (agentsArg == null || String(agentsArg).trim() === '') {
    const detected = Object.keys(SKILL_TARGETS).filter((t) => {
      const home = resolveTargetHome(t, { userHome, env, platform });
      return Boolean(home && existsSync(home));
    });
    return detected.length ? detected : ['universal'];
  }
  const raw = String(agentsArg).trim();
  if (raw === 'all') return Object.keys(SKILL_TARGETS);
  const items = raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!items.length) {
    throw new CliError('invalid_argument', 'Missing required --agent value.', { exitCode: 2 });
  }
  const unique = [];
  for (const item of items) {
    if (!Object.hasOwn(SKILL_TARGETS, item)) {
      throw new CliError('invalid_argument', `Unknown skill target "${item}".`, {
        data: { target: item, allowed: [...Object.keys(SKILL_TARGETS), 'all'] },
        nextSteps: [`Valid --agent values: ${Object.keys(SKILL_TARGETS).join(', ')}, all`],
        exitCode: 2,
      });
    }
    if (!unique.includes(item)) unique.push(item);
  }
  return unique;
}

export async function installBundledSkills({
  names = null,
  agents = null,
  update = false,
  projectDir = repoPath(),
  userHome = homedir(),
  env = process.env,
  platform = process.platform,
} = {}) {
  const selectedNames = Array.isArray(names) && names.length ? names : Object.keys(CANONICAL_SKILLS);
  for (const name of selectedNames) {
    if (Object.hasOwn(CANONICAL_SKILLS, name)) continue;
    const successor = DEPRECATED_SKILL_ALIASES[name]?.canonical || DEPRECATED_DISK_SKILLS[name]?.successor || null;
    if (successor) {
      throw new CliError(
        'skill_deprecated',
        `Skill "${name}" has been consolidated into "${successor}".`,
        {
          data: { name, successor },
          nextSteps: [`Run \`anymux skills ${update ? 'update' : 'install'} ${successor}\` (legacy links are migrated automatically).`],
          exitCode: 2,
        },
      );
    }
    throw new CliError('skill_not_found', `Unknown skill "${name}".`, {
      data: { name },
      nextSteps: ['Run `anymux skills list --json` to see available skills.'],
      exitCode: 2,
    });
  }

  const targetKeys = resolveInstallTargets(agents, userHome, env, platform);
  const uniqueTargets = resolveUniqueSkillTargets(targetKeys, { userHome, env, platform });
  const layout = await detectInstallLayout(projectDir, { platform });
  const results = [];
  const warnings = [];

  for (const name of selectedNames) {
    for (const { target, skillsDir } of uniqueTargets) {
      const dest = join(skillsDir, name);
      const outcome = await ensureCanonicalSkillWithMigration({
        name,
        destPath: dest,
        projectDir,
        layout,
        update,
        platform,
      });

      if (outcome.status === 'conflict') {
        warnings.push(`conflict:${target}:${name}:${dest}`);
      }
      for (const conflictPath of outcome.legacyConflicts || []) {
        warnings.push(`legacy_conflict:${target}:${conflictPath}`);
      }

      results.push({
        name,
        target,
        path: dest,
        status: outcome.status,
        ...(outcome.removedLegacy?.length ? { removedLegacy: outcome.removedLegacy } : {}),
        ...(outcome.legacyConflicts?.length ? { legacyConflicts: outcome.legacyConflicts } : {}),
      });
    }
  }

  return {
    action: update ? 'update' : 'install',
    targets: uniqueTargets.map((t) => t.target),
    results,
    warnings,
  };
}
