// `lan-ip-sync`: monitors LAN IP changes inside the panel process, updates
// DuckDNS, re-issues local CA leaf certs, and hot-reloads HTTPS TLS context.
import { LanIpSyncService } from '../../lib/lan-ip-sync/service.js';

export const name = 'lan-ip-sync';

export const inject = ['launch', 'http'];

export function apply(ctx) {
  if (ctx.launch.nodeOnly) return;

  const service = new LanIpSyncService({
    configDir: ctx.launch.configDir,
    tls: ctx.launch.tls,
    reloadTls: async () => {
      const reloaded = ctx.http.reloadTls();
      if (reloaded) {
        try {
          await ctx.get('node')?.refreshPairing?.();
        } catch (err) {
          ctx.logger.warn('failed to refresh node pairing fingerprint after TLS reload: %s', err?.message || err);
        }
      }
      return reloaded;
    },
    logger: ctx.logger,
  });

  if (service.start()) {
    ctx.logger.info('in-panel LAN IP & TLS sync enabled (replacing external launchd agent)');
  }

  ctx.effect(() => () => service.stop(), 'lanIpSync');
}
