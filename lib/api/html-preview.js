import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { homedir as nativeHomedir } from 'node:os';
import { basename, dirname, extname, posix, resolve as nativeResolve } from 'node:path';
import { IS_WINDOWS, msysHomeRoots, toNativePath, toPosixPath } from '../msys.js';
import { requireSameOrigin } from './same-origin.js';
import {
  fromNativeInput,
  isWithinRoots,
  pathKey,
  SENSITIVE_PATTERNS,
  validateFilePath,
} from './files.js';

const resolve = IS_WINDOWS ? posix.resolve : nativeResolve;
const fsPath = IS_WINDOWS ? (p) => toNativePath(p) : (p) => p;
const realpath = IS_WINDOWS ? async (p) => toPosixPath(await fs.realpath(fsPath(p))) : fs.realpath;
const stat = (p) => fs.stat(fsPath(p));
const homedir = IS_WINDOWS ? () => msysHomeRoots()[0] || toPosixPath(nativeHomedir()) : nativeHomedir;

export const HTML_PREVIEW_MAX_BYTES = 12 * 1024 * 1024;
export const REMOTE_PRESENTATION_PROBE_MAX_BYTES = 2 * 1024 * 1024;
export const HTML_PREVIEW_TTL_MS = 30 * 60 * 1000;
export const HTML_PREVIEW_MAX_GRANTS = 128;

// Keep previewed sites strictly opaque-origin: scripts and forms work, but the
// document never inherits the panel's origin, tokens, or top-level navigation.
export const HTML_PREVIEW_CSP = 'sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads';
export const ASSET_PREVIEW_CSP = 'sandbox';

const GRANT_ID_RE = /^[A-Za-z0-9_-]{32,64}$/;
const SERVER_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const GIT_SEGMENT_RE = /(?:^|\/)\.git(?:\/|$)/i;
const PRESENTATION_META_RE = /anymux-presentation|tmux-panel-presentation/i;
const HEX_COLOR_RE = /^#[\da-f]{6}$/i;
const THEME_ID_RE = /^[a-z0-9-]*$/;

