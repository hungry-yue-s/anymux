import {
  CHANGE_LABELS,
  ROLE_LABELS,
  SEMANTIC_ROLES,
  buildCanonicalSvgStyle,
  normalizeChange,
  normalizeRole,
  resolveThemePalette,
} from './theme.js';

export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Approximate display width in Latin character units (CJK/fullwidth ~1.85x).
export function measureTextUnits(text) {
  let units = 0;
  for (const ch of String(text ?? '')) {
    const code = ch.codePointAt(0);
    if (
      (code >= 0x2e80 && code <= 0x9fff)
      || (code >= 0xac00 && code <= 0xd7af)
      || (code >= 0xf900 && code <= 0xfaff)
      || (code >= 0xff00 && code <= 0xffef)
      || (code >= 0x20000 && code <= 0x2fa1f)
    ) {
      units += 1.85;
    } else if (ch === 'i' || ch === 'l' || ch === 'I' || ch === '.' || ch === ',' || ch === ':' || ch === ' ') {
      units += 0.55;
    } else if (code >= 65 && code <= 90) {
      units += 1.12;
    } else {
      units += 1.0;
    }
  }
  return units;
}

export function estimateTextPx(text, fontSize = 13) {
  return measureTextUnits(text) * fontSize * 0.58;
}

// Monospace font width estimation (SF Mono / Menlo / Consolas have uniform full-width ASCII cells).
export function estimateMonoTextPx(text, fontSize = 11) {
  let units = 0;
  for (const ch of String(text ?? '')) {
    const code = ch.codePointAt(0);
    if (
      (code >= 0x2e80 && code <= 0x9fff)
      || (code >= 0xac00 && code <= 0xd7af)
      || (code >= 0xf900 && code <= 0xfaff)
      || (code >= 0xff00 && code <= 0xffef)
      || (code >= 0x20000 && code <= 0x2fa1f)
    ) {
      units += 1.92;
    } else {
      units += 1.08;
    }
  }
  return units * fontSize * 0.66;
}

export function truncateMonoText(text, maxPx, fontSize = 11) {
  const str = String(text ?? '').trim();
  if (!str) return '';
  if (estimateMonoTextPx(str, fontSize) <= maxPx) return str;
  const ellipsisPx = estimateMonoTextPx('…', fontSize);
  const budget = Math.max(fontSize, maxPx - ellipsisPx);
  let out = '';
  let used = 0;
  for (const ch of str) {
    const w = estimateMonoTextPx(ch, fontSize);
    if (used + w > budget) break;
    out += ch;
    used += w;
  }
  return `${out.trimEnd()}…`;
}

export function truncateText(text, maxPx, fontSize = 13) {
  const str = String(text ?? '').trim();
  if (!str) return '';
  if (estimateTextPx(str, fontSize) <= maxPx) return str;
  const ellipsisPx = estimateTextPx('…', fontSize);
  const budget = Math.max(fontSize, maxPx - ellipsisPx);
  let out = '';
  let used = 0;
  for (const ch of str) {
    const w = estimateTextPx(ch, fontSize);
    if (used + w > budget) break;
    out += ch;
    used += w;
  }
  return `${out.trimEnd()}…`;
}

export function wrapTextLines(text, maxPx, fontSize = 13, maxLines = 2) {
  const clean = String(text ?? '').trim();
  if (!clean) return [];
  if (maxLines <= 1 || estimateTextPx(clean, fontSize) <= maxPx) {
    return [truncateText(clean, maxPx, fontSize)];
  }
  const lines = [];
  let current = '';
  let cursor = 0;
  const tokens = clean.split(/(\s+)/);

  for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
    const token = tokens[tIdx];
    const tokenStart = cursor;
    cursor += token.length;
    if (!token) continue;

    // On the final line, consume the entire unconsumed remainder without dropping tail characters.
    if (lines.length >= maxLines - 1) {
      const rest = (current + clean.slice(tokenStart)).trim();
      if (rest) lines.push(truncateText(rest, maxPx, fontSize));
      return lines;
    }

    const candidate = current ? current + token : token.trimStart();
    if (estimateTextPx(candidate, fontSize) <= maxPx) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current.trimEnd());
      current = '';
      if (lines.length >= maxLines - 1) {
        const rest = clean.slice(tokenStart).trim();
        if (rest) lines.push(truncateText(rest, maxPx, fontSize));
        return lines;
      }
    }

    // Break long unbroken token (e.g. CJK sentence or long identifier) character-by-character.
    const trimmedToken = token.trimStart();
    const leadingWs = token.length - trimmedToken.length;
    let charOffset = tokenStart + leadingWs;
    let chunk = '';
    for (const ch of trimmedToken) {
      if (estimateTextPx(chunk + ch, fontSize) > maxPx && chunk) {
        lines.push(chunk);
        chunk = '';
        if (lines.length >= maxLines - 1) {
          const rest = clean.slice(charOffset).trim();
          if (rest) lines.push(truncateText(rest, maxPx, fontSize));
          return lines;
        }
      }
      chunk += ch;
      charOffset += ch.length;
    }
    current = chunk;
  }

  if (current.trim()) {
    lines.push(truncateText(current.trim(), maxPx, fontSize));
  }
  return lines.slice(0, maxLines);
}

export function formatDurationMs(ms) {
  if (!Number.isFinite(ms)) return '';
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms >= 10000 ? 1 : 2)}s`;
  if (ms >= 10) return `${Math.round(ms)}ms`;
  return `${Number(ms.toFixed(1))}ms`;
}

function num(value, fallback = 0) {
  return Number.isFinite(Number(value)) ? Number(value) : fallback;
}

function round1(value) {
  return Math.round(num(value) * 10) / 10;
}

function computeSceneBounds(scene) {
  let maxX = num(scene?.width, 0);
  let maxY = num(scene?.height, 0);
  let minX = 0;
  let minY = 0;

  const touch = (x, y, w = 0, h = 0) => {
    minX = Math.min(minX, num(x));
    minY = Math.min(minY, num(y));
    maxX = Math.max(maxX, num(x) + num(w));
    maxY = Math.max(maxY, num(y) + num(h));
  };

  for (const l of scene?.lanes || []) touch(l.x, l.y, l.width, l.height);
  for (const g of scene?.groups || []) touch(g.x, g.y, g.width, g.height);
  for (const b of scene?.blocks || []) touch(b.x, b.y, b.width, b.height);
  for (const n of scene?.nodes || []) touch(n.x, n.y, n.width, n.height);
  for (const e of scene?.edges || []) {
    for (const pt of e.points || []) touch(pt.x, pt.y);
    if (e.labelPos) touch(e.labelPos.x, e.labelPos.y, e.labelPos.width, e.labelPos.height);
  }

  const pad = 24;
  const width = Math.max(360, Math.ceil(maxX - Math.min(0, minX) + (maxX > num(scene?.width, 0) ? pad : 0)));
  const height = Math.max(220, Math.ceil(maxY - Math.min(0, minY) + (maxY > num(scene?.height, 0) ? pad : 0)));
  return {
    offsetX: minX < 0 ? -minX + pad : 0,
    offsetY: minY < 0 ? -minY + pad : 0,
    width,
    height,
  };
}

function buildRoundedPolylinePath(points, radius = 10) {
  if (!Array.isArray(points) || points.length === 0) return '';
  if (points.length === 1) return `M ${round1(points[0].x)} ${round1(points[0].y)}`;
  if (points.length === 2) {
    return `M ${round1(points[0].x)} ${round1(points[0].y)} L ${round1(points[1].x)} ${round1(points[1].y)}`;
  }

  // Deduplicate consecutive coincident points
  const pts = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = pts[pts.length - 1];
    if (Math.hypot(points[i].x - prev.x, points[i].y - prev.y) > 0.5) {
      pts.push(points[i]);
    }
  }
  if (pts.length === 2) {
    return `M ${round1(pts[0].x)} ${round1(pts[0].y)} L ${round1(pts[1].x)} ${round1(pts[1].y)}`;
  }

  let d = `M ${round1(pts[0].x)} ${round1(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    const d1x = curr.x - prev.x;
    const d1y = curr.y - prev.y;
    const d2x = next.x - curr.x;
    const d2y = next.y - curr.y;
    const len1 = Math.hypot(d1x, d1y);
    const len2 = Math.hypot(d2x, d2y);
    if (len1 < 1 || len2 < 1) {
      d += ` L ${round1(curr.x)} ${round1(curr.y)}`;
      continue;
    }
    const r = Math.min(radius, len1 / 2, len2 / 2);
    const p1x = curr.x - (d1x / len1) * r;
    const p1y = curr.y - (d1y / len1) * r;
    const p2x = curr.x + (d2x / len2) * r;
    const p2y = curr.y + (d2y / len2) * r;
    d += ` L ${round1(p1x)} ${round1(p1y)} Q ${round1(curr.x)} ${round1(curr.y)} ${round1(p2x)} ${round1(p2y)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${round1(last.x)} ${round1(last.y)}`;
  return d;
}

function buildTreeCurvePath(points) {
  if (points.length !== 2) return buildRoundedPolylinePath(points, 12);
  const [a, b] = points;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    const mx = a.x + dx * 0.5;
    return `M ${round1(a.x)} ${round1(a.y)} C ${round1(mx)} ${round1(a.y)} ${round1(mx)} ${round1(b.y)} ${round1(b.x)} ${round1(b.y)}`;
  }
  const my = a.y + dy * 0.5;
  return `M ${round1(a.x)} ${round1(a.y)} C ${round1(a.x)} ${round1(my)} ${round1(b.x)} ${round1(my)} ${round1(b.x)} ${round1(b.y)}`;
}

