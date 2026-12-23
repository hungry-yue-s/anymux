/**
 * fab-migrate.js — One-time migration from legacy drawer-* localStorage keys
 *                  into the scene-based model (fab-scenes-v1), plus repair of
 *                  stranded legacy 'tpl' / 'cmd' buckets.
 *
 * Browser usage: loaded via <script> tag, exposes window.FabMigrate
 */

(function (global) {
  'use strict';

  var MARK = 'fab-migrated-v1';

  var MIGRATIONS = [
    { key: 'drawer-quick-keys', sceneId: 'terminal', tabKey: 'common' },
    { key: 'drawer-ctrl-keys',  sceneId: 'terminal', tabKey: 'keys' },
    { key: 'drawer-commands',   sceneId: 'claude',   tabKey: 'slash' },
    { key: 'drawer-templates',  sceneId: 'claude',   tabKey: 'templates' },
  ];

  function resolveTabKey(scene, rawKey) {
    if (global.FabScene && typeof global.FabScene.normalizeTabKey === 'function') {
      return global.FabScene.normalizeTabKey(scene, rawKey);
    }
    if (rawKey === 'tpl') return 'templates';
    if (rawKey === 'cmd') {
      if (scene && Array.isArray(scene.tabs)) {
        var hasCommands = scene.tabs.some(function (t) { return t && t.key === 'commands'; });
        if (!hasCommands && scene.tabs.some(function (t) { return t && t.key === 'slash'; })) return 'slash';
      }
      return 'commands';
    }
    return rawKey;
  }

  /**
   * Repairs any previously migrated stranded 'tpl' / 'cmd' entries in fab-scenes-v1.
   * Safe to run repeatedly; no-ops if no stranded keys exist.
   * @returns {boolean} true if any scene was repaired
   */
  function repairStrandedTabs() {
    var raw;
    try {
      raw = localStorage.getItem('fab-scenes-v1');
    } catch (_e) {
      return false;
    }
    if (!raw || (raw.indexOf('"tpl"') === -1 && raw.indexOf('"cmd"') === -1)) {
      return false;
    }

    var customs;
    try {
      customs = JSON.parse(raw);
    } catch (_e) {
      return false;
    }
    if (!Array.isArray(customs)) return false;

    var changed = false;
    for (var i = 0; i < customs.length; i++) {
      var scene = customs[i];
      if (!scene || typeof scene !== 'object') continue;

      if (Array.isArray(scene.tabs)) {
        for (var ti = 0; ti < scene.tabs.length; ti++) {
          var t = scene.tabs[ti];
          if (!t || (t.key !== 'tpl' && t.key !== 'cmd')) continue;
          t.key = resolveTabKey(scene, t.key);
          changed = true;
        }
      }

      if (scene.defaultItems && typeof scene.defaultItems === 'object') {
        var keys = ['tpl', 'cmd'];
        for (var ki = 0; ki < keys.length; ki++) {
          var oldKey = keys[ki];
          var stranded = scene.defaultItems[oldKey];
          if (!Array.isArray(stranded)) continue;
          var targetKey = resolveTabKey(scene, oldKey);
          var dest = Array.isArray(scene.defaultItems[targetKey]) ? scene.defaultItems[targetKey] : [];
          var seen = Object.create(null);
          for (var di = 0; di < dest.length; di++) {
            if (dest[di] && dest[di].id) seen[dest[di].id] = true;
          }
          for (var si = 0; si < stranded.length; si++) {
            var item = stranded[si];
            if (item && (!item.id || !seen[item.id])) {
              dest.push(item);
              if (item.id) seen[item.id] = true;
            }
          }
          scene.defaultItems[targetKey] = dest;
          delete scene.defaultItems[oldKey];
          changed = true;
        }
      }
    }

    if (changed) {
      localStorage.setItem('fab-scenes-v1', JSON.stringify(customs));
    }
    return changed;
  }

  /**
   * Runs the migration exactly once. Subsequent calls return false,
   * while still repairing any stranded 'tpl' / 'cmd' buckets from prior versions.
   * @returns {boolean} true if migration ran, false if already done
   */
  function runOnce() {
    if (localStorage.getItem(MARK)) {
      repairStrandedTabs();
      return false;
    }

    var customs = [];
    try {
      var raw = localStorage.getItem('fab-scenes-v1');
      if (raw) customs = JSON.parse(raw);
      if (!Array.isArray(customs)) customs = [];
    } catch (_e) { customs = []; }

    for (var m = 0; m < MIGRATIONS.length; m++) {
      var mig = MIGRATIONS[m];
      try {
        var data = localStorage.getItem(mig.key);
        if (!data) continue;
        var items = JSON.parse(data);
        if (!Array.isArray(items)) continue;

        var target = null;
        for (var i = 0; i < customs.length; i++) {
          if (customs[i] && customs[i].id === mig.sceneId) { target = customs[i]; break; }
        }
        if (!target && global.FabScene) {
          var builtins = global.FabScene.getBuiltinScenes();
          for (var bi = 0; bi < builtins.length; bi++) {
            if (builtins[bi].id === mig.sceneId) {
              target = JSON.parse(JSON.stringify(builtins[bi]));
              target.builtin = false;
              customs.push(target);
              break;
            }
          }
        }
        if (!target) continue;

        target.defaultItems = target.defaultItems || {};
        target.defaultItems[mig.tabKey] = target.defaultItems[mig.tabKey] || [];

        for (var j = 0; j < items.length; j++) {
          var it = items[j];
          if (!it || !it.label) continue;
          var id = 'mig-' + mig.key + '-' + j + '-' + String(it.label).replace(/[^a-zA-Z0-9]/g, '').slice(0, 10);
          target.defaultItems[mig.tabKey].push({ id: id, label: it.label, send: it.send });
          if (global.FabHeat) global.FabHeat.seedHeat(mig.sceneId, id, 10);
        }
        localStorage.removeItem(mig.key);
      } catch (_e) { /* skip individual migration failures */ }
    }

    localStorage.setItem('fab-scenes-v1', JSON.stringify(customs));
    repairStrandedTabs();
    localStorage.setItem(MARK, '1');
    return true;
  }

  var exports = { runOnce: runOnce, repairStrandedTabs: repairStrandedTabs };
  global.FabMigrate = exports;
})(typeof window !== 'undefined' ? window : globalThis);