export const PRESENTATION_TOKEN_KEYS = Object.freeze([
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

export const PRESENTATION_CAPABILITIES = Object.freeze([
  'open-source',
  'open-sibling',
  'prefill-terminal',
  'export-artifact',
]);

const PRESENTATION_TOKEN_SET = new Set(PRESENTATION_TOKEN_KEYS);
const PRESENTATION_CAPABILITY_SET = new Set(PRESENTATION_CAPABILITIES);

const WEB_MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.pdf': 'application/pdf',
  '.xml': 'application/xml; charset=utf-8',
  '.xhtml': 'application/xhtml+xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

export function getWebMimeType(filePath) {
  const ext = extname(String(filePath || '')).toLowerCase();
  return WEB_MIME_MAP[ext] || 'application/octet-stream';
}

export function isHtmlExt(filePath) {
  return /\.html?$/i.test(String(filePath || ''));
}

export function normalizeRelativePreviewPath(rawSubpath) {
  if (typeof rawSubpath !== 'string') return { error: 'Invalid path', status: 400 };
  if (rawSubpath.includes('\0') || rawSubpath.includes('\\') || /%5c|%00/i.test(rawSubpath)) {
    return { error: 'Access denied', status: 403 };
  }
  const stripped = rawSubpath.replace(/^\/+/, '');
  if (!stripped) return { ok: true, relativePath: '' };

  const segments = [];
  for (const part of stripped.split('/')) {
    if (!part) continue;
    let decoded;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      return { error: 'Invalid path encoding', status: 400 };
    }
    if (!decoded || decoded === '.') continue;
    if (decoded === '..' || decoded.includes('/') || decoded.includes('\\') || decoded.includes('\0')) {
      return { error: 'Access denied', status: 403 };
    }
    if (decoded.toLowerCase() === '.git') {
      return { error: 'Access denied', status: 403 };
    }
    segments.push(decoded);
  }

  const relativePath = segments.join('/');
  if (relativePath && SENSITIVE_PATTERNS.some((pattern) => pattern.test('/' + relativePath))) {
    return { error: 'Access denied', status: 403 };
  }
  return { ok: true, relativePath };
}

export function sanitizePresentationPayload(input) {
  if (!input || typeof input !== 'object') return null;
  let parentOrigin;
  try {
    const parsed = new URL(String(input.parentOrigin || ''));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    parentOrigin = parsed.origin;
  } catch {
    return null;
  }

  const theme = input.theme;
  if (!theme || typeof theme !== 'object') return null;
  if (theme.type !== 'anymux:presentation-theme' || theme.version !== 1) return null;
  if (typeof theme.themeId !== 'string' || !THEME_ID_RE.test(theme.themeId)) return null;
  if (theme.colorScheme !== 'light' && theme.colorScheme !== 'dark') return null;
  if (!theme.tokens || typeof theme.tokens !== 'object' || Array.isArray(theme.tokens)) return null;

  const cleanTokens = {};
  for (const [key, value] of Object.entries(theme.tokens)) {
    if (!PRESENTATION_TOKEN_SET.has(key)) return null;
    if (typeof value !== 'string' || !HEX_COLOR_RE.test(value)) return null;
    cleanTokens[key] = value;
  }

  const rawAppearance = theme.appearance || { material: 'solid', transparency: 0, glassIntensity: 0 };
  if (
    !rawAppearance
    || typeof rawAppearance !== 'object'
    || (rawAppearance.material !== 'solid' && rawAppearance.material !== 'native-glass')
    || !Number.isFinite(rawAppearance.transparency)
    || rawAppearance.transparency < 0
    || rawAppearance.transparency > 50
    || !Number.isFinite(rawAppearance.glassIntensity)
    || rawAppearance.glassIntensity < 0
    || rawAppearance.glassIntensity > 100
    || (rawAppearance.material === 'native-glass' && rawAppearance.transparency === 0)
  ) {
    return null;
  }

  let cleanCapabilities = PRESENTATION_CAPABILITIES;
  if (theme.capabilities !== undefined) {
    if (!Array.isArray(theme.capabilities)) return null;
    const deduped = [];
    for (const cap of theme.capabilities) {
      if (typeof cap !== 'string' || !PRESENTATION_CAPABILITY_SET.has(cap)) return null;
      if (!deduped.includes(cap)) deduped.push(cap);
    }
    cleanCapabilities = Object.freeze(deduped);
  }

  return Object.freeze({
    parentOrigin,
    theme: Object.freeze({
      type: 'anymux:presentation-theme',
      version: 1,
      themeId: theme.themeId,
      colorScheme: theme.colorScheme,
      tokens: Object.freeze(cleanTokens),
      appearance: Object.freeze({
        material: rawAppearance.material,
        transparency: rawAppearance.transparency,
        glassIntensity: rawAppearance.glassIntensity,
      }),
      capabilities: cleanCapabilities,
    }),
  });
}

function extractHeadSlice(content) {
  if (typeof content !== 'string' || !PRESENTATION_META_RE.test(content)) return null;
  const headEnd = /<\/head\s*>/i.exec(content);
  if (headEnd) {
    const headPart = content.slice(0, headEnd.index + headEnd[0].length);
    return PRESENTATION_META_RE.test(headPart) ? headPart : null;
  }
  const bodyStart = /<body(?=[\s>/])/i.exec(content);
  if (bodyStart) {
    const preBody = content.slice(0, bodyStart.index);
    return PRESENTATION_META_RE.test(preBody) ? preBody : null;
  }
  if (content.length <= 262144) return content;
  const prefix = content.slice(0, 65536);
  return PRESENTATION_META_RE.test(prefix) ? prefix : null;
}

export function hasPresentationMeta(content) {
  const headSlice = extractHeadSlice(content);
  if (!headSlice) return false;
  const withoutCommentsOrScripts = headSlice
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '');
  const metaRe = /<meta\b[^>]*>/gi;
  let match;
  while ((match = metaRe.exec(withoutCommentsOrScripts)) !== null) {
    const tag = match[0];
    const nameMatch = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const name = (nameMatch?.[1] ?? nameMatch?.[2] ?? nameMatch?.[3] ?? '').toLowerCase();
    const val = contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? '';
    if ((name === 'anymux-presentation' || name === 'tmux-panel-presentation') && val === '1') {
      return true;
    }
  }
  return false;
}

