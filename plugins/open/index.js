// `anymux open <path>` from a pane (/api/open, lib/api/open.js): the open pages
// show that file, announced over the status socket (status/event).

import { createOpenRouter } from '../../lib/api/open.js';
import { resolvePreviewSource } from '../../lib/preview-source.js';
import { applySplitToStageView } from '../../lib/terminal/stage-view-store.js';

export const name = 'open';

export const inject = ['http', 'fileAccess', 'workspace', 'tmux'];

export function apply(ctx) {
  let dockStore = null;
  let controlTerminals = null;
  ctx.inject(['dock'], (innerCtx) => {
    dockStore = innerCtx.dock;
    innerCtx.effect(() => () => {
      if (dockStore === innerCtx.dock) dockStore = null;
    }, 'open.dock');
  });
  ctx.inject(['controlTerminals'], (innerCtx) => {
    controlTerminals = innerCtx.controlTerminals;
    innerCtx.effect(() => () => {
      if (controlTerminals === innerCtx.controlTerminals) controlTerminals = null;
    }, 'open.controlTerminals');
  });

  const recordDockArrival = async (arrival) => {
    if (!dockStore || !arrival?.windowId || !arrival?.instanceId) return null;
    let windowMeta = {};
    const ws = await ctx.workspace.getWorkspace().catch(() => null);
    for (const session of ws?.sessions || []) {
      const win = (session.windows || []).find((w) => w.id === arrival.windowId);
      if (win) {
        windowMeta = {
          sessionId: session.id || '',
          sessionName: session.name || '',
          windowIndex: win.index ?? null,
          windowName: win.name || '',
        };
        break;
      }
    }
    return dockStore.recordFileArrival({ ...windowMeta, ...arrival });
  };

  const openInPane = async ({
    kind = 'doc',
    payload = '',
    paneId = null,
    windowId = null,
    direction = 'horizontal',
    standalone = false,
    label = '',
    source = null,
  } = {}) => {
    const ws = await ctx.workspace.getWorkspace();
    let targetSession = null;
    let targetWindow = null;
    let targetPane = null;
    const wantedWindowId = windowId || source?.windowId || null;
    const wantedPaneId = paneId || source?.paneId || null;
    for (const session of ws?.sessions || []) {
      for (const win of session.windows || []) {
        if (wantedPaneId) {
          const hit = (win.panes || []).find((p) => p.id === wantedPaneId);
          if (hit) {
            targetSession = session;
            targetWindow = win;
            targetPane = hit;
            break;
          }
        } else if (wantedWindowId && win.id === wantedWindowId) {
          targetSession = session;
          targetWindow = win;
          targetPane = (win.panes || []).find((p) => p.active) || win.panes?.[0] || null;
          break;
        }
      }
      if (targetWindow) break;
    }
    if (!targetWindow || !targetPane) {
      throw Object.assign(new Error('Target window or pane not found'), { status: 404 });
    }
    const created = await ctx.workspace.splitPane(targetWindow.id, {
      paneId: targetPane.id,
      direction,
      kind,
      payload,
      mode: standalone ? 'standalone' : 'split',
      ...(standalone ? { keepStage: true } : {}),
      ...(label ? { label } : {}),
    });
    const createdPaneId = created?.id;
    let groupId = null;
    if (controlTerminals?.stageViewStore && createdPaneId) {
      const { stageViewStore, pool } = controlTerminals;
      await stageViewStore.load().catch(() => {});
      const persistedView = stageViewStore.getSnapshot({ windowId: targetWindow.id })?.windows?.[targetWindow.id] || null;
      const liveView = typeof pool?.getWindowViewSnapshot === 'function' ? pool.getWindowViewSnapshot(targetWindow.id) : null;
      const owner = liveView?.owner || null;
      const effectiveMode = (owner?.stageMode && ['tile', 'cockpit', 'deck', 'ribbon', 'workplane', 'mobile'].includes(owner.stageMode))
        ? owner.stageMode
        : (owner?.viewportMode === 'tile'
          ? 'tile'
          : (owner?.viewportMode === 'mobile' || owner?.device === 'mobile' ? 'mobile' : (persistedView?.mode || 'tile')));
      if ((effectiveMode === 'cockpit' || effectiveMode === 'deck') && !standalone) {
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
        ctx.emit('status/event', {
          type: 'stage-view-updated',
          windowId: targetWindow.id,
          instanceId: ws?.instanceId || null,
          stageView: saved?.window || applied.stageView,
          createdPaneId,
          targetPaneId: targetPane.id,
          focusPaneId: targetOnStage ? createdPaneId : null,
        });
      }
    }
    return {
      paneId: createdPaneId,
      windowId: targetWindow.id,
      targetPaneId: targetPane.id,
      kind,
      payload,
      direction,
      parked: Boolean(created?.parked),
      ...(groupId ? { groupId } : {}),
    };
  };

  ctx.http.mount('/api/open', createOpenRouter({
    pathGuard: ctx.fileAccess.pathGuard,
    broadcast: (event) => ctx.emit('status/event', event),
    resolveSource: (source) => resolvePreviewSource(ctx, source),
    recordDockArrival,
    openInPane,
  }));
}
