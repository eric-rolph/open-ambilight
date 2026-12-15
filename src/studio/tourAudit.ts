import type { AudioAnalysisFrame } from '../types';
import { type Cue, type Show } from './model';
import { isolatedBackground, isolatedExecutor } from './executorRuntime';
import { isLamp } from './heads';
import { ShowEngine } from './engine';
import { Nightfall, NIGHTFALL_LENGTH } from './nightfall';
import { csv } from './tourData';
export type Sample = { lit: number; peak: number; light: number; movers: number };
export type CheckRow = {
  cue: number;
  slot?: number;
  step?: number;
  name: string;
  at: number;
  before: Sample;
  after: Sample;
  change: string;
};
export type RigCheck = { rows: CheckRow[]; unused: number[] };
export type Probe = (seconds: number) => AudioAnalysisFrame;
export function cueChecks(source: Show, dest: Show, music?: Probe) {
  const a = new ShowEngine(),
    b = new ShowEngine();
  a.prepare(source.fixtures);
  b.prepare(dest.fixtures);
  const lamps = (s: Show) => new Set(s.fixtures.filter(isLamp).map((f) => f.id));
  const left = lamps(source),
    right = lamps(dest);
  const song = new Nightfall(Math.round(source.bpm));
  const lit = new Set<string>();
  const locations = source.cues.map((c, cue) => ({
    cue,
    c,
    d: dest.cues[cue],
    time: c.time,
    length: (source.cues[cue + 1]?.time ?? source.duration) - c.time,
    slot: undefined as number | undefined,
    step: undefined as number | undefined,
  }));
  for (const [i, x] of (source.executors ?? []).entries()) {
    const y = dest.executors?.[i];
    if (y)
      x.steps.forEach((c, step) =>
        locations.push({
          cue: 0,
          c,
          d: y.steps[step],
          time: 0,
          length: Math.min(4, source.duration),
          slot: x.slot,
          step,
        }),
      );
  }
  function probe(
    engine: ShowEngine,
    s: Show,
    c: Cue,
    start: number,
    length: number,
    collect: boolean,
    slot?: number,
    step?: number,
  ): Sample {
    const x = slot ? s.executors?.find((x) => x.slot === slot) : undefined;
    const cue = x ? isolatedBackground(c) : c;
    const all = new Set<string>(),
      heads = new Set<string>();
    let peak = 0,
      sum = 0,
      count = 0;
    for (const offset of [0.03, 0.38, 0.82]) {
      const time = start + length * offset;
      const frame = engine.render({
        show: s,
        cue,
        mix: 1,
        time,
        cueAge: time - start,
        blackout: false,
        executors: x ? [isolatedExecutor(x, s.bpm, time, step! + 1)] : undefined,
        audio: music?.(time) ?? song.analysis((time * NIGHTFALL_LENGTH) / s.duration, 1),
      });
      for (const [id, bytes] of frame.rgb) {
        let visible = false;
        for (let j = 0; j < bytes.length; j += 3) {
          const v = Math.max(bytes[j], bytes[j + 1], bytes[j + 2]);
          sum += v;
          count++;
          if (v > peak) peak = v;
          if (v > 2) visible = true;
        }
        if (!visible) continue;
        all.add(id);
        if (collect) lit.add(id);
        if ((collect ? right : left).has(id)) heads.add(id);
      }
    }
    return { lit: all.size, movers: heads.size, peak, light: count ? sum / (255 * count) : 0 };
  }
  function run(i: number): CheckRow {
    const { cue, c, d, time, length, slot, step } = locations[i];
    const before = probe(a, source, c, time, length, false, slot, step),
      after = probe(b, dest, d, time, length, true, slot, step);
    const change =
      before.lit && !after.lit
        ? 'Lost light'
        : !before.lit && after.lit
          ? 'New light'
          : before.movers && !after.movers
            ? 'No lit heads'
            : before.light > 0.04 && after.light < before.light * 0.25
              ? 'Lower level'
              : before.light > 0.02 && after.light > before.light * 4
                ? 'Higher level'
                : '';
    return { cue, slot, step, name: c.name, at: time, before, after, change };
  }
  return {
    count: locations.length,
    run,
    unused: () => dest.fixtures.flatMap((f, i) => (f.enabled && !lit.has(f.id) ? [i + 1] : [])),
  };
}
export async function auditTransfer(
  source: Show,
  dest: Show,
  signal: AbortSignal,
  progress: (n: number, total: number) => void,
  music?: Probe,
  indices?: readonly number[],
): Promise<RigCheck> {
  signal.throwIfAborted();
  const checks = cueChecks(source, dest, music),
    rows: CheckRow[] = [];
  let stamp = performance.now();
  const total = indices?.length ?? checks.count;
  for (let i = 0; i < total; i++) {
    signal.throwIfAborted();
    rows.push(checks.run(indices?.[i] ?? i));
    if (performance.now() - stamp > 10) {
      progress(i + 1, total);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      stamp = performance.now();
    }
  }
  signal.throwIfAborted();
  return { rows, unused: checks.unused() };
}
export function auditCsv(check: RigCheck) {
  const field = (x: Sample) => [x.lit, x.movers, x.peak, +(100 * x.light).toFixed(3)];
  return csv([
    [
      'Cue',
      'Playback',
      'Step',
      'Look',
      'Track start (s)',
      'Original lit',
      'Original heads',
      'Original peak (0-255)',
      'Original mean RGB max (%)',
      'New lit',
      'New heads',
      'New peak (0-255)',
      'New mean RGB max (%)',
      'Review',
    ],
    ...check.rows.map((r) => [
      r.slot ? '' : r.cue + 1,
      r.slot ?? '',
      r.step === undefined ? '' : r.step + 1,
      r.name,
      r.slot ? '' : r.at,
      ...field(r.before),
      ...field(r.after),
      r.change,
    ]),
  ]);
}
