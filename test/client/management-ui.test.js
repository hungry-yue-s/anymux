import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { loadSlots } from '../helpers/slots.js';

it('offers unified anymux-view card (4 paired + 2 skill-only) and anymux card with outdated/conflict handling', async () => {
  const dom = new JSDOM('<div id="root"></div>', { runScripts: 'outside-only', url: 'http://localhost' });
  const win = dom.window;
  let installed = false;
  let anymuxCodexStatus = 'outdated';
  win.AppShell = { escape: String, toast: vi.fn() };
  win.Api = {
    get: vi.fn(async (path) => path === '/api/plugins' ? { plugins: [] } : {
      runtime: { path: '/managed/tmux' },
      instructions: ['codex', 'claude', 'qoder', 'dsh'].map((target) => ({
        target,
        path: '/rules/' + target,
        status: installed ? 'managed' : 'not_installed',
      })),
      skills: [
        ...['universal', 'codex', 'claude', 'qoder', 'dsh', 'gemini'].map((target) => ({
          name: 'anymux-view',
          target,
          path: '/skills/' + target + '/anymux-view',
          status: installed ? 'managed' : 'not_installed',
        })),
        ...['universal', 'codex', 'claude', 'qoder', 'dsh', 'gemini'].map((target) => ({
          name: 'anymux',
          target,
          path: '/skills/' + target + '/anymux',
          status: target === 'codex' ? anymuxCodexStatus : 'not_installed',
        })),
      ],
    }),
    post: vi.fn(async (path) => {
      if (path.startsWith('/api/managed-resources/skills/anymux-view/')) installed = true;
      if (path === '/api/managed-resources/skills/anymux/codex/install') anymuxCodexStatus = 'managed';
    }),
  };
  loadSlots(win);
  const root = win.document.getElementById('root');
  await win.ManagementPage.mount(root);

  // Only the two unified skill cards appear (no standalone presentation card) and no redundant intro blurb
  expect(root.querySelector('.intro p')).toBeNull();
  expect(root.textContent).toContain('Anymux 视图与可视化（文档 · 图表 · 主题适配）');
  expect(root.textContent).toContain('AnyMux 技能');
  expect(root.textContent).not.toContain('信息呈现网页');

  // The tmux and the skills panels share one read.
  const reads = () => win.Api.get.mock.calls.filter(([path]) => path === '/api/managed-resources').length;
  expect(reads()).toBe(1);

  // Paired bulk action triggers /skills/anymux-view/all/install then /instructions/all/install
  const docsAllBtn = root.querySelector('[data-name="anymux-view"][data-target="all"][data-managed="docs-install"]');
  expect(docsAllBtn).not.toBeNull();
  docsAllBtn.click();
  await vi.waitFor(() => expect(root.querySelector('[data-name="anymux-view"][data-target="all"]').textContent).toBe('从全部 Agent 移除'));
  expect(win.Api.post).toHaveBeenCalledWith('/api/managed-resources/skills/anymux-view/all/install');
  expect(win.Api.post).toHaveBeenCalledWith('/api/managed-resources/instructions/all/install');

  // Outdated skill button renders 更新 (not disabled) and posts skill-install
  const outdatedBtn = root.querySelector('[data-name="anymux"][data-target="codex"][data-managed="skill-install"]');
  expect(outdatedBtn.textContent).toBe('更新');
  expect(outdatedBtn.disabled).toBe(false);
  outdatedBtn.click();
  await vi.waitFor(() => expect(win.Api.post).toHaveBeenCalledWith('/api/managed-resources/skills/anymux/codex/install'));

  // Failure refreshes real state back onto page
  win.Api.post.mockImplementation(async () => { installed = false; throw new Error('Filesystem unavailable'); });
  root.querySelector('[data-name="anymux-view"][data-target="all"]').click();
  await vi.waitFor(() => expect(root.querySelector('#managed-feedback').textContent).toBe('Filesystem unavailable'));
  expect(root.querySelector('[data-name="anymux-view"][data-target="all"]').textContent).toBe('为全部 Agent 安装 / 更新');
  dom.window.close();
});

