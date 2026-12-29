import { clientPath } from '../helpers/pages.js';
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { loadSlots } from '../helpers/slots.js';

const scripts = ['router', 'store', 'app-shell', 'theme', 'servers']
  .map((name) => readFileSync(clientPath('js/' + name + '.js'), 'utf8'));
let dom;
afterEach(() => dom?.window.close());

function setup() {
  dom = new JSDOM('<header id="ms-topbar"><span id="ms-crumb"></span><h1 id="ms-page-title"></h1><div id="ms-top-actions"></div></header><main id="view"></main>', {
    url: 'https://servers-page.test/', runScripts: 'outside-only',
  });
  loadSlots(dom.window);
  scripts.forEach((source) => dom.window.eval(source));
  const win = dom.window;
  win.PerfPanel = { renderSkeleton: () => '<section>本机性能</section>' };
  win.Store.setServers([
    { id: 'local', name: '本机', kind: 'local', immutable: true },
    { id: 'remote', name: '开发机', kind: 'remote', address: { host: 'dev.test', port: 2222, user: 'dev' }, ssh: {} },
  ]);
  return { win, doc: win.document, Store: win.Store, Page: win.ServersPage };
}

function render(ctx, id, health, section = 'connection') {
  ctx.Store.setHealth(id, health);
  ctx.Store.setWorkspace(id, { provider: 'tmux', serverId: id, sessions: [] });
  ctx.doc.getElementById('view').innerHTML = ctx.Page.renderServer({ name: 'server', params: { serverId: id, section } });
  return ctx.doc.getElementById('view');
}

const checkedAt = '2026-10-21T10:00:00.000Z';

