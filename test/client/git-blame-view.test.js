import { describe, it, expect, vi, afterEach } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';

const BLAME_SCRIPT = readFileSync('plugins/git/client/js/git-blame-view.js', 'utf8');

let dom;
afterEach(() => dom?.window.close());

function loadBlameView(withBlocks = true) {
  dom = new JSDOM('<!doctype html><body><div id="host"></div></body>', {
    url: 'https://panel.test/',
    runScripts: 'outside-only',
  });
  const win = dom.window;
  win.HTMLElement.prototype.scrollIntoView = vi.fn();
  if (withBlocks) {
    win.Blocks = {
      icon: (name) => `<svg data-icon="${name}"></svg>`,
      ui: {
        el: (tag, cls, text) => {
          const n = win.document.createElement(tag);
          if (cls) n.className = cls;
          if (text != null) n.textContent = text;
          return n;
        },
        button: (label, fn, opts = {}) => {
          const b = win.document.createElement('button');
          b.type = 'button';
          b.className = 'blk-btn' + (opts.className ? ' ' + opts.className : '');
          b.textContent = label;
          if (opts.title) b.title = opts.title;
          b.addEventListener('click', fn);
          return b;
        },
        languageFromPath: () => null,
        splitHighlightedLines: (html) => html.split('\n'),
        ensureHljs: () => Promise.resolve(null),
      },
    };
  }
  win.eval(BLAME_SCRIPT);
  return { win, host: win.document.getElementById('host'), api: win.GitBlameView };
}

