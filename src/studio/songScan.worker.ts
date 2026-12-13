import type { Moment, Scene, SongMap } from './songScan';

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const tau = 2 * Math.PI;
const noteWindow = Float64Array.from({ length: 256 }, (_, i) => 0.5 - 0.5 * Math.cos((tau * i) / 255));
type Attack = { i: number; weight: number; kick: number };
type Point = { i: number; scene: Scene; confidence: number; reason: string };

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
    const { n, hz, energy, bass, air, tone, pitch } = this;
    const duration = this.length / this.rate;
    const normalize = (values: Float32Array, floor: number) => {
      for (let i = 0; i < n; i++) values[i] = Math.sqrt(values[i] / this.hop);
      const reference = values.slice().sort()[Math.floor(n * 0.97)];
      const scale = Math.max(floor, reference);
      for (let i = 0; i < n; i++) values[i] = clamp(values[i] / scale);
      return reference;
    };
    const peak = normalize(energy, 0.055);
    const lowPeak = normalize(bass, Math.max(0.035, peak * 0.18));
    const airPeak = normalize(air, Math.max(0.01, peak * 0.05));
    const average = (values: Float32Array) => {
      const sums = new Float64Array(n + 1);
      for (let i = 0; i < n; i++) sums[i + 1] = sums[i] + values[i];
      return (a: number, b: number) => {
        a = Math.max(0, Math.min(n, Math.round(a)));
        b = Math.max(a, Math.min(n, Math.round(b)));
        return (sums[b] - sums[a]) / Math.max(1, b - a);
      };
    };
    const e = average(energy),
      b = average(bass),
      h = average(air),
      tonal = average(tone);
    const attacks: Attack[] = [];
    const punches = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const kick = clamp(b(i, i + 3) - b(i - 7, i));
      const loud = clamp(e(i, i + 2) - e(i - 6, i));
      const high = clamp(h(i, i + 2) - h(i - 5, i));
      const weight = kick * 0.55 + loud * 0.32 + high * 0.13;
      if (weight < 0.075) continue;
      const last = attacks.at(-1);
      if (last && i - last.i < 8) {
        if (last.weight >= weight) continue;
        attacks.pop();
      }
      attacks.push({ i, weight, kick });
    }
    for (const a of attacks) punches[a.i] = a.weight;
    const pulse = average(punches);
    const grid = estimateGrid(attacks, hz);
    const beat = (hz * 60) / grid.bpm;

    // Require both a strong attack and a sustained return of rhythm. Reject single
    // hits, quiet material, the first sound after count-in and arbitrary crescendos.
    const drops: Point[] = [];
    const firstKick = attacks.find((a) => a.kick > 0.24 && a.weight >= 0.2)?.i ?? n;
    if (peak > 0.035 && lowPeak > 0.024 && lowPeak > 0.2 * peak) {
      for (let j = 0; j < attacks.length; j++) {
        const { i, kick, weight } = attacks[j];
        if (i < 6 * beat || i + 3 * beat >= n || kick < 0.34 || weight < 0.29) continue;
        const before = b(i - 4 * beat, i);
        const after = b(i, i + 4 * beat);
        const gap = b(i - beat * 0.8, i);
        const context = e(i - 12 * beat, i - beat);
        const lift = e(i, i + 4 * beat) - e(i - 4 * beat, i);
        if (context < 0.055 || gap > 0.64 * after || after < 0.1) continue;
        // The natural decay between four-on-the-floor beats is not a bass break.
        if (b(i - 1.12 * beat, i - 0.72 * beat) > 1.1 * after && lift < 0.25) continue;
        let repeats = 0;
        for (let k = j + 1; k < attacks.length && attacks[k].i < i + 4.3 * beat; k++) {
          const elapsed = (attacks[k].i - i) / beat;
          if (attacks[k].kick > 0.21 && Math.abs(elapsed - Math.round(elapsed)) < 0.14) repeats++;
        }
        const contrast = (after - before) / Math.max(0.1, after);
        if (repeats < 2 || (contrast < 0.33 && lift < 0.16)) continue;
        // A steady melodic intro followed by the first drum groove can have
        // almost perfect bass contrast. Compare equal, fully observed windows
        // for a rise or roll, or accept a real pause just before the impact.
        const span = Math.min(3 * beat, (i - beat) / 2);
        const edge = i - beat;
        const rise = h(edge - span, edge) - h(edge - 2 * span, edge - span);
        if (i - firstKick < beat && lift < 0.22 && rise < 0.14) {
          const roll = (pulse(edge - span, edge) - pulse(edge - 2 * span, edge - span)) * beat;
          const pre = e(i - 3 * beat, i - beat);
          const hush = e(i - 0.5 * beat, i);
          if (roll < 0.17 && !(pre > 0.07 && hush < pre * 0.68)) continue;
        }
        const rising = i < 10 * beat ? rise : h(i - 4 * beat, i - beat) - h(i - 10 * beat, i - 6 * beat);
        const confidence = clamp(
          0.24 * kick +
            0.31 * contrast +
            0.18 * clamp(lift * 3) +
            0.15 * clamp(repeats / 3) +
            0.12 * clamp(rising * 3),
        );
        if (confidence >= 0.64)
          drops.push({ i, scene: 'drop', confidence, reason: 'Bass returns on a sustained drum attack' });
      }
    }
    drops.sort((a, b) => b.confidence - a.confidence);
    const points: Point[] = [{ i: 0, scene: 'intro', confidence: 1, reason: 'Track start' }];
    const spaced = (i: number, min: number) => points.every((p) => Math.abs(i - p.i) >= min);
    for (const drop of drops) {
      if (points.length >= 54 || !spaced(drop.i, 6 * beat)) continue;
      points.push(drop);
      const i = drop.i;
      const pre = e(i - 3 * beat, i - beat);
      const hush = e(i - 0.5 * beat, i);
      if (hush < Math.max(0.075, pre * 0.68) && pre > 0.07) {
        let start = i - 1;
        while (start > i - 1.5 * beat && energy[start] < pre * 0.7) start--;
        points.push({
          i: Math.round(Math.min(start + 1, i - beat * 0.5)),
          scene: 'suspense',
          confidence: drop.confidence,
          reason: 'Brief release before the bass returns',
        });
      }
      const lift = h(i - 4 * beat, i - beat) - h(i - 10 * beat, i - 6 * beat);
      const roll = pulse(i - 4 * beat, i - beat) - pulse(i - 10 * beat, i - 6 * beat);
      if ((lift > 0.06 || roll * beat > 0.17) && i >= 10 * beat && spaced(i - 8 * beat, 3 * beat))
        points.push({
          i: Math.round(i - 8 * beat),
          scene: 'build',
          confidence: clamp(0.5 + lift + roll * beat),
          reason: lift > 0.06 ? 'Rising high frequencies before the drop' : 'Drum hits accelerate',
        });
    }

    // Locate structural changes on the beat grid. Changes in pitch concentration,
    // percussion density and spectral balance can separate equally loud passages.
    const candidates: Point[] = [];
    const notes = new Float32Array(12);
    for (let x = grid.offset * hz; x < n - 2 * beat; x += beat) {
      if (x < 2 * beat) continue;
      const i = Math.round(x),
        a = i - 4 * beat,
        z = i + 4 * beat;
      const delta = e(i, z) - e(a, i);
      const lowDelta = b(i, z) - b(a, i);
      const highDelta = h(i, z) - h(a, i);
      const attackDelta = (pulse(i, z) - pulse(a, i)) * beat;
      const tuneDelta = tonal(i, z) - tonal(a, i);
      notes.fill(0);
      for (let k = Math.max(0, Math.floor(a)); k < Math.min(n, z); k++)
        notes[pitch[k]] += (k < i ? -1 : 1) * tone[k] * energy[k];
      const melodyChange = notes.reduce((total, v) => total + Math.abs(v), 0) / (8 * beat);
      const novelty =
        Math.abs(delta) * 0.8 +
        Math.abs(lowDelta) * 0.8 +
        Math.abs(highDelta) * 0.48 +
        Math.abs(attackDelta) * 0.28 +
        Math.abs(tuneDelta) * 0.38 +
        0.42 * melodyChange;
      if (novelty < 0.17 || Math.max(e(a, i), e(i, z)) < 0.07) continue;
      const receding = delta + lowDelta < -0.1;
      const build = !receding && highDelta > 0.14 && lowDelta < 0.07 && h(i, z) > 0.25;
      const scene: Scene = receding
        ? i > n * 0.83
          ? 'outro'
          : 'breakdown'
        : build
          ? 'build'
          : i > n * 0.78 && e(i, z) > 0.44
            ? 'finale'
            : 'groove';
      const reason = receding
        ? 'Energy and low frequencies recede'
        : build
          ? 'High frequencies gather'
          : melodyChange > 0.4
            ? 'Melodic motif changes'
            : tuneDelta > 0.1
              ? 'Melody comes forward'
              : attackDelta > 0.13
                ? 'Drum pattern enters'
                : 'Change in musical texture';
      candidates.push({ i, scene, reason, confidence: clamp(0.2 + novelty * 0.74) });
    }
    candidates.sort((a, b) => b.confidence - a.confidence);
    const space = Math.max(4 * beat, n / 115);
    for (const point of candidates) {
      if (points.length >= 86) break;
      if (spaced(point.i, space)) points.push(point);
    }
    // Give sustained sections room to evolve, without inventing a drop on quieter material.
    const stride = Math.max(32, 4 * Math.ceil(n / (4 * 45 * beat))) * beat;
    for (let x = grid.offset * hz + stride / 2; x < n - 4 * beat && points.length < 90; x += stride) {
      if (!spaced(x, 8 * beat) || e(x, x + 4 * beat) < 0.07) continue;
      const melodic = tonal(x, x + 4 * beat) > 0.38;
      points.push({
        i: Math.round(x),
        scene: 'groove',
        confidence: 0.36,
        reason: melodic ? 'Sustained melodic phrase' : 'Continuing rhythmic phrase',
      });
    }

    points.sort((a, b) => a.i - b.i);
    const motifs: number[][] = [];
    const moments = points.map<Moment>(({ i, scene, confidence, reason }, index) => {
      const end = Math.min(points[index + 1]?.i ?? n, i + 8 * beat);
      const energy = e(i, end),
        low = b(i, end),
        brightness = h(i, end);
      const features = [energy, low, brightness, tonal(i, end), clamp(pulse(i, end) * beat)];
      const notes = new Array<number>(12).fill(0);
      let sum = 0;
      for (let k = i; k < end; k++) {
        const mass = tone[k] * this.energy[k];
        notes[pitch[k]] += mass;
        sum += mass;
      }
      features.push(...notes.map((p) => p / Math.max(1, sum)));
      let motif = -1,
        distance = 0.26;
      motifs.forEach((f, m) => {
        let d = 0;
        for (let j = 0; j < f.length; j++) d += (f[j] - features[j]) ** 2 * (j < 5 ? 1 : 0.65);
        if (d < distance) {
          distance = d;
          motif = m;
        }
      });
      if (motif < 0) motif = motifs.push(features) - 1;
      return { time: i / hz, scene, confidence, reason, energy, brightness, bass: low, motif };
    });
    const weights = new Float64Array(12);
    for (let i = 0; i < n; i++) weights[pitch[i]] += tone[i] * energy[i];
    const profile = {
      low: clamp(lowPeak / Math.max(0.05, peak)),
      air: clamp(airPeak / Math.max(0.02, peak)),
      tone: tonal(0, n),
      pitch: weights.indexOf(Math.max(...weights)),
      attacks: clamp(attacks.length / Math.max(1, duration * 5)),
    };
    return { ...grid, duration, moments, profile };
  }
}

