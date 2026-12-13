import { compareVisual, type Sample, type Visual } from './referenceMetrics';

type Change = { index: number; cut: boolean; confidence: number; reason: string };
const unit = (n: number) => Math.max(0, Math.min(1, n));
const cutThreshold = 0.6;
const settle = 0.1 - 1e-8;

// Normalize the 6 × 4 luma pattern and its 38 signed neighbor differences.
// Both are invariant to uniform gain and black-level offsets. The gradient
// direction in Visual is an axis, so 89° and −89° are nearly identical.
function pattern(v: Visual) {
  const mean = v.grid.reduce((a, b) => a + b, 0) / v.grid.length;
  const cells = v.grid.map((c) => c - mean);
  const edges: number[] = [];
  cells.forEach((c, i) => {
    if (i % 6 !== 5) edges.push(c - cells[i + 1]);
    if (i < 18) edges.push(c - cells[i + 6]);
  });
  const norm = Math.hypot(...cells);
  const gradient = Math.hypot(...edges);
  return {
    v,
    cells: cells.map((c) => c / (norm || 1)),
    edges: edges.map((e) => e / (gradient || 1)),
    contrast: norm / Math.sqrt(cells.length),
  };
}
type Pattern = ReturnType<typeof pattern>;

function distance(x: number[], y: number[]) {
  let d = 0;
  for (let i = 0; i < x.length; i++) d += (x[i] - y[i]) ** 2;
  return Math.sqrt(d) / 2;
}

function difference(a: Pattern, b: Pattern) {
  const x = a.v,
    y = b.v;
  const { space, color } = compareVisual(x, y);
  const shape = 0.6 * distance(a.cells, b.cells) + 0.4 * distance(a.edges, b.edges);
  const framing = unit(
    Math.max(space / 0.36, Math.hypot(x.x - y.x, x.y - y.y) / 0.4, Math.abs(x.width - y.width) / 0.5),
  );
  const axis = Math.abs(Math.sin(((x.angle - y.angle) * Math.PI) / 180)) * Math.min(x.coherence, y.coherence);
  const structure = 0.7 * shape + 0.3 * framing;
  return { shape, structure, color, axis };
}

// A tight moving light can cross whole grid cells in consecutive samples.
// Check its velocity in continuous image coordinates before calling an edit.
function continuous(a: Sample, b: Sample, c: Sample) {
  const dt = b.time - a.time,
    next = c.time - b.time;
  if (!(dt > 0 && dt <= 2 && next > 0 && next <= 2)) return false;
  const dx = (b.visual.x - a.visual.x) / dt,
    dy = (b.visual.y - a.visual.y) / dt;
  const nx = (c.visual.x - b.visual.x) / next,
    ny = (c.visual.y - b.visual.y) / next;
  const speed = Math.max(Math.hypot(dx, dy), Math.hypot(nx, ny));
  return speed * Math.max(dt, next) > 0.03 && Math.hypot(dx - nx, dy - ny) < speed * 0.45;
}

/** Boundaries describe a change of viewpoint into the indexed sample. Confidence
 * is an evidence score, not a probability. Lighting changes can mimic edits. */
