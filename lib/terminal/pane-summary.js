const CHROME = [
  /\b(?:WORK|READY)\s+\[(?:AUTO|MANUAL|PLAN)\]/i,
  /^\s*[◆●•]\s*(?:WORK|READY)\b/i,
  /Orchestrator\s*\(/i,
  /\?\s*for\s+shortcuts/i,
  /esc\s+to\s+interrupt/i,
  /shift\+tab\s+to/i,
  /bypass\s+permissions/i,
  /\bctrl\+[a-z]\b.*\bctrl\+[a-z]\b/i,
  /^\s*context:\s*\d+%/i,
];
const SPINNER_LINE = /^[\u2800-\u28ff◐◓◑◒◴◵◶◷✳✶✻✽✦✧·•\s]+$/;
const LEADING_MARKS = /^[\s\u2800-\u28ff◐◓◑◒◴◵◶◷◆●•✓✔✅✗✘❌✳✶✻✽✦✧›>]+/u;
const BARE_PROMPT = /^[~:/\w.\-()@\s]*[❯$%#]\s*$/;
const LOCAL_URL = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d{2,5}\b(?:\/[^\s'")]*)?/i;
const LISTENING_PORT = /\blistening on\s+(?:port\s+)?\s*:?\s*(\d{2,5})\b/i;
const ERROR_HINT = /\b(?:error|failed|exception|traceback|panic|fatal)\b|\bexit code [1-9]/i;

export function stripAnsiAndControl(raw) {
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[ -/]*[0-~]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/(^|\n)[^\n]*\r/g, '$1')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
}

export function cleanPaneExcerpt(rawOrLines, { maxLines = 2 } = {}) {
  const lines = stripAnsiAndControl(Array.isArray(rawOrLines) ? rawOrLines.join('\n') : rawOrLines).split('\n');
  const meaningful = [];
  let candidates = 0;
  let url = null;
  let isError = false;

  for (let i = lines.length - 1; i >= 0 && candidates < 40; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    candidates++;
    if (SPINNER_LINE.test(line) || CHROME.some(pattern => pattern.test(line))) continue;

    const cleaned = line.replace(LEADING_MARKS, '');
    if (!cleaned || BARE_PROMPT.test(cleaned)) continue;
    const symbols = cleaned.match(/[\p{P}\u2500-\u257f=~]/gu)?.length ?? 0;
    if (symbols >= Array.from(cleaned.replace(/\s/g, '')).length * 0.7) continue;

    if (!url) {
      const port = cleaned.match(LISTENING_PORT)?.[1];
      url = cleaned.match(LOCAL_URL)?.[0] ?? (port ? 'http://localhost:' + port : null);
    }
    isError ||= ERROR_HINT.test(cleaned);
    meaningful.push(cleaned);
  }

  const selected = meaningful.slice(0, maxLines).reverse().map(line => {
    return line.length <= 140 ? line : line.slice(0, 139).replace(/[\ud800-\udbff]$/, '') + '…';
  });
  const kindHint = !meaningful.length ? 'empty' : isError ? 'error' : url ? 'server' : 'output';
  return { text: selected.join('\n'), lines: selected, kindHint, url };
}
