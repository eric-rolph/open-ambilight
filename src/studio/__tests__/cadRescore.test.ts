import { expect, it } from 'vitest';
import { neutralArc } from '../arcLook';
import { attributeSource } from '../attributeSource';
import { activeFixtureIds, chooseProductionCues, prepareProduction, productionContext, readScoreStyle, virtualReplacements } from '../cadProduction';
import { recordingMap } from '../nightfallRecording';
import { serializeNative } from '../fixtureStorage';
import type { Cue } from '../model';
import { bankFixtures, banks, productionNightfall } from '../nightfallRig';
import { pixelDefaults } from '../pixelLook';
import { createShow } from '../presets';
import { fieldKept, fieldSource, recordEdits } from '../programFields';
import { demoMap } from '../score';
import { editTrackingBatch } from '../tracking';

const timing = ({ id, time, fade, callNumber, trigger, transition }: Cue) =>
  ({ id, time, fade, callNumber, trigger, transition });

it('rescores the returned Red Rocks rig around operator edits and tracked cell restores', () => {
  const cad = productionNightfall(false, 'redrocks');
  const head = bankFixtures(cad, banks[0])[0];
  const rail = bankFixtures(cad, banks[4])[0];
  head.x = 0.36;
  const before = structuredClone(cad.cues);
  const intro = cad.cues[0];
  intro.videoCall = {
    compositionId: '13', deckId: '9', columnId: '121', deck: 'Veil', column: 11, label: 'Water',
  };
  intro.pixels = { ...pixelDefaults, target: 'matrix', pattern: 'ripple', palette: 'ember' };
  intro.arc!.palette = 'gold';
  intro.layers[0].level = 0.31;
  intro.focus[head.id] = { pan: 10, tilt: 12 };
  cad.cues[1].fade = 0.66;
  cad.cues[4].arc!.locked = true;
  const track = { id: rail.id, index: 0, owner: 'operator', operation: 'track', attr: 'cell:20:color' } as const;
  cad.cues = editTrackingBatch(cad.cues, [
    { ...track, value: '#ffee00' },
    { ...track, index: 1, operation: 'only', value: '#ff0000' },
  ]);
  recordEdits({ cues: before }, cad, 'operator');
  const original = serializeNative(cad);
  const choices = new Map([[rail.id, 'x4-bar-20-88'], [head.id, 'rivale-42']]);
  const style = readScoreStyle({ commands: ['rescore prism'] });
  expect(style).toBe('prism');
  const review = prepareProduction(cad, choices, style);
  const { show } = review;
  expect(serializeNative(cad)).toBe(original);
  expect(show.fixtures.find(f => f.id === head.id)?.x).toBe(0.36);
  const bar = show.fixtures.find(f => f.id === rail.id)!;
  expect(bar.personality?.catalog).toBe('x4-bar-20-88');
  expect(show.cues.map(timing)).toEqual(cad.cues.map(timing));
  expect(show.cues[4]).toEqual(cad.cues[4]);
  expect(show.cues[2].layers).not.toEqual(cad.cues[2].layers);
  expect(fieldSource(show.cues[2], 'layers')).toBe('assistant');
  const first = show.cues[0];
  expect(first.videoCall).toEqual(intro.videoCall);
  expect(first.pixels).toEqual(intro.pixels);
  expect(first.focus).toEqual(intro.focus);
  expect(first.arc?.palette).toBe('gold');
  for (const key of ['videoCall', 'pixels', 'focus', 'arc.palette']) {
    expect(fieldSource(first, key)).toBe('operator');
    expect(fieldKept(first, key)).toBe(true);
  }
  const kept = first.layers.find(l => l.id === intro.layers[0].id)!;
  expect(kept.level).toBe(0.31);
  expect(fieldKept(kept, 'level')).toBe(true);
  for (const [index, origin, kind, value] of [
    [1, 1, 'move', '#ff0000'],
    [3, 2, 'restore', '#ffee00'],
  ] as const) {
    expect(attributeSource(show, index, bar, track.attr)).toMatchObject({
      protected: true, effective: { index: origin, kind, value, owner: 'operator' },
    });
  }
  // Reject the generated opening without rolling back the reviewed hardware.
  const generated = structuredClone(show.cues);
  const edited = chooseProductionCues(review, new Set([0]));
  expect(edited.cues[0].layers).toEqual(intro.layers);
  expect(edited.cues[0].layers).not.toEqual(generated[0].layers);
  expect(intro.tracking?.[head.id]?.fixedGobo?.value).toBe('rivale-65:2');
  expect(edited.cues[0].tracking?.[head.id]?.fixedGobo?.value).toBe('rivale-42:2');
  expect(edited.cues[0].tracking?.[rail.id]).toEqual(cad.cues[0].tracking?.[rail.id]);
  expect(edited.cues.slice(1)).toEqual(generated.slice(1));
  expect(() => chooseProductionCues(review, new Set([0, cad.cues.length]))).toThrow(/cue/i);
  expect(() => chooseProductionCues(review, new Set([4]))).toThrow(/cue/i);
  expect(show.cues).toEqual(generated);
  expect(serializeNative(cad)).toBe(original);
});

