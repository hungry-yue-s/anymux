import { lstat, mkdir, readFile, readlink, realpath, symlink, unlink, writeFile, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { AppError, ErrorCode } from './servers/errors.js';
import { toPosixPath } from './msys.js';
import { replaceFile } from './atomic-file.js';
import { appDir, LEGACY_APP_ID } from './legacy-names.js';
import { AgentHookManager } from './agent-hooks.js';

const exec = promisify(execFile);
const BEGIN = '# >>> anymux managed config >>>';
const END = '# <<< anymux managed config <<<';
// The block written before the rename; linkConfig() rewrites it with the markers above.
const LEGACY_BEGIN = `# >>> ${LEGACY_APP_ID} managed config >>>`;
const LEGACY_END = `# <<< ${LEGACY_APP_ID} managed config <<<`;
const DEFAULT_CONFIG = '# Managed by Anymux\nset -g exit-empty off\nset -g mouse on\nset -g history-limit 50000\n';
const SKILLS = {
  'tmux-agent': 'catalog/tmux-agent/skills/tmux-agent',
  'anymux': 'skills/anymux',
  'anymux-cli': 'skills/anymux-cli',
  'anymux-presentation': 'skills/anymux-presentation',
  'anymux-orchestration': 'skills/anymux-orchestration',
  'agent-docs': 'skills/agent-docs',
};
// Where a skill's source used to be. A link to one of these places in this
// project was made by the panel before the source moved, so it is still the
// panel's: relinkMovedSkills() points it at the new source when the panel
// starts, status() offers to install over it, and changeSkill() replaces or
// removes it instead of refusing it as someone else's.
const MOVED_SKILLS = {
  'tmux-agent': ['plugins/tmux-agent/skills/tmux-agent'],
};
// Skills installed under another name before the rename: relinkMovedSkills()
// removes the panel's link at the old name and links the new name instead.
const RENAMED_SKILLS = {
  anymux: [{ name: 'tmux-panel', source: 'skills/tmux-panel' }],
  'anymux-presentation': [{ name: 'panel-presentation', source: 'skills/panel-presentation' }],
};
// Each agent's home below the user's: where it reads skills (<home>/skills) and
// its global instructions (<home>/<instructions>), and the variable that moves
// it. Qoder and DeepSeek Harness (dsh-skill-filesystem, dsh-agent-instructions)
// read these as well as ~/.agents; their own homes are the ones they document.
const SKILL_TARGETS = { codex: '.codex', claude: '.claude', qoder: '.qoder', dsh: '.dsh' };
const AGENT_HOME_ENV = { codex: 'CODEX_HOME', claude: 'CLAUDE_CONFIG_DIR', qoder: 'QODER_CONFIG_DIR', dsh: 'DSH_HOME' };
const INSTRUCTION_FILES = { codex: 'AGENTS.md', claude: 'CLAUDE.md', qoder: 'AGENTS.md', dsh: 'AGENTS.md' };
// The rule agents follow in every session (skills/agent-docs/instructions.md),
// written between these markers into each agent's global instructions.
const RULE_BEGIN = '<!-- >>> anymux agent-docs >>> -->';
const RULE_END = '<!-- <<< anymux agent-docs <<< -->';
const RULE_SOURCE = 'skills/agent-docs/instructions.md';

async function readOptional(file) {
  try { return await readFile(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

/** Lines of the fragment beyond the defaults: what someone added by hand earlier. */
function extraLines(content) {
  const defaults = new Set(DEFAULT_CONFIG.split('\n'));
  return content.split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith('#') && !defaults.has(line)).length;
}

export class ManagedResources {
  /**
   * @param {object} options
   * @param {string} [options.userConfigPath] the ~/.tmux.conf tmux reads, when it is not under userHome (MSYS2 on Windows)
   * @param {string} [options.serverTmuxBin] the tmux that runs the server, for applying the fragment
   */
  constructor({ projectDir, configDir, userHome = homedir(), spawnProcess = spawn, execProcess = exec, packaged = false, runtimePath,
    userConfigPath = null, serverTmuxBin = null, env = {}, nodeCommand = 'node', panelUrl, tokenFileName } = {}) {
    this.projectDir = projectDir;
    this.configDir = configDir;
    this.home = userHome;
    this.env = env;
    this.nodeCommand = nodeCommand;
    this.spawn = spawnProcess;
    this.exec = execProcess;
    this.packaged = packaged;
    if (packaged && !runtimePath) throw new Error('Packaged runtime path is required');
    this.binary = packaged ? join(runtimePath, 'bin/tmux') : join(appDir('data', { home: userHome }), 'bin/tmux');
    this.serverBinary = serverTmuxBin || this.binary;
    this.config = join(configDir, 'tmux.conf');
    this.userConfig = packaged ? null : userConfigPath || join(userHome, '.tmux.conf');
    this.busy = false;
    this.build = null;
    this.agentHooks = new AgentHookManager({
      dataDir: appDir('data', { home: userHome }),
      configDir,
      userHome,
      env,
      nodeBin: nodeCommand === 'node' ? process.execPath : nodeCommand,
      panelUrl,
      tokenFileName,
    });
  }

  async load() {
    await mkdir(this.configDir, { recursive: true, mode: 0o700 });
    const saved = await readOptional(join(this.configDir, 'tmux-build.json'));
    if (saved) {
      this.build = JSON.parse(saved);
      if (this.build.status === 'running') {
        this.build = { ...this.build, status: 'interrupted', message: 'Panel restarted before build completion was recorded; inspect the binary before rebuilding.' };
        await this.saveBuild();
      }
    }
  }

  async exclusive(fn) {
    if (this.busy) throw new AppError(ErrorCode.SERVER_IN_USE, 'Another resource change is in progress');
    this.busy = true;
    try { return await fn(); } finally { this.busy = false; }
  }

  async status() {
    let version = null;
    try { version = (await this.exec(this.binary, ['-V'], { timeout: 3000 })).stdout.trim(); } catch { /* Missing/broken binary is shown explicitly. */ }
    const config = await readOptional(this.config);
    const userConfig = this.userConfig ? await readOptional(this.userConfig) || '' : '';
    const skills = [];
    for (const name of Object.keys(SKILLS)) {
      for (const target of Object.keys(SKILL_TARGETS)) {
        const path = this.skillPath(name, target);
        const state = await this.skillLinkState(name, path);
        // A link to the old place points at nothing; installing replaces it.
        skills.push({ name, target, path, status: state === 'moved' ? 'not_installed' : state });
      }
    }
    const instructions = [];
    for (const target of Object.keys(SKILL_TARGETS)) {
      const path = this.instructionsPath(target);
      instructions.push({ target, path, status: await this.instructionsState(path) });
    }
    return { runtime: { path: this.binary, version, available: !!version, build: this.build, packaged: this.packaged,
      buildSupported: !this.packaged, rollbackSupported: !this.packaged },
      tmuxConfig: { path: this.config, exists: config !== null, extraLines: extraLines(config ?? DEFAULT_CONFIG),
        userPath: this.userConfig, linked: this.packaged ? config !== null : userConfig.includes(BEGIN) || userConfig.includes(LEGACY_BEGIN),
        linkSupported: !this.packaged,
        backupDirectory: join(this.configDir, 'backups') },
      skills,
      instructions,
      agentHooks: await this.agentHooks.status(),
      cli: this.cliCommand(),
    };
  }

  /** An agent's home: its variable when the panel was started with one, else the usual place. */
  agentHome(target) {
    if (!Object.hasOwn(SKILL_TARGETS, target)) throw new AppError(ErrorCode.VALIDATION_ERROR, 'Unknown agent');
    const moved = this.env[AGENT_HOME_ENV[target]];
    return typeof moved === 'string' && moved.trim() ? moved.trim() : join(this.home, SKILL_TARGETS[target]);
  }

  /**
   * How an agent runs `anymux` from any shell (bash, PowerShell, cmd): the
   * installers do not put it on PATH, so the rule names the script itself.
   */
  cliCommand() {
    const script = join(this.projectDir, 'bin', 'anymux.mjs').replace(/\\/g, '/');
    return `${this.nodeCommand} "${script}"`;
  }

  instructionsPath(target) {
    return join(this.agentHome(target), INSTRUCTION_FILES[target]);
  }

  /** The marked block as it should be now. */
  async instructionsBlock() {
    const rule = (await readFile(join(this.projectDir, RULE_SOURCE), 'utf8')).replace(/\r\n/g, '\n').trim()
      .replaceAll('{{anymux}}', this.cliCommand());
    return RULE_BEGIN + '\n' + rule + '\n' + RULE_END;
  }

  /** Where the marked block is in `text`: null when absent, 'malformed' when the markers do not pair up. */
  static ruleSpan(text) {
    const start = text.indexOf(RULE_BEGIN);
    const end = text.indexOf(RULE_END);
    if (start < 0 && end < 0) return null;
    if (start < 0 || end < 0 || end < start || text.indexOf(RULE_BEGIN, start + 1) >= 0 || text.indexOf(RULE_END, end + 1) >= 0) return 'malformed';
    return { start, end: end + RULE_END.length };
  }

  /** 'managed' (current rule), 'outdated' (an older rule), 'conflict' (broken markers) or 'not_installed'. */
  async instructionsState(path) {
    const text = (await readOptional(path) ?? '').replace(/\r\n/g, '\n');
    const span = ManagedResources.ruleSpan(text);
    if (!span) return 'not_installed';
    if (span === 'malformed') return 'conflict';
    return text.slice(span.start, span.end) === await this.instructionsBlock() ? 'managed' : 'outdated';
  }

  /**
   * Writes (or removes) the rule in one or every agent's global instructions,
   * keeping everything else in the file. A file that held only the rule goes away.
   */
  async changeInstructions(target, install) {
    return this.exclusive(async () => {
      const targets = target === 'all' ? Object.keys(SKILL_TARGETS) : [target];
      const entries = targets.map((agent) => ({ target: agent, path: this.instructionsPath(agent) }));
      const block = await this.instructionsBlock();
      for (const entry of entries) {
        const original = await readOptional(entry.path);
        entry.original = original;
        entry.text = (original ?? '').replace(/\r\n/g, '\n');
        entry.span = ManagedResources.ruleSpan(entry.text);
        if (entry.span === 'malformed') {
          throw new AppError(ErrorCode.VALIDATION_ERROR, 'The Anymux markers in ' + entry.path + ' are malformed; fix them by hand first');
        }
      }
      const results = [];
      for (const entry of entries) {
        let text = entry.text;
        if (entry.span && install) {
          // An older rule is replaced where it is.
          text = text.slice(0, entry.span.start) + block + text.slice(entry.span.end);
        } else if (entry.span) {
          const before = text.slice(0, entry.span.start).replace(/\n+$/, '');
          const after = text.slice(entry.span.end).replace(/^\n+/, '');
          text = before && after ? before + '\n\n' + after : before ? before + '\n' : after;
        } else if (install) {
          text = (text.trim() ? text.replace(/\n*$/, '\n\n') : '') + block + '\n';
        }
        if (text === entry.text) { results.push({ target: entry.target, path: entry.path, backup: null }); continue; }
        let backup = null;
        if (!install && !text.trim()) {
          // Keeps a copy of what is removed, then removes the file the rule alone made.
          backup = await this.backupWrite(entry.path, entry.original);
          await unlink(entry.path);
        } else {
          // CRLF files stay CRLF.
          const output = entry.original && entry.original.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text;
          backup = await this.backupWrite(entry.path, output);
        }
        results.push({ target: entry.target, path: entry.path, backup });
      }
      return { target, installed: install, results };
    });
  }

  async backupWrite(file, content) {
    // Preserve symlink-based dotfile setups by replacing their actual target.
    let destination = file;
    try { destination = await realpath(file); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const info = await lstat(file).catch((e) => { if (e.code !== 'ENOENT') throw e; return null; });
      if (info?.isSymbolicLink()) throw new AppError(ErrorCode.SERVER_IN_USE, 'Config is a dangling symlink; repair its target first');
    }
    const previous = await readOptional(destination);
    let backup = null;
    if (previous !== null) {
      await mkdir(join(this.configDir, 'backups'), { recursive: true, mode: 0o700 });
      backup = join(this.configDir, 'backups', randomUUID() + '.conf');
      await writeFile(backup, previous, { mode: 0o600 });
    }
    await mkdir(join(destination, '..'), { recursive: true });
    const staged = destination + '.' + randomUUID() + '.tmp';
    await writeFile(staged, content, { mode: 0o600 });
    await replaceFile(staged, destination);
    return backup;
  }

  // The fragment holds only what the panel needs (DEFAULT_CONFIG); it is no
  // longer edited as raw text. Earlier hand edits stay in place and are counted
  // in status() as extraLines.

  async linkConfig(enable) {
    if (this.packaged) throw new AppError(ErrorCode.UNSUPPORTED, 'Desktop installations use a separate tmux configuration; personal ~/.tmux.conf is unchanged');
    return this.exclusive(async () => {
      let text = (await readOptional(this.userConfig) || '').replace(LEGACY_BEGIN, BEGIN).replace(LEGACY_END, END);
      const start = text.indexOf(BEGIN);
      const end = text.indexOf(END);
      if ((start < 0) !== (end < 0) || (start >= 0 && (end < start || text.indexOf(BEGIN, start + BEGIN.length) >= 0 || text.indexOf(END, end + END.length) >= 0))) {
        throw new AppError(ErrorCode.VALIDATION_ERROR, 'Managed config markers are malformed; inspect ~/.tmux.conf');
      }
      if (start >= 0) text = text.slice(0, start) + text.slice(end + END.length).replace(/^\r?\n/, '');
      if (enable) {
        if (await readOptional(this.config) === null) await this.backupWrite(this.config, DEFAULT_CONFIG);
        const target = process.platform === 'win32' ? toPosixPath(this.config) : this.config;
        const escaped = target.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$');
        text += (text && !text.endsWith('\n') ? '\n' : '') + BEGIN + '\nsource-file "' + escaped + '"\n' + END + '\n';
      }
      return { linked: enable, backup: await this.backupWrite(this.userConfig, text), applied: false };
    });
  }

  async applyConfig() {
    return this.exclusive(async () => {
      if (await readOptional(this.config) === null) throw new AppError(ErrorCode.VALIDATION_ERROR, 'Save the managed configuration first');
      // tmux reads the file itself, so it needs the path in its own (MSYS) form.
      const file = process.platform === 'win32' ? toPosixPath(this.config) : this.config;
      // Syntax-only parse first. Do not start/restart the tmux server.
      await this.exec(this.serverBinary, ['source-file', '-n', file], { timeout: 5000 });
      await this.exec(this.serverBinary, ['source-file', file], { timeout: 5000 });
      return { applied: true };
    });
  }

  skillPath(name, target) {
    if (!Object.hasOwn(SKILLS, name) || !Object.hasOwn(SKILL_TARGETS, target)) throw new AppError(ErrorCode.VALIDATION_ERROR, 'Unknown skill or agent');
    return join(this.agentHome(target), 'skills', name);
  }

  /**
   * What is at a skill path: 'managed' (the panel's link to the source),
   * 'moved' (the panel's link to where the source used to be), 'conflict'
   * (anything else) or 'not_installed'.
   */
  async skillLinkState(name, path) {
    let info;
    try { info = await lstat(path); } catch (error) { if (error.code === 'ENOENT') return 'not_installed'; throw error; }
    if (!info.isSymbolicLink()) return 'conflict';
    const target = await readlink(path);
    if (target === join(this.projectDir, SKILLS[name])) return 'managed';
    if ((MOVED_SKILLS[name] ?? []).some((old) => target === join(this.projectDir, old))) return 'moved';
    return 'conflict';
  }

  /** Points the panel's links to a moved skill source at the new one; returns the relinked paths. */
  async relinkMovedSkills() {
    return this.exclusive(async () => {
      const relinked = [];
      for (const [name, previous] of Object.entries(RENAMED_SKILLS)) {
        const source = join(this.projectDir, SKILLS[name]);
        if (await readOptional(join(source, 'SKILL.md')) === null) continue;
        for (const target of Object.keys(SKILL_TARGETS)) {
          for (const old of previous) {
            const oldPath = join(this.agentHome(target), 'skills', old.name);
            let link = null;
            try { link = await readlink(oldPath); } catch { continue; }
            if (link !== join(this.projectDir, old.source)) continue;
            await unlink(oldPath);
            const path = this.skillPath(name, target);
            if (await this.skillLinkState(name, path) === 'not_installed') {
              await mkdir(join(path, '..'), { recursive: true });
              await symlink(source, path, 'dir');
            }
            relinked.push(path);
          }
        }
      }
      for (const name of Object.keys(MOVED_SKILLS)) {
        const source = join(this.projectDir, SKILLS[name]);
        // A runtime without the new source keeps the old link rather than none.
        if (await readOptional(join(source, 'SKILL.md')) === null) continue;
        for (const target of Object.keys(SKILL_TARGETS)) {
          const path = this.skillPath(name, target);
          if (await this.skillLinkState(name, path) !== 'moved') continue;
          await unlink(path);
          await symlink(source, path, 'dir');
          relinked.push(path);
        }
      }
      return relinked;
    });
  }

  async changeSkill(name, target, install) {
    return this.exclusive(async () => {
      const targets = target === 'all' ? Object.keys(SKILL_TARGETS) : [target];
      const entries = targets.map((agent) => ({ target: agent, path: this.skillPath(name, agent) }));
      const source = join(this.projectDir, SKILLS[name]);
      await readFile(join(source, 'SKILL.md'), 'utf8');
      // Check every destination before a bulk operation touches any of them.
      for (const entry of entries) {
        entry.state = await this.skillLinkState(name, entry.path);
        if (entry.state === 'conflict') throw new AppError(ErrorCode.SERVER_IN_USE, 'This skill path is not managed by the panel; it will not be overwritten');
      }
      for (const entry of entries) {
        if (entry.state === 'moved') await unlink(entry.path);
        if (install && entry.state !== 'managed') {
          await mkdir(join(entry.path, '..'), { recursive: true });
          await symlink(source, entry.path, 'dir');
        }
        if (!install && entry.state === 'managed') await unlink(entry.path);
      }
      return { name, target, path: target === 'all' ? undefined : entries[0].path, installed: install };
    });
  }

  async reconcileAgentHooks() {
    return this.exclusive(() => this.agentHooks.reconcileOnStartup());
  }

  async changeAgentHooks(target, install) {
    return this.exclusive(async () => {
      try {
        const results = install
          ? await this.agentHooks.install(target)
          : await this.agentHooks.uninstall(target);
        return { target, installed: Boolean(install), results };
      } catch (err) {
        if (err && /Unknown hook agent/.test(err.message)) {
          throw new AppError(ErrorCode.VALIDATION_ERROR, err.message);
        }
        throw err;
      }
    });
  }

  async setAgentHookSettings(patch = {}) {
    return this.exclusive(() => this.agentHooks.updateSettings(patch));
  }

  async saveBuild() {
    const file = join(this.configDir, 'tmux-build.json');
    await writeFile(file + '.tmp', JSON.stringify(this.build), { mode: 0o600 });
    await replaceFile(file + '.tmp', file);
  }

  async buildTmux() {
    if (this.packaged) throw new AppError(ErrorCode.UNSUPPORTED, 'Update the desktop app to update its bundled tmux; local source builds are unavailable');
    return this.exclusive(async () => {
      if (this.build?.status === 'running' || this.finishingBuild) throw new AppError(ErrorCode.SERVER_IN_USE, 'A tmux build is already running');
      this.build = { id: randomUUID(), status: 'running', startedAt: new Date().toISOString(), output: '' };
      await this.saveBuild();
      let child;
      try {
        child = this.spawn('bash', [join(this.projectDir, 'scripts/build-tmux.sh')], {
          env: { ...process.env, TMUX_INSTALL_PREFIX: appDir('data', { home: this.home }), TMUX_SOURCE_DIR: join(this.projectDir, 'vendor/tmux') },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (error) {
        this.build = { ...this.build, status: 'failed', message: error.message };
        await this.saveBuild();
        throw error;
      }
      const append = (data) => { this.build.output = (this.build.output + data).slice(-65536); };
      child.stdout.on('data', append);
      child.stderr.on('data', append);
      let finished = false;
      const finish = async (code, error) => {
        if (finished) return;
        finished = true;
        this.finishingBuild = true;
        this.build = { ...this.build, status: code === 0 && !error ? 'completed' : 'failed', exitCode: code, message: error?.message, finishedAt: new Date().toISOString() };
        try { await this.saveBuild(); } catch (e) { console.error('[tmux build] Could not save result:', e.message); }
        finally { this.finishingBuild = false; }
      };
      child.once('error', (error) => { void finish(null, error); });
      child.once('close', (code) => { void finish(code); });
      return this.build;
    });
  }

  async rollbackTmux() {
    if (this.packaged) throw new AppError(ErrorCode.UNSUPPORTED, 'Use a desktop runtime version rollback; bundled binaries cannot be replaced here');
    return this.exclusive(async () => {
      if (this.build?.status === 'running' || this.finishingBuild) throw new AppError(ErrorCode.SERVER_IN_USE, 'Wait for the current build');
      const previous = this.binary + '.previous';
      const version = (await this.exec(previous, ['-V'], { timeout: 3000 })).stdout.trim();
      await copyFile(previous, this.binary + '.rollback');
      await replaceFile(this.binary + '.rollback', this.binary);
      return { version, restored: true, runningServerRestarted: false };
    });
  }
}
