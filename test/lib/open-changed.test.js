import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createOpenRouter } from '../../lib/api/open.js';

describe('/api/open/changed git changed review pool', () => {
  it('opens uncommitted non-deleted git files into the side dock and emits open-git summary', async () => {
    const events = [];
    const recordedArrivals = [];

    const app = express();
    app.use(express.json());
    app.use('/api/open', createOpenRouter({
      pathGuard: {
        resolve: async (raw) => ({ linkPath: raw, nativePath: raw, error: null }),
      },
      resolveSource: async (body) => ({ instanceId: '100:1', windowId: '@2', paneId: body.paneId || '%9' }),
      recordDockArrival: async (rec) => {
        recordedArrivals.push(rec);
        return { revision: recordedArrivals.length, notice: { id: 'n_' + recordedArrivals.length } };
      },
      broadcast: (ev) => events.push(ev),
      runGitFn: async (_dir, args) => {
        if (args[0] === 'rev-parse') return '/repo\n';
        if (args[0] === 'status') {
          return '## main\0 M src/a.js\0?? src/b.md\0 D src/deleted.js\0';
        }
        return '';
      },
    }));

    const res = await request(app)
      .post('/api/open/changed')
      .send({ repo: '/repo', mode: 'diff', paneId: '%9' })
      .expect(200);

    expect(res.body.data.count).toBe(2);
    expect(res.body.data.opened.map((o) => o.relPath)).toEqual(['src/a.js', 'src/b.md']);
    expect(recordedArrivals).toHaveLength(2);
    expect(recordedArrivals[0]).toMatchObject({ path: '/repo/src/a.js', placement: 'dock', activate: true, kind: 'diff' });
    expect(recordedArrivals[1]).toMatchObject({ path: '/repo/src/b.md', placement: 'dock', activate: false, kind: 'diff' });
    expect(events.some((e) => e.type === 'open-git' && e.commit === 'WORKTREE' && e.dirtyCount === 2)).toBe(true);
  });

  it('rejects invalid mode', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/open', createOpenRouter({
      pathGuard: { resolve: vi.fn() },
      broadcast: vi.fn(),
    }));
    const bad = await request(app).post('/api/open/changed').send({ repo: '/repo', mode: 'bogus' });
    expect(bad.status).toBe(400);
  });
});
