import {
  AGY_INIT_FOOTER_RE,
  STARTUP_DIALOG_FOOTER_RE,
  detectAgentFromScreen,
  detectStartupDialogFromScreen,
  normalizeAgentType,
} from '../../agent-status.js';

const DEFAULT_VERIFY_DELAY_MS = 450;
const AUTH_OR_ONBOARDING_RE = /\b(?:sign\s+in\s+required|log\s*in\s+to\s+continue|please\s+authenticate|select\s+login\s+method|choose\s+the\s+text\s+style|press\s+enter\s+to\s+(?:continue|sign\s+in))\b/i;
const TRAILING_RULE_RE = /^[─━═-]{4,}$/;
const TRAILING_CTX_RE = /^ctx\s+[█▓░▒·\s]*\d+(?:\.\d+)?%/i;
const CLAUDE_FAMILY_AGENTS = new Set(['claude', 'openclaude', 'claude-agent-teams']);

function isTrailingChromeLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return false;
  return TRAILING_RULE_RE.test(trimmed)
    || AGY_INIT_FOOTER_RE.test(trimmed)
    || TRAILING_CTX_RE.test(trimmed);
}

/**
 * Classifies pane terminal text for safe mailbox pointer delivery:
 * detects startup dialogs/init/auth/booting and ready input prompts across CLI agents.
 */
export function classifyPaneScreenForDelivery(screenText, agentType = '') {
  if (!screenText || typeof screenText !== 'string') {
    return { kind: 'empty' };
  }
  const lines = screenText
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .filter(Boolean);
  if (!lines.length) {
    return { kind: 'empty' };
  }

  const kind = normalizeAgentType(agentType) || String(agentType || '').trim().toLowerCase();
  const startupDialog = detectStartupDialogFromScreen(screenText, kind);
  if (startupDialog) {
    return {
      kind: 'blocked_startup',
      reason: startupDialog.reason || startupDialog.interactiveKind || 'startup_dialog',
    };
  }

  const tail = lines.slice(-12);
  const bottom4 = tail.slice(-4).join('\n');
  const bottom6 = tail.slice(-6).join('\n');
  const bottom10 = tail.slice(-10).join('\n');
  const lastLine = tail[tail.length - 1];

  if (AGY_INIT_FOOTER_RE.test(bottom4)) {
    return { kind: 'blocked_startup', reason: 'initializing' };
  }

  const screenMatch = detectAgentFromScreen(screenText, kind);
  if (AUTH_OR_ONBOARDING_RE.test(bottom10) && screenMatch?.status !== 'working') {
    return { kind: 'blocked_startup', reason: 'auth_or_onboarding' };
  }

  if (screenMatch?.status !== 'idle' && screenMatch?.status !== 'working') {
    let stripCount = 0;
    while (
      stripCount < 3
      && tail.length - stripCount > 1
      && isTrailingChromeLine(tail[tail.length - 1 - stripCount])
    ) {
      stripCount += 1;
    }
    const effectiveLastLine = tail[tail.length - 1 - stripCount];
    if (STARTUP_DIALOG_FOOTER_RE.test(effectiveLastLine)) {
      return { kind: 'blocked_startup', reason: 'startup_footer' };
    }
  }

  if (screenMatch && (screenMatch.status === 'permission' || screenMatch.status === 'working' || screenMatch.status === 'monitoring')) {
    return { kind: 'blocked_active', status: screenMatch.status };
  }

  if (screenMatch?.status === 'idle') {
    return { kind: 'ready' };
  }

  if (
    /\bANYMUX_DISPATCH_ID=/.test(lastLine)
    || tail.slice(-6).some((l) => /^\s*[\u2801-\u28FF]\s+\S/.test(l) || /^\s*(?:loading|starting|initializing)(?:\s|\.{2,}|…|$)/i.test(l))
  ) {
    return { kind: 'booting' };
  }

  if (CLAUDE_FAMILY_AGENTS.has(kind)) {
    const hasPromptLine = tail.slice(-6).some((l) => /^\s*❯(?:\s|$)/.test(l) || /^\s*>\s*$/.test(l));
    const hasClaudeUi = tail.some((l) => /\?\s*for\s+shortcuts\b|shift\+tab|bypass\s+permissions|accept\s+edits|plan\s+mode|claude\s+code/i.test(l) || /^[─━═-]{8,}$/.test(l.trim()));
    if (hasPromptLine && hasClaudeUi) {
      return { kind: 'ready' };
    }
  } else if (kind === 'gemini') {
    const hasGeminiPrompt = tail.slice(-6).some((l) => /^\s*(?:│\s*)?>\s*(?:type\s+your\s+message|$)/i.test(l));
    if (hasGeminiPrompt && !/\besc\s+to\s+cancel\b/i.test(bottom6)) {
      return { kind: 'ready' };
    }
  }

  return { kind: 'unknown' };
}

