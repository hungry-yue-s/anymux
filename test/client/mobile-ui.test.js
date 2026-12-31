import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync('plugins/ui/client/js/mobile-ui.js', 'utf8');
let win;
afterEach(() => win?.close());
function setup({ width = 390, height = 844, landscape = false } = {}) {
  win = new JSDOM('<textarea></textarea><button>菜单</button>', { runScripts: 'outside-only', pretendToBeVisual: true }).window;
  Object.defineProperty(win, 'innerWidth', { value: width, configurable: true });
  Object.defineProperty(win, 'innerHeight', { value: height, configurable: true });
  const media = { matches: landscape };
  win.matchMedia = () => media;
  const viewport = new win.EventTarget();
  viewport.height = height;
  viewport.offsetTop = 0;
  win.visualViewport = viewport;
  win.eval(source);
  return { root: win.document.documentElement, viewport, ui: win.MobileUI, media };
}

describe('mobile workspace viewport', () => {
  it.each([
    [{ width: 390 }, true],
    [{ width: 1440 }, false],
    [{ width: 844, height: 390, landscape: true }, true],
    [{ width: 844, height: 390 }, false],
  ])('keeps layout detection consistent for %j', (options, expected) => {
    const { root, ui } = setup(options);
    expect(ui.isMobile()).toBe(expected);
    expect(root.classList.contains('mobile-layout')).toBe(expected);
  });

  it('follows the visible keyboard viewport and restores navigation on blur', () => {
    const { root, viewport } = setup();
    win.document.querySelector('textarea').focus();
    viewport.height = 440;
    viewport.offsetTop = 12;
    viewport.dispatchEvent(new win.Event('resize'));
    expect(root.style.getPropertyValue('--mobile-viewport-height')).toBe('440px');
    expect(root.style.getPropertyValue('--mobile-viewport-top')).toBe('12px');
    expect(root.classList.contains('mobile-keyboard-open')).toBe(true);
    win.document.querySelector('button').focus();
    expect(root.classList.contains('mobile-keyboard-open')).toBe(false);
    viewport.height = 844;
    viewport.offsetTop = 0;
    viewport.dispatchEvent(new win.Event('resize'));
    expect(root.style.getPropertyValue('--mobile-viewport-height')).toBe('844px');
  });

  it('detects keyboards that resize both viewports and restores navigation on dismissal', () => {
    const { root, viewport } = setup();
    win.document.querySelector('textarea').focus();
    Object.defineProperty(win, 'innerHeight', { value: 420, configurable: true });
    viewport.height = 420;
    win.dispatchEvent(new win.Event('resize'));
    expect(root.classList.contains('mobile-keyboard-open')).toBe(true);
    expect(root.style.getPropertyValue('--mobile-viewport-height')).toBe('420px');
    // Android's back button may dismiss the keyboard without blurring the editor.
    Object.defineProperty(win, 'innerHeight', { value: 844, configurable: true });
    viewport.height = 844;
    viewport.dispatchEvent(new win.Event('resize'));
    expect(win.document.activeElement.tagName).toBe('TEXTAREA');
    expect(root.classList.contains('mobile-keyboard-open')).toBe(false);
  });

  it('blurs xterm helper textarea and locks inputmode=none when soft keyboard closes', () => {
    const { root, viewport } = setup();
    const ta = win.document.querySelector('textarea');
    ta.classList.add('xterm-helper-textarea');
    ta.focus();
    Object.defineProperty(win, 'innerHeight', { value: 420, configurable: true });
    viewport.height = 420;
    win.dispatchEvent(new win.Event('resize'));
    expect(root.classList.contains('mobile-keyboard-open')).toBe(true);
    Object.defineProperty(win, 'innerHeight', { value: 844, configurable: true });
    viewport.height = 844;
    viewport.dispatchEvent(new win.Event('resize'));
    expect(root.classList.contains('mobile-keyboard-open')).toBe(false);
    expect(win.document.activeElement).not.toBe(ta);
    expect(ta.getAttribute('inputmode')).toBe('none');
  });

  it('uses a fresh height after rotation rather than the previous portrait baseline', () => {
    const { root, viewport, ui, media } = setup();
    win.document.querySelector('textarea').focus();
    Object.defineProperty(win, 'innerWidth', { value: 844, configurable: true });
    Object.defineProperty(win, 'innerHeight', { value: 390, configurable: true });
    media.matches = true;
    viewport.height = 390;
    ui.syncViewport();
    expect(root.classList.contains('mobile-keyboard-open')).toBe(false);
    Object.defineProperty(win, 'innerHeight', { value: 230, configurable: true });
    viewport.height = 230;
    ui.syncViewport();
    expect(root.classList.contains('mobile-keyboard-open')).toBe(true);
  });

  it('keeps host controls available when crossing between phone and desktop layouts', () => {
    const { ui } = setup();
    win.document.body.insertAdjacentHTML('beforeend', '<details class="mobile-server-operations"><summary>操作</summary><div><button>检测</button></div></details>');
    const operations = win.document.querySelector('details');
    Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
    ui.syncViewport();
    expect(operations.open).toBe(true);
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    ui.syncViewport();
    expect(operations.open).toBe(false);
    operations.open = true;
    ui.syncViewport();
    expect(operations.open).toBe(true);
  });

  it('does not mistake browser chrome or a desktop text field for a phone keyboard', () => {
    let ctx = setup();
    ctx.viewport.height = 500;
    ctx.viewport.dispatchEvent(new win.Event('resize'));
    expect(ctx.root.classList.contains('mobile-keyboard-open')).toBe(false);
    win.close();
    ctx = setup({ width: 1440 });
    win.document.querySelector('textarea').focus();
    ctx.viewport.height = 400;
    ctx.viewport.dispatchEvent(new win.Event('resize'));
    expect(ctx.root.classList.contains('mobile-keyboard-open')).toBe(false);
  });

  it('keeps mobile glass, narrow-phone grids, popover safe-area offset, and focus rings coherent', () => {
    const mobileCss = readFileSync('plugins/ui/client/css/mobile.css', 'utf8');
    const styleCss = readFileSync('plugins/ui/client/css/style.css', 'utf8');
    const metricsCss = readFileSync('plugins/metrics/client/css/metrics.css', 'utf8');

    expect(mobileCss).toContain('html[data-wallpaper-active] .ms-app .mobile-header');
    expect(mobileCss).toContain('.ms-app .mobile-dock {\n    display:grid;\n    grid-template-columns:repeat(4,minmax(0,1fr));');
    expect(mobileCss).toContain('html[data-wallpaper-active] .ms-mobile-workspace-sheet');
    expect(mobileCss).toContain('.ms-mobile-tools-grid');
    expect(mobileCss).toContain('.mobile-host-pill');
    expect(mobileCss).toContain('@keyframes ms-mobile-sheet-top-in');
    expect(mobileCss).toContain('.ms-mobile-workspace-sheet.ms-mobile-sheet-top');
    expect(mobileCss).toContain('.ms-mobile-tools-back');
    expect(mobileCss).toContain('.ms-mobile-workspace-tree .tree-view-toggle.is-mobile-pill');
    expect(mobileCss).toContain('inset:var(--mobile-viewport-top,0px) 0 auto 0!important;');
    expect(mobileCss).not.toContain('.mobile-workspace-mark::after');
    expect(mobileCss).not.toContain('.ms-mobile-workspace-tools');
    expect(mobileCss).toMatch(/@media \(max-width:480px\)[\s\S]*\.ms-app \.ah-source-grid\s*\{\s*grid-template-columns:1fr;/);
    expect(mobileCss).toContain('@media (prefers-reduced-transparency:reduce)');
    expect(mobileCss).not.toContain('.ms-app .pp-wt-spark,.ms-app .pp-wt-arrow { display:none; }');
    expect(mobileCss).not.toContain('.ms-app .ah-activity-row time { display:none; }');
    expect(metricsCss).toContain('.pp-wt-row { grid-template-columns: minmax(0, 1fr) auto 20px;');
    expect(styleCss).not.toContain('top: 60px !important;');
    expect(styleCss).toContain('calc(env(safe-area-inset-top, 0px) + var(--native-titlebar-h, 0px) + var(--mobile-header-height, 48px) + 8px)');
    expect(mobileCss).toMatch(/\.modal-overlay,\s*\.ms-modal-backdrop\s*\{[\s\S]*z-index:var\(--z-mobile-dialog,14000\);[\s\S]*top:var\(--mobile-viewport-top,0px\);[\s\S]*height:var\(--mobile-viewport-height,100dvh\);/);
    expect(mobileCss).toContain('max-height:calc(var(--mobile-viewport-height,100dvh) - 24px);');
  });

  it('W3-CODEX-L7: MobileUI.prepareTerminalFocus clears inputmode=none, blurs stale textarea, and restores IME draft', () => {
    const { root, ui } = setup();
    const ta = win.document.querySelector('textarea');
    ta.classList.add('xterm-helper-textarea');
    ta.setAttribute('inputmode', 'none');
    ta.focus();
    const restoreDraftBeforeFocus = vi.fn();
    const blurSpy = vi.spyOn(ta, 'blur');

    ui.prepareTerminalFocus({ textarea: ta, _imeController: { restoreDraftBeforeFocus } });
    expect(blurSpy).toHaveBeenCalledOnce();
    expect(ta.hasAttribute('inputmode')).toBe(false);
    expect(restoreDraftBeforeFocus).toHaveBeenCalledOnce();

    // Compatibility click follow-up with blurIfStale: false preserves active focus while still clearing inputmode
    blurSpy.mockClear();
    ta.setAttribute('inputmode', 'none');
    ta.focus();
    expect(root.classList.contains('mobile-keyboard-open')).toBe(false);
    ui.prepareTerminalFocus({ textarea: ta, _imeController: { restoreDraftBeforeFocus } }, { blurIfStale: false });
    expect(blurSpy).not.toHaveBeenCalled();
    expect(ta.hasAttribute('inputmode')).toBe(false);
    expect(restoreDraftBeforeFocus).toHaveBeenCalledTimes(2);
  });

  it('W3-VIS-12: emits anymux:mobile-viewport-changed and updates --mobile-viewport-height across desktop↔mobile breakpoint transitions even at equal height', () => {
    const { root, viewport } = setup({ width: 1280, height: 844 });
    const changes = [];
    win.addEventListener('anymux:mobile-viewport-changed', (e) => changes.push(e.detail));
    expect(root.classList.contains('mobile-layout')).toBe(false);

    // Shrink horizontally across breakpoint (1280x844 -> 390x844)
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    win.dispatchEvent(new win.Event('resize'));
    expect(root.classList.contains('mobile-layout')).toBe(true);
    expect(root.style.getPropertyValue('--mobile-viewport-height')).toBe('844px');
    expect(changes.at(-1)).toMatchObject({ mobile: true, viewportHeight: 844 });

    // Resize from stale shorter desktop (e.g. 525 -> 844) updates --mobile-viewport-height cleanly
    viewport.height = 525;
    Object.defineProperty(win, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(win, 'innerHeight', { value: 525, configurable: true });
    win.dispatchEvent(new win.Event('resize'));
    expect(root.classList.contains('mobile-layout')).toBe(false);

    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    Object.defineProperty(win, 'innerHeight', { value: 844, configurable: true });
    viewport.height = 844;
    win.dispatchEvent(new win.Event('resize'));
    expect(root.classList.contains('mobile-layout')).toBe(true);
    expect(root.style.getPropertyValue('--mobile-viewport-height')).toBe('844px');
    expect(changes.at(-1)).toMatchObject({ mobile: true, viewportHeight: 844 });
  });

  it('converges .mobile-dock in index.html to 4 global keys with overflow-safe CSS grid', () => {
    const html = readFileSync('plugins/ui/client/index.html', 'utf8');
    const mobileCss = readFileSync('plugins/ui/client/css/mobile.css', 'utf8');
    const dockDom = new JSDOM(html);
    const buttons = [...dockDom.window.document.querySelectorAll('.mobile-dock > button')];
    expect(buttons.map((b) => b.dataset.route)).toEqual(['#/terminal/local', '#/ssh', '#/servers', '#/settings']);
    expect(buttons.map((b) => b.textContent.trim())).toEqual(['终端', 'SSH', '状态', '设置']);
    expect(dockDom.window.document.querySelector('.mobile-dock').hasAttribute('hidden')).toBe(false);
    dockDom.window.close();

    expect(mobileCss).toContain('grid-template-columns:repeat(4,minmax(0,1fr));');
    expect(mobileCss).toContain('overflow:hidden;');
  });
});
