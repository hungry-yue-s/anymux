import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { PANE_PICKER_KINDS, openPanePicker } from '../../plugins/workbench/client/pane-picker.js';

describe('PanePicker unified modal and bottom sheet', () => {
  const cleanups = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()();
  });

  function makeDom({ width = 1280, mobile = false } = {}) {
    const dom = new JSDOM('<!doctype html><html><body><button id="opener">Split</button></body></html>', {
      url: 'http://localhost:3888/',
      runScripts: 'outside-only',
    });
    Object.defineProperty(dom.window, 'innerWidth', { value: width, configurable: true });
    dom.window.MobileUI = { isMobile: () => mobile };
    cleanups.push(() => dom.window.close());
    return dom;
  }

  it('exposes all 8 pane kinds, supports Enter instant terminal creation, and Escape cancel with focus restore', async () => {
    const dom = makeDom();
    const doc = dom.window.document;
    const opener = doc.getElementById('opener');
    opener.focus();

    const p1 = openPanePicker(dom.window, { allowStandalone: true });
    const cards = Array.from(doc.querySelectorAll('.wb-pane-picker-card'));
    expect(cards.map((c) => c.dataset.pickerKind)).toEqual(PANE_PICKER_KINDS.map((k) => k.kind));
    expect(cards).toHaveLength(8);
    expect(doc.activeElement?.classList.contains('wb-pane-picker-label')).toBe(true);

    doc.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await expect(p1).resolves.toEqual({
      kind: 'terminal',
      direction: 'horizontal',
      label: '',
      payload: '',
    });
    expect(doc.querySelector('.wb-pane-picker-overlay')).toBeNull();
    expect(doc.activeElement).toBe(opener);

    const p2 = openPanePicker(dom.window, { defaultDirection: 'vertical' });
    doc.querySelector('.wb-pane-picker-box').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await expect(p2).resolves.toBeNull();
    expect(doc.querySelector('.wb-pane-picker-overlay')).toBeNull();
    expect(doc.activeElement).toBe(opener);
  });

  it('loads dynamic suggestions for browser/doc/diff and promotes dockTabs on desktop', async () => {
    const dom = makeDom({ width: 1280, mobile: false });
    const doc = dom.window.document;
    dom.window.__anymuxStatus = {
      sessions: [{ windowDetails: [{ name: 'dev', panes: [{ command: 'vite', ports: [5173, 3888] }] }] }],
    };
    dom.window.Api = {
      get: vi.fn(async (url) => {
        if (url.includes('/api/ports')) return { byPane: { '%1': { ports: [3000], command: 'next' } } };
        if (url.includes('/api/files/index')) return { root: '/repo', files: ['src/app.js', 'README.md'] };
        if (url.includes('/api/git/status')) return { root: '/repo' };
        return {};
      }),
    };

    const dockTabs = [{ kind: 'dock-tab', tabType: 'file', tabId: 7, richKind: 'doc', path: '/repo/NOTES.md', label: 'NOTES.md' }];
    const pDock = openPanePicker(dom.window, { dockTabs, hidePlacement: false, serverId: 'local', paneId: '%1' });
    expect(doc.querySelector('.wb-pane-picker-overlay')?.classList.contains('is-mobile-sheet')).toBe(false);
    expect(doc.querySelector('.wb-pane-picker-dock')).not.toBeNull();
    doc.querySelector('.wb-pane-picker-chip.is-dock-tab').click();
    await expect(pDock).resolves.toMatchObject({ action: 'promote-dock', dockTab: dockTabs[0], direction: 'horizontal' });

    const pBrowser = openPanePicker(dom.window, { serverId: 'local', paneId: '%1' });
    doc.querySelector('[data-picker-kind="browser"]').click();
    await vi.waitFor(() => {
      const chips = Array.from(doc.querySelectorAll('.wb-pane-picker-suggestions .wb-pane-picker-chip'));
      expect(chips.some((c) => c.textContent.includes(':3000'))).toBe(true);
      expect(chips.some((c) => c.textContent.includes(':5173'))).toBe(true);
    });
    const chip3000 = Array.from(doc.querySelectorAll('.wb-pane-picker-suggestions .wb-pane-picker-chip')).find((c) => c.textContent.includes(':3000'));
    chip3000.click();
    doc.querySelector('[data-placement="vertical"]').click();
    doc.querySelector('.wb-pane-picker-confirm').click();
    await expect(pBrowser).resolves.toEqual({
      kind: 'browser',
      direction: 'vertical',
      label: '',
      payload: { url: 'http://localhost:3000' },
    });

    const pSwitch = openPanePicker(dom.window, { title: '切换窗格类型', hidePlacement: true, defaultKind: 'doc', paneId: '%1' });
    expect(doc.querySelector('.wb-pane-picker-placements')).toBeNull();
    await vi.waitFor(() => {
      const chips = Array.from(doc.querySelectorAll('.wb-pane-picker-suggestions .wb-pane-picker-chip'));
      expect(chips.some((c) => c.textContent === 'README.md')).toBe(true);
    });
    doc.querySelector('[data-picker-kind="diff"]').click();
    await vi.waitFor(() => {
      expect(doc.querySelector('.wb-pane-picker-param').value).toBe('/repo');
    });
    doc.querySelector('.wb-pane-picker-confirm').click();
    await expect(pSwitch).resolves.toEqual({
      kind: 'diff',
      direction: 'horizontal',
      label: '',
      payload: { path: '/repo' },
    });
  });

  it('keeps mobile sheet focused on 4 core kinds without placement splits or dock section', async () => {
    const dom = makeDom({ width: 390, mobile: true });
    const doc = dom.window.document;
    dom.window.eval(readFileSync('plugins/ui/client/js/icon-registry.js', 'utf8'));
    dom.window.eval(readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8'));
    dom.window.Api = {
      get: vi.fn(async (url) => {
        if (url.includes('/api/files/index')) return { root: '/repo', files: ['README.md'] };
        if (url.includes('/api/git/status')) return { root: '/repo' };
        return {};
      }),
    };

    const dockTabs = [{ kind: 'dock-tab', tabType: 'file', tabId: 7, richKind: 'doc', path: '/repo/NOTES.md', label: 'NOTES.md' }];
    const pMobile = openPanePicker(dom.window, { dockTabs, allowStandalone: true, serverId: 'local', paneId: '%1' });
    expect(doc.querySelector('.wb-pane-picker-overlay')?.classList.contains('is-mobile-sheet')).toBe(true);
    expect(doc.querySelector('.wb-pane-picker-title')?.textContent).toBe('新建 / 打开');
    expect(doc.querySelector('.wb-pane-picker-placements')).toBeNull();
    expect(doc.querySelector('.wb-pane-picker-dock')).toBeNull();
    expect(doc.querySelector('[data-picker-kind="terminal"] svg[data-icon="terminal"]')).not.toBeNull();
    // Mobile open does not auto-focus inputs (prevents soft keyboard covering cards)
    expect(doc.activeElement).not.toBe(doc.querySelector('.wb-pane-picker-label'));
    expect(dom.window.AnymuxBackStack.has('wb-pane-picker')).toBe(true);
    expect(Array.from(doc.querySelectorAll('.wb-pane-picker-card')).map((c) => c.dataset.pickerKind)).toEqual([
      'terminal',
      'doc',
      'diff',
      'browser',
    ]);
    expect(doc.querySelector('.wb-pane-picker-confirm')?.textContent).toBe('创建终端');

    doc.querySelector('[data-picker-kind="diff"]').click();
    expect(doc.activeElement).not.toBe(doc.querySelector('.wb-pane-picker-param'));
    expect(doc.querySelector('.wb-pane-picker-confirm')?.textContent).toBe('打开');
    await vi.waitFor(() => {
      expect(doc.querySelector('.wb-pane-picker-param').value).toBe('/repo');
    });
    doc.querySelector('.wb-pane-picker-confirm').click();
    await expect(pMobile).resolves.toEqual({
      kind: 'diff',
      direction: 'horizontal',
      label: '',
      payload: { path: '/repo' },
    });
    expect(dom.window.AnymuxBackStack.has('wb-pane-picker')).toBe(false);

    // System back closes mobile PanePicker cleanly via AnymuxBackStack
    const pBack = openPanePicker(dom.window, { allowStandalone: true, serverId: 'local', paneId: '%1' });
    expect(dom.window.AnymuxBackStack.handleBack()).toBe(true);
    await expect(pBack).resolves.toBeNull();

    const wbCss = readFileSync('plugins/workbench/client/css/workbench.css', 'utf8');
    expect(wbCss).toMatch(/\.wb-pane-picker-overlay\s*\{[^}]*z-index:\s*var\(--z-mobile-modal,\s*var\(--z-modal,\s*13000\)\);/);
  });
});
