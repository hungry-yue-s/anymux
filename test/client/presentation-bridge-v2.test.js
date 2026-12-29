import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { JSDOM } from 'jsdom';
import {
  createHtmlPreviewApiRouter,
  createHtmlPreviewStore,
  createHtmlPreviewViewerRouter,
  injectPresentationBridge,
  PRESENTATION_CAPABILITIES,
  REMOTE_PRESENTATION_PROBE_MAX_BYTES,
  sanitizePresentationPayload,
} from '../../lib/api/html-preview.js';
import { NodeLink } from '../../lib/hub/node-link.js';
import { classifyDoc } from '../../lib/agent-docs/profiles.js';

const panelPresSrc = readFileSync('plugins/files/client/js/panel-presentation.js', 'utf8');
const themesSrc = readFileSync('plugins/ui/client/js/theme.js', 'utf8');
const previewSrc = readFileSync('plugins/files/client/js/file-preview.js', 'utf8');
const agentDocsBarSrc = readFileSync('plugins/agent-docs/client/js/agent-docs.js', 'utf8');

const OPTIN_HTML = '<!doctype html><html><head><meta name="anymux-presentation" content="1"><title>Viz</title></head><body><main>Hello</main></body></html>';
const PLAIN_HTML = '<!doctype html><html><head><title>Plain</title></head><body><main>Plain</main></body></html>';
// Minimal valid 1x1 transparent PNG.
const VALID_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const VALID_PNG_DATA_URL = 'data:image/png;base64,' + VALID_PNG_BASE64;
const VALID_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';

const windows = [];
const tempDirs = [];
const servers = [];

