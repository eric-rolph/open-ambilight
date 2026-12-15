import type { Fixture, Venue } from './model';
import type { MvrStudy } from './mvrScene';

/** Both import panels use the same bounded, cancellable browser reader. */
export async function readMvrFile(
  file: File,
  venue: Venue,
  signal?: AbortSignal,
  fixtures?: Fixture[],
): Promise<MvrStudy> {
  if (file.size > 128 * 1024 * 1024) throw Error('Choose an MVR file of at most 128 MiB.');
  signal?.throwIfAborted();
  const current = fixtures ? { fixtures, venue } : undefined;
  if (typeof window === 'undefined') {
    const { inspectMvr } = await import('./mvrScene');
    return inspectMvr(new Uint8Array(await file.arrayBuffer()), venue, current);
  }
  const worker = new Worker(new URL('./mvrScene.worker.ts', import.meta.url), { type: 'module' });
  let timer = 0;
  let abort: () => void = () => {};
  try {
    return await new Promise<MvrStudy>((resolve, reject) => {
      abort = () => reject(new DOMException('Import cancelled.', 'AbortError'));
      signal?.addEventListener('abort', abort, { once: true });
      worker.onerror = () => reject(Error('The MVR reader could not process this file.'));
      worker.onmessageerror = () => reject(Error('The MVR preview was too large. Export fewer layers.'));
      worker.onmessage = ({ data }) =>
        data.study ? resolve(data.study) : reject(Error(data.error || 'Cannot read MVR.'));
      timer = window.setTimeout(() => reject(Error('The MVR reader timed out. Export fewer layers.')), 60000);
      worker.postMessage({ file, venue, current });
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    worker.terminate();
  }
}
