// Authoritative scroll-anchor capture, width-reflow/truncation restoration,
// xterm Viewport._latestYDisp desync repair, and CSI 3J isUserScrolling guard.

function isUsableAnchorText(text) {
  if (!text || text.length < 6) return false;
  const alnum = text.match(/[\p{L}\p{N}]/gu);
  if (!alnum || alnum.length < 2) return false;
  if (/^(.)\1+$/u.test(text)) return false;
  return true;
}

/** Extract up to `maxLines` distinctive visible lines from `buf` starting at `viewportY`. */
export function extractAnchorLines(buf, viewportY, rows, maxLines = 3) {
  if (!buf || typeof buf.getLine !== 'function') return [];
  const rowCount = Math.min(Math.max(0, Math.round(Number(rows) || 0)), 40);
  const startY = Math.max(0, Math.round(Number(viewportY) || 0));
  const anchors = [];
  for (let r = 0; r < rowCount; r += 1) {
    const line = buf.getLine(startY + r);
    const trimmed = line?.translateToString?.(true)?.trim?.() || '';
    if (!isUsableAnchorText(trimmed)) continue;
    anchors.push({ rowOffset: r, text: trimmed.slice(0, 160) });
    if (anchors.length >= maxLines) break;
  }
  return anchors;
}

/** Capture scroll position, ratio, grid width, and content anchors from active buffer. */
export function captureTerminalScrollAnchor(term, options = {}) {
  const buf = term?.buffer?.active;
  if (!buf || buf.type === 'alternate') return null;
  const baseY = Number(buf.baseY);
  const viewportY = Number(buf.viewportY);
  if (!Number.isFinite(baseY) || !Number.isFinite(viewportY) || baseY < 0 || viewportY < 0) {
    return null;
  }
  const clampedBaseY = Math.max(0, Math.round(baseY));
  const clampedViewportY = Math.max(0, Math.min(clampedBaseY, Math.round(viewportY)));
  const fromBottom = Math.max(0, clampedBaseY - clampedViewportY);
  const atBottom = fromBottom === 0;
  const ratio = clampedBaseY > 0 ? Math.max(0, Math.min(1, clampedViewportY / clampedBaseY)) : 1;
  const cols = Number.isInteger(term.cols) && term.cols > 0 ? term.cols : 0;
  const rows = Number.isInteger(term.rows) && term.rows > 0 ? term.rows : 0;
  const anchorLines = (!atBottom && rows > 0 && typeof buf.getLine === 'function')
    ? extractAnchorLines(buf, clampedViewportY, rows)
    : [];
  return {
    atBottom,
    fromBottom,
    viewportY: clampedViewportY,
    baseY: clampedBaseY,
    ratio,
    cols,
    rows,
    anchorLines,
    locked: Boolean(options.locked),
    lockUntil: Number(options.lockUntil) || 0,
  };
}

function findAnchorViewportY(nextBuf, anchorLines, nextBaseY, expectedY, sameWidth, nextRows) {
  if (!Array.isArray(anchorLines) || anchorLines.length === 0 || typeof nextBuf?.getLine !== 'function') {
    return null;
  }
  const maxLines = Math.min(Number(nextBuf.length) || (nextBaseY + Math.max(0, nextRows || 0)), 10_500);
  if (maxLines <= 0) return null;

  if (sameWidth) {
    const primary = anchorLines[0];
    let bestY = null;
    let bestScore = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let row = 0; row < maxLines; row += 1) {
      const text = nextBuf.getLine(row)?.translateToString?.(true)?.trim?.().slice(0, 160) || '';
      if (text !== primary.text) continue;
      const y = Math.max(0, Math.min(nextBaseY, row - primary.rowOffset));
      let score = 0;
      for (const anchor of anchorLines) {
        const cmp = nextBuf.getLine(y + anchor.rowOffset)?.translateToString?.(true)?.trim?.().slice(0, 160) || '';
        if (cmp === anchor.text) score += 1;
      }
      const qualified = score >= 2
        || (anchorLines.length === 1 && primary.text.length >= 10)
        || (score === 1 && primary.text.length >= 16);
      if (!qualified) continue;
      const dist = Math.abs(y - expectedY);
      if (score > bestScore || (score === bestScore && dist < bestDist)) {
        bestScore = score;
        bestDist = dist;
        bestY = y;
      }
    }
    return bestY;
  }

  const first = anchorLines[0];
  if (!first || first.text.length < 12) return null;
  const needle = first.text.slice(0, 28);
  const candidates = [];
  for (let row = 0; row < maxLines; row += 1) {
    const text = nextBuf.getLine(row)?.translateToString?.(true)?.trim?.() || '';
    if (!text) continue;
    if (text.includes(needle) || (text.length >= 12 && first.text.includes(text))) {
      candidates.push(row);
      if (candidates.length > 5) return null;
    }
  }
  if (candidates.length === 0) return null;
  let bestY = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const row of candidates) {
    const y = Math.max(0, Math.min(nextBaseY, row - Math.min(first.rowOffset, row)));
    const dist = Math.abs(y - expectedY);
    if (dist < bestDist) {
      bestDist = dist;
      bestY = y;
    }
  }
  return bestY;
}

