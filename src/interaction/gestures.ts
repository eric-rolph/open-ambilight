import { decode, encode, limit, type Lane, type ReadingSet, type Surface, type Zone } from './routes';

export type GestureClock = {
  time: number;
  duration: number;
  playing: boolean;
  bpm?: number;
  beatOffset?: number;
};
export type GestureTransport = { seek?: (seconds: number) => void; play?: (playing: boolean) => void };
export const easing = {
  linear: 'Linear',
  smooth: 'Smooth',
  in: 'Ease in',
  out: 'Ease out',
  hold: 'Hold',
  arc: 'Hue arc',
};
/** Phase retains the original easing interval if a punch splits a curve. */
export type GestureKey = {
  time: number;
  value: number;
  mix: number;
  ease: keyof typeof easing;
  phase?: [number, number];
};
export type GestureTrack = { lane: Lane; keys: GestureKey[] };
const schema = 'open-ambilight/gestures-1';
export type GestureTake = {
  schema: typeof schema;
  surface: Surface;
  duration: number;
  tracks: GestureTrack[];
};
export const maxGestureTracks = 16,
  maxGestureKeys = 120000,
  maxGestureBytes = 12 * 1024 * 1024;
const bounded = (v: number, a: number, b: number) => Number.isFinite(v) && v >= a && v <= b;
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const round = (x: number) => Math.round(x * 1e6) / 1e6;
const exact = (o: object, keys: string[]) =>
  !!o &&
  typeof o === 'object' &&
  !Array.isArray(o) &&
  Object.keys(o).length === keys.length &&
  keys.every((k) => Object.hasOwn(o, k));
export const valueBounds = (l: Lane): [number, number] => (l.target === 'hue' ? [-180, 180] : [0, 100]);

function validateKey(k: GestureKey, l: Lane, duration: number) {
  if (
    !exact(
      k,
      k?.phase === undefined ? ['time', 'value', 'mix', 'ease'] : ['time', 'value', 'mix', 'ease', 'phase'],
    ) ||
    (k.phase !== undefined &&
      (!Array.isArray(k.phase) ||
        k.phase.length !== 2 ||
        !bounded(k.phase[0], 0, 1) ||
        !bounded(k.phase[1], 0, 1) ||
        k.phase[0] >= k.phase[1])) ||
    !bounded(k.time, 0, duration) ||
    !bounded(k.value, ...valueBounds(l)) ||
    !bounded(k.mix, 0, 1) ||
    typeof k.ease !== 'string' ||
    !Object.hasOwn(easing, k.ease) ||
    (k.ease === 'arc' && l.target !== 'hue')
  )
    throw Error('Check key times, target range, mix and interpolation.');
}
function validateLanes(surface: Surface, lanes: Lane[], available?: Zone[]) {
  if (!lanes.length || lanes.length > maxGestureTracks) throw Error('Choose 1–16 gesture tracks.');
  // The second bank can carry live scene morphs. Use the same route schema for both.
  for (let i = 0; i < lanes.length; i += limit) decode(encode(surface, lanes.slice(i, i + limit)), surface);
  if (available && lanes.some((l) => l.zone !== 'all' && !available.includes(l.zone)))
    throw Error('A recorded group is missing on this stage.');
}
function validate(t: GestureTake, surface: Surface, available?: Zone[]) {
  if (
    !exact(t, ['schema', 'surface', 'duration', 'tracks']) ||
    t.schema !== schema ||
    !['stage', 'wall'].includes(surface) ||
    t.surface !== surface ||
    !bounded(t.duration, 0.001, 86400) ||
    !Array.isArray(t.tracks) ||
    !t.tracks.length ||
    t.tracks.length > maxGestureTracks
  )
    throw Error('Choose a gesture take for ' + (surface === 'stage' ? 'the live stage.' : 'Wall Studio.'));
  let count = 0;
  validateLanes(
    surface,
    t.tracks.map((t) => t?.lane),
    available,
  );
  for (const track of t.tracks) {
    if (
      !exact(track, ['lane', 'keys']) ||
      !Array.isArray(track.keys) ||
      track.keys.length < 2 ||
      (count += track.keys.length) > maxGestureKeys
    )
      throw Error('Keep two or more keys per track and up to 120,000 total.');
    let previous = -1;
    for (const key of track.keys) {
      validateKey(key, track.lane, t.duration);
      if (key.time <= previous) throw Error('Keep key times unique and in order.');
      previous = key.time;
    }
  }
  return t;
}
export function decodeGesture(text: string, surface: Surface, available?: Zone[]): GestureTake {
  if (text.length > maxGestureBytes || new TextEncoder().encode(text).length > maxGestureBytes)
    throw Error('Use a gesture file up to 12 MiB.');
  return validate(JSON.parse(text), surface, available);
}
export function encodeGesture(take: GestureTake): string {
  const text = JSON.stringify(validate(take, take.surface));
  if (text.length > maxGestureBytes) throw Error('Use a gesture file up to 12 MiB.');
  return text;
}

