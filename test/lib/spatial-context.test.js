import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  buildPaneContext,
  buildWhereAmI,
  computeNeighbors,
  renderLayoutAscii,
} from '../../lib/context/spatial-layout.js';
import { OrchestrationService } from '../../lib/orchestration/service.js';
import { createContextRouter } from '../../plugins/orchestration/index.js';

const svcs = [];
afterEach(() => {
  for (const s of svcs.splice(0)) s.close();
});

function sampleWorkspace() {
  // Grid 160x48:
  // Top-left %1 (0,0 80x24), Top-right %2 (81,0 79x24)
  // Bottom-left %3 (0,25 80x23), Bottom-right %4 (81,25 79x23)
  return {
    sessions: [
      {
        id: '$1',
        name: 'work',
        windows: [
          {
            id: '@1',
            index: 0,
            name: 'dev',
            active: true,
            zoomed: false,
            layout: 'abcd,160x48,0,0',
            panes: [
              { id: '%1', index: 0, label: 'coord', command: 'claude', cwd: '/repo', active: true, geometry: { x: 0, y: 0, width: 80, height: 24 } },
              { id: '%2', index: 1, label: 'review-1', command: 'codex', cwd: '/repo', active: false, geometry: { x: 81, y: 0, width: 79, height: 24 } },
              { id: '%3', index: 2, label: 'tests', command: 'vitest', cwd: '/repo', active: false, geometry: { x: 0, y: 25, width: 80, height: 23 } },
              { id: '%4', index: 3, label: 'review-2', command: 'codex', cwd: '/repo', active: false, geometry: { x: 81, y: 25, width: 79, height: 23 } },
            ],
          },
        ],
      },
    ],
  };
}

describe('Spatial Layout & Context Aggregator', () => {
  it('computes 4-way neighbors with tmux 1-cell border tolerance and sorted ordering', () => {
    const panes = sampleWorkspace().sessions[0].windows[0].panes;
    const n1 = computeNeighbors(panes, '%1');
    expect(n1.left).toEqual([]);
    expect(n1.above).toEqual([]);
    expect(n1.right.map((p) => p.id)).toEqual(['%2']);
    expect(n1.below.map((p) => p.id)).toEqual(['%3']);

    const n4 = computeNeighbors(panes, '%4');
    expect(n4.left.map((p) => p.id)).toEqual(['%3']);
    expect(n4.above.map((p) => p.id)).toEqual(['%2']);
    expect(n4.right).toEqual([]);
    expect(n4.below).toEqual([]);
  });

  it('renders a bounded ASCII map marking the current pane', () => {
    const panes = sampleWorkspace().sessions[0].windows[0].panes;
    const ascii = renderLayoutAscii(panes, '%1');
    expect(ascii).toContain('*%1');
    expect(ascii).toContain('%2');
    expect(ascii.split('\n').length).toBeGreaterThanOrEqual(6);
  });

  it('aggregates pane context, team dispatches, pending gates, dock state, ports, and whereami summary', async () => {
    const svc = new OrchestrationService({ dbPath: ':memory:' });
    svcs.push(svc);

    const d1 = svc.createDispatch({ name: 'review-1', parentPaneId: '%1', paneId: '%2', agentType: 'codex', state: 'running' });
    svc.mailbox.createGate({
      dispatchId: d1.id,
      paneId: '%2',
      title: 'Migration',
      question: 'Apply schema?',
      options: ['apply', 'skip'],
    });

    const dockSnapshot = {
      windows: {
        '@1': {
          activeKey: 'file:/repo/plan.md',
          items: [{ type: 'file', key: 'file:/repo/plan.md', path: '/repo/plan.md' }],
        },
      },
      notices: [{ id: 'n1', read: false, target: { windowId: '@1' } }],
    };

    const app = express();
    app.use('/api/context', createContextRouter({
      getWorkspace: () => ({ getWorkspace: async () => sampleWorkspace() }),
      getService: () => svc,
      getPaneStatuses: () => ({ '%2': { paneId: '%2', status: 'working' } }),
      getDockSnapshot: () => dockSnapshot,
      getPortsForPanes: async () => new Map([['%1', [7681]]]),
    }));

    const res = await request(app).get('/api/context?pane=%1&includePorts=1').expect(200);
    const ctx = res.body.data;
    expect(ctx.self.paneId).toBe('%1');
    expect(ctx.self.ports).toEqual([7681]);
    expect(ctx.team.children).toHaveLength(1);
    expect(ctx.team.children[0].agentStatus.status).toBe('working');
    expect(ctx.team.pendingGates).toHaveLength(1);
    expect(ctx.dock.items).toHaveLength(1);
    expect(ctx.dock.unreadNoticesCount).toBe(1);

    const where = await request(app).get('/api/context/whereami?pane=%1').expect(200);
    expect(where.body.data).toMatchObject({
      paneId: '%1',
      windowId: '@1',
      neighborIds: { left: [], right: ['%2'], above: [], below: ['%3'] },
      teamCount: 1,
      pendingGateCount: 1,
    });

    const direct = buildWhereAmI(buildPaneContext({ workspace: sampleWorkspace(), paneId: '%2', dispatches: [d1] }));
    expect(direct.paneId).toBe('%2');
    expect(direct.neighborIds.left).toEqual(['%1']);
  });
});
