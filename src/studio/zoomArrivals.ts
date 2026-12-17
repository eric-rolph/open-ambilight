import type { Frame } from './engine';
import { equipment } from './equipment';
import { zoomTravel } from './fixtureRates';
import { clamp, type Fixture, type Show } from './model';
import { PlayerCore } from './playerCore';
import { PLAYER_RATE } from './playerPackage';
import { playerSignal } from './playerRenderer';
import type { TravelProbe } from './referenceTravel';
import type { RenderProbe } from './renderProbe';
import { cueDuration } from './transition';

/** Rehearsal tolerance in degrees. This is not a manufacturer's specification. */
export const zoomTolerance = 0.5;

/** All angles in degrees. Timestamps are absolute show seconds. The first
 * frame is the first packet owned by this cue, not a synthetic seek at GO. */
export type ZoomCheck = {
  index: number;
  fixture: number;
  startZoom: number; // last output before GO, or the opening pose
  goTarget: number;
  goZoom: number;
  goLate: number;
  requestedZoom: number; // before the lens stops
  targetZoom: number;
  actualZoom: number;
  error: number;
  peakError: number;
  peakAt: number;
  clipped: boolean;
  rangeKnown: boolean;
  measured: boolean;
  settleKnown: boolean;
  rateSeconds: number;
  settle: number;
  required: number; // minimum direct travel plus configured settle
  available: number;
  late: number; // residual travel estimate plus outstanding settle dwell
  issue: boolean;
  dark: boolean;
  /** FNV-1a over lit frame ordinals and angles rounded to millidegrees. */
  litHash: number;
  lastLitAt?: number;
  /** Time, attainable target, physical output. Bounded across the whole report. */
  trace?: [number, number, number][];
};

export type ZoomArrival = {
  index: number;
  go: number;
  firstAt: number;
  deadline: number; // authored fade end, capped by the next GO or show end
  at: number; // packet sampled at the deadline
  interrupted: boolean;
  missed: boolean;
  checks: ZoomCheck[];
  issues: number;
  unmeasured: number;
  late: number;
  clipped: number;
};

// Keep the parked stage on the same player tick as the inspector. Bound the
// copy cost across the rehearsal, independently of report size. Rejected
// proposals and old reports release their frames automatically.
const landings = new WeakMap<ZoomArrival, Frame>();
export function zoomFrame(row: ZoomArrival, time: number) {
  if (Math.abs(row.at - time) < 1e-6) return landings.get(row);
}

// Use the same comparison as cueAt(). Multiplying a GO by the rate and
// rounding up alone can accidentally give a tick to the preceding cue.
function firstTick(time: number) {
  const tick = Math.floor(time * PLAYER_RATE);
  return tick / PLAYER_RATE < time ? tick + 1 : tick;
}

function schedule(show: Show, index: number) {
  const cue = show.cues[index];
  const go = cue.time;
  const end = show.cues[index + 1]?.time ?? show.duration;
  const fadeEnd = go + cueDuration(cue);
  const deadline = Math.min(end, fadeEnd);
  const first = firstTick(go);
  const stop = firstTick(end);
  const missed = first >= stop;
  // A deadline between packets is observed on the first tick at or after
  // it. Never borrow the next cue's packet, including on a hard cut.
  const land = Math.min(stop - 1, Math.max(first, firstTick(deadline - 1e-9)));
  const row: ZoomArrival = {
    index, go, firstAt: first / PLAYER_RATE, deadline,
    at: missed ? deadline : land / PLAYER_RATE,
    interrupted: missed || fadeEnd > end + 1e-8,
    missed, checks: [], issues: 0, unmeasured: 0, late: 0, clipped: 0,
  };
  return { first, land, stop, row };
}

function lens(f: Fixture, fixture: number) {
  const range = equipment(f).range;
  if (!range) return;
  return {
    fixture, id: f.id, low: range[0], high: range[1],
    rangeKnown: !!zoomTravel(f), rate: f.zoomRate, dwell: f.settleSeconds,
    target: NaN, actual: NaN, steadySince: -Infinity,
  };
}
type Lens = NonNullable<ReturnType<typeof lens>>;

function begin(m: Lens, row: ZoomArrival, previous: number, late: number, trace: boolean): ZoomCheck {
  return {
    index: row.index, fixture: m.fixture,
    startZoom: Number.isNaN(previous) ? m.actual : previous,
    goTarget: m.target, goZoom: m.actual, goLate: late,
    requestedZoom: m.target, targetZoom: m.target, actualZoom: m.actual,
    error: 0, peakError: 0, peakAt: row.firstAt, clipped: false,
    rangeKnown: m.rangeKnown, measured: m.rate !== undefined, settleKnown: m.dwell !== undefined,
    rateSeconds: 0, settle: 0, required: 0, available: row.deadline - row.go,
    late: 0, issue: false, dark: true, litHash: 2166136261, trace: trace ? [] : undefined,
  };
}

function finish(row: ZoomArrival, check: ZoomCheck, m: Lens, requested: number, error: number, late: number) {
  check.requestedZoom = requested;
  check.targetZoom = m.target;
  check.actualZoom = m.actual;
  check.error = error;
  check.late = late;
  check.rateSeconds = m.rate ? Math.abs(m.target - check.startZoom) / m.rate : 0;
  check.required = check.rateSeconds + check.settle;
  check.issue = check.clipped || (check.measured && (error > zoomTolerance || late > 1e-5));
  if (check.issue) row.issues++;
  if (check.clipped) row.clipped++;
  if (!check.measured) row.unmeasured++;
  if (check.measured) row.late = Math.max(row.late, late);
}

