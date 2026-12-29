// 3-stage validation gate for Anymux visualization IR & SceneGraph:
// 1) Schema & text/density budget validation (validateSpec)
// 2) Repository source citation & line-bound verification (verifySources)
// 3) Pure mathematical geometry collision & readability gate (checkGeometry)

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { validateSpec } from './schemas.js';
import { layoutDiagram, measureTextWidth, segmentIntersectsRect } from './layout/index.js';

// --- Stage 2: Repo Source Verification ---

function isInsideRoot(rootAbs, targetAbs) {
  const rel = path.relative(rootAbs, targetAbs);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function getGitShortCommit(repoRoot) {
  try {
    const out = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

function collectSourcesFromSpec(spec, prefix = '') {
  const entries = [];
  if (!spec || typeof spec !== 'object') return entries;

  const pushSources = (list, basePath) => {
    if (!Array.isArray(list)) return;
    list.forEach((src, i) => {
      if (src && typeof src === 'object') {
        entries.push({ source: src, path: `${basePath}[${i}]` });
      }
    });
  };

  if (spec.type === 'explainer') {
    const panels = Array.isArray(spec.panels) ? spec.panels : [];
    panels.forEach((panel, pIdx) => {
      const pPrefix = `${prefix}panels[${pIdx}]`;
      if (panel.kind === 'diagram' && panel.spec) {
        entries.push(...collectSourcesFromSpec(panel.spec, `${pPrefix}.spec.`));
      } else if (panel.kind === 'steps' || panel.kind === 'evidence') {
        (panel.items || []).forEach((item, iIdx) => {
          pushSources(item.sources, `${pPrefix}.items[${iIdx}].sources`);
        });
      } else if (panel.kind === 'diff-summary') {
        (panel.files || []).forEach((f, fIdx) => {
          pushSources(f.sources, `${pPrefix}.files[${fIdx}].sources`);
          if (f.status !== 'removed' && f.path) {
            entries.push({
              source: { file: f.path, lines: f.lines },
              path: `${pPrefix}.files[${fIdx}]`,
            });
          }
        });
      }
    });
    return entries;
  }

  (spec.nodes || []).forEach((n, idx) => {
    pushSources(n.sources, `${prefix}nodes[${idx}].sources`);
  });
  (spec.edges || []).forEach((e, idx) => {
    pushSources(e.sources, `${prefix}edges[${idx}].sources`);
  });
  return entries;
}

export function verifySources(spec, repoRoot) {
  const errors = [];
  const warnings = [];
  const verifiedAt = new Date().toISOString();

  if (!repoRoot || typeof repoRoot !== 'string') {
    return {
      ok: false,
      checked: 0,
      errors: [{
        code: 'INVALID_REPO_ROOT',
        path: 'repoRoot',
        message: 'repoRoot 必须是有效的本地目录路径',
        hint: '传入 --repo-root <dir> 指向项目根目录。',
      }],
      warnings,
      provenance: { commit: null, repoRoot: '', verifiedAt },
    };
  }

  const rootAbs = path.resolve(repoRoot);
  let rootReal = rootAbs;
  try {
    const st = fs.statSync(rootAbs);
    if (!st.isDirectory()) {
      return {
        ok: false,
        checked: 0,
        errors: [{
          code: 'INVALID_REPO_ROOT',
          path: 'repoRoot',
          message: `repoRoot 不是目录：${rootAbs}`,
          hint: '确认 --repo-root 指向已存在的仓库根目录。',
        }],
        warnings,
        provenance: { commit: null, repoRoot: rootAbs, verifiedAt },
      };
    }
    rootReal = fs.realpathSync(rootAbs);
  } catch {
    return {
      ok: false,
      checked: 0,
      errors: [{
        code: 'INVALID_REPO_ROOT',
        path: 'repoRoot',
        message: `repoRoot 不存在或无法访问：${rootAbs}`,
        hint: '确认 --repo-root 路径正确。',
      }],
      warnings,
      provenance: { commit: null, repoRoot: rootAbs, verifiedAt },
    };
  }

  const commit = getGitShortCommit(rootReal);
  const provenance = { commit, repoRoot: rootAbs, verifiedAt };

  const entries = collectSourcesFromSpec(spec);
  const fileCache = new Map(); // resolvedRealPath -> { lines: string[], content: string }

  let checked = 0;
  for (const { source, path: srcPath } of entries) {
    checked++;
    const rawFile = typeof source.file === 'string' ? source.file : '';

    // Reject NUL or control characters
    if (!rawFile || /[\x00-\x1f\x7f]/.test(rawFile)) {
      errors.push({
        code: 'SOURCE_INVALID_PATH',
        path: `${srcPath}.file`,
        message: `非法源码路径 "${rawFile}"`,
        hint: '使用相对仓库根目录的合法文件路径，不得包含控制字符。',
      });
      continue;
    }

    const candidateAbs = path.isAbsolute(rawFile)
      ? path.resolve(rawFile)
      : path.resolve(rootAbs, rawFile);

    if (!isInsideRoot(rootAbs, candidateAbs)) {
      errors.push({
        code: 'SOURCE_PATH_ESCAPE',
        path: `${srcPath}.file`,
        message: `源码路径 "${rawFile}" 越出仓库根目录 ${rootAbs}`,
        hint: '禁止使用 ".." 或仓库外绝对路径，请改为仓库内相对路径。',
      });
      continue;
    }

    const relSegs = path.relative(rootAbs, candidateAbs).split(path.sep);
    if (relSegs.includes('.git')) {
      errors.push({
        code: 'SOURCE_INVALID_PATH',
        path: `${srcPath}.file`,
        message: `禁止引用 .git 内部路径 "${rawFile}"`,
        hint: '仅允许引用仓库中的真实源码或文档文件。',
      });
      continue;
    }

    let realFile;
    try {
      const stat = fs.statSync(candidateAbs);
      if (!stat.isFile()) {
        errors.push({
          code: 'SOURCE_NOT_A_FILE',
          path: `${srcPath}.file`,
          message: `源码引用 "${rawFile}" 不是普通文件`,
          hint: '请指向具体代码文件而非目录。',
        });
        continue;
      }
      realFile = fs.realpathSync(candidateAbs);
    } catch {
      errors.push({
        code: 'SOURCE_FILE_NOT_FOUND',
        path: `${srcPath}.file`,
        message: `源码文件不存在：${rawFile}`,
        hint: '先用 anymux viz extract 核对真实文件路径再引用。',
      });
      continue;
    }

    if (!isInsideRoot(rootReal, realFile)) {
      errors.push({
        code: 'SOURCE_PATH_ESCAPE',
        path: `${srcPath}.file`,
        message: `源码符号链接 "${rawFile}" 指向仓库根目录之外`,
        hint: '仅允许引用当前仓库根目录内的真实文件。',
      });
      continue;
    }

    let cached = fileCache.get(realFile);
    if (!cached) {
      try {
        const content = fs.readFileSync(realFile, 'utf8');
        const lines = content.length === 0 ? [] : content.split(/\r?\n/);
        // Trailing newline doesn't add an extra addressable code line
        if (lines.length > 0 && lines[lines.length - 1] === '' && content.endsWith('\n')) {
          lines.pop();
        }
        cached = { content, lines, lineCount: lines.length };
        fileCache.set(realFile, cached);
      } catch (err) {
        errors.push({
          code: 'SOURCE_READ_FAILED',
          path: `${srcPath}.file`,
          message: `无法读取源码文件 "${rawFile}": ${err.message}`,
          hint: '检查文件编码与读权限。',
        });
        continue;
      }
    }

    if (Array.isArray(source.lines) && source.lines.length > 0) {
      const [startLine, endLine] = source.lines;
      if (startLine < 1 || startLine > cached.lineCount) {
        errors.push({
          code: 'SOURCE_LINE_OUT_OF_RANGE',
          path: `${srcPath}.lines`,
          message: `文件 "${rawFile}" 共 ${cached.lineCount} 行，起始行 ${startLine} 越界`,
          hint: `请将行号修正为 1..${Math.max(1, cached.lineCount)} 之间。`,
        });
        continue;
      }
      if (endLine !== undefined && (endLine < startLine || endLine > cached.lineCount)) {
        errors.push({
          code: 'SOURCE_LINE_OUT_OF_RANGE',
          path: `${srcPath}.lines`,
          message: `文件 "${rawFile}" 共 ${cached.lineCount} 行，结束行 ${endLine} 越界或小于起始行 ${startLine}`,
          hint: `请将行范围修正为 [${startLine}, <= ${cached.lineCount}]。`,
        });
        continue;
      }
    }

    if (source.symbol) {
      let haystack = cached.content;
      if (Array.isArray(source.lines) && source.lines.length > 0) {
        const s = Math.max(1, source.lines[0] - 2);
        const e = Math.min(cached.lineCount, (source.lines[1] ?? source.lines[0]) + 2);
        haystack = cached.lines.slice(s - 1, e).join('\n');
      }
      if (!haystack.includes(source.symbol) && !cached.content.includes(source.symbol)) {
        warnings.push({
          code: 'SOURCE_SYMBOL_NOT_FOUND',
          path: `${srcPath}.symbol`,
          message: `文件 "${rawFile}" 中未直接匹配到符号 "${source.symbol}"`,
        });
      }
    }
  }

  return {
    ok: errors.length === 0,
    checked,
    errors,
    warnings,
    provenance,
  };
}

// --- Stage 3: Pure Math Geometry Collision Gate ---

function overlapDims(a, b) {
  const dx = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const dy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return { dx, dy };
}

function segmentsProperlyCross(a, b, c, d) {
  const cross = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  return ((d1 > 1e-6 && d2 < -1e-6) || (d1 < -1e-6 && d2 > 1e-6))
    && ((d3 > 1e-6 && d4 < -1e-6) || (d3 < -1e-6 && d4 > 1e-6));
}

function rectContainsRect(outer, inner, tol = 1) {
  return (
    inner.x >= outer.x - tol
    && inner.y >= outer.y - tol
    && inner.x + inner.width <= outer.x + outer.width + tol
    && inner.y + inner.height <= outer.y + outer.height + tol
  );
}

export function checkGeometry(scene) {
  const errors = [];
  const warnings = [];

  if (!scene || typeof scene !== 'object') {
    return {
      ok: false,
      errors: [{
        code: 'SCENE_INVALID',
        path: '$',
        message: 'SceneGraph 不能为空对象',
        hint: '先调用 layoutDiagram(validatedSpec) 生成场景图。',
      }],
      warnings,
      stats: { nodeCount: 0, edgeCount: 0, crossings: 0, width: 0, height: 0, aspectRatio: 0 },
    };
  }

  const nodes = Array.isArray(scene.nodes) ? scene.nodes : [];
  const edges = Array.isArray(scene.edges) ? scene.edges : [];
  const groups = Array.isArray(scene.groups) ? scene.groups : [];
  const laneHeaders = (Array.isArray(scene.lanes) ? scene.lanes : [])
    .filter((l) => l && l.orientation === 'vertical')
    .map((l) => ({ id: l.id, x: l.x, y: l.y, width: l.width, height: 30 }));
  const width = Number(scene.width);
  const height = Number(scene.height);
  const aspectRatio = height > 0 ? Number((width / height).toFixed(3)) : 0;

  // 1. Viewport sanity
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    errors.push({
      code: 'VIEWPORT_INVALID',
      path: 'viewport',
      message: `非法视口尺寸 ${width}x${height}`,
      hint: '检查布局算法输出，确保 width 与 height 为正有限数值。',
    });
  } else {
    if (width > 12000 || height > 12000) {
      errors.push({
        code: 'VIEWPORT_TOO_LARGE',
        path: 'viewport',
        message: `画布尺寸 ${width}x${height} 超出可读上限 12000px`,
        hint: '请减少单图节点数并拆分为多个下钻子图。',
      });
    }
    if (nodes.length >= 4 && (aspectRatio > 6.5 || aspectRatio < 0.15)) {
      warnings.push({
        code: 'VIEWPORT_EXTREME_ASPECT',
        path: 'viewport',
        message: `画布宽高比极端（${aspectRatio}），建议调整 meta.direction 或分组结构`,
      });
    }
    const fitScale = Math.min(1, 1280 / width, 800 / height);
    if (fitScale * 13 < 5.5) {
      warnings.push({
        code: 'VIEWPORT_TEXT_SCALE_SMALL',
        path: 'viewport',
        message: `整图适应 1280x800 视口时等效字号约 ${(fitScale * 13).toFixed(1)}px，建议拆分下钻子图`,
      });
    }
  }

  // 2. Node dimensions, finite coords, viewport bounds & readability
  for (const n of nodes) {
    if (![n.x, n.y, n.width, n.height].every(Number.isFinite)) {
      errors.push({
        code: 'NODE_INVALID_COORDS',
        path: `nodes.${n.id}`,
        message: `节点 "${n.id}" 存在非有限坐标或尺寸`,
        hint: '检查节点的布局输入参数（如 startMs / durationMs）。',
      });
      continue;
    }

    const minW = scene.kind === 'waterfall' ? 16 : 60;
    const minH = scene.kind === 'waterfall' ? 18 : 30;
    if (n.width < minW || n.height < minH) {
      errors.push({
        code: 'NODE_TOO_SMALL',
        path: `nodes.${n.id}`,
        message: `节点 "${n.id}" 尺寸 ${n.width}x${n.height} 小于最小可读阈值 ${minW}x${minH}`,
        hint: '增大节点宽度或高度以保证标签清晰可读。',
      });
    }

    if (
      Number.isFinite(width) && Number.isFinite(height)
      && (n.x < -1 || n.y < -1 || n.x + n.width > width + 1 || n.y + n.height > height + 1)
    ) {
      errors.push({
        code: 'OUT_OF_VIEWPORT',
        path: `nodes.${n.id}`,
        message: `节点 "${n.id}" 越出画布视口 [0..${width}, 0..${height}]`,
        hint: '重新归一化视口边界并保留外边距。',
      });
    }

    if (scene.kind !== 'waterfall' && n.label) {
      const estW = measureTextWidth(n.label, 13);
      const maxReadableW = Math.max(1, n.width - 16) * Math.max(1, Math.floor((n.height - 12) / 18));
      if (estW > maxReadableW * 1.45) {
        warnings.push({
          code: 'TEXT_READABILITY_RISK',
          path: `nodes.${n.id}`,
          message: `节点 "${n.id}" 文本估算宽度(${estW}px)超出节点框可容纳宽度，可能发生裁剪`,
        });
      }
    }
  }

  // 3. Node-Node overlap check
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j];
      const { dx, dy } = overlapDims(a, b);
      if (dx > 0.5 && dy > 0.5) {
        errors.push({
          code: 'NODE_OVERLAP',
          path: `nodes.${a.id}+${b.id}`,
          message: `节点 "${a.id}" 与 "${b.id}" 发生重叠（${Math.round(dx)}x${Math.round(dy)}px）`,
          hint: '增大节点间距、调整分组/泳道或减少单层节点拥挤度。',
        });
      }
    }
  }

  // 4. Sibling Group-Group overlap check (nested containment is allowed)
  for (let i = 0; i < groups.length; i++) {
    const a = groups[i];
    for (let j = i + 1; j < groups.length; j++) {
      const b = groups[j];
      if (rectContainsRect(a, b) || rectContainsRect(b, a)) continue;
      const { dx, dy } = overlapDims(a, b);
      if (dx > 1 && dy > 1) {
        errors.push({
          code: 'GROUP_OVERLAP',
          path: `groups.${a.id}+${b.id}`,
          message: `分组 "${a.id}" 与 "${b.id}" 边界框发生重叠（${Math.round(dx)}x${Math.round(dy)}px）`,
          hint: '使用父子 group.parentId 表达嵌套，或隔离同级分组节点。',
        });
      }
    }
  }

  // 5. Edge segment intersecting non-endpoint node rect + viewport bounds
  for (const e of edges) {
    const pts = Array.isArray(e.points) ? e.points : [];
    for (const p of pts) {
      if (
        Number.isFinite(width) && Number.isFinite(height)
        && (p.x < -1 || p.y < -1 || p.x > width + 1 || p.y > height + 1)
      ) {
        errors.push({
          code: 'OUT_OF_VIEWPORT',
          path: `edges.${e.id}`,
          message: `连线 "${e.id}" 路径点 (${p.x}, ${p.y}) 越出画布视口`,
          hint: '扩展画布边距以容纳所有折线通道。',
        });
        break;
      }
    }

    const hitNodes = new Set();
    for (let k = 0; k < pts.length - 1; k++) {
      const p1 = pts[k];
      const p2 = pts[k + 1];
      for (const n of nodes) {
        if (n.id === e.from || n.id === e.to || hitNodes.has(n.id)) continue;
        const shrink = Math.min(1, n.width * 0.1, n.height * 0.1);
        if (segmentIntersectsRect(p1, p2, n, shrink)) {
          hitNodes.add(n.id);
          errors.push({
            code: 'EDGE_THROUGH_NODE',
            path: `edges.${e.id}`,
            message: `连线 "${e.id}" (${e.from} -> ${e.to}) 穿过非端点节点 "${n.id}"`,
            hint: '请通过避障正交通道重新走线，或调整节点层级/分组位置。',
          });
        }
      }
      for (const lh of laneHeaders) {
        if (hitNodes.has(`lane:${lh.id}`)) continue;
        if (segmentIntersectsRect(p1, p2, lh, 0.5)) {
          hitNodes.add(`lane:${lh.id}`);
          errors.push({
            code: 'EDGE_THROUGH_LANE_HEADER',
            path: `edges.${e.id}`,
            message: `连线 "${e.id}" 穿过纵向泳道 "${lh.id}" 标题栏`,
            hint: '避开顶部泳道标题栏区域重新走线或循环到节点下方。',
          });
        }
      }
    }
  }

  // 6. Edge label collisions (label-node & label-label)
  const edgesWithLabels = edges.filter((e) => e.labelPos && typeof e.labelPos === 'object');
  for (const e of edgesWithLabels) {
    const lp = e.labelPos;
    if (
      Number.isFinite(width) && Number.isFinite(height)
      && (lp.x < -1 || lp.y < -1 || lp.x + lp.width > width + 1 || lp.y + lp.height > height + 1)
    ) {
      errors.push({
        code: 'OUT_OF_VIEWPORT',
        path: `edges.${e.id}.labelPos`,
        message: `连线 "${e.id}" 的标签框越出画布视口`,
        hint: '调整标签偏移或扩大视口外边距。',
      });
    }

    for (const n of nodes) {
      const { dx, dy } = overlapDims(lp, n);
      if (dx > 1 && dy > 1) {
        errors.push({
          code: 'LABEL_NODE_COLLISION',
          path: `edges.${e.id}.labelPos`,
          message: `连线 "${e.id}" 标签 "${e.label}" 与节点 "${n.id}" 重叠（${Math.round(dx)}x${Math.round(dy)}px）`,
          hint: '精简连线标签文案或增大相邻层级间距。',
        });
      }
    }
    for (const lh of laneHeaders) {
      const { dx, dy } = overlapDims(lp, lh);
      if (dx > 1 && dy > 1) {
        errors.push({
          code: 'LABEL_LANE_HEADER_COLLISION',
          path: `edges.${e.id}.labelPos`,
          message: `连线 "${e.id}" 标签 "${e.label}" 与纵向泳道 "${lh.id}" 标题栏重叠`,
          hint: '调整连线方向或预留顶部标题间距。',
        });
      }
    }
  }

  for (let i = 0; i < edgesWithLabels.length; i++) {
    const e1 = edgesWithLabels[i];
    for (let j = i + 1; j < edgesWithLabels.length; j++) {
      const e2 = edgesWithLabels[j];
      const { dx, dy } = overlapDims(e1.labelPos, e2.labelPos);
      if (dx > 1 && dy > 1) {
        errors.push({
          code: 'LABEL_LABEL_COLLISION',
          path: `edges.${e1.id}+${e2.id}`,
          message: `连线 "${e1.id}" 与 "${e2.id}" 的标签发生重叠（${Math.round(dx)}x${Math.round(dy)}px）`,
          hint: '精简标签文字或错开相邻连线通道。',
        });
      }
    }
  }

  // 7. Edge crossings count
  let crossings = 0;
  for (let i = 0; i < edges.length; i++) {
    const e1 = edges[i];
    const p1s = e1.points || [];
    for (let j = i + 1; j < edges.length; j++) {
      const e2 = edges[j];
      if (e1.from === e2.from || e1.from === e2.to || e1.to === e2.from || e1.to === e2.to) {
        continue;
      }
      const p2s = e2.points || [];
      let crossed = false;
      for (let a = 0; a < p1s.length - 1 && !crossed; a++) {
        for (let b = 0; b < p2s.length - 1; b++) {
          if (segmentsProperlyCross(p1s[a], p1s[a + 1], p2s[b], p2s[b + 1])) {
            crossings++;
            crossed = true;
            break;
          }
        }
      }
    }
  }

  if (crossings > Math.max(12, Math.ceil(edges.length * 1.5))) {
    warnings.push({
      code: 'HIGH_EDGE_CROSSINGS',
      path: 'edges',
      message: `连线交叉次数较多（${crossings} 次），建议按职责分组或拆分子图`,
    });
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      crossings,
      width: Number.isFinite(width) ? width : 0,
      height: Number.isFinite(height) ? height : 0,
      aspectRatio,
    },
  };
}

