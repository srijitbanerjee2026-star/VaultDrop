// Starts the backend (:4000) and frontend (:3000) dev servers together. Ctrl+C stops both.
import { spawn } from 'node:child_process';

const procs = ['dev:backend', 'dev:frontend'].map((script) => {
  const child = spawn(`npm run ${script}`, { stdio: 'inherit', shell: true });
  child.on('exit', (code) => {
    if (code) console.error(`[dev] ${script} exited with code ${code}`);
    shutdown(code ?? 0);
  });
  return child;
});

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  for (const p of procs) if (p.exitCode === null) p.kill();
  process.exit(code);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log('[dev] Open http://localhost:3000 once both servers are up.');
