/**
 * Rich tile registry for multi-pane Seam workbench panes.
 * Renders interactive browser, git diff, document preview, ports, worktrees,
 * sessions, and automations inside tmux panes backed by @pane_kind and @pane_payload.
 */

export const TILE_KIND_META = Object.freeze({
  terminal: { kind: 'terminal', title: '终端', shortTitle: '终端', icon: 'terminal', dockable: false },
  browser: { kind: 'browser', title: '网页', shortTitle: '网页', icon: 'browser', dockable: true },
  doc: { kind: 'doc', title: '文件 / 目录', shortTitle: '文档', icon: 'file', dockable: true },
  diff: { kind: 'diff', title: 'Git 变更', shortTitle: 'Git', icon: 'git', dockable: true },
  ports: { kind: 'ports', title: '端口服务', shortTitle: '端口', icon: 'plug', dockable: false },
  worktrees: { kind: 'worktrees', title: '工作树', shortTitle: '工作树', icon: 'git', dockable: false },
  sessions: { kind: 'sessions', title: '会话归档', shortTitle: '会话', icon: 'history', dockable: false },
  automations: { kind: 'automations', title: '自动化任务', shortTitle: '自动化', icon: 'clock', dockable: false },
});

export function isDockableTileKind(kind) {
  return Boolean(TILE_KIND_META[kind]?.dockable);
}

export function parseTilePayload(payload) {
  if (!payload) return {};
  if (typeof payload === 'object' && !Array.isArray(payload)) return { ...payload };
  const text = String(payload).trim();
  if (!text) return {};
  if (text.startsWith('{') && text.endsWith('}')) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch { /* treat as raw scalar string */ }
  }
  if (/^https?:\/\//i.test(text)) return { url: text };
  return { path: text, raw: text };
}