/** Resolve target `viewportY` on `nextBuf` from a saved scroll anchor without clamping to 0 on reflow/truncation. */
export function resolveRestoredViewportY(anchor, nextBuf, nextCols = 0, nextRows = 0) {
  if (!anchor || !nextBuf || nextBuf.type === 'alternate') return null;
  const nextBaseY = Math.max(0, Math.round(Number(nextBuf.baseY) || 0));
  if (nextBaseY <= 0) return 0;
  if (anchor.atBottom || anchor.fromBottom <= 0) return nextBaseY;

  const sameWidth = !(anchor.cols > 0 && nextCols > 0 && anchor.cols !== nextCols);
  let expectedY;
  if (sameWidth && anchor.fromBottom <= nextBaseY) {
    expectedY = nextBaseY - anchor.fromBottom;
  } else {
    expectedY = Math.round(anchor.ratio * nextBaseY);
    if (expectedY >= nextBaseY && nextBaseY >= 1) {
      expectedY = nextBaseY - 1;
    }
  }

  const matchedY = findAnchorViewportY(nextBuf, anchor.anchorLines, nextBaseY, expectedY, sameWidth, nextRows);
  if (matchedY != null) return matchedY;
  return Math.max(0, Math.min(nextBaseY, expectedY));
}

/** Flush stale xterm Viewport._latestYDisp cache and align scrollable scrollTop with buffer.ydisp. */
export function syncXtermViewportScroll(term, targetYdisp = null) {
  const core = term?._core;
  const viewport = core?._viewport;
  const buf = core?._bufferService?.buffer;
  const dims = core?._renderService?.dimensions;
  if (!viewport || !buf) return false;
  viewport._latestYDisp = undefined;
  const cellH = dims?.css?.cell?.height || 0;
  const canvasH = dims?.css?.canvas?.height || 0;
  if (!(cellH > 0 && canvasH > 0)) return false;
  const ybase = Math.max(0, Number(buf.ybase) || 0);
  const ydisp = targetYdisp == null
    ? Math.max(0, Math.min(ybase, Math.round(Number(buf.ydisp) || 0)))
    : Math.max(0, Math.min(ybase, Math.round(targetYdisp)));
  if (typeof viewport._sync === 'function') {
    viewport._sync(ydisp);
    viewport._latestYDisp = undefined;
    return true;
  }
  return false;
}

/** Restore terminal scroll position cleanly, keeping xterm Viewport and BufferService synchronized. */
export function restoreTerminalScroll(term, targetY, atBottom = false) {
  const buf = term?.buffer?.active;
  if (!buf || buf.type === 'alternate') return false;
  const baseY = Math.max(0, Math.round(Number(buf.baseY) || 0));
  const bufService = term?._core?._bufferService;

  syncXtermViewportScroll(term);

  if (atBottom || targetY >= baseY) {
    if (Number(buf.viewportY) !== baseY) {
      term.scrollToBottom?.();
    }
    if (bufService?.buffer) {
      if (bufService.buffer.ydisp !== bufService.buffer.ybase) {
        bufService.scrollLines?.(bufService.buffer.ybase - bufService.buffer.ydisp, true);
      }
      bufService.isUserScrolling = false;
    }
    syncXtermViewportScroll(term, baseY);
    return true;
  }

  const clamped = Math.max(0, Math.min(baseY, Math.round(targetY)));
  if (Number(buf.viewportY) !== clamped) {
    term.scrollToLine?.(clamped);
  }
  if (bufService?.buffer) {
    if (bufService.buffer.ydisp !== clamped) {
      bufService.scrollLines?.(clamped - bufService.buffer.ydisp, true);
    }
    bufService.isUserScrolling = clamped < baseY;
  }
  syncXtermViewportScroll(term, clamped);
  return true;
}

/** Clear xterm BufferService.isUserScrolling before built-in CSI 3J (erase scrollback) executes. */
export function installClearScrollbackScrollFix(term) {
  if (typeof term?.parser?.registerCsiHandler !== 'function') return () => {};
  const disp = term.parser.registerCsiHandler({ final: 'J' }, (params) => {
    if (params?.[0] === 3) {
      const core = term._core;
      if (core?._bufferService) core._bufferService.isUserScrolling = false;
      if (core?._viewport) core._viewport._latestYDisp = undefined;
    }
    return false;
  });
  return () => {
    disp?.dispose?.();
  };
}

/** Distinguish live terminal output growth from genuine user scrolling. */
export function isOutputOnlyScrollDelta(prevState, nextState) {
  if (!prevState || !nextState) return false;
  if (nextState.baseY > prevState.baseY && (nextState.viewportY === nextState.baseY || nextState.viewportY === prevState.viewportY)) {
    return true;
  }
  if (nextState.baseY === prevState.baseY && nextState.viewportY === prevState.viewportY) {
    return true;
  }
  return false;
}