/** Continuous, detached timeline rehearsal. Only PlayerCore drives the
 * motors, including marks, takes and recorded paths. The probe observes
 * goals, while the physical frame supplies the same pose fed to encodeDmx.
 * No network, device I/O, preview-only movement or encoder quantization. */
export async function zoomArrivals(
  show: Show,
  indices: number[],
  signal: AbortSignal,
  progress?: (done: number, total: number) => void,
  audioAt?: TravelProbe,
): Promise<ZoomArrival[]> {
  signal.throwIfAborted();
  if (indices.some((i) => !Number.isInteger(i) || !show.cues[i]))
    throw Error('Choose existing cues to rehearse.');
  const selected = [...new Set(indices)].sort((a, b) => a - b);
  const lenses: Lens[] = [];
  show.fixtures.forEach((f, i) => {
    if (!f.enabled || !show.master || !show.levels[f.group]) return;
    const m = lens(f, i);
    if (m) lenses.push(m);
  });
  const capacity = Math.floor(262144 / Math.max(1, lenses.length));
  if (selected.length > capacity) throw Error('Rehearse up to ' + capacity + ' cues at a time on this rig.');
  const times = selected.map((index) => schedule(show, index));
  const result = times.map((t) => t.row);
  const windows = times.filter((t) => !t.row.missed);
  const total = lenses.length ? (windows.at(-1)?.stop ?? 0) : 0;
  progress?.(0, total);
  signal.throwIfAborted();
  if (!total) return result;

  const player = new PlayerCore(show, 'timeline', audioAt ??
    playerSignal({ show, audio: 'clock', mode: 'timeline', sensitivity: 1 }, new Uint8Array()));
  const zoomTargets = new Float64Array(show.fixtures.length);
  // The empty ID cannot match a validated fixture. Skip the single-fixture
  // ownership trace and reuse one array for all frames.
  const probe: RenderProbe = { fixture: '', cell: 1, claims: [], layers: [], fade: { cell: 1 }, zoomTargets };
  const retainFrames = windows.length * show.fixtures.reduce((n, f) => n + 256 + f.ledCount, 0) <= 6_000_000;
  const points = Math.min(50, Math.floor(262144 / (windows.length * lenses.length)));
  player.command('go', 0);
  let next = 0, yieldAt = performance.now() + 12;
  for (let tick = 0; tick < total; tick++) {
    signal.throwIfAborted();
    const time = tick / PLAYER_RATE;
    const frame = player.tick((tick * 1000) / PLAYER_RATE, undefined, probe);
    const { first, land, stop, row } = windows[next];
    const active = tick >= first;
    const sample = points >= 2 && (tick === land ||
      (tick < land && (tick - first) % Math.ceil((land - first) / (points - 1)) === 0));
    for (let i = 0; i < lenses.length; i++) {
      const m = lenses[i];
      const previous = m.actual;
      const request = zoomTargets[m.fixture];
      const requested = Number.isNaN(request) ? m.low : request;
      const target = clamp(requested, m.low, m.high);
      const actual = clamp(frame.aim.get(m.id)!.zoom ?? m.low, m.low, m.high);
      const error = Math.abs(actual - target);
      // Dwell is earned on consecutive in-tolerance packets with a stationary
      // target. Carry this history across GOs, even when a cue is unselected.
      if (error > zoomTolerance) m.steadySince = Infinity;
      else if (m.steadySince === Infinity || Math.abs(m.target - target) > 1e-8) m.steadySince = time;
      m.actual = actual;
      m.target = target;
      if (!active) continue;
      const dwell = m.dwell ?? 0;
      const late = error > zoomTolerance
        ? (m.rate ? error / m.rate : 0) + dwell
        : Math.max(0, dwell - (time - m.steadySince));
      if (tick === first) row.checks.push(begin(m, row, previous, late, points >= 2));
      const check = row.checks[i];
      // Check darkness through the hold as well as the fade. A recorded
      // executor can relight a supposedly dark fixture after the landing.
      if (frame.rgb.get(m.id)!.some(Boolean)) {
        check.dark = false;
        check.lastLitAt = time;
        let hash = Math.imul(check.litHash ^ tick, 16777619);
        hash = Math.imul(hash ^ Math.round(target * 1000), 16777619);
        check.litHash = Math.imul(hash ^ Math.round(actual * 1000), 16777619) >>> 0;
      }
      if (tick > land) continue;
      if (Math.abs(requested - target) > 1e-8) check.clipped = true;
      if (Math.abs(target - check.startZoom) > 1e-8 || late > 0) check.settle = dwell;
      if (error > check.peakError) {
        check.peakError = error;
        check.peakAt = time;
      }
      if (sample) check.trace!.push([time, target, actual]);
      if (tick === land) finish(row, check, m, requested, error, late);
    }
    if (retainFrames && tick === land) landings.set(row, structuredClone(player.motorPreview()));
    if (tick + 1 === stop) next++;
    if (tick + 1 === total || performance.now() >= yieldAt) {
      progress?.(tick + 1, total);
      signal.throwIfAborted();
      if (tick + 1 < total) await new Promise<void>((resolve) => setTimeout(resolve, 0));
      yieldAt = performance.now() + 12;
    }
  }
  signal.throwIfAborted();
  return result;
}
