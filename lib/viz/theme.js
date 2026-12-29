// Anymux single-source theme derivation, wallpaper/glass readability rules,
// offline fallbacks, and pure-JS concrete hex color baking for canonical SVG export.

export const PP_TOKEN_KEYS = Object.freeze([
  '--pp-bg',
  '--pp-surface',
  '--pp-surface-alt',
  '--pp-fg',
  '--pp-muted',
  '--pp-border',
  '--pp-accent',
  '--pp-accent-fg',
  '--pp-success',
  '--pp-warning',
  '--pp-danger',
  '--pp-purple',
]);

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
  'modified',
  'removed',
  'unchanged',
]);

export const ROLE_TOKEN_MAP = Object.freeze({
  primary: '--pp-accent',
  storage: '--pp-purple',
  external: '--pp-success',
  guard: '--pp-warning',
  failure: '--pp-danger',
  neutral: '--pp-muted',
});

export const ROLE_LABELS = Object.freeze({
  primary: '核心',
  storage: '存储',
  external: '外部',
  guard: '守卫',
  failure: '异常',
  neutral: '辅助',
});

export const CHANGE_LABELS = Object.freeze({
  added: '新增',
  modified: '修改',
  removed: '移除',
  unchanged: '未变',
});

// Authentic Anymux fallback palettes (modeled on aurora-starlight & frost-peak).
export const DARK_FALLBACK_TOKENS = Object.freeze({
  '--pp-bg': '#07191d',
  '--pp-surface': '#0e262b',
  '--pp-surface-alt': '#15363d',
  '--pp-fg': '#e4f4f1',
  '--pp-muted': '#87b0aa',
  '--pp-border': '#65888c',
  '--pp-accent': '#4edcb7',
  '--pp-accent-fg': '#07191d',
  '--pp-success': '#5ce0b2',
  '--pp-warning': '#e8cf86',
  '--pp-danger': '#f2929c',
  '--pp-purple': '#b6a6f0',
});

export const LIGHT_FALLBACK_TOKENS = Object.freeze({
  '--pp-bg': '#f2f5fa',
  '--pp-surface': '#f9fbfe',
  '--pp-surface-alt': '#e4ebf5',
  '--pp-fg': '#1c2432',
  '--pp-muted': '#536078',
  '--pp-border': '#667182',
  '--pp-accent': '#2b528c',
  '--pp-accent-fg': '#f9fbfe',
  '--pp-success': '#2b624b',
  '--pp-warning': '#8a6214',
  '--pp-danger': '#a83446',
  '--pp-purple': '#5e4b8d',
});

export const FONT_SANS = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif';
export const FONT_MONO = 'ui-monospace, "SF Mono", Menlo, Monaco, Consolas, "Liberation Mono", monospace';

const HEX6_RE = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i;
const HEX3_RE = /^#([\da-f])([\da-f])([\da-f])$/i;
const RGB_RE = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})(?:\s*[,/]\s*[\d.]+)?\s*\)$/i;

