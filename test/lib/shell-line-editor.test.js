import { afterEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import express from 'express';
import request from 'supertest';

import {
  LINE_EDITOR_BEGIN,
  LINE_EDITOR_END,
  SHELL_LINE_EDITOR_TARGETS,
  ShellLineEditorManager,
  quoteFish,
  quoteZsh,
} from '../../lib/shell-line-editor.js';
import { ManagedResources } from '../../lib/managed-resources.js';
import { createManagedResourcesRouter } from '../../lib/api/managed-resources.js';
import { SessionProtection } from '../../lib/session-protection/service.js';
import { createSessionProtectionRouter } from '../../lib/api/session-protection.js';

const execFileAsync = promisify(execFile);

const dirs = [];
afterEach(async () => {
  for (const dir of dirs.splice(0).reverse()) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function makeTemp(prefix = 'anymux-line-editor-') {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function createFakeProject(root, { zshContent = '# zsh script\n', fishContent = '# fish script\n' } = {}) {
  const scriptsDir = join(root, 'scripts');
  await mkdir(scriptsDir, { recursive: true });
  if (zshContent !== null) await writeFile(join(scriptsDir, 'anymux-line-editor.zsh'), zshContent, 'utf8');
  if (fishContent !== null) await writeFile(join(scriptsDir, 'anymux-line-editor.fish'), fishContent, 'utf8');
  return root;
}

async function createFakeBinDir(root, bins = ['zsh', 'fish']) {
  const binDir = join(root, 'bin');
  await mkdir(binDir, { recursive: true });
  for (const name of bins) {
    const file = join(binDir, name);
    await writeFile(file, '#!/bin/sh\nexit 0\n', 'utf8');
    await chmod(file, 0o755);
  }
  return binDir;
}

function fakeExecVersions(versions = { zsh: 'zsh 5.9 (arm64-apple-darwin25.0)', fish: 'fish, version 4.8.1' }) {
  return async (file, args) => {
    const name = file.split('/').pop();
    if (args?.[0] === '--version' && Object.hasOwn(versions, name)) {
      const value = versions[name];
      if (value instanceof Error) throw value;
      return { stdout: `${value}\n`, stderr: '' };
    }
    throw new Error(`unexpected exec: ${file} ${JSON.stringify(args)}`);
  };
}

describe('ShellLineEditorManager quoting & validation', () => {
  it('exports expected constants and targets', () => {
    expect(SHELL_LINE_EDITOR_TARGETS).toEqual(['zsh', 'fish']);
    expect(LINE_EDITOR_BEGIN).toBe('# >>> anymux line-editor >>>');
    expect(LINE_EDITOR_END).toBe('# <<< anymux line-editor <<<');
  });

  it('rejects paths containing NUL, CR, or LF', () => {
    for (const bad of ['/tmp/a\0b', '/tmp/a\nb', '/tmp/a\rb']) {
      expect(() => quoteZsh(bad)).toThrow();
      expect(() => quoteFish(bad)).toThrow();
    }
  });

  it('produces injection-safe snippets for paths with spaces and shell metacharacters', async () => {
    const base = await makeTemp('line-editor-quote-');
    const trickyPath = "/Users/alice/Library/Application Support/Anymux/o'brien/$(touch pwn)/`id`/a\\b;echo hi/scripts/anymux-line-editor";
    const zshQuoted = quoteZsh(`${trickyPath}.zsh`);
    const fishQuoted = quoteFish(`${trickyPath}.fish`);

    const zshSnippet = `[[ -n \${TMUX_PANE-} && -r ${zshQuoted} ]] && source ${zshQuoted}`;
    const fishSnippet = `status is-interactive; and set -q TMUX_PANE; and test -r ${fishQuoted}; and source ${fishQuoted}`;

    if (existsSync('/bin/zsh')) {
      const zshFile = join(base, 'check.zsh');
      await writeFile(zshFile, `${zshSnippet}\n`, 'utf8');
      await execFileAsync('/bin/zsh', ['-n', zshFile]);
      const { stdout } = await execFileAsync('/bin/zsh', ['-fc', `printf '%s' ${zshQuoted}`]);
      expect(stdout).toBe(`${trickyPath}.zsh`);
    }

    const fishBin = ['/opt/homebrew/bin/fish', '/usr/local/bin/fish', '/usr/bin/fish'].find((p) => existsSync(p));
    if (fishBin) {
      const fishFile = join(base, 'check.fish');
      await writeFile(fishFile, `${fishSnippet}\n`, 'utf8');
      await execFileAsync(fishBin, ['-n', fishFile]);
      const { stdout } = await execFileAsync(fishBin, ['-c', `printf '%s' ${fishQuoted}`]);
      expect(stdout).toBe(`${trickyPath}.fish`);
    }
  });

  it('reports unsupported on win32 and rejects change()', async () => {
    const dir = await makeTemp();
    const manager = new ShellLineEditorManager({
      projectDir: dir,
      configDir: join(dir, 'config'),
      userHome: join(dir, 'home'),
      platform: 'win32',
    });
    expect(await manager.status()).toEqual({
      supported: false,
      reason: '仅支持 macOS / Linux 上的 zsh 与 fish 4.x',
      shells: [],
    });
    await expect(manager.change('zsh', true)).rejects.toMatchObject({ code: 'UNSUPPORTED' });
    expect(await manager.reconcileOutdated()).toEqual({ updated: [] });
  });
});

describe('ShellLineEditorManager zsh lifecycle', () => {
  it('installs, stays idempotent, updates outdated blocks, preserves CRLF & ZDOTDIR, and uninstalls cleanly', async () => {
    const root = await makeTemp();
    const projectDir = await createFakeProject(join(root, 'Library', 'Application Support', 'Anymux', 'app'));
    const home = join(root, 'home');
    const zdotdir = join(root, 'zdot');
    const configDir = join(root, 'config');
    const binDir = await createFakeBinDir(root, ['zsh']);
    await mkdir(zdotdir, { recursive: true });

    const zshrc = join(zdotdir, '.zshrc');
    await writeFile(zshrc, 'export FIRST=1\r\nexport SECOND=2\r\n', 'utf8');

    const manager = new ShellLineEditorManager({
      projectDir,
      configDir,
      userHome: home,
      env: { PATH: binDir, ZDOTDIR: zdotdir, SHELL: '/bin/zsh' },
      platform: 'darwin',
      execProcess: fakeExecVersions(),
      fallbackPathDirs: [],
    });

    const initial = await manager.status();
    const zsh = initial.shells.find((s) => s.shell === 'zsh');
    expect(zsh).toMatchObject({
      shell: 'zsh',
      label: 'zsh',
      status: 'not_installed',
      shellFound: true,
      version: '5.9',
      compatible: true,
      isDefault: true,
      configPath: zshrc,
      scriptAvailable: true,
      canInstall: true,
      canUninstall: false,
    });
    expect(zsh.snippet).toContain("'"+ join(projectDir, 'scripts', 'anymux-line-editor.zsh') + "'");

    // Install preserves CRLF and existing content
    const res1 = await manager.change('zsh', true);
    expect(res1.changed).toBe(true);
    expect(res1.backup).toBeTruthy();
    const afterInstall = await readFile(zshrc, 'utf8');
    expect(afterInstall).toContain('\r\n');
    expect(afterInstall).toContain('export FIRST=1\r\nexport SECOND=2\r\n');
    expect(afterInstall).toContain(LINE_EDITOR_BEGIN);
    expect(afterInstall).toContain(LINE_EDITOR_END);

    // Idempotent second install
    const res2 = await manager.change('zsh', true);
    expect(res2.changed).toBe(false);
    expect(res2.status.status).toBe('managed');

    // Simulate outdated managed block with trailing lines after it
    await writeFile(
      zshrc,
      `export FIRST=1\r\n\r\n${LINE_EDITOR_BEGIN}\r\n[[ -n \${TMUX_PANE-} ]] && source '/old/path/anymux-line-editor.zsh'\r\n${LINE_EDITOR_END}\r\n\r\nexport AFTER=3\r\n`,
      'utf8',
    );
    const outdatedStatus = (await manager.status()).shells.find((s) => s.shell === 'zsh');
    expect(outdatedStatus).toMatchObject({ status: 'outdated', canInstall: true, canUninstall: true });

    await manager.change('zsh', true);
    const afterUpdate = await readFile(zshrc, 'utf8');
    expect(afterUpdate).toContain('export FIRST=1\r\n');
    expect(afterUpdate).toContain('export AFTER=3\r\n');
    expect(afterUpdate).not.toContain('/old/path/anymux-line-editor.zsh');
    expect(afterUpdate).toContain(join(projectDir, 'scripts', 'anymux-line-editor.zsh'));

    // Uninstall removes only the block and keeps surrounding CRLF content
    const removed = await manager.change('zsh', false);
    expect(removed.changed).toBe(true);
    expect(removed.status.status).toBe('not_installed');
    expect(await readFile(zshrc, 'utf8')).toBe('export FIRST=1\r\n\r\nexport AFTER=3\r\n');
  });

  it('deletes .zshrc on uninstall only when empty after removing block, keeping a backup', async () => {
    const root = await makeTemp();
    const projectDir = await createFakeProject(join(root, 'proj'));
    const home = join(root, 'home');
    const configDir = join(root, 'config');
    const binDir = await createFakeBinDir(root, ['zsh']);
    await mkdir(home, { recursive: true });

    const manager = new ShellLineEditorManager({
      projectDir,
      configDir,
      userHome: home,
      env: { PATH: binDir },
      platform: 'darwin',
      execProcess: fakeExecVersions(),
      fallbackPathDirs: [],
    });

    const zshrc = join(home, '.zshrc');
    await manager.change('zsh', true);
    expect(existsSync(zshrc)).toBe(true);

    const res = await manager.change('zsh', false);
    expect(res.changed).toBe(true);
    expect(res.backup).toBeTruthy();
    expect(existsSync(zshrc)).toBe(false);
    const backups = await readdir(join(configDir, 'backups'));
    expect(backups.length).toBeGreaterThanOrEqual(1);
  });

  it('detects manual external reference vs commented line, and flags malformed markers as conflict', async () => {
    const root = await makeTemp();
    const projectDir = await createFakeProject(join(root, 'proj'));
    const home = join(root, 'home');
    const configDir = join(root, 'config');
    const binDir = await createFakeBinDir(root, ['zsh']);
    await mkdir(home, { recursive: true });

    const manager = new ShellLineEditorManager({
      projectDir,
      configDir,
      userHome: home,
      env: { PATH: binDir },
      platform: 'darwin',
      execProcess: fakeExecVersions(),
      fallbackPathDirs: [],
    });

    const zshrc = join(home, '.zshrc');
    // Commented reference does not count as external
    await writeFile(zshrc, '# source /my/anymux-line-editor.zsh\nexport X=1\n', 'utf8');
    expect((await manager.status()).shells[0].status).toBe('not_installed');

    // Uncommented manual reference -> external and refuses mutation
    await writeFile(zshrc, '[[ -n ${TMUX_PANE-} ]] && source /my/anymux-line-editor.zsh\n', 'utf8');
    const ext = (await manager.status()).shells[0];
    expect(ext).toMatchObject({ status: 'external', externalPath: zshrc, canInstall: false, canUninstall: false });
    await expect(manager.change('zsh', true)).rejects.toMatchObject({ code: 'SERVER_IN_USE' });
    await expect(manager.change('zsh', false)).rejects.toMatchObject({ code: 'SERVER_IN_USE' });

    // Malformed markers -> conflict and refuses mutation
    await writeFile(zshrc, `${LINE_EDITOR_BEGIN}\nsource /x\n`, 'utf8');
    const conflict = (await manager.status()).shells[0];
    expect(conflict).toMatchObject({ status: 'conflict', canInstall: false, canUninstall: false });
    await expect(manager.change('zsh', true)).rejects.toMatchObject({ code: 'SERVER_IN_USE' });
  });

  it('preserves a dotfile symlink for .zshrc on install and uninstall', async () => {
    const root = await makeTemp();
    const projectDir = await createFakeProject(join(root, 'proj'));
    const home = join(root, 'home');
    const dotfiles = join(root, 'dotfiles');
    const configDir = join(root, 'config');
    const binDir = await createFakeBinDir(root, ['zsh']);
    await mkdir(home, { recursive: true });
    await mkdir(dotfiles, { recursive: true });
    const realZshrc = join(dotfiles, '.zshrc');
    const linkZshrc = join(home, '.zshrc');
    await writeFile(realZshrc, '', 'utf8');
    await symlink(realZshrc, linkZshrc);

    const manager = new ShellLineEditorManager({
      projectDir,
      configDir,
      userHome: home,
      env: { PATH: binDir },
      platform: 'darwin',
      execProcess: fakeExecVersions(),
      fallbackPathDirs: [],
    });

    await manager.change('zsh', true);
    expect((await lstat(linkZshrc)).isSymbolicLink()).toBe(true);
    expect(await readFile(realZshrc, 'utf8')).toContain(LINE_EDITOR_BEGIN);

    await manager.change('zsh', false);
    expect((await lstat(linkZshrc)).isSymbolicLink()).toBe(true);
    expect(await readFile(realZshrc, 'utf8')).toBe('');
  });
});

describe('ShellLineEditorManager fish lifecycle & symlink safety', () => {
  it('installs, updates, and removes conf.d file under XDG_CONFIG_HOME', async () => {
    const root = await makeTemp();
    const projectDir = await createFakeProject(join(root, 'proj'));
    const home = join(root, 'home');
    const xdg = join(root, 'xdg');
    const configDir = join(root, 'config');
    const binDir = await createFakeBinDir(root, ['fish']);

    const manager = new ShellLineEditorManager({
      projectDir,
      configDir,
      userHome: home,
      env: { PATH: binDir, XDG_CONFIG_HOME: xdg, SHELL: '/opt/homebrew/bin/fish' },
      platform: 'darwin',
      execProcess: fakeExecVersions(),
      fallbackPathDirs: [],
    });

    const confFile = join(xdg, 'fish', 'conf.d', 'anymux-line-editor.fish');
    const st0 = (await manager.status()).shells.find((s) => s.shell === 'fish');
    expect(st0).toMatchObject({
      shell: 'fish',
      label: 'fish 4.x',
      status: 'not_installed',
      shellFound: true,
      version: '4.8.1',
      compatible: true,
      isDefault: true,
      configPath: confFile,
      canInstall: true,
      canUninstall: false,
    });

    await manager.change('fish', true);
    expect(existsSync(confFile)).toBe(true);
    const content = await readFile(confFile, 'utf8');
    expect(content).toContain(LINE_EDITOR_BEGIN);
    expect(content).toContain('status is-interactive; and set -q TMUX_PANE; and test -r ');
    expect(content).toContain(LINE_EDITOR_END);

    // Uninstall removes empty conf.d file
    const removed = await manager.change('fish', false);
    expect(removed.changed).toBe(true);
    expect(existsSync(confFile)).toBe(false);
    expect(removed.status.status).toBe('not_installed');
  });

  it('safely upgrades an owned fish symlink without overwriting the repo/release script target', async () => {
    const root = await makeTemp();
    const installRoot = join(root, 'anymux-install');
    const v1 = await createFakeProject(join(installRoot, 'releases', 'v1'), {
      fishContent: '# ORIGINAL V1 FISH SCRIPT DO NOT OVERWRITE\n',
    });
    const v2 = await createFakeProject(join(installRoot, 'releases', 'v2'), {
      fishContent: '# ORIGINAL V2 FISH SCRIPT\n',
    });
    const currentLink = join(installRoot, 'current');
    await symlink(v2, currentLink);

    const home = join(root, 'home');
    const confDir = join(home, '.config', 'fish', 'conf.d');
    await mkdir(confDir, { recursive: true });
    const confFile = join(confDir, 'anymux-line-editor.fish');
    const v1Script = join(v1, 'scripts', 'anymux-line-editor.fish');
    await symlink(v1Script, confFile);

    const binDir = await createFakeBinDir(root, ['fish']);
    const manager = new ShellLineEditorManager({
      projectDir: v2,
      configDir: join(root, 'config'),
      userHome: home,
      env: { PATH: binDir },
      platform: 'darwin',
      execProcess: fakeExecVersions(),
      fallbackPathDirs: [],
    });

    const st = (await manager.status()).shells.find((s) => s.shell === 'fish');
    expect(st).toMatchObject({ status: 'outdated', canInstall: true, canUninstall: true });

    // Upgrade owned symlink -> unlinks symlink first, writes regular managed wrapper
    await manager.change('fish', true);

    // CRITICAL: v1 script file MUST remain completely untouched!
    expect(await readFile(v1Script, 'utf8')).toBe('# ORIGINAL V1 FISH SCRIPT DO NOT OVERWRITE\n');
    expect(await readFile(join(v2, 'scripts', 'anymux-line-editor.fish'), 'utf8')).toBe('# ORIGINAL V2 FISH SCRIPT\n');
    expect((await lstat(confFile)).isSymbolicLink()).toBe(false);
    const written = await readFile(confFile, 'utf8');
    expect(written).toContain(LINE_EDITOR_BEGIN);
    expect(written).toContain(join(currentLink, 'scripts', 'anymux-line-editor.fish'));
    expect((await manager.status()).shells.find((s) => s.shell === 'fish').status).toBe('managed');
  });

  it('unlinks an owned managed fish symlink on uninstall without touching the target script', async () => {
    const root = await makeTemp();
    const projectDir = await createFakeProject(join(root, 'checkout'), {
      fishContent: '# CHECKOUT FISH SCRIPT\n',
    });
    const home = join(root, 'home');
    const confDir = join(home, '.config', 'fish', 'conf.d');
    await mkdir(confDir, { recursive: true });
    const confFile = join(confDir, 'anymux-line-editor.fish');
    const scriptPath = join(projectDir, 'scripts', 'anymux-line-editor.fish');
    await symlink(scriptPath, confFile);

    const binDir = await createFakeBinDir(root, ['fish']);
    const manager = new ShellLineEditorManager({
      projectDir,
      configDir: join(root, 'config'),
      userHome: home,
      env: { PATH: binDir },
      platform: 'darwin',
      execProcess: fakeExecVersions(),
      fallbackPathDirs: [],
    });

    expect((await manager.status()).shells.find((s) => s.shell === 'fish')).toMatchObject({
      status: 'managed',
      canInstall: false,
      canUninstall: true,
    });

    await manager.change('fish', false);
    expect(existsSync(confFile)).toBe(false);
    expect(await readFile(scriptPath, 'utf8')).toBe('# CHECKOUT FISH SCRIPT\n');
  });

  it('treats a manual symlink to an external git checkout as external (never conflict or overwritten)', async () => {
    const root = await makeTemp();
    const installRoot = join(root, 'anymux-install');
    const releaseDir = await createFakeProject(join(installRoot, 'releases', 'cf729d4'));
    await symlink(releaseDir, join(installRoot, 'current'));

    const gitCheckout = await createFakeProject(join(root, 'user-git-repo'), {
      fishContent: '# USER GIT CHECKOUT SCRIPT\n',
    });
    const gitScript = join(gitCheckout, 'scripts', 'anymux-line-editor.fish');

    const home = join(root, 'home');
    const confDir = join(home, '.config', 'fish', 'conf.d');
    await mkdir(confDir, { recursive: true });
    const confFile = join(confDir, 'anymux-line-editor.fish');
    await symlink(gitScript, confFile);

    const binDir = await createFakeBinDir(root, ['fish']);
    const manager = new ShellLineEditorManager({
      projectDir: releaseDir,
      configDir: join(root, 'config'),
      userHome: home,
      env: { PATH: binDir },
      platform: 'darwin',
      execProcess: fakeExecVersions(),
      fallbackPathDirs: [],
    });

    const fish = (await manager.status()).shells.find((s) => s.shell === 'fish');
    expect(fish).toMatchObject({
      status: 'external',
      externalPath: gitScript,
      canInstall: false,
      canUninstall: false,
    });
    await expect(manager.change('fish', true)).rejects.toMatchObject({ code: 'SERVER_IN_USE' });
    await expect(manager.change('fish', false)).rejects.toMatchObject({ code: 'SERVER_IN_USE' });
    expect(await manager.reconcileOutdated()).toEqual({ updated: [] });
    expect((await lstat(confFile)).isSymbolicLink()).toBe(true);
    expect(await readFile(gitScript, 'utf8')).toBe('# USER GIT CHECKOUT SCRIPT\n');
  });

  it('detects manual config.fish references and rejects incompatible fish 3.x', async () => {
    const root = await makeTemp();
    const projectDir = await createFakeProject(join(root, 'proj'));
    const home = join(root, 'home');
    const fishDir = join(home, '.config', 'fish');
    await mkdir(fishDir, { recursive: true });
    const configFish = join(fishDir, 'config.fish');
    await writeFile(configFish, 'source /opt/anymux/scripts/anymux-line-editor.fish\n', 'utf8');

    const binDir = await createFakeBinDir(root, ['fish']);
    const manager = new ShellLineEditorManager({
      projectDir,
      configDir: join(root, 'config'),
      userHome: home,
      env: { PATH: binDir },
      platform: 'darwin',
      execProcess: fakeExecVersions({ fish: 'fish, version 4.8.1' }),
      fallbackPathDirs: [],
    });

    const ext = (await manager.status()).shells.find((s) => s.shell === 'fish');
    expect(ext).toMatchObject({ status: 'external', externalPath: configFish, canInstall: false, canUninstall: false });

    // Remove config.fish reference and test fish 3.7.1 rejection
    await writeFile(configFish, '# commented out anymux-line-editor.fish\n', 'utf8');
    const oldFishManager = new ShellLineEditorManager({
      projectDir,
      configDir: join(root, 'config'),
      userHome: home,
      env: { PATH: binDir },
      platform: 'darwin',
      execProcess: fakeExecVersions({ fish: 'fish, version 3.7.1' }),
      fallbackPathDirs: [],
    });
    const oldFish = (await oldFishManager.status()).shells.find((s) => s.shell === 'fish');
    expect(oldFish).toMatchObject({
      status: 'not_installed',
      shellFound: true,
      version: '3.7.1',
      compatible: false,
      canInstall: false,
    });
    expect(oldFish.detail).toContain('4.0');
    expect(oldFish.detail).toContain('3.7.1');
    await expect(oldFishManager.change('fish', true)).rejects.toMatchObject({ code: 'UNSUPPORTED' });
  });

  it('reconcileOutdated upgrades only outdated managed entries and never installs not_installed', async () => {
    const root = await makeTemp();
    const projectDir = await createFakeProject(join(root, 'proj'));
    const home = join(root, 'home');
    await mkdir(home, { recursive: true });
    // Put an outdated block in .zshrc, leave fish not_installed
    await writeFile(
      join(home, '.zshrc'),
      `${LINE_EDITOR_BEGIN}\n[[ -n \${TMUX_PANE-} ]] && source '/stale/anymux-line-editor.zsh'\n${LINE_EDITOR_END}\n`,
      'utf8',
    );
    const binDir = await createFakeBinDir(root, ['zsh', 'fish']);

    const manager = new ShellLineEditorManager({
      projectDir,
      configDir: join(root, 'config'),
      userHome: home,
      env: { PATH: binDir },
      platform: 'darwin',
      execProcess: fakeExecVersions(),
      fallbackPathDirs: [],
    });

    const res = await manager.reconcileOutdated();
    expect(res).toEqual({ updated: ['zsh'] });
    const after = await manager.status();
    expect(after.shells.find((s) => s.shell === 'zsh').status).toBe('managed');
    expect(after.shells.find((s) => s.shell === 'fish').status).toBe('not_installed');
    expect(existsSync(join(home, '.config', 'fish', 'conf.d', 'anymux-line-editor.fish'))).toBe(false);
  });
});

describe('API routers for shell line-editor', () => {
  it('mounts install/uninstall on managed-resources and session-protection with same-origin and shell validation', async () => {
    const root = await makeTemp();
    const projectDir = await createFakeProject(join(root, 'proj'));
    const home = join(root, 'home');
    const configDir = join(root, 'config');
    const binDir = await createFakeBinDir(root, ['zsh', 'fish']);
    await mkdir(home, { recursive: true });
    await mkdir(configDir, { recursive: true });

    const resources = new ManagedResources({
      projectDir,
      configDir,
      userHome: home,
      env: { PATH: binDir, SHELL: '/bin/zsh' },
      platform: 'darwin',
      execProcess: fakeExecVersions(),
    });
    resources.lineEditor._fallbackPathDirs = [];

    const managedApp = express();
    managedApp.use(express.json());
    managedApp.use('/api/managed-resources', createManagedResourcesRouter(resources));

    // Same-origin check
    expect((await request(managedApp)
      .post('/api/managed-resources/line-editor/zsh/install')
      .set('Origin', 'https://evil.example')).status).toBe(403);

    // Invalid shell validation
    expect((await request(managedApp)
      .post('/api/managed-resources/line-editor/bash/install')).status).toBe(400);

    // Valid install & uninstall
    const mrInstall = await request(managedApp).post('/api/managed-resources/line-editor/zsh/install');
    expect(mrInstall.status).toBe(200);
    expect(mrInstall.body.data.status.status).toBe('managed');
    const mrStatus = await request(managedApp).get('/api/managed-resources');
    expect(mrStatus.status).toBe(200);
    expect(mrStatus.body.data.lineEditor.shells.find((s) => s.shell === 'zsh').status).toBe('managed');

    const mrUninstall = await request(managedApp).post('/api/managed-resources/line-editor/zsh/uninstall');
    expect(mrUninstall.status).toBe(200);
    expect(mrUninstall.body.data.status.status).toBe('not_installed');

    // SessionProtection router (also powers /n/:serverId/api/session-protection)
    const protection = new SessionProtection({
      configDir,
      projectDir,
      baseConfig: resources,
      windows: false,
      platform: 'darwin',
      home,
      exec: async () => {
        const err = new Error('no server running');
        err.stderr = 'no server running';
        throw err;
      },
    });
    const spApp = express();
    spApp.use(express.json());
    spApp.use('/api/session-protection', createSessionProtectionRouter({ protection }));

    expect((await request(spApp)
      .post('/api/session-protection/line-editor/fish/install')
      .set('Origin', 'https://evil.example')).status).toBe(403);
    expect((await request(spApp)
      .post('/api/session-protection/line-editor/bash/install')).status).toBe(400);

    const spInstall = await request(spApp).post('/api/session-protection/line-editor/fish/install');
    expect(spInstall.status).toBe(200);
    expect(spInstall.body.data.lineEditor.shells.find((s) => s.shell === 'fish').status).toBe('managed');

    const spUninstall = await request(spApp).post('/api/session-protection/line-editor/fish/uninstall');
    expect(spUninstall.status).toBe(200);
    expect(spUninstall.body.data.lineEditor.shells.find((s) => s.shell === 'fish').status).toBe('not_installed');
  });
});
