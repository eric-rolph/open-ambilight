import type { AudioAnalysisFrame } from '../types';
import { clamp, numberIn, triggerLabel, validateTrigger, type Cue, type CueTrigger } from './model';
import { cueDuration, validateTransition } from './transition';

const inputs = { kick: 'kickOnset', snare: 'snareOnset', hat: 'hihatOnset', bass: 'bass' } as const;
const stallMs = 5000;
// Summing fractional frames across a two-hour cue can lose a fraction of
// a microsecond. Do not defer an exact deadline to the next display frame.
const tolerance = 1e-6;

/** One identity per successful GO, even if the operator repeats the cue.
 * Interrupted fades stay in the same chain, without retaining the history. */
export type Recall = Readonly<{
  chain: symbol;
  interrupted: boolean;
  origin?: number;
  originAge: number;
  /** Immediate departure, even after the fade or when a GO interrupts a chain. */
  from?: number;
  fromAge: number;
}>;
export function nextRecall(prior?: Recall, origin?: number, age = 0): Recall {
  return {
    chain: prior?.chain ?? Symbol(),
    interrupted: !!prior,
    origin: prior?.origin ?? origin,
    originAge: (prior?.originAge ?? 0) + age,
    from: origin,
    fromAge: age,
  };
}

/**
 * A live stack is a snapshot of the cue timings. It never seeks the timeline.
 * Host timestamps are monotonic milliseconds. All exposed times are seconds.
 * Pause on visibility loss or blackout and supply audio only while it is live.
 */
export class CueStack {
  private readonly steps: Pick<Cue, 'fade' | 'trigger'>[];
  private index: number;
  private standby: number;
  private outgoing = -1;
  private outgoingAge = 0;
  private token = nextRecall();
  private delay?: CueTrigger;
  private state: 'Ready' | 'Loaded' | 'Manual' | 'Held' = 'Ready';
  private last?: number;
  private stopped = false;
  private speed = 1;
  private elapsed = 0;
  private clock = 0;
  private fade = 0;
  private beats = 0;
  private bpm = 0;
  private live = false;
  private low = false;
  private level = 0;

  constructor(cues: readonly Cue[], current = 0) {
    if (!Number.isInteger(current) || !cues[current])
      throw Error('Choose a starting cue for the live stack.');
    this.steps = cues.map(({ fade, trigger, transition, recipes }) => {
      if (!numberIn(fade, 0, 120)) throw Error('Use a cue fade of 0–120 seconds.');
      if (trigger !== undefined) validateTrigger(trigger);
      if (transition !== undefined) validateTransition(transition);
      return { fade: cueDuration({ fade, transition, recipes }), trigger: trigger && { ...trigger } };
    });
    this.index = this.standby = current;
  }

  get current() {
    return this.index;
  }
  get next() {
    return this.standby;
  }
  get previous() {
    return this.mix < 1 ? this.outgoing : -1;
  }
  get previousAge() {
    return this.outgoingAge + this.elapsed;
  }
  get recall() {
    return this.token;
  }
  get mix() {
    return this.elapsed + tolerance >= this.fade ? 1 : this.elapsed / this.fade;
  }
  get time() {
    return this.clock;
  }
  get age() {
    return this.elapsed;
  }
  get rate() {
    return this.speed;
  }
  get started() {
    return this.last !== undefined;
  }
  get paused() {
    return this.stopped;
  }
  get automatic() {
    return this.delay !== undefined;
  }
  get signalLevel() {
    return this.level;
  }
  get listening() {
    return this.low;
  }

  get status() {
    if (this.paused) return 'Paused';
    if (this.next < 0) return 'End of stack';
    if (!this.delay) return this.state + ' · GO';
    if (this.delay.kind === 'beats' && !this.bpm) return 'Waiting for tempo';
    if (this.delay.kind !== 'hit') return triggerLabel(this.delay);
    if (!this.live) return 'Waiting for audio';
    return this.low ? 'Listening' : 'Waiting for signal to fall';
  }

  // A follow includes the actual fade, even if the operator finished it early.
  private get target() {
    if (!this.delay) return 0;
    return this.delay.value + (this.delay.kind === 'follow' ? this.fade : 0);
  }
  get progress() {
    if (!this.delay) return 0;
    if (this.delay.kind === 'hit') return clamp((this.level * 100) / this.delay.value);
    const value = this.delay.kind === 'beats' ? this.beats : this.elapsed;
    return this.target === 0 ? 1 : clamp(value / this.target);
  }
  /** Estimated wall seconds at the present rate and tempo. */
  get remaining(): number | null {
    if (!this.delay || this.delay.kind === 'hit') return null;
    if (this.delay.kind === 'beats') {
      if (!this.bpm) return null;
      return (Math.max(0, this.target - this.beats) * 60) / this.bpm / this.speed;
    }
    return Math.max(0, this.target - this.elapsed) / this.speed;
  }

