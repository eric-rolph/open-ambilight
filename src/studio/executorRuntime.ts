import type { ClaimStamp, ClaimTarget, Executor, ExecutorFrame, TakeEvent, InterruptedMoves } from './executors';
import { rowAttributes, type Attribute, type TrackingRow } from './tracking';
import { captureMoves } from './playbackTracking';
import { maxTake, resolveSequence } from './executors';
import type { Hold } from './executorControls';
import { clamp, type Cue, type Show } from './model';
import { cueDuration } from './transition';
export type EventType = TakeEvent['action'];
type Run = {
  x: Executor;
  born: number;
  step: number;
  since: number;
  prior?: number;
  priorSince?: number;
  latched: boolean;
  hold?: Hold;
  origin: number;
  off?: { at: number; from: number; master: number };
  stamps?: ClaimStamp[];
  priorStamps?: ClaimStamp[];
  asserted?: ClaimStamp;
  selected?: Map<string, Map<Attribute, ClaimStamp>>;
  raised?: ClaimStamp;
  origins?: InterruptedMoves;
};
export interface PlaybackStatus {
  level: number;
  output: number;
  step: number;
  progress: number;
  on: boolean;
  tail: boolean;
  bump: boolean;
  hold?: Hold;
  muted?: boolean;
  queued: boolean;
}
const span = (x: Executor, bpm: number) => (60 * x.beat) / bpm;
const ramp = (dt: number, len: number) => (len ? clamp(dt / len) : 1);
const atFull = (r: Run) => r.hold === 'swop' || r.hold === 'bump';
const strength = (r: Run, t: number, level: number) => {
  if (r.off) return r.off.from * (1 - ramp(t - r.off.at, r.x.release));
  if (atFull(r)) return 1;
  return level * (r.origin + (1 - r.origin) * ramp(t - r.born, r.x.attack));
};
function indexAt(r: Run, t: number, bpm: number) {
  const n = r.x.steps.length;
  if (r.x.mode === 'manual')
    return { step: r.step, prior: r.prior, age: Math.max(0, t - r.since), progress: 0 };
  const len = span(r.x, bpm);
  const pos = Math.max(0, ((r.off?.at ?? t) - r.born) / len);
  const k = Math.min(r.x.mode === 'once' ? n - 1 : Infinity, Math.floor(pos + 1e-8));
  return {
    step: k % n,
    prior: k ? (k - 1) % n : undefined,
    age: Math.max(0, t - r.born - k * len),
    progress: clamp(pos - k),
  };
}
// A GO claims only the parameters moved by this step. A carried value keeps
// the time of its source step, including across simultaneous recorded GOs.
function clock(r: Run, step: number, prior: number | undefined, start: number, bpm: number) {
  const { x, stamps, priorStamps, asserted, selected } = r;
  const spanSeconds = span(x, bpm);
  const launch = stamps?.[0] ?? { at: r.born, serial: 0 };
  const claim = (source: number, previous: boolean, id: string, attr: Attribute) => {
    let stamp: ClaimStamp;
    if (x.mode === 'manual') stamp = (previous ? priorStamps : stamps)?.[source] ?? launch;
    else {
      const back = previous ? 1 + (prior ?? step) - source : step - source;
      stamp = { at: start - back * spanSeconds, serial: launch.serial };
    }
    const latest = selected?.get(id)?.get(attr) ?? asserted;
    return latest &&
      (latest.at > stamp.at || (latest.at === stamp.at && latest.serial > stamp.serial))
      ? latest
      : stamp;
  };
  return { x, step, prior, claim, origins: r.origins, raised:r.raised };
}
function frame(r: Run, t: number, level: number, bpm: number): ExecutorFrame {
  const { step, prior, age } = indexAt(r, t, bpm);
  const x = r.x,
    cue = x.steps[step];
  // A timed chase scales the whole cue together so every part fits its beat.
  const duration = cueDuration(cue);
  const fade = x.mode === 'manual' ? duration : Math.min(duration, span(x, bpm));
  const envelope = r.off ? strength(r,t,level) / r.off.master : strength(r,t,1);
  return {
    handle: x.slot,
    step,
    phase: r.off ? 'release' : envelope < 1 ? 'attack' : undefined,
    ...(x.trackingPriority === undefined ? {} : { tracking: clock(r, step, prior, t - age, bpm) }),
    master: r.off?.master ?? (atFull(r) ? 1 : level),
    stepBeats: x.beat,
    envelope,
    cue,
    previous: prior === undefined ? undefined : x.steps[prior],
    mix: prior === undefined ? 1 : ramp(age, fade),
    level: strength(r, t, level),
    time: Math.max(0, t - r.born),
    cueAge: age,
    previousAge: x.mode === 'manual' ? t - (r.priorSince ?? r.since) : age + span(x, bpm),
    blend: x.blend,
    motion: x.motion,
  };
}
export function auditionExecutor(x: Executor, bpm: number, t: number, which?: number): ExecutorFrame {
  if (!x.steps.length) throw Error('Resolve the linked sequence before auditioning.');
  const exact = which !== undefined || x.mode === 'manual';
  const index = clamp((which ?? 1) - 1, 0, x.steps.length - 1);
  const r: Run = { x, step: 0, born: 0, since: 0, origin: 1, latched: true };
  if (exact)
    return {
      handle: x.slot,
      step: index,
      ...(x.trackingPriority === undefined ? {} : { tracking: clock(r, index, undefined, t, bpm) }),
      cue: x.steps[index],
      stepBeats: x.beat,
      mix: 1,
      level: x.level,
      time: t,
      cueAge: t,
      blend: x.blend,
      motion: x.motion,
    };
  const d = x.steps.length * span(x, bpm);
  return frame(r, x.mode === 'once' ? t % d : t, x.level, bpm);
}

