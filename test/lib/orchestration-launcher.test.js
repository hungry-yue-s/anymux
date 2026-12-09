import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { OrchestrationService } from '../../lib/orchestration/service.js';
import { WorkerOrchestrator, buildAgentLaunchCommand } from '../../lib/orchestration/launcher.js';
import { createOrchestrationRouter } from '../../plugins/orchestration/index.js';

const svcs = [];
afterEach(() => {
  for (const s of svcs.splice(0)) s.close();
});

function makeMockTmux() {
  let paneSeq = 20;
  let winSeq = 50;
  const calls = [];
  const tmux = {
    calls,
    async run(args) {
      calls.push(args);
      if (args[0] === 'new-window') {
        const winId = `@${winSeq += 1}`;
        const paneId = `%${paneSeq += 1}`;
        return `${winId}|${paneId}\n`;
      }
      if (args[0] === 'split-window') {
        return `%${paneSeq += 1}\n`;
      }
      if (args[0] === 'display-message') {
        return '/repo\n';
      }
      return '';
    },
    setPaneLabel: vi.fn(async () => {}),
    sendKeys: vi.fn(async (paneId, cmd) => { calls.push(['send-keys', paneId, cmd]); }),
    joinPane: vi.fn(async (src, dst, opts) => { calls.push(['join-pane', src, dst, opts]); }),
    breakPane: vi.fn(async (paneId) => {
      const winId = `@${winSeq += 1}`;
      calls.push(['break-pane', paneId, winId]);
      return { windowId: winId, paneId };
    }),
    capturePane: vi.fn(async () => 'line1\nline2\nREADY>\n'),
    killPane: vi.fn(async (paneId) => { calls.push(['kill-pane', paneId]); }),
    renameWindowById: vi.fn(async () => {}),
    getPaneAddress: vi.fn(async (paneId) => ({ paneId, sessionId: '$1', windowId: '@1' })),
  };
  return tmux;
}

