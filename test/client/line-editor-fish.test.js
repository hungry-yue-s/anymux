import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import pty from 'node-pty';
import xterm from '@xterm/headless';
import { readCommandCells } from '../../plugins/workbench/client/terminal/line-editor.js';

const fish = ['/opt/homebrew/bin/fish', '/usr/local/bin/fish', '/usr/bin/fish'].find(path => existsSync(path));
const scriptPath = resolve('scripts/anymux-line-editor.fish');

function spawnFish({ args = ['--no-config', '-i'], cols = 120, rows = 20, env = {}, term = null } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'anymux-fish-test-'));
  const shell = pty.spawn(fish, args, {
    name: 'xterm-256color',
    cols,
    rows,
    env: {
      PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
      LANG: 'en_US.UTF-8',
      TERM: 'xterm-256color',
      HOME: home,
      XDG_CONFIG_HOME: join(home, '.config'),
      XDG_DATA_HOME: join(home, '.local/share'),
      XDG_CACHE_HOME: join(home, '.cache'),
      TMUX_PANE: '%1',
      ...env,
    },
  });
  let output = '';
  const listener = shell.onData(chunk => {
    output += chunk;
    if (chunk.includes('\x1b[0c')) shell.write('\x1b[?62;c');
    if (chunk.includes('\x1b[6n')) {
      if (term) {
        const b = term.buffer.active;
        shell.write(`\x1b[${b.cursorY + 1};${b.cursorX + 1}R`);
      } else {
        shell.write('\x1b[1;1R');
      }
    }
    if (term) term.write(chunk);
  });
  const wait = (text, timeout = 3000) => vi.waitFor(
    () => expect(output).toContain(text),
    { interval: 10, timeout },
  );
  async function step(input, expected, timeout = 3000) {
    output = '';
    shell.write(input);
    await wait('\x1b]7512;' + expected + '\x1b\\', timeout);
    return output;
  }
  const cleanup = () => {
    listener.dispose();
    shell.kill();
    rmSync(home, { recursive: true, force: true });
  };
  return { shell, home, getOutput: () => output, clearOutput: () => { output = ''; }, wait, step, cleanup };
}

