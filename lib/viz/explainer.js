import {
  buildLiveSvgCss,
  buildPresentationMetaTags,
  buildThemeCss,
} from './theme.js';
import {
  buildViewerClientScript,
  buildViewerCss,
  compactCss,
  escapeHtml,
  renderViewerWidget,
  sanitizeHref,
} from './viewer-runtime.js';

const VERDICT_TONE_LABELS = {
  info: '核心结论',
  success: '验证结论',
  warning: '需关注结论',
  danger: '高风险结论',
};

const CALLOUT_LABELS = {
  info: '说明',
  warning: '注意',
  danger: '风险警示',
  'open-question': '待确认问题',
  success: '已确认',
};

const EVIDENCE_KIND_LABELS = {
  code: '代码',
  command: '命令',
  source: '源码',
  log: '日志',
  test: '测试',
  quote: '引用',
  note: '依据',
};

const EVIDENCE_STATUS_MAP = {
  pass: { label: 'PASS', cls: 'av-cmp-good' },
  fail: { label: 'FAIL', cls: 'av-cmp-bad' },
  warning: { label: 'WARN', cls: 'av-cmp-caution' },
  info: { label: 'INFO', cls: 'av-cmp-neutral' },
};

const STEP_STATUS_LABELS = {
  done: { label: '已完成', cls: 'av-cmp-good' },
  active: { label: '进行中', cls: 'av-cmp-caution' },
  pending: { label: '待办', cls: 'av-cmp-neutral' },
  failed: { label: '失败', cls: 'av-cmp-bad' },
  skipped: { label: '跳过', cls: 'av-cmp-neutral' },
};

const IMPACT_LABELS = {
  high: { label: '高影响', cls: 'av-cmp-bad' },
  medium: { label: '中影响', cls: 'av-cmp-caution' },
  low: { label: '低影响', cls: 'av-cmp-good' },
};

const DIFF_STATUS_MAP = {
  added: { code: 'A', label: '新增', tone: 'added' },
  a: { code: 'A', label: '新增', tone: 'added' },
  modified: { code: 'M', label: '修改', tone: 'modified' },
  m: { code: 'M', label: '修改', tone: 'modified' },
  removed: { code: 'D', label: '移除', tone: 'removed' },
  deleted: { code: 'D', label: '移除', tone: 'removed' },
  d: { code: 'D', label: '移除', tone: 'removed' },
  renamed: { code: 'R', label: '重命名', tone: 'modified' },
  r: { code: 'R', label: '重命名', tone: 'modified' },
};

const COMPARE_BADGE_LABELS = {
  good: '推荐',
  caution: '谨慎',
  bad: '不推荐',
  neutral: '中性',
};

