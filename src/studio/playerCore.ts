import type { AudioAnalysisFrame } from '../types';
import { CueStack } from './cueStack';
import { ShowEngine, type Frame } from './engine';
import { PlaybackRack } from './executorRuntime';
import { resolveSequence } from './executors';
import { clamp, cueAt, validateShow, type Show } from './model';
import { buildPatch, type Patch } from './patch';
import { cueDuration } from './transition';

export type PlayerMode = 'timeline' | 'stack';
export type ExternalPosition = { locked: boolean; generation: number; position: number | null };
type State = 'ready' | 'playing' | 'paused' | 'ended' | 'stopped';

/**
 * One detached show. The host timestamp (milliseconds) always drives motor
 * travel. In chase mode only external frames can advance the timeline.
 * Track time, elapsed stack time and audio probe positions are in seconds.
 * Frames are borrowed until the next tick. The caller owns all transport I/O.
 */
export class PlayerCore {
  readonly patch: Patch;
  private readonly show: Show;
  private readonly engine: ShowEngine;
  private readonly stack?: CueStack;
  private readonly take?: PlaybackRack;
  private manual?: PlaybackRack;
  /** The stage gets simulated beam poses. Network output only ever sees outputAim. */
  get preview(): Frame {
    if (this.view === 'output') throw Error('This player does not render a stage preview.');
    return this.blackout ? this.dark : this.engine.frame;
  }
  /** A read-only stage projection of the same tick that fed the encoder. */
  motorPreview(): Frame {
    return this.blackout ? this.dark : this.engine.motorPreview(this.show.fixtures, this.status().time);
  }
  setMaster(value: number) {
    if (!(Number.isFinite(value) && value >= 0 && value <= 1))
      throw Error('Use a master level from 0 to 100%.');
    this.show.master = value;
    this.dirty = true;
  }
  tempo(master: number, bpm: number) {
    this.engine.speedMasters.set(master, bpm);
    this.dirty = true;
  }
  operate(slot: number, action: 'go' | 'off' | 'level' | 'assert', value?: number) {
    if (this.take) throw Error('Recorded takes own the playbacks on this timeline.');
    const bank = this.show.executors ?? [];
    const handle = bank.find((x) => x.slot === slot);
    if (!handle || !['go', 'off', 'level', 'assert'].includes(action))
      throw Error('Choose a valid playback.');
    if (action === 'level' && (!Number.isFinite(value) || value! < 0 || value! > 1))
      throw Error('Use a fader level from 0 to 100%.');
    if (this.state !== 'playing' || this.blackout) throw Error('Start playback before operating a fader.');
    (this.manual ??= new PlaybackRack()).change(
      resolveSequence(handle, bank),
      action,
      this.motionMs / 1000,
      this.show.bpm,
      value,
    );
    this.dirty = true;
  }
  handles() {
    if (this.state === 'ended' || this.state === 'stopped') return [];
    return this.manual?.active().map((x) => x.slot) ?? [];
  }
  // The 3D preview has its own yoke positions (including audience looks).
  // Only the physical aim map can cross the player boundary.
  private readonly output: Frame;
  private readonly dark: Frame;
  private state: State = 'ready';
  private manualBlackout = false;
  private lastMs = 0;
  private originMs = 0;
  private timeline = 0;
  private motionMs = 0;
  private dirty = true;
  private externalMode?: boolean;
  private generation = 0;
  private chasePosition = 0;
  private syncHold = false;

  constructor(
    show: Show,
    readonly mode: PlayerMode,
    private readonly audioAt: (seconds: number) => AudioAnalysisFrame,
    private readonly view: 'stage' | 'output' = 'stage',
  ) {
    if (mode !== 'timeline' && mode !== 'stack') throw Error('Choose timeline or stack playback.');
    this.show = validateShow(structuredClone(show));
    this.patch = buildPatch(this.show.fixtures);
    if (!this.patch.valid) throw Error('Invalid player patch. ' + this.patch.errors[0]);
    if (mode === 'stack') {
      this.stack = new CueStack(this.show.cues);
      this.stack.tick(0, this.show.bpm); // Prime beat countdowns before the first GO.
    } else if (this.show.take?.length) this.take = new PlaybackRack();
    this.engine = this.prepare(new ShowEngine(undefined, view));
    this.output = { rgb: this.engine.frame.rgb, aim: this.engine.outputAim };
    this.dark = { rgb: new Map(), aim: this.engine.outputAim, fxTime: -1 };
    for (const [id, rgb] of this.output.rgb) this.dark.rgb.set(id, new Uint8Array(rgb.length));
  }

  private prepare(engine: ShowEngine) {
    engine.prepare(this.show.fixtures);
    // Loading a detached show starts a fresh output history. The encoder treats
    // any aim on a muted unit as a previously held live pose, including in the
    // first dark frame. Render skips muted drives for this snapshot's lifetime.
    // Keep the stage model's preview poses separate.
    for (const f of this.show.fixtures) if (!f.enabled) engine.outputAim.delete(f.id);
    return engine;
  }

