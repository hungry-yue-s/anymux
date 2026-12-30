import { randomUUID } from 'node:crypto';
import { normalizeAgentType } from '../../agent-status.js';
import { formatPointerLine } from './format.js';
import { extractLocalPaneId, normalizeAddress, resolvePaneIdForAddress } from './router.js';
import {
  POINTER_STAGE_ENTER_ATTEMPTED,
  POINTER_STAGE_RESERVED,
  POINTER_STAGE_WRITE_ATTEMPTED,
} from './store.js';
import { classifyPaneScreenForDelivery, verifyAndResubmit } from './submit-verify.js';

const DEFAULT_ENTER_DELAY_MS = 500;
const DEFAULT_LAUNCH_PROBE_INTERVAL_MS = 400;
const DEFAULT_LAUNCH_PROBE_SLOW_INTERVAL_MS = 1500;
const DEFAULT_UNKNOWN_LAUNCH_READY_DELAY_MS = 4000;
const DEFAULT_KNOWN_PROMPT_FALLBACK_MS = 20_000;
const KNOWN_READY_SCREEN_AGENTS = new Set(['antigravity', 'codex', 'dsh']);
const BLOCKED_PANE_STATES = new Set([
  'starting',
  'initializing',
  'waiting_attention',
  'permission',
  'working',
  'agent_running',
  'monitoring',
  'session_ended',
  'process_exited',
]);

function resolveDurationMs(explicitMs, fallbackMs, minMs = 1) {
  if (Number.isFinite(explicitMs) && explicitMs >= minMs) return explicitMs;
  return fallbackMs;
}

function resolveEnterDelayMs(explicitMs) {
  if (Number.isFinite(explicitMs) && explicitMs >= 1) return explicitMs;
  const fromEnv = Number(process.env.ANYMUX_MAIL_POINTER_ENTER_DELAY_MS);
  if (Number.isFinite(fromEnv) && fromEnv >= 1 && fromEnv <= 60_000) return fromEnv;
  return DEFAULT_ENTER_DELAY_MS;
}

function mergeTypeSets(a, b) {
  if (a === null || b === null) return null;
  if (!a && !b) return null;
  const out = new Set();
  if (a) for (const v of a) out.add(v);
  if (b) for (const v of b) out.add(v);
  return out;
}

export class MailboxPointerDelivery {
  constructor({
    store,
    getPaneState = () => null,
    getWaiters = () => undefined,
    writePointer = async () => {},
    sendEnter = async () => {},
    capturePane = async () => '',
    inspectPaneScreen = null,
    cliCommand = 'anymux',
    enterDelayMs = undefined,
    verifyDelayMs = undefined,
    launchProbeIntervalMs = undefined,
    launchProbeSlowIntervalMs = undefined,
    unknownLaunchReadyDelayMs = undefined,
    knownPromptFallbackMs = undefined,
    now = Date.now,
    onHeldNotice = () => {},
  } = {}) {
    if (!store) throw new Error('MailboxPointerDelivery requires store');
    this.store = store;
    this.getPaneState = getPaneState;
    this.getWaiters = getWaiters;
    this.writePointer = writePointer;
    this.sendEnter = sendEnter;
    this.capturePane = capturePane;
    this.inspectPaneScreen = typeof inspectPaneScreen === 'function' ? inspectPaneScreen : null;
    this.cliCommand = cliCommand;
    this.enterDelayMs = resolveEnterDelayMs(enterDelayMs);
    this.verifyDelayMs = Number.isFinite(verifyDelayMs) && verifyDelayMs >= 0 ? verifyDelayMs : Math.min(450, this.enterDelayMs);
    this.launchProbeIntervalMs = resolveDurationMs(launchProbeIntervalMs, DEFAULT_LAUNCH_PROBE_INTERVAL_MS);
    this.launchProbeSlowIntervalMs = resolveDurationMs(launchProbeSlowIntervalMs, DEFAULT_LAUNCH_PROBE_SLOW_INTERVAL_MS);
    this.unknownLaunchReadyDelayMs = resolveDurationMs(unknownLaunchReadyDelayMs, DEFAULT_UNKNOWN_LAUNCH_READY_DELAY_MS, 0);
    this.knownPromptFallbackMs = resolveDurationMs(knownPromptFallbackMs, DEFAULT_KNOWN_PROMPT_FALLBACK_MS, 0);
    this.now = typeof now === 'function' ? now : Date.now;
    this.onHeldNotice = onHeldNotice;

    this._flightsByPane = new Map();
    this._watermarkByMailbox = new Map();
    this._parkedByMailbox = new Map(); // mailboxAddr -> ReadonlySet<string> | null
    this._parkedByPane = new Map(); // paneId -> Set<mailboxAddr>
    this._launchingByPane = new Map(); // paneId -> { agentType, launchedAt, lastScreen, stableHits }
    this._probeTimersByPane = new Map(); // paneId -> Timeout
    this._probingPanes = new Set();
    this._disposed = false;
  }

