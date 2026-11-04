import app from './app.js';
import { initCleanupCron } from './security/cron.js';

const PORT = process.env.PORT || 4000;

// Placeholder database hooks (to be replaced with teammate's Drizzle queries)
const dummyFetchFiles = async () => [];
const dummyMarkDeleted = async (ids: string[]) => {
  console.log('Marked records as deleted:', ids);
};

// Start background cleanup task (runs every 5 minutes)
initCleanupCron(dummyFetchFiles, dummyMarkDeleted);

app.listen(PORT, () => {
  console.log(`[VaultDrop Backend] Server running on http://localhost:${PORT}`);
});