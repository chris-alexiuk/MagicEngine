import { availableParallelism } from 'node:os';
import { isMainThread, workerData } from 'node:worker_threads';
import { configFrom } from './config.js';
import { startServer } from './server.js';
import { runWorker } from './worker.js';

// One file is both: the server, and the threads it runs games in.
if (!isMainThread && (workerData as { role?: string } | null)?.role === 'games') runWorker();
else {
  const note = (text: string): void => console.log(`${new Date().toISOString()} ${text}`);
  const config = configFrom(process.env, availableParallelism());
  const server = await startServer(config, new URL(import.meta.url), note);
  let stopping = false;
  const stop = (why: string): void => {
    if (stopping) return;
    stopping = true;
    note(`stopping: ${why}`);
    // Whoever is connected is told, what is written is put on the disk, and that is all there is to lose.
    void server.stop().then(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
  // Something nobody thought of: better a clean start (every game is on disk) than going on not knowing what state this is in.
  process.on('uncaughtException', (err) => {
    note(`uncaught: ${err.stack ?? err.message}`);
    stop('an error nobody caught');
  });
  process.on('unhandledRejection', (err) => {
    note(`unhandled: ${(err as Error)?.stack ?? String(err)}`);
  });
}
