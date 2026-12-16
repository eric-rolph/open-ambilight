import type { Show } from './model';
import type { Replay, PlaybackPair, PairJob, PairResponse } from './replayFrames';
export type { Replay, PlaybackPair } from './replayFrames';

/** Only the requested snapshot crosses back to Studio. The soundtrack analysis
 * is copied into the isolated worker so the desk keeps its own buffer. */
export async function loadPlaybackPair(left: Show, right: Show, time: number, replay: Replay,
  signal: AbortSignal, progress?: (done: number, total: number) => void): Promise<PlaybackPair> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./playbackPair.worker.ts', import.meta.url), { type: 'module' });
  let abort: () => void;
  try {
    return await new Promise<PlaybackPair>((resolve, reject) => {
      abort = () => reject(signal.reason ?? new DOMException('Playback canceled.', 'AbortError'));
      signal.addEventListener('abort', abort, { once: true });
      worker.onerror = worker.onmessageerror = () => reject(Error('Could not load the playback preview.'));
      worker.onmessage = ({ data }: MessageEvent<PairResponse>) => {
        if (signal.aborted) return;
        if ('pair' in data) resolve(data.pair);
        else if ('error' in data) reject(Error(data.error));
        else progress?.(data.progress.done, data.progress.total);
      };
      worker.postMessage({ left, right, time, replay } satisfies PairJob);
    });
  } finally {
    worker.terminate();
    signal.removeEventListener('abort', abort!);
  }
}