function findHeadInsertOffset(content) {
  let pos = 0;
  while (pos < content.length) {
    const rest = content.slice(pos);
    const m = /^\s+/.exec(rest)
      || /^<!--[\s\S]*?-->/.exec(rest)
      || /^<!doctype\s*(?:"[^"]*"|'[^']*'|[^>"'])*>/i.exec(rest)
      || /^<html(?=[\s>])(?:"[^"]*"|'[^']*'|[^>"'])*>/i.exec(rest);
    if (!m) break;
    pos += m[0].length;
  }
  const headMatch = /^<head(?=[\s>])(?:"[^"]*"|'[^']*'|[^>"'])*>/i.exec(content.slice(pos));
  return headMatch ? pos + headMatch[0].length : pos;
}

// Serialized into the sandboxed preview response; must not capture host variables.
// Kept strictly identical to installBridge in plugins/files/client/js/panel-presentation.js.
function installPresentationBridge(initial, parentOrigin) {
  var ALLOWED_CAPS = ['open-source', 'open-sibling', 'prefill-terminal', 'export-artifact'];
  var names = Object.keys(initial.tokens);
  var current;
  var capabilities = [];
  var validParentOrigin = null;
  try {
    var parsedOrigin = new URL(String(parentOrigin || ''));
    if ((parsedOrigin.protocol === 'http:' || parsedOrigin.protocol === 'https:')
      && parsedOrigin.origin && parsedOrigin.origin !== 'null') {
      validParentOrigin = parsedOrigin.origin;
    }
  } catch (_) { validParentOrigin = null; }

  function apply(theme) {
    if (!theme || theme.type !== initial.type || theme.version !== 1
      || typeof theme.themeId !== 'string' || !/^[a-z0-9-]*$/.test(theme.themeId)
      || !['light', 'dark'].includes(theme.colorScheme) || !theme.tokens) return;
    var appearance = theme.appearance || { material: 'solid', transparency: 0, glassIntensity: 0 };
    if (!['solid', 'native-glass'].includes(appearance.material)
      || !Number.isFinite(appearance.transparency) || appearance.transparency < 0 || appearance.transparency > 50
      || !Number.isFinite(appearance.glassIntensity) || appearance.glassIntensity < 0 || appearance.glassIntensity > 100
      || (appearance.material === 'native-glass' && appearance.transparency === 0)) return;
    var nextCaps = capabilities;
    if (theme.capabilities !== undefined) {
      if (!Array.isArray(theme.capabilities)) return;
      nextCaps = [];
      for (var c = 0; c < theme.capabilities.length; c++) {
        var cap = theme.capabilities[c];
        if (typeof cap !== 'string' || ALLOWED_CAPS.indexOf(cap) === -1) return;
        if (nextCaps.indexOf(cap) === -1) nextCaps.push(cap);
      }
    }
    var tokens = {};
    var validCount = 0;
    var prevTokens = (current && current.tokens) || initial.tokens || {};
    for (var i = 0; i < names.length; i++) {
      var key = names[i];
      var value = theme.tokens[key];
      if (value === undefined) {
        if (typeof prevTokens[key] === 'string' && /^#[\da-f]{6}$/i.test(prevTokens[key])) {
          tokens[key] = prevTokens[key];
        }
        continue;
      }
      if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value)) return;
      tokens[key] = value;
      validCount++;
    }
    if (names.length > 0 && validCount === 0) return;
    capabilities = nextCaps;
    var root = document.documentElement;
    names.forEach(function (name) {
      if (tokens[name]) root.style.setProperty(name, tokens[name]);
    });
    var glass = appearance.material === 'native-glass';
    root.style.setProperty('--pp-page-bg', glass ? 'transparent' : tokens['--pp-bg'] || 'Canvas');
    var surface = tokens['--pp-surface'];
    if (glass && surface) {
      var rgb = [1, 3, 5].map(function (offset) { return parseInt(surface.slice(offset, offset + 2), 16); });
      surface = 'rgba(' + rgb.join(', ') + ', 0.16)';
    }
    root.style.setProperty('--pp-glass-surface', surface || 'Canvas');
    root.style.colorScheme = theme.colorScheme;
    root.setAttribute('data-panel-theme', theme.themeId);
    root.setAttribute('data-panel-material', appearance.material);
    current = Object.freeze({
      version: 1,
      themeId: theme.themeId,
      colorScheme: theme.colorScheme,
      tokens: Object.freeze(tokens),
      appearance: Object.freeze({
        material: appearance.material,
        transparency: appearance.transparency,
        glassIntensity: appearance.glassIntensity,
      }),
      capabilities: Object.freeze(capabilities.slice()),
    });
    document.dispatchEvent(new CustomEvent('panel-theme-change', { detail: current }));
  }

  function hasCapability(name) {
    return typeof name === 'string'
      && !!validParentOrigin
      && window.parent !== window
      && capabilities.indexOf(name) !== -1;
  }

  function invoke(action, payload) {
    if (!hasCapability(action) || !validParentOrigin) return false;
    var safePayload = (payload && typeof payload === 'object' && !Array.isArray(payload)) ? payload : {};
    parent.postMessage({
      type: 'anymux:presentation-action',
      version: 2,
      action: action,
      payload: safePayload,
    }, validParentOrigin);
    return true;
  }

  window.PanelPresentation = Object.freeze({
    getTheme: function () { return current; },
    hasCapability: hasCapability,
    invoke: invoke,
  });
  window.addEventListener('message', function (event) {
    if (event.source === parent && validParentOrigin && event.origin === validParentOrigin) apply(event.data);
  });
  apply(initial);
}

