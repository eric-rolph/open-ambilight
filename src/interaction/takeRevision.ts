import { keyAt, valueBounds, type GestureTake, type GestureTrack } from './gestures';

export const revisionLimits = {
  strength: [0, 150],
  smooth: [0, 100],
  shift: [-1000, 1000],
  snap: [0, 100],
  offset: [-100, 100],
} as const;
export type Adjustment = keyof typeof revisionLimits;
export type Revision = Record<Adjustment, number> & { index: number };
export const unchanged = (index: number): Revision => ({
  index,
  strength: 100,
  smooth: 0,
  shift: 0,
  snap: 0,
  offset: 0,
});
export type RevisionGrid = { bpm: number; beatOffset: number };
export const fields = Object.keys(revisionLimits) as Adjustment[];
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(n, hi));
const round = (n: number) => Math.round(n * 1e6) / 1e6;
const delta = (to: number, from: number, hue: boolean) => {
  const d = to - from;
  return hue && Math.abs(d) > 180 ? d - 360 * Math.sign(d) : d;
};
const wrap = (v: number) => (Math.abs(v) <= 180 ? v : ((((v + 180) % 360) + 360) % 360) - 180);
export function describeTrack(t: GestureTrack, index: number) {
  const keys = t.keys;
  let min = Infinity,
    max = -Infinity,
    mix = 0;
  for (const k of keys) {
    min = Math.min(min, k.value);
    max = Math.max(max, k.value);
    mix += k.mix;
  }
  return {
    index,
    target: t.lane.target,
    zone: t.lane.zone,
    keys: keys.length,
    min: round(min),
    max: round(max),
    meanMix: Math.round((mix * 100) / keys.length),
    seconds: round(keys.at(-1)!.time - keys[0].time),
  };
}
export function revisionRequest(take: GestureTake, brief: string, indices: number[], bpm: number) {
  const text = brief.trim();
  if (!text || text.length > 600) throw Error('Describe the change in up to 600 characters.');
  if (
    !indices.length ||
    new Set(indices).size !== indices.length ||
    indices.some((i) => !Number.isInteger(i) || !take.tracks[i])
  )
    throw Error('Select at least one track.');
  return {
    task: 'gesture_revision',
    surface: take.surface,
    brief: text,
    bpm,
    tracks: indices.map((i) => describeTrack(take.tracks[i], i)),
  };
}
export function validateEdits(reply: unknown, selected: number[]): Revision[] {
  const edits = (reply as { edits?: Revision[] })?.edits;
  if (
    !reply ||
    Object.keys(reply).length !== 1 ||
    !Array.isArray(edits) ||
    !edits.length ||
    edits.length !== selected.length
  )
    throw Error('Expected one edit per selected track.');
  const remaining = new Set(selected);
  for (const e of edits) {
    if (
      !e ||
      Object.keys(e).length !== fields.length + 1 ||
      !remaining.delete(e.index) ||
      fields.some((k) => {
        const [a, b] = revisionLimits[k];
        return !Number.isInteger(e[k]) || e[k] < a || e[k] > b;
      })
    )
      throw Error('The revision changed a protected track or exceeded a control limit.');
  }
  if (remaining.size) throw Error('An edit is missing.');
  return edits;
}
export function offlineEdits(brief: string, take: GestureTake, indices: number[]): Revision[] {
  const p = brief
    .toLowerCase()
    .replaceAll('−', '-')
    .replace(/\b(this|these|it|selected|tracks?|gestures?)\b/g, ' ')
    .trim();
  if (!p || p.length > 600) throw Error('Describe the change in up to 600 characters.');
  const result = indices.map((index) => {
    const r = unchanged(index);
    const pct = (term: string) =>
      p.match(new RegExp('(?:' + term + ')\\s*(?:by|to|at)?\\s*([+-]?\\d+)\\s*(?:%|percent)'))?.[1];
    const soften = 'soften|gentler|reduce|weaken|tone down|less intense|dimmer|softer|lighter|subtle';
    const lift = 'stronger|boost|intensify|more intense|bolder|brighter';
    const percentBefore = p.match(
      /(\d+)\s*(?:%|percent)\s+(less intense|dimmer|softer|weaker|more intense|stronger|brighter)/,
    );
    if (percentBefore)
      r.strength =
        100 + (/more|stronger|brighter/.test(percentBefore[2]) ? 1 : -1) * Number(percentBefore[1]);
    else if (pct('strength|influence|mix') !== undefined) r.strength = Number(pct('strength|influence|mix'));
    else if (new RegExp(soften).test(p)) r.strength = 100 - Number(pct(soften) ?? 25);
    else if (new RegExp(lift).test(p)) r.strength = 100 + Number(pct(lift) ?? 15);
    if (/smooth|jitters?|fluid|silky/.test(p)) r.smooth = Number(pct('smooth(?:ing)?') ?? 55);
    if (/snap|quantiz|quantis|tighter|tighten|on (the )?beat/.test(p))
      r.snap = Number(pct('snap|quantize|quantise|tighten') ?? (/halfway/.test(p) ? 50 : 80));
    const ms = p.match(/([+-]?\d+)\s*(?:ms|milliseconds?)/);
    if (ms) r.shift = /earlier|advance|ahead|sooner|lead/.test(p) ? -Math.abs(Number(ms[1])) : Number(ms[1]);
    const offset = p
      .replace(/[+-]?\d+\s*(?:ms|milliseconds?|%|percent)/g, '')
      .match(/(?:offset|add|rotate|raise|lower|hue)\s*(?:by\s*)?([+-]?\d+)\s*(degrees?|°|points?|pp)?/);
    if (offset) {
      const degrees = (!!offset[2] && /degrees?|°/.test(offset[2])) || /hue/.test(p);
      if (!degrees || take.tracks[index].lane.target === 'hue')
        r.offset = Number(offset[1]) * (/lower/.test(offset[0]) ? -1 : 1);
    }
    return r;
  });
  if (!result.some((e) => fields.some((k) => e[k] !== unchanged(e.index)[k])))
    throw Error('Try “smooth 50%”, “25% softer”, “80 ms earlier”, “snap 60%” or “offset +10 points”.');
  return validateEdits({ edits: result }, indices);
}

