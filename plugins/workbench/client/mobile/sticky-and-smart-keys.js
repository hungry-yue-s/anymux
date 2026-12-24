// 3-state sticky modifiers (off -> once -> locked via double-tap),
// mode-aware quick key encoding, and state-driven Agent Smart Keys.

export const STICKY_MODIFIER_DOUBLE_TAP_MS = 350;
export const AGENT_SMART_KEY_STEP_MS = 120;

const ESC = '\x1b';
const ARROW_UP = '\x1b[A';
const ARROW_LEFT = '\x1b[D';
const ARROW_RIGHT = '\x1b[C';
const SHIFT_TAB = '\x1b[Z';
const SHIFT_LEFT = '\x1b[1;2D';
const UNMODIFIED_CURSOR_RE = /^\x1b(?:\[|O)([ABCDHF])$/;
const KITTY_ENTER_RE = /^\x1b\[13;([2-8])u$/;
const CTRL_SPECIAL_MAP = {
  ' ': '\x00',
  '/': '\x1f',
  '?': '\x7f',
};

export function createStickyModifiersState() {
  return { ctrl: 'off', alt: 'off', shift: 'off' };
}

/**
 * Transition modifier latch:
 * - Quick double-tap (<350ms) locks ('locked')
 * - Single tap toggles 'off' <-> 'once'
 */
export function tapStickyModifier(state, modifier, doubleTap = false) {
  if (!state || !(modifier in state)) return state;
  const latch = doubleTap ? 'locked' : (state[modifier] === 'off' ? 'once' : 'off');
  return { ...state, [modifier]: latch };
}

export function hasActiveStickyModifier(state) {
  return Boolean(state && (state.ctrl !== 'off' || state.alt !== 'off' || state.shift !== 'off'));
}

export function consumeOneShotModifiers(state) {
  if (!state) return createStickyModifiersState();
  return {
    ctrl: state.ctrl === 'once' ? 'off' : state.ctrl,
    alt: state.alt === 'once' ? 'off' : state.alt,
    shift: state.shift === 'once' ? 'off' : state.shift,
  };
}

/** Apply active sticky Ctrl / Alt / Shift modifiers to a single key string or escape sequence. */
export function applyStickyModifiersToInput(data, state, modes = {}) {
  if (!data || !state || !hasActiveStickyModifier(state)) return data;
  const hasCtrl = state.ctrl !== 'off';
  const hasAlt = state.alt !== 'off';
  const hasShift = state.shift !== 'off';
  const mod = 1 + (hasShift ? 1 : 0) + (hasAlt ? 2 : 0) + (hasCtrl ? 4 : 0);

  if (data === '\t') {
    if (hasShift && !hasCtrl) {
      return hasAlt ? `${ESC}${SHIFT_TAB}` : SHIFT_TAB;
    }
    if (hasAlt && !hasCtrl) return `${ESC}\t`;
    return data;
  }

  if (data === '\r') {
    if (mod > 1) return encodeTerminalKeyForModes(`\x1b[13;${mod}u`, modes);
    return data;
  }

  if (data.length === 1) {
    if (data.charCodeAt(0) < 32) return data;
    let ch = data;
    if (hasShift && ch >= 'a' && ch <= 'z') ch = ch.toUpperCase();
    if (hasCtrl) {
      if (Object.hasOwn(CTRL_SPECIAL_MAP, ch)) {
        ch = CTRL_SPECIAL_MAP[ch];
      } else {
        const code = ch.charCodeAt(0);
        if ((code >= 64 && code <= 95) || (code >= 97 && code <= 122)) {
          ch = String.fromCharCode(code & 0x1f);
        }
      }
    }
    return hasAlt ? `${ESC}${ch}` : ch;
  }

  // Modified CSI / SS3 cursor keys: \x1b[A or \x1bOA -> \x1b[1;<mod>A
  const cursorMatch = UNMODIFIED_CURSOR_RE.exec(data);
  if (cursorMatch && mod > 1) {
    return `${ESC}[1;${mod}${cursorMatch[1]}`;
  }
  return data;
}

/** Encode navigation & modified Enter keys respecting DECCKM, Kitty flags, and modifyOtherKeys. */
export function encodeTerminalKeyForModes(bytes, modes = {}) {
  const kitty = Number(modes?.kittyKeyboardFlags || 0);
  const mok = Number(modes?.modifyOtherKeys || 0);
  const enterMatch = KITTY_ENTER_RE.exec(bytes);
  if (enterMatch) {
    const mod = Number(enterMatch[1]);
    if (kitty > 0) return bytes;
    if (mok > 0) return `\x1b[27;${mod};13~`;
    // Shift/Alt+Enter fall back to Esc+CR; pure Ctrl+Enter falls back to CR.
    return ((mod - 1) & 3) ? '\x1b\r' : '\r';
  }
  if (modes?.applicationCursorKeysMode === true && kitty === 0) {
    const match = UNMODIFIED_CURSOR_RE.exec(bytes);
    if (match) return `${ESC}O${match[1]}`;
  }
  return bytes;
}

const wordKey = (id, label, combo, writes, primary = false) => ({
  id,
  label,
  combo,
  writes,
  ...(primary ? { primary: true } : {}),
});

const ARROW_DOWN = '\x1b[B';

const INTERACTIVE_KIND_KEYS = {
  plan: [
    wordKey('approve', '确认计划', '↵', ['\r'], true),
    wordKey('mode', '模式', '⇧Tab', [SHIFT_TAB]),
    wordKey('reject', '拒绝', 'Esc', [ESC]),
  ],
  question: [
    wordKey('up', '上选', '↑', [ARROW_UP]),
    wordKey('down', '下选', '↓', [ARROW_DOWN]),
    wordKey('toggle', '勾选', 'Space', [' ']),
    wordKey('confirm', '确认', '↵', ['\r'], true),
    wordKey('cancel', '取消', 'Esc', [ESC]),
  ],
  trust: [
    wordKey('trust', '信任', '↵', ['\r'], true),
    wordKey('deny', '取消', 'Esc', [ESC]),
  ],
  menu: [
    wordKey('up', '上移', '↑', [ARROW_UP]),
    wordKey('down', '下移', '↓', [ARROW_DOWN]),
    wordKey('confirm', '选择', '↵', ['\r'], true),
    wordKey('cancel', '取消', 'Esc', [ESC]),
  ],
  auth: [
    wordKey('confirm', '继续', '↵', ['\r'], true),
    wordKey('cancel', '中断', '^C', ['\x03']),
    wordKey('reject', '退出', 'Esc', [ESC]),
  ],
};

const TMUX_COPY_MODE_KEYS = [
  wordKey('pgup', '上翻', 'PgUp', ['\x1b[5~']),
  wordKey('pgdn', '下翻', 'PgDn', ['\x1b[6~']),
  wordKey('search', '搜索', '/', ['/']),
  wordKey('quit', '退出', 'q', ['q'], true),
];

const GENERIC_SMART_KEYS = {
  working: [
    wordKey('stop', '中断', 'Esc', [ESC]),
    wordKey('interrupt', '停止', '^C', ['\x03']),
  ],
  permission: [
    wordKey('yes', '允许', 'y', ['y'], true),
    wordKey('confirm', '确认', '↵', ['\r']),
    wordKey('no', '拒绝', 'Esc', [ESC]),
  ],
  idle: [
    wordKey('mode', '模式', '⇧Tab', [SHIFT_TAB]),
    wordKey('history', '历史', '↑', [ARROW_UP]),
    wordKey('newline', '换行', '^J', ['\n']),
  ],
  failed: [
    wordKey('history', '历史', '↑', [ARROW_UP]),
    wordKey('interrupt', '中断', '^C', ['\x03']),
    wordKey('esc', '取消', 'Esc', [ESC]),
  ],
  interrupted: [
    wordKey('history', '历史', '↑', [ARROW_UP]),
    wordKey('interrupt', '中断', '^C', ['\x03']),
    wordKey('esc', '取消', 'Esc', [ESC]),
  ],
};

const AGENT_SMART_KEYS = {
  claude: {
    working: [
      wordKey('stop', '中断', 'Esc', [ESC]),
      wordKey('sendNow', '立即发', '⌃X ⌃S', ['\x18\x13']),
      wordKey('background', '后台', '⌃B', ['\x02']),
      wordKey('mode', '模式', '⇧Tab', [SHIFT_TAB]),
    ],
    permission: [
      wordKey('yes', '允许', '1', ['1'], true),
      wordKey('always', '始终', '2', ['2']),
      wordKey('no', '拒绝', 'Esc', [ESC]),
    ],
    idle: [
      wordKey('mode', '模式', '⇧Tab', [SHIFT_TAB]),
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('rewind', '回退', 'Esc Esc', [ESC, ESC]),
    ],
    failed: [
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('rewind', '回退', 'Esc Esc', [ESC, ESC]),
      wordKey('interrupt', '中断', '^C', ['\x03']),
    ],
    interrupted: [
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('rewind', '回退', 'Esc Esc', [ESC, ESC]),
      wordKey('interrupt', '中断', '^C', ['\x03']),
    ],
  },
  codex: {
    working: [
      wordKey('stop', '中断', 'Esc', [ESC]),
      wordKey('queue', '排队', 'Tab', ['\t']),
      wordKey('edit', '取回', '⇧←', [SHIFT_LEFT]),
    ],
    permission: [
      wordKey('yes', '允许', 'y', ['y'], true),
      wordKey('no', '拒绝', 'n', ['n']),
    ],
    idle: [
      wordKey('mode', '模式', '⇧Tab', [SHIFT_TAB]),
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('rewind', '回退', 'Esc Esc', [ESC, ESC]),
    ],
    failed: [
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('rewind', '回退', 'Esc Esc', [ESC, ESC]),
      wordKey('interrupt', '中断', '^C', ['\x03']),
    ],
    interrupted: [
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('rewind', '回退', 'Esc Esc', [ESC, ESC]),
      wordKey('interrupt', '中断', '^C', ['\x03']),
    ],
  },
  gemini: {
    working: [
      wordKey('stop', '中断', 'Esc', [ESC]),
      wordKey('mode', '模式', '⇧Tab', [SHIFT_TAB]),
      wordKey('verbose', '详情', '⌃O', ['\x0f']),
    ],
    permission: [
      wordKey('yes', '允许', 'y', ['y'], true),
      wordKey('always', '始终', 'a', ['a']),
      wordKey('no', '拒绝', 'n', ['n']),
      wordKey('cancel', '取消', 'Esc', [ESC]),
    ],
    idle: [
      wordKey('yolo', 'YOLO', '⌃Y', ['\x19']),
      wordKey('newline', '换行', '\\↵', ['\\\r']),
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('compress', '压缩', '/compress', ['/compress\r']),
    ],
    failed: [
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('rewind', '回退', 'Esc Esc', [ESC, ESC]),
      wordKey('interrupt', '中断', '^C', ['\x03']),
    ],
    interrupted: [
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('rewind', '回退', 'Esc Esc', [ESC, ESC]),
      wordKey('interrupt', '中断', '^C', ['\x03']),
    ],
  },
  opencode: {
    working: [wordKey('stop', '中断', 'Esc Esc', [ESC, ESC])],
    permission: [
      wordKey('left', '←', '←', [ARROW_LEFT]),
      wordKey('right', '→', '→', [ARROW_RIGHT]),
      wordKey('confirm', '确认', 'Enter', ['\r'], true),
      wordKey('reject', '拒绝', 'Esc', [ESC]),
    ],
    idle: [
      wordKey('new', '新建', '⌃X n', ['\x18n']),
      wordKey('palette', '面板', '⌃P', ['\x10']),
      wordKey('undo', '撤销', '⌃X u', ['\x18u']),
      wordKey('history', '历史', '↑', [ARROW_UP]),
    ],
    failed: [
      wordKey('undo', '撤销', '⌃X u', ['\x18u']),
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('interrupt', '中断', '^C', ['\x03']),
    ],
    interrupted: [
      wordKey('undo', '撤销', '⌃X u', ['\x18u']),
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('interrupt', '中断', '^C', ['\x03']),
    ],
  },
  aider: {
    working: [
      wordKey('stop', '中断', 'Esc', [ESC]),
      wordKey('interrupt', '停止', '^C', ['\x03']),
    ],
    permission: [
      wordKey('yes', '允许', 'y', ['y'], true),
      wordKey('no', '拒绝', 'n', ['n']),
      wordKey('always', '全部', 'a', ['a']),
    ],
    idle: [
      wordKey('newline', '换行', '⌥↵', ['\x1b[13;3u']),
      wordKey('diff', '差异', '/diff', ['/diff\r']),
      wordKey('undo', '撤销', '/undo', ['/undo\r']),
      wordKey('history', '历史', '↑', [ARROW_UP]),
    ],
    failed: [
      wordKey('undo', '撤销', '/undo', ['/undo\r']),
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('interrupt', '中断', '^C', ['\x03']),
    ],
    interrupted: [
      wordKey('undo', '撤销', '/undo', ['/undo\r']),
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('interrupt', '中断', '^C', ['\x03']),
    ],
  },
  antigravity: {
    working: [
      wordKey('stop', '中断', 'Esc', [ESC]),
      wordKey('verbose', '详情', '⌃O', ['\x0f']),
      wordKey('board', '看板', '⌥S', ['\x1bs']),
      wordKey('mode', '模式', '⇧Tab', [SHIFT_TAB]),
    ],
    permission: [
      wordKey('yes', '允许', 'y', ['y'], true),
      wordKey('no', '拒绝', 'n', ['n']),
      wordKey('cancel', '取消', 'Esc', [ESC]),
    ],
    idle: [
      wordKey('mode', '模式', '⇧Tab', [SHIFT_TAB]),
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('rewind', '回退', 'Esc Esc', [ESC, ESC]),
      wordKey('board', '看板', '⌥S', ['\x1bs']),
    ],
    failed: [
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('rewind', '回退', 'Esc Esc', [ESC, ESC]),
      wordKey('interrupt', '中断', '^C', ['\x03']),
    ],
    interrupted: [
      wordKey('history', '历史', '↑', [ARROW_UP]),
      wordKey('rewind', '回退', 'Esc Esc', [ESC, ESC]),
      wordKey('interrupt', '中断', '^C', ['\x03']),
    ],
  },
};

const KNOWN_GENERIC_AGENTS = new Set([
  'dsh', 'qoder', 'qoder-cn', 'cursor', 'goose', 'amp', 'kiro', 'cline',
  'kimi', 'qwen', 'qwen-code', 'trae', 'grok', 'copilot', 'mimo', 'mimo-code',
  'ante', 'muse', 'zcode', 'pi', 'omp', 'prime-agent', 'kilo', 'crush',
  'aug', 'autohand', 'codebuff', 'freebuff', 'command-code', 'continue',
  'droid', 'mistral-vibe', 'rovo', 'hermes', 'devin', 'openclaw',
  'codebuddy', 'jcode', 'roo', 'windsurf',
]);

function canonicalSmartAgent(agentType) {
  const raw = String(agentType || '').trim().toLowerCase();
  if (!raw) return null;
  if (raw.includes('claude')) return 'claude';
  if (raw.includes('codex')) return 'codex';
  if (raw.includes('gemini')) return 'gemini';
  if (raw.includes('opencode')) return 'opencode';
  if (raw.includes('aider')) return 'aider';
  if (raw === 'agy' || raw.includes('antigravity')) return 'antigravity';
  if (raw === 'qwen-code') return 'qwen';
  if (raw === 'qoder-cn') return 'qoder';
  if (raw === 'dsh-tui' || raw === 'deepseek' || raw === 'deepseek-harness') return 'dsh';
  if (KNOWN_GENERIC_AGENTS.has(raw)) return raw;
  return null;
}

/**
 * Resolve contextual smart shortcuts for a pane's agent status or tmux copy-mode.
 */
export function resolveAgentSmartKeys(paneInfo) {
  if (!paneInfo) return null;
  if (paneInfo.paneInMode === true) {
    return { agent: 'tmux', state: 'copy-mode', keys: TMUX_COPY_MODE_KEYS };
  }
  const agent = canonicalSmartAgent(paneInfo.agentType || paneInfo.appKind);
  if (!agent) return null;
  const status = String(paneInfo.status || '').toLowerCase();
  let state = null;
  if (status === 'working' || status === 'monitoring' || status === 'running' || status === 'busy') {
    state = 'working';
  } else if (status === 'permission' || status === 'waiting_attention' || status === 'needs_you') {
    state = 'permission';
  } else if (status === 'idle' || status === 'done' || status === 'completed') {
    state = 'idle';
  } else if (status === 'failed' || status === 'error') {
    state = 'failed';
  } else if (status === 'interrupted' || status === 'cancelled' || status === 'canceled' || status === 'aborted') {
    state = 'interrupted';
  }
  if (!state) return null;

  if (state === 'permission') {
    const ik = String(paneInfo.interactiveKind || '').toLowerCase();
    if (ik && ik !== 'approval' && Object.hasOwn(INTERACTIVE_KIND_KEYS, ik)) {
      return { agent, state, interactiveKind: ik, keys: INTERACTIVE_KIND_KEYS[ik] };
    }
  }

  const keys = AGENT_SMART_KEYS[agent]?.[state] || GENERIC_SMART_KEYS[state];
  return keys && keys.length ? { agent, state, keys } : null;
}

/**
 * Send multi-write smart key sequences (e.g. `Esc Esc`) spaced 120ms apart so TUI
 * parsers never fuse `[ESC, ESC]` into `Alt+Esc`.
 */
export function sendSmartKeySequence(writes, sendFn, globalObj = globalThis) {
  if (!Array.isArray(writes) || !writes.length || typeof sendFn !== 'function') return;
  sendFn(writes[0]);
  for (let i = 1; i < writes.length; i += 1) {
    globalObj.setTimeout?.(() => sendFn(writes[i]), i * AGENT_SMART_KEY_STEP_MS);
  }
}
