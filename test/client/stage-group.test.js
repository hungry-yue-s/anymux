import { describe, expect, it } from 'vitest';
import {
  collectStagePaneIds, computeDropZone, containsStagePane, countStagePanes,
  createStageGroup, deserializeStageGroup, equalizeStageGroupBranch,
  insertPaneIntoStageGroup, normalizeRatios, planStageGroupJoins, pruneStageGroup,
  removePaneFromStageGroup, replacePaneInStageGroup, resizeStageGroupDivider,
  serializeStageGroup, stageGroupStructureSignature, stageGroupTopologyKey,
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

function simulateTmuxJoins(seedPaneId, steps) {
  let tree = pane(seedPaneId);
  const present = new Set([seedPaneId]);

  function applyJoin(node, { paneId, anchorPaneId, direction, before }) {
    const splitDir = direction === 'vertical' ? 'col' : 'row';
    if (node.type === 'pane') {
      if (node.paneId !== anchorPaneId) return { node, hit: false };
      return {
        node: {
          type: 'split',
          dir: splitDir,
          children: before ? [pane(paneId), node] : [node, pane(paneId)],
        },
        hit: true,
      };
    }
    const nextChildren = [];
    let hit = false;
    for (const child of node.children) {
      if (!hit && child.type === 'pane' && child.paneId === anchorPaneId && node.dir === splitDir) {
        hit = true;
        if (before) nextChildren.push(pane(paneId), child);
        else nextChildren.push(child, pane(paneId));
      } else if (!hit) {
        const res = applyJoin(child, { paneId, anchorPaneId, direction, before });
        if (res.hit) hit = true;
        nextChildren.push(res.node);
      } else {
        nextChildren.push(child);
      }
    }
    return { node: { ...node, children: nextChildren }, hit };
  }

  for (const step of steps) {
    expect(present.has(step.anchorPaneId)).toBe(true);
    expect(present.has(step.paneId)).toBe(false);
    const res = applyJoin(tree, step);
    expect(res.hit).toBe(true);
    tree = res.node;
    present.add(step.paneId);
  }
  return tree;
}

describe('stageGroupStructureSignature & planStageGroupJoins', () => {
  it('produces canonical ratio/dimension-independent signatures across stageGroup and tmux layoutTree', () => {
    expect(stageGroupStructureSignature(null)).toBe('');
    expect(stageGroupStructureSignature(undefined)).toBe('');
    expect(stageGroupStructureSignature({})).toBe('');
    expect(stageGroupStructureSignature({ type: 'split', dir: 'row', children: [] })).toBe('');
    expect(stageGroupStructureSignature({ type: 'split', dir: 'diag', children: [pane('%1')] })).toBe('');

    const stageCol = split('col', [0.3, 0.7], pane('%1'), pane('%2'));
    const tmuxCol = {
      type: 'split',
      dir: 'col',
      x: 0,
      y: 0,
      width: 148,
      height: 40,
      children: [
        { type: 'pane', paneId: '%1', x: 0, y: 0, width: 148, height: 12 },
        { type: 'pane', paneId: '%2', x: 0, y: 13, width: 148, height: 27 },
      ],
    };
    const tmuxRow = {
      type: 'split',
      dir: 'row',
      x: 0,
      y: 0,
      width: 148,
      height: 40,
      children: [
        { type: 'pane', paneId: '%1', x: 0, y: 0, width: 74, height: 40 },
        { type: 'pane', paneId: '%2', x: 75, y: 0, width: 73, height: 40 },
      ],
    };
    expect(stageGroupStructureSignature(stageCol)).toBe(stageGroupStructureSignature(tmuxCol));
    expect(stageGroupStructureSignature(stageCol)).not.toBe(stageGroupStructureSignature(tmuxRow));
    expect(stageGroupStructureSignature(split('col', [0.5, 0.5], pane('%2'), pane('%1'))))
      .not.toBe(stageGroupStructureSignature(stageCol));

    // Flattens adjacent same-direction splits and unwraps single-child splits
    const nestedSameDir = split('row', [0.4, 0.6],
      { type: 'split', dir: 'col', children: [pane('%1')] },
      split('row', [0.5, 0.5], pane('%2'), pane('%3')));
    const flatRow = split('row', [1 / 3, 1 / 3, 1 / 3], pane('%1'), pane('%2'), pane('%3'));
    expect(stageGroupStructureSignature(nestedSameDir)).toBe(stageGroupStructureSignature(flatRow));

    // Guards cyclic references safely
    const cyclic = { type: 'split', dir: 'row', children: [pane('%1')] };
    cyclic.children.push(cyclic);
    expect(stageGroupStructureSignature(cyclic)).toBe(stageGroupStructureSignature(pane('%1')));
  });

  it('plans exact joins for 2-pane col/row from either leaf and returns empty for invalid inputs', () => {
    expect(planStageGroupJoins(null, '%1')).toEqual([]);
    expect(planStageGroupJoins(pane('%1'), '%1')).toEqual([]);
    expect(planStageGroupJoins(split('col', [0.5, 0.5], pane('%1'), pane('%2')), '%9')).toEqual([]);

    const col2 = split('col', [0.5, 0.5], pane('%1'), pane('%2'));
    expect(planStageGroupJoins(col2, '%1')).toEqual([
      { paneId: '%2', anchorPaneId: '%1', direction: 'vertical', before: false },
    ]);
    expect(planStageGroupJoins(col2, '%2')).toEqual([
      { paneId: '%1', anchorPaneId: '%2', direction: 'vertical', before: true },
    ]);

    const row2 = split('row', [0.5, 0.5], pane('%1'), pane('%2'));
    expect(planStageGroupJoins(row2, '%1')).toEqual([
      { paneId: '%2', anchorPaneId: '%1', direction: 'horizontal', before: false },
    ]);
    expect(planStageGroupJoins(row2, '%2')).toEqual([
      { paneId: '%1', anchorPaneId: '%2', direction: 'horizontal', before: true },
    ]);
  });

  it('reconstructs 2-pane, 3-pane, and nested asymmetric row/col trees from EVERY leaf under tmux join-pane semantics', () => {
    const cases = [
      ['2-pane col', split('col', [0.5, 0.5], pane('%1'), pane('%2'))],
      ['2-pane row', split('row', [0.5, 0.5], pane('%1'), pane('%2'))],
      ['3-pane col', split('col', [0.3, 0.4, 0.3], pane('%1'), pane('%2'), pane('%3'))],
      ['3-pane row', split('row', [0.3, 0.4, 0.3], pane('%1'), pane('%2'), pane('%3'))],
      ['row([A, col([B, C])])', split('row', [0.5, 0.5], pane('%1'), split('col', [0.5, 0.5], pane('%2'), pane('%3')))],
      ['col([row([A, B]), C])', split('col', [0.5, 0.5], split('row', [0.5, 0.5], pane('%1'), pane('%2')), pane('%3'))],
      ['row([col([A, B]), col([C, D])])', split('row', [0.5, 0.5],
        split('col', [0.5, 0.5], pane('%1'), pane('%2')),
        split('col', [0.5, 0.5], pane('%3'), pane('%4')))],
      ['nested same-dir row([A, row([B, col([C, D])])])', split('row', [0.3, 0.7],
        pane('%1'),
        split('row', [0.5, 0.5], pane('%2'), split('col', [0.5, 0.5], pane('%3'), pane('%4'))))],
    ];

    for (const [label, target] of cases) {
      const targetSig = stageGroupStructureSignature(target);
      const leaves = [...collectStagePaneIds(target)];
      for (const seed of leaves) {
        const steps = planStageGroupJoins(target, seed);
        expect(steps, `${label} from seed ${seed}`).toHaveLength(leaves.length - 1);
        const rebuilt = simulateTmuxJoins(seed, steps);
        expect(stageGroupStructureSignature(rebuilt), `${label} from seed ${seed}`).toBe(targetSig);
      }
    }
  });
});
