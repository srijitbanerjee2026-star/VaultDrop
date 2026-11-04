import cron from 'node-cron';
import { identifyStaleFiles, deleteLocalFile } from './cleanup.js';

/**
 * Initializes the background cron job for automatic file cleanup.
 * @param fetchActiveFiles Function that fetches active database records.
 * @param markAsDeleted Function that updates database records to 'deleted'.
 * @param cronExpression Schedule expression (defaults to every 5 minutes).
 */
export function initCleanupCron(
  fetchActiveFiles: () => Promise<any[]>,
  markAsDeleted: (ids: string[]) => Promise<void>,
  cronExpression = '*/5 * * * *'
) {
  console.log(`[Cron Engine] File cleanup task scheduled with pattern: "${cronExpression}"`);

  return cron.schedule(cronExpression, async () => {
    console.log('[Cron Engine] Running scheduled cleanup scan...');
    try {
      const records = await fetchActiveFiles();
      const staleRecords = identifyStaleFiles(records);

      if (staleRecords.length === 0) {
        console.log('[Cron Engine] No stale files found. Scan complete.');
        return;
      }

      console.log(`[Cron Engine] Found ${staleRecords.length} stale record(s). Cleaning up...`);
      const deletedIds: string[] = [];

      for (const record of staleRecords) {
        const fileDeleted = await deleteLocalFile(record.filePath);
        if (fileDeleted) {
          deletedIds.push(record.id);
        }
      }

      if (deletedIds.length > 0) {
        await markAsDeleted(deletedIds);
        console.log(`[Cron Engine] Successfully purged ${deletedIds.length} file(s) from disk and database.`);
      }
    } catch (error: any) {
      console.error('[Cron Engine Error] Scheduled cleanup run failed:', error.message);
    }
  });
}