afterEach(async () => {
  windows.splice(0).forEach((w) => { try { w.close(); } catch (_) {} });
  await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

function createHost() {
  const win = new JSDOM('', { url: 'https://panel.test', runScripts: 'outside-only' }).window;
  windows.push(win);
  win.eval(themesSrc);
  win.eval(panelPresSrc);
  const frame = win.document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  win.document.body.appendChild(frame);
  return { win, frame, engine: win.PanelPresentation };
}

function createChild(html, parent) {
  const win = new JSDOM(html, {
    url: 'about:blank',
    runScripts: 'dangerously',
    beforeParse(w) {
      Object.defineProperty(w, 'parent', { value: parent });
    },
  }).window;
  windows.push(win);
  return win;
}

function dispatchAction(hostWin, source, data) {
  hostWin.dispatchEvent(new hostWin.MessageEvent('message', {
    source,
    origin: 'null',
    data,
  }));
}

function validServerPresentation(overrides = {}) {
  return {
    parentOrigin: 'https://panel.test',
    theme: {
      type: 'anymux:presentation-theme',
      version: 1,
      themeId: 'github-light',
      colorScheme: 'light',
      tokens: {
        '--pp-bg': '#ffffff',
        '--pp-surface': '#f6f8fa',
        '--pp-fg': '#24292f',
      },
      appearance: { material: 'solid', transparency: 0, glassIntensity: 0 },
      ...overrides,
    },
  };
}

describe('Presentation Bridge v2 dual-injection parity', () => {
  it('injects identical v2 API from both client srcdoc and server html-preview.js and posts only to parentOrigin', () => {
    const { win, frame, engine } = createHost();
    engine.registerContext(frame, {
      filePath: '/repo/.anymux/docs/arch.viz.html',
      paneId: '%4',
      source: { serverId: 'local', paneId: '%4' },
    });
    engine.mount(frame, OPTIN_HTML);

    const parentPostClient = vi.fn();
    const clientReader = createChild(frame.srcdoc, { postMessage: parentPostClient });
    const serverHtml = injectPresentationBridge(OPTIN_HTML, {
      parentOrigin: 'https://panel.test',
      theme: engine.getTheme(frame),
    });
    const parentPostServer = vi.fn();
    const serverReader = createChild(serverHtml, { postMessage: parentPostServer });

    for (const [label, reader, postSpy] of [
      ['client', clientReader, parentPostClient],
      ['server', serverReader, parentPostServer],
    ]) {
      expect(reader.PanelPresentation.getTheme().version, label).toBe(1);
      expect(reader.PanelPresentation.getTheme().capabilities, label).toEqual([...PRESENTATION_CAPABILITIES]);
      for (const cap of PRESENTATION_CAPABILITIES) {
        expect(reader.PanelPresentation.hasCapability(cap), `${label}:${cap}`).toBe(true);
      }
      expect(reader.PanelPresentation.hasCapability('exec-shell'), label).toBe(false);
      expect(reader.PanelPresentation.invoke('exec-shell', { cmd: 'id' }), label).toBe(false);
      expect(postSpy, label).not.toHaveBeenCalled();

      expect(reader.PanelPresentation.invoke('open-source', { path: 'src/index.js', line: 12 }), label).toBe(true);
      expect(postSpy, label).toHaveBeenCalledWith(
        {
          type: 'anymux:presentation-action',
          version: 2,
          action: 'open-source',
          payload: { path: 'src/index.js', line: 12 },
        },
        'https://panel.test',
      );
      expect(postSpy.mock.calls[0][1], label).not.toBe('*');
    }

    // Both snapshot() and direct external prepare(rawHtml, frame) strip host origin & capabilities!
    for (const [label, html] of [
      ['snapshot', engine.snapshot(frame)],
      ['prepare-default', engine.prepare(OPTIN_HTML, frame)],
    ]) {
      const snapPost = vi.fn();
      const snapReader = createChild(html, { postMessage: snapPost });
      expect(snapReader.PanelPresentation.getTheme().capabilities, label).toEqual([]);
      expect(snapReader.PanelPresentation.hasCapability('open-source'), label).toBe(false);
      expect(snapReader.PanelPresentation.hasCapability('export-artifact'), label).toBe(false);
      expect(snapReader.PanelPresentation.invoke('open-source', { path: 'a.js' }), label).toBe(false);
      expect(snapPost, label).not.toHaveBeenCalled();
    }
  });

  it('publishes capabilities strictly from validated frame context, auto-registers exportOnly on mount, and auto-syncs iframe on registerContext', () => {
    const { win, frame, engine } = createHost();
    // Unregistered frame or null advertises NO capabilities so UI never renders dead actions.
    expect(engine.getTheme(null).capabilities).toEqual([]);
    expect(engine.getTheme(frame).capabilities).toEqual([]);

    // mount() on opt-in HTML auto-registers minimal exportOnly context so embedded/Git previews can still export!
    engine.mount(frame, OPTIN_HTML);
    expect(engine.getContext(frame)).toMatchObject({ exportOnly: true, projectRoot: null, paneId: null });
    expect(engine.getTheme(frame).capabilities).toEqual(['export-artifact']);

    // Verify export-artifact download actually works in exportOnly mode without manual registerContext.
    const exportSpy = vi.fn();
    engine.setActionHandlers({ exportArtifact: exportSpy });
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'export-artifact',
      payload: { filename: 'embedded.svg', mime: 'image/svg+xml', payload: VALID_SVG, mode: 'download' },
    });
    expect(exportSpy).toHaveBeenCalledTimes(1);

    const postSpy = vi.spyOn(frame.contentWindow, 'postMessage');

    // Standalone HTML outside known project paths: inferProjectRoot returns null -> NO open-source, NO prefill-terminal.
    const standaloneCtx = engine.registerContext(frame, { filePath: '/tmp/standalone/page.html', paneId: null });
    expect(standaloneCtx.projectRoot).toBeNull();
    expect(standaloneCtx.baseDir).toBe('/tmp/standalone');
    expect(engine.getTheme(frame).capabilities).toEqual(['open-sibling', 'export-artifact']);
    expect(postSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ capabilities: ['open-sibling', 'export-artifact'] }),
      '*',
    );

    // Known .anymux/docs path without paneId -> open-source enabled, prefill-terminal still omitted.
    engine.registerContext(frame, { filePath: '/repo/.anymux/docs/arch.viz.html', paneId: null });
    expect(engine.getTheme(frame).capabilities).toEqual(['open-source', 'open-sibling', 'export-artifact']);

    // Adding valid paneId enables prefill-terminal and immediately syncs frame.
    engine.registerContext(frame, { filePath: '/repo/.anymux/docs/arch.viz.html', paneId: '%4' });
    expect(engine.getTheme(frame).capabilities).toEqual([...PRESENTATION_CAPABILITIES]);
    expect(postSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ capabilities: [...PRESENTATION_CAPABILITIES] }),
      '*',
    );
  });

  it('validates capabilities in sanitizePresentationPayload and injects bridge into sibling & remote opt-in HTML files', async () => {
    expect(sanitizePresentationPayload(validServerPresentation({ capabilities: ['open-source', 'evil'] }))).toBeNull();
    expect(sanitizePresentationPayload(validServerPresentation({ capabilities: 'open-source' }))).toBeNull();
    expect(sanitizePresentationPayload(validServerPresentation({ capabilities: [123] }))).toBeNull();
    expect(sanitizePresentationPayload(validServerPresentation({ capabilities: ['open-source'] })).theme.capabilities)
      .toEqual(['open-source']);
    // Omitted capabilities defaults to full v2 list for backward compatibility.
    expect(sanitizePresentationPayload(validServerPresentation()).theme.capabilities)
      .toEqual([...PRESENTATION_CAPABILITIES]);

    const root = await mkdtemp(join(tmpdir(), 'anymux-bridge-v2-'));
    tempDirs.push(root);
    await writeFile(join(root, 'index.viz.html'), OPTIN_HTML);
    await writeFile(join(root, 'detail.viz.html'), OPTIN_HTML.replace('Hello', 'Sibling Detail'));
    await writeFile(join(root, 'plain-sibling.html'), PLAIN_HTML);

    const store = createHtmlPreviewStore();
    const app = express();
    app.use(express.json());
    app.use('/api/preview-sites', createHtmlPreviewApiRouter({ store, allowedRoots: [root] }));
    app.use('/p', createHtmlPreviewViewerRouter({ store, allowedRoots: [root] }));

    const created = await request(app).post('/api/preview-sites').send({
      path: join(root, 'index.viz.html'),
      serverId: 'local',
      presentation: validServerPresentation(),
    });
    expect(created.status).toBe(200);
    expect(created.body.data.isPresentation).toBe(true);
    const { grantId } = created.body.data;

    // Entry HTML gets v2 bridge.
    const entryRes = await request(app).get(`/p/${grantId}/index.viz.html`);
    expect(entryRes.status).toBe(200);
    expect(entryRes.text).toContain('anymux:presentation-action');
    expect(entryRes.text).toContain('hasCapability');

    // Sibling opt-in HTML inside the same grant directory ALSO gets v2 bridge!
    const siblingRes = await request(app).get(`/p/${grantId}/detail.viz.html`);
    expect(siblingRes.status).toBe(200);
    expect(siblingRes.text).toContain('Sibling Detail');
    expect(siblingRes.text).toContain('anymux:presentation-action');
    expect(siblingRes.text).toContain('hasCapability');

    // Plain sibling HTML without meta opt-in remains completely untouched.
    const plainRes = await request(app).get(`/p/${grantId}/plain-sibling.html`);
    expect(plainRes.status).toBe(200);
    expect(plainRes.text).toBe(PLAIN_HTML);

    // Remote Node presentation site also injects bridge into entry and opt-in sibling,
    // and skips eager /api/files/content probe for large (>2 MiB) remote HTML files.
    let remoteContentCalls = 0;
    const upstream = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/api/files/info') {
        const p = u.searchParams.get('path');
        const isLarge = p.endsWith('huge.html');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          success: true,
          data: { absPath: p, isHtml: true, isDirectory: false, size: isLarge ? REMOTE_PRESENTATION_PROBE_MAX_BYTES + 1 : 200 },
        }));
        return;
      }
      if (u.pathname === '/api/files/content') {
        remoteContentCalls++;
        const p = u.searchParams.get('path');
        const content = p.endsWith('entry.viz.html')
          ? OPTIN_HTML
          : p.endsWith('child.viz.html')
            ? OPTIN_HTML.replace('Hello', 'Remote Sibling')
            : PLAIN_HTML;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ success: true, data: { content, language: 'html' } }));
        return;
      }
      if (u.pathname === '/api/files/raw') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(PLAIN_HTML);
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });
    await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    servers.push(upstream);
    const port = upstream.address().port;
    const connection = {
      id: 'remote-viz',
      server: { id: 'remote-viz' },
      resolveTarget: vi.fn(async () => ({ host: '127.0.0.1', port: 22, proxied: false })),
      fetchPairing: vi.fn(async () => ({ protocol: 1, host: '127.0.0.1', port, tls: false, tlsFingerprint: null, token: 'tok' })),
      openForward: vi.fn(() => {
        const child = new EventEmitter();
        child.exitCode = null;
        child.kill = vi.fn(() => { child.exitCode = 0; child.emit('exit', 0, null); });
        return { child, whenFailed: new Promise(() => {}) };
      }),
    };
    const link = new NodeLink({ connection, freePort: async () => port });
    const remoteCtx = { registry: { has: (id) => id === 'remote-viz' }, links: { mode: async () => 'node', link: () => link } };
    const remoteStore = createHtmlPreviewStore();
    const remoteApp = express();
    remoteApp.use(express.json());
    remoteApp.use('/api/preview-sites', createHtmlPreviewApiRouter({ store: remoteStore, getRemoteContext: () => remoteCtx }));
    remoteApp.use('/p', createHtmlPreviewViewerRouter({ store: remoteStore, getRemoteContext: () => remoteCtx }));

    const rCreated = await request(remoteApp).post('/api/preview-sites').send({
      path: '/srv/docs/entry.viz.html',
      serverId: 'remote-viz',
      presentation: validServerPresentation(),
    });
    expect(rCreated.status).toBe(200);
    expect(rCreated.body.data.isPresentation).toBe(true);
    const rEntry = await request(remoteApp).get(rCreated.body.data.url);
    expect(rEntry.text).toContain('anymux:presentation-action');
    const rSibling = await request(remoteApp).get(`/p/${rCreated.body.data.grantId}/child.viz.html`);
    expect(rSibling.text).toContain('Remote Sibling');
    expect(rSibling.text).toContain('anymux:presentation-action');
    const rPlain = await request(remoteApp).get(`/p/${rCreated.body.data.grantId}/plain.html`);
    expect(rPlain.text).toBe(PLAIN_HTML);
    const callsBeforeLarge = remoteContentCalls;
    const rHuge = await request(remoteApp).post('/api/preview-sites').send({
      path: '/srv/docs/huge.html',
      serverId: 'remote-viz',
      presentation: validServerPresentation(),
    });
    expect(rHuge.status).toBe(200);
    expect(rHuge.body.data.isPresentation).toBe(false);
    expect(remoteContentCalls).toBe(callsBeforeLarge);
    link.close();
  });
});

