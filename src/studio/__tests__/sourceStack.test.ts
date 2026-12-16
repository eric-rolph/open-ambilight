import { expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { neutralArc } from '../arcLook';
import { ShowEngine } from '../engine';
import { linkLayer, makeEntry } from '../library';
import { validateShow, type Cue, type Fixture } from '../model';
import { autoPatch } from '../patch';
import { applyPersonality } from '../personalities';
import { pixelDefaults, setPixelTrack } from '../pixelLook';
import { createShow, fixture, makeLayer } from '../presets';
import { emptyDesk, stepValue, type Lane, type Preset, type Recipe, type Value } from '../recipeDesk';
import { defaultSpread, selectGrid } from '../selectionGrid';
import { sourceStack, type SourceAttribute } from '../sourceStack';
import { touringModes } from '../touring';

const strip = () => fixture('strip', 'rim', 0.5, 0.5, 0.5, { id: 'rail', ledCount: 4 });
const head = () => applyPersonality(fixture('moving_head', 'center', 0.5, 0.5, 0.5, {id: 'head'}),
  touringModes().find(p => p.catalog === 'rivale-65')!, true);
function rig(f: Fixture = strip()) {
  const show = createShow('blank');
  show.fixtures = autoPatch([f]);
  const item = show.fixtures[0];
  show.duration = 18;
  show.master = show.levels[f.group] = 1;
  show.bpm = 120;
  const desk = show.desk = emptyDesk();
  desk.groups.push({n: 1, name: 'Targets', points: selectGrid(show.fixtures, 'all')});
  show.cues = [0, 6, 12].map((time, i): Cue => ({
    id: 'q' + i, name: 'Cue ' + i, time, fade: 0, notes: 'private notes', focus: {},
    layers: [makeLayer({effect: 'solid', signal: 'off', level: 1, target: 'all',
      colors: ['#ff0000', '#ff0000', '#ff0000']})],
  }));
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  function read(age = 0) {
    const cue = show.cues[1];
    return engine.render({ show, cue, time: cue.time + age, cueAge: age, audio, mix: 1, blackout: false });
  }
  const trace = (a: SourceAttribute, age = 0) => sourceStack(show, 1, item, a, age, engine.speedMasters);
  return {show, item, cue: show.cues[1], desk, read, trace, engine};
}
function preset(n: number, attr: Lane, ...values: Value[]): Preset {
  return {n, name: 'Source ' + n, scope: 'universal', attr, steps: values.map(stepValue), bpm: 60, master: 0};
}
const line = (preset: number, group = 1): Recipe => ({group, preset, part: 1, spread: defaultSpread, timed: false});

it('traces a release separately from its parent hold and the next authored cue', () => {
  const {show, cue, trace} = rig();
  show.cues[0].callNumber = 10.5;
  show.cues[0].tracking = {rail: {level: {kind: 'block', value: 0.7, owner: 'operator'}}};
  cue.tracking = {rail: {'cell:2:level': {kind: 'move', value: null, owner: 'operator', protected: true}}};
  show.cues[2].tracking = {rail: {level: {kind: 'restore', value: 0.4, owner: 'assistant'}}};
  validateShow(show);
  const result = trace('cell:2:level');
  expect(result).toMatchObject({
    title: 'Fixture tracking', value: 0.7, cue: 2, attr: 'cell:2:level', cell: 2,
    tracking: {
      source: {cue: 2, released: true, kept: true, protected: true}, fallback: 'level',
      parent: {cue: 1, call: 10.5, kept: true, inherited: true, protected: false, value: 0.7},
      effective: {kind: 'block'}, next: 3, nextLane: 'level',
    },
  });
  expect(result.rows.map(r => r.detail).join(' ')).toMatch(/Release.*Protected.*70%.*Block.*Kept/);
});

it('uses the actual step, phase, linked value and speed, without seeking or advancing live clocks', () => {
  const {show, cue, desk, read, trace, engine} = rig();
  const p = preset(1, 'level', 0, 1);
  p.master = 1;
  delete p.steps[1].value;
  Object.assign(p.steps[1], {ref: 2, transition: 100});
  desk.presets = [p, preset(2, 'level', 1)];
  desk.masters[0] = 60;
  cue.recipes = [line(1)];
  validateShow(show);
  const before = JSON.stringify(show);
  expect(read(0.625).rgb.get('rail')![0]).toBe(64);
  engine.speedMasters.set(1, 120);
  expect(trace('level', 1.25).value).toBe(0);
  expect(read(0.625).rgb.get('rail')![0]).toBe(64);
  const sample = trace('level', 0.625);
  expect(sample.recipe).toMatchObject({
    step: 2, from: 1, steps: 2, mix: 0.25, value: 0.25, ref: 2, toValue: 1,
    cycles: 0.625, phase: 0, master: 1, savedBpm: 60, bpm: 120, kept: true,
  });
  trace('level', 0.2);
  expect(trace('level', 0.75).value).toBe(0.75);
  expect(read(0.75).rgb.get('rail')![0]).toBe(191);
  expect(JSON.stringify(show)).toBe(before);
});

it('resolves cell recipes, stored cell overrides and fixture recipes in mixer order', () => {
  const {show, cue, desk, trace, read} = rig();
  desk.groups.push({n: 2, name: 'Cells', points: selectGrid(show.fixtures, '1.*')});
  desk.presets = [preset(1, 'level', 0.2), preset(2, 'level', 0, 1)];
  cue.tracking = {rail: {
    level: {kind: 'move', value: 0.3, owner: 'assistant'},
    'cell:3:level': {kind: 'move', value: 0.8, owner: 'operator'},
  }};
  cue.recipes = [line(1)];
  validateShow(show);
  expect(trace('cell:3:level')).toMatchObject({value: 0.8, title: 'Tracked target', recipes: [{preset: 1}]});
  expect(trace('cell:1:level')).toMatchObject({value: 0.2, title: 'Fixture recipe'});
  expect([...read().rgb.get('rail')!]).toEqual([51,0,0, 51,0,0, 204,0,0, 51,0,0]);
  cue.recipes = [...cue.recipes, {...line(2, 2), timed: true, spread: {
    ...defaultSpread, phase: [0, 270], delay: [0, 3], fade: [1, 4],
  }}];
  validateShow(show);
  const cell = trace('cell:3:level');
  expect(cell.recipes).toHaveLength(2);
  expect(cell.recipe).toMatchObject({preset: 2, phase: 180, value: 1, timing: {source: 'spread', delay: 2, duration: 3}});
  expect(cell.tracking?.source).toMatchObject({value: 0.8, kept: true});
  expect(read().rgb.get('rail')![6]).toBe(255);
  expect(trace('level').value).toBe(0.2);
});

it('shows the linked palette, implicit preservation, grading, arc and pixel feed precedence', () => {
  const {show, cue, trace} = rig();
  const linked = makeLayer({name: 'Copper', mask: ['rail'], keepColor: true});
  const entry = makeEntry(show, 'color', 'Warm copper', linked);
  linkLayer(linked, entry);
  show.library = [entry];
  cue.arc = {...neutralArc(), palette: 'glacier', locked: true};
  cue.balance = {rim: {gain: 0.8, saturation: 1, hue: 15}, truss: {gain: 0, saturation: 1, hue: 0}};
  cue.layers = [makeLayer({target: 'rim', liveOverlay: true}), linked,
    makeLayer({target: 'rim'}), makeLayer({enabled: false}), makeLayer({mask: ['other']})];
  const stack = trace('cell:2:color');
  expect(stack.balance?.grades).toEqual([{zone: 'rim', gain: 0.8, saturation: 1, hue: 15}]);
  expect(stack.layers).toMatchObject([
    {overlay: true}, {linked: {name: 'Warm copper'}, kept: true, arc: false, stackKept: true}, {arc: true},
  ]);
  setPixelTrack(cue, 'strip', {...pixelDefaults, target: 'strip', level: 80});
  setPixelTrack(cue, 'strip-rim', {...pixelDefaults, target: 'strip-rim', level: 35});
  const pixel = trace('cell:2:color');
  expect(pixel.pixels).toMatchObject({target: 'strip-rim', level: 35, kept: true, arc: true});
  expect(pixel.suppressedByFeed).toBe(2);
  expect(pixel.layers).toMatchObject([{number: 1, overlay: true}]);
  cue.arc.palette = 'source';
  const borrowed = trace('cell:2:color').pixels!;
  expect(borrowed.borrowed).toMatchObject({number: 2, name: 'Copper', kept: true});
  expect(borrowed.colors).toEqual(linked.colors);
  expect(borrowed.colors).not.toBe(linked.colors);
});

it('follows the winning beam and motion layers, with shutter optics on the musical beat', () => {
  const {show, cue, desk, trace} = rig(head());
  cue.layers = [
    makeLayer({target: 'all', choreography: {beats: 4, loop: true, keys: [
      {at: 0, ease: 'linear', zoom: 10, iris: 1, frost: 0},
      {at: 4, ease: 'linear', zoom: 30, iris: 0, frost: 1},
    ]}}),
    makeLayer({mask: ['head'], point: {x: 0.1, depth: 0.2, y: 0.5}, focusDistance: 0.2, zoom: 50}),
  ];
  cue.arc = {...neutralArc(), motion: 50};
  cue.focus.head = {pan: 7, tilt: 12};
  expect(trace('iris', 1).layers).toMatchObject([{number: 1, value: '50%', keys: {beat: 2}}]);
  expect(trace('frost', 1).layers[0].value).toBe('50%');
  expect(trace('zoom', 1).layers).toMatchObject([{number: 1, value: '15°', keys: {beat: 1}}]);
  expect(trace('focusDistance').layers).toMatchObject([{number: 2, value: '20%'}]);
  expect(trace('pan')).toMatchObject({
    title: 'Cue focus', focus: {value: 7, kept: true}, layers: [{number: 2, overriddenByFocus: true}],
  });
  desk.presets = [preset(1, 'iris', 0.2)];
  cue.recipes = [line(1)];
  expect(trace('iris').recipe).toMatchObject({value: 0.2, preset: 1});
});

it('shows the targeted mark and falls back to fixture aim when the path is unreachable', () => {
  const {cue, trace} = rig(head());
  cue.layers = [makeLayer({target: 'all', focusPath: {active: true, keys: [
    {time: 0, curve: 'linear', x: 0.3, depth: 0.1, y: 0.9},
    {time: 1, curve: 'linear', x: 0.5, depth: 0.1, y: 0.9},
    {time: 2, curve: 'linear', x: 0.7, depth: 0.1, y: 0.1},
  ]}})];
  expect(trace('pan', .5).layers[0]).toMatchObject({
    field: 'focusPath', kept: true, anchor: {mark: 1, x: .4, reachable: true},
  });
  cue.fade = 1;
  cue.transition = {landPosition: true, parts: [
    {number: 3, name: 'Position', fixtures: ['head'], lanes: ['position'], delay: 0, duration: 1, ease: 'linear'},
  ]};
  expect(trace('pan', .5).layers[0].anchor).toMatchObject({mark: 2, x: .5, age: 1, landing: true});
  expect(trace('pan', 2)).toMatchObject({
    title: 'Fixture aim', layers: [{anchor: {mark: 3, age: 2, landing: false, reachable: false}}],
  });
});

it('bounds rows in UTF-8, omits private data and sanitizes layer and recipe names', () => {
  const {cue, desk, trace} = rig();
  cue.layers = Array.from({length: 50}, (_, i) => makeLayer({
    name: i === 0 ? 'C:\\private\\mix.wav' : '<b>\u0000' + '🎤'.repeat(60), target: 'all',
  }));
  desk.presets = [{...preset(1, 'level', 0.5), name: 'hidden.mp4'}];
  cue.recipes = [line(1)];
  const result = trace('level');
  expect(new TextEncoder().encode(JSON.stringify(result.rows)).length).toBeLessThan(10240);
  expect(result.omittedRows).toBeGreaterThanOrEqual(26);
  expect(JSON.stringify(result)).not.toMatch(/private|\.wav|\.mp4|<b>|\\u0000/);
});
