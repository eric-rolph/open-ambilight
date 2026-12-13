import { explain } from './arcEvidence';
import type { Show } from './model';
import { roleFor } from './figures';
import type { Moment, Scene } from './songScan';
import type { ArcSetup } from './arcMusic.worker';

export type ArcEvidence = {
  source?: 'Live input';
  energy: number;
  bass: number;
  air: number;
  attacks: number;
  tone: number;
  rise: number;
  /** Strongest measured onset in absolute show seconds. */
  peak?: number;
  /** Index of an earlier cue containing the returning phrase. */
  repeat?: number;
  reason: string;
};

/** Only small copies travel to the worker. Neither a playing channel's backing
 * buffer nor a potentially large show/fixture library crosses this boundary. */
export async function scanArc(
  buffer: AudioBuffer,
  show: Show,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<ArcEvidence[]> {
  signal.throwIfAborted();
  const { sampleRate: rate, length, numberOfChannels: count } = buffer;
  if (!(length > 0 && rate >= 3000 && rate <= 384000 && count >= 1 && count <= 32))
    throw Error('Choose a decoded audio file.');
  const setup: ArcSetup = {
    rate,
    length,
    bpm: show.bpm,
    duration: show.duration,
    offset: show.beatOffset ?? 0,
    times: show.cues.map((c) => c.time),
  };
  const worker = new Worker(new URL('./arcMusic.worker.ts', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>,
      offset = 0,
      done = false;
    function close() {
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      worker.terminate();
    }
    function fail(error: unknown) {
      if (!done) {
        close();
        reject(error);
      }
    }
    function abort() {
      fail(signal.reason ?? new DOMException('Song analysis cancelled.', 'AbortError'));
    }
    function next() {
      if (done) return;
      try {
        if (offset >= length) throw Error('Music analysis ended early.');
        onProgress?.(offset / length);
        if (done) return;
        const end = Math.min(length, offset + Math.floor(524288 / count));
        const channels = Array.from({ length: count }, (_, i) => {
          const block = new Float32Array(end - offset);
          buffer.copyFromChannel(block, i, offset);
          return block;
        });
        clearTimeout(timer);
        timer = setTimeout(() => fail(Error('Song analysis timed out.')), 30000);
        worker.postMessage(
          { setup: offset === 0 ? setup : undefined, channels, last: end === length },
          channels.map((c) => c.buffer),
        );
        offset = end;
      } catch (e) {
        fail(e);
      }
    }
    worker.onmessage = ({ data }) => {
      if (done) return;
      if (data?.next) return next();
      if (!Array.isArray(data?.evidence) || data.evidence.length !== setup.times.length)
        return fail(Error(data?.error || 'Could not analyze the music.'));
      close();
      try {
        onProgress?.(1);
        resolve(data.evidence);
      } catch (e) {
        reject(e);
      }
    };
    worker.onerror = (e) => fail(Error(e.message || 'Music analysis stopped.'));
    worker.onmessageerror = () => fail(Error('Could not read the music analysis.'));
    signal.addEventListener('abort', abort, { once: true });
    next();
  });
}

// Scene priors for unlinked scores. A saved look describes intent, not the
// recording's waveform. Never invent a hit time or infer a hook from a name.
const shape: Record<Scene, [number, number, number, number, number]> = {
  intro: [25, 27, 30, 15, 72],
  groove: [59, 61, 47, 55, 51],
  build: [63, 34, 77, 76, 34],
  suspense: [14, 10, 24, 8, 51],
  drop: [94, 90, 69, 88, 32],
  breakdown: [27, 17, 34, 19, 81],
  finale: [98, 84, 86, 87, 40],
  outro: [21, 22, 30, 14, 72],
};
const percent = (x: number) => Math.round(Math.min(100, Math.max(0, x)));
export function arcFallback(show: Show, moments?: Moment[], allowLive = true): ArcEvidence[] {
  const history = new Map((moments ?? []).map((m) => [m.time, m]));
  const first = new Map<string, number>();
  let previous = 0;
  return show.cues.map((cue, i) => {
    const live = cue.live;
    // An old hit time must never leak into a moved, split or scaled cue.
    if (
      allowLive &&
      live &&
      live.start === cue.time &&
      live.end === (show.cues[i + 1]?.time ?? show.duration)
    ) {
      const { energy, bass, air, attacks, tone, rise, peak } = live;
      const row: ArcEvidence = {
        energy,
        bass,
        air,
        attacks,
        tone,
        rise,
        ...(peak === undefined ? {} : { peak }),
        reason: '',
        source: 'Live input',
      };
      row.reason = explain(row, show.cues[i - 1]?.live?.end === cue.time ? previous : energy);
      previous = energy;
      return row;
    }
    const m = history.get(cue.time);
    const scene = m?.scene ?? roleFor(cue);
    const [body, low, high, pulse, pitched] = shape[scene];
    const layers = cue.layers.filter((l) => l.enabled && l.level > 0);
    const level = Math.max(0, ...layers.map((l) => l.level));
    const has = (...signals: string[]) => layers.some((l) => signals.includes(l.signal));
    const estimate = (value: number) => (level ? percent(value) : 0);
    const energy = m ? percent(100 * m.energy) : estimate(0.6 * body + 40 * level);
    const bass = m
      ? percent(100 * m.bass)
      : estimate(0.8 * low + (has('kickOnset', 'bass', 'dropImpact') ? 20 : 0));
    const air = m
      ? percent(100 * m.brightness)
      : estimate(0.8 * high + (has('treble', 'hihatOnset') ? 20 : 0));
    const accented = has('snareOnset', 'kickOnset', 'hihatOnset', 'dropImpact');
    const attacks = energy ? percent(pulse * 0.8 + (accented ? 20 : 0)) : 0;
    const tone = energy ? percent(pitched * 0.8 + (accented ? 0 : 20)) : 0;
    const rise =
      energy && scene === 'build'
        ? Math.max(35, energy - previous)
        : energy && scene === 'outro'
          ? Math.min(-30, energy - previous)
          : i
            ? energy - previous
            : 0;
    previous = energy;
    const family =
      m?.phrase !== undefined
        ? 'phrase' + m.phrase
        : cue.phraseFamily !== undefined
          ? 'score' + cue.phraseFamily
          : undefined;
    const repeat = family && energy ? first.get(family) : undefined;
    if (family && energy && repeat === undefined) first.set(family, i);
    const reason =
      m?.reason?.trim() ||
      (level ? 'Estimated from the ' + scene + ' look and its active layers.' : 'No active light layers.');
    return { energy, bass, air, tone, attacks, rise, reason, ...(repeat === undefined ? {} : { repeat }) };
  });
}