it('shows packaged runtime capabilities without local builds, and sends tmux settings to the session page', async () => {
  const dom = new JSDOM('<div id="root"></div>', { runScripts: 'outside-only', url: 'http://localhost' });
  const win = dom.window;
  win.AppShell = { escape: value => String(value ?? ''), toast: vi.fn() };
  win.Router = { serialize: (route) => '#/servers/' + route.params.serverId + '/' + route.params.section };
  win.Api = { get: vi.fn(async path => path === '/api/plugins' ? { plugins: [] } : {
    runtime: { path: '/desktop/runtime/bin/tmux', version: 'tmux bundled', available: true, packaged: true, buildSupported: false, rollbackSupported: false },
    tmuxConfig: { path: '/desktop/tmux.conf', extraLines: 0, linkSupported: false, backupDirectory: '/desktop/backups' }, skills: [],
  }) };
  loadSlots(win);
  await win.ManagementPage.mount(win.document.getElementById('root'));
  expect(win.document.querySelector('[data-managed="build"]')).toBeNull();
  expect(win.document.querySelector('[data-managed="rollback"]')).toBeNull();
  // tmux.conf is no longer edited as raw text here.
  expect(win.document.querySelector('textarea')).toBeNull();
  expect(win.document.querySelector('[data-route="#/servers/local/sessions"]')).not.toBeNull();
  dom.window.close();
});

it('installs a plugin from the management page and disables buttons for conflicting canonical skills', async () => {
  const dom = new JSDOM('<div id="root"></div>', { runScripts: 'outside-only', url: 'http://localhost' });
  const win = dom.window;
  let installed = false;
  win.AppShell = { escape: (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), toast: vi.fn() };
  win.Api = {
    get: vi.fn(async (path) => path === '/api/plugins' ? { plugins: [{ id: 'tmux-agent', name: 'Tmux Agent', version: '0.1.0', description: 'test', installed, enabled: installed }] } : {
      runtime: { path: '/managed/tmux', available: false },
      tmuxConfig: { path: '/managed/tmux.conf', content: 'set -g exit-empty off\n', backupDirectory: '/backups' },
      instructions: [{ target: 'codex', path: '/rules/codex', status: 'not_installed' }],
      skills: [
        { name: 'anymux', target: 'codex', path: '/skills/anymux', status: 'conflict' },
        { name: 'anymux-view', target: 'codex', path: '/skills/anymux-view', status: 'conflict' },
      ],
    }),
    post: vi.fn(async () => { installed = true; return { installed: true }; }),
  };
  loadSlots(win);
  const root = win.document.getElementById('root');
  await win.ManagementPage.mount(root);
  expect(root.querySelector('[data-managed="plugin-install"]').disabled).toBeFalsy();
  expect(root.querySelector('[data-name="anymux"][data-target="codex"]').disabled).toBe(true);
  expect(root.querySelector('[data-name="anymux"][data-target="all"]').disabled).toBe(true);
  expect(root.querySelector('[data-name="anymux-view"][data-target="codex"]').disabled).toBe(true);
  expect(root.querySelector('[data-name="anymux-view"][data-target="all"]').disabled).toBe(true);
  root.querySelector('[data-managed="plugin-install"]').click();
  await vi.waitFor(() => expect(root.querySelector('[data-managed="plugin-disable"]')).not.toBeNull());
  expect(win.Api.post).toHaveBeenCalledWith('/api/plugins/tmux-agent/install');
  expect(root.textContent).toContain('已启用');
  dom.window.close();
});