function buildSelfLoopPath(node, kind, yOverride = null) {
  if (kind === 'sequence') {
    const cx = node.x + node.width / 2;
    const y = num(yOverride, node.y + node.height + 36);
    const loopW = 38;
    const loopH = 24;
    return `M ${round1(cx + 5)} ${round1(y)} H ${round1(cx + loopW)} Q ${round1(cx + loopW + 6)} ${round1(y)} ${round1(cx + loopW + 6)} ${round1(y + 6)} V ${round1(y + loopH - 6)} Q ${round1(cx + loopW + 6)} ${round1(y + loopH)} ${round1(cx + loopW)} ${round1(y + loopH)} H ${round1(cx + 7)}`;
  }
  const x1 = node.x + node.width * 0.65;
  const x2 = node.x + node.width * 0.35;
  const yTop = node.y;
  const lift = 34;
  return `M ${round1(x1)} ${round1(yTop)} C ${round1(x1 + 26)} ${round1(yTop - lift)} ${round1(x2 - 26)} ${round1(yTop - lift)} ${round1(x2)} ${round1(yTop - 2)}`;
}

function fallbackEdgePoints(edge, nodeMap) {
  const src = nodeMap.get(edge.from);
  const dst = nodeMap.get(edge.to);
  if (!src || !dst) return [];
  const sx = src.x + src.width / 2;
  const sy = src.y + src.height / 2;
  const dx = dst.x + dst.width / 2;
  const dy = dst.y + dst.height / 2;
  const vx = dx - sx;
  const vy = dy - sy;
  if (Math.abs(vx) >= Math.abs(vy)) {
    const sign = vx >= 0 ? 1 : -1;
    return [
      { x: sx + sign * (src.width / 2), y: sy },
      { x: dx - sign * (dst.width / 2), y: dy },
    ];
  }
  const sign = vy >= 0 ? 1 : -1;
  return [
    { x: sx, y: sy + sign * (src.height / 2) },
    { x: dx, y: dy - sign * (dst.height / 2) },
  ];
}

function polylineMidpoint(points) {
  if (!points || points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return points[0];
  let total = 0;
  const lens = [];
  for (let i = 1; i < points.length; i++) {
    const l = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    lens.push(l);
    total += l;
  }
  let target = total / 2;
  for (let i = 0; i < lens.length; i++) {
    if (target <= lens[i] || i === lens.length - 1) {
      const t = lens[i] > 0 ? target / lens[i] : 0.5;
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * t,
        y: points[i].y + (points[i + 1].y - points[i].y) * t,
      };
    }
    target -= lens[i];
  }
  return points[Math.floor(points.length / 2)];
}

function buildMarkerDefs(prefix) {
  const colorKeys = [
    ...SEMANTIC_ROLES.map((r) => ({ key: r, fill: `var(--av-role-${r})` })),
    { key: 'edge', fill: 'var(--av-edge)' },
    { key: 'added', fill: 'var(--av-diff-added)' },
    { key: 'modified', fill: 'var(--av-diff-modified)' },
    { key: 'removed', fill: 'var(--av-diff-removed)' },
  ];

  const markers = [];
  for (const item of colorKeys) {
    // Sleek filled arrowhead
    markers.push(
      `<marker id="${prefix}arrow-${item.key}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">`
      + `<path d="M 1 1.4 L 9 5 L 1 8.6 L 2.8 5 Z" fill="${item.fill}"/>`
      + `</marker>`,
    );
    // Open chevron arrow (async / sequence return)
    markers.push(
      `<marker id="${prefix}open-${item.key}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7.5" markerHeight="7.5" orient="auto-start-reverse">`
      + `<path d="M 1.5 1.5 L 8.5 5 L 1.5 8.5" fill="none" stroke="${item.fill}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`
      + `</marker>`,
    );
    // Hollow inheritance triangle (class diagram extends/implements)
    markers.push(
      `<marker id="${prefix}inherit-${item.key}" viewBox="0 0 12 12" refX="10.5" refY="6" markerWidth="9" markerHeight="9" orient="auto-start-reverse">`
      + `<path d="M 1.5 1.5 L 10.5 6 L 1.5 10.5 Z" fill="var(--av-card-bg)" stroke="${item.fill}" stroke-width="1.5" stroke-linejoin="round"/>`
      + `</marker>`,
    );
    // Start dot (dataflow / timeline)
    markers.push(
      `<marker id="${prefix}dot-${item.key}" viewBox="0 0 8 8" refX="4" refY="4" markerWidth="5.5" markerHeight="5.5">`
      + `<circle cx="4" cy="4" r="2.6" fill="${item.fill}"/>`
      + `</marker>`,
    );
  }
  return markers.join('\n    ');
}

function renderDiffPill(change, x, y) {
  if (!change || change === 'unchanged') return '';
  const sym = change === 'added' ? '+' : change === 'modified' ? '~' : '−';
  const label = `${sym} ${CHANGE_LABELS[change] || change}`;
  const w = Math.max(40, Math.ceil(estimateTextPx(label, 9.5) + 12));
  const h = 16;
  const px = round1(x - w - 6);
  const py = round1(y - h / 2);
  return `<g class="av-diff-badge" aria-label="${escapeXml(label)}">`
    + `<rect class="av-diff-pill-${change}" x="${px}" y="${py}" width="${w}" height="${h}" rx="8"/>`
    + `<text class="av-diff-text-${change}" x="${round1(px + w / 2)}" y="${round1(py + h / 2)}" dy="0.35em" text-anchor="middle">${escapeXml(label)}</text>`
    + `</g>`;
}

function renderNodeMicroIndicators(node) {
  const parts = [];
  const hasSources = Array.isArray(node.sources) && node.sources.length > 0;
  const hasDrill = (Array.isArray(node.drilldowns) && node.drilldowns.length > 0) || Boolean(node.href);
  let rightCursor = node.x + node.width - 8;
  const topY = node.y + 9;

  if (hasDrill) {
    parts.push(
      `<text class="av-role-ink av-mono" x="${round1(rightCursor)}" y="${round1(topY + 2)}" font-size="10" text-anchor="end" aria-hidden="true">↗</text>`,
    );
    rightCursor -= 13;
  }
  if (hasSources) {
    parts.push(
      `<circle class="av-node-accent" cx="${round1(rightCursor - 3)}" cy="${round1(topY)}" r="3" opacity="0.88"><title>已关联源码证据</title></circle>`,
    );
  }
  return parts.join('');
}

function renderRoleGlyph(role, kind, x, y) {
  if (role === 'storage' || kind === 'database' || kind === 'store') {
    return `<g class="av-node-glyph" transform="translate(${round1(x)},${round1(y)})" aria-hidden="true">`
      + `<ellipse cx="6" cy="2.5" rx="5.2" ry="2" fill="none" stroke="var(--av-role-storage)" stroke-width="1.25"/>`
      + `<path d="M 0.8 2.5 V 9.5 C 0.8 10.6 3.1 11.5 6 11.5 C 8.9 11.5 11.2 10.6 11.2 9.5 V 2.5" fill="none" stroke="var(--av-role-storage)" stroke-width="1.25"/>`
      + `</g>`;
  }
  if (role === 'guard' || kind === 'decision') {
    return `<g class="av-node-glyph" transform="translate(${round1(x)},${round1(y)})" aria-hidden="true">`
      + `<polygon points="6,0.6 11.4,6 6,11.4 0.6,6" fill="var(--av-role-guard-bg-strong)" stroke="var(--av-role-guard)" stroke-width="1.25"/>`
      + `</g>`;
  }
  if (role === 'failure') {
    return `<g class="av-node-glyph" transform="translate(${round1(x)},${round1(y)})" aria-hidden="true">`
      + `<circle cx="6" cy="6" r="5.2" fill="var(--av-role-failure-bg-strong)" stroke="var(--av-role-failure)" stroke-width="1.25"/>`
      + `<path d="M 6 3.2 V 6.6 M 6 8.5 V 9.1" stroke="var(--av-role-failure)" stroke-width="1.4" stroke-linecap="round"/>`
      + `</g>`;
  }
  if (role === 'external') {
    return `<g class="av-node-glyph" transform="translate(${round1(x)},${round1(y)})" aria-hidden="true">`
      + `<rect x="1" y="1" width="10" height="10" rx="2.5" fill="none" stroke="var(--av-role-external)" stroke-width="1.2" stroke-dasharray="2.5 1.5"/>`
      + `<circle cx="6" cy="6" r="1.8" fill="var(--av-role-external)"/>`
      + `</g>`;
  }
  return '';
}

