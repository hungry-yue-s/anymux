// Worker lifecycle orchestration, worktree spawning, multi-open spatial pull-in/collapse, and pane waiters.

import { AppError, ErrorCode } from '../servers/errors.js';
import { canonicalAgentType, exactAgentResumeCommand } from '../session-protection/catalog.js';
import { tmuxLiteral, validatePaneId } from '../tmux.js';
import { createWorktree } from '../worktrees/service.js';
import { normalizeAddress } from './mailbox/router.js';

const MODEL_RE = /^[A-Za-z0-9._:/-]{1,128}$/;
const ALLOWED_PLACE_MODES = new Set(['background', 'split-right', 'split-bottom', 'window']);
const ALLOWED_WORKTREE_MODES = new Set(['current', 'new-child']);
const ALLOWED_APPROVE_KEYS = new Set(['y', 'n', 'yes', 'no', '1', '2', '3', '4', 'Enter', 'Escape']);
const ALLOWED_CHECKPOINT_STATUSES = new Set(['in-progress', 'done', 'blocked', 'needs-review', 'failed']);

const ACTIVE_WAIT_STATES = new Set(['working', 'agent_running', 'starting', 'monitoring', 'permission', 'waiting_attention']);
const EXIT_WAIT_STATES = new Set(['session_ended', 'process_exited']);

const AGENT_CLI_MAP = Object.freeze({
  codex: 'codex',
  claude: 'claude',
  antigravity: 'agy',
  gemini: 'gemini',
  opencode: 'opencode',
  qoder: 'qodercli',
  cursor: 'cursor-agent',
  aider: 'aider',
});

const MODEL_FLAG_AGENTS = new Set(['codex', 'claude', 'antigravity', 'gemini']);

