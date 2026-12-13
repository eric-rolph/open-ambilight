import { explain } from './arcEvidence';
import type { ArcEvidence } from './arcMusic';

export type ArcSetup = {
  rate: number;
  length: number;
  duration: number;
  bpm: number;
  offset: number;
  times: number[];
};
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const pct = (x: number) => Math.round(100 * clamp(x));
const tau = Math.PI * 2;
const size = 256;
const windowFn = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((tau * i) / (size - 1)));
const cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((tau * i) / size));
const sin = Float64Array.from({ length: size / 2 }, (_, i) => -Math.sin((tau * i) / size));
const reverse = Uint8Array.from({ length: size }, (_, i) => {
  let n = 0;
  for (let b = 0; b < 8; b++) {
    n = n * 2 + (i & 1);
    i >>= 1;
  }
  return n;
});

class Channel {
  dc = 0;
  low = 0;
  low2 = 0;
  bright = 0;
  filter = 0;
  filter2 = 0;
  samples = new Float64Array(size);
}

/** 80 ms Hann spectrum at 3.2 kHz. Sum channel powers, never the voltages:
 * antiphase leads and hard-panned bass must contribute just like mono. */
class Spectrum {
  private re = new Float64Array(size);
  private im = new Float64Array(size);
  private power = new Float64Array(size / 2);
  analyze(channels: Channel[], notes?: Float64Array) {
    const { re, im, power } = this;
    power.fill(0);
    for (const c of channels) {
      im.fill(0);
      for (let i = 0; i < size; i++) re[reverse[i]] = c.samples[i] * windowFn[i];
      for (let half = 1; half < size; half *= 2) {
        const step = size / (half * 2);
        for (let base = 0; base < size; base += 2 * half) {
          for (let j = 0; j < half; j++) {
            const k = j * step,
              i = base + j,
              p = i + half;
            const a = re[p] * cos[k] - im[p] * sin[k],
              b = im[p] * cos[k] + re[p] * sin[k];
            re[p] = re[i] - a;
            im[p] = im[i] - b;
            re[i] += a;
            im[i] += b;
          }
        }
      }
      for (let i = 0; i < power.length; i++) power[i] += re[i] * re[i] + im[i] * im[i];
    }
    let total = 0,
      best = 0;
    for (let i = 2; i < power.length; i++) {
      total += power[i];
      best = Math.max(best, power[i]);
    }
    if (total < 1e-7) return 0;
    const tone = clamp((best / total - 0.08) * 2.9);
    if (notes && tone > 0.1) {
      let pitched = 0;
      for (let i = 9; i < 110; i++) pitched += power[i];
      // Interpolate peaks between bins. Keeping pitch classes (not octave)
      // lets an octave double return under a changed drum arrangement.
      for (let i = 9; i < 110; i++) {
        const a = power[i - 1],
          b = power[i],
          c = power[i + 1];
        if (b < a || b <= c || b < 0.05 * pitched || b < 0.002 * total) continue;
        const bin = i + (0.5 * (a - c)) / (a - 2 * b + c);
        const pitch = 69 + 12 * Math.log2((bin * 12.5) / 440),
          k = Math.floor(pitch);
        const weight = Math.sqrt(b / total) * tone;
        notes[k % 12] += weight * (1 - (pitch - k));
        notes[(k + 1) % 12] += weight * (pitch - k);
      }
    }
    return tone;
  }
}

type Cell = { energy: number; air: number; count: number; hits: number };
class Passage {
  energy = 0;
  bass = 0;
  air = 0;
  tone = 0;
  weight = 0;
  hits = 0;
  envelope = 0;
  peak?: number;
  strength = 0;
  bins: Cell[] = Array.from({ length: 12 }, () => ({ energy: 0, air: 0, count: 0, hits: 0 }));
  notes = Array.from({ length: 16 }, () => new Float64Array(12));
  rhythm = new Float64Array(32);
  beats: number;
  constructor(
    readonly start: number,
    readonly end: number,
    readonly beat: number,
    readonly anchor: number,
  ) {
    this.beats = Math.min(8, Math.floor((end - anchor) / beat + 0.08));
  }
}

function cosine(a: Float64Array, b: Float64Array, n = a.length) {
  let x = 0,
    y = 0,
    dot = 0;
  for (let k = 0; k < n; k++) {
    x += a[k] * a[k];
    y += b[k] * b[k];
    dot += a[k] * b[k];
  }
  return x && y ? dot / Math.sqrt(x * y) : 0;
}

