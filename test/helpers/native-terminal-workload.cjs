// A raw-mode workload for the fixture's two real PTYs, never the user's shell.
const { once } = require('node:events');
const { performance } = require('node:perf_hooks');
const { setTimeout: pause } = require('node:timers/promises');

const label = process.argv[2];
const csi = '\x1b[';
const beginSync = csi + '?2026h';
const endSync = csi + '?2026l';
const reset = csi + '0m';
const colors = { a: '255;0;0', s: '0;255;0', d: '0;0;255', f: '255;0;255' };
const duration = Number(process.env.ANYMUX_BENCHMARK_BURST_MS || 30_000);
let burstActive = false;

function swatch(color) {
  const fill = csi + '48;2;' + color + 'm' + ' '.repeat(10) + reset;
  return Array.from({ length: 4 }, (_, row) => `${csi}${row + 2};2H${fill}`).join('');
}

function marker(text, color) {
  return `${csi}?25l${csi}2J${swatch(color)}${csi}7;1H${text}${reset}`;
}

// The length and row contents vary so both scrollback and glyph-atlas reuse are exercised.
const lines = Array.from({ length: 64 }, (_, i) => {
  const color = `${csi}38;5;${16 + i * 3}m`;
  return `${color}${String(i).padStart(2, '0')} 中文 日本語 한글 e\u0301 │ ${'A09×+-'.repeat(6 + i % 4)}${reset}\r\n`;
});

async function write(value) {
  if (!process.stdout.write(value)) await once(process.stdout, 'drain');
}

async function burst() {
  if (burstActive) return;
  burstActive = true;
  let bytes = 0;
  let frames = 0;
  const started = performance.now();
  while (performance.now() - started < duration) {
    const scroll = lines.slice(frames % 31).join('');
    const redraw = beginSync + csi + '2J' + csi + 'H' + lines.slice(0, 10).join('')
      + swatch(Object.values(colors)[frames % 4]) + endSync;
    await write(scroll + redraw);
    bytes += Buffer.byteLength(scroll + redraw);
    frames++;
    await pause(8);
  }
  await write(beginSync + marker(`ANYMUX END ${label} 中文 日本語 한글 e\u0301`, '255;255;0') + endSync);
  await write(`${csi}8;1HBYTES=${bytes} REDRAWS=${frames} DURATION_MS=${Math.round(performance.now() - started)}`);
  burstActive = false;
}

process.stdin.setRawMode(true);
process.stdout.write(marker(`ANYMUX START ${label} 中文`, '255;255;0'));
process.stdin.on('data', data => {
  for (const key of data.toString()) {
    if (key === 'b') void burst();
    if (key === 'r' && !burstActive) process.stdout.write(marker(`ANYMUX START ${label} 中文`, '255;255;0'));
    if (Object.hasOwn(colors, key) && !burstActive) process.stdout.write(swatch(colors[key]) + csi + '9;1H' + `KEY ${key} ${label}` + csi + '7;1H');
  }
});
