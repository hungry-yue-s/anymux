// A private tmux and the real window gateway, without starting a panel service.
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, mkdir, realpath, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';
import { ControlPool } from '../../lib/terminal/control-pool.js';
import { ControlProcess } from '../../lib/terminal/control-process.js';
import { WindowStreamGateway } from '../../lib/terminal/window-gateway.js';
import { createTmuxApi } from '../../lib/tmux.js';
import { WorkspaceService } from '../../lib/workspace/service.js';
import { cleanupPrivateTmux, parsePrivateTmuxIdentity, PRIVATE_TMUX_IDENTITY_FORMAT } from './private-tmux.js';

const binary = process.env.ANYMUX_CONTROL_TEST_TMUX;
if (!binary?.startsWith('/')) throw new Error('Set ANYMUX_CONTROL_TEST_TMUX to the absolute path of the patched tmux');

const root = await realpath(join(dirname(fileURLToPath(import.meta.url)), '../..'));
const scratch = join(root, '.anymux');
await mkdir(scratch, { recursive: true });
const dir = await mkdtemp(join(scratch, 'nt-'));
const socket = join(dir, 's');
if (Buffer.byteLength(socket) >= 104) throw new Error('Worktree path is too long for a private tmux socket');

const env = { ...process.env, TERM: 'xterm-256color', LC_ALL: 'en_US.UTF-8' };
delete env.TMUX;
delete env.TMUX_PANE;
const exec = promisify(execFile);
const run = async args => (await exec(binary, ['-S', socket, ...args], { env, timeout: 5_000 })).stdout;
const readIdentity = async () => parsePrivateTmuxIdentity(await run(['display-message', '-p', PRIVATE_TMUX_IDENTITY_FORMAT]), socket);
const config = join(dir, 'tmux.conf');
const program = join(dir, 'echo.cjs');
await writeFile(config, 'set -g history-limit 2500\n');
await writeFile(program, `
process.stdin.setRawMode(true);
process.stdout.write('Anymux Metal fixture\\r\\n');
process.stdout.on('resize', () => process.stdout.write('GRID:' + process.stdout.columns + 'x' + process.stdout.rows + '\\r\\n'));
let total = 0;
process.stdin.on('data', bytes => {
  total += bytes.length;
  if (bytes.length <= 16) process.stdout.write('ECHO:' + bytes.toString('hex') + '\\r\\n');
  process.stdout.write('BYTES:' + total + '\\r\\n');
});
`);
await run(['-f', config, 'new-session', '-d', '-s', 'native-terminal', '-x', '80', '-y', '24', process.execPath, program]);

const identity = await readIdentity();
let pool;
let server;
let wss;
let primaryError;
try {
  const tmux = createTmuxApi({
    id: 'native-terminal-fixture', tmuxBin: binary, transport: 'local',
    exec: async (_command, args) => ({ stdout: await run(args), stderr: '' }),
  });
  pool = new ControlPool({
    tmux, workspace: new WorkspaceService({ tmux }), args: ['-S', socket], env,
    createControl: options => new ControlProcess({ ...options, spawn: (_file, args, opts) => spawn(binary, args, opts) }),
  });
  const gateway = new WindowStreamGateway({ pool });
  const [instanceId, sessionId, windowId] = (await run([
    'display-message', '-p', '#{pid}:#{start_time}|#{session_id}|#{window_id}',
  ])).trim().split('|');
  server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><title>Anymux native terminal fixture</title><h1>WKWebView fixture</h1><label>Web focus <input></label><p><button onclick="document.querySelector(\'dialog\').showModal()">Show dialog</button></p><dialog><form method="dialog"><button>Close dialog</button></form></dialog>');
  });
  wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  server.on('upgrade', (req, connection, head) => {
    const address = new URL(req.url, 'http://127.0.0.1');
    if (req.headers.origin !== `http://127.0.0.1:${server.address().port}`
        || address.pathname !== `/ws/window-stream/${windowId}`) {
      connection.destroy();
      return;
    }
    wss.handleUpgrade(req, connection, head, ws => { void gateway.handle(ws, address.pathname, address.searchParams); });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  console.log(`ANYMUX_URL=http://127.0.0.1:${port}/`);
  console.log(`ANYMUX_NATIVE_TERMINAL=ws://127.0.0.1:${port}/ws/window-stream/${windowId}?instanceId=${instanceId}&sessionId=${sessionId}`);
  await new Promise(resolve => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
} catch (error) {
  primaryError = error;
  throw error;
} finally {
  for (const client of wss?.clients ?? []) client.terminate();
  wss?.close();
  server?.close();
  pool?.dispose();
  await cleanupPrivateTmux({ dir, socket, identity, readIdentity, killServer: () => run(['kill-server']), primaryError });
}
