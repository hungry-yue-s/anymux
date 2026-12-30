import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createDownloadTicketApiRouter,
  createDownloadTicketStore,
  createDownloadTicketViewerRouter,
  DOWNLOAD_TICKET_MAX_ENTRIES,
  DOWNLOAD_TICKET_TTL_MS,
} from '../../../lib/api/download-ticket.js';
import { apply as applyAuth } from '../../../plugins/auth/index.js';
import { createToken } from '../../../lib/auth.js';
import { NodeLink } from '../../../lib/hub/node-link.js';

const cleanups = [];
afterEach(async () => {
  while (cleanups.length) {
    const fn = cleanups.pop();
    await fn();
  }
});

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'anymux-dl-ticket-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

describe('download-ticket API and streaming viewer', () => {
  it('requires Hub loginOnly auth, sets X-Anymux-Download-Ticket: 1, enforces same-origin, and streams local files safely', async () => {
    const dir = await makeTempDir();
    const targetFile = join(dir, '测试 报告.html');
    await writeFile(targetFile, '<h1>secret &amp; report</h1><script>alert(1)</script>');
    await writeFile(join(dir, '.env'), 'SECRET=nope');

    const outsideDir = await makeTempDir();
    const outsideFile = join(outsideDir, 'outside.txt');
    await writeFile(outsideFile, 'outside-data');
    await symlink(outsideFile, join(dir, 'escape.txt'));

    const app = express();
    const services = new Map();
    const launch = {
      auth: true,
      nodeOnly: false,
      configDir: dir,
      tokenFileName: 'tokens.json',
      authCredentials: { username: 'tester', salt: 's', hash: 'h' },
      host: '0.0.0.0',
      port: 7681,
      managedRuntime: false,
    };
    const fakeHttp = {
      port: 7681,
      config: { host: '0.0.0.0', tls: null },
      use(mw) { app.use(mw); },
      mount(prefix, handler, opts = {}) {
        if (opts.json !== false) app.use(prefix, express.json());
        app.use(prefix, handler);
      },
      useUpgrade() {},
    };
    let providedAuth = null;
    applyAuth({
      launch,
      http: fakeHttp,
      node: { isNodeToken: (tok) => tok === 'node-service-token' },
      effect() {},
      inject() {},
      provide(key, val) {
        services.set(key, val);
        if (key === 'auth') providedAuth = val;
      },
      get(key) { return services.get(key); },
    }, { trustLocal: false });

    const loginToken = createToken(providedAuth.tokens, { trusted: true });
    const store = createDownloadTicketStore();
    fakeHttp.mount('/api/download-tickets', createDownloadTicketApiRouter({
      store,
      allowedRoots: [dir],
      loginOnly: providedAuth.loginOnly,
    }));
    fakeHttp.mount('/dl', createDownloadTicketViewerRouter({
      store,
      allowedRoots: [dir],
    }), { json: false });

    const server = createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    cleanups.push(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;

    // 1. Unauthenticated & Node service tokens are rejected by loginOnly
    expect((await fetch(`${base}/api/download-tickets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: targetFile }),
    })).status).toBe(401);

    const nodeRes = await fetch(`${base}/api/download-tickets`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer node-service-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: targetFile }),
    });
    expect(nodeRes.status).toBe(401);

    // 2. Cross-origin POST rejected even with login token (requireSameOrigin)
    const csrfRes = await fetch(`${base}/api/download-tickets`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${loginToken}`,
        Origin: 'https://evil.example',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: targetFile }),
    });
    expect(csrfRes.status).toBe(403);
    expect(csrfRes.headers.get('x-anymux-download-ticket')).toBe('1');

    // 3. Missing file returns 404 WITH X-Anymux-Download-Ticket: 1 header
    const missingRes = await fetch(`${base}/api/download-tickets`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${loginToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: join(dir, 'missing.txt') }),
    });
    expect(missingRes.status).toBe(404);
    expect(missingRes.headers.get('x-anymux-download-ticket')).toBe('1');

    // 4. Sensitive files & escaping symlinks are blocked
    for (const forbidden of [join(dir, '.env'), outsideFile, join(dir, 'escape.txt')]) {
      const blockedRes = await fetch(`${base}/api/download-tickets`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${loginToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ path: forbidden }),
      });
      expect(blockedRes.status).toBe(403);
    }

    // 5. Issue ticket for CJK HTML file (no size limit, forces octet-stream)
    const issueRes = await fetch(`${base}/api/download-tickets`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${loginToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ path: targetFile, serverId: 'local' }),
    });
    expect(issueRes.status).toBe(200);
    expect(issueRes.headers.get('x-anymux-download-ticket')).toBe('1');
    const issued = await issueRes.json();
    expect(issued.success).toBe(true);
    expect(issued.data.ticket).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(issued.data.filename).toBe('测试 报告.html');
    expect(issued.data.url).toBe(`/dl/${issued.data.ticket}/${encodeURIComponent('测试 报告.html')}`);

    const dlUrl = `${base}${issued.data.url}`;

    // Filename mismatch -> 410 and does not consume uses
    const mismatchRes = await fetch(`${base}/dl/${issued.data.ticket}/other.html`);
    expect(mismatchRes.status).toBe(410);
    expect(mismatchRes.headers.get('cache-control')).toBe('no-store');
    expect(mismatchRes.headers.get('referrer-policy')).toBe('no-referrer');
    expect(mismatchRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(mismatchRes.headers.get('content-security-policy')).toBe('sandbox');

    // HEAD validates non-destructively multiple times
    for (let i = 0; i < 5; i += 1) {
      const headRes = await fetch(dlUrl, { method: 'HEAD' });
      expect(headRes.status).toBe(200);
      expect(headRes.headers.get('content-type')).toBe('application/octet-stream');
      expect(headRes.headers.get('content-disposition')).toContain(`filename*=UTF-8''${encodeURIComponent('测试 报告.html')}`);
      expect(headRes.headers.get('cache-control')).toBe('no-store');
      expect(headRes.headers.get('referrer-policy')).toBe('no-referrer');
      expect(headRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(headRes.headers.get('content-security-policy')).toBe('sandbox');
    }

    // Up to maxUses = 4 GET requests succeed (even without Authorization header / cookies)
    for (let i = 0; i < 4; i += 1) {
      const getRes = await fetch(dlUrl);
      expect(getRes.status).toBe(200);
      expect(getRes.headers.get('content-type')).toBe('application/octet-stream');
      expect(getRes.headers.get('content-disposition')).toMatch(/^attachment; filename="__ __\.html"; filename\*=UTF-8''/);
      expect(getRes.headers.get('content-security-policy')).toBe('sandbox');
      expect(await getRes.text()).toBe('<h1>secret &amp; report</h1><script>alert(1)</script>');
    }

    // 5th GET & HEAD return 410
    expect((await fetch(dlUrl)).status).toBe(410);
    expect((await fetch(dlUrl, { method: 'HEAD' })).status).toBe(410);
  });

  it('re-validates local files at redemption time (TOCTOU symlink protection), streams >2MB files with Range, enforces TTL & 64-entry cap', async () => {
    const dir = await makeTempDir();
    const outsideDir = await makeTempDir();
    const outsideSecret = join(outsideDir, 'secret.txt');
    await writeFile(outsideSecret, 'top-secret');

    const mutableFile = join(dir, 'swap.txt');
    await writeFile(mutableFile, 'safe');

    const largeFile = join(dir, 'large.bin');
    await writeFile(largeFile, '0123456789');
    await truncate(largeFile, 3 * 1024 * 1024);

    let now = 5_000_000;
    const store = createDownloadTicketStore({ nowFn: () => now });
    const app = express();
    app.use(express.json());
    app.use('/api/download-tickets', createDownloadTicketApiRouter({ store, allowedRoots: [dir] }));
    app.use('/dl', createDownloadTicketViewerRouter({ store, allowedRoots: [dir] }));
    const server = createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    cleanups.push(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const postTicket = (path) => fetch(`${base}/api/download-tickets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
    }).then(async (r) => ({ status: r.status, body: await r.json() }));

    // Large file > 2MB skips size limit and supports byte ranges
    const largeIssued = await postTicket(largeFile);
    expect(largeIssued.status).toBe(200);
    const rangeRes = await fetch(`${base}${largeIssued.body.data.url}`, { headers: { Range: 'bytes=0-9' } });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('content-type')).toBe('application/octet-stream');
    expect(rangeRes.headers.get('content-range')).toBe(`bytes 0-9/${3 * 1024 * 1024}`);
    expect(await rangeRes.text()).toBe('0123456789');

    // TOCTOU symlink swap after ticket issuance is caught at GET time
    const toctouIssued = await postTicket(mutableFile);
    expect(toctouIssued.status).toBe(200);
    await rm(mutableFile);
    await symlink(outsideSecret, mutableFile);
    const toctouGet = await fetch(`${base}${toctouIssued.body.data.url}`);
    expect(toctouGet.status).toBe(403);
    expect(await toctouGet.text()).not.toContain('top-secret');

    // TTL expiration
    const ttlFile = join(dir, 'ttl.txt');
    await writeFile(ttlFile, 'hello');
    const ttlIssued = await postTicket(ttlFile);
    now += DOWNLOAD_TICKET_TTL_MS + 1;
    expect((await fetch(`${base}${ttlIssued.body.data.url}`)).status).toBe(410);

    // Max 64 entries eviction
    const issuedUrls = [];
    for (let i = 0; i < DOWNLOAD_TICKET_MAX_ENTRIES + 5; i += 1) {
      const r = await postTicket(ttlFile);
      issuedUrls.push(r.body.data.url);
    }
    expect(store.size).toBe(DOWNLOAD_TICKET_MAX_ENTRIES);
    expect((await fetch(`${base}${issuedUrls[0]}`)).status).toBe(410);
    expect((await fetch(`${base}${issuedUrls[4]}`)).status).toBe(410);
    expect((await fetch(`${base}${issuedUrls[5]}`)).status).toBe(200);
    expect((await fetch(`${base}${issuedUrls.at(-1)}`)).status).toBe(200);

    // P1-1 regression: untrimmed POSIX filenames with trailing spaces resolve to the exact file, not a sibling
    const noSpace = join(dir, 'report.txt');
    const withSpace = join(dir, 'report.txt ');
    await writeFile(noSpace, 'no-space');
    await writeFile(withSpace, 'with-space');
    const spaceTicket = await postTicket(withSpace);
    expect(spaceTicket.status).toBe(200);
    expect(await (await fetch(`${base}${spaceTicket.body.data.url}`)).text()).toBe('with-space');

    // P1-2 regression: long filenames with astral-plane emoji never split UTF-16 surrogate pairs in sanitizeDownloadFilename
    const emojiName = 'a'.repeat(179) + '😀.txt';
    const emojiFile = join(dir, emojiName);
    await writeFile(emojiFile, 'emoji-ok');
    const emojiTicket = await postTicket(emojiFile);
    expect(emojiTicket.status).toBe(200);
    expect(emojiTicket.body.data.filename).toBe('a'.repeat(179) + '😀');
    expect(await (await fetch(`${base}${emojiTicket.body.data.url}`)).text()).toBe('emoji-ok');
  });

  it('proxies remote Node downloads through NodeLink and overrides unsafe upstream headers', async () => {
    const upstream = http.createServer((req, res) => {
      expect(req.headers.authorization).toBe('Bearer remote-node-secret');
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/api/files/raw' && u.searchParams.get('path') === '/srv/work/bundle.js' && u.searchParams.get('download') === '1') {
        res.writeHead(200, {
          'content-type': 'text/javascript; charset=utf-8',
          'content-disposition': 'inline; filename="wrong.txt"',
          'set-cookie': 'session=leak',
          'x-frame-options': 'DENY',
          'access-control-allow-origin': 'https://bad.example',
          'access-control-allow-credentials': 'true',
        });
        res.end('console.log("remote ok");');
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });
    await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
    cleanups.push(() => new Promise((r) => upstream.close(r)));
    const upstreamPort = upstream.address().port;

    const connection = {
      id: 'remote-1',
      server: { id: 'remote-1' },
      resolveTarget: vi.fn(async () => ({ host: '127.0.0.1', port: 22, proxied: false })),
      fetchPairing: vi.fn(async () => ({
        protocol: 1,
        host: '127.0.0.1',
        port: upstreamPort,
        tls: false,
        tlsFingerprint: null,
        token: 'remote-node-secret',
      })),
      openForward: vi.fn(() => {
        const child = new EventEmitter();
        child.exitCode = null;
        child.kill = vi.fn(() => { child.exitCode = 0; child.emit('exit', 0, null); });
        return { child, whenFailed: new Promise(() => {}) };
      }),
    };
    const link = new NodeLink({ connection, freePort: async () => upstreamPort });
    cleanups.push(() => { link.close(); });

    const remoteCtx = {
      registry: { has: (id) => id === 'remote-1' },
      links: { mode: async () => 'node', link: () => link },
    };

    const store = createDownloadTicketStore();
    const app = express();
    app.use(express.json());
    app.use('/api/download-tickets', createDownloadTicketApiRouter({ store, getRemoteContext: () => remoteCtx }));
    app.use('/dl', createDownloadTicketViewerRouter({ store, getRemoteContext: () => remoteCtx }));
    const server = createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    cleanups.push(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const postTicket = (payload) => fetch(`${base}/api/download-tickets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then(async (r) => ({ status: r.status, body: await r.json() }));

    // Traversal / sensitive / missing server rejected
    expect((await postTicket({ path: '/srv/../etc/passwd', serverId: 'remote-1' })).status).toBe(400);
    expect((await postTicket({ path: '/srv/.env', serverId: 'remote-1' })).status).toBe(403);
    expect((await postTicket({ path: '/srv/work/bundle.js', serverId: 'ghost' })).status).toBe(404);

    const created = await postTicket({ path: '/srv/work/bundle.js', serverId: 'remote-1' });
    expect(created.status).toBe(200);
    expect(created.body.data.url).toMatch(/^\/dl\/[A-Za-z0-9_-]{32}\/bundle\.js$/);

    const dlRes = await fetch(`${base}${created.body.data.url}`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get('content-type')).toBe('application/octet-stream');
    expect(dlRes.headers.get('content-disposition')).toBe('attachment; filename="bundle.js"; filename*=UTF-8\'\'bundle.js');
    expect(dlRes.headers.get('cache-control')).toBe('no-store');
    expect(dlRes.headers.get('referrer-policy')).toBe('no-referrer');
    expect(dlRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(dlRes.headers.get('content-security-policy')).toBe('sandbox');
    expect(dlRes.headers.get('set-cookie')).toBeNull();
    expect(dlRes.headers.get('x-frame-options')).toBeNull();
    expect(dlRes.headers.get('access-control-allow-origin')).toBeNull();
    expect(dlRes.headers.get('access-control-allow-credentials')).toBeNull();
    expect(await dlRes.text()).toBe('console.log("remote ok");');
  });
});