export function buildExplainerCss() {
  return compactCss(`body.av-body-explainer {
  min-height: 100vh;
  background: var(--av-page-bg);
  color: var(--av-fg);
  font: 15px/1.65 var(--av-font-sans);
}
.av-exp-shell {
  width: min(1040px, 100%);
  margin: 0 auto;
  padding: 20px clamp(16px, 3vw, 32px) 56px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.av-exp-topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 12px;
  background: var(--av-chrome-bg);
  border: 1px solid var(--av-border-subtle);
}
.av-exp-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font: 700 11px/1 var(--av-font-mono);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--av-accent);
}
.av-exp-hero {
  padding: 4px 2px 2px;
}
.av-exp-h1 {
  margin: 0;
  font-size: clamp(22px, 3vw, 30px);
  font-weight: 750;
  line-height: 1.25;
  letter-spacing: -0.02em;
  color: var(--av-fg);
}
.av-exp-sub {
  margin: 8px 0 0;
  font-size: 14.5px;
  color: var(--av-muted);
  max-width: 78ch;
}
.av-verdict {
  padding: 18px 20px;
  border-radius: 14px;
  background: var(--av-card-bg);
  border: 1px solid var(--av-border-soft);
  border-left: 4px solid var(--av-accent);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.av-verdict[data-tone="success"] { border-left-color: var(--av-role-external); }
.av-verdict[data-tone="warning"] { border-left-color: var(--av-role-guard); }
.av-verdict[data-tone="danger"] { border-left-color: var(--av-role-failure); }
.av-verdict-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.av-verdict-tag {
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  border-radius: 999px;
  font: 700 11px/1.2 var(--av-font-mono);
  background: var(--av-role-primary-bg-strong);
  color: var(--av-role-primary-text);
  border: 1px solid var(--av-role-primary-border);
}
.av-verdict[data-tone="success"] .av-verdict-tag {
  background: var(--av-role-external-bg-strong);
  color: var(--av-role-external-text);
  border-color: var(--av-role-external-border);
}
.av-verdict[data-tone="warning"] .av-verdict-tag {
  background: var(--av-role-guard-bg-strong);
  color: var(--av-role-guard-text);
  border-color: var(--av-role-guard-border);
}
.av-verdict[data-tone="danger"] .av-verdict-tag {
  background: var(--av-role-failure-bg-strong);
  color: var(--av-role-failure-text);
  border-color: var(--av-role-failure-border);
}
.av-verdict-summary {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.55;
  color: var(--av-fg);
}
.av-verdict-reasons {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 14px;
  color: var(--av-fg);
}
.av-verdict-scope {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.av-exp-toc {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 2px 0;
}
.av-exp-panel {
  padding: 18px 20px;
  border-radius: 14px;
  background: var(--av-card-bg);
  border: 1px solid var(--av-border-subtle);
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.av-exp-panel-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}
.av-exp-h2 {
  margin: 0;
  font-size: 16.5px;
  font-weight: 700;
  color: var(--av-fg);
}
.av-exp-caption {
  margin: 0;
  font-size: 13px;
  color: var(--av-muted);
}
/* Comparison table */
.av-table-wrap {
  width: 100%;
  overflow-x: auto;
  border: 1px solid var(--av-border-subtle);
  border-radius: 10px;
}
.av-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13.5px;
}
.av-table th, .av-table td {
  padding: 10px 12px;
  text-align: left;
  border-bottom: 1px solid var(--av-border-subtle);
  vertical-align: top;
}
.av-table th {
  background: var(--av-surface-alt);
  font-weight: 650;
  font-size: 12.5px;
  color: var(--av-fg);
  white-space: nowrap;
}
.av-table tr:last-child td { border-bottom: 0; }
.av-cmp-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  font: 600 11px/1.3 var(--av-font-sans);
  margin-right: 6px;
}
.av-cmp-good { background: var(--av-role-external-bg-strong); color: var(--av-role-external-text); border: 1px solid var(--av-role-external-border); }
.av-cmp-caution { background: var(--av-role-guard-bg-strong); color: var(--av-role-guard-text); border: 1px solid var(--av-role-guard-border); }
.av-cmp-bad { background: var(--av-role-failure-bg-strong); color: var(--av-role-failure-text); border: 1px solid var(--av-role-failure-border); }
.av-cmp-neutral { background: var(--av-surface-alt); color: var(--av-muted); border: 1px solid var(--av-border-subtle); }
/* Metrics KPI grid */
.av-kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
  gap: 12px;
}
.av-kpi {
  padding: 14px 15px;
  border-radius: 10px;
  background: var(--av-surface);
  border: 1px solid var(--av-border-subtle);
  border-top: 3px solid var(--av-accent);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.av-kpi[data-tone="success"], .av-kpi[data-tone="good"] { border-top-color: var(--av-role-external); }
.av-kpi[data-tone="warning"], .av-kpi[data-tone="caution"] { border-top-color: var(--av-role-guard); }
.av-kpi[data-tone="danger"], .av-kpi[data-tone="bad"] { border-top-color: var(--av-role-failure); }
.av-kpi[data-tone="neutral"] { border-top-color: var(--av-border); }
.av-kpi-label { font-size: 12px; color: var(--av-muted); }
.av-kpi-val {
  font: 700 24px/1.2 var(--av-font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--av-fg);
}
.av-kpi-delta { font: 600 11.5px/1.2 var(--av-font-mono); color: var(--av-accent); }
.av-kpi-note { font-size: 12px; color: var(--av-muted); margin-top: 2px; }
/* Steps & Checklist */
.av-steps-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.av-step-item {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 11px 13px;
  border-radius: 10px;
  background: var(--av-surface);
  border: 1px solid var(--av-border-subtle);
}
.av-step-num {
  flex-shrink: 0;
  width: 26px;
  height: 26px;
  border-radius: 7px;
  background: var(--av-role-primary-bg-strong);
  border: 1px solid var(--av-role-primary-border);
  color: var(--av-role-primary-text);
  font: 700 12px/24px var(--av-font-mono);
  text-align: center;
}
.av-step-check { margin-top: 4px; width: 16px; height: 16px; accent-color: var(--av-accent); cursor: pointer; }
.av-step-content { flex: 1 1 auto; min-width: 0; }
.av-step-title { font-weight: 650; color: var(--av-fg); margin: 0; }
.av-step-body { margin: 4px 0 0; font-size: 13.5px; color: var(--av-muted); }
/* Diff summary cards */
.av-diff-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.av-diff-card {
  width: 100%;
  text-align: left;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 11px 13px;
  border-radius: 10px;
  background: var(--av-surface);
  border: 1px solid var(--av-border-subtle);
  color: var(--av-fg);
  cursor: pointer;
  font: inherit;
}
.av-diff-card:hover { border-color: var(--av-accent); }
.av-diff-left { display: flex; align-items: center; gap: 9px; min-width: 0; flex: 1 1 260px; }
.av-diff-status {
  flex-shrink: 0;
  padding: 2px 7px;
  border-radius: 5px;
  font: 700 11px/1.2 var(--av-font-mono);
}
.av-diff-status[data-tone="added"] { background: var(--av-diff-added-bg); color: var(--av-diff-added); border: 1px solid var(--av-diff-added); }
.av-diff-status[data-tone="modified"] { background: var(--av-diff-modified-bg); color: var(--av-diff-modified); border: 1px solid var(--av-diff-modified); }
.av-diff-status[data-tone="removed"] { background: var(--av-diff-removed-bg); color: var(--av-diff-removed); border: 1px solid var(--av-diff-removed); }
.av-diff-path { font: 600 13px/1.3 var(--av-font-mono); color: var(--av-fg); word-break: break-all; }
.av-diff-summary { font-size: 13px; color: var(--av-muted); flex: 1 1 200px; }
.av-diff-stats { display: inline-flex; gap: 6px; font: 600 12px/1 var(--av-font-mono); }
.av-stat-add { color: var(--av-diff-added); }
.av-stat-del { color: var(--av-diff-removed); }
/* Callout */
.av-callout {
  padding: 15px 17px;
  border-radius: 12px;
  background: var(--av-card-bg);
  border: 1px solid var(--av-border-subtle);
  border-left: 4px solid var(--av-accent);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.av-callout[data-tone="warning"] { border-left-color: var(--av-role-guard); background: var(--av-role-guard-bg); }
.av-callout[data-tone="danger"] { border-left-color: var(--av-role-failure); background: var(--av-role-failure-bg); }
.av-callout[data-tone="open-question"] { border-left-color: var(--av-role-storage); background: var(--av-role-storage-bg); }
.av-callout[data-tone="success"] { border-left-color: var(--av-role-external); background: var(--av-role-external-bg); }
.av-callout-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.av-callout-title { margin: 0; font-size: 14.5px; font-weight: 700; color: var(--av-fg); }
.av-callout-body { margin: 0; font-size: 14px; color: var(--av-fg); line-height: 1.6; }
.av-callout-list { margin: 0; padding-left: 18px; font-size: 13.5px; color: var(--av-fg); }
/* Evidence collapsible cards */
.av-evidence-list { display: flex; flex-direction: column; gap: 10px; }
.av-evidence-card {
  border-radius: 10px;
  background: var(--av-surface);
  border: 1px solid var(--av-border-subtle);
  overflow: hidden;
}
.av-evidence-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 10px 13px;
  cursor: pointer;
  list-style: none;
  font-weight: 600;
  font-size: 13.5px;
  color: var(--av-fg);
}
.av-evidence-summary::-webkit-details-marker { display: none; }
.av-evidence-summary::before {
  content: '▸';
  font-size: 11px;
  color: var(--av-muted);
  transition: transform 140ms ease;
}
.av-evidence-card[open] > .av-evidence-summary::before { transform: rotate(90deg); }
.av-evidence-body {
  padding: 0 13px 12px;
  border-top: 1px solid var(--av-border-subtle);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.av-code-block {
  margin: 8px 0 0;
  padding: 11px 13px;
  border-radius: 8px;
  background: var(--av-bg);
  border: 1px solid var(--av-border-subtle);
  font: 12.5px/1.55 var(--av-font-mono);
  color: var(--av-fg);
  overflow-x: auto;
  white-space: pre;
}
@media (max-width: 680px) {
  body.av-body-explainer { font-size: 14px; line-height: 1.6; }
  .av-exp-shell { padding: 12px 12px 40px; gap: 14px; }
  .av-exp-topbar { padding: 8px 10px; gap: 6px; border-radius: 10px; }
  .av-exp-h1 { font-size: 21px; }
  .av-exp-sub { font-size: 13.5px; margin-top: 6px; }
  .av-verdict, .av-exp-panel { padding: 14px; border-radius: 12px; gap: 10px; }
  .av-verdict-summary { font-size: 14.5px; }
  .av-verdict-reasons { font-size: 13.5px; }
  .av-exp-toc { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
  .av-exp-toc::-webkit-scrollbar { display: none; }
  .av-exp-toc .av-pill { flex-shrink: 0; }
  .av-kpi-grid { grid-template-columns: repeat(auto-fit, minmax(132px, 1fr)); gap: 8px; }
  .av-kpi { padding: 10px 12px; }
  .av-kpi-val { font-size: 20px; }
  .av-table { font-size: 12.5px; }
  .av-table th, .av-table td { padding: 8px 9px; }
  .av-table th { white-space: normal; }
  .av-step-item { padding: 9px 11px; gap: 9px; }
  .av-diff-card { padding: 9px 11px; gap: 6px; }
  .av-diff-left, .av-diff-summary { flex: 1 1 100%; }
  .av-callout { padding: 12px 14px; }
  .av-code-block { font-size: 12px; padding: 9px 10px; }
}`);
}

