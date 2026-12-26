/**
 * fab-scene.js — Scene data model, resolution, pinning, and delta patches for the FAB toolbar
 *
 * Browser usage: loaded via <script> tag, exposes window.FabScene
 */

// ─── Arrow-pad fixture sentinel ─────────────────────────────────────────────
const ARROW_PAD = Object.freeze({ type: 'arrow-pad' });

// ─── Builtin scene definitions (10 clean-room profiles) ──────────────────────

const BUILTIN_SCENES = [
  {
    id: 'terminal',
    name: '终端',
    icon: 'terminal',
    detect: [],
    builtin: true,
    createdAt: 0,
    fixtures: [
      ARROW_PAD,
      { id: 'tab',   label: 'Tab', send: '\t',   popup: { label: '⇧Tab', send: '\x1b[Z' } },
      { id: 'ctrlc', label: 'C-c', send: '\x03', popup: { label: 'C-z',  send: '\x1a' } },
      { id: 'ctrlr', label: 'C-r', send: '\x12', popup: { label: 'C-a',  send: '\x01' } },
      { id: 'ctrll', label: 'C-l', send: '\x0c', popup: { label: 'C-e',  send: '\x05' } },
    ],
    tabs: [
      { key: 'common',    name: '常用' },
      { key: 'keys',      name: '按键' },
      { key: 'commands',  name: '命令' },
      { key: 'templates', name: '模板' },
    ],
    defaultItems: {
      common: [],
      keys: [
        { id: 'ctrl-a',    label: 'C-a',   send: '\x01',   popup: { label: 'C-e', send: '\x05' } },
        { id: 'ctrl-e',    label: 'C-e',   send: '\x05' },
        { id: 'ctrl-u',    label: 'C-u',   send: '\x15',   popup: { label: 'C-k', send: '\x0b' } },
        { id: 'ctrl-w',    label: 'C-w',   send: '\x17',   popup: { label: 'C-y', send: '\x19' } },
        { id: 'ctrl-k',    label: 'C-k',   send: '\x0b' },
        { id: 'ctrl-d',    label: 'C-d',   send: '\x04' },
        { id: 'ctrl-z',    label: 'C-z',   send: '\x1a' },
        { id: 'alt-b',     label: 'Alt+B', send: '\x1bb',  popup: { label: 'Alt+F', send: '\x1bf' } },
        { id: 'alt-dot',   label: 'Alt+.', send: '\x1b.' },
        { id: 'shift-tab', label: '⇧Tab',  send: '\x1b[Z' },
        { id: 'pipe',      label: '|',     send: '|' },
        { id: 'and',       label: '&&',    send: '&&' },
        { id: 'gt',        label: '>',     send: '>',      popup: { label: '>>', send: '>>' } },
        { id: 'tilde',     label: '~',     send: '~' },
        { id: 'dollar',    label: '$',     send: '$' },
        { id: 'slash',     label: '/',     send: '/' },
        { id: 'dash',      label: '-',     send: '-' },
      ],
      commands: [
        { id: 'ls',         label: 'ls -la',     send: 'ls -la\r' },
        { id: 'git-status', label: 'git status', send: 'git status\r' },
        { id: 'git-diff',   label: 'git diff',   send: 'git diff\r' },
        { id: 'cd-up',      label: 'cd ..',      send: 'cd ..\r' },
        { id: 'pwd',        label: 'pwd',        send: 'pwd\r' },
        { id: 'clear',      label: 'clear',      send: 'clear\r' },
        { id: 'history',    label: 'history',    send: 'history\r' },
        { id: 'claude',     label: 'claude',     send: 'claude\r' },
        { id: 'codex',      label: 'codex',      send: 'codex\r' },
        { id: 'lazygit',    label: 'lazygit',    send: 'lazygit\r' },
        { id: 'vim',        label: 'vim',        send: 'vim ' },
        { id: 'htop',       label: 'htop',       send: 'htop\r' },
        { id: 'exit',       label: 'exit',       send: 'exit\r' },
      ],
      templates: [
        { id: 'tpl-git-log', label: 'git log --oneline -20', send: 'git log --oneline -20\r' },
        { id: 'tpl-docker',  label: 'docker ps -a',          send: 'docker ps -a\r' },
        { id: 'tpl-find',    label: 'find . -name "*.js"',   send: 'find . -name "*.js"\r' },
        { id: 'tpl-grep',    label: 'grep -rn "TODO" .',     send: 'grep -rn "TODO" .\r' },
        { id: 'tpl-ps',      label: 'ps aux | grep ',        send: 'ps aux | grep ' },
        { id: 'tpl-tail',    label: 'tail -f ',              send: 'tail -f ' },
      ],
    },
  },

  {
    id: 'claude',
    name: 'Claude',
    icon: 'claude',
    detect: ['claude', 'claude-code', 'claude-agent-teams', 'openclaude'],
    builtin: true,
    createdAt: 0,
    fixtures: [
      ARROW_PAD,
      { id: 'alt-t',     label: 'Alt+T',     send: '\x1bt',  color: 'orange', popup: { label: 'Alt+P',  send: '\x1bp' } },
      { id: 'ctrl-o',    label: 'Ctrl+O',    send: '\x0f',   color: 'orange', popup: { label: 'Esc×2',  writes: ['\x1b', '\x1b'] } },
      { id: 'shift-tab', label: 'Shift+Tab', send: '\x1b[Z',                  popup: { label: 'C-b×2',  writes: ['\x02', '\x02'] } },
      { id: 'ctrl-j',    label: 'Ctrl+J',    send: '\n',                      popup: { label: '⇧Enter', send: '\x1b[13;2u', modeAware: true } },
    ],
    tabs: [
      { key: 'common',    name: '常用' },
      { key: 'keys',      name: '按键' },
      { key: 'slash',     name: 'Slash' },
      { key: 'templates', name: '模板' },
    ],
    defaultItems: {
      common: [],
      keys: [
        { id: 'esc',    label: 'Esc',    send: '\x1b',                 popup: { label: 'Esc×2', writes: ['\x1b', '\x1b'] } },
        { id: 'esc-2',  label: 'Esc×2',  writes: ['\x1b', '\x1b'] },
        { id: 'ctrl-c', label: 'C-c',    send: '\x03', color: 'red',   popup: { label: 'C-d', send: '\x04' } },
        { id: 'ctrl-r', label: 'C-r',    send: '\x12' },
        { id: 'ctrl-g', label: 'C-g',    send: '\x07' },
        { id: 'ctrl-t', label: 'C-t',    send: '\x14' },
        { id: 'ctrl-s', label: 'C-s',    send: '\x13' },
        { id: 'alt-p',  label: 'Alt+P',  send: '\x1bp' },
        { id: 'enter',  label: 'Enter',  send: '\r', modeAware: true,  popup: { label: '⇧Enter', send: '\x1b[13;2u', modeAware: true } },
        { id: 'up',     label: '↑ 上条', send: '\x1b[A', modeAware: true },
        { id: 'down',   label: '↓ 下条', send: '\x1b[B', modeAware: true },
        { id: 'mention', label: '@ 文件', send: '@' },
        { id: 'shell',   label: '! 命令', send: '!' },
      ],
      slash: [
        { id: 'help',        label: '/help',        send: '/help\r' },
        { id: 'clear',       label: '/clear',       send: '/clear\r' },
        { id: 'compact',     label: '/compact',     send: '/compact\r' },
        { id: 'model',       label: '/model',       send: '/model\r' },
        { id: 'status',      label: '/status',      send: '/status\r' },
        { id: 'cost',        label: '/cost',        send: '/cost\r' },
        { id: 'permissions', label: '/permissions', send: '/permissions\r' },
        { id: 'memory',      label: '/memory',      send: '/memory\r' },
        { id: 'config',      label: '/config',      send: '/config\r' },
        { id: 'vim',         label: '/vim',         send: '/vim\r' },
        { id: 'doctor',      label: '/doctor',      send: '/doctor\r' },
        { id: 'fast',        label: '/fast',        send: '/fast\r' },
        { id: 'init',        label: '/init',        send: '/init\r' },
        { id: 'review',      label: '/review',      send: '/review\r' },
        { id: 'plan',        label: '/plan',        send: '/plan\r' },
        { id: 'resume',      label: '/resume',      send: '/resume\r' },
        { id: 'tasks',       label: '/tasks',       send: '/tasks\r' },
        { id: 'mcp',         label: '/mcp',         send: '/mcp\r' },
        { id: 'agents',      label: '/agents',      send: '/agents\r' },
        { id: 'exit',        label: '/exit',        send: '/exit\r' },
      ],
      templates: [
        { id: 'tpl-analyze',  label: '分析这段代码的性能瓶颈',      send: '分析这段代码的性能瓶颈\r' },
        { id: 'tpl-tdd',      label: '用 TDD 实现这个功能',         send: '用 TDD 实现这个功能\r' },
        { id: 'tpl-pr',       label: '写一份 PR 描述并列出测试点',   send: '写一份 PR 描述并列出测试点\r' },
        { id: 'tpl-refactor', label: '帮我重构，保持接口不变',       send: '帮我重构，保持接口不变\r' },
        { id: 'tpl-test',     label: '运行相关测试并修复失败项',     send: '运行相关测试并修复失败项\r' },
      ],
    },
  },

  {
    id: 'codex',
    name: 'Codex',
    icon: 'codex',
    detect: ['codex', 'codex-cli', 'openai-codex'],
    builtin: true,
    createdAt: 0,
    fixtures: [
      ARROW_PAD,
      { id: 'tab',        label: 'Tab 排队', send: '\t',        color: 'accent', popup: { label: '⇧Tab', send: '\x1b[Z' } },
      { id: 'ctrl-r',     label: 'C-r 历史', send: '\x12',                         popup: { label: '⌥R',   send: '\x1br' } },
      { id: 'ctrl-o',     label: 'C-o 复制', send: '\x0f',                         popup: { label: '⌃T',   send: '\x14' } },
      { id: 'ctrl-g',     label: 'C-g 编辑', send: '\x07',                         popup: { label: '⇧↑',   send: '\x1b[1;2A' } },
      { id: 'shift-left', label: 'Shift+←',  send: '\x1b[1;2D',                    popup: { label: '⇧↓',   send: '\x1b[1;2B' } },
    ],
    tabs: [
      { key: 'common',    name: '常用' },
      { key: 'keys',      name: '按键' },
      { key: 'slash',     name: 'Slash' },
      { key: 'templates', name: '模板' },
    ],
    defaultItems: {
      common: [],
      keys: [
        { id: 'esc',        label: 'Esc',         send: '\x1b',    popup: { label: 'Esc×2', writes: ['\x1b', '\x1b'] } },
        { id: 'ctrl-c',     label: 'C-c',         send: '\x03',    color: 'red' },
        { id: 'enter',      label: 'Enter',       send: '\r',      modeAware: true },
        { id: 'tab',        label: 'Tab 排队',    send: '\t',      popup: { label: 'Shift+Tab', send: '\x1b[Z' } },
        { id: 'shift-left', label: 'Shift+←',     send: '\x1b[1;2D', popup: { label: 'Shift+↓', send: '\x1b[1;2B' } },
        { id: 'ctrl-r',     label: 'C-r 历史',    send: '\x12',    popup: { label: 'Alt+R', send: '\x1br' } },
        { id: 'ctrl-o',     label: 'C-o 复制',    send: '\x0f',    popup: { label: 'C-t', send: '\x14' } },
        { id: 'ctrl-g',     label: 'C-g 编辑',    send: '\x07',    popup: { label: 'Shift+↑', send: '\x1b[1;2A' } },
        { id: 'ctrl-l',     label: 'C-l 清屏',    send: '\x0c' },
        { id: 'mention',    label: '@ 文件',      send: '@' },
        { id: 'shell',      label: '! 命令',      send: '!' },
        { id: 'slash',      label: '/ 命令菜单',  send: '/' },
        { id: 'shift-tab',  label: 'Shift+Tab',   send: '\x1b[Z' },
        { id: 'alt-r',      label: 'Alt+R',       send: '\x1br' },
        { id: 'ctrl-t',     label: 'C-t',         send: '\x14' },
        { id: 'shift-up',   label: 'Shift+↑',     send: '\x1b[1;2A' },
        { id: 'shift-down', label: 'Shift+↓',     send: '\x1b[1;2B' },
      ],
      slash: [
        { id: 'model',       label: '/model',       send: '/model\r' },
        { id: 'compact',     label: '/compact',     send: '/compact\r' },
        { id: 'plan',        label: '/plan',        send: '/plan\r' },
        { id: 'diff',        label: '/diff',        send: '/diff\r' },
        { id: 'status',      label: '/status',      send: '/status\r' },
        { id: 'approvals',   label: '/approvals',   send: '/approvals\r' },
        { id: 'new',         label: '/new',         send: '/new\r' },
        { id: 'permissions', label: '/permissions', send: '/permissions\r' },
        { id: 'review',      label: '/review',      send: '/review\r' },
        { id: 'resume',      label: '/resume',      send: '/resume\r' },
        { id: 'copy',        label: '/copy',        send: '/copy\r' },
        { id: 'mcp',         label: '/mcp',         send: '/mcp\r' },
        { id: 'skills',      label: '/skills',      send: '/skills\r' },
        { id: 'agent',       label: '/agent',       send: '/agent\r' },
        { id: 'ps',          label: '/ps',          send: '/ps\r' },
      ],
      templates: [
        { id: 'tpl-analyze', label: '分析这段代码的性能瓶颈',     send: '分析这段代码的性能瓶颈\r' },
        { id: 'tpl-review',  label: '审查改动，指出风险和测试点', send: '审查改动，指出风险和测试点\r' },
        { id: 'tpl-test',    label: '运行相关测试并修复失败项',   send: '运行相关测试并修复失败项\r' },
        { id: 'tpl-pr',      label: '写一份 PR 描述并列出测试点', send: '写一份 PR 描述并列出测试点\r' },
      ],
    },
  },

  {
    id: 'antigravity',
    name: 'Antigravity',
    icon: 'antigravity',
    detect: ['agy', 'antigravity', 'antigravity-cli'],
    builtin: true,
    createdAt: 0,
    fixtures: [
      ARROW_PAD,
      { id: 'shift-tab', label: 'Shift+Tab', send: '\x1b[Z', color: 'accent', popup: { label: '⌥S', send: '\x1bs' } },
      { id: 'ctrl-o',    label: 'Ctrl+O',    send: '\x0f',   color: 'orange', popup: { label: 'Esc×2', writes: ['\x1b', '\x1b'] } },
      { id: 'ctrl-k',    label: 'Ctrl+K',    send: '\x0b',   color: 'orange', popup: { label: '⌥J', send: '\x1bj' } },
      { id: 'ctrl-j',    label: 'Ctrl+J',    send: '\n',                      popup: { label: '⇧Enter', send: '\x1b[13;2u', modeAware: true } },
    ],
    tabs: [
      { key: 'common',    name: '常用' },
      { key: 'keys',      name: '按键' },
      { key: 'slash',     name: 'Slash' },
      { key: 'templates', name: '模板' },
    ],
    defaultItems: {
      common: [],
      keys: [
        { id: 'esc',       label: 'Esc',       send: '\x1b',    popup: { label: 'Esc×2', writes: ['\x1b', '\x1b'] } },
        { id: 'esc-2',     label: 'Esc×2',     writes: ['\x1b', '\x1b'] },
        { id: 'ctrl-c',    label: 'C-c',       send: '\x03',    color: 'red' },
        { id: 'ctrl-o',    label: 'Ctrl+O',    send: '\x0f' },
        { id: 'ctrl-r',    label: 'Ctrl+R',    send: '\x12' },
        { id: 'ctrl-k',    label: 'Ctrl+K',    send: '\x0b' },
        { id: 'alt-j',     label: 'Alt+J',     send: '\x1bj' },
        { id: 'alt-s',     label: 'Alt+S',     send: '\x1bs' },
        { id: 'ctrl-g',    label: 'Ctrl+G',    send: '\x07' },
        { id: 'shift-tab', label: 'Shift+Tab', send: '\x1b[Z' },
        { id: 'ctrl-j',    label: 'Ctrl+J',    send: '\n' },
        { id: 'pgup',      label: 'PgUp',      send: '\x1b[5~', repeatable: true },
        { id: 'pgdn',      label: 'PgDn',      send: '\x1b[6~', repeatable: true },
        { id: 'mention',   label: '@ 文件',    send: '@' },
        { id: 'shell',     label: '! Shell',   send: '!' },
        { id: 'help-q',    label: '? 帮助',    send: '?' },
        { id: 'enter',     label: 'Enter',     send: '\r',      modeAware: true },
      ],
      slash: [
        { id: 'plan',     label: '/plan',     send: '/plan\r' },
        { id: 'swarm',    label: '/swarm',    send: '/swarm ' },
        { id: 'compact',  label: '/compact',  send: '/compact\r' },
        { id: 'clear',    label: '/clear',    send: '/clear\r' },
        { id: 'usage',    label: '/usage',    send: '/usage\r' },
        { id: 'diff',     label: '/diff',     send: '/diff\r' },
        { id: 'agents',   label: '/agents',   send: '/agents\r' },
        { id: 'artifact', label: '/artifact', send: '/artifact\r' },
        { id: 'rewind',   label: '/rewind',   send: '/rewind\r' },
        { id: 'effort',   label: '/effort',   send: '/effort\r' },
        { id: 'config',   label: '/config',   send: '/config\r' },
        { id: 'tasks',    label: '/tasks',    send: '/tasks\r' },
        { id: 'resume',   label: '/resume',   send: '/resume\r' },
        { id: 'btw',      label: '/btw',      send: '/btw ' },
        { id: 'help',     label: '/help',     send: '/help\r' },
        { id: 'detach',   label: '/detach',   send: '/detach\r' },
        { id: 'exit',     label: '/exit',     send: '/exit\r' },
      ],
      templates: [
        { id: 'tpl-analyze', label: '分析这段代码的性能瓶颈',     send: '分析这段代码的性能瓶颈\r' },
        { id: 'tpl-review',  label: '审查改动，指出风险和测试点', send: '审查改动，指出风险和测试点\r' },
        { id: 'tpl-test',    label: '运行相关测试并修复失败项',   send: '运行相关测试并修复失败项\r' },
        { id: 'tpl-pr',      label: '写一份 PR 描述并列出测试点', send: '写一份 PR 描述并列出测试点\r' },
      ],
    },
  },

  {
    id: 'gemini',
    name: 'Gemini',
    icon: 'gemini',
    detect: ['gemini', 'gemini-cli'],
    builtin: true,
    createdAt: 0,
    fixtures: [
      ARROW_PAD,
      { id: 'shift-tab', label: 'Shift+Tab', send: '\x1b[Z', color: 'accent', popup: { label: 'Ctrl+Y', send: '\x19' } },
      { id: 'ctrl-y',    label: 'Ctrl+Y',    send: '\x19',   color: 'orange', popup: { label: 'Ctrl+O', send: '\x0f' } },
      { id: 'ctrl-x',    label: 'Ctrl+X',    send: '\x18',                    popup: { label: 'Ctrl+T', send: '\x14' } },
      { id: 'newline',   label: '\\↵',       send: '\\\r',                    popup: { label: 'Ctrl+L', send: '\x0c' } },
    ],
    tabs: [
      { key: 'common',    name: '常用' },
      { key: 'keys',      name: '按键' },
      { key: 'slash',     name: 'Slash' },
      { key: 'templates', name: '模板' },
    ],
    defaultItems: {
      common: [],
      keys: [
        { id: 'esc',       label: 'Esc',       send: '\x1b',    popup: { label: 'Esc×2', writes: ['\x1b', '\x1b'] } },
        { id: 'esc-2',     label: 'Esc×2',     writes: ['\x1b', '\x1b'] },
        { id: 'ctrl-c',    label: 'C-c',       send: '\x03',    color: 'red' },
        { id: 'ctrl-y',    label: 'Ctrl+Y',    send: '\x19',    color: 'orange' },
        { id: 'ctrl-o',    label: 'Ctrl+O',    send: '\x0f' },
        { id: 'ctrl-x',    label: 'Ctrl+X',    send: '\x18' },
        { id: 'ctrl-t',    label: 'Ctrl+T',    send: '\x14' },
        { id: 'ctrl-l',    label: 'Ctrl+L',    send: '\x0c' },
        { id: 'shift-tab', label: 'Shift+Tab', send: '\x1b[Z' },
        { id: 'newline',   label: '\\↵ 换行',  send: '\\\r' },
        { id: 'help-q',    label: '? 快捷键',  send: '?' },
        { id: 'shell',     label: '! Shell',   send: '!' },
        { id: 'mention',   label: '@ 文件',    send: '@' },
        { id: 'enter',     label: 'Enter',     send: '\r',      modeAware: true },
      ],
      slash: [
        { id: 'help',     label: '/help',     send: '/help\r' },
        { id: 'clear',    label: '/clear',    send: '/clear\r' },
        { id: 'compress', label: '/compress', send: '/compress\r' },
        { id: 'model',    label: '/model',    send: '/model\r' },
        { id: 'memory',   label: '/memory',   send: '/memory\r' },
        { id: 'stats',    label: '/stats',    send: '/stats\r' },
        { id: 'tools',    label: '/tools',    send: '/tools\r' },
        { id: 'chat',     label: '/chat',     send: '/chat\r' },
        { id: 'mcp',      label: '/mcp',      send: '/mcp\r' },
        { id: 'quit',     label: '/quit',     send: '/quit\r' },
      ],
      templates: [
        { id: 'tpl-analyze', label: '分析这段代码的性能瓶颈',     send: '分析这段代码的性能瓶颈\r' },
        { id: 'tpl-tdd',     label: '用 TDD 实现这个功能',        send: '用 TDD 实现这个功能\r' },
        { id: 'tpl-test',    label: '运行相关测试并修复失败项',   send: '运行相关测试并修复失败项\r' },
        { id: 'tpl-pr',      label: '写一份 PR 描述并列出测试点', send: '写一份 PR 描述并列出测试点\r' },
      ],
    },
  },

  {
    id: 'opencode',
    name: 'OpenCode',
    icon: 'opencode',
    detect: ['opencode', 'opencode2', 'open-code'],
    builtin: true,
    createdAt: 0,
    fixtures: [
      ARROW_PAD,
      { id: 'ctrl-p',    label: 'Ctrl+P',    send: '\x10',      color: 'accent', popup: { label: 'Esc×2', writes: ['\x1b', '\x1b'] } },
      { id: 'cx-n',      label: 'C-x n',     send: '\x18n',                      popup: { label: 'C-x l', send: '\x18l' } },
      { id: 'cx-b',      label: 'C-x b',     send: '\x18b',                      popup: { label: 'C-x c', send: '\x18c' } },
      { id: 'alt-enter', label: 'Alt+Enter', send: '\x1b[13;3u', modeAware: true, popup: { label: 'C-x u', send: '\x18u' } },
    ],
    tabs: [
      { key: 'common',    name: '常用' },
      { key: 'keys',      name: '按键' },
      { key: 'slash',     name: 'Slash' },
      { key: 'templates', name: '模板' },
    ],
    defaultItems: {
      common: [],
      keys: [
        { id: 'esc',       label: 'Esc',       send: '\x1b',      popup: { label: 'Esc×2', writes: ['\x1b', '\x1b'] } },
        { id: 'esc-2',     label: 'Esc×2',     writes: ['\x1b', '\x1b'] },
        { id: 'ctrl-c',    label: 'C-c',       send: '\x03',      color: 'red' },
        { id: 'ctrl-p',    label: 'Ctrl+P',    send: '\x10' },
        { id: 'cx-n',      label: 'C-x n',     send: '\x18n' },
        { id: 'cx-l',      label: 'C-x l',     send: '\x18l' },
        { id: 'cx-b',      label: 'C-x b',     send: '\x18b' },
        { id: 'cx-c',      label: 'C-x c',     send: '\x18c' },
        { id: 'cx-u',      label: 'C-x u',     send: '\x18u' },
        { id: 'cx-q',      label: 'C-x q',     send: '\x18q' },
        { id: 'alt-enter', label: 'Alt+Enter', send: '\x1b[13;3u', modeAware: true, popup: { label: 'Ctrl+J', send: '\n' } },
        { id: 'tab',       label: 'Tab',       send: '\t',        popup: { label: '⇧Tab', send: '\x1b[Z' } },
        { id: 'mention',   label: '@ 文件',    send: '@' },
        { id: 'shell',     label: '! 命令',    send: '!' },
      ],
      slash: [
        { id: 'models',    label: '/models',    send: '/models\r' },
        { id: 'undo',      label: '/undo',      send: '/undo\r' },
        { id: 'compact',   label: '/compact',   send: '/compact\r' },
        { id: 'add',       label: '/add',       send: '/add ' },
        { id: 'diff',      label: '/diff',      send: '/diff\r' },
        { id: 'clear',     label: '/clear',     send: '/clear\r' },
        { id: 'help',      label: '/help',      send: '/help\r' },
        { id: 'drop',      label: '/drop',      send: '/drop ' },
        { id: 'test',      label: '/test',      send: '/test\r' },
        { id: 'architect', label: '/architect', send: '/architect\r' },
        { id: 'ask',       label: '/ask',       send: '/ask ' },
        { id: 'exit',      label: '/exit',      send: '/exit\r' },
      ],
      templates: [
        { id: 'tpl-analyze',  label: '分析这段代码的性能瓶颈',     send: '分析这段代码的性能瓶颈\r' },
        { id: 'tpl-review',   label: '审查改动，指出风险和测试点', send: '审查改动，指出风险和测试点\r' },
        { id: 'tpl-test',     label: '运行相关测试并修复失败项',   send: '运行相关测试并修复失败项\r' },
        { id: 'tpl-refactor', label: '帮我重构，保持接口不变',     send: '帮我重构，保持接口不变\r' },
      ],
    },
  },

  {
    id: 'agent',
    name: 'AI Agent',
    icon: 'bot',
    detect: [
      'aider', 'dsh', 'dsh-tui', 'qoder', 'qodercli', 'qoder-cn',
      'cursor-agent', 'goose', 'amp', 'kiro', 'kiro-cli', 'cline',
      'kimi', 'kimi-code', 'qwen-code', 'trae', 'traecli',
    ],
    builtin: true,
    createdAt: 0,
    fixtures: [
      ARROW_PAD,
      { id: 'shift-tab', label: 'Shift+Tab', send: '\x1b[Z', color: 'accent', popup: { label: 'Esc×2', writes: ['\x1b', '\x1b'] } },
      { id: 'ctrl-o',    label: 'Ctrl+O',    send: '\x0f',   color: 'orange', popup: { label: 'Ctrl+R', send: '\x12' } },
      { id: 'ctrl-j',    label: 'Ctrl+J',    send: '\n',                      popup: { label: '⌥↵', send: '\x1b[13;3u', modeAware: true } },
      { id: 'ctrl-c',    label: 'C-c',       send: '\x03',   color: 'red',    popup: { label: 'C-d', send: '\x04' } },
    ],
    tabs: [
      { key: 'common',    name: '常用' },
      { key: 'keys',      name: '按键' },
      { key: 'slash',     name: 'Slash' },
      { key: 'templates', name: '模板' },
    ],
    defaultItems: {
      common: [],
      keys: [
        { id: 'esc',       label: 'Esc',       send: '\x1b',      popup: { label: 'Esc×2', writes: ['\x1b', '\x1b'] } },
        { id: 'esc-2',     label: 'Esc×2',     writes: ['\x1b', '\x1b'] },
        { id: 'ctrl-c',    label: 'C-c',       send: '\x03',      color: 'red' },
        { id: 'shift-tab', label: 'Shift+Tab', send: '\x1b[Z' },
        { id: 'ctrl-j',    label: 'Ctrl+J',    send: '\n' },
        { id: 'alt-enter', label: 'Alt+Enter', send: '\x1b[13;3u', modeAware: true },
        { id: 'ctrl-o',    label: 'Ctrl+O',    send: '\x0f' },
        { id: 'ctrl-r',    label: 'Ctrl+R',    send: '\x12' },
        { id: 'ctrl-l',    label: 'Ctrl+L',    send: '\x0c' },
        { id: 'tab',       label: 'Tab',       send: '\t' },
        { id: 'mention',   label: '@ 文件',    send: '@' },
        { id: 'shell',     label: '! 命令',    send: '!' },
        { id: 'help-q',    label: '? 帮助',    send: '?' },
        { id: 'enter',     label: 'Enter',     send: '\r',        modeAware: true },
      ],
      slash: [
        { id: 'help',    label: '/help',    send: '/help\r' },
        { id: 'clear',   label: '/clear',   send: '/clear\r' },
        { id: 'compact', label: '/compact', send: '/compact\r' },
        { id: 'model',   label: '/model',   send: '/model\r' },
        { id: 'diff',    label: '/diff',    send: '/diff\r' },
        { id: 'undo',    label: '/undo',    send: '/undo\r' },
        { id: 'add',     label: '/add',     send: '/add ' },
        { id: 'exit',    label: '/exit',    send: '/exit\r' },
      ],
      templates: [
        { id: 'tpl-analyze',  label: '分析这段代码的性能瓶颈',     send: '分析这段代码的性能瓶颈\r' },
        { id: 'tpl-review',   label: '审查改动，指出风险和测试点', send: '审查改动，指出风险和测试点\r' },
        { id: 'tpl-test',     label: '运行相关测试并修复失败项',   send: '运行相关测试并修复失败项\r' },
        { id: 'tpl-refactor', label: '帮我重构，保持接口不变',     send: '帮我重构，保持接口不变\r' },
      ],
    },
  },

  {
    id: 'tmux',
    name: 'tmux',
    icon: 'columns-3',
    detect: ['tmux'],
    builtin: true,
    createdAt: 0,
    fixtures: [
      ARROW_PAD,
      { id: 'copy-mode', label: 'C-b [', send: '\x02[',   color: 'accent', popup: { label: 'C-b ]', send: '\x02]' } },
      { id: 'pgup',      label: 'PgUp',  send: '\x1b[5~', repeatable: true, popup: { label: 'PgDn', send: '\x1b[6~' } },
      { id: 'zoom',      label: 'C-b z', send: '\x02z',                    popup: { label: 'C-b o', send: '\x02o' } },
      { id: 'quit',      label: 'q',     send: 'q',      color: 'red',    popup: { label: 'Space', send: ' ' } },
    ],
    tabs: [
      { key: 'common',    name: '常用' },
      { key: 'keys',      name: '按键' },
      { key: 'commands',  name: '命令' },
      { key: 'templates', name: '模板' },
    ],
    defaultItems: {
      common: [],
      keys: [
        { id: 'cb-copy',   label: 'C-b [', send: '\x02[',   color: 'accent' },
        { id: 'cb-paste',  label: 'C-b ]', send: '\x02]' },
        { id: 'cb-zoom',   label: 'C-b z', send: '\x02z' },
        { id: 'cb-split-h', label: 'C-b %', send: '\x02%' },
        { id: 'cb-split-v', label: 'C-b "', send: '\x02"' },
        { id: 'cb-next-p', label: 'C-b o', send: '\x02o' },
        { id: 'cb-new-w',  label: 'C-b c', send: '\x02c' },
        { id: 'cb-next-w', label: 'C-b n', send: '\x02n',   popup: { label: 'C-b p', send: '\x02p' } },
        { id: 'cb-prev-w', label: 'C-b p', send: '\x02p' },
        { id: 'cb-list-w', label: 'C-b w', send: '\x02w' },
        { id: 'cb-detach', label: 'C-b d', send: '\x02d' },
        { id: 'pgup',      label: 'PgUp',  send: '\x1b[5~', repeatable: true },
        { id: 'pgdn',      label: 'PgDn',  send: '\x1b[6~', repeatable: true },
        { id: 'space',     label: 'Space', send: ' ' },
        { id: 'q',         label: 'q',     send: 'q',     color: 'red' },
        { id: 'search',    label: '/',     send: '/',     popup: { label: '?', send: '?' } },
      ],
      commands: [
        { id: 'tmux-ls',    label: 'tmux ls',    send: 'tmux ls\r' },
        { id: 'tmux-new',   label: 'tmux new',   send: 'tmux new -s ' },
        { id: 'tmux-panes', label: 'list-panes', send: 'tmux list-panes\r' },
        { id: 'tmux-cap',   label: 'capture',    send: 'tmux capture-pane -p\r' },
      ],
      templates: [
        { id: 'tpl-split-h', label: '水平分屏', send: '\x02"' },
        { id: 'tpl-split-v', label: '垂直分屏', send: '\x02%' },
        { id: 'tpl-zoom',    label: '切换全屏', send: '\x02z' },
      ],
    },
  },

  {
    id: 'vim',
    name: 'Vim',
    icon: 'edit',
    detect: ['vim', 'nvim', 'lazyvim', 'vi', 'hx', 'helix', 'nano'],
    builtin: true,
    createdAt: 0,
    fixtures: [
      { id: 'esc',   label: 'Esc',    send: '\x1b', color: 'red',   size: 'wide', popup: { label: 'Esc×2', writes: ['\x1b', '\x1b'] } },
      ARROW_PAD,
      { id: 'saves', label: 'Ctrl+S', send: '\x13', color: 'green',               popup: { label: ':q!', send: ':q!\r' } },
      { id: 'write', label: ':w',     send: ':w\r',                               popup: { label: ':wq', send: ':wq\r' } },
    ],
    tabs: [
      { key: 'common',   name: '常用' },
      { key: 'keys',     name: '按键' },
      { key: 'commands', name: '命令' },
      { key: 'motion',   name: '移动' },
    ],
    defaultItems: {
      common: [],
      keys: [
        { id: 'i',      label: 'i',   send: 'i' },
        { id: 'v',      label: 'v',   send: 'v',    popup: { label: 'V', send: 'V' } },
        { id: 'V',      label: 'V',   send: 'V' },
        { id: 'ctrl-v', label: 'C-v', send: '\x16' },
        { id: 'u',      label: 'u',   send: 'u',    popup: { label: 'C-r', send: '\x12' } },
        { id: 'ctrl-r', label: 'C-r', send: '\x12' },
        { id: 'ctrl-w', label: 'C-w', send: '\x17' },
        { id: 'ctrl-d', label: 'C-d', send: '\x04', popup: { label: 'C-u', send: '\x15' } },
        { id: 'ctrl-u', label: 'C-u', send: '\x15' },
        { id: 'a',      label: 'a',   send: 'a' },
        { id: 'o',      label: 'o',   send: 'o' },
        { id: 'x',      label: 'x',   send: 'x' },
        { id: 'dd',     label: 'dd',  send: 'dd' },
        { id: 'yy',     label: 'yy',  send: 'yy' },
        { id: 'p',      label: 'p',   send: 'p' },
        { id: 'dot',    label: '.',   send: '.' },
        { id: 'star',   label: '*',   send: '*' },
      ],
      commands: [
        { id: 'w',     label: ':w',      send: ':w\r' },
        { id: 'wq',    label: ':wq',     send: ':wq\r' },
        { id: 'quit',  label: ':q!',     send: ':q!\r' },
        { id: 'qa',    label: ':qa',     send: ':qa\r' },
        { id: 'subst', label: ':%s/',    send: ':%s/' },
        { id: 'setnu', label: ':set nu', send: ':set nu\r' },
        { id: 'edit',  label: ':e ',     send: ':e ' },
        { id: 'bn',    label: ':bn',     send: ':bn\r' },
        { id: 'bp',    label: ':bp',     send: ':bp\r' },
      ],
      motion: [
        { id: 'gg',     label: 'gg', send: 'gg' },
        { id: 'G',      label: 'G',  send: 'G' },
        { id: 'slash',  label: '/',  send: '/' },
        { id: 'n',      label: 'n',  send: 'n', popup: { label: 'N', send: 'N' } },
        { id: 'N',      label: 'N',  send: 'N' },
        { id: 'h',      label: 'h',  send: 'h' },
        { id: 'j',      label: 'j',  send: 'j' },
        { id: 'k',      label: 'k',  send: 'k' },
        { id: 'l',      label: 'l',  send: 'l' },
        { id: 'w',      label: 'w',  send: 'w' },
        { id: 'b',      label: 'b',  send: 'b' },
        { id: 'e',      label: 'e',  send: 'e' },
        { id: 'zero',   label: '0',  send: '0' },
        { id: 'dollar', label: '$',  send: '$' },
        { id: 'pct',    label: '%',  send: '%' },
      ],
    },
  },

  {
    id: 'lazygit',
    name: 'Lazygit',
    icon: 'git-branch',
    detect: ['lazygit', 'tig', 'gitui'],
    builtin: true,
    createdAt: 0,
    fixtures: [
      ARROW_PAD,
      { id: 'space',  label: 'Space',  send: ' ',  color: 'accent', popup: { label: 'a 全选', send: 'a' } },
      { id: 'enter',  label: 'Enter',  send: '\r',                  popup: { label: 'Tab',    send: '\t' } },
      { id: 'commit', label: 'c 提交', send: 'c',                   popup: { label: 'P 推送', send: 'P' } },
      { id: 'quit',   label: 'q',      send: 'q',  color: 'red',    popup: { label: '? 帮助', send: '?' } },
    ],
    tabs: [
      { key: 'common',   name: '常用' },
      { key: 'actions',  name: '操作' },
      { key: 'panels',   name: '面板' },
      { key: 'commands', name: '命令' },
    ],
    defaultItems: {
      common: [],
      actions: [
        { id: 'stage',     label: 'Space 暂存', send: ' ',  popup: { label: 'a 全选', send: 'a' } },
        { id: 'stage-all', label: 'a 全选',     send: 'a' },
        { id: 'commit',    label: 'c 提交',     send: 'c',  popup: { label: 'A amend', send: 'A' } },
        { id: 'diff',      label: 'd diff/丢弃', send: 'd' },
        { id: 'push',      label: 'P 推送',     send: 'P',  popup: { label: 'p 拉取', send: 'p' } },
        { id: 'pull',      label: 'p 拉取',     send: 'p' },
        { id: 'undo',      label: 'z 撤销',     send: 'z',  popup: { label: 'Z 重做', send: 'Z' } },
        { id: 'redo',      label: 'Z 重做',     send: 'Z' },
        { id: 'prev-tab',  label: '[ 上页',     send: '[',  popup: { label: '] 下页', send: ']' } },
        { id: 'next-tab',  label: '] 下页',     send: ']' },
        { id: 'search',    label: '/ 搜索',     send: '/' },
        { id: 'help',      label: '? 帮助',     send: '?' },
        { id: 'quit',      label: 'q 退出',     send: 'q',  color: 'red' },
      ],
      panels: [
        { id: 'p1',         label: '1 状态',    send: '1' },
        { id: 'p2',         label: '2 文件',    send: '2' },
        { id: 'p3',         label: '3 分支',    send: '3' },
        { id: 'p4',         label: '4 提交',    send: '4' },
        { id: 'p5',         label: '5 暂存',    send: '5' },
        { id: 'stab',       label: 'Shift+Tab', send: '\x1b[Z' },
        { id: 'new-branch', label: 'n 新建',    send: 'n' },
        { id: 'merge',      label: 'M merge',   send: 'M' },
        { id: 'rebase',     label: 'R rebase',  send: 'R' },
      ],
      commands: [
        { id: 'git-status', label: 'git status',          send: 'git status\r' },
        { id: 'git-diff',   label: 'git diff',            send: 'git diff\r' },
        { id: 'git-log',    label: 'git log --oneline -20', send: 'git log --oneline -20\r' },
        { id: 'git-add-p',  label: 'git add -p',          send: 'git add -p\r' },
      ],
    },
  },

  {
    id: 'monitor',
    name: '监控/分页',
    icon: 'activity',
    detect: ['less', 'more', 'man', 'htop', 'btop', 'top', 'btm', 'fzf', 'k9s', 'watch', 'glances', 'nvitop'],
    builtin: true,
    createdAt: 0,
    fixtures: [
      ARROW_PAD,
      { id: 'space',  label: 'Space', send: ' ',       color: 'accent', popup: { label: 'PgUp', send: '\x1b[5~' } },
      { id: 'search', label: '/',     send: '/',                        popup: { label: 'n',    send: 'n' } },
      { id: 'pgdn',   label: 'PgDn',  send: '\x1b[6~', repeatable: true, popup: { label: 'G',   send: 'G' } },
      { id: 'quit',   label: 'q',     send: 'q',       color: 'red',    popup: { label: 'N',    send: 'N' } },
    ],
    tabs: [
      { key: 'common',   name: '常用' },
      { key: 'keys',     name: '按键' },
      { key: 'fkeys',    name: '功能键' },
      { key: 'commands', name: '命令' },
    ],
    defaultItems: {
      common: [],
      keys: [
        { id: 'q',          label: 'q',       send: 'q',       color: 'red' },
        { id: 'slash',      label: '/',       send: '/',       popup: { label: 'n', send: 'n' } },
        { id: 'n',          label: 'n',       send: 'n',       popup: { label: 'N', send: 'N' } },
        { id: 'N',          label: 'N',       send: 'N' },
        { id: 'space',      label: 'Space',   send: ' ' },
        { id: 'pgup',       label: 'PgUp',    send: '\x1b[5~', repeatable: true },
        { id: 'pgdn',       label: 'PgDn',    send: '\x1b[6~', repeatable: true },
        { id: 'g',          label: 'g',       send: 'g',       popup: { label: 'G', send: 'G' } },
        { id: 'G',          label: 'G',       send: 'G' },
        { id: 'tab',        label: 'Tab',     send: '\t',      popup: { label: '⇧Tab', send: '\x1b[Z' } },
        { id: 'shift-tab',  label: '⇧Tab',    send: '\x1b[Z' },
        { id: 'ctrl-j',     label: 'C-j',     send: '\n',      popup: { label: 'C-k', send: '\x0b' } },
        { id: 'ctrl-k',     label: 'C-k',     send: '\x0b' },
        { id: 'ctrl-space', label: 'C-Space', send: '\x00' },
        { id: 'ctrl-slash', label: 'C-/',     send: '\x1f' },
        { id: 'esc',        label: 'Esc',     send: '\x1b' },
      ],
      fkeys: [
        { id: 'f1',  label: 'F1',  send: '\x1bOP' },
        { id: 'f2',  label: 'F2',  send: '\x1bOQ' },
        { id: 'f3',  label: 'F3',  send: '\x1bOR' },
        { id: 'f4',  label: 'F4',  send: '\x1bOS' },
        { id: 'f5',  label: 'F5',  send: '\x1b[15~' },
        { id: 'f6',  label: 'F6',  send: '\x1b[17~' },
        { id: 'f7',  label: 'F7',  send: '\x1b[18~' },
        { id: 'f8',  label: 'F8',  send: '\x1b[19~' },
        { id: 'f9',  label: 'F9',  send: '\x1b[20~' },
        { id: 'f10', label: 'F10', send: '\x1b[21~' },
      ],
      commands: [
        { id: 'k9s-quit', label: ':q',    send: ':q\r' },
        { id: 'htop',     label: 'htop',  send: 'htop\r' },
        { id: 'btop',     label: 'btop',  send: 'btop\r' },
        { id: 'k9s',      label: 'k9s',   send: 'k9s\r' },
        { id: 'watch',    label: 'watch', send: 'watch -n 1 ' },
      ],
    },
  },

  {
    id: 'repl',
    name: 'REPL/数据库',
    icon: 'repl',
    detect: [
      'python', 'python3', 'python2', 'ipython',
      'node', 'nodejs', 'bun', 'deno',
      'psql', 'mysql', 'sqlite3', 'redis-cli', 'mongosh',
      'docker', 'kubectl', 'ssh', 'mosh',
    ],
    builtin: true,
    createdAt: 0,
    fixtures: [
      ARROW_PAD,
      { id: 'tab',      label: 'Tab',    send: '\t',       popup: { label: '⇧Tab', send: '\x1b[Z' } },
      { id: 'ctrl-d',   label: 'C-d',    send: '\x04',     color: 'orange', popup: { label: 'C-c', send: '\x03' } },
      { id: 'ctrl-r',   label: 'C-r',    send: '\x12',     popup: { label: 'C-l', send: '\x0c' } },
      { id: 'exit-cmd', label: 'exit()', send: 'exit()\r', popup: { label: '\\q', send: '\\q\r' } },
    ],
    tabs: [
      { key: 'common',    name: '常用' },
      { key: 'keys',      name: '按键' },
      { key: 'commands',  name: '命令' },
      { key: 'templates', name: '模板' },
    ],
    defaultItems: {
      common: [],
      keys: [
        { id: 'ctrl-d', label: 'C-d', send: '\x04', color: 'orange' },
        { id: 'ctrl-c', label: 'C-c', send: '\x03', color: 'red' },
        { id: 'ctrl-l', label: 'C-l', send: '\x0c' },
        { id: 'ctrl-r', label: 'C-r', send: '\x12' },
        { id: 'tab',    label: 'Tab', send: '\t',   popup: { label: '⇧Tab', send: '\x1b[Z' } },
        { id: 'ctrl-a', label: 'C-a', send: '\x01', popup: { label: 'C-e', send: '\x05' } },
        { id: 'ctrl-e', label: 'C-e', send: '\x05' },
        { id: 'ssh-esc', label: '~.', send: '\r~.' },
        { id: 'esc',    label: 'Esc', send: '\x1b' },
      ],
      commands: [
        { id: 'exit-fn',   label: 'exit()',    send: 'exit()\r' },
        { id: 'psql-quit', label: '\\q',       send: '\\q\r' },
        { id: 'tables',    label: '.tables',   send: '.tables\r' },
        { id: 'docker-ps', label: 'docker ps', send: 'docker ps\r' },
        { id: 'k-pods',    label: 'k get pods', send: 'kubectl get pods\r' },
        { id: 'psql-dt',   label: '\\dt',      send: '\\dt\r' },
        { id: 'help-fn',   label: 'help()',    send: 'help()\r' },
      ],
      templates: [
        { id: 'tpl-sql',    label: 'SELECT * FROM  LIMIT 20;', send: 'SELECT * FROM  LIMIT 20;' },
        { id: 'tpl-docker', label: 'docker ps -a',             send: 'docker ps -a\r' },
        { id: 'tpl-k8s',    label: 'kubectl get pods -A',      send: 'kubectl get pods -A\r' },
      ],
    },
  },
];