function shellSingleQuote(value) {
  return `'${String(value ?? '').replace(/'/g, `'\\''`)}'`;
}

function teamWindowName(runId, parentPaneId, dispatchId) {
  const token = String(runId || (parentPaneId ? parentPaneId.replace('%', 'p') : '') || dispatchId || 'workers')
    .replace(/[:\x00-\x1f\x7f\s]+/g, '-')
    .slice(0, 20);
  return `team-${token || 'workers'}`;
}

export function buildAgentLaunchCommand({
  agentType = 'codex',
  model = '',
  command = '',
  env = {},
} = {}) {
  const rawType = String(agentType || 'codex').trim().toLowerCase();
  const cleanModel = typeof model === 'string' ? model.trim() : '';
  if (cleanModel && !MODEL_RE.test(cleanModel)) {
    throw new AppError(ErrorCode.VALIDATION_ERROR, `Invalid model identifier: ${cleanModel}`);
  }

  const cleanCustomCommand = typeof command === 'string' ? command.trim() : '';
  if (cleanCustomCommand && /[\x00-\x1f\x7f]/.test(cleanCustomCommand)) {
    throw new AppError(ErrorCode.VALIDATION_ERROR, 'Custom launch command cannot contain control characters');
  }

  let execCmd = '';
  let canonical = null;
  if (cleanCustomCommand) {
    execCmd = cleanCustomCommand;
  } else if (rawType === 'shell' || rawType === 'bash' || rawType === 'zsh') {
    execCmd = '';
  } else {
    canonical = canonicalAgentType(rawType);
    const bin = AGENT_CLI_MAP[canonical] || (/^[A-Za-z0-9._+-]{1,64}$/.test(rawType) ? rawType : '');
    if (!bin) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `Unsupported agent type: ${agentType}`);
    }
    const args = [bin];
    if (cleanModel && MODEL_FLAG_AGENTS.has(canonical)) {
      args.push('--model', cleanModel);
    }
    execCmd = args.join(' ');
  }

  const envPairs = [];
  for (const [k, v] of Object.entries(env || {})) {
    if (!/^[A-Z0-9_]+$/.test(k) || v === undefined || v === null || v === '') continue;
    envPairs.push(`${k}=${shellSingleQuote(v)}`);
  }

  if (!execCmd) {
    return envPairs.length ? `export ${envPairs.join(' ')}` : '';
  }
  return envPairs.length ? `${envPairs.join(' ')} ${execCmd}` : execCmd;
}

function buildWorkerBrief({ dispatchId, coordinatorAddr, workerName, prompt, specFile }) {
  const lines = [
    `[Anymux Dispatch ${dispatchId} | Worker: ${workerName}${coordinatorAddr ? ` | Coordinator: ${coordinatorAddr}` : ''}]`,
  ];
  if (prompt && String(prompt).trim()) {
    lines.push('', String(prompt).trim());
  }
  if (specFile && String(specFile).trim()) {
    lines.push('', `Spec file: ${String(specFile).trim()}`);
  }
  if (coordinatorAddr) {
    lines.push(
      '',
      `[Report when done: anymux mail send --to ${coordinatorAddr} --type worker_done --body "<summary>"]`,
      `[Progress checkpoint: anymux workspace checkpoint --status <in-progress|done|blocked> --comment "<short summary>"]`,
    );
  }
  return lines.join('\n');
}

function findPaneInTree(tree, paneId) {
  for (const session of tree?.sessions || []) {
    for (const win of session.windows || []) {
      for (const pane of win.panes || []) {
        if (pane.id === paneId) {
          return { session, window: win, pane };
        }
      }
    }
  }
  return null;
}

export class WorkerOrchestrator {
  constructor({
    service,
    tmux = null,
    workspace = null,
    getPaneStatuses = () => ({}),
    getPaneState = () => null,
    worktreeCreator = createWorktree,
    notifier = null,
    pointerDelivery = null,
    awakeLease = null,
    configDir = null,
    onEvent = () => {},
    now = Date.now,
  } = {}) {
    if (!service) throw new Error('WorkerOrchestrator requires OrchestrationService');
    this.service = service;
    this.tmux = tmux;
    this.workspace = workspace;
    this.getPaneStatuses = getPaneStatuses;
    this.getPaneState = getPaneState;
    this.worktreeCreator = worktreeCreator;
    this.notifier = notifier;
    this.pointerDelivery = pointerDelivery;
    this.awakeLease = awakeLease;
    this.configDir = configDir;
    this.onEvent = onEvent;
    this.now = now;

    this._paneWaiters = new Map(); // paneId -> Set<(ev) => void>
    this._resumeSessions = new Map(); // dispatchId -> { agentType, sessionId }
    this._attentionNotifiedByDispatch = new Map(); // dispatchId -> { state, reason, at }
  }

  _emit(ev) {
    try {
      this.onEvent(ev);
    } catch { /* listener error should not break orchestration */ }
  }

  async _getTree() {
    if (!this.workspace?.getWorkspace) return null;
    try {
      return await this.workspace.getWorkspace();
    } catch {
      return null;
    }
  }

  async _resolveParentContext(parentPaneId) {
    if (!parentPaneId) return { sessionId: null, windowId: null, cwd: '' };
    if (!validatePaneId(parentPaneId)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `Invalid parent pane id: ${parentPaneId}`);
    }
    const tree = await this._getTree();
    const located = findPaneInTree(tree, parentPaneId);
    if (located) {
      return {
        sessionId: located.session?.id || null,
        windowId: located.window?.id || null,
        cwd: located.pane?.cwd || '',
      };
    }
    if (typeof this.tmux.getPaneAddress === 'function') {
      try {
        const addr = await this.tmux.getPaneAddress(parentPaneId);
        let cwd = '';
        if (typeof this.tmux.run === 'function') {
          cwd = String(await this.tmux.run(['display-message', '-p', '-t', parentPaneId, '#{pane_current_path}']).catch(() => '')).trim();
        }
        return {
          sessionId: addr?.sessionId || null,
          windowId: addr?.windowId || null,
          cwd,
        };
      } catch { /* fall through */ }
    }
    return { sessionId: null, windowId: null, cwd: '' };
  }

  async _spawnWorkerPane({ placeMode, parentPaneId, parentCtx, runId, workerName, cwd }) {
    if (!this.tmux) {
      const err = new AppError(ErrorCode.WORKSPACE_UNAVAILABLE || 'SERVICE_UNAVAILABLE', 'tmux service unavailable');
      err.status = 503;
      throw err;
    }
    const cleanCwd = cwd ? tmuxLiteral(cwd) : '';
    const cwdArgs = cleanCwd ? ['-c', cleanCwd] : [];

    if (placeMode === 'split-right' || placeMode === 'split-bottom') {
      if (!parentPaneId) {
        throw new AppError(ErrorCode.VALIDATION_ERROR, `placeMode="${placeMode}" requires parentPaneId`);
      }
      const flag = placeMode === 'split-right' ? '-h' : '-v';
      const out = await this.tmux.run(['split-window', '-d', flag, '-t', parentPaneId, ...cwdArgs, '-P', '-F', '#{pane_id}']);
      const paneId = String(out || '').trim();
      if (!validatePaneId(paneId)) {
        throw new AppError(ErrorCode.INTERNAL_ERROR, `Failed to split worker pane (${paneId || 'empty'})`);
      }
      return { paneId, originWindowId: parentCtx.windowId || '' };
    }

    if (placeMode === 'window') {
      const winName = String(workerName || 'worker').replace(/[:\x00-\x1f\x7f]+/g, '-').slice(0, 24) || 'worker';
      const args = ['new-window', '-d', '-P', '-F', '#{window_id}|#{pane_id}', '-n', winName];
      if (parentCtx.sessionId) args.push('-t', `${parentCtx.sessionId}:`);
      args.push(...cwdArgs);
      const out = String(await this.tmux.run(args)).trim();
      const [windowId, paneId] = out.split('|');
      if (!validatePaneId(paneId)) {
        throw new AppError(ErrorCode.INTERNAL_ERROR, `Failed to create worker window (${out})`);
      }
      return { paneId, originWindowId: windowId || '' };
    }

    // Default placeMode === 'background': group workers in a dedicated `team-<group>` window
    const groupWinName = teamWindowName(runId, parentPaneId, workerName);
    const tree = await this._getTree();
    let existingWin = null;
    for (const session of tree?.sessions || []) {
      if (parentCtx.sessionId && session.id !== parentCtx.sessionId) continue;
      for (const win of session.windows || []) {
        if (win.name === groupWinName && Array.isArray(win.panes) && win.panes.length > 0) {
          existingWin = win;
          break;
        }
      }
      if (existingWin) break;
    }

    if (existingWin) {
      const targetPane = existingWin.panes[existingWin.panes.length - 1];
      const out = await this.tmux.run(['split-window', '-d', '-v', '-t', targetPane.id, ...cwdArgs, '-P', '-F', '#{pane_id}']);
      const paneId = String(out || '').trim();
      if (!validatePaneId(paneId)) {
        throw new AppError(ErrorCode.INTERNAL_ERROR, `Failed to split background team window (${paneId || 'empty'})`);
      }
      return { paneId, originWindowId: existingWin.id };
    }

    const args = ['new-window', '-d', '-P', '-F', '#{window_id}|#{pane_id}', '-n', groupWinName];
    if (parentCtx.sessionId) args.push('-t', `${parentCtx.sessionId}:`);
    args.push(...cwdArgs);
    const out = String(await this.tmux.run(args)).trim();
    const [windowId, paneId] = out.split('|');
    if (!validatePaneId(paneId)) {
      throw new AppError(ErrorCode.INTERNAL_ERROR, `Failed to create background team window (${out})`);
    }
    return { paneId, originWindowId: windowId || '' };
  }

  async startWorker({
    parentPaneId = '',
    runId = '',
    taskId = '',
    name = '',
    agentType = 'codex',
    model = '',
    command = '',
    prompt = '',
    specFile = '',
    placeMode = 'background',
    worktreeMode = 'current',
    repoPath = '',
    branch = null,
    baseRef = null,
    keepOpen = false,
    serverId = 'local',
  } = {}) {
    const cleanPlace = String(placeMode || 'background').trim();
    if (!ALLOWED_PLACE_MODES.has(cleanPlace)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `Invalid placeMode "${cleanPlace}"`);
    }
    const cleanWtMode = String(worktreeMode || 'current').trim();
    if (!ALLOWED_WORKTREE_MODES.has(cleanWtMode)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `Invalid worktreeMode "${cleanWtMode}"`);
    }

    const parentCtx = await this._resolveParentContext(parentPaneId);
    const workerName = String(name || `${agentType || 'worker'}-${Math.random().toString(36).slice(2, 6)}`).trim();

    let worktree = null;
    let worktreePath = '';
    let workerCwd = repoPath || parentCtx.cwd || '';

    if (cleanWtMode === 'new-child') {
      const targetRepo = repoPath || parentCtx.cwd;
      if (!targetRepo) {
        throw new AppError(ErrorCode.VALIDATION_ERROR, 'worktreeMode="new-child" requires repoPath or parent pane cwd');
      }
      const canonical = canonicalAgentType(agentType);
      worktree = await this.worktreeCreator({
        repoPath: targetRepo,
        branch: branch || null,
        name: workerName,
        baseRef: baseRef || null,
        autoName: !branch,
        configDir: this.configDir,
        agentTypes: canonical ? [canonical] : ['codex'],
        workspace: this.workspace,
      });
      worktreePath = worktree.path;
      workerCwd = worktree.path;
    }

    const { paneId, originWindowId } = await this._spawnWorkerPane({
      placeMode: cleanPlace,
      parentPaneId,
      parentCtx,
      runId,
      workerName,
      cwd: workerCwd,
    });

    if (typeof this.tmux.setPaneLabel === 'function') {
      await this.tmux.setPaneLabel(paneId, workerName.slice(0, 32)).catch(() => {});
    }

    let dispatch = this.service.createDispatch({
      runId,
      taskId,
      name: workerName,
      parentPaneId,
      paneId,
      originWindowId,
      serverId,
      worktreePath,
      agentType,
      model,
      placeMode: cleanPlace,
      keepOpen: Boolean(keepOpen),
      state: 'starting',
    });

    const launchCmd = buildAgentLaunchCommand({
      agentType,
      model,
      command,
      env: {
        ANYMUX_DISPATCH_ID: dispatch.id,
        ANYMUX_RUN_ID: runId || '',
        ANYMUX_PARENT_PANE: parentPaneId || '',
        ANYMUX_WORKER_NAME: workerName,
      },
    });
    if (launchCmd && typeof this.tmux.sendKeys === 'function') {
      await this.tmux.sendKeys(paneId, launchCmd);
    }

    let initialMessage = null;
    if ((prompt && String(prompt).trim()) || (specFile && String(specFile).trim())) {
      const coordinatorAddr = parentPaneId ? normalizeAddress(parentPaneId) : (runId ? `run:${runId}` : `dispatch:${dispatch.id}`);
      const brief = buildWorkerBrief({
        dispatchId: dispatch.id,
        coordinatorAddr,
        workerName,
        prompt,
        specFile,
      });
      initialMessage = this.service.mailbox.sendMessage({
        fromAddr: coordinatorAddr,
        toAddr: normalizeAddress(paneId),
        type: 'dispatch',
        priority: 'high',
        subject: `Task: ${workerName}`,
        body: brief,
        runId: runId || '',
      });
      this.notifier?.notifyMessageArrived(initialMessage.to_addr, initialMessage.type, {
        replyTo: initialMessage.reply_to,
      });
    }

    dispatch = this.service.updateDispatch(dispatch.id, { state: 'running' });
    this.awakeLease?.acquire(`dispatch:${dispatch.id}`);
    this.workspace?.invalidate?.();
    this._emit({ type: 'team-updated', action: 'started', dispatch });

    return { dispatch, worktree, initialMessage };
  }

  _requireDispatch(dispatchId) {
    const dispatch = this.service.getDispatch(dispatchId);
    if (!dispatch) {
      throw new AppError(ErrorCode.NOT_FOUND, `Worker dispatch ${dispatchId} not found`);
    }
    return dispatch;
  }

  async joinWorker(dispatchId, { targetPaneId = null, direction = 'right', size = null } = {}) {
    const cleanDir = String(direction || 'right').trim().toLowerCase();
    if (cleanDir !== 'right' && cleanDir !== 'bottom') {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `Join direction must be "right" or "bottom" (got "${direction}")`);
    }
    const dispatch = this._requireDispatch(dispatchId);
    const workerPaneId = dispatch.pane_id;
    const anchorPaneId = targetPaneId || dispatch.parent_pane_id;
    if (!validatePaneId(workerPaneId)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `Worker ${dispatch.id} has no valid paneId`);
    }
    if (!validatePaneId(anchorPaneId)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'Target anchor paneId (--pane) is required to join');
    }

    const desiredPlaceMode = cleanDir === 'bottom' ? 'split-bottom' : 'split-right';
    const tree = await this._getTree();
    const anchorLoc = findPaneInTree(tree, anchorPaneId);
    const workerLoc = findPaneInTree(tree, workerPaneId);
    const anchorWindow = anchorLoc?.window || null;

    if (workerLoc && anchorWindow && workerLoc.window?.id === anchorWindow.id) {
      if (dispatch.place_mode === desiredPlaceMode) {
        return { dispatch, direction: cleanDir };
      }
      // Move out briefly before re-joining onto the requested edge so tmux never rejects same-window joins.
      await this.tmux.breakPane(workerPaneId);
    }

    const anchorWindowPanes = anchorWindow?.panes || [];
    const paneMap = new Map(anchorWindowPanes.map((p) => [p.id, p]));
    const activeSiblings = this.service.listDispatches({ parentPaneId: anchorPaneId, includeSettled: false });
    const sameSidePanes = activeSiblings
      .filter((d) => d.id !== dispatch.id && d.place_mode === desiredPlaceMode && paneMap.has(d.pane_id))
      .map((d) => paneMap.get(d.pane_id));

    if (cleanDir === 'right') {
      if (sameSidePanes.length === 0) {
        await this.tmux.joinPane(workerPaneId, anchorPaneId, {
          direction: 'horizontal',
          detached: true,
          size: size || '42%',
        });
      } else {
        sameSidePanes.sort((a, b) => (b.geometry?.y ?? 0) - (a.geometry?.y ?? 0));
        await this.tmux.joinPane(workerPaneId, sameSidePanes[0].id, {
          direction: 'vertical',
          detached: true,
          ...(size ? { size } : {}),
        });
      }
    } else if (sameSidePanes.length === 0) {
      await this.tmux.joinPane(workerPaneId, anchorPaneId, {
        direction: 'vertical',
        detached: true,
        size: size || '36%',
      });
    } else {
      sameSidePanes.sort((a, b) => (b.geometry?.x ?? 0) - (a.geometry?.x ?? 0));
      await this.tmux.joinPane(workerPaneId, sameSidePanes[0].id, {
        direction: 'horizontal',
        detached: true,
        ...(size ? { size } : {}),
      });
    }

    const updated = this.service.updateDispatch(dispatch.id, { placeMode: desiredPlaceMode });
    this.workspace?.invalidate?.();
    this._emit({ type: 'team-updated', action: 'joined', direction: cleanDir, dispatch: updated });
    return { dispatch: updated, direction: cleanDir };
  }

  async breakWorker(dispatchId) {
    const dispatch = this._requireDispatch(dispatchId);
    const workerPaneId = dispatch.pane_id;
    if (!validatePaneId(workerPaneId)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `Worker ${dispatch.id} has no valid paneId`);
    }

    const tree = await this._getTree();
    const workerLoc = findPaneInTree(tree, workerPaneId);
    const parentLoc = dispatch.parent_pane_id ? findPaneInTree(tree, dispatch.parent_pane_id) : null;
    const parentWindowId = parentLoc?.window?.id || null;

    let originWindowId = dispatch.origin_window_id || '';
    const alreadyDetached = workerLoc && parentWindowId && workerLoc.window?.id !== parentWindowId;

    if (!alreadyDetached) {
      const targetTeamName = teamWindowName(dispatch.run_id, dispatch.parent_pane_id, dispatch.name);
      let destWindow = null;
      for (const session of tree?.sessions || []) {
        for (const win of session.windows || []) {
          if (win.id === parentWindowId) continue;
          const hasOtherPane = (win.panes || []).some((p) => p.id !== workerPaneId);
          if (!hasOtherPane) continue;
          if ((originWindowId && win.id === originWindowId) || win.name === targetTeamName) {
            destWindow = win;
            break;
          }
        }
        if (destWindow) break;
      }

      if (destWindow) {
        const anchor = destWindow.panes.find((p) => p.id !== workerPaneId);
        await this.tmux.joinPane(workerPaneId, anchor.id, { direction: 'vertical', detached: true });
        originWindowId = destWindow.id;
      } else {
        const broken = await this.tmux.breakPane(workerPaneId);
        originWindowId = broken.windowId || originWindowId;
        if (originWindowId && typeof this.tmux.renameWindowById === 'function') {
          await this.tmux.renameWindowById(originWindowId, targetTeamName).catch(() => {});
        }
      }
    }

    const updated = this.service.updateDispatch(dispatch.id, {
      placeMode: 'background',
      ...(originWindowId ? { originWindowId } : {}),
    });
    this.workspace?.invalidate?.();
    this._emit({ type: 'team-updated', action: 'collapsed', dispatch: updated });
    return { dispatch: updated };
  }

  async approveWorker(dispatchId, { allow = true, key = null } = {}) {
    const dispatch = this._requireDispatch(dispatchId);
    if (!validatePaneId(dispatch.pane_id)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `Worker ${dispatch.id} has no valid paneId`);
    }
    const chosenKey = key !== null && key !== undefined && key !== ''
      ? String(key).trim()
      : (allow ? 'y' : 'n');
    if (!ALLOWED_APPROVE_KEYS.has(chosenKey)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `Unsupported approval key "${chosenKey}"`);
    }

    if (chosenKey === 'Enter' || chosenKey === 'Escape') {
      await this.tmux.run(['send-keys', '-t', dispatch.pane_id, chosenKey]);
    } else if (typeof this.tmux.sendKeys === 'function') {
      await this.tmux.sendKeys(dispatch.pane_id, chosenKey);
    } else {
      await this.tmux.run(['send-keys', '-t', dispatch.pane_id, chosenKey, 'Enter']);
    }

    const updated = this.service.updateDispatch(dispatch.id, { unreadAttention: false });
    this._emit({
      type: 'team-updated',
      action: allow ? 'approved' : 'denied',
      dispatch: updated,
    });
    return { dispatch: updated, allowed: Boolean(allow), key: chosenKey };
  }

  async readWorker(dispatchId, { lines = 80 } = {}) {
    const dispatch = this._requireDispatch(dispatchId);
    if (!validatePaneId(dispatch.pane_id)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `Worker ${dispatch.id} has no valid paneId`);
    }
    const raw = await this.tmux.capturePane(dispatch.pane_id);
    const maxLines = Math.max(1, Math.min(500, Number(lines) || 80));
    const sliced = String(raw || '').split('\n').slice(-maxLines).join('\n');
    return { dispatchId: dispatch.id, paneId: dispatch.pane_id, content: sliced };
  }

  async stopWorker(dispatchId, { killPane = true } = {}) {
    const dispatch = this._requireDispatch(dispatchId);
    if (validatePaneId(dispatch.pane_id)) {
      if (killPane && typeof this.tmux.killPane === 'function') {
        await this.tmux.killPane(dispatch.pane_id).catch(() => {});
      } else if (typeof this.tmux.run === 'function') {
        await this.tmux.run(['send-keys', '-t', dispatch.pane_id, 'C-c']).catch(() => {});
      }
      this.pointerDelivery?.retirePane(dispatch.pane_id);
    }

    const updated = this.service.updateDispatch(dispatch.id, {
      state: 'stopped',
      settledAt: this.now(),
      unreadAttention: false,
    });
    this.awakeLease?.release(`dispatch:${dispatch.id}`);
    this.workspace?.invalidate?.();
    this._emit({ type: 'team-updated', action: 'stopped', dispatch: updated });
    return { dispatch: updated };
  }

  updateCheckpoint({
    paneId = '',
    dispatchId = '',
    status = '',
    comment = '',
    unreadAttention = undefined,
  } = {}) {
    let target = null;
    if (dispatchId) {
      target = this._requireDispatch(dispatchId);
    } else if (paneId) {
      const list = this.service.listDispatches({ includeSettled: false });
      target = list.find((d) => d.pane_id === paneId) || null;
    }
    if (!target) {
      throw new AppError(ErrorCode.NOT_FOUND, 'No active worker dispatch found for checkpoint');
    }

    const patch = {};
    if (status !== undefined && status !== '') {
      const cleanStatus = String(status).trim();
      if (!ALLOWED_CHECKPOINT_STATUSES.has(cleanStatus)) {
        throw new AppError(ErrorCode.VALIDATION_ERROR, `Invalid checkpoint status "${status}"`);
      }
      patch.checkpointStatus = cleanStatus;
      if (cleanStatus === 'done') {
        patch.state = 'done';
      } else if (cleanStatus === 'blocked') {
        patch.state = 'attention';
        if (unreadAttention === undefined) patch.unreadAttention = true;
      }
    }
    if (comment !== undefined && comment !== null && String(comment).length > 0) {
      patch.checkpointText = String(comment).slice(0, 500);
    }
    if (unreadAttention !== undefined) {
      patch.unreadAttention = Boolean(unreadAttention);
    }

    const updated = this.service.updateDispatch(target.id, patch);
    this._emit({ type: 'team-updated', action: 'checkpoint', dispatch: updated });
    return { dispatch: updated };
  }

  _currentPaneState(paneId) {
    const direct = this.getPaneState?.(paneId);
    if (direct) return direct;
    const all = this.getPaneStatuses?.();
    return all?.[paneId] || null;
  }

  async _checkWaitCondition(paneId, target) {
    const stateObj = this._currentPaneState(paneId);
    const rawState = String(stateObj?.state || stateObj?.status || '').toLowerCase();

    if (target === 'exit') {
      if (EXIT_WAIT_STATES.has(rawState)) {
        return { matched: true, state: stateObj };
      }
      const tree = await this._getTree();
      if (tree && !findPaneInTree(tree, paneId)) {
        return { matched: true, state: stateObj || { state: 'process_exited' } };
      }
      return { matched: false, state: stateObj };
    }

    // target === 'idle'
    if (EXIT_WAIT_STATES.has(rawState)) {
      return { matched: true, state: stateObj };
    }
    if (stateObj && !ACTIVE_WAIT_STATES.has(rawState)) {
      return { matched: true, state: stateObj };
    }
    return { matched: false, state: stateObj };
  }

  async waitForPane({ paneId, target = 'idle', timeoutMs = 30_000, pollIntervalMs = 200 } = {}) {
    if (!validatePaneId(paneId)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `Invalid paneId: ${paneId}`);
    }
    const cleanTarget = String(target || 'idle').trim().toLowerCase();
    if (cleanTarget !== 'idle' && cleanTarget !== 'exit') {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `Wait target must be "idle" or "exit" (got "${target}")`);
    }
    const boundedTimeout = Math.max(100, Math.min(300_000, Number(timeoutMs) || 30_000));
    const pollMs = Math.max(25, Math.min(2000, Number(pollIntervalMs) || 200));

    const immediate = await this._checkWaitCondition(paneId, cleanTarget);
    if (immediate.matched) {
      return { paneId, target: cleanTarget, matched: true, timedOut: false, state: immediate.state };
    }

    return new Promise((resolve) => {
      let finished = false;
      let timer = null;
      let poller = null;

      const finish = (matched, timedOut, state) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        clearInterval(poller);
        const set = this._paneWaiters.get(paneId);
        if (set) {
          set.delete(onState);
          if (set.size === 0) this._paneWaiters.delete(paneId);
        }
        resolve({ paneId, target: cleanTarget, matched, timedOut, state });
      };

      const checkNow = async () => {
        const res = await this._checkWaitCondition(paneId, cleanTarget);
        if (res.matched) finish(true, false, res.state);
      };

      const onState = () => {
        void checkNow();
      };

      let set = this._paneWaiters.get(paneId);
      if (!set) {
        set = new Set();
        this._paneWaiters.set(paneId, set);
      }
      set.add(onState);

      poller = setInterval(() => { void checkNow(); }, pollMs);
      poller.unref?.();

      timer = setTimeout(() => {
        finish(false, true, this._currentPaneState(paneId));
      }, boundedTimeout);
      timer.unref?.();
    });
  }

  async sleepWorker(dispatchId) {
    const dispatch = this._requireDispatch(dispatchId);
    const paneId = dispatch.pane_id;
    let agentType = canonicalAgentType(dispatch.agent_type) || dispatch.agent_type || '';
    let sessionId = '';
    if (validatePaneId(paneId) && typeof this.tmux.run === 'function') {
      const metaOut = await this.tmux.run([
        'display-message', '-p', '-t', paneId, '#{@anymux_agent_type}|#{@anymux_agent_session}',
      ]).catch(() => '');
      const parts = String(metaOut || '').trim().split('|');
      if (parts[0]) agentType = parts[0].trim();
      if (parts[1]) sessionId = parts[1].trim();
      this._resumeSessions.set(dispatch.id, { agentType, sessionId });
      await this.tmux.run(['send-keys', '-t', paneId, 'C-c']).catch(() => {});
      this.pointerDelivery?.retirePane(paneId);
    }

    const updated = this.service.updateDispatch(dispatch.id, { state: 'sleeping' });
    this.awakeLease?.release(`dispatch:${dispatch.id}`);
    this._emit({ type: 'team-updated', action: 'sleeping', dispatch: updated });
    return { dispatch: updated, sessionId };
  }

  async resumeWorker(dispatchId, { sessionId = null } = {}) {
    const dispatch = this._requireDispatch(dispatchId);
    let paneId = dispatch.pane_id;
    let originWindowId = dispatch.origin_window_id;

    const tree = await this._getTree();
    const paneMissing = !validatePaneId(paneId) || (tree && !findPaneInTree(tree, paneId));
    if (paneMissing) {
      const parentCtx = await this._resolveParentContext(dispatch.parent_pane_id);
      const spawned = await this._spawnWorkerPane({
        placeMode: 'background',
        parentPaneId: dispatch.parent_pane_id,
        parentCtx,
        runId: dispatch.run_id,
        workerName: dispatch.name,
        cwd: dispatch.worktree_path || parentCtx.cwd,
      });
      paneId = spawned.paneId;
      originWindowId = spawned.originWindowId || originWindowId;
      if (typeof this.tmux.setPaneLabel === 'function') {
        await this.tmux.setPaneLabel(paneId, (dispatch.name || dispatch.id).slice(0, 32)).catch(() => {});
      }
    }

    const cached = this._resumeSessions.get(dispatch.id);
    const savedSid = (sessionId && String(sessionId).trim()) || cached?.sessionId || '';
    const canonical = canonicalAgentType(dispatch.agent_type || cached?.agentType || 'codex');
    const rawResume = exactAgentResumeCommand(
      { type: canonical, sessionId: savedSid },
      { allowFallback: true },
    );
    const launchCmd = buildAgentLaunchCommand({
      agentType: dispatch.agent_type || 'codex',
      model: dispatch.model || '',
      command: rawResume || '',
      env: {
        ANYMUX_DISPATCH_ID: dispatch.id,
        ANYMUX_RUN_ID: dispatch.run_id || '',
        ANYMUX_PARENT_PANE: dispatch.parent_pane_id || '',
        ANYMUX_WORKER_NAME: dispatch.name || dispatch.id,
      },
    });
    if (launchCmd && typeof this.tmux.sendKeys === 'function') {
      await this.tmux.sendKeys(paneId, launchCmd);
    }

    const updated = this.service.updateDispatch(dispatch.id, {
      paneId,
      originWindowId,
      state: 'running',
      settledAt: null,
    });
    this.awakeLease?.acquire(`dispatch:${dispatch.id}`);
    this.workspace?.invalidate?.();
    this._emit({ type: 'team-updated', action: 'resumed', dispatch: updated });
    return { dispatch: updated, resumeCommand: launchCmd };
  }

  observePaneState(paneId, ev) {
    if (!paneId) return;
    const rawState = String(ev?.state || ev?.status || '').toLowerCase();
    if (rawState === 'working' || rawState === 'agent_running') {
      this.awakeLease?.acquire(`pane:${paneId}`);
    } else if (
      rawState === 'idle' ||
      rawState === 'done' ||
      rawState === 'agent_stopped' ||
      rawState === 'session_ended' ||
      rawState === 'process_exited'
    ) {
      this.awakeLease?.release(`pane:${paneId}`);
    }

    const dispatch = this.service?.findActiveDispatchByPane?.(paneId) || null;
    if (dispatch) {
      if (rawState === 'waiting_attention' || rawState === 'permission' || rawState === 'failed') {
        const reason = String(ev?.reason || ev?.lastMessage || '').trim();
        const nowMs = this.now();
        const prev = this._attentionNotifiedByDispatch.get(dispatch.id);
        const duplicate = Boolean(
          prev
          && prev.state === rawState
          && (nowMs - prev.at) < 60_000
          && (!reason || prev.reason === reason),
        );
        if (!duplicate) {
          this._attentionNotifiedByDispatch.set(dispatch.id, { state: rawState, reason, at: nowMs });
          const isFail = rawState === 'failed';
          const updated = this.service.updateDispatch(dispatch.id, {
            unreadAttention: true,
            ...(reason ? { checkpointText: reason.slice(0, 240) } : {}),
            ...(isFail ? { checkpointStatus: 'failed' } : {}),
          });
          this._emit({ type: 'team-updated', action: 'attention', dispatch: updated });

          if (
            dispatch.parent_pane_id
            && validatePaneId(dispatch.parent_pane_id)
            && dispatch.parent_pane_id !== paneId
            && this.service?.mailbox?.sendMessage
          ) {
            const workerLabel = dispatch.name || dispatch.id;
            const subject = isFail
              ? `Worker ${workerLabel} failed${reason ? `: ${reason.slice(0, 80)}` : ''}`
              : `Worker ${workerLabel} needs confirmation${reason ? `: ${reason.slice(0, 80)}` : ''}`;
            const bodyLines = [
              isFail
                ? `Worker "${workerLabel}" (${paneId}) reported a failure.`
                : `Worker "${workerLabel}" (${paneId}) is waiting for user confirmation/input.`,
            ];
            if (reason) bodyLines.push(`Details: ${reason}`);
            bodyLines.push(`Inspect or respond via: anymux worker read --dispatch ${dispatch.id} | anymux worker approve --dispatch ${dispatch.id}`);

            const msg = this.service.mailbox.sendMessage({
              fromAddr: normalizeAddress(paneId),
              toAddr: normalizeAddress(dispatch.parent_pane_id),
              type: isFail ? 'worker_failed' : 'attention',
              priority: 'high',
              subject,
              body: bodyLines.join('\n'),
              payload: {
                dispatchId: dispatch.id,
                workerName: dispatch.name || '',
                paneId,
                state: rawState,
                reason,
              },
              runId: dispatch.run_id || '',
            });
            this.notifier?.notifyMessageArrived?.(msg.to_addr, msg.type, { replyTo: msg.reply_to });
          }
        }
      } else if (
        (rawState === 'working' || rawState === 'agent_running' || rawState === 'done' || rawState === 'agent_stopped' || rawState === 'idle')
        && !ev?.asyncAttention
      ) {
        this._attentionNotifiedByDispatch.delete(dispatch.id);
        if (dispatch.unread_attention) {
          const updated = this.service.updateDispatch(dispatch.id, { unreadAttention: false });
          this._emit({ type: 'team-updated', action: 'updated', dispatch: updated });
        }
      }
    }

    const listeners = this._paneWaiters.get(paneId);
    if (listeners) {
      for (const fn of [...listeners]) {
        try { fn(ev); } catch { /* ignore waiter errors */ }
      }
    }
  }
}
