/* global window, document, Api, Auth, AnymuxTeamModel */
(function (global) {
  'use strict';

  var doc = typeof document !== 'undefined' ? document : null;
  var Model = global.AnymuxTeamModel || null;

  var ICONS = {
    team: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="7" r="3"/><path d="M3 20c0-3.2 2.7-5 6-5s6 1.8 6 5"/><circle cx="17.5" cy="9" r="2.2"/><path d="M16 15.3c2.3.4 4.5 1.8 4.5 4.7"/></svg>',
    chevDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
    splitRight: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/></svg>',
    splitBottom: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 12h18"/></svg>',
    collapse: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 10 7-7M14 10h6M14 10V4M10 14l-7 7M10 14H4M10 14v6"/></svg>',
    stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  };

  var state = {
    workers: [],
    gates: [],
    openPopoverPaneId: null,
    frozenOrder: null,
    activePendingIndexByPane: new Map(),
    composeTargetByPane: new Map(),
    composeDraftByPane: new Map(),
  };

  var _syncing = false;
  var _observer = null;
  var _refreshTimer = null;

  function activeServerId() {
    return (typeof global.Api !== 'undefined' && global.Api.activeServerId) ? global.Api.activeServerId() : 'local';
  }

  function buildUrl(path) {
    var sid = activeServerId();
    if (typeof global.Api !== 'undefined' && global.Api.nodeUrl) {
      return global.Api.nodeUrl(sid, path);
    }
    return path;
  }

  function requestJson(method, path, body) {
    if (typeof global.fetch !== 'function') return Promise.resolve({ success: false, data: null });
    var headers = Object.assign(
      {},
      (typeof global.Auth !== 'undefined' && global.Auth.headers) ? global.Auth.headers() : {},
      body !== undefined ? { 'Content-Type': 'application/json' } : {},
    );
    var opts = { method: method, headers: headers };
    if (body !== undefined) opts.body = JSON.stringify(body);
    return global.fetch(buildUrl(path), opts).then(function (res) {
      return res.json().then(function (payload) {
        if (!res.ok) {
          throw new Error((payload && payload.error && payload.error.message) || payload?.error || ('HTTP ' + res.status));
        }
        return payload && payload.data !== undefined ? payload.data : payload;
      });
    });
  }

  function worktreeLabel(wtPath) {
    if (!wtPath) return 'current';
    var parts = String(wtPath).replace(/\/+$/, '').split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : 'worktree';
  }

  function workersForPane(paneId) {
    return state.workers.filter(function (w) {
      return w && !w.settled_at && w.state !== 'stopped' && w.parent_pane_id === paneId;
    });
  }

  function gatesForPane(paneId, paneWorkers) {
    var dispatchIds = new Set(paneWorkers.map(function (w) { return w.id; }));
    var workerPaneIds = new Set(paneWorkers.map(function (w) { return w.pane_id; }).filter(Boolean));
    var runIds = new Set(paneWorkers.map(function (w) { return w.run_id; }).filter(Boolean));
    return state.gates.filter(function (g) {
      if (!g || g.status !== 'pending') return false;
      if (g.pane_id && (g.pane_id === paneId || workerPaneIds.has(g.pane_id))) return true;
      if (g.dispatch_id && dispatchIds.has(g.dispatch_id)) return true;
      if (g.run_id && runIds.has(g.run_id)) return true;
      return false;
    });
  }

  function makeIconBtn(cls, title, svg, onClick) {
    var btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'am-slot-icon-btn ' + (cls || '');
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.innerHTML = svg;
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      onClick(e);
    });
    return btn;
  }

  function emitSnapshot() {
    if (typeof global.dispatchEvent === 'function' && typeof global.CustomEvent === 'function') {
      global.dispatchEvent(new global.CustomEvent('anymux:team-snapshot', {
        detail: getSnapshot(),
      }));
    }
  }

  function performAction(action, payload) {
    payload = payload || {};
    var p = Promise.resolve();
    if (action === 'join') {
      var worker = payload.worker;
      if (!worker) return p;
      var joinDirection = payload.direction === 'bottom' ? 'bottom' : 'right';
      try {
        global.dispatchEvent(new global.CustomEvent('anymux:team-split-intent', {
          detail: {
            workerId: worker.id,
            paneId: worker.pane_id || '',
            direction: joinDirection,
            targetPaneId: payload.targetPaneId || '',
          },
        }));
      } catch {}
      return requestJson('POST', '/api/orchestration/workers/' + encodeURIComponent(worker.id) + '/join', {
        direction: joinDirection,
        ...(payload.targetPaneId ? { targetPaneId: payload.targetPaneId } : {}),
      }).then(function () { return refresh(); });
    }
    if (action === 'break') {
      var wBreak = payload.worker;
      if (!wBreak) return p;
      return requestJson('POST', '/api/orchestration/workers/' + encodeURIComponent(wBreak.id) + '/break', {})
        .then(function () { return refresh(); });
    }
    if (action === 'approve') {
      var wApp = payload.worker;
      if (!wApp) return p;
      return requestJson('POST', '/api/orchestration/workers/' + encodeURIComponent(wApp.id) + '/approve', {
        allow: payload.allow !== false,
        ...(payload.key ? { key: payload.key } : {}),
      }).then(function () { return refresh(); });
    }
    if (action === 'stop') {
      var wStop = payload.worker;
      if (!wStop) return p;
      return requestJson('POST', '/api/orchestration/workers/' + encodeURIComponent(wStop.id) + '/stop', {
        killPane: payload.killPane !== false,
      }).then(function () { return refresh(); });
    }
    if (action === 'resolve-gate') {
      var gate = payload.gate;
      if (!gate) return p;
      return requestJson('POST', '/api/orchestration/gates/' + encodeURIComponent(gate.id) + '/resolve', {
        chosenOption: payload.choice || '',
      }).then(function () { return refresh(); });
    }
    if (action === 'send-mail') {
      var toAddr = payload.to || '@all';
      var body = String(payload.body || '').trim();
      if (!body) return p;
      return requestJson('POST', '/api/orchestration/mail/send', {
        to: toAddr,
        ...(payload.fromPaneId ? { from: 'pane:' + payload.fromPaneId } : {}),
        type: 'message',
        body: body,
      }).then(function () { return refresh(); });
    }
    if (action === 'break-all') {
      var splitList = (payload.workers || []).filter(function (w) { return w.place_mode === 'split-right' || w.place_mode === 'split-bottom'; });
      return Promise.all(splitList.map(function (w) {
        return requestJson('POST', '/api/orchestration/workers/' + encodeURIComponent(w.id) + '/break', {}).catch(function () {});
      })).then(function () { return refresh(); });
    }
    if (action === 'clear-done') {
      var doneList = (payload.workers || []).filter(function (w) { return Model.normalizeWorkerStatus(w) === 'done'; });
      return Promise.all(doneList.map(function (w) {
        var inSplit = w.place_mode === 'split-right' || w.place_mode === 'split-bottom';
        return requestJson('POST', '/api/orchestration/workers/' + encodeURIComponent(w.id) + '/stop', { killPane: !inSplit }).catch(function () {});
      })).then(function () { return refresh(); });
    }
    if (action === 'stop-all') {
      return Promise.all((payload.workers || []).map(function (w) {
        return requestJson('POST', '/api/orchestration/workers/' + encodeURIComponent(w.id) + '/stop', { killPane: true }).catch(function () {});
      })).then(function () {
        state.openPopoverPaneId = null;
        state.frozenOrder = null;
        return refresh();
      });
    }
    return p;
  }

  function renderHeaderPill(paneEl, railEl, paneWorkers, summary) {
    var actionsEl = railEl.querySelector('.pane-actions');
    var existing = railEl.querySelector('.am-header-pill');
    if (summary.total === 0 && summary.pendingItems.length === 0) {
      if (existing) existing.remove();
      railEl.classList.remove('has-team');
      return;
    }

    railEl.classList.add('has-team');
    var paneId = paneEl.dataset.paneId;
    var isOpen = state.openPopoverPaneId === paneId;

    var pill = doc.createElement('button');
    pill.type = 'button';
    pill.className = 'am-header-pill' + (summary.hasAttention ? ' is-needs-you' : '');
    pill.dataset.paneId = paneId;
    pill.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    pill.setAttribute('aria-controls', 'am-roster-popover-' + paneId.replace('%', ''));
    pill.title = '子 Agent 团队';

    var ico = doc.createElement('span');
    ico.className = 'am-tp-ico';
    ico.innerHTML = ICONS.team;

    var full = doc.createElement('span');
    full.className = 'am-tp-full';
    [
      ['needs_you', 'needs_you'],
      ['failed', 'failed'],
      ['working', 'working'],
      ['done', 'done'],
      ['idle', 'idle'],
    ].forEach(function (pair) {
      var st = pair[0];
      var c = summary.counts[st] || 0;
      if (!c) return;
      var item = doc.createElement('span');
      item.className = 'am-header-pill-item';
      var dot = doc.createElement('span');
      dot.className = 'am-dot ' + st;
      var count = doc.createElement('span');
      count.textContent = String(c);
      item.append(dot, count);
      full.append(item);
    });
    if (!full.childElementCount) {
      var gateCount = summary.pendingItems.length;
      var gSpan = doc.createElement('span');
      gSpan.textContent = gateCount ? (gateCount + '!' ) : '0';
      full.append(gSpan);
    }

    var compact = doc.createElement('span');
    compact.className = 'am-tp-compact';
    var totalSpan = doc.createElement('span');
    totalSpan.textContent = String(summary.total || summary.pendingItems.length);
    compact.append(totalSpan);
    if (summary.counts.needs_you > 0) {
      var wDot = doc.createElement('span');
      wDot.className = 'am-dot needs_you';
      var wNum = doc.createElement('span');
      wNum.textContent = String(summary.counts.needs_you);
      compact.append(wDot, wNum);
    }

    var mini = doc.createElement('span');
    mini.className = 'am-tp-mini';
    mini.textContent = summary.counts.needs_you > 0
      ? (summary.total + '·' + summary.counts.needs_you + '!')
      : String(summary.total || summary.pendingItems.length);

    var chev = doc.createElement('span');
    chev.className = 'am-header-pill-chev';
    chev.innerHTML = ICONS.chevDown;

    pill.append(ico, full, compact, mini, chev);
    pill.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (state.openPopoverPaneId === paneId) {
        state.openPopoverPaneId = null;
        state.frozenOrder = null;
      } else {
        state.openPopoverPaneId = paneId;
        state.frozenOrder = null;
      }
      syncDom();
    });

    if (existing) {
      existing.replaceWith(pill);
    } else if (actionsEl && actionsEl.parentElement === railEl) {
      railEl.insertBefore(pill, actionsEl);
    } else {
      railEl.append(pill);
    }
  }

  function renderRosterPopover(paneEl, paneWorkers, summary) {
    var paneId = paneEl.dataset.paneId;
    var existing = paneEl.querySelector('.am-roster-popover');
    if (state.openPopoverPaneId !== paneId || (paneWorkers.length === 0 && summary.pendingItems.length === 0)) {
      if (existing) existing.remove();
      return;
    }

    // Preserve active compose draft & cursor focus if user is currently typing
    var prevInput = existing ? existing.querySelector('.am-compose-input') : null;
    var prevWasFocused = Boolean(prevInput && doc.activeElement === prevInput);
    if (prevInput) state.composeDraftByPane.set(paneId, prevInput.value);

    var pop = doc.createElement('section');
    pop.id = 'am-roster-popover-' + paneId.replace('%', '');
    pop.className = 'am-roster-popover';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '子 Agent 团队');

    var ordered = Model.sortWorkers(paneWorkers, { frozenOrder: state.frozenOrder });
    pop.addEventListener('pointerdown', function () {
      if (!state.frozenOrder) {
        state.frozenOrder = ordered.map(function (w) { return w.id; });
      }
    });

    var head = doc.createElement('div');
    head.className = 'am-roster-head';
    var title = doc.createElement('strong');
    title.textContent = '团队 (' + paneWorkers.length + ')';
    var tools = doc.createElement('div');
    tools.className = 'am-roster-tools';

    if (summary.hasSplit) {
      var breakAllBtn = doc.createElement('button');
      breakAllBtn.type = 'button';
      breakAllBtn.className = 'am-tool-btn';
      breakAllBtn.textContent = '全部收回';
      breakAllBtn.addEventListener('click', function () {
        performAction('break-all', { workers: paneWorkers });
      });
      tools.append(breakAllBtn);
    }
    if (summary.counts.done > 0) {
      var clearDoneBtn = doc.createElement('button');
      clearDoneBtn.type = 'button';
      clearDoneBtn.className = 'am-tool-btn';
      clearDoneBtn.textContent = '清已完';
      clearDoneBtn.addEventListener('click', function () {
        performAction('clear-done', { workers: paneWorkers });
      });
      tools.append(clearDoneBtn);
    }
    if (paneWorkers.length > 0) {
      var stopAllBtn = doc.createElement('button');
      stopAllBtn.type = 'button';
      stopAllBtn.className = 'am-tool-btn is-danger';
      stopAllBtn.textContent = '全部停止';
      stopAllBtn.addEventListener('click', function () {
        performAction('stop-all', { workers: paneWorkers });
      });
      tools.append(stopAllBtn);
    }
    head.append(title, tools);

    var list = doc.createElement('div');
    list.className = 'am-roster-list';

    ordered.forEach(function (w) {
      var st = Model.normalizeWorkerStatus(w);
      var row = doc.createElement('div');
      row.className = 'am-roster-row' + (st === 'needs_you' ? ' is-needs-you' : '');
      row.dataset.workerId = w.id;

      var top = doc.createElement('div');
      top.className = 'am-roster-row-top';

      var dot = doc.createElement('span');
      dot.className = 'am-dot ' + st;
      var nameEl = doc.createElement('span');
      nameEl.className = 'am-roster-name';
      nameEl.textContent = w.name || w.id;

      var badge = doc.createElement('span');
      badge.className = 'am-roster-badge';
      badge.textContent = worktreeLabel(w.worktree_path) + (w.agent_type ? ' · ' + w.agent_type : '');

      var rowBtns = doc.createElement('div');
      rowBtns.className = 'am-roster-row-actions';

      var isRight = w.place_mode === 'split-right';
      var isBottom = w.place_mode === 'split-bottom';

      var rightBtn = makeIconBtn(isRight ? 'is-active' : '', '向右拉入分屏', ICONS.splitRight, function () {
        performAction('join', { worker: w, direction: 'right', targetPaneId: paneId });
      });
      rightBtn.dataset.teamAction = 'join-right';

      var bottomBtn = makeIconBtn(isBottom ? 'is-active' : '', '向下拉入分屏', ICONS.splitBottom, function () {
        performAction('join', { worker: w, direction: 'bottom', targetPaneId: paneId });
      });
      bottomBtn.dataset.teamAction = 'join-bottom';

      rowBtns.append(rightBtn, bottomBtn);

      if (isRight || isBottom) {
        var colBtn = makeIconBtn('', '收回到后台', ICONS.collapse, function () {
          performAction('break', { worker: w });
        });
        colBtn.dataset.teamAction = 'break';
        rowBtns.append(colBtn);
      }

      var stopBtn = makeIconBtn('', '停止并关闭', ICONS.stop, function () {
        performAction('stop', { worker: w });
      });
      stopBtn.dataset.teamAction = 'stop';
      rowBtns.append(stopBtn);

      top.append(dot, nameEl, badge, rowBtns);
      row.append(top);

      var summaryText = w.checkpoint_text || w.agentStatus?.prompt || w.agentStatus?.lastMessage || '';
      if (summaryText) {
        var sub = doc.createElement('div');
        sub.className = 'am-roster-sub';
        sub.textContent = summaryText;
        row.append(sub);
      }

      if (st === 'needs_you') {
        var bar = doc.createElement('div');
        bar.className = 'am-roster-inline-actions';
        var allowBtn = doc.createElement('button');
        allowBtn.type = 'button';
        allowBtn.className = 'am-btn is-primary';
        allowBtn.textContent = '允许';
        allowBtn.addEventListener('click', function () {
          performAction('approve', { worker: w, allow: true });
        });
        var denyBtn = doc.createElement('button');
        denyBtn.type = 'button';
        denyBtn.className = 'am-btn';
        denyBtn.textContent = '拒绝';
        denyBtn.addEventListener('click', function () {
          performAction('approve', { worker: w, allow: false });
        });
        bar.append(allowBtn, denyBtn);
        row.append(bar);
      }

      list.append(row);
    });

    var compose = doc.createElement('form');
    compose.className = 'am-compose';
    var sel = doc.createElement('select');
    sel.className = 'am-compose-select';
    var allOpt = doc.createElement('option');
    allOpt.value = '@all';
    allOpt.textContent = '@all';
    sel.append(allOpt);
    paneWorkers.forEach(function (w) {
      var opt = doc.createElement('option');
      opt.value = w.pane_id ? ('pane:' + w.pane_id) : ('dispatch:' + w.id);
      opt.textContent = w.name || w.id;
      sel.append(opt);
    });
    sel.value = state.composeTargetByPane.get(paneId) || '@all';
    sel.addEventListener('change', function () {
      state.composeTargetByPane.set(paneId, sel.value);
    });

    var input = doc.createElement('input');
    input.type = 'text';
    input.className = 'am-compose-input';
    input.placeholder = '给团队发消息…';
    input.value = state.composeDraftByPane.get(paneId) || '';
    input.addEventListener('input', function () {
      state.composeDraftByPane.set(paneId, input.value);
    });

    var sendBtn = doc.createElement('button');
    sendBtn.type = 'submit';
    sendBtn.className = 'am-btn is-primary';
    sendBtn.textContent = '发送';

    compose.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = input.value.trim();
      if (!text) return;
      state.composeDraftByPane.set(paneId, '');
      input.value = '';
      performAction('send-mail', {
        to: sel.value || '@all',
        fromPaneId: paneId,
        body: text,
      });
    });

    compose.append(sel, input, sendBtn);
    pop.append(head, list, compose);

    if (existing) {
      existing.replaceWith(pop);
    } else {
      paneEl.append(pop);
    }
    if (prevWasFocused) {
      input.focus();
    }
  }

  function renderFooterSlot(paneEl, summary) {
    var paneId = paneEl.dataset.paneId;
    var existing = paneEl.querySelector(':scope > .am-footer-slot');
    var items = summary.pendingItems || [];
    if (!items.length) {
      if (existing) existing.remove();
      return;
    }

    var idx = state.activePendingIndexByPane.get(paneId) || 0;
    if (idx >= items.length) idx = 0;
    state.activePendingIndexByPane.set(paneId, idx);
    var item = items[idx];

    var slot = doc.createElement('div');
    slot.className = 'am-footer-slot' + (item.kind === 'gate' ? ' is-gate' : '');

    if (items.length > 1) {
      var cyc = doc.createElement('button');
      cyc.type = 'button';
      cyc.className = 'am-slot-cycle';
      cyc.textContent = (idx + 1) + '/' + items.length;
      cyc.title = '切换下一条待处理项';
      cyc.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        state.activePendingIndexByPane.set(paneId, (idx + 1) % items.length);
        syncDom();
      });
      slot.append(cyc);
    }

    var who = doc.createElement('span');
    who.className = 'am-slot-who';
    who.textContent = item.title;

    var textEl = doc.createElement('span');
    textEl.className = 'am-slot-text';
    textEl.textContent = item.text || '';

    var actions = doc.createElement('div');
    actions.className = 'am-slot-actions';

    if (item.kind === 'permission') {
      var allowBtn = doc.createElement('button');
      allowBtn.type = 'button';
      allowBtn.className = 'am-btn is-primary';
      allowBtn.textContent = '允许';
      allowBtn.dataset.slotAction = 'approve';
      allowBtn.addEventListener('click', function () {
        performAction('approve', { worker: item.worker, allow: true });
      });

      var denyBtn = doc.createElement('button');
      denyBtn.type = 'button';
      denyBtn.className = 'am-btn';
      denyBtn.textContent = '拒绝';
      denyBtn.dataset.slotAction = 'deny';
      denyBtn.addEventListener('click', function () {
        performAction('approve', { worker: item.worker, allow: false });
      });

      var splitPair = doc.createElement('span');
      splitPair.className = 'am-slot-split-pair';
      splitPair.append(
        makeIconBtn('', '向右分屏查看', ICONS.splitRight, function () {
          performAction('join', { worker: item.worker, direction: 'right', targetPaneId: paneId });
        }),
        makeIconBtn('', '向下分屏查看', ICONS.splitBottom, function () {
          performAction('join', { worker: item.worker, direction: 'bottom', targetPaneId: paneId });
        }),
      );

      actions.append(allowBtn, denyBtn, splitPair);
    } else if (item.kind === 'gate') {
      var options = Array.isArray(item.options) && item.options.length ? item.options.slice(0, 3) : ['确认'];
      options.forEach(function (opt, oIdx) {
        var optBtn = doc.createElement('button');
        optBtn.type = 'button';
        optBtn.className = 'am-btn' + (oIdx === 0 ? ' is-primary' : '');
        optBtn.textContent = String(opt);
        optBtn.dataset.slotAction = 'gate-option';
        optBtn.addEventListener('click', function () {
          performAction('resolve-gate', { gate: item.gate, choice: String(opt) });
        });
        actions.append(optBtn);
      });
    }

    slot.append(who, textEl, actions);

    if (existing) {
      existing.replaceWith(slot);
    } else {
      var bodyEl = paneEl.querySelector(':scope > .pane-body');
      if (bodyEl && bodyEl.nextSibling) {
        paneEl.insertBefore(slot, bodyEl.nextSibling);
      } else {
        paneEl.append(slot);
      }
    }
  }

  function syncDom(root) {
    if (!doc || !Model) return;
    if (_syncing) return;
    _syncing = true;
    try {
      var container = root || doc;
      var panes = container.querySelectorAll('.seam-pane[data-pane-id]');
      panes.forEach(function (paneEl) {
        if (paneEl.closest('.am-roster-popover')) return;
        var paneId = paneEl.dataset.paneId;
        var railEl = paneEl.querySelector(':scope > .seam-rail');
        if (!paneId || !railEl) return;

        var paneWorkers = workersForPane(paneId);
        var paneGates = gatesForPane(paneId, paneWorkers);
        var summary = Model.summarizeTeam(paneWorkers, paneGates);

        renderHeaderPill(paneEl, railEl, paneWorkers, summary);
        renderRosterPopover(paneEl, paneWorkers, summary);
        renderFooterSlot(paneEl, summary);
      });
      _observer?.takeRecords?.();
    } finally {
      _syncing = false;
    }
  }

  function setSnapshot(data) {
    if (data && Array.isArray(data.workers)) state.workers = data.workers.slice();
    if (data && Array.isArray(data.gates)) state.gates = data.gates.slice();
    syncDom();
    emitSnapshot();
  }

  function getSnapshot() {
    return {
      workers: state.workers.slice(),
      gates: state.gates.slice(),
    };
  }

  function getSnapshotForPane(paneId) {
    var workers = workersForPane(paneId);
    var gates = gatesForPane(paneId, workers);
    return { workers: workers, gates: gates };
  }

  function refresh() {
    if (typeof global.fetch !== 'function') return Promise.resolve(getSnapshot());
    return Promise.all([
      requestJson('GET', '/api/orchestration/workers').catch(function () { return null; }),
      requestJson('GET', '/api/orchestration/gates?status=pending').catch(function () { return null; }),
    ]).then(function (pair) {
      var nextWorkers = pair[0] && Array.isArray(pair[0].workers) ? pair[0].workers : state.workers;
      var nextGates = pair[1] && Array.isArray(pair[1].gates) ? pair[1].gates : state.gates;
      setSnapshot({ workers: nextWorkers, gates: nextGates });
      return getSnapshot();
    });
  }

  function scheduleRefresh() {
    if (_refreshTimer) return;
    _refreshTimer = global.setTimeout(function () {
      _refreshTimer = null;
      refresh();
    }, 60);
  }

  function onDocumentClick(e) {
    if (!state.openPopoverPaneId) return;
    if (e.target && e.target.closest && (e.target.closest('.am-roster-popover') || e.target.closest('.am-header-pill') || e.target.closest('#ms-needs-you-pill'))) {
      return;
    }
    state.openPopoverPaneId = null;
    state.frozenOrder = null;
    syncDom();
  }

  function init() {
    if (!doc) return;
    if (!_observer && typeof global.MutationObserver === 'function' && doc.body) {
      _observer = new global.MutationObserver(function (mutations) {
        if (_syncing) return;
        var isTeamNode = function (node) {
          if (!node || !node.classList) return false;
          return node.classList.contains('am-header-pill') ||
            node.classList.contains('am-roster-popover') ||
            node.classList.contains('am-footer-slot');
        };
        var relevant = mutations.some(function (m) {
          var target = m.target;
          if (target && target.closest && (target.closest('.am-roster-popover') || target.closest('.am-footer-slot') || target.closest('.am-header-pill'))) {
            return false;
          }
          var nodes = [].concat(Array.from(m.addedNodes || []), Array.from(m.removedNodes || []));
          if (nodes.length > 0 && nodes.every(isTeamNode)) {
            return false;
          }
          return true;
        });
        if (relevant) syncDom();
      });
      _observer.observe(doc.body, { childList: true, subtree: true });
    }
    doc.addEventListener('click', onDocumentClick);
    global.addEventListener?.('anymux:orchestration-event', scheduleRefresh);
    refresh();
  }

  function dispose() {
    if (_observer) {
      _observer.disconnect();
      _observer = null;
    }
    if (_refreshTimer) {
      global.clearTimeout(_refreshTimer);
      _refreshTimer = null;
    }
    if (doc) doc.removeEventListener('click', onDocumentClick);
    global.removeEventListener?.('anymux:orchestration-event', scheduleRefresh);
  }

  var api = {
    init: init,
    dispose: dispose,
    refresh: refresh,
    setSnapshot: setSnapshot,
    getSnapshot: getSnapshot,
    getSnapshotForPane: getSnapshotForPane,
    syncDom: syncDom,
    performAction: performAction,
  };

  global.AnymuxTeamDock = api;

  if (doc) {
    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
      init();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
