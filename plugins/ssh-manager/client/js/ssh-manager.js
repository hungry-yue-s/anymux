/* global api, state, navigate */
var SshManager = (function () {
  'use strict';
  var current = null;
  var cachedConnections = null;
  var quickFetchPromise = null;

  var FALLBACK_ICONS = {
    'key-round': '<circle cx="8" cy="15" r="4"/><path d="M11 12 20 3M17 6l2 2M15 8l2 2"/>',
    ellipsis: '<circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    upload: '<path d="M12 15V4M7 9l5-5 5 5M4 19h16"/>',
    'file-text': '<path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3v5h5M8 13h8M8 17h5"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>',
  };

  function sshIcon(name, size) {
    var px = size || 18;
    if (window.AnymuxIcons && typeof window.AnymuxIcons.svg === 'function'
      && (!window.AnymuxIcons.has || window.AnymuxIcons.has(name))) {
      return window.AnymuxIcons.svg(name, { size: px, className: 'ssh-ic' });
    }
    return '<svg class="ssh-ic" width="' + px + '" height="' + px + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'
      + (FALLBACK_ICONS[name] || FALLBACK_ICONS['key-round'])
      + '</svg>';
  }

  function apiClient() {
    if (typeof api !== 'undefined' && api) return api;
    return window.Api || window.api || null;
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function button(action, label, extra, attrs) {
    return '<button type="button" class="btn ' + (extra || '') + '" data-action="' + action + '"' + (attrs ? ' ' + attrs : '') + '>' + label + '</button>';
  }

  function updateQuickCache(connections) {
    cachedConnections = Array.isArray(connections) ? connections.slice() : [];
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof window.CustomEvent === 'function') {
      try {
        window.dispatchEvent(new window.CustomEvent('anymux-ssh-connections-changed', {
          detail: { connections: cachedConnections.slice() },
        }));
      } catch (_err) { /* ignore */ }
    }
  }

  function getCachedQuickConnections() {
    return Array.isArray(cachedConnections) ? cachedConnections.slice() : null;
  }

  async function listQuickConnections(options) {
    var force = Boolean(options && options.force);
    if (!force && Array.isArray(cachedConnections)) {
      return cachedConnections.slice();
    }
    if (!force && quickFetchPromise) {
      return quickFetchPromise;
    }
    var client = apiClient();
    if (!client || typeof client.get !== 'function') {
      return Array.isArray(cachedConnections) ? cachedConnections.slice() : [];
    }
    quickFetchPromise = Promise.resolve()
      .then(function () { return client.get('/api/ssh'); })
      .then(function (response) {
        var list = response && response.data && Array.isArray(response.data.connections)
          ? response.data.connections
          : [];
        updateQuickCache(list);
        return list.slice();
      })
      .catch(function () {
        return Array.isArray(cachedConnections) ? cachedConnections.slice() : [];
      })
      .finally(function () {
        quickFetchPromise = null;
      });
    return quickFetchPromise;
  }

  async function connectQuick(id, connectionHint) {
    var client = apiClient();
    if (!client || typeof client.post !== 'function') {
      throw new Error('SSH 接口暂不可用');
    }
    var connection = connectionHint
      || (Array.isArray(cachedConnections) ? cachedConnections.find(function (item) { return item.id === id; }) : null);
    var connected = await client.post('/api/ssh/connections/' + encodeURIComponent(id) + '/connect', {});
    var payload = connected && connected.data ? connected.data : {};
    if (connection && typeof state !== 'undefined' && state && Array.isArray(state.sessions)) {
      var session = state.sessions.find(function (item) { return item.name === payload.session; });
      if (!session) {
        session = { name: payload.session, windows: 1 };
        state.sessions.push(session);
      }
      session.sshGroup = connection.group || '未分组';
    }
    if (window.MsApp && typeof window.MsApp.openSshTerminal === 'function') {
      await window.MsApp.openSshTerminal(payload);
    } else if (typeof navigate === 'function') {
      navigate('terminal', {
        currentSession: payload.session,
        currentWindow: payload.window,
        currentPane: payload.pane,
      });
    }
    return payload;
  }

  function cleanup() {
    if (!current) return;
    current.disposed = true;
    if (current.closeMoreMenu) current.closeMoreMenu({ syncHistory: false });
    if (current.closeModal) current.closeModal({ syncHistory: false });
    current.root.remove();
    current = null;
  }

  function message(ctx, text, error) {
    if (ctx.disposed) return;
    var target = ctx.root.querySelector('.ssh-status');
    target.textContent = text;
    target.classList.toggle('ssh-error', !!error);
  }

  async function refresh(ctx) {
    ctx.loading = true;
    drawList(ctx);
    try {
      var response = await apiClient().get('/api/ssh');
      if (ctx.disposed) return;
      ctx.data = response.data;
      ctx.loaded = true;
      updateQuickCache(ctx.data && ctx.data.connections);
      if (ctx.loadError) message(ctx, '');
      ctx.loadError = '';
      ctx.root.querySelector('[data-action="add"]').disabled = false;
    } catch (err) {
      ctx.loadError = err.status === 404
        ? 'SSH 接口未加载（404）。请重启面板服务后点击「重新读取」。'
        : err.message;
      message(ctx, ctx.loadError, true);
      throw err;
    } finally {
      ctx.loading = false;
      if (!ctx.disposed) drawList(ctx);
    }
  }

  function drawList(ctx) {
    var addBtn = ctx.root.querySelector('[data-action="add"]');
    if (addBtn) addBtn.textContent = ctx.tab === 'connections' ? '+ 添加书签' : '+ 添加密钥链';
    ctx.root.querySelectorAll('[data-tab]').forEach(function (tab) {
      var active = tab.dataset.tab === ctx.tab;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    });
    if (!ctx.loaded) {
      ctx.root.querySelector('.ssh-count').textContent = ctx.loading ? '正在读取本地 SSH 书签库…' : 'SSH 数据未加载';
      ctx.root.querySelector('.ssh-list').innerHTML = ctx.loading
        ? '<p class="ssh-muted">正在加载…</p>' : button('retry', '重新读取');
      return;
    }
    var data = ctx.data;
    var query = ctx.query.toLowerCase().trim();
    var matches = function (item) {
      return [item.label, item.group, item.username, item.host, item.port, item.keychainLabel].join(' ').toLowerCase().includes(query);
    };
    var items = data[ctx.tab].filter(matches);
    ctx.root.querySelector('.ssh-count').textContent = data.connections.length + ' 个连接 · ' + data.keychains.length + ' 组密钥链';
    var html = '';
    if (!items.length) {
      html = '<div class="ssh-empty"><span class="ssh-empty-mark" aria-hidden="true">'
        + sshIcon('key-round', 28)
        + '</span><h2>'
        + (query ? '没有匹配的条目' : ctx.tab === 'connections' ? '保存你的第一个快捷 SSH 书签' : '复用常用账号密码')
        + '</h2><p>'
        + (query ? '试试连接名称、分组、主机或用户名。' : ctx.tab === 'connections' ? '添加常用主机，下次可在本页或主机列表中一键连接。' : '添加密钥链后，可在多个 SSH 书签中复用同一套凭据。')
        + '</p></div>';
    } else if (ctx.tab === 'keychains') {
      html = '<div class="ssh-keychains">';
      items.forEach(function (key) {
        html += '<article class="ssh-keychain" data-id="' + esc(key.id) + '"><div class="ssh-row-title"><strong>' + esc(key.label) + '</strong>'
          + '<span class="ssh-muted">' + (key.usedBy || 0) + ' 个连接引用</span></div><code>' + esc(key.username) + '</code>'
          + '<div class="ssh-actions">' + button('edit-keychain', '编辑') + button('delete-keychain', '删除', 'ssh-delete') + '</div></article>';
      });
      html += '</div>';
    } else {
      var groups = new Map();
      items.forEach(function (item) {
        var group = item.group || '';
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group).push(item);
      });
      Array.from(groups.keys()).sort(function (a, b) { return a.localeCompare(b); }).forEach(function (group) {
        html += '<details class="ssh-group" data-group="' + esc(group) + '"' + (ctx.collapsed.has(group) && !query ? '' : ' open') + '><summary><span>' + esc(group || '未分组') + '</span><span class="ssh-group-count">' + groups.get(group).length + '</span></summary><div class="ssh-connections">';
        groups.get(group).forEach(function (item) {
          html += '<article class="ssh-connection" data-id="' + esc(item.id) + '"><div class="ssh-card-heading"><span class="ssh-host-mark" aria-hidden="true">' + sshIcon('key-round', 18) + '</span><h2>' + esc(item.label) + '</h2></div>'
            + '<div class="ssh-address"><code>' + esc(item.username) + '@' + esc(item.host.includes(':') ? '[' + item.host + ']' : item.host) + '</code><span class="ssh-port">:' + item.port + '</span></div>'
            + '<div class="ssh-card-footer"><span class="ssh-muted ssh-key-label">' + esc(item.keychainLabel || '独立凭据') + '</span><div class="ssh-actions">'
            + button('connect', '连接', 'btn-primary') + button('edit-connection', '编辑') + button('delete-connection', '删除', 'ssh-delete') + '</div></div></article>';
        });
        html += '</div></details>';
      });
    }
    var list = ctx.root.querySelector('.ssh-list');
    list.innerHTML = html;
    list.querySelectorAll('details').forEach(function (group) {
      group.addEventListener('toggle', function () {
        if (!ctx.query) { if (group.open) ctx.collapsed.delete(group.dataset.group); else ctx.collapsed.add(group.dataset.group); }
      });
    });
  }

  function isMobileViewport() {
    if (window.MobileUI && typeof window.MobileUI.isMobile === 'function') {
      return Boolean(window.MobileUI.isMobile());
    }
    if (typeof window.matchMedia === 'function') {
      try {
        if (window.matchMedia('(max-width: 767px)').matches) return true;
        if (window.matchMedia('(pointer: coarse) and (max-height: 500px)').matches) return true;
      } catch (_e) { /* ignore */ }
    }
    return typeof window.innerWidth === 'number' && window.innerWidth > 0 && window.innerWidth < 768;
  }

  function modal(ctx, title, body, saveText) {
    if (ctx.closeModal) ctx.closeModal();
    var previousFocus = document.activeElement;
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay ssh-overlay';
    overlay.innerHTML = '<form class="modal-box ssh-dialog" role="dialog" aria-modal="true" aria-labelledby="ssh-dialog-title" tabindex="-1"><h2 id="ssh-dialog-title">' + esc(title) + '</h2><fieldset>' + body
      + '<p class="ssh-form-status" role="status"></p><p class="ssh-form-error ssh-error" role="alert"></p><div class="modal-actions">'
      + button('cancel', '取消', 'modal-btn') + '<button type="submit" class="modal-btn modal-btn-primary" data-action="save">' + (saveText || '保存') + '</button></div></fieldset></form>';
    (document.body || ctx.root).appendChild(overlay);
    var form = overlay.querySelector('form');
    var closed = false;
    var pushModalBack = function () {
      if (window.AnymuxBackStack && typeof window.AnymuxBackStack.push === 'function') {
        window.AnymuxBackStack.push({
          id: 'ssh-modal',
          level: 3,
          label: title || 'SSH 弹窗',
          onBack: function (info) {
            var fromPop = Boolean(info && info.source === 'popstate');
            if (form.querySelector('fieldset').disabled) {
              if (fromPop && !closed && overlay.isConnected) pushModalBack();
              return;
            }
            close({ fromPopstate: fromPop });
          },
        });
      }
    };
    var onHashChange = function () { close({ syncHistory: false }); };
    var close = function (opts) {
      if (closed) return;
      closed = true;
      window.removeEventListener('hashchange', onHashChange);
      form.querySelectorAll('input').forEach(function (input) { input.value = ''; });
      overlay.remove();
      if (ctx.closeModal === close) ctx.closeModal = null;
      if (window.AnymuxBackStack && typeof window.AnymuxBackStack.remove === 'function') {
        window.AnymuxBackStack.remove('ssh-modal', {
          fromPopstate: Boolean(opts && opts.fromPopstate),
          syncHistory: opts ? opts.syncHistory : undefined,
        });
      }
      if (!isMobileViewport() && previousFocus && previousFocus.isConnected) previousFocus.focus();
    };
    ctx.closeModal = close;
    window.addEventListener('hashchange', onHashChange);
    pushModalBack();
    overlay.querySelector('[data-action="cancel"]').onclick = function () { close(); };
    overlay.addEventListener('click', function (event) { if (event.target === overlay && !form.querySelector('fieldset').disabled) close(); });
    overlay.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !form.querySelector('fieldset').disabled) { event.preventDefault(); close(); }
      if (event.key === 'Tab') {
        var focusable = Array.from(form.querySelectorAll('input, button')).filter(function (el) { return !el.disabled && !el.closest('fieldset[disabled]'); });
        if (!focusable.length) { event.preventDefault(); return; }
        var first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    });
    var firstInput = form.querySelector('input');
    if (isMobileViewport()) {
      try { form.focus({ preventScroll: true }); } catch (_e) { /* ignore */ }
    } else if (firstInput) {
      firstInput.focus();
    }
    return { form: form, close: close, alive: function () { return !ctx.disposed && overlay.isConnected; } };
  }

  function confirmDelete(ctx, title, description) {
    var opts = {
      title: title,
      message: description,
      confirmText: '删除',
      confirmLabel: '删除',
      cancelText: '取消',
      danger: true,
    };
    if (window.App && typeof window.App.confirm === 'function') {
      return Promise.resolve(window.App.confirm(opts)).then(Boolean);
    }
    if (typeof window.showConfirm === 'function') {
      return Promise.resolve(window.showConfirm(opts)).then(Boolean);
    }
    if (window.MsApp && typeof window.MsApp.confirm === 'function') {
      return Promise.resolve(window.MsApp.confirm(opts)).then(Boolean);
    }
    if (window.Blocks && window.Blocks.ui && typeof window.Blocks.ui.confirmAction === 'function') {
      return Promise.resolve(window.Blocks.ui.confirmAction(opts)).then(Boolean);
    }
    return new Promise(function (resolve) {
      if (ctx.closeModal) ctx.closeModal();
      var previousFocus = document.activeElement;
      var overlay = document.createElement('div');
      overlay.className = 'modal-overlay ssh-overlay ssh-confirm-overlay';
      overlay.innerHTML = '<div class="modal-box ssh-dialog ssh-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="ssh-confirm-title">'
        + '<h2 id="ssh-confirm-title">' + esc(title) + '</h2>'
        + '<p class="ssh-muted ssh-confirm-message">' + esc(description) + '</p>'
        + '<div class="modal-actions">'
        + button('confirm-cancel', '取消', 'modal-btn')
        + button('confirm-ok', '确认删除', 'modal-btn modal-btn-danger ssh-confirm-delete')
        + '</div></div>';
      (document.body || ctx.root).appendChild(overlay);
      var settled = false;
      var onHashChange = function () { finish(false, { syncHistory: false }); };
      var finish = function (accepted, finishOpts) {
        if (settled) return;
        settled = true;
        window.removeEventListener('hashchange', onHashChange);
        overlay.remove();
        if (ctx.closeModal === cancelClose) ctx.closeModal = null;
        if (window.AnymuxBackStack && typeof window.AnymuxBackStack.remove === 'function') {
          window.AnymuxBackStack.remove('ssh-confirm', {
            fromPopstate: Boolean(finishOpts && finishOpts.fromPopstate),
            syncHistory: finishOpts ? finishOpts.syncHistory : undefined,
          });
        }
        if (previousFocus && previousFocus.isConnected) previousFocus.focus();
        resolve(Boolean(accepted));
      };
      var cancelClose = function (closeOpts) { finish(false, closeOpts); };
      ctx.closeModal = cancelClose;
      window.addEventListener('hashchange', onHashChange);
      if (window.AnymuxBackStack && typeof window.AnymuxBackStack.push === 'function') {
        window.AnymuxBackStack.push({
          id: 'ssh-confirm',
          level: 4,
          label: title,
          onBack: function (info) { finish(false, { fromPopstate: Boolean(info && info.source === 'popstate') }); },
        });
      }
      overlay.querySelector('[data-action="confirm-cancel"]').onclick = function () { finish(false); };
      overlay.querySelector('[data-action="confirm-ok"]').onclick = function () { finish(true); };
      overlay.addEventListener('click', function (event) { if (event.target === overlay) finish(false); });
      overlay.addEventListener('keydown', function (event) {
        if (event.key === 'Escape') { event.preventDefault(); finish(false); }
      });
      var okBtn = overlay.querySelector('[data-action="confirm-ok"]');
      if (okBtn) okBtn.focus();
    });
  }

  function field(name, label, type, options) {
    return '<label class="ssh-field"><span>' + label + '</span><input class="modal-input" name="' + name + '" type="' + (type || 'text') + '" ' + (options || '') + '></label>';
  }

  function passwordField() {
    return '<label class="ssh-field ssh-password-field"><span>密码</span>'
      + '<span class="ssh-password-input-wrap">'
      + '<input class="modal-input" name="password" type="password" maxlength="4096" autocomplete="new-password">'
      + button('show-password', '显示', 'ssh-show-password', 'aria-pressed="false"')
      + '</span></label>';
  }

  function attachPassword(form) {
    form.querySelector('[data-action="show-password"]').onclick = function (event) {
      var input = form.elements.password;
      input.type = input.type === 'password' ? 'text' : 'password';
      event.currentTarget.textContent = input.type === 'password' ? '显示' : '隐藏';
      event.currentTarget.setAttribute('aria-pressed', String(input.type === 'text'));
    };
  }

  async function formTask(dialog, action) {
    var form = dialog.form;
    if (form.querySelector('fieldset').disabled) return;
    form.querySelector('.ssh-form-error').textContent = '';
    form.querySelector('fieldset').disabled = true;
    form.setAttribute('aria-busy', 'true');
    try { await action(); }
    catch (err) { if (dialog.alive()) form.querySelector('.ssh-form-error').textContent = err.message; }
    finally { form.querySelector('fieldset').disabled = false; form.removeAttribute('aria-busy'); }
  }

  function options(items, property) {
    return items.map(function (item) { return '<option value="' + esc(property ? item[property] : item) + '"></option>'; }).join('');
  }

  function edit(ctx, kind, item) {
    var isConnection = kind === 'connections';
    var initial = item || {};
    var body = '<div class="ssh-form-grid">' + field('label', '名称', 'text', 'required maxlength="128" autocomplete="off"');
    if (isConnection) {
      body += field('group', '分组', 'text', 'list="ssh-groups" maxlength="128" autocomplete="off"')
        + field('host', '主机地址 / IP', 'text', 'required maxlength="253" spellcheck="false" autocomplete="off"')
        + field('port', '端口', 'number', 'required min="1" max="65535" step="1"')
        + '</div><datalist id="ssh-groups">' + options(Array.from(new Set(ctx.data.connections.map(function (c) { return c.group; }).filter(Boolean)))) + '</datalist>'
        + '<div class="ssh-credential-block">' + field('keychainLabel', '关联密钥链', 'text', 'list="ssh-keychain-options" maxlength="128" autocomplete="off"')
        + '<datalist id="ssh-keychain-options">' + options(ctx.data.keychains, 'label') + '</datalist><p class="ssh-keychain-hint ssh-muted">选择已有密钥链，或输入新名称。留空时凭据仅保存在此书签。</p><div class="ssh-form-grid">';
    }
    body += field('username', '用户名', 'text', 'required maxlength="128" autocomplete="off" spellcheck="false"') + passwordField() + '</div>';
    if (isConnection) body += button('save-keychain', '保存密钥链') + '</div>';
    var dialog = modal(ctx, (item ? '编辑' : '添加') + (isConnection ? '书签' : '密钥链'), body);
    var form = dialog.form;
    var fields = form.elements;
    ['label', 'group', 'host', 'username', 'password'].forEach(function (name) { if (fields[name]) fields[name].value = initial[name] || ''; });
    if (isConnection) { fields.port.value = initial.port || 22; fields.keychainLabel.value = initial.keychainLabel || ''; }
    attachPassword(form);
    var selected = initial.keychainId ? { id: initial.keychainId, label: initial.keychainLabel, username: initial.username, password: initial.password } : null;
    var selectVersion = 0;
    var selecting = false;
    function keyPayload() { return { label: fields.keychainLabel.value.trim(), username: fields.username.value.trim(), password: fields.password.value }; }
    function hint() {
      form.querySelector('.ssh-keychain-hint').textContent = selected
        ? '此书签引用密钥链。修改账号密码后点击「保存密钥链」，会同步影响引用它的书签。'
        : '输入新名称后点击「保存」会同时创建密钥链；也可先点击「保存密钥链」单独保存。留空时凭据仅保存在此书签。';
    }
    if (isConnection) {
      hint();
      fields.keychainLabel.addEventListener('input', async function () {
        var version = ++selectVersion;
        selected = null;
        selecting = false;
        fields.username.readOnly = fields.password.readOnly = false;
        var label = fields.keychainLabel.value.trim().toLowerCase();
        var key = ctx.data.keychains.find(function (k) { return k.label.toLowerCase() === label; });
        hint();
        form.querySelector('.ssh-form-error').textContent = '';
        if (!key) return;
        selecting = true;
        fields.username.readOnly = fields.password.readOnly = true;
        try {
          var response = await apiClient().post('/api/ssh/keychains/' + encodeURIComponent(key.id) + '/credentials', {});
          if (!dialog.alive() || version !== selectVersion) return;
          selected = response.data;
          fields.username.value = selected.username;
          fields.password.value = selected.password;
          hint();
        } catch (err) { if (dialog.alive() && version === selectVersion) form.querySelector('.ssh-form-error').textContent = err.message; }
        finally { if (version === selectVersion) { selecting = false; fields.username.readOnly = fields.password.readOnly = false; } }
      });
      form.querySelector('[data-action="save-keychain"]').onclick = function () {
        formTask(dialog, async function () {
          if (selecting) throw new Error('正在读取密钥链，请稍后保存');
          var payload = keyPayload();
          if (!payload.label || !payload.username) throw new Error('请填写密钥链名称和用户名');
          var key = ctx.data.keychains.find(function (k) { return k.label.toLowerCase() === payload.label.toLowerCase(); });
          var response = key ? await apiClient().put('/api/ssh/keychains/' + encodeURIComponent(key.id), payload) : await apiClient().post('/api/ssh/keychains', payload);
          if (!dialog.alive()) return;
          selected = Object.assign({}, payload, { id: key ? key.id : response.data.id });
          hint();
          form.querySelector('.ssh-form-status').textContent = '密钥链已保存，可在「密钥链」页签查看。';
          await refresh(ctx);
        });
      };
    }
    form.onsubmit = function (event) {
      event.preventDefault();
      formTask(dialog, async function () {
        if (selecting) throw new Error('正在读取密钥链，请稍后保存');
        var payload = { label: fields.label.value.trim(), username: fields.username.value.trim(), password: fields.password.value };
        if (isConnection) {
          Object.assign(payload, { group: fields.group.value.trim(), host: fields.host.value.trim(), port: Number(fields.port.value), keychainId: null });
          if (selected) {
            if (payload.username !== selected.username || payload.password !== selected.password) {
              throw new Error('账号密码已修改，请先点击「保存密钥链」，或使用新的密钥链名称');
            }
            payload.keychainId = selected.id;
            delete payload.username; delete payload.password;
          } else if (fields.keychainLabel.value.trim()) payload.keychainLabel = fields.keychainLabel.value.trim();
        }
        if (item) await apiClient().put('/api/ssh/' + kind + '/' + encodeURIComponent(item.id), payload);
        else await apiClient().post('/api/ssh/' + kind, payload);
        if (!dialog.alive()) return;
        dialog.close();
        message(ctx, isConnection ? '书签已保存' : '密钥链已保存');
        await refresh(ctx);
      });
    };
  }

  function migrate(ctx, exporting) {
    var body = exporting
      ? field('path', '备份文件路径（面板服务所在电脑）', 'text', 'required spellcheck="false" autocomplete="off"')
      : field('file', '选择加密备份文件', 'file', 'required accept=".aes,.json.aes"');
    body += field('migrationPassword', exporting ? '迁移密码' : '迁移密码（Warp 本机 store 无需填写）', 'password', (exporting ? 'required ' : '') + 'maxlength="1024" autocomplete="new-password"');
    body += '<p class="ssh-muted">' + (exporting ? '使用迁移密码加密书签连接和密钥链，可在另一台电脑导入。请妥善保管密码。已有文件会被保留，请使用新文件名。' : '支持面板迁移备份和同一系统用户生成的 ~/.warp/ssh/ssh-store.json.aes。导入会替换当前电脑的数据，建议先导出当前数据。') + '</p>';
    if (!exporting) body += '<label class="ssh-replace"><input name="replace" type="checkbox" required> 我确认替换当前 SSH 书签数据</label>';
    var dialog = modal(ctx, exporting ? '导出 SSH 备份' : '导入 SSH 备份', body, exporting ? '导出' : '导入');
    var form = dialog.form;
    if (exporting) form.elements.path.value = '~/.ssh/ssh-store-export.json.aes';
    form.onsubmit = function (event) {
      event.preventDefault();
      formTask(dialog, async function () {
        var password = form.elements.migrationPassword.value;
        var result;
        if (exporting) result = await apiClient().post('/api/ssh/export', { path: form.elements.path.value.trim(), password: password });
        else {
          var file = form.elements.file.files[0];
          if (!file || file.size > 8 * 1024 * 1024) throw new Error('请选择不超过 8 MB 的加密备份文件');
          if (!form.elements.replace.checked) throw new Error('请先确认替换当前数据');
          result = await apiClient().post('/api/ssh/import', { backup: await file.text(), password: password, replace: true });
        }
        if (!dialog.alive()) return;
        dialog.close();
        message(ctx, exporting ? '备份已保存：' + result.data.path : '已导入 ' + result.data.connections + ' 个连接、' + result.data.keychains + ' 组密钥链');
        if (!exporting) await refresh(ctx);
      });
    };
  }

  function openHeaderMoreMenu(ctx, anchor) {
    if (ctx.closeMoreMenu) ctx.closeMoreMenu();
    if (window.ContextMenu && typeof window.ContextMenu.open === 'function') {
      window.ContextMenu.open({
        anchor: anchor,
        label: 'SSH 书签备份与迁移',
        items: [
          { label: '导入备份', icon: sshIcon('upload', 18), action: function () { migrate(ctx, false); } },
          { label: '导出备份', icon: sshIcon('file-text', 18), action: function () { migrate(ctx, true); } },
        ],
        returnFocus: anchor,
      });
      return;
    }
    var menu = document.createElement('div');
    menu.className = 'ssh-more-menu';
    menu.setAttribute('role', 'menu');
    menu.innerHTML = '<button type="button" role="menuitem" data-ssh-more="import">导入备份</button>'
      + '<button type="button" role="menuitem" data-ssh-more="export">导出备份</button>';
    var mobileMenu = isMobileViewport();
    var closeMenu = function (opts) {
      menu.remove();
      document.removeEventListener('click', onDocClick, true);
      document.removeEventListener('keydown', onMenuKeyDown, true);
      window.removeEventListener('hashchange', onMenuHashChange);
      if (mobileMenu && window.AnymuxBackStack && typeof window.AnymuxBackStack.remove === 'function') {
        window.AnymuxBackStack.remove('ssh-more-menu', {
          fromPopstate: Boolean(opts && opts.fromPopstate),
          syncHistory: opts ? opts.syncHistory : undefined,
        });
      }
      if (ctx.closeMoreMenu === closeMenu) ctx.closeMoreMenu = null;
      if (anchor) anchor.setAttribute('aria-expanded', 'false');
    };
    var onDocClick = function (ev) {
      if (!menu.contains(ev.target) && ev.target !== anchor) closeMenu();
    };
    var onMenuKeyDown = function (ev) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closeMenu();
        if (anchor && anchor.isConnected) anchor.focus();
      }
    };
    var onMenuHashChange = function () { closeMenu({ syncHistory: false }); };
    menu.addEventListener('click', function (ev) {
      var item = ev.target.closest('[data-ssh-more]');
      if (!item) return;
      var kind = item.dataset.sshMore;
      closeMenu({ syncHistory: false });
      migrate(ctx, kind === 'export');
    });
    anchor.parentElement.appendChild(menu);
    anchor.setAttribute('aria-expanded', 'true');
    ctx.closeMoreMenu = closeMenu;
    if (mobileMenu && window.AnymuxBackStack && typeof window.AnymuxBackStack.push === 'function') {
      window.AnymuxBackStack.push({
        id: 'ssh-more-menu',
        level: 3,
        label: '更多操作',
        onBack: function (info) { closeMenu({ fromPopstate: Boolean(info && info.source === 'popstate') }); },
      });
    }
    document.addEventListener('keydown', onMenuKeyDown, true);
    window.addEventListener('hashchange', onMenuHashChange);
    setTimeout(function () { document.addEventListener('click', onDocClick, true); }, 0);
  }

  async function render(container) {
    cleanup();
    var root = document.createElement('section');
    root.className = 'ssh-view';
    root.innerHTML = '<header class="ssh-header">'
      + '<div class="ssh-header-copy"><div class="ssh-eyebrow">' + sshIcon('key-round', 14) + '<span>快捷 SSH 书签</span></div>'
      + '<h1>快捷 SSH 书签</h1>'
      + '<p class="ssh-count ssh-muted">正在读取本地 SSH 书签库…</p></div>'
      + '<div class="ssh-actions">'
      + '<div class="ssh-actions-desktop">' + button('import', '导入') + button('export', '导出') + '</div>'
      + '<button type="button" class="btn ssh-header-more" data-action="more" aria-label="更多操作（导入与导出）" aria-haspopup="menu" aria-expanded="false">' + sshIcon('ellipsis', 20) + '</button>'
      + '</div></header>'
      + '<div class="ssh-tabbar"><div class="ssh-tabs" role="tablist" aria-label="快捷 SSH 书签"><button type="button" role="tab" data-tab="connections" class="active" aria-selected="true">连接</button><button type="button" role="tab" data-tab="keychains" aria-selected="false">密钥链</button></div><span class="ssh-encryption">AES-256-GCM · 本地加密</span></div>'
      + '<div class="ssh-toolbar"><input class="modal-input ssh-search" type="search" name="search" aria-label="搜索 SSH 书签或密钥链" placeholder="搜索名称、分组、主机或用户名…" autocomplete="off">' + button('add', '+ 添加书签', 'btn-primary') + '</div>'
      + '<p class="ssh-status" role="status" aria-live="polite"></p><div class="ssh-list"><p class="ssh-muted">正在加载…</p></div>';
    container.replaceChildren(root);
    var ctx = { root: root, data: { connections: [], keychains: [] }, loaded: false, loading: false, loadError: '', tab: 'connections', query: '', collapsed: new Set(), disposed: false, actionVersion: 0 };
    current = ctx;
    root.querySelector('[data-action="add"]').disabled = true;
    root.querySelector('[name="search"]').addEventListener('input', function (event) { ctx.query = event.target.value; drawList(ctx); });
    root.addEventListener('click', async function (event) {
      if (event.target.closest('.ssh-overlay')) return;
      var tab = event.target.closest('[data-tab]');
      if (tab) { ctx.actionVersion++; ctx.tab = tab.dataset.tab; ctx.query = ''; root.querySelector('[name="search"]').value = ''; drawList(ctx); return; }
      var btn = event.target.closest('[data-action]');
      if (!btn || btn.disabled) return;
      var actionVersion = ++ctx.actionVersion;
      var action = btn.dataset.action;
      var article = btn.closest('[data-id]');
      var id = article && article.dataset.id;
      if (action === 'more') {
        openHeaderMoreMenu(ctx, btn);
        return;
      }
      if (action.indexOf('delete-') === 0) {
        var isKey = action.endsWith('keychain');
        var list = isKey ? ctx.data.keychains : ctx.data.connections;
        var target = list.find(function (item) { return item.id === id; });
        var targetLabel = (target && target.label) || id || '';
        var ok = await confirmDelete(
          ctx,
          isKey ? '删除密钥链' : '删除 SSH 书签',
          isKey
            ? ('确定删除密钥链「' + targetLabel + '」？此操作不可撤销。')
            : ('确定删除快捷 SSH 书签「' + targetLabel + '」？此操作不可撤销。')
        );
        if (!ok || ctx.disposed) return;
      }
      btn.disabled = true;
      try {
        if (action === 'add') edit(ctx, ctx.tab);
        else if (action === 'import' || action === 'export') migrate(ctx, action === 'export');
        else if (action === 'retry') await refresh(ctx);
        else if (action === 'connect') {
          btn.textContent = '连接中…';
          var connection = ctx.data.connections.find(function (item) { return item.id === id; });
          await connectQuick(id, connection);
        } else {
          var kind = action.endsWith('keychain') ? 'keychains' : 'connections';
          if (action.startsWith('edit-')) {
            var detail = await apiClient().post('/api/ssh/' + kind + '/' + encodeURIComponent(id) + '/credentials', {});
            if (!ctx.disposed && actionVersion === ctx.actionVersion) edit(ctx, kind, detail.data);
          } else if (action.startsWith('delete-')) {
            await apiClient().delete('/api/ssh/' + kind + '/' + encodeURIComponent(id));
            message(ctx, kind === 'keychains' ? '密钥链已删除' : '书签已删除');
            await refresh(ctx);
          }
        }
      } catch (err) { if (action !== 'retry') message(ctx, err.message, true); }
      finally { btn.disabled = false; if (action === 'connect') btn.textContent = '连接'; }
    });
    try { await refresh(ctx); }
    catch (_err) { /* refresh displays the read error and retry control. */ }
  }

  return {
    render: render,
    cleanup: cleanup,
    listQuickConnections: listQuickConnections,
    getCachedQuickConnections: getCachedQuickConnections,
    connectQuick: connectQuick,
  };
})();
