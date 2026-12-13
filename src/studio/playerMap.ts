import type { SongMap } from './songScan';
import { classifySong } from './songStructure';
import { PLAYER_AUDIO_BINS, PLAYER_AUDIO_HZ } from './playerAudioSpectrum';

// One-sided Parseval estimate with the Blackman window's mean square gain.
// The upper byte limit (-30 dB) supplies the reference power.
const scale = 2e-3 / (0.42 ** 2 + (0.5 ** 2 + 0.08 ** 2) / 2);

// Undo the -100 to -30 dB byte mapping before averaging. A clipped bin
// carries a lower bound on power. Zero also covers a completely silent bin.
const power = Float32Array.from({ length: 256 }, (_, b) => (b ? 10 ** (((b - 255) * 7) / 255) : 0));

/** Follow the saved beat grid. The snapshot omits sample rate and phase,
 * so use relative frequency bands and leave pitch analysis to the PCM scan. */
export function playerMap(bins: Uint8Array, duration: number, bpm: number, offset: number): SongMap {
  const width = PLAYER_AUDIO_BINS;
  const frames = bins.length / width;
  if (
    !Number.isInteger(frames) ||
    frames < 1 ||
    bins.length > 128 * 1024 * 1024 ||
    !Number.isFinite(duration) ||
    duration < 1 ||
    Math.abs(frames / PLAYER_AUDIO_HZ - duration) > 0.13 ||
    !(bpm >= 40 && bpm <= 240) ||
    !(offset >= 0 && offset <= 1.5)
  )
    throw Error('Invalid recording analysis or beat grid.');
  // Limit the synchronous scan to 90,000 observations. Short songs keep the
  // full 25 ms resolution. The recording data is read only.
  const stride = Math.ceil(frames / 90000);
  const hz = PLAYER_AUDIO_HZ / stride;
  const n = Math.ceil(frames / stride);
  const energy = new Float32Array(n),
    bass = new Float32Array(n),
    air = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * stride * width;
    const low = 0.5 * power[bins[p]] + power[bins[p + 1]] + 0.4 * power[bins[p + 2]];
    let mid = 0.6 * power[bins[p + 2]],
      high = 0;
    for (let k = 3; k < 32; k++) mid += power[bins[p + k]];
    for (let k = 32; k < width; k++) high += power[bins[p + k]];
    // Approximate relative RMS after the window. The classifier normalizes
    // each band across the recording and applies a floor for quiet tracks.
    bass[i] = low * scale;
    air[i] = high * scale;
    energy[i] = (low + mid + high) * scale;
  }
  return classifySong({ energy, bass, air, duration, hz, hop: 1, spectrumGrid: { bpm, offset } });
}
