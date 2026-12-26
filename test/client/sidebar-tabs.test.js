import { describe, it, expect, vi, afterEach } from 'vitest';
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import { BLOCKS, WORKSPACE_BLOCKS } from '../helpers/blocks.js';

const INSTANCE = '1873:1700000000';

const previewSource = fs.readFileSync('plugins/files/client/js/file-preview.js', 'utf8');
const hostSource = fs.readFileSync('plugins/ui/client/js/block-host.js', 'utf8');

let dom;
afterEach(() => dom?.window.close());

/** The real file preview and BlockHost in a page with a terminal to dock beside. */
function setup({ context = ['local', '@0'], storage = {}, width = 1440, terminal = true } = {}) {
  dom = new JSDOM(
    '<!doctype html><body><div class="ms-app' + (terminal ? ' mode-terminal' : '') + '"><main class="ms-main">'
      + (terminal ? '<div class="terminal-view"></div>' : '') + '</main></div></body>',
    { url: 'https://panel.test/', runScripts: 'outside-only' }
  );
  const win = dom.window;
  Object.defineProperty(win, 'innerWidth', { value: width, configurable: true });
  Object.entries(storage).forEach(([key, value]) => win.localStorage.setItem(key, value));
  win.Api = { activeServerId: () => 'local', nodeUrl: (_id, path) => path };
  win.fetch = vi.fn((url) => {
    const path = new URL(String(url), 'https://panel.test/').searchParams.get('path') || '/tmp';
    const data = String(url).includes('/api/files/info')
      ? { isDirectory: true, absPath: path, mtimeMs: 1, size: 0 }
      : { absPath: path, parent: '/', entries: [], truncated: false };
    return Promise.resolve({ status: 200, json: () => Promise.resolve({ success: true, data }) });
  });
  win.eval(previewSource);
  win.eval(hostSource);
  const shown = [];
  win.BlockHost.register('tool', {
    title: 'Tool',
    icon: 'dock',
    key: (params) => params.name,
    create: (api) => {
      const el = win.document.createElement('div');
      el.className = 'tool-body';
      el.textContent = api.params.name;
      return { el, onShow: () => shown.push(api.params.name) };
    },
  });
  const apis = {};
  const disposed = [];
  win.BlockHost.register('repo', {
    title: 'Repo',
    icon: 'dock',
    perWindow: true,
    key: (params) => params.name,
    create: (api) => {
      const el = win.document.createElement('textarea');
      el.className = 'repo-body';
      apis[api.params.name] = api;
      return { el, dispose: () => disposed.push(api.params.name) };
    },
  });
  if (context) win.FilePreview.switchDockContext(context[0], context[1], context[2] ?? INSTANCE);
  return { win, doc: win.document, host: win.BlockHost, preview: win.FilePreview, shown, apis, disposed };
}

const tabNames = (doc) => [...doc.querySelectorAll('.fp-dock-tab')].map((tab) => tab.textContent);
const activeTab = (doc) => doc.querySelector('.fp-dock-tab-item.active .fp-dock-tab').textContent;

async function dockFile(preview, path) {
  await preview.openFile(path, '%1');
  preview._test.dockCurrent();
}

describe('the dock taking its final space before the terminal measures', () => {
  const saved = (extra) => JSON.stringify({
    version: 1,
    tabs: [{ path: '/tmp/one.md', paneId: '%1' }, { path: '/tmp/two.md', paneId: '%1' }],
    activePath: '/tmp/one.md',
    width: 500,
    ...extra,
  });

  /** A page opening window @0 with this saved state, its file requests held back. */
  function restoring(state, { width = 1440, release = true } = {}) {
    const first = setup({ context: null, width });
    const key = first.preview._test.dockStateKey('local', '@0', INSTANCE);
    first.win.close();
    const { win, doc, preview } = setup({ context: null, width, storage: { [key]: state } });
    const realFetch = win.fetch;
    const held = [];
    let open = release;
    win.fetch = vi.fn((url) => new Promise((resolve) => {
      const go = () => realFetch(url).then(resolve);
      if (open) go(); else held.push(go);
    }));
    const finished = preview.switchDockContext('local', '@0', INSTANCE);
    const dock = () => doc.querySelector('.fp-dock');
    // From here on requests go through, including ones the restore has yet to make.
    const flushHeld = () => {
      open = true;
      while (held.length) held.shift()();
    };
    return { win, doc, preview, finished, dock, flushHeld };
  }

  it('holds the saved width at once, before any file has loaded', async () => {
    const { win, dock, finished, flushHeld } = restoring(saved(), { release: false });
    expect(dock()).not.toBeNull();
    expect(dock().style.width).toBe('500px');
    expect(dock().classList.contains('fp-restoring')).toBe(true);
    expect(win.document.body.classList.contains('fp-side-open')).toBe(true);

    flushHeld();
    await finished;
    expect(dock().style.width).toBe('500px');
    expect(dock().classList.contains('fp-restoring')).toBe(false);
  });

  it('keeps that width from start to finish, whatever the tabs do', async () => {
    const { dock, finished, doc } = restoring(saved(), { release: true });
    const widths = [dock().style.width];
    await finished;
    widths.push(dock().style.width);
    expect(new Set(widths)).toEqual(new Set(['500px']));
    expect(tabNames(doc)).toEqual(['one.md', 'two.md']);
  });

  it('holds to the 70% limit like the dock itself does', () => {
    const { dock } = restoring(saved({ width: 5000 }), { release: false });
    expect(dock().style.width).toBe(`${Math.floor(1440 * 0.7)}px`);
  });

  it('holds the default width when none was saved', () => {
    const { dock } = restoring(saved({ width: 0 }), { release: false });
    expect(parseFloat(dock().style.width)).toBeGreaterThanOrEqual(320);
  });

  it('takes no space at any moment for a dock saved as hidden, however many tabs it has', async () => {
    const { win, doc, dock, finished, flushHeld } = restoring(saved({ hidden: true }), { release: false });
    const inLayout = () => !!doc.querySelector('.ms-main .fp-dock');
    const opened = () => win.document.body.classList.contains('fp-side-open');
    expect(inLayout()).toBe(false);
    expect(opened()).toBe(false);

    // Tab by tab, as the two files arrive: this is where it used to appear.
    const seen = [];
    const watch = new win.MutationObserver(() => seen.push([inLayout(), opened()]));
    watch.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    flushHeld();
    await finished;
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    watch.disconnect();

    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter(([layout, side]) => layout || side)).toEqual([]);
    expect(inLayout()).toBe(false);
    expect(opened()).toBe(false);
    expect(doc.querySelector('.fp-dock-restore').textContent).toContain('2');
    expect(dock()).toBeNull();
  });

  it('opens with all its tabs when a hidden dock is brought back', async () => {
    const { doc, finished } = restoring(saved({ hidden: true }));
    await finished;
    doc.querySelector('.fp-dock-restore').click();
    expect(doc.querySelector('.ms-main .fp-dock')).not.toBeNull();
    expect(tabNames(doc)).toEqual(['one.md', 'two.md']);
    expect(doc.body.classList.contains('fp-side-open')).toBe(true);
  });

  it('takes no space on a narrow window', () => {
    const { dock, win } = restoring(saved(), { width: 800, release: false });
    expect(dock()).toBeNull();
    expect(win.document.body.classList.contains('fp-side-open')).toBe(false);
  });

  it('gives the space back when the node confirms every saved file is missing', async () => {
    const first = setup({ context: null });
    const key = first.preview._test.dockStateKey('local', '@0', INSTANCE);
    first.win.close();
    const { win, doc, preview } = setup({ context: null, storage: { [key]: saved() } });
    win.fetch = vi.fn(() => Promise.resolve({ status: 404, json: () => Promise.resolve({ success: false, error: 'File not found' }) }));
    const finished = preview.switchDockContext('local', '@0', INSTANCE);
    expect(doc.querySelector('.fp-dock')).not.toBeNull();
    await finished;
    expect(doc.querySelector('.fp-dock')).toBeNull();
    expect(win.document.body.classList.contains('fp-side-open')).toBe(false);
  });

  it('takes no space for a window it has already left', async () => {
    const { win, doc, preview, finished, flushHeld } = restoring(saved(), { release: false });
    const leaving = preview.switchDockContext('local', '@1', INSTANCE);
    expect(doc.querySelector('.fp-dock')).toBeNull();
    expect(win.document.body.classList.contains('fp-side-open')).toBe(false);
    flushHeld();
    await Promise.all([finished, leaving]);
    expect(doc.querySelector('.fp-dock')).toBeNull();
  });

  it('forgets a hidden restore when the window changes halfway', async () => {
    const { win, doc, preview, finished, flushHeld } = restoring(saved({ hidden: true }), { release: false });
    await preview.switchDockContext('local', '@1', INSTANCE);
    flushHeld();
    await finished;
    // A dock in the next window shows up as usual.
    await dockFile(preview, '/tmp/next.md');
    expect(doc.querySelector('.ms-main .fp-dock')).not.toBeNull();
    expect(win.document.body.classList.contains('fp-side-open')).toBe(true);
  });
});

