/* global Blocks, PanelSlots, AppShell */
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

  function isMobileMode() {
    if (window.MobileUI && typeof window.MobileUI.isMobile === 'function') {
      return Boolean(window.MobileUI.isMobile());
    }
    return (window.innerWidth || 1280) < 768;
  }

  function resolveHostLabel(serverId) {
    var sid = serverId || 'local';
    if (window.AppShell && typeof window.AppShell.server === 'function') {
      var srv = window.AppShell.server(sid);
      if (srv && srv.name) return srv.name;
    }
    var st = window.Store && typeof window.Store.getState === 'function' ? window.Store.getState() : null;
    var fromStore = st && st.entities && st.entities.serversById && st.entities.serversById[sid];
    if (fromStore && fromStore.name) return fromStore.name;
    return sid === 'local' ? '本机' : sid;
  }

  function shellQuote(value) {
    return "'" + String(value || '').replace(/'/g, "'\\''") + "'";
  }

  function chevronLeftSvg() {
    if (window.AnymuxIcons && typeof window.AnymuxIcons.svg === 'function') {
      return window.AnymuxIcons.svg('chevron-left', { size: 16 });
    }
    return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
  }

  function resolveTerminalContext(serverId) {
    var ctx = (window.Blocks.ui.currentContext && window.Blocks.ui.currentContext()) || {};
    var sessionId = ctx.sessionId || (ctx.target && ctx.target.sessionId) || '';
    var paneId = ctx.paneId || (ctx.target && ctx.target.paneId) || '';
    if (!sessionId && window.TerminalTarget && (!window.TerminalTarget.serverId || window.TerminalTarget.serverId === serverId)) {
      sessionId = window.TerminalTarget.sessionId || '';
    }
    if (!paneId && window.state && window.state.currentPane) {
      paneId = window.state.currentPane;
    }
    var ws = window.AppShell && typeof window.AppShell.workspace === 'function' ? window.AppShell.workspace(serverId) : null;
    if (ws && Array.isArray(ws.sessions) && ws.sessions.length) {
      var activeSession = ws.sessions.find(function (s) { return s && (s.id === sessionId || s.active); }) || ws.sessions[0];
      if (!sessionId && activeSession && activeSession.id) sessionId = activeSession.id;
      if (!paneId && activeSession && Array.isArray(activeSession.windows)) {
        var activeWin = activeSession.windows.find(function (w) { return w && w.active; }) || activeSession.windows[0];
        var activePane = activeWin && Array.isArray(activeWin.panes)
          ? (activeWin.panes.find(function (p) { return p && p.active; }) || activeWin.panes[0])
          : null;
        if (activePane && activePane.id) paneId = activePane.id;
      }
    }
    return { sessionId: sessionId, paneId: paneId };
  }

  var activeClose = null;
  var lastUiState = {
    query: '',
    provider: '',
    scrollTop: 0,
  };

  function openSessionVaultModal() {
    if (activeClose) activeClose(false);
    var existing = document.getElementById('sv-modal-backdrop');
    if (existing) existing.remove();
    var prevFocus = document.activeElement;
    var serverId = (window.Blocks.ui.currentContext && window.Blocks.ui.currentContext().serverId) || (window.Api?.activeServerId?.() || 'local');
    var hostLabel = resolveHostLabel(serverId);
    var client = window.Blocks.ui.client(serverId);
    var mobile = isMobileMode();
    var MODAL_BACK_ID = 'session-vault-modal';
    var DETAIL_BACK_ID = 'session-vault-detail';
    var mobileDetailOpen = false;

    var backdrop = document.createElement('div');
    backdrop.id = 'sv-modal-backdrop';
    backdrop.className = 'ms-modal-backdrop';
    var modal = document.createElement('div');
    modal.className = 'ms-modal sv-modal' + (mobile ? ' is-mobile-master-detail' : '');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', '对话档案');
    modal.innerHTML = '<div class="sv-head"><div class="sv-head-title"><strong>对话档案</strong><span class="sv-host-pill" data-sv-host></span></div><button type="button" class="ms-btn" data-sv-close>关闭</button></div>'
      + '<div class="sv-summary" data-sv-summary>正在汇总用量…</div>'
      + '<div class="sv-controls">'
      + '<select class="ms-btn" data-sv-provider aria-label="筛选 Agent"><option value="">全部 Agent</option><option value="claude">Claude</option><option value="codex">Codex</option><option value="gemini">Gemini</option><option value="opencode">OpenCode</option></select>'
      + '<input type="search" class="sv-search" data-sv-query placeholder="搜索会话、路径或内容…" aria-label="搜索会话、路径或内容">'
      + '<button type="button" class="ms-btn" data-sv-reindex>重建索引</button>'
      + '</div>'
      + '<div class="sv-typo-banner" data-sv-typo hidden></div>'
      + '<div class="sv-main"><div class="sv-list" data-sv-list>加载中…</div><div class="sv-detail" data-sv-detail>选择左侧会话查看对话记录</div></div>';
    modal.querySelector('[data-sv-host]').textContent = '主机：' + hostLabel;
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);

    var searchSeq = 0;
    var detailSeq = 0;
    var searchTimer = null;
    var searchPending = false;
    var pushedDetailBack = false;
    var pendingRestoreScrollTop = lastUiState.scrollTop > 0 ? lastUiState.scrollTop : 0;
    var providerSelect = modal.querySelector('[data-sv-provider]');
    var searchInput = modal.querySelector('[data-sv-query]');
    var listEl = modal.querySelector('[data-sv-list]');
    if (providerSelect && lastUiState.provider) providerSelect.value = lastUiState.provider;
    if (searchInput && lastUiState.query) searchInput.value = lastUiState.query;
    if (listEl) {
      listEl.addEventListener('scroll', function () {
        if (!pendingRestoreScrollTop) {
          lastUiState.scrollTop = listEl.scrollTop;
        }
      });
    }

    function clearSearchTimer() {
      if (searchTimer !== null) {
        clearTimeout(searchTimer);
        searchTimer = null;
      }
    }

    function closeMobileDetail(opts) {
      var wasOpen = mobileDetailOpen || pushedDetailBack || modal.classList.contains('is-mobile-detail-open');
      mobileDetailOpen = false;
      pushedDetailBack = false;
      modal.classList.remove('is-mobile-detail-open');
      if (wasOpen && window.AnymuxBackStack && typeof window.AnymuxBackStack.remove === 'function') {
        window.AnymuxBackStack.remove(DETAIL_BACK_ID, {
          fromPopstate: Boolean(opts && opts.fromPopstate),
          syncHistory: opts ? opts.syncHistory : undefined,
        });
      }
    }

    function openMobileDetail() {
      if (!isMobileMode()) return;
      modal.classList.add('is-mobile-master-detail', 'is-mobile-detail-open');
      mobileDetailOpen = true;
      if (window.AnymuxBackStack && typeof window.AnymuxBackStack.push === 'function') {
        var pushed = window.AnymuxBackStack.push({
          id: DETAIL_BACK_ID,
          level: 3,
          label: '返回列表',
          onBack: function () { closeMobileDetail({ fromPopstate: true }); },
        });
        if (pushed !== false) pushedDetailBack = true;
      }
    }

    function makeMobileDetailBar() {
      var bar = document.createElement('div');
      bar.className = 'sv-mobile-detail-bar';
      var backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'ms-btn sv-mobile-back-btn';
      backBtn.setAttribute('data-sv-back', '');
      backBtn.innerHTML = chevronLeftSvg() + '<span>返回列表</span>';
      backBtn.addEventListener('click', function () { closeMobileDetail(); });
      bar.appendChild(backBtn);
      return bar;
    }

    function onKeyDown(e) {
      if (window.CommandPalette?.isOpen?.() || document.querySelector('.cmd-palette-overlay, .modal-overlay, .blk-dialog-overlay')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (mobileDetailOpen) {
          closeMobileDetail();
          return;
        }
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
      clearSearchTimer();
      searchSeq += 1;
      detailSeq += 1;
      var fromPopstate = Boolean(opts && opts.fromPopstate);
      var syncHistory = opts ? opts.syncHistory : undefined;
      var hadDetail = mobileDetailOpen || pushedDetailBack || modal.classList.contains('is-mobile-detail-open');
      mobileDetailOpen = false;
      pushedDetailBack = false;
      modal.classList.remove('is-mobile-detail-open');
      if (window.AnymuxBackStack) {
        if (hadDetail && typeof window.AnymuxBackStack.removeMatching === 'function') {
          window.AnymuxBackStack.removeMatching(function (entry) {
            return entry && (entry.id === DETAIL_BACK_ID || entry.id === MODAL_BACK_ID);
          }, { fromPopstate: fromPopstate, syncHistory: syncHistory });
        } else if (typeof window.AnymuxBackStack.remove === 'function') {
          if (hadDetail) window.AnymuxBackStack.remove(DETAIL_BACK_ID, { fromPopstate: fromPopstate, syncHistory: syncHistory });
          window.AnymuxBackStack.remove(MODAL_BACK_ID, { fromPopstate: fromPopstate, syncHistory: syncHistory });
        }
      }
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('hashchange', onHashChange);
      if (activeClose === close) activeClose = null;
      if (searchInput) lastUiState.query = searchInput.value;
      if (providerSelect) lastUiState.provider = providerSelect.value;
      if (listEl && !pendingRestoreScrollTop && (listEl.querySelector('.sv-item') || listEl.scrollTop > 0)) {
        lastUiState.scrollTop = listEl.scrollTop;
      }
      backdrop.remove();
      if (restoreFocus !== false && !isMobileMode() && prevFocus && prevFocus.isConnected && typeof prevFocus.focus === 'function') prevFocus.focus();
    }
    activeClose = close;
    if (mobile && window.AnymuxBackStack && typeof window.AnymuxBackStack.push === 'function') {
      window.AnymuxBackStack.push({
        id: MODAL_BACK_ID,
        level: 3,
        label: '对话档案',
        onBack: function () { close(false, { fromPopstate: true }); },
      });
    }
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('hashchange', onHashChange);
    modal.querySelector('[data-sv-close]').addEventListener('click', function () { close(); });
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) close(); });

    if (searchInput && !mobile) searchInput.focus();

    var summaryEl = modal.querySelector('[data-sv-summary]');
    function loadSummary() {
      client.get('/api/session-vault/summary').then(function (sum) {
        if (!backdrop.isConnected) return;
        summaryEl.innerHTML = '<span class="sv-chip">总会话 ' + (sum.totalSessions || 0) + '</span>'
          + '<span class="sv-chip">输入 ' + Number(sum.totalInputTokens || 0).toLocaleString() + '</span>'
          + '<span class="sv-chip">输出 ' + Number(sum.totalOutputTokens || 0).toLocaleString() + '</span>'
          + '<span class="sv-chip">Claude ' + (sum.byProvider?.claude?.sessions || 0)
          + ' · Codex ' + (sum.byProvider?.codex?.sessions || 0)
          + ' · Gemini ' + (sum.byProvider?.gemini?.sessions || 0)
          + ' · OpenCode ' + (sum.byProvider?.opencode?.sessions || 0) + '</span>';
      }).catch(function () {
        if (!backdrop.isConnected) return;
        summaryEl.replaceChildren();
        var err = document.createElement('span');
        err.setAttribute('role', 'alert');
        err.textContent = '用量读取失败';
        var retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'ms-btn';
        retry.textContent = '重试';
        retry.style.marginLeft = '8px';
        retry.addEventListener('click', loadSummary);
        summaryEl.append(err, retry);
      });
    }
    loadSummary();

    function appendMarkedSnippet(el, snippet) {
      var text = String(snippet || '');
      var parts = text.split(/(<mark>[\s\S]*?<\/mark>)/g);
      parts.forEach(function (part) {
        if (part.indexOf('<mark>') === 0 && part.slice(-7) === '</mark>') {
          var mark = document.createElement('mark');
          mark.textContent = part.slice(6, -7);
          el.appendChild(mark);
        } else if (part) {
          el.appendChild(document.createTextNode(part));
        }
      });
    }

    function resumeInNewPane(session, resumeCmd, btn) {
      if (!resumeCmd) {
        window.AppShell?.toast?.('该会话暂无可用恢复命令');
        return;
      }
      if (btn && btn.disabled) return;
      if (btn) btn.disabled = true;
      var fullCmd = session.cwd ? ('cd ' + shellQuote(session.cwd) + ' && ' + resumeCmd) : resumeCmd;
      var termCtx = resolveTerminalContext(serverId);
      var launchPromise;
      if (termCtx.sessionId) {
        launchPromise = client.post('/api/workspace/sessions/' + encodeURIComponent(termCtx.sessionId) + '/windows', {
          name: (session.provider || 'resume').slice(0, 20),
        }).then(function (created) {
          var newWindowId = created && created.id ? created.id : '';
          var targetPaneId = (created && created.paneId)
            || (created && Array.isArray(created.panes) && created.panes[0] && created.panes[0].id)
            || termCtx.paneId;
          if (!targetPaneId) {
            window._copyToClipboard?.(fullCmd);
            window.AppShell?.toast?.('已新建窗口并复制恢复命令');
            return { sessionId: termCtx.sessionId, windowId: newWindowId, paneId: '' };
          }
          return client.post('/api/agent-docs/prefill', { paneId: targetPaneId, text: fullCmd }).then(function () {
            window.AppShell?.toast?.('已在新终端窗格填入恢复命令');
            return { sessionId: termCtx.sessionId, windowId: newWindowId, paneId: targetPaneId };
          });
        });
      } else if (termCtx.paneId) {
        launchPromise = client.post('/api/agent-docs/prefill', { paneId: termCtx.paneId, text: fullCmd }).then(function () {
          window.AppShell?.toast?.('已在当前终端窗格填入恢复命令');
          return { sessionId: '', windowId: '', paneId: termCtx.paneId };
        });
      } else {
        window._copyToClipboard?.(fullCmd);
        window.AppShell?.toast?.('未找到活跃终端，已复制恢复命令');
        if (btn && btn.isConnected) btn.disabled = false;
        return;
      }
      launchPromise.then(function (dest) {
        if (window.MsApp && typeof window.MsApp.refreshWorkspace === 'function') {
          window.MsApp.refreshWorkspace(serverId);
        }
        close(false);
        if (dest && dest.sessionId && dest.windowId && window.Router && typeof window.Router.go === 'function') {
          var params = { serverId: serverId, sessionId: dest.sessionId, windowId: dest.windowId };
          if (dest.paneId) params.paneId = dest.paneId;
          window.Router.go({ name: 'terminal', params: params });
        }
      }).catch(function (err) {
        window.AppShell?.toast?.('恢复失败：' + (err && err.message ? err.message : ''));
      }).finally(function () {
        if (btn && btn.isConnected) btn.disabled = false;
      });
    }

    function loadDetail(session) {
      var seq = ++detailSeq;
      openMobileDetail();
      var detail = modal.querySelector('[data-sv-detail]');
      var sessionId = session.id || session.session_id;
      var resumeCmd = session.resumeCommand || session.resume_command || '';
      detail.replaceChildren(makeMobileDetailBar(), document.createTextNode('正在读取会话内容…'));
      client.get('/api/session-vault/sessions/' + encodeURIComponent(session.provider) + '/' + encodeURIComponent(sessionId)).then(function (data) {
        if (seq !== detailSeq || !backdrop.isConnected) return;
        detail.replaceChildren(makeMobileDetailBar());
        var effectiveResumeCmd = resumeCmd || (data && data.session && (data.session.resumeCommand || data.session.resume_command)) || '';
        var top = document.createElement('div');
        top.className = 'sv-detail-head';
        var info = document.createElement('span');
        info.className = 'sv-detail-info';
        info.textContent = session.provider.toUpperCase() + ' · ' + (session.cwd || '未知目录');
        var btns = document.createElement('div');
        btns.className = 'sv-detail-actions';
        var resumeBtn = document.createElement('button');
        resumeBtn.type = 'button';
        resumeBtn.className = 'ms-btn primary';
        resumeBtn.setAttribute('data-sv-resume', '');
        resumeBtn.textContent = '在新终端窗格恢复';
        resumeBtn.disabled = !effectiveResumeCmd;
        resumeBtn.addEventListener('click', function () {
          resumeInNewPane(session, effectiveResumeCmd, resumeBtn);
        });
        var copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'ms-btn';
        copyBtn.textContent = '复制恢复命令';
        copyBtn.addEventListener('click', function () {
          window._copyToClipboard?.(effectiveResumeCmd);
          window.AppShell?.toast?.('已复制：' + effectiveResumeCmd);
        });
        var handoffBtn = document.createElement('button');
        handoffBtn.type = 'button';
        handoffBtn.className = 'ms-btn';
        handoffBtn.textContent = '复制交接 Prompt';
        handoffBtn.addEventListener('click', function () {
          if (handoffBtn.disabled) return;
          handoffBtn.disabled = true;
          client.get('/api/session-vault/sessions/' + encodeURIComponent(session.provider) + '/' + encodeURIComponent(sessionId) + '/handoff')
            .then(function (res) {
              window._copyToClipboard?.(res.prompt || '');
              window.AppShell?.toast?.('已生成并复制跨 Agent 交接上下文');
            })
            .catch(function (err) { window.AppShell?.toast?.('生成失败：' + (err.message || '')); })
            .finally(function () { if (handoffBtn.isConnected) handoffBtn.disabled = false; });
        });
        btns.append(resumeBtn, copyBtn, handoffBtn);
        top.append(info, btns);
        detail.appendChild(top);
        (data.turns || []).forEach(function (turn) {
          var box = document.createElement('div');
          box.className = 'sv-turn ' + (turn.role === 'user' ? 'is-user' : '');
          box.textContent = (turn.role === 'user' ? '[用户] ' : '[助手] ') + turn.text;
          detail.appendChild(box);
        });
      }).catch(function (err) {
        if (seq !== detailSeq || !backdrop.isConnected) return;
        detail.replaceChildren(makeMobileDetailBar());
        var errBox = document.createElement('div');
        errBox.setAttribute('role', 'alert');
        var msg = document.createElement('span');
        msg.textContent = '读取失败：' + (err.message || '');
        var retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'ms-btn';
        retry.textContent = '重试';
        retry.style.marginLeft = '8px';
        retry.addEventListener('click', function () { loadDetail(session); });
        errBox.append(msg, retry);
        detail.appendChild(errBox);
      });
    }

    function markListStale() {
      searchPending = true;
      var list = modal.querySelector('[data-sv-list]');
      if (!list) return;
      list.dataset.svStale = '1';
      list.querySelectorAll('.sv-item').forEach(function (btn) {
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
      });
    }

    function clearListStale(list) {
      searchPending = false;
      if (list) delete list.dataset.svStale;
    }

    function refreshList() {
      clearSearchTimer();
      markListStale();
      var seq = ++searchSeq;
      var provider = modal.querySelector('[data-sv-provider]').value;
      var q = modal.querySelector('[data-sv-query]').value.trim();
      var list = modal.querySelector('[data-sv-list]');
      var typoEl = modal.querySelector('[data-sv-typo]');
      var endpoint = q ? '/api/session-vault/search' : '/api/session-vault/sessions';
      client.get(endpoint, { provider: provider, q: q, limit: 60 }).then(function (res) {
        if (seq !== searchSeq || !backdrop.isConnected) return;
        clearListStale(list);
        var sessions = res.results || res.sessions || [];
        if (typoEl) {
          if (res.correctedQuery) {
            typoEl.hidden = false;
            typoEl.textContent = '未命中原词，已自动纠错检索：' + res.correctedQuery;
          } else {
            typoEl.hidden = true;
            typoEl.textContent = '';
          }
        }
        list.replaceChildren();
        if (!sessions.length) { list.textContent = '没有匹配的会话记录。'; return; }
        sessions.forEach(function (s) {
          var item = document.createElement('button');
          item.type = 'button';
          item.className = 'sv-item';
          var titleEl = document.createElement('div');
          titleEl.className = 'sv-item-title';
          titleEl.textContent = s.title;
          var metaEl = document.createElement('div');
          metaEl.className = 'sv-item-meta';
          var leftMeta = document.createElement('span');
          leftMeta.textContent = s.provider + (s.forkCount ? (' · +' + s.forkCount + ' 分支') : '');
          var rightMeta = document.createElement('span');
          rightMeta.textContent = s.model || '';
          metaEl.append(leftMeta, rightMeta);
          item.append(titleEl, metaEl);
          if (s.snippet) {
            var snipEl = document.createElement('div');
            snipEl.className = 'sv-snippet';
            appendMarkedSnippet(snipEl, s.snippet);
            item.appendChild(snipEl);
          }
          item.addEventListener('click', function () {
            if (searchPending || item.disabled || list.dataset.svStale === '1') return;
            list.querySelectorAll('.sv-item.active').forEach(function (n) { n.classList.remove('active'); });
            item.classList.add('active');
            loadDetail(s);
          });
          list.appendChild(item);
        });
        if (pendingRestoreScrollTop > 0) {
          list.scrollTop = pendingRestoreScrollTop;
          lastUiState.scrollTop = list.scrollTop || pendingRestoreScrollTop;
          pendingRestoreScrollTop = 0;
        }
      }).catch(function (err) {
        if (seq !== searchSeq || !backdrop.isConnected) return;
        clearListStale(list);
        list.replaceChildren();
        var errBox = document.createElement('div');
        errBox.setAttribute('role', 'alert');
        var msg = document.createElement('span');
        msg.textContent = '加载失败：' + (err.message || '');
        var retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'ms-btn';
        retry.textContent = '重试';
        retry.style.marginLeft = '8px';
        retry.addEventListener('click', refreshList);
        errBox.append(msg, retry);
        list.appendChild(errBox);
      });
    }

    function scheduleSearch() {
      clearSearchTimer();
      ++searchSeq;
      markListStale();
      searchTimer = setTimeout(function () {
        searchTimer = null;
        refreshList();
      }, 200);
    }

    modal.querySelector('[data-sv-provider]').addEventListener('change', function () {
      lastUiState.provider = providerSelect.value;
      lastUiState.scrollTop = 0;
      pendingRestoreScrollTop = 0;
      if (listEl) listEl.scrollTop = 0;
      refreshList();
    });
    modal.querySelector('[data-sv-query]').addEventListener('input', function () {
      lastUiState.query = searchInput.value;
      lastUiState.scrollTop = 0;
      pendingRestoreScrollTop = 0;
      if (listEl) listEl.scrollTop = 0;
      scheduleSearch();
    });
    modal.querySelector('[data-sv-query]').addEventListener('change', function () {
      if (searchInput.value === lastUiState.query) return;
      lastUiState.query = searchInput.value;
      lastUiState.scrollTop = 0;
      pendingRestoreScrollTop = 0;
      if (listEl) listEl.scrollTop = 0;
      scheduleSearch();
    });
    modal.querySelector('[data-sv-query]').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        lastUiState.query = searchInput.value;
        lastUiState.scrollTop = 0;
        pendingRestoreScrollTop = 0;
        if (listEl) listEl.scrollTop = 0;
        refreshList();
      }
    });
    var reindexBtn = modal.querySelector('[data-sv-reindex]');
    reindexBtn.addEventListener('click', function () {
      if (reindexBtn.disabled) return;
      reindexBtn.disabled = true;
      client.post('/api/session-vault/index', {}).then(function (stats) {
        window.AppShell?.toast?.('索引已更新：' + (stats.indexed || 0) + ' 个会话');
        loadSummary();
        refreshList();
      }).catch(function (err) {
        window.AppShell?.toast?.('索引失败：' + (err.message || ''));
      }).finally(function () {
        if (reindexBtn.isConnected) reindexBtn.disabled = false;
      });
    });
    refreshList();
  }

  PanelSlots.commands.register({
    id: 'session-vault',
    order: 26,
    group: 'block',
    title: '会话档案',
    icon: 'history',
    run: openSessionVaultModal,
    keywords: 'session vault transcript history usage claude codex gemini 会话 历史 用量 档案',
  });
})();
