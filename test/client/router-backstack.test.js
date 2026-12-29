import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const ROUTER_SRC = readFileSync('plugins/ui/client/js/router.js', 'utf8');

function createRouterEnv(backStack = null) {
  const dom = new JSDOM('', { url: 'http://localhost/#/terminal/local', runScripts: 'outside-only' });
  const win = dom.window;
  if (backStack) {
    win.AnymuxBackStack = backStack;
  }
  win.eval(ROUTER_SRC);
  return { win, Router: win.Router };
}

describe('Router AnymuxBackStack coordination (W3-CODEX-L5)', () => {
  it('drains multi-sentinel BackStack before committing route and consumes final sentinel via replace', () => {
    const events = [];
    let pendingDrain = null;
    let pendingSentinels = 3;

    const backStack = {
      drainBeforeNavigation(fn) {
        events.push('drain:start');
        pendingDrain = () => {
          pendingSentinels = 1;
          events.push('drain:done');
          fn();
        };
      },
      consumePendingSentinel() {
        events.push(`consume:${pendingSentinels}`);
        if (pendingSentinels <= 0) return false;
        pendingSentinels -= 1;
        return true;
      },
    };

    const { win, Router } = createRouterEnv(backStack);
    Router.start();
    const initialHistoryLength = win.history.length;

    Router.go({ name: 'server', params: { serverId: 'prod', section: 'performance' } });
    expect(events).toEqual(['drain:start']);
    expect(win.location.hash).toBe('#/terminal/local');

    pendingDrain();
    expect(events).toEqual(['drain:start', 'drain:done', 'consume:1']);
    expect(win.location.hash).toBe('#/servers/prod/performance');
    expect(win.history.length).toBe(initialHistoryLength);
    expect(pendingSentinels).toBe(0);
    win.close();
  });

  it('falls back to hash assignment inside drain callback when no sentinel remains', () => {
    const backStack = {
      drainBeforeNavigation(fn) {
        fn();
      },
      consumePendingSentinel() {
        return false;
      },
    };

    const { win, Router } = createRouterEnv(backStack);
    Router.start();
    const beforeLen = win.history.length;

    Router.go({ name: 'settings', params: {} });
    expect(win.location.hash).toBe('#/settings');
    expect(win.history.length).toBe(beforeLen + 1);
    win.close();
  });

  it('falls back cleanly to consumePendingSentinel when drainBeforeNavigation is absent', () => {
    const consumePendingSentinel = vi.fn(() => true);
    const { win, Router } = createRouterEnv({ consumePendingSentinel });
    Router.start();
    const beforeLen = win.history.length;

    Router.go({ name: 'servers', params: {} });
    expect(consumePendingSentinel).toHaveBeenCalledTimes(1);
    expect(win.location.hash).toBe('#/servers');
    expect(win.history.length).toBe(beforeLen);
    win.close();
  });

  it('cancels stale navigation if a newer Router.go supersedes it while draining', () => {
    const callbacks = [];
    const consumePendingSentinel = vi.fn(() => false);
    const backStack = {
      drainBeforeNavigation(fn) {
        callbacks.push(fn);
      },
      consumePendingSentinel,
    };

    const { win, Router } = createRouterEnv(backStack);
    Router.start();

    Router.go({ name: 'server', params: { serverId: 'host-a', section: 'performance' } });
    Router.go({ name: 'server', params: { serverId: 'host-b', section: 'claude' } });
    expect(callbacks).toHaveLength(2);

    // Late drain completion from superseded first navigation must be ignored
    callbacks[0]();
    expect(win.location.hash).toBe('#/terminal/local');
    expect(consumePendingSentinel).not.toHaveBeenCalled();

    callbacks[1]();
    expect(win.location.hash).toBe('#/servers/host-b/claude');
    expect(consumePendingSentinel).toHaveBeenCalledTimes(1);
    win.close();
  });

  it('cancels pending navigation if Router.stop() runs mid-drain', () => {
    let pendingDrain = null;
    const consumePendingSentinel = vi.fn(() => true);
    const backStack = {
      drainBeforeNavigation(fn) {
        pendingDrain = fn;
      },
      consumePendingSentinel,
    };

    const { win, Router } = createRouterEnv(backStack);
    Router.start();
    Router.go({ name: 'servers', params: {} });
    Router.stop();

    pendingDrain();
    expect(win.location.hash).toBe('#/terminal/local');
    expect(consumePendingSentinel).not.toHaveBeenCalled();
    win.close();
  });
});