function renderSrcButton(src) {
  if (!src || !src.file) return '';
  const line = Array.isArray(src.lines) ? Number(src.lines[0]) : Number(src.line);
  const endLine = Array.isArray(src.lines) && src.lines.length > 1 ? Number(src.lines[1]) : Number(src.endLine);
  const hasLine = Number.isInteger(line) && line > 0;
  const hasEnd = Number.isInteger(endLine) && endLine > 0 && endLine !== line;
  const loc = `${src.file}${hasLine ? `:${line}${hasEnd ? `-${endLine}` : ''}` : ''}${src.symbol ? ` #${src.symbol}` : ''}`;
  return `<button type="button" class="av-chip av-src-chip" data-av-open-source="${escapeHtml(src.file)}"${hasLine ? ` data-av-line="${line}"` : ''}${hasEnd ? ` data-av-end-line="${endLine}"` : ''}>`
    + `<span class="av-src-tag">SRC</span>${escapeHtml(loc)}</button>`;
}

function resolveEmbeddedScene(panel, panelIdx, diagramSeqIdx, embeddedScenes, layoutDiagram) {
  if (panel?.scene && Array.isArray(panel.scene.nodes)) return panel.scene;
  if (embeddedScenes instanceof Map) {
    if (embeddedScenes.has(panelIdx)) return embeddedScenes.get(panelIdx);
    if (panel?.id && embeddedScenes.has(panel.id)) return embeddedScenes.get(panel.id);
    if (panel?.spec && embeddedScenes.has(diagramSeqIdx)) return embeddedScenes.get(diagramSeqIdx);
  } else if (Array.isArray(embeddedScenes)) {
    const hasExplicitIndex = embeddedScenes.some(
      (item) => item && (Number.isInteger(item.panelIndex) || typeof item.panelId === 'string'),
    );
    if (hasExplicitIndex) {
      // Match strictly by panelIndex first; fall back to panelId ONLY for entries without panelIndex.
      const byIndex = embeddedScenes.find(
        (item) => item && item.scene && item.panelIndex === panelIdx,
      );
      if (byIndex) return byIndex.scene;
      if (panel?.id) {
        const byId = embeddedScenes.find(
          (item) => item && item.scene && !Number.isInteger(item.panelIndex) && item.panelId === panel.id,
        );
        if (byId) return byId.scene;
      }
      // Never fall back to sequential index when explicit panelIndex metadata exists,
      // preventing ref-only diagram panels from stealing a later inline diagram's SVG.
    } else {
      if (embeddedScenes[panelIdx]?.nodes) return embeddedScenes[panelIdx];
      if (!panel?.ref || panel?.spec) {
        const seq = embeddedScenes[diagramSeqIdx];
        if (seq?.scene) return seq.scene;
        if (seq?.nodes) return seq;
      }
    }
  } else if (embeddedScenes && typeof embeddedScenes === 'object') {
    if (embeddedScenes[panelIdx]?.nodes) return embeddedScenes[panelIdx];
    if (panel?.id && embeddedScenes[panel.id]?.nodes) return embeddedScenes[panel.id];
  }
  if (panel?.spec && typeof layoutDiagram === 'function') {
    return layoutDiagram(panel.spec);
  }
  return null;
}

