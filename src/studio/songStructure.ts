import type { Moment, Scene, SongMap } from './songScan';
import { measureHits } from './musicHits';

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const tau = 2 * Math.PI;
type Attack = { i: number; weight: number; kick: number };
type Point = { i: number; scene: Scene; confidence: number; reason: string };

type Beat = { note: number; rhythm: number; chroma?: Float32Array };
type Phrase = Beat[];

/** A compact beat sequence instead of a bag of notes. Prefer the sustained
 * part of each beat over its drum transient. Retain a sixteenth-note attack
 * pattern for percussive passages that lack reliable pitch evidence. */
function beatSequence(
  origin: number,
  beat: number,
  energy: Float32Array,
  pitch: Float32Array,
  tone: Float32Array,
  attacks: Attack[],
): Beat[] {
  const beats: Beat[] = [];
  const notes = new Float64Array(12);
  for (let x = origin; x + beat * 0.9 <= energy.length; x += beat) {
    notes.fill(0);
    const from = Math.max(0, Math.round(x + 0.14 * beat)),
      to = Math.round(x + 0.9 * beat);
    let sum = 0,
      best = 0,
      note = -1;
    for (let j = from; j < to; j++) {
      const mass = energy[j] * tone[j];
      const level = (notes[pitch[j]] += mass);
      sum += mass;
      if (level > best) {
        best = level;
        note = pitch[j];
      }
    }
    // No stable note when broadband energy, ambiguous chords or silence
    // dominate. A kick's decaying overtones alone should not form a hook.
    if (best < 0.045 * (to - from) || best < 0.61 * sum) note = -1;
    // Keep a normalized pitch-class profile when several overlapping
    // voices obscure the dominant note. A new accent or octave doubling
    // should not turn a returning melody into a different drum figure.
    const norm = best >= 0.045 * (to - from) ? Math.hypot(...notes) : 0;
    const chroma = norm ? Float32Array.from(notes, (v) => v / norm) : undefined;
    beats.push({ note, rhythm: 0, chroma });
  }
  for (const hit of attacks) {
    if (hit.weight < 0.115) continue;
    const k = Math.round(((hit.i - origin) * 4) / beat);
    const cell = beats[Math.floor(k / 4)];
    if (cell) cell.rhythm |= 1 << ((k % 4) + (hit.kick > 0.21 ? 4 : 0));
  }
  return beats;
}

/** Evidence for a new loop requires two settled repetitions on each side
 * of its entrance. This rejects fills, isolated notes and ordinary motion
 * within a phrase. It does not create a drop or override a measured attack. */
function loopChanges(beats: Beat[], origin: number, beat: number): Point[] {
  const changes: Point[] = [];
  for (const key of ['note', 'rhythm'] as const) {
    for (const span of [4, 8]) {
      const mismatch = (a: number, b: number) => {
        let count = 0;
        for (let j = 0; j < span; j++) {
          const x = beats[a + j][key],
            y = beats[b + j][key];
          if (x < 0 || y < 0) return -1;
          if (x !== y) count++;
        }
        return count;
      };
      for (let i = 2 * span; i + 2 * span <= beats.length; i++) {
        if (mismatch(i - 2 * span, i - span) !== 0 || mismatch(i, i + span) !== 0) continue;
        const distance = mismatch(i - span, i);
        if (distance < span * 0.5) continue;
        if (key === 'rhythm') {
          // A drum part disappearing is a break, not a new drum loop.
          let before = 0,
            after = 0;
          for (let j = 0; j < span; j++) {
            if (beats[i - span + j].rhythm) before++;
            if (beats[i + j].rhythm) after++;
          }
          if (Math.min(before, after) < span / 2) continue;
        }
        // A shared opening note can leave several equally plausible
        // offsets. Prefer a bar line when the beat grid supports it.
        const bar = i % 4 === 0;
        changes.push({
          i: Math.round(origin + beat * i),
          scene: 'groove',
          reason: key === 'note' ? 'Recurring melody changes' : 'Repeated drum figure changes',
          confidence: 0.56 + (0.2 * distance) / span + (bar ? 0.05 : 0),
        });
      }
    }
  }
  return changes;
}

