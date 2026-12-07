import { Worker } from 'node:worker_threads';
import type { DataMigrationProgress } from './data-migrations.js';

export function startDataMigrationWorker(
  databasePath: string,
  origin: string,
  report: (state: DataMigrationProgress) => void,
  reportError: (error: Error) => void,
) {
  let worker: Worker | undefined;
  let running: Promise<void> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let failures = 0;

  function failed(error: Error) {
    reportError(error);
    if (!stopped) {
      retry = setTimeout(start, Math.min(60_000, 1000 * 2 ** Math.min(failures++, 6)));
      retry.unref();
    }
  }

  function start() {
    if (stopped) return;
    try {
      const current = new Worker(new URL('./data-migration-thread.js', import.meta.url), {
        workerData: { databasePath, origin },
      });
      worker = current;
      let failure: Error | undefined;
      current.on('message', (state: DataMigrationProgress) => report(state));
      current.once('error', (error) => {
        failure = error;
      });
      running = new Promise((resolve) => {
        current.once('exit', (code) => {
          worker = undefined;
          running = undefined;
          if (code !== 0 && !stopped) failed(failure ?? new Error(`Data migration worker exited with code ${code}.`));
          resolve();
        });
      });
    } catch (error) {
      failed(error instanceof Error ? error : new Error(String(error)));
    }
  }

  start();
  return async () => {
    stopped = true;
    clearTimeout(retry);
    worker?.postMessage('stop');
    await running;
  };
}
