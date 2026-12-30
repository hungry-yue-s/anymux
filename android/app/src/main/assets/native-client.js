(function () {
  if (window.__tmuxAndroidInstalled || !window.TmuxAndroid) return;
  window.__tmuxAndroidInstalled = true;
  window.__anymuxAndroidBackBridge = true;
  if (window.Theme && window.__tmuxAndroidTheme) {
    var hasSavedAppearance = false;
    try {
      hasSavedAppearance = Boolean(
        localStorage.getItem('anymux_appearance_v4') || localStorage.getItem('anymux_appearance_v3')
      );
    } catch (_e) {}
    if (!hasSavedAppearance) {
      Theme.apply(window.__tmuxAndroidTheme, { persist: false, sync: false });
    }
  }
  // The deployed bootstrap page has its own older light-theme identifier.
  if (!window.Theme && window.__tmuxAndroidTheme === 'oyster' && document.body.hasAttribute('data-theme')) {
    document.body.dataset.theme = 'github-light';
  }
  function send(value) { TmuxAndroid.postMessage(JSON.stringify(value)); }
  function theme() {
    var style = getComputedStyle(document.body);
    send({ type: 'theme', id: window.Theme ? document.documentElement.dataset.theme || '' : '',
      background: (style.getPropertyValue('--workspace-bg') || style.getPropertyValue('--bg-primary')).trim(),
      foreground: (style.getPropertyValue('--workspace-text') || style.getPropertyValue('--text-primary')).trim() });
  }
  document.addEventListener('tmux-theme-change', theme);
  theme();

  // Reuse the existing terminal/preview clipboard call sites. Transparency stays web-only.
  window.webkit = window.webkit || {};
  window.webkit.messageHandlers = window.webkit.messageHandlers || {};
  window.webkit.messageHandlers.anymuxClipboard = {
    postMessage: function (value) { send(Object.assign({ type: 'clipboard' }, value)); }
  };
  // The name a panel from before the rename looks for.
  window.webkit.messageHandlers.tmuxPanelClipboard = window.webkit.messageHandlers.anymuxClipboard;

  function settings() {
    var host = document.getElementById('ms-view');
    if (!host || location.hash.indexOf('#/settings') !== 0 || host.querySelector('#android-client-settings')) return;
    var button = document.createElement('button');
    button.id = 'android-client-settings';
    button.type = 'button'; button.className = 'ms-btn';
    button.textContent = 'Android 客户端 · 连接设置';
    button.style.cssText = 'width:100%;min-height:48px;margin-bottom:16px';
    button.onclick = function () { send({ type: 'settings' }); };
    host.prepend(button);
  }
  var host = document.getElementById('ms-view');
  if (host) new MutationObserver(settings).observe(host, { childList: true });
  window.addEventListener('hashchange', settings);
  settings();

  window.__tmuxAndroidBack = function () {
    if (window.AnymuxBackStack && typeof window.AnymuxBackStack.handleBack === 'function' && window.AnymuxBackStack.handleBack()) {
      return true;
    }
    if (window.CommandPalette && CommandPalette.isOpen()) { CommandPalette.close(); return true; }
    if (typeof document.__fpActiveSvgDialogClose === 'function') { document.__fpActiveSvgDialogClose(); return true; }
    if (typeof document.__fpActiveMermaidDialogClose === 'function') { document.__fpActiveMermaidDialogClose(); return true; }
    var shareOverlay = document.querySelector('.fp-share-overlay');
    if (shareOverlay) { shareOverlay.click(); return true; }
    if (window.ContextMenu && typeof ContextMenu.isOpen === 'function' && ContextMenu.isOpen()) {
      if (typeof ContextMenu.close === 'function') ContextMenu.close();
      return true;
    }
    var modalOverlays = document.querySelectorAll('.modal-overlay');
    if (modalOverlays.length) { modalOverlays[modalOverlays.length - 1].click(); return true; }
    var dialog = document.querySelector('.ms-modal-backdrop:not([hidden])');
    if (dialog) { dialog.click(); return true; }
    var fabForm = document.querySelector('.fab-form-overlay.show');
    if (fabForm) { fabForm.click(); return true; }
    var serverPopover = document.querySelector('#ms-server-popover:not([hidden])');
    if (serverPopover) {
      if (window.AppShell && typeof AppShell.hideServerPicker === 'function') AppShell.hideServerPicker();
      else serverPopover.hidden = true;
      return true;
    }
    var menu = document.querySelector('.fp-menu');
    if (menu) { menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return true; }
    var preview = document.querySelector('.fp-overlay:not(.fp-side)');
    if (preview && window.FilePreview) {
      if (typeof FilePreview.closeModal === 'function') { FilePreview.closeModal(); return true; }
      if (typeof FilePreview.close === 'function') { FilePreview.close(); return true; }
    }
    if (window.AppShell && AppShell.isMobileWorkspaceOpen()) { AppShell.closeMobileWorkspaceSheet(); return true; }
    var notifications = document.getElementById('notification-sheet-overlay');
    if (notifications) { notifications.click(); return true; }
    var drawer = document.querySelector('.fab-drawer-mount.open .fab-drawer-close');
    if (drawer) { drawer.click(); return true; }
    var mobilePreviewDrawer = document.querySelector('.fp-dock-mobile-drawer:not(.fp-dock-mobile-drawer-closing)');
    if (mobilePreviewDrawer) {
      var closeBtn = mobilePreviewDrawer.querySelector('.fp-mobile-drawer-close');
      if (closeBtn) { closeBtn.click(); return true; }
      if (window.FilePreview && typeof FilePreview.close === 'function') { FilePreview.close(); return true; }
    }
    return false;
  };

  // Blob URLs belong to this renderer. Read them here and let Android's document
  // picker save the result instead of sending an unusable blob URL to DownloadManager.
  document.addEventListener('click', function (event) {
    var link = event.target.closest && event.target.closest('a[download]');
    if (!link || !link.href || !/^(blob:|data:|https?:)/.test(link.href)) return;
    var href = link.href;
    var name = link.download || 'download';
    if (/^https?:/.test(href)) {
      var parsedUrl = new URL(href);
      if (parsedUrl.origin !== location.origin) return;
      event.preventDefault();
      var payload = { type: 'downloadUrl', url: href, name: name };
      if (parsedUrl.pathname.indexOf('/dl/') !== 0 && window.Auth && typeof window.Auth.getToken === 'function') {
        var token = window.Auth.getToken();
        if (token) payload.auth = token;
      }
      send(payload);
      return;
    }
    event.preventDefault();
    fetch(href).then(function (response) { if (!response.ok) throw new Error('无法读取文件'); return response.blob(); })
      .then(function (blob) {
        if (blob.size > 16 * 1024 * 1024) throw new Error('文件超过 16 MB，请在浏览器中下载');
        var rawMime = blob.type || '';
        var safeMime = (!rawMime || (/^text\//i.test(rawMime) && !/\.txt$/i.test(name)))
          ? 'application/octet-stream'
          : rawMime;
        var reader = new FileReader();
        reader.onload = function () {
          var result = String(reader.result || '');
          var comma = result.indexOf(',');
          var data = comma >= 0 ? result.slice(comma + 1) : '';
          send({ type: 'download', name: name, mime: safeMime, data: data });
        };
        reader.onerror = function () { send({ type: 'notice', text: '文件读取失败，请重试' }); };
        reader.readAsDataURL(blob);
      }).catch(function (error) { send({ type: 'notice', text: error.message }); });
  }, true);
})();
