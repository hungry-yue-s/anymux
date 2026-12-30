/* global Blocks */

(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.GitBlameView = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  var ROW_HEIGHT = 22;
  var VIRTUAL_THRESHOLD = 250;
  var OVERSCAN = 30;
  var HIGHLIGHT_MAX_CHARS = 200000;

  function formatRelativeTime(authorTimeSec, nowSec) {
    if (!authorTimeSec || authorTimeSec <= 0) return '';
    var now = typeof nowSec === 'number' && Number.isFinite(nowSec) ? nowSec : Math.floor(Date.now() / 1000);
    var diff = Math.max(0, now - authorTimeSec);
    if (diff < 60) return '刚刚';
    if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
    if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
    if (diff < 2592000) return Math.floor(diff / 86400) + ' 天前';
    if (diff < 31536000) return Math.floor(diff / 2592000) + ' 个月前';
    return Math.floor(diff / 31536000) + ' 年前';
  }

  function buildBlameModel(data, nowSec) {
    var rawCommits = (data && data.commits) || {};
    var rawLines = (data && Array.isArray(data.lines)) ? data.lines : [];
    var now = typeof nowSec === 'number' && Number.isFinite(nowSec) ? nowSec : Math.floor(Date.now() / 1000);

    var minTime = Infinity;
    var maxTime = -Infinity;
    Object.keys(rawCommits).forEach(function (hash) {
      var c = rawCommits[hash];
      if (!c || c.uncommitted || !c.authorTime || c.authorTime <= 0) return;
      if (c.authorTime < minTime) minTime = c.authorTime;
      if (c.authorTime > maxTime) maxTime = c.authorTime;
    });
    if (!Number.isFinite(minTime)) {
      minTime = 0;
      maxTime = 0;
    }

    var commits = {};
    Object.keys(rawCommits).forEach(function (hash) {
      var c = rawCommits[hash] || {};
      var uncommitted = !!c.uncommitted || /^0{40}$/.test(hash);
      var heatLevel = -1;
      if (!uncommitted) {
        if (c.authorTime > 0 && maxTime > minTime) {
          heatLevel = Math.max(0, Math.min(5, Math.round(((c.authorTime - minTime) / (maxTime - minTime)) * 5)));
        } else if (c.authorTime > 0) {
          heatLevel = 5;
        } else {
          heatLevel = 0;
        }
      }
      commits[hash] = Object.assign({}, c, {
        hash: hash,
        short: uncommitted ? '未提交' : (c.short || hash.slice(0, 8)),
        author: uncommitted ? (c.author || '未提交') : (c.author || ''),
        uncommitted: uncommitted,
        heatLevel: heatLevel,
        relativeDate: uncommitted ? '未提交' : formatRelativeTime(c.authorTime, now),
      });
    });

    var hashToLineIndices = new Map();
    var lines = rawLines.map(function (item, index) {
      var isGroupStart = index === 0 || rawLines[index - 1].hash !== item.hash;
      var bucket = hashToLineIndices.get(item.hash);
      if (!bucket) {
        bucket = [];
        hashToLineIndices.set(item.hash, bucket);
      }
      bucket.push(index);
      return {
        index: index,
        line: item.line,
        origLine: item.origLine,
        hash: item.hash,
        text: item.text == null ? '' : String(item.text),
        isGroupStart: isGroupStart,
      };
    });

    return {
      file: (data && data.file) || '',
      rev: (data && data.rev) || 'WORKTREE',
      language: (data && data.language) || null,
      commits: commits,
      lines: lines,
      hashToLineIndices: hashToLineIndices,
      minTime: minTime,
      maxTime: maxTime,
    };
  }

  function computeVirtualWindow(totalLines, scrollTop, viewportHeight, rowHeight, overscan) {
    var total = Math.max(0, totalLines || 0);
    var rh = rowHeight || ROW_HEIGHT;
    var pad = overscan == null ? OVERSCAN : Math.max(0, overscan);
    if (total === 0) {
      return { start: 0, end: 0, topPad: 0, bottomPad: 0, totalHeight: 0 };
    }
    var safeHeight = Math.max(rh, viewportHeight || 0);
    var totalHeight = total * rh;
    var maxScroll = Math.max(0, totalHeight - safeHeight);
    var safeTop = Math.max(0, Math.min(maxScroll, scrollTop || 0));
    var firstVisible = Math.floor(safeTop / rh);
    var visibleCount = Math.ceil(safeHeight / rh);
    var start = Math.max(0, Math.min(total, firstVisible - pad));
    var end = Math.max(start, Math.min(total, firstVisible + visibleCount + pad));
    return {
      start: start,
      end: end,
      topPad: start * rh,
      bottomPad: Math.max(0, (total - end) * rh),
      totalHeight: totalHeight,
    };
  }

  function createDomHelpers(doc) {
    var ui = typeof window !== 'undefined' && window.Blocks && window.Blocks.ui ? window.Blocks.ui : null;
    var iconFn = typeof window !== 'undefined' && window.Blocks && typeof window.Blocks.icon === 'function'
      ? window.Blocks.icon
      : function () { return ''; };
    function el(tag, className, text) {
      var node = doc.createElement(tag);
      if (className) node.className = className;
      if (text != null) node.textContent = text;
      return node;
    }
    function button(label, onclick, opts) {
      if (ui && typeof ui.button === 'function' && doc === document) {
        return ui.button(label, onclick, opts);
      }
      opts = opts || {};
      var b = el('button', 'blk-btn' + (opts.className ? ' ' + opts.className : ''));
      b.type = 'button';
      if (opts.icon) {
        var span = el('span', 'blk-btn-ico');
        span.innerHTML = iconFn(opts.icon);
        b.appendChild(span);
      }
      b.appendChild(el('span', 'blk-btn-label', label));
      if (opts.title) b.title = opts.title;
      b.addEventListener('click', onclick);
      return b;
    }
    return { el: el, button: button, icon: iconFn, ui: ui };
  }

  function createBlameView(container, options) {
    options = options || {};
    var doc = (container && container.ownerDocument) || document;
    var dom = createDomHelpers(doc);
    var el = dom.el;
    var button = dom.button;
    var model = buildBlameModel(options.data, options.nowSec);
    var currentFile = options.currentFile || model.file || '';
    var disposed = false;
    var scrollRaf = null;
    var pulseTimer = null;
    var resizeObserver = null;
    var highlightedLines = null;
    var fallbackShown = VIRTUAL_THRESHOLD;
    var renderedWindow = { start: -1, end: -1 };
    var renderedNodes = new Map();

    var targetLine = options.targetLine != null ? Number(options.targetLine) : null;
    var initialIndex = targetLine != null
      ? model.lines.findIndex(function (l) { return l.line === targetLine; })
      : (model.lines.length ? 0 : -1);
    var selectedLineIndex = initialIndex >= 0 ? initialIndex : (model.lines.length ? 0 : null);
    var hoveredLineIndex = null;
    var pulsedLine = targetLine != null && initialIndex >= 0 ? targetLine : null;
    var activeHash = selectedLineIndex != null && model.lines[selectedLineIndex]
      ? model.lines[selectedLineIndex].hash
      : null;

    var root = el('div', 'git-blame-view');

    // --- Top bar ---
    var topBar = el('div', 'git-blame-bar');
    var barLeft = el('div', 'git-blame-bar-left');
    var revText = model.rev === 'WORKTREE'
      ? '工作区'
      : (model.rev === 'HEAD' ? 'HEAD' : model.rev.slice(0, 8));
    var revPill = el('span', 'blk-pill git-blame-rev-pill', revText);
    if (options.revLabel) revPill.title = options.revLabel;
    barLeft.appendChild(revPill);
    if (options.revLabel) {
      var labelSpan = el('span', 'git-blame-rev-subject', options.revLabel);
      labelSpan.title = options.revLabel;
      barLeft.appendChild(labelSpan);
    }
    if (model.file && currentFile && model.file !== currentFile) {
      var pathTag = el('span', 'git-blame-path-tag', '路径：' + model.file);
      pathTag.title = model.file;
      barLeft.appendChild(pathTag);
    }

    var barRight = el('div', 'git-blame-bar-right');
    if (options.canGoBack && typeof options.onBack === 'function') {
      barRight.appendChild(button('返回上层 Blame', options.onBack, {
        icon: 'chevronLeft',
        className: 'blk-btn-ghost blk-btn-small git-blame-back-btn',
      }));
    }
    if (options.canGoBack && typeof options.onResetToLatest === 'function') {
      barRight.appendChild(button('回到当前版本', options.onResetToLatest, {
        className: 'blk-btn-ghost blk-btn-small git-blame-latest-btn',
      }));
    }
    if (typeof options.onOpenFile === 'function') {
      barRight.appendChild(button('打开文件', options.onOpenFile, {
        icon: 'file',
        className: 'blk-btn-ghost blk-btn-small',
      }));
    }
    topBar.append(barLeft, barRight);

    // --- Active commit inspector ---
    var inspector = el('div', 'git-blame-inspector');

    function getDisplayLineIndex() {
      if (hoveredLineIndex != null && model.lines[hoveredLineIndex]) return hoveredLineIndex;
      if (selectedLineIndex != null && model.lines[selectedLineIndex]) return selectedLineIndex;
      return null;
    }

    function updateInspector() {
      inspector.replaceChildren();
      var idx = getDisplayLineIndex();
      var line = idx != null ? model.lines[idx] : null;
      var commit = line ? model.commits[line.hash] : null;
      if (!line || !commit) {
        inspector.appendChild(el('span', 'blk-muted', '悬停或点击代码行查看作者与提交详情'));
        return;
      }

      var meta = el('div', 'git-blame-inspector-meta');
      var hashBtn = el('button', 'blk-btn blk-btn-ghost blk-btn-small git-blame-inspector-hash', commit.short);
      hashBtn.type = 'button';
      hashBtn.disabled = commit.uncommitted;
      if (!commit.uncommitted) {
        hashBtn.title = '在历史中查看 ' + commit.hash;
        hashBtn.addEventListener('click', function () {
          if (typeof options.onOpenCommit === 'function') options.onOpenCommit(commit);
        });
      }
      meta.appendChild(hashBtn);
      meta.appendChild(el('span', 'git-blame-inspector-author', commit.author || '—'));
      if (!commit.uncommitted && commit.relativeDate) {
        meta.appendChild(el('span', 'git-blame-inspector-date', commit.relativeDate));
      }
      meta.appendChild(el('span', 'git-blame-inspector-line', 'L' + line.line));
      var summary = el('span', 'git-blame-inspector-summary', commit.summary || (commit.uncommitted ? '工作区未提交的改动' : ''));
      summary.title = commit.summary || '';
      meta.appendChild(summary);

      var actions = el('div', 'git-blame-inspector-actions');
      if (!commit.uncommitted && typeof options.onOpenCommit === 'function') {
        actions.appendChild(button('查看提交', function () {
          options.onOpenCommit(commit);
        }, { className: 'blk-btn-ghost blk-btn-small git-blame-open-commit-btn' }));
      }
      if (!commit.uncommitted && commit.previous && typeof options.onBlamePrevious === 'function') {
        actions.appendChild(button('↑ 上一版 Blame', function () {
          options.onBlamePrevious({
            rev: commit.previous,
            file: commit.previousFile || model.file || currentFile,
            line: line.origLine,
          });
        }, { className: 'blk-btn-ghost blk-btn-small git-blame-prev-btn', title: '追溯到该行修改前的提交 ' + commit.previous.slice(0, 8) }));
      }
      inspector.append(meta, actions);
    }

    // --- Scroll viewport ---
    var scrollEl = el('div', 'git-blame-scroll');
    scrollEl.tabIndex = 0;
    scrollEl.setAttribute('role', 'region');
    scrollEl.setAttribute('aria-label', '逐行 Blame');
    var canvas = el('div', 'git-blame-canvas');
    var topSpacer = el('div', 'git-blame-spacer');
    var rowsWrap = el('div', 'git-blame-rows');
    var bottomSpacer = el('div', 'git-blame-spacer');
    var moreWrap = el('div', 'git-blame-more-wrap');
    moreWrap.hidden = true;
    canvas.append(topSpacer, rowsWrap, bottomSpacer, moreWrap);
    scrollEl.appendChild(canvas);
    root.append(topBar, inspector, scrollEl);

    function syncActiveCommitHighlight(nextHash) {
      if (nextHash === activeHash) return;
      var prevHash = activeHash;
      activeHash = nextHash;
      if (prevHash && model.hashToLineIndices.has(prevHash)) {
        model.hashToLineIndices.get(prevHash).forEach(function (idx) {
          var node = renderedNodes.get(idx);
          if (node) node.classList.remove('is-blame-same-commit');
        });
      }
      if (nextHash && model.hashToLineIndices.has(nextHash)) {
        model.hashToLineIndices.get(nextHash).forEach(function (idx) {
          var node = renderedNodes.get(idx);
          if (node) node.classList.add('is-blame-same-commit');
        });
      }
    }

    function setRowCodeContent(codeEl, lineObj) {
      var lineHtml = highlightedLines && typeof highlightedLines[lineObj.index] === 'string'
        ? highlightedLines[lineObj.index]
        : null;
      if (lineHtml !== null) {
        codeEl.innerHTML = lineHtml || ' ';
      } else {
        codeEl.textContent = lineObj.text;
      }
    }

    function buildRowElement(lineObj) {
      var idx = lineObj.index;
      var commit = model.commits[lineObj.hash] || {
        hash: lineObj.hash, short: lineObj.hash.slice(0, 8), author: '', relativeDate: '',
        heatLevel: 0, uncommitted: false, summary: '',
      };
      var cls = 'git-blame-row';
      if (lineObj.isGroupStart) cls += ' is-group-start';
      if (activeHash && lineObj.hash === activeHash) cls += ' is-blame-same-commit';
      if (selectedLineIndex === idx) cls += ' is-selected';
      if (pulsedLine === lineObj.line) cls += ' is-blame-target-pulse';

      var row = el('div', cls);
      row.dataset.line = String(lineObj.line);
      row.dataset.index = String(idx);
      row.dataset.hash = lineObj.hash;

      var heatCls = commit.uncommitted ? 'is-uncommitted' : ('is-heat-' + commit.heatLevel);
      var heat = el('span', 'git-blame-heat ' + heatCls);
      heat.setAttribute('aria-hidden', 'true');
      row.appendChild(heat);

      var gutter = el('div', 'git-blame-gutter');
      if (lineObj.isGroupStart) {
        var hashBtn = el('button', 'git-blame-hash' + (commit.uncommitted ? ' is-uncommitted' : ''), commit.short);
        hashBtn.type = 'button';
        hashBtn.disabled = commit.uncommitted;
        hashBtn.title = commit.uncommitted ? '工作区未提交的改动' : (commit.hash + (commit.summary ? '\n' + commit.summary : ''));
        hashBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          if (!commit.uncommitted && typeof options.onOpenCommit === 'function') {
            options.onOpenCommit(commit);
          }
        });
        var author = el('span', 'git-blame-author', commit.author);
        author.title = commit.author;
        var dateEl = el('span', 'git-blame-date', commit.relativeDate);
        gutter.append(hashBtn, author, dateEl);
      } else {
        gutter.setAttribute('aria-hidden', 'true');
      }
      row.appendChild(gutter);

      var ln = el('span', 'git-blame-ln', String(lineObj.line));
      row.appendChild(ln);

      var code = el('span', 'git-blame-code');
      setRowCodeContent(code, lineObj);
      row.appendChild(code);

      row.addEventListener('mouseenter', function () {
        hoveredLineIndex = idx;
        syncActiveCommitHighlight(lineObj.hash);
        updateInspector();
      });
      row.addEventListener('click', function () {
        var prevSelected = selectedLineIndex;
        selectedLineIndex = idx;
        if (prevSelected != null && renderedNodes.has(prevSelected)) {
          renderedNodes.get(prevSelected).classList.remove('is-selected');
        }
        row.classList.add('is-selected');
        syncActiveCommitHighlight(lineObj.hash);
        updateInspector();
      });

      return row;
    }

    function renderWindow(force) {
      if (disposed) return;
      var total = model.lines.length;
      if (total === 0) {
        topSpacer.style.height = '0px';
        bottomSpacer.style.height = '0px';
        moreWrap.hidden = true;
        rowsWrap.replaceChildren();
        renderedNodes.clear();
        renderedWindow = { start: 0, end: 0 };
        return;
      }

      var viewportH = scrollEl.clientHeight || 0;
      var win;
      if (total <= VIRTUAL_THRESHOLD) {
        win = { start: 0, end: total, topPad: 0, bottomPad: 0, totalHeight: total * ROW_HEIGHT };
        moreWrap.hidden = true;
      } else if (viewportH > 0) {
        win = computeVirtualWindow(total, scrollEl.scrollTop, viewportH, ROW_HEIGHT, OVERSCAN);
        moreWrap.hidden = true;
      } else {
        var count = Math.min(total, fallbackShown);
        win = { start: 0, end: count, topPad: 0, bottomPad: 0, totalHeight: count * ROW_HEIGHT };
        if (count < total) {
          moreWrap.hidden = false;
          moreWrap.replaceChildren(button('显示其余 ' + (total - count) + ' 行（共 ' + total + ' 行）', function () {
            fallbackShown = Math.min(total, fallbackShown + VIRTUAL_THRESHOLD);
            renderWindow(true);
          }, { className: 'blk-btn-ghost blk-btn-small git-blame-more-btn' }));
        } else {
          moreWrap.hidden = true;
        }
      }

      if (!force && win.start === renderedWindow.start && win.end === renderedWindow.end) {
        return;
      }
      renderedWindow = { start: win.start, end: win.end };
      topSpacer.style.height = win.topPad + 'px';
      bottomSpacer.style.height = win.bottomPad + 'px';

      var frag = doc.createDocumentFragment();
      renderedNodes.clear();
      for (var i = win.start; i < win.end; i += 1) {
        var rowEl = buildRowElement(model.lines[i]);
        renderedNodes.set(i, rowEl);
        frag.appendChild(rowEl);
      }
      rowsWrap.replaceChildren(frag);
    }

    function scheduleWindowRender() {
      if (disposed) return;
      if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
        renderWindow(false);
        return;
      }
      if (scrollRaf !== null) return;
      scrollRaf = window.requestAnimationFrame(function () {
        scrollRaf = null;
        if (!disposed) renderWindow(false);
      });
    }

    scrollEl.addEventListener('scroll', scheduleWindowRender, { passive: true });
    scrollEl.addEventListener('mouseleave', function () {
      hoveredLineIndex = null;
      var selLine = selectedLineIndex != null ? model.lines[selectedLineIndex] : null;
      syncActiveCommitHighlight(selLine ? selLine.hash : null);
      updateInspector();
    });

    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(function () {
        if (!disposed) scheduleWindowRender();
      });
      resizeObserver.observe(scrollEl);
    }

    function startSyntaxHighlight() {
      if (!model.lines.length || !dom.ui || typeof dom.ui.languageFromPath !== 'function') return;
      var lang = dom.ui.languageFromPath(model.file || currentFile || '') || model.language || null;
      if (!lang) return;
      var totalChars = 0;
      for (var i = 0; i < model.lines.length; i += 1) {
        totalChars += model.lines[i].text.length + 1;
        if (totalChars > HIGHLIGHT_MAX_CHARS) return;
      }
      var fullText = model.lines.map(function (l) { return l.text; }).join('\n');
      function applyHljs(hljs, requireConnected) {
        if (disposed || !hljs || (requireConnected && !root.isConnected)) return;
        if (typeof hljs.getLanguage !== 'function' || !hljs.getLanguage(lang)) return;
        if (typeof dom.ui.splitHighlightedLines !== 'function') return;
        try {
          var rawHtml = hljs.highlight(fullText, { language: lang, ignoreIllegals: true }).value;
          highlightedLines = dom.ui.splitHighlightedLines(rawHtml);
          renderedNodes.forEach(function (rowEl, idx) {
            var codeEl = rowEl.querySelector('.git-blame-code');
            if (codeEl && model.lines[idx]) setRowCodeContent(codeEl, model.lines[idx]);
          });
        } catch (_) { /* keep plain text */ }
      }
      if (typeof window !== 'undefined' && window.hljs) {
        applyHljs(window.hljs, false);
      } else if (typeof dom.ui.ensureHljs === 'function') {
        dom.ui.ensureHljs().then(function (hljs) { applyHljs(hljs, true); });
      }
    }

    function scrollToLine(lineNo) {
      var idx = model.lines.findIndex(function (l) { return l.line === Number(lineNo); });
      if (idx === -1) return false;
      var prevSelected = selectedLineIndex;
      selectedLineIndex = idx;
      hoveredLineIndex = null;
      pulsedLine = model.lines[idx].line;
      if (prevSelected != null && renderedNodes.has(prevSelected)) {
        renderedNodes.get(prevSelected).classList.remove('is-selected');
      }
      syncActiveCommitHighlight(model.lines[idx].hash);
      updateInspector();

      if (scrollEl.clientHeight > 0) {
        scrollEl.scrollTop = Math.max(0, idx * ROW_HEIGHT - Math.floor(scrollEl.clientHeight / 3));
        renderWindow(true);
      } else if (idx >= fallbackShown) {
        fallbackShown = Math.min(model.lines.length, idx + 50);
        renderWindow(true);
      } else if (!renderedNodes.has(idx)) {
        renderWindow(true);
      }

      var node = renderedNodes.get(idx);
      if (node) {
        node.classList.add('is-selected', 'is-blame-target-pulse');
        if (typeof node.scrollIntoView === 'function') {
          try { node.scrollIntoView({ block: 'center' }); } catch (_) {}
        }
      }
      clearTimeout(pulseTimer);
      pulseTimer = setTimeout(function () {
        pulsedLine = null;
        if (node) node.classList.remove('is-blame-target-pulse');
      }, 1200);
      return true;
    }

    updateInspector();
    renderWindow(true);
    startSyntaxHighlight();
    if (targetLine != null && initialIndex >= 0) {
      scrollToLine(targetLine);
    }

    container.replaceChildren(root);

    return {
      el: root,
      model: model,
      scrollToLine: scrollToLine,
      dispose: function () {
        disposed = true;
        if (scrollRaf !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(scrollRaf);
        }
        scrollRaf = null;
        clearTimeout(pulseTimer);
        if (resizeObserver) resizeObserver.disconnect();
        resizeObserver = null;
        renderedNodes.clear();
      },
    };
  }

  return {
    ROW_HEIGHT: ROW_HEIGHT,
    VIRTUAL_THRESHOLD: VIRTUAL_THRESHOLD,
    OVERSCAN: OVERSCAN,
    HIGHLIGHT_MAX_CHARS: HIGHLIGHT_MAX_CHARS,
    formatRelativeTime: formatRelativeTime,
    buildBlameModel: buildBlameModel,
    computeVirtualWindow: computeVirtualWindow,
    createBlameView: createBlameView,
  };
});