  /** Detached, independent point seeks. Only the private validated rig and
   * patch survive. Start motors, effect histories and recorded actions anew.
   * The caller supplies an independent music sample at each timestamp. */
  static pointPreview(show: Show, audioAt: (seconds: number) => AudioAnalysisFrame) {
    const player = new PlayerCore(show, 'timeline', audioAt);
    player.command('go', 0);
    let first = true;
    return (time: number) => {
      if (time >= player.show.duration) throw Error('Choose a time inside the show.');
      player.command('seek', 0, time);
      player.take?.reset();
      const engine = first ? player.engine : player.prepare(new ShowEngine());
      first = false;
      return { preview: player.renderTick(engine), cue: player.current + 1 };
    };
  }

  private get blackout() {
    return (
      this.manualBlackout ||
      this.chasePosition < 0 ||
      this.state === 'ready' ||
      this.state === 'ended' ||
      this.state === 'stopped'
    );
  }

  private get time() {
    return this.stack?.time ?? this.timeline;
  }

  private get current() {
    return this.stack?.current ?? cueAt(this.show.cues, this.timeline);
  }

  private mix(i: number) {
    if (this.stack) return this.stack.mix;
    const cue = this.show.cues[i];
    const duration = cueDuration(cue);
    return i && duration ? clamp((this.timeline - cue.time) / duration) : 1;
  }

  status() {
    const i = this.current;
    const cue = this.show.cues[i];
    const done = this.state === 'stopped' || this.state === 'ended';
    const next = this.stack?.next ?? i + 1;
    const standby = !done && this.show.cues[next];
    return {
      state: this.state,
      mode: this.mode,
      cue: i + 1,
      name: cue.name,
      next: standby ? next + 1 : 0,
      time: this.time,
      duration: this.show.duration,
      age: this.stack?.age ?? this.timeline - cue.time,
      mix: this.mix(i),
      automatic: !done && !!this.stack?.automatic,
      remaining: !standby ? null : this.stack ? this.stack.remaining : standby.time - this.timeline,
      detail: done
        ? this.state
        : (this.stack?.status ?? (this.take ? 'Timeline with recorded take' : 'Timeline')),
      blackout: this.blackout,
      manualBlackout: this.manualBlackout,
      syncHold: this.syncHold,
      preRoll: this.chasePosition < 0 && !done,
    };
  }

  private checkClock(nowMs: number, external?: ExternalPosition) {
    if (!Number.isFinite(nowMs) || nowMs < this.lastMs)
      throw Error('Player timestamps must be finite, nonnegative and monotonic.');
    const chase = external !== undefined;
    if (this.externalMode !== undefined && this.externalMode !== chase)
      throw Error('The player clock source cannot change during a session.');
    if (chase && this.stack) throw Error('External timecode requires timeline playback.');
    if (
      chase &&
      (!external ||
        typeof external.locked !== 'boolean' ||
        !Number.isSafeInteger(external.generation) ||
        external.generation < 0 ||
        (external.position === null ? external.locked : !Number.isFinite(external.position)))
    )
      throw Error('Invalid external timecode sample.');
    this.externalMode = chase;
  }

  private locate(position: number) {
    this.chasePosition = position;
    this.timeline = Math.max(0, Math.min(this.show.duration, position));
    this.state = position >= this.show.duration ? 'ended' : 'playing';
    this.dirty = true;
  }

  private follow(nowMs: number, external: ExternalPosition) {
    if (this.state !== 'playing' || this.manualBlackout) return;
    // The input can lose and regain lock between renders. Its generation
    // catches these discontinuities even when both sampled frames are locked.
    if (
      !external.locked ||
      external.position === null ||
      external.generation !== this.generation ||
      external.position < this.chasePosition
    ) {
      this.syncHold = true;
      this.state = 'paused';
      return;
    }
    if (this.chasePosition >= 0) this.motionMs += nowMs - this.lastMs;
    this.locate(external.position);
  }

  // The running timeline uses an absolute anchor, so dropped frames never
  // stretch a song. The motor clock excludes paused time and does not seek.
  private advance(nowMs: number, sample = false) {
    if (this.externalMode || this.state !== 'playing' || this.manualBlackout || nowMs === this.lastMs) return;
    const delta = nowMs - this.lastMs;
    let audio: AudioAnalysisFrame | undefined;
    if (this.stack) {
      if (sample) audio = this.audioAt(this.stack.time + delta / 1000);
      this.stack.tick(nowMs, this.show.bpm, audio);
      if (this.stack.paused) {
        // CueStack deliberately suspends automatic calls after a long stall.
        this.state = 'paused';
        return;
      }
    } else {
      this.timeline = Math.min(this.show.duration, (nowMs - this.originMs) / 1000);
      if (this.timeline >= this.show.duration) this.state = 'ended';
    }
    this.motionMs += delta;
    this.dirty = true;
    return audio;
  }

  private start(nowMs: number, external?: ExternalPosition) {
    if (external) {
      if (!external.locked || external.position === null)
        throw Error('Wait for timecode lock before following the source.');
      if (external.position >= this.show.duration && !this.manualBlackout)
        throw Error('Locate the source before the end of the timeline.');
      this.syncHold = false;
      this.generation = external.generation;
      this.locate(external.position);
      return;
    }
    if (this.stack) this.stack.resume(nowMs);
    else {
      if (this.timeline >= this.show.duration) throw Error('Seek before the end of the timeline to play.');
      this.originMs = nowMs - this.timeline * 1000;
    }
    this.state = 'playing';
  }

