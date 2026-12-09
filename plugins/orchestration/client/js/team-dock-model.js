/* global window */
(function (global) {
  'use strict';

  var STATUS_ORDER = {
    needs_you: 0,
    failed: 1,
    working: 2,
    done: 3,
    idle: 4,
  };

  function normalizeWorkerStatus(worker) {
    if (!worker || typeof worker !== 'object') return 'idle';
    if (worker.unread_attention) return 'needs_you';

    var rawAgent = String(worker.agentStatus?.status || worker.agentStatus?.state || '').toLowerCase();
    var rawDispatch = String(worker.state || '').toLowerCase();
    var raw = rawAgent || rawDispatch;

    if (
      raw === 'permission' ||
      raw === 'waiting_attention' ||
      raw === 'needs_you' ||
      raw === 'needs-you' ||
      raw === 'attention' ||
      raw === 'approval'
    ) {
      return 'needs_you';
    }
    if (raw === 'failed' || raw === 'error' || worker.checkpoint_status === 'failed' || worker.checkpoint_status === 'blocked') {
      return worker.checkpoint_status === 'blocked' ? 'needs_you' : 'failed';
    }
    if (
      raw === 'working' ||
      raw === 'agent_running' ||
      raw === 'starting' ||
      raw === 'running' ||
      raw === 'monitoring' ||
      raw === 'busy'
    ) {
      return 'working';
    }
    if (raw === 'done' || raw === 'agent_stopped' || raw === 'completed' || raw === 'stopped' || worker.checkpoint_status === 'done') {
      return 'done';
    }
    return 'idle';
  }

  function sortWorkers(workers, options) {
    var list = Array.isArray(workers) ? workers.slice() : [];
    var frozenOrder = options && Array.isArray(options.frozenOrder) && options.frozenOrder.length
      ? options.frozenOrder
      : null;

    if (frozenOrder) {
      var rankMap = new Map();
      frozenOrder.forEach(function (id, idx) {
        rankMap.set(id, idx);
      });
      return list.sort(function (a, b) {
        var ra = rankMap.has(a.id) ? rankMap.get(a.id) : 100000;
        var rb = rankMap.has(b.id) ? rankMap.get(b.id) : 100000;
        if (ra !== rb) return ra - rb;
        return Number(b.created_at || 0) - Number(a.created_at || 0);
      });
    }

    return list.sort(function (a, b) {
      var sa = STATUS_ORDER[normalizeWorkerStatus(a)];
      var sb = STATUS_ORDER[normalizeWorkerStatus(b)];
      var ra = sa === undefined ? 4 : sa;
      var rb = sb === undefined ? 4 : sb;
      if (ra !== rb) return ra - rb;
      return Number(b.created_at || 0) - Number(a.created_at || 0);
    });
  }

  function summarizeTeam(workers, gates) {
    var list = Array.isArray(workers) ? workers : [];
    var gateList = Array.isArray(gates) ? gates : [];
    var counts = { needs_you: 0, failed: 0, working: 0, done: 0, idle: 0 };
    var hasSplit = false;
    var pendingItems = [];
    var seenGateIds = new Set();

    list.forEach(function (worker) {
      if (!worker) return;
      var st = normalizeWorkerStatus(worker);
      counts[st] = (counts[st] || 0) + 1;
      if (worker.place_mode === 'split-right' || worker.place_mode === 'split-bottom') {
        hasSplit = true;
      }
      if (st === 'needs_you') {
        pendingItems.push({
          kind: 'permission',
          id: 'perm:' + worker.id,
          workerId: worker.id,
          worker: worker,
          title: worker.name || worker.id,
          text: worker.checkpoint_text || worker.agentStatus?.prompt || worker.agentStatus?.lastMessage || '等待命令确认',
        });
      }
    });

    gateList.forEach(function (gate) {
      if (!gate || gate.status !== 'pending' || seenGateIds.has(gate.id)) return;
      seenGateIds.add(gate.id);
      var opts = Array.isArray(gate.options) ? gate.options : null;
      if (!opts && typeof gate.options_json === 'string') {
        try {
          var parsed = JSON.parse(gate.options_json);
          opts = Array.isArray(parsed) ? parsed : [];
        } catch (_e) {
          opts = [];
        }
      }
      pendingItems.push({
        kind: 'gate',
        id: 'gate:' + gate.id,
        gateId: gate.id,
        gate: gate,
        title: gate.title || '待决策',
        text: gate.question || gate.title || '',
        options: opts || [],
      });
    });

    return {
      total: list.length,
      counts: counts,
      hasSplit: hasSplit,
      pendingItems: pendingItems,
      hasAttention: counts.needs_you > 0 || pendingItems.some(function (p) { return p.kind === 'gate'; }),
    };
  }

  function computeTopologyEdges(entries, workers, gates) {
    var entrySet = new Set();
    (Array.isArray(entries) ? entries : []).forEach(function (e) {
      if (e && e.paneId) entrySet.add(e.paneId);
    });
    var pendingByDispatch = new Set();
    var pendingByPane = new Set();
    (Array.isArray(gates) ? gates : []).forEach(function (g) {
      if (!g || g.status !== 'pending') return;
      if (g.dispatch_id) pendingByDispatch.add(g.dispatch_id);
      if (g.pane_id) pendingByPane.add(g.pane_id);
    });

    var edges = [];
    (Array.isArray(workers) ? workers : []).forEach(function (w) {
      if (!w || !w.parent_pane_id) return;
      if (entrySet.size && !entrySet.has(w.parent_pane_id)) return;
      var st = normalizeWorkerStatus(w);
      var attention = st === 'needs_you' || pendingByDispatch.has(w.id) || (w.pane_id && pendingByPane.has(w.pane_id));
      edges.push({
        fromPaneId: w.parent_pane_id,
        toPaneId: w.pane_id || ('worker:' + w.id),
        workerId: w.id,
        kind: attention ? 'attention' : 'lineage',
        active: st === 'working' || attention,
      });
    });
    return edges;
  }

  global.AnymuxTeamModel = {
    normalizeWorkerStatus: normalizeWorkerStatus,
    sortWorkers: sortWorkers,
    summarizeTeam: summarizeTeam,
    computeTopologyEdges: computeTopologyEdges,
  };
})(typeof window !== 'undefined' ? window : globalThis);
