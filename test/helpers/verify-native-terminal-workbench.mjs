// Run directly on a Mac with the installed patched tmux. No installed service is used.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, readFile } from 'node:fs/promises';
import { request } from 'node:https';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const fixture = spawn(process.execPath, [fileURLToPath(new URL('./native-terminal-workbench-fixture.mjs', import.meta.url))], {
  env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !['TMUX', 'TMUX_PANE'].includes(key))),
  stdio: ['ignore', 'pipe', 'inherit'],
});
const exited = once(fixture, 'exit');
const lines = createInterface({ input: fixture.stdout });
const wait = setTimeout(() => fixture.kill('SIGTERM'), 20_000);
let info;

function readHTTPS(url, ca) {
  return new Promise((resolve, reject) => {
    request(url, { ca }, res => {
      let body = '';
      res.setEncoding('utf8').on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject).end();
  });
}

async function checkStream(url, prefix, extensions, ca) {
  const target = new URL(`${prefix}/ws/window-stream/${info.windowId}`, url);
  target.protocol = target.protocol === 'https:' ? 'wss:' : 'ws:';
  target.search = new URLSearchParams({ protocol: '1', instanceId: info.instanceId, sessionId: info.sessionId, cols: '100', rows: '28' });
  const socket = new WebSocket(target, { ca, origin: new URL(url).origin, handshakeTimeout: 2_000 });
  try {
    const panes = new Set();
    await Promise.race([
      new Promise((resolve, reject) => {
        socket.on('error', reject);
        socket.on('close', (code, reason) => reject(new Error(`Closed ${code} ${reason}`)));
        socket.on('message', (bytes, binary) => {
          if (!binary && JSON.parse(bytes).type === 'error') { reject(new Error(bytes.toString())); return; }
          if ((binary && bytes[0] === 2) || (binary && bytes[0] === 3 && bytes.readUInt16BE(21) === 0)) {
            panes.add('%' + bytes.readUInt32BE(1));
            if (panes.size === 2) resolve();
          }
        });
      }),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`${target.pathname} did not deliver two pane snapshots`)), 4_000).unref()),
    ]);
    assert.equal(socket.extensions, extensions);
    assert.deepEqual([...panes].sort(), info.panes.slice().sort());
  } finally {
    socket.terminate();
  }
}

try {
  for await (const line of lines) {
    if (line.startsWith('{"loopbackURL"')) { info = JSON.parse(line); break; }
  }
  assert.ok(info, 'fixture failed to start');
  const ca = await readFile(info.certificate);
  const localPage = await fetch(info.loopbackURL);
  assert.equal(localPage.status, 200);
  assert.match(await localPage.text(), /__ANYMUX_CLIENT_MANIFEST__/);
  const endpoint = (path) => new URL(path, info.loopbackURL);
  assert.match(await (await fetch(endpoint('/__fixture/observer.js'))).text(), /\.seam-pane/);
  const report = { route: '#/workbench/local/fake-id', panes: [] };
  assert.equal((await fetch(endpoint('/__fixture/page'), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(report),
  })).status, 200);
  const fixtureState = await (await fetch(endpoint('/__fixture/status'))).json();
  assert.deepEqual(fixtureState.page, report);
  const httpsPage = await readHTTPS(info.httpsURL, ca);
  assert.equal(httpsPage.status, 200);
  assert.match(httpsPage.body, /workbench\.css\?h=/);
  await checkStream(info.loopbackURL, '/n/local', '');
  await checkStream(info.httpsURL, '/n/local', 'permessage-deflate', ca);
  await checkStream(info.hubURL, '/n/fixture-node', 'permessage-deflate', ca);
} finally {
  clearTimeout(wait);
  if (fixture.exitCode === null) fixture.kill('SIGTERM');
  const [code] = await exited;
  if (info) {
    assert.equal(code, 0, 'fixture reported cleanup failure');
    await assert.rejects(access(info.socket), { code: 'ENOENT' });
    assert.throws(() => process.kill(info.tmuxPid, 0), { code: 'ESRCH' });
  }
}
console.log('Composed workbench, loopback/HTTPS/Hub two-pane snapshots, and private cleanup passed.');