// ─── Storage Keys & Session Pin Store ────────────────────────────────────────

const LS_KEY = 'fab-scenes-v1';
const LS_PATCHES_KEY = 'fab-scene-patches-v1';

const BUILTIN_IDS = new Set(BUILTIN_SCENES.map(s => s.id));
const _pinnedScenes = new Map();

// ─── Agent / App Mapping Tables (aligned with lib/agent-status.js) ─────────

const AGENT_SCENE_MAP = Object.freeze({
  claude: 'claude',
  'claude-code': 'claude',
  claudecode: 'claude',
  'claude-agent-teams': 'claude',
  openclaude: 'claude',

  codex: 'codex',
  'codex-cli': 'codex',
  'openai-codex': 'codex',

  antigravity: 'antigravity',
  agy: 'antigravity',
  'antigravity-cli': 'antigravity',

  gemini: 'gemini',
  'gemini-cli': 'gemini',

  opencode: 'opencode',
  opencode2: 'opencode',
  'open-code': 'opencode',

  aider: 'agent',
  grok: 'agent',
  copilot: 'agent',
  'gh-copilot': 'agent',
  'github-copilot': 'agent',
  'mimo-code': 'agent',
  mimo: 'agent',
  ante: 'agent',
  trae: 'agent',
  traecli: 'agent',
  'trae-cli': 'agent',
  muse: 'agent',
  dsh: 'agent',
  'dsh-tui': 'agent',
  dst: 'agent',
  dsb: 'agent',
  deepseek: 'agent',
  'deepseek-harness': 'agent',
  qoder: 'agent',
  qodercli: 'agent',
  'qoder-cn': 'agent',
  qoderclicn: 'agent',
  qodercn: 'agent',
  zcode: 'agent',
  'zcode-cli': 'agent',
  pi: 'agent',
  omp: 'agent',
  'oh-my-pi': 'agent',
  'prime-agent': 'agent',
  goose: 'agent',
  amp: 'agent',
  kilo: 'agent',
  kilocode: 'agent',
  kiro: 'agent',
  'kiro-cli': 'agent',
  crush: 'agent',
  charm: 'agent',
  aug: 'agent',
  auggie: 'agent',
  autohand: 'agent',
  'autohand-code': 'agent',
  cline: 'agent',
  codebuff: 'agent',
  freebuff: 'agent',
  'command-code': 'agent',
  continue: 'agent',
  cn: 'agent',
  'continue-cli': 'agent',
  cursor: 'agent',
  'cursor-agent': 'agent',
  droid: 'agent',
  factory: 'agent',
  'factory-droid': 'agent',
  kimi: 'agent',
  'kimi-code': 'agent',
  'kimi-cli': 'agent',
  'mistral-vibe': 'agent',
  vibe: 'agent',
  qwen: 'agent',
  'qwen-code': 'agent',
  rovo: 'agent',
  rovodev: 'agent',
  'rovo-dev': 'agent',
  hermes: 'agent',
  devin: 'agent',
  openclaw: 'agent',
  codebuddy: 'agent',
  cbc: 'agent',
  jcode: 'agent',
  roo: 'agent',
  roocode: 'agent',
  windsurf: 'agent',
});

