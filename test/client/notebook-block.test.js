import { describe, it, expect, vi, afterEach } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const blocksKitSource = readFileSync('plugins/ui/client/js/blocks-kit.js', 'utf8');
const notebookSource = readFileSync('plugins/notebook/client/js/notebook-block.js', 'utf8');
const markdownItSource = readFileSync(resolve('plugins/markdown/client/vendor/markdown/markdown-it.min.js'), 'utf8');

const cleanups = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()();
});

function setupNotebook() {
  const dom = new JSDOM('<!doctype html><html><body><div id="body"></div></body></html>', {
    url: 'https://panel.test/',
    runScripts: 'outside-only',
  });
  cleanups.push(() => dom.window.close());
  const { window } = dom;
  window.Api = { activeServerId: () => 'local', nodeUrl: (_s, p) => p };
  window.eval(blocksKitSource);
  window.eval(markdownItSource);
  window.Blocks.ui.loadScript = vi.fn(() => Promise.resolve());
  window.Blocks.ui.toast = vi.fn();
  window.Blocks.ui.client = () => ({ get: vi.fn(), send: vi.fn() });
  window.eval(notebookSource);
  const renderer = window.Blocks.rendererFor('/repo/demo.ipynb', true);
  const body = window.document.getElementById('body');
  return { window, body, renderer };
}

