import { describe, expect, it } from 'vitest';
import {
  buildPaneCardModel, cleanTerminalLines, createStableOrderController, DONE_FRESH_MS,
} from '../../plugins/workbench/client/stage-card-model.js';

const entry = (meta = {}) => ({ paneId: '%3', meta: { index: 2, command: 'zsh', cwd: '/work/anymux', ...meta } });

function withTerminal(lines, meta) {
  return {
    ...entry(meta),
    term: { buffer: { active: { length: lines.length, getLine: (i) => ({
      isWrapped: typeof lines[i] === 'object' && lines[i].isWrapped === true,
      translateToString: () => typeof lines[i] === 'object' ? lines[i].text : lines[i],
    }) } } },
  };
}

describe('terminal excerpts', () => {
  it.each([
    ['#2', ['◆ WORK [AUTO] / Orchestrator (Neon)', '──────', '❯']],
    ['#4', ['● READY [AUTO]', '⠇', '? for shortcuts']],
    ['#5', ['esc to interrupt', 'shift+tab to cycle', 'bypass permissions']],
    ['#6', ['ctrl+c to quit', 'context: 90%', 'me@host:~$', '╭────────╮']],
  ])('filters screenshot chrome %s while preserving localized output', (_, noise) => {
    expect(cleanTerminalLines(['\u001b[32m• 已完成验证\u001b[0m', '⠋ Running unit tests', ...noise]))
      .toEqual(['已完成验证', 'Running unit tests']);
  });

  it('limits its scan to the last 40 lines and keeps recent lines in display order', () => {
    const noise = Array(38).fill('────');
    expect(cleanTerminalLines(['old', 'newer', ...noise, 'newest'].join('\n'))).toEqual(['newer', 'newest']);
    expect(cleanTerminalLines(['old', ...noise, '────', 'fresh'], 3)).toEqual(['fresh']);
  });

  it('joins soft-wrapped xterm lines before extracting a terminal excerpt', () => {
    const model = buildPaneCardModel(withTerminal([
      { text: 'A paragraph that was ', isWrapped: false },
      { text: 'soft wrapped by xterm', isWrapped: true },
    ]), { status: 'idle' });
    expect(model.primaryText).toBe('A paragraph that was soft wrapped by xterm');
  });

  it('filters Antigravity, Codex, and Claude TUI footer chrome', () => {
    expect(cleanTerminalLines([
      'A useful answer',
      'ctx █▓░▒· 18.2%', '· Orchestrator ·', '5h 73% ·', 'esc to cancel', 'Press up to edit queued messages',
      '57% context left', 'tab to queue', 'accept edits on', 'plan mode on', 'auto-compact', '❯ Try "..."',
    ])).toEqual(['A useful answer']);
  });
});