it('renders managed agent hook controls, toggles auto-install setting, and syncs per-agent hooks', async () => {
  const dom = new JSDOM('<div id="root"></div>', { runScripts: 'outside-only', url: 'http://localhost' });
  const win = dom.window;
  let autoInstall = true;
  let claudeState = 'not_installed';
  win.AppShell = { escape: (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), toast: vi.fn() };
  win.Api = {
    get: vi.fn(async (path) => path === '/api/plugins' ? { plugins: [] } : {
      runtime: { path: '/managed/tmux', available: true },
      skills: [],
      instructions: [],
      agentHooks: {
        autoInstall,
        scriptPath: '/data/anymux/agent-hooks/agent-event-router.mjs',
        agents: [
          { agent: 'claude', label: 'Claude Code', cliFound: true, cliPath: '/opt/homebrew/bin/claude', configPath: '/home/.claude/settings.json', state: claudeState, installedEvents: claudeState === 'installed' ? 11 : 0, totalEvents: 11 },
          { agent: 'gemini', label: 'Gemini CLI', cliFound: false, cliPath: null, configPath: '/home/.gemini/settings.json', state: 'not_installed', installedEvents: 0, totalEvents: 7 },
        ],
      },
    }),
    post: vi.fn(async (path, body) => {
      if (path === '/api/managed-resources/hooks/settings') autoInstall = Boolean(body.autoInstall);
      if (path === '/api/managed-resources/hooks/claude/install') claudeState = 'installed';
      if (path === '/api/managed-resources/hooks/claude/uninstall') claudeState = 'not_installed';
      return {};
    }),
  };
  loadSlots(win);
  const root = win.document.getElementById('root');
  await win.ManagementPage.mount(root);

  expect(root.textContent).toContain('Agent 状态 Hook（自动托管）');
  expect(root.textContent).toContain('/data/anymux/agent-hooks/agent-event-router.mjs');
  expect(root.querySelector('[data-hook-target="claude"]').textContent).toBe('安装');

  root.querySelector('[data-hook-target="claude"]').click();
  await vi.waitFor(() => expect(root.querySelector('[data-hook-target="claude"]').textContent).toBe('移除'));
  expect(win.Api.post).toHaveBeenCalledWith('/api/managed-resources/hooks/claude/install');

  const toggle = root.querySelector('input[data-managed="hooks-auto"]');
  toggle.checked = false;
  toggle.dispatchEvent(new win.Event('change', { bubbles: true }));
  await vi.waitFor(() => expect(win.Api.post).toHaveBeenCalledWith('/api/managed-resources/hooks/settings', { autoInstall: false }));
  expect(root.querySelector('input[data-managed="hooks-auto"]').checked).toBe(false);
  dom.window.close();
});

