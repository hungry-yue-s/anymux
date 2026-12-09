import { describe, expect, it } from 'vitest';
import {
  collectStagePaneIds, computeDropZone, containsStagePane, countStagePanes,
  createStageGroup, deserializeStageGroup, equalizeStageGroupBranch,
  insertPaneIntoStageGroup, normalizeRatios, pruneStageGroup, removePaneFromStageGroup,
  replacePaneInStageGroup, resizeStageGroupDivider, serializeStageGroup, stageGroupTopologyKey,
  swapPanesInStageGroup,
} from '../../plugins/workbench/client/stage-group.js';

const pane = createStageGroup;
const split = (dir, ratios, ...children) => ({ type: 'split', dir, ratios, children });
const ids = (root) => [...collectStagePaneIds(root)];

describe('Stage group', () => {
  it.each([
    ['left', 'row', ['b', 'a']], ['right', 'row', ['a', 'b']],
    ['top', 'col', ['b', 'a']], ['bottom', 'col', ['a', 'b']],
  ])('inserts on the %s', (placement, dir, order) => {
    expect(insertPaneIntoStageGroup(pane('a'), 'a', 'b', placement))
      .toEqual(split(dir, [0.5, 0.5], ...order.map(pane)));
  });

  it('retains six panes across flat and nested splits', () => {
    let root = insertPaneIntoStageGroup({ type: 'unknown' }, 'missing', 'a');
    root = insertPaneIntoStageGroup(root, 'missing', 'b');
    root = insertPaneIntoStageGroup(root, 'b', 'c', 'bottom');
    root = insertPaneIntoStageGroup(root, 'c', 'd');
    root = insertPaneIntoStageGroup(root, 'd', 'e', 'top');
    root = insertPaneIntoStageGroup(root, 'a', 'f', 'left');
    expect(ids(root)).toEqual(['f', 'a', 'b', 'c', 'e', 'd']);
    expect(countStagePanes(root)).toBe(6);
    expect(containsStagePane(root, 'e')).toBe(true);
    expect(containsStagePane(root, 'missing')).toBe(false);
  });

  it('divides the target share and preserves siblings on the same axis', () => {
    const root = split('row', [0.6, 0.3, 0.1], pane('a'), pane('b'), pane('c'));
    expect(insertPaneIntoStageGroup(root, 'b', 'd')).toEqual(
      split('row', [0.6, 0.15, 0.15, 0.1], pane('a'), pane('b'), pane('d'), pane('c')),
    );
    expect(root.ratios).toEqual([0.6, 0.3, 0.1]);
  });

  it('moves a live pane through removal and reinsertion without duplication', () => {
    const root = split('row', [0.5, 0.5], pane('a'), split('col', [0.5, 0.5], pane('b'), pane('c')));
    const moved = insertPaneIntoStageGroup(root, 'a', 'b', 'left');
    expect(moved).toEqual(split('row', [0.25, 0.25, 0.5], pane('b'), pane('a'), pane('c')));
    expect(insertPaneIntoStageGroup(root, 'b', 'b')).toBe(root);
  });

  it('replaces a leaf or swaps both existing IDs without changing ratios', () => {
    const root = split('row', [0.25, 0.75], pane('a'), pane('b'));
    expect(replacePaneInStageGroup(null, 'a', 'c')).toEqual(pane('c'));
    expect(replacePaneInStageGroup(root, 'a', 'c')).toEqual(split('row', [0.25, 0.75], pane('c'), pane('b')));
    expect(replacePaneInStageGroup(root, 'a', 'b')).toEqual(split('row', [0.25, 0.75], pane('b'), pane('a')));
    expect(swapPanesInStageGroup(root, 'b', 'absent')).toBe(root);
  });

  it('renormalizes surviving siblings and selects the next adjacent pane', () => {
    const root = split('row', [0.25, 0.25, 0.5], pane('a'), pane('b'), pane('c'));
    expect(removePaneFromStageGroup(root, 'b')).toEqual({
      root: split('row', [1 / 3, 2 / 3], pane('a'), pane('c')), nextActivePaneId: 'c',
    });
    expect(removePaneFromStageGroup(split('col', [0.5, 0.5], pane('a'), pane('b')), 'b'))
      .toEqual({ root: pane('a'), nextActivePaneId: 'a' });
    expect(removePaneFromStageGroup(pane('a'), 'a')).toEqual({ root: null, nextActivePaneId: null });
  });

  it('resizes a nested divider with an eight-percent minimum and leaves other branches intact', () => {
    const branch = split('col', [0.4, 0.4, 0.2], pane('b'), pane('c'), pane('d'));
    const root = split('row', [0.3, 0.7], pane('a'), branch);
    const resized = resizeStageGroupDivider(root, [1], 0, 1);
    expect(resized.children[1].ratios[0]).toBeCloseTo(0.72);
    expect(resized.children[1].ratios[1]).toBe(0.08);
    expect(resized.children[1].ratios[2]).toBe(0.2);
    expect(resized.ratios).toBe(root.ratios);
    expect(resizeStageGroupDivider(root, [2], 0, 0.1)).toBe(root);
    expect(equalizeStageGroupBranch(root, [1]).children[1].ratios).toEqual([1 / 3, 1 / 3, 1 / 3]);
  });

  it('uses positive equal weights when input ratios are invalid', () => {
    expect(normalizeRatios([0, Infinity, 1], 3)).toEqual([1 / 3, 1 / 3, 1 / 3]);
    expect(normalizeRatios([2, 6], 2)).toEqual([0.25, 0.75]);
    expect(normalizeRatios([], 0)).toEqual([]);
  });

  it('prunes dead panes and duplicate IDs, collapsing empty and single-child splits', () => {
    const root = split('row', [0.25, 0.25, 0.5], pane('a'), pane('dead'),
      split('col', [0.5, 0.5], pane('a'), pane('b')));
    expect(pruneStageGroup(root, new Set(['a', 'b']))).toEqual(split('row', [1 / 3, 2 / 3], pane('a'), pane('b')));
    expect(pruneStageGroup(root, ['x', 'y'], 'y')).toEqual(pane('y'));
    expect(pruneStageGroup(root, ['x', 'y'], 'missing')).toEqual(pane('x'));
    expect(pruneStageGroup(root, [])).toBeNull();
  });

  it('round-trips validated JSON and keys structure, weights and leaf order', () => {
    const root = split('row', [0.25, 0.75], pane('a'), pane('b'));
    const stored = serializeStageGroup({ ...root, unused: 'ignored' });
    expect(stored).toEqual(root);
    expect(stored.children[0]).not.toBe(root.children[0]);
    expect(deserializeStageGroup(JSON.parse(JSON.stringify(stored)), ['a', 'b'])).toEqual(root);
    expect(deserializeStageGroup(stored, ['b'])).toEqual(pane('b'));
    expect(deserializeStageGroup({ ...stored, dir: 'unknown' }, [])).toBeNull();
    const key = stageGroupTopologyKey(root);
    expect(stageGroupTopologyKey({ ...root, ratios: [0.2501, 0.7499] })).toBe(key);
    expect(stageGroupTopologyKey({ ...root, dir: 'col' })).not.toBe(key);
    expect(stageGroupTopologyKey(swapPanesInStageGroup(root, 'a', 'b'))).not.toBe(key);
    expect(stageGroupTopologyKey(equalizeStageGroupBranch(root))).not.toBe(key);
  });
});

describe('stage drop zones', () => {
  const rect = { left: 10, top: 20, width: 200, height: 130 };
  it.each([
    [11, 100, 'left'], [209, 100, 'right'], [110, 51, 'top'], [110, 149, 'bottom'],
    [110, 100, 'center'], [110, 49, null], [9, 100, null], [45, 51, 'top'],
  ])('classifies (%s, %s) as %s', (x, y, expected) => {
    expect(computeDropZone(rect, x, y)).toBe(expected);
  });
});
