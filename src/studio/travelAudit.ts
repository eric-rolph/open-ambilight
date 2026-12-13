import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import type { AudioAnalysisFrame } from '../types';
import { ShowEngine } from './engine';
import { HeadDrive } from './heads';
import { rateAxes } from './fixtureRates';
import { clamp, cueAt, type Fixture, type Show } from './model';
import { cueDuration } from './transition';

type Landing = { go: number; at: number };
export type TravelRow = {
  index: number;
  fixture: number;
  startPan: number;
  startTilt: number;
  targetPan: number;
  targetTilt: number;
  pan: number;
  tilt: number;
  panError: number;
  tiltError: number;
  clipped: boolean;
  measured: boolean;
  rateSeconds: number;
  settle: number;
  required: number;
  available: number;
};

// Physical encoders can have fewer axes and narrower stops than the preview.
// A multi-cell tilting bar can have a pixel profile rather than 'head'.
function motor(f: Fixture, fixture: number) {
  if (!f.enabled) return;
  const { pan, tilt } = rateAxes(f);
  const mode = f.personality;
  const panLimit = pan ? (mode?.panRange ?? 360) / 2 : 0;
  const tiltLimit = tilt ? (mode?.tiltRange ?? 180) / 2 : 0;
  if (!panLimit && !tiltLimit) return;
  return {
    f,
    fixture,
    panLimit,
    tiltLimit,
    drive: new HeadDrive({ pan: 0, tilt: 0 }),
    pan: 0,
    tilt: 0,
    panError: 0,
    tiltError: 0,
    lastClip: -1,
  };
}
type Motor = NonNullable<ReturnType<typeof motor>>;
type Start = { pan: number; tilt: number; time: number };
function row(m: Motor, start: Start, index: number, available: number): TravelRow {
  const { f, fixture, pan: targetPan, tilt: targetTilt, panError, tiltError } = m;
  const pan = targetPan - start.pan,
    tilt = targetTilt - start.tilt;
  const moving = !!(pan || tilt);
  // Independent axes move concurrently. The rate budget is a lower bound.
  // Keep it separate from the simulated lag of the actual authored curve.
  const rateSeconds = Math.max(Math.abs(pan) / (f.panRate ?? 155), Math.abs(tilt) / (f.tiltRate ?? 115));
  const settle = moving ? (f.settleSeconds ?? 0) : 0;
  const measured = f.settleSeconds !== undefined && (!pan || !!f.panRate) && (!tilt || !!f.tiltRate);
  return {
    index,
    fixture,
    startPan: start.pan,
    startTilt: start.tilt,
    targetPan,
    targetTilt,
    pan,
    tilt,
    panError,
    tiltError,
    clipped: m.lastClip >= start.time,
    measured,
    rateSeconds,
    settle,
    required: rateSeconds + settle,
    available,
  };
}

type Stop = { time: number; starts: number[]; ends: number[] };
function schedule(times: Landing[], duration: number) {
  const stops = new Map<number, Stop>();
  function stop(time: number) {
    if (!stops.has(time)) stops.set(time, { time, starts: [], ends: [] });
    return stops.get(time)!;
  }
  times.forEach(({ go, at }, index) => {
    if (!(go >= 0 && at >= go && at <= duration + 1e-6))
      throw Error('Choose arrivals inside the show, at or after their GO.');
    stop(Math.max(0, go - 1e-7)).starts.push(index);
    stop(go);
    stop(at).ends.push(index);
  });
  return Array.from(stops.values()).sort((a, b) => a.time - b.time);
}

/** Offline main timeline only. Sample authored poses with the physical branch
 * of the show engine, then integrate a separate yoke for the arrival error.
 * Rates describe the patch, while HeadDrive models Studio's output smoothing.
 * No encoder quantization, live overrides, transport or hardware I/O. */
