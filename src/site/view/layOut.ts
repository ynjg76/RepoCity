import type { History } from '../../core/history';
import type { EraLayout, WorkerReply } from './layout.worker';

/**
 * Splits a history into eras and lays each one out, in a worker so that the page stays usable.
 * Rejects with a message fit for a visitor, or with the signal's reason if it aborts.
 */
export function layOut(h: History, signal: AbortSignal): Promise<readonly EraLayout[]> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./layout.worker.ts', import.meta.url), { type: 'module' });
  let abort = () => {};

  return new Promise<readonly EraLayout[]>((resolve, reject) => {
    const fail = () => reject(new Error('The city could not be laid out.'));
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort);
    worker.addEventListener('error', fail);
    worker.addEventListener('messageerror', fail);
    worker.addEventListener('message', ({ data }: MessageEvent<WorkerReply>) => {
      if (data.kind === 'done') resolve(data.layouts);
      else reject(new Error(`This repo is too large to draw. ${data.detail}.`));
    });
    worker.postMessage(h);
  }).finally(() => {
    signal.removeEventListener('abort', abort);
    worker.terminate();
  });
}
