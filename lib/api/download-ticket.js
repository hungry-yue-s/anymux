import { randomBytes } from 'node:crypto';
import { homedir as nativeHomedir } from 'node:os';
import { basename, posix } from 'node:path';
import express from 'express';
import { IS_WINDOWS, msysHomeRoots, toNativePath } from '../msys.js';
import { fromNativeInput, pathKey, SENSITIVE_PATTERNS, validateFilePath } from './files.js';
import { requireSameOrigin } from './same-origin.js';

export const DOWNLOAD_TICKET_TTL_MS = 120_000;
export const DOWNLOAD_TICKET_MAX_ENTRIES = 64;
export const DOWNLOAD_TICKET_MAX_USES = 4;

const DOWNLOAD_TICKET_RE = /^[A-Za-z0-9_-]{32,64}$/;
const SERVER_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

const fsPath = IS_WINDOWS ? (p) => toNativePath(p) : (p) => p;
const homedir = IS_WINDOWS ? () => msysHomeRoots()[0] || nativeHomedir() : nativeHomedir;

function normalizeAllowedRoots(allowedRoots) {
  return allowedRoots && allowedRoots.length > 0
    ? allowedRoots.map(fromNativeInput)
    : [homedir()];
}

export function sanitizeDownloadFilename(rawName) {
  const cleaned = String(rawName || '')
    .replace(/[\r\n\x00-\x1f\x7f\\/]/g, '_')
    .trim();
  const safe = Array.from(cleaned).map((ch) => {
    const cp = ch.codePointAt(0);
    return (cp >= 0xd800 && cp <= 0xdfff) ? '_' : ch;
  }).slice(0, 180).join('');
  if (!safe || safe === '.' || safe === '..') return 'download';
  return safe;
}

function formatContentDisposition(filename) {
  const asciiName = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '\\$&');
  const utf8Name = encodeURIComponent(filename);
  return `attachment; filename="${asciiName}"; filename*=UTF-8''${utf8Name}`;
}

function applyCommonSecurityHeaders(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', 'sandbox');
}

function sendTicketGone(res) {
  if (res.headersSent) {
    res.destroy();
    return undefined;
  }
  applyCommonSecurityHeaders(res);
  return res.status(410).type('html').send(
    '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>下载链接已失效</title></head>'
    + '<body><main><h1>下载链接已失效</h1>'
    + '<p>临时下载凭证已过期或已使用，请返回面板重新下载。</p></main></body></html>',
  );
}

function sendPlainError(res, status, message) {
  if (res.headersSent) {
    res.destroy();
    return undefined;
  }
  applyCommonSecurityHeaders(res);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  return res.status(status).send(message);
}