  setRate(multiplier: number) {
    if (Number.isFinite(multiplier)) this.speed = clamp(multiplier, 0.25, 4);
  }
  private resetSignal() {
    this.level = 0;
    this.low = this.live = false;
  }
  /** Loading a standby takes control from any outstanding automatic advance. */
  load(index: number) {
    if (!Number.isInteger(index) || !this.steps[index]) return false;
    this.hold();
    this.standby = index;
    this.state = 'Loaded';
    return true;
  }
  hold() {
    if (!this.delay) return false;
    this.delay = undefined;
    this.resetSignal();
    this.state = 'Held';
    return true;
  }
  finish() {
    if (this.mix === 1) return false;
    this.fade = this.elapsed;
    return true;
  }
  pause() {
    this.stopped = true;
    this.resetSignal();
  }
  resume(nowMs: number) {
    if (!this.paused || !this.validStamp(nowMs)) return;
    if (this.started) this.last = nowMs;
    this.stopped = false;
  }
  private validStamp(nowMs: number) {
    return Number.isFinite(nowMs) && nowMs >= (this.last ?? 0);
  }
  private advance(deltaMs: number) {
    const seconds = (deltaMs * this.speed) / 1000;
    this.elapsed += seconds;
    this.clock += seconds;
    return seconds;
  }
  /** Explicit GO also resumes. An invalid target never wraps or changes state. */
  go(nowMs: number, index = this.standby) {
    if (!this.validStamp(nowMs) || !Number.isInteger(index) || !this.steps[index]) return false;
    // Manual GO can land between frames. Sample the outgoing look without
    // checking its canceled trigger or adding time spent paused or suspended.
    if (!this.paused && this.last !== undefined && nowMs - this.last <= stallMs)
      this.advance(nowMs - this.last);
    this.token = nextRecall(this.mix < 1 ? this.token : undefined, this.index, this.elapsed);
    this.outgoing = this.index;
    this.outgoingAge = this.elapsed;
    this.index = index;
    this.fade = this.steps[index].fade;
    this.elapsed = this.beats = 0;
    this.standby = index + 1 < this.steps.length ? index + 1 : -1;
    this.delay = this.steps[this.standby]?.trigger;
    this.state = 'Manual';
    this.last = nowMs;
    this.stopped = false;
    this.resetSignal();
    return true;
  }
  back(nowMs: number) {
    if (!this.go(nowMs, this.index - 1)) return false;
    // An automatic recall must not immediately undo the operator's Back.
    this.hold();
    return true;
  }

  private hit(trigger: Extract<CueTrigger, { kind: 'hit' }>, audio?: AudioAnalysisFrame) {
    const sample = audio?.[inputs[trigger.signal]];
    if (audio?.active !== true || typeof sample !== 'number' || !numberIn(sample, 0, 1)) {
      this.resetSignal();
      return false;
    }
    this.live = true;
    this.level = sample;
    if (this.level >= trigger.value / 100) return this.low;
    // Never arm from the outgoing cue, paused input or a silent dropout.
    this.low = true;
    return false;
  }

  /** At most one recall per positive clock step. No overdue time is carried
   * into the next cue, including chains of zero-delay follows. */
  tick(nowMs: number, bpm: number, audio?: AudioAnalysisFrame): boolean {
    if (!this.validStamp(nowMs)) return false;
    this.bpm = numberIn(bpm, 40, 240) ? bpm : 0;
    if (this.paused || this.last === undefined || nowMs === this.last) return false;
    const delta = nowMs - this.last;
    if (delta > stallMs) {
      this.pause();
      return false;
    }
    this.last = nowMs;
    const seconds = this.advance(delta);
    const trigger = this.delay;
    if (!trigger) return false;
    if (trigger.kind === 'hit') return this.hit(trigger, audio) && this.go(nowMs);
    if (trigger.kind === 'beats') {
      this.beats += (seconds * this.bpm) / 60;
      return this.beats + tolerance >= trigger.value && this.go(nowMs);
    }
    return this.elapsed + tolerance >= this.target && this.go(nowMs);
  }
}
