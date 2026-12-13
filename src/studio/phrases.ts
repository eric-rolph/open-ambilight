import type { Cue } from './model';

interface Boundary {
  beat: number;
  strength: number;
  rising: boolean;
}

/** Compare adjacent two-beat energy windows, then check that the change persists
 * in the next pair. An isolated drum hit changes only one pair. */
function boundaries(peaks: Float32Array, beats: number): Boundary[] {
  const n = peaks.length;
  if (n < 16 || beats < 8) return [];
  const sum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const value = Number.isFinite(peaks[i]) ? Math.min(1, Math.abs(peaks[i])) : 0;
    sum[i + 1] = sum[i] + value * value;
  }
  const width = Math.max(2, Math.round((2 * n) / beats));
  const rms = (start: number) => Math.sqrt((sum[start + width] - sum[start]) / width);
  const strength = new Float64Array(n);
  for (let i = 2 * width; i <= n - 2 * width; i++) {
    const near = rms(i) - rms(i - width);
    const far = rms(i + width) - rms(i - 2 * width);
    strength[i] = Math.sqrt(Math.max(0, near * far));
  }

  const changes: Boundary[] = [];
  for (let i = 1; i < n - 1; i++) {
    // Snap the strongest point of the transition, never each point on its slopes.
    if (strength[i] >= 0.055 && strength[i] > strength[i - 1] && strength[i] >= strength[i + 1]) {
      changes.push({ beat: Math.round((i * beats) / n), strength: strength[i], rising: rms(i) > rms(i - width) });
    }
  }
  return changes;
}

// The director gives its accents a short fade. Reserve a sustained lift for
// each one before fitting the slower intervening looks into the remaining space.
function fitAccents(cues: Cue[], anchors: number[], changes: Boundary[], end: number) {
  const pinned = new Map<number, number>([[0, 0]]);
  let last = 0;
  for (let i = 1; i < cues.length; i++) {
    if (cues[i].fade <= 0 || cues[i].fade > 0.25) continue;
    const target = anchors[i];
    const reach = Math.min(end / 5, target - anchors[i - 1] + 4);
    const left = Math.max(pinned.get(last)! + i - last, target - reach);
    const right = (target + (anchors[i + 1] ?? end)) / 2;
    let best = 0;
    for (const change of changes) {
      if (!change.rising || change.beat < left || change.beat > right || change.strength < 0.1) continue;
      const score = change.strength * Math.exp((-2 * Math.abs(change.beat - target)) / reach);
      if (score > best) {
        best = score;
        last = i;
        pinned.set(i, change.beat);
      }
    }
  }
  if (pinned.size === 1) return pinned;
  pinned.set(cues.length, end);
  const original = [...anchors, end];
  let start = 0;
  for (const [index, beat] of pinned) {
    for (let i = start + 1; i <= index; i++) {
      const fraction = (original[i] - original[start]) / (original[index] - original[start]);
      const value = Math.round(anchors[start] + fraction * (beat - anchors[start]));
      anchors[i] = Math.min(beat - (index - i), Math.max(anchors[i - 1] + 1, value));
    }
    start = index;
  }
  return pinned;
}

/** Suggest timings on a constant tempo grid anchored at zero. The authored look,
 * fade, focus, identifiers and stack order stay intact, even for very short clips. */
export function arrangeToMusic(cues: Cue[], peaks: Float32Array, duration: number, bpm: number): Cue[] {
  const result = structuredClone(cues);
  if (!result.length) return result;
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Choose a positive track duration.');

  result[0].time = 0;
  const period = 60 / (bpm >= 40 && bpm <= 240 ? bpm : 120);
  const beats = duration / period;
  const whole = Math.floor(beats + 1e-9);
  const fits = whole >= result.length;
  const gap = fits ? period : Math.min(0.08, duration / result.length);
  const anchors = [0];
  for (let i = 1; i < result.length; i++) {
    const last = fits ? whole - (result.length - i) : duration - (result.length - i) * gap;
    const original = Number.isFinite(result[i].time) ? result[i].time : (duration * i) / result.length;
    const target = fits ? Math.round(original / period) : original;
    anchors.push(Math.min(last, Math.max(anchors[i - 1] + (fits ? 1 : gap), target)));
  }

  const changes = fits ? boundaries(peaks, beats) : [];
  const pinned = fitAccents(result, anchors, changes, whole);
  for (let i = 1; i < result.length; i++) {
    if (!fits) {
      result[i].time = anchors[i];
      continue;
    }
    const target = anchors[i];
    // Divide the song at the midpoints between planned cues. Each beat can belong
    // to only one look, so two cues cannot collapse onto the same chorus.
    const left = Math.floor((anchors[i - 1] + target) / 2) + 1;
    const right = Math.floor((target + (anchors[i + 1] ?? whole)) / 2);
    let chosen = target,
      best = 0;
    for (const change of pinned.has(i) ? [] : changes) {
      if (change.beat < left || change.beat > right) continue;
      const distance = Math.abs(change.beat - target);
      const radius = change.beat < target ? target - left : right - target;
      const score = change.strength - (0.09 * distance) / Math.max(1, radius);
      if (score > best) {
        best = score;
        chosen = change.beat;
      }
    }
    result[i].time = chosen * period;
  }
  return result;
}