it('renders desktop shell line-editor card states, imports/updates/removes in one shared read, and copies manual commands', async () => {
  const dom = new JSDOM('<div id="root"></div>', { runScripts: 'outside-only', url: 'http://localhost' });
  const win = dom.window;
  let zshState = 'not_installed';
  let fishState = 'outdated';
  const writeText = vi.fn(async () => {});
  Object.defineProperty(win.navigator, 'clipboard', { value: { writeText }, configurable: true });
  win.AppShell = { escape: (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), toast: vi.fn() };
  win.Api = {
    get: vi.fn(async (path) => path === '/api/plugins' ? { plugins: [] } : {
      runtime: { path: '/managed/tmux', available: true },
      skills: [],
      instructions: [],
      lineEditor: {
        supported: true,
        reason: null,
        shells: [
          {
            shell: 'zsh',
            label: 'zsh',
            status: zshState,
            shellFound: true,
            shellPath: '/bin/zsh',
            version: '5.9',
            compatible: true,
            isDefault: true,
            configPath: '/home/me/.zshrc',
            scriptPath: '/opt/anymux/scripts/anymux-line-editor.zsh',
            scriptAvailable: true,
            externalPath: null,
            snippet: "[[ -n ${TMUX_PANE-} && -r '/opt/anymux/scripts/anymux-line-editor.zsh' ]] && source '/opt/anymux/scripts/anymux-line-editor.zsh'",
            sourceNowCommand: "source '/opt/anymux/scripts/anymux-line-editor.zsh'",
            canInstall: zshState === 'not_installed' || zshState === 'outdated',
            canUninstall: zshState === 'managed' || zshState === 'outdated',
            detail: null,
          },
          {
            shell: 'fish',
            label: 'fish 4.x',
            status: fishState,
            shellFound: true,
            shellPath: '/opt/homebrew/bin/fish',
            version: '4.8.1',
            compatible: true,
            isDefault: false,
            configPath: '/home/me/.config/fish/conf.d/anymux-line-editor.fish',
            scriptPath: '/opt/anymux/scripts/anymux-line-editor.fish',
            scriptAvailable: true,
            externalPath: null,
            snippet: "status is-interactive; and set -q TMUX_PANE; and test -r '/opt/anymux/scripts/anymux-line-editor.fish'; and source '/opt/anymux/scripts/anymux-line-editor.fish'",
            sourceNowCommand: "source '/opt/anymux/scripts/anymux-line-editor.fish'",
            canInstall: fishState === 'not_installed' || fishState === 'outdated',
            canUninstall: fishState === 'managed' || fishState === 'outdated',
            detail: fishState === 'outdated' ? '配置已过期，可一键更新' : null,
          },
        ],
      },
    }),
    post: vi.fn(async (path) => {
      if (path === '/api/managed-resources/line-editor/zsh/install') zshState = 'managed';
      if (path === '/api/managed-resources/line-editor/zsh/uninstall') zshState = 'not_installed';
      if (path === '/api/managed-resources/line-editor/fish/install') fishState = 'managed';
      return {};
    }),
  };
  loadSlots(win);
  const root = win.document.getElementById('root');
  await win.ManagementPage.mount(root);

  // All 3 panels (tmux, line-editor, skills) still share one GET /api/managed-resources read
  const reads = () => win.Api.get.mock.calls.filter(([path]) => path === '/api/managed-resources').length;
  expect(reads()).toBe(1);
  expect(root.textContent).toContain('命令行原位编辑（桌面端）');
  expect(root.textContent).toContain('默认');
  expect(root.textContent).toContain('可更新');

  // Click 导入 for zsh
  const zshInstallBtn = root.querySelector('[data-managed="line-editor-install"][data-shell="zsh"]');
  expect(zshInstallBtn.textContent).toBe('导入');
  zshInstallBtn.click();
  await vi.waitFor(() => expect(root.querySelector('[data-managed="line-editor-uninstall"][data-shell="zsh"]')).not.toBeNull());
  expect(win.Api.post).toHaveBeenCalledWith('/api/managed-resources/line-editor/zsh/install');

  // Click 更新 for outdated fish
  const fishUpdateBtn = root.querySelector('[data-managed="line-editor-install"][data-shell="fish"]');
  expect(fishUpdateBtn.textContent).toBe('更新');
  fishUpdateBtn.click();
  await vi.waitFor(() => expect(root.querySelector('[data-managed="line-editor-install"][data-shell="fish"]')).toBeNull());
  expect(win.Api.post).toHaveBeenCalledWith('/api/managed-resources/line-editor/fish/install');

  // Click 移除 for managed zsh
  root.querySelector('[data-managed="line-editor-uninstall"][data-shell="zsh"]').click();
  await vi.waitFor(() => expect(root.querySelector('[data-managed="line-editor-install"][data-shell="zsh"]')).not.toBeNull());
  expect(win.Api.post).toHaveBeenCalledWith('/api/managed-resources/line-editor/zsh/uninstall');

  // Click 复制 copies snippet without extra API GET
  const readsBeforeCopy = reads();
  const copyBtn = root.querySelector('[data-managed="copy-snippet"]');
  expect(copyBtn).not.toBeNull();
  copyBtn.click();
  await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
  expect(reads()).toBe(readsBeforeCopy);
  dom.window.close();
});

it('disables line-editor import for external, conflict, and incompatible fish 3.x states', async () => {
  const dom = new JSDOM('<div id="root"></div>', { runScripts: 'outside-only', url: 'http://localhost' });
  const win = dom.window;
  win.AppShell = { escape: (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), toast: vi.fn() };
  win.Api = {
    get: vi.fn(async (path) => path === '/api/plugins' ? { plugins: [] } : {
      runtime: { path: '/managed/tmux', available: true },
      skills: [],
      instructions: [],
      lineEditor: {
        supported: true,
        reason: null,
        shells: [
          {
            shell: 'zsh',
            label: 'zsh',
            status: 'conflict',
            shellFound: true,
            version: '5.9',
            compatible: true,
            isDefault: false,
            configPath: '/home/me/.zshrc',
            canInstall: false,
            canUninstall: false,
            detail: '配置文件中的 Anymux 标记不完整，请先手动修复',
          },
          {
            shell: 'fish',
            label: 'fish 4.x',
            status: 'external',
            shellFound: true,
            version: '3.7.1',
            compatible: false,
            isDefault: false,
            configPath: '/home/me/.config/fish/conf.d/anymux-line-editor.fish',
            canInstall: false,
            canUninstall: false,
            detail: '需要 fish 4.0 及以上版本（当前 3.7.1）',
          },
        ],
      },
    }),
    post: vi.fn(async () => ({})),
  };
  loadSlots(win);
  const root = win.document.getElementById('root');
  await win.ManagementPage.mount(root);

  expect(root.textContent).toContain('配置冲突');
  expect(root.textContent).toContain('已手动配置');
  expect(root.textContent).toContain('版本过低');
  expect(root.querySelector('[data-managed="line-editor-install"][data-shell="zsh"]').disabled).toBe(true);
  expect(root.querySelector('[data-managed="line-editor-install"][data-shell="fish"]').disabled).toBe(true);
  dom.window.close();
});