export function injectPresentationBridge(content, rawPresentation) {
  if (typeof content !== 'string') return content;
  const presentation = sanitizePresentationPayload(rawPresentation);
  if (!presentation || !hasPresentationMeta(content)) return content;
  const args = JSON.stringify([presentation.theme, presentation.parentOrigin]).replace(/</g, '\\u003c');
  const tag = `<script>(${installPresentationBridge.toString()}).apply(null,${args});</script>`;
  const offset = findHeadInsertOffset(content);
  return content.slice(0, offset) + tag + content.slice(offset);
}

export function createHtmlPreviewStore({
  ttlMs = HTML_PREVIEW_TTL_MS,
  maxGrants = HTML_PREVIEW_MAX_GRANTS,
  now = () => Date.now(),
} = {}) {
  const grants = new Map();

  function sweep() {
    const current = now();
    let removed = 0;
    for (const [id, entry] of grants) {
      if (current >= entry.expiresAt) {
        grants.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  function create(record) {
    sweep();
    while (grants.size >= maxGrants) {
      const oldestKey = grants.keys().next().value;
      if (oldestKey === undefined) break;
      grants.delete(oldestKey);
    }
    const id = randomBytes(32).toString('base64url');
    const createdAt = now();
    const entry = {
      id,
      serverId: record.serverId || 'local',
      rootDir: record.rootDir,
      realRootDir: record.realRootDir ?? null,
      entryName: record.entryName,
      entryAbsPath: record.entryAbsPath,
      isPresentation: Boolean(record.isPresentation),
      presentation: record.presentation ?? null,
      nonPresentationRels: new Set(),
      createdAt,
      expiresAt: createdAt + ttlMs,
    };
    grants.set(id, entry);
    return entry;
  }

  function get(id) {
    if (typeof id !== 'string' || !GRANT_ID_RE.test(id)) return null;
    const entry = grants.get(id);
    if (!entry) return null;
    const current = now();
    if (current >= entry.expiresAt) {
      grants.delete(id);
      return null;
    }
    // Slide expiration and refresh LRU order on active reads.
    entry.expiresAt = current + ttlMs;
    grants.delete(id);
    grants.set(id, entry);
    return entry;
  }

  function remove(id) {
    if (typeof id !== 'string' || !GRANT_ID_RE.test(id)) return false;
    return grants.delete(id);
  }

  return {
    create,
    get,
    delete: remove,
    sweep,
    get size() { return grants.size; },
  };
}

function normalizeAllowedRoots(allowedRoots) {
  return allowedRoots && allowedRoots.length > 0
    ? allowedRoots.map(fromNativeInput)
    : [homedir()];
}

function expandHomePath(rawPath) {
  if (rawPath === '~' || rawPath.startsWith('~/')) {
    return homedir() + rawPath.slice(1);
  }
  return rawPath;
}

async function readHeadPrefix(realPath, maxBytes = 65536) {
  let handle;
  try {
    handle = await fs.open(fsPath(realPath), 'r');
    const buf = Buffer.allocUnsafe(maxBytes);
    const { bytesRead } = await handle.read(buf, 0, maxBytes, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle?.close().catch(() => {});
  }
}

export function createHtmlPreviewApiRouter({ store, allowedRoots = null, getRemoteContext = null } = {}) {
  const router = Router();
  const roots = normalizeAllowedRoots(allowedRoots);

  router.post('/', requireSameOrigin, async (req, res) => {
    try {
      const { path: rawPath, serverId: rawServerId = 'local', presentation: rawPresentation } = req.body || {};
      if (typeof rawPath !== 'string' || !rawPath.trim()) {
        return res.status(400).json({ success: false, data: null, error: 'Missing path parameter' });
      }
      const serverId = typeof rawServerId === 'string' && rawServerId.trim() ? rawServerId.trim() : 'local';
      if (serverId !== 'local' && !SERVER_ID_RE.test(serverId)) {
        return res.status(400).json({ success: false, data: null, error: 'Invalid serverId' });
      }
      const presentation = sanitizePresentationPayload(rawPresentation);

      if (serverId === 'local') {
        const expanded = expandHomePath(rawPath.trim());
        const target = await validateFilePath(expanded, roots);
        if (target.error) {
          return res.status(target.status).json({ success: false, data: null, error: target.error });
        }
        if (!target.info?.isHtml) {
          return res.status(400).json({ success: false, data: null, error: 'Not an HTML file' });
        }
        const realRootDir = dirname(target.realPath);
        const rootDir = dirname(target.absPath);
        const entryName = basename(target.absPath);
        let isPresentation = false;
        try {
          const headPrefix = await readHeadPrefix(target.realPath);
          isPresentation = hasPresentationMeta(headPrefix);
        } catch {
          isPresentation = false;
        }
        const grant = store.create({
          serverId: 'local',
          rootDir,
          realRootDir,
          entryName,
          entryAbsPath: target.absPath,
          isPresentation,
          presentation: isPresentation ? presentation : null,
        });
        return res.json({
          success: true,
          data: {
            grantId: grant.id,
            url: `/p/${grant.id}/${encodeURIComponent(entryName)}`,
            entryName,
            isPresentation,
            expiresAt: grant.expiresAt,
          },
          error: null,
        });
      }

      const remote = typeof getRemoteContext === 'function' ? getRemoteContext() : null;
      if (!remote || !remote.registry || !remote.links || !remote.registry.has(serverId)) {
        return res.status(404).json({ success: false, data: null, error: `Server ${serverId} is not registered` });
      }
      const mode = await remote.links.mode(serverId);
      if (mode !== 'node') {
        return res.status(400).json({ success: false, data: null, error: 'Remote server requires Anymux Node for multi-file HTML preview' });
      }
      const info = await remote.links.link(serverId).requestJson(
        'GET',
        '/api/files/info?path=' + encodeURIComponent(rawPath.trim()),
      );
      if (!info || info.isDirectory || !(info.isHtml || isHtmlExt(info.absPath || rawPath))) {
        return res.status(400).json({ success: false, data: null, error: 'Not an HTML file' });
      }
      const rootDir = posix.dirname(info.absPath);
      const entryName = posix.basename(info.absPath);
      let isPresentation = false;
      // Avoid eagerly pulling large (>2 MiB) remote plain HTML files over SSH just to probe presentation meta.
      if (presentation && (!Number.isFinite(info.size) || info.size <= REMOTE_PRESENTATION_PROBE_MAX_BYTES)) {
        try {
          const remoteContent = await remote.links.link(serverId).requestJson(
            'GET',
            '/api/files/content?path=' + encodeURIComponent(info.absPath),
          );
          if (typeof remoteContent?.content === 'string') {
            isPresentation = hasPresentationMeta(remoteContent.content);
          }
        } catch {
          isPresentation = false;
        }
      }
      const grant = store.create({
        serverId,
        rootDir,
        realRootDir: null,
        entryName,
        entryAbsPath: info.absPath,
        isPresentation,
        presentation: isPresentation ? presentation : null,
      });
      return res.json({
        success: true,
        data: {
          grantId: grant.id,
          url: `/p/${grant.id}/${encodeURIComponent(entryName)}`,
          entryName,
          isPresentation,
          expiresAt: grant.expiresAt,
        },
        error: null,
      });
    } catch (err) {
      const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
      return res.status(status).json({ success: false, data: null, error: err?.message || 'Failed to create preview site' });
    }
  });

  router.delete('/:grantId', requireSameOrigin, (req, res) => {
    const deleted = store.delete(req.params.grantId);
    res.json({ success: true, data: { deleted }, error: null });
  });

  return router;
}

function applySecurityHeaders(res, mime, htmlDoc) {
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Security-Policy', htmlDoc ? HTML_PREVIEW_CSP : ASSET_PREVIEW_CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
}

function sendPlainError(res, status, message) {
  if (res.headersSent) { res.destroy(); return; }
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Security-Policy', ASSET_PREVIEW_CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).send(message);
}

function hasBlockedSegment(targetPath) {
  const key = pathKey(targetPath);
  return GIT_SEGMENT_RE.test(key) || SENSITIVE_PATTERNS.some((p) => p.test(key));
}

export function createHtmlPreviewViewerRouter({ store, allowedRoots = null, getRemoteContext = null } = {}) {
  const router = Router();
  const roots = normalizeAllowedRoots(allowedRoots);
  const normalizedRoots = roots.map((r) => resolve(r));

  router.use('/:grantId', async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return sendPlainError(res, 405, 'Method not allowed');
      }
      const grant = store.get(req.params.grantId);
      if (!grant) {
        return sendPlainError(res, 404, 'Not found');
      }

      const qIndex = (req.url || '').indexOf('?');
      const rawSubpath = qIndex >= 0 ? req.url.slice(0, qIndex) : (req.url || '/');
      const rawQuery = qIndex >= 0 ? req.url.slice(qIndex) : '';

      const normalized = normalizeRelativePreviewPath(rawSubpath);
      if (normalized.error) {
        return sendPlainError(res, normalized.status, normalized.error);
      }

      if (!normalized.relativePath) {
        return res.redirect(302, `/p/${grant.id}/${encodeURIComponent(grant.entryName)}${rawQuery}`);
      }

      const rel = normalized.relativePath;
      const mime = getWebMimeType(rel);
      const htmlDoc = isHtmlExt(rel);

      if (grant.serverId === 'local') {
        const candidatePath = resolve(grant.realRootDir, rel);
        if (!isWithinRoots(candidatePath, [grant.realRootDir]) || hasBlockedSegment(candidatePath)) {
          return sendPlainError(res, 403, 'Access denied');
        }
        let realTarget;
        try {
          realTarget = await realpath(candidatePath);
        } catch {
          return sendPlainError(res, 404, 'Not found');
        }
        const realRoots = await Promise.all(normalizedRoots.map(async (root) => {
          try { return await realpath(root); } catch { return root; }
        }));
        if (
          !isWithinRoots(realTarget, [grant.realRootDir])
          || !isWithinRoots(realTarget, realRoots)
          || hasBlockedSegment(realTarget)
        ) {
          return sendPlainError(res, 403, 'Access denied');
        }
        let targetStat;
        try {
          targetStat = await stat(realTarget);
        } catch {
          return sendPlainError(res, 404, 'Not found');
        }
        if (!targetStat.isFile()) {
          return sendPlainError(res, 404, 'Not found');
        }

        if (htmlDoc && grant.isPresentation && grant.presentation) {
          let shouldInject = rel === grant.entryName;
          if (!shouldInject) {
            try {
              const headPrefix = await readHeadPrefix(realTarget);
              shouldInject = hasPresentationMeta(headPrefix);
            } catch {
              shouldInject = false;
            }
          }
          if (shouldInject) {
            if (targetStat.size > HTML_PREVIEW_MAX_BYTES) {
              return sendPlainError(res, 413, 'HTML file too large');
            }
            const rawHtml = await fs.readFile(fsPath(realTarget), 'utf8');
            const prepared = injectPresentationBridge(rawHtml, grant.presentation);
            applySecurityHeaders(res, mime, true);
            res.setHeader('Content-Length', Buffer.byteLength(prepared, 'utf8'));
            if (req.method === 'HEAD') return res.status(200).end();
            return res.status(200).send(prepared);
          }
        }

        applySecurityHeaders(res, mime, htmlDoc);
        return res.sendFile(fsPath(realTarget), { dotfiles: 'allow', cacheControl: false }, (err) => {
          if (!err || res.headersSent || res.destroyed) return;
          sendPlainError(res, err.status || 500, err.message || 'Read failed');
        });
      }

      // Remote Node file: stream through Hub's existing NodeLink with forced MIME + sandbox CSP.
      const remoteTarget = posix.resolve(grant.rootDir, rel);
      if (
        (!remoteTarget.startsWith(grant.rootDir + '/') && remoteTarget !== grant.rootDir)
        || hasBlockedSegment(remoteTarget)
      ) {
        return sendPlainError(res, 403, 'Access denied');
      }
      const remote = typeof getRemoteContext === 'function' ? getRemoteContext() : null;
      if (!remote || !remote.registry || !remote.links || !remote.registry.has(grant.serverId)) {
        return sendPlainError(res, 404, 'Not found');
      }
      if (htmlDoc && grant.isPresentation && grant.presentation && !grant.nonPresentationRels?.has(rel)) {
        try {
          const remoteDoc = await remote.links.link(grant.serverId).requestJson(
            'GET',
            '/api/files/content?path=' + encodeURIComponent(remoteTarget),
          );
          if (typeof remoteDoc?.content === 'string' && hasPresentationMeta(remoteDoc.content)) {
            if (Buffer.byteLength(remoteDoc.content, 'utf8') > HTML_PREVIEW_MAX_BYTES) {
              return sendPlainError(res, 413, 'HTML file too large');
            }
            const prepared = injectPresentationBridge(remoteDoc.content, grant.presentation);
            applySecurityHeaders(res, mime, true);
            res.setHeader('Content-Length', Buffer.byteLength(prepared, 'utf8'));
            if (req.method === 'HEAD') return res.status(200).end();
            return res.status(200).send(prepared);
          }
          grant.nonPresentationRels?.add(rel);
        } catch {
          // Fall back to direct streaming proxy on error or non-presentation remote HTML.
        }
      }
      return remote.links.link(grant.serverId).proxy(
        req,
        res,
        '/api/files/raw?path=' + encodeURIComponent(remoteTarget),
        {
          transformResponseHeaders(statusCode, upstreamHeaders) {
            const headers = { ...upstreamHeaders };
            delete headers['content-disposition'];
            delete headers['set-cookie'];
            delete headers['x-frame-options'];
            delete headers['content-security-policy'];
            delete headers['access-control-allow-origin'];
            delete headers['access-control-allow-credentials'];
            headers['x-content-type-options'] = 'nosniff';
            headers['referrer-policy'] = 'no-referrer';
            headers['cache-control'] = 'no-store';
            headers['access-control-allow-origin'] = '*';
            if (statusCode >= 200 && statusCode < 300) {
              headers['content-type'] = mime;
              headers['content-security-policy'] = htmlDoc ? HTML_PREVIEW_CSP : ASSET_PREVIEW_CSP;
            } else {
              headers['content-security-policy'] = ASSET_PREVIEW_CSP;
            }
            return headers;
          },
        },
      );
    } catch (err) {
      return sendPlainError(res, 500, err?.message || 'Preview error');
    }
  });

  return router;
}