function renderCardNode(node, diagramKind, prefix, clipIdx, extra = {}) {
  const role = normalizeRole(node.role);
  const change = normalizeChange(node.change);
  const interactiveAttrs = extra.standalone ? '' : ' tabindex="0" role="button"';
  const x = num(node.x);
  const y = num(node.y);
  const w = Math.max(40, num(node.width, 160));
  const h = Math.max(32, num(node.height, 60));
  const nodeKind = String(node.kind || 'default').toLowerCase();
  const clipId = `${prefix}clip-n${clipIdx}`;

  let rx = 10;
  let cardExtraAttrs = '';
  if (diagramKind === 'workflow' && (nodeKind === 'start' || nodeKind === 'end' || nodeKind === 'terminal')) {
    rx = Math.min(24, Math.round(h / 2));
  } else if (diagramKind === 'lifecycle') {
    rx = Math.min(18, Math.round(h / 2.2));
  } else if (diagramKind === 'dataflow' && role !== 'storage' && role !== 'external') {
    rx = 14;
  } else if (diagramKind === 'tree') {
    rx = 8;
  }

  if (role === 'external' && change === 'unchanged') {
    cardExtraAttrs = ' stroke-dasharray="5 3"';
  }

  const shapes = [];
  // Clip path so left accent rail fits flush inside rounded corners.
  shapes.push(`<defs><clipPath id="${clipId}"><rect x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="${round1(h)}" rx="${rx}"/></clipPath></defs>`);

  if (diagramKind === 'dataflow' && (role === 'storage' || nodeKind === 'store' || nodeKind === 'database')) {
    // Classic DFD open-sided store bar with opaque interior card
    shapes.push(`<rect class="av-node-card" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="${round1(h)}" rx="4" stroke="none"/>`);
    shapes.push(`<line x1="${round1(x)}" y1="${round1(y)}" x2="${round1(x + w)}" y2="${round1(y)}" stroke="var(--av-role-${role})" stroke-width="2"/>`);
    shapes.push(`<line x1="${round1(x)}" y1="${round1(y + h)}" x2="${round1(x + w)}" y2="${round1(y + h)}" stroke="var(--av-role-${role})" stroke-width="2"/>`);
    shapes.push(`<rect class="av-node-accent" x="${round1(x)}" y="${round1(y)}" width="4" height="${round1(h)}"/>`);
  } else {
    shapes.push(`<rect class="av-node-card" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="${round1(h)}" rx="${rx}"${cardExtraAttrs}/>`);
    // Double frame for lifecycle terminal/final states or external entities in dataflow
    if (
      (diagramKind === 'lifecycle' && (nodeKind === 'final' || nodeKind === 'end' || nodeKind === 'terminal'))
      || (diagramKind === 'dataflow' && role === 'external')
    ) {
      shapes.push(
        `<rect fill="none" stroke="var(--av-role-${role}-border)" stroke-width="1" x="${round1(x + 3.5)}" y="${round1(y + 3.5)}" width="${round1(Math.max(4, w - 7))}" height="${round1(Math.max(4, h - 7))}" rx="${Math.max(3, rx - 3)}"/>`,
      );
    }
    if (diagramKind === 'sequence') {
      // Top header bar accent for sequence participants
      shapes.push(`<rect class="av-node-accent" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="4" clip-path="url(#${clipId})"/>`);
    } else if (extra.isTreeRoot) {
      shapes.push(`<rect class="av-node-header" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="${round1(h)}" clip-path="url(#${clipId})" opacity="0.45"/>`);
      shapes.push(`<rect class="av-node-accent" x="${round1(x)}" y="${round1(y)}" width="4.5" height="${round1(h)}" clip-path="url(#${clipId})"/>`);
    } else {
      shapes.push(`<rect class="av-node-accent" x="${round1(x)}" y="${round1(y)}" width="4" height="${round1(h)}" clip-path="url(#${clipId})"/>`);
    }
  }

  // Lifecycle initial-state indicator dot
  let leftPad = diagramKind === 'sequence' ? 10 : 14;
  if (diagramKind === 'lifecycle' && (nodeKind === 'initial' || nodeKind === 'start')) {
    shapes.push(`<circle cx="${round1(x + 16)}" cy="${round1(y + h / 2)}" r="4.5" fill="var(--av-role-${role})"/>`);
    leftPad = 26;
  } else if (
    (diagramKind === 'architecture' || diagramKind === 'workflow')
    && w >= 110
    && (role === 'storage' || role === 'guard' || role === 'failure' || role === 'external')
  ) {
    shapes.push(renderRoleGlyph(role, nodeKind, x + 12, y + Math.min(12, Math.max(6, (h - 12) / 2))));
    leftPad = 29;
  }

  const rightPad = (node.sources?.length || node.drilldowns?.length || node.href) ? 20 : 10;
  const textMaxW = Math.max(24, w - leftPad - rightPad);
  const alignCenter = diagramKind === 'sequence' || (diagramKind === 'workflow' && (nodeKind === 'start' || nodeKind === 'end' || nodeKind === 'terminal'));
  const textX = alignCenter ? x + w / 2 : x + leftPad;
  const anchor = alignCenter ? 'middle' : 'start';

  const hasSub = Boolean(node.sublabel && String(node.sublabel).trim());
  const hasTimestamp = diagramKind === 'timeline' && Boolean(node.timestamp || Number.isFinite(node.startMs));
  const metrics = Array.isArray(node.metrics) ? node.metrics.filter((m) => m && m.label) : [];
  const showMetrics = metrics.length > 0 && h >= 72;

  const labelLines = wrapTextLines(node.label || node.id, textMaxW, 13, hasSub || showMetrics || hasTimestamp ? 1 : 2);
  const subText = hasSub ? truncateText(node.sublabel, textMaxW, 11) : '';

  let cursorY;
  if (hasTimestamp) {
    const tsLabel = node.timestamp ? String(node.timestamp) : formatDurationMs(node.startMs);
    const tsW = Math.min(w - 20, Math.max(44, Math.ceil(estimateMonoTextPx(tsLabel, 10) + 14)));
    const tsX = alignCenter ? x + (w - tsW) / 2 : x + leftPad;
    shapes.push(`<rect class="av-node-header" x="${round1(tsX)}" y="${round1(y + 7)}" width="${round1(tsW)}" height="16" rx="4"/>`);
    shapes.push(`<text class="av-role-ink av-mono" x="${round1(tsX + tsW / 2)}" y="${round1(y + 15)}" dy="0.35em" font-size="10" font-weight="600" text-anchor="middle">${escapeXml(truncateMonoText(tsLabel, tsW - 10, 10))}</text>`);
    cursorY = y + 34;
  } else {
    const totalLines = labelLines.length + (hasSub ? 1 : 0) + (showMetrics ? 1 : 0);
    const blockH = labelLines.length * 16 + (hasSub ? 15 : 0) + (showMetrics ? 20 : 0);
    cursorY = y + Math.max(15, (h - blockH) / 2 + 8);
    if (totalLines === 1) cursorY = y + h / 2;
  }

  for (const line of labelLines) {
    shapes.push(`<text class="av-node-label" x="${round1(textX)}" y="${round1(cursorY)}" dy="0.35em" text-anchor="${anchor}">${escapeXml(line)}</text>`);
    cursorY += 16;
  }
  if (hasSub) {
    shapes.push(`<text class="av-node-sub" x="${round1(textX)}" y="${round1(cursorY)}" dy="0.35em" text-anchor="${anchor}">${escapeXml(subText)}</text>`);
    cursorY += 16;
  }
  if (showMetrics) {
    let mx = x + leftPad;
    const my = Math.min(y + h - 18, cursorY - 4);
    for (const metric of metrics.slice(0, 2)) {
      const mText = `${metric.label}: ${metric.value ?? ''}`;
      const availW = w - (mx - x) - 10;
      const mw = Math.min(availW, Math.ceil(estimateMonoTextPx(mText, 9.5) + 14));
      if (mw < 32) break;
      shapes.push(`<rect class="av-card-badge-bg" x="${round1(mx)}" y="${round1(my)}" width="${round1(mw)}" height="16" rx="4"/>`);
      shapes.push(`<text class="av-card-badge av-mono" x="${round1(mx + 6)}" y="${round1(my + 8)}" dy="0.35em" font-size="9.5">${escapeXml(truncateMonoText(mText, mw - 12, 9.5))}</text>`);
      mx += mw + 5;
    }
  }

  shapes.push(renderNodeMicroIndicators(node));
  if (change !== 'unchanged') {
    shapes.push(renderDiffPill(change, x + w, y));
  }

  return `<g class="av-node av-node-${escapeXml(nodeKind)} av-role-${role} av-change-${change}" data-node-id="${escapeXml(node.id)}" data-role="${role}" data-change="${change}"${interactiveAttrs} aria-label="${escapeXml(node.label || node.id)}">\n    ${shapes.join('\n    ')}\n  </g>`;
}

function renderErdNode(node, prefix, clipIdx, standalone = false) {
  const role = normalizeRole(node.role);
  const change = normalizeChange(node.change);
  const x = num(node.x);
  const y = num(node.y);
  const w = Math.max(140, num(node.width, 220));
  const h = Math.max(54, num(node.height, 120));
  const fields = Array.isArray(node.fields) ? node.fields : [];
  const clipId = `${prefix}clip-erd${clipIdx}`;
  const hasSub = Boolean(node.sublabel && String(node.sublabel).trim());
  const headerH = fields.length > 0 ? (hasSub ? 42 : 34) : h;

  const parts = [];
  parts.push(`<defs><clipPath id="${clipId}"><rect x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="${round1(h)}" rx="8"/></clipPath></defs>`);
  parts.push(`<rect class="av-node-card" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="${round1(h)}" rx="8"/>`);
  parts.push(`<rect class="av-node-header" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="${round1(headerH)}" clip-path="url(#${clipId})"/>`);
  parts.push(`<rect class="av-node-accent" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="3" clip-path="url(#${clipId})"/>`);

  // Header title
  const titleY = hasSub ? y + 16 : y + headerH / 2 + 1;
  parts.push(`<text class="av-node-label" x="${round1(x + 12)}" y="${round1(titleY)}" dy="0.35em">${escapeXml(truncateText(node.label || node.id, w - 34, 13))}</text>`);
  if (hasSub) {
    parts.push(`<text class="av-node-sub" x="${round1(x + 12)}" y="${round1(y + 31)}" dy="0.35em">${escapeXml(truncateText(node.sublabel, w - 24, 10.5))}</text>`);
  }

  if (fields.length > 0) {
    parts.push(`<line class="av-erd-divider" x1="${round1(x)}" y1="${round1(y + headerH)}" x2="${round1(x + w)}" y2="${round1(y + headerH)}"/>`);
    const availH = Math.max(20, h - headerH - 4);
    const rowH = Math.max(18, Math.min(24, availH / fields.length));
    const maxRows = Math.max(1, Math.floor(availH / rowH));

    for (let i = 0; i < Math.min(fields.length, maxRows); i++) {
      const f = fields[i];
      const ry = y + headerH + i * rowH;
      if (i % 2 === 1) {
        parts.push(`<rect class="av-erd-row-alt" x="${round1(x + 1)}" y="${round1(ry)}" width="${round1(w - 2)}" height="${round1(rowH)}" clip-path="url(#${clipId})"/>`);
      }
      const key = String(f.key || '').toUpperCase();
      let nameX = x + 12;
      if (key === 'PK' || key === 'FK' || key === 'UK') {
        const cls = key.toLowerCase();
        parts.push(`<rect class="av-key-${cls}-bg" x="${round1(x + 10)}" y="${round1(ry + (rowH - 14) / 2)}" width="24" height="14" rx="3"/>`);
        parts.push(`<text class="av-key-${cls}-text av-mono" x="${round1(x + 22)}" y="${round1(ry + rowH / 2)}" dy="0.35em" text-anchor="middle">${key}</text>`);
        nameX = x + 40;
      }
      const typeStr = String(f.type || '');
      const typeMaxW = Math.min(w * 0.42, Math.max(36, estimateTextPx(typeStr, 10.5) + 4));
      const nameMaxW = Math.max(30, x + w - nameX - typeMaxW - 14);
      parts.push(`<text class="av-erd-col av-mono" x="${round1(nameX)}" y="${round1(ry + rowH / 2)}" dy="0.35em">${escapeXml(truncateText(f.name || '', nameMaxW, 11))}</text>`);
      if (typeStr) {
        parts.push(`<text class="av-erd-type av-mono" x="${round1(x + w - 10)}" y="${round1(ry + rowH / 2)}" dy="0.35em" text-anchor="end">${escapeXml(truncateText(typeStr, typeMaxW, 10.5))}</text>`);
      }
    }
    if (fields.length > maxRows) {
      parts.push(`<text class="av-erd-type av-mono" x="${round1(x + w / 2)}" y="${round1(y + h - 8)}" dy="0.35em" text-anchor="middle">+${fields.length - maxRows} 列</text>`);
    }
  }

  parts.push(renderNodeMicroIndicators(node));
  if (change !== 'unchanged') parts.push(renderDiffPill(change, x + w, y));

  const interactiveAttrs = standalone ? '' : ' tabindex="0" role="button"';
  return `<g class="av-node av-node-erd av-role-${role} av-change-${change}" data-node-id="${escapeXml(node.id)}" data-role="${role}" data-change="${change}"${interactiveAttrs} aria-label="${escapeXml(node.label || node.id)}">\n    ${parts.join('\n    ')}\n  </g>`;
}

