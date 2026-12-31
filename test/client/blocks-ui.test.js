import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { layoutPanes, controlEvents } from '../../bin/anymux.mjs';
import { BLOCKS } from '../helpers/blocks.js';

let B;
beforeAll(() => {
  const w = {};
  new Function('window', 'Api', BLOCKS + '\nwindow.Blocks = Blocks;')(w, {});
  B = w.Blocks._test;
});

const DIFF = [
  'diff --git a/a.txt b/a.txt',
  'index 1..2 100644',
  '--- a/a.txt',
  '+++ b/a.txt',
  '@@ -1,3 +1,4 @@',
  ' one',
  '-two',
  '+TWO',
  ' three',
  '+four',
  '',
].join('\n');

describe('line staging patches', () => {
  it('parses files and hunks', () => {
    const files = B.parseUnifiedDiff(DIFF);
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe('a.txt');
    expect(files[0].hunks[0].lines).toEqual([' one', '-two', '+TWO', ' three', '+four']);
  });

  it('keeps unselected deletions as context when staging', () => {
    const [file] = B.parseUnifiedDiff(DIFF);
    const patch = B.buildPatch(file, file.hunks[0], { 4: true }, false);
    expect(patch.split('\n').slice(5)).toEqual([' one', ' two', ' three', '+four', '']);
  });

  it('keeps unselected additions as context when unstaging', () => {
    const [file] = B.parseUnifiedDiff(DIFF);
    const patch = B.buildPatch(file, file.hunks[0], { 1: true }, true);
    expect(patch.split('\n').slice(5)).toEqual([' one', '-two', ' TWO', ' three', ' four', '']);
  });

  it('returns null when nothing is selected', () => {
    const [file] = B.parseUnifiedDiff(DIFF);
    expect(B.buildPatch(file, file.hunks[0], { 0: true }, false)).toBeNull();
  });
});

describe('blocks on native glass', () => {
  const css = fs.readFileSync('plugins/ui/client/css/blocks.css', 'utf8');
  const glass = css.slice(css.indexOf('/* --- native glass'));

  it('lets the window material show through and tints each depth separately', () => {
    expect(glass).toMatch(/html\[data-native-transparency\] :is\(\.blk-frame, \.git-side, \.git-log\) \{ background: transparent; \}/);
    for (const depth of ['--g-well', '--g-bar', '--g-raised', '--g-float']) {
      expect(glass).toContain(depth + ':');
    }
    expect(glass).toContain('[data-color-scheme="light"]');
    expect(fs.readFileSync('plugins/ui/client/js/theme.js', 'utf8')).toContain("root.setAttribute('data-color-scheme', t.colorScheme)");
  });

  it('blurs only surfaces with content moving behind them, never a scrolling pane', () => {
    const blurred = [...glass.matchAll(/([^{}]+)\{[^{}]*backdrop-filter[^{}]*\}/g)].map((m) => m[1].trim());
    expect(blurred.join(' ')).not.toMatch(/\.git-(list|log|main|diff-scroll|side)\b/);
    expect(blurred.join(' ')).toContain('.blk-mode-float');
    expect(blurred.join(' ')).toContain('.blk-menu');
  });

  it('scopes --b-* tokens to :root, overrides light --b-sunken, and stacks portaled menus above mobile sheets', () => {
    expect(css).toMatch(/:root\s*\{[^}]*--b-bg:/);
    expect(css).toMatch(/:root\s*\{[^}]*--z-block-menu:\s*13200;/);
    expect(css).toMatch(/html\[data-color-scheme="light"\]\s*\{[^}]*--b-sunken:/);
    expect(css).toContain('z-index: var(--z-block-menu, 13200);');
    expect(css).not.toContain('#39c5cf');
    expect(css).not.toContain('#f778ba');
  });

  it('defines glass tokens on .fp-body, removes .git-head-jump blur, protects mobile .browser-url, and covers file blocks in reduced transparency', () => {
    // .fp-body gets glass depth tokens in both dark & light modes
    expect(glass).toMatch(/:is\(\.blk-frame, \.blk-dialog-overlay, \.blk-menu, \.blk-picker-overlay, \.fp-body\)/);
    // File blocks honor translucent glass and reduced-transparency fallback
    expect(glass).toContain(':is(.blk-db, .blk-nb, .blk-board, .blk-editor, .blk-difffile)');
    const reducedIdx = css.indexOf('@media (prefers-reduced-transparency: reduce)');
    expect(reducedIdx).toBeGreaterThan(-1);
    const reduced = css.slice(reducedIdx);
    for (const cls of ['.blk-frame', '.blk-dialog', '.blk-menu', '.blk-picker', '.blk-toolbar', '.blk-db', '.blk-nb', '.blk-board', '.blk-editor']) {
      expect(reduced).toContain(cls);
    }
    // .git-head-jump must not trigger per-frame backdrop blur while scrolling history
    const headJumpRule = css.match(/\.git-head-jump\s*\{[^}]*\}/)?.[0] || '';
    expect(headJumpRule).not.toContain('backdrop-filter');
    // Mobile browser URL input stays usable (>=160px) on narrow screens
    expect(css).toMatch(/\.browser-url\s*\{\s*flex:\s*1 0 160px;\s*min-width:\s*160px;\s*\}/);
    // Notebook code cells beat .fp-md-wrap pre and rich output iframes resize vertically
    expect(css).toContain('.blk-nb pre.blk-cell-src');
    expect(css).toMatch(/\.blk-out-frame\s*\{[^}]*min-height:\s*160px;[^}]*resize:\s*vertical;/);
  });
});