// --- Full 3-Stage Gate Pipeline ---

export function checkSpec(spec, { repoRoot } = {}) {
  const validation = validateSpec(spec);
  const errors = [...validation.errors];
  const warnings = [...validation.warnings];

  if (!validation.ok) {
    return {
      ok: false,
      kind: validation.kind,
      data: null,
      scene: null,
      embeddedScenes: [],
      errors,
      warnings,
      stats: null,
      provenance: null,
    };
  }

  const data = validation.data;
  let scene = null;
  const embeddedScenes = [];
  let stats = null;

  if (validation.kind === 'explainer') {
    let totalNodes = 0;
    let totalEdges = 0;
    let totalCrossings = 0;

    data.panels.forEach((panel, idx) => {
      if (panel.kind === 'diagram' && panel.spec) {
        const subScene = layoutDiagram(panel.spec);
        const geo = checkGeometry(subScene);
        embeddedScenes.push({
          panelIndex: idx,
          panelId: panel.id || `panel-${idx}`,
          scene: subScene,
          stats: geo.stats,
        });
        totalNodes += geo.stats.nodeCount;
        totalEdges += geo.stats.edgeCount;
        totalCrossings += geo.stats.crossings;

        for (const err of geo.errors) {
          errors.push({ ...err, path: `panels[${idx}].spec.${err.path}` });
        }
        for (const warn of geo.warnings) {
          warnings.push({ ...warn, path: `panels[${idx}].spec.${warn.path}` });
        }
      }
    });

    stats = {
      panelCount: data.panels.length,
      embeddedDiagramCount: embeddedScenes.length,
      nodeCount: totalNodes,
      edgeCount: totalEdges,
      crossings: totalCrossings,
    };
  } else {
    scene = layoutDiagram(data);
    const geo = checkGeometry(scene);
    errors.push(...geo.errors);
    warnings.push(...geo.warnings);
    stats = geo.stats;
  }

  let provenance = null;
  if (repoRoot) {
    const srcRes = verifySources(data, repoRoot);
    errors.push(...srcRes.errors);
    warnings.push(...srcRes.warnings);
    provenance = srcRes.provenance;
    if (provenance) {
      data.meta = { ...(data.meta || {}), provenance };
      if (scene) {
        scene.meta = { ...(scene.meta || {}), provenance };
      }
      for (const emb of embeddedScenes) {
        emb.scene.meta = { ...(emb.scene.meta || {}), provenance };
      }
    }
  }

  return {
    ok: errors.length === 0,
    kind: validation.kind,
    data,
    scene,
    embeddedScenes,
    errors,
    warnings,
    stats,
    provenance,
  };
}
