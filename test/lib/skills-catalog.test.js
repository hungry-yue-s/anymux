import { afterEach, describe, expect, it } from 'vitest';
import { lstat, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CANONICAL_SKILLS,
  detectInstallLayout,
  ensureCanonicalSkillWithMigration,
  inspectDeprecatedSkillLink,
  inspectManagedSkillLink,
  isOwnedSkillLinkTarget,
  normalizeComparablePath,
  resolveUniqueSkillTargets,
} from '../../lib/skills/catalog.js';

const cleanup = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

async function makeTempDir(prefix = 'anymux-catalog-') {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function seedRelease(releaseDir, content = 'release skill') {
  for (const name of Object.keys(CANONICAL_SKILLS)) {
    const dir = join(releaseDir, CANONICAL_SKILLS[name].dir);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: test\n---\n${content}\n`);
  }
  await mkdir(join(releaseDir, 'bin'), { recursive: true });
  await writeFile(join(releaseDir, 'bin', 'anymux.mjs'), '// cli\n');
}

describe('lib/skills/catalog layout, ownership, and successor-first migration', () => {
  it('distinguishes active release-tree vs inactive release-tree and links through current/', async () => {
    const root = await makeTempDir();
    const relOld = join(root, 'releases', '210ebbb');
    const relNew = join(root, 'releases', 'd7ad0f2');
    await seedRelease(relOld, 'old release');
    await seedRelease(relNew, 'new release');
    await symlink(relNew, join(root, 'current'), 'dir');

    const activeLayout = await detectInstallLayout(relNew);
    expect(activeLayout.kind).toBe('release-tree');
    expect(activeLayout.isActiveCurrent).toBe(true);
    expect(activeLayout.allowAutoMigration).toBe(true);

    const staleLayout = await detectInstallLayout(relOld);
    expect(staleLayout.kind).toBe('release-tree');
    expect(staleLayout.isActiveCurrent).toBe(false);
    expect(staleLayout.allowAutoMigration).toBe(false);

    // Prepare agent home with old pinned canonical link + deprecated release links (including relative & pruned dangling)
    const home = await makeTempDir('agent-home-');
    const codexSkills = join(home, '.codex', 'skills');
    await mkdir(codexSkills, { recursive: true });
    await symlink(join(relOld, 'skills', 'anymux'), join(codexSkills, 'anymux'), 'dir');
    await symlink(join(root, 'releases', 'pruned999', 'skills', 'anymux-cli'), join(codexSkills, 'anymux-cli'), 'dir');

    // Before migration, pinned release/210ebbb canonical link is 'outdated', not 'conflict'
    const before = await inspectManagedSkillLink({
      name: 'anymux',
      destPath: join(codexSkills, 'anymux'),
      projectDir: relNew,
      layout: activeLayout,
    });
    expect(before.state).toBe('outdated');

    // Pruned historical release dangling symlink is still recognized as managed_legacy
    const legacyDangling = await inspectDeprecatedSkillLink({
      oldName: 'anymux-cli',
      destPath: join(codexSkills, 'anymux-cli'),
      layout: activeLayout,
    });
    expect(legacyDangling.state).toBe('managed_legacy');

    // Run migration -> upgrades canonical to current/skills/anymux AND removes legacy alias
    const res = await ensureCanonicalSkillWithMigration({
      name: 'anymux',
      destPath: join(codexSkills, 'anymux'),
      projectDir: relNew,
      layout: activeLayout,
      update: true,
    });
    expect(res.status).toBe('updated');
    expect(res.removedLegacy).toEqual([join(codexSkills, 'anymux-cli')]);
    expect(await readlink(join(codexSkills, 'anymux'))).toBe(join(root, 'current', 'skills', 'anymux'));
    await expect(lstat(join(codexSkills, 'anymux-cli'))).rejects.toMatchObject({ code: 'ENOENT' });

    const after = await inspectManagedSkillLink({
      name: 'anymux',
      destPath: join(codexSkills, 'anymux'),
      projectDir: relNew,
      layout: activeLayout,
    });
    expect(after.state).toBe('managed');
  });

  it('resolves relative readlink against dirname(dest), rejects inner symlink escape, and protects personal successor conflicts', async () => {
    const root = await makeTempDir();
    const relNew = join(root, 'releases', 'cur01');
    await seedRelease(relNew);
    await symlink(relNew, join(root, 'current'), 'dir');
    const layout = await detectInstallLayout(relNew);

    const home = await makeTempDir('home-');
    const skillsDir = join(home, '.codex', 'skills');
    await mkdir(skillsDir, { recursive: true });

    // Unknown dangling symlink outside installRoot must be 'conflict'
    const unknownBroken = join(skillsDir, 'anymux-orchestration');
    await symlink('/nonexistent/external/anymux-orchestration', unknownBroken, 'dir');
    expect((await inspectDeprecatedSkillLink({ oldName: 'anymux-orchestration', destPath: unknownBroken, layout })).state).toBe('conflict');

    // Personal successor directory + owned legacy alias: successor conflict preserves legacy alias untouched!
    const personalAnymux = join(skillsDir, 'anymux');
    await mkdir(personalAnymux, { recursive: true });
    await writeFile(join(personalAnymux, 'SKILL.md'), 'user custom skill');

    const ownedLegacy = join(skillsDir, 'anymux-cli');
    await mkdir(join(relNew, 'skills', 'anymux-cli'), { recursive: true });
    // Relative symlink pointing into relNew/skills/anymux-cli
    const relTarget = join('..', '..', '..', '..', '..', root.replace(/^\//, ''), 'releases', 'cur01', 'skills', 'anymux-cli');
    // Use standard relative path calculation from skillsDir
    const pathMod = await import('node:path');
    await symlink(pathMod.relative(skillsDir, join(relNew, 'skills', 'anymux-cli')), ownedLegacy, 'dir');
    expect((await inspectDeprecatedSkillLink({ oldName: 'anymux-cli', destPath: ownedLegacy, layout })).state).toBe('managed_legacy');

    const blocked = await ensureCanonicalSkillWithMigration({
      name: 'anymux',
      destPath: personalAnymux,
      projectDir: relNew,
      layout,
      update: true,
    });
    expect(blocked.status).toBe('conflict');
    expect(blocked.removedLegacy).toEqual([]);
    expect((await lstat(ownedLegacy)).isSymbolicLink()).toBe(true);
    expect(await readFile(join(personalAnymux, 'SKILL.md'), 'utf8')).toBe('user custom skill');

    // Inner symlink escape out of installRoot must NOT pass ownership check
    const escapedDir = join(root, 'releases', 'escaped', 'skills');
    const outsideDir = await makeTempDir('outside-');
    await mkdir(escapedDir, { recursive: true });
    await symlink(outsideDir, join(escapedDir, 'anymux'), 'dir');
    expect(await isOwnedSkillLinkTarget(join(escapedDir, 'anymux'), ['skills/anymux'], layout)).toBe(false);
  });

  it('recognizes desktop-runtime layout, deduplicates physical target dirs, and normalizes Windows paths', async () => {
    const rtRoot = await makeTempDir();
    const v1App = join(rtRoot, 'runtime', 'desktop-arm64-v1', 'app');
    const v2App = join(rtRoot, 'runtime', 'desktop-arm64-v2', 'app');
    await seedRelease(v1App, 'v1');
    await seedRelease(v2App, 'v2');

    const layoutV2 = await detectInstallLayout(v2App);
    expect(layoutV2.kind).toBe('desktop-runtime');
    expect(await isOwnedSkillLinkTarget(join(v1App, 'skills', 'anymux'), ['skills/anymux'], layoutV2)).toBe(true);
    expect(await isOwnedSkillLinkTarget('/arbitrary/other/app/skills/anymux', ['skills/anymux'], layoutV2)).toBe(false);

    // Physical dir deduplication when env overrides point two targets to same directory
    const dedup = resolveUniqueSkillTargets(['universal', 'codex', 'gemini'], {
      userHome: '/tmp/u',
      env: { CODEX_HOME: '/tmp/u/.agents' },
    });
    expect(dedup.map((d) => d.target)).toEqual(['universal', 'gemini']);

    // Windows junction path normalization (\\?\ prefix + drive-letter case)
    expect(normalizeComparablePath('\\\\?\\C:\\Users\\Alice\\.codex\\skills\\anymux/', 'win32'))
      .toBe('c:\\users\\alice\\.codex\\skills\\anymux');
  });
});