  _clearProbeTimer(paneId) {
    const timer = this._probeTimersByPane.get(paneId);
    if (timer != null) {
      clearTimeout(timer);
      this._probeTimersByPane.delete(paneId);
    }
  }

  _resolveAgentType(paneId) {
    const launchAgent = this._launchingByPane.get(paneId)?.agentType;
    if (launchAgent) return launchAgent;
    const info = this.getPaneState(paneId);
    const raw = info?.agentType || info?.appKind || info?.source || '';
    return normalizeAgentType(raw) || String(raw || '').trim().toLowerCase();
  }

  _isPaneStateBlocked(paneId) {
    if (!paneId) return false;
    const info = this.getPaneState(paneId);
    if (!info) return false;
    const rawState = String(info.state || '').toLowerCase();
    const rawStatus = String(info.status || '').toLowerCase();
    return BLOCKED_PANE_STATES.has(rawState) || BLOCKED_PANE_STATES.has(rawStatus);
  }

  markPaneLaunching(paneId, { agentType = '' } = {}) {
    if (this._disposed || !paneId) return;
    const normAgent = normalizeAgentType(agentType) || String(agentType || '').trim().toLowerCase();
    const activeFlight = this._flightsByPane.get(paneId);
    if (activeFlight) {
      activeFlight.retired = true;
      this._clearFlightTimers(activeFlight);
      this._flightsByPane.delete(paneId);
      this._clearWatermark(activeFlight.mailboxAddr, activeFlight.newestSeq, paneId);
      try {
        this.store.releasePointerReservation(activeFlight.ids, {
          paneId,
          incarnation: activeFlight.incarnation,
          allowedStages: [POINTER_STAGE_RESERVED, POINTER_STAGE_WRITE_ATTEMPTED],
        });
      } catch { /* db may already be closed */ }
    }
    this._clearProbeTimer(paneId);
    this._launchingByPane.set(paneId, {
      agentType: normAgent,
      launchedAt: this.now(),
      lastScreen: '',
      stableHits: 0,
    });
    if ((this._parkedByPane.get(paneId)?.size || 0) > 0 && this.inspectPaneScreen) {
      this._schedulePaneProbe(paneId);
    }
  }

  _schedulePaneProbe(paneId, delayMs = null) {
    if (this._disposed || !paneId || !this.inspectPaneScreen) return;
    if (!(this._parkedByPane.get(paneId)?.size > 0)) return;
    if (this._flightsByPane.has(paneId)) return;
    if (this._probeTimersByPane.has(paneId) || this._probingPanes.has(paneId)) return;

    let effectiveDelay = delayMs;
    if (!Number.isFinite(effectiveDelay) || effectiveDelay < 0) {
      const entry = this._launchingByPane.get(paneId);
      if (entry) {
        const elapsed = Math.max(0, this.now() - entry.launchedAt);
        effectiveDelay = elapsed > 10_000 ? this.launchProbeSlowIntervalMs : this.launchProbeIntervalMs;
      } else {
        effectiveDelay = this.launchProbeSlowIntervalMs;
      }
    }

    const timer = setTimeout(() => {
      this._probeTimersByPane.delete(paneId);
      void this._probeParkedPane(paneId).catch(() => {});
    }, effectiveDelay);
    timer.unref?.();
    this._probeTimersByPane.set(paneId, timer);
  }

