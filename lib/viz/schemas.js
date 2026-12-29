import { z } from 'zod';

export const DIAGRAM_TYPES = Object.freeze([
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

export const ALL_SPEC_TYPES = Object.freeze([...DIAGRAM_TYPES, 'explainer']);

export const SEMANTIC_ROLES = Object.freeze([
  'primary',
  'storage',
  'external',
  'guard',
  'failure',
  'neutral',
]);

export const CHANGE_STATES = Object.freeze([
  'added',
  'removed',
  'modified',
  'unchanged',
]);

export const EXPLAINER_PANEL_KINDS = Object.freeze([
  'diagram',
  'comparison',
  'metrics',
  'steps',
  'diff-summary',
  'callout',
  'evidence',
]);

const roleSchema = z.enum(SEMANTIC_ROLES);
const changeSchema = z.enum(CHANGE_STATES);
const toneSchema = z.enum(['info', 'warning', 'danger', 'success']);

const sourceSchema = z.object({
  file: z.string().trim().min(1, 'source.file 不能为空'),
  lines: z.union([
    z.tuple([z.number().int().positive()]),
    z.tuple([z.number().int().positive(), z.number().int().positive()]),
  ]).refine(
    (arr) => arr.length === 1 || arr[1] >= arr[0],
    { message: 'source.lines 结束行号必须大于等于起始行号' },
  ).optional(),
  symbol: z.string().trim().min(1).optional(),
});

const legendItemSchema = z.object({
  role: roleSchema,
  label: z.string().trim().min(1),
});

const provenanceSchema = z.object({
  commit: z.string().nullable().optional(),
  repoRoot: z.string().optional(),
  verifiedAt: z.string().optional(),
  branch: z.string().nullable().optional(),
}).passthrough();

const metaSchema = z.object({
  parentHref: z.string().trim().min(1).optional(),
  direction: z.enum(['LR', 'TB']).optional(),
  legend: z.array(legendItemSchema).optional(),
  preset: z.string().trim().min(1).optional(),
  diffBase: z.string().trim().min(1).optional(),
  diffHead: z.string().trim().min(1).optional(),
  provenance: provenanceSchema.optional(),
}).passthrough();

const groupSchema = z.object({
  id: z.string().trim().min(1),
  label: z.string().trim().min(1),
  role: roleSchema.optional(),
  parentId: z.string().trim().min(1).optional(),
  change: changeSchema.optional(),
});

const metricItemSchema = z.object({
  label: z.string().trim().min(1),
  value: z.union([z.string().trim().min(1), z.number().finite()]),
});

const fieldSchema = z.object({
  name: z.string().trim().min(1),
  type: z.string().trim().min(1).optional(),
  key: z.enum(['PK', 'FK', 'UK']).optional(),
});

const drilldownSchema = z.object({
  label: z.string().trim().min(1),
  href: z.string().trim().min(1),
});

const nodeSchema = z.object({
  id: z.string().trim().min(1),
  label: z.string().trim().min(1),
  sublabel: z.string().trim().optional(),
  role: roleSchema.optional(),
  kind: z.string().trim().min(1).optional(),
  groupId: z.string().trim().min(1).optional(),
  explanation: z.string().trim().optional(),
  sources: z.array(sourceSchema).optional(),
  href: z.string().trim().min(1).optional(),
  drilldowns: z.array(drilldownSchema).optional(),
  change: changeSchema.optional(),
  metrics: z.array(metricItemSchema).optional(),
  fields: z.array(fieldSchema).optional(),
  methods: z.array(z.string().trim().min(1)).optional(),
  startMs: z.number().finite().min(0).optional(),
  durationMs: z.number().finite().min(0).optional(),
  timestamp: z.union([z.string().trim().min(1), z.number().finite()]).optional(),
  lane: z.string().trim().min(1).optional(),
  parentId: z.string().trim().min(1).optional(),
  depth: z.number().int().min(0).optional(),
});

const edgeSchema = z.object({
  id: z.string().trim().min(1).optional(),
  from: z.string().trim().min(1),
  to: z.string().trim().min(1),
  label: z.string().trim().optional(),
  role: roleSchema.optional(),
  style: z.enum(['solid', 'dashed', 'dotted']).optional(),
  directed: z.boolean().optional(),
  async: z.boolean().optional(),
  return: z.boolean().optional(),
  isReturn: z.boolean().optional(),
  cardinality: z.tuple([z.string().trim().min(1), z.string().trim().min(1)]).optional(),
  change: changeSchema.optional(),
  sources: z.array(sourceSchema).optional(),
});

const laneSchema = z.object({
  id: z.string().trim().min(1),
  label: z.string().trim().min(1),
  role: roleSchema.optional(),
});

const blockSchema = z.object({
  kind: z.enum(['alt', 'loop', 'opt']),
  label: z.string().trim().min(1),
  fromStep: z.number().int().min(0),
  toStep: z.number().int().min(0),
});

const cardSchema = z.object({
  title: z.string().trim().min(1),
  body: z.string().trim().min(1),
  tone: toneSchema.optional(),
});

const diagramSpecSchema = z.object({
  type: z.enum(DIAGRAM_TYPES),
  title: z.string().trim().min(1).max(160),
  subtitle: z.string().trim().max(320).optional(),
  meta: metaSchema.optional(),
  groups: z.array(groupSchema).optional(),
  nodes: z.array(nodeSchema).optional(),
  edges: z.array(edgeSchema).optional(),
  lanes: z.array(laneSchema).optional(),
  blocks: z.array(blockSchema).optional(),
  cards: z.array(cardSchema).optional(),
});

// Explainer IR schemas
const comparisonCellSchema = z.union([
  z.string(),
  z.number(),
  z.object({
    text: z.string(),
    tone: z.enum(['good', 'caution', 'bad', 'neutral', 'info', 'success', 'warning', 'danger']).optional(),
    badge: z.string().optional(),
  }),
]);

const comparisonRowSchema = z.object({
  label: z.string().trim().optional(),
  cells: z.array(comparisonCellSchema).min(1),
});

const diagramPanelSchema = z.object({
  id: z.string().trim().min(1).optional(),
  kind: z.literal('diagram'),
  title: z.string().trim().optional(),
  subtitle: z.string().trim().optional(),
  caption: z.string().trim().optional(),
  spec: z.record(z.string(), z.unknown()).optional(),
  ref: z.string().trim().min(1).optional(),
}).refine(
  (p) => Boolean(p.spec || p.ref),
  { message: 'diagram 积木必须提供内联 spec 或外部 ref' },
);

const comparisonPanelSchema = z.object({
  id: z.string().trim().min(1).optional(),
  kind: z.literal('comparison'),
  title: z.string().trim().optional(),
  subtitle: z.string().trim().optional(),
  columns: z.array(z.string().trim().min(1)).min(2),
  rows: z.array(comparisonRowSchema).min(1),
});

const metricsPanelSchema = z.object({
  id: z.string().trim().min(1).optional(),
  kind: z.literal('metrics'),
  title: z.string().trim().optional(),
  subtitle: z.string().trim().optional(),
  items: z.array(z.object({
    label: z.string().trim().min(1),
    value: z.union([z.string().trim().min(1), z.number().finite()]),
    unit: z.string().trim().optional(),
    delta: z.string().trim().optional(),
    tone: z.enum(['info', 'success', 'warning', 'danger', 'neutral']).optional(),
    note: z.string().trim().optional(),
  })).min(1),
});

const stepsPanelSchema = z.object({
  id: z.string().trim().min(1).optional(),
  kind: z.literal('steps'),
  title: z.string().trim().optional(),
  subtitle: z.string().trim().optional(),
  ordered: z.boolean().optional(),
  items: z.array(z.object({
    title: z.string().trim().min(1),
    detail: z.string().trim().optional(),
    body: z.string().trim().optional(),
    status: z.enum(['done', 'active', 'pending', 'failed', 'skipped']).optional(),
    checked: z.boolean().optional(),
    role: roleSchema.optional(),
    sources: z.array(sourceSchema).optional(),
  })).min(1),
});

const diffSummaryPanelSchema = z.object({
  id: z.string().trim().min(1).optional(),
  kind: z.literal('diff-summary'),
  title: z.string().trim().optional(),
  subtitle: z.string().trim().optional(),
  base: z.string().trim().optional(),
  head: z.string().trim().optional(),
  summary: z.string().trim().optional(),
  files: z.array(z.object({
    path: z.string().trim().min(1),
    status: z.enum(['added', 'modified', 'removed', 'renamed']),
    oldPath: z.string().trim().min(1).optional(),
    summary: z.string().trim().optional(),
    additions: z.number().int().min(0).optional(),
    deletions: z.number().int().min(0).optional(),
    lines: z.union([
      z.tuple([z.number().int().positive()]),
      z.tuple([z.number().int().positive(), z.number().int().positive()]),
    ]).optional(),
    impact: z.enum(['low', 'medium', 'high']).optional(),
    sources: z.array(sourceSchema).optional(),
  })).min(1),
});

const calloutPanelSchema = z.object({
  id: z.string().trim().min(1).optional(),
  kind: z.literal('callout'),
  title: z.string().trim().optional(),
  subtitle: z.string().trim().optional(),
  tone: z.enum(['info', 'warning', 'danger', 'success', 'open-question']).optional(),
  body: z.string().trim().min(1),
  items: z.array(z.string().trim().min(1)).optional(),
});

const evidencePanelSchema = z.object({
  id: z.string().trim().min(1).optional(),
  kind: z.literal('evidence'),
  title: z.string().trim().optional(),
  subtitle: z.string().trim().optional(),
  items: z.array(z.object({
    label: z.string().trim().min(1),
    kind: z.enum(['source', 'command', 'log', 'test', 'code']).optional(),
    summary: z.string().trim().optional(),
    command: z.string().trim().optional(),
    output: z.string().optional(),
    code: z.string().optional(),
    language: z.string().trim().optional(),
    status: z.enum(['pass', 'fail', 'info', 'warning']).optional(),
    sources: z.array(sourceSchema).optional(),
  })).min(1),
});

const explainerPanelSchema = z.discriminatedUnion('kind', [
  diagramPanelSchema,
  comparisonPanelSchema,
  metricsPanelSchema,
  stepsPanelSchema,
  diffSummaryPanelSchema,
  calloutPanelSchema,
  evidencePanelSchema,
]);

const explainerSpecSchema = z.object({
  type: z.literal('explainer'),
  title: z.string().trim().min(1).max(160),
  subtitle: z.string().trim().max(320).optional(),
  meta: metaSchema.optional(),
  verdict: z.object({
    summary: z.string().trim().min(1),
    reasons: z.array(z.string().trim().min(1)).optional(),
    scope: z.array(z.string().trim().min(1)).optional(),
    tone: toneSchema.optional(),
  }),
  panels: z.array(explainerPanelSchema).min(1).max(24),
});

function defaultDirectionForType(type) {
  switch (type) {
    case 'architecture':
    case 'workflow':
    case 'dataflow':
    case 'lifecycle':
    case 'class':
    case 'tree':
      return 'TB';
    default:
      return 'LR';
  }
}

function formatZodPath(pathArr) {
  if (!Array.isArray(pathArr) || pathArr.length === 0) return '$';
  return pathArr
    .map((seg, i) => (typeof seg === 'number' ? `[${seg}]` : (i === 0 ? String(seg) : `.${seg}`)))
    .join('');
}

function hintForZodIssue(issue) {
  if (issue.code === 'invalid_type') {
    return `请检查字段类型是否符合 Schema 要求（${issue.message}）。`;
  }
  if (issue.code === 'invalid_value' || issue.code === 'invalid_enum_value') {
    return '请使用 anymux viz guide <type> 中允许的枚举值。';
  }
  if (issue.code === 'too_small') {
    return '请补充缺失的必填内容或增加至少一项元素。';
  }
  if (issue.code === 'too_big') {
    return '请精简文案或拆分为多个子图以符合可读性预算。';
  }
  return '请参考 anymux viz guide <type> 修正字段格式。';
}

function weightedTextLength(str) {
  if (!str) return 0;
  let len = 0;
  for (const ch of String(str)) {
    const cp = ch.codePointAt(0);
    if (
      cp > 0xffff
      || (cp >= 0x1100 && cp <= 0x115f)
      || (cp >= 0x2e80 && cp <= 0xa4cf)
      || (cp >= 0xac00 && cp <= 0xd7a3)
      || (cp >= 0xf900 && cp <= 0xfaff)
      || (cp >= 0xfe10 && cp <= 0xfe6f)
      || (cp >= 0xff00 && cp <= 0xff60)
      || (cp >= 0xffe0 && cp <= 0xffe6)
    ) {
      len += 1.8;
    } else {
      len += 1;
    }
  }
  return len;
}

function detectParentCycle(items, idKey, parentKey) {
  const byId = new Map();
  for (const item of items) byId.set(item[idKey], item);
  const visited = new Set();
  const visiting = new Set();
  for (const item of items) {
    let cur = item[idKey];
    visiting.clear();
    while (cur && byId.has(cur)) {
      if (visiting.has(cur)) return cur;
      if (visited.has(cur)) break;
      visiting.add(cur);
      cur = byId.get(cur)[parentKey];
    }
    for (const v of visiting) visited.add(v);
  }
  return null;
}

function normalizeDiagram(parsed) {
  const direction = parsed.meta?.direction || defaultDirectionForType(parsed.type);
  const groups = (parsed.groups || []).map((g) => ({
    ...g,
    role: g.role || 'neutral',
    change: g.change || 'unchanged',
  }));
  const nodes = (parsed.nodes || []).map((n) => ({
    ...n,
    role: n.role || 'neutral',
    change: n.change || 'unchanged',
    sources: n.sources ? n.sources.map((s) => ({ ...s, lines: s.lines ? [...s.lines] : undefined })) : [],
    drilldowns: n.drilldowns ? n.drilldowns.map((d) => ({ ...d })) : [],
    metrics: n.metrics ? n.metrics.map((m) => ({ label: m.label, value: String(m.value) })) : [],
    fields: n.fields ? n.fields.map((f) => ({ ...f })) : [],
    methods: n.methods ? [...n.methods] : [],
  }));
  const edges = (parsed.edges || []).map((e, idx) => {
    const isReturn = Boolean(e.return ?? e.isReturn ?? false);
    return {
      ...e,
      id: e.id || `e${idx + 1}`,
      role: e.role || 'neutral',
      style: e.style || (isReturn ? 'dashed' : (e.async ? 'dashed' : 'solid')),
      directed: e.directed ?? true,
      async: Boolean(e.async),
      return: isReturn,
      isReturn,
      change: e.change || 'unchanged',
      sources: e.sources ? e.sources.map((s) => ({ ...s, lines: s.lines ? [...s.lines] : undefined })) : [],
    };
  });
  const lanes = (parsed.lanes || []).map((l) => ({
    ...l,
    role: l.role || 'neutral',
  }));
  const blocks = (parsed.blocks || []).map((b) => ({ ...b }));
  const cards = (parsed.cards || []).map((c) => ({
    ...c,
    tone: c.tone || 'info',
  }));

  return {
    type: parsed.type,
    title: parsed.title,
    subtitle: parsed.subtitle || '',
    meta: {
      ...(parsed.meta || {}),
      direction,
      legend: parsed.meta?.legend ? parsed.meta.legend.map((x) => ({ ...x })) : [],
    },
    groups,
    nodes,
    edges,
    lanes,
    blocks,
    cards,
  };
}

function validateDiagramSemantics(data, errors, warnings) {
  const { type, groups, nodes, edges, lanes, blocks, cards } = data;

  if (nodes.length === 0) {
    errors.push({
      code: 'EMPTY_DIAGRAM',
      path: 'nodes',
      message: '图表至少需要 1 个节点（nodes 不能为空）',
      hint: '在 nodes 数组中至少添加一个有效节点。',
    });
  }

  // Budget checks
  if (nodes.length > 80) {
    errors.push({
      code: 'BUDGET_NODE_COUNT_EXCEEDED',
      path: 'nodes',
      message: `节点数量 ${nodes.length} 超过单图硬上限 80`,
      hint: '请拆分为总览图 + 多个下钻子图（drilldowns）。',
    });
  } else if (nodes.length > 40) {
    warnings.push({
      code: 'BUDGET_NODE_COUNT',
      path: 'nodes',
      message: `节点数量较多（${nodes.length}），建议控制在 40 以内或拆分下钻子图`,
    });
  }

  if (edges.length > 160) {
    errors.push({
      code: 'BUDGET_EDGE_COUNT_EXCEEDED',
      path: 'edges',
      message: `连线数量 ${edges.length} 超过单图硬上限 160`,
      hint: '请聚合次要依赖或拆分子图。',
    });
  } else if (edges.length > 80) {
    warnings.push({
      code: 'BUDGET_EDGE_COUNT',
      path: 'edges',
      message: `连线数量较多（${edges.length}），可能影响阅读清晰度`,
    });
  }

  if (cards.length > 6) {
    warnings.push({
      code: 'BUDGET_CARD_COUNT',
      path: 'cards',
      message: `说明卡片数量（${cards.length}）偏多，建议不超过 6 张`,
    });
  }

  // Unique IDs
  const groupIds = new Set();
  groups.forEach((g, idx) => {
    if (groupIds.has(g.id)) {
      errors.push({
        code: 'DUPLICATE_GROUP_ID',
        path: `groups[${idx}].id`,
        message: `分组 ID "${g.id}" 重复`,
        hint: '确保每个 group.id 在图中唯一。',
      });
    }
    groupIds.add(g.id);
  });

  const laneIds = new Set();
  lanes.forEach((l, idx) => {
    if (laneIds.has(l.id)) {
      errors.push({
        code: 'DUPLICATE_LANE_ID',
        path: `lanes[${idx}].id`,
        message: `泳道 ID "${l.id}" 重复`,
        hint: '确保每个 lane.id 在图中唯一。',
      });
    }
    laneIds.add(l.id);
  });

  const nodeIds = new Set();
  nodes.forEach((n, idx) => {
    if (nodeIds.has(n.id)) {
      errors.push({
        code: 'DUPLICATE_NODE_ID',
        path: `nodes[${idx}].id`,
        message: `节点 ID "${n.id}" 重复`,
        hint: '确保每个 node.id 在图中唯一。',
      });
    }
    nodeIds.add(n.id);

    const wLen = weightedTextLength(n.label);
    if (wLen > 120) {
      errors.push({
        code: 'BUDGET_LABEL_TOO_LONG',
        path: `nodes[${idx}].label`,
        message: `节点 "${n.id}" 标题过长（加权长度 ${Math.round(wLen)} > 120）`,
        hint: '把详细解释移到 explanation 或 sublabel，标题保持简短。',
      });
    } else if (wLen > 48) {
      warnings.push({
        code: 'BUDGET_LABEL_LENGTH',
        path: `nodes[${idx}].label`,
        message: `节点 "${n.id}" 标题偏长，建议精简并把细节放到 sublabel 或 explanation`,
      });
    }

    if (n.sublabel && weightedTextLength(n.sublabel) > 90) {
      warnings.push({
        code: 'BUDGET_SUBLABEL_LENGTH',
        path: `nodes[${idx}].sublabel`,
        message: `节点 "${n.id}" 副标题偏长，建议移入 explanation`,
      });
    }
  });

  const edgeIds = new Set();
  edges.forEach((e, idx) => {
    if (edgeIds.has(e.id)) {
      errors.push({
        code: 'DUPLICATE_EDGE_ID',
        path: `edges[${idx}].id`,
        message: `连线 ID "${e.id}" 重复`,
        hint: '省略 edge.id 由引擎自动编号，或保证自定义 id 唯一。',
      });
    }
    edgeIds.add(e.id);

    if (e.label && weightedTextLength(e.label) > 48) {
      warnings.push({
        code: 'BUDGET_EDGE_LABEL_LENGTH',
        path: `edges[${idx}].label`,
        message: `连线 "${e.id}" 标签偏长，容易造成排版拥挤`,
      });
    }
  });

  // Group parent references & cycle check
  groups.forEach((g, idx) => {
    if (g.parentId && !groupIds.has(g.parentId)) {
      errors.push({
        code: 'UNKNOWN_GROUP_REF',
        path: `groups[${idx}].parentId`,
        message: `分组 "${g.id}" 引用了不存在的父分组 "${g.parentId}"`,
        hint: '检查 parentId 拼写或在 groups 中声明该分组。',
      });
    }
  });
  const groupCycle = detectParentCycle(groups, 'id', 'parentId');
  if (groupCycle) {
    errors.push({
      code: 'GROUP_CYCLE',
      path: 'groups',
      message: `分组层级存在环（涉及 "${groupCycle}"）`,
      hint: '移除循环的 group.parentId 引用。',
    });
  }

  // Node references
  nodes.forEach((n, idx) => {
    if (n.groupId && !groupIds.has(n.groupId)) {
      errors.push({
        code: 'UNKNOWN_GROUP_REF',
        path: `nodes[${idx}].groupId`,
        message: `节点 "${n.id}" 引用了不存在的分组 "${n.groupId}"`,
        hint: '在 groups 中定义该分组或移除 groupId。',
      });
    }
    if (n.lane && laneIds.size > 0 && !laneIds.has(n.lane)) {
      errors.push({
        code: 'UNKNOWN_LANE_REF',
        path: `nodes[${idx}].lane`,
        message: `节点 "${n.id}" 引用了未在 lanes 中声明的泳道 "${n.lane}"`,
        hint: '在 lanes 数组中声明该泳道 ID，或修正 node.lane。',
      });
    }
    if (n.parentId) {
      if (n.parentId === n.id) {
        errors.push({
          code: 'TREE_CYCLE',
          path: `nodes[${idx}].parentId`,
          message: `节点 "${n.id}" 的 parentId 不能指向自身`,
          hint: '移除自引用 parentId。',
        });
      } else if (!nodeIds.has(n.parentId)) {
        errors.push({
          code: 'UNKNOWN_NODE_REF',
          path: `nodes[${idx}].parentId`,
          message: `节点 "${n.id}" 的 parentId "${n.parentId}" 不存在`,
          hint: '确保 parentId 指向 nodes 中的已有节点。',
        });
      }
    }
  });

  const nodeParentCycle = detectParentCycle(nodes, 'id', 'parentId');
  if (nodeParentCycle) {
    errors.push({
      code: 'TREE_CYCLE',
      path: 'nodes',
      message: `节点 parentId 层级存在环（涉及 "${nodeParentCycle}"）`,
      hint: '断开循环的 parentId 引用。',
    });
  }

  // Edge endpoint references
  edges.forEach((e, idx) => {
    if (!nodeIds.has(e.from)) {
      errors.push({
        code: 'UNKNOWN_EDGE_ENDPOINT',
        path: `edges[${idx}].from`,
        message: `连线 "${e.id}" 的起点 "${e.from}" 不存在于 nodes`,
        hint: '检查节点 ID 拼写或在 nodes 中补充该节点。',
      });
    }
    if (!nodeIds.has(e.to)) {
      errors.push({
        code: 'UNKNOWN_EDGE_ENDPOINT',
        path: `edges[${idx}].to`,
        message: `连线 "${e.id}" 的终点 "${e.to}" 不存在于 nodes`,
        hint: '检查节点 ID 拼写或在 nodes 中补充该节点。',
      });
    }
  });

  // Sequence blocks validation
  blocks.forEach((b, idx) => {
    if (b.fromStep > b.toStep) {
      errors.push({
        code: 'INVALID_BLOCK_RANGE',
        path: `blocks[${idx}]`,
        message: `控制块 "${b.label}" 的 fromStep(${b.fromStep}) 大于 toStep(${b.toStep})`,
        hint: '确保 fromStep <= toStep。',
      });
    }
    if (edges.length > 0 && b.toStep >= edges.length) {
      errors.push({
        code: 'INVALID_BLOCK_RANGE',
        path: `blocks[${idx}].toStep`,
        message: `控制块 "${b.label}" 的 toStep(${b.toStep}) 超出消息总数 ${edges.length}（0-indexed）`,
        hint: `toStep 应小于 edges.length（最大 ${edges.length - 1}）。`,
      });
    }
  });

  // Diagram-specific checks
  if (type === 'sequence' && edges.length === 0) {
    warnings.push({
      code: 'SEQUENCE_NO_MESSAGES',
      path: 'edges',
      message: '时序图没有定义任何消息（edges 为空）',
    });
  }
  if (type === 'erd') {
    nodes.forEach((n, idx) => {
      if (!n.fields || n.fields.length === 0) {
        warnings.push({
          code: 'ERD_EMPTY_FIELDS',
          path: `nodes[${idx}].fields`,
          message: `实体 "${n.id}" 未声明任何字段（fields）`,
        });
      }
    });
  }
  if (type === 'waterfall') {
    nodes.forEach((n, idx) => {
      if (n.startMs === undefined || n.durationMs === undefined) {
        warnings.push({
          code: 'WATERFALL_MISSING_TIMING',
          path: `nodes[${idx}]`,
          message: `Span "${n.id}" 缺少 startMs 或 durationMs，将使用顺序默认时间推导`,
        });
      }
    });
  }
  if (type === 'tree') {
    // Check for cycle in explicit edges when parentId is not used
    const adj = new Map();
    for (const n of nodes) adj.set(n.id, []);
    for (const n of nodes) {
      if (n.parentId && nodeIds.has(n.parentId)) {
        adj.get(n.parentId).push(n.id);
      }
    }
    for (const e of edges) {
      if (nodeIds.has(e.from) && nodeIds.has(e.to)) {
        const list = adj.get(e.from);
        if (!list.includes(e.to)) list.push(e.to);
      }
    }
    const color = new Map(); // 0=unvisited, 1=visiting, 2=done
    const hasCycle = (u) => {
      color.set(u, 1);
      for (const v of adj.get(u) || []) {
        if (color.get(v) === 1) return true;
        if (!color.get(v) && hasCycle(v)) return true;
      }
      color.set(u, 2);
      return false;
    };
    for (const n of nodes) {
      if (!color.get(n.id) && hasCycle(n.id)) {
        errors.push({
          code: 'TREE_CYCLE',
          path: 'edges',
          message: '树状图包含有向环，无法展开为树层级',
          hint: '移除形成环的边，或改用 architecture / workflow / lifecycle 图种。',
        });
        break;
      }
    }
  }
}

export function validateSpec(spec) {
  const errors = [];
  const warnings = [];

  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return {
      ok: false,
      kind: null,
      data: null,
      errors: [{
        code: 'INVALID_SPEC_ROOT',
        path: '$',
        message: 'Spec 必须是一个 JSON 对象',
        hint: '传入包含 type 与 title 的对象，可通过 anymux viz guide 查看格式。',
      }],
      warnings,
    };
  }

  const kind = typeof spec.type === 'string' ? spec.type : null;
  if (!kind || !ALL_SPEC_TYPES.includes(kind)) {
    return {
      ok: false,
      kind,
      data: null,
      errors: [{
        code: 'INVALID_SPEC_TYPE',
        path: 'type',
        message: `不支持的 type "${String(spec.type)}"`,
        hint: `type 必须是以下之一：${ALL_SPEC_TYPES.join(', ')}`,
      }],
      warnings,
    };
  }

  if (kind === 'explainer') {
    const parsed = explainerSpecSchema.safeParse(spec);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        errors.push({
          code: 'SCHEMA_INVALID',
          path: formatZodPath(issue.path),
          message: issue.message,
          hint: hintForZodIssue(issue),
        });
      }
      return { ok: false, kind, data: null, errors, warnings };
    }

    const data = {
      type: 'explainer',
      title: parsed.data.title,
      subtitle: parsed.data.subtitle || '',
      meta: { ...(parsed.data.meta || {}) },
      verdict: {
        summary: parsed.data.verdict.summary,
        reasons: parsed.data.verdict.reasons ? [...parsed.data.verdict.reasons] : [],
        scope: parsed.data.verdict.scope ? [...parsed.data.verdict.scope] : [],
        tone: parsed.data.verdict.tone || 'info',
      },
      panels: [],
    };

    if (parsed.data.panels.length > 10) {
      warnings.push({
        code: 'BUDGET_PANEL_COUNT',
        path: 'panels',
        message: `Explainer 积木数量较多（${parsed.data.panels.length}），建议控制在 10 块以内保持一页精炼`,
      });
    }

    parsed.data.panels.forEach((panel, idx) => {
      if (panel.kind === 'diagram' && panel.spec) {
        if (panel.spec.type === 'explainer') {
          errors.push({
            code: 'NESTED_EXPLAINER_FORBIDDEN',
            path: `panels[${idx}].spec.type`,
            message: 'Explainer 的 diagram 积木不能嵌套另一个 explainer',
            hint: `请将内联 spec.type 设为以下图表类型之一：${DIAGRAM_TYPES.join(', ')}`,
          });
          data.panels.push({ ...panel });
          return;
        }
        const sub = validateSpec(panel.spec);
        for (const err of sub.errors) {
          errors.push({
            ...err,
            path: `panels[${idx}].spec${err.path === '$' ? '' : `.${err.path}`}`,
          });
        }
        for (const warn of sub.warnings) {
          warnings.push({
            ...warn,
            path: `panels[${idx}].spec${warn.path === '$' ? '' : `.${warn.path}`}`,
          });
        }
        data.panels.push({
          ...panel,
          spec: sub.ok ? sub.data : panel.spec,
        });
      } else {
        data.panels.push({ ...panel });
      }
    });

    return {
      ok: errors.length === 0,
      kind,
      data: errors.length === 0 ? data : null,
      errors,
      warnings,
    };
  }

  // Diagram spec
  const parsed = diagramSpecSchema.safeParse(spec);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push({
        code: 'SCHEMA_INVALID',
        path: formatZodPath(issue.path),
        message: issue.message,
        hint: hintForZodIssue(issue),
      });
    }
    return { ok: false, kind, data: null, errors, warnings };
  }

  const normalized = normalizeDiagram(parsed.data);
  validateDiagramSemantics(normalized, errors, warnings);

  return {
    ok: errors.length === 0,
    kind,
    data: errors.length === 0 ? normalized : null,
    errors,
    warnings,
  };
}

