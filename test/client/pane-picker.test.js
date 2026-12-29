import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import {
  PANE_PICKER_KINDS,
  clearInstalledAgentsCache,
  closeActivePanePicker,
  openPanePicker,
} from '../../plugins/workbench/client/pane-picker.js';
import { readNativeTerminalGeometry } from '../../plugins/workbench/client/terminal/native-bridge.js';
import { SeamWindowSession } from '../../plugins/workbench/client/seam-window-session.js';

describe('PanePicker Scheme 1 desktop popover and mobile bottom sheet', () => {
  const cleanups = [];
  afterEach(() => {
    clearInstalledAgentsCache();
    while (cleanups.length) cleanups.pop()();
  });

  function makeDom({ width = 1280, height = 800, mobile = false, loadIcons = false } = {}) {
    const dom = new JSDOM('<!doctype html><html><body><button id="opener" style="width:28px;height:28px">+</button></body></html>', {
      url: 'http://localhost:3888/',
      runScripts: 'outside-only',
    });
    Object.defineProperty(dom.window, 'innerWidth', { value: width, configurable: true });
    Object.defineProperty(dom.window, 'innerHeight', { value: height, configurable: true });
    dom.window.MobileUI = { isMobile: () => mobile };
    if (loadIcons) {
      dom.window.eval(readFileSync('plugins/ui/client/js/icon-registry.js', 'utf8'));
      dom.window.eval(readFileSync('plugins/ui/client/js/agent-icons-data.js', 'utf8'));
      dom.window.eval(readFileSync('plugins/ui/client/js/agent-status.js', 'utf8'));
    }
    cleanups.push(() => dom.window.close());
    return dom;
  }

  it('opens an anchored lightweight popover with no modal scrim or placement toggles, supports Enter create and Escape/outside close', async () => {
    const dom = makeDom({ loadIcons: true });
    const doc = dom.window.document;
    const opener = doc.getElementById('opener');
    opener.getBoundingClientRect = () => ({ left: 1000, right: 1028, top: 44, bottom: 72, width: 28, height: 28 });
    opener.focus();

    const p1 = openPanePicker(dom.window, { anchorEl: opener, defaultDirection: 'standalone', allowStandalone: true });
    // Lightweight popover: NO modal-overlay and NO aria-modal, NO placement toggles, and label avoids modal-input chrome
    expect(doc.querySelector('.modal-overlay.wb-pane-picker-overlay')).toBeNull();
    const pop = doc.querySelector('.wb-pane-picker-popover');
    expect(pop).not.toBeNull();
    expect(pop.hasAttribute('aria-modal')).toBe(false);
    expect(doc.querySelector('.wb-pane-picker-placements')).toBeNull();
    expect(doc.activeElement?.classList.contains('wb-pane-picker-label')).toBe(true);
    expect(doc.activeElement?.classList.contains('modal-input')).toBe(false);
    expect(parseFloat(pop.style.top)).toBeGreaterThanOrEqual(52);
    expect(doc.querySelectorAll('[data-picker-kind]')).toHaveLength(PANE_PICKER_KINDS.length);
    expect(doc.querySelector('[data-picker-kind="terminal"] svg[data-icon="terminal"]')).not.toBeNull();

    doc.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await expect(p1).resolves.toEqual({
      kind: 'terminal',
      direction: 'standalone',
      label: '',
      payload: '',
    });
    expect(doc.querySelector('.wb-pane-picker-popover')).toBeNull();
    expect(doc.activeElement).toBe(opener);

    // Escape cancels and restores focus
    const p2 = openPanePicker(dom.window, { anchorEl: opener, defaultDirection: 'vertical' });
    doc.querySelector('.wb-pane-picker-box').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await expect(p2).resolves.toBeNull();
    expect(doc.activeElement).toBe(opener);

    // Pointerdown outside cancels and removes document listener cleanly
    const p3 = openPanePicker(dom.window, { anchorEl: opener });
    doc.body.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }));
    await expect(p3).resolves.toBeNull();
  });

  it('fetches and caches installed agents via /n/:serverId, renders native icons + live title previews without tearing down DOM, and launches with 1 click or ArrowDown+Enter', async () => {
    const dom = makeDom({ loadIcons: true });
    const doc = dom.window.document;
    const sampleAgents = [
      { id: 'antigravity', label: 'Antigravity', bin: 'agy', icon: 'antigravity' },
      { id: 'claude', label: 'Claude Code', bin: 'claude', icon: 'claude' },
      { id: 'codex', label: 'Codex', bin: 'codex', icon: 'codex' },
    ];
    const apiGet = vi.fn(async (url) => {
      if (url.includes('/api/workspace/agents')) return { agents: sampleAgents };
      return {};
    });
    dom.window.Api = {
      nodeUrl: (serverId, path) => (serverId === 'local' ? path : `/n/${encodeURIComponent(serverId)}${path}`),
      get: apiGet,
    };

    const p1 = openPanePicker(dom.window, { serverId: 'prod-1', defaultDirection: 'horizontal' });
    await vi.waitFor(() => {
      expect(doc.querySelectorAll('.wb-pane-picker-agent-row')).toHaveLength(3);
    });
    expect(apiGet).toHaveBeenCalledTimes(1);
    expect(apiGet).toHaveBeenCalledWith('/n/prod-1/api/workspace/agents');

    // Native brand icons rendered inside agent rows
    expect(doc.querySelector('[data-picker-agent="claude"] .agent-app-icon.is-kind-claude svg')).not.toBeNull();
    expect(doc.querySelector('[data-picker-agent="antigravity"] .agent-app-icon.is-kind-antigravity img')).not.toBeNull();

    // Typing updates → <name> previews in place without losing DOM identity or composition
    const labelInput = doc.querySelector('.wb-pane-picker-label');
    const claudeRow = doc.querySelector('[data-picker-agent="claude"]');
    labelInput.value = '修鉴权';
    labelInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    expect(doc.querySelector('[data-picker-agent="claude"]')).toBe(claudeRow);
    expect(claudeRow.querySelector('.wb-pane-picker-agent-preview')?.textContent).toBe('→ 修鉴权');

    // IME composing Enter/Escape must not submit or close prematurely
    labelInput.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
    expect(doc.querySelector('.wb-pane-picker-popover')).not.toBeNull();

    // Click launches Claude directly and remembers it as default engine
    claudeRow.click();
    await expect(p1).resolves.toEqual({
      kind: 'terminal',
      agent: 'claude',
      direction: 'horizontal',
      label: '修鉴权',
      payload: '',
    });

    // Re-opening hits 30s client cache AND shows remembered Claude icon in titlehead
    const p2 = openPanePicker(dom.window, { serverId: 'prod-1', defaultDirection: 'standalone', allowStandalone: true });
    expect(apiGet).toHaveBeenCalledTimes(1);
    expect(doc.querySelector('.wb-pane-picker-titlehead-icon .agent-app-icon.is-kind-claude')).not.toBeNull();
    expect(doc.querySelector('[data-picker-agent="claude"]')?.classList.contains('is-default')).toBe(true);

    // ArrowDown twice moves highlight from default -> antigravity -> claude; ArrowUp moves back to antigravity
    const input2 = doc.querySelector('.wb-pane-picker-label');
    input2.value = '排查问题';
    input2.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    input2.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(doc.querySelector('[data-picker-agent="antigravity"]')?.classList.contains('is-kbd-active')).toBe(true);
    input2.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await expect(p2).resolves.toEqual({
      kind: 'terminal',
      agent: 'antigravity',
      direction: 'standalone',
      label: '排查问题',
      payload: '',
    });

    // Clicking "终端" resets remembered engine back to plain terminal
    const p3 = openPanePicker(dom.window, { serverId: 'prod-1', defaultDirection: 'horizontal' });
    doc.querySelector('.wb-pane-picker-label').value = '日志';
    doc.querySelector('[data-picker-kind="terminal"]').click();
    await expect(p3).resolves.toEqual({
      kind: 'terminal',
      direction: 'horizontal',
      label: '日志',
      payload: '',
    });
    const p4 = openPanePicker(dom.window, { serverId: 'prod-1', defaultDirection: 'horizontal' });
    expect(doc.querySelector('.wb-pane-picker-titlehead-icon svg[data-icon="terminal"]')).not.toBeNull();
    doc.querySelector('.wb-pane-picker-confirm').click();
    await expect(p4).resolves.toEqual({ kind: 'terminal', direction: 'horizontal', label: '', payload: '' });
  });

  it('supports inline URL/path expansion with 2-stage Escape, dock-tab promotion, low-frequency more menu, and switch mode', async () => {
    const dom = makeDom({ loadIcons: true });
    const doc = dom.window.document;
    dom.window.__anymuxStatus = {
      sessions: [{ windowDetails: [{ name: 'dev', panes: [{ command: 'vite', ports: [5173, 3888] }] }] }],
    };
    dom.window.Api = {
      nodeUrl: (serverId, path) => (serverId === 'local' ? path : `/n/${serverId}${path}`),
      get: vi.fn(async (url) => {
        if (url.includes('/api/ports')) return { byPane: { '%1': { ports: [3000], command: 'next' } } };
        if (url.includes('/api/files/index')) return { root: '/repo', files: ['src/app.js', 'README.md'] };
        if (url.includes('/api/git/status')) return { root: '/repo' };
        if (url.includes('/api/workspace/agents')) return { agents: [{ id: 'claude', label: 'Claude Code', bin: 'claude', icon: 'claude' }] };
        return {};
      }),
    };

    const dockTabs = [{ kind: 'dock-tab', tabType: 'file', tabId: 7, richKind: 'doc', path: '/repo/NOTES.md', label: 'NOTES.md' }];
    const pDock = openPanePicker(dom.window, { dockTabs, serverId: 'local', paneId: '%1' });
    const dockEl = doc.querySelector('.wb-pane-picker-dock');
    const agentsEl = doc.querySelector('.wb-pane-picker-agents');
    expect(dockEl).not.toBeNull();
    // Placed below agentsWrap so tools + agents always take priority; collapsed by default
    expect(agentsEl.compareDocumentPosition(dockEl) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(doc.querySelector('.wb-pane-picker-dock-list')?.hidden).toBe(true);
    expect(doc.querySelector('.wb-pane-picker-chip.is-dock-tab .wb-pane-picker-chip-badge')?.textContent).toBe('文档');
    doc.querySelector('.wb-pane-picker-dock-toggle').click();
    expect(doc.querySelector('.wb-pane-picker-dock-list')?.hidden).toBe(false);
    doc.querySelector('.wb-pane-picker-chip.is-dock-tab').click();
    await expect(pDock).resolves.toMatchObject({ action: 'promote-dock', dockTab: dockTabs[0], direction: 'horizontal' });

    // Browser expands inline param row, marks button selected immediately, collapses on first Escape, then confirms
    const pBrowser = openPanePicker(dom.window, { serverId: 'local', paneId: '%1' });
    doc.querySelector('.wb-pane-picker-label').value = '前端预览';
    const browserBtn = doc.querySelector('[data-picker-kind="browser"]');
    browserBtn.click();
    const paramRow = doc.querySelector('.wb-pane-picker-param-row');
    expect(paramRow.hidden).toBe(false);
    expect(browserBtn.classList.contains('is-selected')).toBe(true);
    expect(browserBtn.getAttribute('aria-selected')).toBe('true');
    await vi.waitFor(() => {
      const chips = Array.from(doc.querySelectorAll('.wb-pane-picker-suggestions .wb-pane-picker-chip'));
      expect(chips.some((c) => c.textContent.includes(':3000'))).toBe(true);
      expect(chips.some((c) => c.textContent.includes(':5173'))).toBe(true);
    });
    // First Escape collapses param row
    doc.querySelector('.wb-pane-picker-box').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(doc.querySelector('.wb-pane-picker-popover')).not.toBeNull();
    expect(paramRow.hidden).toBe(true);
    // Label preserved -> reopen browser -> pick chip -> confirm
    expect(doc.querySelector('.wb-pane-picker-label').value).toBe('前端预览');
    doc.querySelector('[data-picker-kind="browser"]').click();
    await vi.waitFor(() => {
      const chip3000 = Array.from(doc.querySelectorAll('.wb-pane-picker-suggestions .wb-pane-picker-chip')).find((c) => c.textContent.includes(':3000'));
      expect(chip3000).toBeTruthy();
    });
    const chip3000 = Array.from(doc.querySelectorAll('.wb-pane-picker-suggestions .wb-pane-picker-chip')).find((c) => c.textContent.includes(':3000'));
    chip3000.click();
    doc.querySelector('.wb-pane-picker-confirm').click();
    await expect(pBrowser).resolves.toEqual({
      kind: 'browser',
      direction: 'horizontal',
      label: '前端预览',
      payload: { url: 'http://localhost:3000' },
    });

    // Low-frequency "更多" reveals ports/worktrees/sessions/automations and launches 1-click
    const pMore = openPanePicker(dom.window, { serverId: 'local', paneId: '%1' });
    const moreGrid = doc.querySelector('.wb-pane-picker-more-grid');
    expect(moreGrid.hidden).toBe(true);
    doc.querySelector('.wb-pane-picker-more-btn').click();
    expect(moreGrid.hidden).toBe(false);
    doc.querySelector('[data-picker-kind="ports"]').click();
    await expect(pMore).resolves.toEqual({
      kind: 'ports',
      direction: 'horizontal',
      label: '',
      payload: '',
    });

    // Switch mode hides agents, dock & param-close button, and pre-fills git repo for diff
    const pSwitch = openPanePicker(dom.window, { title: '切换窗格类型', mode: 'switch', hidePlacement: true, hideAgents: true, defaultKind: 'doc', paneId: '%1' });
    expect(doc.querySelector('.wb-pane-picker-agents')?.hidden).toBe(true);
    expect(doc.querySelector('.wb-pane-picker-dock')).toBeNull();
    expect(doc.querySelector('.wb-pane-picker-param-close')?.hidden).toBe(true);
    doc.querySelector('[data-picker-kind="diff"]').click();
    await vi.waitFor(() => {
      expect(doc.querySelector('.wb-pane-picker-param').value).toBe('/repo');
    });
    doc.querySelector('.wb-pane-picker-confirm').click();
    await expect(pSwitch).resolves.toEqual({
      kind: 'diff',
      direction: 'horizontal',
      label: '',
      payload: { path: '/repo' },
    });
  });

  it('scopes remembered default engine by serverId and does not reset it when pressing Enter while agents are loading or unavailable', async () => {
    const dom = makeDom({ loadIcons: true });
    const doc = dom.window.document;
    let resolveDelayed = null;
    let callIdx = 0;
    dom.window.Api = {
      nodeUrl: (serverId, path) => (serverId === 'local' ? path : `/n/${serverId}${path}`),
      get: vi.fn(async () => {
        callIdx += 1;
        if (callIdx === 1) return { agents: [{ id: 'claude', label: 'Claude Code', bin: 'claude', icon: 'claude' }] };
        if (callIdx === 2) return new Promise((r) => { resolveDelayed = r; });
        return { agents: [] };
      }),
    };

    const p1 = openPanePicker(dom.window, { serverId: 'alpha' });
    await vi.waitFor(() => {
      expect(doc.querySelector('[data-picker-agent="claude"]')).not.toBeNull();
    });
    doc.querySelector('[data-picker-agent="claude"]').click();
    await expect(p1).resolves.toMatchObject({ kind: 'terminal', agent: 'claude' });

    // Clear cache & open before slow GET resolves -> Enter launches plain shell without wiping 'alpha' preference
    clearInstalledAgentsCache();
    const pPending = openPanePicker(dom.window, { serverId: 'alpha' });
    doc.querySelector('.wb-pane-picker-confirm').click();
    await expect(pPending).resolves.toEqual({ kind: 'terminal', direction: 'horizontal', label: '', payload: '' });
    resolveDelayed?.({ agents: [{ id: 'claude', label: 'Claude Code', bin: 'claude', icon: 'claude' }] });

    // Switching to basic server returning [] does not affect 'alpha', and 'alpha' still recalls claude
    clearInstalledAgentsCache();
    const pBasic = openPanePicker(dom.window, { serverId: 'basic-ssh' });
    await Promise.resolve();
    doc.querySelector('.wb-pane-picker-confirm').click();
    await expect(pBasic).resolves.toEqual({ kind: 'terminal', direction: 'horizontal', label: '', payload: '' });

    clearInstalledAgentsCache();
    callIdx = 0; // returns claude again for alpha
    const pAlphaAgain = openPanePicker(dom.window, { serverId: 'alpha' });
    await vi.waitFor(() => {
      expect(doc.querySelector('.wb-pane-picker-titlehead-icon .agent-app-icon.is-kind-claude')).not.toBeNull();
    });
    closeActivePanePicker(doc);
    await expect(pAlphaAgain).resolves.toBeNull();
  });

  it('keeps macOS native terminal live and triggers ResizeObserver resync when .wb-pane-picker-popover expands asynchronously', async () => {
    const dom = makeDom();
    const doc = dom.window.document;
    const observed = new Map();
    let roCallback = null;
    dom.window.ResizeObserver = class {
      constructor(cb) { roCallback = cb; }
      observe(el) { observed.set(el, true); }
      unobserve(el) { observed.delete(el); }
      disconnect() { observed.clear(); }
    };
    const posted = [];
    dom.window.__anymuxNativeTerminal = true;
    dom.window.webkit = {
      messageHandlers: { anymuxNativeTerminal: { postMessage: (msg) => posted.push(msg) } },
    };
    dom.window.requestAnimationFrame = (cb) => dom.window.setTimeout(cb, 0);
    dom.window.cancelAnimationFrame = (id) => dom.window.clearTimeout(id);
    class MockWS {
      send() {}
      close() {}
    }
    dom.window.WebSocket = MockWS;

    const host = doc.createElement('div');
    host.getBoundingClientRect = () => ({ x: 0, y: 0, width: 1200, height: 760 });
    doc.body.append(host);

    let resolveAgents = null;
    dom.window.Api = {
      nodeUrl: (_s, p) => p,
      get: vi.fn(() => new Promise((r) => { resolveAgents = r; })),
    };

    const session = new SeamWindowSession(dom.window, {
      container: host,
      target: { serverId: 'local', instanceId: '1:1', sessionId: '$1', windowId: '@1', clientId: 'client-1' },
      nativeTerminal: true,
    });
    session.parked = false;
    session.visible = true;
    session._observeNativeGeometry();

    const p = openPanePicker(dom.window, { serverId: 'local' });
    const popover = doc.querySelector('.wb-pane-picker-popover');
    expect(popover).not.toBeNull();
    let popHeight = 115;
    popover.getBoundingClientRect = () => ({ x: 460, y: 84, width: 284, height: popHeight });

    await vi.waitFor(() => {
      expect(observed.has(popover)).toBe(true);
    });

    const panes = new Map([['%1', { paneId: '%1', nativePlaceholder: host }]]);
    const initialGeo = readNativeTerminalGeometry(dom.window, host, panes, () => true, { visible: true, dragging: false });
    expect(initialGeo.obscured).toBe(false);
    expect(initialGeo.blocked).toBe(true);
    expect(initialGeo.panes[0].occlusions).toEqual([{ x: 460, y: 84, width: 284, height: 115 }]);

    // Simulate async agent load growing popover height -> ResizeObserver schedules fresh native geometry update
    const scheduleSpy = vi.spyOn(session, '_scheduleNativeGeometry');
    resolveAgents?.({ agents: [{ id: 'claude', label: 'Claude Code', bin: 'claude', icon: 'claude' }] });
    await vi.waitFor(() => {
      expect(doc.querySelector('[data-picker-agent="claude"]')).not.toBeNull();
    });
    popHeight = 348;
    roCallback?.([{ target: popover }]);
    expect(scheduleSpy).toHaveBeenCalled();

    const grownGeo = readNativeTerminalGeometry(dom.window, host, panes, () => true, { visible: true, dragging: false });
    expect(grownGeo.panes[0].occlusions).toEqual([{ x: 460, y: 84, width: 284, height: 348 }]);

    closeActivePanePicker(doc);
    await expect(p).resolves.toBeNull();
    await vi.waitFor(() => {
      expect(observed.has(popover)).toBe(false);
    });
    session.dispose();
  });

  it('keeps mobile sheet focused on 4 core kinds plus detected agents with AnymuxBackStack and zero auto-focus', async () => {
    const dom = makeDom({ width: 390, mobile: true, loadIcons: true });
    const doc = dom.window.document;
    dom.window.eval(readFileSync('plugins/ui/client/js/mobile-back-stack.js', 'utf8'));
    dom.window.Api = {
      nodeUrl: (serverId, path) => (serverId === 'local' ? path : `/n/${serverId}${path}`),
      get: vi.fn(async (url) => {
        if (url.includes('/api/files/index')) return { root: '/repo', files: ['README.md'] };
        if (url.includes('/api/git/status')) return { root: '/repo' };
        if (url.includes('/api/workspace/agents')) return { agents: [{ id: 'codex', label: 'Codex', bin: 'codex', icon: 'codex' }] };
        return {};
      }),
    };

    const dockTabs = [{ kind: 'dock-tab', tabType: 'file', tabId: 7, richKind: 'doc', path: '/repo/NOTES.md', label: 'NOTES.md' }];
    const pMobile = openPanePicker(dom.window, { dockTabs, allowStandalone: true, serverId: 'local', paneId: '%1' });
    expect(doc.querySelector('.wb-pane-picker-overlay')?.classList.contains('is-mobile-sheet')).toBe(true);
    expect(doc.querySelector('.wb-pane-picker-title')?.textContent).toBe('新建 / 打开');
    expect(doc.querySelector('.wb-pane-picker-placements')).toBeNull();
    expect(doc.querySelector('.wb-pane-picker-dock')).toBeNull();
    expect(doc.querySelector('[data-picker-kind="terminal"] svg[data-icon="terminal"]')).not.toBeNull();
    // Mobile open does not auto-focus inputs
    expect(doc.activeElement).not.toBe(doc.querySelector('.wb-pane-picker-label'));
    expect(dom.window.AnymuxBackStack.has('wb-pane-picker')).toBe(true);
    expect(Array.from(doc.querySelectorAll('.wb-pane-picker-card')).map((c) => c.dataset.pickerKind)).toEqual([
      'terminal',
      'doc',
      'diff',
      'browser',
    ]);
    expect(doc.querySelector('.wb-pane-picker-confirm')?.textContent).toBe('创建终端');

    doc.querySelector('[data-picker-kind="diff"]').click();
    expect(doc.activeElement).not.toBe(doc.querySelector('.wb-pane-picker-param'));
    expect(doc.querySelector('.wb-pane-picker-confirm')?.textContent).toBe('打开');
    await vi.waitFor(() => {
      expect(doc.querySelector('.wb-pane-picker-param').value).toBe('/repo');
    });
    doc.querySelector('.wb-pane-picker-confirm').click();
    await expect(pMobile).resolves.toEqual({
      kind: 'diff',
      direction: 'horizontal',
      label: '',
      payload: { path: '/repo' },
    });
    expect(dom.window.AnymuxBackStack.has('wb-pane-picker')).toBe(false);

    // Mobile sheet supports 1-tap agent launch carrying optional label
    const pMobAgent = openPanePicker(dom.window, { defaultDirection: 'standalone', allowStandalone: true, serverId: 'local', paneId: '%1' });
    await vi.waitFor(() => {
      expect(doc.querySelector('[data-picker-agent="codex"]')).not.toBeNull();
    });
    doc.querySelector('.wb-pane-picker-label').value = '修复测试';
    doc.querySelector('[data-picker-agent="codex"]').click();
    await expect(pMobAgent).resolves.toEqual({
      kind: 'terminal',
      agent: 'codex',
      direction: 'standalone',
      label: '修复测试',
      payload: '',
    });

    // System back closes mobile PanePicker cleanly via AnymuxBackStack
    const pBack = openPanePicker(dom.window, { allowStandalone: true, serverId: 'local', paneId: '%1' });
    expect(dom.window.AnymuxBackStack.handleBack()).toBe(true);
    await expect(pBack).resolves.toBeNull();

    // Mobile CSS prevents flex-shrink compression of .wb-pane-picker-grid when 8 agents render
    clearInstalledAgentsCache();
    dom.window.Api.get = vi.fn(async (url) => {
      if (url.includes('/api/workspace/agents')) {
        return {
          agents: Array.from({ length: 8 }, (_, idx) => ({
            id: `agent-${idx}`,
            label: `Agent ${idx}`,
            bin: `a${idx}`,
            icon: 'claude',
          })),
        };
      }
      return {};
    });
    const pEight = openPanePicker(dom.window, { serverId: 'many', paneId: '%1' });
    await vi.waitFor(() => {
      expect(doc.querySelectorAll('.wb-pane-picker-agent-row')).toHaveLength(8);
    });
    expect(doc.querySelectorAll('.wb-pane-picker-card')).toHaveLength(4);
    closeActivePanePicker(doc);
    await expect(pEight).resolves.toBeNull();

    const wbCss = readFileSync('plugins/workbench/client/css/workbench.css', 'utf8');
    expect(wbCss).toMatch(/\.wb-pane-picker-popover\s+\[hidden\][^{]*\{[^}]*display:\s*none\s*!important;/);
    expect(wbCss).toMatch(/\.wb-pane-picker-overlay\s*\{[^}]*z-index:\s*var\(--z-mobile-modal,\s*var\(--z-modal,\s*13000\)\);/);
    expect(wbCss).toMatch(/\.wb-pane-picker-overlay\.is-mobile-sheet\s+\.wb-pane-picker-box\s*>\s*\*\s*\{[^}]*flex-shrink:\s*0;/);
    expect(wbCss).toMatch(/\.wb-pane-picker-overlay\.is-mobile-sheet\s+\.wb-pane-picker-grid\s*\{[^}]*overflow-y:\s*visible;/);
  });

  it('anchors cockpit side triggers outward, adapts to resize/scroll/rebuild/short viewports, and preserves closed-drawer snapshots', async () => {
    const dom = makeDom({ width: 1440, height: 900, loadIcons: true });
    const doc = dom.window.document;
    Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get() {
        if (!this.classList?.contains('wb-pane-picker-popover')) return 0;
        const hasAgents = this.querySelectorAll('.wb-pane-picker-agent-row').length > 0
          && !this.querySelector('.wb-pane-picker-agents')?.hidden;
        const hasMore = !this.querySelector('.wb-pane-picker-more-grid')?.hidden;
        let h = 147;
        if (hasAgents) h += 189; // 336 when 5 agents load
        if (hasMore) h += 82;    // 418 when more grid expands
        const rawMaxH = parseFloat(this.style?.maxHeight);
        return Number.isFinite(rawMaxH) && rawMaxH > 0 ? Math.min(h, Math.round(rawMaxH)) : h;
      },
    });

    const sampleAgents = [
      { id: 'antigravity', label: 'Antigravity', bin: 'agy', icon: 'antigravity' },
      { id: 'claude', label: 'Claude Code', bin: 'claude', icon: 'claude' },
      { id: 'codex', label: 'Codex', bin: 'codex', icon: 'codex' },
      { id: 'qoder', label: 'Qoder', bin: 'qodercli', icon: 'qoder' },
      { id: 'dsh', label: 'DeepSeek', bin: 'dsh', icon: 'dsh' },
    ];
    let resolveAgents = null;
    dom.window.Api = {
      nodeUrl: (_s, p) => p,
      get: vi.fn((url) => {
        if (url.includes('/api/workspace/agents')) {
          return new Promise((resolve) => { resolveAgents = resolve; });
        }
        return Promise.resolve({});
      }),
    };

    // 1. Left cockpit wing add-slot with space on BOTH sides (left=320, right=504) must open to the RIGHT (512),
    // reset old maxHeight before remeasuring, keep minimal upward nudge, and preserve snapshot when removed.
    const leftLayout = doc.createElement('div');
    leftLayout.className = 'seam-cockpit-layout wing-left';
    const leftWing = doc.createElement('aside');
    leftWing.className = 'seam-cockpit-wing';
    const leftAdd = doc.createElement('button');
    leftAdd.className = 'seam-wing-add-slot';
    leftAdd.getBoundingClientRect = () => ({ left: 320, right: 504, top: 833, bottom: 882, width: 184, height: 49 });
    leftWing.append(leftAdd);
    leftLayout.append(leftWing);
    doc.body.append(leftLayout);

    const pLeft = openPanePicker(dom.window, { anchorEl: leftAdd, defaultDirection: 'standalone', allowStandalone: true });
    const pop1 = doc.querySelector('.wb-pane-picker-popover');
    expect(pop1.style.left).toBe('512px');
    expect(pop1.style.top).toBe('741px');
    expect(pop1.style.transform).toBe('');

    await vi.waitFor(() => {
      expect(typeof resolveAgents).toBe('function');
    });
    resolveAgents({ agents: sampleAgents });
    await vi.waitFor(() => {
      expect(pop1.querySelectorAll('.wb-pane-picker-agent-row')).toHaveLength(5);
    });
    expect(pop1.style.left).toBe('512px');
    expect(pop1.style.top).toBe('552px');
    expect(parseFloat(pop1.style.maxHeight)).toBeGreaterThanOrEqual(336);
    expect(parseFloat(pop1.style.top) + pop1.offsetHeight).toBe(888);

    // Expanding & collapsing More nudges smoothly without jumping or truncating height
    const moreBtn = pop1.querySelector('.wb-pane-picker-more-btn');
    moreBtn.click();
    expect(pop1.style.top).toBe('470px');
    expect(parseFloat(pop1.style.maxHeight)).toBeGreaterThanOrEqual(418);
    expect(parseFloat(pop1.style.top) + pop1.offsetHeight).toBe(888);
    moreBtn.click();
    expect(pop1.style.top).toBe('552px');
    expect(parseFloat(pop1.style.top) + pop1.offsetHeight).toBe(888);

    // Detaching trigger with no replacement keeps snapshot instead of centering
    leftAdd.remove();
    moreBtn.click();
    expect(pop1.style.left).toBe('512px');
    expect(pop1.style.top).toBe('470px');
    closeActivePanePicker(doc, { restoreFocus: false });
    await expect(pLeft).resolves.toBeNull();
    leftLayout.remove();

    // 2. Threshold test (I1): right-wing slot at top=553 adjusts minimally by 1px (553 -> 552) at winH=900, no 296px jump
    const rightLayout = doc.createElement('div');
    rightLayout.className = 'seam-cockpit-layout';
    const rightWing = doc.createElement('aside');
    rightWing.className = 'seam-cockpit-wing';
    const rightAdd = doc.createElement('button');
    rightAdd.className = 'seam-wing-add-slot';
    let rightRect = { left: 1180, right: 1432, top: 553, bottom: 593, width: 252, height: 40 };
    rightAdd.getBoundingClientRect = () => rightRect;
    rightWing.append(rightAdd);
    rightLayout.append(rightWing);
    doc.body.append(rightLayout);

    const pRight = openPanePicker(dom.window, { anchorEl: rightAdd, defaultDirection: 'standalone', allowStandalone: true });
    const pop2 = doc.querySelector('.wb-pane-picker-popover');
    expect(pop2.style.left).toBe('900px');
    expect(pop2.style.top).toBe('552px');

    Object.defineProperty(dom.window, 'innerHeight', { value: 901, configurable: true });
    dom.window.dispatchEvent(new dom.window.Event('resize'));
    expect(pop2.style.top).toBe('553px');
    Object.defineProperty(dom.window, 'innerHeight', { value: 900, configurable: true });

    // I4: wing scroll updates position via rAF, self-scroll inside popover is ignored
    const getRectSpy = vi.fn(() => rightRect);
    rightAdd.getBoundingClientRect = getRectSpy;
    getRectSpy.mockClear();
    pop2.dispatchEvent(new dom.window.Event('scroll'));
    await new Promise((r) => setTimeout(r, 30));
    expect(getRectSpy).not.toHaveBeenCalled();

    rightRect = { left: 1180, right: 1432, top: 410, bottom: 450, width: 252, height: 40 };
    rightWing.dispatchEvent(new dom.window.Event('scroll'));
    await vi.waitFor(() => {
      expect(pop2.style.top).toBe('410px');
    });

    closeActivePanePicker(doc, { restoreFocus: false });
    await expect(pRight).resolves.toBeNull();
    getRectSpy.mockClear();
    rightWing.dispatchEvent(new dom.window.Event('scroll'));
    dom.window.dispatchEvent(new dom.window.Event('resize'));
    await new Promise((r) => setTimeout(r, 30));
    expect(getRectSpy).not.toHaveBeenCalled();
    rightLayout.remove();

    // 3. Full-height empty cockpit add-rail centers vertically along rail (not pinned to top=52)
    const emptyLayout = doc.createElement('div');
    emptyLayout.className = 'seam-cockpit-layout';
    const rail = doc.createElement('button');
    rail.className = 'seam-wing-add-rail';
    rail.getBoundingClientRect = () => ({ left: 1404, right: 1432, top: 52, bottom: 892, width: 28, height: 840 });
    emptyLayout.append(rail);
    doc.body.append(emptyLayout);

    const pRail = openPanePicker(dom.window, { anchorEl: rail, defaultDirection: 'standalone', allowStandalone: true });
    const pop3 = doc.querySelector('.wb-pane-picker-popover');
    expect(pop3.style.left).toBe('1124px');
    expect(parseFloat(pop3.style.top)).toBe(Math.round(52 + (840 - pop3.offsetHeight) / 2));
    closeActivePanePicker(doc, { restoreFocus: false });
    await expect(pRail).resolves.toBeNull();
    emptyLayout.remove();

    // 4. I3: Rebuilt trigger inside stage host adapts on resize, while closed .seam-edge-drawer freezes snapshot
    const edgeStage = doc.createElement('div');
    edgeStage.className = 'seam-edge-stage';
    const edgeStrip = doc.createElement('div');
    edgeStrip.className = 'seam-edge-strip';
    const edgeBtn1 = doc.createElement('button');
    edgeBtn1.className = 'seam-edge-add';
    edgeBtn1.getBoundingClientRect = () => ({ left: 1408, right: 1432, top: 820, bottom: 844, width: 24, height: 24 });
    edgeStrip.append(edgeBtn1);
    edgeStage.append(edgeStrip);
    doc.body.append(edgeStage);

    const pEdge = openPanePicker(dom.window, { anchorEl: edgeBtn1, defaultDirection: 'standalone', allowStandalone: true });
    const popEdge = doc.querySelector('.wb-pane-picker-popover');
    expect(popEdge.style.left).toBe('1128px');

    edgeBtn1.remove();
    const edgeBtn2 = doc.createElement('button');
    edgeBtn2.className = 'seam-edge-add';
    edgeBtn2.getBoundingClientRect = () => ({ left: 968, right: 992, top: 820, bottom: 844, width: 24, height: 24 });
    edgeStrip.append(edgeBtn2);
    Object.defineProperty(dom.window, 'innerWidth', { value: 1000, configurable: true });
    dom.window.dispatchEvent(new dom.window.Event('resize'));
    expect(popEdge.style.left).toBe('688px');
    closeActivePanePicker(doc, { restoreFocus: false });
    await expect(pEdge).resolves.toBeNull();

    Object.defineProperty(dom.window, 'innerWidth', { value: 1440, configurable: true });
    const drawer = doc.createElement('aside');
    drawer.className = 'seam-edge-drawer is-open';
    const drawerSlot = doc.createElement('button');
    drawerSlot.className = 'seam-wing-add-slot';
    drawerSlot.getBoundingClientRect = () => ({ left: 1188, right: 1400, top: 520, bottom: 560, width: 212, height: 40 });
    drawer.append(drawerSlot);
    edgeStage.append(drawer);

    const pDrawer = openPanePicker(dom.window, { anchorEl: drawerSlot, defaultDirection: 'standalone', allowStandalone: true });
    const popDrawer = doc.querySelector('.wb-pane-picker-popover');
    expect(popDrawer.style.left).toBe('908px');
    // Closing drawer slides offscreen; snapshot stays frozen instead of drifting
    drawer.classList.remove('is-open');
    drawerSlot.getBoundingClientRect = () => ({ left: 1500, right: 1712, top: 520, bottom: 560, width: 212, height: 40 });
    dom.window.dispatchEvent(new dom.window.Event('resize'));
    expect(popDrawer.style.left).toBe('908px');
    closeActivePanePicker(doc, { restoreFocus: false });
    await expect(pDrawer).resolves.toBeNull();
    edgeStage.remove();

    // 5. I2: Short-viewport Deck stays strictly below cap (top>=90, maxH<=378), short Workplane shrinks below 200px cleanly
    Object.defineProperty(dom.window, 'innerWidth', { value: 1440, configurable: true });
    Object.defineProperty(dom.window, 'innerHeight', { value: 480, configurable: true });
    const deckStage = doc.createElement('div');
    deckStage.className = 'seam-deck-stage';
    const deckCap = doc.createElement('button');
    deckCap.className = 'seam-deck-add-cap';
    deckCap.getBoundingClientRect = () => ({ left: 684, right: 756, top: 60, bottom: 84, width: 72, height: 24 });
    deckStage.append(deckCap);
    doc.body.append(deckStage);

    const pDeck = openPanePicker(dom.window, { anchorEl: deckCap, defaultDirection: 'standalone', allowStandalone: true });
    const popDeck = doc.querySelector('.wb-pane-picker-popover');
    popDeck.querySelector('.wb-pane-picker-more-btn').click();
    expect(parseFloat(popDeck.style.top)).toBe(90);
    expect(parseFloat(popDeck.style.maxHeight)).toBe(378);
    expect(parseFloat(popDeck.style.top) + popDeck.offsetHeight).toBeLessThanOrEqual(468);
    closeActivePanePicker(doc, { restoreFocus: false });
    await expect(pDeck).resolves.toBeNull();
    deckStage.remove();

    Object.defineProperty(dom.window, 'innerHeight', { value: 260, configurable: true });
    const wpPill = doc.createElement('button');
    wpPill.className = 'seam-wp-pill is-add';
    wpPill.getBoundingClientRect = () => ({ left: 700, right: 724, top: 210, bottom: 234, width: 24, height: 24 });
    doc.body.append(wpPill);

    const pShortWp = openPanePicker(dom.window, { anchorEl: wpPill, defaultDirection: 'standalone', allowStandalone: true });
    const popWp = doc.querySelector('.wb-pane-picker-popover');
    expect(parseFloat(popWp.style.maxHeight)).toBe(152);
    expect(parseFloat(popWp.style.top)).toBe(52);
    expect(parseFloat(popWp.style.top) + popWp.offsetHeight).toBeLessThanOrEqual(204);
    closeActivePanePicker(doc, { restoreFocus: false });
    await expect(pShortWp).resolves.toBeNull();
    wpPill.remove();

    // 6. S1: Collapsing inline param row invalidates inflight suggestions request
    Object.defineProperty(dom.window, 'innerHeight', { value: 900, configurable: true });
    let resolveSlowPorts = null;
    dom.window.Api.get = vi.fn((url) => {
      if (url.includes('/api/ports')) return new Promise((resolve) => { resolveSlowPorts = resolve; });
      if (url.includes('/api/workspace/agents')) return Promise.resolve({ agents: sampleAgents });
      return Promise.resolve({});
    });
    const pSlow = openPanePicker(dom.window, { serverId: 'local', defaultDirection: 'horizontal' });
    doc.querySelector('[data-picker-kind="browser"]').click();
    await vi.waitFor(() => {
      expect(typeof resolveSlowPorts).toBe('function');
    });
    doc.querySelector('.wb-pane-picker-param-close').click();
    resolveSlowPorts({ byPane: { '%1': { ports: [4321], command: 'vite' } } });
    await new Promise((r) => setTimeout(r, 20));
    expect(doc.querySelector('.wb-pane-picker-param-row').hidden).toBe(true);
    expect(doc.querySelector('.wb-pane-picker-suggestions').childElementCount).toBe(0);
    closeActivePanePicker(doc, { restoreFocus: false });
    await expect(pSlow).resolves.toBeNull();
  });
});