export function sanitizeHttpUrl(raw, global = globalThis) {
  const value = String(raw || '').trim();
  if (!value) return null;
  if (value.startsWith('/p/')) {
    const base = global?.location?.href && global.location.href !== 'about:blank'
      ? global.location.href
      : 'http://localhost/';
    try {
      const parsed = new URL(value, base);
      return parsed.pathname.startsWith('/p/') ? value : null;
    } catch {
      return null;
    }
  }
  const portOnly = /^:?(\d{2,5})(?:([/?#].*))?$/.exec(value);
  if (portOnly) {
    const port = Number(portOnly[1]);
    if (port >= 1 && port <= 65535) {
      return `http://localhost:${port}${portOnly[2] || ''}`;
    }
  }
  if (/^(localhost|127\.|0\.0\.0\.0|\[::1\])(?::\d{1,5})?(?:[/?#].*)?$/i.test(value)) {
    return `http://${value}`;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
  } catch { /* invalid URL */ }
  return null;
}

function isSelfPanelUrl(safeUrl, global) {
  const origin = global?.location?.origin;
  if (!origin || origin === 'null') return false;
  try {
    const parsed = new URL(safeUrl, global.location.href);
    return parsed.origin === origin && !parsed.pathname.startsWith('/p/');
  } catch {
    return false;
  }
}

function isCapabilityPreviewUrl(safeUrl, global) {
  try {
    const base = global?.location?.href && global.location.href !== 'about:blank'
      ? global.location.href
      : 'http://localhost/';
    const parsed = new URL(safeUrl, base);
    const origin = global?.location?.origin;
    return parsed.pathname.startsWith('/p/') && (!origin || origin === 'null' || parsed.origin === origin);
  } catch {
    return false;
  }
}

function isNativeShell(global = globalThis) {
  const docEl = global?.document?.documentElement;
  if (docEl?.classList?.contains('tmux-native-shell')) return true;
  if (!global) return false;
  if (typeof global.__anymuxNativeTerminal === 'boolean') return true;
  if (global.__anymuxTransparency === true || global.__tmuxPanelTransparency === true) return true;
  const handlers = global.webkit?.messageHandlers;
  if (!handlers) return false;
  const names = [
    'anymuxOpenWindow', 'tmuxPanelOpenWindow',
    'anymuxOpenBrowser', 'tmuxPanelOpenBrowser',
    'anymuxAppearance', 'tmuxPanelAppearance',
    'anymuxAction', 'tmuxPanelAction',
    'anymuxNotification', 'tmuxPanelNotification',
    'anymuxClipboard', 'tmuxPanelClipboard',
    'anymuxNativeTerminal', 'anymuxLocalTerminal',
  ];
  return names.some((name) => Boolean(handlers[name]));
}

function allowsIsolatedPreviewPopups(global = globalThis) {
  return !isNativeShell(global) || global?.__anymuxIsolatedPreviewPopups === true;
}

function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = String(text);
  return node;
}

function btn(doc, label, onClick, className = '') {
  const node = el(doc, 'button', 'seam-tile-btn ' + className, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function nodeUrl(global, serverId, path) {
  if (global?.Api?.nodeUrl) return global.Api.nodeUrl(serverId, path);
  return serverId && serverId !== 'local' ? '/n/' + encodeURIComponent(serverId) + path : path;
}

async function apiGet(global, serverId, path) {
  const url = nodeUrl(global, serverId, path);
  if (global?.Api?.get) return global.Api.get(url);
  const res = await global.fetch(url, { headers: global.Auth?.headers?.() || {} });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const json = await res.json();
  return json?.data ?? json;
}

async function apiPost(global, serverId, path, body) {
  const url = nodeUrl(global, serverId, path);
  if (global?.Api?.post) return global.Api.post(url, body);
  const res = await global.fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(global.Auth?.headers?.() || {}) },
    body: JSON.stringify(body || {}),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const json = await res.json();
  return json?.data ?? json;
}

function browserTileParams(ctx) {
  const data = ctx.payloadData || {};
  return {
    ...(data.url ? { url: data.url } : {}),
    ...(data.viewport ? { viewport: data.viewport } : {}),
    ...(ctx.paneId ? { paneId: ctx.paneId } : {}),
  };
}

function createBrowserTile(host, ctx) {
  const doc = ctx.global.document;
  let disposed = false;
  const mountEmbedded = ctx.global.BlockHost?.mountEmbedded;
  const hasBrowserBlock = ctx.global.BlockHost?.has?.('browser') === true;
  if (typeof mountEmbedded === 'function' && hasBrowserBlock) {
    const embeddedHost = el(doc, 'div', 'seam-tile seam-tile-browser blk-frame blk-mode-tile');
    const initialParams = browserTileParams(ctx);
    let lastSig = JSON.stringify({ url: initialParams.url || '', viewport: initialParams.viewport || '' });
    const embedded = mountEmbedded('browser', embeddedHost, {
      serverId: ctx.serverId,
      params: initialParams,
      onTitle: (title) => ctx.onTitle?.(title),
      onSubtitle: (sub) => ctx.onSubtitle?.(sub),
      onClose: () => ctx.onClose?.(),
      onParams: (nextParams = {}) => {
        const clean = {
          ...(ctx.payloadData || {}),
          ...(nextParams.url !== undefined ? { url: nextParams.url } : {}),
          ...(nextParams.viewport !== undefined ? { viewport: nextParams.viewport } : {}),
        };
        const sig = JSON.stringify({ url: clean.url || '', viewport: clean.viewport || '' });
        if (sig === lastSig) return;
        lastSig = sig;
        ctx.onUpdatePayload?.(clean);
      },
    });
    if (embedded) {
      host.replaceChildren(embeddedHost);
      return {
        update(next) {
          ctx = next;
          const nextParams = browserTileParams(next);
          const sig = JSON.stringify({ url: nextParams.url || '', viewport: nextParams.viewport || '' });
          if (sig === lastSig) return;
          lastSig = sig;
          embedded.update(nextParams);
        },
        dispose() {
          disposed = true;
          embedded.dispose();
          embeddedHost.remove();
        },
      };
    }
  }
  const wrap = el(doc, 'div', 'seam-tile seam-tile-browser');
  const bar = el(doc, 'form', 'seam-tile-bar');
  const input = el(doc, 'input', 'seam-tile-input');
  input.type = 'url';
  input.placeholder = 'https://…';
  input.setAttribute('aria-label', '网页地址');
  const goBtn = el(doc, 'button', 'seam-tile-btn is-primary', '前往');
  goBtn.type = 'submit';
  const refreshBtn = btn(doc, '刷新', () => {
    if (!currentUrl || !iframe) return;
    try {
      if (iframe.contentWindow?.location) {
        iframe.contentWindow.location.reload();
        return;
      }
    } catch { /* cross-origin iframe */ }
    const target = currentUrl;
    iframe.src = 'about:blank';
    setTimeout(() => {
      if (!disposed && iframe && currentUrl === target) iframe.src = target;
    }, 0);
  });
  const extBtn = btn(doc, '新窗口', () => {
    const safe = sanitizeHttpUrl(input.value, ctx.global);
    if (safe) ctx.global.open?.(safe, '_blank', 'noopener,noreferrer');
  });
  bar.append(input, goBtn, refreshBtn, extBtn);

  const body = el(doc, 'div', 'seam-tile-body');
  wrap.append(bar, body);
  host.replaceChildren(wrap);

  let currentUrl = '';
  let iframe = null;

  function loadUrl(raw, persist = false) {
    if (disposed) return;
    const safe = sanitizeHttpUrl(raw, ctx.global);
    input.value = raw || '';
    if (!safe) {
      iframe = null;
      const msg = raw ? '仅支持 http:// 或 https:// 地址' : '未打开网页';
      body.replaceChildren(el(doc, 'div', 'seam-tile-empty', msg));
      return;
    }
    if (isSelfPanelUrl(safe, ctx.global)) {
      iframe = null;
      body.replaceChildren(el(doc, 'div', 'seam-tile-empty', '不能在富窗格中嵌套面板自身页面'));
      return;
    }
    currentUrl = safe;
    input.value = safe;
    if (!iframe || !iframe.isConnected) {
      iframe = el(doc, 'iframe', 'seam-tile-frame');
      iframe.setAttribute('referrerpolicy', 'no-referrer');
      body.replaceChildren(iframe);
    }
    iframe.setAttribute(
      'sandbox',
      isCapabilityPreviewUrl(safe, ctx.global)
        ? (allowsIsolatedPreviewPopups(ctx.global)
          ? 'allow-scripts allow-forms allow-popups'
          : 'allow-scripts allow-forms')
        : 'allow-scripts allow-same-origin allow-forms allow-popups',
    );
    iframe.src = safe;
    if (persist) ctx.onUpdatePayload?.({ ...(ctx.payloadData || {}), url: safe });
  }

  bar.addEventListener('submit', (event) => {
    event.preventDefault();
    loadUrl(input.value, true);
  });

  loadUrl(ctx.payloadData?.url || '', false);
  return {
    update(next) {
      ctx = next;
      const nextUrl = next.payloadData?.url || '';
      if (nextUrl !== currentUrl) loadUrl(nextUrl, false);
    },
    dispose() { disposed = true; iframe = null; wrap.remove(); },
  };
}

const DIFF_PERSIST_KEYS = [
  'path',
  'paneId',
  'commit',
  'diffLayout',
  'wrapDiff',
  'graphMode',
  'logOrder',
  'excludeReleases',
  'logScope',
  'logRef',
  'historyWidth',
];

function diffTileParams(ctx) {
  const data = ctx.payloadData || {};
  const out = { path: data.path || '.' };
  for (const key of DIFF_PERSIST_KEYS) {
    if (key === 'path') continue;
    if (data[key] !== undefined && data[key] !== null) out[key] = data[key];
  }
  if (!out.paneId && ctx.paneId) out.paneId = ctx.paneId;
  return out;
}

function pickDiffPersistPayload(params = {}, base = {}) {
  const out = {};
  const merged = { ...(base || {}), ...(params || {}) };
  for (const key of DIFF_PERSIST_KEYS) {
    if (merged[key] !== undefined && merged[key] !== null) out[key] = merged[key];
  }
  if (merged.fromDock === true) out.fromDock = true;
  if (!out.path) out.path = '.';
  return out;
}

function createDiffTile(host, ctx) {
  const doc = ctx.global.document;
  let disposed = false;
  const mountEmbedded = ctx.global.BlockHost?.mountEmbedded;
  if (typeof mountEmbedded === 'function') {
    const embeddedHost = el(doc, 'div', 'seam-tile seam-tile-diff blk-frame blk-mode-tile');
    const initialParams = diffTileParams(ctx);
    let lastSig = JSON.stringify(initialParams);
    const embedded = mountEmbedded('git', embeddedHost, {
      serverId: ctx.serverId,
      params: initialParams,
      onTitle: (title) => { if (typeof ctx.onTitle === 'function') ctx.onTitle(title); },
      onSubtitle: (sub) => { if (typeof ctx.onSubtitle === 'function') ctx.onSubtitle(sub); },
      onClose: () => ctx.onClose?.(),
      onParams: (nextParams) => {
        const clean = pickDiffPersistPayload(nextParams, ctx.payloadData);
        const sig = JSON.stringify(clean);
        if (sig === lastSig) return;
        lastSig = sig;
        ctx.onUpdatePayload?.(clean);
      },
    });
    if (embedded) {
      host.replaceChildren(embeddedHost);
      return {
        update(next) {
          ctx = next;
          const nextParams = diffTileParams(next);
          const sig = JSON.stringify(nextParams);
          if (sig === lastSig) return;
          lastSig = sig;
          embedded.update(nextParams);
        },
        dispose() {
          disposed = true;
          embedded.dispose();
          embeddedHost.remove();
        },
      };
    }
  }
  const wrap = el(doc, 'div', 'seam-tile seam-tile-diff');
  const bar = el(doc, 'div', 'seam-tile-bar');
  const title = el(doc, 'span', 'seam-tile-title', 'Git 工作区变更');
  const openSidebarBtn = btn(doc, '在侧栏打开', () => {
    ctx.global.BlockHost?.open?.('git', { path: ctx.payloadData?.path || '.' });
  });
  const refreshBtn = btn(doc, '刷新', () => load());
  bar.append(title, refreshBtn, openSidebarBtn);
  const body = el(doc, 'div', 'seam-tile-body');
  wrap.append(bar, body);
  host.replaceChildren(wrap);

  async function load() {
    if (disposed) return;
    const repoPath = ctx.payloadData?.path || '';
    title.textContent = repoPath ? 'Git · ' + repoPath : 'Git 工作区变更';
    title.title = repoPath || '';
    body.replaceChildren(el(doc, 'div', 'seam-tile-empty', '正在读取 Git 状态…'));
    try {
      const qs = repoPath ? '?path=' + encodeURIComponent(repoPath) : '';
      const status = await apiGet(ctx.global, ctx.serverId, '/api/git/status' + qs);
      if (disposed) return;
      const files = Array.isArray(status?.files) ? status.files : [];
      if (!files.length) {
        body.replaceChildren(el(doc, 'div', 'seam-tile-empty', '当前工作区干净'));
        return;
      }
      const list = el(doc, 'div', 'seam-tile-list');
      for (const file of files.slice(0, 100)) {
        const row = el(doc, 'div', 'seam-tile-row');
        const badge = el(doc, 'span', 'seam-tile-badge', file.staged ? 'S' : (file.worktree || 'M'));
        const name = el(doc, 'span', 'seam-tile-name', file.path);
        row.append(badge, name);
        list.append(row);
      }
      body.replaceChildren(list);
    } catch (err) {
      if (!disposed) body.replaceChildren(el(doc, 'div', 'seam-tile-empty', '读取 Git 状态失败: ' + err.message));
    }
  }

  load();
  return {
    update(next) { ctx = next; load(); },
    dispose() { disposed = true; wrap.remove(); },
  };
}

function createDocTile(host, ctx) {
  const doc = ctx.global.document;
  let disposed = false;
  const mountEmbeddedFile = ctx.global.FilePreview?.mountEmbedded;
  if (typeof mountEmbeddedFile === 'function') {
    const wrap = el(doc, 'div', 'seam-tile seam-tile-doc');
    host.replaceChildren(wrap);
    let lastSig = JSON.stringify({
      path: ctx.payloadData?.path || '',
      fragment: ctx.payloadData?.fragment || '',
    });
    const handle = mountEmbeddedFile(wrap, {
      path: ctx.payloadData?.path || '',
      fragment: ctx.payloadData?.fragment || '',
      paneId: ctx.paneId || null,
      serverId: ctx.serverId || null,
      onTitle: (t) => ctx.onTitle?.(t),
      onSubtitle: (s) => ctx.onSubtitle?.(s),
      onNavigate: (nextState = {}) => {
        const nextPayload = {
          ...(ctx.payloadData || {}),
          path: nextState.path || '',
          ...(nextState.fragment ? { fragment: nextState.fragment } : {}),
        };
        if (!nextState.fragment) delete nextPayload.fragment;
        const sig = JSON.stringify({ path: nextPayload.path || '', fragment: nextPayload.fragment || '' });
        if (sig === lastSig) return;
        lastSig = sig;
        ctx.onUpdatePayload?.(nextPayload);
      },
    });
    if (handle) {
      return {
        update(next) {
          ctx = next;
          const nextPath = next.payloadData?.path || '';
          const nextFrag = next.payloadData?.fragment || '';
          const sig = JSON.stringify({ path: nextPath, fragment: nextFrag });
          if (sig === lastSig) return;
          lastSig = sig;
          handle.update({
            path: nextPath,
            fragment: nextFrag,
            paneId: next.paneId || null,
            serverId: next.serverId || null,
          });
        },
        dispose() {
          disposed = true;
          handle.dispose();
          wrap.remove();
        },
      };
    }
  }
  const wrap = el(doc, 'div', 'seam-tile seam-tile-doc');
  const bar = el(doc, 'div', 'seam-tile-bar');
  const title = el(doc, 'span', 'seam-tile-title', '文档预览');
  const openBtn = btn(doc, '在侧栏打开', () => {
    const filePath = ctx.payloadData?.path;
    if (filePath) ctx.global.FilePreview?.openFile?.(filePath);
  });
  const refreshBtn = btn(doc, '刷新', () => load());
  bar.append(title, refreshBtn, openBtn);
  const body = el(doc, 'div', 'seam-tile-body');
  wrap.append(bar, body);
  host.replaceChildren(wrap);

  async function load() {
    if (disposed) return;
    const filePath = ctx.payloadData?.path || '';
    title.textContent = filePath || '文档预览';
    openBtn.disabled = !filePath;
    if (!filePath) {
      body.replaceChildren(el(doc, 'div', 'seam-tile-empty', '未指定文件路径'));
      return;
    }
    if (typeof ctx.global.FilePreview?.renderInto === 'function') {
      try {
        await ctx.global.FilePreview.renderInto(body, { path: filePath, name: filePath.split('/').pop(), serverId: ctx.serverId });
        return;
      } catch { /* fall back to files/read */ }
    }
    try {
      const data = await apiGet(ctx.global, ctx.serverId, '/api/files/read?path=' + encodeURIComponent(filePath));
      if (disposed) return;
      const pre = el(doc, 'pre', 'seam-tile-pre', data?.content ?? '');
      body.replaceChildren(pre);
    } catch (err) {
      if (!disposed) body.replaceChildren(el(doc, 'div', 'seam-tile-empty', '读取文件失败: ' + err.message));
    }
  }

  load();
  return {
    update(next) { ctx = next; load(); },
    dispose() { disposed = true; wrap.remove(); },
  };
}

function collectTilePorts(global, serverId, apiData) {
  const byPort = new Map();
  const statusSessions = global?.__anymuxStatus?.sessions || [];
  for (const session of statusSessions) {
    for (const win of session.windowDetails || []) {
      for (const pane of win.panes || []) {
        for (const port of pane.ports || []) {
          if (!port) continue;
          byPort.set(port, {
            port,
            command: pane.command || '',
            window: win.name || '',
            session: session.name || '',
            address: '',
          });
        }
      }
    }
  }
  if (apiData?.byPane) {
    for (const paneInfo of Object.values(apiData.byPane)) {
      for (const port of paneInfo?.ports || []) {
        if (!port) continue;
        const prev = byPort.get(port) || { port };
        byPort.set(port, {
          port,
          command: prev.command || paneInfo.command || '',
          window: prev.window || paneInfo.windowName || '',
          session: prev.session || paneInfo.sessionName || '',
          address: prev.address || '',
        });
      }
    }
  }
  for (const listener of apiData?.listeners || []) {
    const port = listener?.port;
    if (!port) continue;
    const prev = byPort.get(port) || { port };
    byPort.set(port, {
      port,
      command: prev.command || listener.command || '',
      window: prev.window || '',
      session: prev.session || '',
      address: listener.address || prev.address || '',
    });
  }
  const ownPort = serverId === 'local' ? Number(global?.location?.port) : 0;
  return [...byPort.values()]
    .filter((entry) => !ownPort || entry.port !== ownPort)
    .sort((a, b) => a.port - b.port);
}

function createPortsTile(host, ctx) {
  const doc = ctx.global.document;
  let disposed = false;
  const wrap = el(doc, 'div', 'seam-tile seam-tile-ports');
  const bar = el(doc, 'div', 'seam-tile-bar');
  bar.append(el(doc, 'span', 'seam-tile-title', '端口服务'), btn(doc, '刷新', () => load()));
  const body = el(doc, 'div', 'seam-tile-body');
  wrap.append(bar, body);
  host.replaceChildren(wrap);

  async function load() {
    if (disposed) return;
    body.replaceChildren(el(doc, 'div', 'seam-tile-empty', '正在扫描监听端口…'));
    try {
      const data = await apiGet(ctx.global, ctx.serverId, '/api/ports');
      if (disposed) return;
      const ports = collectTilePorts(ctx.global, ctx.serverId, data);
      if (!ports.length) {
        body.replaceChildren(el(doc, 'div', 'seam-tile-empty', '暂未检测到监听端口'));
        return;
      }
      const list = el(doc, 'div', 'seam-tile-list');
      for (const item of ports) {
        const url = `http://localhost:${item.port}`;
        const row = el(doc, 'div', 'seam-tile-row');
        const meta = [item.command, item.window, item.address].filter(Boolean).join(' · ') || '监听端口';
        row.append(
          el(doc, 'span', 'seam-tile-badge', ':' + item.port),
          el(doc, 'span', 'seam-tile-name', meta),
          btn(doc, '网页分窗', () => {
            if (typeof ctx.onOpenInPane === 'function') {
              ctx.onOpenInPane({ kind: 'browser', payload: { url }, label: ':' + item.port });
            } else {
              ctx.global.BlockHost?.open?.('browser', { url });
            }
          }, 'is-primary'),
          btn(doc, '新窗口', () => ctx.global.open?.(url, '_blank', 'noopener,noreferrer')),
        );
        list.append(row);
      }
      body.replaceChildren(list);
    } catch (err) {
      if (!disposed) body.replaceChildren(el(doc, 'div', 'seam-tile-empty', '读取端口失败：' + err.message));
    }
  }

  load();
  return { update(next) { ctx = next; load(); }, dispose() { disposed = true; wrap.remove(); } };
}

function createWorktreesTile(host, ctx) {
  const doc = ctx.global.document;
  let disposed = false;
  const wrap = el(doc, 'div', 'seam-tile seam-tile-worktrees');
  const bar = el(doc, 'div', 'seam-tile-bar');
  bar.append(el(doc, 'span', 'seam-tile-title', '工作树'), btn(doc, '刷新', () => load()));
  const body = el(doc, 'div', 'seam-tile-body');
  wrap.append(bar, body);
  host.replaceChildren(wrap);

  async function load() {
    if (disposed) return;
    const repo = ctx.payloadData?.path || '';
    const qs = repo ? '?path=' + encodeURIComponent(repo) : '';
    try {
      const data = await apiGet(ctx.global, ctx.serverId, '/api/worktrees' + qs);
      if (disposed) return;
      const items = Array.isArray(data?.worktrees) ? data.worktrees : [];
      if (!items.length) { body.replaceChildren(el(doc, 'div', 'seam-tile-empty', '暂无工作树')); return; }
      const list = el(doc, 'div', 'seam-tile-list');
      for (const wt of items) {
        const row = el(doc, 'div', 'seam-tile-row');
        const branchLabel = wt.branch || 'detached';
        row.append(
          el(doc, 'span', 'seam-tile-badge', branchLabel),
          el(doc, 'span', 'seam-tile-name', wt.path || ''),
        );
        if (wt.path && typeof ctx.onSplitTerminal === 'function') {
          row.append(btn(doc, '终端', () => ctx.onSplitTerminal({ cwd: wt.path, label: branchLabel })));
        }
        if (wt.path && typeof ctx.onOpenInPane === 'function') {
          row.append(btn(doc, 'Git', () => ctx.onOpenInPane({ kind: 'diff', payload: { path: wt.path }, label: branchLabel })));
        }
        list.append(row);
      }
      body.replaceChildren(list);
    } catch (err) {
      if (!disposed) body.replaceChildren(el(doc, 'div', 'seam-tile-empty', '读取工作树失败：' + err.message));
    }
  }

  load();
  return { update(next) { ctx = next; load(); }, dispose() { disposed = true; wrap.remove(); } };
}

function createSessionsTile(host, ctx) {
  const doc = ctx.global.document;
  let disposed = false;
  let cachedSessions = [];
  const wrap = el(doc, 'div', 'seam-tile seam-tile-sessions');
  const bar = el(doc, 'div', 'seam-tile-bar');
  const filter = el(doc, 'input', 'seam-tile-input seam-tile-filter');
  filter.type = 'search';
  filter.placeholder = '筛选会话…';
  filter.setAttribute('aria-label', '筛选会话');
  bar.append(el(doc, 'span', 'seam-tile-title', '会话归档'), filter, btn(doc, '刷新', () => load()));
  const body = el(doc, 'div', 'seam-tile-body');
  wrap.append(bar, body);
  host.replaceChildren(wrap);

  function renderList() {
    const q = String(filter.value || '').trim().toLowerCase();
    const filtered = q
      ? cachedSessions.filter((item) => [item.title, item.provider, item.id, item.cwd].some((v) => String(v || '').toLowerCase().includes(q)))
      : cachedSessions;
    if (!filtered.length) {
      body.replaceChildren(el(doc, 'div', 'seam-tile-empty', cachedSessions.length ? '无匹配会话' : '暂无历史会话'));
      return;
    }
    const list = el(doc, 'div', 'seam-tile-list');
    for (const item of filtered) {
      const row = el(doc, 'div', 'seam-tile-row');
      const titleText = item.title || item.id || '';
      row.append(
        el(doc, 'span', 'seam-tile-badge', item.provider || 'ai'),
        el(doc, 'span', 'seam-tile-name', titleText),
      );
      if (item.resumeCommand && typeof ctx.onSplitTerminal === 'function') {
        row.append(btn(doc, '恢复', () => ctx.onSplitTerminal({
          cwd: item.cwd || '.',
          command: item.resumeCommand,
          label: item.provider || 'session',
        })));
      }
      list.append(row);
    }
    body.replaceChildren(list);
  }

  filter.addEventListener('input', renderList);

  async function load() {
    if (disposed) return;
    try {
      const data = await apiGet(ctx.global, ctx.serverId, '/api/session-vault/sessions?limit=30');
      if (disposed) return;
      cachedSessions = Array.isArray(data?.sessions) ? data.sessions : [];
      renderList();
    } catch (err) {
      if (!disposed) body.replaceChildren(el(doc, 'div', 'seam-tile-empty', '读取会话归档失败：' + err.message));
    }
  }

  load();
  return { update(next) { ctx = next; load(); }, dispose() { disposed = true; wrap.remove(); } };
}

function createAutomationsTile(host, ctx) {
  const doc = ctx.global.document;
  let disposed = false;
  const wrap = el(doc, 'div', 'seam-tile seam-tile-automations');
  const bar = el(doc, 'div', 'seam-tile-bar');
  bar.append(el(doc, 'span', 'seam-tile-title', '自动化任务'), btn(doc, '刷新', () => load()));
  const body = el(doc, 'div', 'seam-tile-body');
  wrap.append(bar, body);
  host.replaceChildren(wrap);

  async function load() {
    if (disposed) return;
    try {
      const data = await apiGet(ctx.global, ctx.serverId, '/api/automations');
      if (disposed) return;
      const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
      if (!jobs.length) { body.replaceChildren(el(doc, 'div', 'seam-tile-empty', '暂无定时任务')); return; }
      const list = el(doc, 'div', 'seam-tile-list');
      for (const job of jobs) {
        const row = el(doc, 'div', 'seam-tile-row');
        const runBtn = btn(doc, '运行', async () => {
          runBtn.disabled = true;
          try {
            await apiPost(ctx.global, ctx.serverId, '/api/automations/' + encodeURIComponent(job.id) + '/run', {});
            ctx.global._showToast?.('已触发任务：' + (job.name || job.id));
            await load();
          } catch (err) {
            ctx.global._showToast?.('触发失败：' + (err?.message || err));
            if (!disposed) runBtn.disabled = false;
          }
        });
        row.append(
          el(doc, 'span', 'seam-tile-badge', job.schedule || job.cron || (job.enabled === false ? '停用' : '定时')),
          el(doc, 'span', 'seam-tile-name', job.name || job.id),
          runBtn,
        );
        list.append(row);
      }
      body.replaceChildren(list);
    } catch (err) {
      if (!disposed) body.replaceChildren(el(doc, 'div', 'seam-tile-empty', '读取自动化任务失败：' + err.message));
    }
  }

  load();
  return { update(next) { ctx = next; load(); }, dispose() { disposed = true; wrap.remove(); } };
}

function createFallbackTile(host, ctx) {
  const doc = ctx.global.document;
  const wrap = el(doc, 'div', 'seam-tile seam-tile-fallback');
  const bar = el(doc, 'div', 'seam-tile-bar');
  const badge = el(doc, 'span', 'seam-tile-badge', ctx.kind || 'unknown');
  const title = el(doc, 'span', 'seam-tile-title', '不支持的窗格类型');
  const actions = el(doc, 'div', 'seam-tile-actions');
  if (ctx.onConvertToTerminal) actions.append(btn(doc, '转为终端', () => ctx.onConvertToTerminal()));
  if (ctx.onClose) actions.append(btn(doc, '关闭', () => ctx.onClose()));
  bar.append(badge, title, actions);
  const pre = el(doc, 'pre', 'seam-tile-pre', typeof ctx.payload === 'string' && ctx.payload ? ctx.payload : JSON.stringify(ctx.payloadData || {}, null, 2));
  const body = el(doc, 'div', 'seam-tile-body');
  body.append(pre);
  wrap.append(bar, body);
  host.replaceChildren(wrap);
  return {
    update(next) {
      ctx = next;
      pre.textContent = typeof next.payload === 'string' && next.payload ? next.payload : JSON.stringify(next.payloadData || {}, null, 2);
    },
    dispose() { wrap.remove(); },
  };
}

export function createTileRegistry() {
  const renderers = new Map();
  const registry = {
    isDockableTileKind,
    register(kind, spec) {
      const render = typeof spec === 'function' ? spec : spec?.render;
      if (!kind || typeof render !== 'function') throw new Error('Tile renderer requires kind and render()');
      renderers.set(kind, { kind, title: spec.title || kind, render });
    },
    get(kind) {
      return renderers.get(kind) || null;
    },
    list() {
      return [...renderers.keys()];
    },
    mount(kind, host, ctx = {}) {
      const entry = renderers.get(kind);
      const enriched = {
        global: ctx.global || globalThis,
        ...ctx,
        kind,
        payloadData: ctx.payloadData || parseTilePayload(ctx.payload),
      };
      return (entry ? entry.render : createFallbackTile)(host, enriched);
    },
  };

  registry.register('browser', { title: '网页浏览器', render: createBrowserTile });
  registry.register('diff', { title: 'Git 变更', render: createDiffTile });
  registry.register('doc', { title: '文档预览', render: createDocTile });
  registry.register('ports', { title: '端口服务', render: createPortsTile });
  registry.register('worktrees', { title: '工作树', render: createWorktreesTile });
  registry.register('sessions', { title: '会话归档', render: createSessionsTile });
  registry.register('automations', { title: '自动化任务', render: createAutomationsTile });
  return registry;
}

export const TileRegistry = createTileRegistry();