describe('ServersPage real connection facts and actions', () => {
  it.each(['unknown', 'checking', 'down', 'up'])('describes new-connection routing without claiming existing sockets switched (%s)', (status) => {
    const ctx = setup();
    const view = render(ctx, 'remote', { state: 'online', checkedAt, node: { installed: true }, capabilities: {},
      paths: { wanted: { terminal: 'mosh', api: 'ssh' }, terminal: status === 'up' ? 'mosh' : 'ssh', api: 'ssh',
        mosh: { status, reason: status === 'down' ? 'client_platform' : null } } });
    expect(view.textContent).toContain('新连接选路');
    expect(view.textContent).toContain('已有终端保持当前连接');
    if (status === 'unknown') expect(view.textContent).toContain('待首次连接验证');
    if (status === 'checking') expect(view.textContent).toContain('Mosh 验证中');
    if (status === 'down') expect(view.textContent).toContain('Hub 所在平台暂不支持 Mosh 客户端');
    if (status !== 'up') expect(view.textContent).not.toContain('终端 Mosh');
  });

  it('explains why basic mode does not adopt the saved Mosh/direct selection', () => {
    const ctx = setup();
    const view = render(ctx, 'remote', { state: 'online', checkedAt, node: { installed: false }, capabilities: {},
      paths: { wanted: { terminal: 'mosh', api: 'direct' }, terminal: 'ssh', api: 'ssh',
        mosh: { status: 'down', reason: 'node_not_installed' }, direct: { status: 'down', reason: 'node_not_installed' } } });
    expect(view.textContent).toContain('未安装面板服务，使用基础 SSH');
    expect(view.textContent).toContain('终端 SSH 隧道');
  });

  it('does not promise a new SSH terminal while an older Mosh client has unconfirmed cleanup', () => {
    const ctx = setup();
    const view = render(ctx, 'remote', { state: 'online', checkedAt, capabilities: {},
      paths: { terminal: 'ssh', api: 'ssh', mosh: { status: 'up', reason: null, fallbackReason: 'cleanup_unconfirmed' } } });
    expect(view.textContent).toContain('终端 暂不可用');
    expect(view.textContent).toContain('已有 Mosh 连接保持');
    expect(view.textContent).toContain('旧连接清理未确认');
    expect(view.textContent).not.toContain('终端 Mosh');
  });
  it('renders 4-group mobile settings home & slim subpages without 8-tab nav, slims server hero to 2-segment tabs, adds subpage back-bar and remote abnormal banner', () => {
    const ctx = setup();
    ctx.win.MobileUI = { isMobile: () => true };
    ctx.win.Auth = { getToken: () => 'tok-mobile', isSignedIn: () => true };
    ctx.win.PanelSlots.settingsSections.register({ id: 'roaming', label: '手机漫游', order: 20, render: () => '<div>roaming</div>' });
    ctx.win.PanelSlots.settingsSections.register({ id: 'scratch-drawer', label: '便签词典', order: 25, render: () => '<div>scratch</div>' });
    ctx.win.PanelSlots.settingsSections.register({ id: 'macos-permissions', label: 'macOS 权限', order: 28, render: () => '<div>perms</div>' });

    // Mobile #/settings home abolishes .mobile-settings-nav and renders 4 grouped sections
    ctx.doc.getElementById('view').innerHTML = ctx.Page.renderSettings({ name: 'settings', params: {} });
    expect(ctx.doc.querySelector('.mobile-settings-nav')).toBeNull();
    const home = ctx.doc.querySelector('.ms-mobile-settings-home');
    expect(home).not.toBeNull();
    const groupIds = [...home.querySelectorAll('[data-settings-group]')].map((el) => el.dataset.settingsGroup);
    expect(groupIds).toEqual(['general', 'account', 'host-advanced', 'about']);

    // General group lists appearance, terminal, workspace
    const generalSections = [...home.querySelectorAll('[data-settings-group="general"] [data-settings-section]')].map((b) => b.dataset.settingsSection);
    expect(generalSections).toEqual(['appearance', 'terminal', 'workspace']);
    // Account group exposes roaming, security, and top-level logout when signed in
    expect(home.querySelector('[data-settings-group="account"] [data-settings-section="roaming"]')).not.toBeNull();
    expect(home.querySelector('[data-settings-group="account"] [data-settings-section="security"]')).not.toBeNull();
    expect(home.querySelector('[data-settings-group="account"] [data-action="logout"]')).not.toBeNull();
    // Host & Advanced group is collapsed by default with host scope cue
    const hostFold = home.querySelector('details.ms-settings-host-fold');
    expect(hostFold).not.toBeNull();
    expect(hostFold.open).toBe(false);
    expect(hostFold.textContent).toContain('以下配置作用于宿主机');
    expect([...hostFold.querySelectorAll('[data-settings-section]')].map((b) => b.dataset.settingsSection))
      .toEqual(['management', 'scratch-drawer', 'macos-permissions']);

    // Mobile #/settings/appearance hides sidebar preview, sidebarTint, inactivePaneDim, JSON import/export, folds advanced optics, and aligns title
    ctx.win.Theme.setSurface({ mode: 'wallpaper' });
    ctx.doc.getElementById('view').innerHTML = ctx.Page.renderSettings({ name: 'settings', params: { section: 'appearance' } });
    expect(ctx.doc.querySelector('#view .intro h2').textContent).toBe('外观与主题');
    expect(ctx.doc.querySelector('.mobile-settings-nav')).toBeNull();
    expect(ctx.doc.querySelector('#appearance-live-preview .apv-sidebar')).toBeNull();
    expect(ctx.doc.querySelector('#appearance-live-preview .apv-pane.is-inactive')).toBeNull();
    expect(ctx.doc.querySelector('#surface-sidebarTint')).toBeNull();
    expect(ctx.doc.querySelector('#typo-inactivePaneDim')).toBeNull();
    expect(ctx.doc.querySelector('[data-action="toggle-import-theme"]')).toBeNull();
    expect(ctx.doc.querySelector('[data-action="export-theme-json"]')).toBeNull();
    const advDetails = ctx.doc.querySelector('details[data-disclosure="theme-advanced"]');
    expect(advDetails).not.toBeNull();
    expect(advDetails.open).toBe(false);
    expect(advDetails.querySelector('summary').textContent).toBe('高级自定义');

    // Mobile #/settings/terminal renders independent mobile terminal typography controls with device-scope note
    ctx.doc.getElementById('view').innerHTML = ctx.Page.renderSettings({ name: 'settings', params: { section: 'terminal' } });
    expect(ctx.doc.querySelector('#view .intro h2').textContent).toBe('终端与输入');
    expect(ctx.doc.getElementById('view').textContent).toContain('仅作用于本移动设备，不影响桌面端');
    expect(ctx.doc.querySelector('#typo-fontSize').value).toBe('13');
    expect(ctx.doc.querySelector('#typo-lineHeight').value).toBe('1.24');
    expect(ctx.doc.querySelector('#typo-inactivePaneDim')).toBeNull();
    expect(ctx.doc.querySelector('[data-action="reset-terminal-typography"]')).not.toBeNull();

    // Mobile #/settings/workspace aligns title, places 显示口径 before 桌面顶栏展示, and folds 15 providers into a disclosure
    ctx.doc.getElementById('view').innerHTML = ctx.Page.renderSettings({ name: 'settings', params: { section: 'workspace' } });
    expect(ctx.doc.querySelector('#view .intro h2').textContent).toBe('工作区与提醒');
    const quotaRows = [...ctx.doc.querySelectorAll('.agent-quota-settings .quota-setting-row')];
    expect(quotaRows[0].textContent).toContain('显示口径');
    expect(quotaRows[1].textContent).toContain('桌面顶栏展示');
    expect(quotaRows[1].textContent).toContain('仅影响桌面端顶栏');
    const providerFold = ctx.doc.querySelector('details.quota-providers-fold');
    expect(providerFold).not.toBeNull();
    expect(providerFold.open).toBe(false);
    expect(providerFold.querySelectorAll('[data-action="toggle-agent-quota-provider"]')).toHaveLength(15);

    // Mobile #/settings/security aligns title, pins Logout at top, and folds 6 read-only SSH policy rows
    ctx.doc.getElementById('view').innerHTML = ctx.Page.renderSettings({ name: 'settings', params: { section: 'security' } });
    expect(ctx.doc.querySelector('#view .intro h2').textContent).toBe('账户与安全');
    expect(ctx.doc.querySelector('.ms-mobile-account-card [data-action="logout"]')).not.toBeNull();
    const policyFold = ctx.doc.querySelector('details.security-policy-fold');
    expect(policyFold).not.toBeNull();
    expect(policyFold.open).toBe(false);
    expect(policyFold.textContent).toContain('SSH Agent');

    // Mobile #/settings/about aligns subpage title with Settings Home
    ctx.doc.getElementById('view').innerHTML = ctx.Page.renderSettings({ name: 'settings', params: { section: 'about' } });
    expect(ctx.doc.querySelector('#view .intro h2').textContent).toBe('关于 Anymux');

    // Mobile server hero is compact without giant workspace CTA or server-operations <details>
    const view = render(ctx, 'local', { state: 'online', checkedAt, facts: { platform: 'darwin', arch: 'arm64' }, capabilities: {} }, 'performance');
    expect(view.querySelector('.server-hero.is-mobile-compact')).not.toBeNull();
    expect(view.querySelector('.mobile-server-operations')).toBeNull();
    expect(view.querySelector('button[data-route="#/terminal/local"]')).toBeNull();
    expect(view.querySelector('.ms-mobile-conn-alert')).toBeNull();
    const mobileTabs = [...view.querySelectorAll('.tabs.is-mobile-segmented [role="tab"]')];
    expect(mobileTabs.map(tab => tab.textContent)).toEqual(['监控', 'Agent']);

    // Direct sessions/connection subpages render full content + back-to-monitor guide bar
    const connView = render(ctx, 'local', { state: 'online', checkedAt, capabilities: {} }, 'connection');
    expect(connView.querySelector('.tabs')).toBeNull();
    const subBar = connView.querySelector('.ms-mobile-subpage-bar[data-mobile-subpage="connection"]');
    expect(subBar).not.toBeNull();
    expect(subBar.querySelector('[data-route="#/servers/local/performance"]').textContent).toContain('返回监控');
    expect(connView.querySelector('.connection-local')).not.toBeNull();

    // Abnormal remote states show prominent repair banner on performance view
    for (const badHealth of [
      { state: 'offline', checkedAt, capabilities: {} },
      { state: 'auth_required', checkedAt, capabilities: {} },
      { state: 'host_key_error', checkedAt, capabilities: {} },
      { state: 'online', checkedAt, node: { installed: false }, capabilities: {} },
    ]) {
      const badView = render(ctx, 'remote', badHealth, 'performance');
      const banner = badView.querySelector('.ms-mobile-conn-alert');
      expect(banner).not.toBeNull();
      expect(banner.textContent).toContain('连接异常 · 修复连接');
      expect(banner.querySelector('[data-route="#/servers/remote/connection"]')).not.toBeNull();
    }
  });

  it('keeps one action group in the server hero, including empty performance pages', () => {
    const ctx = setup();
    for (const id of ['local', 'remote']) {
      const view = render(ctx, id, { state: 'online', checkedAt, capabilities: {} }, 'performance');
      expect(ctx.doc.getElementById('ms-top-actions').childElementCount).toBe(0);
      expect(view.querySelectorAll('[data-action="probe"]')).toHaveLength(1);
      expect(view.querySelectorAll('button[data-route="#/terminal/' + id + '"]')).toHaveLength(1);
      expect(view.querySelector('.hero-actions [data-action="probe"]')).not.toBeNull();
      expect(view.querySelectorAll('.hero-actions [data-action="detach-status"]')).toHaveLength(1);
      if (id === 'remote') {
        render(ctx, id, { state: 'unknown', capabilities: {} });
        expect(view.querySelectorAll('[data-action="edit-server"]')).toHaveLength(1);
      }
    }
  });

  it.each(['status', 'agents'])('retains the whole server panel without another detach button for standalone=%s', (standalone) => {
    const ctx = setup();
    ctx.win.history.replaceState(null, '', '/?standalone=' + standalone);
    for (const id of ['local', 'remote']) {
      const view = render(ctx, id, { state: 'online', checkedAt, capabilities: {} }, 'performance');
      expect(view.querySelector('.server-hero')).not.toBeNull();
      expect(view.querySelector('.tabs')).not.toBeNull();
      expect(view.querySelectorAll('[data-action="detach-status"]')).toHaveLength(0);
      expect(view.querySelector('[data-route="#/servers/' + id + '/performance"]')).not.toBeNull();
      expect(view.querySelector('[data-route="#/servers/' + id + '/connection"]')).not.toBeNull();
    }
  });

  it('shows measured local platform, tmux and metrics without SSH configuration or invented stages', () => {
    const ctx = setup();
    const view = render(ctx, 'local', { state: 'degraded', checkedAt,
      facts: { platform: 'darwin', arch: 'arm64', hostname: 'workstation' },
      capabilities: { ssh: { available: true, reason: 'local' }, tmux: { available: false, reason: 'command_not_found' }, metrics: { available: true } },
    });
    expect(view.querySelector('.connection-local')).not.toBeNull();
    expect(view.textContent).toContain('本机进程');
    expect(view.textContent).toContain('macOS');
    expect(view.textContent).toContain('arm64');
    expect(view.textContent).toContain('workstation');
    expect(view.textContent).toContain('未安装');
    expect(view.textContent).toContain('指标采集能力');
    expect(view.querySelectorAll('.timeline-row .check')).toHaveLength(1);
    expect(view.textContent).not.toMatch(/SSH 端口|SSH Port|SSH 握手|TCP 连接|身份认证|Username/);
  });

  it('keeps unmeasured local capabilities unknown rather than marking them successful or unavailable', () => {
    const ctx = setup();
    const view = render(ctx, 'local', { state: 'unknown', checkedAt: null,
      capabilities: { ssh: { available: false }, tmux: { available: false }, metrics: { available: false } },
    });
    const connection = view.querySelector('.connection-local');
    expect(connection.textContent).toContain('未检测');
    expect(connection.textContent).not.toMatch(/可用|成功|未安装|不可用/);
    expect(connection.querySelector('.check')).toBeNull();
  });

  it.each(['unknown', 'checking', 'offline', 'auth_required', 'host_key_error', 'disabled'])(
    'does not invent successful SSH stages for remote state %s', (state) => {
      const ctx = setup();
      const view = render(ctx, 'remote', { state, checkedAt: state === 'unknown' ? null : checkedAt, capabilities: {} });
      const connection = view.querySelector('.connection-remote');
      expect(connection.textContent).toContain('SSH 端口');
      expect(connection.textContent).toContain('2222');
      expect(connection.querySelector('.timeline').textContent).not.toMatch(/SSH 握手|TCP 连接|成功|已验证/);
      expect(connection.querySelector('.check')).toBeNull();
      if (state === 'host_key_error') expect(connection.querySelector('[data-action="scan-host-key"]')).not.toBeNull();
      if (state === 'auth_required') expect(connection.textContent).toContain('身份认证失败');
    },
  );

  it.each(['disabled', 'offline', 'auth_required', 'host_key_error'])(
    'does not render historical capability successes after the connection becomes %s', (state) => {
      const ctx = setup();
      const view = render(ctx, 'remote', { state, checkedAt, capabilities: {
        ssh: { available: true }, tmux: { available: true, version: '3.5a' }, metrics: { available: true },
      } });
      const timeline = view.querySelector('.connection-remote .timeline');
      expect(timeline.querySelector('.check')).toBeNull();
      expect(timeline.textContent).not.toMatch(/可用|已验证/);
      expect(timeline.textContent).toContain(state === 'disabled' ? '已停用' : '未取得结果');
    },
  );

  it('does not turn the retained capabilities green after an online workspace is disabled', async () => {
    const ctx = setup();
    ctx.Store.setHealth('remote', { state: 'online', checkedAt, capabilities: {
      ssh: { available: true }, tmux: { available: true, version: '3.5a' }, metrics: { available: true },
    } });
    ctx.win.eval(readFileSync('plugins/ui/client/js/ms-app.js', 'utf8'));
    ctx.win.Api = { workspaceUrl: () => '/stub', get: async () => {
      throw Object.assign(new Error('disabled'), { code: 'SERVER_DISABLED' });
    } };
    await ctx.win.MsApp.refreshWorkspace('remote');
    const health = ctx.win.AppShell.health('remote');
    expect(health.state).toBe('disabled');
    expect(health.capabilities.tmux.available).toBe(true);
    const view = render(ctx, 'remote', health);
    const timeline = view.querySelector('.connection-remote .timeline');
    expect(timeline.querySelector('.check')).toBeNull();
    expect([...timeline.querySelectorAll('small')].map((row) => row.textContent))
      .toEqual(['已停用', '已停用', '已停用', '已停用']);
  });

  it('only marks SSH verified when the health response explicitly reports a checked connection', () => {
    const ctx = setup();
    let view = render(ctx, 'remote', { state: 'online', checkedAt, capabilities: {} });
    expect(view.querySelector('.connection-remote').textContent).not.toContain('已验证');
    expect(view.querySelector('.connection-remote .check')).toBeNull();
    view = render(ctx, 'remote', { state: 'online', checkedAt,
      capabilities: { ssh: { available: true }, tmux: { available: true, version: '3.5a' }, metrics: { available: false } },
    });
    expect(view.querySelector('.connection-remote').textContent).toContain('已验证');
    expect(view.querySelector('.connection-remote').textContent).toContain('3.5a');
    // SSH tunnel, panel service and tmux; metrics stays unchecked.
    expect(view.querySelectorAll('.connection-remote .check')).toHaveLength(3);
  });

  it('leaves a missing SSH port unspecified instead of presenting 22 as an observed fact', () => {
    const ctx = setup();
    ctx.Store.setServers([{ id: 'remote', name: '未配置端口', kind: 'remote', address: { host: 'dev.test' }, ssh: {} }]);
    const view = render(ctx, 'remote', { state: 'unknown', capabilities: {} });
    const row = [...view.querySelectorAll('.detail-row')].find((element) => element.textContent.includes('SSH 端口'));
    expect(row.textContent).toContain('未配置');
    expect(row.textContent).not.toContain('22');
  });

  it('previews workbench semantic colors from the real theme registry', () => {
    const ctx = setup();
    ctx.doc.getElementById('view').innerHTML = ctx.Page.renderSettings();
    const card = ctx.doc.querySelector('[data-theme="aurora-starlight"]');
    const colors = ctx.win.Theme.getThemeList().find((theme) => theme.id === 'aurora-starlight').colors;
    const toRGB = (hex) => 'rgb(' + [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16)).join(', ') + ')';
    expect(card.querySelector('.theme-card-bar').style.background).toBe(toRGB(colors['--workspace-sidebar']));
    expect(card.querySelectorAll('.theme-card-bar span')[2].style.background).toBe(toRGB(colors['--workspace-accent']));
    expect(card.querySelector('.theme-card-name').textContent).toBe('极光星河');
  });
});