describe('notebook-block ANSI stripping, safe links, and expandable rich outputs', () => {
  it('strips ANSI escape sequences in stream, text/plain, and error outputs', async () => {
    const { body, renderer } = setupNotebook();
    const ipynb = JSON.stringify({
      metadata: { language_info: { name: 'python' } },
      cells: [
        {
          cell_type: 'code',
          execution_count: 1,
          source: ['print("hi")'],
          outputs: [
            {
              output_type: 'stream',
              name: 'stdout',
              text: ['\x1b[32mPASS\x1b[0m \x1b[1;34mhello\x1b[0m\n'],
            },
            {
              output_type: 'stream',
              name: 'stderr',
              text: ['\x1b[31mWARN\x1b[0m: \x1b]8;;https://example.com\x07link\x1b]8;;\x07\n'],
            },
            {
              output_type: 'execute_result',
              data: {
                'text/plain': ['\x1b[38;5;208m42\x1b[0m'],
              },
            },
            {
              output_type: 'error',
              traceback: ['\x1b[1;31mValueError\x1b[0m: bad input'],
            },
          ],
        },
      ],
    });

    await renderer(body, ipynb, { absPath: '/repo/demo.ipynb' }, {});

    const preNodes = [...body.querySelectorAll('.blk-out-text')];
    expect(preNodes).toHaveLength(4);
    expect(preNodes[0].textContent).toBe('PASS hello\n');
    expect(preNodes[1].textContent).toBe('WARN: link\n');
    expect(preNodes[1].classList.contains('is-stderr')).toBe(true);
    expect(preNodes[2].textContent).toBe('42');
    expect(preNodes[3].textContent).toBe('ValueError: bad input');
    for (const node of preNodes) {
      expect(node.textContent).not.toContain('\x1b');
    }
  });

  it('rewrites non-hash links in markdown cells to target="_blank" rel="noopener noreferrer" while keeping hash links local', async () => {
    const { body, renderer } = setupNotebook();
    const ipynb = JSON.stringify({
      metadata: { language_info: { name: 'python' } },
      cells: [
        {
          cell_type: 'markdown',
          source: [
            '# Title\n\n',
            'Visit [External](https://example.com/docs) or https://bare.example.org and [Section](#section-2).\n',
          ],
        },
      ],
    });

    await renderer(body, ipynb, { absPath: '/repo/demo.ipynb' }, {});

    const links = [...body.querySelectorAll('.blk-cell-md a[href]')];
    expect(links).toHaveLength(3);

    const ext = links.find((a) => a.getAttribute('href') === 'https://example.com/docs');
    const bare = links.find((a) => a.getAttribute('href') === 'https://bare.example.org');
    const hash = links.find((a) => a.getAttribute('href') === '#section-2');

    expect(ext.getAttribute('target')).toBe('_blank');
    expect(ext.getAttribute('rel')).toBe('noopener noreferrer');
    expect(bare.getAttribute('target')).toBe('_blank');
    expect(bare.getAttribute('rel')).toBe('noopener noreferrer');
    expect(hash.hasAttribute('target')).toBe(false);
    expect(hash.hasAttribute('rel')).toBe(false);
  });

  it('renders rich HTML/SVG output in a sandboxed resizable frame with an expand/collapse height toggle', async () => {
    const { body, renderer } = setupNotebook();
    const ipynb = JSON.stringify({
      metadata: { language_info: { name: 'python' } },
      cells: [
        {
          cell_type: 'code',
          execution_count: 2,
          source: ['df.head()'],
          outputs: [
            {
              output_type: 'display_data',
              data: {
                'text/html': ['<table><tr><td>1</td></tr></table>'],
              },
            },
          ],
        },
      ],
    });

    await renderer(body, ipynb, { absPath: '/repo/demo.ipynb' }, {});

    const frameWrap = body.querySelector('.blk-out-frame-wrap');
    const frame = body.querySelector('.blk-out-frame');
    const expandBtn = body.querySelector('.blk-out-expand');
    expect(frameWrap).not.toBeNull();
    expect(frame).not.toBeNull();
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(expandBtn).not.toBeNull();
    expect(expandBtn.getAttribute('aria-expanded')).toBe('false');
    expect(frameWrap.classList.contains('is-expanded')).toBe(false);

    expandBtn.click();
    expect(frameWrap.classList.contains('is-expanded')).toBe(true);
    expect(expandBtn.getAttribute('aria-expanded')).toBe('true');
    expect(expandBtn.textContent).toContain('收起');

    expandBtn.click();
    expect(frameWrap.classList.contains('is-expanded')).toBe(false);
    expect(expandBtn.getAttribute('aria-expanded')).toBe('false');
    expect(expandBtn.textContent).toContain('展开');
  });

  it('applies compact mobile toolbar class and disables iframe resize drag handle on mobile', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="body"></div></body></html>', {
      url: 'https://panel.test/',
      runScripts: 'outside-only',
    });
    cleanups.push(() => dom.window.close());
    const { window } = dom;
    window.MobileUI = { isMobile: () => true };
    window.Api = { activeServerId: () => 'local', nodeUrl: (_s, p) => p };
    window.eval(blocksKitSource);
    window.eval(markdownItSource);
    window.Blocks.ui.loadScript = vi.fn(() => Promise.resolve());
    window.Blocks.ui.toast = vi.fn();
    window.Blocks.ui.client = () => ({ get: vi.fn(), send: vi.fn() });
    window.eval(notebookSource);

    const renderer = window.Blocks.rendererFor('/repo/mobile.ipynb', true);
    const body = window.document.getElementById('body');
    const ipynb = JSON.stringify({
      metadata: { language_info: { name: 'python' } },
      cells: [{
        cell_type: 'code',
        execution_count: 1,
        source: ['display(df)'],
        outputs: [{ output_type: 'display_data', data: { 'text/html': ['<div>chart</div>'] } }],
      }],
    });

    await renderer(body, ipynb, { absPath: '/repo/mobile.ipynb' }, {});
    expect(body.querySelector('.blk-nb').classList.contains('blk-mobile-compact')).toBe(true);
    expect(body.querySelector('.blk-nb-bar').classList.contains('blk-mobile-compact')).toBe(true);
    const frame = body.querySelector('.blk-out-frame');
    expect(frame.style.resize).toBe('none');
    expect(frame.getAttribute('data-mobile-no-resize')).toBe('1');
  });

  it('strips interactive notebook toolbar and expand buttons from standalone FilePreview exports and bundles .blk-nb CSS', async () => {
    const dom = new JSDOM('<div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div>', {
      url: 'https://panel.test/',
      runScripts: 'outside-only',
    });
    cleanups.push(() => dom.window.close());
    const { window } = dom;
    const ipynb = JSON.stringify({
      metadata: { language_info: { name: 'python' } },
      cells: [{
        cell_type: 'code',
        execution_count: 1,
        source: ['display("hi")'],
        outputs: [{ output_type: 'display_data', data: { 'text/html': ['<div>chart</div>'] } }],
      }],
    });
    const fetch = vi.fn(async (url) => {
      const parsed = new URL(url, window.location.href);
      if (parsed.pathname.endsWith('/api/files/info')) {
        return {
          status: 200,
          json: async () => ({
            success: true,
            data: { absPath: '/repo/demo.ipynb', isText: true, isMarkdown: false, size: ipynb.length, mtimeMs: 1 },
          }),
        };
      }
      if (parsed.pathname.endsWith('/api/files/content')) {
        return {
          status: 200,
          json: async () => ({ success: true, data: { content: ipynb, language: 'json' } }),
        };
      }
      throw new Error('Unexpected fetch: ' + url);
    });
    window.Api = { activeServerId: () => 'local', nodeUrl: (_s, p) => p };
    new Function('window', 'document', 'fetch', 'Auth', readFileSync('plugins/files/client/js/file-preview.js', 'utf8'))(window, window.document, fetch);
    window.eval(blocksKitSource);
    window.eval(markdownItSource);
    window.Blocks.ui.loadScript = vi.fn(() => Promise.resolve());
    window.eval(notebookSource);

    await window.FilePreview.openFile('/repo/demo.ipynb', '%1');
    const doc = await window.FilePreview._test.buildStandaloneDoc();
    expect(doc).not.toBeNull();
    expect(doc.html).toContain('.blk-nb .blk-cell');
    const expDom = new JSDOM(doc.html);
    expect(expDom.window.document.querySelector('.blk-nb')).not.toBeNull();
    expect(expDom.window.document.querySelector('.blk-nb-bar')).toBeNull();
    expect(expDom.window.document.querySelector('.blk-out-expand')).toBeNull();
    expect(expDom.window.document.querySelector('.blk-out-frame')).not.toBeNull();
    expDom.window.close();
    window.FilePreview.close();
  });
});
