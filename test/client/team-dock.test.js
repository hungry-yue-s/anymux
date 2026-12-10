import { afterEach, describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const modelSrc = readFileSync(resolve('plugins/orchestration/client/js/team-dock-model.js'), 'utf8');
const dockSrc = readFileSync(resolve('plugins/orchestration/client/js/team-dock.js'), 'utf8');

const cleanups = [];
afterEach(() => {
  while (cleanups.length) {
    cleanups.pop()();
  }
});

function bootTeamDockDom() {
  const dom = new JSDOM(`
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
  `, { url: 'https://panel.test/', runScripts: 'outside-only' });

  const win = dom.window;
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

    // Open Top-Down Roster Popover, freeze order on pointerdown, test [|] join & mail send
    pill.click();
    const pop = pane.querySelector('.am-roster-popover');
    expect(pop).not.toBeNull();
    pop.dispatchEvent(new win.Event('pointerdown', { bubbles: true }));

    fetchCalls.length = 0;
    pop.querySelector('[data-worker-id="disp_1"] [data-team-action="join-right"]').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchCalls.some((c) => c.url === '/api/orchestration/workers/disp_1/join' && c.body.direction === 'right' && c.body.targetPaneId === '%94')).toBe(true);

    const input = pop.querySelector('.am-compose-input');
    input.value = 'Check migration SQL';
    pop.querySelector('.am-compose').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchCalls.some((c) => c.url === '/api/orchestration/mail/send' && c.body.to === '@all' && c.body.body === 'Check migration SQL' && c.body.from === 'pane:%94')).toBe(true);

    // clear-done stops background done workers with killPane=true and joined split done workers with killPane=false
    const wDoneBg = { id: 'd_bg', name: 'bg-done', parent_pane_id: '%94', pane_id: '%106', place_mode: 'background', state: 'done', checkpoint_status: 'done' };
    const wDoneSplit = { id: 'd_sp', name: 'sp-done', parent_pane_id: '%94', pane_id: '%107', place_mode: 'split-right', state: 'done', checkpoint_status: 'done' };
    setServerState([wDoneBg, wDoneSplit], []);
    win.AnymuxTeamDock.setSnapshot({ workers: [wDoneBg, wDoneSplit], gates: [] });
    if (!pane.querySelector('.am-roster-popover')) {
      rail.querySelector('.am-header-pill').click();
    }
    const popDone = pane.querySelector('.am-roster-popover');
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
    expect(pane.querySelector('.am-roster-popover')).toBeNull();
    expect(pane.querySelector('.am-footer-slot')).toBeNull();
  });
});
