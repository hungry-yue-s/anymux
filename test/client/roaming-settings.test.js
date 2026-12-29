import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const slotsSource = readFileSync('plugins/ui/client/js/slots.js', 'utf8');
const qrSource = readFileSync('plugins/roaming/client/js/qr-svg.js', 'utf8');
const settingsSource = readFileSync('plugins/roaming/client/js/roaming-settings.js', 'utf8');

let win;
afterEach(() => {
  win?.close();
  win = null;
});

function sampleStatus(overrides = {}) {
  return {
    listen: { host: '0.0.0.0', port: 7681, lanEnabled: true, tlsEnabled: true },
    network: { primaryIp: '192.168.1.20', allLanIps: ['192.168.1.20'], directUrl: 'https://192.168.1.20:7681/' },
    ca: { exists: true, fingerprint: 'AA:BB:CC:DD:EE:FF', leafValidForIp: true, leafExpiresAt: '2027-12-21T00:00:00.000Z' },
    duckdns: { enabled: true, domain: 'mybox', fqdn: 'mybox.duckdns.org', hasToken: true, lastSyncedIp: '192.168.1.20', lastSyncedAt: 1700000000000, lastError: null, autoSyncRunning: true },
    relay: { pagesUrl: '', allowCidrs: [], siteDir: '/tmp/relay-site', siteRenderedAt: 0, siteStale: false },
    pairingUri: 'anymux://connect?ip=192.168.1.20&port=7681&dns=mybox&fp=AABBCCDDEEFF',
    runtimeMode: 'source-install',
    totpEnabled: false,
    ...overrides,
  };
}

describe('qr-svg.js pure-JS SVG QR encoder', () => {
  it('encodes pairing URIs and HTTPS URLs into crisp white-backed vector SVGs', () => {
    win = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only' }).window;
    win.eval(qrSource);
    const payload = 'anymux://connect?ip=192.168.1.20&port=7681&dns=mybox&fp=AABBCCDDEEFF0011';
    const matrix = win.QrSvg.encodeMatrix(payload);
    expect(matrix.version).toBeGreaterThanOrEqual(4);
    expect(matrix.size).toBe(matrix.version * 4 + 17);
    // Finder top-left 7x7 outer border must be dark
    expect(matrix.modules[0][0]).toBe(1);
    expect(matrix.modules[0][6]).toBe(1);
    expect(matrix.modules[6][0]).toBe(1);
    expect(matrix.modules[3][3]).toBe(1);

    const svg = win.QrSvg.renderSvg(payload, { label: '测试二维码' });
    expect(svg).toContain('<svg');
    expect(svg).toContain('fill="#ffffff"');
    expect(svg).toContain('fill="#000000"');
    expect(svg).toContain('aria-label="测试二维码"');
  });
});

