import { describe, it, expect, beforeEach } from 'vitest';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('', { url: 'http://localhost/' });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.localStorage = dom.window.localStorage;

await import('../../plugins/keypad/client/js/fab-scene.js');
const scene = window.FabScene;

describe('fab-scene builtin scenes', () => {
  beforeEach(() => localStorage.clear());

  it('exports 12 builtin scenes', () => {
    const scenes = scene.getBuiltinScenes();
    expect(scenes.map(s => s.id)).toEqual([
      'terminal', 'claude', 'codex', 'antigravity', 'gemini', 'opencode',
      'agent', 'tmux', 'vim', 'lazygit', 'monitor', 'repl',
    ]);
  });

  it('each scene has required fields and valid declarative items', () => {
    for (const s of scene.getBuiltinScenes()) {
      expect(s.id).toBeTruthy();
      expect(s.name).toBeTruthy();
      expect(s.icon).toBeTruthy();
      expect(Array.isArray(s.detect)).toBe(true);
      expect(Array.isArray(s.fixtures)).toBe(true);
      expect(Array.isArray(s.tabs)).toBe(true);
      expect(s.tabs[0].key).toBe('common');
    }
  });

  it('removes author-specific Claude skills and preserves clean built-in slash commands and tmux-safe bg', () => {
    const claude = scene.getBuiltinScenes().find(s => s.id === 'claude');
    const serialized = JSON.stringify(claude);
    expect(serialized).not.toContain('/pua');
    expect(serialized).not.toContain('/arm-cloud-ctl');

    const slashLabels = claude.defaultItems.slash.map(it => it.label);
    expect(slashLabels).toEqual(expect.arrayContaining([
      '/help', '/clear', '/compact', '/model', '/status', '/cost',
      '/permissions', '/memory', '/config', '/vim', '/doctor', '/fast',
    ]));

    const shiftTab = claude.fixtures.find(f => f.id === 'shift-tab');
    expect(shiftTab.popup.writes).toEqual(['\x02', '\x02']);

    const ctrlO = claude.fixtures.find(f => f.id === 'ctrl-o');
    expect(ctrlO.popup.writes).toEqual(['\x1b', '\x1b']);

    const ctrlJ = claude.fixtures.find(f => f.id === 'ctrl-j');
    expect(ctrlJ.popup.send).toBe('\x1b[13;2u');
    expect(ctrlJ.popup.modeAware).toBe(true);
  });

  it('preserves Codex exact labels without Shift+→ and exposes verified flick-up popups', () => {
    const codex = scene.getBuiltinScenes().find(s => s.id === 'codex');
    expect(JSON.stringify(codex)).not.toContain('Shift+→');
    expect(codex.fixtures.map(f => f.label).filter(Boolean)).toEqual([
      'Tab 排队', 'C-r 历史', 'C-o 复制', 'C-g 编辑', 'Shift+←',
    ]);
    expect(codex.fixtures.find(f => f.id === 'tab').popup.send).toBe('\x1b[Z');
    expect(codex.defaultItems.slash.map(s => s.label)).toEqual(expect.arrayContaining([
      '/model', '/compact', '/plan', '/diff', '/status', '/approvals', '/new',
    ]));
    expect(codex.defaultItems.templates.some(t => t.label === '运行相关测试并修复失败项')).toBe(true);
  });

  it('covers Gemini, OpenCode, tmux, Vim, Lazygit, Monitor (F1-F10 gaps), and REPL escape sequences', () => {
    const map = new Map(scene.getBuiltinScenes().map(s => [s.id, s]));

    expect(map.get('gemini').defaultItems.keys.some(k => k.send === '\x19')).toBe(true);
    expect(map.get('gemini').defaultItems.keys.some(k => k.send === '\\\r')).toBe(true);

    expect(map.get('opencode').defaultItems.keys.some(k => k.send === '\x18n')).toBe(true);
    expect(map.get('opencode').defaultItems.keys.some(k => k.send === '\x1b[13;3u' && k.modeAware)).toBe(true);

    const agy = map.get('antigravity');
    expect(agy.detect).toEqual(['agy', 'antigravity', 'antigravity-cli']);
    expect(agy.defaultItems.keys.some(k => k.send === '\x1bs')).toBe(true);
    expect(agy.defaultItems.keys.some(k => k.send === '\x0b')).toBe(true);
    expect(agy.defaultItems.slash.some(s => s.label === '/swarm' && s.send === '/swarm ')).toBe(true);
    expect(agy.defaultItems.slash.some(s => s.label === '/usage' && s.send === '/usage\r')).toBe(true);
    expect(map.get('agent').defaultItems.keys.some(k => k.send === '\x1b[Z')).toBe(true);

    expect(map.get('tmux').defaultItems.keys.some(k => k.send === '\x02[')).toBe(true);
    expect(map.get('tmux').defaultItems.keys.some(k => k.send === '\x1b[5~')).toBe(true);

    expect(map.get('vim').fixtures.some(f => f.color === 'red' && f.size === 'wide')).toBe(true);

    expect(map.get('lazygit').defaultItems.commands.some(c => c.label === 'git status')).toBe(true);

    const monitorFkeys = map.get('monitor').defaultItems.fkeys.map(k => k.send);
    expect(monitorFkeys).toEqual([
      '\x1bOP', '\x1bOQ', '\x1bOR', '\x1bOS',
      '\x1b[15~', '\x1b[17~', '\x1b[18~', '\x1b[19~', '\x1b[20~', '\x1b[21~',
    ]);
    expect(map.get('monitor').defaultItems.keys.some(k => k.send === '\x00')).toBe(true);
    expect(map.get('monitor').defaultItems.keys.some(k => k.send === '\x1f')).toBe(true);

    expect(map.get('repl').defaultItems.commands.some(c => c.send === 'exit()\r')).toBe(true);
    expect(map.get('repl').defaultItems.commands.some(c => c.send === '\\q\r')).toBe(true);
  });
});

