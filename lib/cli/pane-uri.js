/**
 * Shared parser, validator, and formatter for Anymux deep-link URIs.
 *
 * Canonical formats:
 * - `anymux://pane/<serverId>/<paneNum>` -> `{ kind: 'pane', serverId, paneNum, paneId: '%<paneNum>', uri }`
 * - `anymux://window/<serverId>/<windowNum>` -> `{ kind: 'window', serverId, windowNum, windowId: '@<windowNum>', uri }`
 *
 * Non-pane/window `anymux://` URIs such as `anymux://connect?...` (used for
 * roaming/mobile pairing) are orthogonally ignored by `parseAnymuxUri()` and
 * rejected when passed as a CLI pane/window target.
 */

import { SERVER_ID_RE } from './client.js';
import { CliError } from './errors.js';

const ANYMUX_SCHEME_RE = /^anymux:\/\//i;
const STRICT_TARGET_URI_RE = /^anymux:\/\/(pane|window)\/([^/?#\\]+)\/([^/?#\\]+)$/i;
const CANONICAL_UINT_RE = /^(0|[1-9]\d*)$/;
const PANE_ID_RE = /^%(0|[1-9]\d*)$/;
const WINDOW_ID_RE = /^@(0|[1-9]\d*)$/;
const MAX_UINT32 = 0xffffffff;

export function isAnymuxUri(input) {
  return typeof input === 'string' && ANYMUX_SCHEME_RE.test(input.trim());
}

/**
 * Parses `anymux://pane/<serverId>/<paneNum>` (or reserved `anymux://window/<serverId>/<windowNum>`).
 * Returns `null` for non-anymux inputs and non-pane/window `anymux://` URIs (e.g. `anymux://connect?...`).
 * Throws `CliError('invalid_argument', ..., { exitCode: 2 })` for malformed `anymux://pane/...` or `anymux://window/...` URIs.
 */
export function parseAnymuxUri(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!ANYMUX_SCHEME_RE.test(trimmed)) return null;

  const failMalformed = (kind, reason) => {
    throw new CliError(
      'invalid_argument',
      `Invalid ${kind} URI "${trimmed}": ${reason} (expected anymux://${kind}/<serverId>/<${kind}Num>)`,
      {
        data: { uri: trimmed, kind },
        nextSteps: [`Use format anymux://${kind}/<serverId>/<${kind}Num> (for example anymux://${kind}/local/114).`],
        exitCode: 2,
      },
    );
  };

  // Validate raw path structure before `new URL()` can collapse `.` / `..` / `%2e%2e` segments.
  const match = STRICT_TARGET_URI_RE.exec(trimmed);
  if (!match) {
    let url;
    try {
      url = new URL(trimmed);
    } catch {
      throw new CliError('invalid_argument', `Invalid anymux URI: ${trimmed}`, {
        data: { uri: trimmed },
        nextSteps: ['Expected format: anymux://pane/<serverId>/<paneNum> (for example anymux://pane/local/114).'],
        exitCode: 2,
      });
    }
    const kind = String(url.hostname || '').toLowerCase();
    if (kind !== 'pane' && kind !== 'window') {
      return null;
    }
    failMalformed(kind, 'expected canonical /<serverId>/<num> without dot segments, extra slashes, credentials, port, query, or fragment');
  }

  const kind = match[1].toLowerCase();
  const serverId = match[2];
  const numStr = match[3];
  if (!SERVER_ID_RE.test(serverId)) {
    failMalformed(kind, `invalid serverId "${serverId}"`);
  }
  if (!CANONICAL_UINT_RE.test(numStr)) {
    failMalformed(kind, `${kind}Num "${numStr}" must be a non-negative decimal integer`);
  }
  const num = Number(numStr);
  if (!Number.isSafeInteger(num) || num < 0 || num > MAX_UINT32) {
    failMalformed(kind, `${kind}Num "${numStr}" is out of range`);
  }

  if (kind === 'pane') {
    return {
      kind: 'pane',
      serverId,
      paneNum: num,
      paneId: `%${numStr}`,
      uri: `anymux://pane/${serverId}/${numStr}`,
    };
  }
  return {
    kind: 'window',
    serverId,
    windowNum: num,
    windowId: `@${numStr}`,
    uri: `anymux://window/${serverId}/${numStr}`,
  };
}

/**
 * Formats `(serverId, paneId)` into canonical `anymux://pane/<serverId>/<paneNum>`.
 */
export function formatPaneUri(serverId, paneId) {
  const sid = typeof serverId === 'string' ? serverId.trim() : '';
  if (!SERVER_ID_RE.test(sid)) {
    throw new CliError('invalid_argument', `Invalid serverId for pane URI: ${String(serverId ?? '')}`, {
      data: { serverId },
      exitCode: 2,
    });
  }
  let numStr;
  if (typeof paneId === 'number') {
    if (!Number.isInteger(paneId) || paneId < 0 || paneId > MAX_UINT32) {
      throw new CliError('invalid_argument', `Invalid paneId for pane URI: ${paneId}`, {
        data: { paneId },
        exitCode: 2,
      });
    }
    numStr = String(paneId);
  } else {
    const raw = typeof paneId === 'string' ? paneId.trim() : '';
    const match = PANE_ID_RE.exec(raw);
    if (!match || Number(match[1]) > MAX_UINT32) {
      throw new CliError('invalid_argument', `Invalid paneId for pane URI: ${String(paneId ?? '')}`, {
        data: { paneId },
        exitCode: 2,
      });
    }
    numStr = match[1];
  }
  return `anymux://pane/${sid}/${numStr}`;
}

/**
 * Formats `(serverId, windowId)` into reserved `anymux://window/<serverId>/<windowNum>`.
 */
export function formatWindowUri(serverId, windowId) {
  const sid = typeof serverId === 'string' ? serverId.trim() : '';
  if (!SERVER_ID_RE.test(sid)) {
    throw new CliError('invalid_argument', `Invalid serverId for window URI: ${String(serverId ?? '')}`, {
      data: { serverId },
      exitCode: 2,
    });
  }
  let numStr;
  if (typeof windowId === 'number') {
    if (!Number.isInteger(windowId) || windowId < 0 || windowId > MAX_UINT32) {
      throw new CliError('invalid_argument', `Invalid windowId for window URI: ${windowId}`, {
        data: { windowId },
        exitCode: 2,
      });
    }
    numStr = String(windowId);
  } else {
    const raw = typeof windowId === 'string' ? windowId.trim() : '';
    const match = WINDOW_ID_RE.exec(raw);
    if (!match || Number(match[1]) > MAX_UINT32) {
      throw new CliError('invalid_argument', `Invalid windowId for window URI: ${String(windowId ?? '')}`, {
        data: { windowId },
        exitCode: 2,
      });
    }
    numStr = match[1];
  }
  return `anymux://window/${sid}/${numStr}`;
}

const PLAIN_PANE_ID_RE = /^%\d+$/;

/**
 * Resolves one CLI argument/option that may be a plain ID (`%12` / `@5`) or an
 * `anymux://` URI (`anymux://pane/<serverId>/<paneNum>` / `anymux://window/...`).
 */
export function resolveUriTarget({
  raw,
  expectedKind = 'pane',
  explicitServerId = null,
  allowPlain = true,
  label = '--pane',
} = {}) {
  if (raw == null) {
    return { serverId: null, id: null, kind: null, uri: null, fromUri: false };
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    return { serverId: null, id: null, kind: null, uri: null, fromUri: false };
  }
  if (isAnymuxUri(trimmed)) {
    const parsed = parseAnymuxUri(trimmed);
    if (!parsed) {
      const want = expectedKind || 'pane';
      throw new CliError(
        'invalid_argument',
        `Unsupported anymux URI for ${label}: ${trimmed} (expected anymux://${want}/<serverId>/<${want}Num>)`,
        { data: { uri: trimmed, expectedKind, label }, exitCode: 2 },
      );
    }
    if (expectedKind && parsed.kind !== expectedKind) {
      throw new CliError(
        'invalid_argument',
        `Expected ${expectedKind} URI for ${label}, got ${parsed.kind} URI: ${trimmed}`,
        { data: { uri: trimmed, expectedKind, actualKind: parsed.kind, label }, exitCode: 2 },
      );
    }
    if (explicitServerId !== null && parsed.serverId !== explicitServerId) {
      throw new CliError(
        'invalid_argument',
        `Conflicting server IDs: --server=${explicitServerId} vs ${parsed.uri} (${parsed.serverId})`,
        { data: { serverId: explicitServerId, uriServerId: parsed.serverId, uri: parsed.uri, label }, exitCode: 2 },
      );
    }
    return {
      serverId: parsed.serverId,
      id: parsed.kind === 'pane' ? parsed.paneId : parsed.windowId,
      kind: parsed.kind,
      paneNum: parsed.paneNum,
      windowNum: parsed.windowNum,
      uri: parsed.uri,
      fromUri: true,
    };
  }
  if (!allowPlain) {
    const want = expectedKind || 'pane';
    throw new CliError(
      'invalid_argument',
      `Invalid target for ${label}: expected anymux://${want}/<serverId>/<${want}Num>`,
      { data: { value: trimmed, expectedKind, label }, exitCode: 2 },
    );
  }
  return { serverId: null, id: trimmed, kind: expectedKind, uri: null, fromUri: false };
}

/**
 * Resolves and conflict-checks CLI target flags/positionals (`--pane`, `--window`,
 * `--from`, `--addr`, positional URI) against optional explicit `--server`.
 */
export function resolveCommandTargets({
  explicitServerId = null,
  defaultServerId = 'local',
  optPane = null,
  optWindow = null,
  posTarget = null,
  optAddr = null,
  optFrom = null,
  expectedPosKind = null,
} = {}) {
  const paneRes = resolveUriTarget({ raw: optPane, expectedKind: 'pane', explicitServerId, label: '--pane' });
  const winRes = resolveUriTarget({ raw: optWindow, expectedKind: 'window', explicitServerId, label: '--window' });
  const fromRes = resolveUriTarget({ raw: optFrom, expectedKind: 'pane', explicitServerId, label: '--from' });
  const addrRes = resolveUriTarget({ raw: optAddr, expectedKind: 'pane', explicitServerId, label: '--addr' });
  const posRes = resolveUriTarget({
    raw: posTarget,
    expectedKind: expectedPosKind,
    explicitServerId,
    allowPlain: false,
    label: 'target URI',
  });

  const serverSources = [
    { label: '--pane', res: paneRes },
    { label: '--window', res: winRes },
    { label: '--from', res: fromRes },
    { label: '--addr', res: addrRes },
    { label: 'target URI', res: posRes },
  ].filter((entry) => entry.res.serverId !== null);

  let firstUriServerId = null;
  let firstUriLabel = null;
  for (const entry of serverSources) {
    if (firstUriServerId === null) {
      firstUriServerId = entry.res.serverId;
      firstUriLabel = entry.label;
    } else if (entry.res.serverId !== firstUriServerId) {
      throw new CliError(
        'invalid_argument',
        `Conflicting server IDs between ${firstUriLabel} (${firstUriServerId}) and ${entry.label} (${entry.res.serverId})`,
        {
          data: {
            firstLabel: firstUriLabel,
            firstServerId: firstUriServerId,
            secondLabel: entry.label,
            secondServerId: entry.res.serverId,
          },
          exitCode: 2,
        },
      );
    }
  }

  if (paneRes.id && posRes.kind === 'pane' && posRes.id && paneRes.id !== posRes.id) {
    throw new CliError(
      'invalid_argument',
      `Conflicting pane targets: --pane=${paneRes.id} vs ${posRes.uri} (${posRes.id})`,
      { data: { paneId: paneRes.id, positionalPaneId: posRes.id, uri: posRes.uri }, exitCode: 2 },
    );
  }
  if (winRes.id && posRes.kind === 'window' && posRes.id && winRes.id !== posRes.id) {
    throw new CliError(
      'invalid_argument',
      `Conflicting window targets: --window=${winRes.id} vs ${posRes.uri} (${posRes.id})`,
      { data: { windowId: winRes.id, positionalWindowId: posRes.id, uri: posRes.uri }, exitCode: 2 },
    );
  }
  const effectivePaneId = paneRes.id ?? (posRes.kind === 'pane' ? posRes.id : null);
  if (
    effectivePaneId && addrRes.id
    && PLAIN_PANE_ID_RE.test(effectivePaneId)
    && PLAIN_PANE_ID_RE.test(addrRes.id)
    && effectivePaneId !== addrRes.id
  ) {
    throw new CliError(
      'invalid_argument',
      `Conflicting pane targets: ${paneRes.id ? `--pane=${paneRes.id}` : posRes.uri} vs --addr=${addrRes.id}`,
      {
        data: {
          paneId: effectivePaneId,
          addr: addrRes.id,
          ...(posRes.uri && !paneRes.id ? { uri: posRes.uri } : {}),
        },
        exitCode: 2,
      },
    );
  }

  const serverId = explicitServerId ?? firstUriServerId ?? defaultServerId;
  return {
    serverId,
    paneId: effectivePaneId,
    windowId: winRes.id ?? (posRes.kind === 'window' ? posRes.id : null),
    from: fromRes.id,
    addr: addrRes.id ?? (posRes.kind === 'pane' ? posRes.id : null),
    hasUriServer: firstUriServerId !== null,
  };
}