function renderClassNode(node, prefix, clipIdx, standalone = false) {
  const role = normalizeRole(node.role);
  const change = normalizeChange(node.change);
  const x = num(node.x);
  const y = num(node.y);
  const w = Math.max(140, num(node.width, 210));
  const h = Math.max(60, num(node.height, 120));
  const fields = Array.isArray(node.fields) ? node.fields : [];
  const methods = Array.isArray(node.methods) ? node.methods : [];
  const clipId = `${prefix}clip-cls${clipIdx}`;
  const stereotype = node.kind && !['class', 'default'].includes(String(node.kind).toLowerCase())
    ? `«${node.kind}»`
    : (node.sublabel ? `«${node.sublabel}»` : '');
  const headerH = stereotype ? 44 : 34;

  const parts = [];
  parts.push(`<defs><clipPath id="${clipId}"><rect x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="${round1(h)}" rx="8"/></clipPath></defs>`);
  parts.push(`<rect class="av-node-card" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="${round1(h)}" rx="8"/>`);
  parts.push(`<rect class="av-node-header" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="${round1(Math.min(headerH, h))}" clip-path="url(#${clipId})"/>`);
  parts.push(`<rect class="av-node-accent" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="3" clip-path="url(#${clipId})"/>`);

  if (stereotype) {
    parts.push(`<text class="av-node-meta av-mono" x="${round1(x + w / 2)}" y="${round1(y + 14)}" dy="0.35em" text-anchor="middle">${escapeXml(truncateText(stereotype, w - 24, 10))}</text>`);
    parts.push(`<text class="av-node-label" x="${round1(x + w / 2)}" y="${round1(y + 30)}" dy="0.35em" text-anchor="middle">${escapeXml(truncateText(node.label || node.id, w - 24, 13))}</text>`);
  } else {
    parts.push(`<text class="av-node-label" x="${round1(x + w / 2)}" y="${round1(y + headerH / 2 + 1)}" dy="0.35em" text-anchor="middle">${escapeXml(truncateText(node.label || node.id, w - 24, 13))}</text>`);
  }

  let cy = y + headerH;
  const remainingH = Math.max(0, y + h - cy - 4);
  const totalItems = fields.length + methods.length;
  const rowH = totalItems > 0 ? Math.max(16, Math.min(21, remainingH / totalItems)) : 18;

  if (fields.length > 0 && cy < y + h - 8) {
    parts.push(`<line class="av-erd-divider" x1="${round1(x)}" y1="${round1(cy)}" x2="${round1(x + w)}" y2="${round1(cy)}"/>`);
    for (const f of fields) {
      if (cy + rowH > y + h - 2) break;
      const line = typeof f === 'string'
        ? f
        : `${f.key ? `[${f.key}] ` : '+ '}${f.name || ''}${f.type ? `: ${f.type}` : ''}`;
      parts.push(`<text class="av-erd-col av-mono" x="${round1(x + 10)}" y="${round1(cy + rowH / 2)}" dy="0.35em">${escapeXml(truncateText(line, w - 20, 10.5))}</text>`);
      cy += rowH;
    }
  }
  if (methods.length > 0 && cy < y + h - 8) {
    parts.push(`<line class="av-erd-divider" x1="${round1(x)}" y1="${round1(cy)}" x2="${round1(x + w)}" y2="${round1(cy)}"/>`);
    for (const m of methods) {
      if (cy + rowH > y + h - 2) break;
      const line = typeof m === 'string' ? m : `${m.name || ''}()`;
      parts.push(`<text class="av-erd-col av-mono" x="${round1(x + 10)}" y="${round1(cy + rowH / 2)}" dy="0.35em">${escapeXml(truncateText(line, w - 20, 10.5))}</text>`);
      cy += rowH;
    }
  }

  parts.push(renderNodeMicroIndicators(node));
  if (change !== 'unchanged') parts.push(renderDiffPill(change, x + w, y));

  const interactiveAttrs = standalone ? '' : ' tabindex="0" role="button"';
  return `<g class="av-node av-node-class av-role-${role} av-change-${change}" data-node-id="${escapeXml(node.id)}" data-role="${role}" data-change="${change}"${interactiveAttrs} aria-label="${escapeXml(node.label || node.id)}">\n    ${parts.join('\n    ')}\n  </g>`;
}

function renderWaterfallNode(node, sceneWidth, standalone = false, hasRowLane = false) {
  const role = normalizeRole(node.role);
  const change = normalizeChange(node.change);
  const x = num(node.x);
  const y = num(node.y);
  const w = Math.max(8, num(node.width, 80));
  const h = Math.max(22, num(node.height, 28));
  const durStr = Number.isFinite(node.durationMs) ? formatDurationMs(node.durationMs) : (node.sublabel || '');
  const barText = hasRowLane
    ? (durStr || node.label || node.id)
    : (durStr ? `${node.label || node.id} (${durStr})` : (node.label || node.id));
  const ariaLabel = durStr ? `${node.label || node.id} (${durStr})` : (node.label || node.id);

  const parts = [];
  parts.push(`<rect class="av-node-card av-span-bar" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="${round1(h)}" rx="5"/>`);
  parts.push(`<rect class="av-node-accent" x="${round1(x)}" y="${round1(y)}" width="${round1(Math.min(4, w))}" height="${round1(h)}" rx="2"/>`);

  const textPx = estimateTextPx(barText, 11);
  if (w >= textPx + 16) {
    parts.push(`<text class="av-node-label av-mono" font-size="11" x="${round1(x + 9)}" y="${round1(y + h / 2)}" dy="0.35em">${escapeXml(barText)}</text>`);
  } else if (x + w + textPx + 14 <= sceneWidth) {
    parts.push(`<text class="av-node-label av-mono" font-size="11" x="${round1(x + w + 8)}" y="${round1(y + h / 2)}" dy="0.35em">${escapeXml(barText)}</text>`);
  } else {
    parts.push(`<text class="av-node-label av-mono" font-size="11" x="${round1(Math.max(8, x - 8))}" y="${round1(y + h / 2)}" dy="0.35em" text-anchor="end">${escapeXml(truncateText(barText, Math.max(40, x - 16), 11))}</text>`);
  }

  if (change !== 'unchanged') parts.push(renderDiffPill(change, x + w, y));

  const interactiveAttrs = standalone ? '' : ' tabindex="0" role="button"';
  return `<g class="av-node av-node-span av-role-${role} av-change-${change}" data-node-id="${escapeXml(node.id)}" data-role="${role}" data-change="${change}"${interactiveAttrs} aria-label="${escapeXml(ariaLabel)}">\n    ${parts.join('\n    ')}\n  </g>`;
}

function renderLanes(lanes, diagramKind, nodeDepthByRowId = null) {
  if (!Array.isArray(lanes) || lanes.length === 0) return '';
  return lanes.map((lane, idx) => {
    const role = normalizeRole(lane.role);
    const x = num(lane.x);
    const y = num(lane.y);
    const w = Math.max(40, num(lane.width, 200));
    const h = Math.max(30, num(lane.height, 100));
    const isHorizontal = lane.orientation
      ? lane.orientation === 'horizontal'
      : (w > h * 1.15 || diagramKind === 'waterfall');
    const altClass = idx % 2 === 1 ? ' av-lane-band-alt' : '';
    const parts = [];
    parts.push(`<rect class="av-lane-band${altClass}" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="${round1(h)}" rx="8"/>`);
    if (isHorizontal) {
      const depth = nodeDepthByRowId ? (nodeDepthByRowId.get(lane.id) || 0) : 0;
      const stripW = Math.min(260, Math.max(28, Math.ceil(estimateTextPx(lane.label || lane.id, 11.5) + 24)));
      if (diagramKind === 'waterfall') {
        const indent = depth * 14;
        parts.push(`<rect class="av-lane-accent" x="${round1(x)}" y="${round1(y)}" width="3" height="${round1(h)}" rx="1.5"/>`);
        parts.push(`<text class="av-lane-title" x="${round1(x + 12 + indent)}" y="${round1(y + h / 2)}" dy="0.35em">${escapeXml(truncateText(lane.label || lane.id, Math.max(80, stripW), 11.5))}</text>`);
      } else {
        parts.push(`<rect class="av-lane-header" x="${round1(x + 6)}" y="${round1(y + 6)}" width="${round1(stripW)}" height="22" rx="6"/>`);
        parts.push(`<circle class="av-lane-accent" cx="${round1(x + 16)}" cy="${round1(y + 17)}" r="3.2"/>`);
        parts.push(`<text class="av-lane-title" x="${round1(x + 25)}" y="${round1(y + 17)}" dy="0.35em">${escapeXml(truncateText(lane.label || lane.id, stripW - 24, 11.5))}</text>`);
      }
    } else {
      parts.push(`<rect class="av-lane-header" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="30" rx="8"/>`);
      parts.push(`<rect class="av-lane-accent" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="3" rx="1.5"/>`);
      parts.push(`<text class="av-lane-title" x="${round1(x + w / 2)}" y="${round1(y + 16)}" dy="0.35em" text-anchor="middle">${escapeXml(truncateText(lane.label || lane.id, w - 16, 11.5))}</text>`);
    }
    return `<g class="av-lane av-role-${role}" data-lane-id="${escapeXml(lane.id)}">\n    ${parts.join('\n    ')}\n  </g>`;
  }).join('\n  ');
}

