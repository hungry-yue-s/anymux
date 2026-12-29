import { execFile } from 'node:child_process';
import { access, mkdtemp, mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { replaceFile } from '../atomic-file.js';
import { renderExplainerHtml } from './explainer.js';
import { inlineSvgThemeVariables, renderSceneSvg, sanitizeSvgForExport } from './svg-renderer.js';
import { buildThemeCss, resolveThemePalette } from './theme.js';
import { renderDiagramHtml, renderViewerWidget } from './viewer-runtime.js';

const execFileAsync = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));

async function tryImportCore(relPath) {
  const fullPath = resolve(HERE, relPath);
  try {
    return await import(pathToFileURL(fullPath).href);
  } catch (err) {
    if (err && (err.code === 'ERR_MODULE_NOT_FOUND' || err.code === 'ENOENT')) {
      try {
        await access(fullPath);
      } catch {
        return null;
      }
    }
    throw err;
  }
}

const [schemasMod, layoutMod, checkMod, extractMod] = await Promise.all([
  tryImportCore('./schemas.js'),
  tryImportCore('./layout/index.js'),
  tryImportCore('./check.js'),
  tryImportCore('./extract.js'),
]);

function requireCore(mod, label) {
  if (!mod) {
    throw new Error(`Anymux viz core module "${label}" is not available in this workspace`);
  }
  return mod;
}

async function atomicWriteFile(outputPath, data) {
  const target = resolve(outputPath);
  await mkdir(dirname(target), { recursive: true });
  const tmpPath = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    await writeFile(tmpPath, data);
    await replaceFile(tmpPath, target);
  } catch (err) {
    await unlink(tmpPath).catch(() => {});
    throw err;
  }
  return target;
}

/**
 * Balanced-tag extractor for the primary diagram <svg> inside a rendered HTML string.
 * Prefers the canonical diagram SVG (`data-av-svg="canonical"` or `class="av-svg..."`)
 * and never captures sibling HTML like HUD, Mini-Radar, or Passport drawer.
 */
export function extractPrimarySvgFromHtml(html) {
  if (typeof html !== 'string') return null;
  let startIdx = -1;
  const canonicalMatch = /<svg\b[^>]*\bdata-av-svg\s*=\s*(?:"canonical"|'canonical')[^>]*>/i.exec(html);
  if (canonicalMatch) {
    startIdx = canonicalMatch.index;
  } else {
    const avSvgMatch = /<svg\b[^>]*\bclass\s*=\s*(?:"[^"]*\bav-svg\b[^"]*"|'[^']*\bav-svg\b[^']*')[^>]*>/i.exec(html);
    if (avSvgMatch) {
      startIdx = avSvgMatch.index;
    } else {
      const anySvgMatch = /<svg\b[^>]*>/i.exec(html);
      if (anySvgMatch) startIdx = anySvgMatch.index;
    }
  }
  if (startIdx < 0) return null;

  const tagRe = /<\/?svg\b[^>]*>/gi;
  tagRe.lastIndex = startIdx;
  let depth = 0;
  let match;
  while ((match = tagRe.exec(html)) !== null) {
    const tag = match[0];
    if (/^<\/svg/i.test(tag)) {
      depth -= 1;
      if (depth <= 0) {
        return html.slice(startIdx, match.index + tag.length);
      }
    } else if (!/\/>$/.test(tag)) {
      depth += 1;
    } else if (depth === 0) {
      return html.slice(startIdx, match.index + tag.length);
    }
  }
  return null;
}

function findFirstEmbeddedScene(embeddedScenes) {
  if (!embeddedScenes) return null;
  if (embeddedScenes instanceof Map) {
    for (const val of embeddedScenes.values()) {
      if (val?.nodes) return val;
      if (val?.scene?.nodes) return val.scene;
    }
    return null;
  }
  if (Array.isArray(embeddedScenes)) {
    for (const item of embeddedScenes) {
      if (item?.nodes) return item;
      if (item?.scene?.nodes) return item.scene;
    }
    return null;
  }
  if (typeof embeddedScenes === 'object') {
    for (const val of Object.values(embeddedScenes)) {
      if (val?.nodes) return val;
      if (val?.scene?.nodes) return val.scene;
    }
  }
  return null;
}

