// Settings section: "手机与漫游" — progressive 4-step setup wizard.
// Follows project UI principles: zero slogans, zero filler subtitles, layout carries meaning.
(function (global) {
  'use strict';

  function isIosDevice() {
    try {
      var ua = (global.navigator && global.navigator.userAgent) || '';
      return /iPhone|iPad|iPod/i.test(ua);
    } catch (_e) {
      return false;
    }
  }

  var refreshSeq = 0;

  var state = {
    status: null,
    checks: null,
    loading: false,
    busyAction: '',
    expandedStep: null,
    hostWizardOpen: false,
    mobileCaGuideOpen: false,
    latencyMs: null,
    caPlatform: isIosDevice() ? 'ios' : 'android',
    accessMode: 'android',
    qrMode: 'android',
    exportResult: null,
    error: '',
    drafts: {
      duckEnabled: null,
      duckDomain: '',
      duckToken: '',
      allowCidrs: '',
      pagesUrl: '',
    },
    dirty: {
      duckEnabled: false,
      duckDomain: false,
      duckToken: false,
      allowCidrs: false,
      pagesUrl: false,
    },
    rendered: {
      duckEnabled: null,
      duckDomain: '',
      allowCidrs: '',
      pagesUrl: '',
    },
  };

  function isMobile() {
    return Boolean(global.MobileUI && typeof global.MobileUI.isMobile === 'function' && global.MobileUI.isMobile());
  }

  function currentAccessUrl(status) {
    try {
      if (global.location && typeof global.location.href === 'string' && /^https?:\/\//i.test(global.location.href)) {
        return global.location.href.split('#')[0];
      }
    } catch (_e) {}
    return (status && status.network && status.network.directUrl)
      || (status && status.relay && status.relay.pagesUrl)
      || '';
  }

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toast(msg) {
    if (global.AppShell && typeof global.AppShell.toast === 'function') {
      global.AppShell.toast(msg);
    }
  }

  function copyText(text, label) {
    if (!text) return;
    if (global.navigator && global.navigator.clipboard && typeof global.navigator.clipboard.writeText === 'function') {
      global.navigator.clipboard.writeText(text)
        .then(function () { toast((label || '内容') + '已复制'); })
        .catch(function () { toast('复制失败，请手动选择文本'); });
      return;
    }
    toast('当前环境不支持一键复制，请手动选择文本');
  }

  function formatTime(ts) {
    if (!ts) return '尚未同步';
    try {
      return new Date(ts).toLocaleString('zh-CN', { hour12: false });
    } catch (_e) {
      return String(ts);
    }
  }

  function stepDone(status) {
    if (!status) return { 1: false, 2: false, 3: false, 4: false };
    var ipAllowed = !status.network || status.network.primaryIpAllowed !== false;
    var step1 = Boolean(status.listen && status.listen.lanEnabled && status.listen.tlsEnabled && status.ca && status.ca.exists && status.ca.leafValidForIp && ipAllowed);
    var step2 = Boolean(status.duckdns && status.duckdns.enabled && status.duckdns.domain && status.duckdns.hasToken);
    var step3 = Boolean(status.pairingUri || (status.relay && status.relay.pagesUrl));
    var step4 = Boolean(state.checks && Array.isArray(state.checks.items) && state.checks.items.every(function (i) { return i.status === 'pass' || i.status === 'skip'; }));
    return { 1: step1, 2: step2, 3: step3, 4: step4 };
  }

  function defaultExpandedStep(status) {
    var done = stepDone(status);
    if (!done[1]) return 1;
    if (!done[3]) return 3;
    return 4;
  }

  function caInstallGuide(platform) {
    if (platform === 'ios') {
      return '<ol class="roam-guide-list">'
        + '<li>用 Safari 下载 <code>anymux-ca.crt</code>，前往「设置 → 已下载描述文件」安装</li>'
        + '<li>前往「设置 → 通用 → 关于本机 → 证书信任设置」开启完全信任</li>'
        + '</ol>';
    }
    if (platform === 'macos') {
      return '<ol class="roam-guide-list">'
        + '<li>双击 <code>anymux-ca.crt</code> 导入钥匙串访问（登录或系统）</li>'
        + '<li>展开证书「信任」设为「始终信任」</li>'
        + '</ol>';
    }
    return '<ol class="roam-guide-list">'
      + '<li>若使用本机编译的 Anymux APK，证书已自动内置；独立安装或浏览器访问请下载 <code>anymux-ca.crt</code></li>'
      + '<li>手机「设置 → 安全 → 加密与凭据 → 安装 CA 证书」选择该文件</li>'
      + '</ol>';
  }

  function badgeHtml(kind, text) {
    var cls = kind === 'pass' ? 'green' : kind === 'warn' ? 'yellow' : kind === 'fail' ? 'red' : 'muted';
    return '<span class="ms-badge ' + cls + '">' + esc(text) + '</span>';
  }

  function renderStatusStrip(status) {
    var listenText = status.listen.lanEnabled
      ? (status.network.primaryIp ? status.network.primaryIp + ':' + status.listen.port : '0.0.0.0:' + status.listen.port)
      : '仅本机 (' + status.listen.host + ')';
    var listenBadge = status.listen.lanEnabled && status.listen.tlsEnabled
      ? (status.network && status.network.primaryIpAllowed === false ? badgeHtml('warn', '需放行网段') : badgeHtml('pass', 'HTTPS'))
      : status.listen.lanEnabled
        ? badgeHtml('warn', 'HTTP')
        : badgeHtml('fail', '未开放');

    var certText = !status.ca.exists ? '未生成' : (status.ca.leafValidForIp ? '已覆盖当前 IP' : '需要更新');
    var certBadge = status.ca.exists && status.ca.leafValidForIp
      ? badgeHtml('pass', '就绪')
      : status.ca.exists ? badgeHtml('warn', '待续签') : badgeHtml('fail', '缺失');

    var dnsText = status.duckdns.enabled && status.duckdns.fqdn ? status.duckdns.fqdn : '未配置（可选）';
    var dnsBadge = status.duckdns.enabled && status.duckdns.domain && status.duckdns.hasToken
      ? badgeHtml('pass', status.duckdns.autoSyncRunning ? '自动同步' : '已配置')
      : badgeHtml('muted', '可选');

    var entryText = status.relay.pagesUrl ? 'App + 浏览器跳转页' : 'Android 内置离线页';
    var entryBadge = status.pairingUri ? badgeHtml('pass', '可扫码') : badgeHtml('muted', '待就绪');

    return '<div class="roam-kpi-grid">'
      + '<div class="ms-card roam-kpi"><span class="roam-kpi-label">局域网访问</span><div class="roam-actions"><span class="roam-kpi-value">' + esc(listenText) + '</span>' + listenBadge + '</div></div>'
      + '<div class="ms-card roam-kpi"><span class="roam-kpi-label">HTTPS 证书</span><div class="roam-actions"><span class="roam-kpi-value">' + esc(certText) + '</span>' + certBadge + '</div></div>'
      + '<div class="ms-card roam-kpi"><span class="roam-kpi-label">动态域名</span><div class="roam-actions"><span class="roam-kpi-value">' + esc(dnsText) + '</span>' + dnsBadge + '</div></div>'
      + '<div class="ms-card roam-kpi"><span class="roam-kpi-label">接入入口</span><div class="roam-actions"><span class="roam-kpi-value">' + esc(entryText) + '</span>' + entryBadge + '</div></div>'
      + '</div>';
  }

  function renderAllowlistBanner(status) {
    var net = status && status.network;
    if (!net || net.primaryIpAllowed !== false || !Array.isArray(net.suggestedCidrs) || !net.suggestedCidrs.length) {
      return '';
    }
    var cidr8 = '';
    var cidr16 = '';
    var others = [];
    net.suggestedCidrs.forEach(function (cidr) {
      if (!cidr8 && /\/8$/.test(cidr)) cidr8 = cidr;
      else if (!cidr16 && /\/16$/.test(cidr)) cidr16 = cidr;
      else others.push(cidr);
    });
    var ordered = [];
    if (cidr8) ordered.push({ cidr: cidr8, label: '放行 ' + cidr8 + '（整个企业网段）', primary: true });
    if (cidr16) ordered.push({ cidr: cidr16, label: '放行 ' + cidr16, primary: !cidr8 });
    others.forEach(function (cidr) {
      ordered.push({ cidr: cidr, label: '放行 ' + cidr, primary: ordered.length === 0 });
    });
    var busy = state.busyAction === 'allow-cidr';
    return '<div class="roam-banner roam-banner-alert" role="alert" data-roam-cidr-banner="1">'
      + '<div class="roam-banner-text">当前局域网地址 <code>' + esc(net.primaryIp) + '</code> 不在默认私有网段（RFC 1918 / 100.64/10）内，手机跳转页与 Android 客户端会拒绝连接。点击下方按钮一键放行并更新配对码：</div>'
      + '<div class="roam-actions">'
      + ordered.map(function (btn) {
        return '<button type="button" class="ms-btn' + (btn.primary ? ' primary' : '') + '" data-roam-action="allow-cidr" data-roam-cidr="' + esc(btn.cidr) + '"' + (busy ? ' disabled' : '') + '>'
          + esc(btn.label) + '</button>';
      }).join('')
      + '</div></div>';
  }

  function renderStepCard(num, title, done, summary, optionalLabel, bodyHtml) {
    var open = state.expandedStep === num;
    var badge = done
      ? badgeHtml('pass', '已完成')
      : (optionalLabel ? badgeHtml('muted', optionalLabel) : badgeHtml('warn', '待配置'));
    return '<section class="ms-card roam-step' + (done ? ' is-done' : '') + '" data-roam-step="' + num + '">'
      + '<button type="button" class="roam-step-head" data-roam-toggle="' + num + '" aria-expanded="' + (open ? 'true' : 'false') + '">'
      + '<span class="roam-step-lead">'
      + '<span class="roam-step-num" aria-hidden="true">' + (done ? '✓' : num) + '</span>'
      + '<span class="roam-step-title">' + esc(title) + '</span>'
      + (summary && !open ? '<span class="roam-step-summary">' + esc(summary) + '</span>' : '')
      + '</span>'
      + '<span class="roam-step-tail">' + badge + '<span class="roam-step-summary">' + (open ? '收起' : (done ? '修改' : '展开')) + '</span></span>'
      + '</button>'
      + '<div class="roam-step-body"' + (open ? '' : ' hidden') + '>' + bodyHtml + '</div>'
      + '</section>';
  }

  function renderStep1Body(status) {
    var parts = [];
    if (!status.listen.lanEnabled) {
      parts.push(
        '<div class="roam-banner">当前仅监听 <code>' + esc(status.listen.host) + '</code>。'
        + (status.runtimeMode === 'managed-desktop'
          ? '请先在 Anymux 桌面客户端「基础设置」开启“允许局域网设备连接”并重启面板。'
          : '请将服务监听改为 <code>HOST=0.0.0.0</code> 并启用 <code>TLS_AUTO=1</code> 后重启服务。')
        + '</div>',
      );
    } else if (!status.listen.tlsEnabled) {
      parts.push(
        '<div class="roam-banner">当前以明文 HTTP 运行。生成本地 CA 证书后需启用 TLS（<code>TLS_CERT</code>/<code>TLS_KEY</code>）重启面板生效。</div>',
      );
    }

    parts.push(
      '<div class="detail-list">'
      + '<div class="detail-row"><span>局域网地址</span><code>' + esc(status.network.directUrl || '未检测到局域网 IP') + '</code></div>'
      + '<div class="detail-row"><span>叶证书状态</span><span>' + esc(status.ca.leafValidForIp ? '已覆盖当前 IP' : '未覆盖或未启用') + (status.ca.leafExpiresAt ? ' · 到期 ' + esc(status.ca.leafExpiresAt.slice(0, 10)) : '') + '</span></div>'
      + (status.ca.fingerprint
        ? '<div class="detail-row"><span>CA SHA-256 指纹</span><code class="roam-fp">' + esc(status.ca.fingerprint) + '</code></div>'
        : '')
      + '</div>',
    );

    parts.push(
      '<div class="roam-actions">'
      + '<button type="button" class="ms-btn primary" data-roam-action="ensure-ca"' + (state.busyAction === 'ensure-ca' ? ' disabled' : '') + '>'
      + (state.busyAction === 'ensure-ca' ? '正在生成…' : (status.ca.exists ? '续签并热重载证书' : '生成并应用证书')) + '</button>'
      + (status.ca.exists
        ? '<button type="button" class="ms-btn" data-roam-action="download-ca">下载 ca.crt</button>'
        + '<button type="button" class="ms-btn" data-roam-action="copy-fp">复制指纹</button>'
        : '')
      + '</div>',
    );

    if (status.ca.exists) {
      parts.push(
        '<div class="appearance-segmented" role="tablist" aria-label="证书安装平台">'
        + ['android', 'ios', 'macos'].map(function (p) {
          var labels = { android: 'Android', ios: 'iOS', macos: 'macOS' };
          var active = state.caPlatform === p;
          return '<button type="button" class="appearance-seg-btn' + (active ? ' active' : '') + '" data-roam-platform="' + p + '" aria-pressed="' + (active ? 'true' : 'false') + '">' + labels[p] + '</button>';
        }).join('')
        + '</div>'
        + caInstallGuide(state.caPlatform),
      );
    }

    return parts.join('');
  }

  function renderStep2Body(status) {
    var d = status.duckdns;
    var duckEnabled = state.dirty.duckEnabled ? Boolean(state.drafts.duckEnabled) : Boolean(d.enabled);
    var duckDomain = state.dirty.duckDomain ? state.drafts.duckDomain : (d.domain || '');
    var duckToken = state.dirty.duckToken ? state.drafts.duckToken : '';
    return '<label class="roam-switch">'
      + '<input type="checkbox" id="roam-duck-enabled"' + (duckEnabled ? ' checked' : '') + '>'
      + '<span>启用 DuckDNS 动态域名（DHCP 换 IP 自动跟踪）</span>'
      + '</label>'
      + '<div class="roam-grid">'
      + '<label class="roam-field"><span>子域名</span>'
      + '<div class="roam-input-group"><input id="roam-duck-domain" type="text" autocapitalize="none" spellcheck="false" placeholder="mybox" value="' + esc(duckDomain) + '"><span class="roam-input-suffix">.duckdns.org</span></div>'
      + '</label>'
      + '<label class="roam-field"><span>DuckDNS Token</span>'
      + '<input id="roam-duck-token" type="password" autocomplete="off" value="' + esc(duckToken) + '" placeholder="' + (d.hasToken ? '已保存，留空保留原 Token' : '从 duckdns.org 复制 Token') + '">'
      + '</label>'
      + '</div>'
      + '<div class="roam-actions">'
      + '<button type="button" class="ms-btn primary" data-roam-action="save-dns"' + (state.busyAction === 'save-dns' ? ' disabled' : '') + '>'
      + (state.busyAction === 'save-dns' ? '正在同步…' : '保存并立即同步') + '</button>'
      + (d.hasToken ? '<button type="button" class="ms-btn" data-roam-action="clear-dns-token">清除 Token</button>' : '')
      + '</div>'
      + '<p class="roam-inline-note">上次同步：' + esc(d.lastSyncedIp ? d.lastSyncedIp + ' · ' + formatTime(d.lastSyncedAt) : '尚未同步')
      + (d.lastError ? ' · 最近异常：' + esc(d.lastError) : '') + '</p>';
  }

  function renderAllowCidrsEditor(status) {
    var current = (status.relay && Array.isArray(status.relay.allowCidrs)) ? status.relay.allowCidrs.join(', ') : '';
    var allowCidrsVal = state.dirty.allowCidrs ? state.drafts.allowCidrs : current;
    return '<div class="roam-cidr-section">'
      + '<label class="roam-field"><span>额外允许的内网网段（CIDR，可选）</span>'
      + '<input id="roam-allow-cidrs" type="text" autocapitalize="none" spellcheck="false" placeholder="如 198.51.100.0/24" value="' + esc(allowCidrsVal) + '">'
      + '</label>'
      + '<div class="roam-actions">'
      + '<button type="button" class="ms-btn" data-roam-action="save-allow-cidrs"' + (state.busyAction === 'save-allow-cidrs' ? ' disabled' : '') + '>'
      + (state.busyAction === 'save-allow-cidrs' ? '保存中…' : '保存允许网段') + '</button>'
      + '<span class="roam-inline-note">多个网段用英文逗号分隔，支持 /8–/32（默认已放行 RFC 1918 与 100.64/10）。</span>'
      + '</div></div>';
  }

  function renderStep3Body(status) {
    var mode = state.accessMode;
    var seg = '<div class="appearance-segmented" role="tablist" aria-label="手机接入方式" style="margin-top:14px">'
      + '<button type="button" class="appearance-seg-btn' + (mode === 'android' ? ' active' : '') + '" data-roam-access="android" aria-pressed="' + (mode === 'android' ? 'true' : 'false') + '">Android App（推荐 · 离线可用）</button>'
      + '<button type="button" class="appearance-seg-btn' + (mode === 'browser' ? ' active' : '') + '" data-roam-access="browser" aria-pressed="' + (mode === 'browser' ? 'true' : 'false') + '">浏览器静态跳转页（可选）</button>'
      + '</div>';
    var cidrEditor = renderAllowCidrsEditor(status);

    if (mode === 'android') {
      return seg
        + '<p class="roam-inline-note">Android App 已内置离线跳转页：无需 GitHub Pages，公网断开时也能自动按上次局域网地址直连。</p>'
        + '<div class="roam-actions">'
        + '<button type="button" class="ms-btn primary" data-roam-goto-step="4">前往步骤 4 扫码配对</button>'
        + '</div>'
        + cidrEditor;
    }

    var exportedNote = state.exportResult
      ? '<p class="roam-inline-note">已生成至 <code>' + esc(state.exportResult.siteDir) + '</code>（共 ' + state.exportResult.files.length + ' 个文件），可上传至任意 HTTPS 静态托管。</p>'
      : (status.relay.siteRenderedAt
        ? '<p class="roam-inline-note">配置目录已有导出产物：<code>' + esc(status.relay.siteDir) + '</code>' + (status.relay.siteStale ? '（配置已变更，建议重新生成）' : '') + '</p>'
        : '');

    var pagesUrlVal = state.dirty.pagesUrl ? state.drafts.pagesUrl : (status.relay.pagesUrl || '');
    return seg
      + '<label class="roam-field"><span>静态跳转页 HTTPS 地址（支持任意自定义域名或 GitHub Pages）</span>'
      + '<input id="roam-pages-url" type="url" inputmode="url" autocapitalize="none" spellcheck="false" placeholder="https://relay.example.com/ 或 https://you.github.io/relay/" value="' + esc(pagesUrlVal) + '">'
      + '</label>'
      + '<div class="roam-actions">'
      + '<button type="button" class="ms-btn primary" data-roam-action="save-relay"' + (state.busyAction === 'save-relay' ? ' disabled' : '') + '>'
      + (state.busyAction === 'save-relay' ? '保存中…' : '保存地址') + '</button>'
      + '<button type="button" class="ms-btn" data-roam-action="export-relay"' + (state.busyAction === 'export-relay' ? ' disabled' : '') + '>'
      + (state.busyAction === 'export-relay' ? '生成中…' : '生成跳转页到配置目录') + '</button>'
      + '</div>'
      + exportedNote
      + cidrEditor;
  }

  function renderStep4Body(status) {
    var items = (state.checks && Array.isArray(state.checks.items)) ? state.checks.items : [
      { id: 'lanHttps', label: '局域网监听与 HTTPS', status: 'skip', detail: '点击下方按钮运行自检' },
      { id: 'ipAllowlist', label: '局域网网段白名单', status: 'skip', detail: '—' },
      { id: 'certSanMatch', label: '证书 SAN 匹配当前 IP', status: 'skip', detail: '—' },
      { id: 'pingEndpoint', label: '探活接口 /api/auth/ping', status: 'skip', detail: '—' },
      { id: 'duckdnsMatch', label: 'DuckDNS 解析一致', status: 'skip', detail: '—' },
      { id: 'relayPageReachable', label: '浏览器跳转页可达', status: 'skip', detail: '—' },
    ];
    var statusLabels = { pass: '通过', warn: '警告', fail: '失败', skip: '跳过' };

    var checksHtml = '<div class="roam-check-list">'
      + items.map(function (item) {
        return '<div class="roam-check-item">'
          + '<div class="roam-check-meta"><strong>' + esc(item.label) + '</strong>'
          + '<span class="roam-check-detail">' + esc(item.detail || '') + '</span></div>'
          + badgeHtml(item.status, statusLabels[item.status] || item.status)
          + '</div>';
      }).join('')
      + '<div class="roam-actions">'
      + '<button type="button" class="ms-btn primary" data-roam-action="run-check"' + (state.busyAction === 'run-check' ? ' disabled' : '') + '>'
      + (state.busyAction === 'run-check' ? '检测中…' : '运行自检') + '</button>'
      + '</div></div>';

    var qrTarget = state.qrMode === 'android'
      ? (status.pairingUri || status.network.directUrl)
      : (status.relay.pagesUrl || status.network.directUrl);
    var qrSvg = qrTarget && global.QrSvg && typeof global.QrSvg.renderSvg === 'function'
      ? global.QrSvg.renderSvg(qrTarget, { label: state.qrMode === 'android' ? 'Android 客户端配对二维码' : '浏览器访问二维码' })
      : '<p class="roam-inline-note">暂无可用连接地址</p>';

    var setupUrl = status.relay.pagesUrl ? (status.relay.pagesUrl + '?setup=1') : '';
    var qrHtml = '<div class="roam-qr-panel">'
      + '<div class="appearance-segmented" role="tablist" aria-label="二维码类型">'
      + '<button type="button" class="appearance-seg-btn' + (state.qrMode === 'android' ? ' active' : '') + '" data-roam-qr="android" aria-pressed="' + (state.qrMode === 'android' ? 'true' : 'false') + '">Android 配对码</button>'
      + '<button type="button" class="appearance-seg-btn' + (state.qrMode === 'https' ? ' active' : '') + '" data-roam-qr="https" aria-pressed="' + (state.qrMode === 'https' ? 'true' : 'false') + '">HTTPS 链接</button>'
      + '</div>'
      + '<div class="roam-qr-frame">' + qrSvg + '</div>'
      + '<code class="roam-qr-url">' + esc(qrTarget || '未就绪') + '</code>'
      + '<div class="roam-actions">'
      + (qrTarget ? '<button type="button" class="ms-btn" data-roam-action="copy-qr">复制链接</button>' : '')
      + (setupUrl ? '<button type="button" class="ms-btn" data-roam-action="copy-setup">复制首次装证入口 (?setup=1)</button>' : '')
      + '</div></div>';

    return '<div class="roam-step4-grid">' + checksHtml + qrHtml + '</div>'
      + '<details class="appearance-disclosure" style="margin-top:8px">'
      + '<summary>登录安全状态（TOTP 双因素：' + (status.totpEnabled ? '已开启' : '未开启') + '）</summary>'
      + '<div class="appearance-disclosure-body">'
      + '<p class="roam-inline-note">' + (status.totpEnabled
        ? '已启用 TOTP 双因素验证。如需关闭，删除配置目录中的 <code>totp.json</code> 即可生效。'
        : '可在终端执行 <code>./scripts/setup-totp.sh</code> 开启双因素验证码，无需重启服务。') + '</p>'
      + '</div></details>';
  }

  function renderMobileHero(status, opts) {
    var accessUrl = currentAccessUrl(status);
    var isHttps = status.listen && status.listen.tlsEnabled;
    var connBadge = status.listen && status.listen.lanEnabled && isHttps
      ? (status.network && status.network.primaryIpAllowed === false ? badgeHtml('warn', '需放行网段') : badgeHtml('pass', 'HTTPS 已连接'))
      : (status.listen && status.listen.lanEnabled ? badgeHtml('warn', 'HTTP 已连接') : badgeHtml('muted', '仅本机监听'));
    var latencyText = (opts && opts.forSig)
      ? '__LATENCY__'
      : renderMobileLatencyText();
    var certText = !status.ca.exists ? '未生成' : (status.ca.leafValidForIp ? '已覆盖当前 IP' : '需要续签');
    var certBadge = status.ca.exists && status.ca.leafValidForIp
      ? badgeHtml('pass', '就绪')
      : (status.ca.exists ? badgeHtml('warn', '待续签') : badgeHtml('fail', '缺失'));

    var checkSummaryHtml = '';
    if (state.checks && Array.isArray(state.checks.items)) {
      var statusLabels = { pass: '通过', warn: '警告', fail: '失败', skip: '跳过' };
      checkSummaryHtml = '<div class="roam-check-list roam-mobile-checks">'
        + state.checks.items.map(function (item) {
          return '<div class="roam-check-item">'
            + '<div class="roam-check-meta"><strong>' + esc(item.label) + '</strong>'
            + '<span class="roam-check-detail">' + esc(item.detail || '') + '</span></div>'
            + badgeHtml(item.status, statusLabels[item.status] || item.status)
            + '</div>';
        }).join('')
        + '</div>';
    }

    var mobileGuidePlatform = state.caPlatform === 'ios' ? 'ios' : 'android';
    var iosHintHtml = isIosDevice()
      ? '<p class="roam-inline-note" data-roam-ios-hint="1">iOS 提示：请用 Safari 打开本页并下载证书描述文件，再前往「设置 → 已下载描述文件」安装并在「设置 → 通用 → 关于本机 → 证书信任设置」开启完全信任。</p>'
      : '<p class="roam-inline-note" data-roam-ios-hint="1">iOS 需使用 Safari 下载描述文件并在「设置 → 通用 → 关于本机 → 证书信任设置」开启完全信任。</p>';
    var guideOpenAttr = (opts && opts.forSig) ? '' : (state.mobileCaGuideOpen ? ' open' : '');
    var mobileCaGuideHtml = status.ca.exists
      ? '<details class="appearance-disclosure roam-mobile-ca-guide" data-roam-mobile-ca-guide="1"' + guideOpenAttr + '>'
        + '<summary>安装证书步骤（Android / iOS）</summary>'
        + '<div class="appearance-disclosure-body">'
        + '<div class="appearance-segmented" role="tablist" aria-label="手机证书安装平台">'
        + ['android', 'ios'].map(function (p) {
          var labels = { android: 'Android', ios: 'iOS' };
          var active = mobileGuidePlatform === p;
          return '<button type="button" class="appearance-seg-btn' + (active ? ' active' : '') + '" data-roam-platform="' + p + '" aria-pressed="' + (active ? 'true' : 'false') + '">' + labels[p] + '</button>';
        }).join('')
        + '</div>'
        + caInstallGuide(mobileGuidePlatform)
        + iosHintHtml
        + '</div></details>'
      : '';

    return '<section class="ms-card roam-mobile-card" data-roam-mobile-hero="1">'
      + '<div class="roam-mobile-card-head">'
      + '<div><span class="roam-kpi-label">当前连接</span><strong class="roam-mobile-url">' + esc(accessUrl || status.listen.host) + '</strong></div>'
      + connBadge
      + '</div>'
      + '<div class="roam-mobile-metrics">'
      + '<div class="roam-mobile-metric"><span class="roam-kpi-label">连接延迟</span><strong data-roam-latency="1">' + esc(latencyText) + '</strong></div>'
      + '<div class="roam-mobile-metric"><span class="roam-kpi-label">CA 证书</span><div class="roam-actions"><span>' + esc(certText) + '</span>' + certBadge + '</div></div>'
      + '</div>'
      + '<div class="roam-mobile-actions">'
      + (status.ca.exists
        ? '<button type="button" class="ms-btn primary" data-roam-action="download-ca">下载 anymux-ca.crt 证书</button>'
        : '')
      + '<button type="button" class="ms-btn' + (status.ca.exists ? '' : ' primary') + '" data-roam-action="run-check"' + (state.busyAction === 'run-check' ? ' disabled' : '') + '>'
      + (state.busyAction === 'run-check' ? '正在自检…' : '一键连通性自检') + '</button>'
      + '<button type="button" class="ms-btn" data-roam-action="copy-current-url"' + (accessUrl ? '' : ' disabled') + '>复制当前访问链接</button>'
      + '</div>'
      + mobileCaGuideHtml
      + checkSummaryHtml
      + '</section>';
  }

  function captureDrafts(host) {
    if (!host || !state.status) return;
    var enabledEl = host.querySelector('#roam-duck-enabled');
    var domainEl = host.querySelector('#roam-duck-domain');
    var tokenEl = host.querySelector('#roam-duck-token');
    var cidrsEl = host.querySelector('#roam-allow-cidrs');
    var pagesEl = host.querySelector('#roam-pages-url');
    if (enabledEl && state.rendered.duckEnabled !== null && Boolean(enabledEl.checked) !== Boolean(state.rendered.duckEnabled)) {
      state.drafts.duckEnabled = Boolean(enabledEl.checked);
      state.dirty.duckEnabled = true;
    }
    if (domainEl && domainEl.value !== state.rendered.duckDomain) {
      state.drafts.duckDomain = domainEl.value;
      state.dirty.duckDomain = true;
    }
    if (tokenEl && (state.dirty.duckToken || Boolean(tokenEl.value))) {
      state.drafts.duckToken = tokenEl.value;
      state.dirty.duckToken = Boolean(tokenEl.value);
    }
    if (cidrsEl && cidrsEl.value !== state.rendered.allowCidrs) {
      state.drafts.allowCidrs = cidrsEl.value;
      state.dirty.allowCidrs = true;
    }
    if (pagesEl && pagesEl.value !== state.rendered.pagesUrl) {
      state.drafts.pagesUrl = pagesEl.value;
      state.dirty.pagesUrl = true;
    }
  }

  function renderErrorBanner() {
    if (!state.error) return '';
    return '<div class="roam-banner roam-banner-alert" role="alert" data-roam-error-banner="1">'
      + '<div class="roam-banner-text">刷新失败：' + esc(state.error) + '</div>'
      + '</div>';
  }

  function renderMobileLatencyText() {
    return typeof state.latencyMs === 'number' ? (state.latencyMs + ' ms') : '待检测';
  }

  function bindMobileCaGuideToggle(host) {
    var caGuideFold = host && host.querySelector('[data-roam-mobile-ca-guide]');
    if (caGuideFold && !caGuideFold._roamBound) {
      caGuideFold._roamBound = true;
      caGuideFold.addEventListener('toggle', function () {
        state.mobileCaGuideOpen = Boolean(caGuideFold.open);
      });
    }
  }

  function cssAttrVal(val) {
    return String(val || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  function roamingScopePrefix(container, active) {
    if (!container || !active || container.matches('[data-roam-mobile-hero-slot],[data-roam-allowlist-slot],[data-roam-status-slot],[data-roam-error-slot]')) {
      return '';
    }
    var hero = active.closest && active.closest('[data-roam-mobile-hero-slot="1"]');
    if (hero && container.contains(hero)) return '[data-roam-mobile-hero-slot="1"] ';
    var allow = active.closest && active.closest('[data-roam-allowlist-slot="1"]');
    if (allow && container.contains(allow)) return '[data-roam-allowlist-slot="1"] ';
    var step = active.closest && active.closest('[data-roam-step]');
    if (step && container.contains(step)) {
      return '[data-roam-step="' + cssAttrVal(step.dataset.roamStep) + '"] ';
    }
    return '';
  }

  function activeRoamingFocusSelector(container) {
    var doc = global.document;
    var active = doc && doc.activeElement;
    if (!container || !active || !container.contains(active)) return null;
    var prefix = roamingScopePrefix(container, active);
    if (active.matches && active.matches('[data-roam-mobile-ca-guide] > summary')) {
      return prefix + '[data-roam-mobile-ca-guide] > summary';
    }
    if (active.matches && active.matches('.roaming-host-wizard-summary')) {
      return '.roaming-host-wizard-summary';
    }
    if (active.dataset && active.dataset.roamAction) {
      var sel = prefix + '[data-roam-action="' + cssAttrVal(active.dataset.roamAction) + '"]';
      if (active.dataset.roamCidr) {
        sel += '[data-roam-cidr="' + cssAttrVal(active.dataset.roamCidr) + '"]';
      }
      return sel;
    }
    if (active.dataset && active.dataset.roamPlatform) {
      return prefix + '[data-roam-platform="' + cssAttrVal(active.dataset.roamPlatform) + '"]';
    }
    if (active.dataset && active.dataset.roamToggle) {
      return '[data-roam-toggle="' + cssAttrVal(active.dataset.roamToggle) + '"]';
    }
    return null;
  }

  function restoreRoamingFocus(container, selector) {
    if (!container || !selector) return;
    var el = container.querySelector(selector);
    if (el && typeof el.focus === 'function') {
      el.focus({ preventScroll: true });
    }
  }

  function patchHtmlSlot(slot, nextHtml, nextSig, onAfterWrite) {
    if (!slot) return;
    var sig = nextSig !== undefined ? nextSig : nextHtml;
    if (slot.dataset.slotSig === sig) return;
    var restoreSelector = activeRoamingFocusSelector(slot);
    slot.dataset.slotSig = sig;
    slot.innerHTML = nextHtml;
    if (onAfterWrite) onAfterWrite();
    restoreRoamingFocus(slot, restoreSelector);
  }

  function patchRefreshInPlace(host) {
    if (!host || !state.status) return false;
    var root = host.querySelector('.roam-root');
    if (!root) return false;
    var isMob = isMobile();
    if (root.classList.contains('roam-mobile') !== isMob) return false;

    var refreshBtn = host.querySelector('[data-roam-action="refresh"]');
    if (refreshBtn) refreshBtn.disabled = Boolean(state.loading);

    patchHtmlSlot(host.querySelector('[data-roam-error-slot="1"]'), renderErrorBanner());
    patchHtmlSlot(host.querySelector('[data-roam-status-slot="1"]'), renderStatusStrip(state.status));
    patchHtmlSlot(host.querySelector('[data-roam-allowlist-slot="1"]'), renderAllowlistBanner(state.status));

    var mobileHeroSlot = host.querySelector('[data-roam-mobile-hero-slot="1"]');
    if (mobileHeroSlot) {
      patchHtmlSlot(
        mobileHeroSlot,
        renderMobileHero(state.status),
        renderMobileHero(state.status, { forSig: true }),
        function () { bindMobileCaGuideToggle(host); },
      );
    }

    var latencyEl = host.querySelector('[data-roam-latency="1"]');
    if (latencyEl) latencyEl.textContent = renderMobileLatencyText();

    return true;
  }

  function hasFocusedFormControl(host) {
    var doc = global.document;
    var active = doc && doc.activeElement;
    return Boolean(host && active && host.contains(active) && active.matches && active.matches('input, textarea, select'));
  }

  function renderInto(host) {
    if (!host || (host._roamWasConnected && !host.isConnected)) return;
    captureDrafts(host);
    var restoreFocusSel = activeRoamingFocusSelector(host);
    var scrollHost = host.closest ? host.closest('.ms-content') : null;
    var prevScrollTop = scrollHost ? scrollHost.scrollTop : 0;
    if (state.loading && !state.status) {
      host.innerHTML = '<div class="roam-root"><div class="intro roam-head"><h2>手机与漫游</h2></div><div class="ms-card" style="padding:18px">正在读取连接状态…</div></div>';
      return;
    }
    if (!state.status) {
      host.innerHTML = '<div class="roam-root"><div class="intro roam-head"><h2>手机与漫游</h2>'
        + '<button type="button" class="ms-btn" data-roam-action="refresh">重试</button></div>'
        + '<div class="ms-card" role="alert" data-roam-error-banner="1" style="padding:18px">' + esc(state.error || '未能读取漫游连接状态') + '</div></div>';
      return;
    }

    var s = state.status;
    var done = stepDone(s);
    if (state.expandedStep === null) state.expandedStep = defaultExpandedStep(s);

    var wizardHtml = '<div class="roam-steps">'
      + renderStepCard(1, '1. 本机 HTTPS 与证书', done[1], s.network.directUrl || s.listen.host, '', renderStep1Body(s))
      + renderStepCard(2, '2. 局域网动态域名（DuckDNS）', done[2], s.duckdns.fqdn || '未启用', '可选', renderStep2Body(s))
      + renderStepCard(3, '3. 手机接入方式', done[3], s.relay.pagesUrl || 'Android 内置离线页', '', renderStep3Body(s))
      + renderStepCard(4, '4. 连通性自检与扫码开用', done[4], s.pairingUri ? '已生成配对码' : '', '', renderStep4Body(s))
      + '</div>';

    if (isMobile()) {
      host.innerHTML = '<div class="roam-root roam-mobile">'
        + '<div class="intro roam-head"><h2>手机连接与证书</h2>'
        + '<button type="button" class="ms-btn" data-roam-action="refresh"' + (state.loading ? ' disabled' : '') + '>刷新</button></div>'
        + '<div data-roam-error-slot="1">' + renderErrorBanner() + '</div>'
        + '<div data-roam-allowlist-slot="1">' + renderAllowlistBanner(s) + '</div>'
        + '<div data-roam-mobile-hero-slot="1">' + renderMobileHero(s) + '</div>'
        + '<details class="roaming-host-wizard-fold"' + (state.hostWizardOpen ? ' open' : '') + '>'
        + '<summary class="roaming-host-wizard-summary">'
        + '<strong>宿主机漫游配置（高级 · 作用于宿主机）</strong>'
        + '<span class="roaming-host-wizard-hint">证书签发 · DuckDNS · 跳转页 · 配对二维码</span>'
        + '</summary>'
        + '<div class="roaming-host-wizard-body">'
        + '<div data-roam-status-slot="1">' + renderStatusStrip(s) + '</div>'
        + wizardHtml
        + '</div>'
        + '</details>'
        + '</div>';
      var fold = host.querySelector('.roaming-host-wizard-fold');
      if (fold) {
        fold.addEventListener('toggle', function () {
          state.hostWizardOpen = Boolean(fold.open);
        });
      }
      bindMobileCaGuideToggle(host);
      var initialErrorSlot = host.querySelector('[data-roam-error-slot="1"]');
      if (initialErrorSlot) initialErrorSlot.dataset.slotSig = renderErrorBanner();
      var initialStatusSlot = host.querySelector('[data-roam-status-slot="1"]');
      if (initialStatusSlot) initialStatusSlot.dataset.slotSig = renderStatusStrip(s);
      var initialAllowSlot = host.querySelector('[data-roam-allowlist-slot="1"]');
      if (initialAllowSlot) initialAllowSlot.dataset.slotSig = renderAllowlistBanner(s);
      var initialHeroSlot = host.querySelector('[data-roam-mobile-hero-slot="1"]');
      if (initialHeroSlot) {
        initialHeroSlot.dataset.slotSig = renderMobileHero(s, { forSig: true });
      }
      var mobEnabled = host.querySelector('#roam-duck-enabled');
      var mobDomain = host.querySelector('#roam-duck-domain');
      var mobCidrs = host.querySelector('#roam-allow-cidrs');
      var mobPages = host.querySelector('#roam-pages-url');
      state.rendered.duckEnabled = mobEnabled ? Boolean(mobEnabled.checked) : null;
      state.rendered.duckDomain = mobDomain ? mobDomain.value : '';
      state.rendered.allowCidrs = mobCidrs ? mobCidrs.value : '';
      state.rendered.pagesUrl = mobPages ? mobPages.value : '';
      restoreRoamingFocus(host, restoreFocusSel);
      return;
    }

    host.innerHTML = '<div class="roam-root">'
      + '<div class="intro roam-head"><h2>手机与漫游</h2>'
      + '<button type="button" class="ms-btn" data-roam-action="refresh"' + (state.loading ? ' disabled' : '') + '>刷新状态</button></div>'
      + '<div data-roam-error-slot="1">' + renderErrorBanner() + '</div>'
      + '<div data-roam-status-slot="1">' + renderStatusStrip(s) + '</div>'
      + '<div data-roam-allowlist-slot="1">' + renderAllowlistBanner(s) + '</div>'
      + wizardHtml
      + '</div>';
    var nextEnabled = host.querySelector('#roam-duck-enabled');
    var nextDomain = host.querySelector('#roam-duck-domain');
    var nextCidrs = host.querySelector('#roam-allow-cidrs');
    var nextPages = host.querySelector('#roam-pages-url');
    state.rendered.duckEnabled = nextEnabled ? Boolean(nextEnabled.checked) : null;
    state.rendered.duckDomain = nextDomain ? nextDomain.value : '';
    state.rendered.allowCidrs = nextCidrs ? nextCidrs.value : '';
    state.rendered.pagesUrl = nextPages ? nextPages.value : '';
    var desktopErrorSlot = host.querySelector('[data-roam-error-slot="1"]');
    if (desktopErrorSlot) desktopErrorSlot.dataset.slotSig = renderErrorBanner();
    var desktopStatusSlot = host.querySelector('[data-roam-status-slot="1"]');
    if (desktopStatusSlot) desktopStatusSlot.dataset.slotSig = renderStatusStrip(s);
    var desktopAllowSlot = host.querySelector('[data-roam-allowlist-slot="1"]');
    if (desktopAllowSlot) desktopAllowSlot.dataset.slotSig = renderAllowlistBanner(s);
    restoreRoamingFocus(host, restoreFocusSel);
    if (scrollHost && prevScrollTop > 0) scrollHost.scrollTop = prevScrollTop;
  }

  async function requestCaTicket() {
    if (global.Api && typeof global.Api.post === 'function') {
      return global.Api.post('/api/roaming/ca-ticket', {});
    }
    var headers = Object.assign(
      { 'Content-Type': 'application/json' },
      (global.Auth && typeof global.Auth.headers === 'function') ? global.Auth.headers() : {},
    );
    var res = await global.fetch('/api/roaming/ca-ticket', {
      method: 'POST',
      headers: headers,
      body: '{}',
    });
    if (!res || !res.ok) {
      var err = new Error('申请 CA 下载凭证失败（HTTP ' + (res ? res.status : 0) + '）');
      err.status = res ? res.status : 0;
      throw err;
    }
    var payload = typeof res.json === 'function' ? await res.json() : null;
    if (payload && typeof payload === 'object' && 'success' in payload) {
      if (payload.success === false) {
        var apiErr = new Error(payload.error || '申请 CA 下载凭证失败');
        apiErr.status = res.status;
        throw apiErr;
      }
      return payload.data;
    }
    return payload;
  }

  async function downloadCaCertFallback() {
    var headers = (global.Auth && typeof global.Auth.headers === 'function') ? global.Auth.headers() : {};
    var res = await global.fetch('/api/roaming/ca.crt', { headers: headers });
    if (!res || !res.ok) throw new Error('下载 CA 证书失败');
    var blob = await res.blob();
    var url = URL.createObjectURL(blob);
    var a = global.document.createElement('a');
    a.href = url;
    a.download = 'anymux-ca.crt';
    global.document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { try { URL.revokeObjectURL(url); } catch (_e) {} }, 1500);
  }

  async function downloadCaCert() {
    try {
      var issued = await requestCaTicket();
      var ticketUrl = issued && (issued.url || (issued.data && issued.data.url));
      if (typeof ticketUrl === 'string' && ticketUrl.indexOf('/roaming/ca/') === 0) {
        if (isMobile() || isIosDevice()) {
          if (global.location) {
            if (typeof global.location.assign === 'function') global.location.assign(ticketUrl);
            else global.location.href = ticketUrl;
          }
          return;
        }
        var a = global.document.createElement('a');
        a.href = ticketUrl;
        a.download = 'anymux-ca.crt';
        global.document.body.appendChild(a);
        a.click();
        a.remove();
        return;
      }
      throw new Error('下载 CA 证书失败：无效的下载凭证');
    } catch (err) {
      if (err && err.status === 404) {
        return downloadCaCertFallback();
      }
      throw err;
    }
  }

  async function refresh(host) {
    if (!global.Api || typeof global.Api.get !== 'function') return;
    var seq = ++refreshSeq;
    state.loading = true;
    state.error = '';
    if (!state.status || !patchRefreshInPlace(host)) {
      renderInto(host);
    }
    var startedAt = global.performance && typeof global.performance.now === 'function' ? global.performance.now() : Date.now();
    var failed = false;
    try {
      var nextStatus = await global.Api.get('/api/roaming/status');
      if (seq !== refreshSeq || (host._roamWasConnected && !host.isConnected)) return;
      state.status = nextStatus;
      var endedAt = global.performance && typeof global.performance.now === 'function' ? global.performance.now() : Date.now();
      state.latencyMs = Math.max(1, Math.round(endedAt - startedAt));
      if (state.status && state.status.relay && state.status.relay.pagesUrl && state.expandedStep === null) {
        state.accessMode = 'browser';
      }
    } catch (err) {
      if (seq !== refreshSeq || (host._roamWasConnected && !host.isConnected)) return;
      failed = true;
      state.latencyMs = null;
      state.error = (err && err.message) || '未能读取漫游连接状态';
    } finally {
      if (seq !== refreshSeq || (host._roamWasConnected && !host.isConnected)) return;
      state.loading = false;
      if (state.status && (failed || hasFocusedFormControl(host))) {
        if (!patchRefreshInPlace(host)) renderInto(host);
      } else {
        renderInto(host);
      }
    }
  }

  function bindHost(host) {
    if (!host || host._roamingBound) return;
    host._roamingBound = true;
    var syncDraftEvent = function (event) {
      var t = event && event.target;
      if (!t || !t.id) return;
      if (t.id === 'roam-duck-enabled') { state.drafts.duckEnabled = Boolean(t.checked); state.dirty.duckEnabled = true; }
      else if (t.id === 'roam-duck-domain') { state.drafts.duckDomain = t.value; state.dirty.duckDomain = true; }
      else if (t.id === 'roam-duck-token') { state.drafts.duckToken = t.value; state.dirty.duckToken = Boolean(t.value); }
      else if (t.id === 'roam-allow-cidrs') { state.drafts.allowCidrs = t.value; state.dirty.allowCidrs = true; }
      else if (t.id === 'roam-pages-url') { state.drafts.pagesUrl = t.value; state.dirty.pagesUrl = true; }
    };
    host.addEventListener('input', syncDraftEvent);
    host.addEventListener('change', syncDraftEvent);
    host.addEventListener('click', async function (event) {
      var toggle = event.target.closest('[data-roam-toggle]');
      if (toggle) {
        var n = Number(toggle.dataset.roamToggle);
        state.expandedStep = state.expandedStep === n ? 0 : n;
        renderInto(host);
        return;
      }

      var plat = event.target.closest('[data-roam-platform]');
      if (plat) {
        state.caPlatform = plat.dataset.roamPlatform;
        renderInto(host);
        return;
      }

      var acc = event.target.closest('[data-roam-access]');
      if (acc) {
        state.accessMode = acc.dataset.roamAccess;
        renderInto(host);
        return;
      }

      var qrSwitch = event.target.closest('[data-roam-qr]');
      if (qrSwitch) {
        state.qrMode = qrSwitch.dataset.roamQr;
        renderInto(host);
        return;
      }

      var gotoStep = event.target.closest('[data-roam-goto-step]');
      if (gotoStep) {
        state.expandedStep = Number(gotoStep.dataset.roamGotoStep);
        renderInto(host);
        return;
      }

      var act = event.target.closest('[data-roam-action]');
      if (!act || !global.Api) return;
      var action = act.dataset.roamAction;

      if (action === 'refresh') {
        await refresh(host);
        return;
      }
      if (action === 'copy-fp') {
        copyText(state.status && state.status.ca && state.status.ca.fingerprint, 'CA 指纹');
        return;
      }
      if (action === 'copy-qr') {
        var target = state.qrMode === 'android'
          ? (state.status.pairingUri || state.status.network.directUrl)
          : (state.status.relay.pagesUrl || state.status.network.directUrl);
        copyText(target, '连接地址');
        return;
      }
      if (action === 'copy-current-url') {
        copyText(currentAccessUrl(state.status), '当前访问链接');
        return;
      }
      if (action === 'copy-setup') {
        copyText(state.status && state.status.relay && state.status.relay.pagesUrl ? (state.status.relay.pagesUrl + '?setup=1') : '', '首次装证链接');
        return;
      }
      if (action === 'download-ca') {
        try { await downloadCaCert(); }
        catch (err) { toast((err && err.message) || '下载失败'); }
        return;
      }

      var dnsDraft = null;
      if (action === 'save-dns') {
        var enabledEl = host.querySelector('#roam-duck-enabled');
        var domainEl = host.querySelector('#roam-duck-domain');
        var tokenEl = host.querySelector('#roam-duck-token');
        dnsDraft = {
          enabled: Boolean(enabledEl && enabledEl.checked),
          domain: domainEl ? domainEl.value.trim() : '',
          token: tokenEl ? tokenEl.value.trim() : '',
        };
      }
      var clickedCidr = action === 'allow-cidr' ? (act.dataset.roamCidr || '').trim() : '';
      var allowCidrsDraft = '';
      var hasAllowCidrsInput = false;
      var pagesUrlDraft = '';
      if (action === 'save-allow-cidrs' || action === 'save-relay') {
        var cidrInputEl = host.querySelector('#roam-allow-cidrs');
        if (cidrInputEl) {
          hasAllowCidrsInput = true;
          allowCidrsDraft = cidrInputEl.value.trim();
        }
      }
      if (action === 'save-relay') {
        var urlInputEl = host.querySelector('#roam-pages-url');
        pagesUrlDraft = urlInputEl ? urlInputEl.value.trim() : '';
      }

      state.busyAction = action;
      renderInto(host);
      try {
        if (action === 'ensure-ca') {
          var caRes = await global.Api.post('/api/roaming/ca/ensure', {});
          if (caRes && caRes.status) state.status = caRes.status;
          toast(caRes && caRes.reloaded ? '证书已更新并热重载' : '本地 CA 证书已就绪');
        } else if (action === 'save-dns') {
          var payload = {
            duckdns: {
              enabled: dnsDraft.enabled,
              domain: dnsDraft.domain,
            },
          };
          if (dnsDraft.token) payload.duckdns.token = dnsDraft.token;
          state.status = await global.Api.put('/api/roaming/config', payload);
          state.dirty.duckEnabled = false;
          state.dirty.duckDomain = false;
          state.dirty.duckToken = false;
          state.drafts.duckToken = '';
          if (payload.duckdns.enabled) {
            var syncRes = await global.Api.post('/api/roaming/sync', {});
            if (syncRes && syncRes.status) state.status = syncRes.status;
            toast(syncRes && syncRes.sync && syncRes.sync.duckdnsOk ? 'DuckDNS 已保存并同步' : '已保存，但同步未成功');
          } else {
            toast('动态域名设置已保存');
          }
        } else if (action === 'clear-dns-token') {
          state.status = await global.Api.put('/api/roaming/config', {
            duckdns: { enabled: false, clearToken: true },
          });
          state.dirty.duckEnabled = false;
          state.dirty.duckToken = false;
          state.drafts.duckToken = '';
          toast('DuckDNS Token 已清除');
        } else if (action === 'allow-cidr') {
          if (clickedCidr) {
            var existingCidrs = (state.status && state.status.relay && Array.isArray(state.status.relay.allowCidrs))
              ? state.status.relay.allowCidrs.slice()
              : [];
            if (existingCidrs.indexOf(clickedCidr) === -1) existingCidrs.push(clickedCidr);
            state.status = await global.Api.put('/api/roaming/config', {
              relay: { allowCidrs: existingCidrs },
            });
            state.dirty.allowCidrs = false;
            state.checks = null;
            toast('已放行网段 ' + clickedCidr + '，配对码已更新');
          }
        } else if (action === 'save-allow-cidrs') {
          state.status = await global.Api.put('/api/roaming/config', {
            relay: { allowCidrs: allowCidrsDraft },
          });
          state.dirty.allowCidrs = false;
          state.checks = null;
          toast(allowCidrsDraft ? '允许网段已保存' : '已清空额外允许网段');
        } else if (action === 'save-relay') {
          var relayPayload = { pagesUrl: pagesUrlDraft };
          if (hasAllowCidrsInput) relayPayload.allowCidrs = allowCidrsDraft;
          state.status = await global.Api.put('/api/roaming/config', {
            relay: relayPayload,
          });
          state.dirty.pagesUrl = false;
          if (hasAllowCidrsInput) state.dirty.allowCidrs = false;
          toast('跳转页地址已实时生效');
        } else if (action === 'export-relay') {
          var expRes = await global.Api.post('/api/roaming/export-relay', {});
          state.exportResult = expRes;
          if (expRes && expRes.status) state.status = expRes.status;
          toast('静态跳转页已生成到配置目录');
        } else if (action === 'run-check') {
          var checkStart = global.performance && typeof global.performance.now === 'function' ? global.performance.now() : Date.now();
          state.checks = await global.Api.post('/api/roaming/check', {});
          var checkEnd = global.performance && typeof global.performance.now === 'function' ? global.performance.now() : Date.now();
          state.latencyMs = Math.max(1, Math.round(checkEnd - checkStart));
        }
      } catch (err) {
        toast((err && err.message) || '操作失败');
      } finally {
        state.busyAction = '';
        if (!host._roamWasConnected || host.isConnected) renderInto(host);
      }
    });
  }

  async function mount(view) {
    var host = view ? view.querySelector('#roaming-settings-root') : (global.document && global.document.querySelector('#roaming-settings-root'));
    if (!host) return;
    host._roamWasConnected = Boolean(host.isConnected);
    bindHost(host);
    await refresh(host);
  }

  global.RoamingSettings = {
    mount: mount,
    render: function () { return '<div id="roaming-settings-root"></div>'; },
  };

  if (global.PanelSlots && global.PanelSlots.settingsSections) {
    global.PanelSlots.settingsSections.register({
      id: 'roaming',
      label: '手机与漫游',
      order: 28,
      render: function () { return '<div id="roaming-settings-root"></div>'; },
      mount: mount,
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