describe('Presentation Bridge v2 host-side security enforcement', () => {
  function setupSecuredHost(ctxOverrides = {}, handlerOverrides = {}) {
    const { win, frame, engine } = createHost();
    const handlers = {
      openSource: vi.fn(),
      openSibling: vi.fn(),
      prefillTerminal: vi.fn(),
      confirmPrefill: vi.fn(async () => true),
      confirmExportCopy: vi.fn(async () => true),
      toast: vi.fn(),
      ...handlerOverrides,
    };
    engine.setActionHandlers(handlers);
    engine.mount(frame, OPTIN_HTML);
    engine.registerContext(frame, {
      filePath: '/repo/.anymux/docs/arch.viz.html',
      paneId: '%4',
      source: { serverId: 'local', paneId: '%4' },
      ...ctxOverrides,
    });
    return { win, frame, engine, handlers };
  }

  it('rejects spoofed event.source, unregistered frames, detached frames, and non-presentation iframes', () => {
    const { win, frame, engine, handlers } = setupSecuredHost();
    const otherFrame = win.document.createElement('iframe');
    win.document.body.appendChild(otherFrame);

    // Spoofed source: host window itself, null, and another unregistered iframe.
    for (const badSource of [win, null, otherFrame.contentWindow]) {
      dispatchAction(win, badSource, {
        type: 'anymux:presentation-action',
        version: 2,
        action: 'open-source',
        payload: { path: 'src/index.js', line: 5 },
      });
    }
    expect(handlers.openSource).not.toHaveBeenCalled();

    // Non-presentation iframe (registered in WeakMap, but lacks opt-in meta / data-panel-presentation="1").
    const plainFrame = win.document.createElement('iframe');
    win.document.body.appendChild(plainFrame);
    engine.mount(plainFrame, PLAIN_HTML);
    engine.registerContext(plainFrame, { filePath: '/repo/.anymux/docs/plain.html', paneId: '%4' });
    dispatchAction(win, plainFrame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'open-source',
      payload: { path: 'src/index.js' },
    });
    expect(handlers.openSource).not.toHaveBeenCalled();

    // Wrong version / unknown action rejected.
    dispatchAction(win, frame.contentWindow, { type: 'anymux:presentation-action', version: 1, action: 'open-source', payload: { path: 'src/a.js' } });
    dispatchAction(win, frame.contentWindow, { type: 'anymux:presentation-action', version: 2, action: 'run-command', payload: { cmd: 'ls' } });
    expect(handlers.openSource).not.toHaveBeenCalled();

    // Detached frame is no longer live -> rejected.
    const savedWin = frame.contentWindow;
    frame.remove();
    dispatchAction(win, savedWin, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'open-source',
      payload: { path: 'src/index.js' },
    });
    expect(handlers.openSource).not.toHaveBeenCalled();
  });

  it('strictly validates open-source paths against projectRoot, rejects traversal/.git/schemes/NUL, and ignores spoofed paneId', () => {
    const { win, frame, handlers } = setupSecuredHost();

    // Valid relative path + line/endLine; spoofed paneId in payload is ignored!
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'open-source',
      payload: { path: './src/server.js', line: 42, endLine: 55, paneId: '%999' },
    });
    expect(handlers.openSource).toHaveBeenCalledTimes(1);
    expect(handlers.openSource).toHaveBeenCalledWith(
      '/repo/src/server.js',
      expect.objectContaining({ paneId: '%4', projectRoot: '/repo' }),
      { lineRef: 42, endLine: 55 },
    );

    // Valid absolute path strictly inside projectRoot.
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'open-source',
      payload: { path: '/repo/lib/core.js', line: 10 },
    });
    expect(handlers.openSource).toHaveBeenCalledTimes(2);
    expect(handlers.openSource).toHaveBeenLastCalledWith(
      '/repo/lib/core.js',
      expect.objectContaining({ paneId: '%4' }),
      { lineRef: 10, endLine: null },
    );

    // Malicious paths MUST all be rejected.
    const maliciousPayloads = [
      { path: '../../etc/passwd' },
      { path: 'src/../../../etc/passwd' },
      { path: '/etc/passwd' },
      { path: '/repo-evil/secret.js' },
      { path: '/repo' },
      { path: '~/secret.txt' },
      { path: '.git/config' },
      { path: 'sub/.git/HEAD' },
      { path: '/repo/.GIT/config' },
      { path: 'src/a.js\0.png' },
      { path: 'src/a\nb.js' },
      { path: 'src\\..\\..\\etc\\passwd' },
      { path: 'javascript:alert(1)' },
      { path: 'file:///etc/passwd' },
      { path: 'src/server.js', line: -1 },
      { path: 'src/server.js', line: '42' },
      { path: 'src/server.js', line: 50, endLine: 10 },
      { path: '' },
    ];
    for (const payload of maliciousPayloads) {
      dispatchAction(win, frame.contentWindow, {
        type: 'anymux:presentation-action',
        version: 2,
        action: 'open-source',
        payload,
      });
    }
    expect(handlers.openSource).toHaveBeenCalledTimes(2);
  });

  it('strictly validates open-sibling to relative .html/.htm/.md within baseDir and rejects schemes/traversal/absolute', () => {
    const { win, frame, handlers } = setupSecuredHost();

    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'open-sibling',
      payload: { href: './detail.viz.html', fragment: 'node-auth' },
    });
    expect(handlers.openSibling).toHaveBeenCalledTimes(1);
    expect(handlers.openSibling).toHaveBeenCalledWith(
      '/repo/.anymux/docs/detail.viz.html',
      expect.objectContaining({ paneId: '%4', baseDir: '/repo/.anymux/docs' }),
      { activate: true, fragment: 'node-auth', source: { serverId: 'local', paneId: '%4' } },
    );

    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'open-sibling',
      payload: { href: 'notes.md#overview' },
    });
    expect(handlers.openSibling).toHaveBeenCalledTimes(2);
    expect(handlers.openSibling).toHaveBeenLastCalledWith(
      '/repo/.anymux/docs/notes.md',
      expect.anything(),
      expect.objectContaining({ activate: true, fragment: 'overview' }),
    );

    const maliciousSiblings = [
      { href: 'javascript:alert(1)' },
      { href: 'http://evil.test/page.html' },
      { href: 'https://evil.test/page.html' },
      { href: 'data:text/html,<h1>x</h1>' },
      { href: '//evil.test/page.html' },
      { href: '/etc/passwd.html' },
      { href: '../escape.html' },
      { href: '%2e%2e/escape.html' },
      { href: 'sub/../../escape.html' },
      { href: 'evil.js' },
      { href: '.env' },
      { href: '.git/index.html' },
      { href: 'detail.html\0.md' },
      { href: 'detail.html?q=1' },
      { href: 'detail.html', fragment: 'bad\nfrag' },
    ];
    for (const payload of maliciousSiblings) {
      dispatchAction(win, frame.contentWindow, {
        type: 'anymux:presentation-action',
        version: 2,
        action: 'open-sibling',
        payload,
      });
    }
    expect(handlers.openSibling).toHaveBeenCalledTimes(2);
  });

  it('requires trusted host confirmation for prefill-terminal, sanitizes to single line, and blocks rejection/invalid inputs', async () => {
    // 1. User rejects confirmation -> prefillTerminal MUST NOT run!
    const denied = setupSecuredHost({}, { confirmPrefill: vi.fn(async () => false) });
    dispatchAction(denied.win, denied.frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'prefill-terminal',
      payload: { text: '未经同意的输入' },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(denied.handlers.confirmPrefill).toHaveBeenCalledWith(
      '未经同意的输入',
      expect.objectContaining({ paneId: '%4' }),
      expect.objectContaining({
        title: expect.stringContaining('%4'),
        message: expect.stringContaining('未经同意的输入'),
      }),
    );
    expect(denied.handlers.prefillTerminal).not.toHaveBeenCalled();

    // 2. Built-in self-contained confirm dialog: defaults focus to Cancel, Enter on Cancel cancels (never confirms!),
    //    scrollable full-text display, and Escape cancels; non-DOM falls back to global.confirm or fail-closed.
    const builtinEnv = setupSecuredHost({}, { confirmPrefill: null });
    dispatchAction(builtinEnv.win, builtinEnv.frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'prefill-terminal',
      payload: { text: '测试取消键回车不误确认' },
    });
    const cancelBtn = builtinEnv.win.document.querySelector('.pp-confirm-cancel');
    const bodyTextEl = builtinEnv.win.document.querySelector('.pp-confirm-text');
    expect(cancelBtn).not.toBeNull();
    expect(builtinEnv.win.document.activeElement).toBe(cancelBtn);
    expect(bodyTextEl.textContent).toBe('测试取消键回车不误确认');
    expect(bodyTextEl.style.whiteSpace).toBe('pre-wrap');
    expect(bodyTextEl.style.overflow).toBe('auto');
    cancelBtn.dispatchEvent(new builtinEnv.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(builtinEnv.handlers.prefillTerminal).not.toHaveBeenCalled();
    expect(builtinEnv.win.document.querySelector('.pp-confirm-overlay')).toBeNull();

    // Clicking Confirm button on built-in dialog executes prefillTerminal!
    dispatchAction(builtinEnv.win, builtinEnv.frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'prefill-terminal',
      payload: { text: '点击确认后发送' },
    });
    const okBtn = builtinEnv.win.document.querySelector('.pp-confirm-ok');
    expect(okBtn).not.toBeNull();
    okBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(builtinEnv.handlers.prefillTerminal).toHaveBeenCalledWith('点击确认后发送', expect.objectContaining({ paneId: '%4' }));

    // Non-DOM fail-closed when neither DOM body nor window.confirm exists.
    const failClosedEnv = setupSecuredHost({}, { confirmPrefill: null });
    failClosedEnv.win.confirm = undefined;
    const origCreateEl = failClosedEnv.win.document.createElement;
    failClosedEnv.win.document.createElement = null;
    dispatchAction(failClosedEnv.win, failClosedEnv.frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'prefill-terminal',
      payload: { text: '无确认机制应拒绝' },
    });
    failClosedEnv.win.document.createElement = origCreateEl;
    await new Promise((r) => setTimeout(r, 0));
    expect(failClosedEnv.handlers.prefillTerminal).not.toHaveBeenCalled();

    // 3. Confirmed valid text shows the FULL sanitized text (no truncation!) and ignores spoofed payload.paneId.
    const { win, frame, handlers } = setupSecuredHost();
    const longText = 'PREFIX_' + 'A'.repeat(550) + '_TAIL_VISIBLE';
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'prefill-terminal',
      payload: { text: longText + '\nLINE2\x1b[31m\x07', paneId: '%999' },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(handlers.confirmPrefill).toHaveBeenCalledWith(
      longText + ' LINE2',
      expect.objectContaining({ paneId: '%4' }),
      expect.objectContaining({ message: expect.stringContaining('_TAIL_VISIBLE LINE2') }),
    );
    expect(handlers.prefillTerminal).toHaveBeenCalledTimes(1);
    expect(handlers.prefillTerminal).toHaveBeenCalledWith(
      longText + ' LINE2',
      expect.objectContaining({ paneId: '%4' }),
    );

    // 3b. Hidden / parked frames cannot invoke ANY of the 4 bridge actions (open-source, open-sibling, prefill-terminal, export-artifact download/copy).
    handlers.confirmPrefill.mockClear();
    frame.hidden = true;
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'prefill-terminal',
      payload: { text: '隐藏帧偷发' },
    });
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'open-source',
      payload: { path: 'src/index.js' },
    });
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'open-sibling',
      payload: { href: './detail.html' },
    });
    const hiddenDownloadSpy = vi.fn();
    win.PanelPresentation.setActionHandlers({ exportArtifact: hiddenDownloadSpy });
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'export-artifact',
      payload: { filename: 'bg.svg', mime: 'image/svg+xml', payload: VALID_SVG, mode: 'download' },
    });
    frame.hidden = false;
    const parkedWrap = win.document.createElement('div');
    parkedWrap.setAttribute('data-fp-parked', '1');
    win.document.body.appendChild(parkedWrap);
    parkedWrap.appendChild(frame);
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'prefill-terminal',
      payload: { text: '后台停放帧偷发' },
    });
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'open-source',
      payload: { path: 'src/index.js' },
    });
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'export-artifact',
      payload: { filename: 'parked.svg', mime: 'image/svg+xml', payload: VALID_SVG, mode: 'download' },
    });
    const desktopClosingWrap = win.document.createElement('div');
    desktopClosingWrap.className = 'fp-dock-desktop-closing';
    win.document.body.appendChild(desktopClosingWrap);
    desktopClosingWrap.appendChild(frame);
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'open-source',
      payload: { path: 'src/index.js' },
    });
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'prefill-terminal',
      payload: { text: '关闭动画中偷发' },
    });
    win.document.body.appendChild(frame);
    await new Promise((r) => setTimeout(r, 0));
    expect(handlers.confirmPrefill).not.toHaveBeenCalled();
    expect(handlers.openSource).not.toHaveBeenCalled();
    expect(handlers.openSibling).not.toHaveBeenCalled();
    expect(hiddenDownloadSpy).not.toHaveBeenCalled();
    expect(handlers.prefillTerminal).toHaveBeenCalledTimes(1);

    // 4. Rejects leading dash, empty, control-only, and >2000 chars without even prompting!
    handlers.confirmPrefill.mockClear();
    for (const badText of ['-t %9 evil', '   -flag', '', '  \n\r\t ', '\x00\x1b[31m', 'x'.repeat(2001)]) {
      dispatchAction(win, frame.contentWindow, {
        type: 'anymux:presentation-action',
        version: 2,
        action: 'prefill-terminal',
        payload: { text: badText },
      });
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(handlers.confirmPrefill).not.toHaveBeenCalled();
    expect(handlers.prefillTerminal).toHaveBeenCalledTimes(1);

    // 5. Detaching frame while confirmation is pending blocks delivery even if confirmed later.
    let resolvePending;
    const detachEnv = setupSecuredHost({}, {
      confirmPrefill: vi.fn(() => new Promise((r) => { resolvePending = r; })),
    });
    dispatchAction(detachEnv.win, detachEnv.frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'prefill-terminal',
      payload: { text: '关窗前发起' },
    });
    // Concurrent flood while pending is dropped.
    dispatchAction(detachEnv.win, detachEnv.frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'prefill-terminal',
      payload: { text: '并发弹窗轰炸' },
    });
    expect(detachEnv.handlers.confirmPrefill).toHaveBeenCalledTimes(1);
    detachEnv.frame.remove();
    resolvePending(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(detachEnv.handlers.prefillTerminal).not.toHaveBeenCalled();

    // 6. Missing paneId in registered context -> strictly rejected even if iframe sends paneId.
    const noPane = setupSecuredHost({ paneId: null, source: { serverId: 'local', paneId: null } });
    dispatchAction(noPane.win, noPane.frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'prefill-terminal',
      payload: { text: 'hello', paneId: '%4' },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(noPane.handlers.prefillTerminal).not.toHaveBeenCalled();
  });

  it('validates export-artifact MIME/size/PNG-magic/SVG-script and executes safe download & WKWebView/navigator copy', async () => {
    const { win, frame, handlers } = setupSecuredHost();
    const createObjectURL = vi.fn(() => 'blob:https://panel.test/1');
    const revokeObjectURL = vi.fn();
    win.URL.createObjectURL = createObjectURL;
    win.URL.revokeObjectURL = revokeObjectURL;
    const clicks = [];
    const origClick = win.HTMLAnchorElement.prototype.click;
    win.HTMLAnchorElement.prototype.click = function () { clicks.push({ download: this.download, href: this.href }); };

    // Illegal MIME, embedded script, fake PNG, bad mode, >10MB -> ALL rejected.
    const badExports = [
      { filename: 'evil.html', mime: 'text/html', payload: '<h1>evil</h1>', mode: 'download' },
      { filename: 'evil.js', mime: 'application/javascript', payload: 'alert(1)', mode: 'download' },
      { filename: 'xss.svg', mime: 'image/svg+xml', payload: '<svg><script>alert(1)</script></svg>', mode: 'download' },
      { filename: 'fake.svg', mime: 'image/svg+xml', payload: '<html>not svg</html>', mode: 'download' },
      { filename: 'fake.png', mime: 'image/png', payload: 'data:image/png;base64,bm90LWEtcG5n', mode: 'download' },
      { filename: 'huge.svg', mime: 'image/svg+xml', payload: '<svg>' + 'A'.repeat(10 * 1024 * 1024) + '</svg>', mode: 'download' },
      { filename: 'badmode.svg', mime: 'image/svg+xml', payload: VALID_SVG, mode: 'open' },
    ];
    for (const payload of badExports) {
      dispatchAction(win, frame.contentWindow, {
        type: 'anymux:presentation-action',
        version: 2,
        action: 'export-artifact',
        payload,
      });
    }
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(clicks).toHaveLength(0);

    // Valid SVG download with path-traversal filename -> sanitized to basename with .svg ext.
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'export-artifact',
      payload: { filename: '../../etc/arch', mime: 'image/svg+xml', payload: VALID_SVG, mode: 'download' },
    });
    expect(clicks).toEqual([{ download: 'arch.svg', href: 'blob:https://panel.test/1' }]);

    // Valid SVG copy -> requires confirmation, then calls navigator.clipboard.writeText.
    const writeText = vi.fn(async () => {});
    const write = vi.fn(async () => {});
    Object.defineProperty(win.navigator, 'clipboard', { value: { writeText, write }, configurable: true });
    win.ClipboardItem = class ClipboardItem { constructor(items) { this.items = items; } };

    // Copy denied by user confirmation -> MUST NOT touch clipboard!
    handlers.confirmExportCopy.mockResolvedValueOnce(false);
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'export-artifact',
      payload: { filename: 'arch.svg', mime: 'image/svg+xml', payload: VALID_SVG, mode: 'copy' },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(writeText).not.toHaveBeenCalled();

    // Copy from hidden / parked frame -> blocked before confirmation!
    handlers.confirmExportCopy.mockClear();
    frame.hidden = true;
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'export-artifact',
      payload: { filename: 'arch.svg', mime: 'image/svg+xml', payload: VALID_SVG, mode: 'copy' },
    });
    frame.hidden = false;
    await new Promise((r) => setTimeout(r, 0));
    expect(handlers.confirmExportCopy).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();

    // Built-in confirm dialog for export copy: Enter on focused Cancel must cancel (never touch clipboard!).
    const copyDialogEnv = setupSecuredHost({}, { confirmExportCopy: null });
    const blockedNativeCopy = vi.fn();
    copyDialogEnv.win.webkit = { messageHandlers: { anymuxClipboard: { postMessage: blockedNativeCopy } } };
    dispatchAction(copyDialogEnv.win, copyDialogEnv.frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'export-artifact',
      payload: { filename: 'arch.png', mime: 'image/png', payload: VALID_PNG_DATA_URL, mode: 'copy' },
    });
    const copyCancelBtn = copyDialogEnv.win.document.querySelector('.pp-confirm-cancel');
    expect(copyCancelBtn).not.toBeNull();
    expect(copyDialogEnv.win.document.activeElement).toBe(copyCancelBtn);
    copyCancelBtn.dispatchEvent(new copyDialogEnv.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(blockedNativeCopy).not.toHaveBeenCalled();

    // Non-DOM fail-closed when no confirmation prompt is available.
    const noConfirmCopy = setupSecuredHost({}, { confirmExportCopy: null });
    noConfirmCopy.win.confirm = undefined;
    const origCreateEl2 = noConfirmCopy.win.document.createElement;
    noConfirmCopy.win.document.createElement = null;
    const nativeBlocked = vi.fn();
    noConfirmCopy.win.webkit = { messageHandlers: { anymuxClipboard: { postMessage: nativeBlocked } } };
    dispatchAction(noConfirmCopy.win, noConfirmCopy.frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'export-artifact',
      payload: { filename: 'arch.png', mime: 'image/png', payload: VALID_PNG_DATA_URL, mode: 'copy' },
    });
    noConfirmCopy.win.document.createElement = origCreateEl2;
    await new Promise((r) => setTimeout(r, 0));
    expect(nativeBlocked).not.toHaveBeenCalled();

    // Confirmed SVG copy -> navigator.clipboard.writeText.
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'export-artifact',
      payload: { filename: 'arch.svg', mime: 'image/svg+xml', payload: VALID_SVG, mode: 'copy' },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(writeText).toHaveBeenCalledWith(VALID_SVG);

    // Confirmed PNG copy via navigator.clipboard when WKWebView handler is absent.
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'export-artifact',
      payload: { filename: 'arch.png', mime: 'image/png', payload: VALID_PNG_DATA_URL, mode: 'copy' },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(write).toHaveBeenCalledTimes(1);

    // Confirmed PNG copy via WKWebView anymuxClipboard handler when present.
    const nativePost = vi.fn();
    win.webkit = { messageHandlers: { anymuxClipboard: { postMessage: nativePost } } };
    dispatchAction(win, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'export-artifact',
      payload: { filename: 'arch.png', mime: 'image/png', payload: VALID_PNG_DATA_URL, mode: 'copy' },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(nativePost).toHaveBeenCalledWith({ pngBase64: VALID_PNG_BASE64 });
    expect(handlers.toast).toHaveBeenCalledWith('已复制 PNG 到剪贴板', false);

    win.HTMLAnchorElement.prototype.click = origClick;
  });
});

