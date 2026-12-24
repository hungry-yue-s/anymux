import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const read = (p) => readFileSync(p, 'utf8');
const doms = [];

afterEach(() => {
  while (doms.length) doms.pop().window.close();
});

function bootAgentStatusWindow({ initialHidden = false } = {}) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://panel.test/',
    runScripts: 'outside-only',
  });
  doms.push(dom);
  const w = dom.window;
  let hidden = Boolean(initialHidden);
  Object.defineProperty(w.document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(w.document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  });
  w.__setDocHidden = (nextHidden) => {
    hidden = Boolean(nextHidden);
  };
  w.AppShell = {
    render: vi.fn(),
    workspace: () => ({ instanceId: '1:1', sessions: [] }),
  };
  w.eval(read('plugins/ui/client/js/agent-status.js'));
  return w;
}

describe('AgentStatus client P0 #1 signature & idle animation pausing', () => {
  it('strips nested updatedAt fields in _snapshotSignature so timestamp-only updates never rebuild sidebar DOM', () => {
    const w = bootAgentStatusWindow();
    const events = [];
    w.addEventListener('agent-status-changed', () => events.push('changed'));

    const t0 = 1_700_000_000_000;
    w.AgentStatus.setSnapshot('local', {
      hasAgents: true,
      serverInstance: '1:1',
      updatedAt: t0,
      panes: {
        '%1': { paneId: '%1', agentType: 'claude', status: 'working', prompt: 'Building', unread: false, updatedAt: t0 },
        '%2': { paneId: '%2', agentType: 'codex', status: 'done', prompt: 'Checked', unread: false, updatedAt: t0 - 5000 },
      },
      windows: {
        '@0': { windowId: '@0', status: 'working', agentCount: 2, unread: false, updatedAt: t0 },
      },
      sessions: {
        '$0': { sessionId: '$0', sessionName: 'dev', status: 'working', agentCount: 2, unread: false, updatedAt: t0 },
      },
    });
    expect(events).toHaveLength(1);
    expect(w.AppShell.render).toHaveBeenCalledTimes(1);

    // Repeat snapshot where ONLY top-level AND nested pane/window/session updatedAt timestamps advance
    const t1 = t0 + 3000;
    w.AgentStatus.setSnapshot('local', {
      hasAgents: true,
      serverInstance: '1:1',
      updatedAt: t1,
      panes: {
        '%1': { paneId: '%1', agentType: 'claude', status: 'working', prompt: 'Building', unread: false, updatedAt: t1 },
        '%2': { paneId: '%2', agentType: 'codex', status: 'done', prompt: 'Checked', unread: false, updatedAt: t1 - 2000 },
      },
      windows: {
        '@0': { windowId: '@0', status: 'working', agentCount: 2, unread: false, updatedAt: t1 },
      },
      sessions: {
        '$0': { sessionId: '$0', sessionName: 'dev', status: 'working', agentCount: 2, unread: false, updatedAt: t1 },
      },
    });

    expect(events).toHaveLength(1);
    expect(w.AppShell.render).toHaveBeenCalledTimes(1);
    // Latest nested updatedAt is still kept fresh for relative-time displays
    expect(w.AgentStatus.getPane('local', '%1').updatedAt).toBe(t1);
    expect(w.AgentStatus.getSnapshot('local').updatedAt).toBe(t1);

    // A genuine semantic change (status or unread or prompt) DOES trigger UI refresh
    w.AgentStatus.setSnapshot('local', {
      hasAgents: true,
      serverInstance: '1:1',
      updatedAt: t1 + 3000,
      panes: {
        '%1': { paneId: '%1', agentType: 'claude', status: 'done', prompt: 'Building', unread: true, updatedAt: t1 + 3000 },
        '%2': { paneId: '%2', agentType: 'codex', status: 'done', prompt: 'Checked', unread: false, updatedAt: t1 - 2000 },
      },
      windows: {
        '@0': { windowId: '@0', status: 'done', agentCount: 2, unread: true, updatedAt: t1 + 3000 },
      },
      sessions: {
        '$0': { sessionId: '$0', sessionName: 'dev', status: 'done', agentCount: 2, unread: true, updatedAt: t1 + 3000 },
      },
    });
    expect(events).toHaveLength(2);
    expect(w.AppShell.render).toHaveBeenCalledTimes(2);
  });

  it('pauses html.is-window-blurred only when genuinely hidden, never on blur or visible passive state', () => {
    const w = bootAgentStatusWindow();
    const root = w.document.documentElement;
    // Simulate NativeTerminalView holding firstResponder so WKWebView does not have DOM focus
    w.document.hasFocus = () => false;

    expect(root.classList.contains('is-window-blurred')).toBe(false);

    // window.blur (e.g. clicking NativeTerminalView or another monitor) must NOT freeze spinners
    w.dispatchEvent(new w.Event('blur'));
    expect(root.classList.contains('is-window-blurred')).toBe(false);

    // Native visible-but-unfocused ('passive') must NOT freeze spinners
    w.document.dispatchEvent(new w.CustomEvent('anymux-native-activity', { detail: { state: 'passive', immediate: false } }));
    expect(root.classList.contains('is-window-blurred')).toBe(false);

    // document.hidden pauses on visibilitychange and resumes even when document.hasFocus() is false
    w.__setDocHidden(true);
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    expect(root.classList.contains('is-window-blurred')).toBe(true);

    w.__setDocHidden(false);
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    expect(root.classList.contains('is-window-blurred')).toBe(false);

    // Native 'hidden' pauses; transitioning hidden -> passive (un-occluded without focus) resumes
    w.document.dispatchEvent(new w.CustomEvent('anymux-native-activity', { detail: { state: 'hidden', immediate: true } }));
    expect(root.classList.contains('is-window-blurred')).toBe(true);

    w.document.dispatchEvent(new w.CustomEvent('anymux-native-activity', { detail: { state: 'passive', immediate: false } }));
    expect(root.classList.contains('is-window-blurred')).toBe(false);

    // Native 'hidden' pauses and 'active' resumes
    w.document.dispatchEvent(new w.CustomEvent('anymux-native-activity', { detail: { state: 'hidden', immediate: false } }));
    expect(root.classList.contains('is-window-blurred')).toBe(true);

    w.document.dispatchEvent(new w.CustomEvent('anymux-native-activity', { detail: { state: 'active', immediate: true } }));
    expect(root.classList.contains('is-window-blurred')).toBe(false);

    // Combined state: when both docHidden and nativeHidden are true, stays paused until both clear
    w.__setDocHidden(true);
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    w.document.dispatchEvent(new w.CustomEvent('anymux-native-activity', { detail: { state: 'hidden', immediate: true } }));
    expect(root.classList.contains('is-window-blurred')).toBe(true);

    // Clearing only docHidden while nativeHidden is still true keeps paused
    w.__setDocHidden(false);
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    expect(root.classList.contains('is-window-blurred')).toBe(true);

    // Clearing nativeHidden via active resumes
    w.document.dispatchEvent(new w.CustomEvent('anymux-native-activity', { detail: { state: 'active', immediate: true } }));
    expect(root.classList.contains('is-window-blurred')).toBe(false);

    // Reverse order: clearing nativeHidden while docHidden is still true keeps paused until docHidden clears
    w.__setDocHidden(true);
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    w.document.dispatchEvent(new w.CustomEvent('anymux-native-activity', { detail: { state: 'hidden', immediate: true } }));
    expect(root.classList.contains('is-window-blurred')).toBe(true);

    w.document.dispatchEvent(new w.CustomEvent('anymux-native-activity', { detail: { state: 'passive', immediate: false } }));
    expect(root.classList.contains('is-window-blurred')).toBe(true);

    w.__setDocHidden(false);
    w.document.dispatchEvent(new w.Event('visibilitychange'));
    expect(root.classList.contains('is-window-blurred')).toBe(false);

    // Booting while document is already hidden pauses immediately
    const hiddenWin = bootAgentStatusWindow({ initialHidden: true });
    expect(hiddenWin.document.documentElement.classList.contains('is-window-blurred')).toBe(true);
  });

  it('pauses infinite CSS animations when blurred/parked and steps down spinner frame rate', () => {
    const workspaceCss = read('plugins/ui/client/css/workspace.css');
    const workbenchCss = read('plugins/workbench/client/css/workbench.css');
    const blocksCss = read('plugins/ui/client/css/blocks.css');

    expect(workspaceCss).toMatch(/animation:\s*agent-spin\s+0\.85s\s+steps\(/);
    expect(workspaceCss).toContain('html.is-window-blurred .agent-state-ico.is-working .agent-spinner');
    expect(workspaceCss).toContain('animation-play-state: paused');

    expect(workbenchCss).toMatch(/animation:\s*seam-stage-spin\s+0\.85s\s+steps\(/);
    expect(workbenchCss).toContain('html.is-window-blurred .seam-stage-dot .seam-stage-spinner');
    expect(workbenchCss).toContain('html.is-window-blurred .seam-takeover-dot');
    expect(workbenchCss).toContain('.wb-stage.is-parked .seam-stage-dot .seam-stage-spinner');
    expect(workbenchCss).toContain('animation-play-state: paused');

    expect(blocksCss).toContain('html.is-window-blurred .fp-dock-tab-item.is-busy .blk-svg');
    expect(blocksCss).toContain('html.is-window-blurred .host-dot.is-degraded');
    expect(blocksCss).toContain('animation-play-state: paused');
  });
});