const APP_KIND_SCENE_MAP = Object.freeze({
  editor: 'vim',
  git: 'lazygit',
  monitor: 'monitor',
  db: 'repl',
  container: 'repl',
  ssh: 'repl',
});

const RUNTIME_WRAPPERS = new Set([
  'node', 'nodejs', 'bun', 'deno', 'python', 'python3', 'python2',
  'uv', 'uvx', 'npx', 'bunx', 'tsx', 'ts-node', 'bash', 'zsh', 'sh', 'fish', 'dash', 'env',
]);

const TITLE_PATTERNS = [
  { sceneId: 'claude',      re: /(?:^|[\s|·(\[])(?:claude(?:\s+code|\s+agent\s+teams)?|openclaude)(?=$|[\s|·)\]:,])/i },
  { sceneId: 'codex',       re: /(?:^|[\s|·(\[])codex(?=$|[\s|·)\]:,])/i },
  { sceneId: 'antigravity', re: /(?:^|[\s|·(\[])(?:antigravity(?:\s+cli)?|agy)(?=$|[\s|·)\]:,])/i },
  { sceneId: 'gemini',      re: /(?:^|[\s|·(\[])gemini(?:\s+cli)?(?=$|[\s|·)\]:,])/i },
  { sceneId: 'opencode',    re: /(?:^|[\s|·(\[])(?:opencode2?|open-code)(?=$|[\s|·)\]:,])/i },
  { sceneId: 'agent',       re: /(?:^|[\s|·(\[])(?:aider|dsh(?:-tui)?|deepseek\s+harness|qoder(?:cli|cn|-cn)?|cursor(?:\s+agent)?|goose|amp|kilo(?:code)?|kiro(?:-cli)?|cline|devin|hermes|openclaw|codebuddy|zcode|autohand|codebuff|freebuff|crush|auggie|rovo(?:\s+dev|dev)?|mimo(?:-code|\s+code)|prime-agent|jcode|kimi(?:\s+code)?|qwen(?:-code|\s+code)?|trae(?:cli)?|grok|copilot|droid)(?=$|[\s|·)\]:,])/i },
  { sceneId: 'lazygit',     re: /(?:^|[\s|·(\[])(?:lazygit|tig|gitui)(?=$|[\s|·)\]:,])/i },
  { sceneId: 'vim',         re: /(?:^|[\s|·(\[])(?:neovim|nvim|lazyvim|vim|helix)(?=$|[\s|·)\]:,])/i },
  { sceneId: 'monitor',     re: /(?:^|[\s|·(\[])(?:htop|btop|glances|nvitop|k9s|less|fzf)(?=$|[\s|·)\]:,])/i },
  { sceneId: 'tmux',        re: /(?:^|[\s|·(\[])tmux(?=$|[\s|·)\]:,])/i },
];