export function createDownloadTicketStore({
  ttlMs = DOWNLOAD_TICKET_TTL_MS,
  maxEntries = DOWNLOAD_TICKET_MAX_ENTRIES,
  maxUses = DOWNLOAD_TICKET_MAX_USES,
  nowFn = Date.now,
} = {}) {
  const entries = new Map();

  function sweep(now = nowFn()) {
    let removed = 0;
    for (const [key, entry] of entries) {
      if (!entry || entry.expiresAt <= now || entry.uses >= entry.maxUses) {
        entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  function issue({ path, serverId = 'local', filename }) {
    const now = nowFn();
    sweep(now);
    while (entries.size >= maxEntries) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      entries.delete(oldestKey);
    }
    const ticket = randomBytes(24).toString('base64url');
    const expiresAt = now + ttlMs;
    const safeName = sanitizeDownloadFilename(filename);
    entries.set(ticket, {
      ticket,
      path,
      serverId,
      filename: safeName,
      createdAt: now,
      expiresAt,
      uses: 0,
      maxUses,
    });
    return { ticket, filename: safeName, expiresAt };
  }

  function peek(ticket) {
    if (typeof ticket !== 'string' || !DOWNLOAD_TICKET_RE.test(ticket)) return null;
    const entry = entries.get(ticket);
    if (!entry) return null;
    const now = nowFn();
    if (entry.expiresAt <= now || entry.uses >= entry.maxUses) {
      entries.delete(ticket);
      return null;
    }
    return entry;
  }

  function consume(ticket) {
    const entry = peek(ticket);
    if (!entry) return null;
    entry.uses += 1;
    if (entry.uses >= entry.maxUses) {
      entries.delete(ticket);
    }
    return entry;
  }

  function clear() {
    entries.clear();
  }

  return {
    issue,
    peek,
    consume,
    sweep,
    clear,
    get size() { return entries.size; },
  };
}

export function createDownloadTicketApiRouter({
  store = null,
  allowedRoots = null,
  getRemoteContext = null,
  loginOnly = null,
} = {}) {
  const router = express.Router();
  const ticketStore = store || createDownloadTicketStore();
  const roots = normalizeAllowedRoots(allowedRoots);

  router.use((_req, res, next) => {
    res.set('X-Anymux-Download-Ticket', '1');
    next();
  });
  if (typeof loginOnly === 'function') router.use(loginOnly);
  router.use(requireSameOrigin);

  router.post('/', async (req, res) => {
    try {
      const { path: rawPath, serverId: rawServerId = 'local' } = req.body || {};
      if (typeof rawPath !== 'string' || !rawPath.trim()) {
        return res.status(400).json({ success: false, data: null, error: 'Missing path parameter' });
      }
      const serverId = typeof rawServerId === 'string' && rawServerId.trim() ? rawServerId.trim() : 'local';
      if (serverId !== 'local' && !SERVER_ID_RE.test(serverId)) {
        return res.status(400).json({ success: false, data: null, error: 'Invalid serverId' });
      }

      if (serverId === 'local') {
        const target = await validateFilePath(fromNativeInput(rawPath), roots, { skipSizeLimit: true });
        if (target.error) {
          return res.status(target.status).json({ success: false, data: null, error: target.error });
        }
        const filename = sanitizeDownloadFilename(basename(target.absPath));
        const issued = ticketStore.issue({ path: target.absPath, serverId: 'local', filename });
        return res.json({
          success: true,
          data: {
            ticket: issued.ticket,
            filename: issued.filename,
            expiresAt: issued.expiresAt,
            url: `/dl/${issued.ticket}/${encodeURIComponent(issued.filename)}`,
          },
          error: null,
        });
      }

      const remote = typeof getRemoteContext === 'function' ? getRemoteContext() : null;
      if (!remote || !remote.registry || !remote.links || !remote.registry.has(serverId)) {
        return res.status(404).json({ success: false, data: null, error: `Server ${serverId} is not registered` });
      }
      if (typeof remote.links.mode === 'function') {
        const mode = await remote.links.mode(serverId);
        if (mode !== 'node') {
          return res.status(400).json({ success: false, data: null, error: 'Remote server requires Anymux Node for file download' });
        }
      }

      const cleanPath = rawPath;
      if (
        !cleanPath
        || cleanPath.includes('\0')
        || /[\x00-\x1f\x7f]/.test(cleanPath)
        || cleanPath.includes('\\')
        || /(^|\/)\.\.(\/|$)/.test(cleanPath)
        || cleanPath.endsWith('/')
      ) {
        return res.status(400).json({ success: false, data: null, error: 'Invalid path parameter' });
      }
      if (SENSITIVE_PATTERNS.some((p) => p.test(pathKey(cleanPath)))) {
        return res.status(403).json({ success: false, data: null, error: 'Access denied' });
      }

      const filename = sanitizeDownloadFilename(posix.basename(cleanPath));
      const issued = ticketStore.issue({ path: cleanPath, serverId, filename });
      return res.json({
        success: true,
        data: {
          ticket: issued.ticket,
          filename: issued.filename,
          expiresAt: issued.expiresAt,
          url: `/dl/${issued.ticket}/${encodeURIComponent(issued.filename)}`,
        },
        error: null,
      });
    } catch (err) {
      const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
      return res.status(status).json({ success: false, data: null, error: err?.message || 'Failed to issue download ticket' });
    }
  });

  return router;
}

export function createDownloadTicketViewerRouter({
  store = null,
  allowedRoots = null,
  getRemoteContext = null,
} = {}) {
  const router = express.Router();
  const ticketStore = store || createDownloadTicketStore();
  const roots = normalizeAllowedRoots(allowedRoots);

  async function handleDownload(req, res, { isHead }) {
    try {
      const ticket = req.params?.ticket;
      const requestedName = req.params?.filename;
      const peeked = ticketStore.peek(ticket);
      if (!peeked || requestedName !== peeked.filename) {
        return sendTicketGone(res);
      }
      const entry = isHead ? peeked : ticketStore.consume(ticket);
      if (!entry) {
        return sendTicketGone(res);
      }

      if (entry.serverId === 'local') {
        const result = await validateFilePath(entry.path, roots, { skipSizeLimit: true });
        if (result.error) {
          return sendPlainError(res, result.status, result.error);
        }
        applyCommonSecurityHeaders(res);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Disposition', formatContentDisposition(entry.filename));
        return res.sendFile(fsPath(result.realPath), { dotfiles: 'allow', cacheControl: false }, (err) => {
          if (!err || res.headersSent || res.destroyed) return;
          sendPlainError(res, err.status || 500, err.message || 'Read failed');
        });
      }

      const remote = typeof getRemoteContext === 'function' ? getRemoteContext() : null;
      if (!remote || !remote.registry || !remote.links || !remote.registry.has(entry.serverId)) {
        return sendPlainError(res, 404, 'Not found');
      }
      return remote.links.link(entry.serverId).proxy(
        req,
        res,
        '/api/files/raw?path=' + encodeURIComponent(entry.path) + '&download=1',
        {
          transformResponseHeaders(statusCode, upstreamHeaders) {
            const headers = { ...upstreamHeaders };
            delete headers['content-disposition'];
            delete headers['content-type'];
            delete headers['set-cookie'];
            delete headers['x-frame-options'];
            delete headers['content-security-policy'];
            delete headers['access-control-allow-origin'];
            delete headers['access-control-allow-credentials'];
            headers['cache-control'] = 'no-store';
            headers['referrer-policy'] = 'no-referrer';
            headers['x-content-type-options'] = 'nosniff';
            headers['content-security-policy'] = 'sandbox';
            if (statusCode >= 200 && statusCode < 300) {
              headers['content-type'] = 'application/octet-stream';
              headers['content-disposition'] = formatContentDisposition(entry.filename);
            } else {
              headers['content-type'] = upstreamHeaders['content-type'] || 'text/plain; charset=utf-8';
            }
            return headers;
          },
        },
      );
    } catch (err) {
      return sendPlainError(res, 500, err?.message || 'Download error');
    }
  }

  router.head('/:ticket/:filename', (req, res) => handleDownload(req, res, { isHead: true }));
  router.get('/:ticket/:filename', (req, res) => handleDownload(req, res, { isHead: false }));

  router.use((_req, res) => sendPlainError(res, 404, 'Not Found'));

  return router;
}