it('shows mobile host warning banner and hides desktop-only line-editor card on mobile', async () => {
  const dom = new JSDOM('<div id="root"></div>', { runScripts: 'outside-only', url: 'http://localhost' });
  const win = dom.window;
  win.MobileUI = { isMobile: () => true };
  win.AppShell = { escape: (s) => String(s ?? ''), toast: vi.fn() };
  win.Api = {
    get: vi.fn(async (path) => path === '/api/plugins' ? { plugins: [] } : {
      runtime: { path: '/managed/tmux', version: '3.5a', available: true },
      skills: [],
      instructions: [],
      lineEditor: {
        supported: true,
        shells: [{ shell: 'zsh', label: 'zsh', status: 'not_installed', shellFound: true, compatible: true, canInstall: true }],
      },
    }),
    post: vi.fn(async () => ({})),
  };
  loadSlots(win);
  const root = win.document.getElementById('root');
  await win.ManagementPage.mount(root);

  const banner = root.querySelector('[data-managed-mobile-banner]');
  expect(banner).not.toBeNull();
  expect(banner.textContent).toContain('以下配置作用于宿主机（高风险运维操作）');
  const lineEditorPanel = root.querySelector('[data-management-panel="line-editor"]');
  expect(lineEditorPanel.hidden).toBe(true);
  expect(root.textContent).not.toContain('命令行原位编辑（桌面端）');
  dom.window.close();
});

