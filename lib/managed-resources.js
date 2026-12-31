import { lstat, mkdir, readFile, realpath, writeFile, copyFile, unlink } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { AppError, ErrorCode } from './servers/errors.js';
import { toPosixPath } from './msys.js';
import { replaceFile } from './atomic-file.js';
import { appDir, LEGACY_APP_ID } from './legacy-names.js';
import { AgentHookManager } from './agent-hooks.js';
import { ShellLineEditorManager } from './shell-line-editor.js';
import { parseAnymuxUri } from './cli/pane-uri.js';
import {
  CANONICAL_SKILLS,
  DEPRECATED_DISK_SKILLS,
  DEPRECATED_SKILL_ALIASES,
  INSTRUCTION_TARGETS,
  SKILL_TARGETS,
  detectInstallLayout,
  ensureCanonicalSkillWithMigration,
  inspectManagedSkillLink,
  listOwnedDeprecatedLinksInDir,
  resolveSkillDest,
  resolveStableCliScript,
  resolveTargetHome,
  resolveUniqueSkillTargets,
} from './skills/catalog.js';

const exec = promisify(execFile);
const BEGIN = '# >>> anymux managed config >>>';
const END = '# <<< anymux managed config <<<';
// The block written before the rename; linkConfig() rewrites it with the markers above.
const LEGACY_BEGIN = `# >>> ${LEGACY_APP_ID} managed config >>>`;
const LEGACY_END = `# <<< ${LEGACY_APP_ID} managed config <<<`;
const DEFAULT_CONFIG = '# Managed by Anymux\nset -g exit-empty off\nset -g mouse on\nset -g history-limit 50000\n';
// The rule agents follow in every session (skills/anymux-view/instructions.md),
// written between these markers into each agent's global instructions.
const RULE_BEGIN = '<!-- >>> anymux anymux-view >>> -->';
const RULE_END = '<!-- <<< anymux anymux-view <<< -->';
const LEGACY_RULE_BEGIN = '<!-- >>> anymux agent-docs >>> -->';
const LEGACY_RULE_END = '<!-- <<< anymux agent-docs <<< -->';
const RULE_SOURCE = 'skills/anymux-view/instructions.md';

