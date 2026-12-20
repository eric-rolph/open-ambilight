/** Offline only. No output service or model. CI and Studio run the same receiver tests. */
import { writeFileSync, readFileSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildPatch } from '../src/studio/patch';
import { validateShow } from '../src/studio/model';
import { matchesNightfallRecording } from '../src/studio/nightfallRecording';
import { compareLab, readBaseline } from '../src/studio/labCompare';
import { defaultFaults, exampleInput, runLab, type LabRequest, type LabRig } from '../src/studio/rigLab';
import type { RigInput } from '../src/studio/virtualRig';

const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    baseline: { type: 'string' },
    rig: { type: 'string', multiple: true },
    show: { type: 'string' },
    capture: { type: 'string' },
    protocol: { type: 'string' },
    first: { type: 'string' },
    offset: { type: 'string' },
    meter: { type: 'string' },
    markers: { type: 'string' },
    prepare: { type: 'boolean' },
    telemetry: { type: 'boolean' },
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
if (chosen.length !== 1 && (values.capture || values.meter || values.markers))
  throw Error('Choose exactly one show or rig to compare with evidence.');
if (!values.capture && (values.first || values.offset || values.protocol))
  throw Error('Supply --capture to use capture settings.');
const protocol = values.protocol ?? 'artnet';
if (protocol !== 'artnet' && protocol !== 'sacn') throw Error('Choose artnet or sacn.');
function bounded(file: string, mib: number) {
  if (statSync(file).size > mib * 1024 * 1024) throw Error('Input larger than ' + mib + ' MiB.');
  return readFileSync(file);
}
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
  input.prepare = values.prepare;
  const { show } = input.plan;
  if (key === 'current') input.measured = matchesNightfallRecording(show);
  const faults = defaultFaults(show, buildPatch(show.fixtures));
  const request: LabRequest = {
    input,
    faults,
    markers: values.markers ? JSON.parse(bounded(values.markers, 1).toString('utf8')) : undefined,
    meterCsv: values.meter ? bounded(values.meter, 1).toString('utf8') : undefined,
    capture: values.capture
      ? {
          file: new Uint8Array(bounded(values.capture, 16)).buffer,
          protocol,
          firstUniverse: Number(values.first ?? (protocol === 'artnet' ? 0 : 1)),
          startMs: Number(values.offset ?? 0),
        }
      : undefined,
  };
  const report = values.telemetry
    ? await (await import('./touring_telemetry')).diagnoseLab(request)
    : runLab(request);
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
  if (report.evidence?.review || report.meter?.review) fail.push('Submitted evidence needs review');
  if (values['strict-music'] && (!report.music.length || report.music.some((m) => m.issue)))
    fail.push('Musical markers missing or need review');
  if (values.out)
    writeFileSync(join(values.out, key + '.json'), JSON.stringify({ ...report, comparison, fail }, null, 2), {
      flag: 'wx',
    });
  console.log(
    JSON.stringify({
      key,
      signal: r.signal,
      fixtures: r.fixtures,
      universes: r.universes,
      frames: r.frames,
      setupMs: r.setupMs,
      preparationFrames: r.preparationFrames,
      cyclesOver: r.overBudget,
      p99: r.p99Ms,
      readyP99: r.timing.readyP99Ms,
      readyOver: r.timing.readyOver,
      worst: r.timing.slowest,
      telemetry: 'telemetry' in report ? report.telemetry : undefined,
      longestOver: r.timing.longestOver,
      probes: report.failures.map((f) => [f.fault.kind, f.affected, f.failureFrames]),
      vectors: report.vectorTests.length,
      accents: r.accents,
      changed: comparison?.changed,
      marks: report.music.map((m) => [m.cue, m.scene, m.issue || +m.difference.toFixed(3)]),
      review,
      fail,
    }),
  );
  if (fail.length) process.exitCode = 1;
}