it('suppresses #macos-perm-nudge-stack and hides remote Mac GUI action buttons in mobile read-only diagnostics', async () => {
  const macosJs = readFileSync('plugins/macos-permissions/client/js/macos-permissions.js', 'utf8');
  const macosCss = readFileSync('plugins/macos-permissions/client/css/macos-permissions.css', 'utf8');
  const samplePermStatus = {
    supported: true,
    tmuxFda: 'denied',
    panelFda: 'denied',
    appPath: '/Applications/Anymux.app',
    tmuxInstalledPath: '/opt/homebrew/bin/tmux',
    attribution: { state: 'unified', supported: true, live: { identifier: 'com.anymux.app' }, livePid: 1234 },
    guiSession: { supported: true, state: 'detached', tmuxManager: 'Background', panelManager: 'Aqua', detail: 'Background' },
    tccPrompt: { nudgePending: true, promptCount: 2 },
    permissions: {
      'full-disk-access': { status: 'denied', probed: true, detail: '未授权' },
      'automation': { status: 'not_determined', probed: true, detail: '待授权' },
      'accessibility': { status: 'denied', probed: true, detail: '未授权' },
    },
  };

  // Mobile: no floating nudges, read-only banner visible, remote Mac GUI buttons omitted, refresh stays active
  const mobileDom = new JSDOM('<div id="view"><div id="macos-permissions-root"></div></div>', { runScripts: 'outside-only', url: 'https://panel.test/' });
  const mWin = mobileDom.window;
  mWin.MobileUI = { isMobile: () => true };
  mWin.AppShell = { toast: vi.fn(), render: vi.fn() };
  mWin.Api = {
    get: vi.fn(async () => samplePermStatus),
    post: vi.fn(async () => ({})),
  };
  loadSlots(mWin);
  mWin.eval(macosJs);
  const mSection = mWin.PanelSlots.settingsSections.get('macos-permissions');
  const mView = mWin.document.getElementById('view');
  await mSection.mount(mView);

  expect(mWin.document.getElementById('macos-perm-nudge-stack')).toBeNull();
  expect(mWin.document.getElementById('macos-perm-nudge')).toBeNull();
  expect(mWin.document.getElementById('macos-session-nudge')).toBeNull();
  expect(mView.querySelector('[data-mp-mobile-readonly]')?.textContent).toContain('宿主机只读诊断（授权弹窗需在 Mac 本机屏幕操作）');
  expect(mView.querySelectorAll('[data-mp-request]')).toHaveLength(0);
  expect(mView.querySelectorAll('[data-mp-open]')).toHaveLength(0);
  expect(mView.querySelectorAll('[data-mp-reveal]')).toHaveLength(0);
  expect(mView.querySelector('[data-mp-refresh="1"]')).not.toBeNull();
  expect(mView.querySelectorAll('.macos-perm-row').length).toBeGreaterThan(0);

  // Clicking refresh still triggers status re-check
  mView.querySelector('[data-mp-refresh="1"]').click();
  await vi.waitFor(() => expect(mWin.Api.get).toHaveBeenCalledTimes(2));

  // Desktop: nudges and Mac GUI action buttons continue working normally
  const desktopDom = new JSDOM('<div id="view"><div id="macos-permissions-root"></div></div>', { runScripts: 'outside-only', url: 'https://panel.test/' });
  const dWin = desktopDom.window;
  dWin.MobileUI = { isMobile: () => false };
  dWin.AppShell = { toast: vi.fn(), render: vi.fn() };
  dWin.Api = { get: vi.fn(async () => samplePermStatus), post: vi.fn(async () => ({})) };
  loadSlots(dWin);
  dWin.eval(macosJs);
  await dWin.PanelSlots.settingsSections.get('macos-permissions').mount(dWin.document.getElementById('view'));
  expect(dWin.document.getElementById('macos-perm-nudge-stack')).not.toBeNull();
  expect(dWin.document.getElementById('macos-perm-nudge')).not.toBeNull();
  expect(dWin.document.getElementById('macos-session-nudge')).not.toBeNull();
  expect(dWin.document.querySelector('[data-mp-mobile-readonly]')).toBeNull();
  expect(dWin.document.querySelectorAll('[data-mp-open]').length).toBeGreaterThan(0);
  expect(dWin.document.querySelectorAll('[data-mp-request]').length).toBeGreaterThan(0);
  expect(dWin.document.querySelectorAll('[data-mp-reveal]').length).toBeGreaterThan(0);

  expect(macosCss).toMatch(/@media\s*\(max-width:\s*767px\)[\s\S]*\.macos-perm-nudge-stack\s*\{\s*display:\s*none;\s*\}/);

  mobileDom.window.close();
  desktopDom.window.close();
});

