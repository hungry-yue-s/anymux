import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  NODE_PROTOCOL,
  PAIRING_RELATIVE_PATH,
  initNodeIdentity,
  loadOrCreateNodeToken,
  loopbackFor,
  pairingFilePath,
  parsePairing,
} from '../../lib/node/identity.js';
import { collectNodeInfo, nodePlatform } from '../../lib/node/info.js';
import { tokenAuth, wsTokenAuth } from '../../lib/auth.js';

describe('node identity', () => {
  let home;
  let configDir;

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'node-identity-'));
    configDir = path.join(home, 'cfg');
  });

  afterEach(async () => {
    await fs.rm(home, { recursive: true, force: true });
  });

  it('keeps the token across restarts so hubs stay paired', async () => {
    const first = await loadOrCreateNodeToken(configDir);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    await expect(loadOrCreateNodeToken(configDir)).resolves.toBe(first);
  });

  it('writes the pairing file at the fixed, SSH-relative location', async () => {
    const identity = await initNodeIdentity({ configDir, port: 7681, listenHost: '0.0.0.0', home });

    expect(identity.pairingPath).toBe(pairingFilePath(home));
    expect(identity.pairingPath).toBe(path.join(home, ...PAIRING_RELATIVE_PATH.split('/')));
    const pairing = JSON.parse(await fs.readFile(identity.pairingPath, 'utf8'));
    expect(pairing).toEqual({
      protocol: NODE_PROTOCOL,
      host: '127.0.0.1',
      port: 7681,
      tls: false,
      tlsFingerprint: null,
      token: await loadOrCreateNodeToken(configDir),
    });
    expect(parsePairing(JSON.stringify(pairing))).toEqual(pairing);
  });

  it('also writes the pairing file where a Hub of the old name looks, while that is a real directory', async () => {
    const legacy = path.join(home, '.config', 'tmux-web-panel');
    await fs.mkdir(path.join(home, '.config', 'anymux'), { recursive: true });
    await fs.mkdir(legacy, { recursive: true });
    const identity = await initNodeIdentity({ configDir, port: 7681, listenHost: '127.0.0.1', home });
    expect(identity.pairingPath).toBe(path.join(home, '.config', 'anymux', 'node.json'));
    expect(await fs.readFile(path.join(legacy, 'node.json'), 'utf8')).toBe(await fs.readFile(identity.pairingPath, 'utf8'));
  });

  it('writes the pairing file only once when the old directory is absent', async () => {
    await initNodeIdentity({ configDir, port: 7681, listenHost: '127.0.0.1', home });
    await expect(fs.stat(path.join(home, '.config', 'tmux-web-panel'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.skipIf(process.platform === 'win32')('keeps the pairing file owner-only', async () => {
    const identity = await initNodeIdentity({ configDir, port: 7681, listenHost: '127.0.0.1', home });
    expect((await fs.stat(identity.pairingPath)).mode & 0o777).toBe(0o600);
  });

  it('accepts exactly its own token', async () => {
    const identity = await initNodeIdentity({ configDir, port: 7681, listenHost: '0.0.0.0', home });
    const token = identity.pairing.token;

    expect(identity.isNodeToken(token)).toBe(true);
    expect(identity.isNodeToken('f'.repeat(64))).toBe(false);
    expect(identity.isNodeToken(token.slice(1))).toBe(false);
    expect(identity.isNodeToken(undefined)).toBe(false);
  });

  it('targets loopback for wildcard listeners and keeps a specific address', () => {
    expect(loopbackFor('0.0.0.0')).toBe('127.0.0.1');
    expect(loopbackFor('127.0.0.1')).toBe('127.0.0.1');
    expect(loopbackFor('::')).toBe('::1');
    expect(loopbackFor('192.168.1.5')).toBe('192.168.1.5');
  });

  it('rejects a pairing file a hub must not trust', () => {
    const ok = { protocol: 1, host: '127.0.0.1', port: 7681, tls: false, tlsFingerprint: null, token: 'a'.repeat(64) };
    for (const bad of [
      'not json',
      JSON.stringify({ ...ok, token: 'short' }),
      JSON.stringify({ ...ok, port: 70000 }),
      JSON.stringify({ ...ok, protocol: 0 }),
      JSON.stringify({ ...ok, host: 'a b' }),
      JSON.stringify({ ...ok, tls: true, tlsFingerprint: 'nope' }),
    ]) {
      expect(parsePairing(bad)).toBeNull();
    }
  });

  it('writes to custom pairingPath without overwriting global pairing or legacy dir', async () => {
    const customPath = path.join(configDir, 'isolated-node.json');
    const identity = await initNodeIdentity({ configDir, port: 17699, listenHost: '127.0.0.1', home, pairingPath: customPath });
    expect(identity.pairingPath).toBe(customPath);
    expect(JSON.parse(await fs.readFile(customPath, 'utf8')).port).toBe(17699);
    await expect(fs.stat(pairingFilePath(home))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('preserves a reachable live pairing file on another port, but heals a dead/stale pairing', async () => {
    const first = await initNodeIdentity({ configDir, port: 7681, listenHost: '127.0.0.1', home });
    expect(first.preservedExisting).toBe(false);

    // Another panel tries to write port 17699 while 7681 is reachable -> preserved!
    const secondary = await initNodeIdentity({
      configDir,
      port: 17699,
      listenHost: '127.0.0.1',
      home,
      preserveLivePairing: true,
      probeEndpoint: async (_host, p) => p === 7681,
    });
    expect(secondary.preservedExisting).toBe(true);
    expect(secondary.pairingPath).toBeNull();
    expect(JSON.parse(await fs.readFile(pairingFilePath(home), 'utf8')).port).toBe(7681);

    // Stale dead pairing (probe returns false) -> healed to active port!
    const healed = await initNodeIdentity({
      configDir,
      port: 18888,
      listenHost: '127.0.0.1',
      home,
      preserveLivePairing: true,
      probeEndpoint: async () => false,
    });
    expect(healed.preservedExisting).toBe(false);
    expect(JSON.parse(await fs.readFile(pairingFilePath(home), 'utf8')).port).toBe(18888);
  });

  it('refreshes the pairing tlsFingerprint in place when the leaf certificate is rotated', async () => {
    const tlsDir = path.join(home, 'tls');
    await fs.mkdir(tlsDir, { recursive: true });
    const certPath = path.join(tlsDir, 'cert.pem');
    const keyPath = path.join(tlsDir, 'key.pem');
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '2',
      '-keyout', keyPath, '-out', certPath, '-subj', '/CN=first',
    ], { stdio: 'ignore' });

    const identity = await initNodeIdentity({ configDir, port: 7681, listenHost: '0.0.0.0', tlsCertPath: certPath, home });
    const firstFingerprint = identity.pairing.tlsFingerprint;
    expect(await identity.refreshPairing()).toBe(false);

    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '2',
      '-keyout', keyPath, '-out', certPath, '-subj', '/CN=second',
    ], { stdio: 'ignore' });

    expect(await identity.refreshPairing()).toBe(true);
    const updated = JSON.parse(await fs.readFile(identity.pairingPath, 'utf8'));
    expect(updated.tlsFingerprint).not.toBe(firstFingerprint);
    expect(updated.token).toBe(identity.pairing.token);
    expect(parsePairing(JSON.stringify(updated))).toEqual(updated);
  });
});

describe('collectNodeInfo', () => {
  it('describes the machine and its tmux in one call', async () => {
    const info = await collectNodeInfo({ tmuxVersion: async () => '3.5a', platform: 'linux', arch: 'arm64', host: 'box' });
    expect(info).toMatchObject({
      protocol: NODE_PROTOCOL,
      hostname: 'box',
      platform: 'linux',
      arch: 'arm64',
      tmux: { available: true, version: '3.5a', reason: null },
      capabilities: { files: { available: true }, processStats: { available: true } },
    });
  });

  it('never fails because tmux is missing', async () => {
    const missing = Object.assign(new Error('spawn tmux ENOENT'), { code: 'ENOENT' });
    const info = await collectNodeInfo({ tmuxVersion: async () => { throw missing; }, platform: 'win32' });
    expect(info.tmux).toEqual({ available: false, version: null, reason: 'command_not_found' });
    expect(info.platform).toBe('windows');
    expect(info.capabilities.processStats.available).toBe(false);
    expect(nodePlatform('darwin')).toBe('darwin');
  });
});

describe('node token authentication', () => {
  const isServiceToken = (token) => token === 'n'.repeat(64);

  function run(middleware, req) {
    const res = { status: vi.fn(() => res), json: vi.fn(), redirect: vi.fn() };
    const next = vi.fn();
    middleware({ headers: {}, query: {}, ...req }, res, next);
    return { next, res };
  }

  it('accepts a hub\'s node token alongside login tokens', () => {
    const tokens = new Map([['login', { expiresAt: null }]]);
    const auth = tokenAuth(tokens, { isServiceToken });

    expect(run(auth, { headers: { authorization: 'Bearer login' } }).next).toHaveBeenCalled();
    expect(run(auth, { headers: { authorization: 'Bearer ' + 'n'.repeat(64) } }).next).toHaveBeenCalled();
    const denied = run(auth, { headers: { authorization: 'Bearer nope' } });
    expect(denied.next).not.toHaveBeenCalled();
    expect(denied.res.status).toHaveBeenCalledWith(401);
  });

  it('does not accept a node token where none is configured', () => {
    const auth = tokenAuth(new Map());
    expect(run(auth, { headers: { authorization: 'Bearer ' + 'n'.repeat(64) } }).next).not.toHaveBeenCalled();
  });

  it('lets a relayed socket authenticate with the Bearer header', () => {
    const tokens = new Map([['login', { expiresAt: null }]]);
    const req = (headers, url = '/ws/status') => ({ url, headers: { host: 'x', ...headers } });

    expect(wsTokenAuth(tokens, req({ authorization: 'Bearer ' + 'n'.repeat(64) }), { isServiceToken })).toBe(true);
    expect(wsTokenAuth(tokens, req({}, '/ws/status?token=login'), { isServiceToken })).toBe(true);
    expect(wsTokenAuth(tokens, req({ authorization: 'Bearer ' + 'n'.repeat(64) }))).toBe(false);
    expect(wsTokenAuth(tokens, req({ authorization: 'Bearer wrong' }), { isServiceToken })).toBe(false);
  });
});
