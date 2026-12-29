import {
  CHANGE_LABELS,
  DARK_FALLBACK_TOKENS,
  LIGHT_FALLBACK_TOKENS,
  PP_TOKEN_KEYS,
  ROLE_LABELS,
  SEMANTIC_ROLES,
  buildLiveSvgCss,
  buildPresentationMetaTags,
  buildThemeCss,
  normalizeChange,
  normalizeRole,
} from './theme.js';
import { escapeXml, renderSceneSvg } from './svg-renderer.js';

export function escapeHtml(value) {
  return escapeXml(value);
}

export function sanitizeHref(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return null;
  // Disallow dangerous schemes; allow relative paths, fragments, and http(s)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    if (!/^https?:\/\//i.test(trimmed)) return null;
    return trimmed;
  }
  if (trimmed.startsWith('//')) return null;
  return trimmed;
}

export function safeJsonScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function slugifyFilename(title, fallback = 'anymux-diagram') {
  const cleaned = String(title || '')
    .trim()
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

export function compactCss(css) {
  const strings = [];
  const masked = String(css || '')
    .replace(/\/\*[\s\S]*?\*\/|(["'])(?:\\.|(?!\1).)*\1/g, (m, q) => {
      if (!q) return '';
      strings.push(m);
      return `\u0000${strings.length - 1}\u0000`;
    })
    .replace(/\s+/g, ' ')
    .replace(/\s*\{\s*/g, '{')
    .replace(/\s*\}\s*/g, '}')
    .replace(/;\s*/g, ';')
    .replace(/;\}/g, '}')
    .replace(/:\s+/g, ':')
    .replace(/,\s+/g, ',')
    .trim();
  return masked.replace(/\u0000(\d+)\u0000/g, (_, idx) => strings[Number(idx)]);
}

export function compactJs(js) {
  return String(js || '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('//'))
    .join('\n');
}

/**
 * Shared viewer CSS (fullscreen diagrams + embedded Tier 2 widgets inside Explainer).
 * Follows Anymux wallpaper/glass rules: outer page uses --av-page-bg, chrome bars use
 * --av-chrome-bg (--pp-glass-surface fallback), NEVER full-page backdrop-filter,
 * and diagram cards / passport drawers remain opaque high-contrast (--av-card-bg).
 */
export function buildViewerCss() {
  return compactCss(`* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body.av-body-diagram {
  min-height: 100vh;
  background: var(--av-page-bg);
  color: var(--av-fg);
  font: 14px/1.5 var(--av-font-sans);
  overflow: hidden;
}
.av-viewer {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  color: var(--av-fg);
  font-family: var(--av-font-sans);
}
.av-viewer[data-av-viewer="fullscreen"] {
  height: 100vh;
}
.av-viewer[data-av-viewer="embedded"] {
  height: 520px;
  min-height: 360px;
  border: 1px solid var(--av-border-subtle);
  border-radius: 12px;
  overflow: hidden;
  background: var(--av-card-bg);
}
.av-viewer.av-expanded {
  position: fixed;
  inset: 12px;
  z-index: 900;
  height: auto !important;
  border-radius: 14px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35);
  background: var(--av-bg);
}
.av-topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 10px 14px;
  background: var(--av-chrome-bg);
  border-bottom: 1px solid var(--av-border-subtle);
  flex-shrink: 0;
}
.av-title-group {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1 1 220px;
}
.av-title-stack { min-width: 0; }
.av-title {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  line-height: 1.25;
  color: var(--av-fg);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.av-subtitle {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--av-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.av-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.av-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 9px;
  border: 1px solid var(--av-border-subtle);
  border-radius: 7px;
  background: var(--av-card-bg);
  color: var(--av-fg);
  font: 500 12px/1 var(--av-font-sans);
  cursor: pointer;
  white-space: nowrap;
  text-decoration: none;
}
.av-btn:hover { border-color: var(--av-accent); color: var(--av-accent); }
.av-btn:focus-visible { outline: 2px solid var(--av-accent); outline-offset: 2px; }
.av-btn[aria-pressed="true"], .av-btn.av-active {
  background: var(--av-role-primary-bg-strong);
  border-color: var(--av-accent);
  color: var(--av-role-primary-text);
}
.av-search-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}
.av-search {
  width: 156px;
  height: 28px;
  padding: 0 42px 0 9px;
  border: 1px solid var(--av-border-subtle);
  border-radius: 7px;
  background: var(--av-card-bg);
  color: var(--av-fg);
  font: 12px/1 var(--av-font-sans);
}
.av-search:focus { outline: 2px solid var(--av-accent); outline-offset: 1px; border-color: var(--av-accent); }
.av-search-count {
  position: absolute;
  right: 7px;
  font: 500 10.5px/1 var(--av-font-mono);
  color: var(--av-muted);
  pointer-events: none;
}
.av-lensbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  background: var(--av-chrome-bg);
  border-bottom: 1px solid var(--av-border-subtle);
  flex-shrink: 0;
}
.av-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 23px;
  padding: 0 8px;
  border: 1px solid var(--av-border-subtle);
  border-radius: 999px;
  background: var(--av-card-bg);
  color: var(--av-fg);
  font: 500 11.5px/1 var(--av-font-sans);
  cursor: pointer;
}
.av-pill:hover { border-color: var(--av-border); }
.av-pill[aria-pressed="true"] {
  border-color: var(--av-accent);
  background: var(--av-role-primary-bg-strong);
  font-weight: 600;
}
.av-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  display: inline-block;
  flex-shrink: 0;
}
.av-meta-badge {
  margin-left: auto;
  font: 11px/1 var(--av-font-mono);
  color: var(--av-muted);
  padding: 3px 7px;
  border-radius: 5px;
  background: var(--av-card-bg);
  border: 1px solid var(--av-border-subtle);
}
.av-workspace {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  display: flex;
}
.av-viewport {
  position: relative;
  flex: 1 1 auto;
  overflow: hidden;
  cursor: grab;
  user-select: none;
  touch-action: none;
  background-image: radial-gradient(var(--av-grid) 1px, transparent 1px);
  background-size: 20px 20px;
}
.av-viewport.av-dragging { cursor: grabbing; }
.av-stage-inner {
  position: absolute;
  top: 0;
  left: 0;
  transform-origin: 0 0;
  will-change: transform;
}
.av-stage-inner svg.av-svg { display: block; overflow: visible; }
.av-svg .av-node { cursor: pointer; transition: opacity 140ms ease; }
.av-svg .av-edge { transition: opacity 140ms ease; }
.av-svg .av-group { transition: opacity 140ms ease; }
.av-svg .av-node:focus-visible .av-node-card { stroke: var(--av-accent); stroke-width: 2.5; }
.av-svg .av-node.av-focus .av-node-card,
.av-svg .av-node.av-route .av-node-card { stroke: var(--av-accent); stroke-width: 2.5; }
.av-svg .av-node.av-search-hit .av-node-card { stroke: var(--av-role-guard); stroke-width: 2.5; }
.av-svg .av-dim { opacity: 0.18; }
.av-svg .av-reach .av-edge-path,
.av-svg .av-route .av-edge-path { stroke: var(--av-accent); stroke-width: 2.4; }
.av-svg .av-edge-flow {
  fill: none;
  stroke: var(--av-accent);
  stroke-width: 2.4;
  stroke-dasharray: 6 12;
  stroke-linecap: round;
  opacity: 0;
  pointer-events: none;
}
.av-svg.av-live .av-edge-flow {
  opacity: 0.85;
  animation: av-flow 1.3s linear infinite;
}
@keyframes av-flow {
  from { stroke-dashoffset: 36; }
  to { stroke-dashoffset: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .av-svg.av-live .av-edge-flow { animation: none; opacity: 0; }
}
.av-route-banner {
  position: absolute;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--av-card-bg);
  border: 1px solid var(--av-accent);
  color: var(--av-fg);
  font-size: 12px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.18);
}
.av-route-banner[hidden] { display: none; }
.av-hud {
  position: absolute;
  left: 12px;
  bottom: 12px;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-radius: 9px;
  background: var(--av-card-bg);
  border: 1px solid var(--av-border-subtle);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.14);
}
.av-hud .av-btn { height: 26px; padding: 0 8px; border-color: transparent; background: transparent; }
.av-hud .av-btn:hover { background: var(--av-surface-alt); }
.av-zoom-pct {
  min-width: 44px;
  text-align: center;
  font: 500 11.5px/1 var(--av-font-mono);
  color: var(--av-muted);
}
.av-radar {
  position: absolute;
  right: 12px;
  bottom: 12px;
  z-index: 20;
  width: 164px;
  height: 108px;
  padding: 6px;
  border-radius: 10px;
  background: var(--av-card-bg);
  border: 1px solid var(--av-border-subtle);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.14);
  cursor: crosshair;
}
.av-radar[hidden] { display: none; }
.av-radar-svg { width: 100%; height: 100%; display: block; }
.av-radar-vp { fill: color-mix(in srgb, var(--av-accent) 16%, transparent); stroke: var(--av-accent); stroke-width: 1.5; }
.av-passport {
  position: absolute;
  top: 10px;
  right: 10px;
  bottom: 10px;
  z-index: 40;
  width: min(350px, calc(100% - 20px));
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  background: var(--av-card-bg);
  border: 1px solid var(--av-border-soft);
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.24);
  overflow: hidden;
}
.av-passport[hidden] { display: none; }
.av-passport-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 14px 10px;
  border-bottom: 1px solid var(--av-border-subtle);
}
.av-passport-badges { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 5px; }
.av-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 5px;
  font: 600 10.5px/1.3 var(--av-font-mono);
  border: 1px solid var(--av-border-subtle);
  background: var(--av-surface-alt);
  color: var(--av-fg);
}
.av-passport-title { margin: 0; font-size: 15px; font-weight: 700; color: var(--av-fg); word-break: break-word; }
.av-passport-sub { margin: 2px 0 0; font-size: 12px; color: var(--av-muted); }
.av-passport-body {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.av-passport-sec-title {
  margin: 0 0 6px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--av-muted);
}
.av-passport-exp { margin: 0; font-size: 13px; line-height: 1.6; color: var(--av-fg); }
.av-chip-row { display: flex; flex-wrap: wrap; gap: 6px; }
.av-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid var(--av-border-subtle);
  background: var(--av-surface);
  color: var(--av-fg);
  font: 500 12px/1.2 var(--av-font-sans);
  cursor: pointer;
  text-decoration: none;
  max-width: 100%;
}
.av-chip:hover { border-color: var(--av-accent); color: var(--av-accent); }
.av-src-chip {
  font-family: var(--av-font-mono);
  font-size: 11.5px;
  word-break: break-all;
}
.av-src-tag {
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 9.5px;
  font-weight: 700;
  background: var(--av-role-primary-bg-strong);
  color: var(--av-role-primary-text);
}
.av-passport-foot {
  padding: 10px 14px;
  border-top: 1px solid var(--av-border-subtle);
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.av-dropdown { position: relative; }
.av-menu {
  position: absolute;
  top: calc(100% + 5px);
  right: 0;
  z-index: 60;
  min-width: 186px;
  padding: 5px;
  border-radius: 9px;
  background: var(--av-card-bg);
  border: 1px solid var(--av-border-soft);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.24);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.av-menu[hidden] { display: none; }
.av-menu-item {
  width: 100%;
  text-align: left;
  padding: 7px 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--av-fg);
  font: 500 12px/1.3 var(--av-font-sans);
  cursor: pointer;
}
.av-menu-item:hover { background: var(--av-surface-alt); color: var(--av-accent); }
.av-cards-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 14px;
  background: var(--av-chrome-bg);
  border-top: 1px solid var(--av-border-subtle);
  flex-shrink: 0;
}
.av-note-card {
  flex: 1 1 220px;
  padding: 8px 11px;
  border-radius: 8px;
  background: var(--av-card-bg);
  border: 1px solid var(--av-border-subtle);
  border-left: 3px solid var(--av-accent);
  font-size: 12px;
}
.av-note-card[data-tone="warning"] { border-left-color: var(--av-role-guard); }
.av-note-card[data-tone="danger"] { border-left-color: var(--av-role-failure); }
.av-note-card[data-tone="success"] { border-left-color: var(--av-role-external); }
.av-note-title { font-weight: 650; margin: 0 0 2px; color: var(--av-fg); }
.av-note-body { margin: 0; color: var(--av-muted); line-height: 1.45; }
.av-toast {
  position: fixed;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  z-index: 999;
  padding: 7px 14px;
  border-radius: 8px;
  background: var(--av-card-bg);
  border: 1px solid var(--av-accent);
  color: var(--av-fg);
  font: 500 12.5px/1.3 var(--av-font-sans);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
}
.av-toast[hidden] { display: none; }
@media (max-width: 720px) {
  .av-viewer[data-av-viewer="embedded"] { height: 420px; min-height: 300px; }
  .av-topbar { padding: 7px 10px; gap: 6px 8px; }
  .av-title-group { flex: 1 1 100%; gap: 7px; }
  .av-title { font-size: 14px; }
  .av-subtitle { font-size: 11.5px; }
  .av-controls { width: 100%; gap: 5px; }
  .av-search-wrap { flex: 1 1 110px; min-width: 96px; }
  .av-search { width: 100%; height: 26px; }
  .av-btn { height: 26px; padding: 0 8px; font-size: 11.5px; }
  .av-lensbar { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; padding: 5px 10px; gap: 5px; }
  .av-lensbar::-webkit-scrollbar { display: none; }
  .av-pill, .av-meta-badge { flex-shrink: 0; }
  .av-hud { left: 8px; bottom: 8px; padding: 3px; gap: 2px; }
  .av-hud .av-btn { height: 24px; padding: 0 6px; }
  .av-zoom-pct { min-width: 38px; font-size: 11px; }
  .av-radar { right: 8px; bottom: 44px; width: 124px; height: 82px; padding: 4px; }
  .av-passport { top: auto; left: 8px; right: 8px; bottom: 8px; width: auto; max-height: min(48vh, calc(100% - 16px)); }
  .av-passport-head { padding: 10px 12px 8px; }
  .av-passport-body { padding: 10px 12px; gap: 10px; }
  .av-passport-foot { padding: 8px 12px; }
  .av-cards-strip { padding: 6px 10px; gap: 6px; }
  .av-note-card { flex: 1 1 100%; }
}`);
}

function collectPresentRoles(scene) {
  const legendMap = new Map();
  for (const item of scene?.legend || scene?.meta?.legend || []) {
    if (item?.role) legendMap.set(normalizeRole(item.role), item.label || ROLE_LABELS[normalizeRole(item.role)]);
  }
  const seen = new Set();
  for (const n of scene?.nodes || []) seen.add(normalizeRole(n.role));
  for (const g of scene?.groups || []) seen.add(normalizeRole(g.role));
  return SEMANTIC_ROLES.filter((r) => seen.has(r)).map((r) => ({
    role: r,
    label: legendMap.get(r) || ROLE_LABELS[r] || r,
  }));
}

function collectPresentChanges(scene) {
  const seen = new Set();
  for (const n of scene?.nodes || []) {
    const c = normalizeChange(n.change);
    if (c !== 'unchanged') seen.add(c);
  }
  for (const e of scene?.edges || []) {
    const c = normalizeChange(e.change);
    if (c !== 'unchanged') seen.add(c);
  }
  for (const g of scene?.groups || []) {
    const c = normalizeChange(g.change);
    if (c !== 'unchanged') seen.add(c);
  }
  return ['added', 'modified', 'removed'].filter((c) => seen.has(c));
}

/**
 * Render an interactive Tier 2 diagram widget (used fullscreen by renderDiagramHtml
 * AND inline by Explainer without any nested iframe).
 */
export function renderViewerWidget(scene, options = {}) {
  const {
    mode = 'fullscreen',
    idPrefix = 'av-d0-',
    widgetId = 'av-viewer-0',
    provenance = null,
  } = options;

  const title = String(scene?.title || '交互图表');
  const subtitle = String(scene?.subtitle || '');
  const meta = scene?.meta || {};
  const parentHref = sanitizeHref(meta.parentHref);
  const prov = provenance || meta.provenance || null;
  const roles = collectPresentRoles(scene);
  const changes = collectPresentChanges(scene);
  const cards = Array.isArray(scene?.cards) ? scene.cards : [];
  const svgMarkup = renderSceneSvg(scene, { idPrefix, standalone: false });

  const provParts = [];
  if (prov?.commit) provParts.push(String(prov.commit).slice(0, 8));
  if (meta.diffBase && meta.diffHead) provParts.push(`${meta.diffBase}..${meta.diffHead}`);
  const provText = provParts.join(' · ');

  const payload = {
    kind: scene?.kind || 'architecture',
    title,
    subtitle,
    filenameBase: slugifyFilename(title),
    width: Number(scene?.width) || 800,
    height: Number(scene?.height) || 500,
    groups: (scene?.groups || []).map((g) => ({
      id: g.id,
      parentId: g.parentId || '',
      role: normalizeRole(g.role),
      change: normalizeChange(g.change),
    })),
    nodes: (scene?.nodes || []).map((n) => ({
      id: n.id,
      label: n.label || n.id,
      sublabel: n.sublabel || '',
      role: normalizeRole(n.role),
      kind: n.kind || '',
      groupId: n.groupId || '',
      change: normalizeChange(n.change),
      x: Number(n.x) || 0,
      y: Number(n.y) || 0,
      width: Number(n.width) || 120,
      height: Number(n.height) || 50,
      explanation: n.explanation || '',
      sources: Array.isArray(n.sources) ? n.sources : [],
      href: sanitizeHref(n.href),
      drilldowns: Array.isArray(n.drilldowns)
        ? n.drilldowns.map((d) => ({ label: d?.label || d?.href || '', href: sanitizeHref(d?.href) })).filter((d) => d.href)
        : [],
      metrics: Array.isArray(n.metrics) ? n.metrics : [],
      fields: Array.isArray(n.fields) ? n.fields : [],
      methods: Array.isArray(n.methods) ? n.methods : [],
      startMs: Number.isFinite(n.startMs) ? n.startMs : null,
      durationMs: Number.isFinite(n.durationMs) ? n.durationMs : null,
      timestamp: n.timestamp || '',
    })),
    edges: (scene?.edges || []).map((e, i) => ({
      id: e.id || `e-${i}`,
      from: e.from || '',
      to: e.to || '',
      label: e.label || '',
      role: e.role ? normalizeRole(e.role) : 'neutral',
      change: normalizeChange(e.change),
    })),
  };

  const rolePillsHtml = roles.map((r) => (
    `<button type="button" class="av-pill" data-av-lens-role="${r.role}" aria-pressed="false">`
    + `<span class="av-dot" style="background:var(--av-role-${r.role})"></span>`
    + `${escapeHtml(r.label)}</button>`
  )).join('');

  const changePillsHtml = changes.map((c) => {
    const sym = c === 'added' ? '+' : c === 'modified' ? '~' : '−';
    return `<button type="button" class="av-pill" data-av-lens-change="${c}" aria-pressed="false">`
      + `<span class="av-dot" style="background:var(--av-diff-${c})"></span>`
      + `${sym} ${escapeHtml(CHANGE_LABELS[c])}</button>`;
  }).join('');

  const cardsHtml = cards.length > 0
    ? `<div class="av-cards-strip">${cards.map((c) => (
      `<div class="av-note-card" data-tone="${escapeHtml(c.tone || 'info')}">`
      + `<p class="av-note-title">${escapeHtml(c.title || '')}</p>`
      + `<p class="av-note-body">${escapeHtml(c.body || '')}</p>`
      + `</div>`
    )).join('')}</div>`
    : '';

  return `<section class="av-viewer" id="${escapeHtml(widgetId)}" data-av-viewer="${mode}" data-av-kind="${escapeHtml(payload.kind)}">
  <header class="av-topbar">
    <div class="av-title-group">
      ${parentHref ? `<a class="av-btn" href="${escapeHtml(parentHref)}" data-av-open-sibling="${escapeHtml(parentHref)}">← 返回</a>` : ''}
      <div class="av-title-stack">
        <h${mode === 'fullscreen' ? '1' : '3'} class="av-title">${escapeHtml(title)}</h${mode === 'fullscreen' ? '1' : '3'}>
        ${subtitle ? `<p class="av-subtitle">${escapeHtml(subtitle)}</p>` : ''}
      </div>
    </div>
    <div class="av-controls">
      <div class="av-search-wrap">
        <input type="search" class="av-search" data-av-search placeholder="搜索节点 (/)" aria-label="搜索节点">
        <span class="av-search-count" data-av-search-count></span>
      </div>
      <button type="button" class="av-btn" data-av-action="toggle-live" aria-pressed="false" title="切换边流动画">静止</button>
      ${mode === 'embedded' ? '<button type="button" class="av-btn" data-av-action="toggle-expand" aria-pressed="false">全屏</button>' : ''}
      <div class="av-dropdown">
        <button type="button" class="av-btn" data-av-action="toggle-export" aria-expanded="false">导出 ▾</button>
        <div class="av-menu" data-av-export-menu hidden>
          <button type="button" class="av-menu-item" data-av-export="svg-current">导出 SVG（当前主题）</button>
          <button type="button" class="av-menu-item" data-av-export="svg-dual">导出 SVG（明暗自适应）</button>
          <button type="button" class="av-menu-item" data-av-export="png-2x">导出 2x PNG</button>
          <button type="button" class="av-menu-item" data-av-export="copy-svg">复制 SVG</button>
          <button type="button" class="av-menu-item" data-av-export="copy-png">复制 2x PNG</button>
        </div>
      </div>
      ${mode === 'fullscreen' ? '<button type="button" class="av-btn av-theme-toggle" data-av-action="toggle-theme" title="切换明暗主题">明/暗</button>' : ''}
    </div>
  </header>
  ${(rolePillsHtml || changePillsHtml || provText) ? `<div class="av-lensbar">
    ${rolePillsHtml}
    ${changePillsHtml}
    ${provText ? `<span class="av-meta-badge" title="源码溯源版本">${escapeHtml(provText)}</span>` : ''}
  </div>` : ''}
  <div class="av-workspace">
    <div class="av-route-banner" data-av-route-banner hidden>
      <span data-av-route-hint></span>
      <button type="button" class="av-btn" data-av-action="cancel-route">取消</button>
    </div>
    <div class="av-viewport" data-av-viewport>
      <div class="av-stage-inner" data-av-stage>${svgMarkup}</div>
    </div>
    <div class="av-hud" role="toolbar" aria-label="缩放控制">
      <button type="button" class="av-btn" data-av-action="zoom-out" title="缩小">−</button>
      <span class="av-zoom-pct" data-av-zoom-pct>100%</span>
      <button type="button" class="av-btn" data-av-action="zoom-in" title="放大">+</button>
      <button type="button" class="av-btn" data-av-action="fit" title="适配画布 (0)">适配</button>
      <button type="button" class="av-btn" data-av-action="toggle-radar" aria-pressed="true" title="缩略雷达">雷达</button>
    </div>
    <div class="av-radar" data-av-radar aria-label="画布缩略雷达">
      <svg class="av-radar-svg" data-av-radar-svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet"></svg>
    </div>
    <aside class="av-passport" data-av-passport hidden aria-label="节点语义详情"></aside>
  </div>
  ${cardsHtml}
  <script type="application/json" class="av-scene-data">${safeJsonScript(payload)}</script>
</section>`;
}

/**
 * Self-contained lightweight client runtime (< 35KB).
 * Shared by standalone Diagram HTML and Explainer HTML (no external deps or CDN).
 */
export function buildViewerClientScript() {
  const darkJson = safeJsonScript(DARK_FALLBACK_TOKENS);
  const lightJson = safeJsonScript(LIGHT_FALLBACK_TOKENS);
  const ppKeysJson = safeJsonScript(PP_TOKEN_KEYS);
  const roleLabelsJson = safeJsonScript(ROLE_LABELS);
  const changeLabelsJson = safeJsonScript(CHANGE_LABELS);

  return compactJs(`(function () {
  'use strict';
  var DARK_TOKENS = ${darkJson};
  var LIGHT_TOKENS = ${lightJson};
  var PP_KEYS = ${ppKeysJson};
  var ROLE_LABELS = ${roleLabelsJson};
  var CHANGE_LABELS = ${changeLabelsJson};
  var ROLES = ['primary', 'storage', 'external', 'guard', 'failure', 'neutral'];
  var TRANSIENT_CLASSES = ['av-dim', 'av-focus', 'av-reach', 'av-route', 'av-search-hit', 'av-hidden', 'av-live', 'av-route-pick', 'av-hover'];
  var instances = [];
  var activeInstance = null;

  function toast(msg) {
    var el = document.getElementById('av-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'av-toast';
      el.className = 'av-toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = String(msg || '');
    el.hidden = false;
    clearTimeout(el.__t);
    el.__t = setTimeout(function () { el.hidden = true; }, 2200);
  }

  function safeHref(raw) {
    if (typeof raw !== 'string') return null;
    var s = raw.trim();
    if (!s || /[\\x00-\\x1f\\x7f]/.test(s) || s.indexOf('//') === 0) return null;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) return /^https?:\\/\\//i.test(s) ? s : null;
    return s;
  }

  function canBridge(cap) {
    var pp = window.PanelPresentation;
    if (!pp || typeof pp.invoke !== 'function') return false;
    if (typeof pp.hasCapability === 'function') return Boolean(pp.hasCapability(cap));
    var theme = typeof pp.getTheme === 'function' ? pp.getTheme() : null;
    return Boolean(theme && Array.isArray(theme.capabilities) && theme.capabilities.indexOf(cap) !== -1);
  }

  function copyTextFallback(text, okMsg) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(function () { toast(okMsg || '已复制'); }).catch(function () { toast('复制失败，请手动复制'); });
    } else {
      toast('当前环境不支持自动复制，请手动复制');
    }
  }

  function openSource(path, line, endLine) {
    if (!path) return;
    var payload = { path: String(path) };
    if (Number.isInteger(line) && line > 0) payload.line = line;
    if (Number.isInteger(endLine) && endLine > 0) payload.endLine = endLine;
    if (canBridge('open-source')) {
      window.PanelPresentation.invoke('open-source', payload);
      return;
    }
    var ref = payload.path + (payload.line ? ':' + payload.line + (payload.endLine && payload.endLine !== payload.line ? '-' + payload.endLine : '') : '');
    copyTextFallback(ref, '已复制源码位置：' + ref);
  }

  function openSibling(rawHref) {
    var href = safeHref(rawHref);
    if (!href) return;
    var hashIdx = href.indexOf('#');
    var base = hashIdx >= 0 ? href.slice(0, hashIdx) : href;
    var frag = hashIdx >= 0 ? href.slice(hashIdx + 1) : '';
    if (base && canBridge('open-sibling')) {
      var payload = { href: base };
      if (frag) payload.fragment = frag;
      window.PanelPresentation.invoke('open-sibling', payload);
      return;
    }
    if (!base && frag) {
      var target = document.getElementById(frag);
      if (target && typeof target.scrollIntoView === 'function') target.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    window.location.href = href;
  }

  function sanitizeTerminalText(raw) {
    var s = String(raw || '').replace(/[\\r\\n\\t]+/g, ' ').replace(/[\\x00-\\x1f\\x7f]/g, '').trim();
    s = s.replace(/^-+/, '').trim();
    return s.slice(0, 2000);
  }

  function prefillTerminal(rawText) {
    var text = sanitizeTerminalText(rawText);
    if (!text) return;
    if (canBridge('prefill-terminal')) {
      window.PanelPresentation.invoke('prefill-terminal', { text: text });
      toast('已请求宿主确认填入终端');
      return;
    }
    copyTextFallback(text, '已复制提示语到剪贴板');
  }

  function dataUrlToBlob(dataUrl, mime) {
    var parts = String(dataUrl).split(',');
    var bin = atob(parts[1] || '');
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  function exportArtifact(opts) {
    var filename = String(opts.filename || 'diagram.svg').replace(/[\\\\/\\x00-\\x1f\\x7f]/g, '_');
    var mime = opts.mime;
    var payload = opts.payload;
    var mode = opts.mode === 'copy' ? 'copy' : 'download';
    if (canBridge('export-artifact')) {
      window.PanelPresentation.invoke('export-artifact', { filename: filename, mime: mime, payload: payload, mode: mode });
      toast(mode === 'copy' ? '已请求复制导出内容' : '已导出 ' + filename);
      return;
    }
    if (mode === 'copy') {
      if (mime === 'image/svg+xml') {
        copyTextFallback(payload, '已复制 SVG');
      } else if (navigator.clipboard && typeof navigator.clipboard.write === 'function' && typeof window.ClipboardItem === 'function') {
        var blob = dataUrlToBlob(payload, mime);
        navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })])
          .then(function () { toast('已复制 2x PNG'); })
          .catch(function () { toast('浏览器剪贴板不支持图片复制，请使用导出 PNG'); });
      } else {
        toast('当前环境不支持直接复制 PNG，请使用导出 PNG');
      }
      return;
    }
    var dlBlob = mime === 'image/png' ? dataUrlToBlob(payload, mime) : new Blob([payload], { type: mime + ';charset=utf-8' });
    var url = URL.createObjectURL(dlBlob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('已下载 ' + filename);
  }

  function normalizeHex(raw, fb) {
    if (typeof raw !== 'string') return fb;
    var v = raw.trim();
    if (/^#[\\da-f]{6}$/i.test(v)) return v.toLowerCase();
    var m3 = /^#([\\da-f])([\\da-f])([\\da-f])$/i.exec(v);
    if (m3) return ('#' + m3[1] + m3[1] + m3[2] + m3[2] + m3[3] + m3[3]).toLowerCase();
    var rgb = /^rgba?\\(\\s*(\\d{1,3})\\s*[, ]\\s*(\\d{1,3})\\s*[, ]\\s*(\\d{1,3})/.exec(v);
    if (rgb) {
      return '#' + [rgb[1], rgb[2], rgb[3]].map(function (n) { return Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0'); }).join('');
    }
    return fb;
  }

  function mixHex(a, wA, b) {
    var w = Math.max(0, Math.min(100, wA)) / 100;
    var ca = [parseInt(a.slice(1, 3), 16), parseInt(a.slice(3, 5), 16), parseInt(a.slice(5, 7), 16)];
    var cb = [parseInt(b.slice(1, 3), 16), parseInt(b.slice(3, 5), 16), parseInt(b.slice(5, 7), 16)];
    return '#' + ca.map(function (c, i) { return Math.round(c * w + cb[i] * (1 - w)).toString(16).padStart(2, '0'); }).join('');
  }

  function bakeVars(tokens) {
    var bg = tokens['--pp-bg'], s = tokens['--pp-surface'], sa = tokens['--pp-surface-alt'], fg = tokens['--pp-fg'];
    var muted = tokens['--pp-muted'], bd = tokens['--pp-border'], acc = tokens['--pp-accent'], afg = tokens['--pp-accent-fg'];
    var ok = tokens['--pp-success'], warn = tokens['--pp-warning'], err = tokens['--pp-danger'], pur = tokens['--pp-purple'];
    var card = mixHex(s, 94, bg), bSub = mixHex(bd, 34, s), bSoft = mixHex(bd, 54, s);
    var v = {
      '--av-bg': bg, '--av-surface': s, '--av-surface-alt': sa, '--av-card-bg': card, '--av-fg': fg,
      '--av-muted': muted, '--av-border': bd, '--av-border-subtle': bSub, '--av-border-soft': bSoft,
      '--av-accent': acc, '--av-accent-fg': afg, '--av-edge': mixHex(muted, 66, bd),
      '--av-grid': mixHex(bd, 22, bg), '--av-zone-bg': mixHex(sa, 62, bg),
      '--av-diff-added': ok, '--av-diff-added-bg': mixHex(ok, 16, card),
      '--av-diff-modified': warn, '--av-diff-modified-bg': mixHex(warn, 16, card),
      '--av-diff-removed': err, '--av-diff-removed-bg': mixHex(err, 16, card),
    };
    var map = { primary: acc, storage: pur, external: ok, guard: warn, failure: err, neutral: muted };
    ROLES.forEach(function (r) {
      var c = map[r];
      v['--av-role-' + r] = c;
      v['--av-role-' + r + '-bg'] = mixHex(c, r === 'neutral' ? 8 : 13, card);
      v['--av-role-' + r + '-bg-strong'] = mixHex(c, r === 'neutral' ? 14 : 21, card);
      v['--av-role-' + r + '-border'] = mixHex(c, r === 'neutral' ? 42 : 56, bSub);
      v['--av-role-' + r + '-text'] = mixHex(c, 84, fg);
      v['--av-role-' + r + '-band'] = mixHex(c, r === 'neutral' ? 5 : 9, s);
    });
    return v;
  }

  function readLiveTokens() {
    var root = document.documentElement;
    var cs = window.getComputedStyle ? getComputedStyle(root) : null;
    var isDark = root.getAttribute('data-av-theme') === 'dark'
      || (window.PanelPresentation && window.PanelPresentation.getTheme && window.PanelPresentation.getTheme() && window.PanelPresentation.getTheme().colorScheme === 'dark')
      || (root.getAttribute('data-av-theme') !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    var fb = isDark ? DARK_TOKENS : LIGHT_TOKENS;
    var ppTheme = window.PanelPresentation && window.PanelPresentation.getTheme ? window.PanelPresentation.getTheme() : null;
    var out = {};
    PP_KEYS.forEach(function (k) {
      var fromBridge = ppTheme && ppTheme.tokens && ppTheme.tokens[k];
      var fromCss = cs ? cs.getPropertyValue(k) : '';
      out[k] = normalizeHex(fromBridge || fromCss, fb[k]);
    });
    return out;
  }

  function formatVars(map) {
    return Object.keys(map).map(function (k) { return '  ' + k + ': ' + map[k] + ';'; }).join('\\n');
  }

  function buildCanonicalSvg(svgEl, mode) {
    var clone = svgEl.cloneNode(true);
    clone.removeAttribute('style');
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    // Remove transient overlays
    clone.querySelectorAll('[data-av-transient="1"], .av-transient-overlay').forEach(function (el) { el.remove(); });
    // Strip transient classes & tabindex from root and descendants
    var all = [clone].concat(Array.prototype.slice.call(clone.querySelectorAll('*')));
    all.forEach(function (el) {
      el.removeAttribute('tabindex');
      var cls = el.getAttribute('class');
      if (cls) {
        var kept = cls.split(/\\s+/).filter(function (c) { return c && TRANSIENT_CLASSES.indexOf(c) === -1; });
        el.setAttribute('class', kept.join(' '));
      }
    });
    clone.querySelectorAll('style[data-av-style="canonical"]').forEach(function (s) { s.remove(); });

    var liveSvgStyleEl = document.getElementById('av-svg-live-style');
    var svgRules = liveSvgStyleEl ? liveSvgStyleEl.textContent : '';
    var varCss;
    var bgHex;
    if (mode === 'dual') {
      var lv = bakeVars(LIGHT_TOKENS);
      var dv = bakeVars(DARK_TOKENS);
      bgHex = lv['--av-bg'];
      varCss = 'svg.av-svg {\\n' + formatVars(lv) + '\\n}\\n@media (prefers-color-scheme: dark) {\\n  svg.av-svg {\\n' + formatVars(dv) + '\\n  }\\n}\\n';
    } else {
      var cv = bakeVars(readLiveTokens());
      bgHex = cv['--av-bg'];
      varCss = 'svg.av-svg {\\n' + formatVars(cv) + '\\n}\\n';
    }

    var styleNode = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    styleNode.setAttribute('data-av-style', 'canonical');
    styleNode.textContent = varCss + svgRules;
    clone.insertBefore(styleNode, clone.firstChild);

    if (!clone.querySelector('.av-canvas-backdrop')) {
      var vb = (clone.getAttribute('viewBox') || '0 0 800 500').trim().split(/[\\s,]+/).map(Number);
      var rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('class', 'av-canvas-backdrop');
      rect.setAttribute('x', String(vb[0] || 0));
      rect.setAttribute('y', String(vb[1] || 0));
      rect.setAttribute('width', String(vb[2] || 800));
      rect.setAttribute('height', String(vb[3] || 500));
      rect.setAttribute('fill', bgHex);
      clone.insertBefore(rect, styleNode.nextSibling);
    }

    var outSvg = new XMLSerializer().serializeToString(clone);
    if (mode === 'inline') {
      var inlineMap = bakeVars(readLiveTokens());
      outSvg = outSvg.replace(/svg\.av-svg\s*\{[^}]*--av-[^}]*\}\s*/g, '')
        .replace(/var\(\s*(--av-[a-z0-9-]+)\s*(?:,\s*([^)]+))?\)/gi, function (m, k, fb) {
          return Object.prototype.hasOwnProperty.call(inlineMap, k) ? inlineMap[k] : (fb ? fb.trim() : m);
        });
    }
    return outSvg;
  }

  function svgToPngDataUrl(svgString, bgHex, cb) {
    var vbMatch = /viewBox="([^"]+)"/.exec(svgString);
    var nums = vbMatch ? vbMatch[1].trim().split(/[\\s,]+/).map(Number) : [0, 0, 800, 500];
    var w = Math.max(100, nums[2] || 800);
    var h = Math.max(100, nums[3] || 500);
    var scale = Math.min(2, 8192 / Math.max(w, h));
    var canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    var ctx = canvas.getContext('2d');
    if (!ctx) { cb(new Error('Canvas unavailable')); return; }
    var blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var img = new Image();
    img.onload = function () {
      ctx.fillStyle = bgHex || '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      try {
        cb(null, canvas.toDataURL('image/png'));
      } catch (err) {
        cb(err);
      }
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      cb(new Error('SVG image load failed'));
    };
    img.src = url;
  }

  function syncHostThemeUi(themeDetail) {
    var pp = window.PanelPresentation;
    var inAnymux = Boolean(pp);
    if (inAnymux) {
      document.documentElement.setAttribute('data-av-host', 'anymux');
      var theme = themeDetail || (typeof pp.getTheme === 'function' ? pp.getTheme() : null);
      if (theme && (theme.colorScheme === 'dark' || theme.colorScheme === 'light')) {
        document.documentElement.setAttribute('data-av-theme', theme.colorScheme);
      }
    }
    document.querySelectorAll('[data-av-action="toggle-theme"]').forEach(function (btn) {
      btn.hidden = inAnymux;
    });
  }

  function toggleStandaloneTheme() {
    var root = document.documentElement;
    var cur = root.getAttribute('data-av-theme');
    if (!cur) {
      cur = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    }
    root.setAttribute('data-av-theme', cur === 'dark' ? 'light' : 'dark');
    instances.forEach(function (inst) { inst.repaintRadar(); });
  }

  function initViewer(rootEl) {
    var dataEl = rootEl.querySelector('script.av-scene-data');
    var svgEl = rootEl.querySelector('svg.av-svg');
    var viewport = rootEl.querySelector('[data-av-viewport]');
    var stage = rootEl.querySelector('[data-av-stage]');
    if (!dataEl || !svgEl || !viewport || !stage) return null;

    var data;
    try { data = JSON.parse(dataEl.textContent || '{}'); } catch (e) { return null; }

    var nodesById = {};
    var outAdj = {};
    var inAdj = {};
    (data.nodes || []).forEach(function (n) {
      nodesById[n.id] = n;
      outAdj[n.id] = [];
      inAdj[n.id] = [];
    });
    (data.edges || []).forEach(function (e) {
      if (e.from && outAdj[e.from]) outAdj[e.from].push(e);
      if (e.to && inAdj[e.to]) inAdj[e.to].push(e);
    });

    var vbParts = (svgEl.getAttribute('viewBox') || ('0 0 ' + (data.width || 800) + ' ' + (data.height || 500))).trim().split(/[\\s,]+/).map(Number);
    var sceneW = vbParts[2] || data.width || 800;
    var sceneH = vbParts[3] || data.height || 500;
    var isEmbedded = rootEl.getAttribute('data-av-viewer') === 'embedded';

    var state = {
      tx: 0, ty: 0, scale: 1,
      userTransformed: false,
      radarToggled: false,
      selectedId: null,
      reachMode: null,
      routeFrom: null,
      routePicking: false,
      routeNodes: null,
      routeEdges: null,
      activeRole: null,
      activeChange: null,
      searchQuery: '',
      searchHits: [],
      searchIdx: -1,
      live: false,
    };

    var zoomPctEl = rootEl.querySelector('[data-av-zoom-pct]');
    var searchInput = rootEl.querySelector('[data-av-search]');
    var searchCountEl = rootEl.querySelector('[data-av-search-count]');
    var passportEl = rootEl.querySelector('[data-av-passport]');
    var routeBanner = rootEl.querySelector('[data-av-route-banner]');
    var routeHint = rootEl.querySelector('[data-av-route-hint]');
    var exportMenu = rootEl.querySelector('[data-av-export-menu]');
    var exportBtn = rootEl.querySelector('[data-av-action="toggle-export"]');
    var liveBtn = rootEl.querySelector('[data-av-action="toggle-live"]');
    var radarEl = rootEl.querySelector('[data-av-radar]');
    var radarSvg = rootEl.querySelector('[data-av-radar-svg]');
    var radarBtn = rootEl.querySelector('[data-av-action="toggle-radar"]');

    function applyTransform() {
      stage.style.transform = 'translate(' + Math.round(state.tx) + 'px,' + Math.round(state.ty) + 'px) scale(' + state.scale.toFixed(4) + ')';
      if (zoomPctEl) zoomPctEl.textContent = Math.round(state.scale * 100) + '%';
      updateRadarViewport();
    }

    function vpDims() {
      return { w: viewport.clientWidth || 800, h: viewport.clientHeight || 500 };
    }

    function fitToView() {
      var d = vpDims();
      var pad = 28;
      var s = Math.min((d.w - pad * 2) / Math.max(1, sceneW), (d.h - pad * 2) / Math.max(1, sceneH));
      var fitScale = Math.max(0.04, Math.min(1.25, s));
      state.minScale = Math.min(0.2, fitScale * 0.8);
      state.scale = fitScale;
      state.tx = (d.w - sceneW * state.scale) / 2;
      state.ty = (d.h - sceneH * state.scale) / 2;
      state.userTransformed = false;
      applyTransform();
    }

    function zoomAt(factor, cx, cy) {
      var d = vpDims();
      var px = typeof cx === 'number' ? cx : d.w / 2;
      var py = typeof cy === 'number' ? cy : d.h / 2;
      var minS = state.minScale || 0.04;
      var next = Math.max(minS, Math.min(4.0, state.scale * factor));
      var ratio = next / state.scale;
      state.tx = px - (px - state.tx) * ratio;
      state.ty = py - (py - state.ty) * ratio;
      state.scale = next;
      state.userTransformed = true;
      applyTransform();
    }

    function centerOnNode(node) {
      if (!node) return;
      var d = vpDims();
      var ncx = node.x + node.width / 2;
      var ncy = node.y + node.height / 2;
      state.tx = d.w / 2 - ncx * state.scale;
      state.ty = d.h / 2 - ncy * state.scale;
      state.userTransformed = true;
      applyTransform();
    }

    // Mini-Radar
    var radarVpRect = null;
    function repaintRadar() {
      if (!radarSvg) return;
      radarSvg.setAttribute('viewBox', '0 0 ' + sceneW + ' ' + sceneH);
      while (radarSvg.firstChild) radarSvg.removeChild(radarSvg.firstChild);
      var vars = bakeVars(readLiveTokens());
      (data.nodes || []).forEach(function (n) {
        var r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        r.setAttribute('x', String(n.x));
        r.setAttribute('y', String(n.y));
        r.setAttribute('width', String(Math.max(8, n.width)));
        r.setAttribute('height', String(Math.max(6, n.height)));
        r.setAttribute('rx', '4');
        r.setAttribute('fill', vars['--av-role-' + n.role] || vars['--av-accent']);
        r.setAttribute('fill-opacity', '0.68');
        radarSvg.appendChild(r);
      });
      radarVpRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      radarVpRect.setAttribute('class', 'av-radar-vp');
      radarSvg.appendChild(radarVpRect);
      updateRadarViewport();
    }

    function updateRadarViewport() {
      if (!radarVpRect) return;
      var d = vpDims();
      var x = -state.tx / state.scale;
      var y = -state.ty / state.scale;
      var w = d.w / state.scale;
      var h = d.h / state.scale;
      radarVpRect.setAttribute('x', String(Math.max(-sceneW * 0.2, x)));
      radarVpRect.setAttribute('y', String(Math.max(-sceneH * 0.2, y)));
      radarVpRect.setAttribute('width', String(Math.min(sceneW * 1.4, w)));
      radarVpRect.setAttribute('height', String(Math.min(sceneH * 1.4, h)));
    }

    if (radarEl && radarSvg) {
      var panFromRadar = function (ev) {
        var rect = radarSvg.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        var rx = (ev.clientX - rect.left) / rect.width * sceneW;
        var ry = (ev.clientY - rect.top) / rect.height * sceneH;
        var d = vpDims();
        state.tx = d.w / 2 - rx * state.scale;
        state.ty = d.h / 2 - ry * state.scale;
        state.userTransformed = true;
        applyTransform();
      };
      var radarDragging = false;
      radarEl.addEventListener('pointerdown', function (ev) {
        radarDragging = true;
        panFromRadar(ev);
      });
      window.addEventListener('pointermove', function (ev) { if (radarDragging) panFromRadar(ev); });
      window.addEventListener('pointerup', function () { radarDragging = false; });
    }

    // Graph traversal helpers (Reach & 2-node Route)
    function computeReach(startId, dir) {
      var visitedNodes = {};
      var visitedEdges = {};
      visitedNodes[startId] = true;
      function bfs(adj, nextField) {
        var q = [startId];
        var seen = {};
        seen[startId] = true;
        while (q.length) {
          var cur = q.shift();
          (adj[cur] || []).forEach(function (edge) {
            visitedEdges[edge.id] = true;
            var nxt = edge[nextField];
            if (nxt && !seen[nxt]) {
              seen[nxt] = true;
              visitedNodes[nxt] = true;
              q.push(nxt);
            }
          });
        }
      }
      if (dir === 'up' || dir === 'both') bfs(inAdj, 'from');
      if (dir === 'down' || dir === 'both') bfs(outAdj, 'to');
      return { nodes: visitedNodes, edges: visitedEdges };
    }

    function computeShortestRoute(fromId, toId) {
      if (!fromId || !toId) return null;
      if (fromId === toId) return { nodeOrder: [fromId], edgeIds: {} };
      var prevNode = {};
      var prevEdge = {};
      var visited = {};
      visited[fromId] = true;
      var q = [fromId];
      while (q.length) {
        var cur = q.shift();
        var outs = outAdj[cur] || [];
        for (var i = 0; i < outs.length; i++) {
          var e = outs[i];
          if (!e.to || visited[e.to]) continue;
          visited[e.to] = true;
          prevNode[e.to] = cur;
          prevEdge[e.to] = e.id;
          if (e.to === toId) {
            var order = [];
            var edgeSet = {};
            var step = toId;
            while (step) {
              order.unshift(step);
              if (prevEdge[step]) edgeSet[prevEdge[step]] = true;
              step = prevNode[step];
            }
            return { nodeOrder: order, edgeIds: edgeSet };
          }
          q.push(e.to);
        }
      }
      return null;
    }

    function applyHighlights() {
      var nodeEls = svgEl.querySelectorAll('.av-node');
      var edgeEls = svgEl.querySelectorAll('.av-edge');
      var groupEls = svgEl.querySelectorAll('.av-group');
      var clearAll = function () {
        nodeEls.forEach(function (el) { el.classList.remove('av-dim', 'av-focus', 'av-reach', 'av-route', 'av-search-hit'); });
        edgeEls.forEach(function (el) { el.classList.remove('av-dim', 'av-reach', 'av-route'); });
        groupEls.forEach(function (el) { el.classList.remove('av-dim'); });
      };
      clearAll();

      var activeNodes = null;
      var activeEdges = null;
      var activeGroups = null;
      var highlightClass = 'av-reach';

      if (state.routeNodes && state.routeNodes.length > 0) {
        activeNodes = {};
        state.routeNodes.forEach(function (id) { activeNodes[id] = true; });
        activeEdges = state.routeEdges || {};
        highlightClass = 'av-route';
      } else if (state.selectedId && state.reachMode) {
        var reach = computeReach(state.selectedId, state.reachMode);
        activeNodes = reach.nodes;
        activeEdges = reach.edges;
      } else if (state.searchQuery && state.searchHits.length > 0) {
        activeNodes = {};
        state.searchHits.forEach(function (id) { activeNodes[id] = true; });
        highlightClass = 'av-search-hit';
      } else if (state.activeRole || state.activeChange) {
        activeNodes = {};
        activeEdges = {};
        var matchedGroups = {};
        var visibleGroups = {};
        var allGroups = data.groups || [];
        var groupById = {};
        allGroups.forEach(function (g) {
          groupById[g.id] = g;
          var okRole = !state.activeRole || g.role === state.activeRole;
          var okChg = !state.activeChange || g.change === state.activeChange;
          if (okRole && okChg) {
            matchedGroups[g.id] = true;
            visibleGroups[g.id] = true;
          }
        });
        // Cascade directly matched parent groups to nested child groups
        var changed = true;
        while (changed) {
          changed = false;
          allGroups.forEach(function (g) {
            if (!matchedGroups[g.id] && g.parentId && matchedGroups[g.parentId]) {
              matchedGroups[g.id] = true;
              visibleGroups[g.id] = true;
              changed = true;
            }
          });
        }
        // Keep matchedGroups immutable while evaluating nodes (order-independent!),
        // and separately record ancestor containers of matched nodes in visibleGroups.
        (data.nodes || []).forEach(function (n) {
          var okRole = !state.activeRole || n.role === state.activeRole;
          var okChg = !state.activeChange || n.change === state.activeChange;
          if ((okRole && okChg) || (n.groupId && matchedGroups[n.groupId])) {
            activeNodes[n.id] = true;
            var gid = n.groupId;
            var guardDepth = 0;
            while (gid && guardDepth < 32) {
              visibleGroups[gid] = true;
              gid = groupById[gid] ? groupById[gid].parentId : '';
              guardDepth += 1;
            }
          }
        });
        activeGroups = visibleGroups;
        (data.edges || []).forEach(function (e) {
          var okChg = !state.activeChange || e.change === state.activeChange;
          if ((state.activeChange && e.change === state.activeChange) || (activeNodes[e.from] && activeNodes[e.to] && okChg)) {
            activeEdges[e.id] = true;
          }
        });
      }

      if (activeNodes) {
        nodeEls.forEach(function (el) {
          var id = el.getAttribute('data-node-id');
          if (activeNodes[id]) el.classList.add(highlightClass);
          else el.classList.add('av-dim');
        });
        edgeEls.forEach(function (el) {
          var id = el.getAttribute('data-edge-id');
          if (activeEdges && activeEdges[id]) el.classList.add(highlightClass);
          else el.classList.add('av-dim');
        });
        if (activeGroups) {
          groupEls.forEach(function (el) {
            var gid = el.getAttribute('data-group-id');
            if (!activeGroups[gid]) el.classList.add('av-dim');
          });
        }
      }

      if (state.selectedId) {
        nodeEls.forEach(function (el) {
          if (el.getAttribute('data-node-id') === state.selectedId) {
            el.classList.remove('av-dim');
            el.classList.add('av-focus');
          }
        });
      }
    }

    // Build Semantic Passport Drawer safely via DOM APIs (zero untrusted innerHTML)
    function renderPassport() {
      if (!passportEl) return;
      if (!state.selectedId || !nodesById[state.selectedId]) {
        passportEl.hidden = true;
        return;
      }
      var node = nodesById[state.selectedId];
      while (passportEl.firstChild) passportEl.removeChild(passportEl.firstChild);

      var head = document.createElement('div');
      head.className = 'av-passport-head';
      var headLeft = document.createElement('div');
      var badges = document.createElement('div');
      badges.className = 'av-passport-badges';

      var roleBadge = document.createElement('span');
      roleBadge.className = 'av-badge';
      roleBadge.style.borderColor = 'var(--av-role-' + node.role + '-border)';
      roleBadge.style.background = 'var(--av-role-' + node.role + '-bg-strong)';
      roleBadge.style.color = 'var(--av-role-' + node.role + '-text)';
      roleBadge.textContent = ROLE_LABELS[node.role] || node.role;
      badges.appendChild(roleBadge);

      if (node.change && node.change !== 'unchanged') {
        var chgBadge = document.createElement('span');
        chgBadge.className = 'av-badge';
        chgBadge.style.borderColor = 'var(--av-diff-' + node.change + ')';
        chgBadge.style.color = 'var(--av-diff-' + node.change + ')';
        chgBadge.textContent = CHANGE_LABELS[node.change] || node.change;
        badges.appendChild(chgBadge);
      }
      if (node.timestamp) {
        var tsBadge = document.createElement('span');
        tsBadge.className = 'av-badge';
        tsBadge.textContent = node.timestamp;
        badges.appendChild(tsBadge);
      }
      if (typeof node.durationMs === 'number') {
        var durBadge = document.createElement('span');
        durBadge.className = 'av-badge';
        durBadge.textContent = node.durationMs >= 1000 ? (node.durationMs / 1000).toFixed(2) + 's' : node.durationMs + 'ms';
        badges.appendChild(durBadge);
      }
      headLeft.appendChild(badges);

      var titleEl = document.createElement('h4');
      titleEl.className = 'av-passport-title';
      titleEl.textContent = node.label;
      headLeft.appendChild(titleEl);
      if (node.sublabel) {
        var subEl = document.createElement('p');
        subEl.className = 'av-passport-sub';
        subEl.textContent = node.sublabel;
        headLeft.appendChild(subEl);
      }
      head.appendChild(headLeft);

      var closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'av-btn';
      closeBtn.textContent = '×';
      closeBtn.setAttribute('aria-label', '关闭详情');
      closeBtn.addEventListener('click', closePassport);
      head.appendChild(closeBtn);
      passportEl.appendChild(head);

      var body = document.createElement('div');
      body.className = 'av-passport-body';

      function addSection(title) {
        var sec = document.createElement('div');
        var h = document.createElement('h5');
        h.className = 'av-passport-sec-title';
        h.textContent = title;
        sec.appendChild(h);
        body.appendChild(sec);
        return sec;
      }

      if (node.explanation) {
        var expSec = addSection('职责与说明');
        var p = document.createElement('p');
        p.className = 'av-passport-exp';
        p.textContent = node.explanation;
        expSec.appendChild(p);
      }

      // Reach & Route controls
      var traceSec = addSection('链路分析');
      var traceRow = document.createElement('div');
      traceRow.className = 'av-chip-row';
      [
        { key: 'up', label: '上游闭包' },
        { key: 'down', label: '下游闭包' },
        { key: 'both', label: '全链路' },
      ].forEach(function (item) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'av-btn' + (state.reachMode === item.key ? ' av-active' : '');
        b.textContent = item.label;
        b.addEventListener('click', function () {
          state.routeNodes = null;
          state.routeEdges = null;
          state.routePicking = false;
          if (routeBanner) routeBanner.hidden = true;
          state.reachMode = state.reachMode === item.key ? null : item.key;
          applyHighlights();
          renderPassport();
        });
        traceRow.appendChild(b);
      });
      var routeBtn = document.createElement('button');
      routeBtn.type = 'button';
      routeBtn.className = 'av-btn' + (state.routePicking || state.routeNodes ? ' av-active' : '');
      routeBtn.textContent = state.routePicking ? '等待选择终点…' : '追踪路径';
      routeBtn.addEventListener('click', function () {
        state.reachMode = null;
        state.routeFrom = node.id;
        state.routePicking = true;
        state.routeNodes = null;
        state.routeEdges = null;
        if (routeBanner && routeHint) {
          routeHint.textContent = '请点击另一个节点，追踪从「' + node.label + '」出发的有向路径';
          routeBanner.hidden = false;
        }
        applyHighlights();
        renderPassport();
      });
      traceRow.appendChild(routeBtn);
      traceSec.appendChild(traceRow);

      if (state.routeNodes && state.routeNodes.length > 0) {
        var routeList = document.createElement('div');
        routeList.className = 'av-chip-row';
        routeList.style.marginTop = '8px';
        state.routeNodes.forEach(function (nid, i) {
          var chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'av-chip';
          chip.textContent = (i > 0 ? '→ ' : '') + (nodesById[nid] ? nodesById[nid].label : nid);
          chip.addEventListener('click', function () { selectNode(nid, true); });
          routeList.appendChild(chip);
        });
        traceSec.appendChild(routeList);
      }

      // Upstream & downstream direct neighbor chips
      var ups = (inAdj[node.id] || []).map(function (e) { return e.from; }).filter(function (id, i, a) { return id && nodesById[id] && a.indexOf(id) === i; });
      var downs = (outAdj[node.id] || []).map(function (e) { return e.to; }).filter(function (id, i, a) { return id && nodesById[id] && a.indexOf(id) === i; });
      if (ups.length > 0) {
        var upSec = addSection('直接上游 (' + ups.length + ')');
        var upRow = document.createElement('div');
        upRow.className = 'av-chip-row';
        ups.forEach(function (uid) {
          var c = document.createElement('button');
          c.type = 'button';
          c.className = 'av-chip';
          c.textContent = '← ' + nodesById[uid].label;
          c.addEventListener('click', function () { selectNode(uid, true); });
          upRow.appendChild(c);
        });
        upSec.appendChild(upRow);
      }
      if (downs.length > 0) {
        var dnSec = addSection('直接下游 (' + downs.length + ')');
        var dnRow = document.createElement('div');
        dnRow.className = 'av-chip-row';
        downs.forEach(function (did) {
          var c = document.createElement('button');
          c.type = 'button';
          c.className = 'av-chip';
          c.textContent = '→ ' + nodesById[did].label;
          c.addEventListener('click', function () { selectNode(did, true); });
          dnRow.appendChild(c);
        });
        dnSec.appendChild(dnRow);
      }

      // Fields / metrics summary
      if (node.fields && node.fields.length > 0) {
        var fSec = addSection('字段 (' + node.fields.length + ')');
        var fRow = document.createElement('div');
        fRow.className = 'av-chip-row';
        node.fields.slice(0, 10).forEach(function (f) {
          var span = document.createElement('span');
          span.className = 'av-badge';
          span.textContent = (f.key ? f.key + ' ' : '') + (f.name || '') + (f.type ? ': ' + f.type : '');
          fRow.appendChild(span);
        });
        fSec.appendChild(fRow);
      }

      // Verified SRC citations
      if (node.sources && node.sources.length > 0) {
        var srcSec = addSection('源码证据 (SRC)');
        var srcRow = document.createElement('div');
        srcRow.className = 'av-chip-row';
        node.sources.forEach(function (src) {
          if (!src || !src.file) return;
          var line = Array.isArray(src.lines) ? Number(src.lines[0]) : undefined;
          var endLine = Array.isArray(src.lines) && src.lines.length > 1 ? Number(src.lines[1]) : undefined;
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'av-chip av-src-chip';
          var tag = document.createElement('span');
          tag.className = 'av-src-tag';
          tag.textContent = 'SRC';
          btn.appendChild(tag);
          var txt = src.file + (line ? ':' + line + (endLine && endLine !== line ? '-' + endLine : '') : '') + (src.symbol ? ' #' + src.symbol : '');
          btn.appendChild(document.createTextNode(txt));
          btn.addEventListener('click', function () { openSource(src.file, line, endLine); });
          srcRow.appendChild(btn);
        });
        srcSec.appendChild(srcRow);
      }

      // Drilldowns
      var drills = (node.drilldowns || []).slice();
      if (node.href && !drills.some(function (d) { return d.href === node.href; })) {
        drills.unshift({ label: '查看下钻视图', href: node.href });
      }
      if (drills.length > 0) {
        var dSec = addSection('下钻关联');
        var dRow = document.createElement('div');
        dRow.className = 'av-chip-row';
        drills.forEach(function (d) {
          var a = document.createElement('a');
          a.className = 'av-chip';
          a.href = d.href;
          a.textContent = '↗ ' + (d.label || d.href);
          a.addEventListener('click', function (ev) {
            ev.preventDefault();
            openSibling(d.href);
          });
          dRow.appendChild(a);
        });
        dSec.appendChild(dRow);
      }

      passportEl.appendChild(body);

      // Footer with 发给终端
      var foot = document.createElement('div');
      foot.className = 'av-passport-foot';
      var sendBtn = document.createElement('button');
      sendBtn.type = 'button';
      sendBtn.className = 'av-btn';
      sendBtn.textContent = '发给终端';
      sendBtn.addEventListener('click', function () {
        var msg;
        if (state.routeNodes && state.routeNodes.length > 1) {
          var chain = state.routeNodes.map(function (id) { return nodesById[id] ? nodesById[id].label : id; }).join(' -> ');
          msg = '关于图表「' + data.title + '」中的路径 ' + chain + '：';
        } else {
          var firstSrc = node.sources && node.sources[0];
          var loc = firstSrc && firstSrc.file ? '（' + firstSrc.file + (firstSrc.lines && firstSrc.lines[0] ? ':' + firstSrc.lines[0] : '') + '）' : '';
          msg = '关于图表「' + data.title + '」中的节点「' + node.label + '」' + loc + '：';
        }
        prefillTerminal(msg);
      });
      foot.appendChild(sendBtn);
      passportEl.appendChild(foot);

      passportEl.hidden = false;
    }

    function selectNode(nodeId, panTo) {
      if (!nodesById[nodeId]) return;
      activeInstance = api;
      if (state.routePicking && state.routeFrom) {
        state.routePicking = false;
        if (routeBanner) routeBanner.hidden = true;
        var found = computeShortestRoute(state.routeFrom, nodeId);
        if (found) {
          state.routeNodes = found.nodeOrder;
          state.routeEdges = found.edgeIds;
          state.selectedId = nodeId;
          toast('找到 ' + (found.nodeOrder.length - 1) + ' 跳有向路径');
        } else {
          state.routeNodes = null;
          state.routeEdges = null;
          toast('未找到从「' + (nodesById[state.routeFrom] ? nodesById[state.routeFrom].label : state.routeFrom) + '」到「' + nodesById[nodeId].label + '」的有向路径');
        }
        applyHighlights();
        renderPassport();
        return;
      }
      state.selectedId = nodeId;
      state.reachMode = null;
      state.routeNodes = null;
      state.routeEdges = null;
      if (panTo) centerOnNode(nodesById[nodeId]);
      applyHighlights();
      renderPassport();
    }

    function closePassport() {
      state.selectedId = null;
      state.reachMode = null;
      state.routePicking = false;
      state.routeFrom = null;
      state.routeNodes = null;
      state.routeEdges = null;
      if (routeBanner) routeBanner.hidden = true;
      if (passportEl) passportEl.hidden = true;
      applyHighlights();
    }

    // Node click & keyboard activation
    svgEl.addEventListener('click', function (ev) {
      var nodeEl = ev.target && ev.target.closest ? ev.target.closest('.av-node') : null;
      if (nodeEl) {
        ev.stopPropagation();
        selectNode(nodeEl.getAttribute('data-node-id'), false);
      }
    });
    svgEl.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      var nodeEl = ev.target && ev.target.closest ? ev.target.closest('.av-node') : null;
      if (nodeEl) {
        ev.preventDefault();
        selectNode(nodeEl.getAttribute('data-node-id'), false);
      }
    });

    // Pointer pan + outside-click close (only when pointerdown also started on blank canvas!)
    var dragging = false;
    var dragMoved = false;
    var pointerStartedOnBlank = false;
    var startX = 0, startY = 0, origTx = 0, origTy = 0;
    viewport.addEventListener('pointerdown', function (ev) {
      activeInstance = api;
      if (ev.button !== 0) { pointerStartedOnBlank = false; return; }
      if (ev.target && ev.target.closest && ev.target.closest('.av-node')) {
        pointerStartedOnBlank = false;
        return;
      }
      pointerStartedOnBlank = true;
      dragging = true;
      dragMoved = false;
      startX = ev.clientX;
      startY = ev.clientY;
      origTx = state.tx;
      origTy = state.ty;
      viewport.classList.add('av-dragging');
      if (viewport.setPointerCapture) { try { viewport.setPointerCapture(ev.pointerId); } catch (e) {} }
    });
    viewport.addEventListener('pointermove', function (ev) {
      if (!dragging) return;
      var dx = ev.clientX - startX;
      var dy = ev.clientY - startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        dragMoved = true;
        state.userTransformed = true;
      }
      state.tx = origTx + dx;
      state.ty = origTy + dy;
      applyTransform();
    });
    function endDrag() {
      if (!dragging) return;
      dragging = false;
      viewport.classList.remove('av-dragging');
    }
    viewport.addEventListener('pointerup', function () {
      var shouldClose = pointerStartedOnBlank && !dragMoved;
      pointerStartedOnBlank = false;
      endDrag();
      if (shouldClose && state.selectedId) closePassport();
    });
    viewport.addEventListener('pointercancel', function () {
      pointerStartedOnBlank = false;
      endDrag();
    });

    // Wheel zoom
    viewport.addEventListener('wheel', function (ev) {
      if (isEmbedded && !rootEl.classList.contains('av-expanded') && !ev.ctrlKey && !ev.metaKey && !ev.altKey) return;
      ev.preventDefault();
      var rect = viewport.getBoundingClientRect();
      var factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
      zoomAt(factor, ev.clientX - rect.left, ev.clientY - rect.top);
    }, { passive: false });

    // Search
    if (searchInput) {
      searchInput.addEventListener('input', function () {
        var q = searchInput.value.trim().toLowerCase();
        state.searchQuery = q;
        state.searchHits = [];
        state.searchIdx = -1;
        if (q) {
          (data.nodes || []).forEach(function (n) {
            var hay = [n.id, n.label, n.sublabel, n.explanation]
              .concat((n.fields || []).map(function (f) { return f.name || ''; }))
              .concat((n.sources || []).map(function (s) { return s.file || ''; }))
              .join(' ').toLowerCase();
            if (hay.indexOf(q) !== -1) state.searchHits.push(n.id);
          });
          if (state.searchHits.length > 0) {
            state.searchIdx = 0;
            centerOnNode(nodesById[state.searchHits[0]]);
          }
        }
        if (searchCountEl) searchCountEl.textContent = q ? (state.searchHits.length ? (state.searchIdx + 1) + '/' + state.searchHits.length : '0/0') : '';
        applyHighlights();
      });
      searchInput.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' && state.searchHits.length > 0) {
          ev.preventDefault();
          state.searchIdx = (state.searchIdx + 1) % state.searchHits.length;
          if (searchCountEl) searchCountEl.textContent = (state.searchIdx + 1) + '/' + state.searchHits.length;
          centerOnNode(nodesById[state.searchHits[state.searchIdx]]);
        } else if (ev.key === 'Escape') {
          searchInput.value = '';
          searchInput.dispatchEvent(new Event('input'));
          searchInput.blur();
        }
      });
    }

    // Semantic lens pills
    rootEl.querySelectorAll('[data-av-lens-role]').forEach(function (pill) {
      pill.addEventListener('click', function () {
        var role = pill.getAttribute('data-av-lens-role');
        state.activeRole = state.activeRole === role ? null : role;
        rootEl.querySelectorAll('[data-av-lens-role]').forEach(function (p) {
          p.setAttribute('aria-pressed', String(p.getAttribute('data-av-lens-role') === state.activeRole));
        });
        applyHighlights();
      });
    });
    rootEl.querySelectorAll('[data-av-lens-change]').forEach(function (pill) {
      pill.addEventListener('click', function () {
        var chg = pill.getAttribute('data-av-lens-change');
        state.activeChange = state.activeChange === chg ? null : chg;
        rootEl.querySelectorAll('[data-av-lens-change]').forEach(function (p) {
          p.setAttribute('aria-pressed', String(p.getAttribute('data-av-lens-change') === state.activeChange));
        });
        applyHighlights();
      });
    });

    // Toolbar actions
    rootEl.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-av-action]') : null;
      if (!btn) return;
      var action = btn.getAttribute('data-av-action');
      if (action === 'zoom-in') zoomAt(1.2);
      else if (action === 'zoom-out') zoomAt(1 / 1.2);
      else if (action === 'fit') fitToView();
      else if (action === 'toggle-radar' && radarEl) {
        state.radarToggled = true;
        radarEl.hidden = !radarEl.hidden;
        if (radarBtn) radarBtn.setAttribute('aria-pressed', String(!radarEl.hidden));
      } else if (action === 'toggle-live') {
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          toast('系统已开启减少动态效果，保持静止模式');
          return;
        }
        state.live = !state.live;
        svgEl.classList.toggle('av-live', state.live);
        if (liveBtn) {
          liveBtn.setAttribute('aria-pressed', String(state.live));
          liveBtn.textContent = state.live ? '流动' : '静止';
        }
      } else if (action === 'toggle-expand') {
        var exp = rootEl.classList.toggle('av-expanded');
        btn.setAttribute('aria-pressed', String(exp));
        btn.textContent = exp ? '退出全屏' : '全屏';
        setTimeout(fitToView, 20);
      } else if (action === 'toggle-export' && exportMenu) {
        exportMenu.hidden = !exportMenu.hidden;
        if (exportBtn) exportBtn.setAttribute('aria-expanded', String(!exportMenu.hidden));
      } else if (action === 'cancel-route') {
        state.routePicking = false;
        if (routeBanner) routeBanner.hidden = true;
        renderPassport();
      } else if (action === 'toggle-theme') {
        toggleStandaloneTheme();
      }
    });

    // Export menu actions
    if (exportMenu) {
      exportMenu.addEventListener('click', function (ev) {
        var item = ev.target && ev.target.closest ? ev.target.closest('[data-av-export]') : null;
        if (!item) return;
        exportMenu.hidden = true;
        if (exportBtn) exportBtn.setAttribute('aria-expanded', 'false');
        var kind = item.getAttribute('data-av-export');
        var base = data.filenameBase || 'anymux-diagram';
        if (kind === 'svg-current' || kind === 'svg-dual' || kind === 'copy-svg') {
          var svgStr = buildCanonicalSvg(svgEl, kind === 'svg-dual' ? 'dual' : 'current');
          exportArtifact({
            filename: base + (kind === 'svg-dual' ? '-auto' : '') + '.svg',
            mime: 'image/svg+xml',
            payload: svgStr,
            mode: kind === 'copy-svg' ? 'copy' : 'download',
          });
        } else if (kind === 'png-2x' || kind === 'copy-png') {
          var currentSvg = buildCanonicalSvg(svgEl, 'inline');
          var bg = bakeVars(readLiveTokens())['--av-bg'];
          svgToPngDataUrl(currentSvg, bg, function (err, dataUrl) {
            if (err || !dataUrl) { toast('PNG 渲染失败'); return; }
            exportArtifact({
              filename: base + '-2x.png',
              mime: 'image/png',
              payload: dataUrl,
              mode: kind === 'copy-png' ? 'copy' : 'download',
            });
          });
        }
      });
    }

    function syncResponsive() {
      var isNarrow = (viewport.clientWidth || window.innerWidth || 800) <= 640;
      if (!state.radarToggled && radarEl) {
        radarEl.hidden = isNarrow;
        if (radarBtn) radarBtn.setAttribute('aria-pressed', String(!isNarrow));
      }
      if (!state.userTransformed) fitToView();
      else updateRadarViewport();
    }

    var api = {
      rootEl: rootEl,
      svgEl: svgEl,
      state: state,
      fitToView: fitToView,
      selectNode: selectNode,
      closePassport: closePassport,
      repaintRadar: repaintRadar,
      syncResponsive: syncResponsive,
      focusSearch: function () { if (searchInput) searchInput.focus(); },
      exportCanonicalSvg: function (mode) { return buildCanonicalSvg(svgEl, mode || 'current'); },
    };

    repaintRadar();
    syncResponsive();
    return api;
  }

  // Delegated global handlers for Explainer & shared Bridge v2 controls
  document.addEventListener('click', function (ev) {
    var srcBtn = ev.target && ev.target.closest ? ev.target.closest('[data-av-open-source]') : null;
    if (srcBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      var p = srcBtn.getAttribute('data-av-open-source');
      var l = Number(srcBtn.getAttribute('data-av-line'));
      var el = Number(srcBtn.getAttribute('data-av-end-line'));
      openSource(p, Number.isInteger(l) && l > 0 ? l : undefined, Number.isInteger(el) && el > 0 ? el : undefined);
      return;
    }
    var sibBtn = ev.target && ev.target.closest ? ev.target.closest('[data-av-open-sibling]') : null;
    if (sibBtn) {
      ev.preventDefault();
      openSibling(sibBtn.getAttribute('data-av-open-sibling') || sibBtn.getAttribute('href'));
      return;
    }
    var termBtn = ev.target && ev.target.closest ? ev.target.closest('[data-av-prefill-terminal]') : null;
    if (termBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      prefillTerminal(termBtn.getAttribute('data-av-prefill-terminal'));
      return;
    }
    var copyBtn = ev.target && ev.target.closest ? ev.target.closest('[data-av-copy-text]') : null;
    if (copyBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      copyTextFallback(copyBtn.getAttribute('data-av-copy-text') || '', '已复制到剪贴板');
      return;
    }
    var themeBtn = ev.target && ev.target.closest ? ev.target.closest('[data-av-action="toggle-theme"]') : null;
    if (themeBtn && !themeBtn.closest('[data-av-viewer]')) {
      toggleStandaloneTheme();
      return;
    }
    // Close open export menus when clicking outside
    if (!ev.target || !ev.target.closest || !ev.target.closest('.av-dropdown')) {
      document.querySelectorAll('[data-av-export-menu]').forEach(function (m) { m.hidden = true; });
      document.querySelectorAll('[data-av-action="toggle-export"]').forEach(function (b) { b.setAttribute('aria-expanded', 'false'); });
    }
  });

  // Global keyboard shortcuts: / Search, 0 Reset/Fit, Esc Close
  document.addEventListener('keydown', function (ev) {
    var tag = ev.target && ev.target.tagName ? ev.target.tagName.toLowerCase() : '';
    var typing = tag === 'input' || tag === 'textarea' || (ev.target && ev.target.isContentEditable);
    var inst = activeInstance || instances[0];
    if (!inst) return;
    if (ev.key === '/' && !typing) {
      ev.preventDefault();
      inst.focusSearch();
    } else if (ev.key === '0' && !typing && !ev.ctrlKey && !ev.metaKey) {
      ev.preventDefault();
      inst.fitToView();
    } else if (ev.key === 'Escape') {
      document.querySelectorAll('[data-av-export-menu]').forEach(function (m) { m.hidden = true; });
      if (inst.state.selectedId || inst.state.routePicking) inst.closePassport();
    }
  });

  // Live theme update from Anymux WITHOUT losing zoom/pan/focus/passport/search state
  document.addEventListener('panel-theme-change', function (ev) {
    syncHostThemeUi(ev && ev.detail);
    instances.forEach(function (inst) { inst.repaintRadar(); });
  });
  window.addEventListener('resize', function () {
    instances.forEach(function (inst) { if (inst.syncResponsive) inst.syncResponsive(); });
  });

  function boot() {
    syncHostThemeUi();
    document.querySelectorAll('[data-av-viewer]').forEach(function (el) {
      if (el.__avInit) return;
      el.__avInit = true;
      var inst = initViewer(el);
      if (inst) instances.push(inst);
    });
    if (!activeInstance && instances.length > 0) activeInstance = instances[0];
  }

  window.__AnymuxViz = {
    getInstances: function () { return instances; },
    buildCanonicalSvg: buildCanonicalSvg,
    openSource: openSource,
    openSibling: openSibling,
    prefillTerminal: prefillTerminal,
  };

  boot();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
})();`);
}

/**
 * Render a complete, self-contained, zero-CDN interactive Diagram HTML page.
 */
export function renderDiagramHtml(scene, { provenance = null } = {}) {
  const title = String(scene?.title || 'Anymux 图表');
  const metaTags = buildPresentationMetaTags('diagram');
  const themeCss = compactCss(buildThemeCss());
  const liveSvgCss = compactCss(buildLiveSvgCss());
  const viewerCss = buildViewerCss();
  const widgetHtml = renderViewerWidget(scene, {
    mode: 'fullscreen',
    idPrefix: 'av-d0-',
    widgetId: 'av-viewer-0',
    provenance,
  });
  const runtimeJs = buildViewerClientScript();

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
  <style id="av-svg-live-style">
${liveSvgCss}
  </style>
  <style id="av-viewer-style">
${viewerCss}
  </style>
</head>
<body class="av-body-diagram">
${widgetHtml}
<script>
${runtimeJs}
</script>
</body>
</html>`;
}
