import { expect, it } from 'vitest';
import { makeExecutor } from '../executorDesign';
import { explainOutput } from '../explainOutput';
import { type Cue, type Show, validateShow } from '../model';
import { nightfallShowcase } from '../nightfallShowcase';
import { correction, outputSlots, targetForSlot } from '../outputLanes';
import { traceOutput, type TracePeak } from '../outputTrace';
import { buildPatch } from '../patch';
import { applyPersonality } from '../personalities';
import { PLAYER_RATE } from '../playerPackage';
import { createShow, fixture, makeLayer } from '../presets';
import { emptyDesk, stepValue } from '../recipeDesk';
import { defaultSpread, selectGrid } from '../selectionGrid';
import { buildPlan } from '../showPlan';
import { touringModes } from '../touring';

const change = (s: Show, text: string) => buildPlan(s, {cue: 0, layer: 0, fixture: 0}, text).show;
const music = {audio: 'clock' as const, sensitivity: 1};
function rig(head = false) {
  const s = createShow('blank');
  s.fixtures = [head ? fixture('moving_head', 'center', .5, .5, .5, {id: 'a'}) :
    fixture('strip', 'center', .5, .5, .5, {id: 'a', ledCount: 120, dmxUniverse: 72, dmxChannel: 508})];
  s.duration = 4;
  s.master = s.levels.center = 1;
  s.cues = [0, 1.037, 2].map((time, i): Cue => ({
    time, id: 'q' + i, name: 'Cue ' + i, notes: '', fade: 0, focus: {},
    layers: [makeLayer({effect: 'solid', target: 'all', movement: 'hold', signal: 'off', level: 1,
      colors: ['#ff0000', '#ff0000', '#ff0000']})],
  }));
  return s;
}

function replay(s: Show, start: number, p: TracePeak, side: 'before' | 'after') {
  const slot = (side === 'before' ? p.beforeSlot : p.afterSlot) + 1;
  const lane = targetForSlot(s.fixtures[0], slot);
  const out = explainOutput(s, {fixture: 1, ...lane, time: p.at, slot}, music, {start});
  expect(out.history).toEqual({start, frames: 1 + Math.round((p.at - start) * PLAYER_RATE), rate: PLAYER_RATE});
  expect(out.channels.find(c => c.slot === slot)).toMatchObject({
    universe: p.universe, channel: p.channel, value: side === 'before' ? p.from : p.to,
  });
  return out;
}

it('locates the Nightfall showcase selector and both drive bytes from an editable cue-only correction', () => {
  const before = nightfallShowcase();
  const command = correction(7, 1, before.fixtures[0], 1, 'indexedGobo', '3@forward35');
  expect(command).toBe('cue 7 fixture 1 indexedgobo 3@forward35 only');
  const after = change(before, command!);
  const query = {fixture: 1, attr: 'indexedGobo' as const, time: 31};
  const result = explainOutput(after, query);
  expect(result).toMatchObject({cue: 7, audio: 'measured', source: {
    tracking: {source: {owner: 'assistant', cue: 7, kind: 'move'}, next: 8},
  }});
  expect(result.channels.map(c => [c.universe, c.channel, c.value, c.related])).toEqual([
    [1, 32, 34, true], [1, 33, 168, true], [1, 34, 180, true],
  ]);
  for (const channel of result.channels) {
    expect(targetForSlot(after.fixtures[0], channel.slot)).toEqual({attr: 'indexedGobo', cell: 1});
  }
  expect(result.channels[1].word).toBe(168 * 256 + 180);
  expect(result.physical).toBe(result.source.value);
  const next = {...query, time: after.cues[7].time + 1};
  expect(explainOutput(after, next).channels).toEqual(explainOutput(before, next).channels);
});

