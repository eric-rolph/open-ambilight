import type { AudioAnalysisFrame } from '../types';
import { cueAt, type Show } from './model';
import { frameTimes, type Study, type Placement } from './referenceScore';
import { travelBatches, type TravelRow } from './travelAudit';
import { csv } from './tourData';
import { cueDuration } from './transition';
import { laneBounds, wallWindow } from './timingDesk';

export type TravelCheck = TravelRow & { late: number; lag: number; window: number; issue: boolean };
export type Landing = {
  index: number;
  go: number;
  at: number;
  checks: TravelCheck[];
  late: number;
  lag: number;
  clipped: number;
  issues: number;
  measured: number;
};
export type Rehearsal = { study: Study; show: Show; landings: Landing[] };
export type TravelProbe = (t: number) => AudioAnalysisFrame;
const round = (x: number) => +x.toFixed(5);
const peak = (rows: TravelCheck[], read: (r: TravelCheck) => number) =>
  rows.reduce((n, c) => Math.max(n, read(c)), 0);
export const angleTolerance = 2;

// Times are measured in show seconds. Give a late fixture in a spatial wave
// only its own fraction of the fade. An explicit position part overrides it.
export async function checkTravel(
  show: Show,
  study: Study,
  place: Placement,
  signal: AbortSignal,
  probe?: TravelProbe,
): Promise<Rehearsal> {
  const timing = frameTimes(study, place);
  const times = timing.map((t) => {
    const q = show.cues[cueAt(show.cues, t.at)];
    return { at: t.at, go: q.time };
  });
  const landings: Landing[] = [];
  await travelBatches(
    show,
    times,
    signal,
    (i, rows) => {
      landings[i] = assessLanding(show, { ...times[i], index: i }, rows);
    },
    probe,
  );
  return { landings, show, study };
}

/** Use the native desk clocks for both show and reference reports. A caller's
 * row index can be a source look number or a sparse cue selection. */
export function assessLanding(
  show: Show,
  t: Pick<Landing, 'go' | 'at' | 'index'>,
  rows: TravelRow[],
): Landing {
  const cue = show.cues[cueAt(show.cues, t.at)];
  const span = cueDuration(cue);
  const checks: TravelCheck[] = [];
  for (const r of rows) {
    const f = show.fixtures[r.fixture];
    let late = 0,
      window = r.available;
    for (const axis of ['pan', 'tilt'] as const) {
      if (!r[axis]) continue;
      const w = wallWindow(cue, f.id, axis, laneBounds(show, cue, axis, r.fixture));
      const start = span * (w.ease === 'hold' ? w.end : w.start);
      const available = Math.max(0, Math.min(span * w.end, r.available) - start);
      const rate = axis === 'pan' ? (f.panRate ?? 155) : (f.tiltRate ?? 115);
      const required = Math.abs(r[axis]) / rate;
      window = Math.min(window, available);
      late = Math.max(
        late,
        required - available,
        required + r.settle - (r.available - start),
        w.end * span - r.available,
      );
    }
    const lag = Math.max(r.panError, r.tiltError);
    checks.push({
      ...r,
      index: t.index,
      window,
      late,
      lag,
      issue: r.clipped || lag > angleTolerance || late > 0.00001,
    });
  }
  checks.sort(
    (a, b) =>
      Number(b.clipped) - Number(a.clipped) || b.late - a.late || b.lag - a.lag || a.fixture - b.fixture,
  );
  return {
    ...t,
    checks,
    lag: peak(checks, (c) => c.lag),
    late: peak(checks, (c) => c.late),
    issues: checks.filter((c) => c.issue).length,
    clipped: checks.filter((c) => c.clipped).length,
    measured: checks.filter((c) => c.measured).length,
  };
}