describe('pane card models', () => {
  it('uses a meaningful agent prompt for an attention card', () => {
    const model = buildPaneCardModel(withTerminal(['WORK [AUTO]', '❯']), {
      status: 'needs_you', gitInfo: { branch: 'feature' },
      agentInfo: { lastMessage: 'WORK [AUTO]', prompt: 'Approve the migration?', shortModel: 'gpt-5', subagentCount: 2 },
    });
    expect(model).toMatchObject({
      paneId: '%3', index: 2, scenario: 'agent_needs_you', compact: false, primaryTone: 'attention',
      primaryText: 'Approve the migration?', metaItems: ['gpt-5', '+2', 'feature'],
    });
  });

  it('finds the first error even when newer terminal lines are routine', () => {
    const model = buildPaneCardModel(withTerminal(['Fatal: missing configuration', 'retry scheduled', 'waiting']), {
      status: 'failed', serverSummary: { text: 'INFO: starting' }, agentInfo: { lastMessage: 'Error: request failed' },
    });
    expect(model).toMatchObject({
      scenario: 'agent_failed', compact: false, primaryTone: 'danger', primaryText: 'Fatal: missing configuration',
    });
  });

  it('prefers team checkpoint progress and rejects out-of-range percentages', () => {
    const ctx = {
      status: 'working', agentInfo: { progress: 0, lastMessage: 'Running tests', shortModel: 'gpt-5' },
      teamWorker: { checkpoint_text: 'Checking tests\nReviewing routes' },
    };
    expect(buildPaneCardModel(entry(), ctx)).toMatchObject({
      scenario: 'agent_working', compact: false, primaryTone: 'default',
      primaryText: 'Checking tests\nReviewing routes', progress: 0, spineSnippet: 'Checking tests Reviewing routes',
    });
    expect(buildPaneCardModel(entry(), { ...ctx, agentInfo: { progress: 101 } }).progress).toBeNull();
    expect(buildPaneCardModel(entry(), { status: 'working' }).compact).toBe(true);
  });

  it('expires the success treatment for done cards after thirty minutes', () => {
    const updatedAt = 100;
    const recent = { status: 'done', now: updatedAt + DONE_FRESH_MS, agentInfo: { updatedAt, lastMessage: 'Tests passed' } };
    expect(buildPaneCardModel(entry(), recent)).toMatchObject({
      scenario: 'agent_done', staleDone: false, compact: false, primaryTone: 'success', primaryText: 'Tests passed',
    });
    expect(buildPaneCardModel(entry(), {
      ...recent, now: recent.now + 1, agentInfo: { updatedAt, lastMessage: '● READY [AUTO]' },
    })).toMatchObject({ staleDone: true, compact: true, primaryText: '' });
    expect(buildPaneCardModel(entry(), { ...recent, now: recent.now + 1 }))
      .toMatchObject({ staleDone: true, compact: false, primaryText: 'Tests passed' });
  });

  it.each([
    ['browser', { url: 'https://example.test:8443/docs/intro?token=private' }, 'example.test:8443/docs/intro'],
    ['diff', { path: '/work/anymux', file: 'plugins/workbench/client/stage.js' }, 'plugins/workbench/client/stage.js'],
    ['diff', { commit: '1234abcd5678', stats: { additions: 5, deletions: 2 } }, '1234abcd · +5 −2'],
    ['doc', { path: '/work/guide.md#layout', section: 'Layout' }, 'guide.md · Layout'],
  ])('renders a concise %s rich pane', (kind, payload, primaryText) => {
    expect(buildPaneCardModel(entry({ kind, payload: JSON.stringify(payload) }))).toMatchObject({
      scenario: 'rich', compact: false, primaryTone: 'accent', primaryText,
    });
  });

  it('normalizes server announcements and avoids repeating the URL', () => {
    const pane = withTerminal(['listening on :3000', 'GET /health 200'], { command: 'node' });
    expect(buildPaneCardModel(pane)).toMatchObject({
      scenario: 'dev_server', compact: false, primaryTone: 'accent', openUrl: 'http://localhost:3000',
      primaryText: 'http://localhost:3000\nGET /health 200', metaItems: ['node', ':3000', 'anymux'],
    });
    expect(buildPaneCardModel(entry({ command: 'node' }), { ports: [5173] }).openUrl).toBe('http://localhost:5173');
    expect(buildPaneCardModel(entry(), { serverSummary: { url: 'https://example.test:8443/ready' } })).toMatchObject({
      openUrl: 'https://example.test:8443/ready', primaryText: 'https://example.test:8443/ready',
    });
  });

  it('keeps idle shells compact and omits placeholder labels', () => {
    const model = buildPaneCardModel(withTerminal(['◆ WORK [AUTO]', '(master) ❯']), { gitInfo: { branch: 'main' } });
    expect(model).toMatchObject({ scenario: 'shell_or_tool', compact: true, primaryText: '', spineSnippet: 'anymux · main' });
    expect(JSON.stringify(model)).not.toMatch(/运行中|等待中|点击切换|空闲/);
    expect(buildPaneCardModel(withTerminal(['Loaded symbols'], { command: 'lldb' }))).toMatchObject({
      primaryText: 'Loaded symbols', compact: false, primaryTone: 'mono',
    });
    expect(buildPaneCardModel(entry(), { serverSummary: { kindHint: 'empty', url: null } }).compact).toBe(true);
  });

  it('builds a Swift card from AgentStatus and the server excerpt without an xterm buffer', () => {
    const model = buildPaneCardModel(entry(), {
      serverId: 'mac',
      agentStatus: { getPane: (server, paneId) => server === 'mac' && paneId === '%3'
        ? { agentType: 'codex', status: 'working', shortModel: 'gpt-5' } : null },
      globalAgentIcons: new Map([['codex', '<svg/>']]),
      serverSummary: { text: 'Building native app\n⠇' },
    });
    expect(model).toMatchObject({
      scenario: 'agent_working', compact: false, primaryText: 'Building native app', iconSvg: '<svg/>',
    });
  });

  it.each([[69.9, null], [70, 'warn'], [84.9, 'warn'], [85, 'danger']])(
    'sets the context threshold for %s percent', (contextPct, contextLevel) => {
      expect(buildPaneCardModel(entry(), { status: 'working', agentInfo: { contextPct } }))
        .toMatchObject({ contextPct, contextLevel });
    },
  );

  it('keeps idle agent summaries semantic and never repeats the CLI binary', () => {
    const model = buildPaneCardModel(entry({ command: 'agy' }), {
      status: 'idle', agentInfo: { agentType: 'antigravity', lastMessage: 'Indexing the project', command: 'agy' },
    });
    expect(model).toMatchObject({ scenario: 'agent_idle', compact: false, primaryText: 'Indexing the project' });
    expect(model.metaItems).not.toContain('agy');
  });

  it('deduplicates shared window context and preserves dirty counts and tool verbs', () => {
    const model = buildPaneCardModel(entry({ cwd: '/work/anymux', branch: 'feature' }), {
      status: 'working',
      agentInfo: { agentType: 'codex', toolName: 'edit_file', contextPct: 82 },
      gitInfo: [{ branch: 'feature', dirtyCount: 3 }],
      windowContext: { sharedCwd: 'anymux', sharedBranch: 'feature' },
    });
    expect(model).toMatchObject({
      actionVerb: '编辑', contextPct: 82, contextLevel: 'warn', metaItems: ['feature', '±3'], metaLeft: ['feature', '±3'],
    });
    const clean = buildPaneCardModel(entry({ cwd: '/work/anymux', branch: 'feature' }), {
      status: 'working', agentInfo: { agentType: 'codex' }, gitInfo: { branch: 'feature', dirtyCount: 0 },
      windowContext: { sharedCwd: 'anymux', sharedBranch: 'feature' },
    });
    expect(clean.metaItems).toEqual([]);
  });

  it('exposes a confirmation verb without changing the primary prompt text', () => {
    const model = buildPaneCardModel(entry(), {
      status: 'needs_you', agentInfo: { agentType: 'codex', prompt: 'Approve this change?', interactivePrompt: true },
    });
    expect(model).toMatchObject({ actionVerb: '待确认', primaryText: 'Approve this change?' });
  });
});

