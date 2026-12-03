import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from 'cordis';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import HttpService from '../../plugins/http/index.js';
import * as authPlugin from '../../plugins/auth/index.js';
import { hashPassword } from '../../lib/auth.js';
import { resolveRuntimeConfig } from '../../lib/runtime-config.js';

const cleanups = [];

afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

async function createTempCert() {
  const dir = await mkdtemp(join(tmpdir(), 'anymux-http-local-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '2',
    '-keyout', key, '-out', cert, '-subj', '/CN=localhost',
  ], { stdio: 'ignore' });
  return { dir, cert, key };
}

function httpGet(url, { headers = {}, rejectUnauthorized = false } = {}) {
  const parsed = new URL(url);
  const client = parsed.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.request({
      hostname: parsed.hostname,
      port: parsed.port,
      path: parsed.pathname + parsed.search,
      method: 'GET',
      headers,
      ...(parsed.protocol === 'https:' ? { rejectUnauthorized } : {}),
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks),
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

function wsConnect(url, headers = {}) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers, perMessageDeflate: true });
    ws.on('open', () => {
      const extensions = ws.extensions;
      ws.close();
      resolve({ ok: true, extensions });
    });
    ws.on('unexpected-response', (_req, res) => {
      res.resume();
      resolve({ ok: false, status: res.statusCode });
    });
    ws.on('error', () => resolve({ ok: false, status: 0 }));
  });
}

describe('resolveRuntimeConfig localPort', () => {
  it('defaults localPort to port + 1 only when TLS is active and nodeOnly is false', () => {
    const tlsEnv = { PORT: '7681', TLS_CERT: '/tmp/c.pem', TLS_KEY: '/tmp/k.pem' };
    expect(resolveRuntimeConfig({ argv: ['node', 'panel'], env: tlsEnv }).localPort).toBe(7682);
    expect(resolveRuntimeConfig({ argv: ['node', 'panel'], env: { ...tlsEnv, LOCAL_PORT: '0' } }).localPort).toBeNull();
    expect(resolveRuntimeConfig({ argv: ['node', 'panel'], env: { ...tlsEnv, LOCAL_PORT: 'off' } }).localPort).toBeNull();
    expect(resolveRuntimeConfig({ argv: ['node', 'panel'], env: { ...tlsEnv, LOCAL_PORT: '17682' } }).localPort).toBe(17682);
    expect(resolveRuntimeConfig({ argv: ['node', 'panel'], env: { ...tlsEnv, NODE_ONLY: '1' } }).localPort).toBeNull();
    expect(resolveRuntimeConfig({ argv: ['node', 'panel'], env: { PORT: '7681' } }).localPort).toBeNull();
  });
});

