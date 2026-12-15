/** Render a small reference program through the portable player. No sockets.
 * The Python receiver owns all independent slot, timing and ownership checks. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeExecutor } from '../src/studio/executorDesign';
import { validateShow } from '../src/studio/model';
import { applyPersonality } from '../src/studio/personalities';
import { PlayerRenderer } from '../src/studio/playerRenderer';
import { createShow, fixture, makeLayer } from '../src/studio/presets';
import { qualificationSheet, reviewQualification } from '../src/studio/qualification';
import { serializeTourShow } from '../src/studio/tourShow';
import { touringModes } from '../src/studio/touring';
import { trackingCommand } from '../src/studio/trackingCommands';
import { editTrackingRange } from '../src/studio/trackingRange';

const show = createShow('blank');
show.name = 'Tracking bench · Offline rehearsal';
show.outputAimPreview = true;
show.equipmentPreview = true;
show.master = 1;
show.duration = 24;
function lamp(id: string, catalog: string, dmxUniverse: number, dmxChannel: number) {
  const mode = touringModes().find((p) => p.catalog === catalog)!;
  return applyPersonality(
    fixture('moving_head', 'truss', id === 'head' ? 0.35 : 0.65, 0.18, 0.55, {
      id, dmxUniverse, dmxChannel, name: id === 'head' ? 'Rivale · Profile' : 'Rogue · Five zones',
    }), mode, true,
  );
}
// Head ends on slot 512. The RGB strip splits exactly between cells 2 and 3.
show.fixtures = [
  lamp('head', 'rivale-42', 1, 471),
  lamp('wash', 'rogue-r2x-wash-54-ms', 7, 55),
  fixture('strip', 'rim', 0.5, 0.8, 0.2, {
    id: 'strip', name: 'RGB · Universe split', dmxUniverse: 3, dmxChannel: 507, ledCount: 4,
  }),
];
show.cues = [0, 2, 4, 18].map((time, i) => ({
  name: ['Opening', 'One-cue fan', 'Restore', 'Release to parent'][i],
  id: 'q' + i,
  time,
  notes: '',
  fade: 0,
  focus: {},
  layers: [makeLayer({ id: 'base' + i, effect: 'solid', signal: 'off', movement: 'hold', level: 1 })],
}));
show.executors = [1, 2].map((slot) => ({
  ...makeExecutor(slot, show.cues.slice(0, 3)),
  id: slot === 1 ? 'A' : 'B',
  name: slot === 1 ? 'A · Selective pickup' : 'B · Counterlook',
  trackingPriority: 50,
  attack: 0,
  release: 0,
}));
for (const executor of show.executors)
  executor.steps.forEach((q, i) => {
    q.id = executor.id + i;
    q.name = ['Take control', 'Reclaim selected', 'Release selected'][i];
    q.layers[0].id = q.id + '-base';
  });

// Exercise Studio's command parser and sparse edit/restore operations. Preview
// artwork and the two physical selectors must be independent at all times.
function program(target: string, lines: string[]) {
  for (const line of lines) {
    const command = target + ' ' + line;
    if (!trackingCommand(show, command, 0)) throw Error('Unrecognized command ' + command);
  }
}
// Fan two different modes to independently verified angles. Let the later
// command-language edits override these operator values for a single cue.
for (const [attr, value, end] of [['pan', 27, 0], ['tilt', 12, 0], ['zoom', 18, 20]] as const)
  show.cues = editTrackingRange(show.cues, show.fixtures, {
    fixture: 0, fixtures: '1-2', index: 0, attr, value, end, operation: 'track', protect: false,
  }).cues;
program('cue 1 fixture 1', [
  'level 80% track', 'color #ffffff track',
  'gobo dots track', 'fixedgobo 1 track', 'indexedgobo 2@index50 track',
  'blade4b 23% track', 'moduleturn -25% track',
]);
program('cue 1 fixture 2', [
  'level 100% track', 'color #ff0000 track',
  'cell 3 level 40% track', 'cell 3 color #0000ff track', 'cell 5 color #ffffff track',
]);
program('cue 1 fixture 3', [
  'level 20% track', 'color #00ff00 track', 'cell 2 color #0000ff track',
  'cell 3 level 60% track', 'cell 3 color #0000ff track',
]);
program('cue 2 fixture 1', [
  'pan -15 only', 'tilt -16 only', 'zoom 32 only', 'fixedgobo 3 only', 'indexedgobo 4@forward1 only',
]);
program('cue 2 fixture 2 cell 3', ['level 60% only', 'color #00ff00 only']);
program('cue 2 fixture 3 cell 3', ['level 20% only', 'color #ffffff only']);
// A descending fan skips cell 3 on both fixtures. A six-target ramp
// across the wash and strip must restore each independent parent on cue 3.
show.cues = editTrackingRange(show.cues, show.fixtures, {
  fixture: 1, fixtures: '2-3', index: 1, cells: '2-1,4', attr: 'cell:1:level',
  value: 1, end: 0, operation: 'only',
}).cues;
program('cue 4 fixture 1', ['fixedgobo release', 'indexedgobo release']);
for (const n of [2, 3]) program('cue 4 fixture ' + n + ' cell 3', ['level release', 'color release']);

program('executor 1 step 1 fixture 1', [
  'pan 38 track', 'tilt 16 track', 'zoom 26 track', 'fixedgobo 7 track', 'indexedgobo 6@reverse1 track',
]);
program('executor 1 step 1 fixture 2 cell 3', ['level 60% track', 'color #ffff00 track']);
program('executor 1 step 1 fixture 3 cell 3', ['level 40% track', 'color #ff0000 track']);
program('executor 2 step 1 fixture 1', [
  'pan -18 track', 'tilt -24 track', 'zoom 40 track', 'fixedgobo 8 track', 'indexedgobo 5@index100 track',
]);
program('executor 2 step 1 fixture 2 cell 3', ['level 80% track', 'color #00ff00 track']);
program('executor 2 step 1 fixture 3 cell 3', ['level 100% track', 'color #00ffff track']);
program('executor 1 step 2 assert', ['fixture 1 pan', 'fixture 2 cell 3 level', 'fixture 3 cell 3 color']);
program('executor 1 step 3', [
  'fixture 1 pan release', 'fixture 1 fixedgobo release', 'fixture 2 cell 3 level release',
  'fixture 3 cell 3 color release',
]);

show.take = [
  { at: 6, executor: 'A', action: 'go' },
  { at: 8, executor: 'B', action: 'go' },
  { at: 10, executor: 'A', action: 'go' },
  { at: 12, executor: 'A', action: 'reclaim', target: { fixture: 'head', attr: 'fixedGobo' } },
  { at: 12.15, executor: 'A', action: 'reclaim', target: { fixture: 'strip', attr: 'cell:3:level' } },
  { at: 12.3, executor: 'A', action: 'reclaim', target: { fixture: 'wash', attr: 'cell:3:color' } },
  { at: 12.5, executor: 'B', action: 'assert' },
  { at: 13, executor: 'A', action: 'assert' },
  { at: 15, executor: 'A', action: 'go' },
  { at: 17, executor: 'A', action: 'off' },
  { at: 19, executor: 'B', action: 'off' },
];

const text = serializeTourShow(validateShow(show));
const saved = validateShow(JSON.parse(text));
if (process.argv[3]) {
  const sheet = qualificationSheet(saved);
  const review = reviewQualification(saved, sheet);
  if (review.lines.length !== 4 || review.lines.some((line) => !line.issue))
    throw Error('Blank equipment record unexpectedly passed a physical check.');
  writeFileSync(join(process.argv[3], 'Tracking.show.json'), text, { flag: 'wx' });
  writeFileSync(join(process.argv[3], 'Equipment-check.csv'), sheet, { flag: 'wx' });
}
const player = new PlayerRenderer({ show: saved, mode: 'timeline', sensitivity: 1, audio: 'clock' }, new Uint8Array());
const commands = new Map<number, { action: string; value?: number }>([
  [0, { action: 'go' }],
  [21000, { action: 'seek', value: 12.4 }],
  [22500, { action: 'blackout' }],
  [22750, { action: 'restore' }],
]);
const frames = [];
for (let ms = 0; ms < 23000; ms += 25) {
  const { packet, status, error } = player.sample(ms, commands.get(ms));
  if (error) throw Error(error);
  frames.push({ ms, time: status.time, cue: status.cue, blackout: status.blackout, packet: Buffer.from(packet).toString('base64') });
}
writeFileSync(process.argv[2], JSON.stringify(frames), { flag: 'wx' });
