/* global Api, Blocks, BlockHost, Router, FilePreview, PanelSlots */

// The Git block (hosted by BlockHost, plugins/ui), the git status chip in the
// top bar, and the Git command (Alt+Shift+G, the palette). Root CLAUDE.md,
// 文件预览分窗契约, has the rules they keep. Loaded only with the git plugin.

(function () {
  'use strict';
  if (typeof window === 'undefined' || !window.Blocks || !window.BlockHost || !window.PanelSlots) return;

  var ui = Blocks.ui;
  var el = ui.el, button = ui.button, iconButton = ui.iconButton, icon = Blocks.icon;
  var toast = ui.toast, errorText = ui.errorText;

  var GIT_DRAFTS_KEY = 'anymux_git_drafts_v1';
  var MAX_GIT_DRAFTS = 64;

  function makeGitDraftKey(scope, repoRoot) {
    if (!scope || !repoRoot) return '';
    return JSON.stringify([
      String(scope.serverId || 'local'),
      String(scope.instanceId || ''),
      String(scope.windowId || ''),
      String(repoRoot),
    ]);
  }

  function readGitDraftMap() {
    try {
      var raw = window.localStorage && window.localStorage.getItem(GIT_DRAFTS_KEY);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writeGitDraftMap(map) {
    try {
      if (!window.localStorage) return;
      var entries = Object.entries(map || {});
      if (entries.length > MAX_GIT_DRAFTS) {
        entries.sort(function (a, b) {
          return Number((b[1] && b[1].updatedAt) || 0) - Number((a[1] && a[1].updatedAt) || 0);
        });
        var trimmed = {};
        entries.slice(0, MAX_GIT_DRAFTS).forEach(function (pair) { trimmed[pair[0]] = pair[1]; });
        map = trimmed;
      }
      if (Object.keys(map).length === 0) window.localStorage.removeItem(GIT_DRAFTS_KEY);
      else window.localStorage.setItem(GIT_DRAFTS_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  function loadGitDraft(scope, repoRoot) {
    var key = makeGitDraftKey(scope, repoRoot);
    if (!key) return null;
    var map = readGitDraftMap();
    var item = map[key];
    return item && typeof item === 'object' ? item : null;
  }

  function saveGitDraft(scope, repoRoot, text, amend) {
    var key = makeGitDraftKey(scope, repoRoot);
    if (!key) return;
    var map = readGitDraftMap();
    if (!text && !amend) {
      if (!(key in map)) return;
      delete map[key];
      writeGitDraftMap(map);
      return;
    }
    map[key] = { text: String(text || ''), amend: !!amend, updatedAt: Date.now() };
    writeGitDraftMap(map);
  }

  function deleteGitDraft(scope, repoRoot) {
    var key = makeGitDraftKey(scope, repoRoot);
    if (!key) return;
    var map = readGitDraftMap();
    if (!(key in map)) return;
    delete map[key];
    writeGitDraftMap(map);
  }

  function relativeBranchName(name) { return String(name || '').replace(/^origin\//, ''); }

  function splitPath(path) {
    var at = path.lastIndexOf('/');
    return at === -1 ? { dir: '', name: path } : { dir: path.slice(0, at + 1), name: path.slice(at + 1) };
  }

  function setHighlightedText(node, query) {
    if (!node) return;
    var text = node.dataset.rawText != null ? node.dataset.rawText : (node.textContent || '');
    node.dataset.rawText = text;
    var q = String(query || '').trim();
    if (!q) {
      if (node.firstChild && node.childNodes.length === 1 && node.firstChild.nodeType === 3) return;
      node.textContent = text;
      return;
    }
    var lowerText = text.toLowerCase();
    var lowerQ = q.toLowerCase();
    var idx = lowerText.indexOf(lowerQ);
    if (idx === -1) {
      node.textContent = text;
      return;
    }
    var frag = document.createDocumentFragment();
    var pos = 0;
    while (idx !== -1) {
      if (idx > pos) frag.appendChild(document.createTextNode(text.slice(pos, idx)));
      var mark = document.createElement('mark');
      mark.className = 'git-search-mark';
      mark.textContent = text.slice(idx, idx + lowerQ.length);
      frag.appendChild(mark);
      pos = idx + lowerQ.length;
      idx = lowerText.indexOf(lowerQ, pos);
    }
    if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
    node.replaceChildren(frag);
  }

  function queryString(params) {
    return Object.keys(params).filter(function (k) { return params[k] != null && params[k] !== ''; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
  }

  /** A diff that names files but has nothing to show for them: binary files. */
  function isBinaryDiff(text) {
    var files = ui.parseUnifiedDiff(text);
    return files.length > 0 && files.every(function (f) { return f.binary && !f.hunks.length; });
  }

  /** One file's part of a multi-file diff. */
  function fileDiff(text, path) {
    return String(text || '').split(/\n(?=diff --git )/).find(function (part) {
      var parsed = ui.parseUnifiedDiff(part)[0];
      return parsed && parsed.name === path;
    }) || '';
  }

  function disposePreviews(node) {
    node.querySelectorAll('.git-preview, .fp-embedded').forEach(function (box) {
      box.__gitVersion = null;
      if (window.FilePreview && FilePreview.disposeRendered) FilePreview.disposeRendered(box);
    });
  }

  var COMMIT_MD_MAX_CHARS = 65536;
  var COMMIT_MD_MAX_LINES = 1000;
  var COMMIT_MD_MAX_LINE_LEN = 4000;
  var COMMIT_TRAILER_KEYS = new Set([
    'co-authored-by', 'signed-off-by', 'reviewed-by', 'acked-by', 'tested-by',
    'reported-by', 'suggested-by', 'helped-by', 'mentored-by', 'merged-by',
    'approved-by', 'change-id', 'fixes', 'closes', 'resolves', 'refs',
    'related', 'cherry-picked-from', 'revert', 'bug', 'issue', 'pr',
    'pull-request', 'see-also', 'link',
  ]);
  var _commitMdLoader = null;
  var _commitMdInstance = null;

  function commitMarkdownFits(text) {
    var s = String(text || '');
    if (!s || s.length > COMMIT_MD_MAX_CHARS) return false;
    var lines = s.split(/\r?\n/);
    if (lines.length > COMMIT_MD_MAX_LINES) return false;
    for (var i = 0; i < lines.length; i += 1) {
      if (lines[i].length > COMMIT_MD_MAX_LINE_LEN) return false;
    }
    return true;
  }

  function renderCommitSubject(headingEl, subject) {
    var text = String(subject || '');
    headingEl.replaceChildren();
    var re = /`([^`\n]+)`/g;
    var last = 0;
    var match;
    while ((match = re.exec(text))) {
      if (match.index > last) {
        headingEl.appendChild(document.createTextNode(text.slice(last, match.index)));
      }
      var codeEl = document.createElement('code');
      codeEl.className = 'git-commit-subject-code';
      codeEl.textContent = match[1];
      headingEl.appendChild(codeEl);
      last = match.index + match[0].length;
    }
    if (last === 0) {
      headingEl.textContent = text;
    } else if (last < text.length) {
      headingEl.appendChild(document.createTextNode(text.slice(last)));
    }
  }

  function commitPreviewText(text) {
    var lines = String(text || '').split(/\r?\n/);
    var out = [];
    for (var i = 0; i < lines.length && out.length < 4; i += 1) {
      var line = lines[i];
      if (/^\s*(?:```|~~~)/.test(line)) continue;
      line = line.trim();
      if (!line) continue;
      line = line
        .replace(/^#{1,6}\s+/, '')
        .replace(/^(?:>\s?)+/, '')
        .replace(/^[-*+]\s+\[[xX]\]\s+/, '☑ ')
        .replace(/^[-*+]\s+\[\s\]\s+/, '☐ ')
        .replace(/^[-*+]\s+/, '• ')
        .replace(/!\[([^\]]*)\]\([^)]+\)/g, function (_m, alt) { return alt ? ('[' + alt + ']') : '[图片]'; })
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/\*\*([^*\n]+)\*\*/g, '$1')
        .replace(/~~([^~\n]+)~~/g, '$1')
        .replace(/`([^`\n]+)`/g, '$1')
        .trim();
      if (line) out.push(line);
    }
    return out.join('\n');
  }

  function isShortCommitMessage(text) {
    var s = String(text || '').trim();
    if (!s || s.length > 320) return false;
    var lines = s.split(/\r?\n/);
    if (lines.length > 4) return false;
    if (/(?:^|\n)\s*(?:```|~~~|\|.*\|)/.test(s)) return false;
    return true;
  }

  function isCommitTrailerKey(key) {
    var lower = String(key || '').toLowerCase();
    return COMMIT_TRAILER_KEYS.has(lower) || /-(?:by|id)$/i.test(lower);
  }

  function splitCommitBodyAndTrailers(text) {
    var s = String(text || '').replace(/\r\n/g, '\n').trim();
    if (!s) return { body: '', trailers: [] };
    var lines = s.split('\n');
    var end = lines.length;
    while (end > 0 && !lines[end - 1].trim()) end -= 1;
    var start = end;
    while (start > 0 && lines[start - 1].trim()) start -= 1;
    var block = lines.slice(start, end);
    if (!block.length) return { body: s, trailers: [] };
    var parsed = [];
    for (var i = 0; i < block.length; i += 1) {
      var m = /^([A-Za-z][A-Za-z0-9-]{1,40}):[ \t]+(.+)$/.exec(block[i]);
      if (!m || !isCommitTrailerKey(m[1])) {
        return { body: s, trailers: [] };
      }
      parsed.push({ key: m[1], value: m[2].trim() });
    }
    return { body: lines.slice(0, start).join('\n').trim(), trailers: parsed };
  }

  function ensureCommitMarkdownReady() {
    if (typeof window.markdownit === 'function') return Promise.resolve(true);
    if (_commitMdLoader) return _commitMdLoader;
    var mdVendor = window.AnymuxMarkdown && window.AnymuxMarkdown.VENDOR;
    var loadMd = (mdVendor && mdVendor.markdownIt)
      ? ui.loadScript(mdVendor.markdownIt).catch(function () { return ui.loadScript(ui.CDN.markdownIt); })
      : ui.loadScript(ui.CDN.markdownIt);
    var loadHljs = typeof window.hljs !== 'undefined'
      ? Promise.resolve()
      : (mdVendor && mdVendor.hljs
        ? ui.loadScript(mdVendor.hljs).catch(function () { return ui.loadScript(ui.CDN.hljs); })
        : ui.loadScript(ui.CDN.hljs)
      ).catch(function () {});
    _commitMdLoader = Promise.all([loadMd, loadHljs]).then(function () {
      return typeof window.markdownit === 'function';
    }, function () {
      _commitMdLoader = null;
      return false;
    });
    return _commitMdLoader;
  }

  function getCommitMd() {
    if (_commitMdInstance) return _commitMdInstance;
    if (typeof window.markdownit !== 'function') return null;
    var md = window.markdownit({
      html: false,
      linkify: true,
      breaks: true,
      typographer: false,
      highlight: function (str, lang) {
        if (window.hljs && lang && window.hljs.getLanguage(lang) && str.length <= 16384) {
          try {
            return window.hljs.highlight(str, { language: lang, ignoreIllegals: true }).value;
          } catch (_) { /* fallback */ }
        }
        return '';
      },
    });
    if (window.AnymuxMarkdown && typeof window.AnymuxMarkdown.installMarkdownExtensions === 'function') {
      window.AnymuxMarkdown.installMarkdownExtensions(md);
    }
    _commitMdInstance = md;
    return md;
  }

  function appendTrailerValue(parent, value) {
    var text = String(value || '');
    var tokenRe = /(https?:\/\/[^\s<>()]+|<[^<>\s@]+@[^<>\s@]+>)/g;
    var last = 0;
    var match;
    while ((match = tokenRe.exec(text))) {
      if (match.index > last) {
        parent.appendChild(document.createTextNode(text.slice(last, match.index)));
      }
      var token = match[0];
      if (token.charAt(0) === '<') {
        var email = token.slice(1, -1);
        parent.appendChild(document.createTextNode('<'));
        var mailLink = document.createElement('a');
        mailLink.href = 'mailto:' + email;
        mailLink.textContent = email;
        mailLink.addEventListener('click', function (ev) { ev.stopPropagation(); });
        parent.appendChild(mailLink);
        parent.appendChild(document.createTextNode('>'));
      } else {
        var cleanUrl = token;
        var trailing = '';
        var trailMatch = /[.,;:!?]+$/.exec(cleanUrl);
        if (trailMatch) {
          trailing = trailMatch[0];
          cleanUrl = cleanUrl.slice(0, -trailing.length);
        }
        var urlLink = document.createElement('a');
        urlLink.href = cleanUrl;
        urlLink.textContent = cleanUrl;
        urlLink.target = '_blank';
        urlLink.rel = 'noopener noreferrer';
        urlLink.addEventListener('click', function (ev) { ev.stopPropagation(); });
        parent.appendChild(urlLink);
        if (trailing) parent.appendChild(document.createTextNode(trailing));
      }
      last = match.index + token.length;
    }
    if (last === 0) {
      parent.textContent = text;
    } else if (last < text.length) {
      parent.appendChild(document.createTextNode(text.slice(last)));
    }
  }

  function renderCommitTrailers(trailers) {
    var box = el('div', 'git-commit-trailers');
    trailers.forEach(function (t) {
      var row = el('div', 'git-commit-trailer');
      row.appendChild(el('span', 'git-commit-trailer-key', t.key + ':'));
      var val = el('span', 'git-commit-trailer-val');
      appendTrailerValue(val, t.value);
      row.appendChild(val);
      box.appendChild(row);
    });
    return box;
  }

  function upgradeCommitCallouts(container) {
    container.querySelectorAll('blockquote').forEach(function (bq) {
      if (bq.classList.contains('fp-callout')) return;
      var first = bq.firstElementChild;
      if (!first || first.tagName !== 'P') return;
      var m = /^\s*\[!([\w-]+)\]([+-]?)\s*([^\n]*)/.exec(first.textContent);
      if (!m) return;
      var type = m[1].toLowerCase();
      var defTitle = type.charAt(0).toUpperCase() + type.slice(1);
      bq.classList.add('fp-callout', 'fp-callout-' + type);
      if (m[2]) bq.setAttribute('data-fp-callout-fold', m[2]);
      var html = first.innerHTML;
      var br = html.search(/<br\s*\/?>|\n/i);
      var titleHtml = (br >= 0 ? html.slice(0, br) : html).replace(/^\s*\[![\w-]+\][+-]?[ \t]*/, '').trim();
      var restHtml = br >= 0 ? html.slice(br).replace(/^(?:<br\s*\/?>|\n)+/i, '') : '';
      var titleEl = document.createElement('div');
      titleEl.className = 'fp-callout-title';
      var iconSpan = document.createElement('span');
      iconSpan.className = 'fp-callout-icon';
      iconSpan.innerHTML = icon('conflict');
      var titleText = document.createElement('span');
      titleText.className = 'fp-callout-titletext';
      if (titleHtml) titleText.innerHTML = titleHtml;
      else titleText.textContent = defTitle;
      titleEl.append(iconSpan, titleText);
      if (restHtml.trim()) first.innerHTML = restHtml;
      else first.remove();
      bq.insertBefore(titleEl, bq.firstChild);
    });
  }

  function renderCommitMarkdownInto(container, bodyText, trailers) {
    if (bodyText) {
      var md = getCommitMd();
      if (!md) return false;
      var env = {};
      var src = String(bodyText);
      var reconciler = window.AnymuxMarkdownReconciler;
      if (reconciler && typeof reconciler.preprocessCjkBold === 'function') {
        src = reconciler.preprocessCjkBold(src);
        env.anymuxCjkPreprocessed = true;
      }
      container.innerHTML = md.render(src, env);

      container.querySelectorAll('li').forEach(function (item) {
        var walker = document.createTreeWalker(item, 4);
        var textNode = null;
        var match = null;
        while ((textNode = walker.nextNode())) {
          if (textNode.parentElement && textNode.parentElement.closest('li') !== item) continue;
          match = /^\[([ xX])\][ \t]+/.exec(textNode.nodeValue);
          if (match) break;
          if (textNode.nodeValue && textNode.nodeValue.trim()) break;
        }
        if (!match || !textNode || !textNode.parentNode) return;
        var checked = match[1].toLowerCase() === 'x';
        var checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'fp-task-checkbox';
        checkbox.checked = checked;
        checkbox.disabled = true;
        checkbox.setAttribute('aria-label', '只读任务项');
        textNode.parentNode.insertBefore(checkbox, textNode);
        textNode.nodeValue = textNode.nodeValue.slice(match[0].length);
        item.classList.add('fp-task-item');
        if (checked) item.classList.add('is-done');
      });

      upgradeCommitCallouts(container);

      container.querySelectorAll('a[href]').forEach(function (link) {
        var href = String(link.getAttribute('href') || '').trim();
        if (!href) {
          link.removeAttribute('href');
          return;
        }
        if (href.charAt(0) === '#') return;
        if (/^https?:/i.test(href)) {
          link.setAttribute('target', '_blank');
          link.setAttribute('rel', 'noopener noreferrer');
          link.addEventListener('click', function (ev) { ev.stopPropagation(); });
          return;
        }
        if (/^mailto:/i.test(href)) {
          link.addEventListener('click', function (ev) { ev.stopPropagation(); });
          return;
        }
        link.removeAttribute('href');
      });

      container.querySelectorAll('img').forEach(function (img) {
        var srcAttr = String(img.getAttribute('src') || '').trim();
        if (!/^https?:\/\//i.test(srcAttr)) {
          var alt = (img.getAttribute('alt') || '').trim();
          var fallback = document.createElement('span');
          fallback.className = 'git-commit-img-alt';
          fallback.textContent = alt ? ('[图片: ' + alt + ']') : '[图片]';
          img.replaceWith(fallback);
          return;
        }
        img.setAttribute('loading', 'lazy');
        img.referrerPolicy = 'no-referrer';
      });

      if (window.AnymuxMarkdown && typeof window.AnymuxMarkdown.enhanceFragment === 'function') {
        window.AnymuxMarkdown.enhanceFragment(container, { readOnly: true });
      }
      container.querySelectorAll('.fp-task-checkbox').forEach(function (cb) {
        cb.disabled = true;
      });
    }
    if (Array.isArray(trailers) && trailers.length) {
      container.appendChild(renderCommitTrailers(trailers));
    }
    return true;
  }

  // ===========================================================================
  // Git block
  // ===========================================================================

  var STATUS_LABEL = { M: '已修改', A: '新增', D: '已删除', R: '重命名', C: '复制', U: '冲突', '?': '未跟踪', T: '类型变化' };

  var RESTORED_LOAD_DELAY_MS = 800;
  // A large commit, drawn as lazygit would: only what is near the screen, a little at a time.
  var LAZY_DIFFS_AT_ONCE = 3;
  var LAZY_DIFF_LINES = 400;
  var INLINE_DIFF_LINES = 600;
  var LAZY_DIFF_ASK_LINES = 2000;
  var FILE_LIST_SHOWN = 300;
  var DIFF_LINE_PX = 20;

  // Pending parents keep their lane and color until reached. Empty lanes can be
  // reused, but live lanes never jump sideways when another branch ends.
  function commitGraph(commits, headHash) {
    var lanes = [], colors = 0, width = 1;
    var byHash = new Map(commits.map(function (commit) { return [commit.hash, commit]; }));
    var main = new Set();
    var head = commits.find(function (commit) {
      return Array.isArray(commit.refs) && commit.refs.some(function (ref) { return ref === 'HEAD' || ref.indexOf('HEAD -> ') === 0; });
    });
    if (!head && headHash) {
      head = commits.find(function (commit) { return commit.hash === headHash; });
    }
    var mainHash = head && head.hash;
    while (mainHash && !main.has(mainHash)) {
      main.add(mainHash);
      var ancestor = byHash.get(mainHash);
      mainHash = ancestor && ancestor.parents[0];
    }
    var rows = commits.map(function (commit, index) {
      var column = lanes.findIndex(function (lane) { return lane && lane.to === commit.hash; });
      var incoming = column !== -1;
      if (!incoming) {
        column = lanes.findIndex(function (lane) { return !lane; });
        if (column === -1) column = lanes.length;
      }
      var color = main.has(commit.hash) ? 0 : incoming ? lanes[column].color : 1 + colors++ % 5;
      var edges = [];
      lanes.forEach(function (lane, at) {
        if (lane) edges.push({ from: lane.from, to: lane.to, color: lane.color, x1: at, x2: at, y1: 0, y2: at === column ? 50 : 100,
          boundary: index === commits.length - 1 && at !== column });
      });
      lanes[column] = null;
      commit.parents.forEach(function (parent, parentIndex) {
        var at = lanes.findIndex(function (lane) { return lane && lane.to === parent; });
        if (at === -1) {
          at = parentIndex === 0 ? column : lanes.findIndex(function (lane) { return !lane; });
          if (at === -1) at = lanes.length;
          lanes[at] = { from: [commit.hash], to: parent, color: main.has(parent) ? 0 : parentIndex === 0 ? color : 1 + colors++ % 5 };
        } else lanes[at].from = lanes[at].from.concat(commit.hash);
        edges.push({ from: [commit.hash], to: parent, color: lanes[at].color, x1: column, x2: at, y1: 50, y2: 100,
          boundary: index === commits.length - 1 });
      });
      width = Math.max(width, column + 1, lanes.length);
      var rightmost = edges.reduce(function (at, edge) { return Math.max(at, edge.x1, edge.x2); }, column);
      return { column: column, color: color, merge: commit.parents.length > 1, edges: edges, width: (rightmost + 1) * 14 + 4 };
    });
    return { width: width * 14 + 4, rows: rows };
  }

  function shortenHomePath(path) {
    return String(path || '').replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');
  }

  function ancestorSegments(path, depth) {
    var parts = String(path || '').split('/').filter(Boolean);
    if (parts.length <= 1) return '';
    var dirs = parts.slice(0, -1);
    return dirs.slice(-depth).join('/');
  }

  function gitBaseLabel(st) {
    var parts = String(st.root || '').split('/').filter(Boolean);
    var leaf = parts[parts.length - 1] || 'Git';
    var repoName = st.repoName || leaf;
    if (st.isWorktree) {
      var wtName = st.worktreeName || leaf;
      if (wtName && wtName !== repoName) return repoName + ' · ' + wtName;
      var parent = parts.length >= 2 ? parts[parts.length - 2] : '';
      return repoName + ' · ' + (parent || 'WT');
    }
    return repoName;
  }

  function createLruCache(maxEntries) {
    var limit = Math.max(1, maxEntries || 48);
    var map = new Map();
    return {
      get: function (key) {
        if (!map.has(key)) return undefined;
        var val = map.get(key);
        map.delete(key);
        map.set(key, val);
        return val;
      },
      set: function (key, val) {
        if (map.has(key)) map.delete(key);
        map.set(key, val);
        while (map.size > limit) {
          map.delete(map.keys().next().value);
        }
      },
      clear: function () { map.clear(); },
    };
  }

  function renderRefBadgeElement(entry, inMenu) {
    var cls = 'git-ref';
    if (entry.isHead) cls += ' is-head';
    if (entry.isDetached) cls += ' is-detached';
    if (entry.kind === 'tag') cls += ' is-tag';
    else if (entry.kind === 'remote') cls += ' is-remote';
    if (entry.syncedRemotes && entry.syncedRemotes.length) cls += ' is-synced';
    var badge = el('span', cls);
    if (entry.isHead) {
      var hIcon = el('span', 'git-ref-icon is-head-icon');
      hIcon.setAttribute('aria-hidden', 'true');
      hIcon.innerHTML = icon('headPin');
      badge.appendChild(hIcon);
    } else if (entry.kind === 'remote') {
      var rIcon = el('span', 'git-ref-icon is-remote-icon');
      rIcon.setAttribute('aria-hidden', 'true');
      rIcon.innerHTML = icon('remote');
      badge.appendChild(rIcon);
    }
    badge.appendChild(el('span', 'git-ref-label', entry.name));
    if (!inMenu && entry.syncedRemotes && entry.syncedRemotes.length) {
      var sIcon = el('span', 'git-ref-icon is-sync-icon');
      sIcon.setAttribute('aria-hidden', 'true');
      sIcon.innerHTML = icon('remote');
      badge.appendChild(sIcon);
    }
    if (inMenu && entry.syncedRemotes && entry.syncedRemotes.length) {
      var sMeta = el('span', 'git-ref-sync-meta');
      sMeta.innerHTML = icon('remote');
      sMeta.appendChild(el('span', '', entry.syncedRemotes.join(', ')));
      badge.appendChild(sMeta);
    }
    var tipParts = [];
    if (entry.isDetached) tipParts.push('HEAD (分离头指针)');
    else if (entry.isHead) tipParts.push('HEAD -> ' + entry.name);
    else if (entry.kind === 'tag') tipParts.push('tag: ' + entry.name);
    else tipParts.push(entry.name);
    if (entry.syncedRemotes && entry.syncedRemotes.length) {
      tipParts.push('已同步远端：' + entry.syncedRemotes.map(function (r) { return r + '/' + entry.name; }).join(', '));
    }
    if (entry.absorbedRemoteHeads && entry.absorbedRemoteHeads.length) {
      tipParts.push('远端默认分支：' + entry.absorbedRemoteHeads.join(', '));
    }
    var tipText = tipParts.join(' · ');
    badge.title = tipText;
    badge.setAttribute('aria-label', tipText);
    return badge;
  }

  function summarizeCommitRefs(refs, status) {
    var summarizeOpts = { remotes: status && status.remotes, upstream: status && status.upstream };
    if (window.GitGraphLayout && GitGraphLayout.summarizeRefs) {
      return GitGraphLayout.summarizeRefs(refs || [], summarizeOpts);
    }
    return (refs || []).map(function (ref) {
      var head = ref === 'HEAD' || ref.indexOf('HEAD -> ') === 0;
      var detached = ref === 'HEAD';
      return {
        kind: detached ? 'detached-head' : ref.indexOf('tag: ') === 0 ? 'tag' : ref.indexOf('/') !== -1 ? 'remote' : 'local',
        name: detached ? 'HEAD' : ref.replace(/^HEAD -> /, '').replace(/^tag: /, ''),
        isHead: head,
        isDetached: detached,
        syncedRemotes: [],
        absorbedRemoteHeads: [],
        rawRefs: [ref],
      };
    });
  }

  function attachCommitBodyMarkdown(card, rest, isAlive) {
    if (!rest) return null;
    var messageDetails = el('details', 'git-commit-message');
    if (isShortCommitMessage(rest)) messageDetails.open = true;
    var summary = el('summary');
    var previewSpan = el('span', 'git-message-preview', commitPreviewText(rest));
    var expandSpan = el('span', 'git-message-expand', '展开说明');
    var collapseSpan = el('span', 'git-message-collapse', '收起说明');
    var rawToggle = button('原文', null, {
      className: 'blk-btn-ghost blk-btn-small git-commit-raw-toggle',
      title: '在 Markdown 排版与原始文本之间切换',
    });
    rawToggle.hidden = true;
    summary.append(previewSpan, expandSpan, collapseSpan, rawToggle);

    var rawPre = el('pre', 'git-commit-body', rest);
    messageDetails.append(summary, rawPre);
    card.appendChild(messageDetails);

    if (!commitMarkdownFits(rest)) return null;
    var parts = splitCommitBodyAndTrailers(rest);
    var showRaw = false;
    var mdNode = null;
    rawToggle.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (!mdNode) return;
      showRaw = !showRaw;
      mdNode.hidden = showRaw;
      rawPre.hidden = !showRaw;
      var lbl = rawToggle.querySelector('.blk-btn-label');
      if (lbl) lbl.textContent = showRaw ? 'Markdown' : '原文';
      else rawToggle.textContent = showRaw ? 'Markdown' : '原文';
      rawToggle.setAttribute('aria-pressed', String(showRaw));
    });

    var applyMarkdown = function () {
      if (!isAlive(messageDetails) || mdNode) return;
      var box = el('div', 'git-commit-body git-commit-md fp-md-wrap');
      if (!renderCommitMarkdownInto(box, parts.body, parts.trailers)) return;
      mdNode = box;
      rawPre.classList.add('is-raw');
      rawPre.hidden = true;
      messageDetails.classList.add('has-markdown');
      messageDetails.insertBefore(mdNode, rawPre);
      rawToggle.hidden = false;
      rawToggle.setAttribute('aria-pressed', 'false');
    };

    return function () {
      if (typeof window.markdownit === 'function' || (!parts.body && parts.trailers.length)) {
        applyMarkdown();
      } else {
        ensureCommitMarkdownReady().then(function (ok) {
          if (ok) applyMarkdown();
        });
      }
    };
  }

  function createVersionPreviewHelpers(opts) {
    function rootPath(rel) {
      var r = opts.getRoot();
      return String(r || '').replace(/\/$/, '') + '/' + String(rel || '').replace(/^\/+/, '');
    }
    function versionSource(version) {
      var name = rootPath(version.path);
      if (version.rev === 'WORKTREE') return Promise.resolve({ path: name, machine: opts.api.url('') });
      var query = Object.assign({ rev: version.rev, file: version.path }, opts.getTarget());
      return opts.c.get('/api/git/file', query).then(function (answer) {
        if (answer.tooLarge) throw new Error('文件太大，无法预览（' + (answer.size / 1048576).toFixed(1) + ' MB）');
        var info = Object.assign({}, answer, { absPath: name });
        var token = window.Auth && Auth.wsTokenParam ? Auth.wsTokenParam() : '';
        return {
          info: info, name: name, content: info.content, language: info.language, versioned: true,
          rawUrl: opts.c.url('/api/git/raw') + '?' + queryString(query) + (token ? '&' + token : ''),
        };
      });
    }
    function renderVersion(box, version) {
      var missing = function () { box.replaceChildren(ui.emptyState('file', '这个版本里没有这个文件', '')); };
      if (!version) { missing(); return; }
      if (!window.FilePreview || !FilePreview.renderInto) {
        box.replaceChildren(ui.emptyState('file', '预览不可用', ''));
        return;
      }
      var asked = {};
      box.__gitVersion = asked;
      box.replaceChildren(ui.spinnerLine('读取文件'));
      versionSource(version).then(function (source) {
        if (box.__gitVersion === asked) return FilePreview.renderInto(box, source);
        return null;
      }).catch(function (err) {
        if (box.__gitVersion !== asked) return;
        if (err.message === 'not_in_revision') missing();
        else box.replaceChildren(ui.errorBox(err));
      });
    }
    return { rootPath: rootPath, versionSource: versionSource, renderVersion: renderVersion };
  }

  var openGitBlocks = [];

  function fileHistoryTitleParts(meta, st) {
    var relOrFull = (meta && (meta.relPath || meta.filePath)) || '';
    var clean = String(relOrFull).replace(/\/+$/, '');
    var isDir = Boolean(meta && meta.isDirectory);
    var leaf = clean
      ? clean.split('/').filter(Boolean).pop()
      : ((st && (st.repoName || String(st.root || '').split('/').filter(Boolean).pop())) || '目录');
    var baseLeaf = isDir ? (leaf + '/') : leaf;
    return {
      clean: clean || String((st && st.root) || ''),
      baseLeaf: baseLeaf,
      base: baseLeaf + ' · 历史',
    };
  }

  function syncAllGitTitles() {
    var byServer = new Map();
    openGitBlocks.forEach(function (entry) {
      var st = entry.getStatus();
      if (!st || !st.root) return;
      var list = byServer.get(entry.serverId);
      if (!list) { list = []; byServer.set(entry.serverId, list); }
      if (entry.isFileMode) {
        var meta = entry.getFileMeta ? entry.getFileMeta() : null;
        var parts = fileHistoryTitleParts(meta, st);
        list.push({ entry: entry, status: st, meta: meta, isFileMode: true, base: parts.base, baseLeaf: parts.baseLeaf, clean: parts.clean });
      } else {
        list.push({ entry: entry, status: st, isFileMode: false, base: gitBaseLabel(st) });
      }
    });

    byServer.forEach(function (items) {
      var repoItems = items.filter(function (i) { return !i.isFileMode; });
      var fileItems = items.filter(function (i) { return i.isFileMode; });

      var repoCounts = new Map();
      repoItems.forEach(function (item) {
        repoCounts.set(item.base, (repoCounts.get(item.base) || 0) + 1);
      });
      repoItems.forEach(function (item) {
        var title = item.base;
        if ((repoCounts.get(item.base) || 0) > 1) {
          var peers = repoItems.filter(function (other) { return other.base === item.base && other.status.root !== item.status.root; });
          var suffix = '';
          for (var d = 1; d <= 4; d++) {
            var cand = ancestorSegments(item.status.root, d);
            var collides = peers.some(function (p) { return ancestorSegments(p.status.root, d) === cand; });
            suffix = cand;
            if (!collides) break;
          }
          if (suffix) title = item.base + ' · ' + suffix;
        }
        var st = item.status;
        var branchLabel = st.detached ? '分离 HEAD' : (st.branch || '');
        var repoName = st.repoName || st.root.split('/').filter(Boolean).pop() || 'Git';
        var headerLine = (st.isWorktree ? '[Worktree] ' : st.hasWorktrees ? '[主仓库] ' : '')
          + repoName
          + (st.isWorktree && st.worktreeName && st.worktreeName !== repoName ? ' · ' + st.worktreeName : '');
        var tipLines = [headerLine];
        if (st.isWorktree && st.mainRoot) tipLines.push('主仓库：' + st.mainRoot);
        tipLines.push('路径：' + st.root);
        if (branchLabel) tipLines.push('分支：' + branchLabel);
        item.entry.api.setTitle(title);
        item.entry.api.setSubtitle(branchLabel);
        if (typeof item.entry.api.setTooltip === 'function') item.entry.api.setTooltip(tipLines.join('\n'));
      });

      var fileCounts = new Map();
      fileItems.forEach(function (item) {
        fileCounts.set(item.base, (fileCounts.get(item.base) || 0) + 1);
      });
      fileItems.forEach(function (item) {
        var title = item.base;
        if ((fileCounts.get(item.base) || 0) > 1) {
          var peers = fileItems.filter(function (other) { return other.base === item.base && other.clean !== item.clean; });
          var suffix = '';
          for (var d = 1; d <= 4; d++) {
            var cand = ancestorSegments(item.clean, d);
            var collides = peers.some(function (p) { return ancestorSegments(p.clean, d) === cand; });
            suffix = cand;
            if (!collides) break;
          }
          if (suffix) title = suffix + '/' + item.baseLeaf + ' · 历史';
        }
        var st = item.status;
        var meta = item.meta || {};
        var branchLabel = st.detached ? '分离 HEAD' : (st.branch || '');
        var repoName = st.repoName || st.root.split('/').filter(Boolean).pop() || 'Git';
        var subtitle = [repoName, branchLabel].filter(Boolean).join(' · ');
        var tipLines = [
          (meta.isDirectory ? '目录历史：' : '文件历史：') + (meta.filePath || item.clean),
          '仓库：' + st.root,
        ];
        if (branchLabel) tipLines.push('分支：' + branchLabel);
        item.entry.api.setTitle(title);
        item.entry.api.setSubtitle(subtitle);
        if (typeof item.entry.api.setTooltip === 'function') item.entry.api.setTooltip(tipLines.join('\n'));
      });
    });
  }

  function createFileHistoryBlock(api) {
    var c = ui.client(api.serverId);
    var filePath = api.params.filePath || api.params.path || '.';
    var relPath = api.params.relPath || '';
    var isDirectory = !!api.params.isDirectory;
    var target = {
      path: api.params.path || filePath,
      file: relPath || undefined,
      isDirectory: isDirectory ? '1' : '0',
      paneId: api.params.paneId || undefined,
    };
    var PAGE_SIZE = 100;
    var lru = createLruCache(48);

    var root = el('div', 'git-block is-file-history');

    // --- top bar ---
    var bar = el('div', 'blk-toolbar git-bar');
    var fileTrigger = el('button', 'blk-btn blk-btn-ghost git-ctx-trigger git-file-ctx');
    fileTrigger.type = 'button';
    var fileIco = el('span', 'git-file-ctx-ico');
    fileIco.innerHTML = icon(isDirectory ? 'folder' : 'file');
    var initParts = fileHistoryTitleParts({ filePath: filePath, relPath: relPath, isDirectory: isDirectory }, null);
    var ctxName = el('strong', 'git-ctx-name', initParts.baseLeaf);
    var ctxPath = el('span', 'git-ctx-path');
    fileTrigger.append(fileIco, ctxName, ctxPath);
    fileTrigger.title = '打开磁盘上的' + (isDirectory ? '目录' : '文件');
    fileTrigger.addEventListener('click', function () {
      if (window.FilePreview && FilePreview.openFile) {
        FilePreview.openFile(currentDiskPath(), null);
      }
    });

    var ctxSep = el('span', 'git-bar-sep');
    ctxSep.setAttribute('aria-hidden', 'true');
    ctxSep.hidden = true;
    var branchBadge = el('span', 'blk-pill git-file-branch-pill');
    branchBadge.hidden = true;

    var refreshFailed = button('刷新失败', function () { load(true); }, {
      icon: 'refresh',
      className: 'blk-btn-ghost blk-btn-small git-refresh-failed',
    });
    refreshFailed.hidden = true;

    var left = el('div', 'blk-row git-bar-left');
    left.append(fileTrigger, ctxSep, branchBadge);

    var activeTab = (!isDirectory && api.params.fileTab === 'blame') ? 'blame' : 'history';
    var segmented = el('div', 'blk-segmented');
    var historyTab = button('历史', function () { showFileTab('history'); }, {
      icon: 'history',
      className: activeTab === 'history' ? 'is-active' : '',
    });
    var blameTab = button('Blame', function () { showFileTab('blame'); }, {
      icon: 'blame',
      className: activeTab === 'blame' ? 'is-active' : '',
    });
    historyTab.setAttribute('aria-label', '历史');
    blameTab.setAttribute('aria-label', 'Blame');
    historyTab.setAttribute('aria-pressed', String(activeTab === 'history'));
    blameTab.setAttribute('aria-pressed', String(activeTab === 'blame'));
    segmented.append(historyTab, blameTab);
    if (isDirectory) segmented.hidden = true;

    var historyTools = el('div', 'git-history-tools');
    historyTools.hidden = activeTab !== 'history';
    var searchToggleBtn = iconButton('search', '搜索提交', function () { toggleLogSearch(); }, 'blk-btn-small git-search-toggle');
    searchToggleBtn.setAttribute('aria-pressed', 'false');
    var compareToggleBtn = iconButton('compare', '对比提交 A..B', function () { toggleCompareMode(); }, 'blk-btn-small git-compare-toggle');
    compareToggleBtn.setAttribute('aria-pressed', 'false');
    historyTools.append(searchToggleBtn, compareToggleBtn);

    function openRepoGit() {
      var repoRoot = (status && status.root) || (isDirectory ? filePath : String(filePath).replace(/\/[^/]+$/, '') || '/');
      BlockHost.open('git', { path: repoRoot, paneId: target.paneId });
    }

    var openRepoBtn = button('仓库', openRepoGit, {
      icon: 'git',
      className: 'blk-btn-ghost blk-btn-small git-open-repo-btn',
      title: '打开所在仓库的完整 Git 视图',
    });
    openRepoBtn.setAttribute('aria-label', '打开所在仓库 Git');
    var refreshBtn = iconButton('refresh', '刷新', function () {
      lru.clear();
      load(true);
    });

    var right = el('div', 'blk-row git-bar-right');
    right.append(segmented, historyTools, openRepoBtn, refreshBtn);
    bar.append(left, refreshFailed, right);

    var stateBox = el('div', 'git-state');
    stateBox.appendChild(ui.spinnerLine('读取文件历史'));
    var historyView = el('div', 'git-history git-file-history-view');
    historyView.hidden = true;
    var blameContainer = el('div', 'git-blame-host');
    blameContainer.hidden = true;
    root.append(bar, stateBox, historyView, blameContainer);

    // --- resizable split ---
    var historyWidth = Number(api.params.historyWidth) || 38;
    var historyGrip = el('div', 'git-history-resizer');
    historyGrip.tabIndex = 0;
    historyGrip.setAttribute('role', 'separator');
    historyGrip.setAttribute('aria-label', '历史列表宽度');
    historyGrip.setAttribute('aria-orientation', 'vertical');
    function resizeHistory(value, save) {
      var width = historyView.clientWidth;
      var min = width ? Math.max(20, 240 / width * 100) : 20;
      var max = width ? Math.min(72, Math.max(min, (width - 336) / width * 100)) : 72;
      historyWidth = Math.max(min, Math.min(max, value));
      historyView.style.setProperty('--git-history-width', historyWidth + '%');
      historyGrip.setAttribute('aria-valuemin', String(Math.round(min)));
      historyGrip.setAttribute('aria-valuemax', String(Math.round(max)));
      historyGrip.setAttribute('aria-valuenow', String(Math.round(historyWidth)));
      if (save) api.setParams({ historyWidth: historyWidth });
    }
    resizeHistory(historyWidth, false);
    var historyResize = window.ResizeObserver ? new ResizeObserver(function () {
      if (historyView.clientWidth > 760) resizeHistory(historyWidth, false);
    }) : null;
    if (historyResize) historyResize.observe(historyView);
    historyGrip.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      historyGrip.setPointerCapture(e.pointerId);
      historyView.classList.add('is-resizing');
    });
    historyGrip.addEventListener('pointermove', function (e) {
      if (!historyGrip.hasPointerCapture(e.pointerId)) return;
      var rect = historyView.getBoundingClientRect();
      if (rect.width > 0) resizeHistory((e.clientX - rect.left) / rect.width * 100, false);
    });
    historyGrip.addEventListener('lostpointercapture', function () {
      historyView.classList.remove('is-resizing');
      resizeHistory(historyWidth, true);
    });
    historyGrip.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home') return;
      e.preventDefault();
      resizeHistory(e.key === 'Home' ? 38 : historyWidth + (e.key === 'ArrowLeft' ? -2 : 2), true);
    });

    // --- mobile & diff preferences ---
    function isMobileMode() {
      if (window.MobileUI && typeof window.MobileUI.isMobile === 'function') {
        return Boolean(window.MobileUI.isMobile());
      }
      return (window.innerWidth || 1280) < 768;
    }
    function effectiveDiffLayout() {
      return isMobileMode() ? 'unified' : diffLayout;
    }

    var diffLayout = api.params.diffLayout === 'split' ? 'split' : 'unified';
    var wrapDiff = api.params.wrapDiff !== false;
    var mobileWrapDiff = true;
    var viewMode = 'diff';
    var viewSide = 'after';
    var diffAskedFor = null;

    var mobileDetailOpen = false;
    var mobileDetailPushed = false;
    var mobileDetailLabel = '返回列表';
    var MOBILE_DETAIL_BACK_ID = 'git-mobile-detail:' + api.id;
    var lastMobileMode = isMobileMode();

    function canUseDetailBackStack() {
      if (!isMobileMode() || !root || !root.isConnected) return false;
      if (root.closest && root.closest('[hidden], [data-fp-parked], .fp-dock-mobile-drawer-closing')) return false;
      if (api && typeof api.isVisible === 'function' && !api.isVisible()) return false;
      if (window.FilePreview && typeof window.FilePreview.isMobileDrawerOpen === 'function') {
        var dockEl = root.closest ? root.closest('.fp-dock') : null;
        if (dockEl && !window.FilePreview.isMobileDrawerOpen()) return false;
      }
      return true;
    }

    function clearDetailBackStack(removeOpts) {
      var bs = window.AnymuxBackStack;
      if (bs && typeof bs.remove === 'function' && mobileDetailPushed) {
        mobileDetailPushed = false;
        bs.remove(MOBILE_DETAIL_BACK_ID, removeOpts);
      } else {
        mobileDetailPushed = false;
      }
    }

    function syncMobileBackStack() {
      var bs = window.AnymuxBackStack;
      if (!canUseDetailBackStack() || !mobileDetailOpen) {
        clearDetailBackStack({ fromPopstate: false });
        return;
      }
      if (!bs || typeof bs.push !== 'function') return;
      if (!bs.has || !bs.has(MOBILE_DETAIL_BACK_ID)) {
        mobileDetailPushed = Boolean(bs.push({
          id: MOBILE_DETAIL_BACK_ID,
          level: 1,
          label: mobileDetailLabel || '返回列表',
          onBack: function () { closeMobileDetail({ fromPopstate: true }); },
        }));
      } else {
        mobileDetailPushed = true;
      }
    }

    function closeMobileDetail(opts) {
      mobileDetailOpen = false;
      root.classList.remove('is-mobile-detail-open');
      var removeOpts = { fromPopstate: Boolean(opts && opts.fromPopstate) };
      if (opts && opts.syncHistory === false) removeOpts.syncHistory = false;
      clearDetailBackStack(removeOpts);
    }

    function openMobileDetail(label) {
      if (!isMobileMode()) return;
      mobileDetailOpen = true;
      mobileDetailLabel = label || '返回列表';
      root.classList.add('is-mobile-master-detail', 'is-mobile-detail-open');
      syncMobileBackStack();
    }

    function makeMobileBackButton(label) {
      var btn = button(label || '返回列表', function () { closeMobileDetail(); }, {
        icon: 'chevron-left',
        className: 'blk-btn-ghost blk-btn-small git-mobile-back-btn',
      });
      btn.setAttribute('aria-label', label || '返回列表');
      return btn;
    }

    function buildMobileDetailBar(titleText) {
      var mBar = el('div', 'git-mobile-detail-bar');
      mBar.appendChild(makeMobileBackButton('返回列表'));
      if (titleText) {
        var titleEl = el('span', 'git-mobile-detail-title', titleText);
        titleEl.title = titleText;
        mBar.appendChild(titleEl);
      }
      return mBar;
    }

    function wrapToggle() {
      var toggle = button('自动换行', function () {
        if (isMobileMode()) {
          mobileWrapDiff = !mobileWrapDiff;
          root.classList.toggle('is-wrap-diff', mobileWrapDiff);
          root.querySelectorAll('.git-wrap-toggle').forEach(function (b) { b.setAttribute('aria-pressed', String(mobileWrapDiff)); });
          return;
        }
        wrapDiff = !wrapDiff;
        root.classList.toggle('is-wrap-diff', wrapDiff);
        root.querySelectorAll('.git-wrap-toggle').forEach(function (b) { b.setAttribute('aria-pressed', String(wrapDiff)); });
        api.setParams({ wrapDiff: wrapDiff });
      }, { className: 'blk-btn-ghost blk-btn-small git-wrap-toggle' });
      toggle.setAttribute('aria-pressed', String(isMobileMode() ? mobileWrapDiff : wrapDiff));
      return toggle;
    }

    function layoutToggle(rerender) {
      var box = el('div', 'blk-segmented git-layout-switch');
      box.setAttribute('aria-label', '差异排版');
      var unifiedBtn = iconButton('diffUnified', '统一视图', function () {
        if (diffLayout === 'unified') return;
        diffLayout = 'unified';
        api.setParams({ diffLayout: 'unified' });
        if (rerender) rerender();
      }, 'blk-btn-small' + (diffLayout === 'unified' ? ' is-active' : ''));
      unifiedBtn.setAttribute('aria-pressed', String(diffLayout === 'unified'));
      var splitBtn = iconButton('diffSplit', '分栏对比视图', function () {
        if (diffLayout === 'split') return;
        diffLayout = 'split';
        api.setParams({ diffLayout: 'split' });
        if (rerender) rerender();
      }, 'blk-btn-small' + (diffLayout === 'split' ? ' is-active' : ''));
      splitBtn.setAttribute('aria-pressed', String(diffLayout === 'split'));
      box.append(unifiedBtn, splitBtn);
      return box;
    }

    var status = null;
    var disposed = false;
    var loading = null;
    var writes = 0;
    var loadedCommits = [];
    var hasMore = false;
    var nextSkip = 0;
    var historySig = '';
    var historySearchOpen = false;
    var historyFilterText = '';
    var historyServerSearch = '';
    var compareMode = false;
    var compareBase = null; // { hash, filePath }
    var compareHead = null; // { hash, filePath }
    var activeDetailKey = null; // 'worktree' | 'commit:<hash>' | 'compare'
    var pendingCommit = api.params.commit || null;
    var navDebounceTimer = null;
    var cancelLazyDiffs = null;
    var blameState = { rev: null, file: null, label: '', targetLine: null, stack: [] };
    var blameViewInstance = null;
    var blameLoadedKey = '';
    var blameAsked = null;

    var versionHelpers = createVersionPreviewHelpers({
      c: c,
      api: api,
      getRoot: function () { return (status && status.root) || target.path; },
      getTarget: function () { return { path: (status && status.root) || target.path, paneId: target.paneId }; },
    });

    function currentDiskPath() {
      if (status && status.root) {
        return relPath ? versionHelpers.rootPath(relPath) : status.root;
      }
      return filePath;
    }

    function stopLazyDiffs() {
      if (cancelLazyDiffs) cancelLazyDiffs();
      cancelLazyDiffs = null;
    }

    function modeFor(binary, key) {
      return binary && viewMode === 'diff' && diffAskedFor !== key ? 'preview' : viewMode;
    }

    function sideFor(versions) {
      return versions[viewSide] ? viewSide : (versions.after ? 'after' : 'before');
    }

    function viewSwitch(versions, mode, side, key, rerender, labels) {
      var box = el('div', 'git-view-switch');
      var modes = el('div', 'blk-segmented');
      modes.setAttribute('aria-label', '显示方式');
      [['diff', '差异'], ['preview', '预览']].forEach(function (pair) {
        modes.appendChild(button(pair[1], function () {
          viewMode = pair[0];
          diffAskedFor = pair[0] === 'diff' ? key : null;
          rerender();
        }, { className: mode === pair[0] ? 'is-active' : '', title: pair[0] === 'diff' ? '按行查看改动' : '按文件预览渲染该版本' }));
      });
      box.appendChild(modes);
      if (mode === 'diff') {
        box.appendChild(layoutToggle(rerender));
        box.appendChild(wrapToggle());
      }
      if (mode === 'preview') {
        var sides = el('div', 'blk-segmented');
        sides.setAttribute('aria-label', '版本');
        var beforeLabel = (labels && labels.before) || '改动前';
        var afterLabel = (labels && labels.after) || '改动后';
        [['before', beforeLabel], ['after', afterLabel]].forEach(function (pair) {
          var b = button(pair[1], function () { viewSide = pair[0]; rerender(); }, { className: side === pair[0] ? 'is-active' : '' });
          b.disabled = !versions[pair[0]];
          if (b.disabled) b.title = pair[0] === 'before' ? '此版本中不存在该文件' : '该版本已删除此文件';
          sides.appendChild(b);
        });
        box.appendChild(sides);
      }
      return box;
    }

    var failures = {};
    function refreshFailedFor(kind, err) {
      if (err) failures[kind] = errorText(err);
      else delete failures[kind];
      var reasons = Object.keys(failures).map(function (k) { return failures[k]; });
      refreshFailed.hidden = reasons.length === 0;
      refreshFailed.title = reasons.length ? '刷新失败，显示的是上次的内容：' + reasons.join('；') + '\n点击重试' : '';
      refreshFailed.setAttribute('aria-label', refreshFailed.title);
    }

    var blockEntry = {
      api: api,
      serverId: api.serverId,
      isFileMode: true,
      getStatus: function () { return status; },
      getFileMeta: function () {
        return {
          filePath: currentDiskPath(),
          relPath: relPath,
          isDirectory: isDirectory,
          repoName: status && status.repoName,
          root: status && status.root,
        };
      },
    };
    openGitBlocks.push(blockEntry);
    syncAllGitTitles();

    function syncMobileLayout() {
      var mobile = isMobileMode();
      root.classList.toggle('is-mobile-master-detail', mobile);
      root.classList.toggle('is-wrap-diff', mobile ? mobileWrapDiff : wrapDiff);
      if (!mobile && mobileDetailOpen) {
        closeMobileDetail({ fromPopstate: false });
      } else {
        root.classList.toggle('is-mobile-detail-open', mobile && mobileDetailOpen);
        if (mobile && mobileDetailOpen) syncMobileBackStack();
      }
      if (mobile !== lastMobileMode) {
        lastMobileMode = mobile;
      }
    }
    syncMobileLayout();
    window.addEventListener('resize', syncMobileLayout);
    window.addEventListener('anymux:mobile-viewport-changed', syncMobileLayout);

    function renderFileContextBar() {
      var meta = blockEntry.getFileMeta();
      var parts = fileHistoryTitleParts(meta, status);
      fileIco.innerHTML = icon(isDirectory ? 'folder' : 'file');
      ctxName.textContent = parts.baseLeaf;
      var dirSeg = '';
      if (relPath && relPath.indexOf('/') !== -1) {
        dirSeg = relPath.slice(0, relPath.lastIndexOf('/'));
      } else if (status && status.repoName) {
        dirSeg = status.repoName;
      }
      ctxPath.textContent = dirSeg;
      ctxPath.title = currentDiskPath();
      fileTrigger.title = currentDiskPath() + '\n点击在文件预览中打开';
      if (status && (status.branch || status.detached)) {
        branchBadge.textContent = status.detached ? '分离 HEAD' : status.branch;
        branchBadge.hidden = false;
        ctxSep.hidden = false;
      } else {
        branchBadge.hidden = true;
        ctxSep.hidden = true;
      }
    }

    function syncControls() {
      historyTools.hidden = activeTab !== 'history';
      segmented.hidden = isDirectory;
      blameTab.disabled = !status || isDirectory;
      searchToggleBtn.setAttribute('aria-pressed', String(historySearchOpen));
      searchToggleBtn.classList.toggle('is-active', historySearchOpen);
      compareToggleBtn.setAttribute('aria-pressed', String(compareMode));
      compareToggleBtn.classList.toggle('is-active', compareMode);
    }

    function toggleLogSearch() {
      historySearchOpen = !historySearchOpen;
      if (!historySearchOpen) {
        historyFilterText = '';
        var hadServer = !!historyServerSearch;
        historyServerSearch = '';
        syncControls();
        if (hadServer) {
          historySig = '';
          load(true);
        } else if (status) {
          renderFileHistory(true);
        }
        return;
      }
      syncControls();
      if (status) renderFileHistory(true);
      var inp = historyView.querySelector('.git-log-search-input');
      if (inp) inp.focus();
    }

    function toggleCompareMode() {
      compareMode = !compareMode;
      if (!compareMode) {
        compareBase = null;
        compareHead = null;
        if (activeDetailKey === 'compare') activeDetailKey = null;
      }
      syncControls();
      if (status) renderFileHistory(true);
    }

    function defaultBlameRev() {
      if (status && status.worktreeChange && status.worktreeChange.worktree === 'D') return 'HEAD';
      return 'WORKTREE';
    }

    function disposeBlameView() {
      if (blameViewInstance) {
        blameViewInstance.dispose();
        blameViewInstance = null;
      }
    }

    function showFileTab(which) {
      if (isDirectory && which === 'blame') return;
      activeTab = which;
      historyTab.classList.toggle('is-active', which === 'history');
      blameTab.classList.toggle('is-active', which === 'blame');
      historyTab.setAttribute('aria-pressed', String(which === 'history'));
      blameTab.setAttribute('aria-pressed', String(which === 'blame'));
      api.setParams({ fileTab: which });
      syncControls();
      if (!status) return;
      if (which === 'blame') {
        stateBox.hidden = true;
        historyView.hidden = true;
        blameContainer.hidden = false;
        if (!blameState.rev) {
          blameState = { rev: defaultBlameRev(), file: relPath, label: '', targetLine: null, stack: [] };
        }
        var targetKey = blameState.rev + '\u0000' + (blameState.file || relPath);
        if (!blameViewInstance || blameLoadedKey !== targetKey) {
          loadBlame();
        }
        return;
      }
      blameContainer.hidden = true;
      syncHistoryOrEmptyState();
      if (!historyView.hidden && !historyView.querySelector('.git-log')) {
        renderFileHistory(false);
      }
    }

    function loadBlame() {
      if (disposed || !status || isDirectory) return Promise.resolve();
      var targetFile = blameState.file || relPath;
      var targetRev = blameState.rev || defaultBlameRev();
      var reqKey = targetRev + '\u0000' + targetFile;
      var cacheKey = 'blame:' + reqKey;
      var asked = {};
      blameAsked = asked;

      function renderPayload(res) {
        if (disposed || blameAsked !== asked) return;
        blameLoadedKey = reqKey;
        disposeBlameView();
        if (!res.tracked) {
          var msg = res.ignored ? '该文件已被 .gitignore 忽略' : '该文件尚未被 Git 跟踪';
          var box = ui.emptyState('blame', msg, '没有可供逐行 Blame 的提交记录。');
          box.appendChild(button('打开所在仓库 Git', openRepoGit, { icon: 'git', className: 'blk-btn-small' }));
          blameContainer.replaceChildren(box);
          return;
        }
        if (res.binary) {
          var binBox = ui.emptyState('blame', '二进制文件不支持逐行 Blame', '可在历史标签页切换到“预览”查看文件版本。');
          binBox.appendChild(button('返回历史', function () { showFileTab('history'); }, { icon: 'history', className: 'blk-btn-small' }));
          blameContainer.replaceChildren(binBox);
          return;
        }
        if (res.tooLarge) {
          var bigBox = ui.emptyState('blame', '文件超过 Blame 体积上限', '为保持页面响应流畅，超过 1.5 MB 的文件跳过逐行 Blame。');
          bigBox.appendChild(button('打开原文件', function () {
            if (window.FilePreview) FilePreview.openFile(currentDiskPath(), null);
          }, { icon: 'file', className: 'blk-btn-small' }));
          blameContainer.replaceChildren(bigBox);
          return;
        }
        if (!window.GitBlameView || typeof window.GitBlameView.createBlameView !== 'function') {
          blameContainer.replaceChildren(ui.errorBox(new Error('Blame 视图组件未加载')));
          return;
        }
        blameViewInstance = window.GitBlameView.createBlameView(blameContainer, {
          data: res,
          currentFile: relPath,
          revLabel: blameState.label,
          canGoBack: blameState.stack.length > 0,
          targetLine: blameState.targetLine,
          onBack: function () {
            if (!blameState.stack.length) return;
            var prev = blameState.stack.pop();
            blameState.rev = prev.rev;
            blameState.file = prev.file;
            blameState.label = prev.label;
            blameState.targetLine = prev.targetLine || null;
            loadBlame();
          },
          onResetToLatest: function () {
            blameState = { rev: defaultBlameRev(), file: relPath, label: '', targetLine: null, stack: [] };
            loadBlame();
          },
          onOpenCommit: function (commit) {
            if (!commit || !commit.hash || commit.uncommitted) return;
            openCommitFromBlame(commit);
          },
          onBlamePrevious: function (prevReq) {
            if (!prevReq || !prevReq.rev) return;
            blameState.stack.push({
              rev: targetRev,
              file: targetFile,
              label: blameState.label,
              targetLine: blameState.targetLine,
            });
            blameState.rev = prevReq.rev;
            blameState.file = prevReq.file || targetFile;
            blameState.label = prevReq.rev.slice(0, 8);
            blameState.targetLine = prevReq.line || null;
            loadBlame();
          },
          onOpenFile: function () {
            if (window.FilePreview) FilePreview.openFile(currentDiskPath(), null);
          },
        });
      }

      var cached = lru.get(cacheKey);
      if (cached) {
        renderPayload(cached);
        return Promise.resolve();
      }
      disposeBlameView();
      blameContainer.replaceChildren(ui.spinnerLine('读取 Blame 历史'));
      return c.get('/api/git/blame', {
        path: status.root,
        file: targetFile,
        rev: targetRev,
        paneId: target.paneId,
      }).then(function (res) {
        if (disposed || blameAsked !== asked) return;
        refreshFailedFor('blame', null);
        if (res && res.tracked && !res.binary && !res.tooLarge) {
          lru.set(cacheKey, res);
        }
        renderPayload(res);
      }).catch(function (err) {
        if (disposed || blameAsked !== asked) return;
        if (blameViewInstance) {
          refreshFailedFor('blame', err);
          return;
        }
        var box = ui.errorBox(err);
        box.appendChild(button('重试', function () { loadBlame(); }, { icon: 'refresh', className: 'blk-btn-small' }));
        blameContainer.replaceChildren(box);
      });
    }

    var timelineRows = [];
    var activeDetailEl = null;

    function markTimelineSelection(selectorFn) {
      timelineRows.forEach(function (rowEl) {
        var on = !!selectorFn(rowEl);
        rowEl.classList.toggle('is-active', on);
        rowEl.setAttribute('aria-selected', String(on));
      });
    }

    function openCommitFromBlame(commit) {
      showFileTab('history');
      var existing = loadedCommits.find(function (cItem) { return cItem.hash === commit.hash; });
      if (existing) {
        var rowEl = timelineRows.find(function (r) { return r.dataset.hash === existing.hash; }) || null;
        if (rowEl && typeof rowEl.scrollIntoView === 'function') rowEl.scrollIntoView({ block: 'nearest' });
        openFileCommit(existing, rowEl, { openDetail: isMobileMode() });
        return;
      }
      var synthetic = {
        hash: commit.hash,
        short: commit.short || commit.hash.slice(0, 8),
        author: commit.author || '',
        date: commit.relativeDate || '',
        subject: commit.summary || '',
        refs: [],
        parents: [],
        fileStatus: 'M',
        filePath: commit.filename || relPath,
        previousPath: null,
      };
      openFileCommit(synthetic, null, { openDetail: isMobileMode() });
    }

    function openWorktreeDetail(opts) {
      if (!activeDetailEl || !status || !status.worktreeChange) return;
      if (opts && opts.openDetail) openMobileDetail('返回列表');
      activeDetailKey = 'worktree';
      markTimelineSelection(function (r) { return r.dataset.worktree === '1'; });
      stopLazyDiffs();
      var detail = activeDetailEl;
      var asked = {};
      detail.__commit = asked;
      detail.__openCommit = null;
      disposePreviews(detail);

      var wc = status.worktreeChange;
      var stagedSide = (opts && opts.staged != null) ? !!opts.staged : (!wc.unstaged && !!wc.staged);
      var mobileTitle = '当前未提交改动 · ' + (stagedSide ? '已暂存' : (wc.untracked ? '未跟踪' : '工作区'));
      detail.replaceChildren(buildMobileDetailBar(mobileTitle), ui.spinnerLine('读取未提交改动'));

      var query = {
        path: status.root,
        file: wc.path,
        staged: stagedSide ? '1' : '0',
        untracked: !stagedSide && wc.untracked ? '1' : '0',
        paneId: target.paneId,
      };

      function renderWorktreeData(data) {
        if (disposed || detail.__commit !== asked) return;
        var card = el('header', 'git-commit-card');
        var heading = el('h3', '', '当前未提交改动');
        card.appendChild(heading);

        var metaRow = el('div', 'git-commit-meta');
        metaRow.appendChild(el('span', 'blk-pill', stagedSide ? '已暂存' : (wc.untracked ? '未跟踪' : '工作区')));
        if (wc.staged && wc.unstaged) {
          var sideSeg = el('div', 'blk-segmented');
          [['工作区', false], ['已暂存', true]].forEach(function (pair) {
            sideSeg.appendChild(button(pair[0], function () {
              openWorktreeDetail({ openDetail: false, staged: pair[1] });
            }, { className: (stagedSide === pair[1] ? 'is-active ' : '') + 'blk-btn-small' }));
          });
          metaRow.appendChild(sideSeg);
        }
        if (!wc.untracked) {
          metaRow.appendChild(button('Blame', function () {
            blameState = { rev: defaultBlameRev(), file: relPath, label: '工作区', targetLine: null, stack: [] };
            showFileTab('blame');
          }, { icon: 'blame', className: 'blk-btn-ghost blk-btn-small' }));
        }
        metaRow.appendChild(button('在仓库 Git 中处理', openRepoGit, { icon: 'git', className: 'blk-btn-ghost blk-btn-small' }));
        metaRow.appendChild(iconButton('file', '打开磁盘上的这个文件', function () {
          if (window.FilePreview) FilePreview.openFile(currentDiskPath(), null);
        }));
        card.appendChild(metaRow);

        var fileKey = 'worktree:' + wc.path + ':' + (stagedSide ? '1' : '0');
        var versions = stagedSide
          ? {
              before: wc.index === 'A' ? null : { rev: 'HEAD', path: wc.from || wc.path },
              after: wc.index === 'D' ? null : { rev: 'INDEX', path: wc.path },
            }
          : {
              before: wc.untracked ? null : { rev: 'INDEX', path: wc.path },
              after: wc.worktree === 'D' ? null : { rev: 'WORKTREE', path: wc.path },
            };
        var mode = modeFor(isBinaryDiff(data.diff), fileKey);
        var side = sideFor(versions);

        var barEl = el('div', 'git-commit-file-bar' + (mode === 'diff' ? ' is-diff' : ''));
        var parts = splitPath(wc.path);
        var title = el('div', 'git-diff-title');
        title.appendChild(el('strong', '', parts.name));
        if (parts.dir) title.appendChild(el('span', 'blk-muted', parts.dir.replace(/\/$/, '')));
        barEl.append(title, viewSwitch(versions, mode, side, fileKey, function () {
          renderWorktreeData(data);
        }));

        var bodyWrap = el('div', 'git-commit-diffs');
        if (mode === 'preview') {
          var bodyBox = el('div', 'git-preview');
          bodyWrap.append(barEl, bodyBox);
          detail.replaceChildren(buildMobileDetailBar(mobileTitle), card, bodyWrap);
          versionHelpers.renderVersion(bodyBox, versions[side]);
        } else {
          var diffBox = el('div', 'git-commit-file-diff');
          bodyWrap.append(barEl, diffBox);
          detail.replaceChildren(buildMobileDetailBar(mobileTitle), card, bodyWrap);
          ui.renderDiffInto(diffBox, data.diff, {
            fileHeaders: false,
            fileName: wc.path,
            layout: effectiveDiffLayout(),
            emptyTitle: '没有文本差异',
            emptyText: '可能是二进制文件，或工作区与暂存区一致。',
          });
        }
        detail.scrollTop = 0;
      }

      c.get('/api/git/diff', query).then(renderWorktreeData).catch(function (err) {
        if (!disposed && detail.__commit === asked) {
          detail.replaceChildren(buildMobileDetailBar(mobileTitle), ui.errorBox(err));
        }
      });
    }

    function openFileCommit(commit, lineEl, opts) {
      if (!activeDetailEl || !status) return;
      if (isDirectory) {
        openFullCommitFiles(commit, opts);
        return;
      }
      if (opts && opts.openDetail) openMobileDetail('返回列表');
      activeDetailKey = 'commit:' + commit.hash;
      markTimelineSelection(function (r) {
        return lineEl ? r === lineEl : r.dataset.hash === commit.hash;
      });
      stopLazyDiffs();
      var detail = activeDetailEl;
      var asked = {};
      detail.__commit = asked;
      detail.__openCommit = commit.hash;
      disposePreviews(detail);

      var commitFilePath = commit.filePath || relPath;
      var fromPath = commit.previousPath || null;
      var commitTitle = (commit.short ? commit.short + ' ' : '') + (commit.subject || '');
      var cacheKey = 'show:' + commit.hash + ':' + commitFilePath + ':' + (fromPath || '');

      function renderCommitResponse(res) {
        if (disposed || detail.__commit !== asked) return;
        var header = (res && res.header) || {};
        var fullMsg = String(header.message || commit.subject || '').trim();
        var msgLines = fullMsg ? fullMsg.split('\n') : [];
        var subject = msgLines[0] || commit.subject || '';
        var rest = msgLines.slice(1).join('\n').trim();

        var card = el('header', 'git-commit-card');
        var heading = el('h3');
        renderCommitSubject(heading, subject);
        card.appendChild(heading);

        var metaRow = el('div', 'git-commit-meta');
        metaRow.appendChild(el('span', '', header.author || commit.author || ''));
        metaRow.appendChild(el('span', 'blk-muted', header.date || commit.date || ''));
        var hashBtn = button(commit.short || commit.hash.slice(0, 7), function () {
          if (navigator.clipboard) navigator.clipboard.writeText(commit.hash).then(function () { toast('已复制 ' + commit.hash); });
        }, { icon: 'copy', className: 'blk-btn-ghost blk-btn-small git-hash-btn', title: '复制完整哈希' });
        metaRow.appendChild(hashBtn);

        var idx = loadedCommits.findIndex(function (cItem) { return cItem.hash === commit.hash; });
        var olderCommit = idx >= 0 && idx + 1 < loadedCommits.length ? loadedCommits[idx + 1] : null;
        var newerCommit = idx > 0 ? loadedCommits[idx - 1] : null;

        var stepGroup = el('div', 'git-file-step-btns');
        var prevVerBtn = button('上一版', function () {
          if (!olderCommit) return;
          var r = timelineRows.find(function (n) { return n.dataset.hash === olderCommit.hash; }) || null;
          if (r && typeof r.scrollIntoView === 'function') r.scrollIntoView({ block: 'nearest' });
          openFileCommit(olderCommit, r, { openDetail: false });
        }, { icon: 'chevronLeft', className: 'blk-btn-ghost blk-btn-small', title: '上一版（更早的提交）' });
        prevVerBtn.disabled = !olderCommit;

        var nextVerBtn = button('下一版', function () {
          if (!newerCommit) return;
          var r = timelineRows.find(function (n) { return n.dataset.hash === newerCommit.hash; }) || null;
          if (r && typeof r.scrollIntoView === 'function') r.scrollIntoView({ block: 'nearest' });
          openFileCommit(newerCommit, r, { openDetail: false });
        }, { icon: 'chevronRight', className: 'blk-btn-ghost blk-btn-small', title: '下一版（更新的提交）' });
        nextVerBtn.disabled = !newerCommit;
        stepGroup.append(prevVerBtn, nextVerBtn);
        metaRow.appendChild(stepGroup);

        if (commit.fileStatus !== 'D') {
          metaRow.appendChild(button('Blame', function () {
            blameState = {
              rev: commit.hash,
              file: commitFilePath,
              label: (commit.short || commit.hash.slice(0, 7)) + (subject ? ' · ' + subject : ''),
              targetLine: null,
              stack: [],
            };
            showFileTab('blame');
          }, { icon: 'blame', className: 'blk-btn-ghost blk-btn-small git-file-blame-btn', title: '查看此提交版本的逐行 Blame' }));
        }

        metaRow.appendChild(button('全部文件', function () {
          openFullCommitFiles(commit, { openDetail: false, returnToSingle: true });
        }, { icon: 'folder', className: 'blk-btn-ghost blk-btn-small git-file-all-files-btn', title: '查看此提交改动的所有文件' }));

        metaRow.appendChild(iconButton('file', '打开磁盘上的这个文件', function () {
          if (window.FilePreview) FilePreview.openFile(currentDiskPath(), null);
        }));
        card.appendChild(metaRow);

        var startMd = attachCommitBodyMarkdown(card, rest, function (node) {
          return !disposed && detail.__commit === asked && detail.contains(node);
        });

        var diffText = (res && res.diff) || '';
        var fileKey = 'commit:' + commit.hash + ':' + commitFilePath;
        var binary = isBinaryDiff(diffText);
        var mode = modeFor(binary, fileKey);
        var versions = {
          before: commit.fileStatus === 'A' ? null : { rev: commit.hash + '^', path: fromPath || commitFilePath },
          after: commit.fileStatus === 'D' ? null : { rev: commit.hash, path: commitFilePath },
        };
        var side = sideFor(versions);

        var barEl = el('div', 'git-commit-file-bar' + (mode === 'diff' ? ' is-diff' : ''));
        var parts = splitPath(commitFilePath);
        var title = el('div', 'git-diff-title');
        title.appendChild(el('strong', '', parts.name));
        if (fromPath && fromPath !== commitFilePath) {
          title.appendChild(el('span', 'blk-muted', fromPath + ' → ' + commitFilePath));
        } else if (parts.dir) {
          title.appendChild(el('span', 'blk-muted', parts.dir.replace(/\/$/, '')));
        }
        barEl.append(title, viewSwitch(versions, mode, side, fileKey, function () {
          renderCommitResponse(res);
        }));

        var resolvedMobileTitle = ((commit.short ? commit.short + ' ' : '') + subject).trim();
        var bodyWrap = el('div', 'git-commit-diffs');
        if (mode === 'preview') {
          var preview = el('div', 'git-preview');
          bodyWrap.append(barEl, preview);
          detail.replaceChildren(buildMobileDetailBar(resolvedMobileTitle), card, bodyWrap);
          versionHelpers.renderVersion(preview, versions[side]);
        } else {
          var diffEl = el('div', 'git-commit-file-diff');
          bodyWrap.append(barEl, diffEl);
          detail.replaceChildren(buildMobileDetailBar(resolvedMobileTitle), card, bodyWrap);
          ui.renderDiffInto(diffEl, diffText, {
            fileHeaders: false,
            fileName: commitFilePath,
            layout: effectiveDiffLayout(),
            emptyTitle: '没有文本差异',
            emptyText: binary ? '这是二进制文件，切到“预览”查看。' : '只改了文件名或权限。',
          });
        }
        if (startMd) startMd();
        detail.scrollTop = 0;
      }

      var cached = lru.get(cacheKey);
      if (cached) {
        renderCommitResponse(cached);
        return;
      }
      detail.replaceChildren(buildMobileDetailBar(commitTitle.trim()), ui.spinnerLine('读取提交'));
      c.get('/api/git/show-file', {
        path: status.root,
        commit: commit.hash,
        file: commitFilePath,
        from: fromPath || undefined,
        meta: '1',
        paneId: target.paneId,
      }).then(function (res) {
        if (disposed || detail.__commit !== asked) return;
        lru.set(cacheKey, res);
        renderCommitResponse(res);
      }).catch(function (err) {
        if (!disposed && detail.__commit === asked) {
          detail.replaceChildren(buildMobileDetailBar(commitTitle.trim()), ui.errorBox(err));
        }
      });
    }

    function openFullCommitFiles(commit, opts) {
      if (!activeDetailEl || !status) return;
      if (opts && opts.openDetail) openMobileDetail('返回列表');
      activeDetailKey = 'commit:' + commit.hash;
      markTimelineSelection(function (r) { return r.dataset.hash === commit.hash; });
      stopLazyDiffs();
      var detail = activeDetailEl;
      var asked = {};
      detail.__commit = asked;
      detail.__openCommit = commit.hash;
      disposePreviews(detail);
      var commitTitle = (commit.short ? commit.short + ' ' : '') + (commit.subject || '');
      detail.replaceChildren(buildMobileDetailBar(commitTitle.trim()), ui.spinnerLine('读取提交全部文件'));

      c.get('/api/git/show', { path: status.root, commit: commit.hash, paneId: target.paneId }).then(function (res) {
        if (disposed || detail.__commit !== asked) return;
        var at = res.diff.indexOf('\ndiff --git ');
        var headText = at === -1 ? res.diff : res.diff.slice(0, at);
        var lines = headText.split('\n');
        var bodyText = lines.slice(4).join('\n').trim();
        var subject = bodyText.split('\n')[0] || commit.subject;
        var rest = bodyText.split('\n').slice(1).join('\n').trim();

        var card = el('header', 'git-commit-card');
        var heading = el('h3');
        renderCommitSubject(heading, subject);
        card.appendChild(heading);

        var metaRow = el('div', 'git-commit-meta');
        metaRow.appendChild(el('span', '', lines[1] || commit.author));
        metaRow.appendChild(el('span', 'blk-muted', lines[2] || commit.date));
        metaRow.appendChild(button(commit.short || commit.hash.slice(0, 7), function () {
          if (navigator.clipboard) navigator.clipboard.writeText(commit.hash).then(function () { toast('已复制 ' + commit.hash); });
        }, { icon: 'copy', className: 'blk-btn-ghost blk-btn-small git-hash-btn', title: '复制完整哈希' }));

        if (!isDirectory && opts && opts.returnToSingle) {
          metaRow.appendChild(button('返回单文件', function () {
            openFileCommit(commit, null, { openDetail: false });
          }, { icon: 'chevronLeft', className: 'blk-btn-ghost blk-btn-small git-file-back-single-btn' }));
        }
        card.appendChild(metaRow);

        var startMd = attachCommitBodyMarkdown(card, rest, function (node) {
          return !disposed && detail.__commit === asked && detail.contains(node);
        });

        var allFiles = res.files || [];
        var dirPrefix = (isDirectory && relPath) ? (relPath.replace(/\/+$/, '') + '/') : '';
        var scopeOnlyDir = Boolean(isDirectory && dirPrefix);
        var listEl = el('div', 'git-commit-files');
        var diffs = el('div', 'git-commit-diffs');
        var selectedFile = null;
        var fileDiffs = {};
        var wholeDiffText = at === -1 ? '' : res.diff.slice(at + 1);

        function visibleFiles() {
          if (!scopeOnlyDir || !dirPrefix) return allFiles;
          return allFiles.filter(function (f) {
            return f.path.indexOf(dirPrefix) === 0 || f.path === relPath || (f.from && f.from.indexOf(dirPrefix) === 0);
          });
        }

        function loadSingleFileDiff(f) {
          if (!res.diffOmitted) return Promise.resolve(fileDiff(wholeDiffText, f.path));
          if (!fileDiffs[f.path]) {
            fileDiffs[f.path] = c.get('/api/git/show-file', {
              path: status.root, commit: commit.hash, file: f.path, from: f.from || undefined, paneId: target.paneId,
            }).then(function (d) { return d.diff; });
          }
          return fileDiffs[f.path];
        }

        function drawFiles() {
          var files = visibleFiles();
          listEl.replaceChildren();
          if (allFiles.length) {
            var listHead = el('div', 'git-group-head');
            listHead.append(el('span', '', scopeOnlyDir ? '本目录改动的文件' : '改动的文件'), el('span', 'blk-pill', String(files.length)));
            if (isDirectory && dirPrefix) {
              var scopedCount = allFiles.filter(function (f) {
                return f.path.indexOf(dirPrefix) === 0 || f.path === relPath || (f.from && f.from.indexOf(dirPrefix) === 0);
              }).length;
              listHead.appendChild(button(
                scopeOnlyDir ? ('全部文件 (' + allFiles.length + ')') : ('仅看此目录 (' + scopedCount + ')'),
                function () {
                  scopeOnlyDir = !scopeOnlyDir;
                  selectedFile = null;
                  drawFiles();
                },
                { className: 'blk-btn-ghost blk-btn-small' }
              ));
            }
            listHead.append(layoutToggle(function () {
              if (selectedFile) showSingleFile(selectedFile);
              else drawAllDiffs(files);
            }), wrapToggle());
            listEl.appendChild(listHead);

            var rowsBox = el('div', 'git-commit-file-list');
            rowsBox.setAttribute('role', 'listbox');
            files.slice(0, FILE_LIST_SHOWN).forEach(function (file) {
              var row = el('div', 'git-file' + (selectedFile === file ? ' is-active' : ''));
              row.setAttribute('role', 'option');
              row.setAttribute('aria-selected', String(selectedFile === file));
              var badge = el('span', 'git-badge git-badge-' + file.status.toLowerCase(), file.status);
              var p = splitPath(file.path);
              var name = el('span', 'git-file-name');
              name.appendChild(el('span', 'git-file-base', p.name));
              if (p.dir) name.appendChild(el('span', 'git-file-dir', p.dir.replace(/\/$/, '')));
              var stats = el('span', 'blk-diff-stats git-file-stats');
              if (file.binary) stats.appendChild(el('span', 'blk-muted', '二进制'));
              else stats.append(el('span', 'is-add', '+' + file.added), el('span', 'is-del', '−' + file.removed));
              row.append(badge, name, stats);
              row.addEventListener('click', function () { showSingleFile(file); });
              rowsBox.appendChild(row);
            });
            listEl.appendChild(rowsBox);
          }
          if (selectedFile) showSingleFile(selectedFile);
          else drawAllDiffs(files);
        }

        function drawAllDiffs(files) {
          selectedFile = null;
          disposePreviews(diffs);
          if (!res.diffOmitted && (!scopeOnlyDir || !dirPrefix)) {
            ui.renderDiffInto(diffs, wholeDiffText, {
              maxLines: INLINE_DIFF_LINES,
              layout: effectiveDiffLayout(),
              emptyTitle: '没有文本改动',
              emptyText: '这个范围只改了二进制文件或文件权限。',
            });
            return;
          }
          diffs.replaceChildren();
          if (!files.length) {
            diffs.appendChild(ui.emptyState('changes', '这个目录在此提交没有文件改动', ''));
            return;
          }
          files.slice(0, 40).forEach(function (file) {
            var sec = el('section', 'blk-diff-filebox git-lazy-file');
            var head = el('button', 'blk-diff-filehead');
            head.type = 'button';
            head.appendChild(el('span', 'blk-diff-filename', file.path));
            head.addEventListener('click', function () { showSingleFile(file); });
            var body = el('div', 'git-lazy-body');
            body.appendChild(ui.spinnerLine('读取差异'));
            sec.append(head, body);
            diffs.appendChild(sec);
            loadSingleFileDiff(file).then(function (txt) {
              if (disposed || detail.__commit !== asked) return;
              ui.renderDiffInto(body, txt, {
                fileHeaders: false, fileName: file.path, maxLines: LAZY_DIFF_LINES, layout: effectiveDiffLayout(),
                emptyTitle: '没有文本差异', emptyText: '只改了文件名或权限。',
              });
            }, function (err) {
              if (!disposed && detail.__commit === asked) body.replaceChildren(ui.errorBox(err));
            });
          });
        }

        function showSingleFile(file) {
          selectedFile = file;
          disposePreviews(diffs);
          var fileKey = commit.hash + '\u0000' + file.path;
          var versions = {
            before: file.status === 'A' ? null : { rev: commit.hash + '^', path: file.from || file.path },
            after: file.status === 'D' ? null : { rev: commit.hash, path: file.path },
          };
          var mode = modeFor(file.binary, fileKey);
          var side = sideFor(versions);
          var barEl = el('div', 'git-commit-file-bar' + (mode === 'diff' ? ' is-diff' : ''));
          var p = splitPath(file.path);
          var title = el('div', 'git-diff-title');
          title.appendChild(el('strong', '', p.name));
          if (p.dir) title.appendChild(el('span', 'blk-muted', p.dir.replace(/\/$/, '')));
          barEl.append(
            button('全部文件', function () { selectedFile = null; drawFiles(); }, { icon: 'chevronLeft', className: 'blk-btn-ghost blk-btn-small' }),
            title,
            viewSwitch(versions, mode, side, fileKey, function () { showSingleFile(file); })
          );
          if (mode === 'preview') {
            var preview = el('div', 'git-preview');
            diffs.replaceChildren(barEl, preview);
            versionHelpers.renderVersion(preview, versions[side]);
            return;
          }
          var one = el('div', 'git-commit-file-diff');
          one.appendChild(ui.spinnerLine('读取差异'));
          diffs.replaceChildren(barEl, one);
          loadSingleFileDiff(file).then(function (txt) {
            if (disposed || detail.__commit !== asked) return;
            ui.renderDiffInto(one, txt, {
              fileHeaders: false, fileName: file.path, layout: effectiveDiffLayout(),
              emptyTitle: '没有文本差异', emptyText: file.binary ? '这是二进制文件，切到“预览”查看。' : '只改了文件名或权限。',
            });
          }, function (err) {
            if (!disposed && detail.__commit === asked) one.replaceChildren(ui.errorBox(err));
          });
        }

        detail.replaceChildren(buildMobileDetailBar(((commit.short ? commit.short + ' ' : '') + subject).trim()), card, listEl, diffs);
        drawFiles();
        if (startMd) startMd();
        detail.scrollTop = 0;
      }).catch(function (err) {
        if (!disposed && detail.__commit === asked) {
          detail.replaceChildren(buildMobileDetailBar(commitTitle.trim()), ui.errorBox(err));
        }
      });
    }

    function openFileCompare(baseSel, headSel, opts) {
      if (!activeDetailEl || !status) return;
      if (opts && opts.openDetail) openMobileDetail('返回列表');
      activeDetailKey = 'compare';
      stopLazyDiffs();
      var detail = activeDetailEl;
      var asked = {};
      detail.__commit = asked;
      detail.__openCommit = null;
      disposePreviews(detail);

      var baseHash = baseSel.hash;
      var headHash = headSel.hash;
      var compareTitle = '版本对比 ' + baseHash.slice(0, 7) + ' .. ' + headHash.slice(0, 7);
      detail.replaceChildren(buildMobileDetailBar(compareTitle), ui.spinnerLine('对比两个版本'));

      if (isDirectory) {
        c.get('/api/git/compare', { path: status.root, base: baseHash, head: headHash, paneId: target.paneId }).then(function (res) {
          if (disposed || detail.__commit !== asked) return;
          var dirPrefix = relPath ? (relPath.replace(/\/+$/, '') + '/') : '';
          var files = (res.files || []).filter(function (f) {
            return !dirPrefix || f.path.indexOf(dirPrefix) === 0 || f.path === relPath || (f.from && f.from.indexOf(dirPrefix) === 0);
          });
          var card = el('header', 'git-commit-card git-compare-card');
          card.appendChild(el('h3', '', compareTitle));
          var actions = el('div', 'git-commit-meta');
          actions.append(
            el('span', 'blk-muted', '本目录共 ' + files.length + ' 个改动文件'),
            button('交换方向', function () {
              var tmp = compareBase; compareBase = compareHead; compareHead = tmp;
              renderFileHistory(true);
            }, { icon: 'compare', className: 'blk-btn-ghost blk-btn-small' }),
            button('退出对比', toggleCompareMode, { icon: 'close', className: 'blk-btn-ghost blk-btn-small' })
          );
          card.appendChild(actions);
          var diffBox = el('div', 'git-commit-diffs');
          detail.replaceChildren(buildMobileDetailBar(compareTitle), card, diffBox);
          if (!files.length) {
            diffBox.appendChild(ui.emptyState('changes', '这两个版本间本目录没有改动', ''));
            return;
          }
          files.slice(0, 40).forEach(function (file) {
            var sec = el('section', 'blk-diff-filebox git-lazy-file');
            var head = el('div', 'blk-diff-filehead');
            head.appendChild(el('span', 'blk-diff-filename', file.path));
            var body = el('div', 'git-lazy-body');
            sec.append(head, body);
            diffBox.appendChild(sec);
            if (!res.diffOmitted) {
              ui.renderDiffInto(body, fileDiff(res.diff, file.path), { fileHeaders: false, fileName: file.path, layout: effectiveDiffLayout() });
            } else {
              body.appendChild(ui.spinnerLine('读取差异'));
              c.get('/api/git/compare-file', {
                path: status.root, base: baseHash, head: headHash, file: file.path, from: file.from || undefined, paneId: target.paneId,
              }).then(function (d) {
                if (!disposed && detail.__commit === asked) {
                  ui.renderDiffInto(body, d.diff, { fileHeaders: false, fileName: file.path, layout: effectiveDiffLayout() });
                }
              });
            }
          });
        }).catch(function (err) {
          if (!disposed && detail.__commit === asked) detail.replaceChildren(buildMobileDetailBar(compareTitle), ui.errorBox(err));
        });
        return;
      }

      var headFile = headSel.filePath || relPath;
      var baseFile = baseSel.filePath || relPath;
      var fromFile = baseFile && baseFile !== headFile ? baseFile : undefined;
      var cacheKey = 'cmp:' + baseHash + '..' + headHash + ':' + headFile + ':' + (fromFile || '');

      function renderCompareResult(res) {
        if (disposed || detail.__commit !== asked) return;
        var card = el('header', 'git-commit-card git-compare-card');
        card.appendChild(el('h3', '', compareTitle));
        var actions = el('div', 'git-commit-meta');
        actions.append(
          button('交换方向', function () {
            var tmp = compareBase; compareBase = compareHead; compareHead = tmp;
            renderFileHistory(true);
          }, { icon: 'compare', className: 'blk-btn-ghost blk-btn-small' }),
          button('退出对比', toggleCompareMode, { icon: 'close', className: 'blk-btn-ghost blk-btn-small' })
        );
        card.appendChild(actions);

        var fileKey = 'compare:' + baseHash + '..' + headHash + ':' + headFile;
        var diffText = (res && res.diff) || '';
        var binary = isBinaryDiff(diffText);
        var mode = modeFor(binary, fileKey);
        var versions = {
          before: baseFile ? { rev: baseHash, path: baseFile } : null,
          after: headFile ? { rev: headHash, path: headFile } : null,
        };
        var side = sideFor(versions);

        var barEl = el('div', 'git-commit-file-bar' + (mode === 'diff' ? ' is-diff' : ''));
        var p = splitPath(headFile);
        var title = el('div', 'git-diff-title');
        title.appendChild(el('strong', '', p.name));
        if (fromFile) title.appendChild(el('span', 'blk-muted', fromFile + ' → ' + headFile));
        else if (p.dir) title.appendChild(el('span', 'blk-muted', p.dir.replace(/\/$/, '')));
        barEl.append(title, viewSwitch(versions, mode, side, fileKey, function () {
          renderCompareResult(res);
        }, { before: 'A 版 (' + baseHash.slice(0, 7) + ')', after: 'B 版 (' + headHash.slice(0, 7) + ')' }));

        var wrap = el('div', 'git-commit-diffs');
        if (mode === 'preview') {
          var preview = el('div', 'git-preview');
          wrap.append(barEl, preview);
          detail.replaceChildren(buildMobileDetailBar(compareTitle), card, wrap);
          versionHelpers.renderVersion(preview, versions[side]);
        } else {
          var diffEl = el('div', 'git-commit-file-diff');
          wrap.append(barEl, diffEl);
          detail.replaceChildren(buildMobileDetailBar(compareTitle), card, wrap);
          ui.renderDiffInto(diffEl, diffText, {
            fileHeaders: false,
            fileName: headFile,
            layout: effectiveDiffLayout(),
            emptyTitle: '两个版本间该文件没有差异',
            emptyText: binary ? '这是二进制文件，切到“预览”查看。' : '这两个版本文件内容完全一致。',
          });
        }
        detail.scrollTop = 0;
      }

      var cached = lru.get(cacheKey);
      if (cached) {
        renderCompareResult(cached);
        return;
      }
      c.get('/api/git/compare-file', {
        path: status.root,
        base: baseHash,
        head: headHash,
        file: headFile,
        from: fromFile,
        paneId: target.paneId,
      }).then(function (res) {
        if (disposed || detail.__commit !== asked) return;
        lru.set(cacheKey, res);
        renderCompareResult(res);
      }).catch(function (err) {
        if (!disposed && detail.__commit === asked) {
          detail.replaceChildren(buildMobileDetailBar(compareTitle), ui.errorBox(err));
        }
      });
    }

    function buildTimelineCommitRow(commit, rowIndex) {
      var isHead = Boolean(status && status.head && status.head.fullHash === commit.hash)
        || (Array.isArray(commit.refs) && commit.refs.some(function (r) { return r === 'HEAD' || r.indexOf('HEAD -> ') === 0; }));
      var line = el('div', 'git-log-row has-commit git-file-timeline-row' + (isHead ? ' is-head' : ''));
      line.dataset.hash = commit.hash;
      line.dataset.filePath = commit.filePath || relPath;
      line.setAttribute('role', 'option');
      line.id = api.id + '-file-commit-' + commit.hash;

      var isSelected = compareMode
        ? ((compareBase && compareBase.hash === commit.hash) || (compareHead && compareHead.hash === commit.hash))
        : (activeDetailKey === 'commit:' + commit.hash);
      if (isSelected) line.classList.add('is-active');
      if (compareMode && compareBase && compareBase.hash === commit.hash) line.classList.add('is-compare-base');
      if (compareMode && compareHead && compareHead.hash === commit.hash) line.classList.add('is-compare-head');
      line.setAttribute('aria-selected', String(!!isSelected));
      line.dataset.searchText = [commit.subject, commit.author, commit.short, commit.hash, commit.filePath, commit.previousPath].concat(commit.refs || []).filter(Boolean).join(' ');

      var rail = el('span', 'git-file-timeline-rail');
      rail.setAttribute('aria-hidden', 'true');
      var dot = el('span', 'git-file-timeline-dot' + (isHead ? ' is-head' : '') + (commit.previousPath ? ' is-rename' : ''));
      rail.appendChild(dot);

      var content = el('div', 'git-file-timeline-main');
      var topLine = el('div', 'git-file-timeline-top');
      if (!isDirectory && commit.fileStatus) {
        var stCode = commit.fileStatus.charAt(0).toUpperCase();
        var badge = el('span', 'git-badge git-badge-' + stCode.toLowerCase(), stCode);
        badge.title = STATUS_LABEL[stCode] || stCode;
        topLine.appendChild(badge);
      }
      var subjectEl = el('span', 'git-subject', commit.subject || '');
      subjectEl.title = commit.subject || '';
      topLine.appendChild(subjectEl);

      var entries = summarizeCommitRefs(commit.refs || [], status);
      if (entries.length) {
        var labels = el('span', 'git-log-labels');
        labels.appendChild(renderRefBadgeElement(entries[0], false));
        if (entries.length > 1) {
          labels.appendChild(el('span', 'blk-pill git-ref-extra-pill', '+' + (entries.length - 1)));
        }
        topLine.appendChild(labels);
      }

      var subLine = el('div', 'git-file-timeline-sub');
      var meta = el('span', 'git-log-meta');
      meta.append(
        el('span', 'git-hash', commit.short || commit.hash.slice(0, 7)),
        el('span', 'git-log-author', commit.author || ''),
        el('span', '', commit.date || '')
      );
      subLine.appendChild(meta);
      if (commit.previousPath) {
        var prevParts = splitPath(commit.previousPath);
        var renameTag = el('span', 'git-file-rename-tag', '重命名自 ' + prevParts.name);
        renameTag.title = commit.previousPath + ' → ' + (commit.filePath || relPath);
        subLine.appendChild(renameTag);
      }

      content.append(topLine, subLine);
      line.append(rail, content);

      line.addEventListener('click', function () {
        clearTimeout(navDebounceTimer);
        if (compareMode) {
          var picked = { hash: commit.hash, filePath: commit.filePath || relPath };
          if (!compareBase) { compareBase = picked; renderFileHistory(true); return; }
          if (!compareHead) { compareHead = picked; renderFileHistory(true); return; }
          compareBase = picked;
          compareHead = null;
          renderFileHistory(true);
          return;
        }
        openFileCommit(commit, line, { openDetail: true });
      });

      timelineRows.push(line);
      return line;
    }

    function buildWorktreeRow() {
      var wc = status && status.worktreeChange;
      if (!wc) return null;
      var line = el('div', 'git-log-row has-commit git-file-timeline-row git-worktree-row');
      line.dataset.worktree = '1';
      line.setAttribute('role', 'option');
      var isSelected = !compareMode && activeDetailKey === 'worktree';
      line.classList.toggle('is-active', isSelected);
      line.setAttribute('aria-selected', String(isSelected));

      var rail = el('span', 'git-file-timeline-rail');
      rail.setAttribute('aria-hidden', 'true');
      rail.appendChild(el('span', 'git-file-timeline-dot is-worktree'));

      var code = wc.conflicted ? '!' : (wc.untracked ? '?' : (wc.unstaged ? wc.worktree : wc.index));
      var badgeKey = wc.conflicted ? 'u' : (code === '?' ? 'u' : String(code || 'M').toLowerCase());
      var badge = el('span', 'git-badge git-badge-' + badgeKey, code || 'M');
      var stateLabel = wc.staged && wc.unstaged ? '已暂存 / 工作区' : wc.staged ? '已暂存' : wc.untracked ? '未跟踪' : '工作区';

      var content = el('div', 'git-file-timeline-main');
      var topLine = el('div', 'git-file-timeline-top');
      topLine.append(badge, el('span', 'git-subject', '当前未提交改动'), el('span', 'blk-pill', stateLabel));
      var subLine = el('div', 'git-file-timeline-sub');
      subLine.appendChild(el('span', 'blk-muted', wc.path));
      content.append(topLine, subLine);
      line.append(rail, content);

      line.addEventListener('click', function () {
        clearTimeout(navDebounceTimer);
        if (compareMode) return;
        openWorktreeDetail({ openDetail: true });
      });
      timelineRows.push(line);
      return line;
    }

    function renderFileHistory(force) {
      if (disposed || !status) return;
      var previousLog = historyView.querySelector('.git-log');
      var listTop = previousLog ? previousLog.scrollTop : 0;

      var logPane = el('div', 'git-log-pane');
      var log = el('div', 'git-log');
      log.setAttribute('role', 'listbox');
      log.setAttribute('aria-label', '文件提交历史');
      log.tabIndex = 0;
      logPane.appendChild(log);

      var stickyHeader = el('div', 'git-history-sticky-head');
      if (historyServerSearch) {
        var scopeBanner = el('div', 'git-log-scope-bar');
        scopeBanner.appendChild(el('span', 'git-log-anchor-label', '搜索：' + historyServerSearch));
        scopeBanner.appendChild(button('重置', function () {
          historyServerSearch = '';
          historyFilterText = '';
          syncControls();
          historySig = '';
          load(true);
        }, { className: 'blk-btn-ghost blk-btn-small' }));
        stickyHeader.appendChild(scopeBanner);
      }

      if (historySearchOpen) {
        var searchBar = el('div', 'git-log-search');
        var searchInp = el('input', 'blk-input git-log-search-input');
        searchInp.placeholder = '搜索提交、作者或哈希';
        searchInp.value = historyFilterText || historyServerSearch || '';
        searchInp.addEventListener('input', function () {
          historyFilterText = searchInp.value;
          applyClientSearchFilter();
        });
        searchInp.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
            e.preventDefault();
            historyServerSearch = searchInp.value.trim();
            historyFilterText = '';
            syncControls();
            historySig = '';
            load(true);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            toggleLogSearch();
          }
        });
        searchBar.append(searchInp, iconButton('close', '关闭搜索', toggleLogSearch, 'blk-btn-small'));
        stickyHeader.appendChild(searchBar);
      }

      if (compareMode) {
        var cmpBar = el('div', 'git-compare-bar');
        var cmpText = !compareBase ? '对比模式：点击选择起点提交 (A)'
          : !compareHead ? '已选 A=' + compareBase.hash.slice(0, 7) + ' · 请选择终点提交 (B)'
            : '正在对比 ' + compareBase.hash.slice(0, 7) + ' .. ' + compareHead.hash.slice(0, 7);
        cmpBar.appendChild(el('span', 'git-compare-label', cmpText));
        if (compareBase && compareHead) {
          cmpBar.appendChild(button('交换', function () {
            var tmp = compareBase; compareBase = compareHead; compareHead = tmp;
            renderFileHistory(true);
          }, { className: 'blk-btn-ghost blk-btn-small' }));
        }
        cmpBar.appendChild(button('退出', toggleCompareMode, { className: 'blk-btn-ghost blk-btn-small' }));
        stickyHeader.appendChild(cmpBar);
      }

      if (stickyHeader.childElementCount > 0) log.appendChild(stickyHeader);

      timelineRows = [];
      var wtRow = (!isDirectory && status.worktreeChange && !historyFilterText && !historyServerSearch)
        ? buildWorktreeRow()
        : null;
      if (wtRow) log.appendChild(wtRow);

      loadedCommits.forEach(function (commit, idx) {
        log.appendChild(buildTimelineCommitRow(commit, idx));
      });

      if (!wtRow && !loadedCommits.length) {
        log.appendChild(ui.emptyState('commit', historyServerSearch ? '没有找到匹配的提交' : '还没有提交记录', ''));
      } else if (wtRow && !loadedCommits.length && status.untracked) {
        var noteBox = el('div', 'git-file-untracked-note');
        noteBox.append(
          el('span', 'blk-muted', '尚未产生提交记录'),
          button('打开所在仓库 Git', openRepoGit, { icon: 'git', className: 'blk-btn-ghost blk-btn-small' })
        );
        log.appendChild(noteBox);
      }

      var moreBtn = null;
      function syncMoreBtn() {
        if (moreBtn) { moreBtn.remove(); moreBtn = null; }
        if (!hasMore) return;
        moreBtn = button('加载更多', function () {
          var done = ui.busy(moreBtn, '加载中');
          c.get('/api/git/file-history', {
            path: status.root,
            file: relPath || undefined,
            isDirectory: isDirectory ? '1' : '0',
            paneId: target.paneId,
            limit: PAGE_SIZE,
            skip: nextSkip,
            search: historyServerSearch || undefined,
          }).then(function (moreData) {
            done();
            if (disposed) return;
            var added = (moreData && moreData.rows ? moreData.rows : []).map(function (r) { return r.commit; }).filter(Boolean);
            var startIdx = loadedCommits.length;
            loadedCommits = loadedCommits.concat(added);
            hasMore = Boolean(moreData && moreData.hasMore);
            nextSkip = (moreData && moreData.nextSkip != null) ? moreData.nextSkip : loadedCommits.length;
            var insertBefore = moreBtn;
            added.forEach(function (commit, offset) {
              var rowEl = buildTimelineCommitRow(commit, startIdx + offset);
              if (insertBefore && insertBefore.parentNode === log) log.insertBefore(rowEl, insertBefore);
              else log.appendChild(rowEl);
            });
            syncMoreBtn();
            applyClientSearchFilter();
          }).catch(function (err) {
            done();
            toast(errorText(err), { error: true });
          });
        }, { className: 'blk-btn-ghost blk-btn-small git-more' });
        log.appendChild(moreBtn);
      }
      syncMoreBtn();

      function applyClientSearchFilter() {
        var q = String(historyFilterText || '').trim().toLowerCase();
        var markQ = String(historyFilterText || historyServerSearch || '').trim();
        timelineRows.forEach(function (rowEl) {
          if (rowEl.dataset.worktree === '1') {
            rowEl.hidden = !!q;
            return;
          }
          rowEl.hidden = q ? (rowEl.dataset.searchText || '').toLowerCase().indexOf(q) === -1 : false;
          if (!rowEl.hidden) {
            setHighlightedText(rowEl.querySelector('.git-subject'), markQ);
            setHighlightedText(rowEl.querySelector('.git-hash'), markQ);
          }
        });
      }

      log.addEventListener('keydown', function (e) {
        if (document.activeElement !== log.querySelector('.git-log-search-input') && !e.ctrlKey && !e.metaKey && !e.altKey) {
          if (e.key === '/') {
            e.preventDefault();
            if (!historySearchOpen) toggleLogSearch();
            return;
          }
        }
        var visibleRows = timelineRows.filter(function (r) { return !r.hidden; });
        if (!visibleRows.length) return;
        var idx = visibleRows.findIndex(function (r) { return r.classList.contains('is-active'); });
        var nextRow = null;
        if (e.key === 'ArrowDown' || e.key === 'j') nextRow = visibleRows[Math.min(visibleRows.length - 1, idx + 1)];
        else if (e.key === 'ArrowUp' || e.key === 'k') nextRow = visibleRows[Math.max(0, idx - 1)];
        if (!nextRow) return;
        e.preventDefault();
        markTimelineSelection(function (r) { return r === nextRow; });
        if (typeof nextRow.scrollIntoView === 'function') nextRow.scrollIntoView({ block: 'nearest' });
        clearTimeout(navDebounceTimer);
        navDebounceTimer = setTimeout(function () {
          if (disposed) return;
          if (nextRow.dataset.worktree === '1') openWorktreeDetail({ openDetail: false });
          else {
            var cObj = loadedCommits.find(function (cItem) { return cItem.hash === nextRow.dataset.hash; });
            if (cObj) openFileCommit(cObj, nextRow, { openDetail: false });
          }
        }, 60);
      });

      var previousDetail = historyView.querySelector('.git-log-detail');
      var detail = previousDetail || el('div', 'git-log-detail');
      if (!previousDetail) detail.appendChild(ui.emptyState('commit', '选择一个版本查看详情', ''));
      activeDetailEl = detail;

      historyView.replaceChildren(logPane, historyGrip, detail);
      applyClientSearchFilter();
      log.scrollTop = listTop;

      if (compareMode && compareBase && compareHead) {
        openFileCompare(compareBase, compareHead, { openDetail: true });
        return;
      }

      if (pendingCommit) {
        var reqHash = pendingCommit;
        pendingCommit = null;
        var reqCommit = loadedCommits.find(function (cItem) { return cItem.hash === reqHash; });
        var reqRow = reqCommit ? timelineRows.find(function (r) { return r.dataset.hash === reqHash; }) : null;
        if (reqCommit) openFileCommit(reqCommit, reqRow, { openDetail: canUseDetailBackStack() });
        return;
      }

      if (activeDetailKey === 'worktree') {
        if (status.worktreeChange) {
          if (force) openWorktreeDetail({ openDetail: false });
          return;
        }
        activeDetailKey = null;
      } else if (activeDetailKey && activeDetailKey.indexOf('commit:') === 0) {
        var curHash = activeDetailKey.slice(7);
        var curCommit = loadedCommits.find(function (cItem) { return cItem.hash === curHash; });
        if (curCommit) {
          if (force) openFileCommit(curCommit, timelineRows.find(function (r) { return r.dataset.hash === curHash; }) || null, { openDetail: false });
          return;
        }
      }

      if (!isMobileMode() && !compareMode) {
        if (wtRow) openWorktreeDetail({ openDetail: false });
        else if (loadedCommits.length) {
          var firstCommit = loadedCommits[0];
          openFileCommit(firstCommit, timelineRows.find(function (r) { return r.dataset.hash === firstCommit.hash; }) || null, { openDetail: false });
        }
      }
    }

    function syncHistoryOrEmptyState() {
      if (!status) return;
      if (!isDirectory && status.ignored && !loadedCommits.length && !historyServerSearch) {
        historyView.hidden = true;
        stateBox.hidden = false;
        var igBox = ui.emptyState('history', '该文件已被 .gitignore 忽略', '被忽略的文件没有 Git 提交历史。');
        igBox.appendChild(button('打开所在仓库 Git', openRepoGit, { icon: 'git', className: 'blk-btn-small' }));
        igBox.appendChild(button('打开原文件', function () {
          if (window.FilePreview) FilePreview.openFile(currentDiskPath(), null);
        }, { icon: 'file', className: 'blk-btn-ghost blk-btn-small' }));
        stateBox.replaceChildren(igBox);
        return;
      }
      if (!isDirectory && status.untracked && !status.worktreeChange && !loadedCommits.length && !historyServerSearch) {
        historyView.hidden = true;
        stateBox.hidden = false;
        var utBox = ui.emptyState('history', '该文件尚未被 Git 跟踪', '还没有产生提交历史。');
        utBox.appendChild(button('打开所在仓库 Git', openRepoGit, { icon: 'git', className: 'blk-btn-small' }));
        stateBox.replaceChildren(utBox);
        return;
      }
      if (!loadedCommits.length && !status.worktreeChange && !historySearchOpen && !historyServerSearch) {
        historyView.hidden = true;
        stateBox.hidden = false;
        var emptyBox = ui.emptyState('history', isDirectory ? '该目录还没有提交记录' : '该文件还没有提交记录', '');
        emptyBox.appendChild(button('打开所在仓库 Git', openRepoGit, { icon: 'git', className: 'blk-btn-small' }));
        stateBox.replaceChildren(emptyBox);
        return;
      }
      stateBox.hidden = true;
      historyView.hidden = false;
    }

    function load(force) {
      if (disposed) return Promise.resolve();
      if (loading && loading.writes === writes) {
        if (force) loading.force = true;
        return loading.promise;
      }
      if (loading) return loading.promise.then(function () { return load(force); });
      var entry = { writes: writes, force: !!force, promise: null };
      loading = entry;

      var limit = Math.max(PAGE_SIZE, loadedCommits.length || PAGE_SIZE);
      var query = {
        path: target.path,
        file: target.file || undefined,
        isDirectory: isDirectory ? '1' : '0',
        paneId: target.paneId,
        limit: limit,
        skip: 0,
        search: historyServerSearch || undefined,
      };
      entry.promise = c.get('/api/git/file-history', query).then(function (data) {
        if (disposed) return;
        force = entry.force;
        refreshFailedFor('status', null);
        status = data;
        relPath = data.file != null ? data.file : relPath;
        isDirectory = !!data.isDirectory;

        var canonicalDisk = relPath ? (data.root.replace(/\/$/, '') + '/' + relPath) : data.root;
        if (canonicalDisk !== filePath || target.path !== data.root) {
          if (api.yieldToTwin({ path: data.root, filePath: canonicalDisk })) return;
          filePath = canonicalDisk;
          target = {
            path: data.root,
            file: relPath || undefined,
            isDirectory: isDirectory ? '1' : '0',
            paneId: target.paneId,
          };
          api.setParams({
            path: data.root,
            filePath: canonicalDisk,
            relPath: relPath,
            isDirectory: isDirectory,
          });
        } else if (target.file !== (relPath || undefined)) {
          target.file = relPath || undefined;
          api.setParams({ relPath: relPath, isDirectory: isDirectory });
        }

        renderFileContextBar();
        syncAllGitTitles();
        syncControls();

        var nextCommits = (data.rows || []).map(function (r) { return r.commit; }).filter(Boolean);
        var sig = JSON.stringify([
          data.root, data.file, data.branch, data.detached, data.head && data.head.fullHash,
          data.tracked, data.ignored, data.untracked, data.worktreeChange, nextCommits, data.hasMore, historyServerSearch,
        ]);
        var changed = sig !== historySig;
        if (changed || force) {
          loadedCommits = nextCommits;
          hasMore = !!data.hasMore;
          nextSkip = data.nextSkip != null ? data.nextSkip : loadedCommits.length;
          historySig = sig;
        }

        if (activeTab === 'blame' && !isDirectory) {
          stateBox.hidden = true;
          historyView.hidden = true;
          blameContainer.hidden = false;
          if (!blameState.rev) {
            blameState = { rev: defaultBlameRev(), file: relPath, label: '', targetLine: null, stack: [] };
          }
          if (force || !blameViewInstance) loadBlame();
        } else {
          blameContainer.hidden = true;
          syncHistoryOrEmptyState();
          if (!historyView.hidden && (changed || force || !historyView.querySelector('.git-log'))) {
            renderFileHistory(force);
          }
        }
      }).catch(function (err) {
        if (disposed) return;
        if (status) {
          refreshFailedFor('status', err);
          return;
        }
        stateBox.hidden = false;
        historyView.hidden = true;
        blameContainer.hidden = true;
        var notRepo = err && err.message === 'not_a_git_repository';
        var unsupported = err && err.status === 404 && !notRepo;
        var box;
        if (notRepo) {
          box = ui.emptyState('git', '所在目录不是 Git 仓库', '');
          box.appendChild(button('重新检测', function () { load(true); }, { icon: 'refresh', className: 'blk-btn-small' }));
        } else if (unsupported) {
          box = ui.emptyState('history', '该节点暂不支持单文件历史', '请升级节点版本或打开所在仓库 Git');
          box.appendChild(button('打开所在仓库 Git', openRepoGit, { icon: 'git', className: 'blk-btn-small' }));
        } else {
          box = ui.errorBox(err);
          box.appendChild(button('重试', function () { load(true); }, { icon: 'refresh', className: 'blk-btn-small' }));
        }
        stateBox.replaceChildren(box);
      }).finally(function () {
        if (loading === entry) loading = null;
      });
      return entry.promise;
    }

    function fileDockMoreEntries() {
      return [
        { icon: 'file', label: '打开磁盘文件', run: function () {
          if (window.FilePreview) FilePreview.openFile(currentDiskPath(), null);
        } },
        { icon: 'git', label: '打开所在仓库 Git', run: openRepoGit },
        { icon: 'copy', label: '复制相对路径', isDisabled: function () { return !relPath; }, run: function () {
          if (relPath && navigator.clipboard) {
            navigator.clipboard.writeText(relPath).then(function () { toast('已复制 ' + relPath); });
          }
        } },
        { icon: 'refresh', label: '刷新', run: function () { lru.clear(); load(true); } },
      ];
    }

    function poll() {
      if (api.isVisible() && document.visibilityState === 'visible' && activeTab === 'history' && !mobileDetailOpen) {
        load(false);
      }
    }
    var pollTimer = setInterval(poll, 15000);
    function onFocus() {
      if (api.isVisible()) load(false);
    }
    function onWriteCompleted() {
      lru.clear();
      if (api.isVisible()) load(true);
    }
    window.addEventListener('focus', onFocus);
    window.addEventListener('git-write-completed', onWriteCompleted);

    var firstLoad = null;
    if (api.restored) {
      firstLoad = setTimeout(function () {
        firstLoad = null;
        load(true);
      }, RESTORED_LOAD_DELAY_MS);
    } else {
      load(true);
    }

    return {
      el: root,
      toolbar: right,
      dockMenuTitle: '文件历史操作',
      dockMenuItems: fileDockMoreEntries,
      onShow: function () {
        syncMobileLayout();
        syncMobileBackStack();
        if (!firstLoad) load(false);
      },
      onHide: function (opts) {
        var hideOpts = { fromPopstate: false };
        if (opts && opts.syncHistory === false) hideOpts.syncHistory = false;
        clearDetailBackStack(hideOpts);
      },
      update: function (params) {
        if (params && params.fileTab === 'blame' && !isDirectory) {
          showFileTab('blame');
          return;
        }
        if (params && params.commit) {
          pendingCommit = params.commit;
          showFileTab('history');
          load(false);
          return;
        }
        if (params && params.fileTab === 'history') {
          showFileTab('history');
          if (!firstLoad) load(false);
          return;
        }
        if (!firstLoad) load(false);
      },
      dispose: function () {
        disposed = true;
        openGitBlocks = openGitBlocks.filter(function (item) { return item !== blockEntry; });
        syncAllGitTitles();
        clearInterval(pollTimer);
        clearTimeout(firstLoad);
        clearTimeout(navDebounceTimer);
        if (historyResize) historyResize.disconnect();
        closeMobileDetail({ syncHistory: false });
        window.removeEventListener('resize', syncMobileLayout);
        window.removeEventListener('anymux:mobile-viewport-changed', syncMobileLayout);
        window.removeEventListener('focus', onFocus);
        window.removeEventListener('git-write-completed', onWriteCompleted);
        stopLazyDiffs();
        disposeBlameView();
        disposePreviews(root);
      },
    };
  }

  function gitBlock(api) {
    if (api && api.params && api.params.filePath) {
      return createFileHistoryBlock(api);
    }
    var c = ui.client(api.serverId);
    var target = { path: api.params.path || '.', paneId: api.params.paneId || undefined };
    var savedCommit = api.params.commit || null;
    var pendingCommit = savedCommit;
    var historyAnchor = null;

    function resolveDraftScope(prev) {
      var serverId = api.serverId || (prev && prev.serverId) || 'local';
      var instanceId = prev && prev.instanceId ? prev.instanceId : '';
      var windowId = prev && prev.windowId ? prev.windowId : '';
      if (!instanceId || !windowId) {
        var ctx = window.FilePreview && FilePreview.blockDock && typeof FilePreview.blockDock.context === 'function'
          ? FilePreview.blockDock.context()
          : '';
        if (ctx) {
          var parts = String(ctx).split('\u0000');
          if (parts.length === 3 && (!api.serverId || parts[0] === api.serverId)) {
            if (!instanceId && parts[1]) instanceId = parts[1];
            if (!windowId && parts[2]) windowId = parts[2];
          }
        }
      }
      if (!instanceId || !windowId) {
        var uiCtx = window.Blocks && Blocks.ui && typeof Blocks.ui.currentContext === 'function'
          ? Blocks.ui.currentContext()
          : null;
        if (uiCtx && (!api.serverId || uiCtx.serverId === api.serverId)) {
          if (!instanceId && uiCtx.instanceId) instanceId = uiCtx.instanceId;
          if (!windowId && uiCtx.windowId) windowId = uiCtx.windowId;
        }
      }
      if (!instanceId && window.AppShell && typeof window.AppShell.workspace === 'function') {
        var ws = window.AppShell.workspace(serverId);
        if (ws && typeof ws.instanceId === 'string' && ws.instanceId) instanceId = ws.instanceId;
      }
      return { serverId: serverId, instanceId: instanceId, windowId: windowId };
    }
    var draftWindowScope = resolveDraftScope(null);
    var hydratedDraftRoot = null;
    function setSavedCommit(hash) {
      var next = hash || null;
      if (next === savedCommit) return;
      savedCommit = next;
      api.setParams({ commit: next });
    }
    var root = el('div', 'git-block');

    // --- top bar (repo / worktree context + branch + view & sync controls) ---
    var bar = el('div', 'blk-toolbar git-bar');
    var ctxTrigger = el('button', 'blk-btn blk-btn-ghost git-ctx-trigger');
    ctxTrigger.type = 'button';
    ctxTrigger.hidden = true;
    ctxTrigger.setAttribute('aria-haspopup', 'dialog');
    ctxTrigger.setAttribute('aria-expanded', 'false');
    var ctxBadge = el('span', 'git-ctx-badge');
    ctxBadge.hidden = true;
    var ctxName = el('strong', 'git-ctx-name');
    var ctxPath = el('span', 'git-ctx-path');
    var ctxCaret = el('span', 'git-branch-caret');
    ctxCaret.innerHTML = icon('chevronDown');
    ctxTrigger.append(ctxBadge, ctxName, ctxPath, ctxCaret);
    ctxTrigger.addEventListener('click', function () { toggleWorktreeMenu(); });

    var ctxSep = el('span', 'git-bar-sep');
    ctxSep.setAttribute('aria-hidden', 'true');
    ctxSep.hidden = true;

    var branchBtn = button('…', function () { toggleBranchMenu(); }, { icon: 'branch', className: 'git-branch-btn blk-btn-ghost' });
    branchBtn.setAttribute('aria-haspopup', 'listbox');
    branchBtn.appendChild(el('span', 'git-branch-caret')).innerHTML = icon('chevronDown');
    var trackBox = el('span', 'git-track');
    // A refresh that failed leaves what was there and says so here; the next one that works clears it.
    var refreshFailed = button('刷新失败', function () { load(true); }, { icon: 'refresh', className: 'blk-btn-ghost blk-btn-small git-refresh-failed' });
    refreshFailed.hidden = true;
    var left = el('div', 'blk-row git-bar-left');
    left.append(ctxTrigger, ctxSep, branchBtn, trackBox);
    var segmented = el('div', 'blk-segmented');
    var changesTab = button('更改', function () { show('changes'); }, { icon: 'file-diff', className: 'is-active' });
    var historyTab = button('历史', function () { show('history'); }, { icon: 'history' });
    var branchesTab = button('分支', function () { show('branches'); }, { icon: 'git-branch' });
    changesTab.setAttribute('aria-label', '更改');
    historyTab.setAttribute('aria-label', '历史');
    branchesTab.setAttribute('aria-label', '分支');
    changesTab.setAttribute('aria-pressed', 'true');
    historyTab.setAttribute('aria-pressed', 'false');
    branchesTab.setAttribute('aria-pressed', 'false');
    segmented.append(changesTab, historyTab, branchesTab);

    var GRAPH_MODES = [
      { id: 'compact', label: '拓扑图', icon: 'git-graph', desc: '压缩泳道，高亮主干与完整血缘' },
      { id: 'smartlog', label: '活跃骨架', icon: 'smartlog', desc: '折叠长串线性提交，突出分支与合并节点' },
      { id: 'first-parent', label: '仅主干', icon: 'firstParent', desc: '只看主线里程碑，可就地展开合并内容' },
      { id: 'lanes', label: '分支泳道', icon: 'columns-3', desc: '固定分支列视图，归拢 releases/*' },
    ];
    var graphMode = api.params.graphMode || 'compact';
    var logOrder = api.params.logOrder || 'topo';
    var excludeReleases = api.params.excludeReleases !== false;
    var logScope = api.params.logScope || 'all';
    var logRef = api.params.logRef || null;
    var diffLayout = api.params.diffLayout === 'split' ? 'split' : 'unified';
    var activeTab = 'changes';

    var historyTools = el('div', 'git-history-tools');
    historyTools.hidden = true;
    var modeBtn = button('拓扑图', function () { toggleModeMenu(); }, { icon: 'git-graph', className: 'blk-btn-ghost blk-btn-small git-mode-btn', title: '切换提交图显示模式' });
    modeBtn.setAttribute('aria-label', '切换历史视图模式');
    modeBtn.setAttribute('aria-haspopup', 'menu');
    modeBtn.setAttribute('aria-expanded', 'false');
    var filterBtn = iconButton('filter', '筛选与排序', function () { toggleFilterMenu(); }, 'blk-btn-small git-filter-btn');
    filterBtn.setAttribute('aria-haspopup', 'dialog');
    filterBtn.setAttribute('aria-expanded', 'false');
    var searchToggleBtn = iconButton('search', '搜索提交', function () { toggleLogSearch(); }, 'blk-btn-small git-search-toggle');
    searchToggleBtn.setAttribute('aria-pressed', 'false');
    var compareToggleBtn = iconButton('compare', '对比提交 A..B', function () { toggleCompareMode(); }, 'blk-btn-small git-compare-toggle');
    compareToggleBtn.setAttribute('aria-pressed', 'false');
    var headJumpBtn = iconButton('locate', '定位到 HEAD', function () { jumpToHead(); }, 'blk-btn-small git-head-jump-btn');
    historyTools.append(modeBtn, filterBtn, searchToggleBtn, compareToggleBtn, headJumpBtn);

    var pullBtn = button('拉取', function () { sync('pull', pullBtn); }, { icon: 'down', className: 'blk-btn-ghost git-sync-btn', title: '拉取' });
    var pushBtn = button('推送', function () { sync('push', pushBtn); }, { icon: 'up', className: 'blk-btn-ghost git-sync-btn', title: '推送' });
    pullBtn.setAttribute('aria-label', '拉取');
    pushBtn.setAttribute('aria-label', '推送');
    var fileHistoryBtn = iconButton('blame', '按文件查看历史 / Blame…', function () { toggleFileHistoryPicker(fileHistoryBtn); }, 'git-file-picker-btn');
    fileHistoryBtn.setAttribute('aria-haspopup', 'dialog');
    fileHistoryBtn.setAttribute('aria-expanded', 'false');
    var refreshBtn = iconButton('refresh', '刷新', function () { historyAnchor = null; load(true); });
    var moreBtn = iconButton('more', '更多 Git 操作', function () { toggleMoreMenu(); }, 'git-more-btn');
    moreBtn.setAttribute('aria-haspopup', 'menu');
    moreBtn.setAttribute('aria-expanded', 'false');
    var right = el('div', 'blk-row git-bar-right');
    right.append(segmented, historyTools, pullBtn, pushBtn, fileHistoryBtn, refreshBtn, moreBtn);
    bar.append(left, refreshFailed, right);

    function syncRepoControlsEnabled(enabled) {
      var disabled = !enabled;
      branchBtn.disabled = disabled;
      changesTab.disabled = disabled;
      historyTab.disabled = disabled;
      branchesTab.disabled = disabled;
      pullBtn.disabled = disabled;
      pushBtn.disabled = disabled;
      fileHistoryBtn.disabled = disabled;
      moreBtn.disabled = disabled;
      if (disabled) {
        ctxTrigger.hidden = true;
        ctxSep.hidden = true;
      }
      var winMenu = right.querySelector('.blk-window-menu');
      if (winMenu && typeof winMenu.__syncExtraDisabled === 'function') winMenu.__syncExtraDisabled();
    }
    syncRepoControlsEnabled(false);

    var changesView = el('div', 'git-changes');
    var historyView = el('div', 'git-history');
    historyView.hidden = true;
    var branchesView = el('div', 'git-branches');
    branchesView.hidden = true;
    var stateBox = el('div', 'git-state');
    root.append(bar, stateBox, changesView, historyView, branchesView);
    stateBox.appendChild(ui.spinnerLine('读取仓库'));
    changesView.hidden = true;

    var historyWidth = Number(api.params.historyWidth) || 38;
    var fitGraphGutter = function () {};
    var graphFrame = null;
    var historyGrip = el('div', 'git-history-resizer');
    historyGrip.tabIndex = 0;
    historyGrip.setAttribute('role', 'separator');
    historyGrip.setAttribute('aria-label', '历史列表宽度');
    historyGrip.setAttribute('aria-orientation', 'vertical');
    function resizeHistory(value, save) {
      var width = historyView.clientWidth;
      var min = width > 760 ? 240 / width * 100 : 0;
      var max = width > 760 ? (width - 328) / width * 100 : 100;
      historyWidth = Math.max(min, Math.min(max, value));
      historyView.style.setProperty('--git-history-width', historyWidth + '%');
      historyGrip.setAttribute('aria-valuemin', String(Math.round(min)));
      historyGrip.setAttribute('aria-valuemax', String(Math.round(max)));
      historyGrip.setAttribute('aria-valuenow', String(Math.round(historyWidth)));
      if (save) api.setParams({ historyWidth: historyWidth });
    }
    resizeHistory(historyWidth, false);
    var historyResize = window.ResizeObserver ? new ResizeObserver(function () {
      if (disposed) return;
      if (historyView.clientWidth > 760) resizeHistory(historyWidth, false);
      fitGraphGutter();
    }) : null;
    if (historyResize) historyResize.observe(historyView);
    historyGrip.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      e.preventDefault();
      historyGrip.setPointerCapture(e.pointerId);
      historyView.classList.add('is-resizing');
    });
    historyGrip.addEventListener('pointermove', function (e) {
      if (!historyGrip.hasPointerCapture(e.pointerId)) return;
      var rect = historyView.getBoundingClientRect();
      resizeHistory((e.clientX - rect.left) / rect.width * 100, false);
    });
    historyGrip.addEventListener('lostpointercapture', function () {
      historyView.classList.remove('is-resizing');
      resizeHistory(historyWidth, true);
    });
    historyGrip.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home') return;
      e.preventDefault();
      resizeHistory(e.key === 'Home' ? 38 : historyWidth + (e.key === 'ArrowLeft' ? -2 : 2), true);
    });

    function isMobileMode() {
      if (window.MobileUI && typeof window.MobileUI.isMobile === 'function') {
        return Boolean(window.MobileUI.isMobile());
      }
      return (window.innerWidth || 1280) < 768;
    }
    function effectiveDiffLayout() {
      return isMobileMode() ? 'unified' : diffLayout;
    }

    var wrapDiff = api.params.wrapDiff !== false;
    var mobileWrapDiff = true;
    var mobileDetailOpen = false;
    var mobileDetailPushed = false;
    var mobileDetailLabel = '返回列表';
    var MOBILE_DETAIL_BACK_ID = 'git-mobile-detail:' + api.id;
    var mobileFileOpen = false;
    var mobileFilePushed = false;
    var mobileFileCloseFn = null;
    var MOBILE_FILE_BACK_ID = 'git-mobile-file:' + api.id;
    var lastMobileMode = isMobileMode();

    function canUseDetailBackStack() {
      if (!isMobileMode()) return false;
      if (!root || !root.isConnected) return false;
      if (root.closest && root.closest('[hidden], [data-fp-parked], .fp-dock-mobile-drawer-closing')) return false;
      if (api && typeof api.isVisible === 'function' && !api.isVisible()) return false;
      if (window.FilePreview && typeof window.FilePreview.isMobileDrawerOpen === 'function') {
        var dockEl = root.closest ? root.closest('.fp-dock') : null;
        if (dockEl && !window.FilePreview.isMobileDrawerOpen()) return false;
      }
      return true;
    }

    function clearDetailBackStack(removeOpts) {
      var bs = window.AnymuxBackStack;
      if (bs && typeof bs.remove === 'function') {
        if (mobileFilePushed) {
          mobileFilePushed = false;
          bs.remove(MOBILE_FILE_BACK_ID, removeOpts);
        }
        if (mobileDetailPushed) {
          mobileDetailPushed = false;
          bs.remove(MOBILE_DETAIL_BACK_ID, removeOpts);
        }
      } else {
        mobileFilePushed = false;
        mobileDetailPushed = false;
      }
    }

    function syncMobileBackStack() {
      var bs = window.AnymuxBackStack;
      if (!canUseDetailBackStack() || !mobileDetailOpen) {
        clearDetailBackStack({ fromPopstate: false });
        return;
      }
      if (!bs || typeof bs.push !== 'function') return;
      if (!bs.has || !bs.has(MOBILE_DETAIL_BACK_ID)) {
        mobileDetailPushed = Boolean(bs.push({
          id: MOBILE_DETAIL_BACK_ID,
          level: 1,
          label: mobileDetailLabel || '返回列表',
          onBack: function () { closeMobileDetail({ fromPopstate: true }); },
        }));
      } else {
        mobileDetailPushed = true;
      }
      if (mobileFileOpen && typeof mobileFileCloseFn === 'function') {
        if (!bs.has || !bs.has(MOBILE_FILE_BACK_ID)) {
          mobileFilePushed = Boolean(bs.push({
            id: MOBILE_FILE_BACK_ID,
            level: 1,
            label: '全部文件',
            onBack: function () {
              if (typeof mobileFileCloseFn === 'function') mobileFileCloseFn({ fromPopstate: true });
            },
          }));
        } else {
          mobileFilePushed = true;
        }
      } else if (mobileFilePushed && typeof bs.remove === 'function') {
        mobileFilePushed = false;
        bs.remove(MOBILE_FILE_BACK_ID, { fromPopstate: false });
      }
    }

    function closeMobileDetail(opts) {
      var openNoteEditor = root.querySelector('.blk-diff-note-editor');
      if (openNoteEditor) {
        if (typeof openNoteEditor.__closeNoteEditor === 'function') openNoteEditor.__closeNoteEditor({ restoreFocus: false });
        else openNoteEditor.remove();
      }
      if (typeof closeAllMenus === 'function') closeAllMenus(opts);
      mobileDetailOpen = false;
      mobileFileOpen = false;
      mobileFileCloseFn = null;
      root.classList.remove('is-mobile-detail-open', 'is-mobile-file-open');
      var detailEl = root.querySelector('.git-log-detail');
      if (detailEl && typeof detailEl.__restoreMobileDetailBar === 'function') {
        detailEl.__restoreMobileDetailBar();
      }
      var removeOpts = { fromPopstate: Boolean(opts && opts.fromPopstate) };
      if (opts && opts.syncHistory === false) removeOpts.syncHistory = false;
      clearDetailBackStack(removeOpts);
    }

    function openMobileDetail(label) {
      if (!isMobileMode()) return;
      mobileDetailOpen = true;
      mobileDetailLabel = label || '返回列表';
      root.classList.add('is-mobile-master-detail', 'is-mobile-detail-open');
      syncMobileBackStack();
    }

    function makeMobileBackButton(label) {
      var btn = button(label || '返回列表', function () { closeMobileDetail(); }, {
        icon: 'chevron-left',
        className: 'blk-btn-ghost blk-btn-small git-mobile-back-btn',
      });
      btn.setAttribute('aria-label', label || '返回列表');
      return btn;
    }

    function buildMobileDetailBar(titleText) {
      var bar = el('div', 'git-mobile-detail-bar');
      bar.appendChild(makeMobileBackButton('返回列表'));
      if (titleText) {
        var titleEl = el('span', 'git-mobile-detail-title', titleText);
        titleEl.title = titleText;
        bar.appendChild(titleEl);
      }
      return bar;
    }

    function syncMobileLayout() {
      var mobile = isMobileMode();
      root.classList.toggle('is-mobile-master-detail', mobile);
      root.classList.toggle('is-wrap-diff', mobile ? mobileWrapDiff : wrapDiff);
      if (!mobile && mobileDetailOpen) {
        closeMobileDetail({ fromPopstate: false });
      } else {
        root.classList.toggle('is-mobile-detail-open', mobile && mobileDetailOpen);
        root.classList.toggle('is-mobile-file-open', mobile && mobileDetailOpen && mobileFileOpen);
        var detailEl = root.querySelector('.git-log-detail');
        if (detailEl && typeof detailEl.__syncMobileFileHeader === 'function') {
          detailEl.__syncMobileFileHeader();
        }
        if (mobile && mobileDetailOpen) syncMobileBackStack();
      }
      if (mobile !== lastMobileMode) {
        lastMobileMode = mobile;
        if (status && activeTab === 'changes' && selection) showDiff(true);
      }
    }
    syncMobileLayout();
    window.addEventListener('resize', syncMobileLayout);
    window.addEventListener('anymux:mobile-viewport-changed', syncMobileLayout);

    function wrapToggle() {
      var toggle = button('自动换行', function () {
        if (isMobileMode()) {
          mobileWrapDiff = !mobileWrapDiff;
          root.classList.toggle('is-wrap-diff', mobileWrapDiff);
          root.querySelectorAll('.git-wrap-toggle').forEach(function (b) { b.setAttribute('aria-pressed', String(mobileWrapDiff)); });
          return;
        }
        wrapDiff = !wrapDiff;
        root.classList.toggle('is-wrap-diff', wrapDiff);
        root.querySelectorAll('.git-wrap-toggle').forEach(function (b) { b.setAttribute('aria-pressed', String(wrapDiff)); });
        api.setParams({ wrapDiff: wrapDiff });
      }, { className: 'blk-btn-ghost blk-btn-small git-wrap-toggle' });
      toggle.setAttribute('aria-pressed', String(isMobileMode() ? mobileWrapDiff : wrapDiff));
      return toggle;
    }

    function layoutToggle(rerender) {
      var box = el('div', 'blk-segmented git-layout-switch');
      box.setAttribute('aria-label', '差异排版');
      var unifiedBtn = iconButton('diffUnified', '统一视图', function () {
        if (diffLayout === 'unified') return;
        diffLayout = 'unified';
        api.setParams({ diffLayout: 'unified' });
        if (rerender) rerender();
      }, 'blk-btn-small' + (diffLayout === 'unified' ? ' is-active' : ''));
      unifiedBtn.setAttribute('aria-pressed', String(diffLayout === 'unified'));
      var splitBtn = iconButton('diffSplit', '分栏对比视图', function () {
        if (diffLayout === 'split') return;
        diffLayout = 'split';
        api.setParams({ diffLayout: 'split' });
        if (rerender) rerender();
      }, 'blk-btn-small' + (diffLayout === 'split' ? ' is-active' : ''));
      splitBtn.setAttribute('aria-pressed', String(diffLayout === 'split'));
      box.append(unifiedBtn, splitBtn);
      return box;
    }

    // --- changes: conflict banner + list + stash drawer + commit on the left, diff on the right ---
    var side = el('div', 'git-side');
    var conflictBanner = el('div', 'git-conflict-banner');
    conflictBanner.hidden = true;
    var list = el('div', 'git-list');
    list.tabIndex = 0;
    list.setAttribute('data-autofocus', '');
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', '改动的文件');

    var stashOpen = false;
    var stashItems = null;
    var stashDrawer = el('div', 'git-stash-drawer');
    var stashHead = el('div', 'git-stash-head');
    var stashToggleBtn = button('贮藏', function () {
      stashOpen = !stashOpen;
      stashToggleBtn.setAttribute('aria-expanded', String(stashOpen));
      stashBody.hidden = !stashOpen;
      if (stashOpen) refreshStashes();
    }, { icon: 'stash', className: 'blk-btn-ghost blk-btn-small git-stash-toggle' });
    stashToggleBtn.setAttribute('aria-expanded', 'false');
    var stashCountPill = el('span', 'blk-pill git-stash-count', '0');
    var stashPushBtn = iconButton('plus', '贮藏当前改动', function (e) {
      e.stopPropagation();
      promptStashPush();
    }, 'blk-btn-small git-stash-add');
    stashHead.append(stashToggleBtn, stashCountPill, stashPushBtn);
    var stashBody = el('div', 'git-stash-list');
    stashBody.hidden = true;
    stashDrawer.append(stashHead, stashBody);

    var commitBox = el('div', 'git-commit');
    side.append(conflictBanner, list, stashDrawer, commitBox);
    var main = el('div', 'git-main');
    changesView.append(side, main);

    var message = el('textarea', 'blk-input git-message');
    message.placeholder = '提交说明';
    message.rows = 3;
    message.setAttribute('aria-label', '提交说明');
    var counter = el('span', 'git-counter');
    var messageWrap = el('div', 'git-message-wrap');
    messageWrap.append(message, counter);
    var generate = button('生成说明', function () { generateMessage(); }, { icon: 'sparkles', className: 'blk-btn-ghost blk-btn-small', title: '根据已暂存的改动生成提交说明' });
    var amendLabel = el('label', 'blk-switch');
    var amend = el('input');
    amend.type = 'checkbox';
    amendLabel.append(amend, el('span', 'blk-switch-track'), el('span', '', '修改上次提交'));
    var commitBtn = button('提交', function () { doCommit(); }, { icon: 'check', className: 'blk-btn-primary git-commit-btn', kbd: 'Mod+Enter' });
    var undoBtn = button('撤销上次提交', function () { undoCommit(); }, { icon: 'undo', className: 'blk-btn-ghost blk-btn-small' });
    var commitTools = el('div', 'blk-row git-commit-tools');
    commitTools.append(generate, amendLabel);
    var commitFoot = el('div', 'blk-row git-commit-foot');
    commitFoot.append(undoBtn, commitBtn);
    commitBox.append(messageWrap, commitTools, commitFoot);

    var status = null;
    var disposed = false;
    var blockEntry = { api: api, serverId: api.serverId, getStatus: function () { return status; } };
    openGitBlocks.push(blockEntry);
    var statusJson = '';
    var selection = null; // { path, staged }
    var lastDiffKey = '';
    var loading = null; // { writes, force, promise }
    var diffAsked = null;
    var historyLoading = null;
    var historyJson = '';
    var historyLoaded = false;
    // Writes finished so far: a read from before one is no answer after it.
    var writes = 0;
    var send = c.send;
    c = Object.assign({}, c, {
      send: function () {
        var sent = send.apply(null, arguments);
        var done = function () { writes += 1; };
        sent.then(function () {
          done();
          window.dispatchEvent(new CustomEvent('git-write-completed', {
            detail: { serverId: api.serverId, path: (status && status.root) || target.path },
          }));
        }, done);
        return sent;
      },
    });

    var failures = {};
    function refreshFailedFor(kind, err) {
      if (err) failures[kind] = errorText(err);
      else delete failures[kind];
      var reasons = Object.keys(failures).map(function (k) { return failures[k]; });
      refreshFailed.hidden = reasons.length === 0;
      refreshFailed.title = reasons.length ? '刷新失败，显示的是上次的内容：' + reasons.join('；') + '\n点击重试' : '';
      refreshFailed.setAttribute('aria-label', refreshFailed.title);
    }
    var pollTimer = null;
    // A file is shown as its diff or as the file itself, the way the file preview
    // shows it, before or after the change. The choice carries over to the next file.
    var viewMode = 'diff';
    var viewSide = 'after';
    // Binary files have no diff worth reading and open as the file, unless asked.
    var diffAskedFor = null;
    // A large commit's per-file diffs, loaded as they come near the screen.
    var cancelLazyDiffs = null;

    function stopLazyDiffs() {
      if (cancelLazyDiffs) cancelLazyDiffs();
      cancelLazyDiffs = null;
    }

    function rootPath(rel) { return status.root.replace(/\/$/, '') + '/' + rel; }

    var fileIndexCache = { root: null, files: null, promise: null };

    function openFileHistory(relPath, opts) {
      if (!relPath || !window.BlockHost || typeof BlockHost.open !== 'function') return;
      opts = opts || {};
      var baseRoot = (status && status.root) || target.path || '.';
      var full = relPath.charAt(0) === '/' ? relPath : (baseRoot.replace(/\/$/, '') + '/' + relPath);
      var params = {
        path: full,
        filePath: full,
        isDirectory: false,
        paneId: target.paneId || undefined,
      };
      if (opts.commit) params.commit = opts.commit;
      if (opts.fileTab) params.fileTab = opts.fileTab;
      BlockHost.open('git', params);
    }

    function fetchRepoFileIndex() {
      if (!status || !status.root) return Promise.resolve([]);
      var repoRoot = status.root;
      if (fileIndexCache.root === repoRoot && Array.isArray(fileIndexCache.files)) {
        return Promise.resolve(fileIndexCache.files);
      }
      if (fileIndexCache.root === repoRoot && fileIndexCache.promise) {
        return fileIndexCache.promise;
      }
      var p = c.get('/api/files/index', { path: repoRoot }).then(function (data) {
        var list = Array.isArray(data && data.files)
          ? data.files
          : (data && data.data && Array.isArray(data.data.files) ? data.data.files : []);
        if (!disposed) fileIndexCache = { root: repoRoot, files: list, promise: null };
        return list;
      }, function (err) {
        if (fileIndexCache.promise === p) fileIndexCache.promise = null;
        throw err;
      });
      fileIndexCache = { root: repoRoot, files: null, promise: p };
      return p;
    }

    function toggleFileHistoryPicker(anchor) {
      if (!status || !status.root) return;
      var menu = el('div', 'blk-menu git-tool-menu git-file-picker-menu');
      menu.setAttribute('role', 'dialog');
      menu.setAttribute('aria-label', '按文件查看历史或 Blame');
      var input = el('input', 'blk-input');
      input.type = 'search';
      input.placeholder = '输入文件名或路径（如 .js）…';
      input.setAttribute('aria-label', '筛选仓库文件');
      input.spellcheck = false;
      input.autocomplete = 'off';
      var results = el('div', 'blk-menu-list');
      results.setAttribute('role', 'listbox');
      results.appendChild(ui.spinnerLine('读取文件列表'));
      menu.append(input, results);
      if (!openToolMenu(anchor || fileHistoryBtn, menu)) return;

      var allFiles = null;
      var shownPaths = [];
      var activeIndex = 0;

      function syncActive() {
        var rows = results.querySelectorAll('.git-file-picker-row');
        for (var i = 0; i < rows.length; i++) {
          var on = i === activeIndex;
          rows[i].classList.toggle('is-active', on);
          rows[i].setAttribute('aria-selected', String(on));
          if (on && rows[i].scrollIntoView) rows[i].scrollIntoView({ block: 'nearest' });
        }
      }

      function draw() {
        if (!menu.isConnected || !Array.isArray(allFiles)) return;
        var terms = String(input.value || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
        var matches = terms.length
          ? allFiles.filter(function (rel) {
            var low = String(rel).toLowerCase();
            return terms.every(function (t) { return low.indexOf(t) !== -1; });
          })
          : allFiles;
        shownPaths = matches.slice(0, 40);
        if (activeIndex >= shownPaths.length) activeIndex = Math.max(0, shownPaths.length - 1);
        results.replaceChildren();
        if (!shownPaths.length) {
          results.appendChild(el('div', 'git-file-picker-empty', terms.length ? '没有匹配的文件' : '当前仓库没有可索引的文件'));
          return;
        }
        var frag = document.createDocumentFragment();
        shownPaths.forEach(function (rel, idx) {
          var row = el('div', 'git-file-picker-row' + (idx === activeIndex ? ' is-active' : ''));
          row.setAttribute('role', 'option');
          row.setAttribute('aria-selected', String(idx === activeIndex));
          row.dataset.path = rel;
          var parts = splitPath(rel);
          var main = el('span', 'git-file-picker-main');
          main.appendChild(el('span', 'git-file-base', parts.name));
          if (parts.dir) main.appendChild(el('span', 'git-file-dir', parts.dir.replace(/\/$/, '')));
          main.title = rel;
          var blameBtn = iconButton('blame', '逐行 Blame', function (e) {
            e.stopPropagation();
            closeToolMenu();
            openFileHistory(rel, { fileTab: 'blame' });
          }, 'blk-btn-small');
          row.append(main, blameBtn);
          row.addEventListener('click', function () {
            closeToolMenu();
            openFileHistory(rel, { fileTab: 'history' });
          });
          frag.appendChild(row);
        });
        if (matches.length > shownPaths.length) {
          frag.appendChild(el('div', 'git-file-picker-empty', '仅显示前 ' + shownPaths.length + ' / ' + matches.length + ' 项，继续输入缩小范围'));
        }
        results.appendChild(frag);
      }

      input.addEventListener('input', function () {
        activeIndex = 0;
        draw();
      });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown' && shownPaths.length) {
          e.preventDefault();
          activeIndex = (activeIndex + 1) % shownPaths.length;
          syncActive();
        } else if (e.key === 'ArrowUp' && shownPaths.length) {
          e.preventDefault();
          activeIndex = (activeIndex - 1 + shownPaths.length) % shownPaths.length;
          syncActive();
        } else if (e.key === 'Enter' && !e.isComposing && shownPaths[activeIndex]) {
          e.preventDefault();
          var picked = shownPaths[activeIndex];
          closeToolMenu();
          openFileHistory(picked, { fileTab: 'history' });
        }
      });

      fetchRepoFileIndex().then(function (list) {
        if (disposed || !menu.isConnected) return;
        allFiles = list;
        draw();
      }).catch(function (err) {
        if (!disposed && menu.isConnected) results.replaceChildren(ui.errorBox(err));
      });

      input.focus();
    }

    function modeFor(binary, key) {
      return binary && viewMode === 'diff' && diffAskedFor !== key ? 'preview' : viewMode;
    }

    function sideFor(versions) {
      return versions[viewSide] ? viewSide : (versions.after ? 'after' : 'before');
    }

    /** 差异 | 预览, and when previewing, which version. */
    function viewSwitch(versions, mode, side, key, rerender) {
      var box = el('div', 'git-view-switch');
      var modes = el('div', 'blk-segmented');
      modes.setAttribute('aria-label', '显示方式');
      [['diff', '差异'], ['preview', '预览']].forEach(function (pair) {
        modes.appendChild(button(pair[1], function () {
          viewMode = pair[0];
          diffAskedFor = pair[0] === 'diff' ? key : null;
          rerender();
        }, { className: mode === pair[0] ? 'is-active' : '', title: pair[0] === 'diff' ? '按行查看改动' : '像文件预览一样显示这个文件' }));
      });
      box.appendChild(modes);
      if (mode === 'diff') {
        box.appendChild(layoutToggle(rerender));
        box.appendChild(wrapToggle());
      }
      if (mode === 'preview') {
        var sides = el('div', 'blk-segmented');
        sides.setAttribute('aria-label', '版本');
        [['before', '改动前'], ['after', '改动后']].forEach(function (pair) {
          var b = button(pair[1], function () { viewSide = pair[0]; rerender(); }, { className: side === pair[0] ? 'is-active' : '' });
          b.disabled = !versions[pair[0]];
          if (b.disabled) b.title = pair[0] === 'before' ? '这是新文件' : '这个文件被删除了';
          sides.appendChild(b);
        });
        box.appendChild(sides);
      }
      return box;
    }

    /**
     * A file as one version has it: WORKTREE (on disk), INDEX, or a commit, rendered
     * by the file preview. Anything but the disk comes through /api/git/file and /raw.
     */
    function versionSource(version) {
      var name = rootPath(version.path);
      if (version.rev === 'WORKTREE') return Promise.resolve({ path: name, machine: api.url('') });
      var query = Object.assign({ rev: version.rev, file: version.path }, target);
      return c.get('/api/git/file', query).then(function (answer) {
        if (answer.tooLarge) throw new Error('文件太大，无法预览（' + (answer.size / 1048576).toFixed(1) + ' MB）');
        // A copy: the answer may be shared with another caller that asked the same.
        var info = Object.assign({}, answer, { absPath: name });
        var token = window.Auth && Auth.wsTokenParam ? Auth.wsTokenParam() : '';
        return {
          info: info, name: name, content: info.content, language: info.language, versioned: true,
          rawUrl: c.url('/api/git/raw') + '?' + queryString(query) + (token ? '&' + token : ''),
        };
      });
    }

    function renderVersion(box, version) {
      var missing = function () { box.replaceChildren(ui.emptyState('file', '这个版本里没有这个文件', '')); };
      if (!version) { missing(); return; }
      if (!window.FilePreview || !FilePreview.renderInto) {
        box.replaceChildren(ui.emptyState('file', '预览不可用', ''));
        return;
      }
      var asked = {};
      box.__gitVersion = asked;
      box.replaceChildren(ui.spinnerLine('读取文件'));
      versionSource(version).then(function (source) {
        if (box.__gitVersion === asked) return FilePreview.renderInto(box, source);
        return null;
      }).catch(function (err) {
        if (box.__gitVersion !== asked) return;
        if (err.message === 'not_in_revision') missing();
        else box.replaceChildren(ui.errorBox(err));
      });
    }

    /** Before and after for a file in the change list; null where there is none. */
    function changeVersions(file, staged) {
      if (staged) {
        return {
          before: file.index === 'A' ? null : { rev: 'HEAD', path: file.from || file.path },
          after: file.index === 'D' ? null : { rev: 'INDEX', path: file.path },
        };
      }
      return {
        before: file.untracked ? null : { rev: 'INDEX', path: file.path },
        after: file.worktree === 'D' ? null : { rev: 'WORKTREE', path: file.path },
      };
    }

    function activeDraftRepoRoot() {
      if (status && status.root) return status.root;
      return target.path && target.path !== '.' ? target.path : '';
    }

    function persistCurrentDraft() {
      var repoRoot = activeDraftRepoRoot();
      if (!repoRoot) return;
      draftWindowScope = resolveDraftScope(draftWindowScope);
      saveGitDraft(draftWindowScope, repoRoot, message.value, amend.checked);
    }

    function hydrateDraftForRoot(repoRoot) {
      if (!repoRoot || hydratedDraftRoot === repoRoot) return;
      hydratedDraftRoot = repoRoot;
      if (message.value || amend.checked) return;
      draftWindowScope = resolveDraftScope(draftWindowScope);
      var draft = loadGitDraft(draftWindowScope, repoRoot);
      if (!draft) return;
      if (typeof draft.text === 'string' && draft.text) message.value = draft.text;
      if (draft.amend) amend.checked = true;
    }

    function syncCounter() {
      var subject = message.value.split('\n')[0];
      counter.textContent = subject.length ? String(subject.length) : '';
      counter.classList.toggle('is-warn', subject.length > 50 && subject.length <= 72);
      counter.classList.toggle('is-over', subject.length > 72);
      counter.title = subject.length > 72 ? '标题建议不超过 72 个字符' : '';
      syncCommitButton();
    }
    if (target.path && target.path !== '.') {
      hydrateDraftForRoot(target.path);
      if (message.value || amend.checked) syncCounter();
    }
    message.addEventListener('input', function () {
      syncCounter();
      persistCurrentDraft();
    });
    message.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); doCommit(); }
    });
    amend.addEventListener('change', function () {
      if (amend.checked && !message.value.trim() && status && status.head) message.value = status.head.subject;
      syncCounter();
      persistCurrentDraft();
    });

    function stagedCount() { return status ? status.files.filter(function (f) { return f.staged; }).length : 0; }

    function syncCommitButton() {
      var n = stagedCount();
      var label = commitBtn.querySelector('.blk-btn-label');
      if (!label) return; // busy
      if (amend.checked) label.textContent = n ? '修改上次提交（+' + n + ' 个文件）' : '修改上次提交';
      else label.textContent = n ? '提交 ' + n + ' 个文件' : '提交';
      commitBtn.disabled = !amend.checked && n === 0;
      commitBtn.title = commitBtn.disabled ? '先暂存要提交的改动' : '提交 (' + ui.keysText('Mod+Enter') + ')';
      undoBtn.disabled = !(status && status.head);
    }

    // --- loading ---
    /**
     * One status read at a time. Asked for again while one is under way, it joins it,
     * as a forced refresh if this one is; unless a write has finished since that one
     * began, in which case a new read follows it.
     */
    function load(force) {
      if (disposed) return Promise.resolve();
      if (loading && loading.writes === writes) {
        if (force) loading.force = true;
        return loading.promise;
      }
      if (loading) return loading.promise.then(function () { return load(force); });
      var entry = { writes: writes, force: !!force, promise: null };
      loading = entry;
      var diagnostic = window.Diagnostics && window.Diagnostics.beginGit(api.serverId);
      var rendering = false, renderAt = 0;
      entry.promise = c.get('/api/git/status', target).then(function (data) {
        if (disposed) return;
        force = entry.force;
        rendering = true;
        if (diagnostic) renderAt = performance.now();
        refreshFailedFor('status', null);
        var json = JSON.stringify(data);
        var changed = json !== statusJson;
        status = data;
        statusJson = json;
        if (force || (fileIndexCache.root && fileIndexCache.root !== data.root)) {
          fileIndexCache = { root: data.root, files: null, promise: null };
        }
        syncRepoControlsEnabled(true);
        stateBox.hidden = true;
        changesView.hidden = activeTab !== 'changes';
        historyView.hidden = activeTab !== 'history';
        branchesView.hidden = activeTab !== 'branches';
        if (target.path !== data.root) {
          // That repository already has its block here, maybe with a draft in it.
          if (api.yieldToTwin({ path: data.root })) return;
          target = { path: data.root };
          api.setParams({ path: data.root, paneId: null });
        }
        hydrateDraftForRoot(data.root);
        syncCounter();
        renderContextBar();
        syncAllGitTitles();
        renderBar();
        if (changed || force) {
          if (selection) {
            var still = data.files.find(function (f) { return f.path === selection.path && (selection.staged ? f.staged : f.unstaged); });
            if (!still) {
              var other = data.files.find(function (f) { return f.path === selection.path; });
              selection = other ? { path: other.path, staged: other.staged && !other.unstaged } : null;
            }
          }
          if (!selection && data.files.length) selection = { path: data.files[0].path, staged: !data.files[0].unstaged };
          renderConflictBanner();
          renderStashHeader();
          if (stashOpen) refreshStashes();
          renderList();
          showDiff(force);
          if (activeTab === 'branches') loadBranchesView(force);
        }
        syncCommitButton();
        if (pendingCommit) show('history');
        if (!historyView.hidden && (force || changed)) loadHistory(lastLogLimit || 300);
        if (!changesView.hidden) acknowledgeWorktree();
        if (diagnostic) diagnostic({ code: 'GIT_LOAD_OK', renderMs: performance.now() - renderAt, count: data.files.length });
      }).catch(function (err) {
        if (disposed) return;
        var notRepo = err.message === 'not_a_git_repository';
        if (diagnostic) diagnostic({ code: rendering ? 'GIT_RENDER_ERROR' : (notRepo ? 'GIT_NOT_REPO' : 'GIT_API_ERROR'), status: err.status });
        // Something is already on screen: it stays, and the bar says the refresh failed.
        if (status) {
          refreshFailedFor('status', notRepo ? new Error('这里已经不是 Git 仓库') : err);
          return;
        }
        syncRepoControlsEnabled(false);
        stateBox.hidden = false;
        changesView.hidden = true;
        historyView.hidden = true;
        branchesView.hidden = true;
        var stateContent = notRepo
          ? ui.emptyState('git', '这里不是 Git 仓库', '')
          : ui.errorBox(err);
        stateContent.appendChild(button(notRepo ? '重新检测' : '重试', function () { load(true); }, { icon: 'refresh', className: 'blk-btn-small' }));
        stateBox.replaceChildren(stateContent);
        api.setSubtitle('');
      }).finally(function () { if (loading === entry) loading = null; });
      return entry.promise;
    }

    function renderContextBar() {
      if (!status || !status.root) {
        ctxTrigger.hidden = true;
        ctxSep.hidden = true;
        return;
      }
      ctxTrigger.hidden = false;
      ctxSep.hidden = false;
      var repoName = status.repoName || status.root.split('/').filter(Boolean).pop() || 'Git';
      if (status.isWorktree) {
        ctxBadge.textContent = 'Worktree';
        ctxBadge.className = 'git-ctx-badge is-wt';
        ctxBadge.hidden = false;
      } else if (status.hasWorktrees) {
        ctxBadge.textContent = '主仓库';
        ctxBadge.className = 'git-ctx-badge is-main';
        ctxBadge.hidden = false;
      } else {
        ctxBadge.hidden = true;
      }
      var label = status.isWorktree && status.worktreeName && status.worktreeName !== repoName
        ? repoName + ' · ' + status.worktreeName
        : repoName;
      ctxName.textContent = label;
      ctxPath.textContent = status.displayPath || shortenHomePath(status.root);
      ctxPath.title = status.root;
      var prefix = status.isWorktree ? '[Worktree] ' : status.hasWorktrees ? '[主仓库] ' : '';
      var hint = (status.isWorktree || status.hasWorktrees) ? '点击查看路径或切换 Worktree' : '点击查看路径、复制或浏览目录';
      ctxTrigger.title = prefix + label + '\n' + status.root + '\n' + hint;
      ctxTrigger.setAttribute('aria-label', '仓库 ' + label + '，' + status.root);
    }

    function positionFixedMenu(menu, trigger, maxWidth) {
      var vw = window.innerWidth || 1280;
      var vh = window.innerHeight || 720;
      var rect = trigger && trigger.getBoundingClientRect ? trigger.getBoundingClientRect() : null;
      var hasRect = rect && (rect.width > 0 || rect.height > 0 || rect.left > 0 || rect.bottom > 0);
      var width = Math.min(maxWidth, vw - 16);
      var left = hasRect ? Math.max(8, Math.min(rect.left, vw - width - 8)) : 8;
      var top = hasRect ? Math.max(8, Math.min(rect.bottom + 4, vh - 220)) : 46;
      menu.style.left = left + 'px';
      menu.style.top = top + 'px';
      if (typeof menu.showPopover === 'function') {
        menu.setAttribute('popover', 'manual');
        try { menu.showPopover(); } catch (_) {}
      }
      var mRect = menu.getBoundingClientRect ? menu.getBoundingClientRect() : null;
      if (mRect && mRect.height > 0 && top + mRect.height > vh - 8) {
        menu.style.top = Math.max(8, vh - mRect.height - 8) + 'px';
      }
    }

    var wtMenu = null;
    var GIT_POPOVER_BACK_ID = 'git-popover:' + api.id;
    function pushPopoverBack(label, onBack) {
      if (!isMobileMode()) return;
      if (window.AnymuxBackStack && typeof window.AnymuxBackStack.push === 'function') {
        window.AnymuxBackStack.push({ id: GIT_POPOVER_BACK_ID, level: 3, label: label || '关闭菜单', onBack: onBack });
      }
    }
    function removePopoverBack(fromPopstateOrOpts) {
      var opts = (fromPopstateOrOpts && typeof fromPopstateOrOpts === 'object')
        ? fromPopstateOrOpts
        : { fromPopstate: Boolean(fromPopstateOrOpts) };
      var removeOpts = { fromPopstate: Boolean(opts.fromPopstate) };
      if (opts.syncHistory === false) removeOpts.syncHistory = false;
      if (window.AnymuxBackStack && typeof window.AnymuxBackStack.remove === 'function') {
        window.AnymuxBackStack.remove(GIT_POPOVER_BACK_ID, removeOpts);
      }
    }
    function closeWorktreeMenu(opts) {
      if (!wtMenu) return;
      if (typeof wtMenu.hidePopover === 'function') {
        try { wtMenu.hidePopover(); } catch (_) {}
      }
      wtMenu.remove();
      wtMenu = null;
      ctxTrigger.setAttribute('aria-expanded', 'false');
      document.removeEventListener('mousedown', onWtOutside, true);
      document.removeEventListener('keydown', onWtKeydown, true);
      removePopoverBack(opts);
    }
    function onWtOutside(e) {
      if (wtMenu && !wtMenu.contains(e.target) && !ctxTrigger.contains(e.target)) closeWorktreeMenu();
    }
    function onWtKeydown(e) {
      if (!wtMenu) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeWorktreeMenu();
        if (ctxTrigger.focus) ctxTrigger.focus();
      }
    }
    function toggleWorktreeMenu() {
      if (wtMenu) { closeWorktreeMenu(); return; }
      if (!status || !status.root) return;
      closeAllMenus();
      wtMenu = el('div', 'blk-menu git-wt-menu');
      wtMenu.setAttribute('role', 'dialog');
      wtMenu.setAttribute('aria-label', '仓库与 Worktree 信息');
      ctxTrigger.setAttribute('aria-expanded', 'true');

      var head = el('div', 'git-wt-menu-head');
      var ident = el('div', 'git-wt-menu-ident');
      if (status.isWorktree || status.hasWorktrees) {
        ident.appendChild(el('span', 'git-ctx-badge ' + (status.isWorktree ? 'is-wt' : 'is-main'), status.isWorktree ? 'Worktree' : '主仓库'));
      }
      ident.appendChild(el('strong', '', ctxName.textContent || 'Git'));
      var fullPath = el('div', 'git-wt-menu-fullpath', status.root);
      fullPath.title = status.root;
      head.append(ident, fullPath);
      if (status.isWorktree && status.mainRoot) {
        var mainRef = el('div', 'git-wt-menu-mainref', '主仓库：' + shortenHomePath(status.mainRoot));
        mainRef.title = status.mainRoot;
        head.appendChild(mainRef);
      }

      var actions = el('div', 'git-wt-menu-actions');
      var copyBtn = button('复制路径', function () {
        if (!status || !status.root) return;
        if (window._copyToClipboard) window._copyToClipboard(status.root);
        else if (navigator.clipboard) navigator.clipboard.writeText(status.root).catch(function () {});
        toast('已复制路径：' + status.root);
        closeWorktreeMenu();
      }, { icon: 'copy', className: 'blk-btn-ghost blk-btn-small' });
      copyBtn.setAttribute('aria-label', '复制仓库路径');
      var openBtn = button('浏览目录', function () {
        if (status && status.root && window.FilePreview && FilePreview.openFile) {
          FilePreview.openFile(status.root, null);
        }
        closeWorktreeMenu();
      }, { icon: 'folder', className: 'blk-btn-ghost blk-btn-small' });
      openBtn.setAttribute('aria-label', '浏览仓库目录');
      actions.append(copyBtn, openBtn);
      head.appendChild(actions);
      wtMenu.appendChild(head);

      root.appendChild(wtMenu);
      positionFixedMenu(wtMenu, ctxTrigger, 420);
      document.addEventListener('mousedown', onWtOutside, true);
      document.addEventListener('keydown', onWtKeydown, true);
      pushPopoverBack('关闭仓库菜单', function () { closeWorktreeMenu({ fromPopstate: true }); });

      if (!(status.isWorktree || status.hasWorktrees)) return;

      wtMenu.appendChild(el('div', 'blk-menu-section', '切换 Worktree'));
      var results = el('div', 'blk-menu-list');
      results.setAttribute('role', 'listbox');
      results.appendChild(ui.spinnerLine('读取 Worktrees'));
      wtMenu.appendChild(results);
      c.get('/api/worktrees', { path: status.root }).then(function (data) {
        if (!wtMenu) return;
        results.replaceChildren();
        var items = Array.isArray(data && data.worktrees) ? data.worktrees : [];
        if (!items.length) { results.appendChild(el('div', 'blk-menu-empty', '没有关联 Worktree')); return; }
        items.forEach(function (wt) {
          var current = wt.path === status.root;
          var row = el('button', 'blk-menu-item git-wt-menu-item' + (current ? ' is-active' : ''));
          row.type = 'button';
          row.setAttribute('role', 'option');
          row.setAttribute('aria-selected', String(current));
          row.innerHTML = current ? icon('check') : icon('branch');
          var textWrap = el('div', 'git-wt-menu-text');
          var top = el('div', 'git-wt-menu-top');
          top.appendChild(el('span', 'blk-menu-label', wt.branch || (wt.detached ? '分离 HEAD' : 'worktree')));
          top.appendChild(el('span', 'git-ctx-badge ' + (wt.isMain ? 'is-main' : 'is-wt'), wt.isMain ? '主仓库' : 'WT'));
          if (wt.dirtyCount > 0) top.appendChild(el('span', 'prg-dirty', '●' + wt.dirtyCount));
          textWrap.append(top, el('div', 'git-wt-menu-path', shortenHomePath(wt.path)));
          row.title = wt.path;
          row.appendChild(textWrap);
          row.addEventListener('click', function () {
            closeWorktreeMenu();
            if (!current) BlockHost.open('git', { path: wt.path });
          });
          results.appendChild(row);
        });
      }).catch(function (err) {
        if (wtMenu) results.replaceChildren(ui.errorBox(err));
      });
    }

    function renderBar() {
      var label = branchBtn.querySelector('.blk-btn-label');
      if (label) {
        label.textContent = status.detached
          ? ('分离 HEAD' + (status.head && status.head.hash ? ' · ' + status.head.hash : ''))
          : (status.branch || '—');
      }
      if (status.detached) {
        branchBtn.title = '分离 HEAD' + (status.head && status.head.hash ? ' @ ' + status.head.hash : '');
      } else {
        var shortTip = status.head && status.head.hash ? ' @ ' + status.head.hash : '';
        branchBtn.title = (status.branch || 'HEAD') + shortTip
          + (status.upstream ? ' → ' + status.upstream : '（没有上游分支）');
      }
      trackBox.replaceChildren();
      if (status.ahead) trackBox.appendChild(el('span', 'blk-pill is-ahead', '↑' + status.ahead));
      if (status.behind) trackBox.appendChild(el('span', 'blk-pill is-behind', '↓' + status.behind));
      if (!status.upstream && !status.detached) trackBox.appendChild(el('span', 'blk-muted', '未发布'));
      pushBtn.classList.toggle('has-badge', status.ahead > 0 || (!status.upstream && !!status.branch));
      pullBtn.classList.toggle('has-badge', status.behind > 0);
      var changesLabel = changesTab.querySelector('.blk-btn-label');
      if (changesLabel) changesLabel.textContent = status.files.length ? '更改 ' + status.files.length : '更改';
      syncHistoryTools();
    }

    function syncHistoryTools() {
      historyTools.hidden = activeTab !== 'history';
      var activeMode = GRAPH_MODES.find(function (m) { return m.id === graphMode; }) || GRAPH_MODES[0];
      var svgWrap = modeBtn.querySelector('.blk-svg');
      if (svgWrap) svgWrap.outerHTML = icon(activeMode.icon);
      var mLabel = modeBtn.querySelector('.blk-btn-label');
      if (mLabel) mLabel.textContent = activeMode.label;
      var filtered = excludeReleases || logOrder !== 'topo' || logScope !== 'all' || !!logRef || !!historyServerSearch;
      filterBtn.classList.toggle('has-badge', filtered);
      searchToggleBtn.setAttribute('aria-pressed', String(historySearchOpen));
      searchToggleBtn.classList.toggle('is-active', historySearchOpen);
      compareToggleBtn.setAttribute('aria-pressed', String(compareMode));
      compareToggleBtn.classList.toggle('is-active', compareMode);
      headJumpBtn.disabled = !(status && status.head);
      if (activeTab !== 'history') headJumpBtn.classList.remove('has-badge');
    }

    function renderConflictBanner() {
      if (!status) { conflictBanner.hidden = true; return; }
      var conflicts = (status.files || []).filter(function (f) { return f.conflicted; });
      var op = status.mergeState;
      if (!op && !conflicts.length) {
        conflictBanner.hidden = true;
        conflictBanner.replaceChildren();
        return;
      }
      conflictBanner.hidden = false;
      var kindLabel = op && op.kind === 'rebase' ? '变基中' : op && op.kind === 'cherry-pick' ? '遴选中' : op && op.kind === 'revert' ? '还原中' : '合并中';
      var titleText = conflicts.length
        ? kindLabel + ' · ' + conflicts.length + ' 个文件存在冲突'
        : kindLabel + ' · 冲突已全部解决，可继续完成';
      conflictBanner.replaceChildren();
      var info = el('div', 'git-conflict-banner-info');
      info.innerHTML = icon('conflict');
      info.appendChild(el('span', 'git-conflict-banner-text', titleText));
      var actions = el('div', 'git-conflict-banner-actions');
      var contBtn = button('继续', function () {
        var done = ui.busy(contBtn, '处理中');
        c.send('POST', '/api/git/operation', Object.assign({ action: 'continue', message: message.value }, target)).then(function (res) {
          done();
          if (res && res.status === 'conflict') {
            toast('还有未解决的冲突', { error: true });
          } else {
            toast(kindLabel.replace(/中$/, '') + '已完成');
            historyLoaded = false;
          }
          return load(true);
        }).catch(function (err) { done(); toast(errorText(err), { error: true }); });
      }, { className: 'blk-btn-primary blk-btn-small' });
      contBtn.disabled = conflicts.length > 0;
      var abortBtn = button('中止', function () {
        ui.confirmAction({
          title: '中止当前' + kindLabel.replace(/中$/, '') + '？',
          message: '当前未完成的冲突解决和合并状态会被放弃，仓库将回到操作前状态。',
          confirmLabel: '中止操作',
          danger: true,
        }).then(function (ok) {
          if (!ok) return;
          c.send('POST', '/api/git/operation', Object.assign({ action: 'abort' }, target)).then(function () {
            toast('已中止' + kindLabel.replace(/中$/, ''));
            selection = null;
            return load(true);
          }).catch(function (err) { toast(errorText(err), { error: true }); });
        });
      }, { className: 'blk-btn-ghost blk-btn-small blk-btn-danger' });
      actions.append(contBtn, abortBtn);
      conflictBanner.append(info, actions);
    }

    function renderStashHeader() {
      var count = (status && typeof status.stashCount === 'number') ? status.stashCount : 0;
      stashCountPill.textContent = String(count);
      stashDrawer.classList.toggle('is-empty', count === 0 && !stashOpen);
    }

    function refreshStashes() {
      stashBody.replaceChildren(ui.spinnerLine('读取贮藏'));
      c.get('/api/git/stashes', target).then(function (data) {
        stashItems = (data && data.stashes) || [];
        renderStashList();
      }).catch(function (err) {
        if (err && err.status === 404) stashBody.replaceChildren(el('div', 'git-stash-empty blk-muted', '当前节点版本暂不支持贮藏管理'));
        else stashBody.replaceChildren(ui.errorBox(err));
      });
    }

    function renderStashList() {
      stashBody.replaceChildren();
      if (!stashItems || !stashItems.length) {
        stashBody.appendChild(el('div', 'git-stash-empty blk-muted', '暂无贮藏项'));
        return;
      }
      stashItems.forEach(function (st) {
        var row = el('div', 'git-stash-row');
        var text = el('div', 'git-stash-info');
        text.appendChild(el('span', 'git-stash-msg', st.message || st.ref));
        text.appendChild(el('span', 'blk-muted git-stash-meta', st.ref + ' · ' + st.date));
        text.title = st.message || st.ref;
        var btns = el('div', 'git-stash-actions');
        btns.append(
          button('应用', function (e) { e.stopPropagation(); stashOp('apply', st.ref); }, { className: 'blk-btn-ghost blk-btn-small' }),
          button('弹出', function (e) { e.stopPropagation(); stashOp('pop', st.ref); }, { className: 'blk-btn-ghost blk-btn-small' }),
          iconButton('trash', '删除贮藏 ' + st.ref, function (e) {
            e.stopPropagation();
            ui.confirmAction({ title: '删除 ' + st.ref + '？', message: st.message || '删除后无法恢复。', confirmLabel: '删除', danger: true })
              .then(function (ok) { if (ok) stashOp('drop', st.ref); });
          }, 'blk-btn-small blk-btn-danger')
        );
        row.append(text, btns);
        row.addEventListener('click', function () { showStashDiff(st); });
        stashBody.appendChild(row);
      });
    }

    function stashOp(action, ref) {
      c.send('POST', '/api/git/stash', Object.assign({ action: action, ref: ref }, target)).then(function (res) {
        if (res && res.status === 'conflict') {
          toast('恢复贮藏产生冲突，请在更改列表解决', { error: true });
        } else {
          toast({ apply: '已应用 ' + ref, pop: '已弹出并移除 ' + ref, drop: '已删除 ' + ref }[action] || '操作成功');
        }
        return load(true);
      }).catch(function (err) { toast(errorText(err), { error: true }); });
    }

    function promptStashPush() {
      ui.promptText({
        title: '贮藏工作区改动',
        placeholder: '备注说明（可选）',
        confirmLabel: '保存贮藏',
      }).then(function (msg) {
        if (msg === null) return;
        c.send('POST', '/api/git/stash', Object.assign({ action: 'push', message: msg, includeUntracked: true }, target)).then(function () {
          toast('已贮藏工作区改动');
          selection = null;
          return load(true);
        }).catch(function (err) { toast(errorText(err), { error: true }); });
      });
    }

    function showStashDiff(st) {
      lastDiffKey = '';
      openMobileDetail('返回列表');
      var head = el('div', 'git-diff-head');
      var title = el('div', 'git-diff-title');
      title.appendChild(el('strong', '', st.ref));
      title.appendChild(el('span', 'blk-muted', st.message || st.date));
      head.append(makeMobileBackButton('返回列表'), title, layoutToggle(function () { showStashDiff(st); }), wrapToggle());
      var box = el('div', 'git-diff-scroll');
      box.appendChild(ui.spinnerLine('读取贮藏差异'));
      disposePreviews(main);
      main.replaceChildren(head, box);
      c.get('/api/git/stash-show', Object.assign({ ref: st.ref }, target)).then(function (data) {
        ui.renderDiffInto(box, data.diff || '', { layout: effectiveDiffLayout(), fileHeaders: true, emptyTitle: '贮藏为空', emptyText: '该贮藏记录没有文本差异。' });
      }).catch(function (err) { box.replaceChildren(ui.errorBox(err)); });
    }

    // --- file list ---
    function rows() { return Array.prototype.slice.call(list.querySelectorAll('.git-file')); }

    function renderList() {
      var focusInList = list.contains(document.activeElement);
      var scroll = list.scrollTop;
      list.replaceChildren();
      var conflicted = status.files.filter(function (f) { return f.conflicted; });
      var staged = status.files.filter(function (f) { return !f.conflicted && f.staged; });
      var unstaged = status.files.filter(function (f) { return !f.conflicted && f.unstaged; });
      if (!status.files.length) {
        list.appendChild(ui.emptyState('check', '工作区是干净的', status.head ? '最新提交：' + status.head.hash + ' ' + status.head.subject : '还没有任何提交'));
        list.appendChild(button('按文件查看历史 / Blame', function () { toggleFileHistoryPicker(fileHistoryBtn); }, { icon: 'history', className: 'blk-btn-ghost blk-btn-small git-empty-file-history-btn' }));
        return;
      }
      if (conflicted.length) list.appendChild(group('合并冲突', conflicted, false, true));
      if (staged.length) list.appendChild(group('已暂存', staged, true, false));
      if (unstaged.length) list.appendChild(group('更改', unstaged, false, false));
      list.scrollTop = scroll;
      var active = list.querySelector('.git-file.is-active');
      if (active && active.closest('.git-group').querySelector('.git-more-before')) active.scrollIntoView({ block: 'nearest' });
      if (focusInList) list.focus({ preventScroll: true });
    }

    function group(title, files, staged, isConflictGroup) {
      var box = el('div', 'git-group' + (isConflictGroup ? ' is-conflict-group' : ''));
      var head = el('div', 'git-group-head');
      head.appendChild(el('span', '', title));
      head.appendChild(el('span', 'blk-pill', String(files.length)));
      if (!isConflictGroup) {
        var all = button(staged ? '全部取消暂存' : '全部暂存', function () {
          act(staged ? 'unstage' : 'stage', files.map(function (f) { return f.path; }));
        }, { className: 'blk-btn-ghost blk-btn-small' });
        head.appendChild(all);
      }
      box.appendChild(head);
      var body = el('div', 'git-group-files');
      box.appendChild(body);
      var selectedAt = files.findIndex(function (f) { return selection && selection.staged === staged && selection.path === f.path; });
      // Keep a distant selection visible without drawing every file before it.
      var start = selectedAt < 0 ? 0 : Math.floor(selectedAt / FILE_LIST_SHOWN) * FILE_LIST_SHOWN;
      var end = start, before = null, more = null;
      function drawRows(from, to) {
        var fragment = document.createDocumentFragment();
        files.slice(from, to).forEach(function (f) { fragment.appendChild(fileRow(f, staged)); });
        if (to === start) body.insertBefore(fragment, body.firstChild);
        else body.appendChild(fragment);
        start = Math.min(start, from);
        end = Math.max(end, to);
        if (before) before.remove();
        if (more) more.remove();
        if (start) {
          before = button('显示前面 ' + Math.min(FILE_LIST_SHOWN, start) + ' 个文件', function () {
            drawRows(Math.max(0, start - FILE_LIST_SHOWN), start);
          }, { className: 'blk-btn-ghost blk-btn-small git-more git-more-before' });
          box.insertBefore(before, body);
        }
        if (end < files.length) {
          more = button('显示更多 ' + Math.min(FILE_LIST_SHOWN, files.length - end) + ' 个文件', function () {
            drawRows(end, Math.min(files.length, end + FILE_LIST_SHOWN));
          }, { className: 'blk-btn-ghost blk-btn-small git-more' });
          box.appendChild(more);
        }
      }
      drawRows(start, Math.min(files.length, start + FILE_LIST_SHOWN));
      return box;
    }

    function fileRow(file, staged) {
      var active = selection && selection.path === file.path && selection.staged === staged;
      var row = el('div', 'git-file' + (active ? ' is-active' : ''));
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(!!active));
      row.dataset.path = file.path;
      row.dataset.staged = staged ? '1' : '0';
      var code = file.conflicted ? '!' : staged ? file.index : (file.untracked ? '?' : file.worktree);
      var badgeKey = file.conflicted ? 'u' : (code === '?' ? 'u' : code.toLowerCase());
      var badge = el('span', 'git-badge git-badge-' + badgeKey + (file.conflicted ? ' is-conflict' : ''), code);
      badge.title = file.conflicted ? '合并冲突' : (STATUS_LABEL[code] || code);
      var parts = splitPath(file.path);
      var name = el('span', 'git-file-name');
      name.appendChild(el('span', 'git-file-base', parts.name));
      if (parts.dir) name.appendChild(el('span', 'git-file-dir', parts.dir.replace(/\/$/, '')));
      name.title = (file.from ? file.from + ' → ' : '') + file.path;
      var actions = el('span', 'git-file-actions');
      if (staged) {
        actions.appendChild(iconButton('minus', '取消暂存', function (e) { e.stopPropagation(); act('unstage', [file.path]); }));
      } else {
        actions.appendChild(iconButton(file.untracked ? 'trash' : 'undo', file.untracked ? '删除文件' : '丢弃改动', function (e) {
          e.stopPropagation();
          discard(file);
        }, 'blk-btn-danger'));
        actions.appendChild(iconButton('plus', '暂存', function (e) { e.stopPropagation(); act('stage', [file.path]); }));
      }
      if (!file.untracked) {
        actions.appendChild(iconButton('history', '文件历史与 Blame', function (e) {
          e.stopPropagation();
          openFileHistory(file.path, { fileTab: 'history' });
        }));
      }
      actions.appendChild(iconButton('file', '打开文件', function (e) {
        e.stopPropagation();
        if (window.FilePreview) FilePreview.openFile(rootPath(file.path), null);
      }));
      row.append(badge, name, actions);
      row.addEventListener('click', function () { select(file.path, staged, { openDetail: true }); });
      row.addEventListener('dblclick', function () { act(staged ? 'unstage' : 'stage', [file.path]); });
      return row;
    }

    function select(path, staged, opts) {
      if (!selection || selection.path !== path || selection.staged !== staged) viewSide = 'after';
      selection = { path: path, staged: staged };
      rows().forEach(function (r) {
        var on = r.dataset.path === path && (r.dataset.staged === '1') === staged;
        r.classList.toggle('is-active', on);
        r.setAttribute('aria-selected', String(on));
        if (on) r.scrollIntoView({ block: 'nearest' });
      });
      if (opts && opts.openDetail) openMobileDetail('返回列表');
      showDiff();
    }

    list.addEventListener('keydown', function (e) {
      var all = rows();
      if (!all.length) return;
      var index = all.findIndex(function (r) { return r.classList.contains('is-active'); });
      var current = all[index];
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        var next = all[Math.min(all.length - 1, index + 1)];
        select(next.dataset.path, next.dataset.staged === '1');
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        var prev = all[Math.max(0, index - 1)];
        select(prev.dataset.path, prev.dataset.staged === '1');
      } else if ((e.key === ' ' || e.key === 'Enter') && current) {
        e.preventDefault();
        act(current.dataset.staged === '1' ? 'unstage' : 'stage', [current.dataset.path]);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && current && current.dataset.staged === '0') {
        e.preventDefault();
        var file = status.files.find(function (f) { return f.path === current.dataset.path; });
        if (file) discard(file);
      }
    });

    function act(action, files, extra) {
      return c.send('POST', '/api/git/' + action, Object.assign({ files: files }, target, extra || {}))
        .then(function () { return load(true); })
        .catch(function (err) { toast(errorText(err), { error: true }); });
    }

    function discard(file) {
      ui.confirmAction({
        title: file.untracked ? '删除 ' + file.path + '？' : '丢弃对 ' + file.path + ' 的改动？',
        message: file.untracked ? '这个文件还没被 Git 跟踪，删除后无法找回。' : '工作区里的改动会被还原到暂存区或最新提交的版本，无法撤销。',
        confirmLabel: file.untracked ? '删除文件' : '丢弃改动',
        danger: true,
      }).then(function (ok) {
        if (ok) act('discard', [file.path], file.untracked ? { untracked: [file.path] } : null);
      });
    }

    function showConflictResolver(file, head) {
      var box = el('div', 'git-conflict-view');
      box.appendChild(ui.spinnerLine('读取冲突内容'));
      disposePreviews(main);
      main.replaceChildren(head, box);
      var asked = {};
      diffAsked = asked;
      c.get('/api/git/conflicts', Object.assign({ file: file.path }, target)).then(function (data) {
        if (diffAsked !== asked) return;
        if (!data || !data.blocks || !data.blocks.length) {
          c.get('/api/git/diff', Object.assign({ file: file.path, staged: '0', untracked: '0' }, target)).then(function (d) {
            if (diffAsked !== asked) return;
            var fallbackBox = el('div', 'git-diff-scroll');
            ui.renderDiffInto(fallbackBox, d.diff, { fileHeaders: false, layout: effectiveDiffLayout() });
            main.replaceChildren(head, fallbackBox);
          });
          return;
        }
        var choices = {};
        box.replaceChildren();
        var top = el('div', 'git-conflict-bar');
        top.appendChild(el('span', 'git-conflict-count', '共 ' + data.blocks.length + ' 处冲突'));
        var allOurs = button('全部采用当前', function () {
          data.blocks.forEach(function (b) { choices[b.id] = 'ours'; });
          syncChoiceCards();
        }, { className: 'blk-btn-ghost blk-btn-small' });
        var allTheirs = button('全部采用传入', function () {
          data.blocks.forEach(function (b) { choices[b.id] = 'theirs'; });
          syncChoiceCards();
        }, { className: 'blk-btn-ghost blk-btn-small' });
        var saveBtn = button('保存并标记已解决', function () {
          var done = ui.busy(saveBtn, '保存中');
          c.send('POST', '/api/git/resolve-conflict', Object.assign({ file: file.path, choices: choices, markResolved: true }, target))
            .then(function (res) {
              done();
              if (res && res.resolved) toast('已解决 ' + file.path + ' 并暂存');
              else toast('已保存已选择的冲突块，仍有 ' + (res && res.remaining || 0) + ' 处未解决');
              return load(true);
            }).catch(function (err) { done(); toast(errorText(err), { error: true }); });
        }, { icon: 'check', className: 'blk-btn-primary blk-btn-small' });
        top.append(allOurs, allTheirs, saveBtn);
        box.appendChild(top);

        var cards = [];
        function syncChoiceCards() {
          cards.forEach(function (item) {
            var picked = choices[item.block.id];
            item.card.classList.toggle('is-resolved', !!picked);
            item.oursBtn.classList.toggle('is-active', picked === 'ours');
            item.theirsBtn.classList.toggle('is-active', picked === 'theirs');
            item.bothBtn.classList.toggle('is-active', picked === 'both');
          });
          saveBtn.disabled = Object.keys(choices).length === 0;
        }

        data.blocks.forEach(function (block, idx) {
          var card = el('section', 'git-conflict-block');
          var chead = el('div', 'git-conflict-block-head');
          chead.appendChild(el('span', 'git-conflict-block-title', '冲突 #' + (idx + 1)));
          var oursBtn = button('采用当前', function () { choices[block.id] = 'ours'; syncChoiceCards(); }, { className: 'blk-btn-ghost blk-btn-small' });
          var theirsBtn = button('采用传入', function () { choices[block.id] = 'theirs'; syncChoiceCards(); }, { className: 'blk-btn-ghost blk-btn-small' });
          var bothBtn = button('保留双方', function () { choices[block.id] = 'both'; syncChoiceCards(); }, { className: 'blk-btn-ghost blk-btn-small' });
          chead.append(oursBtn, theirsBtn, bothBtn);
          var panes = el('div', 'git-conflict-panes');
          var leftPane = el('div', 'git-conflict-side is-ours');
          var leftCode = el('pre', 'git-conflict-code', block.ours);
          leftPane.append(el('div', 'git-conflict-side-label', '当前 (' + block.oursLabel + ')'), leftCode);
          var rightPane = el('div', 'git-conflict-side is-theirs');
          var rightCode = el('pre', 'git-conflict-code', block.theirs);
          rightPane.append(el('div', 'git-conflict-side-label', '传入 (' + block.theirsLabel + ')'), rightCode);
          panes.append(leftPane, rightPane);
          card.append(chead, panes);
          box.appendChild(card);
          if (ui.highlightCodeElement) {
            ui.highlightCodeElement(leftCode, block.ours, file.path);
            ui.highlightCodeElement(rightCode, block.theirs, file.path);
          }
          cards.push({ block: block, card: card, oursBtn: oursBtn, theirsBtn: theirsBtn, bothBtn: bothBtn });
        });
        syncChoiceCards();
      }).catch(function (err) {
        if (diffAsked !== asked) return;
        box.replaceChildren(ui.errorBox(err));
      });
    }

    // --- diff ---
    function showDiff(force) {
      if (disposed) return;
      if (!selection) {
        disposePreviews(main);
        main.replaceChildren(ui.emptyState('changes', status && status.files.length ? '选择一个文件' : '没有改动', ''));
        lastDiffKey = '';
        return;
      }
      var file = status.files.find(function (f) { return f.path === selection.path; });
      if (!file) return;
      var staged = selection.staged;
      if (file.conflicted && !staged && viewMode === 'diff') {
        var cFileKey = file.path + '\u0000conflict';
        lastDiffKey = cFileKey;
        var cHead = el('div', 'git-diff-head');
        var cParts = splitPath(file.path);
        var cTitle = el('div', 'git-diff-title');
        cTitle.appendChild(el('strong', '', cParts.name));
        if (cParts.dir) cTitle.appendChild(el('span', 'blk-muted', cParts.dir.replace(/\/$/, '')));
        cHead.append(
          makeMobileBackButton('返回列表'),
          cTitle,
          el('span', 'blk-pill is-conflict', '合并冲突'),
          iconButton('history', '文件历史', function () { openFileHistory(file.path, { fileTab: 'history' }); }),
          iconButton('blame', '逐行 Blame', function () { openFileHistory(file.path, { fileTab: 'blame' }); }),
          iconButton('file', '打开文件', function () {
            if (window.FilePreview) FilePreview.openFile(rootPath(file.path), null);
          })
        );
        showConflictResolver(file, cHead);
        return;
      }
      var query = Object.assign({ file: file.path, staged: staged ? '1' : '0', untracked: !staged && file.untracked ? '1' : '0' }, target);
      var diagnostic = window.Diagnostics && window.Diagnostics.beginGit(api.serverId);
      var rendering = false, renderAt = 0;
      var fileKey = file.path + '\u0000' + staged;
      // Only the latest file asked for lands: another one picked meanwhile wins.
      var asked = {};
      diffAsked = asked;
      c.get('/api/git/diff', query).then(function (data) {
        if (diffAsked !== asked) return;
        rendering = true;
        if (diagnostic) renderAt = performance.now();
        refreshFailedFor('diff', null);
        var mode = modeFor(isBinaryDiff(data.diff), fileKey);
        var versions = changeVersions(file, staged);
        var side = sideFor(versions);
        var effLayout = effectiveDiffLayout();
        // The diff stands in for the file's content: unchanged, nothing is redrawn.
        var key = [fileKey, mode, side, effLayout, data.diff].join('\u0000');
        if (!force && key === lastDiffKey) return; // keep line selections and the preview across background refreshes
        lastDiffKey = key;
        var scroll = main.querySelector('.git-diff-scroll');
        var top = scroll ? scroll.scrollTop : 0;
        var head = el('div', 'git-diff-head');
        var parts = splitPath(file.path);
        var title = el('div', 'git-diff-title');
        title.appendChild(el('strong', '', parts.name));
        if (parts.dir) title.appendChild(el('span', 'blk-muted', parts.dir.replace(/\/$/, '')));
        var stats = el('span', 'blk-diff-stats');
        var scope = el('span', 'blk-pill', staged ? '已暂存' : (file.untracked ? '新文件' : '工作区'));
        head.append(makeMobileBackButton('返回列表'), title, stats, scope, viewSwitch(versions, mode, side, fileKey, function () { showDiff(true); }));
        if (!file.untracked) {
          head.append(
            iconButton('history', '文件历史', function () { openFileHistory(file.path, { fileTab: 'history' }); }),
            iconButton('blame', '逐行 Blame', function () { openFileHistory(file.path, { fileTab: 'blame' }); })
          );
        }
        head.appendChild(iconButton('file', '打开文件', function () {
          if (window.FilePreview) FilePreview.openFile(rootPath(file.path), null);
        }));
        disposePreviews(main);
        if (mode === 'preview') {
          var preview = el('div', 'git-preview');
          main.replaceChildren(head, preview);
          renderVersion(preview, versions[side]);
          return;
        }
        var box = el('div', 'git-diff-scroll');
        var files = ui.renderDiffInto(box, data.diff, {
          fileHeaders: false,
          fileName: file.path,
          layout: effLayout,
          reviewScope: 'git:' + (status && status.root || target.path || ''),
          paneId: (ui.selectedContext() || {}).paneId,
          serverId: api.serverId,
          actions: file.untracked ? null : function (f, hunk, picked) {
            function apply(reverse, cached, all) {
              var patch = ui.buildPatch(f, hunk, all ? null : picked(), reverse);
              if (!patch) { toast('先点击选择要处理的行', { error: true }); return; }
              c.send('POST', '/api/git/apply', Object.assign({ patch: patch, cached: cached, reverse: reverse }, target))
                .then(function () { return load(true); }).catch(function (err) { toast(errorText(err), { error: true }); });
            }
            if (staged) {
              return [
                button('取消暂存所选行', function () { apply(true, true, false); }, { className: 'blk-btn-ghost blk-btn-small needs-selection' }),
                button('取消暂存此块', function () { apply(true, true, true); }, { icon: 'minus', className: 'blk-btn-small' }),
              ];
            }
            return [
              button('丢弃此块', function () {
                ui.confirmAction({ title: '丢弃这一块改动？', message: '这些行会被还原，无法撤销。', confirmLabel: '丢弃', danger: true })
                  .then(function (ok) { if (ok) apply(true, false, true); });
              }, { icon: 'undo', className: 'blk-btn-ghost blk-btn-small blk-btn-danger' }),
              button('暂存所选行', function () { apply(false, true, false); }, { className: 'blk-btn-ghost blk-btn-small needs-selection' }),
              button('暂存此块', function () { apply(false, true, true); }, { icon: 'plus', className: 'blk-btn-small' }),
            ];
          },
        });
        var added = files.reduce(function (n, f) { return n + f.added; }, 0);
        var removed = files.reduce(function (n, f) { return n + f.removed; }, 0);
        stats.append(el('span', 'is-add', '+' + added), el('span', 'is-del', '−' + removed));
        main.replaceChildren(head, box);
        box.scrollTop = top;
        if (diagnostic) diagnostic({ code: 'GIT_DIFF_OK', renderMs: performance.now() - renderAt });
      }).catch(function (err) {
        if (diffAsked !== asked) return;
        if (diagnostic) diagnostic({ code: rendering ? 'GIT_RENDER_ERROR' : 'GIT_DIFF_ERROR', status: err.status });
        // This file is already on screen: it stays, and the bar says the refresh failed.
        if (lastDiffKey.indexOf(fileKey + '\u0000') === 0) {
          refreshFailedFor('diff', err);
          return;
        }
        lastDiffKey = '';
        main.replaceChildren(ui.errorBox(err));
      });
    }

    // --- commit ---
    function doCommit() {
      if (commitBtn.disabled) return;
      if (!message.value.trim()) {
        toast('请填写提交说明，或点“生成说明”', { error: true });
        message.focus();
        return;
      }
      var done = ui.busy(commitBtn, '提交中');
      c.send('POST', '/api/git/commit', Object.assign({ message: message.value, amend: amend.checked }, target))
        .then(function (data) {
          var repoRoot = activeDraftRepoRoot();
          message.value = '';
          amend.checked = false;
          selection = null;
          done();
          if (repoRoot) deleteGitDraft(draftWindowScope, repoRoot);
          syncCounter();
          toast('已提交 ' + data.hash + ' · ' + data.subject, { action: { label: '撤销', run: function () { undoCommit(true); } } });
          historyAnchor = null;
          return load(true);
        })
        .catch(function (err) { done(); syncCommitButton(); toast(errorText(err), { error: true }); });
    }

    function undoCommit(skipConfirm) {
      var go = skipConfirm ? Promise.resolve(true) : ui.confirmAction({
        title: '撤销上一次提交？', message: '提交会被移除，改动保留在暂存区，提交说明会填回输入框。', confirmLabel: '撤销提交',
      });
      go.then(function (ok) {
        if (!ok) return;
        c.send('POST', '/api/git/undo-commit', target).then(function (data) {
          message.value = data.message || '';
          syncCounter();
          persistCurrentDraft();
          toast('已撤销上次提交，改动保留在暂存区');
          historyAnchor = null;
          return load(true);
        }).catch(function (err) { toast(errorText(err), { error: true }); });
      });
    }

    function generateMessage() {
      var done = ui.busy(generate, '生成中');
      c.send('POST', '/api/git/commit-message', target).then(function (data) {
        message.value = data.message;
        syncCounter();
        persistCurrentDraft();
        message.focus();
        if (data.source !== 'claude') toast('没有找到可用的 claude CLI，已按改动文件生成摘要');
      }).catch(function (err) { toast(errorText(err), { error: true }); }).finally(done);
    }

    // --- sync and branches ---
    function sync(action, btn) {
      var labels = { fetch: '获取中', pull: '拉取中', push: '推送中' };
      var done = ui.busy(btn, labels[action]);
      c.send('POST', '/api/git/sync', Object.assign({ action: action }, target)).then(function (data) {
        var summary = { fetch: '已获取远程更新', pull: '已拉取到最新', push: '已推送' }[action];
        var lastLine = (data.output || '').split('\n').filter(Boolean).pop();
        toast(summary + (lastLine && action !== 'fetch' ? ' · ' + lastLine : ''));
        historyAnchor = null;
        return load(true);
      }).catch(function (err) { toast(errorText(err), { error: true }); }).finally(done);
    }

    var branchMenu = null;
    function closeBranchMenu(opts) {
      if (!branchMenu) return;
      if (typeof branchMenu.hidePopover === 'function') {
        try { branchMenu.hidePopover(); } catch (_) {}
      }
      branchMenu.remove();
      branchMenu = null;
      branchBtn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('mousedown', onOutside, true);
      document.removeEventListener('keydown', onBranchKeydown, true);
      removePopoverBack(opts);
    }
    function onOutside(e) {
      if (branchMenu && !branchMenu.contains(e.target) && !branchBtn.contains(e.target)) closeBranchMenu();
    }
    function onBranchKeydown(e) {
      if (!branchMenu || e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeBranchMenu();
      if (branchBtn.focus) branchBtn.focus();
    }
    function toggleBranchMenu() {
      if (branchMenu) { closeBranchMenu(); return; }
      if (!status) return;
      closeAllMenus();
      branchMenu = el('div', 'blk-menu git-branch-menu');
      branchBtn.setAttribute('aria-expanded', 'true');
      var input = el('input', 'blk-input');
      input.placeholder = '切换或新建分支…';
      input.setAttribute('aria-label', '筛选分支');
      var results = el('div', 'blk-menu-list');
      results.setAttribute('role', 'listbox');
      branchMenu.append(input, results);
      results.appendChild(ui.spinnerLine('读取分支'));
      root.appendChild(branchMenu);
      positionFixedMenu(branchMenu, branchBtn, 380);
      document.addEventListener('mousedown', onOutside, true);
      document.addEventListener('keydown', onBranchKeydown, true);
      pushPopoverBack('关闭分支菜单', function () { closeBranchMenu({ fromPopstate: true }); });
      input.focus();
      var branches = [];
      var items = [];
      var activeIndex = 0;
      c.get('/api/git/branches', target).then(function (data) {
        branches = data.branches;
        draw();
      }).catch(function (err) { results.replaceChildren(ui.errorBox(err)); });

      function draw() {
        var q = input.value.trim().toLowerCase();
        results.replaceChildren();
        items = [];
        var matching = branches.filter(function (b) { return !q || b.name.toLowerCase().indexOf(q) !== -1; });
        var exact = branches.some(function (b) { return !b.remote && b.name === input.value.trim(); });
        if (q && !exact) {
          items.push({ create: input.value.trim() });
        }
        var local = matching.filter(function (b) { return !b.remote; });
        var remoteOnly = matching.filter(function (b) {
          return b.remote && !branches.some(function (l) { return !l.remote && l.name === relativeBranchName(b.name); });
        });
        local.forEach(function (b) { items.push({ branch: b }); });
        remoteOnly.forEach(function (b) { items.push({ branch: b }); });
        var lastSection = null;
        items.forEach(function (item, index) {
          var section = item.create ? '新建' : item.branch.remote ? '远程' : '本地';
          if (section !== lastSection && !item.create) {
            results.appendChild(el('div', 'blk-menu-section', section));
            lastSection = section;
          }
          var row = el('button', 'blk-menu-item' + (index === activeIndex ? ' is-active' : ''));
          row.type = 'button';
          row.setAttribute('role', 'option');
          if (item.create) {
            row.innerHTML = icon('plus');
            row.appendChild(el('span', 'blk-menu-label', '新建分支 “' + item.create + '”'));
            row.appendChild(el('span', 'blk-muted', '基于 ' + (status.branch || 'HEAD')));
          } else {
            var b = item.branch;
            row.innerHTML = b.current ? icon('check') : icon(b.remote ? 'browser' : 'branch');
            row.appendChild(el('span', 'blk-menu-label', b.name));
            var metaText = [];
            if (b.ahead) metaText.push('↑' + b.ahead);
            if (b.behind) metaText.push('↓' + b.behind);
            if (b.gone) metaText.push('上游已删除');
            metaText.push(b.date);
            row.appendChild(el('span', 'blk-muted', metaText.join(' · ')));
            row.title = b.subject || '';
          }
          row.addEventListener('mouseenter', function () { activeIndex = index; highlight(); });
          row.addEventListener('click', function () { choose(item); });
          results.appendChild(row);
        });
        if (!items.length) results.appendChild(el('div', 'blk-menu-empty', '没有匹配的分支'));
      }
      function highlight() {
        Array.prototype.forEach.call(results.querySelectorAll('.blk-menu-item'), function (n, i) {
          n.classList.toggle('is-active', i === activeIndex);
          if (i === activeIndex) n.scrollIntoView({ block: 'nearest' });
        });
      }
      function choose(item) {
        closeBranchMenu();
        if (item.branch && item.branch.current) return;
        var body = item.create ? { branch: item.create, create: true } : { branch: item.branch.name, remote: item.branch.remote };
        var done = ui.busy(branchBtn, item.create ? '新建分支' : '切换中');
        c.send('POST', '/api/git/checkout', Object.assign(body, target)).then(function () {
          toast(item.create ? '已新建并切换到 ' + item.create : '已切换到 ' + relativeBranchName(item.branch.name));
          selection = null;
          historyAnchor = null;
          historyLoaded = false;
          done();
          return load(true);
        }).catch(function (err) { done(); toast(errorText(err), { error: true }); });
      }
      input.addEventListener('input', function () { activeIndex = 0; draw(); });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') { e.preventDefault(); activeIndex = Math.min(items.length - 1, activeIndex + 1); highlight(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); activeIndex = Math.max(0, activeIndex - 1); highlight(); }
        else if (e.key === 'Enter' && items[activeIndex]) { e.preventDefault(); choose(items[activeIndex]); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeBranchMenu(); branchBtn.focus(); }
      });
    }

    var openRefMenu = null;
    var openRefButton = null;
    var activeToolMenu = null;
    var historySearchOpen = false;
    var historyFilterText = '';
    var historyServerSearch = '';
    var compareMode = false;
    var compareBase = null;
    var compareHead = null;
    var expandedSmartlogIds = new Set();
    var expandedFirstParentMerges = new Set();
    var lastLogData = null;
    var lastLogLimit = 300;
    var branchesLoaded = false;
    var branchesSeq = 0;
    var branchesFilterQ = '';
    var branchesSig = '';
    var branchesAll = [];
    var branchesWorktrees = [];
    var branchesShell = null;
    var pendingJumpToHead = false;
    var scrollToVisibleHead = null;
    var headPulseTimer = null;
    var headAncestorsFor = null;
    var headAncestors = new Set();
    var mergeOrRebaseBusy = false;

    function currentBranchTarget() {
      if (status && !status.detached && status.branch) return status.branch;
      if (status && status.detached && status.head && status.head.hash) {
        return '分离 HEAD (' + status.head.hash + ')';
      }
      return '当前分支';
    }

    function formatSourceLabel(source, explicitLabel) {
      if (explicitLabel) return explicitLabel;
      var text = String(source || '');
      if (/^[0-9a-f]{12,64}$/i.test(text)) return text.slice(0, 7);
      return text;
    }

    function isCommitAncestorOfHead(hash) {
      if (!hash) return false;
      var currentHead = status && status.head && status.head.fullHash;
      if (currentHead) {
        if (hash === currentHead) return true;
        return headAncestorsFor === currentHead && headAncestors.has(hash);
      }
      return Boolean(headAncestorsFor && headAncestors.has(hash));
    }

    function isHeadRef(ref) {
      return ref === 'HEAD' || String(ref || '').indexOf('HEAD -> ') === 0;
    }

    function isHeadCommit(commit) {
      if (!commit) return false;
      if (Array.isArray(commit.refs) && commit.refs.some(isHeadRef)) return true;
      return !!(status && status.head && status.head.fullHash && commit.hash === status.head.fullHash);
    }

    function isDetachedHeadCommit(commit) {
      if (!commit) return false;
      if (Array.isArray(commit.refs)) {
        if (commit.refs.some(function (r) { return r.indexOf('HEAD -> ') === 0; })) return false;
        if (commit.refs.indexOf('HEAD') !== -1) return true;
      }
      return isHeadCommit(commit) && !!(status && status.detached);
    }

    function jumpToHead() {
      if (disposed || activeTab !== 'history') return;
      if (scrollToVisibleHead && scrollToVisibleHead()) return;
      if (!(status && status.head)) return;
      var needsReload = !!historyServerSearch || !!logRef || !!historyAnchor || (status.detached && logScope === 'local');
      var hadClientFilter = !!historyFilterText;
      historyFilterText = '';
      historyServerSearch = '';
      logRef = null;
      historyAnchor = null;
      if (status.detached && logScope === 'local') logScope = 'all';
      api.setParams({ logRef: null, logScope: logScope });
      pendingJumpToHead = true;
      syncHistoryTools();
      if (!needsReload && hadClientFilter && lastLogData) {
        rerenderCurrentHistory();
        return;
      }
      historyJson = '';
      loadHistory();
    }

    function closeToolMenu(opts) {
      if (!activeToolMenu) return;
      var cur = activeToolMenu;
      activeToolMenu = null;
      if (cur.menu && cur.menu.isConnected) cur.menu.remove();
      if (cur.trigger) cur.trigger.setAttribute('aria-expanded', 'false');
      document.removeEventListener('mousedown', onToolMenuOutside, true);
      document.removeEventListener('keydown', onToolMenuKeydown, true);
      removePopoverBack(opts);
    }
    function onToolMenuOutside(e) {
      if (!activeToolMenu) return;
      if (activeToolMenu.menu.contains(e.target) || (activeToolMenu.trigger && activeToolMenu.trigger.contains(e.target))) return;
      closeToolMenu();
    }
    function onToolMenuKeydown(e) {
      if (!activeToolMenu || e.key !== 'Escape') return;
      var trigger = activeToolMenu.trigger;
      e.preventDefault();
      e.stopPropagation();
      closeToolMenu();
      if (trigger && trigger.focus) trigger.focus();
    }
    function openToolMenu(trigger, menu, coords) {
      var sameTrigger = activeToolMenu && trigger && activeToolMenu.trigger === trigger;
      closeAllMenus();
      if (sameTrigger) return false;
      var vw = window.innerWidth || 1200;
      var vh = window.innerHeight || 720;
      menu.style.position = 'fixed';
      menu.style.zIndex = 'var(--z-block-menu, 13200)';
      if (coords) {
        menu.style.left = Math.max(8, Math.min(coords.x, vw - 240)) + 'px';
        menu.style.top = Math.max(8, Math.min(coords.y, vh - 260)) + 'px';
      } else if (trigger) {
        var rect = trigger.getBoundingClientRect();
        var mw = 230;
        menu.style.left = Math.max(8, Math.min(rect.right - mw, vw - mw - 8)) + 'px';
        menu.style.top = Math.max(8, Math.min(rect.bottom + 4, vh - 280)) + 'px';
        trigger.setAttribute('aria-expanded', 'true');
      }
      document.body.appendChild(menu);
      var mRect = menu.getBoundingClientRect ? menu.getBoundingClientRect() : null;
      if (mRect && mRect.width > 0 && mRect.height > 0) {
        if (mRect.right > vw - 8) menu.style.left = Math.max(8, vw - mRect.width - 8) + 'px';
        if (mRect.bottom > vh - 8) menu.style.top = Math.max(8, vh - mRect.height - 8) + 'px';
      }
      activeToolMenu = { trigger: trigger || null, menu: menu };
      document.addEventListener('mousedown', onToolMenuOutside, true);
      document.addEventListener('keydown', onToolMenuKeydown, true);
      pushPopoverBack('关闭菜单', function () { closeToolMenu({ fromPopstate: true }); });
      return true;
    }

    function closeAllMenus(opts) {
      closeRefMenu(opts);
      closeBranchMenu(opts);
      closeWorktreeMenu(opts);
      closeToolMenu(opts);
    }

    function toggleModeMenu() {
      var menu = el('div', 'blk-menu git-tool-menu git-mode-menu');
      menu.setAttribute('role', 'menu');
      GRAPH_MODES.forEach(function (item) {
        var row = el('button', 'blk-menu-item git-mode-item' + (graphMode === item.id ? ' is-active' : ''));
        row.type = 'button';
        row.setAttribute('role', 'menuitemradio');
        row.setAttribute('aria-checked', String(graphMode === item.id));
        row.innerHTML = icon(item.icon);
        var txt = el('div', 'git-mode-item-text');
        txt.append(el('span', 'blk-menu-label', item.label), el('span', 'blk-muted git-mode-desc', item.desc));
        row.appendChild(txt);
        if (graphMode === item.id) {
          var chk = el('span', 'git-mode-check');
          chk.innerHTML = icon('check');
          row.appendChild(chk);
        }
        row.addEventListener('click', function () {
          closeToolMenu();
          if (graphMode === item.id) return;
          graphMode = item.id;
          api.setParams({ graphMode: graphMode });
          syncHistoryTools();
          rerenderCurrentHistory();
        });
        menu.appendChild(row);
      });
      openToolMenu(modeBtn, menu);
    }

    function toggleFilterMenu() {
      var menu = el('div', 'blk-menu git-tool-menu git-filter-menu');
      menu.setAttribute('role', 'dialog');
      menu.setAttribute('aria-label', '历史筛选与排序');

      var relLabel = el('label', 'blk-switch git-filter-switch');
      var relInput = el('input');
      relInput.type = 'checkbox';
      relInput.checked = excludeReleases;
      relInput.addEventListener('change', function () {
        excludeReleases = relInput.checked;
        api.setParams({ excludeReleases: excludeReleases });
        closeToolMenu();
        syncHistoryTools();
        historyJson = '';
        loadHistory();
      });
      relLabel.append(relInput, el('span', 'blk-switch-track'), el('span', '', '隐藏 releases/*'));
      menu.appendChild(relLabel);

      menu.appendChild(el('div', 'blk-menu-section', '提交排序'));
      [['topo', '拓扑顺序'], ['date', '时间顺序']].forEach(function (pair) {
        var b = el('button', 'blk-menu-item' + (logOrder === pair[0] ? ' is-active' : ''));
        b.type = 'button';
        b.innerHTML = icon(logOrder === pair[0] ? 'check' : 'history');
        b.appendChild(el('span', 'blk-menu-label', pair[1]));
        b.addEventListener('click', function () {
          closeToolMenu();
          if (logOrder === pair[0]) return;
          logOrder = pair[0];
          api.setParams({ logOrder: logOrder });
          syncHistoryTools();
          historyJson = '';
          loadHistory();
        });
        menu.appendChild(b);
      });

      menu.appendChild(el('div', 'blk-menu-section', '分支范围'));
      [['all', '全部分支'], ['current', '仅当前分支'], ['local', '仅本地分支']].forEach(function (pair) {
        var b = el('button', 'blk-menu-item' + (!logRef && logScope === pair[0] ? ' is-active' : ''));
        b.type = 'button';
        b.innerHTML = icon(!logRef && logScope === pair[0] ? 'check' : 'branch');
        b.appendChild(el('span', 'blk-menu-label', pair[1]));
        b.addEventListener('click', function () {
          closeToolMenu();
          logScope = pair[0];
          logRef = null;
          api.setParams({ logScope: logScope, logRef: null });
          syncHistoryTools();
          historyJson = '';
          loadHistory();
        });
        menu.appendChild(b);
      });

      if (logRef || historyServerSearch) {
        var resetBtn = button('清除当前分支/搜索筛选', function () {
          closeToolMenu();
          logRef = null;
          logScope = 'all';
          historyServerSearch = '';
          historyFilterText = '';
          api.setParams({ logRef: null, logScope: 'all' });
          syncHistoryTools();
          historyJson = '';
          loadHistory();
        }, { icon: 'close', className: 'blk-btn-ghost blk-btn-small git-filter-clear' });
        menu.appendChild(resetBtn);
      }

      openToolMenu(filterBtn, menu);
    }

    function toggleLogSearch() {
      historySearchOpen = !historySearchOpen;
      if (!historySearchOpen) {
        historyFilterText = '';
        var hadServer = !!historyServerSearch;
        historyServerSearch = '';
        syncHistoryTools();
        if (hadServer) { historyJson = ''; loadHistory(); }
        else rerenderCurrentHistory();
        return;
      }
      syncHistoryTools();
      rerenderCurrentHistory();
      var inp = historyView.querySelector('.git-log-search-input');
      if (inp) inp.focus();
    }

    function toggleCompareMode() {
      compareMode = !compareMode;
      if (!compareMode) {
        compareBase = null;
        compareHead = null;
      }
      syncHistoryTools();
      rerenderCurrentHistory();
    }

    function openActionDialog(options) {
      return new Promise(function (resolve) {
        var previous = document.activeElement;
        var overlay = el('div', 'blk-dialog-overlay');
        var box = el('div', 'blk-dialog git-action-dialog' + (options.danger ? ' is-danger' : ''));
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.appendChild(el('h3', 'blk-dialog-title', options.title));
        if (options.message) box.appendChild(el('p', 'blk-dialog-message', options.message));
        var body = el('div', 'git-action-dialog-body');
        if (options.render) options.render(body);
        box.appendChild(body);
        var row = el('div', 'blk-dialog-actions');
        var cancel = button(options.cancelLabel || '取消', function () { finish(null); }, { className: 'blk-btn-ghost' });
        var ok = button(options.confirmLabel || '执行', function () { finish(options.value ? options.value() : true); }, {
          className: options.danger ? 'blk-btn-danger-solid' : 'blk-btn-primary',
        });
        row.append(cancel, ok);
        box.appendChild(row);
        overlay.appendChild(box);
        document.body.appendChild(overlay);
        var finished = false;
        var dialogBackId = 'git-action-dialog:' + api.id;
        var dialogBackPushed = Boolean(
          isMobileMode()
          && window.AnymuxBackStack
          && typeof window.AnymuxBackStack.push === 'function'
          && window.AnymuxBackStack.push({
            id: dialogBackId,
            level: 4,
            label: options.title || '操作确认',
            onBack: function (info) {
              finish(null, { fromPopstate: Boolean(info && info.source === 'popstate') });
            },
          })
        );
        function finish(val, finishOpts) {
          if (finished) return;
          finished = true;
          overlay.remove();
          if (dialogBackPushed && window.AnymuxBackStack && typeof window.AnymuxBackStack.remove === 'function') {
            dialogBackPushed = false;
            window.AnymuxBackStack.remove(dialogBackId, { fromPopstate: Boolean(finishOpts && finishOpts.fromPopstate) });
          }
          if (!isMobileMode() && previous && previous.focus && previous.isConnected) {
            previous.focus({ preventScroll: true });
          }
          resolve(val);
        }
        overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) finish(null); });
        overlay.addEventListener('keydown', function (e) {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null); }
          else if (e.key === 'Enter' && !e.isComposing && e.target && e.target.tagName === 'INPUT' && e.target.type !== 'radio') {
            e.preventDefault();
            finish(options.value ? options.value() : true);
          }
        });
        setTimeout(function () {
          if (finished || isMobileMode()) return;
          (box.querySelector('select,input') || ok).focus();
        }, 0);
      });
    }

    function pickRefAndRun(kind) {
      if (!status) return;
      var isMerge = kind === 'merge';
      var title = isMerge ? '合并分支到 ' + (status.branch || 'HEAD') : '将 ' + (status.branch || 'HEAD') + ' 变基到';
      var pickedBranch = '';
      var strategy = 'no-ff';
      c.get('/api/git/branches', target).then(function (data) {
        var listBranches = (data && data.branches || []).filter(function (b) {
          return !b.current && !(b.remote && /^origin\/releases\//.test(b.name));
        });
        if (!listBranches.length) { toast('没有可供选择的分支'); return; }
        pickedBranch = listBranches[0].name;
        openActionDialog({
          title: title,
          confirmLabel: isMerge ? '开始合并' : '开始变基',
          render: function (body) {
            var select = el('select', 'blk-input git-dialog-select');
            listBranches.forEach(function (b) {
              var opt = document.createElement('option');
              opt.value = b.name;
              opt.textContent = (b.remote ? '[远程] ' : '[本地] ') + b.name + (b.date ? ' (' + b.date + ')' : '');
              select.appendChild(opt);
            });
            select.addEventListener('change', function () { pickedBranch = select.value; });
            body.appendChild(select);
            if (isMerge) {
              var opts = el('div', 'git-strategy-list');
              [['no-ff', '保留合并提交'], ['ff-only', '仅允许快进'], ['squash', '压缩为单个提交']].forEach(function (pair, i) {
                var lbl = el('label', 'git-strategy-item');
                var r = el('input');
                r.type = 'radio';
                r.name = 'git-merge-strategy';
                r.value = pair[0];
                r.checked = i === 0;
                r.addEventListener('change', function () { if (r.checked) strategy = pair[0]; });
                lbl.append(r, el('span', '', pair[1]));
                opts.appendChild(lbl);
              });
              body.appendChild(opts);
            }
          },
          value: function () { return { branch: pickedBranch, strategy: strategy }; },
        }).then(function (res) {
          if (!res || !res.branch) return;
          runMergeOrRebase(kind, res.branch, res.strategy, res.branch);
        });
      }).catch(function (err) { toast(errorText(err), { error: true }); });
    }

    function runMergeOrRebase(kind, source, strategy, displayLabel) {
      if (mergeOrRebaseBusy) return Promise.resolve();
      mergeOrRebaseBusy = true;
      var endpoint = kind === 'merge' ? '/api/git/merge' : '/api/git/rebase';
      var body = kind === 'merge' ? { source: source, strategy: strategy || 'no-ff' } : { onto: source };
      var label = formatSourceLabel(source, displayLabel);
      var targetBranch = currentBranchTarget();
      var done = ui.busy(branchBtn, kind === 'merge' ? '合并中' : '变基中');
      return c.send('POST', endpoint, Object.assign(body, target)).then(function (res) {
        done();
        mergeOrRebaseBusy = false;
        var isUpToDate = Boolean(
          res && (
            res.status === 'up_to_date'
            || res.alreadyUpToDate
            || (typeof res.output === 'string' && /already up[- ]to[- ]date|is up to date|已经是最新/i.test(res.output))
          )
        );
        if (res && res.status === 'conflict') {
          toast((kind === 'merge' ? '合并 ' : '变基到 ') + label + ' 存在冲突，请在更改视图中解决', { error: true });
          historyAnchor = null;
          pendingCommit = null;
          historyJson = '';
          historyLoaded = false;
          show('changes');
        } else if (isUpToDate) {
          if (kind === 'merge' && (strategy === 'squash' || res.squashed) && res.hasChanges === false) {
            toast('当前分支 ' + targetBranch + ' 与 ' + label + ' 没有可压缩的差异');
          } else {
            toast(kind === 'merge'
              ? ('当前分支 ' + targetBranch + ' 已包含 ' + label + '，无需合并')
              : ('当前分支 ' + targetBranch + ' 已基于 ' + label + '，无需变基'));
          }
        } else if (kind === 'merge' && (strategy === 'squash' || (res && res.squashed))) {
          toast('已将 ' + label + ' 压缩合并到暂存区，请提交');
          historyAnchor = null;
          pendingCommit = null;
          historyJson = '';
          historyLoaded = false;
          show('changes');
        } else {
          toast(kind === 'merge'
            ? ('已将 ' + label + ' 合并到 ' + targetBranch)
            : ('已将当前分支变基到 ' + label));
          historyAnchor = null;
          pendingCommit = null;
          setSavedCommit(null);
          if (logRef && (!status || logRef !== status.branch)) {
            logRef = null;
            api.setParams({ logRef: null });
            syncHistoryTools();
          }
          historyJson = '';
          historyLoaded = false;
        }
        return load(true);
      }).catch(function (err) {
        done();
        mergeOrRebaseBusy = false;
        toast(errorText(err), { error: true });
      });
    }

    function promptCreateTag(commitHash) {
      var tagName = '';
      var tagMsg = '';
      openActionDialog({
        title: '创建标签' + (commitHash && commitHash !== 'HEAD' ? ' @ ' + commitHash.slice(0, 7) : ''),
        confirmLabel: '创建标签',
        render: function (body) {
          var nameIn = el('input', 'blk-input');
          nameIn.placeholder = '例如 v1.2.0';
          nameIn.addEventListener('input', function () { tagName = nameIn.value.trim(); });
          var msgIn = el('input', 'blk-input');
          msgIn.placeholder = '可选：附注说明（留空则创建轻量标签）';
          msgIn.style.marginTop = '8px';
          msgIn.addEventListener('input', function () { tagMsg = msgIn.value.trim(); });
          body.append(nameIn, msgIn);
        },
        value: function () { return { name: tagName, message: tagMsg }; },
      }).then(function (res) {
        if (!res || !res.name) return;
        c.send('POST', '/api/git/tag', Object.assign({ name: res.name, commit: commitHash || 'HEAD', message: res.message }, target))
          .then(function () { toast('已创建标签 ' + res.name); historyLoaded = false; return load(true); })
          .catch(function (err) { toast(errorText(err), { error: true }); });
      });
    }

    function promptReset(commit) {
      var mode = 'mixed';
      openActionDialog({
        title: '重置当前分支到 ' + commit.short,
        message: '目标提交：' + commit.subject,
        confirmLabel: '执行重置',
        danger: true,
        render: function (body) {
          var opts = el('div', 'git-strategy-list');
          [
            ['soft', '软重置 · 保留暂存区和工作区'],
            ['mixed', '混合重置 · 保留工作区，清空暂存区'],
            ['hard', '硬重置 · 丢弃所有未提交改动'],
          ].forEach(function (pair) {
            var lbl = el('label', 'git-strategy-item' + (pair[0] === 'hard' ? ' is-danger' : ''));
            var r = el('input');
            r.type = 'radio';
            r.name = 'git-reset-mode';
            r.value = pair[0];
            r.checked = pair[0] === mode;
            r.addEventListener('change', function () { if (r.checked) mode = pair[0]; });
            lbl.append(r, el('span', '', pair[1]));
            opts.appendChild(lbl);
          });
          body.appendChild(opts);
        },
        value: function () { return mode; },
      }).then(function (pickedMode) {
        if (!pickedMode) return;
        c.send('POST', '/api/git/reset', Object.assign({ commit: commit.hash, mode: pickedMode }, target))
          .then(function () {
            toast('已以 ' + pickedMode + ' 模式重置到 ' + commit.short);
            historyLoaded = false;
            return load(true);
          }).catch(function (err) { toast(errorText(err), { error: true }); });
      });
    }

    function openLazygitInTerminal() {
      var ctx = ui.selectedContext ? ui.selectedContext() : {};
      var paneId = ctx && ctx.paneId;
      if (!paneId) { toast('未找到当前焦点终端窗格，请在终端内运行 lazygit'); return; }
      var repoRoot = (status && status.root) || target.path || '.';
      var cmd = 'cd "' + repoRoot.replace(/"/g, '\\"') + '" && lazygit';
      c.send('POST', '/api/agent-docs/prefill', { paneId: paneId, text: cmd }).then(function () {
        toast('已填入 lazygit 启动命令');
      }).catch(function (err) { toast(errorText(err), { error: true }); });
    }

    function gitMoreEntries() {
      var noRepo = function () { return !status; };
      return [
        { icon: 'history', label: '按文件查看历史 / Blame…', isDisabled: noRepo, run: function () { if (status) toggleFileHistoryPicker(moreBtn); } },
        { icon: 'down', label: '拉取（Pull）', isDisabled: noRepo, run: function () { if (status) sync('pull', pullBtn); } },
        { icon: 'up', label: '推送（Push）', isDisabled: noRepo, run: function () { if (status) sync('push', pushBtn); } },
        { icon: 'fetch', label: '获取远程更新', isDisabled: noRepo, run: function () { if (status) sync('fetch', refreshBtn); } },
        { icon: 'folder', label: '仓库与 Worktree…', isDisabled: noRepo, run: function () { if (status) toggleWorktreeMenu(); } },
        { icon: 'filter', label: '历史筛选与排序…', isDisabled: noRepo, run: function () {
          if (!status) return;
          if (activeTab !== 'history') show('history');
          toggleFilterMenu();
        } },
        { icon: 'merge', label: '合并分支…', isDisabled: noRepo, run: function () { if (status) pickRefAndRun('merge'); } },
        { icon: 'rebase', label: '变基到分支…', isDisabled: noRepo, run: function () { if (status) pickRefAndRun('rebase'); } },
        { icon: 'stash', label: '贮藏工作区改动…', isDisabled: noRepo, run: function () { if (status) promptStashPush(); } },
        { icon: 'tag', label: '创建标签…', isDisabled: noRepo, run: function () { if (status) promptCreateTag('HEAD'); } },
        { icon: 'terminal', label: '在终端打开 Lazygit', isDisabled: noRepo, run: function () { if (status) openLazygitInTerminal(); } },
      ];
    }

    function toggleMoreMenu() {
      if (isMobileMode() && window.ContextMenu && typeof window.ContextMenu.open === 'function') {
        closeAllMenus();
        window.ContextMenu.open({
          label: 'Git 操作',
          anchor: moreBtn,
          items: gitMoreEntries().map(function (item) {
            return {
              label: item.label,
              icon: icon(item.icon),
              disabled: typeof item.isDisabled === 'function' ? !!item.isDisabled() : !!item.disabled,
              action: function () { item.run(); },
            };
          }),
        });
        return;
      }
      var menu = el('div', 'blk-menu git-tool-menu git-more-menu');
      menu.setAttribute('role', 'menu');
      gitMoreEntries().forEach(function (item) {
        var row = el('button', 'blk-menu-item');
        row.type = 'button';
        row.setAttribute('role', 'menuitem');
        row.disabled = typeof item.isDisabled === 'function' ? !!item.isDisabled() : !!item.disabled;
        row.innerHTML = icon(item.icon);
        row.appendChild(el('span', 'blk-menu-label', item.label));
        row.addEventListener('click', function () {
          closeToolMenu();
          item.run();
        });
        menu.appendChild(row);
      });
      openToolMenu(moreBtn, menu);
    }

    function openCommitContextMenu(commit, triggerOrEvent) {
      var menu = el('div', 'blk-menu git-tool-menu git-commit-menu');
      menu.setAttribute('role', 'menu');
      var targetBranch = currentBranchTarget();
      var isSelfHead = isHeadCommit(commit);
      var alreadyInHead = isSelfHead || isCommitAncestorOfHead(commit.hash);
      var hasActiveOp = Boolean(status && status.mergeState);
      var mergeDisabled = hasActiveOp || alreadyInHead;
      var mergeLabel = hasActiveOp
        ? '合并到当前分支（有未完成操作）'
        : isSelfHead
          ? ('合并到 ' + targetBranch + '（当前提交）')
          : alreadyInHead
            ? ('合并到 ' + targetBranch + '（已包含）')
            : ('合并到当前分支（' + targetBranch + '）');
      var mergeTitle = hasActiveOp
        ? '当前仓库有未完成的合并/变基操作，请先在更改视图处理'
        : isSelfHead
          ? ('当前分支 ' + targetBranch + ' 就在该提交上')
          : alreadyInHead
            ? ('当前分支 ' + targetBranch + ' 已包含该提交，无需合并')
            : ('将提交 ' + (commit.short || commit.hash.slice(0, 7)) + ' 合并到 ' + targetBranch);
      var entries = [
        { icon: 'plus', label: '从此提交新建分支…', run: function () {
          ui.promptText({ title: '基于 ' + commit.short + ' 新建分支', placeholder: '新分支名…', confirmLabel: '创建并切换' })
            .then(function (name) {
              if (!name || !name.trim()) return;
              c.send('POST', '/api/git/checkout', Object.assign({ branch: name.trim(), create: true, from: commit.hash }, target))
                .then(function () { toast('已创建并切换到 ' + name.trim()); historyLoaded = false; return load(true); })
                .catch(function (err) { toast(errorText(err), { error: true }); });
            });
        } },
        { icon: 'merge', label: mergeLabel, title: mergeTitle, disabled: mergeDisabled, run: function () { runMergeOrRebase('merge', commit.hash, 'no-ff', commit.short || commit.hash.slice(0, 7)); } },
        { icon: 'cherryPick', label: '遴选此提交', run: function () {
          c.send('POST', '/api/git/cherry-pick', Object.assign({ commit: commit.hash }, target)).then(function (res) {
            if (res && res.status === 'conflict') { toast('遴选发生冲突，请在更改视图解决', { error: true }); show('changes'); }
            else { toast('已遴选 ' + commit.short); historyLoaded = false; }
            return load(true);
          }).catch(function (err) { toast(errorText(err), { error: true }); });
        } },
        { icon: 'revert', label: '还原此提交', run: function () {
          ui.confirmAction({ title: '还原提交 ' + commit.short + '？', message: commit.subject, confirmLabel: '生成还原提交' })
            .then(function (ok) {
              if (!ok) return;
              c.send('POST', '/api/git/revert', Object.assign({ commit: commit.hash }, target)).then(function (res) {
                if (res && res.status === 'conflict') { toast('还原发生冲突，请在更改视图解决', { error: true }); show('changes'); }
                else { toast('已还原 ' + commit.short); historyLoaded = false; }
                return load(true);
              }).catch(function (err) { toast(errorText(err), { error: true }); });
            });
        } },
        { icon: 'tag', label: '创建标签…', run: function () { promptCreateTag(commit.hash); } },
        { icon: 'compare', label: '作为对比起点', run: function () {
          compareMode = true;
          compareBase = commit.hash;
          compareHead = null;
          syncHistoryTools();
          rerenderCurrentHistory();
        } },
        { icon: 'undo', label: '重置当前分支到此提交…', danger: true, run: function () { promptReset(commit); } },
        { icon: 'copy', label: '复制完整哈希', run: function () {
          if (navigator.clipboard) navigator.clipboard.writeText(commit.hash).then(function () { toast('已复制 ' + commit.hash); });
        } },
      ];
      entries.forEach(function (item) {
        var row = el('button', 'blk-menu-item' + (item.danger ? ' blk-btn-danger' : ''));
        row.type = 'button';
        row.setAttribute('role', 'menuitem');
        if (item.disabled) row.disabled = true;
        if (item.title) row.title = item.title;
        row.innerHTML = icon(item.icon);
        row.appendChild(el('span', 'blk-menu-label', item.label));
        row.addEventListener('click', function () {
          if (row.disabled) return;
          closeToolMenu();
          item.run();
        });
        menu.appendChild(row);
      });
      if (triggerOrEvent && typeof triggerOrEvent.clientX === 'number') {
        openToolMenu(null, menu, { x: triggerOrEvent.clientX, y: triggerOrEvent.clientY });
      } else {
        openToolMenu(triggerOrEvent, menu);
      }
    }

    function closeRefMenu(opts) {
      if (!openRefMenu) return;
      var menu = openRefMenu;
      var trigger = openRefButton;
      openRefMenu = null;
      openRefButton = null;
      if (typeof menu.hidePopover === 'function') {
        try { menu.hidePopover(); } catch (_) {}
      }
      menu.hidden = true;
      if (trigger) trigger.setAttribute('aria-expanded', 'false');
      document.removeEventListener('mousedown', onRefMenuOutside, true);
      document.removeEventListener('keydown', onRefMenuKeydown, true);
      removePopoverBack(opts);
    }
    function onRefMenuOutside(e) {
      if (openRefMenu && !openRefMenu.contains(e.target) && (!openRefButton || !openRefButton.contains(e.target))) {
        closeRefMenu();
      }
    }
    function onRefMenuKeydown(e) {
      if (!openRefMenu || e.key !== 'Escape') return;
      var trigger = openRefButton;
      e.preventDefault();
      e.stopPropagation();
      closeRefMenu();
      if (trigger && trigger.focus) trigger.focus();
    }
    function openRefMenuFor(menu, trigger) {
      closeAllMenus();
      var rect = trigger.getBoundingClientRect();
      menu.style.left = Math.max(12, Math.min(rect.left, window.innerWidth - 332)) + 'px';
      menu.style.top = Math.max(12, Math.min(rect.bottom + 4, window.innerHeight - 180)) + 'px';
      menu.hidden = false;
      if (typeof menu.showPopover === 'function') {
        try { menu.showPopover(); } catch (_) {}
      }
      trigger.setAttribute('aria-expanded', 'true');
      openRefMenu = menu;
      openRefButton = trigger;
      document.addEventListener('mousedown', onRefMenuOutside, true);
      document.addEventListener('keydown', onRefMenuKeydown, true);
      pushPopoverBack('关闭引用菜单', function () { closeRefMenu({ fromPopstate: true }); });
    }

    // --- history ---
    var GRAPH_COLORS = 8;
    function graphNode(graph, layout, width, nodeFlags) {
      var node = el('span', 'git-graph');
      node.setAttribute('aria-hidden', 'true');
      if (layout) {
        node.classList.add('is-drawn');
        node.style.width = 'var(--git-graph-width, ' + width + 'px)';
        var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 ' + width + ' 100');
        svg.setAttribute('preserveAspectRatio', 'none');
        // Keep track coordinates fixed when the text gutter becomes narrower.
        svg.style.width = width + 'px';
        layout.edges.forEach(function (edge) {
          var path = document.createElementNS(svg.namespaceURI, 'path');
          var x1 = edge.x1 * 14 + 8, x2 = edge.x2 * 14 + 8;
          var d;
          if (x1 === x2) d = 'M' + x1 + ' ' + edge.y1 + 'V' + edge.y2;
          else if (edge.y1 === 0 && edge.y2 === 100) d = 'M' + x1 + ' 0C' + x1 + ' 55 ' + x2 + ' 45 ' + x2 + ' 100';
          else if (edge.y1 === 0 && edge.y2 === 50) d = 'M' + x1 + ' 0C' + x1 + ' 28 ' + x2 + ' 22 ' + x2 + ' 50';
          else d = 'M' + x1 + ' ' + edge.y1 + 'C' + x1 + ' 80 ' + x2 + ' 70 ' + x2 + ' ' + edge.y2;
          path.setAttribute('d', d);
          path.setAttribute('class', 'git-graph-edge git-g' + edge.color + (edge.boundary ? ' is-boundary' : ''));
          path.setAttribute('data-from', edge.from.join(' '));
          path.setAttribute('data-to', edge.to);
          path.setAttribute('vector-effect', 'non-scaling-stroke');
          svg.appendChild(path);
        });
        if (!layout.collapsed) {
          var headCls = nodeFlags && nodeFlags.isHead ? (' is-head' + (nodeFlags.isDetached ? ' is-detached' : '')) : '';
          var dot = el('span', 'git-graph-dot git-g' + layout.color + (layout.merge ? ' is-merge' : '') + headCls);
          dot.style.left = (layout.column * 14 + 8) + 'px';
          node.append(svg, dot);
        } else {
          var foldDot = el('span', 'git-graph-dot is-fold git-g' + layout.color);
          foldDot.style.left = (layout.column * 14 + 8) + 'px';
          node.append(svg, foldDot);
        }
        return node;
      }
      // Older Nodes do not yet return parents: preserve their graph rather than
      // guessing relationships from the visible order of commits.
      for (var i = 0; i < graph.length; i++) {
        var ch = graph.charAt(i);
        if (ch === ' ') { node.appendChild(document.createTextNode(' ')); continue; }
        node.appendChild(el('span', 'git-g' + (Math.floor(i / 2) % GRAPH_COLORS), ch === '*' ? '●' : ch));
      }
      return node;
    }

    function findCommitRow(rows, hash) {
      return (rows || []).find(function (row) { return row.commit && row.commit.hash === hash; }) || null;
    }

    function computeLayoutWithFallback(commits) {
      if (!commits.every(function (commit) { return Array.isArray(commit.parents); })) return null;
      var headHash = status && status.head && status.head.fullHash ? status.head.fullHash : null;
      if (window.GitGraphLayout && GitGraphLayout.computeGraph) {
        return GitGraphLayout.computeGraph(commits, {
          mode: graphMode,
          headHash: headHash,
          expandedIds: expandedSmartlogIds,
          expandedMerges: expandedFirstParentMerges,
        });
      }
      return commitGraph(commits, headHash);
    }

    function rerenderCurrentHistory() {
      if (!lastLogData) return;
      renderHistoryData(lastLogData, lastLogLimit);
    }

    function renderHistoryData(data, limit) {
      if (graphFrame !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(graphFrame);
        graphFrame = null;
      }
      lastLogData = data;
      lastLogLimit = limit;
      var logPane = el('div', 'git-log-pane');
      var log = el('div', 'git-log');
      log.setAttribute('role', 'listbox');
      log.setAttribute('aria-label', '提交历史');
      log.tabIndex = 0;
      var headJumpPill = el('button', 'git-head-jump');
      headJumpPill.type = 'button';
      headJumpPill.hidden = true;
      headJumpPill.addEventListener('click', function () { jumpToHead(); });
      logPane.append(log, headJumpPill);

      var stickyHeader = el('div', 'git-history-sticky-head');

      if (historyAnchor) {
        var anchorBar = el('div', 'git-log-anchor');
        anchorBar.appendChild(el('span', 'git-log-anchor-label', '仅显示 ' + historyAnchor.slice(0, 7) + ' 及更早提交'));
        anchorBar.appendChild(button('查看最新', function () {
          historyAnchor = null;
          pendingCommit = null;
          setSavedCommit(null);
          loadHistory();
        }, { className: 'blk-btn-ghost blk-btn-small' }));
        stickyHeader.appendChild(anchorBar);
      }

      if (logRef || historyServerSearch || (logScope && logScope !== 'all')) {
        var scopeBanner = el('div', 'git-log-scope-bar');
        var scopeParts = [];
        if (logRef) scopeParts.push('分支：' + logRef);
        else if (logScope === 'current') scopeParts.push('范围：仅当前分支');
        else if (logScope === 'local') scopeParts.push('范围：仅本地分支');
        if (historyServerSearch) scopeParts.push('搜索：' + historyServerSearch);
        scopeBanner.appendChild(el('span', 'git-log-anchor-label', scopeParts.join(' · ')));
        scopeBanner.appendChild(button('重置', function () {
          logRef = null;
          logScope = 'all';
          historyServerSearch = '';
          api.setParams({ logRef: null, logScope: 'all' });
          syncHistoryTools();
          historyJson = '';
          loadHistory();
        }, { className: 'blk-btn-ghost blk-btn-small' }));
        stickyHeader.appendChild(scopeBanner);
      }

      if (historySearchOpen) {
        var searchBar = el('div', 'git-log-search');
        var searchInp = el('input', 'blk-input git-log-search-input');
        searchInp.placeholder = '搜索提交、作者或哈希';
        searchInp.value = historyFilterText || historyServerSearch || '';
        searchInp.addEventListener('input', function () {
          historyFilterText = searchInp.value;
          applyClientSearchFilter();
        });
        searchInp.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
            e.preventDefault();
            historyServerSearch = searchInp.value.trim();
            historyFilterText = '';
            syncHistoryTools();
            historyJson = '';
            loadHistory();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            toggleLogSearch();
          }
        });
        var clearSearch = iconButton('close', '关闭搜索', function () { toggleLogSearch(); }, 'blk-btn-small');
        searchBar.append(searchInp, clearSearch);
        stickyHeader.appendChild(searchBar);
      }

      if (compareMode) {
        var cmpBar = el('div', 'git-compare-bar');
        var cmpText = !compareBase ? '对比模式：点击选择起点提交 (A)'
          : !compareHead ? '已选 A=' + compareBase.slice(0, 7) + ' · 请选择终点提交 (B)'
            : '正在对比 ' + compareBase.slice(0, 7) + ' .. ' + compareHead.slice(0, 7);
        cmpBar.appendChild(el('span', 'git-compare-label', cmpText));
        if (compareBase && compareHead) {
          cmpBar.appendChild(button('交换', function () {
            var tmp = compareBase;
            compareBase = compareHead;
            compareHead = tmp;
            rerenderCurrentHistory();
          }, { className: 'blk-btn-ghost blk-btn-small' }));
        }
        cmpBar.appendChild(button('退出', function () { toggleCompareMode(); }, { className: 'blk-btn-ghost blk-btn-small' }));
        stickyHeader.appendChild(cmpBar);
      }

      var detail = el('div', 'git-log-detail');
      detail.appendChild(ui.emptyState('commit', '选择一个提交', ''));
      var previousLog = historyView.querySelector('.git-log');
      var previousDetail = historyView.querySelector('.git-log-detail');
      var listTop = previousLog ? previousLog.scrollTop : 0;
      var detailTop = previousDetail ? previousDetail.scrollTop : 0;
      var detailLeft = previousDetail ? previousDetail.scrollLeft : 0;
      var hadOpenCommit = previousDetail ? previousDetail.__openCommit : null;
      var openHash = hadOpenCommit;
      if (!compareMode && openHash && data.rows.some(function (row) { return row.commit && row.commit.hash === openHash; })) {
        detail = previousDetail;
      } else {
        openHash = null;
        if (previousDetail) {
          previousDetail.__commit = null;
          stopLazyDiffs();
          disposePreviews(previousDetail);
        }
        if (!compareMode && (hadOpenCommit || (activeTab === 'history' && mobileDetailOpen))) {
          if (!pendingCommit && hadOpenCommit && savedCommit === hadOpenCommit) {
            setSavedCommit(null);
          }
          closeMobileDetail();
        }
      }

      var commitRows = [];
      var foldRows = [];
      var cachedEdges = null;
      var lineageCache = new Map();
      var lastTracedKey = null;
      var commits = data.rows.filter(function (row) { return row.commit; }).map(function (row) { return row.commit; });
      var graph = computeLayoutWithFallback(commits);
      if (!graph) log.classList.add('is-legacy-graph');

      if (graph && graph.laneHeaders && graph.laneHeaders.length) {
        var laneHead = el('div', 'git-lane-headers');
        laneHead.style.paddingLeft = (graph.width + 10) + 'px';
        graph.laneHeaders.forEach(function (lh) {
          var pill = el('span', 'git-lane-pill git-g' + lh.color, lh.label);
          pill.title = lh.label;
          laneHead.appendChild(pill);
        });
        stickyHeader.appendChild(laneHead);
      }
      if (stickyHeader.childElementCount > 0) {
        log.appendChild(stickyHeader);
      }

      function getLineage(hash) {
        if (!hash) return null;
        if (lineageCache.has(hash)) return lineageCache.get(hash);
        var lineage = window.GitGraphLayout && GitGraphLayout.computeLineage
          ? GitGraphLayout.computeLineage(commits, hash)
          : null;
        if (lineage && graph && Array.isArray(graph.items)) {
          graph.items.forEach(function (item) {
            if (item.kind === 'collapsed' && Array.isArray(item.commits) && item.commits.some(function (c) { return lineage.ancestors.has(c.hash); })) {
              lineage.ancestors.add(item.hash);
            }
          });
        }
        lineageCache.set(hash, lineage);
        return lineage;
      }

      var headRowCommit = commits.find(isHeadCommit) || null;
      var headLineageHash = (headRowCommit && headRowCommit.hash) || (status && status.head && status.head.fullHash) || null;
      var headLineage = headLineageHash ? getLineage(headLineageHash) : null;
      if (headLineage && headLineage.ancestors && headLineage.ancestors.size) {
        headAncestorsFor = headLineageHash;
        headAncestors = headLineage.ancestors;
      } else if (headLineageHash && commits.some(function (c) { return c.hash === headLineageHash; })) {
        var byHashFallback = new Map(commits.map(function (c) { return [c.hash, c]; }));
        var fallbackAncestors = new Set([headLineageHash]);
        var queue = [headLineageHash];
        while (queue.length) {
          var curHash = queue.shift();
          var curCommit = byHashFallback.get(curHash);
          if (!curCommit || !Array.isArray(curCommit.parents)) continue;
          curCommit.parents.forEach(function (p) {
            if (!fallbackAncestors.has(p)) {
              fallbackAncestors.add(p);
              if (byHashFallback.has(p)) queue.push(p);
            }
          });
        }
        headAncestorsFor = headLineageHash;
        headAncestors = fallbackAncestors;
      } else {
        headAncestorsFor = null;
        headAncestors = new Set();
      }

      function traceGraph(hash) {
        var key = hash || '';
        if (key === lastTracedKey) return;
        lastTracedKey = key;
        log.classList.toggle('is-tracing', !!hash);
        var lineage = getLineage(hash);
        var tracedSet = lineage ? lineage.ancestors : (hash ? new Set([hash]) : null);
        if (!cachedEdges) cachedEdges = Array.prototype.slice.call(log.querySelectorAll('.git-graph-edge'));
        cachedEdges.forEach(function (edge) {
          var fromList = edge.getAttribute('data-from').split(' ');
          var toHash = edge.getAttribute('data-to');
          var on = hash
            ? (lineage && lineage.isAncestorEdge
              ? lineage.isAncestorEdge(fromList, toHash)
              : (fromList.indexOf(hash) !== -1 || toHash === hash))
            : false;
          edge.classList.toggle('is-traced', !!on);
        });
        commitRows.forEach(function (rowEl) {
          if (!hash) {
            rowEl.classList.remove('is-traced', 'is-dimmed');
            return;
          }
          var on = tracedSet.has(rowEl.dataset.hash);
          rowEl.classList.toggle('is-traced', on);
          rowEl.classList.toggle('is-dimmed', !on);
        });
        foldRows.forEach(function (foldEl) {
          if (!hash) {
            foldEl.classList.remove('is-traced', 'is-dimmed');
            return;
          }
          var on = tracedSet.has(foldEl.dataset.hash);
          foldEl.classList.toggle('is-traced', on);
          foldEl.classList.toggle('is-dimmed', !on);
        });
      }

      function findVisibleHeadRow() {
        return commitRows.find(function (r) { return r.dataset.head === 'true' && !r.hidden; }) || null;
      }

      var headJumpState = 'hidden'; // 'hidden' | 'up' | 'down' | 'up:detached' | 'down:detached'
      var headJumpTopInset = -1;

      function setHeadPillContent(arrowText, detached) {
        headJumpPill.replaceChildren();
        headJumpPill.appendChild(el('span', 'git-head-jump-arrow', arrowText));
        var pin = el('span', 'git-head-jump-icon');
        pin.setAttribute('aria-hidden', 'true');
        pin.innerHTML = icon('headPin');
        headJumpPill.appendChild(pin);
        headJumpPill.appendChild(el('span', 'git-head-jump-text', 'HEAD'));
        headJumpPill.classList.toggle('is-detached', !!detached);
      }

      function hideHeadJumpPill() {
        if (headJumpState === 'hidden') return;
        headJumpState = 'hidden';
        headJumpTopInset = -1;
        headJumpPill.hidden = true;
        headJumpPill.classList.remove('is-top', 'is-bottom', 'is-detached');
        delete headJumpPill.dataset.direction;
        headJumpBtn.classList.remove('has-badge');
      }

      function updateHeadJumpUI() {
        var headRow = findVisibleHeadRow();
        if (!headRow || log.clientHeight <= 0) {
          hideHeadJumpPill();
          return;
        }
        var topInset = 0;
        var stickyHeadEl = log.querySelector('.git-history-sticky-head');
        if (stickyHeadEl) {
          topInset = stickyHeadEl.offsetHeight || 0;
          if (!topInset && typeof stickyHeadEl.getBoundingClientRect === 'function') {
            topInset = Math.round(stickyHeadEl.getBoundingClientRect().height || 0);
          }
        } else {
          var searchBarEl = log.querySelector('.git-log-search');
          if (searchBarEl) topInset += searchBarEl.offsetHeight || 0;
          var laneHeadEl = log.querySelector('.git-lane-headers');
          if (laneHeadEl) topInset += laneHeadEl.offsetHeight || 0;
        }

        var viewTop = log.scrollTop + topInset;
        var viewBottom = log.scrollTop + log.clientHeight;
        var rowTop = headRow.offsetTop;
        var rowBottom = rowTop + (headRow.offsetHeight || 32);
        var detached = headRow.dataset.headDetached === 'true';

        if (rowBottom <= viewTop + 2) {
          var upState = detached ? 'up:detached' : 'up';
          if (headJumpState !== upState) {
            headJumpState = upState;
            setHeadPillContent('↑', detached);
            headJumpPill.classList.add('is-top');
            headJumpPill.classList.remove('is-bottom');
            headJumpPill.style.bottom = '';
            headJumpPill.dataset.direction = 'up';
            headJumpPill.setAttribute('aria-label', '向上定位到 HEAD');
            headJumpPill.title = '向上定位到 HEAD (h)';
            headJumpPill.hidden = false;
            headJumpBtn.classList.add('has-badge');
          }
          if (headJumpTopInset !== topInset) {
            headJumpTopInset = topInset;
            headJumpPill.style.top = (topInset + 8) + 'px';
          }
        } else if (rowTop >= viewBottom - 2) {
          var downState = detached ? 'down:detached' : 'down';
          if (headJumpState !== downState) {
            headJumpState = downState;
            headJumpTopInset = -1;
            setHeadPillContent('↓', detached);
            headJumpPill.classList.add('is-bottom');
            headJumpPill.classList.remove('is-top');
            headJumpPill.style.top = '';
            headJumpPill.style.bottom = '10px';
            headJumpPill.dataset.direction = 'down';
            headJumpPill.setAttribute('aria-label', '向下定位到 HEAD');
            headJumpPill.title = '向下定位到 HEAD (h)';
            headJumpPill.hidden = false;
            headJumpBtn.classList.add('has-badge');
          }
        } else {
          hideHeadJumpPill();
        }
      }

      scrollToVisibleHead = function () {
        var headRow = findVisibleHeadRow();
        if (!headRow) return false;
        var isNativeScroll = typeof headRow.scrollIntoView === 'function'
          && String(headRow.scrollIntoView).indexOf('[native code]') !== -1;
        if (typeof headRow.scrollIntoView === 'function') {
          headRow.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
        if (!isNativeScroll && log.clientHeight > 0) {
          log.scrollTop = Math.max(0, headRow.offsetTop - Math.max(0, (log.clientHeight - (headRow.offsetHeight || 32)) / 2));
        }
        commitRows.forEach(function (r) { r.classList.remove('is-head-pulse'); });
        headRow.classList.add('is-head-pulse');
        clearTimeout(headPulseTimer);
        headPulseTimer = setTimeout(function () {
          headRow.classList.remove('is-head-pulse');
        }, 650);
        updateHeadJumpUI();
        fitGraphGutter();
        if (!compareMode && !detail.__openCommit) {
          var targetRow = findCommitRow(data.rows, headRow.dataset.hash);
          if (targetRow && targetRow.commit) openCommit(targetRow.commit, headRow);
        }
        return true;
      };

      function applyClientSearchFilter() {
        var q = String(historyFilterText || '').trim().toLowerCase();
        var markQ = String(historyFilterText || historyServerSearch || '').trim();
        commitRows.forEach(function (rowEl) {
          if (!q) {
            rowEl.hidden = false;
          } else {
            var hay = (rowEl.dataset.searchText || '').toLowerCase();
            rowEl.hidden = hay.indexOf(q) === -1;
          }
          if (!rowEl.hidden) {
            setHighlightedText(rowEl.querySelector('.git-subject'), markQ);
            setHighlightedText(rowEl.querySelector('.git-hash'), markQ);
          }
        });
        updateHeadJumpUI();
      }

      if (graph && Array.isArray(graph.items)) {
        graph.items.forEach(function (item, idx) {
          var layout = graph.rows[idx];
          if (item.kind === 'collapsed') {
            var foldLine = el('div', 'git-log-row is-collapsed-run');
            foldLine.dataset.hash = item.hash;
            foldRows.push(foldLine);
            foldLine.appendChild(graphNode('', layout, graph.width));
            foldLine.__graphWidth = layout && layout.width;
            var foldBtn = el('button', 'git-collapsed-btn', '展开 ' + item.count + ' 个线性提交');
            foldBtn.type = 'button';
            foldBtn.addEventListener('click', function () {
              expandedSmartlogIds.add(item.id);
              rerenderCurrentHistory();
            });
            foldLine.appendChild(foldBtn);
            log.appendChild(foldLine);
            return;
          }
          var commit = item.commit;
          var line = buildCommitRowElement(commit, '', layout, graph.width, item, idx);
          log.appendChild(line);
        });
      } else {
        var drawnIndex = 0;
        data.rows.forEach(function (row, rowIndex) {
          if (graph && !row.commit) return;
          var layout = graph && graph.rows[drawnIndex++];
          if (!row.commit) {
            var spacer = el('div', 'git-log-row');
            spacer.appendChild(graphNode(row.graph, layout, graph && graph.width));
            log.appendChild(spacer);
            return;
          }
          var line = buildCommitRowElement(row.commit, row.graph, layout, graph && graph.width, null, rowIndex);
          log.appendChild(line);
        });
      }

      function buildCommitRowElement(commit, asciiGraph, layout, graphWidth, metaItem, rowIndex) {
        var isSub = metaItem && metaItem.kind === 'subcommit';
        var isHead = isHeadCommit(commit);
        var isDetached = isDetachedHeadCommit(commit);
        var line = el('div', 'git-log-row has-commit' + (isSub ? ' is-subcommit' : '') + (isHead ? ' is-head' : '') + (isDetached ? ' is-head-detached' : ''));
        line.dataset.hash = commit.hash;
        if (isHead) line.dataset.head = 'true';
        if (isDetached) line.dataset.headDetached = 'true';
        line.appendChild(graphNode(asciiGraph, layout, graphWidth, { isHead: isHead, isDetached: isDetached }));
        line.__graphWidth = layout && layout.width;
        commitRows.push(line);
        var isSelected = compareMode
          ? (commit.hash === compareBase || commit.hash === compareHead)
          : commit.hash === openHash;
        if (isSelected) line.classList.add('is-active');
        if (compareMode && commit.hash === compareBase) line.classList.add('is-compare-base');
        if (compareMode && commit.hash === compareHead) line.classList.add('is-compare-head');
        line.setAttribute('role', 'option');
        line.id = api.id + '-commit-' + commit.hash;
        line.setAttribute('aria-selected', String(isSelected));
        line.setAttribute('aria-label', commit.subject + '，' + commit.author + '，' + commit.date
          + (isHead ? (isDetached ? '，当前分离 HEAD' : '，当前 HEAD') : '')
          + (commit.parents && commit.parents.length > 1 ? '，合并提交' : ''));
        line.title = commit.subject;
        line.dataset.searchText = [commit.subject, commit.author, commit.short, commit.hash].concat(commit.refs || []).join(' ');

        var subject = el('span', 'git-subject', commit.subject);
        var labels = el('span', 'git-log-labels');
        var summarizeOpts = { remotes: status && status.remotes, upstream: status && status.upstream };
        var entries = (window.GitGraphLayout && GitGraphLayout.summarizeRefs)
          ? GitGraphLayout.summarizeRefs(commit.refs || [], summarizeOpts)
          : (commit.refs || []).map(function (ref) {
            var head = ref === 'HEAD' || ref.indexOf('HEAD -> ') === 0;
            var detached = ref === 'HEAD';
            return {
              kind: detached ? 'detached-head' : ref.indexOf('tag: ') === 0 ? 'tag' : ref.indexOf('/') !== -1 ? 'remote' : 'local',
              name: detached ? 'HEAD' : ref.replace(/^HEAD -> /, '').replace(/^tag: /, ''),
              isHead: head,
              isDetached: detached,
              syncedRemotes: [],
              absorbedRemoteHeads: [],
              rawRefs: [ref],
            };
          });
        if (isHead && !entries.some(function (e) { return e.isHead; })) {
          entries.unshift({
            kind: isDetached ? 'detached-head' : 'local',
            name: isDetached ? 'HEAD' : ((status && status.branch) || 'HEAD'),
            isHead: true,
            isDetached: isDetached,
            syncedRemotes: [],
            absorbedRemoteHeads: [],
            rawRefs: ['HEAD'],
          });
        }

        function renderRefBadge(entry, inMenu) {
          var cls = 'git-ref';
          if (entry.isHead) cls += ' is-head';
          if (entry.isDetached) cls += ' is-detached';
          if (entry.kind === 'tag') cls += ' is-tag';
          else if (entry.kind === 'remote') cls += ' is-remote';
          if (entry.syncedRemotes && entry.syncedRemotes.length) cls += ' is-synced';
          var badge = el('span', cls);
          if (entry.isHead) {
            var hIcon = el('span', 'git-ref-icon is-head-icon');
            hIcon.setAttribute('aria-hidden', 'true');
            hIcon.innerHTML = icon('headPin');
            badge.appendChild(hIcon);
          } else if (entry.kind === 'remote') {
            var rIcon = el('span', 'git-ref-icon is-remote-icon');
            rIcon.setAttribute('aria-hidden', 'true');
            rIcon.innerHTML = icon('remote');
            badge.appendChild(rIcon);
          }
          badge.appendChild(el('span', 'git-ref-label', entry.name));
          if (!inMenu && entry.syncedRemotes && entry.syncedRemotes.length) {
            var sIcon = el('span', 'git-ref-icon is-sync-icon');
            sIcon.setAttribute('aria-hidden', 'true');
            sIcon.innerHTML = icon('remote');
            badge.appendChild(sIcon);
          }
          if (inMenu && entry.syncedRemotes && entry.syncedRemotes.length) {
            var sMeta = el('span', 'git-ref-sync-meta');
            sMeta.innerHTML = icon('remote');
            sMeta.appendChild(el('span', '', entry.syncedRemotes.join(', ')));
            badge.appendChild(sMeta);
          }
          var tipParts = [];
          if (entry.isDetached) tipParts.push('HEAD (分离头指针)');
          else if (entry.isHead) tipParts.push('HEAD -> ' + entry.name);
          else if (entry.kind === 'tag') tipParts.push('tag: ' + entry.name);
          else tipParts.push(entry.name);
          if (entry.syncedRemotes && entry.syncedRemotes.length) {
            tipParts.push('已同步远端：' + entry.syncedRemotes.map(function (r) { return r + '/' + entry.name; }).join(', '));
          }
          if (entry.absorbedRemoteHeads && entry.absorbedRemoteHeads.length) {
            tipParts.push('远端默认分支：' + entry.absorbedRemoteHeads.join(', '));
          }
          var tipText = tipParts.join(' · ');
          badge.title = tipText;
          badge.setAttribute('aria-label', tipText);
          return badge;
        }

        if (entries.length) labels.appendChild(renderRefBadge(entries[0], false));
        if (entries.length > 1) {
          var refMenu = el('div', 'blk-menu git-ref-menu');
          refMenu.id = api.id + '-refs-' + rowIndex;
          refMenu.hidden = true;
          if (typeof refMenu.showPopover === 'function') refMenu.setAttribute('popover', 'manual');
          refMenu.addEventListener('click', function (e) { e.stopPropagation(); });
          entries.forEach(function (entry) { refMenu.appendChild(renderRefBadge(entry, true)); });
          var allRawRefs = [];
          entries.forEach(function (entry) {
            (entry.rawRefs || []).forEach(function (r) { allRawRefs.push(r); });
          });
          var moreRefs = button('+' + (entries.length - 1), function (e) {
            e.stopPropagation();
            if (openRefMenu === refMenu) { closeRefMenu(); return; }
            openRefMenuFor(refMenu, moreRefs);
          }, { className: 'blk-btn-ghost blk-btn-small git-ref-more', title: (allRawRefs.length ? allRawRefs : (commit.refs || [])).join('\n') });
          moreRefs.setAttribute('aria-label', '查看全部 ' + entries.length + ' 个引用');
          moreRefs.setAttribute('aria-controls', refMenu.id);
          moreRefs.setAttribute('aria-haspopup', 'true');
          moreRefs.setAttribute('aria-expanded', 'false');
          labels.append(moreRefs, refMenu);
        }
        if (metaItem && metaItem.mergedCount > 0) {
          var foldMergeBtn = button((metaItem.expanded ? '−' : '+') + metaItem.mergedCount, function (e) {
            e.stopPropagation();
            if (expandedFirstParentMerges.has(commit.hash)) expandedFirstParentMerges.delete(commit.hash);
            else expandedFirstParentMerges.add(commit.hash);
            rerenderCurrentHistory();
          }, { className: 'blk-btn-ghost blk-btn-small git-merge-fold-btn', title: '展开或收起合并进来的 ' + metaItem.mergedCount + ' 个提交' });
          labels.appendChild(foldMergeBtn);
        }
        var meta = el('span', 'git-log-meta');
        meta.append(el('span', 'git-hash', commit.short), el('span', 'git-log-author', commit.author), el('span', '', commit.date));
        line.append(subject, labels, meta);
        line.addEventListener('mouseenter', function () { traceGraph(commit.hash); });
        line.addEventListener('contextmenu', function (e) {
          e.preventDefault();
          openCommitContextMenu(commit, e);
        });
        line.addEventListener('click', function () {
          if (compareMode) {
            if (!compareBase) {
              compareBase = commit.hash;
              rerenderCurrentHistory();
              return;
            }
            if (!compareHead) {
              compareHead = commit.hash;
              rerenderCurrentHistory();
              return;
            }
            compareBase = commit.hash;
            compareHead = null;
            rerenderCurrentHistory();
            return;
          }
          openCommit(commit, line, { openDetail: true });
        });
        return line;
      }

      if (!data.rows.length) log.appendChild(ui.emptyState('commit', historyServerSearch ? '没有找到匹配的提交' : '还没有提交', ''));
      if (data.rows.length >= limit) {
        log.appendChild(button('加载更多', function () { loadHistory(limit + 500); }, { className: 'blk-btn-ghost blk-btn-small git-more' }));
      }
      log.addEventListener('keydown', function (e) {
        if (document.activeElement !== log.querySelector('.git-log-search-input') && !e.ctrlKey && !e.metaKey && !e.altKey) {
          if (e.key === '/') {
            e.preventDefault();
            if (!historySearchOpen) toggleLogSearch();
            return;
          }
          if (e.key === 'h' || e.key === 'H') {
            e.preventDefault();
            jumpToHead();
            return;
          }
        }
        var index = commitRows.findIndex(function (r) { return r.classList.contains('is-active'); });
        var next = null;
        if (e.key === 'ArrowDown' || e.key === 'j') next = commitRows[Math.min(commitRows.length - 1, index + 1)];
        else if (e.key === 'ArrowUp' || e.key === 'k') next = commitRows[Math.max(0, index - 1)];
        if (next) { e.preventDefault(); next.click(); next.scrollIntoView({ block: 'nearest' }); }
      });
      log.addEventListener('mouseleave', function () { traceGraph(detail.__openCommit); });
      log.addEventListener('focus', function () { traceGraph(detail.__openCommit); });
      closeRefMenu();
      historyView.replaceChildren(logPane, historyGrip, detail);
      applyClientSearchFilter();
      traceGraph(openHash);
      if (openHash) log.setAttribute('aria-activedescendant', api.id + '-commit-' + openHash);
      log.scrollTop = listTop;
      if (openHash) {
        detail.scrollTop = detailTop;
        detail.scrollLeft = detailLeft;
      }
      if (compareMode && compareBase && compareHead) {
        openCompare(compareBase, compareHead, { openDetail: true });
      }
      // Only visible tracks reserve space beside the text. A complicated merge
      // hundreds of rows below must not indent the entire commit list.
      fitGraphGutter = function () {
        updateHeadJumpUI();
        if (!graph || !log.clientHeight) return;
        if (graph.mode === 'lanes') {
          log.style.setProperty('--git-graph-width', graph.width + 'px');
          return;
        }
        var top = log.scrollTop, bottom = top + log.clientHeight;
        var width = 18;
        for (var i = 0; i < commitRows.length; i++) {
          var row = commitRows[i], rowTop = row.offsetTop;
          if (rowTop > bottom) break;
          if (rowTop + row.offsetHeight > top) width = Math.max(width, row.__graphWidth);
        }
        log.style.setProperty('--git-graph-width', width + 'px');
      };
      log.addEventListener('scroll', function () {
        closeRefMenu();
        if (typeof requestAnimationFrame !== 'function') {
          fitGraphGutter();
          return;
        }
        if (graphFrame !== null) return;
        graphFrame = requestAnimationFrame(function () {
          graphFrame = null;
          if (disposed) return;
          fitGraphGutter();
        });
      }, { passive: true });
      if (historyResize) {
        historyResize.disconnect();
        historyResize.observe(historyView);
        historyResize.observe(log);
      }
      fitGraphGutter();

      if (pendingCommit) {
        var requested = findCommitRow(data.rows, pendingCommit);
        if (requested) {
          var requestedLine = commitRows.find(function (line) { return line.id === api.id + '-commit-' + pendingCommit; });
          pendingCommit = null;
          if (requestedLine) {
            openCommit(requested.commit, requestedLine, { openDetail: canUseDetailBackStack() });
            requestedLine.scrollIntoView({ block: 'nearest' });
          }
        }
      }
      if (pendingJumpToHead) {
        pendingJumpToHead = false;
        scrollToVisibleHead();
      }

      function renderDetailFileBrowser(card, res, scopeKey, loadFileDiffFn, versionBuilder, mobileTitle) {
        var diffText = res.diff || '';
        var files = res.files || [];
        var commitAnchor = /^[0-9a-f]{7,40}$/i.test(String(scopeKey || '')) ? scopeKey : null;
        var fileRows = [];
        var diffs = el('div', 'git-commit-diffs');
        var asked = detail.__commit;
        var mobileBar = buildMobileDetailBar(mobileTitle);
        var currentFileState = null;
        var commitScrollTop = null;
        var lazyShownCount = 0;
        var lazyLoadedPaths = new Set();
        var mobileBarSig = null;
        var cancelRestoreScroll = null;

        function syncDetailBarHeight() {
          var detailBar = detail.querySelector('.git-mobile-detail-bar');
          var h = (detailBar && detailBar.offsetHeight)
            || (detailBar && detailBar.getBoundingClientRect ? Math.round(detailBar.getBoundingClientRect().height) : 0)
            || 0;
          if (h > 0 && root.style) {
            root.style.setProperty('--git-detail-bar-h', h + 'px');
          }
          return h;
        }

        function diffIsCurrent(node) {
          return !disposed && detail.__commit === asked && detail.parentNode === historyView
            && diffs.parentNode === detail && diffs.contains(node);
        }

        function markFile(picked) {
          fileRows.forEach(function (r) {
            var on = r.file === picked;
            r.row.classList.toggle('is-active', on);
            r.row.setAttribute('aria-selected', String(on));
          });
        }

        function captureMobileBarFocusKey() {
          var active = typeof document !== 'undefined' ? document.activeElement : null;
          if (!active || !mobileBar.contains(active)) return null;
          if (active.classList.contains('git-mobile-all-files-btn')) return 'all-files';
          if (active.classList.contains('git-mobile-back-btn')) return 'back-list';
          if (active.classList.contains('git-mobile-file-more-btn')) return 'more';
          if (active.closest && active.closest('.git-mobile-mode-switch')) return 'mode:' + (active.textContent || '').trim();
          return null;
        }

        function restoreMobileBarFocus(key) {
          if (!key) return;
          var targetBtn = null;
          if (key === 'all-files') targetBtn = mobileBar.querySelector('.git-mobile-all-files-btn');
          else if (key === 'back-list') targetBtn = mobileBar.querySelector('.git-mobile-back-btn');
          else if (key === 'more') targetBtn = mobileBar.querySelector('.git-mobile-file-more-btn');
          else if (key.indexOf('mode:') === 0) {
            var modeLabel = key.slice(5);
            targetBtn = Array.prototype.find.call(
              mobileBar.querySelectorAll('.git-mobile-mode-switch .blk-btn'),
              function (b) { return (b.textContent || '').trim() === modeLabel; }
            ) || null;
          }
          if (targetBtn && typeof targetBtn.focus === 'function') targetBtn.focus();
        }

        function restoreMobileDetailBar() {
          var sig = 'overview:' + (mobileTitle || '');
          if (mobileBarSig === sig) {
            mobileBar.classList.remove('is-morphed');
            return;
          }
          var focusKey = captureMobileBarFocusKey();
          mobileBarSig = sig;
          mobileBar.classList.remove('is-morphed');
          var kids = [makeMobileBackButton('返回列表')];
          if (mobileTitle) {
            var titleEl = el('span', 'git-mobile-detail-title', mobileTitle);
            titleEl.title = mobileTitle;
            kids.push(titleEl);
          }
          mobileBar.replaceChildren.apply(mobileBar, kids);
          restoreMobileBarFocus(focusKey);
        }

        function morphMobileDetailBar(st) {
          if (!st || !isMobileMode()) {
            root.classList.remove('is-mobile-file-open');
            restoreMobileDetailBar();
            return;
          }
          var file = st.file;
          var versions = st.versions;
          var mode = st.mode;
          var side = st.side;
          var fileKey = st.fileKey;
          var hasPreview = Boolean(versions && (versions.before || versions.after));
          var parts = splitPath(file.path);

          root.classList.add('is-mobile-file-open');
          var sig = 'file:' + file.path + '\u0000' + (file.from || '') + '\u0000' + mode + '\u0000' + side + '\u0000' + (hasPreview ? '1' : '0');
          if (mobileBarSig === sig && mobileBar.classList.contains('is-morphed')) {
            return;
          }
          var focusKey = captureMobileBarFocusKey();
          mobileBarSig = sig;
          mobileBar.classList.add('is-morphed');

          var allBtn = button('全部文件', function () { showAll(); }, {
            icon: 'chevron-left',
            className: 'blk-btn-ghost blk-btn-small git-mobile-back-btn git-mobile-all-files-btn',
          });
          allBtn.setAttribute('aria-label', '全部文件');

          var fname = el('span', 'git-mobile-file-name', parts.name);
          fname.title = (file.from ? file.from + ' → ' : '') + file.path;

          var barKids = [allBtn, fname];
          if (hasPreview) {
            var seg = el('div', 'blk-segmented git-mobile-mode-switch');
            seg.setAttribute('aria-label', '显示方式');
            [['diff', '差异'], ['preview', '预览']].forEach(function (pair) {
              var b = button(pair[1], function () {
                if (viewMode === pair[0] && mode === pair[0]) return;
                viewMode = pair[0];
                diffAskedFor = pair[0] === 'diff' ? fileKey : null;
                showFile(file);
              }, { className: (mode === pair[0] ? 'is-active ' : '') + 'blk-btn-small' });
              b.setAttribute('aria-pressed', String(mode === pair[0]));
              seg.appendChild(b);
            });
            barKids.push(seg);
          }

          var moreBtn = iconButton('more', '文件操作菜单', function () {
            var menu = el('div', 'blk-menu git-tool-menu git-mobile-file-menu');
            menu.setAttribute('role', 'menu');
            menu.setAttribute('aria-label', '文件操作');

            if (mode === 'preview' && versions && versions.before && versions.after) {
              [['before', '改动前'], ['after', '改动后']].forEach(function (pair) {
                var active = side === pair[0];
                var item = el('button', 'blk-menu-item' + (active ? ' is-active' : ''));
                item.type = 'button';
                item.setAttribute('role', 'menuitemradio');
                item.setAttribute('aria-checked', String(active));
                item.innerHTML = icon(active ? 'check' : 'history');
                item.appendChild(el('span', 'blk-menu-label', pair[1]));
                item.addEventListener('click', function () {
                  closeToolMenu();
                  if (viewSide === pair[0]) return;
                  viewSide = pair[0];
                  showFile(file);
                });
                menu.appendChild(item);
              });
              menu.appendChild(el('div', 'blk-menu-sep'));
            }

            if (mode === 'diff') {
              var wrapItem = el('button', 'blk-menu-item' + (mobileWrapDiff ? ' is-active' : ''));
              wrapItem.type = 'button';
              wrapItem.setAttribute('role', 'menuitemcheckbox');
              wrapItem.setAttribute('aria-checked', String(mobileWrapDiff));
              wrapItem.innerHTML = icon(mobileWrapDiff ? 'check' : 'changes');
              wrapItem.appendChild(el('span', 'blk-menu-label', '自动换行'));
              wrapItem.addEventListener('click', function () {
                closeToolMenu();
                mobileWrapDiff = !mobileWrapDiff;
                root.classList.toggle('is-wrap-diff', isMobileMode() ? mobileWrapDiff : wrapDiff);
                root.querySelectorAll('.git-wrap-toggle').forEach(function (b) { b.setAttribute('aria-pressed', String(mobileWrapDiff)); });
              });
              menu.appendChild(wrapItem);
              menu.appendChild(el('div', 'blk-menu-sep'));
            }

            var histItem = el('button', 'blk-menu-item');
            histItem.type = 'button';
            histItem.setAttribute('role', 'menuitem');
            histItem.innerHTML = icon('history');
            histItem.appendChild(el('span', 'blk-menu-label', '查看文件历史'));
            histItem.addEventListener('click', function () {
              closeToolMenu();
              openFileHistory(file.path, { fileTab: 'history', commit: commitAnchor });
            });
            menu.appendChild(histItem);

            var blameItem = el('button', 'blk-menu-item');
            blameItem.type = 'button';
            blameItem.setAttribute('role', 'menuitem');
            blameItem.innerHTML = icon('blame');
            blameItem.appendChild(el('span', 'blk-menu-label', '查看逐行 Blame'));
            blameItem.addEventListener('click', function () {
              closeToolMenu();
              openFileHistory(file.path, { fileTab: 'blame' });
            });
            menu.appendChild(blameItem);

            var diskItem = el('button', 'blk-menu-item');
            diskItem.type = 'button';
            diskItem.setAttribute('role', 'menuitem');
            diskItem.innerHTML = icon('file');
            diskItem.appendChild(el('span', 'blk-menu-label', '打开磁盘上的这个文件'));
            diskItem.addEventListener('click', function () {
              closeToolMenu();
              if (window.FilePreview) FilePreview.openFile(rootPath(file.path), null);
            });
            menu.appendChild(diskItem);

            var listItem = el('button', 'blk-menu-item');
            listItem.type = 'button';
            listItem.setAttribute('role', 'menuitem');
            listItem.innerHTML = icon('chevron-left');
            listItem.appendChild(el('span', 'blk-menu-label', '返回提交列表'));
            listItem.addEventListener('click', function () {
              closeToolMenu();
              closeMobileDetail();
            });
            menu.appendChild(listItem);

            openToolMenu(moreBtn, menu);
          }, 'blk-btn-small git-mobile-file-more-btn');
          moreBtn.setAttribute('aria-expanded', 'false');
          barKids.push(moreBtn);

          mobileBar.replaceChildren.apply(mobileBar, barKids);
          restoreMobileBarFocus(focusKey);
        }

        detail.__restoreMobileDetailBar = function () {
          currentFileState = null;
          commitScrollTop = null;
          lazyShownCount = 0;
          lazyLoadedPaths.clear();
          if (cancelRestoreScroll) cancelRestoreScroll();
          root.classList.remove('is-mobile-file-open');
          var dupBar = diffs.querySelector('.git-commit-file-bar');
          if (dupBar) dupBar.hidden = false;
          restoreMobileDetailBar();
          syncDetailBarHeight();
        };
        detail.__syncMobileFileHeader = function () {
          var mobile = isMobileMode();
          var dupBar = diffs.querySelector('.git-commit-file-bar');
          var openPreview = diffs.querySelector('.git-preview');
          if (mobile && currentFileState && mobileFileOpen) {
            if (dupBar) dupBar.hidden = true;
            morphMobileDetailBar(currentFileState);
          } else {
            if (dupBar) dupBar.hidden = false;
            root.classList.remove('is-mobile-file-open');
            restoreMobileDetailBar();
          }
          if (openPreview && openPreview.isConnected && currentFileState) {
            syncPreviewHeight(dupBar, openPreview);
          } else {
            syncDetailBarHeight();
          }
        };

        function syncPreviewHeight(barEl, preview) {
          if (!preview) return;
          var mobile = isMobileMode();
          var detailBarH = syncDetailBarHeight();
          var barOffsetH = mobile ? 0 : ((barEl && barEl.offsetHeight) || 0);
          var minPreviewH = mobile ? 0 : 320;
          if (!mobile || detail.clientHeight > 0) {
            preview.style.height = Math.max(minPreviewH, detail.clientHeight - detailBarH - barOffsetH - 28) + 'px';
          } else {
            preview.style.height = '';
          }
        }

        function bringUp(barEl, preview) {
          var mobile = isMobileMode();
          var detailBarH = syncDetailBarHeight();
          var anchorEl = mobile
            ? (preview || diffs.querySelector('.git-commit-file-diff') || diffs)
            : barEl;
          if (mobile) {
            detail.scrollTop = 0;
            detail.scrollLeft = 0;
            var anchorRect = anchorEl.getBoundingClientRect();
            var detailRect = detail.getBoundingClientRect();
            if (anchorRect.top > detailRect.top + detailBarH + 16) {
              detail.scrollTop = Math.max(0, anchorRect.top - detailRect.top - detailBarH - 8);
            }
          } else {
            detail.scrollTop += anchorEl.getBoundingClientRect().top - detail.getBoundingClientRect().top - detailBarH - 8;
          }
          syncPreviewHeight(barEl, preview);
        }

        function showAll(opts) {
          closeToolMenu(opts);
          var restoreOverviewTop = commitScrollTop;
          var targetLazyShown = lazyShownCount;
          commitScrollTop = null;
          currentFileState = null;
          mobileFileOpen = false;
          mobileFileCloseFn = null;
          root.classList.remove('is-mobile-file-open');
          restoreMobileDetailBar();
          syncDetailBarHeight();
          if (mobileFilePushed && window.AnymuxBackStack && typeof window.AnymuxBackStack.remove === 'function') {
            mobileFilePushed = false;
            window.AnymuxBackStack.remove(MOBILE_FILE_BACK_ID, {
              fromPopstate: Boolean(opts && opts.fromPopstate),
              syncHistory: !(opts && opts.syncHistory === false),
            });
          } else {
            mobileFilePushed = false;
          }
          markFile(null);
          stopLazyDiffs();
          disposePreviews(diffs);
          detail.__restoreDone = null;
          if (res.diffOmitted) {
            var restoreDone = showAllLazily(targetLazyShown);
            detail.__restoreDone = restoreDone || null;
            if (cancelRestoreScroll) cancelRestoreScroll();
            if (restoreOverviewTop != null) {
              detail.scrollTop = restoreOverviewTop;
              if (restoreDone) {
                var restoreCancelled = false;
                var userMoved = false;
                var onRestoreScroll = function () { userMoved = true; };
                var detachRestoreListeners = function () {
                  detail.removeEventListener('wheel', onRestoreScroll);
                  detail.removeEventListener('touchstart', onRestoreScroll);
                };
                cancelRestoreScroll = function () {
                  restoreCancelled = true;
                  cancelRestoreScroll = null;
                  detachRestoreListeners();
                };
                detail.addEventListener('wheel', onRestoreScroll, { once: true, passive: true });
                detail.addEventListener('touchstart', onRestoreScroll, { once: true, passive: true });
                restoreDone.then(function () {
                  if (!restoreCancelled) {
                    detachRestoreListeners();
                    cancelRestoreScroll = null;
                  }
                  if (!disposed && !restoreCancelled && !userMoved && !currentFileState && detail.__commit === asked) {
                    detail.scrollTop = restoreOverviewTop;
                  }
                });
              }
            }
            return;
          }
          ui.renderDiffInto(diffs, diffText, {
            maxLines: INLINE_DIFF_LINES,
            layout: effectiveDiffLayout(),
            emptyTitle: '没有文本改动', emptyText: '这个范围只改了二进制文件或文件权限。',
          });
          if (restoreOverviewTop != null) detail.scrollTop = restoreOverviewTop;
        }

        function showAllLazily(targetShown) {
          diffs.replaceChildren();
          var waiting = [];
          var running = 0;
          var active = true;
          var restorePromises = [];
          var restoreCancelResolvers = [];
          var pump = function () {
            while (active && running < LAZY_DIFFS_AT_ONCE && waiting.length) {
              running += 1;
              var done = function () { running -= 1; pump(); };
              waiting.shift()().then(done, done);
            }
          };
          var want = function (fn) { if (active) { waiting.push(fn); pump(); } };
          var enqueueRestored = function (fn) {
            var settledOne = false;
            var resolveOne;
            var p = new Promise(function (resolve) {
              resolveOne = function () {
                if (settledOne) return;
                settledOne = true;
                resolve();
              };
            });
            restoreCancelResolvers.push(resolveOne);
            restorePromises.push(p);
            want(function () {
              if (!active) {
                resolveOne();
                return Promise.resolve();
              }
              return Promise.resolve(fn()).then(resolveOne, resolveOne);
            });
          };
          var observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
              if (!entry.isIntersecting) return;
              observer.unobserve(entry.target);
              want(entry.target.__loadDiff);
            });
          }, { root: detail, rootMargin: '800px 0px' }) : null;
          cancelLazyDiffs = function () {
            active = false;
            waiting = [];
            if (observer) observer.disconnect();
            var resolvers = restoreCancelResolvers.slice();
            restoreCancelResolvers.length = 0;
            resolvers.forEach(function (resolveOne) { resolveOne(); });
            if (cancelRestoreScroll) cancelRestoreScroll();
          };
          var addSection = function (file) {
            var section = el('section', 'blk-diff-filebox git-lazy-file');
            var head = el('button', 'blk-diff-filehead');
            head.type = 'button';
            head.title = '单独查看这个文件';
            head.appendChild(el('span', 'blk-diff-filename', file.path));
            var stats = el('span', 'blk-diff-stats');
            if (file.binary) stats.appendChild(el('span', 'blk-muted', '二进制'));
            else stats.append(el('span', 'is-add', '+' + file.added), el('span', 'is-del', '−' + file.removed));
            head.appendChild(stats);
            head.addEventListener('click', function () { showFile(file); });
            var body = el('div', 'git-lazy-body');
            section.append(head, body);
            diffs.appendChild(section);
            var loadFn = function () {
              body.replaceChildren(ui.spinnerLine('读取差异'));
              return loadFileDiffFn(file, diffText).then(function (text) {
                if (!active || !diffIsCurrent(body)) return;
                body.style.minHeight = '';
                ui.renderDiffInto(body, text, {
                  fileHeaders: false, fileName: file.path, maxLines: LAZY_DIFF_LINES, layout: effectiveDiffLayout(),
                  emptyTitle: '没有文本差异', emptyText: '只改了文件名或权限。',
                });
              }, function (err) {
                if (active && diffIsCurrent(body)) body.replaceChildren(ui.errorBox(err));
              });
            };
            if (file.binary) {
              body.appendChild(el('div', 'blk-muted git-lazy-note', '二进制文件，单独查看时可以预览。'));
            } else if (file.added + file.removed > LAZY_DIFF_ASK_LINES) {
              body.appendChild(button('改动较多（+' + file.added + ' −' + file.removed + '），点击加载', function () {
                lazyLoadedPaths.add(file.path);
                want(loadFn);
              }, { className: 'blk-btn-ghost blk-btn-small git-lazy-note' }));
              if (lazyLoadedPaths.has(file.path)) enqueueRestored(loadFn);
            } else if (observer) {
              body.style.minHeight = (Math.min(file.added + file.removed + 8, LAZY_DIFF_LINES) * DIFF_LINE_PX + 44) + 'px';
              section.__loadDiff = loadFn;
              observer.observe(section);
            } else {
              want(loadFn);
            }
          };
          var desiredShown = Math.max(FILE_LIST_SHOWN, targetShown || 0);
          var shown = 0, more = null;
          function addSections() {
            if (!active) return;
            if (more) more.remove();
            more = null;
            files.slice(shown, shown + FILE_LIST_SHOWN).forEach(addSection);
            shown = Math.min(shown + FILE_LIST_SHOWN, files.length);
            lazyShownCount = shown;
            if (shown < files.length) {
              more = button('显示更多 ' + Math.min(FILE_LIST_SHOWN, files.length - shown) + ' 个文件', addSections, { className: 'blk-btn-ghost blk-btn-small git-more' });
              diffs.appendChild(more);
            }
          }
          addSections();
          while (shown < Math.min(desiredShown, files.length)) {
            addSections();
          }
          return restorePromises.length ? Promise.all(restorePromises) : null;
        }

        function showFile(file) {
          closeToolMenu();
          if (commitScrollTop === null && !currentFileState) {
            commitScrollTop = detail.scrollTop || 0;
          }
          markFile(file);
          mobileFileOpen = true;
          mobileFileCloseFn = showAll;
          syncMobileBackStack();
          stopLazyDiffs();
          var fileKey = scopeKey + '\u0000' + file.path;
          var versions = versionBuilder(file);
          var mode = modeFor(file.binary, fileKey);
          var side = sideFor(versions);
          currentFileState = { file: file, versions: versions, mode: mode, side: side, fileKey: fileKey };
          var mobile = isMobileMode();
          var barEl = el('div', 'git-commit-file-bar');
          var parts = splitPath(file.path);
          var title = el('div', 'git-diff-title');
          title.appendChild(el('strong', '', parts.name));
          if (parts.dir) title.appendChild(el('span', 'blk-muted', parts.dir.replace(/\/$/, '')));
          if (file.from) title.title = file.from + ' → ' + file.path;
          barEl.append(
            button('全部文件', showAll, { icon: 'chevronLeft', className: 'blk-btn-ghost blk-btn-small' }),
            title,
            viewSwitch(versions, mode, side, fileKey, function () { showFile(file); }),
            iconButton('history', '文件历史', function () { openFileHistory(file.path, { fileTab: 'history', commit: commitAnchor }); }),
            iconButton('blame', '逐行 Blame', function () { openFileHistory(file.path, { fileTab: 'blame' }); }),
            iconButton('file', '打开磁盘上的这个文件', function () {
              if (window.FilePreview) FilePreview.openFile(rootPath(file.path), null);
            })
          );
          if (mode === 'diff') barEl.classList.add('is-diff');
          barEl.hidden = mobile;
          morphMobileDetailBar(currentFileState);
          disposePreviews(diffs);
          if (mode === 'preview') {
            var preview = el('div', 'git-preview');
            diffs.replaceChildren(barEl, preview);
            bringUp(barEl, preview);
            renderVersion(preview, versions[side]);
            return;
          }
          var one = el('div', 'git-commit-file-diff');
          var draw = function (text) {
            ui.renderDiffInto(one, text, {
              fileHeaders: false,
              fileName: file.path,
              layout: effectiveDiffLayout(),
              emptyTitle: '没有文本差异',
              emptyText: file.binary ? '这是二进制文件，切到“预览”查看。' : '只改了文件名或权限。',
            });
          };
          if (!res.diffOmitted) draw(fileDiff(diffText, file.path));
          else one.appendChild(ui.spinnerLine('读取差异'));
          diffs.replaceChildren(barEl, one);
          bringUp(barEl, null);
          if (!res.diffOmitted) return;
          loadFileDiffFn(file, diffText).then(function (text) {
            if (diffIsCurrent(one)) draw(text);
          }, function (err) {
            if (diffIsCurrent(one)) one.replaceChildren(ui.errorBox(err));
          });
        }

        var listEl = el('div', 'git-commit-files');
        if (files.length) {
          var listHead = el('div', 'git-group-head');
          listHead.append(el('span', '', '改动的文件'), el('span', 'blk-pill', String(files.length)));
          var totals = el('span', 'blk-diff-stats git-total-stats');
          totals.append(el('span', 'is-add', '+' + files.reduce(function (n, f) { return n + (f.added || 0); }, 0)),
            el('span', 'is-del', '−' + files.reduce(function (n, f) { return n + (f.removed || 0); }, 0)));
          listHead.append(totals, layoutToggle(function () {
            var activeRow = fileRows.find(function (r) { return r.row.classList.contains('is-active'); });
            if (activeRow) showFile(activeRow.file);
            else showAll();
          }), wrapToggle());
          listEl.appendChild(listHead);
          var rowsBox = el('div', 'git-commit-file-list');
          rowsBox.setAttribute('role', 'listbox');
          rowsBox.setAttribute('aria-label', '这个提交改动的文件');
          var addRow = function (file) {
            var row = el('div', 'git-file');
            row.setAttribute('role', 'option');
            row.setAttribute('aria-selected', 'false');
            var badge = el('span', 'git-badge git-badge-' + file.status.toLowerCase(), file.status);
            badge.title = STATUS_LABEL[file.status] || file.status;
            var parts = splitPath(file.path);
            var name = el('span', 'git-file-name');
            name.appendChild(el('span', 'git-file-base', parts.name));
            if (parts.dir) name.appendChild(el('span', 'git-file-dir', parts.dir.replace(/\/$/, '')));
            name.title = (file.from ? file.from + ' → ' : '') + file.path;
            var stats = el('span', 'blk-diff-stats git-file-stats');
            if (file.binary) stats.appendChild(el('span', 'blk-muted', '二进制'));
            else stats.append(el('span', 'is-add', '+' + file.added), el('span', 'is-del', '−' + file.removed));
            var rowActions = el('span', 'git-file-actions');
            rowActions.append(
              iconButton('history', '文件历史', function (e) {
                e.stopPropagation();
                openFileHistory(file.path, { fileTab: 'history', commit: commitAnchor });
              }),
              iconButton('blame', '逐行 Blame', function (e) {
                e.stopPropagation();
                openFileHistory(file.path, { fileTab: 'blame' });
              })
            );
            row.append(badge, name, stats, rowActions);
            row.addEventListener('click', function () { showFile(file); });
            fileRows.push({ row: row, file: file });
            rowsBox.appendChild(row);
          };
          listEl.appendChild(rowsBox);
          var restOfFiles = null;
          function addRows() {
            if (restOfFiles) restOfFiles.remove();
            files.slice(fileRows.length, fileRows.length + FILE_LIST_SHOWN).forEach(addRow);
            if (fileRows.length < files.length) {
              restOfFiles = button('显示更多 ' + Math.min(FILE_LIST_SHOWN, files.length - fileRows.length) + ' 个文件', addRows, { className: 'blk-btn-ghost blk-btn-small git-more' });
              listEl.appendChild(restOfFiles);
            }
          }
          addRows();
        }
        detail.replaceChildren(mobileBar, card, listEl, diffs);
        syncDetailBarHeight();
        showAll();
        detail.scrollTop = 0;
      }

      function openCompare(baseHash, headHash, opts) {
        if (opts && opts.openDetail) openMobileDetail('返回列表');
        stopLazyDiffs();
        var asked = {};
        detail.__commit = asked;
        detail.__openCommit = null;
        detail.__restoreMobileDetailBar = null;
        detail.__syncMobileFileHeader = null;
        root.classList.remove('is-mobile-file-open');
        disposePreviews(detail);
        var compareTitle = '范围对比 ' + baseHash.slice(0, 7) + ' .. ' + headHash.slice(0, 7);
        detail.replaceChildren(buildMobileDetailBar(compareTitle), ui.spinnerLine('对比提交 ' + baseHash.slice(0, 7) + ' .. ' + headHash.slice(0, 7)));
        c.get('/api/git/compare', Object.assign({ base: baseHash, head: headHash }, target)).then(function (res) {
          if (disposed || detail.__commit !== asked) return;
          var card = el('header', 'git-commit-card git-compare-card');
          var title = el('h3', '', compareTitle);
          var actions = el('div', 'git-commit-meta');
          actions.append(
            el('span', 'blk-muted', '共 ' + ((res.files && res.files.length) || 0) + ' 个改动文件'),
            button('交换方向', function () {
              var tmp = compareBase; compareBase = compareHead; compareHead = tmp;
              rerenderCurrentHistory();
            }, { icon: 'compare', className: 'blk-btn-ghost blk-btn-small' }),
            button('退出对比', function () { toggleCompareMode(); }, { icon: 'close', className: 'blk-btn-ghost blk-btn-small' })
          );
          card.append(title, actions);
          var fileDiffs = {};
          renderDetailFileBrowser(card, res, 'compare:' + baseHash + '..' + headHash, function (file, wholeText) {
            if (!res.diffOmitted) return Promise.resolve(fileDiff(wholeText, file.path));
            if (!fileDiffs[file.path]) {
              fileDiffs[file.path] = c.get('/api/git/compare-file', Object.assign({ base: baseHash, head: headHash, file: file.path, from: file.from || null }, target))
                .then(function (d) { return d.diff; });
              fileDiffs[file.path].catch(function () { delete fileDiffs[file.path]; });
            }
            return fileDiffs[file.path];
          }, function (file) {
            return {
              before: file.status === 'A' ? null : { rev: baseHash, path: file.from || file.path },
              after: file.status === 'D' ? null : { rev: headHash, path: file.path },
            };
          }, compareTitle);
        }).catch(function (err) {
          if (!disposed && detail.__commit === asked) {
            detail.replaceChildren(buildMobileDetailBar(compareTitle), ui.errorBox(err));
          }
        });
      }

      function openCommit(commit, line, opts) {
        if (opts && opts.openDetail) openMobileDetail('返回列表');
        setSavedCommit(commit.hash);
        commitRows.forEach(function (r) {
          r.classList.toggle('is-active', r === line);
          r.setAttribute('aria-selected', String(r === line));
        });
        traceGraph(commit.hash);
        log.setAttribute('aria-activedescendant', line.id);
        stopLazyDiffs();
        // A large commit can answer after the next one was picked: only the latest lands.
        var asked = {};
        detail.__commit = asked;
        detail.__openCommit = commit.hash;
        detail.__restoreMobileDetailBar = null;
        detail.__syncMobileFileHeader = null;
        root.classList.remove('is-mobile-file-open');
        disposePreviews(detail);
        var commitTitle = (commit.short ? commit.short + ' ' : '') + (commit.subject || '');
        detail.replaceChildren(buildMobileDetailBar(commitTitle.trim()), ui.spinnerLine('读取提交'));
        c.get('/api/git/show', Object.assign({ commit: commit.hash }, target)).then(function (res) {
          if (disposed || detail.__commit !== asked) return;
          var at = res.diff.indexOf('\ndiff --git ');
          var headText = at === -1 ? res.diff : res.diff.slice(0, at);
          var lines = headText.split('\n');
          var card = el('header', 'git-commit-card');
          var bodyText = lines.slice(4).join('\n').trim();
          var subject = bodyText.split('\n')[0] || commit.subject;
          var heading = el('h3');
          renderCommitSubject(heading, subject);
          card.appendChild(heading);
          var rest = bodyText.split('\n').slice(1).join('\n').trim();
          var metaRow = el('div', 'git-commit-meta');
          metaRow.appendChild(el('span', '', lines[1] || commit.author));
          metaRow.appendChild(el('span', 'blk-muted', lines[2] || commit.date));
          var hash = button(commit.short, function () {
            if (navigator.clipboard) navigator.clipboard.writeText(commit.hash).then(function () { toast('已复制 ' + commit.hash); });
          }, { icon: 'copy', className: 'blk-btn-ghost blk-btn-small git-hash-btn', title: '复制完整哈希' });
          var actTrigger = iconButton('more', '针对此提交的操作', function () {
            openCommitContextMenu(commit, actTrigger);
          }, 'blk-btn-small git-commit-more-btn');
          metaRow.append(hash);
          if (isHeadCommit(commit)) {
            var headDetached = isDetachedHeadCommit(commit);
            var headRefStr = Array.isArray(commit.refs)
              ? commit.refs.find(function (r) { return r.indexOf('HEAD -> ') === 0; })
              : null;
            var hbLabelText = headDetached ? 'HEAD' : (headRefStr ? headRefStr.slice(8) : ((status && status.branch) || 'HEAD'));
            var headBadge = el('span', 'git-ref is-head' + (headDetached ? ' is-detached' : ''));
            headBadge.dataset.headBadge = 'true';
            var hbIcon = el('span', 'git-ref-icon is-head-icon');
            hbIcon.setAttribute('aria-hidden', 'true');
            hbIcon.innerHTML = icon('headPin');
            headBadge.append(hbIcon, el('span', 'git-ref-label', hbLabelText));
            headBadge.title = headDetached ? '当前检出（分离 HEAD）' : ('当前 HEAD -> ' + hbLabelText);
            headBadge.setAttribute('aria-label', headBadge.title);
            metaRow.appendChild(headBadge);
          }
          metaRow.appendChild(actTrigger);
          card.appendChild(metaRow);

          if (window.GitGraphLayout && GitGraphLayout.computeContainment) {
            var contain = GitGraphLayout.computeContainment(commits, commit.hash);
            if (contain.core.length || contain.releasesCount || contain.tags.length) {
              var cRow = el('div', 'git-commit-containment');
              cRow.appendChild(el('span', 'blk-muted', '包含于：'));
              contain.core.slice(0, 6).forEach(function (bName) {
                var p = el('span', 'git-ref' + (bName.indexOf('/') !== -1 ? ' is-remote' : ''), bName);
                cRow.appendChild(p);
              });
              if (contain.releasesCount) {
                cRow.appendChild(el('span', 'blk-pill', 'releases/* +' + contain.releasesCount));
              }
              contain.tags.slice(0, 4).forEach(function (tName) {
                cRow.appendChild(el('span', 'git-ref is-tag', tName));
              });
              card.appendChild(cRow);
            }
          }

          if (Array.isArray(commit.parents) && commit.parents.length) {
            var pRow = el('div', 'git-commit-parents');
            pRow.appendChild(el('span', 'blk-muted', '父提交：'));
            commit.parents.forEach(function (pHash) {
              var pBtn = button(pHash.slice(0, 7), function () {
                var targetLine = commitRows.find(function (l) { return l.id === api.id + '-commit-' + pHash; });
                var targetRow = findCommitRow(data.rows, pHash);
                if (targetLine && targetRow) {
                  openCommit(targetRow.commit, targetLine, { openDetail: true });
                  targetLine.scrollIntoView({ block: 'nearest' });
                } else {
                  historyAnchor = pHash;
                  pendingCommit = pHash;
                  loadHistory();
                }
              }, { className: 'blk-btn-ghost blk-btn-small git-hash-btn' });
              pRow.appendChild(pBtn);
            });
            card.appendChild(pRow);
          }

          var startCommitMarkdown = null;
          if (rest) {
            var messageDetails = el('details', 'git-commit-message');
            if (isShortCommitMessage(rest)) messageDetails.open = true;
            var summary = el('summary');
            var previewSpan = el('span', 'git-message-preview', commitPreviewText(rest));
            var expandSpan = el('span', 'git-message-expand', '展开说明');
            var collapseSpan = el('span', 'git-message-collapse', '收起说明');
            var rawToggle = button('原文', null, {
              className: 'blk-btn-ghost blk-btn-small git-commit-raw-toggle',
              title: '在 Markdown 排版与原始文本之间切换',
            });
            rawToggle.hidden = true;
            summary.append(previewSpan, expandSpan, collapseSpan, rawToggle);

            var rawPre = el('pre', 'git-commit-body', rest);
            messageDetails.append(summary, rawPre);
            card.appendChild(messageDetails);

            if (commitMarkdownFits(rest)) {
              var parts = splitCommitBodyAndTrailers(rest);
              var showRaw = false;
              var mdNode = null;
              rawToggle.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                if (!mdNode) return;
                showRaw = !showRaw;
                mdNode.hidden = showRaw;
                rawPre.hidden = !showRaw;
                var lbl = rawToggle.querySelector('.blk-btn-label');
                if (lbl) lbl.textContent = showRaw ? 'Markdown' : '原文';
                else rawToggle.textContent = showRaw ? 'Markdown' : '原文';
                rawToggle.setAttribute('aria-pressed', String(showRaw));
              });

              var applyMarkdown = function () {
                if (disposed || detail.__commit !== asked || !detail.contains(messageDetails) || mdNode) return;
                var box = el('div', 'git-commit-body git-commit-md fp-md-wrap');
                if (!renderCommitMarkdownInto(box, parts.body, parts.trailers)) return;
                mdNode = box;
                rawPre.classList.add('is-raw');
                rawPre.hidden = true;
                messageDetails.classList.add('has-markdown');
                messageDetails.insertBefore(mdNode, rawPre);
                rawToggle.hidden = false;
                rawToggle.setAttribute('aria-pressed', 'false');
              };

              startCommitMarkdown = function () {
                if (typeof window.markdownit === 'function' || (!parts.body && parts.trailers.length)) {
                  applyMarkdown();
                } else {
                  ensureCommitMarkdownReady().then(function (ok) {
                    if (ok) applyMarkdown();
                  });
                }
              };
            }
          }

          var fileDiffs = {};
          var scopedRes = { diff: at === -1 ? '' : res.diff.slice(at + 1), files: res.files || [], diffOmitted: res.diffOmitted };
          var resolvedMobileTitle = ((commit.short ? commit.short + ' ' : '') + (subject || '')).trim();
          renderDetailFileBrowser(card, scopedRes, commit.hash, function (file, wholeText) {
            if (!res.diffOmitted) return Promise.resolve(fileDiff(wholeText, file.path));
            if (!fileDiffs[file.path]) {
              var q = Object.assign({ commit: commit.hash, file: file.path, from: file.from || null }, target);
              fileDiffs[file.path] = c.get('/api/git/show-file', q).then(function (d) { return d.diff; });
              fileDiffs[file.path].catch(function () { delete fileDiffs[file.path]; });
            }
            return fileDiffs[file.path];
          }, function (file) {
            return {
              before: file.status === 'A' ? null : { rev: commit.hash + '^', path: file.from || file.path },
              after: file.status === 'D' ? null : { rev: commit.hash, path: file.path },
            };
          }, resolvedMobileTitle);
          if (startCommitMarkdown) startCommitMarkdown();
          acknowledgeCommit();
        }).catch(function (err) {
          if (!disposed && detail.__commit === asked) {
            detail.replaceChildren(buildMobileDetailBar(commitTitle.trim()), ui.errorBox(err));
          }
        });
      }
    }

    /**
     * One history read at a time; asked again for the same, it joins it. The same
     * history again draws nothing, so a commit open in it stays open, and a failed
     * refresh leaves it on screen.
     */
    function loadHistory(limit) {
      if (disposed) return Promise.resolve();
      historyLoaded = true;
      limit = limit || 300;
      var wanted = pendingCommit;
      var anchor = wanted ? null : historyAnchor;
      var queryKey = [logOrder, excludeReleases ? 1 : 0, logScope, logRef || '', historyServerSearch || ''].join('|');
      if (historyLoading && historyLoading.limit === limit && historyLoading.writes === writes
        && historyLoading.anchor === anchor && historyLoading.pending === wanted
        && historyLoading.queryKey === queryKey) return historyLoading.promise;
      if (!historyView.firstChild) historyView.appendChild(ui.spinnerLine('读取提交历史'));
      var entry = { limit: limit, writes: writes, anchor: anchor, pending: wanted, queryKey: queryKey, promise: null };
      historyLoading = entry;
      var logParams = anchor
        ? Object.assign({ limit: limit, commit: anchor }, target)
        : Object.assign({
          limit: limit,
          order: logOrder,
          excludeReleases: excludeReleases ? '1' : undefined,
          scope: logScope !== 'all' ? logScope : undefined,
          ref: logRef || undefined,
          search: historyServerSearch || undefined,
        }, target);
      entry.promise = c.get('/api/git/log', logParams).then(function (data) {
        if (!wanted || findCommitRow(data.rows, wanted)) {
          return { data: data, activeAnchor: anchor };
        }
        return c.get('/api/git/log', Object.assign({ limit: limit, commit: wanted }, target)).then(function (anchored) {
          if (findCommitRow(anchored.rows, wanted)) return { data: anchored, activeAnchor: wanted };
          return { data: data, activeAnchor: null };
        }, function () {
          return { data: data, activeAnchor: null };
        });
      }).then(function (resolved) {
        if (historyLoading !== entry) return;
        refreshFailedFor('history', null);
        historyAnchor = resolved.activeAnchor;
        var data = resolved.data;
        var headKey = (status && status.head && status.head.fullHash) || '';
        var remotesKey = (status && Array.isArray(status.remotes) ? status.remotes.join(',') : '');
        var json = limit + '\u0000' + (historyAnchor || '') + '\u0000' + queryKey + '\u0000' + headKey + '\u0000' + remotesKey + '\u0000' + JSON.stringify(data.rows);
        if (!pendingCommit && json === historyJson && historyView.querySelector('.git-log')) return;
        historyJson = json;
        renderHistoryData(data, limit);
        if (pendingCommit && !findCommitRow(data.rows, pendingCommit) && pendingCommit === wanted) {
          pendingCommit = null;
          if (savedCommit === wanted) setSavedCommit(null);
        }
      }).catch(function (err) {
        if (historyLoading !== entry) return;
        if (historyView.querySelector('.git-log')) {
          refreshFailedFor('history', err);
          return;
        }
        if (historyResize) {
          historyResize.disconnect();
          historyResize.observe(historyView);
        }
        historyView.replaceChildren(ui.errorBox(err));
      }).finally(function () {
        if (historyLoading === entry) historyLoading = null;
      });
      return entry.promise;
    }

    function ensureBranchesShell() {
      if (branchesShell && branchesShell.topBar.parentNode === branchesView && branchesShell.body.parentNode === branchesView) {
        return branchesShell;
      }
      var prevSearch = branchesView.querySelector('.git-branches-search');
      var prevFocused = Boolean(prevSearch && document.activeElement === prevSearch);
      var prevSelStart = prevFocused ? prevSearch.selectionStart : null;
      var prevSelEnd = prevFocused ? prevSearch.selectionEnd : null;
      if (prevSearch) branchesFilterQ = prevSearch.value;

      var topBar = el('div', 'git-branches-bar');
      var searchIn = el('input', 'blk-input git-branches-search');
      searchIn.placeholder = '搜索分支';
      searchIn.setAttribute('aria-label', '搜索分支');
      searchIn.value = branchesFilterQ;
      var createBtn = button('新建分支', function () {
        ui.promptText({ title: '基于当前 HEAD 新建分支', placeholder: '新分支名…', confirmLabel: '创建并切换' })
          .then(function (name) {
            if (!name || !name.trim()) return;
            c.send('POST', '/api/git/checkout', Object.assign({ branch: name.trim(), create: true }, target))
              .then(function () { toast('已切换到 ' + name.trim()); return load(true); })
              .catch(function (err) { toast(errorText(err), { error: true }); });
          });
      }, { icon: 'plus', className: 'blk-btn-primary blk-btn-small' });
      var bFetchBtn = button('获取远程', function () { sync('fetch', bFetchBtn); }, { icon: 'fetch', className: 'blk-btn-ghost blk-btn-small' });
      topBar.append(searchIn, createBtn, bFetchBtn);
      var body = el('div', 'git-branches-body');

      function renderBranchesList() {
        var q = branchesFilterQ.trim().toLowerCase();
        var prevScrollTop = body.scrollTop;
        var prevReleasesEl = body.querySelector('.git-branch-releases');
        var prevReleasesOpen = Boolean(prevReleasesEl && prevReleasesEl.open);
        body.replaceChildren();
        var matching = branchesAll.filter(function (b) {
          return !q || b.name.toLowerCase().indexOf(q) !== -1 || (b.subject || '').toLowerCase().indexOf(q) !== -1;
        });
        var locals = matching.filter(function (b) { return !b.remote; });
        var remotesCore = matching.filter(function (b) { return b.remote && !/^origin\/releases\//.test(b.name); });
        var releases = matching.filter(function (b) { return b.remote && /^origin\/releases\//.test(b.name); });

        function buildBranchRow(b) {
          var row = el('div', 'git-branch-row' + (b.current ? ' is-current' : ''));
          var mainInfo = el('div', 'git-branch-main');
          var nameRow = el('div', 'git-branch-name-row');
          var bNameEl = el('span', 'git-branch-name', b.name);
          nameRow.appendChild(bNameEl);
          if (b.current) nameRow.appendChild(el('span', 'blk-pill is-ahead', '当前'));
          if (b.ahead) nameRow.appendChild(el('span', 'blk-pill is-ahead', '↑' + b.ahead));
          if (b.behind) nameRow.appendChild(el('span', 'blk-pill is-behind', '↓' + b.behind));
          if (b.gone) nameRow.appendChild(el('span', 'blk-pill', '上游已删'));
          var subRow = el('div', 'git-branch-sub blk-muted', [b.short || '', b.date || '', b.subject || ''].filter(Boolean).join(' · '));
          if (q) {
            setHighlightedText(bNameEl, branchesFilterQ.trim());
            setHighlightedText(subRow, branchesFilterQ.trim());
          }
          mainInfo.append(nameRow, subRow);
          var ops = el('div', 'git-branch-ops');
          if (!b.current) {
            ops.appendChild(button('切换', function () {
              c.send('POST', '/api/git/checkout', Object.assign({ branch: b.name, remote: b.remote }, target))
                .then(function () { toast('已切换到 ' + relativeBranchName(b.name)); historyLoaded = false; return load(true); })
                .catch(function (err) { toast(errorText(err), { error: true }); });
            }, { className: 'blk-btn-ghost blk-btn-small' }));
            ops.appendChild(button('合并', function () {
              runMergeOrRebase('merge', b.name, 'no-ff', b.name);
            }, { icon: 'merge', className: 'blk-btn-ghost blk-btn-small', title: '将 ' + b.name + ' 合并到 ' + currentBranchTarget() }));
          }
          ops.appendChild(iconButton('history', '在历史中查看此分支', function () {
            logRef = b.name;
            api.setParams({ logRef: logRef });
            historyJson = '';
            historyLoaded = false;
            show('history');
          }, 'blk-btn-small'));
          if (!b.remote && !b.current) {
            ops.appendChild(iconButton('edit', '重命名分支', function () {
              ui.promptText({ title: '重命名分支 ' + b.name, value: b.name, confirmLabel: '重命名' }).then(function (nextName) {
                if (!nextName || !nextName.trim() || nextName.trim() === b.name) return;
                c.send('POST', '/api/git/branch-rename', Object.assign({ oldName: b.name, newName: nextName.trim() }, target))
                  .then(function () { toast('已重命名为 ' + nextName.trim()); return load(true); })
                  .catch(function (err) { toast(errorText(err), { error: true }); });
              });
            }, 'blk-btn-small'));
            ops.appendChild(iconButton('trash', '删除分支 ' + b.name, function () {
              ui.confirmAction({ title: '删除本地分支 ' + b.name + '？', message: '若分支包含未合并提交可能需要强制删除。', confirmLabel: '删除分支', danger: true })
                .then(function (ok) {
                  if (!ok) return;
                  c.send('POST', '/api/git/branch-delete', Object.assign({ branch: b.name, force: false }, target))
                    .then(function () { toast('已删除分支 ' + b.name); return load(true); })
                    .catch(function (err) {
                      ui.confirmAction({ title: '删除失败，是否强制删除？', message: errorText(err), confirmLabel: '强制删除', danger: true })
                        .then(function (forceOk) {
                          if (!forceOk) return;
                          c.send('POST', '/api/git/branch-delete', Object.assign({ branch: b.name, force: true }, target))
                            .then(function () { toast('已强制删除 ' + b.name); return load(true); })
                            .catch(function (e2) { toast(errorText(e2), { error: true }); });
                        });
                    });
                });
            }, 'blk-btn-small blk-btn-danger'));
          }
          row.append(mainInfo, ops);
          return row;
        }

        if (branchesWorktrees.length > 1) {
          body.appendChild(el('div', 'git-branches-section-head', 'Worktrees (' + branchesWorktrees.length + ')'));
          branchesWorktrees.forEach(function (wt) {
            var current = Boolean(status && wt.path === status.root);
            var row = el('div', 'git-branch-row' + (current ? ' is-current' : ''));
            var info = el('div', 'git-branch-main');
            info.append(
              el('div', 'git-branch-name', (wt.branch || '分离 HEAD') + (wt.isMain ? ' [主仓库]' : ' [WT]')),
              el('div', 'git-branch-sub blk-muted', shortenHomePath(wt.path))
            );
            row.appendChild(info);
            if (!current) {
              row.appendChild(button('打开', function () { BlockHost.open('git', { path: wt.path }); }, { className: 'blk-btn-ghost blk-btn-small' }));
            }
            body.appendChild(row);
          });
        }

        if (locals.length) {
          body.appendChild(el('div', 'git-branches-section-head', '本地分支 (' + locals.length + ')'));
          locals.forEach(function (b) { body.appendChild(buildBranchRow(b)); });
        }
        if (remotesCore.length) {
          body.appendChild(el('div', 'git-branches-section-head', '远程核心分支 (' + remotesCore.length + ')'));
          remotesCore.slice(0, 80).forEach(function (b) { body.appendChild(buildBranchRow(b)); });
        }
        if (releases.length) {
          var relDetails = el('details', 'git-branch-releases');
          var relSummary = el('summary', 'git-branches-section-head', '自动发布分支 origin/releases/* (' + releases.length + ')');
          relDetails.appendChild(relSummary);
          var relList = el('div', 'git-branch-releases-list');
          var rendered = false;
          var populateReleases = function () {
            if (rendered) return;
            rendered = true;
            releases.slice(0, 120).forEach(function (b) { relList.appendChild(buildBranchRow(b)); });
          };
          relDetails.addEventListener('toggle', function () {
            if (!relDetails.open) return;
            populateReleases();
          });
          if (prevReleasesOpen) {
            relDetails.open = true;
            populateReleases();
          }
          relDetails.appendChild(relList);
          body.appendChild(relDetails);
        }
        if (!matching.length) body.appendChild(ui.emptyState('branch', '没有匹配的分支', ''));
        if (prevScrollTop > 0) body.scrollTop = prevScrollTop;
      }

      searchIn.addEventListener('input', function () {
        branchesFilterQ = searchIn.value;
        renderBranchesList();
      });

      branchesView.replaceChildren(topBar, body);
      if (prevFocused) {
        searchIn.focus({ preventScroll: true });
        if (prevSelStart != null && prevSelEnd != null && typeof searchIn.setSelectionRange === 'function') {
          try { searchIn.setSelectionRange(prevSelStart, prevSelEnd); } catch (_) {}
        }
      }
      branchesShell = { topBar: topBar, searchIn: searchIn, body: body, renderList: renderBranchesList };
      return branchesShell;
    }

    function loadBranchesView(force) {
      if (disposed) return Promise.resolve();
      branchesLoaded = true;
      var seq = ++branchesSeq;
      var hasMountedShell = Boolean(branchesShell && branchesShell.topBar.parentNode === branchesView && branchesShell.body.parentNode === branchesView);
      if (!hasMountedShell && (!branchesView.firstChild || force)) {
        branchesView.replaceChildren(ui.spinnerLine('读取分支与工作树'));
      }
      var reqs = [c.get('/api/git/branches', target)];
      if (status && (status.hasWorktrees || status.isWorktree)) {
        reqs.push(c.get('/api/worktrees', { path: status.root }).catch(function () { return null; }));
      }
      return Promise.all(reqs).then(function (results) {
        if (disposed || seq !== branchesSeq) return;
        refreshFailedFor('branches', null);
        var bData = results[0];
        var wData = results[1];
        var allBranches = (bData && bData.branches) || [];
        var worktrees = (wData && wData.worktrees) || [];
        var nextSig = JSON.stringify({ root: status && status.root, branches: allBranches, worktrees: worktrees });
        var mounted = Boolean(branchesShell && branchesShell.topBar.parentNode === branchesView && branchesShell.body.parentNode === branchesView);
        if (mounted && !force && nextSig === branchesSig && branchesShell.body.childElementCount > 0) {
          return;
        }
        branchesAll = allBranches;
        branchesWorktrees = worktrees;
        branchesSig = nextSig;
        var shell = ensureBranchesShell();
        if (shell.searchIn.value !== branchesFilterQ) {
          branchesFilterQ = shell.searchIn.value;
        }
        shell.renderList();
      }).catch(function (err) {
        if (disposed || seq !== branchesSeq) return;
        if (branchesShell && branchesShell.body && branchesShell.body.parentNode === branchesView && branchesShell.body.childElementCount > 0) {
          refreshFailedFor('branches', err);
          return;
        }
        branchesShell = null;
        branchesSig = '';
        branchesView.replaceChildren(ui.errorBox(err));
      });
    }

    function acknowledgeCommit() {
      if (!window.NotificationPanel || !NotificationPanel.previewViewed || !api.isVisible()
        || document.visibilityState === 'hidden' || historyView.hidden
        || document.querySelector('.fp-overlay:not(.fp-dock), .blk-dialog-overlay')) return;
      var detail = historyView.querySelector('.git-log-detail');
      var context = window.FilePreview && FilePreview.blockDock.context();
      if (!context || context.split('\u0000')[0] !== api.serverId || !detail || !detail.querySelector('.git-commit-card')) return;
      NotificationPanel.previewViewed({ type: 'git', path: target.path, commit: detail.__openCommit, contextKey: context });
    }

    function acknowledgeWorktree() {
      if (!window.NotificationPanel || !NotificationPanel.previewViewed || !api.isVisible()
        || document.visibilityState === 'hidden' || changesView.hidden
        || document.querySelector('.fp-overlay:not(.fp-dock), .blk-dialog-overlay')) return;
      var context = window.FilePreview && FilePreview.blockDock.context();
      if (!context || context.split('\u0000')[0] !== api.serverId || !status) return;
      NotificationPanel.previewViewed({ type: 'git', path: target.path, commit: 'WORKTREE', contextKey: context });
    }

    function show(which) {
      activeTab = which;
      closeMobileDetail();
      syncMobileLayout();
      changesTab.classList.toggle('is-active', which === 'changes');
      historyTab.classList.toggle('is-active', which === 'history');
      branchesTab.classList.toggle('is-active', which === 'branches');
      changesTab.setAttribute('aria-pressed', String(which === 'changes'));
      historyTab.setAttribute('aria-pressed', String(which === 'history'));
      branchesTab.setAttribute('aria-pressed', String(which === 'branches'));
      syncHistoryTools();
      if (which === 'changes') {
        pendingCommit = null;
        historyAnchor = null;
        setSavedCommit(null);
      }
      if (!status) return;
      changesView.hidden = which !== 'changes';
      historyView.hidden = which !== 'history';
      branchesView.hidden = which !== 'branches';
      if (which !== 'history') closeAllMenus();
      if (which === 'changes') acknowledgeWorktree();
      if (which === 'history') {
        if (!pendingCommit) {
          var openDetail = historyView.querySelector('.git-log-detail');
          if (openDetail && openDetail.__openCommit) setSavedCommit(openDetail.__openCommit);
        }
        if (!historyLoaded) loadHistory();
        acknowledgeCommit();
      }
      if (which === 'branches') {
        loadBranchesView(!branchesLoaded);
      }
    }

    // Background refresh while the block is on screen.
    function poll() {
      if (api.isVisible() && document.visibilityState === 'visible' && !document.querySelector('.blk-dialog-overlay, [data-blk-note-editor]')) load(false);
    }
    pollTimer = setInterval(poll, 4000);
    function onFocus() { poll(); }
    window.addEventListener('focus', onFocus);

    // Restored along with its window: the terminal coming up goes first.
    var firstLoad = null;
    if (api.restored) {
      firstLoad = setTimeout(function () {
        firstLoad = null;
        load(true);
      }, RESTORED_LOAD_DELAY_MS);
    } else {
      load(true);
    }
    syncCounter();

    return {
      el: root,
      toolbar: right,
      dockMenuTitle: 'Git 操作',
      dockMenuItems: gitMoreEntries,
      onShow: function () {
        syncMobileLayout();
        syncMobileBackStack();
        acknowledgeWorktree();
        acknowledgeCommit();
        if (!firstLoad) load(false);
      },
      onHide: function (opts) {
        var hideOpts = { fromPopstate: false };
        if (opts && opts.syncHistory === false) hideOpts.syncHistory = false;
        closeAllMenus(hideOpts);
        clearDetailBackStack(hideOpts);
      },
      update: function (params) {
        if (params && params.commit) {
          pendingCommit = params.commit;
          historyAnchor = null;
          historyLoaded = false;
          setSavedCommit(params.commit);
          show('history');
        }
        if (params && params.path && params.path !== target.path && params.path !== '.') {
          target = { path: params.path, paneId: params.paneId || undefined };
          selection = null;
          if (!params.commit) {
            pendingCommit = null;
            historyAnchor = null;
            setSavedCommit(null);
          }
          historyLoaded = false;
          branchesLoaded = false;
          branchesSeq += 1;
          branchesSig = '';
          branchesFilterQ = '';
          branchesAll = [];
          branchesWorktrees = [];
          branchesShell = null;
          load(true);
        }
      },
      dispose: function () {
        disposed = true;
        branchesSeq += 1;
        branchesShell = null;
        openGitBlocks = openGitBlocks.filter(function (item) { return item !== blockEntry; });
        syncAllGitTitles();
        diffAsked = null;
        historyLoading = null;
        clearInterval(pollTimer);
        clearTimeout(firstLoad);
        clearTimeout(headPulseTimer);
        if (graphFrame !== null) cancelAnimationFrame(graphFrame);
        if (historyResize) historyResize.disconnect();
        fitGraphGutter = function () {};
        closeMobileDetail();
        window.removeEventListener('resize', syncMobileLayout);
        window.removeEventListener('anymux:mobile-viewport-changed', syncMobileLayout);
        window.removeEventListener('focus', onFocus);
        closeAllMenus();
        stopLazyDiffs();
        disposePreviews(root);
      },
    };
  }

  BlockHost.register('git', {
    title: 'Git',
    icon: 'git',
    perWindow: true,
    // One Git block per repository root (or per file when filePath is set) in a window.
    key: function (params) {
      if (params && params.filePath) return 'file:' + params.filePath;
      return params.path && params.path !== '.' ? params.path : 'pane:' + (params.paneId || '');
    },
    create: gitBlock,
  });

  // ===========================================================================
  // Per-pane Git rail chips & multi-repo popover (top-left global chip removed)
  // ===========================================================================

  var SOURCE_LABELS = {
    cwd: '当前目录',
    'agent-write': 'Agent 修改',
    worktree: 'Worktree',
    workspace: '工作区',
    'agent-read': 'Agent 读取',
  };

  var railAsked = 0;
  var railBusy = false;
  var railTimer = null;
  var railLastByPane = new Map();
  var MAX_RAIL_CACHE_ENTRIES = 128;
  var openPopover = null; // { paneId, serverId, anchorEl, el, repos }

  function currentRailServerId() {
    var session = window.Workbench && typeof window.Workbench.focusedSession === 'function'
      ? window.Workbench.focusedSession()
      : null;
    if (session && session.target && session.target.serverId) return session.target.serverId;
    if (session && typeof session.getPaneRailSlots === 'function') {
      var snap = session.getPaneRailSlots();
      if (snap && snap.serverId) return snap.serverId;
    }
    if (window.Api && typeof window.Api.activeServerId === 'function') return window.Api.activeServerId();
    return 'local';
  }

  function railPaneKey(serverId, paneId) {
    return String(serverId || 'local') + '\u0000' + String(paneId || '');
  }

  function pruneRailCache(serverId, activeKeys) {
    var prefix = String(serverId || 'local') + '\u0000';
    railLastByPane.forEach(function (_entry, key) {
      if (key.indexOf(prefix) === 0 && !activeKeys.has(key)) {
        railLastByPane.delete(key);
      }
    });
    while (railLastByPane.size > MAX_RAIL_CACHE_ENTRIES) {
      var oldest = railLastByPane.keys().next();
      if (oldest.done) break;
      railLastByPane.delete(oldest.value);
    }
  }

  function closePopover() {
    if (!openPopover) return;
    if (openPopover.anchorEl) openPopover.anchorEl.setAttribute('aria-expanded', 'false');
    openPopover.el.remove();
    document.removeEventListener('mousedown', onPopoverOutside, true);
    document.removeEventListener('keydown', onPopoverKeydown, true);
    openPopover = null;
  }

  function onPopoverOutside(e) {
    if (!openPopover) return;
    if (openPopover.el.contains(e.target) || (openPopover.anchorEl && openPopover.anchorEl.contains(e.target))) return;
    closePopover();
  }

  function onPopoverKeydown(e) {
    if (!openPopover) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      var anchor = openPopover.anchorEl;
      closePopover();
      if (anchor && anchor.focus) anchor.focus();
    }
  }

  function positionPopover(pop, anchorEl) {
    var rect = anchorEl.getBoundingClientRect();
    var vw = window.innerWidth || 1280;
    var vh = window.innerHeight || 720;
    var width = Math.min(410, vw - 20);
    var left = Math.max(10, Math.min(rect.right - width, vw - width - 10));
    pop.style.width = width + 'px';
    pop.style.left = left + 'px';
    var spaceBelow = vh - rect.bottom - 14;
    var spaceAbove = rect.top - 14;
    if (spaceBelow >= 240 || spaceBelow >= spaceAbove) {
      pop.style.top = Math.min(vh - 60, rect.bottom + 4) + 'px';
      pop.style.bottom = '';
    } else {
      pop.style.top = '';
      pop.style.bottom = (vh - rect.top + 4) + 'px';
    }
  }

  function renderPopoverBody(pop, paneId, serverId, repos, filterInput) {
    var list = pop.querySelector('.blk-menu-list');
    if (!list) return;
    var q = filterInput ? filterInput.value.trim().toLowerCase() : '';
    var filtered = repos.filter(function (r) {
      if (!q) return true;
      var hay = [r.repoName, r.worktreeName, r.branch, r.root, r.displayPath].filter(Boolean).join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });
    list.replaceChildren();
    if (!filtered.length) {
      list.appendChild(el('div', 'pane-git-popover-empty', '没有匹配的 Git 仓库'));
      return;
    }

    var primaryGroup = [];
    var secondaryGroup = [];
    filtered.forEach(function (r) {
      if (r.source === 'cwd' || r.source === 'agent-write' || r.dirtyCount > 0) primaryGroup.push(r);
      else secondaryGroup.push(r);
    });

    var renderGroup = function (heading, items) {
      if (!items.length) return;
      if (primaryGroup.length && secondaryGroup.length) {
        list.appendChild(el('div', 'blk-menu-section', heading));
      }
      items.forEach(function (r) {
        var row = el('button', 'blk-menu-item pane-git-item');
        row.type = 'button';
        row.setAttribute('role', 'option');
        row.title = r.root;
        var top = el('div', 'pane-git-item-top');
        var dot = el('span', 'pane-git-dot' + (r.dirtyCount > 0 ? ' is-dirty' : ''));
        var nameText = r.repoName || r.root.split(/[\\/]/).filter(Boolean).pop() || 'Git';
        var name = el('span', 'pane-git-item-name', nameText);
        top.append(dot, name);
        if (r.isWorktree) top.appendChild(el('span', 'prg-wt', 'WT'));
        if (r.source && SOURCE_LABELS[r.source]) {
          top.appendChild(el('span', 'pane-git-src' + (r.source === 'agent-write' ? ' is-write' : ''), SOURCE_LABELS[r.source]));
        }
        var branch = r.detached ? 'HEAD' : (r.branch || '—');
        top.appendChild(el('span', 'pane-git-item-branch', branch));
        if (r.dirtyCount > 0) top.appendChild(el('span', 'prg-dirty', '●' + r.dirtyCount));
        if (r.ahead > 0) top.appendChild(el('span', 'prg-track', '↑' + r.ahead));
        if (r.behind > 0) top.appendChild(el('span', 'prg-track', '↓' + r.behind));

        var pathLine = el('div', 'pane-git-item-path', r.displayPath || shortenHomePath(r.root));
        row.append(top, pathLine);
        row.addEventListener('click', function (e) {
          e.stopPropagation();
          closePopover();
          openGit({ path: r.root });
        });
        list.appendChild(row);
      });
    };

    renderGroup('当前与 Agent 触及', primaryGroup);
    renderGroup('其他 Worktree 与工作区', secondaryGroup);

    var firstItem = list.querySelector('.pane-git-item');
    if (firstItem) firstItem.classList.add('is-active');
  }

  function openPaneGitPopover(paneId, serverId, anchorEl, repos) {
    closePopover();
    var pop = el('div', 'blk-menu pane-git-popover');
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '本窗格 Git 仓库列表');

    var head = el('div', 'pane-git-popover-head');
    head.appendChild(el('span', '', '本窗格 Git 仓库 (' + repos.length + ')'));
    head.appendChild(iconButton('refresh', '立即刷新', function (e) {
      e.stopPropagation();
      refreshPaneRail(true);
    }, 'blk-btn-small'));
    pop.appendChild(head);

    var filterInput = null;
    if (repos.length > 5) {
      filterInput = el('input', 'blk-input');
      filterInput.placeholder = '搜索仓库、分支或路径…';
      filterInput.setAttribute('aria-label', '搜索仓库');
      pop.appendChild(filterInput);
    }

    var list = el('div', 'blk-menu-list');
    list.setAttribute('role', 'listbox');
    pop.appendChild(list);

    document.body.appendChild(pop);
    positionPopover(pop, anchorEl);
    anchorEl.setAttribute('aria-expanded', 'true');
    openPopover = { paneId: paneId, serverId: serverId, anchorEl: anchorEl, el: pop, repos: repos };

    renderPopoverBody(pop, paneId, serverId, repos, filterInput);

    var moveActive = function (delta) {
      var items = Array.prototype.slice.call(list.querySelectorAll('.pane-git-item'));
      if (!items.length) return;
      var idx = items.findIndex(function (n) { return n.classList.contains('is-active'); });
      var next = Math.max(0, Math.min(items.length - 1, (idx < 0 ? 0 : idx + delta)));
      items.forEach(function (n, i) {
        n.classList.toggle('is-active', i === next);
        if (i === next) n.scrollIntoView({ block: 'nearest' });
      });
    };

    var keyTarget = filterInput || list;
    if (!filterInput) list.tabIndex = 0;
    keyTarget.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); moveActive(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); moveActive(-1); }
      else if (e.key === 'Enter') {
        var cur = list.querySelector('.pane-git-item.is-active');
        if (cur) { e.preventDefault(); cur.click(); }
      }
    });
    if (filterInput) {
      filterInput.addEventListener('input', function () {
        renderPopoverBody(pop, paneId, serverId, repos, filterInput);
      });
      filterInput.focus({ preventScroll: true });
    } else {
      list.focus({ preventScroll: true });
    }

    document.addEventListener('mousedown', onPopoverOutside, true);
    document.addEventListener('keydown', onPopoverKeydown, true);
  }

  function togglePaneGitPopover(paneId, serverId, anchorEl, repos) {
    if (openPopover && openPopover.paneId === paneId && openPopover.serverId === serverId && openPopover.anchorEl === anchorEl) {
      closePopover();
      return;
    }
    openPaneGitPopover(paneId, serverId, anchorEl, repos);
  }

  function buildPrimaryChip(repo, isMulti) {
    var project = repo.repoName || repo.root.split(/[\\/]/).filter(Boolean).pop() || repo.root;
    var branch = repo.detached ? 'HEAD' : (repo.branch || '—');
    var chip = el('button', 'pane-rail-git-chip' + (isMulti ? ' is-primary' : ''));
    chip.type = 'button';
    chip.innerHTML = icon('branch');
    if (repo.isWorktree) chip.appendChild(el('span', 'prg-wt', 'WT'));
    chip.appendChild(el('span', 'prg-project', project));
    var sep = el('span', 'prg-sep', '/');
    sep.setAttribute('aria-hidden', 'true');
    chip.appendChild(sep);
    chip.appendChild(el('span', 'prg-branch', branch));
    if (repo.dirtyCount > 0) chip.appendChild(el('span', 'prg-dirty', '●' + repo.dirtyCount));
    if (repo.ahead > 0) chip.appendChild(el('span', 'prg-track', '↑' + repo.ahead));
    if (repo.behind > 0) chip.appendChild(el('span', 'prg-track', '↓' + repo.behind));
    chip.title = repo.root + ' · ' + branch + (repo.dirtyCount ? ' · ' + repo.dirtyCount + ' 个改动' : ' · 干净') + '\n点击打开 Git (' + ui.keysText('Alt+Shift+G') + ')';
    chip.setAttribute('aria-label', 'Git 项目 ' + project + '，分支 ' + branch + '，' + (repo.dirtyCount || 0) + ' 个改动');
    chip.addEventListener('click', function (e) {
      e.stopPropagation();
      openGit({ path: repo.root });
    });
    return chip;
  }

  function renderPaneSlot(pane, repos, serverId) {
    var slot = pane.slotEl;
    var rail = pane.railEl;
    if (!slot || !slot.isConnected) return;
    var key = railPaneKey(serverId, pane.paneId);
    var isPanePopover = Boolean(openPopover && openPopover.paneId === pane.paneId && openPopover.serverId === serverId);
    if (!repos || !repos.length) {
      slot.replaceChildren();
      slot.hidden = true;
      slot.dataset.paneGitKey = key;
      if (rail) rail.classList.remove('has-pane-git', 'hide-pane-ctx');
      if (isPanePopover) closePopover();
      return;
    }

    var primary = repos[0];
    var nodes = [buildPrimaryChip(primary, repos.length > 1)];
    if (repos.length > 1) {
      var hiddenDirty = repos.slice(1).reduce(function (sum, r) { return sum + (r.dirtyCount || 0); }, 0);
      var totalDirty = hiddenDirty + (primary.dirtyCount || 0);
      var moreBtn = el('button', 'pane-rail-git-more');
      moreBtn.type = 'button';
      moreBtn.setAttribute('aria-haspopup', 'dialog');
      moreBtn.setAttribute('aria-expanded', String(isPanePopover));
      moreBtn.setAttribute('aria-label', '展开本窗格全部 ' + repos.length + ' 个 Git 仓库');
      moreBtn.title = '共 ' + repos.length + ' 个关联 Git 仓库，点击展开切换';

      var expandLabel = el('span', 'prg-expand-label');
      expandLabel.appendChild(document.createTextNode('+' + (repos.length - 1)));
      if (hiddenDirty > 0) {
        expandLabel.appendChild(document.createTextNode(' · '));
        expandLabel.appendChild(el('span', 'prg-dirty', '●' + hiddenDirty));
      }

      var compactLabel = el('span', 'prg-compact-label');
      compactLabel.innerHTML = icon('branch');
      compactLabel.appendChild(el('span', '', String(repos.length)));
      if (totalDirty > 0) compactLabel.appendChild(el('span', 'prg-dirty', '●' + totalDirty));

      var caret = el('span', 'prg-caret');
      caret.innerHTML = icon('chevronDown');
      moreBtn.append(expandLabel, compactLabel, caret);

      moreBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        togglePaneGitPopover(pane.paneId, serverId, moreBtn, repos);
      });
      nodes.push(moreBtn);
      if (isPanePopover) {
        openPopover.anchorEl = moreBtn;
        openPopover.repos = repos;
        renderPopoverBody(openPopover.el, pane.paneId, serverId, repos, openPopover.el.querySelector('.blk-input'));
      }
    } else if (isPanePopover) {
      closePopover();
    }

    slot.replaceChildren.apply(slot, nodes);
    slot.hidden = false;
    slot.dataset.paneGitKey = key;
    if (rail) {
      rail.classList.add('has-pane-git');
      var cwdBase = String(pane.cwd || '').split(/[\\/]/).filter(Boolean).pop() || '';
      var matchesPrimary = Boolean(cwdBase && (cwdBase === primary.repoName || cwdBase === primary.worktreeName));
      rail.classList.toggle('hide-pane-ctx', matchesPrimary);
    }
  }

  function fetchPaneReposFallback(client, panes) {
    return Promise.all(panes.map(function (p) {
      return client.get('/api/git/status', { path: '.', paneId: p.paneId }).then(function (data) {
        if (!data || !data.root) return [p.paneId, { cwd: p.cwd || '', repos: [] }];
        var name = data.repoName || data.root.split(/[\\/]/).filter(Boolean).pop() || 'Git';
        return [p.paneId, {
          cwd: p.cwd || '',
          repos: [{
            root: data.root,
            mainRoot: data.mainRoot || data.root,
            repoName: name,
            isWorktree: !!data.isWorktree,
            hasWorktrees: !!data.hasWorktrees,
            worktreeName: data.worktreeName || null,
            branch: data.branch,
            detached: !!data.detached,
            ahead: data.ahead || 0,
            behind: data.behind || 0,
            dirtyCount: Array.isArray(data.files) ? data.files.length : 0,
            source: 'cwd',
            displayPath: data.displayPath || shortenHomePath(data.root),
          }],
        }];
      }).catch(function () {
        return [p.paneId, { cwd: p.cwd || '', repos: [] }];
      });
    })).then(function (entries) {
      var map = {};
      entries.forEach(function (pair) { map[pair[0]] = pair[1]; });
      return { panes: map };
    });
  }

  function isVisibleRailPane(pane, activePaneId) {
    if (!pane) return false;
    if (pane.visible === false || pane.hidden === true || pane.parked === true) return false;
    var el = pane.paneEl || pane.railEl || pane.slotEl;
    if (!el) return !activePaneId || pane.paneId === activePaneId;
    if (el.isConnected === false) return false;
    if (el.hidden) return false;
    if (typeof el.closest === 'function' && el.closest('[hidden], .seam-stage-ghost, .is-offstage, .is-parked')) {
      return false;
    }
    return true;
  }

  function refreshPaneRail(force) {
    var session = window.Workbench && typeof window.Workbench.focusedSession === 'function'
      ? window.Workbench.focusedSession()
      : null;
    if (!session || typeof session.getPaneRailSlots !== 'function') {
      closePopover();
      return Promise.resolve();
    }
    var snapshot = session.getPaneRailSlots();
    var allPanes = (snapshot && snapshot.panes) || [];
    if (!allPanes.length || !PanelSlots.hasPlugin('git', snapshot.serverId)) {
      closePopover();
      return Promise.resolve();
    }
    if (!force && (document.visibilityState !== 'visible' || document.hidden === true)) return Promise.resolve();
    if (railBusy && !force) return Promise.resolve();

    var panes = allPanes.filter(function (pane) {
      return isVisibleRailPane(pane, session.activePaneId);
    });
    if (!panes.length) return Promise.resolve();

    railBusy = true;
    var asked = ++railAsked;
    var serverId = snapshot.serverId || currentRailServerId();
    var client = ui.client(serverId);
    var paneIds = panes.map(function (p) { return p.paneId; }).join(',');

    return client.get('/api/git/pane-repos', { paneIds: paneIds }).catch(function (err) {
      if (err && err.status === 404) return fetchPaneReposFallback(client, panes);
      throw err;
    }).then(function (data) {
      if (asked !== railAsked) return;
      var paneMap = (data && data.panes) || {};
      var updatedPaneIds = [];
      var activeKeys = new Set();
      allPanes.forEach(function (pane) {
        activeKeys.add(railPaneKey(serverId, pane.paneId));
      });
      panes.forEach(function (pane) {
        var key = railPaneKey(serverId, pane.paneId);
        activeKeys.add(key);
        var info = paneMap[pane.paneId];
        var repos = (info && info.repos) || [];
        var sig = JSON.stringify(repos);
        var cwd = pane.cwd || '';
        var prev = railLastByPane.get(key);
        var sigChanged = !prev || prev.sig !== sig;
        var cwdChanged = Boolean(prev && prev.cwd !== cwd);
        if (sigChanged) updatedPaneIds.push(pane.paneId);
        if (prev) railLastByPane.delete(key);
        railLastByPane.set(key, { repos: repos, sig: sig, cwd: cwd });
        var slot = pane.slotEl;
        var slotNeedsRender = false;
        if (slot && slot.isConnected) {
          if (slot.dataset.paneGitKey !== key) {
            slotNeedsRender = true;
          } else if (repos.length > 0) {
            slotNeedsRender = slot.childElementCount === 0 || slot.hidden;
          } else {
            slotNeedsRender = slot.childElementCount > 0 || !slot.hidden || Boolean(pane.railEl && pane.railEl.classList.contains('has-pane-git'));
          }
        }
        if (sigChanged || cwdChanged || slotNeedsRender) {
          renderPaneSlot(pane, repos, serverId);
        }
      });
      pruneRailCache(serverId, activeKeys);
      if (openPopover && openPopover.serverId === serverId && !activeKeys.has(railPaneKey(serverId, openPopover.paneId))) {
        closePopover();
      }
      if (updatedPaneIds.length) {
        window.dispatchEvent(new CustomEvent('pane-git-updated', { detail: { paneIds: updatedPaneIds } }));
      }
    }).catch(function () {
      // Transient failure keeps last known rail chips instead of flickering empty.
    }).finally(function () {
      if (asked === railAsked) railBusy = false;
    });
  }

  function schedulePaneRail(delayMs) {
    clearTimeout(railTimer);
    railTimer = setTimeout(function () { refreshPaneRail(false); }, delayMs == null ? 250 : delayMs);
  }

  var gitOpens = 0;

  /**
   * Git for the pane in focus, as it is now: focus and the pane's directory both move
   * without telling anyone, so this asks every time. The repository is found first and
   * opened by its root, so a block already showing it comes up with its draft, and a
   * block showing another repository is never pointed somewhere else.
   */
  function openGit(options) {
    if (options && typeof options === 'object' && typeof options.path === 'string' && options.path) {
      BlockHost.open('git', { path: options.path });
      return;
    }
    var open = ++gitOpens;
    var selected = ui.selectedContext();
    var moved = function () { return open !== gitOpens || ui.selectedContext().key !== selected.key; };
    var diagnostic = window.Diagnostics && window.Diagnostics.beginGit(selected.serverId);
    var phase = 'focus';
    if (!selected.paneId) {
      if (selected.onTerminal) toast('这个窗口还没打开好，稍后再试');
      else BlockHost.open('git', { path: '.' });
      return;
    }
    ui.focusedContext().then(function (ctx) {
      if (ctx.focusRequestKey === selected.key && ctx.viewId === selected.viewId && ui.selectedContext().key === ctx.key) selected = ctx;
      if (moved()) { if (diagnostic) diagnostic({ code: 'GIT_STALE' }); return null; }
      phase = 'status';
      return ui.client(ctx.serverId).get('/api/git/status', { path: '.', paneId: ctx.paneId }).then(function (data) {
        if (moved()) { if (diagnostic) diagnostic({ code: 'GIT_STALE' }); return; }
        phase = 'render';
        BlockHost.open('git', { path: data.root });
      }, function () {
        if (moved()) return;
        // Keyed by the pane, and it says itself that this is not a repository, or what went wrong.
        BlockHost.open('git', { path: '.', paneId: ctx.paneId });
      });
    }).catch(function (err) {
      if (diagnostic) diagnostic({ code: phase === 'focus' ? 'GIT_FOCUS_ERROR' : (phase === 'render' ? 'GIT_RENDER_ERROR' : 'GIT_API_ERROR'), status: err.status });
      if (!moved()) toast('无法确定当前窗格：' + errorText(err), { error: true });
    });
  }

  PanelSlots.commands.register({ id: 'git', order: 20, group: 'block', title: 'Git', icon: 'git', keys: 'Alt+Shift+G', code: 'KeyG', run: function () { return openGit(); }, keywords: 'git diff stage commit branch push pull 提交 暂存 分支 历史' });
  Blocks.openGit = openGit;
  Blocks._paneGit = {
    get: function (paneId, serverId) {
      var sid = serverId || currentRailServerId();
      var entry = railLastByPane.get(railPaneKey(sid, paneId));
      return entry ? entry.repos : null;
    },
    refresh: refreshPaneRail,
    schedule: schedulePaneRail,
    closePopover: closePopover,
  };

  function openCommitNotice(notice) {
    var target = notice.target;
    var serverId = notice.serverId || (target && target.serverId);
    var wantedPaneId = (target && target.paneId) || notice.paneId || null;
    var blockParams = notice.commit && notice.commit !== 'WORKTREE'
      ? { path: notice.path, commit: notice.commit }
      : { path: notice.path };
    return ui.client(serverId).get('/api/workspace').then(function (workspace) {
      // Pane IDs can be reused after a tmux restart. Only follow the stable
      // source window within the same instance; otherwise open explicitly here.
      var current = target && workspace.instanceId === target.instanceId
        ? ui.windowTarget(serverId, wantedPaneId ? [wantedPaneId] : [], workspace, target)
        : null;
      if (current && window.Router) {
        BlockHost.openInWindow('git', blockParams, current);
        return ui.revealWindow(current, function () {
          BlockHost.open('git', blockParams);
          return true;
        });
      }
      if (ui.currentContext().serverId === serverId) BlockHost.open('git', blockParams);
      else { toast('请先切换到提交所在的服务器'); return false; }
      return true;
    }).catch(function (err) { toast(errorText(err)); return false; });
  }
  Blocks.openGitNotice = openCommitNotice;

  var MAX_DELIVERED_COMMIT_ARRIVALS = 200;
  var commitArrivalSequence = 0;
  var deliveredCommitArrivals = new Map();

  function rememberCommitArrival(key, sequence) {
    if (deliveredCommitArrivals.has(key)) deliveredCommitArrivals.delete(key);
    deliveredCommitArrivals.set(key, sequence);
    while (deliveredCommitArrivals.size > MAX_DELIVERED_COMMIT_ARRIVALS) {
      var oldest = deliveredCommitArrivals.keys().next().value;
      deliveredCommitArrivals.delete(oldest);
    }
  }

  function openCommitFromPane(event) {
    var sequence = ++commitArrivalSequence;
    var serverId = event.serverId || ui.currentContext().serverId;
    if (event.serverPersisted && window.DockSync && typeof window.DockSync.noteServerRevision === 'function') {
      window.DockSync.noteServerRevision(serverId, event.dockRevision);
    }
    var workspace = window.AppShell && AppShell.workspace ? AppShell.workspace(serverId) : null;
    var paneIds = event.paneId ? [event.paneId] : [];
    var target = ui.windowTarget(serverId, paneIds, workspace, event);
    var resolveTarget = (target && (!event.paneId || target.paneId)) ? Promise.resolve(target)
      : ui.client(serverId).get('/api/workspace').then(function (data) {
        return ui.windowTarget(serverId, paneIds, data, event) || target;
      }, function () { return target; });
    return resolveTarget.then(function (target) {
      var isWorktree = event.commit === 'WORKTREE';
      var openParams = isWorktree ? { path: event.path } : { path: event.path, commit: event.commit };
      // Automatic deliveries only update the merged notice. Creating/updating a
      // block here would replace the commit being read and fetch its diff.
      var result = event.activate === false ? 'background'
        : target ? BlockHost.openInWindow('git', openParams, target, { skipServerSync: !!event.serverPersisted }) : 'unavailable';
      var short = String(event.commit || '').slice(0, 8);
      var message = isWorktree
        ? '工作区有 ' + (event.dirtyCount ? event.dirtyCount + ' 处' : '') + '待审阅变更'
        : (result === 'background' ? '有新提交待查看：' + short
          : result === 'activated' ? '已打开提交预览：' + short
            : result === 'queued' ? '提交预览已加入所属窗口的侧栏：' + short
              : result === 'hidden' ? '提交预览已加入侧栏：' + short : '提交预览待查看：' + short);
      // Source lookups may finish out of order. Keep the latest received notice
      // for this exact repository/window, while still honoring explicit opens.
      if (target) {
        var arrivalKey = JSON.stringify([serverId, target.instanceId, target.windowId, event.path]);
        if ((deliveredCommitArrivals.get(arrivalKey) || 0) > sequence) return;
        rememberCommitArrival(arrivalKey, sequence);
      }
      var notice = Object.assign({}, event, { serverId: serverId, target: target, type: 'git', message: message,
        id: event.noticeId || ('git-' + encodeURIComponent([serverId, target && target.instanceId, target && target.windowId, event.path, event.commit].join('\u0000'))),
        skipServerSync: !!event.serverPersisted,
        session: target && target.session, windowIndex: target && target.windowIndex, windowName: target && target.windowName });
      var open = function () { return openCommitNotice(notice); };
      if (window.NotificationPanel && NotificationPanel.addPreview) NotificationPanel.addPreview(notice, open);
    }).catch(function (err) { toast(errorText(err)); });
  }
  PanelSlots.openers.register({ id: 'open-git', run: openCommitFromPane });

  // --- git gutter in the code preview ---------------------------------------------

  function decorateGitGutter(body, absPath) {
    ui.client().get('/api/git/line-changes', { path: absPath }).then(function (data) {
      var gutter = body.querySelector('.fp-line-numbers');
      if (!gutter) return;
      var count = gutter.textContent.split('\n').length;
      var marks = new Array(count + 1);
      if (!data.tracked && data.untracked) {
        for (var n = 1; n <= count; n++) marks[n] = 'added';
      }
      (data.changes || []).forEach(function (change) {
        for (var line = change.start; line <= Math.min(change.end, count); line++) marks[line] = change.type;
      });
      if (!marks.some(Boolean)) return;
      var html = [];
      for (var i = 1; i <= count; i++) {
        html.push(marks[i] ? '<span class="fp-git-' + marks[i] + '">' + i + '</span>' : String(i));
      }
      gutter.innerHTML = html.join('\n');
      gutter.classList.add('fp-has-git');
    }).catch(function () { /* not a repository: plain gutter */ });
  }

  Blocks.decorateGitGutter = decorateGitGutter;

  // The file preview's "more" menu: Git change history & blame for the current file/directory.
  Blocks.registerPreviewActions({ id: 'git', order: 30, items: function (file, ctx) {
    var svgPaths = ui.iconPaths;
    var items = [];
    if (window.BlockHost && file && file.absPath) {
      var isDir = !!file.isDirectory;
      items.push({
        label: isDir ? '目录历史' : '文件历史',
        hint: isDir ? '查看该目录的 Git 变动历史' : '查看当前文件的 Git 改动、历史与 Blame',
        icon: svgPaths('history'),
        run: function () {
          window.BlockHost.open('git', {
            path: file.absPath,
            filePath: file.absPath,
            isDirectory: isDir,
            paneId: ctx && ctx.paneId,
          });
        },
      });
    }
    return items;
  } });

  // --- boot ---
  window.addEventListener('hashchange', function () { closePopover(); schedulePaneRail(300); });
  window.addEventListener('terminal-target-server', function () {
    railAsked += 1;
    closePopover();
    schedulePaneRail(300);
  });
  window.addEventListener('workbench-panes-changed', function (e) {
    if (e.detail && e.detail.disposed) closePopover();
    schedulePaneRail(250);
  });
  window.addEventListener('workbench-focus-changed', function () { schedulePaneRail(300); });
  window.addEventListener('pane-git-changed', function (e) {
    var session = window.Workbench && typeof window.Workbench.focusedSession === 'function'
      ? window.Workbench.focusedSession()
      : null;
    if (!session || (e.detail && e.detail.serverId && session.target && session.target.serverId !== e.detail.serverId)) return;
    schedulePaneRail(250);
  });
  window.addEventListener('git-write-completed', function () { refreshPaneRail(true); });
  window.addEventListener('resize', closePopover);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') refreshPaneRail(false);
  });
  setInterval(function () {
    if (document.visibilityState === 'visible' && document.hidden !== true) {
      refreshPaneRail(false);
    }
  }, 60000);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { schedulePaneRail(400); });
  else setTimeout(function () { schedulePaneRail(400); }, 0);
})();
