import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoamingRouter, createCaTicketRouter, createCaTicketStore, apply as applyRoaming } from '../../plugins/roaming/index.js';
import { apply as applyAuth } from '../../plugins/auth/index.js';
import { createToken } from '../../lib/auth.js';

const cleanups = [];
afterEach(async () => {
  while (cleanups.length) {
    const fn = cleanups.pop();
    await fn();
  }
});

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'anymux-ca-ticket-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function createFakeHttp(app) {
  return {
    port: 7681,
    config: { host: '0.0.0.0', tls: null },
    use(mw) { app.use(mw); },
    mount(prefix, handler, opts = {}) {
      if (opts.json !== false) app.use(prefix, express.json());
      app.use(prefix, handler);
    },
    useUpgrade() {},
  };
}

describe('B-SHELL-7 Option 1: CA download ticket endpoints & Hub auth guard', () => {
  it('requires Hub auth on POST /api/roaming/ca-ticket, issues bounded TTL/maxUses tickets, keeps GET /api/roaming/ca.crt, and serves public /roaming/ca/:ticket/anymux-ca.crt', async () => {
    const dir = makeTempDir();
    const caDir = join(dir, 'ca');
    mkdirSync(caDir, { recursive: true });
    const caPath = join(caDir, 'ca.crt');
    const caBody = '-----BEGIN CERTIFICATE-----\nTEST-CA-CERT\n-----END CERTIFICATE-----\n';
    writeFileSync(caPath, caBody);

    const app = express();
    const http = createFakeHttp(app);
    const services = new Map();
    const launch = {
      auth: true,
      nodeOnly: false,
      configDir: dir,
      tokenFileName: 'tokens.json',
      authCredentials: { username: 'tester', salt: 's', hash: 'h' },
      host: '0.0.0.0',
      port: 7681,
      tls: { cert: join(dir, 'cert.pem'), key: join(dir, 'key.pem'), ca: caPath },
      managedRuntime: false,
    };

    const nodeService = {
      isNodeToken: (tok) => tok === 'node-service-token',
      refreshPairing: vi.fn(),
    };

    let providedAuth = null;
    const authCtx = {
      launch,
      http,
      node: nodeService,
      effect() {},
      inject() {},
      provide(key, val) {
        services.set(key, val);
        if (key === 'auth') providedAuth = val;
      },
      get(key) { return services.get(key); },
    };
    applyAuth(authCtx, { trustLocal: false });
    const loginToken = createToken(providedAuth.tokens, { trusted: true });

    applyRoaming({
      launch,
      http,
      auth: providedAuth,
      effect() {},
      inject() {},
      provide(key, val) { services.set(key, val); },
      get(key) { return services.get(key); },
    });

    const server = createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    cleanups.push(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;

    // 1. Unauthenticated POST /api/roaming/ca-ticket -> 401
    const unauthRes = await fetch(`${base}/api/roaming/ca-ticket`, { method: 'POST' });
    expect(unauthRes.status).toBe(401);

    // 2. Node service token on POST /api/roaming/ca-ticket -> 401 (loginOnly rejects node tokens)
    const nodeTokRes = await fetch(`${base}/api/roaming/ca-ticket`, {
      method: 'POST',
      headers: { Authorization: 'Bearer node-service-token' },
    });
    expect(nodeTokRes.status).toBe(401);

    // 3. Authenticated POST /api/roaming/ca-ticket -> 200 with ticket & /roaming/ca/:ticket/anymux-ca.crt
    const issueRes = await fetch(`${base}/api/roaming/ca-ticket`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${loginToken}` },
    });
    expect(issueRes.status).toBe(200);
    const issued = await issueRes.json();
    expect(issued.success).toBe(true);
    expect(issued.data.ticket).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(issued.data.url).toBe(`/roaming/ca/${issued.data.ticket}/anymux-ca.crt`);
    expect(issued.data.expiresAt).toBeGreaterThan(Date.now());

    const downloadUrl = `${base}${issued.data.url}`;

    // 4. Unauthenticated HEAD validates without consuming uses
    for (let i = 0; i < 3; i += 1) {
      const headRes = await fetch(downloadUrl, { method: 'HEAD' });
      expect(headRes.status).toBe(200);
      expect(headRes.headers.get('content-type')).toContain('application/x-x509-ca-cert');
      expect(headRes.headers.get('content-disposition')).toBe('attachment; filename="anymux-ca.crt"');
      expect(headRes.headers.get('cache-control')).toBe('no-store');
      expect(headRes.headers.get('referrer-policy')).toBe('no-referrer');
      expect(headRes.headers.get('x-content-type-options')).toBe('nosniff');
    }

    // 5. Unauthenticated GET works up to maxUses = 2 (iOS Safari -> Profile handoff), then 3rd GET & HEAD return 410
    const get1 = await fetch(downloadUrl);
    expect(get1.status).toBe(200);
    expect(get1.headers.get('cache-control')).toBe('no-store');
    expect(get1.headers.get('referrer-policy')).toBe('no-referrer');
    expect(get1.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await get1.text()).toBe(caBody);

    // HEAD between 1st and 2nd GET still succeeds
    expect((await fetch(downloadUrl, { method: 'HEAD' })).status).toBe(200);

    const get2 = await fetch(downloadUrl);
    expect(get2.status).toBe(200);
    expect(await get2.text()).toBe(caBody);

    const get3 = await fetch(downloadUrl);
    expect(get3.status).toBe(410);
    expect(get3.headers.get('cache-control')).toBe('no-store');
    expect(get3.headers.get('referrer-policy')).toBe('no-referrer');
    expect(get3.headers.get('x-content-type-options')).toBe('nosniff');

    const headAfterExhausted = await fetch(downloadUrl, { method: 'HEAD' });
    expect(headAfterExhausted.status).toBe(410);

    // 6. Invalid format or unknown ticket -> 410
    expect((await fetch(`${base}/roaming/ca/bad!/anymux-ca.crt`)).status).toBe(410);
    expect((await fetch(`${base}/roaming/ca/nonexistent_ticket_123456/anymux-ca.crt`)).status).toBe(410);

    // 7. Existing GET /api/roaming/ca.crt stays intact
    const legacyCaRes = await fetch(`${base}/api/roaming/ca.crt`, {
      headers: { Authorization: `Bearer ${loginToken}` },
    });
    expect(legacyCaRes.status).toBe(200);
    expect(await legacyCaRes.text()).toBe(caBody);
  });

  it('returns 404 when CA cert is missing, enforces 60s TTL expiration, and caps in-memory ticket Map at 64 entries', async () => {
    const dir = makeTempDir();
    let now = 1_000_000;
    const caTickets = createCaTicketStore({ nowFn: () => now });

    const app = express();
    app.use(express.json());
    const launch = {
      configDir: dir,
      host: '0.0.0.0',
      port: 7681,
      tls: { cert: join(dir, 'cert.pem'), key: join(dir, 'key.pem'), ca: join(dir, 'ca/ca.crt') },
      managedRuntime: false,
    };
    app.use('/api/roaming', createRoamingRouter({ launch, http: { port: 7681, config: launch }, caTickets }));
    app.use('/roaming/ca', createCaTicketRouter({ launch, http: { port: 7681, config: launch }, caTickets }));

    const server = createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    cleanups.push(() => new Promise((r) => server.close(r)));
    const base = `http://127.0.0.1:${server.address().port}`;

    // Missing CA -> 404 JSON
    const missingRes = await fetch(`${base}/api/roaming/ca-ticket`, { method: 'POST' });
    expect(missingRes.status).toBe(404);
    expect((await missingRes.json()).success).toBe(false);

    // Create CA cert
    mkdirSync(join(dir, 'ca'), { recursive: true });
    writeFileSync(join(dir, 'ca/ca.crt'), 'CERT-BYTES');

    // TTL expiry after 60_000ms
    const res1 = await (await fetch(`${base}/api/roaming/ca-ticket`, { method: 'POST' })).json();
    now += 60_001;
    expect((await fetch(`${base}${res1.data.url}`)).status).toBe(410);

    // Bounded to 64 entries: issue 70 tickets -> oldest evicted, newest valid, Map size <= 64
    const urls = [];
    for (let i = 0; i < 70; i += 1) {
      const issued = await (await fetch(`${base}/api/roaming/ca-ticket`, { method: 'POST' })).json();
      urls.push(issued.data.url);
    }
    expect(caTickets.entries.size).toBe(64);
    expect((await fetch(`${base}${urls[0]}`)).status).toBe(410);
    expect((await fetch(`${base}${urls[5]}`)).status).toBe(410);
    expect((await fetch(`${base}${urls[6]}`)).status).toBe(200);
    expect((await fetch(`${base}${urls[69]}`)).status).toBe(200);
  });
});