/** Compare the order of half-beat harmonies and sixteenth-note attacks.
 * A static pad, metronome or common four-on-the-floor pulse isn't a hook. */
function likeness(a: Passage, b: Passage) {
  const n = Math.min(a.beats, b.beats);
  if (n < 4) return 0;
  const rhythm = cosine(a.rhythm, b.rhythm, n * 4);
  let seen = 0,
    matched = 0,
    sum = 0,
    changes = 0;
  let first = -1;
  for (let j = 0; j < n * 2; j++) {
    const x = a.notes[j],
      y = b.notes[j];
    if (!x.some(Boolean) || !y.some(Boolean)) continue;
    if (first < 0) first = j;
    else if (cosine(a.notes[first], x) < 0.72 && cosine(b.notes[first], y) < 0.72) changes++;
    const sim = cosine(x, y);
    sum += sim;
    seen++;
    if (sim > 0.68) matched++;
  }
  const bass = Math.abs(Math.sqrt(a.bass / a.energy) - Math.sqrt(b.bass / b.energy));
  const air = Math.abs(Math.sqrt(a.air / a.energy) - Math.sqrt(b.air / b.energy));
  const color = clamp(1 - bass - air);
  if (seen >= n && changes >= 2) {
    if (color < 0.48 && rhythm < 0.7) return 0;
    if (matched < seen * 0.75 || sum < 0.83 * seen) return 0;
    return (0.82 * sum) / seen + 0.1 * color + 0.08 * rhythm;
  }
  if ((seen >= n && sum < 0.85 * seen) || rhythm < 0.94 || color < 0.72) return 0;
  const varied = (row: Passage) => {
    const patterns = new Set<number>();
    let count = 0;
    const cut = Math.max(...row.rhythm.subarray(0, 4 * n)) * 0.12;
    for (let i = 0; i < n; i++) {
      let mask = 0;
      for (let k = 0; k < 4; k++) if (row.rhythm[i * 4 + k] > cut) mask |= 1 << k;
      if (mask) {
        count++;
        patterns.add(mask);
      }
    }
    return count >= n * 0.75 && patterns.size >= 2;
  };
  return varied(a) && varied(b) ? 0.85 * rhythm + 0.15 * color : 0;
}

// Median slope over separated windows: a single bright cymbal at the end,
// a loud downbeat or a very short pause before a drop cannot define a build.
function tension(p: Passage, seconds: number, reference: number) {
  if (seconds < 0.45) return 0;
  const bins = p.bins.filter((w) => w.count);
  function trend(y: number[]) {
    const slopes: number[] = [];
    for (let i = 0; i < y.length; i++)
      for (let j = i + 4; j < y.length; j++) slopes.push(((y[j] - y[i]) * (y.length - 1)) / (j - i));
    slopes.sort((a, b) => a - b);
    return slopes[Math.floor(slopes.length / 2)] ?? 0;
  }
  const body = trend(bins.map((w) => Math.sqrt(w.energy / w.count) / reference));
  const bright = trend(bins.map((w) => Math.sqrt(w.air / w.count) / reference));
  // A few isolated attacks are too sparse to establish a change of pace.
  const pace = p.hits < 10 ? 0 : trend(bins.map((w) => clamp(w.hits / ((seconds / 12) * 8))));
  const value = 0.7 * body + 0.42 * bright + 0.2 * pace;
  return Math.abs(value) < 0.065 ? 0 : Math.round(100 * Math.max(-1, Math.min(1, 1.4 * value)));
}

/** Streaming features use a fixed amount of memory per cue and channel,
 * independent of recording length. All indices during analysis are samples. */