function isSceneGraphObject(input) {
  return Boolean(
    input
    && typeof input === 'object'
    && !Array.isArray(input)
    && typeof input.kind === 'string'
    && Array.isArray(input.nodes)
    && Number.isFinite(Number(input.width))
    && Number.isFinite(Number(input.height)),
  );
}

/**
 * Return schema/budget guide for a specific diagram/explainer type, or all guides when omitted.
 */
export function guideViz(type) {
  const { ALL_SPEC_TYPES, getGuideForType } = requireCore(schemasMod, 'schemas.js');
  if (type) return getGuideForType(type);
  const guides = {};
  for (const t of ALL_SPEC_TYPES) {
    guides[t] = getGuideForType(t);
  }
  return { types: [...ALL_SPEC_TYPES], guides };
}

/**
 * Extract repository structure, symbols, imports, and optional git diff facts.
 */
export function extractViz(opts = {}) {
  const { extractRepoFacts } = requireCore(extractMod, 'extract.js');
  return extractRepoFacts(opts);
}

/**
 * Run 3-stage validation (schema & text budget + repo source verification + geometry gate).
 */
export function checkViz(spec, opts = {}) {
  const { checkSpec } = requireCore(checkMod, 'check.js');
  return checkSpec(spec, opts);
}

/**
 * Validate, check, and build a self-contained theme-adaptive Diagram or Explainer HTML artifact.
 */
export async function buildViz(spec, { repoRoot, outputPath, allowWarnings = true } = {}) {
  const { checkSpec } = requireCore(checkMod, 'check.js');
  const layoutDiagram = layoutMod?.layoutDiagram || null;
  const check = await checkSpec(spec, { repoRoot });

  if (!check?.ok || (!allowWarnings && Array.isArray(check?.warnings) && check.warnings.length > 0)) {
    return { ok: false, check };
  }

  const kind = check.kind || spec?.type || 'architecture';
  const provenance = check.provenance || null;
  let html;
  let svg = null;

  if (kind === 'explainer') {
    const data = check.data || spec;
    html = renderExplainerHtml(data, {
      embeddedScenes: check.embeddedScenes,
      provenance,
      layoutDiagram,
    });
    const firstScene = findFirstEmbeddedScene(check.embeddedScenes);
    if (firstScene) {
      svg = renderSceneSvg(firstScene, { standalone: true, theme: 'auto' });
    }
  } else {
    const scene = check.scene || (layoutDiagram ? layoutDiagram(check.data || spec) : null);
    if (!scene) {
      return {
        ok: false,
        check: {
          ...check,
          ok: false,
          errors: [...(check.errors || []), { code: 'LAYOUT_MISSING', path: '', message: 'No laid-out SceneGraph produced' }],
        },
      };
    }
    svg = renderSceneSvg(scene, { standalone: true, theme: 'auto' });
    html = renderDiagramHtml(scene, { provenance });
  }

  let writtenPath = null;
  if (outputPath) {
    writtenPath = await atomicWriteFile(outputPath, html);
  }

  return {
    ok: true,
    kind,
    outputPath: writtenPath,
    html,
    svg,
    check,
    provenance,
  };
}

async function isExecutable(binPath) {
  try {
    await access(binPath);
    return true;
  } catch {
    return false;
  }
}

async function detectPngRasterizer() {
  const pathCandidates = ['resvg', 'rsvg-convert', 'chromium', 'google-chrome'];
  for (const bin of pathCandidates) {
    try {
      await execFileAsync(bin, ['--version'], { timeout: 3000 });
      return { kind: bin === 'resvg' ? 'resvg' : bin === 'rsvg-convert' ? 'rsvg-convert' : 'chrome', bin };
    } catch {
      // continue probing
    }
  }

  const macChromePaths = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  ];
  for (const abs of macChromePaths) {
    if (await isExecutable(abs)) {
      return { kind: 'chrome', bin: abs };
    }
  }
  return null;
}