/** Non-destructive performance adjustment. Read neighbors from the immutable
 * take. Respect hold boundaries and do not introduce light into a gap. */
export function reviseTrack(
  track: GestureTrack,
  duration: number,
  edit: Revision,
  grid: RevisionGrid,
): GestureTrack {
  const { keys, lane } = track;
  if (fields.every((k) => edit[k] === unchanged(edit.index)[k])) return track;
  const [lo, hi] = valueBounds(lane),
    hue = lane.target === 'hue';
  // Taper the shift near the affected song boundary. A full-length
  // take should still move, without dropping or stacking its outer keys.
  const shift = edit.shift / 1000;
  const taper = Math.max(2 * Math.abs(shift), 0.1);
  const constrained = shift < 0 ? keys[0].time + shift < 0 : keys.at(-1)!.time + shift > duration;
  const quantum = 15 / grid.bpm;
  // Never collapse dense keys into duplicate times. Spread a cluster across a
  // small fraction of its own time intervals on either side of a subdivision.
  const snap = edit.snap / 100;
  const gridPoint = (time: number) =>
    grid.beatOffset + Math.round((time - grid.beatOffset) / quantum) * quantum;
  let prevTime = -Infinity;
  let changed = false;
  const next = keys.map((k, i) => {
    const target = gridPoint(k.time);
    const clustered =
      (i > 0 && gridPoint(keys[i - 1].time) === target) ||
      (i + 1 < keys.length && gridPoint(keys[i + 1].time) === target);
    let time = k.time;
    if (edit.snap || edit.shift) {
      const moved = clamp(
        k.time + (clustered ? Math.min(0.99, snap) : snap) * (target - k.time),
        0,
        duration,
      );
      const margin = shift < 0 ? moved : duration - moved;
      const scale = constrained ? Math.min(1, Math.max(0, margin / taper)) : 1;
      time = clamp(round(moved + scale * shift), 0, duration);
      if (time <= prevTime) time = round(prevTime + 0.000001);
    }
    prevTime = time;
    const before = keys[i - 1],
      after = keys[i + 1];
    let value = k.value;
    if (
      edit.smooth &&
      before &&
      after &&
      Math.min(k.time - before.time, after.time - k.time) > 0.00001 &&
      k.ease !== 'hold' &&
      before.ease !== 'hold' &&
      k.mix > 0 &&
      before.mix > 0 &&
      after.mix > 0
    ) {
      // Correct for irregular spacing. A straight ramp stays straight.
      const dt = Math.min(0.12, k.time - before.time, after.time - k.time);
      const left = keyAt([before, k], k.time - dt).value,
        right = keyAt([k, after], k.time + dt).value;
      value += ((delta(left, k.value, hue) + delta(right, k.value, hue)) * 0.4 * edit.smooth) / 100;
    }
    if (edit.offset || edit.smooth)
      value = round(hue ? wrap(value + edit.offset) : clamp(value + edit.offset, lo, hi));
    const mix = edit.strength === 100 ? k.mix : round(clamp((k.mix * edit.strength) / 100, 0, 1));
    if (value === k.value && mix === k.mix && time === k.time) return k;
    changed = true;
    return { ...k, time, value, mix };
  });
  // If a dense cluster runs into the right boundary, move the excess left.
  if ((edit.snap || edit.shift) && next.at(-1)!.time > duration) {
    let limit = duration;
    for (let i = next.length - 1; i >= 0; i--) {
      if (next[i].time > limit) next[i] = { ...next[i], time: limit };
      limit = round(next[i].time - 0.000001);
    }
  }
  // Sub-microsecond source intervals may not be representable on the
  // editing grid. Keep original timing rather than deleting or reordering.
  if (next[0].time < 0 || next.some((k, i) => i > 0 && k.time <= next[i - 1].time)) {
    for (let i = 0; i < next.length; i++) next[i] = { ...next[i], time: keys[i].time };
  }
  return changed ? { lane, keys: next } : track;
}
export function revisedTake(take: GestureTake, edits: Revision[], grid: RevisionGrid): GestureTake {
  if (!Number.isFinite(grid.bpm) || grid.bpm < 20 || grid.bpm > 400 || !Number.isFinite(grid.beatOffset))
    throw Error('Check the tempo.');
  validateEdits(
    { edits },
    take.tracks.map((_, i) => i).filter((i) => edits.some((e) => e.index === i)),
  );
  const tracks = take.tracks.slice();
  for (const e of edits) tracks[e.index] = reviseTrack(tracks[e.index], take.duration, e, grid);
  return { ...take, tracks };
}
