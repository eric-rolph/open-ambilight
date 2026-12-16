import { describe, expect, it } from 'vitest';
import { neutralArc } from '../arcLook';
import { arcFallback, type ArcEvidence } from '../arcMusic';
import { validateShow, type Show } from '../model';
import { nightfallShowcase } from '../nightfallShowcase';
import { autoPatch } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { emptyDesk, stepValue } from '../recipeDesk';
import { defaultSpread, selectGrid } from '../selectionGrid';
import { buildPlan } from '../showPlan';
import { touringModes } from '../touring';
import { trackedSource } from '../tracking';
import {
  fromToken, lastCue, opticRequest, readOptic, verifyWheelSteps, wheelSteps, wheelValue,
  type ChoiceMap, type Selection,
} from '../wheelDirection';
import { compareWheelRange, compareWheels, wheelMenu } from '../wheelEvidence';

const one: Selection = { cue: 2, fixture: 1, last: 1, scope: 'only' };
const track: Selection = { ...one, scope: 'track' };
const pair: Selection = { ...one, last: 2 };
const edits: ChoiceMap = { indexedGobo: { slot: '3', direction: 'forward', amount: 35 } };
const reply = { ...edits.indexedGobo!, intent: 'punctuate', signal: 'bass' };
const meters: ArcEvidence = {
  energy: 79, bass: 93, tone: 34, attacks: 52, rise: 31, air: 48, peak: 12, repeat: 0, reason: 'Private notes',
};

function rig(...modes: string[]) {
  const s = createShow('blank');
  if (!modes.length) modes = ['rivale-65'];
  s.fixtures = autoPatch(modes.map((mode, i) => applyPersonality(
    fixture('moving_head', 'truss', 0.5, 0.5, 0.5, { id: 'head' + i }),
    touringModes().find(p => p.catalog === mode)!, true,
  )));
  s.cues = [0,10,20,30,40].map((time, i) => ({ ...s.cues[0], time, id: 'q' + i, name: 'Cue ' + i }));
  return validateShow(s);
}
const menu = (s: Show) => wheelMenu(s.fixtures[0]);
function replay(s: Show, selection: Selection, instructions = edits, automated = false) {
  const batch = wheelSteps(s, selection, menu(s), instructions, automated);
  const pos = { cue: selection.cue - 1, fixture: selection.fixture - 1, layer: 0 };
  const plan = buildPlan(s, pos, batch.lines.join('\n'));
  const draft = validateShow(JSON.parse(JSON.stringify(plan.show)));
  function verify(candidate: Show) { verifyWheelSteps(s, candidate, selection, batch); }
  verify(draft);
  return { batch, draft, verify };
}

