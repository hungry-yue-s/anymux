import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const authSource = readFileSync('plugins/auth/client/js/auth.js', 'utf8');

let win;
afterEach(() => {
  vi.useRealTimers();
  win?.close();
  win = null;
});

function setupAuth(fetchImpl) {
  win = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'https://panel.example/',
    runScripts: 'outside-only',
  }).window;
  win.localStorage.setItem('tmux_auth_token', 'tok-offline-test');
  win.localStorage.setItem('tmux_relay_login', '1');
  const replaceSpy = vi.fn();
  win.__replaceSpy = replaceSpy;
  win.AppShell = { toast: vi.fn() };
  win.fetch = fetchImpl;
  win.eval(authSource.replaceAll('window.location.replace(', 'window.__replaceSpy('));
  return { win, replaceSpy };
}

describe('B-SHELL-6 Option 2: Auth.logout() 3s AbortController timeout & offline local clear', () => {
  it('clears token, clears relay flag, and redirects on normal 200 logout', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200 }));
    const { win: w, replaceSpy } = setupAuth(fetchMock);

    const res = await w.Auth.logout();
    expect(res).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ Authorization: 'Bearer tok-offline-test' }),
    }));
    expect(w.Auth.getToken()).toBeNull();
    expect(w.localStorage.getItem('tmux_relay_login')).toBeNull();
    expect(replaceSpy).toHaveBeenCalledWith('/login.html');
  });

  it('still clears local token and redirects to /login.html when offline fetch rejects', async () => {
    const fetchMock = vi.fn(async () => { throw new Error('network down'); });
    const { win: w, replaceSpy } = setupAuth(fetchMock);
    const events = [];
    w.document.addEventListener('tmux-auth-logout-error', (e) => events.push(e.detail));

    const res = await w.Auth.logout();
    expect(res.ok).toBe(false);
    expect(w.Auth.getToken()).toBeNull();
    expect(w.localStorage.getItem('tmux_relay_login')).toBeNull();
    expect(replaceSpy).toHaveBeenCalledWith('/login.html');
    expect(w.AppShell.toast).toHaveBeenCalled();
    expect(events).toHaveLength(1);
  });

  it('aborts hung POST /api/auth/logout at 3000ms, clears local token, and redirects to /login.html', async () => {
    vi.useFakeTimers();
    let aborted = false;
    const fetchMock = vi.fn((_url, opts) => {
      opts?.signal?.addEventListener('abort', () => { aborted = true; });
      return new Promise(() => {});
    });
    const { win: w, replaceSpy } = setupAuth(fetchMock);

    const logoutPromise = w.Auth.logout();
    await vi.advanceTimersByTimeAsync(2900);
    expect(aborted).toBe(false);
    expect(w.Auth.getToken()).toBe('tok-offline-test');

    await vi.advanceTimersByTimeAsync(150);
    const res = await logoutPromise;
    expect(aborted).toBe(true);
    expect(res.ok).toBe(false);
    expect(w.Auth.getToken()).toBeNull();
    expect(w.localStorage.getItem('tmux_relay_login')).toBeNull();
    expect(replaceSpy).toHaveBeenCalledWith('/login.html');
  });
});
