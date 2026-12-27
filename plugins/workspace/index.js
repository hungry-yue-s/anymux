// `ctx.workspace`: this machine's session/window/pane tree (lib/workspace).
//
// The single thing the workspace API, the terminal gateway and the panel
// plugins talk to. Every mutation bumps a revision; the change goes out as
// the `status/workspace-changed` event so open pages refetch instead of
// polling. Reads are single-flight and invalidated by mutations.

import { WorkspaceService } from '../../lib/workspace/service.js';
import { createWorkspaceRouter } from '../../lib/api/workspace.js';

export const name = 'workspace';

export const inject = ['http', 'tmux'];

export function apply(ctx) {
  const service = new WorkspaceService({
    tmux: ctx.tmux,
    onChange: (revision, meta) => {
      ctx.emit('status/workspace-changed', revision);
      if (meta?.paneLabelChanged) ctx.emit('workspace/pane-label-changed');
      if (meta?.richPaneChanged) ctx.emit('workspace/rich-pane-changed');
      if (meta?.createdPaneId && meta?.createdWindowId) {
        ctx.emit('workspace/pane-created', {
          windowId: meta.createdWindowId,
          paneId: meta.createdPaneId,
          parked: Boolean(meta.createdParked),
        });
      }
      if (meta?.closedWindowId) ctx.emit('workspace/window-closed', { windowId: meta.closedWindowId });
      if (meta?.closedSessionId) {
        ctx.emit('workspace/session-closed', { sessionId: meta.closedSessionId, windowIds: meta.closedWindowIds || [] });
      }
    },
  });
  ctx.http.mount('/api/workspace', createWorkspaceRouter({ workspaceService: service }));
  ctx.provide('workspace', service);
}