describe('TODO.md board', () => {
  it('round-trips sections, notes and indented card details', () => {
    const text = '# Plan\n\nintro\n\n## Todo\n\nsome note\n\n- [ ] a\n  - detail\n- [ ] b\n\n## Done\n\n- [x] c\n';
    const board = B.parseBoard(text);
    expect(board.columns.map((c) => [c.title, c.cards.length])).toEqual([['Todo', 2], ['Done', 1]]);
    expect(B.serializeBoard(board)).toBe(text);
  });

  it('splits a heading-less checklist into todo and done', () => {
    const board = B.parseBoard('Tasks\n\n- [ ] a\n- [x] b\n');
    expect(board.statusMode).toBe(true);
    expect(board.columns.map((c) => c.cards.length)).toEqual([1, 1]);
    board.columns[1].cards.push(board.columns[0].cards.pop());
    expect(B.serializeBoard(board)).toBe('Tasks\n\n- [x] b\n- [ ] a\n');
  });
});

describe('anymux events', () => {
  it('reads pane ids from layout leaves', () => {
    expect([...layoutPanes('b25f,80x24,0,0{40x24,0,0,1,39x24,41,0[39x12,41,0,2,39x11,41,13,5]}')]).toEqual(['%1', '%2', '%5']);
  });

  it('derives pane_spawned and pane_closed from layout changes', () => {
    const panes = new Map([['@1', new Set(['%1'])]]);
    const spawned = controlEvents('%layout-change @1 b25f,80x24,0,0{40x24,0,0,1,39x24,41,0,7} b25f,80x24,0,0 *', panes);
    expect(spawned.map((e) => e.event)).toEqual(['pane_spawned', 'layout_changed']);
    expect(spawned[0].paneId).toBe('%7');
    const closed = controlEvents('%layout-change @1 a,80x24,0,0,7 a *', panes);
    expect(closed.map((e) => [e.event, e.paneId])).toEqual([['pane_closed', '%1'], ['layout_changed', undefined]]);
    expect(controlEvents('%output %1 hi', panes)).toEqual([]);
  });
});

describe('diff syntax helpers', () => {
  it('maps extensions and special filenames to highlight.js languages', () => {
    expect(B.languageFromPath('src/index.mjs')).toBe('javascript');
    expect(B.languageFromPath('Sources/App.swift')).toBe('swift');
    expect(B.languageFromPath('styles/blocks.css')).toBe('css');
    expect(B.languageFromPath('README.md')).toBe('markdown');
    expect(B.languageFromPath('deploy/Dockerfile')).toBe('dockerfile');
    expect(B.languageFromPath('notes.unknownext')).toBeNull();
  });

  it('splits multi-line highlighted HTML while keeping open span tags balanced per line', () => {
    const html = '<span class="hljs-comment">/* start\n   middle\n   end */</span> <span class="hljs-keyword">return</span> 1;';
    expect(B.splitHighlightedLines(html)).toEqual([
      '<span class="hljs-comment">/* start</span>',
      '<span class="hljs-comment">   middle</span>',
      '<span class="hljs-comment">   end */</span> <span class="hljs-keyword">return</span> 1;',
    ]);
  });
});