const COMMON_BUDGETS = Object.freeze({
  maxRecommendedNodes: 40,
  hardMaxNodes: 80,
  maxRecommendedEdges: 80,
  hardMaxEdges: 160,
  maxNodeLabelWeightedChars: 48,
  maxEdgeLabelWeightedChars: 48,
  maxCards: 6,
});

const GUIDES = {
  architecture: {
    type: 'architecture',
    title: '系统架构图 (Architecture)',
    summary: '展示系统分层、边界分组（groups）、服务/存储/外部依赖及关键守卫与异常路径。',
    fields: {
      required: ['type', 'title', 'nodes'],
      recommended: ['subtitle', 'groups', 'edges', 'meta.direction', 'meta.legend', 'cards'],
      nodeFields: ['id', 'label', 'sublabel', 'role', 'groupId', 'explanation', 'metrics', 'sources', 'drilldowns', 'change'],
      roles: SEMANTIC_ROLES,
    },
    budgets: COMMON_BUDGETS,
    example: {
      type: 'architecture',
      title: 'Anymux Hub-Node 代理架构',
      subtitle: '浏览器通过 Hub 安全转发访问远端 Node 节点与 tmux 工作台',
      meta: {
        direction: 'TB',
        legend: [
          { role: 'external', label: '外部入口' },
          { role: 'primary', label: '核心服务' },
          { role: 'guard', label: '安全门禁' },
          { role: 'storage', label: '持久化状态' },
          { role: 'failure', label: '降级与熔断' },
        ],
      },
      groups: [
        { id: 'client-zone', label: '客户端层', role: 'external' },
        { id: 'hub-zone', label: 'Hub 网关', role: 'primary' },
        { id: 'node-zone', label: '远端 Node', role: 'storage' },
      ],
      nodes: [
        {
          id: 'browser',
          label: 'Web / 桌面端',
          sublabel: 'Seam 多窗格工作台',
          role: 'external',
          groupId: 'client-zone',
          explanation: '用户交互界面，仅通过 Hub 访问所有本地与远端机器。',
        },
        {
          id: 'auth-guard',
          label: '认证与同源门禁',
          sublabel: '回环核验 + Token',
          role: 'guard',
          groupId: 'hub-zone',
          explanation: '校验 TCP peer、同源头与登录令牌，拒绝链式转发。',
        },
        {
          id: 'hub-proxy',
          label: 'Hub 转发网关',
          sublabel: '/n/:serverId 透明代理',
          role: 'primary',
          groupId: 'hub-zone',
          metrics: [{ label: '隧道', value: 'SSH/TLS' }],
          explanation: '按服务器 ID 路由 API 与 WebSocket 流量至目标节点。',
        },
        {
          id: 'fallback',
          label: '重连退避状态',
          sublabel: '健康探针双确认',
          role: 'failure',
          groupId: 'hub-zone',
          explanation: '单次探针失败后在新连接复验，避免误杀健康终端隧道。',
        },
        {
          id: 'control-pool',
          label: 'ControlPool',
          sublabel: '单管道 tmux 复用',
          role: 'primary',
          groupId: 'node-zone',
          explanation: '维护持久化 control-mode 管道推送实时二进制帧。',
        },
        {
          id: 'resurrect',
          label: '会话快照存储',
          sublabel: 'resurrect 定时落盘',
          role: 'storage',
          groupId: 'node-zone',
          explanation: '每 5 分钟保存 tmux 拓扑，重启后自动恢复会话。',
        },
      ],
      edges: [
        { from: 'browser', to: 'auth-guard', label: 'HTTPS / WSS' },
        { from: 'auth-guard', to: 'hub-proxy', label: '放行请求' },
        { from: 'hub-proxy', to: 'control-pool', label: '固定指纹隧道' },
        { from: 'hub-proxy', to: 'fallback', label: '隧道失联', role: 'failure', style: 'dashed' },
        { from: 'control-pool', to: 'resurrect', label: '状态同步', style: 'dashed' },
      ],
      cards: [
        { title: '安全不变量', body: 'node token 不可获取本机免登录权限，防止跨节点链式转发。', tone: 'warning' },
      ],
    },
  },

  workflow: {
    type: 'workflow',
    title: '业务与研发流程图 (Workflow)',
    summary: '按阶段或泳道（lanes）展示任务流转、审批/检查守卫、分支决策与异常回退路径。',
    fields: {
      required: ['type', 'title', 'nodes', 'edges'],
      recommended: ['lanes', 'groups', 'meta.direction', 'cards'],
      nodeFields: ['id', 'label', 'sublabel', 'role', 'kind', 'lane', 'change', 'explanation'],
    },
    budgets: COMMON_BUDGETS,
    example: {
      type: 'workflow',
      title: '可视化 Spec 编译与交付流程',
      subtitle: '从事实提取到三道门禁校验与侧栏渲染的端到端流水线',
      meta: { direction: 'TB', diffBase: 'v1', diffHead: 'v2' },
      lanes: [
        { id: 'author', label: 'Agent 编排', role: 'external' },
        { id: 'engine', label: 'Viz 内核', role: 'primary' },
        { id: 'panel', label: 'Anymux 面板', role: 'storage' },
      ],
      nodes: [
        { id: 'extract', label: '采集仓库事实', sublabel: 'extractRepoFacts', role: 'external', lane: 'author' },
        { id: 'draft', label: '生成 JSON-IR', sublabel: '10 类图 / Explainer', role: 'primary', lane: 'author' },
        { id: 'gate', label: '三道质量门禁', sublabel: 'Schema / 源码 / 几何', role: 'guard', lane: 'engine', change: 'added' },
        { id: 'repair', label: '定位修复 IR', sublabel: '按诊断码定向调整', role: 'failure', lane: 'author' },
        { id: 'build', label: '编译主题 HTML', sublabel: '单源 --pp-* 派生', role: 'primary', lane: 'engine', change: 'modified' },
        { id: 'dock', label: '侧栏分窗展示', sublabel: 'Bridge v2 联动', role: 'storage', lane: 'panel' },
      ],
      edges: [
        { from: 'extract', to: 'draft', label: '事实输入' },
        { from: 'draft', to: 'gate', label: '提交校验' },
        { from: 'gate', to: 'repair', label: '碰撞/越界', role: 'failure', style: 'dashed' },
        { from: 'repair', to: 'gate', label: '重试', style: 'dotted' },
        { from: 'gate', to: 'build', label: '全部通过', role: 'external' },
        { from: 'build', to: 'dock', label: 'open --dock' },
      ],
    },
  },

  sequence: {
    type: 'sequence',
    title: '时序交互图 (Sequence)',
    summary: '按严格时间顺序展示参与者之间的同步调用、异步通知、返回消息及 alt/loop/opt 控制块。',
    fields: {
      required: ['type', 'title', 'nodes', 'edges'],
      recommended: ['blocks', 'subtitle', 'cards'],
      edgeFields: ['from', 'to', 'label', 'role', 'async', 'return', 'style'],
      blockFields: ['kind (alt|loop|opt)', 'label', 'fromStep (0-indexed)', 'toStep (0-indexed)'],
    },
    budgets: COMMON_BUDGETS,
    example: {
      type: 'sequence',
      title: 'Presentation Bridge v2 源码直达时序',
      subtitle: '无 allow-same-origin 沙箱下安全触发宿主打开源码行',
      nodes: [
        { id: 'viewer', label: '图表 Viewer', sublabel: 'Sandbox iframe', role: 'external' },
        { id: 'bridge', label: '宿主 Bridge', sublabel: 'panel-presentation', role: 'primary' },
        { id: 'guard', label: '路径安全校验', sublabel: 'projectRoot 白名单', role: 'guard' },
        { id: 'preview', label: 'FilePreview', sublabel: '右侧分窗宿主', role: 'storage' },
      ],
      edges: [
        { from: 'viewer', to: 'bridge', label: 'postMessage(open-source)', role: 'primary' },
        { from: 'bridge', to: 'bridge', label: '校验 event.source', role: 'guard' },
        { from: 'bridge', to: 'guard', label: '解析相对路径与行号', role: 'guard' },
        { from: 'guard', to: 'bridge', label: '校验通过', return: true, role: 'external' },
        { from: 'bridge', to: 'preview', label: 'openFile(path, lineRef)', role: 'primary' },
        { from: 'preview', to: 'viewer', label: '已定位到目标行', return: true, async: true },
      ],
      blocks: [
        { kind: 'alt', label: '路径落在 projectRoot 内', fromStep: 2, toStep: 5 },
      ],
    },
  },

  dataflow: {
    type: 'dataflow',
    title: '数据流图 (Dataflow)',
    summary: '展示数据采集、清洗转换、门禁过滤、缓存与持久化存储之间的流向与异步通道。',
    fields: {
      required: ['type', 'title', 'nodes', 'edges'],
      recommended: ['groups', 'meta.direction', 'cards'],
      edgeFields: ['from', 'to', 'label', 'async', 'style', 'role'],
    },
    budgets: COMMON_BUDGETS,
    example: {
      type: 'dataflow',
      title: '终端输出流与会话归档数据管线',
      subtitle: '高频二进制帧分流至实时渲染与异步全文索引',
      meta: { direction: 'TB' },
      groups: [
        { id: 'src', label: '数据源', role: 'external' },
        { id: 'pipe', label: '流处理管线', role: 'primary' },
        { id: 'dest', label: '下游消费', role: 'storage' },
      ],
      nodes: [
        { id: 'tmux', label: 'tmux Control', sublabel: '%output 字节流', role: 'external', groupId: 'src' },
        { id: 'parser', label: '帧解析器', sublabel: '八进制解码 + 分窗', role: 'primary', groupId: 'pipe' },
        { id: 'budget', label: '背压限流门禁', sublabel: '合并突发帧', role: 'guard', groupId: 'pipe' },
        { id: 'ws', label: '二进制 WS 推送', sublabel: '0x01/0x02 协议', role: 'primary', groupId: 'dest' },
        { id: 'vault', label: 'Session Vault', sublabel: 'SQLite FTS 索引', role: 'storage', groupId: 'dest' },
      ],
      edges: [
        { from: 'tmux', to: 'parser', label: '原始字节流' },
        { from: 'parser', to: 'budget', label: '窗格增量块' },
        { from: 'budget', to: 'ws', label: '低延迟推送' },
        { from: 'budget', to: 'vault', label: '异步批写', async: true, style: 'dashed', role: 'storage' },
      ],
    },
  },

  lifecycle: {
    type: 'lifecycle',
    title: '生命周期与状态机图 (Lifecycle)',
    summary: '清晰刻画实体或连接的状态变迁、触发事件、守卫条件、自循环与异常终态。',
    fields: {
      required: ['type', 'title', 'nodes', 'edges'],
      recommended: ['subtitle', 'meta.direction', 'cards'],
      nodeFields: ['id', 'label', 'sublabel', 'role', 'kind (start|state|guard|end)'],
    },
    budgets: COMMON_BUDGETS,
    example: {
      type: 'lifecycle',
      title: 'NodeLink 隧道连接生命周期',
      subtitle: '单次失败双确认探测与安全重建状态机',
      meta: { direction: 'TB' },
      nodes: [
        { id: 'idle', label: '未连接', sublabel: '初始态', role: 'neutral', kind: 'start' },
        { id: 'dialing', label: '建立隧道', sublabel: 'SSH 转发 + 指纹校验', role: 'primary', kind: 'state' },
        { id: 'healthy', label: '健康在线', sublabel: '正常收发流量', role: 'external', kind: 'state' },
        { id: 'probing', label: '二次复验', sublabel: '新连接健康探针', role: 'guard', kind: 'guard' },
        { id: 'reset', label: '重置销毁', sublabel: '释放旧隧道', role: 'failure', kind: 'end' },
      ],
      edges: [
        { from: 'idle', to: 'dialing', label: '按需触发' },
        { from: 'dialing', to: 'healthy', label: '指纹通过' },
        { from: 'dialing', to: 'reset', label: '握手超时', role: 'failure', style: 'dashed' },
        { from: 'healthy', to: 'healthy', label: '心跳保活', style: 'dotted' },
        { from: 'healthy', to: 'probing', label: '首次探针失败', role: 'guard' },
        { from: 'probing', to: 'healthy', label: '复验恢复', role: 'external', style: 'dashed' },
        { from: 'probing', to: 'reset', label: '复验仍失败', role: 'failure' },
      ],
    },
  },

  erd: {
    type: 'erd',
    title: '实体关系图 (ERD)',
    summary: '以数据库表卡片展示主键（PK）、外键（FK）、唯一键（UK）、字段类型与基数关系。',
    fields: {
      required: ['type', 'title', 'nodes', 'edges'],
      recommended: ['groups', 'subtitle'],
      nodeFields: ['id', 'label', 'role', 'fields: [{ name, type, key?: PK|FK|UK }]'],
      edgeFields: ['from', 'to', 'label', 'cardinality: [fromCard, toCard]'],
    },
    budgets: COMMON_BUDGETS,
    example: {
      type: 'erd',
      title: 'Anymux 工作区与分窗持久化模型',
      subtitle: '按服务器、tmux 实例与窗口作用域隔离的核心数据表',
      nodes: [
        {
          id: 'servers',
          label: 'servers',
          role: 'primary',
          fields: [
            { name: 'id', type: 'TEXT', key: 'PK' },
            { name: 'host', type: 'TEXT', key: 'UK' },
            { name: 'cert_fp', type: 'TEXT' },
            { name: 'transport', type: 'TEXT' },
          ],
        },
        {
          id: 'sessions',
          label: 'tmux_sessions',
          role: 'storage',
          fields: [
            { name: 'id', type: 'TEXT', key: 'PK' },
            { name: 'server_id', type: 'TEXT', key: 'FK' },
            { name: 'instance_pid', type: 'INT' },
            { name: 'name', type: 'TEXT' },
          ],
        },
        {
          id: 'windows',
          label: 'tmux_windows',
          role: 'storage',
          fields: [
            { name: 'id', type: 'TEXT', key: 'PK' },
            { name: 'session_id', type: 'TEXT', key: 'FK' },
            { name: 'window_idx', type: 'INT' },
            { name: 'layout', type: 'TEXT' },
          ],
        },
        {
          id: 'doc_tabs',
          label: 'dock_tabs',
          role: 'external',
          fields: [
            { name: 'id', type: 'TEXT', key: 'PK' },
            { name: 'window_id', type: 'TEXT', key: 'FK' },
            { name: 'file_path', type: 'TEXT', key: 'UK' },
            { name: 'kind', type: 'TEXT' },
          ],
        },
      ],
      edges: [
        { from: 'servers', to: 'sessions', label: '托管会话', cardinality: ['1', '0..N'] },
        { from: 'sessions', to: 'windows', label: '包含窗口', cardinality: ['1', '1..N'] },
        { from: 'windows', to: 'doc_tabs', label: '绑定分窗标签', cardinality: ['1', '0..N'] },
      ],
    },
  },

  class: {
    type: 'class',
    title: '类图与模块结构图 (Class)',
    summary: '以属性与方法分栏展示类、接口或模块职责及继承、组合、依赖关系。',
    fields: {
      required: ['type', 'title', 'nodes', 'edges'],
      recommended: ['groups', 'meta.direction'],
      nodeFields: ['id', 'label', 'kind (class|interface|module)', 'role', 'fields', 'methods'],
    },
    budgets: COMMON_BUDGETS,
    example: {
      type: 'class',
      title: 'Viz Core 编译内核模块结构',
      subtitle: '零外部原生依赖的纯 ESM 校验、布局与几何门禁协作关系',
      meta: { direction: 'TB' },
      nodes: [
        {
          id: 'validator',
          label: 'SpecValidator',
          kind: 'module',
          role: 'guard',
          fields: [{ name: 'DIAGRAM_TYPES', type: 'string[]' }],
          methods: ['validateSpec(spec)', 'getGuideForType(type)'],
        },
        {
          id: 'layout',
          label: 'LayoutEngine',
          kind: 'module',
          role: 'primary',
          fields: [{ name: 'direction', type: 'LR | TB' }],
          methods: ['layoutDiagram(spec)', 'layoutGraph(spec)', 'layoutSpecialized(spec)'],
        },
        {
          id: 'router',
          label: 'OrthogonalRouter',
          kind: 'class',
          role: 'primary',
          fields: [{ name: 'margin', type: 'number' }],
          methods: ['routeEdges(nodes, edges)', 'placeLabels(edges)'],
        },
        {
          id: 'gate',
          label: 'GeometryGate',
          kind: 'module',
          role: 'failure',
          fields: [{ name: 'minClearance', type: 'number' }],
          methods: ['checkGeometry(scene)', 'verifySources(spec, root)', 'checkSpec(spec)'],
        },
        {
          id: 'scene',
          label: 'SceneGraph',
          kind: 'interface',
          role: 'storage',
          fields: [
            { name: 'nodes', type: 'SceneNode[]' },
            { name: 'edges', type: 'SceneEdge[]' },
            { name: 'groups', type: 'SceneGroup[]' },
          ],
          methods: [],
        },
      ],
      edges: [
        { from: 'validator', to: 'layout', label: '输出标准 IR' },
        { from: 'layout', to: 'router', label: '委托走线' },
        { from: 'layout', to: 'scene', label: '构建场景', style: 'dashed' },
        { from: 'gate', to: 'scene', label: '碰撞审计', role: 'guard' },
      ],
    },
  },

  tree: {
    type: 'tree',
    title: '树状层级图 (Tree)',
    summary: '以清晰父子总线展开目录结构、能力分类、调用树或组织层级（支持 TB 与 LR 方向）。',
    fields: {
      required: ['type', 'title', 'nodes'],
      recommended: ['meta.direction', 'edges'],
      nodeFields: ['id', 'label', 'sublabel', 'parentId', 'role'],
    },
    budgets: COMMON_BUDGETS,
    example: {
      type: 'tree',
      title: 'anymux-view 三档呈现能力树',
      subtitle: '覆盖 Markdown 离线快图、10 类精图与结构化讲解页',
      meta: { direction: 'TB' },
      nodes: [
        { id: 'root', label: 'anymux-view', sublabel: '统一表达面 Skill', role: 'primary' },
        { id: 't1', label: 'Tier 1: 富 Markdown', sublabel: '长文与轻量简图', role: 'neutral', parentId: 'root' },
        { id: 't2', label: 'Tier 2: 确定性精图', sublabel: '10 类 JSON-IR', role: 'primary', parentId: 'root' },
        { id: 't3', label: 'Tier 3: Explainer', sublabel: '8 类受控积木', role: 'storage', parentId: 'root' },
        { id: 't1-md', label: '离线 Mermaid', sublabel: 'beautiful-mermaid', role: 'external', parentId: 't1' },
        { id: 't1-doc', label: '草稿分窗流', sublabel: 'doc path + dock', role: 'neutral', parentId: 't1' },
        { id: 't2-graph', label: '5 类通用有向图', sublabel: '架构/流程/数据/状态/类', role: 'primary', parentId: 't2' },
        { id: 't2-spec', label: '5 类专有排版', sublabel: '时序/ER/树/时间轴/瀑布', role: 'guard', parentId: 't2' },
        { id: 't3-bridge', label: 'Bridge v2 联动', sublabel: '源码直达 + 导出', role: 'external', parentId: 't3' },
      ],
    },
  },

  timeline: {
    type: 'timeline',
    title: '时间线与路线图 (Timeline)',
    summary: '按时间轴与可选泳道（lanes）排布里程碑、演进阶段或故障复盘事件，自动避让并发时刻。',
    fields: {
      required: ['type', 'title', 'nodes'],
      recommended: ['lanes', 'edges', 'subtitle'],
      nodeFields: ['id', 'label', 'sublabel', 'timestamp', 'startMs', 'durationMs', 'lane', 'role'],
    },
    budgets: COMMON_BUDGETS,
    example: {
      type: 'timeline',
      title: '隧道断流故障复盘时间线',
      subtitle: '从首条探针超时到双确认修复上线的关键事件回放',
      lanes: [
        { id: 'infra', label: '网络与隧道', role: 'external' },
        { id: 'hub', label: 'Hub 调度', role: 'primary' },
        { id: 'ops', label: '排查与验证', role: 'guard' },
      ],
      nodes: [
        { id: 'e1', label: '机房瞬时抖动', sublabel: '丢包 18%', timestamp: '2026-12-29T10:00:00Z', lane: 'infra', role: 'failure' },
        { id: 'e2', label: '首次探针超时', sublabel: 'NodeLink.info 失败', timestamp: '2026-12-29T10:01:00Z', lane: 'hub', role: 'guard' },
        { id: 'e3', label: '触发二次复验', sublabel: '独立新连接核查', timestamp: '2026-12-29T10:01:00Z', lane: 'ops', role: 'primary' },
        { id: 'e4', label: '网络恢复正常', sublabel: '延迟回落 12ms', timestamp: '2026-12-29T10:02:30Z', lane: 'infra', role: 'external' },
        { id: 'e5', label: '保留现存终端', sublabel: '零会话中断', timestamp: '2026-12-29T10:03:00Z', lane: 'hub', role: 'external' },
        { id: 'e6', label: '补齐回归测试', sublabel: 'Vitest 全部通过', timestamp: '2026-12-29T10:05:00Z', lane: 'ops', role: 'storage' },
      ],
      edges: [
        { from: 'e1', to: 'e2', label: '触发告警' },
        { from: 'e2', to: 'e5', label: '双确认兜底' },
      ],
    },
  },

  waterfall: {
    type: 'waterfall',
    title: '耗时瀑布图 (Waterfall)',
    summary: '精确按毫秒时间比例展示分布式追踪、首屏加载或流水线各 Span 的起止耗时与父子层级。',
    fields: {
      required: ['type', 'title', 'nodes'],
      recommended: ['edges', 'subtitle', 'cards'],
      nodeFields: ['id', 'label', 'sublabel', 'startMs', 'durationMs', 'parentId', 'depth', 'role'],
    },
    budgets: COMMON_BUDGETS,
    example: {
      type: 'waterfall',
      title: '终端工作台首屏加载瀑布图',
      subtitle: '从路由切换到首帧稳定渲染的总耗时拆解（共 320ms）',
      nodes: [
        { id: 'root', label: '工作台首屏打开', sublabel: '320ms', startMs: 0, durationMs: 320, role: 'primary' },
        { id: 'route', label: '路由解析与分窗占位', sublabel: '24ms', startMs: 0, durationMs: 24, parentId: 'root', role: 'neutral' },
        { id: 'snapshot', label: '工作区单飞快照', sublabel: '76ms', startMs: 20, durationMs: 76, parentId: 'root', role: 'storage' },
        { id: 'font', label: '核心字体片就绪', sublabel: '68ms', startMs: 24, durationMs: 68, parentId: 'root', role: 'guard' },
        { id: 'ws', label: 'WS 控制通道握手', sublabel: '110ms', startMs: 96, durationMs: 110, parentId: 'root', role: 'external' },
        { id: 'webgl', label: 'WebGL 首帧绘制', sublabel: '114ms', startMs: 206, durationMs: 114, parentId: 'root', role: 'primary' },
      ],
      edges: [
        { from: 'snapshot', to: 'ws', label: '确认 paneId' },
        { from: 'ws', to: 'webgl', label: '首批帧到达' },
      ],
    },
  },

  explainer: {
    type: 'explainer',
    title: '结构化一页讲解页 (Explainer)',
    summary: '结论先行（verdict）+ 7 类受控语义积木（diagram / comparison / metrics / steps / diff-summary / callout / evidence），按需生成。',
    fields: {
      required: ['type', 'title', 'verdict', 'panels'],
      recommended: ['subtitle', 'meta.parentHref'],
      panelKinds: EXPLAINER_PANEL_KINDS,
    },
    budgets: {
      maxRecommendedPanels: 10,
      hardMaxPanels: 24,
    },
    example: {
      type: 'explainer',
      title: 'anymux-view 可视化内核上线评审',
      subtitle: '纯 ESM 零原生依赖编译架构、质量门禁与迁移方案总览',
      verdict: {
        summary: '推荐直接合入：纯 ESM 引擎零打包红线风险，10 类图与 Explainer 均通过几何防碰撞门禁。',
        tone: 'success',
        reasons: [
          '零外部二进制依赖，满足 macOS 打包与离线渲染要求',
          '三道门禁（Schema / 源码行号 / 纯数学碰撞检测）在毫秒级拦截坏图',
          '双端 Bridge v2 保持无 allow-same-origin 沙箱安全边界',
        ],
        scope: ['lib/viz/*', 'skills/anymux-view/*', 'bin/anymux.mjs'],
      },
      panels: [
        {
          kind: 'metrics',
          title: '核心交付指标',
          items: [
            { label: '支持图种', value: 10, unit: '类', tone: 'success', note: '5 通用 + 5 专有排版' },
            { label: '新增原生依赖', value: 0, unit: '个', tone: 'success', note: '复用既有 zod' },
            { label: '门禁耗时', value: '< 15', unit: 'ms', tone: 'info', note: '无需无头浏览器' },
          ],
        },
        {
          kind: 'diagram',
          title: '编译与校验流水线',
          caption: '内嵌 Tier 2 交互图，支持缩放、搜索与节点溯源',
          spec: {
            type: 'architecture',
            title: 'Viz Core 内核流水线',
            meta: { direction: 'TB' },
            nodes: [
              { id: 'ir', label: 'JSON-IR 输入', sublabel: '10 类图 / Explainer', role: 'external' },
              { id: 'val', label: 'Zod 校验', sublabel: '预算 + 引用完整性', role: 'guard' },
              { id: 'lay', label: '确定性布局', sublabel: 'Sugiyama + 专有排版', role: 'primary' },
              { id: 'geo', label: '几何门禁', sublabel: '重叠/穿模/裁剪检测', role: 'guard' },
              { id: 'fix', label: '诊断回执', sublabel: '定向修复 IR', role: 'failure' },
              { id: 'out', label: 'SceneGraph', sublabel: '交由渲染器输出', role: 'storage' },
            ],
            edges: [
              { from: 'ir', to: 'val', label: 'validateSpec' },
              { from: 'val', to: 'lay', label: 'layoutDiagram' },
              { from: 'lay', to: 'geo', label: 'checkGeometry' },
              { from: 'geo', to: 'fix', label: '拦截失败', role: 'failure', style: 'dashed' },
              { from: 'geo', to: 'out', label: 'ok: true' },
            ],
          },
        },
        {
          kind: 'comparison',
          title: '方案对比',
          columns: ['维度', '旧版手写 HTML', 'anymux-view 确定性内核'],
          rows: [
            {
              label: '布局稳定性',
              cells: [
                { text: '依赖 LLM 估算坐标，易重叠', tone: 'bad' },
                { text: '确定性算法 + 几何门禁兜底', tone: 'good' },
              ],
            },
            {
              label: '主题适配',
              cells: [
                { text: '需手动维护颜色变量', tone: 'caution' },
                { text: '12 个 --pp-* 单源 color-mix 派生', tone: 'good' },
              ],
            },
          ],
        },
        {
          kind: 'diff-summary',
          title: '关键模块变更',
          base: 'master',
          head: 'anymux-view',
          files: [
            { path: 'lib/viz/schemas.js', status: 'added', summary: '统一 JSON-IR 与 Explainer Schema 校验', impact: 'high' },
            { path: 'lib/viz/layout/elk-graph.js', status: 'added', summary: '纯 ESM 分层布局与正交避障走线', impact: 'high' },
            { path: 'lib/viz/check.js', status: 'added', summary: '三道自动质量门禁', impact: 'medium' },
          ],
        },
        {
          kind: 'steps',
          title: '验证与集成步骤',
          ordered: true,
          items: [
            { title: '运行单测覆盖 10 类图与门禁拦截', status: 'done', detail: 'npx vitest run test/lib/viz-core.test.js' },
            { title: '集成渲染器与 CLI 冒烟校验', status: 'active', detail: 'anymux viz build --open' },
            { title: '无头浏览器三主题视觉验收', status: 'pending', detail: '暗色 / 亮色 / 壁纸毛玻璃' },
          ],
        },
        {
          kind: 'callout',
          title: '克制生成原则',
          tone: 'warning',
          body: 'Explainer 默认仅在用户显式请求“做成一页讲解/评审页”时生成，不在日常短回复中主动推销。',
        },
        {
          kind: 'evidence',
          title: '校验命令与回执',
          items: [
            {
              label: '全量内核单元测试',
              kind: 'command',
              command: 'npx vitest run test/lib/viz-core.test.js',
              status: 'pass',
              summary: '验证 10 类图、Explainer、碰撞检测、源码行号与 diff 采集',
            },
          ],
        },
      ],
    },
  },
};

export function getGuideForType(type) {
  if (typeof type !== 'string') return null;
  const key = type.trim().toLowerCase();
  const guide = GUIDES[key];
  if (!guide) return null;
  return structuredClone(guide);
}