describe('FilePreview + agent-docs visual artifact integration', () => {
  it('classifies .viz.html, .diagram.html, and .explainer.html as background auto-open while keeping plain .html/.md as draft', () => {
    expect(classifyDoc('/w/p/.anymux/docs/arch.viz.html')).toMatchObject({ kind: 'diagram', label: '图表', open: 'background' });
    expect(classifyDoc('/w/p/.anymux/docs/flow.diagram.html')).toMatchObject({ kind: 'diagram', label: '图表', open: 'background' });
    expect(classifyDoc('/w/p/.anymux/docs/review.explainer.html')).toMatchObject({ kind: 'explainer', label: '讲解页', open: 'background' });
    expect(classifyDoc('C:\\w\\p\\.anymux\\docs\\arch.viz.html')).toMatchObject({ kind: 'diagram', label: '图表', open: 'background' });
    expect(classifyDoc('/w/p/.anymux/docs/notes.html')).toMatchObject({ kind: 'draft', label: '草稿', open: 'activate' });
    expect(classifyDoc('/w/p/.anymux/docs/notes.md')).toMatchObject({ kind: 'draft', label: '草稿', open: 'activate' });
    expect(classifyDoc('/w/p/.anymux/docs/sub/arch.viz.html')).toBeNull();
  });

  it('wires PanelPresentation context + confirmed prefill-terminal, backfills trusted projectRoot, and shows diagram/explainer source-bar hints', async () => {
    const dom = new JSDOM('<div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div>', {
      url: 'https://panel.test/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const { window } = dom;
    windows.push(window);
    Object.defineProperty(window, 'innerWidth', { value: 1440 });

    const sent = [];
    const toast = vi.fn();
    const confirmAction = vi.fn(async () => true);
    let activeDocMeta = { kind: 'diagram', label: '图表', owner: 'anymux', proposal: null };
    let activeProjectRoot = null;

    let liveWorkspaceInstance = '1:1';
    let releaseAsyncInfo = null;
    const fetchMock = vi.fn(async (url) => {
      const parsed = new URL(url, window.location.href);
      if (parsed.pathname === '/api/preview-sites') {
        return { ok: false, status: 404, json: async () => ({ success: false }) };
      }
      const p = parsed.searchParams.get('path');
      if (parsed.pathname.endsWith('/info')) {
        if (p && p.endsWith('slow-restart.viz.html')) {
          await new Promise((resolve) => { releaseAsyncInfo = resolve; });
        }
        return { status: 200, json: async () => ({ success: true, data: { absPath: p, isText: true, isHtml: true, language: 'html', size: OPTIN_HTML.length, mtimeMs: 1 } }) };
      }
      if (parsed.pathname.endsWith('/raw')) {
        return { ok: true, status: 200, text: async () => OPTIN_HTML };
      }
      throw new Error('Unexpected fetch: ' + url);
    });
    window.fetch = fetchMock;
    window.Api = { activeServerId: () => 'local', nodeUrl: (_s, p) => p };
    window.AppShell = {
      workspace: () => ({ complete: true, instanceId: liveWorkspaceInstance, sessions: [{ id: '$1', windows: [{ id: '@0', panes: [{ id: '%4', index: 4, command: 'codex' }] }] }] }),
    };
    window.Blocks = {
      icon: () => '',
      rendererFor: () => null,
      ui: {
        el: (t) => window.document.createElement(t),
        button: () => window.document.createElement('button'),
        iconButton: () => window.document.createElement('button'),
        errorText: String,
        toast,
        confirmAction,
        selectedContext: () => ({ serverId: 'local', paneId: '%4' }),
        client: () => ({
          get: vi.fn(async (_u, params) => ({
            path: params.path,
            doc: activeDocMeta,
            ...(activeProjectRoot ? { projectRoot: activeProjectRoot } : {}),
          })),
          send: vi.fn(async (method, path, body) => { sent.push([method, path, body]); return {}; }),
        }),
      },
    };
    window.eval(themesSrc);
    window.eval(panelPresSrc);
    new Function('window', 'document', 'fetch', 'Auth', previewSrc)(window, window.document, fetchMock, undefined);
    window.eval(agentDocsBarSrc);
    window.FilePreview.switchDockContext('local', '@0', '1:1');

    await window.FilePreview.openDocked('/repo/.anymux/docs/arch.viz.html', '%4');
    await new Promise((r) => setTimeout(r, 0));

    // Verify source-bar diagram chip & hint.
    const chip = window.document.querySelector('.fp-dock .ad-chip');
    expect(chip.textContent).toBe('图表');
    expect(chip.title).toContain('交互图表，不进 git');

    // Verify PanelPresentation context captures original serverInstance ('1:1') at mount time
    // and sends THAT original instance even if tmux restarts later ('2:2')!
    const frame = window.document.querySelector('.fp-dock .fp-html-wrap iframe');
    expect(frame.getAttribute('data-panel-presentation')).toBe('1');
    expect(window.PanelPresentation.getContext(frame)).toMatchObject({
      filePath: '/repo/.anymux/docs/arch.viz.html',
      baseDir: '/repo/.anymux/docs',
      projectRoot: '/repo',
      paneId: '%4',
      serverInstance: '1:1',
    });

    liveWorkspaceInstance = '2:2';
    dispatchAction(window, frame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'prefill-terminal',
      payload: { text: '分析 Auth 模块\n边界条件' },
    });
    // Click Confirm on built-in self-contained host dialog.
    const hostOkBtn = window.document.querySelector('.pp-confirm-ok');
    expect(hostOkBtn).not.toBeNull();
    hostOkBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual([
      ['POST', '/api/agent-docs/reply', { paneId: '%4', text: '分析 Auth 模块 边界条件', serverInstance: '1:1' }],
    ]);
    expect(toast).toHaveBeenCalledWith('已填入终端，确认后按回车发送', { error: false });

    // Regression: tmux restarts from '1:1' -> '2:2' WHILE async file load is still in flight!
    // serverInstance MUST be pinned at open initiation ('1:1'), NOT read lazily in _decorate ('2:2')!
    liveWorkspaceInstance = '1:1';
    const slowOpen = window.FilePreview.openDocked('/repo/.anymux/docs/slow-restart.viz.html', '%4');
    await new Promise((r) => setTimeout(r, 0));
    liveWorkspaceInstance = '2:2';
    releaseAsyncInfo();
    await slowOpen;
    await new Promise((r) => setTimeout(r, 0));
    const slowFrame = window.document.querySelector('.fp-dock .fp-html-wrap iframe');
    expect(window.PanelPresentation.getContext(slowFrame)).toMatchObject({
      filePath: '/repo/.anymux/docs/slow-restart.viz.html',
      paneId: '%4',
      serverInstance: '1:1',
    });
    dispatchAction(window, slowFrame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'prefill-terminal',
      payload: { text: '重启前发起打开' },
    });
    window.document.querySelector('.pp-confirm-ok').click();
    await new Promise((r) => setTimeout(r, 0));
    expect(sent.at(-1)).toEqual([
      'POST', '/api/agent-docs/reply', { paneId: '%4', text: '重启前发起打开', serverInstance: '1:1' },
    ]);

    // Verify explainer hint as well.
    activeDocMeta = { kind: 'explainer', label: '讲解页', owner: 'anymux', proposal: null };
    await window.FilePreview.openDocked('/repo/.anymux/docs/review.explainer.html', '%4');
    await new Promise((r) => setTimeout(r, 0));
    const expChip = window.document.querySelector('.fp-dock .ad-chip');
    expect(expChip.textContent).toBe('讲解页');
    expect(expChip.title).toContain('一页讲解，不进 git');

    // Verify unknown path outside .anymux/docs starts without projectRoot and receives trusted projectRoot from /api/agent-docs/info.
    activeDocMeta = null;
    activeProjectRoot = '/workspace/app';
    await window.FilePreview.openDocked('/workspace/app/reports/custom.html', '%4');
    await new Promise((r) => setTimeout(r, 0));
    const customFrame = window.document.querySelector('.fp-dock .fp-html-wrap iframe');
    expect(window.PanelPresentation.getContext(customFrame)).toMatchObject({
      filePath: '/workspace/app/reports/custom.html',
      baseDir: '/workspace/app/reports',
      projectRoot: '/workspace/app',
      paneId: '%4',
    });
    expect(window.PanelPresentation.getTheme(customFrame).capabilities).toContain('open-source');
  });

  it('preserves original serverInstance across mobile deferred sibling drilldown when tmux restarts before activation', async () => {
    const dom = new JSDOM('<div class="ms-app mode-terminal"><main class="ms-main"><div class="terminal-view"></div></main></div>', {
      url: 'https://panel.test/',
      runScripts: 'outside-only',
      pretendToBeVisual: true,
    });
    const { window } = dom;
    windows.push(window);
    Object.defineProperty(window, 'innerWidth', { value: 375 });
    window.MobileUI = { isMobile: () => true };

    const sent = [];
    let liveWorkspaceInstance = '1:1';
    const fetchMock = vi.fn(async (url) => {
      const parsed = new URL(url, window.location.href);
      if (parsed.pathname === '/api/preview-sites') {
        return { ok: false, status: 404, json: async () => ({ success: false }) };
      }
      const p = parsed.searchParams.get('path');
      if (parsed.pathname.endsWith('/info')) {
        return { status: 200, json: async () => ({ success: true, data: { absPath: p, isText: true, isHtml: true, language: 'html', size: OPTIN_HTML.length, mtimeMs: 1 } }) };
      }
      if (parsed.pathname.endsWith('/raw')) {
        return { ok: true, status: 200, text: async () => OPTIN_HTML };
      }
      throw new Error('Unexpected fetch: ' + url);
    });
    window.fetch = fetchMock;
    window.Api = { activeServerId: () => 'local', nodeUrl: (_s, p) => p };
    window.AppShell = {
      workspace: () => ({ complete: true, instanceId: liveWorkspaceInstance, sessions: [{ id: '$1', windows: [{ id: '@0', panes: [{ id: '%4', index: 4, command: 'codex' }] }] }] }),
    };
    window.Blocks = {
      icon: () => '',
      rendererFor: () => null,
      ui: {
        el: (t) => window.document.createElement(t),
        button: () => window.document.createElement('button'),
        iconButton: () => window.document.createElement('button'),
        errorText: String,
        toast: vi.fn(),
        selectedContext: () => ({ serverId: 'local', paneId: '%4' }),
        client: () => ({
          get: vi.fn(async (_u, params) => ({ path: params.path, doc: null })),
          send: vi.fn(async (method, path, body) => { sent.push([method, path, body]); return {}; }),
        }),
      },
    };
    window.eval(themesSrc);
    window.eval(panelPresSrc);
    new Function('window', 'document', 'fetch', 'Auth', previewSrc)(window, window.document, fetchMock, undefined);
    window.FilePreview.switchDockContext('local', '@0', '1:1');

    // Open parent page under instance '1:1' and reveal mobile drawer so activeVisibleTab is visible.
    await window.FilePreview.openDocked('/repo/.anymux/docs/parent.viz.html', '%4', { revealOverlay: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(window.FilePreview.isMobileDrawerOpen()).toBe(true);

    const parentFrame = window.document.querySelector('.fp-dock .fp-html-wrap iframe');
    expect(window.PanelPresentation.getContext(parentFrame)).toMatchObject({
      filePath: '/repo/.anymux/docs/parent.viz.html',
      paneId: '%4',
      serverInstance: '1:1',
    });

    // Parent page triggers open-sibling -> mobile defers child tab creation while _pendingPresentationInstance is cleared on return.
    dispatchAction(window, parentFrame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'open-sibling',
      payload: { href: './child.viz.html' },
    });
    await new Promise((r) => setTimeout(r, 0));

    const tabButtons = window.document.querySelectorAll('.fp-dock .fp-dock-tab');
    expect(tabButtons).toHaveLength(2);

    // Tmux restarts from '1:1' -> '2:2' BEFORE user activates the deferred child tab!
    liveWorkspaceInstance = '2:2';
    tabButtons[1].click();
    await new Promise((r) => setTimeout(r, 20));

    const childFrames = window.document.querySelectorAll('.fp-dock .fp-html-wrap iframe');
    const childFrame = childFrames[childFrames.length - 1];
    expect(window.PanelPresentation.getContext(childFrame)).toMatchObject({
      filePath: '/repo/.anymux/docs/child.viz.html',
      paneId: '%4',
      serverInstance: '1:1',
    });

    // Prefill from hydrated child tab MUST still carry original '1:1', never '2:2'!
    dispatchAction(window, childFrame.contentWindow, {
      type: 'anymux:presentation-action',
      version: 2,
      action: 'prefill-terminal',
      payload: { text: '移动端延迟下钻预填' },
    });
    const okBtn = window.document.querySelector('.pp-confirm-ok');
    expect(okBtn).not.toBeNull();
    okBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual([
      ['POST', '/api/agent-docs/reply', { paneId: '%4', text: '移动端延迟下钻预填', serverInstance: '1:1' }],
    ]);
  });
});