function renderDiagramPanel(panel, panelIdx, diagramSeqIdx, { embeddedScenes, layoutDiagram, provenance }) {
  const scene = resolveEmbeddedScene(panel, panelIdx, diagramSeqIdx, embeddedScenes, layoutDiagram);
  const title = panel.title || scene?.title || '';
  const caption = panel.caption || panel.summary || '';
  const refHref = sanitizeHref(panel.ref);

  const bodyParts = [];
  if (scene) {
    bodyParts.push(renderViewerWidget(scene, {
      mode: 'embedded',
      idPrefix: `av-e${diagramSeqIdx}-`,
      widgetId: `av-exp-diagram-${diagramSeqIdx}`,
      provenance,
    }));
  } else if (refHref) {
    bodyParts.push(
      `<a class="av-btn" href="${escapeHtml(refHref)}" data-av-open-sibling="${escapeHtml(refHref)}">↗ 打开关联交互图表：${escapeHtml(title || refHref)}</a>`,
    );
  } else {
    bodyParts.push('<p class="av-exp-caption">未提供可渲染的图表场景数据。</p>');
  }

  return `<section class="av-exp-panel av-panel-diagram" id="av-panel-${panelIdx}" data-panel-kind="diagram">
    ${(title || refHref) ? `<div class="av-exp-panel-head">
      ${title ? `<h2 class="av-exp-h2">${escapeHtml(title)}</h2>` : '<span></span>'}
      ${(scene && refHref) ? `<a class="av-btn" href="${escapeHtml(refHref)}" data-av-open-sibling="${escapeHtml(refHref)}">↗ 独立打开</a>` : ''}
    </div>` : ''}
    ${caption ? `<p class="av-exp-caption">${escapeHtml(caption)}</p>` : ''}
    ${bodyParts.join('\n    ')}
  </section>`;
}

function normalizeCompareTone(raw) {
  const s = String(raw || '').toLowerCase();
  if (s === 'good' || s === 'success') return 'good';
  if (s === 'caution' || s === 'warning') return 'caution';
  if (s === 'bad' || s === 'danger') return 'bad';
  if (s === 'neutral' || s === 'info') return 'neutral';
  return '';
}

function renderComparisonCell(cell) {
  if (cell && typeof cell === 'object' && !Array.isArray(cell)) {
    const rawTone = cell.tone || cell.status || cell.verdict || '';
    const toneFromBadge = !rawTone ? normalizeCompareTone(cell.badge) : '';
    const validTone = normalizeCompareTone(rawTone) || toneFromBadge;
    const text = cell.text ?? cell.value ?? cell.label ?? '';
    const customBadge = cell.badgeLabel || (cell.badge && !toneFromBadge ? String(cell.badge) : '');
    const badgeText = customBadge || (validTone ? COMPARE_BADGE_LABELS[validTone] : '');
    return `${(validTone || badgeText) ? `<span class="av-cmp-badge av-cmp-${validTone || 'neutral'}">${escapeHtml(badgeText)}</span>` : ''}${escapeHtml(text)}`;
  }
  return escapeHtml(cell ?? '');
}