export function normalizeHex(color, fallback = '#000000') {
  if (typeof color !== 'string') return fallback;
  const trimmed = color.trim();
  if (HEX6_RE.test(trimmed)) return trimmed.toLowerCase();
  const short = HEX3_RE.exec(trimmed);
  if (short) {
    return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  }
  const rgb = RGB_RE.exec(trimmed);
  if (rgb) {
    const parts = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    if (parts.every((n) => Number.isFinite(n) && n >= 0 && n <= 255)) {
      return `#${parts.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
    }
  }
  return fallback;
}

export function hexToRgb(hex) {
  const clean = normalizeHex(hex);
  return [
    parseInt(clean.slice(1, 3), 16),
    parseInt(clean.slice(3, 5), 16),
    parseInt(clean.slice(5, 7), 16),
  ];
}

// Mirrors CSS `color-mix(in srgb, colorA weightA%, colorB)` in pure JS.
export function mixHex(colorA, weightA, colorB) {
  const w = Math.max(0, Math.min(100, Number(weightA))) / 100;
  const a = hexToRgb(colorA);
  const b = hexToRgb(colorB);
  const mixed = a.map((ch, idx) => Math.round(ch * w + b[idx] * (1 - w)));
  return `#${mixed.map((ch) => Math.max(0, Math.min(255, ch)).toString(16).padStart(2, '0')).join('')}`;
}

export function normalizeRole(role) {
  return SEMANTIC_ROLES.includes(role) ? role : 'neutral';
}

export function normalizeChange(change) {
  return CHANGE_STATES.includes(change) ? change : 'unchanged';
}

/**
 * Resolve all --av-* semantic variables into concrete hex colors for static SVG export.
 * Matches buildThemeCss() mixing ratios 1:1 so exported SVGs look identical to live HTML.
 */
export function resolveThemePalette(themeOrTokens = 'light') {
  let base;
  if (themeOrTokens && typeof themeOrTokens === 'object') {
    const fallback = themeOrTokens.colorScheme === 'dark' ? DARK_FALLBACK_TOKENS : LIGHT_FALLBACK_TOKENS;
    const rawTokens = themeOrTokens.tokens && typeof themeOrTokens.tokens === 'object'
      ? themeOrTokens.tokens
      : themeOrTokens;
    base = {};
    for (const key of PP_TOKEN_KEYS) {
      base[key] = normalizeHex(rawTokens[key], fallback[key]);
    }
  } else {
    base = themeOrTokens === 'dark' ? { ...DARK_FALLBACK_TOKENS } : { ...LIGHT_FALLBACK_TOKENS };
  }

  const bg = base['--pp-bg'];
  const surface = base['--pp-surface'];
  const surfaceAlt = base['--pp-surface-alt'];
  const fg = base['--pp-fg'];
  const muted = base['--pp-muted'];
  const border = base['--pp-border'];
  const accent = base['--pp-accent'];
  const accentFg = base['--pp-accent-fg'];
  const success = base['--pp-success'];
  const warning = base['--pp-warning'];
  const danger = base['--pp-danger'];
  const purple = base['--pp-purple'];

  // Opaque card surface (guarantees contrast even over wallpapers in live view).
  const cardBg = mixHex(surface, 94, bg);
  const borderSubtle = mixHex(border, 34, surface);
  const borderSoft = mixHex(border, 54, surface);
  const edgeStroke = mixHex(muted, 66, border);

  const vars = {
    '--av-bg': bg,
    '--av-surface': surface,
    '--av-surface-alt': surfaceAlt,
    '--av-card-bg': cardBg,
    '--av-fg': fg,
    '--av-muted': muted,
    '--av-border': border,
    '--av-border-subtle': borderSubtle,
    '--av-border-soft': borderSoft,
    '--av-accent': accent,
    '--av-accent-fg': accentFg,
    '--av-edge': edgeStroke,
    '--av-grid': mixHex(border, 22, bg),
    '--av-zone-bg': mixHex(surfaceAlt, 62, bg),
    '--av-diff-added': success,
    '--av-diff-added-bg': mixHex(success, 16, cardBg),
    '--av-diff-modified': warning,
    '--av-diff-modified-bg': mixHex(warning, 16, cardBg),
    '--av-diff-removed': danger,
    '--av-diff-removed-bg': mixHex(danger, 16, cardBg),
  };

  const roleColors = {
    primary: accent,
    storage: purple,
    external: success,
    guard: warning,
    failure: danger,
    neutral: muted,
  };

  for (const role of SEMANTIC_ROLES) {
    const c = roleColors[role];
    const tintWeight = role === 'neutral' ? 8 : 13;
    const strongWeight = role === 'neutral' ? 14 : 21;
    const bandWeight = role === 'neutral' ? 5 : 9;
    vars[`--av-role-${role}`] = c;
    vars[`--av-role-${role}-bg`] = mixHex(c, tintWeight, cardBg);
    vars[`--av-role-${role}-bg-strong`] = mixHex(c, strongWeight, cardBg);
    vars[`--av-role-${role}-border`] = mixHex(c, role === 'neutral' ? 42 : 56, borderSubtle);
    vars[`--av-role-${role}-text`] = mixHex(c, 84, fg);
    vars[`--av-role-${role}-band`] = mixHex(c, bandWeight, surface);
  }

  return { tokens: base, vars };
}

export function buildPresentationMetaTags(kind = 'diagram') {
  const safeKind = kind === 'explainer' ? 'explainer' : 'diagram';
  return [
    '<meta name="anymux-presentation" content="1">',
    `<meta name="anymux-view-kind" content="${safeKind}">`,
  ].join('\n  ');
}

function formatTokenDecls(tokens, indent = '  ') {
  return PP_TOKEN_KEYS.map((key) => `${indent}${key}: ${tokens[key]};`).join('\n');
}

function buildRoleCssDerivations() {
  const lines = [];
  for (const role of SEMANTIC_ROLES) {
    const ppVar = `var(${ROLE_TOKEN_MAP[role]})`;
    const tintWeight = role === 'neutral' ? 8 : 13;
    const strongWeight = role === 'neutral' ? 14 : 21;
    const bandWeight = role === 'neutral' ? 5 : 9;
    const borderWeight = role === 'neutral' ? 42 : 56;
    lines.push(`  --av-role-${role}: ${ppVar};`);
    lines.push(`  --av-role-${role}-bg: color-mix(in srgb, ${ppVar} ${tintWeight}%, var(--av-card-bg));`);
    lines.push(`  --av-role-${role}-bg-strong: color-mix(in srgb, ${ppVar} ${strongWeight}%, var(--av-card-bg));`);
    lines.push(`  --av-role-${role}-border: color-mix(in srgb, ${ppVar} ${borderWeight}%, var(--av-border-subtle));`);
    lines.push(`  --av-role-${role}-text: color-mix(in srgb, ${ppVar} 84%, var(--av-fg));`);
    lines.push(`  --av-role-${role}-band: color-mix(in srgb, ${ppVar} ${bandWeight}%, var(--av-surface));`);
  }
  return lines.join('\n');
}

/**
 * Single-source theme CSS for live interactive HTML (both Diagram Viewer and Explainer).
 * - Inside Anymux: inline --pp-* tokens set by PanelPresentation take priority over :root fallbacks.
 * - Outside Anymux: prefers-color-scheme + [data-av-theme] switch cleanly between light & dark.
 * - Wallpaper/Glass safety: outer page uses --pp-page-bg; toolbars may use --pp-glass-surface;
 *   NEVER full-page backdrop-filter; node & reading cards stay opaque high-contrast (--av-card-bg).
 */
export function buildThemeCss() {
  return `:root {
  color-scheme: light dark;
${formatTokenDecls(LIGHT_FALLBACK_TOKENS)}
  --av-font-sans: ${FONT_SANS};
  --av-font-mono: ${FONT_MONO};

  /* Single-source derivations from Anymux 12 --pp-* tokens */
  --av-bg: var(--pp-bg);
  --av-page-bg: var(--pp-page-bg, var(--pp-bg));
  --av-surface: var(--pp-surface);
  --av-surface-alt: var(--pp-surface-alt);
  --av-chrome-bg: var(--pp-glass-surface, var(--pp-surface));
  /* Opaque high-contrast surface for diagram cards & reading panels (wallpaper-safe) */
  --av-card-bg: color-mix(in srgb, var(--pp-surface) 94%, var(--pp-bg));
  --av-fg: var(--pp-fg);
  --av-muted: var(--pp-muted);
  --av-border: var(--pp-border);
  --av-border-subtle: color-mix(in srgb, var(--pp-border) 34%, var(--pp-surface));
  --av-border-soft: color-mix(in srgb, var(--pp-border) 54%, var(--pp-surface));
  --av-accent: var(--pp-accent);
  --av-accent-fg: var(--pp-accent-fg);
  --av-edge: color-mix(in srgb, var(--pp-muted) 66%, var(--pp-border));
  --av-grid: color-mix(in srgb, var(--pp-border) 22%, var(--pp-bg));
  --av-zone-bg: color-mix(in srgb, var(--pp-surface-alt) 62%, var(--pp-bg));

  /* Diff semantics */
  --av-diff-added: var(--pp-success);
  --av-diff-added-bg: color-mix(in srgb, var(--pp-success) 16%, var(--av-card-bg));
  --av-diff-modified: var(--pp-warning);
  --av-diff-modified-bg: color-mix(in srgb, var(--pp-warning) 16%, var(--av-card-bg));
  --av-diff-removed: var(--pp-danger);
  --av-diff-removed-bg: color-mix(in srgb, var(--pp-danger) 16%, var(--av-card-bg));

  /* 6 semantic role palettes */
${buildRoleCssDerivations()}
}

@media (prefers-color-scheme: dark) {
  :root:not([data-av-theme="light"]) {
${formatTokenDecls(DARK_FALLBACK_TOKENS, '    ')}
  }
}

:root[data-av-theme="dark"] {
  color-scheme: dark;
${formatTokenDecls(DARK_FALLBACK_TOKENS)}
}

:root[data-av-theme="light"] {
  color-scheme: light;
${formatTokenDecls(LIGHT_FALLBACK_TOKENS)}
}

:root[data-av-host="anymux"] .av-theme-toggle {
  display: none !important;
}`;
}

function formatVarMap(varMap, indent = '  ') {
  return Object.entries(varMap).map(([k, v]) => `${indent}${k}: ${v};`).join('\n');
}

/**
 * Generates concrete-hex CSS rules for canonical standalone SVG export.
 * Uses resolved hex values (no color-mix) so GitHub, Figma, macOS Preview, resvg,
 * and Canvas rasterizers render exact theme colors reliably.
 */
export function buildCanonicalSvgStyle({ theme = 'auto', tokens = null } = {}) {
  const baseRules = `
  .av-svg { font-family: ${FONT_SANS}; color: var(--av-fg); }
  .av-svg text { font-family: ${FONT_SANS}; fill: var(--av-fg); }
  .av-svg .av-mono { font-family: ${FONT_MONO}; }
  .av-svg .av-muted { fill: var(--av-muted); }
  .av-svg .av-canvas-backdrop { fill: var(--av-bg); }
  .av-svg .av-header-title { font-size: 16px; font-weight: 700; fill: var(--av-fg); }
  .av-svg .av-header-sub { font-size: 12px; fill: var(--av-muted); }
  .av-svg .av-group-box { fill: var(--av-zone-bg); stroke: var(--av-border-soft); stroke-width: 1.25; }
  .av-svg .av-group-pill { fill: var(--av-card-bg); stroke: var(--av-border-subtle); stroke-width: 1; }
  .av-svg .av-group-title { font-size: 11px; font-weight: 600; fill: var(--av-fg); letter-spacing: 0.02em; }
  .av-svg .av-lane-band { fill: var(--av-surface); stroke: var(--av-border-subtle); stroke-width: 1; }
  .av-svg .av-lane-band-alt { fill: var(--av-zone-bg); }
  .av-svg .av-lane-header { fill: var(--av-card-bg); stroke: var(--av-border-subtle); stroke-width: 1; }
  .av-svg .av-lane-title { font-size: 11.5px; font-weight: 600; fill: var(--av-fg); }
  .av-svg .av-block-box { fill: var(--av-card-bg); fill-opacity: 0.42; stroke: var(--av-border-soft); stroke-width: 1.25; stroke-dasharray: 5 3; }
  .av-svg .av-block-tab { fill: var(--av-role-guard-bg-strong); stroke: var(--av-role-guard-border); stroke-width: 1; }
  .av-svg .av-block-kind { font-size: 10px; font-weight: 700; fill: var(--av-role-guard-text); letter-spacing: 0.05em; }
  .av-svg .av-block-label { font-size: 11px; font-weight: 500; fill: var(--av-fg); }
  .av-svg .av-node-card { fill: var(--av-card-bg); stroke: var(--av-border-soft); stroke-width: 1.25; }
  .av-svg .av-node-label { font-size: 13px; font-weight: 600; fill: var(--av-fg); }
  .av-svg .av-node-sub { font-size: 11px; font-weight: 400; fill: var(--av-muted); }
  .av-svg .av-node-meta { font-size: 10px; font-weight: 500; fill: var(--av-muted); }
  .av-svg .av-lifeline { stroke: var(--av-border-soft); stroke-width: 1.25; stroke-dasharray: 5 4; }
  .av-svg .av-activation { fill: var(--av-card-bg); stroke: var(--av-border-soft); stroke-width: 1.25; }
  .av-svg .av-edge-path { fill: none; stroke: var(--av-edge); stroke-width: 1.65; stroke-linecap: round; stroke-linejoin: round; }
  .av-svg .av-edge-label-bg { fill: var(--av-card-bg); stroke: var(--av-border-subtle); stroke-width: 1; }
  .av-svg .av-edge-label { font-size: 10.5px; font-weight: 500; fill: var(--av-fg); }
  .av-svg .av-card-badge-bg { fill: var(--av-card-bg); stroke: var(--av-border-subtle); stroke-width: 1; }
  .av-svg .av-card-badge { font-size: 10px; font-weight: 600; fill: var(--av-muted); }
  .av-svg .av-erd-row-alt { fill: var(--av-surface-alt); fill-opacity: 0.45; }
  .av-svg .av-erd-divider { stroke: var(--av-border-subtle); stroke-width: 1; }
  .av-svg .av-erd-col { font-size: 11px; fill: var(--av-fg); }
  .av-svg .av-erd-type { font-size: 10.5px; fill: var(--av-muted); }
  .av-svg .av-key-pk-bg { fill: var(--av-role-guard-bg-strong); stroke: var(--av-role-guard-border); stroke-width: 0.8; }
  .av-svg .av-key-pk-text { font-size: 9px; font-weight: 700; fill: var(--av-role-guard-text); }
  .av-svg .av-key-fk-bg { fill: var(--av-role-storage-bg-strong); stroke: var(--av-role-storage-border); stroke-width: 0.8; }
  .av-svg .av-key-fk-text { font-size: 9px; font-weight: 700; fill: var(--av-role-storage-text); }
  .av-svg .av-key-uk-bg { fill: var(--av-role-external-bg-strong); stroke: var(--av-role-external-border); stroke-width: 0.8; }
  .av-svg .av-key-uk-text { font-size: 9px; font-weight: 700; fill: var(--av-role-external-text); }
  .av-svg .av-axis-line { stroke: var(--av-border-soft); stroke-width: 2; }
  .av-svg .av-axis-grid { stroke: var(--av-border-subtle); stroke-width: 1; stroke-dasharray: 3 4; }
  .av-svg .av-axis-tick { font-size: 10px; fill: var(--av-muted); }
  .av-svg .av-change-added .av-node-card { stroke: var(--av-diff-added); stroke-width: 1.75; }
  .av-svg .av-change-modified .av-node-card { stroke: var(--av-diff-modified); stroke-width: 1.75; }
  .av-svg .av-change-removed .av-node-card { stroke: var(--av-diff-removed); stroke-width: 1.5; stroke-dasharray: 5 3; }
  .av-svg .av-change-added.av-edge .av-edge-path { stroke: var(--av-diff-added); stroke-width: 2; }
  .av-svg .av-change-modified.av-edge .av-edge-path { stroke: var(--av-diff-modified); stroke-width: 2; }
  .av-svg .av-change-removed.av-edge .av-edge-path { stroke: var(--av-diff-removed); stroke-dasharray: 5 4; }
  .av-svg .av-diff-pill-added { fill: var(--av-diff-added-bg); stroke: var(--av-diff-added); stroke-width: 1; }
  .av-svg .av-diff-pill-modified { fill: var(--av-diff-modified-bg); stroke: var(--av-diff-modified); stroke-width: 1; }
  .av-svg .av-diff-pill-removed { fill: var(--av-diff-removed-bg); stroke: var(--av-diff-removed); stroke-width: 1; }
  .av-svg .av-diff-text-added { font-size: 9.5px; font-weight: 700; fill: var(--av-diff-added); }
  .av-svg .av-diff-text-modified { font-size: 9.5px; font-weight: 700; fill: var(--av-diff-modified); }
  .av-svg .av-diff-text-removed { font-size: 9.5px; font-weight: 700; fill: var(--av-diff-removed); }
  .av-svg .av-legend-bar { fill: var(--av-surface); stroke: var(--av-border-subtle); stroke-width: 1; }
  .av-svg .av-legend-text { font-size: 11px; fill: var(--av-muted); }
`;

  const roleRules = SEMANTIC_ROLES.map((role) => `  .av-svg .av-role-${role}.av-node .av-node-card { fill: var(--av-role-${role}-bg); stroke: var(--av-role-${role}-border); }
  .av-svg .av-role-${role}.av-node .av-node-accent { fill: var(--av-role-${role}); }
  .av-svg .av-role-${role}.av-node .av-node-header { fill: var(--av-role-${role}-bg-strong); }
  .av-svg .av-role-${role}.av-node .av-role-ink { fill: var(--av-role-${role}-text); }
  .av-svg .av-role-${role}.av-node .av-span-bar { fill: var(--av-role-${role}-bg-strong); stroke: var(--av-role-${role}); }
  .av-svg .av-role-${role}.av-group .av-group-box { fill: var(--av-role-${role}-band); stroke: var(--av-role-${role}-border); }
  .av-svg .av-role-${role}.av-group .av-group-title { fill: var(--av-role-${role}-text); }
  .av-svg .av-role-${role}.av-edge .av-edge-path { stroke: var(--av-role-${role}); }
  .av-svg .av-role-${role}.av-lane .av-lane-accent { fill: var(--av-role-${role}); }`).join('\n');

  if (tokens) {
    const resolved = resolveThemePalette(tokens);
    return `svg.av-svg {\n${formatVarMap(resolved.vars)}\n}\n${baseRules}\n${roleRules}`;
  }

  if (theme === 'dark') {
    const dark = resolveThemePalette('dark');
    return `svg.av-svg {\n${formatVarMap(dark.vars)}\n}\n${baseRules}\n${roleRules}`;
  }

  if (theme === 'light') {
    const light = resolveThemePalette('light');
    return `svg.av-svg {\n${formatVarMap(light.vars)}\n}\n${baseRules}\n${roleRules}`;
  }

  // 'auto': Light defaults + prefers-color-scheme: dark concrete hex overrides
  const light = resolveThemePalette('light');
  const dark = resolveThemePalette('dark');
  return `svg.av-svg {\n${formatVarMap(light.vars)}\n}
@media (prefers-color-scheme: dark) {
  svg.av-svg {\n${formatVarMap(dark.vars, '    ')}\n  }
}
${baseRules}\n${roleRules}`;
}

/**
 * Shared SVG CSS rules used inside live HTML documents (inherits --av-* from :root).
 */
export function buildLiveSvgCss() {
  const style = buildCanonicalSvgStyle({ theme: 'light' });
  // Strip the static svg.av-svg { --av-... } variable override block so live SVG inherits :root --av-*!
  return style.replace(/^svg\.av-svg\s*\{[\s\S]*?\}\n/, '');
}
