import type { ModeJob, ModeResult } from './modeJob';

export async function loadMode(job: ModeJob, signal: AbortSignal,
  progress: (done:number,total:number) => void): Promise<ModeResult> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./modeJob.worker.ts', import.meta.url), { type:'module' });
  let abort: () => void;
  try {
    return await new Promise<ModeResult>((resolve,reject) => {
      abort = () => reject(signal.reason ?? new DOMException('Review canceled.','AbortError'));
      signal.addEventListener('abort',abort,{once:true});
      worker.onerror = worker.onmessageerror = () => reject(Error('Could not load the mode comparison.'));
      worker.onmessage = ({data}) => {
        if (signal.aborted) return;
        if (data.result) resolve(data.result);
        else if (data.error) reject(Error(data.error));
        else progress(data.progress.done,data.progress.total);
      };
      worker.postMessage(job);
    });
  } finally {
    worker.terminate();
    signal.removeEventListener('abort',abort!);
  }
}
