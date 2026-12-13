import type { SongMap } from './songScan';
import { classifySong } from './songStructure';

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const tau = 2 * Math.PI;
const noteWindow = Float64Array.from({ length: 256 }, (_, i) => 0.5 - 0.5 * Math.cos((tau * i) / 255));

// One pass over the source. Only compact 10 ms envelopes and a tonal sketch survive each chunk.
export class SongAnalyzer {
  private readonly hop: number;
  private readonly hz: number;
  private readonly n: number;
  private readonly energy: Float32Array;
  private readonly bass: Float32Array;
  private readonly air: Float32Array;
  private readonly pitch: Float32Array;
  private readonly tone: Float32Array;
  private readonly noteCoefficients: Float64Array;
  private window = new Float64Array(256);
  private cursor = 0;
  private dc = 0;
  private low = 0;
  private low2 = 0;
  private mid = 0;
  private mid2 = 0;
  private smooth = 0;

  constructor(
    private readonly rate: number,
    private readonly length: number,
  ) {
    this.hop = Math.round(rate / 100);
    this.hz = rate / this.hop;
    this.n = Math.ceil(length / this.hop);
    this.energy = new Float32Array(this.n);
    this.bass = new Float32Array(this.n);
    this.air = new Float32Array(this.n);
    this.pitch = new Float32Array(this.n);
    this.tone = new Float32Array(this.n);
    // Three octaves, starting on C3. 32 decimated samples per envelope frame.
    this.noteCoefficients = Float64Array.from(
      { length: 36 },
      (_, k) => 2 * Math.cos((tau * 130.8128 * 2 ** (k / 12)) / (32 * this.hz)),
    );
  }

  private harmony(frame: number) {
    for (let j = 0; j < 256; j++) this.window[j] *= noteWindow[j];
    let best = 0,
      sum = 0,
      pitch = 0;
    // Goertzel energy at the note frequencies. A tonal passage concentrates power
    // in a few bins while drums and broadband noise distribute it more evenly.
    for (let k = 0; k < this.noteCoefficients.length; k++) {
      const c = this.noteCoefficients[k];
      let x = 0,
        y = 0;
      for (let j = 0; j < 256; j++) {
        const v = this.window[j] + c * x - y;
        y = x;
        x = v;
      }
      const p = x * x + y * y - c * x * y;
      sum += p;
      if (p > best) {
        best = p;
        pitch = k % 12;
      }
    }
    const tone = sum < 0.0001 ? 0 : clamp((best / sum - 0.1) * 2.2);
    this.pitch.fill(pitch, frame - 7, frame + 1);
    this.tone.fill(tone, frame - 7, frame + 1);
  }

  push(left: Float32Array, right?: Float32Array) {
    const coefficient = (hz: number) => 1 - Math.exp((-tau * hz) / this.rate);
    const dc = coefficient(22),
      low = coefficient(145),
      mid = coefficient(1300),
      smooth = coefficient(3000);
    // Avoid cancelling anti-phase stereo recordings in the analysis downmix.
    let cross = 0;
    if (right) for (let j = 0; j < left.length; j += 8) cross += left[j] * right[j];
    const sign = cross < 0 ? -1 : 1;
    for (let j = 0; j < left.length; j++, this.cursor++) {
      const sample = right ? (left[j] + sign * right[j]) * 0.5 : left[j];
      if (!Number.isFinite(sample)) throw Error('The music file contains invalid PCM data.');
      this.dc += dc * (sample - this.dc);
      const x = sample - this.dc;
      this.low += low * (x - this.low);
      this.low2 += low * (this.low - this.low2);
      this.mid += mid * (x - this.mid);
      this.mid2 += mid * (this.mid - this.mid2);
      this.smooth += smooth * (x - this.smooth);
      const i = Math.floor(this.cursor / this.hop);
      this.energy[i] += x * x;
      this.bass[i] += this.low2 * this.low2;
      this.air[i] += (x - this.smooth) ** 2;
      const within = this.cursor % this.hop;
      const sub = Math.floor((within * 32) / this.hop);
      this.window[(i % 8) * 32 + sub] = this.mid2 - this.low2;
      if (within === this.hop - 1 && i % 8 === 7) this.harmony(i);
    }
  }

  finish(): SongMap {
    if (this.cursor !== this.length) throw Error('Incomplete PCM data.');
    const { hz, hop, energy, bass, air, pitch, tone } = this;
    const duration = this.length / this.rate;
    return classifySong({ hz, hop, energy, bass, air, pitch, tone, duration });
  }
}

if (typeof self !== 'undefined' && typeof document === 'undefined') {
  let analyzer: SongAnalyzer | undefined;
  self.onmessage = ({ data }) => {
    try {
      analyzer ??= new SongAnalyzer(data.sampleRate, data.length);
      analyzer.push(data.channels[0], data.channels[1]);
      self.postMessage(data.last ? { map: analyzer.finish() } : { next: true });
    } catch (error) {
      self.postMessage({
        error: error instanceof Error ? error.message : 'Could not analyze this music file.',
      });
    }
  };
}