describe('stable card order', () => {
  const a = { paneId: 'a', meta: { index: 0 } };
  const b = { paneId: 'b', meta: { index: 1 } };
  const c = { paneId: 'c', meta: { index: 2 } };

  it('defers rank churn until the candidate order holds for three seconds', () => {
    const controller = createStableOrderController();
    const status = { a: 'working', b: 'idle' };
    const at = (ms) => controller.sort([a, b], (pane) => status[pane.paneId], ms);
    expect(at(0)).toEqual([a, b]);
    status.a = 'done';
    status.b = 'working';
    expect(at(100)).toEqual([a, b]);
    status.b = 'idle';
    expect(at(2000)).toEqual([a, b]);
    status.b = 'working';
    expect(at(2100)).toEqual([a, b]);
    expect(at(5099)).toEqual([a, b]);
    expect(at(5100)).toEqual([b, a]);
  });

  it('escalates urgency immediately except while frozen and appends new panes during hover', () => {
    const controller = createStableOrderController();
    const status = { a: 'working', b: 'idle', c: 'needs_you' };
    const order = (entries, now) => controller.sort(entries, (pane) => status[pane.paneId], now);
    expect(order([a, b], 0)).toEqual([a, b]);
    status.b = 'failed';
    expect(order([a, b], 1)).toEqual([b, a]);
    controller.freeze();
    expect(controller.isFrozen()).toBe(true);
    expect(order([c, a, b], 100)).toEqual([b, a, c]);
    expect(order([c, b], 5000)).toEqual([b, c]);
    controller.unfreeze();
    expect(order([b, c], 5001)).toEqual([c, b]);
    controller.reset();
    expect(order([a, b], 5002)).toEqual([b, a]);
  });
});
