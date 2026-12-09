// Host sleep inhibitor lease manager backed by macOS caffeinate and Linux systemd-inhibit.

import { spawn } from 'node:child_process';

const DEFAULT_RELEASE_DELAY_MS = 5000;

export class AwakeLeaseManager {
  constructor({
    platform = process.platform,
    spawnFn = spawn,
    releaseDelayMs = DEFAULT_RELEASE_DELAY_MS,
    enabled = true,
    onStateChange = () => {},
  } = {}) {
    this.platform = platform;
    this.spawnFn = spawnFn;
    this.releaseDelayMs = Number.isFinite(releaseDelayMs) && releaseDelayMs >= 0 ? releaseDelayMs : DEFAULT_RELEASE_DELAY_MS;
    this.enabled = enabled !== false;
    this.onStateChange = onStateChange;

    this._keys = new Set();
    this._child = null;
    this._releaseTimer = null;
    this._supported = this.enabled && (this.platform === 'darwin' || this.platform === 'linux');
    this._disposed = false;
  }

  _clearReleaseTimer() {
    if (this._releaseTimer) {
      clearTimeout(this._releaseTimer);
      this._releaseTimer = null;
    }
  }

  _spawnSpec() {
    if (this.platform === 'darwin') {
      return { cmd: 'caffeinate', args: ['-i', '-w', String(process.pid)] };
    }
    if (this.platform === 'linux') {
      return {
        cmd: 'systemd-inhibit',
        args: ['--what=idle', '--who=anymux', '--why=Active agent orchestration', '--mode=block', 'sleep', 'infinity'],
      };
    }
    return null;
  }

  _ensureHeld() {
    if (this._disposed || !this._supported || this._keys.size === 0) return;
    if (this._child && !this._child.killed) return;
    const spec = this._spawnSpec();
    if (!spec) {
      this._supported = false;
      return;
    }
    try {
      const child = this.spawnFn(spec.cmd, spec.args, { stdio: 'ignore', detached: false });
      if (!child) return;
      this._child = child;
      child.on?.('error', () => {
        if (this._child === child) {
          this._child = null;
          this._supported = false;
          this.onStateChange(this.status());
        }
      });
      child.on?.('exit', () => {
        if (this._child === child) {
          this._child = null;
          this.onStateChange(this.status());
        }
      });
      this.onStateChange(this.status());
    } catch {
      this._supported = false;
      this._child = null;
    }
  }

  _killChild() {
    const child = this._child;
    this._child = null;
    if (child && !child.killed) {
      try {
        child.kill('SIGTERM');
      } catch { /* process already exited */ }
    }
    this.onStateChange(this.status());
  }

  _scheduleRelease() {
    this._clearReleaseTimer();
    if (!this._child) return;
    if (this.releaseDelayMs === 0) {
      this._killChild();
      return;
    }
    this._releaseTimer = setTimeout(() => {
      this._releaseTimer = null;
      if (this._keys.size === 0) {
        this._killChild();
      }
    }, this.releaseDelayMs);
    this._releaseTimer.unref?.();
  }

  acquire(key) {
    if (this._disposed || !key) return this.status();
    const str = String(key);
    this._clearReleaseTimer();
    this._keys.add(str);
    this._ensureHeld();
    return this.status();
  }

  release(key) {
    if (this._disposed || !key) return this.status();
    this._keys.delete(String(key));
    if (this._keys.size === 0) {
      this._scheduleRelease();
    }
    return this.status();
  }

  syncActiveKeys(iterable) {
    if (this._disposed) return this.status();
    const next = new Set();
    for (const k of iterable || []) {
      if (k) next.add(String(k));
    }
    this._keys = next;
    if (this._keys.size > 0) {
      this._clearReleaseTimer();
      this._ensureHeld();
    } else {
      this._scheduleRelease();
    }
    return this.status();
  }

  status() {
    return {
      active: Boolean(this._child && !this._child.killed),
      holdingKeys: [...this._keys],
      supported: this._supported,
      pid: this._child?.pid ?? null,
    };
  }

  dispose() {
    this._disposed = true;
    this._clearReleaseTimer();
    this._keys.clear();
    this._killChild();
  }
}