describe('ServersPage basic mode', () => {
  const basicHealth = {
    state: 'online',
    checkedAt,
    capabilities: { ssh: { available: true }, tmux: { available: true, version: '3.4' }, files: { available: false, reason: 'node_not_installed' } },
    workspace: { provider: 'tmux', transport: 'ssh', persistence: 'tmux' },
    node: { installed: false, posix: true, platform: 'linux' },
  };

  it('offers to install the panel instead of the machine pages', () => {
    const ctx = setup();
    for (const section of ['performance', 'agents']) {
      const view = render(ctx, 'remote', basicHealth, section);
      const card = view.querySelector('.install-node-card');
      expect(card).toBeTruthy();
      expect(card.textContent).toContain('远端 tmux 会话');
      expect(card.querySelector('[data-action="install-node"]').textContent).toContain('安装面板服务');
      expect(card.querySelector('[data-prepare-mosh]').checked).toBe(true);
      expect(view.textContent).not.toContain('本机性能');
    }
  });

  it('says hosted shells end with the client when there is no remote tmux', () => {
    const ctx = setup();
    const view = render(ctx, 'remote', { ...basicHealth, workspace: { provider: 'ssh', transport: 'ssh', persistence: 'process-memory' } }, 'performance');
    expect(view.querySelector('.install-node-card').textContent).toContain('客户端退出后结束');
  });

  it('shows the install offer and the panel state on the connection page', () => {
    const ctx = setup();
    const view = render(ctx, 'remote', basicHealth, 'connection');
    expect(view.querySelector('.install-node-card')).toBeTruthy();
    expect(view.textContent).toContain('未安装（基础模式）');
  });

  it('renders a running installation with its step and log tail, and no button', () => {
    const ctx = setup();
    ctx.win.MsApp = { installJob: () => ({ state: 'running', step: 'npm ci', log: ['>> unpack panel', '>> npm ci', 'added 120 packages'] }) };
    const card = render(ctx, 'remote', basicHealth, 'performance').querySelector('.install-node-card');
    expect(card.querySelector('.install-progress').textContent).toContain('npm ci');
    expect(card.querySelector('.install-log').textContent).toContain('added 120 packages');
    expect(card.querySelector('[data-action="install-node"]')).toBeNull();
  });

  it('asks to continue with a sudo password, or to retry after a failure', () => {
    const ctx = setup();
    ctx.win.MsApp = { installJob: () => ({ state: 'needs_password', log: [] }) };
    expect(render(ctx, 'remote', basicHealth, 'performance').querySelector('[data-action="install-node"]').textContent)
      .toContain('sudo 密码');
    ctx.win.MsApp = { installJob: () => ({ state: 'failed', error: { message: 'npm ci failed' }, log: [] }) };
    const card = render(ctx, 'remote', basicHealth, 'performance').querySelector('.install-node-card');
    expect(card.textContent).toContain('npm ci failed');
    expect(card.querySelector('[data-action="install-node"]').textContent).toContain('重试');
  });

  it('keeps the full pages for a server whose panel answers', () => {
    const ctx = setup();
    const view = render(ctx, 'remote', { ...basicHealth, node: { installed: true } }, 'performance');
    expect(view.querySelector('.install-node-card')).toBeNull();
    expect(view.textContent).toContain('本机性能');
  });
});