  async _probeParkedPane(paneId) {
    if (this._disposed || !paneId || !this.inspectPaneScreen) return;
    if (!(this._parkedByPane.get(paneId)?.size > 0)) return;
    if (this._flightsByPane.has(paneId)) return;
    if (this._probingPanes.has(paneId)) return;

    this._probingPanes.add(paneId);
    let shouldReschedule = false;
    try {
      let screen = '';
      try {
        screen = await this.inspectPaneScreen(paneId);
      } catch {
        screen = '';
      }
      if (this._disposed || !(this._parkedByPane.get(paneId)?.size > 0)) return;
      if (this._flightsByPane.has(paneId)) return;

      const launchEntry = this._launchingByPane.get(paneId) || null;
      const agentType = launchEntry?.agentType || this._resolveAgentType(paneId);
      const screenState = classifyPaneScreenForDelivery(screen, agentType);
      const infoBlocked = this._isPaneStateBlocked(paneId);

      if (launchEntry) {
        const elapsed = Math.max(0, this.now() - launchEntry.launchedAt);
        if (screenState.kind === 'ready' && !infoBlocked) {
          this._launchingByPane.delete(paneId);
          this._drainParkedForPane(paneId);
          return;
        }

        if (
          infoBlocked
          || screenState.kind === 'blocked_startup'
          || screenState.kind === 'blocked_active'
          || screenState.kind === 'booting'
          || screenState.kind === 'empty'
        ) {
          launchEntry.lastScreen = String(screen || '').trim();
          launchEntry.stableHits = 0;
          shouldReschedule = true;
          return;
        }

        const normalizedScreen = String(screen || '').trim();
        if (normalizedScreen && normalizedScreen === launchEntry.lastScreen) {
          launchEntry.stableHits += 1;
        } else {
          launchEntry.lastScreen = normalizedScreen;
          launchEntry.stableHits = 0;
        }

        const isKnown = KNOWN_READY_SCREEN_AGENTS.has(agentType);
        const fallbackReady = isKnown
          ? (elapsed >= this.knownPromptFallbackMs && launchEntry.stableHits >= 2)
          : (elapsed >= this.unknownLaunchReadyDelayMs && launchEntry.stableHits >= 1);

        if (fallbackReady && !infoBlocked) {
          this._launchingByPane.delete(paneId);
          this._drainParkedForPane(paneId);
          return;
        }

        shouldReschedule = true;
        return;
      }

      const blockedByScreen = (
        screenState.kind === 'blocked_startup'
        || screenState.kind === 'blocked_active'
        || screenState.kind === 'booting'
      );
      if (!blockedByScreen && this.isPaneReadyForDelivery(paneId)) {
        this._drainParkedForPane(paneId);
        return;
      }

      shouldReschedule = true;
    } finally {
      this._probingPanes.delete(paneId);
      if (shouldReschedule && !this._disposed && (this._parkedByPane.get(paneId)?.size > 0) && !this._flightsByPane.has(paneId)) {
        this._schedulePaneProbe(paneId);
      }
    }
  }

  isPaneReadyForDelivery(paneId) {
    if (!paneId) return false;
    if (this._launchingByPane.has(paneId)) return false;
    if (this._isPaneStateBlocked(paneId)) {
      return false;
    }
    return true;
  }

  resolvePaneId(mailboxAddr) {
    return extractLocalPaneId(mailboxAddr) || resolvePaneIdForAddress(mailboxAddr, this.store.db);
  }

