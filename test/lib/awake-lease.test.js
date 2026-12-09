import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { AwakeLeaseManager } from '../../lib/power/awake-lease.js';

const managers = [];
afterEach(() => {
  for (const m of managers.splice(0)) m.dispose();
});

function fakeSpawnRecorder() {
  const spawns = [];
  const spawnFn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.pid = 4000 + spawns.length;
    child.killed = false;
    child.kill = vi.fn(() => {
      child.killed = true;
      child.emit('exit', 0, 'SIGTERM');
    });
    spawns.push({ cmd, args, opts, child });
    return child;
  };
  return { spawns, spawnFn };
}

describe('AwakeLeaseManager', () => {
  it('spawns darwin caffeinate on acquire, delays release, cancels release on re-acquire, and cleans up on dispose', async () => {
    const { spawns, spawnFn } = fakeSpawnRecorder();
    const mgr = new AwakeLeaseManager({ platform: 'darwin', spawnFn, releaseDelayMs: 60 });
    managers.push(mgr);

    mgr.acquire('dispatch:d1');
    expect(spawns).toHaveLength(1);
    expect(spawns[0].cmd).toBe('caffeinate');
    expect(spawns[0].args).toEqual(['-i', '-w', String(process.pid)]);
    expect(mgr.status().active).toBe(true);

    // Second key reuses same inhibitor process
    mgr.acquire('pane:%9');
    expect(spawns).toHaveLength(1);

    mgr.release('dispatch:d1');
    expect(mgr.status().active).toBe(true);

    // Release last key -> still held briefly during debounce, re-acquire cancels release
    mgr.release('pane:%9');
    expect(spawns[0].child.kill).not.toHaveBeenCalled();
    mgr.acquire('pane:%10');
    await new Promise((r) => setTimeout(r, 80));
    expect(spawns[0].child.kill).not.toHaveBeenCalled();

    // Release again -> kills after delay
    mgr.release('pane:%10');
    await new Promise((r) => setTimeout(r, 90));
    expect(spawns[0].child.kill).toHaveBeenCalledWith('SIGTERM');
    expect(mgr.status().active).toBe(false);
  });

  it('spawns linux systemd-inhibit and degrades softly on missing binary error', () => {
    const { spawns, spawnFn } = fakeSpawnRecorder();
    const mgr = new AwakeLeaseManager({ platform: 'linux', spawnFn, releaseDelayMs: 0 });
    managers.push(mgr);

    mgr.acquire('dispatch:d2');
    expect(spawns[0].cmd).toBe('systemd-inhibit');
    expect(spawns[0].args[0]).toBe('--what=idle');

    // Simulate ENOENT
    spawns[0].child.emit('error', Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    expect(mgr.status().active).toBe(false);
    expect(mgr.status().supported).toBe(false);
  });
});