export function blankGesture(
  surface: Surface,
  duration: number,
  lanes: Lane[],
  start = 0,
  end = duration,
): GestureTake {
  if (!bounded(start, 0, duration) || !bounded(end, 0, duration) || end <= start)
    throw Error('Choose an interval inside the song.');
  return validate(
    {
      schema,
      surface,
      duration,
      tracks: lanes.map((lane) => ({
        lane: { ...lane },
        keys: [start, end].map((time) => ({ time, value: lane.low, mix: 0, ease: 'linear' })),
      })),
    },
    surface,
  );
}

export function span(t: GestureTake) {
  return [
    Math.min(...t.tracks.map((r) => r.keys[0].time)),
    Math.max(...t.tracks.map((r) => r.keys.at(-1)!.time)),
  ] as const;
}
export function lowerBound(keys: GestureKey[], time: number) {
  let lo = 0,
    hi = keys.length;
  while (lo < hi) {
    const i = (lo + hi) >>> 1;
    if (keys[i].time < time) lo = i + 1;
    else hi = i;
  }
  return lo;
}
export function nearestKey(keys: GestureKey[], time: number) {
  const i = lowerBound(keys, time);
  if (!i) return 0;
  return i === keys.length || time - keys[i - 1].time < keys[i].time - time ? i - 1 : i;
}
/** Interpolation belongs to the outgoing key. Both the mapped parameter and the
 * route's crossfade weight use the same segment clock. */
export function keyAt(keys: GestureKey[], time: number): GestureKey {
  const i = lowerBound(keys, time);
  if (i === 0 || i === keys.length || keys[i].time === time)
    return { ...keys[Math.min(i, keys.length - 1)], time };
  const a = keys[i - 1],
    b = keys[i];
  const x = (time - a.time) / (b.time - a.time);
  // Evaluate a retained fraction of the source curve after punching into it.
  // F(t)-F(start) is factored to minimize cancellation for short intervals.
  const lo = a.phase?.[0] ?? 0,
    hi = a.phase?.[1] ?? 1;
  const p = lo + (hi - lo) * x;
  const factor = (t: number) =>
    a.ease === 'smooth'
      ? 3 * (t + lo) - 2 * (t * t + t * lo + lo * lo)
      : a.ease === 'in'
        ? t + lo
        : a.ease === 'out'
          ? 2 - t - lo
          : 1;
  const scale = factor(hi);
  const u = a.ease === 'hold' ? 0 : scale <= Number.EPSILON ? x : clamp((x * factor(p)) / scale);
  const d = b.value - a.value;
  const shortest = a.ease === 'arc' && Math.abs(d) > 180;
  const raw = a.value + (shortest ? d - 360 * Math.sign(d) : d) * u;
  const value = shortest && Math.abs(raw) > 180 ? raw - 360 * Math.sign(raw) : raw;
  return { time, ease: a.ease, value, mix: a.mix + (b.mix - a.mix) * u };
}