  _park(mailboxAddr, reservedTypes, paneId = null) {
    const clean = normalizeAddress(mailboxAddr);
    const nextTypes = reservedTypes && reservedTypes.size ? new Set(reservedTypes) : null;
    if (!this._parkedByMailbox.has(clean)) {
      this._parkedByMailbox.set(clean, nextTypes);
    } else {
      this._parkedByMailbox.set(clean, mergeTypeSets(this._parkedByMailbox.get(clean), nextTypes));
    }
    const resolvedPane = paneId || this.resolvePaneId(clean);
    if (resolvedPane) {
      let set = this._parkedByPane.get(resolvedPane);
      if (!set) {
        set = new Set();
        this._parkedByPane.set(resolvedPane, set);
      }
      set.add(clean);
    }
  }

  _hasUnfilteredWaiter(waiters) {
    if (!waiters) return false;
    for (const w of waiters) {
      if (!w.types || w.types.length === 0) return true;
    }
    return false;
  }

  _collectExcludedTypes(waiters, reservedTypes) {
    const set = new Set(reservedTypes || []);
    if (waiters) {
      for (const w of waiters) {
        for (const t of w.types || []) set.add(t);
      }
    }
    return [...set];
  }

  _clearFlightTimers(flight) {
    if (flight?.enterTimer != null) {
      clearTimeout(flight.enterTimer);
      flight.enterTimer = null;
    }
    if (typeof flight?.resolveEnterWait === 'function') {
      const done = flight.resolveEnterWait;
      flight.resolveEnterWait = null;
      done();
    }
  }

  _clearWatermark(mailboxAddr, seq, paneId) {
    const cur = this._watermarkByMailbox.get(mailboxAddr);
    if (cur && cur.paneId === paneId && cur.sequence === seq) {
      this._watermarkByMailbox.delete(mailboxAddr);
      return true;
    }
    return false;
  }

  _settleFlight(paneId, flight) {
    if (this._flightsByPane.get(paneId) !== flight) return;
    this._clearFlightTimers(flight);
    this._flightsByPane.delete(paneId);
  }