describe('ServersPage Mosh component management', () => {
  const healthy = { state: 'online', checkedAt, node: { installed: true }, capabilities: {} };

  it('shows installed server capability separately from UDP reachability', () => {
    const ctx = setup();
    const card = render(ctx, 'remote', { ...healthy, capabilities: { mosh: { available: true, version: '1.4.0' } } })
      .querySelector('.mosh-component-card');
    expect(card.textContent).toContain('组件就绪');
    expect(card.textContent).toContain('已安装 · 1.4.0');
    expect(card.textContent).toContain('不代表 UDP 已连通');
    expect(card.querySelector('[data-action="install-mosh"]')).toBeNull();
  });

  it('prepares the local Hub when only its client component is missing', () => {
    const ctx = setup();
    const card = render(ctx, 'local', { ...healthy, capabilities: { mosh: { available: true, version: '1.4.0' },
      moshClient: { available: false, reason: 'mosh_client_not_found' } } }).querySelector('.mosh-component-card');
    expect(card.textContent).toContain('Hub 客户端');
    expect(card.textContent).toContain('Hub 使用的 Mosh 客户端');
    expect(card.querySelector('[data-action="install-mosh"]')).not.toBeNull();
  });

  it('does not try to install an unsupported Windows Hub client when its server is ready', () => {
    const ctx = setup();
    const card = render(ctx, 'local', { ...healthy, capabilities: { mosh: { available: true, version: '1.4.0' },
      moshClient: { available: false, reason: 'client_platform' } } }).querySelector('.mosh-component-card');
    expect(card.textContent).toContain('当前 Windows Hub 不支持');
    expect(card.querySelector('[data-action="install-mosh"]')).toBeNull();
  });

  it('retains the running job log and prevents a second install', () => {
    const ctx = setup();
    ctx.win.MsApp = { installJob: () => ({ operation: 'mosh', state: 'running', step: '检查软件包', log: ['download <package>'], pollError: true }) };
    const card = render(ctx, 'remote', healthy).querySelector('.mosh-component-card');
    expect(card.querySelector('[role="status"]').textContent).toContain('检查软件包');
    expect(card.querySelector('.install-log').textContent).toContain('download <package>');
    expect(card.querySelector('.install-log').querySelector('package')).toBeNull();
    expect(card.textContent).toContain('已显示的进度会保留');
    expect(card.querySelector('[data-action="install-mosh"]')).toBeNull();
  });

  it.each(['failed', 'needs_password', 'maintenance_required', 'unsupported'])('gives a recovery action for component state %s', (state) => {
    const ctx = setup();
    ctx.win.MsApp = { installJob: () => ({ operation: 'mosh', state, log: [], error: { message: 'package check failed' } }) };
    const card = render(ctx, 'remote', healthy).querySelector('.mosh-component-card');
    expect(card.querySelector('[data-action="install-mosh"]')).not.toBeNull();
    if (state === 'maintenance_required') {
      expect(card.textContent).toContain('请安排维护后重新检查');
      expect(card.querySelector('button').textContent).toContain('维护后重新检查');
    }
  });

  it('shows a non-blocking warning when Node succeeded but optional Mosh needs attention', () => {
    const ctx = setup();
    ctx.win.MsApp = { installJob: () => ({ operation: 'node', state: 'succeeded', component: { result: 'maintenance_required' }, log: [] }) };
    const card = render(ctx, 'remote', healthy).querySelector('.mosh-component-card');
    expect(card.textContent).toContain('面板服务已安装，Mosh 尚未准备完成');
    expect(card.querySelector('[data-action="install-mosh"]')).not.toBeNull();
    expect(card.textContent).not.toContain('正在重新连接');
  });

  it('does not mistake a component success for a full panel installation', () => {
    const ctx = setup();
    ctx.win.MsApp = { installJob: () => ({ operation: 'mosh', state: 'succeeded', result: 'ready', log: [] }) };
    const card = ctx.Page._installCard({ id: 'remote' }, { node: { installed: false } });
    expect(card).not.toContain('安装完成');
    expect(card).toContain('安装面板服务');
  });

  it('shows Windows administrative recovery without a sudo prompt label', () => {
    const ctx = setup();
    ctx.win.MsApp = { installJob: () => ({ operation: 'mosh', state: 'maintenance_required', component: { reason: 'windows_admin_required' }, log: [] }) };
    const card = render(ctx, 'remote', { ...healthy, facts: { platform: 'windows' } }).querySelector('.mosh-component-card');
    expect(card.textContent).toContain('需要 Windows 管理员权限');
    expect(card.textContent).not.toContain('sudo 密码');
  });

  it('waits for a new capability snapshot after a successful preparation', () => {
    const ctx = setup();
    ctx.win.MsApp = { installJob: () => ({ operation: 'mosh', state: 'succeeded', result: 'ready', finishedAt: '2026-10-21T10:00:10.000Z', log: [] }) };
    const card = render(ctx, 'remote', { ...healthy, capabilities: { mosh: { available: false, reason: 'mosh_server_not_found' } } }).querySelector('.mosh-component-card');
    expect(card.textContent).toContain('更新检测中');
    expect(card.querySelector('[data-action="install-mosh"]')).toBeNull();
    const refreshed = render(ctx, 'remote', { ...healthy, checkedAt: '2026-10-21T10:00:30.000Z', capabilities: { mosh: { available: false, reason: 'mosh_server_unusable' } } }).querySelector('.mosh-component-card');
    expect(refreshed.textContent).toContain('当前检测尚未就绪');
    expect(refreshed.querySelector('[data-action="install-mosh"]')).not.toBeNull();
  });

  it('explains a shared runtime upgrade as maintenance while leaving SSH available', () => {
    const ctx = setup();
    ctx.win.MsApp = { installJob: () => ({ operation: 'mosh', state: 'maintenance_required', component: { reason: 'shared_runtime_upgrade_required' }, log: [] }) };
    const card = render(ctx, 'remote', healthy).querySelector('.mosh-component-card');
    expect(card.textContent).toContain('需要升级正在使用的共享运行组件');
    expect(card.textContent).toContain('现有 SSH 连接可继续使用');
    expect(card.textContent).not.toContain('shared_runtime_upgrade_required');
    expect(card.querySelector('[data-action="install-mosh"]').textContent).toContain('维护后重新检查');
  });

  it('explains an unusable noninteractive sudo policy without asking for the same password again', () => {
    const ctx = setup();
    ctx.win.MsApp = { installJob: () => ({ operation: 'mosh', state: 'maintenance_required', component: { reason: 'sudo_noninteractive_unavailable' }, log: [] }) };
    const card = render(ctx, 'remote', healthy).querySelector('.mosh-component-card');
    expect(card.textContent).toContain('密码已验证');
    expect(card.textContent).toContain('无需重复输入密码');
    expect(card.querySelector('[data-action="install-mosh"]').textContent).toContain('维护后重新检查');
  });

  it('gives a readable fallback for an unrecognized component failure reason', () => {
    const ctx = setup();
    ctx.win.MsApp = { installJob: () => ({ operation: 'mosh', state: 'failed', component: { reason: 'new_internal_reason' }, log: ['new_internal_reason'] }) };
    const card = render(ctx, 'remote', healthy).querySelector('.mosh-component-card');
    expect(card.querySelector('.install-progress').textContent).toContain('请查看安装日志');
    expect(card.querySelector('.install-progress').textContent).not.toContain('new_internal_reason');
    expect(card.querySelector('.install-log').textContent).toContain('new_internal_reason');
  });
});