describe('HttpService local uncompressed loopback channel', () => {
  it('serves uncompressed HTTP and non-deflate WS on 127.0.0.1 while keeping HTTPS compressed and auth-guarded', async () => {
    const { dir, cert, key } = await createTempCert();
    const endpointFile = join(dir, 'local-endpoint.json');
    const ctx = new Context();
    const launch = {
      host: '127.0.0.1',
      port: 0,
      localPort: 0,
      tls: { cert, key },
      httpPort: null,
      auth: true,
      nodeOnly: false,
      authCredentials: { username: 'owner', ...hashPassword('pw') },
      configDir: dir,
      tokenFileName: 'tokens.json',
    };
    ctx.provide('launch', launch);
    ctx.provide('node', { isNodeToken: () => false });

    const httpFiber = ctx.plugin(HttpService, { port: 0, localPort: 0, localEndpointPath: endpointFile });
    await httpFiber;
    cleanups.push(() => httpFiber.dispose());

    const authFiber = ctx.plugin(authPlugin);
    await authFiber;
    cleanups.push(() => authFiber.dispose());

    ctx.http.get('/api/large', () => ({ text: 'A'.repeat(4096) }));
    ctx.http.websocket('/ws/echo', ({ ws }) => {
      ws.send('hello');
    });

    const httpsRes = await httpGet(`https://127.0.0.1:${ctx.http.port}/api/large`, {
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    expect(httpsRes.status).toBe(200);
    expect(['br', 'gzip']).toContain(httpsRes.headers['content-encoding']);

    const localRes = await httpGet(`http://127.0.0.1:${ctx.http.localPort}/api/large`, {
      headers: { 'Accept-Encoding': 'br, gzip' },
    });
    expect(localRes.status).toBe(200);
    expect(localRes.headers['content-encoding']).toBeUndefined();
    expect(JSON.parse(localRes.body.toString('utf8')).text.length).toBe(4096);

    const localWs = await wsConnect(`ws://127.0.0.1:${ctx.http.localPort}/ws/echo`, {
      Origin: `http://127.0.0.1:${ctx.http.localPort}`,
    });
    expect(localWs.ok).toBe(true);
    expect(String(localWs.extensions || '')).not.toContain('permessage-deflate');

    // Security boundary: local loopback listener still enforces isTrustedLocalRequest.
    for (const badHeaders of [
      { Origin: 'https://evil.example' },
      { 'Sec-Fetch-Site': 'cross-site' },
      { Host: `evil.example:${ctx.http.localPort}` },
      { 'X-Forwarded-For': '10.0.0.1' },
    ]) {
      const denied = await httpGet(`http://127.0.0.1:${ctx.http.localPort}/api/large`, { headers: badHeaders });
      expect(denied.status).toBe(401);
      const deniedWs = await wsConnect(`ws://127.0.0.1:${ctx.http.localPort}/ws/echo`, badHeaders);
      expect(deniedWs.ok).toBe(false);
      expect(deniedWs.status).toBe(401);
    }

    const written = JSON.parse(await readFile(endpointFile, 'utf8'));
    expect(written).toMatchObject({
      url: `http://127.0.0.1:${ctx.http.localPort}/`,
      host: '127.0.0.1',
      port: ctx.http.localPort,
      externalProtocol: 'https',
      externalPort: ctx.http.port,
    });
    if (process.platform !== 'win32') {
      expect((await stat(endpointFile)).mode & 0o777).toBe(0o600);
    }
  });

  it('falls back to an ephemeral loopback port when requested localPort is in use', async () => {
    const { dir, cert, key } = await createTempCert();
    const blocker = createNetServer();
    await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    const occupiedPort = blocker.address().port;
    cleanups.push(() => new Promise((resolve) => blocker.close(resolve)));

    const endpointFile = join(dir, 'local-endpoint.json');
    const ctx = new Context();
    ctx.provide('launch', {
      host: '127.0.0.1',
      port: 0,
      localPort: occupiedPort,
      tls: { cert, key },
      httpPort: null,
      nodeOnly: false,
      configDir: dir,
    });

    const fiber = ctx.plugin(HttpService, { port: 0, localPort: occupiedPort, localEndpointPath: endpointFile });
    await fiber;
    cleanups.push(() => fiber.dispose());

    expect(ctx.http.localPort).toBeGreaterThan(0);
    expect(ctx.http.localPort).not.toBe(occupiedPort);
    const written = JSON.parse(await readFile(endpointFile, 'utf8'));
    expect(written.port).toBe(ctx.http.localPort);
  });

  it('does not open localServer when disabled or nodeOnly', async () => {
    const { dir, cert, key } = await createTempCert();
    for (const opts of [
      { localPort: null, nodeOnly: false },
      { localPort: 0, nodeOnly: true },
    ]) {
      const ctx = new Context();
      ctx.provide('launch', {
        host: '127.0.0.1',
        port: 0,
        localPort: opts.localPort,
        tls: { cert, key },
        httpPort: null,
        nodeOnly: opts.nodeOnly,
        configDir: dir,
      });
      const fiber = ctx.plugin(HttpService, { port: 0, localPort: opts.localPort });
      await fiber;
      expect(ctx.http.localServer).toBeNull();
      expect(ctx.http.localPort).toBeNull();
      await fiber.dispose();
    }
  });
});
