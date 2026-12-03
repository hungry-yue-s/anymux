/* Test fixture only. Inspect the mounted workbench without replacing its renderer or input path. */
(() => {
  const terminals = new Set();
  const webglCanvases = new WeakSet();
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    const context = Reflect.apply(getContext, this, [type, ...args]);
    if (context && /^webgl2?$/.test(type)) webglCanvases.add(this);
    return context;
  };
  const open = window.Terminal.prototype.open;
  window.Terminal.prototype.open = function (...args) {
    const result = Reflect.apply(open, this, args);
    terminals.add(this);
    return result;
  };
  let lastReport = '';
  let prepared = false;
  let source = null;
  const documentID = String(Math.random());
  const initialKeyEvents = [];
  addEventListener('workbench-focus-changed', (event) => { source = event.detail?.source ?? null; });
  addEventListener('keydown', (event) => {
    if (initialKeyEvents.length < 8) initialKeyEvents.push({ key: event.key, target: event.target?.className ?? null });
  }, true);
  setInterval(() => {
    const active = document.querySelector('.seam-pane.is-active');
    const bodies = [...document.querySelectorAll('.seam-pane[data-pane-id] > .pane-body')];
    const panes = bodies.map(body => {
      const { x, y, width, height } = body.getBoundingClientRect();
      const terminal = [...terminals].find(term => term.element && body.contains(term.element));
      if (!prepared && terminal && body.parentElement === active) {
        // A fresh WKWebView starts with BODY focused. Prepare the normal xterm input
        // target before timing external AppKit keyboard events.
        terminal.focus();
        prepared = true;
      }
      const buffer = terminal?.buffer.active;
      const text = (buffer && Array.from({ length: terminal.rows }, (_, i) => buffer.getLine(buffer.viewportY + i)?.translateToString(true))) || [];
      return { id: body.parentElement.dataset.paneId, x, y, width, height,
        webgl: [...body.querySelectorAll('canvas')].some(canvas => webglCanvases.has(canvas)),
        xterm: !!terminal, native: !!body.querySelector('.seam-native-terminal'),
        key: text.find(line => line === 'KEY d SECONDARY') ?? null,
        final: text.find(line => line?.includes('ANYMUX END')) ?? null };
    });
    const report = JSON.stringify({ route: location.hash, documentID, active: active?.dataset.paneId ?? null,
      viewport: { width: innerWidth, height: innerHeight }, panes, focus: document.activeElement?.className ?? null, initialKeyEvents,
      source, modal: Boolean(document.querySelector('[aria-modal="true"]')) });
    if (lastReport === report) return;
    lastReport = report;
    fetch('/__fixture/page', { method: 'POST', headers: { 'content-type': 'application/json' }, body: report }).catch(() => {});
  }, 250);
})();
