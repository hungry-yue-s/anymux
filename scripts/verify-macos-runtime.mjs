#!/usr/bin/env node
// Only component version checks and a short PTY child process, never a server.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

export function resolveRuntimeInfoPlist(root, { env = process.env, scriptDir = import.meta.dirname } = {}) {
  const resolvedRoot = path.resolve(root);
  const parent = path.dirname(resolvedRoot);
  const grandParent = path.dirname(parent);
  if (path.basename(parent) === 'Resources' && path.basename(grandParent) === 'Contents') {
    return { path: path.join(grandParent, 'Info.plist'), required: true };
  }
  if (env.ANYMUX_APP_INFO_PLIST) {
    return { path: path.resolve(env.ANYMUX_APP_INFO_PLIST), required: true };
  }
  const repoPlist = path.resolve(scriptDir, '../macos/Anymux/Resources/Info.plist');
  return { path: repoPlist, required: fs.existsSync(repoPlist) };
}

export function verifyInfoPlistUrlScheme(plistPath, { execFileSyncFn = execFileSync } = {}) {
  assert(fs.existsSync(plistPath), `Missing Info.plist for URL scheme check: ${plistPath}`);
  const raw = execFileSyncFn('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plistPath], {
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
  const plist = JSON.parse(raw);
  assert(
    typeof plist.CFBundleIdentifier === 'string' && plist.CFBundleIdentifier.trim().length > 0,
    `Info.plist missing CFBundleIdentifier: ${plistPath}`,
  );
  const urlTypes = Array.isArray(plist.CFBundleURLTypes) ? plist.CFBundleURLTypes : [];
  const anymuxEntry = urlTypes.find(
    (entry) => Array.isArray(entry?.CFBundleURLSchemes)
      && entry.CFBundleURLSchemes.some((scheme) => String(scheme || '').trim().toLowerCase() === 'anymux'),
  );
  assert(anymuxEntry, `Info.plist CFBundleURLTypes must register the 'anymux' URL scheme: ${plistPath}`);
  assert(
    typeof anymuxEntry.CFBundleURLName === 'string' && anymuxEntry.CFBundleURLName.trim().length > 0,
    `Info.plist CFBundleURLTypes entry for 'anymux' must declare CFBundleURLName: ${plistPath}`,
  );
  return plist;
}

export function verifyBundledCliAndSkills(
  root,
  {
    nodeBin = path.join(root, 'bin/node'),
    execFileSyncFn = execFileSync,
    spawnSyncFn = spawnSync,
  } = {},
) {
  const cliEnv = { ...process.env, ANYMUX_CONFIG_DIR: path.join(root, '.missing-config') };
  const cliEntry = path.join(root, 'app/bin/anymux.mjs');
  const paneUriModuleUrl = pathToFileURL(path.join(root, 'app/lib/cli/pane-uri.js')).href;

  const skillStub = fs.readFileSync(path.join(root, 'app/skills/anymux/SKILL.md'), 'utf8');
  assert(skillStub.includes('anymux://pane/'), 'Bundled skills/anymux/SKILL.md missing anymux://pane/ guidance');
  for (const subcmd of ['capture', 'open', 'pane wait', 'mail send']) {
    assert(skillStub.includes(subcmd), `Bundled skills/anymux/SKILL.md missing subcommand: ${subcmd}`);
  }

  const anymuxGuideOut = execFileSyncFn(
    nodeBin,
    [cliEntry, 'skills', 'get', 'anymux'],
    { encoding: 'utf8', env: cliEnv },
  );
  assert(anymuxGuideOut.includes('AnyMux Guide'), 'Bundled CLI failed to read anymux skill guide');
  assert(anymuxGuideOut.includes('anymux://pane/'), 'Bundled skills get anymux missing anymux://pane/ documentation');
  for (const subcmd of ['capture', 'open', 'pane wait', 'mail send']) {
    assert(anymuxGuideOut.includes(subcmd), `Bundled skills get anymux missing real subcommand: ${subcmd}`);
  }

  const uriParseOut = execFileSyncFn(
    nodeBin,
    [
      '--input-type=module',
      '-e',
      `import assert from 'node:assert/strict';
import { parseAnymuxUri, resolveCommandTargets } from ${JSON.stringify(paneUriModuleUrl)};
const local114 = parseAnymuxUri('anymux://pane/local/114');
assert.deepEqual(local114, { kind: 'pane', serverId: 'local', paneNum: 114, paneId: '%114', uri: 'anymux://pane/local/114' });
const prod42 = parseAnymuxUri('anymux://pane/prod/42');
assert.deepEqual(prod42, { kind: 'pane', serverId: 'prod', paneNum: 42, paneId: '%42', uri: 'anymux://pane/prod/42' });
assert.equal(parseAnymuxUri('anymux://connect?ip=127.0.0.1&port=7681'), null);
const resolved = resolveCommandTargets({ posTarget: 'anymux://pane/local/114', expectedPosKind: 'pane' });
assert.equal(resolved.serverId, 'local');
assert.equal(resolved.paneId, '%114');
console.log(JSON.stringify({ local114, resolved }));`,
    ],
    { encoding: 'utf8', env: cliEnv },
  );
  const parsedUriPayload = JSON.parse(uriParseOut);
  assert.equal(parsedUriPayload.local114?.paneId, '%114');

  const conflictProbe = spawnSyncFn(
    nodeBin,
    [cliEntry, 'capture', 'anymux://pane/local/114', '--server', 'prod', '--json'],
    { encoding: 'utf8', env: cliEnv },
  );
  assert.equal(conflictProbe.status, 2, `Expected CLI URI conflict check to exit 2, got ${conflictProbe.status}: ${conflictProbe.stderr}`);
  const conflictJson = JSON.parse(conflictProbe.stdout);
  assert.equal(conflictJson.ok, false);
  assert.equal(conflictJson.error?.code, 'invalid_argument');
  assert(
    String(conflictJson.error?.message || '').includes('Conflicting server IDs'),
    'Bundled CLI failed to natively parse anymux://pane/local/114 against --server conflict',
  );

  const agentContextOut = execFileSyncFn(
    nodeBin,
    [cliEntry, 'agent-context', '--json'],
    { encoding: 'utf8', env: cliEnv },
  );
  const agentContextJson = JSON.parse(agentContextOut);
  assert.equal(agentContextJson.ok, true, 'Bundled CLI agent-context --json returned ok !== true');
  const commandNames = new Set((agentContextJson.data?.commands || []).map((c) => c.command));
  for (const expectedCmd of ['capture', 'open', 'pane wait', 'mail send']) {
    assert(commandNames.has(expectedCmd), `Bundled CLI agent-context missing command: ${expectedCmd}`);
  }
  assert(agentContextOut.includes('anymux://pane/'), 'Bundled CLI agent-context missing anymux://pane/ examples');

  const viewGuideOut = execFileSyncFn(
    nodeBin,
    [cliEntry, 'skills', 'get', 'anymux-view'],
    { encoding: 'utf8', env: cliEnv },
  );
  assert(viewGuideOut.includes('anymux-view') && viewGuideOut.includes('viz build'), 'Bundled CLI failed to read anymux-view skill guide');
  const diagramsOut = execFileSyncFn(
    nodeBin,
    [cliEntry, 'skills', 'get', 'anymux-view', '--reference', 'diagrams'],
    { encoding: 'utf8', env: cliEnv },
  );
  assert(diagramsOut.includes('architecture') && diagramsOut.includes('viz check'), 'Bundled CLI failed to read anymux-view diagrams reference');
  const explainerOut = execFileSyncFn(
    nodeBin,
    [cliEntry, 'skills', 'get', 'anymux-view', '--reference', 'explainer'],
    { encoding: 'utf8', env: cliEnv },
  );
  assert(explainerOut.includes('anymux-presentation') && explainerOut.includes('PanelPresentation'), 'Bundled CLI failed to read anymux-view explainer reference');
  const legacyHtmlThemeOut = execFileSyncFn(
    nodeBin,
    [cliEntry, 'skills', 'get', 'agent-docs', '--reference', 'html-theme'],
    { encoding: 'utf8', env: cliEnv },
  );
  assert(legacyHtmlThemeOut.includes('anymux-presentation'), 'Bundled CLI failed legacy agent-docs --reference html-theme alias');
  const legacyMarkdownOut = execFileSyncFn(
    nodeBin,
    [cliEntry, 'skills', 'get', 'agent-docs', '--reference', 'markdown-syntax'],
    { encoding: 'utf8', env: cliEnv },
  );
  assert(legacyMarkdownOut.includes('Callout') && legacyMarkdownOut.includes('[!tip]'), 'Bundled CLI failed legacy agent-docs --reference markdown-syntax alias');
  const vizGuideJson = JSON.parse(execFileSyncFn(
    nodeBin,
    [cliEntry, 'viz', 'guide', 'architecture', '--json'],
    { encoding: 'utf8', env: cliEnv },
  ));
  assert.equal(vizGuideJson.ok, true, 'Bundled CLI viz guide architecture --json returned ok !== true');
  assert.equal(vizGuideJson.data?.type, 'architecture', 'Bundled CLI viz guide architecture --json returned unexpected type');
}

export async function verifyRuntime(argv = process.argv.slice(2)) {
  const root = path.resolve(argv[0] || '');
  assert(argv[0], 'Pass a runtime directory');
  const write = argv.includes('--write-manifest');
  const manifestPath = path.join(root, 'manifest.json');
  const previous = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : {};
  const arch = process.env.ANYMUX_ARCH || previous.arch || process.arch;
  const minimumMacOS = process.env.ANYMUX_MINIMUM_MACOS || previous.minimumMacOS || '13.5';
  assert(['arm64', 'x64'].includes(arch), 'Unsupported runtime architecture');
  const machine = arch === 'arm64' ? 'arm64' : 'x86_64';
  const binaryFiles = [];
  const files = [];
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const name = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(name);
      else if (entry.isFile() && name !== manifestPath) {
        files.push(name);
        const fd = fs.openSync(name, 'r');
        const header = Buffer.alloc(4); fs.readSync(fd, header); fs.closeSync(fd);
        if (['cffaedfe', 'feedfacf', 'cafebabe', 'bebafeca'].includes(header.toString('hex'))) binaryFiles.push(name);
      }
    }
  }
  visit(root);
  assert(binaryFiles.length >= 4, 'Node, tmux, PTY addon and spawn helper must be bundled');
  for (const name of binaryFiles) {
    const architectures = execFileSync('/usr/bin/lipo', ['-archs', name], { encoding: 'utf8' }).trim().split(/\s+/);
    assert(architectures.includes(machine), `Wrong architecture: ${name}`);
    const commands = execFileSync('/usr/bin/otool', ['-l', name], { encoding: 'utf8' });
    // LC_VERSION_MIN_MACOSX has "version"; LC_BUILD_VERSION has "minos".
    const deployment = /cmd LC_BUILD_VERSION[\s\S]*?\bminos\s+([\d.]+)/.exec(commands)
      || /cmd LC_VERSION_MIN_MACOSX[\s\S]*?\bversion\s+([\d.]+)/.exec(commands);
    assert(deployment, `Missing macOS deployment metadata: ${name}`);
    const numeric = value => value.split('.').reduce((sum, part, i) => sum + Number(part) * (10000 / 100 ** i), 0);
    assert(numeric(deployment[1]) <= numeric(minimumMacOS), `Requires macOS ${deployment[1]}, above advertised ${minimumMacOS}: ${name}`);
    const dependencies = execFileSync('/usr/bin/otool', ['-L', name], { encoding: 'utf8' }).split('\n').slice(1).map(line => line.trim().split(' (')[0]).filter(Boolean);
    for (const dependency of dependencies) {
      assert(dependency.startsWith('/usr/lib/') || dependency.startsWith('/System/Library/'), `Non-system dynamic dependency: ${name} → ${dependency}`);
    }
  }
  const tmuxImports = execFileSync('/usr/bin/nm', ['-u', path.join(root, 'bin/tmux')], { encoding: 'utf8' });
  assert(!/\b_tiparm(?:_s)?\b/.test(tmuxImports), 'tmux must use tparm for minimum macOS compatibility');
  for (const relative of [
    'bin/node',
    'bin/tmux',
    'app/bin/panel.js',
    'app/bin/anymux.mjs',
    'app/lib/cli/pane-uri.js',
    'app/profiles/panel.yml',
    'app/vendor/cordis/lib/index.js',
    'app/vendor/tmux/tmux.c',
    'app/vendor/tmux-plugins/tmux-resurrect/scripts/save.sh',
    'app/scripts/anymux-line-editor.zsh',
    'app/scripts/anymux-line-editor.fish',
    'app/scripts/remote/install-node.sh',
    'app/plugins/ui/client/index.html',
    'app/plugins/terminal/client/fonts/LICENSE-SymbolsNerdFont.txt',
    'licenses/THIRD-PARTY-NOTICES.md',
    'app/scripts/desktop-runtime.mjs',
    'app/scripts/desktop-certificates.mjs',
    'app/relay/index.template.html',
    'app/catalog/tmux-agent/panel-plugin.json',
    'app/catalog/tmux-agent/skills/tmux-agent/SKILL.md',
    'app/skills/anymux/SKILL.md',
    'app/skills/anymux/guide.md',
    'app/skills/anymux/references/orchestration.md',
    'app/skills/anymux/references/panel-admin.md',
    'app/skills/anymux/references/tmux-mcp.md',
    'app/skills/anymux-view/SKILL.md',
    'app/skills/anymux-view/guide.md',
    'app/skills/anymux-view/instructions.md',
    'app/skills/anymux-view/references/docs.md',
    'app/skills/anymux-view/references/markdown.md',
    'app/skills/anymux-view/references/diagrams.md',
    'app/skills/anymux-view/references/explainer.md',
    'app/skills/anymux-view/assets/example.html',
    'app/lib/viz/index.js',
    'app/plugins/markdown/client/vendor/markdown/beautiful-mermaid.bundle.js',
  ]) {
    assert(fs.existsSync(path.join(root, relative)), `Missing bundled component: ${relative}`);
  }
  assert(!fs.existsSync(path.join(root, 'app/plugins/ui/client/js/relay-config.js')), 'Personal generated relay config must not be distributed');
  const nodeVersion = execFileSync(path.join(root, 'bin/node'), ['--version'], { encoding: 'utf8' }).trim();
  const actualArch = execFileSync(path.join(root, 'bin/node'), ['-p', 'process.arch'], { encoding: 'utf8' }).trim();
  assert.equal(actualArch, arch);
  const tmuxVersion = execFileSync(path.join(root, 'bin/tmux'), ['-V'], { encoding: 'utf8' }).trim();
  execFileSync(path.join(root, 'bin/node'), ['--check', path.join(root, 'app/bin/panel.js')]);

  verifyBundledCliAndSkills(root);
  const plistInfo = resolveRuntimeInfoPlist(root);
  if (plistInfo.required) {
    verifyInfoPlistUrlScheme(plistInfo.path);
  }

  const require = createRequire(path.join(root, 'app/package.json'));
  const pty = require('node-pty');
  await new Promise((resolve, reject) => {
    const terminal = pty.spawn('/usr/bin/printf', ['anymux-pty-ok'], { name: 'xterm-256color', cols: 80, rows: 24, cwd: root, env: { PATH: '/usr/bin:/bin' } });
    let output = '';
    // macOS may validate a newly signed spawn helper on its first execution.
    const timer = setTimeout(() => { terminal.kill(); reject(new Error('Bundled PTY smoke test timed out')); }, 30000);
    terminal.onData(value => { output += value; });
    terminal.onExit(({ exitCode }) => {
      clearTimeout(timer);
      if (exitCode === 0 && output.includes('anymux-pty-ok')) resolve();
      else reject(new Error('Bundled PTY smoke test failed'));
    });
  });
  if (write) {
    const hashes = {};
    const digest = crypto.createHash('sha256');
    for (const name of files.sort()) {
      const relative = path.relative(root, name);
      const hash = crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex');
      hashes[relative] = hash; digest.update(relative + '\0' + hash + '\n');
    }
    const buildId = `desktop-${arch}-${digest.digest('hex').slice(0, 20)}`;
    fs.writeFileSync(manifestPath, JSON.stringify({ schemaVersion: 1, buildId, arch, nodeVersion, tmuxVersion, minimumMacOS,
      nodeSource: process.env.ANYMUX_NODE_SOURCE || previous.nodeSource,
      tmuxSourceCommit: process.env.ANYMUX_TMUX_SOURCE_COMMIT ?? previous.tmuxSourceCommit ?? '',
      machO: binaryFiles.map(name => path.relative(root, name)), files: hashes }, null, 2) + '\n');
  }
  console.log(`Runtime verified: ${arch}; ${nodeVersion}; ${tmuxVersion}; minimum macOS ${minimumMacOS}; PTY passed`);
}

const isDirectRun = Boolean(
  process.argv[1]
  && fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(path.resolve(process.argv[1])),
);
if (isDirectRun) {
  await verifyRuntime();
}
