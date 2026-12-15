/** Offline only. No output service or model. CI and Studio run the same receiver tests. */
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildPatch } from '../src/studio/patch';
import { validateShow } from '../src/studio/model';
import { compareLab, readBaseline } from '../src/studio/labCompare';
import { defaultFaults, exampleInput, runLab, type LabRig } from '../src/studio/rigLab';
import type { RigInput } from '../src/studio/virtualRig';

const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    baseline: { type: 'string' },
    rig: { type: 'string', multiple: true },
    show: { type: 'string' },
    'strict-timing': { type: 'boolean' },
    'strict-music': { type: 'boolean' },
    all: { type: 'boolean' },
  },
});
const available = ['strip120', 'theatre', 'compact', 'extended', 'wall'];
const chosen = values.all ? available : (values.rig ?? (values.show ? [] : ['strip120', 'theatre']));
if (values.show) chosen.push('current');
if (
  !chosen.length ||
  new Set(chosen).size !== chosen.length ||
  chosen.some((r) => !available.includes(r) && !(r === 'current' && values.show))
)
  throw Error(
    'Choose a unique --rig strip120, theatre, compact, extended or wall. Use --show path for a Studio show.',
  );
if (values.out) mkdirSync(values.out, { recursive: true });
for (const key of chosen) {
  const input: RigInput =
    key === 'current'
      ? {
          plan: {
            show: validateShow(JSON.parse(readFileSync(values.show!, 'utf8').replace(/^\uFEFF/, ''))),
            mode: 'timeline',
            audio: 'clock',
            sensitivity: 1,
          },
        }
      : exampleInput(key as Exclude<LabRig, 'current'>);
  const { show } = input.plan;
  const faults = defaultFaults(show, buildPatch(show.fixtures));
  const report = runLab({ input, faults });
  const { flags, review, result: r } = report;
  const comparison = values.baseline
    ? compareLab(report, readBaseline(JSON.parse(readFileSync(join(values.baseline, key + '.json'), 'utf8'))))
    : undefined;
  const fail = [...flags];
  if (comparison && (comparison.changed.length || comparison.incompatible.length))
    fail.push('Output drift or incompatible baseline');
  if (!faults.length || report.failures.some((f) => f.triggered && f.rejoinedMs === null))
    fail.push('Fault recovery missing');
  if (values['strict-timing'] && r.overBudget) fail.push('CPU time exceeded');
  if (values['strict-music'] && report.music.some((m) => m.issue)) fail.push('Musical markers need review');
  if (values.out)
    writeFileSync(join(values.out, key + '.json'), JSON.stringify({ ...report, comparison, fail }, null, 2), {
      flag: 'wx',
    });
  console.log(
    JSON.stringify({
      key,
      fixtures: r.fixtures,
      universes: r.universes,
      frames: r.frames,
      cyclesOver: r.overBudget,
      p99: r.p99Ms,
      probes: report.failures.map((f) => [f.fault.kind, f.affected, f.failureFrames]),
      vectors: report.vectorTests.length,
      changed: comparison?.changed,
      marks: report.music.map((m) => [m.cue, m.scene, m.issue || +m.difference.toFixed(3)]),
      review,
      fail,
    }),
  );
  if (fail.length) process.exitCode = 1;
}
