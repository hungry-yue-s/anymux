(function (global) {
  var DEFAULT_SERVER_ID = 'local';
  var TERMINAL_KEYS = ['serverId', 'sessionId', 'windowId', 'paneId'];
  // Claude/Codex remain accepted as migration aliases and are redirected by
  // AppShell to the unified agents route.
  var SERVER_SECTIONS = ['performance', 'agents', 'claude', 'codex', 'sessions', 'connection'];

  var CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

  var listeners = [];
  var started = false;
  var hashListener = null;
  var lastRoute = null;
  var goGeneration = 0;

  function defaultRoute() {
    return { name: 'terminal', params: { serverId: DEFAULT_SERVER_ID } };
  }

  function enc(value) {
    return encodeURIComponent(String(value));
  }

  function toSegments(hash) {
    var raw = typeof hash === 'string' ? hash : '';
    if (raw.charAt(0) === '#') raw = raw.slice(1);
    var cut = raw.indexOf('?');
    if (cut >= 0) raw = raw.slice(0, cut);
    var parts = raw.split('/');
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] === '') continue;
      var value = decodeURIComponent(parts[i]);
      // An un-encoded id such as %12 is a valid escape that decodes to a control char, not an id.
      if (CONTROL_CHARS.test(value)) throw new URIError('control character in route segment');
      out.push(value);
    }
    return out;
  }

  function parseTerminal(rest) {
    if (rest.length === 0 || rest.length > TERMINAL_KEYS.length) return defaultRoute();
    var params = {};
    for (var i = 0; i < rest.length; i++) {
      params[TERMINAL_KEYS[i]] = rest[i];
    }
    return { name: 'terminal', params: params };
  }

  function parseServers(rest) {
    if (rest.length === 0) return { name: 'servers', params: {} };
    if (rest.length === 1) {
      if (rest[0] === 'new') return { name: 'servers', params: { intent: 'new' } };
      return { name: 'server', params: { serverId: rest[0], section: 'performance' } };
    }
    if (rest.length === 2) {
      if (rest[1] === 'tmux') return { name: 'terminal', params: { serverId: rest[0] } };
      if (SERVER_SECTIONS.indexOf(rest[1]) >= 0) {
        return { name: 'server', params: { serverId: rest[0], section: rest[1] } };
      }
    }
    return defaultRoute();
  }

  function parsePaneSegment(segment) {
    var raw = String(segment || '');
    if (!raw) return null;
    // Accept unencoded tmux pane ids such as %12 or %114 without passing them
    // through decodeURIComponent (where %12 would decode into a control char).
    // Encoded %25<digits> still decodes normally via decodeURIComponent.
    if (/^%\d+$/.test(raw) && !/^%25\d*$/.test(raw)) return raw.slice(1);
    var decoded = decodeURIComponent(raw);
    if (CONTROL_CHARS.test(decoded)) throw new URIError('control character in route segment');
    var stripped = decoded.charAt(0) === '%' ? decoded.slice(1) : decoded;
    return /^\d+$/.test(stripped) ? stripped : null;
  }

  function parse(hash) {
    var raw = typeof hash === 'string' ? hash : '';
    if (raw.charAt(0) === '#') raw = raw.slice(1);
    var cut = raw.indexOf('?');
    if (cut >= 0) raw = raw.slice(0, cut);
    var rawParts = raw.split('/').filter(Boolean);
    if (rawParts.length > 0 && rawParts[0] === 'pane') {
      if (rawParts.length !== 3) return defaultRoute();
      try {
        var paneServerId = decodeURIComponent(rawParts[1]);
        if (!paneServerId || CONTROL_CHARS.test(paneServerId)) return defaultRoute();
        var paneNum = parsePaneSegment(rawParts[2]);
        if (!paneNum) return defaultRoute();
        return { name: 'pane', params: { serverId: paneServerId, paneNum: paneNum, paneId: '%' + paneNum } };
      } catch (_e) {
        return defaultRoute();
      }
    }
    var parts;
    try {
      parts = toSegments(hash);
    } catch (_e) {
      // A bare tmux pane id such as %12 is an invalid escape; the whole route is unusable.
      return defaultRoute();
    }
    if (parts.length === 0) return defaultRoute();
    var head = parts[0];
    var rest = parts.slice(1);
    if (head === 'home') return defaultRoute();
    if (head === 'terminal') return parseTerminal(rest);
    if (head === 'workbench' && rest.length === 2) return { name: 'workbench', params: { serverId: rest[0], viewId: rest[1] } };
    if (head === 'servers' || head === 'server') return parseServers(rest);
    if (head === 'settings') {
      if (rest.length === 0) return { name: 'settings', params: {} };
      if (rest.length === 1) return { name: 'settings', params: { section: rest[0] } };
      return defaultRoute();
    }
    if (head === 'ssh' && rest.length === 0) return { name: 'ssh', params: {} };
    return defaultRoute();
  }

  function serialize(route) {
    var r = route && route.name ? route : defaultRoute();
    var p = r.params || {};
    if (r.name === 'workbench' && p.viewId) return '#/workbench/' + enc(p.serverId || DEFAULT_SERVER_ID) + '/' + enc(p.viewId);
    if (r.name === 'pane') {
      var rawPane = p.paneNum !== undefined && p.paneNum !== null ? String(p.paneNum)
        : (p.paneId !== undefined && p.paneId !== null ? String(p.paneId) : '');
      var match = rawPane.trim().replace(/^%/, '').match(/^\d+$/);
      var paneServer = p.serverId || DEFAULT_SERVER_ID;
      return match ? '#/pane/' + enc(paneServer) + '/' + enc(match[0]) : '#/terminal/' + enc(paneServer);
    }
    if (r.name === 'terminal') {
      var out = '#/terminal/' + enc(p.serverId || DEFAULT_SERVER_ID);
      for (var i = 1; i < TERMINAL_KEYS.length; i++) {
        var v = p[TERMINAL_KEYS[i]];
        if (v === undefined || v === null || v === '') break;
        out += '/' + enc(v);
      }
      return out;
    }
    if (r.name === 'servers') {
      return p.intent === 'new' ? '#/servers/new' : '#/servers';
    }
    if (r.name === 'server') {
      if (!p.serverId) return '#/servers';
      var section = SERVER_SECTIONS.indexOf(p.section) >= 0 ? p.section : 'performance';
      return '#/servers/' + enc(p.serverId) + '/' + section;
    }
    if (r.name === 'settings') {
      return p.section ? '#/settings/' + enc(p.section) : '#/settings';
    }
    if (r.name === 'ssh') return '#/ssh';
    return '#/terminal/' + enc(DEFAULT_SERVER_ID);
  }

  function definedKeys(params) {
    var out = [];
    Object.keys(params || {}).forEach(function (k) {
      if (params[k] !== undefined) out.push(k);
    });
    return out;
  }

  function isSame(a, b) {
    if (!a || !b) return a === b;
    if (a.name !== b.name) return false;
    var pa = a.params || {};
    var pb = b.params || {};
    var ka = definedKeys(pa);
    var kb = definedKeys(pb);
    if (ka.length !== kb.length) return false;
    for (var i = 0; i < ka.length; i++) {
      if (pa[ka[i]] !== pb[ka[i]]) return false;
    }
    return true;
  }

  function getLocation() {
    try {
      if (global && global.location) return global.location;
    } catch (_e) {}
    return null;
  }

  function current() {
    var loc = getLocation();
    return parse(loc ? loc.hash : '');
  }

  function notify(route) {
    var previous = lastRoute;
    lastRoute = route;
    listeners.slice().forEach(function (fn) {
      try {
        fn(route, previous);
      } catch (_e) {}
    });
  }

  function onHashChange() {
    var route = current();
    if (lastRoute && isSame(lastRoute, route)) return;
    notify(route);
  }

  function commitNavigation(loc, target, opts) {
    var consumedSentinel = Boolean(
      global.AnymuxBackStack
      && typeof global.AnymuxBackStack.consumePendingSentinel === 'function'
      && global.AnymuxBackStack.consumePendingSentinel()
    );
    if (((opts && opts.replace) || consumedSentinel) && typeof loc.replace === 'function') {
      loc.replace(target);
      return;
    }
    loc.hash = target;
  }

  function go(route, opts) {
    var loc = getLocation();
    if (!loc) return;
    var target = serialize(route);
    var gen = ++goGeneration;
    var backStack = global.AnymuxBackStack;
    if (backStack && typeof backStack.drainBeforeNavigation === 'function') {
      backStack.drainBeforeNavigation(function () {
        if (gen !== goGeneration) return;
        var currentLoc = getLocation();
        if (!currentLoc || (currentLoc.hash || '') === target) return;
        commitNavigation(currentLoc, target, opts);
      });
      return;
    }
    if ((loc.hash || '') === target) return;
    commitNavigation(loc, target, opts);
  }

  function subscribe(fn) {
    if (typeof fn !== 'function') return function () {};
    listeners.push(fn);
    return function () {
      var i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  function start() {
    if (started) return;
    started = true;
    hashListener = function () {
      onHashChange();
    };
    if (global && typeof global.addEventListener === 'function') {
      global.addEventListener('hashchange', hashListener);
    }
    var loc = getLocation();
    if (loc && (!loc.hash || loc.hash === '#')) {
      var target = serialize(defaultRoute());
      if (typeof loc.replace === 'function') loc.replace(target);
      else loc.hash = target;
    }
    notify(current());
  }

  function stop() {
    if (!started) return;
    started = false;
    ++goGeneration;
    if (hashListener && global && typeof global.removeEventListener === 'function') {
      global.removeEventListener('hashchange', hashListener);
    }
    hashListener = null;
    lastRoute = null;
  }

  function settings(section) {
    var s = section !== undefined && section !== null ? String(section).trim() : '';
    return { name: 'settings', params: s ? { section: s } : {} };
  }

  function pane(serverId, paneId) {
    var sid = serverId !== undefined && serverId !== null && String(serverId) ? String(serverId) : DEFAULT_SERVER_ID;
    var match = String(paneId === undefined || paneId === null ? '' : paneId).trim().replace(/^%/, '').match(/^\d+$/);
    if (!match) return { name: 'terminal', params: { serverId: sid } };
    return { name: 'pane', params: { serverId: sid, paneNum: match[0], paneId: '%' + match[0] } };
  }

  global.Router = {
    DEFAULT_SERVER_ID: DEFAULT_SERVER_ID,
    SERVER_SECTIONS: SERVER_SECTIONS,
    defaultRoute: defaultRoute,
    settings: settings,
    pane: pane,
    parse: parse,
    serialize: serialize,
    isSame: isSame,
    current: current,
    go: go,
    subscribe: subscribe,
    start: start,
    stop: stop,
  };
})(typeof window !== 'undefined' ? window : globalThis);