/** Return fresh readings in source order. No live device, permission or mutable
 * input envelope is needed to rehearse a take. */
export function sampleGesture(t: GestureTake, time: number): ReadingSet {
  if (!bounded(time, 0, t.duration)) return [];
  const [start, end] = span(t);
  if (time < start || time > end) return [];
  return t.tracks.map(({ lane, keys }) => {
    const k = keyAt(keys, time);
    const mix = lane.on && time >= keys[0].time && time <= keys.at(-1)!.time ? k.mix : 0;
    const shaped = lane.high === lane.low ? 0 : clamp((k.value - lane.low) / (lane.high - lane.low));
    return { lane: { ...lane }, reading: { value: k.value, mix, present: mix > 0, raw: shaped, shaped } };
  });
}

/** Immutable edit, with ordered insertion for an added or retimed key. */
export function editGesture(t: GestureTake, track: number, at: number | undefined, key?: GestureKey) {
  const row = t.tracks[track];
  if (!row || !Number.isInteger(track) || (at !== undefined && (!Number.isInteger(at) || !row.keys[at])))
    throw Error('Select a key.');
  if (!key && (at === undefined || row.keys.length <= 2))
    throw Error('Leave at least two keys on each track.');
  if (at === undefined && t.tracks.reduce((n, r) => n + r.keys.length, 0) >= maxGestureKeys)
    throw Error('The take is full.');
  const keys = row.keys.slice();
  if (at !== undefined) keys.splice(at, 1);
  if (key) {
    validateKey(key, row.lane, t.duration);
    const i = lowerBound(keys, key.time);
    if (keys[i]?.time === key.time) throw Error('A key already exists at this time.');
    keys.splice(i, 0, { ...key });
  }
  const tracks = t.tracks.slice();
  tracks[track] = { ...row, keys };
  return { ...t, tracks };
}