describe('one sidebar for files and tool blocks', () => {
  it('shows a block as a tab next to file tabs and switches between them', async () => {
    const { doc, host, preview } = setup();
    await dockFile(preview, '/tmp/one.md');
    host.open('tool', { name: 'git' });

    expect(doc.querySelectorAll('.fp-dock')).toHaveLength(1);
    expect(doc.querySelector('.blk-dock')).toBeNull();
    expect(tabNames(doc)).toEqual(['one.md', 'Tool']);
    expect(activeTab(doc)).toBe('Tool');
    const frame = doc.querySelector('.fp-dock-panels > .blk-frame');
    expect(frame.hidden).toBe(false);
    expect(doc.querySelector('.fp-dock-panels > .fp-modal')).toBeNull();
    expect(doc.querySelector('.fp-dock-actions')).toBeNull();

    doc.querySelectorAll('.fp-dock-tab')[0].click();
    expect(activeTab(doc)).toBe('one.md');
    expect(doc.querySelector('.fp-dock-panels > .fp-modal')).not.toBeNull();
    // Stays attached while hidden: a browser tab keeps its page, a draft its text.
    expect(frame.isConnected).toBe(true);
    expect(frame.hidden).toBe(true);

    doc.querySelectorAll('.fp-dock-tab')[1].click();
    expect(frame.hidden).toBe(false);
    expect(doc.querySelector('.fp-dock-panels > .fp-modal')).toBeNull();
  });

  it('tells a block when it comes to the front', async () => {
    const { doc, host, preview, shown } = setup();
    await dockFile(preview, '/tmp/one.md');
    host.open('tool', { name: 'git' });
    const before = shown.length;
    doc.querySelectorAll('.fp-dock-tab')[0].click();
    expect(shown).toHaveLength(before);
    doc.querySelectorAll('.fp-dock-tab')[1].click();
    expect(shown).toHaveLength(before + 1);
  });

  it('keeps the sidebar while either kind of tab remains', async () => {
    const { doc, host, preview } = setup();
    await dockFile(preview, '/tmp/one.md');
    host.open('tool', { name: 'git' });

    doc.querySelectorAll('.fp-dock-tab-close')[0].click(); // the file
    expect(tabNames(doc)).toEqual(['Tool']);
    expect(doc.querySelector('.fp-dock')).not.toBeNull();

    doc.querySelectorAll('.fp-dock-tab-close')[0].click(); // the block closes through BlockHost
    expect(host.list()).toHaveLength(0);
    expect(doc.querySelector('.fp-dock')).toBeNull();
  });

  it('moves a block out of the strip and back when it floats', async () => {
    const { doc, host, preview } = setup();
    await dockFile(preview, '/tmp/one.md');
    host.open('tool', { name: 'git' });
    const { id } = host.list()[0];

    host.setMode(id, 'float');
    expect(tabNames(doc)).toEqual(['one.md']);
    expect(activeTab(doc)).toBe('one.md');
    const frame = doc.querySelector('.ms-main > .blk-frame.blk-mode-float');
    expect(frame.hidden).toBe(false);
    expect(frame.hasAttribute('data-dock-block')).toBe(false);
    expect(frame.getAttribute('role')).toBe('region');

    host.setMode(id, 'dock');
    expect(tabNames(doc)).toEqual(['one.md', 'Tool']);
    expect(activeTab(doc)).toBe('Tool');
    expect(doc.querySelector('.fp-dock-panels > .blk-frame')).toBe(frame);
  });

  it('leaves block tabs out of the per-window file state', async () => {
    const { win, host, preview } = setup();
    await dockFile(preview, '/tmp/one.md');
    host.open('tool', { name: 'git' });
    const saved = JSON.parse(win.localStorage.getItem(preview._test.dockStateKey('local', '@0', INSTANCE)));
    expect(saved.tabs).toEqual([{ path: '/tmp/one.md', paneId: '%1' }]);
    expect(saved.activePath).toBeNull();
    expect(saved.activeBlock).toBe('tool:git');
  });

  it('keeps blocks across window switches, while files stay with their window', async () => {
    const { doc, host, preview } = setup();
    await dockFile(preview, '/tmp/one.md');
    host.open('tool', { name: 'git' });

    await preview.switchDockContext('local', '@1', INSTANCE);
    expect(tabNames(doc)).toEqual(['Tool']);
    expect(doc.querySelector('.fp-dock-panels > .blk-frame').hidden).toBe(false);

    await preview.switchDockContext('local', '@0', INSTANCE);
    await vi.waitFor(() => expect(tabNames(doc)).toEqual(['one.md', 'Tool']));
    // It was on top when that window's dock was last saved.
    expect(activeTab(doc)).toBe('Tool');
  });

  it('forgets a deleted window without destroying server-scoped tool blocks', async () => {
    const { win, doc, host, preview } = setup();
    await dockFile(preview, '/tmp/deleted.md');
    host.open('tool', { name: 'git' });
    const frame = doc.querySelector('.blk-frame');
    preview.forgetWindow('local', '@0', INSTANCE);
    expect(host.list()).toHaveLength(1);
    expect(win.localStorage.getItem(preview._test.dockStateKey('local', '@0', INSTANCE))).toBeNull();
    await preview.switchDockContext('local', '@1', INSTANCE);
    expect(tabNames(doc)).toEqual(['Tool']);
    expect(doc.querySelector('.fp-dock-panels > .blk-frame')).toBe(frame);
  });

  it('parks docked blocks away from the terminal and brings them back', async () => {
    const { doc, host, preview } = setup();
    host.open('tool', { name: 'git' });
    const frame = doc.querySelector('.fp-dock-panels > .blk-frame');

    await preview.switchDockContext(null, null);
    expect(doc.querySelector('.fp-dock')).toBeNull();
    expect(frame.isConnected).toBe(false);
    expect(host.list()).toHaveLength(1);

    await preview.switchDockContext('local', '@0', INSTANCE);
    expect(tabNames(doc)).toEqual(['Tool']);
    expect(doc.querySelector('.fp-dock-panels > .blk-frame')).toBe(frame);
  });

  it('floats a block opened where no sidebar can exist', () => {
    const { doc, host } = setup({ context: null, terminal: false });
    host.open('tool', { name: 'git' });
    expect(doc.querySelector('.fp-dock')).toBeNull();
    expect(host.list()[0].mode).toBe('float');
    expect(doc.querySelector('.ms-main > .blk-frame.blk-mode-float').hidden).toBe(false);
  });

  it('counts blocks on the restore button and brings the sidebar back for them', async () => {
    const { doc, host, preview } = setup();
    await dockFile(preview, '/tmp/one.md');
    host.open('tool', { name: 'git' });
    preview.blockDock.hide();
    expect(doc.querySelector('.fp-dock')).toBeNull();
    const restore = doc.querySelector('.fp-dock-restore');
    expect(restore.textContent).toContain('2');
    expect(restore.getAttribute('aria-label')).toBe('展开右侧边栏');

    host.open('tool', { name: 'git' }); // asking for it again reopens the sidebar
    expect(doc.querySelector('.fp-dock')).not.toBeNull();
    expect(activeTab(doc)).toBe('Tool');
    expect(doc.querySelector('.fp-dock-restore')).toBeNull();
  });

  it('does not let Esc in a block input hide the sidebar', () => {
    const { win, doc, host } = setup();
    host.open('tool', { name: 'git' });
    const input = doc.createElement('input');
    doc.querySelector('.tool-body').appendChild(input);
    input.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(doc.querySelector('.fp-dock')).not.toBeNull();
    doc.querySelector('.tool-body').dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(doc.querySelector('.fp-dock')).toBeNull();
  });

  it('opens a block behind nothing: a file modal on top is dismissed', async () => {
    const { doc, host, preview } = setup();
    await preview.openFile('/tmp/modal.md', '%1');
    expect(doc.querySelector('.fp-overlay:not(.fp-side)')).not.toBeNull();
    host.open('tool', { name: 'git' });
    expect(doc.querySelector('.fp-overlay:not(.fp-side)')).toBeNull();
    expect(activeTab(doc)).toBe('Tool');
  });

  it('opens a new file as a modal over a block tab, then returns to the block', async () => {
    const { doc, host, preview } = setup();
    host.open('tool', { name: 'git' });
    await preview.openFile('/tmp/modal.md', '%1');
    expect(doc.querySelector('.fp-overlay:not(.fp-side)')).not.toBeNull();
    expect(tabNames(doc)).toEqual(['Tool']);
    preview.closeModal();
    expect(doc.querySelector('.fp-overlay:not(.fp-side)')).toBeNull();
    expect(activeTab(doc)).toBe('Tool');
    expect(doc.querySelector('.fp-dock-panels > .blk-frame').hidden).toBe(false);
  });
});