// ─── Caching & Storage Helpers ──────────────────────────────────────────────

let _cachedRaw = null;
let _cachedPatchRaw = null;
let _cachedScenes = null;
let _cachedSortedScenes = null;

function _invalidateSceneCache() {
  _cachedRaw = null;
  _cachedPatchRaw = null;
  _cachedScenes = null;
  _cachedSortedScenes = null;
}

/**
 * Returns a deep clone of all builtin scenes to prevent accidental mutation.
 * @returns {Array<Object>}
 */
function getBuiltinScenes() {
  return JSON.parse(JSON.stringify(BUILTIN_SCENES));
}

function _readRawStorage(key) {
  try {
    return (typeof localStorage !== 'undefined' && localStorage.getItem(key)) || '';
  } catch (_) {
    return '';
  }
}

function _readCustomScenes() {
  try {
    const raw = _readRawStorage(LS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function saveCustomScenes(customs) {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(LS_KEY, JSON.stringify(customs));
  }
  _invalidateSceneCache();
}

function _readPatchesMap() {
  try {
    const raw = _readRawStorage(LS_PATCHES_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function _savePatchesMap(map) {
  if (typeof localStorage !== 'undefined') {
    const keys = Object.keys(map || {});
    if (keys.length === 0) {
      localStorage.removeItem(LS_PATCHES_KEY);
    } else {
      localStorage.setItem(LS_PATCHES_KEY, JSON.stringify(map));
    }
  }
  _invalidateSceneCache();
}

/**
 * Normalizes legacy shorthand tab keys ('cmd', 'tpl') against a scene's tabs.
 * @param {Object|null} scene
 * @param {string} key
 * @returns {string}
 */
function normalizeTabKey(scene, key) {
  if (key === 'cmd') {
    if (scene && Array.isArray(scene.tabs)) {
      const hasCommands = scene.tabs.some(t => t && t.key === 'commands');
      if (!hasCommands && scene.tabs.some(t => t && t.key === 'slash')) return 'slash';
    } else if (scene && scene.defaultItems && !scene.defaultItems.commands && scene.defaultItems.slash) {
      return 'slash';
    }
    return 'commands';
  }
  if (key === 'tpl') return 'templates';
  return key;
}

function _clonePatch(patch) {
  const out = { added: {}, hiddenIds: [] };
  if (!patch || typeof patch !== 'object') return out;
  if (patch.added && typeof patch.added === 'object') {
    for (const [k, list] of Object.entries(patch.added)) {
      if (Array.isArray(list)) {
        out.added[k] = list.map(it => Object.assign({}, it));
      }
    }
  }
  if (Array.isArray(patch.hiddenIds)) {
    out.hiddenIds = patch.hiddenIds.filter(Boolean).map(String);
  }
  return out;
}

/**
 * Reads the non-destructive delta patch for a scene.
 * @param {string} sceneId
 * @returns {{ added: Object<string, Array<Object>>, hiddenIds: Array<string> }}
 */
function getScenePatch(sceneId) {
  if (!sceneId) return { added: {}, hiddenIds: [] };
  const map = _readPatchesMap();
  return _clonePatch(map[sceneId]);
}

/**
 * Appends or updates an item in a scene's non-destructive delta patch.
 * @param {string} sceneId
 * @param {string} tabKey
 * @param {Object} item
 */
function patchSceneAddItem(sceneId, tabKey, item) {
  if (!sceneId || !tabKey || !item || !item.id || !item.label) return;
  const scenes = loadScenes();
  const scene = scenes.find(s => s.id === sceneId) || null;
  const normTab = normalizeTabKey(scene, tabKey);
  const map = _readPatchesMap();
  const patch = _clonePatch(map[sceneId]);
  patch.hiddenIds = patch.hiddenIds.filter(id => id !== item.id);
  const list = Array.isArray(patch.added[normTab]) ? patch.added[normTab] : [];
  const nextItem = Object.assign({}, item);
  const existingIdx = list.findIndex(it => it && it.id === nextItem.id);
  if (existingIdx >= 0) {
    list[existingIdx] = nextItem;
  } else {
    list.push(nextItem);
  }
  patch.added[normTab] = list;
  map[sceneId] = patch;
  _savePatchesMap(map);
}

/**
 * Marks an item id hidden in a scene's non-destructive delta patch.
 * @param {string} sceneId
 * @param {string} itemId
 */
function patchSceneHideItem(sceneId, itemId) {
  if (!sceneId || !itemId) return;
  const map = _readPatchesMap();
  const patch = _clonePatch(map[sceneId]);
  for (const [k, list] of Object.entries(patch.added)) {
    patch.added[k] = list.filter(it => it && it.id !== itemId);
    if (patch.added[k].length === 0) delete patch.added[k];
  }
  if (!patch.hiddenIds.includes(itemId)) {
    patch.hiddenIds.push(itemId);
  }
  map[sceneId] = patch;
  _savePatchesMap(map);
}

/**
 * Clears all delta patches for a scene, restoring its builtin/base definition.
 * @param {string} sceneId
 */
function resetScenePatch(sceneId) {
  if (!sceneId) return;
  const map = _readPatchesMap();
  if (!(sceneId in map)) return;
  delete map[sceneId];
  _savePatchesMap(map);
}

function _applyScenePatch(scene, rawPatch) {
  if (!rawPatch || typeof rawPatch !== 'object') return scene;
  const patch = _clonePatch(rawPatch);
  const hasAdded = Object.keys(patch.added).length > 0;
  const hiddenSet = new Set(patch.hiddenIds);
  if (!hasAdded && hiddenSet.size === 0) return scene;

  const cloned = JSON.parse(JSON.stringify(scene));
  if (Array.isArray(cloned.fixtures) && hiddenSet.size > 0) {
    cloned.fixtures = cloned.fixtures.filter(f => f && (f.type === 'arrow-pad' || !hiddenSet.has(f.id)));
  }
  cloned.defaultItems = cloned.defaultItems || {};

  // Repair/normalize any legacy 'cmd'/'tpl' buckets if present on custom scenes
  for (const rawKey of Object.keys(cloned.defaultItems)) {
    const normKey = normalizeTabKey(cloned, rawKey);
    if (normKey !== rawKey && Array.isArray(cloned.defaultItems[rawKey])) {
      const dest = Array.isArray(cloned.defaultItems[normKey]) ? cloned.defaultItems[normKey] : [];
      const seen = new Set(dest.map(it => it && it.id));
      for (const it of cloned.defaultItems[rawKey]) {
        if (it && !seen.has(it.id)) dest.push(it);
      }
      cloned.defaultItems[normKey] = dest;
      delete cloned.defaultItems[rawKey];
    }
  }

  if (hiddenSet.size > 0) {
    for (const k of Object.keys(cloned.defaultItems)) {
      if (Array.isArray(cloned.defaultItems[k])) {
        cloned.defaultItems[k] = cloned.defaultItems[k].filter(it => it && !hiddenSet.has(it.id));
      }
    }
  }

  for (const [rawTabKey, items] of Object.entries(patch.added)) {
    const tabKey = normalizeTabKey(cloned, rawTabKey);
    const dest = Array.isArray(cloned.defaultItems[tabKey]) ? cloned.defaultItems[tabKey] : [];
    const seenIds = new Set(dest.map(it => it && it.id));
    for (const item of items) {
      if (!item || !item.id || hiddenSet.has(item.id)) continue;
      if (!seenIds.has(item.id)) {
        dest.push(item);
        seenIds.add(item.id);
      }
    }
    cloned.defaultItems[tabKey] = dest;
  }

  return cloned;
}

function _ensureSceneCache() {
  const raw = _readRawStorage(LS_KEY);
  const patchRaw = _readRawStorage(LS_PATCHES_KEY);
  if (_cachedScenes && _cachedRaw === raw && _cachedPatchRaw === patchRaw) return;

  let customs = [];
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) customs = parsed;
    } catch (_) {
      customs = [];
    }
  }

  let patches = {};
  if (patchRaw) {
    try {
      const parsed = JSON.parse(patchRaw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) patches = parsed;
    } catch (_) {
      patches = {};
    }
  }

  // Merge builtins with custom overrides (custom wins on id conflict), then layer delta patches.
  const map = new Map();
  for (const b of BUILTIN_SCENES) {
    map.set(b.id, patches[b.id] ? _applyScenePatch(b, patches[b.id]) : b);
  }
  for (const c of customs) {
    if (c && c.id) {
      map.set(c.id, patches[c.id] ? _applyScenePatch(c, patches[c.id]) : c);
    }
  }
  _cachedScenes = Array.from(map.values());
  _cachedSortedScenes = [..._cachedScenes].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  _cachedRaw = raw;
  _cachedPatchRaw = patchRaw;
}

/**
 * Loads all scenes: builtins merged with custom overrides and non-destructive delta patches.
 * @returns {Array<Object>}
 */
function loadScenes() {
  _ensureSceneCache();
  return _cachedScenes;
}

/**
 * Adds a custom scene to localStorage persistence.
 * @param {Object} def - Scene definition (id and name required)
 * @throws {Error} if id or name is missing
 */
function addScene(def) {
  if (!def || !def.id) {
    throw new Error('Scene id is required');
  }
  if (!def.name) {
    throw new Error('Scene name is required');
  }

  const customs = _readCustomScenes();
  const newScene = Object.assign({}, def, {
    builtin: false,
    createdAt: Date.now(),
  });

  const idx = customs.findIndex(s => s.id === newScene.id);
  const updated = idx >= 0
    ? [...customs.slice(0, idx), newScene, ...customs.slice(idx + 1)]
    : [...customs, newScene];

  saveCustomScenes(updated);
}

/**
 * Deletes a custom scene from localStorage.
 * @param {string} id - Scene id to delete
 * @throws {Error} if the scene is a builtin
 */
function deleteScene(id) {
  if (BUILTIN_IDS.has(id)) {
    throw new Error(`Cannot delete builtin scene: ${id}`);
  }

  const customs = _readCustomScenes();
  saveCustomScenes(customs.filter(s => s.id !== id));
}

// ─── Command Parsing & Scene Matching ────────────────────────────────────────

function _tokenizeCommand(cmd) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(cmd)) !== null) {
    const tok = m[1] ?? m[2] ?? m[3] ?? '';
    if (tok) tokens.push(tok);
    if (tokens.length >= 12) break;
  }
  return tokens;
}

