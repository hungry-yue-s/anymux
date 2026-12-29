import { afterEach, describe, expect, it } from 'vitest';
import { lstat, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  filterCapabilityBlocks,
  getBundledSkill,
  installBundledSkills,
  listBundledSkills,
  parseFrontmatter,
} from '../../lib/cli/skills.js';
import { ManagedResources } from '../../lib/managed-resources.js';
import { REPO_ROOT, repoPath } from '../../lib/paths.js';

const cleanup = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

async function makeTempDir(prefix = 'anymux-skills-') {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

describe('bundled skills registry and capability gating', () => {
  it('parses frontmatter and lists all bundled skills including anymux-cli references', async () => {
    const parsed = parseFrontmatter('---\nname: demo\ndescription: hello\n---\n\n# Body\n');
    expect(parsed.frontmatter).toEqual({ name: 'demo', description: 'hello' });
    expect(parsed.body.trim()).toBe('# Body');

    const topics = await listBundledSkills();
    expect(topics.map((t) => t.name)).toEqual([
      'anymux',
      'anymux-view',
    ]);

    const anymuxTopic = topics.find((t) => t.name === 'anymux');
    expect(anymuxTopic.hasGuide).toBe(true);
    expect(anymuxTopic.references).toEqual([
      'automations',
      'browser',
      'orchestration',
      'panel-admin',
      'remote-servers',
      'rich-panes',
      'sessions',
      'tmux-mcp',
      'worktrees',
    ]);

    const orch = await getBundledSkill({ name: 'anymux', reference: 'orchestration' });
    expect(orch.mode).toBe('reference');
    expect(orch.data.markdown).toContain('anymux worker start'.replace('anymux', 'ANYMUX'));

    const viewTopic = topics.find((t) => t.name === 'anymux-view');
    expect(viewTopic.hasGuide).toBe(true);
    expect(viewTopic.references).toEqual(['diagrams', 'docs', 'explainer', 'markdown']);

    const viewGuide = await getBundledSkill({ name: 'anymux-view', verified: true, enabledCapabilities: new Set(['markdown']) });
    expect(viewGuide.mode).toBe('guide');
    expect(viewGuide.data.markdown).toContain('Tier 1');
    expect(viewGuide.data.markdown).toContain('Tier 2');
    expect(viewGuide.data.markdown).toContain('viz build');
    expect(viewGuide.data.markdown).toContain('anymux-view --reference markdown');

    const viewGuideNoMd = await getBundledSkill({ name: 'anymux-view', verified: true, enabledCapabilities: new Set() });
    expect(viewGuideNoMd.data.markdown).not.toContain('anymux-view --reference markdown');

    const mdRef = await getBundledSkill({ name: 'anymux-view', reference: 'markdown' });
    expect(mdRef.mode).toBe('reference');
    expect(mdRef.data.reference).toBe('markdown');
    expect(mdRef.data.markdown).toContain('[!warning]');
    expect(mdRef.data.markdown).toContain('beautiful-mermaid');
    expect(mdRef.data.markdown).toContain('```mermaid');

    const diagRef = await getBundledSkill({ name: 'anymux-view', reference: 'diagrams' });
    expect(diagRef.mode).toBe('reference');
    expect(diagRef.data.markdown).toContain('architecture');
    expect(diagRef.data.markdown).toContain('GitNexus');

    const expRef = await getBundledSkill({ name: 'anymux-view', reference: 'explainer' });
    expect(expRef.mode).toBe('reference');
    expect(expRef.data.markdown).toContain('anymux-presentation');
    expect(expRef.data.markdown).toContain('PanelPresentation');
  });

  it('filters plugin-capability blocks when host capabilities are verified', async () => {
    const sample = [
      'Header',
      '',
      '<!-- plugin-capability: browser -->',
      'Browser docs',
      '<!-- /plugin-capability -->',
      '',
      '<!-- plugin-capability: worktrees -->',
      'Worktree docs',
      '<!-- /plugin-capability -->',
    ].join('\n');

    expect(filterCapabilityBlocks(sample, new Set(['worktrees']))).toBe('Header\n\nWorktree docs\n');
    expect(filterCapabilityBlocks(sample, null)).toBe('Header\n\nBrowser docs\n\nWorktree docs\n');

    const allEnabled = new Set(['orchestration', 'worktrees', 'browser', 'automations', 'session-vault', 'servers', 'panel-plugins', 'managed-resources']);
    const refsAll = await getBundledSkill({
      name: 'anymux',
      listReferences: true,
      enabledCapabilities: allEnabled,
      verified: true,
    });
    expect(refsAll.warnings).toEqual([]);
    expect(refsAll.data.references).toHaveLength(9);

    // Node without Hub-only plugins (workbench/servers) still keeps rich-panes, remote-servers, tmux-mcp, and panel-admin readable
    const limited = new Set(['worktrees']);
    const refsLimited = await getBundledSkill({
      name: 'anymux',
      listReferences: true,
      enabledCapabilities: limited,
      verified: true,
    });
    expect(refsLimited.data.references).toEqual(['panel-admin', 'remote-servers', 'rich-panes', 'tmux-mcp', 'worktrees']);

    const remoteRef = await getBundledSkill({
      name: 'anymux',
      reference: 'remote-servers',
      enabledCapabilities: limited,
      verified: true,
    });
    expect(remoteRef.data.markdown).toContain('ANYMUX_AUTH_TOKEN');
    expect(remoteRef.data.markdown).not.toContain('Hub Registry Discovery');

    await expect(getBundledSkill({
      name: 'anymux',
      reference: 'references/browser.md',
      enabledCapabilities: limited,
      verified: true,
    })).rejects.toMatchObject({ code: 'reference_unavailable' });

    const wtRef = await getBundledSkill({
      name: 'anymux',
      reference: 'references/worktrees.md',
      enabledCapabilities: limited,
      verified: true,
    });
    expect(wtRef.data.reference).toBe('worktrees');
    expect(wtRef.data.markdown).toContain('ANYMUX worktree list');

    const fullLimited = await getBundledSkill({
      name: 'anymux',
      full: true,
      enabledCapabilities: limited,
      verified: true,
    });
    expect(fullLimited.data.markdown).toContain('<!-- bundled-reference: references/worktrees.md -->');
    expect(fullLimited.data.markdown).not.toContain('references/browser.md');

    const guideWithMarkdown = await getBundledSkill({
      name: 'anymux',
      enabledCapabilities: new Set(['markdown']),
      verified: true,
    });
    expect(guideWithMarkdown.data.markdown).toContain('anymux-view --reference markdown');

    const guideWithoutMarkdown = await getBundledSkill({
      name: 'anymux',
      enabledCapabilities: limited,
      verified: true,
    });
    expect(guideWithoutMarkdown.data.markdown).not.toContain('anymux-view --reference markdown');
    expect(guideWithoutMarkdown.data.markdown).not.toContain('<!-- plugin-capability:');
  });

  it('keeps gated content and emits host_capabilities_unverified when panel is offline, and preserves transitional aliases', async () => {
    const res = await getBundledSkill({
      name: 'anymux',
      enabledCapabilities: null,
      verified: false,
    });
    expect(res.warnings).toEqual(['host_capabilities_unverified']);
    expect(res.data.markdown).toContain('ANYMUX worker start');
    expect(res.data.markdown).not.toContain('<!-- plugin-capability:');

    // Transitional aliases forward with warnings while preserving --reference / --references / --full
    const aliasCli = await getBundledSkill({ name: 'anymux-cli', verified: true, enabledCapabilities: new Set() });
    expect(aliasCli.mode).toBe('guide');
    expect(aliasCli.warnings).toContain('skill_alias_deprecated:anymux-cli->anymux');

    const aliasOrchDisabled = await getBundledSkill({ name: 'anymux-orchestration', verified: true, enabledCapabilities: new Set() });
    expect(aliasOrchDisabled.mode).toBe('reference');
    expect(aliasOrchDisabled.warnings).toContain('skill_alias_deprecated:anymux-orchestration->anymux');
    expect(aliasOrchDisabled.warnings).toContain('host_capability_disabled:orchestration');

    const aliasDocs = await getBundledSkill({ name: 'agent-docs', verified: true, enabledCapabilities: new Set(['markdown']) });
    expect(aliasDocs.mode).toBe('guide');
    expect(aliasDocs.data.name).toBe('anymux-view');
    expect(aliasDocs.warnings).toContain('skill_alias_deprecated:agent-docs->anymux-view');

    const aliasDocsHtml = await getBundledSkill({ name: 'agent-docs', reference: 'html-theme', verified: true, enabledCapabilities: new Set() });
    expect(aliasDocsHtml.mode).toBe('reference');
    expect(aliasDocsHtml.data.name).toBe('anymux-view');
    expect(aliasDocsHtml.data.reference).toBe('explainer');
    expect(aliasDocsHtml.data.markdown).toContain('--pp-bg');
    expect(aliasDocsHtml.warnings).toContain('skill_alias_deprecated:agent-docs->anymux-view');
    expect(aliasDocsHtml.warnings).toContain('reference_alias_deprecated:html-theme->explainer');

    const aliasDocsMd = await getBundledSkill({ name: 'agent-docs', reference: 'markdown-syntax', verified: true, enabledCapabilities: new Set() });
    expect(aliasDocsMd.mode).toBe('reference');
    expect(aliasDocsMd.data.reference).toBe('markdown');
    expect(aliasDocsMd.data.markdown).toContain('[!warning]');
    expect(aliasDocsMd.warnings).toContain('reference_alias_deprecated:markdown-syntax->markdown');

    const aliasPres = await getBundledSkill({ name: 'anymux-presentation', verified: true, enabledCapabilities: new Set() });
    expect(aliasPres.mode).toBe('reference');
    expect(aliasPres.data.name).toBe('anymux-view');
    expect(aliasPres.data.reference).toBe('explainer');
    expect(aliasPres.data.markdown).toContain('--pp-bg');
    expect(aliasPres.warnings).toContain('skill_alias_deprecated:anymux-presentation->anymux-view');

    const aliasExplicitRef = await getBundledSkill({ name: 'anymux-cli', reference: 'worktrees', verified: true, enabledCapabilities: new Set(['worktrees']) });
    expect(aliasExplicitRef.data.reference).toBe('worktrees');
  });

  it('validates mutually exclusive options, unknown skills, and unknown references', async () => {
    await expect(getBundledSkill({ name: 'anymux', full: true, reference: 'worktrees' }))
      .rejects.toMatchObject({ code: 'invalid_argument', exitCode: 2 });
    await expect(getBundledSkill({ name: 'anymux', listReferences: true, full: true }))
      .rejects.toMatchObject({ code: 'invalid_argument', exitCode: 2 });
    await expect(getBundledSkill({ name: 'no-such-skill' }))
      .rejects.toMatchObject({ code: 'skill_not_found', exitCode: 2 });
    await expect(getBundledSkill({ name: 'anymux', reference: 'missing' }))
      .rejects.toMatchObject({ code: 'reference_not_found', exitCode: 2 });
  });
});

describe('conflict-safe skill installation and ManagedResources registration', () => {
  it('installs canonical skills, migrates deprecated symlinks successor-first, protects conflicts, and rejects deprecated install names', async () => {
    const home = await makeTempDir('anymux-skill-home-');

    const first = await installBundledSkills({
      names: ['anymux'],
      agents: 'universal,codex,claude,gemini',
      userHome: home,
    });
    expect(first.targets).toEqual(['universal', 'codex', 'claude', 'gemini']);
    expect(first.results.every((r) => r.status === 'installed')).toBe(true);
    expect(await readlink(join(home, '.agents', 'skills', 'anymux'))).toBe(repoPath('skills', 'anymux'));
    expect(await readlink(join(home, '.gemini', 'skills', 'anymux'))).toBe(repoPath('skills', 'anymux'));

    // Conflict protection: personal directory on anymux-view is never overwritten,
    // and its owned deprecated aliases (agent-docs, anymux-presentation) stay intact until successor succeeds.
    const personalView = join(home, '.codex', 'skills', 'anymux-view');
    await mkdir(personalView, { recursive: true });
    await writeFile(join(personalView, 'SKILL.md'), 'personal view skill');

    const ownedLegacyDocsCodex = join(home, '.codex', 'skills', 'agent-docs');
    await symlink(repoPath('skills', 'agent-docs'), ownedLegacyDocsCodex, 'dir');
    const ownedLegacyPres = join(home, '.codex', 'skills', 'anymux-presentation');
    await symlink(repoPath('skills', 'anymux-presentation'), ownedLegacyPres, 'dir');

    // Owned deprecated aliases under claude get cleaned after ensuring canonical links
    const ownedLegacyCli = join(home, '.claude', 'skills', 'anymux-cli');
    await symlink(repoPath('skills', 'anymux-cli'), ownedLegacyCli, 'dir');
    const ownedLegacyDocsClaude = join(home, '.claude', 'skills', 'agent-docs');
    await symlink(repoPath('skills', 'agent-docs'), ownedLegacyDocsClaude, 'dir');

    const second = await installBundledSkills({
      agents: 'all',
      update: true,
      userHome: home,
    });
    const conflictEntry = second.results.find((r) => r.name === 'anymux-view' && r.target === 'codex');
    expect(conflictEntry.status).toBe('conflict');
    expect(second.warnings.some((w) => w.includes('conflict:codex:anymux-view'))).toBe(true);
    expect(await readFile(join(personalView, 'SKILL.md'), 'utf8')).toBe('personal view skill');
    // Conflict on anymux-view must preserve legacy agent-docs and anymux-presentation untouched
    expect((await lstat(ownedLegacyDocsCodex)).isSymbolicLink()).toBe(true);
    expect((await lstat(ownedLegacyPres)).isSymbolicLink()).toBe(true);

    const updatedClaude = second.results.find((r) => r.name === 'anymux' && r.target === 'claude');
    expect(updatedClaude.status).toBe('updated');
    expect(updatedClaude.removedLegacy).toEqual([ownedLegacyCli]);
    await expect(lstat(ownedLegacyCli)).rejects.toMatchObject({ code: 'ENOENT' });

    const migratedViewClaude = second.results.find((r) => r.name === 'anymux-view' && r.target === 'claude');
    expect(migratedViewClaude.status).toBe('updated');
    expect(migratedViewClaude.removedLegacy).toEqual([ownedLegacyDocsClaude]);
    expect(await readlink(join(home, '.claude', 'skills', 'anymux-view'))).toBe(repoPath('skills', 'anymux-view'));
    await expect(lstat(ownedLegacyDocsClaude)).rejects.toMatchObject({ code: 'ENOENT' });

    const unchangedUniversal = second.results.find((r) => r.name === 'anymux' && r.target === 'universal');
    expect(unchangedUniversal.status).toBe('unchanged');

    // Deprecated skill names are rejected on install/update with actionable replacement hint
    await expect(installBundledSkills({ names: ['anymux-cli'], userHome: home }))
      .rejects.toMatchObject({ code: 'skill_deprecated', exitCode: 2 });
    await expect(installBundledSkills({ names: ['agent-docs'], userHome: home }))
      .rejects.toMatchObject({ code: 'skill_deprecated', exitCode: 2, data: { name: 'agent-docs', successor: 'anymux-view' } });
  });

  it('registers 2 canonical skills across all 6 targets and 4 instruction targets in ManagedResources', async () => {
    const home = await makeTempDir('anymux-mr-');
    const resources = new ManagedResources({
      userHome: home,
      configDir: join(home, 'config'),
      projectDir: REPO_ROOT,
    });
    await resources.load();
    await resources.changeSkill('anymux', 'universal', true);
    const status = await resources.status();
    const anymuxSkills = status.skills.filter((s) => s.name === 'anymux');
    expect(anymuxSkills).toHaveLength(6);
    expect(anymuxSkills.find((s) => s.target === 'universal').status).toBe('managed');
    expect((await lstat(resources.skillPath('anymux', 'universal'))).isSymbolicLink()).toBe(true);
    expect(status.instructions.map((i) => i.target)).toEqual(['codex', 'claude', 'qoder', 'dsh']);
  });
});
