import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadServiceEnvFile, parseServiceEnv } from '../../lib/service-env.js';

describe('service-env loader', () => {
  it('parses KEY=VALUE entries with comments, export prefix, and paired quotes', () => {
    const parsed = parseServiceEnv([
      '# comment',
      '',
      'PORT=7681',
      'export HOST="0.0.0.0"',
      "AUTH='user:p@ss=1'",
      'INVALID LINE',
      '1BAD=ignored',
      'EMPTY=',
    ].join('\n'));

    expect(parsed).toEqual({
      PORT: '7681',
      HOST: '0.0.0.0',
      AUTH: 'user:p@ss=1',
      EMPTY: '',
    });
  });

  it('fills only unset or empty keys and ignores missing files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'anymux-svc-env-'));
    try {
      expect(loadServiceEnvFile(join(dir, 'missing.env'), { env: {} })).toEqual({ loaded: false, keys: [] });

      const envPath = join(dir, 'service.env');
      writeFileSync(envPath, 'PORT=7681\nHOST=0.0.0.0\nEMPTY_TARGET=filled\n');
      const targetEnv = { PORT: '9000', EMPTY_TARGET: '' };
      const res = loadServiceEnvFile(envPath, { env: targetEnv });

      expect(res.loaded).toBe(true);
      expect(res.keys).toEqual(['HOST', 'EMPTY_TARGET']);
      expect(targetEnv).toEqual({
        PORT: '9000',
        HOST: '0.0.0.0',
        EMPTY_TARGET: 'filled',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
