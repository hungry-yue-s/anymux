// macOS TCC Full Disk Access probe, signature attribution check, and privacy settings helpers.
import { execFile as execFileCb } from 'node:child_process';
import { existsSync } from 'node:fs';
import { open, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { AppError, ErrorCode } from '../servers/errors.js';
import { appDir } from '../legacy-names.js';
import { REPO_ROOT } from '../paths.js';
import { shellQuote } from '../transport/ssh-connection.js';

const execFileAsync = promisify(execFileCb);

export const APP_BUNDLE_ID = 'com.anymux.app';

export const PRIVACY_PANE_URLS = Object.freeze({
  'full-disk-access': 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
  'files-and-folders': 'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders',
  'local-network': 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_LocalNetwork',
  automation: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  camera: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera',
});

async function defaultReadOneByte(filePath) {
  const handle = await open(filePath, 'r');
  try {
    await handle.read(Buffer.alloc(1), 0, 1, 0);
  } finally {
    await handle.close();
  }
}

export function defaultFullDiskAccessProbePaths(
  homeDir = homedir(),
  { includeSystemFallback = true } = {},
) {
  const paths = [
    join(homeDir, 'Library', 'Application Support', 'com.apple.TCC', 'TCC.db'),
  ];
  if (includeSystemFallback) {
    paths.push('/Library/Application Support/com.apple.TCC/TCC.db');
  }
  paths.push(
    join(homeDir, 'Library', 'Safari', 'Bookmarks.plist'),
    join(homeDir, 'Library', 'Messages', 'chat.db'),
  );
  return paths;
}

/**
 * Silent Full Disk Access check by opening and reading 1 byte of TCC-protected files.
 * Never use access(2)/test -r, which bypasses MAC enforcement.
 */
export async function probeFullDiskAccess({
  platform = process.platform,
  homeDir = homedir(),
  openFile = defaultReadOneByte,
  probePaths = null,
} = {}) {
  if (platform !== 'darwin') return 'unsupported';
  const candidates = Array.isArray(probePaths) && probePaths.length > 0
    ? probePaths
    : defaultFullDiskAccessProbePaths(homeDir);
  for (const targetPath of candidates) {
    try {
      await openFile(targetPath);
      return 'granted';
    } catch (err) {
      const code = err?.code;
      if (code === 'EPERM' || code === 'EACCES') return 'denied';
    }
  }
  return 'unknown';
}

/**
 * Probes Full Disk Access from inside the running tmux server's own process tree.
 * Returns 'granted' | 'denied' | 'unknown' | 'not_running' | 'unsupported'.
 */
export async function probeTmuxFullDiskAccess({
  platform = process.platform,
  tmuxRun = null,
} = {}) {
  if (platform !== 'darwin') return 'unsupported';
  if (typeof tmuxRun !== 'function') return 'unknown';

  try {
    const pidOut = (await tmuxRun(['display-message', '-p', '#{pid}'], { timeout: 2000 })).trim();
    if (!/^\d+$/.test(pidOut)) return 'not_running';
  } catch {
    return 'not_running';
  }

  const probeCmd = 'for p in "$HOME/Library/Application Support/com.apple.TCC/TCC.db" "/Library/Application Support/com.apple.TCC/TCC.db" "$HOME/Library/Safari/Bookmarks.plist" "$HOME/Library/Messages/chat.db"; do if [ -e "$p" ]; then head -c 1 "$p" >/dev/null 2>&1 && { printf granted; exit 0; } || { printf denied; exit 0; }; fi; done; printf unknown';
  try {
    const out = (await tmuxRun(['run-shell', probeCmd], { timeout: 2500 })).trim();
    if (out === 'granted' || out === 'denied' || out === 'unknown') return out;
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

const SAFE_PYTHON3_CANDIDATES = [
  '/Library/Developer/CommandLineTools/usr/bin/python3',
  '/Applications/Xcode.app/Contents/Developer/usr/bin/python3',
  '/opt/homebrew/bin/python3',
  '/usr/local/bin/python3',
];

/**
 * Resolve a non-shim Python 3 binary so probing never triggers macOS Xcode CLT
 * installation dialogs via the `/usr/bin/python3` stub.
 */
export function resolveSafePython3({ exists = existsSync } = {}) {
  for (const candidate of SAFE_PYTHON3_CANDIDATES) {
    if (exists(candidate)) return candidate;
  }
  return null;
}

const TMUX_RUNTIME_PROBE_PYTHON = [
  'import ctypes, json',
  'asvc = ctypes.CDLL("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices")',
  'asvc.AXIsProcessTrusted.restype = ctypes.c_bool',
  'cg = ctypes.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")',
  'cg.CGPreflightScreenCaptureAccess.restype = ctypes.c_bool',
  'cs = ctypes.CDLL("/System/Library/Frameworks/CoreServices.framework/CoreServices")',
  'class AEDesc(ctypes.Structure):',
  '    _fields_ = [("descriptorType", ctypes.c_uint32), ("dataHandle", ctypes.c_void_p)]',
  'cs.AECreateDesc.argtypes = [ctypes.c_uint32, ctypes.c_char_p, ctypes.c_long, ctypes.POINTER(AEDesc)]',
  'cs.AECreateDesc.restype = ctypes.c_int16',
  'cs.AEDisposeDesc.argtypes = [ctypes.POINTER(AEDesc)]',
  'cs.AEDisposeDesc.restype = ctypes.c_int16',
  'cs.AEDeterminePermissionToAutomateTarget.argtypes = [ctypes.POINTER(AEDesc), ctypes.c_uint32, ctypes.c_uint32, ctypes.c_bool]',
  'cs.AEDeterminePermissionToAutomateTarget.restype = ctypes.c_int32',
  'def ae_status(bid):',
  '    desc = AEDesc()',
  '    raw = bid.encode()',
  '    if cs.AECreateDesc(0x62756E64, raw, len(raw), ctypes.byref(desc)) != 0:',
  '        return "unknown"',
  '    code = cs.AEDeterminePermissionToAutomateTarget(ctypes.byref(desc), 0x2A2A2A2A, 0x2A2A2A2A, False)',
  '    cs.AEDisposeDesc(ctypes.byref(desc))',
  '    if code == 0: return "granted"',
  '    if code == -1743: return "denied"',
  '    if code == -1744: return "not_determined"',
  '    if code == -600: return "not_running"',
  '    return "unknown"',
  'targets = {bid: ae_status(bid) for bid in ("com.apple.finder", "com.apple.systemevents")}',
  'vals = list(targets.values())',
  'if "granted" in vals: auto = "granted"',
  'elif "denied" in vals: auto = "denied"',
  'elif "not_determined" in vals: auto = "not_determined"',
  'elif all(v == "not_running" for v in vals): auto = "not_running"',
  'else: auto = "unknown"',
  'print(json.dumps({',
  '    "accessibility": "granted" if asvc.AXIsProcessTrusted() else "denied",',
  '    "screen": "granted" if cg.CGPreflightScreenCaptureAccess() else "denied",',
  '    "automation": auto,',
  '    "targets": targets,',
  '}))',
].join('\n');

const VALID_BINARY_PROBE_STATES = new Set(['granted', 'denied', 'unknown', 'not_running', 'unsupported']);
const VALID_AUTOMATION_PROBE_STATES = new Set(['granted', 'denied', 'not_determined', 'uncheckable', 'unknown', 'not_running', 'unsupported']);
const VALID_AE_TARGET_STATES = new Set(['granted', 'denied', 'not_determined', 'not_running', 'unknown']);

function makeStaticRuntimePermissions(status, targetStatus = {}) {
  return {
    accessibility: { status },
    screen: { status },
    automation: { status, targets: targetStatus },
  };
}

/**
 * Silent runtime probe for Accessibility, Screen Recording, and Automation inside tmux.
 * Never prompts the user (`askUserIfNeeded = False`).
 */
export async function probeTmuxRuntimePermissions({
  platform = process.platform,
  tmuxRun = null,
  pythonBin = null,
  exists = existsSync,
} = {}) {
  if (platform !== 'darwin') return makeStaticRuntimePermissions('unsupported');
  if (typeof tmuxRun !== 'function') return makeStaticRuntimePermissions('unknown');

  try {
    const pidOut = (await tmuxRun(['display-message', '-p', '#{pid}'], { timeout: 2000 })).trim();
    if (!/^\d+$/.test(pidOut)) return makeStaticRuntimePermissions('not_running');
  } catch {
    return makeStaticRuntimePermissions('not_running');
  }

  const py = pythonBin === false ? null : (pythonBin || resolveSafePython3({ exists }));
  if (py) {
    try {
      const cmd = `${shellQuote(py)} -c ${shellQuote(TMUX_RUNTIME_PROBE_PYTHON)}`;
      const raw = (await tmuxRun(['run-shell', cmd], { timeout: 3500 })).trim();
      const jsonLine = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).pop() || '';
      const parsed = JSON.parse(jsonLine);
      const ax = VALID_BINARY_PROBE_STATES.has(parsed?.accessibility) ? parsed.accessibility : 'unknown';
      const screen = VALID_BINARY_PROBE_STATES.has(parsed?.screen) ? parsed.screen : 'unknown';
      const targets = {};
      if (parsed?.targets && typeof parsed.targets === 'object') {
        for (const [bid, st] of Object.entries(parsed.targets)) {
          if (VALID_AE_TARGET_STATES.has(st)) targets[bid] = st;
        }
      }
      let automation = parsed?.automation;
      if (automation === 'not_running') {
        automation = 'uncheckable';
      } else if (!VALID_AUTOMATION_PROBE_STATES.has(automation)) {
        automation = 'unknown';
      }
      return {
        accessibility: { status: ax },
        screen: { status: screen },
        automation: { status: automation, targets },
      };
    } catch {
      return makeStaticRuntimePermissions('unknown');
    }
  }

  // Fallback when no non-shim Python 3 binary exists: JXA still supports AXIsProcessTrusted silently.
  let axStatus = 'unknown';
  try {
    const jxaCmd = "/usr/bin/osascript -l JavaScript -e 'ObjC.import(\"ApplicationServices\"); String($.AXIsProcessTrusted())'";
    const out = (await tmuxRun(['run-shell', jxaCmd], { timeout: 2500 })).trim().toLowerCase();
    if (out === 'true') axStatus = 'granted';
    else if (out === 'false') axStatus = 'denied';
  } catch {
    axStatus = 'unknown';
  }

  return {
    accessibility: { status: axStatus },
    screen: { status: 'unknown' },
    automation: { status: 'unknown', targets: {} },
  };
}

const AUTOMATION_TARGET_LABELS = Object.freeze({
  'com.apple.finder': '访达（Finder）',
  'com.apple.systemevents': 'System Events',
});

function formatTargetNames(targets = {}, matchStates = []) {
  const allowed = new Set(matchStates);
  const names = Object.entries(targets)
    .filter(([, st]) => allowed.has(st))
    .map(([bid]) => AUTOMATION_TARGET_LABELS[bid] || bid);
  return names.join('、');
}

/**
 * Build structured permission status entries for all 6 macOS permission categories.
 */
export function buildMacosPermissionsMatrix({
  platform = process.platform,
  panelFda = 'unknown',
  tmuxFda = 'unknown',
  runtimePermissions = null,
} = {}) {
  if (platform !== 'darwin') {
    const unsupported = { status: 'unsupported', probed: false, source: 'system', detail: '' };
    return {
      'full-disk-access': { ...unsupported },
      'files-and-folders': { ...unsupported },
      'local-network': { ...unsupported },
      automation: { ...unsupported, targets: {} },
      accessibility: { ...unsupported },
      screen: { ...unsupported },
    };
  }

  let fdaEntry;
  if (tmuxFda === 'granted') {
    fdaEntry = {
      status: 'granted',
      probed: true,
      source: 'tmux',
      detail: panelFda === 'granted'
        ? 'Anymux 终端与面板服务均已获得完全磁盘访问权限'
        : '当前 tmux 与终端内 Agent 已获得完全磁盘访问权限（面板 Node 进程独立运行，不影响终端内 Agent 使用）',
    };
  } else if (tmuxFda === 'denied') {
    fdaEntry = panelFda === 'granted'
      ? {
          status: 'partial',
          probed: true,
          source: 'tmux',
          detail: '面板进程已授权，但当前 tmux 服务端尚未生效（授权后请保存快照并重启一次 tmux）',
        }
      : {
          status: 'denied',
          probed: true,
          source: 'tmux',
          detail: '当前 tmux 服务端尚未获得完全磁盘访问权限',
        };
  } else if (tmuxFda === 'not_running') {
    if (panelFda === 'granted') {
      fdaEntry = {
        status: 'partial',
        probed: true,
        source: 'panel',
        detail: '面板进程已授权；tmux 当前未运行，启动后将复用 Anymux 签名身份',
      };
    } else if (panelFda === 'denied') {
      fdaEntry = {
        status: 'denied',
        probed: true,
        source: 'panel',
        detail: 'tmux 当前未运行，且面板进程未获得完全磁盘访问权限',
      };
    } else {
      fdaEntry = {
        status: 'not_running',
        probed: false,
        source: 'tmux',
        detail: 'tmux 当前未运行，暂无法从终端上下文确认权限',
      };
    }
  } else if (panelFda === 'granted' || panelFda === 'denied') {
    fdaEntry = {
      status: panelFda,
      probed: true,
      source: 'panel',
      detail: panelFda === 'granted'
        ? '面板进程已获得完全磁盘访问权限'
        : '面板进程尚未获得完全磁盘访问权限',
    };
  } else {
    fdaEntry = {
      status: 'unknown',
      probed: false,
      source: 'tmux',
      detail: '无法读取受保护系统文件以确认完全磁盘访问状态',
    };
  }

  const filesEntry = fdaEntry.status === 'granted'
    ? {
        status: 'covered',
        probed: true,
        source: 'derived',
        detail: '已由「完全磁盘访问权限」自动覆盖桌面、文稿与下载目录，无需逐项授权',
      }
    : {
        status: 'uncheckable',
        probed: false,
        source: 'system',
        detail: '未开启完全磁盘访问；macOS 不提供静默查询单个目录授权的接口（直接探测会触发弹窗），请在系统设置中查看或开启上方完全磁盘访问',
      };

  const localNetworkEntry = {
    status: 'uncheckable',
    probed: false,
    source: 'system',
    detail: 'macOS 未提供静默检测本地网络授权状态的系统接口，请点击右侧按钮在系统设置中确认',
  };

  const autoRaw = runtimePermissions?.automation || {};
  const autoTargets = autoRaw.targets && typeof autoRaw.targets === 'object' ? { ...autoRaw.targets } : {};
  let automationEntry;
  if (autoRaw.status === 'granted') {
    const names = formatTargetNames(autoTargets, ['granted']) || '目标应用';
    automationEntry = {
      status: 'granted',
      probed: true,
      source: 'tmux',
      detail: `已获准自动化控制：${names}`,
      targets: autoTargets,
    };
  } else if (autoRaw.status === 'denied') {
    const names = formatTargetNames(autoTargets, ['denied']) || '目标应用';
    automationEntry = {
      status: 'rejected',
      probed: true,
      source: 'tmux',
      detail: `在系统设置中已被拒绝控制：${names}`,
      targets: autoTargets,
    };
  } else if (autoRaw.status === 'not_determined') {
    const names = formatTargetNames(autoTargets, ['not_determined']) || '访达（Finder）';
    automationEntry = {
      status: 'not_determined',
      probed: true,
      source: 'tmux',
      detail: `尚未授权（已静默检测：${names}）；首次调用或到系统设置放行后生效`,
      targets: autoTargets,
    };
  } else if (autoRaw.status === 'not_running') {
    automationEntry = {
      status: 'not_running',
      probed: false,
      source: 'tmux',
      detail: 'tmux 未运行，暂无法从终端上下文检测自动化权限',
      targets: autoTargets,
    };
  } else if (autoRaw.status === 'uncheckable') {
    automationEntry = {
      status: 'uncheckable',
      probed: false,
      source: 'system',
      detail: '目标应用未运行，请在系统设置中按目标应用查看授权状态',
      targets: autoTargets,
    };
  } else {
    automationEntry = {
      status: 'unknown',
      probed: false,
      source: 'tmux',
      detail: '当前环境无法静默探测自动化权限，请在系统设置中查看',
      targets: autoTargets,
    };
  }

  const axRaw = runtimePermissions?.accessibility?.status || 'unknown';
  let accessibilityEntry;
  if (axRaw === 'granted') {
    accessibilityEntry = {
      status: 'granted',
      probed: true,
      source: 'tmux',
      detail: '当前 tmux 与终端内工具已获得辅助功能授权',
    };
  } else if (axRaw === 'denied') {
    accessibilityEntry = {
      status: 'denied',
      probed: true,
      source: 'tmux',
      detail: '当前 tmux 尚未获得辅助功能授权',
    };
  } else if (axRaw === 'not_running') {
    accessibilityEntry = {
      status: 'not_running',
      probed: false,
      source: 'tmux',
      detail: 'tmux 未运行，暂无法从终端上下文检测辅助功能权限',
    };
  } else {
    accessibilityEntry = {
      status: 'unknown',
      probed: false,
      source: 'tmux',
      detail: '当前环境无法静默探测辅助功能状态，请在系统设置中查看',
    };
  }

  const screenRaw = runtimePermissions?.screen?.status || 'unknown';
  let screenEntry;
  if (screenRaw === 'granted') {
    screenEntry = {
      status: 'granted',
      probed: true,
      source: 'tmux',
      detail: '当前 tmux 与终端内工具已获得屏幕录制授权',
    };
  } else if (screenRaw === 'denied') {
    screenEntry = {
      status: 'denied',
      probed: true,
      source: 'tmux',
      detail: '当前 tmux 尚未获得屏幕录制授权',
    };
  } else if (screenRaw === 'not_running') {
    screenEntry = {
      status: 'not_running',
      probed: false,
      source: 'tmux',
      detail: 'tmux 未运行，暂无法从终端上下文检测屏幕录制权限',
    };
  } else {
    screenEntry = {
      status: 'unknown',
      probed: false,
      source: 'tmux',
      detail: '当前环境无法静默探测屏幕录制状态，请在系统设置中查看',
    };
  }

  return {
    'full-disk-access': fdaEntry,
    'files-and-folders': filesEntry,
    'local-network': localNetworkEntry,
    automation: automationEntry,
    accessibility: accessibilityEntry,
    screen: screenEntry,
  };
}

const VALID_LAUNCHD_MANAGERS = /^(Aqua|Background|LoginWindow|StandardIO|System)$/;

/**
 * Inspect whether the running tmux server sits in an active macOS GUI (`Aqua`)
 * Mach bootstrap namespace, vs an expired/detached GUI session.
 */
export async function probeTmuxGuiSession({
  platform = process.platform,
  tmuxRun = null,
  execFile = execFileAsync,
} = {}) {
  if (platform !== 'darwin') {
    return { supported: false, state: 'unsupported', panelManager: null, tmuxManager: null, detail: null };
  }

  let panelManager = null;
  try {
    const { stdout } = await execFile('/bin/launchctl', ['managername'], { timeout: 2000 });
    const trimmed = String(stdout || '').trim();
    if (VALID_LAUNCHD_MANAGERS.test(trimmed)) panelManager = trimmed;
  } catch {
    panelManager = null;
  }

  if (typeof tmuxRun !== 'function') {
    return { supported: true, state: 'unknown', panelManager, tmuxManager: null, detail: null };
  }

  try {
    const pidOut = (await tmuxRun(['display-message', '-p', '#{pid}'], { timeout: 2000 })).trim();
    if (!/^\d+$/.test(pidOut)) {
      return { supported: true, state: 'not_running', panelManager, tmuxManager: null, detail: null };
    }
  } catch {
    return { supported: true, state: 'not_running', panelManager, tmuxManager: null, detail: null };
  }

  let rawDetail = '';
  try {
    rawDetail = String(await tmuxRun(['run-shell', '/bin/launchctl managername 2>&1 || true'], { timeout: 2500 }) || '').trim();
  } catch (err) {
    rawDetail = String(err?.stderr || err?.message || '').trim();
  }

  const tmuxManager = VALID_LAUNCHD_MANAGERS.test(rawDetail) ? rawDetail : null;
  let state = 'non_gui';
  if (tmuxManager === 'Aqua') {
    state = 'ok';
  } else if (panelManager === 'Aqua' || /Could not get manager name/i.test(rawDetail)) {
    state = 'detached';
  }

  return {
    supported: true,
    state,
    panelManager,
    tmuxManager,
    detail: rawDetail || null,
  };
}

/** Parse `codesign -dvv` and `codesign -d -r -` outputs into structured metadata. */
export function parseCodesignOutput(dvvText = '', reqText = '') {
  const text = String(dvvText || '');
  const identifier = /^Identifier=(.+)$/m.exec(text)?.[1]?.trim() || null;
  const signature = /^Signature=(.+)$/m.exec(text)?.[1]?.trim() || null;
  const teamLine = /^TeamIdentifier=(.+)$/m.exec(text)?.[1]?.trim() || null;
  const teamIdentifier = teamLine && teamLine !== 'not set' ? teamLine : null;
  const authorities = [...text.matchAll(/^Authority=(.+)$/gm)].map((m) => m[1].trim());
  const adhoc = signature === 'adhoc' || authorities.length === 0;
  const designatedRequirement = /^designated\s*=>\s*(.+)$/m.exec(String(reqText || ''))?.[1]?.trim() || null;
  return {
    identifier,
    adhoc,
    authority: authorities[0] || null,
    teamIdentifier,
    designatedRequirement,
  };
}

/** Inspect a Mach-O binary or .app bundle's code signature and helper-bundle status. */
export async function inspectBinarySignature(
  targetPath,
  {
    execFile = execFileAsync,
    resolveRealpath = realpath,
    exists = existsSync,
  } = {},
) {
  if (!targetPath || !exists(targetPath)) {
    return { path: targetPath || null, realPath: null, exists: false, isHelperBundle: false };
  }
  const realPath = await resolveRealpath(targetPath).catch(() => resolve(targetPath));
  const isHelperBundle = /\.app\/Contents\/MacOS\/[^/]+$/.test(realPath) || /\.app$/.test(realPath);

  let dvvText = '';
  try {
    const { stdout, stderr } = await execFile('/usr/bin/codesign', ['-dvv', targetPath], { timeout: 3000 });
    dvvText = `${stdout || ''}\n${stderr || ''}`;
  } catch (err) {
    dvvText = `${err?.stdout || ''}\n${err?.stderr || ''}`;
  }

  let reqText = '';
  try {
    const { stdout, stderr } = await execFile('/usr/bin/codesign', ['-d', '-r', '-', targetPath], { timeout: 3000 });
    reqText = `${stdout || ''}\n${stderr || ''}`;
  } catch (err) {
    reqText = `${err?.stdout || ''}\n${err?.stderr || ''}`;
  }

  return {
    path: targetPath,
    realPath,
    exists: true,
    isHelperBundle,
    ...parseCodesignOutput(dvvText, reqText),
  };
}

function defaultAppCandidates(projectDir = REPO_ROOT, homeDir = homedir()) {
  const list = [];
  if (process.env.ANYMUX_APP_PATH) list.push(process.env.ANYMUX_APP_PATH);
  list.push(
    '/Applications/Anymux.app',
    join(homeDir, 'Applications', 'Anymux.app'),
    join(projectDir, 'dist', 'macos', 'Anymux.app'),
  );
  return list;
}

export function resolveInstalledAppPath({
  appCandidates = defaultAppCandidates(),
  exists = existsSync,
} = {}) {
  for (const candidate of appCandidates) {
    if (candidate && exists(candidate)) return candidate;
  }
  return null;
}

export async function resolveInstalledAppPathAsync({
  appCandidates = defaultAppCandidates(),
  execFile = execFileAsync,
  exists = existsSync,
} = {}) {
  const direct = resolveInstalledAppPath({ appCandidates, exists });
  if (direct) return direct;
  try {
    const { stdout } = await execFile('/bin/ps', ['-axo', 'comm='], { timeout: 2000 });
    for (const rawLine of String(stdout || '').split(/\r?\n/)) {
      const line = rawLine.trim();
      const match = /^(.+\/Anymux\.app)\/Contents\/MacOS\/Anymux$/.exec(line);
      if (match && exists(match[1])) return match[1];
    }
  } catch {
    // Best-effort lookup for development builds launched outside /Applications.
  }
  return null;
}

export function resolveInstalledTmuxPath({
  tmuxBin = null,
  runtimePath = null,
  homeDir = homedir(),
  exists = existsSync,
} = {}) {
  const candidates = [];
  if (tmuxBin && tmuxBin !== 'tmux') candidates.push(tmuxBin);
  if (runtimePath) {
    candidates.push(join(runtimePath, 'Helpers', 'AnymuxTerminalHelper.app', 'Contents', 'MacOS', 'AnymuxTerminalHelper'));
    candidates.push(join(runtimePath, 'Helpers', 'Anymux Tmux.app', 'Contents', 'MacOS', 'Anymux Tmux'));
    candidates.push(join(runtimePath, 'bin', 'tmux'));
  }
  const dataDir = appDir('data', { home: homeDir, exists });
  candidates.push(join(dataDir, 'Helpers', 'AnymuxTerminalHelper.app', 'Contents', 'MacOS', 'AnymuxTerminalHelper'));
  candidates.push(join(dataDir, 'Helpers', 'Anymux Tmux.app', 'Contents', 'MacOS', 'Anymux Tmux'));
  candidates.push(join(dataDir, 'bin', 'tmux'));
  for (const candidate of candidates) {
    if (candidate && exists(candidate)) return candidate;
  }
  return tmuxBin || null;
}

function isUnifiedSignature(sig, appSig) {
  if (!sig?.exists || !sig.isHelperBundle) return false;
  if (sig.identifier !== APP_BUNDLE_ID || sig.adhoc) return false;
  if (appSig?.exists && appSig.designatedRequirement && sig.designatedRequirement) {
    return sig.designatedRequirement === appSig.designatedRequirement;
  }
  return true;
}

/**
 * Inspect whether the live tmux server shares Anymux.app's TCC attribution identity,
 * or whether a restart / rebuild is needed.
 */
export async function inspectLiveTmuxAttribution({
  platform = process.platform,
  tmuxBin = null,
  runtimePath = null,
  homeDir = homedir(),
  tmuxRun = null,
  projectDir = REPO_ROOT,
  appCandidates = defaultAppCandidates(projectDir, homeDir),
  execFile = execFileAsync,
  resolveRealpath = realpath,
  statFile = stat,
  exists = existsSync,
} = {}) {
  if (platform !== 'darwin') {
    return { supported: false, state: 'unsupported', livePid: null, live: null, installed: null, app: null };
  }

  const appPath = await resolveInstalledAppPathAsync({ appCandidates, execFile, exists });
  const installedPath = resolveInstalledTmuxPath({ tmuxBin, runtimePath, homeDir, exists });

  const [appSig, installedSig] = await Promise.all([
    appPath ? inspectBinarySignature(appPath, { execFile, resolveRealpath, exists }) : Promise.resolve(null),
    installedPath ? inspectBinarySignature(installedPath, { execFile, resolveRealpath, exists }) : Promise.resolve(null),
  ]);

  let livePid = null;
  let liveStartSec = null;
  let livePath = null;
  if (typeof tmuxRun === 'function') {
    try {
      const metaText = (await tmuxRun(['display-message', '-p', '#{pid}:#{start_time}'], { timeout: 2000 })).trim();
      const parts = /^(\d+)(?::(\d+))?$/.exec(metaText);
      if (parts) {
        livePid = Number(parts[1]);
        liveStartSec = parts[2] ? Number(parts[2]) : null;
        try {
          const { stdout } = await execFile('/bin/ps', ['-p', String(livePid), '-o', 'comm='], { timeout: 2000 });
          livePath = String(stdout || '').trim() || null;
        } catch {
          livePath = null;
        }
      }
    } catch {
      livePid = null;
    }
  }

  if (!livePid) {
    const installedReady = isUnifiedSignature(installedSig, appSig);
    return {
      supported: true,
      state: 'not_running',
      installedReady,
      livePid: null,
      live: null,
      installed: installedSig,
      app: appSig,
    };
  }

  const liveSig = livePath
    ? await inspectBinarySignature(livePath, { execFile, resolveRealpath, exists })
    : { path: null, realPath: null, exists: false, isHelperBundle: false };

  // A running legacy process may have launched from a path (e.g. ~/.local/share/anymux/bin/tmux)
  // that was later replaced on disk by a symlink to the signed Helper .app. Do not trust the
  // on-disk symlink target when the process itself did not launch directly from a .app bundle
  // or started before the Helper binary was written.
  const liveLaunchedFromBundle = Boolean(livePath && /\.app\/Contents\/MacOS\/[^/]+$/.test(livePath));
  let binaryReplacedSinceStart = false;
  if (liveStartSec && installedSig?.realPath) {
    try {
      const info = await statFile(installedSig.realPath);
      if (Number.isFinite(info?.mtimeMs) && liveStartSec * 1000 < info.mtimeMs) {
        binaryReplacedSinceStart = true;
      }
    } catch {
      // Missing mtime falls back to path check.
    }
  }

  const liveUnified = liveLaunchedFromBundle && !binaryReplacedSinceStart && isUnifiedSignature(liveSig, appSig);
  const installedUnified = isUnifiedSignature(installedSig, appSig);

  let state = 'legacy_adhoc';
  if (liveUnified) {
    state = 'unified';
  } else if (installedUnified) {
    state = 'restart_required';
  }

  return {
    supported: true,
    state,
    installedReady: installedUnified,
    livePid,
    live: liveSig,
    installed: installedSig,
    app: appSig,
  };
}

export const REQUESTABLE_PERMISSION_IDS = Object.freeze([
  'automation',
  'local-network',
  'accessibility',
  'screen',
]);

export const AUTOMATION_TARGETS = Object.freeze({
  finder: Object.freeze({
    bundleId: 'com.apple.finder',
    appName: 'Finder',
    label: '访达（Finder）',
    appleScript: 'tell application "Finder" to count of windows',
  }),
  'system-events': Object.freeze({
    bundleId: 'com.apple.systemevents',
    appName: 'System Events',
    label: 'System Events',
    appleScript: 'tell application "System Events" to count of processes',
  }),
});

/**
 * Trigger a real macOS TCC consent prompt from inside the running tmux server's
 * own process tree (AnymuxTerminalHelper.app) using non-blocking `run-shell -b`.
 */
export async function requestTmuxPermission(
  id,
  {
    platform = process.platform,
    tmuxRun = null,
    target = 'finder',
    nodeBin = process.execPath,
    pythonBin = null,
    exists = existsSync,
  } = {},
) {
  if (platform !== 'darwin') {
    throw new AppError(ErrorCode.UNSUPPORTED, 'macOS permission requests are only available on macOS');
  }
  const permId = String(id || '').trim();
  if (!REQUESTABLE_PERMISSION_IDS.includes(permId)) {
    throw new AppError(ErrorCode.VALIDATION_ERROR, `Unsupported permission request id: ${permId}`);
  }
  if (typeof tmuxRun !== 'function') {
    throw new AppError(ErrorCode.WORKSPACE_UNAVAILABLE, 'tmux 服务端当前未运行，请先打开终端会话后再请求授权');
  }

  try {
    const pidOut = (await tmuxRun(['display-message', '-p', '#{pid}'], { timeout: 2000 })).trim();
    if (!/^\d+$/.test(pidOut)) {
      throw new AppError(ErrorCode.WORKSPACE_UNAVAILABLE, 'tmux 服务端当前未运行，请先打开终端会话后再请求授权');
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(ErrorCode.WORKSPACE_UNAVAILABLE, 'tmux 服务端当前未运行，请先打开终端会话后再请求授权');
  }

  if (permId === 'automation') {
    const targetKey = String(target || 'finder').trim() || 'finder';
    const spec = AUTOMATION_TARGETS[targetKey];
    if (!spec) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `Unsupported automation target: ${targetKey}`);
    }
    const py = pythonBin === false ? null : (pythonBin || resolveSafePython3({ exists }));
    if (py) {
      const pyScript = [
        'import ctypes, subprocess',
        'cs = ctypes.CDLL("/System/Library/Frameworks/CoreServices.framework/CoreServices")',
        'class AEDesc(ctypes.Structure):',
        '    _fields_ = [("descriptorType", ctypes.c_uint32), ("dataHandle", ctypes.c_void_p)]',
        'cs.AECreateDesc.argtypes = [ctypes.c_uint32, ctypes.c_char_p, ctypes.c_long, ctypes.POINTER(AEDesc)]',
        'cs.AECreateDesc.restype = ctypes.c_int16',
        'cs.AEDisposeDesc.argtypes = [ctypes.POINTER(AEDesc)]',
        'cs.AEDisposeDesc.restype = ctypes.c_int16',
        'cs.AEDeterminePermissionToAutomateTarget.argtypes = [ctypes.POINTER(AEDesc), ctypes.c_uint32, ctypes.c_uint32, ctypes.c_bool]',
        'cs.AEDeterminePermissionToAutomateTarget.restype = ctypes.c_int32',
        'desc = AEDesc()',
        `raw = ${JSON.stringify(spec.bundleId)}.encode()`,
        'st = -1',
        'if cs.AECreateDesc(0x62756E64, raw, len(raw), ctypes.byref(desc)) == 0:',
        '    st = cs.AEDeterminePermissionToAutomateTarget(ctypes.byref(desc), 0x2A2A2A2A, 0x2A2A2A2A, True)',
        '    cs.AEDisposeDesc(ctypes.byref(desc))',
        'if st == -600:',
        `    subprocess.run(["/usr/bin/osascript", "-e", ${JSON.stringify(spec.appleScript)}], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)`,
      ].join('\n');
      const cmd = `${shellQuote(py)} -c ${shellQuote(pyScript)} >/dev/null 2>&1`;
      await tmuxRun(['run-shell', '-b', cmd], { timeout: 2500 });
    } else {
      const cmd = `/usr/bin/osascript -e ${shellQuote(spec.appleScript)} >/dev/null 2>&1`;
      await tmuxRun(['run-shell', '-b', cmd], { timeout: 2500 });
    }
    return {
      requested: true,
      id: 'automation',
      target: targetKey,
      targetLabel: spec.label,
      promptTriggered: true,
    };
  }

  if (permId === 'local-network') {
    const inlineJs = 'import("node:dgram").then(({default:d})=>{const s=d.createSocket("udp4");s.on("error",()=>{try{s.close();}catch{}});s.send(Buffer.from([0]),5353,"224.0.0.251",()=>{try{s.close();}catch{}});setTimeout(()=>{try{s.close();}catch{}},1500);}).catch(()=>{})';
    const cmd = `${shellQuote(nodeBin)} -e ${shellQuote(inlineJs)} >/dev/null 2>&1`;
    await tmuxRun(['run-shell', '-b', cmd], { timeout: 2500 });
    return {
      requested: true,
      id: 'local-network',
      promptTriggered: true,
    };
  }

  if (permId === 'accessibility') {
    const jxa = 'ObjC.import("Foundation"); ObjC.import("ApplicationServices"); var d = $.NSDictionary.dictionaryWithObjectForKey($(true), $("AXTrustedCheckOptionPrompt")); $.AXIsProcessTrustedWithOptions(d);';
    const cmd = `/usr/bin/osascript -l JavaScript -e ${shellQuote(jxa)} >/dev/null 2>&1`;
    await tmuxRun(['run-shell', '-b', cmd], { timeout: 2500 });
    return {
      requested: true,
      id: 'accessibility',
      promptTriggered: true,
    };
  }

  const py = pythonBin === false ? null : (pythonBin || resolveSafePython3({ exists }));
  if (!py) {
    return {
      requested: false,
      id: 'screen',
      promptTriggered: false,
      fallbackOpenSettings: true,
    };
  }
  const pyScript = 'import ctypes; cg = ctypes.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics"); cg.CGRequestScreenCaptureAccess.restype = ctypes.c_bool; cg.CGRequestScreenCaptureAccess()';
  const cmd = `${shellQuote(py)} -c ${shellQuote(pyScript)} >/dev/null 2>&1`;
  await tmuxRun(['run-shell', '-b', cmd], { timeout: 2500 });
  return {
    requested: true,
    id: 'screen',
    promptTriggered: true,
  };
}

export async function openPrivacySettings(id, { platform = process.platform, execFile = execFileAsync } = {}) {
  if (platform !== 'darwin') {
    throw new AppError(ErrorCode.UNSUPPORTED, 'macOS privacy settings are only available on macOS');
  }
  const url = PRIVACY_PANE_URLS[id];
  if (!url) {
    throw new AppError(ErrorCode.VALIDATION_ERROR, `Unsupported privacy settings pane: ${id}`);
  }
  await execFile('/usr/bin/open', [url], { timeout: 5000 });
  return { opened: true, id, url };
}

export async function revealInFinder(targetPath, { platform = process.platform, execFile = execFileAsync, exists = existsSync } = {}) {
  if (platform !== 'darwin') {
    throw new AppError(ErrorCode.UNSUPPORTED, 'Finder reveal is only available on macOS');
  }
  if (!targetPath || !exists(targetPath)) {
    throw new AppError(ErrorCode.NOT_FOUND, 'Target application or binary not found on disk');
  }
  await execFile('/usr/bin/open', ['-R', targetPath], { timeout: 5000 });
  return { revealed: true, path: targetPath };
}