/** Keep playback pixels entirely on the executor fader, including looks
 * with their own palette that can light up without any supporting layers. */
export function isolatedBackground(cue: Cue): Cue {
  // Empty IDs are invalid in a stored stack, so the synthetic background can
  // never inherit a tracked main-cue value by identity.
  return {
    ...cue,
    id: '',
    layers: [],
    focus: {},
    pixels: undefined,
    pixelTracks: undefined,
    tracking: undefined,
    recipes: undefined,
  };
}

/** Inspect one step over an empty stage. Multiply would absorb every color
 * against black, so display its filter color at the stored fader level.
 * Live auditions and the playback rack retain the programmed blend. */
export function isolatedExecutor(x: Executor, bpm: number, time: number, step = 1): ExecutorFrame {
  const image = auditionExecutor(x, bpm, time, step);
  if (image.blend === 'multiply') image.blend = 'replace';
  return image;
}

/** All times in seconds. Manual performance and deterministic replay share the same mixer. */
export class PlaybackRack {
  constructor(private readonly fixtures?: () => Show['fixtures']) {}
  private replayRig?: Show['fixtures'];
  private serial = 0;
  private runs = new Map<string, Run>();
  private levels = new Map<string, number>();
  private waiting = new Map<string, { x: Executor; at: number }>();
  private cursor = 0;
  private last = -1;
  private source?: TakeEvent[];
  private seen?: Executor[];
  private tempo = 0;
  get occupied() {
    return this.runs.size > 0 || this.waiting.size > 0;
  }
  get count() {
    return this.runs.size;
  }
  get queued() {
    return this.waiting.size;
  }
  level(x: Executor) {
    return this.levels.get(x.id) ?? x.level;
  }
  private get swopping() {
    for (const r of this.runs.values()) if (r.hold === 'swop') return true;
    return false;
  }
  private muted(r: Run, swopping: boolean) {
    return swopping && r.hold !== 'swop' && !r.x.controls?.protect;
  }
  status(x: Executor, t: number, bpm: number): PlaybackStatus {
    const r = this.runs.get(x.id);
    const level = this.level(x);
    const step = r ? indexAt(r, t, bpm) : { step: 0, progress: 0 };
    const muted = r && this.muted(r, this.swopping);
    return {
      level,
      step: step.step,
      progress: step.progress,
      on: !!r?.latched,
      tail: !!r?.off,
      bump: !!r?.hold,
      ...(r?.hold ? { hold: r.hold } : {}),
      ...(muted ? { muted } : {}),
      queued: this.waiting.has(x.id),
      output: r && !muted ? strength(r, t, level) : 0,
    };
  }
  reset() {
    this.replayRig = undefined;
    this.serial = 0;
    this.runs.clear();
    this.waiting.clear();
    this.levels.clear();
    this.source = this.seen = undefined;
    this.cursor = 0;
    this.last = -1;
    this.tempo = 0;
  }
  queue(x: Executor, at: number) {
    if (this.waiting.delete(x.id)) return false;
    this.waiting.set(x.id, { x, at });
    return true;
  }
  cancel() {
    this.waiting.clear();
  }
  private end(r: Run, t: number) {
    if (r.off) return;
    const master = atFull(r) ? 1 : this.level(r.x);
    const from = strength(r, t, this.level(r.x));
    r.hold = undefined;
    r.latched = false;
    if (!from || !r.x.release) this.runs.delete(r.x.id);
    else r.off = { at: t, from, master };
  }
  private expire(t: number, bpm: number) {
    for (const r of this.runs.values()) {
      if (!r.off && r.x.mode === 'once' && !r.hold) {
        const end = r.born + span(r.x, bpm) * r.x.steps.length;
        if (t >= end) this.end(r, end);
      }
      if (r.off && r.off.at + r.x.release <= t) this.runs.delete(r.x.id);
    }
  }
  change(x: Executor, action: EventType, t: number, bpm: number, value?: number, target?: ClaimTarget) {
    if (!x.steps.length) throw Error('Resolve the linked sequence before playback.');
    this.expire(t, bpm);
    const prior = this.runs.get(x.id);
    if (action === 'reclaim') {
      // Evaluate the destination at the event time, even after a seek. Exclude
      // fading releases and synthetic parent-to-cell interpolation claims.
      if (!target || !prior || prior.off || prior.x.trackingPriority === undefined) return false;
      const row: TrackingRow = {};
      const { step } = indexAt(prior, t, bpm);
      for (let i = 0; i <= step; i++) {
        const entries = prior.x.steps[i].tracking;
        if (entries && Object.hasOwn(entries, target.fixture)) Object.assign(row, entries[target.fixture]);
      }
      const attrs = rowAttributes(row).filter(
        (k) => row[k]!.value !== null && (target.attr === 'all' || k === target.attr),
      );
      if (!attrs.length) return false;
      const stamp: ClaimStamp = { at: t, serial: ++this.serial, action: 'reclaim' };
      // Published frame clocks retain the original ownership after a later button press.
      const selected = new Map(prior.selected);
      const next = new Map(selected.get(target.fixture));
      for (const attr of attrs) next.set(attr, stamp);
      selected.set(target.fixture, next);
      prior.selected = selected;
      return true;
    }
    if (action === 'assert') {
      if (prior && !prior.off && x.trackingPriority !== undefined) {
        prior.asserted = { at: t, serial: ++this.serial, action: 'assert' };
        prior.selected = undefined;
      }
      return;
    }
    if (action === 'level') {
      if (!Number.isFinite(value)) return;
      // Raising a parked explicit master can take intensity without
      // reclaiming pan or color. Legacy numeric-only desks keep GO order.
      if (prior && !prior.off && x.priorityClass && !this.level(x) && value! > 0)
        prior.raised = { at:t, serial:++this.serial, action:'raised' };
      this.levels.set(x.id, clamp(value!));
      return;
    }
    if (action === 'off') {
      this.waiting.delete(x.id);
      if (prior) this.end(prior, t);
      return;
    }
    if (action === 'release') {
      if (!prior?.hold) return;
      if (!prior.latched) this.end(prior, t);
      else {
        prior.hold = undefined;
        if (x.mode === 'once' && t >= prior.born + span(x, bpm) * x.steps.length) this.end(prior, t);
      }
      return;
    }
    if (action !== 'go' && prior && !prior.off) {
      prior.hold = action;
      return;
    }
    if (action === 'go') {
      this.waiting.delete(x.id);
      if (x.exclusive)
        for (const r of this.runs.values()) {
          if (r.x.id !== x.id && r.x.exclusive === x.exclusive) this.end(r, t);
        }
    }
    let r: Run;
    if (prior && !prior.off && x.mode === 'manual' && action === 'go') {
      r = prior;
      if (r.latched) {
        if (x.trackingPriority !== undefined) {
          const active = frame(r, t, this.level(x), bpm);
          r.origins =
            active.mix < 1
              ? captureMoves(
                  [...this.runs.values()].map((run) => frame(run, t, this.level(run.x), bpm)),
                  x.id,
                  this.replayRig ?? this.fixtures?.(),
                )
              : undefined;
        }
        r.priorSince = r.since;
        r.prior = x.steps.length > 1 ? r.step : undefined;
        r.step = (r.step + 1) % x.steps.length;
      }
      r.since = t;
      r.latched = true;
    } else {
      const level = this.level(x);
      r = {
        x,
        step: 0,
        born: t,
        since: t,
        origin: prior && level ? clamp(strength(prior, t, level) / level) : 0,
        hold: action === 'go' ? prior?.hold : action,
        latched: action === 'go',
      };
    }
    if (x.trackingPriority !== undefined) {
      r.priorStamps = r.stamps;
      r.stamps = [...(r.stamps?.slice(0, r.step) ?? []), { at: t, serial: ++this.serial }];
    }
    // Recalled lanes take priority over previously launched replace and motion lanes.
    this.runs.delete(x.id);
    this.runs.set(x.id, r);
  }
  held() {
    return [...this.runs.values()].filter((r) => r.hold).map((r) => r.x);
  }
  active() {
    return [...this.runs.values()].filter((r) => !r.off).map((r) => r.x);
  }
  advance(t: number, bpm: number, onGo?: (x: Executor, at: number) => void) {
    for (const item of [...this.waiting.values()].filter((v) => v.at <= t).sort((a, b) => a.at - b.at)) {
      this.change(item.x, 'go', item.at, bpm);
      onGo?.(item.x, item.at);
    }
    this.expire(t, bpm);
    return this.sample(t, bpm);
  }
  /** Inspect the current desk without firing pending GO events or expiring runs. */
  sample(t: number, bpm: number) {
    // Suppress contributions, including motion and tracked claims. The runs
    // stay on their own clocks and retain ownership stamps through a Swop.
    const swopping = this.swopping;
    const result: ExecutorFrame[] = [];
    for (const r of this.runs.values())
      if (!this.muted(r, swopping)) result.push(frame(r, t, this.level(r.x), bpm));
    return result;
  }
  /** Rebuild on seek, wrap or edits. No commands are issued to devices. */
  read(s: Show, t: number) {
    if (
      this.source !== s.take ||
      this.seen !== s.executors ||
      this.replayRig !== s.fixtures ||
      t < this.last ||
      this.tempo !== s.bpm
    ) {
      this.reset();
      this.replayRig = s.fixtures;
      this.source = s.take;
      this.seen = s.executors;
      this.tempo = s.bpm;
    }
    this.last = t;
    while (this.source && this.cursor < this.source.length && this.source[this.cursor].at <= t) {
      const e = this.source[this.cursor++];
      const x = this.seen?.find((x) => x.id === e.executor);
      if (x) this.change(resolveSequence(x, this.seen!), e.action, e.at, s.bpm, e.value, e.target);
    }
    return this.advance(t, s.bpm);
  }
}

