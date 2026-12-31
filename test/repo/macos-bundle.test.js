import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, existsSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  resolveRuntimeInfoPlist,
  verifyBundledCliAndSkills,
  verifyInfoPlistUrlScheme,
} from '../../scripts/verify-macos-runtime.mjs';
import { REPO_ROOT } from '../../lib/paths.js';

describe('macOS distribution build guards', () => {
  it('uses only credential-free public npm HTTPS tarballs in the lockfile', () => {
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
    // The vendored kernel (vendor/README.md) is linked from the repository itself.
    const links = Object.values(lock.packages).filter(value => value.link);
    expect(links.map(value => value.resolved).sort()).toEqual(['vendor/cordis', 'vendor/cosmokit', 'vendor/plugin-timer']);
    const tarballs = Object.values(lock.packages).filter(value => value.resolved && !value.link);
    expect(tarballs.length).toBeGreaterThan(0);
    const unsafeCount = tarballs.filter(value => {
      try {
        const url = new URL(value.resolved);
        return url.origin !== 'https://registry.npmjs.org' || !!(url.username || url.password || url.search || url.hash);
      } catch { return true; }
    }).length;
    // Report a count, never a resolved URL that might contain credentials.
    expect(unsafeCount, 'Lockfile tarballs must use credential-free public npm HTTPS URLs').toBe(0);
  });

  it('rejects an unsupported runtime architecture before writing output or downloading', () => {
    const temp = mkdtempSync(join(tmpdir(), 'tmux-bundle-guard-'));
    try {
      const output = join(temp, 'runtime');
      const result = spawnSync('bash', ['scripts/bundle-macos-runtime.sh', output], {
        encoding: 'utf8', env: { ...process.env, ANYMUX_ARCH: 'riscv64' },
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Unsupported macOS architecture');
      expect(existsSync(output)).toBe(false);
    } finally { rmSync(temp, { recursive: true, force: true }); }
  });

  it.skipIf(process.platform === 'win32')('replaces signed runtime code with a fresh inode while preserving signing arguments and permissions', () => {
    const source = readFileSync('scripts/build-macos-app.sh', 'utf8');
    const helper = source.match(/^sign_runtime_binary\(\) \{[\s\S]*?^\}/m);
    expect(helper, 'The builder must define sign_runtime_binary').not.toBeNull();
    const temp = mkdtempSync(join(tmpdir(), 'tmux-sign-runtime-'));
    try {
      const binary = join(temp, 'helper binary');
      const entitlements = join(temp, 'node entitlements.plist');
      const argv = join(temp, 'signing-arguments');
      writeFileSync(binary, 'unsigned fixture\n', { mode: 0o751 });
      writeFileSync(entitlements, '<plist/>');
      const originalInode = statSync(binary).ino;
      const result = spawnSync('bash', ['-c', `set -euo pipefail
SIGN_FLAGS=(--force --sign 'Test Signing Identity' --timestamp --options runtime)
codesign() {
  printf '%s\\n' "$@" > "$ANYMUX_TEST_SIGN_ARGS"
  printf 'signed fixture\\n' > "\${!#}"
}
${helper[0]}
sign_runtime_binary "$1" --entitlements "$2"
`, 'runtime-signing-test', binary, entitlements], {
        encoding: 'utf8', env: { ...process.env, ANYMUX_TEST_SIGN_ARGS: argv }, timeout: 5000,
      });
      expect(result.status, result.stderr).toBe(0);
      expect(readFileSync(binary, 'utf8')).toBe('signed fixture\n');
      expect(statSync(binary).ino).not.toBe(originalInode);
      expect(statSync(binary).mode & 0o777).toBe(0o751);
      expect(readFileSync(argv, 'utf8').trimEnd().split('\n')).toEqual([
        '--force', '--sign', 'Test Signing Identity', '--timestamp', '--options', 'runtime', '--entitlements', entitlements, binary,
      ]);
    } finally { rmSync(temp, { recursive: true, force: true }); }
  });

  it.skipIf(process.platform === 'win32')('refreshes inode and uses local timestamp flags when bundle-macos-runtime signs tmux', () => {
    const source = readFileSync('scripts/bundle-macos-runtime.sh', 'utf8');
    const helper = source.match(/^sign_runtime_binary\(\) \{[\s\S]*?^\}/m);
    expect(helper, 'bundle-macos-runtime.sh must define sign_runtime_binary').not.toBeNull();
    expect(source).toContain('sign_runtime_binary "$RUNTIME/bin/tmux" --identifier com.anymux.app');

    const temp = mkdtempSync(join(tmpdir(), 'tmux-bundle-sign-'));
    try {
      const binary = join(temp, 'tmux binary');
      const argv = join(temp, 'signing-arguments');
      const runSign = (identity) => {
        writeFileSync(binary, 'unsigned tmux fixture\n', { mode: 0o755 });
        const originalInode = statSync(binary).ino;
        const result = spawnSync('bash', ['-c', `set -euo pipefail
codesign() {
  printf '%s\\n' "$@" > "$ANYMUX_TEST_SIGN_ARGS"
  printf 'signed tmux fixture\\n' > "\${!#}"
}
${helper[0]}
sign_runtime_binary "$1" --identifier com.anymux.app
`, 'bundle-signing-test', binary], {
          encoding: 'utf8',
          env: {
            ...process.env,
            ANYMUX_CODESIGN_IDENTITY: identity,
            ANYMUX_TEST_SIGN_ARGS: argv,
          },
          timeout: 5000,
        });
        expect(result.status, result.stderr).toBe(0);
        expect(readFileSync(binary, 'utf8')).toBe('signed tmux fixture\n');
        expect(statSync(binary).ino).not.toBe(originalInode);
        expect(statSync(binary).mode & 0o777).toBe(0o755);
        return readFileSync(argv, 'utf8').trimEnd().split('\n');
      };

      expect(runSign('Anymux Dev')).toEqual([
        '--force', '--sign', 'Anymux Dev', '--timestamp=none', '--identifier', 'com.anymux.app', binary,
      ]);
      expect(runSign('-')).toEqual([
        '--force', '--sign', '-', '--identifier', 'com.anymux.app', binary,
      ]);
      expect(runSign('Developer ID Application: Example')).toEqual([
        '--force', '--sign', 'Developer ID Application: Example', '--timestamp', '--identifier', 'com.anymux.app', binary,
      ]);
    } finally { rmSync(temp, { recursive: true, force: true }); }
  });

  it.skipIf(process.platform === 'win32')('keeps Hardened Runtime for distribution and notarization while supporting local certificate development builds', () => {
    const source = readFileSync('scripts/build-macos-app.sh', 'utf8');
    const setup = source.match(/^SIGN_FLAGS=\([\s\S]*?(?=^cat >)/m);
    expect(setup, 'The builder must define signing flags before entitlement setup').not.toBeNull();
    const cases = [
      { identity: '-', profile: '', distribution: '0', hardened: false },
      { identity: 'Local Development Certificate', profile: '', distribution: '0', hardened: false },
      { identity: 'Developer ID Application: Example', profile: '', distribution: '0', hardened: true },
      { identity: 'Signing Identity', profile: 'notary-profile', distribution: '0', hardened: true },
      { identity: 'Signing Identity', profile: '', distribution: '1', hardened: true },
    ];
    for (const { identity, profile, distribution, hardened } of cases) {
      const result = spawnSync('bash', ['-c', `set -euo pipefail
IDENTITY="$1"
NOTARY_PROFILE="$2"
DISTRIBUTION="$3"
${setup[0]}
printf '%s\\n' "\${SIGN_FLAGS[@]}"
`, 'signing-mode-test', identity, profile, distribution], { encoding: 'utf8', timeout: 5000 });
      expect(result.status, result.stderr).toBe(0);
      const flags = result.stdout.trimEnd().split('\n');
      expect(flags.slice(0, 3)).toEqual(['--force', '--sign', identity]);
      expect(flags.includes('--timestamp')).toBe(hardened);
      expect(flags.includes('--timestamp=none')).toBe(identity !== '-' && !hardened);
      expect(flags.includes('--options')).toBe(hardened);
      expect(flags.includes('runtime')).toBe(hardened);
    }
  });

  it.skipIf(process.platform !== 'darwin')('refuses an unsigned public-distribution artifact before building', () => {
    const temp = mkdtempSync(join(tmpdir(), 'tmux-public-build-guard-'));
    try {
      const result = spawnSync('bash', ['scripts/build-macos-app.sh'], {
        encoding: 'utf8', env: { ...process.env, ANYMUX_DIST_DIR: join(temp, 'output'),
          ANYMUX_DISTRIBUTION: '1', ANYMUX_CODESIGN_IDENTITY: '-', ANYMUX_NOTARY_PROFILE: '', ANYMUX_ARCH: process.arch },
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Public distribution requires');
      expect(existsSync(join(temp, 'output'))).toBe(false);
    } finally { rmSync(temp, { recursive: true, force: true }); }
  });

  it.skipIf(process.platform !== 'darwin')('rejects invalid install targets and missing source bundles without modifying target', () => {
    const temp = mkdtempSync(join(tmpdir(), 'tmux-install-guard-'));
    try {
      const missing = spawnSync('bash', [
        'scripts/install-macos-app.sh',
        '--source', join(temp, 'Missing.app'),
        '--target', join(temp, 'Apps/Anymux.app'),
      ], { encoding: 'utf8', timeout: 5000 });
      expect(missing.status).toBe(1);
      expect(missing.stderr).toContain('Built Anymux.app not found');
      expect(existsSync(join(temp, 'Apps/Anymux.app'))).toBe(false);

      const badTarget = spawnSync('bash', [
        'scripts/install-macos-app.sh',
        '--source', join(temp, 'Missing.app'),
        '--target', join(temp, 'Apps/Anymux'),
      ], { encoding: 'utf8', timeout: 5000 });
      expect(badTarget.status).toBe(1);
      expect(badTarget.stderr).toContain('Invalid target .app path');
    } finally { rmSync(temp, { recursive: true, force: true }); }
  });

  it.skipIf(process.platform !== 'darwin')('atomically installs and replaces signed .app bundles and refuses unsigned sources', () => {
    const temp = mkdtempSync(join(tmpdir(), 'tmux-install-app-'));
    const makeFixtureApp = (name, versionText, { sign = true } = {}) => {
      const app = join(temp, name);
      mkdirSync(join(app, 'Contents/MacOS'), { recursive: true });
      mkdirSync(join(app, 'Contents/Resources'), { recursive: true });
      writeFileSync(join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.anymux.test</string>
<key>CFBundleExecutable</key><string>Anymux</string>
<key>CFBundleShortVersionString</key><string>${versionText}</string>
</dict></plist>\n`);
      writeFileSync(join(app, 'Contents/MacOS/Anymux'), `#!/bin/sh\necho "${versionText}"\n`, { mode: 0o755 });
      writeFileSync(join(app, 'Contents/Resources/version.txt'), versionText);
      if (sign) {
        const signed = spawnSync('codesign', ['--force', '--deep', '--sign', '-', app], { encoding: 'utf8', timeout: 5000 });
        expect(signed.status, signed.stderr).toBe(0);
      }
      return app;
    };

    try {
      const appsDir = join(temp, 'Applications');
      const targetApp = join(appsDir, 'Anymux.app');
      const v1 = makeFixtureApp('v1.app', '1.0.0');
      const v2 = makeFixtureApp('v2.app', '2.0.0');
      const bad = makeFixtureApp('bad.app', '9.9.9', { sign: false });

      const first = spawnSync('bash', ['scripts/install-macos-app.sh', '--source', v1, '--target', targetApp], {
        encoding: 'utf8', timeout: 10000,
      });
      expect(first.status, first.stderr).toBe(0);
      expect(first.stdout).toContain(`Installed: ${targetApp}`);
      expect(readFileSync(join(targetApp, 'Contents/Resources/version.txt'), 'utf8')).toBe('1.0.0');

      const upgrade = spawnSync('bash', ['scripts/install-macos-app.sh', '--source', v2, '--target', targetApp], {
        encoding: 'utf8', timeout: 10000,
      });
      expect(upgrade.status, upgrade.stderr).toBe(0);
      expect(readFileSync(join(targetApp, 'Contents/Resources/version.txt'), 'utf8')).toBe('2.0.0');
      const verified = spawnSync('codesign', ['--verify', '--deep', '--strict', targetApp], { encoding: 'utf8', timeout: 5000 });
      expect(verified.status, verified.stderr).toBe(0);
      expect(readdirSync(appsDir).filter(name => name.startsWith('.Anymux.install.'))).toEqual([]);

      const rejected = spawnSync('bash', ['scripts/install-macos-app.sh', '--source', bad, '--target', targetApp], {
        encoding: 'utf8', timeout: 10000,
      });
      expect(rejected.status).not.toBe(0);
      expect(readFileSync(join(targetApp, 'Contents/Resources/version.txt'), 'utf8')).toBe('2.0.0');
      expect(readdirSync(appsDir).filter(name => name.startsWith('.Anymux.install.'))).toEqual([]);
    } finally { rmSync(temp, { recursive: true, force: true }); }
  });

  it.skipIf(process.platform !== 'darwin')('passes macOS SDK version via -platform_version and rejects SDK-downgraded binaries', () => {
    const source = readFileSync('scripts/build-macos-app.sh', 'utf8');
    expect(source).toContain('-Xlinker -platform_version');
    expect(source).toContain('-Xlinker "$MINIMUM_MACOS"');
    expect(source).toContain('-Xlinker "$SDK_VERSION"');

    const helper = source.match(/^verify_macos_build_version\(\) \{[\s\S]*?^\}/m);
    expect(helper, 'The builder must define verify_macos_build_version').not.toBeNull();
    const temp = mkdtempSync(join(tmpdir(), 'tmux-sdk-guard-'));
    try {
      const fakeVtool = join(temp, 'vtool');
      writeFileSync(fakeVtool, `#!/usr/bin/env bash
printf '%s\\n' "$FAKE_VTOOL_OUTPUT"
`, { mode: 0o755 });

      const ok = spawnSync('bash', ['-c', `set -euo pipefail
${helper[0]}
verify_macos_build_version /tmp/Anymux 13.5 27.2
`], {
        encoding: 'utf8',
        env: {
          ...process.env,
          VTOOL_BIN: fakeVtool,
          FAKE_VTOOL_OUTPUT: '/tmp/Anymux:\nLoad command 11\n      cmd LC_BUILD_VERSION\n platform MACOS\n    minos 13.5\n      sdk 27.2',
        },
        timeout: 5000,
      });
      expect(ok.status, ok.stderr).toBe(0);

      const downgraded = spawnSync('bash', ['-c', `set -euo pipefail
${helper[0]}
verify_macos_build_version /tmp/Anymux 13.5 27.2
`], {
        encoding: 'utf8',
        env: {
          ...process.env,
          VTOOL_BIN: fakeVtool,
          FAKE_VTOOL_OUTPUT: '/tmp/Anymux:\nLoad command 11\n      cmd LC_BUILD_VERSION\n platform MACOS\n    minos 13.5\n      sdk 13.5',
        },
        timeout: 5000,
      });
      expect(downgraded.status).not.toBe(0);
      expect(downgraded.stderr).toContain('Unexpected macOS SDK version');
    } finally { rmSync(temp, { recursive: true, force: true }); }
  });

  it.skipIf(process.platform !== 'darwin')('verifies bundled CLI anymux://pane URI parsing, skills get anymux content, and Info.plist URL Scheme contract', () => {
    const temp = mkdtempSync(join(tmpdir(), 'anymux-runtime-verify-'));
    try {
      const appDir = join(temp, 'Anymux.app');
      const contentsDir = join(appDir, 'Contents');
      const runtimeDir = join(contentsDir, 'Resources', 'runtime');
      const appRoot = join(runtimeDir, 'app');
      mkdirSync(join(runtimeDir, 'bin'), { recursive: true });
      mkdirSync(appRoot, { recursive: true });
      cpSync(join(REPO_ROOT, 'macos', 'Anymux', 'Resources', 'Info.plist'), join(contentsDir, 'Info.plist'));
      cpSync(join(REPO_ROOT, 'package.json'), join(appRoot, 'package.json'));
      for (const rel of ['bin', 'lib', 'skills']) {
        cpSync(join(REPO_ROOT, rel), join(appRoot, rel), { recursive: true });
      }
      symlinkSync(join(REPO_ROOT, 'node_modules'), join(appRoot, 'node_modules'), 'dir');

      const plistInfo = resolveRuntimeInfoPlist(runtimeDir);
      expect(plistInfo).toEqual({ path: join(contentsDir, 'Info.plist'), required: true });
      const parsedPlist = verifyInfoPlistUrlScheme(plistInfo.path);
      expect(parsedPlist.CFBundleIdentifier).toBe('com.anymux.app');

      // Missing 'anymux' URL scheme in Info.plist fails verification
      const badPlist = join(temp, 'BadInfo.plist');
      writeFileSync(badPlist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.anymux.app</string>
<key>CFBundleURLTypes</key><array/>
</dict></plist>\n`);
      expect(() => verifyInfoPlistUrlScheme(badPlist)).toThrow(/anymux/);

      // Bundled CLI parsing + skills get anymux + agent-context checks succeed
      expect(() => verifyBundledCliAndSkills(runtimeDir, { nodeBin: process.execPath })).not.toThrow();

      // Missing anymux://pane/ guidance in bundled SKILL.md fails verification
      writeFileSync(join(appRoot, 'skills', 'anymux', 'SKILL.md'), '# Anymux\nNo URI guidance\n');
      expect(() => verifyBundledCliAndSkills(runtimeDir, { nodeBin: process.execPath })).toThrow(/anymux:\/\/pane\//);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});
