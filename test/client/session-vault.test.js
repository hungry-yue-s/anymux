import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { loadSlots } from '../helpers/slots.js';

const blocksKitSrc = readFileSync('plugins/ui/client/js/blocks-kit.js', 'utf8');
const vaultSrc = readFileSync('plugins/session-vault/client/js/session-vault-ui.js', 'utf8');

let dom;
afterEach(() => {
  vi.useRealTimers();
  dom?.window.close();
  dom = null;
});

function bootSessionVault(getImpl) {
  dom = new JSDOM('<!doctype html><html><body><button id="opener">Open</button></body></html>', {
    url: 'http://localhost/',
    runScripts: 'outside-only',
  });
  const win = dom.window;
  loadSlots(win, { sections: false });
  win.Api = { activeServerId: () => 'local', nodeUrl: (_sid, p) => p };
  win.AppShell = { toast: vi.fn() };
  win.Blocks = {};
  win.eval(blocksKitSrc);
  win.Blocks.ui.client = () => ({
    get: getImpl,
    post: vi.fn(async () => ({})),
  });
  win.eval(vaultSrc);
  return { win, doc: win.document };
}

describe('session-vault-ui debounce, out-of-order seq guard & Tab focus trap', () => {
  it('debounces search input (200ms) and discards stale out-of-order responses via searchSeq', async () => {
    vi.useFakeTimers();
    const pending = [];
    const get = vi.fn((path, params) => {
      if (path === '/api/session-vault/search' || path === '/api/session-vault/sessions') {
        return new Promise((resolve) => { pending.push({ path, params, resolve }); });
      }
      return Promise.resolve({ totals: { sessions: 0 } });
    });

    const { win, doc } = bootSessionVault(get);
    const cmd = win.PanelSlots.commands.list().find((c) => c.id === 'session-vault');
    expect(cmd).toBeTruthy();
    cmd.run();

    // Initial empty search triggered on open
    expect(pending).toHaveLength(1);
    expect(pending[0].path).toBe('/api/session-vault/sessions');
    pending[0].resolve({ sessions: [{ id: 's0', title: 'Initial Session', provider: 'claude' }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.querySelector('.sv-list').textContent).toContain('Initial Session');

    // Type 'a' then 'ab' rapidly within 200ms -> only 1 debounced request fires
    const input = doc.querySelector('.sv-search');
    input.value = 'a';
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(100);
    input.value = 'ab';
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    expect(pending).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(pending).toHaveLength(2);
    expect(pending[1].path).toBe('/api/session-vault/search');
    expect(pending[1].params.q).toBe('ab');

    // Now type 'abc' and fire immediately via Enter -> req #3 starts while req #2 is still in flight
    input.value = 'abc';
    input.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(pending).toHaveLength(3);
    expect(pending[2].path).toBe('/api/session-vault/search');
    expect(pending[2].params.q).toBe('abc');

    // Newer req #3 resolves FIRST
    pending[2].resolve({ results: [{ id: 's3', title: 'Latest ABC Result', provider: 'codex' }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.querySelector('.sv-list').textContent).toContain('Latest ABC Result');

    // Stale req #2 resolves LATER -> must be discarded and NOT overwrite 'Latest ABC Result'
    pending[1].resolve({ results: [{ id: 's2', title: 'Stale AB Result', provider: 'claude' }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.querySelector('.sv-list').textContent).toContain('Latest ABC Result');
    expect(doc.querySelector('.sv-list').textContent).not.toContain('Stale AB Result');

    // Tab focus trap wraps inside modal dialog
    const modal = doc.querySelector('.sv-modal');
    const focusables = [...modal.querySelectorAll('button, input, select, [tabindex]')].filter((el) => !el.disabled && el.tabIndex !== -1);
    focusables[focusables.length - 1].focus();
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(doc.activeElement).toBe(focusables[0]);
  });

  it('shows OpenCode summary count, refreshes summary on reindex, localizes transcript roles, and yields Escape to CommandPalette', async () => {
    let summaryCalls = 0;
    const get = vi.fn(async (path) => {
      if (path === '/api/session-vault/summary') {
        summaryCalls += 1;
        return {
          totalSessions: summaryCalls === 1 ? 3 : 5,
          totalInputTokens: 100,
          totalOutputTokens: 200,
          byProvider: {
            claude: { sessions: 1 },
            codex: { sessions: 1 },
            gemini: { sessions: 0 },
            opencode: { sessions: summaryCalls === 1 ? 1 : 3 },
          },
        };
      }
      if (path === '/api/session-vault/sessions') {
        return { sessions: [{ id: 'oc-1', title: 'OpenCode Task', provider: 'opencode', cwd: '/repo', updatedAt: Date.now() }] };
      }
      if (path === '/api/session-vault/sessions/opencode/oc-1') {
        return {
          session: { id: 'oc-1', title: 'OpenCode Task', provider: 'opencode', cwd: '/repo' },
          turns: [
            { role: 'user', text: 'check tests' },
            { role: 'assistant', text: 'all passing' },
          ],
        };
      }
      return {};
    });

    const { win, doc } = bootSessionVault(get);
    const cmd = win.PanelSlots.commands.list().find((c) => c.id === 'session-vault');
    cmd.run();
    await new Promise((r) => setTimeout(r, 15));

    // Search input has aria-label and summary includes OpenCode
    expect(doc.querySelector('.sv-search').getAttribute('aria-label')).toBeTruthy();
    expect(doc.querySelector('.sv-summary').textContent).toContain('OpenCode 1');

    // Selecting session renders localized [用户] and [助手]
    doc.querySelector('.sv-item').click();
    await new Promise((r) => setTimeout(r, 15));
    const detailText = doc.querySelector('.sv-detail').textContent;
    expect(detailText).toContain('[用户]');
    expect(detailText).toContain('[助手]');
    expect(detailText).not.toContain('[User]');
    expect(detailText).not.toContain('[Assistant]');

    // Reindex refreshes summary count
    const reindexBtn = doc.querySelector('[data-sv-reindex]');
    reindexBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    expect(doc.querySelector('.sv-summary').textContent).toContain('OpenCode 3');

    // Escape yields while CommandPalette is open
    win.CommandPalette = { isOpen: () => true };
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(doc.getElementById('sv-modal-backdrop')).not.toBeNull();
    win.CommandPalette = { isOpen: () => false };
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(doc.getElementById('sv-modal-backdrop')).toBeNull();
  });

  it('uses mobile Master-Detail with BackStack, skips auto-focus, shows host label, and resumes session in a new terminal pane', async () => {
    const mobileUiSrc = readFileSync('plugins/ui/client/js/mobile-ui.js', 'utf8');
    const backStackSrc = readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8');
    const posts = [];
    const get = vi.fn(async (path) => {
      if (path === '/api/session-vault/summary') return { totalSessions: 1, totalInputTokens: 10, totalOutputTokens: 20, byProvider: { claude: { sessions: 1 } } };
      if (path === '/api/session-vault/sessions') {
        return {
          sessions: [{
            id: 'cl-42',
            title: 'Refactor auth flow',
            provider: 'claude',
            cwd: '/Users/dev/app',
            resumeCommand: 'claude --resume cl-42',
          }],
        };
      }
      if (path === '/api/session-vault/sessions/claude/cl-42') {
        return {
          session: { id: 'cl-42', title: 'Refactor auth flow', provider: 'claude', cwd: '/Users/dev/app', resumeCommand: 'claude --resume cl-42' },
          turns: [{ role: 'user', text: 'fix login' }],
        };
      }
      return {};
    });

    const { win, doc } = bootSessionVault(get);
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    win.eval(mobileUiSrc);
    win.eval(backStackSrc);
    const routerGo = vi.fn();
    win.Router = { go: routerGo };
    win.AppShell.server = () => ({ id: 'local', name: 'Mac Studio' });
    win.AppShell.workspace = () => ({ sessions: [{ id: '$1', active: true, windows: [{ id: '@0', active: true, panes: [{ id: '%1', active: true }] }] }] });
    win.Blocks.ui.client = () => ({
      get,
      post: vi.fn(async (path, body) => {
        posts.push({ path, body });
        if (path === '/api/workspace/sessions/%241/windows') return { id: '@9', paneId: '%99' };
        return { ok: true };
      }),
    });

    const opener = doc.getElementById('opener');
    opener.focus();
    const cmd = win.PanelSlots.commands.list().find((c) => c.id === 'session-vault');
    cmd.run();
    await new Promise((r) => setTimeout(r, 15));

    const modal = doc.querySelector('.sv-modal');
    // Mobile skips auto-focus on search input and shows host badge + Master-Detail list state
    expect(doc.activeElement).not.toBe(doc.querySelector('.sv-search'));
    expect(doc.querySelector('[data-sv-host]').textContent).toContain('Mac Studio');
    expect(modal.classList.contains('is-mobile-master-detail')).toBe(true);
    expect(modal.classList.contains('is-mobile-detail-open')).toBe(false);

    // Selecting an item enters detail view with < 返回列表 and registers detail on BackStack
    doc.querySelector('.sv-item').click();
    await new Promise((r) => setTimeout(r, 15));
    expect(modal.classList.contains('is-mobile-detail-open')).toBe(true);
    expect(doc.querySelector('[data-sv-back]').textContent).toContain('返回列表');

    // First Back returns to list WITHOUT closing modal
    expect(win.AnymuxBackStack.handleBack()).toBe(true);
    expect(modal.classList.contains('is-mobile-detail-open')).toBe(false);
    expect(doc.getElementById('sv-modal-backdrop')).not.toBeNull();

    // Modal heading matches mobile quick-tools terminology ("对话档案")
    expect(modal.getAttribute('aria-label')).toBe('对话档案');
    expect(modal.querySelector('.sv-head-title strong').textContent).toBe('对话档案');

    // Re-enter detail and click "在新终端窗格恢复" -> clears detail + modal via single removeMatching call
    const removeMatchingSpy = vi.spyOn(win.AnymuxBackStack, 'removeMatching');
    doc.querySelector('.sv-item').click();
    await new Promise((r) => setTimeout(r, 15));
    const resumeBtn = doc.querySelector('[data-sv-resume]');
    expect(resumeBtn).not.toBeNull();
    expect(resumeBtn.textContent).toContain('在新终端窗格恢复');
    resumeBtn.click();
    await new Promise((r) => setTimeout(r, 15));

    expect(removeMatchingSpy).toHaveBeenCalledTimes(1);
    expect(win.AnymuxBackStack.depth()).toBe(0);
    expect(posts).toEqual([
      { path: '/api/workspace/sessions/%241/windows', body: { name: 'claude' } },
      { path: '/api/agent-docs/prefill', body: { paneId: '%99', text: "cd '/Users/dev/app' && claude --resume cl-42" } },
    ]);
    expect(routerGo).toHaveBeenCalledWith({
      name: 'terminal',
      params: { serverId: 'local', sessionId: '$1', windowId: '@9', paneId: '%99' },
    });
    expect(doc.getElementById('sv-modal-backdrop')).toBeNull();
  });

  it('B-SHELL-8 (8c-1): retains search query, provider filter, and list scrollTop in module memory across close/reopen', async () => {
    const get = vi.fn(async (path) => {
      if (path === '/api/session-vault/summary') {
        return { totalSessions: 2, totalInputTokens: 10, totalOutputTokens: 20, byProvider: {} };
      }
      const items = [
        { id: 's-1', title: 'Session One', provider: 'codex', updatedAt: Date.now() },
        { id: 's-2', title: 'Session Two', provider: 'codex', updatedAt: Date.now() - 10 },
      ];
      return path === '/api/session-vault/search' ? { results: items } : { sessions: items };
    });

    const { win, doc } = bootSessionVault(get);
    const cmd = win.PanelSlots.commands.list().find((c) => c.id === 'session-vault');

    cmd.run();
    await new Promise((r) => setTimeout(r, 15));

    const providerSel = doc.querySelector('[data-sv-provider]');
    const queryInp = doc.querySelector('[data-sv-query]');
    const listEl = doc.querySelector('[data-sv-list]');

    providerSel.value = 'codex';
    providerSel.dispatchEvent(new win.Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 15));

    queryInp.value = 'refactor';
    queryInp.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 15));

    listEl.scrollTop = 180;
    listEl.dispatchEvent(new win.Event('scroll'));

    doc.querySelector('[data-sv-close]').click();
    expect(doc.getElementById('sv-modal-backdrop')).toBeNull();

    // Reopen -> query, filter, and scrollTop restored after items load
    get.mockClear();
    cmd.run();
    expect(doc.querySelector('[data-sv-provider]').value).toBe('codex');
    expect(doc.querySelector('[data-sv-query]').value).toBe('refactor');
    await new Promise((r) => setTimeout(r, 15));
    expect(get).toHaveBeenCalledWith('/api/session-vault/search', { provider: 'codex', q: 'refactor', limit: 60 });
    expect(doc.querySelector('[data-sv-list]').scrollTop).toBe(180);

    // Changing filter resets retained scrollTop back to 0
    doc.querySelector('[data-sv-provider]').value = 'claude';
    doc.querySelector('[data-sv-provider]').dispatchEvent(new win.Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 15));
    expect(doc.querySelector('[data-sv-list]').scrollTop).toBe(0);
  });

  it('W3-CODEX-L12 + V21: invalidates in-flight search response immediately on query input/change before debounce fires and adds mobile safe-area gutters', async () => {
    vi.useFakeTimers();
    const pending = [];
    const get = vi.fn((path, params) => {
      if (path === '/api/session-vault/search' || path === '/api/session-vault/sessions') {
        return new Promise((resolve) => { pending.push({ path, params, resolve }); });
      }
      return Promise.resolve({ totals: { sessions: 0 } });
    });

    const { win, doc } = bootSessionVault(get);
    const cmd = win.PanelSlots.commands.list().find((c) => c.id === 'session-vault');
    cmd.run();

    expect(pending).toHaveLength(1);
    pending[0].resolve({ sessions: [{ id: 's0', title: 'Initial', provider: 'claude' }] });
    await vi.advanceTimersByTimeAsync(0);

    // Fire an active search for 'old'
    const input = doc.querySelector('.sv-search');
    input.value = 'old';
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(200);
    expect(pending).toHaveLength(2);
    expect(pending[1].params.q).toBe('old');

    // Type a newer query BEFORE 'old' resolves and BEFORE the 200ms debounce timer fires
    input.value = 'new';
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    // Only 'old' and 's0' are in flight; new debounced timer hasn't fired yet
    expect(pending).toHaveLength(2);

    // Stale 'old' response arrives during debounce window -> MUST be ignored cleanly
    pending[1].resolve({ sessions: [{ id: 'stale-old', title: 'Stale Old Match', provider: 'codex' }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.querySelector('.sv-item[data-sv-id="stale-old"]')).toBeNull();
    expect(doc.querySelector('.sv-list').textContent).not.toContain('Stale Old Match');

    // Also test direct 'change' (without preceding 'input') invalidates in-flight search
    await vi.advanceTimersByTimeAsync(200);
    expect(pending).toHaveLength(3);
    expect(pending[2].params.q).toBe('new');
    input.value = 'newer-change';
    input.dispatchEvent(new win.Event('change', { bubbles: true }));
    pending[2].resolve({ sessions: [{ id: 'stale-new', title: 'Stale New Match', provider: 'claude' }] });
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.querySelector('.sv-item[data-sv-id="stale-new"]')).toBeNull();

    const svCss = readFileSync('plugins/session-vault/client/css/session-vault.css', 'utf8');
    expect(svCss).toContain('padding: 12px max(16px, env(safe-area-inset-right, 0px)) 12px max(16px, env(safe-area-inset-left, 0px));');
    expect(svCss).toContain('padding: 8px max(12px, env(safe-area-inset-right, 0px)) 8px max(12px, env(safe-area-inset-left, 0px));');
    expect(svCss).toContain('padding: 0 max(12px, env(safe-area-inset-right, 0px)) 16px max(12px, env(safe-area-inset-left, 0px));');
  });

  it('disables stale session rows on scheduleSearch before debounce and cleans BackStack even after desktop->mobile resize', async () => {
    vi.useFakeTimers();
    const detailGet = vi.fn(async () => ({
      session: { id: 's-old', title: 'Old Match', provider: 'claude', cwd: '/tmp', resumeCommand: 'claude --resume s-old' },
      turns: [],
    }));
    const get = vi.fn((path) => {
      if (path === '/api/session-vault/sessions') {
        return Promise.resolve({ sessions: [{ id: 's-old', title: 'Old Match', provider: 'claude' }] });
      }
      if (path === '/api/session-vault/search') {
        return Promise.resolve({ sessions: [{ id: 's-fresh', title: 'Fresh Match', provider: 'codex' }] });
      }
      if (path.startsWith('/api/session-vault/sessions/')) return detailGet();
      return Promise.resolve({ totalSessions: 1, totalInputTokens: 0, totalOutputTokens: 0, byProvider: {} });
    });

    const { win, doc } = bootSessionVault(get);
    let innerW = 1280;
    Object.defineProperty(win, 'innerWidth', { get: () => innerW, configurable: true });
    win.eval(readFileSync('plugins/ui/client/js/mobile-ui.js', 'utf8'));
    const stackEntries = new Set();
    const removeMatchingSpy = vi.fn((pred) => {
      for (const id of [...stackEntries]) {
        if (pred({ id })) stackEntries.delete(id);
      }
    });
    win.AnymuxBackStack = {
      push(entry) { stackEntries.add(entry.id); return true; },
      remove(id) { stackEntries.delete(id); return true; },
      removeMatching: removeMatchingSpy,
    };

    const cmd = win.PanelSlots.commands.list().find((c) => c.id === 'session-vault');
    cmd.run();
    await vi.advanceTimersByTimeAsync(0);

    // Type new query -> existing stale row disables immediately & click is blocked during 200ms debounce
    const input = doc.querySelector('.sv-search');
    const oldItem = doc.querySelector('.sv-item');
    expect(oldItem.disabled).toBe(false);
    input.value = 'fresh';
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    expect(oldItem.disabled).toBe(true);
    oldItem.click();
    expect(detailGet).not.toHaveBeenCalled();

    // Debounce completes -> new row renders enabled
    await vi.advanceTimersByTimeAsync(200);
    await vi.advanceTimersByTimeAsync(0);
    const freshItem = doc.querySelector('.sv-item');
    expect(freshItem.disabled).toBe(false);

    // Opened at desktop (1280), now shrink to mobile (390) and open detail -> BackStack receives detail entry
    innerW = 390;
    freshItem.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(stackEntries.has('session-vault-detail')).toBe(true);

    // Closing modal MUST remove session-vault-detail even though modal originally opened at desktop 1280
    doc.querySelector('[data-sv-close]').click();
    expect(removeMatchingSpy).toHaveBeenCalledTimes(1);
    expect(stackEntries.size).toBe(0);
  });
});
