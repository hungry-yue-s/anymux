import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  ALL_SPEC_TYPES,
  CHANGE_STATES,
  DIAGRAM_TYPES,
  SEMANTIC_ROLES,
  getGuideForType,
  validateSpec,
} from '../../lib/viz/schemas.js';
import { layoutDiagram, measureTextWidth } from '../../lib/viz/layout/index.js';
import { checkGeometry, checkSpec, verifySources } from '../../lib/viz/check.js';
import { extractRepoFacts } from '../../lib/viz/extract.js';

const tempDirs = [];

function makeTempDir(prefix = 'anymux-viz-core-') {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function gitIn(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('lib/viz/schemas: constants, validation, budgets, and guides', () => {
  it('exports exact canonical type, role, and change state lists', () => {
    expect(DIAGRAM_TYPES).toEqual([
      'architecture',
      'workflow',
      'sequence',
      'dataflow',
      'lifecycle',
      'erd',
      'class',
      'tree',
      'timeline',
      'waterfall',
    ]);
    expect(ALL_SPEC_TYPES).toEqual([...DIAGRAM_TYPES, 'explainer']);
    expect(SEMANTIC_ROLES).toEqual(['primary', 'storage', 'external', 'guard', 'failure', 'neutral']);
    expect(CHANGE_STATES).toEqual(['added', 'removed', 'modified', 'unchanged']);
  });

  it('provides a complete guide and valid, zero-error example for all 10 diagram types + explainer', () => {
    expect(getGuideForType('unknown-type')).toBeNull();
    expect(getGuideForType(null)).toBeNull();

    for (const type of ALL_SPEC_TYPES) {
      const guide = getGuideForType(type);
      expect(guide, `guide missing for ${type}`).not.toBeNull();
      expect(guide.type).toBe(type);
      expect(guide.title).toBeTruthy();
      expect(guide.summary).toBeTruthy();
      expect(guide.fields).toBeTruthy();
      expect(guide.budgets).toBeTruthy();
      expect(guide.example).toBeTruthy();
      expect(guide.example.type).toBe(type);

      const res = checkSpec(guide.example);
      expect(res.ok, `${type} failed checkSpec: ${JSON.stringify(res.errors)}`).toBe(true);
      expect(res.errors).toEqual([]);
      expect(res.kind).toBe(type);

      if (type === 'explainer') {
        expect(res.scene).toBeNull();
        expect(res.embeddedScenes.length).toBeGreaterThanOrEqual(1);
        for (const emb of res.embeddedScenes) {
          expect(emb.scene.width).toBeGreaterThan(0);
          expect(emb.scene.height).toBeGreaterThan(0);
        }
      } else {
        expect(res.scene).not.toBeNull();
        expect(res.scene.kind).toBe(type);
        expect(res.scene.width).toBeGreaterThan(0);
        expect(res.scene.height).toBeGreaterThan(0);
        expect(res.scene.nodes.length).toBeGreaterThan(0);
      }
    }
  });

  it('rejects invalid roots, unknown types, missing references, duplicate IDs, and cycles', () => {
    expect(validateSpec(null).ok).toBe(false);
    expect(validateSpec([]).ok).toBe(false);

    const badType = validateSpec({ type: 'pie-chart', title: 'Invalid' });
    expect(badType.ok).toBe(false);
    expect(badType.errors[0].code).toBe('INVALID_SPEC_TYPE');

    const emptyNodes = validateSpec({ type: 'architecture', title: 'Empty', nodes: [] });
    expect(emptyNodes.ok).toBe(false);
    expect(emptyNodes.errors.some((e) => e.code === 'EMPTY_DIAGRAM')).toBe(true);

    const badRefs = validateSpec({
      type: 'architecture',
      title: 'Broken refs',
      groups: [
        { id: 'g1', label: 'G1', parentId: 'g2' },
        { id: 'g2', label: 'G2', parentId: 'g1' },
      ],
      nodes: [
        { id: 'n1', label: 'A', groupId: 'missing-group' },
        { id: 'n1', label: 'Dup' },
      ],
      edges: [
        { from: 'n1', to: 'ghost-node' },
      ],
    });
    expect(badRefs.ok).toBe(false);
    const codes = badRefs.errors.map((e) => e.code);
    expect(codes).toContain('DUPLICATE_NODE_ID');
    expect(codes).toContain('UNKNOWN_GROUP_REF');
    expect(codes).toContain('GROUP_CYCLE');
    expect(codes).toContain('UNKNOWN_EDGE_ENDPOINT');
  });

  it('validates explainer panels and rejects nested explainer inside diagram panel', () => {
    const nested = validateSpec({
      type: 'explainer',
      title: 'Bad nested explainer',
      verdict: { summary: 'Test' },
      panels: [
        {
          kind: 'diagram',
          spec: {
            type: 'explainer',
            title: 'Inner',
            verdict: { summary: 'No' },
            panels: [{ kind: 'callout', body: 'Inner body' }],
          },
        },
      ],
    });
    expect(nested.ok).toBe(false);
    expect(nested.errors.some((e) => e.code === 'NESTED_EXPLAINER_FORBIDDEN')).toBe(true);

    const brokenInner = validateSpec({
      type: 'explainer',
      title: 'Broken inline diagram',
      verdict: { summary: 'Test' },
      panels: [
        {
          kind: 'diagram',
          spec: {
            type: 'workflow',
            title: 'Inner',
            nodes: [{ id: 'a', label: 'A' }],
            edges: [{ from: 'a', to: 'missing' }],
          },
        },
      ],
    });
    expect(brokenInner.ok).toBe(false);
    expect(brokenInner.errors[0].path).toContain('panels[0].spec.');
  });

  it('enforces sequence block bounds, tree cycles, and budget warnings', () => {
    const badSeq = validateSpec({
      type: 'sequence',
      title: 'Bad block',
      nodes: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ],
      edges: [{ from: 'a', to: 'b', label: 'msg' }],
      blocks: [{ kind: 'alt', label: 'Overflow', fromStep: 0, toStep: 3 }],
    });
    expect(badSeq.ok).toBe(false);
    expect(badSeq.errors.some((e) => e.code === 'INVALID_BLOCK_RANGE')).toBe(true);

    const cyclicTree = validateSpec({
      type: 'tree',
      title: 'Cycle tree',
      nodes: [
        { id: 'a', label: 'A', parentId: 'b' },
        { id: 'b', label: 'B', parentId: 'a' },
      ],
    });
    expect(cyclicTree.ok).toBe(false);
    expect(cyclicTree.errors.some((e) => e.code === 'TREE_CYCLE')).toBe(true);

    const longLabel = validateSpec({
      type: 'architecture',
      title: 'Budget warning test',
      nodes: [{ id: 'a', label: '这是一个特别特别长的中文节点标题用于测试预算告警机制是否生效超过阈值' }],
    });
    expect(longLabel.ok).toBe(true);
    expect(longLabel.warnings.some((w) => w.code === 'BUDGET_LABEL_LENGTH')).toBe(true);
  });
});

describe('lib/viz/layout: deterministic SceneGraph & CJK sizing', () => {
  it('measures CJK characters at ~1.8x Latin width', () => {
    const latinW = measureTextWidth('abcdefghij', 14);
    const cjkW = measureTextWidth('中文测试字符宽度计算', 14);
    const ratio = cjkW / latinW;
    expect(ratio).toBeGreaterThan(1.65);
    expect(ratio).toBeLessThan(2.05);
  });

  it('produces identical deterministic SceneGraph across repeated runs and covers all normalized fields', () => {
    for (const type of DIAGRAM_TYPES) {
      const spec = getGuideForType(type).example;
      const v = validateSpec(spec);
      expect(v.ok).toBe(true);

      const s1 = layoutDiagram(v.data);
      const s2 = layoutDiagram(v.data);
      expect(s1).toEqual(s2);

      // Verify normalized SceneGraph contract shape
      expect(s1).toHaveProperty('kind', type);
      expect(s1).toHaveProperty('title');
      expect(s1).toHaveProperty('subtitle');
      expect(s1).toHaveProperty('meta');
      expect(typeof s1.width).toBe('number');
      expect(typeof s1.height).toBe('number');
      expect(Array.isArray(s1.groups)).toBe(true);
      expect(Array.isArray(s1.nodes)).toBe(true);
      expect(Array.isArray(s1.edges)).toBe(true);
      expect(Array.isArray(s1.lanes)).toBe(true);
      expect(Array.isArray(s1.blocks)).toBe(true);
      expect(Array.isArray(s1.legend)).toBe(true);
      expect(Array.isArray(s1.cards)).toBe(true);
    }
  });

  it('handles complex nested groups, bidirectional edges, self-loops, concurrent timelines, and LR trees cleanly', () => {
    const nestedArch = {
      type: 'architecture',
      title: '多层嵌套架构与双向循环流',
      groups: [
        { id: 'edge', label: '接入层', role: 'external' },
        { id: 'core', label: '核心集群', role: 'primary' },
        { id: 'sub', label: '执行子网', role: 'guard', parentId: 'core' },
        { id: 'store', label: '存储层', role: 'storage' },
      ],
      nodes: [
        { id: 'gw', label: '边缘网关', groupId: 'edge', role: 'external' },
        { id: 'router', label: '流量路由', groupId: 'core', role: 'primary' },
        { id: 'auth', label: '鉴权守卫', groupId: 'sub', role: 'guard' },
        { id: 'exec', label: '任务执行器', groupId: 'sub', role: 'primary' },
        { id: 'dlq', label: '死信队列', groupId: 'core', role: 'failure' },
        { id: 'db', label: '主数据库', groupId: 'store', role: 'storage' },
      ],
      edges: [
        { from: 'gw', to: 'router', label: 'HTTPS' },
        { from: 'router', to: 'auth', label: '验签' },
        { from: 'auth', to: 'router', label: '放行令牌', style: 'dashed' },
        { from: 'router', to: 'exec', label: '派发' },
        { from: 'exec', to: 'exec', label: '重试' },
        { from: 'exec', to: 'dlq', label: '熔断', role: 'failure' },
        { from: 'exec', to: 'db', label: '落库' },
      ],
    };
    const rArch = checkSpec(nestedArch);
    expect(rArch.ok, JSON.stringify(rArch.errors)).toBe(true);
    const subGroup = rArch.scene.groups.find((g) => g.id === 'sub');
    const coreGroup = rArch.scene.groups.find((g) => g.id === 'core');
    expect(subGroup.depth).toBe(1);
    expect(subGroup.parentId).toBe('core');
    expect(coreGroup.parentId).toBeNull();

    // Concurrent events on same timeline lane pack into sub-rows without overlap
    const concurrentTimeline = {
      type: 'timeline',
      title: '同刻并发时间线',
      lanes: [{ id: 'ops', label: '运维轨' }],
      nodes: [
        { id: 'a', label: '事件一', timestamp: '2026-12-29T10:00:00Z', lane: 'ops' },
        { id: 'b', label: '事件二', timestamp: '2026-12-29T10:00:00Z', lane: 'ops' },
        { id: 'c', label: '事件三', timestamp: '2026-12-29T10:00:00Z', lane: 'ops' },
        { id: 'd', label: '恢复', timestamp: '2026-12-29T10:10:00Z', lane: 'ops' },
      ],
      edges: [{ from: 'a', to: 'd', label: '闭环' }],
    };
    const rTl = checkSpec(concurrentTimeline);
    expect(rTl.ok, JSON.stringify(rTl.errors)).toBe(true);

    // LR multi-root tree with cross-edge
    const lrTree = {
      type: 'tree',
      title: 'LR 多根树',
      meta: { direction: 'LR' },
      nodes: [
        { id: 'r1', label: '根 A' },
        { id: 'c1', label: '叶 A1', parentId: 'r1' },
        { id: 'c2', label: '叶 A2', parentId: 'r1' },
        { id: 'r2', label: '根 B' },
        { id: 'c3', label: '叶 B1', parentId: 'r2' },
      ],
      edges: [{ from: 'c2', to: 'c3', label: '跨枝联动', style: 'dashed' }],
    };
    const rTree = checkSpec(lrTree);
    expect(rTree.ok, JSON.stringify(rTree.errors)).toBe(true);
    expect(rTree.scene.edges.length).toBe(4); // 3 parentId edges + 1 cross edge

    // Portrait sidebar default: architecture, workflow (vertical swimlanes), dataflow, lifecycle default to 'TB',
    // while explicit meta.direction: 'LR' switches back cleanly with zero geometry collisions.
    for (const type of ['architecture', 'workflow', 'dataflow', 'lifecycle']) {
      const g = getGuideForType(type);
      const specNoDir = structuredClone(g.example);
      delete specNoDir.meta?.direction;
      const rTb = checkSpec(specNoDir);
      expect(rTb.ok, `${type} default TB failed: ${JSON.stringify(rTb.errors)}`).toBe(true);
      expect(rTb.scene.meta.direction).toBe('TB');

      const specLr = structuredClone(g.example);
      specLr.meta = { ...(specLr.meta || {}), direction: 'LR' };
      const rLr = checkSpec(specLr);
      expect(rLr.ok, `${type} explicit LR failed: ${JSON.stringify(rLr.errors)}`).toBe(true);
      expect(rLr.scene.meta.direction).toBe('LR');
    }

    // Verify vertical swimlane geometry for default TB workflow vs horizontal for LR workflow
    const wfTb = checkSpec(getGuideForType('workflow').example);
    expect(wfTb.scene.lanes.length).toBe(3);
    expect(wfTb.scene.lanes[0].orientation).toBe('vertical');
    expect(wfTb.scene.lanes[1].x).toBeGreaterThan(wfTb.scene.lanes[0].x);
    expect(wfTb.scene.lanes[1].y).toBe(wfTb.scene.lanes[0].y);

    // Row-0 self-loop must clear the vertical lane header (y + 30)
    const wfSelf = structuredClone(getGuideForType('workflow').example);
    wfSelf.edges.push({ from: 'extract', to: 'extract', label: '重试' });
    const rWfSelf = checkSpec(wfSelf);
    expect(rWfSelf.ok, JSON.stringify(rWfSelf.errors)).toBe(true);
    const selfEdge = rWfSelf.scene.edges.at(-1);
    const laneHeaderBottom = rWfSelf.scene.lanes[0].y + 30;
    expect(Math.min(...selfEdge.points.map((p) => p.y))).toBeGreaterThan(laneHeaderBottom);
    expect(selfEdge.labelPos.y).toBeGreaterThan(laneHeaderBottom);

    // Cross-column branch must not overlap collinear horizontal segments of other edges
    const wfCross = structuredClone(getGuideForType('workflow').example);
    wfCross.edges.push({ from: 'draft', to: 'build', label: '跨列' });
    const rWfCross = checkSpec(wfCross);
    expect(rWfCross.ok, JSON.stringify(rWfCross.errors)).toBe(true);
    const hSegs = [];
    for (const e of rWfCross.scene.edges) {
      for (let i = 0; i < e.points.length - 1; i++) {
        const a = e.points[i];
        const b = e.points[i + 1];
        if (Math.abs(a.y - b.y) < 1) {
          hSegs.push({ edge: e.id, y: a.y, x1: Math.min(a.x, b.x), x2: Math.max(a.x, b.x) });
        }
      }
    }
    for (let i = 0; i < hSegs.length; i++) {
      for (let j = i + 1; j < hSegs.length; j++) {
        if (hSegs[i].edge === hSegs[j].edge) continue;
        if (Math.abs(hSegs[i].y - hSegs[j].y) < 1.5) {
          expect(Math.min(hSegs[i].x2, hSegs[j].x2) - Math.max(hSegs[i].x1, hSegs[j].x1)).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('handles minimal 1-node specs across all 10 diagram types and parallel edges cleanly', () => {
    for (const type of DIAGRAM_TYPES) {
      const minimal = {
        type,
        title: `Minimal ${type}`,
        nodes: [{ id: 'solo', label: '单节点验证' }],
      };
      const res = checkSpec(minimal);
      expect(res.ok, `minimal ${type} failed: ${JSON.stringify(res.errors)}`).toBe(true);
    }

    const parallel = {
      type: 'dataflow',
      title: '并行双向通道',
      nodes: [
        { id: 'a', label: '生产者' },
        { id: 'b', label: '消费者' },
      ],
      edges: [
        { from: 'a', to: 'b', label: '主通道' },
        { from: 'a', to: 'b', label: '旁路通道', style: 'dashed' },
        { from: 'b', to: 'a', label: 'ACK 回执', style: 'dotted' },
      ],
    };
    const rPar = checkSpec(parallel);
    expect(rPar.ok, JSON.stringify(rPar.errors)).toBe(true);
  });

  it('routes node IDs containing colons (e.g. foo:a -> bar:b:1) without crashing', () => {
    const colonSpec = {
      type: 'architecture',
      title: '带冒号节点 ID 路由回归',
      nodes: [
        { id: 'svc:edge:gw', label: '边缘网关', role: 'external' },
        { id: 'svc:core:api', label: '核心 API', role: 'primary' },
        { id: 'db:pg:main', label: '主库', role: 'storage' },
      ],
      edges: [
        { from: 'svc:edge:gw', to: 'svc:core:api', label: 'HTTPS' },
        { from: 'svc:core:api', to: 'db:pg:main', label: 'SQL' },
      ],
    };
    const res = checkSpec(colonSpec);
    expect(res.ok, JSON.stringify(res.errors)).toBe(true);
    expect(res.scene.edges).toHaveLength(2);
    expect(res.scene.edges[0].points.length).toBeGreaterThanOrEqual(2);
  });

  it('anchors identical-timestamp timeline events to the same time coordinate without fabricating order', () => {
    const sameTsSpec = {
      type: 'timeline',
      title: '全员同刻并发事件',
      lanes: [{ id: 'ops', label: '运维轨' }],
      nodes: [
        { id: 'e1', label: '并发事件甲', timestamp: '2026-12-29T10:00:00Z', lane: 'ops' },
        { id: 'e2', label: '并发事件乙（更宽标题测试）', timestamp: '2026-12-29T10:00:00Z', lane: 'ops' },
        { id: 'e3', label: '并发事件丙', timestamp: '2026-12-29T10:00:00Z', lane: 'ops' },
      ],
    };
    const res = checkSpec(sameTsSpec);
    expect(res.ok, JSON.stringify(res.errors)).toBe(true);
    const centers = res.scene.nodes.map((n) => Math.round(n.x + n.width / 2));
    // All 3 events share the same time anchor X (within 1px rounding) and stack vertically
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
    const ys = res.scene.nodes.map((n) => n.y);
    expect(new Set(ys).size).toBe(3);

    // Shorter later event must stay to the right of wider earlier event by center anchor
    const mixedWidthSpec = {
      type: 'timeline',
      title: '宽早卡与短晚卡锚点顺序回归',
      lanes: [{ id: 'ops', label: '运维轨' }],
      nodes: [
        { id: 'early-wide', label: '非常非常长的早期故障触发标题用于拉宽卡片', timestamp: '2026-12-29T10:00:00Z', lane: 'ops' },
        { id: 'late-short', label: '恢复', timestamp: '2026-12-29T10:01:00Z', lane: 'ops' },
        { id: 'final', label: '复盘归档', timestamp: '2026-12-29T10:30:00Z', lane: 'ops' },
      ],
    };
    const rMixed = checkSpec(mixedWidthSpec);
    expect(rMixed.ok, JSON.stringify(rMixed.errors)).toBe(true);
    const earlyN = rMixed.scene.nodes.find((n) => n.id === 'early-wide');
    const lateN = rMixed.scene.nodes.find((n) => n.id === 'late-short');
    expect(lateN.x + lateN.width / 2).toBeGreaterThan(earlyN.x + earlyN.width / 2);
  });

  it('exposes waterfall meta.timeAxis aligned to true proportional time even with short late spans', () => {
    const wfSpec = {
      type: 'waterfall',
      title: '短耗时尾部 Span 对齐回归',
      nodes: [
        { id: 'total', label: '总请求', startMs: 0, durationMs: 1000, role: 'primary' },
        { id: 'mid', label: '中间阶段', startMs: 250, durationMs: 500, parentId: 'total', role: 'storage' },
        { id: 'tail', label: '收尾钩子', startMs: 995, durationMs: 5, parentId: 'total', role: 'guard' },
      ],
    };
    const res = checkSpec(wfSpec);
    expect(res.ok, JSON.stringify(res.errors)).toBe(true);

    const axis = res.scene.meta.timeAxis;
    expect(axis).toBeTruthy();
    expect(axis.minMs).toBe(0);
    expect(axis.maxMs).toBe(1000);
    expect(axis.axisWidth).toBeGreaterThan(0);

    const totalNode = res.scene.nodes.find((n) => n.id === 'total');
    const midNode = res.scene.nodes.find((n) => n.id === 'mid');
    const tailNode = res.scene.nodes.find((n) => n.id === 'tail');

    expect(totalNode.x).toBe(axis.axisStartX);
    expect(totalNode.width).toBe(axis.axisWidth);
    expect(midNode.x).toBe(Math.round(axis.axisStartX + 0.25 * axis.axisWidth));
    expect(tailNode.x).toBe(Math.round(axis.axisStartX + 0.995 * axis.axisWidth));
    // Visual min width of tail bar must NOT alter axisWidth or maxMs, yet remains inside viewport
    expect(tailNode.width).toBeGreaterThanOrEqual(20);
    expect(tailNode.x + tailNode.width).toBeLessThanOrEqual(res.scene.width);
  });
});

describe('lib/viz/check: geometry collision gate & source verification', () => {
  it('detects intentional node overlap, edge-through-node, label-node, and label-label collisions', () => {
    const brokenScene = {
      kind: 'architecture',
      title: 'Intentional Failures',
      subtitle: '',
      meta: {},
      width: 800,
      height: 400,
      groups: [],
      nodes: [
        { id: 'a', label: 'Node A', x: 50, y: 100, width: 160, height: 60 },
        { id: 'b', label: 'Node B (overlaps A)', x: 140, y: 120, width: 160, height: 60 },
        { id: 'blocker', label: 'Middle Blocker', x: 350, y: 100, width: 160, height: 60 },
        { id: 'c', label: 'Node C', x: 600, y: 100, width: 160, height: 60 },
      ],
      edges: [
        {
          id: 'e-through',
          from: 'a',
          to: 'c',
          label: 'Cuts through blocker',
          points: [{ x: 210, y: 130 }, { x: 600, y: 130 }],
          labelPos: { x: 360, y: 110, width: 120, height: 22 }, // overlaps blocker node!
        },
        {
          id: 'e-label-clash',
          from: 'b',
          to: 'c',
          label: 'Clashing label',
          points: [{ x: 300, y: 150 }, { x: 300, y: 240 }, { x: 680, y: 240 }, { x: 680, y: 160 }],
          labelPos: { x: 370, y: 115, width: 100, height: 22 }, // overlaps e-through label & blocker!
        },
      ],
      lanes: [],
      blocks: [],
      legend: [],
      cards: [],
    };

    const geo = checkGeometry(brokenScene);
    expect(geo.ok).toBe(false);
    const codes = new Set(geo.errors.map((e) => e.code));
    expect(codes.has('NODE_OVERLAP')).toBe(true);
    expect(codes.has('EDGE_THROUGH_NODE')).toBe(true);
    expect(codes.has('LABEL_NODE_COLLISION')).toBe(true);
    expect(codes.has('LABEL_LABEL_COLLISION')).toBe(true);
    for (const err of geo.errors) {
      expect(err.hint).toBeTruthy();
    }
  });

  it('detects out-of-viewport nodes and too-small nodes', () => {
    const badScene = {
      kind: 'architecture',
      title: 'Viewport errors',
      width: 400,
      height: 200,
      groups: [],
      nodes: [
        { id: 'tiny', label: 'Tiny', x: 20, y: 20, width: 20, height: 15 },
        { id: 'outside', label: 'Out', x: 350, y: 180, width: 120, height: 60 },
      ],
      edges: [],
      lanes: [],
      blocks: [],
      legend: [],
      cards: [],
    };
    const geo = checkGeometry(badScene);
    expect(geo.ok).toBe(false);
    const codes = new Set(geo.errors.map((e) => e.code));
    expect(codes.has('NODE_TOO_SMALL')).toBe(true);
    expect(codes.has('OUT_OF_VIEWPORT')).toBe(true);
  });

  it('verifies source files, line bounds, path traversal rejection, and nested explainer sources', () => {
    const repo = makeTempDir('anymux-viz-src-');
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'src', 'app.js'),
      'export function startApp() {\n  return 42;\n}\n',
    );
    // External file outside repo for symlink escape test
    const outsideDir = makeTempDir('anymux-viz-outside-');
    const outsideFile = path.join(outsideDir, 'secret.txt');
    fs.writeFileSync(outsideFile, 'secret\n');
    fs.symlinkSync(outsideFile, path.join(repo, 'src', 'escape-link.txt'));

    // Valid source citation inside diagram & explainer
    const goodSpec = {
      type: 'explainer',
      title: 'Source verification',
      verdict: { summary: 'Valid citations' },
      panels: [
        {
          kind: 'diagram',
          spec: {
            type: 'architecture',
            title: 'App',
            nodes: [
              {
                id: 'app',
                label: 'App Entry',
                sources: [{ file: 'src/app.js', lines: [1, 3], symbol: 'startApp' }],
              },
            ],
          },
        },
        {
          kind: 'evidence',
          items: [
            {
              label: 'Entry',
              sources: [{ file: 'src/app.js', lines: [2] }],
            },
          ],
        },
      ],
    };
    const okRes = checkSpec(goodSpec, { repoRoot: repo });
    expect(okRes.ok, JSON.stringify(okRes.errors)).toBe(true);
    expect(okRes.provenance).toMatchObject({ repoRoot: repo });
    expect(okRes.provenance.verifiedAt).toBeTruthy();

    // Failing cases: line out of bounds, missing file, path traversal, symlink escape, .git internals
    const badSourcesSpec = {
      type: 'architecture',
      title: 'Bad sources',
      nodes: [
        {
          id: 'n1',
          label: 'Out of range',
          sources: [
            { file: 'src/app.js', lines: [1, 99] },
            { file: 'src/does-not-exist.js', lines: [1] },
            { file: '../../etc/passwd' },
            { file: 'src/escape-link.txt' },
            { file: '.git/config' },
          ],
        },
      ],
    };
    const badRes = verifySources(badSourcesSpec, repo);
    expect(badRes.ok).toBe(false);
    expect(badRes.checked).toBe(5);
    const errCodes = badRes.errors.map((e) => e.code);
    expect(errCodes).toContain('SOURCE_LINE_OUT_OF_RANGE');
    expect(errCodes).toContain('SOURCE_FILE_NOT_FOUND');
    expect(errCodes).toContain('SOURCE_PATH_ESCAPE');
    expect(errCodes).toContain('SOURCE_INVALID_PATH');
    // Both '..' traversal AND symlink escape produce SOURCE_PATH_ESCAPE
    expect(errCodes.filter((c) => c === 'SOURCE_PATH_ESCAPE').length).toBe(2);

    // diff-summary must independently verify non-removed f.path + f.lines EVEN when f.sources is present
    const diffSummarySpec = {
      type: 'explainer',
      title: 'Diff summary source gate',
      verdict: { summary: 'Check f.path even with f.sources' },
      panels: [
        {
          kind: 'diff-summary',
          files: [
            {
              path: 'src/app.js',
              status: 'modified',
              lines: [1, 999],
              sources: [{ file: 'src/app.js', lines: [1, 2] }],
            },
            {
              path: '../../etc/passwd',
              status: 'modified',
              sources: [{ file: 'src/app.js', lines: [1] }],
            },
            {
              path: 'src/already-deleted.js',
              status: 'removed',
            },
          ],
        },
      ],
    };
    const diffRes = verifySources(diffSummarySpec, repo);
    expect(diffRes.ok).toBe(false);
    const diffCodes = diffRes.errors.map((e) => e.code);
    expect(diffCodes).toContain('SOURCE_LINE_OUT_OF_RANGE');
    expect(diffCodes).toContain('SOURCE_PATH_ESCAPE');
    // Removed file should NOT trigger SOURCE_FILE_NOT_FOUND
    expect(diffCodes).not.toContain('SOURCE_FILE_NOT_FOUND');
  });
});

describe('lib/viz/extract: repo imports, symbols, and git diff extraction', () => {
  it('extracts files, symbols, local import/re-export edges, entry BFS, and real git diff', () => {
    const repo = makeTempDir('anymux-viz-git-');
    gitIn(repo, ['init']);
    gitIn(repo, ['config', 'user.email', 'test@anymux.local']);
    gitIn(repo, ['config', 'user.name', 'Anymux Test']);

    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'src', 'util.js'),
      'export function formatName(x) {\n  return String(x).trim();\n}\n',
    );
    fs.writeFileSync(
      path.join(repo, 'src', 'service.js'),
      "import { formatName } from './util.js';\nexport class UserService {\n  greet(u) { return formatName(u); }\n}\n",
    );
    fs.writeFileSync(
      path.join(repo, 'src', 'index.js'),
      "export { UserService } from './service.js';\n",
    );
    fs.writeFileSync(
      path.join(repo, 'src', 'unused.js'),
      'export const UNUSED = 1;\n',
    );

    gitIn(repo, ['add', '.']);
    gitIn(repo, ['commit', '-m', 'init']);

    // Second commit: modify service.js, add router.js, delete unused.js
    fs.writeFileSync(
      path.join(repo, 'src', 'service.js'),
      "import { formatName } from './util.js';\nexport class UserService {\n  greet(u) { return 'hi ' + formatName(u); }\n}\n",
    );
    fs.writeFileSync(
      path.join(repo, 'src', 'router.js'),
      "import { UserService } from './service.js';\nexport function createRouter() { return new UserService(); }\n",
    );
    fs.unlinkSync(path.join(repo, 'src', 'unused.js'));
    gitIn(repo, ['add', '-A']);
    gitIn(repo, ['commit', '-m', 'update service and add router']);

    // 1. Full scope extraction
    const allFacts = extractRepoFacts({ repoRoot: repo, scope: 'src' });
    expect(allFacts.commit).toMatch(/^[0-9a-f]{7,}$/);
    expect(allFacts.branch).toBeTruthy();
    expect(allFacts.diff).toBeNull();
    expect(allFacts.files.map((f) => f.path).sort()).toEqual([
      'src/index.js',
      'src/router.js',
      'src/service.js',
      'src/util.js',
    ]);
    expect(allFacts.edges).toEqual(expect.arrayContaining([
      { from: 'src/index.js', to: 'src/service.js', kind: 're-export' },
      { from: 'src/router.js', to: 'src/service.js', kind: 'import' },
      { from: 'src/service.js', to: 'src/util.js', kind: 'import' },
    ]));
    const svc = allFacts.files.find((f) => f.path === 'src/service.js');
    expect(svc.exports).toContain('UserService');
    expect(svc.symbols.some((s) => s.name === 'UserService' && s.kind === 'class' && s.line === 2)).toBe(true);

    // 2. Entry BFS extraction (starts at src/router.js -> service.js -> util.js, excludes index.js)
    const bfsFacts = extractRepoFacts({ repoRoot: repo, entry: 'src/router.js' });
    expect(bfsFacts.files.map((f) => f.path).sort()).toEqual([
      'src/router.js',
      'src/service.js',
      'src/util.js',
    ]);

    // 3. Git diff range extraction
    const diffFacts = extractRepoFacts({ repoRoot: repo, diff: 'HEAD~1..HEAD' });
    expect(diffFacts.diff).not.toBeNull();
    expect(diffFacts.diff.range).toBe('HEAD~1..HEAD');
    expect(diffFacts.diff.files).toEqual(expect.arrayContaining([
      { status: 'added', path: 'src/router.js' },
      { status: 'modified', path: 'src/service.js' },
      { status: 'removed', path: 'src/unused.js' },
    ]));
    // Includes diff files + 1-hop imported dependency (src/util.js)
    expect(diffFacts.files.map((f) => f.path)).toEqual(expect.arrayContaining([
      'src/router.js',
      'src/service.js',
      'src/util.js',
    ]));
  });

  it('rejects unsafe diff ranges, path traversal, and symlink escapes in scope/entry', () => {
    const repo = makeTempDir('anymux-viz-sec-');
    const outside = makeTempDir('anymux-viz-out-');
    const secretFile = path.join(outside, 'secret.js');
    fs.writeFileSync(secretFile, 'export const s = 1;\n');
    fs.symlinkSync(outside, path.join(repo, 'link-dir'));
    fs.symlinkSync(secretFile, path.join(repo, 'link-file.js'));

    expect(() => extractRepoFacts({ repoRoot: repo, diff: '--exec=whoami' })).toThrow(/Unsafe git diff/);
    expect(() => extractRepoFacts({ repoRoot: repo, diff: 'HEAD; rm -rf /' })).toThrow(/Unsafe git diff/);
    expect(() => extractRepoFacts({ repoRoot: repo, scope: '../../etc' })).toThrow(/escapes repoRoot/);
    expect(() => extractRepoFacts({ repoRoot: repo, entry: '../secret.js' })).toThrow(/escapes repoRoot/);
    expect(() => extractRepoFacts({ repoRoot: repo, scope: 'link-dir' })).toThrow(/escapes repoRoot/);
    expect(() => extractRepoFacts({ repoRoot: repo, entry: 'link-file.js' })).toThrow(/escapes repoRoot/);
  });

  it('throws on failing git diff range, preserves CJK/space diff paths (-z), captures side-effect imports, and flags BFS truncation', () => {
    const repo = makeTempDir('anymux-viz-edge-');
    gitIn(repo, ['init']);
    gitIn(repo, ['config', 'user.email', 'test@anymux.local']);
    gitIn(repo, ['config', 'user.name', 'Anymux Test']);

    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', 'setup.js'), 'export const READY = true;\n');
    fs.writeFileSync(path.join(repo, 'src', 'leaf.js'), 'export const LEAF = 1;\n');
    fs.writeFileSync(
      path.join(repo, 'src', 'app.js'),
      "import { LEAF } from './leaf.js';\nexport const app = () => LEAF;\n",
    );
    fs.writeFileSync(
      path.join(repo, 'src', 'main.js'),
      "import './setup.js';\nimport { app } from './app.js';\nexport const run = () => app();\n",
    );
    fs.writeFileSync(path.join(repo, 'src', '旧名称 文件.js'), 'export const oldName = 1;\n');

    gitIn(repo, ['add', '.']);
    gitIn(repo, ['commit', '-m', 'base commit']);

    // Rename CJK + space file and add another CJK file
    fs.renameSync(path.join(repo, 'src', '旧名称 文件.js'), path.join(repo, 'src', '新名称 文件.js'));
    fs.writeFileSync(path.join(repo, 'src', '中文 模块.js'), 'export const zh = 2;\n');
    gitIn(repo, ['add', '-A']);
    gitIn(repo, ['commit', '-m', 'cjk and space filenames']);

    // 1. Failing --diff range throws explicit error instead of silently returning empty diff
    expect(() => extractRepoFacts({ repoRoot: repo, diff: 'nonexistent_ref_xyz..HEAD' })).toThrow(
      /Failed to extract git diff/,
    );

    // 2. -z parsing preserves CJK & space paths verbatim (no octal quoting, no trim)
    const diffFacts = extractRepoFacts({ repoRoot: repo, diff: 'HEAD~1..HEAD' });
    expect(diffFacts.diff.files).toEqual(expect.arrayContaining([
      { status: 'renamed', oldPath: 'src/旧名称 文件.js', path: 'src/新名称 文件.js' },
      { status: 'added', path: 'src/中文 模块.js' },
    ]));

    // 3. Side-effect import followed by clause import is NOT swallowed
    const fullBfs = extractRepoFacts({ repoRoot: repo, entry: 'src/main.js', maxFiles: 10 });
    const mainFile = fullBfs.files.find((f) => f.path === 'src/main.js');
    expect(mainFile.imports).toEqual(expect.arrayContaining(['./setup.js', './app.js']));
    expect(fullBfs.edges).toEqual(expect.arrayContaining([
      { from: 'src/main.js', to: 'src/setup.js', kind: 'import' },
      { from: 'src/main.js', to: 'src/app.js', kind: 'import' },
      { from: 'src/app.js', to: 'src/leaf.js', kind: 'import' },
    ]));
    expect(fullBfs.summary.truncated).toBe(false);

    // 4. Entry BFS hitting maxFiles cap accurately marks truncated: true (even on deeper leaf)
    const truncBfs = extractRepoFacts({ repoRoot: repo, entry: 'src/main.js', maxFiles: 3 });
    expect(truncBfs.files).toHaveLength(3);
    expect(truncBfs.summary.truncated).toBe(true);

    // Exact cap matching all reachable files (4 files: main, setup, app, leaf) is NOT truncated
    const exactBfs = extractRepoFacts({ repoRoot: repo, entry: 'src/main.js', maxFiles: 4 });
    expect(exactBfs.files).toHaveLength(4);
    expect(exactBfs.summary.truncated).toBe(false);

    // 5. Subdirectory repoRoot with diff uses --relative so diff.files, files, and edges align
    fs.writeFileSync(path.join(repo, 'root-only.js'), 'export const ROOT = 1;\n');
    fs.writeFileSync(
      path.join(repo, 'src', 'sub-added.js'),
      "import { LEAF } from './leaf.js';\nexport const sub = () => LEAF;\n",
    );
    gitIn(repo, ['add', '-A']);
    gitIn(repo, ['commit', '-m', 'touch root and src']);

    const subFacts = extractRepoFacts({ repoRoot: path.join(repo, 'src'), diff: 'HEAD~1..HEAD' });
    expect(subFacts.diff.files).toEqual([
      { status: 'added', path: 'sub-added.js' },
    ]);
    expect(subFacts.files.map((f) => f.path).sort()).toEqual(['leaf.js', 'sub-added.js']);
    expect(subFacts.edges).toEqual([
      { from: 'sub-added.js', to: 'leaf.js', kind: 'import' },
    ]);

    // 6. Oversized entry file (> 512 KiB) throws explicit error before enqueueing/reading
    const bigEntry = path.join(repo, 'src', 'huge.js');
    fs.writeFileSync(bigEntry, 'export const X = "' + 'a'.repeat(520 * 1024) + '";\n');
    expect(() => extractRepoFacts({ repoRoot: repo, entry: 'src/huge.js' })).toThrow(
      /exceeds max size limit/,
    );
  });
});
