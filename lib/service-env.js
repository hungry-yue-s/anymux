// Explicit environment file loader for launchd / systemd service wrappers
// so credentials and port settings live in ~/.config/anymux/service.env (0600)
// instead of readable LaunchAgent plists.
import { existsSync, readFileSync } from 'node:fs';

/** Parse `KEY=VALUE` lines (supporting `#` comments, `export `, and paired quotes). */
export function parseServiceEnv(content) {
  const result = {};
  for (const rawLine of String(content || '').split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let val = line.slice(eqIdx + 1).trim();
    if (val.length >= 2 && ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

/**
 * Load key=value pairs from `filePath` into `env`, filling only keys that are
 * currently unset or empty so CLI args and explicit env vars take precedence.
 */
export function loadServiceEnvFile(
  filePath,
  {
    env = process.env,
    readFile = readFileSync,
    exists = existsSync,
  } = {},
) {
  if (!filePath || !exists(filePath)) return { loaded: false, keys: [] };
  const parsed = parseServiceEnv(readFile(filePath, 'utf8'));
  const keys = [];
  for (const [key, val] of Object.entries(parsed)) {
    if (env[key] === undefined || env[key] === '') {
      env[key] = val;
      keys.push(key);
    }
  }
  return { loaded: true, keys };
}