describe('BlockHost & inline diff review note regressions', () => {
  it('renders BlockHost header buttons with .blk-btn and caps float z-index between 40 and max 80', () => {
    const dom = new JSDOM('<!doctype html><body><div class="ms-app"><main class="ms-main"></main></div></body>', {
      url: 'https://panel.test/',
      runScripts: 'outside-only',
    });
    try {
      const win = dom.window;
      Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
      win.Api = { activeServerId: () => 'local', nodeUrl: (_s, p) => p };
      win.eval(fs.readFileSync('plugins/ui/client/js/block-host.js', 'utf8'));
      win.BlockHost.register('demo', {
        title: 'Demo',
        icon: 'git',
        defaultMode: 'float',
        create: () => ({ el: win.document.createElement('div') }),
      });
      const api = win.BlockHost.open('demo', {}, { mode: 'float' });
      const frame = win.document.querySelector('.blk-mode-float');
      const headerBtns = [...frame.querySelectorAll('.blk-frame-actions button')];
      expect(headerBtns.length).toBeGreaterThan(0);
      expect(headerBtns.every((b) => b.classList.contains('blk-btn') && b.classList.contains('blk-icon-btn'))).toBe(true);
      expect(Number(frame.style.zIndex)).toBeGreaterThanOrEqual(40);
      expect(Number(frame.style.zIndex)).toBeLessThan(80);
      // Repeatedly raising float windows must stay strictly below max (80)
      for (let i = 0; i < 60; i++) frame.dispatchEvent(new win.Event('pointerdown', { bubbles: true }));
      expect(Number(frame.style.zIndex)).toBeLessThan(80);
      win.BlockHost.setMode(api.id, 'max');
      expect(Number(frame.style.zIndex)).toBe(80);
    } finally {
      dom.window.close();
    }
  });

  it('populates diff review note excerpt from .blk-code, styles save button as primary, and works via click without leaking mouseup listeners', () => {
    const dom = new JSDOM('<!doctype html><body><div id="box"></div></body>', {
      url: 'https://panel.test/',
      runScripts: 'outside-only',
    });
    try {
      const win = dom.window;
      const saved = [];
      win.ReviewNotes = {
        addNote: (note) => { saved.push({ id: 'n1', ...note }); return saved[0]; },
        listNotes: () => saved,
        removeNote: () => {},
        injectToTerminal: async () => true,
      };
      win.eval(BLOCKS);
      const box = win.document.getElementById('box');
      win.Blocks.ui.renderDiffInto(box, DIFF, { reviewScope: 'test:a.txt' });
      expect(box.__blkNoteMouseUp).toBeUndefined();
      const noteBtn = box.querySelector('.blk-line.is-add .blk-diff-note-btn');
      expect(noteBtn.querySelector('svg')).not.toBeNull();
      // Keyboard / click activation opens inline editor with primary submit button
      noteBtn.click();
      const editor = box.querySelector('.blk-diff-note-editor');
      expect(editor).not.toBeNull();
      const submitBtn = editor.querySelector('button[type="submit"]');
      expect(submitBtn.classList.contains('blk-btn')).toBe(true);
      expect(submitBtn.classList.contains('blk-btn-primary')).toBe(true);
      const textarea = editor.querySelector('.blk-diff-note-input');
      textarea.value = 'Check uppercase';
      editor.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      expect(saved).toHaveLength(1);
      expect(saved[0].excerpt).toBe('+TWO');
    } finally {
      dom.window.close();
    }
  });

  it('uses semantic contrast tokens on orchestration primary buttons and removes cross-plugin wt-card-row dependency', () => {
    const orchCss = fs.readFileSync('plugins/orchestration/client/css/orchestration.css', 'utf8');
    const orchJs = fs.readFileSync('plugins/orchestration/client/js/orchestration-ui.js', 'utf8');
    expect(orchCss).toContain('var(--ui-on-accent');
    expect(orchCss).not.toMatch(/\.am-btn\.is-primary\s*\{[^}]*color:\s*#fff/);
    expect(orchCss).toContain('.orch-card-head');
    expect(orchJs).not.toContain('wt-card-row');
    expect(orchJs).toContain("icon: 'activity'");
  });

  it('exposes .post(), .del(), .put(), .patch(), and .request() on Blocks.ui.client() and invalidates read coalescing', async () => {
    const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://panel.test/', runScripts: 'outside-only' });
    try {
      const win = dom.window;
      const calls = [];
      let getCount = 0;
      win.Api = {
        activeServerId: () => 'local',
        nodeUrl: (sid, p) => (sid === 'local' ? '' : '/n/' + sid) + p,
        get: (url) => { getCount++; calls.push(['GET', url]); return Promise.resolve({ n: getCount }); },
        request: (method, url, body, opts) => { calls.push([method, url, body, opts]); return Promise.resolve({ ok: true }); },
      };
      win.eval(BLOCKS);
      const client = win.Blocks.ui.client('dev');
      await client.post('/api/worktrees', { branch: 'feat' });
      await client.del('/api/automations/job-1');
      await client.put('/api/files/content', { path: '/a.md', content: 'hi' });
      await client.patch('/api/panes/%1', { label: 'x' }, { timeout: 5000 });
      await client.request('POST', '/api/session-vault/index', {});
      expect(calls).toEqual([
        ['POST', '/n/dev/api/worktrees', { branch: 'feat' }, undefined],
        ['DELETE', '/n/dev/api/automations/job-1', null, undefined],
        ['PUT', '/n/dev/api/files/content', { path: '/a.md', content: 'hi' }, undefined],
        ['PATCH', '/n/dev/api/panes/%1', { label: 'x' }, { timeout: 5000 }],
        ['POST', '/n/dev/api/session-vault/index', {}, undefined],
      ]);
      // Read coalescing bumps generation across .post()/.del()
      let resolveFirst;
      win.Api.get = () => new Promise((r) => { resolveFirst = r; });
      const first = client.get('/api/worktrees');
      await client.post('/api/worktrees', { branch: 'b2' });
      let secondCalls = 0;
      win.Api.get = () => { secondCalls++; return Promise.resolve({ fresh: true }); };
      const second = await client.get('/api/worktrees');
      expect(secondCalls).toBe(1);
      expect(second).toEqual({ fresh: true });
      resolveFirst({ stale: true });
      await first;
    } finally {
      dom.window.close();
    }
  });

  it('supports inline review notes in Git Split Diff and renders notes attached to deleted (-) lines even when old/new line ranges diverge', () => {
    const dom = new JSDOM('<!doctype html><body><div id="box"></div></body>', {
      url: 'https://panel.test/',
      runScripts: 'outside-only',
    });
    try {
      const win = dom.window;
      const saved = [];
      win.ReviewNotes = {
        addNote: (note) => { const entry = { id: 'n' + (saved.length + 1), ...note }; saved.push(entry); return entry; },
        listNotes: () => saved.slice(),
        removeNote: (scope, id) => {
          const idx = saved.findIndex((n) => n.id === id);
          if (idx >= 0) saved.splice(idx, 1);
        },
        injectToTerminal: async () => true,
      };
      win.eval(BLOCKS);
      const box = win.document.getElementById('box');
      const shiftedDiff = [
        'diff --git a/shifted.js b/shifted.js',
        'index 1..2 100644',
        '--- a/shifted.js',
        '+++ b/shifted.js',
        '@@ -100,4 +5,2 @@',
        ' keep()',
        '-oldRemovedOne()',
        '-oldRemovedTwo()',
        '+newAddedOne()',
        '',
      ].join('\n');
      win.Blocks.ui.renderDiffInto(box, shiftedDiff, { layout: 'split', reviewScope: 'split:shifted.js' });

      // Split diff renders note buttons on both old (-) and new (+) halves
      const delNoteBtn = box.querySelector('.blk-split-half.is-old.is-del .blk-diff-note-btn');
      const addNoteBtn = box.querySelector('.blk-split-half.is-new.is-add .blk-diff-note-btn');
      expect(delNoteBtn).not.toBeNull();
      expect(addNoteBtn).not.toBeNull();

      // Clicking deleted-line note button opens inline editor cleanly after .blk-split-row and renders saved deleted-line chip
      delNoteBtn.click();
      const editor = box.querySelector('.blk-diff-note-editor');
      expect(editor).not.toBeNull();
      expect(editor.parentNode.classList.contains('blk-hunk-lines')).toBe(true);
      editor.querySelector('.blk-diff-note-input').value = 'Why delete line 101?';
      editor.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));

      expect(saved).toHaveLength(1);
      expect(saved[0].side).toBe('old');
      expect(saved[0].startLine).toBe(101);
      expect(saved[0].excerpt).toBe('-oldRemovedOne()');

      const chips = [...box.querySelectorAll('.blk-diff-note-chip')];
      expect(chips).toHaveLength(1);
      expect(chips[0].querySelector('.blk-diff-note-loc').textContent).toContain('shifted.js:L101');
      expect(chips[0].querySelector('.blk-diff-note-body').textContent).toBe('Why delete line 101?');
    } finally {
      dom.window.close();
    }
  });

  it('returns focus to active Workbench session when BlockHost.close() runs on desktop', () => {
    const dom = new JSDOM('<!doctype html><body><div class="ms-app"><main class="ms-main"></main></div></body>', {
      url: 'https://panel.test/',
      runScripts: 'outside-only',
    });
    try {
      const win = dom.window;
      Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
      win.Api = { activeServerId: () => 'local', nodeUrl: (_s, p) => p };
      let focusedCount = 0;
      win.Workbench = { focusedSession: () => ({ focus: () => { focusedCount++; } }) };
      win.eval(fs.readFileSync('plugins/ui/client/js/block-host.js', 'utf8'));
      win.BlockHost.register('demo', {
        title: 'Demo',
        icon: 'git',
        defaultMode: 'float',
        create: () => ({ el: win.document.createElement('div') }),
      });
      const api = win.BlockHost.open('demo', {}, { mode: 'float' });
      win.BlockHost.close(api.id);
      expect(focusedCount).toBe(1);
    } finally {
      dom.window.close();
    }
  });

  it('coalesces BlockHost float drag pointermoves via rAF, caches container bounds on pointerdown, and captures scroll on known scrollable containers only', () => {
    const dom = new JSDOM('<!doctype html><body><div class="ms-app"><main class="ms-main"></main></div></body>', {
      url: 'https://panel.test/',
      runScripts: 'outside-only',
    });
    try {
      const win = dom.window;
      Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
      Object.defineProperty(win, 'innerHeight', { value: 900, configurable: true });
      const main = win.document.querySelector('.ms-main');
      let rectReads = 0;
      main.getBoundingClientRect = () => {
        rectReads += 1;
        return { left: 0, top: 0, width: 1200, height: 800 };
      };
      const rafQueue = [];
      win.requestAnimationFrame = (cb) => { rafQueue.push(cb); return rafQueue.length; };
      win.cancelAnimationFrame = () => {};
      win.Api = { activeServerId: () => 'local', nodeUrl: (_s, p) => p };
      win.eval(fs.readFileSync('plugins/ui/client/js/block-host.js', 'utf8'));

      const content = win.document.createElement('div');
      const scroller = win.document.createElement('div');
      scroller.className = 'git-list';
      const innerSpan = win.document.createElement('span');
      scroller.appendChild(innerSpan);
      content.appendChild(scroller);

      win.BlockHost.register('drag-test', {
        title: 'DragTest',
        icon: 'git',
        defaultMode: 'float',
        create: () => ({ el: content }),
      });
      win.BlockHost.open('drag-test', {}, { mode: 'float' });
      const frame = win.document.querySelector('.blk-mode-float');
      const head = frame.querySelector('.blk-frame-head');
      const startLeft = parseInt(frame.style.left, 10);

      rectReads = 0;
      const mkPtr = (type, x, y) => {
        const ev = new win.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
        return ev;
      };
      head.dispatchEvent(mkPtr('pointerdown', 100, 100));
      // 1 bounds read on pointerdown
      expect(rectReads).toBe(1);

      // 5 pointermoves within one frame schedule only 1 rAF and perform 0 extra layout reads
      for (let i = 1; i <= 5; i++) {
        win.dispatchEvent(mkPtr('pointermove', 100 - i * 10, 100 + i * 5));
      }
      expect(rafQueue).toHaveLength(1);
      expect(rectReads).toBe(1);

      // Flush rAF applies the latest coordinates via compositor translate3d with 0 extra layout reads
      rafQueue.shift()();
      expect(rectReads).toBe(1);
      expect(frame.style.transform).toBe('translate3d(-50px, 25px, 0)');
      expect(parseInt(frame.style.left, 10)).toBe(startLeft);

      win.dispatchEvent(mkPtr('pointerup', 50, 125));
      expect(win.document.body.classList.contains('blk-dragging')).toBe(false);
      expect(frame.style.transform).toBe('');
      expect(parseInt(frame.style.left, 10)).toBe(startLeft - 50);

      // Verify captureScroll only reads known scrollable containers (never deep leaf spans)
      let spanScrollRead = 0;
      Object.defineProperty(innerSpan, 'scrollTop', {
        get() { spanScrollRead += 1; return 0; },
      });
      scroller.scrollTop = 240;
      // Trigger server switch render() so captureScroll runs on the instance
      win.Api.activeServerId = () => 'other-server';
      win.BlockHost.render();
      expect(spanScrollRead).toBe(0);
      const inst = win.BlockHost._test.instances()[0];
      expect(inst._scrollSnapshot).toEqual([[scroller, 240, 0]]);
    } finally {
      dom.window.close();
    }
  });

  it('aligns Blocks.icon() to AnymuxIcons (24x24 / 1.75px, 3-dot ellipsis, linear markdown) and supports mobile tap-line-number review notes with AnymuxBackStack', async () => {
    const dom = new JSDOM('<!doctype html><body><div id="box"></div></body>', {
      url: 'https://panel.test/',
      runScripts: 'outside-only',
    });
    try {
      const win = dom.window;
      Object.defineProperty(win, 'innerWidth', { value: 375, configurable: true });
      const saved = [];
      win.ReviewNotes = {
        addNote: (note) => { const entry = { id: 'n1', ...note }; saved.push(entry); return entry; },
        listNotes: () => saved,
        removeNote: () => {},
        injectToTerminal: async () => true,
      };
      win.eval(fs.readFileSync('plugins/ui/client/js/icon-registry.js', 'utf8'));
      win.eval(fs.readFileSync('plugins/ui/client/js/mobile-ui.js', 'utf8'));
      win.eval(fs.readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8'));
      win.eval(BLOCKS);

      // Verify AnymuxIcons alignment
      expect(win.Blocks.icon('more')).toContain('data-icon="ellipsis"');
      expect(win.Blocks.icon('more')).toContain('fill="currentColor"');
      expect(win.Blocks.icon('markdown')).toContain('data-icon="file-text"');
      expect(win.Blocks.icon('markdown')).toContain('stroke-width="1.75"');
      expect(win.Blocks.icon('git-branch')).toContain('data-icon="git-branch"');
      expect(win.Blocks.icon('columns-3')).toContain('data-icon="columns-3"');

      // Mobile tap on line number opens bottom-pinned note bar & registers with AnymuxBackStack
      const box = win.document.getElementById('box');
      win.Blocks.ui.renderDiffInto(box, DIFF, { reviewScope: 'mobile:a.txt' });
      const ln = box.querySelector('.blk-line.is-add .blk-ln');
      expect(ln.classList.contains('is-note-tap-target')).toBe(true);
      ln.click();
      const editor = box.querySelector('.blk-diff-note-editor');
      expect(editor).not.toBeNull();
      expect(editor.classList.contains('is-mobile-note-bar')).toBe(true);
      expect(win.AnymuxBackStack.handleBack()).toBe(true);
      expect(box.querySelector('.blk-diff-note-editor')).toBeNull();

      // Blocks.ui.confirmAction wires to AnymuxBackStack (L4), skips button auto-focus on mobile, and resolves false on Back
      let confirmed = 'pending';
      const pendingConfirm = win.Blocks.ui.confirmAction({ title: '确认删除', message: '操作不可撤销', danger: true })
        .then((res) => { confirmed = res; });
      expect(win.document.querySelector('.blk-dialog-overlay')).not.toBeNull();
      await new Promise((r) => setTimeout(r, 10));
      expect(win.document.activeElement).not.toBe(win.document.querySelector('.blk-dialog .blk-btn'));
      expect(win.AnymuxBackStack.top().level).toBe(4);
      expect(win.AnymuxBackStack.handleBack()).toBe(true);
      expect(win.document.querySelector('.blk-dialog-overlay')).toBeNull();
      expect(win.AnymuxBackStack.depth()).toBe(0);
      await pendingConfirm;
      expect(confirmed).toBe(false);

      // BlockHost compact dock menu relabels hide button to '关闭预览' and skips focusing the trigger on mobile
      const dockHost = win.document.createElement('div');
      win.document.body.appendChild(dockHost);
      let dockHidden = 0;
      let extraRan = 0;
      win.Api = { activeServerId: () => 'local', nodeUrl: (_s, p) => p };
      win.FilePreview = {
        blockDock: {
          available: () => true,
          context: () => 'local\u0000s1:@1',
          hide: () => { dockHidden += 1; },
          show: () => {},
          sync: (items) => {
            dockHost.replaceChildren(...items.map((it) => it.element));
          },
          activate: () => {},
          onChange: () => {},
          onReorder: () => {},
          onWindowChange: () => {},
          onWindowsGone: () => {},
        },
      };
      win.eval(fs.readFileSync('plugins/ui/client/js/block-host.js', 'utf8'));
      const toolbar = win.document.createElement('div');
      win.BlockHost.register('mobile-dock-demo', {
        title: 'Demo',
        icon: 'git',
        defaultMode: 'dock',
        create: () => ({
          el: toolbar,
          toolbar,
          dockMenuItems: () => [{ label: '刷新', run: () => { extraRan += 1; } }],
        }),
      });
      win.BlockHost.open('mobile-dock-demo', {}, { mode: 'dock' });
      const moreBtn = toolbar.querySelector('.blk-window-menu > summary');
      const menuItems = [...toolbar.querySelectorAll('.blk-window-menu .blk-menu-item')];
      const hideBtn = menuItems.find((b) => b.textContent === '关闭预览');
      expect(hideBtn).toBeDefined();
      expect(menuItems.find((b) => b.textContent === '刷新')).toBeDefined();
      menuItems.find((b) => b.textContent === '刷新').click();
      expect(extraRan).toBe(1);
      expect(win.document.activeElement).not.toBe(moreBtn);
      hideBtn.click();
      expect(dockHidden).toBe(1);
      expect(win.document.activeElement).not.toBe(moreBtn);
    } finally {
      dom.window.close();
    }
  });

  it('exports Slice 3B & coordinated Slice 3C mobile classes in blocks.css', () => {
    const css = fs.readFileSync('plugins/ui/client/css/blocks.css', 'utf8');
    expect(css).toContain('.fp-dock-tab .blk-svg { flex: none; width: 16px; height: 16px;');
    expect(css).toMatch(/\.blk-dialog \.blk-btn\s*\{[^}]*min-height:\s*44px;/);
    expect(css).toMatch(/\.blk-dialog-input\s*\{[^}]*min-height:\s*44px;/);
    for (const selector of [
      '.git-mobile-back-btn',
      '.git-mobile-detail-bar',
      '.is-mobile-master-detail',
      '.is-mobile-detail-open',
      '.is-mobile-note-bar',
      '.blk-mobile-compact',
      '.blk-board-mobile-tabs',
      '.blk-board-tab',
      '.blk-board-tab.active',
    ]) {
      expect(css).toContain(selector);
    }
    expect(css).toContain('.git-block.is-mobile-master-detail .git-commit-file-bar.is-diff { top: var(--git-detail-bar-h, 53px); }');
    expect(css).toMatch(/\.blk-picker-overlay\s*\{[^}]*var\(--mobile-viewport-top[^}]*var\(--mobile-viewport-height[^}]*env\(safe-area-inset-top/);
    expect(css).toMatch(/\.blk-picker\s*\{[^}]*max-height:\s*calc\(var\(--mobile-viewport-height/);
    for (const rule of [
      '.blk-segmented .blk-btn { min-height: 44px; min-width: 44px; }',
      '.git-view-switch .blk-segmented .blk-btn',
      '.git-ref-more.blk-btn',
      '.blk-picker-esc { min-height: 44px; min-width: 44px; }',
      '.blk-option { min-height: 44px; }',
      '.blk-db-mobile-select',
      '.fp-md-code-btn',
      '.git-commit-raw-toggle.blk-btn',
    ]) {
      expect(css).toContain(rule);
    }
    expect(css).toMatch(/\.git-block\.is-mobile-master-detail\.is-mobile-detail-open\s+\.git-mobile-back-btn\s*\{[^}]*min-height:\s*44px;/);
  });

  it('provides clamped >=44px touch range steppers in mobile diff review note bar and saves multi-line notes (B-GIT-4 Option 1)', () => {
    const dom = new JSDOM('<!doctype html><body><div id="box"></div></body>', {
      url: 'https://panel.test/',
      runScripts: 'outside-only',
    });
    try {
      const win = dom.window;
      Object.defineProperty(win, 'innerWidth', { value: 375, configurable: true });
      const saved = [];
      win.ReviewNotes = {
        addNote: (note) => { const entry = { id: 'n' + (saved.length + 1), ...note }; saved.push(entry); return entry; },
        listNotes: () => saved,
        removeNote: () => {},
        injectToTerminal: async () => true,
      };
      win.eval(fs.readFileSync('plugins/ui/client/js/mobile-ui.js', 'utf8'));
      win.eval(BLOCKS);

      const box = win.document.getElementById('box');
      win.Blocks.ui.renderDiffInto(box, DIFF, { reviewScope: 'mobile:range' });

      // Tap line 2 (+TWO, new side: valid new lines in DIFF are 1, 2, 3, 4; line -two is old-only)
      const addRowLn = box.querySelector('.blk-line.is-add .blk-ln');
      addRowLn.click();
      const editor = box.querySelector('.blk-diff-note-editor.is-mobile-note-bar');
      expect(editor).not.toBeNull();
      const head = editor.querySelector('.blk-diff-note-editor-head');
      const startDec = editor.querySelector('[data-step="start-dec"]');
      const startInc = editor.querySelector('[data-step="start-inc"]');
      const endDec = editor.querySelector('[data-step="end-dec"]');
      const endInc = editor.querySelector('[data-step="end-inc"]');
      expect(head.textContent).toBe('a.txt:L2');
      expect(startInc.disabled).toBe(true);
      expect(endDec.disabled).toBe(true);

      // Step end up twice: L2 -> L3 -> L4 (clamped at L4)
      endInc.click();
      expect(head.textContent).toBe('a.txt:L2-L3');
      endInc.click();
      expect(head.textContent).toBe('a.txt:L2-L4');
      expect(endInc.disabled).toBe(true);
      expect(box.querySelectorAll('.blk-line.is-note-range')).toHaveLength(3);

      // Step start down to L1 (clamped at L1) then back up to L2
      startDec.click();
      expect(head.textContent).toBe('a.txt:L1-L4');
      expect(startDec.disabled).toBe(true);
      expect(box.querySelectorAll('.blk-line.is-note-range')).toHaveLength(4);
      startInc.click();
      expect(head.textContent).toBe('a.txt:L2-L4');

      // Submit saves multi-line range note and clears range highlights
      editor.querySelector('.blk-diff-note-input').value = 'Multi-line review';
      editor.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({
        path: 'a.txt',
        startLine: 2,
        endLine: 4,
        side: 'new',
        excerpt: '+TWO\n three\n+four',
        comment: 'Multi-line review',
      });
      expect(box.querySelectorAll('.blk-line.is-note-range')).toHaveLength(0);

      // Tap deleted (-) line clamps strictly to valid old lines [1, 2, 3]
      box.querySelector('.blk-line.is-del .blk-ln').click();
      const delEditor = box.querySelector('.blk-diff-note-editor.is-mobile-note-bar');
      expect(delEditor.querySelector('.blk-diff-note-editor-head').textContent).toBe('a.txt:L2 (旧)');
      delEditor.querySelector('[data-step="end-inc"]').click();
      expect(delEditor.querySelector('.blk-diff-note-editor-head').textContent).toBe('a.txt:L2-L3 (旧)');
      expect(delEditor.querySelector('[data-step="end-inc"]').disabled).toBe(true);

      // CSS enforces >=44px touch targets for stepper buttons
      const css = fs.readFileSync('plugins/ui/client/css/blocks.css', 'utf8');
      expect(css).toMatch(/\.blk-diff-note-editor\.is-mobile-note-bar \.blk-diff-note-step\s*\{[^}]*min-width:\s*44px;\s*min-height:\s*44px;/);
    } finally {
      dom.window.close();
    }
  });

  it('measures --fp-drawer-footer-h when mobile note bar opens inside mobile dock drawer and enforces Wave 3 CSS visual contracts (W3-CODEX-V1/V4/V5/V6/V7/V8/V11/V12/V15, W3-VIS-1/2/3/4)', () => {
    const css = fs.readFileSync('plugins/ui/client/css/blocks.css', 'utf8');
    // W3-CODEX-V1 & W3-VIS-1: solid opaque mobile detail bar & sticky history bar (zero bleed-through) + default icon color
    expect(css).toMatch(/html:is\(\[data-backdrop-active\], \[data-native-transparency\], \[data-wallpaper-active\]\) \.git-block\.is-mobile-master-detail\.is-mobile-detail-open \.git-mobile-detail-bar,\s*html:is\(\[data-backdrop-active\], \[data-native-transparency\], \[data-wallpaper-active\]\) \.git-history-sticky-head\s*\{\s*background:\s*var\(--workspace-panel,\s*var\(--bg-card\)\);/);
    expect(css).toMatch(/\.git-mobile-file-more-btn\s*\{[^}]*color:\s*var\(--b-text\);/);
    // W3-CODEX-V2: hide commit card & file list behind mobile single-file view
    expect(css).toMatch(/\.git-block\.is-mobile-master-detail\.is-mobile-file-open \.git-commit-card,\s*\.git-block\.is-mobile-master-detail\.is-mobile-file-open \.git-commit-files,\s*\.git-block\.is-mobile-master-detail\.is-mobile-file-open \.git-commit-file-bar\s*\{\s*display:\s*none;/);
    // W3-CODEX-V3 & V14 & W3-VIS-3: sticky history wrapper without 4px top-padding slit
    expect(css).toMatch(/\.git-log\s*\{[^}]*padding:\s*0 0 12px;/);
    expect(css).toMatch(/\.git-history-sticky-head\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;[^}]*margin:\s*0 0 4px;/);
    // W3-CODEX-V4 & V5 & V15 & W3-VIS-4
    expect(css).toMatch(/\.git-block\.is-mobile-master-detail\.is-mobile-detail-open \.blk-diff-filehead\s*\{\s*top:\s*var\(--git-detail-bar-h,\s*48px\);/);
    expect(css).toMatch(/\.git-block \.blk-hunk\s*\{\s*overflow:\s*clip;\s*\}/);
    expect(css).toMatch(/html\[data-color-scheme="light"\] \.blk-hunk :is\(\.hljs-comment, \.hljs-quote\)/);
    // W3-CODEX-V6 & V7 & V8 & W3-VIS-2: shared portrait + coarse-landscape media query & drawer note lift
    expect(css).toMatch(/@media \(max-width:\s*767px\),\s*\(pointer:\s*coarse\) and \(max-height:\s*560px\) and \(max-width:\s*1023px\)/);
    expect(css).toMatch(/\.fp-dock\.fp-dock-mobile-drawer \.blk-diff-note-editor\.is-mobile-note-bar\s*\{[^}]*bottom:\s*var\(--fp-drawer-footer-h/);
    // W3-CODEX-V11 & V12: Kanban tabs & single-column DB browse on mobile/coarse-landscape
    expect(css).toMatch(/\.blk-board\.blk-mobile-compact \.blk-board-mobile-tabs:not\(\[hidden\]\)\s*\{\s*display:\s*flex;/);
    expect(css).toMatch(/\.blk-db\.blk-mobile-compact \.blk-db-browse\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\);/);

    // Verify openInlineNoteEditor measures drawer footer height onto --fp-drawer-footer-h
    const dom = new JSDOM(
      '<!doctype html><body><div class="fp-dock fp-dock-mobile-drawer"><div class="fp-dock-panels"><div id="box"></div></div><div class="fp-mobile-drawer-bar"></div></div></body>',
      { url: 'https://panel.test/', runScripts: 'outside-only' }
    );
    try {
      const win = dom.window;
      win.MobileUI = { isMobile: () => true };
      win.ReviewNotes = { addNote: () => ({ id: 'n1' }), listNotes: () => [], removeNote: () => {}, injectToTerminal: async () => true };
      win.eval(fs.readFileSync('plugins/ui/client/js/blocks-kit.js', 'utf8'));
      const drawer = win.document.querySelector('.fp-dock-mobile-drawer');
      const panels = win.document.querySelector('.fp-dock-panels');
      drawer.getBoundingClientRect = () => ({ top: 0, bottom: 800, left: 0, right: 390, width: 390, height: 800 });
      panels.getBoundingClientRect = () => ({ top: 52, bottom: 744, left: 0, right: 390, width: 390, height: 692 });

      const box = win.document.getElementById('box');
      win.Blocks.ui.renderDiffInto(
        box,
        'diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1,1 +1,2 @@\n line1\n+line2\n',
        { reviewScope: 'mobile:drawer' },
      );
      box.querySelector('.blk-line.is-add .blk-ln').click();
      const editor = box.querySelector('.blk-diff-note-editor.is-mobile-note-bar');
      expect(editor).not.toBeNull();
      expect(editor.style.getPropertyValue('--fp-drawer-footer-h')).toBe('56px');
    } finally {
      dom.window.close();
    }
  });

  it('lowers BlockHost desktop compact threshold to 768px while forcing float on non-terminal pages', () => {
    const dom = new JSDOM(
      '<!doctype html><body><div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div></body>',
      { url: 'https://panel.test/', runScripts: 'outside-only' },
    );
    try {
      const win = dom.window;
      Object.defineProperty(win, 'innerWidth', { value: 800, writable: true, configurable: true });
      win.Api = { activeServerId: () => 'local', nodeUrl: (_id, p) => p };
      win.eval(fs.readFileSync('plugins/ui/client/js/blocks-kit.js', 'utf8'));
      win.eval(fs.readFileSync('plugins/ui/client/js/slots.js', 'utf8'));
      win.eval(fs.readFileSync('plugins/ui/client/js/block-host.js', 'utf8'));
      let dockAvail = true;
      win.FilePreview = {
        blockDock: {
          available: () => dockAvail,
          context: () => 'local\0test:1\0@0',
          sync: () => {},
          hide: () => {},
          activate: () => {},
        },
      };
      win.BlockHost.register('sample', {
        title: () => 'Sample',
        mount: () => ({ element: win.document.createElement('div') }),
      });
      win.BlockHost.open('sample', {});
      expect(win.BlockHost._test.instances()[0].mode).toBe('dock');

      // Leaving terminal disables dock capability and forces desktop mode back to float
      dockAvail = false;
      win.BlockHost.open('sample', { key: 'second' }, { mode: 'dock' });
      expect(win.BlockHost._test.instances()[1].mode).toBe('float');
    } finally {
      dom.window.close();
    }
  });
});
