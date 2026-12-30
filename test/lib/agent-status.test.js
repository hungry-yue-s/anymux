import { describe, it, expect, beforeEach } from 'vitest';
import {
  isDaemonServerCommand,
  isExplicitWaitOrTimerCommand,
} from '../../lib/agent-hooks/lifecycle-rules.js';
import {
  AGENT_STATES,
  STATUS_PRIORITY,
  DONE_FRESH_MS,
  rankAgentStatus,
  isShellCommand,
  normalizeAgentType,
  agentHookFamily,
  matchAgentFromCommand,
  matchAgentFromCommandLine,
  resolveAppKind,
  parseProcessTable,
  scanProcessTable,
  _resetProcessCache,
  buildProcessChildrenMap,
  resolvePaneAgentFromProcesses,
  stripTitleDecorations,
  parseOsc9999Payload,
  detectAgentFromTitle,
  detectAgentFromScreen,
  detectStartupDialogFromScreen,
  formatShortModel,
  fusePaneAgentStatus,
  buildAgentStatusSnapshot,
} from '../../lib/agent-status.js';

describe('agent-status core detection and fusion', () => {
  beforeEach(() => {
    _resetProcessCache();
  });

  it('orders canonical states by Orca priority', () => {
    expect(AGENT_STATES).toContain('permission');
    expect(rankAgentStatus('permission')).toBeGreaterThan(rankAgentStatus('failed'));
    expect(rankAgentStatus('failed')).toBeGreaterThan(rankAgentStatus('working'));
    expect(rankAgentStatus('working')).toBeGreaterThan(rankAgentStatus('monitoring'));
    expect(rankAgentStatus('monitoring')).toBeGreaterThan(rankAgentStatus('interrupted'));
    expect(rankAgentStatus('interrupted')).toBeGreaterThan(rankAgentStatus('done'));
    expect(rankAgentStatus('done')).toBeGreaterThan(rankAgentStatus('idle'));
    expect(STATUS_PRIORITY.permission).toBe(7);
  });

  it('distinguishes login shells and tool commands', () => {
    expect(isShellCommand('-zsh')).toBe(true);
    expect(isShellCommand('/bin/bash')).toBe(true);
    expect(isShellCommand('pwsh.exe')).toBe(true);
    expect(isShellCommand('claude')).toBe(false);
    expect(resolveAppKind('-zsh')).toBe('shell');
    expect(resolveAppKind('nvim')).toBe('editor');
    expect(resolveAppKind('python3')).toBe('python');
    expect(resolveAppKind('claude')).toBe('claude');
  });

  it('normalizes agent names and detects agents from command lines', () => {
    expect(normalizeAgentType('Claude-Code')).toBe('claude');
    expect(normalizeAgentType('qodercli')).toBe('qoder');
    expect(normalizeAgentType('agy')).toBe('antigravity');
    expect(normalizeAgentType('dsh-tui')).toBe('dsh');
    expect(normalizeAgentType('qoderclicn')).toBe('qoder-cn');
    expect(normalizeAgentType('traecli')).toBe('trae');
    expect(normalizeAgentType('qwen')).toBe('qwen-code');
    expect(normalizeAgentType('vibe')).toBe('mistral-vibe');
    expect(normalizeAgentType('auggie')).toBe('aug');
    expect(normalizeAgentType('cn')).toBe('continue');
    expect(matchAgentFromCommand('/usr/local/bin/codex')).toBe('codex');
    expect(matchAgentFromCommand('/usr/local/bin/agy')).toBe('antigravity');
    expect(matchAgentFromCommandLine('node /Users/me/.nvm/versions/node/v22/lib/node_modules/@openai/codex/bin/codex.js --full-auto')).toBe('codex');
    expect(matchAgentFromCommandLine('node /opt/homebrew/bin/claude --resume abc')).toBe('claude');
    expect(matchAgentFromCommandLine('node /opt/homebrew/bin/dsh --profile dsh-tui')).toBe('dsh');
    expect(matchAgentFromCommandLine('agy')).toBe('antigravity');
    expect(matchAgentFromCommandLine('acli rovodev run')).toBe('rovo');
    expect(matchAgentFromCommandLine('python3 -m aider --model sonnet')).toBe('aider');
    // Negative false-positive checks for unrelated node processes
    expect(matchAgentFromCommandLine('/opt/homebrew/bin/node /Users/me/.claude-mem/dsh-observer/bridge.mjs')).toBe('');
    expect(matchAgentFromCommandLine('node node_modules/next/dist/bin/next dev')).toBe('');
  });

  it('parses ps process table and finds foreground descendant agent (cycle-safe BFS)', () => {
    const psOut = [
      '  100     1 Ss   -zsh',
      '  200   100 S    node /usr/local/lib/node_modules/@anthropic-ai/claude-code/cli.js',
      '  201   200 S+   claude --dangerously-skip-permissions',
      '  300   100 S+   vim README.md',
      '  400   401 S    broken-cycle-a',
      '  401   400 S    broken-cycle-b',
    ].join('\n');

    const map = parseProcessTable(psOut);
    expect(map.get(201).foreground).toBe(true);
    const match = resolvePaneAgentFromProcesses(100, map);
    expect(match).toMatchObject({
      agentType: 'claude',
      pid: 201,
      foreground: true,
    });
    const childrenIndex = buildProcessChildrenMap(map);
    expect(resolvePaneAgentFromProcesses(100, map, childrenIndex)).toEqual(match);
    expect(resolvePaneAgentFromProcesses(400, map)).toBeNull();
    expect(resolvePaneAgentFromProcesses(400, map, childrenIndex)).toBeNull();
  });

  it('caches process table scans across ttl window', async () => {
    let calls = 0;
    const runner = async () => {
      calls += 1;
      return '101 1 S+ claude';
    };
    const first = await scanProcessTable({ ttlMs: 5000, runner });
    const second = await scanProcessTable({ ttlMs: 5000, runner });
    expect(calls).toBe(1);
    expect(first.get(101).basename).toBe('claude');
    expect(second.get(101).basename).toBe('claude');
  });

  it('parses Braille spinners, attention glyphs, and OSC 9999 titles', () => {
    const working = detectAgentFromTitle('⠹ Refactoring auth middleware', 'claude');
    expect(working).toMatchObject({
      status: 'working',
      agentType: 'claude',
      label: 'Refactoring auth middleware',
      spinner: true,
    });

    const attn = detectAgentFromTitle('⏸ Claude Code needs confirmation');
    expect(attn).toMatchObject({
      status: 'permission',
      agentType: 'claude',
    });

    const done = detectAgentFromTitle('✓ Codex finished', 'codex');
    expect(done).toMatchObject({
      status: 'done',
      agentType: 'codex',
    });

    expect(stripTitleDecorations('✳ Fixing tests')).toBe('Fixing tests');
    expect(detectAgentFromTitle('✳ Claude Code', 'claude')).toMatchObject({
      status: null,
      agentType: 'claude',
      label: 'Claude Code',
    });

    const oscKv = parseOsc9999Payload('9999;state=working;agent=claude;model=claude-opus-4-5-20251101;subagents=2;prompt=Fix bug');
    expect(oscKv).toEqual({
      status: 'working',
      agentType: 'claude',
      model: 'claude-opus-4-5-20251101',
      prompt: 'Fix bug',
      label: '',
      subagentCount: 2,
    });

    const oscTitle = detectAgentFromTitle('9999;{"state":"permission","agent":"codex","prompt":"Approve git push"}');
    expect(oscTitle).toMatchObject({
      status: 'permission',
      agentType: 'codex',
      prompt: 'Approve git push',
      source: 'osc',
    });

    // Regression: ✦ is an idle brand glyph (not a spinner); Braille spinner ⠐ is working; astral emoji (🐋, 🚀) must not false-match or get half-stripped
    expect(stripTitleDecorations('✦ 🐋 解释 MAS 的 HWID')).toBe('🐋 解释 MAS 的 HWID');
    const idleDshTitle = detectAgentFromTitle('✦ 🐋 解释 MAS 的 HWID', 'dsh');
    expect(idleDshTitle).toMatchObject({
      status: null,
      agentType: 'dsh',
      label: '🐋 解释 MAS 的 HWID',
    });
    const activeDshTitle = detectAgentFromTitle('⠐ 🐋 解释 MAS 的 HWID', 'dsh');
    expect(activeDshTitle).toMatchObject({
      status: 'working',
      agentType: 'dsh',
      label: '🐋 解释 MAS 的 HWID',
    });
    expect(detectAgentFromTitle('🚀 Deploy service')).toBeNull();
    expect(detectAgentFromTitle('🔔 Approve bash', 'claude')).toMatchObject({
      status: 'permission',
      agentType: 'claude',
      label: 'Approve bash',
    });
  });

  it('infers live agent state from viewport screen tail without false positives on scrollback text', () => {
    expect(detectAgentFromScreen([
      '⣽  0/5 steps · Running command... 10s',
      '>',
      'esc to cancel    auto · Orchestrator · Gemini 4 Neon · xhigh · 1 task(s) · /tasks',
    ].join('\n'), 'antigravity')).toMatchObject({
      status: 'working',
      model: 'Gemini 4 Neon',
      source: 'screen',
    });

    expect(detectAgentFromScreen([
      '● Checked 1 task',
      '⣽ Running command... 1s',
      '>',
      'Press up to edit queued messages   auto · Orchestrator · Gemini 4 Neon · xhigh',
    ].join('\n'), 'antigravity')).toMatchObject({
      status: 'working',
      model: 'Gemini 4 Neon',
    });

    expect(detectAgentFromScreen([
      'Summary ready.',
      '>',
      '● [14:01:50] 5m timer running',
      '? for shortcuts   auto · Orchestrator · Gemini 4 Neon · xhigh · 1 task(s) · /tasks',
    ].join('\n'), 'antigravity')).toMatchObject({
      status: 'monitoring',
      model: 'Gemini 4 Neon',
    });

    expect(detectAgentFromScreen([
      'Finished check.',
      '>',
      '? for shortcuts   auto · Orchestrator · Gemini 4 Neon · xhigh',
    ].join('\n'), 'antigravity')).toMatchObject({
      status: 'idle',
      model: 'Gemini 4 Neon',
    });

    expect(detectAgentFromScreen([
      'Run shell command?',
      '❯ 1. Allow once',
      '  2. Deny',
      'esc to cancel   auto · Orchestrator · Gemini 4 Neon · xhigh',
    ].join('\n'), 'antigravity')).toMatchObject({
      status: 'permission',
    });

    expect(detectAgentFromScreen([
      'test result: FAILED. 31 passed; 1 failed',
      '⌸ ❯ 自动',
      'glm-5.3 · ● 1 · max',
    ].join('\n'), 'dsh')).toMatchObject({
      status: 'idle',
    });

    expect(detectAgentFromScreen([
      'Working...',
      '⌸ ❯ 自动',
      'esc 中断',
    ].join('\n'), 'dsh')).toMatchObject({
      status: 'working',
    });

    expect(detectAgentFromScreen([
      '› Ask Codex to do anything',
      'GPT-6.2-Sol xhigh · ⚠ 3 warnings · f2 to view',
    ].join('\n'), 'codex')).toMatchObject({
      status: 'idle',
    });

    expect(detectAgentFromScreen([
      '• Running tests (5s · esc to interrupt)',
    ].join('\n'), 'codex')).toMatchObject({
      status: 'working',
    });

    expect(detectAgentFromScreen('Running tool (esc to interrupt)', 'claude')).toMatchObject({
      status: 'working',
    });
    expect(detectAgentFromScreen('Normal compiler error: FAILED test', 'claude')).toBeNull();
  });

  it('fuses screenMatch transitions, unread done preservation, and stale hook overrides', () => {
    const now = 20_000;
    const active = fusePaneAgentStatus({
      pane: { id: '%2', command: 'agy', title: 'agy ~/w/d/windows' },
      processMatch: { agentType: 'antigravity', pid: 100, command: 'agy' },
      screenMatch: { status: 'working', model: 'Gemini 4 Neon', source: 'screen' },
      now,
    });
    expect(active).toMatchObject({ status: 'working', model: 'Gemini 4 Neon', source: 'screen' });

    const finished = fusePaneAgentStatus({
      pane: { id: '%2', command: 'agy', title: 'agy ~/w/d/windows' },
      processMatch: { agentType: 'antigravity', pid: 100, command: 'agy' },
      screenMatch: { status: 'idle', model: 'Gemini 4 Neon', source: 'screen' },
      prevStatus: active,
      now: now + 2_000,
    });
    expect(finished).toMatchObject({ status: 'done', unread: true, source: 'screen' });

    // Preserved until acknowledged
    const preserved = fusePaneAgentStatus({
      pane: { id: '%2', command: 'agy', title: 'agy ~/w/d/windows' },
      processMatch: { agentType: 'antigravity', pid: 100, command: 'agy' },
      screenMatch: { status: 'idle', model: 'Gemini 4 Neon', source: 'screen' },
      prevStatus: finished,
      now: now + 4_000,
    });
    expect(preserved).toMatchObject({ status: 'done', unread: true });

    // Once acknowledged, settles cleanly to idle
    const settled = fusePaneAgentStatus({
      pane: { id: '%2', command: 'agy', title: 'agy ~/w/d/windows' },
      processMatch: { agentType: 'antigravity', pid: 100, command: 'agy' },
      screenMatch: { status: 'idle', model: 'Gemini 4 Neon', source: 'screen' },
      prevStatus: { ...preserved, unread: false },
      now: now + 6_000,
    });
    expect(settled).toMatchObject({ status: 'idle', unread: false });

    // Stale working hook (>15s) overridden when screen returns to idle
    const staleRecovery = fusePaneAgentStatus({
      pane: { id: '%2', command: 'agy', title: 'agy ~/w/d/windows' },
      processMatch: { agentType: 'antigravity', pid: 100, command: 'agy' },
      hookState: { status: 'working', agentType: 'antigravity', updatedAt: now - 20_000 },
      screenMatch: { status: 'idle', model: 'Gemini 4 Neon', source: 'screen' },
      prevStatus: active,
      now,
    });
    expect(staleRecovery).toMatchObject({ status: 'done', unread: true, source: 'screen' });
  });

  it('shortens model names cleanly', () => {
    expect(formatShortModel('claude-opus-4-5-20251101')).toBe('opus-4.5');
    expect(formatShortModel('anthropic/claude-sonnet-4-20250514')).toBe('sonnet-4');
    expect(formatShortModel('gpt-5.3-codex')).toBe('gpt-5.3');
    expect(formatShortModel('gemini-2.5-pro-preview')).toBe('gemini-2.5');
    expect(formatShortModel('Gemini 4 Neon')).toBe('gemini-4');
  });

  it('fuses hook, title, process, and edge transitions cleanly', () => {
    const now = 10_000;
    // Hook working wins with model + prompt
    const working = fusePaneAgentStatus({
      pane: { id: '%1', command: 'zsh', title: 'Claude Code' },
      processMatch: { agentType: 'claude', pid: 500, command: 'claude' },
      hookState: { status: 'working', agentType: 'claude', model: 'claude-opus-4-5', prompt: 'Refactor router', subagentCount: 2, updatedAt: now - 500 },
      now,
    });
    expect(working).toMatchObject({
      status: 'working',
      agentType: 'claude',
      shortModel: 'opus-4.5',
      prompt: 'Refactor router',
      subagentCount: 2,
      unread: false,
    });

    // Edge transition when zero-config process loses spinner -> done (unread)
    const zeroWorking = fusePaneAgentStatus({
      pane: { id: '%2', command: 'claude', title: '⠋ Working on tests' },
      processMatch: { agentType: 'claude', pid: 501, command: 'claude' },
      now,
    });
    expect(zeroWorking.status).toBe('working');

    const zeroDone = fusePaneAgentStatus({
      pane: { id: '%2', command: 'claude', title: 'Claude Code' },
      processMatch: { agentType: 'claude', pid: 501, command: 'claude' },
      prevStatus: zeroWorking,
      now: now + 2000,
    });
    expect(zeroDone).toMatchObject({
      status: 'done',
      unread: true,
      agentType: 'claude',
    });

    // SessionEnd without live process clears out cleanly
    const ended = fusePaneAgentStatus({
      pane: { id: '%2', command: 'zsh', title: 'zsh' },
      hookState: { status: 'session_ended', agentType: 'claude', updatedAt: now + 3000 },
      prevStatus: zeroWorking,
      now: now + 3000,
    });
    expect(ended).toBeNull();

    // Custom tmux pane label takes priority over runtime title & hook prompt so sidebar matches pane header
    const customNamed = fusePaneAgentStatus({
      pane: { id: '%3', command: 'agy', title: 'agy ~/w/d/windows', label: '自更新' },
      processMatch: { agentType: 'antigravity', pid: 502, command: 'agy' },
      hookState: { status: 'working', agentType: 'antigravity', prompt: 'Should be secondary', updatedAt: now },
      now,
    });
    expect(customNamed.label).toBe('自更新');

    // Stale idle hook without a live agent process must NOT create a ghost agent entry on a plain shell pane
    expect(fusePaneAgentStatus({
      pane: { id: '%6', command: 'fish', path: '/Users/me', windowId: '@4' },
      hookState: { status: 'idle', state: 'session_started', agentType: 'antigravity', updatedAt: now - 5000 },
      now,
    })).toBeNull();

    // Stale done hook with mismatched windowId or cwd and no live process must be rejected
    expect(fusePaneAgentStatus({
      pane: { id: '%11', command: 'fish', path: '/Users/me', windowId: '@6' },
      hookState: { status: 'done', agentType: 'antigravity', windowId: '@7', prompt: '要', updatedAt: now - 5000 },
      now,
    })).toBeNull();
    expect(fusePaneAgentStatus({
      pane: { id: '%12', command: 'fish', path: '/Users/me/', windowId: '@6' },
      hookState: { status: 'done', agentType: 'antigravity', cwd: '/Users/me/projects/tmux-web-panel', prompt: '再看一下', updatedAt: now - 5000 },
      now,
    })).toBeNull();
  });

  it('builds multi-session rolled-up snapshots respecting priority', () => {
    const fusedPanes = new Map([
      ['%1', { paneId: '%1', agentType: 'claude', appKind: 'claude', status: 'done', unread: true, shortModel: 'opus-4.5', updatedAt: 100 }],
      ['%2', { paneId: '%2', agentType: 'codex', appKind: 'codex', status: 'permission', unread: true, shortModel: 'gpt-5.3', updatedAt: 200 }],
      ['%3', { paneId: '%3', agentType: 'qoder', appKind: 'qoder', status: 'working', unread: false, updatedAt: 300 }],
    ]);

    const snapshot = buildAgentStatusSnapshot({
      sessions: [
        {
          id: '$1',
          name: 'main',
          windows: [
            { id: '@1', index: 0, panes: [{ id: '%1' }, { id: '%2' }] },
          ],
        },
        {
          id: '$2',
          name: 'bg',
          windows: [
            { id: '@2', index: 0, panes: [{ id: '%3' }] },
          ],
        },
      ],
      fusedPanes,
      serverInstance: '18130:1795755662',
      updatedAt: 500,
    });

    expect(snapshot.hasAgents).toBe(true);
    expect(snapshot.serverInstance).toBe('18130:1795755662');
    expect(snapshot.windows['@1']).toMatchObject({
      status: 'permission',
      appKind: 'codex',
      agentCount: 2,
      unread: true,
    });
    expect(snapshot.sessions['$1']).toMatchObject({
      sessionName: 'main',
      status: 'permission',
      agentCount: 2,
      unread: true,
    });
    expect(snapshot.sessions['$2']).toMatchObject({
      sessionName: 'bg',
      status: 'working',
      agentCount: 1,
      unread: false,
    });
  });

  it('clears stale read done state on exited shell panes after DONE_FRESH_MS while preserving live agents', () => {
    const now = 10_000_000;
    const withinWindow = now - (DONE_FRESH_MS - 60_000);
    const expired = now - (DONE_FRESH_MS + 60_000);

    // Exited shell with unread done stays visible even past DONE_FRESH_MS until read
    expect(fusePaneAgentStatus({
      pane: { id: '%1', command: 'fish', path: '/repo', windowId: '@1' },
      hookState: { status: 'done', agentType: 'claude', cwd: '/repo', windowId: '@1', updatedAt: expired },
      prevStatus: { status: 'done', agentType: 'claude', unread: true, updatedAt: expired },
      now,
    })).toMatchObject({ status: 'done', unread: true });

    // Exited shell with read done within DONE_FRESH_MS remains preserved
    expect(fusePaneAgentStatus({
      pane: { id: '%1', command: 'fish', path: '/repo', windowId: '@1' },
      hookState: { status: 'done', agentType: 'claude', cwd: '/repo', windowId: '@1', updatedAt: withinWindow },
      prevStatus: { status: 'done', agentType: 'claude', unread: false, updatedAt: withinWindow },
      now,
    })).toMatchObject({ status: 'done', unread: false });

    // Exited shell with read done past DONE_FRESH_MS clears out (hook path & prevStatus fallback path)
    expect(fusePaneAgentStatus({
      pane: { id: '%1', command: 'fish', path: '/repo', windowId: '@1' },
      hookState: { status: 'done', agentType: 'claude', cwd: '/repo', windowId: '@1', updatedAt: expired },
      prevStatus: { status: 'done', agentType: 'claude', unread: false, updatedAt: expired },
      now,
    })).toBeNull();

    expect(fusePaneAgentStatus({
      pane: { id: '%1', command: 'fish', path: '/repo', windowId: '@1' },
      prevStatus: { status: 'done', agentType: 'claude', unread: false, updatedAt: expired },
      now,
    })).toBeNull();

    // Live agent process past DONE_FRESH_MS stays preserved with its prompt and model intact
    expect(fusePaneAgentStatus({
      pane: { id: '%2', command: 'agy', path: '/repo', windowId: '@1' },
      processMatch: { agentType: 'antigravity', pid: 901, command: 'agy' },
      hookState: { status: 'done', agentType: 'antigravity', prompt: 'Keep metadata', model: 'Gemini 4 Neon', updatedAt: expired },
      prevStatus: { status: 'done', agentType: 'antigravity', unread: false, prompt: 'Keep metadata', model: 'Gemini 4 Neon', updatedAt: expired },
      now,
    })).toMatchObject({
      status: 'done',
      unread: false,
      prompt: 'Keep metadata',
      shortModel: 'gemini-4',
    });

    // Regression: exited shell with acknowledged done past DONE_FRESH_MS must NOT flip-flop when prevStatus is null
    const hookExpired = { status: 'done', agentType: 'antigravity', cwd: '/repo', windowId: '@1', updatedAt: expired };
    const ackedAfterDone = expired + 1_000;
    expect(fusePaneAgentStatus({
      pane: { id: '%27', command: 'fish', path: '/repo', windowId: '@1' },
      hookState: hookExpired,
      prevStatus: null,
      ackedAt: ackedAfterDone,
      now,
    })).toBeNull();
    // Second consecutive tick with prevStatus still null remains null (zero period-2 oscillation)
    expect(fusePaneAgentStatus({
      pane: { id: '%27', command: 'fish', path: '/repo', windowId: '@1' },
      hookState: hookExpired,
      prevStatus: null,
      ackedAt: ackedAfterDone,
      now: now + 3_000,
    })).toBeNull();
    // A newer done event after ackedAt stays visible & unread even past DONE_FRESH_MS
    expect(fusePaneAgentStatus({
      pane: { id: '%27', command: 'fish', path: '/repo', windowId: '@1' },
      hookState: hookExpired,
      prevStatus: null,
      ackedAt: expired - 1_000,
      now,
    })).toMatchObject({ status: 'done', unread: true });
    // Within DONE_FRESH_MS, ackedAt >= hookUpdatedAt keeps done visible with unread: false
    expect(fusePaneAgentStatus({
      pane: { id: '%27', command: 'fish', path: '/repo', windowId: '@1' },
      hookState: { status: 'done', agentType: 'antigravity', cwd: '/repo', windowId: '@1', updatedAt: withinWindow },
      prevStatus: null,
      ackedAt: withinWindow + 500,
      now,
    })).toMatchObject({ status: 'done', unread: false });
  });

  it('detects Codex Action Required titles, queued follow-up question screens, and escalates working -> permission', () => {
    expect(detectAgentFromTitle('[ ! ] Action Required | Implement Windows VM reimage | windows-instance-reim...', 'codex'))
      .toMatchObject({ status: 'permission', agentType: 'codex' });
    expect(detectAgentFromTitle('[ . ] Action Required | Implement Windows VM reimage | windows-instance-reim...', 'codex'))
      .toMatchObject({ status: 'permission', agentType: 'codex' });

    const queuedScreen = [
      '• Working (12m 08s • esc to interrupt)',
      '',
      '• Queued follow-up inputs',
      '  ? 1 question',
      '    ⇧← to answer',
      '',
      '› Ask Codex to do anything',
      '  GPT-6.2-Sol xhigh · Context 39% used · ~/worktrees/windows-instance-reimage-20261209',
      '  ← for agents · ? for shortcuts',
    ].join('\n');
    expect(detectAgentFromScreen(queuedScreen, 'codex')).toEqual({
      status: 'permission',
      model: 'GPT-6.2-Sol xhigh',
      source: 'screen',
      contextPct: null,
      interactiveKind: 'question',
    });

    const queuedEnterScreen = [
      '• Working (2m 00s • esc to interrupt)',
      '? 1 question',
      '  ⇧↵ to answer',
      '› Ask Codex to do anything',
    ].join('\n');
    expect(detectAgentFromScreen(queuedEnterScreen, 'codex')).toEqual({
      status: 'permission',
      model: '',
      source: 'screen',
      contextPct: null,
      interactiveKind: 'question',
    });

    // Multi-line working block without queued questions keeps status=working within 10 lines
    const workingScreen = [
      '• Working (12m 08s • esc to interrupt)',
      '  line 2',
      '  line 3',
      '  line 4',
      '  line 5',
      '› Ask Codex to do anything',
      '  GPT-6.2-Sol xhigh · Context 39% used',
    ].join('\n');
    expect(detectAgentFromScreen(workingScreen, 'codex')).toEqual({
      status: 'working',
      model: 'GPT-6.2-Sol xhigh',
      source: 'screen',
      contextPct: null,
    });

    const now = 50_000;
    const escalated = fusePaneAgentStatus({
      pane: {
        id: '%118',
        command: 'codex',
        title: '[ . ] Action Required | Implement Windows VM reimage',
        path: '/Users/me',
        windowId: '@38',
      },
      processMatch: { agentType: 'codex', pid: 44301, command: 'codex' },
      hookState: { status: 'working', agentType: 'codex', updatedAt: now - 100 },
      screenMatch: { status: 'permission', model: '', source: 'screen' },
      prevStatus: { status: 'working', agentType: 'codex', updatedAt: now - 100 },
      now,
    });
    expect(escalated).toMatchObject({ status: 'permission', unread: true, agentType: 'codex' });
  });

  it('recognizes modern agy READY/WORK status bars and recovers stale permission when screen is idle', () => {
    expect(detectAgentFromScreen('>\n● READY [AUTO] ╱ Orchestrator (Neon) ╱ windows  │  ctx 27%', 'antigravity'))
      .toEqual({ status: 'idle', model: '', source: 'screen', contextPct: 27 });
    expect(detectAgentFromScreen('⠹ Working\n>\n◆ WORK [AUTO] ╱ Orchestrator (Neon) ╱ windows  │  ctx 35%', 'antigravity'))
      .toEqual({ status: 'working', model: '', source: 'screen', contextPct: 35 });
    expect(detectAgentFromScreen('Sign in required\nPress Enter to continue\n● READY [AUTO] ╱ Orchestrator (Neon) ╱ windows', 'antigravity'))
      .toBeNull();

    const now = 100_000;
    const base = {
      pane: { id: '%126', command: 'agy', title: 'agy ~/w/d/windows', path: '/Users/me', windowId: '@0' },
      processMatch: { agentType: 'antigravity', pid: 49360, command: 'agy' },
      screenMatch: { status: 'idle', model: '', source: 'screen' },
      prevStatus: { status: 'permission', agentType: 'antigravity', updatedAt: now - 20_000 },
    };

    // Stale permission (> 15s) recovers to idle when live screen shows READY
    expect(fusePaneAgentStatus({
      ...base,
      hookState: { status: 'permission', agentType: 'antigravity', updatedAt: now - 20_000 },
      now,
    })).toMatchObject({ status: 'idle', unread: false, source: 'screen' });

    // Fresh permission (<= 15s) stays permission
    expect(fusePaneAgentStatus({
      ...base,
      hookState: { status: 'permission', agentType: 'antigravity', updatedAt: now - 5_000 },
      now,
    })).toMatchObject({ status: 'permission', unread: true, source: 'hook' });

    // Stale permission whose title itself still demands attention stays permission
    expect(fusePaneAgentStatus({
      ...base,
      pane: { ...base.pane, title: '⏸ Antigravity needs confirmation' },
      hookState: { status: 'permission', agentType: 'antigravity', updatedAt: now - 20_000 },
      now,
    })).toMatchObject({ status: 'permission', unread: true, source: 'hook' });
  });

  it('extracts contextPct from Antigravity, Codex, and Claude screens and forwards semantic fields through fusion', () => {
    expect(detectAgentFromScreen([
      'ctx 5%',
      'Working on patch',
      'ctx ██▓··· 18.2% · 5h 97%',
      '● READY [AUTO] ╱ Orchestrator (Neon) ╱ windows',
    ].join('\n'), 'antigravity')).toMatchObject({
      status: 'idle',
      contextPct: 18,
    });

    expect(detectAgentFromScreen([
      '• Working (12s • esc to interrupt)',
      'GPT-6.2-Sol xhigh · 28% context left',
    ].join('\n'), 'codex')).toMatchObject({
      status: 'working',
      model: 'GPT-6.2-Sol xhigh',
      contextPct: 72,
    });

    expect(detectAgentFromScreen([
      'Running tool (esc to interrupt)',
      'Context: 42.6%',
    ].join('\n'), 'claude')).toMatchObject({
      status: 'working',
      contextPct: 43,
    });

    const now = 200_000;
    const perm = fusePaneAgentStatus({
      pane: { id: '%77', command: 'codex', title: '', path: '/repo/app', windowId: '@7' },
      processMatch: { agentType: 'codex', pid: 700, command: 'codex' },
      hookState: {
        status: 'permission',
        agentType: 'codex',
        toolName: 'Bash',
        interactivePrompt: 'Allow rm -rf build/?',
        reason: 'Needs shell approval',
        progress: 40,
        blockKind: 'permission',
        updatedAt: now - 500,
      },
      screenMatch: { status: 'permission', model: '', source: 'screen', contextPct: 64 },
      now,
    });
    expect(perm).toMatchObject({
      toolName: 'Bash',
      interactivePrompt: 'Allow rm -rf build/?',
      reason: 'Needs shell approval',
      progress: 40,
      blockKind: 'permission',
      contextPct: 64,
      interrupted: false,
      cwd: '/repo/app',
    });

    // Fresh working clears interactivePrompt/reason and preserves prior progress when hook omits it
    const working = fusePaneAgentStatus({
      pane: { id: '%77', command: 'codex', title: '', path: '/repo/app', windowId: '@7' },
      processMatch: { agentType: 'codex', pid: 700, command: 'codex' },
      hookState: {
        status: 'working',
        agentType: 'codex',
        toolName: 'Edit',
        progress: '',
        updatedAt: now,
      },
      screenMatch: null,
      prevStatus: perm,
      now,
    });
    expect(working).toMatchObject({
      status: 'working',
      toolName: 'Edit',
      interactivePrompt: '',
      reason: '',
      progress: 40,
      blockKind: '',
      contextPct: 64,
      interrupted: false,
      cwd: '/repo/app',
    });

    // Empty progress '' does not coerce to 0 when prevStatus has null progress
    const freshWorking = fusePaneAgentStatus({
      pane: { id: '%77', command: 'codex', title: '', path: '/repo/app', windowId: '@7' },
      processMatch: { agentType: 'codex', pid: 700, command: 'codex' },
      hookState: {
        status: 'working',
        agentType: 'codex',
        toolName: 'Read',
        progress: '',
        updatedAt: now + 50,
      },
      screenMatch: null,
      prevStatus: null,
      now: now + 50,
    });
    expect(freshWorking.progress).toBeNull();

    const interrupted = fusePaneAgentStatus({
      pane: { id: '%77', command: 'codex', title: '', path: '/repo/app', windowId: '@7' },
      processMatch: { agentType: 'codex', pid: 700, command: 'codex' },
      hookState: { status: 'interrupted', agentType: 'codex', reason: 'Canceled by user', updatedAt: now + 100 },
      prevStatus: working,
      now: now + 100,
    });
    expect(interrupted).toMatchObject({
      status: 'interrupted',
      toolName: '',
      interactivePrompt: '',
      interactiveKind: '',
      reason: 'Canceled by user',
      progress: null,
      interrupted: true,
      contextPct: 64,
    });

    // Multi-choice selection screen falls back to permission + interactiveKind=question while auth prompt stays null
    expect(detectAgentFromScreen([
      'Which database adapter should we use?',
      '❯ 1. SQLite',
      '  2. JSON file',
      '↑↓ to navigate · Enter to select · Esc to cancel',
    ].join('\n'), 'antigravity')).toMatchObject({
      status: 'permission',
      interactiveKind: 'question',
      source: 'screen',
    });

    const qPane = fusePaneAgentStatus({
      pane: { id: '%88', command: 'agy', title: 'agy', path: '/repo/app', windowId: '@8' },
      processMatch: { agentType: 'antigravity', pid: 800, command: 'agy' },
      hookState: {
        status: 'permission',
        agentType: 'antigravity',
        toolName: 'ask_question',
        interactivePrompt: JSON.stringify({ questions: [{ question: 'Proceed with deploy?' }] }),
        interactiveKind: 'question',
        updatedAt: now,
      },
      now,
    });
    expect(qPane.interactiveKind).toBe('question');
    const qSnap = buildAgentStatusSnapshot({
      sessions: [{ id: '$8', name: 'rel', windows: [{ id: '@8', panes: [{ id: '%88', command: 'agy' }] }] }],
      fusedPanes: new Map([['%88', qPane]]),
      updatedAt: now,
    });
    expect(qSnap.windows['@8'].interactiveKind).toBe('question');
    expect(qSnap.sessions['$8'].interactiveKind).toBe('question');
  });

  it('recovers transient auth wait quickly on READY screen and never carries stale lastMessage or blockKind into working/idle', () => {
    const now = 2_000_000;
    const authWait = fusePaneAgentStatus({
      pane: { id: '%51', command: 'agy', title: 'agy', path: '/repo/app', windowId: '@5' },
      processMatch: { agentType: 'antigravity', pid: 501, command: 'agy' },
      hookState: {
        status: 'permission',
        agentType: 'antigravity',
        origin: 'terminal',
        blockKind: 'auth',
        reason: 'Sign in required',
        lastMessage: 'Sign in required',
        updatedAt: now - 2_000,
      },
      screenMatch: { status: 'idle', model: 'Gemini', source: 'screen' },
      now,
    });
    // auth wait recovers within 2s (no 15s stall) and clears reason/blockKind/lastMessage
    expect(authWait).toMatchObject({
      status: 'idle',
      source: 'screen',
      reason: '',
      blockKind: '',
      lastMessage: '',
    });

    // Non-auth permission still waits for the 15s recovery threshold
    const permWait = fusePaneAgentStatus({
      pane: { id: '%52', command: 'agy', title: 'agy', path: '/repo/app', windowId: '@5' },
      processMatch: { agentType: 'antigravity', pid: 502, command: 'agy' },
      hookState: {
        status: 'permission',
        agentType: 'antigravity',
        blockKind: 'permission',
        reason: 'Allow bash',
        updatedAt: now - 2_000,
      },
      screenMatch: { status: 'idle', model: 'Gemini', source: 'screen' },
      now,
    });
    expect(permWait.status).toBe('permission');
    expect(permWait.blockKind).toBe('permission');

    // Transitioning into a new working turn must NOT inherit prior prevStatus.lastMessage or blockKind
    const nextWorking = fusePaneAgentStatus({
      pane: { id: '%52', command: 'agy', title: 'agy', path: '/repo/app', windowId: '@5' },
      processMatch: { agentType: 'antigravity', pid: 502, command: 'agy' },
      hookState: {
        status: 'working',
        agentType: 'antigravity',
        toolName: 'Read',
        updatedAt: now,
      },
      prevStatus: { ...permWait, lastMessage: 'Sign in required' },
      now,
    });
    expect(nextWorking).toMatchObject({
      status: 'working',
      lastMessage: '',
      reason: '',
      blockKind: '',
    });
  });

  it('decays silent working hooks to unconfirmed, preserves held child work across idle screens, and settles agy after grace', () => {
    const now = 5_000_000;
    const staleHook = fusePaneAgentStatus({
      pane: { id: '%91', command: 'claude', title: 'claude', path: '/repo', windowId: '@9' },
      processMatch: { agentType: 'claude', pid: 901, command: 'claude' },
      hookState: {
        status: 'working',
        agentType: 'claude',
        toolName: 'Bash',
        updatedAt: now - (35 * 60 * 1000),
      },
      screenMatch: null,
      now,
    });
    expect(staleHook).toMatchObject({
      status: 'unconfirmed',
      toolName: '',
      reason: '35分钟无更新',
      staleSince: now - (35 * 60 * 1000),
    });

    // Missing/zero updatedAt must not produce Infinity labels or bogus unconfirmed decay
    const noTimestampHook = fusePaneAgentStatus({
      pane: { id: '%91b', command: 'claude', title: 'claude', path: '/repo', windowId: '@9' },
      processMatch: { agentType: 'claude', pid: 901, command: 'claude' },
      hookState: { status: 'working', agentType: 'claude', toolName: 'Bash', updatedAt: 0 },
      screenMatch: null,
      now,
    });
    expect(noTimestampHook.status).toBe('working');
    expect(noTimestampHook.reason).not.toContain('Infinity');

    // Held working pane with live subagent MUST NOT flip to done on 15s idle screen
    const heldWorking = fusePaneAgentStatus({
      pane: { id: '%92', command: 'claude', title: 'claude', path: '/repo', windowId: '@9' },
      processMatch: { agentType: 'claude', pid: 902, command: 'claude' },
      hookState: {
        status: 'working',
        mainStatus: 'done',
        heldByChildWork: true,
        subagentCount: 1,
        agentType: 'claude',
        updatedAt: now - 25_000,
      },
      screenMatch: { status: 'idle', model: '', source: 'screen' },
      now,
    });
    expect(heldWorking).toMatchObject({ status: 'working', heldByChildWork: true, subagentCount: 1 });

    // Antigravity helper-held pane settles on idle screen once helpersIdleAt exceeds 2s wake grace
    const agySettled = fusePaneAgentStatus({
      pane: { id: '%93', command: 'agy', title: 'agy', path: '/repo', windowId: '@9' },
      processMatch: { agentType: 'antigravity', pid: 903, command: 'agy' },
      hookState: {
        status: 'working',
        mainStatus: 'done',
        heldByChildWork: true,
        helpersIdleAt: now - 2_500,
        subagentCount: 0,
        agentType: 'antigravity',
        updatedAt: now - 2_500,
      },
      screenMatch: { status: 'idle', model: '', source: 'screen' },
      now,
    });
    expect(agySettled).toMatchObject({ status: 'done', source: 'screen', heldByChildWork: false });

    // Monitoring hides stale toolName and forwards backgroundCommands
    const monitoring = fusePaneAgentStatus({
      pane: { id: '%94', command: 'claude', title: 'claude', path: '/repo', windowId: '@9' },
      processMatch: { agentType: 'claude', pid: 904, command: 'claude' },
      hookState: {
        status: 'monitoring',
        mainStatus: 'done',
        heldByChildWork: true,
        workingMode: 'monitoring',
        toolName: 'Bash',
        backgroundCommands: ['npm run watch'],
        agentType: 'claude',
        updatedAt: now - 1_000,
      },
      now,
    });
    expect(monitoring).toMatchObject({
      status: 'monitoring',
      workingMode: 'monitoring',
      toolName: '',
      backgroundCommands: ['npm run watch'],
    });

    // Antigravity custom statusLine with `· bg 1` and running timer tray detects monitoring and overrides done hook
    const timerScreen = detectAgentFromScreen([
      '已设置 25 分钟倒计时。',
      '────────────────────────────────────────',
      '>',
      '────────────────────────────────────────',
      '  ● [11:13:05] 25m timer running',
      '────────────────────────────────────────',
      '● READY [AUTO] ╱ Orchestrator (Neon) ╱ ~  │  ctx ████······ 42.0% · 5h 95%(4h) · bg 1',
    ].join('\n'), 'antigravity');
    expect(timerScreen).toMatchObject({
      status: 'monitoring',
      source: 'screen',
      backgroundCommands: ['25m timer running'],
    });

    const timerFused = fusePaneAgentStatus({
      pane: { id: '%58', command: 'agy', title: 'agy ~', path: '/Users/me', windowId: '@18' },
      processMatch: { agentType: 'antigravity', pid: 958, command: 'agy' },
      hookState: { status: 'done', agentType: 'antigravity', updatedAt: now - 1_000 },
      screenMatch: timerScreen,
      now,
    });
    expect(timerFused).toMatchObject({
      status: 'monitoring',
      source: 'screen',
      workingMode: 'monitoring',
      backgroundCommands: ['25m timer running'],
    });

    // Hook monitoring settles back to done once live READY screen shows no background tasks for > 15s
    const timerCleared = fusePaneAgentStatus({
      pane: { id: '%58', command: 'agy', title: 'agy ~', path: '/Users/me', windowId: '@18' },
      processMatch: { agentType: 'antigravity', pid: 958, command: 'agy' },
      hookState: {
        status: 'monitoring',
        mainStatus: 'done',
        heldByChildWork: true,
        workingMode: 'monitoring',
        backgroundCommands: ['25m timer'],
        agentType: 'antigravity',
        updatedAt: now - 20_000,
      },
      screenMatch: { status: 'idle', model: '', source: 'screen' },
      now,
    });
    expect(timerCleared).toMatchObject({ status: 'done', source: 'screen', workingMode: '', backgroundCommands: [] });
  });

  it('detects Claude/Codex startup folder-trust dialogs and startup menus, produces Orca envelopes, and clears on hook takeover or dismissal', () => {
    // 1. Claude folder trust (cursor on option 1)
    const claudeTrust = detectAgentFromScreen([
      'Do you trust the files in this folder?',
      '',
      '/Users/me/projects/demo',
      '',
      '❯ 1. Yes, proceed',
      '  2. No, exit',
      '',
      'Enter to confirm · Esc to cancel',
    ].join('\n'), 'claude');
    expect(claudeTrust).toMatchObject({
      status: 'permission',
      source: 'screen',
      interactiveKind: 'trust',
      reason: 'Do you trust the files in this folder?',
      interactivePrompt: JSON.stringify({ folderTrust: { trustSend: '\r', escBack: false } }),
    });

    // 1b. Claude real trust dialogs where option line itself says "Yes, I trust this folder"
    const claudeQuickSafetyTrust = detectAgentFromScreen([
      'Quick safety check: Is this a project you created or one you trust?',
      '',
      '❯ 1. Yes, I trust this folder',
      '  2. No, exit',
      '',
      'Enter to confirm · Esc to cancel',
    ].join('\n'), 'claude');
    expect(claudeQuickSafetyTrust).toMatchObject({
      status: 'permission',
      source: 'screen',
      interactiveKind: 'trust',
      reason: 'Quick safety check: Is this a project you created or one you trust?',
      interactivePrompt: JSON.stringify({ folderTrust: { trustSend: '\r', escBack: false } }),
    });

    const claudeFolderYesITrust = detectAgentFromScreen([
      'Do you trust the files in this folder?',
      '',
      '❯ 1. Yes, I trust this folder',
      '  2. No, exit',
    ].join('\n'), 'claude');
    expect(claudeFolderYesITrust).toMatchObject({
      status: 'permission',
      source: 'screen',
      interactiveKind: 'trust',
      reason: 'Do you trust the files in this folder?',
      interactivePrompt: JSON.stringify({ folderTrust: { trustSend: '\r', escBack: false } }),
    });

    // 2. Codex folder trust (cursor moved to option 2 + esc back footer)
    const codexTrust = detectAgentFromScreen([
      'Do you trust the contents of this directory?',
      '/Users/me/projects/demo',
      '  1. Yes, continue',
      '› 2. No, quit',
      'enter continue · esc back',
    ].join('\n'), 'codex');
    expect(codexTrust).toMatchObject({
      status: 'permission',
      source: 'screen',
      interactiveKind: 'trust',
      interactivePrompt: JSON.stringify({ folderTrust: { trustSend: '\x1b[A\r', escBack: true } }),
    });

    // 3. Claude startup menu (New MCP server found)
    const claudeMenu = detectAgentFromScreen([
      '────────────────────────────────────────',
      'New MCP server found in .mcp.json: github',
      '',
      'MCP servers may execute code.',
      '',
      '  ❯ 1. Use this and all future MCP servers in this project',
      '    2. Use this MCP server',
      '    3. Continue without using this MCP server',
      '',
      'Enter to confirm · Esc to cancel',
    ].join('\n'), 'claude');
    expect(claudeMenu).toMatchObject({ status: 'permission', interactiveKind: 'menu', source: 'screen' });
    const parsedClaudeMenu = JSON.parse(claudeMenu.interactivePrompt);
    expect(parsedClaudeMenu.startupMenu.description).toContain('New MCP server found');
    expect(parsedClaudeMenu.startupMenu.choices).toEqual([
      { label: '1. Use this and all future MCP servers in this project', send: '\r' },
      { label: '2. Use this MCP server', send: '\x1b[B\r' },
      { label: '3. Continue without using this MCP server', send: '\x1b[B\x1b[B\r' },
    ]);

    // 4. Claude multi-select MCP menu with checkboxes + Reject all (\x1b)
    const claudeMulti = detectAgentFromScreen([
      '────────────────────────────────────────',
      '2 new MCP servers found in .mcp.json',
      '',
      '  ❯ [✔] github',
      '    [ ] postgres',
      '      Enable selected',
      '',
      'Space to select · Esc to reject all',
    ].join('\n'), 'claude');
    expect(claudeMulti?.interactiveKind).toBe('menu');
    expect(JSON.parse(claudeMulti.interactivePrompt).startupMenu.choices).toEqual([
      { label: 'Enable selected', send: '\x1b[B\x1b[B\r' },
      { label: 'Reject all', send: '\x1b' },
    ]);

    // 5. Codex startup update menu
    const codexMenu = detectAgentFromScreen([
      'Update available · 0.160.0',
      '› 1. Update now',
      '  2. Skip',
      'enter continue · esc skip',
    ].join('\n'), 'codex');
    expect(codexMenu?.interactiveKind).toBe('menu');
    expect(JSON.parse(codexMenu.interactivePrompt).startupMenu.choices).toEqual([
      { label: '1. Update now', send: '\r' },
      { label: '2. Skip', send: '\x1b[B\r' },
    ]);

    // 6. Answered trust dialog remaining in scrollback or quoted text must NOT false-match
    const scrollbackTrustText = [
      'Do you trust the files in this folder?',
      '❯ 1. Yes, proceed',
      '  2. No, exit',
      'Claude Code v2.1',
      '> Write unit tests',
    ].join('\n');
    expect(detectStartupDialogFromScreen(scrollbackTrustText, 'claude')).toBeNull();
    expect(detectAgentFromScreen([
      'User asked: "Do you trust the files in this folder?"',
      'Claude Code v2.1',
      '> Write unit tests',
    ].join('\n'), 'claude')).toBeNull();

    // 7. Fusion: surfaces startup dialog before hook, settles to idle (not done) on dismiss, yields immediately on hook takeover
    const now = 9_000_000;
    const pane = { id: '%61', command: 'claude', title: 'claude', path: '/repo', windowId: '@6' };
    const proc = { agentType: 'claude', pid: 601, command: 'claude' };

    const shown = fusePaneAgentStatus({ pane, processMatch: proc, screenMatch: claudeTrust, now });
    expect(shown).toMatchObject({
      status: 'permission',
      source: 'screen',
      interactiveKind: 'trust',
      interactivePrompt: claudeTrust.interactivePrompt,
      reason: 'Do you trust the files in this folder?',
      stateStartedAt: now,
    });

    const dismissed = fusePaneAgentStatus({
      pane,
      processMatch: proc,
      hookState: { origin: 'screen', status: 'permission', interactiveKind: 'trust', interactivePrompt: claudeTrust.interactivePrompt, updatedAt: now },
      screenMatch: null,
      prevStatus: shown,
      now: now + 1_000,
    });
    expect(dismissed).toMatchObject({ status: 'idle', unread: false, interactiveKind: '', interactivePrompt: '' });

    const takenOver = fusePaneAgentStatus({
      pane,
      processMatch: proc,
      hookState: { origin: 'hook', status: 'idle', state: 'session_started', agentType: 'claude', updatedAt: now + 1_500, stateStartedAt: now + 1_500 },
      screenMatch: claudeTrust,
      prevStatus: shown,
      now: now + 1_500,
    });
    expect(takenOver).toMatchObject({ status: 'idle', source: 'hook', interactiveKind: '', interactivePrompt: '' });

    // 8. Pending approval debounce projects as working and subagents + stateStartedAt are forwarded
    const debounced = fusePaneAgentStatus({
      pane: { id: '%62', command: 'agy', title: 'agy', path: '/repo', windowId: '@6' },
      processMatch: { agentType: 'antigravity', pid: 602, command: 'agy' },
      prevStatus: { status: 'working', agentType: 'antigravity', stateStartedAt: now - 200, updatedAt: now - 200 },
      hookState: {
        origin: 'hook',
        status: 'permission',
        pendingApprovalDebounce: true,
        toolName: 'ask_permission',
        reason: 'ls',
        agentType: 'antigravity',
        subagentCount: 1,
        subagents: [{ id: 'w1', state: 'working', status: 'working', name: 'reviewer', startedAt: now - 500 }],
        stateStartedAt: now,
        updatedAt: now,
      },
      now,
    });
    expect(debounced).toMatchObject({
      status: 'working',
      toolName: '',
      reason: '',
      subagentCount: 1,
      subagents: [{ id: 'w1', state: 'working', status: 'working', name: 'reviewer', startedAt: now - 500 }],
      stateStartedAt: now - 200,
    });

    // 9. Rich subagent metadata (name/role/label/task/toolName/toolDetail/startedAt/updatedAt) passes through fusion intact
    const richSubagent = {
      id: 'dfec22e6-1866-44d6-b39e-a76cc8ec5297',
      state: 'working',
      status: 'working',
      agentType: 'antigravity',
      name: 'layout-fixer',
      role: 'worker',
      label: 'CSS pass',
      task: 'Align stage card borders',
      toolName: 'edit_file',
      toolDetail: '编辑 workbench.css',
      startedAt: now - 5_000,
      updatedAt: now - 500,
    };
    const fusedRich = fusePaneAgentStatus({
      pane: { id: '%63', command: 'agy', title: 'agy', path: '/repo', windowId: '@6' },
      processMatch: { agentType: 'antigravity', pid: 603, command: 'agy' },
      hookState: {
        origin: 'hook',
        status: 'working',
        agentType: 'antigravity',
        subagentCount: 1,
        subagents: [richSubagent],
        updatedAt: now,
      },
      now,
    });
    expect(fusedRich.subagents).toEqual([richSubagent]);
    expect(fusedRich.subagents[0]).not.toBe(richSubagent);

    // Fallback to prevStatus.subagents preserves all rich fields when hookState omits subagents list
    const fusedFallback = fusePaneAgentStatus({
      pane: { id: '%63', command: 'agy', title: '', path: '/repo', windowId: '@6' },
      processMatch: { agentType: 'antigravity', pid: 603, command: 'agy' },
      prevStatus: fusedRich,
      now: now + 1_000,
    });
    expect(fusedFallback.subagents).toEqual([richSubagent]);
    expect(fusedFallback.subagents[0]).not.toBe(fusedRich.subagents[0]);
  });

  it('forwards main-pane toolDetail, prevents cross-tool leakage, and forces empty toolName/toolDetail when waiting on child work', () => {
    const now = 10_000_000;
    const pane = { id: '%64', command: 'agy', title: 'agy', path: '/repo', windowId: '@6' };
    const proc = { agentType: 'antigravity', pid: 604, command: 'agy' };

    // 1. Working hook forwards toolName and toolDetail
    const reading = fusePaneAgentStatus({
      pane,
      processMatch: proc,
      hookState: {
        origin: 'hook',
        status: 'working',
        mainStatus: 'working',
        agentType: 'antigravity',
        toolName: 'read_file',
        toolDetail: '读取 stage-view.js',
        updatedAt: now,
      },
      now,
    });
    expect(reading).toMatchObject({
      status: 'working',
      mainStatus: 'working',
      heldByChildWork: false,
      toolName: 'read_file',
      toolDetail: '读取 stage-view.js',
    });

    // 2. Same toolName with omitted toolDetail or non-hook screen poll preserves prevStatus.toolDetail
    const sameToolOmitted = fusePaneAgentStatus({
      pane,
      processMatch: proc,
      hookState: {
        origin: 'hook',
        status: 'working',
        mainStatus: 'working',
        agentType: 'antigravity',
        toolName: 'read_file',
        updatedAt: now + 500,
      },
      prevStatus: reading,
      now: now + 500,
    });
    expect(sameToolOmitted).toMatchObject({
      toolName: 'read_file',
      toolDetail: '读取 stage-view.js',
    });

    const nonHookPoll = fusePaneAgentStatus({
      pane,
      processMatch: proc,
      hookState: null,
      screenMatch: { status: 'working', model: '', source: 'screen' },
      prevStatus: reading,
      now: now + 1_000,
    });
    expect(nonHookPoll).toMatchObject({
      status: 'working',
      toolName: 'read_file',
      toolDetail: '读取 stage-view.js',
    });

    // 3. Switching toolName without toolDetail clears stale prevStatus.toolDetail (no cross-tool leakage)
    const switchedTool = fusePaneAgentStatus({
      pane,
      processMatch: proc,
      hookState: {
        origin: 'hook',
        status: 'working',
        mainStatus: 'working',
        agentType: 'antigravity',
        toolName: 'run_command',
        updatedAt: now + 1_500,
      },
      prevStatus: reading,
      now: now + 1_500,
    });
    expect(switchedTool).toMatchObject({
      status: 'working',
      toolName: 'run_command',
      toolDetail: '',
    });

    // 4. Explicit empty toolDetail with empty toolName (e.g. after UserPromptSubmit) clears both stale toolName and toolDetail
    const clearedDetail = fusePaneAgentStatus({
      pane,
      processMatch: proc,
      hookState: {
        origin: 'hook',
        status: 'working',
        mainStatus: 'working',
        agentType: 'antigravity',
        toolName: '',
        toolDetail: '',
        updatedAt: now + 2_000,
      },
      prevStatus: reading,
      now: now + 2_000,
    });
    expect(clearedDetail.toolName).toBe('');
    expect(clearedDetail.toolDetail).toBe('');

    // 5. Pending approval debounce preserves prior toolName and toolDetail
    const debouncedApproval = fusePaneAgentStatus({
      pane,
      processMatch: proc,
      hookState: {
        origin: 'hook',
        status: 'permission',
        pendingApprovalDebounce: true,
        agentType: 'antigravity',
        toolName: 'ask_permission',
        toolDetail: '允许执行 rm',
        updatedAt: now + 2_500,
      },
      prevStatus: reading,
      now: now + 2_500,
    });
    expect(debouncedApproval).toMatchObject({
      status: 'working',
      mainStatus: 'working',
      toolName: 'read_file',
      toolDetail: '读取 stage-view.js',
    });

    // 6. Defense-in-depth: heldByChildWork && mainStatus === 'done' forces empty toolName and toolDetail even with stale hook/prevStatus
    const waitingChildren = fusePaneAgentStatus({
      pane,
      processMatch: proc,
      hookState: {
        origin: 'hook',
        status: 'working',
        mainStatus: 'done',
        heldByChildWork: true,
        agentType: 'antigravity',
        toolName: 'write_file',
        toolDetail: '写入 stale.js',
        subagentCount: 1,
        subagents: [{ id: 'child-1', state: 'working', status: 'working', name: 'worker-1' }],
        updatedAt: now + 3_000,
      },
      prevStatus: reading,
      now: now + 3_000,
    });
    expect(waitingChildren).toMatchObject({
      status: 'working',
      mainStatus: 'done',
      heldByChildWork: true,
      toolName: '',
      toolDetail: '',
      subagentCount: 1,
    });

    // 7. Non-working/non-permission terminal status clears toolDetail
    const doneState = fusePaneAgentStatus({
      pane,
      processMatch: proc,
      hookState: {
        origin: 'hook',
        status: 'done',
        mainStatus: 'done',
        agentType: 'antigravity',
        toolName: 'read_file',
        toolDetail: '读取 stage-view.js',
        updatedAt: now + 4_000,
      },
      prevStatus: reading,
      now: now + 4_000,
    });
    expect(doneState).toMatchObject({
      status: 'done',
      toolName: '',
      toolDetail: '',
    });
  });

  it('filters long-lived daemon server commands from Antigravity READY screens while preserving timers, finite commands, and footer-only fallbacks', () => {
    const now = 11_000_000;

    // 1. Direct classifier checks: timers/waits are never daemons
    for (const waitCmd of [
      '25m timer',
      '25m timer running',
      '5m timer running',
      'cron */5 * * * *',
      'sleep 60',
      'countdown 10m',
      'remind me in 5m',
      'alarm 08:00',
      '30分钟倒计时',
      '定时巡检',
    ]) {
      expect(isExplicitWaitOrTimerCommand(waitCmd), waitCmd).toBe(true);
      expect(isDaemonServerCommand(waitCmd), waitCmd).toBe(false);
    }

    // 2. Direct classifier checks: long-lived daemon servers / tunnels / tail -f (including variants & wrappers)
    for (const daemonCmd of [
      'node scripts/serve.mjs',
      'node scripts/serve.mjs running',
      'node scripts/serve.mjs --port 8123 running',
      'cd web && PORT=8123 node scripts/serve.mjs',
      'nohup node server.js > /tmp/dev.log 2>&1 &',
      'node server.js',
      'python3 server.py',
      'python3 manage.py runserver',
      'python3 manage.py runserver 0.0.0.0:8000',
      'php artisan serve',
      'php artisan serve --port=8080',
      'node ./dev-server.ts',
      'sh scripts/preview_server.sh',
      'go run ./cmd/server.go',
      'node http-server.mjs',
      'node static_server.cjs',
      'npm run dev',
      'npm start',
      'pnpm dev',
      'pnpm --filter web dev',
      'pnpm --filter @app/web run preview',
      'pnpm --filter web exec vite',
      'yarn start',
      'bun run serve',
      'deno task dev',
      'npm run preview',
      'npm run storybook',
      'vite --port 5173',
      'next dev',
      'next start',
      'nuxt dev',
      'astro dev',
      'svelte-kit dev',
      'webpack-dev-server',
      'http-server -p 8080',
      'live-server',
      'browser-sync start',
      'caddy run',
      'nginx -g "daemon off;"',
      'uvicorn app:app --reload',
      'uv run uvicorn app:app',
      'gunicorn app:app',
      'flask run',
      'poetry run flask run',
      'rails s',
      'rails server',
      'bundle exec rails s',
      'php -S 127.0.0.1:8000',
      'jekyll serve',
      'hugo server',
      'mkdocs serve',
      'storybook dev',
      'nodemon app.js',
      'ts-node-dev src/index.ts',
      'ngrok http 3000',
      'cloudflared tunnel run',
      'frpc -c frpc.toml',
      'localtunnel --port 3000',
      'python3 -m http.server 8123',
      'python -m http.server',
      'npx serve dist',
      'npx http-server',
      'npx live-server',
      'npx vite',
      'esbuild src/app.js --bundle --serve=8000',
      'tail -f logs/app.log',
      'tail -n 100 -F server.log',
    ]) {
      expect(isDaemonServerCommand(daemonCmd), daemonCmd).toBe(true);
    }

    // 3. Direct classifier checks: finite commands, non-execution flags, non-command positions, and `npm run watch` must NOT match
    for (const finiteCmd of [
      '',
      'npm test',
      'npm run build',
      'npm run watch',
      'npm install vite',
      'npx vitest run',
      'npx vitest run test/server.js',
      'vite build',
      'npx vite build',
      'npx vite --mode production build',
      'next build',
      'storybook build',
      'npm run build-storybook',
      'node scripts/capture.mjs',
      'node -e "console.log(\'serve.mjs\')"',
      'node --eval="console.log(\'serve.mjs\')"',
      'node --check scripts/serve.mjs',
      'git commit -m "fix server.js"',
      'git diff scripts/serve.mjs',
      'grep serve.mjs',
      'go test ./server.go',
      'cat vite.config.ts',
      'rm -rf .vite',
      'nginx -t',
      'caddy validate',
      'caddy fmt',
      'python3 manage.py migrate',
      'php artisan migrate',
      'pytest',
      'pytest tests/test_server.py',
      'cargo build',
      'curl http://localhost:8123',
      'tail -n 100 logs/app.log',
    ]) {
      expect(isDaemonServerCommand(finiteCmd), finiteCmd).toBe(false);
    }

    // O(n) trailing `running` stripping does not suffer quadratic backtracking on huge whitespace inputs
    const hugeWhitespace = `node scripts/capture.mjs${' '.repeat(50_000)}x`;
    const t0 = Date.now();
    expect(isDaemonServerCommand(hugeWhitespace)).toBe(false);
    expect(Date.now() - t0).toBeLessThan(500);

    // 4. Real %11 reproduction: READY screen with only `node scripts/serve.mjs running` + `bg 1` -> idle, stays done under fusion
    const pane11Screen = detectAgentFromScreen([
      'Swarm Done. 预览页已就绪。',
      '────────────────────────────────────────',
      '>',
      '────────────────────────────────────────',
      '  ● [23:55:14] node scripts/serve.mjs running',
      '────────────────────────────────────────',
      '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ xingju-tree (dev_yuebiao)  │  ctx ██████▒··· 66.0% · 5h 90%(3h) · bg 1',
    ].join('\n'), 'antigravity');
    expect(pane11Screen).toMatchObject({
      status: 'idle',
      source: 'screen',
      contextPct: 66,
    });
    expect(pane11Screen.backgroundCommands).toBeUndefined();

    const pane11Fused = fusePaneAgentStatus({
      pane: { id: '%11', command: 'agy', title: 'agy xingju-tree', path: '/repo/xingju-tree', windowId: '@1' },
      processMatch: { agentType: 'antigravity', pid: 1101, command: 'agy' },
      hookState: {
        status: 'done',
        mainStatus: 'done',
        agentType: 'antigravity',
        updatedAt: now - 5_000,
      },
      screenMatch: pane11Screen,
      now,
    });
    expect(pane11Fused).toMatchObject({
      status: 'done',
      mainStatus: 'done',
      workingMode: '',
      heldByChildWork: false,
      backgroundCommands: [],
    });

    // Stale persisted monitoring hook from before daemon filtering also settles back to done once READY screen returns idle
    const staleMonitoringSettled = fusePaneAgentStatus({
      pane: { id: '%11', command: 'agy', title: 'agy xingju-tree', path: '/repo/xingju-tree', windowId: '@1' },
      processMatch: { agentType: 'antigravity', pid: 1101, command: 'agy' },
      hookState: {
        status: 'monitoring',
        mainStatus: 'done',
        heldByChildWork: true,
        workingMode: 'monitoring',
        backgroundCommands: ['node scripts/serve.mjs'],
        agentType: 'antigravity',
        updatedAt: now - 20_000,
      },
      screenMatch: pane11Screen,
      now,
    });
    expect(staleMonitoringSettled).toMatchObject({
      status: 'done',
      source: 'screen',
      workingMode: '',
      backgroundCommands: [],
    });

    // 5. Mixed screen (daemon + timer) keeps monitoring with only the non-daemon timer line
    const mixedScreen = detectAgentFromScreen([
      '已启动预览并设置倒计时。',
      '>',
      '  ● [23:55:14] node scripts/serve.mjs running',
      '  ● [23:56:00] 25m timer running',
      '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ xingju-tree  │  ctx 42.0% · bg 2',
    ].join('\n'), 'antigravity');
    expect(mixedScreen).toMatchObject({
      status: 'monitoring',
      source: 'screen',
      backgroundCommands: ['25m timer running'],
      footerBgCount: 2,
    });

    // 5b. `bg 2` with only 1 visible daemon line (2nd task scrolled off) MUST stay monitoring, NOT falsely drop to idle
    const hiddenSecondTaskScreen = detectAgentFromScreen([
      '已启动预览，另一后台任务仍在运行。',
      '>',
      '  ● [23:55:14] node scripts/serve.mjs running',
      '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ xingju-tree  │  ctx 42.0% · bg 2',
    ].join('\n'), 'antigravity');
    expect(hiddenSecondTaskScreen).toMatchObject({
      status: 'monitoring',
      source: 'screen',
      footerBgCount: 2,
    });
    const hiddenSecondTaskFused = fusePaneAgentStatus({
      pane: { id: '%11b', command: 'agy', title: 'agy', path: '/repo', windowId: '@1' },
      processMatch: { agentType: 'antigravity', pid: 1102, command: 'agy' },
      hookState: {
        status: 'done',
        mainStatus: 'done',
        daemonBackgroundCommands: ['node scripts/serve.mjs'],
        daemonBackgroundCount: 1,
        agentType: 'antigravity',
        updatedAt: now - 5_000,
      },
      screenMatch: hiddenSecondTaskScreen,
      now,
    });
    expect(hiddenSecondTaskFused).toMatchObject({
      status: 'monitoring',
      source: 'screen',
    });

    // 6. Custom IsDaemon: true command (`node scripts/custom-preview.mjs`) keeps `done` under hook + screen fusion
    const customDaemonScreen = detectAgentFromScreen([
      'Preview ready.',
      '>',
      '  ● [23:55:14] node scripts/custom-preview.mjs running',
      '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ repo  │  ctx 30.0% · bg 1',
    ].join('\n'), 'antigravity');
    expect(customDaemonScreen).toMatchObject({
      status: 'monitoring',
      backgroundCommands: ['node scripts/custom-preview.mjs running'],
      footerBgCount: 1,
    });
    const customDaemonFused = fusePaneAgentStatus({
      pane: { id: '%12', command: 'agy', title: 'agy', path: '/repo', windowId: '@1' },
      processMatch: { agentType: 'antigravity', pid: 1103, command: 'agy' },
      hookState: {
        status: 'done',
        mainStatus: 'done',
        daemonBackgroundCommands: ['node scripts/custom-preview.mjs'],
        daemonBackgroundCount: 1,
        agentType: 'antigravity',
        updatedAt: now - 5_000,
      },
      screenMatch: customDaemonScreen,
      now,
    });
    expect(customDaemonFused).toMatchObject({
      status: 'done',
      source: 'hook',
      workingMode: '',
      backgroundCommands: [],
    });

    // Footer-only `bg 1` when hook already registered 1 daemon keeps `done`; an unregistered finite task still upgrades to monitoring
    const footerOnlyScreen = detectAgentFromScreen([
      'Waiting on background task.',
      '>',
      '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ repo  │  ctx 30.0% · bg 1',
    ].join('\n'), 'antigravity');
    expect(footerOnlyScreen).toMatchObject({
      status: 'monitoring',
      source: 'screen',
      footerBgCount: 1,
    });
    expect(fusePaneAgentStatus({
      pane: { id: '%12b', command: 'agy', title: 'agy', path: '/repo', windowId: '@1' },
      processMatch: { agentType: 'antigravity', pid: 1104, command: 'agy' },
      hookState: {
        status: 'done',
        mainStatus: 'done',
        daemonBackgroundCommands: ['node scripts/custom-preview.mjs'],
        daemonBackgroundCount: 1,
        agentType: 'antigravity',
        updatedAt: now - 5_000,
      },
      screenMatch: footerOnlyScreen,
      now,
    })).toMatchObject({ status: 'done', source: 'hook', workingMode: '' });

    // 7. Finite background command on READY screen still upgrades to monitoring even if pane also has a registered daemon
    const finiteBgScreen = detectAgentFromScreen([
      '后台跑测试中。',
      '>',
      '  ● [14:01:50] npm test running',
      '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ repo  │  ctx 30.0% · bg 1',
    ].join('\n'), 'antigravity');
    expect(finiteBgScreen).toMatchObject({
      status: 'monitoring',
      source: 'screen',
      backgroundCommands: ['npm test running'],
      footerBgCount: 1,
    });
    expect(fusePaneAgentStatus({
      pane: { id: '%12c', command: 'agy', title: 'agy', path: '/repo', windowId: '@1' },
      processMatch: { agentType: 'antigravity', pid: 1105, command: 'agy' },
      hookState: {
        status: 'done',
        mainStatus: 'done',
        daemonBackgroundCommands: ['node scripts/custom-preview.mjs'],
        daemonBackgroundCount: 1,
        agentType: 'antigravity',
        updatedAt: now - 5_000,
      },
      screenMatch: finiteBgScreen,
      now,
    })).toMatchObject({
      status: 'monitoring',
      source: 'screen',
      backgroundCommands: ['npm test running'],
    });
  });

  it('detects active Antigravity subagents on READY screens without false positives, isolates foreign hooks, and enforces live subagents floor', () => {
    const now = 12_000_000;

    // 1. Real %94 screen: READY footer + nested-paren Swarm Worker Working line + `· sub 4/6`
    const pane94Screen = detectAgentFromScreen([
      'Swarm workers running in parallel.',
      '────────────────────────────────────────',
      '>',
      '────────────────────────────────────────',
      '  ● Agent(worker: Swarm Worker (viz-core)) Working · 2s',
      '  ● Agent(worker: Swarm Worker (viz-render)) Working · 5s',
      '────────────────────────────────────────',
      '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ anymux (master)  │  ctx ██████▒··· 66.0% · sub 4/6',
    ].join('\n'), 'antigravity');
    expect(pane94Screen).toMatchObject({
      status: 'working',
      source: 'screen',
      model: 'Gemini 4 Neon',
      contextPct: 66,
      heldByChildWork: true,
      mainStatus: 'done',
      subagentCount: 4,
    });

    // Active line only (no sub fraction in footer) for Working / Running / Waiting / Needs you
    for (const verb of ['Working · 3s', 'Running', 'Waiting · 1s', 'Needs you']) {
      const lineOnly = detectAgentFromScreen([
        '>',
        `  ● Agent(worker: Swarm Worker (verifier)) ${verb}`,
        '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ anymux  │  ctx 40.0%',
      ].join('\n'), 'antigravity');
      expect(lineOnly, verb).toMatchObject({
        status: 'working',
        heldByChildWork: true,
        mainStatus: 'done',
        subagentCount: 1,
      });
    }

    // Footer `· sub 2/5` only (rows scrolled off) also returns working + heldByChildWork
    const footerOnlySub = detectAgentFromScreen([
      '>',
      '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ anymux  │  ctx 40.0% · sub 2/5',
    ].join('\n'), 'antigravity');
    expect(footerOnlySub).toMatchObject({
      status: 'working',
      heldByChildWork: true,
      mainStatus: 'done',
      subagentCount: 2,
    });

    // Negative checks: Done/Stopped/Idle lines, `· sub 0/6`, and %11 cumulative `· sub 118` MUST remain idle
    const zeroSubScreen = detectAgentFromScreen([
      '>',
      '  ● Agent(worker: Swarm Worker (viz-core)) Done · 12s',
      '  ● Agent(worker: Swarm Worker (verifier)) Stopped · 5s',
      '  ● Agent(worker: Swarm Worker (idle-w)) Idle',
      '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ anymux  │  ctx 66.0% · sub 0/6',
    ].join('\n'), 'antigravity');
    expect(zeroSubScreen).toMatchObject({ status: 'idle', source: 'screen' });
    expect(zeroSubScreen.heldByChildWork).toBeUndefined();

    const cumulativeSubScreen = detectAgentFromScreen([
      'Swarm Done.',
      '>',
      '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ xingju-tree  │  ctx 66.0% · sub 118',
    ].join('\n'), 'antigravity');
    expect(cumulativeSubScreen).toMatchObject({ status: 'idle', source: 'screen' });
    expect(cumulativeSubScreen.heldByChildWork).toBeUndefined();

    // P0 ReDoS regression: 100-char non-active Done line must stay linear-time (<50ms) and return idle
    const longDoneStart = Date.now();
    const longDoneScreen = detectAgentFromScreen([
      '>',
      `  ● Agent(worker: Swarm Worker (${'a'.repeat(100)})) Done · 12s`,
      '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ anymux  │  ctx 40.0%',
    ].join('\n'), 'antigravity');
    expect(Date.now() - longDoneStart).toBeLessThan(50);
    expect(longDoneScreen).toMatchObject({ status: 'idle', source: 'screen' });
    expect(longDoneScreen.heldByChildWork).toBeUndefined();

    // P2-5: malformed denominator `sub 1/0` must not falsely trigger working
    const zeroDenomScreen = detectAgentFromScreen([
      '>',
      '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ anymux  │  ctx 40.0% · sub 1/0',
    ].join('\n'), 'antigravity');
    expect(zeroDenomScreen).toMatchObject({ status: 'idle', source: 'screen' });

    // P1-4: chat body above `>` prompt quoting `● Agent(...) Working · 2s` MUST NOT trigger working
    const quotedBodyWithZeroSub = detectAgentFromScreen([
      '现场日志里看到这一行：',
      '  ● Agent(worker: Swarm Worker (viz-core)) Working · 2s',
      '────────────────────────────────────────',
      '>',
      '────────────────────────────────────────',
      '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ anymux  │  ctx 66.0% · sub 0/6',
    ].join('\n'), 'antigravity');
    expect(quotedBodyWithZeroSub).toMatchObject({ status: 'idle', source: 'screen' });
    expect(quotedBodyWithZeroSub.heldByChildWork).toBeUndefined();

    const quotedBodyNoFooterSub = detectAgentFromScreen([
      '现场日志里看到这一行：',
      '  ● Agent(worker: Swarm Worker (viz-core)) Working · 2s',
      '────────────────────────────────────────',
      '❯',
      '────────────────────────────────────────',
      '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ anymux  │  ctx 66.0%',
    ].join('\n'), 'antigravity');
    expect(quotedBodyNoFooterSub).toMatchObject({ status: 'idle', source: 'screen' });
    expect(quotedBodyNoFooterSub.heldByChildWork).toBeUndefined();

    // Even without a `>` prompt line visible, explicit `· sub 0/6` in footer wins over stale body line
    const noPromptExplicitZero = detectAgentFromScreen([
      '  ● Agent(worker: Swarm Worker (viz-core)) Working · 2s',
      '● READY [AUTO] ╱ Gemini 4 Neon (XHigh) ╱ anymux  │  ctx 66.0% · sub 0/6',
    ].join('\n'), 'antigravity');
    expect(noPromptExplicitZero).toMatchObject({ status: 'idle', source: 'screen' });
    expect(noPromptExplicitZero.heldByChildWork).toBeUndefined();

    // P1-1: agentHookFamily maps UI variants to shared hook families without changing normalizeAgentType
    expect(normalizeAgentType('claude-agent-teams')).toBe('claude-agent-teams');
    expect(normalizeAgentType('openclaude')).toBe('openclaude');
    expect(normalizeAgentType('qoder-cn')).toBe('qoder-cn');
    expect(normalizeAgentType('opencode2')).toBe('opencode2');
    expect(agentHookFamily('claude-agent-teams')).toBe('claude');
    expect(agentHookFamily('openclaude')).toBe('claude');
    expect(agentHookFamily('qoder-cn')).toBe('qoder');
    expect(agentHookFamily('opencode2')).toBe('opencode');
    expect(agentHookFamily('agy')).toBe('antigravity');

    const teamFused = fusePaneAgentStatus({
      pane: { id: '%94t', command: 'node', title: 'Claude Agent Teams', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'claude-agent-teams', pid: 9410, command: 'node' },
      hookState: {
        agentType: 'claude',
        status: 'working',
        mainStatus: 'working',
        model: 'claude-opus-4-5',
        prompt: 'Team coordination',
        toolName: 'Read',
        updatedAt: now - 100,
      },
      now,
    });
    expect(teamFused).toMatchObject({
      agentType: 'claude-agent-teams',
      status: 'working',
      source: 'hook',
      model: 'claude-opus-4-5',
      prompt: 'Team coordination',
      toolName: 'Read',
    });

    const qoderCnFused = fusePaneAgentStatus({
      pane: { id: '%94q', command: 'qoderclicn', title: 'qoder-cn', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'qoder-cn', pid: 9411, command: 'qoderclicn' },
      hookState: {
        agentType: 'qoder',
        status: 'working',
        mainStatus: 'working',
        prompt: 'Qoder CN task',
        toolName: 'Edit',
        updatedAt: now - 100,
      },
      now,
    });
    expect(qoderCnFused).toMatchObject({
      agentType: 'qoder-cn',
      status: 'working',
      source: 'hook',
      prompt: 'Qoder CN task',
      toolName: 'Edit',
    });

    // 2. Foreign hook isolation: live antigravity process ignores poisoned codex hook (model/prompt/session_ended)
    const poisonedCodexHook = {
      agentType: 'codex',
      source: 'codex',
      origin: 'hook',
      status: 'idle',
      mainStatus: 'session_ended',
      model: 'gpt-6.3-astra',
      prompt: 'codex review --base 3419d49b',
      toolName: 'exec_command',
      toolDetail: 'git diff',
      updatedAt: now - 200,
    };
    const recoveredPane94 = fusePaneAgentStatus({
      pane: { id: '%94', command: 'agy', title: 'agy anymux', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9401, command: 'agy' },
      hookState: poisonedCodexHook,
      screenMatch: pane94Screen,
      prevStatus: {
        agentType: 'codex',
        status: 'idle',
        model: 'gpt-6.3-astra',
        prompt: 'codex review --base 3419d49b',
      },
      now,
    });
    expect(recoveredPane94).toMatchObject({
      agentType: 'antigravity',
      status: 'working',
      source: 'screen',
      mainStatus: 'done',
      heldByChildWork: true,
      subagentCount: 4,
      model: 'Gemini 4 Neon',
      shortModel: 'gemini-4',
      prompt: '',
      toolName: '',
      toolDetail: '',
    });

    // Foreign hook isolated even when READY screen is idle (no gpt-6.3-astra or session_ended leakage),
    // and P2-1: when screen transitions from `sub 4/6` back to `READY · sub 0/6` (idle), subagentCount resets to 0.
    const idleIsolated = fusePaneAgentStatus({
      pane: { id: '%94b', command: 'agy', title: 'agy anymux', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9402, command: 'agy' },
      hookState: poisonedCodexHook,
      screenMatch: zeroSubScreen,
      prevStatus: recoveredPane94,
      now: now + 2_000,
    });
    expect(idleIsolated).toMatchObject({
      agentType: 'antigravity',
      status: 'done',
      mainStatus: 'done',
      model: 'Gemini 4 Neon',
      prompt: '',
      subagentCount: 0,
      subagents: [],
    });

    const settledIdleIsolated = fusePaneAgentStatus({
      pane: { id: '%94b', command: 'agy', title: 'agy anymux', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9402, command: 'agy' },
      hookState: poisonedCodexHook,
      screenMatch: zeroSubScreen,
      prevStatus: { ...idleIsolated, unread: false },
      now: now + 4_000,
    });
    expect(settledIdleIsolated).toMatchObject({
      agentType: 'antigravity',
      status: 'idle',
      mainStatus: 'idle',
      model: 'Gemini 4 Neon',
      prompt: '',
      subagentCount: 0,
      subagents: [],
    });

    // 3. Screen active-subagent promotion lifts fresh done/idle/session_ended hooks and clears stale toolName/toolDetail
    const liftedFromDoneHook = fusePaneAgentStatus({
      pane: { id: '%94c', command: 'agy', title: '✓ agy ready', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9403, command: 'agy' },
      hookState: {
        agentType: 'antigravity',
        status: 'done',
        mainStatus: 'done',
        toolName: 'edit_file',
        toolDetail: '编辑 stale.js',
        updatedAt: now - 300,
      },
      screenMatch: pane94Screen,
      now,
    });
    expect(liftedFromDoneHook).toMatchObject({
      status: 'working',
      source: 'screen',
      heldByChildWork: true,
      mainStatus: 'done',
      subagentCount: 4,
      toolName: '',
      toolDetail: '',
    });

    const liftedFromSessionEndedHook = fusePaneAgentStatus({
      pane: { id: '%94d', command: 'agy', title: '✓ agy ready', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9404, command: 'agy' },
      hookState: {
        agentType: 'antigravity',
        status: 'session_ended',
        mainStatus: 'session_ended',
        toolName: 'read_file',
        updatedAt: now - 300,
      },
      screenMatch: pane94Screen,
      now,
    });
    expect(liftedFromSessionEndedHook).toMatchObject({
      status: 'working',
      source: 'screen',
      heldByChildWork: true,
      mainStatus: 'done',
      subagentCount: 4,
      toolName: '',
      toolDetail: '',
    });

    // 4. Live subagents floor: never falls to idle/done while live subagents exist; heals session_ended -> done & clears main tool
    const liveWorkerFloor = fusePaneAgentStatus({
      pane: { id: '%94e', command: 'agy', title: 'agy', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9405, command: 'agy' },
      hookState: {
        agentType: 'antigravity',
        status: 'idle',
        mainStatus: 'session_ended',
        toolName: 'run_command',
        toolDetail: 'npm test',
        subagents: [{ id: 'w-verifier', name: 'verifier', state: 'working', status: 'working' }],
        updatedAt: now - 300,
      },
      screenMatch: zeroSubScreen,
      now,
    });
    expect(liveWorkerFloor).toMatchObject({
      status: 'working',
      heldByChildWork: true,
      mainStatus: 'done',
      subagentCount: 1,
      toolName: '',
      toolDetail: '',
    });

    // Waiting live subagent elevates to permission (not idle/done)
    const waitingWorkerFloor = fusePaneAgentStatus({
      pane: { id: '%94f', command: 'agy', title: 'agy', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9406, command: 'agy' },
      hookState: {
        agentType: 'antigravity',
        status: 'done',
        mainStatus: 'done',
        toolName: 'edit_file',
        subagents: [{ id: 'w-ask', name: 'helper', state: 'waiting', status: 'waiting' }],
        updatedAt: now - 300,
      },
      screenMatch: zeroSubScreen,
      now,
    });
    expect(waitingWorkerFloor).toMatchObject({
      status: 'permission',
      heldByChildWork: true,
      mainStatus: 'done',
      subagentCount: 1,
      toolName: '',
      toolDetail: '',
    });

    // Finished subagents (state: done/idle) do NOT falsely keep pane working
    const settledSubagents = fusePaneAgentStatus({
      pane: { id: '%94g', command: 'agy', title: 'agy', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9407, command: 'agy' },
      hookState: {
        agentType: 'antigravity',
        status: 'done',
        mainStatus: 'done',
        subagents: [{ id: 'w-done', state: 'done' }, { id: 'w-idle', state: 'idle' }],
        updatedAt: now - 300,
      },
      screenMatch: zeroSubScreen,
      now,
    });
    expect(settledSubagents).toMatchObject({
      status: 'done',
      heldByChildWork: false,
    });
  });

  it('sanitizes foreign residue from prevStatus via metadataResetAt, rejected foreign hook, and foreign OSC isolation while preserving valid fallbacks', () => {
    const now = 15_000_000;

    // 1. %94 repro: self-healed hook with metadataResetAt clears old prompt/label/model/progress/interactivePrompt/interactiveKind
    const pane94Prev = {
      agentType: 'antigravity',
      status: 'working',
      model: 'gpt-6.3-astra',
      prompt: 'Review the code changes and report findings',
      label: 'Review the code changes and report findings',
      progress: 65,
      interactivePrompt: 'Approve codex edit?',
      interactiveKind: 'approval',
      updatedAt: now - 50,
    };
    const pane94Result = fusePaneAgentStatus({
      pane: { id: '%94', command: 'agy', title: '', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9410, command: 'agy' },
      hookState: {
        origin: 'hook',
        agentType: 'antigravity',
        status: 'working',
        mainStatus: 'done',
        heldByChildWork: true,
        model: 'gemini-4-neon-xhigh',
        prompt: '',
        subagents: [{ id: 'w-verifier', name: 'verifier', state: 'working', status: 'working' }],
        metadataResetAt: now - 100,
        updatedAt: now - 100,
      },
      prevStatus: pane94Prev,
      now,
    });
    expect(pane94Result).toMatchObject({
      agentType: 'antigravity',
      status: 'working',
      model: 'gemini-4-neon-xhigh',
      shortModel: 'gemini-4',
      prompt: '',
      label: 'agy',
      progress: null,
      interactivePrompt: '',
      interactiveKind: '',
      subagentCount: 1,
      metadataResetAt: now - 100,
    });

    // Truncated ellipsis label matching prevStatus.prompt is also cleared on metadataResetAt; unrelated custom label is preserved
    const pane94TruncLabel = fusePaneAgentStatus({
      pane: { id: '%94', command: 'agy', title: '', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9410, command: 'agy' },
      hookState: {
        origin: 'hook',
        agentType: 'antigravity',
        status: 'working',
        model: 'gemini-4-neon-xhigh',
        prompt: '',
        metadataResetAt: now - 100,
        updatedAt: now - 100,
      },
      prevStatus: {
        ...pane94Prev,
        label: 'Review the code changes…',
      },
      now,
    });
    expect(pane94TruncLabel).toMatchObject({ prompt: '', label: 'agy', progress: null });

    const pane94DistinctLabel = fusePaneAgentStatus({
      pane: { id: '%94', command: 'agy', title: '', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9410, command: 'agy' },
      hookState: {
        origin: 'hook',
        agentType: 'antigravity',
        status: 'working',
        model: 'gemini-4-neon-xhigh',
        prompt: '',
        metadataResetAt: now - 100,
        updatedAt: now - 100,
      },
      prevStatus: {
        ...pane94Prev,
        label: 'Archify',
      },
      now,
    });
    expect(pane94DistinctLabel).toMatchObject({ prompt: '', label: 'Archify', progress: null });

    // 2. %89/%52 repro: rejected foreign codex hook strips matching residue (including progress/interactivePrompt/interactiveKind) while keeping uncontaminated fields
    const rejectedCodexHook = {
      origin: 'hook',
      agentType: 'codex',
      source: 'codex',
      status: 'done',
      mainStatus: 'done',
      model: 'gpt-6.3-astra',
      prompt: 'Review the current code changes in full detail',
      lastMessage: 'Codex review complete',
      toolName: 'exec_command',
      toolDetail: 'git diff HEAD',
      reason: 'codex stopped',
      progress: 40,
      interactivePrompt: 'Allow codex command execution?',
      interactiveKind: 'approval',
      updatedAt: now - 200,
    };
    const pane89Prev = {
      agentType: 'antigravity',
      status: 'done',
      unread: true,
      model: 'gpt-6.3-astra',
      prompt: 'Review the current code changes...',
      label: 'Review the current code changes…',
      lastMessage: 'Codex review complete',
      toolName: 'exec_command',
      toolDetail: 'stale tool detail',
      reason: 'codex stopped',
      progress: 40,
      interactivePrompt: 'Allow codex command execution?',
      interactiveKind: 'approval',
      contextPct: 58,
      updatedAt: now - 500,
    };
    const pane89Result = fusePaneAgentStatus({
      pane: { id: '%89', command: 'agy', title: '', path: '/repo', windowId: '@9' },
      processMatch: { agentType: 'antigravity', pid: 8901, command: 'agy' },
      hookState: rejectedCodexHook,
      prevStatus: pane89Prev,
      now,
    });
    expect(pane89Result).toMatchObject({
      agentType: 'antigravity',
      status: 'done',
      model: '',
      shortModel: '',
      prompt: '',
      label: 'agy',
      lastMessage: '',
      toolName: '',
      toolDetail: '',
      reason: '',
      progress: null,
      interactivePrompt: '',
      interactiveKind: '',
      contextPct: 58,
    });
    expect(pane89Result).not.toHaveProperty('metadataResetAt');
    // Caller's prevStatus must not be mutated
    expect(pane89Prev.model).toBe('gpt-6.3-astra');
    expect(pane89Prev.prompt).toBe('Review the current code changes...');

    // %52 partial contamination: contaminated prompt is cleared while uncontaminated same-origin model/label/lastMessage survive
    const pane52Result = fusePaneAgentStatus({
      pane: { id: '%52', command: 'agy', title: '', path: '/repo', windowId: '@5' },
      processMatch: { agentType: 'antigravity', pid: 5201, command: 'agy' },
      hookState: rejectedCodexHook,
      prevStatus: {
        agentType: 'antigravity',
        status: 'done',
        unread: true,
        model: 'Gemini 4 Neon',
        prompt: 'Review the current code changes...',
        label: 'Agent 余量',
        lastMessage: 'Antigravity quota summary',
        reason: 'antigravity done',
        updatedAt: now - 500,
      },
      now,
    });
    expect(pane52Result).toMatchObject({
      agentType: 'antigravity',
      status: 'done',
      model: 'Gemini 4 Neon',
      shortModel: 'gemini-4',
      prompt: '',
      label: 'Agent 余量',
      lastMessage: 'Antigravity quota summary',
      reason: 'antigravity done',
    });

    // Clearing matching foreign toolName (when toolDetail matches or is empty) also clears stale toolDetail and matching progress
    const pane52WorkingCleaned = fusePaneAgentStatus({
      pane: { id: '%52b', command: 'agy', title: '', path: '/repo', windowId: '@5' },
      processMatch: { agentType: 'antigravity', pid: 5202, command: 'agy' },
      hookState: {
        origin: 'hook',
        agentType: 'codex',
        status: 'working',
        toolName: 'exec_command',
        toolDetail: 'git diff HEAD',
        progress: 40,
        updatedAt: now - 100,
      },
      screenMatch: { status: 'working', source: 'screen', model: '' },
      prevStatus: {
        agentType: 'antigravity',
        status: 'working',
        toolName: 'exec_command',
        toolDetail: 'git diff HEAD',
        progress: 40,
        updatedAt: now - 500,
      },
      now,
    });
    expect(pane52WorkingCleaned).toMatchObject({
      status: 'working',
      toolName: '',
      toolDetail: '',
      progress: null,
    });

    // P2-2: coincidental same toolName with DIFFERENT non-empty toolDetail & coincidental same progress (no text residue) are preserved
    const pane52CoincidentalPreserved = fusePaneAgentStatus({
      pane: { id: '%52e', command: 'agy', title: '', path: '/repo', windowId: '@5' },
      processMatch: { agentType: 'antigravity', pid: 5205, command: 'agy' },
      hookState: {
        origin: 'hook',
        agentType: 'codex',
        status: 'working',
        toolName: 'exec_command',
        toolDetail: 'codex review --base main',
        progress: 40,
        updatedAt: now - 100,
      },
      screenMatch: { status: 'working', source: 'screen', model: '' },
      prevStatus: {
        agentType: 'antigravity',
        status: 'working',
        toolName: 'exec_command',
        toolDetail: 'npm test',
        progress: 40,
        updatedAt: now - 500,
      },
      now,
    });
    expect(pane52CoincidentalPreserved).toMatchObject({
      status: 'working',
      toolName: 'exec_command',
      toolDetail: 'npm test',
      progress: 40,
    });

    const pane52PermCleaned = fusePaneAgentStatus({
      pane: { id: '%52c', command: 'agy', title: '', path: '/repo', windowId: '@5' },
      processMatch: { agentType: 'antigravity', pid: 5203, command: 'agy' },
      hookState: {
        origin: 'hook',
        agentType: 'codex',
        status: 'permission',
        interactivePrompt: 'Approve codex write to disk?',
        interactiveKind: '',
        updatedAt: now - 100,
      },
      screenMatch: { status: 'permission', source: 'screen', model: '' },
      prevStatus: {
        agentType: 'antigravity',
        status: 'permission',
        interactivePrompt: 'Approve codex write to disk?',
        interactiveKind: 'approval',
        updatedAt: now - 500,
      },
      now,
    });
    expect(pane52PermCleaned).toMatchObject({
      status: 'permission',
      interactivePrompt: '',
      interactiveKind: '',
    });

    // P2-1: non-truncated prefix pairs must NOT falsely clear same-origin cached values
    const nonTruncatedPreserved = fusePaneAgentStatus({
      pane: { id: '%52d', command: 'agy', title: '', path: '/repo', windowId: '@5' },
      processMatch: { agentType: 'antigravity', pid: 5204, command: 'agy' },
      hookState: {
        origin: 'hook',
        agentType: 'codex',
        status: 'working',
        model: 'Gemini 4',
        prompt: 'Deploy API to staging...',
        lastMessage: 'Deploy API',
        updatedAt: now - 100,
      },
      screenMatch: { status: 'done', source: 'screen', model: '' },
      prevStatus: {
        agentType: 'antigravity',
        status: 'done',
        unread: true,
        model: 'Gemini 4 Neon',
        prompt: 'Deploy API',
        label: 'Deploy API',
        lastMessage: 'Deploy API to staging',
        updatedAt: now - 500,
      },
      now,
    });
    expect(nonTruncatedPreserved).toMatchObject({
      model: 'Gemini 4 Neon',
      prompt: 'Deploy API',
      label: 'Deploy API',
      lastMessage: 'Deploy API to staging',
    });

    // 3. P1-2: same-millisecond race (prevStatus.updatedAt === hookMetadataResetAt) still cleans via consumed metadataResetAt watermark
    const resetHook = {
      origin: 'hook',
      agentType: 'antigravity',
      status: 'working',
      mainStatus: 'done',
      heldByChildWork: true,
      model: '',
      prompt: '',
      subagents: [{ id: 'w-1', name: 'worker', state: 'working', status: 'working' }],
      metadataResetAt: now,
      updatedAt: now,
    };
    const resetRound1 = fusePaneAgentStatus({
      pane: { id: '%94r', command: 'agy', title: '', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9420, command: 'agy' },
      hookState: resetHook,
      prevStatus: {
        agentType: 'antigravity',
        status: 'working',
        model: 'gpt-6.3-astra',
        prompt: 'Review the code changes...',
        label: 'Review the code changes...',
        lastMessage: 'Old codex reply',
        toolName: 'exec_command',
        toolDetail: 'git diff',
        reason: 'old codex reason',
        progress: 72,
        interactivePrompt: 'Old codex question?',
        interactiveKind: 'question',
        updatedAt: now,
      },
      now,
    });
    expect(resetRound1).toMatchObject({
      agentType: 'antigravity',
      status: 'working',
      model: '',
      shortModel: '',
      prompt: '',
      label: 'agy',
      lastMessage: '',
      toolName: '',
      toolDetail: '',
      reason: '',
      progress: null,
      interactivePrompt: '',
      interactiveKind: '',
      metadataResetAt: now,
    });

    const resetRound2 = fusePaneAgentStatus({
      pane: { id: '%94r', command: 'agy', title: '', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9420, command: 'agy' },
      hookState: resetHook,
      screenMatch: { status: 'working', source: 'screen', model: 'Gemini 4 Neon', heldByChildWork: true, subagentCount: 1 },
      prevStatus: resetRound1,
      now: now + 1_000,
    });
    expect(resetRound2).toMatchObject({
      agentType: 'antigravity',
      status: 'working',
      model: 'Gemini 4 Neon',
      shortModel: 'gemini-4',
      metadataResetAt: now,
    });

    // Once metadataResetAt watermark is consumed, freshly observed screen model survives when screen omits model
    const resetRound3 = fusePaneAgentStatus({
      pane: { id: '%94r', command: 'agy', title: '', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9420, command: 'agy' },
      hookState: resetHook,
      screenMatch: null,
      prevStatus: resetRound2,
      now: now + 2_000,
    });
    expect(resetRound3).toMatchObject({
      model: 'Gemini 4 Neon',
      shortModel: 'gemini-4',
      metadataResetAt: now,
    });

    // 4. P1-2 & P1-3 & P2-1: foreign OSC 9999 titles (including camelCase key=value agentType/subagentCount and stale pane.command) are parsed & isolated on live Antigravity panes
    expect(detectAgentFromTitle(
      '9999;agentType=codex;state=working;model=gpt-6.3-astra;subagentCount=3;prompt=Codex review diff',
      'antigravity',
    )).toMatchObject({
      agentType: 'codex',
      status: 'working',
      model: 'gpt-6.3-astra',
      subagentCount: 3,
      prompt: 'Codex review diff',
    });

    const foreignOscIsolated = fusePaneAgentStatus({
      pane: {
        id: '%94o',
        command: 'agy',
        title: '9999;agentType=codex;state=working;model=gpt-6.3-astra;subagentCount=3;prompt=Codex review diff;title=Codex Review',
        path: '/repo',
        windowId: '@12',
      },
      processMatch: { agentType: 'antigravity', pid: 9430, command: 'agy' },
      screenMatch: { status: 'idle', source: 'screen', model: 'Gemini 4 Neon' },
      now,
    });
    expect(foreignOscIsolated).toMatchObject({
      agentType: 'antigravity',
      status: 'idle',
      model: 'Gemini 4 Neon',
      prompt: '',
      label: 'agy',
      subagentCount: 0,
    });

    // Live processMatch family takes precedence over stale pane.command when blocking foreign OSC titles
    const foreignOscOverridesStaleCmd = fusePaneAgentStatus({
      pane: {
        id: '%94d',
        command: 'codex',
        title: '9999;agent=codex;state=working;model=gpt-6.3-astra;prompt=Stale codex cmd',
        path: '/repo',
        windowId: '@12',
      },
      processMatch: { agentType: 'antigravity', pid: 9435, command: 'agy' },
      screenMatch: { status: 'idle', source: 'screen', model: 'Gemini 4 Neon' },
      now,
    });
    expect(foreignOscOverridesStaleCmd).toMatchObject({
      agentType: 'antigravity',
      status: 'idle',
      model: 'Gemini 4 Neon',
      prompt: '',
    });

    const sameFamilyOscAllowed = fusePaneAgentStatus({
      pane: {
        id: '%94t',
        command: 'node',
        title: '9999;agent=claude;state=working;model=claude-opus-4-5;prompt=Team plan;title=Team Plan',
        path: '/repo',
        windowId: '@12',
      },
      processMatch: { agentType: 'claude-agent-teams', pid: 9431, command: 'node' },
      now,
    });
    expect(sameFamilyOscAllowed).toMatchObject({
      agentType: 'claude-agent-teams',
      status: 'working',
      model: 'claude-opus-4-5',
      prompt: 'Team plan',
      label: 'Team Plan',
    });

    // 5. P2-2: normal PreToolUse hook with prompt: '' (no reset signal) preserves legitimate OSC-cached prompt/label
    const oscSeed = fusePaneAgentStatus({
      pane: {
        id: '%94p',
        command: 'agy',
        title: '9999;agent=antigravity;state=working;prompt=Investigate memory leak;title=Investigate memory leak',
        path: '/repo',
        windowId: '@12',
      },
      processMatch: { agentType: 'antigravity', pid: 9440, command: 'agy' },
      now,
    });
    expect(oscSeed).toMatchObject({
      prompt: 'Investigate memory leak',
      label: 'Investigate memory leak',
    });

    const preToolEmptyPromptPreserved = fusePaneAgentStatus({
      pane: { id: '%94p', command: 'agy', title: '', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9440, command: 'agy' },
      hookState: {
        origin: 'hook',
        agentType: 'antigravity',
        status: 'working',
        toolName: 'read_file',
        prompt: '',
        metadataResetAt: 0,
        updatedAt: now + 500,
      },
      prevStatus: oscSeed,
      now: now + 500,
    });
    expect(preToolEmptyPromptPreserved).toMatchObject({
      status: 'working',
      toolName: 'read_file',
      prompt: 'Investigate memory leak',
      label: 'Investigate memory leak',
    });
    expect(preToolEmptyPromptPreserved).not.toHaveProperty('metadataResetAt');

    // Compatibility regressions: omitted prompt (undefined) and origin === 'screen' keep prevStatus.prompt fallback
    const omittedPromptFallback = fusePaneAgentStatus({
      pane: { id: '%94c', command: 'agy', title: '', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9421, command: 'agy' },
      hookState: {
        origin: 'hook',
        agentType: 'antigravity',
        status: 'working',
        updatedAt: now - 100,
      },
      prevStatus: {
        agentType: 'antigravity',
        status: 'working',
        prompt: 'Preserve fixture prompt',
        label: 'Preserve fixture prompt',
        updatedAt: now - 500,
      },
      now,
    });
    expect(omittedPromptFallback).toMatchObject({
      prompt: 'Preserve fixture prompt',
      label: 'Preserve fixture prompt',
    });

    const screenOriginFallback = fusePaneAgentStatus({
      pane: { id: '%94s', command: 'agy', title: '', path: '/repo', windowId: '@12' },
      processMatch: { agentType: 'antigravity', pid: 9422, command: 'agy' },
      hookState: {
        origin: 'screen',
        agentType: 'antigravity',
        status: 'working',
        prompt: '',
        updatedAt: now - 100,
      },
      prevStatus: {
        agentType: 'antigravity',
        status: 'working',
        prompt: 'Preserve screen prompt',
        label: 'Preserve screen prompt',
        updatedAt: now - 500,
      },
      now,
    });
    expect(screenOriginFallback).toMatchObject({
      prompt: 'Preserve screen prompt',
      label: 'Preserve screen prompt',
    });
  });

  it('detects Antigravity, Gemini, and generic agent startup trust/menu dialogs with trailing INIT/ctx bars while guarding against scrollback false positives', () => {
    // 1. Real Antigravity folder trust screen with O/○ INIT + ctx footer bars
    const agyTrust = detectAgentFromScreen([
      'Accessing workspace:',
      '',
      '/Users/massachusetts/projects/Tmi',
      '',
      'Do you trust the contents of this project?',
      '',
      'Antigravity CLI requires permission to read, edit, and execute files here.',
      '',
      '> Yes, I trust this folder',
      '  No, exit',
      '',
      '↑/↓ Navigate · enter Confirm',
      'O INIT [AUTO] ╱ Orchestrator (Neon) ╱ Tmi (develop_farmer)',
      'ctx ·········· 0.0% · 5h 88%(3h38m) · wk 58%(5d17h)',
    ].join('\n'), 'antigravity');
    expect(agyTrust).toMatchObject({
      status: 'permission',
      source: 'screen',
      interactiveKind: 'trust',
      reason: 'Do you trust the contents of this project?',
      interactivePrompt: JSON.stringify({ folderTrust: { trustSend: '\r', escBack: false } }),
    });

    // Cursor moved to option 2 computes arrow-up + Enter
    const agyTrustSecondSelected = detectAgentFromScreen([
      'Do you trust the contents of this project?',
      '  Yes, I trust this folder',
      '> No, exit',
      '↑/↓ Navigate · enter Confirm',
      '○ INIT [AUTO] ╱ Orchestrator (Neon) ╱ Tmi',
      'ctx ·········· 0.0%',
    ].join('\n'), 'antigravity');
    expect(agyTrustSecondSelected).toMatchObject({
      status: 'permission',
      interactiveKind: 'trust',
      interactivePrompt: JSON.stringify({ folderTrust: { trustSend: '\x1b[A\r', escBack: false } }),
    });

    // 2. Gemini CLI trust dialog (● bullet + 3 options + (Use Enter to select))
    const geminiTrust = detectAgentFromScreen([
      'Do you trust this folder?',
      '● 1. Trust folder',
      '  2. Trust parent folder (/Users/me)',
      '  3. Don\'t trust',
      '(Use Enter to select)',
    ].join('\n'), 'gemini');
    expect(geminiTrust).toMatchObject({
      status: 'permission',
      interactiveKind: 'trust',
      reason: 'Do you trust this folder?',
      interactivePrompt: JSON.stringify({ folderTrust: { trustSend: '\r', escBack: false } }),
    });

    const geminiTrustThirdSelected = detectAgentFromScreen([
      'Do you trust this folder?',
      '  1. Trust folder',
      '  2. Trust parent folder (/Users/me)',
      '● 3. Don\'t trust',
      '(Use Enter to select)',
    ].join('\n'), 'gemini');
    expect(geminiTrustThirdSelected).toMatchObject({
      status: 'permission',
      interactiveKind: 'trust',
      interactivePrompt: JSON.stringify({ folderTrust: { trustSend: '\x1b[A\x1b[A\r', escBack: false } }),
    });

    // 3. Generic non-allowlisted agents (opencode / qoder) also surface trust & startup menus
    const opencodeTrust = detectAgentFromScreen([
      'Trust this repository?',
      '❯ 1. Yes, continue',
      '  2. No, exit',
      'Enter to confirm · Esc to cancel',
    ].join('\n'), 'opencode');
    expect(opencodeTrust).toMatchObject({
      status: 'permission',
      interactiveKind: 'trust',
      interactivePrompt: JSON.stringify({ folderTrust: { trustSend: '\r', escBack: false } }),
    });

    const qoderMenu = detectAgentFromScreen([
      'Update available · 2.1.0',
      '❯ 1. Update now',
      '  2. Skip',
      'Enter to confirm · Esc to cancel',
    ].join('\n'), 'qoder');
    expect(qoderMenu).toMatchObject({
      status: 'permission',
      interactiveKind: 'menu',
    });

    // 4. Residual scrollback once Antigravity is READY or WORK must never false-match trust
    expect(detectAgentFromScreen([
      'Do you trust the contents of this project?',
      '> Yes, I trust this folder',
      '  No, exit',
      '● READY [AUTO] ╱ Orchestrator (Neon) ╱ Tmi (develop_farmer)',
      'ctx ·········· 0.0%',
    ].join('\n'), 'antigravity')).toMatchObject({ status: 'idle' });

    expect(detectAgentFromScreen([
      'Do you trust the contents of this project?',
      '> Yes, I trust this folder',
      '◆ WORK [AUTO] ╱ Orchestrator (Neon) ╱ Tmi (develop_farmer)',
    ].join('\n'), 'antigravity')).toMatchObject({ status: 'working' });
  });
});