it('uses the same aligned stems, hit accents and editable pickups for a single style and a passage', () => {
  const show = productionNightfall(false, 'redrocks');
  const map = recordingMap();
  const score = (music?: typeof map) => prepareProduction(show, new Map(), 'velvet', music);
  const whole = score();
  const section = prepareProduction(show, new Map(), '', map, undefined, [{end: 32, style:'velvet'}]);
  expect(whole.summary).toContain('Four stems');
  expect(productionContext(show)).toContain('Music [seconds,scene,energy,bass]');
  expect(whole.pickups.some(p => p.target === 11)).toBe(true);
  expect(whole.pickups).toEqual(section.pickups);
  const timing = (review: typeof whole) => review.show.cues.map(c => c.layers.map(l =>
    [l.name, l.target, l.colors, l.level, l.choreography, l.mask]));
  expect(timing(whole)).toEqual(timing(section));
  expect(whole.show.cues.map(c => c.scoreOrigin)).toEqual(show.cues.map(c => c.scoreOrigin));
  const kept = chooseProductionCues(whole, new Set([11]));
  expect(kept.cues[11]).toEqual(show.cues[11]);
  map.moments[11].time += .5;
  expect(productionContext(show, map)).toContain('No aligned analysis');
  expect(score(map).pickups).toEqual([]);
  show.cues[11].time += .5;
  expect(score().pickups).toEqual([]);
});

it('uses musical evidence only while the map still matches the reviewed timeline', () => {
  const cad = createShow('arena');
  const map = demoMap(cad.duration, cad.bpm);
  map.moments = cad.cues.map((c, i) => ({ ...map.moments[i], scene: 'drop', time: c.time }));
  const before = structuredClone(map);
  const opening = (analysis?: typeof map) =>
    prepareProduction(cad, new Map(), 'prism', analysis).show.cues[0].layers
      .map(({ effect, level, colors }) => ({ effect, level, colors }));
  const inferred = opening();
  const measured = opening(map);
  expect(measured).not.toEqual(inferred);
  expect(opening(map)).toEqual(measured);
  expect(map).toEqual(before);
  map.moments[1].time += 1;
  expect(opening(map)).toEqual(inferred);
});

it('leaves programming alone when disabled and rejects locked rescoring atomically', () => {
  const cad = createShow('arena');
  cad.fixtures[0].dmxUniverse = 12;
  const choices = new Map([[cad.fixtures[0].id, 'rivale-42']]);
  for (const cue of cad.cues) cue.arc = { ...neutralArc(), locked: true };
  const before = structuredClone(cad);
  const { show } = prepareProduction(cad, choices, '');
  expect(show.fixtures[0].personality?.catalog).toBe('rivale-42');
  expect(show.cues).toEqual(before.cues);
  expect(() => prepareProduction(cad, choices, 'prism')).toThrow(/locked/i);
  expect(cad).toEqual(before);
});

it('can rescore a completely replaced rig without approving output or reviving muted fixtures', () => {
  const show = createShow('arena');
  show.fixtures.forEach((f,i) => {f.enabled = i === 0;});
  show.fixtures[0].dmxUniverse=12;
  const changes = new Map([[show.fixtures[0].id, 'rivale-42']]);
  const review = prepareProduction(show, changes, 'prism');
  expect(review.changed.size).toBeGreaterThan(0);
  expect(review.show.fixtures.some(f=>f.enabled)).toBe(false);
  const preview = virtualReplacements(activeFixtureIds(show),review.show,review.auditionIds);
  expect(preview.fixtures.filter(f=>f.enabled).map(f=>f.id)).toEqual([show.fixtures[0].id]);
  expect(review.equipment.fixtures.some(f=>f.enabled)).toBe(false);
  expect(review.show.fixtures.some(f=>f.enabled)).toBe(false);
  show.fixtures[0].enabled=false;
  expect(() => prepareProduction(show,changes,'prism')).toThrow(/enable a group/i);
});

it('auditions a replacement after CAD readdressing without writing its former enable state', () => {
  const original = createShow('arena');
  original.fixtures.forEach((f, i) => { f.enabled = i === 0; });
  const active = activeFixtureIds(original);
  const cad = structuredClone(original);
  const unit = cad.fixtures[0];
  unit.dmxUniverse = 12;
  unit.enabled = false;
  const changes = new Map([[unit.id, 'rivale-42']]);
  const review = prepareProduction(cad, changes, 'prism', undefined, active);
  expect(review.changed.size).toBeGreaterThan(0);
  expect([...review.auditionIds]).toEqual([unit.id]);
  const audition = virtualReplacements(active, review.show, review.auditionIds);
  expect(audition.fixtures.filter(f => f.enabled).map(f => f.id)).toEqual([unit.id]);
  expect(audition.fixtures[0].dmxUniverse).toBe(12);
  expect(review.show.fixtures.every(f => !f.enabled)).toBe(true);
  expect(unit.enabled).toBe(false);
  expect(() => prepareProduction(cad, changes, 'prism', undefined, new Set())).toThrow(/enable a group/i);
});

it('never runs a second command embedded in a style, even on an unlocked rig', () => {
  const cad = createShow('arena');
  const before = structuredClone(cad);
  for (const style of ['unknown', 'constructor', 'prism\nshow name Hijacked']) {
    expect(() => prepareProduction(cad, new Map(), style)).toThrow();
    expect(cad).toEqual(before);
  }
});

it('accepts only a single valid score command from the model', () => {
  for (const reply of [
    null, {}, 'rescore prism', { commands: [] }, { commands: [123] },
    { commands: ['rescore constructor'] }, { commands: ['show name Hijacked'] },
    { commands: ['rescore prism'], equipment: ['rivale-42'] },
    { commands: ['rescore prism', 'rescore velvet'] },
    { commands: ['rescore prism\nshow name Hijacked'] },
  ]) expect(() => readScoreStyle(reply)).toThrow();
});
