import { expect, it } from 'vitest';
import { createShow, fixture, makeLayer } from '../presets';
import { editTrackingBatch } from '../tracking';
import { attributeSource } from '../attributeSource';
import { neutralArc } from '../arcLook';
import { pixelDefaults, setPixelTrack } from '../pixelLook';
import { linkLayer, makeEntry } from '../library';
import { applyPersonality } from '../personalities';
import { goboSlots } from '../goboSlots';
import { touringModes } from '../touring';

it('traces a released emitter to its fixture, then stops at the first change of either lane', () => {
  const show = createShow();
  const strip = fixture('strip', 'rim', 0.5, 0.5, 0.5, { id: 'rim', ledCount: 4 });
  show.fixtures = [strip];
  const edit = { id: strip.id, owner: 'operator' as const };
  show.cues = editTrackingBatch(show.cues, [
    { ...edit, index: 0, attr: 'level', operation: 'track', value: 0.65 },
    { ...edit, index: 0, attr: 'cell:3:level', operation: 'track', value: 0.23 },
    { ...edit, index: 1, attr: 'cell:3:level', operation: 'release', protect: false },
    { ...edit, index: 4, attr: 'level', operation: 'track', value: 0.1, protect: false },
    { ...edit, index: 5, attr: 'cell:3:level', operation: 'track', value: 0.98 },
  ]);
  const at = (i: number) => attributeSource(show, i, strip, 'cell:3:level');
  expect(at(2)).toMatchObject({
    source: { index: 1, value: null },
    parent: { index: 0, value: 0.65 },
    effective: { index: 0, owner: 'operator', value: 0.65 },
    protected: true, start: 1, next: 4, nextLane: 'level',
  });
  expect(at(4)).toMatchObject({ protected: false, start: 4, next: 5, nextLane: 'cell:3:level' });
  expect(at(5)).toMatchObject({ start: 5, effective: { value: 0.98 }, protected: true });
  expect(at(5).next).toBeUndefined();
});

it('separates a tracked playback release from a main cue inheriting the stage mix', () => {
  const show = createShow();
  const head = fixture('moving_head', 'floor', 0.4, 0.5, 0.5, { id: 'test' });
  show.cues[1].tracking = { test: { zoom: { kind: 'move', owner: 'assistant', value: null } } };
  show.cues[2].tracking = { test: { zoom: { kind: 'move', owner: 'operator', value: 28 } } };
  show.cues[1].layers = [makeLayer({ name: 'From layers', zoom: 17 })];
  const playback = attributeSource(show, 1, head, 'zoom', true);
  expect(playback).toMatchObject({ title: 'Unclaimed', start: 1, next: 2, contributions: [] });
  expect(attributeSource(show, 2, head, 'zoom', true)).toMatchObject({ title: 'Playback target' });
  expect(attributeSource(show, 1, head, 'zoom').contributions.join(' ')).toContain('From layers');
});

it('distinguishes mixed layers, linked palettes, arc recoloring and pixel feed priority', () => {
  const show = createShow();
  const strip = fixture('strip', 'rim', 0.4, 0.5, 0.5, { id: 'test', ledCount: 4 });
  const q = show.cues[0];
  const linked = makeLayer({ mask: ['test'], name: 'Linked', keepColor: true });
  const entry = makeEntry(show, 'color', 'Warm copper', linked);
  linkLayer(linked, entry);
  show.library = [entry];
  q.arc = { ...neutralArc(), palette: 'glacier' };
  q.layers = [
    makeLayer({ name: 'Live pick', target: 'rim', liveOverlay: true }),
    linked,
    makeLayer({ name: 'Excluded', mask: ['other'] }),
    makeLayer({ name: 'Moody bed', target: 'rim' }),
    makeLayer({ name: 'Disabled', enabled: false }),
  ];
  const trace = () => attributeSource(show, 0, strip, 'cell:2:color');
  const labels = () => trace().contributions.join(' / ');
  expect(labels()).toMatch(/Linked.*Mask.*Warm copper.*Moody bed.*Glacier/);
  expect(labels()).not.toMatch(/Excluded|Disabled/);
  setPixelTrack(q, 'strip', { ...pixelDefaults, target: 'strip', level: 80 });
  setPixelTrack(q, 'strip-rim', { ...pixelDefaults, target: 'strip-rim', level: 53 });
  expect(trace().title).toBe('Pixel feed');
  expect(labels()).toContain('Live pick');
  expect(labels()).toContain('53%');
  expect(labels()).not.toMatch(/Moody bed|Warm copper|80%/);
  strip.pixelFeed = 'layers';
  expect(labels()).toContain('Moody bed');
  delete linked.keepColor;
  expect(labels()).toContain('Replaces Warm copper');
  expect(labels()).not.toContain('Linked to Warm copper');
});