function renderGroups(groups) {
  if (!Array.isArray(groups) || groups.length === 0) return '';
  const sorted = [...groups].sort((a, b) => num(a.depth, 0) - num(b.depth, 0));
  return sorted.map((g) => {
    const role = normalizeRole(g.role);
    const change = normalizeChange(g.change);
    const x = num(g.x);
    const y = num(g.y);
    const w = Math.max(60, num(g.width, 200));
    const h = Math.max(40, num(g.height, 120));
    const label = String(g.label || g.id || '');
    const pillW = Math.min(w - 20, Math.max(54, Math.ceil(estimateTextPx(label, 11) + 26)));
    const dash = num(g.depth, 0) > 0 ? ' stroke-dasharray="6 4"' : '';
    const parts = [
      `<rect class="av-group-box" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="${round1(h)}" rx="12"${dash}/>`,
      `<rect class="av-group-pill" x="${round1(x + 10)}" y="${round1(y + 8)}" width="${round1(pillW)}" height="22" rx="6"/>`,
      `<circle cx="${round1(x + 20)}" cy="${round1(y + 19)}" r="3.2" fill="var(--av-role-${role})"/>`,
      `<text class="av-group-title" x="${round1(x + 29)}" y="${round1(y + 19)}" dy="0.35em">${escapeXml(truncateText(label, pillW - 24, 11))}</text>`,
    ];
    if (change !== 'unchanged') parts.push(renderDiffPill(change, x + w, y));
    return `<g class="av-group av-role-${role} av-change-${change}" data-group-id="${escapeXml(g.id)}" data-role="${role}" data-change="${change}">\n    ${parts.join('\n    ')}\n  </g>`;
  }).join('\n  ');
}

function renderSequenceBackdrop(scene, bounds) {
  const nodes = scene.nodes || [];
  const edges = scene.edges || [];
  const blocks = scene.blocks || [];
  let maxY = 0;
  for (const n of nodes) maxY = Math.max(maxY, num(n.y) + num(n.height) + 60);
  for (const e of edges) {
    for (const pt of e.points || []) maxY = Math.max(maxY, num(pt.y) + 32);
  }
  for (const b of blocks) maxY = Math.max(maxY, num(b.y) + num(b.height) + 24);
  const lifelineBottom = Math.min(bounds.height - 14, Math.max(maxY, bounds.height - 28));

  const parts = [];
  // 1. Lifelines
  for (const n of nodes) {
    const cx = num(n.x) + num(n.width, 130) / 2;
    const topY = num(n.y) + num(n.height, 48);
    parts.push(
      `<line class="av-lifeline" x1="${round1(cx)}" y1="${round1(topY)}" x2="${round1(cx)}" y2="${round1(lifelineBottom)}" data-lifeline-for="${escapeXml(n.id)}"/>`,
    );
    parts.push(
      `<line class="av-erd-divider" x1="${round1(cx - 10)}" y1="${round1(lifelineBottom)}" x2="${round1(cx + 10)}" y2="${round1(lifelineBottom)}"/>`,
    );
  }

  // 2. Combined fragments (alt / loop / opt)
  for (const b of blocks) {
    const kindText = String(b.kind || 'alt').toUpperCase();
    const x = num(b.x);
    const y = num(b.y);
    const w = Math.max(80, num(b.width, 200));
    const h = Math.max(44, num(b.height, 90));
    const tabW = Math.max(46, Math.ceil(estimateTextPx(kindText, 10) + 18));
    const tabH = 20;
    const tabPath = `M ${round1(x)} ${round1(y)} H ${round1(x + tabW)} L ${round1(x + tabW - 7)} ${round1(y + tabH)} H ${round1(x)} Z`;
    parts.push(
      `<g class="av-block av-block-${escapeXml(String(b.kind || 'alt').toLowerCase())}">`
      + `<rect class="av-block-box" x="${round1(x)}" y="${round1(y)}" width="${round1(w)}" height="${round1(h)}" rx="6"/>`
      + `<path class="av-block-tab" d="${tabPath}"/>`
      + `<text class="av-block-kind av-mono" x="${round1(x + 8)}" y="${round1(y + tabH / 2)}" dy="0.35em">${escapeXml(kindText)}</text>`
      + (b.label ? `<text class="av-block-label" x="${round1(x + tabW + 8)}" y="${round1(y + tabH / 2)}" dy="0.35em">[${escapeXml(truncateText(b.label, w - tabW - 18, 11))}]</text>` : '')
      + `</g>`,
    );
  }

  // 3. Activation bars derived from message Y spans per target participant
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const intervals = new Map();
  edges.forEach((e) => {
    const pts = e.points || [];
    const y = pts.length > 0 ? num(pts[0].y) : null;
    if (y === null || !e.to || !nodeMap.has(e.to)) return;
    if (!intervals.has(e.to)) intervals.set(e.to, []);
    intervals.get(e.to).push(y);
  });
  for (const [nodeId, ys] of intervals.entries()) {
    const n = nodeMap.get(nodeId);
    const cx = num(n.x) + num(n.width, 130) / 2;
    const role = normalizeRole(n.role);
    const sortedYs = [...ys].sort((a, b) => a - b);
    const yStart = Math.max(num(n.y) + num(n.height, 48) + 6, sortedYs[0] - 8);
    const yEnd = Math.min(lifelineBottom - 6, sortedYs[sortedYs.length - 1] + 14);
    if (yEnd > yStart + 6) {
      parts.push(
        `<rect class="av-activation" x="${round1(cx - 5)}" y="${round1(yStart)}" width="10" height="${round1(yEnd - yStart)}" rx="3" style="fill:var(--av-role-${role}-bg-strong);stroke:var(--av-role-${role});"/>`,
      );
    }
  }

  return `<g class="av-sequence-layer">\n    ${parts.join('\n    ')}\n  </g>`;
}

function renderTimelineBackdrop(scene, bounds) {
  const nodes = scene.nodes || [];
  if (nodes.length === 0) return '';
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, num(n.x));
    maxX = Math.max(maxX, num(n.x) + num(n.width, 120));
    minY = Math.min(minY, num(n.y));
    maxY = Math.max(maxY, num(n.y) + num(n.height, 60));
  }
  const horizontal = (maxX - minX) >= (maxY - minY) * 0.85;
  const parts = [];

  if (horizontal) {
    // When horizontal swimlanes exist (e.g. viz-core timeline layout), place the clock spine cleanly above the top lane.
    const lanes = Array.isArray(scene.lanes) ? scene.lanes : [];
    const ys = nodes.map((n) => num(n.y) + num(n.height, 60) / 2);
    const midY = (Math.min(...ys) + Math.max(...ys)) / 2;
    const spreadY = Math.max(...ys) - Math.min(...ys);
    const axisY = lanes.length > 0
      ? Math.max(18, Math.min(...lanes.map((l) => num(l.y))) - 20)
      : (spreadY > 60 ? midY : Math.max(20, minY - 22));
    const x1 = Math.max(20, minX - 18);
    const x2 = Math.min(bounds.width - 20, maxX + 18);
    parts.push(`<line class="av-axis-line" x1="${round1(x1)}" y1="${round1(axisY)}" x2="${round1(x2)}" y2="${round1(axisY)}"/>`);
    parts.push(`<polygon points="${round1(x2 + 6)},${round1(axisY)} ${round1(x2 - 2)},${round1(axisY - 4)} ${round1(x2 - 2)},${round1(axisY + 4)}" fill="var(--av-border-soft)"/>`);
    for (const n of nodes) {
      const cx = num(n.x) + num(n.width, 120) / 2;
      const role = normalizeRole(n.role);
      const nodeCenterY = num(n.y) + num(n.height, 60) / 2;
      const targetY = nodeCenterY >= axisY ? num(n.y) : num(n.y) + num(n.height, 60);
      parts.push(`<line x1="${round1(cx)}" y1="${round1(axisY)}" x2="${round1(cx)}" y2="${round1(targetY)}" stroke="var(--av-role-${role}-border)" stroke-width="1.25"${lanes.length > 0 ? ' stroke-dasharray="3 3"' : ''}/>`);
      parts.push(`<circle cx="${round1(cx)}" cy="${round1(axisY)}" r="5.5" fill="var(--av-card-bg)" stroke="var(--av-role-${role})" stroke-width="2"/>`);
      parts.push(`<circle cx="${round1(cx)}" cy="${round1(axisY)}" r="2.2" fill="var(--av-role-${role})"/>`);
    }
  } else {
    const axisX = Math.max(28, minX - 24);
    const y1 = Math.max(20, minY - 14);
    const y2 = Math.min(bounds.height - 20, maxY + 14);
    parts.push(`<line class="av-axis-line" x1="${round1(axisX)}" y1="${round1(y1)}" x2="${round1(axisX)}" y2="${round1(y2)}"/>`);
    for (const n of nodes) {
      const cy = num(n.y) + num(n.height, 60) / 2;
      const role = normalizeRole(n.role);
      parts.push(`<line x1="${round1(axisX)}" y1="${round1(cy)}" x2="${round1(num(n.x))}" y2="${round1(cy)}" stroke="var(--av-role-${role}-border)" stroke-width="1.5"/>`);
      parts.push(`<circle cx="${round1(axisX)}" cy="${round1(cy)}" r="5.5" fill="var(--av-card-bg)" stroke="var(--av-role-${role})" stroke-width="2"/>`);
    }
  }

  return `<g class="av-timeline-axis">\n    ${parts.join('\n    ')}\n  </g>`;
}