function renderComparisonPanel(panel, panelIdx) {
  const columns = Array.isArray(panel.columns) ? panel.columns : [];
  const rows = Array.isArray(panel.rows) ? panel.rows : [];
  const colDefs = columns.map((c, idx) => (typeof c === 'string' ? { key: String(idx), label: c } : { key: c.key || String(idx), label: c.label || c.key || '' }));
  const hasRowLabels = rows.some((r) => r && !Array.isArray(r) && Boolean(r.label) && Array.isArray(r.cells));
  const maxCellCount = rows.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : (Array.isArray(r?.cells) ? r.cells.length : 0)), 0);
  const prependLabelCol = hasRowLabels && colDefs.length === maxCellCount;
  const totalCols = (prependLabelCol ? 1 : 0) + colDefs.length;

  const headerCells = (prependLabelCol ? ['<th>维度</th>'] : [])
    .concat(colDefs.map((c) => `<th>${escapeHtml(c.label)}</th>`))
    .join('');

  const bodyRows = rows.map((row) => {
    if (Array.isArray(row)) {
      const padFirst = hasRowLabels && row.length < totalCols ? '<td></td>' : '';
      return `<tr>${padFirst}${row.map((cell) => `<td>${renderComparisonCell(cell)}</td>`).join('')}</tr>`;
    }
    if (row && Array.isArray(row.cells)) {
      const first = row.label
        ? `<td><strong>${escapeHtml(row.label)}</strong></td>`
        : (hasRowLabels && row.cells.length < totalCols ? '<td></td>' : '');
      return `<tr>${first}${row.cells.map((cell) => `<td>${renderComparisonCell(cell)}</td>`).join('')}</tr>`;
    }
    if (row && typeof row === 'object') {
      return `<tr>${colDefs.map((col) => `<td>${renderComparisonCell(row[col.key] ?? row[col.label])}</td>`).join('')}</tr>`;
    }
    return '';
  }).join('\n          ');

  return `<section class="av-exp-panel av-panel-comparison" id="av-panel-${panelIdx}" data-panel-kind="comparison">
    ${panel.title ? `<div class="av-exp-panel-head"><h2 class="av-exp-h2">${escapeHtml(panel.title)}</h2></div>` : ''}
    ${panel.subtitle ? `<p class="av-exp-caption">${escapeHtml(panel.subtitle)}</p>` : ''}
    <div class="av-table-wrap">
      <table class="av-table">
        ${headerCells ? `<thead><tr>${headerCells}</tr></thead>` : ''}
        <tbody>
          ${bodyRows}
        </tbody>
      </table>
    </div>
  </section>`;
}

function renderMetricsPanel(panel, panelIdx) {
  const items = Array.isArray(panel.items) ? panel.items : (Array.isArray(panel.metrics) ? panel.metrics : []);
  const cards = items.map((item) => {
    const tone = String(item.tone || item.status || 'primary').toLowerCase();
    const val = `${item.value ?? ''}${item.unit ? ` ${item.unit}` : ''}`.trim();
    const note = item.note || item.sublabel || '';
    return `<div class="av-kpi" data-tone="${escapeHtml(tone)}">
      <span class="av-kpi-label">${escapeHtml(item.label || '')}</span>
      <span class="av-kpi-val">${escapeHtml(val)}</span>
      ${item.delta ? `<span class="av-kpi-delta">${escapeHtml(item.delta)}</span>` : ''}
      ${note ? `<span class="av-kpi-note">${escapeHtml(note)}</span>` : ''}
    </div>`;
  }).join('\n      ');

  return `<section class="av-exp-panel av-panel-metrics" id="av-panel-${panelIdx}" data-panel-kind="metrics">
    ${panel.title ? `<div class="av-exp-panel-head"><h2 class="av-exp-h2">${escapeHtml(panel.title)}</h2></div>` : ''}
    <div class="av-kpi-grid">
      ${cards}
    </div>
  </section>`;
}

