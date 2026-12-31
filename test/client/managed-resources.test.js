import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { loadSlots } from '../helpers/slots.js';
import { ManagedResources } from '../../lib/managed-resources.js';
import { REPO_ROOT } from '../../lib/paths.js';

let dom;
const tempDirs = [];
afterEach(async () => {
  dom?.window.close();
  dom = null;
  for (const dir of tempDirs.splice(0).reverse()) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe('managed-resources destructive confirmations', () => {
  it('requires confirmation before 回退上一版本, 从全部 Agent 移除, and 全部移除 (hooks)', async () => {
    dom = new JSDOM('<div id="root"></div>', { runScripts: 'outside-only', url: 'http://localhost' });
    const win = dom.window;
    win.AppShell = { escape: (v) => String(v ?? ''), toast: vi.fn() };
    win.showConfirm = vi.fn().mockResolvedValue(false);
    win.Api = {
      get: vi.fn(async (path) => {
        if (path === '/api/plugins') return { plugins: [] };
        return {
          runtime: { path: '/managed/tmux', version: '3.5a', available: true, rollbackSupported: true, hasPrevious: true },
          instructions: ['codex', 'claude', 'qoder', 'dsh'].map((target) => ({
            target, path: '/rules/' + target, status: 'managed',
          })),
          skills: [
            ...['universal', 'codex', 'claude', 'qoder', 'dsh', 'gemini'].map((target) => ({
              name: 'anymux-view', target, path: '/skills/' + target + '/anymux-view', status: 'managed',
            })),
            ...['universal', 'codex', 'claude', 'qoder', 'dsh', 'gemini'].map((target) => ({
              name: 'anymux', target, path: '/skills/' + target + '/anymux', status: 'managed',
            })),
          ],
          agentHooks: {
            autoInstall: true,
            scriptPath: '~/.anymux/hooks/route.sh',
            agents: [
              { agent: 'claude', label: 'Claude', state: 'installed', cliFound: true, configPath: '~/.claude/settings.json' },
              { agent: 'codex', label: 'Codex', state: 'installed', cliFound: true, configPath: '~/.codex/config.toml' },
            ],
          },
        };
      }),
      post: vi.fn(async () => ({})),
    };
    loadSlots(win);
    const root = win.document.getElementById('root');
    await win.ManagementPage.mount(root);

    // 1. 回退上一版本
    const rollbackBtn = root.querySelector('[data-managed="rollback"]');
    expect(rollbackBtn).not.toBeNull();
    rollbackBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(win.showConfirm).toHaveBeenCalledTimes(1);
    expect(win.Api.post).not.toHaveBeenCalled();

    // 2. 从全部 Agent 移除 (anymux-view)
    const docsRemoveBtn = root.querySelector('[data-name="anymux-view"][data-target="all"][data-managed="docs-uninstall"]');
    expect(docsRemoveBtn).not.toBeNull();
    docsRemoveBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(win.showConfirm).toHaveBeenCalledTimes(2);
    expect(win.showConfirm.mock.calls[1][0].message).toContain('anymux-view');
    expect(win.Api.post).not.toHaveBeenCalled();

    // 3. 全部移除 (hooks)
    const hooksRemoveBtn = root.querySelector('[data-managed="hooks-uninstall"][data-hook-target="all"]');
    expect(hooksRemoveBtn).not.toBeNull();
    hooksRemoveBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(win.showConfirm).toHaveBeenCalledTimes(3);
    expect(win.Api.post).not.toHaveBeenCalled();

    // When confirmed, rollback proceeds cleanly
    win.showConfirm.mockResolvedValueOnce(true);
    rollbackBtn.click();
    await vi.waitFor(() => expect(win.Api.post).toHaveBeenCalledWith('/api/managed-resources/tmux/rollback'));
  });
});

describe('managed-resources anymux Skill & anymux://pane URI native integration', () => {
  it('detects CLI pane-uri parsing, skills doc, instructions, and macOS URL Scheme states in ManagedResources.status()', async () => {
    const home = await mkdtemp(join(tmpdir(), 'anymux-mr-paneuri-'));
    tempDirs.push(home);

    const appBundle = join(home, 'Applications', 'Anymux.app');
    await mkdir(join(appBundle, 'Contents'), { recursive: true });
    await writeFile(join(appBundle, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.anymux.app</string>
<key>CFBundleURLTypes</key><array><dict>
<key>CFBundleURLName</key><string>com.anymux.app.url</string>
<key>CFBundleURLSchemes</key><array><string>anymux</string></array>
</dict></array>
</dict></plist>\n`);

    const darwinWithApp = new ManagedResources({
      projectDir: REPO_ROOT,
      configDir: join(home, 'config'),
      userHome: home,
      platform: 'darwin',
      appCandidates: [appBundle],
      execProcess: vi.fn(async () => ({ stdout: 'tmux 3.5a' })),
    });
    await darwinWithApp.load();
    await darwinWithApp.changeSkill('anymux', 'all', true);
    await darwinWithApp.changeInstructions('all', true);

    const readyStatus = await darwinWithApp.status();
    expect(readyStatus.paneUri.format).toBe('anymux://pane/<serverId>/<paneNum>');
    expect(readyStatus.paneUri.cli).toMatchObject({
      ready: true,
      scriptExists: true,
      parserReady: true,
      skillDocReady: true,
    });
    expect(readyStatus.paneUri.skills).toMatchObject({ ready: true, installed: 6, total: 6 });
    expect(readyStatus.paneUri.instructions).toMatchObject({ ready: true, installed: 4, total: 4 });
    expect(readyStatus.paneUri.urlScheme).toMatchObject({
      supported: true,
      registered: true,
      status: 'ready',
      scheme: 'anymux',
      source: 'app',
      appPath: appBundle,
    });

    // Without installed .app bundle on macOS, falls back to repo Info.plist declaration
    const darwinDeclaredOnly = new ManagedResources({
      projectDir: REPO_ROOT,
      configDir: join(home, 'config'),
      userHome: home,
      platform: 'darwin',
      appCandidates: [],
      execProcess: vi.fn(async () => ({ stdout: 'tmux 3.5a' })),
    });
    const declaredStatus = await darwinDeclaredOnly.status();
    expect(declaredStatus.paneUri.urlScheme).toMatchObject({
      supported: true,
      registered: false,
      sourceDeclared: true,
      status: 'declared',
      source: 'repo',
    });

    // App Info.plist without 'anymux' scheme is flagged as outdated
    const badApp = join(home, 'Bad.app');
    await mkdir(join(badApp, 'Contents'), { recursive: true });
    await writeFile(join(badApp, 'Contents', 'Info.plist'), '<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.anymux.app</string></dict></plist>\n');
    const darwinMissingScheme = new ManagedResources({
      projectDir: REPO_ROOT,
      configDir: join(home, 'config'),
      userHome: home,
      platform: 'darwin',
      appCandidates: [badApp],
      execProcess: vi.fn(async () => ({ stdout: 'tmux 3.5a' })),
    });
    expect((await darwinMissingScheme.status()).paneUri.urlScheme).toMatchObject({
      supported: true,
      registered: false,
      status: 'outdated',
    });

    // Non-macOS platform marks URL scheme unsupported without error
    const linuxResources = new ManagedResources({
      projectDir: REPO_ROOT,
      configDir: join(home, 'config'),
      userHome: home,
      platform: 'linux',
      execProcess: vi.fn(async () => ({ stdout: 'tmux 3.5a' })),
    });
    expect((await linuxResources.status()).paneUri.urlScheme).toMatchObject({
      supported: false,
      registered: false,
      status: 'unsupported',
    });
  });

  it('renders noise-free anymux Skill + anymux://pane status inside AnyMux 技能 card and supports one-click sync & verify', async () => {
    dom = new JSDOM('<div id="root"></div>', { runScripts: 'outside-only', url: 'http://localhost' });
    const win = dom.window;
    let skillSynced = false;
    let rulesSynced = false;
    let schemeRegistered = false;

    const buildPayload = () => ({
      runtime: { path: '/managed/tmux', version: '3.5a', available: true },
      cli: 'node "/opt/anymux/bin/anymux.mjs"',
      instructions: ['codex', 'claude', 'qoder', 'dsh'].map((target) => ({
        target,
        path: '/rules/' + target,
        status: rulesSynced ? 'managed' : 'outdated',
      })),
      skills: [
        ...['universal', 'codex', 'claude', 'qoder', 'dsh', 'gemini'].map((target) => ({
          name: 'anymux-view',
          target,
          path: '/skills/' + target + '/anymux-view',
          status: 'managed',
        })),
        ...['universal', 'codex', 'claude', 'qoder', 'dsh', 'gemini'].map((target) => ({
          name: 'anymux',
          target,
          path: '/skills/' + target + '/anymux',
          status: skillSynced ? 'managed' : 'outdated',
        })),
      ],
      paneUri: {
        scheme: 'anymux',
        format: 'anymux://pane/<serverId>/<paneNum>',
        cli: { ready: true, command: 'node "/opt/anymux/bin/anymux.mjs"' },
        skills: { ready: skillSynced, installed: skillSynced ? 6 : 0, outdated: skillSynced ? 0 : 6, conflict: 0, total: 6 },
        instructions: { ready: rulesSynced, installed: rulesSynced ? 4 : 0, outdated: rulesSynced ? 0 : 4, conflict: 0, total: 4 },
        urlScheme: {
          supported: true,
          registered: schemeRegistered,
          sourceDeclared: true,
          status: schemeRegistered ? 'ready' : 'declared',
          scheme: 'anymux',
          appPath: schemeRegistered ? '/Applications/Anymux.app' : null,
          plistPath: '/repo/macos/Anymux/Resources/Info.plist',
        },
      },
    });

    win.AppShell = { escape: (v) => String(v ?? ''), toast: vi.fn() };
    win.Api = {
      get: vi.fn(async (path) => (path === '/api/plugins' ? { plugins: [] } : buildPayload())),
      post: vi.fn(async (path) => {
        if (path === '/api/managed-resources/skills/anymux/all/install') skillSynced = true;
        if (path === '/api/managed-resources/instructions/all/install') rulesSynced = true;
        return {};
      }),
    };
    loadSlots(win);
    const root = win.document.getElementById('root');
    await win.ManagementPage.mount(root);

    // Zero duplicate overview cards and zero redundant 'Skill' secondary badges in AnyMux 技能 card
    const headings = [...root.querySelectorAll('.section-head h3')].map((el) => el.textContent);
    expect(headings).toEqual(['tmux 运行时', 'tmux 配置', '插件', 'Anymux 视图与可视化（文档 · 图表 · 主题适配）', 'AnyMux 技能']);
    const anymuxSection = [...root.querySelectorAll('.section')].find((el) => el.textContent.includes('AnyMux 技能'));
    const badges = [...anymuxSection.querySelectorAll('.ms-badge')].map((el) => el.textContent);
    expect(badges.some((b) => /^Skill\b/.test(b))).toBe(false);
    expect(anymuxSection.textContent).toContain('CLI · anymux://pane/<serverId>/<paneNum>');
    expect(anymuxSection.textContent).toContain('全局指令（CLI 入口）');
    expect(anymuxSection.textContent).toContain('macOS URL Scheme（anymux://）');
    expect(anymuxSection.textContent).toContain('待打包安装');

    // One-click sync installs/updates both anymux skill and global instructions
    const syncBtn = root.querySelector('[data-managed="anymux-sync"]');
    expect(syncBtn).not.toBeNull();
    syncBtn.click();
    await vi.waitFor(() => {
      expect(win.Api.post).toHaveBeenCalledWith('/api/managed-resources/skills/anymux/all/install');
      expect(win.Api.post).toHaveBeenCalledWith('/api/managed-resources/instructions/all/install');
    });
    await vi.waitFor(() => expect(root.textContent).toContain('已同步 4/4'));

    // Verify runs a fresh GET without POST and surfaces updated URL scheme status
    win.Api.post.mockClear();
    schemeRegistered = true;
    const readsBeforeVerify = win.Api.get.mock.calls.filter(([p]) => p === '/api/managed-resources').length;
    root.querySelector('[data-managed="anymux-verify"]').click();
    await vi.waitFor(() => {
      expect(win.Api.get.mock.calls.filter(([p]) => p === '/api/managed-resources').length).toBe(readsBeforeVerify + 1);
      expect(root.textContent).toContain('已注册');
    });
    expect(win.Api.post).not.toHaveBeenCalled();
    expect(root.querySelector('#managed-feedback').textContent).toContain('校验通过');
    expect(win.AppShell.toast).toHaveBeenCalledWith(expect.stringContaining('macOS URL Scheme 已注册'));
  });
});
