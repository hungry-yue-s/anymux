import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  LAUNCHABLE_AGENTS,
  clearInstalledAgentsCache,
  detectInstalledAgents,
  resolveLaunchableAgent,
  toPublicAgent,
} from '../../lib/agent-launch/catalog.js';

function makeExe(dir, name) {
  const target = join(dir, name);
  writeFileSync(target, '#!/bin/sh\nexit 0\n', 'utf8');
  chmodSync(target, 0o755);
  return target;
}

describe('agent-launch catalog detection', () => {
  const tempDirs = [];
  afterEach(() => {
    clearInstalledAgentsCache();
    while (tempDirs.length) rmSync(tempDirs.pop(), { recursive: true, force: true });
  });

  it('detects PATH executables with bare bin names, ignores non-executables, and enforces qodercli/cursor-agent safety', async () => {
    const root = mkdtempSync(join(tmpdir(), 'agent-cat-'));
    const pathBin = join(root, 'path-bin');
    const home = join(root, 'home');
    const localBin = join(home, '.local', 'bin');
    tempDirs.push(root);

    const { mkdirSync } = await import('node:fs');
    mkdirSync(pathBin, { recursive: true });
    mkdirSync(localBin, { recursive: true });

    // Executables in PATH
    makeExe(pathBin, 'claude');
    makeExe(pathBin, 'agy');
    // qoder (IDE launcher) & cursor (editor) MUST NOT trigger qoder / cursor detection
    makeExe(pathBin, 'qoder');
    makeExe(pathBin, 'cursor');
    // Non-executable codex file must be ignored
    writeFileSync(join(pathBin, 'codex'), 'not executable', 'utf8');
    chmodSync(join(pathBin, 'codex'), 0o644);
    // Extra dir binary outside PATH -> shell-quoted full path
    const quotedBin = makeExe(localBin, 'qodercli');
    makeExe(localBin, 'cursor-agent');

    const agents = await detectInstalledAgents({
      home,
      env: { PATH: pathBin },
      platform: 'darwin',
      extraDirs: [localBin],
    });

    expect(agents.map((a) => a.id)).toEqual(['antigravity', 'claude', 'qoder', 'cursor']);
    expect(agents.find((a) => a.id === 'antigravity')).toMatchObject({
      bin: 'agy',
      launchCommand: 'agy',
      icon: 'antigravity',
    });
    expect(agents.find((a) => a.id === 'claude')).toMatchObject({
      bin: 'claude',
      launchCommand: 'claude',
    });
    expect(agents.find((a) => a.id === 'qoder')).toMatchObject({
      bin: 'qodercli',
      path: quotedBin,
      launchCommand: `'${quotedBin}'`,
    });

    const pub = toPublicAgent(agents.find((a) => a.id === 'qoder'));
    expect(pub).toEqual({ id: 'qoder', label: 'Qoder', bin: 'qodercli', icon: 'qoder' });
    expect(pub).not.toHaveProperty('path');
    expect(pub).not.toHaveProperty('launchCommand');
  });

  it('prefers PATH over extra search directories when both contain the same agent binary', async () => {
    const root = mkdtempSync(join(tmpdir(), 'agent-pref-'));
    const pathBin = join(root, 'path-bin');
    const home = join(root, 'home');
    const localBin = join(home, '.local', 'bin');
    tempDirs.push(root);

    const { mkdirSync } = await import('node:fs');
    mkdirSync(pathBin, { recursive: true });
    mkdirSync(localBin, { recursive: true });

    const pathCodex = makeExe(pathBin, 'codex');
    makeExe(localBin, 'codex');

    const agents = await detectInstalledAgents({
      home,
      env: { PATH: pathBin },
      platform: 'linux',
      extraDirs: [localBin],
    });

    const codex = agents.find((a) => a.id === 'codex');
    expect(codex.path).toBe(pathCodex);
    expect(codex.launchCommand).toBe('codex');
  });

  it('caches default env scans for 30s and refreshes when force=true', async () => {
    const root = mkdtempSync(join(tmpdir(), 'agent-cache-'));
    const pathBin = join(root, 'bin');
    tempDirs.push(root);
    const { mkdirSync } = await import('node:fs');
    mkdirSync(pathBin, { recursive: true });

    const origPath = process.env.PATH;
    process.env.PATH = pathBin;
    clearInstalledAgentsCache();
    try {
      const baseline = await detectInstalledAgents({ force: true });
      const missingSpec = LAUNCHABLE_AGENTS.find((spec) => !baseline.some((a) => a.id === spec.id));
      expect(missingSpec).toBeTruthy();

      const first = await detectInstalledAgents();
      expect(first).toBe(baseline);

      // Install missing agent binary after cache warm -> cached scan keeps previous list until force=true
      makeExe(pathBin, missingSpec.cliBins[0]);
      const second = await detectInstalledAgents();
      expect(second).toBe(first);
      expect(second.map((a) => a.id)).not.toContain(missingSpec.id);

      const refreshed = await detectInstalledAgents({ force: true });
      expect(refreshed.map((a) => a.id)).toContain(missingSpec.id);
      await expect(resolveLaunchableAgent(missingSpec.id)).resolves.toMatchObject({
        id: missingSpec.id,
        bin: missingSpec.cliBins[0],
      });
      await expect(resolveLaunchableAgent('not-allowlisted')).resolves.toBeNull();
    } finally {
      process.env.PATH = origPath;
      clearInstalledAgentsCache();
    }
  });

  it('defines unique IDs across LAUNCHABLE_AGENTS without bare cursor/qoder binaries', () => {
    const ids = LAUNCHABLE_AGENTS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    const allBins = LAUNCHABLE_AGENTS.flatMap((a) => a.cliBins);
    expect(allBins).not.toContain('cursor');
    expect(allBins).not.toContain('qoder');
  });
});