it('hardens mobile confirm fallback in macos-permissions, deferred blob revoke in panel-plugins, and anti-zoom fallback copy in managed-resources', async () => {
  // 1. macos-permissions confirmDialog prefers Blocks.ui.confirmAction over native window.confirm
  const macosJs = readFileSync('plugins/macos-permissions/client/js/macos-permissions.js', 'utf8');
  const mpDom = new JSDOM('<div id="view"><div id="macos-permissions-root"></div></div>', { runScripts: 'outside-only', url: 'https://panel.test/' });
  const mpWin = mpDom.window;
  mpWin.MobileUI = { isMobile: () => false };
  mpWin.AppShell = { toast: vi.fn(), render: vi.fn() };
  const blocksConfirm = vi.fn().mockResolvedValue(false);
  const nativeConfirm = vi.fn(() => true);
  mpWin.Blocks = { ui: { confirmAction: blocksConfirm } };
  mpWin.confirm = nativeConfirm;
  mpWin.Api = {
    get: vi.fn(async () => ({
      supported: true,
      tmuxFda: 'granted',
      panelFda: 'granted',
      appPath: '/Applications/Anymux.app',
      attribution: { state: 'mismatch', supported: true, live: { identifier: 'com.apple.Terminal' }, livePid: 1234 },
      guiSession: { supported: true, state: 'attached' },
      permissions: { 'full-disk-access': { status: 'granted', probed: true } },
    })),
    post: vi.fn(async () => ({})),
  };
  loadSlots(mpWin);
  mpWin.eval(macosJs);
  await mpWin.PanelSlots.settingsSections.get('macos-permissions').mount(mpWin.document.getElementById('view'));
  const restartBtn = mpWin.document.querySelector('[data-mp-restart-tmux="1"]');
  expect(restartBtn).not.toBeNull();
  restartBtn.click();
  await new Promise((r) => setTimeout(r, 0));
  expect(blocksConfirm).toHaveBeenCalledTimes(1);
  expect(nativeConfirm).not.toHaveBeenCalled();
  expect(mpWin.Api.post).not.toHaveBeenCalled();
  mpDom.window.close();

  // 2. panel-plugins delays URL.revokeObjectURL by 1500ms so iOS Safari finishes SKILL.md download
  vi.useFakeTimers();
  try {
    const ppDom = new JSDOM('<div id="root"></div>', { runScripts: 'outside-only', url: 'https://panel.test/' });
    const ppWin = ppDom.window;
    ppWin.AppShell = { escape: (s) => String(s ?? ''), toast: vi.fn() };
    const revokeSpy = vi.fn();
    ppWin.URL.createObjectURL = vi.fn(() => 'blob:skill-test');
    ppWin.URL.revokeObjectURL = revokeSpy;
    ppWin.Api = {
      get: vi.fn(async (path) => {
        if (path === '/api/plugins') {
          return { plugins: [{ id: 'tmux-agent', name: 'Tmux Agent', version: '0.1.0', description: 'test', installed: true, enabled: true }] };
        }
        if (path === '/api/plugins/tmux-agent/connection') {
          return { url: 'http://127.0.0.1/mcp', config: { transport: 'http' }, skill: '# Skill\n' };
        }
        return { runtime: { path: '/managed/tmux', available: true }, skills: [], instructions: [] };
      }),
      post: vi.fn(async () => ({})),
    };
    loadSlots(ppWin);
    const root = ppWin.document.getElementById('root');
    await ppWin.ManagementPage.mount(root);
    root.querySelector('[data-managed="connection"]').click();
    await vi.waitFor(() => expect(root.querySelector('[data-managed="download-skill"]')).not.toBeNull());
    root.querySelector('[data-managed="download-skill"]').click();
    expect(revokeSpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1500);
    expect(revokeSpy).toHaveBeenCalledWith('blob:skill-test');
    ppDom.window.close();
  } finally {
    vi.useRealTimers();
  }

  // 3. managed-resources fallback copy textarea sets 16px fontSize + inputmode="none" (prevents iOS zoom/keyboard)
  const mrDom = new JSDOM('<div id="root"></div>', { runScripts: 'outside-only', url: 'https://panel.test/' });
  const mrWin = mrDom.window;
  mrWin.AppShell = { escape: (s) => String(s ?? ''), toast: vi.fn() };
  Object.defineProperty(mrWin.navigator, 'clipboard', { value: undefined, configurable: true });
  let capturedTextarea = null;
  mrWin.document.execCommand = vi.fn(() => {
    capturedTextarea = mrWin.document.body.querySelector('textarea');
    return true;
  });
  mrWin.Api = {
    get: vi.fn(async (path) => path === '/api/plugins' ? { plugins: [] } : {
      runtime: { path: '/managed/tmux', available: true },
      skills: [],
      instructions: [],
      lineEditor: {
        supported: true,
        shells: [{
          shell: 'zsh',
          label: 'zsh',
          status: 'not_installed',
          shellFound: true,
          compatible: true,
          snippet: 'source /opt/anymux/line-editor.zsh',
          canInstall: true,
        }],
      },
    }),
    post: vi.fn(async () => ({})),
  };
  loadSlots(mrWin);
  const mrRoot = mrWin.document.getElementById('root');
  await mrWin.ManagementPage.mount(mrRoot);
  mrRoot.querySelector('[data-managed="copy-snippet"]').click();
  await vi.waitFor(() => expect(mrWin.document.execCommand).toHaveBeenCalledWith('copy'));
  expect(capturedTextarea).not.toBeNull();
  expect(capturedTextarea.style.fontSize).toBe('16px');
  expect(capturedTextarea.getAttribute('inputmode')).toBe('none');
  mrDom.window.close();
});

