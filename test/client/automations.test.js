import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { loadSlots } from '../helpers/slots.js';

const blocksKitSrc = readFileSync('plugins/ui/client/js/blocks-kit.js', 'utf8');
const automationsSrc = readFileSync('plugins/automations/client/js/automations-ui.js', 'utf8');

let dom;
afterEach(() => {
  dom?.window.close();
  dom = null;
});

describe('automations-ui modal Tab focus trap & Escape close', () => {
  it('traps Tab and Shift+Tab focus inside modal and restores focus on Escape', async () => {
    dom = new JSDOM('<!doctype html><html><body><button id="opener">Open</button></body></html>', {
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
    win.Blocks.ui.currentContext = () => ({ serverId: 'local' });
    win.Blocks.ui.client = () => ({
      get: vi.fn(async () => ({
        jobs: [{ id: 'j1', name: 'Nightly', cron: '0 2 * * *', command: 'echo ok', enabled: true }],
      })),
      post: vi.fn(async () => ({})),
    });
    win.eval(automationsSrc);

    const opener = doc.getElementById('opener');
    opener.focus();
    const cmd = win.PanelSlots.commands.list().find((c) => c.id === 'automations');
    expect(cmd).toBeTruthy();
    cmd.run();
    await new Promise((r) => setTimeout(r, 10));

    const modal = doc.querySelector('.auto-modal');
    expect(modal).not.toBeNull();
    const focusables = [...modal.querySelectorAll('button, input, select, textarea, [tabindex]')].filter((el) => !el.disabled && el.tabIndex !== -1);
    expect(focusables.length).toBeGreaterThanOrEqual(2);

    focusables[focusables.length - 1].focus();
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(doc.activeElement).toBe(focusables[0]);

    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    expect(doc.activeElement).toBe(focusables[focusables.length - 1]);

    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(doc.querySelector('.auto-modal-overlay')).toBeNull();
    expect(doc.activeElement).toBe(opener);
  });

  it('yields Escape to open CommandPalette, localizes ok status, and exposes aria-label and role="alert" retry', async () => {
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
    win.Blocks.ui.currentContext = () => ({ serverId: 'local' });
    let fail = true;
    win.Blocks.ui.client = () => ({
      get: vi.fn(async () => {
        if (fail) throw new Error('scheduler offline');
        return {
          jobs: [{ id: 'j1', name: 'Nightly', cron: '0 2 * * *', command: 'echo ok', enabled: true, lastStatus: 'ok' }],
        };
      }),
      post: vi.fn(async () => ({})),
    });
    win.eval(automationsSrc);

    const cmd = win.PanelSlots.commands.list().find((c) => c.id === 'automations');
    cmd.run();
    await new Promise((r) => setTimeout(r, 10));

    // Form inputs carry aria-label
    const inputs = [...doc.querySelectorAll('.auto-form input')];
    expect(inputs.length).toBe(3);
    expect(inputs.every((i) => i.getAttribute('aria-label'))).toBe(true);

    // Error shows role="alert" with retry
    const alert = doc.querySelector('[data-auto-list] [role="alert"]');
    expect(alert).not.toBeNull();
    fail = false;
    alert.querySelector('button').click();
    await new Promise((r) => setTimeout(r, 10));
    expect(doc.querySelector('.auto-list').textContent).toContain('成功');
    expect(doc.querySelector('.auto-list').textContent).not.toContain('上次：ok');

    // Escape yields to CommandPalette
    win.CommandPalette = { isOpen: () => true };
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(doc.getElementById('auto-modal-backdrop')).not.toBeNull();
    win.CommandPalette = { isOpen: () => false };
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(doc.getElementById('auto-modal-backdrop')).toBeNull();
  });

  it('folds create form behind toggle on mobile, offers 4 Cron quick presets, skips auto-focus, and integrates with AnymuxBackStack', async () => {
    const mobileUiSrc = readFileSync('plugins/ui/client/js/mobile-ui.js', 'utf8');
    const backStackSrc = readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8');
    dom = new JSDOM('<!doctype html><html><body><button id="opener">Open</button></body></html>', {
      url: 'http://localhost/',
      runScripts: 'outside-only',
    });
    const win = dom.window;
    const doc = win.document;
    if (typeof win.requestAnimationFrame !== 'function') {
      win.requestAnimationFrame = (fn) => setTimeout(fn, 0);
    }
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    loadSlots(win, { sections: false });
    win.eval(mobileUiSrc);
    win.eval(backStackSrc);
    win.Api = { activeServerId: () => 'local', nodeUrl: (_sid, p) => p };
    win.AppShell = { server: () => ({ id: 'local', name: '本机' }), toast: vi.fn() };
    win.Blocks = {};
    win.eval(blocksKitSrc);
    win.Blocks.ui.currentContext = () => ({ serverId: 'local' });
    win.Blocks.ui.client = () => ({
      get: vi.fn(async () => ({
        jobs: [{ id: 'j1', name: 'Healthcheck', schedule: '*/5 * * * *', command: 'curl -f /health', lastStatus: 'ok' }],
      })),
      post: vi.fn(async () => ({})),
    });
    win.eval(automationsSrc);

    doc.getElementById('opener').focus();
    win.PanelSlots.commands.list().find((c) => c.id === 'automations').run();
    await new Promise((r) => setTimeout(r, 15));

    const form = doc.querySelector('[data-auto-form]');
    const toggle = doc.querySelector('[data-auto-create-toggle]');
    expect(doc.activeElement).not.toBe(doc.querySelector('.auto-form input[name="name"]'));
    expect(form.hidden).toBe(true);
    expect(toggle.textContent).toContain('+ 新建定时任务');

    toggle.click();
    expect(form.hidden).toBe(false);
    expect(doc.activeElement).toBe(form.querySelector('input[name="name"]'));
    const presets = [...doc.querySelectorAll('[data-auto-preset]')];
    expect(presets).toHaveLength(4);
    presets[2].click();
    expect(form.querySelector('input[name="schedule"]').value).toBe('0 9 * * *');

    const styleCss = doc.getElementById('anymux-automations-style').textContent;
    expect(styleCss).not.toContain('.auto-list{order:-1}');
    expect(styleCss).toContain('(pointer:coarse) and (max-height:560px) and (max-width:1023px)');
    expect(styleCss).not.toContain('width:100vw');
    expect(styleCss).toContain('--mobile-viewport-height');

    const removeSpy = vi.spyOn(win.AnymuxBackStack, 'remove');
    const backSpy = vi.spyOn(win.history, 'back');
    win.dispatchEvent(new win.Event('hashchange'));
    expect(doc.getElementById('auto-modal-backdrop')).toBeNull();
    expect(removeSpy).toHaveBeenCalledWith('automations-modal', expect.objectContaining({ syncHistory: false }));
    expect(backSpy).not.toHaveBeenCalled();

    // Verify BackStack dismissal also works after reopening
    win.PanelSlots.commands.list().find((c) => c.id === 'automations').run();
    await new Promise((r) => setTimeout(r, 15));
    expect(win.AnymuxBackStack.handleBack()).toBe(true);
    expect(doc.getElementById('auto-modal-backdrop')).toBeNull();
  });
});
