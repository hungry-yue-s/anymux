import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const ROUTER_SRC = readFileSync('plugins/ui/client/js/router.js', 'utf8');
const BACKSTACK_SRC = readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8');
const MOBILE_UI_SRC = readFileSync('plugins/ui/client/js/mobile-ui.js', 'utf8');

function waitTick(win, ms = 30) {
  return new Promise((resolve) => win.setTimeout(resolve, ms));
}

function createRouterEnv(backStack = null) {
  const dom = new JSDOM('', { url: 'http://localhost/#/terminal/local', runScripts: 'outside-only' });
  const win = dom.window;
  if (backStack) {
    win.AnymuxBackStack = backStack;
  }
  win.eval(ROUTER_SRC);
  return { win, Router: win.Router };
}

/**
 * Installs real AnymuxBackStack + Router on JSDOM. When run before
 * mobile-back-stack.js gains drainBeforeNavigation() in another branch, installs a
 * contract-matching multi-sentinel driver bound to real win.history/popstate.
 */
function createRealHistoryBackStackEnv(url = 'http://localhost/#/terminal/local') {
  const dom = new JSDOM('', { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window;
  Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
  win.MobileUI = { isMobile: () => true };
  win.eval(MOBILE_UI_SRC);
  win.eval(BACKSTACK_SRC);

  if (typeof win.AnymuxBackStack?.drainBeforeNavigation !== 'function') {
    const stack = [];
    let seq = 0;
    let pendingRecycle = 0;
    let pendingDrain = null;
    let suppressPop = 0;

    win.addEventListener('popstate', () => {
      if (suppressPop > 0) {
        suppressPop -= 1;
        if (suppressPop === 0 && pendingDrain) {
          const finish = pendingDrain;
          pendingDrain = null;
          finish();
        }
        return;
      }
      if (stack.length) {
        const popped = stack.pop();
        if (typeof popped.onBack === 'function') popped.onBack({ source: 'popstate', id: popped.id });
      }
    });

    win.AnymuxBackStack = {
      push(entry) {
        const s = ++seq;
        if (pendingRecycle > 0) {
          pendingRecycle -= 1;
          win.history.replaceState({ __anymuxBack: entry.id, __anymuxSeq: s }, '');
        } else {
          win.history.pushState({ __anymuxBack: entry.id, __anymuxSeq: s }, '');
        }
        stack.push({ ...entry, seq: s });
        return true;
      },
      remove(id) {
        const idx = stack.findIndex((e) => e.id === id);
        if (idx < 0) return false;
        stack.splice(idx, 1);
        pendingRecycle += 1;
        return true;
      },
      consumePendingSentinel() {
        if (pendingRecycle <= 0) return false;
        pendingRecycle -= 1;
        return true;
      },
      drainBeforeNavigation(fn) {
        if (pendingDrain) {
          const prev = pendingDrain;
          pendingDrain = () => {
            prev();
            win.AnymuxBackStack.drainBeforeNavigation(fn);
          };
          return;
        }
        if (pendingRecycle > 1) {
          const count = pendingRecycle;
          pendingRecycle = 0;
          suppressPop += 1;
          pendingDrain = fn;
          win.history.go(-count);
          return;
        }
        fn();
      },
    };
  }

  win.eval(ROUTER_SRC);
  win.Router.start();
  return { win, Router: win.Router, BackStack: win.AnymuxBackStack };
}

describe('Router AnymuxBackStack coordination (W3-CODEX-L5)', () => {
  it('drains multi-sentinel BackStack completely before hash navigation so Forward keeps no dead sentinels', async () => {
    const { win, Router, BackStack } = createRealHistoryBackStackEnv();
    try {
      expect(win.location.hash).toBe('#/terminal/local');
      expect(win.history.state ?? null).toBeNull();

      BackStack.push({ id: 'workspace-sheet', level: 2, label: '工作区' });
      BackStack.push({ id: 'host-picker', level: 3, label: '切换主机' });
      expect(win.history.state?.__anymuxBack).toBe('host-picker');

      BackStack.remove('host-picker');
      BackStack.remove('workspace-sheet');

      Router.go({ name: 'server', params: { serverId: 'prod', section: 'performance' } });
      await waitTick(win, 40);

      expect(win.location.hash).toBe('#/servers/prod/performance');
      expect(win.history.state ?? null).toBeNull();

      // Back returns straight to initial terminal route without replaying closed sentinels
      win.history.back();
      await waitTick(win, 40);
      expect(win.location.hash).toBe('#/terminal/local');
      expect(win.history.state ?? null).toBeNull();

      // Forward returns straight to destination route without lingering host-picker sentinel
      win.history.forward();
      await waitTick(win, 40);
      expect(win.location.hash).toBe('#/servers/prod/performance');
      expect(win.history.state ?? null).toBeNull();
    } finally {
      win.close();
    }
  });

  it('replaces synchronously when exactly one sentinel is pending', async () => {
    const { win, Router, BackStack } = createRealHistoryBackStackEnv();
    try {
      const baseLen = win.history.length;
      BackStack.push({ id: 'workspace-sheet', level: 2, label: '工作区' });
      BackStack.remove('workspace-sheet');

      Router.go({ name: 'settings', params: {} });
      await waitTick(win, 25);

      expect(win.location.hash).toBe('#/settings');
      expect(win.history.state ?? null).toBeNull();
      expect(win.history.length).toBe(baseLen + 1);

      win.history.back();
      await waitTick(win, 25);
      expect(win.location.hash).toBe('#/terminal/local');
    } finally {
      win.close();
    }
  });

  it('cancels stale Router.go(A) on sequential Router.go(B) and commits only B after drain settles', async () => {
    const { win, Router, BackStack } = createRealHistoryBackStackEnv();
    try {
      BackStack.push({ id: 'workspace-sheet', level: 2 });
      BackStack.push({ id: 'host-picker', level: 3 });
      BackStack.remove('host-picker');
      BackStack.remove('workspace-sheet');

      Router.go({ name: 'server', params: { serverId: 'host-a', section: 'performance' } });
      Router.go({ name: 'server', params: { serverId: 'host-b', section: 'claude' } });
      await waitTick(win, 50);

      expect(win.location.hash).toBe('#/servers/host-b/claude');
      win.history.back();
      await waitTick(win, 40);
      expect(win.location.hash).toBe('#/terminal/local');
    } finally {
      win.close();
    }
  });

  it('increments goGeneration before same-hash check so Router.go(currentRoute) cancels in-flight Router.go(other) and drains sentinels', async () => {
    const { win, Router, BackStack } = createRealHistoryBackStackEnv();
    try {
      BackStack.push({ id: 'workspace-sheet', level: 2 });
      BackStack.push({ id: 'host-picker', level: 3 });
      BackStack.remove('host-picker');
      BackStack.remove('workspace-sheet');

      // Start navigation away, then immediately re-navigate back to current route (#/terminal/local)
      Router.go({ name: 'server', params: { serverId: 'prod', section: 'performance' } });
      Router.go({ name: 'terminal', params: { serverId: 'local' } });
      await waitTick(win, 50);

      // Must remain at current route with zero leaked sentinels
      expect(win.location.hash).toBe('#/terminal/local');
      expect(win.history.state ?? null).toBeNull();
    } finally {
      win.close();
    }
  });

  it('falls back cleanly to consumePendingSentinel when drainBeforeNavigation is absent and honors Router.stop()', () => {
    const consumePendingSentinel = vi.fn(() => true);
    const { win, Router } = createRouterEnv({ consumePendingSentinel });
    Router.start();
    const beforeLen = win.history.length;

    Router.go({ name: 'servers', params: {} });
    expect(consumePendingSentinel).toHaveBeenCalledTimes(1);
    expect(win.location.hash).toBe('#/servers');
    expect(win.history.length).toBe(beforeLen);
    win.close();

    let pendingDrain = null;
    const stopConsume = vi.fn(() => true);
    const stopped = createRouterEnv({
      drainBeforeNavigation(fn) { pendingDrain = fn; },
      consumePendingSentinel: stopConsume,
    });
    stopped.Router.start();
    stopped.Router.go({ name: 'servers', params: {} });
    stopped.Router.stop();
    pendingDrain();
    expect(stopped.win.location.hash).toBe('#/terminal/local');
    expect(stopConsume).not.toHaveBeenCalled();
    stopped.win.close();
  });
});
