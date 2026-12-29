import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli } from '../../bin/anymux.mjs';
import { CliError } from '../../lib/cli/errors.js';
import { buildAgentContext, formatCommandHelp } from '../../lib/cli/specs.js';
import { repoPath } from '../../lib/paths.js';

const cleanup = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

async function makeTempDir(prefix = 'anymux-viz-cli-') {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function createRunner({ cwd, env = {}, transport = null, loadViz = null } = {}) {
  const calls = [];
  const pairing = { host: '127.0.0.1', port: 7681, tls: false, token: 'node-secret' };
  const effectiveTransport = transport || (async (req) => {
    calls.push(req);
    return { status: 200, data: { success: true, data: { ok: true }, error: null } };
  });

  return {
    calls,
    async run(argv, extra = {}) {
      let stdout = '';
      let stderr = '';
      const code = await runCli(argv, {
        env,
        cwd,
        pid: 4567,
        platform: 'darwin',
        scriptPath: '/opt/anymux/bin/anymux.mjs',
        readPairingFn: () => pairing,
        transport: effectiveTransport,
        loadViz,
        writeOut: (chunk) => { stdout += chunk; },
        writeErr: (chunk) => { stderr += chunk; },
        ...extra,
      });
      return { code, stdout, stderr };
    },
  };
}

describe('anymux viz CLI specs, subcommands, draft fallback, and dock open integration', () => {
  it('registers all 5 viz commands in agent-context and renders viz help', async () => {
    const schema = buildAgentContext();
    const vizCmds = schema.commands.filter((c) => c.path[0] === 'viz').map((c) => c.command);
    expect(vizCmds).toEqual([
      'viz build',
      'viz check',
      'viz export',
      'viz extract',
      'viz guide',
    ]);
    expect(formatCommandHelp(['viz'])).toContain('viz build');
    expect(formatCommandHelp(['viz', 'build'])).toContain('--open');

    const dir = await makeTempDir();
    const runner = createRunner({ cwd: dir });
    const helpRes = await runner.run(['viz', '--help']);
    expect(helpRes.code).toBe(0);
    expect(helpRes.stdout).toContain('viz guide');
    expect(helpRes.stdout).toContain('viz export');

    // Enforces local-only boundary
    const remoteRes = await runner.run(['viz', 'guide', '--server', 'prod', '--json']);
    expect(remoteRes.code).toBe(2);
    expect(JSON.parse(remoteRes.stdout).error.code).toBe('unsupported_remote');
  });

  it('handles viz guide and viz extract in text and --json modes and validates arguments', async () => {
    const dir = await makeTempDir();
    const mockViz = {
      guideViz: vi.fn((type) => {
        if (!type) {
          return {
            types: ['architecture', 'sequence', 'explainer'],
            guides: {
              architecture: { type: 'architecture', title: 'Architecture Diagram', summary: 'Layered topology' },
              sequence: { type: 'sequence', title: 'Sequence Diagram', summary: 'Protocol exchange' },
              explainer: { type: 'explainer', title: 'Structured Explainer', summary: 'On-demand single page' },
            },
          };
        }
        if (type === 'architecture') {
          return {
            type: 'architecture',
            title: 'Architecture Diagram',
            summary: 'Layered topology',
            fields: { nodes: 'array' },
            budgets: { maxNodes: 24 },
            example: { type: 'architecture', title: 'Demo', nodes: [] },
          };
        }
        return null;
      }),
      extractViz: vi.fn((opts) => ({
        repoRoot: opts.repoRoot,
        commit: 'abc1234567890',
        branch: 'master',
        diff: opts.diff ? { range: opts.diff, files: [{ status: 'M', path: 'lib/app.js' }] } : null,
        files: [{ path: 'lib/app.js', language: 'js', lines: 42, exports: ['start'], imports: [], symbols: [] }],
        edges: [],
        summary: '1 file scanned',
      })),
    };

    const runner = createRunner({ cwd: dir, loadViz: async () => mockViz });

    const allGuideText = await runner.run(['viz', 'guide']);
    expect(allGuideText.code).toBe(0);
    expect(allGuideText.stdout).toContain('architecture');
    expect(allGuideText.stdout).toContain('explainer');

    const archGuideJson = await runner.run(['viz', 'guide', 'architecture', '--json']);
    expect(archGuideJson.code).toBe(0);
    expect(JSON.parse(archGuideJson.stdout)).toMatchObject({
      ok: true,
      data: { type: 'architecture', title: 'Architecture Diagram' },
    });

    const badType = await runner.run(['viz', 'guide', 'unknown-kind', '--json']);
    expect(badType.code).toBe(2);
    expect(JSON.parse(badType.stdout).error.code).toBe('invalid_argument');

    const extractJson = await runner.run([
      'viz', 'extract',
      '--repo', dir,
      '--scope', 'lib/',
      '--entry', 'lib/app.js',
      '--diff', 'HEAD~1..HEAD',
      '--max-files', '25',
      '--json',
    ]);
    expect(extractJson.code).toBe(0);
    expect(mockViz.extractViz).toHaveBeenCalledWith({
      repoRoot: dir,
      scope: 'lib/',
      entry: 'lib/app.js',
      diff: 'HEAD~1..HEAD',
      maxFiles: 25,
    });
    expect(JSON.parse(extractJson.stdout).data.diff.files).toHaveLength(1);

    const badMax = await runner.run(['viz', 'extract', '--max-files', '0', '--json']);
    expect(badMax.code).toBe(2);
    expect(JSON.parse(badMax.stdout).error.code).toBe('invalid_argument');

    // When extractViz throws (e.g. invalid --diff range or scope escape), return clear diagnostics and exit 1
    mockViz.extractViz.mockImplementationOnce(() => {
      const err = new Error('git diff failed for range bad..ref: unknown revision');
      err.code = 'E_GIT_DIFF';
      throw err;
    });
    const diffFailJson = await runner.run(['viz', 'extract', '--repo', dir, '--diff', 'bad..ref', '--json']);
    expect(diffFailJson.code).toBe(1);
    const diffFailBody = JSON.parse(diffFailJson.stdout);
    expect(diffFailBody.ok).toBe(false);
    expect(diffFailBody.error.code).toBe('viz_extract_failed');
    expect(diffFailBody.error.message).toContain('bad..ref');
    expect(diffFailBody.error.data).toMatchObject({ repoRoot: dir, diff: 'bad..ref', causeCode: 'E_GIT_DIFF' });
    expect(diffFailBody.error.nextSteps[0]).toContain('git diff range');

    mockViz.extractViz.mockImplementationOnce(() => {
      throw new Error('scope escapes repoRoot');
    });
    const scopeFailText = await runner.run(['viz', 'extract', '--repo', dir, '--scope', '../outside']);
    expect(scopeFailText.code).toBe(1);
    expect(scopeFailText.stderr).toContain('scope escapes repoRoot');
    expect(scopeFailText.stderr).toContain('--scope');
  });

  it('runs viz check with exit 0 on pass and exit 1 with compact diagnostics on failure', async () => {
    const dir = await makeTempDir();
    const irPath = join(dir, 'arch.json');
    await writeFile(irPath, JSON.stringify({ type: 'architecture', title: 'Auth Flow', nodes: [] }));

    let shouldPass = true;
    const mockViz = {
      checkViz: vi.fn(() => (shouldPass
        ? {
          ok: true,
          kind: 'architecture',
          errors: [],
          warnings: [{ code: 'W_LONG_LABEL', path: 'nodes[0].label', message: 'Slightly long label' }],
          stats: { nodeCount: 4, edgeCount: 3, width: 800, height: 420 },
        }
        : {
          ok: false,
          kind: 'architecture',
          errors: [
            { code: 'E_OVERLAP', path: 'nodes[1]', message: 'Node overlaps node[0]', hint: 'Shorten sublabel or split into groups' },
          ],
          warnings: [],
        })),
    };

    const runner = createRunner({ cwd: dir, loadViz: async () => mockViz });

    const okRes = await runner.run(['viz', 'check', irPath, '--repo-root', dir, '--json']);
    expect(okRes.code).toBe(0);
    const okJson = JSON.parse(okRes.stdout);
    expect(okJson.ok).toBe(true);
    expect(okJson.warnings[0]).toContain('W_LONG_LABEL');
    expect(mockViz.checkViz).toHaveBeenCalledWith(
      { type: 'architecture', title: 'Auth Flow', nodes: [] },
      { repoRoot: dir },
    );

    shouldPass = false;
    const failJson = await runner.run(['viz', 'check', irPath, '--json']);
    expect(failJson.code).toBe(1);
    const failBody = JSON.parse(failJson.stdout);
    expect(failBody.ok).toBe(false);
    expect(failBody.error.code).toBe('viz_check_failed');
    expect(failBody.error.message).toContain('E_OVERLAP');
    expect(failBody.error.nextSteps).toEqual(['Shorten sublabel or split into groups']);

    const failText = await runner.run(['viz', 'check', irPath]);
    expect(failText.code).toBe(1);
    expect(failText.stderr).toContain('E_OVERLAP');
    expect(failText.stderr).toContain('Shorten sublabel');

    // Invalid JSON file returns exit code 2
    const brokenPath = join(dir, 'broken.json');
    await writeFile(brokenPath, '{not valid json');
    const badJsonRes = await runner.run(['viz', 'check', brokenPath, '--json']);
    expect(badJsonRes.code).toBe(2);
    expect(JSON.parse(badJsonRes.stdout).error.code).toBe('invalid_argument');
  });

  it('builds via draft API or local fallback, opens in dock on --open/--background, and refuses open on failed check', async () => {
    const dir = await makeTempDir();
    const diagPath = join(dir, 'arch.json');
    const expPath = join(dir, 'review.json');
    await writeFile(diagPath, JSON.stringify({ type: 'architecture', title: 'Core Pipeline', nodes: [] }));
    await writeFile(expPath, JSON.stringify({ type: 'explainer', title: 'PR Review', verdict: { summary: 'Ship' }, panels: [] }));

    let buildOk = true;
    const mockViz = {
      buildViz: vi.fn(async (spec, opts) => {
        if (!buildOk) {
          return {
            ok: false,
            check: {
              ok: false,
              errors: [{ code: 'E_SRC_BOUNDS', path: 'nodes[0].sources[0]', message: 'Line 999 exceeds file length', hint: 'Verify line numbers' }],
            },
          };
        }
        const html = `<!doctype html><title>${spec.title}</title>`;
        await writeFile(opts.outputPath, html);
        return {
          ok: true,
          kind: spec.type,
          outputPath: opts.outputPath,
          html,
          svg: '<svg></svg>',
          check: { ok: true, warnings: [], stats: { nodeCount: 3, edgeCount: 2, width: 640, height: 320 } },
          provenance: { commit: 'deadbeef', verifiedAt: '2026-12-29T00:00:00Z' },
        };
      }),
    };

    const calls = [];
    let draftMode = 'ok';
    const runner = createRunner({
      cwd: dir,
      env: { TMUX: '/tmp/sock,1873,0', TMUX_PANE: '%12' },
      loadViz: async () => mockViz,
      transport: async (req) => {
        calls.push(req);
        if (req.path === '/api/agent-docs/draft') {
          if (draftMode === 'offline') {
            const err = new Error('connect ECONNREFUSED 127.0.0.1:7681');
            err.code = 'ECONNREFUSED';
            throw err;
          }
          if (draftMode === 'forbidden_root') {
            return {
              status: 400,
              data: {
                success: false,
                error: { code: 'VALIDATION_ERROR', message: 'No previewable place for drafts: outside preview roots' },
              },
            };
          }
          if (draftMode === 'server_503') {
            return { status: 503, data: { success: false, error: 'service unavailable' } };
          }
          const out = join(dir, '.anymux', 'docs', `${req.body.name}.${req.body.ext}`);
          return { status: 200, data: { success: true, data: { path: out, nativePath: out } } };
        }
        if (req.path === '/api/open') {
          return { status: 200, data: { success: true, data: { path: req.body.path, windowId: '@2', paneId: req.body.paneId || '%12' } } };
        }
        return { status: 200, data: { success: true, data: {} } };
      },
    });

    // 1. Default -o omitted -> allocates .viz.html via /api/agent-docs/draft and opens in dock with explicit activate: true
    const res1 = await runner.run(['viz', 'build', diagPath, '--repo-root', dir, '--open', '--pane', '%42', '--json']);
    expect(res1.code).toBe(0);
    const body1 = JSON.parse(res1.stdout);
    expect(body1.ok).toBe(true);
    expect(body1.data.pathSource).toBe('draft');
    expect(body1.data.outputPath).toMatch(/\.anymux\/docs\/Core-Pipeline\.viz\.html$/);
    expect(body1.data.html).toBeUndefined(); // keeps JSON response compact
    expect(body1.data.bytes).toBeGreaterThan(0);
    expect(body1.data.opened).toMatchObject({ windowId: '@2', paneId: '%42' });
    expect(calls.find((c) => c.path === '/api/agent-docs/draft').body).toMatchObject({
      cwd: dir,
      name: 'Core-Pipeline.viz',
      ext: 'html',
    });
    expect(calls.find((c) => c.path === '/api/open').body).toMatchObject({
      placement: 'dock',
      activate: true,
      paneId: '%42',
      paneSource: 'arg',
    });
    expect(await readFile(body1.data.outputPath, 'utf8')).toContain('Core Pipeline');

    // 1b. Panel draft returning inProject: true must verify actual Git ignore (catches both excluded:false AND .gitignore negation overrides);
    // inProject: false (app data dir) is unrestricted.
    const unexcludedDir = await makeTempDir('anymux-viz-unexcluded-');
    execFileSync('git', ['init', '-q', unexcludedDir]);
    const unexcludedOut = join(unexcludedDir, '.anymux', 'docs', 'Core-Pipeline.viz.html');
    const appDataOut = join(unexcludedDir, 'app-data', 'docs', 'misc', 'Core-Pipeline.viz.html');
    let draftReply = { path: unexcludedOut, nativePath: unexcludedOut, inProject: true, excluded: false, project: unexcludedDir };
    const exclusionRunner = createRunner({
      cwd: unexcludedDir,
      loadViz: async () => mockViz,
      transport: async (req) => {
        if (req.path === '/api/agent-docs/draft') {
          return { status: 200, data: { success: true, data: draftReply } };
        }
        return { status: 200, data: { success: true, data: {} } };
      },
    });
    const resUnexcluded = await exclusionRunner.run(['viz', 'build', diagPath, '--json']);
    expect(resUnexcluded.code).toBe(1);
    const unexcludedBody = JSON.parse(resUnexcluded.stdout);
    expect(unexcludedBody.error.code).toBe('draft_not_excluded');
    expect(unexcludedBody.error.nextSteps[0]).toContain('-o');
    expect(existsSync(unexcludedOut)).toBe(false);

    // Online draft with inProject: true, excluded: true still fails closed if .gitignore negates /.anymux/
    await writeFile(join(unexcludedDir, '.git', 'info', 'exclude'), '/.anymux/\n');
    await writeFile(join(unexcludedDir, '.gitignore'), '!/.anymux/\n!/.anymux/docs/\n!/.anymux/docs/*.html\n');
    draftReply = { path: unexcludedOut, nativePath: unexcludedOut, inProject: true, excluded: true, project: unexcludedDir };
    const resOnlineNegated = await exclusionRunner.run(['viz', 'build', diagPath, '--json']);
    expect(resOnlineNegated.code).toBe(1);
    expect(JSON.parse(resOnlineNegated.stdout).error.code).toBe('draft_not_excluded');
    expect(existsSync(unexcludedOut)).toBe(false);

    // Removing the negation rule allows the online in-project draft to succeed
    await rm(join(unexcludedDir, '.gitignore'));
    const resOnlineIgnored = await exclusionRunner.run(['viz', 'build', diagPath, '--json']);
    expect(resOnlineIgnored.code).toBe(0);
    expect(existsSync(unexcludedOut)).toBe(true);

    draftReply = { path: appDataOut, nativePath: appDataOut, inProject: false, excluded: false, project: null };
    const resAppData = await exclusionRunner.run(['viz', 'build', diagPath, '--json']);
    expect(resAppData.code).toBe(0);
    expect(JSON.parse(resAppData.stdout).data.outputPath).toBe(appDataOut);
    expect(existsSync(appDataOut)).toBe(true);

    // 1c. Explicit --repo-root directs default draft allocation to repoRoot while preserving original cwd for openFileInDock
    const callerCwd = await makeTempDir('anymux-viz-caller-');
    const targetRepo = await makeTempDir('anymux-viz-target-repo-');
    execFileSync('git', ['init', '-q', targetRepo]);
    await writeFile(join(targetRepo, '.git', 'info', 'exclude'), '/.anymux/\n');
    const rrCalls = [];
    const rrRunner = createRunner({
      cwd: callerCwd,
      env: { TMUX: '/tmp/sock,1873,0', TMUX_PANE: '%19' },
      loadViz: async () => mockViz,
      transport: async (req) => {
        rrCalls.push(req);
        if (req.path === '/api/agent-docs/draft') {
          const out = join(req.body.cwd, '.anymux', 'docs', `${req.body.name}.${req.body.ext}`);
          return {
            status: 200,
            data: { success: true, data: { path: out, nativePath: out, inProject: true, excluded: true, project: req.body.cwd } },
          };
        }
        if (req.path === '/api/open') {
          return { status: 200, data: { success: true, data: { path: req.body.path, windowId: '@5', paneId: '%19' } } };
        }
        return { status: 200, data: { success: true, data: {} } };
      },
    });
    const resRepoRoot = await rrRunner.run(['viz', 'build', diagPath, '--repo-root', targetRepo, '--open', '--json']);
    expect(resRepoRoot.code).toBe(0);
    expect(rrCalls.find((c) => c.path === '/api/agent-docs/draft').body.cwd).toBe(targetRepo);
    expect(rrCalls.find((c) => c.path === '/api/open').body).toMatchObject({
      cwd: callerCwd,
      placement: 'dock',
      activate: true,
    });
    expect(JSON.parse(resRepoRoot.stdout).data.outputPath).toBe(join(targetRepo, '.anymux', 'docs', 'Core-Pipeline.viz.html'));

    // 1d. Explicit `anymux open --dock` retry command activates .viz.html/.diagram.html/.explainer.html (and --background stays false)
    const openCalls = [];
    const openRunner = createRunner({
      cwd: callerCwd,
      env: { TMUX: '/tmp/sock,1873,0', TMUX_PANE: '%31' },
      transport: async (req) => {
        openCalls.push(req);
        return { status: 200, data: { success: true, data: { path: req.body.path, windowId: '@1', paneId: '%31' } } };
      },
    });
    for (const file of ['arch.viz.html', 'flow.diagram.html', 'brief.explainer.html']) {
      openCalls.length = 0;
      const r = await openRunner.run(['open', '--dock', '--pane', '%31', join(targetRepo, '.anymux', 'docs', file)]);
      expect(r.code).toBe(0);
      expect(openCalls[0].body.activate).toBe(true);
    }
    openCalls.length = 0;
    const rBg = await openRunner.run(['open', '--background', '--pane', '%31', join(targetRepo, '.anymux', 'docs', 'arch.viz.html')]);
    expect(rBg.code).toBe(0);
    expect(openCalls[0].body.activate).toBe(false);
    openCalls.length = 0;
    const rMd = await openRunner.run(['open', '--dock', '--pane', '%31', join(targetRepo, '.superpowers', 'sdd', 'x', 'progress.md')]);
    expect(rMd.code).toBe(0);
    expect(openCalls[0].body.activate).toBeUndefined();

    // 2. Explicit HTTP 4xx/5xx server rejection MUST NOT fall back to local disk or write files
    const rejectDir = await makeTempDir('anymux-viz-reject-');
    await mkdir(join(rejectDir, '.git', 'info'), { recursive: true });
    const rejectIr = join(rejectDir, 'review.json');
    await writeFile(rejectIr, JSON.stringify({ type: 'explainer', title: 'Blocked', verdict: { summary: 'No' }, panels: [] }));
    const rejectRunner = createRunner({
      cwd: rejectDir,
      loadViz: async () => mockViz,
      transport: async (req) => {
        if (req.path === '/api/agent-docs/draft') {
          if (draftMode === 'forbidden_root') {
            return {
              status: 400,
              data: {
                success: false,
                error: { code: 'VALIDATION_ERROR', message: 'No previewable place for drafts: outside preview roots' },
              },
            };
          }
          return { status: 503, data: { success: false, error: 'service unavailable' } };
        }
        return { status: 200, data: { success: true, data: {} } };
      },
    });
    draftMode = 'forbidden_root';
    const rejected400 = await rejectRunner.run(['viz', 'build', rejectIr, '--json']);
    expect(rejected400.code).toBe(2);
    expect(JSON.parse(rejected400.stdout).error.code).toBe('invalid_argument');
    expect(existsSync(join(rejectDir, '.anymux'))).toBe(false);

    draftMode = 'server_503';
    const rejected503 = await rejectRunner.run(['viz', 'build', rejectIr, '--json']);
    expect(rejected503.code).toBe(1);
    expect(JSON.parse(rejected503.stdout).error.code).toBe('api_error');
    expect(existsSync(join(rejectDir, '.anymux'))).toBe(false);

    // 3. True offline fallback inside a real Git repo subdirectory writes under project root & verifies git check-ignore
    const gitRepo = await makeTempDir('anymux-viz-git-');
    execFileSync('git', ['init', '-q', gitRepo]);
    const subDir = join(gitRepo, 'packages', 'sub');
    await mkdir(subDir, { recursive: true });
    const offlineRunner = createRunner({
      cwd: subDir,
      env: { TMUX: '/tmp/sock,1873,0', TMUX_PANE: '%12' },
      loadViz: async () => mockViz,
      transport: async (req) => {
        calls.push(req);
        if (req.path === '/api/agent-docs/draft') {
          const err = new Error('connect ECONNREFUSED 127.0.0.1:7681');
          err.code = 'ECONNREFUSED';
          throw err;
        }
        return { status: 200, data: { success: true, data: { path: req.body.path, windowId: '@2', paneId: '%12' } } };
      },
    });
    calls.length = 0;
    const resOfflineSub = await offlineRunner.run(['viz', 'build', expPath, '--json']);
    expect(resOfflineSub.code).toBe(0);
    const bodyOfflineSub = JSON.parse(resOfflineSub.stdout);
    expect(bodyOfflineSub.data.pathSource).toBe('local_fallback');
    expect(bodyOfflineSub.data.outputPath).toBe(join(gitRepo, '.anymux', 'docs', 'PR-Review.explainer.html'));
    expect(existsSync(join(subDir, '.anymux'))).toBe(false);
    expect(await readFile(join(gitRepo, '.git', 'info', 'exclude'), 'utf8')).toContain('/.anymux/');

    // 3b. Offline fallback in a real Git repo with a .gitignore negation rule overriding /.anymux/ refuses writing
    const negatedRepo = await makeTempDir('anymux-viz-negated-');
    execFileSync('git', ['init', '-q', negatedRepo]);
    await writeFile(join(negatedRepo, '.gitignore'), '!/.anymux/\n!/.anymux/docs/\n!/.anymux/docs/*.html\n');
    const negatedRunner = createRunner({
      cwd: negatedRepo,
      loadViz: async () => mockViz,
    });
    const resNegated = await negatedRunner.run(['viz', 'build', diagPath, '--json'], {
      readPairingFn: () => { throw new CliError('panel_unavailable', 'no panel on this machine'); },
    });
    expect(resNegated.code).toBe(1);
    const negatedBody = JSON.parse(resNegated.stdout);
    expect(negatedBody.error.code).toBe('draft_not_excluded');
    expect(negatedBody.error.nextSteps[0]).toContain('-o');
    expect(existsSync(join(negatedRepo, '.anymux'))).toBe(false);

    // 4. True offline fallback inside a real linked Git worktree writes exclusion to shared main .git/info/exclude
    const wtBase = await makeTempDir('anymux-viz-wt-');
    const mainRepo = join(wtBase, 'main-repo');
    const wtRoot = join(wtBase, 'wt-feat-a');
    await mkdir(mainRepo, { recursive: true });
    execFileSync('git', ['init', '-q', mainRepo]);
    await writeFile(join(mainRepo, 'README.md'), 'init\n');
    execFileSync('git', ['-C', mainRepo, 'add', 'README.md']);
    execFileSync('git', ['-C', mainRepo, '-c', 'user.name=test', '-c', 'user.email=test@test', 'commit', '-q', '-m', 'init']);
    execFileSync('git', ['-C', mainRepo, 'worktree', 'add', '-q', '-b', 'feat-a', wtRoot]);
    const wtSub = join(wtRoot, 'src');
    await mkdir(wtSub, { recursive: true });

    const wtRunner = createRunner({
      cwd: wtSub,
      loadViz: async () => mockViz,
    });
    const resWt = await wtRunner.run(['viz', 'build', diagPath, '--json'], {
      readPairingFn: () => { throw new CliError('panel_unavailable', 'no panel on this machine'); },
    });
    expect(resWt.code).toBe(0);
    const bodyWt = JSON.parse(resWt.stdout);
    expect(bodyWt.data.pathSource).toBe('local_fallback');
    expect(bodyWt.data.outputPath).toBe(join(wtRoot, '.anymux', 'docs', 'Core-Pipeline.viz.html'));
    expect(await readFile(join(mainRepo, '.git', 'info', 'exclude'), 'utf8')).toContain('/.anymux/');

    // 5. True offline outside any Git repo refuses untracked draft and instructs user to pass -o
    const nonGitDir = await makeTempDir('anymux-viz-nongit-');
    const nonGitRunner = createRunner({
      cwd: nonGitDir,
      loadViz: async () => mockViz,
    });
    const resNonGit = await nonGitRunner.run(['viz', 'build', diagPath, '--json'], {
      readPairingFn: () => { throw new CliError('panel_unavailable', 'no panel on this machine'); },
    });
    expect(resNonGit.code).toBe(1);
    const nonGitBody = JSON.parse(resNonGit.stdout);
    expect(nonGitBody.error.code).toBe('draft_unavailable');
    expect(nonGitBody.error.nextSteps[0]).toContain('-o');
    expect(existsSync(join(nonGitDir, '.anymux'))).toBe(false);

    // 5b. True offline inside a Git repo with broken .git pointer (cannot guarantee info/exclude) refuses untracked draft
    const brokenGitDir = await makeTempDir('anymux-viz-brokengit-');
    await writeFile(join(brokenGitDir, '.git'), 'not-a-valid-gitdir-pointer\n');
    const brokenGitRunner = createRunner({
      cwd: brokenGitDir,
      loadViz: async () => mockViz,
    });
    const resBrokenGit = await brokenGitRunner.run(['viz', 'build', diagPath, '--json'], {
      readPairingFn: () => { throw new CliError('panel_unavailable', 'no panel on this machine'); },
    });
    expect(resBrokenGit.code).toBe(1);
    expect(JSON.parse(resBrokenGit.stdout).error.code).toBe('draft_unavailable');
    expect(existsSync(join(brokenGitDir, '.anymux'))).toBe(false);

    // 6. --background sends activate: false via /api/open
    draftMode = 'ok';
    calls.length = 0;
    const resBg = await runner.run(['viz', 'build', expPath, '--background', '--json']);
    expect(resBg.code).toBe(0);
    expect(calls.find((c) => c.path === '/api/open').body).toMatchObject({
      placement: 'dock',
      activate: false,
      paneId: '%12',
      paneSource: 'env',
    });

    // 7. Failed build exits 1 and never calls /api/open
    buildOk = false;
    calls.length = 0;
    const failRes = await runner.run(['viz', 'build', diagPath, '-o', join(dir, 'out.html'), '--open', '--json']);
    expect(failRes.code).toBe(1);
    const failBody = JSON.parse(failRes.stdout);
    expect(failBody.error.code).toBe('viz_build_failed');
    expect(failBody.error.message).toContain('E_SRC_BOUNDS');
    expect(calls.some((c) => c.path === '/api/open')).toBe(false);

    // 4. CJK title slug + preview_source_ambiguous retry hint on --open
    buildOk = true;
    const cjkPath = join(dir, 'cjk.json');
    await writeFile(cjkPath, JSON.stringify({ type: 'architecture', title: '核心架构图', nodes: [] }));
    const ambigRunner = createRunner({
      cwd: dir,
      loadViz: async () => mockViz,
      transport: async (req) => {
        if (req.path === '/api/agent-docs/draft') {
          const out = join(dir, '.anymux', 'docs', `${req.body.name}.${req.body.ext}`);
          return { status: 200, data: { success: true, data: { path: out, nativePath: out } } };
        }
        if (req.path === '/api/open') {
          return { status: 409, data: { success: false, error: 'preview_source_ambiguous: pass --pane %31' } };
        }
        return { status: 200, data: { success: true, data: {} } };
      },
    });
    const ambigRes = await ambigRunner.run(['viz', 'build', cjkPath, '--open']);
    expect(ambigRes.code).toBe(1);
    expect(ambigRes.stderr).toContain('Retry command:');
    expect(ambigRes.stderr).toContain('核心架构图.viz.html');
  });

  it('exports JSON IR and built HTML artifacts to SVG/PNG with theme validation', async () => {
    const dir = await makeTempDir();
    const irPath = join(dir, 'diag.json');
    const htmlPath = join(dir, 'diag.viz.html');
    const svgOut = join(dir, 'out', 'diag.svg');
    const pngOut = join(dir, 'out', 'diag.png');
    await writeFile(irPath, JSON.stringify({ type: 'architecture', title: 'Export Demo', nodes: [] }));
    await writeFile(htmlPath, '<!doctype html><html><body><svg></svg></body></html>');

    const mockViz = {
      exportViz: vi.fn(async (input, opts) => {
        if (opts.format === 'png') {
          return { ok: false, code: 'rasterizer_missing', message: 'No local PNG rasterizer', hint: 'Export 2x PNG from the panel viewer' };
        }
        const content = `<svg data-theme="${opts.theme}" data-input="${typeof input}"></svg>`;
        await writeFile(opts.outputPath, content);
        return { ok: true, format: 'svg', content, outputPath: opts.outputPath };
      }),
    };

    const runner = createRunner({ cwd: dir, loadViz: async () => mockViz });

    const svgFromIr = await runner.run(['viz', 'export', irPath, '-o', svgOut, '--theme', 'dark', '--json']);
    expect(svgFromIr.code).toBe(0);
    expect(JSON.parse(svgFromIr.stdout).data).toMatchObject({ format: 'svg', theme: 'dark', outputPath: svgOut });
    expect(await readFile(svgOut, 'utf8')).toContain('data-theme="dark" data-input="object"');

    const svgFromHtml = await runner.run(['viz', 'export', htmlPath, '--out', svgOut, '--theme', 'light']);
    expect(svgFromHtml.code).toBe(0);
    expect(svgFromHtml.stdout).toContain('exported SVG (light)');
    expect(await readFile(svgOut, 'utf8')).toContain('data-theme="light" data-input="string"');

    const pngMissing = await runner.run(['viz', 'export', htmlPath, '-o', pngOut, '--json']);
    expect(pngMissing.code).toBe(1);
    const pngErr = JSON.parse(pngMissing.stdout);
    expect(pngErr.error.code).toBe('rasterizer_missing');
    expect(pngErr.error.nextSteps).toEqual(['Export 2x PNG from the panel viewer']);

    const badTheme = await runner.run(['viz', 'export', irPath, '-o', svgOut, '--theme', 'sepia', '--json']);
    expect(badTheme.code).toBe(2);
    expect(JSON.parse(badTheme.stdout).error.code).toBe('invalid_argument');

    const badExt = await runner.run(['viz', 'export', irPath, '-o', join(dir, 'out.pdf'), '--json']);
    expect(badExt.code).toBe(2);
    expect(JSON.parse(badExt.stdout).error.code).toBe('invalid_argument');
  });

  it.skipIf(!existsSync(repoPath('lib/viz/index.js')))(
    'runs real end-to-end viz guide -> check -> build -> export when lib/viz/index.js is present',
    async () => {
      const dir = await makeTempDir('anymux-viz-e2e-');
      const runner = createRunner({ cwd: dir });

      const guideRes = await runner.run(['viz', 'guide', 'architecture', '--json']);
      expect(guideRes.code).toBe(0);
      const example = JSON.parse(guideRes.stdout).data.example;
      expect(example.type).toBe('architecture');

      const irPath = join(dir, 'arch.json');
      const htmlPath = join(dir, 'arch.viz.html');
      const svgPath = join(dir, 'arch.svg');
      await writeFile(irPath, JSON.stringify(example, null, 2));

      const checkRes = await runner.run(['viz', 'check', irPath, '--json']);
      expect(checkRes.code).toBe(0);
      expect(JSON.parse(checkRes.stdout).ok).toBe(true);

      const buildRes = await runner.run(['viz', 'build', irPath, '-o', htmlPath, '--json']);
      expect(buildRes.code).toBe(0);
      const html = await readFile(htmlPath, 'utf8');
      expect(html).toContain('anymux-presentation');

      const exportRes = await runner.run(['viz', 'export', htmlPath, '-o', svgPath, '--theme', 'dark', '--json']);
      expect(exportRes.code).toBe(0);
      const svg = await readFile(svgPath, 'utf8');
      expect(svg).toContain('<svg');
    },
  );
});
