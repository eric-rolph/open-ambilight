import { expect, it } from 'vitest';
import { makeExecutor } from '../executorDesign';
import { type Cue, type Show } from '../model';
import { correction } from '../outputLanes';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { buildPlan } from '../showPlan';
import { compareEvidence, explainEvidence } from '../takeEvidence';

const music = {audio: 'clock' as const, sensitivity: 1};
function rig(head = false) {
  const s = createShow('blank');
  s.fixtures = [fixture(head ? 'moving_head' : 'strip', 'center', .5, .5, .5, {
    id: 'a', ledCount: head ? 1 : 120, dmxUniverse: 72, dmxChannel: head ? 1 : 508,
  })];
  s.master = s.levels.center = 1;
  s.duration = 4;
  s.cues = [0, 1.037, 2].map((time, i): Cue => ({
    time, id: 'q' + i, name: 'Cue ' + i, notes: 'Confidential', fade: 0, focus: {},
    layers: [makeLayer({effect: 'solid', target: 'all', movement: 'hold', signal: 'off', level: 1,
      colors: ['#ff0000', '#ff0000', '#ff0000']})],
  }));
  return s;
}
function job(before: Show, after: Show) {
  return {kind: 'compare' as const, before, after, scope: 'cue' as const, at: 1.5, music};
}

it('replays a moving motor from an off-grid cue origin and verifies only the selected address and byte', () => {
  const before = rig(true);
  before.cues[1].fade = .1;
  before.cues[0].tracking = {a: {pan: {kind: 'move', value: -110, owner: 'assistant'}}};
  const after = buildPlan(before, {fixture: 0, layer: 0, cue: 0}, correction(2, 1, before.fixtures[0], 1, 'pan', '120')!).show;
  const {result} = compareEvidence({...job(before, after), attribute: 'position'});
  expect(result).toMatchObject({replayFrom: 1.037, outcome: 'changed', total: 1,
    history: {frames: 39, start: 1.037, end: 2, rate: 40}, changedCues: 1, cues: [{cue: 2, call: 2}]});
  const {time, replayFrom, rate, frames, universe, channel, from, to, before: left, after: right} = result.rows[0].peak!;
  expect(time).toBeGreaterThan(replayFrom);
  for (const [show, side, value] of [[before, left, from], [after, right, to]] as const) {
    const probe = {kind: 'explain' as const, show, query: {...side, time}, music, replayFrom,
      expected: {universe, channel, value}};
    const replay = explainEvidence(probe);
    expect(replay).toMatchObject({history: {start: replayFrom, rate, frames}, verified: true, observed: value});
    expect(explainEvidence({...probe, expected: {...probe.expected, value: value ^ 1}})).toMatchObject({
      verified: false, observed: value,
    });
    expect(explainEvidence({...probe, expected: {...probe.expected, universe: 1}})).toMatchObject({
      verified: false, observed: null,
    });
    if (show === after) expect(explainEvidence({...probe, replayFrom: time}).physical).not.toBe(replay.physical);
  }
});

it('captures competing recorded starts and releases between sample times without changing neighboring emitters', () => {
  const before = rig();
  function playback(slot: number, value: string) {
    const e = {...makeExecutor(slot, [before.cues[0]]), trackingPriority: slot * 10, attack: 0, release: 0};
    e.steps[0].tracking = {a: {'cell:2:color': {kind: 'move', value, owner: 'operator'}}};
    return e;
  }
  const upper = playback(6, '#0000ff'), lower = playback(4, '#00ff00');
  before.executors = [upper, lower];
  const after = structuredClone(before);
  after.take = [
    {executor: lower.id, at: 1.12, action: 'go'}, {executor: upper.id, at: 1.22, action: 'go'},
    {executor: upper.id, at: 1.31, action: 'off'}, {executor: lower.id, at: 1.45, action: 'off'},
  ];
  const {result} = compareEvidence(job(before, after));
  expect(result).toMatchObject({outcome: 'changed', take: {before: false, after: true}, changed: 1,
    attributeCounts: {color: 1, shutter: 0, position: 0},
    slots: 3, universes: [73], rows: [{before: 1, after: 1, peak: {after: {fixture: 1, cell: 2, slot: 4}}}]});
  expect(result.first).toBeCloseTo(1.137);
  expect(result.last).toBeCloseTo(1.437);
  const read = (frame: number, cell = 2) => explainEvidence({
    kind: 'explain', show: after, query: {time: result.replayFrom + frame / 40, fixture: 1, cell, attr: 'color'},
    replayFrom: result.replayFrom, music,
  });
  expect(read(5).rgb).toEqual([0, 255, 0]);
  expect(read(8)).toMatchObject({rgb: [0, 0, 255], latest: {slot: 6}});
  expect(read(8).claims).toHaveLength(2);
  expect(read(8, 3).rgb).toEqual([255, 0, 0]);
  expect(read(12).rgb).toEqual([0, 255, 0]);
  expect(read(18).rgb).toEqual([255, 0, 0]);
});

