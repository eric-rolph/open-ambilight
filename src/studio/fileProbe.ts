import { analyzeSpectrumBins, createAgcOnsetState, EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import type { AudioAnalysisFrame } from '../types';

// Match Playback in audio.ts. Web Audio uses a periodic Blackman window,
// normalized DFT and smoothed linear magnitude before byte conversion.
// https://www.w3.org/TR/webaudio/#fft-windowing-and-smoothing-over-time
const size = 512;
const half = size / 2;
const fps = 60;
const block = 4 * fps;
const angle = (2 * Math.PI) / size;
const blackman = Float64Array.from(
  { length: size },
  (_, i) => 0.42 - 0.5 * Math.cos(i * angle) + 0.08 * Math.cos(2 * i * angle),
);
const cos = Float64Array.from({ length: half }, (_, i) => Math.cos(i * angle));
const sin = Float64Array.from({ length: half }, (_, i) => -Math.sin(i * angle));
const reverse = Uint16Array.from({ length: size }, (_, i) => {
  let j = 0;
  for (let n = size; n > 1; n >>= 1, i >>= 1) j = (j << 1) | (i & 1);
  return j;
});

function transform(real: Float64Array, imag: Float64Array) {
  // In-place radix-2 FFT. The input already has bit-reversed indices.
  for (let span = 1; span < size; span *= 2) {
    const stride = half / span;
    for (let start = 0; start < size; start += 2 * span) {
      for (let a = start, k = 0; a < start + span; a++, k += stride) {
        const b = a + span;
        const x = cos[k] * real[b] - sin[k] * imag[b];
        const y = sin[k] * real[b] + cos[k] * imag[b];
        real[b] = real[a] - x;
        imag[b] = imag[a] - y;
        real[a] += x;
        imag[a] += y;
      }
    }
  }
}

/** Read local PCM without a transport, output node, clock or whole-song analysis pass.
 * Keep one probe per track/grid. Repeated seeks and before/after comparisons always
 * give the same frame, even if playback or rendering runs at a different frame rate. */
export function fileProbe(
  buffer: AudioBuffer,
  bpm: number,
  offset: number,
  sensitivity: number,
): (seconds: number) => AudioAnalysisFrame {
  const { sampleRate, numberOfChannels, length } = buffer;
  if (!(sampleRate > 0 && numberOfChannels > 0 && length > 0)) throw Error('Choose a decoded recording.');
  const tempo = Number.isFinite(bpm) && bpm > 0 ? bpm : 120;
  const pickup = Number.isFinite(offset) ? offset : 0;
  const gain = Number.isFinite(sensitivity) ? sensitivity : 1;
  const pcm = new Float32Array(size);
  const real = new Float64Array(size);
  const imag = new Float64Array(size);
  const smooth = new Float64Array(half);
  const bins = new Uint8Array(half);
  const mix =
    numberOfChannels === 6
      ? [Math.SQRT1_2, Math.SQRT1_2, 1, 0, 0.5, 0.5]
      : Array<number>(numberOfChannels).fill(1 / numberOfChannels);

  function spectrum(tick: number) {
    const end = Math.min(length, Math.round(((tick + 1) * sampleRate) / fps));
    const start = Math.max(0, end - size);
    const count = end - start;
    real.fill(0);
    imag.fill(0);
    for (let c = 0; c < numberOfChannels; c++) {
      if (!mix[c]) continue;
      // Never retain a channel view that starting a fresh playback node could detach.
      if (buffer.copyFromChannel) buffer.copyFromChannel(pcm, c, start);
      else pcm.set(buffer.getChannelData(c).subarray(start, end));
      for (let i = 0, j = size - count; i < count; i++, j++) {
        real[reverse[j]] += (Number.isFinite(pcm[i]) ? pcm[i] : 0) * mix[c] * blackman[j];
      }
    }
    transform(real, imag);
    for (let i = 0; i < half; i++) {
      const magnitude = Math.sqrt(real[i] * real[i] + imag[i] * imag[i]) / size;
      smooth[i] = (smooth[i] + magnitude) * 0.5;
      bins[i] = smooth[i] <= 1e-5 ? 0 : Math.min(255, ((20 * Math.log10(smooth[i]) + 100) * 255) / 70);
    }
    return bins;
  }

  // Replay a fixed four-second history for each block. This bounds a cold seek
  // independently of track length while preserving onset, AGC and section memory.
  // Cache recent blocks for scrubbing, comparison and repeat executor checks.
  let agc = createAgcOnsetState();
  let anchor = 0;
  let next = 0;
  const cache: AudioAnalysisFrame[] = [];
  const tags = new Int32Array(4 * block).fill(-1);
  function sample(tick: number) {
    const slot = tick % tags.length;
    if (tags[slot] === tick) return cache[slot];
    const first = tick - (tick % block);
    if (first !== anchor || tick < next) {
      anchor = first;
      next = Math.max(0, first - block);
      smooth.fill(0);
      agc = createAgcOnsetState();
    }
    for (; next <= tick; next++) {
      const frame = analyzeSpectrumBins(spectrum(next), gain, agc, ((next + 1) * 1000) / fps);
      if (next >= first) {
        const i = next % tags.length;
        tags[i] = next;
        cache[i] = frame;
      }
    }
    return cache[slot];
  }

  return (seconds) => {
    const time = Number.isFinite(seconds) ? seconds : 0;
    const beat = Math.max(0, ((time - pickup) * tempo) / 60);
    const frame =
      Number.isFinite(seconds) && time >= 0 && time < length / sampleRate
        ? sample(Math.floor(time * fps))
        : EMPTY_AUDIO_ANALYSIS;
    return {
      ...frame,
      bands5: [...frame.bands5],
      bpmEstimate: tempo,
      beatCount: Math.floor(beat),
      beatPhase: beat % 1,
      barBeat: Math.floor(beat) % 4,
      barCount: Math.floor(beat / 4),
    };
  };
}