export class ArcAnalyzer {
  private states: Channel[] = [];
  private rows: Passage[];
  private spec = new Spectrum();
  private cursor = 0;
  private index = 0;
  private frameStart = 0;
  private specStart = 0;
  private nextNote = 0;
  private noteIndex = 0;
  private hop: number;
  private raw = 0;
  private full = 0;
  private low = 0;
  private high = 0;
  private prior = 0;
  private priorLow = 0;
  private priorAir = 0;
  private lastHit = -Infinity;
  private lastOnset = 0;
  private lastStrength = 0;
  private onset = -1;
  private scale: number;
  constructor(private setup: ArcSetup) {
    const { times, duration, length, rate, bpm, offset } = setup;
    if (!times.length || times[0] !== 0 || !(duration > 0 && length > 0 && rate >= 3000 && bpm > 0))
      throw Error('Invalid score or recording.');
    const scale = (this.scale = length / duration);
    const beat = (scale * 60) / bpm;
    this.hop = Math.round(rate * 0.01);
    this.rows = times.map((t, i) => {
      const start = Math.ceil(t * scale),
        end = Math.ceil((times[i + 1] ?? duration) * scale);
      const grid = offset * scale + Math.round((start - offset * scale) / beat) * beat;
      const anchor = Math.abs(grid - start) < beat * 0.2 ? grid : start;
      return new Passage(start, Math.min(length, end), beat, anchor);
    });
  }

  push(channels: Float32Array[]) {
    const { rate, length } = this.setup;
    const size = channels[0]?.length;
    if (!size || channels.some((c) => c.length !== size) || this.cursor + size > length)
      throw Error('Invalid audio block.');
    if (!this.states.length) this.states = channels.map(() => new Channel());
    if (channels.length !== this.states.length) throw Error('Channel count changed during analysis.');
    const factor = (hz: number) => 1 - Math.exp((-tau * hz) / rate);
    const dc = factor(18),
      low = factor(155),
      high = factor(2300),
      filter = factor(1150);
    let begin = 0;
    while (begin < size) {
      const p = this.rows[this.index];
      if (this.cursor >= p.end) {
        this.index++;
        continue;
      }
      const stop = Math.min(p.end, this.frameStart + this.hop);
      const count = Math.min(stop - this.cursor, size - begin);
      for (let k = 0; k < channels.length; k++) {
        const channel = channels[k],
          s = this.states[k];
        let next = this.nextNote,
          n = this.noteIndex;
        let raw = 0,
          body = 0,
          bass = 0,
          air = 0;
        for (let j = 0; j < count; j++) {
          const v = channel[begin + j];
          if (!Number.isFinite(v)) throw Error('The music contains invalid PCM samples.');
          const at = this.cursor + j;
          s.dc += dc * (v - s.dc);
          const x = v - s.dc;
          s.low += low * (x - s.low);
          s.low2 += low * (s.low - s.low2);
          s.bright += high * (x - s.bright);
          s.filter += filter * (x - s.filter);
          s.filter2 += filter * (s.filter - s.filter2);
          while (n < 256 && at >= next) {
            s.samples[n++] = s.filter2;
            next += rate / 3200;
          }
          raw += v * v;
          body += x * x;
          bass += s.low2 * s.low2;
          air += (x - s.bright) ** 2;
          if ((this.onset < 0 || at < this.onset) && Math.abs(x) > Math.max(0.002, this.prior * 1.75))
            this.onset = at;
        }
        this.raw += raw;
        this.full += body;
        this.low += bass;
        this.high += air;
        if (k === channels.length - 1) {
          this.nextNote = next;
          this.noteIndex = n;
        }
      }
      begin += count;
      this.cursor += count;
      if (this.cursor === stop) this.frame(p);
    }
  }