describe('GitBlameView', () => {
  it('models heat levels, consecutive commit folding, hashToLineIndices, and Chinese relative dates', () => {
    const { api } = loadBlameView(false);
    const cOld = '1111111111111111111111111111111111111111';
    const cNew = '2222222222222222222222222222222222222222';
    const c0 = '0000000000000000000000000000000000000000';
    const now = 1_800_000_000;
    const model = api.buildBlameModel({
      file: 'a.js',
      rev: 'WORKTREE',
      commits: {
        [cOld]: { hash: cOld, short: '11111111', author: 'A', authorTime: now - 86400 * 40, summary: 'old', uncommitted: false },
        [cNew]: { hash: cNew, short: '22222222', author: 'B', authorTime: now - 120, summary: 'new', uncommitted: false },
        [c0]: { hash: c0, short: '未提交', author: '未提交', authorTime: now, summary: '', uncommitted: true },
      },
      lines: [
        { line: 1, origLine: 1, hash: cOld, text: 'l1' },
        { line: 2, origLine: 2, hash: cOld, text: 'l2' },
        { line: 3, origLine: 3, hash: cNew, text: 'l3' },
        { line: 4, origLine: 4, hash: c0, text: 'l4' },
      ],
    }, now);

    expect(model.commits[cOld].heatLevel).toBe(0);
    expect(model.commits[cOld].relativeDate).toBe('1 个月前');
    expect(model.commits[cNew].heatLevel).toBe(5);
    expect(model.commits[cNew].relativeDate).toBe('2 分钟前');
    expect(model.commits[c0].heatLevel).toBe(-1);
    expect(model.lines.map((l) => l.isGroupStart)).toEqual([true, false, true, true]);
    expect(model.hashToLineIndices.get(cOld)).toEqual([0, 1]);
    expect(model.hashToLineIndices.get(cNew)).toEqual([2]);
  });

  it('computes bounded virtual windows across top, middle, bottom, and empty lists', () => {
    const { api } = loadBlameView(false);
    expect(api.computeVirtualWindow(0, 0, 400, 22, 30)).toEqual({
      start: 0, end: 0, topPad: 0, bottomPad: 0, totalHeight: 0,
    });
    expect(api.computeVirtualWindow(1000, 0, 220, 22, 10)).toEqual({
      start: 0, end: 20, topPad: 0, bottomPad: 980 * 22, totalHeight: 22000,
    });
    expect(api.computeVirtualWindow(1000, 2200, 220, 22, 10)).toEqual({
      start: 90, end: 120, topPad: 90 * 22, bottomPad: 880 * 22, totalHeight: 22000,
    });
    expect(api.computeVirtualWindow(1000, 30000, 220, 22, 10)).toEqual({
      start: 980, end: 1000, topPad: 980 * 22, bottomPad: 0, totalHeight: 22000,
    });
  });

  it('renders blame rows, highlights same commit on hover, triggers openCommit & blamePrevious, and supports virtual fallback', () => {
    const { win, host, api } = loadBlameView(true);
    const c1 = '1111111111111111111111111111111111111111';
    const c2 = '2222222222222222222222222222222222222222';
    const prevHash = '9999999999999999999999999999999999999999';
    const onOpenCommit = vi.fn();
    const onBlamePrevious = vi.fn();

    const view = api.createBlameView(host, {
      currentFile: 'src/new.js',
      canGoBack: true,
      onOpenCommit,
      onBlamePrevious,
      data: {
        file: 'src/new.js',
        rev: 'WORKTREE',
        commits: {
          [c1]: { hash: c1, short: '11111111', author: 'Alice', authorTime: 1790000000, summary: 'first' },
          [c2]: { hash: c2, short: '22222222', author: 'Bob', authorTime: 1790001000, summary: 'second', previous: prevHash, previousFile: 'src/old.js' },
        },
        lines: [
          { line: 1, origLine: 1, hash: c1, text: 'a' },
          { line: 2, origLine: 2, hash: c1, text: 'b' },
          { line: 3, origLine: 10, hash: c2, text: 'c' },
        ],
      },
    });

    const rows = host.querySelectorAll('.git-blame-row');
    expect(rows).toHaveLength(3);
    expect(rows[0].querySelector('.git-blame-hash').textContent).toBe('11111111');
    expect(rows[1].querySelector('.git-blame-gutter').textContent).toBe('');

    // Hover row 3 -> highlights c2 and inspector shows ↑ 上一版 Blame
    rows[2].dispatchEvent(new win.MouseEvent('mouseenter', { bubbles: true }));
    expect(rows[2].classList.contains('is-blame-same-commit')).toBe(true);
    expect(rows[0].classList.contains('is-blame-same-commit')).toBe(false);
    const prevBtn = host.querySelector('.git-blame-prev-btn');
    expect(prevBtn).not.toBeNull();
    prevBtn.click();
    expect(onBlamePrevious).toHaveBeenCalledExactlyOnceWith({ rev: prevHash, file: 'src/old.js', line: 10 });

    // Click row 1 hash -> opens commit
    rows[0].querySelector('.git-blame-hash').click();
    expect(onOpenCommit).toHaveBeenCalledTimes(1);
    expect(onOpenCommit.mock.calls[0][0].hash).toBe(c1);

    expect(view.scrollToLine(3)).toBe(true);
    view.dispose();

    // Large file virtual fallback when clientHeight=0, then virtual window when clientHeight>0
    const manyLines = Array.from({ length: 400 }, (_, i) => ({ line: i + 1, origLine: i + 1, hash: c1, text: 'line ' + (i + 1) }));
    const bigView = api.createBlameView(host, {
      currentFile: 'big.js',
      data: {
        file: 'big.js',
        rev: 'HEAD',
        commits: { [c1]: { hash: c1, short: '11111111', author: 'Alice', authorTime: 1790000000, summary: 'big' } },
        lines: manyLines,
      },
    });
    expect(host.querySelectorAll('.git-blame-row')).toHaveLength(250);
    const moreBtn = host.querySelector('.git-blame-more-btn');
    expect(moreBtn).not.toBeNull();
    moreBtn.click();
    expect(host.querySelectorAll('.git-blame-row')).toHaveLength(400);
    bigView.dispose();

    // With non-zero clientHeight, only virtual window + overscan renders
    const bigView2 = api.createBlameView(host, {
      currentFile: 'big.js',
      data: {
        file: 'big.js',
        rev: 'HEAD',
        commits: { [c1]: { hash: c1, short: '11111111', author: 'Alice', authorTime: 1790000000, summary: 'big' } },
        lines: manyLines,
      },
    });
    const scrollEl = host.querySelector('.git-blame-scroll');
    Object.defineProperty(scrollEl, 'clientHeight', { value: 220, configurable: true });
    scrollEl.scrollTop = 4400;
    scrollEl.dispatchEvent(new win.Event('scroll'));
    expect(host.querySelectorAll('.git-blame-row').length).toBeLessThan(100);
    bigView2.dispose();
  });
});
