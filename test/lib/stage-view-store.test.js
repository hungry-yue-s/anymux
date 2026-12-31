import { describe, it, expect } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import express from 'express';
import request from 'supertest';
import { StageViewStore, applySplitToStageView, insertPaneIntoStageTree, sanitizeStageGroup } from '../../lib/terminal/stage-view-store.js';
import { WindowStreamGateway } from '../../lib/terminal/window-gateway.js';
import { apply } from '../../plugins/control-terminal/index.js';
import { apply as applyOpen } from '../../plugins/open/index.js';

describe('StageViewStore disk persistence & lifecycle', () => {
  it('persists, reloads, validates, and manages server instance archives and migrations', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'anymux-stage-store-'));
    const filePath = join(dir, 'stage-views.json');
    let nowMs = 1_796_800_000_000;
    try {
      const store = new StageViewStore(filePath, { now: () => nowMs });
      await store.load();

      await store.setWindowStageView('@0', {
        mode: 'cockpit',
        cockpitLayout: 'both',
        ribbonWidthPct: 82,
        stageGroup: {
          type: 'split',
          dir: 'row',
          ratios: [2, 1],
          children: [
            { type: 'pane', paneId: '%1' },
            { type: 'pane', paneId: '%81' },
          ],
        },
        stageGroups: [
          {
            id: 'grp-1',
            name: 'Agents',
            root: { type: 'pane', paneId: '%1' },
            createdAt: 1000,
          },
        ],
        activeStageGroupId: 'grp-1',
      }, {
        instanceId: '100:1',
        sessionName: 'DataAnt',
        windowIndex: 0,
        windowName: 'Windows',
      });

      await expect(store.setWindowStageView('bad', { mode: 'cockpit' })).rejects.toMatchObject({ status: 400 });
      await expect(store.setWindowStageView('@1', { mode: 'bogus-mode' })).rejects.toMatchObject({ status: 400 });

      expect(sanitizeStageGroup({
        type: 'split',
        dir: 'row',
        children: [{ type: 'pane', paneId: '%9' }, { type: 'pane', paneId: 'bad-id' }],
      })).toEqual({ type: 'pane', paneId: '%9' });

      // Reload fresh store from disk
      const reloaded = new StageViewStore(filePath, { now: () => nowMs });
      const snap = await reloaded.load();
      expect(snap.instanceId).toBe('100:1');
      expect(snap.windows['@0']).toMatchObject({
        mode: 'cockpit',
        cockpitLayout: 'both',
        ribbonWidthPct: 82,
        sessionName: 'DataAnt',
        windowIndex: 0,
        windowName: 'Windows',
        activeStageGroupId: 'grp-1',
      });
      expect(snap.windows['@0'].stageGroup.ratios[0]).toBeCloseTo(2 / 3, 4);
      expect(snap.windows['@0'].stageGroup.ratios[1]).toBeCloseTo(1 / 3, 4);

      const disk = JSON.parse(await readFile(filePath, 'utf8'));
      expect(disk.windows['@0'].mode).toBe('cockpit');

      // Live window sweep deletes closed windows and updates metadata
      await reloaded.setWindowStageView('@99', { mode: 'deck' }, { instanceId: '100:1' });
      await reloaded.sweepLiveWindows('100:1', new Set(['@0']), new Map([
        ['@0', { sessionName: 'DataAnt', windowIndex: 0, windowName: 'Main' }],
      ]));
      expect(reloaded.getSnapshot().windows['@99']).toBeUndefined();
      expect(reloaded.getSnapshot().windows['@0'].windowName).toBe('Main');

      // Instance change archives old windows; migrateRestoredWindows keeps mode/layout/width and drops stale pane IDs
      nowMs += 10_000;
      await reloaded.setServerInstance('200:2');
      expect(reloaded.getSnapshot().windows).toEqual({});

      const migrated = await reloaded.migrateRestoredWindows('200:2', [
        { origWindowId: '@0', newWindowId: '@5', sessionName: 'DataAnt', windowIndex: 0, windowName: 'Main' },
      ]);
      expect(migrated.migratedWindows).toBe(1);
      const restoredWin = reloaded.getSnapshot().windows['@5'];
      expect(restoredWin).toMatchObject({
        mode: 'cockpit',
        cockpitLayout: 'both',
        ribbonWidthPct: 82,
        sessionName: 'DataAnt',
        windowIndex: 0,
        windowName: 'Main',
      });
      expect(restoredWin.stageGroup).toBeUndefined();
      expect(restoredWin.stageGroups).toBeUndefined();
      expect(restoredWin.activeStageGroupId).toBeUndefined();

      // forgetWindow & forgetSessionWindows remove entries
      await reloaded.forgetWindow('@5');
      expect(reloaded.getSnapshot().windows['@5']).toBeUndefined();
      await reloaded.setWindowStageView('@6', { mode: 'ribbon', ribbonWidthPct: 55 }, { instanceId: '200:2' });
      await reloaded.forgetSessionWindows(['@6']);
      expect(reloaded.getSnapshot().windows['@6']).toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('control-terminal /api/workbench/stage-views HTTP endpoints', () => {
  function setup(configDir, workspace = { instanceId: '42:123', complete: true, sessions: [] }, workspaceExtras = {}) {
    const app = express(), cleanups = [], capabilities = new Map(), listeners = new Map(), emitted = [];
    const ctx = {
      launch: { configDir },
      tmux: {
        run: async () => '',
        getServerInstance: async () => workspace.instanceId,
      },
      workspace: { getWorkspace: async () => workspace, ...workspaceExtras },
      http: { websocket: () => {}, mount: (prefix, router) => app.use(prefix, express.json(), router) },
      node: { setCapability: (name, probe) => { capabilities.set(name, probe); return () => capabilities.delete(name); } },
      on: (event, fn) => {
        if (!listeners.has(event)) listeners.set(event, []);
        listeners.get(event).push(fn);
      },
      emit: (event, payload) => {
        emitted.push({ event, payload });
        (listeners.get(event) || []).forEach((fn) => fn(payload));
      },
      effect: (fn) => { const c = fn(); if (c) cleanups.push(c); },
      inject: () => {},
      provide: (name, svc) => { ctx[name] = svc; },
    };
    apply(ctx);
    return {
      app,
      capabilities,
      emitted,
      emit: (event, payload) => (listeners.get(event) || []).forEach((fn) => fn(payload)),
      dispose: () => cleanups.reverse().forEach((fn) => fn()),
    };
  }

  it('serves GET/PUT/DELETE /api/workbench/stage-views, blocks cross-origin writes, and declares stageViews capability', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'anymux-stage-http-'));
    const workspace = {
      instanceId: '42:123',
      complete: true,
      sessions: [{ id: '$1', name: 'Work', windows: [{ id: '@0', index: 0, name: 'Code', panes: [{ id: '%1' }, { id: '%2' }] }] }],
    };
    const { app, capabilities, emit, dispose } = setup(dir, workspace);
    try {
      expect(capabilities.has('stageViews')).toBe(true);
      expect(capabilities.get('stageViews')()).toEqual({ available: true, version: 1 });

      // Cross-origin PUT blocked
      await request(app)
        .put('/api/workbench/stage-views/%400')
        .set('Origin', 'https://evil.example')
        .send({ mode: 'cockpit' })
        .expect(403);

      // Invalid mode rejected with 400 VALIDATION_ERROR
      const bad = await request(app)
        .put('/api/workbench/stage-views/%400')
        .send({ mode: 'invalid-mode' })
        .expect(400);
      expect(bad.body.error.code).toBe('VALIDATION_ERROR');

      // Valid PUT persists to disk and silently normalizes legacy deck mode to cockpit
      const saved = await request(app)
        .put('/api/workbench/stage-views/%400')
        .send({
          instanceId: '42:123',
          mode: 'deck',
          cockpitLayout: 'left',
          ribbonWidthPct: 55,
          stageGroup: { type: 'pane', paneId: '%2' },
          sessionName: 'Work',
          windowIndex: 0,
          windowName: 'Code',
        })
        .expect(200);
      expect(saved.body.data.window).toMatchObject({ mode: 'cockpit', cockpitLayout: 'left', ribbonWidthPct: 55 });

      const got = await request(app).get('/api/workbench/stage-views?windowId=%400').expect(200);
      expect(got.body.data).toMatchObject({
        version: 1,
        instanceId: '42:123',
        windows: {
          '@0': {
            mode: 'cockpit',
            cockpitLayout: 'left',
            ribbonWidthPct: 55,
            stageGroup: { type: 'pane', paneId: '%2' },
          },
        },
        windowMeta: {},
      });

      // DELETE removes it
      await request(app).delete('/api/workbench/stage-views/%400').expect(200);
      const afterDel = await request(app).get('/api/workbench/stage-views').expect(200);
      expect(afterDel.body.data.windows).toEqual({});

      // Window closed event forgets persisted entry
      await request(app)
        .put('/api/workbench/stage-views/%400')
        .send({ instanceId: '42:123', mode: 'cockpit' })
        .expect(200);
      emit('workspace/window-closed', { windowId: '@0' });
      await new Promise((r) => setTimeout(r, 30));
      const afterClose = await request(app).get('/api/workbench/stage-views').expect(200);
      expect(afterClose.body.data.windows).toEqual({});
    } finally {
      dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('POST /api/workbench/split joins current Cockpit pane group by default, supports offstage groups, and honors --standalone', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'anymux-stage-split-'));
    const splitCalls = [];
    let nextId = 10;
    const workspace = {
      instanceId: '42:123',
      complete: true,
      sessions: [{
        id: '$1',
        name: 'Work',
        windows: [{
          id: '@3',
          index: 0,
          name: 'Anymux',
          active: true,
          panes: [
            { id: '%1', active: true, parked: false },
            { id: '%2', active: false, parked: true },
          ],
        }],
      }],
    };
    const { app, emitted, dispose } = setup(dir, workspace, {
      splitPane: async (windowId, body) => {
        splitCalls.push({ windowId, body });
        const id = `%${nextId++}`;
        return { id, parked: body.mode === 'standalone' || body.paneId === '%2' };
      },
    });
    try {
      // Seed Cockpit mode on @3 with solo %1 on stage.
      await request(app)
        .put('/api/workbench/stage-views/%403')
        .send({ instanceId: '42:123', mode: 'cockpit', stageGroup: { type: 'pane', paneId: '%1' } })
        .expect(200);

      // 1. Default split from on-stage %1 joins current stageGroup vertically and emits stage-view-updated.
      const resJoin = await request(app)
        .post('/api/workbench/split')
        .send({ paneId: '%1', direction: 'vertical', cwd: '/repo', command: ['npm', 'test'], label: 'tests' })
        .expect(201);
      expect(resJoin.body.data).toMatchObject({
        paneId: '%10',
        windowId: '@3',
        mode: 'cockpit',
        placement: 'join-group',
        parked: false,
      });
      expect(resJoin.body.data.stageGroup).toMatchObject({
        type: 'split',
        dir: 'col',
        children: [{ type: 'pane', paneId: '%1' }, { type: 'pane', paneId: '%10' }],
      });
      expect(splitCalls.at(-1)).toMatchObject({
        windowId: '@3',
        body: { paneId: '%1', direction: 'vertical', mode: 'split', cwd: '/repo', command: ['npm', 'test'], label: 'tests' },
      });
      const pushEvent = emitted.find((e) => e.event === 'status/event' && e.payload?.type === 'stage-view-updated');
      expect(pushEvent?.payload).toMatchObject({ windowId: '@3', createdPaneId: '%10', focusPaneId: '%10' });

      // 2. Standalone split creates a parked offstage card without mutating active stageGroup.
      const beforeStandalone = (await request(app).get('/api/workbench/stage-views?windowId=%403').expect(200)).body.data.windows['@3'];
      const resStandalone = await request(app)
        .post('/api/workbench/split')
        .send({ paneId: '%1', standalone: true, label: 'logs' })
        .expect(201);
      expect(resStandalone.body.data).toMatchObject({
        paneId: '%11',
        placement: 'standalone',
        parked: true,
      });
      expect(splitCalls.at(-1).body).toMatchObject({ mode: 'standalone', keepStage: true, label: 'logs' });
      const afterStandalone = (await request(app).get('/api/workbench/stage-views?windowId=%403').expect(200)).body.data.windows['@3'];
      expect(afterStandalone.stageGroup).toEqual(beforeStandalone.stageGroup);

      // 3. Split from offstage parked %2 creates a saved offstage group without hijacking active stageGroup.
      const resOffstage = await request(app)
        .post('/api/workbench/split')
        .send({ paneId: '%2', direction: 'horizontal' })
        .expect(201);
      expect(resOffstage.body.data).toMatchObject({ paneId: '%12', placement: 'join-group', parked: true });
      const afterOffstage = (await request(app).get('/api/workbench/stage-views?windowId=%403').expect(200)).body.data.windows['@3'];
      expect(afterOffstage.stageGroup).toEqual(beforeStandalone.stageGroup);
      expect(afterOffstage.stageGroups.some((g) => g.id === resOffstage.body.data.groupId)).toBe(true);

      // Direct pure helpers sanity check (legacy deck normalizes to cockpit).
      const tree = insertPaneIntoStageTree({ type: 'pane', paneId: '%1' }, '%1', '%2', 'bottom');
      expect(tree).toMatchObject({ type: 'split', dir: 'col', children: [{ type: 'pane', paneId: '%1' }, { type: 'pane', paneId: '%2' }] });
      const applied = applySplitToStageView({ mode: 'deck', stageGroup: { type: 'pane', paneId: '%1' } }, { targetPaneId: '%1', newPaneId: '%3', direction: 'horizontal', targetOnStage: true });
      expect(applied.stageView.mode).toBe('cockpit');
      expect(applied.stageView.activeStageGroupId).toBe(applied.groupId);
    } finally {
      dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('silently migrates historical deck/ribbon/workplane views to cockpit across disk load, HTTP, gateway, and open plugin while preserving stageGroups', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'anymux-legacy-modes-'));
    const filePath = join(dir, 'stage-views.json');
    const nowMs = 1_796_800_000_000;
    try {
      // Historical stage-views.json with no windowMeta and all three retired modes
      await writeFile(filePath, JSON.stringify({
        version: 1,
        instanceId: '100:1',
        windows: {
          '@1': {
            mode: 'deck',
            cockpitLayout: 'both',
            ribbonWidthPct: 82,
            stageGroup: { type: 'split', dir: 'row', ratios: [1, 1], children: [{ type: 'pane', paneId: '%1' }, { type: 'pane', paneId: '%2' }] },
            stageGroups: [
              { id: 'grp-deck', name: 'Review', root: { type: 'split', dir: 'row', children: [{ type: 'pane', paneId: '%1' }, { type: 'pane', paneId: '%2' }] }, createdAt: 100 },
            ],
            activeStageGroupId: 'grp-deck',
            sessionName: 'dev',
            windowIndex: 0,
            windowName: 'main',
          },
          '@2': {
            mode: 'ribbon',
            cockpitLayout: 'left',
            ribbonWidthPct: 55,
            stageGroups: [
              { id: 'grp-rib', root: { type: 'split', dir: 'col', children: [{ type: 'pane', paneId: '%3' }, { type: 'pane', paneId: '%4' }] } },
            ],
            activeStageGroupId: 'grp-rib',
            sessionName: 'dev',
            windowIndex: 1,
            windowName: 'logs',
          },
          '@3': {
            mode: 'workplane',
            cockpitLayout: 'edge',
            stageGroup: { type: 'pane', paneId: '%5' },
            sessionName: 'dev',
            windowIndex: 2,
            windowName: 'ops',
          },
        },
        archivedInstances: [
          {
            instanceId: '90:1',
            archivedAt: nowMs - 1000,
            windows: {
              '@9': { mode: 'workplane', cockpitLayout: 'left', sessionName: 'old', windowIndex: 0, windowName: 'a' },
            },
          },
        ],
      }));

      const store = new StageViewStore(filePath, { now: () => nowMs });
      const snap = await store.load();
      expect(snap.windowMeta).toEqual({});
      expect(snap.windows['@1']).toMatchObject({
        mode: 'cockpit',
        cockpitLayout: 'both',
        ribbonWidthPct: 82,
        activeStageGroupId: 'grp-deck',
      });
      expect(snap.windows['@1'].stageGroups).toHaveLength(1);
      expect(snap.windows['@1'].stageGroup.children.map((c) => c.paneId)).toEqual(['%1', '%2']);
      expect(snap.windows['@2']).toMatchObject({
        mode: 'cockpit',
        cockpitLayout: 'left',
        activeStageGroupId: 'grp-rib',
      });
      expect(snap.windows['@2'].stageGroups).toHaveLength(1);
      expect(snap.windows['@3']).toMatchObject({
        mode: 'cockpit',
        cockpitLayout: 'edge',
        stageGroup: { type: 'pane', paneId: '%5' },
      });

      // Compatible PUT writes with deck/ribbon/workplane never throw invalid_stage_mode
      const workspace = {
        instanceId: '100:1',
        complete: true,
        sessions: [{
          id: '$1',
          name: 'dev',
          windows: [
            { id: '@1', index: 0, name: 'main', active: true, panes: [{ id: '%1', active: true }, { id: '%2' }] },
            { id: '@2', index: 1, name: 'logs', panes: [{ id: '%3' }, { id: '%4' }] },
            { id: '@3', index: 2, name: 'ops', panes: [{ id: '%5' }] },
          ],
        }],
      };
      const { app, dispose } = setup(dir, workspace);
      try {
        for (const legacyMode of ['deck', 'ribbon', 'workplane']) {
          const putRes = await request(app)
            .put('/api/workbench/stage-views/%403')
            .send({
              instanceId: '100:1',
              mode: legacyMode,
              cockpitLayout: 'both',
              stageGroups: [{ id: 'grp-keep', root: { type: 'split', dir: 'row', children: [{ type: 'pane', paneId: '%5' }, { type: 'pane', paneId: '%6' }] } }],
              activeStageGroupId: 'grp-keep',
            })
            .expect(200);
          expect(putRes.body.data.window.mode).toBe('cockpit');
          expect(putRes.body.data.window.cockpitLayout).toBe('both');
          expect(putRes.body.data.window.activeStageGroupId).toBe('grp-keep');
          expect(putRes.body.data.window.stageGroups).toHaveLength(1);
        }
      } finally {
        dispose();
      }

      // WindowStreamGateway silently normalizes deck/ribbon/workplane -> cockpit while keeping mobile
      const received = [];
      const gw = new WindowStreamGateway({
        pool: {
          subscribeWindow: async () => ({
            close: () => {},
            setViewportDemand: (opts) => received.push(opts),
          }),
        },
      });
      class FakeSocket extends EventEmitter {
        constructor() { super(); this.OPEN = 1; this.readyState = 1; this.bufferedAmount = 0; this.frames = []; }
        send(data) { this.frames.push(typeof data === 'string' ? JSON.parse(data) : data); }
        close(code) { this.readyState = 3; this.code = code; }
      }
      for (const stageMode of ['deck', 'ribbon', 'workplane', 'mobile']) {
        const ws = new FakeSocket();
        await gw.handle(ws, '/ws/window-stream/%401', new URLSearchParams('instanceId=100:1&sessionId=$1&windowId=@1&protocol=1'));
        ws.emit('message', JSON.stringify({ type: 'viewport-demand', mode: 'spatial', stageMode }));
        await new Promise((r) => setTimeout(r, 10));
        expect(ws.code).toBeUndefined();
        ws.close(1000);
      }
      expect(received.map((r) => r.stageMode)).toEqual(['cockpit', 'cockpit', 'cockpit', 'mobile']);

      // plugins/open honors legacy persisted/owner mode as cockpit and joins stageGroup
      const openApp = express();
      const openCleanups = [];
      const openEmitted = [];
      const openStore = new StageViewStore(join(dir, 'open-stage-views.json'));
      await openStore.setWindowStageView('@1', { mode: 'ribbon', stageGroup: { type: 'pane', paneId: '%1' } }, { instanceId: '100:1' });
      const openCtx = {
        http: { mount: (p, r) => openApp.use(p, express.json(), r) },
        fileAccess: { pathGuard: { resolve: async (p) => ({ linkPath: p }) } },
        workspace: {
          getWorkspace: async () => workspace,
          splitPane: async () => ({ id: '%88', parked: false }),
        },
        tmux: {},
        controlTerminals: {
          stageViewStore: openStore,
          pool: { getWindowViewSnapshot: () => ({ owner: { stageMode: 'workplane', visiblePaneIds: ['%1'] } }) },
        },
        emit: (ev, payload) => openEmitted.push({ ev, payload }),
        effect: (fn) => { const c = fn(); if (c) openCleanups.push(c); },
        inject: (deps, cb) => { if (deps.includes('controlTerminals')) cb(openCtx); },
      };
      applyOpen(openCtx);
      const openRes = await request(openApp)
        .post('/api/open')
        .send({ kind: 'doc', path: '/tmp/readme.md', paneId: '%1', placement: 'pane' })
        .expect(200);
      expect(openRes.body.data).toMatchObject({ paneId: '%88', windowId: '@1', placement: 'pane' });
      expect(openRes.body.data.groupId).toBeTruthy();
      expect(openEmitted.some((e) => e.ev === 'status/event' && e.payload?.stageView?.mode === 'cockpit')).toBe(true);
      openCleanups.reverse().forEach((fn) => fn());
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('persists and patches windowMeta (category, tags, pinned, anchor) over store and HTTP with backward compatibility', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'anymux-window-meta-'));
    const workspace = {
      instanceId: '77:1',
      complete: true,
      sessions: [{
        id: '$1',
        name: 'Core',
        windows: [
          { id: '@0', index: 0, name: 'Server', panes: [{ id: '%1' }] },
          { id: '@1', index: 1, name: 'Client', panes: [{ id: '%2' }] },
        ],
      }],
    };
    const { app, dispose } = setup(dir, workspace);
    try {
      // Meta-only write on tile window (does not synthesize a stageView entry in windows)
      const metaPut = await request(app)
        .put('/api/workbench/stage-views/%400')
        .send({
          windowMeta: {
            category: 'backend',
            tags: ['api', 'prod', 'api', '  node  '],
            pinned: true,
          },
        })
        .expect(200);
      expect(metaPut.body.data.window).toBeUndefined();
      expect(metaPut.body.data.windowMeta).toMatchObject({
        category: 'backend',
        tags: ['api', 'prod', 'node'],
        pinned: true,
        anchor: { sessionName: 'Core', windowIndex: 0, windowName: 'Server' },
      });

      // Partial PATCH updates only pinned without erasing category/tags
      const metaPatch = await request(app)
        .patch('/api/workbench/stage-views/%400')
        .send({ pinned: false })
        .expect(200);
      expect(metaPatch.body.data.windowMeta).toMatchObject({
        category: 'backend',
        tags: ['api', 'prod', 'node'],
        pinned: false,
        anchor: { sessionName: 'Core', windowIndex: 0, windowName: 'Server' },
      });

      // Combined stageView + windowMeta write on @1
      const combined = await request(app)
        .put('/api/workbench/stage-views/%401')
        .send({
          mode: 'cockpit',
          cockpitLayout: 'left',
          windowMeta: { category: 'frontend', tags: ['ui'], pinned: true },
        })
        .expect(200);
      expect(combined.body.data.window).toMatchObject({ mode: 'cockpit', cockpitLayout: 'left' });
      expect(combined.body.data.windowMeta).toMatchObject({
        category: 'frontend',
        tags: ['ui'],
        pinned: true,
        anchor: { sessionName: 'Core', windowIndex: 1, windowName: 'Client' },
      });

      // Validation rejects malformed windowMeta
      await request(app)
        .put('/api/workbench/stage-views/%400')
        .send({ windowMeta: { tags: 'not-an-array' } })
        .expect(400);
      await request(app)
        .put('/api/workbench/stage-views/%400')
        .send({ windowMeta: { pinned: 'yes' } })
        .expect(400);

      // Snapshot reflects both windows & windowMeta; scoped query filters cleanly
      const snapAll = (await request(app).get('/api/workbench/stage-views').expect(200)).body.data;
      expect(Object.keys(snapAll.windows)).toEqual(['@1']);
      expect(snapAll.windowMeta['@0']).toMatchObject({ category: 'backend', tags: ['api', 'prod', 'node'], pinned: false });
      expect(snapAll.windowMeta['@1']).toMatchObject({ category: 'frontend', tags: ['ui'], pinned: true });

      const snapZero = (await request(app).get('/api/workbench/stage-views?windowId=%400').expect(200)).body.data;
      expect(snapZero.windows).toEqual({});
      expect(snapZero.windowMeta['@0']).toMatchObject({ category: 'backend' });

      // Reload from disk verifies persistence
      const reloaded = new StageViewStore(join(dir, 'stage-views.json'));
      const reloadedSnap = await reloaded.load();
      expect(reloadedSnap.windowMeta['@0']).toMatchObject({
        category: 'backend',
        tags: ['api', 'prod', 'node'],
        pinned: false,
        anchor: { sessionName: 'Core', windowIndex: 0, windowName: 'Server' },
      });
      expect(reloadedSnap.windowMeta['@1']).toMatchObject({
        category: 'frontend',
        tags: ['ui'],
        pinned: true,
      });

      // Scoped delete (?scope=meta) keeps stageView layout intact
      await request(app).delete('/api/workbench/stage-views/%401?scope=meta').expect(200);
      const afterMetaDel = (await request(app).get('/api/workbench/stage-views?windowId=%401').expect(200)).body.data;
      expect(afterMetaDel.windows['@1']).toMatchObject({ mode: 'cockpit' });
      expect(afterMetaDel.windowMeta['@1']).toBeUndefined();
    } finally {
      dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('recovers windowMeta and stage views by (sessionName, windowIndex, windowName) anchor when @windowId changes across restarts and sweeps', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'anymux-anchor-recover-'));
    const filePath = join(dir, 'stage-views.json');
    let nowMs = 1_796_800_000_000;
    try {
      const store = new StageViewStore(filePath, { now: () => nowMs });
      await store.load();

      // @1 has legacy deck mode + stageGroups + windowMeta
      await store.setWindowStageView('@1', {
        mode: 'deck',
        cockpitLayout: 'both',
        stageGroup: { type: 'split', dir: 'row', ratios: [1, 2], children: [{ type: 'pane', paneId: '%10' }, { type: 'pane', paneId: '%11' }] },
        stageGroups: [
          { id: 'grp-1', name: 'Pair', root: { type: 'split', dir: 'row', children: [{ type: 'pane', paneId: '%10' }, { type: 'pane', paneId: '%11' }] }, createdAt: 500 },
        ],
        activeStageGroupId: 'grp-1',
      }, {
        instanceId: '100:1',
        sessionName: 'work',
        windowIndex: 0,
        windowName: 'api',
        windowMeta: { category: 'backend', tags: ['node', 'core'], pinned: true },
      });

      // @2 is in default tile mode and only has windowMeta
      await store.setWindowMeta('@2', {
        category: 'ops',
        tags: ['deploy'],
        pinned: true,
      }, {
        instanceId: '100:1',
        sessionName: 'work',
        windowIndex: 1,
        windowName: 'logs',
      });

      // @3 is in another session to test sweepLiveWindows automatic reclaim after restart
      await store.setWindowStageView('@3', {
        mode: 'ribbon',
        cockpitLayout: 'left',
      }, {
        instanceId: '100:1',
        sessionName: 'infra',
        windowIndex: 0,
        windowName: 'db',
        windowMeta: { category: 'data', tags: ['pg'], pinned: false },
      });

      // 1. Restart tmux (instanceId changes) and migrate @1 -> @11 and @2 -> @12 WITHOUT origWindowId (anchor fallback)
      nowMs += 5_000;
      const migrated = await store.migrateRestoredWindows('200:2', [
        {
          newWindowId: '@11',
          sessionName: 'work',
          windowIndex: 0,
          windowName: 'api',
          paneMappings: [{ origPaneId: '%10', newPaneId: '%50' }, { origPaneId: '%11', newPaneId: '%51' }],
        },
        {
          newWindowId: '@12',
          sessionName: 'work',
          windowIndex: 2, // index shifted after renumber, still matches via (sessionName, windowName)
          windowName: 'logs',
        },
      ]);
      expect(migrated.migratedWindows).toBe(2);

      const snap1 = store.getSnapshot();
      expect(snap1.windows['@11']).toMatchObject({
        mode: 'cockpit',
        cockpitLayout: 'both',
        activeStageGroupId: 'grp-1',
        sessionName: 'work',
        windowIndex: 0,
        windowName: 'api',
      });
      expect(snap1.windows['@11'].stageGroup.children.map((c) => c.paneId)).toEqual(['%50', '%51']);
      expect(snap1.windowMeta['@11']).toMatchObject({
        category: 'backend',
        tags: ['node', 'core'],
        pinned: true,
        anchor: { sessionName: 'work', windowIndex: 0, windowName: 'api' },
      });
      expect(snap1.windows['@12']).toBeUndefined();
      expect(snap1.windowMeta['@12']).toMatchObject({
        category: 'ops',
        tags: ['deploy'],
        pinned: true,
        anchor: { sessionName: 'work', windowIndex: 2, windowName: 'logs' },
      });

      // 2. Remaining archived @3 is claimed automatically by sweepLiveWindows via anchor when @13 appears
      await store.sweepLiveWindows('200:2', new Set(['@11', '@12', '@13']), new Map([
        ['@11', { sessionName: 'work', windowIndex: 0, windowName: 'api' }],
        ['@12', { sessionName: 'work', windowIndex: 2, windowName: 'logs' }],
        ['@13', { sessionName: 'infra', windowIndex: 0, windowName: 'db' }],
      ]));
      const snap2 = store.getSnapshot();
      expect(snap2.windows['@13']).toMatchObject({ mode: 'cockpit', cockpitLayout: 'left', windowName: 'db' });
      expect(snap2.windowMeta['@13']).toMatchObject({
        category: 'data',
        tags: ['pg'],
        pinned: false,
        anchor: { sessionName: 'infra', windowIndex: 0, windowName: 'db' },
      });

      // 3. Same-instance @windowId replacement (@13 -> @23 with identical anchor) preserves metadata, while dead @12 is removed
      await store.sweepLiveWindows('200:2', new Set(['@11', '@23']), new Map([
        ['@11', { sessionName: 'work', windowIndex: 0, windowName: 'api' }],
        ['@23', { sessionName: 'infra', windowIndex: 0, windowName: 'db' }],
      ]));
      const snap3 = store.getSnapshot();
      expect(snap3.windowMeta['@12']).toBeUndefined();
      expect(snap3.windows['@23']).toMatchObject({ mode: 'cockpit', cockpitLayout: 'left' });
      expect(snap3.windowMeta['@23']).toMatchObject({ category: 'data', tags: ['pg'], pinned: false });

      // 4. Reload from disk confirms recovered anchor state persists
      const reloaded = new StageViewStore(filePath, { now: () => nowMs });
      const finalSnap = await reloaded.load();
      expect(finalSnap.windowMeta['@11']).toMatchObject({ category: 'backend', pinned: true });
      expect(finalSnap.windowMeta['@23']).toMatchObject({ category: 'data', tags: ['pg'] });

      // 5. If sweepLiveWindows runs before migrateRestoredWindows after restart, stageGroups stay intact for paneMappings restore
      nowMs += 5_000;
      await reloaded.setWindowStageView('@30', {
        mode: 'cockpit',
        stageGroup: { type: 'split', dir: 'row', children: [{ type: 'pane', paneId: '%1' }, { type: 'pane', paneId: '%2' }] },
        stageGroups: [{ id: 'grp-race', root: { type: 'split', dir: 'row', children: [{ type: 'pane', paneId: '%1' }, { type: 'pane', paneId: '%2' }] } }],
        activeStageGroupId: 'grp-race',
      }, {
        instanceId: '200:2',
        sessionName: 'race',
        windowIndex: 0,
        windowName: 'editor',
        windowMeta: { category: 'dev', tags: ['race'], pinned: true },
      });
      await reloaded.sweepLiveWindows('300:3', new Set(['@31']), new Map([
        ['@31', { sessionName: 'race', windowIndex: 0, windowName: 'editor' }],
      ]));
      expect(reloaded.getSnapshot().windowMeta['@31']).toMatchObject({ category: 'dev', pinned: true });
      expect(reloaded.getSnapshot().windows['@31']).toMatchObject({ mode: 'cockpit' });
      const lateMigrated = await reloaded.migrateRestoredWindows('300:3', [
        {
          newWindowId: '@31',
          sessionName: 'race',
          windowIndex: 0,
          windowName: 'editor',
          paneMappings: [{ origPaneId: '%1', newPaneId: '%91' }, { origPaneId: '%2', newPaneId: '%92' }],
        },
      ]);
      expect(lateMigrated.migratedWindows).toBe(1);
      expect(reloaded.getSnapshot().windows['@31'].stageGroup.children.map((c) => c.paneId)).toEqual(['%91', '%92']);
      expect(reloaded.getSnapshot().windows['@31'].activeStageGroupId).toBe('grp-race');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
