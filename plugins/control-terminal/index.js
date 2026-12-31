// Multi-pane binary window streams and raw pane streams own their control clients independently.
// Legacy terminals and Mosh keep ctx.terminals and their established lifecycle.
import { join } from 'node:path';
import express from 'express';
import { ControlPool } from '../../lib/terminal/control-pool.js';
import { ControlGateway } from '../../lib/terminal/control-gateway.js';
import { WindowStreamGateway } from '../../lib/terminal/window-gateway.js';
import { canUseLocalWindowStream, LocalWindowStream } from '../../lib/terminal/local-window-stream.js';
import { WorkbenchService } from '../../lib/terminal/control-service.js';
import { StageViewStore, applySplitToStageView, resolveEffectiveStageMode } from '../../lib/terminal/stage-view-store.js';
import { AppError, ErrorCode, handle } from '../../lib/servers/errors.js';
import { requireSameOrigin } from '../../lib/api/same-origin.js';

export const name = 'control-terminal';
export const inject = ['launch', 'http', 'tmux', 'workspace', 'node'];

export function apply(ctx, config = {}) {
  const pool = new ControlPool({
    tmux: ctx.tmux,
    workspace: ctx.workspace,
    getOwnedClientPids: () => [],
    summaryStorePath: ctx.launch?.configDir ? join(ctx.launch.configDir, 'pane-summaries.json') : null,
  });
  const service = new WorkbenchService({ pool, tmux: ctx.tmux, workspace: ctx.workspace, configDir: ctx.launch.configDir });
  const stageViewStore = new StageViewStore(join(ctx.launch.configDir, 'stage-views.json'));
  stageViewStore.load().catch(() => {});
  if (typeof ctx.tmux?.getServerInstance === 'function') {
    ctx.tmux.getServerInstance()
      .then((instanceId) => (instanceId ? stageViewStore.setServerInstance(instanceId) : null))
      .catch(() => {});
  }
  if (typeof ctx.on === 'function') {
    ctx.on('status/tmux-instance', (instanceId) => {
      if (instanceId) stageViewStore.setServerInstance(instanceId).catch(() => {});
    });
    ctx.on('status/tmux-restarted', (info) => {
      if (info?.nextInstance) stageViewStore.setServerInstance(info.nextInstance).catch(() => {});
    });
    ctx.on('workspace/pane-created', ({ windowId } = {}) => {
      if (windowId) pool.reconcileWindow?.(windowId)?.catch?.(() => {});
    });
    ctx.on('workspace/window-closed', ({ windowId } = {}) => {
      if (windowId) stageViewStore.forgetWindow(windowId).catch(() => {});
    });
    ctx.on('workspace/session-closed', ({ windowIds } = {}) => {
      if (Array.isArray(windowIds) && windowIds.length) {
        stageViewStore.forgetSessionWindows(windowIds).catch(() => {});
      }
    });
    ctx.on('session-protection/restored', ({ instanceId, mappings } = {}) => {
      if (instanceId && Array.isArray(mappings) && mappings.length) {
        stageViewStore.migrateRestoredWindows(instanceId, mappings).catch(() => {});
      }
    });
  }
  const gateway = new ControlGateway({ pool });
  const windowGateway = new WindowStreamGateway({ pool });
  const localStreams = new Set();
  ctx.http.websocket('/ws/pane-stream/*', ({ ws, url }) => gateway.handle(ws, url.pathname, url.searchParams));
  ctx.http.websocket('/ws/window-stream/*', ({ ws, req, url }) => {
    const handle = socket => windowGateway.handle(socket, url.pathname, url.searchParams);
    if (config.localIpc === false || !canUseLocalWindowStream(req, url, ctx.launch.nodeOnly, ctx.node.isNodeToken)) return handle(ws);
    const stream = new LocalWindowStream(ws);
    localStreams.add(stream);
    stream.once('close', () => localStreams.delete(stream));
    return stream.offer(handle);
  });
  const router = express.Router();
  router.use(requireSameOrigin);
  router.get('/capability', handle(() => service.capability()));
  router.get('/window-capability', handle(() => pool.windowStreamCapability()));
  router.get('/stage-views', handle(async (req) => {
    await stageViewStore.load();
    const ws = typeof ctx.workspace?.getWorkspace === 'function'
      ? await ctx.workspace.getWorkspace().catch(() => null)
      : null;
    const instanceId = (typeof ws?.instanceId === 'string' && ws.instanceId)
      ? ws.instanceId
      : (typeof ctx.tmux?.getServerInstance === 'function'
        ? await ctx.tmux.getServerInstance().catch(() => null)
        : null);
    if (instanceId) await stageViewStore.setServerInstance(instanceId);
    if (ws && ws.complete === true && typeof ws.instanceId === 'string' && ws.instanceId) {
      const live = new Set();
      const metaById = new Map();
      for (const session of ws.sessions || []) {
        for (const win of session.windows || []) {
          if (!win || typeof win.id !== 'string') continue;
          live.add(win.id);
          metaById.set(win.id, {
            sessionName: session.name || '',
            windowIndex: win.index ?? null,
            windowName: win.name || '',
          });
        }
      }
      await stageViewStore.sweepLiveWindows(ws.instanceId, live, metaById);
    }
    const windowId = typeof req.query?.windowId === 'string' ? req.query.windowId : null;
    return stageViewStore.getSnapshot({ windowId });
  }));
  const handleStageViewWrite = handle(async (req) => {
    const windowId = req.params.windowId;
    if (!/^@\d+$/.test(String(windowId || ''))) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'invalid_window_id');
    }
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    if (body.windowMeta !== undefined && (!body.windowMeta || typeof body.windowMeta !== 'object' || Array.isArray(body.windowMeta))) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'invalid_window_meta');
    }
    const bodyAnchor = body.anchor && typeof body.anchor === 'object' && !Array.isArray(body.anchor) ? body.anchor : {};
    const nestedMeta = body.windowMeta && typeof body.windowMeta === 'object' ? body.windowMeta : null;
    const nestedAnchor = nestedMeta?.anchor && typeof nestedMeta.anchor === 'object' && !Array.isArray(nestedMeta.anchor)
      ? nestedMeta.anchor
      : {};

    let sessionName = typeof body.sessionName === 'string'
      ? body.sessionName
      : (typeof bodyAnchor.sessionName === 'string'
        ? bodyAnchor.sessionName
        : (typeof nestedAnchor.sessionName === 'string' ? nestedAnchor.sessionName : undefined));
    let windowIndex = body.windowIndex !== undefined
      ? body.windowIndex
      : (bodyAnchor.windowIndex !== undefined ? bodyAnchor.windowIndex : nestedAnchor.windowIndex);
    let windowName = typeof body.windowName === 'string'
      ? body.windowName
      : (typeof bodyAnchor.windowName === 'string'
        ? bodyAnchor.windowName
        : (typeof nestedAnchor.windowName === 'string' ? nestedAnchor.windowName : undefined));
    let instanceId = typeof body.instanceId === 'string' ? body.instanceId : undefined;

    if ((sessionName === undefined || instanceId === undefined) && typeof ctx.workspace?.getWorkspace === 'function') {
      const ws = await ctx.workspace.getWorkspace().catch(() => null);
      if (instanceId === undefined && typeof ws?.instanceId === 'string' && ws.instanceId) {
        instanceId = ws.instanceId;
      }
      if (sessionName === undefined && Array.isArray(ws?.sessions)) {
        for (const session of ws.sessions) {
          const win = (session.windows || []).find((w) => w.id === windowId);
          if (win) {
            sessionName = session.name || '';
            if (windowIndex === undefined) windowIndex = win.index ?? null;
            if (windowName === undefined) windowName = win.name || '';
            break;
          }
        }
      }
    }

    const commonMeta = { instanceId, sessionName, windowIndex, windowName };
    const hasTopLevelMeta = body.category !== undefined || body.tags !== undefined || body.pinned !== undefined;
    const metaPatch = nestedMeta || (hasTopLevelMeta ? {
      ...(body.category !== undefined ? { category: body.category } : {}),
      ...(body.tags !== undefined ? { tags: body.tags } : {}),
      ...(body.pinned !== undefined ? { pinned: body.pinned } : {}),
      ...(body.anchor !== undefined ? { anchor: body.anchor } : {}),
    } : null);

    const hasStageObj = Boolean(body.stageView && typeof body.stageView === 'object' && !Array.isArray(body.stageView));
    if (body.stageView !== undefined && body.stageView !== null && !hasStageObj) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'invalid_stage_view');
    }
    if (hasStageObj || body.mode !== undefined) {
      const payload = hasStageObj ? body.stageView : body;
      return stageViewStore.setWindowStageView(windowId, payload, {
        ...commonMeta,
        ...(metaPatch ? { windowMeta: metaPatch } : {}),
      });
    }
    if (metaPatch) {
      return stageViewStore.setWindowMeta(windowId, metaPatch, commonMeta);
    }
    return stageViewStore.setWindowStageView(windowId, body, commonMeta);
  });
  router.put('/stage-views/:windowId', handleStageViewWrite);
  router.patch('/stage-views/:windowId', handleStageViewWrite);
  router.delete('/stage-views/:windowId', handle(async (req) => {
    const rawScope = req.query?.scope;
    const scope = rawScope === 'view' || rawScope === 'meta' ? rawScope : 'all';
    return stageViewStore.deleteWindowStageView(req.params.windowId, { scope });
  }));
  router.post('/split', handle(async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const direction = body.direction === 'vertical' || body.direction === 'v' ? 'vertical' : 'horizontal';
    const standalone = body.standalone === true;
    const requestedPaneId = typeof body.paneId === 'string' && body.paneId.trim() ? body.paneId.trim() : null;
    const requestedWindowId = typeof body.windowId === 'string' && body.windowId.trim() ? body.windowId.trim() : null;
    const cwd = typeof body.cwd === 'string' && body.cwd.trim() ? body.cwd.trim() : null;
    const command = (typeof body.command === 'string' && body.command.trim()) || (Array.isArray(body.command) && body.command.length > 0)
      ? body.command
      : null;
    const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim() : null;

    const ws = await ctx.workspace.getWorkspace();
    let targetSession = null;
    let targetWindow = null;
    let targetPane = null;
    for (const session of ws?.sessions || []) {
      for (const win of session.windows || []) {
        if (requestedPaneId) {
          const hit = (win.panes || []).find((p) => p.id === requestedPaneId);
          if (hit) {
            targetSession = session;
            targetWindow = win;
            targetPane = hit;
            break;
          }
        } else if (requestedWindowId && win.id === requestedWindowId) {
          targetSession = session;
          targetWindow = win;
          targetPane = (win.panes || []).find((p) => p.active) || win.panes?.[0] || null;
          break;
        } else if (!requestedWindowId && !targetWindow && win.active) {
          targetSession = session;
          targetWindow = win;
          targetPane = (win.panes || []).find((p) => p.active) || win.panes?.[0] || null;
        }
      }
      if (targetWindow && (requestedPaneId || requestedWindowId)) break;
    }
    if (!targetWindow) {
      for (const session of ws?.sessions || []) {
        const win = (session.windows || [])[0];
        if (win) {
          targetSession = session;
          targetWindow = win;
          targetPane = (win.panes || []).find((p) => p.active) || win.panes?.[0] || null;
          break;
        }
      }
    }
    if (!targetWindow || !targetPane) {
      throw new AppError(
        requestedPaneId ? ErrorCode.PANE_NOT_FOUND : ErrorCode.WINDOW_NOT_FOUND,
        requestedPaneId ? `Pane ${requestedPaneId} not found` : 'Target window not found',
      );
    }

    await stageViewStore.load().catch(() => {});
    const persistedView = stageViewStore.getSnapshot({ windowId: targetWindow.id })?.windows?.[targetWindow.id] || null;
    const liveView = typeof pool.getWindowViewSnapshot === 'function' ? pool.getWindowViewSnapshot(targetWindow.id) : null;
    const owner = liveView?.owner || null;
    const effectiveMode = resolveEffectiveStageMode(owner, persistedView);
    const isSpatialFocus = effectiveMode === 'cockpit';

    const splitOpts = {
      paneId: targetPane.id,
      direction,
      mode: standalone ? 'standalone' : 'split',
      ...(standalone ? { keepStage: true } : {}),
      ...(cwd ? { cwd } : {}),
      ...(command ? { command } : {}),
      ...(label ? { label } : {}),
    };
    const created = await ctx.workspace.splitPane(targetWindow.id, splitOpts);
    const createdPaneId = created?.id;
    let groupId = null;
    let updatedStageView = null;

    if (isSpatialFocus && !standalone && createdPaneId) {
      const targetOnStage = !targetPane.parked
        && (!owner?.visiblePaneIds?.length || owner.visiblePaneIds.includes(targetPane.id));
      const applied = applySplitToStageView(persistedView, {
        mode: effectiveMode,
        targetPaneId: targetPane.id,
        newPaneId: createdPaneId,
        direction,
        targetOnStage,
        activeStageGroup: owner?.stageGroup || persistedView?.stageGroup || null,
      });
      groupId = applied.groupId;
      const saved = await stageViewStore.setWindowStageView(targetWindow.id, applied.stageView, {
        instanceId: ws?.instanceId || undefined,
        sessionName: targetSession?.name || '',
        windowIndex: targetWindow.index ?? null,
        windowName: targetWindow.name || '',
      }).catch(() => null);
      updatedStageView = saved?.window || applied.stageView;
      ctx.emit?.('status/event', {
        type: 'stage-view-updated',
        windowId: targetWindow.id,
        instanceId: ws?.instanceId || null,
        stageView: updatedStageView,
        createdPaneId,
        targetPaneId: targetPane.id,
        focusPaneId: targetOnStage ? createdPaneId : null,
      });
    }

    res.status(201);
    return {
      paneId: createdPaneId,
      windowId: targetWindow.id,
      targetPaneId: targetPane.id,
      direction,
      mode: effectiveMode,
      placement: standalone ? 'standalone' : (isSpatialFocus ? 'join-group' : 'split'),
      parked: Boolean(created?.parked),
      ...(groupId ? { groupId } : {}),
      ...(updatedStageView ? { stageGroup: updatedStageView.stageGroup || null } : {}),
    };
  }));
  router.post('/windows', handle(async (req, res) => { const window = await service.createWindow(req.body); res.status(201); return window; }));
  router.get('/panes', handle(() => service.listPanes()));
  router.get('/panes/:paneId/history', handle(req => service.history({
    paneId: req.params.paneId, instanceId: req.query.instanceId, sessionId: req.query.sessionId, windowId: req.query.windowId,
  }, { before: req.query.before === undefined ? undefined : Number(req.query.before), limit: req.query.limit === undefined ? 500 : Number(req.query.limit) })));
  router.post('/panes', handle(async (req, res) => { const pane = await service.createPane(req.body); res.status(201); return pane; }));
  router.delete('/panes/:paneId', handle(async (req, res) => {
    await service.terminate({ paneId: req.params.paneId, instanceId: req.query.instanceId, sessionId: req.query.sessionId, windowId: req.query.windowId });
    res.status(204).end();
  }));
  ctx.http.mount('/api/workbench', router);
  ctx.effect(() => ctx.node.setCapability('controlTerminal', () => pool.capability()), 'control-terminal.capability');
  ctx.effect(() => ctx.node.setCapability('windowStream', () => pool.windowStreamCapability()), 'control-terminal.window-capability');
  ctx.effect(() => ctx.node.setCapability('richPane', () => pool.richPaneCapability()), 'control-terminal.rich-pane-capability');
  ctx.effect(() => ctx.node.setCapability('stageViews', () => ({ available: true, version: 1 })), 'control-terminal.stage-views-capability');
  ctx.inject(['agentEvents'], (innerCtx) => {
    const AUTH_NOTIFY_DEBOUNCE_MS = 1_500;
    const pendingAuthTimers = new Map();
    const pendingInterruptTimers = new Map();
    const clearPendingAuth = (paneId) => {
      if (!paneId) return;
      const timer = pendingAuthTimers.get(paneId);
      if (timer) {
        clearTimeout(timer);
        pendingAuthTimers.delete(paneId);
      }
    };
    const clearPendingInterrupt = (paneId) => {
      if (!paneId) return;
      const timer = pendingInterruptTimers.get(paneId);
      if (timer) {
        clearTimeout(timer);
        pendingInterruptTimers.delete(paneId);
      }
    };
    innerCtx.effect(() => {
      const disposeProgramStatus = pool.onProgramStatus((ev) => {
        if (!ev || (ev.source !== 'osc7501' && ev.source !== 'osc133' && ev.source !== 'bel')) return;
        const isTransientAuth = ev.source === 'osc7501'
          && ev.state === 'waiting_attention'
          && ev.blockKind === 'auth';
        if (!isTransientAuth) {
          clearPendingAuth(ev.paneId);
        }
        clearPendingInterrupt(ev.paneId);
        const res = innerCtx.agentEvents.ingest(ev, {
          notify: ev.source === 'osc7501' && !isTransientAuth,
          recordDedupe: !isTransientAuth,
        });
        if (res?.event && !res.duplicate && !res.yielded && !res.ignored) {
          innerCtx.emit('status/agent-state', res.event);
          if (isTransientAuth && ev.paneId && !pendingAuthTimers.has(ev.paneId)) {
            const paneId = ev.paneId;
            const timer = setTimeout(() => {
              pendingAuthTimers.delete(paneId);
              const current = innerCtx.agentEvents.getPaneState(paneId);
              if (
                current
                && current.status === 'permission'
                && current.blockKind === 'auth'
                && current.origin === 'terminal'
              ) {
                const confirmed = innerCtx.agentEvents.ingest(ev, { notify: true });
                if (confirmed?.event && !confirmed.duplicate && !confirmed.yielded && !confirmed.ignored) {
                  innerCtx.emit('status/agent-state', confirmed.event);
                }
              }
            }, AUTH_NOTIFY_DEBOUNCE_MS);
            timer.unref?.();
            pendingAuthTimers.set(paneId, timer);
          }
        }
      });
      const disposePaneInput = pool.onPaneInput?.(({ paneId, data }) => {
        if (!paneId || !innerCtx.agentEvents.handleTerminalInput) return;
        const res = innerCtx.agentEvents.handleTerminalInput(paneId, data);
        if (res?.changed && res.event) {
          clearPendingAuth(paneId);
          clearPendingInterrupt(paneId);
          innerCtx.emit('status/agent-state', res.event);
          return;
        }
        if (res?.interruptArmed && innerCtx.agentEvents.confirmPendingInterrupt) {
          clearPendingInterrupt(paneId);
          const settleMs = Number(res.settleMs) > 0 ? Number(res.settleMs) : 500;
          const baselineUpdatedAt = res.baselineUpdatedAt;
          const timer = setTimeout(() => {
            pendingInterruptTimers.delete(paneId);
            const settled = innerCtx.agentEvents.confirmPendingInterrupt(paneId, baselineUpdatedAt);
            if (settled?.changed && settled.event) {
              innerCtx.emit('status/agent-state', settled.event);
            }
          }, settleMs);
          timer.unref?.();
          pendingInterruptTimers.set(paneId, timer);
        }
      });
      return () => {
        for (const timer of pendingAuthTimers.values()) clearTimeout(timer);
        pendingAuthTimers.clear();
        for (const timer of pendingInterruptTimers.values()) clearTimeout(timer);
        pendingInterruptTimers.clear();
        disposePaneInput?.();
        disposeProgramStatus?.();
      };
    }, 'control-terminal.program-status');
  });
  ctx.effect(() => () => {
    for (const stream of localStreams) stream.close(1001, 'Terminal service stopped');
    service.dispose();
    pool.dispose();
  }, 'control-terminal.sessions');
  ctx.provide('controlTerminals', Object.freeze({ pool, gateway, windowGateway, service, stageViewStore }));
}