/** Weighted inter-onset intervals favor the main pulse over faster subdivisions.
 * Refine locally by phase agreement across the track, including any opening pickup. */
function estimateGrid(attacks: Attack[], hz: number) {
  const kicks = attacks.filter((a) => a.kick > 0.22);
  const hits = kicks.length >= 6 ? kicks : attacks;
  if (hits.length < 3) return { bpm: 120, offset: 0 };
  const hist = new Float64Array(Math.ceil(hz * 5));
  for (let i = 0; i < hits.length; i++) {
    for (let j = i + 1; j < hits.length; j++) {
      const lag = hits[j].i - hits[i].i;
      if (lag >= hist.length) break;
      hist[lag] += hits[i].weight * hits[j].weight;
    }
  }
  let bpm = 120,
    best = 0;
  for (let b = 68; b <= 184; b += 0.1) {
    const period = (60 * hz) / b;
    let value = 0;
    for (let k = 1; k <= 5; k++) {
      const t = k * period;
      for (let lag = Math.round(t) - 4; lag <= Math.round(t) + 4; lag++)
        value += (hist[lag] * Math.exp(-0.26 * (lag - t) ** 2)) / Math.sqrt(k);
    }
    if (value > best) {
      bpm = b;
      best = value;
    }
  }
  const coarse = bpm;
  let strength = 0,
    offset = 0;
  for (let k = -80; k <= 80; k++) {
    const candidate = coarse + k * 0.01;
    const period = 60 / candidate;
    let x = 0,
      y = 0;
    for (let j = 0; j < hits.length; j += Math.max(1, Math.ceil(hits.length / 4096))) {
      const hit = hits[j];
      const angle = (tau * hit.i) / hz / period;
      x += hit.weight * Math.cos(angle);
      y += hit.weight * Math.sin(angle);
    }
    const score = Math.hypot(x, y);
    if (score > strength) {
      strength = score;
      bpm = candidate;
      offset = ((Math.atan2(y, x) / tau + 1) % 1) * period;
    }
  }
  return { bpm: Math.round(bpm * 100) / 100, offset };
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