function renderStepsPanel(panel, panelIdx) {
  const rawItems = Array.isArray(panel.items) ? panel.items : (Array.isArray(panel.steps) ? panel.steps : []);
  const isChecklist = panel.mode === 'checklist'
    || panel.ordered === false
    || rawItems.some((item) => item && typeof item === 'object' && (typeof item.checked === 'boolean' || typeof item.done === 'boolean'));

  const listItems = rawItems.map((raw, idx) => {
    const item = typeof raw === 'string' ? { title: raw } : (raw || {});
    const checked = Boolean(item.checked || item.done || item.status === 'done');
    const title = item.title || item.label || '';
    const body = item.body || item.description || item.detail || '';
    const sources = Array.isArray(item.sources) ? item.sources : [];
    const stBadge = item.status && STEP_STATUS_LABELS[item.status] ? STEP_STATUS_LABELS[item.status] : null;
    const marker = isChecklist
      ? `<input type="checkbox" class="av-step-check"${checked ? ' checked' : ''} aria-label="${escapeHtml(title)}">`
      : `<span class="av-step-num">${String(idx + 1).padStart(2, '0')}</span>`;
    return `<li class="av-step-item">
      ${marker}
      <div class="av-step-content">
        <p class="av-step-title">${escapeHtml(title)}${stBadge ? ` <span class="av-cmp-badge ${stBadge.cls}">${escapeHtml(stBadge.label)}</span>` : ''}</p>
        ${body ? `<p class="av-step-body">${escapeHtml(body)}</p>` : ''}
        ${sources.length > 0 ? `<div class="av-chip-row" style="margin-top:6px">${sources.map(renderSrcButton).join('')}</div>` : ''}
      </div>
    </li>`;
  }).join('\n      ');

  return `<section class="av-exp-panel av-panel-steps" id="av-panel-${panelIdx}" data-panel-kind="steps" data-steps-mode="${isChecklist ? 'checklist' : 'numbered'}">
    ${panel.title ? `<div class="av-exp-panel-head"><h2 class="av-exp-h2">${escapeHtml(panel.title)}</h2></div>` : ''}
    ${panel.subtitle ? `<p class="av-exp-caption">${escapeHtml(panel.subtitle)}</p>` : ''}
    <ol class="av-steps-list">
      ${listItems}
    </ol>
  </section>`;
}

function renderDiffSummaryPanel(panel, panelIdx) {
  const files = Array.isArray(panel.files)
    ? panel.files
    : (Array.isArray(panel.items) ? panel.items : (Array.isArray(panel.changes) ? panel.changes : []));
  const rangeBadge = panel.base && panel.head ? `${panel.base}..${panel.head}` : '';

  const cards = files.map((f) => {
    const filePath = String(f.path || f.file || '');
    const st = DIFF_STATUS_MAP[String(f.status || f.change || 'modified').toLowerCase()] || DIFF_STATUS_MAP.modified;
    const firstSource = Array.isArray(f.sources) && f.sources[0] ? f.sources[0] : null;
    const sameFileSource = firstSource && firstSource.file === filePath ? firstSource : null;
    const line = Number(f.line || (Array.isArray(f.lines) ? f.lines[0] : 0) || (Array.isArray(sameFileSource?.lines) ? sameFileSource.lines[0] : 0));
    const endLine = Number(f.endLine || (Array.isArray(f.lines) ? f.lines[1] : 0) || (Array.isArray(sameFileSource?.lines) ? sameFileSource.lines[1] : 0));
    const hasLine = Number.isInteger(line) && line > 0;
    const hasEnd = Number.isInteger(endLine) && endLine > 0 && endLine !== line;
    const summary = f.summary || f.description || '';
    const displayPath = f.oldPath ? `${f.oldPath} → ${filePath}` : filePath;
    const hasStats = Number.isFinite(f.additions) || Number.isFinite(f.deletions);
    const impact = f.impact && IMPACT_LABELS[f.impact] ? IMPACT_LABELS[f.impact] : null;
    return `<button type="button" class="av-diff-card" data-av-open-source="${escapeHtml(filePath)}"${hasLine ? ` data-av-line="${line}"` : ''}${hasEnd ? ` data-av-end-line="${endLine}"` : ''}>
      <span class="av-diff-left">
        <span class="av-diff-status" data-tone="${st.tone}">${st.code} ${st.label}</span>
        <span class="av-diff-path">${escapeHtml(displayPath)}</span>
        ${impact ? `<span class="av-cmp-badge ${impact.cls}">${escapeHtml(impact.label)}</span>` : ''}
      </span>
      ${summary ? `<span class="av-diff-summary">${escapeHtml(summary)}</span>` : ''}
      ${hasStats ? `<span class="av-diff-stats">${Number.isFinite(f.additions) ? `<span class="av-stat-add">+${f.additions}</span>` : ''}${Number.isFinite(f.deletions) ? `<span class="av-stat-del">-${f.deletions}</span>` : ''}</span>` : ''}
    </button>`;
  }).join('\n      ');

  return `<section class="av-exp-panel av-panel-diff-summary" id="av-panel-${panelIdx}" data-panel-kind="diff-summary">
    ${(panel.title || rangeBadge) ? `<div class="av-exp-panel-head">${panel.title ? `<h2 class="av-exp-h2">${escapeHtml(panel.title)}</h2>` : '<span></span>'}${rangeBadge ? `<span class="av-badge">${escapeHtml(rangeBadge)}</span>` : ''}</div>` : ''}
    ${(panel.summary || panel.subtitle) ? `<p class="av-exp-caption">${escapeHtml(panel.summary || panel.subtitle)}</p>` : ''}
    <div class="av-diff-list">
      ${cards}
    </div>
  </section>`;
}

