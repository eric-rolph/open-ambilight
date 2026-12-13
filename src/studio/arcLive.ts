import type { AudioAnalysisFrame } from '../types';

export type LiveReading = {
  start: number;
  end: number;
  energy: number;
  bass: number;
  air: number;
  attacks: number;
  tone: number;
  rise: number;
  /** Time of the strongest detected attack, in absolute show seconds. */
  peak?: number;
};

const fields = new Set(['start', 'end', 'energy', 'bass', 'air', 'attacks', 'tone', 'rise', 'peak']);
const validSpan = (start: number, end: number) =>
  Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start < end && end <= 86400;

/** Original capture coordinates survive later edits to cue positions. */
export function validateLiveReading(input: unknown): asserts input is LiveReading {
  if (!input || typeof input !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(input)))
    throw Error('Use plain live music measurements.');
  for (const key of Reflect.ownKeys(input)) {
    const field = Object.getOwnPropertyDescriptor(input, key);
    if (typeof key !== 'string' || !fields.has(key) || !field?.enumerable || !('value' in field))
      throw Error('Unexpected live measurement field.');
  }
  const r = input as LiveReading;
  if (!Object.hasOwn(r, 'start') || !Object.hasOwn(r, 'end') || !validSpan(r.start, r.end))
    throw Error('Check the original live measurement interval.');
  for (const key of ['energy', 'bass', 'air', 'attacks', 'tone', 'rise'] as const) {
    const value = r[key];
    if (
      !Object.hasOwn(r, key) ||
      !Number.isInteger(value) ||
      value < (key === 'rise' ? -100 : 0) ||
      value > 100
    )
      throw Error('Check the live music percentages.');
  }
  if (Object.hasOwn(r, 'peak') && !(Number.isFinite(r.peak) && r.peak! >= r.start && r.peak! < r.end))
    throw Error('The live attack must be inside its original interval.');
}

const HZ = 20;
const HISTORY = 7200;
const SIZE = HZ * HISTORY;
const STRIDE = 6;
const at = (n: number) => (n % SIZE) * STRIDE;
const unit = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const percent = (v: number) => Math.round(100 * unit(v));
const onset = (now: number, before: number) => (now >= 0.12 && now > before + 0.06 ? now : 0);
type Meter = { energy: number; bass: number; brightness: number };

/**
 * Two hours of 50 ms summaries, allocated only on first live input. No samples,
 * spectra or note identities enter the ring. Each slot stores one timestamp,
 * mean energy, bass, air, sustained tone and the strongest transient. Give the
 * slot to the attack time so a change on a cue boundary lands in the new cue.
 */
export class LiveArc {
  private data?: Float64Array;
  private begin = 0;
  private next = 0;
  private count = 0;
  private last = -1;
  private clock = -1;
  private kick = 0;
  private snare = 0;
  private hat = 0;
  private lastPitch = -1;
  private sustain = 0;

  reset() {
    this.data = undefined;
    this.begin = this.next = this.count = 0;
    this.clock = this.last = this.lastPitch = -1;
    this.kick = this.snare = this.hat = this.sustain = 0;
  }

  private lowerBound(t: number) {
    let lo = this.begin,
      hi = this.next;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (this.data![at(mid)] < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  push(t: number, a: AudioAnalysisFrame, meter: Meter) {
    if (!Number.isFinite(t) || t < 0 || t >= 86400) return;
    const bin = Math.floor(t * HZ);
    if (t < this.clock) {
      // Remove the partial window too. It may contain later frames even when
      // its strongest transient occurred before the new position.
      this.next = this.lowerBound(bin / HZ);
      this.last = -1;
    }
    this.clock = t;
    if (!a.active) {
      this.lastPitch = -1;
      this.sustain = this.kick = this.snare = this.hat = 0;
      return;
    }
    const data = (this.data ??= new Float64Array(STRIDE * SIZE));
    const gap = t - this.last;
    const adjacent = this.last >= 0 && gap <= 0.2;
    const energy = unit(meter.energy),
      sounding = energy > 0.003;
    const bass = sounding ? unit(meter.bass) : 0;
    const air = sounding ? unit(meter.brightness) : 0;
    const kick = sounding ? unit(a.kickOnset) : 0;
    const snare = sounding ? unit(a.snareOnset) : 0;
    const hat = sounding ? unit(a.hihatOnset) : 0;
    const hit = Math.max(kick, snare, hat);
    // Onset meters hold and decay. Count rising attacks only. A loud sustained
    // note or a quiet period with a lingering held kick is not a new attack.
    const attack = Math.max(
      onset(kick, adjacent ? this.kick : 0),
      onset(snare, adjacent ? this.snare : 0),
      onset(hat, adjacent ? this.hat : 0),
    );
    const pitch = unit(a.dominantPitch);
    this.sustain =
      sounding && adjacent && !attack && Math.abs(pitch - this.lastPitch) < 0.045
        ? Math.min(0.2, this.sustain + gap)
        : 0;
    const tone = this.sustain * 5 * unit(a.mid * 1.8) * (1 - hit);
    this.lastPitch = sounding ? pitch : -1;
    this.kick = kick;
    this.snare = snare;
    this.hat = hat;
    if (bin !== Math.floor(this.last * HZ) || !this.next) {
      while (this.begin < this.next && data[at(this.begin)] <= t - HISTORY) this.begin++;
      if (this.next - this.begin >= SIZE) this.begin++;
      const j = at(this.next++);
      data[j] = t;
      data[j + 5] = 0;
      this.count = 0;
    }
    this.last = t;
    const i = at(this.next - 1),
      n = ++this.count;
    data[i + 1] += (energy - data[i + 1]) / n;
    data[i + 2] += (bass - data[i + 2]) / n;
    data[i + 3] += (air - data[i + 3]) / n;
    data[i + 4] += (tone - data[i + 4]) / n;
    if (attack > data[i + 5]) {
      data[i + 5] = attack;
      data[i] = t;
    }
  }

  read(start: number, end: number): LiveReading | undefined {
    if (!this.data || !validSpan(start, end)) return;
    const a = this.lowerBound(start),
      b = this.lowerBound(end),
      count = b - a;
    if (!count) return;
    let energy = 0,
      bass = 0,
      air = 0,
      tone = 0,
      hits = 0,
      highest = 0,
      peak: number | undefined;
    let early = 0,
      late = 0,
      nEarly = 0,
      nLate = 0;
    let gap = false;
    const third = (end - start) / 3;
    for (let k = a; k < b; k++) {
      const i = at(k),
        t = this.data[i],
        level = this.data[i + 1],
        hit = this.data[i + 5];
      if (k > a && t - this.data[at(k - 1)] > 0.5) gap = true;
      energy += level;
      bass += this.data[i + 2];
      air += this.data[i + 3];
      tone += this.data[i + 4];
      if (hit > 0) hits++;
      if (hit > highest) {
        highest = hit;
        peak = t;
      }
      if (t < start + third) {
        early += level;
        nEarly++;
      }
      if (t >= end - third) {
        late += level;
        nLate++;
      }
    }
    // Only observed windows contribute. No padded zeros for time before
    // capture, missing callbacks, a paused clock or the unplayed tail.
    const rise = !gap && nEarly && nLate ? Math.round(100 * (late / nLate - early / nEarly)) : 0;
    return {
      start,
      end,
      energy: percent(energy / count),
      bass: percent(bass / count),
      air: percent(air / count),
      attacks: percent(hits / (8 * Math.max(0.25, count / HZ))),
      tone: percent(tone / count),
      rise: rise || 0,
      ...(peak === undefined ? {} : { peak }),
    };
  }
}
