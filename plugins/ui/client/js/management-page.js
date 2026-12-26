// The settings page's management centre: a frame for the panels plugins put
// in it (PanelSlots.managementPanels, slots.js): the tmux runtime and Agent
// Skills (managed-resources), the panel plugins (panel-plugins). Each panel
// loads, acts and reports on its own; the page has one status line for
// what an action reports. Without any panel there is no management centre.

(function (global) {
  'use strict';
  if (!global.PanelSlots) return;

  function panels() {
    return global.PanelSlots.managementPanels.list();
  }

  function isMobile() {
    return Boolean(global.MobileUI && typeof global.MobileUI.isMobile === 'function' && global.MobileUI.isMobile());
  }

  async function mount(root) {
    if (!root) return;
    var list = panels();
    var hostBanner = isMobile()
      ? '<div class="ms-card managed-mobile-host-banner" role="note" data-managed-mobile-banner="1" style="margin-bottom:12px;padding:12px 14px;border:1px solid color-mix(in srgb, var(--accent-yellow, #e0af68) 45%, transparent);background:color-mix(in srgb, var(--accent-yellow, #e0af68) 12%, transparent);border-radius:10px;font-size:13px;line-height:1.5;">'
        + '<strong>以下配置作用于宿主机（高风险运维操作）</strong>'
        + '<div style="margin-top:4px;font-size:12px;color:var(--workspace-muted, var(--text-muted));">构建或回退 tmux、修改 Agent Skill 与状态 Hook 将直接改动宿主机环境，请确认后再执行。</div>'
        + '</div>'
      : '';
    root.innerHTML = '<div class="intro"><h2>管理中心</h2></div>'
      + hostBanner
      + list.map(function (panel) { return '<div data-management-panel="' + panel.id + '"></div>'; }).join('')
      + '<p id="managed-feedback" role="status" aria-live="polite"></p>';
    var status = root.querySelector('#managed-feedback');
    var page = {
      feedback: function (text) { status.textContent = text || ''; },
    };
    await Promise.all(list.map(function (panel) {
      return panel.mount(root.querySelector('[data-management-panel="' + panel.id + '"]'), page);
    }));
  }

  global.ManagementPage = { mount: mount };

  global.PanelSlots.settingsSections.register({
    id: 'management',
    label: '管理中心',
    order: 20,
    available: function () { return panels().length > 0; },
    render: function () { return '<div id="managed-resources"></div>'; },
    mount: function (view) { return mount(view.querySelector('#managed-resources')); },
  });
})(typeof window !== 'undefined' ? window : globalThis);