describe('fab-scene matching', () => {
  beforeEach(() => localStorage.clear());

  it('matches claude command and rejects vi substring false positives', () => {
    const scenes = scene.loadScenes();
    expect(scene.matchScene('claude', scenes)).toBe('claude');
    expect(scene.matchScene('uvicorn', scenes)).toBe('terminal');
    expect(scene.matchScene('vite', scenes)).toBe('terminal');
    expect(scene.matchScene('nvidia-smi', scenes)).toBe('terminal');
    expect(scene.matchScene('view README.md', scenes)).toBe('terminal');
    expect(scene.matchScene('virtualenv .venv', scenes)).toBe('terminal');
    expect(scene.matchScene('vi /etc/hosts', scenes)).toBe('vim');
    expect(scene.matchScene('python3.12', scenes)).toBe('repl');
  });

  it('recognizes Codex, wrapper targets, login shells, and preserves user overrides', () => {
    expect(scene.matchScene('codex', scene.loadScenes())).toBe('codex');
    expect(scene.matchScene('/usr/local/bin/codex --resume', scene.loadScenes())).toBe('codex');
    expect(scene.matchScene('npx @openai/codex', scene.loadScenes())).toBe('codex');
    expect(scene.matchScene('-zsh', scene.loadScenes())).toBe('terminal');
    scene.addScene({ id: 'custom-codex', name: 'My Codex', detect: ['codex'] });
    expect(scene.matchScene('codex', scene.loadScenes())).toBe('custom-codex');
  });

  it('matches nvim to vim scene and claude-code to claude scene', () => {
    const scenes = scene.loadScenes();
    expect(scene.matchScene('nvim', scenes)).toBe('vim');
    expect(scene.matchScene('claude-code', scenes)).toBe('claude');
  });

  it('falls back to terminal for unknown command', () => {
    const scenes = scene.loadScenes();
    expect(scene.matchScene('bash', scenes)).toBe('terminal');
    expect(scene.matchScene('zsh', scenes)).toBe('terminal');
    expect(scene.matchScene('', scenes)).toBe('terminal');
  });

  it('prefers newer custom scenes over builtin on conflict', () => {
    const scenes = scene.loadScenes();
    scene.addScene({
      id: 'git-custom', name: 'Git', icon: '🔧',
      detect: ['lazygit'],
      fixtures: [], tabs: [{ key: 'common', name: '常用' }], defaultItems: { common: [] },
    });
    const updated = scene.loadScenes();
    expect(scene.matchScene('lazygit', updated)).toBe('git-custom');
  });
});