function renderCalloutPanel(panel, panelIdx) {
  const tone = String(panel.tone || panel.variant || panel.level || 'info').toLowerCase();
  const safeTone = CALLOUT_LABELS[tone] ? tone : 'info';
  const items = Array.isArray(panel.items) ? panel.items : [];
  const promptText = safeTone === 'open-question'
    ? `关于待确认问题「${panel.title || panel.body || ''}」：`
    : '';

  return `<section class="av-callout" id="av-panel-${panelIdx}" data-panel-kind="callout" data-tone="${safeTone}">
    <div class="av-callout-head">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span class="av-badge">${escapeHtml(CALLOUT_LABELS[safeTone])}</span>
        ${panel.title ? `<h2 class="av-callout-title">${escapeHtml(panel.title)}</h2>` : ''}
      </div>
      ${promptText ? `<button type="button" class="av-btn" data-av-prefill-terminal="${escapeHtml(promptText)}">发给终端讨论</button>` : ''}
    </div>
    ${panel.body ? `<p class="av-callout-body">${escapeHtml(panel.body)}</p>` : ''}
    ${items.length > 0 ? `<ul class="av-callout-list">${items.map((it) => `<li>${escapeHtml(it)}</li>`).join('')}</ul>` : ''}
  </section>`;
}

function renderEvidencePanel(panel, panelIdx) {
  const items = Array.isArray(panel.items)
    ? panel.items
    : (Array.isArray(panel.entries) ? panel.entries : (Array.isArray(panel.citations) ? panel.citations : []));

  const cards = items.map((item) => {
    const srcList = [];
    if (item.file) srcList.push(item);
    if (Array.isArray(item.sources)) {
      for (const s of item.sources) if (s?.file) srcList.push(s);
    }
    const kind = String(item.kind || (srcList.length > 0 ? 'source' : item.command ? 'command' : 'code')).toLowerCase();
    const kindLabel = EVIDENCE_KIND_LABELS[kind] || '依据';
    const title = item.title || item.label || srcList[0]?.file || '证据详情';
    const statusInfo = item.status && EVIDENCE_STATUS_MAP[item.status] ? EVIDENCE_STATUS_MAP[item.status] : null;
    const rawParts = [];
    if (item.command) rawParts.push(`$ ${item.command}`);
    if (item.output) rawParts.push(item.output);
    const bodyText = item.content ?? item.code ?? item.snippet ?? item.body ?? '';
    if (bodyText) rawParts.push(bodyText);
    const content = rawParts.join('\n');
    const srcHtml = srcList.map(renderSrcButton).join('');
    const openAttr = item.open ? ' open' : '';
    const firstSrc = srcList[0];
    const termPrompt = item.command
      ? String(item.command).split('\n')[0]
      : (kind === 'command' && content
        ? String(content).split('\n')[0]
        : (firstSrc?.file ? `请进一步检查 ${firstSrc.file}${Array.isArray(firstSrc.lines) && firstSrc.lines[0] ? `:${firstSrc.lines[0]}` : ''}：` : ''));

    return `<details class="av-evidence-card"${openAttr}>
      <summary class="av-evidence-summary">
        <span class="av-badge">${escapeHtml(kindLabel)}</span>
        ${statusInfo ? `<span class="av-cmp-badge ${statusInfo.cls}">${escapeHtml(statusInfo.label)}</span>` : ''}
        <span>${escapeHtml(title)}</span>
        ${srcHtml ? `<span style="margin-left:auto;display:inline-flex;gap:6px;flex-wrap:wrap">${srcHtml}</span>` : ''}
      </summary>
      <div class="av-evidence-body">
        ${item.summary ? `<p class="av-exp-caption" style="margin-top:8px">${escapeHtml(item.summary)}</p>` : ''}
        ${content ? `<pre class="av-code-block"><code>${escapeHtml(content)}</code></pre>` : ''}
        <div class="av-chip-row" style="margin-top:4px">
          ${content ? `<button type="button" class="av-btn" data-av-copy-text="${escapeHtml(content)}">复制内容</button>` : ''}
          ${termPrompt ? `<button type="button" class="av-btn" data-av-prefill-terminal="${escapeHtml(termPrompt)}">发给终端</button>` : ''}
        </div>
      </div>
    </details>`;
  }).join('\n      ');

  return `<section class="av-exp-panel av-panel-evidence" id="av-panel-${panelIdx}" data-panel-kind="evidence">
    ${panel.title ? `<div class="av-exp-panel-head"><h2 class="av-exp-h2">${escapeHtml(panel.title)}</h2></div>` : ''}
    ${panel.subtitle ? `<p class="av-exp-caption">${escapeHtml(panel.subtitle)}</p>` : ''}
    <div class="av-evidence-list">
      ${cards}
    </div>
  </section>`;
}

/**
 * Render a complete, self-contained Explainer HTML page with:
 * - Top-level Conclusion (verdict) anchor card
 * - All 7 semantic panel kinds (diagram inline via native Tier 2 viewer — ZERO nested iframe!)
 * - Full Anymux --pp-* theme adaptation + native-glass readability + Bridge v2 integration
 */
