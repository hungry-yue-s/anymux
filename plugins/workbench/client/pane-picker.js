/**
 * Unified pane-type picker modal / bottom sheet for creating or switching panes.
 */

export const PANE_PICKER_KINDS = Object.freeze([
  { kind: 'terminal', label: '终端', desc: '新建 Shell 窗格', paramType: null },
  { kind: 'browser', label: '网页预览', desc: '内嵌网页与本地开发服务', paramType: 'url', placeholder: 'https://localhost:3000 或端口号' },
  { kind: 'doc', label: '文档 / 目录', desc: '浏览目录树、源码与 Markdown', paramType: 'path', placeholder: '文件路径或目录（默认 .）' },
  { kind: 'diff', label: 'Git 变更', desc: '差异、提交历史与工作区状态', paramType: 'git', placeholder: '仓库路径（默认当前目录）' },
  { kind: 'ports', label: '端口服务', desc: '扫描监听端口并一键网页分窗', paramType: null },
  { kind: 'worktrees', label: '工作树', desc: '管理多分支 Worktree 并打开终端/Git', paramType: null },
  { kind: 'sessions', label: '会话归档', desc: '搜索与恢复历史 AI/终端会话', paramType: null },
  { kind: 'automations', label: '自动化任务', desc: '查看并立即触发定时任务', paramType: null },
]);

export const MOBILE_PANE_PICKER_KINDS = Object.freeze(['terminal', 'doc', 'diff', 'browser']);

const KIND_ICONS = Object.freeze({
  terminal: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 8 4 4-4 4M13 16h5"/></svg>',
  browser: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
  doc: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3v5h5M8 13h8M8 17h5"/></svg>',
  diff: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="2.2"/><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="8" r="2.2"/><path d="M6 8.2v7.6M18 10.2c0 3.6-4.8 3.2-9.8 5.6"/></svg>',
  ports: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v5M7 7h10v3a5 5 0 0 1-10 0V7ZM12 15v7"/></svg>',
  worktrees: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3v12M18 9v12M6 9a4 4 0 0 0 4 4h4a4 4 0 0 1 4 4"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/></svg>',
  sessions: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  automations: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z"/></svg>',
});

const KIND_ANYMUX_ICON = Object.freeze({
  terminal: 'terminal',
  browser: 'globe',
  doc: 'file-text',
  diff: 'git-branch',
  worktrees: 'git-branch',
  sessions: 'clock',
  automations: 'activity',
});

function kindIconSvg(global, kind) {
  const mapped = KIND_ANYMUX_ICON[kind];
  if (mapped && global?.AnymuxIcons && typeof global.AnymuxIcons.svg === 'function'
    && (!global.AnymuxIcons.has || global.AnymuxIcons.has(mapped))) {
    return global.AnymuxIcons.svg(mapped, { size: 18 });
  }
  return KIND_ICONS[kind] || KIND_ICONS.terminal;
}

const DOCK_KIND_BADGES = Object.freeze({
  doc: '文档',
  diff: 'Git',
  browser: '网页',
});

const activeClosers = new WeakMap();

function nodeUrl(serverId, path) {
  if (!serverId || serverId === 'local') return path;
  return '/api/nodes/' + encodeURIComponent(serverId) + path;
}

function isMobileViewport(global) {
  if (global?.MobileUI?.isMobile?.()) return true;
  return Number(global?.innerWidth || 1280) < 768;
}

