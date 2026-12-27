import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import {
  HOST_WINDOW_OPTION,
  LOGICAL_ORDER_OPTION,
  PARKED_WINDOW_OPTION,
  buildHostPaneDiedHookCommand,
  createTmuxApi,
  parkedWindowName,
  parseLogicalOrder,
  parsePaneAddress,
  parsePaneCommands,
  parseTree,
  parseWindows,
} from '../../lib/tmux.js';
const FIELD_SEP = '=:=';
import { WorkspaceService } from '../../lib/workspace/service.js';
import { tmuxLayoutChecksum } from '../../lib/terminal/tmux-layout.js';
import { ControlPool } from '../../lib/terminal/control-pool.js';
import { WindowStreamGateway } from '../../lib/terminal/window-gateway.js';
import { resolveHookPaneAttribution } from '../../lib/agent-hooks/pane-resolver.js';
import { StatusMonitor } from '../../lib/monitor.js';
import { AgentEventService } from '../../lib/agent-events.js';
import { parseSnapshot, summarize } from '../../lib/session-protection/snapshot.js';
import { restoreSession } from '../../lib/session-protection/restore.js';

class MockSocket extends EventEmitter {
  constructor() {
    super();
    this.OPEN = 1;
    this.readyState = 1;
    this.frames = [];
    this.bufferedAmount = 0;
  }
  send(data) {
    this.frames.push(Buffer.isBuffer(data) ? data : JSON.parse(data));
  }
  close(code) {
    this.code = code;
    this.readyState = 3;
    this.emit('close');
  }
  ping() {}
}

