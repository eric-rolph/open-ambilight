import type { LabReport } from './rigLab';

export type LabBaseline = {
  schema: string;
  result: {
    frames: number;
    fixtures: number;
    universes: number;
    duration: number;
    signal: string;
    p99Ms: number;
  };
  cues: { time: number; hash: string }[];
};
export function readBaseline(value: unknown): LabBaseline {
  const b = value as LabBaseline;
  if (
    b?.schema !== 'open-ambilight/rig-lab-1' ||
    !b.result ||
    !Array.isArray(b.cues) ||
    !b.cues.length ||
    b.cues.length > 512 ||
    ![b.result.frames, b.result.fixtures, b.result.universes, b.result.duration, b.result.p99Ms].every(
      (n) => Number.isFinite(n) && n >= 0,
    ) ||
    typeof b.result.signal !== 'string' ||
    b.cues.some(
      (c) => !Number.isFinite(c?.time) || typeof c.hash !== 'string' || !/^([a-f0-9]{8})$/.test(c.hash),
    )
  )
    throw Error('Choose an exported touring lab report.');
  return b;
}
export function compareLab(report: LabReport, baseline: LabBaseline) {
  const a = readBaseline(baseline);
  const incompatible = (['duration', 'frames', 'fixtures', 'universes', 'signal'] as const).filter(
    (k) => a.result[k] !== report.result[k],
  );
  const changed: number[] = [];
  for (let i = 0; i < Math.max(report.cues.length, a.cues.length); i++) {
    if (report.cues[i]?.hash !== a.cues[i]?.hash || a.cues[i]?.time !== report.cues[i]?.time)
      changed.push(i + 1);
  }
  return { changed, incompatible, deltaP99: report.result.p99Ms - a.result.p99Ms };
}