function normalizeBrowserPayload(raw) {
  const value = String(raw || '').trim();
  if (!value) return {};
  const portOnly = /^:?(\d{1,5})(?:([/?#].*))?$/.exec(value);
  if (portOnly) {
    const port = Number(portOnly[1]);
    if (port >= 1 && port <= 65535) {
      return { url: `http://localhost:${port}${portOnly[2] || ''}` };
    }
  }
  if (/^(localhost|127\.|0\.0\.0\.0|\[::1\])(?::\d{1,5})?(?:[/?#].*)?$/i.test(value)) {
    return { url: `http://${value}` };
  }
  return { url: value };
}

function getFocusableElements(container) {
  return Array.from(
    container.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'),
  ).filter((node) => !node.hidden && !node.closest('[hidden]'));
}

function collectKnownPorts(global, serverId, apiData) {
  const ports = new Map();
  const statusSessions = global?.__anymuxStatus?.sessions || [];
  for (const session of statusSessions) {
    for (const win of session?.windowDetails || []) {
      for (const pane of win?.panes || []) {
        for (const port of pane?.ports || []) {
          if (port) ports.set(Number(port), { port: Number(port), label: pane.command || '' });
        }
      }
    }
  }
  if (apiData?.byPane) {
    for (const paneInfo of Object.values(apiData.byPane)) {
      for (const port of paneInfo?.ports || []) {
        if (port) ports.set(Number(port), { port: Number(port), label: paneInfo.command || ports.get(Number(port))?.label || '' });
      }
    }
  }
  if (Array.isArray(apiData?.ports)) {
    for (const entry of apiData.ports) {
      const p = typeof entry === 'number' ? entry : Number(entry?.port);
      if (p) ports.set(p, { port: p, label: entry?.command || ports.get(p)?.label || '' });
    }
  }
  const ownPort = serverId === 'local' ? Number(global?.location?.port) : 0;
  return [...ports.values()]
    .filter((item) => item.port > 0 && (!ownPort || item.port !== ownPort))
    .sort((a, b) => a.port - b.port)
    .slice(0, 8);
}

export function openPanePicker(global = globalThis, options = {}) {
  const doc = global?.document;
  if (!doc?.body) return Promise.resolve(null);

  const prevClose = activeClosers.get(doc);
  if (typeof prevClose === 'function') prevClose(null);

  const mobileSheet = isMobileViewport(global);
  const visibleKinds = mobileSheet
    ? MOBILE_PANE_PICKER_KINDS.map((k) => PANE_PICKER_KINDS.find((item) => item.kind === k)).filter(Boolean)
    : PANE_PICKER_KINDS;
  const titleText = options.title || (mobileSheet ? '新建 / 打开' : '新建 / 分窗');
  const hidePlacement = Boolean(options.hidePlacement || mobileSheet);
  const allowStandalone = Boolean(options.allowStandalone);
  const validDirections = allowStandalone ? ['horizontal', 'vertical', 'standalone'] : ['horizontal', 'vertical'];
  let currentDirection = validDirections.includes(options.defaultDirection) ? options.defaultDirection : 'horizontal';
  let currentKind = visibleKinds.some((item) => item.kind === options.defaultKind) ? options.defaultKind : 'terminal';
  const maxLabelLen = Number.isInteger(options.maxLabelLen) && options.maxLabelLen > 0 ? options.maxLabelLen : 64;
  const serverId = options.serverId || 'local';
  const paneId = options.paneId || null;
  const defaultCwd = typeof options.cwd === 'string' ? options.cwd.trim() : '';
  const dockTabs = (!mobileSheet && Array.isArray(options.dockTabs)) ? options.dockTabs.filter(Boolean) : [];
  const defaultPayload = options.defaultPayload && typeof options.defaultPayload === 'object' ? options.defaultPayload : {};

  return new Promise((resolve) => {
    let closed = false;
    let suggestionToken = 0;
    const prevFocus = doc.activeElement && typeof doc.activeElement.focus === 'function' ? doc.activeElement : null;

    const overlay = doc.createElement('div');
    overlay.className = 'modal-overlay wb-pane-picker-overlay' + (mobileSheet ? ' is-mobile-sheet' : '');

    const box = doc.createElement('div');
    box.className = 'modal-box wb-pane-picker-box';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const titleId = 'wb-pane-picker-title-' + Date.now();
    box.setAttribute('aria-labelledby', titleId);

    const head = doc.createElement('div');
    head.className = 'wb-pane-picker-head';
    const titleEl = doc.createElement('h2');
    titleEl.id = titleId;
    titleEl.className = 'wb-pane-picker-title';
    titleEl.textContent = titleText;
    head.append(titleEl);

    const placementBtns = new Map();
    if (!hidePlacement) {
      const placements = doc.createElement('div');
      placements.className = 'wb-pane-picker-placements';
      placements.setAttribute('role', 'group');
      placements.setAttribute('aria-label', '分窗方向');
      const items = [
        ['horizontal', '左右分窗'],
        ['vertical', '上下分窗'],
        ...(allowStandalone ? [['standalone', '独立窗格']] : []),
      ];
      for (const [dir, label] of items) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'wb-pane-picker-placement';
        btn.dataset.placement = dir;
        btn.textContent = label;
        btn.addEventListener('click', () => {
          currentDirection = dir;
          syncPlacementUI();
        });
        placementBtns.set(dir, btn);
        placements.append(btn);
      }
      head.append(placements);
    }
    box.append(head);

    if (dockTabs.length > 0) {
      const dockSection = doc.createElement('div');
      dockSection.className = 'wb-pane-picker-dock';
      const dockTitle = doc.createElement('div');
      dockTitle.className = 'wb-pane-picker-section-title';
      dockTitle.textContent = '从右侧栏移入';
      const dockList = doc.createElement('div');
      dockList.className = 'wb-pane-picker-dock-list';
      for (const tab of dockTabs) {
        const chip = doc.createElement('button');
        chip.type = 'button';
        chip.className = 'wb-pane-picker-chip is-dock-tab';
        if (tab.tabId != null) chip.dataset.dockTabId = String(tab.tabId);
        if (tab.kind) chip.dataset.dockKind = tab.kind;
        const badge = doc.createElement('span');
        badge.className = 'wb-pane-picker-chip-badge';
        badge.textContent = DOCK_KIND_BADGES[tab.kind] || tab.kind || '标签';
        const text = doc.createElement('span');
        text.className = 'wb-pane-picker-chip-text';
        text.textContent = tab.label || tab.payload?.path || tab.payload?.url || tab.kind;
        chip.append(badge, text);
        chip.addEventListener('click', () => {
          close({ action: 'promote-dock', dockTab: tab, direction: currentDirection });
        });
        dockList.append(chip);
      }
      dockSection.append(dockTitle, dockList);
      box.append(dockSection);
    }

    const grid = doc.createElement('div');
    grid.className = 'wb-pane-picker-grid';
    grid.setAttribute('role', 'listbox');
    grid.setAttribute('aria-label', '窗格类型');

    const cardEls = [];
    for (const spec of visibleKinds) {
      const card = doc.createElement('button');
      card.type = 'button';
      card.className = 'wb-pane-picker-card';
      card.dataset.pickerKind = spec.kind;
      card.setAttribute('role', 'option');

      const iconWrap = doc.createElement('span');
      iconWrap.className = 'wb-pane-picker-card-icon';
      iconWrap.innerHTML = kindIconSvg(global, spec.kind);

      const body = doc.createElement('span');
      body.className = 'wb-pane-picker-card-body';
      const labelEl = doc.createElement('span');
      labelEl.className = 'wb-pane-picker-card-label';
      labelEl.textContent = spec.label;
      const descEl = doc.createElement('span');
      descEl.className = 'wb-pane-picker-card-desc';
      descEl.textContent = spec.desc;
      body.append(labelEl, descEl);

      card.append(iconWrap, body);
      card.addEventListener('click', () => {
        selectKind(spec.kind, { focusInput: !mobileSheet });
      });
      card.addEventListener('dblclick', () => {
        currentKind = spec.kind;
        submit();
      });
      cardEls.push(card);
      grid.append(card);
    }
    grid.addEventListener('keydown', (event) => {
      const keys = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'];
      if (!keys.includes(event.key)) return;
      const idx = cardEls.indexOf(doc.activeElement);
      if (idx < 0) return;
      event.preventDefault();
      const step = event.key === 'ArrowRight' ? 1
        : event.key === 'ArrowLeft' ? -1
        : event.key === 'ArrowDown' ? 2
        : -2;
      const nextIdx = (idx + step + cardEls.length) % cardEls.length;
      const nextCard = cardEls[nextIdx];
      selectKind(nextCard.dataset.pickerKind, { focusInput: false });
      nextCard.focus();
    });
    box.append(grid);

    const config = doc.createElement('div');
    config.className = 'wb-pane-picker-config';

    const paramRow = doc.createElement('div');
    paramRow.className = 'wb-pane-picker-param-row';
    const paramInput = doc.createElement('input');
    paramInput.type = 'text';
    paramInput.className = 'modal-input wb-pane-picker-param';
    const suggestions = doc.createElement('div');
    suggestions.className = 'wb-pane-picker-suggestions';
    paramRow.append(paramInput, suggestions);

    const labelInput = doc.createElement('input');
    labelInput.type = 'text';
    labelInput.className = 'modal-input wb-pane-picker-label';
    labelInput.maxLength = maxLabelLen;
    labelInput.value = typeof options.defaultLabel === 'string' ? options.defaultLabel.slice(0, maxLabelLen) : '';

    config.append(paramRow, labelInput);
    box.append(config);

    const actions = doc.createElement('div');
    actions.className = 'modal-actions';
    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'modal-btn wb-pane-picker-cancel';
    cancelBtn.textContent = '取消';
    cancelBtn.addEventListener('click', () => close(null));
    const confirmBtn = doc.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'modal-btn modal-btn-primary wb-pane-picker-confirm';
    confirmBtn.textContent = hidePlacement ? '切换类型' : '创建窗格';
    confirmBtn.addEventListener('click', () => submit());
    actions.append(cancelBtn, confirmBtn);
    box.append(actions);

    overlay.append(box);

    function syncPlacementUI() {
      for (const [dir, btn] of placementBtns.entries()) {
        const active = dir === currentDirection;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
    }

    function addSuggestionChip(text, value) {
      const chip = doc.createElement('button');
      chip.type = 'button';
      chip.className = 'wb-pane-picker-chip';
      chip.textContent = text;
      chip.title = value;
      chip.addEventListener('click', () => {
        paramInput.value = value;
        paramInput.focus();
      });
      suggestions.append(chip);
    }

    async function loadSuggestions(spec, token) {
      suggestions.replaceChildren();
      if (!spec?.paramType) {
        suggestions.hidden = true;
        return;
      }
      if (spec.paramType === 'url') {
        const localPorts = collectKnownPorts(global, serverId, null);
        for (const item of localPorts) {
          const url = `http://localhost:${item.port}`;
          addSuggestionChip(item.label ? `:${item.port} · ${item.label}` : `:${item.port}`, url);
        }
        suggestions.hidden = suggestions.childElementCount === 0;
        if (typeof global.Api?.get === 'function') {
          try {
            const data = await global.Api.get(nodeUrl(serverId, '/api/ports'));
            if (closed || token !== suggestionToken) return;
            suggestions.replaceChildren();
            for (const item of collectKnownPorts(global, serverId, data)) {
              const url = `http://localhost:${item.port}`;
              addSuggestionChip(item.label ? `:${item.port} · ${item.label}` : `:${item.port}`, url);
            }
            suggestions.hidden = suggestions.childElementCount === 0;
          } catch { /* best effort */ }
        }
        return;
      }

      if (spec.paramType === 'path') {
        if (defaultCwd) addSuggestionChip('当前目录: ' + defaultCwd, defaultCwd);
        addSuggestionChip('工作区根目录 (.)', '.');
        suggestions.hidden = false;
        if (typeof global.Api?.get === 'function') {
          try {
            const qs = '?path=.' + (paneId ? '&paneId=' + encodeURIComponent(paneId) : '');
            const data = await global.Api.get(nodeUrl(serverId, '/api/files/index' + qs));
            if (closed || token !== suggestionToken) return;
            const root = typeof data?.root === 'string' ? data.root.replace(/\/$/, '') : '';
            const files = Array.isArray(data?.files) ? data.files : [];
            const docsFirst = [
              ...files.filter((f) => /\.(md|mdx|txt)$/i.test(f)),
              ...files.filter((f) => !/\.(md|mdx|txt)$/i.test(f)),
            ].slice(0, 6);
            for (const rel of docsFirst) {
              const full = root ? `${root}/${rel}` : rel;
              addSuggestionChip(rel, full);
            }
            suggestions.hidden = suggestions.childElementCount === 0;
          } catch { /* best effort */ }
        }
        return;
      }

      if (spec.paramType === 'git') {
        if (defaultCwd) addSuggestionChip(defaultCwd, defaultCwd);
        suggestions.hidden = suggestions.childElementCount === 0;
        if (typeof global.Api?.get === 'function') {
          try {
            const qs = '?path=.' + (paneId ? '&paneId=' + encodeURIComponent(paneId) : '');
            const status = await global.Api.get(nodeUrl(serverId, '/api/git/status' + qs));
            if (closed || token !== suggestionToken) return;
            if (status?.root) {
              suggestions.replaceChildren();
              addSuggestionChip('Git 仓库: ' + status.root, status.root);
              if (!paramInput.value.trim()) paramInput.value = status.root;
            }
            suggestions.hidden = suggestions.childElementCount === 0;
          } catch { /* best effort */ }
        }
      }
    }

    function selectKind(kind, { focusInput = false } = {}) {
      const spec = visibleKinds.find((item) => item.kind === kind) || visibleKinds[0];
      currentKind = spec.kind;
      for (const card of cardEls) {
        const selected = card.dataset.pickerKind === currentKind;
        card.classList.toggle('is-selected', selected);
        card.setAttribute('aria-selected', String(selected));
      }
      if (spec.paramType) {
        paramRow.hidden = false;
        paramInput.placeholder = spec.placeholder || '';
        paramInput.setAttribute('aria-label', spec.label);
        if (spec.paramType === 'url') {
          paramInput.value = typeof defaultPayload.url === 'string' ? defaultPayload.url : '';
        } else {
          paramInput.value = typeof defaultPayload.path === 'string' ? defaultPayload.path : defaultCwd;
        }
        labelInput.placeholder = mobileSheet ? '名称（可选）' : '窗格名称（可选）';
      } else {
        paramRow.hidden = true;
        paramInput.value = '';
        suggestions.replaceChildren();
        suggestions.hidden = true;
        labelInput.placeholder = spec.kind === 'terminal'
          ? '名称（可留空，回车立即创建终端）'
          : '窗格名称（可选）';
      }
      confirmBtn.textContent = hidePlacement
        ? (spec.kind === 'terminal' ? '创建终端' : (mobileSheet ? '打开' : '切换类型'))
        : '创建窗格';
      suggestionToken += 1;
      void loadSuggestions(spec, suggestionToken);
      if (focusInput) {
        const target = spec.paramType ? paramInput : labelInput;
        target.focus();
      }
    }

    function buildPayload(spec) {
      const rawParam = paramInput.value.trim();
      if (!spec.paramType) return '';
      if (spec.paramType === 'url') return normalizeBrowserPayload(rawParam);
      return { path: rawParam || defaultCwd || '.' };
    }

    function submit() {
      const spec = visibleKinds.find((item) => item.kind === currentKind) || visibleKinds[0];
      const label = labelInput.value.trim().slice(0, maxLabelLen);
      const payload = buildPayload(spec);
      close({
        kind: spec.kind,
        direction: currentDirection,
        label,
        payload,
      });
    }

    const PICKER_BACK_ID = 'wb-pane-picker';
    function close(result, closeOpts) {
      if (closed) return;
      closed = true;
      if (activeClosers.get(doc) === close) activeClosers.delete(doc);
      if (mobileSheet && global?.AnymuxBackStack && typeof global.AnymuxBackStack.remove === 'function') {
        global.AnymuxBackStack.remove(PICKER_BACK_ID, { fromPopstate: Boolean(closeOpts && closeOpts.fromPopstate) });
      }
      overlay.remove();
      if (!mobileSheet && prevFocus && prevFocus.isConnected !== false && typeof prevFocus.focus === 'function') {
        try { prevFocus.focus({ preventScroll: true }); } catch { /* ignore */ }
      }
      resolve(result);
    }

    activeClosers.set(doc, close);
    if (mobileSheet && global?.AnymuxBackStack && typeof global.AnymuxBackStack.push === 'function') {
      global.AnymuxBackStack.push({
        id: PICKER_BACK_ID,
        level: 3,
        label: titleText,
        onBack: (ctx) => close(null, { fromPopstate: Boolean(ctx && ctx.source === 'popstate') }),
      });
    }

    overlay.addEventListener('pointerdown', (event) => {
      if (event.target === overlay) close(null);
    });
    box.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(null);
        return;
      }
      if (event.key === 'Tab') {
        const focusables = getFocusableElements(box);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && (doc.activeElement === first || !box.contains(doc.activeElement))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (doc.activeElement === last || !box.contains(doc.activeElement))) {
          event.preventDefault();
          first.focus();
        }
        return;
      }
      if (event.key === 'Enter' && !event.isComposing && !event.target?.closest?.('button')) {
        event.preventDefault();
        submit();
      }
    });

    syncPlacementUI();
    selectKind(currentKind, { focusInput: false });
    doc.body.append(overlay);
    if (!mobileSheet) {
      const initialFocus = !paramRow.hidden ? paramInput : labelInput;
      initialFocus.focus();
    }
  });
}
