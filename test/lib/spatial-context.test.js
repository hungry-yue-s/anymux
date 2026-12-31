import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  buildPaneContext,
  buildWhereAmI,
  computeNeighbors,
  layoutStageTree,
  renderLayoutAscii,
} from '../../lib/context/spatial-layout.js';
import {
  WindowContextHintTracker,
  formatWindowContextHint,
  isContextInjectionEligible,
} from '../../lib/context/hook-summary.js';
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

  it('computes stageGroup neighbors, offstagePanes, and non-overlapping ASCII under Cockpit + parked panes', async () => {
    // Reproduces real-world Option C2 parked panes: all panes report overlapping (0,1) physical geometry.
    const parkedWorkspace = {
      sessions: [
        {
          id: '$1',
          name: '工作环境管理',
          windows: [
            {
              id: '@3',
              index: 0,
              name: 'Anymux',
              active: true,
              zoomed: false,
              layout: '6814,139x67,0,0,15',
              panes: [
                { id: '%15', index: 0, label: '工作视图优化', command: 'agy', cwd: '/repo', active: true, parked: false, geometry: { x: 0, y: 1, width: 139, height: 66 } },
                { id: '%42', index: 1, label: 'tests', command: 'vitest', cwd: '/repo', active: false, parked: false, geometry: { x: 0, y: 1, width: 139, height: 66 } },
                { id: '%63', index: 2, label: 'agy耗内存', command: 'agy', cwd: '/repo', active: false, parked: true, geometry: { x: 0, y: 1, width: 139, height: 66 } },
                { id: '%66', index: 3, label: '移动端快捷键', command: 'agy', cwd: '/repo', active: false, parked: true, geometry: { x: 0, y: 1, width: 57, height: 36 } },
              ],
            },
          ],
        },
      ],
    };

    const stageView = {
      mode: 'cockpit',
      cockpitLayout: 'right',
      stageGroup: {
        type: 'split',
        dir: 'row',
        ratios: [0.5, 0.5],
        children: [
          { type: 'pane', paneId: '%15' },
          { type: 'pane', paneId: '%42' },
        ],
      },
      stageGroups: [
        {
          id: 'grp-main',
          root: {
            type: 'split',
            dir: 'row',
            ratios: [0.5, 0.5],
            children: [{ type: 'pane', paneId: '%15' }, { type: 'pane', paneId: '%42' }],
          },
        },
        {
          id: 'grp-bg',
          root: {
            type: 'split',
            dir: 'col',
            ratios: [0.5, 0.5],
            children: [{ type: 'pane', paneId: '%63' }, { type: 'pane', paneId: '%66' }],
          },
        },
      ],
      activeStageGroupId: 'grp-main',
    };

    const liveDesktopOwner = {
      windowId: '@3',
      anyWindowActive: true,
      owner: {
        device: 'desktop',
        viewportMode: 'spatial',
        stageMode: 'cockpit',
        focusedPaneId: '%15',
        visiblePaneIds: ['%15', '%42'],
        stageGroup: stageView.stageGroup,
        activeStageGroupId: 'grp-main',
        isOwner: true,
        sizeLease: 'owner',
      },
      viewers: [
        {
          device: 'desktop',
          viewportMode: 'spatial',
          stageMode: 'cockpit',
          focusedPaneId: '%15',
          visiblePaneIds: ['%15', '%42'],
          isOwner: true,
          sizeLease: 'owner',
        },
        {
          device: 'mobile',
          viewportMode: 'mobile',
          stageMode: 'mobile',
          focusedPaneId: '%66',
          visiblePaneIds: ['%66'],
          isOwner: false,
          sizeLease: 'follow-peer',
        },
      ],
    };

    // 1. Desktop sizeLease owner view: %15 has %42 to its right; %63 & %66 are cleanly offstage.
    const ctxOnStage = buildPaneContext({
      workspace: parkedWorkspace,
      paneId: '%15',
      stageView,
      liveView: liveDesktopOwner,
    });
    expect(ctxOnStage.view.mode).toBe('cockpit');
    expect(ctxOnStage.view.source).toBe('size-lease-owner');
    expect(ctxOnStage.view.ownerDevice).toBe('desktop');
    expect(ctxOnStage.self.stageRole).toBe('in_group');
    expect(ctxOnStage.self.groupId).toBe('grp-main');
    expect(ctxOnStage.self.visibility).toBe('focused');
    expect(ctxOnStage.neighbors.right.map((p) => p.id)).toEqual(['%42']);
    expect(ctxOnStage.neighbors.left).toEqual([]);
    expect(ctxOnStage.offstagePanes.map((p) => p.id)).toEqual(['%63', '%66']);
    expect(ctxOnStage.viewers).toHaveLength(2);
    expect(ctxOnStage.window.asciiLayout).toContain('*%15');
    expect(ctxOnStage.window.asciiLayout).toContain('%42');
    expect(ctxOnStage.window.asciiLayout).not.toContain('%66');

    // 2. Offstage pane %63 in saved group grp-bg sees empty stage neighbors, but keeps groupNeighbors (%66 below).
    const ctxOffstage = buildPaneContext({
      workspace: parkedWorkspace,
      paneId: '%63',
      stageView,
      liveView: liveDesktopOwner,
    });
    expect(ctxOffstage.self.stageRole).toBe('offstage');
    expect(ctxOffstage.self.groupId).toBe('grp-bg');
    expect(ctxOffstage.self.visibility).toBe('offstage');
    expect(ctxOffstage.neighbors).toEqual({ left: [], right: [], above: [], below: [] });
    expect(ctxOffstage.groupNeighbors.below.map((p) => p.id)).toEqual(['%66']);
    expect(ctxOffstage.window.asciiLayout).toContain('self %63 is offstage');

    // 3. Decision 1B: when mobile holds sizeLease owner, view dynamically follows mobile single-pane perspective.
    const liveMobileOwner = {
      windowId: '@3',
      anyWindowActive: true,
      owner: {
        device: 'mobile',
        viewportMode: 'mobile',
        stageMode: 'mobile',
        focusedPaneId: '%66',
        visiblePaneIds: ['%66'],
        stageGroup: null,
        activeStageGroupId: null,
        isOwner: true,
        sizeLease: 'owner',
      },
      viewers: [
        {
          device: 'mobile',
          viewportMode: 'mobile',
          stageMode: 'mobile',
          focusedPaneId: '%66',
          visiblePaneIds: ['%66'],
          isOwner: true,
          sizeLease: 'owner',
        },
      ],
    };
    const ctxMobileOwner = buildPaneContext({
      workspace: parkedWorkspace,
      paneId: '%66',
      stageView,
      liveView: liveMobileOwner,
    });
    expect(ctxMobileOwner.view.mode).toBe('mobile');
    expect(ctxMobileOwner.view.source).toBe('size-lease-owner');
    expect(ctxMobileOwner.self.stageRole).toBe('on_stage');
    expect(ctxMobileOwner.self.visibility).toBe('focused');
    expect(ctxMobileOwner.view.onStagePaneIds).toEqual(['%66']);

    // 4. Fallback when no client views @3 (another window active -> background_window; none -> detached).
    const ctxBg = buildPaneContext({
      workspace: parkedWorkspace,
      paneId: '%15',
      stageView,
      liveView: { windowId: '@3', owner: null, viewers: [], anyWindowActive: true },
    });
    expect(ctxBg.view.source).toBe('persisted-stage-view');
    expect(ctxBg.view.mode).toBe('cockpit');
    expect(ctxBg.self.visibility).toBe('background_window');
    expect(ctxBg.neighbors.right.map((p) => p.id)).toEqual(['%42']);

    const ctxDetached = buildPaneContext({
      workspace: parkedWorkspace,
      paneId: '%15',
      stageView,
      liveView: { windowId: '@3', owner: null, viewers: [], anyWindowActive: false },
    });
    expect(ctxDetached.self.visibility).toBe('detached');

    // 5. Legacy deck/ribbon/workplane views silently normalize to cockpit (preserving stageGroup/cockpitLayout) + createContextRouter integration.
    for (const legacyMode of ['deck', 'ribbon', 'workplane']) {
      const ctxLegacy = buildPaneContext({
        workspace: parkedWorkspace,
        paneId: '%15',
        stageView: {
          mode: legacyMode,
          cockpitLayout: 'left',
          stageGroup: stageView.stageGroup,
          stageGroups: stageView.stageGroups,
          activeStageGroupId: 'grp-main',
        },
      });
      expect(ctxLegacy.view.mode).toBe('cockpit');
      expect(ctxLegacy.view.cockpitLayout).toBe('left');
      expect(ctxLegacy.view.activeGroupId).toBe('grp-main');
      expect(ctxLegacy.view.stageGroups).toHaveLength(2);
      expect(ctxLegacy.neighbors.right.map((p) => p.id)).toEqual(['%42']);
      expect(ctxLegacy.window.asciiLayout).toContain('*%15');
      expect(ctxLegacy.window.asciiLayout).not.toContain('ribbon:');
      expect(ctxLegacy.window.asciiLayout).not.toContain('workplane:');
    }

    const app = express();
    app.use('/api/context', createContextRouter({
      getWorkspace: () => ({ getWorkspace: async () => parkedWorkspace }),
      getStageView: async () => stageView,
      getLiveWindowView: () => liveDesktopOwner,
    }));
    const whereRes = await request(app).get('/api/context/whereami?pane=%2515').expect(200);
    expect(whereRes.body.data).toMatchObject({
      paneId: '%15',
      viewMode: 'cockpit',
      viewSource: 'size-lease-owner',
      stageRole: 'in_group',
      groupId: 'grp-main',
      visibility: 'focused',
      offstageCount: 2,
      viewerCount: 2,
      neighborIds: { left: [], right: ['%42'], above: [], below: [] },
    });

    // layoutStageTree produces shared edges for 3-way splits with no gaps.
    const threeWay = layoutStageTree({
      type: 'split',
      dir: 'row',
      ratios: [1, 1, 1],
      children: [{ type: 'pane', paneId: '%15' }, { type: 'pane', paneId: '%42' }, { type: 'pane', paneId: '%63' }],
    }, new Map(parkedWorkspace.sessions[0].windows[0].panes.map((p) => [p.id, p])));
    expect(computeNeighbors(threeWay, '%42').left.map((p) => p.id)).toEqual(['%15']);
    expect(computeNeighbors(threeWay, '%42').right.map((p) => p.id)).toEqual(['%63']);
  });

  it('tracks change-triggered compact window context hints and filters mid-turn/subagent hooks', () => {
    expect(isContextInjectionEligible({ paneId: '%15', event: 'session_start' })).toBe(true);
    expect(isContextInjectionEligible({ paneId: '%15', event: 'user_prompt_submit' })).toBe(true);
    expect(isContextInjectionEligible({ paneId: '%15', event: 'pre_invocation', invocationNum: 0 })).toBe(true);
    expect(isContextInjectionEligible({ paneId: '%15', event: 'pre_invocation', invocationNum: 2 })).toBe(false);
    expect(isContextInjectionEligible({ paneId: '%15', event: 'pre_tool_use' })).toBe(false);
    expect(isContextInjectionEligible({
      paneId: '%15',
      event: 'pre_invocation',
      conversationId: 'child-1',
      rootConversationId: 'root-1',
    })).toBe(false);

    const ws = sampleWorkspace();
    const ctx1 = buildPaneContext({
      workspace: ws,
      paneId: '%1',
      stageView: {
        mode: 'cockpit',
        stageGroup: { type: 'pane', paneId: '%1' },
      },
      liveView: {
        windowId: '@1',
        anyWindowActive: true,
        owner: { device: 'desktop', viewportMode: 'spatial', stageMode: 'cockpit', focusedPaneId: '%1', visiblePaneIds: ['%1'], isOwner: true, sizeLease: 'owner' },
        viewers: [],
      },
    });
    const formatted1 = formatWindowContextHint(ctx1);
    expect(formatted1.text).toContain('[Anymux] pane=%1 win=@1(work/dev) view=cockpit(desktop) role=on_stage vis=focused');
    expect(formatted1.text).toContain('offstage=3');

    const tracker = new WindowContextHintTracker();
    // 1. SessionStart emits initial hint.
    const first = tracker.evaluate({ paneId: '%1', event: 'session_start', conversationId: 'c1', context: ctx1 });
    expect(first.changed).toBe(true);
    expect(first.text).toContain('view=cockpit(desktop)');

    // 2. Identical state on next user turn suppresses emission to preserve prompt cache.
    const second = tracker.evaluate({ paneId: '%1', event: 'user_prompt_submit', conversationId: 'c1', context: ctx1 });
    expect(second.changed).toBe(false);
    expect(second.text).toBeNull();

    // 3. Stage split change triggers fresh compact hint.
    const ctx2 = buildPaneContext({
      workspace: ws,
      paneId: '%1',
      stageView: {
        mode: 'cockpit',
        stageGroup: { type: 'split', dir: 'row', ratios: [0.5, 0.5], children: [{ type: 'pane', paneId: '%1' }, { type: 'pane', paneId: '%2' }] },
      },
      liveView: {
        windowId: '@1',
        anyWindowActive: true,
        owner: {
          device: 'desktop',
          viewportMode: 'spatial',
          stageMode: 'cockpit',
          focusedPaneId: '%1',
          visiblePaneIds: ['%1', '%2'],
          stageGroup: { type: 'split', dir: 'row', ratios: [0.5, 0.5], children: [{ type: 'pane', paneId: '%1' }, { type: 'pane', paneId: '%2' }] },
          isOwner: true,
          sizeLease: 'owner',
        },
        viewers: [],
      },
    });
    const third = tracker.evaluate({ paneId: '%1', event: 'pre_invocation', conversationId: 'c1', context: ctx2 });
    expect(third.changed).toBe(true);
    expect(third.text).toContain('role=in_group');
    expect(third.text).toContain('neighbors={right:%2}');

    // 4. SessionStart in a new conversation always emits even if pane state unchanged.
    const newConv = tracker.evaluate({ paneId: '%1', event: 'session_start', conversationId: 'c2', context: ctx2 });
    expect(newConv.changed).toBe(true);

    // 5. hook-summary normalizes legacy deck/ribbon/workplane context view modes to cockpit while preserving mobile.
    for (const legacyMode of ['deck', 'ribbon', 'workplane']) {
      const legacyHint = formatWindowContextHint({
        ...ctx2,
        view: { ...ctx2.view, mode: legacyMode },
      });
      expect(legacyHint.text).toContain('view=cockpit(desktop)');
      expect(legacyHint.text).toContain('stage=[%1:coord|%2:review-1]');
    }
    const mobileHint = formatWindowContextHint({
      ...ctx1,
      view: { ...ctx1.view, mode: 'mobile', ownerDevice: 'mobile' },
    });
    expect(mobileHint.text).toContain('view=mobile(mobile)');
  });
});
