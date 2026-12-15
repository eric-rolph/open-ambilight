import type { FseqRequest, FseqProgress } from './fseqFrames';
export { fseqSize, createFseqSampler, renderFseq, type FseqRequest, type FseqProgress } from './fseqFrames';

/** Abort terminates the private timeline. Keep the source show's spectrum owned by Studio. */
export async function renderFseqWorker(
  req: FseqRequest,
  signal: AbortSignal,
  progress?: FseqProgress,
): Promise<Uint8Array> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./fseqRender.worker.ts', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    function cleanup() {
      signal.removeEventListener('abort', cancel);
      worker.terminate();
    }
    function fail(error: unknown) {
      cleanup();
      reject(error);
    }
    function cancel() {
      fail(signal.reason ?? new DOMException('FSEQ rendering cancelled.', 'AbortError'));
    }
    signal.addEventListener('abort', cancel, { once: true });
    worker.onerror = (event) => fail(Error(event.message || 'Unable to run FSEQ rendering.'));
    worker.onmessageerror = () => fail(Error('The rendered FSEQ could not be read.'));
    worker.onmessage = ({ data }) => {
      if (data?.file instanceof Uint8Array) {
        cleanup();
        resolve(data.file);
      } else if (typeof data?.progress === 'number') {
        try {
          progress?.(data.progress);
        } catch (error) {
          fail(error);
        }
      } else fail(Error(data?.error || 'FSEQ rendering failed.'));
    };
    try {
      worker.postMessage(req);
    } catch (error) {
      fail(error);
    }
  });
}