/** Check event-time ownership in stable order before accepting take-editor changes. */
export function inactiveReclaim(s: Show) {
  if (!s.take?.some((e) => e.action === 'reclaim')) return;
  const rack = new PlaybackRack(() => s.fixtures);
  const byId = new Map(s.executors?.map((x) => [x.id, x]));
  for (const e of s.take) {
    const x = byId.get(e.executor);
    if (!x) continue;
    if (rack.change(resolveSequence(x, s.executors!), e.action, e.at, s.bpm, e.value, e.target) === false) return e;
  }
}

export class TakeRecorder {
  readonly events: TakeEvent[] = [];
  constructor(readonly start: number) {}
  append(at: number, x: Executor, action: EventType, value?: number, target?: ClaimTarget) {
    if (!Number.isFinite(at) || at < 0) return;
    const last = this.events.at(-1);
    const stamp = Math.max(last?.at ?? 0, at);
    const event: TakeEvent = { at: stamp, executor: x.id, action, ...(action === 'level' ? { value } : {}) };
    if (action === 'reclaim') {
      if (!target) throw Error('Choose a fixture for Assert.');
      event.target = { ...target };
    }
    if (action === 'level' && last?.action === action && last.executor === x.id && stamp - last.at < 0.025 &&
        (!x.priorityClass || (last.value !== 0 && value !== 0))) {
      last.value = value;
      return;
    }
    if (this.events.length >= maxTake) throw Error('Recording full. The first 8,192 actions were kept.');
    this.events.push(event);
  }
}