function extractPointerAnchor(pointerLine) {
  const clean = String(pointerLine || '').trim();
  const cmdMatch = clean.match(/`(anymux\s+mail\s+check[^`]+)`/);
  return cmdMatch ? cmdMatch[1].trim() : clean.slice(0, 64);
}

/**
 * Checks whether the staged pointer still sits unsubmitted inside the pane's active
 * bottom prompt area (e.g., if a TUI composer swallowed the Enter keystroke).
 */
export function isPointerHeldInPrompt(screenText, pointerLine) {
  const anchor = extractPointerAnchor(pointerLine);
  if (!anchor || !screenText) return false;

  const lines = String(screenText)
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .filter(Boolean);

  if (!lines.length) return false;

  const tail = lines.slice(-12);
  const lastIdx = tail.length - 1;
  const promptPrefixRe = /^\s*(?:[│|]\s*)?(?:>|›|❯|%|\$|#)\s/;
  const isFooterOnly = (below) => below.every((l) =>
    /^[─━\-=\s│◆●○◐◓◑◒✓·]*$/.test(l)
    || /\b(AUTO|READY|WORK|WORKER|ctx)\b/i.test(l)
  );

  for (let i = tail.length - 1; i >= 0; i--) {
    if (tail[i].includes(anchor)) {
      if (i === lastIdx) return true;
      if (promptPrefixRe.test(tail[i]) && lastIdx - i <= 5 && isFooterOnly(tail.slice(i + 1))) {
        return true;
      }
      return false;
    }
    if (promptPrefixRe.test(tail[i]) && lastIdx - i <= 6) {
      let endIdx = lastIdx;
      while (endIdx > i && isFooterOnly([tail[endIdx]])) endIdx -= 1;
      const joined = tail.slice(i, endIdx + 1).join(' ').replace(/\s+/g, ' ');
      if (joined.includes(anchor)) return true;
    }
  }
  return false;
}

function defaultSleep(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

export async function verifyAndResubmit({
  paneId,
  pointerLine,
  agentType = '',
  capturePane,
  sendEnter,
  verifyDelayMs = DEFAULT_VERIFY_DELAY_MS,
  isStillCurrent = () => true,
  sleep = defaultSleep,
} = {}) {
  if (typeof capturePane !== 'function' || typeof sendEnter !== 'function') {
    return { submitted: true, held: false, resubmitted: false };
  }

  await sleep(verifyDelayMs);
  if (!isStillCurrent()) {
    return { submitted: false, held: false, resubmitted: false };
  }

  let screen = '';
  try {
    screen = await capturePane(paneId);
  } catch {
    return { submitted: true, held: false, resubmitted: false };
  }

  const firstState = classifyPaneScreenForDelivery(screen, agentType);
  if (firstState.kind === 'blocked_startup' || firstState.kind === 'booting') {
    return {
      submitted: false,
      held: false,
      resubmitted: false,
      blockedStartup: true,
      reason: firstState.reason || firstState.kind,
    };
  }

  if (!isPointerHeldInPrompt(screen, pointerLine)) {
    return { submitted: true, held: false, resubmitted: false };
  }

  if (!isStillCurrent()) {
    return { submitted: false, held: true, resubmitted: false };
  }

  try {
    await sendEnter(paneId);
  } catch {
    return { submitted: false, held: true, resubmitted: false };
  }

  await sleep(verifyDelayMs);
  if (!isStillCurrent()) {
    return { submitted: false, held: false, resubmitted: true };
  }

  try {
    const after = await capturePane(paneId);
    const afterState = classifyPaneScreenForDelivery(after, agentType);
    if (afterState.kind === 'blocked_startup' || afterState.kind === 'booting') {
      return {
        submitted: false,
        held: false,
        resubmitted: true,
        blockedStartup: true,
        reason: afterState.reason || afterState.kind,
      };
    }
    const stillHeld = isPointerHeldInPrompt(after, pointerLine);
    return { submitted: !stillHeld, held: stillHeld, resubmitted: true };
  } catch {
    return { submitted: true, held: false, resubmitted: true };
  }
}