describe('Optical proposals crossing the Assistant programming boundary', () => {
  it('rehearses two wheels on four Nightfall fixtures, checks all 16 changed bytes and restores the following cue', () => {
    const s = nightfallShowcase();
    const selection: Selection = { cue: 7, fixture: 1, last: 4, scope: 'only' };
    const wheel = menu(s).find(w => w.key === 'indexedGobo')!;
    const music = arcFallback(s)[6];
    const request = opticRequest(s, selection, music, wheel, 'Spin on the drop');
    expect(request).toMatchObject({ section: 'drop', wheel: 'indexedGobo', drive: true, current: 'patch' });
    expect(request.duration).toBeCloseTo(s.cues[7].time - s.cues[6].time);
    const { choice } = readOptic(reply, wheel, music);
    const before = JSON.stringify(s);
    const { batch, draft } = replay(s, selection, {
      fixedGobo: { slot: '4', direction: 'rest', amount: 0 }, indexedGobo: choice,
    }, true);
    expect(batch.lines).toEqual(['cue 7 fixture 1-4 fixedgobo 4 only', 'cue 7 fixture 1-4 indexedgobo 3@forward35 only']);
    expect(batch.expected).toHaveLength(8);
    const ids = s.fixtures.slice(0,5).map(f => f.id);
    const samples = compareWheelRange(s, draft, ids, 31);
    expect(samples.map(r => r.changes.reduce((sum, c) => sum + c.changedBytes, 0))).toEqual([4,4,4,4,0]);
    for (const row of samples.slice(0,4)) {
      const spin = row.after!.wheels.find(w => w.key === 'indexedGobo')!;
      expect(spin.status).toBe('matched');
      expect(spin.bytes.map(b => b.value)).toEqual([34,168,180]);
    }
    const next = compareWheels(s, draft, ids[0], s.cues[7].time + 2);
    expect(next.changes.every(c => c.changedBytes === 0)).toBe(true);
    expect(next.after!.wheels.find(w => w.key === 'indexedGobo')?.origin)
      .toMatchObject({ cue: 8, kind: 'restore', value: null });
    expect(JSON.stringify(s)).toBe(before);
  });

  it('limits generated choices to one chart and a music summary, with no notes, macros or fixture identifiers', () => {
    const s = rig('lucius-43');
    s.cues[0].tracking = { head0: { prism1: { value: 'lucius-43:1@reverse20', owner: 'assistant', kind: 'move' } } };
    const prism = menu(s).find(w => w.key === 'prism1')!;
    const request = opticRequest(s, one, meters, prism, '   Widen the image   ');
    expect(request).toMatchObject({
      task: 'wheel', brief: 'Widen the image', family: 'prism', wheel: 'prism1', drive: true, stepped: false,
      current: '1@reverse20', duration: 10,
    });
    expect(request.choices.map(c => c.slot)).toEqual(['0','1']);
    expect(Object.keys(request.music).sort()).toEqual(['air','attacks','bass','energy','rise','tone']);
    expect(JSON.stringify(request)).not.toMatch(/head0|Private notes|macro|lucius-43|selector|byte/i);
    expect(() => opticRequest(s, one, meters, prism, '   ')).toThrow();
    expect(() => opticRequest(s, one, meters, { ...prism, slots: [] }, 'Try it')).toThrow();
    const response = readOptic({ ...reply, slot: '1' }, prism, meters);
    expect(response.choice).toEqual({ slot: '1', amount: 35, direction: 'forward' });
    expect(response.note).toMatch(/Mark the accent.*Bass 93/);
  });

  it('rejects malformed or out-of-scope suggestions before any mutation', () => {
    const s = rig('lucius-43');
    const wheels = menu(s);
    const prism = wheels.find(w => w.key === 'prism1')!;
    const fixed = wheels.find(w => w.key === 'fixedGobo')!;
    const valid = { ...reply, slot: '1' };
    const before = JSON.stringify(s);
    for (const reply of [
      null, false, [], {}, 'cue 2 fixture 1 prism1 1 only', { ...valid, raw: 255 },
      { ...valid, amount: '35' }, { ...valid, amount: 0 }, { ...valid, amount: 101 },
      { ...valid, amount: NaN }, { ...valid, amount: 50.2 }, { ...valid, amount: -1 },
      { ...valid, slot: 1 }, { ...valid, slot: '01' }, { ...valid, slot: 'macro1', direction: 'rest', amount: 0 },
      { ...valid, slot: '0' }, { ...valid, direction: 'rest' }, { ...valid, direction: 'stepforward' },
      { ...valid, slot: '0', direction: 'rest', amount: 0, intent: 'echo' }, { ...valid, intent: 'clear' },
      { ...valid, direction: 'constructor' }, { ...valid, intent: 'prototype' }, { ...valid, signal: '__proto__' },
      { ...valid, intent: 'cue 2' }, { ...valid, signal: 'off' }, { ...valid, slot: '1\ncue 2 fixture 1 prism1 0 track' },
    ]) expect(() => readOptic(reply, prism, meters)).toThrow();
    expect(() => readOptic(valid, fixed, meters)).toThrow();
    const open = { ...valid, slot: '0', direction: 'rest', amount: 0, intent: 'clear' };
    expect(readOptic(open, prism, meters).choice).toEqual({ slot: '0', direction: 'rest', amount: 0 });
    expect(readOptic({ ...valid, direction: 'rest', amount: 0 }, fixed, meters).choice)
      .toEqual({ slot: '1', direction: 'rest', amount: 0 });
    expect(JSON.stringify(s)).toBe(before);
  });

  it('keeps zero index distinct on banked drives, preserves stepped direction and rejects unsupported motors', () => {
    const vl = menu(rig('vl3600-54')).find(m => m.key === 'indexedGobo')!;
    const standard = menu(rig()).find(m => m.key === 'indexedGobo')!;
    for (const motion of ['index0', 'index100', 'forward1', 'reverse100', 'stepforward20', 'stepreverse35']) {
      const value = 'vl3600-54:3@' + motion;
      expect(wheelValue(vl, fromToken(value))).toBe(value);
    }
    const zero = { slot: '2', direction: 'index' as const, amount: 0 };
    expect(wheelValue(standard, zero)).toBe('rivale-65:2');
    expect(wheelValue(vl, zero)).toBe('vl3600-54:2@index0');
    expect(() => wheelValue(standard, { ...zero, direction: 'stepforward', amount: 20 })).toThrow();
    expect(() => wheelValue(standard, { ...zero, slot: '8' })).toThrow();
    expect(() => wheelValue(standard, { ...zero, slot: '0' })).toThrow();
  });

  it('checks every fixture before proposing edits, including AI-specific ownership and explicit release semantics', () => {
    const s = rig('rivale-65', 'rivale-65');
    s.cues[0].tracking = { head1: { indexedGobo: { value: 'rivale-65:1', owner: 'operator', kind: 'move' } } };
    const row = s.cues[0].tracking.head1;
    const attempt = (automated: boolean) => wheelSteps(s, pair, menu(s), edits, automated);
    expect(() => attempt(true)).toThrow(/Fixture 2.*held by cue 1/);
    expect(attempt(false).expected).toHaveLength(2);
    row.indexedGobo = { owner: 'operator', kind: 'block', value: null };
    expect(() => attempt(true)).toThrow(/held/);
    row.indexedGobo = { owner: 'operator', kind: 'move', value: null };
    expect(attempt(true).expected).toHaveLength(2);
    row.indexedGobo = { owner: 'assistant', protected: true, kind: 'move', value: null };
    expect(() => attempt(true)).toThrow(/held/);
    expect(() => attempt(false)).toThrow(/held/);
    expect(wheelSteps(s, one, menu(s), edits, true).expected).toHaveLength(1);
  });

  it('honors each track-forward boundary independently, including operator-owned and locked future cues', () => {
    const s = rig('rivale-65', 'rivale-65');
    const selection = { ...track, last: 2 };
    s.cues[3].tracking = { head0: { indexedGobo: {
      value: 'rivale-65:2', kind: 'move', owner: 'operator', protected: true,
    } } };
    expect(lastCue(s, 2, 'head0', 'indexedGobo', 'track')).toBe(3);
    expect(lastCue(s, 2, 'head0', 'indexedGobo', 'only')).toBe(2);
    expect(lastCue(s, 2, 'head1', 'indexedGobo', 'track')).toBe(5);
    const { draft, batch } = replay(s, selection);
    expect(batch.expected.map(m => m.end)).toEqual([3,5]);
    expect(trackedSource(draft.cues, 2, 'head0', 'indexedGobo')?.value).toBe('rivale-65:3@forward35');
    expect(trackedSource(draft.cues, 4, 'head1', 'indexedGobo')?.value).toBe('rivale-65:3@forward35');
    expect(draft.cues[3].tracking).toEqual(s.cues[3].tracking);
    s.cues[3].arc = { ...neutralArc(), locked: true };
    expect(() => wheelSteps(s, selection, menu(s), edits, true)).toThrow(/locked/);
    expect(() => wheelSteps(s, track, menu(s), edits, true)).not.toThrow();
    s.cues[1].arc = { ...neutralArc(), locked: true };
    expect(() => wheelSteps(s, one, menu(s), edits, true)).toThrow(/locked/);
  });

  it('rechecks recipe membership on a scope change, including dark cues and group subsets', () => {
    const s = rig('rivale-65', 'rivale-65');
    const desk = emptyDesk();
    s.desk = desk;
    desk.groups.push({ n: 1, name: 'Second head', points: selectGrid(s.fixtures.slice(1), 'all') });
    desk.presets.push({
      n: 1, name: 'Texture', scope: 'universal', attr: 'indexedGobo', bpm: 60, master: 0,
      steps: [stepValue('rivale-65:4')],
    });
    s.cues[3].recipes = [{ group: 1, preset: 1, part: 0, spread: defaultSpread, timed: false }];
    s.cues[3].layers.forEach(l => { l.enabled = false; });
    validateShow(s);
    const selection: Selection = { ...pair, scope: 'track' };
    const propose = (target: Selection) => wheelSteps(s, target, menu(s), edits, true);
    expect(() => propose(pair)).not.toThrow();
    expect(() => propose(track)).not.toThrow();
    expect(() => propose(selection)).toThrow(/Fixture 2.*recipe/);
    expect(() => propose({ ...pair, cue: 4 })).toThrow(/recipe/);
    expect(() => propose({ ...pair, cue: 5 })).not.toThrow();
    expect(() => wheelSteps(s, selection, menu(s), edits, false)).not.toThrow();
    expect(() => wheelSteps(s, selection, menu(s), {
      fixedGobo: { slot: '4', direction: 'rest', amount: 0 },
    }, true)).not.toThrow();
    s.cues[2].tracking = { head1: { indexedGobo: { value: null, owner: 'operator', kind: 'move' } } };
    expect(() => propose(selection)).not.toThrow();
  });

  it('detects a surprise tracking interruption even if the inserted instruction repeats the same value', () => {
    const s = rig();
    const { draft, verify } = replay(s, track);
    draft.cues[3].tracking = structuredClone(draft.cues[1].tracking);
    expect(() => verify(draft)).toThrow(/interrupt/);
    const last = replay(s, { ...one, cue: 5 });
    expect(last.draft.cues).toHaveLength(5);
    expect(last.batch.expected[0].end).toBe(5);
  });

  it('permits explicitly selected macros only on their chart, at rest and under manual control', () => {
    const s = rig('lucius-68');
    const choice: ChoiceMap = { prism1: { slot: 'macro16', direction: 'rest', amount: 0 } };
    expect(replay(s, one, choice).batch.lines).toEqual(['cue 2 fixture 1 prism1 macro16 only']);
    expect(() => wheelSteps(s, one, menu(s), choice, true)).toThrow(/macro/);
    expect(() => wheelSteps(s, one, menu(s), { prism1: { ...choice.prism1!, direction: 'index' } })).toThrow();
    expect(() => wheelSteps(rig(), one, menu(rig()), choice)).toThrow();
  });

  it('rejects invalid ranges, mixed modes, muted fixtures and stale wheels', () => {
    const s = rig('rivale-65', 'lucius-43');
    for (const bad of [
      { cue: 0 }, { cue: 6 }, { cue: 1.1 }, { fixture: 0 }, { fixture: 1.5 }, { fixture: 2, last: 1 },
      { last: Infinity }, { last: 3 }, { last: 257 },
    ]) expect(() => wheelSteps(s, { ...one, ...bad }, menu(s), edits)).toThrow();
    expect(() => wheelSteps(s, pair, menu(s), edits)).toThrow(/same verified mode/);
    expect(() => wheelSteps(s, one, menu(s), { secondGobo: edits.indexedGobo })).toThrow(/mode changed/);
    expect(() => wheelSteps(s, one, menu(rig('rivale-42')), edits)).toThrow();
    s.fixtures[0].enabled = false;
    expect(() => wheelSteps(s, one, menu(s), edits)).toThrow(/disabled/);
  });

  it('restores an inherited manual setting and rejects tampered identity, timeline, target or next boundary', () => {
    const s = rig();
    s.cues[0].tracking = { head0: { indexedGobo: { owner: 'operator', kind: 'move', value: 'rivale-65:1' } } };
    const { draft, verify } = replay(s, one);
    expect(draft.cues[2].tracking!.head0.indexedGobo)
      .toEqual({ owner: 'operator', kind: 'restore', value: 'rivale-65:1' });
    for (const tamper of [
      (d: Show) => { d.fixtures[0].id = 'wrong'; },
      (d: Show) => { d.cues[1].time += 0.5; },
      (d: Show) => { d.cues[1].tracking!.head0.indexedGobo!.value = 'rivale-65:2'; },
      (d: Show) => { d.cues[1].tracking!.head0.indexedGobo!.owner = 'operator'; },
      (d: Show) => { delete d.cues[2].tracking; },
      (d: Show) => { d.cues[2].tracking!.head0.indexedGobo!.value = null; },
      (d: Show) => { d.cues[2].tracking!.head0.indexedGobo!.kind = 'move'; },
      (d: Show) => { d.cues[2].tracking!.head0.indexedGobo!.owner = 'assistant'; },
      (d: Show) => { d.cues[2].tracking!.head0.indexedGobo!.protected = true; },
    ]) {
      const wrong = structuredClone(draft);
      tamper(wrong);
      expect(() => verify(wrong)).toThrow();
    }
    s.cues[2].tracking = { head0: { indexedGobo: {
      owner: 'operator', protected: true, kind: 'move', value: 'rivale-65:2',
    } } };
    const saved = replay(s, one);
    delete saved.draft.cues[2].tracking!.head0.indexedGobo!.protected;
    expect(() => saved.verify(saved.draft)).toThrow();
  });
});
