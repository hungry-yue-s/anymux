/* global Blocks, PanelSlots, AppShell, Api */
(function () {
  'use strict';
  if (typeof window === 'undefined' || !window.PanelSlots || !window.Blocks) return;

  function modalFocusables(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    return Array.prototype.slice.call(root.querySelectorAll('*')).filter(function (node) {
      if (node.hidden || (node.closest && node.closest('[hidden]'))) return false;
      if (node.matches && node.matches('button,input,select,textarea')) return !node.disabled;
      return Boolean(node.matches && node.matches('a[href],summary,[tabindex]:not([tabindex="-1"])'));
    });
  }

  function resolveServer(serverId) {
    if (window.AppShell && typeof window.AppShell.server === 'function') {
      var fromShell = window.AppShell.server(serverId);
      if (fromShell) return fromShell;
    }
    var st = window.Store && typeof window.Store.getState === 'function' ? window.Store.getState() : null;
    return (st && st.entities && st.entities.serversById && st.entities.serversById[serverId]) || null;
  }

  function buildSshForwardCommand(server, port, fallbackId) {
    var addr = (server && server.address) || {};
    var ssh = (server && server.ssh) || {};
    var host = addr.host || ssh.host || ssh.configHost || (server && server.name) || fallbackId;
    var user = addr.user || ssh.user || '';
    var target = user ? (user + '@' + host) : host;
    var sshPort = Number(addr.port || ssh.port);
    var portFlag = Number.isInteger(sshPort) && sshPort > 0 && sshPort !== 22 ? (' -p ' + sshPort) : '';
    return 'ssh -N' + portFlag + ' -L ' + port + ':127.0.0.1:' + port + ' ' + target;
  }

  function isMobileMode() {
    if (window.MobileUI && typeof window.MobileUI.isMobile === 'function') {
      return Boolean(window.MobileUI.isMobile());
    }
    return (window.innerWidth || 1280) < 768;
  }

  function isLoopbackHost(host) {
    var h = String(host || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
    return !h || h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.indexOf('127.') === 0;
  }

  function formatHostForUrl(host) {
    var h = String(host || '').trim();
    if (!h) return 'localhost';
    if (h.indexOf(':') !== -1 && h.charAt(0) !== '[') return '[' + h + ']';
    return h;
  }

  function buildBrowserUrl(serverId, server, entry, isLoopback) {
    var pageHost = (window.location && window.location.hostname) ? String(window.location.hostname).trim() : '';
    var pageIsNonLoopback = Boolean(pageHost && !isLoopbackHost(pageHost));
    if (serverId === 'local' || isLoopback) {
      var targetHost = pageIsNonLoopback ? formatHostForUrl(pageHost) : 'localhost';
      return 'http://' + targetHost + ':' + entry.port;
    }
    var addr = (server && server.address) || {};
    var ssh = (server && server.ssh) || {};
    var host = addr.host || ssh.host || '';
    if (!host) {
      var rawAddr = String(entry.address || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
      if (rawAddr && rawAddr !== '*' && rawAddr !== '0.0.0.0' && rawAddr !== '::') host = rawAddr;
    }
    var resolved = host || (pageIsNonLoopback ? pageHost : 'localhost');
    return 'http://' + formatHostForUrl(resolved) + ':' + entry.port;
  }

  var activeClose = null;

  function openPortsModal() {
    if (activeClose) activeClose(false);
    var existing = document.getElementById('ports-modal-backdrop');
    if (existing) existing.remove();
    var prevFocus = document.activeElement;
    var ctx = window.Blocks.ui.currentContext ? window.Blocks.ui.currentContext() : {};
    var serverId = ctx.serverId || (window.Api?.activeServerId?.() || 'local');
    var server = resolveServer(serverId);
    var hostLabel = (server && server.name) || (serverId === 'local' ? '本机' : serverId);
    var client = window.Blocks.ui.client(serverId);
    var mobile = isMobileMode();
    var BACK_ID = 'ports-modal';

    var backdrop = document.createElement('div');
    backdrop.id = 'ports-modal-backdrop';
    backdrop.className = 'ms-modal-backdrop';
    var modal = document.createElement('div');
    modal.className = 'ms-modal ports-modal' + (mobile ? ' is-mobile' : '');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', '监听端口');
    modal.innerHTML = '<div class="ports-head"><div class="ports-head-title"><strong>监听端口</strong><span class="ports-host-pill" data-ports-host></span></div><div class="ports-head-actions"><button type="button" class="ms-btn" data-ports-refresh>刷新</button><button type="button" class="ms-btn" data-ports-close>关闭</button></div></div><div class="ports-list" data-ports-list>正在扫描…</div>';
    modal.querySelector('[data-ports-host]').textContent = '主机：' + hostLabel;
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);

    function onKeyDown(e) {
      if (window.CommandPalette?.isOpen?.() || document.querySelector('.cmd-palette-overlay, .modal-overlay, .blk-dialog-overlay')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (e.key === 'Tab') {
        var items = modalFocusables(modal);
        if (!items.length) {
          e.preventDefault();
          return;
        }
        var first = items[0];
        var last = items[items.length - 1];
        var current = document.activeElement;
        if (e.shiftKey) {
          if (current === first || !modal.contains(current)) {
            e.preventDefault();
            last.focus();
          }
        } else if (current === last || !modal.contains(current)) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    var isClosed = false;
    function onHashChange() { close(false, { syncHistory: false }); }
    function close(restoreFocus, opts) {
      if (isClosed) return;
      isClosed = true;
      if (mobile && window.AnymuxBackStack && typeof window.AnymuxBackStack.remove === 'function') {
        window.AnymuxBackStack.remove(BACK_ID, {
          fromPopstate: Boolean(opts && opts.fromPopstate),
          syncHistory: opts ? opts.syncHistory : undefined,
        });
      }
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('hashchange', onHashChange);
      if (activeClose === close) activeClose = null;
      backdrop.remove();
      if (restoreFocus !== false && !mobile && prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') prevFocus.focus();
    }
    activeClose = close;
    if (mobile && window.AnymuxBackStack && typeof window.AnymuxBackStack.push === 'function') {
      window.AnymuxBackStack.push({
        id: BACK_ID,
        level: 3,
        label: '监听端口',
        onBack: function () { close(false, { fromPopstate: true }); },
      });
    }
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('hashchange', onHashChange);
    var closeBtn = modal.querySelector('[data-ports-close]');
    closeBtn.addEventListener('click', function () { close(); });
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) close(); });
    var refreshBtn = modal.querySelector('[data-ports-refresh]');
    if (!mobile) refreshBtn.focus();

    function load() {
      if (refreshBtn && refreshBtn.disabled) return;
      if (refreshBtn) refreshBtn.disabled = true;
      var listEl = modal.querySelector('[data-ports-list]');
      var ownPort = serverId === 'local' ? Number(window.location && window.location.port) : 0;
      server = resolveServer(serverId);
      client.get('/api/ports').then(function (data) {
        if (!backdrop.isConnected) return;
        var listeners = (data.listeners || []).filter(function (entry) {
          return entry && entry.port && entry.port !== ownPort;
        });
        listEl.replaceChildren();
        if (!listeners.length) {
          listEl.textContent = '未检测到用户空间监听端口 (>1024)。';
          return;
        }
        listeners.forEach(function (entry) {
          var row = document.createElement('div');
          row.className = 'ports-row';
          var meta = document.createElement('div');
          meta.className = 'ports-meta';
          var title = document.createElement('strong');
          title.textContent = ':' + entry.port + (entry.command ? ' · ' + entry.command : '');
          var sub = document.createElement('small');
          sub.textContent = 'PID ' + entry.pid + ' · ' + (entry.address || 'localhost');
          meta.append(title, sub);
          var actions = document.createElement('div');
          actions.className = 'ports-actions';
          var addr = String(entry.address || '').toLowerCase();
          var isLoopback = !addr || addr.startsWith('127.') || addr === '::1' || addr === '[::1]' || addr === 'localhost' || addr.startsWith('127.0.0.1:') || addr.startsWith('[::1]:');
          var targetUrl = buildBrowserUrl(serverId, server, entry, isLoopback);
          var urlHint = document.createElement('small');
          urlHint.className = 'ports-url-hint';
          urlHint.textContent = '访问地址：' + targetUrl;
          meta.appendChild(urlHint);
          if (serverId !== 'local') {
            var forwardCmd = buildSshForwardCommand(server, entry.port, serverId);
            var copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'ms-btn';
            copyBtn.textContent = '复制转发';
            copyBtn.title = forwardCmd;
            copyBtn.addEventListener('click', function () {
              if (window._copyToClipboard) window._copyToClipboard(forwardCmd);
              else if (navigator.clipboard?.writeText) navigator.clipboard.writeText(forwardCmd).catch(function () {});
              window.Blocks?.ui?.toast?.('已复制端口转发命令：' + forwardCmd);
            });
            if (mobile) {
              var fold = document.createElement('details');
              fold.className = 'ports-ssh-fold';
              var sum = document.createElement('summary');
              sum.className = 'ms-btn';
              sum.textContent = '桌面 SSH 转发';
              var cmdCode = document.createElement('code');
              cmdCode.className = 'ports-ssh-code';
              cmdCode.textContent = forwardCmd;
              fold.append(sum, cmdCode, copyBtn);
              actions.appendChild(fold);
            } else {
              actions.appendChild(copyBtn);
            }
          }
          var openBtn = document.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'ms-btn primary';
          openBtn.textContent = '在浏览器块打开';
          openBtn.title = targetUrl;
          openBtn.addEventListener('click', function () {
            close(false);
            window.Blocks.openBrowser?.(targetUrl);
          });
          actions.appendChild(openBtn);
          row.append(meta, actions);
          listEl.appendChild(row);
        });
      }).catch(function (err) {
        if (!backdrop.isConnected) return;
        listEl.replaceChildren();
        var errBox = document.createElement('div');
        errBox.setAttribute('role', 'alert');
        var msg = document.createElement('span');
        msg.textContent = '扫描失败：' + (err.message || '');
        var retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'ms-btn';
        retry.textContent = '重试';
        retry.style.marginLeft = '8px';
        retry.addEventListener('click', load);
        errBox.append(msg, retry);
        listEl.appendChild(errBox);
      }).finally(function () {
        if (refreshBtn && refreshBtn.isConnected) refreshBtn.disabled = false;
      });
    }

    refreshBtn.addEventListener('click', load);
    load();
  }

  PanelSlots.commands.register({
    id: 'ports',
    order: 27,
    group: 'block',
    title: '监听端口',
    icon: 'plug',
    run: openPortsModal,
    keywords: 'ports dev server localhost lsof ss netstat 端口 预览',
  });
})();