describe('fab-scene multi-signal resolveScene & pinning', () => {
  beforeEach(() => {
    localStorage.clear();
    scene.setPinnedScene('box:%1', null);
  });

  it('follows strict priority: pinned > agentInfo > paneInMode > command > wrapper+title > alt-screen > fallback', () => {
    // 1. Pinned wins over everything
    scene.setPinnedScene('box:%1', 'lazygit');
    expect(scene.resolveScene({
      paneKey: 'box:%1',
      agentInfo: { agentType: 'claude' },
      paneInMode: true,
      command: 'nvim',
    })).toEqual({ sceneId: 'lazygit', source: 'pinned', pinned: true });

    scene.setPinnedScene('box:%1', null);
    expect(scene.getPinnedScene('box:%1')).toBeNull();

    // 2. AgentInfo covers 40+ Anymux agents and tool appKinds (antigravity -> dedicated scene, generic CLIs -> agent)
    expect(scene.resolveScene({ agentInfo: { agentType: 'claude-agent-teams' }, command: 'node' }))
      .toEqual({ sceneId: 'claude', source: 'agent', pinned: false });
    expect(scene.resolveScene({ agentInfo: { agentType: 'antigravity' }, command: 'agy' }))
      .toEqual({ sceneId: 'antigravity', source: 'agent', pinned: false });
    expect(scene.resolveScene({ command: 'agy' }))
      .toEqual({ sceneId: 'antigravity', source: 'command', pinned: false });
    expect(scene.resolveScene({ command: 'node', title: 'Antigravity · dev' }))
      .toEqual({ sceneId: 'antigravity', source: 'title', pinned: false });
    expect(scene.resolveScene({ agentInfo: { agentType: 'dsh' }, command: 'node' }))
      .toEqual({ sceneId: 'agent', source: 'agent', pinned: false });
    expect(scene.resolveScene({ agentInfo: { agentType: 'qoder' }, command: 'qodercli' }))
      .toEqual({ sceneId: 'agent', source: 'agent', pinned: false });
    expect(scene.resolveScene({ agentInfo: { agentType: 'opencode' }, command: 'opencode' }))
      .toEqual({ sceneId: 'opencode', source: 'agent', pinned: false });
    expect(scene.resolveScene({ agentInfo: { agentType: '', appKind: 'editor' }, command: 'hx' }))
      .toEqual({ sceneId: 'vim', source: 'agent', pinned: false });

    // 3. tmux copy-mode beats command
    expect(scene.resolveScene({ paneInMode: true, command: 'claude' }))
      .toEqual({ sceneId: 'tmux', source: 'tmux-mode', pinned: false });

    // 4. Non-wrapper command beats title
    expect(scene.resolveScene({ command: 'vim', title: 'Claude Code Notes' }))
      .toEqual({ sceneId: 'vim', source: 'command', pinned: false });

    // 5. Runtime wrapper inspects title before falling back to repl, without misreading CWD paths
    expect(scene.resolveScene({ command: 'node', title: '✳ Claude Code' }))
      .toEqual({ sceneId: 'claude', source: 'title', pinned: false });
    expect(scene.resolveScene({ command: 'python3', title: 'aider' }))
      .toEqual({ sceneId: 'agent', source: 'title', pinned: false });
    expect(scene.resolveScene({ command: 'node', title: 'opencode' }))
      .toEqual({ sceneId: 'opencode', source: 'title', pinned: false });
    expect(scene.resolveScene({ command: 'zsh', title: 'dev@box:~/projects/vim-config' }))
      .toEqual({ sceneId: 'terminal', source: 'fallback', pinned: false });
    expect(scene.resolveScene({ command: 'bash', title: '~/claude-notes' }))
      .toEqual({ sceneId: 'terminal', source: 'fallback', pinned: false });
    expect(scene.resolveScene({ command: 'node', title: 'node' }))
      .toEqual({ sceneId: 'repl', source: 'command', pinned: false });

    // 6. Alternate screen falls back to monitor
    expect(scene.resolveScene({ command: 'zsh', isAlternateScreen: true }))
      .toEqual({ sceneId: 'monitor', source: 'alt-screen', pinned: false });

    // 7. Plain shell falls back to terminal
    expect(scene.resolveSceneId({ command: 'zsh', title: 'dev@box' })).toBe('terminal');
  });
});

