import { sampleFocusPath, validateFocusPath, type FocusKey, type FocusPath } from './focusPath';
import type { Point } from './heads';
import type { Track } from './followMath';
import type { Coverage, Focus } from './followRoute';
import type { Venue } from './model';

export interface PathTake {
  path: FocusPath;
  maxError: number;
}

/** Missing members change the centre of a group, even while the light still
 * covers part of it. Never record the tracker’s hold, fade or a reduced group. */
export function recordPoint(
  mode: Coverage,
  manual: boolean,
  selected: number[],
  tracks: Track[],
  targets: Focus[],
): Point | undefined {
  const t = targets[0];
  if (!t || targets.length !== 1 || !(t.gain > 0)) return;
  if (manual) return t.ids.length === 1 && t.ids[0] === 0 ? t.point : undefined;
  if (mode === 'split' || !selected.length || t.ids.length !== selected.length) return;
  if (!selected.every((id, i) => t.ids[i] === id && tracks.some((q) => q.id === id && q.status === 'active')))
    return;
  return t.point;
}

// Filter high frequency hand/vision noise in a short symmetric window.
// Endpoints and sample times remain exact, including deliberate stillness.
function smooth(raw: FocusKey[]): FocusKey[] {
  return raw.map((p, i) => {
    if (!i || i === raw.length - 1) return p;
    let x = p.x,
      depth = p.depth,
      y = p.y,
      weight = 1;
    for (const step of [-1, 1]) {
      for (let j = i + step; raw[j]; j += step) {
        const q = raw[j];
        const w = 1 - Math.abs(q.time - p.time) / 0.115;
        if (w <= 0) break;
        weight += w;
        x += w * q.x;
        y += w * q.y;
        depth += w * q.depth;
      }
    }
    return {
      ...p,
      x: Math.min(1, x / weight),
      y: Math.min(1, y / weight),
      depth: Math.min(1, depth / weight),
    };
  });
}

/** Keep the worst error at the original time, rather than the point
 * furthest from a geometric line. A performer can wait mid-crossing. */
function reduce(raw: FocusKey[], v: Venue): PathTake {
  const samples = smooth(raw);
  function error(a: Point, b: Point) {
    return (
      ((a.x - b.x) * v.width) ** 2 + ((a.y - b.y) * v.height) ** 2 + ((a.depth - b.depth) * v.depth) ** 2
    );
  }
  const keys = [samples[0], samples[samples.length - 1]];
  const path = { active: true, keys };
  const positions = [0, samples.length - 1];
  function segment(i: number) {
    let high = 0,
      at = -1;
    for (let j = positions[i] + 1; j < positions[i + 1]; j++) {
      const p = samples[j];
      const d = error(p, sampleFocusPath(path, p.time));
      if (d > high) {
        high = d;
        at = j;
      }
    }
    return { high, at };
  }
  const spans = [segment(0)];
  while (keys.length < 128) {
    let i = 0;
    for (let j = 1; j < spans.length; j++) if (spans[j].high > spans[i].high) i = j;
    const { high, at } = spans[i];
    if (high <= 0.035 ** 2 || at < 0) break;
    keys.splice(i + 1, 0, samples[at]);
    positions.splice(i + 1, 0, at);
    // Only the two new spans and their immediate neighbours change
    // tangents with shape-preserving cubic interpolation.
    spans.splice(i, 1, segment(i), segment(i + 1));
    if (i > 0) spans[i - 1] = segment(i - 1);
    if (i + 2 < spans.length) spans[i + 2] = segment(i + 2);
  }
  validateFocusPath(path);
  let worst = 0;
  for (const p of raw) worst = Math.max(worst, error(p, sampleFocusPath(path, p.time)));
  return { path, maxError: Math.sqrt(worst) };
}

export class FollowCapture {
  private readonly raw: FocusKey[] = [];
  private last!: FocusKey; // Initialized by the first validated sample in the constructor.
  constructor(
    private readonly venue: Venue,
    private readonly start: number,
    point: Point,
  ) {
    this.add(start, point);
  }

  get duration() {
    return this.last.time;
  }

  /** Seconds on the source clock. Call only for fresh observations. */
  add(at: number, point: Point) {
    const elapsed = at - this.start;
    const time = Math.round(elapsed * 1000) / 1000;
    if (!Number.isFinite(elapsed) || time < (this.last?.time ?? 0) || time > 3600)
      throw Error('Source clock changed or reached one hour.');
    if (this.last && time - this.last.time > 0.25) throw Error('Gap in the recording.');
    const { x, depth, y } = point;
    if (![x, depth, y].every((n) => n >= 0 && n <= 1 && Number.isFinite(n)))
      throw Error('Target left the stage.');
    const key: FocusKey = { x, y, depth, time, curve: 'smooth' };
    this.last = key;
    // Cap storage independently of display refresh. Keep the final
    // observation for an exact stop between sampling ticks.
    if (!this.raw.length || time - this.raw[this.raw.length - 1].time >= 0.033) this.raw.push(key);
  }

  finish(): PathTake {
    if (this.duration < 0.25) throw Error('Record at least a quarter second of movement.');
    const raw = this.raw.slice();
    if (this.last.time - raw[raw.length - 1].time < 0.011) raw.pop();
    raw.push(this.last);
    return reduce(raw, this.venue);
  }
}

export function pathJSON(take: PathTake) {
  return JSON.stringify({ format: 'open-ambilight/focus-path/1', path: take.path }, null, 2);
}
