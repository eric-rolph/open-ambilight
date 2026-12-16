import { PlayerCore } from './playerCore';
import type { PlayerPlan } from './playerPackage';
import { playerSignal } from './playerRenderer';
import { recordingAnalysis, recordingLength, recordingHash } from './nightfallRecording';
import { encodeDmx, type Patch } from './patch';
import type { Frame } from './engine';
import type { RoutePlan } from './dmxRoutes';
import { checkSavedLightingMode } from './fixtureImport';

export type ClockSetup = PlayerPlan & { rate: 40 | 44; bins?: Uint8Array };
export type PlaybackRequest =
  | { kind: 'init'; setup: ClockSetup; locate?: { time: number; index: number } }
  | { kind: 'command'; action: string; value?: number }
  | { kind: 'master'; value: number }
  | { kind: 'tempo'; master: number; bpm: number }
  | { kind: 'executor'; slot: number; action: 'go' | 'off' | 'assert' | 'level'; value?: number }
  | { kind: 'universe'; index: number }
  | { kind: 'arm'; address: string; layout: string; routes?: RoutePlan; pulse: number }
  | { kind: 'pulse'; pulse: number }
  | { kind: 'credit'; buffer: ArrayBuffer }
  | { kind: 'close' };
export type TimingEvent = {
  tick: number;
  time: number;
  state: ReturnType<PlayerCore['status']>['state'];
  blackout: boolean;
  cue: number;
  gapMs: number;
  skipped: number;
  previousWorkMs: number | null;
};
export type TimingHistory = { peak?: TimingEvent; events: TimingEvent[]; omitted: number };
export type PreviewPacket = {
  history?: TimingHistory;
  kind: 'frame';
  status: ReturnType<PlayerCore['status']>;
  handles: number[];
  index: number;
  data: Uint8Array<ArrayBuffer>;
  aim: Frame['aim'];
  fxTime?: number;
  matrixImage?: boolean;
  ticks: number;
  hz: number;
  peakGap: number;
  missed: number;
  cost: number;
  fps: number;
};
export type PlaybackResponse =
  PreviewPacket | { kind: 'closed' | 'connected' | 'error' | 'fatal' | 'stopping'; message: string };

/** Sampling follows the monotonic timeline. A late callback emits the current
 * frame once and retires missed deadlines instead of replaying them in a burst. */
export class PlaybackClock {
  private readonly interval: number;
  private last?: number;
  private gap = 0;
  private skipped = 0;
  private history: TimingHistory = { events: [], omitted: 0 };
  private changed = false;
  private count = 0;
  private since: number;
  ticks = 0;
  missed = 0;
  hz = 0;
  peakGap = 0;
  constructor(
    readonly rate: 40 | 44,
    public due: number,
  ) {
    if (!Number.isFinite(due)) throw Error('Invalid clock anchor.');
    if (rate !== 40 && rate !== 44) throw Error('Unsupported clock rate.');
    this.interval = 1000 / rate;
    this.since = due;
  }
  sample(now: number) {
    if (!Number.isFinite(now)) throw Error('Invalid clock sample.');
    if (now + 1e-6 < this.due) return false;
    const late = Math.floor((now - this.due + 1e-6) / this.interval);
    this.skipped = late;
    this.gap = this.last === undefined ? 0 : now - this.last;
    this.missed += late;
    this.due += (late + 1) * this.interval;
    if (this.last !== undefined) this.peakGap = Math.max(this.peakGap, now - this.last);
    this.last = now;
    if (now - this.since >= 1000) {
      this.hz = (this.count * 1000) / (now - this.since);
      this.since = now;
      this.count = 0;
    }
    this.ticks++;
    this.count++;
    return true;
  }

