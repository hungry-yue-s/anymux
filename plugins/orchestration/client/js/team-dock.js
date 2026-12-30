/* global window, document, Api, Auth, AnymuxTeamModel */
(function (global) {
  'use strict';

  var doc = typeof document !== 'undefined' ? document : null;
  var Model = global.AnymuxTeamModel || null;

  var ICON_FALLBACKS = {
    team: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    chevDown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
    splitRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/></svg>',
    splitBottom: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 12h18"/></svg>',
    collapse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14 10 7-7M14 10h6M14 10V4M10 14l-7 7M10 14H4M10 14v6"/></svg>',
    stop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  };

  var ANYMUX_ICON_NAMES = {
    team: 'users',
    chevDown: 'chevron-down',
    stop: 'x',
  };

  function iconSvg(key, size) {
    var mapped = ANYMUX_ICON_NAMES[key];
    if (mapped && global.AnymuxIcons && typeof global.AnymuxIcons.svg === 'function'
      && (!global.AnymuxIcons.has || global.AnymuxIcons.has(mapped))) {
      return global.AnymuxIcons.svg(mapped, { size: size || 16 });
    }
    return ICON_FALLBACKS[key] || '';
  }

  var ICONS = {
    get team() { return iconSvg('team', 16); },
    get chevDown() { return iconSvg('chevDown', 14); },
    get splitRight() { return iconSvg('splitRight', 16); },
    get splitBottom() { return iconSvg('splitBottom', 16); },
    get collapse() { return iconSvg('collapse', 16); },
    get stop() { return iconSvg('stop', 16); },
  };

  var state = {
    workers: [],
    gates: [],
    openPopoverPaneId: null,
    mobileSheetOpen: false,
    mobileSheetPaneId: null,
    frozenOrder: null,
    activePendingIndexByPane: new Map(),
    composeTargetByPane: new Map(),
    composeDraftByPane: new Map(),
    sendingMailByPane: new Map(),
    questionDraftByWorker: new Map(),
    refreshError: '',
  };

  var _sendMailSeq = 0;

  var MOBILE_SHEET_BACK_ID = 'team-dock-mobile-sheet';

  function isMobileMode() {
    if (global.MobileUI && typeof global.MobileUI.isMobile === 'function') {
      return Boolean(global.MobileUI.isMobile());
    }
    return (global.innerWidth || 1280) < 768;
  }

  function closeIconSvg() {
    if (global.AnymuxIcons && typeof global.AnymuxIcons.svg === 'function') {
      return global.AnymuxIcons.svg('x', { size: 18 });
    }
    return ICONS.stop;
  }

  var INITIAL_REFRESH_DELAY_MS = 400;

  var _syncing = false;
  var _emittingSnapshot = false;
  var _initialized = false;
  var _disposed = false;
  var _observer = null;
  var _observedTarget = null;
  var _observedSubtree = false;
  var _syncRaf = null;
  var _syncFallbackTimer = null;
  var _refreshTimer = null;
  var _refreshSeq = 0;
  var _initialRefreshTimer = null;
  var _initialRefreshIdleId = null;
  var _initialRefreshDone = false;
  var _pillSigByPane = new Map();
  var _popSigByPane = new Map();
  var _slotSigByPane = new Map();
  var _mobileSheetSig = '';
  var _mobileOverlayRegistered = false;
  var _mobileSheetSelectDeferRender = false;

  function confirmDestructive(options) {
    var confirmFn = global.Blocks && global.Blocks.ui && typeof global.Blocks.ui.confirmAction === 'function'
      ? global.Blocks.ui.confirmAction
      : null;
    if (!confirmFn) return Promise.resolve(true);
    return confirmFn(options);
  }

  function notifyActionError(err) {
    var message = (err && err.message) ? err.message : '操作失败';
    if (global.AppShell && typeof global.AppShell.toast === 'function') {
      global.AppShell.toast(message);
    } else if (global.Blocks && global.Blocks.ui && typeof global.Blocks.ui.toast === 'function') {
      global.Blocks.ui.toast(message, { error: true });
    } else if (typeof global.showToast === 'function') {
      global.showToast(message, 'error');
    }
  }

  function withBusyBtn(btn, task) {
    if (btn) btn.disabled = true;
    return Promise.resolve().then(task).finally(function () {
      if (btn && btn.isConnected) btn.disabled = false;
    });
  }

  function runAction(action, payload, btn) {
    return withBusyBtn(btn, function () {
      return performAction(action, payload);
    }).catch(function (err) {
      notifyActionError(err);
      return null;
    });
  }

  function popoverIdFor(paneId) {
    return 'am-roster-popover-' + String(paneId || '').replace('%', '');
  }

  function positionPopover(pop, anchorEl) {
    if (!pop || !anchorEl || typeof anchorEl.getBoundingClientRect !== 'function') return;
    var vw = global.innerWidth || 1280;
    var vh = global.innerHeight || 720;
    var rect = anchorEl.getBoundingClientRect();
    var hasRect = rect && (rect.width > 0 || rect.height > 0 || rect.right > 0 || rect.bottom > 0);
    var width = Math.min(400, vw - 16);
    var left = hasRect ? Math.max(8, Math.min(rect.right - width, vw - width - 8)) : Math.max(8, vw - width - 8);
    pop.style.left = Math.round(left) + 'px';
    var spaceBelow = hasRect ? (vh - rect.bottom - 12) : (vh - 48);
    var spaceAbove = hasRect ? (rect.top - 12) : 0;
    if (!hasRect || spaceBelow >= 200 || spaceBelow >= spaceAbove) {
      var top = hasRect ? Math.min(vh - 84, Math.max(8, rect.bottom + 6)) : 40;
      pop.style.top = Math.round(top) + 'px';
      pop.style.bottom = '';
      pop.style.maxHeight = Math.max(120, Math.min(460, Math.round(vh - top - 12))) + 'px';
    } else {
      var bottom = Math.max(8, vh - rect.top + 6);
      pop.style.top = '';
      pop.style.bottom = Math.round(bottom) + 'px';
      pop.style.maxHeight = Math.max(120, Math.min(460, Math.round(rect.top - 18))) + 'px';
    }
  }

  function workerSignature(w) {
    var qDraft = state.questionDraftByWorker.get(w.id);
    var qDraftSig = qDraft
      ? (qDraft.promptSig + ':' + qDraft.step + ':' + JSON.stringify(qDraft.selections || []))
      : '';
    return [
      w.id,
      w.name || '',
      w.state || '',
      w.place_mode || '',
      w.worktree_path || '',
      w.agent_type || '',
      w.checkpoint_text || '',
      w.checkpoint_status || '',
      w.unread_attention ? 1 : 0,
      w.agentStatus
        ? [
            w.agentStatus.status || '',
            w.agentStatus.prompt || '',
            w.agentStatus.lastMessage || '',
            w.agentStatus.reason || '',
            w.agentStatus.interactiveKind || '',
            typeof w.agentStatus.interactivePrompt === 'string'
              ? w.agentStatus.interactivePrompt
              : (w.agentStatus.interactivePrompt ? JSON.stringify(w.agentStatus.interactivePrompt) : ''),
            w.agentStatus.updatedAt || '',
          ].join('|')
        : '',
      qDraftSig,
    ].join('\u0001');
  }

  function pendingSignature(items) {
    return (items || []).map(function (it) {
      var interactiveSig = '';
      if (it.interactive) {
        if (it.interactive.kind === 'question') {
          interactiveSig = 'q:' + (it.interactive.totalQuestions || 1) + ':' + (it.interactive.multiSelect ? 'm' : 's')
            + ':' + (it.interactive.options || []).map(function (o) { return o.displayLabel + (o.recommended ? '*' : ''); }).join(',');
        } else if (it.interactive.kind === 'trust') {
          interactiveSig = 't:' + (it.interactive.trustSend || '') + ':' + (it.interactive.escBack ? 1 : 0);
        } else if (it.interactive.kind === 'menu') {
          interactiveSig = 'm:' + (it.interactive.choices || []).map(function (c) { return c.label + '=' + c.send; }).join(',');
        }
      }
      return [
        it.kind,
        it.id || (it.worker && it.worker.id) || (it.gate && it.gate.id) || '',
        it.promptKind || '',
        it.title || '',
        it.text || '',
        (it.options || []).join(','),
        interactiveSig,
      ].join('\u0001');
    }).join('\u0002');
  }

  function activeServerId() {
    return (typeof global.Api !== 'undefined' && global.Api.activeServerId) ? global.Api.activeServerId() : 'local';
  }

  function resolveServerInstance(agentStatus) {
    if (agentStatus && typeof agentStatus.serverInstance === 'string' && agentStatus.serverInstance.trim()) {
      return agentStatus.serverInstance.trim();
    }
    var sid = activeServerId();
    var snap = global.AgentStatus && typeof global.AgentStatus.getSnapshot === 'function'
      ? global.AgentStatus.getSnapshot(sid)
      : null;
    if (snap && typeof snap.serverInstance === 'string' && snap.serverInstance.trim()) {
      return snap.serverInstance.trim();
    }
    var ws = global.AppShell && typeof global.AppShell.workspace === 'function'
      ? global.AppShell.workspace(sid)
      : null;
    if (ws && typeof ws.instanceId === 'string' && ws.instanceId.trim()) {
      return ws.instanceId.trim();
    }
    if (global.AgentStatus && typeof global.AgentStatus.serverInstance === 'string' && global.AgentStatus.serverInstance.trim()) {
      return global.AgentStatus.serverInstance.trim();
    }
    return '';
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
    var url = buildUrl(path);
    var headers = Object.assign(
      {},
      (typeof global.Auth !== 'undefined' && global.Auth.headers) ? global.Auth.headers() : {},
      body !== undefined ? { 'Content-Type': 'application/json' } : {},
    );
    var opts = { method: method, headers: headers };
    if (body !== undefined) opts.body = JSON.stringify(body);
    return global.fetch(url, opts).then(function (res) {
      if (res && res.status === 401 && global.Api && typeof global.Api.handleUnauthorized === 'function') {
        global.Api.handleUnauthorized(url, headers);
      }
      function finalize(payload) {
        if (!res || !res.ok || (payload && typeof payload === 'object' && payload.success === false)) {
          var msg = (payload && typeof payload === 'object' && ((payload.error && (payload.error.message || payload.error)) || payload.message))
            || ('HTTP ' + ((res && res.status) || 0));
          var err = new Error(msg);
          err.status = (res && res.status) || 0;
          err.code = (payload && typeof payload === 'object' && (payload.code || (payload.error && payload.error.code))) || '';
          throw err;
        }
        return payload && typeof payload === 'object' && payload.data !== undefined ? payload.data : payload;
      }
      if (res && typeof res.text === 'function') {
        return res.text().then(function (txt) {
          var parsed = null;
          if (txt) {
            try { parsed = JSON.parse(txt); } catch (_) { parsed = null; }
          }
          return finalize(parsed);
        });
      }
      if (res && typeof res.json === 'function') {
        return res.json().then(finalize, function () { return finalize(null); });
      }
      return finalize(null);
    });
  }

  function worktreeLabel(wtPath) {
    if (!wtPath) return '当前目录';
    var parts = String(wtPath).replace(/\/+$/, '').split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '工作树';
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
      _emittingSnapshot = true;
      try {
        global.dispatchEvent(new global.CustomEvent('anymux:team-snapshot', {
          detail: getSnapshot(),
        }));
      } finally {
        _emittingSnapshot = false;
      }
    }
  }

  function performAction(action, payload) {
    payload = payload || {};
    var p = Promise.resolve();
    if (action === 'join') {
      var worker = payload.worker;
      if (!worker) return p;
      var stageDirection = ['left', 'right', 'top', 'bottom'].includes(payload.direction) ? payload.direction : 'right';
      var joinDirection = (stageDirection === 'top' || stageDirection === 'bottom') ? 'bottom' : 'right';
      try {
        global.dispatchEvent(new global.CustomEvent('anymux:team-split-intent', {
          detail: {
            workerId: worker.id,
            paneId: worker.pane_id || '',
            direction: stageDirection,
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
      }).then(function () {
        state.questionDraftByWorker.delete(wApp.id);
        return refresh();
      });
    }
    if (action === 'interactive-reply') {
      var wReply = payload.worker;
      if (!wReply || !wReply.pane_id) return p;
      var st = wReply.agentStatus || {};
      var replyBody = {
        paneId: wReply.pane_id,
        kind: payload.kind || 'approval',
      };
      var srvInst = resolveServerInstance(st);
      if (srvInst) replyBody.serverInstance = srvInst;
      if (st.updatedAt) replyBody.baselineUpdatedAt = st.updatedAt;
      if (st.stateStartedAt) replyBody.baselineStateStartedAt = st.stateStartedAt;
      if (payload.decision) replyBody.decision = payload.decision;
      if (payload.selections) replyBody.selections = payload.selections;
      if (payload.choiceSend !== undefined) replyBody.choiceSend = payload.choiceSend;
      if (payload.text !== undefined) replyBody.text = payload.text;
      return requestJson('POST', '/api/agent-events/interactive-reply', replyBody).then(function () {
        state.questionDraftByWorker.delete(wReply.id);
        return refresh();
      }).catch(function (err) {
        if (err && err.status === 409) {
          state.questionDraftByWorker.delete(wReply.id);
          refresh();
        }
        throw err;
      });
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

  function runGroupAction(btns, task) {
    if (btns.some(function (b) { return b.disabled; })) return;
    btns.forEach(function (b) { b.disabled = true; });
    Promise.resolve().then(task).catch(notifyActionError).finally(function () {
      btns.forEach(function (b) { if (b.isConnected) b.disabled = false; });
    });
  }

  function appendWorkerActionButtons(container, worker, interactive, opts) {
    var compact = Boolean(opts && opts.compact);
    var paneId = opts && opts.paneId;
    var mobile = isMobileMode();

    function appendMobileSheetTrigger(label, slotAction) {
      var openBtn = doc.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'am-btn is-primary';
      openBtn.textContent = label || '选择…';
      openBtn.dataset.slotAction = slotAction || 'open-question';
      openBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (isMobileMode()) {
          openMobileSheet({ paneId: paneId });
          return;
        }
        state.openPopoverPaneId = paneId;
        state.frozenOrder = null;
        syncDom();
      });
      container.append(openBtn);
    }

    if (interactive && interactive.kind === 'question' && Array.isArray(interactive.questions) && interactive.questions.length > 0) {
      var multiStep = interactive.totalQuestions > 1;
      var q0 = interactive.questions[0];
      var q0Opts = Array.isArray(q0.options) ? q0.options : [];
      if (compact && (multiStep || q0.multiSelect || (mobile && q0Opts.length > 2))) {
        appendMobileSheetTrigger(mobile ? '选择…' : '选择', 'open-question');
        return;
      }

      var draft = opts && opts.qDraft;
      var activeQ = (opts && opts.activeQuestion) || q0;
      var stepIdx = draft ? draft.step : 0;
      var options = Array.isArray(activeQ.options) ? (compact ? activeQ.options.slice(0, mobile ? 2 : 3) : activeQ.options) : [];

      if (options.length > 0) {
        var optBtns = [];
        var selectedSet = new Set((draft && draft.selections && draft.selections[stepIdx] && draft.selections[stepIdx].indices) || []);

        options.forEach(function (opt) {
          var btn = doc.createElement('button');
          btn.type = 'button';
          var isSelected = activeQ.multiSelect && selectedSet.has(opt.index);
          btn.className = 'am-btn is-option'
            + (isSelected ? ' is-selected' : (opt.recommended && !activeQ.multiSelect ? ' is-primary' : ''));
          btn.dataset.slotAction = 'question-option';
          btn.dataset.optionIndex = String(opt.index);
          btn.title = opt.description ? (opt.displayLabel + ' — ' + opt.description) : opt.displayLabel;
          if (activeQ.multiSelect) {
            btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
          }
          if (opt.recommended) {
            var star = doc.createElement('span');
            star.className = 'am-opt-star';
            star.setAttribute('aria-hidden', 'true');
            star.textContent = '★';
            btn.append(star);
          }
          btn.append(doc.createTextNode(opt.displayLabel));
          optBtns.push(btn);

          btn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            if (activeQ.multiSelect && draft) {
              var cur = draft.selections[stepIdx] || { indices: [] };
              var next = cur.indices.slice();
              var pos = next.indexOf(opt.index);
              if (pos >= 0) next.splice(pos, 1);
              else next.push(opt.index);
              next.sort(function (a, b) { return a - b; });
              draft.selections[stepIdx] = { indices: next };
              syncDom();
              return;
            }
            if (multiStep && draft) {
              draft.selections[stepIdx] = { indices: [opt.index] };
              if (stepIdx < interactive.questions.length - 1) {
                draft.step = stepIdx + 1;
                syncDom();
                return;
              }
              runGroupAction(optBtns, function () {
                return performAction('interactive-reply', {
                  worker: worker,
                  kind: 'question',
                  selections: draft.selections.slice(),
                });
              });
              return;
            }
            runGroupAction(optBtns, function () {
              return performAction('interactive-reply', {
                worker: worker,
                kind: 'question',
                selections: [{ indices: [opt.index] }],
              });
            });
          });
          container.append(btn);
        });

        if (activeQ.multiSelect && draft) {
          var submitBtn = doc.createElement('button');
          submitBtn.type = 'button';
          submitBtn.className = 'am-btn is-primary';
          submitBtn.textContent = stepIdx < interactive.questions.length - 1 ? '下一步' : '提交';
          submitBtn.dataset.slotAction = 'question-submit';
          submitBtn.disabled = selectedSet.size === 0;
          optBtns.push(submitBtn);
          submitBtn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            if (stepIdx < interactive.questions.length - 1) {
              draft.step = stepIdx + 1;
              syncDom();
              return;
            }
            runGroupAction(optBtns, function () {
              return performAction('interactive-reply', {
                worker: worker,
                kind: 'question',
                selections: draft.selections.slice(),
              });
            });
          });
          container.append(submitBtn);
        }
        return;
      }
    }

    if (interactive && interactive.kind === 'trust') {
      var trustBtns = [];
      if (interactive.trustSend) {
        var trustBtn = doc.createElement('button');
        trustBtn.type = 'button';
        trustBtn.className = 'am-btn is-primary';
        trustBtn.textContent = '信任目录';
        trustBtn.dataset.slotAction = 'trust-allow';
        trustBtns.push(trustBtn);
        trustBtn.addEventListener('click', function () {
          runGroupAction(trustBtns, function () {
            return performAction('interactive-reply', {
              worker: worker,
              kind: 'trust',
              choiceSend: interactive.trustSend,
            });
          });
        });
        container.append(trustBtn);
      }
      var exitBtn = doc.createElement('button');
      exitBtn.type = 'button';
      exitBtn.className = 'am-btn';
      exitBtn.textContent = interactive.escBack ? '返回' : '退出';
      exitBtn.dataset.slotAction = 'trust-deny';
      trustBtns.push(exitBtn);
      exitBtn.addEventListener('click', function () {
        runGroupAction(trustBtns, function () {
          return performAction('interactive-reply', {
            worker: worker,
            kind: 'trust',
            choiceSend: '\x1b',
          });
        });
      });
      container.append(exitBtn);
      return;
    }

    if (interactive && interactive.kind === 'menu' && Array.isArray(interactive.choices) && interactive.choices.length > 0) {
      if (compact && mobile && interactive.choices.length > 2) {
        appendMobileSheetTrigger('选择…', 'open-menu');
        return;
      }
      var menuChoices = compact ? interactive.choices.slice(0, mobile ? 2 : 3) : interactive.choices.slice(0, 5);
      var menuBtns = [];
      menuChoices.forEach(function (choice, cIdx) {
        var btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'am-btn is-option' + (cIdx === 0 ? ' is-primary' : '');
        btn.textContent = choice.label;
        btn.title = choice.label;
        btn.dataset.slotAction = 'menu-choice';
        menuBtns.push(btn);
        btn.addEventListener('click', function () {
          runGroupAction(menuBtns, function () {
            return performAction('interactive-reply', {
              worker: worker,
              kind: 'menu',
              choiceSend: choice.send,
            });
          });
        });
        container.append(btn);
      });
      return;
    }

    var allowBtn = doc.createElement('button');
    allowBtn.type = 'button';
    allowBtn.className = 'am-btn is-primary';
    allowBtn.textContent = '允许';
    allowBtn.dataset.slotAction = 'approve';

    var denyBtn = doc.createElement('button');
    denyBtn.type = 'button';
    denyBtn.className = 'am-btn';
    denyBtn.textContent = '拒绝';
    denyBtn.dataset.slotAction = 'deny';

    var decisionBtns = [allowBtn, denyBtn];
    allowBtn.addEventListener('click', function () {
      runGroupAction(decisionBtns, function () {
        return performAction('approve', { worker: worker, allow: true });
      });
    });
    denyBtn.addEventListener('click', function () {
      runGroupAction(decisionBtns, function () {
        return performAction('approve', { worker: worker, allow: false });
      });
    });
    container.append(allowBtn, denyBtn);
  }

  function renderHeaderPill(paneEl, railEl, paneWorkers, summary) {
    var actionsEl = railEl.querySelector('.pane-actions');
    var existing = railEl.querySelector('.am-header-pill');
    if (summary.total === 0 && summary.pendingItems.length === 0) {
      if (existing) existing.remove();
      _pillSigByPane.delete(paneEl.dataset.paneId);
      railEl.classList.remove('has-team');
      return;
    }

    railEl.classList.add('has-team');
    var paneId = paneEl.dataset.paneId;
    var isOpen = state.openPopoverPaneId === paneId;
    var pillSig = [
      summary.total,
      summary.hasAttention ? 1 : 0,
      summary.counts.needs_you || 0,
      summary.counts.failed || 0,
      summary.counts.working || 0,
      summary.counts.done || 0,
      summary.counts.idle || 0,
      summary.pendingItems.length,
      isOpen ? 1 : 0,
    ].join('|');
    if (existing && existing.parentElement === railEl && _pillSigByPane.get(paneId) === pillSig) {
      return;
    }
    _pillSigByPane.set(paneId, pillSig);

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

  function renderRosterPopover(paneEl, railEl, paneWorkers, summary) {
    var paneId = paneEl.dataset.paneId;
    var popId = popoverIdFor(paneId);
    var existing = doc.getElementById(popId);
    if (state.openPopoverPaneId !== paneId || (paneWorkers.length === 0 && summary.pendingItems.length === 0)) {
      if (existing) existing.remove();
      _popSigByPane.delete(paneId);
      return;
    }

    var pillEl = railEl.querySelector('.am-header-pill');
    var ordered = Model.sortWorkers(paneWorkers, { frozenOrder: state.frozenOrder });
    var popSig = [
      paneId,
      summary.hasSplit ? 1 : 0,
      summary.counts.done || 0,
      ordered.map(workerSignature).join('\u0002'),
    ].join('\u0003');
    if (existing && existing.isConnected && _popSigByPane.get(paneId) === popSig) {
      if (pillEl) positionPopover(existing, pillEl);
      return;
    }
    _popSigByPane.set(paneId, popSig);

    // Preserve active compose draft, cursor selection & list scroll if user is interacting
    var prevInput = existing ? existing.querySelector('.am-compose-input') : null;
    var prevWasFocused = Boolean(prevInput && doc.activeElement === prevInput);
    var prevSelStart = prevWasFocused ? prevInput.selectionStart : null;
    var prevSelEnd = prevWasFocused ? prevInput.selectionEnd : null;
    if (prevInput) state.composeDraftByPane.set(paneId, prevInput.value);
    var prevList = existing ? existing.querySelector('.am-roster-list') : null;
    var prevScrollTop = prevList ? prevList.scrollTop : 0;

    var pop = doc.createElement('section');
    pop.id = popId;
    pop.className = 'am-roster-popover';
    pop.dataset.ownerPaneId = paneId;
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '子 Agent 团队');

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
        runAction('break-all', { workers: paneWorkers }, breakAllBtn);
      });
      tools.append(breakAllBtn);
    }
    if (summary.counts.done > 0) {
      var clearDoneBtn = doc.createElement('button');
      clearDoneBtn.type = 'button';
      clearDoneBtn.className = 'am-tool-btn';
      clearDoneBtn.textContent = '清已完';
      clearDoneBtn.addEventListener('click', function () {
        runAction('clear-done', { workers: paneWorkers }, clearDoneBtn);
      });
      tools.append(clearDoneBtn);
    }
    if (paneWorkers.length > 0) {
      var stopAllBtn = doc.createElement('button');
      stopAllBtn.type = 'button';
      stopAllBtn.className = 'am-tool-btn is-danger';
      stopAllBtn.textContent = '全部停止';
      stopAllBtn.addEventListener('click', function () {
        confirmDestructive({
          title: '停止全部 ' + paneWorkers.length + ' 个子 Agent？',
          message: '运行中的任务和后台窗格将被终止。',
          confirmLabel: '全部停止',
          danger: true,
        }).then(function (ok) {
          if (!ok) return;
          return runAction('stop-all', { workers: paneWorkers }, stopAllBtn);
        }).catch(notifyActionError);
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
        runAction('join', { worker: w, direction: 'right', targetPaneId: paneId }, rightBtn);
      });
      rightBtn.dataset.teamAction = 'join-right';

      var bottomBtn = makeIconBtn(isBottom ? 'is-active' : '', '向下拉入分屏', ICONS.splitBottom, function () {
        runAction('join', { worker: w, direction: 'bottom', targetPaneId: paneId }, bottomBtn);
      });
      bottomBtn.dataset.teamAction = 'join-bottom';

      rowBtns.append(rightBtn, bottomBtn);

      if (isRight || isBottom) {
        var colBtn = makeIconBtn('', '收回到后台', ICONS.collapse, function () {
          runAction('break', { worker: w }, colBtn);
        });
        colBtn.dataset.teamAction = 'break';
        rowBtns.append(colBtn);
      }

      var stopBtn = makeIconBtn('', '停止并关闭', ICONS.stop, function () {
        confirmDestructive({
          title: '停止并关闭 ' + (w.name || w.id) + '？',
          message: '该子 Agent 及其窗格将被终止。',
          confirmLabel: '停止并关闭',
          danger: true,
        }).then(function (ok) {
          if (!ok) return;
          return runAction('stop', { worker: w }, stopBtn);
        }).catch(notifyActionError);
      });
      stopBtn.dataset.teamAction = 'stop';
      rowBtns.append(stopBtn);

      top.append(dot, nameEl, badge, rowBtns);
      row.append(top);

      var interactive = Model.parseWorkerInteractivePrompt ? Model.parseWorkerInteractivePrompt(w) : null;
      var qDraft = null;
      var activeQuestion = null;
      if (st === 'needs_you' && interactive && interactive.kind === 'question' && interactive.questions.length > 0) {
        var promptSig = typeof w.agentStatus?.interactivePrompt === 'string'
          ? w.agentStatus.interactivePrompt
          : JSON.stringify(w.agentStatus?.interactivePrompt || '');
        qDraft = state.questionDraftByWorker.get(w.id);
        if (!qDraft || qDraft.promptSig !== promptSig) {
          qDraft = {
            promptSig: promptSig,
            step: 0,
            selections: interactive.questions.map(function () { return { indices: [] }; }),
          };
          state.questionDraftByWorker.set(w.id, qDraft);
        }
        if (qDraft.step >= interactive.questions.length) qDraft.step = 0;
        activeQuestion = interactive.questions[qDraft.step];
      }

      var summaryText = activeQuestion
        ? ((interactive.totalQuestions > 1 ? ((qDraft.step + 1) + '/' + interactive.totalQuestions + ' ') : '') + (activeQuestion.question || ''))
        : ((interactive && interactive.text)
            || w.checkpoint_text
            || w.agentStatus?.reason
            || w.agentStatus?.prompt
            || w.agentStatus?.lastMessage
            || '');
      if (summaryText) {
        var sub = doc.createElement('div');
        sub.className = 'am-roster-sub';
        sub.textContent = summaryText;
        row.append(sub);
      }

      if (st === 'needs_you') {
        var bar = doc.createElement('div');
        bar.className = 'am-roster-inline-actions';
        appendWorkerActionButtons(bar, w, interactive, {
          compact: false,
          paneId: paneId,
          qDraft: qDraft,
          activeQuestion: activeQuestion,
        });
        row.append(bar);
      }

      list.append(row);
    });

    var compose = createComposeForm(paneId, paneWorkers, {
      className: 'am-compose',
      placeholder: '发消息…',
      allowNonPercentFromPane: true,
    });
    pop.append(head, list, compose);

    if (existing && existing.parentNode === doc.body) {
      existing.replaceWith(pop);
    } else {
      if (existing) existing.remove();
      doc.body.append(pop);
    }
    if (pillEl) positionPopover(pop, pillEl);
    if (prevScrollTop > 0) list.scrollTop = prevScrollTop;
    var composeInput = compose.querySelector('.am-compose-input');
    if (prevWasFocused && composeInput && !composeInput.disabled) {
      composeInput.focus({ preventScroll: true });
      if (prevSelStart != null && prevSelEnd != null && typeof composeInput.setSelectionRange === 'function') {
        try { composeInput.setSelectionRange(prevSelStart, prevSelEnd); } catch {}
      }
    }
  }

  function renderFooterSlot(paneEl, summary) {
    var paneId = paneEl.dataset.paneId;
    var existing = paneEl.querySelector(':scope > .am-footer-slot');
    var items = summary.pendingItems || [];
    if (!items.length) {
      if (existing) existing.remove();
      _slotSigByPane.delete(paneId);
      return;
    }

    var idx = state.activePendingIndexByPane.get(paneId) || 0;
    if (idx >= items.length) idx = 0;
    state.activePendingIndexByPane.set(paneId, idx);
    var item = items[idx];
    var mobile = isMobileMode();
    var slotSig = (mobile ? 'm' : 'd') + '|' + idx + '|' + pendingSignature(items);
    if (existing && existing.parentElement === paneEl && _slotSigByPane.get(paneId) === slotSig) {
      return;
    }
    _slotSigByPane.set(paneId, slotSig);

    var slot = doc.createElement('div');
    slot.className = 'am-footer-slot' + (item.kind === 'gate' ? ' is-gate' : '');
    slot.addEventListener('click', function (e) {
      if (!isMobileMode()) return;
      if (e.target && e.target.closest && e.target.closest('button, input, select, textarea, a')) return;
      e.preventDefault();
      e.stopPropagation();
      openMobileSheet({ paneId: paneId });
    });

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
      appendWorkerActionButtons(actions, item.worker, item.interactive || null, {
        compact: true,
        paneId: paneId,
      });

      var splitPair = doc.createElement('span');
      splitPair.className = 'am-slot-split-pair';
      var splitRightBtn = makeIconBtn('', '向右分屏查看', ICONS.splitRight, function () {
        runAction('join', { worker: item.worker, direction: 'right', targetPaneId: paneId }, splitRightBtn);
      });
      var splitBottomBtn = makeIconBtn('', '向下分屏查看', ICONS.splitBottom, function () {
        runAction('join', { worker: item.worker, direction: 'bottom', targetPaneId: paneId }, splitBottomBtn);
      });
      splitPair.append(splitRightBtn, splitBottomBtn);

      actions.append(splitPair);
    } else if (item.kind === 'gate') {
      var rawOptions = Array.isArray(item.options) && item.options.length ? item.options : ['确认'];
      if (mobile && rawOptions.length > 2) {
        var gateChooseBtn = doc.createElement('button');
        gateChooseBtn.type = 'button';
        gateChooseBtn.className = 'am-btn is-primary';
        gateChooseBtn.textContent = '选择…';
        gateChooseBtn.dataset.slotAction = 'open-gate';
        gateChooseBtn.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          openMobileSheet({ paneId: paneId });
        });
        actions.append(gateChooseBtn);
      } else {
        var options = rawOptions.slice(0, mobile ? 2 : 3);
        var gateBtns = [];
        options.forEach(function (opt, oIdx) {
          var optBtn = doc.createElement('button');
          optBtn.type = 'button';
          optBtn.className = 'am-btn' + (oIdx === 0 ? ' is-primary' : '');
          optBtn.textContent = String(opt);
          optBtn.dataset.slotAction = 'gate-option';
          gateBtns.push(optBtn);
          optBtn.addEventListener('click', function () {
            if (optBtn.disabled) return;
            gateBtns.forEach(function (b) { b.disabled = true; });
            Promise.resolve().then(function () {
              return performAction('resolve-gate', { gate: item.gate, choice: String(opt) });
            }).catch(notifyActionError).finally(function () {
              gateBtns.forEach(function (b) { if (b.isConnected) b.disabled = false; });
            });
          });
          actions.append(optBtn);
        });
      }
    }

    var mobileTeamBtn = doc.createElement('button');
    mobileTeamBtn.type = 'button';
    mobileTeamBtn.className = 'am-btn am-slot-team-btn';
    mobileTeamBtn.dataset.slotAction = 'open-mobile-sheet';
    mobileTeamBtn.textContent = '团队';
    mobileTeamBtn.setAttribute('aria-label', '打开团队与审批面板');
    mobileTeamBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openMobileSheet({ paneId: paneId });
    });
    actions.append(mobileTeamBtn);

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

  function cancelScheduledSync() {
    if (_syncRaf !== null) {
      if (typeof global.cancelAnimationFrame === 'function') global.cancelAnimationFrame(_syncRaf);
      _syncRaf = null;
    }
    if (_syncFallbackTimer !== null) {
      global.clearTimeout(_syncFallbackTimer);
      _syncFallbackTimer = null;
    }
  }

  function scheduleSyncDom() {
    if (_disposed || _syncing || _syncRaf !== null || _syncFallbackTimer !== null) return;
    if (typeof global.requestAnimationFrame === 'function') {
      _syncRaf = global.requestAnimationFrame(function () {
        _syncRaf = null;
        if (!_disposed) syncDom();
      });
    } else {
      _syncFallbackTimer = global.setTimeout(function () {
        _syncFallbackTimer = null;
        if (!_disposed) syncDom();
      }, 16);
    }
  }

  function prunePaneMaps(livePanes) {
    [
      state.activePendingIndexByPane,
      state.composeTargetByPane,
      state.composeDraftByPane,
      _pillSigByPane,
      _popSigByPane,
      _slotSigByPane,
    ].forEach(function (map) {
      map.forEach(function (_value, paneId) {
        if (!livePanes.has(paneId)) map.delete(paneId);
      });
    });
  }

  function resolveMobileScope(preferredPaneId) {
    var allLiveWorkers = state.workers.filter(function (w) {
      return w && !w.settled_at && w.state !== 'stopped';
    });
    var allPendingGates = state.gates.filter(function (g) {
      return g && g.status === 'pending';
    });
    var paneId = preferredPaneId || '';
    if (!paneId && doc) {
      var activePaneEl = doc.querySelector('.seam-pane.is-active[data-pane-id]') || doc.querySelector('.seam-pane[data-pane-id]');
      if (activePaneEl) paneId = activePaneEl.dataset.paneId || '';
    }
    if (!paneId && global.state && global.state.currentPane) {
      paneId = global.state.currentPane;
    }
    var paneWorkers = paneId ? workersForPane(paneId) : [];
    var workers = paneWorkers.length ? paneWorkers : allLiveWorkers;
    var paneGates = paneId ? gatesForPane(paneId, workers) : [];
    var gates = paneGates.length ? paneGates : allPendingGates;
    if (!paneId) {
      paneId = (workers[0] && workers[0].parent_pane_id) || (gates[0] && gates[0].pane_id) || 'mobile-team';
    }
    return { paneId: paneId, workers: workers, gates: gates };
  }

  function getMobileSummary(preferredPaneId) {
    var scope = resolveMobileScope(preferredPaneId);
    var summary = Model && typeof Model.summarizeTeam === 'function'
      ? Model.summarizeTeam(scope.workers, scope.gates)
      : { total: scope.workers.length, counts: {}, pendingItems: scope.gates, hasAttention: scope.gates.length > 0 };
    return {
      paneId: scope.paneId,
      total: summary.total || 0,
      pendingCount: (summary.pendingItems || []).length,
      gateCount: scope.gates.length,
      needsYouCount: (summary.counts && summary.counts.needs_you) || 0,
      hasAttention: Boolean(summary.hasAttention || (summary.pendingItems || []).length > 0),
      counts: summary.counts || {},
    };
  }

  function ensureMobileOverlayRegistered() {
    if (_mobileOverlayRegistered) return;
    if (global.AnymuxMobileOverlay && typeof global.AnymuxMobileOverlay.register === 'function') {
      global.AnymuxMobileOverlay.register(MOBILE_SHEET_BACK_ID, {
        level: 2,
        isOpen: function () { return Boolean(state.mobileSheetOpen && doc && doc.getElementById('am-mobile-team-sheet')); },
        close: function () { closeMobileSheet(); },
      });
      _mobileOverlayRegistered = true;
    }
  }

  function closeMobileSheet(opts) {
    var wasOpen = state.mobileSheetOpen;
    state.mobileSheetOpen = false;
    state.mobileSheetPaneId = null;
    _mobileSheetSig = '';
    _mobileSheetSelectDeferRender = false;
    if (doc) {
      var overlay = doc.getElementById('am-mobile-team-overlay');
      var sheet = doc.getElementById('am-mobile-team-sheet');
      if (overlay) overlay.remove();
      if (sheet) sheet.remove();
    }
    if (wasOpen && global.AnymuxBackStack && typeof global.AnymuxBackStack.remove === 'function') {
      var removeOpts = { fromPopstate: Boolean(opts && opts.fromPopstate) };
      if (opts && opts.syncHistory === false) removeOpts.syncHistory = false;
      global.AnymuxBackStack.remove(MOBILE_SHEET_BACK_ID, removeOpts);
    }
  }

  function gateSignature(g) {
    return [g.id || '', g.status || '', g.title || '', g.question || '', (g.options || []).join(',')].join('\u0001');
  }

  function syncComposeSubmitState(composeForm) {
    if (!composeForm) return;
    var activePaneId = composeForm.dataset.paneId || '';
    var sending = Boolean(activePaneId && state.sendingMailByPane.has(activePaneId));
    composeForm.dataset.sending = sending ? '1' : '0';
    var selEl = composeForm.querySelector('.am-compose-select');
    var inputEl = composeForm.querySelector('.am-compose-input');
    var btn = composeForm.querySelector('button[type="submit"]');
    if (inputEl) inputEl.disabled = sending;
    if (btn) btn.disabled = Boolean(sending || (selEl && !selEl.value));
  }

  function syncMountedComposeForms(paneId) {
    if (!doc) return;
    doc.querySelectorAll('form.am-compose').forEach(function (form) {
      if ((form.dataset.paneId || '') === paneId) {
        syncComposeSubmitState(form);
      }
    });
  }

  function clearMountedComposeInputs(paneId) {
    if (!doc) return;
    doc.querySelectorAll('form.am-compose').forEach(function (form) {
      if ((form.dataset.paneId || '') === paneId) {
        var inp = form.querySelector('.am-compose-input');
        if (inp) inp.value = '';
      }
    });
  }

  function syncComposeSelectOptions(sel, workers, paneId) {
    if (!sel) return;
    var items = [{ value: '@all', label: '@all' }];
    workers.forEach(function (w) {
      items.push({
        value: w.pane_id ? ('pane:' + w.pane_id) : ('dispatch:' + w.id),
        label: w.name || w.id,
      });
    });
    var desired = state.composeTargetByPane.get(paneId) || '@all';
    var hasDesired = items.some(function (it) { return it.value === desired; });
    var missingTarget = desired !== '@all' && !hasDesired;
    var sig = items.map(function (it) { return it.value + '\u0001' + it.label; }).join('\u0002')
      + (missingTarget ? ('\u0003missing:' + desired) : '');
    if (sel.dataset.optionSig !== sig) {
      sel.dataset.optionSig = sig;
      sel.replaceChildren();
      items.forEach(function (it) {
        var opt = doc.createElement('option');
        opt.value = it.value;
        opt.textContent = it.label;
        sel.append(opt);
      });
      if (missingTarget) {
        var missingOpt = doc.createElement('option');
        missingOpt.value = '';
        missingOpt.textContent = '原收件人已离开（请重选）';
        missingOpt.disabled = true;
        missingOpt.dataset.missingTarget = '1';
        sel.append(missingOpt);
      }
    }
    sel.value = hasDesired ? desired : (missingTarget ? '' : '@all');
    sel.classList.toggle('is-target-missing', missingTarget);
    syncComposeSubmitState(sel.closest ? sel.closest('form') : null);
  }

  function createComposeForm(paneId, workers, opts) {
    var options = opts || {};
    var compose = doc.createElement('form');
    compose.className = options.className || 'am-compose am-mobile-compose';
    compose.dataset.paneId = paneId;

    var sel = doc.createElement('select');
    sel.className = 'am-compose-select';
    sel.setAttribute('aria-label', '收件人');
    sel.addEventListener('change', function () {
      var activePaneId = compose.dataset.paneId || paneId;
      state.composeTargetByPane.set(activePaneId, sel.value);
      if (sel.value) {
        var missingOpt = sel.querySelector('option[data-missing-target="1"]');
        if (missingOpt) {
          missingOpt.remove();
          delete sel.dataset.optionSig;
        }
        sel.classList.remove('is-target-missing');
      }
      syncComposeSubmitState(compose);
      if (_mobileSheetSelectDeferRender) renderMobileSheet({ ignoreSelectFocus: true });
    });
    sel.addEventListener('blur', function () {
      if (_mobileSheetSelectDeferRender) {
        global.setTimeout(function () {
          if (_mobileSheetSelectDeferRender && state.mobileSheetOpen) renderMobileSheet({ ignoreSelectFocus: true });
        }, 0);
      }
    });

    var input = doc.createElement('input');
    input.type = 'text';
    input.className = 'am-compose-input';
    input.placeholder = options.placeholder || '发消息给团队…';
    input.setAttribute('aria-label', '发送消息给团队');
    input.value = state.composeDraftByPane.get(paneId) || '';
    input.addEventListener('input', function () {
      var activePaneId = compose.dataset.paneId || paneId;
      state.composeDraftByPane.set(activePaneId, input.value);
    });

    var sendBtn = doc.createElement('button');
    sendBtn.type = 'submit';
    sendBtn.className = 'am-btn is-primary';
    sendBtn.textContent = '发送';

    compose.addEventListener('submit', function (e) {
      e.preventDefault();
      var target = sel.value;
      var activePaneId = compose.dataset.paneId || paneId;
      if (!target || state.sendingMailByPane.has(activePaneId) || sendBtn.disabled) return;
      var rawDraft = input.value;
      var text = rawDraft.trim();
      if (!text) return;
      state.composeDraftByPane.set(activePaneId, rawDraft);
      var sendToken = ++_sendMailSeq;
      state.sendingMailByPane.set(activePaneId, sendToken);
      syncMountedComposeForms(activePaneId);
      var fromPaneId = options.allowNonPercentFromPane
        ? activePaneId
        : (activePaneId && activePaneId.charAt(0) === '%' ? activePaneId : undefined);
      Promise.resolve().then(function () {
        return performAction('send-mail', {
          to: target,
          fromPaneId: fromPaneId,
          body: text,
        });
      }).then(function () {
        state.composeDraftByPane.set(activePaneId, '');
        clearMountedComposeInputs(activePaneId);
      }).catch(function (err) {
        state.composeDraftByPane.set(activePaneId, rawDraft);
        if (input.isConnected && !input.value) input.value = rawDraft;
        notifyActionError(err);
      }).finally(function () {
        if (state.sendingMailByPane.get(activePaneId) === sendToken) {
          state.sendingMailByPane.delete(activePaneId);
        }
        syncMountedComposeForms(activePaneId);
      });
    });

    compose.append(sel, input, sendBtn);
    syncComposeSelectOptions(sel, workers, paneId);
    return compose;
  }

  function createMobileCompose(paneId, workers) {
    return createComposeForm(paneId, workers, {
      className: 'am-compose am-mobile-compose',
      placeholder: '发消息给团队…',
      allowNonPercentFromPane: false,
    });
  }

  function renderMobileSheet(opts) {
    if (!doc || !state.mobileSheetOpen) return;
    var scope = resolveMobileScope(state.mobileSheetPaneId);
    var paneId = scope.paneId;
    var workers = scope.workers;
    var gates = scope.gates;
    var ordered = Model && typeof Model.sortWorkers === 'function'
      ? Model.sortWorkers(workers, { frozenOrder: state.frozenOrder })
      : workers.slice();

    var existingSheet = doc.getElementById('am-mobile-team-sheet');
    var existingSelect = existingSheet ? existingSheet.querySelector('.am-compose-select') : null;
    if (!(opts && opts.ignoreSelectFocus) && existingSelect && doc.activeElement === existingSelect) {
      _mobileSheetSelectDeferRender = true;
      return;
    }
    _mobileSheetSelectDeferRender = false;

    var sheetSig = paneId
      + '|' + (state.refreshError || '')
      + '|' + ordered.map(workerSignature).join('\u0003')
      + '|' + gates.map(gateSignature).join('\u0003');
    if (existingSheet && existingSheet.parentNode === doc.body && _mobileSheetSig === sheetSig) {
      return;
    }
    _mobileSheetSig = sheetSig;

    var prevBody = existingSheet ? existingSheet.querySelector('.am-mobile-sheet-body') : null;
    var prevScrollTop = prevBody ? prevBody.scrollTop : 0;
    var prevInput = existingSheet ? existingSheet.querySelector('.am-compose-input') : null;
    if (prevInput) state.composeDraftByPane.set(paneId, prevInput.value);

    var overlay = doc.getElementById('am-mobile-team-overlay');
    if (!overlay) {
      overlay = doc.createElement('div');
      overlay.id = 'am-mobile-team-overlay';
      overlay.className = 'am-mobile-overlay';
      overlay.addEventListener('click', function () { closeMobileSheet(); });
      doc.body.appendChild(overlay);
    }

    var titleText = '团队与审批 (' + workers.length + ')';
    var subText = state.refreshError
      ? ('同步失败：' + state.refreshError)
      : (gates.length > 0 ? (gates.length + ' 项待决策审批') : (workers.length > 0 ? '查看成员与发送消息' : '当前无活跃子 Agent'));

    var bodySections = [];
    if (gates.length > 0) {
      var gateSection = doc.createElement('div');
      gateSection.className = 'am-mobile-section';
      gateSection.setAttribute('data-team-mobile-gates', '');
      var gateHeading = doc.createElement('div');
      gateHeading.className = 'am-mobile-section-head';
      gateHeading.textContent = '待审批决策 (' + gates.length + ')';
      gateSection.appendChild(gateHeading);

      gates.forEach(function (gate) {
        var gCard = doc.createElement('div');
        gCard.className = 'am-mobile-gate-card';
        gCard.dataset.gateId = gate.id;
        var gTitle = doc.createElement('div');
        gTitle.className = 'am-roster-name';
        gTitle.textContent = gate.title || '待决策项';
        gCard.appendChild(gTitle);
        if (gate.question) {
          var gQuestion = doc.createElement('div');
          gQuestion.className = 'am-mobile-gate-question';
          gQuestion.textContent = gate.question;
          gCard.appendChild(gQuestion);
        }
        var gActions = doc.createElement('div');
        gActions.className = 'am-roster-inline-actions';
        var opts = Array.isArray(gate.options) && gate.options.length ? gate.options : ['通过', '拒绝'];
        var gateBtns = [];
        opts.forEach(function (opt, idx) {
          var btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = 'am-btn' + (idx === 0 ? ' is-primary' : '');
          btn.dataset.slotAction = 'gate-option';
          btn.textContent = String(opt);
          gateBtns.push(btn);
          btn.addEventListener('click', function () {
            runGroupAction(gateBtns, function () {
              return performAction('resolve-gate', { gate: gate, choice: String(opt) });
            });
          });
          gActions.appendChild(btn);
        });
        gCard.appendChild(gActions);
        gateSection.appendChild(gCard);
      });
      bodySections.push(gateSection);
    }

    var workerSection = doc.createElement('div');
    workerSection.className = 'am-mobile-section';
    workerSection.setAttribute('data-team-mobile-workers', '');
    var workerHeading = doc.createElement('div');
    workerHeading.className = 'am-mobile-section-head';
    workerHeading.textContent = '团队成员 (' + ordered.length + ')';
    workerSection.appendChild(workerHeading);

    if (!ordered.length) {
      var empty = doc.createElement('div');
      empty.className = 'am-mobile-empty';
      empty.textContent = '当前没有运行中的子 Agent。';
      workerSection.appendChild(empty);
    } else {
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

        var stopBtn = makeIconBtn('', '停止并关闭', ICONS.stop, function () {
          confirmDestructive({
            title: '停止并关闭 ' + (w.name || w.id) + '？',
            message: '该子 Agent 及其窗格将被终止。',
            confirmLabel: '停止并关闭',
            danger: true,
          }).then(function (ok) {
            if (!ok) return;
            return runAction('stop', { worker: w }, stopBtn);
          }).catch(notifyActionError);
        });
        stopBtn.dataset.teamAction = 'stop';

        top.append(dot, nameEl, badge, stopBtn);
        row.appendChild(top);

        var interactive = Model.parseWorkerInteractivePrompt ? Model.parseWorkerInteractivePrompt(w) : null;
        var qDraft = null;
        var activeQuestion = null;
        if (st === 'needs_you' && interactive && interactive.kind === 'question' && interactive.questions.length > 0) {
          var promptSig = typeof w.agentStatus?.interactivePrompt === 'string'
            ? w.agentStatus.interactivePrompt
            : JSON.stringify(w.agentStatus?.interactivePrompt || '');
          qDraft = state.questionDraftByWorker.get(w.id);
          if (!qDraft || qDraft.promptSig !== promptSig) {
            qDraft = {
              promptSig: promptSig,
              step: 0,
              selections: interactive.questions.map(function () { return { indices: [] }; }),
            };
            state.questionDraftByWorker.set(w.id, qDraft);
          }
          if (qDraft.step >= interactive.questions.length) qDraft.step = 0;
          activeQuestion = interactive.questions[qDraft.step];
        }

        var summaryText = activeQuestion
          ? ((interactive.totalQuestions > 1 ? ((qDraft.step + 1) + '/' + interactive.totalQuestions + ' ') : '') + (activeQuestion.question || ''))
          : ((interactive && interactive.text)
              || w.checkpoint_text
              || w.agentStatus?.reason
              || w.agentStatus?.prompt
              || w.agentStatus?.lastMessage
              || '');
        if (summaryText) {
          var sub = doc.createElement('div');
          sub.className = 'am-roster-sub';
          sub.textContent = summaryText;
          row.appendChild(sub);
        }

        if (st === 'needs_you') {
          var bar = doc.createElement('div');
          bar.className = 'am-roster-inline-actions';
          appendWorkerActionButtons(bar, w, interactive, {
            compact: false,
            paneId: paneId,
            qDraft: qDraft,
            activeQuestion: activeQuestion,
          });
          row.appendChild(bar);
        }

        workerSection.appendChild(row);
      });
    }
    bodySections.push(workerSection);

    if (existingSheet && existingSheet.parentNode === doc.body && prevBody) {
      var existingTitle = existingSheet.querySelector('.am-mobile-sheet-title strong');
      var existingSub = existingSheet.querySelector('.am-mobile-sheet-title small');
      if (existingTitle) existingTitle.textContent = titleText;
      if (existingSub) existingSub.textContent = subText;
      prevBody.replaceChildren.apply(prevBody, bodySections);
      if (prevScrollTop > 0) prevBody.scrollTop = prevScrollTop;
      var existingCompose = existingSheet.querySelector('.am-mobile-compose');
      if (existingCompose) {
        if (existingCompose.dataset.paneId !== paneId) {
          existingCompose.dataset.paneId = paneId;
          if (prevInput && doc.activeElement !== prevInput) {
            prevInput.value = state.composeDraftByPane.get(paneId) || '';
          }
        }
        syncComposeSelectOptions(existingSelect, workers, paneId);
      } else {
        existingSheet.appendChild(createMobileCompose(paneId, workers));
      }
      return;
    }

    if (existingSheet) existingSheet.remove();

    var sheet = doc.createElement('section');
    sheet.id = 'am-mobile-team-sheet';
    sheet.className = 'am-mobile-sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', '团队与审批');

    var head = doc.createElement('div');
    head.className = 'am-mobile-sheet-head';
    var titleWrap = doc.createElement('div');
    titleWrap.className = 'am-mobile-sheet-title';
    var titleEl = doc.createElement('strong');
    titleEl.textContent = titleText;
    var subEl = doc.createElement('small');
    subEl.textContent = subText;
    titleWrap.append(titleEl, subEl);

    var closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'am-slot-icon-btn am-mobile-sheet-close';
    closeBtn.setAttribute('aria-label', '关闭团队面板');
    closeBtn.setAttribute('data-team-mobile-close', '');
    closeBtn.innerHTML = closeIconSvg();
    closeBtn.addEventListener('click', function () { closeMobileSheet(); });
    head.append(titleWrap, closeBtn);

    var body = doc.createElement('div');
    body.className = 'am-mobile-sheet-body';
    body.append.apply(body, bodySections);

    var compose = createMobileCompose(paneId, workers);
    sheet.append(head, body, compose);
    doc.body.appendChild(sheet);
    if (prevScrollTop > 0) body.scrollTop = prevScrollTop;
  }

  function openMobileSheet(opts) {
    if (!doc) return false;
    opts = opts || {};
    if (!_initialized) init();
    ensureMobileOverlayRegistered();
    if (global.AnymuxMobileOverlay && typeof global.AnymuxMobileOverlay.willOpen === 'function') {
      global.AnymuxMobileOverlay.willOpen(MOBILE_SHEET_BACK_ID, { level: 2 });
    }
    state.mobileSheetPaneId = opts.paneId || null;
    state.mobileSheetOpen = true;
    state.openPopoverPaneId = null;
    _mobileSheetSig = '';
    renderMobileSheet();
    if (global.AnymuxBackStack && typeof global.AnymuxBackStack.push === 'function') {
      global.AnymuxBackStack.push({
        id: MOBILE_SHEET_BACK_ID,
        level: 2,
        label: '团队与审批',
        onBack: function (ctx) {
          closeMobileSheet({ fromPopstate: Boolean(ctx && ctx.source === 'popstate') });
        },
      });
    }
    return true;
  }

  function syncDom(root) {
    if (!doc || !Model) return;
    if (_syncing) return;
    cancelScheduledSync();
    _syncing = true;
    try {
      var container = root || doc;
      var panes = container.querySelectorAll('.seam-pane[data-pane-id]');
      var seenPanes = new Set();
      var connectedPanes = new Set();
      panes.forEach(function (paneEl) {
        if (paneEl.closest('.am-roster-popover, .seam-stage-ghost')) return;
        var paneId = paneEl.dataset.paneId;
        if (!paneId) return;
        if (paneEl.closest('.is-parked, [hidden]')) {
          connectedPanes.add(paneId);
          return;
        }
        var railEl = paneEl.querySelector(':scope > .seam-rail');
        if (!railEl) return;
        seenPanes.add(paneId);
        connectedPanes.add(paneId);

        var paneWorkers = workersForPane(paneId);
        var paneGates = gatesForPane(paneId, paneWorkers);
        var summary = Model.summarizeTeam(paneWorkers, paneGates);

        renderHeaderPill(paneEl, railEl, paneWorkers, summary);
        renderRosterPopover(paneEl, railEl, paneWorkers, summary);
        renderFooterSlot(paneEl, summary);
      });
      if (!root) {
        prunePaneMaps(connectedPanes);
      }
      // Clean up any portaled popover whose pane is gone or no longer active.
      doc.querySelectorAll('body > .am-roster-popover').forEach(function (pop) {
        var owner = pop.dataset.ownerPaneId;
        if (!owner || !seenPanes.has(owner) || state.openPopoverPaneId !== owner) {
          pop.remove();
          if (owner) _popSigByPane.delete(owner);
        }
      });
      if (state.mobileSheetOpen) {
        renderMobileSheet();
      }
      _observer?.takeRecords?.();
    } finally {
      _syncing = false;
    }
  }

  function setSnapshot(data) {
    if (data && Array.isArray(data.workers)) {
      state.workers = data.workers.slice();
      var liveWorkerIds = new Set(state.workers.map(function (w) { return w && w.id; }).filter(Boolean));
      state.questionDraftByWorker.forEach(function (_v, wid) {
        if (!liveWorkerIds.has(wid)) state.questionDraftByWorker.delete(wid);
      });
    }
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

  function cancelInitialRefresh() {
    if (_initialRefreshTimer !== null) {
      global.clearTimeout(_initialRefreshTimer);
      _initialRefreshTimer = null;
    }
    if (_initialRefreshIdleId !== null && typeof global.cancelIdleCallback === 'function') {
      global.cancelIdleCallback(_initialRefreshIdleId);
      _initialRefreshIdleId = null;
    }
  }

  function runInitialRefresh() {
    cancelInitialRefresh();
    if (_disposed || _initialRefreshDone) return;
    if (doc && doc.visibilityState === 'hidden') return;
    _initialRefreshDone = true;
    refresh();
  }

  function scheduleInitialRefresh() {
    if (_disposed || _initialRefreshDone || _initialRefreshTimer !== null || _initialRefreshIdleId !== null) return;
    if (doc && doc.visibilityState === 'hidden') return;
    _initialRefreshTimer = global.setTimeout(function () {
      _initialRefreshTimer = null;
      if (_disposed || _initialRefreshDone) return;
      if (doc && doc.visibilityState === 'hidden') return;
      if (typeof global.requestIdleCallback === 'function') {
        _initialRefreshIdleId = global.requestIdleCallback(function () {
          _initialRefreshIdleId = null;
          runInitialRefresh();
        }, { timeout: INITIAL_REFRESH_DELAY_MS });
      } else {
        runInitialRefresh();
      }
    }, INITIAL_REFRESH_DELAY_MS);
  }

  function refresh() {
    cancelInitialRefresh();
    _initialRefreshDone = true;
    if (typeof global.fetch !== 'function') return Promise.resolve(getSnapshot());
    var seq = ++_refreshSeq;
    var lastErr = '';
    return Promise.all([
      requestJson('GET', '/api/orchestration/workers').catch(function (err) {
        if (err && err.message) lastErr = err.message;
        return null;
      }),
      requestJson('GET', '/api/orchestration/gates?status=pending').catch(function (err) {
        if (!lastErr && err && err.message) lastErr = err.message;
        return null;
      }),
    ]).then(function (pair) {
      if (_disposed || seq !== _refreshSeq) return getSnapshot();
      state.refreshError = (!pair[0] && !pair[1]) ? (lastErr || '刷新失败') : '';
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
    if (e.target && e.target.closest && (e.target.closest('.am-roster-popover') || e.target.closest('.am-header-pill') || e.target.closest('#ms-needs-you-pill') || e.target.closest('.blk-dialog-overlay'))) {
      return;
    }
    state.openPopoverPaneId = null;
    state.frozenOrder = null;
    syncDom();
  }

  function onDocumentKeydown(e) {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (doc.querySelector('.blk-dialog-overlay')) return;
    if (state.mobileSheetOpen) {
      e.preventDefault();
      e.stopPropagation();
      closeMobileSheet();
      return;
    }
    if (!state.openPopoverPaneId) return;
    var ownerPaneId = state.openPopoverPaneId;
    e.preventDefault();
    e.stopPropagation();
    state.openPopoverPaneId = null;
    state.frozenOrder = null;
    syncDom();
    var pill = Array.from(doc.querySelectorAll('.am-header-pill')).find(function (p) { return p.dataset.paneId === ownerPaneId; });
    if (pill && typeof pill.focus === 'function') pill.focus({ preventScroll: true });
  }

  function onHashChange() {
    if (state.mobileSheetOpen) {
      closeMobileSheet({ syncHistory: false });
    }
  }

  function onViewportChange() {
    if (state.openPopoverPaneId && isMobileMode()) {
      state.openPopoverPaneId = null;
      state.frozenOrder = null;
      syncDom();
    } else if (state.mobileSheetOpen && !isMobileMode()) {
      closeMobileSheet();
    }
    if (!state.openPopoverPaneId || !doc) return;
    var pop = doc.getElementById(popoverIdFor(state.openPopoverPaneId));
    if (!pop) return;
    var pill = Array.from(doc.querySelectorAll('.am-header-pill')).find(function (p) { return p.dataset.paneId === state.openPopoverPaneId; });
    if (pill) positionPopover(pop, pill);
  }

  function isIgnoredMutationTarget(target) {
    if (!target || target.nodeType !== 1 || !target.closest) return false;
    return Boolean(
      target.closest('.pane-body, .xterm, .am-roster-popover, .am-footer-slot, .am-header-pill, .blk-dialog-overlay, .seam-stage-ghost, .is-parked, [hidden], .fp-dock, .fp-overlay, .blk-frame, .perf-panel, #ms-sidebar, #ms-toast, #ms-modal')
    );
  }

  function nodeHasStageOrPane(node) {
    if (!node || node.nodeType !== 1) return false;
    var cl = node.classList;
    if (cl) {
      if (
        cl.contains('am-header-pill') ||
        cl.contains('am-roster-popover') ||
        cl.contains('am-footer-slot') ||
        cl.contains('blk-dialog-overlay') ||
        cl.contains('seam-stage-ghost')
      ) {
        return false;
      }
      if (cl.contains('seam-pane') || cl.contains('seam-rail') || cl.contains('seam-stage')) return true;
    }
    if (node.id === 'ms-view') return true;
    return Boolean(node.querySelector && node.querySelector('.seam-pane[data-pane-id], .seam-stage'));
  }

  function resolveObserveTarget() {
    if (!doc) return null;
    var activeStages = Array.prototype.filter.call(doc.querySelectorAll('.seam-stage'), function (st) {
      return !st.hidden && !st.classList.contains('is-parked');
    });
    if (activeStages.length === 1) return { target: activeStages[0], subtree: true };
    var msView = doc.getElementById('ms-view');
    if (msView) return { target: msView, subtree: true };
    if (activeStages.length > 1) return { target: activeStages[0].parentElement || doc.body, subtree: true };
    if (doc.body) return { target: doc.body, subtree: false };
    return null;
  }

  function onDomMutations(mutations) {
    if (_disposed || _syncing) return;
    var relevant = false;
    var stageChanged = false;
    for (var i = 0; i < mutations.length; i++) {
      var m = mutations[i];
      if (isIgnoredMutationTarget(m.target)) continue;
      var added = m.addedNodes;
      for (var a = 0; added && a < added.length; a++) {
        var an = added[a];
        if (!an || an.nodeType !== 1) continue;
        if ((an.classList && an.classList.contains('seam-stage')) || an.id === 'ms-view') {
          stageChanged = true;
        }
        if (nodeHasStageOrPane(an)) {
          relevant = true;
          if (!stageChanged && an.querySelector && an.querySelector('.seam-stage')) stageChanged = true;
        }
      }
      var removed = m.removedNodes;
      for (var r = 0; removed && r < removed.length; r++) {
        var rn = removed[r];
        if (!rn || rn.nodeType !== 1) continue;
        if (rn.classList && rn.classList.contains('seam-stage')) stageChanged = true;
        if (nodeHasStageOrPane(rn)) relevant = true;
      }
      if (relevant && stageChanged) break;
    }
    if (stageChanged) attachObserver();
    if (relevant) scheduleSyncDom();
  }

  function attachObserver() {
    if (!doc || typeof global.MutationObserver !== 'function') return;
    var next = resolveObserveTarget();
    if (!next || !next.target) return;
    if (_observer && _observedTarget === next.target && _observedTarget.isConnected && _observedSubtree === next.subtree) {
      return;
    }
    if (!_observer) {
      _observer = new global.MutationObserver(onDomMutations);
    } else {
      _observer.disconnect();
    }
    _observedTarget = next.target;
    _observedSubtree = next.subtree;
    _observer.observe(_observedTarget, next.subtree ? { childList: true, subtree: true } : { childList: true });
  }

  function onWorkbenchContextChange() {
    if (_disposed) return;
    attachObserver();
    scheduleSyncDom();
  }

  function onExternalSnapshot() {
    if (_disposed || _emittingSnapshot) return;
    attachObserver();
    scheduleSyncDom();
  }

  function onVisibilityChange() {
    if (_disposed || !doc || doc.visibilityState === 'hidden') return;
    if (!_initialRefreshDone) {
      scheduleInitialRefresh();
    }
  }

  function init() {
    if (!doc || _initialized) return;
    _initialized = true;
    _disposed = false;
    ensureMobileOverlayRegistered();
    attachObserver();
    doc.addEventListener('click', onDocumentClick);
    doc.addEventListener('keydown', onDocumentKeydown, true);
    doc.addEventListener('visibilitychange', onVisibilityChange);
    global.addEventListener?.('hashchange', onHashChange);
    global.addEventListener?.('resize', onViewportChange);
    global.addEventListener?.('scroll', onViewportChange, { capture: true, passive: true });
    global.addEventListener?.('anymux:orchestration-event', scheduleRefresh);
    global.addEventListener?.('workbench-focus-changed', onWorkbenchContextChange);
    global.addEventListener?.('terminal-context-changed', onWorkbenchContextChange);
    global.addEventListener?.('workbench-panes-changed', onWorkbenchContextChange);
    global.addEventListener?.('anymux:team-snapshot', onExternalSnapshot);
    scheduleInitialRefresh();
  }

  function dispose() {
    _initialized = false;
    _disposed = true;
    cancelScheduledSync();
    cancelInitialRefresh();
    _initialRefreshDone = false;
    if (_observer) {
      _observer.disconnect();
      _observer = null;
    }
    _observedTarget = null;
    _observedSubtree = false;
    if (_refreshTimer) {
      global.clearTimeout(_refreshTimer);
      _refreshTimer = null;
    }
    closeMobileSheet({ fromPopstate: false });
    if (doc) {
      doc.removeEventListener('click', onDocumentClick);
      doc.removeEventListener('keydown', onDocumentKeydown, true);
      doc.removeEventListener('visibilitychange', onVisibilityChange);
      doc.querySelectorAll('body > .am-roster-popover').forEach(function (pop) { pop.remove(); });
    }
    state.openPopoverPaneId = null;
    state.frozenOrder = null;
    state.activePendingIndexByPane.clear();
    state.composeTargetByPane.clear();
    state.composeDraftByPane.clear();
    state.questionDraftByWorker.clear();
    state.refreshError = '';
    _pillSigByPane.clear();
    _popSigByPane.clear();
    _slotSigByPane.clear();
    global.removeEventListener?.('hashchange', onHashChange);
    global.removeEventListener?.('resize', onViewportChange);
    global.removeEventListener?.('scroll', onViewportChange, true);
    global.removeEventListener?.('anymux:orchestration-event', scheduleRefresh);
    global.removeEventListener?.('workbench-focus-changed', onWorkbenchContextChange);
    global.removeEventListener?.('terminal-context-changed', onWorkbenchContextChange);
    global.removeEventListener?.('workbench-panes-changed', onWorkbenchContextChange);
    global.removeEventListener?.('anymux:team-snapshot', onExternalSnapshot);
  }

  var api = {
    init: init,
    dispose: dispose,
    refresh: refresh,
    setSnapshot: setSnapshot,
    getSnapshot: getSnapshot,
    getSnapshotForPane: getSnapshotForPane,
    getMobileSummary: getMobileSummary,
    openMobileSheet: openMobileSheet,
    closeMobileSheet: closeMobileSheet,
    syncDom: syncDom,
    performAction: performAction,
  };

  global.AnymuxTeamDock = api;
  global.TeamDock = api;

  if (doc) {
    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
      init();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
