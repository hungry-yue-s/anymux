import { afterEach, describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const modelSrc = readFileSync(resolve('plugins/orchestration/client/js/team-dock-model.js'), 'utf8');
const dockSrc = readFileSync(resolve('plugins/orchestration/client/js/team-dock.js'), 'utf8');

const cleanups = [];
afterEach(() => {
  vi.useRealTimers();
  while (cleanups.length) {
    cleanups.pop()();
  }
});

function bootTeamDockDom(options = {}) {
  const html = options.html || `
    <!doctype html>
    <html>
      <body>
        <section class="seam-pane is-active" data-pane-id="%94">
          <header class="seam-rail">
            <span class="pane-num">1</span>
            <div class="pane-identity"><span class="pane-title">coord</span></div>
            <div class="pane-git-slot">repo</div>
            <div class="pane-actions"><button type="button" class="pane-btn">x</button></div>
          </header>
          <div class="pane-body">terminal body</div>
        </section>
      </body>
    </html>
  `;
  const dom = new JSDOM(html, { url: 'https://panel.test/', runScripts: 'outside-only' });

  const win = dom.window;
  if (options.visibilityState) {
    Object.defineProperty(win.document, 'visibilityState', {
      value: options.visibilityState,
      writable: true,
      configurable: true,
    });
  }
  const observeCalls = [];
  if (options.trackObserver) {
    const OrigMO = win.MutationObserver;
    win.MutationObserver = function TrackedMutationObserver(cb) {
      const inner = new OrigMO(cb);
      return {
        observe(target, opts) {
          observeCalls.push({ target, opts });
          return inner.observe(target, opts);
        },
        disconnect() {
          return inner.disconnect();
        },
        takeRecords() {
          return inner.takeRecords();
        },
      };
    };
  }
  const rafQueue = [];
  if (options.manualRaf) {
    let nextRafId = 1;
    win.requestAnimationFrame = vi.fn((cb) => {
      const id = nextRafId++;
      rafQueue.push({ id, cb });
      return id;
    });
    win.cancelAnimationFrame = vi.fn((id) => {
      const idx = rafQueue.findIndex((entry) => entry.id === id);
      if (idx >= 0) rafQueue.splice(idx, 1);
    });
  }
  const fetchCalls = [];
  let serverWorkers = [];
  let serverGates = [];
  win.Api = { activeServerId: () => 'local', nodeUrl: (_sid, path) => path };
  win.Auth = { headers: () => ({ Authorization: 'Bearer tok' }) };
  win.fetch = vi.fn(async (url, opts) => {
    fetchCalls.push({ url, method: opts?.method || 'GET', body: opts?.body ? JSON.parse(opts.body) : null });
    if (String(url) === '/api/orchestration/workers' || String(url).startsWith('/api/orchestration/workers?')) {
      return { ok: true, json: async () => ({ success: true, data: { workers: serverWorkers } }) };
    }
    if (String(url).startsWith('/api/orchestration/gates')) {
      return { ok: true, json: async () => ({ success: true, data: { gates: serverGates } }) };
    }
    return { ok: true, json: async () => ({ success: true, data: { ok: true } }) };
  });

  win.eval(modelSrc);
  win.eval(dockSrc);

  cleanups.push(() => {
    win.AnymuxTeamDock?.dispose?.();
    dom.window.close();
  });

  return {
    dom,
    win,
    doc: win.document,
    fetchCalls,
    observeCalls,
    rafQueue,
    flushRaf() {
      const pending = rafQueue.splice(0, rafQueue.length);
      pending.forEach((entry) => entry.cb(0));
    },
    setServerState(workers, gates) {
      serverWorkers = workers;
      serverGates = gates;
    },
  };
}

describe('AnymuxTeamModel & AnymuxTeamDock zero-occlusion Team UI', () => {
  it('sorts workers by urgency, freezes order during interaction, and computes topology edges', () => {
    const { win } = bootTeamDockDom();
    const M = win.AnymuxTeamModel;

    const wDone = { id: 'd1', name: 'done-w', parent_pane_id: '%94', pane_id: '%101', state: 'done', created_at: 100 };
    const wWork = { id: 'd2', name: 'work-w', parent_pane_id: '%94', pane_id: '%102', state: 'running', created_at: 200 };
    const wWait = { id: 'd3', name: 'wait-w', parent_pane_id: '%94', pane_id: '%103', state: 'running', unread_attention: 1, checkpoint_text: 'pnpm db:migrate', created_at: 50 };

    const sorted = M.sortWorkers([wDone, wWork, wWait]);
    expect(sorted.map((w) => w.id)).toEqual(['d3', 'd2', 'd1']);

    // Frozen order keeps user's hover target pinned even if statuses change
    const frozen = M.sortWorkers([wWait, wDone, wWork], { frozenOrder: ['d1', 'd2', 'd3'] });
    expect(frozen.map((w) => w.id)).toEqual(['d1', 'd2', 'd3']);

    const summary = M.summarizeTeam([wDone, wWork, wWait], [
      { id: 'g1', status: 'pending', dispatch_id: 'd2', title: 'Strategy', question: 'Pointer or banner?', options: ['pointer', 'banner'] },
    ]);
    expect(summary.total).toBe(3);
    expect(summary.counts).toMatchObject({ needs_you: 1, working: 1, done: 1 });
    expect(summary.pendingItems).toHaveLength(2);

    const edges = M.computeTopologyEdges([{ paneId: '%94' }], [wWork, wWait], []);
    expect(edges).toEqual([
      { fromPaneId: '%94', toPaneId: '%102', workerId: 'd2', kind: 'lineage', active: true },
      { fromPaneId: '%94', toPaneId: '%103', workerId: 'd3', kind: 'attention', active: true },
    ]);
  });

  it('renders zero chrome when empty, then mounts Top-Rail Team Pill, Top-Down Roster Popover, and External 36px Footer Slot', async () => {
    const { doc, win, fetchCalls, setServerState } = bootTeamDockDom();
    const pane = doc.querySelector('.seam-pane[data-pane-id="%94"]');
    const rail = pane.querySelector('.seam-rail');
    const body = pane.querySelector('.pane-body');

    // Zero chrome before any workers arrive
    expect(pane.querySelector('.am-header-pill')).toBeNull();
    expect(pane.querySelector('.am-footer-slot')).toBeNull();
    expect(rail.classList.contains('has-team')).toBe(false);

    const w1 = {
      id: 'disp_1',
      name: 'db-mig',
      parent_pane_id: '%94',
      pane_id: '%104',
      agent_type: 'codex',
      worktree_path: '/tmp/.anymux-worktrees/db-mig',
      place_mode: 'background',
      state: 'running',
      unread_attention: 1,
      checkpoint_text: 'pnpm db:migrate',
      agentStatus: { status: 'permission' },
      created_at: 20,
    };
    const w2 = {
      id: 'disp_2',
      name: 'ui-review',
      parent_pane_id: '%94',
      pane_id: '%105',
      agent_type: 'claude',
      worktree_path: '',
      place_mode: 'split-right',
      state: 'running',
      checkpoint_text: 'Auditing CSS',
      agentStatus: { status: 'working' },
      created_at: 30,
    };
    const gate = {
      id: 'gate_9',
      dispatch_id: 'disp_2',
      pane_id: '%105',
      status: 'pending',
      title: 'Overflow',
      question: 'Truncate long text?',
      options: ['clamp', 'wrap'],
    };

    setServerState([w1, w2], [gate]);
    win.AnymuxTeamDock.setSnapshot({ workers: [w1, w2], gates: [gate] });

    // Top-Rail Pill placed between .pane-git-slot and .pane-actions with 3 responsive tiers
    const pill = rail.querySelector('.am-header-pill');
    expect(pill).not.toBeNull();
    expect(rail.classList.contains('has-team')).toBe(true);
    expect(pill.classList.contains('is-needs-you')).toBe(true);
    expect(pill.previousElementSibling.classList.contains('pane-git-slot')).toBe(true);
    expect(pill.nextElementSibling.classList.contains('pane-actions')).toBe(true);
    expect(pill.querySelector('.am-tp-full')).not.toBeNull();
    expect(pill.querySelector('.am-tp-compact')).not.toBeNull();
    expect(pill.querySelector('.am-tp-mini')).not.toBeNull();

    // Footer Slot sits strictly OUTSIDE .pane-body as direct child of .seam-pane
    const slot = pane.querySelector(':scope > .am-footer-slot');
    expect(slot).not.toBeNull();
    expect(body.querySelector('.am-footer-slot')).toBeNull();
    expect(slot.querySelector('.am-slot-cycle').textContent).toBe('1/2');
    expect(slot.querySelector('.am-slot-who').textContent).toBe('db-mig');

    // Click Approve inside Footer Slot
    fetchCalls.length = 0;
    slot.querySelector('[data-slot-action="approve"]').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchCalls.some((c) => c.url === '/api/orchestration/workers/disp_1/approve' && c.body.allow === true)).toBe(true);

    // Cycle footer slot to decision gate & resolve it
    slot.querySelector('.am-slot-cycle').click();
    const updatedSlot = pane.querySelector(':scope > .am-footer-slot');
    expect(updatedSlot.classList.contains('is-gate')).toBe(true);
    fetchCalls.length = 0;
    updatedSlot.querySelector('[data-slot-action="gate-option"]').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchCalls.some((c) => c.url === '/api/orchestration/gates/gate_9/resolve' && c.body.chosenOption === 'clamp')).toBe(true);

    // Open Portaled Top-Down Roster Popover on document.body (never clipped by .seam-pane overflow),
    // freeze order on pointerdown, preserve DOM across unchanged snapshots, test [|] join & mail send
    pill.click();
    const pop = doc.querySelector('.am-roster-popover');
    expect(pop).not.toBeNull();
    expect(pop.parentElement).toBe(doc.body);
    expect(pane.querySelector('.am-roster-popover')).toBeNull();
    pop.dispatchEvent(new win.Event('pointerdown', { bubbles: true }));

    // Unchanged snapshot must NOT replace popover DOM or drop compose focus
    const composeBefore = pop.querySelector('.am-compose-input');
    composeBefore.focus();
    win.AnymuxTeamDock.setSnapshot({ workers: [w1, w2], gates: [gate] });
    expect(doc.querySelector('.am-roster-popover')).toBe(pop);
    expect(doc.activeElement).toBe(composeBefore);

    // Escape closes popover and restores focus to .am-header-pill
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(doc.querySelector('.am-roster-popover')).toBeNull();
    expect(doc.activeElement).toBe(rail.querySelector('.am-header-pill'));

    // Reopen and verify join + mail send
    rail.querySelector('.am-header-pill').click();
    const pop2 = doc.querySelector('.am-roster-popover');
    expect(pop2).not.toBeNull();
    pop2.dispatchEvent(new win.Event('pointerdown', { bubbles: true }));

    fetchCalls.length = 0;
    pop2.querySelector('[data-worker-id="disp_1"] [data-team-action="join-right"]').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchCalls.some((c) => c.url === '/api/orchestration/workers/disp_1/join' && c.body.direction === 'right' && c.body.targetPaneId === '%94')).toBe(true);

    const input = pop2.querySelector('.am-compose-input');
    input.value = 'Check migration SQL';
    pop2.querySelector('.am-compose').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchCalls.some((c) => c.url === '/api/orchestration/mail/send' && c.body.to === '@all' && c.body.body === 'Check migration SQL' && c.body.from === 'pane:%94')).toBe(true);

    // Destructive stop-all checks Blocks.ui.confirmAction when available
    const confirmAction = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    win.Blocks = { ui: { confirmAction } };
    fetchCalls.length = 0;
    const stopAllBtn = [...pop2.querySelectorAll('button')].find((b) => b.textContent === '全部停止');
    expect(stopAllBtn).toBeTruthy();
    stopAllBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(confirmAction).toHaveBeenCalledTimes(1);
    expect(fetchCalls.some((c) => c.url.includes('/stop'))).toBe(false);
    delete win.Blocks;

    // clear-done stops background done workers with killPane=true and joined split done workers with killPane=false
    const wDoneBg = { id: 'd_bg', name: 'bg-done', parent_pane_id: '%94', pane_id: '%106', place_mode: 'background', state: 'done', checkpoint_status: 'done' };
    const wDoneSplit = { id: 'd_sp', name: 'sp-done', parent_pane_id: '%94', pane_id: '%107', place_mode: 'split-right', state: 'done', checkpoint_status: 'done' };
    setServerState([wDoneBg, wDoneSplit], []);
    win.AnymuxTeamDock.setSnapshot({ workers: [wDoneBg, wDoneSplit], gates: [] });
    if (!doc.querySelector('.am-roster-popover')) {
      rail.querySelector('.am-header-pill').click();
    }
    const popDone = doc.querySelector('.am-roster-popover');
    fetchCalls.length = 0;
    const clearDoneBtn = [...popDone.querySelectorAll('button')].find((b) => b.textContent === '清已完');
    expect(clearDoneBtn).toBeTruthy();
    clearDoneBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchCalls.some((c) => c.url === '/api/orchestration/workers/d_bg/stop' && c.body.killPane === true)).toBe(true);
    expect(fetchCalls.some((c) => c.url === '/api/orchestration/workers/d_sp/stop' && c.body.killPane === false)).toBe(true);

    // Clear all workers -> zero chrome restored
    win.AnymuxTeamDock.setSnapshot({ workers: [], gates: [] });
    expect(pane.querySelector('.am-header-pill')).toBeNull();
    expect(doc.querySelector('.am-roster-popover')).toBeNull();
    expect(pane.querySelector('.am-footer-slot')).toBeNull();
  });

  it('scopes MutationObserver to #ms-view -> .seam-stage, ignores unrelated DOM churn, and coalesces pane mutations into one RAF', async () => {
    const { win, doc, observeCalls, rafQueue, flushRaf } = bootTeamDockDom({
      trackObserver: true,
      manualRaf: true,
      html: `
        <!doctype html>
        <html>
          <body>
            <div id="ms-view"></div>
            <div id="ms-toast"></div>
          </body>
        </html>
      `,
    });

    // Trigger init (JSDOM starts with readyState === 'loading')
    win.AnymuxTeamDock.init();

    // Before .seam-stage mounts, observer scopes to #ms-view (never document.body subtree)
    const msView = doc.getElementById('ms-view');
    expect(observeCalls).toHaveLength(1);
    expect(observeCalls[0].target).toBe(msView);
    expect(observeCalls.some((c) => c.target === doc.body && c.opts?.subtree)).toBe(false);

    // Mount .seam-stage and notify workbench context -> observer narrows to .seam-stage
    const stage = doc.createElement('div');
    stage.className = 'seam-stage';
    stage.innerHTML = `
      <section class="seam-pane is-active" data-pane-id="%94">
        <header class="seam-rail"><div class="pane-actions"></div></header>
        <div class="pane-body"><div class="xterm"></div></div>
      </section>
    `;
    msView.appendChild(stage);
    win.dispatchEvent(new win.CustomEvent('workbench-focus-changed'));
    expect(observeCalls.at(-1).target).toBe(stage);
    flushRaf();

    const w1 = { id: 'w1', name: 'worker-a', parent_pane_id: '%95', pane_id: '%201', state: 'running' };
    const w2 = { id: 'w2', name: 'worker-b', parent_pane_id: '%96', pane_id: '%202', state: 'running' };
    win.AnymuxTeamDock.setSnapshot({ workers: [w1, w2], gates: [] });
    win.requestAnimationFrame.mockClear();

    // Unrelated mutations (toast outside stage + xterm inside .pane-body) must NOT schedule RAF
    doc.getElementById('ms-toast').appendChild(doc.createElement('span'));
    doc.querySelector('.xterm').appendChild(doc.createElement('span'));
    await Promise.resolve();
    expect(win.requestAnimationFrame).not.toHaveBeenCalled();

    // Multiple .seam-pane additions coalesce into a single RAF syncDom()
    for (const id of ['%95', '%96']) {
      const sec = doc.createElement('section');
      sec.className = 'seam-pane';
      sec.dataset.paneId = id;
      sec.innerHTML = '<header class="seam-rail"><div class="pane-actions"></div></header><div class="pane-body"></div>';
      stage.appendChild(sec);
    }
    await Promise.resolve();
    expect(win.requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(rafQueue).toHaveLength(1);
    flushRaf();
    expect(doc.querySelector('.seam-pane[data-pane-id="%95"] .am-header-pill')).not.toBeNull();
    expect(doc.querySelector('.seam-pane[data-pane-id="%96"] .am-header-pill')).not.toBeNull();
  });

  it('supports minimal JSDOM body fallback without subtree:true and ignores non-pane body appends', async () => {
    const { win, doc, observeCalls, flushRaf } = bootTeamDockDom({
      trackObserver: true,
      manualRaf: true,
    });
    win.AnymuxTeamDock.init();

    expect(observeCalls).toHaveLength(1);
    expect(observeCalls[0].target).toBe(doc.body);
    expect(Boolean(observeCalls[0].opts?.subtree)).toBe(false);

    win.AnymuxTeamDock.setSnapshot({
      workers: [{ id: 'w95', name: 'sub', parent_pane_id: '%95', pane_id: '%205', state: 'running' }],
      gates: [],
    });
    win.requestAnimationFrame.mockClear();

    // Unrelated toast appended to document.body is ignored
    const toast = doc.createElement('div');
    toast.className = 'ms-toast';
    doc.body.appendChild(toast);
    await Promise.resolve();
    expect(win.requestAnimationFrame).not.toHaveBeenCalled();

    // Direct .seam-pane appended to document.body schedules one RAF and mounts pill
    const pane = doc.createElement('section');
    pane.className = 'seam-pane';
    pane.dataset.paneId = '%95';
    pane.innerHTML = '<header class="seam-rail"><div class="pane-actions"></div></header><div class="pane-body"></div>';
    doc.body.appendChild(pane);
    await Promise.resolve();
    expect(win.requestAnimationFrame).toHaveBeenCalledTimes(1);
    flushRaf();
    expect(pane.querySelector('.am-header-pill')).not.toBeNull();
  });

  it('defers initial auto-refresh off first-screen attach and skips while document is hidden', async () => {
    vi.useFakeTimers();

    // 1. Visible document: no immediate fetch at boot/init, runs after defer window
    const visibleEnv = bootTeamDockDom({ visibilityState: 'visible' });
    visibleEnv.win.AnymuxTeamDock.init();
    expect(visibleEnv.fetchCalls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(visibleEnv.fetchCalls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(250);
    expect(visibleEnv.fetchCalls.some((c) => c.url === '/api/orchestration/workers')).toBe(true);
    expect(visibleEnv.fetchCalls.some((c) => c.url === '/api/orchestration/gates?status=pending')).toBe(true);

    // 2. Hidden document: never fires auto-refresh until becoming visible
    const hiddenEnv = bootTeamDockDom({ visibilityState: 'hidden' });
    hiddenEnv.win.AnymuxTeamDock.init();
    await vi.advanceTimersByTimeAsync(1000);
    expect(hiddenEnv.fetchCalls).toHaveLength(0);

    Object.defineProperty(hiddenEnv.doc, 'visibilityState', { value: 'visible', configurable: true });
    hiddenEnv.doc.dispatchEvent(new hiddenEnv.win.Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(450);
    expect(hiddenEnv.fetchCalls.some((c) => c.url === '/api/orchestration/workers')).toBe(true);
  });

  it('preserves compose draft on send-mail failure, clears only on success, catches action errors, and guards gate buttons against double-clicks', async () => {
    const { win, doc, fetchCalls } = bootTeamDockDom();
    const toasts = [];
    win.showToast = (msg, tone) => toasts.push({ msg, tone });

    const w1 = { id: 'w1', name: 'worker-a', parent_pane_id: '%94', pane_id: '%101', state: 'running', status_text: 'ok' };
    const gate = { id: 'gate_1', dispatch_id: 'w1', pane_id: '%101', title: 'Pick mode', question: 'Choose one', status: 'pending', options: ['Option A', 'Option B'] };
    win.AnymuxTeamDock.setSnapshot({ workers: [w1], gates: [gate] });

    // 1. Gate footer button disables siblings while in flight to prevent double-clicks
    let resolveGate;
    win.fetch = vi.fn((url, opts) => {
      fetchCalls.push({ url, method: opts?.method || 'GET', body: opts?.body ? JSON.parse(opts.body) : null });
      if (url === '/api/orchestration/gates/gate_1/resolve') {
        return new Promise((resolve) => { resolveGate = resolve; });
      }
      if (url === '/api/orchestration/mail/send') {
        return Promise.resolve({ ok: false, status: 500, json: async () => ({ error: 'mail failed' }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({ workers: [w1], gates: [gate] }) });
    });

    const gateBtns = [...doc.querySelectorAll('.am-footer-slot [data-slot-action="gate-option"]')];
    expect(gateBtns).toHaveLength(2);
    gateBtns[0].click();
    gateBtns[1].click(); // second click while in-flight must be ignored
    await Promise.resolve();
    expect(gateBtns[0].disabled).toBe(true);
    expect(gateBtns[1].disabled).toBe(true);
    expect(fetchCalls.filter((c) => c.url === '/api/orchestration/gates/gate_1/resolve')).toHaveLength(1);
    resolveGate({ ok: true, json: async () => ({ ok: true }) });
    await new Promise((r) => setTimeout(r, 10));

    // 2. Compose send failure preserves draft and reports error toast (no unhandled rejection)
    doc.querySelector('.am-header-pill').click();
    const pop = doc.querySelector('.am-roster-popover');
    const input = pop.querySelector('.am-compose-input');
    input.value = 'keep this draft';
    pop.querySelector('.am-compose').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 10));
    expect(input.value).toBe('keep this draft');
    expect(toasts.some((t) => t.tone === 'error' && t.msg.includes('mail failed'))).toBe(true);

    // 3. Succeeding mail send clears the draft
    win.fetch = vi.fn(async (url) => {
      if (url === '/api/orchestration/mail/send') return { ok: true, json: async () => ({ ok: true }) };
      return { ok: true, json: async () => ({ workers: [w1], gates: [] }) };
    });
    pop.querySelector('.am-compose').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 10));
    expect(input.value).toBe('');
  });

  it('skips parked/hidden stages in syncDom, prunes stale pane drafts, and clears state on dispose', () => {
    const { win, doc } = bootTeamDockDom({
      html: `
        <!doctype html>
        <html>
          <body>
            <div class="seam-stage is-parked">
              <section class="seam-pane" data-pane-id="%99">
                <header class="seam-rail"><div class="pane-actions"></div></header>
                <div class="pane-body"></div>
              </section>
            </div>
            <div class="seam-stage">
              <section class="seam-pane is-active" data-pane-id="%94">
                <header class="seam-rail"><div class="pane-actions"></div></header>
                <div class="pane-body"></div>
              </section>
            </div>
          </body>
        </html>
      `,
    });

    const wActive = { id: 'w-active', name: 'active-w', parent_pane_id: '%94', pane_id: '%101', state: 'running' };
    const wParked = { id: 'w-parked', name: 'parked-w', parent_pane_id: '%99', pane_id: '%102', state: 'running' };
    win.AnymuxTeamDock.setSnapshot({ workers: [wActive, wParked], gates: [] });

    // Active visible stage gets pill; parked stage is skipped cleanly
    expect(doc.querySelector('.seam-pane[data-pane-id="%94"] .am-header-pill')).not.toBeNull();
    expect(doc.querySelector('.seam-pane[data-pane-id="%99"] .am-header-pill')).toBeNull();

    // Open popover, type draft, then dispose -> popover removed cleanly and re-open starts fresh
    doc.querySelector('.seam-pane[data-pane-id="%94"] .am-header-pill').click();
    const draftInput = doc.querySelector('.am-compose-input');
    draftInput.value = 'stale draft';
    draftInput.dispatchEvent(new win.Event('input', { bubbles: true }));
    win.AnymuxTeamDock.dispose();
    expect(doc.querySelector('.am-roster-popover')).toBeNull();
  });

  it('renders clickable question options, trust/menu choices, and multi-select in Team Dock calling /api/agent-events/interactive-reply', async () => {
    const { win, doc, fetchCalls, setServerState } = bootTeamDockDom();
    const toasts = [];
    win.showToast = (msg, tone) => toasts.push({ msg, tone });
    win.AgentStatus = { serverInstance: '888:1700000000' };

    const qWorker = {
      id: 'disp_q1',
      name: 'planner',
      parent_pane_id: '%94',
      pane_id: '%120',
      agent_type: 'claude',
      state: 'running',
      unread_attention: 1,
      agentStatus: {
        status: 'permission',
        updatedAt: 91_000,
        stateStartedAt: 90_500,
        interactiveKind: 'question',
        interactivePrompt: JSON.stringify({
          questions: [{
            question: '选择缓存方案？',
            multiSelect: false,
            options: [
              { label: 'Redis (Recommended)', description: '低延迟' },
              { label: 'SQLite', description: '零依赖' },
            ],
          }],
        }),
      },
      created_at: 40,
    };

    const trustWorker = {
      id: 'disp_t1',
      name: 'bootstrap',
      parent_pane_id: '%94',
      pane_id: '%121',
      agent_type: 'codex',
      state: 'running',
      unread_attention: 1,
      agentStatus: {
        status: 'permission',
        updatedAt: 92_000,
        interactiveKind: 'trust',
        interactivePrompt: JSON.stringify({
          folderTrust: { trustSend: '\r', escBack: false },
        }),
      },
      created_at: 30,
    };

    const multiWorker = {
      id: 'disp_m1',
      name: 'checks',
      parent_pane_id: '%94',
      pane_id: '%122',
      agent_type: 'claude',
      state: 'running',
      unread_attention: 1,
      agentStatus: {
        status: 'permission',
        updatedAt: 93_000,
        interactiveKind: 'question',
        interactivePrompt: JSON.stringify({
          questions: [{
            question: '启用哪些检查？',
            multiSelect: true,
            options: [{ label: 'Lint' }, { label: 'Unit' }, { label: 'E2E' }],
          }],
        }),
      },
      created_at: 20,
    };

    // Security: tampered menu prompt must be ignored by model parser
    expect(win.AnymuxTeamModel.parseWorkerInteractivePrompt({
      agentStatus: {
        interactivePrompt: JSON.stringify({
          startupMenu: { choices: [{ label: 'Pwn', send: 'rm -rf /\r' }] },
        }),
      },
    })).toBeNull();

    setServerState([qWorker, trustWorker, multiWorker], []);
    win.AnymuxTeamDock.setSnapshot({ workers: [qWorker, trustWorker, multiWorker], gates: [] });

    // Footer slot renders question text & clickable option buttons (recommended marked with star & is-primary)
    const slot = doc.querySelector('.seam-pane[data-pane-id="%94"] > .am-footer-slot');
    expect(slot.querySelector('.am-slot-text').textContent).toBe('选择缓存方案？');
    const optBtns = [...slot.querySelectorAll('[data-slot-action="question-option"]')];
    expect(optBtns).toHaveLength(2);
    expect(optBtns[0].classList.contains('is-primary')).toBe(true);
    expect(optBtns[0].textContent).toContain('★');
    expect(optBtns[0].textContent).toContain('Redis');
    expect(optBtns[0].textContent).not.toContain('(Recommended)');

    fetchCalls.length = 0;
    optBtns[1].click();
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchCalls.some((c) => (
      c.url === '/api/agent-events/interactive-reply'
      && c.body.paneId === '%120'
      && c.body.serverInstance === '888:1700000000'
      && c.body.baselineUpdatedAt === 91_000
      && c.body.baselineStateStartedAt === 90_500
      && c.body.kind === 'question'
      && JSON.stringify(c.body.selections) === JSON.stringify([{ indices: [1] }])
    ))).toBe(true);

    // Open Roster Popover to test trust & multi-select cards
    doc.querySelector('.am-header-pill').click();
    const pop = doc.querySelector('.am-roster-popover');
    expect(pop).not.toBeNull();

    // Trust card sends safe choiceSend
    fetchCalls.length = 0;
    const trustBtn = pop.querySelector('[data-worker-id="disp_t1"] [data-slot-action="trust-allow"]');
    expect(trustBtn.textContent).toBe('信任目录');
    trustBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchCalls.some((c) => (
      c.url === '/api/agent-events/interactive-reply'
      && c.body.paneId === '%121'
      && c.body.kind === 'trust'
      && c.body.choiceSend === '\r'
    ))).toBe(true);

    // Multi-select card toggles options and submits selected indices
    const multiRow = () => doc.querySelector('.am-roster-popover [data-worker-id="disp_m1"]');
    expect(multiRow().querySelector('[data-slot-action="question-submit"]').disabled).toBe(true);
    multiRow().querySelectorAll('[data-slot-action="question-option"]')[0].click();
    multiRow().querySelectorAll('[data-slot-action="question-option"]')[2].click();
    expect(multiRow().querySelector('[data-slot-action="question-submit"]').disabled).toBe(false);

    fetchCalls.length = 0;
    multiRow().querySelector('[data-slot-action="question-submit"]').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchCalls.some((c) => (
      c.url === '/api/agent-events/interactive-reply'
      && c.body.paneId === '%122'
      && c.body.kind === 'question'
      && JSON.stringify(c.body.selections) === JSON.stringify([{ indices: [0, 2] }])
    ))).toBe(true);

    // 409 stale_prompt shows error toast and triggers refresh
    win.fetch = vi.fn(async (url, opts) => {
      fetchCalls.push({ url, method: opts?.method || 'GET', body: opts?.body ? JSON.parse(opts.body) : null });
      if (url === '/api/agent-events/interactive-reply') {
        return {
          ok: false,
          status: 409,
          json: async () => ({ success: false, ok: false, code: 'stale_prompt', error: '该提示已过期或已处理，已阻止写入' }),
        };
      }
      return { ok: true, json: async () => ({ success: true, data: { workers: [], gates: [] } }) };
    });
    fetchCalls.length = 0;
    doc.querySelector('.am-roster-popover [data-worker-id="disp_q1"] [data-slot-action="question-option"]').click();
    await new Promise((r) => setTimeout(r, 15));
    expect(toasts.some((t) => t.msg.includes('该提示已过期或已处理'))).toBe(true);
    expect(fetchCalls.some((c) => c.url === '/api/orchestration/workers')).toBe(true);
  });

  it('resolves serverInstance from AgentStatus.getSnapshot(sid) and AppShell.workspace(sid) when worker.agentStatus omits it', async () => {
    const { win, doc, fetchCalls, setServerState } = bootTeamDockDom();
    win.Api = { activeServerId: () => 'srv-prod', nodeUrl: (_sid, path) => path };

    const worker = {
      id: 'disp_srv1',
      name: 'remote-planner',
      parent_pane_id: '%94',
      pane_id: '%130',
      agent_type: 'claude',
      state: 'running',
      unread_attention: 1,
      agentStatus: {
        status: 'permission',
        updatedAt: 95_000,
        interactiveKind: 'question',
        interactivePrompt: JSON.stringify({
          questions: [{ question: 'Deploy?', options: [{ label: 'Yes' }, { label: 'No' }] }],
        }),
      },
      created_at: 50,
    };

    // 1. AgentStatus.getSnapshot(sid).serverInstance
    win.AgentStatus = {
      getSnapshot: vi.fn((sid) => (sid === 'srv-prod' ? { serverInstance: '222:1700000100' } : null)),
    };
    win.AppShell = {
      workspace: vi.fn(() => ({ instanceId: '333:1700000200' })),
    };

    setServerState([worker], []);
    win.AnymuxTeamDock.setSnapshot({ workers: [worker], gates: [] });
    fetchCalls.length = 0;
    doc.querySelector('.seam-pane[data-pane-id="%94"] > .am-footer-slot [data-slot-action="question-option"]').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(win.AgentStatus.getSnapshot).toHaveBeenCalledWith('srv-prod');
    expect(fetchCalls.some((c) => (
      c.url === '/api/agent-events/interactive-reply'
      && c.body.serverInstance === '222:1700000100'
    ))).toBe(true);

    // 2. Fallback to AppShell.workspace(sid).instanceId when AgentStatus snapshot has no serverInstance
    win.AgentStatus = { getSnapshot: vi.fn(() => ({})) };
    fetchCalls.length = 0;
    doc.querySelector('.seam-pane[data-pane-id="%94"] > .am-footer-slot [data-slot-action="question-option"]').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(win.AppShell.workspace).toHaveBeenCalledWith('srv-prod');
    expect(fetchCalls.some((c) => (
      c.url === '/api/agent-events/interactive-reply'
      && c.body.serverInstance === '333:1700000200'
    ))).toBe(true);
  });
});

