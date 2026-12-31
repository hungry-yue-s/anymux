// What the project manages on this machine, as panels of the management
// centre (PanelSlots.managementPanels, plugins/ui/client/js/management-page.js):
// the tmux runtime, desktop shell line-editor integration, and the Agent Skills
// with the presentation-page skill. All share one read of /api/managed-resources.

(function (global) {
  'use strict';
  if (!global.PanelSlots) return;

  const esc = (text) => global.AppShell.escape(text);
  const escAttr = (text) => String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const api = '/api/managed-resources';
  const button = (label, action, extra = '', variant = '') => '<button type="button" class="ms-btn'
    + (variant ? ' ' + variant : '') + '" data-managed="' + action + '"'
    + (extra ? ' ' + extra : '') + '>' + esc(label) + '</button>';
  const badge = (label, tone) => '<span class="ms-badge ' + tone + '">' + esc(label) + '</span>';
  const statusNames = { running: '构建中', completed: '构建完成', failed: '构建失败', interrupted: '结果待核对' };
  const skillStates = {
    managed: '已安装',
    outdated: '可更新',
    conflict: '路径冲突',
    not_installed: '未安装',
  };
  const lineEditorStates = {
    managed: '已导入',
    external: '已手动配置',
    outdated: '可更新',
    not_installed: '未导入',
    conflict: '配置冲突',
  };
  const statusTone = (status) => {
    if (status === 'managed' || status === 'installed') return 'green';
    if (status === 'outdated' || status === 'partial') return 'yellow';
    if (status === 'conflict' || status === 'error') return 'red';
    return 'muted';
  };
  const skillActionLabel = (status) => (status === 'managed' ? '移除' : (status === 'outdated' ? '更新' : '安装'));
  const skillActionName = (status) => (status === 'managed' ? 'skill-uninstall' : 'skill-install');
  const skillActionVariant = (status) => (status === 'managed' ? 'danger' : '');
  const skillRows = (skills) => skills.map((skill) => '<div class="managed-skill"><div>'
    + '<div class="managed-skill-head"><strong>' + esc(agentName(skill.target)) + ' · ' + esc(skill.name) + '</strong>'
    + badge(skillStates[skill.status] || skill.status, statusTone(skill.status)) + '</div>'
    + '<small class="mono">' + esc(skill.path) + '</small></div>'
    + button(
      skillActionLabel(skill.status),
      skillActionName(skill.status),
      'data-name="' + esc(skill.name) + '" data-target="' + esc(skill.target) + '"' + (skill.status === 'conflict' ? ' disabled' : ''),
      skillActionVariant(skill.status),
    ) + '</div>').join('');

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
      host.onclick = (event) => {
        if (event.target.closest('[data-managed="refresh"]')) again();
      };
      return null;
    }
  }

  async function confirmDestructive(options) {
    if (typeof global.showConfirm === 'function') return Boolean(await global.showConfirm(options));
    if (global.Blocks && global.Blocks.ui && typeof global.Blocks.ui.confirmAction === 'function') {
      return Boolean(await global.Blocks.ui.confirmAction({
        title: options.title,
        message: options.message,
        confirmLabel: options.confirmText,
        danger: options.danger,
      }));
    }
    return true;
  }

  function confirmationForAction(action, target) {
    if (action === 'rollback') {
      return {
        title: '回退 tmux 运行时',
        message: '确定将项目 tmux 运行时回退到上一版本？',
        confirmText: '回退',
        danger: true,
      };
    }
    if (action === 'docs-uninstall' && target.dataset.target === 'all') {
      return {
        title: '从全部 Agent 移除',
        message: '将从全部已托管 Agent 移除 anymux-view 技能与全局指令规则。',
        confirmText: '全部移除',
        danger: true,
      };
    }
    if (action === 'skill-uninstall' && target.dataset.target === 'all') {
      return {
        title: '从全部 Agent 移除',
        message: '将从全部已托管 Agent 移除 ' + (target.dataset.name || '技能') + '。',
        confirmText: '全部移除',
        danger: true,
      };
    }
    if (action === 'hooks-uninstall' && target.dataset.hookTarget === 'all') {
      return {
        title: '移除全部 Agent 状态 Hook',
        message: '将从全部已检测 Agent 移除 Anymux 状态 Hook。',
        confirmText: '全部移除',
        danger: true,
      };
    }
    return null;
  }

  async function copyText(text) {
    if (!text) return false;
    if (global.navigator && global.navigator.clipboard && typeof global.navigator.clipboard.writeText === 'function') {
      try {
        await global.navigator.clipboard.writeText(text);
        return true;
      } catch (_error) { /* fall through to textarea copy */ }
    }
    try {
      const textarea = global.document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.setAttribute('inputmode', 'none');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      textarea.style.fontSize = '16px';
      global.document.body.appendChild(textarea);
      textarea.select();
      const copied = Boolean(global.document.execCommand && global.document.execCommand('copy'));
      textarea.remove();
      return copied;
    } catch (_error) {
      return false;
    }
  }

  /** Runs an action button's request, then shows the panel again; a failure is reported on the page. */
  function actions(host, page, remount, run) {
    host.onclick = async (event) => {
      const target = event.target.closest('[data-managed]');
      if (!target || target.disabled) return;
      const action = target.dataset.managed;
      if (action === 'copy-snippet') {
        const copied = await copyText(target.dataset.snippet || '');
        global.AppShell.toast(copied ? '已复制命令' : '复制失败，请手动复制');
        return;
      }
      target.disabled = true;
      try {
        if (action === 'refresh') { await remount(); return; }
        if (action === 'anymux-verify') {
          reading = null;
          const fresh = await read();
          const summary = summarizeAnymuxVerify(fresh);
          page.feedback(summary);
          global.AppShell.toast(summary);
          reading = Promise.resolve(fresh);
          try {
            await remount();
          } finally {
            reading = null;
          }
          return;
        }
        const confirmOpts = confirmationForAction(action, target);
        if (confirmOpts && !await confirmDestructive(confirmOpts)) return;
        reading = null;
        await run(action, target);
        reading = null;
        const message = action === 'build'
          ? '构建已启动，可在此查看结果'
          : action === 'line-editor-install'
            ? '已导入，新开窗格生效'
            : action === 'line-editor-uninstall'
              ? '已移除'
              : action === 'anymux-sync'
                ? '已同步 anymux Skill 与全局指令'
                : action === 'anymux-sync-rules'
                  ? '已同步全局指令'
                  : '操作完成';
        global.AppShell.toast(message);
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
      + '<div class="ms-card managed-card">'
      + '<div class="managed-skill-head"><strong>' + esc(runtime.version || '尚未安装项目 tmux') + '</strong>'
      + badge(runtime.available ? '就绪' : '未安装', runtime.available ? 'green' : 'yellow') + '</div>'
      + '<p class="mono">' + esc(runtime.path) + '</p><p>' + (runtime.packaged
        ? '随桌面客户端内置，更新客户端即可升级，不影响系统 tmux。'
        : '由固定源码构建并保留回退版本；更新不重启运行中的会话。') + '</p>'
      + '<div class="managed-actions">' + (runtime.buildSupported === false ? '' : button(runtime.available ? '重新构建 / 更新' : '构建并安装', 'build', runtime.build?.status === 'running' ? 'disabled' : ''))
      + (runtime.rollbackSupported === false ? '' : button('回退上一版本', 'rollback', runtime.build?.status === 'running' ? 'disabled' : '', 'danger')) + '</div>'
      + '<div id="managed-build" aria-live="polite">' + buildHtml(runtime.build) + '</div></div></div>'
      + '<div class="section"><div class="section-head"><h3>tmux 配置</h3></div>'
      + '<div class="ms-card managed-card"><p>会话保护、快照恢复与 tmux 基础设置在各服务器的「会话」页面管理。</p>'
      + (sessionsRoute ? '<button type="button" class="ms-btn" data-route="' + esc(sessionsRoute) + '">打开本机会话页面</button>' : '') + '</div></div>';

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
            const buildBtn = host.querySelector('[data-managed="build"]');
            const rbBtn = host.querySelector('[data-managed="rollback"]');
            if (buildBtn) buildBtn.disabled = false;
            if (rbBtn) rbBtn.disabled = false;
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
  const ruleStates = { managed: '已安装', outdated: '可更新', conflict: '标记异常', not_installed: '未安装' };

  /**
   * The anymux-view skill (across 6 targets) and its marked global instructions
   * rule (across 4 supported instruction files: Codex, Claude, Qoder, DSH).
   */
  function docsSection(resources) {
    const skills = resources.skills.filter((skill) => skill.name === 'anymux-view');
    const rules = resources.instructions || [];
    if (!skills.length && !rules.length) return '';
    const ruleByTarget = Object.fromEntries(rules.map((r) => [r.target, r]));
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
      return '<div class="managed-skill"><div>'
        + '<div class="managed-skill-head"><strong>' + esc(agentName(rule.target)) + '</strong>'
        + badge('Skill ' + (skillStates[skill.status] || skill.status), statusTone(skill.status))
        + badge('规则 ' + (ruleStates[rule.status] || rule.status), statusTone(rule.status)) + '</div>'
        + '<small class="mono">' + esc(skill.path) + '</small>'
        + '<small class="mono">' + esc(rule.path) + '</small></div>'
        + button(label, done ? 'docs-uninstall' : 'docs-install', 'data-name="anymux-view" data-target="' + esc(rule.target) + '"' + (pairedBlocked(rule.target) ? ' disabled' : ''), done ? 'danger' : '') + '</div>';
    }).join('');

    const extraRows = skillOnlyTargets.map((target) => {
      const skill = skills.find((s) => s.target === target);
      if (!skill) return '';
      return '<div class="managed-skill"><div>'
        + '<div class="managed-skill-head"><strong>' + esc(agentName(target)) + '</strong>'
        + badge(skillStates[skill.status] || skill.status, statusTone(skill.status)) + '</div>'
        + '<small class="mono">' + esc(skill.path) + '</small></div>'
        + button(skillActionLabel(skill.status), skillActionName(skill.status), 'data-name="anymux-view" data-target="' + esc(target) + '"' + (skill.status === 'conflict' ? ' disabled' : ''), skillActionVariant(skill.status)) + '</div>';
    }).join('');

    return '<div class="section"><div class="section-head"><h3>Anymux 视图与可视化（文档 · 图表 · 主题适配）</h3></div><div class="ms-card managed-card">'
      + '<p>管理右侧分窗文档、10 类交互架构图、结构化讲解页、HTML 主题适配与全局常驻规则（写入前自动备份，自动迁移旧版 agent-docs，新会话生效）。</p>'
      + (resources.cli ? '<p class="managed-skill-meta">命令：<span class="mono">' + esc(resources.cli) + '</span></p>' : '')
      + '<div class="managed-actions">' + button(
        allInstalled ? '从全部 Agent 移除' : '为全部 Agent 安装 / 更新',
        allInstalled ? 'docs-uninstall' : 'docs-install',
        'data-name="anymux-view" data-target="all"' + (anyBlocked ? ' disabled' : ''),
        allInstalled ? 'danger' : '',
      ) + '</div>'
      + pairedRows + extraRows + '</div></div>';
  }

  function summarizeAnymuxVerify(resources) {
    const paneUri = resources && resources.paneUri;
    const cliOk = paneUri?.cli ? Boolean(paneUri.cli.ready) : Boolean(resources?.cli);
    const anymuxSkills = (resources?.skills || []).filter((s) => s.name === 'anymux');
    const skillsOk = paneUri?.skills
      ? Boolean(paneUri.skills.ready)
      : (anymuxSkills.length > 0 && anymuxSkills.every((s) => s.status === 'managed'));
    const rules = resources?.instructions || [];
    const rulesOk = paneUri?.instructions
      ? Boolean(paneUri.instructions.ready)
      : (rules.length > 0 && rules.every((r) => r.status === 'managed'));
    const scheme = paneUri?.urlScheme;
    const schemeNote = !scheme || !scheme.supported
      ? ''
      : (scheme.registered
        ? '，macOS URL Scheme 已注册'
        : (scheme.sourceDeclared ? '，macOS URL Scheme 仅源码声明' : '，macOS URL Scheme 未注册'));
    if (cliOk && skillsOk && rulesOk) {
      return '校验通过：anymux Skill、全局指令与 CLI 解析就绪' + schemeNote;
    }
    return '校验完成：' + [
      cliOk ? 'CLI 就绪' : 'CLI 异常',
      skillsOk ? 'anymux 已同步' : 'anymux 待同步',
      rulesOk ? '全局指令已同步' : '全局指令待同步',
    ].join('，') + schemeNote;
  }

  function anymuxSkillsSection(resources) {
    const anymuxSkills = resources.skills.filter((skill) => skill.name === 'anymux');
    if (!anymuxSkills.length) return '';
    const paneUri = resources.paneUri || null;
    const rules = resources.instructions || [];
    const allInstalled = anymuxSkills.every((skill) => skill.status === 'managed');
    const anyBlocked = anymuxSkills.some((skill) => skill.status === 'conflict');
    const needsUpdate = !allInstalled && anymuxSkills.some((skill) => skill.status === 'outdated');
    const bulkLabel = allInstalled ? '从全部 Agent 移除' : (needsUpdate ? '为全部 Agent 更新' : '为全部 Agent 安装');

    const rulesBlocked = rules.some((r) => r.status === 'conflict') || (paneUri?.instructions?.conflict > 0);
    const rulesOutdated = rules.some((r) => r.status === 'outdated') || (paneUri?.instructions?.outdated > 0);
    const rulesTotal = paneUri?.instructions?.total ?? rules.length;
    const rulesInstalled = paneUri?.instructions?.installed ?? rules.filter((r) => r.status === 'managed').length;
    const rulesReady = rulesTotal > 0 && rulesInstalled === rulesTotal && !rulesBlocked && !rulesOutdated;
    const syncLabel = (allInstalled && rulesReady) ? '重新同步' : '一键更新 / 同步';

    const statusRows = [];
    const cliCmd = paneUri?.cli?.command || resources.cli || '';
    if (paneUri?.cli || cliCmd) {
      const cliReady = paneUri?.cli ? Boolean(paneUri.cli.ready) : Boolean(cliCmd);
      statusRows.push('<div class="managed-skill"><div>'
        + '<div class="managed-skill-head"><strong>CLI · anymux://pane/&lt;serverId&gt;/&lt;paneNum&gt;</strong>'
        + badge(cliReady ? '就绪' : '异常', cliReady ? 'green' : 'red') + '</div>'
        + (cliCmd ? '<small class="mono">' + esc(cliCmd) + '</small>' : '')
        + '</div></div>');
    }

    if (rulesTotal > 0) {
      const rulesBadgeText = rulesBlocked
        ? '标记异常'
        : (rulesReady
          ? '已同步 ' + String(rulesInstalled) + '/' + String(rulesTotal)
          : (rulesOutdated || rulesInstalled > 0
            ? '可更新 ' + String(rulesInstalled) + '/' + String(rulesTotal)
            : '未配置'));
      const rulesTone = rulesBlocked ? 'red' : (rulesReady ? 'green' : (rulesOutdated || rulesInstalled > 0 ? 'yellow' : 'muted'));
      const targetNames = rules.map((r) => agentName(r.target)).join(' · ');
      statusRows.push('<div class="managed-skill"><div>'
        + '<div class="managed-skill-head"><strong>全局指令（CLI 入口）</strong>'
        + badge(rulesBadgeText, rulesTone) + '</div>'
        + (targetNames ? '<small class="managed-skill-meta">' + esc(targetNames) + '</small>' : '')
        + '</div>'
        + button(rulesReady ? '重新同步' : (rulesOutdated || rulesInstalled > 0 ? '更新' : '同步'), 'anymux-sync-rules', rulesBlocked ? ' disabled' : '')
        + '</div>');
    }

    if (paneUri?.urlScheme) {
      const scheme = paneUri.urlScheme;
      const schemeText = !scheme.supported
        ? '仅 macOS'
        : (scheme.registered
          ? '已注册'
          : (scheme.sourceDeclared
            ? '待打包安装'
            : (scheme.status === 'outdated' ? '缺少声明' : '未检测到')));
      const schemeTone = !scheme.supported
        ? 'muted'
        : (scheme.registered ? 'green' : (scheme.sourceDeclared || scheme.status === 'outdated' ? 'yellow' : 'muted'));
      const schemePath = scheme.appPath || scheme.plistPath || '';
      statusRows.push('<div class="managed-skill"><div>'
        + '<div class="managed-skill-head"><strong>macOS URL Scheme（anymux://）</strong>'
        + badge(schemeText, schemeTone) + '</div>'
        + (schemePath ? '<small class="mono">' + esc(schemePath) + '</small>' : '')
        + '</div></div>');
    }

    return '<div class="section"><div class="section-head"><h3>AnyMux 技能</h3></div><div class="ms-card managed-card">'
      + '<p>覆盖 Anymux CLI、anymux://pane/&lt;serverId&gt;/&lt;paneNum&gt; 原生识别、tmux 工作区与多 Agent 编排；不覆盖已有同名目录。</p>'
      + '<div class="managed-actions">'
      + button(
        bulkLabel,
        allInstalled ? 'skill-uninstall' : 'skill-install',
        'data-name="anymux" data-target="all"' + (anyBlocked ? ' disabled' : ''),
        allInstalled ? 'danger' : '',
      )
      + button(syncLabel, 'anymux-sync', (anyBlocked || rulesBlocked) ? ' disabled' : '')
      + button('校验识别状态', 'anymux-verify')
      + '</div>'
      + statusRows.join('')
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
      const cliLabel = a.cliFound
        ? 'CLI 就绪' + (a.cliPath ? ' · ' + a.cliPath : '')
        : '未检测到 CLI';
      const stateLabel = (hookStateText[a.state] || a.state)
        + (a.totalEvents ? ' ' + String(a.installedEvents ?? 0) + '/' + String(a.totalEvents) : '');
      const actionLabel = a.state === 'installed' ? '移除' : (a.state === 'outdated' || a.state === 'partial' ? '更新' : '安装');
      const actionVerb = a.state === 'installed' ? 'hooks-uninstall' : 'hooks-install';
      return '<div class="managed-skill"><div>'
        + '<div class="managed-skill-head"><strong>' + esc(a.label || a.agent) + '</strong>'
        + badge(stateLabel, statusTone(a.state)) + '</div>'
        + '<small class="mono">' + esc(a.configPath) + '</small>'
        + '<small class="managed-skill-meta">' + esc(cliLabel) + (a.detail ? ' · ' + esc(a.detail) : '') + '</small></div>'
        + button(actionLabel, actionVerb, 'data-hook-target="' + esc(a.agent) + '"', a.state === 'installed' ? 'danger' : '') + '</div>';
    }).join('');

    return '<div class="section"><div class="section-head"><h3>Agent 状态 Hook（自动托管）</h3></div><div class="ms-card managed-card">'
      + '<p>同步已检测 Agent 的运行、等待确认、完成与失败状态到侧边栏。</p>'
      + '<p class="managed-skill-meta">路由脚本：<span class="mono">' + esc(info.scriptPath || '') + '</span></p>'
      + '<label class="managed-toggle"><input type="checkbox" data-managed="hooks-auto" ' + (info.autoInstall !== false ? 'checked' : '') + '>'
      + '<span>启动时自动维护已检测 Agent 的状态 Hook</span></label>'
      + '<div class="managed-actions">'
      + button(allInstalled ? '重新同步全部' : '一键同步/安装', 'hooks-install', 'data-hook-target="all"')
      + (anyPresent ? button('全部移除', 'hooks-uninstall', 'data-hook-target="all"', 'danger') : '')
      + '</div>'
      + rows + '</div></div>';
  }

  async function runDocs(action, target) {
    const verb = action === 'docs-install' ? 'install' : 'uninstall';
    await global.Api.post(api + '/skills/anymux-view/' + target + '/' + verb);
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

    actions(host, page, remount, async (action, target) => {
      if (action === 'anymux-sync') {
        await global.Api.post(api + '/skills/anymux/all/install');
        return global.Api.post(api + '/instructions/all/install');
      }
      if (action === 'anymux-sync-rules') {
        return global.Api.post(api + '/instructions/all/install');
      }
      if (action === 'hooks-install' || action === 'hooks-uninstall') {
        const hookTarget = target.dataset.hookTarget || 'all';
        return global.Api.post(api + '/hooks/' + hookTarget + '/' + (action === 'hooks-install' ? 'install' : 'uninstall'));
      }
      if (action.startsWith('docs-')) return runDocs(action, target.dataset.target);
      return global.Api.post(api + '/skills/' + target.dataset.name + '/' + target.dataset.target + '/' + action.slice(6));
    });
  }

  function lineEditorRow(item) {
    const shellAttr = 'data-shell="' + escAttr(item.shell) + '"';
    const metaParts = [];
    if (item.shellFound) {
      metaParts.push((item.shell || '') + (item.version ? ' ' + item.version : ''));
    }
    if (item.detail) metaParts.push(item.detail);

    let controls;
    if (item.status === 'managed') {
      controls = button('移除', 'line-editor-uninstall', shellAttr + (item.canUninstall ? '' : ' disabled'), 'danger');
    } else if (item.status === 'outdated') {
      controls = '<div class="managed-row-actions">'
        + button('更新', 'line-editor-install', shellAttr + (item.canInstall ? '' : ' disabled'))
        + button('移除', 'line-editor-uninstall', shellAttr + (item.canUninstall ? '' : ' disabled'), 'danger')
        + '</div>';
    } else {
      controls = button('导入', 'line-editor-install', shellAttr + (item.canInstall ? '' : ' disabled'));
    }

    return '<div class="managed-skill"><div>'
      + '<div class="managed-skill-head"><strong>' + esc(item.label || item.shell) + '</strong>'
      + badge(lineEditorStates[item.status] || item.status, statusTone(item.status))
      + (item.isDefault ? badge('默认', 'muted') : '')
      + (item.shellFound && !item.compatible ? badge('版本过低', 'yellow') : '') + '</div>'
      + '<small class="mono">' + esc(item.configPath || '') + '</small>'
      + (metaParts.length ? '<small class="managed-skill-meta">' + esc(metaParts.join(' · ')) + '</small>' : '')
      + '</div>' + controls + '</div>';
  }

  function lineEditorSnippets(shells) {
    const items = shells.filter((item) => item.snippet || item.sourceNowCommand);
    if (!items.length) return '';
    const blocks = items.map((item) => {
      const rows = [];
      if (item.snippet) {
        rows.push('<div class="managed-snippet-row">'
          + '<code class="mono managed-snippet-code">' + escAttr(item.snippet) + '</code>'
          + button('复制', 'copy-snippet', 'data-snippet="' + escAttr(item.snippet) + '"', 'compact')
          + '</div>');
      }
      if (item.sourceNowCommand) {
        rows.push('<div class="managed-snippet-row">'
          + '<code class="mono managed-snippet-code">' + escAttr(item.sourceNowCommand) + '</code>'
          + button('复制', 'copy-snippet', 'data-snippet="' + escAttr(item.sourceNowCommand) + '"', 'compact')
          + '</div>');
      }
      return '<div class="managed-snippet-group"><div class="managed-snippet-title">'
        + esc(item.label || item.shell) + '</div>' + rows.join('') + '</div>';
    }).join('');
    return '<details class="managed-snippet-details"><summary>手动配置命令</summary>' + blocks + '</details>';
  }

  function isMobile() {
    return Boolean(global.MobileUI && typeof global.MobileUI.isMobile === 'function' && global.MobileUI.isMobile());
  }

  async function mountLineEditor(host, page) {
    if (isMobile()) {
      host.innerHTML = '';
      host.hidden = true;
      return;
    }
    host.hidden = false;
    const remount = () => mountLineEditor(host, page);
    const resources = await load(host, remount);
    if (!resources) return;
    const info = resources.lineEditor;
    if (!info) {
      host.innerHTML = '';
      return;
    }
    if (!info.supported) {
      host.innerHTML = '<div class="section"><div class="section-head"><h3>命令行原位编辑（桌面端）</h3></div>'
        + '<div class="ms-card managed-card"><div class="managed-skill-head"><strong>不可用</strong>'
        + badge('不支持', 'muted') + '</div>'
        + '<p class="managed-skill-meta">' + esc(info.reason || '当前平台不支持') + '</p></div></div>';
      return;
    }
    const shells = Array.isArray(info.shells) ? info.shells : [];
    host.innerHTML = '<div class="section"><div class="section-head"><h3>命令行原位编辑（桌面端）</h3></div>'
      + '<div class="ms-card managed-card">'
      + shells.map(lineEditorRow).join('')
      + lineEditorSnippets(shells)
      + '</div></div>';

    actions(host, page, remount, (action, target) => {
      const shell = encodeURIComponent(target.dataset.shell || '');
      const verb = action === 'line-editor-uninstall' ? 'uninstall' : 'install';
      return global.Api.post(api + '/line-editor/' + shell + '/' + verb);
    });
  }

  global.PanelSlots.managementPanels.register({ id: 'tmux', order: 10, mount: mountTmux });
  global.PanelSlots.managementPanels.register({ id: 'line-editor', order: 20, mount: mountLineEditor });
  global.PanelSlots.managementPanels.register({ id: 'skills', order: 30, mount: mountSkills });
})(typeof window !== 'undefined' ? window : globalThis);
