import { describe, it, expect } from 'vitest';
import { extractCommandWorkingDir, resolveHookPaneAttribution } from '../../lib/agent-hooks/pane-resolver.js';

describe('pane-resolver stale TMUX_PANE re-attribution', () => {
  it('extracts -C / --cd / --cwd flags cleanly', () => {
    expect(extractCommandWorkingDir('codex -C /Users/me/worktrees/windows-instance-reimage-20261209 prompt...'))
      .toBe('/Users/me/worktrees/windows-instance-reimage-20261209');
    expect(extractCommandWorkingDir('codex --cwd="/Users/me/repo with spaces/" --model gpt-6'))
      .toBe('/Users/me/repo with spaces');
    expect(extractCommandWorkingDir("codex --cd '/Users/me/project'"))
      .toBe('/Users/me/project');
    expect(extractCommandWorkingDir('codex')).toBe('');
  });

  it('re-attributes dead app-server-daemon pane (%31) using codex -C dir, remembers session_id, and skips ambiguous targets', () => {
    const livePanes = [
      {
        paneId: '%72',
        sessionName: 'DataAnt',
        windowId: '@0',
        windowIndex: 0,
        windowName: 'Windows',
        command: 'codex',
        title: '检查 Windows 镜像语言 | windows',
        path: '/Users/me/projects/dataant-win',
        agentType: 'codex',
        processCommandLine: 'codex',
        sessionAgentId: '',
      },
      {
        paneId: '%118',
        sessionName: 'DataAnt',
        windowId: '@38',
        windowIndex: 3,
        windowName: 'codex-reimage',
        command: 'codex',
        title: '[ ! ] Action Required | Implement Windows VM reimage | windows-instance-reim...',
        path: '/Users/me',
        agentType: 'codex',
        processCommandLine: 'codex -C /Users/me/worktrees/windows-instance-reimage-20261209 You are autonomous...',
        sessionAgentId: '',
      },
    ];
    const sessionMap = new Map();

    // Dead pane %31 in worktree subdir matches %118 via `-C` prefix match
    const patch = resolveHookPaneAttribution({
      agent: 'codex',
      event: 'PreToolUse',
      paneId: '%31',
      session_id: 'sess-reimage-1',
      cwd: '/Users/me/worktrees/windows-instance-reimage-20261209/dataant-win',
    }, livePanes, sessionMap);

    expect(patch).toEqual({
      paneId: '%118',
      session: 'DataAnt',
      windowId: '@38',
      windowIndex: 3,
      windowName: 'codex-reimage',
    });
    expect(sessionMap.get('sess-reimage-1')).toBe('%118');

    // Next hook with same session_id resolves via sessionMap even without matching subdir
    const bySession = resolveHookPaneAttribution({
      agent: 'codex',
      event: 'Stop',
      paneId: '%31',
      session_id: 'sess-reimage-1',
    }, livePanes, sessionMap);
    expect(bySession?.paneId).toBe('%118');

    // Valid live pane enriches blank session/window metadata instead of overriding paneId
    const enriched = resolveHookPaneAttribution({
      agent: 'codex',
      event: 'Stop',
      paneId: '%118',
      cwd: '/Users/me/worktrees/windows-instance-reimage-20261209',
    }, livePanes, sessionMap);
    expect(enriched).toEqual({
      session: 'DataAnt',
      windowId: '@38',
      windowIndex: 3,
      windowName: 'codex-reimage',
    });

    // Dead pane with unrelated cwd and 2 live codex panes must NOT guess ambiguously
    const ambiguous = resolveHookPaneAttribution({
      agent: 'codex',
      event: 'Stop',
      paneId: '%999',
      session_id: 'unknown-sess',
      cwd: '/tmp/unrelated',
    }, livePanes, sessionMap);
    expect(ambiguous).toBeNull();
  });

  it('keeps Antigravity child and unresolved sidechain hooks pinned to their live pane instead of jumping by cwd', () => {
    const livePanes = [
      {
        paneId: '%12',
        sessionName: 'DataAnt',
        windowId: '@0',
        windowIndex: 1,
        windowName: 'Windows',
        command: 'agy',
        title: 'agy',
        path: '/Users/me/workspace/dataant',
        agentType: 'antigravity',
        processCommandLine: 'agy --conversation main-A',
        sessionAgentId: 'main-A',
      },
      {
        paneId: '%13',
        sessionName: 'DataAnt',
        windowId: '@0',
        windowIndex: 1,
        windowName: 'Windows',
        command: 'agy',
        title: 'agy',
        path: '/Users/me/workspace/dataant/windows',
        agentType: 'antigravity',
        processCommandLine: 'agy --conversation main-B',
        sessionAgentId: 'main-B',
      },
    ];
    const sessionMap = new Map([['main-A', '%12'], ['main-B', '%13']]);

    // Child conversation running inside %13's subdir stays on %12 via rootConversationId and does not pollute sessionMap
    const childPatch = resolveHookPaneAttribution({
      agent: 'antigravity',
      event: 'PreToolUse',
      paneId: '%12',
      conversationId: 'sub-A1',
      rootConversationId: 'main-A',
      cwd: '/Users/me/workspace/dataant/windows',
    }, livePanes, sessionMap);
    expect(childPatch?.paneId).toBeUndefined();
    expect(childPatch?.session).toBe('DataAnt');
    expect(sessionMap.has('sub-A1')).toBe(false);

    // Child SessionEnd must not evict main-A from sessionMap
    resolveHookPaneAttribution({
      agent: 'antigravity',
      event: 'SessionEnd',
      paneId: '%12',
      conversationId: 'sub-A1',
      rootConversationId: 'main-A',
    }, livePanes, sessionMap);
    expect(sessionMap.get('main-A')).toBe('%12');

    // Unresolved Antigravity sidechain on live %12 must not jump to %13 solely on cwd
    const unresolved = resolveHookPaneAttribution({
      agent: 'antigravity',
      event: 'SessionStart',
      paneId: '%12',
      conversationId: 'sub-A2',
      cwd: '/Users/me/workspace/dataant/windows',
    }, livePanes, sessionMap);
    expect(unresolved?.paneId).toBeUndefined();
    expect(unresolved?.session).toBe('DataAnt');
    expect(sessionMap.has('sub-A2')).toBe(false);
  });

  it('ignores nested foreign-agent subprocesses (e.g. codex review inside agy), prevents same-repo cross-hijack, and preserves shared-daemon & dead-pane contracts', () => {
    const livePanes = [
      {
        paneId: '%94',
        sessionName: 'Dev',
        windowId: '@12',
        windowIndex: 2,
        windowName: 'Archify',
        command: 'agy',
        title: 'agy tmux-web-panel',
        path: '/Users/me/projects/tmux-web-panel',
        agentType: 'antigravity',
        processCommandLine: 'agy',
        sessionAgentId: 'agy-root-94',
      },
      {
        paneId: '%72',
        sessionName: 'Dev',
        windowId: '@5',
        windowIndex: 1,
        windowName: 'codex-same-repo',
        command: 'codex',
        title: 'codex | tmux-web-panel',
        path: '/Users/me/projects/tmux-web-panel',
        agentType: 'codex',
        processCommandLine: 'codex',
        sessionAgentId: '',
      },
      {
        paneId: '%88',
        sessionName: 'Dev',
        windowId: '@9',
        windowIndex: 3,
        windowName: 'codex-other-bound',
        command: 'codex',
        title: 'codex | other-repo',
        path: '/Users/me/projects/other-repo',
        agentType: 'codex',
        processCommandLine: 'codex',
        sessionAgentId: 'codex-sess-88',
      },
      {
        paneId: '%89',
        sessionName: 'Dev',
        windowId: '@10',
        windowIndex: 4,
        windowName: 'codex-unbound-third',
        command: 'codex',
        title: 'codex | third-repo',
        path: '/Users/me/projects/third-repo',
        agentType: 'codex',
        processCommandLine: 'codex',
        sessionAgentId: '',
      },
    ];
    const sessionMap = new Map([['codex-mapped-72', '%72']]);

    // 1. Nested `codex review` inside %94 (agy) in the same repo MUST be ignored, NEVER cross-hijacking unbound %72
    for (const event of ['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd']) {
      const res = resolveHookPaneAttribution({
        agent: 'codex',
        event,
        paneId: '%94',
        session_id: 'codex-review-ephemeral',
        cwd: '/Users/me/projects/tmux-web-panel',
      }, livePanes, sessionMap);
      expect(res, event).toEqual({ ignore: true, reason: 'foreign_agent_subprocess' });
    }
    expect(sessionMap.has('codex-review-ephemeral')).toBe(false);

    // Subdir inside %94's repo also skips cwd/title guessing and ignores
    expect(resolveHookPaneAttribution({
      agent: 'codex',
      event: 'PreToolUse',
      paneId: '%94',
      session_id: 'codex-review-subdir',
      cwd: '/Users/me/projects/tmux-web-panel/lib/agent-hooks',
    }, livePanes, sessionMap)).toEqual({ ignore: true, reason: 'foreign_agent_subprocess' });

    // 2. Unrelated cwd from foreign %94 must NOT steal a same-agent pane already bound to a different sessionAgentId (%88)
    expect(resolveHookPaneAttribution({
      agent: 'codex',
      event: 'UserPromptSubmit',
      paneId: '%94',
      session_id: 'codex-review-other-worktree',
      cwd: '/Users/me/projects/other-repo',
    }, livePanes, sessionMap)).toEqual({ ignore: true, reason: 'foreign_agent_subprocess' });

    // 3. Unrelated cwd matching an unbound same-agent pane (%89) still allows shared-daemon Step 2 routing
    const routedUnbound = resolveHookPaneAttribution({
      agent: 'codex',
      event: 'PreToolUse',
      paneId: '%94',
      session_id: 'codex-shared-third',
      cwd: '/Users/me/projects/third-repo',
    }, livePanes, sessionMap);
    expect(routedUnbound).toEqual({
      paneId: '%89',
      session: 'Dev',
      windowId: '@10',
      windowIndex: 4,
      windowName: 'codex-unbound-third',
    });
    expect(sessionMap.get('codex-shared-third')).toBe('%89');

    // 4. Shared daemon carrying exact session_id already mapped in sessionMap or sessionAgentId STILL routes in Step 1
    const routedByMap = resolveHookPaneAttribution({
      agent: 'codex',
      event: 'Stop',
      paneId: '%94',
      session_id: 'codex-mapped-72',
      cwd: '/Users/me/projects/tmux-web-panel',
    }, livePanes, sessionMap);
    expect(routedByMap?.paneId).toBe('%72');

    const routedByBinding = resolveHookPaneAttribution({
      agent: 'codex',
      event: 'Stop',
      paneId: '%94',
      session_id: 'codex-sess-88',
      cwd: '/Users/me/projects/other-repo',
    }, livePanes, sessionMap);
    expect(routedByBinding?.paneId).toBe('%88');

    // 5. Dead pane (!direct) with no match still returns null (existing contract preserved)
    expect(resolveHookPaneAttribution({
      agent: 'codex',
      event: 'Stop',
      paneId: '%999',
      session_id: 'unknown-dead',
      cwd: '/tmp/no-match',
    }, livePanes, sessionMap)).toBeNull();
  });

  it('treats same-family agent variants (claude-agent-teams/openclaude -> claude, qoder-cn -> qoder, opencode2 -> opencode) as compatible while still blocking foreign agents', () => {
    const livePanes = [
      {
        paneId: '%41',
        sessionName: 'Dev',
        windowId: '@4',
        windowIndex: 1,
        windowName: 'teams',
        command: 'node',
        title: 'Claude Agent Teams',
        path: '/Users/me/projects/app',
        agentType: 'claude-agent-teams',
        processCommandLine: 'node /opt/bin/claude-agent-teams',
        sessionAgentId: 'cl-team-1',
      },
      {
        paneId: '%42',
        sessionName: 'Dev',
        windowId: '@4',
        windowIndex: 1,
        windowName: 'openclaude',
        command: 'openclaude',
        title: 'openclaude',
        path: '/Users/me/projects/app2',
        agentType: 'openclaude',
        processCommandLine: 'openclaude',
        sessionAgentId: 'oc-1',
      },
      {
        paneId: '%43',
        sessionName: 'Dev',
        windowId: '@4',
        windowIndex: 1,
        windowName: 'qoder-cn',
        command: 'qoderclicn',
        title: 'qoder-cn',
        path: '/Users/me/projects/app3',
        agentType: 'qoder-cn',
        processCommandLine: 'qoderclicn',
        sessionAgentId: 'qcn-1',
      },
      {
        paneId: '%44',
        sessionName: 'Dev',
        windowId: '@4',
        windowIndex: 1,
        windowName: 'opencode2',
        command: 'opencode2',
        title: 'opencode2',
        path: '/Users/me/projects/app4',
        agentType: 'opencode2',
        processCommandLine: 'opencode2',
        sessionAgentId: 'opc2-1',
      },
    ];
    const sessionMap = new Map();

    // Same-family hooks enrich normally and are NEVER ignored as foreign_agent_subprocess
    expect(resolveHookPaneAttribution({
      agent: 'claude',
      event: 'PreToolUse',
      paneId: '%41',
      session_id: 'cl-team-1',
      cwd: '/Users/me/projects/app',
    }, livePanes, sessionMap)).toEqual({
      session: 'Dev',
      windowId: '@4',
      windowIndex: 1,
      windowName: 'teams',
    });

    expect(resolveHookPaneAttribution({
      agent: 'claude',
      event: 'PreToolUse',
      paneId: '%42',
      session_id: 'oc-1',
      cwd: '/Users/me/projects/app2',
    }, livePanes, sessionMap)).toEqual({
      session: 'Dev',
      windowId: '@4',
      windowIndex: 1,
      windowName: 'openclaude',
    });

    expect(resolveHookPaneAttribution({
      agent: 'qoder',
      event: 'PreToolUse',
      paneId: '%43',
      session_id: 'qcn-1',
      cwd: '/Users/me/projects/app3',
    }, livePanes, sessionMap)).toEqual({
      session: 'Dev',
      windowId: '@4',
      windowIndex: 1,
      windowName: 'qoder-cn',
    });

    expect(resolveHookPaneAttribution({
      agent: 'opencode',
      event: 'PreToolUse',
      paneId: '%44',
      session_id: 'opc2-1',
      cwd: '/Users/me/projects/app4',
    }, livePanes, sessionMap)).toEqual({
      session: 'Dev',
      windowId: '@4',
      windowIndex: 1,
      windowName: 'opencode2',
    });

    // Truly foreign agent (codex inside claude-agent-teams) is still blocked
    expect(resolveHookPaneAttribution({
      agent: 'codex',
      event: 'SessionStart',
      paneId: '%41',
      session_id: 'codex-nested',
      cwd: '/Users/me/projects/app',
    }, livePanes, sessionMap)).toEqual({
      ignore: true,
      reason: 'foreign_agent_subprocess',
    });
  });
});