describe.skipIf(!fish || process.platform === 'win32')('desktop fish line editing', () => {
  it('edits a live fish buffer across ASCII/CJK, movement, undo/redo, paste replace, stale guard, history, completion, cancel, and bail-outs', async () => {
    const f = spawnFish();
    try {
      await f.wait('\x1b[?2004h');
      await f.step(`function fish_prompt; printf 'test> '; end; source ${scriptPath}\r`, 'fish;0;0;0');

      // ASCII + CJK width
      await f.step('echo AB中文', 'fish;9;9;11');

      // Cursor movement via protocol emits exactly one authoritative state (no stale pre-move echo)
      const moveOut = await f.step('\x1b[57512uM000600000000', 'fish;6;9;11');
      expect([...moveOut.matchAll(/\x1b\]7512;([^\x1b]*)\x1b\\/g)].map(m => m[1])).toEqual(['fish;6;9;11']);
      await f.step('\x1b[D', 'fish;5;9;11');
      await f.step('\x1b[C', 'fish;6;9;11');
      await f.step('\x01', 'fish;0;9;11');
      await f.step('\x05', 'fish;9;9;11');
      await f.step('\x1b[H', 'fish;0;9;11');
      await f.step('\x1b[F', 'fish;9;9;11');
      await f.step('\x1b[57512uM000600000000', 'fish;6;9;11');

      // Insert, protocol delete, single-step undo & redo
      await f.step('!', 'fish;7;10;12');
      await f.step('\x1b[57512uD000600080010', 'fish;6;8;10');
      await f.step('\x1b[57512uU000000000000', 'fish;7;10;12');
      await f.step('\x1b[57512uR000000000000', 'fish;6;8;10');

      // Bracketed-paste replace at end + single-step undo
      await f.step('\x1b[57512uP000500080008\x1b[200~替换\x1b[201~', 'fish;7;7;9');
      await f.step('\x1b[57512uU000000000000', 'fish;6;8;10');

      // Bracketed-paste replace at start/middle (cursor != end) + single-step undo
      await f.step('\x1b[57512uP000000040008\x1b[200~hi\x1b[201~', 'fish;2;6;8');
      await f.step('\x1b[57512uU000000000000', 'fish;6;8;10');

      // Stale-size D and P are rejected, and stale P consumes its paste completely
      await f.step('\x1b[57512uD000000070009', 'fish;6;8;10');
      await f.step('\x1b[57512uP000000070009\x1b[200~STALE_LEAK\x1b[201~', 'fish;6;8;10');

      // Malformed / aborted packets recover cleanly without sticking in a private mode
      await f.step('\x1b[57512uX', 'fish;6;8;10');
      await f.step('\x1b[57512uM00a', 'fish;6;8;10');
      await f.step('\x1b[57512uP000000010008q', 'fish;6;8;10');

      // Regular Backspace / Delete stay synced
      await f.step('x', 'fish;7;9;11');
      await f.step('\x7f', 'fish;6;8;10');

      // Execute emits off before running, outputs cleanly without leaked stale paste, then 0;0;0
      const execOut = await f.step('\r', 'fish;0;0;0');
      expect(execOut).toContain('\x1b]7512;off\x1b\\');
      expect(execOut).toContain('A中文\r\n');
      expect(execOut).not.toContain('STALE_LEAK');

      // History Up / Down
      await f.step('\x1b[A', 'fish;8;8;10');
      await f.step('\x1b[B', 'fish;0;0;0');
      await f.step('\x1b[A', 'fish;8;8;10');
      await f.step('\x1b[57512uD000000080008', 'fish;0;0;0');

      // Unambiguous Tab completion
      await f.step('cat scripts/anymux-line-editor.f\t', 'fish;36;36;36');

      // Ctrl-C cancel (non-empty and already-empty)
      await f.step('\x03', 'fish;0;0;0');
      await f.step('\x03', 'fish;0;0;0');

      // Bail-outs: multiline paste, incomplete multiline block, tab control char, >9999 chars
      await f.step('\x1b[200~first\rsecond\x1b[201~', 'off');
      await f.step('\x03', 'fish;0;0;0');
      await f.step('if true\r', 'off');
      await f.step('\x03', 'fish;0;0;0');
      await f.step('\x1b[200~a\tb\x1b[201~', 'fish;2;2;2'); // fish's __fish_paste strips \t cleanly -> stays synced!
      await f.step('\x03', 'fish;0;0;0');
      await f.step('echo hi', 'fish;7;7;7');
      await f.step('\x1b[57512uP000000040007\x1b[200~a\tb\x1b[201~', 'off'); // raw tab inserted via P -> off
      await f.step('\x03', 'fish;0;0;0');
      await f.step('commandline -r (string repeat -n 10000 a)\r', 'off');
      await f.step('\x03', 'fish;0;0;0');

      // M cursor clicks must not push cursor-only entries onto fish's undo stack
      await f.step('hello', 'fish;5;5;5');
      await f.step('\x1b[57512uM000200000000', 'fish;2;5;5');
      await f.step('\x1b[57512uM000400000000', 'fish;4;5;5');
      await f.step('\x1b[57512uM000100000000', 'fish;1;5;5');
      await f.step('\x1b[57512uU000000000000', 'fish;0;0;0');

      // Shift+Delete stays synced both in history search (history-delete) and normal edit (backward-delete-char)
      await f.step('echo alpha\r', 'fish;0;0;0');
      await f.step('echo beta_longer\r', 'fish;0;0;0');
      await f.step('\x1b[A', 'fish;16;16;16');
      await f.step('\x1b[3;2~', 'fish;10;10;10');
      await f.step('\x03', 'fish;0;0;0');
      await f.step('abcd', 'fish;4;4;4');
      await f.step('\x1b[3;2~', 'fish;3;3;3');
      await f.step('\x03', 'fish;0;0;0');
    } finally {
      f.cleanup();
    }
  }, 15000);

  it('bails out in vi normal mode, re-syncs exact cursor on insert entry, guards in-flight packets in vi normal / search-field, and stays off during interactive read', async () => {
    const f = spawnFish();
    try {
      await f.wait('\x1b[?2004h');
      await f.step(`function fish_prompt; printf 'vi> '; end; source ${scriptPath}\r`, 'fish;0;0;0');
      await f.step('fish_vi_key_bindings\r', 'fish;0;0;0');

      await f.step('hello', 'fish;5;5;5');
      // Esc -> vi normal mode -> off
      await f.step('\x1b', 'off');
      // In-flight edit packets in vi normal mode must be safely drained/ignored (never trigger vi D/P/R/U)
      await f.step('\x1b[57512uD000000050005', 'off');
      await f.step('\x1b[57512uP000000050005\x1b[200~VI_LEAK\x1b[201~', 'off');
      await f.step('\x1b[57512uM000100000000', 'off');
      await f.step('\x1b[57512uU000000000000', 'off');
      await f.step('\x1b[57512uR000000000000', 'off');
      // `a` re-enters insert mode after cursor -> original untouched `hello` at cursor 5
      await f.step('a', 'fish;5;5;5');
      await f.step('\x1b', 'off');
      // `I` jumps to start of line and enters insert mode -> cursor 0
      await f.step('I', 'fish;0;5;5');
      await f.step('\x1b', 'off');
      // `A` jumps to end of line and enters insert mode -> cursor 5
      await f.step('A', 'fish;5;5;5');
      await f.step('\x03', 'fish;0;0;0');

      // Switch back to default bindings seamlessly
      await f.step('fish_default_key_bindings\r', 'fish;0;0;0');
      await f.step('ok', 'fish;2;2;2');
      await f.step('\x03', 'fish;0;0;0');

      // In-flight edit packets while pager --search-field is active must not edit buffer or leak paste
      await f.step('cat scripts/anymux-line-edit\t', 'fish;31;31;31');
      await f.step('\x13', 'off'); // Ctrl-S -> pager search field
      await f.step('\x1b[57512uD000000050031', 'off');
      await f.step('\x1b[57512uP000000050031\x1b[200~SF_LEAK\x1b[201~', 'off');
      await f.step('\x1b[57512uU000000000000', 'off');
      await f.step('\x1b', 'fish;31;31;31'); // Esc closes search field -> untouched 31-char buffer
      await f.step('\x03', 'fish;0;0;0');

      // Interactive `read` must never emit `fish;...` coordinates
      f.clearOutput();
      f.shell.write('read -P "Q: " ans; echo "ANS:$ans"\r');
      await f.wait('Q: ');
      f.clearOutput();
      f.shell.write('secret');
      await f.wait('t\r');
      expect(f.getOutput()).not.toContain('\x1b]7512;fish;');
      const afterRead = await f.step('\r', 'fish;0;0;0');
      expect(afterRead).toContain('ANS:secret\r\n');
    } finally {
      f.cleanup();
    }
  }, 15000);

  it('loads via conf.d alongside custom fish_prompt, fish_right_prompt, $status, fish_user_key_bindings, and guards non-tmux', async () => {
    const home = mkdtempSync(join(tmpdir(), 'anymux-fish-cfg-'));
    const cfgDir = join(home, '.config', 'fish');
    mkdirSync(join(cfgDir, 'conf.d'), { recursive: true });
    writeFileSync(
      join(cfgDir, 'conf.d', 'anymux.fish'),
      `status is-interactive; and set -q TMUX_PANE; and source ${scriptPath}\n`,
    );
    writeFileSync(join(cfgDir, 'config.fish'), [
      'function fish_prompt',
      '    set -l st $status',
      '    printf "CUSTOM[%s]> " $st',
      'end',
      'function fish_right_prompt',
      '    printf "RP"',
      'end',
      'function fish_user_key_bindings',
      '    bind ctrl-k \'commandline -i "XYZ"\'',
      'end',
      '',
    ].join('\n'));

    const shell = pty.spawn(fish, ['-i'], {
      name: 'xterm-256color',
      cols: 120,
      rows: 20,
      env: {
        PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
        LANG: 'en_US.UTF-8',
        TERM: 'xterm-256color',
        HOME: home,
        XDG_CONFIG_HOME: join(home, '.config'),
        XDG_DATA_HOME: join(home, '.local/share'),
        XDG_CACHE_HOME: join(home, '.cache'),
        TMUX_PANE: '%1',
      },
    });
    let output = '';
    const listener = shell.onData(chunk => {
      output += chunk;
      if (chunk.includes('\x1b[0c')) shell.write('\x1b[?62;c');
      if (chunk.includes('\x1b[6n')) shell.write('\x1b[1;1R');
    });
    const wait = text => vi.waitFor(() => expect(output).toContain(text), { interval: 10, timeout: 3000 });
    async function step(input, expected) {
      output = '';
      shell.write(input);
      await wait('\x1b]7512;' + expected + '\x1b\\');
      return output;
    }

    try {
      await wait('\x1b]7512;fish;0;0;0\x1b\\');
      await wait('CUSTOM[0]> ');
      expect(output).toContain('RP');

      // Custom user key binding works and emits updated coordinates
      await step('\x0b', 'fish;3;3;3');
      await step('\x03', 'fish;0;0;0');

      // Last command $status is preserved for custom fish_prompt
      const failOut = await step('false\r', 'fish;0;0;0');
      await wait('CUSTOM[1]> ');
      expect(failOut).toContain('CUSTOM[1]> ');

      // Sourcing twice is idempotent
      await step(`source ${scriptPath}\r`, 'fish;0;0;0');
      await step('hi', 'fish;2;2;2');
    } finally {
      listener.dispose();
      shell.kill();
      rmSync(home, { recursive: true, force: true });
    }

    // Outside tmux (no TMUX_PANE), sourcing is a clean no-op
    const noTmux = spawnFish({ env: { TMUX_PANE: '' } });
    try {
      await noTmux.wait('\x1b[?2004h');
      noTmux.clearOutput();
      noTmux.shell.write(`source ${scriptPath}; functions -q _anymux_line_state; and echo LOADED; or echo SKIPPED\r`);
      await noTmux.wait('SKIPPED');
      expect(noTmux.getOutput()).not.toContain('\x1b]7512;');
    } finally {
      noTmux.cleanup();
    }
  }, 15000);

  it('matches xterm readCommandCells across CJK wrap, autosuggestions, right prompt, ambiguous Tab pager, and fast zero-fork typing', async () => {
    const term = new xterm.Terminal({ cols: 16, rows: 8, allowProposedApi: true });
    let lastState = null;
    term.parser.registerOscHandler(7512, data => {
      const m = /^fish;(\d+);(\d+);(\d+)$/.exec(data);
      lastState = m ? { kind: 'fish', cursor: Number(m[1]), length: Number(m[2]), width: Number(m[3]) } : null;
      return true;
    });
    const f = spawnFish({ cols: 16, rows: 8, term });
    const waitCells = text => vi.waitFor(() => {
      expect(lastState).not.toBeNull();
      const cells = readCommandCells(term, lastState);
      expect(cells).not.toBeNull();
      expect(cells.map(c => c.text).join('')).toBe(text);
    }, { interval: 15, timeout: 3000 });

    try {
      await f.wait('\x1b[?2004h');
      await f.step(`function fish_prompt; printf '$ '; end; function fish_right_prompt; printf 'RP'; end; source ${scriptPath}\r`, 'fish;0;0;0');

      // Seed history so typing `echo ` shows a dim autosuggestion alongside RP
      await f.step('echo 99999\r', 'fish;0;0;0');
      await f.step('echo ', 'fish;5;5;5');
      await waitCells('echo ');
      await f.step('\x1b[D\x1b[D', 'fish;3;5;5');
      await waitCells('echo ');
      // Protocol M forward to end of buffer must not accept the autosuggestion
      await f.step('\x1b[57512uM000500000000', 'fish;5;5;5');
      await waitCells('echo ');
      await f.step('\x03', 'fish;0;0;0');

      // CJK wrap at right margin (prompt "$ " = 2 cols + 13 digits = col 15 -> "中" wraps)
      await f.step('1234567890123中', 'fish;14;14;15');
      await waitCells('1234567890123中');
      await f.step('\x1b[D', 'fish;13;14;15');
      await waitCells('1234567890123中');
      await f.step('\x03', 'fish;0;0;0');

      // Real space at right margin before wrapped CJK
      await f.step('1234567890123 中', 'fish;15;15;16');
      await waitCells('1234567890123 中');
      await f.step('\x03', 'fish;0;0;0');

      // Ambiguous Tab completion fills common prefix without breaking pager
      await f.step('cat scripts/anymux-line-edit\t', 'fish;31;31;31');
      await f.step('\x03', 'fish;0;0;0');

      // Fast burst typing stays responsive (zero subprocess forks in script)
      const sourceText = readFileSync(scriptPath, 'utf8');
      expect(sourceText).not.toMatch(/\b(awk|sed|python3?|perl|wc|cut|tr|head|tail|expr)\b/);
      const startedAt = Date.now();
      await f.step('0123456789abcdefghij', 'fish;20;20;20');
      expect(Date.now() - startedAt).toBeLessThan(2000);
    } finally {
      term.dispose();
      f.cleanup();
    }
  }, 15000);
});
