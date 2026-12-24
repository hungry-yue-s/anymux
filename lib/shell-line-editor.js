import { access, constants, lstat, mkdir, readFile, readlink, realpath, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { AppError, ErrorCode } from './servers/errors.js';
import { replaceFile } from './atomic-file.js';
import {
  detectInstallLayout,
  isOwnedSkillLinkTarget,
  samePath,
} from './skills/catalog.js';

const exec = promisify(execFile);

export const SHELL_LINE_EDITOR_TARGETS = Object.freeze(['zsh', 'fish']);
export const LINE_EDITOR_BEGIN = '# >>> anymux line-editor >>>';
export const LINE_EDITOR_END = '# <<< anymux line-editor <<<';

const DEFAULT_FALLBACK_PATH_DIRS = Object.freeze([
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/usr/bin',
  '/bin',
]);

const VERSION_TIMEOUT_MS = 2000;
const UNSAFE_PATH_RE = /[\0\r\n]/;

const SHELL_SPECS = Object.freeze({
  zsh: Object.freeze({
    shell: 'zsh',
    label: 'zsh',
    relScript: 'scripts/anymux-line-editor.zsh',
    scriptName: 'anymux-line-editor.zsh',
  }),
  fish: Object.freeze({
    shell: 'fish',
    label: 'fish 4.x',
    relScript: 'scripts/anymux-line-editor.fish',
    scriptName: 'anymux-line-editor.fish',
  }),
});

export function quoteZsh(value) {
  const str = String(value);
  if (UNSAFE_PATH_RE.test(str)) {
    throw new AppError(ErrorCode.VALIDATION_ERROR, 'Shell script path contains unsupported control characters');
  }
  return "'" + str.replace(/'/g, "'\\''") + "'";
}

export function quoteFish(value) {
  const str = String(value);
  if (UNSAFE_PATH_RE.test(str)) {
    throw new AppError(ErrorCode.VALIDATION_ERROR, 'Shell script path contains unsupported control characters');
  }
  return "'" + str.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
}

function buildSnippet(shell, scriptPath) {
  if (shell === 'zsh') {
    const quoted = quoteZsh(scriptPath);
    return `[[ -n \${TMUX_PANE-} && -r ${quoted} ]] && source ${quoted}`;
  }
  const quoted = quoteFish(scriptPath);
  return `status is-interactive; and set -q TMUX_PANE; and test -r ${quoted}; and source ${quoted}`;
}

function buildSourceNowCommand(shell, scriptPath) {
  return `source ${shell === 'zsh' ? quoteZsh(scriptPath) : quoteFish(scriptPath)}`;
}

function buildManagedBlock(snippet) {
  return `${LINE_EDITOR_BEGIN}\n${snippet}\n${LINE_EDITOR_END}`;
}

async function readOptional(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

async function lstatOptional(file) {
  try {
    return await lstat(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

async function statOptional(file) {
  try {
    return await stat(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

async function realpathOptional(file) {
  try {
    return await realpath(file);
  } catch {
    return null;
  }
}

async function isReadableFile(filePath) {
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return false;
    await access(filePath, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

async function isExecutableFile(filePath) {
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return false;
    await access(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function stripUnquotedComment(line) {
  let quote = null;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (ch === '\\') escaped = true;
      else if (ch === '"') quote = null;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function hasUncommentedRef(text, scriptName) {
  if (!text) return false;
  for (const rawLine of String(text).split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (stripUnquotedComment(trimmed).includes(scriptName)) return true;
  }
  return false;
}

function parseShellVersion(shell, output) {
  const text = String(output || '').trim();
  if (shell === 'zsh') {
    const match = /\bzsh\s+(\d+\.\d+(?:\.\d+)*)/i.exec(text) || /\b(\d+\.\d+(?:\.\d+)*)\b/.exec(text);
    return {
      version: match ? match[1] : null,
      compatible: true,
      detail: null,
    };
  }
  const match = /\bversion\s+(\d+)(?:\.(\d+))?(?:\.(\d+))?/i.exec(text)
    || /\b(\d+)\.(\d+)(?:\.(\d+))?\b/.exec(text);
  if (!match) {
    return {
      version: null,
      compatible: false,
      detail: '无法识别 fish 版本（需要 fish 4.0 及以上）',
    };
  }
  const parts = [match[1], match[2], match[3]].filter((part) => part !== undefined);
  const version = parts.join('.');
  const major = Number(match[1]);
  if (!Number.isFinite(major) || major < 4) {
    return {
      version,
      compatible: false,
      detail: `需要 fish 4.0 及以上版本（当前 ${version}）`,
    };
  }
  return {
    version,
    compatible: true,
    detail: null,
  };
}

export class ShellLineEditorManager {
  constructor({
    projectDir,
    configDir,
    userHome = homedir(),
    env = {},
    platform = process.platform,
    execProcess = exec,
    backupWrite = null,
    fallbackPathDirs = DEFAULT_FALLBACK_PATH_DIRS,
  } = {}) {
    this.projectDir = projectDir;
    this.configDir = configDir;
    this.home = userHome;
    this.env = env || {};
    this.platform = platform;
    this.exec = execProcess;
    this._backupWrite = typeof backupWrite === 'function'
      ? backupWrite
      : (file, content) => this._defaultBackupWrite(file, content);
    this._fallbackPathDirs = Array.isArray(fallbackPathDirs) ? fallbackPathDirs : DEFAULT_FALLBACK_PATH_DIRS;
  }

  static markerSpan(text) {
    const normalized = String(text || '');
    const start = normalized.indexOf(LINE_EDITOR_BEGIN);
    const end = normalized.indexOf(LINE_EDITOR_END);
    if (start < 0 && end < 0) return null;
    if (
      start < 0
      || end < 0
      || end < start
      || normalized.indexOf(LINE_EDITOR_BEGIN, start + 1) >= 0
      || normalized.indexOf(LINE_EDITOR_END, end + 1) >= 0
    ) {
      return 'malformed';
    }
    const startBoundaryOk = (start === 0 || normalized[start - 1] === '\n')
      && (start + LINE_EDITOR_BEGIN.length === normalized.length || normalized[start + LINE_EDITOR_BEGIN.length] === '\n');
    const endBoundaryOk = (end === 0 || normalized[end - 1] === '\n')
      && (end + LINE_EDITOR_END.length === normalized.length || normalized[end + LINE_EDITOR_END.length] === '\n');
    if (!startBoundaryOk || !endBoundaryOk) return 'malformed';
    return { start, end: end + LINE_EDITOR_END.length };
  }

  async _defaultBackupWrite(file, content) {
    let destination = file;
    try {
      destination = await realpath(file);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      const info = await lstatOptional(file);
      if (info?.isSymbolicLink()) {
        throw new AppError(ErrorCode.SERVER_IN_USE, 'Config is a dangling symlink; repair its target first');
      }
    }
    const previous = await readOptional(destination);
    let backup = null;
    if (previous !== null && this.configDir) {
      await mkdir(join(this.configDir, 'backups'), { recursive: true, mode: 0o700 });
      backup = join(this.configDir, 'backups', `${randomUUID()}.conf`);
      await writeFile(backup, previous, { mode: 0o600 });
    }
    await mkdir(dirname(destination), { recursive: true });
    const staged = `${destination}.${randomUUID()}.tmp`;
    await writeFile(staged, content, { mode: 0o600 });
    await replaceFile(staged, destination);
    return backup;
  }

  _requireSupportedPlatform() {
    if (this.platform === 'win32') {
      throw new AppError(ErrorCode.UNSUPPORTED, '仅支持 macOS / Linux 上的 zsh 与 fish 4.x');
    }
  }

  _requireValidShell(shell) {
    if (!Object.hasOwn(SHELL_SPECS, shell)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `不支持的 shell：${shell}`);
    }
    return SHELL_SPECS[shell];
  }

  _configPaths(shell) {
    if (shell === 'zsh') {
      const zdotdir = typeof this.env.ZDOTDIR === 'string' && this.env.ZDOTDIR.trim()
        ? this.env.ZDOTDIR.trim()
        : null;
      return {
        configPath: zdotdir ? join(zdotdir, '.zshrc') : join(this.home, '.zshrc'),
        configFishPath: null,
      };
    }
    const xdgConfig = typeof this.env.XDG_CONFIG_HOME === 'string' && this.env.XDG_CONFIG_HOME.trim()
      ? this.env.XDG_CONFIG_HOME.trim()
      : join(this.home, '.config');
    return {
      configPath: join(xdgConfig, 'fish', 'conf.d', 'anymux-line-editor.fish'),
      configFishPath: join(xdgConfig, 'fish', 'config.fish'),
    };
  }

  async _resolveScript(spec, layout) {
    const preferred = join(layout.stableRoot, spec.relScript);
    const fallback = join(resolve(this.projectDir), spec.relScript);

    if (UNSAFE_PATH_RE.test(preferred)) {
      if (!samePath(fallback, preferred, this.platform) && !UNSAFE_PATH_RE.test(fallback) && await isReadableFile(fallback)) {
        return { scriptPath: fallback, scriptAvailable: true, unsafePath: false };
      }
      return { scriptPath: preferred, scriptAvailable: false, unsafePath: true };
    }

    if (await isReadableFile(preferred)) {
      return { scriptPath: preferred, scriptAvailable: true, unsafePath: false };
    }

    if (!samePath(fallback, preferred, this.platform)) {
      if (UNSAFE_PATH_RE.test(fallback)) {
        return { scriptPath: fallback, scriptAvailable: false, unsafePath: true };
      }
      if (await isReadableFile(fallback)) {
        return { scriptPath: fallback, scriptAvailable: true, unsafePath: false };
      }
    }

    return { scriptPath: preferred, scriptAvailable: false, unsafePath: false };
  }

  async _detectShellBinary(shell) {
    const pathDirs = String(this.env.PATH || '').split(':').filter(Boolean);
    const searchDirs = [...new Set([...pathDirs, ...this._fallbackPathDirs])];
    let shellPath = null;
    for (const dir of searchDirs) {
      const candidate = join(dir, shell);
      if (await isExecutableFile(candidate)) {
        shellPath = candidate;
        break;
      }
    }
    const isDefault = basename(String(this.env.SHELL || '')) === shell;
    if (!shellPath) {
      return {
        shellFound: false,
        shellPath: null,
        version: null,
        compatible: false,
        isDefault,
        versionDetail: `未检测到 ${shell}`,
      };
    }

    try {
      const result = await this.exec(shellPath, ['--version'], { timeout: VERSION_TIMEOUT_MS });
      const combined = `${result?.stdout || ''}\n${result?.stderr || ''}`;
      const parsed = parseShellVersion(shell, combined);
      return {
        shellFound: true,
        shellPath,
        version: parsed.version,
        compatible: parsed.compatible,
        isDefault,
        versionDetail: parsed.detail,
      };
    } catch {
      return {
        shellFound: true,
        shellPath,
        version: null,
        compatible: shell === 'zsh',
        isDefault,
        versionDetail: shell === 'fish' ? '无法读取 fish 版本（需要 fish 4.0 及以上）' : null,
      };
    }
  }

  async _inspectZshConfig(configPath, expectedBlock) {
    const info = await lstatOptional(configPath);
    if (!info) {
      return { status: 'not_installed', managedKind: null, externalPath: null, configDetail: null, original: null };
    }
    if (info.isSymbolicLink()) {
      const targetInfo = await statOptional(configPath);
      if (!targetInfo || !targetInfo.isFile()) {
        return {
          status: 'conflict',
          managedKind: null,
          externalPath: null,
          configDetail: '配置文件是无效软链接，请先手动修复',
          original: null,
        };
      }
    } else if (!info.isFile()) {
      return {
        status: 'conflict',
        managedKind: null,
        externalPath: null,
        configDetail: '配置路径不是常规文件，无法修改',
        original: null,
      };
    }

    const original = await readOptional(configPath);
    const text = (original ?? '').replace(/\r\n/g, '\n');
    const span = ShellLineEditorManager.markerSpan(text);
    if (span === 'malformed') {
      return {
        status: 'conflict',
        managedKind: null,
        externalPath: null,
        configDetail: '配置文件中的 Anymux 标记不完整，请先手动修复',
        original,
      };
    }
    if (span) {
      const currentBlock = text.slice(span.start, span.end);
      return {
        status: expectedBlock && currentBlock === expectedBlock ? 'managed' : 'outdated',
        managedKind: 'block',
        externalPath: null,
        configDetail: null,
        original,
      };
    }
    if (hasUncommentedRef(text, SHELL_SPECS.zsh.scriptName)) {
      return {
        status: 'external',
        managedKind: null,
        externalPath: configPath,
        configDetail: '已在配置文件中手动引用',
        original,
      };
    }
    return { status: 'not_installed', managedKind: null, externalPath: null, configDetail: null, original };
  }

  async _inspectFishConfig(configPath, configFishPath, expectedScript, expectedBlock, layout) {
    const info = await lstatOptional(configPath);
    if (!info) {
      const fishConfigStat = await statOptional(configFishPath);
      if (fishConfigStat?.isFile()) {
        const fishConfigText = await readOptional(configFishPath);
        if (hasUncommentedRef(fishConfigText, SHELL_SPECS.fish.scriptName)) {
          return {
            status: 'external',
            managedKind: null,
            externalPath: configFishPath,
            configDetail: `手动配置于 ${configFishPath}`,
            original: null,
          };
        }
      }
      return { status: 'not_installed', managedKind: null, externalPath: null, configDetail: null, original: null };
    }

    if (info.isSymbolicLink()) {
      const rawTarget = await readlink(configPath);
      const resolvedTarget = resolve(dirname(configPath), rawTarget);
      if (basename(resolvedTarget) !== SHELL_SPECS.fish.scriptName) {
        return {
          status: 'conflict',
          managedKind: null,
          externalPath: null,
          configDetail: 'conf.d/anymux-line-editor.fish 是非 Anymux 软链接，不会自动覆盖',
          original: null,
        };
      }

      const owned = await isOwnedSkillLinkTarget(
        resolvedTarget,
        SHELL_SPECS.fish.relScript,
        layout,
        { platform: this.platform },
      );
      const readable = await isReadableFile(configPath);

      if (owned) {
        const [realTarget, realExpected] = await Promise.all([
          realpathOptional(configPath),
          realpathOptional(expectedScript),
        ]);
        const matchesExpected = samePath(resolvedTarget, expectedScript, this.platform)
          || Boolean(realTarget && realExpected && samePath(realTarget, realExpected, this.platform));
        return {
          status: readable && matchesExpected ? 'managed' : 'outdated',
          managedKind: 'symlink',
          externalPath: null,
          configDetail: null,
          original: null,
        };
      }

      if (readable) {
        return {
          status: 'external',
          managedKind: null,
          externalPath: resolvedTarget,
          configDetail: `手动软链至 ${resolvedTarget}`,
          original: null,
        };
      }

      return {
        status: 'conflict',
        managedKind: null,
        externalPath: null,
        configDetail: 'conf.d/anymux-line-editor.fish 软链接目标不可读，请先手动修复',
        original: null,
      };
    }

    if (!info.isFile()) {
      return {
        status: 'conflict',
        managedKind: null,
        externalPath: null,
        configDetail: '配置路径不是常规文件，无法修改',
        original: null,
      };
    }

    const original = await readOptional(configPath);
    const text = (original ?? '').replace(/\r\n/g, '\n');
    const span = ShellLineEditorManager.markerSpan(text);
    if (span === 'malformed') {
      return {
        status: 'conflict',
        managedKind: null,
        externalPath: null,
        configDetail: '配置文件中的 Anymux 标记不完整，请先手动修复',
        original,
      };
    }
    if (span) {
      const currentBlock = text.slice(span.start, span.end);
      return {
        status: expectedBlock && currentBlock === expectedBlock ? 'managed' : 'outdated',
        managedKind: 'block',
        externalPath: null,
        configDetail: null,
        original,
      };
    }
    if (hasUncommentedRef(text, SHELL_SPECS.fish.scriptName)) {
      return {
        status: 'external',
        managedKind: null,
        externalPath: configPath,
        configDetail: '已在配置文件中手动引用',
        original,
      };
    }
    return {
      status: 'conflict',
      managedKind: null,
      externalPath: null,
      configDetail: 'conf.d/anymux-line-editor.fish 已存在且非 Anymux 管理，不会自动覆盖',
      original,
    };
  }

  async _inspectShell(shell, layout) {
    const spec = this._requireValidShell(shell);
    const [{ scriptPath, scriptAvailable, unsafePath }, bin, paths] = await Promise.all([
      this._resolveScript(spec, layout),
      this._detectShellBinary(shell),
      Promise.resolve(this._configPaths(shell)),
    ]);

    const snippet = unsafePath ? '' : buildSnippet(shell, scriptPath);
    const sourceNowCommand = unsafePath ? '' : buildSourceNowCommand(shell, scriptPath);
    const expectedBlock = snippet ? buildManagedBlock(snippet) : null;

    const inspected = shell === 'zsh'
      ? await this._inspectZshConfig(paths.configPath, expectedBlock)
      : await this._inspectFishConfig(paths.configPath, paths.configFishPath, scriptPath, expectedBlock, layout);

    const status = inspected.status;
    const canInstall = (status === 'not_installed' || status === 'outdated')
      && scriptAvailable
      && bin.shellFound
      && bin.compatible;
    const canUninstall = status === 'managed' || status === 'outdated';

    let detail = null;
    if (status === 'conflict') detail = inspected.configDetail;
    else if (status === 'external') detail = inspected.configDetail;
    else if (!bin.shellFound) detail = bin.versionDetail;
    else if (!bin.compatible) detail = bin.versionDetail;
    else if (unsafePath) detail = '脚本路径包含不安全字符';
    else if (!scriptAvailable) detail = '未找到内置脚本';
    else if (status === 'outdated') detail = '配置已过期，可一键更新';

    return {
      public: {
        shell: spec.shell,
        label: spec.label,
        status,
        shellFound: bin.shellFound,
        shellPath: bin.shellPath,
        version: bin.version,
        compatible: bin.compatible,
        isDefault: bin.isDefault,
        configPath: paths.configPath,
        scriptPath,
        scriptAvailable,
        externalPath: inspected.externalPath,
        snippet,
        sourceNowCommand,
        canInstall,
        canUninstall,
        detail,
      },
      internal: {
        managedKind: inspected.managedKind,
        expectedBlock,
        unsafePath,
        original: inspected.original,
      },
    };
  }

  async status(layout = null) {
    if (this.platform === 'win32') {
      return {
        supported: false,
        reason: '仅支持 macOS / Linux 上的 zsh 与 fish 4.x',
        shells: [],
      };
    }
    const resolvedLayout = layout || await detectInstallLayout(this.projectDir, { platform: this.platform });
    const entries = await Promise.all(
      SHELL_LINE_EDITOR_TARGETS.map((shell) => this._inspectShell(shell, resolvedLayout)),
    );
    return {
      supported: true,
      reason: null,
      shells: entries.map((entry) => entry.public),
    };
  }

  async change(shell, install) {
    this._requireSupportedPlatform();
    this._requireValidShell(shell);
    const layout = await detectInstallLayout(this.projectDir, { platform: this.platform });
    const current = await this._inspectShell(shell, layout);
    const state = current.public;
    const { managedKind, expectedBlock, unsafePath, original } = current.internal;

    if (state.status === 'conflict') {
      throw new AppError(ErrorCode.SERVER_IN_USE, state.detail || '配置存在冲突，不会自动覆盖');
    }
    if (state.status === 'external') {
      throw new AppError(
        ErrorCode.SERVER_IN_USE,
        `检测到手动配置（${state.externalPath || state.configPath}），不会自动修改`,
      );
    }

    if (install) {
      if (unsafePath) {
        throw new AppError(ErrorCode.VALIDATION_ERROR, 'Shell script path contains unsupported control characters');
      }
      if (!state.scriptAvailable) {
        throw new AppError(ErrorCode.INTERNAL, `未找到对应的命令行编辑脚本：${state.scriptPath}`);
      }
      if (!state.shellFound) {
        throw new AppError(ErrorCode.UNSUPPORTED, `当前机器未检测到 ${shell}`);
      }
      if (!state.compatible) {
        throw new AppError(ErrorCode.UNSUPPORTED, state.detail || `${shell} 版本不兼容`);
      }
      if (state.status === 'managed') {
        return {
          shell,
          installed: true,
          changed: false,
          configPath: state.configPath,
          backup: null,
          status: state,
        };
      }

      let backup = null;
      if (shell === 'fish' && managedKind === 'symlink') {
        const info = await lstatOptional(state.configPath);
        if (!info?.isSymbolicLink()) {
          throw new AppError(ErrorCode.SERVER_IN_USE, '配置文件类型已变化，请刷新后重试');
        }
        // Unlink owned symlink first so backupWrite never follows it into the script file.
        await unlink(state.configPath);
        backup = await this._backupWrite(state.configPath, `${expectedBlock}\n`);
      } else {
        const text = (original ?? '').replace(/\r\n/g, '\n');
        const span = ShellLineEditorManager.markerSpan(text);
        if (span === 'malformed') {
          throw new AppError(ErrorCode.SERVER_IN_USE, '配置文件中的 Anymux 标记不完整，请先手动修复');
        }
        let nextText;
        if (span) {
          nextText = text.slice(0, span.start) + expectedBlock + text.slice(span.end);
        } else {
          nextText = (text.trim() ? text.replace(/\n*$/, '\n\n') : '') + expectedBlock + '\n';
        }
        const output = original && original.includes('\r\n')
          ? nextText.replace(/\n/g, '\r\n')
          : nextText;
        backup = await this._backupWrite(state.configPath, output);
      }

      const nextState = (await this._inspectShell(shell, layout)).public;
      return {
        shell,
        installed: true,
        changed: true,
        configPath: state.configPath,
        backup,
        status: nextState,
      };
    }

    // Uninstall path
    if (state.status === 'not_installed') {
      return {
        shell,
        installed: false,
        changed: false,
        configPath: state.configPath,
        backup: null,
        status: state,
      };
    }

    let backup = null;
    if (shell === 'fish' && managedKind === 'symlink') {
      const info = await lstatOptional(state.configPath);
      if (!info?.isSymbolicLink()) {
        throw new AppError(ErrorCode.SERVER_IN_USE, '配置文件类型已变化，请刷新后重试');
      }
      await unlink(state.configPath);
    } else {
      const text = (original ?? '').replace(/\r\n/g, '\n');
      const span = ShellLineEditorManager.markerSpan(text);
      if (!span || span === 'malformed') {
        throw new AppError(ErrorCode.SERVER_IN_USE, '配置文件中的 Anymux 标记异常，请先手动修复');
      }
      const before = text.slice(0, span.start).replace(/\n+$/, '');
      const after = text.slice(span.end).replace(/^\n+/, '');
      const nextText = before && after ? `${before}\n\n${after}` : before ? `${before}\n` : after;
      const info = await lstatOptional(state.configPath);
      if (!nextText.trim()) {
        if (info?.isSymbolicLink()) {
          // Preserve dotfile symlink setup for zsh by emptying the target with a backup.
          backup = await this._backupWrite(state.configPath, '');
        } else {
          backup = await this._backupWrite(state.configPath, original ?? '');
          await unlink(state.configPath);
        }
      } else {
        const output = original && original.includes('\r\n')
          ? nextText.replace(/\n/g, '\r\n')
          : nextText;
        backup = await this._backupWrite(state.configPath, output);
      }
    }

    const nextState = (await this._inspectShell(shell, layout)).public;
    return {
      shell,
      installed: false,
      changed: true,
      configPath: state.configPath,
      backup,
      status: nextState,
    };
  }

  async reconcileOutdated() {
    if (this.platform === 'win32') return { updated: [] };
    const layout = await detectInstallLayout(this.projectDir, { platform: this.platform });
    if (!layout.allowAutoMigration) return { updated: [] };
    const current = await this.status(layout);
    const updated = [];
    for (const entry of current.shells) {
      if (entry.status !== 'outdated') continue;
      if (!entry.scriptAvailable || !entry.shellFound || !entry.compatible) continue;
      await this.change(entry.shell, true);
      updated.push(entry.shell);
    }
    return { updated };
  }
}