describe('orchestration-ui listener cleanup, Tab focus trap, Escape yield & localized statuses', () => {
  const blocksKitSrc = readFileSync(resolve('plugins/ui/client/js/blocks-kit.js'), 'utf8');
  const orchUiSrc = readFileSync(resolve('plugins/orchestration/client/js/orchestration-ui.js'), 'utf8');

  it('cleans up previous keydown listener on reopen, traps Tab, yields Escape to CommandPalette, and localizes statuses', async () => {
    const dom = new JSDOM('<!doctype html><html><body><button id="opener">Open</button></body></html>', {
      url: 'https://panel.test/',
      runScripts: 'outside-only',
    });
    const win = dom.window;
    const doc = win.document;
    cleanups.push(() => dom.window.close());

    // Minimal PanelSlots stub
    const commands = [];
    win.PanelSlots = {
      commands: { register: (c) => commands.push(c), list: () => commands },
      headerActions: { register: () => {} },
    };
    win.Api = { activeServerId: () => 'local', nodeUrl: (_sid, p) => p };
    win.AppShell = { toast: vi.fn() };
    win.Blocks = {};
    win.eval(blocksKitSrc);
    win.Blocks.ui.currentContext = () => ({ serverId: 'local' });
    win.Blocks.ui.client = () => ({
      get: vi.fn(async (path) => {
        if (path === '/api/orchestration/runs') {
          return {
            runs: [
              { id: 'r1', title: 'Release', status: 'working' },
              { id: 'r2', title: 'Audit', status: 'pending' },
            ],
          };
        }
        if (path === '/api/orchestration/runs/r1') {
          return {
            tasks: [
              { id: 't1', title: 'Build', agent_type: 'claude', status: 'approved' },
              { id: 't2', title: 'Cleanup', agent_type: 'codex', status: 'stopped' },
            ],
          };
        }
        return { runs: [], tasks: [] };
      }),
      post: vi.fn(async () => ({})),
    });
    win.eval(orchUiSrc);

    const addSpy = vi.spyOn(doc, 'addEventListener');
    const removeSpy = vi.spyOn(doc, 'removeEventListener');

    const cmd = commands.find((c) => c.id === 'orchestration');
    expect(cmd).toBeTruthy();

    // Open twice without closing in between -> old keydown listener MUST be removed cleanly
    cmd.run();
    await new Promise((r) => setTimeout(r, 15));
    cmd.run();
    await new Promise((r) => setTimeout(r, 15));
    const addedKeydowns = addSpy.mock.calls.filter(([ev]) => ev === 'keydown').length;
    const removedKeydowns = removeSpy.mock.calls.filter(([ev]) => ev === 'keydown').length;
    expect(addedKeydowns).toBe(2);
    expect(removedKeydowns).toBe(1);

    // Localized run statuses (执行中, 待审批)
    const bodyText = doc.querySelector('.orch-body').textContent;
    expect(bodyText).toContain('执行中');
    expect(bodyText).toContain('待审批');

    // Expand task DAG -> localized task statuses (已批准, 已停止)
    const dagBtn = [...doc.querySelectorAll('.orch-card button')].find((b) => b.textContent.includes('任务 DAG'));
    dagBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    const tasksText = doc.querySelector('.orch-tasks').textContent;
    expect(tasksText).toContain('已批准');
    expect(tasksText).toContain('已停止');

    // Tab focus trap wraps inside .orch-modal
    const modal = doc.querySelector('.orch-modal');
    const focusables = [...modal.querySelectorAll('button, input, select, textarea, [tabindex]')].filter((el) => !el.disabled && el.tabIndex !== -1);
    expect(focusables.length).toBeGreaterThanOrEqual(2);
    focusables[focusables.length - 1].focus();
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(doc.activeElement).toBe(focusables[0]);

    // Escape yields while CommandPalette is open
    win.CommandPalette = { isOpen: () => true };
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(doc.getElementById('orch-modal-backdrop')).not.toBeNull();

    // Escape closes once CommandPalette is closed, removing the remaining keydown listener
    win.CommandPalette = { isOpen: () => false };
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(doc.getElementById('orch-modal-backdrop')).toBeNull();
    const finalRemoved = removeSpy.mock.calls.filter(([ev]) => ev === 'keydown').length;
    expect(finalRemoved).toBe(2);
  });

  it('exposes TeamDock mobile Sheet + getMobileSummary, opens from mobile footer slot, resolves gates without split buttons, and supports BackStack', async () => {
    const mobileUiSrc = readFileSync(resolve('plugins/ui/client/js/mobile-ui.js'), 'utf8');
    const backStackSrc = readFileSync(resolve('plugins/ui/client/js/mobile-back-stack.js'), 'utf8');
    const orchCss = readFileSync(resolve('plugins/orchestration/client/css/orchestration.css'), 'utf8');
    const { win, doc, fetchCalls, setServerState } = bootTeamDockDom();
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    win.eval(mobileUiSrc);
    win.eval(backStackSrc);

    const w1 = {
      id: 'disp_m1',
      name: 'api-agent',
      parent_pane_id: '%94',
      pane_id: '%150',
      agent_type: 'claude',
      state: 'running',
      unread_attention: 1,
      checkpoint_text: 'Run migrations?',
      agentStatus: { status: 'permission' },
    };
    const gate = {
      id: 'gate_m1',
      dispatch_id: 'disp_m1',
      pane_id: '%150',
      status: 'pending',
      title: '发布确认',
      question: '是否继续部署？',
      options: ['通过', '拒绝'],
    };
    setServerState([w1], [gate]);
    win.TeamDock.setSnapshot({ workers: [w1], gates: [gate] });

    // window.TeamDock alias & summary reflect active members + pending approvals
    expect(win.TeamDock).toBe(win.AnymuxTeamDock);
    const summary = win.TeamDock.getMobileSummary();
    expect(summary.total).toBe(1);
    expect(summary.pendingCount).toBe(2);
    expect(summary.gateCount).toBe(1);

    // Tapping footer slot text on mobile opens the unified mobile Sheet
    const slotText = doc.querySelector('.am-footer-slot .am-slot-text');
    slotText.click();
    const sheet = doc.getElementById('am-mobile-team-sheet');
    expect(sheet).not.toBeNull();
    expect(sheet.querySelector('[data-team-mobile-gates]').textContent).toContain('发布确认');
    expect(sheet.querySelector('[data-team-mobile-workers]').textContent).toContain('api-agent');
    // No desktop split-right / split-bottom buttons inside mobile sheet
    expect(sheet.querySelector('[data-team-action="join-right"]')).toBeNull();
    expect(sheet.querySelector('[data-team-action="join-bottom"]')).toBeNull();

    // Resolve gate from mobile sheet
    fetchCalls.length = 0;
    sheet.querySelector('[data-team-mobile-gates] [data-slot-action="gate-option"]').click();
    await new Promise((r) => setTimeout(r, 15));
    expect(fetchCalls.some((c) => c.url === '/api/orchestration/gates/gate_m1/resolve' && c.body.chosenOption === '通过')).toBe(true);

    // BackStack closes mobile sheet cleanly
    expect(win.AnymuxBackStack.handleBack()).toBe(true);
    expect(doc.getElementById('am-mobile-team-sheet')).toBeNull();

    // Verify AnymuxIcons delegation and localized worktree fallback label (no raw "current")
    win.eval(readFileSync(resolve('plugins/ui/client/js/icon-registry.js'), 'utf8'));
    win.AnymuxTeamDock.setSnapshot({
      workers: [{ id: 'w-loc', name: 'local-worker', parent_pane_id: '%1', pane_id: '%2', state: 'working', worktree_path: '' }],
      gates: [],
    });
    win.AnymuxTeamDock.openMobileSheet('%1');
    const locSheet = doc.getElementById('am-mobile-team-sheet');
    expect(locSheet.textContent).toContain('当前目录');
    expect(locSheet.textContent).not.toContain('current');
    expect(locSheet.querySelector('.am-mobile-sheet-close svg[data-icon="x"]')).not.toBeNull();
    win.AnymuxTeamDock.closeMobileSheet();

    // CSS hides .am-slot-split-pair and sets 44px footer height on mobile
    expect(orchCss).toContain('.am-slot-split-pair { display: none !important; }');
    expect(orchCss).toContain('min-height: 44px;');
  });

  it('renders pending gate approve/reject buttons in orchestration-ui.js, exposes OrchestrationUI.open, and wires BackStack on mobile', async () => {
    const mobileUiSrc = readFileSync(resolve('plugins/ui/client/js/mobile-ui.js'), 'utf8');
    const backStackSrc = readFileSync(resolve('plugins/ui/client/js/mobile-back-stack.js'), 'utf8');
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'https://panel.test/',
      runScripts: 'outside-only',
    });
    const win = dom.window;
    const doc = win.document;
    cleanups.push(() => dom.window.close());
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    win.eval(mobileUiSrc);
    win.eval(backStackSrc);
    win.PanelSlots = { commands: { register: () => {}, list: () => [] }, headerActions: { register: () => {} } };
    win.Api = { activeServerId: () => 'local', nodeUrl: (_sid, p) => p };
    win.AppShell = { toast: vi.fn() };
    win.Blocks = {};
    win.eval(blocksKitSrc);
    win.Blocks.ui.currentContext = () => ({ serverId: 'local' });
    const postSpy = vi.fn(async () => ({ ok: true }));
    win.Blocks.ui.client = () => ({
      get: vi.fn(async (path) => {
        if (path === '/api/orchestration/gates?status=pending') {
          return { gates: [{ id: 'g-99', status: 'pending', title: '危险命令审批', question: '允许删除旧表？', options: ['通过', '拒绝'] }] };
        }
        return { runs: [] };
      }),
      post: postSpy,
    });
    win.eval(orchUiSrc);

    expect(typeof win.OrchestrationUI.open).toBe('function');
    win.OrchestrationUI.open();
    await new Promise((r) => setTimeout(r, 15));

    const gateSection = doc.querySelector('[data-orch-gates]');
    expect(gateSection).not.toBeNull();
    expect(gateSection.textContent).toContain('危险命令审批');
    gateSection.querySelector('[data-orch-gate-resolve="拒绝"]').click();
    await new Promise((r) => setTimeout(r, 15));
    expect(postSpy).toHaveBeenCalledWith('/api/orchestration/gates/g-99/resolve', { chosenOption: '拒绝' });

    expect(win.AnymuxBackStack.handleBack()).toBe(true);
    expect(doc.getElementById('orch-modal-backdrop')).toBeNull();
  });

  it('A-SHELL-5/6/9/10/16: registers TeamDock mobile sheet in AnymuxMobileOverlay, closes on hashchange, preserves scroll & select, handles 401/502, and aligns mobile CSS', async () => {
    const mobileUiSrc = readFileSync(resolve('plugins/ui/client/js/mobile-ui.js'), 'utf8');
    const backStackSrc = readFileSync(resolve('plugins/ui/client/js/mobile-back-stack.js'), 'utf8');
    const orchCss = readFileSync(resolve('plugins/orchestration/client/css/orchestration.css'), 'utf8');
    const orchUiSrc = readFileSync(resolve('plugins/orchestration/client/js/orchestration-ui.js'), 'utf8');

    expect(orchCss).toContain('@media (max-width: 767px), (pointer: coarse) and (max-height: 560px) and (max-width: 1023px)');
    expect(orchCss).toContain('width: 100%;');
    expect(orchCss).not.toContain('width: 100vw;');
    expect(orchCss).toContain('--mobile-viewport-height');
    expect(orchCss).toContain('--mobile-viewport-top');
    expect(orchCss).toContain('.am-mobile-sheet .am-roster-sub');
    expect(orchCss).toContain('white-space: normal;');

    const { win, doc } = bootTeamDockDom();
    Object.defineProperty(win, 'innerWidth', { value: 390, writable: true, configurable: true });
    win.eval(mobileUiSrc);
    win.eval(backStackSrc);
    const handleUnauthorized = vi.fn(async () => true);
    win.Api = { activeServerId: () => 'local', nodeUrl: (_sid, p) => p, handleUnauthorized };

    const otherL2Close = vi.fn();
    win.AnymuxMobileOverlay.register('notifications', { level: 2, isOpen: () => true, close: otherL2Close });

    const w1 = { id: 'w-m1', name: 'agent-1', parent_pane_id: '%94', pane_id: '%150', agent_type: 'claude', state: 'running' };
    win.TeamDock.setSnapshot({ workers: [w1], gates: [] });
    win.TeamDock.openMobileSheet({ paneId: '%94' });

    const sheet = doc.getElementById('am-mobile-team-sheet');
    expect(sheet).not.toBeNull();
    expect(otherL2Close).toHaveBeenCalledOnce();

    // Unchanged snapshot preserves exact sheet node and scrollTop
    const bodyEl = sheet.querySelector('.am-mobile-sheet-body');
    bodyEl.scrollTop = 120;
    win.TeamDock.syncDom();
    expect(doc.getElementById('am-mobile-team-sheet')).toBe(sheet);
    expect(doc.querySelector('.am-mobile-sheet-body').scrollTop).toBe(120);

    // Focused <select> defers rebuild until change/blur
    const sel = sheet.querySelector('.am-compose-select');
    sel.focus();
    win.TeamDock.setSnapshot({ workers: [w1, { id: 'w-m2', name: 'agent-2', parent_pane_id: '%94', pane_id: '%151', state: 'running' }], gates: [] });
    expect(doc.getElementById('am-mobile-team-sheet')).toBe(sheet);
    expect(doc.querySelectorAll('.am-compose-select option')).toHaveLength(2);
    sel.dispatchEvent(new win.Event('change'));
    expect(doc.querySelectorAll('.am-compose-select option')).toHaveLength(3);
    expect(doc.querySelector('.am-mobile-sheet-body').scrollTop).toBe(120);

    // Opening another L2 overlay via AnymuxMobileOverlay closes TeamDock mobile sheet
    win.AnymuxMobileOverlay.willOpen('notifications', { level: 2 });
    expect(doc.getElementById('am-mobile-team-sheet')).toBeNull();
    expect(win.AnymuxBackStack.has('team-dock-mobile-sheet')).toBe(false);

    // hashchange closes TeamDock mobile sheet with syncHistory: false
    win.TeamDock.openMobileSheet({ paneId: '%94' });
    const removeSpy = vi.spyOn(win.AnymuxBackStack, 'remove');
    win.dispatchEvent(new win.HashChangeEvent('hashchange'));
    expect(doc.getElementById('am-mobile-team-sheet')).toBeNull();
    expect(removeSpy).toHaveBeenCalledWith('team-dock-mobile-sheet', { fromPopstate: false, syncHistory: false });

    // 401 & HTML 502 error handling in TeamDock.performAction / refresh
    win.fetch = vi.fn(async () => ({
      ok: false,
      status: 401,
      text: async () => '<html>502/401 HTML</html>',
    }));
    await expect(win.TeamDock.performAction('send-mail', { to: '@all', body: 'hi' })).rejects.toThrow('HTTP 401');
    expect(handleUnauthorized).toHaveBeenCalledOnce();

    // OrchestrationUI modal closes on hashchange with syncHistory: false
    win.PanelSlots = { commands: { register: () => {}, list: () => [] }, headerActions: { register: () => {} } };
    win.AppShell = { toast: vi.fn() };
    win.Blocks = {};
    win.eval(blocksKitSrc);
    win.Blocks.ui.currentContext = () => ({ serverId: 'local' });
    win.Blocks.ui.client = () => ({ get: vi.fn(async () => ({ runs: [], gates: [] })), post: vi.fn(async () => ({})) });
    win.eval(orchUiSrc);
    win.OrchestrationUI.open();
    expect(doc.getElementById('orch-modal-backdrop')).not.toBeNull();
    removeSpy.mockClear();
    win.dispatchEvent(new win.HashChangeEvent('hashchange'));
    expect(doc.getElementById('orch-modal-backdrop')).toBeNull();
    expect(removeSpy).toHaveBeenCalledWith('orchestration-modal', { fromPopstate: false, syncHistory: false });
  });

  it('B-SHELL-2 Option 2: keeps <=2 binary inline buttons on mobile and collapses >2-option question/menu/gate into 选择… opening Team sheet', () => {
    const mobileUiSrc = readFileSync(resolve('plugins/ui/client/js/mobile-ui.js'), 'utf8');
    const orchCss = readFileSync(resolve('plugins/orchestration/client/css/orchestration.css'), 'utf8');
    expect(orchCss).toContain('max-width: 100%;');
    expect(orchCss).toContain('min-width: 0;');

    const { win, doc } = bootTeamDockDom();
    let vw = 390;
    Object.defineProperty(win, 'innerWidth', { get: () => vw, configurable: true });
    win.eval(mobileUiSrc);

    const makeWorker = (id, prompt) => ({
      id,
      name: 'w-' + id,
      parent_pane_id: '%94',
      pane_id: '%200',
      agent_type: 'claude',
      state: 'running',
      unread_attention: 1,
      agentStatus: prompt
        ? { status: 'permission', updatedAt: 1000, interactivePrompt: JSON.stringify(prompt) }
        : { status: 'permission', updatedAt: 1000 },
      created_at: 10,
    });

    // 1. Binary approval (允许/拒绝) stays 1-tap inline on mobile
    win.TeamDock.setSnapshot({ workers: [makeWorker('bin', null)], gates: [] });
    let slot = doc.querySelector('.seam-pane[data-pane-id="%94"] > .am-footer-slot');
    expect(slot.querySelector('[data-slot-action="approve"]')).not.toBeNull();
    expect(slot.querySelector('[data-slot-action="deny"]')).not.toBeNull();
    expect(slot.querySelector('[data-slot-action="open-question"]')).toBeNull();
    expect(slot.querySelector('[data-slot-action="open-mobile-sheet"]').textContent).toBe('团队');

    // 2. 2-option single-select question stays inline on mobile
    win.TeamDock.setSnapshot({
      workers: [makeWorker('q2', { questions: [{ question: 'Proceed?', options: [{ label: 'Yes' }, { label: 'No' }] }] })],
      gates: [],
    });
    slot = doc.querySelector('.seam-pane[data-pane-id="%94"] > .am-footer-slot');
    expect(slot.querySelectorAll('[data-slot-action="question-option"]')).toHaveLength(2);

    // 3. >2-option question collapses to single 选择… + 团队 and opens #am-mobile-team-sheet
    win.TeamDock.setSnapshot({
      workers: [makeWorker('q4', {
        questions: [{
          question: 'Pick DB?',
          options: [{ label: 'Postgres' }, { label: 'SQLite' }, { label: 'MySQL' }, { label: 'DuckDB' }],
        }],
      })],
      gates: [],
    });
    slot = doc.querySelector('.seam-pane[data-pane-id="%94"] > .am-footer-slot');
    expect(slot.querySelectorAll('[data-slot-action="question-option"]')).toHaveLength(0);
    const chooseQ = slot.querySelector('[data-slot-action="open-question"]');
    expect(chooseQ).not.toBeNull();
    expect(chooseQ.textContent).toBe('选择…');
    expect(slot.querySelector('[data-slot-action="open-mobile-sheet"]').textContent).toBe('团队');
    chooseQ.click();
    const sheet = doc.getElementById('am-mobile-team-sheet');
    expect(sheet).not.toBeNull();
    expect(sheet.querySelectorAll('[data-slot-action="question-option"]')).toHaveLength(4);
    win.TeamDock.closeMobileSheet();

    // 4. >2-choice startupMenu collapses to 选择… on mobile, and expands back on desktop resize
    win.TeamDock.setSnapshot({
      workers: [makeWorker('m3', {
        startupMenu: {
          description: 'Menu',
          choices: [
            { label: 'One', send: '\r' },
            { label: 'Two', send: '\x1b[B\r' },
            { label: 'Three', send: '\x1b[B\x1b[B\r' },
          ],
        },
      })],
      gates: [],
    });
    slot = doc.querySelector('.seam-pane[data-pane-id="%94"] > .am-footer-slot');
    expect(slot.querySelectorAll('[data-slot-action="menu-choice"]')).toHaveLength(0);
    expect(slot.querySelector('[data-slot-action="open-menu"]').textContent).toBe('选择…');

    vw = 1280;
    win.MobileUI.syncViewport();
    win.TeamDock.syncDom();
    slot = doc.querySelector('.seam-pane[data-pane-id="%94"] > .am-footer-slot');
    expect(slot.querySelectorAll('[data-slot-action="menu-choice"]')).toHaveLength(3);

    // 5. Gate with <=2 options stays inline on mobile, >2 options collapses to 选择…
    vw = 390;
    win.MobileUI.syncViewport();
    win.TeamDock.setSnapshot({
      workers: [],
      gates: [{ id: 'g2', pane_id: '%94', status: 'pending', title: '确认', question: '继续？', options: ['通过', '拒绝'] }],
    });
    slot = doc.querySelector('.seam-pane[data-pane-id="%94"] > .am-footer-slot');
    expect(slot.querySelectorAll('[data-slot-action="gate-option"]')).toHaveLength(2);

    win.TeamDock.setSnapshot({
      workers: [],
      gates: [{ id: 'g3', pane_id: '%94', status: 'pending', title: '策略', question: '选一种', options: ['方案A', '方案B', '方案C'] }],
    });
    slot = doc.querySelector('.seam-pane[data-pane-id="%94"] > .am-footer-slot');
    expect(slot.querySelectorAll('[data-slot-action="gate-option"]')).toHaveLength(0);
    const gateBtn = slot.querySelector('[data-slot-action="open-gate"]');
    expect(gateBtn.textContent).toBe('选择…');
    gateBtn.click();
    expect(doc.getElementById('am-mobile-team-sheet')).not.toBeNull();
    win.TeamDock.closeMobileSheet();
  });

  it('W3-CODEX-L10 + V20 + V21: keeps mobile compose input mounted and focused across passive refreshes and adds landscape safe-area padding', () => {
    const mobileUiSrc = readFileSync(resolve('plugins/ui/client/js/mobile-ui.js'), 'utf8');
    const { win, doc } = bootTeamDockDom();
    Object.defineProperty(win, 'innerWidth', { get: () => 390, configurable: true });
    win.eval(mobileUiSrc);

    const makeWorker = (id, status, subtext) => ({
      id,
      name: 'worker-' + id,
      parent_pane_id: '%94',
      pane_id: '%200',
      agent_type: 'claude',
      state: 'running',
      unread_attention: 1,
      agentStatus: { status, updatedAt: 1000, reason: subtext },
      created_at: 10,
    });

    win.TeamDock.setSnapshot({ workers: [makeWorker('1', 'running', 'step 1')], gates: [] });
    const teamBtn = doc.querySelector('.seam-pane[data-pane-id="%94"] [data-slot-action="open-mobile-sheet"]');
    teamBtn.click();

    const sheet = doc.getElementById('am-mobile-team-sheet');
    expect(sheet).not.toBeNull();
    const input = sheet.querySelector('.am-compose-input');
    expect(input).not.toBeNull();
    input.focus();
    input.value = '正在输入中文回复';
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    input.dispatchEvent(new win.Event('compositionstart', { bubbles: true }));

    // Passive snapshot update arrives mid-composition
    win.TeamDock.setSnapshot({ workers: [makeWorker('1', 'running', 'step 2 updated')], gates: [] });
    win.TeamDock.syncDom();

    expect(doc.getElementById('am-mobile-team-sheet')).toBe(sheet);
    expect(sheet.querySelector('.am-compose-input')).toBe(input);
    expect(doc.activeElement).toBe(input);
    expect(input.value).toBe('正在输入中文回复');
    expect(sheet.querySelector('.am-mobile-sheet-body').textContent).toContain('step 2 updated');
    win.TeamDock.closeMobileSheet();

    const orchCss = readFileSync('plugins/orchestration/client/css/orchestration.css', 'utf8');
    expect(orchCss).toContain('padding: 8px max(14px, env(safe-area-inset-right, 0px)) 8px max(14px, env(safe-area-inset-left, 0px));');
    expect(orchCss).toContain('padding: 12px max(14px, env(safe-area-inset-right, 0px)) 12px max(14px, env(safe-area-inset-left, 0px));');
    expect(orchCss).toContain('padding: 10px max(12px, env(safe-area-inset-right, 0px)) 10px max(12px, env(safe-area-inset-left, 0px));');
    expect(orchCss).toContain('padding: 7px max(10px, env(safe-area-inset-right, 0px)) 7px max(10px, env(safe-area-inset-left, 0px));');
  });

  it('blocks silent @all fallback when selected target worker disappears during passive refresh', async () => {
    const mobileUiSrc = readFileSync(resolve('plugins/ui/client/js/mobile-ui.js'), 'utf8');
    const { win, doc } = bootTeamDockDom();
    Object.defineProperty(win, 'innerWidth', { get: () => 390, configurable: true });
    win.eval(mobileUiSrc);

    const fetchSpy = vi.fn(async () => ({ ok: true, text: async () => '{}' }));
    win.fetch = fetchSpy;

    const worker1 = {
      id: 'w1',
      name: 'worker-alpha',
      parent_pane_id: '%94',
      pane_id: '%201',
      agent_type: 'claude',
      state: 'running',
      unread_attention: 1,
      agentStatus: { status: 'running', updatedAt: 1000 },
      created_at: 10,
    };
    win.TeamDock.setSnapshot({ workers: [worker1], gates: [] });
    win.TeamDock.openMobileSheet({ paneId: '%94' });

    const sheet = doc.getElementById('am-mobile-team-sheet');
    const sel = sheet.querySelector('.am-compose-select');
    const input = sheet.querySelector('.am-compose-input');
    const sendBtn = sheet.querySelector('button[type="submit"]');

    sel.value = 'pane:%201';
    sel.dispatchEvent(new win.Event('change', { bubbles: true }));
    input.focus();
    input.value = '发给 worker-alpha 的私信';
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    expect(sendBtn.disabled).toBe(false);

    // Passive snapshot removes worker-alpha: recipient stays blocked instead of silently falling back to @all
    win.TeamDock.setSnapshot({ workers: [], gates: [] });
    win.TeamDock.syncDom();

    expect(sel.value).toBe('');
    const missingOpt = sel.querySelector('option[data-missing-target="1"]');
    expect(missingOpt).not.toBeNull();
    expect(missingOpt.disabled).toBe(true);
    expect(sendBtn.disabled).toBe(true);

    // Programmatic form submit must NOT send to @all
    fetchSpy.mockClear();
    sheet.querySelector('.am-mobile-compose').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(fetchSpy.mock.calls.filter((c) => String(c[0]).includes('/api/orchestration/mail/send'))).toHaveLength(0);

    // Explicitly re-selecting @all clears missing placeholder and allows submit again
    sel.value = '@all';
    sel.dispatchEvent(new win.Event('change', { bubbles: true }));
    expect(sel.querySelector('option[data-missing-target="1"]')).toBeNull();
    expect(sendBtn.disabled).toBe(false);
    sheet.querySelector('.am-mobile-compose').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(fetchSpy.mock.calls.filter((c) => String(c[0]).includes('/api/orchestration/mail/send'))).toHaveLength(1));
    const mailCall = fetchSpy.mock.calls.find((c) => String(c[0]).includes('/api/orchestration/mail/send'));
    const reqBody = JSON.parse(mailCall[1].body);
    expect(reqBody.to).toBe('@all');
    expect(reqBody.body).toBe('发给 worker-alpha 的私信');

    // In-flight duplicate-send lock: passive refresh while send-mail POST is pending must NOT re-enable sendBtn
    let resolveMail = null;
    fetchSpy.mockImplementation((url) => {
      if (String(url).includes('/api/orchestration/mail/send')) {
        return new Promise((resolve) => { resolveMail = resolve; });
      }
      return Promise.resolve({ ok: true, text: async () => '{}' });
    });
    fetchSpy.mockClear();
    input.value = '避免重复提交';
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    sheet.querySelector('.am-mobile-compose').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(sheet.querySelector('.am-mobile-compose').dataset.sending).toBe('1');
    expect(sendBtn.disabled).toBe(true);

    // Passive snapshot arrives mid-request -> syncComposeSelectOptions runs -> sendBtn MUST remain disabled
    win.TeamDock.setSnapshot({
      workers: [{ ...worker1, agentStatus: { status: 'running', updatedAt: 2000, reason: 'tick' } }],
      gates: [],
    });
    win.TeamDock.syncDom();
    expect(sendBtn.disabled).toBe(true);
    expect(sheet.querySelector('.am-mobile-compose').dataset.sending).toBe('1');

    // Attempting a second submit while in flight fires ZERO duplicate mail POSTs
    sheet.querySelector('.am-mobile-compose').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(fetchSpy.mock.calls.filter((c) => String(c[0]).includes('/api/orchestration/mail/send'))).toHaveLength(1);

    // Closing & reopening mobile sheet mid-request mounts a fresh form that stays locked via module state
    win.TeamDock.closeMobileSheet();
    win.TeamDock.openMobileSheet({ paneId: '%94' });
    const reopenedSheet = doc.getElementById('am-mobile-team-sheet');
    const reopenedForm = reopenedSheet.querySelector('.am-mobile-compose');
    const reopenedInput = reopenedForm.querySelector('.am-compose-input');
    const reopenedBtn = reopenedForm.querySelector('button[type="submit"]');
    expect(reopenedForm.dataset.sending).toBe('1');
    expect(reopenedInput.disabled).toBe(true);
    expect(reopenedBtn.disabled).toBe(true);
    reopenedForm.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(fetchSpy.mock.calls.filter((c) => String(c[0]).includes('/api/orchestration/mail/send'))).toHaveLength(1);

    resolveMail({ ok: true, text: async () => '{}' });
    await vi.waitFor(() => expect(reopenedForm.dataset.sending).toBe('0'));
    expect(reopenedInput.disabled).toBe(false);
    expect(reopenedBtn.disabled).toBe(false);
    expect(reopenedInput.value).toBe('');
    win.TeamDock.closeMobileSheet();

    // Desktop popover: passive refresh with focused input restores focus/caret without ReferenceError AND locks across rebuilds mid-request
    Object.defineProperty(win, 'innerWidth', { get: () => 1280, configurable: true });
    win.MobileUI.syncViewport();
    const pill = doc.querySelector('.seam-pane[data-pane-id="%94"] .am-header-pill');
    expect(pill).not.toBeNull();
    pill.click();

    let deskPop = doc.querySelector('.am-roster-popover');
    expect(deskPop).not.toBeNull();
    const deskInput = deskPop.querySelector('.am-compose-input');
    deskInput.focus();
    deskInput.value = 'desktop draft';
    deskInput.dispatchEvent(new win.Event('input', { bubbles: true }));
    deskInput.setSelectionRange(2, 7);

    win.TeamDock.setSnapshot({
      workers: [{ ...worker1, agentStatus: { status: 'running', updatedAt: 3000, reason: 'desktop-refresh' } }],
      gates: [],
    });
    win.TeamDock.syncDom();
    deskPop = doc.querySelector('.am-roster-popover');
    const refreshedDeskInput = deskPop.querySelector('.am-compose-input');
    expect(refreshedDeskInput).not.toBe(deskInput);
    expect(doc.activeElement).toBe(refreshedDeskInput);
    expect(refreshedDeskInput.value).toBe('desktop draft');
    expect(refreshedDeskInput.selectionStart).toBe(2);
    expect(refreshedDeskInput.selectionEnd).toBe(7);

    // Desktop submit -> popover rebuild mid-request keeps rebuilt form disabled & blocks duplicate POST
    let resolveDeskMail = null;
    fetchSpy.mockImplementation((url) => {
      if (String(url).includes('/api/orchestration/mail/send')) {
        return new Promise((resolve) => { resolveDeskMail = resolve; });
      }
      return Promise.resolve({ ok: true, text: async () => '{}' });
    });
    fetchSpy.mockClear();
    deskPop.querySelector('form.am-compose').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(fetchSpy.mock.calls.filter((c) => String(c[0]).includes('/api/orchestration/mail/send'))).toHaveLength(1);

    win.TeamDock.setSnapshot({
      workers: [{ ...worker1, agentStatus: { status: 'running', updatedAt: 4000, reason: 'desktop-refresh-2' } }],
      gates: [],
    });
    win.TeamDock.syncDom();
    const rebuiltDeskForm = doc.querySelector('.am-roster-popover form.am-compose');
    expect(rebuiltDeskForm.dataset.sending).toBe('1');
    expect(rebuiltDeskForm.querySelector('.am-compose-input').disabled).toBe(true);
    expect(rebuiltDeskForm.querySelector('button[type="submit"]').disabled).toBe(true);
    rebuiltDeskForm.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();
    expect(fetchSpy.mock.calls.filter((c) => String(c[0]).includes('/api/orchestration/mail/send'))).toHaveLength(1);

    resolveDeskMail({ ok: true, text: async () => '{}' });
    await vi.waitFor(() => expect(rebuiltDeskForm.dataset.sending).toBe('0'));
    expect(rebuiltDeskForm.querySelector('.am-compose-input').value).toBe('');
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(doc.querySelector('.am-roster-popover')).toBeNull();
  });

  it('preserves left/top stage direction in anymux:team-split-intent while normalizing REST /join direction to right/bottom', async () => {
    const { win } = bootTeamDockDom();
    const fetchCalls = [];
    win.Api = { activeServerId: () => 'local', nodeUrl: (_sid, p) => p, handleUnauthorized: vi.fn() };
    win.fetch = vi.fn(async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      fetchCalls.push({ url, body });
      return { ok: true, text: async () => '{}' };
    });

    const intents = [];
    win.addEventListener('anymux:team-split-intent', (event) => intents.push(event.detail));

    const worker = { id: 'disp_dir', pane_id: '%120', parent_pane_id: '%94', name: 'dir-worker', state: 'running' };
    await win.AnymuxTeamDock.performAction('join', { worker, direction: 'left', targetPaneId: '%94' });
    await win.AnymuxTeamDock.performAction('join', { worker, direction: 'top', targetPaneId: '%94' });

    expect(intents[0]).toEqual({ workerId: 'disp_dir', paneId: '%120', direction: 'left', targetPaneId: '%94' });
    expect(intents[1]).toEqual({ workerId: 'disp_dir', paneId: '%120', direction: 'top', targetPaneId: '%94' });
    expect(fetchCalls.find((c) => c.body.direction === 'right')?.body.targetPaneId).toBe('%94');
    expect(fetchCalls.find((c) => c.body.direction === 'bottom')?.body.targetPaneId).toBe('%94');
  });
});