describe('ServersPage Wave 2B cohesion, semantics and clutter purge', () => {
  it('renders accessible tabs, SVG timeline icons, danger delete button, and purged settings blurbs', () => {
    const ctx = setup();
    const view = render(ctx, 'remote', {
      state: 'online',
      checkedAt,
      capabilities: { ssh: { available: true }, tmux: { available: true, version: '3.5a' }, metrics: { available: false } },
    }, 'connection');

    const tablist = view.querySelector('.tabs[role="tablist"]');
    expect(tablist).not.toBeNull();
    const tabs = [...tablist.querySelectorAll('[role="tab"]')];
    expect(tabs.every((t) => t.getAttribute('type') === 'button')).toBe(true);
    expect(tabs.find((t) => t.classList.contains('active')).getAttribute('aria-selected')).toBe('true');
    expect(view.querySelectorAll('.timeline-row svg')).toHaveLength(4);
    expect(view.querySelector('.timeline').textContent).not.toMatch(/[✓△]/);
    expect(view.querySelector('[data-action="delete-server"]').classList.contains('danger')).toBe(true);
    expect(view.querySelector('[data-action="delete-server"]').getAttribute('type')).toBe('button');
    expect(view.textContent).toContain('主机');
    expect(view.textContent).toContain('用户名');

    // Local connection has no filler paragraph
    const localView = render(ctx, 'local', { state: 'online', checkedAt, capabilities: {} }, 'connection');
    expect(localView.textContent).not.toContain('直接读取本机运行状态');

    // Settings sections drop redundant intro blurbs and poetic theme descriptions
    for (const section of ['appearance', 'workspace', 'security', 'about']) {
      ctx.Page.settingsSection = section;
      ctx.doc.getElementById('view').innerHTML = ctx.Page.renderSettings();
      expect(ctx.doc.querySelector('#view .intro p')).toBeNull();
    }
    ctx.Page.settingsSection = 'appearance';
    ctx.doc.getElementById('view').innerHTML = ctx.Page.renderSettings();
    expect(ctx.doc.querySelector('.theme-card-description:not([hidden])')).toBeNull();
    expect(ctx.doc.querySelector('[data-appearance-card="theme"] .appearance-device-badge')).toBeNull();
    expect(ctx.doc.querySelector('.theme-card')?.getAttribute('type')).toBe('button');
    const workspaceCss = readFileSync(clientPath('css/workspace.css'), 'utf8');
    const mobileCss = readFileSync(clientPath('css/mobile.css'), 'utf8');
    expect(workspaceCss).toContain('.ms-app .theme-card-description[hidden] { display:none; }');
    expect(mobileCss).toContain('.ms-app .theme-card-description[hidden] { display:none; }');
    ctx.Page.updateAppearancePreview();
    const inactiveBg = ctx.doc.querySelector('#appearance-live-preview .apv-pane.is-inactive')?.style.background || '';
    expect(inactiveBg).not.toContain('#16161e');
    expect(inactiveBg).not.toContain('#1a1b26');

    ctx.Page.settingsSection = 'about';
    ctx.doc.getElementById('view').innerHTML = ctx.Page.renderSettings();
    expect(ctx.doc.getElementById('view').textContent).not.toContain('面向移动端友好的 tmux 会话管理界面');
  });

  it('uses --tc-bg/--tc-border/--theme-card-ink CSS custom properties on theme cards and exposes aria-pressed/switch states on settings toggles', () => {
    const ctx = setup();
    ctx.Page.settingsSection = 'appearance';
    ctx.doc.getElementById('view').innerHTML = ctx.Page.renderSettings();

    const card = ctx.doc.querySelector('.theme-card');
    expect(card).not.toBeNull();
    const styleAttr = card.getAttribute('style') || '';
    expect(styleAttr).toContain('--tc-bg:');
    expect(styleAttr).toContain('--tc-border:');
    expect(styleAttr).toContain('--theme-card-ink:');
    expect(styleAttr).not.toMatch(/(?:^|;)\s*background\s*:/);
    expect(styleAttr).not.toMatch(/(?:^|;)\s*border-color\s*:/);
    expect(card.hasAttribute('aria-pressed')).toBe(true);

    const modeBtns = [...ctx.doc.querySelectorAll('[data-action="set-theme-mode"]')];
    expect(modeBtns.length).toBeGreaterThan(0);
    expect(modeBtns.every((b) => b.hasAttribute('aria-pressed'))).toBe(true);

    const blinkBtn = ctx.doc.querySelector('[data-action="toggle-cursor-blink"]');
    expect(blinkBtn).not.toBeNull();
    expect(blinkBtn.getAttribute('role')).toBe('switch');
    expect(blinkBtn.hasAttribute('aria-checked')).toBe(true);

    ctx.Page.settingsSection = 'workspace';
    ctx.doc.getElementById('view').innerHTML = ctx.Page.renderSettings();
    const toggleBtns = [...ctx.doc.querySelectorAll('[data-action="toggle-monitor-page"]')];
    expect(toggleBtns.length).toBeGreaterThan(0);
    expect(toggleBtns.every((b) => b.getAttribute('role') === 'switch' && b.hasAttribute('aria-checked'))).toBe(true);
  });

  it('displays live local node version in About and supports roving tabindex + Arrow keyboard navigation on tabs', () => {
    const ctx = setup();
    ctx.Store.setHealth('local', { state: 'online', checkedAt, node: { version: '2.4.1' } });
    ctx.Page.settingsSection = 'about';
    ctx.doc.getElementById('view').innerHTML = ctx.Page.renderSettings();
    expect(ctx.doc.getElementById('view').textContent).toContain('v2.4.1');

    // Roving tabindex & ArrowLeft / ArrowRight on .tabs[role="tablist"]
    const view = render(ctx, 'local', { state: 'online', checkedAt, capabilities: {} }, 'overview');
    const tabs = [...view.querySelectorAll('.tabs[role="tablist"] [role="tab"]')];
    expect(tabs.length).toBeGreaterThanOrEqual(2);
    expect(tabs[0].getAttribute('tabindex')).toBe('0');
    expect(tabs[1].getAttribute('tabindex')).toBe('-1');

    tabs[0].focus();
    tabs[0].dispatchEvent(new ctx.win.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(ctx.doc.activeElement).toBe(tabs[1]);
    expect(tabs[1].getAttribute('tabindex')).toBe('0');
    expect(tabs[0].getAttribute('tabindex')).toBe('-1');

    tabs[1].dispatchEvent(new ctx.win.KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    expect(ctx.doc.activeElement).toBe(tabs[tabs.length - 1]);
    expect(tabs[tabs.length - 1].getAttribute('tabindex')).toBe('0');

    tabs[tabs.length - 1].dispatchEvent(new ctx.win.KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    expect(ctx.doc.activeElement).toBe(tabs[0]);
    expect(tabs[0].getAttribute('tabindex')).toBe('0');
  });

  it('enforces sticky tabs, safe-area padding, mobile modal clamping, 44px touch targets, and clean detail rows (A-SHELL-5/13/14/16)', () => {
    const mobileCss = readFileSync(clientPath('css/mobile.css'), 'utf8');
    const styleCss = readFileSync(clientPath('css/style.css'), 'utf8');

    // A-SHELL-5: modal rules moved out of max-width: 420px and use width:100% + --mobile-viewport-height
    expect(mobileCss).not.toMatch(/@media\s*\(max-width:\s*420px\)[\s\S]*?\.modal-overlay/);
    expect(mobileCss).toContain('.ms-modal-backdrop:has(.sv-modal,.wt-modal,.ports-modal,.auto-modal,.orch-modal)');
    expect(mobileCss).toContain('--mobile-viewport-height');

    // W3-VIS-5 + W3-CODEX-V15 + A-SHELL-13: cross-engine (Blink + WebKit) flush sticky tabs at top:0 with > .tabs padding reset, frosted wallpaper backing, and safe-area bottom padding
    expect(mobileCss).toContain('.ms-app .ms-content:has(> .tabs)');
    expect(mobileCss).toContain('margin-top:var(--ms-content-pad-top,20px)!important;');
    expect(mobileCss).toContain('margin-top:var(--ms-content-pad-top,16px)!important;');
    expect(mobileCss).toContain('top:0; z-index:20;');
    expect(mobileCss).toContain('margin:0 calc(-1 * var(--ms-content-pad-right,16px)) 20px calc(-1 * var(--ms-content-pad-left,16px));');
    expect(mobileCss).toContain('.status-standalone .ms-app .tabs { top:0; }');
    expect(mobileCss).toContain('html:is([data-wallpaper-active],[data-native-transparency],[data-backdrop-active]) .ms-app .tabs');
    expect(mobileCss).toContain('background:color-mix(in srgb,var(--workspace-bg) 95%,transparent);');
    expect(mobileCss).toContain('calc(24px + env(safe-area-inset-bottom,0px))');

    // A-SHELL-16: sub-44px mobile touch targets & wrapping fixes
    expect(mobileCss).toContain('.mobile-host-pill');
    expect(mobileCss).toContain('.tree-view-toggle.is-mobile-pill');
    expect(mobileCss).toContain('.quota-setting-row');
    expect(mobileCss).toContain('.wallpaper-toggle-inline');
    expect(mobileCss).toContain('.appearance-disclosure > summary');
    expect(mobileCss).toContain('.accent-color-input');
    expect(mobileCss).toContain('.theme-card-delete');
    expect(mobileCss).toContain('.wallpaper-delete-btn');
    expect(styleCss).toContain('minmax(0, 1fr)');
    expect(styleCss).toContain('overflow-wrap: anywhere');

    // W3-CODEX-V20 + V21: landscape safe-area gutters on full-width dialog/backdrop/workspace sheets
    expect(mobileCss).toContain('padding:12px max(16px,env(safe-area-inset-right,0px)) calc(12px + env(safe-area-inset-bottom,0px)) max(16px,env(safe-area-inset-left,0px));');
    expect(mobileCss).toContain('.ms-modal-backdrop:has(.sv-modal,.wt-modal,.ports-modal,.auto-modal,.orch-modal) .ms-dialog-head');
    expect(mobileCss).toContain('padding:12px max(16px,env(safe-area-inset-right,0px)) 12px max(16px,env(safe-area-inset-left,0px));');

    // A-SHELL-14: legacy .ah-activity-row selector removed from style.css mobile breakpoint
    expect(styleCss).not.toContain('.ah-activity-row > span:not(.ah-session-profile)');
  });
});
