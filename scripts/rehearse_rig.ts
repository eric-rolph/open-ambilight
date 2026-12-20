/** Offline timeline exercise. Never opens a socket. Optional binary captures
 * can be checked against the two bridge encoders with scripts/check_wire.py. */
import { readFileSync, writeFileSync, openSync, writeSync, closeSync } from 'node:fs';
import { validateShow } from '../src/studio/model';
import { matchesNightfallRecording, nightfallAtRedRocks, nightfallRecordingShow } from '../src/studio/nightfallRecording';
import { trackingStudy } from '../src/studio/trackingStudy';
import { productionNightfall } from '../src/studio/nightfallRig';
import { makeExecutor } from '../src/studio/executorDesign';
import { editTracking } from '../src/studio/tracking';
import { rehearseRig } from '../src/studio/virtualRig';
import { createShow, fixture } from '../src/studio/presets';
import { touringModes } from '../src/studio/touring';
import { autoPatch } from '../src/studio/patch';
import { applyPersonality } from '../src/studio/personalities';

function festivalStress() {
  const modes = touringModes(), s = createShow('arena');
  s.name = 'Touring mode stress test · 100k strip';
  s.duration = 10;
  s.cues.forEach((c, i) => { c.time = i * 1.4; c.fade = 0.35; });
  const fixtures = Array.from({ length: 399 }, (_, i) => {
    const m = modes[i % modes.length];
    const f = fixture('moving_head', 'truss', (i % 57) / 56, 0.25, 0.1 + 0.12 * Math.floor(i / 57),
      { id: 'mode-' + i, name: m.name + ' · ' + m.mode });
    return applyPersonality(f, m, true);
  });
  s.fixtures = autoPatch([...fixtures, fixture('strip', 'rim', 0.5, 0.8, 0.2, { ledCount: 100000 })]);
  return validateShow(s);
}

// Offline-only variant. Never add physical wheel moves to the public demo.
function trackingExercise() {
  const s = trackingStudy(nightfallAtRedRocks());
  const id = s.fixtures.find(f => f.personality?.catalog === 'rivale-42')!.id;
  const strip = s.fixtures.find(f => f.enabled && f.ledCount >= 3 && !f.personality && f.profile === 'rgb')!;
  const [a,b] = [1,2].map(slot => ({...makeExecutor(slot,s.cues.slice(0,3)),trackingPriority:50}));
  a.steps = editTracking(a.steps,{index:0,id,attr:'fixedGobo',value:'rivale-42:3',operation:'track',owner:'operator'});
  a.steps = editTracking(a.steps,{index:0,id,attr:'pan',value:38,operation:'track',owner:'operator'});
  a.steps = editTracking(a.steps,{index:1,id,attr:'zoom',value:15,operation:'only',owner:'operator'});
  b.steps = editTracking(b.steps,{index:0,id,attr:'pan',value:-15,operation:'track',owner:'operator'});
  for (const [attr,value] of [['cell:3:level',0.4],['cell:3:color','#0000ff']] as const)
    b.steps = editTracking(b.steps,{index:0,id:strip.id,attr,value,operation:'track',owner:'operator'});
  s.executors = [a,b];
  s.take = [
    {at:1,executor:a.id,action:'go'}, {at:5,executor:b.id,action:'go'},
    {at:9,executor:a.id,action:'go'}, {at:13,executor:a.id,action:'assert'},
    {at:17,executor:a.id,action:'go'}, {at:22,executor:a.id,action:'off'},
    {at:27,executor:b.id,action:'off'}
  ];
  return validateShow(s);
}

const [input, output, capture] = process.argv.slice(2);
if (!input || !output) throw Error('jiti scripts/rehearse_rig.ts nightfall|production|tracking|stress|show.json report.json [capture.oad]');
const show = input === 'nightfall' ? nightfallRecordingShow()
  : input === 'production' ? productionNightfall()
  : input === 'tracking' ? trackingExercise()
  : input === 'stress' ? festivalStress()
  : validateShow(JSON.parse(readFileSync(input, 'utf8').replace(/^\uFEFF/, '')));
const fd = capture ? openSync(capture, 'wx') : undefined;
try {
  const report = rehearseRig({
    plan: { show, sensitivity: 1, audio: input === 'stress' ? 'nightfall' : 'clock', mode: 'timeline' },
    measured: input !== 'stress' && matchesNightfallRecording(show),
  }, undefined,
    fd === undefined ? undefined : data => {
      const size = Buffer.alloc(4);
      size.writeUInt32BE(data.length);
      writeSync(fd, size);
      writeSync(fd, data);
    });
  writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
  const { cues, neverLit, mismatches, ...summary } = report;
  console.log({ ...summary, cues: cues.length, neverLit: neverLit.length, mismatches: mismatches.length });
  if (report.darkErrors || report.positionErrors || report.missingCues || mismatches.length) process.exitCode = 1;
} finally {
  if (fd !== undefined) closeSync(fd);
}
