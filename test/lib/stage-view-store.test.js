import { describe, it, expect } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import request from 'supertest';
import { StageViewStore, applySplitToStageView, insertPaneIntoStageTree, sanitizeStageGroup } from '../../lib/terminal/stage-view-store.js';
import { apply } from '../../plugins/control-terminal/index.js';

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

      // Valid PUT persists to disk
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
      expect(saved.body.data.window).toMatchObject({ mode: 'deck', cockpitLayout: 'left', ribbonWidthPct: 55 });

      const got = await request(app).get('/api/workbench/stage-views?windowId=%400').expect(200);
      expect(got.body.data).toMatchObject({
        version: 1,
        instanceId: '42:123',
        windows: {
          '@0': {
            mode: 'deck',
            cockpitLayout: 'left',
            ribbonWidthPct: 55,
            stageGroup: { type: 'pane', paneId: '%2' },
          },
        },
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

      // Direct pure helpers sanity check.
      const tree = insertPaneIntoStageTree({ type: 'pane', paneId: '%1' }, '%1', '%2', 'bottom');
      expect(tree).toMatchObject({ type: 'split', dir: 'col', children: [{ type: 'pane', paneId: '%1' }, { type: 'pane', paneId: '%2' }] });
      const applied = applySplitToStageView({ mode: 'deck', stageGroup: { type: 'pane', paneId: '%1' } }, { targetPaneId: '%1', newPaneId: '%3', direction: 'horizontal', targetOnStage: true });
      expect(applied.stageView.activeStageGroupId).toBe(applied.groupId);
    } finally {
      dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
