import { Router } from 'express';
import { handle } from '../servers/errors.js';
import { requireSameOrigin } from './same-origin.js';

// The tmux.conf fragment is managed per machine from the session page now
// (/api/session-protection), so it is reachable on remote servers too.
export function createManagedResourcesRouter(resources) {
  const router = Router();
  router.use(requireSameOrigin);
  router.get('/', handle(() => resources.status()));
  router.post('/tmux/build', handle(async (_req, res) => { res.status(202); return resources.buildTmux(); }));
  router.post('/tmux/rollback', handle(() => resources.rollbackTmux()));
  router.post('/skills/:name/:target/install', handle((req) => resources.changeSkill(req.params.name, req.params.target, true)));
  router.post('/skills/:name/:target/uninstall', handle((req) => resources.changeSkill(req.params.name, req.params.target, false)));
  // The agent-docs rule in each agent's global instructions (CLAUDE.md / AGENTS.md).
  router.post('/instructions/:target/install', handle((req) => resources.changeInstructions(req.params.target, true)));
  router.post('/instructions/:target/uninstall', handle((req) => resources.changeInstructions(req.params.target, false)));
  // Managed lifecycle Agent Hooks (auto-install setting + per-agent install/uninstall).
  router.post('/hooks/settings', handle((req) => resources.setAgentHookSettings(req.body || {})));
  router.post('/hooks/:target/install', handle((req) => resources.changeAgentHooks(req.params.target, true)));
  router.post('/hooks/:target/uninstall', handle((req) => resources.changeAgentHooks(req.params.target, false)));
  // Desktop shell in-place line-editor integration (zsh / fish 4.x).
  router.post('/line-editor/:shell/install', handle((req) => resources.changeLineEditor(req.params.shell, true)));
  router.post('/line-editor/:shell/uninstall', handle((req) => resources.changeLineEditor(req.params.shell, false)));
  return router;
}