function renderWaterfallBackdrop(scene, bounds) {
  const nodes = scene.nodes || [];
  if (nodes.length === 0) return '';
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let minStart = Infinity, maxEnd = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, num(n.x));
    maxX = Math.max(maxX, num(n.x) + num(n.width, 60));
    minY = Math.min(minY, num(n.y));
    maxY = Math.max(maxY, num(n.y) + num(n.height, 28));
    if (Number.isFinite(n.startMs)) {
      minStart = Math.min(minStart, n.startMs);
      maxEnd = Math.max(maxEnd, n.startMs + num(n.durationMs, 0));
    }
  }

  // Prefer explicit true-scale timeAxis metadata from layout engine so narrow span visual min-widths
  // never stretch or skew the rendered time axis.
  const ta = scene.meta?.timeAxis;
  const wf = scene.meta?.waterfall;
  let axisX = minX;
  let spanX = Math.max(120, maxX - minX);
  if (ta && Number.isFinite(ta.axisStartX) && Number.isFinite(ta.axisWidth) && ta.axisWidth > 0) {
    axisX = ta.axisStartX;
    spanX = ta.axisWidth;
    if (Number.isFinite(ta.minMs)) minStart = ta.minMs;
    if (Number.isFinite(ta.maxMs)) maxEnd = ta.maxMs;
  } else if (wf && Number.isFinite(wf.trackLeft) && Number.isFinite(wf.trackWidth) && wf.trackWidth > 0) {
    axisX = wf.trackLeft;
    spanX = wf.trackWidth;
    if (Number.isFinite(wf.minStartMs)) minStart = wf.minStartMs;
    if (Number.isFinite(wf.maxEndMs)) maxEnd = wf.maxEndMs;
  }

  const hasClock = Number.isFinite(minStart) && Number.isFinite(maxEnd) && maxEnd > minStart;
  const topY = Math.max(16, minY - 18);
  const bottomY = Math.min(bounds.height - 12, maxY + 10);
  const parts = [];

  // Subtle zebra tracks when lanes are not explicitly supplied
  if (!scene.lanes || scene.lanes.length === 0) {
    nodes.forEach((n, idx) => {
      if (idx % 2 === 1) {
        parts.push(`<rect class="av-erd-row-alt" x="12" y="${round1(num(n.y) - 3)}" width="${round1(bounds.width - 24)}" height="${round1(num(n.height, 28) + 6)}" rx="4"/>`);
      }
    });
  }

  // 5 vertical time gridlines (0%, 25%, 50%, 75%, 100%)
  const ticks = 4;
  parts.push(`<line class="av-erd-divider" x1="${round1(axisX)}" y1="${round1(topY)}" x2="${round1(axisX + spanX)}" y2="${round1(topY)}"/>`);
  for (let i = 0; i <= ticks; i++) {
    const ratio = i / ticks;
    const tx = axisX + spanX * ratio;
    parts.push(`<line class="av-axis-grid" x1="${round1(tx)}" y1="${round1(topY)}" x2="${round1(tx)}" y2="${round1(bottomY)}"/>`);
    if (hasClock) {
      const val = minStart + (maxEnd - minStart) * ratio;
      const anchor = i === 0 ? 'start' : i === ticks ? 'end' : 'middle';
      parts.push(`<text class="av-axis-tick av-mono" x="${round1(tx)}" y="${round1(Math.max(10, topY - 5))}" text-anchor="${anchor}">${escapeXml(formatDurationMs(val))}</text>`);
    }
  }

  return `<g class="av-waterfall-grid">\n    ${parts.join('\n    ')}\n  </g>`;
}

function rectsOverlap(a, b, pad = 2) {
  return !(
    a.x + a.width + pad <= b.x
    || b.x + b.width + pad <= a.x
    || a.y + a.height + pad <= b.y
    || b.y + b.height + pad <= a.y
  );
}

function computeEdgeLabelBox(edge, rawPoints, diagramKind) {
  const labelText = String(edge.label || '').trim();
  if (!labelText) return null;
  if (edge.labelPos && Number.isFinite(edge.labelPos.x) && Number.isFinite(edge.labelPos.y)) {
    const lw = Math.max(num(edge.labelPos.width, 0), Math.ceil(estimateTextPx(labelText, 10.5) + 14));
    const lh = Math.max(num(edge.labelPos.height, 20), 20);
    const lx = edge.labelPos.x + (num(edge.labelPos.width, 0) > 0 ? edge.labelPos.width / 2 : 0);
    const ly = edge.labelPos.y + (num(edge.labelPos.height, 0) > 0 ? edge.labelPos.height / 2 : 0);
    return { text: labelText, lx, ly, lw, lh, x: lx - lw / 2, y: ly - lh / 2, width: lw, height: lh };
  }
  const mid = polylineMidpoint(rawPoints);
  const lw = Math.ceil(estimateTextPx(labelText, 10.5) + 14);
  const lh = 20;
  const lx = mid.x;
  const ly = diagramKind === 'sequence' ? mid.y - 13 : mid.y;
  return { text: labelText, lx, ly, lw, lh, x: lx - lw / 2, y: ly - lh / 2, width: lw, height: lh };
}