  async deliverForAddress(mailboxAddr, reservedTypes = null) {
    if (this._disposed) return false;
    const cleanAddr = normalizeAddress(mailboxAddr);
    const paneId = this.resolvePaneId(cleanAddr);
    if (!paneId) return false;

    if (!this.isPaneReadyForDelivery(paneId)) {
      this._park(cleanAddr, reservedTypes, paneId);
      if (this._launchingByPane.has(paneId)) {
        this._schedulePaneProbe(paneId);
      }
      return false;
    }

    const activeFlight = this._flightsByPane.get(paneId);
    if (activeFlight) {
      if (activeFlight.deferredUntilIdle && typeof activeFlight.submitEnter === 'function') {
        const submitFn = activeFlight.submitEnter;
        activeFlight.deferredUntilIdle = false;
        activeFlight.submitEnter = null;
        this._park(cleanAddr, reservedTypes, paneId);
        void submitFn();
        return true;
      }
      this._park(cleanAddr, reservedTypes, paneId);
      return false;
    }

    const waiters = this.getWaiters(cleanAddr);
    if (this._hasUnfilteredWaiter(waiters)) {
      return false;
    }

    const excludeTypes = this._collectExcludedTypes(waiters, reservedTypes);
    let batch = this.store.getUndeliveredUnreadMessages(cleanAddr, { excludeTypes });
    if (!batch.length) {
      // Check if an orphan pending pointer needs recovery
      const pending = this.store.getPendingPointerMessages(cleanAddr);
      if (!pending.length) return false;
      this.store.releasePendingForPane(paneId);
      batch = this.store.getUndeliveredUnreadMessages(cleanAddr, { excludeTypes });
      if (!batch.length) return false;
    }

    const newestSeq = batch[batch.length - 1].sequence;
    const existingMark = this._watermarkByMailbox.get(cleanAddr);
    if (existingMark && existingMark.active && newestSeq <= existingMark.sequence) {
      this._park(cleanAddr, reservedTypes, paneId);
      return false;
    }

    if (this.inspectPaneScreen) {
      let preScreen = '';
      try {
        preScreen = await this.inspectPaneScreen(paneId);
      } catch {
        preScreen = '';
      }
      if (this._disposed) return false;
      if (!this.isPaneReadyForDelivery(paneId) || this._flightsByPane.has(paneId)) {
        this._park(cleanAddr, reservedTypes, paneId);
        if (this._launchingByPane.has(paneId)) {
          this._schedulePaneProbe(paneId);
        }
        return false;
      }
      const preState = classifyPaneScreenForDelivery(preScreen, this._resolveAgentType(paneId));
      if (
        preState.kind === 'blocked_startup'
        || preState.kind === 'blocked_active'
        || preState.kind === 'booting'
      ) {
        this._park(cleanAddr, reservedTypes, paneId);
        this._schedulePaneProbe(paneId);
        return false;
      }
    }

    const incarnation = `flight_${randomUUID().slice(0, 8)}`;
    const ids = batch.map((m) => m.id);
    if (!this.store.stagePointerReserved(ids, { paneId, incarnation })) {
      return false;
    }
    if (!this.store.markPointerWriteAttempted(ids, { paneId, incarnation })) {
      this.store.releasePointerReservation(ids, { paneId, incarnation, allowedStages: [POINTER_STAGE_RESERVED] });
      return false;
    }

    const flight = {
      paneId,
      mailboxAddr: cleanAddr,
      incarnation,
      ids,
      newestSeq,
      enterTimer: null,
      resolveEnterWait: null,
      deferredUntilIdle: false,
      submitEnter: null,
      retired: false,
    };
    this._flightsByPane.set(paneId, flight);
    this._watermarkByMailbox.set(cleanAddr, { paneId, sequence: newestSeq, active: true });

    const pointerLine = formatPointerLine({
      count: batch.length,
      mailboxAddr: cleanAddr,
      cliCommand: this.cliCommand,
    });

    try {
      await this.writePointer(paneId, pointerLine);
    } catch {
      this.store.releasePointerReservation(ids, {
        paneId,
        incarnation,
        allowedStages: [POINTER_STAGE_RESERVED, POINTER_STAGE_WRITE_ATTEMPTED],
      });
      this._clearWatermark(cleanAddr, newestSeq, paneId);
      this._settleFlight(paneId, flight);
      this._park(cleanAddr, reservedTypes, paneId);
      return false;
    }

    if (this._disposed || flight.retired || this._flightsByPane.get(paneId) !== flight) {
      this.store.releasePointerReservation(ids, {
        paneId,
        incarnation,
        allowedStages: [POINTER_STAGE_RESERVED, POINTER_STAGE_WRITE_ATTEMPTED],
      });
      this._clearWatermark(cleanAddr, newestSeq, paneId);
      return false;
    }

    const submitEnter = async () => {
      if (this._disposed || flight.retired || this._flightsByPane.get(paneId) !== flight) return;

      // Re-verify right before pressing Enter: never press Enter on a permission prompt or busy agent.
      if (!this.isPaneReadyForDelivery(paneId)) {
        flight.deferredUntilIdle = true;
        flight.submitEnter = submitEnter;
        if (this._launchingByPane.has(paneId)) {
          this._schedulePaneProbe(paneId);
        }
        return;
      }

      if (this.inspectPaneScreen) {
        let enterScreen = '';
        try {
          enterScreen = await this.inspectPaneScreen(paneId);
        } catch {
          enterScreen = '';
        }
        if (this._disposed || flight.retired || this._flightsByPane.get(paneId) !== flight) return;
        const enterState = classifyPaneScreenForDelivery(enterScreen, this._resolveAgentType(paneId));
        if (enterState.kind === 'blocked_startup') {
          this.store.releasePointerReservation(ids, {
            paneId,
            incarnation,
            allowedStages: [POINTER_STAGE_RESERVED, POINTER_STAGE_WRITE_ATTEMPTED],
          });
          this._clearWatermark(cleanAddr, newestSeq, paneId);
          this._settleFlight(paneId, flight);
          this._park(cleanAddr, reservedTypes, paneId);
          this._schedulePaneProbe(paneId);
          return;
        }
      }

      if (!this.store.markPointerEnterAttempted(ids, { paneId, incarnation })) {
        // Already read or released concurrently
        this._clearWatermark(cleanAddr, newestSeq, paneId);
        this._settleFlight(paneId, flight);
        this.redriveAddress(cleanAddr);
        return;
      }

      let enterSent = false;
      try {
        await this.sendEnter(paneId);
        enterSent = true;
      } catch {
        if (this._disposed || flight.retired) return;
        this.store.settlePointerDelivered(ids, {
          paneId,
          incarnation,
          allowedStages: [POINTER_STAGE_WRITE_ATTEMPTED, POINTER_STAGE_ENTER_ATTEMPTED],
        });
        this._clearWatermark(cleanAddr, newestSeq, paneId);
        this._settleFlight(paneId, flight);
        return;
      }

      const verifyRes = await verifyAndResubmit({
        paneId,
        pointerLine,
        agentType: this._resolveAgentType(paneId),
        capturePane: this.capturePane,
        sendEnter: this.sendEnter,
        verifyDelayMs: this.verifyDelayMs,
        isStillCurrent: () => !this._disposed && !flight.retired && this._flightsByPane.get(paneId) === flight,
      });

      if (this._disposed || flight.retired) return;

      if (verifyRes.blockedStartup && this.store.areMessagesUnread(ids)) {
        this.store.releasePointerReservation(ids, {
          paneId,
          incarnation,
          allowedStages: [POINTER_STAGE_RESERVED, POINTER_STAGE_WRITE_ATTEMPTED, POINTER_STAGE_ENTER_ATTEMPTED],
        });
        this._clearWatermark(cleanAddr, newestSeq, paneId);
        this._settleFlight(paneId, flight);
        this._park(cleanAddr, reservedTypes, paneId);
        this._schedulePaneProbe(paneId);
        return;
      }

      if (verifyRes.held) {
        this.onHeldNotice({ paneId, mailboxAddr: cleanAddr, messageIds: ids });
      }

      if (enterSent || verifyRes.submitted || verifyRes.held) {
        this.store.settlePointerDelivered(ids, {
          paneId,
          incarnation,
          allowedStages: [POINTER_STAGE_WRITE_ATTEMPTED, POINTER_STAGE_ENTER_ATTEMPTED],
        });
      }

      this._clearWatermark(cleanAddr, newestSeq, paneId);
      this._settleFlight(paneId, flight);
      this._drainParkedForPane(paneId);
    };

    flight.submitEnter = submitEnter;

    // Wait briefly so fast-replying TUI inputs finish rendering before Enter
    if (!flight.deferredUntilIdle) {
      await new Promise((resolve) => {
        const settleWait = () => {
          if (flight.resolveEnterWait === settleWait) {
            flight.resolveEnterWait = null;
          }
          resolve();
        };
        flight.resolveEnterWait = settleWait;
        flight.enterTimer = setTimeout(() => {
          flight.enterTimer = null;
          if (!flight.deferredUntilIdle) {
            void submitEnter().catch(() => {}).finally(settleWait);
          } else {
            settleWait();
          }
        }, this.enterDelayMs);
        flight.enterTimer.unref?.();
      });
    }

    return true;
  }