function similarity(a: Float32Array, b: Float32Array) {
  let dot = 0;
  for (let i = 0; i < 12; i++) dot += a[i] * b[i];
  return dot;
}

function hasMelody(phrase: Phrase, length: number) {
  let first: Float32Array | undefined,
    count = 0,
    movement = false;
  for (let i = 0; i < length; i++) {
    const profile = phrase[i].chroma;
    if (!profile) continue;
    count++;
    first ??= profile;
    if (similarity(first, profile) < 0.72) movement = true;
  }
  return movement && count >= length * 0.75;
}

/** A pitch-led hook can return with a louder rhythm underneath. Require
 * precision across notes and enough variation in a drums-only figure to
 * avoid labelling a metronome as a sequence of hooks. */
function phraseAt(beats: Beat[], start: number, available: number): Phrase | undefined {
  const size = Math.min(8, beats.length - start, Math.floor(available + 0.08));
  if (start < 0 || size < 4) return;
  const phrase = beats.slice(start, start + size);
  if (hasMelody(phrase, size)) return phrase;
  const pitched = phrase.filter((v) => v.note >= 0);
  if (pitched.length >= 0.75 * size && new Set(pitched.map((v) => v.note)).size > 1) return phrase;
  if (new Set(phrase.map((v) => v.rhythm)).size > 1 && phrase.filter((v) => v.rhythm).length >= size / 2)
    return phrase.map((v) => ({ note: -1, rhythm: v.rhythm }));
  if (pitched.length >= 0.75 * size) return phrase;
}

function samePhrase(a: Phrase, b: Phrase) {
  const length = Math.min(a.length, b.length);
  if (hasMelody(a, length) && hasMelody(b, length)) {
    let sum = 0,
      match = 0,
      observed = 0;
    for (let i = 0; i < length; i++) {
      const x = a[i].chroma,
        y = b[i].chroma;
      if (!x || !y) continue;
      const s = similarity(x, y);
      sum += s;
      if (s >= 0.7) match++;
      observed++;
    }
    // Preserve order. Sharing a chord or the same collection of notes
    // is weak evidence when the accents land on different beats.
    return match >= length * 0.75 && sum >= 0.9 * observed;
  }
  const melodic = a.some((x) => x.note >= 0);
  if (melodic !== b.some((x) => x.note >= 0)) return false;
  const n = Math.min(a.length, b.length);
  let matches = 0;
  for (let j = 0; j < n; j++)
    if (melodic ? a[j].note >= 0 && a[j].note === b[j].note : a[j].rhythm === b[j].rhythm) matches++;
  return matches >= n * 0.875;
}

type Envelopes = {
  hz: number;
  duration: number;
  hop: number;
  energy: Float32Array;
  bass: Float32Array;
  air: Float32Array;
  tone?: Float32Array;
  pitch?: Float32Array;
  spectrumGrid?: { bpm: number; offset: number };
};

/** Classify measured envelopes in place. A player spectrum carries the original
 * beat grid, but has no PCM pitch observations. Rhythm remains available. */