it('places a selected emitter at its actual address after universe padding and round-trips cell syntax', () => {
  const before = rig();
  const f = before.fixtures[0];
  const command = correction(2, 1, f, 2, 'level', '60');
  expect(command).toBe('cue 2 fixture 1 cell 2 level 60% only');
  expect(correction(2, 1, f, 2, 'level', '60%')).toBe(command);
  for (const value of ['60%%', '60% track', '80;master', '80\nmaster', '60#|', '80,20'])
    expect(correction(2, 1, f, 2, 'level', value)).toBeUndefined();
  const after = change(before, command!);
  const query = {fixture: 1, cell: 2, time: 1.5, attr: 'level' as const};
  let cell:number[]|undefined;
  const point = explainOutput(after, query, undefined, {start:query.time, capture: frame => {
    cell = Array.from(frame.rgb.get(f.id)!.subarray(3, 6));
  }});
  expect(cell).toEqual(point.rgb);
  expect(point).not.toHaveProperty('frame');
  expect(point.rgb).toEqual([153, 0, 0]);
  expect(point.channels.map(c => [c.slot, c.universe, c.channel, c.value])).toEqual([
    [4, 73, 1, 153], [5, 73, 2, 0], [6, 73, 3, 0],
  ]);
  expect(point.source).toMatchObject({attr: 'cell:2:level', value: 0.6});
  expect(targetForSlot(f, 360)).toEqual({attr: 'color', cell: 120});
  expect(explainOutput(after, {...query, slot: 3}).channels).toContainEqual(expect.objectContaining({
    slot: 3, channel: 510, universe: 72, related: false, cell: 1,
  }));
  expect(explainOutput(after, {...query, time: 2.5}).rgb).toEqual([255, 0, 0]);
  expect(correction(1, 1, f, 2, 'color', ' #abcdef ')).toBe('cue 1 fixture 1 cell 2 color #abcdef only');
  expect(correction(1, 1, f, 2, 'level', '80 track')).toBeUndefined();
  expect(correction(1, 1, f, 1, 'iris', '55')).toBeUndefined();
  expect(correction(1, 1, f, 1, 'pan', '20')).toBeUndefined();
});

it.each([-90,90])('reports fixture-local tilt and per-cell intensity on an X4 Bar rolled %i°', (rotation) => {
  const before = rig();
  const mode = touringModes().find(p => p.catalog === 'x4-bar-20-89')!;
  before.fixtures = [applyPersonality(fixture('strip', 'center', .5, .5, .5, {
    id: 'a', rotation, pan: 0, tilt: -12,
  }), mode, true)];
  const s = change(before, 'cue 1 fixture 1 tilt 24 only\ncue 1 fixture 1 cell 2 level 50% only');
  const point = explainOutput(s, {fixture: 1, attr: 'tilt', time: 0.5});
  expect(point).toMatchObject({source: {value: 24}, mainPose: 24, goal: 24, preview: 24, physical: 24});
  expect(point.channels[0].word! * 210 / 65535 - 105).toBeCloseTo(24, 2);
  const cell = explainOutput(s, {fixture: 1, attr: 'level', cell: 2, time: 0.5});
  expect(cell.channels.map(c => [c.slot, c.value])).toEqual([
    [4, 255], [5, 255], [14, 128], [15, 0], [16, 0], [17, 0],
  ]);
});

it('distinguishes a preview gobo from a real channel and reconstructs the native blade word', () => {
  const before = rig(true);
  const mode = touringModes().find(p => p.catalog === 'rivale-65')!;
  const f = applyPersonality(before.fixtures[0], mode, true);
  before.fixtures = [f];
  const pattern = correction(1, 1, f, 1, 'gobo', 'dots')!;
  const blade = correction(1, 1, f, 1, 'blade1b', '25%')!;
  const s = change(before, pattern + '\n' + blade);
  expect(explainOutput(s, {fixture: 1, attr: 'gobo', time: .5})).toMatchObject({
    source: {value: 'dots'}, channels: [],
  });
  const result = explainOutput(s, {fixture: 1, attr: 'blade1b', time: .5});
  expect(result.channels).toHaveLength(2);
  expect(result.channels[0].word).toBe(16384);
  expect(targetForSlot(f, result.channels[1].slot).attr).toBe('blade1b');
});