describe('blocks bound to a window', () => {
  const windowStoreKey = (windowId, instance = INSTANCE) =>
    'anymux_window_blocks_v1:' + encodeURIComponent('local\u0000' + instance + '\u0000' + windowId);
  const saved = (win, windowId) => JSON.parse(win.localStorage.getItem(windowStoreKey(windowId)));
  const workspace = (windowIds, instanceId = INSTANCE) => ({
    provider: 'tmux', complete: true, instanceId,
    sessions: [{ windows: windowIds.map((id) => ({ id })) }],
  });

  it('goes and comes back with its window, keeping what was typed', async () => {
    const { doc, host, preview } = setup();
    host.open('repo', { name: 'one' });
    const frame = doc.querySelector('.fp-dock-panels > .blk-frame');
    frame.querySelector('.repo-body').value = 'half a commit message';

    await preview.switchDockContext('local', '@1', INSTANCE);
    expect(doc.querySelector('.fp-dock')).toBeNull();
    expect(host.list()).toHaveLength(0);
    expect(frame.isConnected).toBe(false);

    await preview.switchDockContext('local', '@0', INSTANCE);
    expect(tabNames(doc)).toEqual(['Repo']);
    expect(doc.querySelector('.fp-dock-panels > .blk-frame')).toBe(frame);
    expect(frame.hidden).toBe(false);
    expect(frame.querySelector('.repo-body').value).toBe('half a commit message');
  });

  it('sits next to that window\'s files, after them, and on top if it was', async () => {
    const { doc, host, preview } = setup();
    await dockFile(preview, '/tmp/zero.md');
    host.open('repo', { name: 'one' });
    await preview.switchDockContext('local', '@1', INSTANCE);
    await dockFile(preview, '/tmp/one.md');
    expect(tabNames(doc)).toEqual(['one.md']);

    await preview.switchDockContext('local', '@0', INSTANCE);
    await vi.waitFor(() => expect(tabNames(doc)).toEqual(['zero.md', 'Repo']));
    expect(activeTab(doc)).toBe('Repo');

    await preview.switchDockContext('local', '@1', INSTANCE);
    await vi.waitFor(() => expect(tabNames(doc)).toEqual(['one.md']));
    expect(activeTab(doc)).toBe('one.md');
  });

  describe('giving way to a block that is already what this one would become', () => {
    it('goes, and brings that one up with what was typed in it', () => {
      const { doc, host, apis, disposed } = setup();
      host.open('repo', { name: 'one' });
      const first = doc.querySelector('.fp-dock-panels > .blk-frame');
      first.querySelector('.repo-body').value = 'half a commit message';
      host.open('repo', { name: 'two' });

      expect(apis.two.yieldToTwin({ name: 'one' })).toBe(true);

      expect(disposed).toEqual(['two']);
      expect(host._test.instances().map((instance) => instance.key)).toEqual(['repo:one']);
      expect(first.hidden).toBe(false);
      expect(first.querySelector('.repo-body').value).toBe('half a commit message');
      expect(saved(dom.window, '@0').blocks).toHaveLength(1);
    });

    it('stays when nothing here is that', () => {
      const { host, apis, disposed } = setup();
      host.open('repo', { name: 'one' });
      expect(apis.one.yieldToTwin({ name: 'two' })).toBe(false);
      expect(apis.one.yieldToTwin({ name: 'one' })).toBe(false);
      expect(disposed).toEqual([]);
      expect(host.list()).toHaveLength(1);
    });

    it('does not count the same repository in another window', async () => {
      const { host, preview, apis, disposed } = setup();
      host.open('repo', { name: 'one' });
      await preview.switchDockContext('local', '@1', INSTANCE);
      host.open('repo', { name: 'two' });
      expect(apis.two.yieldToTwin({ name: 'one' })).toBe(false);
      expect(disposed).toEqual([]);
    });

    it('takes nothing to the front when it was not on screen', () => {
      const { doc, host, apis } = setup();
      host.open('repo', { name: 'one' });
      const one = doc.querySelector('.fp-dock-panels > .blk-frame');
      host.open('repo', { name: 'two' });
      host.open('repo', { name: 'three' });
      const front = [...doc.querySelectorAll('.fp-dock-panels > .blk-frame')].find((frame) => !frame.hidden);
      expect(front).not.toBe(one);

      expect(apis.two.yieldToTwin({ name: 'one' })).toBe(true);

      expect(front.hidden).toBe(false);
      expect(one.hidden).toBe(true);
    });
  });

  describe('the real Git block, with focus moving between repositories', () => {
    const staged = (root) => ({
      root, branch: 'main', files: [{ path: 'a.txt', staged: true, unstaged: false, index: 'M', worktree: ' ' }],
      detached: false, head: { hash: 'abc', subject: 'x' },
    });
    const settled = () => new Promise((resolve) => { setTimeout(resolve, 0); });

    function gitSetup() {
      const context = setup();
      const { win, doc, host } = context;
      win.TerminalTarget = { serverId: 'local', sessionId: '$0', windowId: '@0' };
      win.state = { currentPane: '%1' };
      win.eval(BLOCKS);
      const focus = { pane: '%1' };
      win._resolveFocusedPaneId = () => Promise.resolve(focus.pane);
      const where = { '%1': '/repo/a', '%2': '/repo/b' };
      const posts = [];
      const statusFor = (query) => {
        const root = query.paneId ? where[query.paneId] : query.path;
        if (!root) return Promise.reject(new Error('not_a_git_repository'));
        return Promise.resolve(staged(root));
      };
      win.Blocks.ui.client = () => ({
        get: (path, query) => (path === '/api/git/status' ? statusFor(query) : Promise.resolve({ diff: '', files: [] })),
        send: (method, path, body) => {
          posts.push({ path, body });
          return Promise.resolve({ hash: 'def', subject: body.message });
        },
      });
      Object.defineProperty(doc, 'visibilityState', { value: 'visible', configurable: true });
      win.eval(WORKSPACE_BLOCKS);
      const repos = () => host._test.instances().filter((instance) => instance.windowKey?.endsWith(win.TerminalTarget.windowId)).map((instance) => instance.key);
      const shown = () => [...doc.querySelectorAll('.fp-dock-panels > .blk-frame')].find((frame) => !frame.hidden);
      const open = async () => {
        win.Blocks.openGit();
        await settled();
        await settled();
      };
      return { ...context, focus, where, posts, repos, shown, open };
    }

    it('gives each repository its block, and brings the first back with its draft', async () => {
      const { focus, repos, shown, open } = gitSetup();
      await open();
      const first = shown();
      first.querySelector('.git-message').value = 'half a commit message';

      focus.pane = '%2';
      await open();
      expect(repos()).toEqual(['git:/repo/a', 'git:/repo/b']);
      expect(shown()).not.toBe(first);

      focus.pane = '%1';
      await open();
      expect(repos()).toEqual(['git:/repo/a', 'git:/repo/b']);
      expect(shown()).toBe(first);
      expect(first.querySelector('.git-message').value).toBe('half a commit message');
    });

    it('still commits the first repository from its own block after focus moved away', async () => {
      const { focus, posts, shown, open } = gitSetup();
      await open();
      const first = shown();
      first.querySelector('.git-message').value = 'for the first repository';

      focus.pane = '%2';
      await open();
      first.querySelector('.git-commit-btn').click();
      await settled();

      expect(posts).toHaveLength(1);
      expect(posts[0].body).toMatchObject({ path: '/repo/a', message: 'for the first repository' });
      expect(posts[0].body.paneId).toBeUndefined();
    });

    it('shows that a pane is outside any repository, and leaves the block it had alone', async () => {
      const { focus, where, repos, shown, open } = gitSetup();
      await open();
      const first = shown();
      first.querySelector('.git-message').value = 'kept';

      delete where['%1'];
      await open();

      expect(repos()).toEqual(['git:/repo/a', 'git:pane:%1']);
      expect(shown()).not.toBe(first);
      expect(shown().textContent).toContain('这里不是 Git 仓库');
      expect(first.querySelector('.git-message').value).toBe('kept');
      void focus;
    });

    it('merges into the repository\'s block when a pane outside one moves into it', async () => {
      const { where, repos, shown, open, win } = gitSetup();
      await open();
      const first = shown();
      first.querySelector('.git-message').value = 'kept';

      delete where['%1'];
      await open();
      expect(repos()).toEqual(['git:/repo/a', 'git:pane:%1']);

      // cd back: the waiting block finds the repository on its next look.
      where['%1'] = '/repo/a';
      win.dispatchEvent(new win.Event('focus'));
      await settled();
      await settled();

      expect(repos()).toEqual(['git:/repo/a']);
      expect(shown()).toBe(first);
      expect(first.querySelector('.git-message').value).toBe('kept');
    });

    it('keeps a block per window: the same repository elsewhere is a separate one', async () => {
      const { preview, repos, shown, open, win } = gitSetup();
      await open();
      const first = shown();
      await preview.switchDockContext('local', '@1', INSTANCE);
      win.TerminalTarget.windowId = '@1';
      await open();
      expect(repos()).toEqual(['git:/repo/a']);
      expect(shown()).not.toBe(first);
    });
  });

  it('keeps a separate block per window for the same repository', async () => {
    const { doc, host, preview } = setup();
    host.open('repo', { name: 'one' });
    const first = doc.querySelector('.fp-dock-panels > .blk-frame');
    await preview.switchDockContext('local', '@1', INSTANCE);

    host.open('repo', { name: 'one' });
    const second = doc.querySelector('.fp-dock-panels > .blk-frame');
    expect(second).not.toBe(first);
    expect(host.list()).toHaveLength(1);

    // Asking again in the same window brings that one back, not a third.
    host.open('repo', { name: 'one' });
    expect(host.list()).toHaveLength(1);
    expect(doc.querySelector('.fp-dock-panels > .blk-frame')).toBe(second);
  });

  it('leaves server-wide blocks in place while the window ones change', async () => {
    const { doc, host, preview } = setup();
    host.open('tool', { name: 'browser' });
    host.open('repo', { name: 'one' });
    expect(tabNames(doc)).toEqual(['Tool', 'Repo']);

    await preview.switchDockContext('local', '@1', INSTANCE);
    expect(tabNames(doc)).toEqual(['Tool']);
    expect(host.list().map((block) => block.kind)).toEqual(['tool']);

    await preview.switchDockContext('local', '@0', INSTANCE);
    expect(tabNames(doc)).toEqual(['Tool', 'Repo']);
  });

  it('hides a floating or maximized one in other windows, and stops counting as visible', async () => {
    const { doc, host, preview, apis } = setup();
    host.open('repo', { name: 'one' }, { mode: 'float' });
    const frame = doc.querySelector('.ms-main > .blk-frame.blk-mode-float');
    expect(apis.one.isVisible()).toBe(true);

    await preview.switchDockContext('local', '@1', INSTANCE);
    expect(frame.hidden).toBe(true);
    expect(apis.one.isVisible()).toBe(false);

    await preview.switchDockContext('local', '@0', INSTANCE);
    expect(frame.hidden).toBe(false);
    expect(apis.one.isVisible()).toBe(true);
  });

  it('is put away on other pages and comes back with the terminal', async () => {
    const { doc, host, preview } = setup();
    host.open('repo', { name: 'one' });
    const frame = doc.querySelector('.fp-dock-panels > .blk-frame');
    await preview.switchDockContext(null, null);
    expect(frame.isConnected).toBe(false);
    expect(host.list()).toHaveLength(0);

    await preview.switchDockContext('local', '@0', INSTANCE);
    expect(doc.querySelector('.fp-dock-panels > .blk-frame')).toBe(frame);
  });

  it('is saved under its own window and only built when that window is visited', async () => {
    const first = setup();
    first.host.open('repo', { name: 'one' });
    expect(saved(first.win, '@0').blocks).toEqual([{ kind: 'repo', params: { name: 'one' }, mode: 'dock', geom: null }]);
    expect(saved(first.win, '@0').active).toBe(0);
    expect(first.win.localStorage.getItem('anymux_blocks_v1:local')).toBeNull();
    const storage = { [windowStoreKey('@0')]: first.win.localStorage.getItem(windowStoreKey('@0')) };
    first.win.close();

    const { doc, host, preview, apis } = setup({ context: ['local', '@1'], storage });
    host.render();
    expect(apis.one).toBeUndefined();
    expect(doc.querySelector('.fp-dock')).toBeNull();

    await preview.switchDockContext('local', '@0', INSTANCE);
    expect(apis.one).toBeDefined();
    expect(tabNames(doc)).toEqual(['Repo']);
    expect(activeTab(doc)).toBe('Repo');
  });

  it('keeps a window without a tmux instance id in memory only', async () => {
    const { win, doc, host, preview } = setup({ context: ['local', '@0', ''] });
    host.open('repo', { name: 'one' });
    expect(tabNames(doc)).toEqual(['Repo']);
    expect([...Array(win.localStorage.length).keys()].map((i) => win.localStorage.key(i))
      .filter((key) => key.startsWith('anymux_'))).toEqual([]);
    await preview.switchDockContext('local', '@1', '');
    expect(tabNames(doc)).toEqual([]);
    await preview.switchDockContext('local', '@0', '');
    expect(tabNames(doc)).toEqual(['Repo']);
  });

  it('does not bring back a window\'s blocks under a new tmux instance', async () => {
    const first = setup();
    first.host.open('repo', { name: 'one' });
    const storage = { [windowStoreKey('@0')]: first.win.localStorage.getItem(windowStoreKey('@0')) };
    first.win.close();
    const { doc, apis } = setup({ context: ['local', '@0', '9999:1'], storage });
    expect(apis.one).toBeUndefined();
    expect(doc.querySelector('.fp-dock')).toBeNull();
  });

  it('goes away with a window that was deleted, and not with any other', async () => {
    const { win, doc, host, preview, disposed } = setup();
    host.open('repo', { name: 'zero' });
    await preview.switchDockContext('local', '@1', INSTANCE);
    host.open('repo', { name: 'one' });

    preview.forgetWindow('local', '@0', INSTANCE);
    expect(disposed).toEqual(['zero']);
    expect(win.localStorage.getItem(windowStoreKey('@0'))).toBeNull();
    expect(saved(win, '@1').blocks).toHaveLength(1);
    expect(tabNames(doc)).toEqual(['Repo']);

    preview.forgetWindow('local', '@1', INSTANCE);
    expect(disposed).toEqual(['zero', 'one']);
    expect(doc.querySelector('.fp-dock')).toBeNull();
  });

  it('forgets windows only on a complete snapshot, on that server', async () => {
    const stale = windowStoreKey('@7', '1:1');
    const otherServer = 'anymux_window_blocks_v1:' + encodeURIComponent('box\u0000' + INSTANCE + '\u0000@0');
    const { win, doc, host, preview, disposed } = setup({ storage: { [stale]: '{}', [otherServer]: '{}' } });
    host.open('repo', { name: 'zero' });
    await preview.switchDockContext('local', '@1', INSTANCE);
    host.open('repo', { name: 'one' });

    preview.reconcileWorkspace('local', { ...workspace(['@1']), complete: false });
    expect(disposed).toEqual([]);
    expect(win.localStorage.getItem(stale)).toBe('{}');

    preview.reconcileWorkspace('local', workspace(['@1']));
    expect(disposed).toEqual(['zero']);
    expect(win.localStorage.getItem(windowStoreKey('@0'))).toBeNull();
    expect(win.localStorage.getItem(stale)).toBeNull();
    expect(win.localStorage.getItem(otherServer)).toBe('{}');
    expect(tabNames(doc)).toEqual(['Repo']);
  });

  it('gives a block saved before this to the first window it is seen in', async () => {
    const storage = {
      'anymux_blocks_v1:local': JSON.stringify({
        version: 1,
        active: 0,
        blocks: [
          { kind: 'repo', params: { name: 'one' }, mode: 'dock', geom: null },
          { kind: 'tool', params: { name: 'browser' }, mode: 'dock', geom: null },
        ],
      }),
    };
    const { win, doc, host, preview } = setup({ context: ['local', '@3'], storage });
    host.render();
    await vi.waitFor(() => expect(tabNames(doc)).toEqual(['Repo', 'Tool']));

    expect(saved(win, '@3').blocks.map((block) => block.kind)).toEqual(['repo']);
    expect(saved(win, '@3').active).toBe(0);
    expect(JSON.parse(win.localStorage.getItem('anymux_blocks_v1:local')).blocks.map((block) => block.kind)).toEqual(['tool']);

    await preview.switchDockContext('local', '@4', INSTANCE);
    expect(tabNames(doc)).toEqual(['Tool']);
  });

  it('floats when opened away from a terminal, then joins the first window', async () => {
    const { win, doc, host, preview } = setup({ context: null });
    host.open('repo', { name: 'one' });
    expect(host.list()[0].mode).toBe('float');
    expect(saved(win, '@0')).toBeNull();

    await preview.switchDockContext('local', '@0', INSTANCE);
    expect(saved(win, '@0').blocks).toHaveLength(1);
    expect(host.list()).toHaveLength(1);
    const frame = doc.querySelector('.ms-main > .blk-frame.blk-mode-float');
    expect(frame.hidden).toBe(false);

    await preview.switchDockContext('local', '@1', INSTANCE);
    expect(host.list()).toHaveLength(0);
    expect(frame.hidden).toBe(true);
  });

  it('closes for good: not back in that window, and gone from its saved state', async () => {
    const { win, doc, host, preview } = setup();
    host.open('repo', { name: 'one' });
    doc.querySelector('.fp-dock-tab-close').click();
    expect(win.localStorage.getItem(windowStoreKey('@0'))).toBeNull();
    await preview.switchDockContext('local', '@1', INSTANCE);
    await preview.switchDockContext('local', '@0', INSTANCE);
    expect(doc.querySelector('.fp-dock')).toBeNull();
  });
});

