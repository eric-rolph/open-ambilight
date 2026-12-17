import type { Show } from './model';
import { PLAYER_RATE } from './playerPackage';
import type { Replay, PlaybackPair, PairJob, PairResponse } from './replayFrames';
export type { Replay, PlaybackPair } from './replayFrames';

// Constrain the sample to the selected cue. For a GO or action between
// ticks, rounding down could display the outgoing look instead.
export function replayTime(anchor: number, time: number, cueStart: number, end: number, action = false) {
  const lower = action ? time : cueStart;
  const first = Math.max(0, Math.ceil((lower - anchor) * PLAYER_RATE - 1e-9));
  const last = Math.ceil((end - anchor) * PLAYER_RATE - 1e-9) - 1;
  if (last < first) return undefined;
  const n = Math.max(first, Math.min(last, Math.round((time - anchor) * PLAYER_RATE)));
  // At GO, multiplying and dividing by 1000 can round just below the
  // cue boundary, selecting the previous look or even rejecting the seek.
  return n === 0 ? anchor : (anchor * 1000 + n * (1000 / PLAYER_RATE)) / 1000;
}

/** Only the requested snapshot crosses back to Studio. The soundtrack analysis
 * is copied into the isolated worker so the desk keeps its own buffer. */
export async function loadPlaybackPair(left: Show, right: Show, time: number, replay: Replay,
  signal: AbortSignal, progress?: (done: number, total: number) => void): Promise<PlaybackPair> {
  return (await loadPlaybackSamples(left, right, [time], replay, signal, progress))[0];
}

// postMessage clones each sampled frame before the next player tick. Use a
// single worker and a single spectrum copy for the entire cue passage.
export async function loadPlaybackSamples(left: Show, right: Show, times: number[], replay: Replay,
  signal: AbortSignal, progress?: (done: number, total: number) => void): Promise<PlaybackPair[]> {
  signal.throwIfAborted();
  if (!times.length || times.length > 3 || times.some((t, i) => !Number.isFinite(t) || (i > 0 && t <= times[i - 1])))
    throw Error('Choose one to three distinct samples in time order.');
  const worker = new Worker(new URL('./playbackPair.worker.ts', import.meta.url), { type: 'module' });
  let abort: () => void;
  try {
    return await new Promise<PlaybackPair[]>((resolve, reject) => {
      const frames: PlaybackPair[] = [];
      abort = () => reject(signal.reason ?? new DOMException('Playback canceled.', 'AbortError'));
      signal.addEventListener('abort', abort, { once: true });
      worker.onerror = worker.onmessageerror = () => reject(Error('Could not load the playback preview.'));
      worker.onmessage = ({ data }: MessageEvent<PairResponse>) => {
        if (signal.aborted) return;
        if ('pair' in data) {
          if (data.pair.time !== times[frames.length]) return reject(Error('The playback sample moved. Try again.'));
          frames.push(data.pair);
          if (frames.length === times.length) resolve(frames);
        }
        else if ('error' in data) reject(Error(data.error));
        else progress?.(data.progress.done, data.progress.total);
      };
      worker.postMessage({ left, right, times, replay } satisfies PairJob);
    });
  } finally {
    worker.terminate();
    signal.removeEventListener('abort', abort!);
  }
}
