export type Scene = 'intro' | 'groove' | 'build' | 'suspense' | 'drop' | 'breakdown' | 'finale' | 'outro';

export interface Moment {
  time: number;
  scene: Scene;
  energy: number;
  bass: number;
  brightness: number;
  confidence: number;
  reason: string;
  motif: number;
  /** Ordered phrase ID from a measured scan. Unavailable for live or fallback moments. */
  phrase?: number;
}

export type MusicHit = { time: number; strength: number; band: 'low' | 'mid' | 'high' };
export interface SongMap {
  study?: import('./stemStudy').Study;
  bpm: number;
  /** Offset in seconds, modulo the beat period. */
  offset: number;
  duration: number;
  moments: Moment[];
  /** Detected transients in recording seconds. Kept local to the lighting composer. */
  hits?: MusicHit[];
  /** Whole-track descriptors for browser composition, before per-band normalization. */
  profile?: { low: number; air: number; tone: number; pitch: number; attacks: number };
}

/** Transfer one chunk at a time. Buffers backing ongoing playback never change ownership. */
export async function scanTrack(buffer: AudioBuffer, signal?: AbortSignal): Promise<SongMap> {
  signal?.throwIfAborted();
  const { sampleRate, length, numberOfChannels } = buffer;
  if (!(length > 0 && numberOfChannels > 0 && sampleRate >= 3000 && sampleRate <= 384000))
    throw Error('Choose a decoded music file to analyze.');
  if (length / sampleRate > 7200) throw Error('Analyze a track up to two hours long.');
  const worker = new Worker(new URL('./songScan.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<SongMap>((resolve, reject) => {
    let start = 0;
    let timeout: ReturnType<typeof setTimeout>;
    const cleanup = () => {
      clearTimeout(timeout);
      worker.terminate();
      signal?.removeEventListener('abort', abort);
    };
    const fail = (reason: unknown) => {
      cleanup();
      reject(reason);
    };
    const abort = () => fail(signal?.reason ?? new DOMException('Scan cancelled.', 'AbortError'));
    const next = () => {
      try {
        if (start >= length) throw Error('Track analysis ended early.');
        clearTimeout(timeout);
        timeout = setTimeout(() => fail(Error('Track analysis timed out.')), 30000);
        const end = Math.min(length, start + 262144);
        const channels: Float32Array[] = [];
        for (let c = 0; c < Math.min(2, numberOfChannels); c++) {
          const copy = new Float32Array(end - start);
          buffer.copyFromChannel(copy, c, start);
          channels.push(copy);
        }
        worker.postMessage(
          { sampleRate, length, channels, last: end === length },
          channels.map((c) => c.buffer),
        );
        start = end;
      } catch (error) {
        fail(error);
      }
    };
    worker.onmessage = ({ data }) => {
      if (data?.next) return next();
      if (!data?.map?.moments?.length) return fail(Error(data?.error || 'Track analysis failed.'));
      cleanup();
      resolve(data.map);
    };
    worker.onmessageerror = () => fail(Error('Could not read analysis results.'));
    worker.onerror = (event) => fail(Error(event.message || 'The music analysis worker stopped.'));
    signal?.addEventListener('abort', abort, { once: true });
    next();
  });
}

/** A browser may disallow workers, or a recording may exceed the detailed scan's
 * two-hour limit. Still build an editable score from measured waveform changes.
 * No claim about note content, beat alignment or drum attacks in this mode. */
export function envelopeMap(peaks: Float32Array, duration: number, bpm: number): SongMap {
  const moments: Moment[] = [];
  const span = Math.max(1, Math.round(peaks.length / Math.max(1, Math.min(80, Math.ceil(duration / 6)))));
  let prior = 0;
  for (let i = 0; i < peaks.length; i += span) {
    const block = peaks.subarray(i, i + span);
    const energy = block.reduce((s, p) => s + p, 0) / block.length;
    const change = energy - prior;
    const time = (i * duration) / peaks.length;
    if (i && Math.abs(change) < 0.09 && (energy < 0.02 || time - moments.at(-1)!.time < 14)) continue;
    const scene: Scene =
      i === 0
        ? 'intro'
        : energy < 0.1 && time > duration * 0.8
          ? 'outro'
          : change < -0.1 || energy < 0.15
            ? 'breakdown'
            : change > 0.2
              ? 'build'
              : 'groove';
    const reason =
      i === 0
        ? 'Opening level'
        : change > 0.09
          ? 'The waveform grows louder.'
          : change < -0.09
            ? 'The waveform falls away.'
            : 'Sustained level.';
    moments.push({
      scene,
      time,
      energy,
      brightness: energy,
      bass: energy,
      reason,
      confidence: 0.32,
      motif: Math.round(energy * 5),
    });
    prior = energy;
  }
  return { duration, bpm, offset: 0, moments };
}