describe('Option C2 parked-stage unit tests', () => {
  describe('lib/tmux.js parsers & helpers', () => {
    it('sanitizes parkedWindowName and parses logical orders', () => {
      expect(parkedWindowName('Windows:发布\n测试', '%7')).toBe('·Windows 发布 测试');
      expect(parkedWindowName('', '%7')).toBe('·%7');
      expect(parseLogicalOrder('0')).toBe(0);
      expect(parseLogicalOrder('12')).toBe(12);
      expect(parseLogicalOrder('')).toBeNull();
      expect(parseLogicalOrder('-1')).toBeNull();
      expect(parseLogicalOrder('abc')).toBeNull();
    });

    it('parses parseWindows with and without trailing parked= tag', () => {
      const legacy = `@0${FIELD_SEP}0${FIELD_SEP}Windows${FIELD_SEP}1${FIELD_SEP}148${FIELD_SEP}64${FIELD_SEP}0${FIELD_SEP}1700000001${FIELD_SEP}0${FIELD_SEP}abcd,148x64,0,0,0`;
      const parked = `@19${FIELD_SEP}14${FIELD_SEP}·%7${FIELD_SEP}0${FIELD_SEP}148${FIELD_SEP}64${FIELD_SEP}0${FIELD_SEP}1700000002${FIELD_SEP}0${FIELD_SEP}ef01,148x64,0,0,7${FIELD_SEP}parked=1`;
      const out = parseWindows(`${legacy}\n${parked}`);
      expect(out).toHaveLength(2);
      expect(out[0].parked).toBeUndefined();
      expect(out[1].parked).toBe(true);
    });

    it('parses extended parsePaneCommands fields including hostWindowId, logicalOrder, outputOffset', () => {
      const line = [
        'C', '14', '%7', 'agy', '/repo', '4242',
        '/dev/ttys012', '自更新', '@19', '@0', '3', 'off=987654',
      ].join(FIELD_SEP);
      const parsed = parsePaneCommands(line);
      expect(parsed).toEqual([
        {
          windowIndex: 14,
          paneId: '%7',
          command: 'agy',
          path: '/repo',
          pid: 4242,
          tty: '/dev/ttys012',
          label: '自更新',
          windowId: '@19',
          hostWindowId: '@0',
          logicalOrder: 3,
          outputOffset: '987654',
        },
      ]);
    });

    it('parses 7-field parked parsePaneAddress and resolves logical host via getPaneAddress', async () => {
      const parsed7 = parsePaneAddress(['%7', '$0', 'DataAnt', '@19', '14', '1', '@0'].join(FIELD_SEP));
      expect(parsed7).toEqual({
        paneId: '%7',
        sessionId: '$0',
        sessionName: 'DataAnt',
        windowId: '@19',
        windowIndex: 14,
        physicalWindowId: '@19',
        parked: true,
        hostWindowId: '@0',
      });

      const api = createTmuxApi({
        exec: async (_bin, args) => {
          if (args[0] === 'display-message' && args.includes('%7')) {
            return { stdout: ['%7', '$0', 'DataAnt', '@19', '14', '1', '@0'].join(FIELD_SEP), stderr: '' };
          }
          if (args[0] === 'display-message' && args.includes('@0')) {
            return { stdout: ['$0', '@0', '0', '0'].join(FIELD_SEP), stderr: '' };
          }
          return { stdout: '', stderr: '' };
        },
      });

      const resolved = await api.getPaneAddress('%7');
      expect(resolved).toMatchObject({
        sessionId: '$0',
        sessionName: 'DataAnt',
        windowId: '@0',
        windowIndex: 0,
        paneId: '%7',
        parked: true,
        physicalWindowId: '@19',
      });
    });

    it('parses parseTree with parked window flag and O-tag pane options', () => {
      const stdout = [
        `S${FIELD_SEP}$0${FIELD_SEP}DataAnt${FIELD_SEP}2${FIELD_SEP}1${FIELD_SEP}1700000000${FIELD_SEP}internal=0`,
        `W${FIELD_SEP}$0${FIELD_SEP}@0${FIELD_SEP}0${FIELD_SEP}Windows${FIELD_SEP}1${FIELD_SEP}148${FIELD_SEP}64${FIELD_SEP}0${FIELD_SEP}1700000001${FIELD_SEP}0${FIELD_SEP}abcd,148x64,0,0,0${FIELD_SEP}parked=0`,
        `W${FIELD_SEP}$0${FIELD_SEP}@19${FIELD_SEP}14${FIELD_SEP}·%7${FIELD_SEP}0${FIELD_SEP}148${FIELD_SEP}64${FIELD_SEP}0${FIELD_SEP}1700000002${FIELD_SEP}0${FIELD_SEP}ef01,148x64,0,0,7${FIELD_SEP}parked=1`,
        `P${FIELD_SEP}@0${FIELD_SEP}%0${FIELD_SEP}0${FIELD_SEP}0${FIELD_SEP}148${FIELD_SEP}64${FIELD_SEP}1${FIELD_SEP}agy${FIELD_SEP}0${FIELD_SEP}${FIELD_SEP}pid=100`,
        `P${FIELD_SEP}@19${FIELD_SEP}%7${FIELD_SEP}0${FIELD_SEP}0${FIELD_SEP}148${FIELD_SEP}64${FIELD_SEP}1${FIELD_SEP}agy${FIELD_SEP}0${FIELD_SEP}${FIELD_SEP}pid=107`,
        `O${FIELD_SEP}%0${FIELD_SEP}@0${FIELD_SEP}0`,
        `O${FIELD_SEP}%7${FIELD_SEP}@0${FIELD_SEP}1`,
      ].join('\n');
      const sessions = parseTree(stdout);
      expect(sessions).toHaveLength(1);
      const wins = sessions[0].windowList;
      expect(wins.map((w) => [w.id, Boolean(w.parked)])).toEqual([['@0', false], ['@19', true]]);
      expect(wins[0].panes[0]).toMatchObject({ id: '%0', hostWindowId: '@0', logicalOrder: 0 });
      expect(wins[1].panes[0]).toMatchObject({ id: '%7', hostWindowId: '@0', logicalOrder: 1 });
    });
  });

  describe('TmuxProvider & WorkspaceService folding + self-healing', () => {
    it('folds same-session single-pane parked windows into host window and keeps complete:true', async () => {
      const api = createTmuxApi({
        exec: async () => ({
          stdout: [
            `I${FIELD_SEP}100:1700000000`,
            `S${FIELD_SEP}$0${FIELD_SEP}DataAnt${FIELD_SEP}3${FIELD_SEP}1${FIELD_SEP}1700000000${FIELD_SEP}internal=0`,
            `W${FIELD_SEP}$0${FIELD_SEP}@0${FIELD_SEP}0${FIELD_SEP}Windows${FIELD_SEP}1${FIELD_SEP}148${FIELD_SEP}64${FIELD_SEP}0${FIELD_SEP}1700000001${FIELD_SEP}0${FIELD_SEP}abcd,148x64,0,0,0${FIELD_SEP}parked=0`,
            `W${FIELD_SEP}$0${FIELD_SEP}@19${FIELD_SEP}14${FIELD_SEP}·%7${FIELD_SEP}0${FIELD_SEP}148${FIELD_SEP}64${FIELD_SEP}0${FIELD_SEP}1700000002${FIELD_SEP}0${FIELD_SEP}ef01,148x64,0,0,7${FIELD_SEP}parked=1`,
            // Self-healing case: parked window with 2 panes (manually split in native tmux) must NOT fold!
            `W${FIELD_SEP}$0${FIELD_SEP}@20${FIELD_SEP}15${FIELD_SEP}·split${FIELD_SEP}0${FIELD_SEP}148${FIELD_SEP}64${FIELD_SEP}0${FIELD_SEP}1700000003${FIELD_SEP}0${FIELD_SEP}ef02,148x64,0,0,8${FIELD_SEP}parked=1`,
            `P${FIELD_SEP}@0${FIELD_SEP}%0${FIELD_SEP}0${FIELD_SEP}0${FIELD_SEP}148${FIELD_SEP}64${FIELD_SEP}1${FIELD_SEP}agy${FIELD_SEP}0${FIELD_SEP}${FIELD_SEP}pid=100`,
            `P${FIELD_SEP}@19${FIELD_SEP}%7${FIELD_SEP}0${FIELD_SEP}0${FIELD_SEP}148${FIELD_SEP}64${FIELD_SEP}1${FIELD_SEP}agy${FIELD_SEP}0${FIELD_SEP}${FIELD_SEP}pid=107`,
            `P${FIELD_SEP}@20${FIELD_SEP}%8${FIELD_SEP}0${FIELD_SEP}0${FIELD_SEP}74${FIELD_SEP}64${FIELD_SEP}1${FIELD_SEP}zsh${FIELD_SEP}0${FIELD_SEP}${FIELD_SEP}pid=108`,
            `P${FIELD_SEP}@20${FIELD_SEP}%9${FIELD_SEP}75${FIELD_SEP}0${FIELD_SEP}73${FIELD_SEP}64${FIELD_SEP}0${FIELD_SEP}zsh${FIELD_SEP}1${FIELD_SEP}${FIELD_SEP}pid=109`,
            `O${FIELD_SEP}%0${FIELD_SEP}@0${FIELD_SEP}2`,
            `O${FIELD_SEP}%7${FIELD_SEP}@0${FIELD_SEP}0`,
            `O${FIELD_SEP}%8${FIELD_SEP}@0${FIELD_SEP}1`,
          ].join('\n'),
          stderr: '',
        }),
      });

      const service = new WorkspaceService({ tmux: api });
      const workspace = await service.getWorkspace();
      expect(workspace.complete).toBe(true);
      expect(workspace.sessions).toHaveLength(1);
      const sess = workspace.sessions[0];
      expect(sess.windows).toHaveLength(2); // @0 (logical) + @20 (self-healed multi-pane)
      const host = sess.windows.find((w) => w.id === '@0');
      expect(host.stagePaneIds).toEqual(['%0']);
      expect(host.panes.map((p) => [p.id, Boolean(p.parked), p.physicalWindowId || null])).toEqual([
        ['%7', true, '@19'],
        ['%0', false, '@0'],
      ]);
      expect(sess.windows.find((w) => w.id === '@20')?.panes).toHaveLength(2);
    });

    it('never splits a parked backing window in-place across default mode:split, parked windowId, rich split, and keeps desktop stage untouched for parked/keepStage standalone', async () => {
      const makeMockTmux = () => {
        const tree = [{
          id: '$0',
          name: '工作环境管理',
          windowList: [
            {
              id: '@3',
              index: 0,
              name: 'Anymux',
              active: true,
              width: 160,
              height: 60,
              parked: false,
              panes: [{ id: '%19', index: 0, active: true, width: 160, height: 60, command: 'agy', label: 'Agent交互优化', cwd: '/repo/stage', hostWindowId: '@3', logicalOrder: 8 }],
            },
            {
              id: '@34',
              index: 7,
              name: '·移动端优化',
              active: false,
              width: 57,
              height: 37,
              parked: true,
              panes: [{ id: '%18', index: 0, active: true, width: 57, height: 36, command: 'agy', label: '移动端优化', cwd: '/repo/mobile', hostWindowId: '@3', logicalOrder: 7 }],
            },
          ],
        }];
        let nextWin = 50;
        let nextPane = 70;
        const tmux = {
          readTree: vi.fn(async () => tree),
          run: vi.fn(async () => ''),
          listPanesByWindowId: vi.fn(async (wid) => {
            const w = tree[0].windowList.find((x) => x.id === wid);
            return w ? w.panes : [];
          }),
          createParkedPane: vi.fn(async (opts) => ({ windowId: `@${nextWin++}`, paneId: `%${nextPane++}`, ...opts })),
          swapStagePane: vi.fn(async () => {}),
          armHostWindowProtection: vi.fn(async () => true),
          splitPaneReturningId: vi.fn(async () => `%${nextPane++}`),
          splitRichPane: vi.fn(async () => `%${nextPane++}`),
          setPaneLabel: vi.fn(async () => {}),
        };
        return tmux;
      };

      // (a) Default mode:'split' targeting parked pane %18 under @3 -> creates parked sibling under @3, NEVER calls splitPaneReturningId or swapStagePane
      const t1 = makeMockTmux();
      const s1 = new WorkspaceService({ tmux: t1 });
      const r1 = await s1.splitPane('@3', { paneId: '%18', direction: 'horizontal', label: '移动端快捷键' });
      expect(r1).toEqual({ id: '%70', parked: true, physicalWindowId: '@50' });
      expect(t1.splitPaneReturningId).not.toHaveBeenCalled();
      expect(t1.swapStagePane).not.toHaveBeenCalled();
      expect(t1.createParkedPane).toHaveBeenCalledWith(expect.objectContaining({
        sessionId: '$0',
        hostWindowId: '@3',
        cwd: '/repo/mobile',
        cols: 57,
        rows: 37,
        label: '移动端快捷键',
        order: 9,
        kind: 'terminal',
      }));
      expect(t1.armHostWindowProtection).toHaveBeenCalledWith('@3', expect.objectContaining({
        stagePaneId: '%19',
        parkedCount: 2,
      }));

      // (b) Addressing parked backing window @34 directly (both default split and standalone) resolves to host @3
      const t2 = makeMockTmux();
      const s2 = new WorkspaceService({ tmux: t2 });
      const r2a = await s2.splitPane('@34', { direction: 'horizontal', label: 'from-parked-win' });
      expect(r2a).toEqual({ id: '%70', parked: true, physicalWindowId: '@50' });
      expect(t2.splitPaneReturningId).not.toHaveBeenCalled();
      expect(t2.swapStagePane).not.toHaveBeenCalled();
      expect(t2.createParkedPane).toHaveBeenLastCalledWith(expect.objectContaining({
        hostWindowId: '@3',
        cwd: '/repo/mobile',
        order: 9,
      }));
      const r2b = await s2.splitPane('@34', { mode: 'standalone', label: 'standalone-parked-win' });
      expect(r2b).toEqual({ id: '%71', parked: true, physicalWindowId: '@51' });
      expect(t2.swapStagePane).not.toHaveBeenCalled();

      // (c) mode:'standalone' targeting parked pane %18 OR with keepStage:true does NOT yank desktop's @3 stage;
      //     desktop mode:'standalone' on on-stage pane %19 STILL swaps onto stage
      const t3 = makeMockTmux();
      const s3 = new WorkspaceService({ tmux: t3 });
      const r3a = await s3.splitPane('@3', { paneId: '%18', mode: 'standalone', label: 'mobile-add' });
      expect(r3a.parked).toBe(true);
      expect(t3.swapStagePane).not.toHaveBeenCalled();

      const r3b = await s3.splitPane('@3', { paneId: '%19', mode: 'standalone', keepStage: true, label: 'mobile-on-stage-ref' });
      expect(r3b.parked).toBe(true);
      expect(t3.swapStagePane).not.toHaveBeenCalled();

      const r3c = await s3.splitPane('@3', { paneId: '%19', mode: 'standalone', label: 'desktop-add' });
      expect(r3c.parked).toBe(false);
      expect(r3c.physicalWindowId).toBe('@3');
      expect(t3.swapStagePane).toHaveBeenCalledTimes(1);

      // (d) Rich split targeting parked pane %18 never calls splitRichPane on @34
      const t4 = makeMockTmux();
      const s4 = new WorkspaceService({ tmux: t4 });
      const r4 = await s4.splitPane('@3', { paneId: '%18', direction: 'horizontal', kind: 'doc', payload: '{"path":"/tmp/a.md"}', label: 'docs' });
      expect(r4).toEqual({ id: '%70', parked: true, physicalWindowId: '@50', kind: 'doc', payload: '{"path":"/tmp/a.md"}' });
      expect(t4.splitRichPane).not.toHaveBeenCalled();
      expect(t4.createParkedPane).toHaveBeenCalledWith(expect.objectContaining({
        hostWindowId: '@3',
        kind: 'doc',
        payload: '{"path":"/tmp/a.md"}',
      }));

      // (e) On-stage split on %19 in @3 still splits on-stage AND tags @anymux_host_window + @anymux_logical_order + refreshes host protection
      const t5 = makeMockTmux();
      const s5 = new WorkspaceService({ tmux: t5 });
      const r5 = await s5.splitPane('@3', { paneId: '%19', direction: 'horizontal', label: 'stage-right' });
      expect(r5).toEqual({ id: '%70' });
      expect(t5.splitPaneReturningId).toHaveBeenCalledWith('%19', 'horizontal');
      expect(t5.setPaneLabel).toHaveBeenCalledWith('%70', 'stage-right');
      expect(t5.run).toHaveBeenCalledWith(expect.arrayContaining([
        'set-option', '-p', '-q', '-t', '%70', '@anymux_host_window', '@3',
        '@anymux_logical_order', '9',
      ]));
      expect(t5.armHostWindowProtection).toHaveBeenCalledWith('@3', expect.objectContaining({
        parkedCount: 1,
      }));
    });
  });

  describe('ControlPool & WindowStreamGateway C2 protocol', () => {
    it('parses session-scoped parked panes and scopes foreign clients by windowId', () => {
      const pool = new ControlPool();
      const target = { instanceId: '100:1700000000', sessionId: '$0', windowId: '@0' };
      const raw = [
        ['P', '100:1700000000', '$0', '@0', '0', '148', '64', '0', 'abcd,148x64,0,0,0', '%0', '0', '0', '0', '148', '64', '1', 'agy', ''].join(FIELD_SEP),
        ['P', '100:1700000000', '$0', '@19', '0', '148', '64', '0', 'ef01,148x64,0,0,7', '%7', '0', '0', '0', '148', '64', '1', 'agy', ''].join(FIELD_SEP),
        ['O', '%0', '0', '@0', '0', '1700000010', '400', '0'].join(FIELD_SEP),
        ['O', '%7', '1', '@0', '1', '1700000020', '950', '0'].join(FIELD_SEP),
      ].join('\n');
      const { resolved: parsed, sawOutputOffset } = pool._parseWindowQueryOutput(target, raw);
      expect(sawOutputOffset).toBe(true);
      expect(parsed.windowId).toBe('@0');
      expect(parsed.windowCols).toBe(148);
      expect(parsed.windowRows).toBe(64);
      expect(parsed.stagePaneIds).toEqual(['%0']);
      expect([...parsed.backingWindowIds]).toEqual(['@19']);
      expect(parsed.panes).toHaveLength(2);
      expect(parsed.panes[0]).toMatchObject({ id: '%0', parked: false, physicalWindowId: '@0', outputOffset: '400' });
      expect(parsed.panes[1]).toMatchObject({ id: '%7', parked: true, physicalWindowId: '@19', outputOffset: '950' });

      // Foreign client scoping per windowId
      const clientsText = ['$0|@0|9001', '$0|@5|9002'].join('\n');
      expect([...pool._parseForeignClientPids('$0', clientsText, '@0')]).toEqual(['9001']);
      expect([...pool._parseForeignClientPids('$0', clientsText, '@5')]).toEqual(['9002']);
      expect([...pool._parseForeignClientPids('$0', clientsText, '@9')]).toEqual([]);
      // Legacy 2-field format stays compatible
      expect([...pool._parseForeignClientPids('$0', '$0|9003', '@0')]).toEqual(['9003']);
    });

    it('validates and dispatches C2 WS messages in WindowStreamGateway', async () => {
      const ws = new MockSocket();
      const lease = {
        close: vi.fn(),
        stageSwitch: vi.fn(async () => {}),
        stageJoin: vi.fn(async () => {}),
        stagePark: vi.fn(async () => {}),
        evacuateOffstage: vi.fn(async () => {}),
        resizeBackingPane: vi.fn(async () => {}),
      };
      const pool = {
        subscribeWindow: async (_target, send) => {
          send({ type: 'ready', protocol: 1, parkedStage: true });
          return lease;
        },
      };
      const gw = new WindowStreamGateway({ pool });
      await gw.handle(ws, '/ws/window-stream/%400', new URLSearchParams('instanceId=1:2&sessionId=$0&windowId=@0&protocol=1'));
      expect(ws.frames[0]).toMatchObject({ type: 'ready', parkedStage: true });

      ws.emit('message', JSON.stringify({ type: 'stage-switch', paneId: '%7', targetPaneId: '%0' }));
      ws.emit('message', JSON.stringify({ type: 'stage-join', paneId: '%7', anchorPaneId: '%0', direction: 'horizontal', before: true }));
      ws.emit('message', JSON.stringify({ type: 'stage-park', paneId: '%7' }));
      ws.emit('message', JSON.stringify({ type: 'evacuate-offstage', keepPaneIds: ['%0'] }));
      ws.emit('message', JSON.stringify({ type: 'resize-backing-pane', paneId: '%7', cols: 50, rows: 30 }));
      ws.emit('message', JSON.stringify({ type: 'stage-switch', paneId: 'bad-id' }));
      await new Promise((r) => setTimeout(r, 20));

      expect(lease.stageSwitch).toHaveBeenCalledWith({ paneId: '%7', targetPaneId: '%0' });
      expect(lease.stageJoin).toHaveBeenCalledWith({ paneId: '%7', anchorPaneId: '%0', direction: 'horizontal', before: true });
      expect(lease.stagePark).toHaveBeenCalledWith({ paneId: '%7', paneIds: null });
      expect(lease.evacuateOffstage).toHaveBeenCalledWith({ keepPaneIds: ['%0'] });
      expect(lease.resizeBackingPane).toHaveBeenCalledWith({ paneId: '%7', cols: 50, rows: 30 });
      expect(ws.frames.some((f) => f.type === 'error' && /Invalid pane identity/i.test(f.message))).toBe(true);
    });

    it('serializes concurrent stageSwitch + stageJoin via _enqueueStageOp so %69 joins %54 on @0 (never parked @25) and isolates errors', async () => {
      const withChecksum = (body) => `${tmuxLayoutChecksum(body)},${body}`;
      // Stateful mock tmux: @0 holds %10, @25 holds parked %54, @26 holds parked %69
      const state = {
        panes: [
          { id: '%10', winId: '@0', parked: false, width: 148, height: 40, command: 'agy', active: true, order: 0 },
          { id: '%54', winId: '@25', parked: true, width: 148, height: 40, command: 'agy', active: true, order: 1 },
          { id: '%69', winId: '@26', parked: true, width: 148, height: 40, command: 'claude', active: true, order: 2 },
        ],
      };
      const buildQueryOutput = () => {
        const onStage = state.panes.filter((p) => !p.parked && p.winId === '@0');
        const stageBody = onStage.length === 1
          ? `148x40,0,0,${onStage[0].id.slice(1)}`
          : `148x40,0,0[${onStage.map((p, idx) => `148x${idx === 0 ? 20 : 19},0,${idx === 0 ? 0 : 21},${p.id.slice(1)}`).join(',')}]`;
        const stageLayout = withChecksum(stageBody);
        const lines = [];
        for (const p of state.panes) {
          const layout = p.winId === '@0'
            ? stageLayout
            : withChecksum(`${p.width}x${p.height},0,0,${p.id.slice(1)}`);
          lines.push([
            'P', '100:1700000000', '$0', p.winId, '0', '148', '40', '0', layout,
            p.id, '0', '0', '0', String(p.width), String(p.height), p.active ? '1' : '0', p.command, '',
          ].join(FIELD_SEP));
        }
        for (const p of state.panes) {
          lines.push(['O', p.id, p.parked ? '1' : '0', '@0', String(p.order), '1700000000', '100', '0'].join(FIELD_SEP));
        }
        return lines.join('\n') + '\n';
      };

      let releaseSwapGate;
      const swapStarted = new Promise((r) => { releaseSwapGate = r; });
      let unblockSwap;
      const swapGate = new Promise((r) => { unblockSwap = r; });
      const joinTargetsObserved = [];
      let failNextCmd = false;

      class MockControl extends EventEmitter {
        constructor() {
          super();
          this.commands = [];
          this.child = { pid: 999 };
        }
        async command(text, { onResult, blocks = 1, collect = false } = {}) {
          this.commands.push(text);
          if (failNextCmd && /(^| ; )(swap-pane|join-pane)\b/.test(text)) {
            failNextCmd = false;
            throw new Error('simulated transient error');
          }
          if (text.includes('#{client_pid}')) {
            const bytes = Buffer.from('100:1700000000|$0|441');
            onResult?.(bytes);
            return bytes;
          }
          if (/(^| ; )swap-pane -d -s %54 -t %10\b/.test(text)) {
            releaseSwapGate();
            await swapGate;
            const p54 = state.panes.find((p) => p.id === '%54');
            const p10 = state.panes.find((p) => p.id === '%10');
            const old54Win = p54.winId;
            p54.winId = '@0';
            p54.parked = false;
            p10.winId = old54Win;
            p10.parked = true;
          }
          const joinMatch = /join-pane -d (-v|-h)( -b)? -s (%\d+) -t (%\d+)/.exec(text);
          if (joinMatch) {
            const src = state.panes.find((p) => p.id === joinMatch[3]);
            const anchor = state.panes.find((p) => p.id === joinMatch[4]);
            joinTargetsObserved.push({ srcId: src.id, anchorId: anchor.id, anchorWinId: anchor.winId, dir: joinMatch[1] });
            src.winId = anchor.winId;
            src.parked = anchor.parked;
          }
          if (text.includes('capture-pane -Q -p -t ')) {
            const m = /capture-pane -Q -p -t (%\d+)/.exec(text);
            const snap = Buffer.from(JSON.stringify({
              version: 1,
              instanceId: '100:1700000000',
              windowId: '@0',
              paneId: m[1],
              cols: 148,
              rows: 40,
              historyLines: 1,
              historyTotal: 1,
              dataBase64: Buffer.from(`SNAP-${m[1]}`).toString('base64'),
            }));
            const value = collect ? [Buffer.alloc(0), snap].slice(0, blocks) : snap;
            onResult?.(value);
            return value;
          }
          return Buffer.alloc(0);
        }
        dispose() {}
      }

      const controls = [];
      const pool = new ControlPool({
        tmux: {
          run: async (argv) => {
            if (argv[0] === 'list-panes') return buildQueryOutput();
            if (argv[0] === 'list-clients') return '';
            if (argv[0] === 'display-message') return '1';
            return '';
          },
        },
        workspace: { invalidate: () => {} },
        outputBatchMs: 0,
        zoomSettleMaxMs: 25,
        zoomSettleTuiWaitMs: 10,
        zoomSettleShellWaitMs: 5,
        createControl: () => {
          const ctrl = new MockControl();
          controls.push(ctrl);
          return ctrl;
        },
      });

      const target = { instanceId: '100:1700000000', sessionId: '$0', windowId: '@0' };
      const lease = await pool.subscribeWindow(target, () => {});

      // Rejects explicit parked/missing anchorPaneId before swap
      expect(await lease.stageJoin({ paneId: '%69', anchorPaneId: '%54', direction: 'vertical' })).toBe(false);
      expect(await lease.stageJoin({ paneId: '%69', anchorPaneId: '%999', direction: 'vertical' })).toBe(false);
      expect(joinTargetsObserved).toEqual([]);

      // Fire stageSwitch(%54) and stageJoin(%69, anchor=%54) CONCURRENTLY in the same tick!
      const pSwitch = lease.stageSwitch({ paneId: '%54' });
      const pJoin = lease.stageJoin({ paneId: '%69', anchorPaneId: '%54', direction: 'vertical' });
      await swapStarted;
      // While swap is still running, stageJoin MUST NOT have issued join-pane yet!
      expect(joinTargetsObserved).toEqual([]);
      unblockSwap();
      const [switchOk, joinOk] = await Promise.all([pSwitch, pJoin]);
      expect(switchOk).toBe(true);
      expect(joinOk).toBe(true);
      // %69 joined onto %54 while %54 was on @0 (NEVER parked backing window @25!)
      expect(joinTargetsObserved).toEqual([
        { srcId: '%69', anchorId: '%54', anchorWinId: '@0', dir: '-v' },
      ]);

      // Rejects stageJoin if incoming pane is already on @0
      expect(await lease.stageJoin({ paneId: '%69', anchorPaneId: '%54', direction: 'vertical' })).toBe(false);

      // Queue error isolation: a rejected op does NOT poison subsequent queued ops
      failNextCmd = true;
      await expect(lease.stageSwitch({ paneId: '%10' })).rejects.toThrow('simulated transient error');
      // Subsequent queued stageJoin on parked %10 still runs cleanly!
      expect(await lease.stageJoin({ paneId: '%10', anchorPaneId: '%54', direction: 'horizontal' })).toBe(true);

      lease.close();
      pool.dispose();
    });

    it('awaits _waitForZoomRedrawSettle on [paneId, anchor.id] in stageJoin before _reconcileWindow forceSnapshotPaneIds, and settles cleanly on mid-wait close', async () => {
      const withChecksum = (body) => `${tmuxLayoutChecksum(body)},${body}`;
      const state = {
        panes: [
          { id: '%54', winId: '@0', parked: false, width: 148, height: 40, command: 'agy', active: true, order: 0 },
          { id: '%69', winId: '@26', parked: true, width: 148, height: 40, command: 'claude', active: true, order: 1 },
        ],
      };
      const buildQueryOutput = () => {
        const onStage = state.panes.filter((p) => !p.parked && p.winId === '@0');
        const stageBody = onStage.length === 1
          ? `148x40,0,0,${onStage[0].id.slice(1)}`
          : `148x40,0,0[148x20,0,0,54,148x19,0,21,69]`;
        const stageLayout = withChecksum(stageBody);
        const lines = [];
        for (const p of state.panes) {
          const layout = p.winId === '@0'
            ? stageLayout
            : withChecksum(`${p.width}x${p.height},0,0,${p.id.slice(1)}`);
          lines.push([
            'P', '100:1700000000', '$0', p.winId, '0', '148', '40', '0', layout,
            p.id, '0', '0', '0', String(p.width), String(p.height), p.active ? '1' : '0', p.command, '',
          ].join(FIELD_SEP));
        }
        for (const p of state.panes) {
          lines.push(['O', p.id, p.parked ? '1' : '0', '@0', String(p.order), '1700000000', '100', '0'].join(FIELD_SEP));
        }
        return lines.join('\n') + '\n';
      };

      class MockControl extends EventEmitter {
        constructor() {
          super();
          this.child = { pid: 999 };
        }
        async command(text, { onResult, blocks = 1, collect = false } = {}) {
          if (text.includes('#{client_pid}')) {
            const bytes = Buffer.from('100:1700000000|$0|441');
            onResult?.(bytes);
            return bytes;
          }
          if (text.includes('join-pane ')) {
            const p69 = state.panes.find((p) => p.id === '%69');
            p69.winId = '@0';
            p69.parked = false;
          }
          if (text.includes('capture-pane -Q -p -t ')) {
            const m = /capture-pane -Q -p -t (%\d+)/.exec(text);
            const snap = Buffer.from(JSON.stringify({
              version: 1,
              instanceId: '100:1700000000',
              windowId: '@0',
              paneId: m[1],
              cols: 148,
              rows: 20,
              historyLines: 1,
              historyTotal: 1,
              dataBase64: Buffer.from(`SNAP-${m[1]}`).toString('base64'),
            }));
            const value = collect ? [Buffer.alloc(0), snap].slice(0, blocks) : snap;
            onResult?.(value);
            return value;
          }
          return Buffer.alloc(0);
        }
        dispose() {}
      }

      const pool = new ControlPool({
        tmux: {
          run: async (argv) => {
            if (argv[0] === 'list-panes') return buildQueryOutput();
            if (argv[0] === 'list-clients') return '';
            if (argv[0] === 'display-message') return '1';
            return '';
          },
        },
        workspace: { invalidate: () => {} },
        outputBatchMs: 0,
        zoomSettleMaxMs: 30,
        zoomSettleTuiWaitMs: 10,
        zoomSettleShellWaitMs: 5,
        createControl: () => new MockControl(),
      });

      const events = [];
      const origSettle = pool._waitForZoomRedrawSettle.bind(pool);
      const settleSpy = vi.spyOn(pool, '_waitForZoomRedrawSettle').mockImplementation(async (entry, ws, paneId, opts) => {
        events.push(`settle:${paneId}`);
        return origSettle(entry, ws, paneId, opts);
      });
      const origReconcile = pool._reconcileWindow.bind(pool);
      const reconcileSpy = vi.spyOn(pool, '_reconcileWindow').mockImplementation(async (entry, ws, opts) => {
        events.push(`reconcile:${(opts?.forceSnapshotPaneIds || []).join(',')}`);
        return origReconcile(entry, ws, opts);
      });

      const target = { instanceId: '100:1700000000', sessionId: '$0', windowId: '@0' };
      const lease = await pool.subscribeWindow(target, () => {});
      events.length = 0;

      const ok = await lease.stageJoin({ paneId: '%69', anchorPaneId: '%54', direction: 'vertical' });
      expect(ok).toBe(true);
      expect(settleSpy).toHaveBeenCalledTimes(2);
      expect(reconcileSpy).toHaveBeenCalled();
      expect(events).toEqual([
        'settle:%69',
        'settle:%54',
        'reconcile:%69,%54',
      ]);

      // Verify stageSwitch skips redraw settle when dimensions already match, and awaits settle when resize-window runs
      state.panes = [
        { id: '%54', winId: '@0', parked: false, width: 148, height: 40, command: 'agy', active: true, order: 0 },
        { id: '%69', winId: '@26', parked: true, width: 148, height: 40, command: 'claude', active: true, order: 1 },
        { id: '%70', winId: '@27', parked: true, width: 57, height: 36, command: 'codex', active: true, order: 2 },
      ];
      const [entry] = pool.entries.values();
      await pool._reconcileWindow(
        entry,
        entry.windowSources.get('@0'),
      );
      settleSpy.mockClear();
      events.length = 0;
      await lease.stageSwitch({ paneId: '%69' });
      expect(settleSpy).not.toHaveBeenCalled();

      settleSpy.mockClear();
      events.length = 0;
      await lease.stageSwitch({ paneId: '%70' });
      expect(settleSpy).toHaveBeenCalledTimes(1);
      expect(settleSpy.mock.calls[0][2]).toBe('%70');
      expect(events[0]).toBe('settle:%70');

      lease.close();
      pool.dispose();

      // Verify mid-wait cancellation resolves immediately when subscriber closes during settle
      state.panes = [
        { id: '%54', winId: '@0', parked: false, width: 148, height: 40, command: 'agy', active: true, order: 0 },
        { id: '%69', winId: '@26', parked: true, width: 148, height: 40, command: 'claude', active: true, order: 1 },
      ];
      const pool2 = new ControlPool({
        tmux: {
          run: async (argv) => {
            if (argv[0] === 'list-panes') return buildQueryOutput();
            if (argv[0] === 'list-clients') return '';
            if (argv[0] === 'display-message') return '1';
            return '';
          },
        },
        workspace: { invalidate: () => {} },
        outputBatchMs: 0,
        zoomSettleMaxMs: 5000,
        zoomSettleTuiWaitMs: 5000,
        createControl: () => new MockControl(),
      });
      const lease2 = await pool2.subscribeWindow(target, () => {});
      const start = Date.now();
      const joinPromise = lease2.stageJoin({ paneId: '%69', anchorPaneId: '%54', direction: 'vertical' });
      await new Promise((r) => setTimeout(r, 15));
      lease2.close();
      const resultAfterClose = await joinPromise;
      expect(resultAfterClose).toBe(false);
      expect(Date.now() - start).toBeLessThan(500);
      pool2.dispose();
    });
  });

  describe('StatusMonitor & pane-resolver C2 + perf integration', () => {
    it('normalizes physical parked windowId to logical host window in resolveHookPaneAttribution', () => {
      const livePanes = [{
        paneId: '%7',
        sessionName: 'DataAnt',
        windowId: '@0',
        windowIndex: 0,
        windowName: 'Windows',
        command: 'agy',
        title: 'agy',
        path: '/repo',
        agentType: 'antigravity',
        processCommandLine: 'agy',
        sessionAgentId: 'conv-1',
      }];
      const patch = resolveHookPaneAttribution({
        agent: 'antigravity',
        event: 'Stop',
        paneId: '%7',
        session: 'DataAnt',
        windowId: '@19',
        windowIndex: 14,
        windowName: '·%7',
        conversationId: 'conv-1',
      }, livePanes, new Map());
      expect(patch).toEqual({
        windowId: '@0',
        windowIndex: 0,
        windowName: 'Windows',
      });
    });

    it('folds parked windows in StatusMonitor, reuses childrenByPid in scanPorts, and skips idle capturePaneTails by string outputOffset', async () => {
      let now = 1_700_000_500_000;
      let offset0 = '1000';
      let offset7 = '2000';
      const scanPorts = vi.fn(async (pidMap) => {
        const out = new Map();
        for (const [id] of pidMap) out.set(id, []);
        return out;
      });
      const capturePaneTails = vi.fn(async (ids) => new Map(ids.map((id) => [
        id,
        'Summary complete\n>\n? for shortcuts · Orchestrator · Gemini 4 Neon · xhigh',
      ])));
      const agentEvents = new AgentEventService({ now: () => now });
      const monitor = new StatusMonitor({
        agentEvents,
        scanProcesses: async () => new Map([
          [201, { pid: 201, ppid: 200, stat: 'S+', foreground: true, command: 'agy', basename: 'agy' }],
          [301, { pid: 301, ppid: 300, stat: 'S+', foreground: true, command: 'agy', basename: 'agy' }],
        ]),
        scanPorts,
        capturePaneTails,
        snapshotServerState: async () => ({
          serverInstance: '555:1700000000',
          sessions: [{ id: '$0', name: 'DataAnt', windows: 2, attached: true, lastActivity: '1700000500' }],
          windowsBySession: new Map([['$0', [
            { id: '@0', index: 0, name: 'Windows', active: true, width: 148, height: 64, bell: false, activity: 1700000500, parked: false },
            { id: '@19', index: 14, name: '·%7', active: false, width: 148, height: 64, bell: false, activity: 1700000500, parked: true },
          ]]]),
          paneCommandsBySession: new Map([['$0', [
            { windowIndex: 0, windowId: '@0', paneId: '%0', command: 'agy', path: '/repo', pid: 200, hostWindowId: '@0', logicalOrder: 0, outputOffset: offset0 },
            { windowIndex: 14, windowId: '@19', paneId: '%7', command: 'agy', path: '/repo', pid: 300, hostWindowId: '@0', logicalOrder: 1, outputOffset: offset7 },
          ]]]),
        }),
      });

      const msgs = [];
      monitor.subscribe({ readyState: 1, send: (raw) => msgs.push(JSON.parse(raw)) });

      // Poll 1: folds @19 into @0, calls scanPorts with childrenByPid, captures both panes
      await monitor.poll();
      expect(monitor.getServerInstance()).toBe('555:1700000000');
      const statusMsg = msgs.find((m) => m.type === 'status');
      expect(statusMsg.data.totalWindows).toBe(1);
      expect(statusMsg.data.sessions[0].windowDetails).toHaveLength(1);
      expect(statusMsg.data.sessions[0].windowDetails[0].panes).toEqual([
        { id: '%0', command: 'agy', path: '/repo', ports: [] },
        { id: '%7', command: 'agy', path: '/repo', ports: [], parked: true, physicalWindowId: '@19' },
      ]);
      expect(monitor.getLivePaneDescriptors().find((p) => p.paneId === '%7')?.windowId).toBe('@0');
      expect(scanPorts).toHaveBeenCalledTimes(1);
      expect(scanPorts.mock.calls[0][1]?.childrenByPid).toBeInstanceOf(Map);
      expect(capturePaneTails).toHaveBeenCalledTimes(1);
      expect(capturePaneTails).toHaveBeenCalledWith(['%0', '%7']);

      // Poll 2: string outputOffset unchanged -> ZERO capturePaneTails calls, ZERO duplicate scanPorts calls
      capturePaneTails.mockClear();
      await monitor.poll();
      expect(capturePaneTails).not.toHaveBeenCalled();
      expect(scanPorts).toHaveBeenCalledTimes(1);

      // Poll 3: only %7 string outputOffset increments -> captures ONLY %7!
      offset7 = '2064';
      await monitor.poll();
      expect(capturePaneTails).toHaveBeenCalledTimes(1);
      expect(capturePaneTails).toHaveBeenCalledWith(['%7']);
      monitor.stop();
    });
  });

  describe('session-protection parked snapshot parse & restore remapping', () => {
    it('parses anymux_parked_pane, counts logical windows in summarize, and remaps @anymux_host_window on restore', async () => {
      const snapText = [
        'pane\tDataAnt\t0\t1\t:*\t0\tagy\t:/repo\t1\tzsh\t:zsh',
        'pane\tDataAnt\t14\t0\t:-\t0\tagy\t:/repo\t1\tzsh\t:zsh',
        'window\tDataAnt\t0\t:Windows\t1\t:*\tabcd,148x64,0,0,0\toff',
        'window\tDataAnt\t14\t:·%7\t0\t:-\tef01,148x64,0,0,7\toff',
        'anymux_window_meta\tDataAnt\t0\t@0',
        'anymux_window_meta\tDataAnt\t14\t@19',
        'anymux_parked_pane\tDataAnt\t@19\t@0\t1',
        'anymux_parked_pane\tDataAnt\t@0\t@0\t0\t0',
        'state\tDataAnt\tDataAnt',
      ].join('\n');

      const parsed = parseSnapshot(snapText);
      expect(summarize(parsed)).toEqual({ sessions: 1, windows: 1, panes: 2 });
      expect(parsed.sessions[0].windows[1]).toMatchObject({
        origWindowId: '@19',
        parkedHostOrigWindowId: '@0',
        parkedLogicalOrder: 1,
      });
      expect(parsed.sessions[0].windows[0].panes[0].logicalOrder).toBe(0);

      const calls = [];
      let winSeq = 50;
      let paneSeq = 80;
      const tmux = async (args) => {
        calls.push(args);
        if (args[0] === 'new-session') return `$9\t@${winSeq++}\t%${paneSeq++}\n`;
        if (args[0] === 'new-window') return `@${winSeq++}\t%${paneSeq++}\n`;
        return '';
      };

      await restoreSession(tmux, parsed.sessions[0], {
        name: 'DataAnt',
        programs: [],
        defaultShell: 'zsh',
      });

      const joinedCalls = calls.map((c) => c.join(' '));
      expect(joinedCalls.some((c) => c.includes(`-t @51 ${PARKED_WINDOW_OPTION} 1`) && c.includes(`-t %81 ${HOST_WINDOW_OPTION} @50`) && c.includes(`-t %81 ${LOGICAL_ORDER_OPTION} 1`))).toBe(true);
      expect(joinedCalls.some((c) => c.includes(`-t %80 ${HOST_WINDOW_OPTION} @50`) && c.includes('remain-on-exit on') && c.includes(buildHostPaneDiedHookCommand('@50', '%80', '%81')))).toBe(true);
    });
  });

  describe('pane-border-status border-row compensation for parked and single-stage resize', () => {
    it('adds pane-border-status top border row (+1) in resizeBackingPane, resizePanes, and viewport-demand C2 fast path without affecting borderless windows', async () => {
      const FIELD_SEP = '=:=';
      const withChecksum = (body) => `${tmuxLayoutChecksum(body)},${body}`;
      const makePool = (borderRows) => {
        const state = {
          panes: [
            { id: '%54', winId: '@0', parked: false, width: 57, height: 39, winCols: 57, winRows: 39 + borderRows, top: borderRows, command: 'agy', active: true, order: 0 },
            { id: '%69', winId: '@26', parked: true, width: 55, height: 37, winCols: 55, winRows: 37 + borderRows, top: borderRows, command: 'agy', active: true, order: 1 },
          ],
        };
        const buildQueryOutput = () => {
          const lines = [];
          for (const p of state.panes) {
            const layout = withChecksum(`${p.winCols}x${p.winRows},0,0,${p.id.slice(1)}`);
            lines.push([
              'P', '100:1700000000', '$0', p.winId, '0', String(p.winCols), String(p.winRows), '0', layout,
              p.id, '0', '0', String(p.top), String(p.width), String(p.height), p.active ? '1' : '0', p.command, '',
            ].join(FIELD_SEP));
          }
          for (const p of state.panes) {
            lines.push(['O', p.id, p.parked ? '1' : '0', '@0', String(p.order), '1700000000', '100', '0'].join(FIELD_SEP));
          }
          return lines.join('\n') + '\n';
        };

        const commands = [];
        class BorderMockControl extends EventEmitter {
          constructor() {
            super();
            this.child = { pid: 999 };
          }
          async command(text, { onResult, blocks = 1, collect = false } = {}) {
            commands.push(text);
            if (text.includes('#{client_pid}')) {
              const bytes = Buffer.from('100:1700000000|$0|441');
              onResult?.(bytes);
              return bytes;
            }
            for (const match of text.matchAll(/resize-window -t (@\d+)(?: -x (\d+))?(?: -y (\d+))?/g)) {
              const [, winId, xStr, yStr] = match;
              const p = state.panes.find((item) => item.winId === winId);
              if (p) {
                if (xStr) { p.winCols = Number(xStr); p.width = p.winCols; }
                if (yStr) { p.winRows = Number(yStr); p.height = Math.max(1, p.winRows - borderRows); }
              }
            }
            if (text.includes('capture-pane -Q -p -t ')) {
              const m = /capture-pane -Q -p -t (%\d+)/.exec(text);
              const p = state.panes.find((item) => item.id === m[1]) || state.panes[0];
              const snap = Buffer.from(JSON.stringify({
                version: 1,
                instanceId: '100:1700000000',
                windowId: p.winId,
                paneId: p.id,
                cols: p.width,
                rows: p.height,
                historyLines: 1,
                historyTotal: 1,
                dataBase64: Buffer.from(`SNAP-${p.id}`).toString('base64'),
              }));
              const value = collect ? [Buffer.alloc(0), snap].slice(0, blocks) : snap;
              onResult?.(value);
              return value;
            }
            return Buffer.alloc(0);
          }
          dispose() {}
        }

        const pool = new ControlPool({
          tmux: {
            run: async (argv) => {
              if (argv[0] === 'list-panes') return buildQueryOutput();
              if (argv[0] === 'list-clients') return '';
              if (argv[0] === 'display-message') return '1';
              return '';
            },
          },
          workspace: { invalidate: () => {} },
          outputBatchMs: 0,
          zoomSettleMaxMs: 20,
          createControl: () => new BorderMockControl(),
        });
        return { pool, state, commands };
      };

      // Case 1: pane-border-status top (borderRows = 1)
      const withBorder = makePool(1);
      const target = { instanceId: '100:1700000000', sessionId: '$0', windowId: '@0' };
      const lease1 = await withBorder.pool.subscribeWindow(target, () => {});
      withBorder.commands.length = 0;

      // 1a. resizeBackingPane on parked pane %69 requesting 57x39 content -> resize-window -y 40 (so pane becomes 57x39)
      await lease1.resizeBackingPane({ paneId: '%69', cols: 57, rows: 39 });
      expect(withBorder.commands).toContain('resize-window -t @26 -x 57 -y 40');
      expect(withBorder.state.panes.find((p) => p.id === '%69')).toMatchObject({ width: 57, height: 39, winRows: 40 });

      // 1b. resizeBackingPane on sole on-stage pane %54 requesting 57x41 content -> resize-window -y 42
      withBorder.commands.length = 0;
      await lease1.resizeBackingPane({ paneId: '%54', cols: 57, rows: 41 });
      expect(withBorder.commands).toContain('resize-window -t @0 -x 57 -y 42');
      expect(withBorder.state.panes.find((p) => p.id === '%54')).toMatchObject({ width: 57, height: 41, winRows: 42 });

      // 1c. resizePaneBatch on parked pane %69 requesting 60x38 content -> resize-window -y 39
      withBorder.commands.length = 0;
      await lease1.resizePaneBatch([{ paneId: '%69', cols: 60, rows: 38 }]);
      expect(withBorder.commands.some((cmd) => cmd.includes('resize-window -t @26 -x 60 -y 39'))).toBe(true);

      // 1d. viewport-demand C2 fast path (multi-client: desktop on %54 + mobile on %69) adds +1 border row to BOTH
      const lease2 = await withBorder.pool.subscribeWindow(target, () => {});
      await lease1.selectPane('%54');
      await lease2.selectPane('%69');
      withBorder.commands.length = 0;
      await lease1.setViewportDemand({ mode: 'spatial', panes: [{ paneId: '%54', cols: 120, rows: 44 }] });
      await lease2.setViewportDemand({ mode: 'mobile', panes: [{ paneId: '%69', cols: 57, rows: 39 }] });
      const combinedCmds = withBorder.commands.join('\n');
      expect(combinedCmds).toContain('resize-window -t @26 -x 57 -y 40');
      expect(combinedCmds).toContain('resize-window -t @0 -x 120 -y 45');

      lease1.close();
      lease2.close();
      withBorder.pool.dispose();

      // Case 2: pane-border-status off (borderRows = 0) -> exact rows without +1
      const noBorder = makePool(0);
      const leaseNoBorder = await noBorder.pool.subscribeWindow(target, () => {});
      noBorder.commands.length = 0;
      await leaseNoBorder.resizeBackingPane({ paneId: '%69', cols: 57, rows: 39 });
      expect(noBorder.commands).toContain('resize-window -t @26 -x 57 -y 39');
      leaseNoBorder.close();
      noBorder.pool.dispose();
    });

    it('reconciles open window stream via pool.reconcileWindow() after WorkspaceService.splitPane creates a parked pane (eliminates %window-add vs set-option race)', async () => {
      const FIELD_SEP = '=:=';
      const withChecksum = (body) => `${tmuxLayoutChecksum(body)},${body}`;
      const panes = [
        { id: '%54', winId: '@0', parked: false, tagged: true, width: 148, height: 40, winCols: 148, winRows: 40, command: 'agy', label: '主终端', active: true, order: 0 },
        { id: '%69', winId: '@26', parked: true, tagged: true, width: 57, height: 39, winCols: 57, winRows: 39, command: 'codex', label: '移动端', active: true, order: 1 },
      ];
      const buildQuery = () => {
        const lines = [];
        for (const p of panes) {
          const layout = withChecksum(`${p.winCols}x${p.winRows},0,0,${p.id.slice(1)}`);
          lines.push([
            'P', '100:1700000000', '$0', p.winId, '0', String(p.winCols), String(p.winRows), '0', layout,
            p.id, '0', '0', '0', String(p.width), String(p.height), p.active ? '1' : '0', p.command, p.label || '',
          ].join(FIELD_SEP));
        }
        for (const p of panes) {
          lines.push([
            'O', p.id, (p.parked && p.tagged) ? '1' : '0', p.tagged ? '@0' : '', p.tagged ? String(p.order) : '', '1700000000', '100', '0',
          ].join(FIELD_SEP));
        }
        return lines.join('\n') + '\n';
      };

      let mockControl;
      class RaceMockControl extends EventEmitter {
        constructor() {
          super();
          this.child = { pid: 999 };
          mockControl = this;
        }
        dispose() {}
        async command(text, { onResult, blocks = 1, collect = false } = {}) {
          if (text.includes('#{client_pid}')) {
            const bytes = Buffer.from('100:1700000000|$0|441');
            onResult?.(bytes);
            return bytes;
          }
          if (text.includes('capture-pane -Q -p -t ')) {
            const m = /capture-pane -Q -p -t (%\d+)/.exec(text);
            const p = panes.find((item) => item.id === m[1]) || panes[0];
            const snap = Buffer.from(JSON.stringify({
              version: 1,
              instanceId: '100:1700000000',
              windowId: p.winId,
              paneId: p.id,
              cols: p.width,
              rows: p.height,
              historyLines: 1,
              historyTotal: 1,
              dataBase64: Buffer.from(`SNAP-${p.id}`).toString('base64'),
            }));
            const value = collect ? [Buffer.alloc(0), snap].slice(0, blocks) : snap;
            onResult?.(value);
            return value;
          }
          return Buffer.alloc(0);
        }
      }

      const pool = new ControlPool({
        tmux: {
          run: async (argv) => {
            if (argv[0] === 'list-panes') return buildQuery();
            if (argv[0] === 'list-clients') return '';
            if (argv[0] === 'display-message') return '1';
            return '';
          },
        },
        workspace: { invalidate: () => {} },
        outputBatchMs: 0,
        zoomSettleMaxMs: 20,
        createControl: () => new RaceMockControl(),
      });

      const received = [];
      const target = { instanceId: '100:1700000000', sessionId: '$0', windowId: '@0' };
      const lease = await pool.subscribeWindow(target, (frame) => {
        if (frame && typeof frame === 'object') received.push(frame);
      });
      received.length = 0;

      // Step 1: simulate tmux `new-window` firing `%window-add @44` BEFORE `set-option @anymux_parked 1` finishes
      panes.push({
        id: '%77', winId: '@44', parked: true, tagged: false,
        width: 57, height: 39, winCols: 57, winRows: 39,
        command: 'zsh', label: '新建窗格', active: true, order: 2,
      });
      mockControl.emit('notification', '%window-add @44');
      await new Promise((r) => setTimeout(r, 20));
      // Because %77 wasn't tagged yet during %window-add, no layout frame included %77
      expect(received.some((m) => m.type === 'layout' && m.panes?.some((p) => p.id === '%77'))).toBe(false);

      // Step 2: `set-option` completes & WorkspaceService.splitPane emits `workspace/pane-created` -> pool.reconcileWindow('@0')
      const events = [];
      const wsService = new WorkspaceService({
        tmux: {
          readTree: async () => [{
            id: '$0', name: 'main', attached: true, createdAt: 1, lastActivity: 1,
            windowList: [{ id: '@0', index: 0, name: 'win', active: true, width: 148, height: 40, parked: false, panes: [{ id: '%54', index: 0, active: true, width: 148, height: 40, cwd: '/repo', hostWindowId: '@0', logicalOrder: 0 }] }],
          }],
          createParkedPane: async () => {
            panes[2].tagged = true;
            return { windowId: '@44', paneId: '%77' };
          },
          armHostWindowProtection: async () => {},
          run: async () => '',
        },
        onChange: (_rev, meta) => events.push(meta),
      });
      const created = await wsService.splitPane('@0', { paneId: '%54', mode: 'standalone', keepStage: true, cols: 57, rows: 39 });
      expect(created).toEqual({ id: '%77', parked: true, physicalWindowId: '@44' });
      expect(events).toEqual([{ createdPaneId: '%77', createdWindowId: '@0', createdParked: true }]);

      // Reconcile via host windowId immediately broadcasts layout with %77
      const reconciled = await pool.reconcileWindow(events[0].createdWindowId);
      expect(reconciled).toBe(true);
      const layoutWith77 = received.find((m) => m.type === 'layout' && m.panes?.some((p) => p.id === '%77'));
      expect(layoutWith77).toBeDefined();
      expect(layoutWith77.panes.find((p) => p.id === '%77')).toMatchObject({
        id: '%77', parked: true, physicalWindowId: '@44', label: '新建窗格',
      });

      // Reconciling via a parked backing windowId (@26) also resolves to host @0 cleanly
      expect(await pool.reconcileWindow('@26')).toBe(true);

      lease.close();
      pool.dispose();
    });
  });
});