export function renderExplainerHtml(spec, options = {}) {
  const {
    embeddedScenes = null,
    provenance = null,
    layoutDiagram = null,
  } = options;

  const title = String(spec?.title || 'Anymux 讲解页');
  const subtitle = String(spec?.subtitle || '');
  const meta = spec?.meta || {};
  const parentHref = sanitizeHref(meta.parentHref);
  const prov = provenance || meta.provenance || null;
  const verdict = spec?.verdict || { summary: '', tone: 'info' };
  const verdictTone = VERDICT_TONE_LABELS[verdict.tone] ? verdict.tone : 'info';
  const panels = Array.isArray(spec?.panels) ? spec.panels : [];

  const provParts = [];
  if (prov?.commit) provParts.push(String(prov.commit).slice(0, 8));
  if (meta.diffBase && meta.diffHead) provParts.push(`${meta.diffBase}..${meta.diffHead}`);
  const provText = provParts.join(' · ');

  let diagramSeqIdx = 0;
  let hasEmbeddedDiagram = false;
  const renderedPanels = panels.map((panel, idx) => {
    const kind = String(panel?.kind || '').toLowerCase();
    if (kind === 'diagram') {
      const html = renderDiagramPanel(panel, idx, diagramSeqIdx, {
        embeddedScenes,
        layoutDiagram,
        provenance: prov,
      });
      if (html.includes('data-av-viewer="embedded"')) hasEmbeddedDiagram = true;
      diagramSeqIdx += 1;
      return html;
    }
    if (kind === 'comparison') return renderComparisonPanel(panel, idx);
    if (kind === 'metrics') return renderMetricsPanel(panel, idx);
    if (kind === 'steps') return renderStepsPanel(panel, idx);
    if (kind === 'diff-summary') return renderDiffSummaryPanel(panel, idx);
    if (kind === 'callout') return renderCalloutPanel(panel, idx);
    if (kind === 'evidence') return renderEvidencePanel(panel, idx);
    return '';
  }).filter(Boolean);

  const tocLinks = panels
    .map((p, idx) => (p?.title ? { id: `av-panel-${idx}`, title: p.title } : null))
    .filter(Boolean);

  const metaTags = buildPresentationMetaTags('explainer');
  const themeCss = compactCss(buildThemeCss());
  const liveSvgCss = hasEmbeddedDiagram ? compactCss(buildLiveSvgCss()) : '';
  const viewerCss = buildViewerCss();
  const explainerCss = buildExplainerCss();
  const runtimeJs = buildViewerClientScript();

  const verdictReasons = Array.isArray(verdict.reasons) ? verdict.reasons.filter(Boolean) : [];
  const verdictScope = Array.isArray(verdict.scope) ? verdict.scope.filter(Boolean) : [];

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  ${metaTags}
  <title>${escapeHtml(title)}</title>
  <style id="av-theme-style">
${themeCss}
  </style>
  ${liveSvgCss ? `<style id="av-svg-live-style">\n${liveSvgCss}\n  </style>` : ''}
  <style id="av-viewer-style">
${viewerCss}
  </style>
  <style id="av-explainer-style">
${explainerCss}
  </style>
</head>
<body class="av-body-explainer">
  <main class="av-exp-shell">
    <header class="av-exp-topbar">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        ${parentHref ? `<a class="av-btn" href="${escapeHtml(parentHref)}" data-av-open-sibling="${escapeHtml(parentHref)}">← 返回</a>` : ''}
        <span class="av-exp-eyebrow">ANYMUX EXPLAINER</span>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        ${provText ? `<span class="av-meta-badge" title="源码溯源版本">${escapeHtml(provText)}</span>` : ''}
        <button type="button" class="av-btn av-theme-toggle" data-av-action="toggle-theme" title="切换明暗主题">明/暗</button>
      </div>
    </header>

    <div class="av-exp-hero">
      <h1 class="av-exp-h1">${escapeHtml(title)}</h1>
      ${subtitle ? `<p class="av-exp-sub">${escapeHtml(subtitle)}</p>` : ''}
    </div>

    <section class="av-verdict" data-tone="${verdictTone}" aria-label="核心结论">
      <div class="av-verdict-head">
        <span class="av-verdict-tag">${escapeHtml(VERDICT_TONE_LABELS[verdictTone])}</span>
        <button type="button" class="av-btn" data-av-prefill-terminal="${escapeHtml(`关于讲解页「${title}」的结论（${verdict.summary || ''}）：`)}">发给终端</button>
      </div>
      <p class="av-verdict-summary">${escapeHtml(verdict.summary || '')}</p>
      ${verdictReasons.length > 0 ? `<ul class="av-verdict-reasons">${verdictReasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>` : ''}
      ${verdictScope.length > 0 ? `<div class="av-verdict-scope">${verdictScope.map((s) => `<span class="av-badge">${escapeHtml(s)}</span>`).join('')}</div>` : ''}
    </section>

    ${tocLinks.length >= 3 ? `<nav class="av-exp-toc" aria-label="章节导航">${tocLinks.map((t) => `<a class="av-chip" href="#${t.id}" data-av-open-sibling="#${t.id}">${escapeHtml(t.title)}</a>`).join('')}</nav>` : ''}

    ${renderedPanels.join('\n\n    ')}
  </main>
  <script>
${runtimeJs}
  </script>
</body>
</html>`;
}
