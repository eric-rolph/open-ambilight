import type { Recall } from './cueStack';
import type { Playback } from './engine';
import { blendPose, type Aim } from './heads';
import { planMarks, type MarkLane, type MarkPlan } from './marks';
import type { Cue, Fixture, Show } from './model';

type Pose = { preview: Aim; physical: Aim };
type Sample = (f: Fixture, index: number, time: number, age: number, live: boolean) => Pose;
type Departure = { pose: Pose; lanes: MarkLane[] };
type Move = {
  plan: MarkPlan;
  initial: Pose;
  goal: Pose;
  /** Seconds into travel on GO. Undefined until the operator calls the source. */
  offset?: number;
  last?: Pose;
};

function copy<K extends MarkLane>(to: Aim, from: Aim, key: K) {
  to[key] = from[key];
  if (key === 'framing') to.native = from.native;
  if (key === 'gobo') {
    to.rotation = from.rotation;
    to.fixedGobo = from.fixedGobo;
    to.indexedGobo = from.indexedGobo;
    to.secondGobo = from.secondGobo;
    to.prism1 = from.prism1;
    to.prism2 = from.prism2;
  }
}

/** Timeline samples are a pure function of the cue and clock. A live GO can
 * shorten a hold or jump over the source entirely, so only carry positions
 * actually submitted on the preceding call. No chain of older calls is kept. */
export class MarkRuntime {
  private readonly cues: Cue[];
  private readonly indices = new Map<string, number>();
  private readonly plans: MarkPlan[];
  private index = -1;
  private token?: Recall;
  private moves = new Map<number, Move>();
  private departures = new Map<number, Departure>();
  private seconds = 0;
  marking = false;

  constructor(
    private readonly show: Show,
    private readonly bpm: number,
  ) {
    this.cues = show.cues;
    this.plans = planMarks(show).filter((p) => p.status === 'ready');
    if (this.plans.length) this.cues.forEach((cue, i) => this.indices.set(cue.id, i));
  }

  matches(show: Show, bpm: number) {
    return show === this.show && show.cues === this.cues && bpm === this.bpm;
  }

  overlay(cue: Cue) {
    return this.cues[this.indices.get(cue.id)!] !== cue;
  }

  begin(p: Playback, sample: Sample, frozen: (id: string) => Partial<Pose> | undefined, skipped?: number) {
    if (!this.plans.length) return false;
    this.marking = false;
    const index = this.indices.get(p.cue.id) ?? -1;
    const token = p.recall;
    const age = p.cueAge ?? Math.max(0, p.time - p.cue.time);
    this.seconds = age;
    if (this.index === index && this.token === token) return !!(this.moves.size || this.departures.size);
    const prior = this.moves;
    const from = skipped ?? token?.from ?? (p.previous && this.indices.get(p.previous.id)) ?? -1;
    const fromAge = (skipped === undefined ? token?.fromAge : token?.originAge) ?? 0;
    const live = !!token && from >= 0;
    const continuous = live && from === this.index;
    this.moves = new Map();
    this.departures.clear();
    if (continuous) {
      for (const [i, move] of prior)
        if (move.last) this.departures.set(i, { pose: move.last, lanes: move.plan.mark.lanes });
    }
    this.index = index;
    this.token = token;
    for (const plan of this.plans) {
      const { fixture: i, target, source, dark, start, mark } = plan;
      if (index < dark || index > target || (token && index === target)) continue;
      const f = p.show.fixtures[i];
      const old = continuous ? prior.get(i) : undefined;
      if (old?.plan === plan && index > from && index !== source) {
        // The operator can take over a running timeline, so carry the clock
        // only if the departure had already reached the source cue.
        if (from < source) old.offset = undefined;
        else if (old.offset !== undefined) old.offset += fromAge;
        this.moves.set(i, old);
        continue;
      }
      const goal = sample(f, target, this.cues[target].time, 0, false);
      if (index === target) {
        // Blend into the running look from its marked opening rather than
        // the intervening dark cue's park position, including on direct seeks.
        this.departures.set(i, { pose: goal, lanes: mark.lanes });
        continue;
      }
      const held = token && frozen(f.id);
      const priorCue = live ? from : dark - 1;
      const at = live ? Math.max(0, p.time - age) : this.cues[dark].time;
      const elapsed = live ? fromAge : at - (this.cues[priorCue]?.time ?? 0);
      const initial =
        old?.last ??
        (held?.preview && held.physical
          ? { preview: held.preview, physical: held.physical }
          : sample(f, priorCue, at, elapsed, live));
      this.moves.set(i, {
        plan,
        initial,
        goal,
        offset: token && index !== source ? undefined : this.cues[index].time - start,
      });
    }
    return !!(this.moves.size || this.departures.size);
  }

  /** Applied to a fresh outgoing pose before the incoming cue's individual
   * pan, tilt and beam clocks. Unmarked attributes retain their own clocks. */
  depart(i: number, aim: Aim, preview: boolean) {
    const state = this.departures.get(i);
    if (!state) return;
    for (const lane of state.lanes) copy(aim, preview ? state.pose.preview : state.pose.physical, lane);
  }

  apply(i: number, f: Fixture, rgb: Uint8Array, preview: Aim, physical: Aim, overridden: boolean) {
    const state = this.moves.get(i);
    if (!state) return;
    if (overridden) {
      state.last = undefined;
      return;
    }
    const { plan, initial, goal, offset } = state;
    const t = offset === undefined ? -1 : this.seconds + offset;
    const span = plan.mark.duration;
    // Also keep rendering the last fraction of yoke deceleration on a manual hold.
    if (this.token && offset !== undefined && t < span + Math.max(plan.mark.settle, 0.8)) this.marking = true;
    // Keep decimal snap times stable after subtracting long cue timestamps.
    const fraction = t < -1e-9 ? 0 : t >= span - 1e-9 ? 1 : Math.max(0, t) / span;
    // A late dimmer, interrupted crossfade or unplanned source must never
    // permit motion through a visible beam. Check every cell of the head.
    let pose = initial;
    if (rgb.some(Boolean)) {
      if (this.token && state.last) pose = state.last;
    } else if (fraction === 1) pose = goal;
    else if (fraction > 0) {
      pose = {
        preview: blendPose(f, initial.preview, goal.preview, fraction),
        physical: blendPose(f, initial.physical, goal.physical, fraction),
      };
    }
    for (const lane of plan.mark.lanes) {
      copy(preview, pose.preview, lane);
      copy(physical, pose.physical, lane);
    }
    state.last = { preview, physical };
  }
}
