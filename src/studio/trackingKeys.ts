/** Cue-relative seconds and fixture-native degrees. The scalar move and
 * first point always agree, including when opening a cue out of sequence. */
export type TrackingKey = { time: number; value: number };

export function trackingKeyIssue(
  keys: unknown,
  first: unknown,
  axis: string,
  [lo, hi]: readonly [number, number],
  duration = Infinity,
): string | undefined {
  if (!Array.isArray(keys) || keys.length < 2 || keys.length > 128)
    return 'Use 2 to 128 keyframes per movement.';
  let previous = -1;
  for (const point of keys) {
    if (
      !point ||
      typeof point !== 'object' ||
      Array.isArray(point) ||
      (Object.getPrototypeOf(point) !== Object.prototype && Object.getPrototypeOf(point) !== null) ||
      Object.keys(point).length !== 2 ||
      !Object.hasOwn(point, 'time') ||
      !Object.hasOwn(point, 'value')
    )
      return 'A keyframe must have a time and a value.';
    const { time, value } = point;
    if (previous < 0 && (time !== 0 || value !== first))
      return 'Start at 0 seconds with the same value as the tracking instruction.';
    if (!Number.isFinite(time) || time <= previous || time > 3600)
      return 'Use increasing keyframe times from 0 to 3600 seconds.';
    if (time > duration + 1e-8) return 'The movement extends beyond this cue.';
    if (!Number.isFinite(value) || value < lo || value > hi)
      return `Set ${axis} keyframes from ${lo}° to ${hi}°.`;
    previous = time;
  }
}

/** Random-access sampling keeps GO, seek and offline frames identical. */
export function sampleTrackingKeys(keys: readonly TrackingKey[], age: number): number {
  let lo = 0;
  let hi = keys.length - 1;
  if (!(age > 0)) return keys[lo].value;
  if (age >= keys[hi].time) return keys[hi].value;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (keys[mid].time <= age) lo = mid;
    else hi = mid;
  }
  const a = keys[lo],
    b = keys[hi];
  return a.value + (b.value - a.value) * ((age - a.time) / (b.time - a.time));
}
