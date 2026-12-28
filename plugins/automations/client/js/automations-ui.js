/* global Blocks, PanelSlots, AppShell */
(function () {
  'use strict';
  if (typeof window === 'undefined' || !window.PanelSlots || !window.Blocks) return;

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

  var SCHEDULE_PRESETS = [
    { label: '每 5 分钟', cron: '*/5 * * * *' },
    { label: '每小时', cron: '0 * * * *' },
    { label: '每天 9:00', cron: '0 9 * * *' },
    { label: '每周一', cron: '0 9 * * 1' },
  ];

  function ensureStyles() {
    if (document.getElementById('anymux-automations-style')) return;
    var style = document.createElement('style');
    style.id = 'anymux-automations-style';
    style.textContent = [
      '.ms-modal.auto-modal{width:min(760px,94vw);max-height:82dvh;padding:0;display:flex;flex-direction:column;overflow:hidden}',
      '.auto-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px;border-bottom:1px solid var(--workspace-line,var(--border))}',
      '.auto-head-title{display:inline-flex;align-items:center;gap:8px;min-width:0}',
      '.auto-head strong{font-size:14px;font-weight:600;color:var(--workspace-text,var(--text-primary));white-space:nowrap}',
      '.auto-host-pill{padding:2px 8px;border-radius:999px;border:1px solid var(--workspace-line,var(--border));font-size:11px;color:var(--workspace-muted,var(--text-secondary));white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px}',
      '.auto-body{flex:1 1 auto;overflow:auto;padding:14px 16px;display:flex;flex-direction:column;gap:12px}',
      '.auto-create-toggle{display:none;align-self:flex-start}',
      '.auto-modal.is-mobile .auto-create-toggle{display:inline-flex}',
      '.auto-form{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 12px;border:1px solid var(--workspace-line,var(--border));border-radius:10px;background:var(--workspace-bg,var(--bg-primary))}',
      '.auto-form[hidden]{display:none}',
      '.auto-presets{display:flex;flex-wrap:wrap;gap:6px;width:100%}',
      '.auto-preset-btn{font-size:12px;padding:0 10px;min-height:30px}',
      '.auto-preset-btn.is-active{border-color:var(--workspace-accent,var(--accent-blue));color:var(--workspace-accent,var(--accent-blue));background:color-mix(in srgb,var(--workspace-accent,var(--accent-blue)) 14%,transparent)}',
      '.auto-input{flex:1 1 160px;min-width:0;height:34px;padding:0 10px;border:1px solid var(--workspace-line-strong,var(--border));border-radius:7px;background:var(--workspace-panel,var(--bg-card));color:var(--workspace-text,var(--text-primary));font-size:13px}',
      '.auto-input:focus-visible{outline:2px solid var(--workspace-accent,var(--accent-blue));outline-offset:1px}',
      '.auto-list{display:flex;flex-direction:column;gap:8px}',
      '.auto-card{display:flex;flex-direction:column;gap:6px;padding:11px 13px;border:1px solid var(--workspace-line,var(--border));border-radius:10px;background:var(--workspace-panel,var(--bg-card))}',
      '.auto-card-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
      '.auto-card-left{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}',
      '.auto-title{font-weight:600;font-size:13px;color:var(--workspace-text,var(--text-primary))}',
      '.auto-badge{padding:2px 7px;border-radius:999px;font-size:11px;font-family:var(--ms-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-variant-numeric:tabular-nums;border:1px solid var(--workspace-line,var(--border));color:var(--workspace-muted,var(--text-secondary))}',
      '.auto-cmd{font-family:var(--ms-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:11.5px;color:var(--workspace-muted,var(--text-secondary));word-break:break-all}',
      '.auto-actions{display:flex;gap:6px;flex-wrap:wrap}',
      '.auto-modal .ms-btn.danger{color:var(--accent-red);border-color:color-mix(in srgb,var(--accent-red) 42%,var(--workspace-line,var(--border)));background:color-mix(in srgb,var(--accent-red) 8%,transparent)}',
      '.auto-modal .ms-btn.danger:hover,.auto-modal .ms-btn.danger:focus-visible{color:var(--accent-red);border-color:var(--accent-red);background:color-mix(in srgb,var(--accent-red) 15%,transparent)}',
      '@media (max-width:767px),(pointer:coarse) and (max-height:560px) and (max-width:1023px){.ms-modal.auto-modal{width:100%;max-height:calc(var(--mobile-viewport-height,100dvh) - env(safe-area-inset-top,0px) - 16px);padding-bottom:env(safe-area-inset-bottom,0px);border-radius:14px 14px 0 0}.auto-create-toggle{display:inline-flex;width:100%;justify-content:center}.auto-input{height:44px;font-size:16px;flex:1 1 100%}.auto-modal .ms-btn,.auto-preset-btn{min-height:44px}.auto-actions{width:100%}.auto-actions .ms-btn{flex:1 1 auto}}',
    ].join('');
    document.head.appendChild(style);
  }

  var STATUS_LABELS = {
    ok: '成功',
    success: '成功',
    succeeded: '成功',
    failed: '失败',
    error: '失败',
    running: '运行中',
    timeout: '超时',
    skipped: '已跳过',
  };

  function localizeRunStatus(raw) {
    var key = String(raw || '').trim().toLowerCase();
    return STATUS_LABELS[key] || (raw ? String(raw) : '成功');
  }

  function confirmDialog(opts) {
    if (typeof window.showConfirm === 'function') return window.showConfirm(opts);
    return Promise.resolve(window.confirm([opts.title, opts.message].filter(Boolean).join('\n')));
  }

  function modalFocusables(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    return Array.prototype.slice.call(root.querySelectorAll('*')).filter(function (node) {
      if (node.hidden || (node.closest && node.closest('[hidden]'))) return false;
      if (node.matches && node.matches('button,input,select,textarea')) return !node.disabled;
      return Boolean(node.matches && node.matches('a[href],summary,[tabindex]:not([tabindex="-1"])'));
    });
  }

  var activeClose = null;

  function openAutomationsModal() {
    ensureStyles();
    if (activeClose) activeClose(false);
    var existing = document.getElementById('auto-modal-backdrop');
    if (existing) existing.remove();
    var prevFocus = document.activeElement;
    var serverId = (window.Blocks.ui.currentContext && window.Blocks.ui.currentContext().serverId) || (window.Api?.activeServerId?.() || 'local');
    var hostLabel = resolveHostLabel(serverId);
    var client = window.Blocks.ui.client(serverId);
    var mobile = isMobileMode();
    var BACK_ID = 'automations-modal';

    var presetsHtml = '<div class="auto-presets" data-auto-presets>' + SCHEDULE_PRESETS.map(function (p) {
      return '<button type="button" class="ms-btn auto-preset-btn" data-auto-preset="' + p.cron + '">' + p.label + '</button>';
    }).join('') + '</div>';

    var backdrop = document.createElement('div');
    backdrop.id = 'auto-modal-backdrop';
    backdrop.className = 'ms-modal-backdrop';
    var modal = document.createElement('div');
    modal.className = 'ms-modal auto-modal' + (mobile ? ' is-mobile' : '');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', '定时任务');
    modal.innerHTML = '<div class="auto-head"><div class="auto-head-title"><strong>定时任务</strong><span class="auto-host-pill" data-auto-host></span></div><button type="button" class="ms-btn" data-auto-close>关闭</button></div>'
      + '<div class="auto-body">'
      + '<button type="button" class="ms-btn primary auto-create-toggle" data-auto-create-toggle aria-expanded="false">+ 新建定时任务</button>'
      + '<form class="auto-form" data-auto-form>'
      + '<input type="text" class="auto-input" name="name" placeholder="任务名称" aria-label="任务名称" required>'
      + '<input type="text" class="auto-input" name="schedule" placeholder="Cron 表达式，如 */15 * * * *" aria-label="Cron 表达式" required>'
      + presetsHtml
      + '<input type="text" class="auto-input" name="command" placeholder="执行的 Shell 命令" aria-label="执行的 Shell 命令" required>'
      + '<button type="submit" class="ms-btn primary">添加任务</button>'
      + '</form>'
      + '<div class="auto-list" data-auto-list>正在加载…</div>'
      + '</div>';
    modal.querySelector('[data-auto-host]').textContent = '主机：' + hostLabel;
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);

    var formEl = modal.querySelector('[data-auto-form]');
    var createToggleBtn = modal.querySelector('[data-auto-create-toggle]');
    if (mobile && formEl) {
      formEl.hidden = true;
    }
    if (createToggleBtn && formEl) {
      createToggleBtn.addEventListener('click', function () {
        var nextOpen = formEl.hidden;
        formEl.hidden = !nextOpen;
        createToggleBtn.setAttribute('aria-expanded', String(nextOpen));
        createToggleBtn.textContent = nextOpen ? '收起新建表单' : '+ 新建定时任务';
        if (nextOpen) {
          if (typeof formEl.scrollIntoView === 'function') formEl.scrollIntoView({ block: 'nearest' });
          var firstInput = formEl.querySelector('input');
          if (firstInput && typeof firstInput.focus === 'function') firstInput.focus({ preventScroll: true });
        }
      });
    }
    var scheduleInput = formEl ? formEl.querySelector('input[name="schedule"]') : null;
    modal.querySelectorAll('[data-auto-preset]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!scheduleInput) return;
        scheduleInput.value = btn.getAttribute('data-auto-preset') || '';
        modal.querySelectorAll('[data-auto-preset]').forEach(function (b) {
          b.classList.toggle('is-active', b === btn);
        });
      });
    });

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
        label: '定时任务',
        onBack: function () { close(false, { fromPopstate: true }); },
      });
    }
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('hashchange', onHashChange);
    modal.querySelector('[data-auto-close]').addEventListener('click', function () { close(); });
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) close(); });

    var nameInput = modal.querySelector('[data-auto-form] input[name="name"]');
    if (nameInput && !mobile) nameInput.focus();

    function refresh() {
      var list = modal.querySelector('[data-auto-list]');
      client.get('/api/automations').then(function (data) {
        var jobs = data.jobs || [];
        list.replaceChildren();
        if (!jobs.length) { list.textContent = '暂无定时任务。'; return; }
        jobs.forEach(function (job) {
          var card = document.createElement('div');
          card.className = 'auto-card';
          var row = document.createElement('div');
          row.className = 'auto-card-row';
          var left = document.createElement('div');
          left.className = 'auto-card-left';
          var title = document.createElement('span');
          title.className = 'auto-title';
          title.textContent = job.name;
          var sched = document.createElement('span');
          sched.className = 'auto-badge';
          sched.textContent = job.schedule;
          left.append(title, sched);
          if (job.lastStatus) {
            var status = document.createElement('span');
            status.className = 'auto-badge';
            status.textContent = '上次: ' + localizeRunStatus(job.lastStatus);
            left.appendChild(status);
          }
          var acts = document.createElement('div');
          acts.className = 'auto-actions';
          var runBtn = document.createElement('button');
          runBtn.type = 'button'; runBtn.className = 'ms-btn'; runBtn.textContent = '立即执行';
          runBtn.addEventListener('click', function () {
            if (runBtn.disabled) return;
            runBtn.disabled = true;
            client.post('/api/automations/' + encodeURIComponent(job.id) + '/run', {}).then(function (res) {
              window.AppShell?.toast?.('执行完成: ' + localizeRunStatus(res.run?.status));
              refresh();
            }).catch(function (err) {
              window.AppShell?.toast?.(err.message || '执行失败');
            }).finally(function () {
              if (runBtn.isConnected) runBtn.disabled = false;
            });
          });
          var delBtn = document.createElement('button');
          delBtn.type = 'button'; delBtn.className = 'ms-btn danger'; delBtn.textContent = '删除';
          delBtn.addEventListener('click', function () {
            if (delBtn.disabled) return;
            confirmDialog({
              title: '删除定时任务',
              message: '确定删除「' + job.name + '」？',
              confirmText: '删除',
              danger: true,
            }).then(function (ok) {
              if (!ok) return;
              delBtn.disabled = true;
              return client.del('/api/automations/' + encodeURIComponent(job.id))
                .then(function () {
                  window.AppShell?.toast?.('已删除定时任务：' + job.name);
                  refresh();
                })
                .catch(function (err) { window.AppShell?.toast?.(err.message || '删除失败'); })
                .finally(function () { if (delBtn.isConnected) delBtn.disabled = false; });
            });
          });
          acts.append(runBtn, delBtn);
          row.append(left, acts);
          var cmd = document.createElement('div');
          cmd.className = 'auto-cmd';
          cmd.textContent = job.command;
          card.append(row, cmd);
          list.appendChild(card);
        });
      }).catch(function (err) {
        if (!backdrop.isConnected) return;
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
        retry.addEventListener('click', refresh);
        errBox.append(msg, retry);
        list.appendChild(errBox);
      });
    }

    modal.querySelector('[data-auto-form]').addEventListener('submit', function (e) {
      e.preventDefault();
      var form = e.currentTarget;
      var submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn && submitBtn.disabled) return;
      if (submitBtn) submitBtn.disabled = true;
      client.post('/api/automations', {
        name: form.name.value.trim(),
        schedule: form.schedule.value.trim(),
        command: form.command.value.trim(),
      }).then(function () {
        form.reset();
        modal.querySelectorAll('[data-auto-preset]').forEach(function (b) { b.classList.remove('is-active'); });
        if (mobile && formEl && createToggleBtn) {
          formEl.hidden = true;
          createToggleBtn.setAttribute('aria-expanded', 'false');
          createToggleBtn.textContent = '+ 新建定时任务';
        }
        refresh();
      }).catch(function (err) {
        window.AppShell?.toast?.(err.message || '添加失败');
      }).finally(function () {
        if (submitBtn && submitBtn.isConnected) submitBtn.disabled = false;
      });
    });

    refresh();
  }

  PanelSlots.commands.register({
    id: 'automations',
    order: 27,
    group: 'block',
    title: '定时任务',
    icon: 'activity',
    run: openAutomationsModal,
    keywords: 'automation cron schedule timer task 定时 自动 任务',
  });
})();