  private frame(p: Passage) {
    const rate = this.setup.rate;
    const count = this.cursor - this.frameStart;
    const mid = this.frameStart + count / 2;
    const bin = p.bins[Math.min(11, Math.floor((12 * (mid - p.start)) / (p.end - p.start)))];
    const energy = Math.min(this.raw, this.full) / this.states.length;
    const bass = Math.min(energy, this.low / this.states.length),
      air = Math.min(energy, this.high / this.states.length);
    p.energy += energy;
    p.bass += bass;
    p.air += air;
    bin.energy += energy;
    bin.air += air;
    bin.count += count;
    const level = Math.sqrt(energy / count),
      low = Math.sqrt(bass / count),
      high = Math.sqrt(air / count);
    p.envelope += level * count;
    const strength =
      Math.max(0, level - this.prior * 1.33) +
      0.65 * Math.max(0, low - this.priorLow * 1.4) +
      0.85 * Math.max(0, high - this.priorAir * 1.3);
    if (strength > 0.006 && strength > level * 0.075) {
      const fresh = this.frameStart - this.lastHit >= rate * 0.045;
      const t = this.onset < 0 ? this.frameStart : this.onset;
      if (fresh) {
        p.hits++;
        bin.hits++;
        this.lastHit = this.frameStart;
        this.lastOnset = t;
      }
      if (fresh || strength > this.lastStrength) {
        const slot = Math.round((4 * (t - p.anchor)) / p.beat);
        if (slot >= 0 && slot < 32) p.rhythm[slot] = Math.max(strength, p.rhythm[slot]);
        if (strength > p.strength) {
          p.strength = strength;
          p.peak = Math.max(this.setup.times[this.index], this.lastOnset / this.scale);
        }
        this.lastStrength = strength;
      }
    }
    const memory = Math.exp(-count / (rate * 0.038));
    this.prior = level + (this.prior - level) * memory;
    this.priorLow = low + (this.priorLow - low) * memory;
    this.priorAir = high + (this.priorAir - high) * memory;
    this.raw = this.full = this.low = this.high = 0;
    this.onset = -1;
    this.frameStart = this.cursor;
    if (this.noteIndex === 256 || this.cursor === p.end) {
      if (this.noteIndex >= 112) {
        if (this.noteIndex < 256) for (const state of this.states) state.samples.fill(0, this.noteIndex);
        const k = Math.floor((2 * ((this.specStart + this.cursor) / 2 - p.anchor)) / p.beat);
        const tone = this.spec.analyze(this.states, p.notes[k]);
        const n = this.cursor - this.specStart;
        p.tone += tone * n;
        p.weight += n;
      }
      this.noteIndex = 0;
      this.specStart = this.nextNote = this.cursor;
    }
    if (this.cursor === p.end) this.index++;
  }

  finish(): ArcEvidence[] {
    const { length, rate } = this.setup;
    if (this.cursor !== length) throw Error('Music analysis ended early.');
    const levels = this.rows.map((p) => Math.sqrt(p.energy / Math.max(1, p.end - p.start)));
    // Limit how strongly an extremely short accent can lower the perceived
    // level of all other passages in a full-length song.
    const reference = Math.max(
      0.003,
      ...levels.map((v, i) => v * Math.sqrt(clamp((this.rows[i].end - this.rows[i].start) / (0.3 * rate)))),
    );
    // Correct the high-pass response at Nyquist for low-rate recordings.
    const pole = Math.exp((-tau * 2300) / rate);
    const gain = (1.25 * (1 + pole)) / (2 * pole);
    return this.rows.map((p, i) => {
      if (levels[i] < 0.0001 || p.energy === 0)
        return {
          energy: 0,
          bass: 0,
          air: 0,
          tone: 0,
          attacks: 0,
          rise: 0,
          reason: 'Quiet break. No clear musical activity.',
        };
      const seconds = (p.end - p.start) / rate;
      // Narrow-band ringing from a drum has a pitched spectrum but little
      // sustain. Weight tonal concentration by mean envelope over RMS.
      const sustain = p.envelope / ((p.end - p.start) * levels[i]);
      const e: ArcEvidence = {
        energy: pct((levels[i] / reference) ** 0.8),
        bass: pct(Math.sqrt(p.bass / p.energy)),
        air: pct(gain * Math.sqrt(p.air / p.energy)),
        attacks: pct(p.hits / (8 * Math.max(0.25, seconds))),
        tone: pct((p.tone / Math.max(1, p.weight)) * sustain * sustain),
        rise: tension(p, seconds, reference),
        reason: '',
      };
      if (p.peak !== undefined && p.strength > reference * 0.045) e.peak = p.peak;
      let best = 0.78;
      if (e.energy >= 10)
        for (let j = 0; j < i; j++) {
          if (levels[j] < reference * 0.055) continue;
          const score = likeness(this.rows[j], p);
          if (score > best) {
            best = score;
            e.repeat = j;
          }
        }
      e.reason = explain(e, i ? pct((levels[i - 1] / reference) ** 0.8) : e.energy);
      return e;
    });
  }
}

if (typeof self !== 'undefined' && typeof document === 'undefined') {
  let scan: ArcAnalyzer | undefined;
  self.onmessage = ({ data }) => {
    try {
      scan ??= new ArcAnalyzer(data.setup);
      scan.push(data.channels);
      self.postMessage(data.last ? { evidence: scan.finish() } : { next: true });
    } catch (error) {
      self.postMessage({ error: error instanceof Error ? error.message : 'Music analysis failed.' });
    }
  };
}