function parseSvgDimensions(svgString) {
  const vb = /viewBox="([^"]+)"/i.exec(svgString);
  if (vb) {
    const parts = vb[1].trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
      return { width: Math.ceil(parts[2]), height: Math.ceil(parts[3]) };
    }
  }
  const wMatch = /\bwidth="(\d+(?:\.\d+)?)"/i.exec(svgString);
  const hMatch = /\bheight="(\d+(?:\.\d+)?)"/i.exec(svgString);
  return {
    width: wMatch ? Math.ceil(Number(wMatch[1])) : 1000,
    height: hMatch ? Math.ceil(Number(hMatch[1])) : 640,
  };
}

export function buildChromeRasterizerWrapperHtml(svgString, { width, height }) {
  const b64 = Buffer.from(svgString, 'utf8').toString('base64');
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>html,body{margin:0;padding:0;overflow:hidden;background:transparent;}img{display:block;width:${width}px;height:${height}px;}</style></head><body><img src="data:image/svg+xml;base64,${b64}" width="${width}" height="${height}" alt=""></body></html>`;
}

export function buildChromeRasterizerArgs(htmlFileUrl, pngPath, { width, height }) {
  return [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=2',
    `--window-size=${Math.max(100, width)},${Math.max(100, height)}`,
    `--screenshot=${pngPath}`,
    htmlFileUrl,
  ];
}

async function rasterizeSvgToPng(svgString, { theme = 'light', tokens = null, rasterizerOverride } = {}) {
  const tool = rasterizerOverride !== undefined ? rasterizerOverride : await detectPngRasterizer();
  if (!tool) {
    return {
      ok: false,
      error: {
        code: 'NO_PNG_RASTERIZER',
        message: '未检测到本地 PNG 光栅化工具（resvg / rsvg-convert / Chrome / Chromium）。',
        hint: '可安装 resvg（例如 brew install resvg），或在 Anymux 预览侧栏中直接点击「导出 → 导出 2x PNG」（浏览器 Canvas 原生支持，无需额外二进制）。',
      },
    };
  }

  // Always sanitize active SVG content and expand every var(--av-*) into concrete hex values
  // because native rasterizers (resvg, rsvg-convert) cannot resolve CSS custom properties.
  const concreteTheme = theme === 'dark' ? 'dark' : 'light';
  const safeSvg = sanitizeSvgForExport(svgString, { theme: concreteTheme, tokens });
  const rasterSvg = inlineSvgThemeVariables(safeSvg, { theme: concreteTheme, tokens });

  const workDir = await mkdtemp(join(tmpdir(), 'anymux-viz-png-'));
  const svgPath = join(workDir, 'diagram.svg');
  const pngPath = join(workDir, 'diagram.png');
  try {
    await writeFile(svgPath, rasterSvg, 'utf8');
    if (tool.kind === 'resvg') {
      await execFileAsync(tool.bin, ['--zoom', '2', svgPath, pngPath], { timeout: 20000 });
    } else if (tool.kind === 'rsvg-convert') {
      await execFileAsync(tool.bin, ['--zoom=2', '-o', pngPath, svgPath], { timeout: 20000 });
    } else {
      const { width, height } = parseSvgDimensions(rasterSvg);
      const htmlPath = join(workDir, 'render.html');
      const wrapperHtml = buildChromeRasterizerWrapperHtml(rasterSvg, { width, height });
      await writeFile(htmlPath, wrapperHtml, 'utf8');
      await execFileAsync(
        tool.bin,
        buildChromeRasterizerArgs(pathToFileURL(htmlPath).href, pngPath, { width, height }),
        { timeout: 25000 },
      );
    }
    const content = await readFile(pngPath);
    return { ok: true, content, rasterizer: tool.kind };
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'PNG_RASTERIZE_FAILED',
        message: `PNG 光栅化失败（${tool.kind}）：${err?.message || String(err)}`,
        hint: '可检查 SVG 尺寸或在 Anymux 浏览器预览中使用原生 Canvas 导出 2x PNG。',
      },
    };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

function makeExportError(format, { code, message, hint }, extra = {}) {
  const errObj = hint ? { code, message, hint } : { code, message };
  return {
    ok: false,
    format,
    outputPath: null,
    code,
    message,
    ...(hint ? { hint } : {}),
    error: errObj,
    ...extra,
  };
}

/**
 * Export a spec object, SceneGraph, raw SVG, or already-built HTML string to clean
 * canonical SVG (baked light/dark/auto CSS variables, zero viewer overlays) or 2x PNG.
 */
export async function exportViz(input, {
  format,
  theme = 'auto',
  outputPath = null,
  repoRoot,
  tokens = null,
  _rasterizerOverride,
} = {}) {
  const inferredFormat = format || (outputPath && extname(String(outputPath)).toLowerCase() === '.png' ? 'png' : 'svg');
  const fmt = String(inferredFormat).toLowerCase();
  if (fmt !== 'svg' && fmt !== 'png') {
    return makeExportError(fmt, {
      code: 'UNSUPPORTED_FORMAT',
      message: `Unsupported export format "${fmt}" (expected "svg" or "png")`,
    });
  }

  const safeTheme = ['auto', 'light', 'dark'].includes(theme) ? theme : 'auto';
  let canonicalSvg = null;

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (/^(?:<\?xml[\s\S]*?)?<svg\b/i.test(trimmed)) {
      canonicalSvg = sanitizeSvgForExport(trimmed, { theme: safeTheme, tokens });
    } else {
      const extracted = extractPrimarySvgFromHtml(trimmed);
      if (!extracted) {
        return makeExportError(fmt, {
          code: 'NO_SVG_FOUND',
          message: '输入 HTML 中未找到可导出的图表 SVG。',
        });
      }
      canonicalSvg = sanitizeSvgForExport(extracted, { theme: safeTheme, tokens });
    }
  } else if (isSceneGraphObject(input)) {
    canonicalSvg = renderSceneSvg(input, { standalone: true, theme: safeTheme, tokens });
  } else if (input && typeof input === 'object' && typeof input.type === 'string') {
    const { checkSpec } = requireCore(checkMod, 'check.js');
    const check = await checkSpec(input, { repoRoot });
    if (!check?.ok) {
      return makeExportError(fmt, {
        code: 'INVALID_SPEC',
        message: '图表 IR 校验未通过，无法导出。',
      }, { check });
    }
    const scene = check.kind === 'explainer' ? findFirstEmbeddedScene(check.embeddedScenes) : check.scene;
    if (!scene) {
      return makeExportError(fmt, {
        code: 'NO_DIAGRAM_SCENE',
        message: '该 Explainer 未包含内联图表，无法导出为静态图片。',
      });
    }
    canonicalSvg = renderSceneSvg(scene, { standalone: true, theme: safeTheme, tokens });
  } else {
    return makeExportError(fmt, {
      code: 'INVALID_INPUT',
      message: 'exportViz 需要 spec 对象、SceneGraph 对象、SVG 或已构建的 HTML 字符串。',
    });
  }

  if (fmt === 'svg') {
    const writtenPath = outputPath ? await atomicWriteFile(outputPath, canonicalSvg) : null;
    return {
      ok: true,
      format: 'svg',
      theme: safeTheme,
      content: canonicalSvg,
      outputPath: writtenPath,
    };
  }

  const pngRes = await rasterizeSvgToPng(canonicalSvg, {
    theme: safeTheme,
    tokens,
    rasterizerOverride: _rasterizerOverride,
  });
  if (!pngRes.ok) {
    return makeExportError('png', pngRes.error, { theme: safeTheme });
  }

  const writtenPath = outputPath ? await atomicWriteFile(outputPath, pngRes.content) : null;
  return {
    ok: true,
    format: 'png',
    theme: safeTheme,
    content: pngRes.content,
    byteLength: pngRes.content.length,
    rasterizer: pngRes.rasterizer,
    outputPath: writtenPath,
  };
}

export {
  buildThemeCss,
  inlineSvgThemeVariables,
  renderDiagramHtml,
  renderExplainerHtml,
  renderSceneSvg,
  renderViewerWidget,
  resolveThemePalette,
  sanitizeSvgForExport,
};