function _tokenBasename(token) {
  if (!token) return '';
  const cleaned = String(token).trim().replace(/^["']|["']$/g, '');
  const parts = cleaned.split(/[\\/]+/).filter(Boolean);
  const last = parts.length ? parts[parts.length - 1] : '';
  return last.replace(/^-+/, '').replace(/\.exe$/i, '').toLowerCase();
}

function _extractCommandExecutable(cmd) {
  if (!cmd || typeof cmd !== 'string') return '';
  const tokens = _tokenizeCommand(cmd);
  if (tokens.length === 0) return '';
  for (let i = 0; i < tokens.length; i++) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) continue;
    const base = _tokenBasename(tokens[i]);
    if (base === 'env' || base === 'sudo' || base === 'command' || base === 'exec') {
      continue;
    }
    return base;
  }
  return _tokenBasename(tokens[0]);
}

function _extractWrappedCommand(tokens) {
  if (!tokens || tokens.length < 2) return '';
  let idx = 0;
  while (idx < tokens.length) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx])) { idx++; continue; }
    const b = _tokenBasename(tokens[idx]);
    if (b === 'env' || b === 'sudo' || b === 'command' || b === 'exec') { idx++; continue; }
    break;
  }
  if (idx >= tokens.length) return '';
  const firstBase = _tokenBasename(tokens[idx]);
  if (!RUNTIME_WRAPPERS.has(firstBase)) return '';

  let skipNext = false;
  for (let i = idx + 1; i < Math.min(tokens.length, 8); i++) {
    const tok = tokens[i];
    if (skipNext) { skipNext = false; continue; }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok) || tok === '--') continue;
    if (tok === '-m' || tok === '--module') {
      const mod = tokens[i + 1];
      return mod ? _tokenBasename(mod.replace(/\.(?:m?js|cjs|tsx?|mts|py|sh|rb)$/i, '')) : '';
    }
    if (tok === '-e' || tok === '-c') return '';
    if (tok === '-r' || tok === '--require' || tok === '--import' || tok === '--loader' || tok === '--profile') {
      skipNext = true;
      continue;
    }
    if (tok.startsWith('-')) continue;
    if (/@anthropic-ai\/claude-code/i.test(tok)) return 'claude-code';
    if (/@openai\/codex/i.test(tok)) return 'codex';
    if (/@google\/gemini-cli/i.test(tok)) return 'gemini-cli';
    if (/@deepseek-ai\/dsh/i.test(tok)) return 'dsh';
    return _tokenBasename(tok.replace(/\.(?:m?js|cjs|tsx?|mts|py|sh|rb)$/i, ''));
  }
  return '';
}