export function withMotor(study: Study, index: number, motor?: { duration: number; settle: number }) {
  if (!index || !study.frames[index] || study.frames[index].locked)
    throw Error('Choose an unlocked look after the opening.');
  if (
    motor &&
    (!(motor.duration >= 0.01) ||
      !(motor.settle >= 0 && motor.settle <= 60) ||
      motor.duration + motor.settle > 120)
  )
    throw Error('Allow at least 0.01 s to move and at most 120 s including settling.');
  const frames = study.frames.slice();
  const f = (frames[index] = { ...frames[index] });
  if (motor) f.motor = { duration: round(motor.duration), settle: round(motor.settle) };
  else delete f.motor;
  return { ...study, frames };
}
function proposed(baseline: Rehearsal, place: Placement, indices: number[]) {
  let study = baseline.study;
  const times = frameTimes(study, place);
  for (const j of indices) {
    const f = study.frames[j],
      row = baseline.landings[j];
    if (!j || !row.issues || f.locked || f.motor || row.clipped) continue;
    const q = baseline.show.cues[cueAt(baseline.show.cues, row.at)];
    if (q.marks || q.transition?.parts?.length || q.transition?.individual || q.transition?.groups) continue;
    const room = Math.min(120, row.at - times[j - 1].at - (study.genre === 'concert' ? 0.05 : 0.025));
    // Keep the final color/dimmer waveform intact. Start with a linear
    // position ramp and let the simulated drive catch up before the hit.
    const rate = peak(row.checks, (r) => r.rateSeconds);
    const settle = Math.max(
      0.4,
      peak(row.checks, (r) => r.settle),
    );
    const duration = Math.min(room - settle, Math.max(0.25, rate * 1.2 + 0.1));
    if (duration < Math.max(0.05, rate)) continue;
    study = withMotor(study, j, { duration, settle });
  }
  return study;
}
function better(a: Landing, b: Landing) {
  if (b.clipped > a.clipped || b.issues > a.issues || b.late > a.late + 1e-5 || b.lag > a.lag + 0.05)
    return false;
  return b.issues < a.issues || b.late < a.late - 0.001 || b.lag < a.lag - 0.1;
}
export async function fitTravel(
  baseline: Rehearsal,
  place: Placement,
  indices: number[],
  compile: (s: Study) => Show,
  signal: AbortSignal,
  probe?: TravelProbe,
) {
  signal.throwIfAborted();
  const original = baseline.study;
  let study = proposed(baseline, place, indices);
  const changed = () => study.frames.flatMap((f, j) => (original.frames[j] === f ? [] : [j]));
  if (!changed().length)
    throw Error(
      'No unlocked moves can be advanced here. Review clipped axes, marks, existing parts or the gap between looks.',
    );
  let result = await checkTravel(compile(study), study, place, signal, probe);
  // Starting earlier can change the departure angle on a moving path. Keep
  // only improvements, then check the exact combined program again.
  for (const j of changed())
    if (!better(baseline.landings[j], result.landings[j]))
      study = { ...study, frames: study.frames.map((f, i) => (i === j ? original.frames[i] : f)) };
  if (!changed().length)
    throw Error('The earlier moves did not improve these arrivals. The draft is unchanged.');
  if (study !== result.study) result = await checkTravel(compile(study), study, place, signal, probe);
  signal.throwIfAborted();
  for (const row of result.landings) {
    const before = baseline.landings[row.index];
    if (
      row.issues > before.issues ||
      row.clipped > before.clipped ||
      row.late > before.late + 0.00001 ||
      row.lag > before.lag + 0.05
    )
      throw Error('These moves would worsen another arrival. Try a single look or set a move manually.');
  }
  return result;
}
export const travelColumns = [
  'Version',
  'Look',
  'Name',
  'Fixture',
  'Fixture ID',
  'Fixture name',
  'Universe',
  'Address',
  'GO s',
  'Arrival s',
  'Pan from deg',
  'Pan to deg',
  'Tilt from deg',
  'Tilt to deg',
  'Pan deg/s',
  'Tilt deg/s',
  'Settle s',
  'Timing basis',
  'Travel window s',
  'Rate minimum s',
  'Short s',
  'Simulated pan error deg',
  'Simulated tilt error deg',
  'Clipped',
  'Review',
];
export function travelFields(show: Show, row: Landing, r: TravelCheck) {
  const f = show.fixtures[r.fixture];
  return [
    r.fixture + 1,
    f.id,
    f.name,
    f.dmxUniverse,
    f.dmxChannel,
    row.go,
    row.at,
    round(r.startPan),
    round(r.targetPan),
    round(r.startTilt),
    round(r.targetTilt),
    f.panRate ?? '',
    f.tiltRate ?? '',
    f.settleSeconds ?? '',
    r.measured ? 'Entered' : 'Estimated',
    round(r.window),
    round(r.rateSeconds),
    round(r.late),
    round(r.panError),
    round(r.tiltError),
    r.clipped ? 'Yes' : 'No',
    r.issue ? 'Yes' : '',
  ];
}
export function travelCsv(draft: Rehearsal, proposal?: Rehearsal) {
  const data: (string | number)[][] = [travelColumns];
  for (const result of proposal ? [draft, proposal] : [draft]) {
    for (const row of result.landings.slice(1))
      for (const r of row.checks)
        data.push([
          result === draft ? 'Draft' : 'Proposal',
          row.index + 1,
          result.study.frames[row.index].label,
          ...travelFields(result.show, row, r),
        ]);
  }
  return csv(data);
}