describe('fab-scene delta patches & CRUD persistence', () => {
  beforeEach(() => localStorage.clear());

  it('layers non-destructive delta patches over builtins without cloning into fab-scenes-v1', () => {
    const claude = scene.loadScenes().find(s => s.id === 'claude');
    expect(scene.normalizeTabKey(claude, 'cmd')).toBe('slash');
    expect(scene.normalizeTabKey(claude, 'tpl')).toBe('templates');
    expect(scene.normalizeTabKey(null, 'cmd')).toBe('commands');

    scene.patchSceneAddItem('claude', 'cmd', { id: 'custom-slash', label: '/custom', send: '/custom\r' });
    scene.patchSceneHideItem('claude', 'doctor');
    expect(localStorage.getItem('fab-scenes-v1')).toBeNull();

    const patchedClaude = scene.loadScenes().find(s => s.id === 'claude');
    expect(patchedClaude.defaultItems.slash.some(it => it.id === 'custom-slash')).toBe(true);
    expect(patchedClaude.defaultItems.slash.some(it => it.id === 'doctor')).toBe(false);
    expect(scene.getScenePatch('claude').hiddenIds).toEqual(['doctor']);

    scene.resetScenePatch('claude');
    const restored = scene.loadScenes().find(s => s.id === 'claude');
    expect(restored.defaultItems.slash.some(it => it.id === 'custom-slash')).toBe(false);
    expect(restored.defaultItems.slash.some(it => it.id === 'doctor')).toBe(true);
  });

  it('persists added scene across loads and protects builtins', () => {
    scene.addScene({
      id: 'git', name: 'Git', icon: '🔧', detect: ['git'],
      fixtures: [], tabs: [{ key: 'common', name: '常用' }], defaultItems: { common: [] },
    });
    const scenes = scene.loadScenes();
    expect(scenes.find(s => s.id === 'git')).toBeDefined();
    expect(() => scene.deleteScene('terminal')).toThrow(/builtin/);

    scene.addScene({
      id: 'tmp', name: 'Tmp', icon: '✨', detect: [],
      fixtures: [], tabs: [{ key: 'common', name: '常用' }], defaultItems: { common: [] },
    });
    scene.deleteScene('tmp');
    expect(scene.loadScenes().find(s => s.id === 'tmp')).toBeUndefined();
  });

  it('reuses cached merged scenes across loadScenes/matchScene and invalidates on write or storage event', () => {
    const first = scene.loadScenes();
    const second = scene.loadScenes();
    expect(second).toBe(first);
    expect(scene.matchScene('claude', second)).toBe('claude');
    expect(scene.matchScene('codex')).toBe('codex');

    scene.addScene({
      id: 'my-claude', name: 'My Claude', icon: '⚡', detect: ['claude'],
      fixtures: [], tabs: [{ key: 'common', name: '常用' }], defaultItems: { common: [] },
    });
    const afterAdd = scene.loadScenes();
    expect(afterAdd).not.toBe(first);
    expect(scene.loadScenes()).toBe(afterAdd);
    expect(scene.matchScene('claude', afterAdd)).toBe('my-claude');

    localStorage.setItem('fab-scenes-v1', JSON.stringify([{
      id: 'synced-vim', name: 'Synced Vim', icon: 'V', detect: ['nvim'], createdAt: Date.now() + 1000,
      fixtures: [], tabs: [{ key: 'common', name: '常用' }], defaultItems: { common: [] },
    }]));
    window.dispatchEvent(new window.StorageEvent('storage', { key: 'fab-scenes-v1' }));
    const afterStorage = scene.loadScenes();
    expect(afterStorage).not.toBe(afterAdd);
    expect(scene.matchScene('nvim', afterStorage)).toBe('synced-vim');

    localStorage.setItem('fab-scene-patches-v1', JSON.stringify({
      terminal: { added: { commands: [{ id: 'p-1', label: 'make test', send: 'make test\r' }] }, hiddenIds: [] },
    }));
    window.dispatchEvent(new window.StorageEvent('storage', { key: 'fab-scene-patches-v1' }));
    const afterPatchEvent = scene.loadScenes();
    expect(afterPatchEvent.find(s => s.id === 'terminal').defaultItems.commands.some(it => it.id === 'p-1')).toBe(true);
  });
});