function _escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function _patternMatchesToken(token, pat) {
  if (!token || !pat) return false;
  const normPat = String(pat).trim().toLowerCase();
  if (!normPat) return false;
  if (/\s/.test(normPat)) return false;
  const re = new RegExp(`^${_escapeRegex(normPat)}(?:$|[.\\d-])`);
  return re.test(token);
}

/**
 * Finds the best matching scene id for a given command string.
 * Parses the executable basename and matches exact or versioned boundaries (^pat(?:$|[.\d-])).
 * @param {string} cmd - Command string to match against scene detect patterns
 * @param {Array<Object>} [scenes] - Scenes to search (from loadScenes())
 * @returns {string} Matched scene id, or 'terminal' as fallback
 */
function matchScene(cmd, scenes) {
  let sorted;
  if (!scenes || scenes === _cachedScenes) {
    _ensureSceneCache();
    sorted = _cachedSortedScenes;
  } else {
    sorted = [...scenes].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  const execBase = _extractCommandExecutable(cmd);
  if (!execBase) return 'terminal';

  // If the command is a runtime wrapper launching an identifiable target (e.g. npx @openai/codex),
  // match the wrapped target first before matching the wrapper itself.
  const tokens = _tokenizeCommand(cmd);
  const wrappedTarget = _extractWrappedCommand(tokens);
  if (wrappedTarget) {
    for (const s of sorted) {
      if (!s.detect || s.detect.length === 0) continue;
      for (const pat of s.detect) {
        if (_patternMatchesToken(wrappedTarget, pat)) {
          return s.id;
        }
      }
    }
  }

  for (const s of sorted) {
    if (!s.detect || s.detect.length === 0) continue;
    for (const pat of s.detect) {
      if (_patternMatchesToken(execBase, pat)) {
        return s.id;
      }
    }
  }

  return 'terminal';
}

// ─── Session-scoped Pane Pinning & Authoritative Multi-signal Resolution ─────

/**
 * Gets the manually pinned scene id for a paneKey in this browser session.
 * @param {string} paneKey
 * @returns {string|null}
 */
function getPinnedScene(paneKey) {
  if (!paneKey) return null;
  return _pinnedScenes.get(String(paneKey)) || null;
}

/**
 * Sets or clears the manually pinned scene id for a paneKey in this browser session.
 * @param {string} paneKey
 * @param {string|null} sceneId
 * @returns {string|null}
 */
function setPinnedScene(paneKey, sceneId) {
  if (!paneKey) return null;
  const key = String(paneKey);
  if (!sceneId) {
    _pinnedScenes.delete(key);
    return null;
  }
  const val = String(sceneId);
  _pinnedScenes.set(key, val);
  return val;
}

function _mapAgentKeyToScene(raw, scenes) {
  if (!raw || typeof raw !== 'string') return '';
  const clean = raw.trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (!clean) return '';

  // Allow user custom scenes with detect patterns matching the agent name to win
  const customOnly = scenes.filter(s => !s.builtin && (s.createdAt || 0) > 0);
  if (customOnly.length > 0) {
    const customHit = matchScene(clean, customOnly);
    if (customHit !== 'terminal') return customHit;
  }

  const mapped = AGENT_SCENE_MAP[clean];
  if (mapped && scenes.some(s => s.id === mapped)) return mapped;
  return '';
}

function _matchTitleToScene(title, scenes) {
  if (!title || typeof title !== 'string') return '';
  const cleaned = title.replace(/^[\s\u2800-\u28FF✳✶✻✽✦✧✺✹✸✷✵✴⏸⚠❓✋🔔🔐✓✔✅✗✘❌⨯⏹⊘·•›>\-|:]+/u, '').trim();
  if (!cleaned) return '';

  for (const { sceneId, re } of TITLE_PATTERNS) {
    if (re.test(cleaned) && scenes.some(s => s.id === sceneId)) {
      return sceneId;
    }
  }

  // Also check custom scene detect patterns on word tokens from title (preserving vi safety)
  const words = cleaned.toLowerCase().split(/[\s:/|()[\],]+/).filter(Boolean);
  const customOnly = scenes.filter(s => !s.builtin);
  for (const s of customOnly) {
    if (!s.detect || s.detect.length === 0) continue;
    for (const pat of s.detect) {
      if (words.some(w => _patternMatchesToken(w, pat))) {
        return s.id;
      }
    }
  }
  return '';
}

/**
 * Resolves the active scene and provenance from multi-signal pane context.
 * Priority: pinned -> agentInfo (agentType / appKind) -> paneInMode (tmux)
 * -> command (or wrapper + title) -> isAlternateScreen (monitor) -> 'terminal'.
 *
 * @param {Object} [ctx]
 * @param {Array<Object>} [scenes]
 * @returns {{ sceneId: string, source: 'pinned'|'agent'|'tmux-mode'|'command'|'title'|'alt-screen'|'fallback', pinned: boolean }}
 */
function resolveScene(ctx, scenes) {
  const input = ctx && typeof ctx === 'object' ? ctx : {};
  const list = Array.isArray(scenes) && scenes.length ? scenes : loadScenes();
  const validId = id => Boolean(id && list.some(s => s.id === id));

  // 1. Pinned override for this paneKey
  const pinnedCandidate = input.pinnedScene || (input.paneKey ? getPinnedScene(input.paneKey) : null);
  if (validId(pinnedCandidate)) {
    return { sceneId: pinnedCandidate, source: 'pinned', pinned: true };
  }

  // 2. Authoritative AgentStatus signal (40+ agents & tool appKinds)
  const agentInfo = input.agentInfo;
  if (agentInfo && typeof agentInfo === 'object') {
    const byAgent = _mapAgentKeyToScene(agentInfo.agentType, list);
    if (validId(byAgent)) {
      return { sceneId: byAgent, source: 'agent', pinned: false };
    }
    const rawKind = String(agentInfo.appKind || '').trim().toLowerCase();
    const byKindAgent = _mapAgentKeyToScene(rawKind, list);
    if (validId(byKindAgent)) {
      return { sceneId: byKindAgent, source: 'agent', pinned: false };
    }
    const byToolKind = APP_KIND_SCENE_MAP[rawKind];
    if (validId(byToolKind)) {
      return { sceneId: byToolKind, source: 'agent', pinned: false };
    }
  }

  // 3. tmux copy-mode / choice mode
  if (input.paneInMode) {
    if (validId('tmux')) {
      return { sceneId: 'tmux', source: 'tmux-mode', pinned: false };
    }
  }

  // 4 & 5. Command executable match & runtime wrapper + title fallback
  const command = typeof input.command === 'string' ? input.command : '';
  const execBase = _extractCommandExecutable(command);
  const isWrapper = !execBase || RUNTIME_WRAPPERS.has(execBase);

  if (!isWrapper) {
    const cmdScene = matchScene(command, list);
    if (cmdScene !== 'terminal' && validId(cmdScene)) {
      return { sceneId: cmdScene, source: 'command', pinned: false };
    }
  } else {
    // Check explicit wrapped target first (e.g. `npx @openai/codex` -> 'codex')
    const wrappedTarget = _extractWrappedCommand(_tokenizeCommand(command));
    if (wrappedTarget) {
      const wrappedScene = matchScene(wrappedTarget, list);
      if (wrappedScene !== 'terminal' && validId(wrappedScene)) {
        return { sceneId: wrappedScene, source: 'command', pinned: false };
      }
    }
    // Check title before falling back to generic wrapper REPL (e.g. node running Claude Code)
    const titleScene = _matchTitleToScene(input.title, list);
    if (titleScene && titleScene !== 'terminal' && validId(titleScene)) {
      return { sceneId: titleScene, source: 'title', pinned: false };
    }
    if (execBase) {
      const wrapperScene = matchScene(command, list);
      if (wrapperScene !== 'terminal' && validId(wrapperScene)) {
        return { sceneId: wrapperScene, source: 'command', pinned: false };
      }
    }
  }

  // Fallback for python/node appKind when no command/title gave a more specific scene
  if (agentInfo && typeof agentInfo === 'object') {
    const rawKind = String(agentInfo.appKind || '').trim().toLowerCase();
    if ((rawKind === 'python' || rawKind === 'node') && validId('repl')) {
      return { sceneId: 'repl', source: 'agent', pinned: false };
    }
  }

  // 6. Alternate screen buffer fallback (pagers / fullscreen TUIs)
  if (input.isAlternateScreen && validId('monitor')) {
    return { sceneId: 'monitor', source: 'alt-screen', pinned: false };
  }

  // 7. Shell fallback
  return { sceneId: 'terminal', source: 'fallback', pinned: false };
}

/**
 * Convenience helper returning only the resolved sceneId string.
 * @param {Object} [ctx]
 * @param {Array<Object>} [scenes]
 * @returns {string}
 */
function resolveSceneId(ctx, scenes) {
  return resolveScene(ctx, scenes).sceneId;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    if (!event || event.key === null || event.key === LS_KEY || event.key === LS_PATCHES_KEY) {
      _invalidateSceneCache();
    }
  });
}

