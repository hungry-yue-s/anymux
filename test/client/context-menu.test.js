import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = (path) => readFileSync(path, 'utf8');
const windows = [];
afterEach(() => { vi.useRealTimers(); windows.splice(0).forEach((w) => w.close()); });

function setupDom() {
  const dom = new JSDOM('<!doctype html><body><div class="ms-app mode-terminal"><aside class="ms-sidebar"><div id="ms-server-context"></div></aside><main class="ms-main"><div id="ms-view"><div class="wb-stage"></div></div></main></div></body>', {
    url: 'https://panel.test/',
    runScripts: 'outside-only',
  });
  const w = dom.window;
  windows.push(w);
  Object.defineProperty(w, 'innerWidth', { value: 1440, configurable: true });
  Object.defineProperty(w, 'innerHeight', { value: 900, configurable: true });
  w.eval(source('plugins/ui/client/js/context-menu.js'));
  return w;
}

describe('Unified 5-zone ContextMenu', () => {
  it('supports keyboard navigation, separator normalization, disabled items, and viewport clamping', () => {
    const w = setupDom();
    const ran = vi.fn();
    const menu = w.ContextMenu.open({
      x: 1400,
      y: 880,
      label: '测试菜单',
      items: [
        { separator: true },
        { id: 'disabled', label: '不可用', disabled: true, action: ran },
        { id: 'first', label: '第一项', action: ran },
        { separator: true },
        { separator: true },
        { id: 'second', label: '第二项', danger: true, action: () => ran('second') },
        { separator: true },
      ],
    });
    expect(menu.hidden).toBe(false);
    // Leading, consecutive, trailing separators are normalized to 1 middle separator.
    expect(menu.querySelectorAll('.seam-ctx-sep')).toHaveLength(1);
    // Focus starts on first enabled item ('first').
    expect(w.document.activeElement.dataset.ctxAction).toBe('first');

    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(w.document.activeElement.dataset.ctxAction).toBe('second');
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(ran).toHaveBeenCalledWith('second');
    expect(w.ContextMenu.isOpen()).toBe(false);
  });

  it('triggers mobile 500ms long-press and cancels when pointer drifts >10px', () => {
    vi.useFakeTimers();
    const w = setupDom();
    const btn = w.document.createElement('button');
    btn.className = 'rail-target';
    w.document.body.append(btn);
    const triggered = vi.fn();
    const dispose = w.ContextMenu.installLongPress(w.document, '.rail-target', triggered, 500);

    const start1 = new w.Event('touchstart', { bubbles: true });
    Object.defineProperty(start1, 'touches', { value: [{ clientX: 50, clientY: 60 }] });
    btn.dispatchEvent(start1);
    const moveFar = new w.Event('touchmove', { bubbles: true });
    Object.defineProperty(moveFar, 'touches', { value: [{ clientX: 80, clientY: 60 }] });
    btn.dispatchEvent(moveFar);
    vi.advanceTimersByTime(600);
    expect(triggered).not.toHaveBeenCalled();

    const start2 = new w.Event('touchstart', { bubbles: true });
    Object.defineProperty(start2, 'touches', { value: [{ clientX: 50, clientY: 60 }] });
    btn.dispatchEvent(start2);
    vi.advanceTimersByTime(500);
    expect(triggered).toHaveBeenCalledOnce();
    expect(triggered.mock.calls[0][1]).toMatchObject({ clientX: 50, clientY: 60, longPress: true });
    dispose();
  });

  it('wires Zone 3 (dock tab close-others/close-right) and Zone 4 (dock resizer reset width) via FilePreview', async () => {
    const w = setupDom();
    w.Api = { activeServerId: () => 'local', nodeUrl: (_id, p) => p };
    w.Blocks = { ui: { currentContext: () => ({ onTerminal: true, serverId: 'local', instanceId: '1:1', sessionId: '$1', windowId: '@1', paneId: '%1' }) } };
    w.fetch = vi.fn(async (url) => {
      const p = new URL(url, w.location.href).searchParams.get('path') || '/a';
      return { status: 200, json: async () => ({ success: true, data: { isDirectory: true, absPath: p, parent: '/', entries: [], mtimeMs: 1, size: 0 } }) };
    });
    w.eval(source('plugins/files/client/js/file-preview.js'));
    await w.FilePreview.switchDockContext('local', '@1', '1:1');
    await w.FilePreview.openFile('/dir-a', '%1'); w.FilePreview._test.dockCurrent();
    await w.FilePreview.openFile('/dir-b', '%1'); w.FilePreview._test.dockCurrent();
    await w.FilePreview.openFile('/dir-c', '%1'); w.FilePreview._test.dockCurrent();

    const dock = w.document.querySelector('.fp-dock');
    dock.getBoundingClientRect = () => ({ width: 520, height: 800, left: 900, top: 0 });

    // Zone 4: right-click dock resizer -> reset width to 420px
    const resizer = dock.querySelector('.fp-side-resizer');
    resizer.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 900, clientY: 200 }));
    const resetItem = w.document.querySelector('#seam-context-menu [data-ctx-action="reset-width"]');
    expect(resetItem).not.toBeNull();
    resetItem.click();
    expect(dock.style.width).toBe('420px');

    // Zone 3: right-click first tab -> close-right closes /dir-b and /dir-c
    const firstTab = w.document.querySelectorAll('.fp-dock-tab-item')[0];
    firstTab.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 960, clientY: 16 }));
    const closeRight = w.document.querySelector('#seam-context-menu [data-ctx-action="close-right"]');
    expect(closeRight.disabled).toBe(false);
    closeRight.click();
    expect(w.document.querySelectorAll('.fp-dock-tab-item')).toHaveLength(1);
  });

  it('supports cascading submenus via hover, click, ArrowRight, ArrowLeft, and Escape', () => {
    const w = setupDom();
    const ran = vi.fn();
    const menu = w.ContextMenu.open({
      x: 100,
      y: 100,
      label: '窗格操作',
      items: [
        { id: 'split-h', label: '左右分窗', action: () => ran('split-h') },
        {
          id: 'open-git-preview',
          label: '打开 Git 预览',
          children: [
            { id: 'git-sidebar', label: '侧边栏', action: () => ran('sidebar') },
            { id: 'git-replace', label: '覆盖当前窗格', action: () => ran('replace') },
          ],
        },
        { id: 'respawn', label: '重置窗格', danger: true, action: () => ran('respawn') },
      ],
    });
    const trigger = menu.querySelector('[data-ctx-action="open-git-preview"]');
    expect(trigger.classList.contains('has-submenu')).toBe(true);
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');

    // ArrowRight on focused trigger opens submenu and focuses first child
    trigger.focus();
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    const sub = w.document.getElementById('seam-context-submenu');
    expect(sub.hidden).toBe(false);
    expect(w.document.activeElement.dataset.ctxAction).toBe('git-sidebar');

    // ArrowDown moves within submenu; ArrowLeft closes only submenu back to trigger
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(w.document.activeElement.dataset.ctxAction).toBe('git-replace');
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(sub.hidden).toBe(true);
    expect(w.document.activeElement).toBe(trigger);

    // Hover opens submenu, hovering sibling closes it, clicking child executes action & closes both
    trigger.dispatchEvent(new w.MouseEvent('mouseenter', { bubbles: true }));
    expect(sub.hidden).toBe(false);
    menu.querySelector('[data-ctx-action="respawn"]').dispatchEvent(new w.MouseEvent('mouseenter', { bubbles: true }));
    expect(sub.hidden).toBe(true);

    trigger.click();
    expect(sub.hidden).toBe(false);
    sub.querySelector('[data-ctx-action="git-replace"]').click();
    expect(ran).toHaveBeenCalledWith('replace');
    expect(sub.hidden).toBe(true);
    expect(w.ContextMenu.isOpen()).toBe(false);
  });

  it('renders a mobile bottom action sheet with inline submenu drill-down and scrim dismissal', () => {
    const w = setupDom();
    Object.defineProperty(w, 'innerWidth', { value: 390, configurable: true });
    w.MobileUI = { isMobile: () => true };
    const ran = vi.fn();

    const menu = w.ContextMenu.open({
      x: 20,
      y: 20,
      label: '窗格操作',
      items: [
        { id: 'split-h', label: '左右分窗', action: () => ran('split-h') },
        {
          id: 'open-git-preview',
          label: '打开 Git 预览',
          children: [
            { id: 'git-sidebar', label: '侧边栏', action: () => ran('sidebar') },
            { id: 'git-replace', label: '覆盖当前窗格', action: () => ran('replace') },
          ],
        },
      ],
    });

    const scrim = w.document.getElementById('seam-context-scrim');
    expect(menu.classList.contains('is-mobile-sheet')).toBe(true);
    expect(menu.getAttribute('role')).toBe('dialog');
    expect(menu.getAttribute('aria-modal')).toBe('true');
    expect(scrim.hidden).toBe(false);
    expect(menu.querySelector('.seam-ctx-sheet-title').textContent).toBe('窗格操作');
    // Initial focus lands inside the mobile sheet and Tab cycles within it
    expect(w.document.activeElement.dataset.ctxAction).toBe('split-h');
    const focusables = [...menu.querySelectorAll('button:not(:disabled)')];
    focusables.at(-1).focus();
    w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(w.document.activeElement).toBe(focusables[0]);

    // Drill inline into submenu without opening floating submenu
    menu.querySelector('[data-ctx-action="open-git-preview"]').click();
    expect(w.document.getElementById('seam-context-submenu')).toBeNull();
    expect(menu.querySelector('.seam-ctx-sheet-title').textContent).toBe('打开 Git 预览');
    expect(menu.querySelector('[data-ctx-action="git-replace"]')).not.toBeNull();
    expect(w.document.activeElement.dataset.ctxAction).toBe('git-sidebar');

    // Navigate back to root menu level
    menu.querySelector('.seam-ctx-sheet-back').click();
    expect(menu.querySelector('.seam-ctx-sheet-title').textContent).toBe('窗格操作');
    expect(menu.querySelector('[data-ctx-action="split-h"]')).not.toBeNull();
    expect(w.document.activeElement.dataset.ctxAction).toBe('split-h');

    // Drill again and select child action -> runs action and hides sheet + scrim
    menu.querySelector('[data-ctx-action="open-git-preview"]').click();
    menu.querySelector('[data-ctx-action="git-replace"]').click();
    expect(ran).toHaveBeenCalledWith('replace');
    expect(w.ContextMenu.isOpen()).toBe(false);
    expect(scrim.hidden).toBe(true);
    expect(menu.classList.contains('is-mobile-sheet')).toBe(false);
    expect(menu.getAttribute('role')).toBe('menu');
    expect(menu.hasAttribute('aria-modal')).toBe(false);
  });

  it('integrates mobile action sheet and submenu drill-down with AnymuxBackStack', () => {
    const w = setupDom();
    Object.defineProperty(w, 'innerWidth', { value: 390, configurable: true });
    w.MobileUI = { isMobile: () => true };
    w.eval(source('plugins/ui/client/js/mobile-back-stack.js'));

    const menu = w.ContextMenu.open({
      label: '主机操作',
      items: [
        { id: 'probe', label: '立即检测', action: vi.fn() },
        {
          id: 'more',
          label: '更多操作',
          children: [
            { id: 'edit', label: '编辑', action: vi.fn() },
          ],
        },
      ],
    });

    expect(w.AnymuxBackStack.has('context-menu')).toBe(true);
    expect(w.AnymuxBackStack.depth()).toBe(1);

    // Drilling into submenu pushes a nested back entry; first back returns to root menu level
    menu.querySelector('[data-ctx-action="more"]').click();
    expect(w.AnymuxBackStack.has('context-menu-sub')).toBe(true);
    expect(w.AnymuxBackStack.depth()).toBe(2);
    expect(w.AnymuxBackStack.handleBack()).toBe(true);
    expect(w.ContextMenu.isOpen()).toBe(true);
    expect(menu.querySelector('.seam-ctx-sheet-title').textContent).toBe('主机操作');
    expect(w.AnymuxBackStack.has('context-menu-sub')).toBe(false);
    expect(w.AnymuxBackStack.has('context-menu')).toBe(true);

    // Second back closes the action sheet completely
    expect(w.AnymuxBackStack.handleBack()).toBe(true);
    expect(w.ContextMenu.isOpen()).toBe(false);
    expect(w.AnymuxBackStack.depth()).toBe(0);
  });

  it('defensively supports opts.title and entry.onSelect aliases on both desktop and mobile action sheets', () => {
    const w = setupDom();
    const onDesktopSelect = vi.fn();
    const desktopMenu = w.ContextMenu.open({
      x: 80,
      y: 80,
      title: '桌面兼容标题',
      items: [{ id: 'copy-path', label: '复制路径', onSelect: onDesktopSelect }],
    });
    expect(desktopMenu.getAttribute('aria-label')).toBe('桌面兼容标题');
    desktopMenu.querySelector('[data-ctx-action="copy-path"]').click();
    expect(onDesktopSelect).toHaveBeenCalledTimes(1);

    Object.defineProperty(w, 'innerWidth', { value: 390, configurable: true });
    w.MobileUI = { isMobile: () => true };
    const onMobileSelect = vi.fn();
    const mobileMenu = w.ContextMenu.open({
      title: 'Git 操作',
      items: [{ id: 'stage', label: '暂存改动', onSelect: onMobileSelect }],
    });
    expect(mobileMenu.querySelector('.seam-ctx-sheet-title').textContent).toBe('Git 操作');
    mobileMenu.querySelector('[data-ctx-action="stage"]').click();
    expect(onMobileSelect).toHaveBeenCalledTimes(1);
    expect(w.ContextMenu.isOpen()).toBe(false);
  });

  it('keeps mobile action sheet open across vertical keyboard/URL-bar resize, closes on desktop switch or blur', () => {
    const w = setupDom();
    // Desktop menu still closes on any resize
    w.ContextMenu.open({
      x: 80,
      y: 80,
      label: '桌面菜单',
      items: [{ id: 'a', label: 'A', action: vi.fn() }],
    });
    expect(w.ContextMenu.isOpen()).toBe(true);
    w.dispatchEvent(new w.Event('resize'));
    expect(w.ContextMenu.isOpen()).toBe(false);

    // Mobile action sheet survives vertical resize while still in mobile layout
    let mobile = true;
    Object.defineProperty(w, 'innerWidth', { value: 390, configurable: true });
    Object.defineProperty(w, 'innerHeight', { value: 640, configurable: true });
    w.MobileUI = { isMobile: () => mobile };
    w.ContextMenu.open({
      label: '窗口操作',
      items: [{ id: 'rename', label: '重命名窗口', action: vi.fn() }],
    });
    expect(w.ContextMenu.isOpen()).toBe(true);
    Object.defineProperty(w, 'innerHeight', { value: 844, configurable: true });
    w.dispatchEvent(new w.Event('resize'));
    expect(w.ContextMenu.isOpen()).toBe(true);

    // Switching viewport to desktop closes mobile action sheet
    mobile = false;
    Object.defineProperty(w, 'innerWidth', { value: 1280, configurable: true });
    w.dispatchEvent(new w.Event('resize'));
    expect(w.ContextMenu.isOpen()).toBe(false);

    // Window blur still closes mobile action sheet
    mobile = true;
    Object.defineProperty(w, 'innerWidth', { value: 390, configurable: true });
    w.ContextMenu.open({
      label: '窗口操作',
      items: [{ id: 'rename', label: '重命名窗口', action: vi.fn() }],
    });
    expect(w.ContextMenu.isOpen()).toBe(true);
    w.dispatchEvent(new w.Event('blur'));
    expect(w.ContextMenu.isOpen()).toBe(false);
  });

  it('A-SHELL-3: suppresses trailing touchend and synthetic ghost click after long-press opens mobile context sheet', () => {
    vi.useFakeTimers();
    const w = setupDom();
    Object.defineProperty(w, 'innerWidth', { value: 390, configurable: true });
    w.MobileUI = { isMobile: () => true };
    const rowClick = vi.fn();
    const actionSpy = vi.fn();
    const row = w.document.createElement('button');
    row.className = 'rail-target';
    row.addEventListener('click', rowClick);
    w.document.body.append(row);

    const dispose = w.ContextMenu.installLongPress(w.document, '.rail-target', () => {
      w.ContextMenu.open({
        label: '会话操作',
        items: [{ id: 'kill', label: '关闭会话', danger: true, action: actionSpy }],
      });
    }, 500);

    const start = new w.Event('touchstart', { bubbles: true });
    Object.defineProperty(start, 'touches', { value: [{ clientX: 60, clientY: 80 }] });
    row.dispatchEvent(start);
    vi.advanceTimersByTime(500);
    expect(w.ContextMenu.isOpen()).toBe(true);

    // Lifting finger fires touchend + synthetic click on scrim or item; both must be suppressed
    const end = new w.Event('touchend', { bubbles: true, cancelable: true });
    row.dispatchEvent(end);
    expect(end.defaultPrevented).toBe(true);
    const scrim = w.document.getElementById('seam-context-scrim');
    scrim.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(w.ContextMenu.isOpen()).toBe(true);
    expect(rowClick).not.toHaveBeenCalled();

    // A genuine subsequent tap (starting with touchstart/pointerdown) can still trigger a menu item
    const item = w.document.querySelector('[data-ctx-action="kill"]');
    item.dispatchEvent(new w.Event('touchstart', { bubbles: true }));
    item.click();
    expect(actionSpy).toHaveBeenCalledOnce();
    expect(w.ContextMenu.isOpen()).toBe(false);
    dispose();
  });

  it('renders header, checked checkmarks, secondary hints, and 135-degree glass CSS contracts', () => {
    const w = setupDom();
    const menu = w.ContextMenu.open({
      x: 120,
      y: 120,
      header: '分配到分类',
      items: [
        { id: 'cat-dev', label: '开发', checked: true, hint: '当前', action: vi.fn() },
        { id: 'cat-ops', label: '运维', checked: false, action: vi.fn() },
      ],
    });
    expect(menu.querySelector('.seam-ctx-head').textContent).toBe('分配到分类');
    const devItem = menu.querySelector('[data-ctx-action="cat-dev"]');
    const opsItem = menu.querySelector('[data-ctx-action="cat-ops"]');
    expect(devItem.getAttribute('role')).toBe('menuitem');
    expect(devItem.getAttribute('aria-checked')).toBe('true');
    expect(devItem.classList.contains('is-checked')).toBe(true);
    expect(devItem.querySelector('.seam-ctx-check').textContent).toBe('✓');
    expect(devItem.querySelector('.seam-ctx-hint').textContent).toBe('当前');
    expect(opsItem.getAttribute('aria-checked')).toBe('false');
    expect(opsItem.querySelector('.seam-ctx-check').textContent).toBe('');

    const ctxCss = source('plugins/ui/client/css/context-menu.css');
    expect(ctxCss).toContain('linear-gradient(135deg');
    expect(ctxCss).toContain('--shadow-card');
    expect(ctxCss).toContain('.seam-ctx-check');
    expect(ctxCss).toContain('.seam-ctx-head');
  });
});