  command(action: string, nowMs: number, value?: number, external?: ExternalPosition) {
    this.checkClock(nowMs, external);
    if (this.state === 'stopped') throw Error('Player stopped. Start a new player.');
    if (action !== 'seek' && action !== 'load' && value !== undefined)
      throw Error('Only seek and load take a value.');
    if (this.manualBlackout && !['blackout', 'restore', 'stop'].includes(action))
      throw Error('Restore the blackout before changing playback.');
    const stack = this.stack;
    switch (action) {
      case 'stop':
        this.state = 'stopped';
        this.manualBlackout = false;
        this.syncHold = false;
        break;
      case 'blackout':
        this.advance(nowMs);
        if (stack?.started) stack.pause();
        this.manualBlackout = true;
        break;
      case 'restore':
        if (!this.manualBlackout) throw Error('No manual blackout to restore.');
        if (this.state === 'playing') this.start(nowMs, external);
        this.manualBlackout = false;
        break;
      case 'pause':
        if (this.state !== 'playing') throw Error('Pause requires active playback.');
        this.advance(nowMs);
        stack?.pause();
        if (this.state === 'playing') this.state = 'paused';
        break;
      case 'resume':
        if (this.state !== 'paused') throw Error('Resume requires paused playback.');
        this.start(nowMs, external);
        break;
      case 'seek':
        if (external) throw Error('Locate on the external timecode source.');
        if (stack) throw Error('Seek is only available on the timeline.');
        if (value === undefined || !Number.isFinite(value) || value < 0 || value > this.show.duration)
          throw Error('Seek to a time within the show in seconds.');
        if (this.state === 'playing') this.motionMs += nowMs - this.lastMs;
        if (this.state === 'ended') this.state = 'ready';
        if (this.state === 'playing' && value === this.show.duration) this.state = 'ended';
        this.timeline = value;
        this.originMs = nowMs - value * 1000;
        this.dirty = true;
        break;
      case 'load':
        if (!stack) throw Error('Load is only available in stack mode.');
        if (value === undefined || !Number.isInteger(value) || !stack.load(value - 1))
          throw Error('Load a cue number from 1 to ' + this.show.cues.length + '.');
        // Cancel the previous automatic trigger before advancing the clock.
        this.advance(nowMs);
        break;
      case 'hold':
        if (!stack?.hold()) throw Error('Hold requires a pending automatic stack cue.');
        this.advance(nowMs);
        break;
      case 'back':
      case 'go':
        if (!stack) {
          if (action === 'back') throw Error('Back is only available in stack mode.');
          if (this.state === 'playing') throw Error('Timeline is already playing.');
          if (external && this.state === 'paused') throw Error('Use Resume to rejoin external timecode.');
          this.start(nowMs, external);
          break;
        }
        // CueStack samples the outgoing age itself. Ticking first could call
        // an automatic cue and then skip it on the same manual GO.
        if (action === 'back' ? !stack.back(nowMs) : !stack.go(nowMs))
          throw Error(action === 'back' ? 'No previous stack cue.' : 'No next stack cue. Load a cue first.');
        if (this.state === 'playing') this.motionMs += nowMs - this.lastMs;
        this.state = 'playing';
        this.dirty = true;
        break;
      default:
        throw Error('Unknown player command.');
    }
    this.lastMs = nowMs;
  }

  tick(nowMs: number, external?: ExternalPosition, probe?: import('./renderProbe').RenderProbe): Frame {
    this.checkClock(nowMs, external);
    if (external) this.follow(nowMs, external);
    const sample = this.advance(nowMs, true);
    this.lastMs = nowMs;
    if (this.blackout) return this.dark;
    if (!this.dirty) return this.output;
    const frame = this.renderTick(this.engine, sample, probe);
    this.output.fxTime = frame.fxTime;
    this.dirty = false;
    return this.output;
  }

  private renderTick(engine: ShowEngine, sample?: AudioAnalysisFrame, probe?: import('./renderProbe').RenderProbe) {
    const { show, stack, time } = this;
    const i = this.current;
    const cue = show.cues[i];
    const previous = show.cues[stack?.previous ?? i - 1];
    const age = stack?.age ?? time - cue.time;
    const fxTime = stack ? cue.time + age : time;
    return engine.render({
      probe,
      show,
      cue,
      time,
      cueAge: age,
      previous,
      previousAge: stack?.previousAge ?? (previous ? time - previous.time : undefined),
      mix: this.mix(i),
      recall: stack?.recall,
      motionTime: this.motionMs / 1000,
      audio: sample ?? this.audioAt(time),
      blackout: false,
      executors: this.take?.read(show, time) ?? this.manual?.advance(this.motionMs / 1000, show.bpm),
      fxTime: stack && fxTime >= (show.cues[i + 1]?.time ?? show.duration) ? -1 : fxTime,
    });
  }
}
