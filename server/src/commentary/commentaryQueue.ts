import { getEnv } from '../config/env';
import {
  processNextCommentaryJob,
  type ProcessNextOptions
} from './commentaryService';

let workerTimer: NodeJS.Timeout | null = null;
let workerRunning = false;
let inFlightJob: Promise<void> | null = null;

/**
 * Runs a single worker tick with concurrency=1 so Gemini free-tier quota is
 * conserved and commentary completes in ascending ballSeq order.
 */
export function triggerCommentaryWorker(options?: ProcessNextOptions): void {
  if (!workerRunning || inFlightJob) {
    return;
  }

  const promise = (async () => {
    try {
      await processNextCommentaryJob(options);
    } catch (error) {
      console.error(
        '[commentary] Worker tick failed:',
        error instanceof Error ? error.message : error
      );
    } finally {
      inFlightJob = null;
    }
  })();

  inFlightJob = promise;
}

export function isCommentaryWorkerRunning(): boolean {
  return workerRunning;
}

export function startCommentaryWorker(
  intervalMs?: number,
  options?: ProcessNextOptions
): { started: boolean; intervalMs: number } {
  const effectiveInterval = intervalMs ?? getEnv().COMMENTARY_POLL_INTERVAL_MS;
  if (workerRunning) {
    return { started: false, intervalMs: effectiveInterval };
  }

  workerRunning = true;
  workerTimer = setInterval(() => {
    triggerCommentaryWorker(options);
  }, effectiveInterval);

  if (process.env.NODE_ENV === 'test') {
    workerTimer.unref();
  }

  // Kick off one immediate pass to recover pending jobs after startup/restart.
  triggerCommentaryWorker(options);

  return { started: true, intervalMs: effectiveInterval };
}

export async function stopCommentaryWorker(): Promise<void> {
  workerRunning = false;
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
  if (inFlightJob) {
    await inFlightJob;
  }
}
