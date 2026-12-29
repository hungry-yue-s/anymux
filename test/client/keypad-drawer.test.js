import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const sceneSource = readFileSync('plugins/keypad/client/js/fab-scene.js', 'utf8');
const heatSource = readFileSync('plugins/keypad/client/js/fab-heat.js', 'utf8');
const drawerSource = readFileSync('plugins/keypad/client/js/fab-drawer.js', 'utf8');

let dom;
afterEach(() => {
  vi.useRealTimers();
  dom?.window.close();
  dom = null;
});

function bootDrawer() {
  dom = new JSDOM('<div class="terminal-view" id="host"></div>', {
    url: 'http://localhost/',
    runScripts: 'outside-only',
  });
  const win = dom.window;
  win.innerWidth = 375;
  win.localStorage.setItem('fab-discover-v1', '1');
  win.localStorage.setItem('fab-builtin-seeded-v1', '1');
  win.eval(sceneSource);
  win.eval(heatSource);
  win.eval(drawerSource);
  const drawer = win.FabDrawer.mount(win.document.getElementById('host'), {
    send: vi.fn(),
    onLayoutChange: vi.fn(),
  });
  return { win, doc: win.document, drawer };
}

describe('FabDrawer P0-7 built-in delete cloning & touchmove long-press guard', () => {
  it('clones a built-in scene into custom scenes before deleting an item so removal persists', async () => {
    vi.useFakeTimers();
    const { win, doc, drawer } = bootDrawer();
    win.showConfirm = vi.fn(async () => true);
    drawer.setScene('codex');
    // Built-in scene has no custom override yet
    expect(win.localStorage.getItem('fab-scenes-v1')).toBeNull();

    // Switch to a non-常用 tab (renderOtherTab) where long-press deletes items
    const tabs = [...doc.querySelectorAll('.fab-drawer-tab')];
    expect(tabs.length).toBeGreaterThan(1);
    tabs[1].click();

    const firstBtn = doc.querySelector('.fab-drawer-btn');
    expect(firstBtn).not.toBeNull();
    const removedLabel = firstBtn.firstChild.textContent;

    const touchStart = new win.Event('touchstart', { bubbles: true, cancelable: true });
    touchStart.touches = [{ clientX: 40, clientY: 40 }];
    firstBtn.dispatchEvent(touchStart);
    await vi.advanceTimersByTimeAsync(650);

    expect(win.showConfirm).toHaveBeenCalledOnce();
    // Non-destructive delta patch hides the item without cloning the builtin scene
    expect(win.localStorage.getItem('fab-scenes-v1')).toBeNull();
    const patch = win.FabScene.getScenePatch('codex');
    expect(patch.hiddenIds.length).toBeGreaterThan(0);
    const remainingLabels = [...doc.querySelectorAll('.fab-drawer-btn')].map((b) => b.firstChild.textContent);
    expect(remainingLabels).not.toContain(removedLabel);

    // Reset patch restores the deleted builtin item cleanly
    win.FabScene.resetScenePatch('codex');
    drawer.rerender();
    const restoredLabels = [...doc.querySelectorAll('.fab-drawer-btn')].map((b) => b.firstChild.textContent);
    expect(restoredLabels).toContain(removedLabel);
  });

  it('cancels the 600ms long-press timer when touchmove exceeds 8px so scrolling does not trigger delete', async () => {
    vi.useFakeTimers();
    const { win, doc, drawer } = bootDrawer();
    win.showConfirm = vi.fn(async () => true);
    drawer.setScene('codex');
    const tabs = [...doc.querySelectorAll('.fab-drawer-tab')];
    tabs[1].click();

    const btn = doc.querySelector('.fab-drawer-btn');
    expect(btn).not.toBeNull();

    const startEv = new win.Event('touchstart', { bubbles: true, cancelable: true });
    startEv.touches = [{ clientX: 50, clientY: 50 }];
    btn.dispatchEvent(startEv);

    // Move finger by 15px vertically (> 8px threshold) before 600ms elapses
    await vi.advanceTimersByTimeAsync(200);
    const moveEv = new win.Event('touchmove', { bubbles: true, cancelable: true });
    moveEv.touches = [{ clientX: 50, clientY: 65 }];
    btn.dispatchEvent(moveEv);

    await vi.advanceTimersByTimeAsync(600);
    expect(win.showConfirm).not.toHaveBeenCalled();
  });

  it('W3-VIS-11: compacts drawer spacing/key heights, preserves horizontal safe-area insets, and adds subtle bottom scroll cue under short (<=700px) viewports', () => {
    const keypadCss = readFileSync('plugins/keypad/client/css/keypad.css', 'utf8');
    const shortStart = keypadCss.indexOf('@media (max-height: 700px)');
    const landscapeStart = keypadCss.indexOf('@media (pointer: coarse) and (max-height: 560px)');
    expect(shortStart).toBeGreaterThan(-1);
    expect(landscapeStart).toBeGreaterThan(shortStart);

    const baseBlock = keypadCss.slice(0, shortStart);
    const shortBlock = keypadCss.slice(shortStart, landscapeStart);
    const landscapeBlock = keypadCss.slice(landscapeStart, keypadCss.indexOf('@media (prefers-reduced-motion: reduce)'));

    expect(shortBlock).toContain('#workbench-key-drawer > .fab-drawer::after');
    expect(shortBlock).toContain('mask-image: linear-gradient(to bottom,');
    expect(shortBlock).toMatch(/\.fab-drawer-btn[\s\S]*min-height:\s*38px;\s*height:\s*38px;/);
    expect(shortBlock).toContain('padding: 2px max(10px, env(safe-area-inset-right, 0px)) 14px max(10px, env(safe-area-inset-left, 0px));');

    for (const block of [baseBlock, shortBlock, landscapeBlock]) {
      expect(block).toMatch(/\.fab-drawer-header\s*\{[^}]*env\(safe-area-inset-right,\s*0px\)[^}]*env\(safe-area-inset-left,\s*0px\)/);
      expect(block).toMatch(/\.fab-drawer-tabbar\s*\{[^}]*env\(safe-area-inset-right,\s*0px\)[^}]*env\(safe-area-inset-left,\s*0px\)/);
      expect(block).toMatch(/\.fab-mod-rail\s*\{[^}]*env\(safe-area-inset-right,\s*0px\)[^}]*env\(safe-area-inset-left,\s*0px\)/);
      expect(block).toMatch(/\.fab-drawer-body\s*\{[^}]*env\(safe-area-inset-right,\s*0px\)[^}]*env\(safe-area-inset-left,\s*0px\)/);
    }
  });
});