const SCENE_ANYMUX_ICON = {
  terminal: 'terminal',
  claude: 'bot',
  codex: 'bot',
  antigravity: 'bot',
  gemini: 'bot',
  opencode: 'bot',
  agent: 'bot',
  tmux: 'columns-3',
  vim: 'edit',
  lazygit: 'git-branch',
  monitor: 'activity',
  repl: 'terminal',
};

const SCENE_ICON_KIND = {
  terminal: 'shell',
  claude: 'claude',
  codex: 'codex',
  antigravity: 'antigravity',
  gemini: 'gemini',
  opencode: 'opencode',
  vim: 'editor',
  lazygit: 'git',
  monitor: 'monitor',
  repl: 'db',
};
const REPL_SUBKINDS = new Set(['python', 'node', 'db', 'rust', 'go']);
const TMUX_LOGOMARK_SVG =
  '<span class="agent-app-icon is-kind-tmux" aria-hidden="true">' +
  '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">' +
  '<path d="M3 16.5h18v1.8A2.7 2.7 0 0 1 18.3 21H5.7A2.7 2.7 0 0 1 3 18.3v-1.8Z" fill="#1BB91F"/>' +
  '<rect x="3" y="3" width="18" height="18" rx="2.7" stroke="currentColor" stroke-width="1.75"/>' +
  '<path d="M12 3v13.5M12 10.5h9M3 16.5h18" stroke="currentColor" stroke-width="1.6"/>' +
  '</svg></span>';