it('reproduces a motor trajectory at a measured report peak starting between regular timeline frames', () => {
  const before = rig(true);
  before.cues[1].fade = 0.1;
  before.cues[0].tracking = {a: {pan: {kind: 'move', value: -110, owner: 'assistant'}}};
  const after = change(before, correction(2, 1, before.fixtures[0], 1, 'pan', '120')!);
  const report = traceOutput({before, after, scope: 'cue', at: 1.5, ...music});
  const peak = report.rows[0].attributes.position!;
  expect(report.start).toBe(1.037);
  expect(peak.at).toBeGreaterThan(report.start);
  replay(before, report.start, peak, 'before');
  const result = replay(after, report.start, peak, 'after');
  expect(result.attr).toBe('pan');
  expect(result.channels[0].word).toBe(result.channels[0].value * 256 + result.channels[1].value);
  const seek = explainOutput(after, {fixture: 1, attr: 'pan', time: peak.at});
  expect(result.physical).not.toBe(seek.physical);
});

it('resolves the recorded take and shows the claim before group and main masters', () => {
  const before = rig();
  const e = {...makeExecutor(4, [before.cues[0]]), trackingPriority: 50, attack: 0, release: 0};
  e.steps[0].tracking = {a: {'cell:5:color': {kind: 'move', value: '#00ff00', owner: 'operator', protected: true}}};
  before.executors = [e];
  before.master = .5;
  before.levels.center = .8;
  const after = structuredClone(before);
  after.take = [{executor: e.id, at: 1.12, action: 'go'}];
  validateShow(after);
  const report = traceOutput({before, after, scope: 'cue', at: 1.5, ...music});
  const peak = report.rows[0].peak!;
  expect(peak.at).toBeGreaterThanOrEqual(1.12);
  replay(before, report.start, peak, 'before');
  const result = replay(after, report.start, peak, 'after');
  expect(result).toMatchObject({
    cell: 5, attr: 'color', take: true, latest: {at: 1.12, action: 'go', slot: 4},
    main: [255, 0, 0], claimed: [0, 255, 0], gain: .4, afterGain: [0, 102, 0], rgb: [0, 102, 0],
    claims: [{status: 'winner', slot: 4, sourceAttr: 'cell:5:color', priority: 50, owner: 'operator', protected: true}],
  });
  expect(explainOutput(after, {fixture: 1, cell: 5, time: 1, attr: 'color'}).claims).toEqual([]);
});

it('reports the cell recipe clock instead of the fixture timing that it supersedes', () => {
  const s = rig();
  const desk = s.desk = emptyDesk();
  desk.groups = [{name: 'First two', n: 1, points: selectGrid(s.fixtures, '1.1 thru 1.2')}];
  desk.presets = [{n: 1, name: 'Dark', attr: 'level', steps: [stepValue(0)], scope: 'universal', bpm: 90, master: 0}];
  s.cues[1].transition = {parts: [
    {number: 1, name: 'Down', fixtures: ['a'], lanes: ['down'], delay: 0, duration: .1, ease: 'linear'},
  ]};
  s.cues[1].recipes = [{group: 1, preset: 1, part: 1, timed: true,
    spread: {...defaultSpread, delay: [0, .2], fade: [.4, .4]}}];
  validateShow(s);
  const query = {fixture: 1, attr: 'level' as const, cell: 2, time: s.cues[1].time + .3};
  const r = explainOutput(s, query);
  expect(r.previous?.cue).toBe(1);
  expect(r.source.recipe?.timing).toMatchObject({source: 'spread', delay: .2, duration: .4});
  expect(r.transition.part).toBeUndefined();
  expect(r.transition.lane).toBe('down');
  expect(r.transition.fraction).toBeCloseTo(.25);
  expect(r.rgb[0]).toBe(191);
  expect(explainOutput(s, {...query, cell: 3}).transition.part?.number).toBe(1);
});

it('rejects invalid sample requests without reading outside the selected fixture or show', () => {
  const s = rig();
  const query = {fixture: 1, cell: 1, time: 1, attr: 'color' as const};
  expect(() => explainOutput(s, {...query, fixture: 0})).toThrow(/fixture/);
  expect(() => explainOutput(s, {...query, cell: 121})).toThrow(/emitter/);
  expect(() => explainOutput(s, {...query, time: 4})).toThrow(/time/);
  expect(() => explainOutput(s, query, music, {start: 0.001})).toThrow(/sampled frames/);
  const row = buildPatch(s.fixtures).rows[0];
  expect(() => outputSlots(row, new Uint8Array(), 'color', 1, 361)).toThrow(/slot/);
});
