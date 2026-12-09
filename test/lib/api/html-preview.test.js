import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import request from 'supertest';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ASSET_PREVIEW_CSP,
  createHtmlPreviewApiRouter,
  createHtmlPreviewStore,
  createHtmlPreviewViewerRouter,
  HTML_PREVIEW_CSP,
  injectPresentationBridge,
  sanitizePresentationPayload,
} from '../../../lib/api/html-preview.js';
import { NodeLink } from '../../../lib/hub/node-link.js';

const tempDirs = [];
const servers = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

function validPresentation() {
  return {
    parentOrigin: 'https://panel.test',
    theme: {
      type: 'anymux:presentation-theme',
      version: 1,
      themeId: 'github-light',
      colorScheme: 'light',
      tokens: {
        '--pp-bg': '#ffffff',
        '--pp-surface': '#f6f8fa',
        '--pp-fg': '#24292f',
      },
      appearance: { material: 'solid', transparency: 0, glassIntensity: 0 },
    },
  };
}

describe('html-preview capability sites', () => {
  it('serves relative assets with standard Web MIME types and strict sandbox CSP headers', async () => {
    const root = await mkdtemp(join(tmpdir(), 'anymux-html-site-'));
    tempDirs.push(root);
    const siteDir = join(root, 'art-v1');
    await mkdir(join(siteDir, 'direction-a'), { recursive: true });
    await writeFile(join(siteDir, 'style-board-review.html'), '<!doctype html><img src="./direction-a/A-T2.png"><iframe src="./phone-mockup.html?style=a"></iframe>');
    await writeFile(join(siteDir, 'phone-mockup.html'), '<!doctype html><p>phone</p>');
    await writeFile(join(siteDir, 'direction-a', 'A-T2.png'), Buffer.from('PNGDATA'));
    await writeFile(join(siteDir, 'app.js'), 'export const x = 1;');
    await writeFile(join(siteDir, 'style.css'), 'body{color:red}');
    await writeFile(join(siteDir, 'icon.svg'), '<svg/>');
    await writeFile(join(siteDir, 'data.json'), '{"ok":true}');
    await writeFile(join(siteDir, 'font.woff2'), Buffer.from('wOF2'));

    const store = createHtmlPreviewStore();
    const app = express();
    app.use(express.json());
    app.use('/api/preview-sites', createHtmlPreviewApiRouter({ store, allowedRoots: [root] }));
    app.use('/p', createHtmlPreviewViewerRouter({ store, allowedRoots: [root] }));

    const created = await request(app)
      .post('/api/preview-sites')
      .send({ path: join(siteDir, 'style-board-review.html'), serverId: 'local' });
    expect(created.status).toBe(200);
    expect(created.body.success).toBe(true);
    const { grantId, url } = created.body.data;
    expect(url).toBe(`/p/${grantId}/style-board-review.html`);

    const rootRedirect = await request(app).get(`/p/${grantId}/?style=a`);
    expect(rootRedirect.status).toBe(302);
    expect(rootRedirect.headers.location).toBe(`/p/${grantId}/style-board-review.html?style=a`);

    const htmlRes = await request(app).get(url);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers['content-type']).toContain('text/html');
    expect(htmlRes.headers['content-security-policy']).toBe(HTML_PREVIEW_CSP);
    expect(htmlRes.headers['content-security-policy']).not.toContain('allow-same-origin');
    expect(htmlRes.headers['content-security-policy']).not.toContain('allow-top-navigation');
    expect(htmlRes.headers['x-content-type-options']).toBe('nosniff');
    expect(htmlRes.headers['referrer-policy']).toBe('no-referrer');
    expect(htmlRes.headers['cache-control']).toBe('no-store');
    expect(htmlRes.headers['access-control-allow-origin']).toBe('*');
    expect(htmlRes.headers['access-control-allow-credentials']).toBeUndefined();

    const subHtml = await request(app).get(`/p/${grantId}/phone-mockup.html?style=a`);
    expect(subHtml.status).toBe(200);
    expect(subHtml.headers['content-type']).toContain('text/html');
    expect(subHtml.headers['content-security-policy']).toBe(HTML_PREVIEW_CSP);

    const pngRes = await request(app).get(`/p/${grantId}/direction-a/A-T2.png`);
    expect(pngRes.status).toBe(200);
    expect(pngRes.headers['content-type']).toBe('image/png');
    expect(pngRes.body.toString()).toBe('PNGDATA');

    const jsRes = await request(app).get(`/p/${grantId}/app.js`);
    expect(jsRes.headers['content-type']).toContain('text/javascript');
    expect(jsRes.headers['content-security-policy']).toBe(ASSET_PREVIEW_CSP);

    const cssRes = await request(app).get(`/p/${grantId}/style.css`);
    expect(cssRes.headers['content-type']).toContain('text/css');

    const svgRes = await request(app).get(`/p/${grantId}/icon.svg`);
    expect(svgRes.headers['content-type']).toContain('image/svg+xml');
    expect(svgRes.headers['content-security-policy']).toBe(ASSET_PREVIEW_CSP);

    const jsonRes = await request(app).get(`/p/${grantId}/data.json`);
    expect(jsonRes.headers['content-type']).toContain('application/json');

    const fontRes = await request(app).get(`/p/${grantId}/font.woff2`);
    expect(fontRes.headers['content-type']).toBe('font/woff2');
  });

  it('blocks directory traversal, escaping symlinks (even inside allowedRoots), .git, and sensitive files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'anymux-html-sec-'));
    tempDirs.push(root);
    const siteDir = join(root, 'site');
    const siblingDir = join(root, 'sibling-secret');
    await mkdir(join(siteDir, '.git'), { recursive: true });
    await mkdir(siblingDir, { recursive: true });
    await writeFile(join(siteDir, 'index.html'), '<h1>ok</h1>');
    await writeFile(join(siteDir, '.env'), 'SECRET=1');
    await writeFile(join(siteDir, 'private.key'), 'KEY');
    await writeFile(join(siteDir, '.git', 'config'), '[core]');
    await writeFile(join(siblingDir, 'leak.txt'), 'secret');
    await symlink(join(siblingDir, 'leak.txt'), join(siteDir, 'escape-link.txt'));

    const store = createHtmlPreviewStore();
    const app = express();
    app.use(express.json());
    app.use('/api/preview-sites', createHtmlPreviewApiRouter({ store, allowedRoots: [root] }));
    app.use('/p', createHtmlPreviewViewerRouter({ store, allowedRoots: [root] }));

    const created = await request(app)
      .post('/api/preview-sites')
      .send({ path: join(siteDir, 'index.html'), serverId: 'local' });
    const { grantId } = created.body.data;

    for (const badPath of [
      `/p/${grantId}/..%2f..%2fetc/passwd`,
      `/p/${grantId}/..%2fsibling-secret/leak.txt`,
      `/p/${grantId}/..%5csibling-secret/leak.txt`,
      `/p/${grantId}/.git/config`,
      `/p/${grantId}/.env`,
      `/p/${grantId}/private.key`,
      `/p/${grantId}/escape-link.txt`,
    ]) {
      const res = await request(app).get(badPath);
      expect(res.status, `expected 403 for ${badPath}`).toBe(403);
    }
  });

  it('enforces TTL expiration, sliding refresh, maxGrants eviction, and explicit revocation', async () => {
    let clock = 1000;
    const store = createHtmlPreviewStore({ ttlMs: 100, maxGrants: 2, now: () => clock });
    const g1 = store.create({ serverId: 'local', rootDir: '/a', realRootDir: '/a', entryName: 'a.html', entryAbsPath: '/a/a.html' });
    clock = 1050;
    expect(store.get(g1.id)).not.toBeNull(); // slides expiry to 1150
    const g2 = store.create({ serverId: 'local', rootDir: '/b', realRootDir: '/b', entryName: 'b.html', entryAbsPath: '/b/b.html' });
    expect(store.size).toBe(2);
    // Adding a third evicts the LRU (g1 was touched at 1050, g2 created at 1050; g1 is older in insertion order).
    const g3 = store.create({ serverId: 'local', rootDir: '/c', realRootDir: '/c', entryName: 'c.html', entryAbsPath: '/c/c.html' });
    expect(store.size).toBe(2);
    expect(store.get(g1.id)).toBeNull();
    expect(store.get(g2.id)).not.toBeNull();
    expect(store.get(g3.id)).not.toBeNull();

    clock = 1200;
    expect(store.get(g2.id)).toBeNull();
    expect(store.delete(g3.id)).toBe(true);
    expect(store.get(g3.id)).toBeNull();
  });

  it('injects sanitized anymux-presentation bridge only for opt-in HTML and rejects malformed payloads', async () => {
    const root = await mkdtemp(join(tmpdir(), 'anymux-html-pres-'));
    tempDirs.push(root);
    await writeFile(join(root, 'optin.html'), '<!doctype html><head><meta name="anymux-presentation" content="1"></head><body>Hi</body>');
    await writeFile(join(root, 'plain.html'), '<!doctype html><body>Plain</body>');

    expect(sanitizePresentationPayload({
      parentOrigin: 'javascript:alert(1)',
      theme: validPresentation().theme,
    })).toBeNull();
    expect(sanitizePresentationPayload({
      parentOrigin: 'https://panel.test',
      theme: { ...validPresentation().theme, tokens: { '--pp-bg': 'red; alert(1)' } },
    })).toBeNull();
    expect(injectPresentationBridge('<body>plain</body>', validPresentation())).toBe('<body>plain</body>');

    const store = createHtmlPreviewStore();
    const app = express();
    app.use(express.json());
    app.use('/api/preview-sites', createHtmlPreviewApiRouter({ store, allowedRoots: [root] }));
    app.use('/p', createHtmlPreviewViewerRouter({ store, allowedRoots: [root] }));

    const optin = await request(app).post('/api/preview-sites').send({
      path: join(root, 'optin.html'),
      serverId: 'local',
      presentation: validPresentation(),
    });
    expect(optin.body.data.isPresentation).toBe(true);
    const optinHtml = await request(app).get(optin.body.data.url);
    expect(optinHtml.text).toContain('window.PanelPresentation');
    expect(optinHtml.text).toContain('github-light');

    const plain = await request(app).post('/api/preview-sites').send({
      path: join(root, 'plain.html'),
      serverId: 'local',
      presentation: validPresentation(),
    });
    expect(plain.body.data.isPresentation).toBe(false);
    const plainHtml = await request(app).get(plain.body.data.url);
    expect(plainHtml.text).toBe('<!doctype html><body>Plain</body>');
  });

  it('proxies remote Node HTML and relative assets through NodeLink with overridden MIME and CSP headers', async () => {
    const upstream = http.createServer((req, res) => {
      expect(req.headers.authorization).toBe('Bearer node-secret');
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/api/files/info') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          success: true,
          data: { absPath: '/srv/site/index.html', isHtml: true, isDirectory: false },
        }));
        return;
      }
      if (u.pathname === '/api/files/raw') {
        const path = u.searchParams.get('path');
        if (path === '/srv/site/index.html') {
          res.writeHead(200, {
            'content-type': 'text/plain; charset=utf-8',
            'content-disposition': 'inline; filename="index.html"',
            'set-cookie': 'leak=1',
          });
          res.end('<!doctype html><script src="./app.js"></script>');
          return;
        }
        if (path === '/srv/site/app.js') {
          res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
          res.end('console.log("ok")');
          return;
        }
      }
      res.writeHead(404);
      res.end('not found');
    });
    await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    servers.push(upstream);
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
        token: 'node-secret',
      })),
      openForward: vi.fn(() => {
        const child = new EventEmitter();
        child.exitCode = null;
        child.kill = vi.fn(() => { child.exitCode = 0; child.emit('exit', 0, null); });
        return { child, whenFailed: new Promise(() => {}) };
      }),
    };
    const link = new NodeLink({ connection, freePort: async () => upstreamPort });
    const remoteCtx = {
      registry: { has: (id) => id === 'remote-1' },
      links: { mode: async () => 'node', link: () => link },
    };

    const store = createHtmlPreviewStore();
    const app = express();
    app.use(express.json());
    app.use('/api/preview-sites', createHtmlPreviewApiRouter({ store, getRemoteContext: () => remoteCtx }));
    app.use('/p', createHtmlPreviewViewerRouter({ store, getRemoteContext: () => remoteCtx }));

    const created = await request(app)
      .post('/api/preview-sites')
      .send({ path: '/srv/site/index.html', serverId: 'remote-1' });
    expect(created.status).toBe(200);
    const { grantId, url } = created.body.data;

    const pageRes = await request(app).get(url);
    expect(pageRes.status).toBe(200);
    expect(pageRes.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(pageRes.headers['content-security-policy']).toBe(HTML_PREVIEW_CSP);
    expect(pageRes.headers['set-cookie']).toBeUndefined();
    expect(pageRes.headers['content-disposition']).toBeUndefined();
    expect(pageRes.text).toContain('<script src="./app.js"></script>');

    const jsRes = await request(app).get(`/p/${grantId}/app.js`);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expect(jsRes.headers['content-security-policy']).toBe(ASSET_PREVIEW_CSP);
    expect(jsRes.text).toBe('console.log("ok")');
    link.close();
  });
});
