import { analyzeSpectrumBins, createAgcOnsetState, EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import type { AudioAnalysisFrame } from '../types';
import type { SpectrumBlock } from './playerAudio.worker';
import { PLAYER_AUDIO_BINS, PLAYER_AUDIO_HZ } from './playerAudioSpectrum';

export { PLAYER_AUDIO_BINS, PLAYER_AUDIO_HZ };
export const PLAYER_AUDIO_MAX_BYTES = 128 * 1024 * 1024;
const maxSamples = 262144; // One 1 MiB block across all channels.

/** 256 frequency bytes per 25 ms of audio, including the partial final frame.
 * Each transfer owns a fresh copy. Keep the active AudioBuffer usable throughout. */
export async function preparePlayerAudio(
  buffer: AudioBuffer,
  signal: AbortSignal,
  onProgress?: (n: number) => void,
): Promise<Uint8Array> {
  signal.throwIfAborted();
  const { length, sampleRate: rate, numberOfChannels: count } = buffer;
  if (
    !Number.isSafeInteger(length) || length < 1 ||
    !(rate >= 3000 && rate <= 384000) ||
    !Number.isInteger(count) || count < 1 || count > 32
  ) throw Error('Choose a decoded recording.');
  const frames = Math.ceil((length / rate) * PLAYER_AUDIO_HZ);
  if (frames * PLAYER_AUDIO_BINS > PLAYER_AUDIO_MAX_BYTES)
    throw Error('The recording exceeds the 128 MiB spectrum limit. Split it into shorter tracks.');

  const bins = new Uint8Array(frames * PLAYER_AUDIO_BINS);
  const windowSize = 2 * PLAYER_AUDIO_BINS;
  const budget = Math.floor(maxSamples / count) - windowSize;
  const batch = Math.max(1, Math.min(256, Math.floor((budget * PLAYER_AUDIO_HZ) / rate)));
  // Round absolute sample positions so fractional hops never accumulate drift.
  const endAt = (n: number) => Math.min(length, Math.round(((n + 1) * rate) / PLAYER_AUDIO_HZ));
  const worker = new Worker(new URL('./playerAudio.worker.ts', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    let cursor = 0;
    let timer: ReturnType<typeof setTimeout>;
    let done = false;
    function close() {
      done = true;
      clearTimeout(timer);
      worker.terminate();
      signal.removeEventListener('abort', abort);
    }
    function fail(e: unknown) {
      if (done) return;
      close();
      reject(e);
    }
    function abort() {
      fail(signal.reason ?? new DOMException('Music analysis cancelled.', 'AbortError'));
    }
    function next() {
      if (done) return;
      try {
        onProgress?.(cursor / frames);
        if (done) return;
        if (cursor === frames) {
          close();
          resolve(bins);
          return;
        }
        const size = Math.min(batch, frames - cursor);
        // Include the entire first window, even when it overlaps the last
        // window of the previous batch (low sample rates or a short final hop).
        const start = Math.max(0, endAt(cursor) - windowSize);
        const ends = Uint32Array.from({ length: size }, (_, i) => endAt(cursor + i) - start);
        const channels = Array.from({ length: count }, (_, i) => {
          const pcm = new Float32Array(ends[size - 1]);
          if (buffer.copyFromChannel) buffer.copyFromChannel(pcm, i, start);
          else pcm.set(buffer.getChannelData(i).subarray(start, start + pcm.length));
          return pcm;
        });
        const block: SpectrumBlock = { ends, channels };
        timer = setTimeout(() => fail(Error('Music analysis timed out.')), 30000);
        worker.postMessage(block, [ends.buffer, ...channels.map((c) => c.buffer)]);
      } catch (e) {
        fail(e);
      }
    }
    worker.onmessage = ({ data }) => {
      if (done) return;
      clearTimeout(timer);
      const size = Math.min(batch, frames - cursor);
      if (!(data instanceof Uint8Array) || data.length !== size * PLAYER_AUDIO_BINS)
        return fail(Error(data?.error || 'Incomplete music analysis.'));
      bins.set(data, cursor * PLAYER_AUDIO_BINS);
      cursor += size;
      next();
    };
    worker.onerror = (event) => fail(Error(event.message || 'Music analysis stopped.'));
    worker.onmessageerror = () => fail(Error('Could not read the music analysis.'));
    signal.addEventListener('abort', abort, { once: true });
    next();
  });
}

/** Headless playback uses the recording clock exclusively. Repeating a frame
 * holds envelopes still. A skipped output tick still advances the onset detector. */
export function createPlayerProbe(
  bins: Uint8Array,
  sensitivity: number,
): (seconds: number) => AudioAnalysisFrame {
  const count = bins.length / PLAYER_AUDIO_BINS;
  if (!Number.isInteger(count) || !count || bins.length > PLAYER_AUDIO_MAX_BYTES)
    throw Error('Invalid player spectrum length.');
  const gain = Number.isFinite(sensitivity) ? sensitivity : 1;
  let state = createAgcOnsetState();
  let tick = -1;
  let frame = EMPTY_AUDIO_ANALYSIS;
  return (seconds) => {
    if (!Number.isFinite(seconds) || seconds < 0 || seconds >= count / PLAYER_AUDIO_HZ) {
      tick = -1;
      frame = EMPTY_AUDIO_ANALYSIS;
    } else {
      const target = Math.min(count - 1, Math.floor(seconds * PLAYER_AUDIO_HZ + 1e-9));
      if (tick < 0 || target < tick || target - tick > PLAYER_AUDIO_HZ) {
        // Rebuild up to four seconds of history on a seek or a loop. Avoid a
        // false attack in a sustained note and bound work even hours into a set.
        state = createAgcOnsetState();
        tick = Math.max(0, target - 4 * PLAYER_AUDIO_HZ) - 1;
      }
      while (tick < target) {
        const start = ++tick * PLAYER_AUDIO_BINS;
        const window = bins.subarray(start, start + PLAYER_AUDIO_BINS);
        frame = analyzeSpectrumBins(window, gain, state, ((tick + 1) * 1000) / PLAYER_AUDIO_HZ);
      }
    }
    return { ...frame, bands5: [...frame.bands5] };
  };
}