export async function travelBatches(
  show: Show,
  times: Landing[],
  signal: AbortSignal,
  complete: (index: number, rows: TravelRow[]) => void,
  probe?: (t: number) => AudioAnalysisFrame,
): Promise<void> {
  signal.throwIfAborted();
  const motors: Motor[] = [];
  show.fixtures.forEach((f, i) => {
    if (!show.master || !show.levels[f.group]) return;
    const m = motor(f, i);
    if (m) motors.push(m);
  });
  if (!times.length) return;
  if (!motors.length) {
    for (let i = 0; i < times.length; i++) {
      complete(i, []);
      signal.throwIfAborted();
    }
    return;
  }
  const stops = schedule(times, show.duration);
  const arrivals = stops.filter((s) => s.ends.length);
  const starts: Start[][] = [];
  const engine = new ShowEngine();
  // Keep the entire patch, including disabled fixtures, for transition order,
  // rank, masks, dark-move eligibility and the batten mounting transform.
  engine.prepare(show.fixtures);
  let previous = -Infinity;
  function sample(time: number) {
    signal.throwIfAborted();
    const index = cueAt(show.cues, time);
    const cue = show.cues[index],
      prior = show.cues[index - 1];
    const cueAge = time - cue.time,
      duration = cueDuration(cue);
    engine.render({
      show,
      cue,
      previous: prior,
      time,
      fxTime: time,
      cueAge,
      mix: prior && duration ? clamp(cueAge / duration) : 1,
      blackout: false,
      audio: probe?.(time) ?? EMPTY_AUDIO_ANALYSIS,
    });
    for (const m of motors) {
      const aim = engine.outputAim.get(m.f.id)!;
      // A sparse seek cannot reuse stale momentum from another phrase.
      if (time - previous > 0.1) m.drive.update(aim, undefined);
      const driven = m.drive.update(aim, time);
      m.pan = m.panLimit ? clamp(aim.pan, -m.panLimit, m.panLimit) : 0;
      m.tilt = m.tiltLimit ? clamp(aim.tilt, -m.tiltLimit, m.tiltLimit) : 0;
      if ((m.panLimit && aim.pan !== m.pan) || (m.tiltLimit && aim.tilt !== m.tilt)) m.lastClip = time;
      m.panError = Math.abs(m.pan - clamp(driven.pan, -m.panLimit, m.panLimit));
      m.tiltError = Math.abs(m.tilt - clamp(driven.tilt, -m.tiltLimit, m.tiltLimit));
    }
    previous = time;
  }
  let deadline = performance.now() + 12,
    next = 0;
  for (const stop of stops) {
    // Warm up beyond the full 360 degree pan traverse. Merge nearby windows,
    // replaying each instant only once. Always sample the exact GO and landing.
    const arrival = arrivals[next].time;
    const from = Math.max(0, arrival - 3.5);
    if (previous < from && from <= stop.time) sample(from);
    while (previous < stop.time) {
      const step = previous < arrival - 1.5 ? 1 / 20 : 1 / 60;
      sample(stop.time < from ? stop.time : Math.min(stop.time, previous + step));
      if (performance.now() >= deadline) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        signal.throwIfAborted();
        deadline = performance.now() + 12;
      }
    }
    for (const i of stop.starts) starts[i] = motors.map(({ pan, tilt }) => ({ pan, tilt, time: stop.time }));
    for (const i of stop.ends) {
      signal.throwIfAborted();
      const rows = motors.map((m, j) => row(m, starts[i][j], i, times[i].at - times[i].go));
      // The caller can aggregate each arrival without retaining another
      // show-sized matrix of motor starts or raw travel samples.
      starts[i] = [];
      complete(i, rows);
    }
    if (stop.ends.length) next++;
  }
  signal.throwIfAborted();
}

export async function travelAudit(
  show: Show,
  times: Landing[],
  signal: AbortSignal,
  probe?: (t: number) => AudioAnalysisFrame,
): Promise<TravelRow[]> {
  const result: TravelRow[][] = [];
  await travelBatches(
    show,
    times,
    signal,
    (index, rows) => {
      result[index] = rows;
    },
    probe,
  );
  return result.flat();
}
