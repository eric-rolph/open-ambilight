// Match Playback in audio.ts. Web Audio uses a periodic Blackman window,
// normalized DFT and smoothed linear magnitude before byte conversion.
// https://www.w3.org/TR/webaudio/#fft-windowing-and-smoothing-over-time
export const PLAYER_AUDIO_HZ = 40;
export const PLAYER_AUDIO_BINS = 256;
const half = PLAYER_AUDIO_BINS;
const size = 2 * half;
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

type ChannelCopy = Pick<AudioBuffer, 'copyFromChannel'>;

/** Uses the final 512 samples before end, zero-padded on the left at track start.
 * The returned bytes are reused on the next call. Copy them to retain a frame. */
export function createSpectrum(numberOfChannels: number) {
  const pcm = new Float32Array(size);
  const real = new Float64Array(size);
  const imag = new Float64Array(size);
  const smooth = new Float64Array(half);
  const bins = new Uint8Array(half);
  const mix =
    numberOfChannels === 6
      ? [Math.SQRT1_2, Math.SQRT1_2, 1, 0, 0.5, 0.5]
      : Array<number>(numberOfChannels).fill(1 / numberOfChannels);

  function sample(buffer: ChannelCopy, end: number) {
    const start = Math.max(0, end - size);
    const count = end - start;
    real.fill(0);
    imag.fill(0);
    for (let c = 0; c < numberOfChannels; c++) {
      if (!mix[c]) continue;
      buffer.copyFromChannel(pcm, c, start);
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

  return { sample, reset: () => smooth.fill(0) };
}
