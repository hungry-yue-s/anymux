// What the project manages on this machine, as two panels of the management
// centre (PanelSlots.managementPanels, plugins/ui/client/js/management-page.js):
// the tmux runtime with where its configuration is set, and the Agent Skills
// with the presentation-page skill. Both read /api/managed-resources.

(function (global) {
  'use strict';
  if (!global.PanelSlots) return;

  const esc = (text) => global.AppShell.escape(text);
  const api = '/api/managed-resources';
  const button = (label, action, extra = '') => '<button class="ms-btn" data-managed="' + action + '" ' + extra + '>' + esc(label) + '</button>';
  const statusNames = { running: '构建中', completed: '构建完成', failed: '构建失败', interrupted: '结果待核对' };
  const skillStates = {
    managed: '本项目管理',
    outdated: '需要更新链接',
    conflict: '同名路径由其他来源管理',
    not_installed: '未安装',
  };
  const skillActionLabel = (status) => (status === 'managed' ? '移除' : (status === 'outdated' ? '更新' : '安装'));
  const skillActionName = (status) => (status === 'managed' ? 'skill-uninstall' : 'skill-install');
  const skillRows = (skills) => skills.map((skill) => '<div class="managed-skill"><div><strong>' + esc(agentName(skill.target)) + ' · ' + esc(skill.name) + '</strong><small class="mono">'
    + esc(skill.path) + '</small><small>' + esc(skillStates[skill.status] || skill.status) + '</small></div>'
    + button(skillActionLabel(skill.status), skillActionName(skill.status), 'data-name="' + esc(skill.name) + '" data-target="' + esc(skill.target) + '"' + (skill.status === 'conflict' ? ' disabled' : '')) + '</div>').join('');

  function buildHtml(build) {
    return build ? '<p>' + esc(statusNames[build.status] || build.status) + (build.exitCode != null ? ' · exit ' + build.exitCode : '')
      + '</p><pre>' + esc(build.output || build.message || '') + '</pre>' : '';
  }

  // Both panels mount together: one request serves them (read-only, shared).
  // A write drops it, so what is shown after an action is read after it.
  let reading = null;
  function read() {
    if (!reading) {
      const request = global.Api.get(api).finally(() => { if (reading === request) reading = null; });
      reading = request;
    }
    return reading;
  }

  /** Reads the resources into `host`, or shows why not with a retry; null when it could not. */
  async function load(host, again) {
    host.innerHTML = '<p role="status">正在读取管理状态…</p>';
    try {
      const resources = await read();
      return host.isConnected ? resources : null;
    } catch (error) {
      if (host.isConnected) host.innerHTML = '<p role="alert">' + esc(error.message) + '</p>' + button('重试', 'refresh');
      host.onclick = again;
      return null;
    }
  }

  /** Runs an action button's request, then shows the panel again; a failure is reported on the page. */
  function actions(host, page, remount, run) {
    host.onclick = async (event) => {
      const target = event.target.closest('[data-managed]');
      if (!target || target.disabled) return;
      const action = target.dataset.managed;
      target.disabled = true;
      try {
        if (action === 'refresh') { await remount(); return; }
        reading = null;
        await run(action, target);
        reading = null;
        global.AppShell.toast(action === 'build' ? '构建已启动，可在此查看结果' : '操作完成');
        await remount();
      } catch (error) {
        // A filesystem error may interrupt a bulk operation after one install.
        reading = null;
        await remount();
        page.feedback(error.message);
        global.AppShell.toast(error.message);
      } finally { target.disabled = false; }
    };
  }

  async function mountTmux(host, page) {
    const remount = () => mountTmux(host, page);
    const resources = await load(host, remount);
    if (!resources) return;
    const runtime = resources.runtime;
    const sessionsRoute = global.Router ? global.Router.serialize({ name: 'server', params: { serverId: 'local', section: 'sessions' } }) : '';
    host.innerHTML = '<div class="section"><div class="section-head"><h3>tmux 运行时</h3>' + button('刷新状态', 'refresh') + '</div>'
      + '<div class="ms-card managed-card"><strong>' + esc(runtime.version || '尚未安装项目 tmux') + '</strong>'
      + '<p class="mono">' + esc(runtime.path) + '</p><p>' + (runtime.packaged
        ? '此 tmux 随桌面客户端提供，无需本机编译。请通过客户端更新运行时，现有个人 tmux 不会被替换。'
        : '从项目固定的 tmux 源码构建；保留上一版本供回退。更新不会重启正在运行的会话。') + '</p>'
      + '<div class="managed-actions">' + (runtime.buildSupported === false ? '' : button(runtime.available ? '重新构建 / 更新' : '构建并安装', 'build', runtime.build?.status === 'running' ? 'disabled' : ''))
      + (runtime.rollbackSupported === false ? '' : button('回退上一版本', 'rollback', runtime.build?.status === 'running' ? 'disabled' : '')) + '</div>'
      + '<div id="managed-build" aria-live="polite">' + buildHtml(runtime.build) + '</div></div></div>'
      + '<div class="section"><div class="section-head"><h3>tmux 配置</h3></div>'
      + '<div class="ms-card managed-card"><p>会话保护（自动保存、重启后恢复）、找回会话，以及面板需要的 tmux 设置，'
      + '都在每台服务器的“会话”页面里设置，远程服务器也一样。</p>'
      + (sessionsRoute ? '<button class="ms-btn" data-route="' + esc(sessionsRoute) + '">打开本机的会话页面</button>' : '') + '</div></div>';

    actions(host, page, remount, (action) => global.Api.post(api + '/tmux/' + action));

    if (runtime.build?.status === 'running') {
      const buildNode = host.querySelector('#managed-build');
      const poll = async () => {
        if (!buildNode.isConnected) return;
        try {
          const latest = await global.Api.get(api);
          if (!buildNode.isConnected) return;
          buildNode.innerHTML = buildHtml(latest.runtime.build);
          if (latest.runtime.build?.status === 'running') global.setTimeout(poll, 2000);
          else {
            host.querySelector('[data-managed="build"]').disabled = false;
            host.querySelector('[data-managed="rollback"]').disabled = false;
          }
        } catch (error) { buildNode.textContent = error.message; }
      };
      global.setTimeout(poll, 2000);
    }
  }

  const AGENT_NAMES = {
    universal: 'Universal (~/.agents)',
    codex: 'Codex',
    claude: 'Claude',
    qoder: 'Qoder',
    dsh: 'DeepSeek Harness',
    gemini: 'Gemini CLI',
  };
  const agentName = (target) => AGENT_NAMES[target] || target;
  const ruleStates = { managed: '已安装', outdated: '有新版本', conflict: '标记损坏，请手动检查', not_installed: '未安装' };

  /**
   * The agent-docs skill (across 6 targets) and its marked global instructions
   * rule (across 4 supported instruction files: Codex, Claude, Qoder, DSH).
   */
  function docsSection(resources) {
    const skills = resources.skills.filter((skill) => skill.name === 'agent-docs');
    const rules = resources.instructions || [];
    if (!skills.length && !rules.length) return '';
    const ruleByTarget = Object.fromEntries(rules.map((r) => [r.target, r]));
    const pairedTargets = rules.map((r) => r.target);
    const skillOnlyTargets = skills.map((s) => s.target).filter((t) => !ruleByTarget[t]);

    const pairedInstalled = (target) => {
      const sk = skills.find((s) => s.target === target);
      const rl = ruleByTarget[target];
      return Boolean(sk?.status === 'managed' && rl?.status === 'managed');
    };
    const pairedBlocked = (target) => {
      const sk = skills.find((s) => s.target === target);
      const rl = ruleByTarget[target];
      return sk?.status === 'conflict' || rl?.status === 'conflict';
    };

    const allSkillsManaged = skills.length > 0 && skills.every((s) => s.status === 'managed');
    const allRulesManaged = rules.length === 0 || rules.every((r) => r.status === 'managed');
    const allInstalled = allSkillsManaged && allRulesManaged;
    const anyBlocked = skills.some((s) => s.status === 'conflict') || rules.some((r) => r.status === 'conflict');

    const pairedRows = rules.map((rule) => {
      const skill = skills.find((s) => s.target === rule.target) || { status: 'not_installed', path: '' };
      const done = pairedInstalled(rule.target);
      const needsUpdate = !done && (skill.status === 'outdated' || rule.status === 'outdated' || skill.status === 'managed' || rule.status !== 'not_installed');
      const label = done ? '移除' : (needsUpdate ? '更新' : '安装');
      return '<div class="managed-skill"><div><strong>' + esc(agentName(rule.target)) + '</strong>'
        + '<small class="mono">' + esc(skill.path) + '</small><small>Skill：' + esc(skillStates[skill.status] || skill.status) + '</small>'
        + '<small class="mono">' + esc(rule.path) + '</small><small>常驻规则：' + esc(ruleStates[rule.status] || rule.status) + '</small></div>'
        + button(label, done ? 'docs-uninstall' : 'docs-install', 'data-name="agent-docs" data-target="' + esc(rule.target) + '"' + (pairedBlocked(rule.target) ? ' disabled' : '')) + '</div>';
    }).join('');

    const extraRows = skillOnlyTargets.map((target) => {
      const skill = skills.find((s) => s.target === target);
      if (!skill) return '';
      return '<div class="managed-skill"><div><strong>' + esc(agentName(target)) + '</strong>'
        + '<small class="mono">' + esc(skill.path) + '</small><small>Skill：' + esc(skillStates[skill.status] || skill.status) + '（仅安装 Skill）</small></div>'
        + button(skillActionLabel(skill.status), skillActionName(skill.status), 'data-name="agent-docs" data-target="' + esc(target) + '"' + (skill.status === 'conflict' ? ' disabled' : '')) + '</div>';
    }).join('');

    return '<div class="section"><div class="section-head"><h3>Agent 文档分窗与主题适配</h3></div><div class="ms-card managed-card">'
      + '<p>涵盖长文档右侧分窗、草稿与项目文档放置、<code>git show --background</code> 交付，以及个人报告/可视化 HTML 的 <code>--pp-*</code> 主题配色接入。'
      + '没有指定位置的草稿写入项目内 <span class="mono">.anymux/docs/</span>（不进 git），面板发现文件变更后自动刷新；HTML 主题按需加载 <code>agent-docs --reference html-theme</code>。</p>'
      + '<p>同时为 ' + esc(pairedTargets.map(agentName).join('、')) + ' 的全局指令写入带标记的常驻规则（修改前备份；移除只删标记段），并为 '
      + esc(skillOnlyTargets.map(agentName).join('、')) + ' 安装对应 Skill 链接。开启新会话后生效。</p>'
      + '<p>规则里的命令：<span class="mono">' + esc(resources.cli || '') + '</span></p>'
      + '<div class="managed-actions">' + button(allInstalled ? '从全部 Agent 移除' : '为全部 Agent 安装 / 更新', allInstalled ? 'docs-uninstall' : 'docs-install',
        'data-name="agent-docs" data-target="all"' + (anyBlocked ? ' disabled' : '')) + '</div>'
      + pairedRows + extraRows + '</div></div>';
  }

  function anymuxSkillsSection(resources) {
    const anymuxSkills = resources.skills.filter((skill) => skill.name === 'anymux');
    if (!anymuxSkills.length) return '';
    const allInstalled = anymuxSkills.every((skill) => skill.status === 'managed');
    const anyBlocked = anymuxSkills.some((skill) => skill.status === 'conflict');
    const needsUpdate = !allInstalled && anymuxSkills.some((skill) => skill.status === 'outdated');
    const bulkLabel = allInstalled ? '从全部 Agent 移除' : (needsUpdate ? '为全部 Agent 更新' : '为全部 Agent 安装');
    return '<div class="section"><div class="section-head"><h3>AnyMux 技能</h3></div><div class="ms-card managed-card">'
      + '<p>统一覆盖 Anymux CLI、tmux 工作区操作、多 Agent 编排（<code>worker</code> / <code>mail</code> / <code>gate</code>）、Git Worktree、定时任务、富窗格与宿主机维护。'
      + '采用主指南 + 按需 reference 分层加载，已有同名个人目录不会被覆盖。</p>'
      + '<div class="managed-actions">' + button(bulkLabel,
        allInstalled ? 'skill-uninstall' : 'skill-install',
        'data-name="anymux" data-target="all"' + (anyBlocked ? ' disabled' : '')) + '</div>'
      + skillRows(anymuxSkills)
      + '</div></div>';
  }

  function hooksSection(resources) {
    const info = resources.agentHooks;
    if (!info || !Array.isArray(info.agents)) return '';
    const hookStateText = {
      installed: '已安装',
      outdated: '待升级',
      partial: '部分缺失',
      not_installed: '未安装',
      disabled: '已禁用',
      error: '配置异常',
    };
    const detected = info.agents.filter((a) => a.cliFound);
    const allInstalled = detected.length > 0 && detected.every((a) => a.state === 'installed');
    const anyPresent = info.agents.some((a) => a.state === 'installed' || a.state === 'outdated' || a.state === 'partial');
    const rows = info.agents.map((a) => {
      const cliBadge = a.cliFound
        ? '已检测到 CLI' + (a.cliPath ? ' · ' + a.cliPath : '')
        : '未检测到 CLI';
      const actionLabel = a.state === 'installed' ? '移除' : (a.state === 'outdated' || a.state === 'partial' ? '更新' : '安装');
      const actionVerb = a.state === 'installed' ? 'hooks-uninstall' : 'hooks-install';
      return '<div class="managed-skill"><div><strong>' + esc(a.label || a.agent) + '</strong>'
        + '<small class="mono">' + esc(a.configPath) + '</small>'
        + '<small>' + esc(cliBadge) + ' · 状态：' + esc(hookStateText[a.state] || a.state)
        + (a.totalEvents ? '（' + esc(String(a.installedEvents ?? 0)) + '/' + esc(String(a.totalEvents)) + '）' : '')
        + (a.detail ? ' · ' + esc(a.detail) : '') + '</small></div>'
        + button(actionLabel, actionVerb, 'data-hook-target="' + esc(a.agent) + '"') + '</div>';
    }).join('');

    return '<div class="section"><div class="section-head"><h3>Agent 状态 Hook（自动托管）</h3></div><div class="ms-card managed-card">'
      + '<p>面板启动时会自动扫描本机已安装的 Agent CLI，并将实时生命周期（运行中 / 子代理 / 模型 / 等待确认 / 完成 / 失败）与零配置侧边栏检测融合。</p>'
      + '<p>路由脚本独立落在稳定路径：<span class="mono">' + esc(info.scriptPath || '') + '</span>（不随发版目录失效）。</p>'
      + '<label class="managed-toggle"><input type="checkbox" data-managed="hooks-auto" ' + (info.autoInstall !== false ? 'checked' : '') + '>'
      + '<span>启动时自动为已检测到的 Agent 安装并维护状态 Hook</span></label>'
      + '<div class="managed-actions">'
      + button(allInstalled ? '重新同步全部' : '一键同步/安装', 'hooks-install', 'data-hook-target="all"')
      + (anyPresent ? button('全部移除', 'hooks-uninstall', 'data-hook-target="all"') : '')
      + '</div>'
      + rows + '</div></div>';
  }

  async function runDocs(action, target) {
    const verb = action === 'docs-install' ? 'install' : 'uninstall';
    await global.Api.post(api + '/skills/agent-docs/' + target + '/' + verb);
    await global.Api.post(api + '/instructions/' + target + '/' + verb);
  }

  async function mountSkills(host, page) {
    const remount = () => mountSkills(host, page);
    const resources = await load(host, remount);
    if (!resources) return;
    host.innerHTML = hooksSection(resources)
      + docsSection(resources)
      + anymuxSkillsSection(resources);

    host.onchange = async (event) => {
      const box = event.target.closest('input[data-managed="hooks-auto"]');
      if (!box) return;
      box.disabled = true;
      try {
        reading = null;
        await global.Api.post(api + '/hooks/settings', { autoInstall: Boolean(box.checked) });
        reading = null;
        global.AppShell.toast(box.checked ? '已开启自动托管并同步 Hook' : '已关闭自动托管并清理 Anymux Hook');
        await remount();
      } catch (error) {
        reading = null;
        await remount();
        page.feedback(error.message);
        global.AppShell.toast(error.message);
      } finally { box.disabled = false; }
    };

    actions(host, page, remount, (action, target) => {
      if (action === 'hooks-install' || action === 'hooks-uninstall') {
        const hookTarget = target.dataset.hookTarget || 'all';
        return global.Api.post(api + '/hooks/' + hookTarget + '/' + (action === 'hooks-install' ? 'install' : 'uninstall'));
      }
      if (action.startsWith('docs-')) return runDocs(action, target.dataset.target);
      return global.Api.post(api + '/skills/' + target.dataset.name + '/' + target.dataset.target + '/' + action.slice(6));
    });
  }

  global.PanelSlots.managementPanels.register({ id: 'tmux', order: 10, mount: mountTmux });
  global.PanelSlots.managementPanels.register({ id: 'skills', order: 30, mount: mountSkills });
})(typeof window !== 'undefined' ? window : globalThis);