describe('roaming-settings.js progressive 4-step wizard', () => {
  it('registers section in PanelSlots, auto-expands first incomplete step, renders QR, and executes wizard actions', async () => {
    win = new JSDOM('<div id="view"></div>', { url: 'https://192.168.1.20:7681/', runScripts: 'outside-only' }).window;
    const status = sampleStatus({
      ca: { exists: false, fingerprint: '', leafValidForIp: false, leafExpiresAt: null },
    });
    const nextStatus = sampleStatus();
    const api = {
      get: vi.fn(async () => status),
      put: vi.fn(async () => nextStatus),
      post: vi.fn(async (path) => {
        if (path === '/api/roaming/ca/ensure') return { ensured: true, reloaded: true, status: nextStatus };
        if (path === '/api/roaming/check') {
          return {
            items: [
              { id: 'lanHttps', label: '局域网监听与 HTTPS', status: 'pass', detail: 'https://192.168.1.20:7681/' },
              { id: 'certSanMatch', label: '证书 SAN 匹配当前 IP', status: 'pass', detail: '已覆盖 192.168.1.20' },
              { id: 'pingEndpoint', label: '探活接口 /api/auth/ping', status: 'pass', detail: '204 No Content' },
              { id: 'duckdnsMatch', label: 'DuckDNS 解析一致', status: 'pass', detail: 'mybox.duckdns.org → 192.168.1.20' },
              { id: 'relayPageReachable', label: '浏览器跳转页可达', status: 'skip', detail: '未配置' },
            ],
            checkedAt: Date.now(),
          };
        }
        return { sync: { duckdnsOk: true }, status: nextStatus };
      }),
    };
    win.Api = api;
    win.AppShell = { toast: vi.fn() };
    win.eval(slotsSource);
    win.eval(qrSource);
    win.eval(settingsSource);

    const section = win.PanelSlots.settingsSections.get('roaming');
    expect(section).toMatchObject({ id: 'roaming', label: '手机与漫游', order: 28 });

    const view = win.document.getElementById('view');
    view.innerHTML = section.render();
    await section.mount(view);

    // Step 1 is incomplete (no CA), so step 1 auto-expands and steps 2/3/4 are collapsed
    expect(view.querySelectorAll('.roam-kpi')).toHaveLength(4);
    expect(view.querySelector('[data-roam-step="1"] .roam-step-body').hidden).toBe(false);
    expect(view.querySelector('[data-roam-step="4"] .roam-step-body').hidden).toBe(true);

    // Click "生成并应用证书"
    view.querySelector('[data-roam-action="ensure-ca"]').click();
    await vi.waitFor(() => expect(view.querySelector('[data-roam-step="1"]').classList.contains('is-done')).toBe(true));
    expect(api.post).toHaveBeenCalledWith('/api/roaming/ca/ensure', {});

    // Expand Step 4, run self-check, verify SVG QR code & switch to HTTPS mode
    view.querySelector('[data-roam-toggle="4"]').click();
    expect(view.querySelector('[data-roam-step="4"] .roam-step-body').hidden).toBe(false);
    expect(view.querySelector('.roam-qr-frame svg')).not.toBeNull();
    expect(view.querySelector('.roam-qr-url').textContent).toContain('anymux://connect?');

    view.querySelector('[data-roam-action="run-check"]').click();
    await vi.waitFor(() => expect(view.querySelector('[data-roam-step="4"]').classList.contains('is-done')).toBe(true));
    expect(api.post).toHaveBeenCalledWith('/api/roaming/check', {});

    view.querySelector('[data-roam-qr="https"]').click();
    expect(view.querySelector('.roam-qr-url').textContent).toBe('https://192.168.1.20:7681/');
  });

  it('shows non-RFC1918 warning banner with one-click allow buttons and editable allowCidrs input', async () => {
    win = new JSDOM('<div id="view"></div>', { url: 'https://198.51.100.20:7681/', runScripts: 'outside-only' }).window;
    const blockedStatus = sampleStatus({
      network: {
        primaryIp: '198.51.100.20',
        allLanIps: ['198.51.100.20'],
        directUrl: 'https://198.51.100.20:7681/',
        primaryIpAllowed: false,
        suggestedCidrs: ['198.51.0.0/16', '198.0.0.0/8'],
      },
      relay: { pagesUrl: '', allowCidrs: [], siteDir: '/tmp/relay-site', siteRenderedAt: 0, siteStale: false },
      pairingUri: 'anymux://connect?ip=198.51.100.20&port=7681&dns=mybox',
    });
    const allowedStatus = sampleStatus({
      network: {
        primaryIp: '198.51.100.20',
        allLanIps: ['198.51.100.20'],
        directUrl: 'https://198.51.100.20:7681/',
        primaryIpAllowed: true,
        suggestedCidrs: [],
      },
      relay: { pagesUrl: '', allowCidrs: ['198.0.0.0/8'], siteDir: '/tmp/relay-site', siteRenderedAt: 0, siteStale: false },
      pairingUri: 'anymux://connect?ip=198.51.100.20&port=7681&dns=mybox&allow=198.0.0.0/8',
    });
    const editedStatus = sampleStatus({
      network: {
        primaryIp: '198.51.100.20',
        allLanIps: ['198.51.100.20'],
        directUrl: 'https://198.51.100.20:7681/',
        primaryIpAllowed: true,
        suggestedCidrs: [],
      },
      relay: { pagesUrl: '', allowCidrs: ['198.51.100.0/24', '203.0.0.0/8'], siteDir: '/tmp/relay-site', siteRenderedAt: 0, siteStale: false },
      pairingUri: 'anymux://connect?ip=198.51.100.20&port=7681&dns=mybox&allow=198.51.100.0/24,203.0.0.0/8',
    });

    const api = {
      get: vi.fn(async () => blockedStatus),
      put: vi.fn(async (_path, body) => {
        if (Array.isArray(body?.relay?.allowCidrs)) return allowedStatus;
        return editedStatus;
      }),
      post: vi.fn(async () => ({})),
    };
    win.Api = api;
    win.AppShell = { toast: vi.fn() };
    win.eval(slotsSource);
    win.eval(qrSource);
    win.eval(settingsSource);

    const section = win.PanelSlots.settingsSections.get('roaming');
    const view = win.document.getElementById('view');
    view.innerHTML = section.render();
    await section.mount(view);

    // Warning banner appears with one-click /8 and /16 buttons
    const banner = view.querySelector('[data-roam-cidr-banner]');
    expect(banner).not.toBeNull();
    expect(banner.textContent).toContain('198.51.100.20');
    const btn8 = view.querySelector('[data-roam-action="allow-cidr"][data-roam-cidr="198.0.0.0/8"]');
    const btn16 = view.querySelector('[data-roam-action="allow-cidr"][data-roam-cidr="198.51.0.0/16"]');
    expect(btn8).not.toBeNull();
    expect(btn8.textContent).toBe('放行 198.0.0.0/8（整个企业网段）');
    expect(btn16).not.toBeNull();
    expect(btn16.textContent).toBe('放行 198.51.0.0/16');

    // Clicking /8 saves via PUT /api/roaming/config, removes banner, and updates QR pairingUri
    btn8.click();
    await vi.waitFor(() => expect(view.querySelector('[data-roam-cidr-banner]')).toBeNull());
    expect(api.put).toHaveBeenCalledWith('/api/roaming/config', { relay: { allowCidrs: ['198.0.0.0/8'] } });
    expect(view.querySelector('.roam-qr-url').textContent).toContain('allow=198.0.0.0/8');

    // Step 3 editable CIDR input saves comma-separated allowCidrs
    view.querySelector('[data-roam-toggle="3"]').click();
    const input = view.querySelector('#roam-allow-cidrs');
    expect(input).not.toBeNull();
    expect(input.value).toBe('198.0.0.0/8');
    expect(input.placeholder).toBe('如 198.51.100.0/24');
    input.value = '198.51.100.0/24, 203.0.0.0/8';
    view.querySelector('[data-roam-action="save-allow-cidrs"]').click();
    await vi.waitFor(() => expect(view.querySelector('.roam-qr-url').textContent).toContain('allow=198.51.100.0/24,203.0.0.0/8'));
    expect(view.querySelector('#roam-allow-cidrs').value).toBe('198.51.100.0/24, 203.0.0.0/8');
    expect(api.put).toHaveBeenCalledWith('/api/roaming/config', { relay: { allowCidrs: '198.51.100.0/24, 203.0.0.0/8' } });
  });

  it('renders mobile-first summary card with CA download, check, copy current URL, folded host wizard, and 16px/44px CSS', async () => {
    win = new JSDOM('<div id="view"></div>', { url: 'https://192.168.1.20:7681/#/settings/roaming', runScripts: 'outside-only' }).window;
    const status = sampleStatus();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(win.navigator, 'clipboard', { value: { writeText }, configurable: true });
    win.MobileUI = { isMobile: () => true };
    const api = {
      get: vi.fn(async () => status),
      put: vi.fn(async () => status),
      post: vi.fn(async (path) => {
        if (path === '/api/roaming/check') {
          return {
            items: [
              { id: 'lanHttps', label: '局域网监听与 HTTPS', status: 'pass', detail: 'https://192.168.1.20:7681/' },
              { id: 'pingEndpoint', label: '探活接口 /api/auth/ping', status: 'pass', detail: '204 No Content' },
            ],
            checkedAt: Date.now(),
          };
        }
        return {};
      }),
    };
    win.Api = api;
    win.AppShell = { toast: vi.fn() };
    win.eval(slotsSource);
    win.eval(qrSource);
    win.eval(settingsSource);

    const section = win.PanelSlots.settingsSections.get('roaming');
    const view = win.document.getElementById('view');
    view.innerHTML = section.render();
    await section.mount(view);

    // Mobile-first hero card appears at top with latency, CA download, check, and copy current URL
    const hero = view.querySelector('[data-roam-mobile-hero]');
    expect(hero).not.toBeNull();
    expect(hero.querySelector('[data-roam-latency]').textContent).toMatch(/\d+\s*ms/);
    expect(hero.querySelector('[data-roam-action="download-ca"]')).not.toBeNull();
    expect(hero.querySelector('[data-roam-action="run-check"]')).not.toBeNull();
    const copyCurrentBtn = hero.querySelector('[data-roam-action="copy-current-url"]');
    expect(copyCurrentBtn).not.toBeNull();

    // Expandable Android / iOS CA install guide lives directly inside the mobile hero card with Safari hint
    const caGuide = hero.querySelector('details[data-roam-mobile-ca-guide]');
    expect(caGuide).not.toBeNull();
    expect(caGuide.querySelector('summary').textContent).toContain('安装证书步骤（Android / iOS）');
    expect(caGuide.querySelector('[data-roam-ios-hint]').textContent).toContain('Safari');
    caGuide.open = true;
    caGuide.dispatchEvent(new win.Event('toggle'));
    caGuide.querySelector('[data-roam-platform="ios"]').click();
    const reopenedCaGuide = view.querySelector('[data-roam-mobile-hero] details[data-roam-mobile-ca-guide]');
    expect(reopenedCaGuide.open).toBe(true);
    expect(reopenedCaGuide.textContent).toContain('证书信任设置');

    // Host 4-step wizard is collapsed inside <details class="roaming-host-wizard-fold"> by default
    const fold = view.querySelector('details.roaming-host-wizard-fold');
    expect(fold).not.toBeNull();
    expect(fold.open).toBe(false);
    expect(fold.querySelector('summary').textContent).toContain('宿主机漫游配置（高级 · 作用于宿主机）');
    expect(fold.querySelectorAll('.roam-step')).toHaveLength(4);

    // Copy current URL strips hash and copies cleanly
    view.querySelector('[data-roam-mobile-hero] [data-roam-action="copy-current-url"]').click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('https://192.168.1.20:7681/'));

    // One-click connectivity check renders results inside the mobile card
    view.querySelector('[data-roam-mobile-hero] [data-roam-action="run-check"]').click();
    await vi.waitFor(() => expect(view.querySelectorAll('[data-roam-mobile-hero] .roam-check-item')).toHaveLength(2));
    expect(api.post).toHaveBeenCalledWith('/api/roaming/check', {});

    // Expanding host wizard and clicking a step inside keeps the fold open
    const nextFold = view.querySelector('details.roaming-host-wizard-fold');
    nextFold.open = true;
    nextFold.dispatchEvent(new win.Event('toggle'));
    nextFold.querySelector('[data-roam-toggle="2"]').click();
    expect(view.querySelector('details.roaming-host-wizard-fold').open).toBe(true);

    // CSS guards: 16px input font-size, >=44px touch targets, and 375px segmented button wrap/stack
    const css = readFileSync('plugins/roaming/client/css/roaming-settings.css', 'utf8');
    expect(css).toMatch(/\.roam-field input\s*\{[^}]*font-size:\s*16px/);
    expect(css).toContain('.roaming-host-wizard-fold');
    expect(css).toContain('.roam-root .appearance-segmented');
    expect(css).toMatch(/@media\s*\(max-width:\s*420px\)[\s\S]*\.roam-root \.appearance-segmented\s*\{[^}]*flex-direction:\s*column/);
    expect(css).toContain('.roam-input-group {');
    expect(css).toContain('min-width: 0;');
    expect(css).toContain('.roam-root .appearance-disclosure > summary {');
    expect(css).toContain('(pointer: coarse) and (max-height: 560px) and (max-width: 1023px)');
  });

  it('preserves unsaved wizard drafts across tab/step switches and skips DOM writes after unmount (A-SHELL-15/16)', async () => {
    win = new JSDOM('<div class="ms-content"><div id="view"></div></div>', { url: 'https://192.168.1.20:7681/', runScripts: 'outside-only' }).window;
    let resolveLateRefresh;
    let callIdx = 0;
    const baseStatus = sampleStatus({
      relay: { pagesUrl: '', allowCidrs: [], siteDir: '/tmp/relay-site', siteRenderedAt: 0, siteStale: false },
    });
    win.Api = {
      get: vi.fn(() => {
        callIdx += 1;
        if (callIdx === 1) return Promise.resolve(baseStatus);
        return new Promise((resolve) => { resolveLateRefresh = resolve; });
      }),
      put: vi.fn(async () => baseStatus),
      post: vi.fn(async () => ({})),
    };
    win.AppShell = { toast: vi.fn() };
    win.eval(slotsSource);
    win.eval(qrSource);
    win.eval(settingsSource);

    const section = win.PanelSlots.settingsSections.get('roaming');
    const view = win.document.getElementById('view');
    view.innerHTML = section.render();
    await section.mount(view);

    // Step 2: type DuckDNS draft, switch to Step 3 and back -> draft survives
    view.querySelector('[data-roam-toggle="2"]').click();
    const domainInput = view.querySelector('#roam-duck-domain');
    const tokenInput = view.querySelector('#roam-duck-token');
    domainInput.value = 'edited-box';
    domainInput.dispatchEvent(new win.Event('input', { bubbles: true }));
    tokenInput.value = 'secret-draft';
    tokenInput.dispatchEvent(new win.Event('input', { bubbles: true }));

    view.querySelector('[data-roam-toggle="3"]').click();
    view.querySelector('[data-roam-access="browser"]').click();
    const pagesInput = view.querySelector('#roam-pages-url');
    pagesInput.value = 'https://draft.example/';
    pagesInput.dispatchEvent(new win.Event('input', { bubbles: true }));

    view.querySelector('[data-roam-access="android"]').click();
    view.querySelector('[data-roam-access="browser"]').click();
    expect(view.querySelector('#roam-pages-url').value).toBe('https://draft.example/');

    view.querySelector('[data-roam-toggle="2"]').click();
    expect(view.querySelector('#roam-duck-domain').value).toBe('edited-box');
    expect(view.querySelector('#roam-duck-token').value).toBe('secret-draft');

    // Start background refresh, unmount host before completion -> detached node stays untouched
    view.querySelector('[data-roam-action="refresh"]').click();
    const hostEl = view.querySelector('#roaming-settings-root');
    const snapshotHtml = hostEl.innerHTML;
    hostEl.remove();
    resolveLateRefresh(sampleStatus({ duckdns: { ...baseStatus.duckdns, domain: 'server-reset' } }));
    await new Promise((r) => win.setTimeout(r, 0));
    expect(hostEl.innerHTML).toBe(snapshotHtml);
  });

  it('B-SHELL-7 Option 1: downloadCaCert uses POST /api/roaming/ca-ticket (location.assign on mobile, <a href> on desktop) and falls back to /api/roaming/ca.crt + blob: on 404', async () => {
    const status = sampleStatus();

    // 1. Mobile/iOS: calls POST /api/roaming/ca-ticket and navigates directly via location.assign without blob:
    const assignCalls = [];
    win = new JSDOM('<div id="view"></div>', { url: 'https://192.168.1.20:7681/#/settings/roaming', runScripts: 'outside-only' }).window;
    Object.defineProperty(win.navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', configurable: true });
    win.MobileUI = { isMobile: () => true };
    win.__assignSpy = (u) => assignCalls.push(u);
    const fetchSpy = vi.fn();
    win.fetch = fetchSpy;
    const createObjectUrlSpy = vi.fn(() => 'blob:unexpected');
    win.URL.createObjectURL = createObjectUrlSpy;
    win.Api = {
      get: vi.fn(async () => status),
      put: vi.fn(async () => status),
      post: vi.fn(async (path) => {
        if (path === '/api/roaming/ca-ticket') {
          return { ticket: 'tkt_ios_1', url: '/roaming/ca/tkt_ios_1/anymux-ca.crt', expiresAt: Date.now() + 60000 };
        }
        return {};
      }),
    };
    win.AppShell = { toast: vi.fn() };
    win.eval(slotsSource);
    win.eval(qrSource);
    win.eval(settingsSource.replaceAll('global.location.assign(', 'global.__assignSpy('));

    const section = win.PanelSlots.settingsSections.get('roaming');
    const view = win.document.getElementById('view');
    view.innerHTML = section.render();
    await section.mount(view);
    view.querySelector('[data-roam-action="download-ca"]').click();
    await vi.waitFor(() => expect(assignCalls).toEqual(['/roaming/ca/tkt_ios_1/anymux-ca.crt']));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(createObjectUrlSpy).not.toHaveBeenCalled();
    win.close();

    // 2. Desktop: uses <a href="/roaming/ca/..." download="anymux-ca.crt"> without blob:
    win = new JSDOM('<div id="view"></div>', { url: 'https://192.168.1.20:7681/#/settings/roaming', runScripts: 'outside-only' }).window;
    win.MobileUI = { isMobile: () => false };
    const desktopFetchSpy = vi.fn();
    win.fetch = desktopFetchSpy;
    win.URL.createObjectURL = vi.fn(() => 'blob:unexpected');
    const clickedLinks = [];
    const origCreateElement = win.document.createElement.bind(win.document);
    win.document.createElement = (tag) => {
      const node = origCreateElement(tag);
      if (String(tag).toLowerCase() === 'a') {
        node.click = () => clickedLinks.push({ href: node.getAttribute('href'), download: node.getAttribute('download') });
      }
      return node;
    };
    win.Api = {
      get: vi.fn(async () => status),
      put: vi.fn(async () => status),
      post: vi.fn(async (path) => {
        if (path === '/api/roaming/ca-ticket') {
          return { ticket: 'tkt_desk_1', url: '/roaming/ca/tkt_desk_1/anymux-ca.crt', expiresAt: Date.now() + 60000 };
        }
        return {};
      }),
    };
    win.AppShell = { toast: vi.fn() };
    win.eval(slotsSource);
    win.eval(qrSource);
    win.eval(settingsSource);

    const deskSec = win.PanelSlots.settingsSections.get('roaming');
    const deskView = win.document.getElementById('view');
    deskView.innerHTML = deskSec.render();
    await deskSec.mount(deskView);
    deskView.querySelector('[data-roam-toggle="1"]').click();
    deskView.querySelector('[data-roam-action="download-ca"]').click();
    await vi.waitFor(() => expect(clickedLinks).toHaveLength(1));
    expect(clickedLinks[0]).toEqual({ href: '/roaming/ca/tkt_desk_1/anymux-ca.crt', download: 'anymux-ca.crt' });
    expect(desktopFetchSpy).not.toHaveBeenCalled();
    win.close();

    // 3. Backward-compat 404 fallback: old server without /api/roaming/ca-ticket falls back to /api/roaming/ca.crt + blob:
    win = new JSDOM('<div id="view"></div>', { url: 'https://192.168.1.20:7681/#/settings/roaming', runScripts: 'outside-only' }).window;
    win.MobileUI = { isMobile: () => true };
    win.Auth = { headers: () => ({ Authorization: 'Bearer tok-old' }) };
    const fallbackClicked = [];
    const origCreate2 = win.document.createElement.bind(win.document);
    win.document.createElement = (tag) => {
      const node = origCreate2(tag);
      if (String(tag).toLowerCase() === 'a') {
        node.click = () => fallbackClicked.push({ href: node.getAttribute('href'), download: node.getAttribute('download') });
      }
      return node;
    };
    win.URL.createObjectURL = vi.fn(() => 'blob:https://192.168.1.20:7681/ca-fallback');
    win.URL.revokeObjectURL = vi.fn();
    win.fetch = vi.fn(async (url, opts) => {
      expect(url).toBe('/api/roaming/ca.crt');
      expect(opts.headers).toEqual({ Authorization: 'Bearer tok-old' });
      return { ok: true, status: 200, blob: async () => new win.Blob(['CA-BYTES']) };
    });
    win.Api = {
      get: vi.fn(async () => status),
      put: vi.fn(async () => status),
      post: vi.fn(async () => {
        const err = new Error('HTTP 404');
        err.status = 404;
        throw err;
      }),
    };
    win.AppShell = { toast: vi.fn() };
    win.eval(slotsSource);
    win.eval(qrSource);
    win.eval(settingsSource);

    const fbSec = win.PanelSlots.settingsSections.get('roaming');
    const fbView = win.document.getElementById('view');
    fbView.innerHTML = fbSec.render();
    await fbSec.mount(fbView);
    fbView.querySelector('[data-roam-action="download-ca"]').click();
    await vi.waitFor(() => expect(fallbackClicked).toHaveLength(1));
    expect(fallbackClicked[0]).toEqual({ href: 'blob:https://192.168.1.20:7681/ca-fallback', download: 'anymux-ca.crt' });
  });

  it('W3-CODEX-L14: preserves focused form inputs and patches error banner/status in place when background refresh fails after state.status exists', async () => {
    win = new JSDOM('<div id="view"></div>', { url: 'https://192.168.1.20:7681/', runScripts: 'outside-only' }).window;
    const status = sampleStatus({
      relay: { pagesUrl: 'https://relay.example/', allowCidrs: ['10.0.0.0/8'], siteDir: '/tmp/relay-site', siteRenderedAt: 0, siteStale: false },
    });
    let failRefresh = false;
    let rejectPending = null;
    const api = {
      get: vi.fn((path) => {
        if (path !== '/api/roaming/status') return Promise.resolve({});
        if (!failRefresh) return Promise.resolve(status);
        return new Promise((_resolve, reject) => { rejectPending = reject; });
      }),
      put: vi.fn(async () => status),
      post: vi.fn(async () => ({ items: [] })),
    };
    win.Api = api;
    win.AppShell = { toast: vi.fn() };
    win.eval(slotsSource);
    win.eval(qrSource);
    win.eval(settingsSource);

    const sec = win.PanelSlots.settingsSections.get('roaming');
    const view = win.document.getElementById('view');
    view.innerHTML = sec.render();
    await sec.mount(view);

    const urlInput = view.querySelector('#roam-pages-url');
    expect(urlInput).not.toBeNull();
    urlInput.focus();
    urlInput.value = 'https://draft.example/';
    urlInput.dispatchEvent(new win.Event('input', { bubbles: true }));
    urlInput.setSelectionRange(6, 11);

    // Start delayed failing refresh while user is editing focused input
    failRefresh = true;
    view.querySelector('[data-roam-action="refresh"]').click();
    expect(view.querySelector('#roam-pages-url')).toBe(urlInput);
    expect(win.document.activeElement).toBe(urlInput);

    rejectPending(new Error('gateway timeout'));
    await vi.waitFor(() => {
      const banner = view.querySelector('[data-roam-error-banner="1"]');
      return Boolean(banner && banner.textContent.includes('gateway timeout'));
    });

    // Input node, focus, typed draft, and caret selection remain intact without full innerHTML wipe
    expect(view.querySelector('#roam-pages-url')).toBe(urlInput);
    expect(win.document.activeElement).toBe(urlInput);
    expect(urlInput.value).toBe('https://draft.example/');
    expect(urlInput.selectionStart).toBe(6);
    expect(urlInput.selectionEnd).toBe(11);
  });

  it('patches mobile hero URL, badge, latency, CA actions, and guide toggle in place on successful refresh while form control is focused', async () => {
    win = new JSDOM('<div id="view"></div>', { url: 'https://192.168.1.20:7681/', runScripts: 'outside-only' }).window;
    Object.defineProperty(win, 'innerWidth', { value: 390, configurable: true });
    win.MobileUI = { isMobile: () => true };
    const currentStatus = sampleStatus({
      network: { primaryIp: '192.168.1.20', allLanIps: ['192.168.1.20'], directUrl: 'https://192.168.1.20:7681/', primaryIpAllowed: true },
      ca: { exists: false, fingerprint: '', leafValidForIp: false, leafExpiresAt: null },
      relay: { pagesUrl: 'https://old.example/', allowCidrs: ['10.0.0.0/8'], siteDir: '/tmp/relay-site', siteRenderedAt: 0, siteStale: false },
    });
    const nextStatus = sampleStatus({
      network: { primaryIp: '192.168.1.99', allLanIps: ['192.168.1.99'], directUrl: 'https://192.168.1.99:7681/', primaryIpAllowed: false },
      ca: { exists: true, fingerprint: 'FF:EE:DD', leafValidForIp: true, leafExpiresAt: '2027-12-21T00:00:00.000Z' },
      relay: { pagesUrl: 'https://old.example/', allowCidrs: ['10.0.0.0/8'], siteDir: '/tmp/relay-site', siteRenderedAt: 0, siteStale: false },
    });
    let resolveNext = null;
    let firstFetch = true;
    win.Api = {
      get: vi.fn((path) => {
        if (path !== '/api/roaming/status') return Promise.resolve({});
        if (firstFetch) {
          firstFetch = false;
          return Promise.resolve(currentStatus);
        }
        return new Promise((resolve) => { resolveNext = resolve; });
      }),
      put: vi.fn(async () => currentStatus),
      post: vi.fn(async () => ({ items: [] })),
    };
    win.AppShell = { toast: vi.fn() };
    win.eval(slotsSource);
    win.eval(qrSource);
    win.eval(settingsSource);

    const sec = win.PanelSlots.settingsSections.get('roaming');
    const view = win.document.getElementById('view');
    view.innerHTML = sec.render();
    await sec.mount(view);

    // Open wizard & focus input before refresh succeeds
    view.querySelector('.roaming-host-wizard-fold').open = true;
    const cidrInput = view.querySelector('#roam-allow-cidrs');
    cidrInput.focus();
    cidrInput.value = '172.16.0.0/12';

    expect(view.querySelector('[data-roam-mobile-hero-slot="1"]').textContent).toContain('HTTPS 已连接');
    expect(view.querySelector('[data-roam-action="download-ca"]')).toBeNull();

    view.querySelector('[data-roam-action="refresh"]').click();
    resolveNext(nextStatus);
    await vi.waitFor(() => expect(view.querySelector('[data-roam-action="download-ca"]')).not.toBeNull());

    // Mobile hero updated in place (badge + latency + CA download + guide listener) while focused input preserved
    expect(view.querySelector('[data-roam-mobile-hero-slot="1"]').textContent).toContain('需放行网段');
    expect(view.querySelector('[data-roam-latency="1"]').textContent).toMatch(/ms$/);
    expect(view.querySelector('#roam-allow-cidrs')).toBe(cidrInput);
    expect(win.document.activeElement).toBe(cidrInput);
    expect(cidrInput.value).toBe('172.16.0.0/12');

    // Re-bound toggle listener persists mobileCaGuideOpen AND focusing CA guide <summary> survives refresh start + failing refresh
    const guide = view.querySelector('[data-roam-mobile-ca-guide]');
    guide.open = true;
    guide.dispatchEvent(new win.Event('toggle'));
    const summary = view.querySelector('[data-roam-mobile-ca-guide] > summary');
    expect(summary).not.toBeNull();
    summary.focus();
    expect(win.document.activeElement).toBe(summary);

    let failMode = true;
    let settleRefresh = null;
    win.Api.get = vi.fn((path) => {
      if (path !== '/api/roaming/status') return Promise.resolve({});
      return new Promise((resolve, reject) => {
        settleRefresh = () => (failMode ? reject(new Error('ca check timeout')) : resolve({
          ...nextStatus,
          network: { primaryIp: '192.168.1.101', allLanIps: ['192.168.1.101'], directUrl: 'https://192.168.1.101:7681/', primaryIpAllowed: true },
        }));
      });
    });

    view.querySelector('[data-roam-action="refresh"]').click();
    expect(view.querySelector('[data-roam-mobile-ca-guide] > summary')).toBe(summary);
    expect(win.document.activeElement).toBe(summary);

    settleRefresh();
    await vi.waitFor(() => expect(view.querySelector('[data-roam-error-banner="1"]')?.textContent).toContain('ca check timeout'));
    expect(view.querySelector('[data-roam-mobile-ca-guide] > summary')).toBe(summary);
    expect(win.document.activeElement).toBe(summary);

    // Status-changing refresh re-renders mobileHeroSlot cleanly, preserves open guide state, and restores focus onto new matching summary
    failMode = false;
    view.querySelector('[data-roam-action="refresh"]').click();
    settleRefresh();
    await vi.waitFor(() => expect(view.querySelector('[data-roam-mobile-hero-slot="1"]').textContent).toContain('HTTPS 已连接'));
    expect(view.querySelector('[data-roam-mobile-ca-guide]').open).toBe(true);
    expect(win.document.activeElement).toBe(view.querySelector('[data-roam-mobile-ca-guide] > summary'));

    // Unchanged allowlistSlot skips .innerHTML rewrite across failing refresh, keeping focused allow-cidr button intact
    const allowRefreshStatus = {
      ...nextStatus,
      network: { primaryIp: '203.0.113.5', allLanIps: ['203.0.113.5'], directUrl: 'https://203.0.113.5:7681/', primaryIpAllowed: false, suggestedCidrs: ['203.0.113.0/24'] },
    };
    win.Api.get = vi.fn((path) => (path === '/api/roaming/status' ? Promise.resolve(allowRefreshStatus) : Promise.resolve({})));
    view.querySelector('[data-roam-action="refresh"]').click();
    await vi.waitFor(() => expect(view.querySelector('[data-roam-allowlist-slot="1"] [data-roam-action="allow-cidr"]')).not.toBeNull());
    const allowBtn = view.querySelector('[data-roam-allowlist-slot="1"] [data-roam-action="allow-cidr"]');
    allowBtn.focus();
    expect(win.document.activeElement).toBe(allowBtn);

    let settleAllowFail = null;
    win.Api.get = vi.fn((path) => (path === '/api/roaming/status'
      ? new Promise((_r, reject) => { settleAllowFail = () => reject(new Error('allowlist refresh fail')); })
      : Promise.resolve({})));
    view.querySelector('[data-roam-action="refresh"]').click();
    expect(view.querySelector('[data-roam-allowlist-slot="1"] [data-roam-action="allow-cidr"]')).toBe(allowBtn);
    expect(win.document.activeElement).toBe(allowBtn);
    settleAllowFail();
    await vi.waitFor(() => expect(view.querySelector('[data-roam-error-banner="1"]')?.textContent).toContain('allowlist refresh fail'));
    expect(view.querySelector('[data-roam-allowlist-slot="1"] [data-roam-action="allow-cidr"]')).toBe(allowBtn);
    expect(win.document.activeElement).toBe(allowBtn);

    // Step 4 [data-roam-action="run-check"] focus stays in Step 4 across full renderInto() instead of jumping to mobile hero's run-check
    const step4Toggle = view.querySelector('[data-roam-step="4"] [data-roam-toggle="4"]');
    step4Toggle.click();
    const step4RunCheck = view.querySelector('[data-roam-step="4"] [data-roam-action="run-check"]');
    expect(step4RunCheck).not.toBeNull();
    step4RunCheck.focus();
    expect(win.document.activeElement).toBe(step4RunCheck);

    win.Api.get = vi.fn((path) => (path === '/api/roaming/status' ? Promise.resolve({ ...allowRefreshStatus, pairingUri: 'anymux://updated' }) : Promise.resolve({})));
    view.querySelector('[data-roam-action="refresh"]').click();
    await vi.waitFor(() => expect(view.querySelector('[data-roam-step="4"] [data-roam-action="run-check"]')).not.toBe(step4RunCheck));
    expect(win.document.activeElement).toBe(view.querySelector('[data-roam-step="4"] [data-roam-action="run-check"]'));
    expect(win.document.activeElement).not.toBe(view.querySelector('[data-roam-mobile-hero-slot="1"] [data-roam-action="run-check"]'));
  });
});