describe('WorkerOrchestrator & HTTP Worker API', () => {
  it('builds safe agent launch commands and rejects invalid model identifiers', () => {
    expect(buildAgentLaunchCommand({
      agentType: 'codex',
      model: 'gpt-5.3-codex',
      env: { ANYMUX_DISPATCH_ID: 'disp_1' },
    })).toBe("ANYMUX_DISPATCH_ID='disp_1' codex --model gpt-5.3-codex");

    expect(buildAgentLaunchCommand({ agentType: 'shell', env: { ANYMUX_DISPATCH_ID: 'd1' } }))
      .toBe("export ANYMUX_DISPATCH_ID='d1'");

    expect(() => buildAgentLaunchCommand({ agentType: 'codex', model: 'bad;rm -rf' })).toThrow(/Invalid model/i);
  });

  it('starts background workers, supports multi-open right stack & bottom row join/break, approve, checkpoint, stop, and waitForPane', async () => {
    const svc = new OrchestrationService({ dbPath: ':memory:' });
    svcs.push(svc);
    const tmux = makeMockTmux();
    const tree = {
      sessions: [{
        id: '$1',
        name: 'work',
        windows: [{
          id: '@1',
          name: 'dev',
          panes: [{ id: '%10', cwd: '/repo', geometry: { x: 0, y: 0, width: 160, height: 48 } }],
        }],
      }],
    };
    const workspace = {
      invalidate: vi.fn(),
      getWorkspace: async () => tree,
    };
    let mockPaneState = { status: 'working', state: 'agent_running' };
    const awakeLease = {
      keys: new Set(),
      acquire: vi.fn((k) => awakeLease.keys.add(k)),
      release: vi.fn((k) => awakeLease.keys.delete(k)),
      status: () => ({ active: awakeLease.keys.size > 0, holdingKeys: [...awakeLease.keys], supported: true, pid: 123 }),
    };

    const events = [];
    const launcher = new WorkerOrchestrator({
      service: svc,
      tmux,
      workspace,
      getPaneState: () => mockPaneState,
      awakeLease,
      onEvent: (ev) => events.push(ev),
    });

    const w1 = await launcher.startWorker({
      parentPaneId: '%10',
      name: 'ui-review',
      agentType: 'codex',
      prompt: 'Audit CSS clipping',
      placeMode: 'background',
    });
    expect(w1.dispatch.place_mode).toBe('background');
    expect(w1.initialMessage.to_addr).toBe(`pane:${w1.dispatch.pane_id}`);
    expect(awakeLease.acquire).toHaveBeenCalledWith(`dispatch:${w1.dispatch.id}`);

    const w2 = await launcher.startWorker({
      parentPaneId: '%10',
      name: 'test-runner',
      agentType: 'claude',
      placeMode: 'background',
    });

    // Multi-open right: 1st right joins horizontally to %10; add w1 to @1 geometry, then 2nd right stacks vertically under w1
    await launcher.joinWorker(w1.dispatch.id, { direction: 'right' });
    expect(tmux.joinPane).toHaveBeenLastCalledWith(w1.dispatch.pane_id, '%10', { direction: 'horizontal', detached: true, size: '42%' });
    tree.sessions[0].windows[0].panes.push({ id: w1.dispatch.pane_id, cwd: '/repo', geometry: { x: 93, y: 0, width: 67, height: 48 } });

    await launcher.joinWorker(w2.dispatch.id, { direction: 'right' });
    expect(tmux.joinPane).toHaveBeenLastCalledWith(w2.dispatch.pane_id, w1.dispatch.pane_id, { direction: 'vertical', detached: true });

    // Multi-open bottom stacking test on w3 & w4
    const w3 = await launcher.startWorker({ parentPaneId: '%10', name: 'b1', agentType: 'shell', placeMode: 'background' });
    const w4 = await launcher.startWorker({ parentPaneId: '%10', name: 'b2', agentType: 'shell', placeMode: 'background' });
    await launcher.joinWorker(w3.dispatch.id, { direction: 'bottom' });
    expect(tmux.joinPane).toHaveBeenLastCalledWith(w3.dispatch.pane_id, '%10', { direction: 'vertical', detached: true, size: '36%' });
    tree.sessions[0].windows[0].panes.push({ id: w3.dispatch.pane_id, cwd: '/repo', geometry: { x: 0, y: 31, width: 80, height: 17 } });

    await launcher.joinWorker(w4.dispatch.id, { direction: 'bottom' });
    expect(tmux.joinPane).toHaveBeenLastCalledWith(w4.dispatch.pane_id, w3.dispatch.pane_id, { direction: 'horizontal', detached: true });

    // Break w1 back to background
    const broken = await launcher.breakWorker(w1.dispatch.id);
    expect(broken.dispatch.place_mode).toBe('background');

    // Approve, read, checkpoint, stop via HTTP routes
    const app = express();
    app.use(express.json());
    app.use('/api/orchestration', createOrchestrationRouter(() => svc, {
      getLauncher: () => launcher,
      getAwakeLease: () => awakeLease,
      getPaneStatuses: () => ({}),
    }));

    const cpRes = await request(app).post('/api/orchestration/checkpoint').send({
      paneId: w1.dispatch.pane_id,
      status: 'done',
      comment: '2 narrow bugs fixed',
    }).expect(200);
    expect(cpRes.body.data.dispatch.checkpoint_status).toBe('done');

    const approveRes = await request(app).post(`/api/orchestration/workers/${w1.dispatch.id}/approve`).send({ allow: true }).expect(200);
    expect(approveRes.body.data.allowed).toBe(true);

    const readRes = await request(app).get(`/api/orchestration/workers/${w1.dispatch.id}/read?lines=2`).expect(200);
    expect(readRes.body.data.content).toContain('READY>');

    const waitPromise = request(app).post(`/api/orchestration/panes/${encodeURIComponent(w1.dispatch.pane_id)}/wait`).send({ target: 'idle', timeoutMs: 2000 });
    setTimeout(() => {
      mockPaneState = { status: 'done', state: 'agent_stopped' };
      launcher.observePaneState(w1.dispatch.pane_id, mockPaneState);
    }, 30);
    const waitRes = await waitPromise;
    expect(waitRes.status).toBe(200);
    expect(waitRes.body.data.matched).toBe(true);

    const stopRes = await request(app).post(`/api/orchestration/workers/${w1.dispatch.id}/stop`).send({}).expect(200);
    expect(stopRes.body.data.dispatch.state).toBe('stopped');
    expect(awakeLease.release).toHaveBeenCalledWith(`dispatch:${w1.dispatch.id}`);

    const powerRes = await request(app).get('/api/orchestration/power').expect(200);
    expect(powerRes.body.data.active).toBe(true);
    expect(events.length).toBeGreaterThan(0);

    // Sleep w2 (capturing @anymux_agent_type/@anymux_agent_session) -> incoming mail wakes & resumes it!
    const origRun = tmux.run;
    tmux.run = async (args) => {
      if (args[0] === 'display-message' && String(args.at(-1)).includes('@anymux_agent_session')) {
        return 'claude|sess_claude_99\n';
      }
      return origRun(args);
    };

    const sleepRes = await request(app).post(`/api/orchestration/workers/${w2.dispatch.id}/sleep`).send({}).expect(200);
    expect(sleepRes.body.data.dispatch.state).toBe('sleeping');
    expect(sleepRes.body.data.sessionId).toBe('sess_claude_99');

    tree.sessions[0].windows[0].panes.push({ id: w2.dispatch.pane_id, cwd: '/repo', geometry: { x: 80, y: 0, width: 80, height: 48 } });
    tmux.sendKeys.mockClear();

    await request(app)
      .post('/api/orchestration/mail/send')
      .send({ to: w2.dispatch.pane_id, from: '%10', body: 'Wake up and check findings' })
      .expect(201);

    expect(svc.getDispatch(w2.dispatch.id).state).toBe('running');
    expect(tmux.sendKeys).toHaveBeenCalledWith(
      w2.dispatch.pane_id,
      expect.stringContaining('claude --resume sess_claude_99'),
    );

    // Escalate worker attention/failure to coordinator mailbox & dispatch unread_attention
    const attnEvents = [];
    let fakeNow = 100_000;
    const escalLauncher = new WorkerOrchestrator({
      service: svc,
      tmux,
      workspace: { getWorkspace: async () => tree, invalidate: vi.fn() },
      notifier: { notifyMessageArrived: vi.fn() },
      onEvent: (ev) => attnEvents.push(ev),
      now: () => fakeNow,
    });

    escalLauncher.observePaneState(w2.dispatch.pane_id, {
      paneId: w2.dispatch.pane_id,
      state: 'waiting_attention',
      reason: 'Need confirmation on shared git metadata',
    });

    const updatedW2 = svc.getDispatch(w2.dispatch.id);
    expect(updatedW2.unread_attention).toBe(1);
    expect(updatedW2.checkpoint_text).toBe('Need confirmation on shared git metadata');
    expect(attnEvents.some((e) => e.type === 'team-updated' && e.action === 'attention')).toBe(true);

    const parentInbox = svc.mailbox.listInbox({ addr: 'pane:%10', includeRead: true });
    const attentionMsg = parentInbox.find((m) => m.type === 'attention' && m.from_addr === `pane:${w2.dispatch.pane_id}`);
    expect(attentionMsg).toBeTruthy();
    expect(attentionMsg.priority).toBe('high');
    expect(attentionMsg.body).toContain('Need confirmation on shared git metadata');
    expect(escalLauncher.notifier.notifyMessageArrived).toHaveBeenCalledWith('pane:%10', 'attention', { replyTo: '' });

    // Repeat within 60s is deduped (does not spam coordinator inbox)
    fakeNow += 5_000;
    escalLauncher.observePaneState(w2.dispatch.pane_id, {
      paneId: w2.dispatch.pane_id,
      state: 'waiting_attention',
      reason: 'Need confirmation on shared git metadata',
    });
    expect(svc.mailbox.listInbox({ addr: 'pane:%10', includeRead: true }).filter((m) => m.type === 'attention')).toHaveLength(1);

    // Resuming working without asyncAttention clears unread_attention
    escalLauncher.observePaneState(w2.dispatch.pane_id, {
      paneId: w2.dispatch.pane_id,
      state: 'agent_running',
    });
    expect(svc.getDispatch(w2.dispatch.id).unread_attention).toBe(0);
  });
});