export function classifySong(input: Envelopes): SongMap {
  const { energy: levels, bass, air, hz, duration, hop, spectrumGrid } = input;
  const n = levels.length;
  const pitch = input.pitch ?? new Float32Array(n);
  const tone = input.tone ?? new Float32Array(n);
  const normalize = (values: Float32Array, floor: number) => {
    for (let i = 0; i < n; i++) values[i] = Math.sqrt(values[i] / hop);
    const reference = values.slice().sort()[Math.floor(n * 0.97)];
    const scale = Math.max(floor, reference);
    for (let i = 0; i < n; i++) values[i] = clamp(values[i] / scale);
    return reference;
  };
  const peak = normalize(levels, 0.055);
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
  const e = average(levels),
    b = average(bass),
    h = average(air),
    tonal = average(tone);
  const attacks: Attack[] = [];
  const punches = new Float32Array(n);
  // The PCM worker measures 10 ms slices. Retain the same windows for
  // 25 ms snapshots, using a whole frame for each side of an attack.
  const ticks = (ms: number) => (spectrumGrid ? Math.max(1, Math.round((hz * ms) / 1000)) : ms / 10);
  const beforeBass = ticks(70),
    beforeLevel = ticks(60),
    beforeAir = ticks(50);
  const afterBass = ticks(30),
    afterLevel = ticks(20),
    spacing = ticks(80);
  for (let i = 0; i < n; i++) {
    const kick = clamp(b(i, i + afterBass) - b(i - beforeBass, i));
    const loud = clamp(e(i, i + afterLevel) - e(i - beforeLevel, i));
    const high = clamp(h(i, i + afterLevel) - h(i - beforeAir, i));
    const weight = kick * 0.55 + loud * 0.32 + high * 0.13;
    if (weight < 0.075) continue;
    const last = attacks.at(-1);
    if (last && i - last.i < spacing) {
      if (last.weight >= weight) continue;
      attacks.pop();
    }
    attacks.push({ i, weight, kick });
  }
  for (const a of attacks) punches[a.i] = a.weight;
  const pulse = average(punches);
  const grid = spectrumGrid ?? estimateGrid(attacks, hz);
  const beat = (hz * 60) / grid.bpm;
  // Near zero, rounding of a detected attack can put the estimated
  // phase just below a full beat. Include that first audible beat.
  const origin = grid.offset * hz - (grid.offset * hz > beat * 0.95 ? beat : 0);
  // Long, decimated recordings cannot resolve sixteenth-note patterns.
  const beats =
    spectrumGrid && (beat < 8 || n / beat > 4096 || !attacks.length)
      ? []
      : beatSequence(origin, beat, levels, pitch, tone, attacks);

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
      // A clipped spectrum may hide individual kicks in a sustained bass
      // line. Require a separate build, a real pause and three strong beats
      // before accepting a return without evidence of repeated transients.
      if (spectrumGrid && i >= 10 * beat && kick > 0.65 && lowPeak > 0.06) {
        const rise = h(i - 4 * beat, i - beat) - h(i - 10 * beat, i - 6 * beat);
        const hush = e(i - 0.5 * beat, i);
        const sustain = [0, 1, 2].every((k) => b(i + k * beat, i + (k + 1) * beat) > 0.7);
        if (rise > 0.12 && hush < 0.45 * e(i - 3 * beat, i - beat) && sustain) {
          drops.push({
            i,
            scene: 'drop',
            confidence: 0.79,
            reason: 'A high build falls quiet before a sustained bass return',
          });
          continue;
        }
      }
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
      while (start > i - 1.5 * beat && levels[start] < pre * 0.7) start--;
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
  const step = spectrumGrid ? beat * Math.ceil(n / (beat * 4096)) : beat;
  for (let x = grid.offset * hz; x < n - 2 * beat; x += step) {
    if (x < 2 * beat) continue;
    const i = Math.round(x),
      a = i - 4 * beat,
      z = i + 4 * beat;
    const delta = e(i, z) - e(a, i);
    const lowDelta = b(i, z) - b(a, i);
    const highDelta = h(i, z) - h(a, i);
    const attackDelta = (pulse(i, z) - pulse(a, i)) * beat;
    const tuneDelta = tonal(i, z) - tonal(a, i);
    let melodyChange = 0;
    if (!spectrumGrid) {
      notes.fill(0);
      for (let k = Math.max(0, Math.floor(a)); k < Math.min(n, z); k++)
        notes[pitch[k]] += (k < i ? -1 : 1) * tone[k] * levels[k];
      melodyChange = notes.reduce((total, v) => total + Math.abs(v), 0) / (8 * beat);
    }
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
        : !drops.length && i > n * 0.78 && e(i, z) > 0.44 && delta > 0.2 && attackDelta > 0.12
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
  for (const point of loopChanges(beats, origin, beat)) {
    const i = point.i;
    if (Math.min(e(i - 4 * beat, i), e(i, i + 4 * beat)) < 0.07) continue;
    // Give a clear change in level or bass to the structural classifier.
    const change = e(i, i + 4 * beat) - e(i - 4 * beat, i) + b(i, i + 4 * beat) - b(i - 4 * beat, i);
    if (Math.abs(change) <= 0.1) candidates.push(point);
  }
  candidates.sort((a, b) => b.confidence - a.confidence || a.i - b.i);
  const space = Math.max(4 * beat, n / 115);
  for (const point of candidates) {
    if (points.length >= 86) break;
    if (spaced(point.i, space)) points.push(point);
  }
  // Give sustained sections room to evolve, without inventing a drop on quieter material.
  const stride = Math.max(32, 4 * Math.ceil(n / (4 * 45 * beat))) * beat;
  for (let x = origin + stride / 2; x < n - 4 * beat && points.length < 90; x += stride) {
    if (!spaced(x, 8 * beat) || e(x, x + 4 * beat) < 0.07) continue;
    const melodic = tonal(x, x + 4 * beat) > 0.38;
    points.push({
      i: Math.round(x),
      scene: 'groove',
      confidence: 0.36,
      reason: melodic
        ? 'Sustained melodic phrase'
        : spectrumGrid && !beats.length
          ? 'Sustained level'
          : 'Continuing rhythmic phrase',
    });
  }

  points.sort((a, b) => a.i - b.i);
  const motifs: number[][] = [];
  const sequences: (Phrase | undefined)[] = [];
  const moments = points.map<Moment>(({ i, scene, confidence, reason }, index) => {
    const end = Math.min(points[index + 1]?.i ?? n, i + 8 * beat);
    const energy = e(i, end),
      low = b(i, end),
      brightness = h(i, end);
    const features = [energy, low, brightness, tonal(i, end), clamp(pulse(i, end) * beat)];
    const notes = new Array<number>(12).fill(0);
    let sum = 0;
    for (let k = i; k < end; k++) {
      const mass = tone[k] * levels[k];
      notes[pitch[k]] += mass;
      sum += mass;
    }
    features.push(...notes.map((p) => p / Math.max(1, sum)));
    const start = Math.max(0, Math.round((i - origin) / beat));
    const phrase = phraseAt(beats, start, (end - origin) / beat - start);
    let motif = -1,
      distance = 0.26;
    motifs.forEach((f, m) => {
      if (phrase || sequences[m]) {
        if (motif < 0 && phrase && sequences[m] && samePhrase(phrase, sequences[m])) motif = m;
        return;
      }
      let d = 0;
      for (let j = 0; j < f.length; j++) d += (f[j] - features[j]) ** 2 * (j < 5 ? 1 : 0.65);
      if (d < distance) {
        distance = d;
        motif = m;
      }
    });
    if (motif < 0) {
      motif = motifs.push(features) - 1;
      sequences.push(phrase);
    }
    return {
      time: i / hz,
      scene,
      confidence,
      reason,
      energy,
      brightness,
      bass: low,
      motif,
      ...(phrase ? { phrase: motif } : {}),
    };
  });
  const hits = measureHits(hz, levels, bass, air);
  if (spectrumGrid) return { ...grid, duration, moments, hits };
  const weights = new Float64Array(12);
  for (let i = 0; i < n; i++) weights[pitch[i]] += tone[i] * levels[i];
  const profile = {
    low: clamp(lowPeak / Math.max(0.05, peak)),
    air: clamp(airPeak / Math.max(0.02, peak)),
    tone: tonal(0, n),
    pitch: weights.indexOf(Math.max(...weights)),
    attacks: clamp(attacks.length / Math.max(1, duration * 5)),
  };
  return { ...grid, duration, moments, profile, hits };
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
  // At high tempos the histogram can favor every other kick when the
  // real interval lands between two 10 ms bins. Verify a faster pulse
  // against consecutive low-frequency attacks before refining the phase.
  if (kicks.length >= 8 && bpm * 2 <= 184.1) {
    const half = (30 * hz) / bpm;
    let steady = 0;
    for (let i = 1; i < kicks.length; i++)
      if (Math.abs((kicks[i].i - kicks[i - 1].i) / half - 1) < 0.1) steady++;
    if (steady >= 0.75 * (kicks.length - 1)) bpm *= 2;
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