// Bounded piecewise-linear reduction. Test both dimensions independently so
// released routes, true zeroes and overlapping lanes remain distinguishable.
function simplify(keys: GestureKey[], width: number) {
  const keep = new Set([0, keys.length - 1]);
  function reduce(start: number, end: number) {
    const a = keys[start],
      b = keys[end];
    let peak = 0.001,
      worst = -1;
    for (let i = start + 1; i < end; i++) {
      const k = keys[i],
        u = (k.time - a.time) / (b.time - a.time);
      const error = Math.max(
        Math.abs(k.mix - (a.mix + u * (b.mix - a.mix))),
        Math.abs(k.value - (a.value + u * (b.value - a.value))) / width,
      );
      if (error > peak) {
        peak = error;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep.add(worst);
      reduce(start, worst);
      reduce(worst, end);
    }
  }
  reduce(0, keys.length - 1);
  return keys.filter((_, i) => keep.has(i));
}

const reason = {
  pause: 'Song paused',
  seek: 'Transport moved',
  routes: 'Routing changed',
  end: 'Song ended',
  full: 'Key limit reached',
  invalid: 'Check the clock or routes',
};
export type StopReason = keyof typeof reason;
export const stopReason = (r: StopReason) => reason[r];
const validClock = (c: GestureClock) =>
  bounded(c.duration, 0.001, 86400) && bounded(c.time, 0, c.duration) && typeof c.playing === 'boolean';

/** One chronological pass. Finalize before a discontinuity, never interpolate
 * over a seek, a loop boundary or a change of route identity. */
export class GestureRecorder {
  private rows: GestureTrack[] = [];
  private buffers: GestureKey[][] = [];
  private pending: GestureKey[] = [];
  private duration = 0;
  private last = -1;
  private sample = -1;
  private due = -1;
  private count = 0;
  private done?: StopReason;
  constructor(
    private surface: Surface,
    private available?: Zone[],
  ) {}
  get first() {
    return this.rows[0]?.keys[0]?.time ?? this.buffers[0]?.[0]?.time;
  }
  get until() {
    return this.last;
  }
  get armed() {
    return this.last < 0;
  }

  push(c: GestureClock, set: ReadingSet): StopReason | undefined {
    if (this.done) return this.done;
    if (!validClock(c)) return (this.done = 'invalid');
    if (!c.playing) return (this.done = this.armed ? undefined : 'pause');
    if (this.armed) {
      validateLanes(
        this.surface,
        set.map((r) => r.lane),
        this.available,
      );
      this.rows = set.map(({ lane }) => ({ lane: { ...lane }, keys: [] }));
      this.buffers = set.map(() => []);
      this.duration = c.duration;
    } else {
      if (
        Math.abs(c.duration - this.duration) > 0.00001 ||
        c.time < this.last - 0.000001 ||
        c.time - this.last > 0.500001
      )
        return (this.done = 'seek');
      if (
        set.length !== this.rows.length ||
        set.some(({ lane: l }, i) => {
          const saved = this.rows[i].lane;
          return (
            l.source !== saved.source ||
            l.target !== saved.target ||
            l.zone !== saved.zone ||
            l.on !== saved.on ||
            l.patternA !== saved.patternA ||
            l.patternB !== saved.patternB ||
            l.channel !== saved.channel ||
            l.number !== saved.number
          );
        })
      )
        return (this.done = 'routes');
    }
    const time = Math.min(this.duration, round(c.time));
    if (time <= this.last) return;
    if (set.some(({ reading: r, lane }) => !bounded(r.mix, 0, 1) || !bounded(r.value, ...valueBounds(lane))))
      return (this.done = 'invalid');
    const frame = set.map(({ lane, reading: r }): GestureKey => ({
      time,
      mix: lane.on ? round(r.mix) : 0,
      value: round(r.value),
      ease: 'linear',
    }));
    // Keep even sub-frame gates by retaining both sides of sudden transitions.
    const edge = this.pending.some(
      (k, i) =>
        Math.abs(k.mix - frame[i].mix) > 0.2 ||
        (k.mix > 0 && Math.abs(k.value - frame[i].value) > (this.rows[i].lane.target === 'hue' ? 72 : 20)),
    );
    if (edge && this.pending[0].time > this.sample) this.add(this.pending);
    this.pending = frame;
    this.last = time;
    if (this.due < 0) this.due = time;
    if (edge || time >= this.due - 0.000001) {
      this.add(frame);
      // Track the song grid instead of drifting to 20 Hz on a jittery 60 Hz UI.
      while (this.due <= time + 0.000001) this.due += 1 / 30;
    }
    if (this.count + this.rows.length * 3 > maxGestureKeys) return (this.done = 'full');
    if (time === this.duration) return (this.done = 'end');
  }

  private add(frame: GestureKey[]) {
    this.sample = frame[0].time;
    this.count += frame.length;
    frame.forEach((k, i) => {
      const previous = this.buffers[i].at(-1);
      if (previous && this.rows[i].lane.target === 'hue' && Math.abs(k.value - previous.value) > 320)
        previous.ease = 'arc';
      this.buffers[i].push(k);
    });
    if (this.buffers[0].length >= 128) this.flush();
  }
  private flush() {
    this.rows.forEach((row, i) => {
      const chunk = this.buffers[i];
      if (chunk.length <= 1) return;
      const [lo, hi] = valueBounds(row.lane);
      const selected = simplify(chunk, hi - lo);
      this.count -= chunk.length - selected.length;
      row.keys.push(...selected.slice(0, -1));
      this.buffers[i] = [selected.at(-1)!];
    });
  }
  finish(): GestureTake | undefined {
    this.done ??= 'pause';
    if (this.last < 0 || this.last === this.first) return;
    if (this.last > this.sample) this.add(this.pending);
    this.flush();
    return {
      schema,
      surface: this.surface,
      duration: this.duration,
      tracks: this.rows.map((r, i) => ({ lane: r.lane, keys: [...r.keys, this.buffers[i][0]] })),
    };
  }
}
