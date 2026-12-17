import type { FseqRequest, FseqProgress, FseqComparison } from './fseqFrames';
export { fseqSize, createFseqSampler, renderFseq, type FseqRequest, type FseqProgress } from './fseqFrames';

export type FseqTask =
  | { kind: 'render'; req: FseqRequest }
  | { kind: 'compare'; req: FseqRequest; file: Blob };

/** Abort terminates the private timeline. Keep the source show's spectrum owned by Studio. */
export async function runFseqWorker<T extends FseqTask>(
  task: T,
  signal: AbortSignal,
  progress?: FseqProgress,
  report?: (frames: Uint8Array) => void,
): Promise<T extends { kind: 'render' } ? Uint8Array : FseqComparison> {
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
      fail(signal.reason ?? new DOMException('FSEQ operation cancelled.', 'AbortError'));
    }
    signal.addEventListener('abort', cancel, { once: true });
    worker.onerror = (event) => fail(Error(event.message || 'Unable to run the FSEQ worker.'));
    worker.onmessageerror = () => fail(Error('The FSEQ worker result could not be read.'));
    worker.onmessage = ({ data }) => {
      if (
        task.kind === 'render' ? data?.result instanceof Uint8Array : Number.isInteger(data?.result?.frames)
      ) {
        if (report && data.applied instanceof Uint8Array) {
          try {
            report(data.applied);
          } catch (error) {
            fail(error);
            return;
          }
        }
        cleanup();
        resolve(data.result);
      } else if (typeof data?.progress === 'number') {
        try {
          progress?.(data.progress);
        } catch (error) {
          fail(error);
        }
      } else fail(Error(data?.error || 'FSEQ operation failed.'));
    };
    try {
      worker.postMessage(task);
    } catch (error) {
      fail(error);
    }
  });
}

export function renderFseqWorker(
  req: FseqRequest,
  signal: AbortSignal,
  progress?: FseqProgress,
  report?: (frames: Uint8Array) => void,
) {
  return runFseqWorker({ kind: 'render', req }, signal, progress, report);
}