  observePaneState(paneId, eventOrState) {
    if (this._disposed || !paneId) return;
    const isObj = eventOrState && typeof eventOrState === 'object';
    const rawState = isObj
      ? String(eventOrState.state || eventOrState.status || '').toLowerCase()
      : String(eventOrState || '').toLowerCase();
    const rawStatus = isObj ? String(eventOrState.status || '').toLowerCase() : rawState;
    const evSource = isObj ? String(eventOrState.source || '').toLowerCase() : '';
    const evTs = isObj ? Number(eventOrState.updatedAt || eventOrState.timestamp || 0) : 0;

    const launchEntry = this._launchingByPane.get(paneId);
    if (launchEntry) {
      if (rawState === 'working' || rawState === 'agent_running') {
        this._launchingByPane.delete(paneId);
        this._clearProbeTimer(paneId);
      } else if (rawState === 'permission' || rawState === 'waiting_attention') {
        launchEntry.stableHits = 0;
      } else if (
        evSource !== 'process'
        && (
          rawState === 'session_started'
          || rawState === 'idle'
          || rawState === 'done'
          || rawState === 'agent_stopped'
          || rawStatus === 'idle'
          || rawStatus === 'done'
        )
        && (evTs === 0 || evTs >= launchEntry.launchedAt - 500)
      ) {
        this._launchingByPane.delete(paneId);
        this._clearProbeTimer(paneId);
      }
    }

    if (BLOCKED_PANE_STATES.has(rawState) || BLOCKED_PANE_STATES.has(rawStatus)) {
      const flight = this._flightsByPane.get(paneId);
      if (flight) {
        flight.deferredUntilIdle = true;
        this._clearFlightTimers(flight);
      }
      return;
    }

    // Idle / ready transition
    if (!this.isPaneReadyForDelivery(paneId)) return;

    const flight = this._flightsByPane.get(paneId);
    if (flight && flight.deferredUntilIdle && typeof flight.submitEnter === 'function') {
      const fn = flight.submitEnter;
      flight.deferredUntilIdle = false;
      flight.submitEnter = null;
      void fn().catch(() => {});
      return;
    }

    if (!flight) {
      this._drainParkedForPane(paneId);
    }
  }