function renderEdges(scene, nodeMap, prefix, standalone = false) {
  const edges = scene.edges || [];
  if (edges.length === 0) return '';
  const diagramKind = scene.kind || 'architecture';

  // Precompute obstacle rectangles (all entity/node cards + all edge label pills) for collision-free ERD cardinality badges
  const cardObstacles = [];
  if (diagramKind === 'erd') {
    for (const n of scene.nodes || []) {
      cardObstacles.push({
        x: num(n.x) - 3,
        y: num(n.y) - 3,
        width: Math.max(40, num(n.width, 160)) + 6,
        height: Math.max(32, num(n.height, 60)) + 6,
      });
    }
    for (const e of edges) {
      const pts = Array.isArray(e.points) && e.points.length >= 2 ? e.points : fallbackEdgePoints(e, nodeMap);
      const lb = computeEdgeLabelBox(e, pts, diagramKind);
      if (lb) cardObstacles.push({ x: lb.x - 2, y: lb.y - 2, width: lb.width + 4, height: lb.height + 4 });
    }
  }

  return edges.map((edge, idx) => {
    const role = edge.role ? normalizeRole(edge.role) : null;
    const change = normalizeChange(edge.change);
    const isReturn = Boolean(edge.isReturn || edge.return);
    const isAsync = Boolean(edge.async);
    const style = edge.style || (isReturn ? 'dashed' : 'solid');
    const directed = edge.directed !== false;
    const edgeId = edge.id || `e-${idx}`;

    const rawPoints = Array.isArray(edge.points) && edge.points.length >= 2
      ? edge.points
      : fallbackEdgePoints(edge, nodeMap);

    let d;
    if (edge.from && edge.from === edge.to && (!edge.points || edge.points.length <= 2)) {
      const selfNode = nodeMap.get(edge.from);
      d = selfNode
        ? buildSelfLoopPath(selfNode, diagramKind, rawPoints[0]?.y)
        : buildRoundedPolylinePath(rawPoints, 10);
    } else if (diagramKind === 'tree') {
      d = buildTreeCurvePath(rawPoints);
    } else if (diagramKind === 'sequence') {
      d = buildRoundedPolylinePath(rawPoints, 4);
    } else {
      d = buildRoundedPolylinePath(rawPoints, 10);
    }

    if (!d) return '';

    const markerColorKey = change !== 'unchanged' ? change : (role || 'edge');
    const isInherit = diagramKind === 'class'
      && (edge.kind === 'inherit' || /\b(extends|implements)\b|继承|实现/i.test(String(edge.label || '')));

    let markerEnd = '';
    if (directed) {
      if (isInherit) {
        markerEnd = ` marker-end="url(#${prefix}inherit-${markerColorKey})"`;
      } else if (isReturn || isAsync) {
        markerEnd = ` marker-end="url(#${prefix}open-${markerColorKey})"`;
      } else {
        markerEnd = ` marker-end="url(#${prefix}arrow-${markerColorKey})"`;
      }
    }
    const markerStart = diagramKind === 'dataflow'
      ? ` marker-start="url(#${prefix}dot-${markerColorKey})"`
      : '';

    let dashAttr = '';
    if (style === 'dashed') dashAttr = ' stroke-dasharray="6 4"';
    else if (style === 'dotted') dashAttr = ' stroke-dasharray="2.5 3.5"';

    const strokeW = diagramKind === 'dataflow' ? ' stroke-width="2"' : diagramKind === 'waterfall' ? ' stroke-width="1.25"' : '';
    const parts = [];
    parts.push(`<path class="av-edge-path" d="${d}"${dashAttr}${strokeW}${markerStart}${markerEnd}/>`);
    // Hidden flow overlay path animated only when viewer Live mode is toggled on (stripped in canonical export)
    if (directed && !standalone) {
      parts.push(`<path class="av-edge-flow" d="${d}" data-av-transient="1"/>`);
    }

    // Sequence step number micro-badge
    if (diagramKind === 'sequence' && rawPoints.length >= 2) {
      const p0 = rawPoints[0];
      const p1 = rawPoints[rawPoints.length - 1];
      const dir = p1.x >= p0.x ? 1 : -1;
      const bx = p0.x + dir * 16;
      const by = p0.y - 12;
      parts.push(`<circle class="av-card-badge-bg" cx="${round1(bx)}" cy="${round1(by)}" r="7.5"/>`);
      parts.push(`<text class="av-card-badge av-mono" x="${round1(bx)}" y="${round1(by)}" dy="0.35em" text-anchor="middle" font-size="9">${idx + 1}</text>`);
    }

    // ERD cardinality badges at start and end of connector (guaranteed clear of entity cards & edge labels)
    if (diagramKind === 'erd' && Array.isArray(edge.cardinality) && rawPoints.length >= 2) {
      const [cStart, cEnd] = edge.cardinality;
      const placeCard = (ptA, ptB, text) => {
        if (!text) return;
        const dx = ptB.x - ptA.x;
        const dy = ptB.y - ptA.y;
        const ch = 16;
        const cw = Math.max(22, Math.ceil(estimateMonoTextPx(text, 10) + 12));
        const candidates = [];

        if (Math.abs(dx) >= Math.abs(dy)) {
          const signX = dx >= 0 ? 1 : -1;
          const baseOffX = cw / 2 + 6;
          const stepY1 = ch / 2 + 6;
          const stepY2 = ch + 14;
          candidates.push(
            { cx: ptA.x + signX * baseOffX, cy: ptA.y - stepY1 },
            { cx: ptA.x + signX * baseOffX, cy: ptA.y + stepY1 },
            { cx: ptA.x + signX * baseOffX, cy: ptA.y - stepY2 },
            { cx: ptA.x + signX * baseOffX, cy: ptA.y + stepY2 },
            { cx: ptA.x + signX * (baseOffX + 14), cy: ptA.y - stepY1 },
            { cx: ptA.x + signX * (baseOffX + 14), cy: ptA.y + stepY1 },
          );
        } else {
          const signY = dy >= 0 ? 1 : -1;
          const baseOffY = Math.max(14, ch / 2 + 6);
          const stepX1 = cw / 2 + 6;
          candidates.push(
            { cx: ptA.x + stepX1, cy: ptA.y + signY * baseOffY },
            { cx: ptA.x - stepX1, cy: ptA.y + signY * baseOffY },
            { cx: ptA.x + stepX1, cy: ptA.y + signY * (baseOffY + 14) },
            { cx: ptA.x - stepX1, cy: ptA.y + signY * (baseOffY + 14) },
          );
        }

        let chosen = candidates[0];
        for (const cand of candidates) {
          const rect = { x: cand.cx - cw / 2, y: cand.cy - ch / 2, width: cw, height: ch };
          if (!cardObstacles.some((obs) => rectsOverlap(rect, obs, 1))) {
            chosen = cand;
            break;
          }
        }
        const finalRect = { x: chosen.cx - cw / 2, y: chosen.cy - ch / 2, width: cw, height: ch };
        cardObstacles.push(finalRect);
        parts.push(`<rect class="av-card-badge-bg" x="${round1(finalRect.x)}" y="${round1(finalRect.y)}" width="${cw}" height="${ch}" rx="4"/>`);
        parts.push(`<text class="av-card-badge av-mono" x="${round1(chosen.cx)}" y="${round1(chosen.cy)}" dy="0.35em" text-anchor="middle">${escapeXml(text)}</text>`);
      };
      placeCard(rawPoints[0], rawPoints[1], cStart);
      placeCard(rawPoints[rawPoints.length - 1], rawPoints[rawPoints.length - 2], cEnd);
    }

    // Edge label pill
    const labelBox = computeEdgeLabelBox(edge, rawPoints, diagramKind);
    if (labelBox) {
      parts.push(`<rect class="av-edge-label-bg" x="${round1(labelBox.x)}" y="${round1(labelBox.y)}" width="${round1(labelBox.lw)}" height="${round1(labelBox.lh)}" rx="6"/>`);
      parts.push(`<text class="av-edge-label" x="${round1(labelBox.lx)}" y="${round1(labelBox.ly)}" dy="0.35em" text-anchor="middle">${escapeXml(labelBox.text)}</text>`);
    }

    const roleClass = role ? ` av-role-${role}` : '';
    return `<g class="av-edge av-style-${escapeXml(style)}${roleClass} av-change-${change}" data-edge-id="${escapeXml(edgeId)}" data-from="${escapeXml(edge.from || '')}" data-to="${escapeXml(edge.to || '')}" data-role="${role || 'neutral'}" data-change="${change}">\n    ${parts.join('\n    ')}\n  </g>`;
  }).filter(Boolean).join('\n  ');
}

function renderLegendStrip(legend, width, y) {
  if (!Array.isArray(legend) || legend.length === 0) return '';
  const items = [];
  let cx = 20;
  for (const entry of legend) {
    const role = normalizeRole(entry.role);
    const label = String(entry.label || ROLE_LABELS[role] || role);
    const itemW = Math.ceil(estimateTextPx(label, 11) + 26);
    if (cx + itemW > width - 16) break;
    items.push(`<circle cx="${round1(cx + 5)}" cy="${round1(y + 16)}" r="4.5" fill="var(--av-role-${role})"/>`);
    items.push(`<text class="av-legend-text" x="${round1(cx + 15)}" y="${round1(y + 16)}" dy="0.35em">${escapeXml(label)}</text>`);
    cx += itemW + 8;
  }
  return `<g class="av-legend-layer">`
    + `<rect class="av-legend-bar" x="12" y="${round1(y)}" width="${round1(width - 24)}" height="32" rx="8"/>`
    + items.join('')
    + `</g>`;
}

/**
 * Render a normalized SceneGraph to clean canonical SVG.
 * @param {object} scene - SceneGraph produced by layoutDiagram()
 * @param {object} [options]
 * @param {string} [options.idPrefix='av-'] - unique prefix for SVG defs/clipPaths
 * @param {boolean} [options.standalone=false] - bake concrete theme colors, solid backdrop, header & legend
 * @param {'auto'|'light'|'dark'} [options.theme='auto'] - theme mode for standalone export
 * @param {object|null} [options.tokens=null] - concrete --pp-* tokens to bake
 * @param {boolean} [options.includeHeader] - override title header inclusion (defaults to standalone)
 * @param {boolean} [options.includeLegend] - override legend footer inclusion (defaults to standalone)
 */
export function renderSceneSvg(scene, options = {}) {
  const {
    idPrefix = 'av-',
    standalone = false,
    theme = 'auto',
    tokens = null,
    includeHeader = standalone,
    includeLegend = standalone,
  } = options;

  const kind = String(scene?.kind || 'architecture');
  const title = String(scene?.title || 'Anymux Diagram');
  const subtitle = String(scene?.subtitle || '');
  const bounds = computeSceneBounds(scene);
  const headerH = includeHeader ? (subtitle ? 58 : 40) : 0;
  const legendEntries = Array.isArray(scene?.legend) && scene.legend.length > 0
    ? scene.legend
    : (Array.isArray(scene?.meta?.legend) ? scene.meta.legend : []);
  const legendH = includeLegend && legendEntries.length > 0 ? 44 : 0;

  const totalW = bounds.width;
  const totalH = bounds.height + headerH + legendH;

  const nodes = Array.isArray(scene?.nodes) ? scene.nodes : [];
  const edges = Array.isArray(scene?.edges) ? scene.edges : [];
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const incomingCounts = new Map();
  for (const e of edges) {
    if (e.to) incomingCounts.set(e.to, (incomingCounts.get(e.to) || 0) + 1);
  }

  const layers = [];

  if (standalone) {
    layers.push(`<rect class="av-canvas-backdrop" x="0" y="0" width="${totalW}" height="${totalH}"/>`);
  }

  if (includeHeader) {
    layers.push(
      `<g class="av-header-layer">`
      + `<text class="av-header-title" x="20" y="26">${escapeXml(truncateText(title, totalW - 40, 16))}</text>`
      + (subtitle ? `<text class="av-header-sub" x="20" y="45">${escapeXml(truncateText(subtitle, totalW - 40, 12))}</text>` : '')
      + `</g>`,
    );
  }

  const sceneLayers = [];
  const laneIds = new Set((scene?.lanes || []).map((l) => l.id));
  const nodeDepthByRowId = new Map();
  for (const n of nodes) {
    if (Number.isFinite(n.depth)) nodeDepthByRowId.set(`row-${n.id}`, n.depth);
  }
  const lanesMarkup = renderLanes(scene?.lanes, kind, nodeDepthByRowId);
  if (lanesMarkup) sceneLayers.push(`<g class="av-lanes-layer">\n  ${lanesMarkup}\n  </g>`);

  const groupsMarkup = renderGroups(scene?.groups);
  if (groupsMarkup) sceneLayers.push(`<g class="av-groups-layer">\n  ${groupsMarkup}\n  </g>`);

  if (kind === 'sequence') {
    sceneLayers.push(renderSequenceBackdrop(scene, bounds));
  } else if (kind === 'timeline') {
    sceneLayers.push(renderTimelineBackdrop(scene, bounds));
  } else if (kind === 'waterfall') {
    sceneLayers.push(renderWaterfallBackdrop(scene, bounds));
  }

  // In sequence diagrams, render participants before messages or messages above lifelines.
  // Rendering edges BEFORE nodes keeps node cards crisp and uncrossed in graph types,
  // while in sequence diagrams messages sit below headers (never overlapping headers).
  const edgesMarkup = renderEdges(scene, nodeMap, idPrefix, standalone);
  const nodesMarkup = nodes.map((node, idx) => {
    if (kind === 'erd') return renderErdNode(node, idPrefix, idx, standalone);
    if (kind === 'class') return renderClassNode(node, idPrefix, idx, standalone);
    if (kind === 'waterfall') return renderWaterfallNode(node, bounds.width, standalone, laneIds.has(`row-${node.id}`));
    const isTreeRoot = kind === 'tree' && (node.depth === 0 || (!node.parentId && !incomingCounts.has(node.id)));
    return renderCardNode(node, kind, idPrefix, idx, { isTreeRoot, standalone });
  }).join('\n  ');

  if (kind === 'sequence') {
    if (nodesMarkup) sceneLayers.push(`<g class="av-nodes-layer">\n  ${nodesMarkup}\n  </g>`);
    if (edgesMarkup) sceneLayers.push(`<g class="av-edges-layer">\n  ${edgesMarkup}\n  </g>`);
  } else {
    if (edgesMarkup) sceneLayers.push(`<g class="av-edges-layer">\n  ${edgesMarkup}\n  </g>`);
    if (nodesMarkup) sceneLayers.push(`<g class="av-nodes-layer">\n  ${nodesMarkup}\n  </g>`);
  }

  const tx = round1(bounds.offsetX);
  const ty = round1(bounds.offsetY + headerH);
  const transformAttr = (tx !== 0 || ty !== 0) ? ` transform="translate(${tx},${ty})"` : '';
  layers.push(`<g class="av-scene-root"${transformAttr}>\n  ${sceneLayers.join('\n  ')}\n</g>`);

  if (includeLegend && legendEntries.length > 0) {
    layers.push(renderLegendStrip(legendEntries, totalW, bounds.height + headerH + 6));
  }

  const styleBlock = standalone
    ? `\n  <style data-av-style="canonical">\n${buildCanonicalSvgStyle({ theme, tokens })}\n  </style>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" class="av-svg av-kind-${escapeXml(kind)}" data-av-svg="canonical" data-diagram-kind="${escapeXml(kind)}" viewBox="0 0 ${totalW} ${totalH}" width="${totalW}" height="${totalH}" role="img" aria-label="${escapeXml(title)}">
  <title>${escapeXml(title)}</title>${styleBlock}
  <defs>
    ${buildMarkerDefs(idPrefix)}
  </defs>
  ${layers.join('\n  ')}
</svg>`;
}