  /** Record the first frame *after* a gap, even if the display has no credit.
   * The preceding work includes serialization. It cannot identify an OS stall. */
  record(status: ReturnType<PlayerCore['status']>, previousWorkMs: number | null) {
    const peak = this.gap > (this.history.peak?.gapMs ?? 0);
    if (!peak && !this.skipped) return;
    const { time, state, cue, blackout } = status;
    const event = {
      tick: this.ticks, time, state, cue, blackout,
      gapMs: this.gap, skipped: this.skipped, previousWorkMs,
    };
    if (peak) this.history.peak = event;
    if (this.skipped) {
      if (this.history.events.length === 64) {
        this.history.events.shift();
        this.history.omitted++;
      }
      this.history.events.push(event);
    }
    this.changed = true;
  }

  takeHistory(): TimingHistory | undefined {
    if (!this.changed) return;
    this.changed = false;
    return { ...this.history, events: this.history.events.slice() };
  }
}

export function playbackCore({ show, mode, audio, bins, sensitivity }: ClockSetup) {
  if (
    !['clock', 'nightfall', 'recording'].includes(audio) ||
    !Number.isFinite(sensitivity) ||
    sensitivity < 0.2 ||
    sensitivity > 3
  )
    throw Error('Invalid player settings.');
  const n = bins?.length ?? 0;
  if (
    n > 128 * 1024 * 1024 ||
    n % 256 ||
    (n > 0 && audio !== 'recording') ||
    (n > 0 && Math.abs(n / (256 * 40) - show.duration) > 0.13)
  )
    throw Error('Invalid recording length.');
  const measured = show.beatSha256 === recordingHash && Math.abs(show.duration - recordingLength) < 0.001;
  if (!measured && audio === 'recording' && !bins?.length) throw Error('Missing recording data.');
  if (
    !measured &&
    mode === 'stack' &&
    audio === 'clock' &&
    show.cues.slice(1).some((c) => c.trigger?.kind === 'hit')
  )
    throw Error('A stack with hit triggers needs measured music. Attach the recording first.');
  return new PlayerCore(
    show,
    mode,
    measured
      ? (t) => recordingAnalysis(t, sensitivity)
      : playerSignal({ show, mode, audio, sensitivity }, bins ?? new Uint8Array()),
  );
}

export function checkPlaybackOutput(core: PlayerCore, rate: number, layout: string) {
  const { patch } = core;
  if (rate !== 40 || core.status().state !== 'ready' || !patch.universes.length || layout !== patch.layoutKey)
    throw Error('Review a stopped, dark 40 Hz session with the current patch.');
  for (const { custom, fixture } of patch.rows) {
    if (custom) checkSavedLightingMode(custom.mode);
    if (!fixture.enabled && (custom?.hold || fixture.profile === 'head'))
      throw Error('Review muted moving fixtures first.');
  }
}

export function packPreview(
  patch: Patch,
  frame: Frame,
  wire: Uint8Array,
  index: number,
  returned?: ArrayBuffer,
) {
  if (!Number.isInteger(index) || !patch.universes[index]) throw Error('Unknown universe.');
  const size = 512 + 3 * patch.pixels;
  const data = returned?.byteLength === size ? new Uint8Array(returned) : new Uint8Array(size);
  // OAD1 and OAD2 share the same header and directory.
  const start = 10 + 514 * index;
  if (wire.length < start + 512) throw Error('Incomplete universe.');
  data.set(wire.subarray(start, start + 512));
  let i = 512;
  for (const { id, fixture } of patch.rows) {
    const n = fixture.ledCount * 3,
      rgb = frame.rgb.get(id);
    if (rgb?.length === n) data.set(rgb, i);
    else data.fill(0, i, i + n);
    i += n;
  }
  return data;
}

export function unpackPreview(patch: Patch, packet: PreviewPacket): Frame {
  let offset = 512;
  const rgb = new Map<string, Uint8Array>();
  for (const { id, fixture } of patch.rows) {
    const end = offset + 3 * fixture.ledCount;
    rgb.set(id, packet.data.subarray(offset, end));
    offset = end;
  }
  return { rgb, aim: packet.aim, fxTime: packet.fxTime, matrixImage: packet.matrixImage };
}
export function outputFrame(core: PlayerCore, now: number, reuse?: Uint8Array<ArrayBuffer>) {
  const frame = core.tick(now);
  return encodeDmx(core.patch, frame.rgb, core.status().blackout, frame.aim, reuse);
}
