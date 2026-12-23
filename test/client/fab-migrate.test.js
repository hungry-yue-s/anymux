import { describe, it, expect, beforeEach } from 'vitest';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('', { url: 'http://localhost/' });
globalThis.window = dom.window;
globalThis.localStorage = dom.window.localStorage;

await import('../../plugins/keypad/client/js/fab-scene.js');
await import('../../plugins/keypad/client/js/fab-heat.js');
await import('../../plugins/keypad/client/js/fab-migrate.js');

describe('FabMigrate', () => {
  beforeEach(() => {
    localStorage.clear();
    if (window.FabHeat._resetCache) window.FabHeat._resetCache();
  });

  it('migrates drawer-quick-keys into terminal scene common items', () => {
    localStorage.setItem('drawer-quick-keys', JSON.stringify([
      { label: 'll', send: 'ls -la\r' },
      { label: 'gs', send: 'git status\r' },
    ]));
    window.FabMigrate.runOnce();
    const scenes = window.FabScene.loadScenes();
    const term = scenes.find(s => s.id === 'terminal');
    const items = term.defaultItems.common || [];
    expect(items.some(it => it.label === 'll')).toBe(true);
    expect(localStorage.getItem('drawer-quick-keys')).toBeNull();
  });

  it('migrates drawer-commands into claude scene slash items and drawer-templates into templates', () => {
    localStorage.setItem('drawer-commands', JSON.stringify([
      { label: '/review', send: '/review\r' },
    ]));
    localStorage.setItem('drawer-templates', JSON.stringify([
      { label: '检查边界条件', send: '检查边界条件\r' },
    ]));
    window.FabMigrate.runOnce();
    const scenes = window.FabScene.loadScenes();
    const claude = scenes.find(s => s.id === 'claude');
    expect((claude.defaultItems.slash || []).some(it => it.label === '/review')).toBe(true);
    expect((claude.defaultItems.templates || []).some(it => it.label === '检查边界条件')).toBe(true);
    expect(claude.defaultItems.tpl).toBeUndefined();
  });

  it('repairs stranded tpl and cmd buckets even when fab-migrated-v1 is already set', () => {
    const claude = window.FabScene.getBuiltinScenes().find(s => s.id === 'claude');
    claude.builtin = false;
    claude.defaultItems.tpl = [{ id: 'mig-tpl-1', label: '遗留模板', send: '遗留模板\r' }];
    claude.defaultItems.cmd = [{ id: 'mig-cmd-1', label: '/legacy', send: '/legacy\r' }];
    localStorage.setItem('fab-scenes-v1', JSON.stringify([claude]));
    localStorage.setItem('fab-migrated-v1', '1');

    expect(window.FabMigrate.runOnce()).toBe(false);
    const updated = window.FabScene.loadScenes().find(s => s.id === 'claude');
    expect(updated.defaultItems.templates.some(it => it.id === 'mig-tpl-1')).toBe(true);
    expect(updated.defaultItems.slash.some(it => it.id === 'mig-cmd-1')).toBe(true);
    expect(updated.defaultItems.tpl).toBeUndefined();
    expect(updated.defaultItems.cmd).toBeUndefined();
  });

  it('runs only once (idempotent)', () => {
    localStorage.setItem('drawer-quick-keys', JSON.stringify([{ label: 'first', send: 'first\r' }]));
    window.FabMigrate.runOnce();
    // Set new data — should NOT be migrated
    localStorage.setItem('drawer-quick-keys', JSON.stringify([{ label: 'second', send: 'second\r' }]));
    window.FabMigrate.runOnce();
    const scenes = window.FabScene.loadScenes();
    const term = scenes.find(s => s.id === 'terminal');
    const items = term.defaultItems.common || [];
    expect(items.some(it => it.label === 'second')).toBe(false);
  });

  it('returns false when already migrated', () => {
    expect(window.FabMigrate.runOnce()).toBe(true); // first run
    expect(window.FabMigrate.runOnce()).toBe(false); // already done
  });
});