async function readOptional(file) {
  try { return await readFile(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function collectSchemesFromUrlTypes(urlTypes) {
  if (!Array.isArray(urlTypes)) return [];
  const schemes = [];
  for (const entry of urlTypes) {
    if (!entry || !Array.isArray(entry.CFBundleURLSchemes)) continue;
    for (const raw of entry.CFBundleURLSchemes) {
      if (typeof raw === 'string' && raw.trim()) schemes.push(raw.trim().toLowerCase());
    }
  }
  return [...new Set(schemes)];
}

async function readPlistUrlSchemes(plistPath, platform = process.platform) {
  let buf;
  try {
    buf = await readFile(plistPath);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
  if (buf.subarray(0, 6).toString('utf8') === 'bplist') {
    if (platform !== 'darwin') return null;
    try {
      const { stdout } = await exec('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plistPath], { timeout: 3000 });
      const parsed = JSON.parse(stdout);
      return collectSchemesFromUrlTypes(parsed?.CFBundleURLTypes);
    } catch {
      return [];
    }
  }
  const xml = buf.toString('utf8');
  if (!/<key>\s*CFBundleURLTypes\s*<\/key>/i.test(xml)) return [];
  const schemes = [];
  const blockRe = /<key>\s*CFBundleURLSchemes\s*<\/key>\s*<array>([\s\S]*?)<\/array>/gi;
  let blockMatch;
  while ((blockMatch = blockRe.exec(xml)) !== null) {
    const strRe = /<string>\s*([^<]+?)\s*<\/string>/gi;
    let strMatch;
    while ((strMatch = strRe.exec(blockMatch[1])) !== null) {
      if (strMatch[1].trim()) schemes.push(strMatch[1].trim().toLowerCase());
    }
  }
  return [...new Set(schemes)];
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
    userConfigPath = null, serverTmuxBin = null, env = {}, nodeCommand = 'node', panelUrl, tokenFileName, platform = process.platform,
    appCandidates = null } = {}) {
    this.projectDir = projectDir;
    this.configDir = configDir;
    this.home = userHome;
    this.env = env;
    this.nodeCommand = nodeCommand;
    this.spawn = spawnProcess;
    this.exec = execProcess;
    this.packaged = packaged;
    this.platform = platform;
    this.runtimePath = runtimePath;
    this.appCandidates = appCandidates;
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
    this.lineEditor = new ShellLineEditorManager({
      projectDir,
      configDir,
      userHome,
      env,
      platform,
      execProcess,
      backupWrite: (file, content) => this.backupWrite(file, content),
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
    const layout = await detectInstallLayout(this.projectDir);
    const skills = [];
    for (const name of Object.keys(CANONICAL_SKILLS)) {
      for (const target of Object.keys(SKILL_TARGETS)) {
        const path = this.skillPath(name, target);
        const inspection = await inspectManagedSkillLink({
          name,
          destPath: path,
          projectDir: this.projectDir,
          layout,
        });
        skills.push({ name, target, path, status: inspection.state });
      }
    }
    const cliCommand = await this.cliCommand(layout);
    const instructions = [];
    for (const target of Object.keys(INSTRUCTION_TARGETS)) {
      const path = this.instructionsPath(target);
      instructions.push({ target, path, status: await this.instructionsState(path, layout) });
    }
    const paneUri = await this.paneUriStatus(layout, cliCommand, skills, instructions);
    return { runtime: { path: this.binary, version, available: !!version, build: this.build, packaged: this.packaged,
      buildSupported: !this.packaged, rollbackSupported: !this.packaged },
      tmuxConfig: { path: this.config, exists: config !== null, extraLines: extraLines(config ?? DEFAULT_CONFIG),
        userPath: this.userConfig, linked: this.packaged ? config !== null : userConfig.includes(BEGIN) || userConfig.includes(LEGACY_BEGIN),
        linkSupported: !this.packaged,
        backupDirectory: join(this.configDir, 'backups') },
      skills,
      instructions,
      agentHooks: await this.agentHooks.status(),
      lineEditor: await this.lineEditor.status(layout),
      cli: cliCommand,
      paneUri,
    };
  }

  async detectUrlSchemeStatus() {
    if (this.platform !== 'darwin') {
      return {
        supported: false,
        registered: false,
        sourceDeclared: false,
        status: 'unsupported',
        scheme: 'anymux',
        source: null,
        appPath: null,
        plistPath: null,
      };
    }

    const candidates = [];
    if (Array.isArray(this.appCandidates)) {
      for (const appPath of this.appCandidates) {
        if (appPath) candidates.push({ appPath, plistPath: join(appPath, 'Contents', 'Info.plist') });
      }
    } else {
      if (this.packaged && this.runtimePath) {
        const contentsDir = resolve(this.runtimePath, '..', '..');
        const appPath = resolve(contentsDir, '..');
        if (basename(contentsDir) === 'Contents' && appPath.endsWith('.app')) {
          candidates.push({ appPath, plistPath: join(contentsDir, 'Info.plist') });
        }
      }
      if (this.env?.ANYMUX_APP_PATH) {
        candidates.push({
          appPath: this.env.ANYMUX_APP_PATH,
          plistPath: join(this.env.ANYMUX_APP_PATH, 'Contents', 'Info.plist'),
        });
      }
      for (const appPath of [
        '/Applications/Anymux.app',
        join(this.home, 'Applications', 'Anymux.app'),
        join(this.projectDir, 'dist', 'macos', 'Anymux.app'),
      ]) {
        candidates.push({ appPath, plistPath: join(appPath, 'Contents', 'Info.plist') });
      }
    }

    for (const candidate of candidates) {
      const schemes = await readPlistUrlSchemes(candidate.plistPath, this.platform);
      if (schemes === null) continue;
      const registered = schemes.includes('anymux');
      return {
        supported: true,
        registered,
        sourceDeclared: registered,
        status: registered ? 'ready' : 'outdated',
        scheme: 'anymux',
        source: 'app',
        appPath: candidate.appPath,
        plistPath: candidate.plistPath,
      };
    }

    const repoPlist = join(this.projectDir, 'macos', 'Anymux', 'Resources', 'Info.plist');
    const repoSchemes = await readPlistUrlSchemes(repoPlist, this.platform);
    if (repoSchemes !== null) {
      const declared = repoSchemes.includes('anymux');
      return {
        supported: true,
        registered: false,
        sourceDeclared: declared,
        status: declared ? 'declared' : 'outdated',
        scheme: 'anymux',
        source: 'repo',
        appPath: null,
        plistPath: repoPlist,
      };
    }

    return {
      supported: true,
      registered: false,
      sourceDeclared: false,
      status: 'not_installed',
      scheme: 'anymux',
      source: null,
      appPath: null,
      plistPath: null,
    };
  }

  async paneUriStatus(layout = null, cliCommand = null, skills = [], instructions = []) {
    const resolvedLayout = layout || await detectInstallLayout(this.projectDir);
    const command = cliCommand || await this.cliCommand(resolvedLayout);
    const script = await resolveStableCliScript(this.projectDir, resolvedLayout);
    const scriptExists = (await readOptional(script)) !== null;

    let parserReady = false;
    try {
      const parsed = parseAnymuxUri('anymux://pane/local/114');
      parserReady = Boolean(
        parsed
        && parsed.kind === 'pane'
        && parsed.serverId === 'local'
        && parsed.paneNum === 114
        && parsed.paneId === '%114',
      );
    } catch {
      parserReady = false;
    }

    const skillDoc = await readOptional(join(this.projectDir, 'skills', 'anymux', 'SKILL.md'));
    const guideDoc = await readOptional(join(this.projectDir, 'skills', 'anymux', 'guide.md'));
    const skillDocReady = Boolean(
      skillDoc
      && guideDoc
      && skillDoc.includes('anymux://pane/')
      && guideDoc.includes('anymux://pane/')
      && ['capture', 'open', 'pane wait', 'mail send'].every((cmd) => skillDoc.includes(cmd) && guideDoc.includes(cmd)),
    );

    const anymuxSkills = (skills || []).filter((skill) => skill.name === 'anymux');
    const ruleList = instructions || [];
    const urlScheme = await this.detectUrlSchemeStatus();

    return {
      scheme: 'anymux',
      format: 'anymux://pane/<serverId>/<paneNum>',
      cli: {
        ready: Boolean(scriptExists && parserReady && skillDocReady),
        command,
        script,
        scriptExists,
        parserReady,
        skillDocReady,
      },
      skills: {
        ready: anymuxSkills.length > 0 && anymuxSkills.every((s) => s.status === 'managed'),
        installed: anymuxSkills.filter((s) => s.status === 'managed').length,
        outdated: anymuxSkills.filter((s) => s.status === 'outdated').length,
        conflict: anymuxSkills.filter((s) => s.status === 'conflict').length,
        total: anymuxSkills.length,
      },
      instructions: {
        ready: ruleList.length > 0 && ruleList.every((r) => r.status === 'managed'),
        installed: ruleList.filter((r) => r.status === 'managed').length,
        outdated: ruleList.filter((r) => r.status === 'outdated').length,
        conflict: ruleList.filter((r) => r.status === 'conflict').length,
        total: ruleList.length,
      },
      urlScheme,
    };
  }

  async lineEditorStatus() {
    return this.lineEditor.status();
  }

  async changeLineEditor(shell, install) {
    return this.exclusive(() => this.lineEditor.change(shell, Boolean(install)));
  }

  async reconcileLineEditor() {
    return this.exclusive(() => this.lineEditor.reconcileOutdated());
  }

  /** An agent's home: its variable when the panel was started with one, else the usual place. */
  agentHome(target) {
    if (!Object.hasOwn(SKILL_TARGETS, target)) throw new AppError(ErrorCode.VALIDATION_ERROR, 'Unknown agent');
    return resolveTargetHome(target, { userHome: this.home, env: this.env });
  }

  /**
   * How an agent runs `anymux` from any shell (bash, PowerShell, cmd): prefers the
   * stable `current/bin/anymux.mjs` entry in active release-tree installs.
   */
  async cliCommand(layout = null) {
    const script = await resolveStableCliScript(this.projectDir, layout);
    return `${this.nodeCommand} "${script}"`;
  }

  instructionsPath(target) {
    if (!Object.hasOwn(INSTRUCTION_TARGETS, target)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `Global instructions are only supported for: ${Object.keys(INSTRUCTION_TARGETS).join(', ')}`);
    }
    return join(this.agentHome(target), INSTRUCTION_TARGETS[target]);
  }

  /** The marked block as it should be now. */
  async instructionsBlock(layout = null) {
    const rule = (await readFile(join(this.projectDir, RULE_SOURCE), 'utf8')).replace(/\r\n/g, '\n').trim()
      .replaceAll('{{anymux}}', await this.cliCommand(layout));
    return RULE_BEGIN + '\n' + rule + '\n' + RULE_END;
  }

  /** Where the marked block is in `text`: null when absent, 'malformed' when the markers do not pair up or mix current and legacy markers. */
  static ruleSpan(text) {
    const curStart = text.indexOf(RULE_BEGIN);
    const curEnd = text.indexOf(RULE_END);
    const legStart = text.indexOf(LEGACY_RULE_BEGIN);
    const legEnd = text.indexOf(LEGACY_RULE_END);
    const hasCurrent = curStart >= 0 || curEnd >= 0;
    const hasLegacy = legStart >= 0 || legEnd >= 0;
    if (!hasCurrent && !hasLegacy) return null;
    if (hasCurrent && hasLegacy) return 'malformed';
    if (hasCurrent) {
      if (curStart < 0 || curEnd < 0 || curEnd < curStart
        || text.indexOf(RULE_BEGIN, curStart + 1) >= 0
        || text.indexOf(RULE_END, curEnd + 1) >= 0) {
        return 'malformed';
      }
      return { start: curStart, end: curEnd + RULE_END.length, legacy: false };
    }
    if (legStart < 0 || legEnd < 0 || legEnd < legStart
      || text.indexOf(LEGACY_RULE_BEGIN, legStart + 1) >= 0
      || text.indexOf(LEGACY_RULE_END, legEnd + 1) >= 0) {
      return 'malformed';
    }
    return { start: legStart, end: legEnd + LEGACY_RULE_END.length, legacy: true };
  }

  /** 'managed' (current rule), 'outdated' (an older or legacy rule), 'conflict' (broken markers) or 'not_installed'. */
  async instructionsState(path, layout = null) {
    const text = (await readOptional(path) ?? '').replace(/\r\n/g, '\n');
    const span = ManagedResources.ruleSpan(text);
    if (!span) return 'not_installed';
    if (span === 'malformed') return 'conflict';
    if (span.legacy) return 'outdated';
    return text.slice(span.start, span.end) === await this.instructionsBlock(layout) ? 'managed' : 'outdated';
  }

  /**
   * Writes (or removes) the rule in one or every agent's global instructions,
   * keeping everything else in the file. A file that held only the rule goes away.
   */
  async changeInstructions(target, install) {
    return this.exclusive(async () => {
      const targets = target === 'all' ? Object.keys(INSTRUCTION_TARGETS) : [target];
      for (const agent of targets) {
        if (!Object.hasOwn(INSTRUCTION_TARGETS, agent)) {
          throw new AppError(ErrorCode.VALIDATION_ERROR, `Unsupported instruction target: ${agent}`);
        }
      }
      const entries = targets.map((agent) => ({ target: agent, path: this.instructionsPath(agent) }));
      const layout = await detectInstallLayout(this.projectDir);
      const block = await this.instructionsBlock(layout);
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
    if (Object.hasOwn(DEPRECATED_DISK_SKILLS, name) || Object.hasOwn(DEPRECATED_SKILL_ALIASES, name)) {
      const successor = DEPRECATED_SKILL_ALIASES[name]?.canonical || DEPRECATED_DISK_SKILLS[name]?.successor;
      throw new AppError(
        ErrorCode.VALIDATION_ERROR,
        `Skill "${name}" has been consolidated into "${successor}". Refresh the page and manage "${successor}" instead.`,
      );
    }
    if (!Object.hasOwn(CANONICAL_SKILLS, name) || !Object.hasOwn(SKILL_TARGETS, target)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'Unknown skill or agent');
    }
    return resolveSkillDest(name, target, { userHome: this.home, env: this.env });
  }

  /**
   * What is at a skill path: 'managed' (stable link to current/active source),
   * 'outdated' (owned link to a prior release or moved location), 'conflict'
   * (anything else) or 'not_installed'.
   */
  async skillLinkState(name, path, layout = null) {
    if (!Object.hasOwn(CANONICAL_SKILLS, name)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'Unknown skill');
    }
    const inspection = await inspectManagedSkillLink({
      name,
      destPath: path,
      projectDir: this.projectDir,
      layout,
    });
    return inspection.state;
  }

  /**
   * Upgrade outdated canonical links and clean owned deprecated aliases without
   * bulk-installing into unused targets or removing legacy links if the successor conflicts.
   */
  async relinkMovedSkills() {
    return this.exclusive(async () => {
      const layout = await detectInstallLayout(this.projectDir);
      if (!layout.allowAutoMigration) {
        return [];
      }
      const touched = [];
      const uniqueTargets = resolveUniqueSkillTargets(Object.keys(SKILL_TARGETS), {
        userHome: this.home,
        env: this.env,
      });

      for (const name of Object.keys(CANONICAL_SKILLS)) {
        const source = join(this.projectDir, CANONICAL_SKILLS[name].dir);
        if (await readOptional(join(source, 'SKILL.md')) === null) continue;

        for (const { skillsDir } of uniqueTargets) {
          const destPath = join(skillsDir, name);
          const inspection = await inspectManagedSkillLink({
            name,
            destPath,
            projectDir: this.projectDir,
            layout,
          });
          if (inspection.state === 'conflict') continue;

          const ownedLegacy = await listOwnedDeprecatedLinksInDir({
            successorName: name,
            skillsDir,
            layout,
          });
          if (inspection.state !== 'outdated' && ownedLegacy.length === 0) {
            continue;
          }

          const outcome = await ensureCanonicalSkillWithMigration({
            name,
            destPath,
            projectDir: this.projectDir,
            layout,
            update: true,
          });
          if (outcome.status === 'updated' || outcome.status === 'installed') {
            touched.push(destPath);
          } else if (outcome.removedLegacy?.length) {
            touched.push(...outcome.removedLegacy);
          }
        }
      }
      return [...new Set(touched)];
    });
  }

  async changeSkill(name, target, install) {
    return this.exclusive(async () => {
      if (Object.hasOwn(DEPRECATED_DISK_SKILLS, name) || Object.hasOwn(DEPRECATED_SKILL_ALIASES, name)) {
        const successor = DEPRECATED_SKILL_ALIASES[name]?.canonical || DEPRECATED_DISK_SKILLS[name]?.successor;
        throw new AppError(
          ErrorCode.VALIDATION_ERROR,
          `Skill "${name}" has been consolidated into "${successor}". Refresh the page and manage "${successor}" instead.`,
        );
      }
      if (!Object.hasOwn(CANONICAL_SKILLS, name)) {
        throw new AppError(ErrorCode.VALIDATION_ERROR, 'Unknown skill or agent');
      }
      const rawTargets = target === 'all' ? Object.keys(SKILL_TARGETS) : [target];
      for (const agent of rawTargets) {
        if (!Object.hasOwn(SKILL_TARGETS, agent)) {
          throw new AppError(ErrorCode.VALIDATION_ERROR, 'Unknown skill or agent');
        }
      }

      const uniqueTargets = resolveUniqueSkillTargets(rawTargets, { userHome: this.home, env: this.env });
      const layout = await detectInstallLayout(this.projectDir);
      const source = join(this.projectDir, CANONICAL_SKILLS[name].dir);
      await readFile(join(source, 'SKILL.md'), 'utf8');

      const entries = uniqueTargets.map(({ target: agent, skillsDir }) => ({
        target: agent,
        path: join(skillsDir, name),
      }));

      // Check every destination before a bulk operation touches any of them.
      for (const entry of entries) {
        entry.state = await this.skillLinkState(name, entry.path, layout);
        if (entry.state === 'conflict') {
          throw new AppError(ErrorCode.SERVER_IN_USE, 'This skill path is not managed by the panel; it will not be overwritten');
        }
      }

      for (const entry of entries) {
        if (install) {
          await ensureCanonicalSkillWithMigration({
            name,
            destPath: entry.path,
            projectDir: this.projectDir,
            layout,
            update: entry.state === 'outdated',
          });
        } else if (entry.state === 'managed' || entry.state === 'outdated') {
          const info = await lstat(entry.path).catch(() => null);
          if (info?.isSymbolicLink()) await unlink(entry.path);
        }
      }

      return { name, target, path: target === 'all' ? undefined : entries[0]?.path, installed: install };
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