const TRANSIENT_CLASSES = new Set([
  'av-dim',
  'av-focus',
  'av-reach',
  'av-route',
  'av-search-hit',
  'av-hidden',
  'av-live',
  'av-route-pick',
  'av-hover',
]);

function isDangerousSvgUrl(rawValue) {
  const decoded = String(rawValue ?? '')
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/[\x00-\x20]+/g, '');
  if (/^(?:javascript|vbscript):/i.test(decoded)) return true;
  if (/^data:/i.test(decoded) && !/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(decoded)) return true;
  return false;
}

function sanitizeSvgTagAttributes(attrSlice) {
  let out = '';
  let i = 0;
  const len = attrSlice.length;
  while (i < len) {
    const wsStart = i;
    while (i < len && /\s/.test(attrSlice[i])) i += 1;
    const ws = attrSlice.slice(wsStart, i);
    if (i >= len) {
      out += ws;
      break;
    }
    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(attrSlice[i])) i += 1;
    const name = attrSlice.slice(nameStart, i);
    if (!name) {
      i += 1;
      continue;
    }
    let valStart = i;
    while (i < len && /\s/.test(attrSlice[i])) i += 1;
    let rawVal = '';
    let hasValue = false;
    if (i < len && attrSlice[i] === '=') {
      hasValue = true;
      i += 1;
      while (i < len && /\s/.test(attrSlice[i])) i += 1;
      if (i < len && (attrSlice[i] === '"' || attrSlice[i] === "'")) {
        const quote = attrSlice[i];
        i += 1;
        const innerStart = i;
        while (i < len && attrSlice[i] !== quote) i += 1;
        rawVal = attrSlice.slice(innerStart, i);
        if (i < len && attrSlice[i] === quote) i += 1;
      } else {
        const innerStart = i;
        while (i < len && !/[\s>]/.test(attrSlice[i])) i += 1;
        rawVal = attrSlice.slice(innerStart, i);
      }
    } else {
      i = valStart;
    }

    const attrText = attrSlice.slice(nameStart, i);
    // Drop only real XML event handler attributes (never substrings inside another attribute's value)
    if (/^on[a-z0-9_-]+$/i.test(name)) continue;
    if (/^(?:xlink:)?(?:href|src)$/i.test(name) && hasValue && isDangerousSvgUrl(rawVal)) continue;
    out += ws + attrText;
  }
  return out;
}

function stripActiveSvgContent(svg) {
  let out = svg;
  // Strip active/embedded elements (<script>, <foreignObject>, <iframe>, <object>, <embed>)
  out = out.replace(/<(script|foreignObject|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  out = out.replace(/<(script|foreignObject|iframe|object|embed)\b[^>]*\/>/gi, '');
  // Parse each XML opening tag's attributes structurally so attribute values & text nodes
  // (e.g. `aria-label="status online=true"` or `<text>status online=true</text>`) are NEVER corrupted!
  out = out.replace(/<([a-zA-Z][\w:-]*)(\s(?:[^>"'/]|\/(?!>)|"[^"]*"|'[^']*')*)(\/?)>/g, (_full, tagName, attrs, selfClose) => {
    const cleanAttrs = sanitizeSvgTagAttributes(attrs);
    return `<${tagName}${cleanAttrs}${selfClose}>`;
  });
  return out;
}

/**
 * Expand every CSS custom property reference `var(--av-...)` across `<style>` and inline
 * attributes into concrete `#rrggbb` hex values so native SVG rasterizers (`resvg`, `rsvg-convert`)
 * and strict static `<img>` viewers render exact theme colors without black/transparent fallback.
 */
export function inlineSvgThemeVariables(svgString, { theme = 'light', tokens = null } = {}) {
  const concreteTheme = theme === 'dark' ? 'dark' : 'light';
  const { vars } = resolveThemePalette(tokens || concreteTheme);
  let out = String(svgString || '');

  // Strip @media (prefers-color-scheme: dark) block when baking a single concrete raster theme
  out = out.replace(/@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*\{[\s\S]*?\}\s*\}/gi, '');
  // Strip custom property declaration block (`svg.av-svg { --av-... }`) since references will be inlined
  out = out.replace(/svg\.av-svg\s*\{[^}]*--av-[^}]*\}\s*/g, '');

  // Expand all var(--av-name[, fallback]) references (both inside <style> and inline SVG attributes)
  out = out.replace(/var\(\s*(--av-[a-z0-9-]+)\s*(?:,\s*([^)]+))?\)/gi, (match, name, fallback) => {
    if (Object.prototype.hasOwnProperty.call(vars, name)) {
      return vars[name];
    }
    return fallback ? fallback.trim() : match;
  });

  // Ensure backdrop rect carries explicit concrete fill attribute for non-CSS rasterizers
  out = out.replace(
    /<rect\b([^>]*\bclass="[^"]*\bav-canvas-backdrop\b[^"]*"[^>]*?)\s*(\/?)>/i,
    (_tag, attrs, slash) => {
      const cleaned = attrs.replace(/\s+fill="[^"]*"/i, '');
      return `<rect${cleaned} fill="${vars['--av-bg']}"${slash}>`;
    },
  );
  return out;
}

/**
 * Clean an SVG string extracted from a live interactive viewer or HTML document
 * so exported static SVGs have zero viewer chrome, zero focus/dim/motion overlays,
 * zero active scripts/event handlers/foreignObject, and concrete baked theme colors.
 */
export function sanitizeSvgForExport(rawSvg, { theme = 'auto', tokens = null } = {}) {
  if (typeof rawSvg !== 'string' || !/<svg\b/i.test(rawSvg)) {
    throw new Error('Input does not contain a valid <svg> element');
  }
  let svg = stripActiveSvgContent(rawSvg.trim());

  // Remove any transient interactive overlay elements (edge flow overlays, route halos, etc.)
  svg = svg.replace(/<([a-zA-Z][\w:-]*)\b[^>]*\bdata-av-transient\s*=\s*(?:"1"|'1'|1)[^>]*\/>/g, '');
  svg = svg.replace(/<([a-zA-Z][\w:-]*)\b[^>]*\bdata-av-transient\s*=\s*(?:"1"|'1'|1)[^>]*>[\s\S]*?<\/\1>/g, '');
  svg = svg.replace(/<g\b[^>]*class="[^"]*\bav-transient-overlay\b[^"]*"[^>]*>[\s\S]*?<\/g>/g, '');

  // Strip transient interactive classes from all class attributes
  svg = svg.replace(/\bclass="([^"]*)"/g, (_, cls) => {
    const kept = cls.split(/\s+/).filter((c) => c && !TRANSIENT_CLASSES.has(c));
    return `class="${kept.join(' ')}"`;
  });

  // Strip interactive tabindex attributes
  svg = svg.replace(/\s+tabindex="[^"]*"/g, '');

  // Ensure xmlns is present on root <svg>
  if (!/<svg\b[^>]*\bxmlns=/i.test(svg)) {
    svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }

  // Strip inline viewport pan/zoom transform on root <svg> if any
  svg = svg.replace(/(<svg\b[^>]*?)\s+style="[^"]*"/i, '$1');

  // Remove any previous canonical style block to avoid duplication
  svg = svg.replace(/<style\b[^>]*data-av-style="canonical"[^>]*>[\s\S]*?<\/style>\s*/gi, '');

  // Inject baked canonical style + solid backdrop right after opening <svg ...>
  const styleBlock = `<style data-av-style="canonical">\n${buildCanonicalSvgStyle({ theme, tokens })}\n</style>`;
  const vbMatch = /viewBox="([^"]+)"/i.exec(svg);
  let backdrop = '';
  if (!/class="[^"]*\bav-canvas-backdrop\b/i.test(svg)) {
    const parts = vbMatch ? vbMatch[1].trim().split(/[\s,]+/).map(Number) : [0, 0, 800, 600];
    const [vx, vy, vw, vh] = parts.length === 4 && parts.every(Number.isFinite) ? parts : [0, 0, 800, 600];
    const fallbackBg = resolveThemePalette(tokens || (theme === 'dark' ? 'dark' : 'light')).vars['--av-bg'];
    backdrop = `<rect class="av-canvas-backdrop" x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="${fallbackBg}"/>`;
  }

  svg = svg.replace(/(<svg\b[^>]*>)/i, `$1\n  ${styleBlock}${backdrop ? `\n  ${backdrop}` : ''}`);
  return svg;
}
