// Theme transport and Presentation Bridge v2 for opt-in, sandboxed information pages.
// No layout or reset CSS; never weakens iframe sandbox isolation.
(function (global) {
  'use strict';
  var MESSAGE = 'anymux:presentation-theme';
  var ACTION_MESSAGE = 'anymux:presentation-action';
  var CAPABILITIES = Object.freeze(['open-source', 'open-sibling', 'prefill-terminal', 'export-artifact']);
  var MAX_PREFILL_LEN = 2000;
  var MAX_EXPORT_BYTES = 10 * 1024 * 1024;
  var PANE_ID_RE = /^%\d+$/;
  var SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
  var WIN_DRIVE_RE = /^[A-Za-z]:\//;
  var CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;
  var SIBLING_EXT_RE = /\.(?:html?|md)$/i;

  var COLORS = {
    '--pp-bg': '--workspace-bg',
    '--pp-surface': '--workspace-panel',
    '--pp-surface-alt': '--workspace-hover',
    '--pp-fg': '--workspace-text',
    '--pp-muted': '--workspace-muted',
    '--pp-border': '--workspace-line-strong',
    '--pp-accent': '--workspace-accent',
    '--pp-accent-fg': '--workspace-bg',
    '--pp-success': '--accent-green',
    '--pp-warning': '--accent-yellow',
    '--pp-danger': '--accent-red',
    '--pp-purple': '--accent-purple',
  };

  var frameContexts = typeof WeakMap === 'function' ? new WeakMap() : null;
  var trackedFrames = [];
  var actionHandlers = {};
  var messageListenerBound = false;
  var prefillConfirmPending = false;
  var copyConfirmPending = false;

  function normalizeHex(raw) {
    if (typeof raw !== 'string') return null;
    var value = raw.trim();
    if (/^#[\da-f]{6}$/i.test(value)) return value;
    var shortHex = /^#([\da-f])([\da-f])([\da-f])$/i.exec(value);
    if (shortHex) {
      return '#' + shortHex[1] + shortHex[1] + shortHex[2] + shortHex[2] + shortHex[3] + shortHex[3];
    }
    var rgb = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})(?:\s*[,/]\s*1(?:\.0*)?)?\s*\)$/i.exec(value);
    if (rgb) {
      var parts = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
      if (parts.every(function (n) { return n >= 0 && n <= 255; })) {
        return '#' + parts.map(function (n) { return n.toString(16).padStart(2, '0'); }).join('');
      }
    }
    return null;
  }

  function isInDock(frame) {
    return !!(frame && typeof frame.closest === 'function' && frame.closest('.fp-dock'));
  }

  function normalizeDirPath(raw) {
    if (typeof raw !== 'string') return null;
    var trimmed = raw.trim().replace(/\\/g, '/');
    if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return null;
    var clean = trimmed.replace(/\/+$/, '');
    if (!clean) return trimmed.charAt(0) === '/' ? '/' : null;
    if (/^[A-Za-z]:$/.test(clean)) return clean + '/';
    return clean;
  }

  function dirnamePosix(path) {
    var clean = normalizeDirPath(path);
    if (!clean || clean === '/') return null;
    var idx = clean.lastIndexOf('/');
    if (idx < 0) return null;
    if (idx === 0) return '/';
    var dir = clean.slice(0, idx);
    return /^[A-Za-z]:$/.test(dir) ? dir + '/' : dir;
  }

  function inferProjectRoot(filePath) {
    var clean = normalizeDirPath(filePath);
    if (!clean) return null;
    var patterns = [
      /^(.+?)\/\.anymux\/docs(?:\/|$)/i,
      /^(.+?)\/docs\/superpowers\/(?:specs|plans)(?:\/|$)/i,
      /^(.+?)\/\.superpowers\/sdd(?:\/|$)/i,
    ];
    for (var i = 0; i < patterns.length; i++) {
      var m = patterns[i].exec(clean);
      if (m && m[1] && m[1] !== '/') return m[1];
    }
    return null;
  }

  function capabilitiesForFrame(frame, opts) {
    if (opts && opts.snapshot) return [];
    if (frame && frameContexts && frameContexts.has(frame)) {
      var ctx = frameContexts.get(frame);
      var caps = [];
      if (ctx.projectRoot) caps.push('open-source');
      if (ctx.baseDir) caps.push('open-sibling');
      if (ctx.paneId && PANE_ID_RE.test(ctx.paneId)) caps.push('prefill-terminal');
      caps.push('export-artifact');
      return caps;
    }
    return [];
  }

  function getTheme(frame, opts) {
    var root = global.document.documentElement;
    var css = global.getComputedStyle(root);
    var tokens = {};
    Object.keys(COLORS).forEach(function (name) {
      var hex = normalizeHex(css.getPropertyValue(COLORS[name]));
      if (hex) tokens[name] = hex;
    });
    var theme = global.Theme;
    var inDock = isInDock(frame);
    var transparency = frame && theme && theme.supportsTransparency() ? theme.getTransparency() : 0;
    var glassIntensity = frame && theme && theme.supportsGlassIntensity() ? theme.getGlassIntensity() : 0;
    var wallpaperGlass = false;
    if (transparency === 0 && inDock && theme && typeof theme.isWallpaperActive === 'function' && theme.isWallpaperActive()) {
      var g = typeof theme.getGlass === 'function' ? theme.getGlass() : { terminalTint: 66, blurRadius: 22 };
      transparency = Math.max(1, Math.min(50, Math.round((100 - (g.terminalTint || 66)) * 0.6)));
      glassIntensity = Math.max(0, Math.min(100, Math.round(((g.blurRadius || 22) / 48) * 100)));
      wallpaperGlass = true;
    }
    return {
      type: MESSAGE,
      version: 1,
      themeId: root.getAttribute('data-theme') || '',
      colorScheme: root.getAttribute('data-color-scheme') === 'light' ? 'light' : 'dark',
      tokens: tokens,
      appearance: {
        // Modal readers and portable snapshots keep an opaque reading surface.
        material: (transparency > 0 || wallpaperGlass) && inDock ? 'native-glass' : 'solid',
        transparency: transparency,
        glassIntensity: glassIntensity,
      },
      capabilities: capabilitiesForFrame(frame, opts),
    };
  }

  // Serialized into srcdoc, so this function must not capture host variables.
  function installBridge(initial, parentOrigin) {
    var ALLOWED_CAPS = ['open-source', 'open-sibling', 'prefill-terminal', 'export-artifact'];
    var names = Object.keys(initial.tokens);
    var current;
    var capabilities = [];
    var validParentOrigin = null;
    try {
      var parsedOrigin = new URL(String(parentOrigin || ''));
      if ((parsedOrigin.protocol === 'http:' || parsedOrigin.protocol === 'https:')
        && parsedOrigin.origin && parsedOrigin.origin !== 'null') {
        validParentOrigin = parsedOrigin.origin;
      }
    } catch (_) { validParentOrigin = null; }

    function apply(theme) {
      if (!theme || theme.type !== initial.type || theme.version !== 1
        || typeof theme.themeId !== 'string' || !/^[a-z0-9-]*$/.test(theme.themeId)
        || !['light', 'dark'].includes(theme.colorScheme) || !theme.tokens) return;
      // Appearance is additive to v1; older color-only messages remain valid.
      var appearance = theme.appearance || { material: 'solid', transparency: 0, glassIntensity: 0 };
      if (!['solid', 'native-glass'].includes(appearance.material)
        || !Number.isFinite(appearance.transparency) || appearance.transparency < 0 || appearance.transparency > 50
        || !Number.isFinite(appearance.glassIntensity) || appearance.glassIntensity < 0 || appearance.glassIntensity > 100
        || (appearance.material === 'native-glass' && appearance.transparency === 0)) return;
      // Capabilities are additive to v1; older theme-only messages keep existing capabilities.
      var nextCaps = capabilities;
      if (theme.capabilities !== undefined) {
        if (!Array.isArray(theme.capabilities)) return;
        nextCaps = [];
        for (var c = 0; c < theme.capabilities.length; c++) {
          var cap = theme.capabilities[c];
          if (typeof cap !== 'string' || ALLOWED_CAPS.indexOf(cap) === -1) return;
          if (nextCaps.indexOf(cap) === -1) nextCaps.push(cap);
        }
      }
      var tokens = {};
      var validCount = 0;
      var prevTokens = (current && current.tokens) || initial.tokens || {};
      for (var i = 0; i < names.length; i++) {
        var key = names[i];
        var value = theme.tokens[key];
        if (value === undefined) {
          if (typeof prevTokens[key] === 'string' && /^#[\da-f]{6}$/i.test(prevTokens[key])) {
            tokens[key] = prevTokens[key];
          }
          continue;
        }
        if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value)) return;
        tokens[key] = value;
        validCount++;
      }
      if (names.length > 0 && validCount === 0) return;
      capabilities = nextCaps;
      var root = document.documentElement;
      names.forEach(function (name) {
        if (tokens[name]) root.style.setProperty(name, tokens[name]);
      });
      var glass = appearance.material === 'native-glass';
      root.style.setProperty('--pp-page-bg', glass ? 'transparent' : tokens['--pp-bg'] || 'Canvas');
      var surface = tokens['--pp-surface'];
      if (glass && surface) {
        var rgb = [1, 3, 5].map(function (offset) { return parseInt(surface.slice(offset, offset + 2), 16); });
        surface = 'rgba(' + rgb.join(', ') + ', 0.16)';
      }
      root.style.setProperty('--pp-glass-surface', surface || 'Canvas');
      root.style.colorScheme = theme.colorScheme;
      root.setAttribute('data-panel-theme', theme.themeId);
      root.setAttribute('data-panel-material', appearance.material);
      current = Object.freeze({
        version: 1,
        themeId: theme.themeId,
        colorScheme: theme.colorScheme,
        tokens: Object.freeze(tokens),
        appearance: Object.freeze({
          material: appearance.material,
          transparency: appearance.transparency,
          glassIntensity: appearance.glassIntensity,
        }),
        capabilities: Object.freeze(capabilities.slice()),
      });
      document.dispatchEvent(new CustomEvent('panel-theme-change', { detail: current }));
    }

    function hasCapability(name) {
      return typeof name === 'string'
        && !!validParentOrigin
        && window.parent !== window
        && capabilities.indexOf(name) !== -1;
    }

    function invoke(action, payload) {
      if (!hasCapability(action) || !validParentOrigin) return false;
      var safePayload = (payload && typeof payload === 'object' && !Array.isArray(payload)) ? payload : {};
      parent.postMessage({
        type: 'anymux:presentation-action',
        version: 2,
        action: action,
        payload: safePayload,
      }, validParentOrigin);
      return true;
    }

    window.PanelPresentation = Object.freeze({
      getTheme: function () { return current; },
      hasCapability: hasCapability,
      invoke: invoke,
    });
    window.addEventListener('message', function (event) {
      if (event.source === parent && validParentOrigin && event.origin === validParentOrigin) apply(event.data);
    });
    apply(initial);
  }

  function extractHeadSlice(content) {
    var headEnd = /<\/head\s*>/i.exec(content);
    if (headEnd) {
      var headPart = content.slice(0, headEnd.index + headEnd[0].length);
      return /anymux-presentation|tmux-panel-presentation/i.test(headPart) ? headPart : null;
    }
    var bodyStart = /<body(?=[\s>/])/i.exec(content);
    if (bodyStart) {
      var preBody = content.slice(0, bodyStart.index);
      return /anymux-presentation|tmux-panel-presentation/i.test(preBody) ? preBody : null;
    }
    if (content.length <= 262144) return content;
    var prefix = content.slice(0, 65536);
    return /anymux-presentation|tmux-panel-presentation/i.test(prefix) ? prefix : null;
  }

  function findHeadInsertOffset(content) {
    var pos = 0;
    while (pos < content.length) {
      var rest = content.slice(pos);
      var m = /^\s+/.exec(rest)
        || /^<!--[\s\S]*?-->/.exec(rest)
        || /^<!doctype\s*(?:"[^"]*"|'[^']*'|[^>"'])*>/i.exec(rest)
        || /^<html(?=[\s>])(?:"[^"]*"|'[^']*'|[^>"'])*>/i.exec(rest);
      if (!m) break;
      pos += m[0].length;
    }
    var headMatch = /^<head(?=[\s>])(?:"[^"]*"|'[^']*'|[^>"'])*>/i.exec(content.slice(pos));
    return headMatch ? pos + headMatch[0].length : pos;
  }

  function hasPresentationMetaHtml(content) {
    if (typeof content !== 'string' || !/anymux-presentation|tmux-panel-presentation/i.test(content)) return false;
    var headSlice = extractHeadSlice(content);
    if (!headSlice) return false;
    var doc = new global.DOMParser().parseFromString(headSlice, 'text/html');
    // tmux-panel-presentation: pages written before the rename.
    return !!(doc.head && doc.head.querySelector('meta[name="anymux-presentation"][content="1"], meta[name="tmux-panel-presentation"][content="1"]'));
  }

  function ensureExportOnlyContext(frame) {
    if (!frame || !frameContexts || frameContexts.has(frame)) return;
    ensureMessageListener();
    frameContexts.set(frame, Object.freeze({
      filePath: null,
      baseDir: null,
      projectRoot: null,
      paneId: null,
      source: null,
      serverInstance: null,
      exportOnly: true,
    }));
    trackFrame(frame);
  }

  function prepare(content, frame, opts) {
    if (!hasPresentationMetaHtml(content)) return content;
    // External prepare(rawHtml, frame) calls produce standalone offline snapshots by default
    // (stripping host origin & capabilities and keeping a solid surface). Only mount() passes { live: true }.
    var isLive = Boolean(opts && opts.live === true && !(opts && opts.snapshot));
    var themeOpts = isLive ? { live: true } : { snapshot: true };
    var origin = isLive && global.location && global.location.origin ? global.location.origin : '';
    // Only public appearance data goes into the frame, never URLs or credentials.
    var args = JSON.stringify([getTheme(isLive ? frame : null, themeOpts), origin]).replace(/</g, '\\u003c');
    var tag = '<script>(' + installBridge.toString() + ').apply(null,' + args + ');</script>';
    var offset = findHeadInsertOffset(content);
    return content.slice(0, offset) + tag + content.slice(offset);
  }

  function send(frame) {
    if (frame && frame.contentWindow) frame.contentWindow.postMessage(getTheme(frame), '*'); // opaque sandbox origin
  }

  function attach(frame) {
    if (!frame) return;
    frame.setAttribute('data-panel-presentation', '1');
    ensureExportOnlyContext(frame);
    if (!frame.__panelPresentationBound) {
      frame.__panelPresentationBound = true;
      frame.addEventListener('load', function () { send(frame); });
    }
  }

  function mount(frame, content) {
    if (!frame) return;
    var isOptIn = hasPresentationMetaHtml(content);
    if (isOptIn) ensureExportOnlyContext(frame);
    var html = isOptIn ? prepare(content, frame, { live: true }) : content;
    if (html !== content) {
      frame.__panelPresentationSource = content;
      attach(frame);
    }
    frame.srcdoc = html;
  }

  function sync(root) {
    if (root) root.querySelectorAll('iframe[data-panel-presentation="1"]').forEach(send);
  }

  // --- Host-side Presentation Bridge v2 ---

  function showToast(message, isError) {
    if (typeof actionHandlers.toast === 'function') {
      actionHandlers.toast(message, !!isError);
      return;
    }
    if (global.Blocks && global.Blocks.ui && typeof global.Blocks.ui.toast === 'function') {
      global.Blocks.ui.toast(message, { error: !!isError });
    }
  }

  function trackFrame(frame) {
    var hasWeakRef = typeof WeakRef === 'function';
    var found = false;
    var next = [];
    for (var i = 0; i < trackedFrames.length; i++) {
      var entry = trackedFrames[i];
      var ref = hasWeakRef ? entry.deref() : entry;
      if (!ref) continue;
      if (ref === frame) found = true;
      next.push(entry);
    }
    if (!found) next.push(hasWeakRef ? new WeakRef(frame) : frame);
    trackedFrames = next;
  }

  function untrackFrame(frame) {
    var hasWeakRef = typeof WeakRef === 'function';
    trackedFrames = trackedFrames.filter(function (entry) {
      var ref = hasWeakRef ? entry.deref() : entry;
      return ref && ref !== frame;
    });
  }

  function findLiveRegisteredFrame(sourceWindow) {
    if (!sourceWindow || !frameContexts) return null;
    var hasWeakRef = typeof WeakRef === 'function';
    var alive = [];
    var matched = null;
    for (var i = 0; i < trackedFrames.length; i++) {
      var entry = trackedFrames[i];
      var frame = hasWeakRef ? entry.deref() : entry;
      if (!frame) continue;
      alive.push(entry);
      if (!matched
        && frame.isConnected
        && frame.getAttribute('data-panel-presentation') === '1'
        && frame.contentWindow
        && frame.contentWindow === sourceWindow
        && frameContexts.has(frame)) {
        matched = frame;
      }
    }
    trackedFrames = alive;
    return matched;
  }

  function isFrameActiveVisible(frame) {
    if (!frame || !frame.isConnected) return false;
    if (frame.hidden) return false;
    if (typeof frame.closest === 'function'
      && frame.closest('[hidden], [data-fp-parked], .fp-dock-mobile-drawer-closing, .fp-dock-desktop-closing')) return false;
    if (global.document && global.document.visibilityState === 'hidden') return false;
    return true;
  }

  function normalizeContext(ctx, prev) {
    if (!ctx || typeof ctx !== 'object') return null;
    var filePath = normalizeDirPath(ctx.filePath);
    var baseDir = normalizeDirPath(ctx.baseDir) || dirnamePosix(filePath);
    var projectRoot;
    if (ctx.projectRoot !== undefined) {
      projectRoot = normalizeDirPath(ctx.projectRoot);
    } else {
      var inferred = inferProjectRoot(filePath);
      projectRoot = inferred || (prev && prev.filePath && prev.filePath === filePath ? prev.projectRoot : null);
    }
    var paneId = (typeof ctx.paneId === 'string' && PANE_ID_RE.test(ctx.paneId)) ? ctx.paneId : null;
    var serverInstance = null;
    if (ctx.serverInstance !== undefined) {
      serverInstance = (typeof ctx.serverInstance === 'string' && ctx.serverInstance.trim())
        ? ctx.serverInstance.trim()
        : null;
    } else if (ctx.source && typeof ctx.source.instanceId === 'string' && ctx.source.instanceId.trim()) {
      serverInstance = ctx.source.instanceId.trim();
    } else if (prev && prev.paneId && prev.paneId === paneId && prev.serverInstance) {
      serverInstance = prev.serverInstance;
    }
    var sourceObj = null;
    if (ctx.source && typeof ctx.source === 'object') {
      var serverId = typeof ctx.source.serverId === 'string' && ctx.source.serverId.trim()
        ? ctx.source.serverId.trim()
        : 'local';
      sourceObj = Object.freeze({ serverId: serverId, paneId: paneId });
    } else if (paneId) {
      sourceObj = Object.freeze({ serverId: 'local', paneId: paneId });
    }
    return Object.freeze({
      filePath: filePath,
      baseDir: baseDir,
      projectRoot: projectRoot,
      paneId: paneId,
      source: sourceObj,
      serverInstance: serverInstance,
    });
  }

  function hasDotOrGitTraversal(segments) {
    for (var i = 0; i < segments.length; i++) {
      var seg = segments[i];
      if (seg === '..') return true;
      if (seg.toLowerCase() === '.git') return true;
    }
    return false;
  }

  function cleanSegments(rawSegments) {
    var out = [];
    for (var i = 0; i < rawSegments.length; i++) {
      var seg = rawSegments[i];
      if (!seg || seg === '.') continue;
      if (seg === '..' || seg.toLowerCase() === '.git') return null;
      out.push(seg);
    }
    return out;
  }

  function validateOpenSourcePayload(payload, ctx) {
    if (!payload || typeof payload !== 'object' || !ctx || !ctx.projectRoot) return null;
    var rawPath = payload.path;
    if (typeof rawPath !== 'string' || !rawPath || rawPath.length > 2048) return null;
    if (CONTROL_CHARS_RE.test(rawPath) || rawPath.indexOf('\\') !== -1) return null;
    if (rawPath.charAt(0) === '~') return null;

    var root = ctx.projectRoot;
    if (root === '/') return null;
    var rootIsWin = WIN_DRIVE_RE.test(root);
    var rootPrefix = root.endsWith('/') ? root : root + '/';

    // Reject URL schemes (javascript:, http:, file:, data:, etc.); allow Windows drive prefix only for Windows roots.
    if (SCHEME_RE.test(rawPath)) {
      if (!(rootIsWin && WIN_DRIVE_RE.test(rawPath) && rawPath.indexOf(':', 2) === -1)) return null;
    }

    var isAbsolute = rawPath.charAt(0) === '/' || (rootIsWin && WIN_DRIVE_RE.test(rawPath));
    var resolved;
    if (isAbsolute) {
      var drivePrefix = rootIsWin ? rawPath.slice(0, 2) : '';
      var body = rootIsWin ? rawPath.slice(2) : rawPath;
      var absSegs = cleanSegments(body.split('/'));
      if (!absSegs || absSegs.length === 0) return null;
      resolved = (drivePrefix ? drivePrefix : '') + '/' + absSegs.join('/');
      if (!resolved.startsWith(rootPrefix) || resolved.length <= rootPrefix.length) return null;
    } else {
      var relSegs = cleanSegments(rawPath.split('/'));
      if (!relSegs || relSegs.length === 0) return null;
      resolved = rootPrefix + relSegs.join('/');
      if (!resolved.startsWith(rootPrefix)) return null;
    }

    // Re-check all segments of the final path against .. and .git.
    var checkPart = rootIsWin ? resolved.slice(2) : resolved;
    if (hasDotOrGitTraversal(checkPart.split('/').filter(Boolean))) return null;

    var lineRef = null;
    if (payload.line !== undefined && payload.line !== null) {
      if (!Number.isInteger(payload.line) || payload.line < 1 || payload.line > 10000000) return null;
      lineRef = payload.line;
    }
    var endLine = null;
    if (payload.endLine !== undefined && payload.endLine !== null) {
      if (lineRef === null || !Number.isInteger(payload.endLine) || payload.endLine < lineRef || payload.endLine > 10000000) return null;
      endLine = payload.endLine;
    }

    return { resolvedPath: resolved, lineRef: lineRef, endLine: endLine };
  }

  function validateOpenSiblingPayload(payload, ctx) {
    if (!payload || typeof payload !== 'object' || !ctx || !ctx.baseDir) return null;
    var rawHref = payload.href;
    if (typeof rawHref !== 'string' || !rawHref || rawHref.length > 1024) return null;
    if (CONTROL_CHARS_RE.test(rawHref) || rawHref.indexOf('\\') !== -1) return null;

    var hashIdx = rawHref.indexOf('#');
    var rawRel = hashIdx >= 0 ? rawHref.slice(0, hashIdx) : rawHref;
    var hrefFrag = hashIdx >= 0 ? rawHref.slice(hashIdx + 1) : null;

    if (!rawRel || rawRel.indexOf('?') !== -1) return null;
    if (rawRel.charAt(0) === '/' || rawRel.charAt(0) === '~') return null;
    if (SCHEME_RE.test(rawRel)) return null;

    var rawParts = rawRel.split('/');
    var segs = [];
    for (var i = 0; i < rawParts.length; i++) {
      var part = rawParts[i];
      if (!part) continue;
      var decoded;
      try {
        decoded = decodeURIComponent(part);
      } catch (_) {
        return null;
      }
      if (!decoded || decoded === '.') continue;
      if (decoded === '..'
        || decoded.indexOf('/') !== -1
        || decoded.indexOf('\\') !== -1
        || CONTROL_CHARS_RE.test(decoded)
        || decoded.toLowerCase() === '.git') {
        return null;
      }
      segs.push(decoded);
    }
    if (segs.length === 0) return null;
    var relPath = segs.join('/');
    if (!SIBLING_EXT_RE.test(relPath)) return null;

    var basePrefix = ctx.baseDir.endsWith('/') ? ctx.baseDir : ctx.baseDir + '/';
    var resolved = basePrefix + relPath;
    if (!resolved.startsWith(basePrefix)) return null;

    var rawFrag = payload.fragment !== undefined && payload.fragment !== null ? payload.fragment : hrefFrag;
    var fragment = null;
    if (rawFrag !== null && rawFrag !== undefined && rawFrag !== '') {
      if (typeof rawFrag !== 'string' || rawFrag.length > 256 || CONTROL_CHARS_RE.test(rawFrag)) return null;
      fragment = rawFrag;
    }

    return { resolvedPath: resolved, fragment: fragment };
  }

  function validatePrefillTerminalPayload(payload, ctx) {
    if (!payload || typeof payload !== 'object' || !ctx) return null;
    if (!ctx.paneId || !PANE_ID_RE.test(ctx.paneId)) return null;
    var rawText = payload.text;
    if (typeof rawText !== 'string' || rawText.length > MAX_PREFILL_LEN * 4) return null;
    var sanitized = rawText
      .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
      .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/[\x00-\x1f\x7f]/g, '')
      .trim();
    if (!sanitized || sanitized.length > MAX_PREFILL_LEN || sanitized.charAt(0) === '-') return null;
    return { text: sanitized };
  }

  function sanitizeExportFilename(rawFilename, mime) {
    var ext = mime === 'image/png' ? '.png' : '.svg';
    var base = '';
    if (typeof rawFilename === 'string') {
      var parts = rawFilename.replace(/\\/g, '/').split('/');
      base = parts[parts.length - 1] || '';
    }
    base = base
      .replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, '')
      .replace(/^\.+/, '')
      .trim();
    if (!base) base = 'export' + ext;
    if (base.length > 120) base = base.slice(0, 120);
    if (!base.toLowerCase().endsWith(ext)) {
      base = base.replace(/\.[a-z0-9]{1,8}$/i, '') + ext;
    }
    return base;
  }

  function decodeBase64Bytes(base64) {
    if (typeof base64 !== 'string' || !base64 || typeof global.atob !== 'function') return null;
    var clean = base64.replace(/\s+/g, '');
    if (!clean || clean.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return null;
    var estimatedBytes = Math.floor((clean.length * 3) / 4);
    if (estimatedBytes > MAX_EXPORT_BYTES) return null;
    try {
      var binary = global.atob(clean);
      if (binary.length > MAX_EXPORT_BYTES) return null;
      var bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return { bytes: bytes, cleanBase64: clean };
    } catch (_) {
      return null;
    }
  }

  function utf8ByteLength(str) {
    if (typeof TextEncoder === 'function') return new TextEncoder().encode(str).length;
    return str.length * 3;
  }

  function validateExportArtifactPayload(payload) {
    if (!payload || typeof payload !== 'object') return null;
    var mime = payload.mime;
    if (mime !== 'image/svg+xml' && mime !== 'image/png') return null;
    var mode = payload.mode;
    if (mode !== 'download' && mode !== 'copy') return null;
    if (payload.filename !== undefined && typeof payload.filename !== 'string') return null;
    var filename = sanitizeExportFilename(payload.filename, mime);
    var rawData = payload.payload;
    if (typeof rawData !== 'string' || !rawData) return null;

    if (mime === 'image/svg+xml') {
      var svgText = rawData;
      var svgDataB64 = /^data:image\/svg\+xml(?:;charset=[^;,]+)?;base64,([\s\S]+)$/i.exec(rawData);
      var svgDataUrl = !svgDataB64 && /^data:image\/svg\+xml(?:;charset=[^;,]+)?,([\s\S]+)$/i.exec(rawData);
      if (svgDataB64) {
        var decodedSvg = decodeBase64Bytes(svgDataB64[1]);
        if (!decodedSvg) return null;
        svgText = typeof TextDecoder === 'function'
          ? new TextDecoder('utf-8').decode(decodedSvg.bytes)
          : String.fromCharCode.apply(null, Array.prototype.slice.call(decodedSvg.bytes));
      } else if (svgDataUrl) {
        try { svgText = decodeURIComponent(svgDataUrl[1]); } catch (_) { return null; }
      }
      if (utf8ByteLength(svgText) > MAX_EXPORT_BYTES) return null;
      var trimmedSvg = svgText.trim();
      if (!/^(?:<\?xml[\s\S]*?\?>\s*)?<svg[\s>]/i.test(trimmedSvg)) return null;
      if (/<script\b/i.test(trimmedSvg)) return null;
      return {
        filename: filename,
        mime: mime,
        mode: mode,
        svgText: trimmedSvg,
        bytes: null,
        pngBase64: null,
      };
    }

    // image/png: accept data:image/png;base64,... or raw base64 PNG with valid PNG header.
    var b64 = rawData;
    var pngPrefix = /^data:image\/png;base64,([\s\S]+)$/i.exec(rawData);
    if (pngPrefix) b64 = pngPrefix[1];
    else if (/^data:/i.test(rawData)) return null;

    var decodedPng = decodeBase64Bytes(b64);
    if (!decodedPng || decodedPng.bytes.length < 8) return null;
    var b = decodedPng.bytes;
    // PNG magic signature: 89 50 4E 47 0D 0A 1A 0A
    if (b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47
      || b[4] !== 0x0d || b[5] !== 0x0a || b[6] !== 0x1a || b[7] !== 0x0a) {
      return null;
    }
    return {
      filename: filename,
      mime: mime,
      mode: mode,
      svgText: null,
      bytes: decodedPng.bytes,
      pngBase64: decodedPng.cleanBase64,
    };
  }

  function defaultExportArtifact(validated) {
    if (validated.mode === 'download') {
      var blob = validated.mime === 'image/png'
        ? new global.Blob([validated.bytes], { type: 'image/png' })
        : new global.Blob([validated.svgText], { type: 'image/svg+xml;charset=utf-8' });
      var url = global.URL.createObjectURL(blob);
      var link = global.document.createElement('a');
      link.href = url;
      link.download = validated.filename;
      link.style.display = 'none';
      global.document.body.appendChild(link);
      link.click();
      global.setTimeout(function () {
        try { link.remove(); } catch (_) { /* ignore */ }
      }, 1000);
      global.setTimeout(function () {
        try { global.URL.revokeObjectURL(url); } catch (_) { /* ignore */ }
      }, 60000);
      showToast('已导出 ' + validated.filename, false);
      return Promise.resolve(true);
    }

    // mode === 'copy'
    if (validated.mime === 'image/png') {
      var handlers = global.webkit && global.webkit.messageHandlers;
      var nativeClipboard = handlers && (handlers.anymuxClipboard || handlers.tmuxPanelClipboard);
      if (nativeClipboard && typeof nativeClipboard.postMessage === 'function') {
        nativeClipboard.postMessage({ pngBase64: validated.pngBase64 });
        showToast('已复制 PNG 到剪贴板', false);
        return Promise.resolve(true);
      }
      if (global.navigator && global.navigator.clipboard
        && typeof global.navigator.clipboard.write === 'function'
        && typeof global.ClipboardItem === 'function') {
        var pngBlob = new global.Blob([validated.bytes], { type: 'image/png' });
        return global.navigator.clipboard.write([
          new global.ClipboardItem({ 'image/png': pngBlob }),
        ]).then(function () {
          showToast('已复制 PNG 到剪贴板', false);
          return true;
        }, function () {
          showToast('复制 PNG 失败', true);
          return false;
        });
      }
      showToast('当前环境不支持图片剪贴板', true);
      return Promise.resolve(false);
    }

    if (global.navigator && global.navigator.clipboard && typeof global.navigator.clipboard.writeText === 'function') {
      return global.navigator.clipboard.writeText(validated.svgText).then(function () {
        showToast('已复制 SVG 到剪贴板', false);
        return true;
      }, function () {
        showToast('复制 SVG 失败', true);
        return false;
      });
    }
    showToast('当前环境不支持剪贴板写入', true);
    return Promise.resolve(false);
  }

  function showHostConfirmDialog(dialogOpts) {
    var doc = global.document;
    if (!doc || !doc.body || typeof doc.createElement !== 'function') return null;
    return new Promise(function (resolve) {
      var settled = false;
      var previousFocus = doc.activeElement;
      var overlay = doc.createElement('div');
      overlay.className = 'pp-confirm-overlay';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;'
        + 'justify-content:center;padding:16px;background:rgba(0,0,0,0.55);box-sizing:border-box;';

      var box = doc.createElement('div');
      box.className = 'pp-confirm-dialog';
      box.setAttribute('role', 'alertdialog');
      box.setAttribute('aria-modal', 'true');
      box.style.cssText = 'background:var(--workspace-panel,#1e2030);color:var(--workspace-text,#e2e8f0);'
        + 'border:1px solid var(--workspace-line-strong,#3b4261);border-radius:10px;width:min(540px,100%);'
        + 'max-height:calc(100vh - 32px);display:flex;flex-direction:column;overflow:hidden;'
        + 'box-shadow:0 18px 48px rgba(0,0,0,0.45);box-sizing:border-box;padding:16px;gap:10px;';

      var titleId = 'pp-confirm-title-' + Date.now();
      var title = doc.createElement('h3');
      title.id = titleId;
      title.className = 'pp-confirm-title';
      title.textContent = dialogOpts.title || '确认操作';
      title.style.cssText = 'margin:0;font-size:15px;font-weight:600;line-height:1.4;flex-shrink:0;';
      box.setAttribute('aria-labelledby', titleId);
      box.appendChild(title);

      if (dialogOpts.lead) {
        var lead = doc.createElement('p');
        lead.className = 'pp-confirm-lead';
        lead.textContent = dialogOpts.lead;
        lead.style.cssText = 'margin:0;font-size:13px;line-height:1.45;color:var(--workspace-muted,#94a3b8);flex-shrink:0;';
        box.appendChild(lead);
      }

      if (dialogOpts.bodyText != null) {
        var bodyBox = doc.createElement('pre');
        bodyBox.className = 'pp-confirm-text';
        bodyBox.textContent = dialogOpts.bodyText;
        bodyBox.style.margin = '0';
        bodyBox.style.padding = '10px 12px';
        bodyBox.style.borderRadius = '6px';
        bodyBox.style.background = 'var(--workspace-bg,#131520)';
        bodyBox.style.border = '1px solid var(--workspace-line-strong,#3b4261)';
        bodyBox.style.color = 'var(--workspace-text,#e2e8f0)';
        bodyBox.style.fontFamily = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
        bodyBox.style.fontSize = '12.5px';
        bodyBox.style.lineHeight = '1.5';
        bodyBox.style.whiteSpace = 'pre-wrap';
        bodyBox.style.wordBreak = 'break-all';
        bodyBox.style.maxHeight = '240px';
        bodyBox.style.overflow = 'auto';
        bodyBox.style.boxSizing = 'border-box';
        box.appendChild(bodyBox);
      } else if (dialogOpts.message) {
        var msgEl = doc.createElement('div');
        msgEl.className = 'pp-confirm-text';
        msgEl.textContent = dialogOpts.message;
        msgEl.style.margin = '0';
        msgEl.style.fontSize = '13px';
        msgEl.style.lineHeight = '1.5';
        msgEl.style.whiteSpace = 'pre-wrap';
        msgEl.style.wordBreak = 'break-all';
        msgEl.style.maxHeight = '240px';
        msgEl.style.overflow = 'auto';
        box.appendChild(msgEl);
      }

      var actions = doc.createElement('div');
      actions.className = 'pp-confirm-actions';
      actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:4px;flex-shrink:0;';

      var cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'pp-confirm-cancel';
      cancelBtn.textContent = dialogOpts.cancelLabel || '取消';
      cancelBtn.style.cssText = 'padding:6px 14px;border-radius:6px;border:1px solid var(--workspace-line-strong,#3b4261);'
        + 'background:transparent;color:var(--workspace-text,#e2e8f0);cursor:pointer;font-size:13px;';

      var okBtn = doc.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'pp-confirm-ok';
      okBtn.textContent = dialogOpts.confirmLabel || '确定';
      okBtn.style.cssText = 'padding:6px 14px;border-radius:6px;border:none;'
        + 'background:var(--workspace-accent,#7aa2f7);color:var(--workspace-bg,#131520);'
        + 'cursor:pointer;font-size:13px;font-weight:600;';

      function finish(result) {
        if (settled) return;
        settled = true;
        doc.removeEventListener('keydown', onDocKeydown, true);
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        if (previousFocus && typeof previousFocus.focus === 'function' && previousFocus.isConnected) {
          try { previousFocus.focus(); } catch (_) { /* ignore */ }
        }
        resolve(Boolean(result));
      }

      function onDocKeydown(e) {
        if (!e) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          finish(false);
        }
      }

      overlay.addEventListener('click', function (e) {
        if (e && e.target === overlay) finish(false);
      });
      cancelBtn.addEventListener('click', function () { finish(false); });
      cancelBtn.addEventListener('keydown', function (e) {
        if (e && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          e.stopPropagation();
          finish(false);
        }
      });
      okBtn.addEventListener('click', function () { finish(true); });
      okBtn.addEventListener('keydown', function (e) {
        if (e && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          e.stopPropagation();
          finish(true);
        }
      });

      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      box.appendChild(actions);
      overlay.appendChild(box);
      doc.body.appendChild(overlay);
      doc.addEventListener('keydown', onDocKeydown, true);
      // Always default focus to Cancel so accidental Enter never confirms a privileged action.
      cancelBtn.focus();
    });
  }

  function runHostConfirm(customFn, callbackArgs, dialogOpts) {
    try {
      if (typeof customFn === 'function') {
        return Promise.resolve(customFn.apply(null, callbackArgs)).then(Boolean, function () { return false; });
      }
      var builtin = showHostConfirmDialog(dialogOpts);
      if (builtin) return builtin;
      if (typeof global.confirm === 'function') {
        return Promise.resolve(Boolean(global.confirm(dialogOpts.title + '\n\n' + dialogOpts.message)));
      }
    } catch (_) {
      return Promise.resolve(false);
    }
    // Fail closed if no trusted host confirmation prompt is available.
    return Promise.resolve(false);
  }

  function confirmPrefillTerminal(text, ctx) {
    // Always display the full sanitized text without truncation so the user inspects every character.
    var title = '确认填入终端输入（' + ctx.paneId + '）';
    var lead = '以下完整内容将填入窗格 ' + ctx.paneId + '（不会自动按回车）：';
    var message = lead + '\n\n' + text;
    var dialogOpts = {
      title: title,
      lead: lead,
      bodyText: text,
      message: message,
      confirmLabel: '填入终端',
      cancelLabel: '取消',
    };
    return runHostConfirm(actionHandlers.confirmPrefill, [text, ctx, dialogOpts], dialogOpts);
  }

  function confirmExportCopy(artifact, ctx) {
    var formatLabel = artifact.mime === 'image/png' ? 'PNG 图片' : 'SVG 图像';
    var title = '确认复制到系统剪贴板';
    var message = '当前演示页面请求将 ' + formatLabel + '（' + artifact.filename + '）写入系统剪贴板，是否允许？';
    var dialogOpts = {
      title: title,
      message: message,
      confirmLabel: '允许复制',
      cancelLabel: '取消',
    };
    return runHostConfirm(actionHandlers.confirmExportCopy, [artifact, ctx, dialogOpts], dialogOpts);
  }

  function handleActionMessage(event) {
    if (!event || !event.data || typeof event.data !== 'object') return false;
    var data = event.data;
    if (data.type !== ACTION_MESSAGE || data.version !== 2) return false;
    if (typeof data.action !== 'string' || CAPABILITIES.indexOf(data.action) === -1) return false;

    var frame = findLiveRegisteredFrame(event.source);
    if (!frame) return false;
    // Block all bridge actions from hidden, parked, or inactive-document frames.
    if (!isFrameActiveVisible(frame)) return false;
    var ctx = frameContexts.get(frame);
    if (!ctx) return false;

    var payload = (data.payload && typeof data.payload === 'object' && !Array.isArray(data.payload)) ? data.payload : {};

    if (data.action === 'open-source') {
      var src = validateOpenSourcePayload(payload, ctx);
      if (!src) return false;
      if (typeof actionHandlers.openSource === 'function') {
        actionHandlers.openSource(src.resolvedPath, ctx, { lineRef: src.lineRef, endLine: src.endLine });
        return true;
      }
      return false;
    }

    if (data.action === 'open-sibling') {
      var sib = validateOpenSiblingPayload(payload, ctx);
      if (!sib) return false;
      if (typeof actionHandlers.openSibling === 'function') {
        actionHandlers.openSibling(sib.resolvedPath, ctx, { activate: true, fragment: sib.fragment, source: ctx.source });
        return true;
      }
      return false;
    }

    if (data.action === 'prefill-terminal') {
      var prefill = validatePrefillTerminalPayload(payload, ctx);
      if (!prefill) return false;
      if (typeof actionHandlers.prefillTerminal !== 'function') return false;
      if (prefillConfirmPending) return false;
      prefillConfirmPending = true;
      confirmPrefillTerminal(prefill.text, ctx).then(function (confirmed) {
        prefillConfirmPending = false;
        if (!confirmed) return;
        if (!isFrameActiveVisible(frame) || frameContexts.get(frame) !== ctx) return;
        if (typeof actionHandlers.prefillTerminal === 'function') {
          actionHandlers.prefillTerminal(prefill.text, ctx);
        }
      }, function () {
        prefillConfirmPending = false;
      });
      return true;
    }

    if (data.action === 'export-artifact') {
      var artifact = validateExportArtifactPayload(payload);
      if (!artifact) return false;
      if (artifact.mode === 'copy') {
        if (copyConfirmPending) return false;
        copyConfirmPending = true;
        confirmExportCopy(artifact, ctx).then(function (confirmed) {
          copyConfirmPending = false;
          if (!confirmed) return;
          if (!isFrameActiveVisible(frame) || frameContexts.get(frame) !== ctx) return;
          if (typeof actionHandlers.exportArtifact === 'function') {
            actionHandlers.exportArtifact(artifact, ctx);
          } else {
            defaultExportArtifact(artifact);
          }
        }, function () {
          copyConfirmPending = false;
        });
        return true;
      }
      if (typeof actionHandlers.exportArtifact === 'function') {
        actionHandlers.exportArtifact(artifact, ctx);
        return true;
      }
      defaultExportArtifact(artifact);
      return true;
    }

    return false;
  }

  function ensureMessageListener() {
    if (messageListenerBound || typeof global.addEventListener !== 'function') return;
    messageListenerBound = true;
    global.addEventListener('message', handleActionMessage);
  }

  function registerContext(frame, ctx) {
    if (!frame || !frameContexts) return null;
    ensureMessageListener();
    var prev = frameContexts.get(frame) || null;
    var normalized = normalizeContext(ctx, prev);
    if (!normalized) return null;
    frameContexts.set(frame, normalized);
    trackFrame(frame);
    if (frame.getAttribute && frame.getAttribute('data-panel-presentation') === '1') {
      send(frame);
    }
    return normalized;
  }

  function unregisterContext(frame) {
    if (!frame || !frameContexts) return;
    frameContexts.delete(frame);
    untrackFrame(frame);
  }

  function getContext(frame) {
    if (!frame || !frameContexts) return null;
    return frameContexts.get(frame) || null;
  }

  function setActionHandlers(handlers) {
    if (!handlers || typeof handlers !== 'object') return;
    ensureMessageListener();
    ['openSource', 'openSibling', 'prefillTerminal', 'confirmPrefill', 'confirmExportCopy', 'exportArtifact', 'toast'].forEach(function (key) {
      if (typeof handlers[key] === 'function' || handlers[key] === null) {
        actionHandlers[key] = handlers[key];
      }
    });
  }

  ensureMessageListener();

  global.PanelPresentation = {
    CAPABILITIES: CAPABILITIES,
    getTheme: getTheme,
    prepare: prepare,
    attach: attach,
    mount: mount,
    sync: sync,
    registerContext: registerContext,
    unregisterContext: unregisterContext,
    getContext: getContext,
    setActionHandlers: setActionHandlers,
    snapshot: function (frame) {
      if (!frame) return '';
      return frame.__panelPresentationSource !== undefined
        ? prepare(frame.__panelPresentationSource, null, { snapshot: true })
        : (frame.srcdoc || '');
    },
  };
})(window);
