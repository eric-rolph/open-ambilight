import {
  GestureRecorder,
  encodeGesture,
  keyAt,
  lowerBound,
  maxGestureTracks,
  sampleGesture,
  stopReason,
  type GestureClock,
  type GestureKey,
  type GestureTake,
  type GestureTrack,
} from './gestures';
import type { Lane, ReadingSet, Zone } from './routes';

export type PassSpec = {
  mode: 'overdub' | 'punch';
  track: number;
  /** Index in the current routing bank. Omit for all active lanes in overdub. */
  input?: number;
  start: number;
  end: number;
};

export function songBeat(clock: GestureClock) {
  return Number.isFinite(clock.bpm) && clock.bpm! >= 20 && clock.bpm! <= 400 ? 60 / clock.bpm! : undefined;
}
export function snapTime(time: number, clock: GestureClock, division: number) {
  const beat = songBeat(clock);
  if (!division || !beat) return time;
  const step = beat / division;
  const ref = Number.isFinite(clock.beatOffset) ? clock.beatOffset! : 0;
  return Math.min(
    clock.duration,
    Math.max(0, Math.round((ref + Math.round((time - ref) / step) * step) * 1e6) / 1e6),
  );
}
export function compatibleInput(a: Lane, b: Lane) {
  return a.target === b.target && a.zone === b.zone && a.patternA === b.patternA && a.patternB === b.patternB;
}

// Restrict the *outgoing* easing curve to a sub-interval, preserving the
// original parameterization on both sides of a punch, even after further edits.
function trim(key: GestureKey, from: number, to: number): GestureKey {
  if (!['smooth', 'in', 'out'].includes(key.ease)) return key;
  const [a, b] = key.phase ?? [0, 1];
  const left = a + (b - a) * from,
    right = a + (b - a) * to;
  if (left >= right) throw Error('Move the punch point away from its adjacent key.');
  return { ...key, phase: [left, right] };
}
function before(keys: GestureKey[], at: number) {
  const i = lowerBound(keys, at),
    result = keys.slice(0, i);
  if (!i) return result;
  const guard = at - 0.000001;
  const prev = keys[i - 1];
  if (prev.time < guard) {
    const pos = (guard - prev.time) / (keys[i].time - prev.time);
    result[i - 1] = trim(prev, 0, pos);
    result.push({ ...keyAt(keys, guard), ease: 'hold' });
  } else result[i - 1] = { ...prev, ease: 'hold' };
  return result;
}
function after(keys: GestureKey[], at: number) {
  const i = lowerBound(keys, at),
    result = keys.slice(i);
  if (keys[i].time === at) return result;
  const prev = keys[i - 1];
  const boundary = { ...prev, ...keyAt(keys, at) };
  result.unshift(trim(boundary, (at - prev.time) / (keys[i].time - prev.time), 1));
  return result;
}

function checkRange(base: GestureTake, spec: PassSpec) {
  const { mode, start, end, track, input } = spec;
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end > base.duration ||
    end - start < 0.05 - 1e-10
  )
    throw Error('Choose at least 0.05 seconds inside this song.');
  if (mode === 'overdub') {
    if (base.tracks.length >= maxGestureTracks)
      throw Error('This take has 16 tracks. Punch into an existing track.');
  } else if (mode === 'punch') {
    const picked = base.tracks[track];
    if (!Number.isInteger(track) || !picked || !picked.lane.on || input === undefined)
      throw Error('Select an enabled track and a matching live route to punch in.');
    if (start < picked.keys[0].time || end > picked.keys.at(-1)!.time)
      throw Error('Keep the punch range inside the selected track.');
  } else throw Error('Choose an overdub or punch pass.');
  if (input !== undefined && (!Number.isInteger(input) || input < 0 || input >= maxGestureTracks))
    throw Error('Choose a live input.');
}

/** One immutable edit. Captured input must span the full range. Stop or
 * discontinuity before the out point never erases a partial interval. */
export function mergePass(base: GestureTake, capture: GestureTake, spec: PassSpec) {
  checkRange(base, spec);
  const { start, end, mode, track } = spec;
  if (base.surface !== capture.surface || capture.duration !== base.duration)
    throw Error('Record on the same song and workspace.');
  const recorded = capture.tracks.filter((t) => t.lane.on && t.keys.some((k) => k.mix > 0));
  if (!recorded.length) throw Error('No active input in this pass. Original take kept.');
  // Capture is closed at the first tick reaching the out point. Preserve the
  // last sounding sample just before it, then restore the original value.
  const material = recorded.map(({ lane, keys }): GestureTrack => {
    if (keys[0].time !== start || keys.at(-1)!.time !== end)
      throw Error('Incomplete pass. Original take kept.');
    const until = end - 0.000001;
    const body = keys.filter((k) => k.time < until);
    body.push({ ...keyAt(keys, until), ease: 'hold', time: until });
    return { lane, keys: body };
  });
  const tracks = base.tracks.slice();
  if (mode === 'overdub') {
    if (tracks.length + material.length > maxGestureTracks)
      throw Error('Too many active inputs. Overdub one route at a time.');
    // Keep the song range stable, including when the overdub extends the take.
    for (const row of material) {
      row.keys.push({ ...row.keys.at(-1)!, time: end, mix: 0 });
      tracks.push(row);
    }
  } else {
    const prev = tracks[track];
    if (capture.tracks.length !== 1 || !compatibleInput(prev.lane, material[0].lane))
      throw Error('Select a live input with the same target, group and patterns.');
    tracks[track] = {
      lane: prev.lane,
      keys: [...before(prev.keys, start), ...material[0].keys, ...after(prev.keys, end)],
    };
  }
  const result = { ...base, tracks };
  encodeGesture(result);
  return result;
}