export function shotChanges(samples: Sample[]): Change[] {
  const patterns = samples.map((s) => pattern(s.visual));
  const deltas = patterns.map((p, i) => (i ? difference(patterns[i - 1], p) : undefined));
  const gap = (i: number) => samples[i].time - samples[i - 1].time;
  return samples.map((_, index) => {
    const result = (confidence: number, reason: string): Change => ({
      index,
      cut: confidence >= cutThreshold,
      confidence: unit(confidence),
      reason,
    });
    const jump = deltas[index];
    if (!jump) return result(0, 'Opening frame.');
    const a = patterns[index - 1],
      b = patterns[index];
    const dt = gap(index);
    if (!(dt > 0 && dt <= 2)) return result(0, 'Sample interval cannot resolve an edit.');
    if (Math.min(a.contrast, b.contrast) < 0.003 || Math.min(a.v.peak, b.v.peak) < 0.07)
      return result(0, 'Too little visible structure to identify an edit.');
    if (jump.shape < 0.24) return result(jump.shape, 'Similar layout after correcting for exposure.');
    const next = deltas[index + 1],
      prior = deltas[index - 1];
    if (!next || !(gap(index + 1) > 0 && gap(index + 1) <= 2))
      return result(0.4 * jump.structure, 'No nearby following sample confirms this change.');

    // A flash or brief obstruction can produce two strong changes. Look for
    // the old picture returning, checking both sides of each candidate. At
    // low rates test a single neighbor, at higher rates cover a short pulse.
    const returns = (start: number, step: number, target: Pattern) => {
      for (let j = start + step; patterns[j]; j += step) {
        const span = (samples[j].time - samples[start].time) * step;
        if (!(span > 0 && span <= 2) || (j !== start + step && span > 0.12 + 1e-8)) break;
        if (difference(target, patterns[j]).structure < jump.structure * 0.42) return true;
      }
      return false;
    };
    if (returns(index, 1, a) || returns(index - 1, -1, b))
      return result(0.18 * jump.structure, 'Brief change returns to the earlier layout.');
    const at = samples[index].time;
    if (at - samples[0].time < settle || samples.at(-1)!.time - at < settle)
      return result(0.4 * jump.structure, 'Clip boundary is too close to rule out a flash.');
    if (
      (prior && continuous(samples[index - 2], samples[index - 1], samples[index])) ||
      continuous(samples[index - 1], samples[index], samples[index + 1])
    )
      return result(0.25 * jump.structure, 'The center of light continues moving at a similar speed.');

    // A discontinuity should stand out against the surrounding motion. Scale
    // by elapsed time so a longer interval in a slow pan is not an extra hit.
    const motion = (d: number, seconds: number) => d * Math.min(2, Math.max(0.5, dt / seconds));
    const after = motion(next.structure, gap(index + 1));
    const before =
      prior && gap(index - 1) > 0 && gap(index - 1) <= 2 ? motion(prior.structure, gap(index - 1)) : after;
    const change = Math.hypot(before, after) / Math.SQRT2;
    const prominence = unit(1 - change / jump.structure);
    const support = 0.13 * unit(jump.color / 0.4) + 0.07 * unit(jump.axis / 0.5);
    const confidence = (0.8 * jump.structure + support) * (0.88 + 0.4 * prominence) + 0.15 * prominence;
    if (confidence >= cutThreshold)
      return result(
        confidence,
        jump.axis > 0.2
          ? 'Abrupt layout and edge direction change.'
          : jump.color > 0.22
            ? 'Abrupt change in composition and color.'
            : 'Abrupt redistribution of visible edges and light.',
      );
    return result(
      confidence,
      prominence < 0.3
        ? 'Change is consistent with surrounding motion.'
        : 'Limited evidence of a camera change.',
    );
  });
}

/** Select up to max distinct looks, always retaining time zero. A boundary
 * belongs to the incoming shot. Its settled frames are eligible, but the
 * splice itself is never scored as a lighting attack. When turning indices
 * into cues, carry all intervening boundary flags to the next selected cue. */
export function pickShots(samples: Sample[], boundaries: boolean[], max: number): number[] {
  const limit = Math.min(samples.length, Math.floor(max));
  if (!(limit > 0)) return [];
  const chosen = [0];
  if (limit === 1) return chosen;
  const shot = new Uint32Array(samples.length);
  const candidates: number[] = [];
  for (let start = 0, end; start < samples.length; start = end) {
    end = start + 1;
    while (end < samples.length && !boundaries[end]) end++;
    shot.fill(start, start, end);
    if (start && end < samples.length && samples[end].time - samples[start].time < 0.5) continue;
    for (let i = start + 1; i < end; i++) {
      if (start && samples[i].time - samples[start].time < settle) continue;
      candidates.push(i);
    }
  }
  const contrast = (i: number, j: number) => {
    const a = samples[i].visual,
      b = samples[j].visual;
    const gap = compareVisual(a, b);
    // A shifted center of light across a splice is not evidence of a sweep.
    const difference = shot[i] === shot[j] ? gap.loss : Math.max(0, gap.loss - 0.26 * gap.space);
    return difference + 0.1 * Math.abs(a.peak - b.peak);
  };
  const attack = candidates.map((i) => contrast(i - 1, i));
  const spacing = Math.max(0.01, (samples.at(-1)!.time - samples[0].time) / limit);
  while (chosen.length < limit) {
    let right = 1,
      best = 0,
      next = -1;
    for (const [n, i] of candidates.entries()) {
      while (right < chosen.length && chosen[right] < i) right++;
      if (chosen[right] === i) continue;
      const lo = chosen[right - 1],
        hi = chosen[right];
      const dt = Math.min(
        samples[i].time - samples[lo].time,
        (samples[hi]?.time ?? Infinity) - samples[i].time,
      );
      if (dt < 0.01 - 1e-8) continue;
      // Compare with the chronological neighbors, so a return to an earlier
      // look after a pulse is still meaningful, unlike redundant holds.
      const novelty = Math.min(contrast(lo, i), hi === undefined ? Infinity : contrast(hi, i));
      if (novelty < 0.025) continue;
      const score = (novelty + 0.35 * attack[n]) * (0.6 + 0.4 * unit(dt / spacing));
      if (score > best) {
        next = i;
        best = score;
      }
    }
    if (next === -1) break;
    chosen.push(next);
    chosen.sort((a, b) => a - b);
  }
  return chosen;
}
