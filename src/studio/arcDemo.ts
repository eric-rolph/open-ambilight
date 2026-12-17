import { DEMO_RATE, SYNTH_STUDY } from './nightfall';
import { scanArc, type ArcEvidence } from './arcMusic';
import type { Show } from './model';

// Reuse one analysis across rigs. Keep only the small readings, never the
// rendered wave or a live AudioContext. Timing edits invalidate this cache.
let recent: { signature: string; rows: ArcEvidence[] } | undefined;
export async function measureDemo(
  show: Show,
  bpm: number,
  signal: AbortSignal,
  progress: (fraction: number) => void,
) {
  signal.throwIfAborted();
  const signature = JSON.stringify([
    Math.round(bpm),
    show.bpm,
    show.duration,
    show.beatOffset ?? 0,
    show.cues.map((c) => c.time),
  ]);
  if (recent?.signature === signature) return recent.rows;
  const stereo = await new Promise<Float32Array[]>((resolve, reject) => {
    const worker = new Worker(new URL('./nightfall.worker.ts', import.meta.url), { type: 'module' });
    function close() {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      worker.terminate();
    }
    function abort() {
      close();
      reject(signal.reason);
    }
    function fail() {
      close();
      reject(Error('Could not render ' + SYNTH_STUDY + '.'));
    }
    const timeout = setTimeout(fail, 30000);
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = worker.onmessageerror = fail;
    worker.onmessage = ({ data }: MessageEvent<Float32Array[]>) => {
      close();
      resolve(data);
    };
    worker.postMessage(Math.round(bpm));
  });
  signal.throwIfAborted();
  const audio = new AudioBuffer({
    length: stereo[0].length,
    numberOfChannels: stereo.length,
    sampleRate: DEMO_RATE,
  });
  stereo.forEach((channel, n) => audio.getChannelData(n).set(channel));
  const rows = await scanArc(audio, show, signal, progress);
  signal.throwIfAborted();
  recent = { signature, rows };
  return rows;
}
