(function (global) {
  var ICONS = {
    terminal: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/></svg>',
    gauge: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 13a8 8 0 1 0-16 0"/><path d="m12 13 4-4"/><path d="M5 19h14"/></svg>',
    settings: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .4 1.9l-2.9 2.9a1.7 1.7 0 0 0-1.9-.4 1.7 1.7 0 0 0-1 1.6h-4a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.4l-2.9-2.9a1.7 1.7 0 0 0 .4-1.9A1.7 1.7 0 0 0 3 14v-4a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.4-1.9l2.9-2.9a1.7 1.7 0 0 0 1.9.4A1.7 1.7 0 0 0 10 3h4a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.4l2.9 2.9a1.7 1.7 0 0 0-.4 1.9 1.7 1.7 0 0 0 1.6 1v4a1.7 1.7 0 0 0-1.6 1Z"/></svg>',
    bell: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></svg>',
    server: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/><path d="M7 7h.01M7 17h.01M17 7h1M17 17h1"/></svg>',
    layers: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 9 4.5-9 4.5-9-4.5Z"/><path d="m3 12 9 4.5 9-4.5"/><path d="m3 16.5 9 4.5 9-4.5"/></svg>',
    overview: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
    plus: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    refresh: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
    chevron: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
    'chevron-left': '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
    'chevron-down': '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
    folder: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>',
    wrench: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z"/></svg>',
    search: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    x: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    'git-branch': '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="8" r="3"/><path d="M6 9v6M18 11a7 7 0 0 1-7 7H9"/></svg>',
    history: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>',
    archive: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="5" rx="1"/><path d="M4 9v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9M10 13h4"/></svg>',
    sliders: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></svg>',
    edit: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    clock: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    bot: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 14h.01M15 14h.01M2 13h2M20 13h2"/></svg>',
    'sticky-note': '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5Z"/><path d="M15 3v6h6"/></svg>',
    'key-round': '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M11 12 20 3M17 6l2 2M15 8l2 2"/></svg>',
    ellipsis: '<svg class="ms-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/></svg>',
    check: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7"/></svg>',
    menu: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/></svg>',
    globe: '<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>',
  };

  var MOBILE_QUICK_TOOLS = [
    { id: 'search', title: '全局搜索', desc: '窗口、文件与命令', icon: 'search' },
    { id: 'worktrees', title: 'Git Worktrees', desc: '分支与工作树', icon: 'git-branch' },
    { id: 'ports', title: '监听端口', desc: '查看并预览服务端口', icon: 'globe' },
    { id: 'session-vault', title: '对话档案', desc: '历史会话回溯', icon: 'history' },
    { id: 'automations', title: '定时任务', desc: '巡检与自动调度', icon: 'clock' },
    { id: 'orchestration', title: 'Agent 编排', desc: '多代理协同团队', icon: 'bot' },
    { id: 'scratch-drawer', title: '便签抽屉', desc: '随手记与片段', icon: 'sticky-note' },
    { id: 'ssh', title: '快捷 SSH 书签', desc: '本机一键连接常用主机', icon: 'key-round' },
  ];

  var MOBILE_SETTINGS_TITLES = {
    appearance: '外观与主题',
    terminal: '终端与输入',
    workspace: '工作区与提醒',
    security: '账户与安全',
    about: '关于 Anymux',
  };

  var FALLBACK_TREE_BRANCH_SVG = '<svg class="tree-act-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>';
  var FALLBACK_TREE_PLUS_SVG = '<svg class="tree-act-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="M12 5v14"/></svg>';
  var FALLBACK_TREE_DOTS_SVG = '<svg class="tree-dots-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/></svg>';
  function treeBranchSvg() {
    if (global.AnymuxIcons && typeof global.AnymuxIcons.svg === 'function' && (!global.AnymuxIcons.has || global.AnymuxIcons.has('git-branch'))) {
      return global.AnymuxIcons.svg('git-branch', { size: 16, className: 'tree-act-svg' });
    }
    return FALLBACK_TREE_BRANCH_SVG;
  }
  function treePlusSvg() {
    if (global.AnymuxIcons && typeof global.AnymuxIcons.svg === 'function' && (!global.AnymuxIcons.has || global.AnymuxIcons.has('plus'))) {
      return global.AnymuxIcons.svg('plus', { size: 16, className: 'tree-act-svg' });
    }
    return FALLBACK_TREE_PLUS_SVG;
  }
  function treeDotsSvg() {
    if (global.AnymuxIcons && typeof global.AnymuxIcons.svg === 'function' && (!global.AnymuxIcons.has || global.AnymuxIcons.has('ellipsis'))) {
      return global.AnymuxIcons.svg('ellipsis', { size: 16, className: 'tree-dots-svg' });
    }
    return FALLBACK_TREE_DOTS_SVG;
  }
  var COLLAPSE_TRI_SVG = '<svg class="sb-collapse-tri" viewBox="0 0 8 8" aria-hidden="true"><path d="M2 1.2 6 4 2 6.8Z"/></svg>';
  var CHILD_TIMER_SVG = '<svg class="agent-child-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8.5" r="5"/><path d="M8 5.8v2.9l2 1.2M6.2 2h3.6"/></svg>';
  var CHILD_CMD_SVG = '<svg class="agent-child-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4.5 5.5 3 2.5-3 2.5M9 10.5h3"/></svg>';
  var FALLBACK_SHELLS = new Set(['zsh', 'bash', 'sh', 'fish', 'dash', 'ksh', 'csh', 'tcsh', 'nu', 'nushell', 'pwsh', 'powershell', 'cmd', 'login']);

  /** Health state -> the dot class and the words next to it. */
  var STATE_TONE = {
    online: { dot: 'online', tone: 'green', label: '在线' },
    degraded: { dot: 'warn', tone: 'yellow', label: '需关注' },
    checking: { dot: 'checking', tone: 'muted', label: '检测中' },
    unknown: { dot: 'checking', tone: 'muted', label: '未检测' },
    offline: { dot: 'offline', tone: 'red', label: '离线' },
    auth_required: { dot: 'auth', tone: 'red', label: '认证失败' },
    host_key_error: { dot: 'auth', tone: 'red', label: '指纹变化' },
    disabled: { dot: 'offline', tone: 'muted', label: '已停用' },
  };

  function icon(name) { return ICONS[name] || ''; }

  function mobileIcon(name, opts) {
    if (global.AnymuxIcons && typeof global.AnymuxIcons.svg === 'function'
      && (!global.AnymuxIcons.has || global.AnymuxIcons.has(name))) {
      var merged = Object.assign({ size: 'md', className: 'ms-icon' }, opts || {});
      return global.AnymuxIcons.svg(name, merged);
    }
    return ICONS[name] || '';
  }

  function esc(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function tone(state) {
    return STATE_TONE[state] || STATE_TONE.unknown;
  }

  /** Unknown, unsupported and failed all render as an em dash, never as 0. */
  function metricCell(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) {
      return '<span class="muted">—</span>';
    }
    var pct = Math.round(Number(value));
    var color = pct >= 85 ? 'var(--accent-red)' : pct >= 70 ? 'var(--accent-yellow)' : 'var(--accent-blue)';
    return '<div><span class="metric">' + pct + '%</span><div class="metric-bar">'
      + '<i style="width:' + pct + '%;background:' + color + '"></i></div></div>';
  }

  function badge(toneName, text) {
    return '<span class="ms-badge ' + toneName + '">' + esc(text) + '</span>';
  }

  function providerBadge(workspace) {
    if (!workspace) return '';
    if (workspace.provider === 'tmux') return '<span class="provider-badge" hidden>TMUX</span>';
    if (workspace.provider === 'ssh') return '<span class="provider-badge" hidden>SSH</span>';
    return '';
  }

  function el(id) { return global.document.getElementById(id); }
  function mobileLayout() { return global.MobileUI ? global.MobileUI.isMobile() : global.innerWidth < 768; }

  function terminalViews() { return global.PanelSlots?.terminalViews?.list() || []; }
  function terminalView(route) { return global.PanelSlots?.terminalViews?.get(route?.name); }

  var AppShell = {
    _started: false,
    _statusUnsub: null,
    _mobileWorkspaceKeydown: null,
    _mobileWorkspaceHostMode: false,
    _mobileToolsKeydown: null,
    _mobileToolsOrigin: null,
    _mobileToolsClosing: null,
    _mobileHostKeydown: null,
    _mobileHostOrigin: null,
    _mobileHostClosing: null,
    _mobileHostSheetMode: 'status',
    _mobileQuickSshConnections: null,
    _mobileQuickSshLoading: false,
    _mobileQuickSshFetched: false,
    _mobileQuickSshSubscribed: false,
    _registeredOverlayCoord: null,
    _lastTerminalServerId: null,
    _lastTerminalRoute: null,
    _lastPerfServerId: null,
    _sidebarScrollByServer: {},
    _lastSidebarServerId: null,
    _crossWindowActivityByServer: {},
    _crossWindowActivityTimers: {},
    _crumbRollTimer: null,
    _lastAnimatedWindowId: null,
    _lastAnimatedWindowIndex: null,
    _recentCache: null,
    _sidebarTreeDirty: false,
    _wasMobileLayout: null,
    _worktreeGrouping: false,
    _liveStripCollapsed: false,
    _liveStripShowAll: false,
    _hoverCardOpenTimer: null,
    _hoverCardCloseTimer: null,
    _hoverCardTarget: null,
    _hoverCardDrafts: Object.create(null),
    _hoverCardPinnedInput: false,
    HOVER_CARD_OPEN_MS: 220,
    HOVER_CARD_CLOSE_MS: 160,
    _collapsedWorktreeGroups: Object.create(null),
    WORKTREE_GROUPING_KEY: 'anymux_worktree_grouping_v1',
    WORKTREE_COLLAPSED_KEY: 'anymux_worktree_collapsed_v1',
    WINDOW_META_KEY: 'anymux_window_meta_v1',
    _windowMetaStore: null,
    _windowMetaLoadPromises: Object.create(null),
    _windowMetaSaveTimers: Object.create(null),
    _stageViewsUnsupported: Object.create(null),
    _windowLastUsedByServer: Object.create(null),
    _matrixOpen: false,
    _matrixState: { query: '', category: 'all', tag: '', dir: '', editingWinId: null },
    _lastTerminalHeaderCtx: null,
    _nonTerminalResizeObserver: null,
    _nonTerminalObservedMain: null,

    icon: icon,
    escape: esc,
    tone: tone,
    metricCell: metricCell,

    /** Server list ordered with the built-in local record first. */
    servers: function () {
      var byId = global.Store.getState().entities.serversById;
      return Object.keys(byId).map(function (id) { return byId[id]; }).sort(function (a, b) {
        if (a.id === 'local') return -1;
        if (b.id === 'local') return 1;
        return String(a.name || a.id).localeCompare(String(b.name || b.id));
      });
    },

    server: function (serverId) {
      return global.Store.getState().entities.serversById[serverId] || null;
    },

    health: function (serverId) {
      var server = this.server(serverId);
      var stored = global.Store.getState().entities.healthByServerId[serverId];
      return stored || (server && server.status) || { state: 'unknown' };
    },

    workspace: function (serverId) {
      return global.Store.getState().entities.workspaceByServerId[serverId] || null;
    },

    /** The server the current route is about, falling back to local. */
    activeServerId: function () {
      var route = global.Store.getState().route || {};
      var params = route.params || {};
      return params.serverId || 'local';
    },

    /** Server the terminal home button should return to, preserving context across settings. */
    terminalHomeServerId: function (route) {
      var params = (route && route.params) || {};
      if (params.serverId) return params.serverId;
      var servers = this.servers();
      var hasList = servers.length > 0;
      if (this._lastTerminalServerId && (!hasList || this.server(this._lastTerminalServerId))) {
        return this._lastTerminalServerId;
      }
      var recents = this._recentAll();
      for (var i = 0; i < recents.length; i += 1) {
        var entry = recents[i];
        if (entry && entry.serverId && (!hasList || this.server(entry.serverId))) {
          return entry.serverId;
        }
      }
      return 'local';
    },

    /** Most recent concrete terminal/workbench route, falling back to terminal home. */
    lastTerminalRoute: function (route) {
      var saved = this._lastTerminalRoute;
      if (saved && saved.name) {
        var sid = (saved.params && saved.params.serverId) || 'local';
        var servers = this.servers();
        if (!servers.length || this.server(sid)) {
          return { name: saved.name, params: Object.assign({}, saved.params || {}) };
        }
      }
      return { name: 'terminal', params: { serverId: this.terminalHomeServerId(route) } };
    },

    /** The shell mode drives which sidebar is rendered and how wide it is. */
    mode: function (route) {
      var name = route && route.name ? route.name : 'terminal';
      if (name === 'servers' || name === 'server') return 'status';
      if (name === 'settings') return 'settings';
      if (name === 'ssh') return 'ssh';
      if (name === 'terminal' || name === 'workbench' || name === 'pane' || !!terminalView(route)) return 'terminal';
      return 'terminal';
    },

    /**
     * Status mode always has a selected server: the routed one, else the last
     * one looked at, else the built-in local record.
     */
    statusServerId: function (route) {
      var params = (route && route.params) || {};
      if (params.serverId) return params.serverId;
      var remembered = global.Store.getState().ui.lastStatusServerId;
      if (remembered && this.server(remembered)) return remembered;
      return 'local';
    },

    /** What the plugins on this page put on a server's page (PanelSlots), hidden or not. */
    _serverSections: function () {
      return global.PanelSlots ? global.PanelSlots.serverSections.list() : [];
    },

    /** The status pages the page-visibility settings leave visible, in tab order. */
    localStatusSections: function () {
      var ui = global.Store.getState().ui;
      return this._serverSections().filter(function (entry) {
        return entry.monitor && (!entry.visible || entry.visible(ui));
      }).map(function (entry) { return entry.id; });
    },

    /** Every section a server's page shows, in tab order: visible status pages and the rest. */
    statusSections: function () {
      var ui = global.Store.getState().ui;
      return this._serverSections().filter(function (entry) {
        return !entry.monitor || !entry.visible || entry.visible(ui);
      });
    },

    defaultStatusSection: function () {
      var shown = this.statusSections();
      var ui = global.Store && typeof global.Store.getState === 'function' ? (global.Store.getState().ui || {}) : {};
      var remembered = ui.lastStatusSection;
      if (remembered && remembered !== 'connection' && shown.some(function (entry) { return entry.id === remembered; })) {
        return remembered;
      }
      return this.localStatusSections()[0] || (shown[0] && shown[0].id) || 'connection';
    },

    resolveStatusSection: function (serverId, section) {
      if (section === 'connection') return 'connection';
      if (!this.server(serverId)) return this.defaultStatusSection(serverId);
      // An alias (the former claude and codex pages) resolves to its section.
      var entry = global.PanelSlots ? global.PanelSlots.serverSections.get(section) : null;
      if (entry && this.statusSections().indexOf(entry) >= 0) return entry.id;
      return this.defaultStatusSection(serverId);
    },

    render: function () {
      var route = global.Store.getState().route || {};
      this._syncMode(route);
      var context = el('ms-server-context');
      var focused = global.document.activeElement;
      var attrs = ['data-route', 'data-session-toggle', 'data-window-toggle', 'data-action', 'data-session', 'data-window', 'data-pane'];
      var identity = context && context.contains(focused) && focused.tagName === 'BUTTON'
        ? attrs.map(function (name) { return focused.getAttribute(name); }) : null;
      this._renderSidebar(route);
      if (identity && !focused.isConnected) {
        var replacement = Array.from(context.querySelectorAll('button')).find(function (button) {
          return attrs.every(function (name, index) { return button.getAttribute(name) === identity[index]; });
        });
        if (replacement) replacement.focus({ preventScroll: true });
      }
      if (mobileLayout() || this.isMobileWorkspaceOpen() || this.isMobileHostSheetOpen()) {
        this._renderMobile(route);
      }
      this._syncMobileWorkspaceSheet(route);
      this._syncMobileHostSheet(route);
      this._syncNav(route);
      this.syncNonTerminalResponsive(route);
      if (this.mode(route) === 'terminal') {
        var termSid = (route && route.params && route.params.serverId) || this.activeServerId();
        var termHealth = this.health(termSid);
        if (termHealth && termHealth.capabilities && termHealth.capabilities.stageViews) {
          this.ensureWindowMetaLoaded(termSid);
        }
        this.renderTopWorkingSet(termSid, (route && route.params) || {});
      } else {
        this.renderTopWorkingSet(null, null);
      }
      if (this._matrixOpen) this.renderWindowMatrix();
      if (typeof global.NotificationPanel !== 'undefined' && global.NotificationPanel.syncAttention) {
        global.NotificationPanel.syncAttention();
      }
      var perfMode = this.mode(route);
      var perfSid = perfMode === 'status'
        ? this.statusServerId(route)
        : (perfMode === 'settings' || perfMode === 'ssh' ? this.terminalHomeServerId(route) : this.activeServerId());
      var perfHealth = this.health(perfSid);
      var perfNodeInstalled = !(perfHealth && perfHealth.node && perfHealth.node.installed === false);
      if (this._lastPerfServerId !== perfSid) {
        this._lastPerfServerId = perfSid;
        this._lastPerfNodeInstalled = perfNodeInstalled;
        if (global.PerfTelemetry && typeof global.PerfTelemetry.notifyServerChange === 'function') {
          global.PerfTelemetry.notifyServerChange(perfSid);
        }
        if (global.AgentQuotaTelemetry && typeof global.AgentQuotaTelemetry.notifyServerChange === 'function') {
          global.AgentQuotaTelemetry.notifyServerChange(perfSid);
        }
      } else if (this._lastPerfNodeInstalled !== perfNodeInstalled) {
        this._lastPerfNodeInstalled = perfNodeInstalled;
        if (global.PerfTelemetry && typeof global.PerfTelemetry.schedulePatch === 'function') {
          global.PerfTelemetry.schedulePatch();
        }
        if (global.AgentQuotaTelemetry && typeof global.AgentQuotaTelemetry.schedulePatch === 'function') {
          global.AgentQuotaTelemetry.schedulePatch();
        }
      }
    },

    isStandaloneStatus: function (route) {
      var standalone = new URLSearchParams(global.location.search).get('standalone');
      return Boolean(route && route.name === 'server' && (standalone === 'status' || standalone === 'agents'));
    },

    _syncMode: function (route) {
      var app = global.document.querySelector('.ms-app');
      if (!app) return;
      var mode = this.mode(route);
      global.document.documentElement.classList.toggle('status-standalone', this.isStandaloneStatus(route));
      app.classList.toggle('mode-terminal', mode === 'terminal');
      app.classList.toggle('mode-status', mode === 'status');
      app.classList.toggle('mode-settings', mode === 'settings');
      app.classList.toggle('mode-ssh', mode === 'ssh');
    },

    _renderSidebar: function (route) {
      var context = el('ms-server-context');
      if (!context) return;
      var mode = this.mode(route);
      var first = context.firstElementChild;
      var isWorkspaceSidebar = mode === 'terminal' || mode === 'ssh';
      if (!isWorkspaceSidebar) {
        this._renderCollapsedRadar(null, null);
        this.hideRailRadarPopover();
        this.hideAgentHoverCard();
      }
      if (!isWorkspaceSidebar && context._sidebarMode === 'terminal' && first && first.classList.contains('subnav')) {
        this._sidebarScrollByServer[this._lastSidebarServerId || 'local'] = first.scrollTop;
      }
      var html;
      if (mode === 'status') {
        html = this._renderServerRail(route);
      } else if (mode === 'settings') {
        html = this._renderSettingsNav();
      } else {
        var serverId = this.activeServerId();
        this._renderCollapsedRadar(serverId, route);
        this._syncHeaderHost(serverId);
        var appEl = global.document.querySelector('.ms-app');
        if (appEl && appEl.classList.contains('sidebar-collapsed')) {
          this._sidebarTreeDirty = true;
          return;
        }
        this._sidebarTreeDirty = false;
        var treeHtml = this._renderTree(serverId, route);
        if (context._sidebarMode === 'terminal' && first && first.classList.contains('subnav')) {
          var switchedServer = this._lastSidebarServerId && this._lastSidebarServerId !== serverId;
          if (switchedServer) {
            this._sidebarScrollByServer[this._lastSidebarServerId] = first.scrollTop;
          }
          var nextScrollTop = switchedServer ? (this._sidebarScrollByServer[serverId] || 0) : first.scrollTop;
          this._lastSidebarServerId = serverId;
          if (first._lastTreeHtml !== treeHtml) {
            var previousBar = context.querySelector('.sb-active-bar');
            var previousTop = previousBar && previousBar.getBoundingClientRect
              ? previousBar.getBoundingClientRect().top : null;
            first._lastTreeHtml = treeHtml;
            first.innerHTML = treeHtml;
            first.scrollTop = nextScrollTop;
            this._animateActiveBar(previousTop, context);
            if (global.AgentIcons && typeof global.AgentIcons.syncSpinnerPhases === 'function') {
              global.AgentIcons.syncSpinnerPhases(first);
            }
            if (global.PerfTelemetry && typeof global.PerfTelemetry.schedulePatch === 'function') {
              global.PerfTelemetry.schedulePatch(first);
            }
          }
          return;
        }

        this._lastSidebarServerId = serverId;
        context._sidebarMode = 'terminal';
        context._lastSidebarHtml = '';
        context.innerHTML = '<div class="subnav">' + treeHtml + '</div>';
        if (context.firstElementChild) {
          context.firstElementChild._lastTreeHtml = treeHtml;
          context.firstElementChild.scrollTop = this._sidebarScrollByServer[serverId] || 0;
          if (global.AgentIcons && typeof global.AgentIcons.syncSpinnerPhases === 'function') {
            global.AgentIcons.syncSpinnerPhases(context.firstElementChild);
          }
          if (global.PerfTelemetry && typeof global.PerfTelemetry.schedulePatch === 'function') {
            global.PerfTelemetry.schedulePatch(context.firstElementChild);
          }
        }
        return;
      }
      if (context._sidebarMode === mode && context._lastSidebarHtml === html && context.childElementCount > 0) return;
      context._sidebarMode = mode;
      context._lastSidebarHtml = html;
      context.innerHTML = html;
    },

    _hostMeta: function (serverId) {
      var server = this.server(serverId);
      var health = this.health(serverId);
      var stateTone = tone(health.state);
      var hostName = server ? server.name : serverId;
      var address = this._addressOf(server);
      var latency = this._latencyOf(health);
      var parts = [address, latency].filter(Boolean);
      return {
        text: hostName,
        kind: 'host',
        serverId: serverId,
        dot: stateTone.dot,
        latency: latency,
        address: address,
        title: parts.length ? (hostName + ' · ' + parts.join(' · ')) : hostName,
      };
    },

    _applyHostButtonMeta: function (btn, meta) {
      if (!btn || !meta) return;
      btn.dataset.serverId = meta.serverId || '';
      btn.dataset.latency = meta.latency || '';
      btn.title = meta.title || meta.text;
      btn.setAttribute('aria-label', '切换服务器，当前 ' + meta.text);
      var dot = btn.querySelector('.dot');
      if (dot) dot.className = 'dot ' + (meta.dot || 'checking');
      var nameEl = btn.querySelector('.crumb-host-name');
      if (nameEl) nameEl.textContent = meta.text;
      var popover = el('ms-server-popover');
      var open = Boolean(popover && !popover.hidden && this._serverPickerAnchor === btn);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    },

    _syncHeaderHost: function (serverId) {
      var topbar = el('ms-topbar');
      var crumb = el('ms-crumb');
      if (!crumb) return;
      if (topbar) topbar.classList.add('terminal-layout');
      var meta = this._hostMeta(serverId);
      var existing = crumb.querySelector('.crumb-host.server-switcher');
      if (existing) {
        this._applyHostButtonMeta(existing, meta);
        return;
      }
      var hasSession = crumb.querySelector('.crumb-session');
      if (!hasSession) {
        this._renderCrumb(crumb, [meta]);
      }
    },

    /**
     * Status mode sidebar: the server overview list itself, so choosing a server
     * only swaps the detail pane instead of routing through a separate list page.
     */
    _renderServerRail: function (route) {
      var self = this;
      var selectedId = this.statusServerId(route);
      var section = (route && route.params && route.params.section) || 'performance';
      var metricsById = global.Store.getState().entities.metricsByServerId;

      var rows = this.servers().map(function (server) {
        var health = self.health(server.id);
        var stateTone = tone(health.state);
        var metrics = metricsById[server.id] || {};
        var target = {
          name: 'server',
          params: { serverId: server.id, section: self.resolveStatusSection(server.id, section) },
        };
        return '<button type="button" class="server-rail-item' + (server.id === selectedId ? ' selected' : '') + '"'
          + ' data-route="' + esc(global.Router.serialize(target)) + '"'
          + ' data-rail-server="' + esc(server.id) + '"'
          + ' title="' + esc(server.name) + '"'
          + (server.id === selectedId ? ' aria-current="true"' : '') + '>'
          + '<span class="server-rail-head"><span class="dot ' + stateTone.dot + '"></span>'
          + '<strong>' + esc(server.name) + '</strong>'
          + '<small>' + esc(stateTone.label) + '</small></span>'
          + '<span class="server-rail-address">' + esc(self._addressOf(server))
          + ' · ' + esc(self._latencyOf(health)) + '</span>'
          + '<span class="server-rail-metrics">'
          + self._railMetric('CPU', metrics.cpuPercent)
          + self._railMetric('内存', metrics.memPercent)
          + '</span></button>';
      }).join('');

      return '<div class="tree-section-head"><span>服务器</span>'
        + '<button type="button" class="tree-add-button" data-action="add-server" title="添加服务器"'
        + ' aria-label="添加服务器">+</button></div>'
        + '<div class="server-rail">' + rows + '</div>';
    },

    /** Unknown stays an em dash here too; a 0% bar would read as real data. */
    _railMetric: function (label, value) {
      var known = value !== null && value !== undefined && Number.isFinite(Number(value));
      var pct = known ? Math.round(Number(value)) : null;
      var color = !known ? 'var(--text-muted)'
        : pct >= 85 ? 'var(--accent-red)'
          : pct >= 70 ? 'var(--accent-yellow)' : 'var(--accent-blue)';
      return '<span class="server-rail-metric"><small>' + esc(label) + '</small>'
        + '<span class="metric">' + (known ? pct + '%' : '—') + '</span>'
        + '<span class="metric-bar"><i style="width:' + (known ? pct : 0)
        + '%;background:' + color + '"></i></span></span>';
    },

    /** The settings page's sections, the shell's own and the plugins' (PanelSlots). */
    settingsSections: function () {
      if (!global.PanelSlots) return [];
      return global.PanelSlots.settingsSections.list().filter(function (entry) {
        return !entry.available || entry.available();
      });
    },

    /** The section with this id, or the first one when it is not there (its plugin is off). */
    settingsSection: function (id) {
      var sections = this.settingsSections();
      for (var i = 0; i < sections.length; i++) if (sections[i].id === id) return sections[i];
      return sections[0] || null;
    },

    _renderSettingsNav: function () {
      var active = this.settingsSection(global.ServersPage ? global.ServersPage.settingsSection : null);
      return '<div class="tree-section-head"><span>设置</span></div>'
        + '<div class="settings-nav">' + this.settingsSections().map(function (entry) {
          var isActive = entry === active;
          return '<button type="button" class="settings-nav-item' + (isActive ? ' selected' : '') + '"'
            + ' data-settings-section="' + esc(entry.id) + '"'
            + (isActive ? ' aria-current="page"' : '') + '>' + esc(entry.label) + '</button>';
        }).join('') + '</div>';
    },

    _addressOf: function (server) {
      if (!server) return '—';
      if (server.kind === 'local') return '本机';
      var address = server.address || {};
      if (!address.host) return (server.ssh && server.ssh.configHost) || '—';
      return address.host;
    },

    _latencyOf: function (health) {
      if (!health || health.latencyMs === null || health.latencyMs === undefined) return '—';
      return health.latencyMs + 'ms';
    },

    /**
     * Session bubbles with their windows nested inside, matching the demo. The
     * tree is the terminal entry point, so it stays visible on every page.
     */
    _renderTree: function (serverId, route, mobile) {
      var workspace = this.workspace(serverId);
      var health = this.health(serverId);

      if (!workspace) {
        if (health.state === 'offline' || health.state === 'auth_required' || health.state === 'host_key_error') {
          return this._renderUnavailableTree(serverId, health);
        }
        return '<div class="tree-section-head"><span>工作区</span></div>'
          + '<div class="workspace-missing"><strong>正在检测</strong><p>正在确认该服务器的 tmux 与 SSH 能力。</p></div>';
      }

      if (workspace.provider === 'unavailable') return this._renderUnavailableTree(serverId, health);

      var sessions = this._visibleSessions(workspace);
      var actions = workspace.actions || {};
      var localViews = terminalViews().map(function (entry) {
        return entry.renderNavigation ? entry.renderNavigation(serverId, route, workspace) : '';
      }).join('');
      var params = (route && route.params) || {};
      var activityHtml = this._renderCrossWindowActivityStrip(serverId, sessions, params);
      var head = activityHtml + localViews + '<div class="tree-section-head"><span>会话</span>'
        + providerBadge(workspace)
        + (actions.createSession
          ? '<button type="button" class="tree-view-toggle' + (mobile ? ' is-mobile-pill' : '') + '" data-action="toggle-worktree-grouping"'
            + ' title="按工作区/Worktree 分组" aria-label="按工作区/Worktree 分组" aria-pressed="' + (this._worktreeGrouping ? 'true' : 'false') + '">'
            + treeBranchSvg() + (mobile ? '<span class="tree-view-toggle-label">按目录</span>' : '') + '</button>'
            + '<button type="button" class="tree-add-button" data-action="new-session" title="在当前服务器新建会话"'
            + ' aria-label="新建会话">' + treePlusSvg() + '</button>'
          : '')
        + '</div>';

      if (sessions.length === 0) {
        return head + '<div class="workspace-missing"><strong>还没有会话</strong>'
          + (actions.createSession
            ? '<div class="workspace-missing-actions"><button type="button" class="ms-btn primary" data-action="new-session">+ 新建会话</button></div>'
            : '')
          + '</div>';
      }

      if (this._worktreeGrouping) {
        return head + '<div class="tree">' + this._renderWorktreeGroupedTree(serverId, sessions, params) + '</div>';
      }

      var self = this;
      var focused = global.Blocks && global.Blocks.ui && typeof global.Blocks.ui.selectedContext === 'function'
        ? global.Blocks.ui.selectedContext()
        : null;
      var activeSessionId = params.sessionId
        || (focused && focused.onTerminal && focused.serverId === serverId ? focused.sessionId : null);
      var tree = sessions.map(function (session) {
        var expanded = global.Store.isSessionExpanded(serverId, session.id) || activeSessionId === session.id;
        var isActive = activeSessionId === session.id;
        var windows = session.windows || [];
        var sessionRightHtml = '';
        if (!expanded) {
          var sCounts = self._collectPaneStatusCounts(serverId, windows);
          var sessionStatusHtml = self._renderStatusPills(sCounts);
          if (!sessionStatusHtml) {
            var sessionAgent = global.AgentStatus && typeof global.AgentStatus.getSession === 'function'
              ? global.AgentStatus.getSession(serverId, session)
              : null;
            if (sessionAgent && sessionAgent.status && global.AgentIcons) {
              sessionStatusHtml = global.AgentIcons.statusIcon(sessionAgent.status, sessionAgent.unread, {
                surface: 'session',
                updatedAt: sessionAgent.updatedAt,
                interactiveKind: sessionAgent.interactiveKind,
              });
            }
          }
          sessionRightHtml = '<span class="tree-session-right">'
            + (sessionStatusHtml ? '<span class="tree-session-status">' + sessionStatusHtml + '</span>' : '')
            + '<span class="sb-collapse-pill" aria-hidden="true">' + COLLAPSE_TRI_SVG + windows.length + '</span>'
            + '</span>';
        }
        var rowActions = terminalViews().map(function (entry) { return entry.renderSessionActions ? entry.renderSessionActions(serverId, session) : ''; }).join('')
          + (actions.createWindow
            ? '<button type="button" class="tree-add-button tree-create-window" data-action="new-window"'
              + ' data-session="' + esc(session.id) + '" title="新建窗口" aria-label="在 ' + esc(session.sshGroup || session.name) + ' 中新建窗口">' + treePlusSvg() + '</button>'
            : '')
          + ((actions.createWindow || actions.renameSession || actions.closeSession)
            ? '<button type="button" class="tree-add-button tree-menu-button" data-action="workspace-entity-menu"'
              + ' aria-label="' + esc(session.sshGroup || session.name) + ' 的会话操作" aria-haspopup="menu" aria-expanded="false"'
              + ' aria-controls="ms-sidebar-context-menu">' + treeDotsSvg() + '</button>'
            : '');
        return '<div class="tree-session-group ' + (isActive ? 'active' : '') + '">'
          + '<div class="tree-session-row ' + (isActive ? 'active' : '') + '"'
          + ' data-sidebar-entity="session" data-server-id="' + esc(serverId) + '"'
          + ' data-provider="' + esc(workspace.provider) + '"'
          + ' data-session="' + esc(session.id) + '" data-entity-name="' + esc(session.sshGroup || session.name) + '">'
          + '<button type="button" class="tree-item" data-session-toggle="' + esc(session.id) + '"'
          + ' data-rail-label="' + esc(String(session.sshGroup || session.name || '?').charAt(0)) + '"'
          + ' title="' + esc(session.sshGroup || session.name) + '"'
          + ' aria-expanded="' + (expanded ? 'true' : 'false') + '">'
          + '<span class="tree-session-name">' + esc(session.sshGroup || session.name) + '</span>'
          + sessionRightHtml
          + '<span class="cmd">' + windows.length + ' 个窗口</span>'
          + '</button>'
          + (rowActions ? '<span class="tree-row-actions">' + rowActions + '</span>' : '')
          + '</div>'
          + (expanded ? self._renderWindows(serverId, session, params, mobile) : '')
          + '</div>';
      }).join('');

      return head + '<div class="tree">' + tree + '</div>';
    },

    _isIdleShellCommand: function (cmd) {
      if (!cmd) return false;
      if (global.AgentIcons && typeof global.AgentIcons.isShellCommand === 'function') {
        return global.AgentIcons.isShellCommand(cmd);
      }
      var token = String(cmd).trim().split(/\s+/)[0] || '';
      var base = (token.split(/[\\/]+/).filter(Boolean).pop() || '').replace(/^-+/, '').replace(/\.exe$/i, '').toLowerCase();
      return Boolean(base && FALLBACK_SHELLS.has(base));
    },

    _resolvedInteractiveKind: function (info) {
      if (!info) return '';
      if (info.interactiveKind) return String(info.interactiveKind);
      if (global.AgentIcons && typeof global.AgentIcons.inferInteractiveKind === 'function') {
        return String(global.AgentIcons.inferInteractiveKind(info) || '');
      }
      return '';
    },

    _isQuestionStatus: function (info) {
      if (!info) return false;
      if (info.interactiveKind === 'question' || info.interactiveKind === 'plan') return true;
      return Boolean(
        global.AgentIcons
        && typeof global.AgentIcons.inferInteractiveKind === 'function'
        && ['question', 'plan'].includes(global.AgentIcons.inferInteractiveKind(info))
      );
    },

    _decodedInteractiveCue: function (info) {
      if (!info) return '';
      if (global.AgentIcons && typeof global.AgentIcons.formatInteractivePrompt === 'function') {
        return global.AgentIcons.formatInteractivePrompt(info.interactivePrompt, info.reason, info.toolName) || '';
      }
      var raw = info.interactivePrompt;
      if (typeof raw === 'string' && raw.trim() && raw.trim().charAt(0) !== '{') return raw.trim();
      return typeof info.reason === 'string' ? info.reason.trim() : '';
    },

    _collectPaneStatusCounts: function (serverId, windows) {
      var counts = { question: 0, attention: 0, failed: 0, working: 0, doneUnread: 0 };
      if (!global.AgentStatus) return counts;
      var self = this;
      var hasPaneLookup = typeof global.AgentStatus.getWindowAgentPanes === 'function';
      var hasWinLookup = typeof global.AgentStatus.getWindow === 'function';
      (windows || []).forEach(function (win) {
        var panes = hasPaneLookup ? global.AgentStatus.getWindowAgentPanes(serverId, win) : [];
        if (panes.length > 0) {
          panes.forEach(function (entry) {
            var status = entry.info && entry.info.status;
            if (status === 'permission' || status === 'needs_you') {
              if (self._isQuestionStatus(entry.info)) counts.question += 1;
              else counts.attention += 1;
            }
            else if (status === 'failed') counts.failed += 1;
            else if (status === 'working') counts.working += 1;
            else if (status === 'done' && entry.info.unread) counts.doneUnread += 1;
          });
          return;
        }
        if (hasWinLookup) {
          var winAgent = global.AgentStatus.getWindow(serverId, win);
          var st = winAgent && winAgent.status;
          if (st === 'permission' || st === 'needs_you') {
            if (self._isQuestionStatus(winAgent)) counts.question += 1;
            else counts.attention += 1;
          }
          else if (st === 'failed') counts.failed += 1;
          else if (st === 'working') counts.working += 1;
          else if (st === 'done' && winAgent.unread) counts.doneUnread += 1;
        }
      });
      return counts;
    },

    _renderStatusPills: function (counts) {
      if (!counts) return '';
      var hasIcons = Boolean(global.AgentIcons && typeof global.AgentIcons.statusIcon === 'function');
      var pills = '';
      if (counts.question) {
        pills += '<span class="sb-win-pill is-question" title="等待回答 ' + counts.question + '">'
          + (hasIcons ? global.AgentIcons.statusIcon('permission', true, { surface: 'pane', interactiveKind: 'question' }) : '?')
          + '<span>' + counts.question + '</span></span>';
      }
      if (counts.attention) {
        pills += '<span class="sb-win-pill is-attention" title="需要处理 ' + counts.attention + '">'
          + (hasIcons ? global.AgentIcons.statusIcon('permission', true, { surface: 'pane' }) : '!')
          + '<span>' + counts.attention + '</span></span>';
      }
      if (counts.failed) {
        pills += '<span class="sb-win-pill is-failed" title="失败 ' + counts.failed + '">'
          + (hasIcons ? global.AgentIcons.statusIcon('failed', false, { surface: 'pane' }) : '×')
          + '<span>' + counts.failed + '</span></span>';
      }
      if (counts.working) {
        pills += '<span class="sb-win-pill is-working" title="处理中 ' + counts.working + '">'
          + (hasIcons ? global.AgentIcons.statusIcon('working', false, { surface: 'pane' }) : '●')
          + '<span>' + counts.working + '</span></span>';
      }
      if (counts.doneUnread) {
        pills += '<span class="sb-win-pill is-done-unread" title="未读完成 ' + counts.doneUnread + '">'
          + (hasIcons ? global.AgentIcons.statusIcon('done', true, { surface: 'pane' }) : '✓')
          + '<span>' + counts.doneUnread + '</span></span>';
      }
      return pills ? '<span class="sb-win-pills">' + pills + '</span>' : '';
    },

    _renderAppStatusIcon: function (appKind, status, opts) {
      var icons = global.AgentIcons;
      if (!icons) return '';
      var o = opts && typeof opts === 'object' ? opts : {};
      var kind = appKind || 'shell';
      if (typeof icons.appStatusIcon === 'function') {
        return icons.appStatusIcon(kind, status, o);
      }
      var appIconHtml = typeof icons.appIcon === 'function'
        ? icons.appIcon(kind, o.uidKey)
        : '';
      var rawSt = status ? String(status).trim().toLowerCase() : '';
      var iKind = String(o.interactiveKind || '').trim().toLowerCase();
      var isQ = iKind === 'question' || iKind === 'plan';
      var normSt = 'idle';
      if (!rawSt || rawSt === 'idle' || rawSt === 'session_ended') normSt = 'idle';
      else if (rawSt === 'question' || rawSt === 'plan') normSt = 'question';
      else if (rawSt === 'needs_you' || rawSt === 'needs-you' || rawSt === 'permission' || rawSt === 'waiting' || rawSt === 'waiting_attention' || rawSt === 'attention' || rawSt === 'approval') normSt = isQ ? 'question' : 'permission';
      else if (rawSt === 'failed' || rawSt === 'error') normSt = 'failed';
      else if (rawSt === 'working' || rawSt === 'running' || rawSt === 'busy' || rawSt === 'agent_running' || rawSt === 'starting') normSt = 'working';
      else if (rawSt === 'monitoring') normSt = 'monitoring';
      else if (rawSt === 'unconfirmed') normSt = 'unconfirmed';
      else if (rawSt === 'interrupted' || rawSt === 'cancelled' || rawSt === 'canceled' || rawSt === 'aborted') normSt = 'interrupted';
      else if (rawSt === 'done' || rawSt === 'completed' || rawSt === 'agent_stopped') normSt = 'done';
      var sizeCls = o.size === 'sm' ? ' is-sm' : '';
      if (normSt === 'working') {
        var auraHtml = typeof icons.statusIcon === 'function'
          ? icons.statusIcon('working', Boolean(o.unread), {
              surface: o.surface || 'pane',
              updatedAt: o.updatedAt,
              interactiveKind: o.interactiveKind,
              aura: true,
            })
          : '';
        if (auraHtml && appIconHtml) {
          return '<span class="agent-ico-unit agent-ico-aura is-working-aura is-status-working' + sizeCls + '" data-status="working">' + auraHtml + appIconHtml + '</span>';
        }
        return auraHtml || appIconHtml;
      }
      var unread = Boolean(o.unread);
      var updatedAt = Number(o.updatedAt || 0);
      var freshDone = normSt === 'done' && (unread || (!o.staleDone && updatedAt > 0 && Math.max(0, Date.now() - updatedAt) < 30 * 60 * 1000));
      var allowBadge = normSt !== 'idle' && (normSt !== 'done' || freshDone);
      if (allowBadge && typeof icons.statusIcon === 'function') {
        var rawStatusArg = normSt === 'question' ? 'permission' : normSt;
        var badgeHtml = icons.statusIcon(rawStatusArg, unread, {
          surface: o.surface || 'pane',
          updatedAt: o.updatedAt,
          interactiveKind: o.interactiveKind,
          staleDone: Boolean(o.staleDone),
          badge: true,
        });
        if (badgeHtml && !/\bis-idle\b/.test(badgeHtml)) {
          if (appIconHtml) {
            return '<span class="agent-ico-unit has-status-badge is-status-' + esc(normSt) + sizeCls + '" data-status="' + esc(normSt) + '">' + appIconHtml + badgeHtml + '</span>';
          }
          return badgeHtml;
        }
      }
      var staleCls = (normSt === 'done' && !unread) ? ' is-stale-done' : '';
      return appIconHtml
        ? '<span class="agent-ico-unit is-status-idle' + staleCls + sizeCls + '" data-status="idle">' + appIconHtml + '</span>'
        : '';
    },

    _renderCrossWindowActivityStrip: function (serverId, sessions, params) {
      if (!global.AgentStatus || typeof global.AgentStatus.getWindowAgentPanes !== 'function' || !global.AgentIcons) return '';
      var workspace = this.workspace(serverId);
      var isTmuxProvider = Boolean(workspace && workspace.provider === 'tmux');
      var focused = global.Blocks?.ui?.selectedContext?.();
      var currentWindowId = params.windowId
        || (focused && focused.onTerminal && focused.serverId === serverId ? focused.windowId : null);
      var currentPaneId = params.paneId
        || (focused && focused.onTerminal && focused.serverId === serverId && (!currentWindowId || focused.windowId === currentWindowId) ? focused.paneId : null)
        || (currentWindowId && typeof this.recentPaneFor === 'function' ? this.recentPaneFor(serverId, currentWindowId) : null);
      var items = [];
      var ranks = { permission: 0, needs_you: 0, failed: 1, working: 2, monitoring: 2.5, done: 3 };
      (sessions || []).forEach(function (session) {
        (session.windows || []).forEach(function (win) {
          global.AgentStatus.getWindowAgentPanes(serverId, win).forEach(function (entry) {
            var info = entry.info || {};
            var status = info.status === 'needs_you' ? 'permission' : info.status;
            if (!['permission', 'failed', 'working', 'monitoring'].includes(status)
              && !(status === 'done' && info.unread === true)) return;
            items.push({
              key: [win.id, entry.pane.id].join('\u0000'), session: session, win: win,
              pane: entry.pane, info: info, status: status,
            });
          });
        });
      });
      items.sort(function (a, b) {
        return (ranks[a.status] - ranks[b.status])
          || (Number(b.info.updatedAt || 0) - Number(a.info.updatedAt || 0))
          || String(a.key).localeCompare(String(b.key));
      });

      var state = this._crossWindowActivityByServer[serverId]
        || (this._crossWindowActivityByServer[serverId] = { order: [], statuses: {}, html: '', uiKey: '', frozen: false, pending: '', pendingAt: 0 });
      var uiKey = [
        this._liveStripCollapsed ? '1' : '0',
        this._liveStripShowAll ? '1' : '0',
        currentWindowId || '',
        currentPaneId || '',
      ].join(':');
      if (state.frozen && state.html && state.uiKey === uiKey) return state.html;
      var byKey = Object.create(null);
      items.forEach(function (item) { byKey[item.key] = item; });
      var rawOrder = items.map(function (item) { return item.key; });
      var rawSignature = rawOrder.join('\u0001');
      var oldSignature = state.order.join('\u0001');
      var urgent = items.some(function (item) {
        var previous = state.statuses[item.key];
        return (item.status === 'permission' || item.status === 'failed')
          && (!previous || previous !== item.status);
      });
      var now = Date.now();
      var displayOrder;
      if (state.frozen && state.order.length) {
        displayOrder = state.order.filter(function (key) { return Boolean(byKey[key]); });
        rawOrder.forEach(function (key) { if (displayOrder.indexOf(key) < 0) displayOrder.push(key); });
      } else if (!state.order.length || rawSignature === oldSignature || urgent) {
        displayOrder = rawOrder;
        state.pending = '';
        state.pendingAt = 0;
        global.clearTimeout(this._crossWindowActivityTimers[serverId]);
        delete this._crossWindowActivityTimers[serverId];
      } else {
        if (state.pending !== rawSignature) {
          state.pending = rawSignature;
          state.pendingAt = now;
        }
        if (now - state.pendingAt >= 3000) {
          displayOrder = rawOrder;
          state.pending = '';
          state.pendingAt = 0;
          global.clearTimeout(this._crossWindowActivityTimers[serverId]);
          delete this._crossWindowActivityTimers[serverId];
        } else {
          displayOrder = state.order.filter(function (key) { return Boolean(byKey[key]); });
          rawOrder.forEach(function (key) { if (displayOrder.indexOf(key) < 0) displayOrder.push(key); });
          if (!this._crossWindowActivityTimers[serverId]) {
            var self = this;
            this._crossWindowActivityTimers[serverId] = global.setTimeout(function () {
              delete self._crossWindowActivityTimers[serverId];
              if (global.Router && typeof global.Router.current === 'function') self.render(global.Router.current());
            }, Math.max(0, 3000 - (now - state.pendingAt)));
          }
        }
      }

      var windowAction = terminalViews().map(function (entry) {
        return entry.windowAction && entry.windowAction(serverId);
      }).find(Boolean);
      var liveCounts = { question: 0, attention: 0, failed: 0, working: 0, monitoring: 0, doneUnread: 0 };
      var selfLive = this;
      displayOrder.forEach(function (key) {
        var item = byKey[key];
        if (!item) return;
        if (item.status === 'permission') {
          if (selfLive._isQuestionStatus(item.info)) liveCounts.question += 1;
          else liveCounts.attention += 1;
        }
        else if (item.status === 'failed') liveCounts.failed += 1;
        else if (item.status === 'working') liveCounts.working += 1;
        else if (item.status === 'monitoring') liveCounts.monitoring += 1;
        else if (item.status === 'done') liveCounts.doneUnread += 1;
      });
      var visibleKeys = this._liveStripShowAll ? displayOrder : displayOrder.slice(0, 3);
      var hiddenCount = Math.max(0, displayOrder.length - visibleKeys.length);
      var inner = visibleKeys.map(function (key) {
        var item = byKey[key];
        if (!item) return '';
        var pane = item.pane;
        var info = item.info;
        var resolvedIKind = selfLive._resolvedInteractiveKind(info);
        var isQuestion = item.status === 'permission' && selfLive._isQuestionStatus(info);
        var kind = resolvedIKind || (isQuestion ? 'question' : '');
        var cue = isQuestion ? (kind === 'plan' ? '待审方案' : '待回答')
          : item.status === 'permission' ? '需确认'
            : item.status === 'failed' ? '失败'
              : item.status === 'monitoring' ? '后台监控'
                : item.status === 'unconfirmed' ? '待确认'
                  : item.status === 'done' ? '已完成' : '';
        var promptCue = item.status === 'permission' ? selfLive._decodedInteractiveCue(info) : '';
        var liveAction = item.status === 'working' && typeof global.AgentIcons.formatLiveAction === 'function'
          ? global.AgentIcons.formatLiveAction(info)
          : { verb: '', target: '', text: '', waitingChildWork: false };
        var waitingChildWork = Boolean(liveAction && liveAction.waitingChildWork);
        var allowTool = (item.status === 'working' && !waitingChildWork) || item.status === 'permission';
        var liveTool = allowTool ? (info.toolName || '') : '';
        var customLabel = pane.label && String(pane.label).trim();
        var cleanLastMsg = typeof global.AgentIcons.sanitizePreviewText === 'function'
          ? global.AgentIcons.sanitizePreviewText(info.lastMessage, item.status)
          : (info.lastMessage || '');
        var cleanPrompt = typeof global.AgentIcons.sanitizePreviewText === 'function'
          ? global.AgentIcons.sanitizePreviewText(info.prompt, item.status)
          : (info.prompt || '');
        var isTrivialPrompt = Boolean(
          item.status === 'working'
          && (cleanPrompt || info.prompt)
          && typeof global.AgentIcons.isTrivialAckPrompt === 'function'
          && global.AgentIcons.isTrivialAckPrompt(cleanPrompt || info.prompt)
        );
        var workingTitle = '';
        if (item.status === 'working') {
          if (isTrivialPrompt) {
            workingTitle = liveAction.text || cleanLastMsg || info.label || liveTool || pane.command || cleanPrompt || info.prompt || '';
          } else if (cleanPrompt) {
            workingTitle = cleanPrompt;
          } else if (waitingChildWork) {
            workingTitle = liveAction.text || cleanLastMsg || info.reason || info.label || pane.command || '';
          } else {
            workingTitle = info.reason || cleanLastMsg || liveAction.text || info.label || liveTool || pane.command || '';
          }
        }
        var paneTitle = customLabel
          || (item.status === 'permission' ? (promptCue || info.prompt || info.reason || info.lastMessage || info.label || liveTool || pane.command || '')
            : item.status === 'monitoring' ? ((Array.isArray(info.backgroundCommands) && info.backgroundCommands[0] && (typeof info.backgroundCommands[0] === 'string' ? info.backgroundCommands[0] : (info.backgroundCommands[0].label || info.backgroundCommands[0].name || info.backgroundCommands[0].command))) || info.lastMessage || info.prompt || info.label || '后台监控中')
              : item.status === 'unconfirmed' ? (info.reason || info.prompt || '待确认状态')
                : item.status === 'working' ? workingTitle
                  : (info.prompt || info.reason || info.lastMessage || info.label || liveTool || pane.command || ''));
        paneTitle = String(paneTitle).replace(/\s+/g, ' ').trim();
        var target = { name: 'terminal', params: {
          serverId: serverId, sessionId: item.session.id, windowId: item.win.id, paneId: pane.id,
        } };
        var idAttrs = ' data-server-id="' + esc(serverId) + '" data-session="' + esc(item.session.id) + '" data-window="' + esc(item.win.id) + '" data-pane="' + esc(pane.id) + '"';
        var navAttrs = windowAction
          ? ' data-action="' + esc(windowAction) + '"' + idAttrs
          : ' data-route="' + esc(global.Router.serialize(target)) + '"' + idAttrs;
        var dragAttrs = isTmuxProvider
          ? ' draggable="true" data-pane-drag="1" data-provider="tmux"'
            + ' data-pane-count="' + esc(String((item.win.panes || []).length)) + '"'
          : '';
        var appKind = info.appKind || info.agentType || global.AgentIcons.resolveKind(pane.command || pane.name, pane.agentType);
        var isWorkingItem = item.status === 'working';
        var leadIconHtml = selfLive._renderAppStatusIcon(appKind || 'shell', item.status, {
          uidKey: 'live-' + pane.id,
          unread: info.unread,
          updatedAt: info.updatedAt,
          interactiveKind: kind,
          surface: 'pane',
        });
        var tsBucket = info.updatedAt ? Math.floor(Number(info.updatedAt) / 15000) * 15000 : 0;
        var relTime = tsBucket ? global.AgentIcons.formatRelativeTime(tsBucket) : '';
        var titleHtml = paneTitle && paneTitle !== item.win.name
          ? '<strong>' + esc(paneTitle) + '</strong><span> · ' + esc(item.win.name) + '</span>'
          : '<strong>' + esc(item.win.name) + '</strong>';
        var rightHtml = isWorkingItem
          ? (waitingChildWork && liveAction.verb && paneTitle !== liveAction.verb
            ? '<span class="sb-live-cue is-waiting-child">' + esc(liveAction.verb) + '</span>'
            : '')
          : ((cue ? '<span class="sb-live-cue">' + cue + '</span>' : '')
            + (relTime && relTime !== 'now' && relTime !== '刚刚'
              ? '<span class="sb-live-time" data-ts="' + esc(String(tsBucket)) + '">' + esc(relTime) + '</span>'
              : ''));
        var liveActionText = (liveAction && liveAction.text) ? String(liveAction.text).trim() : '';
        var tooltip;
        if (promptCue && customLabel && promptCue !== customLabel) {
          tooltip = customLabel + '：' + promptCue + ' · ' + item.win.name;
        } else {
          var tipParts = [];
          if (paneTitle) tipParts.push(paneTitle);
          if (liveActionText && liveActionText !== paneTitle && (!paneTitle || paneTitle.indexOf(liveActionText) < 0)) {
            tipParts.push(liveActionText);
          }
          if (item.win.name) tipParts.push(item.win.name);
          tooltip = tipParts.join(' · ');
        }
        var itemCls = isQuestion ? 'question'
          : (item.status === 'permission' ? 'attention' : item.status === 'done' ? 'done-unread' : item.status);
        var isCurrent = Boolean(
          currentWindowId && item.win.id === currentWindowId
          && (currentPaneId ? pane.id === currentPaneId : Boolean(pane.active))
        );
        var btnHtml = '<button type="button" class="sb-live-item is-' + esc(itemCls) + (isCurrent ? ' is-active' : '') + '"'
          + (isCurrent ? ' aria-current="true"' : '')
          + dragAttrs
          + navAttrs + ' data-locate="1" title="' + esc(tooltip) + '">'
          + leadIconHtml + '<span class="sb-live-title">' + titleHtml + '</span>'
          + (rightHtml || isCurrent ? '<span class="sb-live-right">' + rightHtml + '</span>' : '')
          + '</button>';
        var liveChildrenHtml = selfLive._renderAgentChildrenHtml(info, { maxRows: 3, compactClass: 'is-live-children' });
        return '<div class="sb-live-entry"' + idAttrs + '>' + btnHtml + liveChildrenHtml + '</div>';
      }).join('');
      var moreHtml = displayOrder.length > 3
        ? '<button type="button" class="sb-live-more" data-action="toggle-live-strip-all">'
          + (hiddenCount > 0 ? ('展开其余 ' + hiddenCount + ' 项') : '收起多余项') + '</button>'
        : '';
      var summaryParts = [];
      if (liveCounts.question) summaryParts.push('待回答 ' + liveCounts.question);
      if (liveCounts.attention) summaryParts.push('待确认 ' + liveCounts.attention);
      if (liveCounts.failed) summaryParts.push('失败 ' + liveCounts.failed);
      if (liveCounts.working) summaryParts.push('进行中 ' + liveCounts.working);
      if (liveCounts.monitoring) summaryParts.push('监控 ' + liveCounts.monitoring);
      if (liveCounts.doneUnread) summaryParts.push('已完成 ' + liveCounts.doneUnread);
      var summaryLabel = summaryParts.join(' · ');
      var liveDotCls = (liveCounts.attention + liveCounts.failed)
        ? ' is-urgent'
        : (liveCounts.question ? ' is-question' : (!(liveCounts.working + liveCounts.monitoring) && liveCounts.doneUnread ? ' is-done' : ''));
      var headHtml = items.length
        ? '<div class="sb-live-head">'
          + '<span class="sb-live-summary"><span class="sb-live-dot' + liveDotCls + '" aria-hidden="true"></span><span>' + esc(summaryLabel) + '</span></span>'
          + '<button type="button" class="sb-live-toggle" data-action="toggle-live-strip" aria-expanded="' + (this._liveStripCollapsed ? 'false' : 'true') + '">' + (this._liveStripCollapsed ? '展开' : '收起') + '</button>'
          + '</div>'
        : '';
      state.order = displayOrder;
      state.statuses = Object.create(null);
      items.forEach(function (item) { state.statuses[item.key] = item.status; });
      state.uiKey = uiKey;
      state.html = '<div class="sb-live-collapse' + (items.length ? ' is-open' : '') + '"><div class="sb-live-inner">'
        + headHtml
        + '<div class="sb-live-strip" role="region" aria-label="跨窗口动态"' + (this._liveStripCollapsed ? ' hidden' : '') + '>' + inner + moreHtml + '</div>'
        + '</div></div>';
      return state.html;
    },

    setCrossWindowActivityFrozen: function (serverId, frozen) {
      var state = this._crossWindowActivityByServer[serverId];
      if (!state || state.frozen === Boolean(frozen)) return;
      state.frozen = Boolean(frozen);
      if (!state.frozen && global.Router && typeof global.Router.current === 'function') this.render(global.Router.current());
    },

    _renderCollapsedRadar: function (serverId, route) {
      var radar = el('ms-rail-radar');
      if (!radar) return;
      if (!serverId) {
        radar.innerHTML = '';
        radar._lastHtml = '';
        return;
      }
      var workspace = this.workspace(serverId);
      var sessions = this._visibleSessions(workspace);
      var params = (route && route.params) || {};
      var focused = global.Blocks?.ui?.selectedContext?.();
      var currentWindowId = params.windowId
        || (focused && focused.onTerminal && focused.serverId === serverId ? focused.windowId : null);
      var currentPaneId = params.paneId
        || (focused && focused.onTerminal && focused.serverId === serverId ? focused.paneId : null);
      var rank = { permission: 0, needs_you: 0, failed: 1, working: 2, done: 3 };
      var hasAgentPanes = Boolean(global.AgentStatus && typeof global.AgentStatus.getWindowAgentPanes === 'function');
      var windows = [];
      sessions.forEach(function (session) {
        (session.windows || []).forEach(function (win) {
          var paneEntries = hasAgentPanes ? global.AgentStatus.getWindowAgentPanes(serverId, win) : [];
          var activePrimary = paneEntries.find(function (entry) {
            var status = entry.info && entry.info.status;
            return status === 'permission' || status === 'needs_you' || status === 'failed' || status === 'working'
              || (status === 'done' && entry.info.unread === true);
          }) || null;
          var primary = activePrimary || paneEntries[0] || null;
          var isCurrent = win.id === currentWindowId;
          if (!isCurrent && !primary) return;
          var status = primary && primary.info.status === 'needs_you' ? 'permission'
            : primary && primary.info.status || (isCurrent ? 'current' : '');
          var pane = (currentPaneId && isCurrent && (win.panes || []).find(function (item) { return item.id === currentPaneId; }))
            || (activePrimary && activePrimary.pane)
            || (win.panes || []).find(function (item) { return item.active; }) || (win.panes || [])[0] || null;
          windows.push({ session: session, win: win, pane: pane, info: primary && primary.info, status: status, current: isCurrent });
        });
      });
      windows.sort(function (a, b) {
        if (a.current !== b.current) return a.current ? -1 : 1;
        return (rank[a.status] == null ? 9 : rank[a.status]) - (rank[b.status] == null ? 9 : rank[b.status])
          || Number(a.win.index || 0) - Number(b.win.index || 0);
      });
      var windowAction = terminalViews().map(function (entry) {
        return entry.windowAction && entry.windowAction(serverId);
      }).find(Boolean);
      var html = windows.slice(0, 6).map(function (entry) {
        var target = { name: 'terminal', params: {
          serverId: serverId, sessionId: entry.session.id, windowId: entry.win.id,
        } };
        var navAttrs = windowAction
          ? ' data-action="' + esc(windowAction) + '" data-server-id="' + esc(serverId) + '"'
            + ' data-session="' + esc(entry.session.id) + '" data-window="' + esc(entry.win.id) + '"'
          : ' data-route="' + esc(global.Router.serialize(target)) + '"'
            + ' data-server-id="' + esc(serverId) + '" data-session="' + esc(entry.session.id) + '" data-window="' + esc(entry.win.id) + '"';
        var winNameStr = String(entry.win.name || entry.win.id || '?').trim();
        var isAsciiWin = /^[A-Za-z0-9]/.test(winNameStr);
        var badge = isAsciiWin ? winNameStr.slice(0, 2) : winNameStr.slice(0, 1);
        var radarDotStatus = entry.status === 'permission' && this._isQuestionStatus(entry.info)
          ? 'question'
          : (entry.status || 'current');
        return '<button type="button" class="radar-dot-btn' + (entry.current ? ' is-current' : '') + '"'
          + navAttrs + ' data-locate="1"'
          + ' data-status="' + esc(radarDotStatus) + '"'
          + ' aria-label="' + esc(entry.win.name + ' · ' + (entry.session.sshGroup || entry.session.name)) + '"'
          + ' aria-describedby="ms-rail-radar-popover">'
          + '<span class="radar-window-badge">' + esc(badge) + '</span>'
          + '<span class="radar-perf-bar" data-perf-radar-win="' + esc(entry.win.id) + '" data-perf-server="' + esc(serverId) + '" aria-hidden="true" hidden></span>'
          + '<span class="radar-status-dot is-' + esc(radarDotStatus) + '" aria-hidden="true"></span></button>';
      }, this).join('');
      if (radar._lastHtml !== html) {
        radar._lastHtml = html;
        radar.innerHTML = html;
        if (global.PerfTelemetry && typeof global.PerfTelemetry.schedulePatch === 'function') {
          global.PerfTelemetry.schedulePatch(radar);
        }
      }
    },

    showRailRadarPopover: function (anchor, serverId, sessionId, windowId) {
      var popover = el('ms-rail-radar-popover');
      if (!popover || !anchor) return;
      if (global.AgentQuotaTelemetry && typeof global.AgentQuotaTelemetry.closePopover === 'function') {
        global.AgentQuotaTelemetry.closePopover();
      }
      if (global.PerfTelemetry && typeof global.PerfTelemetry.closePopover === 'function') {
        global.PerfTelemetry.closePopover();
      }
      var workspace = this.workspace(serverId);
      var session = this._findSession(workspace, sessionId);
      var win = this._findWindow(session, windowId);
      if (!session || !win) return;
      var allEntries = (global.AgentStatus && typeof global.AgentStatus.getWindowAgentPanes === 'function')
        ? global.AgentStatus.getWindowAgentPanes(serverId, win)
        : (win.panes || []).map(function (pane) { return { pane: pane, info: {} }; });
      if (!allEntries.length && (win.panes || []).length) {
        allEntries = win.panes.map(function (pane) { return { pane: pane, info: {} }; });
      }
      var visibleEntries = allEntries.slice(0, 4);
      var overflowCount = Math.max(0, allEntries.length - visibleEntries.length);
      var windowAction = terminalViews().map(function (entry) {
        return entry.windowAction && entry.windowAction(serverId);
      }).find(Boolean);
      var self = this;
      var rows = visibleEntries.map(function (entry, idx) {
        var pane = entry.pane || {};
        var info = entry.info || {};
        var status = info.status === 'needs_you' ? 'permission' : info.status;
        var promptCue = status === 'permission' ? self._decodedInteractiveCue(info) : '';
        var rawTitle = pane.label || promptCue || info.prompt || info.reason || info.lastMessage || info.label || self._paneDisplayTitle(serverId, pane) || '';
        var title = String(rawTitle).replace(/\s+/g, ' ').trim() || ('窗格 ' + (Number.isInteger(pane.index) ? (pane.index + 1) : (idx + 1)));
        var target = {
          name: 'terminal',
          params: { serverId: serverId, sessionId: session.id, windowId: win.id, paneId: pane.id },
        };
        var navAttrs = windowAction
          ? ' data-action="' + esc(windowAction) + '" data-server-id="' + esc(serverId) + '"'
            + ' data-session="' + esc(session.id) + '" data-window="' + esc(win.id) + '"'
            + (pane.id ? ' data-pane="' + esc(pane.id) + '"' : '')
          : ' data-route="' + esc(global.Router.serialize(target)) + '"';
        var radarAppKind = (info && (info.appKind || info.agentType))
          || (global.AgentIcons && typeof global.AgentIcons.resolveKind === 'function'
            ? global.AgentIcons.resolveKind(pane.command || pane.name, pane.agentType)
            : 'shell');
        var radarIconHtml = self._renderAppStatusIcon(radarAppKind || 'shell', status, {
          uidKey: 'radar-' + (pane.id || idx),
          unread: info.unread,
          updatedAt: info.updatedAt,
          interactiveKind: self._resolvedInteractiveKind(info),
          surface: 'pane',
          size: 'sm',
        });
        return '<button type="button" class="crumb-option rail-radar-row"' + navAttrs + ' data-locate="1">'
          + radarIconHtml
          + '<span>' + esc(title) + '</span>'
          + (pane.id ? '<span class="rail-radar-perf" data-perf-pane="' + esc(pane.id) + '" data-perf-server="' + esc(serverId) + '" data-perf-variant="inline" data-perf-single="1" hidden></span>' : '')
          + '</button>';
      }).join('');
      var moreHtml = overflowCount > 0
        ? '<small class="rail-radar-more">+' + esc(String(overflowCount)) + ' 个窗格</small>'
        : '';
      popover.innerHTML = '<strong>' + esc(win.name || win.id) + '</strong><small>' + esc(session.sshGroup || session.name) + '</small>'
        + (rows ? '<div class="rail-radar-rows">' + rows + moreHtml + '</div>' : '');
      if (global.AgentIcons && typeof global.AgentIcons.syncSpinnerPhases === 'function') {
        global.AgentIcons.syncSpinnerPhases(popover);
      }
      if (global.PerfTelemetry && typeof global.PerfTelemetry.schedulePatch === 'function') {
        global.PerfTelemetry.schedulePatch(popover);
      }
      this._radarPopoverTarget = { anchor: anchor, serverId: serverId, sessionId: sessionId, windowId: win.id };
      popover.setAttribute('role', 'region');
      popover.setAttribute('aria-label', (win.name || win.id) + ' 窗格');
      popover.hidden = false;
      var anchorRect = anchor.getBoundingClientRect();
      var rail = el('ms-rail-radar');
      var railRect = rail && rail.getBoundingClientRect ? rail.getBoundingClientRect() : anchorRect;
      var width = popover.getBoundingClientRect().width || 248;
      var height = popover.getBoundingClientRect().height || 64;
      popover.style.left = Math.max(8, Math.min(railRect.right + 8, global.innerWidth - width - 8)) + 'px';
      popover.style.top = Math.max(8, Math.min(anchorRect.top, global.innerHeight - height - 8)) + 'px';
    },

    hideRailRadarPopover: function () {
      this._radarPopoverTarget = null;
      var popover = el('ms-rail-radar-popover');
      if (popover) {
        popover.hidden = true;
        popover.textContent = '';
      }
    },

    _loadWorktreePrefs: function () {
      try {
        var saved = global.localStorage && global.localStorage.getItem(this.WORKTREE_GROUPING_KEY);
        if (saved === '1' || saved === 'true') this._worktreeGrouping = true;
        else if (saved === '0' || saved === 'false') this._worktreeGrouping = false;
      } catch (_e) { /* ignore storage errors */ }
      try {
        var rawCollapsed = global.localStorage && global.localStorage.getItem(this.WORKTREE_COLLAPSED_KEY);
        if (rawCollapsed) {
          var parsed = JSON.parse(rawCollapsed);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            this._collapsedWorktreeGroups = Object.assign(Object.create(null), parsed);
          }
        }
      } catch (_e) { /* ignore storage errors */ }
    },

    _saveWorktreeCollapsed: function () {
      try {
        if (global.localStorage) {
          global.localStorage.setItem(this.WORKTREE_COLLAPSED_KEY, JSON.stringify(this._collapsedWorktreeGroups));
        }
      } catch (_e) { /* ignore storage errors */ }
    },

    _renderWorktreeGroupedTree: function (serverId, sessions, params) {
      var groups = Object.create(null);
      var order = [];
      for (var sIdx = 0; sIdx < sessions.length; sIdx += 1) {
        var session = sessions[sIdx];
        var windows = session.windows || [];
        for (var wIdx = 0; wIdx < windows.length; wIdx += 1) {
          var win = windows[wIdx];
          var panes = win.panes || [];
          var ap = panes.find(function (p) { return p.active; }) || panes[0];
          var cwd = (ap && (ap.cwd || ap.path)) || '';
          var folder = cwd ? (cwd.split(/[\\/]+/).filter(Boolean).pop() || cwd) : (session.sshGroup || session.name);
          var key = cwd || ('session:' + session.id);
          if (!groups[key]) {
            groups[key] = { label: folder, cwd: cwd, items: [] };
            order.push(key);
          }
          groups[key].items.push({ session: session, win: win });
        }
      }
      var self = this;
      return order.map(function (key) {
        var grp = groups[key];
        var collapsed = Boolean(self._collapsedWorktreeGroups[key]);
        var expanded = !collapsed;
        var rows = expanded ? grp.items.map(function (entry) {
          return self._renderWindowRow(serverId, entry.session, entry.win, params);
        }).join('') : '';
        var rightHtml = '';
        if (!expanded) {
          var grpWins = grp.items.map(function (entry) { return entry.win; });
          var grpPills = self._renderStatusPills(self._collectPaneStatusCounts(serverId, grpWins));
          rightHtml = '<span class="tree-session-right">'
            + (grpPills ? '<span class="tree-session-status">' + grpPills + '</span>' : '')
            + '<span class="sb-collapse-pill" aria-hidden="true">' + COLLAPSE_TRI_SVG + grp.items.length + '</span>'
            + '</span>';
        }
        return '<div class="tree-session-group" data-worktree-group="' + esc(key) + '"><div class="tree-session-row" data-entity-name="' + esc(grp.label) + '" data-worktree-key="' + esc(key) + '">'
          + '<button type="button" class="tree-item" data-worktree-toggle="' + esc(key) + '" title="' + esc(grp.cwd || grp.label) + '" aria-expanded="' + (expanded ? 'true' : 'false') + '">'
          + '<span class="tree-session-name">' + esc(grp.label) + '</span>'
          + rightHtml
          + '<span class="cmd">' + grp.items.length + '</span></button></div>'
          + (expanded ? ('<div class="tree-window-list">' + rows + '</div>') : '')
          + '</div>';
      }).join('');
    },

    setWorktreeGrouping: function (enabled) {
      this._worktreeGrouping = Boolean(enabled);
      try {
        if (global.localStorage) {
          global.localStorage.setItem(this.WORKTREE_GROUPING_KEY, this._worktreeGrouping ? '1' : '0');
        }
      } catch (_e) { /* ignore storage errors */ }
      if (typeof this.render === 'function' && global.Router && typeof global.Router.current === 'function') {
        try { this.render(global.Router.current()); } catch { /* ignore */ }
      }
    },

    toggleWorktreeGroup: function (groupKey) {
      if (!groupKey) return;
      if (this._collapsedWorktreeGroups[groupKey]) delete this._collapsedWorktreeGroups[groupKey];
      else this._collapsedWorktreeGroups[groupKey] = true;
      this._saveWorktreeCollapsed();
      if (typeof this.render === 'function' && global.Router && typeof global.Router.current === 'function') {
        try { this.render(global.Router.current()); } catch { /* ignore */ }
      }
    },

    _renderAgentChildrenHtml: function (info, opts) {
      if (!info || !global.AgentIcons || typeof global.AgentIcons.formatChildRows !== 'function') return '';
      var o = opts && typeof opts === 'object' ? opts : {};
      var formatted = global.AgentIcons.formatChildRows(info, { maxRows: o.maxRows || 3, now: o.now });
      if (!formatted || !formatted.rows || !formatted.rows.length) return '';
      var extraCls = o.compactClass ? (' ' + o.compactClass) : '';
      var rowsHtml = formatted.rows.map(function (row) {
        var icoHtml = row.kind === 'timer'
          ? '<span class="agent-child-ico is-timer" aria-hidden="true">' + CHILD_TIMER_SVG + '</span>'
          : (row.kind === 'command'
              ? '<span class="agent-child-ico is-cmd" aria-hidden="true">' + CHILD_CMD_SVG + '</span>'
              : '<span class="agent-child-ico is-dot is-' + esc(row.status || 'working') + '" aria-hidden="true"></span>');
        var trailText = row.detail || '';
        var timeAttr = row.expiresAt > 0 ? ' data-expires-at="' + esc(String(row.expiresAt)) + '"' : '';
        var timeHtml = row.timeText
          ? '<span class="agent-child-time"' + timeAttr + '>' + esc(row.timeText) + '</span>'
          : '';
        var tipParts = [row.name, trailText, row.timeText].filter(Boolean);
        return '<div class="tree-agent-child is-kind-' + esc(row.kind) + ' is-' + esc(row.status || 'working') + '" role="listitem" title="' + esc(tipParts.join(' · ')) + '">'
          + icoHtml
          + '<span class="agent-child-line">'
          + '<span class="agent-child-name">' + esc(row.name) + '</span>'
          + (trailText ? '<span class="agent-child-sep" aria-hidden="true">·</span><span class="agent-child-detail">' + esc(trailText) + '</span>' : '')
          + '</span>'
          + timeHtml
          + '</div>';
      }).join('');
      if (formatted.overflow > 0) {
        rowsHtml += '<div class="tree-agent-child is-overflow" role="listitem">+' + esc(String(formatted.overflow)) + '</div>';
      }
      return '<div class="tree-agent-children' + extraCls + '" role="list" aria-label="子任务与后台任务">' + rowsHtml + '</div>';
    },

    _renderAgentRows: function (serverId, session, win, params, windowAction) {
      if (!global.AgentStatus || typeof global.AgentStatus.getWindowAgentPanes !== 'function' || !global.AgentIcons) {
        return '';
      }
      var agentPanes = global.AgentStatus.getWindowAgentPanes(serverId, win);
      if (!agentPanes.length) return '';

      var displayCommand = '';
      var panes = win.panes || [];
      var dp = panes.find(function (item) { return item.active; }) || panes[0];
      if (dp) {
        displayCommand = String(dp.command || dp.name || '').split(/[\\/]+/).filter(Boolean).pop() || '';
        displayCommand = displayCommand.replace(/\.exe$/i, '');
      }

      var single = agentPanes[0];
      var singleInfo = single && single.info;
      var hasSingleSubagents = Boolean(singleInfo && Array.isArray(singleInfo.subagents) && singleInfo.subagents.length > 0);
      var hasSingleBg = Boolean(singleInfo && Array.isArray(singleInfo.backgroundCommands) && singleInfo.backgroundCommands.length > 0);
      var richSingle = agentPanes.length === 1 && Boolean(
        singleInfo.shortModel
        || singleInfo.prompt
        || singleInfo.subagentCount > 0
        || hasSingleSubagents
        || hasSingleBg
        || (singleInfo.status && singleInfo.status !== 'idle' && singleInfo.label && singleInfo.label !== displayCommand && singleInfo.label !== win.name)
      );
      if (agentPanes.length < 2 && !richSingle) return '';

      var focused = global.Blocks?.ui?.selectedContext();
      var activePaneId = (focused && focused.onTerminal && focused.serverId === serverId && focused.windowId === win.id && focused.paneId)
        || (params.windowId === win.id ? params.paneId : null);

      var selfAgentRows = this;
      var rows = agentPanes.map(function (entry) {
        var pane = entry.pane;
        var info = entry.info;
        var isPaneActive = Boolean(activePaneId && pane.id === activePaneId);
        var isQuestion = info.status === 'permission' && selfAgentRows._isQuestionStatus(info);
        var stateClass = isQuestion
          ? ' is-question'
          : (info.status === 'permission'
              ? ' is-attention'
              : (info.status === 'failed' ? ' is-failed' : (info.status === 'done' && info.unread ? ' is-done-unread' : '')));
        var customPaneName = pane && pane.label && String(pane.label).trim();
        var promptCue = info.status === 'permission' ? selfAgentRows._decodedInteractiveCue(info) : '';
        var detailText = promptCue || info.prompt || info.label || (pane && pane.title && global.AgentIcons.stripTitle ? global.AgentIcons.stripTitle(pane.title) : '');
        var titleText = customPaneName || detailText || global.AgentIcons.labelOf(info.agentType || info.appKind);
        var tooltipText = customPaneName && detailText && detailText !== customPaneName
          ? (customPaneName + ' · ' + detailText)
          : titleText;
        var relTime = info.updatedAt ? global.AgentIcons.formatRelativeTime(info.updatedAt) : '';
        var modelText = info.shortModel || '';
        var target = {
          name: 'terminal',
          params: {
            serverId: serverId,
            sessionId: session.id,
            windowId: win.id,
            paneId: pane.id,
          },
        };
        var navAttrs = windowAction
          ? ' data-action="' + esc(windowAction) + '" data-server-id="' + esc(serverId) + '" data-session="' + esc(session.id) + '" data-window="' + esc(win.id) + '" data-pane="' + esc(pane.id) + '"'
          : ' data-route="' + esc(global.Router.serialize(target)) + '"';
        var childrenHtml = selfAgentRows._renderAgentChildrenHtml(info, { maxRows: 3 });
        var subagentHtml = (!childrenHtml && info.subagentCount > 0)
          ? '<span class="agent-row-subagents" title="活跃子代理">×' + esc(String(info.subagentCount)) + '</span>'
          : '';
        var tsBucket = info.updatedAt ? Math.floor(Number(info.updatedAt) / 15000) * 15000 : 0;
        var metaHtml = (modelText || relTime)
          ? '<span class="agent-row-meta">'
            + (modelText ? '<span class="agent-row-model">' + esc(modelText) + '</span>' : '')
            + (relTime ? '<span class="agent-row-time" data-ts="' + esc(String(tsBucket || '')) + '">' + esc(relTime) + '</span>' : '')
            + '</span>'
          : '';

        var agentLeadHtml = selfAgentRows._renderAppStatusIcon(info.appKind || info.agentType || 'shell', info.status, {
          uidKey: 'pane-' + pane.id,
          unread: info.unread,
          updatedAt: info.updatedAt,
          interactiveKind: selfAgentRows._resolvedInteractiveKind(info),
          surface: 'pane',
        });

        return '<div class="tree-agent-row' + stateClass + (childrenHtml ? ' has-children' : '') + '" data-pane="' + esc(pane.id) + '" data-session="' + esc(session.id) + '" data-window="' + esc(win.id) + '" data-server-id="' + esc(serverId) + '">'
          + '<button type="button" class="tree-agent-btn ' + (isPaneActive ? 'active' : '') + '"'
          + navAttrs
          + ' title="' + esc(tooltipText) + '">'
          + agentLeadHtml
          + '<span class="agent-row-title">' + esc(titleText) + '</span>'
          + subagentHtml
          + metaHtml
          + '<span class="agent-row-perf" data-perf-pane="' + esc(pane.id) + '" data-perf-server="' + esc(serverId) + '" data-perf-variant="inline" hidden></span>'
          + '</button>'
          + childrenHtml
          + '</div>';
      }).join('');

      return '<div class="tree-agent-list" data-window="' + esc(win.id) + '">' + rows + '</div>';
    },

    _resolveWindowStageMode: function (serverId, windowId, isActive) {
      if (global.Workbench && typeof global.Workbench.getStageMode === 'function') {
        var wbMode = global.Workbench.getStageMode(serverId, windowId);
        if (wbMode) return String(wbMode);
      }
      if (isActive && global.document && typeof global.document.querySelector === 'function') {
        var modeNode = global.document.querySelector('[data-stage-mode]');
        var domMode = modeNode && modeNode.getAttribute('data-stage-mode');
        if (domMode) return String(domMode);
      }
      return null;
    },

    _renderPaneRows: function (serverId, session, win, params, windowAction) {
      var workspace = this.workspace(serverId);
      var provider = (workspace && workspace.provider) || '';
      var isTmux = provider === 'tmux';
      var panes = Array.isArray(win && win.panes) ? win.panes : [];
      if (panes.length < 2) return '';

      var infoByPaneId = Object.create(null);
      if (global.AgentStatus && typeof global.AgentStatus.getWindowAgentPanes === 'function') {
        global.AgentStatus.getWindowAgentPanes(serverId, win).forEach(function (entry) {
          if (entry && entry.pane && entry.pane.id && entry.info) {
            infoByPaneId[entry.pane.id] = entry.info;
          }
        });
      }

      var focused = global.Blocks?.ui?.selectedContext?.();
      var activeWindow = params.windowId === win.id
        || Boolean(focused && focused.onTerminal && focused.serverId === serverId && focused.windowId === win.id);
      var activePaneId = (focused && focused.onTerminal && focused.serverId === serverId && focused.windowId === win.id && focused.paneId)
        || (params.windowId === win.id ? params.paneId : null);

      var selfPaneRows = this;
      var hasIcons = Boolean(global.AgentIcons);
      var rows = panes.map(function (pane, idx) {
        var info = infoByPaneId[pane.id]
          || (global.AgentStatus && typeof global.AgentStatus.getPane === 'function'
            ? global.AgentStatus.getPane(serverId, pane.id)
            : null);
        var status = info && info.status === 'needs_you' ? 'permission' : (info && info.status) || '';
        var isQuestion = status === 'permission' && selfPaneRows._isQuestionStatus(info);
        var stateClass = isQuestion
          ? ' is-question'
          : (status === 'permission'
              ? ' is-attention'
              : (status === 'failed'
                  ? ' is-failed'
                  : (status === 'done' && info && info.unread ? ' is-done-unread' : '')));
        var isPaneActive = Boolean(activeWindow && (activePaneId ? pane.id === activePaneId : Boolean(pane.active)));

        var customLabel = pane && pane.label && String(pane.label).trim();
        var strippedTitle = pane && pane.title
          ? (hasIcons && typeof global.AgentIcons.stripTitle === 'function'
              ? global.AgentIcons.stripTitle(pane.title)
              : String(pane.title))
          : '';
        strippedTitle = String(strippedTitle || '').replace(/\s+/g, ' ').trim();
        var cmdBase = pane ? String(pane.command || pane.name || '').split(/[\\/]+/).filter(Boolean).pop() || '' : '';
        cmdBase = cmdBase.replace(/\.exe$/i, '').trim();
        var agentLabel = info && (info.label
          || (hasIcons && typeof global.AgentIcons.labelOf === 'function' && (info.agentType || info.appKind)
            ? global.AgentIcons.labelOf(info.agentType || info.appKind)
            : ''));
        var paneName = customLabel
          || (info && info.label && String(info.label).trim())
          || strippedTitle
          || cmdBase
          || agentLabel
          || ('窗格 ' + (pane && pane.index != null ? pane.index : idx));

        var appKind = (info && (info.appKind || info.agentType))
          || (hasIcons && typeof global.AgentIcons.resolveKind === 'function'
            ? global.AgentIcons.resolveKind((pane && (pane.command || pane.name)) || '', pane && pane.agentType)
            : '');
        var resolvedPaneIKind = selfPaneRows._resolvedInteractiveKind(info);
        var paneLeadHtml = (hasIcons && (appKind || status))
          ? selfPaneRows._renderAppStatusIcon(appKind || 'shell', status, {
              uidKey: 'pane-' + pane.id,
              unread: Boolean(info && info.unread),
              updatedAt: info && info.updatedAt,
              interactiveKind: resolvedPaneIKind,
              surface: 'pane',
            })
          : '';

        var cue = isQuestion
          ? (resolvedPaneIKind === 'plan' ? '待审方案' : '待回答')
          : status === 'permission' ? '需确认'
            : status === 'failed' ? '失败'
              : status === 'monitoring' ? '监控'
                : status === 'unconfirmed' ? '待确认'
                  : (status === 'done' && info && info.unread) ? '已完成' : '';

        var subagentHtml = (info && info.subagentCount > 0)
          ? '<span class="agent-row-subagents" title="活跃子代理">×' + esc(String(info.subagentCount)) + '</span>'
          : '';
        var tsBucket = (info && info.updatedAt) ? Math.floor(Number(info.updatedAt) / 15000) * 15000 : 0;
        var relTime = (tsBucket && hasIcons && typeof global.AgentIcons.formatRelativeTime === 'function')
          ? global.AgentIcons.formatRelativeTime(tsBucket)
          : '';
        if (relTime === 'now' || relTime === '刚刚') relTime = '';
        var metaHtml = (cue || relTime)
          ? '<span class="agent-row-meta">'
            + (cue ? '<span class="tree-pane-cue">' + esc(cue) + '</span>' : '')
            + (relTime ? '<span class="agent-row-time" data-ts="' + esc(String(tsBucket)) + '">' + esc(relTime) + '</span>' : '')
            + '</span>'
          : '';

        var target = {
          name: 'terminal',
          params: {
            serverId: serverId,
            sessionId: session.id,
            windowId: win.id,
            paneId: pane.id,
          },
        };
        var navAttrs = windowAction
          ? ' data-action="' + esc(windowAction) + '" data-server-id="' + esc(serverId) + '"'
            + ' data-session="' + esc(session.id) + '" data-window="' + esc(win.id) + '" data-pane="' + esc(pane.id) + '"'
          : ' data-route="' + esc(global.Router.serialize(target)) + '"'
            + ' data-server-id="' + esc(serverId) + '" data-session="' + esc(session.id) + '"'
            + ' data-window="' + esc(win.id) + '" data-pane="' + esc(pane.id) + '"';
        var dragAttrs = isTmux
          ? ' draggable="true" data-pane-drag="1" data-provider="tmux" data-pane-count="' + esc(String(panes.length)) + '"'
          : ' data-provider="' + esc(provider) + '"';

        return '<button type="button" class="tree-pane-row' + stateClass + (isPaneActive ? ' active' : '') + '"'
          + (isPaneActive ? ' aria-current="true"' : '')
          + dragAttrs
          + navAttrs
          + ' data-locate="1"'
          + ' title="' + esc(paneName) + '">'
          + paneLeadHtml
          + '<span class="agent-row-title">' + esc(paneName) + '</span>'
          + subagentHtml
          + metaHtml
          + '</button>';
      }).join('');

      return '<div class="tree-pane-list" data-sidebar-pane-list="1"'
        + ' data-server-id="' + esc(serverId) + '" data-provider="' + esc(provider) + '"'
        + ' data-session="' + esc(session.id) + '" data-window="' + esc(win.id) + '"'
        + ' data-entity-name="' + esc(win.name) + '">'
        + rows
        + '</div>';
    },

    _renderWindowRow: function (serverId, session, win, params) {
      var workspace = this.workspace(serverId);
      var actions = (workspace && workspace.actions) || {};
      var windowAction = terminalViews().map(function (entry) { return entry.windowAction && entry.windowAction(serverId); }).find(Boolean);
      var focused = global.Blocks?.ui?.selectedContext();
      var active = params.windowId === win.id || !!(focused && focused.onTerminal && focused.serverId === serverId && focused.windowId === win.id);
      var panes = Array.isArray(win.panes) ? win.panes : [];
      var pane = panes[0];
      var displayPane = panes.find(function (item) { return item.active; }) || pane;
      var targetPane = this.resolveWindowPane(serverId, win);
      var target = {
        name: 'terminal',
        params: {
          serverId: serverId,
          sessionId: session.id,
          windowId: win.id,
          paneId: targetPane ? targetPane.id : undefined,
        },
      };
      var command = displayPane ? String(displayPane.command || displayPane.name || '').split(/[\\/]+/).filter(Boolean).pop() || '' : '';
      command = command.replace(/\.exe$/i, '');
      if (command === win.name || this._isIdleShellCommand(command)) command = '';

      var winAgent = global.AgentStatus && typeof global.AgentStatus.getWindow === 'function'
        ? global.AgentStatus.getWindow(serverId, win)
        : null;
      var counts = this._collectPaneStatusCounts(serverId, [win]);
      var winPillsHtml = this._renderStatusPills(counts);
      var appKind = (winAgent && winAgent.appKind)
        || (global.AgentIcons && displayPane ? global.AgentIcons.resolveKind(displayPane.command || displayPane.name, displayPane.agentType) : '');
      var winAppHtml = (appKind && global.AgentIcons) ? global.AgentIcons.appIcon(appKind, 'win-' + win.id) : '';
      if (winAppHtml && global.AgentIcons && typeof global.AgentIcons.isAgentKind === 'function' && global.AgentIcons.isAgentKind(appKind)) {
        command = '';
      }
      var stateCls = winAgent && winAgent.status === 'permission'
        ? (this._isQuestionStatus(winAgent) ? ' is-question' : ' is-attention')
        : (winAgent && winAgent.status === 'failed'
            ? ' is-failed'
            : (winAgent && winAgent.status === 'done' && winAgent.unread ? ' is-done-unread' : ''));
      var hasWinExtras = Boolean(command || winPillsHtml);
      var winPerfHtml = '<span class="sb-win-pill is-perf"'
        + ' data-perf-win="' + esc(win.id) + '"'
        + ' data-perf-server="' + esc(serverId) + '"'
        + ' data-perf-has-pills="' + (winPillsHtml ? '1' : '0') + '"'
        + ' hidden></span>';
      var winRightHtml = '<span class="sb-win-right' + (hasWinExtras ? '' : ' is-perf-only') + '">'
        + (command ? '<span class="cmd">' + esc(command) + '</span>' : '')
        + winPillsHtml
        + winPerfHtml
        + '</span>';
      var menuHtml = (windowAction || actions.renameWindow || actions.closeWindow)
        ? '<span class="tree-row-actions"><button type="button" class="tree-add-button tree-menu-button" data-action="workspace-entity-menu"'
          + ' aria-label="' + esc(win.name) + ' 的窗口操作" aria-haspopup="menu" aria-expanded="false"'
          + ' aria-controls="ms-sidebar-context-menu">' + treeDotsSvg() + '</button></span>'
        : '';

      return '<div class="tree-window-row"'
        + ' data-sidebar-entity="window"'
        + ' data-server-id="' + esc(serverId) + '" data-provider="' + esc((workspace && workspace.provider) || '') + '"'
        + ' data-session="' + esc(session.id) + '" data-window="' + esc(win.id) + '"'
        + ' data-window-index="' + esc(String(win.index)) + '"'
        + ' data-entity-name="' + esc(win.name) + '">'
        + '<button type="button" class="tree-item ' + (active ? 'active' : '') + stateCls + '"'
        + (windowAction ? ' data-action="' + esc(windowAction) + '" data-server-id="' + esc(serverId) + '" data-session="' + esc(session.id) + '" data-window="' + esc(win.id) + '"' : ' data-route="' + esc(global.Router.serialize(target)) + '"')
        + ' title="' + esc(win.name) + '"'
        + (active ? ' aria-current="page"' : '')
        + '>'
        + (winAppHtml ? '<span class="sb-icon-slot">' + winAppHtml + '</span>' : '')
        + '<span class="tree-item-name">' + esc(win.name) + '</span>'
        + (active ? '<span class="sb-active-bar sb-active-dot" aria-hidden="true"></span>' : '')
        + winRightHtml + '</button>'
        + menuHtml
        + '</div>';
    },

    _renderWindows: function (serverId, session, params, mobile) {
      var windows = session.windows || [];
      if (windows.length === 0) return '';
      var self = this;
      return '<div class="tree-window-list">' + windows.map(function (win) {
        return self._renderWindowRow(serverId, session, win, params);
      }).join('') + '</div>';
    },

    _renderUnavailableTree: function (serverId, health) {
      var stateTone = tone(health.state);
      var repair = health.state === 'auth_required' || health.state === 'host_key_error'
        ? '<button type="button" class="ms-btn primary" data-route="'
          + esc(global.Router.serialize({ name: 'server', params: { serverId: serverId, section: 'connection' } }))
          + '">修复连接</button>'
        : '<button type="button" class="ms-btn primary" data-action="probe">' + icon('refresh') + '重新检测</button>';
      return '<div class="tree-section-head"><span>工作区</span></div>'
        + '<div class="workspace-missing"><strong>' + esc(stateTone.label) + '</strong>'
        + '<p>当前无法连接工作区。</p>'
        + '<div class="workspace-missing-actions">' + repair + '</div></div>';
    },

    _renderMobile: function (route) {
      var title = el('ms-mobile-title');
      var subtitle = el('ms-mobile-subtitle');
      var trigger = global.document.querySelector('.mobile-workspace-trigger');
      if (!title || !subtitle || !trigger) return;
      var mode = this.mode(route);
      var isTerminal = mode === 'terminal';
      var serverId = mode === 'status' ? this.statusServerId(route) : this.activeServerId();
      var server = this.server(serverId);
      var backBtn = el('ms-mobile-back');
      var backLabel = el('ms-mobile-back-label');
      var pushCenter = el('ms-mobile-push-center');
      var pushTitle = el('ms-mobile-push-title');
      var statusHostBtn = el('ms-mobile-status-host');
      var statusMoreBtn = el('ms-mobile-status-more');
      var standalone = this.isStandaloneStatus(route);

      trigger.disabled = false;
      trigger.setAttribute('aria-expanded', String(this.isMobileWorkspaceOpen()));
      var workspaceMark = trigger.querySelector('.mobile-workspace-mark');
      if (workspaceMark) {
        workspaceMark.innerHTML = mobileIcon('menu', { size: 20, className: 'ms-icon' });
      }

      if (isTerminal) {
        trigger.hidden = false;
        if (backBtn) backBtn.hidden = true;
        if (pushCenter) pushCenter.hidden = true;
        if (statusHostBtn) statusHostBtn.hidden = true;
        if (statusMoreBtn) statusMoreBtn.hidden = true;
        var params = (route && route.params) || {};
        var workspace = this.workspace(serverId);
        var entry = terminalView(route);
        if (entry) {
          var ctx = typeof entry.currentContext === 'function' ? entry.currentContext() : null;
          var wbSession = this._findSession(workspace, ctx && ctx.sessionId);
          var wbWin = this._findWindow(wbSession, ctx && ctx.windowId);
          title.textContent = wbWin ? (wbWin.index + ' ' + wbWin.name) : entry.title(route);
          subtitle.textContent = wbSession ? wbSession.name : (server ? server.name : serverId);
        } else {
          var session = this._findSession(workspace, params.sessionId);
          var win = this._findWindow(session, params.windowId);
          title.textContent = win ? (win.index + ' ' + win.name) : '选择工作区';
          subtitle.textContent = session ? (session.sshGroup || session.name) : (server ? server.name : serverId);
        }
      } else {
        var pageTitleText = this._titleFor(route);
        if (mode === 'settings' && route && route.params && route.params.section) {
          var secId = route.params.section;
          var secEntry = this.settingsSection(secId);
          pageTitleText = MOBILE_SETTINGS_TITLES[secId] || (secEntry && secEntry.label) || pageTitleText;
        }
        title.textContent = pageTitleText;
        subtitle.textContent = server ? server.name : serverId;

        if (backBtn) {
          trigger.hidden = true;
          var isSettingsSubpage = Boolean(mode === 'settings' && route && route.params && route.params.section);
          var backText = isSettingsSubpage ? '设置' : '终端';
          backBtn.hidden = standalone;
          backBtn.dataset.backTarget = isSettingsSubpage ? 'settings' : 'terminal';
          backBtn.setAttribute('aria-label', isSettingsSubpage ? '返回设置' : '返回终端');
          backBtn.innerHTML = mobileIcon('chevron-left', { size: 18 })
            + '<span id="ms-mobile-back-label">' + esc(backText) + '</span>';
        } else {
          trigger.hidden = false;
        }

        if (pushCenter) {
          pushCenter.hidden = false;
          if (mode === 'status') {
            if (pushTitle) pushTitle.hidden = true;
            if (statusHostBtn) {
              var hostHealth = this.health(serverId);
              var hostTone = tone(hostHealth.state);
              var hostName = server ? server.name : serverId;
              statusHostBtn.hidden = false;
              statusHostBtn.dataset.serverId = serverId;
              statusHostBtn.setAttribute('aria-expanded', String(this.isMobileHostSheetOpen()));
              statusHostBtn.setAttribute('aria-label', '切换主机，当前 ' + hostName);
              statusHostBtn.innerHTML = '<span class="dot ' + esc(hostTone.dot) + '" aria-hidden="true"></span>'
                + '<span class="mobile-host-pill-name">' + esc(hostName) + '</span>'
                + mobileIcon('chevron-down', { size: 14, className: 'ms-icon mobile-host-pill-chev' });
            }
          } else {
            if (statusHostBtn) statusHostBtn.hidden = true;
            if (pushTitle) {
              pushTitle.hidden = false;
              pushTitle.textContent = pageTitleText;
            }
          }
        }

        if (statusMoreBtn) {
          statusMoreBtn.hidden = mode !== 'status';
          statusMoreBtn.dataset.serverId = serverId;
          if (mode === 'status') {
            statusMoreBtn.innerHTML = mobileIcon('ellipsis', { size: 20 });
          }
        }
      }

      trigger.title = subtitle.textContent + ' / ' + title.textContent;
      trigger.setAttribute('aria-label', '导航与工作台 · ' + trigger.title);

      var filesDisabled = !isTerminal || !this.mobilePaneId(route);
      var filesTitle = filesDisabled ? '进入终端后浏览文件' : '浏览当前窗格目录';
      global.document.querySelectorAll('.mobile-dock [data-action="mobile-files"], .ms-mobile-sheet-nav [data-action="mobile-files"]').forEach(function (files) {
        files.disabled = filesDisabled;
        files.title = filesTitle;
      });
      this._syncMobileTriggers();
    },

    mobilePaneId: function (route) {
      var entry = terminalView(route);
      if (entry) return entry.currentContext().paneId;
      var params = (route && route.params) || {};
      var session = this._findSession(this.workspace(params.serverId || 'local'), params.sessionId);
      var win = this._findWindow(session, params.windowId);
      var live = global.state;
      var target = global.TerminalTarget;
      if (live && target && target.serverId === (params.serverId || 'local')
        && target.sessionId === params.sessionId && target.windowId === params.windowId && live.currentPane) return live.currentPane;
      return params.paneId || (win && win.panes && win.panes[0] && win.panes[0].id) || null;
    },

    _ensureMobileOverlayRegistration: function () {
      var coord = global.AnymuxMobileOverlay;
      if (!coord || typeof coord.register !== 'function') return;
      if (this._registeredOverlayCoord === coord) return;
      this._registeredOverlayCoord = coord;
      var self = this;
      coord.register('mobile-workspace-sheet', {
        level: 2,
        isOpen: function () { return self.isMobileWorkspaceOpen(); },
        close: function () { self.closeMobileWorkspaceSheet({ restoreFocus: false }); },
      });
      coord.register('mobile-tools-sheet', {
        level: 2,
        isOpen: function () { return self.isMobileToolsSheetOpen(); },
        close: function () { self.closeMobileToolsSheet({ restoreFocus: false, closeParkedWorkspace: true }); },
      });
      coord.register('mobile-host-sheet', {
        level: 2,
        isOpen: function () { return self.isMobileHostSheetOpen(); },
        close: function () { self.closeMobileHostSheet({ restoreFocus: false }); },
      });
    },

    _syncMobileTriggers: function () {
      var open = this.isMobileWorkspaceOpen();
      global.document.querySelectorAll('[data-action="mobile-workspace"]').forEach(function (button) {
        button.setAttribute('aria-expanded', String(open));
        button.setAttribute('aria-controls', 'ms-mobile-workspace-sheet');
      });
      var statusHost = el('ms-mobile-status-host');
      if (statusHost) {
        statusHost.setAttribute('aria-expanded', String(this.isMobileHostSheetOpen()));
      }
    },

    isMobileWorkspaceOpen: function () {
      var sheet = el('ms-mobile-workspace-sheet');
      return Boolean(sheet && !sheet.hidden);
    },

    isMobileToolsSheetOpen: function () {
      return !!el('ms-mobile-tools-sheet');
    },

    isMobileHostSheetOpen: function () {
      return !!el('ms-mobile-host-sheet');
    },

    _mobileWorkspaceTrigger: function () {
      return global.document.querySelector('.mobile-workspace-trigger');
    },

    _ensureMobileQuickSshLoaded: function () {
      var self = this;
      if (!this._mobileQuickSshSubscribed && typeof global.addEventListener === 'function') {
        this._mobileQuickSshSubscribed = true;
        global.addEventListener('anymux-ssh-connections-changed', function (ev) {
          var next = ev && ev.detail && Array.isArray(ev.detail.connections) ? ev.detail.connections.slice() : null;
          if (next) {
            self._mobileQuickSshConnections = next;
            self._mobileQuickSshFetched = true;
            self._rerenderOpenMobileHostLists();
          }
        });
      }
      var mgr = global.SshManager;
      if (!mgr) return;
      if (typeof mgr.getCachedQuickConnections === 'function') {
        var cached = mgr.getCachedQuickConnections();
        if (Array.isArray(cached)) {
          this._mobileQuickSshConnections = cached;
          this._mobileQuickSshFetched = true;
          return;
        }
      }
      if (this._mobileQuickSshFetched || this._mobileQuickSshLoading || typeof mgr.listQuickConnections !== 'function') return;
      this._mobileQuickSshLoading = true;
      Promise.resolve(mgr.listQuickConnections())
        .then(function (list) {
          self._mobileQuickSshConnections = Array.isArray(list) ? list.slice() : [];
        })
        .catch(function () {
          if (!Array.isArray(self._mobileQuickSshConnections)) self._mobileQuickSshConnections = [];
        })
        .finally(function () {
          self._mobileQuickSshLoading = false;
          self._mobileQuickSshFetched = true;
          self._rerenderOpenMobileHostLists();
        });
    },

    _rerenderOpenMobileHostLists: function () {
      if (this.isMobileWorkspaceOpen() && this._mobileWorkspaceHostMode) {
        this._syncMobileWorkspaceHostView();
      }
      if (this.isMobileHostSheetOpen()) {
        this._syncMobileHostSheet(global.Store.getState().route || {});
      }
    },

    _bindMobileHostListEvents: function (container) {
      if (!container || container._mobileHostEventsBound) return;
      container._mobileHostEventsBound = true;
      var self = this;
      container.addEventListener('click', function (event) {
        var manageBtn = event.target && event.target.closest && event.target.closest('[data-action="mobile-ssh-manage"]');
        if (manageBtn) {
          event.stopPropagation();
          self.closeMobileWorkspaceSheet({ restoreFocus: false });
          self.closeMobileHostSheet({ restoreFocus: false });
          if (global.Router && typeof global.Router.go === 'function') {
            global.Router.go({ name: 'ssh', params: {} });
          }
          return;
        }
        var sshBtn = event.target && event.target.closest && event.target.closest('[data-action="mobile-quick-ssh-connect"]');
        if (sshBtn && !sshBtn.disabled) {
          event.stopPropagation();
          var sshId = sshBtn.dataset.sshId;
          var mgr = global.SshManager;
          if (!sshId || !mgr || typeof mgr.connectQuick !== 'function') {
            self.toast('快捷 SSH 暂不可用');
            return;
          }
          var hint = Array.isArray(self._mobileQuickSshConnections)
            ? self._mobileQuickSshConnections.find(function (item) { return item.id === sshId; })
            : null;
          sshBtn.disabled = true;
          var backStack = global.AnymuxBackStack;
          var suspended = Boolean(backStack && typeof backStack.suspendRecycle === 'function');
          if (suspended) backStack.suspendRecycle();
          self.closeMobileWorkspaceSheet({ restoreFocus: false });
          self.closeMobileHostSheet({ restoreFocus: false });
          Promise.resolve()
            .then(function () { return mgr.connectQuick(sshId, hint); })
            .catch(function (err) {
              self.toast('SSH 连接失败：' + ((err && err.message) || '未知错误'));
            })
            .finally(function () {
              if (suspended && typeof backStack.resumeRecycle === 'function') backStack.resumeRecycle();
              if (sshBtn.isConnected) sshBtn.disabled = false;
            });
        }
      });
    },

    buildMobileStatusMoreItems: function (targetId, handlers) {
      var server = this.server(targetId);
      if (!server) return [];
      var workspace = this.workspace(targetId);
      var h = handlers || {};
      var items = [
        {
          id: 'sessions',
          label: 'tmux 快照与备份',
          icon: mobileIcon('archive', { size: 18 }),
          action: function () {
            if (global.Router && typeof global.Router.go === 'function') {
              global.Router.go({ name: 'server', params: { serverId: targetId, section: 'sessions' } });
            }
          },
        },
        {
          id: 'connection',
          label: '连接与组件',
          icon: mobileIcon('sliders', { size: 18 }),
          action: function () {
            if (global.Router && typeof global.Router.go === 'function') {
              global.Router.go({ name: 'server', params: { serverId: targetId, section: 'connection' } });
            }
          },
        },
        { separator: true },
        {
          id: 'probe',
          label: '立即检测',
          icon: mobileIcon('refresh', { size: 18 }),
          action: function () {
            if (typeof h.onProbe === 'function') h.onProbe(targetId);
          },
        },
      ];
      if (!server.immutable) {
        items.push({
          id: 'edit-server',
          label: '编辑主机',
          icon: mobileIcon('edit', { size: 18 }),
          action: function () {
            if (typeof h.onEdit === 'function') h.onEdit(targetId);
          },
        });
      }
      if (workspace && workspace.provider !== 'unavailable') {
        items.push({ separator: true });
        items.push({
          id: 'open-workspace',
          label: '打开工作区',
          icon: mobileIcon('terminal', { size: 18 }),
          action: function () {
            if (global.Router && typeof global.Router.go === 'function') {
              global.Router.go({ name: 'terminal', params: { serverId: targetId } });
            }
          },
        });
      }
      return items;
    },

    _renderMobileHostListHtml: function (currentServerId, itemAction) {
      var self = this;
      this._ensureMobileQuickSshLoaded();
      var servers = this.servers();
      var rows = servers.map(function (server) {
        var health = self.health(server.id);
        var stateTone = tone(health.state);
        var workspace = self.workspace(server.id);
        var provider = workspace ? workspace.provider : null;
        var summary = provider === 'tmux' ? 'tmux 工作区' : stateTone.label;
        var latency = self._latencyOf(health);
        var isCurrent = server.id === currentServerId;
        return '<button type="button" class="ms-mobile-host-item' + (isCurrent ? ' is-current' : '') + '"'
          + ' data-action="' + esc(itemAction) + '" data-server-id="' + esc(server.id) + '"'
          + ' aria-pressed="' + (isCurrent ? 'true' : 'false') + '">'
          + '<span class="ms-mobile-host-status" aria-hidden="true">'
          + mobileIcon('server', { size: 16, className: 'ms-icon ms-mobile-host-kind-icon' })
          + '<span class="dot ' + esc(stateTone.dot) + '"></span>'
          + '</span>'
          + '<span class="ms-mobile-host-main">'
          + '<span class="ms-mobile-host-name">' + esc(server.name || server.id) + '</span>'
          + '<span class="ms-mobile-host-cue">' + esc(self._addressOf(server)) + ' · ' + esc(summary) + '</span>'
          + '</span>'
          + (latency && latency !== '—' ? '<span class="ms-mobile-host-latency">' + esc(latency) + '</span>' : '')
          + (isCurrent ? '<span class="ms-mobile-host-check" aria-hidden="true">' + mobileIcon('check', { size: 16 }) + '</span>' : '')
          + '</button>';
      }).join('');

      var sshList = Array.isArray(this._mobileQuickSshConnections) ? this._mobileQuickSshConnections : null;
      var sshHtml = '';
      if (this._mobileQuickSshLoading && !sshList) {
        sshHtml = '<div class="workspace-missing ms-mobile-ssh-empty">正在加载 SSH 书签…</div>';
      } else if (sshList && sshList.length > 0) {
        sshHtml = sshList.map(function (item) {
          var hostAddr = (item.username ? (item.username + '@') : '')
            + (item.host && item.host.indexOf(':') >= 0 ? '[' + item.host + ']' : (item.host || ''))
            + (item.port && Number(item.port) !== 22 ? (':' + item.port) : '');
          var groupLabel = item.group || '未分组';
          return '<button type="button" class="ms-mobile-host-item ms-mobile-ssh-item"'
            + ' data-action="mobile-quick-ssh-connect" data-ssh-id="' + esc(item.id) + '">'
            + '<span class="ms-mobile-host-status" aria-hidden="true">'
            + mobileIcon('key-round', { size: 16, className: 'ms-icon ms-mobile-host-kind-icon' })
            + '</span>'
            + '<span class="ms-mobile-host-main">'
            + '<span class="ms-mobile-host-name">' + esc(item.label || item.host || item.id) + '</span>'
            + '<span class="ms-mobile-host-cue">' + esc(hostAddr) + ' · ' + esc(groupLabel) + '</span>'
            + '</span>'
            + '<span class="ms-mobile-host-latency">连接</span>'
            + '</button>';
        }).join('');
      } else {
        sshHtml = '<div class="workspace-missing ms-mobile-ssh-empty">暂无快捷 SSH 书签</div>';
      }

      return '<div class="ms-mobile-host-section" data-host-section="managed">'
        + '<div class="ms-mobile-host-section-head" style="display:flex;align-items:center;justify-content:space-between;padding:4px 4px 8px;font-size:12px;font-weight:600;color:var(--workspace-muted,var(--text-secondary));">'
        + '<span>受管主机</span>'
        + '</div>'
        + '<div class="ms-mobile-host-list" role="list">'
        + (rows || '<div class="workspace-missing">暂无受管主机</div>')
        + '</div>'
        + '<button type="button" class="ms-mobile-host-add" data-action="add-server">'
        + mobileIcon('plus', { size: 16 }) + '<span>添加服务器</span></button>'
        + '</div>'
        + '<div class="ms-mobile-host-section" data-host-section="quick-ssh" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--workspace-line,var(--border-subtle));">'
        + '<div class="ms-mobile-host-section-head" style="display:flex;align-items:center;justify-content:space-between;padding:0 4px 8px;font-size:12px;font-weight:600;color:var(--workspace-muted,var(--text-secondary));">'
        + '<span>快速 SSH 书签</span>'
        + '<button type="button" class="ms-mobile-host-manage" data-action="mobile-ssh-manage" style="min-height:44px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:var(--workspace-accent,var(--accent-blue));font:600 12px/1 inherit;cursor:pointer;">管理书签</button>'
        + '</div>'
        + '<div class="ms-mobile-host-list" role="list">' + sshHtml + '</div>'
        + '</div>';
    },

    _syncMobileWorkspaceHostView: function () {
      var sheet = el('ms-mobile-workspace-sheet');
      if (!sheet) return;
      var hostMode = Boolean(this._mobileWorkspaceHostMode);
      var hostToggle = el('ms-mobile-workspace-host-toggle');
      var tree = el('ms-mobile-workspace-tree');
      var hosts = el('ms-mobile-workspace-hosts');
      var activeId = this.activeServerId();
      var server = this.server(activeId);
      var health = this.health(activeId);
      var stateTone = tone(health.state);
      var hostName = (server && server.name) || activeId;

      sheet.classList.toggle('is-host-mode', hostMode);
      if (hostToggle) {
        hostToggle.setAttribute('aria-expanded', String(hostMode));
        hostToggle.setAttribute('aria-label', '切换主机，当前 ' + hostName);
        hostToggle.innerHTML = '<span class="dot ' + esc(stateTone.dot) + '" aria-hidden="true"></span>'
          + '<span class="mobile-host-pill-name">' + esc(hostName) + '</span>'
          + mobileIcon('chevron-down', { size: 14, className: 'ms-icon mobile-host-pill-chev' });
      }
      if (hosts) {
        hosts.hidden = !hostMode;
        if (hostMode) {
          this._bindMobileHostListEvents(hosts);
          var nextHostHtml = this._renderMobileHostListHtml(activeId, 'mobile-workspace-select-host');
          if (hosts._lastMobileHostHtml !== nextHostHtml) {
            var prevHostScrollTop = hosts.scrollTop;
            hosts._lastMobileHostHtml = nextHostHtml;
            hosts.innerHTML = nextHostHtml;
            hosts.scrollTop = prevHostScrollTop;
          }
        }
      }
      if (tree) tree.hidden = hostMode;
    },

    setMobileWorkspaceHostMode: function (open, options) {
      var next = Boolean(open);
      if (!this.isMobileWorkspaceOpen()) {
        this._mobileWorkspaceHostMode = false;
        return;
      }
      if (this._mobileWorkspaceHostMode === next) {
        this._syncMobileWorkspaceHostView();
        return;
      }
      this._mobileWorkspaceHostMode = next;
      var self = this;
      if (next) {
        if (global.AnymuxBackStack && typeof global.AnymuxBackStack.push === 'function') {
          global.AnymuxBackStack.push({
            id: 'mobile-workspace-host-view',
            level: 2,
            label: '切换主机',
            onBack: function (ctx) {
              self.setMobileWorkspaceHostMode(false, {
                fromPopstate: Boolean(ctx && ctx.source === 'popstate'),
              });
            },
          });
        }
      } else if (global.AnymuxBackStack && typeof global.AnymuxBackStack.remove === 'function') {
        global.AnymuxBackStack.remove('mobile-workspace-host-view', {
          fromPopstate: Boolean(options && options.fromPopstate),
        });
      }
      this._syncMobileWorkspaceHostView();
    },

    toggleMobileWorkspaceHostMode: function () {
      this.setMobileWorkspaceHostMode(!this._mobileWorkspaceHostMode);
    },

    _bindMobileTreeTouchGuard: function (tree) {
      if (!tree || tree._touchGuardBound) return;
      tree._touchGuardBound = true;
      var self = this;
      var holdTimer = null;
      var clickFlushTimer = null;
      var startPos = null;
      var flushPendingTreeSync = function () {
        if (tree._holdingSidebarTouch || tree._awaitingTapClick) return;
        if (!tree._pendingTreeSync) return;
        tree._pendingTreeSync = false;
        if (tree.isConnected && tree.id === 'ms-mobile-workspace-tree') {
          self._renderMobileWorkspaceTree();
        }
      };
      var cancelClickFlush = function () {
        if (clickFlushTimer) {
          global.clearTimeout(clickFlushTimer);
          clickFlushTimer = null;
        }
        tree._awaitingTapClick = false;
      };
      var scheduleClickFlush = function (delayMs) {
        if (clickFlushTimer) global.clearTimeout(clickFlushTimer);
        clickFlushTimer = global.setTimeout(function () {
          clickFlushTimer = null;
          tree._awaitingTapClick = false;
          flushPendingTreeSync();
        }, delayMs);
      };
      var clearHold = function () {
        if (holdTimer) {
          global.clearTimeout(holdTimer);
          holdTimer = null;
        }
        cancelClickFlush();
        startPos = null;
        if (tree._holdingSidebarTouch) {
          tree._holdingSidebarTouch = false;
          flushPendingTreeSync();
        }
      };
      tree.addEventListener('touchstart', function (event) {
        if (!event.touches || event.touches.length !== 1) { clearHold(); return; }
        var row = event.target && event.target.closest && event.target.closest('[data-sidebar-entity]');
        if (!row) return;
        cancelClickFlush();
        startPos = { x: event.touches[0].clientX, y: event.touches[0].clientY };
        tree._holdingSidebarTouch = true;
        if (holdTimer) global.clearTimeout(holdTimer);
        holdTimer = global.setTimeout(clearHold, 650);
      }, { passive: true, capture: true });
      tree.addEventListener('touchmove', function (event) {
        if (!startPos || !event.touches || event.touches.length !== 1) { clearHold(); return; }
        if (Math.hypot(event.touches[0].clientX - startPos.x, event.touches[0].clientY - startPos.y) > 10) {
          clearHold();
        }
      }, { passive: true, capture: true });
      tree.addEventListener('touchend', function () {
        if (holdTimer) {
          global.clearTimeout(holdTimer);
          holdTimer = null;
        }
        if (!startPos) {
          clearHold();
          return;
        }
        startPos = null;
        if (tree._holdingSidebarTouch) {
          tree._holdingSidebarTouch = false;
          // Defer pending tree rebuild until synthetic click dispatches to the tapped row.
          tree._awaitingTapClick = true;
          scheduleClickFlush(400);
        }
      }, { passive: true, capture: true });
      tree.addEventListener('click', function () {
        if (tree._awaitingTapClick || clickFlushTimer) {
          scheduleClickFlush(0);
        }
      });
      tree.addEventListener('touchcancel', clearHold, { passive: true, capture: true });
    },

    _renderMobileWorkspaceTree: function () {
      var tree = el('ms-mobile-workspace-tree');
      if (!tree) return;
      this._bindMobileTreeTouchGuard(tree);
      var route = global.Store.getState().route || {};
      var activeId = this.activeServerId();
      var nextHtml = this._renderTree(activeId, route, true);
      if (tree._lastMobileTreeHtml !== nextHtml) {
        var ctxOpenOnTree = Boolean(
          global.ContextMenu
          && typeof global.ContextMenu.isOpen === 'function'
          && global.ContextMenu.isOpen()
          && global.MsApp
          && global.MsApp._sidebarContextOrigin
          && tree.contains(global.MsApp._sidebarContextOrigin)
        );
        if (tree._holdingSidebarTouch || tree._awaitingTapClick || ctxOpenOnTree) {
          tree._pendingTreeSync = true;
        } else {
          tree._pendingTreeSync = false;
          var prevScrollTop = tree.scrollTop;
          tree._lastMobileTreeHtml = nextHtml;
          tree.innerHTML = nextHtml;
          tree.scrollTop = prevScrollTop;
          if (global.AgentIcons && typeof global.AgentIcons.syncSpinnerPhases === 'function') {
            global.AgentIcons.syncSpinnerPhases(tree);
          }
          if (global.PerfTelemetry && typeof global.PerfTelemetry.schedulePatch === 'function') {
            global.PerfTelemetry.schedulePatch(tree);
          }
        }
      }
      var sheet = el('ms-mobile-workspace-sheet');
      var mode = this.mode(route);
      var isTerm = mode === 'terminal';
      if (sheet) {
        sheet.classList.toggle('has-terminal', isTerm);
        var hostTargetRoute = global.Router.serialize({
          name: 'server',
          params: { serverId: activeId, section: this.defaultStatusSection() },
        });
        var nav = sheet.querySelector('.ms-mobile-sheet-nav');
        if (!nav) {
          nav = global.document.createElement('nav');
          nav.className = 'ms-mobile-sheet-nav';
          nav.setAttribute('aria-label', '工作台快捷切换');
          nav.innerHTML = '<button type="button" data-action="mobile-files" data-nav-key="files">'
            + mobileIcon('folder', { size: 18 }) + '<span>文件</span></button>'
            + '<button type="button" data-route="' + esc(hostTargetRoute) + '" data-nav-key="host">'
            + mobileIcon('server', { size: 18 }) + '<span>主机</span></button>'
            + '<button type="button" data-action="mobile-tools-sheet" data-nav-key="tools">'
            + mobileIcon('wrench', { size: 18 }) + '<span>工具</span></button>'
            + '<button type="button" data-route="#/settings" data-nav-key="settings">'
            + mobileIcon('settings', { size: 18 }) + '<span>设置</span></button>';
          sheet.appendChild(nav);
        } else {
          var hostBtn = nav.querySelector('[data-nav-key="host"]');
          if (hostBtn) hostBtn.dataset.route = hostTargetRoute;
        }
        var navFiles = nav.querySelector('[data-action="mobile-files"]');
        if (navFiles) {
          navFiles.disabled = !isTerm || !this.mobilePaneId(route);
          navFiles.title = navFiles.disabled ? '进入终端后浏览文件' : '浏览当前窗格目录';
        }
        var navHost = nav.querySelector('[data-nav-key="host"]');
        if (navHost) navHost.classList.toggle('active', mode === 'status');
        var navSettings = nav.querySelector('[data-nav-key="settings"]');
        if (navSettings) navSettings.classList.toggle('active', mode === 'settings');
      }
      this._syncMobileWorkspaceHostView();
    },

    _prefersReducedMotion: function () {
      return Boolean(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    },

    _flushClosingMobileWorkspaceSheet: function () {
      var closing = this._mobileWorkspaceClosing;
      if (!closing) return;
      this._mobileWorkspaceClosing = null;
      if (closing.done) return;
      closing.done = true;
      if (closing.timer) {
        global.clearTimeout(closing.timer);
        closing.timer = null;
      }
      (closing.anims || []).forEach(function (anim) {
        if (!anim) return;
        try { anim.onfinish = null; anim.oncancel = null; anim.cancel(); } catch (_) {}
      });
      closing.anims = [];
      if (closing.sheet && closing.sheet.isConnected) closing.sheet.remove();
      if (closing.overlay && closing.overlay.isConnected) closing.overlay.remove();
    },

    _syncMobileWorkspaceSheet: function (route) {
      if (!this.isMobileWorkspaceOpen()) return;
      if (!route || !mobileLayout()) {
        this.closeMobileWorkspaceSheet({ restoreFocus: false, instant: true });
        return;
      }
      this._renderMobileWorkspaceTree();
      if (global.AgentQuotaTelemetry && typeof global.AgentQuotaTelemetry.schedulePatch === 'function') {
        global.AgentQuotaTelemetry.schedulePatch();
      }
      if (global.PerfTelemetry && typeof global.PerfTelemetry.schedulePatch === 'function') {
        global.PerfTelemetry.schedulePatch();
      }
    },

    openMobileWorkspaceSheet: function () {
      var route = global.Store.getState().route || {};
      if (!mobileLayout() || this.isMobileWorkspaceOpen()) return;
      this._flushClosingMobileWorkspaceSheet();
      this._ensureMobileOverlayRegistration();
      if (global.AnymuxMobileOverlay && typeof global.AnymuxMobileOverlay.willOpen === 'function') {
        global.AnymuxMobileOverlay.willOpen('mobile-workspace-sheet', { level: 2 });
      }
      if (this.isMobileToolsSheetOpen() && this._mobileToolsParkedWorkspace) {
        this.closeMobileToolsSheet({ restoreFocus: false, closeParkedWorkspace: true, instant: true });
      }
      this.closeMobileToolsSheet({ restoreFocus: false, instant: true });
      this.closeMobileHostSheet({ restoreFocus: false, instant: true });
      this.hideServerPicker();
      if (global.NotificationPanel && global.NotificationPanel.close) global.NotificationPanel.close();
      var focused = global.document.activeElement;
      if (focused && focused.matches('.xterm-helper-textarea')) focused.blur();
      this._mobileWorkspaceOrigin = focused;
      this._mobileWorkspaceHostMode = false;
      this._mobileToolsParkedWorkspace = false;

      var overlay = global.document.createElement('div');
      overlay.id = 'ms-mobile-workspace-overlay';
      overlay.className = 'ms-mobile-workspace-overlay';

      var sheet = global.document.createElement('section');
      sheet.id = 'ms-mobile-workspace-sheet';
      sheet.className = 'ms-mobile-workspace-sheet ms-mobile-sheet-top';
      sheet.setAttribute('role', 'dialog');
      sheet.setAttribute('aria-modal', 'true');
      sheet.setAttribute('aria-label', '会话与窗口');
      var self = this;
      var activeId = this.activeServerId();
      var activeServer = this.server(activeId);
      var activeTone = tone(this.health(activeId).state);
      var activeName = (activeServer && activeServer.name) || activeId;
      sheet.innerHTML = '<div class="ms-mobile-workspace-head ms-mobile-sheet-head">'
        + '<div class="ms-mobile-workspace-head-main">'
        + '<button type="button" class="mobile-host-pill ms-mobile-sheet-host-btn" id="ms-mobile-workspace-host-toggle" data-action="mobile-workspace-host-toggle" aria-expanded="false" aria-label="切换主机，当前 ' + esc(activeName) + '">'
        + '<span class="dot ' + esc(activeTone.dot) + '" aria-hidden="true"></span>'
        + '<span class="mobile-host-pill-name">' + esc(activeName) + '</span>'
        + mobileIcon('chevron-down', { size: 14, className: 'ms-icon mobile-host-pill-chev' })
        + '</button>'
        + '</div>'
        + '<div class="ms-mobile-workspace-head-actions">'
        + '<button type="button" class="icon-btn" data-action="mobile-search" aria-label="搜索窗口与命令">'
        + mobileIcon('search', { size: 18 })
        + '</button>'
        + '<button type="button" class="icon-btn" data-action="mobile-workspace-close" aria-label="关闭菜单">'
        + mobileIcon('x', { size: 20 })
        + '</button>'
        + '</div>'
        + '</div>'
        + '<div id="ms-mobile-workspace-tree" class="ms-mobile-workspace-tree"></div>'
        + '<div id="ms-mobile-workspace-hosts" class="ms-mobile-workspace-hosts" hidden></div>';

      global.document.body.appendChild(overlay);
      global.document.body.appendChild(sheet);
      var app = global.document.querySelector('.ms-app');
      if (app) { this._mobileAppWasInert = app.inert; app.inert = true; }
      this._renderMobileWorkspaceTree();
      if (global.AgentQuotaTelemetry && typeof global.AgentQuotaTelemetry.schedulePatch === 'function') {
        global.AgentQuotaTelemetry.schedulePatch();
      }
      if (global.PerfTelemetry && typeof global.PerfTelemetry.schedulePatch === 'function') {
        global.PerfTelemetry.schedulePatch();
      }
      if (global.NotificationPanel && global.NotificationPanel.syncAttention) global.NotificationPanel.syncAttention();
      this._syncNav(route);
      var trigger = this._mobileWorkspaceTrigger();
      if (trigger) trigger.setAttribute('aria-expanded', 'true');
      this._syncMobileTriggers();
      if (global.AnymuxBackStack && typeof global.AnymuxBackStack.push === 'function') {
        global.AnymuxBackStack.push({
          id: 'mobile-workspace-sheet',
          level: 2,
          label: '会话与窗口',
          onBack: function (ctx) {
            self.closeMobileWorkspaceSheet({ fromPopstate: Boolean(ctx && ctx.source === 'popstate') });
          },
        });
      }

      overlay.addEventListener('click', function () { self.closeMobileWorkspaceSheet(); });
      var sheetHead = sheet.querySelector('.ms-mobile-workspace-head');
      if (sheetHead) {
        var drag = null;
        var clearSpringTimer = function () {
          if (sheet._dragSpringTimer) {
            global.clearTimeout(sheet._dragSpringTimer);
            sheet._dragSpringTimer = null;
          }
        };
        sheetHead.addEventListener('touchstart', function (event) {
          if (!event.touches || event.touches.length !== 1) return;
          clearSpringTimer();
          var t = event.touches[0];
          var now = Date.now();
          drag = {
            startX: t.clientX,
            startY: t.clientY,
            lastY: t.clientY,
            startTime: now,
            lastTime: now,
            active: false,
            cancelled: false,
          };
        }, { passive: true });
        sheetHead.addEventListener('touchmove', function (event) {
          if (!drag || drag.cancelled || !event.touches || event.touches.length !== 1) return;
          var t = event.touches[0];
          var dx = t.clientX - drag.startX;
          var dy = t.clientY - drag.startY;
          if (!drag.active && Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 8) {
            drag.cancelled = true;
            sheet.style.transition = '';
            sheet.style.transform = '';
            return;
          }
          drag.lastY = t.clientY;
          drag.lastTime = Date.now();
          if (dy > 0) {
            drag.active = true;
            if (event.cancelable) event.preventDefault();
            sheet.style.transition = 'none';
            sheet.style.transform = 'translateY(' + Math.round(dy) + 'px)';
          } else if (drag.active) {
            sheet.style.transform = '';
          }
        }, { passive: false });
        var finishSheetDrag = function (event, isCancel) {
          if (!drag) return;
          var dragState = drag;
          drag = null;
          if (isCancel || dragState.cancelled) {
            sheet.style.transition = '';
            sheet.style.transform = '';
            return;
          }
          var changed = event && event.changedTouches && event.changedTouches[0];
          var endY = (changed && typeof changed.clientY === 'number') ? changed.clientY : dragState.lastY;
          var dy = endY - dragState.startY;
          var now = Date.now();
          var dt = Math.max(dragState.lastTime, now) - dragState.startTime;
          var fastDown = dt >= 8 && dy > 24 && (dy / dt) > 0.55;
          if (dragState.active && (dy > 72 || fastDown)) {
            sheet.style.transition = '';
            sheet.style.transform = '';
            self.closeMobileWorkspaceSheet();
            return;
          }
          sheet.style.transition = self._prefersReducedMotion()
            ? ''
            : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)';
          sheet.style.transform = '';
          if (sheet.style.transition) {
            sheet._dragSpringTimer = global.setTimeout(function () {
              sheet._dragSpringTimer = null;
              if (sheet.isConnected) sheet.style.transition = '';
            }, 220);
          }
        };
        sheetHead.addEventListener('touchend', function (event) { finishSheetDrag(event, false); }, { passive: true });
        sheetHead.addEventListener('touchcancel', function (event) { finishSheetDrag(event, true); }, { passive: true });
      }
      this._mobileWorkspaceKeydown = function (event) {
        if (event.key === 'Tab') {
          var targets = Array.from(sheet.querySelectorAll('*')).filter(function (node) {
            if (node.hidden || (node.closest && node.closest('[hidden]'))) return false;
            return (node.matches('button,input,select,textarea') && !node.disabled)
              || node.matches('a[href],summary,[tabindex="0"]');
          });
          var first = targets[0];
          var last = targets[targets.length - 1];
          if (!first) return;
          if (event.shiftKey && (global.document.activeElement === first || !sheet.contains(global.document.activeElement))) {
            event.preventDefault(); last.focus();
          } else if (!event.shiftKey && (global.document.activeElement === last || !sheet.contains(global.document.activeElement))) {
            event.preventDefault(); first.focus();
          }
          return;
        }
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        if (self._mobileWorkspaceHostMode) {
          self.setMobileWorkspaceHostMode(false);
          return;
        }
        self.closeMobileWorkspaceSheet();
      };
      global.document.addEventListener('keydown', this._mobileWorkspaceKeydown);
      var close = sheet.querySelector('[data-action="mobile-workspace-close"]');
      if (close) close.focus();
    },

    closeMobileWorkspaceSheet: function (options) {
      var sheet = el('ms-mobile-workspace-sheet');
      var overlay = el('ms-mobile-workspace-overlay');
      if (!sheet && !overlay) {
        this._mobileToolsParkedWorkspace = false;
        return;
      }
      var wasHostMode = Boolean(this._mobileWorkspaceHostMode);
      var wasParked = Boolean(this._mobileToolsParkedWorkspace);
      this._mobileWorkspaceHostMode = false;
      this._mobileToolsParkedWorkspace = false;
      var fromPopstate = Boolean(options && options.fromPopstate);
      var skipBackStack = Boolean(options && options.skipBackStack);
      if (!skipBackStack && global.AnymuxBackStack) {
        if (wasHostMode && typeof global.AnymuxBackStack.removeMatching === 'function') {
          global.AnymuxBackStack.removeMatching(function (entry) {
            return entry && (entry.id === 'mobile-workspace-host-view' || entry.id === 'mobile-workspace-sheet');
          }, { fromPopstate: fromPopstate });
        } else if (typeof global.AnymuxBackStack.remove === 'function') {
          if (wasHostMode) global.AnymuxBackStack.remove('mobile-workspace-host-view', { fromPopstate: fromPopstate });
          global.AnymuxBackStack.remove('mobile-workspace-sheet', { fromPopstate: fromPopstate });
        }
      }
      if (global.MsApp) global.MsApp._hideSidebarContextMenu();
      var app = global.document.querySelector('.ms-app');
      if (app) app.inert = !!this._mobileAppWasInert;
      if (this._mobileWorkspaceKeydown) {
        global.document.removeEventListener('keydown', this._mobileWorkspaceKeydown);
        this._mobileWorkspaceKeydown = null;
      }
      if (sheet) {
        if (sheet._dragSpringTimer) {
          global.clearTimeout(sheet._dragSpringTimer);
          sheet._dragSpringTimer = null;
        }
        sheet.style.transition = '';
        sheet.style.transform = '';
        sheet.hidden = false;
        delete sheet.dataset.parked;
      }
      if (overlay) overlay.hidden = false;
      var shouldAnimate = Boolean(
        sheet
        && !wasParked
        && (!options || !options.instant)
        && !this._prefersReducedMotion()
        && typeof sheet.animate === 'function'
      );
      if (shouldAnimate) {
        this._flushClosingMobileWorkspaceSheet();
        sheet.removeAttribute('id');
        Array.prototype.forEach.call(sheet.querySelectorAll('[id]'), function (node) {
          node.removeAttribute('id');
        });
        if (overlay) overlay.removeAttribute('id');
      } else {
        if (sheet) sheet.remove();
        if (overlay) overlay.remove();
      }
      var trigger = this._mobileWorkspaceTrigger();
      if (trigger) {
        trigger.setAttribute('aria-expanded', 'false');
        if (!options || options.restoreFocus !== false) {
          var origin = this._mobileWorkspaceOrigin;
          (origin && origin.isConnected && origin.matches('button,a[href],summary,[tabindex="0"]') ? origin : trigger).focus();
        }
      }
      this._mobileWorkspaceOrigin = null;
      this._syncMobileTriggers();
      if (!shouldAnimate) return;
      sheet.classList.add('is-closing');
      sheet.inert = true;
      sheet.setAttribute('aria-hidden', 'true');
      if (overlay) {
        overlay.classList.add('is-closing');
        overlay.setAttribute('aria-hidden', 'true');
      }
      var self = this;
      var closing = {
        sheet: sheet,
        overlay: overlay,
        anims: [],
        timer: null,
        done: false,
      };
      var cleanup = function () {
        if (closing.done) return;
        closing.done = true;
        if (closing.timer) {
          global.clearTimeout(closing.timer);
          closing.timer = null;
        }
        closing.anims.forEach(function (anim) {
          if (!anim) return;
          try { anim.onfinish = null; anim.oncancel = null; anim.cancel(); } catch (_) {}
        });
        closing.anims = [];
        if (closing.sheet && closing.sheet.isConnected) closing.sheet.remove();
        if (closing.overlay && closing.overlay.isConnected) closing.overlay.remove();
        if (self._mobileWorkspaceClosing === closing) self._mobileWorkspaceClosing = null;
      };
      this._mobileWorkspaceClosing = closing;
      var exitY = sheet.classList.contains('ms-mobile-sheet-top') ? '-100%' : '100%';
      var sheetAnim = sheet.animate(
        [{ transform: 'translate3d(0, 0, 0)', opacity: 1 }, { transform: 'translate3d(0, ' + exitY + ', 0)', opacity: 1 }],
        { duration: 200, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }
      );
      if (sheetAnim) {
        closing.anims.push(sheetAnim);
        sheetAnim.onfinish = cleanup;
        sheetAnim.oncancel = cleanup;
      }
      if (overlay && typeof overlay.animate === 'function') {
        var overlayAnim = overlay.animate(
          [{ opacity: 1 }, { opacity: 0 }],
          { duration: 180, easing: 'ease-out', fill: 'forwards' }
        );
        if (overlayAnim) closing.anims.push(overlayAnim);
      }
      closing.timer = global.setTimeout(cleanup, 280);
    },

    toggleMobileWorkspaceSheet: function () {
      if (this.isMobileWorkspaceOpen()) this.closeMobileWorkspaceSheet();
      else this.openMobileWorkspaceSheet();
    },

    _flushClosingSimpleSheet: function (key) {
      var closing = this[key];
      if (!closing) return;
      this[key] = null;
      if (closing.done) return;
      closing.done = true;
      if (closing.timer) { global.clearTimeout(closing.timer); closing.timer = null; }
      (closing.anims || []).forEach(function (anim) {
        if (!anim) return;
        try { anim.onfinish = null; anim.oncancel = null; anim.cancel(); } catch (_) {}
      });
      closing.anims = [];
      if (closing.sheet && closing.sheet.isConnected) closing.sheet.remove();
      if (closing.overlay && closing.overlay.isConnected) closing.overlay.remove();
    },

    _animateCloseSimpleSheet: function (key, sheet, overlay, options) {
      var shouldAnimate = Boolean(
        sheet
        && (!options || !options.instant)
        && !this._prefersReducedMotion()
        && typeof sheet.animate === 'function'
      );
      if (!shouldAnimate) {
        if (sheet) sheet.remove();
        if (overlay) overlay.remove();
        return;
      }
      this._flushClosingSimpleSheet(key);
      sheet.removeAttribute('id');
      Array.prototype.forEach.call(sheet.querySelectorAll('[id]'), function (node) { node.removeAttribute('id'); });
      if (overlay) overlay.removeAttribute('id');
      sheet.classList.add('is-closing');
      sheet.inert = true;
      sheet.setAttribute('aria-hidden', 'true');
      if (overlay) {
        overlay.classList.add('is-closing');
        overlay.setAttribute('aria-hidden', 'true');
      }
      var self = this;
      var closing = { sheet: sheet, overlay: overlay, anims: [], timer: null, done: false };
      var cleanup = function () {
        if (closing.done) return;
        closing.done = true;
        if (closing.timer) { global.clearTimeout(closing.timer); closing.timer = null; }
        closing.anims.forEach(function (anim) {
          if (!anim) return;
          try { anim.onfinish = null; anim.oncancel = null; anim.cancel(); } catch (_) {}
        });
        closing.anims = [];
        if (closing.sheet && closing.sheet.isConnected) closing.sheet.remove();
        if (closing.overlay && closing.overlay.isConnected) closing.overlay.remove();
        if (self[key] === closing) self[key] = null;
      };
      this[key] = closing;
      var exitY = sheet.classList.contains('ms-mobile-sheet-top') ? '-100%' : '100%';
      var sheetAnim = sheet.animate(
        [{ transform: 'translate3d(0, 0, 0)', opacity: 1 }, { transform: 'translate3d(0, ' + exitY + ', 0)', opacity: 1 }],
        { duration: 200, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }
      );
      if (sheetAnim) {
        closing.anims.push(sheetAnim);
        sheetAnim.onfinish = cleanup;
        sheetAnim.oncancel = cleanup;
      }
      if (overlay && typeof overlay.animate === 'function') {
        var overlayAnim = overlay.animate(
          [{ opacity: 1 }, { opacity: 0 }],
          { duration: 180, easing: 'ease-out', fill: 'forwards' }
        );
        if (overlayAnim) closing.anims.push(overlayAnim);
      }
      closing.timer = global.setTimeout(cleanup, 280);
    },

    openMobileToolsSheet: function (options) {
      if (!mobileLayout() || this.isMobileToolsSheetOpen()) return;
      this._flushClosingSimpleSheet('_mobileToolsClosing');
      this._ensureMobileOverlayRegistration();
      var fromWorkspace = Boolean(this.isMobileWorkspaceOpen() && !(options && options.fromWorkspace === false));
      if (fromWorkspace) {
        var wsSheet = el('ms-mobile-workspace-sheet');
        var wsOverlay = el('ms-mobile-workspace-overlay');
        var wsTree = el('ms-mobile-workspace-tree');
        this._mobileWorkspaceParkedScrollTop = wsTree ? wsTree.scrollTop : 0;
        if (wsSheet) {
          wsSheet.hidden = true;
          wsSheet.dataset.parked = '1';
        }
        if (wsOverlay) wsOverlay.hidden = true;
        if (this._mobileWorkspaceKeydown) {
          global.document.removeEventListener('keydown', this._mobileWorkspaceKeydown);
        }
        this._mobileToolsParkedWorkspace = true;
        this._syncMobileTriggers();
      } else {
        this._mobileToolsParkedWorkspace = false;
      }
      if (global.AnymuxMobileOverlay && typeof global.AnymuxMobileOverlay.willOpen === 'function') {
        global.AnymuxMobileOverlay.willOpen('mobile-tools-sheet', { level: 2 });
      }
      if (!fromWorkspace) {
        this.closeMobileWorkspaceSheet({ restoreFocus: false, instant: true });
      }
      this.closeMobileHostSheet({ restoreFocus: false, instant: true });
      this.hideServerPicker();
      if (global.NotificationPanel && global.NotificationPanel.close) global.NotificationPanel.close();
      var focused = global.document.activeElement;
      if (focused && focused.matches && focused.matches('.xterm-helper-textarea')) focused.blur();
      this._mobileToolsOrigin = focused;

      var overlay = global.document.createElement('div');
      overlay.id = 'ms-mobile-tools-overlay';
      overlay.className = 'ms-mobile-workspace-overlay ms-mobile-tools-overlay';

      var sheet = global.document.createElement('section');
      sheet.id = 'ms-mobile-tools-sheet';
      sheet.className = 'ms-mobile-workspace-sheet ms-mobile-tools-sheet' + (fromWorkspace ? ' ms-mobile-sheet-top' : '');
      sheet.setAttribute('role', 'dialog');
      sheet.setAttribute('aria-modal', 'true');
      sheet.setAttribute('aria-label', '快捷工具');

      var teamApi = global.TeamDock || global.AnymuxTeamDock || null;
      var teamSummary = (teamApi && typeof teamApi.getMobileSummary === 'function')
        ? teamApi.getMobileSummary()
        : null;
      var teamHasActive = Boolean(teamSummary && (teamSummary.total > 0 || teamSummary.pendingCount > 0));
      var teamPendingCount = teamSummary ? Number(teamSummary.pendingCount || 0) : 0;

      var cardsHtml = MOBILE_QUICK_TOOLS.map(function (tool) {
        var title = tool.title;
        var desc = tool.desc;
        var extraCls = '';
        var badgeHtml = '';
        if (tool.id === 'orchestration' && teamHasActive) {
          title = 'Agent 编排 / 团队审批';
          desc = teamPendingCount > 0
            ? ((teamSummary.total || 0) + ' 成员 · ' + teamPendingCount + ' 待审批')
            : ((teamSummary.total || 0) + ' 个活跃成员');
          if (teamPendingCount > 0) {
            extraCls = ' has-pending';
            badgeHtml = '<span class="ms-mobile-tool-badge" data-team-pending-badge="' + teamPendingCount + '">' + teamPendingCount + '</span>';
          }
        }
        return '<button type="button" class="ms-mobile-tool-card' + extraCls + '" data-action="mobile-tool-launch" data-tool-id="' + esc(tool.id) + '">'
          + '<span class="ms-mobile-tool-icon" aria-hidden="true">' + mobileIcon(tool.icon, { size: 20 }) + '</span>'
          + '<span class="ms-mobile-tool-copy"><strong>' + esc(title) + '</strong><small>' + esc(desc) + '</small></span>'
          + badgeHtml
          + '</button>';
      }).join('');

      var headHtml = fromWorkspace
        ? '<div class="ms-mobile-workspace-head ms-mobile-tools-head-nested">'
          + '<button type="button" class="ms-mobile-tools-back" data-action="mobile-tools-back" aria-label="返回工作台">'
          + mobileIcon('chevron-left', { size: 18 }) + '<span>工作台</span></button>'
          + '<strong class="ms-mobile-tools-title">快捷工具</strong>'
          + '<div class="ms-mobile-workspace-head-actions">'
          + '<button type="button" class="icon-btn" data-action="mobile-tools-close" aria-label="关闭快捷工具">'
          + mobileIcon('x', { size: 20 })
          + '</button>'
          + '</div>'
          + '</div>'
        : '<div class="ms-mobile-workspace-head">'
          + '<div><strong>快捷工具</strong><small>开发与运维快捷入口</small></div>'
          + '<div class="ms-mobile-workspace-head-actions">'
          + '<button type="button" class="icon-btn" data-action="mobile-tools-close" aria-label="关闭快捷工具">'
          + mobileIcon('x', { size: 20 })
          + '</button>'
          + '</div>'
          + '</div>';

      sheet.innerHTML = headHtml + '<div class="ms-mobile-tools-grid">' + cardsHtml + '</div>';

      global.document.body.appendChild(overlay);
      global.document.body.appendChild(sheet);
      var self = this;
      var orchCard = sheet.querySelector('[data-action="mobile-tool-launch"][data-tool-id="orchestration"]');
      if (orchCard) {
        orchCard.addEventListener('click', function (event) {
          var liveTeamApi = global.TeamDock || global.AnymuxTeamDock || null;
          var liveSummary = (liveTeamApi && typeof liveTeamApi.getMobileSummary === 'function')
            ? liveTeamApi.getMobileSummary()
            : null;
          var liveHasActive = Boolean(liveSummary && (liveSummary.total > 0 || liveSummary.pendingCount > 0));
          if (liveHasActive && liveTeamApi && typeof liveTeamApi.openMobileSheet === 'function') {
            event.preventDefault();
            event.stopPropagation();
            self.closeMobileToolsSheet({ restoreFocus: false, closeParkedWorkspace: true });
            liveTeamApi.openMobileSheet();
          } else if (global.OrchestrationUI && typeof global.OrchestrationUI.open === 'function') {
            event.preventDefault();
            event.stopPropagation();
            self.closeMobileToolsSheet({ restoreFocus: false, closeParkedWorkspace: true });
            global.OrchestrationUI.open();
          }
        });
      }
      var app = global.document.querySelector('.ms-app');
      if (!fromWorkspace && app) { this._mobileToolsAppWasInert = app.inert; app.inert = true; }
      if (global.AnymuxBackStack && typeof global.AnymuxBackStack.push === 'function') {
        global.AnymuxBackStack.push({
          id: 'mobile-tools-sheet',
          level: 2,
          label: '快捷工具',
          onBack: function (ctx) {
            self.closeMobileToolsSheet({
              fromPopstate: Boolean(ctx && ctx.source === 'popstate'),
              returnToWorkspace: fromWorkspace,
            });
          },
        });
      }
      overlay.addEventListener('click', function () {
        self.closeMobileToolsSheet({ returnToWorkspace: fromWorkspace });
      });
      this._mobileToolsKeydown = function (event) {
        if (event.key === 'Tab') {
          var targets = Array.from(sheet.querySelectorAll('button:not(:disabled),[tabindex="0"]'));
          var first = targets[0];
          var last = targets[targets.length - 1];
          if (!first) return;
          if (event.shiftKey && (global.document.activeElement === first || !sheet.contains(global.document.activeElement))) {
            event.preventDefault(); last.focus();
          } else if (!event.shiftKey && (global.document.activeElement === last || !sheet.contains(global.document.activeElement))) {
            event.preventDefault(); first.focus();
          }
          return;
        }
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        self.closeMobileToolsSheet({ returnToWorkspace: fromWorkspace });
      };
      global.document.addEventListener('keydown', this._mobileToolsKeydown);
      var focusInit = sheet.querySelector('[data-action="mobile-tools-back"], [data-action="mobile-tools-close"]');
      if (focusInit) focusInit.focus();
    },

    closeMobileToolsSheet: function (options) {
      var sheet = el('ms-mobile-tools-sheet');
      var overlay = el('ms-mobile-tools-overlay');
      var hadParked = Boolean(this._mobileToolsParkedWorkspace);
      var closeParked = Boolean(options && options.closeParkedWorkspace);
      var fromPopstate = Boolean(options && options.fromPopstate);
      if (!sheet && !overlay) {
        if (hadParked && closeParked) {
          this.closeMobileWorkspaceSheet({ restoreFocus: false, instant: true, fromPopstate: fromPopstate });
        }
        return;
      }
      var shouldReturnToWorkspace = Boolean(
        hadParked
        && !closeParked
        && (!options || options.returnToWorkspace !== false)
      );
      if (hadParked && closeParked && global.AnymuxBackStack && typeof global.AnymuxBackStack.removeMatching === 'function') {
        global.AnymuxBackStack.removeMatching(function (entry) {
          return entry && (
            entry.id === 'mobile-tools-sheet'
            || entry.id === 'mobile-workspace-host-view'
            || entry.id === 'mobile-workspace-sheet'
          );
        }, { fromPopstate: fromPopstate });
      } else if (global.AnymuxBackStack && typeof global.AnymuxBackStack.remove === 'function') {
        global.AnymuxBackStack.remove('mobile-tools-sheet', {
          fromPopstate: fromPopstate,
        });
      }
      if (this._mobileToolsKeydown) {
        global.document.removeEventListener('keydown', this._mobileToolsKeydown);
        this._mobileToolsKeydown = null;
      }
      this._animateCloseSimpleSheet('_mobileToolsClosing', sheet, overlay, options);
      var origin = this._mobileToolsOrigin;
      this._mobileToolsOrigin = null;

      if (shouldReturnToWorkspace) {
        this._mobileToolsParkedWorkspace = false;
        var wsSheet = el('ms-mobile-workspace-sheet');
        var wsOverlay = el('ms-mobile-workspace-overlay');
        if (wsOverlay) wsOverlay.hidden = false;
        if (wsSheet) {
          wsSheet.hidden = false;
          delete wsSheet.dataset.parked;
          var wsTree = el('ms-mobile-workspace-tree');
          if (wsTree && typeof this._mobileWorkspaceParkedScrollTop === 'number') {
            wsTree.scrollTop = this._mobileWorkspaceParkedScrollTop;
          }
          if (this._mobileWorkspaceKeydown) {
            global.document.addEventListener('keydown', this._mobileWorkspaceKeydown);
          }
          this._syncMobileTriggers();
          if (!options || options.restoreFocus !== false) {
            var returnTarget = wsSheet.querySelector('[data-action="mobile-tools-sheet"]')
              || wsSheet.querySelector('[data-action="mobile-workspace-close"]');
            if (returnTarget && typeof returnTarget.focus === 'function') {
              try { returnTarget.focus(); } catch (_) {}
            }
          }
        }
        return;
      }

      if (hadParked) {
        this.closeMobileWorkspaceSheet({ restoreFocus: false, instant: true, skipBackStack: true });
        return;
      }

      var app = global.document.querySelector('.ms-app');
      if (app) app.inert = !!this._mobileToolsAppWasInert;
      if ((!options || options.restoreFocus !== false) && origin && origin.isConnected && typeof origin.focus === 'function') {
        try { origin.focus(); } catch (_) {}
      }
    },

    _syncMobileHostSheet: function (route) {
      if (!this.isMobileHostSheetOpen()) return;
      if (!route || !mobileLayout()) {
        this.closeMobileHostSheet({ restoreFocus: false, instant: true });
        return;
      }
      var body = el('ms-mobile-host-sheet-body');
      if (!body) return;
      var isStatus = this._mobileHostSheetMode === 'status';
      var currentId = isStatus ? this.statusServerId(route) : this.activeServerId();
      var itemAction = isStatus ? 'mobile-status-select-host' : 'mobile-workspace-select-host';
      var nextHostHtml = this._renderMobileHostListHtml(currentId, itemAction);
      if (body._lastMobileHostHtml !== nextHostHtml) {
        var prevScrollTop = body.scrollTop;
        body._lastMobileHostHtml = nextHostHtml;
        body.innerHTML = nextHostHtml;
        body.scrollTop = prevScrollTop;
      }
    },

    openMobileHostSheet: function (options) {
      var route = global.Store.getState().route || {};
      if (!mobileLayout() || this.isMobileHostSheetOpen()) return;
      this._flushClosingSimpleSheet('_mobileHostClosing');
      this._ensureMobileOverlayRegistration();
      if (global.AnymuxMobileOverlay && typeof global.AnymuxMobileOverlay.willOpen === 'function') {
        global.AnymuxMobileOverlay.willOpen('mobile-host-sheet', { level: 2 });
      }
      this.closeMobileWorkspaceSheet({ restoreFocus: false, instant: true });
      this.closeMobileToolsSheet({ restoreFocus: false, instant: true });
      this.hideServerPicker();
      if (global.NotificationPanel && global.NotificationPanel.close) global.NotificationPanel.close();
      var focused = global.document.activeElement;
      if (focused && focused.matches && focused.matches('.xterm-helper-textarea')) focused.blur();
      this._mobileHostOrigin = focused;
      this._mobileHostSheetMode = (options && options.mode) || (this.mode(route) === 'status' ? 'status' : 'workspace');

      var isStatus = this._mobileHostSheetMode === 'status';
      var currentId = isStatus ? this.statusServerId(route) : this.activeServerId();
      var itemAction = isStatus ? 'mobile-status-select-host' : 'mobile-workspace-select-host';

      var overlay = global.document.createElement('div');
      overlay.id = 'ms-mobile-host-overlay';
      overlay.className = 'ms-mobile-workspace-overlay ms-mobile-host-overlay';

      var sheet = global.document.createElement('section');
      sheet.id = 'ms-mobile-host-sheet';
      sheet.className = 'ms-mobile-workspace-sheet ms-mobile-host-sheet' + (isStatus ? ' ms-mobile-sheet-top' : '');
      sheet.setAttribute('role', 'dialog');
      sheet.setAttribute('aria-modal', 'true');
      sheet.setAttribute('aria-label', '切换主机');
      sheet.innerHTML = '<div class="ms-mobile-workspace-head">'
        + '<div><strong>切换主机</strong><small>' + (isStatus ? '选择要查看状态的主机' : '切换当前工作区主机') + '</small></div>'
        + '<div class="ms-mobile-workspace-head-actions">'
        + '<button type="button" class="icon-btn" data-action="mobile-host-close" aria-label="关闭主机切换">'
        + mobileIcon('x', { size: 20 })
        + '</button>'
        + '</div>'
        + '</div>'
        + '<div id="ms-mobile-host-sheet-body" class="ms-mobile-workspace-hosts">'
        + this._renderMobileHostListHtml(currentId, itemAction)
        + '</div>';

      global.document.body.appendChild(overlay);
      global.document.body.appendChild(sheet);
      var hostSheetBody = el('ms-mobile-host-sheet-body');
      if (hostSheetBody) this._bindMobileHostListEvents(hostSheetBody);
      var app = global.document.querySelector('.ms-app');
      if (app) { this._mobileHostAppWasInert = app.inert; app.inert = true; }
      this._syncMobileTriggers();
      var self = this;
      if (global.AnymuxBackStack && typeof global.AnymuxBackStack.push === 'function') {
        global.AnymuxBackStack.push({
          id: 'mobile-host-sheet',
          level: 2,
          label: '切换主机',
          onBack: function (ctx) {
            self.closeMobileHostSheet({ fromPopstate: Boolean(ctx && ctx.source === 'popstate') });
          },
        });
      }
      overlay.addEventListener('click', function () { self.closeMobileHostSheet(); });
      this._mobileHostKeydown = function (event) {
        if (event.key === 'Tab') {
          var targets = Array.from(sheet.querySelectorAll('button:not(:disabled),[tabindex="0"]'));
          var first = targets[0];
          var last = targets[targets.length - 1];
          if (!first) return;
          if (event.shiftKey && (global.document.activeElement === first || !sheet.contains(global.document.activeElement))) {
            event.preventDefault(); last.focus();
          } else if (!event.shiftKey && (global.document.activeElement === last || !sheet.contains(global.document.activeElement))) {
            event.preventDefault(); first.focus();
          }
          return;
        }
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        self.closeMobileHostSheet();
      };
      global.document.addEventListener('keydown', this._mobileHostKeydown);
      var closeBtn = sheet.querySelector('[data-action="mobile-host-close"]');
      if (closeBtn) closeBtn.focus();
    },

    closeMobileHostSheet: function (options) {
      var sheet = el('ms-mobile-host-sheet');
      var overlay = el('ms-mobile-host-overlay');
      if (!sheet && !overlay) return;
      if (global.AnymuxBackStack && typeof global.AnymuxBackStack.remove === 'function') {
        global.AnymuxBackStack.remove('mobile-host-sheet', {
          fromPopstate: Boolean(options && options.fromPopstate),
        });
      }
      var app = global.document.querySelector('.ms-app');
      if (app) app.inert = !!this._mobileHostAppWasInert;
      if (this._mobileHostKeydown) {
        global.document.removeEventListener('keydown', this._mobileHostKeydown);
        this._mobileHostKeydown = null;
      }
      this._animateCloseSimpleSheet('_mobileHostClosing', sheet, overlay, options);
      this._syncMobileTriggers();
      var origin = this._mobileHostOrigin;
      this._mobileHostOrigin = null;
      if ((!options || options.restoreFocus !== false) && origin && origin.isConnected && typeof origin.focus === 'function') {
        try { origin.focus(); } catch (_) {}
      }
    },

    _titleFor: function (route) {
      if (!route || !route.name) return '终端工作台';
      if (route.name === 'servers') return '状态';
      if (route.name === 'settings') return '设置';
      if (route.name === 'ssh') return 'SSH 管理';
      if (route.name === 'server') {
        var slots = global.PanelSlots && global.PanelSlots.serverSections;
        var entry = slots && (slots.get(route.params.section) || slots.get(this.defaultStatusSection()));
        return entry ? entry.label : '状态';
      }
      return '终端工作台';
    },

    /** Marks the active top-level entry, matching the demo's rules. */
    _syncNav: function (route) {
      var name = route && route.name ? route.name : 'terminal';
      var isTerminal = name === 'terminal' || name === 'pane' || !!terminalView({ name: name });
      var activeMode = this.mode(route);
      if (isTerminal && route && route.name) {
        this._lastTerminalRoute = {
          name: route.name,
          params: Object.assign({}, route.params || {}),
        };
        if (route.params && route.params.serverId) {
          this._lastTerminalServerId = route.params.serverId;
        }
      }
      var homeRoute = global.Router.serialize({
        name: 'terminal',
        params: { serverId: this.terminalHomeServerId(route) },
      });
      global.document.querySelectorAll('[data-terminal-home]').forEach(function (home) {
        home.dataset.route = homeRoute;
      });
      var nodes = global.document.querySelectorAll('.sidebar-footer [data-route], .mobile-dock [data-route]');
      for (var i = 0; i < nodes.length; i += 1) {
        var target = nodes[i].dataset.route || '';
        var isActive = false;
        if (isTerminal) isActive = target.indexOf('#/terminal/') === 0;
        else if (name === 'servers' || name === 'server') isActive = target === '#/servers';
        else isActive = target === '#/' + name;
        nodes[i].classList.toggle('active', isActive);
        nodes[i].setAttribute('aria-current', isActive ? 'page' : 'false');
      }
      var slotBtns = global.document.querySelectorAll('.wing-nav-dock [data-app-mode], .edge-rail-nav [data-app-mode], .ms-nonterminal-nav [data-app-mode]');
      for (var j = 0; j < slotBtns.length; j += 1) {
        var modeKey = slotBtns[j].getAttribute('data-app-mode');
        var slotActive = modeKey === activeMode;
        slotBtns[j].classList.toggle('is-active', slotActive);
        slotBtns[j].classList.toggle('active', slotActive);
        slotBtns[j].setAttribute('aria-current', slotActive ? 'page' : 'false');
        if (modeKey === 'terminal') slotBtns[j].dataset.route = homeRoute;
      }
    },

    _createCrumbChevron: function (doc, className) {
      var chev = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      chev.setAttribute('class', className);
      chev.setAttribute('viewBox', '0 0 16 16');
      chev.setAttribute('fill', 'none');
      chev.setAttribute('stroke', 'currentColor');
      chev.setAttribute('stroke-width', '1.6');
      chev.setAttribute('stroke-linecap', 'round');
      chev.setAttribute('stroke-linejoin', 'round');
      chev.setAttribute('aria-hidden', 'true');
      var path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M4.5 6.5 8 10l3.5-3.5');
      chev.appendChild(path);
      return chev;
    },

    _renderCrumb: function (crumbEl, parts) {
      if (!crumbEl) return;
      var doc = crumbEl.ownerDocument || global.document;
      var items = (parts || []).filter(function (item) {
        return item && String(item.text || '');
      });
      var popover = el('ms-server-popover');
      var pageTitle = el('ms-page-title');
      var prevAction = (popover && !popover.hidden && this._serverPickerAnchor
        && (crumbEl.contains(this._serverPickerAnchor) || (pageTitle && pageTitle.contains(this._serverPickerAnchor))))
        ? this._serverPickerAnchor.getAttribute('data-action')
        : null;
      crumbEl.textContent = '';
      for (var i = 0; i < items.length; i += 1) {
        if (i > 0) {
          var sep = doc.createElement('span');
          sep.className = 'crumb-sep';
          sep.setAttribute('aria-hidden', 'true');
          sep.textContent = ' / ';
          crumbEl.appendChild(sep);
        }
        var kind = items[i].kind || 'segment';
        if (kind === 'host') {
          var btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = 'crumb-seg crumb-host server-switcher';
          btn.setAttribute('data-action', 'server-switcher');
          btn.setAttribute('aria-haspopup', 'menu');
          btn.setAttribute('aria-controls', 'ms-server-popover');
          var dot = doc.createElement('span');
          dot.className = 'dot ' + (items[i].dot || 'checking');
          dot.setAttribute('aria-hidden', 'true');
          var nameSpan = doc.createElement('span');
          nameSpan.className = 'crumb-host-name';
          nameSpan.textContent = String(items[i].text);
          btn.append(dot, nameSpan, this._createCrumbChevron(doc, 'crumb-host-chev'));
          if (prevAction === 'server-switcher') this._serverPickerAnchor = btn;
          this._applyHostButtonMeta(btn, items[i]);
          crumbEl.appendChild(btn);
        } else if ((kind === 'session' && items[i].sessionId) || (kind === 'window' && items[i].windowId)) {
          var isWindow = kind === 'window';
          var actionName = isWindow ? 'window-switcher' : 'session-switcher';
          var trigger = doc.createElement('button');
          trigger.type = 'button';
          trigger.className = 'crumb-seg crumb-' + kind + ' crumb-trigger';
          trigger.setAttribute('data-action', actionName);
          if (items[i].serverId) trigger.setAttribute('data-server-id', String(items[i].serverId));
          trigger.setAttribute('data-session', String(items[i].sessionId || ''));
          if (isWindow) trigger.setAttribute('data-window', String(items[i].windowId));
          trigger.setAttribute('aria-haspopup', 'menu');
          trigger.setAttribute('aria-controls', 'ms-server-popover');
          trigger.setAttribute('aria-label', (isWindow ? '切换窗口，当前 ' : '切换会话，当前 ') + String(items[i].text));
          trigger.title = String(items[i].text);
          var labelSpan = doc.createElement('span');
          labelSpan.className = 'crumb-trigger-name';
          labelSpan.textContent = String(items[i].text);
          trigger.append(labelSpan, this._createCrumbChevron(doc, 'crumb-trigger-chev'));
          if (prevAction === actionName) {
            this._serverPickerAnchor = trigger;
            trigger.setAttribute('aria-expanded', 'true');
          } else {
            trigger.setAttribute('aria-expanded', 'false');
          }
          crumbEl.appendChild(trigger);
        } else {
          var seg = doc.createElement('span');
          seg.className = 'crumb-seg crumb-' + kind;
          seg.textContent = String(items[i].text);
          crumbEl.appendChild(seg);
        }
      }
    },

    /** Host > session > window > focused pane; primary title highlights focused pane. */
    setTerminalHeader: function (serverId, workspace, params) {
      var topbar = el('ms-topbar');
      var crumb = el('ms-crumb');
      var pageTitle = el('ms-page-title');
      if (!topbar || !crumb || !pageTitle) return;
      topbar.classList.add('terminal-layout');

      params = params || {};
      var hostMeta = this._hostMeta(serverId);
      var session = this._findSession(workspace, params.sessionId);
      var win = this._findWindow(session, params.windowId);
      var pane = this._findPane(win, params.paneId);
      var explicitTitle = params.paneTitle != null ? String(params.paneTitle).trim() : '';
      var paneName = explicitTitle || this._paneDisplayTitle(serverId, pane);
      if (win && paneName && (!win.panes || win.panes.length <= 1) && paneName === win.name) {
        paneName = '';
      }
      var previousTitle = pageTitle.textContent;
      var titleText = (win && paneName) ? paneName : (win ? win.name : (session ? (session.sshGroup || session.name) : '终端工作台'));
      if (params.titleOnly && win) {
        var usePaneSwitcherFast = Boolean(paneName || (win.panes || []).length > 1);
        var titleActionFast = usePaneSwitcherFast ? 'pane-switcher' : 'window-switcher';
        var expectedSession = session ? session.id : '';
        var expectedWindow = win.id;
        var expectedPane = usePaneSwitcherFast ? (pane ? pane.id : '') : '';
        var existingTrigger = pageTitle.querySelector('button.crumb-trigger');
        if (
          existingTrigger
          && existingTrigger.dataset.serverId === String(serverId)
          && existingTrigger.dataset.session === expectedSession
          && existingTrigger.dataset.window === expectedWindow
          && existingTrigger.dataset.action === titleActionFast
          && (existingTrigger.dataset.pane || '') === expectedPane
          && topbar.classList.contains('has-pane-crumb') === Boolean(win && paneName)
        ) {
          var existingName = existingTrigger.querySelector('.crumb-trigger-name');
          if (existingName) existingName.textContent = titleText;
          existingTrigger.title = titleText;
          existingTrigger.setAttribute('aria-label', (usePaneSwitcherFast ? '切换窗格，当前 ' : '切换窗口，当前 ') + titleText);
          this._lastTerminalHeaderCtx = { serverId: serverId, params: Object.assign({}, params) };
          this.renderTopWorkingSet(serverId, params);
          return;
        }
      }
      var popover = el('ms-server-popover');
      var previousAction = popover && !popover.hidden && this._serverPickerAnchor
        && pageTitle.contains(this._serverPickerAnchor)
        ? this._serverPickerAnchor.getAttribute('data-action') : null;
      var parts = [hostMeta];
      if (session) parts.push({ text: session.sshGroup || session.name, kind: 'session', serverId: serverId, sessionId: session.id });
      if (win && paneName) parts.push({ text: win.name, kind: 'window', serverId: serverId, sessionId: session.id, windowId: win.id });
      this._renderCrumb(crumb, parts);
      if (win) {
        var usePaneSwitcher = Boolean(paneName || (win.panes || []).length > 1);
        var titleAction = usePaneSwitcher ? 'pane-switcher' : 'window-switcher';
        var trigger = global.document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'crumb-seg crumb-pane crumb-trigger';
        trigger.dataset.action = titleAction;
        trigger.dataset.serverId = serverId;
        trigger.dataset.session = session ? session.id : '';
        trigger.dataset.window = win.id;
        if (usePaneSwitcher) trigger.dataset.pane = pane ? pane.id : '';
        trigger.setAttribute('aria-haspopup', 'menu');
        trigger.setAttribute('aria-controls', 'ms-server-popover');
        trigger.setAttribute('aria-expanded', previousAction === titleAction ? 'true' : 'false');
        trigger.setAttribute('aria-label', (usePaneSwitcher ? '切换窗格，当前 ' : '切换窗口，当前 ') + titleText);
        trigger.title = titleText;
        var titleName = global.document.createElement('span');
        titleName.className = 'crumb-trigger-name';
        titleName.textContent = titleText;
        trigger.append(titleName, this._createCrumbChevron(global.document, 'crumb-trigger-chev'));
        pageTitle.replaceChildren(trigger);
        if (previousAction === titleAction) this._serverPickerAnchor = trigger;
      } else {
        pageTitle.textContent = titleText;
      }
      topbar.classList.toggle('has-pane-crumb', Boolean(win && paneName));
      if (previousTitle && previousTitle !== titleText) {
        global.clearTimeout(this._crumbRollTimer);
        if (pageTitle.classList.contains('is-crumb-rolling')) {
          pageTitle.classList.remove('is-crumb-rolling');
          var scheduleCrumb = typeof global.requestAnimationFrame === 'function'
            ? function (fn) { return global.requestAnimationFrame(fn); }
            : function (fn) { return global.setTimeout(fn, 0); };
          scheduleCrumb(function () {
            pageTitle.classList.add('is-crumb-rolling');
          });
        } else {
          pageTitle.classList.add('is-crumb-rolling');
        }
        var self = this;
        this._crumbRollTimer = global.setTimeout(function () {
          pageTitle.classList.remove('is-crumb-rolling');
          self._crumbRollTimer = null;
        }, 200);
      }
      this._animateTerminalWindowChange(workspace, session, win);
      this._lastTerminalHeaderCtx = { serverId: serverId, params: Object.assign({}, params) };
      this.renderTopWorkingSet(serverId, params);
    },

    setHeader: function (crumbText, title, actionsHtml) {
      var topbar = el('ms-topbar');
      var crumb = el('ms-crumb');
      var pageTitle = el('ms-page-title');
      var actions = el('ms-top-actions');
      if (!topbar || !crumb || !pageTitle) return;
      topbar.classList.remove('terminal-layout');
      this._lastTerminalHeaderCtx = null;
      this.renderTopWorkingSet(null, null);
      var parts = String(crumbText || '').split(' / ').filter(Boolean).map(function (text) {
        return { text: text, kind: 'segment' };
      });
      this._renderCrumb(crumb, parts);
      pageTitle.textContent = title;
      if (actions) actions.innerHTML = actionsHtml || '';
    },

    setTopActions: function (html) {
      var actions = el('ms-top-actions');
      if (actions) actions.innerHTML = html || '';
    },

    _isInternalSession: function (session) {
      return Boolean(session && (session.internal || session.name === '_anymux-internal'));
    },

    _visibleSessions: function (workspace) {
      var self = this;
      return ((workspace && workspace.sessions) || []).filter(function (s) {
        return !self._isInternalSession(s);
      });
    },

    _findSession: function (workspace, sessionId) {
      if (!workspace || !sessionId) return null;
      var sessions = workspace.sessions || [];
      for (var i = 0; i < sessions.length; i += 1) {
        if (sessions[i].id === sessionId) return sessions[i];
      }
      return null;
    },

    _findWindow: function (session, windowId) {
      if (!session || !windowId) return null;
      var windows = session.windows || [];
      for (var i = 0; i < windows.length; i += 1) {
        if (windows[i].id === windowId) return windows[i];
      }
      return null;
    },

    _findPane: function (win, paneId) {
      if (!win || !Array.isArray(win.panes) || !win.panes.length) return null;
      if (paneId) {
        for (var i = 0; i < win.panes.length; i += 1) {
          if (win.panes[i].id === paneId) return win.panes[i];
        }
      }
      for (var j = 0; j < win.panes.length; j += 1) {
        if (win.panes[j].active) return win.panes[j];
      }
      return win.panes[0] || null;
    },

    _paneDisplayTitle: function (serverId, pane) {
      if (!pane) return '';
      var label = pane.label != null ? String(pane.label).trim() : '';
      if (label) return label;
      if (pane.kind && pane.kind !== 'terminal') {
        if (pane.kind === 'diff') {
          var payloadPath = '';
          if (pane.payload) {
            try {
              var parsed = typeof pane.payload === 'string' ? JSON.parse(pane.payload) : pane.payload;
              payloadPath = parsed && parsed.path ? String(parsed.path) : '';
            } catch (_) {}
          }
          if (payloadPath && payloadPath !== '.') {
            var base = payloadPath.split(/[\\/]+/).filter(Boolean).pop() || '';
            if (base) return 'Git · ' + base;
          }
          return 'Git 预览';
        }
        return '[' + pane.kind + ']';
      }
      var info = global.AgentStatus && typeof global.AgentStatus.getPane === 'function'
        ? global.AgentStatus.getPane(serverId, pane.id)
        : null;
      var title = pane.title != null ? String(pane.title).trim() : '';
      if (title && info && info.status && info.status !== 'idle' && info.status !== 'session_ended'
        && global.AgentIcons && typeof global.AgentIcons.stripTitle === 'function') {
        title = global.AgentIcons.stripTitle(title) || title;
      }
      if (title) return title;
      var cmd = pane.command || pane.name || '';
      if (cmd) {
        cmd = String(cmd).split(/[\\/]+/).filter(Boolean).pop() || '';
        cmd = cmd.replace(/\.exe$/i, '').trim();
        if (cmd) return cmd;
      }
      if (Number.isInteger(pane.index)) return '窗格 ' + (pane.index + 1);
      return pane.id ? String(pane.id) : '';
    },

    /**
     * Resolves a bare `#/terminal/:serverId` to a concrete window: the most
     * recently visited one for that server that still exists, else the first available.
     */
    resolveDefaultTarget: function (serverId) {
      var workspace = this.workspace(serverId);
      if (!workspace) return null;
      var recents = this._recentAll();
      var sessions = this._visibleSessions(workspace);
      var i;
      var j;
      var k;
      for (k = 0; k < recents.length; k += 1) {
        var recent = recents[k];
        if (!recent || recent.serverId !== serverId) continue;
        for (i = 0; i < sessions.length; i += 1) {
          if (recent.sessionId && sessions[i].id !== recent.sessionId) continue;
          for (j = 0; j < (sessions[i].windows || []).length; j += 1) {
            if (sessions[i].windows[j].id === recent.windowId) {
              return this._targetFrom(serverId, sessions[i], sessions[i].windows[j], recent.paneId);
            }
          }
        }
      }
      for (i = 0; i < sessions.length; i += 1) {
        var windows = sessions[i].windows || [];
        if (windows.length > 0) return this._targetFrom(serverId, sessions[i], windows[0]);
      }
      return null;
    },

    /**
     * Resolves the landing pane for a window in priority order:
     * explicit preferredPaneId > remembered leaving pane > live running/attention pane > tmux active > panes[0].
     */
    resolveWindowPane: function (serverId, win, opts) {
      var panes = (win && win.panes) || [];
      if (!panes.length) return null;
      var preferredPaneId = opts && opts.preferredPaneId;
      if (preferredPaneId) {
        var explicit = panes.find(function (p) { return p.id === preferredPaneId; });
        if (explicit) return explicit;
      }
      var remembered = win.id ? this.recentPaneFor(serverId, win.id) : null;
      if (remembered) {
        var recentPane = panes.find(function (p) { return p.id === remembered; });
        if (recentPane) return recentPane;
      }
      if (global.AgentStatus) {
        var agentMap = Object.create(null);
        if (typeof global.AgentStatus.getWindowAgentPanes === 'function') {
          (global.AgentStatus.getWindowAgentPanes(serverId, win) || []).forEach(function (entry) {
            if (entry && entry.pane && entry.pane.id && entry.info) {
              agentMap[entry.pane.id] = entry.info;
            }
          });
        }
        var bestPane = null;
        var bestScore = 0;
        var bestUpdated = 0;
        var bestIdx = Infinity;
        for (var i = 0; i < panes.length; i += 1) {
          var candidate = panes[i];
          var info = (typeof global.AgentStatus.getPane === 'function' && global.AgentStatus.getPane(serverId, candidate.id))
            || agentMap[candidate.id]
            || null;
          if (!info) continue;
          var score = info.status === 'permission' || info.status === 'needs_you' ? 4
            : info.status === 'failed' ? 3
              : info.status === 'working' ? 2
                : (info.status === 'done' && info.unread === true) ? 1
                  : 0;
          if (score <= 0) continue;
          var updatedAt = Number(info.updatedAt || 0);
          var idx = Number.isInteger(candidate.index) ? candidate.index : i;
          var beats = score > bestScore
            || (score === bestScore && Boolean(candidate.active) !== Boolean(bestPane && bestPane.active) && Boolean(candidate.active))
            || (score === bestScore && Boolean(candidate.active) === Boolean(bestPane && bestPane.active) && updatedAt > bestUpdated)
            || (score === bestScore && Boolean(candidate.active) === Boolean(bestPane && bestPane.active) && updatedAt === bestUpdated && idx < bestIdx);
          if (beats) {
            bestPane = candidate;
            bestScore = score;
            bestUpdated = updatedAt;
            bestIdx = idx;
          }
        }
        if (bestPane) return bestPane;
      }
      return panes.find(function (p) { return p.active; }) || panes[0];
    },

    _targetFrom: function (serverId, session, win, preferredPaneId) {
      var pane = this.resolveWindowPane(serverId, win, { preferredPaneId: preferredPaneId });
      return {
        name: 'terminal',
        params: {
          serverId: serverId,
          sessionId: session.id,
          windowId: win.id,
          paneId: pane ? pane.id : undefined,
        },
      };
    },

    RECENT_KEY: 'tmux_recent_targets',

    _recentAll: function () {
      if (this._recentCache !== null) return this._recentCache;
      try {
        var parsed = JSON.parse(global.localStorage.getItem(this.RECENT_KEY));
        this._recentCache = Array.isArray(parsed) ? parsed : [];
      } catch (_e) {
        this._recentCache = [];
      }
      return this._recentCache;
    },

    _recentFor: function (serverId) {
      var all = this._recentAll();
      for (var i = 0; i < all.length; i += 1) {
        if (all[i].serverId === serverId) return all[i];
      }
      return null;
    },

    recentPaneFor: function (serverId, windowId) {
      if (!serverId || !windowId) return null;
      var all = this._recentAll();
      for (var i = 0; i < all.length; i += 1) {
        var entry = all[i];
        if (entry && entry.serverId === serverId && entry.windowId === windowId) {
          return entry.paneId || null;
        }
      }
      return null;
    },

    /** Recent entries are keyed by server so two hosts cannot collide. */
    noteRecent: function (target) {
      if (!target || !target.serverId || !target.windowId) return;
      var existing = null;
      var all = this._recentAll().filter(function (entry) {
        if (entry && entry.serverId === target.serverId && entry.windowId === target.windowId) {
          if (!existing) existing = entry;
          return false;
        }
        return true;
      });
      var keepPaneId = !target.paneId && existing && existing.paneId
        && (!target.sessionId || !existing.sessionId || existing.sessionId === target.sessionId);
      all.unshift({
        serverId: target.serverId,
        sessionId: target.sessionId || (existing && existing.sessionId) || null,
        windowId: target.windowId,
        paneId: target.paneId || (keepPaneId ? existing.paneId : null),
        name: target.name || (existing && existing.name) || null,
        at: target.at || 0,
      });
      if (all.length > 24) all = all.slice(0, 24);
      this._recentCache = all;
      if (!this._windowLastUsedByServer[target.serverId]) {
        this._windowLastUsedByServer[target.serverId] = Object.create(null);
      }
      this._windowLastUsedByServer[target.serverId][target.windowId] = Number(target.at) || Date.now();
      try {
        global.localStorage.setItem(this.RECENT_KEY, JSON.stringify(all));
      } catch (_e) { /* storage full or blocked */ }
    },

    recentTargets: function () {
      return this._recentAll().slice();
    },

    toast: function (message) {
      var node = el('ms-toast');
      if (!node) return;
      node.textContent = message;
      node.classList.add('show');
      global.clearTimeout(this._toastTimer);
      this._toastTimer = global.setTimeout(function () { node.classList.remove('show'); }, 2400);
    },

    _bindPopoverKeyboard: function (popover) {
      if (!popover || popover._crumbKeyBound) return;
      popover._crumbKeyBound = true;
      popover.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
        var items = Array.prototype.slice.call(popover.querySelectorAll('button:not(:disabled)'));
        if (!items.length) return;
        event.preventDefault();
        var at = items.indexOf(global.document.activeElement);
        var next = event.key === 'Home' ? 0
          : event.key === 'End' ? items.length - 1
            : event.key === 'ArrowDown' ? (at < 0 ? 0 : (at + 1) % items.length)
              : (at < 0 ? items.length - 1 : (at - 1 + items.length) % items.length);
        items[next].focus();
      });
    },

    _positionPopover: function (popover, anchor, fallbackWidth) {
      this._bindPopoverKeyboard(popover);
      var rect = anchor.getBoundingClientRect();
      popover.hidden = false;
      popover.style.maxHeight = mobileLayout() ? '' : Math.min(420, global.innerHeight - 24) + 'px';
      var size = popover.getBoundingClientRect();
      var width = size.width || fallbackWidth || 306;
      var top = rect.bottom + 6;
      if (top + size.height > global.innerHeight - 12) top = rect.top - size.height - 6;
      popover.style.left = Math.max(12, Math.min(rect.left, global.innerWidth - width - 12)) + 'px';
      popover.style.top = Math.max(12, Math.min(top, global.innerHeight - size.height - 12)) + 'px';
      var initialFocus = popover.querySelector('.crumb-option.is-current:not(:disabled), .crumb-option:not(:disabled), button:not(:disabled)');
      if (initialFocus && typeof initialFocus.focus === 'function') {
        initialFocus.focus({ preventScroll: true });
      }
    },

    _beginCrumbPopover: function (anchor) {
      this.closeMobileWorkspaceSheet({ restoreFocus: false });
      var popover = el('ms-server-popover');
      if (!popover || !anchor) return null;
      if (!popover.hidden && this._serverPickerAnchor === anchor) {
        this.hideServerPicker();
        return null;
      }
      if (global.NotificationPanel && global.NotificationPanel.close) global.NotificationPanel.close();
      if (this._serverPickerAnchor) this._serverPickerAnchor.setAttribute('aria-expanded', 'false');
      this._serverPickerAnchor = anchor;
      anchor.setAttribute('aria-expanded', 'true');
      return popover;
    },

    _windowNavAttrs: function (serverId, session, win) {
      if (!session || !win) return '';
      var windowAction = terminalViews().map(function (entry) {
        return entry.windowAction && entry.windowAction(serverId);
      }).find(Boolean);
      if (windowAction) {
        return ' data-action="' + esc(windowAction) + '" data-server-id="' + esc(serverId) + '" data-session="' + esc(session.id) + '" data-window="' + esc(win.id) + '"';
      }
      var target = {
        name: 'terminal',
        params: {
          serverId: serverId,
          sessionId: session.id,
          windowId: win.id,
        },
      };
      return ' data-route="' + esc(global.Router.serialize(target)) + '"';
    },

    _sessionTargetWindow: function (serverId, session) {
      var windows = (session && session.windows) || [];
      if (!windows.length) return null;
      var recents = this._recentAll();
      for (var i = 0; i < recents.length; i += 1) {
        var r = recents[i];
        if (!r || r.serverId !== serverId || (r.sessionId && r.sessionId !== session.id)) continue;
        for (var j = 0; j < windows.length; j += 1) {
          if (windows[j].id === r.windowId) return windows[j];
        }
      }
      for (var k = 0; k < windows.length; k += 1) {
        if (windows[k].active) return windows[k];
      }
      return windows[0];
    },

    _crumbOptionStatusHtml: function (statusInfo, isCurrent) {
      if (statusInfo && statusInfo.status && statusInfo.status !== 'idle' && statusInfo.status !== 'session_ended'
        && global.AgentIcons && typeof global.AgentIcons.statusIcon === 'function') {
        return '<span class="crumb-option-status">'
          + global.AgentIcons.statusIcon(statusInfo.status, statusInfo.unread, {
            surface: 'window',
            updatedAt: statusInfo.updatedAt,
            interactiveKind: statusInfo.interactiveKind,
          })
          + '</span>';
      }
      if (isCurrent) {
        return '<span class="crumb-option-status is-check" aria-hidden="true">'
          + '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5 6.5 11.5 12.5 4.8"/></svg>'
          + '</span>';
      }
      return '<span class="crumb-option-status is-idle" aria-hidden="true"></span>';
    },

    _sessionAgentStatus: function (serverId, session) {
      if (!global.AgentStatus || typeof global.AgentStatus.getWindow !== 'function' || !session) return null;
      var rank = { permission: 0, failed: 1, working: 2, done: 3 };
      var best = null;
      var bestScore = 99;
      var windows = session.windows || [];
      for (var i = 0; i < windows.length; i += 1) {
        var info = global.AgentStatus.getWindow(serverId, windows[i]);
        if (!info || !info.status || !(info.status in rank)) continue;
        var score = rank[info.status] * 2 + (info.status === 'done' && !info.unread ? 1 : 0);
        if (score < bestScore) {
          bestScore = score;
          best = info;
        }
      }
      return best;
    },

    /** Server picker popover, anchored under whatever opened it. */
    showServerPicker: function (anchor) {
      if (global.AgentQuotaTelemetry && typeof global.AgentQuotaTelemetry.closePopover === 'function') {
        global.AgentQuotaTelemetry.closePopover();
      }
      if (global.PerfTelemetry && typeof global.PerfTelemetry.closePopover === 'function') {
        global.PerfTelemetry.closePopover();
      }
      this.hideRailRadarPopover();
      var popover = this._beginCrumbPopover(anchor);
      if (!popover) return;
      var self = this;
      var activeId = this.activeServerId();
      popover.classList.add('is-crumb-menu');
      popover.dataset.pickerKind = 'server';
      popover.setAttribute('role', 'menu');
      popover.setAttribute('aria-label', '切换服务器');
      popover.innerHTML = this.servers().map(function (server) {
        var health = self.health(server.id);
        var stateTone = tone(health.state);
        var workspace = self.workspace(server.id);
        var provider = workspace ? workspace.provider : null;
        var summary = provider === 'tmux' ? 'tmux 工作区' : stateTone.label;
        var route = health.state === 'offline' || health.state === 'auth_required' || health.state === 'host_key_error'
          ? { name: 'server', params: { serverId: server.id, section: 'connection' } }
          : { name: 'terminal', params: { serverId: server.id } };
        var isCurrent = server.id === activeId;
        var latency = self._latencyOf(health);
        return '<button type="button" class="crumb-option server-option' + (isCurrent ? ' is-current' : '') + '" role="menuitemradio" aria-checked="' + (isCurrent ? 'true' : 'false') + '" data-route="' + esc(global.Router.serialize(route)) + '">'
          + '<span class="crumb-option-status" aria-hidden="true"><span class="dot ' + stateTone.dot + '"></span></span>'
          + '<span class="crumb-option-main"><span class="crumb-option-name">' + esc(server.name) + '</span>'
          + '<span class="crumb-option-cue">' + esc(self._addressOf(server)) + ' · ' + esc(summary) + '</span></span>'
          + (latency && latency !== '—' ? '<span class="crumb-option-meta">' + esc(latency) + '</span>' : '')
          + '</button>';
      }).join('')
        + '<div class="crumb-popover-footer"><button type="button" class="crumb-popover-action" data-route="#/servers">状态</button></div>';

      this._positionPopover(popover, anchor, 268);
    },

    showSessionPicker: function (anchor, serverId, activeSessionId) {
      var popover = this._beginCrumbPopover(anchor);
      if (!popover) return;
      var sid = serverId || this.activeServerId();
      var workspace = this.workspace(sid);
      var sessions = this._visibleSessions(workspace);
      var self = this;
      var actions = (workspace && workspace.actions) || {};
      popover.classList.add('is-crumb-menu');
      popover.dataset.pickerKind = 'session';
      popover.setAttribute('role', 'menu');
      popover.setAttribute('aria-label', '切换会话');
      var listHtml = sessions.length
        ? sessions.map(function (session) {
          var win = self._sessionTargetWindow(sid, session);
          var navAttrs = win ? self._windowNavAttrs(sid, session, win) : '';
          var isCurrent = Boolean(activeSessionId && session.id === activeSessionId);
          var statusInfo = self._sessionAgentStatus(sid, session);
          var winCount = (session.windows || []).length;
          return '<button type="button" class="crumb-option' + (isCurrent ? ' is-current' : '') + '" role="menuitemradio" aria-checked="' + (isCurrent ? 'true' : 'false') + '"'
            + (win ? '' : ' disabled')
            + navAttrs + '>'
            + self._crumbOptionStatusHtml(statusInfo, isCurrent)
            + '<span class="crumb-option-name">' + esc(session.sshGroup || session.name) + '</span>'
            + '<span class="crumb-option-meta">' + esc(String(winCount)) + ' 窗口</span>'
            + '</button>';
        }).join('')
        : '<div class="crumb-popover-empty">暂无会话</div>';
      var footerHtml = actions.createSession
        ? '<div class="crumb-popover-footer"><button type="button" class="crumb-popover-action" data-action="new-session" data-server-id="' + esc(sid) + '">+ 新建会话</button></div>'
        : '';
      popover.innerHTML = listHtml + footerHtml;
      this._positionPopover(popover, anchor, 248);
    },

    showWindowPicker: function (anchor, serverId, sessionId, activeWindowId) {
      var popover = this._beginCrumbPopover(anchor);
      if (!popover) return;
      var sid = serverId || this.activeServerId();
      var workspace = this.workspace(sid);
      var session = this._findSession(workspace, sessionId);
      var windows = (session && session.windows) || [];
      var self = this;
      var actions = (workspace && workspace.actions) || {};
      popover.classList.add('is-crumb-menu');
      popover.dataset.pickerKind = 'window';
      popover.setAttribute('role', 'menu');
      popover.setAttribute('aria-label', '切换窗口');
      var listHtml = windows.length
        ? windows.map(function (win) {
          var navAttrs = self._windowNavAttrs(sid, session, win);
          var isCurrent = Boolean(activeWindowId && win.id === activeWindowId);
          var winAgent = global.AgentStatus && typeof global.AgentStatus.getWindow === 'function'
            ? global.AgentStatus.getWindow(sid, win)
            : null;
          var paneCount = (win.panes || []).length;
          return '<button type="button" class="crumb-option' + (isCurrent ? ' is-current' : '') + '" role="menuitemradio" aria-checked="' + (isCurrent ? 'true' : 'false') + '"'
            + navAttrs + '>'
            + self._crumbOptionStatusHtml(winAgent, isCurrent)
            + '<span class="crumb-option-name">' + esc(win.name) + '</span>'
            + (paneCount > 1 ? '<span class="crumb-option-meta">' + esc(String(paneCount)) + ' 窗格</span>' : '')
            + '</button>';
        }).join('')
        : '<div class="crumb-popover-empty">暂无窗口</div>';
      var footerHtml = actions.createWindow && session
        ? '<div class="crumb-popover-footer"><button type="button" class="crumb-popover-action" data-action="new-window"'
          + ' data-server-id="' + esc(sid) + '"'
          + ' data-session="' + esc(session.id) + '"'
          + ' data-entity-name="' + esc(session.sshGroup || session.name) + '"'
          + ' data-provider="' + esc((workspace && workspace.provider) || '') + '">+ 新建窗口</button></div>'
        : '';
      popover.innerHTML = listHtml + footerHtml;
      this._positionPopover(popover, anchor, 248);
    },

    showPanePicker: function (anchor, serverId, sessionId, windowId, activePaneId) {
      var popover = this._beginCrumbPopover(anchor);
      if (!popover) return;
      var sid = serverId || this.activeServerId();
      var workspace = this.workspace(sid);
      var session = this._findSession(workspace, sessionId);
      var win = this._findWindow(session, windowId);
      var panes = (win && win.panes) || [];
      var self = this;
      var windowAction = terminalViews().map(function (entry) {
        return entry.windowAction && entry.windowAction(sid);
      }).find(Boolean);
      popover.classList.add('is-crumb-menu');
      popover.dataset.pickerKind = 'pane';
      popover.setAttribute('role', 'menu');
      popover.setAttribute('aria-label', '切换窗格');
      var listHtml = panes.length
        ? panes.map(function (pane, idx) {
          var paneInfo = global.AgentStatus && typeof global.AgentStatus.getPane === 'function'
            ? global.AgentStatus.getPane(sid, pane.id)
            : null;
          var isCurrent = Boolean(activePaneId ? pane.id === activePaneId : pane.active);
          var rawDisplay = self._paneDisplayTitle(sid, pane);
          var genericIdxFallback = Number.isInteger(pane.index)
            && (rawDisplay === ('窗格 ' + (pane.index + 1)) || rawDisplay === ('窗格 ' + pane.index));
          var paneTitle = genericIdxFallback ? '窗格' : (rawDisplay || '窗格');
          var decodedPrompt = paneInfo ? self._decodedInteractiveCue(paneInfo) : '';
          var allowPickerTool = Boolean(paneInfo && (paneInfo.status === 'working' || paneInfo.status === 'permission'));
          var pickerTool = allowPickerTool ? (paneInfo.toolName || '') : '';
          var rawCue = paneInfo
            ? (paneInfo.status === 'monitoring'
                ? ((Array.isArray(paneInfo.backgroundCommands) && paneInfo.backgroundCommands[0]) || paneInfo.lastMessage || '后台监控中')
                : paneInfo.status === 'unconfirmed'
                  ? (paneInfo.reason || '待确认状态')
                  : (decodedPrompt || paneInfo.reason || pickerTool || paneInfo.lastMessage || paneInfo.prompt || pane.command || ''))
            : (pane.command || '');
          var cue = String(rawCue).replace(/\s+/g, ' ').trim();
          if (cue === paneTitle) cue = '';
          var target = {
            name: 'terminal',
            params: { serverId: sid, sessionId: session.id, windowId: win.id, paneId: pane.id },
          };
          var navAttrs = windowAction
            ? ' data-action="' + esc(windowAction) + '" data-server-id="' + esc(sid) + '"'
              + ' data-session="' + esc(session.id) + '" data-window="' + esc(win.id) + '" data-pane="' + esc(pane.id) + '"'
            : ' data-route="' + esc(global.Router.serialize(target)) + '"';
          return '<button type="button" class="crumb-option' + (isCurrent ? ' is-current' : '') + '" role="menuitemradio" aria-checked="' + (isCurrent ? 'true' : 'false') + '"'
            + navAttrs + '>'
            + self._crumbOptionStatusHtml(paneInfo, isCurrent)
            + '<span class="crumb-option-main"><span class="crumb-option-name">#' + esc(String(idx + 1)) + ' ' + esc(paneTitle) + '</span>'
            + (cue ? '<span class="crumb-option-cue">' + esc(cue) + '</span>' : '')
            + '</span></button>';
        }).join('')
        : '<div class="crumb-popover-empty">暂无窗格</div>';
      var footerHtml = session && win && (!workspace || workspace.provider !== 'ssh')
        ? '<div class="crumb-popover-footer"><button type="button" class="crumb-popover-action" data-action="new-pane"'
          + ' data-server-id="' + esc(sid) + '"'
          + ' data-session="' + esc(session.id) + '"'
          + ' data-window="' + esc(win.id) + '"'
          + (activePaneId ? ' data-pane="' + esc(activePaneId) + '"' : '')
          + '>+ 新建窗格</button></div>'
        : '';
      popover.innerHTML = listHtml + footerHtml;
      this._positionPopover(popover, anchor, 268);
    },

    _animateActiveBar: function (previousTop, context) {
      if (previousTop === null || previousTop === undefined || !context) return;
      if (global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      var nextBar = context.querySelector('.sb-active-bar');
      if (!nextBar || typeof nextBar.getBoundingClientRect !== 'function' || typeof nextBar.animate !== 'function') return;
      var nextTop = nextBar.getBoundingClientRect().top;
      var dy = previousTop - nextTop;
      if (!Number.isFinite(dy) || Math.abs(dy) < 1 || Math.abs(dy) > 600) return;
      try {
        nextBar.animate(
          [{ transform: 'translateY(' + dy + 'px)' }, { transform: 'translateY(0)' }],
          { duration: 180, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
        );
      } catch (_e) { /* animation optional in headless/jsdom */ }
    },

    _animateTerminalWindowChange: function (workspace, _session, win) {
      if (!win) {
        this._lastAnimatedWindowId = null;
        this._lastAnimatedWindowIndex = null;
        return;
      }
      var sessions = this._visibleSessions(workspace);
      var flatIndex = null;
      var cursor = 0;
      for (var i = 0; i < sessions.length; i += 1) {
        var wins = sessions[i].windows || [];
        for (var j = 0; j < wins.length; j += 1) {
          if (wins[j].id === win.id) {
            flatIndex = cursor;
            break;
          }
          cursor += 1;
        }
        if (flatIndex !== null) break;
      }
      var prevId = this._lastAnimatedWindowId;
      var prevIndex = this._lastAnimatedWindowIndex;
      this._lastAnimatedWindowId = win.id;
      this._lastAnimatedWindowIndex = flatIndex;
      if (!prevId || prevId === win.id) return;
      var reducedMotion = Boolean(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
      if (reducedMotion) return;
      var dir = (prevIndex !== null && flatIndex !== null && flatIndex < prevIndex) ? -1 : 1;
      global.__anymuxPendingWindowTransition = {
        serverId: (workspace && workspace.serverId) || this.activeServerId(),
        windowId: win.id,
        dir: dir,
        until: Date.now() + 900,
      };
      var isNative = Boolean(global.__anymuxNativeTerminal === true
        || (global.document && global.document.querySelector && global.document.querySelector('.seam-native-terminal')));
      if (isNative) return;
      var view = el('ms-view');
      if (!view || typeof view.animate !== 'function') return;
      var offset = dir * 14;
      try {
        if (this._windowSwitchAnim && typeof this._windowSwitchAnim.cancel === 'function') {
          this._windowSwitchAnim.cancel();
        }
        this._windowSwitchAnim = view.animate(
          [
            { opacity: 0.86, transform: 'translate3d(0, ' + offset + 'px, 0)' },
            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
          ],
          { duration: 210, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
        );
      } catch (_e) { /* animation optional in headless/jsdom */ }
    },

    hideServerPicker: function (opts) {
      var popover = el('ms-server-popover');
      var prev = this._serverPickerAnchor;
      if (popover) {
        popover.hidden = true;
        popover.classList.remove('is-crumb-menu');
        delete popover.dataset.pickerKind;
      }
      if (prev) prev.setAttribute('aria-expanded', 'false');
      this._serverPickerAnchor = null;
      if (opts && opts.restoreFocus && prev && prev.isConnected) {
        prev.focus();
      }
    },

    _applySidebarCollapsedDom: function (collapsed) {
      var app = global.document.querySelector('.ms-app');
      if (!app) return;
      var wasCollapsed = app.classList.contains('sidebar-collapsed');
      var next = Boolean(collapsed);
      app.classList.toggle('sidebar-collapsed', next);
      if (next) this.hideAgentHoverCard();
      if (wasCollapsed && !next && this._sidebarTreeDirty) {
        this._sidebarTreeDirty = false;
        if (global.Store && typeof global.Store.getState === 'function') {
          this._renderSidebar(global.Store.getState().route || {});
          if (typeof global.NotificationPanel !== 'undefined' && global.NotificationPanel.syncAttention) {
            global.NotificationPanel.syncAttention();
          }
        }
      }
      if (wasCollapsed !== next) {
        var sidebar = global.document.querySelector('.ms-sidebar');
        if (sidebar) {
          global.clearTimeout(sidebar._sbAnimTimer);
          sidebar.classList.remove('is-sb-expanding', 'is-sb-collapsing');
          if (app.classList.contains('mode-terminal') || app.classList.contains('mode-ssh')) {
            sidebar.classList.add(next ? 'is-sb-collapsing' : 'is-sb-expanding');
            sidebar._sbAnimTimer = global.setTimeout(function () {
              sidebar.classList.remove('is-sb-expanding', 'is-sb-collapsing');
              sidebar._sbAnimTimer = null;
            }, 240);
          }
        }
        var target = next
          ? global.document.querySelector('.ms-sidebar .rail-radar')
          : global.document.querySelector('.ms-sidebar .subnav');
        if (target) {
          global.clearTimeout(target._sbFadeTimer);
          if (target.classList.contains('is-sb-fading')) {
            target.classList.remove('is-sb-fading');
            var scheduleSb = typeof global.requestAnimationFrame === 'function'
              ? function (fn) { return global.requestAnimationFrame(fn); }
              : function (fn) { return global.setTimeout(fn, 0); };
            scheduleSb(function () {
              target.classList.add('is-sb-fading');
            });
          } else {
            target.classList.add('is-sb-fading');
          }
          target._sbFadeTimer = global.setTimeout(function () {
            target.classList.remove('is-sb-fading');
            target._sbFadeTimer = null;
          }, 160);
        }
      }
      var toggle = global.document.querySelector('.sidebar-toggle');
      if (toggle) {
        var label = next ? '展开侧边栏' : '收起侧边栏';
        toggle.setAttribute('aria-expanded', String(!next));
        toggle.setAttribute('aria-label', label);
        toggle.title = label;
      }
    },

    setSidebarCollapsed: function (collapsed) {
      var next = Boolean(collapsed);
      this._sidebarAutoCollapsed = false;
      this._sidebarManualNarrowOverride = !next && !mobileLayout() && global.innerWidth >= 768 && global.innerWidth < 960;
      this._applySidebarCollapsedDom(next);
      global.Store.setUi({ sidebarCollapsed: next });
    },

    syncResponsiveSidebar: function () {
      var ui = global.Store && global.Store.getState && global.Store.getState().ui;
      if (!ui) return;
      var w = Number(global.innerWidth) || 0;
      if (!mobileLayout() && w >= 768 && w < 960) {
        if (!ui.sidebarCollapsed && !this._sidebarManualNarrowOverride) {
          this._sidebarAutoCollapsed = true;
          this._applySidebarCollapsedDom(true);
        }
      } else if (w >= 960) {
        this._sidebarManualNarrowOverride = false;
        if (this._sidebarAutoCollapsed) {
          this._sidebarAutoCollapsed = false;
          this._applySidebarCollapsedDom(Boolean(ui.sidebarCollapsed));
        }
      } else if (w < 768) {
        this._sidebarManualNarrowOverride = false;
        if (this._sidebarAutoCollapsed) {
          this._sidebarAutoCollapsed = false;
          this._applySidebarCollapsedDom(Boolean(ui.sidebarCollapsed));
        }
      }
    },

    _isMacPlatform: function () {
      var nav = global.navigator;
      return Boolean(nav && /Mac|iPhone|iPad|iPod/i.test(nav.platform || nav.userAgent || ''));
    },

    _syncShortcutHints: function () {
      if (!global.document || typeof global.document.querySelector !== 'function') return;
      var modK = this._isMacPlatform() ? '⌘K' : 'Ctrl+K';
      var jump = global.document.querySelector('.workspace-jump');
      if (jump) {
        jump.title = '搜索窗口与命令 (' + modK + ')';
        var kbd = jump.querySelector('kbd');
        if (kbd) kbd.textContent = modK;
      }
      var railSearch = global.document.querySelector('.nav-rail-search');
      if (railSearch) {
        railSearch.title = '快速切换 (' + modK + ')';
        var railKbd = railSearch.querySelector('kbd');
        if (railKbd) railKbd.textContent = modK;
      }
    },

    setSidebarWidth: function (width, options) {
      var app = global.document.querySelector('.ms-app');
      if (!app) return;
      var clamped = Math.max(global.Store.SIDEBAR_MIN_WIDTH, Math.min(global.Store.SIDEBAR_MAX_WIDTH, Math.round(width)));
      // The shell stylesheet reads --ms-sidebar-width; the unprefixed name
      // belongs to the legacy sidebar and setting it here would do nothing.
      app.style.setProperty('--ms-sidebar-width', clamped + 'px');
      var resizer = global.document.querySelector('.sidebar-resizer');
      if (resizer) resizer.setAttribute('aria-valuenow', String(clamped));
      if (!options || options.commit !== false) {
        global.Store.setUi({ sidebarWidth: clamped });
      }
      return clamped;
    },

    _isFinePointerDesktop: function () {
      if (mobileLayout()) return false;
      if (typeof global.matchMedia === 'function') {
        try {
          if (global.matchMedia('(hover: none)').matches || global.matchMedia('(pointer: coarse)').matches) {
            return false;
          }
        } catch (_e) { /* ignore */ }
      }
      return true;
    },

    _hoverCardStatusLabel: function (info) {
      var st = info && info.status === 'needs_you' ? 'permission' : (info && info.status) || 'idle';
      var kind = info && info.interactiveKind ? String(info.interactiveKind) : '';
      if (st === 'permission') {
        if (kind === 'question') return { text: '待回答', cls: 'is-question' };
        if (kind === 'plan') return { text: '待审方案', cls: 'is-question' };
        if (kind === 'trust') return { text: '信任目录', cls: 'is-attention' };
        if (kind === 'menu') return { text: '待选择', cls: 'is-attention' };
        return { text: '待确认', cls: 'is-attention' };
      }
      if (st === 'working') return { text: '运行中', cls: 'is-working' };
      if (st === 'monitoring') return { text: '后台监控', cls: 'is-monitoring' };
      if (st === 'failed') return { text: '异常失败', cls: 'is-failed' };
      if (st === 'unconfirmed') return { text: '待确认', cls: 'is-unconfirmed' };
      if (st === 'interrupted') return { text: '已中断', cls: 'is-interrupted' };
      if (st === 'done') return { text: '已完成', cls: 'is-done' };
      return { text: '空闲', cls: 'is-idle' };
    },

    _resolveHoverPaneContext: function (serverId, sessionId, windowId, paneId) {
      var sid = serverId || this.activeServerId();
      var workspace = this.workspace(sid);
      var matchedSession = null;
      var matchedWin = null;
      var matchedPane = null;
      if (workspace && Array.isArray(workspace.sessions)) {
        for (var si = 0; si < workspace.sessions.length && !matchedPane && !(matchedWin && !paneId); si += 1) {
          var s = workspace.sessions[si];
          if (sessionId && s.id !== sessionId) continue;
          var wins = s.windows || [];
          for (var wi = 0; wi < wins.length && !matchedPane; wi += 1) {
            var w = wins[wi];
            if (windowId && w.id !== windowId) continue;
            var panes = w.panes || [];
            if (paneId) {
              for (var pi = 0; pi < panes.length; pi += 1) {
                if (panes[pi] && panes[pi].id === paneId) {
                  matchedSession = s;
                  matchedWin = w;
                  matchedPane = panes[pi];
                  break;
                }
              }
            } else {
              matchedSession = s;
              matchedWin = w;
              break;
            }
          }
        }
        // Fallback scan across all sessions/windows by paneId
        if (!matchedPane && paneId) {
          for (var s2 = 0; s2 < workspace.sessions.length && !matchedPane; s2 += 1) {
            var ws = workspace.sessions[s2];
            var wwList = ws.windows || [];
            for (var w2 = 0; w2 < wwList.length && !matchedPane; w2 += 1) {
              var pList = wwList[w2].panes || [];
              for (var p2 = 0; p2 < pList.length; p2 += 1) {
                if (pList[p2] && pList[p2].id === paneId) {
                  matchedSession = ws;
                  matchedWin = wwList[w2];
                  matchedPane = pList[p2];
                  break;
                }
              }
            }
          }
        }
      }
      var info = null;
      if (paneId && global.AgentStatus && typeof global.AgentStatus.getPane === 'function') {
        info = global.AgentStatus.getPane(sid, paneId);
      }
      if (!info && matchedPane && global.AgentIcons && typeof global.AgentIcons.detectFromPane === 'function') {
        info = global.AgentIcons.detectFromPane(matchedPane);
      }
      if (!matchedPane && !paneId && matchedWin && global.AgentStatus && typeof global.AgentStatus.getWindowAgentPanes === 'function') {
        var agentPanes = global.AgentStatus.getWindowAgentPanes(sid, matchedWin);
        if (agentPanes && agentPanes.length > 0) {
          matchedPane = agentPanes[0].pane;
          info = agentPanes[0].info;
          paneId = matchedPane && matchedPane.id ? matchedPane.id : '';
        }
      }
      if (!info) return null;
      return {
        serverId: sid,
        serverInstance: (workspace && workspace.instanceId) || (global.AgentStatus && global.AgentStatus.getSnapshot && (global.AgentStatus.getSnapshot(sid) || {}).serverInstance) || '',
        sessionId: (matchedSession && matchedSession.id) || sessionId || '',
        windowId: (matchedWin && matchedWin.id) || windowId || '',
        windowName: (matchedWin && matchedWin.name) || '',
        paneId: paneId || (matchedPane && matchedPane.id) || '',
        pane: matchedPane,
        info: info,
      };
    },

    _jumpToHoverTarget: function (ctx) {
      if (!ctx) return;
      this.hideAgentHoverCard();
      var params = {
        serverId: ctx.serverId || 'local',
        sessionId: ctx.sessionId || undefined,
        windowId: ctx.windowId || undefined,
        paneId: ctx.paneId || undefined,
      };
      if (ctx.paneId && global.Workbench && typeof global.Workbench.selectPane === 'function') {
        try { global.Workbench.selectPane(ctx.paneId); } catch (_e) {}
      }
      if (global.Router && typeof global.Router.go === 'function' && ctx.sessionId && ctx.windowId) {
        global.Router.go({ name: 'terminal', params: params });
      }
    },

    _ensureAgentHoverCardEl: function () {
      var card = el('ms-agent-hover-card');
      if (card) return card;
      if (!global.document || !global.document.body) return null;
      card = global.document.createElement('div');
      card.id = 'ms-agent-hover-card';
      card.className = 'agent-hover-card';
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-label', 'Agent 预览');
      card.hidden = true;
      var self = this;
      card.addEventListener('mouseenter', function () {
        self._cancelHoverCardClose();
      });
      card.addEventListener('mouseleave', function () {
        if (!self._hoverCardPinnedInput) {
          self._scheduleHoverCardClose();
        }
      });
      global.document.body.appendChild(card);
      return card;
    },

    _cancelHoverCardOpen: function () {
      if (this._hoverCardOpenTimer) {
        global.clearTimeout(this._hoverCardOpenTimer);
        this._hoverCardOpenTimer = null;
      }
    },

    _cancelHoverCardClose: function () {
      if (this._hoverCardCloseTimer) {
        global.clearTimeout(this._hoverCardCloseTimer);
        this._hoverCardCloseTimer = null;
      }
    },

    _scheduleHoverCardClose: function () {
      this._cancelHoverCardOpen();
      this._cancelHoverCardClose();
      var self = this;
      this._hoverCardCloseTimer = global.setTimeout(function () {
        self._hoverCardCloseTimer = null;
        if (!self._hoverCardPinnedInput) {
          self.hideAgentHoverCard();
        }
      }, this.HOVER_CARD_CLOSE_MS);
    },

    _positionAgentHoverCard: function (card, anchor) {
      if (!card || !anchor || typeof anchor.getBoundingClientRect !== 'function') return;
      var anchorRect = anchor.getBoundingClientRect();
      var sidebar = anchor.closest && anchor.closest('.ms-sidebar');
      var sidebarRect = sidebar && typeof sidebar.getBoundingClientRect === 'function' ? sidebar.getBoundingClientRect() : null;
      var rightEdge = sidebarRect && sidebarRect.width > 0 ? Math.max(sidebarRect.right, anchorRect.right) : anchorRect.right;
      var size = card.getBoundingClientRect();
      var cardW = size.width || 312;
      var cardH = size.height || 140;
      var vw = Number(global.innerWidth) || 1280;
      var vh = Number(global.innerHeight) || 800;
      var maxLeft = Math.max(8, vw - cardW - 8);
      var left = rightEdge + 8;
      if (left + cardW > vw - 8) {
        var flippedLeft = anchorRect.left - cardW - 8;
        left = flippedLeft >= 8 ? Math.min(flippedLeft, maxLeft) : maxLeft;
      }
      left = Math.max(8, Math.min(left, maxLeft));
      var maxTop = Math.max(8, vh - cardH - 8);
      var top = anchorRect.top - 6;
      if (top + cardH > vh - 8) {
        top = maxTop;
      }
      top = Math.max(8, Math.min(top, maxTop));
      card.style.left = Math.round(left) + 'px';
      card.style.top = Math.round(top) + 'px';
    },

    showAgentHoverCard: function (anchor, targetInfo) {
      if (!anchor || !targetInfo || !global.AgentIcons) return false;
      var ctx = this._resolveHoverPaneContext(
        targetInfo.serverId,
        targetInfo.sessionId,
        targetInfo.windowId,
        targetInfo.paneId
      );
      if (!ctx || !ctx.info) return false;
      var card = this._ensureAgentHoverCardEl();
      if (!card) return false;
      this._cancelHoverCardOpen();
      this._cancelHoverCardClose();
      this._hoverCardPinnedInput = false;

      var doc = card.ownerDocument || global.document;
      var info = ctx.info;
      var pane = ctx.pane || {};
      var appKind = info.appKind || info.agentType || global.AgentIcons.resolveKind(pane.command || pane.name, pane.agentType);
      var displayName = (pane.label && String(pane.label).trim())
        || ctx.windowName
        || (info.label && String(info.label).trim())
        || global.AgentIcons.labelOf(info.agentType || appKind);
      var statusMeta = this._hoverCardStatusLabel(info);
      var relTime = info.updatedAt ? global.AgentIcons.formatRelativeTime(info.updatedAt) : '';
      var isPermission = info.status === 'permission' || info.status === 'needs_you';
      var parsedPrompt = isPermission && typeof global.AgentIcons.parseInteractivePrompt === 'function'
        ? global.AgentIcons.parseInteractivePrompt(info.interactivePrompt, {
            agentType: info.agentType || appKind,
            toolName: info.toolName,
            interactiveKind: info.interactiveKind,
            reason: info.reason,
            asyncAttention: info.asyncAttention,
          })
        : null;

      var cleanPrompt = typeof global.AgentIcons.sanitizePreviewText === 'function'
        ? global.AgentIcons.sanitizePreviewText(info.prompt, info.status)
        : (info.prompt || '');
      var cleanLastMsg = typeof global.AgentIcons.sanitizePreviewText === 'function'
        ? global.AgentIcons.sanitizePreviewText(info.lastMessage, info.status)
        : (info.lastMessage || '');
      var cleanReason = typeof global.AgentIcons.sanitizePreviewText === 'function'
        ? global.AgentIcons.sanitizePreviewText(info.reason, info.status)
        : (info.reason || '');

      var liveAction = info.status === 'working' && typeof global.AgentIcons.formatLiveAction === 'function'
        ? global.AgentIcons.formatLiveAction(info)
        : null;
      var hasLiveAction = Boolean(liveAction && (liveAction.verb || liveAction.target));
      var summaryText = '';
      if (info.status === 'working') {
        var isTrivialHoverPrompt = Boolean(
          cleanPrompt
          && typeof global.AgentIcons.isTrivialAckPrompt === 'function'
          && global.AgentIcons.isTrivialAckPrompt(cleanPrompt)
        );
        summaryText = isTrivialHoverPrompt ? (cleanLastMsg || cleanPrompt) : (cleanPrompt || cleanLastMsg);
      } else if (info.status === 'failed' || info.status === 'unconfirmed' || info.status === 'interrupted') {
        summaryText = cleanReason || cleanLastMsg || cleanPrompt;
      } else if (isPermission) {
        if (parsedPrompt) {
          summaryText = cleanLastMsg && cleanLastMsg !== parsedPrompt.summary ? cleanLastMsg : '';
        } else {
          summaryText = cleanReason || cleanLastMsg || cleanPrompt;
        }
      } else {
        summaryText = cleanLastMsg || cleanPrompt;
      }

      var childrenHtml = this._renderAgentChildrenHtml(info, { maxRows: 12, compactClass: 'is-hover-children' });
      var self = this;

      card.textContent = '';
      card.dataset.pane = ctx.paneId || '';
      card.dataset.serverId = ctx.serverId || '';

      var head = doc.createElement('div');
      head.className = 'ahc-head';
      var headLeft = doc.createElement('div');
      headLeft.className = 'ahc-head-main';
      headLeft.innerHTML = this._renderAppStatusIcon(appKind || 'shell', info.status, {
        uidKey: 'ahc-' + (ctx.paneId || 'p'),
        unread: info.unread,
        updatedAt: info.updatedAt,
        interactiveKind: this._resolvedInteractiveKind(info),
        surface: 'pane',
      });
      var titleEl = doc.createElement('span');
      titleEl.className = 'ahc-title';
      titleEl.textContent = displayName;
      titleEl.title = displayName;
      headLeft.appendChild(titleEl);
      var statusBadge = doc.createElement('span');
      statusBadge.className = 'ahc-status ' + statusMeta.cls;
      statusBadge.textContent = statusMeta.text;
      headLeft.appendChild(statusBadge);
      head.appendChild(headLeft);

      var headRight = doc.createElement('div');
      headRight.className = 'ahc-head-right';
      if (relTime) {
        var timeEl = doc.createElement('span');
        timeEl.className = 'ahc-time';
        timeEl.dataset.ts = String(info.updatedAt);
        timeEl.textContent = relTime;
        headRight.appendChild(timeEl);
      }
      var jumpBtn = doc.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'ahc-jump-btn';
      jumpBtn.textContent = '跳转';
      jumpBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        self._jumpToHoverTarget(ctx);
      });
      headRight.appendChild(jumpBtn);
      head.appendChild(headRight);
      card.appendChild(head);

      if (hasLiveAction) {
        var actionRow = doc.createElement('div');
        actionRow.className = 'ahc-action' + (liveAction.waitingChildWork ? ' is-waiting-child' : '');
        if (liveAction.verb) {
          var verbEl = doc.createElement('span');
          verbEl.className = 'ahc-action-verb' + (liveAction.waitingChildWork ? ' is-waiting-child' : '');
          verbEl.textContent = liveAction.verb;
          actionRow.appendChild(verbEl);
        }
        if (liveAction.target) {
          var targetEl = doc.createElement('span');
          targetEl.className = 'ahc-action-target';
          targetEl.textContent = liveAction.target;
          targetEl.title = liveAction.target;
          actionRow.appendChild(targetEl);
        }
        card.appendChild(actionRow);
      }

      if (childrenHtml) {
        var childWrap = doc.createElement('div');
        childWrap.className = 'ahc-children';
        childWrap.innerHTML = childrenHtml;
        card.appendChild(childWrap);
      }

      if (summaryText) {
        var bodyEl = doc.createElement('div');
        bodyEl.className = 'ahc-summary';
        bodyEl.textContent = summaryText;
        card.appendChild(bodyEl);
      }

      if (isPermission && ctx.paneId && typeof global.AgentIcons.mountInteractivePrompt === 'function') {
        var effectiveParsed = parsedPrompt || {
          kind: 'approval',
          replyKind: 'approval',
          structured: true,
          tool: info.toolName || '',
          summary: '',
          requiresTerminal: false,
        };
        var draftKey = (ctx.serverId || 'local') + '\u0000' + ctx.paneId;
        var draftState = this._hoverCardDrafts[draftKey] || (this._hoverCardDrafts[draftKey] = { step: 0, selections: [] });
        var interactiveHost = doc.createElement('div');
        interactiveHost.className = 'ahc-interactive';
        global.AgentIcons.mountInteractivePrompt(interactiveHost, {
          parsed: effectiveParsed,
          serverId: ctx.serverId,
          paneId: ctx.paneId,
          serverInstance: ctx.serverInstance,
          baselineUpdatedAt: info.updatedAt || 0,
          baselineStateStartedAt: info.stateStartedAt || 0,
          compact: true,
          showFreeform: true,
          draftState: draftState,
          onJump: function () { self._jumpToHoverTarget(ctx); },
          onSuccess: function () {
            delete self._hoverCardDrafts[draftKey];
            self.hideAgentHoverCard();
          },
          onError: function (res) {
            if (res && res.status === 409) {
              delete self._hoverCardDrafts[draftKey];
              self.hideAgentHoverCard();
            }
          },
          onFocusChange: function (focused) {
            self._hoverCardPinnedInput = Boolean(focused);
          },
        });
        card.appendChild(interactiveHost);
      }

      this._hoverCardTarget = {
        anchor: anchor,
        serverId: ctx.serverId,
        sessionId: ctx.sessionId,
        windowId: ctx.windowId,
        paneId: ctx.paneId,
      };
      card.hidden = false;
      if (global.AgentIcons && typeof global.AgentIcons.syncSpinnerPhases === 'function') {
        global.AgentIcons.syncSpinnerPhases(card);
      }
      this._positionAgentHoverCard(card, anchor);
      return true;
    },

    hideAgentHoverCard: function () {
      this._cancelHoverCardOpen();
      this._cancelHoverCardClose();
      this._hoverCardTarget = null;
      this._hoverCardPinnedInput = false;
      var card = el('ms-agent-hover-card');
      if (card) {
        card.hidden = true;
        card.textContent = '';
      }
    },

    _resolveHoverAnchor: function (elNode) {
      if (!elNode || typeof elNode.closest !== 'function') return null;
      var agentRow = elNode.closest('.tree-agent-row');
      if (agentRow) {
        return {
          anchor: agentRow,
          target: {
            serverId: agentRow.dataset.serverId || this.activeServerId(),
            sessionId: agentRow.dataset.session || '',
            windowId: agentRow.dataset.window || '',
            paneId: agentRow.dataset.pane || '',
          },
        };
      }
      var liveEntry = elNode.closest('.sb-live-entry');
      if (liveEntry) {
        var liveBtn = liveEntry.querySelector('.sb-live-item');
        var src = liveBtn && liveBtn.dataset && liveBtn.dataset.pane ? liveBtn : liveEntry;
        return {
          anchor: liveEntry,
          target: {
            serverId: (src.dataset && src.dataset.serverId) || this.activeServerId(),
            sessionId: (src.dataset && src.dataset.session) || '',
            windowId: (src.dataset && src.dataset.window) || '',
            paneId: (src.dataset && src.dataset.pane) || '',
          },
        };
      }
      var liveItem = elNode.closest('.sb-live-item');
      if (liveItem) {
        return {
          anchor: liveItem,
          target: {
            serverId: liveItem.dataset.serverId || this.activeServerId(),
            sessionId: liveItem.dataset.session || '',
            windowId: liveItem.dataset.window || '',
            paneId: liveItem.dataset.pane || '',
          },
        };
      }
      return null;
    },

    buildPaneUri: function (serverId, paneId) {
      var sid = serverId !== undefined && serverId !== null && String(serverId).trim() ? String(serverId).trim() : 'local';
      var raw = String(paneId === undefined || paneId === null ? '' : paneId).trim();
      var match = raw.replace(/^%/, '').match(/^\d+$/);
      if (!match) return '';
      return 'anymux://pane/' + encodeURIComponent(sid) + '/' + match[0];
    },

    copyPaneUri: function (serverId, paneId) {
      var uri = this.buildPaneUri(serverId, paneId);
      if (!uri) {
        this.toast('当前无可用窗格 URI');
        return false;
      }
      if (typeof global._copyToClipboard === 'function') {
        global._copyToClipboard(uri);
      } else if (global.navigator && global.navigator.clipboard && typeof global.navigator.clipboard.writeText === 'function') {
        Promise.resolve(global.navigator.clipboard.writeText(uri)).catch(function () {});
      } else if (global.document && global.document.body && typeof global.document.execCommand === 'function') {
        try {
          var ta = global.document.createElement('textarea');
          ta.value = uri;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          global.document.body.appendChild(ta);
          ta.select();
          global.document.execCommand('copy');
          ta.remove();
        } catch (_e) {}
      }
      this.toast('已复制 ' + uri);
      return true;
    },

    _normalizeMetaCategory: function (value) {
      if (typeof value !== 'string') return '';
      return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 64);
    },

    _normalizeMetaTags: function (value) {
      var rawList = Array.isArray(value)
        ? value
        : (typeof value === 'string' ? value.split(/[,，\n]+/) : []);
      var seen = Object.create(null);
      var out = [];
      for (var i = 0; i < rawList.length; i += 1) {
        var tag = String(rawList[i] == null ? '' : rawList[i]).replace(/[\r\n\t]+/g, ' ').trim().slice(0, 32);
        if (!tag || seen[tag]) continue;
        seen[tag] = true;
        out.push(tag);
        if (out.length >= 16) break;
      }
      return out;
    },

    _normalizeWindowMetaRecord: function (raw) {
      var src = raw && typeof raw === 'object' ? raw : {};
      var anchor = src.anchor && typeof src.anchor === 'object' ? {
        sessionName: String(src.anchor.sessionName || ''),
        windowIndex: src.anchor.windowIndex !== undefined && src.anchor.windowIndex !== null && src.anchor.windowIndex !== ''
          ? Number(src.anchor.windowIndex)
          : null,
        windowName: String(src.anchor.windowName || ''),
      } : null;
      return {
        category: this._normalizeMetaCategory(src.category),
        tags: this._normalizeMetaTags(src.tags),
        pinned: Boolean(src.pinned),
        updatedAt: Number(src.updatedAt) || 0,
        anchor: anchor,
      };
    },

    _ensureWindowMetaStore: function () {
      if (this._windowMetaStore) return this._windowMetaStore;
      var store = Object.create(null);
      try {
        var raw = global.localStorage && global.localStorage.getItem(this.WINDOW_META_KEY);
        if (raw) {
          var parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            Object.keys(parsed).forEach(function (sid) {
              var serverEntry = parsed[sid];
              if (!serverEntry || typeof serverEntry !== 'object') return;
              var byWin = Object.create(null);
              var rawByWin = serverEntry.byWindowId && typeof serverEntry.byWindowId === 'object'
                ? serverEntry.byWindowId
                : serverEntry;
              Object.keys(rawByWin || {}).forEach(function (wid) {
                if (!rawByWin[wid] || typeof rawByWin[wid] !== 'object') return;
                byWin[wid] = AppShell._normalizeWindowMetaRecord(rawByWin[wid]);
              });
              store[sid] = { byWindowId: byWin };
            });
          }
        }
      } catch (_e) { /* storage disabled or corrupt */ }
      this._windowMetaStore = store;
      return store;
    },

    _saveWindowMetaStore: function () {
      if (!this._windowMetaStore) return;
      try {
        if (!global.localStorage) return;
        var out = {};
        var self = this;
        Object.keys(this._windowMetaStore).forEach(function (sid) {
          var entry = self._windowMetaStore[sid];
          if (!entry || !entry.byWindowId) return;
          var byWin = {};
          Object.keys(entry.byWindowId).forEach(function (wid) {
            var item = entry.byWindowId[wid];
            if (!item) return;
            if (!item.category && (!item.tags || !item.tags.length) && !item.pinned) return;
            byWin[wid] = item;
          });
          if (Object.keys(byWin).length) out[sid] = { byWindowId: byWin };
        });
        global.localStorage.setItem(this.WINDOW_META_KEY, JSON.stringify(out));
      } catch (_e) { /* ignore quota errors */ }
    },

    _findWindowRecordById: function (serverId, winId) {
      var ws = this.workspace(serverId);
      var sessions = this._visibleSessions(ws);
      for (var i = 0; i < sessions.length; i += 1) {
        var wins = sessions[i].windows || [];
        for (var j = 0; j < wins.length; j += 1) {
          if (wins[j] && wins[j].id === winId) return { session: sessions[i], win: wins[j], workspace: ws };
        }
      }
      return null;
    },

    _anchorForWindow: function (serverId, winId) {
      var found = this._findWindowRecordById(serverId, winId);
      if (!found) return null;
      return {
        sessionName: String(found.session.name || ''),
        windowIndex: found.win.index !== undefined && found.win.index !== null ? Number(found.win.index) : null,
        windowName: String(found.win.name || ''),
      };
    },

    _isStageViewsUnsupportedError: function (err) {
      var status = Number(err && err.status);
      return status === 404 || status === 405 || status === 501;
    },

    ensureWindowMetaLoaded: function (serverId) {
      var sid = serverId || 'local';
      if (this._stageViewsUnsupported[sid] || !global.Api || typeof global.Api.get !== 'function' || typeof global.Api.nodeUrl !== 'function') {
        return Promise.resolve(null);
      }
      if (this._windowMetaLoadPromises[sid]) return this._windowMetaLoadPromises[sid];
      var self = this;
      var req = Promise.resolve(global.Api.get(global.Api.nodeUrl(sid, '/api/workbench/stage-views'))).then(function (res) {
        var data = res && res.data ? res.data : res;
        if (!data || typeof data !== 'object' || !data.windows || typeof data.windows !== 'object') return null;
        var store = self._ensureWindowMetaStore();
        var serverBucket = store[sid] || (store[sid] = { byWindowId: Object.create(null) });
        var changed = false;
        Object.keys(data.windows).forEach(function (wid) {
          var sv = data.windows[wid];
          if (!sv || typeof sv !== 'object') return;
          var remoteMeta = sv.windowMeta && typeof sv.windowMeta === 'object'
            ? sv.windowMeta
            : (data.windowMeta && data.windowMeta[wid] && typeof data.windowMeta[wid] === 'object' ? data.windowMeta[wid] : null);
          if (!remoteMeta) return;
          var normalized = self._normalizeWindowMetaRecord(Object.assign({}, remoteMeta, {
            anchor: remoteMeta.anchor || (sv.windowName || sv.sessionName || sv.windowIndex != null ? {
              sessionName: sv.sessionName || '',
              windowIndex: sv.windowIndex,
              windowName: sv.windowName || '',
            } : null),
          }));
          var current = serverBucket.byWindowId[wid];
          if (!current || Number(normalized.updatedAt || 0) >= Number(current.updatedAt || 0)) {
            serverBucket.byWindowId[wid] = normalized;
            changed = true;
          }
        });
        if (changed) {
          self._saveWindowMetaStore();
          self.renderTopWorkingSet(self.activeServerId(), self._lastTerminalHeaderCtx ? self._lastTerminalHeaderCtx.params : {});
          if (self._matrixOpen) self.renderWindowMatrix();
        }
        return serverBucket;
      }).catch(function (err) {
        if (self._isStageViewsUnsupportedError(err)) self._stageViewsUnsupported[sid] = true;
        return null;
      }).finally(function () {
        delete self._windowMetaLoadPromises[sid];
      });
      this._windowMetaLoadPromises[sid] = req;
      return req;
    },

    getWindowMeta: function (serverId, winId) {
      var sid = serverId || 'local';
      var store = this._ensureWindowMetaStore();
      var serverBucket = store[sid];
      if (!winId) return { category: '', tags: [], pinned: false, updatedAt: 0 };
      var existing = serverBucket && serverBucket.byWindowId ? serverBucket.byWindowId[winId] : null;
      if (!existing && serverBucket && serverBucket.byWindowId) {
        var liveAnchor = this._anchorForWindow(sid, winId);
        if (liveAnchor) {
          var liveSet = Object.create(null);
          var foundRec = this._findWindowRecordById(sid, winId);
          var sessions = this._visibleSessions(foundRec && foundRec.workspace);
          sessions.forEach(function (s) {
            (s.windows || []).forEach(function (w) { if (w && w.id) liveSet[w.id] = true; });
          });
          var matchedKey = Object.keys(serverBucket.byWindowId).find(function (oldId) {
            if (liveSet[oldId]) return false;
            var cand = serverBucket.byWindowId[oldId];
            var a = cand && cand.anchor;
            if (!a) return false;
            if (a.sessionName !== liveAnchor.sessionName) return false;
            if (liveAnchor.windowName && a.windowName === liveAnchor.windowName) return true;
            return a.windowIndex !== null && liveAnchor.windowIndex !== null && a.windowIndex === liveAnchor.windowIndex;
          });
          if (matchedKey) {
            existing = Object.assign({}, serverBucket.byWindowId[matchedKey], { anchor: liveAnchor });
            serverBucket.byWindowId[winId] = existing;
            delete serverBucket.byWindowId[matchedKey];
            this._saveWindowMetaStore();
          }
        }
      }
      if (!existing) return { category: '', tags: [], pinned: false, updatedAt: 0 };
      return {
        category: existing.category || '',
        tags: Array.isArray(existing.tags) ? existing.tags.slice() : [],
        pinned: Boolean(existing.pinned),
        updatedAt: Number(existing.updatedAt) || 0,
      };
    },

    setWindowMeta: function (serverId, winId, patch) {
      var sid = serverId || 'local';
      if (!winId) return { category: '', tags: [], pinned: false, updatedAt: 0 };
      var current = this.getWindowMeta(sid, winId);
      var input = patch && typeof patch === 'object' ? patch : {};
      var next = this._normalizeWindowMetaRecord({
        category: Object.prototype.hasOwnProperty.call(input, 'category') ? input.category : current.category,
        tags: Object.prototype.hasOwnProperty.call(input, 'tags') ? input.tags : current.tags,
        pinned: Object.prototype.hasOwnProperty.call(input, 'pinned') ? input.pinned : current.pinned,
        updatedAt: Date.now(),
        anchor: this._anchorForWindow(sid, winId) || (this._ensureWindowMetaStore()[sid]?.byWindowId?.[winId]?.anchor || null),
      });
      var store = this._ensureWindowMetaStore();
      var serverBucket = store[sid] || (store[sid] = { byWindowId: Object.create(null) });
      if (!next.category && !next.tags.length && !next.pinned) {
        delete serverBucket.byWindowId[winId];
      } else {
        serverBucket.byWindowId[winId] = next;
      }
      this._saveWindowMetaStore();
      this._scheduleWindowMetaSync(sid, winId, next);
      this.renderTopWorkingSet(this.activeServerId(), this._lastTerminalHeaderCtx ? this._lastTerminalHeaderCtx.params : {});
      if (this._matrixOpen) this.renderWindowMatrix();
      if (typeof global.dispatchEvent === 'function' && typeof global.CustomEvent === 'function') {
        try {
          global.dispatchEvent(new global.CustomEvent('window-meta-changed', {
            detail: { serverId: sid, windowId: winId, meta: { category: next.category, tags: next.tags.slice(), pinned: next.pinned, updatedAt: next.updatedAt } },
          }));
        } catch (_e) {}
      }
      return {
        category: next.category,
        tags: next.tags.slice(),
        pinned: next.pinned,
        updatedAt: next.updatedAt,
      };
    },

    _scheduleWindowMetaSync: function (serverId, winId, metaRecord) {
      if (this._stageViewsUnsupported[serverId]) return;
      if (!global.Api || typeof global.Api.put !== 'function' || typeof global.Api.nodeUrl !== 'function') return;
      var key = serverId + '\u0000' + winId;
      if (this._windowMetaSaveTimers[key]) global.clearTimeout(this._windowMetaSaveTimers[key]);
      var self = this;
      this._windowMetaSaveTimers[key] = global.setTimeout(function () {
        delete self._windowMetaSaveTimers[key];
        var anchor = (metaRecord && metaRecord.anchor) || self._anchorForWindow(serverId, winId) || {};
        var ws = self.workspace(serverId);
        var cleanMeta = {
          category: metaRecord.category || '',
          tags: Array.isArray(metaRecord.tags) ? metaRecord.tags.slice() : [],
          pinned: Boolean(metaRecord.pinned),
          updatedAt: Number(metaRecord.updatedAt) || Date.now(),
        };
        var body = {
          ...(ws && ws.instanceId ? { instanceId: ws.instanceId } : {}),
          ...(anchor.sessionName ? { sessionName: anchor.sessionName } : {}),
          ...(anchor.windowIndex != null ? { windowIndex: anchor.windowIndex } : {}),
          ...(anchor.windowName ? { windowName: anchor.windowName } : {}),
          windowMeta: cleanMeta,
        };
        var url = global.Api.nodeUrl(serverId, '/api/workbench/stage-views/' + encodeURIComponent(winId));
        Promise.resolve(global.Api.put(url, body)).catch(function (err) {
          if (self._isStageViewsUnsupportedError(err)) {
            self._stageViewsUnsupported[serverId] = true;
          }
        });
      }, 120);
    },

    _windowWorktreeDir: function (session, win) {
      var panes = (win && win.panes) || [];
      var ap = panes.find(function (p) { return p && p.active; }) || panes[0];
      var cwd = (ap && (ap.cwd || ap.path)) || '';
      var dirName = cwd ? (cwd.split(/[\\/]+/).filter(Boolean).pop() || cwd) : (session && (session.sshGroup || session.name) || '');
      return { cwd: cwd, dirName: dirName };
    },

    _windowLastUsedAt: function (serverId, winId) {
      var map = this._windowLastUsedByServer[serverId];
      if (map && map[winId]) return Number(map[winId]) || 0;
      var recents = this._recentAll();
      for (var i = 0; i < recents.length; i += 1) {
        if (recents[i] && recents[i].serverId === serverId && recents[i].windowId === winId) {
          return Number(recents[i].at) || (recents.length - i);
        }
      }
      return 0;
    },

    _windowStatusSummary: function (serverId, session, win) {
      var status = '';
      var unread = false;
      var isNeedsYou = false;
      var appKind = 'shell';
      var panes = (win && win.panes) || [];
      var activePane = panes.find(function (p) { return p && p.active; }) || panes[0] || null;
      var rank = { permission: 0, needs_you: 0, question: 1, failed: 2, working: 3, monitoring: 4, done: 5, idle: 6 };
      var bestRank = 99;
      if (global.AgentStatus && typeof global.AgentStatus.getWindowAgentPanes === 'function') {
        var agentEntries = global.AgentStatus.getWindowAgentPanes(serverId, win) || [];
        agentEntries.forEach(function (entry) {
          var info = (entry && entry.info) || {};
          var st = info.status === 'needs_you' ? 'permission' : String(info.status || '');
          if (info.unread) unread = true;
          if (st === 'permission' || st === 'needs_you' || st === 'question') isNeedsYou = true;
          var r = rank[st] != null ? rank[st] : 9;
          if (r < bestRank) {
            bestRank = r;
            status = st;
            appKind = info.appKind || info.agentType || appKind;
          }
        });
      }
      if (!isNeedsYou && global.AgentStatus && typeof global.AgentStatus.getAttentionPanes === 'function') {
        var attn = global.AgentStatus.getAttentionPanes(serverId) || [];
        for (var i = 0; i < attn.length; i += 1) {
          var item = attn[i];
          if (item && item.windowId === win.id && (item.status === 'permission' || item.status === 'needs_you' || item.status === 'question')) {
            isNeedsYou = true;
            if (!status) status = 'permission';
            break;
          }
        }
      }
      if (appKind === 'shell' && activePane) {
        if (global.AgentIcons && typeof global.AgentIcons.resolveKind === 'function') {
          appKind = global.AgentIcons.resolveKind(activePane.command || activePane.name, activePane.agentType) || 'shell';
        }
      }
      return { status: status || 'idle', unread: unread, isNeedsYou: isNeedsYou, appKind: appKind };
    },

    _windowDocReminders: function (serverId, session, win) {
      var list = [];
      if (global.NotificationPanel && typeof global.NotificationPanel.getAll === 'function') {
        list = global.NotificationPanel.getAll() || [];
      } else {
        try {
          var saved = JSON.parse((global.localStorage && global.localStorage.getItem('anymux_document_notifications_v1')) || '[]');
          if (Array.isArray(saved)) list = saved;
        } catch (_e) {}
      }
      var reminders = [];
      var unreadCount = 0;
      for (var i = 0; i < list.length; i += 1) {
        var n = list[i];
        if (!n) continue;
        var nSid = n.serverId || (n.target && n.target.serverId) || 'local';
        if (nSid !== serverId) continue;
        var matchesWin = (n.windowId && n.windowId === win.id)
          || (n.target && n.target.windowId === win.id)
          || (n.session && session && n.session === session.name && n.windowIndex != null && Number(n.windowIndex) === Number(win.index));
        if (!matchesWin) continue;
        if (n.type === 'git' || n.type === 'document') {
          if (!n.read) unreadCount += 1;
          reminders.push(n);
        }
      }
      return { reminders: reminders, unreadCount: unreadCount };
    },

    _activeTerminalWindowId: function (serverId, workspace, params) {
      var p = params || (this._lastTerminalHeaderCtx && this._lastTerminalHeaderCtx.serverId === serverId ? this._lastTerminalHeaderCtx.params : null);
      if (p && p.windowId) return p.windowId;
      var route = global.Store && typeof global.Store.getState === 'function' ? global.Store.getState().route : null;
      if (route && route.params && route.params.windowId && (route.params.serverId || 'local') === serverId) {
        return route.params.windowId;
      }
      var target = global.TerminalTarget;
      if (target && target.serverId === serverId && target.windowId) return target.windowId;
      var sessions = this._visibleSessions(workspace);
      for (var i = 0; i < sessions.length; i += 1) {
        var wins = sessions[i].windows || [];
        for (var j = 0; j < wins.length; j += 1) {
          if (wins[j] && wins[j].active) return wins[j].id;
        }
      }
      return (sessions[0] && sessions[0].windows && sessions[0].windows[0] && sessions[0].windows[0].id) || null;
    },

    computeWorkingSet: function (serverId, maxSlots, params) {
      var sid = serverId || this.activeServerId();
      var ws = this.workspace(sid);
      if (!ws) return [];
      var activeWinId = this._activeTerminalWindowId(sid, ws, params);
      var sessions = this._visibleSessions(ws);
      var protectedItems = [];
      var candidates = [];
      var self = this;
      sessions.forEach(function (session) {
        (session.windows || []).forEach(function (win) {
          if (!win || !win.id) return;
          var meta = self.getWindowMeta(sid, win.id);
          var summary = self._windowStatusSummary(sid, session, win);
          var wt = self._windowWorktreeDir(session, win);
          var docs = self._windowDocReminders(sid, session, win);
          var isCurrent = win.id === activeWinId;
          var entry = {
            serverId: sid,
            session: session,
            win: win,
            meta: meta,
            isCurrent: isCurrent,
            isPinned: Boolean(meta.pinned),
            isNeedsYou: Boolean(summary.isNeedsYou),
            status: summary.status,
            unread: summary.unread || docs.unreadCount > 0,
            unreadCount: docs.unreadCount,
            appKind: summary.appKind,
            cwd: wt.cwd,
            dirName: wt.dirName,
            lastUsed: isCurrent ? Math.max(Date.now(), self._windowLastUsedAt(sid, win.id)) : self._windowLastUsedAt(sid, win.id),
          };
          if (entry.isCurrent || entry.isPinned || entry.isNeedsYou) {
            protectedItems.push(entry);
          } else {
            candidates.push(entry);
          }
        });
      });
      protectedItems.sort(function (a, b) {
        if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
        if (a.isNeedsYou !== b.isNeedsYou) return a.isNeedsYou ? -1 : 1;
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        return (b.lastUsed - a.lastUsed) || (Number(a.win.index || 0) - Number(b.win.index || 0));
      });
      candidates.sort(function (a, b) {
        return (b.lastUsed - a.lastUsed) || (Number(a.win.index || 0) - Number(b.win.index || 0));
      });
      var cap = Number.isFinite(Number(maxSlots)) && Number(maxSlots) >= 0 ? Math.floor(Number(maxSlots)) : 6;
      var remainingSlots = Math.max(0, cap - protectedItems.length);
      return protectedItems.concat(candidates.slice(0, remainingSlots));
    },

    _countVisibleWindows: function (serverId) {
      var ws = this.workspace(serverId);
      if (!ws) return 0;
      var total = 0;
      this._visibleSessions(ws).forEach(function (s) { total += (s.windows || []).length; });
      return total;
    },

    renderTopWorkingSet: function (serverId, params) {
      var host = el('ms-top-working-set');
      if (!host) return;
      if (serverId === null) {
        host.hidden = true;
        host.innerHTML = '';
        return;
      }
      var route = global.Store && typeof global.Store.getState === 'function' ? (global.Store.getState().route || {}) : {};
      var mode = this.mode(route);
      var sid = serverId || this.activeServerId();
      var ws = sid ? this.workspace(sid) : null;
      if (mode !== 'terminal' || !ws || ws.provider === 'unavailable') {
        host.hidden = true;
        host.innerHTML = '';
        return;
      }
      var topbar = el('ms-topbar');
      var width = (topbar && topbar.getBoundingClientRect && topbar.getBoundingClientRect().width) || Number(global.innerWidth || 1280);
      var maxSlots = width >= 1120 ? 6 : (width >= 900 ? 4 : (width >= 660 ? 2 : 1));
      var items = this.computeWorkingSet(sid, maxSlots, params);
      var total = this._countVisibleWindows(sid);
      var overflowCount = Math.max(0, total - items.length);
      var self = this;
      var matrixGridSvg = '<svg class="ms-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/></svg>';
      var plusSvg = '<svg class="ms-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>';
      var pillsHtml = items.map(function (item) {
        var navAttrs = self._windowNavAttrs(sid, item.session, item.win);
        var cls = 'top-win-tab glass-rim'
          + (item.isCurrent ? ' is-active' : '')
          + (item.isPinned ? ' is-pinned' : '')
          + (item.isNeedsYou ? ' is-needs-you' : '');
        var iconHtml = self._renderAppStatusIcon(item.appKind || 'shell', item.status, {
          uidKey: 'topws-' + item.win.id,
          unread: item.unread,
          surface: 'window',
          size: 'sm',
        });
        var cueHtml = item.isNeedsYou ? '<span class="top-win-cue" aria-label="需关注">◆</span>' : '';
        var pinHtml = item.isPinned ? '<span class="pin-dot-mark" title="已固定" aria-label="已固定"></span>' : '';
        var label = item.win.name || ('窗口 ' + item.win.index);
        var tip = (item.session.sshGroup || item.session.name) + ' / ' + label + (item.dirName ? ' · ' + item.dirName : '');
        return '<button type="button" class="' + cls + '"' + navAttrs
          + ' data-win-id="' + esc(item.win.id) + '"'
          + ' data-session-id="' + esc(item.session.id) + '"'
          + (item.isPinned ? ' data-pinned="1"' : '')
          + (item.isNeedsYou ? ' data-needs-you="1"' : '')
          + (item.isCurrent ? ' aria-current="page"' : '')
          + ' title="' + esc(tip) + '">'
          + iconHtml
          + '<span class="top-win-tab-name">' + esc(label) + '</span>'
          + cueHtml
          + pinHtml
          + '</button>';
      }).join('');

      host.hidden = false;
      host.innerHTML = '<button type="button" class="matrix-btn glass-rim' + (this._matrixOpen ? ' is-open' : '') + '"'
        + ' id="ms-matrix-btn" data-action="toggle-window-matrix"'
        + ' aria-haspopup="dialog" aria-expanded="' + (this._matrixOpen ? 'true' : 'false') + '"'
        + ' title="全部窗口空间矩阵 (⌘E)">'
        + matrixGridSvg
        + '<span class="tnum">' + total + '</span>'
        + (overflowCount > 0 ? '<span class="matrix-overflow-count" title="另有 ' + overflowCount + ' 个窗口在矩阵中">+' + overflowCount + '</span>' : '')
        + '</button>'
        + '<div class="top-tabs-wrap" role="tablist" aria-label="活跃工作集">'
        + pillsHtml
        + '<button type="button" class="plus-ghost-btn" id="ms-top-add-win" data-action="matrix-quick-new-window" title="1 步新建无类别窗口" aria-label="新建窗口">' + plusSvg + '</button>'
        + '</div>';
    },

    isWindowMatrixOpen: function () {
      var overlay = el('ms-window-matrix');
      return Boolean(this._matrixOpen && overlay && !overlay.hidden);
    },

    openWindowMatrix: function () {
      var overlay = el('ms-window-matrix');
      if (!overlay) return false;
      this.hideServerPicker();
      if (global.NotificationPanel && global.NotificationPanel.close) global.NotificationPanel.close();
      this._matrixOpen = true;
      overlay.hidden = false;
      this.ensureWindowMetaLoaded(this.activeServerId());
      this.renderWindowMatrix();
      var btn = el('ms-matrix-btn');
      if (btn) {
        btn.classList.add('is-open');
        btn.setAttribute('aria-expanded', 'true');
      }
      var input = el('ms-matrix-search');
      if (input && typeof input.focus === 'function') input.focus();
      return true;
    },

    closeWindowMatrix: function (opts) {
      var overlay = el('ms-window-matrix');
      this._matrixOpen = false;
      this._matrixState.editingWinId = null;
      if (overlay) {
        overlay.hidden = true;
        overlay.innerHTML = '';
      }
      var btn = el('ms-matrix-btn');
      if (btn) {
        btn.classList.remove('is-open');
        btn.setAttribute('aria-expanded', 'false');
        if (opts && opts.restoreFocus && typeof btn.focus === 'function') btn.focus();
      }
    },

    toggleWindowMatrix: function () {
      if (this.isWindowMatrixOpen()) this.closeWindowMatrix({ restoreFocus: true });
      else this.openWindowMatrix();
    },

    _matrixCollectWindows: function (serverId) {
      var ws = this.workspace(serverId);
      if (!ws) return [];
      var activeWinId = this._activeTerminalWindowId(serverId, ws);
      var out = [];
      var self = this;
      this._visibleSessions(ws).forEach(function (session) {
        (session.windows || []).forEach(function (win) {
          if (!win || !win.id) return;
          var meta = self.getWindowMeta(serverId, win.id);
          var summary = self._windowStatusSummary(serverId, session, win);
          var wt = self._windowWorktreeDir(session, win);
          var docs = self._windowDocReminders(serverId, session, win);
          out.push({
            serverId: serverId,
            session: session,
            win: win,
            meta: meta,
            isCurrent: win.id === activeWinId,
            status: summary.status,
            isNeedsYou: summary.isNeedsYou,
            unread: summary.unread || docs.unreadCount > 0,
            unreadCount: docs.unreadCount,
            reminders: docs.reminders,
            appKind: summary.appKind,
            cwd: wt.cwd,
            dirName: wt.dirName,
            lastUsed: self._windowLastUsedAt(serverId, win.id),
          });
        });
      });
      return out;
    },

    renderWindowMatrix: function () {
      var overlay = el('ms-window-matrix');
      if (!overlay || !this._matrixOpen) return;
      var sid = this.activeServerId();
      var allItems = this._matrixCollectWindows(sid);
      var state = this._matrixState;
      var categoriesSet = Object.create(null);
      var tagsSet = Object.create(null);
      var dirsSet = Object.create(null);
      var hasUncat = false;
      allItems.forEach(function (item) {
        if (item.meta.category) categoriesSet[item.meta.category] = true;
        else hasUncat = true;
        (item.meta.tags || []).forEach(function (t) { tagsSet[t] = true; });
        if (item.dirName) dirsSet[item.dirName] = true;
      });
      var query = String(state.query || '').trim().toLowerCase();
      var filtered = allItems.filter(function (item) {
        if (state.category === '__uncat__' && item.meta.category) return false;
        if (state.category !== 'all' && state.category !== '__uncat__' && item.meta.category !== state.category) return false;
        if (state.tag && (item.meta.tags || []).indexOf(state.tag) < 0) return false;
        if (state.dir && item.dirName !== state.dir) return false;
        if (query) {
          var haystack = [
            item.win.name,
            item.meta.category,
            (item.meta.tags || []).join(' '),
            item.session.sshGroup || item.session.name,
            item.dirName,
            item.cwd,
          ].join(' ').toLowerCase();
          if (haystack.indexOf(query) < 0) return false;
        }
        return true;
      });
      var groups = Object.create(null);
      var groupOrder = [];
      filtered.forEach(function (item) {
        var catKey = item.meta.category || '未分类';
        if (!groups[catKey]) {
          groups[catKey] = [];
          groupOrder.push(catKey);
        }
        groups[catKey].push(item);
      });
      groupOrder.sort(function (a, b) {
        if (a === '未分类') return -1;
        if (b === '未分类') return 1;
        return a.localeCompare(b);
      });

      var self = this;
      var renderCard = function (item) {
        var navAttrs = self._windowNavAttrs(sid, item.session, item.win);
        var isEditing = state.editingWinId === item.win.id;
        var gitReminder = item.reminders.find(function (r) { return r.type === 'git' || !r.read; });
        var reminderHtml = gitReminder
          ? '<div class="matrix-reminder-strip">'
            + '<span>' + esc(gitReminder.type === 'git' ? (gitReminder.message || '待提交/Git 变更') : (gitReminder.title || gitReminder.path || '文档变更')) + '</span>'
            + (item.unreadCount > 0 ? '<span class="matrix-unread-badge">' + item.unreadCount + ' 未读</span>' : '')
            + '</div>'
          : (item.unreadCount > 0 ? '<div class="matrix-reminder-strip"><span class="matrix-unread-badge">' + item.unreadCount + ' 未读</span></div>' : '');
        var tagsHtml = (item.meta.tags || []).map(function (t) {
          return '<span class="matrix-tag-chip">#' + esc(t) + '</span>';
        }).join('');
        var editHtml = isEditing
          ? '<form class="matrix-inline-edit" data-matrix-edit-form="' + esc(item.win.id) + '">'
            + '<input type="text" class="matrix-edit-input" data-matrix-cat-input placeholder="类别 (留空为未分类)" value="' + esc(item.meta.category) + '">'
            + '<input type="text" class="matrix-edit-input" data-matrix-tags-input placeholder="标签 (逗号分隔)" value="' + esc((item.meta.tags || []).join(', ')) + '">'
            + '<div class="matrix-edit-actions">'
            + '<button type="submit" class="ms-btn primary compact">保存</button>'
            + '<button type="button" class="ms-btn compact" data-matrix-action="cancel-edit">取消</button>'
            + '</div></form>'
          : '';
        return '<div class="matrix-win-wrap" data-matrix-win="' + esc(item.win.id) + '">'
          + '<div class="matrix-win-item' + (item.isCurrent ? ' is-active' : '') + (item.isNeedsYou ? ' is-needs-you' : '') + '">'
          + '<button type="button" class="matrix-win-main" data-matrix-jump="' + esc(item.win.id) + '"' + navAttrs + '>'
          + self._renderAppStatusIcon(item.appKind || 'shell', item.status, { uidKey: 'mat-' + item.win.id, unread: item.unread, surface: 'window', size: 'sm' })
          + '<span class="matrix-win-copy">'
          + '<strong class="matrix-win-name">' + esc(item.win.name || ('窗口 ' + item.win.index)) + '</strong>'
          + '<small class="matrix-win-meta">' + esc(item.session.sshGroup || item.session.name) + (item.dirName ? ' · ' + esc(item.dirName) : '') + '</small>'
          + '</span>'
          + (item.isNeedsYou ? '<span class="matrix-cue-pill">待处理</span>' : '')
          + '</button>'
          + '<span class="matrix-item-actions">'
          + '<button type="button" class="matrix-ico-btn' + (item.meta.pinned ? ' is-pinned' : '') + '" data-matrix-pin="' + esc(item.win.id) + '" title="' + (item.meta.pinned ? '取消固定' : '固定到顶栏') + '" aria-label="固定">'
          + (item.meta.pinned ? '★' : '☆') + '</button>'
          + '<button type="button" class="matrix-ico-btn" data-matrix-edit="' + esc(item.win.id) + '" title="编辑类别与标签" aria-label="编辑类别与标签">✎</button>'
          + '</span>'
          + '</div>'
          + (tagsHtml ? '<div class="matrix-tags-row">' + tagsHtml + '</div>' : '')
          + reminderHtml
          + editHtml
          + '</div>';
      };

      var colsHtml = groupOrder.length
        ? '<div class="matrix-cols">' + groupOrder.map(function (cat) {
          return '<section class="matrix-cat-col" data-matrix-category="' + esc(cat) + '">'
            + '<div class="matrix-cat-title"><span>' + esc(cat) + '</span><span>' + groups[cat].length + '</span></div>'
            + groups[cat].map(renderCard).join('')
            + '</section>';
        }).join('') + '</div>'
        : '<div class="matrix-empty">没有匹配的窗口</div>';

      var catFilters = '<button type="button" class="matrix-filter-chip' + (state.category === 'all' ? ' is-active' : '') + '" data-matrix-filter-cat="all">全部 (' + allItems.length + ')</button>'
        + (hasUncat ? '<button type="button" class="matrix-filter-chip' + (state.category === '__uncat__' ? ' is-active' : '') + '" data-matrix-filter-cat="__uncat__">未分类</button>' : '')
        + Object.keys(categoriesSet).sort().map(function (cat) {
          return '<button type="button" class="matrix-filter-chip' + (state.category === cat ? ' is-active' : '') + '" data-matrix-filter-cat="' + esc(cat) + '">' + esc(cat) + '</button>';
        }).join('');
      var tagKeys = Object.keys(tagsSet).sort();
      var tagFilters = tagKeys.length
        ? '<div class="matrix-filter-group"><span class="matrix-filter-label">标签</span>'
          + tagKeys.map(function (tag) {
            return '<button type="button" class="matrix-filter-chip' + (state.tag === tag ? ' is-active' : '') + '" data-matrix-filter-tag="' + esc(tag) + '">#' + esc(tag) + '</button>';
          }).join('') + '</div>'
        : '';
      var dirKeys = Object.keys(dirsSet).sort();
      var dirFilters = dirKeys.length > 1
        ? '<div class="matrix-filter-group"><span class="matrix-filter-label">目录</span>'
          + dirKeys.map(function (dir) {
            return '<button type="button" class="matrix-filter-chip' + (state.dir === dir ? ' is-active' : '') + '" data-matrix-filter-dir="' + esc(dir) + '">' + esc(dir) + '</button>';
          }).join('') + '</div>'
        : '';

      var prevSearch = el('ms-matrix-search');
      var selStart = prevSearch && typeof prevSearch.selectionStart === 'number' ? prevSearch.selectionStart : null;
      var hadSearchFocus = prevSearch && global.document.activeElement === prevSearch;
      overlay.innerHTML = '<div class="ms-window-matrix-dialog glass-rim">'
        + '<div class="matrix-head">'
        + '<div class="matrix-search-wrap">' + icon('search')
        + '<input type="search" class="matrix-search" id="ms-matrix-search" value="' + esc(state.query) + '" placeholder="搜索窗口、类别、标签或目录…" autocomplete="off">'
        + '</div>'
        + '<button type="button" class="ms-btn primary compact" data-matrix-action="create-window">+ 新建窗口</button>'
        + '<button type="button" class="matrix-close-btn" data-matrix-action="close" aria-label="关闭矩阵">' + icon('x') + '</button>'
        + '</div>'
        + '<div class="matrix-filters">'
        + '<div class="matrix-filter-group">' + catFilters + '</div>'
        + tagFilters
        + dirFilters
        + '</div>'
        + '<div class="matrix-body">' + colsHtml + '</div>'
        + '</div>';
      if (hadSearchFocus) {
        var nextSearch = el('ms-matrix-search');
        if (nextSearch) {
          nextSearch.focus();
          if (selStart !== null && typeof nextSearch.setSelectionRange === 'function') {
            try { nextSearch.setSelectionRange(selStart, selStart); } catch (_e) {}
          }
        }
      }
    },

    _quickCreateUncatWindow: function (serverId) {
      var sid = serverId || this.activeServerId() || 'local';
      var self = this;
      if (global.MsApp && typeof global.MsApp.createQuickWindow === 'function') {
        return global.MsApp.createQuickWindow(sid);
      }
      if (!global.Api || typeof global.Api.post !== 'function' || typeof global.Api.workspaceUrl !== 'function') {
        return Promise.resolve(null);
      }
      return Promise.resolve(global.Api.post(global.Api.workspaceUrl(sid, '/windows'), {})).then(function (res) {
        var data = res && res.data ? res.data : res;
        self.closeWindowMatrix({ restoreFocus: false });
        if (global.MsApp && typeof global.MsApp.refreshWorkspace === 'function') {
          return Promise.resolve(global.MsApp.refreshWorkspace(sid)).then(function () {
            if (data && data.sessionId && data.id && global.Router && typeof global.Router.go === 'function') {
              global.Router.go({ name: 'terminal', params: { serverId: sid, sessionId: data.sessionId, windowId: data.id } });
            }
            return data;
          });
        }
        return data;
      });
    },

    setAppMode: function (modeName) {
      var mode = modeName === 'servers' ? 'status' : String(modeName || 'terminal');
      var route = (global.Store && typeof global.Store.getState === 'function' ? global.Store.getState().route : null) || {};
      var target;
      if (mode === 'terminal') {
        target = this.lastTerminalRoute(route);
      } else if (mode === 'ssh') {
        target = { name: 'ssh', params: {} };
      } else if (mode === 'status') {
        var sid = this.statusServerId(route);
        target = { name: 'server', params: { serverId: sid, section: this.defaultStatusSection(sid) } };
      } else if (mode === 'settings') {
        var sec = global.ServersPage && global.ServersPage.settingsSection;
        target = (global.Router && typeof global.Router.settings === 'function')
          ? global.Router.settings(sec)
          : { name: 'settings', params: sec ? { section: sec } : {} };
      } else {
        return false;
      }
      if (global.Router && typeof global.Router.go === 'function') {
        global.Router.go(target);
      }
      return true;
    },

    renderNavDockSlot: function (containerEl, options) {
      if (!containerEl || !containerEl.ownerDocument) return null;
      var doc = containerEl.ownerDocument;
      var opts = options && typeof options === 'object' ? options : {};
      var variant = opts.variant === 'rail' ? 'rail' : 'wing';
      var route = (global.Store && typeof global.Store.getState === 'function' ? global.Store.getState().route : null)
        || (global.Router && typeof global.Router.current === 'function' ? global.Router.current() : {});
      var activeMode = this.mode(route);
      var homeRoute = global.Router && typeof global.Router.serialize === 'function'
        ? global.Router.serialize({ name: 'terminal', params: { serverId: this.terminalHomeServerId(route) } })
        : '#/terminal/local';
      var items = [
        { key: 'terminal', label: '终端', icon: 'terminal', route: homeRoute },
        { key: 'ssh', label: 'SSH 管理', icon: 'server', route: '#/ssh' },
        { key: 'status', label: '状态', icon: 'gauge', route: '#/servers' },
        { key: 'settings', label: '设置', icon: 'settings', route: '#/settings' },
      ];
      var nav = doc.createElement('nav');
      nav.className = variant === 'rail' ? 'edge-rail-nav' : 'wing-nav-dock glass-rim';
      nav.setAttribute('aria-label', '全局工作台导航');
      var self = this;
      items.forEach(function (item) {
        var btn = doc.createElement('button');
        btn.type = 'button';
        var isActive = item.key === activeMode;
        btn.className = (variant === 'rail' ? 'edge-rail-nav-btn' : 'wing-nav-btn') + (isActive ? ' is-active active' : '');
        btn.setAttribute('data-app-mode', item.key);
        btn.setAttribute('data-route', item.route);
        if (item.key === 'terminal') btn.setAttribute('data-terminal-home', '');
        btn.setAttribute('aria-label', item.label);
        btn.setAttribute('aria-current', isActive ? 'page' : 'false');
        btn.title = item.label;
        btn.innerHTML = self.icon(item.icon);
        btn.addEventListener('click', function (event) {
          if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
          if (event && typeof event.preventDefault === 'function') event.preventDefault();
          self.setAppMode(item.key);
        });
        nav.appendChild(btn);
      });
      if (typeof containerEl.replaceChildren === 'function') {
        containerEl.replaceChildren(nav);
      } else {
        containerEl.innerHTML = '';
        containerEl.appendChild(nav);
      }
      return nav;
    },

    syncNonTerminalResponsive: function (routeArg) {
      var appEl = global.document && global.document.querySelector('.ms-app');
      if (!appEl) return false;
      var route = routeArg || (global.Store && typeof global.Store.getState === 'function' ? (global.Store.getState().route || {}) : {});
      var mode = this.mode(route);
      if (mobileLayout() || mode === 'terminal') {
        appEl.classList.remove('is-narrow-non-terminal');
        return false;
      }
      var mainEl = global.document.querySelector('.ms-main');
      var dockEl = global.document.querySelector('.fp-dock:not([hidden])');
      var dockW = dockEl && dockEl.getBoundingClientRect ? Math.max(0, Number(dockEl.getBoundingClientRect().width) || 0) : 0;
      var measuredMain = mainEl && mainEl.getBoundingClientRect ? Math.max(0, Number(mainEl.getBoundingClientRect().width) || 0) : 0;
      var currentlyNarrow = appEl.classList.contains('is-narrow-non-terminal');
      var effectiveMain;
      if (measuredMain > 0) {
        effectiveMain = currentlyNarrow ? (measuredMain - 204 - dockW) : (measuredMain - dockW);
      } else {
        var vw = Number(global.innerWidth || 0);
        effectiveMain = vw > 0 ? (vw - 204 - dockW) : 1024;
      }
      var isNarrow = effectiveMain < 720;
      appEl.classList.toggle('is-narrow-non-terminal', isNarrow);
      this._renderNonTerminalSubbar(route, mode, isNarrow);
      return isNarrow;
    },

    _renderNonTerminalSubbar: function (route, mode, isNarrow) {
      var view = el('ms-view');
      if (!view) return;
      var existing = view.querySelector(':scope > .ms-nonterminal-subbar');
      if (!isNarrow || mode === 'terminal') {
        if (existing) existing.remove();
        return;
      }
      var subHtml = '';
      if (mode === 'status') {
        var selectedId = this.statusServerId(route);
        var section = (route && route.params && route.params.section) || this.defaultStatusSection(selectedId);
        var self = this;
        var hostChips = this.servers().map(function (srv) {
          var st = tone(self.health(srv.id).state);
          var r = { name: 'server', params: { serverId: srv.id, section: self.resolveStatusSection(srv.id, section) } };
          return '<button type="button" class="ms-subbar-chip' + (srv.id === selectedId ? ' is-active' : '') + '"'
            + ' data-route="' + esc(global.Router.serialize(r)) + '">'
            + '<span class="dot ' + st.dot + '"></span>'
            + '<span>' + esc(srv.name || srv.id) + '</span></button>';
        }).join('');
        subHtml = '<div class="ms-nonterminal-hosts">' + hostChips + '</div>';
      }
      if (!existing) {
        existing = global.document.createElement('div');
        existing.className = 'ms-nonterminal-subbar';
        view.insertBefore(existing, view.firstChild);
      }
      var homeRoute = global.Router && typeof global.Router.serialize === 'function'
        ? global.Router.serialize({ name: 'terminal', params: { serverId: this.terminalHomeServerId(route) } })
        : '#/terminal/local';
      var navItems = [
        ['terminal', '终端', 'terminal', homeRoute],
        ['ssh', 'SSH', 'server', '#/ssh'],
        ['status', '状态', 'gauge', '#/servers'],
        ['settings', '设置', 'settings', '#/settings'],
      ];
      var navHtml = '<nav class="ms-nonterminal-nav" aria-label="快捷导航">' + navItems.map(function (item) {
        var active = item[0] === mode;
        return '<button type="button" class="ms-subbar-mode-btn' + (active ? ' is-active' : '') + '"'
          + ' data-app-mode="' + item[0] + '" data-route="' + esc(item[3]) + '"'
          + (item[0] === 'terminal' ? ' data-terminal-home' : '')
          + ' aria-current="' + (active ? 'page' : 'false') + '">'
          + AppShell.icon(item[2]) + '<span>' + esc(item[1]) + '</span></button>';
      }).join('') + '</nav>';
      var nextHtml = navHtml + subHtml;
      if (existing._lastHtml !== nextHtml) {
        existing._lastHtml = nextHtml;
        existing.innerHTML = nextHtml;
      }
    },

    _ensureNonTerminalObserver: function () {
      var mainEl = global.document && global.document.querySelector('.ms-main');
      if (!mainEl || typeof global.ResizeObserver !== 'function') return;
      if (this._nonTerminalObservedMain === mainEl && this._nonTerminalResizeObserver) return;
      if (this._nonTerminalResizeObserver) this._nonTerminalResizeObserver.disconnect();
      var self = this;
      this._nonTerminalObservedMain = mainEl;
      this._nonTerminalResizeObserver = new global.ResizeObserver(function () {
        self.syncNonTerminalResponsive();
      });
      this._nonTerminalResizeObserver.observe(mainEl);
    },

    applyUiPrefs: function () {
      var ui = global.Store.getState().ui;
      this._loadWorktreePrefs();
      this.setSidebarWidth(ui.sidebarWidth);
      this.setSidebarCollapsed(ui.sidebarCollapsed);
      this.syncResponsiveSidebar();
      this.syncNonTerminalResponsive();
      this._ensureNonTerminalObserver();
      this._syncShortcutHints();
      this._ensureMobileOverlayRegistration();
    },
  };

  // Native hit-test regions let AppKit drag blank chrome without stealing web controls.
  var nativeHandlers = global.webkit && global.webkit.messageHandlers;
  // tmuxPanelAction: a native app from before the rename.
  var nativeActions = nativeHandlers && (nativeHandlers.anymuxAction || nativeHandlers.tmuxPanelAction);
  var chrome = global.document.querySelector('.workspace-chrome');
  if (chrome) {
    chrome.addEventListener('mousedown', function (event) {
      if (event.target.closest('.sidebar-toggle, .top-actions button, .workspace-notification, .needs-you-pill, .topbar-perf-chip, .topbar-quota-chip')) {
        event.preventDefault();
      }
    });
  }
  var requestTitlebarSync = null;
  if (nativeActions && chrome) {
    var pendingTitlebar = false;
    var lastTitlebar = null;
    var syncTitlebar = function () {
      if (pendingTitlebar) return;
      pendingTitlebar = true;
      global.requestAnimationFrame(function () {
        pendingTitlebar = false;
        if (!global.document || !chrome.isConnected) return;
        var rect = chrome.getBoundingClientRect();
        var controls = Array.from(chrome.querySelectorAll('button,a,input,select,textarea,summary,[role="button"],[contenteditable="true"]'));
        var dockControls = Array.from(global.document.querySelectorAll('.fp-dock:not(.fp-side-maximized) .fp-dock-tabs button, .fp-dock:not(.fp-side-maximized) .fp-dock-tabs [role="tab"], .fp-dock:not(.fp-side-maximized) .fp-side-resizer'));
        if (dockControls.length) controls = controls.concat(dockControls);
        var covered = global.document.querySelector('.fp-overlay:not(.fp-side):not(.fp-restoring),.fp-side-maximized,.fp-mermaid-dialog,.fp-svg-dialog,.fp-colfilter-pop,.fp-menu,.pane-git-popover,.perf-popover:not([hidden]),.quota-popover:not([hidden]),.fp-share-overlay,.cmd-palette-overlay,.modal-overlay,.ms-modal-backdrop:not([hidden]),.notification-panel,#ms-server-popover:not([hidden]),#ms-rail-radar-popover:not([hidden]),#ms-agent-hover-card:not([hidden]),#ms-sidebar-context-menu:not([hidden]),.seam-context-menu:not([hidden]),#ms-window-matrix:not([hidden]),.seam-batch-bar:not([hidden]),.seam-rail-drawer.is-open,.rail-drawer.is-open,.tag-pop:not([hidden]),#lp-view-popover:not([hidden]),.am-roster-popover:not([hidden]),.blk-picker-overlay:not([hidden]),.blk-dialog-overlay:not([hidden]),.git-tool-menu,.git-branch-menu,.git-wt-menu,.git-ref-menu:not([hidden]),dialog[open]');
        var height = covered ? 0 : rect.height;
        var exclusions = [];
        if (height > 0) {
          var rectTop = Number(rect.top) || 0;
          var rectBottom = rectTop + height;
          controls.forEach(function (control) {
            var closedDetails = control.closest && control.closest('details:not([open])');
            if (closedDetails) {
              var parentSummary = control.closest('summary');
              if (!parentSummary || parentSummary.parentElement !== closedDetails) return;
            }
            var r = control.getBoundingClientRect();
            if (!(r.width > 0 && r.height > 0)) return;
            var rTop = Number(r.top) || 0;
            var rBottom = rTop + r.height;
            if (rBottom <= rectTop || rTop >= rectBottom) return;
            var clippedTop = Math.max(rectTop, rTop);
            var clippedBottom = Math.min(rectBottom, rBottom);
            exclusions.push({
              x: r.left,
              y: clippedTop - rectTop,
              width: r.width,
              height: clippedBottom - clippedTop,
            });
          });
        }
        var payload = {
          action: 'titlebarDragRegions', height: height, viewportWidth: global.innerWidth,
          exclusions: exclusions,
        };
        var serialized = JSON.stringify(payload);
        if (serialized !== lastTitlebar) {
          lastTitlebar = serialized;
          nativeActions.postMessage(payload);
        }
      });
    };
    requestTitlebarSync = syncTitlebar;
    var OVERLAY_MUTATION_SELECTOR = '.fp-overlay,.fp-side-maximized,.fp-mermaid-dialog,.fp-svg-dialog,.fp-colfilter-pop,.fp-menu,.pane-git-popover,.perf-popover,.quota-popover,.fp-share-overlay,.cmd-palette-overlay,.modal-overlay,.ms-modal-backdrop,.notification-panel,#ms-server-popover,#ms-rail-radar-popover,#ms-agent-hover-card,#ms-sidebar-context-menu,.seam-context-menu,#ms-window-matrix,.seam-batch-bar,.seam-rail-drawer,.rail-drawer,.tag-pop,#lp-view-popover,.am-roster-popover,.blk-picker-overlay,.blk-dialog-overlay,.git-tool-menu,.git-branch-menu,.git-wt-menu,.git-ref-menu,dialog';
    var observedOverlays = typeof global.WeakSet === 'function' ? new global.WeakSet() : null;
    var overlayAttrObserver = new global.MutationObserver(syncTitlebar);
    var watchOverlayNode = function (node) {
      if (!node || node.nodeType !== 1 || !node.matches || !node.matches(OVERLAY_MUTATION_SELECTOR)) return false;
      if (observedOverlays) {
        if (observedOverlays.has(node)) return true;
        observedOverlays.add(node);
      }
      overlayAttrObserver.observe(node, { attributes: true, attributeFilter: ['class', 'hidden', 'open'] });
      return true;
    };
    var observedDock = null;
    var observedDockTabs = null;
    var dockObserver = new global.MutationObserver(syncTitlebar);
    var syncDockObserver = function () {
      var dock = global.document ? global.document.querySelector('.fp-dock') : null;
      var tabs = dock ? dock.querySelector('.fp-dock-tabs') : null;
      if (dock === observedDock && tabs === observedDockTabs) return;
      dockObserver.disconnect();
      observedDock = dock;
      observedDockTabs = tabs;
      if (dock) {
        dockObserver.observe(dock, { childList: true, attributes: true, attributeFilter: ['class', 'hidden'] });
      }
      if (tabs) {
        dockObserver.observe(tabs, { childList: true, subtree: true, attributes: true });
      }
    };
    new global.MutationObserver(syncTitlebar).observe(chrome, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'hidden', 'style', 'open', 'aria-modal', 'aria-pressed'],
    });
    if (global.document && global.document.body) {
      Array.prototype.forEach.call(global.document.body.children || [], watchOverlayNode);
      new global.MutationObserver(function (mutations) {
        var relevant = false;
        for (var i = 0; i < mutations.length; i += 1) {
          var m = mutations[i];
          for (var a = 0; m.addedNodes && a < m.addedNodes.length; a += 1) {
            var an = m.addedNodes[a];
            if (an && an.nodeType === 1) {
              if (watchOverlayNode(an) || (an.matches && an.matches('.fp-dock'))) relevant = true;
            }
          }
          for (var r = 0; m.removedNodes && r < m.removedNodes.length; r += 1) {
            var rn = m.removedNodes[r];
            if (rn && rn.nodeType === 1 && rn.matches && (rn.matches(OVERLAY_MUTATION_SELECTOR) || rn.matches('.fp-dock'))) {
              relevant = true;
            }
          }
        }
        syncDockObserver();
        if (relevant) syncTitlebar();
      }).observe(global.document.body, { childList: true });
    }
    syncDockObserver();
    if (global.ResizeObserver) new global.ResizeObserver(syncTitlebar).observe(chrome);
    global.addEventListener('resize', syncTitlebar);
    global.addEventListener('anymux-dock-layout', function () {
      syncDockObserver();
      syncTitlebar();
    });
    syncTitlebar();
  }

  global.document.addEventListener('anymux-native-fullscreen', function (event) {
    var active = Boolean(event && event.detail && event.detail.active);
    global.document.documentElement.classList.toggle('tmux-native-fullscreen', active);
    if (requestTitlebarSync) requestTitlebarSync();
  });

  global.addEventListener('resize', function () {
    var wasMobile = AppShell._wasMobileLayout;
    var isMobile = mobileLayout();
    AppShell._wasMobileLayout = isMobile;
    AppShell.syncResponsiveSidebar();
    AppShell.syncNonTerminalResponsive();
    if (AppShell._lastTerminalHeaderCtx) {
      AppShell.renderTopWorkingSet(AppShell._lastTerminalHeaderCtx.serverId, AppShell._lastTerminalHeaderCtx.params);
    }
    if (isMobile && wasMobile === false && global.Store && typeof global.Store.getState === 'function') {
      AppShell._renderMobile(global.Store.getState().route || {});
    }
  });

  global.addEventListener('storage', function (event) {
    if (!event || !event.key || event.key === AppShell.RECENT_KEY) {
      AppShell._recentCache = null;
    }
    if (!event || !event.key || event.key === AppShell.WINDOW_META_KEY) {
      AppShell._windowMetaStore = null;
      if (AppShell._lastTerminalHeaderCtx) {
        AppShell.renderTopWorkingSet(AppShell._lastTerminalHeaderCtx.serverId, AppShell._lastTerminalHeaderCtx.params);
      }
      if (AppShell._matrixOpen) AppShell.renderWindowMatrix();
    }
  });

  global.document.addEventListener('click', function (event) {
    var target = event.target && event.target.closest;
    if (!target) return;
    var matrixToggleBtn = event.target.closest('[data-action="toggle-window-matrix"]');
    if (matrixToggleBtn) {
      event.preventDefault();
      AppShell.toggleWindowMatrix();
      return;
    }
    var quickNewBtn = event.target.closest('[data-action="matrix-quick-new-window"]');
    if (quickNewBtn) {
      event.preventDefault();
      AppShell._quickCreateUncatWindow(AppShell.activeServerId());
      return;
    }
    var matrixOverlay = el('ms-window-matrix');
    if (matrixOverlay && !matrixOverlay.hidden && matrixOverlay.contains(event.target)) {
      if (event.target === matrixOverlay) {
        AppShell.closeWindowMatrix({ restoreFocus: true });
        return;
      }
      var closeAct = event.target.closest('[data-matrix-action="close"]');
      if (closeAct) {
        event.preventDefault();
        AppShell.closeWindowMatrix({ restoreFocus: true });
        return;
      }
      var createAct = event.target.closest('[data-matrix-action="create-window"]');
      if (createAct) {
        event.preventDefault();
        AppShell._quickCreateUncatWindow(AppShell.activeServerId());
        return;
      }
      var cancelEdit = event.target.closest('[data-matrix-action="cancel-edit"]');
      if (cancelEdit) {
        event.preventDefault();
        AppShell._matrixState.editingWinId = null;
        AppShell.renderWindowMatrix();
        return;
      }
      var catFilter = event.target.closest('[data-matrix-filter-cat]');
      if (catFilter) {
        event.preventDefault();
        AppShell._matrixState.category = catFilter.getAttribute('data-matrix-filter-cat') || 'all';
        AppShell.renderWindowMatrix();
        return;
      }
      var tagFilter = event.target.closest('[data-matrix-filter-tag]');
      if (tagFilter) {
        event.preventDefault();
        var tv = tagFilter.getAttribute('data-matrix-filter-tag') || '';
        AppShell._matrixState.tag = AppShell._matrixState.tag === tv ? '' : tv;
        AppShell.renderWindowMatrix();
        return;
      }
      var dirFilter = event.target.closest('[data-matrix-filter-dir]');
      if (dirFilter) {
        event.preventDefault();
        var dv = dirFilter.getAttribute('data-matrix-filter-dir') || '';
        AppShell._matrixState.dir = AppShell._matrixState.dir === dv ? '' : dv;
        AppShell.renderWindowMatrix();
        return;
      }
      var pinBtn = event.target.closest('[data-matrix-pin]');
      if (pinBtn) {
        event.preventDefault();
        var pWid = pinBtn.getAttribute('data-matrix-pin');
        var pSid = AppShell.activeServerId();
        var curMeta = AppShell.getWindowMeta(pSid, pWid);
        AppShell.setWindowMeta(pSid, pWid, { pinned: !curMeta.pinned });
        return;
      }
      var editBtn = event.target.closest('[data-matrix-edit]');
      if (editBtn) {
        event.preventDefault();
        var eWid = editBtn.getAttribute('data-matrix-edit');
        AppShell._matrixState.editingWinId = AppShell._matrixState.editingWinId === eWid ? null : eWid;
        AppShell.renderWindowMatrix();
        return;
      }
      var jumpBtn = event.target.closest('[data-matrix-jump]');
      if (jumpBtn) {
        AppShell.closeWindowMatrix({ restoreFocus: false });
        return;
      }
    }
    var wtBtn = event.target.closest('[data-action="toggle-worktree-grouping"]');
    if (wtBtn) {
      event.preventDefault();
      AppShell.setWorktreeGrouping(!AppShell._worktreeGrouping);
      return;
    }
    var liveToggle = event.target.closest('[data-action="toggle-live-strip"]');
    if (liveToggle) {
      event.preventDefault();
      AppShell._liveStripCollapsed = !AppShell._liveStripCollapsed;
      if (typeof AppShell.render === 'function' && global.Router && typeof global.Router.current === 'function') {
        AppShell.render(global.Router.current());
      }
      return;
    }
    var liveMore = event.target.closest('[data-action="toggle-live-strip-all"]');
    if (liveMore) {
      event.preventDefault();
      AppShell._liveStripShowAll = !AppShell._liveStripShowAll;
      if (typeof AppShell.render === 'function' && global.Router && typeof global.Router.current === 'function') {
        AppShell.render(global.Router.current());
      }
      return;
    }
    var wtGroupToggle = event.target.closest('[data-worktree-toggle]');
    if (wtGroupToggle) {
      event.preventDefault();
      var wtKey = wtGroupToggle.getAttribute('data-worktree-toggle');
      if (wtKey) AppShell.toggleWorktreeGroup(wtKey);
      return;
    }
    var winToggle = event.target.closest('[data-window-toggle]');
    if (winToggle) {
      event.preventDefault();
      var winId = winToggle.getAttribute('data-window-toggle');
      var sid = winToggle.getAttribute('data-server-id') || AppShell.activeServerId();
      var isWinActive = winToggle.getAttribute('data-window-active') === '1';
      var stageMode = AppShell._resolveWindowStageMode(sid, winId, isWinActive);
      if (winId && global.Store && typeof global.Store.toggleWindowExpanded === 'function') {
        global.Store.toggleWindowExpanded(sid, winId, { active: isWinActive, stageMode: stageMode });
        if (typeof AppShell.render === 'function') {
          AppShell.render();
        }
      }
    }
  });

  // Sidebar hover rich preview card delegation (desktop fine pointer only)
  global.document.addEventListener('mouseover', function (event) {
    if (!AppShell._isFinePointerDesktop()) return;
    var resolved = AppShell._resolveHoverAnchor(event.target);
    if (!resolved) return;
    if (event.relatedTarget && resolved.anchor.contains(event.relatedTarget)) return;
    AppShell._cancelHoverCardClose();
    var card = el('ms-agent-hover-card');
    var alreadyOpen = Boolean(card && !card.hidden);
    if (alreadyOpen && AppShell._hoverCardTarget && AppShell._hoverCardTarget.anchor === resolved.anchor) {
      return;
    }
    AppShell._cancelHoverCardOpen();
    var delay = alreadyOpen ? 80 : AppShell.HOVER_CARD_OPEN_MS;
    AppShell._hoverCardOpenTimer = global.setTimeout(function () {
      AppShell._hoverCardOpenTimer = null;
      if (!resolved.anchor.isConnected || !AppShell._isFinePointerDesktop()) return;
      AppShell.showAgentHoverCard(resolved.anchor, resolved.target);
    }, delay);
  });

  global.document.addEventListener('mouseout', function (event) {
    var resolved = AppShell._resolveHoverAnchor(event.target);
    if (!resolved) return;
    var next = event.relatedTarget;
    if (next && resolved.anchor.contains(next)) return;
    var card = el('ms-agent-hover-card');
    if (next && card && card.contains(next)) {
      AppShell._cancelHoverCardClose();
      return;
    }
    AppShell._cancelHoverCardOpen();
    if (AppShell._hoverCardTarget && AppShell._hoverCardTarget.anchor === resolved.anchor) {
      AppShell._scheduleHoverCardClose();
    }
  });

  global.document.addEventListener('scroll', function (event) {
    var card = el('ms-agent-hover-card');
    if (!card || card.hidden) return;
    if (event.target && card.contains && card.contains(event.target)) return;
    AppShell.hideAgentHoverCard();
  }, true);

  global.document.addEventListener('pointerdown', function (event) {
    var card = el('ms-agent-hover-card');
    if (!card || card.hidden) return;
    if (event.target && card.contains(event.target)) return;
    AppShell.hideAgentHoverCard();
  }, true);

  global.document.addEventListener('click', function (event) {
    var card = el('ms-agent-hover-card');
    if (!card || card.hidden) return;
    if (event.target && card.contains(event.target)) return;
    var anchor = AppShell._hoverCardTarget && AppShell._hoverCardTarget.anchor;
    if (anchor && event.target && anchor.contains && anchor.contains(event.target)) return;
    AppShell.hideAgentHoverCard();
  }, true);

  global.document.addEventListener('input', function (event) {
    var search = event.target && event.target.id === 'ms-matrix-search' ? event.target : null;
    if (!search || !AppShell._matrixOpen) return;
    AppShell._matrixState.query = search.value || '';
    AppShell.renderWindowMatrix();
  });

  global.document.addEventListener('submit', function (event) {
    var form = event.target && event.target.closest ? event.target.closest('[data-matrix-edit-form]') : null;
    if (!form) return;
    event.preventDefault();
    var wid = form.getAttribute('data-matrix-edit-form');
    var catInput = form.querySelector('[data-matrix-cat-input]');
    var tagsInput = form.querySelector('[data-matrix-tags-input]');
    AppShell._matrixState.editingWinId = null;
    AppShell.setWindowMeta(AppShell.activeServerId(), wid, {
      category: catInput ? catInput.value : '',
      tags: tagsInput ? tagsInput.value : '',
    });
  });

  global.document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    if (AppShell.isWindowMatrixOpen()) {
      event.preventDefault();
      AppShell.closeWindowMatrix({ restoreFocus: true });
      return;
    }
    var card = el('ms-agent-hover-card');
    if (!card || card.hidden) return;
    AppShell.hideAgentHoverCard();
  });

  global.addEventListener('hashchange', function () {
    AppShell.hideAgentHoverCard();
    AppShell.closeWindowMatrix({ restoreFocus: false });
  });

  global.addEventListener('notifications-changed', function () {
    if (AppShell._lastTerminalHeaderCtx) {
      AppShell.renderTopWorkingSet(AppShell._lastTerminalHeaderCtx.serverId, AppShell._lastTerminalHeaderCtx.params);
    }
    if (AppShell._matrixOpen) AppShell.renderWindowMatrix();
  });

  global.addEventListener('agent-status-changed', function () {
    if (AppShell._lastTerminalHeaderCtx) {
      AppShell.renderTopWorkingSet(AppShell._lastTerminalHeaderCtx.serverId, AppShell._lastTerminalHeaderCtx.params);
    }
    if (AppShell._matrixOpen) AppShell.renderWindowMatrix();
    var radarPop = el('ms-rail-radar-popover');
    if (radarPop && !radarPop.hidden && AppShell._radarPopoverTarget) {
      var rt = AppShell._radarPopoverTarget;
      if (rt.anchor && rt.anchor.isConnected) {
        AppShell.showRailRadarPopover(rt.anchor, rt.serverId, rt.sessionId, rt.windowId);
      } else {
        AppShell.hideRailRadarPopover();
      }
    }
    var card = el('ms-agent-hover-card');
    if (!card || card.hidden || !AppShell._hoverCardTarget || AppShell._hoverCardPinnedInput) return;
    var t = AppShell._hoverCardTarget;
    if (!t.anchor || !t.anchor.isConnected) {
      AppShell.hideAgentHoverCard();
      return;
    }
    if (!AppShell.showAgentHoverCard(t.anchor, t)) {
      AppShell.hideAgentHoverCard();
    }
  });

  AppShell._loadWorktreePrefs();
  AppShell._syncShortcutHints();

  global.AppShell = AppShell;
})(typeof window !== 'undefined' ? window : globalThis);
