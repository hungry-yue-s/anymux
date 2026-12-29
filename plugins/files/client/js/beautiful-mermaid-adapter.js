// Offline theme-native Mermaid renderer backed by vendored beautiful-mermaid@1.1.3.
// Renders supported diagram types synchronously with CSS custom properties mapped
// to Anymux's live theme variables, and returns null for unsupported diagram types
// so FilePreview falls back cleanly to standard Mermaid.
(function (global) {
  'use strict';

  var BUNDLE_URL = '/vendor/markdown/beautiful-mermaid.bundle.js';
  var SYSTEM_SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif';
  var SYSTEM_MONO = '"SF Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  var DEFAULT_COLORS = {
    bg: '#1a1b26',
    fg: '#c0caf5',
    surface: '#24283b',
    border: '#3b4261',
    muted: '#a9b1d6',
    line: '#a9b1d6',
    accent: '#7aa2f7',
  };

  var loadPromise = null;

  function normalizeHex(raw, fallback) {
    if (typeof raw !== 'string') return fallback;
    var value = raw.trim();
    if (/^#[\da-f]{6}$/i.test(value)) return value;
    var shortHex = /^#([\da-f])([\da-f])([\da-f])$/i.exec(value);
    if (shortHex) {
      return '#' + shortHex[1] + shortHex[1] + shortHex[2] + shortHex[2] + shortHex[3] + shortHex[3];
    }
    var rgb = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})(?:\s*[,/]\s*[\d.]+)?\s*\)$/i.exec(value);
    if (rgb) {
      var parts = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
      if (parts.every(function (n) { return n >= 0 && n <= 255; })) {
        return '#' + parts.map(function (n) { return n.toString(16).padStart(2, '0'); }).join('');
      }
    }
    return fallback;
  }

  function readFallbackColors(doc) {
    var targetDoc = doc || global.document;
    var win = (targetDoc && targetDoc.defaultView) || global;
    var styles = (targetDoc && targetDoc.documentElement && typeof win.getComputedStyle === 'function')
      ? win.getComputedStyle(targetDoc.documentElement)
      : null;
    function readVar(name, fallback) {
      if (!styles) return fallback;
      return normalizeHex(styles.getPropertyValue(name), fallback);
    }
    var muted = readVar('--text-secondary', DEFAULT_COLORS.muted);
    return {
      bg: readVar('--bg-primary', DEFAULT_COLORS.bg),
      fg: readVar('--text-primary', DEFAULT_COLORS.fg),
      surface: readVar('--bg-card', DEFAULT_COLORS.surface),
      border: readVar('--border', DEFAULT_COLORS.border),
      muted: muted,
      line: muted,
      accent: readVar('--accent-blue', DEFAULT_COLORS.accent),
    };
  }

  function buildThemeOptions(doc) {
    var c = readFallbackColors(doc);
    return {
      bg: 'var(--bg-primary, ' + c.bg + ')',
      fg: 'var(--text-primary, ' + c.fg + ')',
      surface: 'var(--bg-card, ' + c.surface + ')',
      border: 'var(--border, ' + c.border + ')',
      muted: 'var(--text-secondary, ' + c.muted + ')',
      line: 'var(--text-secondary, ' + c.line + ')',
      accent: 'var(--accent-blue, ' + c.accent + ')',
      font: 'system-ui',
      transparent: true,
    };
  }

  function stripLeadingComments(code) {
    if (typeof code !== 'string') return { lines: [], hasDirective: false };
    var rawLines = code.replace(/\r\n?/g, '\n').split('\n');
    var start = 0;
    var hasDirective = false;
    while (start < rawLines.length) {
      var trimmed = rawLines[start].trim();
      if (!trimmed) {
        start++;
        continue;
      }
      if (/^%%\{/.test(trimmed)) {
        hasDirective = true;
        break;
      }
      if (/^%%/.test(trimmed)) {
        start++;
        continue;
      }
      break;
    }
    return {
      lines: rawLines.slice(start),
      hasDirective: hasDirective,
    };
  }

  function detectType(code) {
    var parsed = stripLeadingComments(code);
    if (parsed.hasDirective || parsed.lines.length === 0) return null;
    var firstLine = parsed.lines[0].trim();
    if (/^(?:flowchart|graph)(?:\s+(?:TD|TB|LR|BT|RL))?\s*(?:;.*)?$/i.test(firstLine)) return 'flowchart';
    if (/^stateDiagram(?:-v2)?\s*$/i.test(firstLine)) return 'state';
    if (/^sequenceDiagram\s*$/i.test(firstLine)) return 'sequence';
    if (/^classDiagram(?:-v2)?\s*$/i.test(firstLine)) return 'class';
    if (/^erDiagram\s*$/i.test(firstLine)) return 'er';
    if (/^xychart(?:-beta)?(?:\s+(?:horizontal|vertical))?\s*$/i.test(firstLine)) return 'xychart';
    return null;
  }

  function isSupported(code) {
    var type = detectType(code);
    return type !== null && normalizeSource(code, type) !== null;
  }

  function isEntitySemicolon(line, idx) {
    var back = line.slice(Math.max(0, idx - 12), idx + 1);
    return /(?:&(?:#x[\da-f]+|#\d+|[a-z][\w]*)|#(?:\d+|[a-z][\w]*));$/i.test(back);
  }

  var UNSUPPORTED_ARROW_RES = [
    /^~~~+/,
    /^(?:o--o|x--x|o-.-o|x-.-x|o-->|x-->)(?=$|[\s(\[{A-Za-z0-9_])/,
    /^(?:<--o|<--x|--o|--x)(?=$|[\s(\[{])/,
    /^={3,}>/,
    /^={4,}/,
    /^-{4,}>?/,
    /^<-{3,}>/,
    /^<={3,}>/,
    /^-\.{2,}->/,
  ];
  var SUPPORTED_ARROW_RE = /^(?:<-->|<==>|<-.->|-.->|-\.-|--->|-->|---|==>|===)/;
  var INLINE_LABEL_OPEN_RE = /^(--|-\.|==)/;
  // Require whitespace after multi-token directives and exact lowercase "end" so valid node IDs like "End-->B" are never misclassified as directives.
  var FLOWCHART_DIRECTIVE_RE = /^(?:flowchart|graph|subgraph|direction|style|classDef|linkStyle|class|click)\s+/i;
  var FLOWCHART_HEADER_ONLY_RE = /^(?:flowchart|graph)\s*$/i;
  var FLOWCHART_END_RE = /^end(?:\s*;)?$/;

  function normalizeFlowchartArrowSpacing(line) {
    var trimmed = line.trim();
    if (!trimmed || /^%%/.test(trimmed) || FLOWCHART_DIRECTIVE_RE.test(trimmed)
      || FLOWCHART_HEADER_ONLY_RE.test(trimmed) || FLOWCHART_END_RE.test(trimmed)) {
      return line;
    }
    var out = '';
    var inDouble = false;
    var inBacktick = false;
    var bracketDepth = 0;
    var parenDepth = 0;
    var braceDepth = 0;
    var j = 0;
    while (j < trimmed.length) {
      var ch = trimmed.charAt(j);
      var prev = j > 0 ? trimmed.charAt(j - 1) : '';
      if (inDouble) {
        out += ch;
        if (ch === '"' && prev !== '\\') inDouble = false;
        j++;
        continue;
      }
      if (inBacktick) {
        out += ch;
        if (ch === '`') inBacktick = false;
        j++;
        continue;
      }
      if (ch === '"') { inDouble = true; out += ch; j++; continue; }
      if (ch === '`') { inBacktick = true; out += ch; j++; continue; }
      // Reject Mermaid v11 @{ shape: ..., label: ... } syntax cleanly so standard Mermaid renders it.
      if (bracketDepth === 0 && parenDepth === 0 && braceDepth === 0 && ch === '@' && trimmed.charAt(j + 1) === '{') {
        return null;
      }
      if (ch === '[') { bracketDepth++; out += ch; j++; continue; }
      if (ch === ']') { if (bracketDepth > 0) bracketDepth--; out += ch; j++; continue; }
      if (ch === '(') { parenDepth++; out += ch; j++; continue; }
      if (ch === ')') { if (parenDepth > 0) parenDepth--; out += ch; j++; continue; }
      if (ch === '{') { braceDepth++; out += ch; j++; continue; }
      if (ch === '}') { if (braceDepth > 0) braceDepth--; out += ch; j++; continue; }
      if (bracketDepth > 0 || parenDepth > 0 || braceDepth > 0) {
        out += ch;
        j++;
        continue;
      }
      // Preserve standalone pipe labels verbatim.
      if (ch === '|') {
        var closePipe = trimmed.indexOf('|', j + 1);
        if (closePipe > j) {
          out += trimmed.slice(j, closePipe + 1);
          j = closePipe + 1;
          continue;
        }
      }

      var rest = trimmed.slice(j);
      // Guard o/x prefix operators so identifiers like "foo-->bar" don't false-match "o-->".
      var prevIsIdChar = j > 0 && /[A-Za-z0-9_]/.test(prev);
      for (var u = 0; u < UNSUPPORTED_ARROW_RES.length; u++) {
        var um = UNSUPPORTED_ARROW_RES[u].exec(rest);
        if (um) {
          if ((um[0].charAt(0) === 'o' || um[0].charAt(0) === 'x') && prevIsIdChar) continue;
          return null;
        }
      }

      var am = SUPPORTED_ARROW_RE.exec(rest);
      if (am) {
        var token = am[0];
        if (out.length > 0 && !/\s$/.test(out)) out += ' ';
        out += token;
        j += token.length;
        // Keep |label| attached directly to arrow (e.g. -->|yes|) and space after closing |.
        if (trimmed.charAt(j) === '|') {
          var endPipe = trimmed.indexOf('|', j + 1);
          if (endPipe > j) {
            out += trimmed.slice(j, endPipe + 1);
            j = endPipe + 1;
          }
        }
        if (j < trimmed.length && !/^\s/.test(trimmed.slice(j))) out += ' ';
        continue;
      }

      // Spaced or unspaced inline-labeled arrows: A--yes-->B, A -- 中文标签 --> B, A-.maybe.->B, A==fast==>B
      var im = INLINE_LABEL_OPEN_RE.exec(rest);
      if (im) {
        var openTok = im[1];
        var closeRe = openTok === '--'
          ? /^(\s*[^|>-][^|]*?)(--->|-->|---)/
          : openTok === '-.'
            ? /^(\s*[^|>-][^|]*?)(\.->)/
            : /^(\s*[^|>=][^|]*?)(==>)/;
        var bodyRest = rest.slice(openTok.length);
        var cm = closeRe.exec(bodyRest);
        if (cm && cm[1].trim()) {
          var labelText = cm[1].trim();
          var closeTok = cm[2];
          if (out.length > 0 && !/\s$/.test(out)) out += ' ';
          out += openTok + ' ' + labelText + ' ' + closeTok;
          j += openTok.length + cm[0].length;
          if (j < trimmed.length && !/^\s/.test(trimmed.slice(j))) out += ' ';
          continue;
        }
      }

      // beautiful-mermaid@1.1.3 only parses ASCII bare node IDs; fall back to standard Mermaid for non-ASCII bare IDs
      // (labels inside brackets/quotes/pipes/inline-arrow-labels/subgraphs remain fully supported).
      if (ch.charCodeAt(0) > 0x7f) return null;

      out += ch;
      j++;
    }
    return out;
  }

  function normalizeFlowchartLines(lines) {
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var rawLine = lines[i];
      var trimmed = rawLine.trim();
      if (!trimmed || /^%%/.test(trimmed)) {
        out.push(rawLine);
        continue;
      }
      if (/^(?:style|classDef|linkStyle|class)\b/i.test(trimmed)) {
        var strippedStyle = trimmed.replace(/;+\s*$/, '');
        if (strippedStyle.indexOf(';') !== -1) return null;
        out.push(strippedStyle);
        continue;
      }
      var inDouble = false;
      var inBacktick = false;
      var inPipe = false;
      var bracketDepth = 0;
      var parenDepth = 0;
      var braceDepth = 0;
      var start = 0;
      var parts = [];
      for (var j = 0; j < rawLine.length; j++) {
        var ch = rawLine.charAt(j);
        var prev = j > 0 ? rawLine.charAt(j - 1) : '';
        if (inDouble) {
          if (ch === '"' && prev !== '\\') inDouble = false;
          continue;
        }
        if (inBacktick) {
          if (ch === '`') inBacktick = false;
          continue;
        }
        if (ch === '"') { inDouble = true; continue; }
        if (ch === '`') { inBacktick = true; continue; }
        if (ch === '|' && bracketDepth === 0 && parenDepth === 0 && braceDepth === 0) {
          inPipe = !inPipe;
          continue;
        }
        if (inPipe) continue;
        if (ch === '[') { bracketDepth++; continue; }
        if (ch === ']') { if (bracketDepth > 0) bracketDepth--; continue; }
        if (ch === '(') { parenDepth++; continue; }
        if (ch === ')') { if (parenDepth > 0) parenDepth--; continue; }
        if (ch === '{') { braceDepth++; continue; }
        if (ch === '}') { if (braceDepth > 0) braceDepth--; continue; }
        if (ch === ';' && bracketDepth === 0 && parenDepth === 0 && braceDepth === 0 && !isEntitySemicolon(rawLine, j)) {
          var seg = rawLine.slice(start, j).trim();
          if (seg) parts.push(seg);
          start = j + 1;
        }
      }
      var tail = rawLine.slice(start).trim();
      if (tail) parts.push(tail);
      for (var p = 0; p < parts.length; p++) {
        var normalized = normalizeFlowchartArrowSpacing(parts[p]);
        if (normalized === null) return null;
        out.push(normalized);
      }
    }
    return out;
  }

  function hasUnsupportedStateSemicolon(lines) {
    for (var i = 1; i < lines.length; i++) {
      var trimmed = lines[i].trim();
      if (!trimmed || /^%%/.test(trimmed)) continue;
      var colonIdx = trimmed.indexOf(':');
      var head = (colonIdx >= 0 ? trimmed.slice(0, colonIdx) : trimmed).replace(/;+\s*$/, '');
      if (head.indexOf(';') !== -1) return true;
    }
    return false;
  }

  function normalizeSource(code, type) {
    var parsed = stripLeadingComments(code);
    if (parsed.lines.length === 0) return null;
    var lines = parsed.lines.slice();
    if (type === 'flowchart') {
      lines = normalizeFlowchartLines(lines);
      if (!lines || lines.length === 0) return null;
      var first = lines[0].trim();
      if (/^(?:flowchart|graph)\s*$/i.test(first)) {
        lines[0] = first + ' TD';
      }
    } else if (type === 'state') {
      if (hasUnsupportedStateSemicolon(lines)) return null;
      lines = lines.map(function (line, idx) {
        if (idx === 0) return line.trim();
        var t = line.trim();
        if (!t || /^%%/.test(t) || t.indexOf(':') !== -1) return line;
        return t.replace(/;+\s*$/, '');
      });
    } else if (type === 'class' && /^classDiagram-v2\s*$/i.test(lines[0].trim())) {
      lines[0] = 'classDiagram';
    }
    return lines.join('\n');
  }

  function isNonEmptySvg(svg) {
    if (typeof svg !== 'string' || svg.indexOf('<svg') < 0) return false;
    var openTag = /<svg\b[^>]*>/i.exec(svg);
    if (!openTag) return false;
    var header = openTag[0];
    var vbMatch = /\bviewBox\s*=\s*["']\s*([^"']+)\s*["']/i.exec(header);
    if (vbMatch) {
      var parts = vbMatch[1].trim().split(/[ ,]+/).map(Number);
      if (parts.length !== 4 || !Number.isFinite(parts[2]) || !Number.isFinite(parts[3]) || parts[2] <= 0 || parts[3] <= 0) {
        return false;
      }
    }
    var wMatch = /\bwidth\s*=\s*["']\s*([\d.]+)/i.exec(header);
    var hMatch = /\bheight\s*=\s*["']\s*([\d.]+)/i.exec(header);
    if ((wMatch && !(parseFloat(wMatch[1]) > 0)) || (hMatch && !(parseFloat(hMatch[1]) > 0))) {
      return false;
    }
    var stripped = svg
      .replace(/<defs\b[\s\S]*?<\/defs>/gi, '')
      .replace(/<style\b[\s\S]*?<\/style>/gi, '');
    return /<(?:rect|circle|ellipse|polygon|polyline|path|line|text)\b/i.test(stripped);
  }

  function sanitizeSvg(svg) {
    if (typeof svg !== 'string') return null;
    // Remove external Google Fonts @import rules to guarantee zero network requests offline.
    var clean = svg
      .replace(/@import\s+url\([^)]*fonts\.googleapis\.com[^)]*\);\s*/gi, '')
      .replace(/'system-ui',\s*system-ui,\s*sans-serif/g, SYSTEM_SANS)
      .replace(/'Inter',\s*system-ui,\s*sans-serif/g, SYSTEM_SANS)
      .replace(/'JetBrains Mono',\s*['"]?SF Mono['"]?,\s*monospace/gi, SYSTEM_MONO);
    return isNonEmptySvg(clean) ? clean : null;
  }

  function isBundleLoaded() {
    return !!(global.BeautifulMermaid && typeof global.BeautifulMermaid.renderMermaidSVG === 'function');
  }

  function ensureLoaded(loadScriptFn) {
    if (isBundleLoaded()) return Promise.resolve(true);
    if (loadPromise) return loadPromise;

    var loader = typeof loadScriptFn === 'function'
      ? function () { return Promise.resolve(loadScriptFn(BUNDLE_URL)); }
      : function () {
          return new Promise(function (resolve, reject) {
            var doc = global.document;
            if (!doc || !doc.head) { reject(new Error('No document')); return; }
            var script = doc.createElement('script');
            script.src = BUNDLE_URL;
            script.async = true;
            script.onload = function () { resolve(); };
            script.onerror = function () { reject(new Error('Failed to load ' + BUNDLE_URL)); };
            doc.head.appendChild(script);
          });
        };

    loadPromise = loader()
      .then(function () {
        if (isBundleLoaded()) return true;
        loadPromise = null;
        return false;
      })
      .catch(function () {
        loadPromise = null;
        return false;
      });
    return loadPromise;
  }

  function render(code, options) {
    var type = detectType(code);
    if (!type || !isBundleLoaded()) return null;
    var source = normalizeSource(code, type);
    if (!source) return null;
    var doc = (options && options.document) || global.document;
    var themeOpts = buildThemeOptions(doc);
    var merged = Object.assign({}, themeOpts, options || {});
    delete merged.document;
    try {
      var rawSvg = global.BeautifulMermaid.renderMermaidSVG(source, merged);
      return sanitizeSvg(rawSvg);
    } catch (_) {
      return null;
    }
  }

  function syncThemeVars(root) {
    var scope = root || global.document;
    if (!scope || typeof scope.querySelectorAll !== 'function') return 0;
    var doc = scope.nodeType === 9 ? scope : (scope.ownerDocument || global.document);
    var opts = buildThemeOptions(doc);
    var containers = Array.prototype.slice.call(scope.querySelectorAll('[data-fp-beautiful-mermaid="1"]'));
    if (scope.matches && scope.matches('[data-fp-beautiful-mermaid="1"]')) containers.unshift(scope);
    var updated = 0;
    containers.forEach(function (container) {
      var svg = container.querySelector('svg');
      if (!svg) return;
      svg.style.setProperty('--bg', opts.bg);
      svg.style.setProperty('--fg', opts.fg);
      svg.style.setProperty('--surface', opts.surface);
      svg.style.setProperty('--border', opts.border);
      svg.style.setProperty('--muted', opts.muted);
      svg.style.setProperty('--line', opts.line);
      svg.style.setProperty('--accent', opts.accent);
      updated++;
    });
    return updated;
  }

  global.AnymuxBeautifulMermaid = {
    BUNDLE_URL: BUNDLE_URL,
    detectType: detectType,
    isSupported: isSupported,
    isLoaded: isBundleLoaded,
    ensureLoaded: ensureLoaded,
    buildThemeOptions: buildThemeOptions,
    render: render,
    syncThemeVars: syncThemeVars,
    _resetLoadState: function () { loadPromise = null; },
  };
})(window);
