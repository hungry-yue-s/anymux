import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { loadSlots } from '../helpers/slots.js';

const blocksKitSrc = readFileSync('plugins/ui/client/js/blocks-kit.js', 'utf8');
const worktreesSrc = readFileSync('plugins/worktrees/client/js/worktrees-ui.js', 'utf8');

let dom;
afterEach(() => {
  dom?.window.close();
  dom = null;
});

describe('worktrees-ui modal browse-dir close & Tab focus trap', () => {
  it('traps Tab focus inside modal and closes modal when clicking 浏览目录', async () => {
    dom = new JSDOM('<!doctype html><html><body><button id="opener">Open</button></body></html>', {
      url: 'http://localhost/',
      runScripts: 'outside-only',
    });
    const win = dom.window;
    const doc = win.document;
    loadSlots(win, { sections: false });
    win.Api = { activeServerId: () => 'local', nodeUrl: (_sid, p) => p };
    win.AppShell = { toast: vi.fn() };
    win.FilePreview = { openFile: vi.fn() };
    win.Blocks = {};
    win.eval(blocksKitSrc);
    win.Blocks.ui.currentContext = () => ({ serverId: 'local', paneId: '%1' });
    win.Blocks.ui.client = () => ({
      get: vi.fn(async () => ({
        repoRoot: '/repo',
        worktrees: [
          { path: '/repo', branch: 'main', isMain: true, dirty: false },
          { path: '/repo/.worktrees/feat', branch: 'feat', isMain: false, dirty: true },
        ],
      })),
      post: vi.fn(async () => ({})),
    });
    win.eval(worktreesSrc);

    const cmd = win.PanelSlots.commands.list().find((c) => c.id === 'worktrees');
    expect(cmd).toBeTruthy();
    cmd.run();
    await new Promise((r) => setTimeout(r, 10));

    const modal = doc.querySelector('.wt-modal');
    expect(modal).not.toBeNull();

    // Tab wraps within modal
    const focusables = [...modal.querySelectorAll('button, input, select, [tabindex]')].filter((el) => !el.disabled && el.tabIndex !== -1);
    expect(focusables.length).toBeGreaterThanOrEqual(2);
    focusables[focusables.length - 1].focus();
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(doc.activeElement).toBe(focusables[0]);

    // Clicking "浏览目录" opens FilePreview AND closes the worktrees modal
    const browseBtn = [...modal.querySelectorAll('button')].find((b) => b.textContent.includes('浏览目录'));
    expect(browseBtn).toBeTruthy();
    browseBtn.click();
    expect(win.FilePreview.openFile).toHaveBeenCalledWith(
      '/repo',
      '%1',
      expect.objectContaining({ source: expect.objectContaining({ serverId: 'local', paneId: '%1' }) }),
    );
    expect(doc.querySelector('.wt-modal-overlay')).toBeNull();
  });

  it('yields Escape to open CommandPalette, exposes aria-label on branch input, and shows role="alert" retry on load error', async () => {
    dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://localhost/',
      runScripts: 'outside-only',
    });
    const win = dom.window;
    const doc = win.document;
    loadSlots(win, { sections: false });
    win.Api = { activeServerId: () => 'local', nodeUrl: (_sid, p) => p };
    win.AppShell = { toast: vi.fn() };
    win.Blocks = {};
    win.eval(blocksKitSrc);
    win.Blocks.ui.currentContext = () => ({ serverId: 'local', paneId: '%1' });
    let shouldFail = true;
    win.Blocks.ui.client = () => ({
      get: vi.fn(async () => {
        if (shouldFail) throw new Error('git unavailable');
        return { repoRoot: '/repo', worktrees: [{ path: '/repo', branch: 'main', isMain: true, dirty: false }] };
      }),
      post: vi.fn(async () => ({})),
    });
    win.eval(worktreesSrc);

    const cmd = win.PanelSlots.commands.list().find((c) => c.id === 'worktrees');
    cmd.run();
    await new Promise((r) => setTimeout(r, 10));

    // aria-label on input + role="alert" retry on error
    expect(doc.querySelector('.wt-input').getAttribute('aria-label')).toBeTruthy();
    const errEl = doc.querySelector('[data-wt-list] [role="alert"]');
    expect(errEl).not.toBeNull();
    shouldFail = false;
    errEl.querySelector('button').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(doc.querySelector('[data-wt-list] [role="alert"]')).toBeNull();

    // Escape yields while CommandPalette is open
    win.CommandPalette = { isOpen: () => true };
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(doc.getElementById('wt-modal-backdrop')).not.toBeNull();

    // Escape closes once CommandPalette is closed
    win.CommandPalette = { isOpen: () => false };
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(doc.getElementById('wt-modal-backdrop')).toBeNull();
  });

  it('skips auto-focus on mobile, falls back to active workspace pane/cwd, shows host & repo path, and closes via AnymuxBackStack', async () => {
    const mobileUiSrc = readFileSync('plugins/ui/client/js/mobile-ui.js', 'utf8');
    const backStackSrc = readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8');
    dom = new JSDOM('<!doctype html><html><body><button id="opener">Open</button></body></html>', {
      url: 'http://localhost/',
      runScripts: 'outside-only',
    });
    const win = dom.window;
    const doc = win.document;
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    loadSlots(win, { sections: false });
    win.eval(mobileUiSrc);
    win.eval(backStackSrc);
    win.Api = { activeServerId: () => 'gpu-1', nodeUrl: (_sid, p) => p };
    win.AppShell = {
      server: () => ({ id: 'gpu-1', name: 'GPU 节点' }),
      workspace: () => ({
        sessions: [{ id: '$2', active: true, windows: [{ id: '@3', active: true, panes: [{ id: '%77', active: true, cwd: '/srv/project' }] }] }],
      }),
      toast: vi.fn(),
    };
    win.Blocks = {};
    win.eval(blocksKitSrc);
    // Simulate missing paneId/cwd from currentContext (e.g. opened outside terminal)
    win.Blocks.ui.currentContext = () => ({ serverId: 'gpu-1' });
    const getSpy = vi.fn(async () => ({
      repoRoot: '/srv/project',
      worktrees: [
        { path: '/srv/project', branch: 'main', isMain: true },
        { path: '/srv/project-detached', branch: '', detached: true, isMain: false },
      ],
    }));
    win.Blocks.ui.client = () => ({ get: getSpy, post: vi.fn(async () => ({})) });
    win.eval(worktreesSrc);

    doc.getElementById('opener').focus();
    win.PanelSlots.commands.list().find((c) => c.id === 'worktrees').run();
    await new Promise((r) => setTimeout(r, 15));

    expect(doc.activeElement).not.toBe(doc.querySelector('.wt-input'));
    expect(getSpy).toHaveBeenCalledWith('/api/worktrees', { path: '/srv/project', paneId: '%77' });
    expect(doc.querySelector('[data-wt-host]').textContent).toContain('GPU 节点');
    expect(doc.querySelector('[data-wt-repo-path]').textContent).toBe('/srv/project');
    const branches = [...doc.querySelectorAll('.wt-branch')].map((el) => el.textContent);
    expect(branches).toContain('分离 HEAD');
    expect(branches.join(' ')).not.toContain('detached');
    expect(win.AnymuxBackStack.handleBack()).toBe(true);
    expect(doc.getElementById('wt-modal-backdrop')).toBeNull();

    // Reopen and close via hashchange -> closes cleanly without triggering history.back
    const removeSpy = vi.spyOn(win.AnymuxBackStack, 'remove');
    const backSpy = vi.spyOn(win.history, 'back');
    win.PanelSlots.commands.list().find((c) => c.id === 'worktrees').run();
    await new Promise((r) => setTimeout(r, 15));
    expect(doc.getElementById('wt-modal-backdrop')).not.toBeNull();
    win.dispatchEvent(new win.Event('hashchange'));
    expect(doc.getElementById('wt-modal-backdrop')).toBeNull();
    expect(removeSpy).toHaveBeenCalledWith('worktrees-modal', expect.objectContaining({ syncHistory: false }));
    expect(backSpy).not.toHaveBeenCalled();

    const wtCss = readFileSync('plugins/worktrees/client/css/worktrees.css', 'utf8');
    expect(wtCss).toContain('(pointer: coarse) and (max-height: 560px) and (max-width: 1023px)');
    expect(wtCss).not.toContain('width: 100vw');
    expect(wtCss).toContain('--mobile-viewport-height');
    expect(wtCss).toContain('padding: 12px max(16px, env(safe-area-inset-right, 0px)) 12px max(16px, env(safe-area-inset-left, 0px));');
    expect(wtCss).toContain('padding: 6px max(12px, env(safe-area-inset-right, 0px)) 6px max(12px, env(safe-area-inset-left, 0px));');
    expect(wtCss).toContain('padding: 14px max(16px, env(safe-area-inset-right, 0px)) 14px max(16px, env(safe-area-inset-left, 0px));');
  });
});