it('resolves a patched wheel detent on release and handles unrecognized settings', () => {
  const show = createShow();
  const profile = touringModes().find(p => p.catalog === 'rivale-42')!;
  const f = applyPersonality(fixture('moving_head', 'truss', 0.4, 0.4, 0.4, { id: 'test' }), profile, true);
  const channel = f.personality!.channels.find(c => c.name === 'Fixed gobo')!;
  const slot = goboSlots(f, 'fixedGobo')[2];
  channel.value = slot.byte;
  show.cues[0].tracking = { test: { fixedGobo: { owner: 'operator', kind: 'move', value: null } } };
  const labels = () => attributeSource(show, 1, f, 'fixedGobo').contributions.join(' / ');
  expect(labels()).toContain(slot.label);
  channel.value = 215;
  expect(labels()).not.toContain(slot.label);
  expect(labels()).toContain('215');
});

it('separates the authored focus anchor, winning movement and explicit beam layer', () => {
  const show = createShow();
  const head = fixture('moving_head', 'floor', 0.5, 0.5, 0.5, { id: 'test' });
  const q = show.cues[1];
  q.focus[head.id] = { pan: 17, tilt: -3 };
  q.program = { fields: { focus: 'operator' } };
  q.layers = [
    makeLayer({ name: 'Soft cap', zoom: 32, program: { origin: 'director', pinned: ['zoom'] } }),
    makeLayer({ name: 'Circle', movement: 'circle', program: { origin: 'assistant' } }),
    makeLayer({ name: 'Wrong fixture', movement: 'wave', mask: ['other'] }),
  ];
  const pan = attributeSource(show, 1, head, 'pan');
  expect(pan.contributions.join(' / ')).toMatch(/Cue focus.*17°.*Operator · Kept.*Circle.*Assistant/);
  expect(pan.contributions.join(' / ')).not.toMatch(/Soft cap|Wrong fixture/);
  expect(attributeSource(show, 1, head, 'zoom').contributions[0]).toMatch(/Soft cap.*32°.*Director · Kept/);
  q.tracking = { test: { pan: { kind: 'move', value: 45, owner: 'operator', protected: true } } };
  expect(attributeSource(show, 1, head, 'pan')).toMatchObject({ title: 'Tracked target', contributions: [] });
  expect(attributeSource(show, 1, head, 'tilt').contributions[0]).toContain('-3°');
});

it('keeps the original step distinct from a block, stored Assert and unclaimed release', () => {
  const show = createShow();
  const f = show.fixtures[0];
  show.cues[0].tracking = { [f.id]: { level: { owner: 'operator', kind: 'move', value: 0 } } };
  show.cues[1].assert = 'all';
  show.cues[2].tracking = { [f.id]: { level: { owner: 'assistant', kind: 'block', value: 0 } } };
  show.cues[4].tracking = { [f.id]: { level: { owner: 'assistant', kind: 'move', value: null } } };
  show.cues[4].assert = 'all';
  const held = attributeSource(show, 3, f, 'level', true);
  expect(held).toMatchObject({ source: { index: 2, value: 0 }, next: 4, claim: { index: 0, reclaimed: 1 } });
  expect(attributeSource(show, 4, f, 'level', true).claim).toBeUndefined();
});
