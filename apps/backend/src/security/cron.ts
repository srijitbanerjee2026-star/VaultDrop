import cron from 'node-cron';
import type { CleanupService } from './cleanup.js';

/** Schedules the cleanup pipeline. Overlapping runs are prevented inside CleanupService.run(). */
export function initCleanupCron(cleanup: CleanupService, cronExpression = '*/5 * * * *') {
  if (!cron.validate(cronExpression)) throw new Error(`Invalid CLEANUP_CRON expression: "${cronExpression}"`);
  console.log(`[cleanup] Scheduled with pattern "${cronExpression}"`);

  return cron.schedule(cronExpression, async () => {
    try {
      const r = await cleanup.run();
      if (r.claimed || r.markedExpired || r.failedDeletions || r.sweptOrphans || r.sweptTempFiles || r.purgedTombstones) {
        console.log('[cleanup] Run complete:', JSON.stringify(r));
      }
    } catch (error) {
      console.error('[cleanup] Run failed:', (error as Error).message);
    }
  });
}