  _drainParkedForPane(paneId) {
    if (this._disposed) return;
    const set = this._parkedByPane.get(paneId);
    if (!set || !set.size) return;
    const nextAddr = set.values().next().value;
    set.delete(nextAddr);
    if (!set.size) this._parkedByPane.delete(paneId);
    const reservedTypes = this._parkedByMailbox.get(nextAddr) || null;
    this._parkedByMailbox.delete(nextAddr);
    queueMicrotask(() => {
      void this.deliverForAddress(nextAddr, reservedTypes);
    });
  }

  redriveAddress(mailboxAddr) {
    if (this._disposed) return;
    const clean = normalizeAddress(mailboxAddr);
    if (!this._parkedByMailbox.has(clean)) return;
    const reservedTypes = this._parkedByMailbox.get(clean) || null;
    this._parkedByMailbox.delete(clean);
    const paneId = this.resolvePaneId(clean);
    if (paneId) {
      const set = this._parkedByPane.get(paneId);
      if (set) {
        set.delete(clean);
        if (!set.size) this._parkedByPane.delete(paneId);
      }
    }
    queueMicrotask(() => {
      void this.deliverForAddress(clean, reservedTypes);
    });
  }

  retirePane(paneId) {
    if (!paneId) return;
    this._launchingByPane.delete(paneId);
    this._clearProbeTimer(paneId);
    this._probingPanes.delete(paneId);
    const flight = this._flightsByPane.get(paneId);
    if (flight) {
      flight.retired = true;
      this._clearFlightTimers(flight);
      this._flightsByPane.delete(paneId);
      this._clearWatermark(flight.mailboxAddr, flight.newestSeq, paneId);
      try {
        this.store.releasePointerReservation(flight.ids, {
          paneId,
          incarnation: flight.incarnation,
          allowedStages: [POINTER_STAGE_RESERVED, POINTER_STAGE_WRITE_ATTEMPTED],
        });
      } catch { /* db may already be closed */ }
    }
    const parked = this._parkedByPane.get(paneId);
    if (parked) {
      for (const addr of parked) this._parkedByMailbox.delete(addr);
      this._parkedByPane.delete(paneId);
    }
  }

  dispose() {
    this._disposed = true;
    for (const paneId of [...this._flightsByPane.keys()]) {
      this.retirePane(paneId);
    }
    for (const paneId of [...this._probeTimersByPane.keys()]) {
      this._clearProbeTimer(paneId);
    }
    this._launchingByPane.clear();
    this._probingPanes.clear();
    this._parkedByMailbox.clear();
    this._parkedByPane.clear();
    this._watermarkByMailbox.clear();
  }
}