const GENERIC_AGENT_SVG =
  '<span class="agent-app-icon is-kind-agent is-agent" aria-hidden="true">' +
  '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">' +
  '<path d="M11 3.5 12.6 8l4.4 1.6-4.4 1.6L11 15.7l-1.6-4.5L5 9.6 9.4 8Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>' +
  '<path d="m18.5 14 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8Z" fill="currentColor"/>' +
  '</svg></span>';

function _escapeIconText(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);
}

/**
 * Render bundled real app/agent SVG or PNG HTML for a scene or active pane kind.
 * Falls back to the scene's fallback glyph when window.AgentIcons is unavailable.
 */
function renderIconHtml(sceneOrId, opts = {}) {
  const sceneObj = (sceneOrId && typeof sceneOrId === 'object') ? sceneOrId : null;
  const sceneId = sceneObj ? String(sceneObj.id || '') : String(sceneOrId || 'terminal');
  const agentIcons = (typeof window !== 'undefined' && window.AgentIcons) ? window.AgentIcons : null;
  const agentKind = opts && typeof opts.agentKind === 'string' ? opts.agentKind.trim().toLowerCase() : '';
  const uid = opts && opts.uid ? String(opts.uid) : '';
  const preferRealOnly = Boolean(opts && opts.preferRealOnly);

  if (sceneObj && !sceneObj.builtin) {
    if (sceneObj.icon && !preferRealOnly) {
      return '<span class="agent-app-icon is-scene-glyph" aria-hidden="true">' + _escapeIconText(sceneObj.icon) + '</span>';
    }
    if (agentIcons && typeof agentIcons.appIcon === 'function' && Array.isArray(sceneObj.detect) && sceneObj.detect.length) {
      const resolvedKind = agentIcons.resolveKind ? agentIcons.resolveKind(sceneObj.detect[0], null) : '';
      if (resolvedKind && resolvedKind !== 'shell') {
        return agentIcons.appIcon(resolvedKind, uid);
      }
    }
    if (preferRealOnly) return '';
    return (agentIcons && typeof agentIcons.appIcon === 'function') ? agentIcons.appIcon('shell', uid) : '';
  }

  if (sceneId === 'tmux') {
    return TMUX_LOGOMARK_SVG;
  }

  if (sceneId === 'agent') {
    if (agentKind && agentIcons && typeof agentIcons.appIcon === 'function'
        && typeof agentIcons.isAgentKind === 'function' && agentIcons.isAgentKind(agentKind)) {
      return agentIcons.appIcon(agentKind, uid);
    }
    return GENERIC_AGENT_SVG;
  }

  if (sceneId === 'repl' && agentIcons && typeof agentIcons.appIcon === 'function') {
    const subKind = REPL_SUBKINDS.has(agentKind) ? agentKind : 'db';
    return agentIcons.appIcon(subKind, uid);
  }

  const mappedKind = SCENE_ICON_KIND[sceneId];
  if (mappedKind && agentIcons && typeof agentIcons.appIcon === 'function') {
    return agentIcons.appIcon(mappedKind, uid);
  }

  const anymuxIcons = (typeof window !== 'undefined' && window.AnymuxIcons) ? window.AnymuxIcons : null;
  const anymuxName = SCENE_ANYMUX_ICON[sceneId];
  if (anymuxName && anymuxIcons && typeof anymuxIcons.svg === 'function') {
    return '<span class="agent-app-icon is-kind-' + _escapeIconText(sceneId) + '" aria-hidden="true">'
      + anymuxIcons.svg(anymuxName, { size: 16 })
      + '</span>';
  }

  if (preferRealOnly) return '';
  const builtinMatch = BUILTIN_SCENES.find((s) => s.id === sceneId);
  const fallbackGlyph = (sceneObj && sceneObj.icon) || (builtinMatch && builtinMatch.icon) || '';
  return fallbackGlyph
    ? '<span class="agent-app-icon is-scene-glyph" aria-hidden="true">' + _escapeIconText(fallbackGlyph) + '</span>'
    : '';
}

// ─── Browser global exposure (IIFE guards against re-execution) ──────────────
(function exposeBrowserGlobal() {
  const target = typeof window !== 'undefined' ? window : null;
  if (target && !target.FabScene) {
    target.FabScene = {
      getBuiltinScenes,
      loadScenes,
      addScene,
      deleteScene,
      matchScene,
      resolveScene,
      resolveSceneId,
      renderIconHtml,
      getPinnedScene,
      setPinnedScene,
      getScenePatch,
      patchSceneAddItem,
      patchSceneHideItem,
      resetScenePatch,
      normalizeTabKey,
    };
  }
})();
