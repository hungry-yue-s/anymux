import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const backStackSource = readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8');
const nativeClientSource = readFileSync('android/app/src/main/assets/native-client.js', 'utf8');

let win;
afterEach(() => {
  vi.useRealTimers();
  win?.close();
});

function setup({ mobile = true, android = false, hash = '#/terminal' } = {}) {
  win = new JSDOM('<main id="ms-view"></main>', {
    url: 'https://panel.example/' + hash,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  }).window;
  win.MobileUI = { isMobile: () => mobile };
  if (android) {
    win.TmuxAndroid = { postMessage: vi.fn() };
    win.eval(nativeClientSource);
  }
  win.eval(backStackSource);
  return {
    stack: win.AnymuxBackStack,
    overlay: win.AnymuxMobileOverlay,
  };
}

function waitTick() {
  return new Promise(resolve => win.setTimeout(resolve, 25));
}

describe('AnymuxBackStack', () => {
  it('stays a safe no-op on desktop and activates via MobileUI or _setEnabledForTest', () => {
    const { stack } = setup({ mobile: false });
    const pushSpy = vi.spyOn(win.history, 'pushState');
    const backSpy = vi.spyOn(win.history, 'back');
    const onBack = vi.fn();

    expect(stack.push({ id: 'sheet', level: 2, onBack })).toBe(false);
    expect(stack.depth()).toBe(0);
    expect(stack.remove('sheet')).toBe(false);
    expect(stack.removeMatching(() => true)).toBe(0);
    expect(stack.handleBack()).toBe(false);
    expect(pushSpy).not.toHaveBeenCalled();
    expect(backSpy).not.toHaveBeenCalled();

    stack._setEnabledForTest(true);
    expect(stack.push({ id: 'sheet', level: 2, label: '工作区', onBack })).toBe(true);
    expect(stack.depth()).toBe(1);
    expect(stack.top()).toEqual({ id: 'sheet', level: 2, label: '工作区', hasSentinel: true });
    expect(pushSpy).toHaveBeenCalledOnce();

    stack._setEnabledForTest(false);
    expect(stack.handleBack()).toBe(false);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('pushes LIFO, deduplicates existing id without duplicate history sentinel, and pops safely', () => {
    const { stack } = setup({ mobile: true });
    const pushSpy = vi.spyOn(win.history, 'pushState');
    const firstA = vi.fn();
    const updatedA = vi.fn(() => { throw new Error('boom'); });
    const onB = vi.fn();

    expect(stack.push({ id: 'a', level: 1, label: 'A1', onBack: firstA })).toBe(true);
    expect(stack.push({ id: 'b', level: 2, label: 'B', onBack: onB })).toBe(true);
    expect(pushSpy).toHaveBeenCalledTimes(2);

    // Re-pushing 'a' moves it to the top and updates handlers without another pushState.
    expect(stack.push({ id: 'a', level: 3, label: 'A2', onBack: updatedA })).toBe(true);
    expect(pushSpy).toHaveBeenCalledTimes(2);
    expect(stack.depth()).toBe(2);
    expect(stack.has('a')).toBe(true);
    expect(stack.list().map(item => item.id)).toEqual(['b', 'a']);
    expect(stack.top()).toMatchObject({ id: 'a', level: 3, label: 'A2', hasSentinel: true });

    expect(stack.handleBack()).toBe(true);
    expect(firstA).not.toHaveBeenCalled();
    expect(updatedA).toHaveBeenCalledWith({ source: 'back', id: 'a' });
    expect(stack.depth()).toBe(1);

    expect(stack.handleBack()).toBe(true);
    expect(onB).toHaveBeenCalledWith({ source: 'back', id: 'b' });
    expect(stack.depth()).toBe(0);
    expect(stack.top()).toBeNull();
    expect(stack.handleBack()).toBe(false);
  });

  it('recycles browser history sentinel on UI remove while suppressing its own popstate', async () => {
    const { stack } = setup({ mobile: true });
    const backSpy = vi.spyOn(win.history, 'back');
    const onBase = vi.fn();
    const onTop = vi.fn();

    stack.push({ id: 'drawer', level: 1, onBack: onBase });
    stack.push({ id: 'sheet', level: 2, onBack: onTop });

    // Close top overlay via UI button -> deferred history.back() runs on next tick, ignores its popstate.
    expect(stack.remove('sheet')).toBe(true);
    await waitTick();
    expect(backSpy).toHaveBeenCalledTimes(1);
    expect(onTop).not.toHaveBeenCalled();
    expect(onBase).not.toHaveBeenCalled();
    expect(stack.list().map(item => item.id)).toEqual(['drawer']);

    // Real browser back closes the remaining drawer without calling history.back() again.
    win.history.back();
    await waitTick();
    expect(onBase).toHaveBeenCalledWith({ source: 'popstate', id: 'drawer' });
    expect(stack.depth()).toBe(0);
    expect(backSpy).toHaveBeenCalledTimes(2);
  });

  it('does not recycle history when remove is called with fromPopstate or syncHistory:false', () => {
    const { stack } = setup({ mobile: true });
    const backSpy = vi.spyOn(win.history, 'back');

    stack.push({ id: 'one', level: 2, onBack: vi.fn() });
    stack.push({ id: 'two', level: 2, onBack: vi.fn() });

    expect(stack.remove('two', { fromPopstate: true })).toBe(true);
    expect(stack.remove('one', { syncHistory: false })).toBe(true);
    expect(backSpy).not.toHaveBeenCalled();
    expect(stack.depth()).toBe(0);
  });

  it('atomically recycles multiple sentinels via history.go(-n) in removeMatching', async () => {
    const { stack } = setup({ mobile: true });
    const goSpy = vi.spyOn(win.history, 'go');
    const onDrawer = vi.fn();
    const onSheet1 = vi.fn();
    const onSheet2 = vi.fn();

    stack.push({ id: 'drawer', level: 1, onBack: onDrawer });
    stack.push({ id: 'sheet-1', level: 2, onBack: onSheet1 });
    stack.push({ id: 'sheet-2', level: 2, onBack: onSheet2 });

    const removed = stack.removeMatching(item => item.level === 2);
    expect(removed).toBe(2);
    await waitTick();
    expect(goSpy).toHaveBeenCalledWith(-2);

    // The suppressed popstate from history.go(-2) must not close the remaining L1 drawer.
    expect(onDrawer).not.toHaveBeenCalled();
    expect(onSheet1).not.toHaveBeenCalled();
    expect(onSheet2).not.toHaveBeenCalled();
    expect(stack.list().map(item => item.id)).toEqual(['drawer']);

    // Next real user back immediately closes the remaining drawer.
    win.history.back();
    await waitTick();
    expect(onDrawer).toHaveBeenCalledWith({ source: 'popstate', id: 'drawer' });
    expect(stack.depth()).toBe(0);
  });

  it('recovers from stuck popstate suppression after timeout', () => {
    vi.useFakeTimers();
    const { stack } = setup({ mobile: true });
    // Stub history.back so it never dispatches a popstate event.
    vi.spyOn(win.history, 'back').mockImplementation(() => {});
    const onBase = vi.fn();

    stack.push({ id: 'base', level: 1, onBack: onBase });
    stack.push({ id: 'top', level: 2, onBack: vi.fn() });
    stack.remove('top');

    // Advance past suppression safety timeout so future real popstates are never stuck.
    vi.advanceTimersByTime(600);
    win.dispatchEvent(new win.PopStateEvent('popstate'));
    expect(onBase).toHaveBeenCalledWith({ source: 'popstate', id: 'base' });
    expect(stack.depth()).toBe(0);
  });

  it('skips browser history sentinels in Android bridge mode', () => {
    const { stack } = setup({ mobile: true, android: true });
    expect(win.__anymuxAndroidBackBridge).toBe(true);

    const pushSpy = vi.spyOn(win.history, 'pushState');
    const backSpy = vi.spyOn(win.history, 'back');
    const goSpy = vi.spyOn(win.history, 'go');
    const onA = vi.fn();
    const onB = vi.fn();

    stack.push({ id: 'a', level: 1, onBack: onA });
    stack.push({ id: 'b', level: 2, onBack: onB });
    expect(pushSpy).not.toHaveBeenCalled();
    expect(stack.top().hasSentinel).toBe(false);

    expect(stack.remove('b')).toBe(true);
    expect(backSpy).not.toHaveBeenCalled();
    expect(stack.removeMatching(() => true)).toBe(1);
    expect(goSpy).not.toHaveBeenCalled();
    expect(onA).not.toHaveBeenCalled();
    expect(onB).not.toHaveBeenCalled();
  });

  it('cancels deferred history.back() when Router.go, push(), raw hashchange, or async suspended navigation follows remove()', async () => {
    const { stack } = setup({ mobile: true, hash: '#/terminal/local' });
    const routerSource = readFileSync('plugins/ui/client/js/router.js', 'utf8');
    win.eval(routerSource);
    const backSpy = vi.spyOn(win.history, 'back');
    const goSpy = vi.spyOn(win.history, 'go');
    const replaceStateSpy = vi.spyOn(win.history, 'replaceState');
    const pushStateSpy = vi.spyOn(win.history, 'pushState');

    // 1. remove() + sync Router.go() consumes pending sentinel via location.replace and never fires history.back()
    stack.push({ id: 'workspace-sheet', level: 2, onBack: vi.fn() });
    expect(stack.remove('workspace-sheet')).toBe(true);
    win.Router.go({ name: 'settings', params: {} });
    await waitTick();
    expect(win.location.hash).toBe('#/settings');
    expect(backSpy).not.toHaveBeenCalled();
    expect(goSpy).not.toHaveBeenCalled();

    // 2. remove() + sync push(B) reuses pending sentinel via replaceState instead of history.back() + pushState()
    const onPalette = vi.fn();
    stack.push({ id: 'workspace-sheet', level: 2, onBack: vi.fn() });
    const pushCountBefore = pushStateSpy.mock.calls.length;
    stack.remove('workspace-sheet');
    stack.push({ id: 'command-palette', level: 2, onBack: onPalette });
    await waitTick();
    expect(backSpy).not.toHaveBeenCalled();
    expect(pushStateSpy).toHaveBeenCalledTimes(pushCountBefore);
    expect(replaceStateSpy).toHaveBeenCalled();
    expect(stack.has('command-palette')).toBe(true);
    expect(onPalette).not.toHaveBeenCalled();

    // 3. remove() + raw location.hash mutation cancels pending recycle via hashchange / href guard
    stack.remove('command-palette');
    win.location.hash = '#/servers/local/performance';
    await waitTick();
    expect(win.location.hash).toBe('#/servers/local/performance');
    expect(backSpy).not.toHaveBeenCalled();

    // 4. suspendRecycle() protects async navigation (e.g. async workbench create / Quick SSH)
    stack.push({ id: 'workspace-sheet', level: 2, onBack: vi.fn() });
    stack.suspendRecycle();
    stack.remove('workspace-sheet');
    await waitTick();
    expect(backSpy).not.toHaveBeenCalled();
    win.Router.go({ name: 'workbench', params: { serverId: 'local', viewId: 'v-new' } });
    stack.resumeRecycle();
    await waitTick();
    expect(win.location.hash).toBe('#/workbench/local/v-new');
    expect(backSpy).not.toHaveBeenCalled();

    // 5. Aborted async navigation (URL unchanged) recycles sentinel once resumeRecycle() runs
    stack.push({ id: 'workspace-sheet', level: 2, onBack: vi.fn() });
    stack.suspendRecycle();
    stack.remove('workspace-sheet');
    await waitTick();
    expect(backSpy).not.toHaveBeenCalled();
    stack.resumeRecycle();
    await waitTick();
    expect(backSpy).toHaveBeenCalledTimes(1);

    // 6. push() defensively accepts opts.close alias when opts.onBack is omitted
    const closeAlias = vi.fn();
    stack.push({ id: 'md-review', level: 2, close: closeAlias });
    expect(stack.handleBack()).toBe(true);
    expect(closeAlias).toHaveBeenCalledWith({ source: 'back', id: 'md-review' });
  });
});

describe('AnymuxMobileOverlay', () => {
  it('enforces same-level mutual exclusion without affecting other levels', () => {
    const { overlay } = setup({ mobile: true });
    let workspaceOpen = true;
    let notifyOpen = false;
    let drawerOpen = true;

    const closeWorkspace = vi.fn(() => { workspaceOpen = false; });
    const closeNotify = vi.fn(() => { notifyOpen = false; });
    const closeDrawer = vi.fn(() => { drawerOpen = false; });

    overlay.register('workspace-sheet', { level: 2, isOpen: () => workspaceOpen, close: closeWorkspace });
    overlay.register('notifications', { level: 2, isOpen: () => notifyOpen, close: closeNotify });
    overlay.register('preview-drawer', { level: 1, isOpen: () => drawerOpen, close: closeDrawer });

    const closed = overlay.willOpen('scratch-drawer', { level: 2 });
    expect(closed).toEqual(['workspace-sheet']);
    expect(closeWorkspace).toHaveBeenCalledWith({ reason: 'replaced', replacedBy: 'scratch-drawer' });
    expect(closeNotify).not.toHaveBeenCalled();
    expect(closeDrawer).not.toHaveBeenCalled();
    expect(workspaceOpen).toBe(false);
    expect(drawerOpen).toBe(true);

    // closeLevel respects exceptId and safely continues if a close callback throws.
    workspaceOpen = true;
    notifyOpen = true;
    overlay.register('broken-sheet', {
      level: 2,
      isOpen: () => true,
      close: () => { throw new Error('close failed'); },
    });
    const closedLevel = overlay.closeLevel(2, { exceptId: 'notifications', reason: 'route-change' });
    expect(closedLevel).toEqual(['workspace-sheet', 'broken-sheet']);
    expect(closeNotify).not.toHaveBeenCalled();

    expect(overlay.unregister('broken-sheet')).toBe(true);
    expect(overlay.unregister('missing')).toBe(false);
    overlay.reset();
    expect(overlay.list()).toEqual([]);
  });
});

describe('Android native-client back bridge integration', () => {
  it('prioritizes AnymuxBackStack and fixes legacy modal/drawer fallback ordering', () => {
    const { stack } = setup({ mobile: true, android: true });
    const onStackOverlay = vi.fn();
    stack.push({ id: 'quick-tools', level: 2, onBack: onStackOverlay });

    let workspaceOpen = true;
    const closeWorkspace = vi.fn(() => { workspaceOpen = false; });
    const closePreviewDrawer = vi.fn(() => {
      win.document.querySelector('.fp-dock-mobile-drawer')?.remove();
    });
    win.AppShell = {
      isMobileWorkspaceOpen: () => workspaceOpen,
      closeMobileWorkspaceSheet: closeWorkspace,
    };

    win.document.body.insertAdjacentHTML(
      'beforeend',
      '<div class="ms-modal-backdrop"></div>'
        + '<div id="notification-sheet-overlay"></div>'
        + '<div class="fp-overlay fp-side fp-dock-mobile-drawer">'
        + '<button class="fp-mobile-drawer-close" type="button">终端</button>'
        + '</div>',
    );
    const modalBackdrop = win.document.querySelector('.ms-modal-backdrop');
    modalBackdrop.addEventListener('click', () => { modalBackdrop.hidden = true; });
    const notifyOverlay = win.document.getElementById('notification-sheet-overlay');
    notifyOverlay.addEventListener('click', () => notifyOverlay.remove());
    win.document.querySelector('.fp-mobile-drawer-close').addEventListener('click', closePreviewDrawer);

    // 1. AnymuxBackStack always wins first.
    expect(win.__tmuxAndroidBack()).toBe(true);
    expect(onStackOverlay).toHaveBeenCalledWith({ source: 'back', id: 'quick-tools' });
    expect(modalBackdrop.hidden).toBe(false);

    // 2. Legacy L3/L4 dialog (.ms-modal-backdrop) closes before L2 sheets.
    expect(win.__tmuxAndroidBack()).toBe(true);
    expect(modalBackdrop.hidden).toBe(true);
    expect(closeWorkspace).not.toHaveBeenCalled();

    // 3. L2 Workspace Sheet and Notification Sheet close before L1 preview drawer.
    expect(win.__tmuxAndroidBack()).toBe(true);
    expect(closeWorkspace).toHaveBeenCalledOnce();
    expect(win.__tmuxAndroidBack()).toBe(true);
    expect(win.document.getElementById('notification-sheet-overlay')).toBeNull();
    expect(closePreviewDrawer).not.toHaveBeenCalled();

    // 4. L1 .fp-dock-mobile-drawer closes via its < 终端 button.
    expect(win.__tmuxAndroidBack()).toBe(true);
    expect(closePreviewDrawer).toHaveBeenCalledOnce();

    // 5. Fallback to FilePreview.close() if .fp-mobile-drawer-close is absent.
    win.FilePreview = {
      close: vi.fn(() => win.document.querySelector('.fp-dock-mobile-drawer')?.remove()),
    };
    win.document.body.insertAdjacentHTML('beforeend', '<div class="fp-overlay fp-side fp-dock-mobile-drawer"></div>');
    expect(win.__tmuxAndroidBack()).toBe(true);
    expect(win.FilePreview.close).toHaveBeenCalledOnce();

    // 6. Stack empty and no overlays -> returns false.
    expect(win.__tmuxAndroidBack()).toBe(false);
  });
});

describe('AnymuxBackStack _pendingRecycle multi-sentinel accounting (A-SHELL-6)', () => {
  it('decrements _pendingRecycle by 1 on push() and flushes remaining sentinels on the next tick', async () => {
    const { stack } = setup({ mobile: true });
    const backSpy = vi.spyOn(win.history, 'back');
    const goSpy = vi.spyOn(win.history, 'go');
    const replaceSpy = vi.spyOn(win.history, 'replaceState');

    stack.push({ id: 'layer-1', level: 1 });
    stack.push({ id: 'layer-2', level: 2 });
    expect(stack.removeMatching(() => true)).toBe(2);

    // Reusing one pending sentinel via push() leaves 1 sentinel to recycle asynchronously.
    stack.push({ id: 'layer-3', level: 2 });
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(stack.depth()).toBe(1);

    await waitTick();
    expect(backSpy).toHaveBeenCalledTimes(1);
    expect(goSpy).not.toHaveBeenCalled();

    // Closing layer-3 schedules recycle of its own single sentinel cleanly.
    expect(stack.remove('layer-3')).toBe(true);
    await waitTick();
    expect(backSpy).toHaveBeenCalledTimes(2);
  });

  it('decrements _pendingRecycle by 1 on consumePendingSentinel() and keeps timer for remaining sentinels', async () => {
    const { stack } = setup({ mobile: true });
    const backSpy = vi.spyOn(win.history, 'back');

    stack.push({ id: 'layer-1', level: 1 });
    stack.push({ id: 'layer-2', level: 2 });
    expect(stack.removeMatching(() => true)).toBe(2);

    expect(stack.consumePendingSentinel()).toBe(true);
    await waitTick();
    // Same URL -> 1 remaining sentinel is recycled via history.back().
    expect(backSpy).toHaveBeenCalledTimes(1);
    expect(stack.consumePendingSentinel()).toBe(false);
  });
});

describe('AnymuxBackStack W3-CODEX-L6 cleanup after widen & L5 drainBeforeNavigation', () => {
  it('cleans up stack entries on remove/removeMatching/onPopstate even after isEnabled() turns false (W3-CODEX-L6)', async () => {
    const { stack } = setup({ mobile: true });
    const onBack = vi.fn();

    expect(stack.push({ id: 'mobile-sheet', level: 2, onBack })).toBe(true);
    expect(stack.push({ id: 'mobile-detail', level: 3 })).toBe(true);
    expect(stack.depth()).toBe(2);

    // Viewport widens above mobile threshold -> handleBack() is disabled, but cleanup/remove MUST still succeed
    stack._setEnabledForTest(false);
    expect(stack.remove('mobile-detail')).toBe(true);
    expect(stack.depth()).toBe(1);

    expect(stack.removeMatching((entry) => entry.id === 'mobile-sheet')).toBe(1);
    expect(stack.depth()).toBe(0);

    // Also onPopstate cleans top entry cleanly while disabled
    stack._setEnabledForTest(true);
    expect(stack.push({ id: 'sheet-pop', level: 2, onBack })).toBe(true);
    stack._setEnabledForTest(false);
    win.dispatchEvent(new win.PopStateEvent('popstate', { state: null }));
    expect(onBack).toHaveBeenCalledWith({ id: 'sheet-pop', source: 'popstate' });
    expect(stack.depth()).toBe(0);
  });

  it('drainBeforeNavigation runs synchronously for <=1 sentinel and unwinds >1 sentinels via history.go before invoking fn', async () => {
    const { stack } = setup({ mobile: true });
    const goSpy = vi.spyOn(win.history, 'go').mockImplementation(() => {});

    // 0 pending -> synchronous
    let syncCalls = 0;
    stack.drainBeforeNavigation(() => { syncCalls++; });
    expect(syncCalls).toBe(1);
    expect(goSpy).not.toHaveBeenCalled();

    // 1 pending -> synchronous, leaves single sentinel for consumePendingSentinel()
    stack.push({ id: 'single-layer', level: 1 });
    expect(stack.remove('single-layer')).toBe(true);
    let oneCalls = 0;
    stack.drainBeforeNavigation(() => { oneCalls++; });
    expect(oneCalls).toBe(1);
    expect(goSpy).not.toHaveBeenCalled();
    expect(stack.consumePendingSentinel()).toBe(true);

    // 2 pending -> unwinds ALL 2 via history.go(-2), clears pending sentinels, and invokes fn after popstate
    stack.push({ id: 'layer-a', level: 1 });
    stack.push({ id: 'layer-b', level: 2 });
    expect(stack.removeMatching(() => true)).toBe(2);
    let multiCalls = 0;
    stack.drainBeforeNavigation(() => { multiCalls++; });
    expect(goSpy).toHaveBeenCalledWith(-2);
    expect(multiCalls).toBe(0);

    // A 2nd drainBeforeNavigation while _pendingDrain is in flight MUST wait instead of running synchronously (Bug A)
    let queuedCalls = 0;
    const order = [];
    stack.drainBeforeNavigation(() => {
      queuedCalls++;
      order.push('second');
    });
    expect(queuedCalls).toBe(0);
    expect(goSpy).toHaveBeenCalledTimes(1);

    win.dispatchEvent(new win.PopStateEvent('popstate', { state: null }));
    expect(multiCalls).toBe(1);
    expect(queuedCalls).toBe(1);
    expect(order).toEqual(['second']);
    expect(stack.consumePendingSentinel()).toBe(false);

    // Earlier in-flight flushPendingRecycle popstate MUST NOT prematurely resolve a newer drain (popstate guard)
    const backSpy = vi.spyOn(win.history, 'back').mockImplementation(() => {});
    stack.push({ id: 'layer-prior', level: 1 });
    expect(stack.remove('layer-prior')).toBe(true);
    await waitTick(); // flushPendingRecycle fired history.back() with _suppressPopCount = 1, waiting for its popstate
    expect(backSpy).toHaveBeenCalledTimes(1);
    backSpy.mockRestore();
    stack.push({ id: 'layer-e', level: 1 });
    stack.push({ id: 'layer-f', level: 2 });
    expect(stack.removeMatching(() => true)).toBe(2);
    let guardedCalls = 0;
    stack.drainBeforeNavigation(() => { guardedCalls++; });
    expect(guardedCalls).toBe(0);
    // 1st popstate belongs to layer-prior -> drain stays pending
    win.dispatchEvent(new win.PopStateEvent('popstate', { state: null }));
    expect(guardedCalls).toBe(0);
    // 2nd popstate belongs to history.go(-2) -> drain resolves now
    win.dispatchEvent(new win.PopStateEvent('popstate', { state: null }));
    expect(guardedCalls).toBe(1);

    // Fallback timeout uses SUPPRESS_TIMEOUT_MS (500ms) cleanly when history.go produces no popstate
    vi.useFakeTimers();
    stack.push({ id: 'layer-c', level: 1 });
    stack.push({ id: 'layer-d', level: 2 });
    expect(stack.removeMatching(() => true)).toBe(2);
    let timeoutCalls = 0;
    stack.drainBeforeNavigation(() => { timeoutCalls++; });
    expect(timeoutCalls).toBe(0);
    vi.advanceTimersByTime(499);
    expect(timeoutCalls).toBe(0);
    vi.advanceTimersByTime(1);
    expect(timeoutCalls).toBe(1);
  });

  it('waits for popstate across a >100ms main-thread stall and starts the 500ms fallback timer strictly after history.go(-count) returns (#67 Item 1, #74 Item 4)', () => {
    vi.useFakeTimers();
    const { stack } = setup({ mobile: true });
    vi.spyOn(win.history, 'go').mockImplementation(() => {
      // Simulate synchronous >100ms stall inside/before history.go returns
      vi.advanceTimersByTime(150);
    });

    stack.push({ id: 'layer-1', level: 1 });
    stack.push({ id: 'layer-2', level: 2 });
    expect(stack.removeMatching(() => true)).toBe(2);

    let navCalls = 0;
    stack.drainBeforeNavigation(() => { navCalls++; });
    expect(navCalls).toBe(0);

    // Timer must NOT consume the 150ms stall inside history.go; waits full 500ms after go(-2) returns
    vi.advanceTimersByTime(350);
    expect(navCalls).toBe(0);
    vi.advanceTimersByTime(149);
    expect(navCalls).toBe(0);
    vi.advanceTimersByTime(1);
    expect(navCalls).toBe(1);

    // With normal popstate arriving after a 150ms stall post-go(), popstate finishes drain cleanly
    stack.push({ id: 'layer-3', level: 1 });
    stack.push({ id: 'layer-4', level: 2 });
    expect(stack.removeMatching(() => true)).toBe(2);
    let popCalls = 0;
    stack.drainBeforeNavigation(() => { popCalls++; });
    vi.advanceTimersByTime(150);
    expect(popCalls).toBe(0);
    win.dispatchEvent(new win.PopStateEvent('popstate', { state: null }));
    expect(popCalls).toBe(1);
  });
});