it('distinguishes patch-only changes, overlapping ownership and identical output', () => {
  const before = rig(), after = structuredClone(before);
  expect(compareEvidence(job(before, after)).result).toMatchObject({outcome: 'unchanged', total: 0, first: null, last: null});
  after.fixtures[0].dmxUniverse = 80;
  expect(compareEvidence(job(before, after)).result).toMatchObject({
    outcome: 'patch', patchRows: 1, assigned: 360, released: 360, compared: 0, slots: 0, changed: 0,
    changedCues: 0, rows: [{patch: 'repatched', beforeAddress: '72.508', afterAddress: '80.508', first: null}],
  });
  after.fixtures[0].dmxUniverse = 72;
  after.fixtures[0].id = 'replacement';
  after.master = .5;
  const request = {...job(before, after), fixture: 1};
  const left = compareEvidence(request).result;
  const right = compareEvidence({...request, side: 'after'}).result;
  expect(left).toMatchObject({total: 1, changed: 2, reassigned: 360, rows: [{patch: 'removed', after: null}]});
  expect(right.rows[0]).toMatchObject({patch: 'added', before: null, peak: left.rows[0].peak});
  expect(compareEvidence({...request, attribute: 'position'}).result).toMatchObject({changed: 2, total: 0, rows: []});
});

it('verifies reserved and shutter slots independently of a larger dimmer change', () => {
  const before = rig();
  before.fixtures = [applyPersonality(fixture('spot', 'center', .5, .5, .5, {id: 'a'}), {
    name: 'Gate', manufacturer: 'Test', mode: 'Three', panRange: 180, tiltRange: 90, cells: 1,
    channels: [{name: 'Dimmer', role: 'dimmer'}, {name: 'Gate', role: 'shutterOpen', value: 10},
      {name: 'Reserved', role: 'fixed', value: 2}],
  }, true)];
  const after = structuredClone(before);
  after.fixtures[0].enabled = false;
  for (const [attribute, role, byte] of [['control', 'fixed', 2], ['shutter', 'shutterOpen', 10]] as const) {
    const {result} = compareEvidence({...job(before, after), attribute});
    expect(result.attributeCounts).toMatchObject({shutter: 1, control: 1, intensity: 1});
    const p = result.rows[0].peak!;
    expect(p).toMatchObject({beforeRole: role, afterRole: role, from: byte, to: 0});
    const replay = explainEvidence({kind: 'explain', show: before, query: {...p.before, time: p.time}, music,
      replayFrom: p.replayFrom, expected: {universe: p.universe, channel: p.channel, value: byte}});
    expect(replay).toMatchObject({verified: true, observed: byte});
    expect(replay.channels.find(c => c.slot === p.before.slot)).toMatchObject({role, related: false});
  }
});

it('identifies a shorter proposed timeline ending in blackout without inventing an extra cue', () => {
  const before = rig(), after = structuredClone(before);
  after.duration = 3;
  const {result} = compareEvidence({...job(before, after), scope: 'show'});
  expect(result).toMatchObject({changedCues: 1, first: 3, last: 3.975, changedFrames: 40,
    cues: [{cue: null, changed: 40}], rows: [{peak: {afterEnded: true, to: 0}}]});
});

it('paginates a full timeline without exposing ids, notes, paths or spectra', () => {
  const before = rig();
  before.fixtures = Array.from({length: 27}, (_, i) => ({...before.fixtures[0], id: 'Confidential' + i,
    name: 'Confidential@example.org', dmxUniverse: i * 2 + 1}));
  before.cues = Array.from({length: 27}, (_, i) => ({...before.cues[0], id: 'q' + i, time: i / 8, name: 'C:/Confidential.wav'}));
  const after = structuredClone(before);
  after.master = .1;
  const q = {...job(before, after), scope: 'show' as const, count: 25,
    music: {audio: 'recording' as const, sensitivity: .7, bins: new Uint8Array(159 * 256)}};
  const {result, trace} = compareEvidence(q);
  expect(result).toMatchObject({total: 27, nextStart: 26, changedCues: 27, nextCueStart: 26, changedFrames: 160});
  expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThan(128 * 1024);
  expect(JSON.stringify(result)).not.toMatch(/Confidential|bins/i);
  const next = compareEvidence({...q, start: 26, cueStart: 26}, undefined, trace).result;
  expect(next).toMatchObject({total: 27, nextStart: null, changedCues: 27, nextCueStart: null});
  expect(next.rows).toHaveLength(2);
  expect(next.cues).toHaveLength(2);
});

it('rejects mismatched audio, invalid pagination, bad replay windows and incomplete inputs before sampling', () => {
  const s = rig();
  const q = job(s, s);
  expect(() => compareEvidence({...q, music: {audio: 'measured', sensitivity: 1}})).toThrow(/Nightfall/);
  for (const bins of [undefined, new Uint8Array(158), new Uint8Array(140 * 256)])
    expect(() => compareEvidence({...q, music: {audio: 'recording', sensitivity: 1, bins}})).toThrow(/analysis/);
  expect(() => compareEvidence({...q, start: 0})).toThrow(/page/);
  expect(() => compareEvidence({...q, count: 26})).toThrow(/page/);
  expect(() => compareEvidence({...q, after: {...s, fixtures: []}})).toThrow(/fixture/);
  expect(() => compareEvidence({...q, after: {...s, duration: Infinity}})).toThrow(/timeline/);
  expect(() => explainEvidence({kind: 'explain', show: s, music, replayFrom: 0,
    query: {time: 3, attr: 'color', fixture: 1, slot: 361}})).toThrow(/slot/);
  for (const time of [Infinity, .001, 1e15, -1, NaN, s.duration])
    expect(() => explainEvidence({kind: 'explain', show: s, music, replayFrom: 0,
      query: {time, attr: 'color', fixture: 1}})).toThrow(/sampled frame/);
});
