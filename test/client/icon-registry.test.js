import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const source = readFileSync('plugins/ui/client/js/icon-registry.js', 'utf8');

const REQUIRED_ICONS = [
  'menu',
  'layers',
  'file-text',
  'folder',
  'git-branch',
  'git-graph',
  'file-diff',
  'history',
  'globe',
  'server',
  'key-round',
  'settings',
  'chevron-left',
  'chevron-right',
  'chevron-down',
  'layout-grid',
  'keyboard',
  'keyboard-hide',
  'sticky-note',
  'upload',
  'paperclip',
  'ellipsis',
  'bell',
  'search',
  'wrench',
  'terminal',
  'x',
  'plus',
  'refresh',
  'activity',
  'bot',
  'check',
  'sliders',
  'shield',
  'external-link',
  'clock',
  'archive',
  'users',
  'arrow-down',
  'copy',
  'trash',
  'edit',
  'columns-3',
];

let win;
afterEach(() => win?.close());

function setup() {
  win = new JSDOM('<!doctype html><html><body></body></html>', {
    runScripts: 'outside-only',
  }).window;
  win.eval(source);
  return win.AnymuxIcons;
}

describe('AnymuxIcons registry', () => {
  it('exposes frozen SPEC and registers all 43 required semantic icons', () => {
    const icons = setup();
    expect(icons.SPEC).toEqual({
      viewBox: '0 0 24 24',
      strokeWidth: 1.75,
      sizes: { sm: 16, md: 20, lg: 24 },
    });
    expect(Object.isFrozen(icons.SPEC)).toBe(true);
    expect(Object.isFrozen(icons.SPEC.sizes)).toBe(true);

    const registered = icons.names();
    expect(registered).toHaveLength(REQUIRED_ICONS.length);
    for (const name of REQUIRED_ICONS) {
      expect(icons.has(name)).toBe(true);
      expect(registered).toContain(name);
    }

    expect(icons.has('does-not-exist')).toBe(false);
    expect(icons.has('')).toBe(false);
    expect(icons.has(null)).toBe(false);
    expect(icons.svg('does-not-exist')).toBe('');
    expect(icons.el('does-not-exist')).toBeNull();
  });

  it('enforces 24x24 / 1.75px linear geometry on every non-ellipsis icon', () => {
    const icons = setup();
    for (const name of REQUIRED_ICONS) {
      if (name === 'ellipsis') continue;
      const el = icons.el(name);
      expect(el, `expected SVG element for ${name}`).not.toBeNull();
      expect(el.tagName.toLowerCase()).toBe('svg');
      expect(el.namespaceURI).toBe('http://www.w3.org/2000/svg');
      expect(el.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(el.getAttribute('fill')).toBe('none');
      expect(el.getAttribute('stroke')).toBe('currentColor');
      expect(el.getAttribute('stroke-width')).toBe('1.75');
      expect(el.getAttribute('stroke-linecap')).toBe('round');
      expect(el.getAttribute('stroke-linejoin')).toBe('round');
      expect(el.getAttribute('width')).toBe('20');
      expect(el.getAttribute('height')).toBe('20');
      expect(el.getAttribute('data-icon')).toBe(name);
      expect(el.children.length).toBeGreaterThan(0);
      expect(el.innerHTML).not.toContain('fill="currentColor"');
    }
  });

  it('renders ellipsis with three 1.5r solid circles on a 24x24 grid', () => {
    const icons = setup();
    const el = icons.el('ellipsis');
    expect(el).not.toBeNull();
    expect(el.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(el.getAttribute('fill')).toBe('currentColor');
    expect(el.getAttribute('stroke')).toBe('none');

    const circles = Array.from(el.querySelectorAll('circle'));
    expect(circles).toHaveLength(3);
    expect(circles.map(c => c.getAttribute('cx'))).toEqual(['5', '12', '19']);
    for (const circle of circles) {
      expect(circle.getAttribute('cy')).toBe('12');
      expect(circle.getAttribute('r')).toBe('1.5');
      expect(circle.getAttribute('fill')).toBe('currentColor');
      expect(circle.getAttribute('stroke')).toBe('none');
    }
  });

  it('supports sm/md/lg/numeric sizes, custom className, and accessible labels with escaping', () => {
    const icons = setup();

    expect(icons.el('bell', { size: 'sm' }).getAttribute('width')).toBe('16');
    expect(icons.el('bell', { size: 'md' }).getAttribute('width')).toBe('20');
    expect(icons.el('bell', { size: 'lg' }).getAttribute('width')).toBe('24');
    expect(icons.el('bell', { size: 18 }).getAttribute('width')).toBe('18');
    expect(icons.el('bell', { size: 18 }).getAttribute('height')).toBe('18');
    expect(icons.el('bell', { size: 'invalid' }).getAttribute('width')).toBe('20');
    expect(icons.el('bell', { size: -4 }).getAttribute('width')).toBe('20');

    const decorative = icons.el('search', { className: 'nav-ico' });
    expect(decorative.getAttribute('class')).toBe('anymux-icon nav-ico');
    expect(decorative.getAttribute('aria-hidden')).toBe('true');
    expect(decorative.getAttribute('focusable')).toBe('false');
    expect(decorative.getAttribute('role')).toBeNull();

    const labeled = icons.el('chevron-left', {
      size: 'sm',
      className: 'back"btn',
      ariaLabel: '返回 <终端> & 主页',
    });
    expect(labeled.getAttribute('role')).toBe('img');
    expect(labeled.getAttribute('aria-label')).toBe('返回 <终端> & 主页');
    expect(labeled.getAttribute('aria-hidden')).toBeNull();
    expect(labeled.getAttribute('class')).toBe('anymux-icon back"btn');
  });
});