describe('tabs in the order the user puts them', () => {
  const dockKey = (preview) => preview._test.dockStateKey('local', '@0', INSTANCE);
  const windowBlocks = (win) => JSON.parse(win.localStorage.getItem(
    'anymux_window_blocks_v1:' + encodeURIComponent('local\u0000' + INSTANCE + '\u0000@0'),
  ));
  const item = (doc, name) => [...doc.querySelectorAll('.fp-dock-tab-item')]
    .find((node) => node.querySelector('.fp-dock-tab-label').textContent === name);

  /** Drags one tab onto another, to its left half or its right. */
  function drag(win, from, to, side) {
    const doc = win.document;
    const data = { types: [], setData(type, value) { this.types.push(type); this[type] = value; } };
    const fire = (node, type, x) => {
      const event = new win.Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'dataTransfer', { value: data });
      // jsdom lays nothing out: every tab is a zero-width box at 0.
      Object.defineProperty(event, 'clientX', { value: x });
      node.dispatchEvent(event);
      return event;
    };
    const source = item(doc, from);
    const target = item(doc, to);
    const x = side === 'after' ? 1 : -1;
    fire(source, 'dragstart', 0);
    const over = fire(target, 'dragover', x);
    const marked = target.classList.contains(side === 'after' ? 'fp-drop-after' : 'fp-drop-before');
    fire(target, 'drop', x);
    fire(source, 'dragend', 0);
    return { data, over, marked };
  }

  it('puts a file tab where it is dropped, and saves that order', async () => {
    const { win, doc, preview } = setup();
    for (const name of ['a.md', 'b.md', 'c.md']) await dockFile(preview, '/tmp/' + name);

    const { data, over, marked } = drag(win, 'c.md', 'a.md', 'before');
    expect(over.defaultPrevented).toBe(true);
    expect(marked).toBe(true);
    expect(tabNames(doc)).toEqual(['c.md', 'a.md', 'b.md']);
    expect(doc.querySelector('.fp-drop-before, .fp-drop-after, .fp-dragging')).toBeNull();

    drag(win, 'c.md', 'b.md', 'after');
    expect(tabNames(doc)).toEqual(['a.md', 'b.md', 'c.md']);
    const saved = JSON.parse(win.localStorage.getItem(dockKey(preview)));
    expect(saved.tabs.map((tab) => tab.path)).toEqual(['/tmp/a.md', '/tmp/b.md', '/tmp/c.md']);
    expect(saved.order).toEqual(['file:/tmp/a.md', 'file:/tmp/b.md', 'file:/tmp/c.md']);
    // Its own type, never text: dropped on the terminal, a tab is not typed into it.
    expect(data.types).toEqual(['application/x-anymux-tab']);
  });

  it('moves with Alt+Shift and the arrow keys, keeping focus on the tab', async () => {
    const { win, doc, preview } = setup();
    for (const name of ['a.md', 'b.md']) await dockFile(preview, '/tmp/' + name);
    const tab = item(doc, 'b.md').querySelector('.fp-dock-tab');
    tab.focus();
    tab.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, shiftKey: true, bubbles: true }));
    expect(tabNames(doc)).toEqual(['b.md', 'a.md']);
    expect(doc.activeElement.textContent).toBe('b.md');
    // At the end of the strip, there is nowhere further to go.
    doc.activeElement.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, shiftKey: true, bubbles: true }));
    expect(tabNames(doc)).toEqual(['b.md', 'a.md']);
  });

  it('does nothing for a drop that is not a tab, or a tab dropped on itself', async () => {
    const { win, doc, preview } = setup();
    for (const name of ['a.md', 'b.md']) await dockFile(preview, '/tmp/' + name);
    const target = item(doc, 'a.md');
    const over = new win.Event('dragover', { bubbles: true, cancelable: true });
    target.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(false);
    target.dispatchEvent(new win.Event('drop', { bubbles: true, cancelable: true }));
    drag(win, 'a.md', 'a.md', 'after');
    expect(tabNames(doc)).toEqual(['a.md', 'b.md']);
  });

  it('puts blocks among the files, and keeps blocks in that order themselves', async () => {
    const { win, doc, host, preview, apis } = setup();
    await dockFile(preview, '/tmp/a.md');
    host.open('repo', { name: 'one' });
    apis.one.setTitle('One');
    host.open('repo', { name: 'two' });
    apis.two.setTitle('Two');
    expect(tabNames(doc)).toEqual(['a.md', 'One', 'Two']);

    drag(win, 'Two', 'a.md', 'before');
    expect(tabNames(doc)).toEqual(['Two', 'a.md', 'One']);
    expect(windowBlocks(win).blocks.map((block) => block.params.name)).toEqual(['two', 'one']);
    expect(JSON.parse(win.localStorage.getItem(dockKey(preview))).order)
      .toEqual(['block:repo:two', 'file:/tmp/a.md', 'block:repo:one']);
  });

  it('comes back in that order with its window', async () => {
    const { win, doc, host, preview, apis } = setup();
    for (const name of ['a.md', 'b.md']) await dockFile(preview, '/tmp/' + name);
    host.open('repo', { name: 'one' });
    apis.one.setTitle('One');
    drag(win, 'One', 'a.md', 'before');
    drag(win, 'b.md', 'a.md', 'before');
    expect(tabNames(doc)).toEqual(['One', 'b.md', 'a.md']);

    await preview.switchDockContext('local', '@1', INSTANCE);
    await preview.switchDockContext('local', '@0', INSTANCE);
    await vi.waitFor(() => expect(tabNames(doc)).toEqual(['One', 'b.md', 'a.md']));
  });

  it('gives each tab an icon for what it shows', async () => {
    const { win, doc, host, preview } = setup();
    // The icons are the blocks' own, as on the page.
    win.eval(BLOCKS);
    win.fetch = vi.fn((url) => {
      const path = new URL(String(url), 'https://panel.test/').searchParams.get('path') || '/tmp';
      const kind = /\.png$/.test(path) ? { isImage: true } : /\./.test(path) ? { isText: true } : { isDirectory: true };
      const data = String(url).includes('/api/files/info')
        ? { absPath: path, mtimeMs: 1, size: 3, ...kind }
        : String(url).includes('/api/files/content')
          ? { content: 'a,b\n1,2\n', language: null }
          : { absPath: path, parent: '/', entries: [], truncated: false };
      return Promise.resolve({ status: 200, json: () => Promise.resolve({ success: true, data }) });
    });
    for (const path of ['/tmp/pic.png', '/tmp/parts.csv', '/tmp/main.ts', '/tmp/folder']) await dockFile(preview, path);
    host.open('repo', { name: 'one' });

    const items = [...doc.querySelectorAll('.fp-dock-tab-item')];
    expect(items.map((node) => node.getAttribute('data-kind'))).toEqual(['image', 'table', 'code', 'folder', 'dock']);
    expect(items.every((node) => node.querySelector('.fp-dock-tab svg'))).toBe(true);
    expect(tabNames(doc)).toEqual(['pic.png', 'parts.csv', 'main.ts', 'folder', 'Repo']);
  });

  it('knows a file by its name before the server has said what it is', () => {
    const { preview } = setup();
    const kind = (path) => preview._test.tabKind({ path });
    expect(['/r/a.md', '/r/b.pdf', '/r/c.ipynb', '/r/d.zip', '/r/e.html', '/r/f.patch', '/r/g.sqlite', '/r/h.xlsx', '/r/i.py', '/r/j.mov', '/r/k'].map(kind))
      .toEqual(['markdown', 'document', 'notebook', 'archive', 'browser', 'changes', 'database', 'table', 'code', 'video', 'file']);
    // What the server said wins over the name.
    expect(preview._test.tabKind({ path: '/r/logo', currentFile: { isImage: true } })).toBe('image');
    expect(preview._test.tabKind({ path: '/r/src', modeDir: true })).toBe('folder');
  });

  it('keeps server-wide browser frame connected in place and restores per-window git scroll across window switches', async () => {
    const { doc, host, preview } = setup();
    const browser = host.open('tool', { name: 'browser' });
    const browserFrame = doc.querySelector('.fp-dock-panels > .blk-frame');
    const iframe = doc.createElement('iframe');
    iframe.src = 'https://example.test/';
    browserFrame.appendChild(iframe);

    const git = host.open('repo', { name: 'one' });
    const gitFrame = [...doc.querySelectorAll('.fp-dock-panels > .blk-frame')].find((el) => el !== browserFrame);
    const scroller = doc.createElement('div');
    scroller.className = 'git-list';
    gitFrame.appendChild(scroller);
    scroller.scrollTop = 185;

    await dockFile(preview, '/tmp/a.md');
    await preview.switchDockContext('local', '@1', INSTANCE);
    expect(browserFrame.isConnected).toBe(true);
    expect(doc.querySelector('.fp-dock-panels').contains(browserFrame)).toBe(true);

    await preview.switchDockContext('local', '@0', INSTANCE);
    expect(browserFrame.isConnected).toBe(true);
    expect(doc.querySelector('.fp-dock-panels').contains(browserFrame)).toBe(true);
    const gitTabBtn = [...doc.querySelectorAll('.fp-dock-tab')].find((b) => b.textContent === 'Repo');
    gitTabBtn.click();
    expect(scroller.scrollTop).toBe(185);
    expect(git.id).toBeDefined();
    expect(browser.id).toBeDefined();
  });

  it('mounts and shows a block-only window with width and resizer when switching from an open dock', async () => {
    const { win, doc, host, preview, shown } = setup();
    await dockFile(preview, '/tmp/a.md');
    expect(doc.querySelector('.fp-dock')).not.toBeNull();

    // Pre-populate @1 with a block-only window (both without and with localPrefs)
    const blockKey1 = 'anymux_window_blocks_v1:' + encodeURIComponent('local\u0000' + INSTANCE + '\u0000@1');
    win.localStorage.setItem(blockKey1, JSON.stringify({
      version: 1,
      blocks: [{ kind: 'repo', params: { name: 'one' }, mode: 'dock' }],
      active: 0,
    }));
    await preview.switchDockContext('local', '@1', INSTANCE);
    let dock = doc.querySelector('.fp-dock');
    expect(dock).not.toBeNull();
    expect(parseFloat(dock.style.width)).toBeGreaterThanOrEqual(320);
    expect(dock.querySelector('.fp-side-resizer')).not.toBeNull();
    let frame = dock.querySelector('.fp-dock-panels > .blk-frame');
    expect(frame).not.toBeNull();
    expect(frame.hidden).toBe(false);

    // Switching to @2 with localPrefs width/activeBlock and a tool block fires onShow and keeps per-window width
    const blockKey2 = 'anymux_window_blocks_v1:' + encodeURIComponent('local\u0000' + INSTANCE + '\u0000@2');
    win.localStorage.setItem(blockKey2, JSON.stringify({
      version: 1,
      blocks: [{ kind: 'repo', params: { name: 'two' }, mode: 'dock' }],
      active: 0,
    }));
    win.localStorage.setItem('anymux_dock_prefs_v1', JSON.stringify({
      ['local\u0000' + INSTANCE + '\u0000@2']: { hidden: false, width: 610, activeBlock: 'repo:two', updatedAt: Date.now() },
    }));
    host.open('tool', { name: 'side' });
    const shownBefore = shown.length;
    await preview.switchDockContext('local', '@2', INSTANCE);
    dock = doc.querySelector('.fp-dock');
    expect(dock).not.toBeNull();
    expect(dock.style.width).toBe('610px');
    expect(dock.querySelector('.fp-side-resizer')).not.toBeNull();
    const visibleFrames = [...dock.querySelectorAll('.fp-dock-panels > .blk-frame')].filter((n) => !n.hidden);
    expect(visibleFrames).toHaveLength(1);
    expect(visibleFrames[0].dataset.blockId).toBeTruthy();

    // Clicking the tool tab activates it and fires onShow
    item(doc, 'Tool').querySelector('.fp-dock-tab').click();
    expect(shown.length).toBe(shownBefore + 1);
  });

  it('collapses into the restore button when switching from an open dock to a hidden block-only window', async () => {
    const { win, doc, preview } = setup();
    await dockFile(preview, '/tmp/a.md');
    expect(doc.querySelector('.fp-dock')).not.toBeNull();

    const blockKey = 'anymux_window_blocks_v1:' + encodeURIComponent('local\u0000' + INSTANCE + '\u0000@1');
    win.localStorage.setItem(blockKey, JSON.stringify({
      version: 1,
      blocks: [{ kind: 'repo', params: { name: 'one' }, mode: 'dock' }],
      active: 0,
    }));
    win.localStorage.setItem('anymux_dock_prefs_v1', JSON.stringify({
      ['local\u0000' + INSTANCE + '\u0000@1']: { hidden: true, width: 560, activeBlock: 'repo:one', updatedAt: Date.now() },
    }));

    await preview.switchDockContext('local', '@1', INSTANCE);
    expect(doc.querySelector('.fp-dock')).toBeNull();
    expect(doc.body.classList.contains('fp-side-open')).toBe(false);
    expect(doc.querySelector('.fp-dock-restore')).not.toBeNull();
  });

  it('cold-restores activeBlock with deferred file tabs without leaking overlays or eager-fetching the file', async () => {
    const { win, doc, preview } = setup({ context: null });
    const fileKey = preview._test.dockStateKey('local', '@0', INSTANCE);
    const blockKey = 'anymux_window_blocks_v1:' + encodeURIComponent('local\u0000' + INSTANCE + '\u0000@0');
    win.localStorage.setItem(fileKey, JSON.stringify({
      version: 1,
      tabs: [{ path: '/tmp/deferred.md', paneId: '%1' }],
      activePath: null,
      activeBlock: 'repo:one',
      order: ['block:repo:one', 'file:/tmp/deferred.md'],
      width: 520,
      hidden: false,
    }));
    win.localStorage.setItem(blockKey, JSON.stringify({
      version: 1,
      blocks: [{ kind: 'repo', params: { name: 'one' }, mode: 'dock' }],
      active: 0,
    }));

    await preview.switchDockContext('local', '@0', INSTANCE);
    expect(win.fetch).not.toHaveBeenCalled();
    expect(tabNames(doc)).toEqual(['Repo', 'deferred.md']);
    expect(activeTab(doc)).toBe('Repo');
    expect(doc.querySelectorAll('.fp-overlay:not(.fp-dock)')).toHaveLength(0);
    const frame = doc.querySelector('.fp-dock-panels > .blk-frame');
    expect(frame).not.toBeNull();
    expect(frame.hidden).toBe(false);

    // Clicking the deferred file tab hydrates it cleanly without leaking overlays
    item(doc, 'deferred.md').querySelector('.fp-dock-tab').click();
    await vi.waitFor(() => expect(win.fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(activeTab(doc)).toBe('deferred.md');
    expect(doc.querySelector('.fp-dock-panels > .fp-modal .fp-dir-wrap')).not.toBeNull();
    expect(doc.querySelectorAll('.fp-overlay:not(.fp-dock)')).toHaveLength(0);
  });

  it('does not abort restoreDocked or wipe localStorage when BlockHost.open calls closeModal during restore', async () => {
    const { win, doc, host, preview } = setup({ context: null });
    const fileKey = preview._test.dockStateKey('local', '@0', INSTANCE);
    const savedRaw = JSON.stringify({
      version: 1,
      tabs: [{ path: '/tmp/keep-me.md', paneId: '%1' }],
      activePath: '/tmp/keep-me.md',
      width: 480,
      hidden: false,
    });
    win.localStorage.setItem(fileKey, savedRaw);

    let open = false;
    const held = [];
    const origFetch = win.fetch;
    win.fetch = vi.fn((url) => new Promise((resolve) => {
      const go = () => origFetch(url).then(resolve);
      if (open) go(); else held.push(go);
    }));

    const restoring = preview.switchDockContext('local', '@0', INSTANCE);
    await vi.waitFor(() => expect(win.fetch).toHaveBeenCalledOnce());
    // Opening a block triggers FilePreview.closeModal(), which must not abort the offstage restore
    host.open('repo', { name: 'one' });
    open = true;
    while (held.length) held.shift()();
    await restoring;

    const saved = JSON.parse(win.localStorage.getItem(fileKey));
    expect(saved?.tabs.map((tab) => tab.path)).toEqual(['/tmp/keep-me.md']);
    expect(tabNames(doc)).toContain('keep-me.md');
    expect(tabNames(doc)).toContain('Repo');
  });

  it('preserves persisted file tabs and prefs when visiting a window on a narrow viewport and switching away', async () => {
    const { win, preview } = setup({ context: null, width: 800 });
    const fileKey = preview._test.dockStateKey('local', '@0', INSTANCE);
    const prefsKey = 'anymux_dock_prefs_v1';
    const savedFile = JSON.stringify({
      version: 1,
      tabs: [{ path: '/tmp/narrow-safe.md', paneId: '%1' }],
      activePath: '/tmp/narrow-safe.md',
      width: 500,
      hidden: false,
    });
    const savedPrefs = JSON.stringify({
      ['local\u0000' + INSTANCE + '\u0000@0']: { hidden: false, width: 500, updatedAt: Date.now() },
    });
    win.localStorage.setItem(fileKey, savedFile);
    win.localStorage.setItem(prefsKey, savedPrefs);

    await preview.switchDockContext('local', '@0', INSTANCE);
    await preview.switchDockContext('local', '@1', INSTANCE);
    expect(win.localStorage.getItem(fileKey)).toBe(savedFile);
    expect(JSON.parse(win.localStorage.getItem(prefsKey))['local\u0000' + INSTANCE + '\u0000@0']).toBeTruthy();

    // Returning once wide restores the preserved file tab
    Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
    await preview.switchDockContext('local', '@0', INSTANCE);
    expect(tabNames(win.document)).toEqual(['narrow-safe.md']);
  });

  it('keeps parked file preview hooks intact across switchDockContext(null, null) round-trips', async () => {
    const { win, doc, preview } = setup();
    await dockFile(preview, '/tmp/parked.md');
    const modal = doc.querySelector('.fp-dock-panels > .fp-modal');
    const mdWrap = doc.createElement('div');
    mdWrap.className = 'fp-md-wrap';
    mdWrap.__fpMarkdownLive = true;
    const imgWrap = doc.createElement('div');
    imgWrap.className = 'fp-image-wrap';
    imgWrap.__fpImageDispose = vi.fn();
    modal.querySelector('.fp-body').append(mdWrap, imgWrap);

    await preview.switchDockContext(null, null);
    expect(preview._test.dockCacheKeys()).toContain('local\u0000' + INSTANCE + '\u0000@0');
    expect(imgWrap.__fpImageDispose).not.toHaveBeenCalled();
    expect(mdWrap.__fpMarkdownLive).toBe(true);

    await preview.switchDockContext('local', '@0', INSTANCE);
    expect(doc.querySelector('.fp-dock-panels > .fp-modal')).toBe(modal);
    expect(imgWrap.__fpImageDispose).not.toHaveBeenCalled();
    expect(mdWrap.__fpMarkdownLive).toBe(true);
  });

  it('exposes PC-synced file and block tabs on mobile (390px) via overlay drawer without mutating desktop prefs', async () => {
    const { win, doc, preview } = setup({ context: null, width: 390 });
    win.MobileUI = { isMobile: () => true };
    const fileKey = preview._test.dockStateKey('local', '@0', INSTANCE);
    const prefsKey = 'anymux_dock_prefs_v1';
    const savedDesktop = JSON.stringify({
      version: 1,
      tabs: [{ path: '/tmp/mobile-doc.md', paneId: '%1', unread: true }],
      activePath: '/tmp/mobile-doc.md',
      width: 520,
      hidden: false,
    });
    const savedPrefs = JSON.stringify({
      ['local\u0000' + INSTANCE + '\u0000@0']: { hidden: false, width: 520, updatedAt: Date.now() },
    });
    win.localStorage.setItem(fileKey, savedDesktop);
    win.localStorage.setItem(prefsKey, savedPrefs);

    const dockChangedEvents = [];
    win.addEventListener('anymux-dock-tabs-changed', (ev) => dockChangedEvents.push(ev.detail));

    await preview.switchDockContext('local', '@0', INSTANCE);
    expect(doc.querySelector('.mobile-header .fp-mobile-dock-trigger')).toBeNull();
    expect(doc.querySelector('.mobile-header .fp-mobile-edge-handle')).toBeNull();
    const trigger = doc.querySelector('.fp-mobile-edge-handle');
    expect(trigger).not.toBeNull();
    expect(trigger.parentNode).toBe(doc.body);
    expect(trigger.classList.contains('is-empty')).toBe(false);
    expect(trigger.getAttribute('aria-label')).toContain('文档与预览');
    expect(trigger.getAttribute('aria-label')).not.toContain('侧栏');
    expect(trigger.querySelector('.fp-edge-count')?.textContent).toBe('1');
    expect(trigger.querySelector('.fp-edge-icon svg')?.getAttribute('data-icon')).toBe('file-text');
    expect(trigger.classList.contains('has-unread')).toBe(true);
    expect(doc.querySelector('.fp-dock')).toBeNull();
    expect(dockChangedEvents.at(-1)).toEqual({ count: 1, unread: true, open: false });

    // Tapping right-edge handle opens overlay drawer and hydrates the deferred file tab without sidebar/promote chrome
    trigger.click();
    const drawer = doc.querySelector('.fp-dock.fp-dock-mobile-drawer');
    expect(drawer).not.toBeNull();
    expect(drawer.querySelector('.fp-mobile-drawer-promote')).toBeNull();
    expect(drawer.querySelector('.fp-mobile-drawer-title')).toBeNull();
    expect(drawer.querySelector('.fp-mobile-drawer-close')?.textContent).toContain('终端');
    expect(drawer.querySelector('.fp-mobile-drawer-close svg')?.getAttribute('data-icon')).toBe('chevron-left');
    expect(tabNames(doc)).toEqual(['mobile-doc.md']);

    // Closing drawer returns to terminal without clobbering desktop width/hidden prefs
    drawer.querySelector('.fp-mobile-drawer-close').click();
    expect(doc.querySelector('.fp-dock.fp-dock-mobile-drawer')).toBeNull();
    const storedAfter = JSON.parse(win.localStorage.getItem(fileKey));
    expect(storedAfter.width).toBe(520);
    expect(storedAfter.hidden).toBe(false);

    // openDockTab / closeDockTab API works seamlessly for unified mobile switcher
    const listed = preview.listDockTabs();
    expect(listed).toHaveLength(1);
    expect(preview.openDockTab(listed[0].tabId)).toBe(true);
    expect(preview.isMobileDrawerOpen()).toBe(true);
    preview.closeDockTab(listed[0].tabId);
    expect(preview.listDockTabs()).toHaveLength(0);
    // Closing the last tab returns the edge handle to empty state (still mounted in mobile terminal mode)
    const emptyHandle = doc.querySelector('.fp-mobile-edge-handle');
    expect(emptyHandle).not.toBeNull();
    expect(emptyHandle.classList.contains('is-empty')).toBe(true);
  });

  it('sets __anymuxDockDrag without writing text/plain when dragging a dock tab', async () => {
    const { win, doc, preview } = setup();
    await dockFile(preview, '/tmp/drag-me.md');
    const tabItem = doc.querySelector('.fp-dock-tab-item');
    const storedData = new Map();
    const dragEvent = new win.Event('dragstart', { bubbles: true, cancelable: true });
    dragEvent.dataTransfer = {
      effectAllowed: '',
      setData: (type, val) => storedData.set(type, val),
    };
    tabItem.dispatchEvent(dragEvent);

    expect(win.__anymuxDockDrag).toMatchObject({
      kind: 'dock-tab',
      tabType: 'file',
      richKind: 'doc',
      payload: { path: '/tmp/drag-me.md' },
    });
    expect(storedData.has('text/plain')).toBe(false);
    expect(storedData.has('application/x-anymux-tab')).toBe(true);

    tabItem.dispatchEvent(new win.Event('dragend', { bubbles: true }));
    expect(win.__anymuxDockDrag).toBeNull();
  });

  it('keeps mobile dock preview drawer full-width and omits top-left back button unless drilling down a directory', () => {
    const mobileFilesCss = fs.readFileSync('plugins/files/client/css/mobile-files.css', 'utf8');
    const workspaceFilesCss = fs.readFileSync('plugins/files/client/css/file-preview-workspace.css', 'utf8');

    expect(workspaceFilesCss).toMatch(/\.fp-overlay\.fp-side\.fp-dock\.fp-dock-mobile-drawer\s*\{[^}]*max-width:\s*100vw/);
    expect(workspaceFilesCss).toMatch(/\.fp-overlay\.fp-side\.fp-dock\.fp-dock-mobile-drawer\s*\{[^}]*z-index:\s*var\(--z-mobile-drawer,\s*12000\)/);
    expect(workspaceFilesCss).toMatch(/\.fp-overlay\.fp-side\.fp-dock\.fp-dock-mobile-drawer\s*\{[^}]*border-left:\s*0/);
    expect(workspaceFilesCss).toMatch(/\.fp-overlay\.fp-side\.fp-dock\.fp-dock-mobile-drawer:not\(\.fp-has-back\)\s+\.fp-header\s+\.fp-btn-back\s*\{\s*display:\s*none;\s*\}/);
    expect(workspaceFilesCss).toMatch(/\.fp-overlay\.fp-side\.fp-dock\.fp-dock-mobile-drawer\s*\{[^}]*backdrop-filter:\s*blur\(/);
    expect(workspaceFilesCss).toMatch(/\.fp-dock\.fp-dock-mobile-drawer\s+:is\(\.fp-mobile-drawer-bar,\s*\.fp-dock-tabs\)\s*\{\s*background:\s*transparent;\s*\}/);

    expect(mobileFilesCss).toMatch(/\.fp-overlay\.fp-side\.fp-dock\.fp-dock-mobile-drawer:not\(\.fp-has-back\)\s+\.fp-header\s+\.fp-btn-back\s*\{\s*display:\s*none;\s*\}/);
    expect(mobileFilesCss).toMatch(/\.fp-overlay\.fp-side\.fp-dock\.fp-dock-mobile-drawer\.fp-has-back\s+\.fp-header\s+\.fp-btn-back\s*\{[^}]*white-space:\s*nowrap/);
    expect(mobileFilesCss).toMatch(/\.fp-header\s+\.fp-btn-back\s*\{[^}]*white-space:\s*nowrap/);

    const filesCss = fs.readFileSync('plugins/files/client/css/files.css', 'utf8');
    expect(filesCss).toMatch(/\.fp-dock\.fp-dock-mobile-drawer\s*\{[^}]*z-index:\s*var\(--z-mobile-drawer,\s*12000\)/);
    expect(filesCss).toMatch(/\.fp-dock\.fp-dock-mobile-drawer-closing\s*\{[^}]*z-index:\s*var\(--z-mobile-drawer,\s*12000\)/);
    expect(filesCss).toContain('.fp-dock.fp-dock-mobile-drawer-closing');
    expect(filesCss).toContain('.fp-dock.fp-dock-desktop-closing');
    expect(filesCss).toContain('@keyframes fp-restore-in');
    expect(filesCss).toMatch(/body\.fp-mobile-drawer-open\s+\.ms-app\s*\{\s*transform:\s*translate3d\(-12%,\s*0,\s*0\);\s*\}/);
    expect(filesCss).not.toMatch(/body\.fp-mobile-drawer-open\s+\.ms-app\s*\{[^}]*opacity:\s*0\./);
    expect(filesCss).toMatch(/\.fp-dock\.fp-dock-mobile-drawer\s*\{[^}]*contain:\s*layout style paint;/);
    expect(filesCss).toMatch(/\.fp-dock\.fp-dock-mobile-drawer\s*\{[^}]*will-change:\s*transform;/);
    expect(filesCss).not.toContain('will-change: clip-path');
    expect(filesCss).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*body\.fp-mobile-drawer-open\s+\.ms-app\s*\{\s*transform:\s*none;\s*opacity:\s*1;\s*\}/);
    expect(workspaceFilesCss).toContain('.fp-overlay.fp-side.fp-dock.fp-dock-mobile-drawer-closing');
    expect(workspaceFilesCss).toContain('.fp-overlay.fp-side.fp-dock:is(.fp-dock-mobile-drawer, .fp-dock-mobile-drawer-closing) .fp-dock-tab-item.active');
    expect(workspaceFilesCss).toContain('border-radius: 999px;');
    expect(workspaceFilesCss).toContain('blur(10px) saturate(145%)');
    expect(mobileFilesCss).toContain('.fp-overlay.fp-side.fp-dock.fp-dock-mobile-drawer-closing');
    expect(mobileFilesCss).toContain('.fp-overlay.fp-side.fp-dock.fp-dock-mobile-drawer.fp-mode-dir .fp-actions .fp-btn-more');
    expect(filesCss).toContain('right: env(safe-area-inset-right, 0px);');
    expect(filesCss).toContain('.fp-mobile-edge-handle::before');
    expect(filesCss).toContain('opacity: 0.56;');
    expect(filesCss).toContain('body.fp-mobile-drawer-closing .fp-mobile-edge-handle');
    expect(filesCss).toContain('body:has(#ms-mobile-workspace-sheet:not([hidden])) .fp-mobile-edge-handle');
    expect(filesCss).toContain('body:has(.notification-mobile-sheet) .fp-mobile-edge-handle');
    expect(filesCss).toContain('body:has(.seam-mobile-pane-drawer:not([hidden])) .fp-mobile-edge-handle');
    expect(filesCss).toContain('body:has(.wb-workbench-menu[open]) .fp-mobile-edge-handle');
    expect(filesCss).toContain('body:has(.seam-context-menu:not([hidden])) .fp-mobile-edge-handle');
  });

  it('animates mobile dock drawer with pure GPU transform anchored at cached _edgeYPercent (zero clip-path / zero forced reflow / zero .ms-app opacity), handle spring-back, and clean cancel on reopen', async () => {
    const mobileCtx = setup({ context: null, width: 390 });
    const { win: mWin, doc: mDoc, preview: mPreview } = mobileCtx;
    let mReduced = false;
    mWin.matchMedia = (q) => ({ matches: q.includes('prefers-reduced-motion') ? mReduced : false });
    const mAnims = [];
    mWin.HTMLElement.prototype.animate = function (keyframes, options) {
      const anim = { el: this, keyframes, options, onfinish: null, oncancel: null, cancel: vi.fn() };
      mAnims.push(anim);
      return anim;
    };

    const mSaved = JSON.stringify({
      version: 1,
      tabs: [{ path: '/tmp/one.md', paneId: '%1' }, { path: '/tmp/two.md', paneId: '%1' }],
      activePath: '/tmp/one.md',
      hidden: false,
    });
    mWin.localStorage.setItem('anymux_mobile_edge_y_v1', '30');
    mWin.localStorage.setItem(mPreview._test.dockStateKey('local', '@0', INSTANCE), mSaved);
    await mPreview.switchDockContext('local', '@0', INSTANCE);

    const msApp = mDoc.querySelector('.ms-app');
    const trigger = mDoc.querySelector('.fp-mobile-edge-handle');
    expect(trigger).not.toBeNull();
    expect(trigger.querySelector('.fp-edge-icon svg')?.getAttribute('data-icon')).toBe('file-text');
    const rectSpy = vi.fn(() => ({ top: 240, bottom: 298, left: 358, right: 390, width: 32, height: 58 }));
    trigger.getBoundingClientRect = rectSpy;

    // 768 * 0.30 = 230.4 -> round 230; originY = 230 + 29 = 259 (computed from _edgeYPercent with ZERO getBoundingClientRect reflow)
    trigger.click();
    const drawer = mDoc.querySelector('.fp-dock.fp-dock-mobile-drawer');
    expect(drawer).not.toBeNull();
    expect(mDoc.body.classList.contains('fp-mobile-drawer-open')).toBe(true);
    expect(rectSpy).not.toHaveBeenCalled();
    expect(mAnims).toHaveLength(2);
    expect(mAnims[0].el).toBe(drawer);
    expect(mAnims[0].keyframes[0]).toEqual({ transform: 'translate3d(100%, 0, 0) scale(0.88)' });
    expect(mAnims[0].keyframes[1]).toEqual({ transform: 'translate3d(0, 0, 0) scale(1)' });
    expect(mAnims[0].keyframes[0].clipPath).toBeUndefined();
    expect(mAnims[0].keyframes[0].opacity).toBeUndefined();
    expect(drawer.style.transformOrigin).toBe('100% 259px');
    expect(mAnims[1].el).toBe(msApp);
    expect(mAnims[1].keyframes[0]).toEqual({ transform: 'translate3d(0, 0, 0)' });
    expect(mAnims[1].keyframes[1]).toEqual({ transform: 'translate3d(-12%, 0, 0)' });

    // Switching dock tab while drawer is already open must not replay release or parallax
    const tabs = mPreview.listDockTabs();
    expect(mPreview.openDockTab(tabs[1].tabId)).toBe(true);
    expect(mAnims).toHaveLength(2);

    // Closing drawer via touch < 终端 synchronously clears .fp-dock-mobile-drawer and fp-mobile-drawer-open without focusing handle or calling getBoundingClientRect
    mDoc.querySelector('.fp-mobile-drawer-close').click();
    expect(rectSpy).not.toHaveBeenCalled();
    expect(mDoc.activeElement).not.toBe(trigger);
    expect(mDoc.querySelector('.fp-dock.fp-dock-mobile-drawer')).toBeNull();
    expect(mDoc.body.classList.contains('fp-mobile-drawer-open')).toBe(false);
    expect(mDoc.body.classList.contains('fp-mobile-drawer-closing')).toBe(true);
    const closingDrawer = mDoc.querySelector('.fp-dock.fp-dock-mobile-drawer-closing');
    expect(closingDrawer).not.toBeNull();
    expect(mAnims).toHaveLength(4);
    expect(mAnims[2].el).toBe(closingDrawer);
    expect(mAnims[2].keyframes[0]).toEqual({ transform: 'translate3d(0, 0, 0) scale(1)' });
    expect(mAnims[2].keyframes[1]).toEqual({ transform: 'translate3d(100%, 0, 0) scale(0.88)' });
    expect(mAnims[2].keyframes[1].clipPath).toBeUndefined();
    expect(mAnims[2].keyframes[1].opacity).toBeUndefined();
    expect(mAnims[3].el).toBe(msApp);
    expect(mAnims[3].keyframes[0]).toEqual({ transform: 'translate3d(-12%, 0, 0)' });
    expect(mAnims[3].keyframes[1]).toEqual({ transform: 'translate3d(0, 0, 0)' });
    mAnims[2].onfinish();
    expect(mDoc.body.classList.contains('fp-mobile-drawer-closing')).toBe(false);
    expect(mDoc.querySelector('.fp-dock.fp-dock-mobile-drawer-closing')).toBeNull();
    expect(closingDrawer.isConnected).toBe(false);
    // Handle springs back onto right edge after collapse finishes
    expect(mAnims).toHaveLength(5);
    expect(mAnims[4].el).toBe(trigger);

    // Reopening mid-close cancels BOTH drawer exit and .ms-app parallax animations cleanly
    trigger.click();
    expect(mAnims).toHaveLength(7);
    mDoc.querySelector('.fp-mobile-drawer-close').click();
    expect(mAnims).toHaveLength(9);
    const exitDrawerCancel = mAnims[7].cancel;
    const exitParallaxCancel = mAnims[8].cancel;
    trigger.click();
    expect(exitDrawerCancel).toHaveBeenCalledTimes(1);
    expect(exitParallaxCancel).toHaveBeenCalledTimes(1);
    expect(mDoc.body.classList.contains('fp-mobile-drawer-closing')).toBe(false);
    expect(mDoc.querySelector('.fp-dock.fp-dock-mobile-drawer')).not.toBeNull();
    expect(mDoc.querySelector('.fp-dock.fp-dock-mobile-drawer-closing')).toBeNull();

    // Keyboard Escape close DOES restore focus to handle for keyboard accessibility
    mDoc.querySelector('.fp-dock.fp-dock-mobile-drawer').dispatchEvent(
      new mWin.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    expect(mDoc.activeElement).toBe(trigger);

    // Reduced motion skips close animations synchronously
    trigger.click();
    mReduced = true;
    const beforeReduced = mAnims.length;
    mDoc.querySelector('.fp-mobile-drawer-close').click();
    expect(mAnims).toHaveLength(beforeReduced);
    expect(mDoc.querySelector('.fp-dock.fp-dock-mobile-drawer-closing')).toBeNull();

    // Desktop right dock animates enter and floated exit with synchronously visible restore pill
    const desktopCtx = setup({ width: 1440 });
    const { win: dWin, doc: dDoc, preview: dPreview } = desktopCtx;
    dWin.matchMedia = () => ({ matches: false });
    const dAnims = [];
    dWin.HTMLElement.prototype.animate = function (keyframes, options) {
      const anim = { el: this, keyframes, options, onfinish: null, oncancel: null, cancel: vi.fn() };
      dAnims.push(anim);
      return anim;
    };
    await dockFile(dPreview, '/tmp/desktop-doc.md');
    const desktopDock = dDoc.querySelector('.fp-dock');
    expect(desktopDock).not.toBeNull();
    expect(dAnims).toHaveLength(1);
    expect(dAnims[0].keyframes[0].transform).toBe('translate3d(28px, 0, 0)');

    desktopDock.getBoundingClientRect = () => ({ top: 44, left: 960, width: 480, height: 700, right: 1440, bottom: 744 });
    dDoc.querySelector('.fp-btn-placement').click();
    expect(dDoc.body.classList.contains('fp-side-open')).toBe(false);
    expect(dDoc.querySelector('.fp-dock-restore')).not.toBeNull();
    expect(desktopDock.classList.contains('fp-dock-desktop-closing')).toBe(true);
    expect(desktopDock.style.position).toBe('fixed');
    expect(dAnims).toHaveLength(2);
    expect(dAnims[1].keyframes[1].transform).toBe('translate3d(28px, 0, 0)');

    dAnims[1].onfinish();
    expect(desktopDock.classList.contains('fp-dock-desktop-closing')).toBe(false);
    expect(desktopDock.style.position).toBe('');
    expect(desktopDock.isConnected).toBe(false);
  });

  it('registers mobile dock drawer with AnymuxBackStack on open and unwinds cleanly on popstate or UI close', async () => {
    const mobileCtx = setup({ context: null, width: 390 });
    const { win, doc, preview } = mobileCtx;
    const stack = [];
    const backPush = vi.fn((entry) => {
      const idx = stack.findIndex((e) => e.id === entry.id);
      if (idx >= 0) stack.splice(idx, 1);
      stack.push(entry);
    });
    const backRemove = vi.fn((id) => {
      const idx = stack.findIndex((e) => e.id === id);
      if (idx >= 0) stack.splice(idx, 1);
    });
    win.AnymuxBackStack = { push: backPush, remove: backRemove };

    const saved = JSON.stringify({
      version: 1,
      tabs: [{ path: '/tmp/one.md', paneId: '%1' }],
      activePath: '/tmp/one.md',
      hidden: false,
    });
    win.localStorage.setItem(preview._test.dockStateKey('local', '@0', INSTANCE), saved);
    await preview.switchDockContext('local', '@0', INSTANCE);

    // Open mobile drawer via right-edge handle -> pushes fp-mobile-drawer at level 1
    doc.querySelector('.fp-mobile-edge-handle').click();
    expect(preview.isMobileDrawerOpen()).toBe(true);
    expect(backPush).toHaveBeenCalledWith(expect.objectContaining({ id: 'fp-mobile-drawer', level: 1 }));

    // System back (popstate) closes mobile drawer without looping history.back()
    backRemove.mockClear();
    const entry = stack.find((e) => e.id === 'fp-mobile-drawer');
    expect(entry).toBeTruthy();
    entry.onBack({ source: 'popstate', id: 'fp-mobile-drawer' });
    expect(preview.isMobileDrawerOpen()).toBe(false);
    expect(doc.querySelector('.fp-dock.fp-dock-mobile-drawer')).toBeNull();
    expect(backRemove).toHaveBeenCalledWith('fp-mobile-drawer', { fromPopstate: true });

    // Reopen and close via UI "< 终端" button -> removes with fromPopstate: false
    backRemove.mockClear();
    doc.querySelector('.fp-mobile-edge-handle').click();
    expect(preview.isMobileDrawerOpen()).toBe(true);
    doc.querySelector('.fp-mobile-drawer-close').click();
    expect(preview.isMobileDrawerOpen()).toBe(false);
    expect(backRemove).toHaveBeenCalledWith('fp-mobile-drawer', { fromPopstate: false });
  });

  it('mounts empty-state .fp-mobile-edge-handle with idle fade, Y drag persistence/clamping, pull-left gesture, and auto-hide CSS', async () => {
    vi.useFakeTimers();
    try {
      const { win, doc, preview } = setup({ context: null, width: 390 });
      win.MobileUI = { isMobile: () => true };
      Object.defineProperty(win, 'innerHeight', { value: 844, configurable: true });
      win.fetch = vi.fn((url) => {
        if (String(url).includes('/api/files/list')) {
          return Promise.resolve({
            status: 200,
            json: () => Promise.resolve({
              success: true,
              data: { absPath: '/repo', parent: '/', entries: [], truncated: false },
            }),
          });
        }
        return Promise.resolve({
          status: 200,
          json: () => Promise.resolve({ success: true, data: { absPath: '/repo', isDirectory: true, mtimeMs: 1, size: 0 } }),
        });
      });

      await preview.switchDockContext('local', '@0', INSTANCE);
      const handle = doc.querySelector('.fp-mobile-edge-handle');
      expect(handle).not.toBeNull();
      expect(handle.parentNode).toBe(doc.body);
      expect(doc.querySelector('.mobile-header .fp-mobile-edge-handle')).toBeNull();
      expect(handle.classList.contains('is-empty')).toBe(true);
      expect(handle.querySelector('.fp-edge-count').hidden).toBe(true);
      expect(handle.style.top).toBe('56%');
      expect(handle.classList.contains('is-idle')).toBe(false);

      // Fades to idle after 3 seconds without interaction
      vi.advanceTimersByTime(3000);
      expect(handle.classList.contains('is-idle')).toBe(true);

      // Empty-state handle uses folder icon (non-empty switches to file-text)
      expect(handle.querySelector('.fp-edge-icon svg')?.getAttribute('data-icon')).toBe('folder');

      // Clamping honors both 18%-72% range and top>=64px / bottom>=72px bounds
      expect(preview._test.clampEdgeYPercent(5, 844, 48)).toBe(18);
      expect(preview._test.clampEdgeYPercent(95, 844, 48)).toBe(72);
      expect(preview._test.clampEdgeYPercent(10, 320, 56)).toBe(20);
      expect(preview._test.clampEdgeYPercent(90, 320, 56)).toBe(60);

      // Vertical drag repositions Y, persists to localStorage, and does not open drawer
      handle.getBoundingClientRect = () => ({ top: 472, left: 366, width: 24, height: 48, right: 390, bottom: 520 });
      const mkPtr = (type, init) => Object.assign(new win.Event(type, { bubbles: true, cancelable: true }), init);
      handle.dispatchEvent(mkPtr('pointerdown', { clientX: 380, clientY: 480, pointerId: 1, button: 0 }));
      expect(handle.classList.contains('is-idle')).toBe(false);
      win.dispatchEvent(mkPtr('pointermove', { clientX: 380, clientY: 320, pointerId: 1 }));
      expect(handle.classList.contains('is-dragging')).toBe(true);
      win.dispatchEvent(mkPtr('pointerup', { clientX: 380, clientY: 320, pointerId: 1 }));
      expect(handle.classList.contains('is-dragging')).toBe(false);
      const savedY = Number(win.localStorage.getItem('anymux_mobile_edge_y_v1'));
      expect(savedY).toBeGreaterThanOrEqual(18);
      expect(savedY).toBeLessThanOrEqual(72);
      expect(savedY).toBeLessThan(56);
      expect(preview.isMobileDrawerOpen()).toBe(false);

      // Pull-left >= 28px opens mobile drawer and loads current directory in empty state
      handle.dispatchEvent(mkPtr('pointerdown', { clientX: 384, clientY: 340, pointerId: 2, button: 0 }));
      win.dispatchEvent(mkPtr('pointermove', { clientX: 350, clientY: 342, pointerId: 2 }));
      expect(handle.classList.contains('is-pulling')).toBe(true);
      win.dispatchEvent(mkPtr('pointerup', { clientX: 348, clientY: 342, pointerId: 2 }));
      await vi.runOnlyPendingTimersAsync();
      expect(preview.isMobileDrawerOpen()).toBe(true);
      expect(doc.querySelector('.fp-dock.fp-dock-mobile-drawer')).not.toBeNull();
      expect(doc.querySelector('.fp-overlay:not(.fp-side)')).toBeNull();

      // Verify CSS rules for right-edge handle z-index, auto-hide, glass, and reduced motion
      const filesCss = fs.readFileSync('plugins/files/client/css/files.css', 'utf8');
      const workspaceCss = fs.readFileSync('plugins/files/client/css/file-preview-workspace.css', 'utf8');
      expect(filesCss).toContain('.fp-mobile-edge-handle');
      expect(filesCss).toMatch(/z-index:\s*var\(--z-mobile-edge-handle,\s*32\)/);
      expect(filesCss).toContain('touch-action: none');
      expect(filesCss).toContain('html.mobile-keyboard-open .fp-mobile-edge-handle');
      expect(filesCss).toContain('body.fp-mobile-drawer-open .fp-mobile-edge-handle');
      expect(filesCss).toContain('body:has(.wb-sel-overlay:not([hidden])) .fp-mobile-edge-handle');
      expect(filesCss).toContain('body:has(.ms-app:not(.mode-terminal)) .fp-mobile-edge-handle');
      expect(workspaceCss).toContain('.fp-mobile-edge-handle');
    } finally {
      vi.useRealTimers();
    }
  });

  it('browses directories and files in-place inside .fp-dock-mobile-drawer with 3-step BackStack, scroll restore, upload, closeMobileDrawer, and no fp-side-open leak', async () => {
    const flush = () => new Promise((r) => setTimeout(r, 0));
    const { win, doc, preview } = setup({ context: null, width: 390 });
    win.MobileUI = { isMobile: () => true };
    const stack = [];
    win.AnymuxBackStack = {
      push: vi.fn((entry) => {
        const idx = stack.findIndex((e) => e.id === entry.id);
        if (idx >= 0) stack.splice(idx, 1);
        stack.push(entry);
      }),
      remove: vi.fn((id) => {
        const idx = stack.findIndex((e) => e.id === id);
        if (idx >= 0) stack.splice(idx, 1);
      }),
    };
    const uploads = [];
    win.TerminalUpload = {
      uploadName: (f) => f.name,
      upload: vi.fn((serverId, file, name) => {
        uploads.push({ serverId, name });
        return Promise.resolve('/tmp/uploads/' + name);
      }),
    };
    win.fetch = vi.fn((url) => {
      const parsed = new URL(String(url), 'https://panel.test/');
      const path = parsed.searchParams.get('path') || '.';
      if (parsed.pathname.endsWith('/api/files/list')) {
        if (path === '.' || path === '/repo') {
          return Promise.resolve({
            status: 200,
            json: () => Promise.resolve({
              success: true,
              data: {
                absPath: '/repo',
                parent: '/',
                entries: [
                  { name: 'src', type: 'dir', size: 0, mtime: 10 },
                  { name: 'README.md', type: 'file', size: 120, mtime: 20 },
                ],
                truncated: false,
              },
            }),
          });
        }
        if (path === '/repo/src') {
          return Promise.resolve({
            status: 200,
            json: () => Promise.resolve({
              success: true,
              data: {
                absPath: '/repo/src',
                parent: '/repo',
                entries: [{ name: 'app.js', type: 'file', size: 80, mtime: 30 }],
                truncated: false,
              },
            }),
          });
        }
      }
      if (parsed.pathname.endsWith('/api/files/info')) {
        return Promise.resolve({
          status: 200,
          json: () => Promise.resolve({
            success: true,
            data: { absPath: path, isText: true, size: 80, mtimeMs: 30 },
          }),
        });
      }
      if (parsed.pathname.endsWith('/api/files/content')) {
        return Promise.resolve({
          status: 200,
          json: () => Promise.resolve({ success: true, data: { content: 'console.log(1);', language: 'javascript' } }),
        });
      }
      return Promise.resolve({ status: 404, json: () => Promise.resolve({ success: false }) });
    });

    await preview.switchDockContext('local', '@0', INSTANCE);
    await preview.openMobileDirInDock('.', '%1', { source: { serverId: 'local', paneId: '%1' } });
    const drawer = doc.querySelector('.fp-dock.fp-dock-mobile-drawer');
    expect(drawer).not.toBeNull();
    expect(doc.querySelector('.fp-overlay:not(.fp-side)')).toBeNull();
    expect(drawer.classList.contains('fp-mode-dir')).toBe(true);
    expect(drawer.classList.contains('fp-has-back')).toBe(false);
    // Single-row mobile path bar + directory upload button with upload icon
    const headerCrumb = drawer.querySelector('.fp-header-dir-crumb');
    expect(headerCrumb).not.toBeNull();
    expect(headerCrumb.hidden).toBe(false);
    const uploadBtn = drawer.querySelector('.fp-btn-upload');
    expect(uploadBtn).not.toBeNull();
    expect(uploadBtn.hidden).toBe(false);
    expect(uploadBtn.querySelector('svg')?.getAttribute('data-icon')).toBe('upload');
    // Dock tab uses 16px linear folder icon
    expect(drawer.querySelector('.fp-dock-tab svg')?.getAttribute('data-icon')).toBe('folder');
    expect(drawer.querySelector('.fp-dock-tab svg')?.getAttribute('width')).toBe('16');

    // Directory upload triggers TerminalUpload.upload
    const uploaded = await preview._test.uploadFilesForDirectory([{ name: 'spec.txt' }], '/repo', '%1', { serverId: 'local', paneId: '%1' });
    expect(uploaded).toEqual(['/tmp/uploads/spec.txt']);
    expect(uploads).toEqual([{ serverId: 'local', name: 'spec.txt' }]);

    // Drill down into /repo/src preserving /repo scrollTop = 180
    const dirBody = drawer.querySelector('.fp-body');
    dirBody.scrollTop = 180;
    drawer.querySelector('.fp-dir-row[data-fp-dir-path="/repo/src"]').click();
    await flush();
    expect(doc.querySelector('.fp-overlay:not(.fp-side)')).toBeNull();
    expect(drawer.classList.contains('fp-has-back')).toBe(true);
    expect(drawer.querySelector('.fp-btn-back svg')?.getAttribute('data-icon')).toBe('chevron-left');
    expect(drawer.querySelector('.fp-title').textContent).toBe('src');

    // Open file /repo/src/app.js preserving /repo/src scrollTop = 260
    dirBody.scrollTop = 260;
    drawer.querySelector('.fp-dir-row[data-fp-dir-path="/repo/src/app.js"]').click();
    await flush();
    expect(doc.querySelector('.fp-overlay:not(.fp-side)')).toBeNull();
    expect(drawer.classList.contains('fp-has-back')).toBe(true);
    expect(drawer.querySelector('.fp-title').textContent).toBe('app.js');

    // Back #1 (popstate): file -> /repo/src dir with scrollTop restored to 260
    stack.find((e) => e.id === 'fp-mobile-drawer').onBack({ source: 'popstate', id: 'fp-mobile-drawer' });
    await flush();
    expect(preview.isMobileDrawerOpen()).toBe(true);
    expect(drawer.classList.contains('fp-mode-dir')).toBe(true);
    expect(drawer.querySelector('.fp-title').textContent).toBe('src');
    expect(drawer.querySelector('.fp-body').scrollTop).toBe(260);

    // Back #2 (popstate): /repo/src -> /repo dir with scrollTop restored to 180
    stack.find((e) => e.id === 'fp-mobile-drawer').onBack({ source: 'popstate', id: 'fp-mobile-drawer' });
    await flush();
    expect(preview.isMobileDrawerOpen()).toBe(true);
    expect(drawer.querySelector('.fp-title').textContent).toBe('repo');
    expect(drawer.querySelector('.fp-body').scrollTop).toBe(180);
    expect(drawer.classList.contains('fp-has-back')).toBe(false);

    // Back #3 (popstate): root dir -> close drawer back to terminal
    stack.find((e) => e.id === 'fp-mobile-drawer').onBack({ source: 'popstate', id: 'fp-mobile-drawer' });
    expect(preview.isMobileDrawerOpen()).toBe(false);
    expect(doc.querySelector('.fp-dock.fp-dock-mobile-drawer')).toBeNull();

    // closeMobileDrawer() public API closes open drawer cleanly and returns false when already closed
    await preview.openMobileDirInDock('.', '%1', { source: { serverId: 'local', paneId: '%1' } });
    expect(preview.isMobileDrawerOpen()).toBe(true);
    expect(preview.closeMobileDrawer()).toBe(true);
    expect(preview.isMobileDrawerOpen()).toBe(false);
    expect(preview.closeMobileDrawer()).toBe(false);

    // Closing a modal preview while mobile dock overlay exists in background must NOT add fp-side-open
    await preview.openFile('/repo/src/app.js', '%1');
    preview.close();
    expect(doc.body.classList.contains('fp-side-open')).toBe(false);
  });

  it('keeps the active dock tab scrolled into horizontal view across tab switches, tab closes, drawer reopen, rAF layout settle, and resize', async () => {
    const { win, doc, preview } = setup({ context: null, width: 390 });
    win.MobileUI = { isMobile: () => true };
    win.matchMedia = () => ({ matches: false });

    const rafQueue = [];
    win.requestAnimationFrame = vi.fn((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    win.cancelAnimationFrame = vi.fn((id) => {
      if (id > 0 && id <= rafQueue.length) rafQueue[id - 1] = null;
    });
    const flushRaf = () => {
      while (rafQueue.length) {
        const cb = rafQueue.shift();
        if (typeof cb === 'function') cb(16);
      }
    };

    const files = Array.from({ length: 8 }, (_, i) => ({ path: `/tmp/file-${i}.md`, paneId: '%1' }));
    win.localStorage.setItem(
      preview._test.dockStateKey('local', '@0', INSTANCE),
      JSON.stringify({ version: 1, tabs: files, activePath: '/tmp/file-0.md', hidden: false }),
    );
    await preview.switchDockContext('local', '@0', INSTANCE);

    // Open mobile drawer once to mount .fp-dock-tabs, then wire realistic overflow geometry (8 × 140px = 1120px in 280px viewport)
    doc.querySelector('.fp-mobile-edge-handle').click();
    const tabsEl = doc.querySelector('.fp-dock-tabs');
    expect(tabsEl).not.toBeNull();

    let viewWidth = 280;
    const scrollCalls = [];
    Object.defineProperty(tabsEl, 'clientWidth', { get: () => viewWidth, configurable: true });
    Object.defineProperty(tabsEl, 'scrollWidth', {
      get: () => tabsEl.querySelectorAll('.fp-dock-tab-item').length * 140,
      configurable: true,
    });
    tabsEl.scrollTo = vi.fn(({ left, behavior }) => {
      scrollCalls.push({ left, behavior });
      tabsEl.scrollLeft = left;
    });
    const scrollIntoViewSpy = vi.fn();
    win.HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;
    const origGetRect = win.HTMLElement.prototype.getBoundingClientRect;
    win.HTMLElement.prototype.getBoundingClientRect = function () {
      if (this === tabsEl) {
        return { left: 80, right: 80 + viewWidth, top: 760, bottom: 812, width: viewWidth, height: 52 };
      }
      if (this.classList && this.classList.contains('fp-dock-tab-item') && this.parentElement === tabsEl) {
        const idx = Array.prototype.indexOf.call(tabsEl.children, this);
        const left = 80 + idx * 140 - tabsEl.scrollLeft;
        return { left, right: left + 140, top: 768, bottom: 804, width: 140, height: 36 };
      }
      return origGetRect.call(this);
    };

    const dockTabs = preview.listDockTabs();
    expect(dockTabs).toHaveLength(8);
    tabsEl.scrollLeft = 0;
    scrollCalls.length = 0;

    // 1. Switching to far-right off-screen tab (#7) smoothly scrolls it into horizontal view without calling scrollIntoView
    expect(preview.openDockTab(dockTabs[7].tabId)).toBe(true);
    expect(scrollIntoViewSpy).not.toHaveBeenCalled();
    expect(scrollCalls.at(-1)).toEqual({ left: 840, behavior: 'smooth' });
    expect(tabsEl.scrollLeft).toBe(840);

    // 2. Switching back to far-left off-screen tab (#0) smoothly scrolls left to bring it back in view
    scrollCalls.length = 0;
    expect(preview.openDockTab(dockTabs[0].tabId)).toBe(true);
    expect(scrollCalls.at(-1)).toEqual({ left: 0, behavior: 'smooth' });
    expect(tabsEl.scrollLeft).toBe(0);

    // 3. Switching to middle-right tab (#5) centers it cleanly within [0, maxScroll]
    scrollCalls.length = 0;
    expect(preview.openDockTab(dockTabs[5].tabId)).toBe(true);
    // tabLeft = 700, tabWidth = 140, viewW = 280 -> centered target = 700 - (280 - 140)/2 = 630
    expect(scrollCalls.at(-1)).toEqual({ left: 630, behavior: 'smooth' });
    expect(tabsEl.scrollLeft).toBe(630);

    // 4. Closing mobile drawer, resetting scrollLeft to 0, and reopening snaps active tab (#5) instantly (including rAF layout settle when frame 0 width is 0)
    doc.querySelector('.fp-mobile-drawer-close').click();
    tabsEl.scrollLeft = 0;
    scrollCalls.length = 0;
    viewWidth = 0; // simulate pre-layout frame 0
    doc.querySelector('.fp-mobile-edge-handle').click();
    expect(scrollCalls).toHaveLength(0);
    viewWidth = 280; // layout settles before next animation frame
    flushRaf();
    expect(scrollCalls.at(-1)).toEqual({ left: 630, behavior: 'auto' });
    expect(tabsEl.scrollLeft).toBe(630);

    // 5. Closing active tab (#7 at far right while scrolled to 0) activates neighbour (#6) and scrolls it into view
    expect(preview.openDockTab(dockTabs[7].tabId)).toBe(true);
    tabsEl.scrollLeft = 0;
    scrollCalls.length = 0;
    doc.querySelector('.fp-dock-tab-item.active .fp-dock-tab-close').click();
    // 7 tabs remain (width 980, maxScroll = 700); active tab is #6 (tabLeft = 840) -> clamped to 700
    expect(scrollCalls.at(-1)).toEqual({ left: 700, behavior: 'smooth' });
    expect(tabsEl.scrollLeft).toBe(700);

    // 6. Viewport resize / orientationchange re-checks active tab visibility instantaneously
    tabsEl.scrollLeft = 0;
    scrollCalls.length = 0;
    win.dispatchEvent(new win.Event('orientationchange'));
    expect(scrollCalls.at(-1)).toEqual({ left: 700, behavior: 'auto' });
    expect(tabsEl.scrollLeft).toBe(700);

    // 7. CSS guards: horizontal scroll padding, overscroll containment, and non-shrinking mobile tab pills
    const filesCss = fs.readFileSync('plugins/files/client/css/files.css', 'utf8');
    const workspaceCss = fs.readFileSync('plugins/files/client/css/file-preview-workspace.css', 'utf8');
    expect(filesCss).toContain('overscroll-behavior-x: contain;');
    expect(filesCss).toContain('scroll-padding-inline: 12px;');
    expect(filesCss).toContain('flex-shrink: 0;');
    expect(workspaceCss).toContain('overscroll-behavior-x: contain;');
    expect(workspaceCss).toContain('scroll-padding-inline: 12px;');
  });

  it('adds mobile dir copy-path buttons, wires action menu/sub-overlays & dirty editors to mobile back, and protects outline popover z-index', async () => {
    const { win, doc, preview } = setup({ context: null, width: 390 });
    win.MobileUI = { isMobile: () => true };
    const copied = [];
    Object.defineProperty(win.navigator, 'clipboard', {
      value: { writeText: vi.fn(async (text) => { copied.push(text); }) },
      configurable: true,
    });
    const backStack = [];
    const backRemove = vi.fn((id) => {
      const idx = backStack.findIndex((e) => e.id === id);
      if (idx >= 0) backStack.splice(idx, 1);
      return true;
    });
    win.AnymuxBackStack = {
      push: vi.fn((entry) => {
        const idx = backStack.findIndex((e) => e.id === entry.id);
        if (idx >= 0) backStack.splice(idx, 1);
        backStack.push(entry);
        return true;
      }),
      remove: backRemove,
    };

    win.fetch = vi.fn((url) => {
      const u = new URL(String(url), 'https://panel.test/');
      const p = u.searchParams.get('path') || '/repo';
      if (u.pathname.includes('/api/files/info')) {
        if (p.endsWith('.js')) {
          return Promise.resolve({
            status: 200,
            json: () => Promise.resolve({ success: true, data: { isDirectory: false, absPath: p, filename: p.split('/').pop(), isText: true, size: 12, mtimeMs: 1 } }),
          });
        }
        return Promise.resolve({
          status: 200,
          json: () => Promise.resolve({ success: true, data: { isDirectory: true, absPath: p, mtimeMs: 1, size: 0 } }),
        });
      }
      if (u.pathname.includes('/api/files/content')) {
        return Promise.resolve({
          status: 200,
          json: () => Promise.resolve({ success: true, data: { content: 'console.log(1);\n', language: 'javascript', mtimeMs: 1, size: 16 } }),
        });
      }
      return Promise.resolve({
        status: 200,
        json: () => Promise.resolve({
          success: true,
          data: {
            absPath: p,
            parent: '/',
            entries: [
              { name: 'app.js', type: 'file', size: 128, mtime: 1000, unreadable: false },
              { name: 'secret', type: 'file', size: 0, mtime: 1000, unreadable: true },
            ],
            truncated: false,
          },
        }),
      });
    });

    await preview.switchDockContext('local', '@0', INSTANCE);
    await preview.openMobileDirInDock('/repo', '%1');

    // 1. Readable directory row renders .fp-dir-copy-btn; unreadable row does not.
    // Clicking .fp-dir-copy-btn copies fullPath without opening the file.
    const appRow = doc.querySelector('.fp-dir-row[data-fp-dir-path="/repo/app.js"]');
    const unreadableRow = doc.querySelector('.fp-dir-row[data-fp-dir-path="/repo/secret"]');
    expect(appRow).not.toBeNull();
    expect(unreadableRow).not.toBeNull();
    const copyBtn = appRow.querySelector('.fp-dir-copy-btn');
    expect(copyBtn).not.toBeNull();
    expect(unreadableRow.querySelector('.fp-dir-copy-btn')).toBeNull();
    copyBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(copied).toEqual(['/repo/app.js']);
    // Still viewing directory (click stopped propagation)
    expect(doc.querySelector('.fp-dir-list')).not.toBeNull();

    // 2. Open app.js from dir, then open action menu -> pushes L3 fp-action-menu without focusing first item on mobile
    appRow.click();
    const getActiveModal = () => doc.querySelector('.fp-dock-mobile-drawer .fp-modal:not([hidden])');
    await vi.waitFor(() => expect(getActiveModal()?.querySelector('.fp-title')?.textContent).toBe('app.js'));
    const activeModal = getActiveModal();
    const moreBtn = activeModal.querySelector('.fp-btn-more');
    expect(moreBtn).not.toBeNull();
    moreBtn.click();
    expect(doc.querySelector('.fp-menu')).not.toBeNull();
    expect(doc.activeElement).not.toBe(doc.querySelector('.fp-menu-item'));
    expect(win.AnymuxBackStack.push).toHaveBeenCalledWith(expect.objectContaining({
      id: 'fp-action-menu',
      level: 3,
      onBack: expect.any(Function),
    }));

    // Pointer tap (detail: 1) on scrim closes action menu WITHOUT focusing anchor button (no stale focus ring on mobile)
    const scrim = doc.querySelector('.fp-menu-scrim');
    scrim.dispatchEvent(new win.MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(doc.querySelector('.fp-menu')).toBeNull();
    expect(doc.activeElement).not.toBe(moreBtn);

    // 3. Reopen action menu and tap header back -> closes sub-overlay first without closing drawer
    moreBtn.click();
    expect(doc.querySelector('.fp-menu')).not.toBeNull();
    const drawerBackBtn = activeModal.querySelector('.fp-btn-back');
    drawerBackBtn.click();
    expect(doc.querySelector('.fp-menu')).toBeNull();
    expect(doc.body.classList.contains('fp-mobile-drawer-open')).toBe(true);

    // 4. Dirty Markdown editor intercepts mobile drawer back via __fpEditorCancel instead of closing drawer
    const fakeEditor = doc.createElement('div');
    fakeEditor.className = 'fp-md-editor';
    fakeEditor.setAttribute('data-fp-dirty', '1');
    const cancelSpy = vi.fn();
    fakeEditor.__fpEditorCancel = cancelSpy;
    activeModal.querySelector('.fp-body').appendChild(fakeEditor);

    drawerBackBtn.click();
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(doc.body.classList.contains('fp-mobile-drawer-open')).toBe(true);

    // 5. CSS guards for outline popover z-index, dir copy button, and share button padding
    const filesCss = fs.readFileSync('plugins/files/client/css/files.css', 'utf8');
    const mobileFilesCss = fs.readFileSync('plugins/files/client/css/mobile-files.css', 'utf8');
    expect(filesCss).toMatch(/\.fp-md-outline-popover\s*\{[^}]*z-index:\s*var\(--z-fp-popover,\s*12700\)/);
    expect(filesCss).toMatch(/\.fp-dir-copy-btn\s*\{\s*display:\s*none;\s*\}/);
    expect(mobileFilesCss).toMatch(/\.fp-md-outline-popover\s*\{[^}]*z-index:\s*var\(--z-fp-popover,\s*12700\)/);
    expect(mobileFilesCss).toContain('.fp-dir-copy-btn');
    expect(mobileFilesCss).toMatch(/\.fp-dir-copy-btn\s*\{[^}]*width:\s*44px;\s*height:\s*44px;/);
    expect(mobileFilesCss).toMatch(/\.fp-share-btn,\s*\.fp-share-mini[^{]*\{[^}]*padding:\s*0\s+12px;/);
  });
});