/** A range pass listens to live input independently from its monitor mix.
 * The saved take never feeds back into the recorder. */
export class GesturePass {
  readonly recorder: GestureRecorder;
  private last?: number;
  private pending?: ReadingSet;
  private completed = false;
  private cancelled?: string;
  constructor(
    readonly base: GestureTake,
    readonly spec: PassSpec,
    available?: Zone[],
  ) {
    checkRange(base, spec);
    this.recorder = new GestureRecorder(base.surface, available);
  }
  private capture(set: ReadingSet) {
    if (this.spec.input === undefined) return set;
    const input = set[this.spec.input];
    if (!input?.lane.on) throw Error('Choose an enabled input.');
    if (this.spec.mode === 'punch' && !compatibleInput(this.base.tracks[this.spec.track].lane, input.lane))
      throw Error('Choose an input with the same target, group and patterns.');
    return [input];
  }
  get complete() {
    return this.completed;
  }
  push(clock: GestureClock, set: ReadingSet): string | undefined {
    if (this.cancelled || this.completed) return this.cancelled ?? 'Pass complete';
    // A media element may report paused on its final update. Only accept that
    // as a natural stop when the pass has started and the song ends at Out.
    const atEnd =
      this.pending && !clock.playing && clock.time === clock.duration && this.spec.end === clock.duration;
    if (!clock.playing && !atEnd) {
      if (this.last !== undefined)
        return (this.cancelled = 'Paused before the out point. Original take kept.');
      return;
    }
    const { time } = clock,
      { start, end } = this.spec;
    if (
      !Number.isFinite(time) ||
      !Number.isFinite(clock.duration) ||
      time < 0 ||
      time > clock.duration ||
      Math.abs(clock.duration - this.base.duration) > 0.00001 ||
      (this.last !== undefined && (time < this.last - 0.000001 || time - this.last > 0.500001))
    )
      return (this.cancelled = 'Transport changed. Original take kept.');
    this.last = time;
    if (time < start) return;
    if (this.recorder.armed && (time >= end || time - start > 0.5))
      return (this.cancelled = 'Missed the in point. Original take kept.');
    if (time >= end) {
      // Exclude readings from beyond the requested interval.
      const stop = this.recorder.push(
        { ...clock, playing: true, time: end, duration: this.base.duration },
        this.pending!,
      );
      if (stop && stop !== 'end') return (this.cancelled = stopReason(stop) + '. Original take kept.');
      this.completed = true;
      return 'Pass complete';
    }
    const input = this.capture(set);
    const actual = this.recorder.armed ? start : time;
    const stop = this.recorder.push({ ...clock, time: actual, duration: this.base.duration }, input);
    if (stop) return (this.cancelled = stopReason(stop) + '. Original take kept.');
    if (time > actual) {
      const stale = this.recorder.push({ ...clock, duration: this.base.duration }, input);
      if (stale) return (this.cancelled = stopReason(stale) + '. Original take kept.');
    }
    // Input envelopes are mutable. Hold an independent copy for the out point.
    this.pending = input.map(({ lane, reading }) => ({ lane: { ...lane }, reading: { ...reading } }));
  }
  monitor(set: ReadingSet, time: number) {
    const previous = sampleGesture(this.base, time);
    if (time < this.spec.start || time >= this.spec.end) return previous;
    const live = this.capture(set);
    if (this.spec.mode === 'overdub') return [...previous, ...live];
    previous[this.spec.track] = {
      lane: { ...this.base.tracks[this.spec.track].lane },
      reading: { ...live[0].reading },
    };
    return previous;
  }
  finish() {
    if (!this.completed) return;
    const pass = this.recorder.finish();
    if (!pass) return;
    // Capturing uses microsecond clock precision. Keep the exact hand-set
    // boundaries so imported keys remain stable across repeated punches.
    for (const row of pass.tracks) {
      row.keys[0] = { ...row.keys[0], time: this.spec.start };
      row.keys[row.keys.length - 1] = { ...row.keys.at(-1)!, time: this.spec.end };
    }
    return mergePass(this.base, pass, this.spec);
  }
}