it('preserves scroll & wraps <pre> in panel-plugins, aligns coarse-landscape plugin CSS, and closes session-vault cleanly on hashchange (A-SHELL-5/6/9/16)', async () => {
  const mrCss = readFileSync('plugins/managed-resources/client/css/managed-resources.css', 'utf8');
  const spCss = readFileSync('plugins/session-protection/client/css/session-protection.css', 'utf8');
  const svCss = readFileSync('plugins/session-vault/client/css/session-vault.css', 'utf8');
  for (const css of [mrCss, spCss, svCss]) {
    expect(css).toContain('(pointer: coarse) and (max-height: 560px) and (max-width: 1023px)');
  }
  expect(mrCss).toContain('.managed-skill > div {');
  expect(mrCss).toContain('overflow-wrap: anywhere;');
  expect(svCss).not.toContain('width: 100vw;');
  expect(svCss).toContain('--mobile-viewport-height');

  // panel-plugins preserves .ms-content scrollTop across remount() and wraps long MCP config <pre>
  const ppDom = new JSDOM('<div class="ms-content"><div id="root"></div></div>', { runScripts: 'outside-only', url: 'https://panel.test/' });
  const ppWin = ppDom.window;
  ppWin.AppShell = { escape: (s) => String(s ?? ''), toast: vi.fn() };
  ppWin.Api = {
    get: vi.fn(async (path) => {
      if (path === '/api/plugins') {
        return { plugins: [{ id: 'tmux-agent', name: 'Tmux Agent', version: '0.1.0', description: 'test', installed: true, enabled: true }] };
      }
      if (path === '/api/plugins/tmux-agent/connection') {
        return { url: 'http://example.invalid/' + 'a'.repeat(120), config: { url: 'x'.repeat(100) }, skill: '# S' };
      }
      return { runtime: { path: '/managed/tmux', available: true }, skills: [], instructions: [] };
    }),
    post: vi.fn(async () => ({})),
  };
  loadSlots(ppWin);
  const content = ppWin.document.querySelector('.ms-content');
  const root = ppWin.document.getElementById('root');
  await ppWin.ManagementPage.mount(root);
  root.querySelector('[data-managed="connection"]').click();
  await vi.waitFor(() => expect(root.querySelector('[data-connection="tmux-agent"] pre')).not.toBeNull());
  const pre = root.querySelector('[data-connection="tmux-agent"] pre');
  expect(pre.getAttribute('style')).toContain('overflow-wrap:anywhere');

  content.scrollTop = 140;
  root.querySelector('[data-managed="plugin-disable"]').click();
  await vi.waitFor(() => expect(content.scrollTop).toBe(140));
  ppDom.window.close();

  // session-vault hashchange dismissal omits history.back
  const svDom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://panel.test/' });
  const svWin = svDom.window;
  svWin.innerWidth = 390;
  svWin.MobileUI = { isMobile: () => true };
  svWin.eval(readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8'));
  const removeSpy = vi.spyOn(svWin.AnymuxBackStack, 'remove');
  const backSpy = vi.spyOn(svWin.history, 'back');
  svWin.PanelSlots = {
    commands: { _c: [], register: (c) => svWin.PanelSlots.commands._c.push(c) },
  };
  svWin.Blocks = {
    ui: {
      currentContext: () => ({ serverId: 'local' }),
      client: () => ({ get: vi.fn(async () => ({ sessions: [], total: 0 })), post: vi.fn(async () => ({})) }),
    },
  };
  svWin.eval(readFileSync('plugins/session-vault/client/js/session-vault-ui.js', 'utf8'));
  svWin.PanelSlots.commands._c.find((c) => c.id === 'session-vault').run();
  expect(svWin.document.getElementById('sv-modal-backdrop')).not.toBeNull();
  svWin.dispatchEvent(new svWin.Event('hashchange'));
  expect(svWin.document.getElementById('sv-modal-backdrop')).toBeNull();
  expect(removeSpy).toHaveBeenCalledWith('session-vault-modal', expect.objectContaining({ syncHistory: false }));
  expect(backSpy).not.toHaveBeenCalled();
  svDom.window.close();
});
