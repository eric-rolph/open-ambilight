import { expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { artistReason, neutralArc } from '../arcLook';
import { applyArtistPixels, artistPixelEdits, artistPixelRow, pixelBacking } from '../artistPixels';
import { buildPlan } from '../showPlan';
import { ShowEngine } from '../engine';
import { validateShow, type Show } from '../model';
import { nightfallShowcase } from '../nightfallShowcase';
import { pixelColors, pixelDefaults, pixelOn, setPixelTrack } from '../pixelLook';
import { createShow, fixture } from '../presets';
import type { Proposal } from '../productionScore';

const row: Proposal = {
  use: true,
  light: neutralArc(),
  peak: 1,
  reason: '',
  motif: 'diamond',
  formation: 'line',
  surface: 'matrix',
  pattern: 'blades',
  backing: 'ember',
  pixelLevel: 91,
};
const changes = { pattern: 'orbit', backing: 'jade', pixelLevel: 61 } as const;
const strip = () => createShow('strip120');

it('uses the actual cue, not a suggested pattern, for both Nightfall drops', () => {
  const show = nightfallShowcase();
  expect(show.fixtures).toHaveLength(400);
  for (const i of [6, 22]) {
    const cue = show.cues[i];
    const snapshot = structuredClone(cue);
    expect(artistPixelRow(show, i, row, 'matrix', false)).toEqual({
      ...row,
      pattern: 'silk',
      backing: 'follow',
      pixelLevel: 75,
    });
    const next = applyArtistPixels(show, i, 'matrix', changes, false);
    validateShow(next);
    expect(artistPixelEdits(show, next, i, 'matrix')).toEqual({ ...changes, pixelLevel: -14 });
    expect(pixelOn(next.cues[i], 'matrix')).toEqual({
      ...pixelDefaults,
      pattern: 'orbit',
      palette: 'jade',
      level: 61,
    });
    expect(pixelOn(next.cues[i], 'strip-ambient')).toEqual(pixelOn(cue, 'strip-ambient'));
    expect(artistPixelRow(next, i, row, 'matrix', true)).toEqual({ ...row, ...changes });
    expect(artistPixelRow(next, i, row, 'matrix', false)).not.toHaveProperty('pattern');
    expect(() => applyArtistPixels(next, i, 'matrix', changes, false)).toThrow(/replacement/);
    expect(next.cues[i].layers).toBe(cue.layers);
    expect(next.cues[i].arc).toBe(cue.arc);
    expect(next.cues[i].program).toBe(cue.program);
    expect(next.cues[0]).toBe(show.cues[0]);
    expect(cue).toEqual(snapshot);
  }
});

it('applies absolute levels while retaining strip detail, speed, response and dynamic color links', () => {
  const show = strip();
  const cue = show.cues[0];
  cue.arc = { ...neutralArc(), palette: 'ember' };
  const src = {
    ...pixelDefaults,
    target: 'strip',
    level: 11,
    speed: -127,
    response: 0,
    detail: 8,
    palette: 'jade',
  } as const;
  setPixelTrack(cue, 'strip', src);
  expect(artistPixelRow(show, 0, row, 'strip', true)).toEqual({
    ...row,
    surface: 'strip',
    pattern: 'silk',
    backing: 'jade',
    pixelLevel: 11,
  });
  const next = applyArtistPixels(show, 0, 'strip', { backing: 'follow', pixelLevel: 99 }, true);
  const look = pixelOn(next.cues[0], 'strip')!;
  expect(look).toEqual({ ...src, palette: 'source', level: 99 });
  const original = pixelColors(next.cues[0], look);
  next.cues[0].arc = { ...cue.arc, palette: 'glacier' };
  expect(pixelColors(next.cues[0], look)).not.toEqual(original);
  expect(artistPixelEdits(show, next, 0, 'strip')).toEqual({ backing: 'follow', pixelLevel: 20 });
  expect(artistPixelEdits(next, show, 0, 'strip')).toEqual({ backing: 'jade', pixelLevel: -20 });
  expect(pixelBacking('contrast', 'ember')).toBe('lagoon');
  expect(pixelBacking('source', 'ember')).toBe('source');
  expect(
    pixelOn(applyArtistPixels(next, 0, 'strip', { backing: 'contrast' }, true).cues[0], 'strip')?.palette,
  ).toBe('gold');
});

it('honors bank overrides in rendered output and uses transferred feeds instead of fixture labels', () => {
  const show = strip();
  const [original] = show.fixtures;
  original.pixelFeed = 'matrix-rim';
  const local = { ...pixelDefaults, target: 'matrix-rim', pattern: 'facets', level: 34 } as const;
  setPixelTrack(show.cues[0], local.target, local);
  expect(artistPixelRow(show, 0, row, 'strip', true).surface).toBeUndefined();
  expect(() => applyArtistPixels(show, 0, 'matrix', changes, true)).toThrow(/bank override/);
  const second = fixture('strip', 'center');
  second.pixelFeed = 'matrix-center';
  show.fixtures.push(second);
  expect(artistPixelRow(show, 0, row, 'matrix', false).surface).toBeUndefined();
  const next = applyArtistPixels(show, 0, 'matrix', changes, true);
  expect(pixelOn(next.cues[0], local.target)).toEqual(local);
  const render = (s: Show) => {
    const e = new ShowEngine();
    e.prepare(s.fixtures);
    return e.render({ show: s, cue: s.cues[0], time: 1.22, audio, mix: 1, blackout: false }).rgb;
  };
  const a = render(show),
    b = render(next);
  expect(b.get(original.id)).toEqual(a.get(original.id));
  expect(b.get(second.id)).not.toEqual(a.get(second.id));
  expect(artistPixelEdits(show, next, 0, 'strip')).toEqual({});
  expect(artistPixelEdits(show, next, 0, 'matrix').pattern).toBe('orbit');
});

it('does not learn settings manufactured by a default, changed arc, bank edit or stale comparison', () => {
  const before = strip();
  const after = structuredClone(before);
  const cue = after.cues[0];
  cue.arc = { ...neutralArc(), palette: 'rose' };
  setPixelTrack(cue, 'strip', { ...pixelDefaults, target: 'strip', detail: 3, speed: 92 });
  expect(artistPixelEdits(before, after, 0, 'strip')).toEqual({});
  setPixelTrack(cue, 'strip-rim', { ...pixelDefaults, target: 'strip-rim', pattern: 'orbit' });
  expect(artistPixelEdits(before, after, 0, 'strip')).toEqual({});
  setPixelTrack(cue, 'strip-rim');
  pixelOn(cue, 'strip')!.pattern = 'facets';
  expect(artistPixelEdits(before, after, 0, 'strip')).toEqual({ pattern: 'facets' });
  expect(artistPixelEdits(after, before, 0, 'strip')).toEqual({});
  cue.id += '-moved';
  expect(artistPixelEdits(before, after, 0, 'strip')).toEqual({});
});

it('drops every stale pixel field for reserved, disabled, unaddressable, layers-only and blacked-out channels', () => {
  const exclusions: ((s: Show) => void)[] = [
    (s) => {
      s.cues[0].program = { pinned: ['pixelTracks'] };
    },
    (s) => {
      s.cues[0].program = { fields: { pixels: 'operator' } };
    },
    (s) => {
      s.cues[0].arc = { ...neutralArc(), level: 0 };
    },
    (s) => {
      s.cues[0].arc = { ...neutralArc(), locked: true };
    },
    (s) => {
      s.cues[0].pixels = { ...pixelDefaults, target: 'strip', level: 0 };
    },
    (s) => {
      s.fixtures[0].enabled = false;
    },
    (s) => {
      s.fixtures[0].ledCount = 1;
    },
    (s) => {
      s.fixtures[0].pixelFeed = 'layers';
    },
    (s) => {
      const l = s.cues[0].layers[0];
      l.target = 'all';
      l.program = { pinned: ['level'] };
    },
  ];
  for (const exclude of exclusions) {
    const show = strip();
    const edited = applyArtistPixels(show, 0, 'strip', changes, false);
    exclude(show);
    const plain = artistPixelRow(show, 0, row, 'strip', true);
    for (const k of ['surface', 'pattern', 'backing', 'pixelLevel']) expect(plain).not.toHaveProperty(k);
    expect(artistPixelEdits(show, edited, 0, 'strip')).toEqual({});
    expect(() => applyArtistPixels(show, 0, 'strip', changes, true)).toThrow();
  }
  const show = strip();
  const edited = applyArtistPixels(show, 0, 'strip', changes, false);
  edited.cues[0].arc = { ...neutralArc(), reason: artistReason };
  expect(artistPixelEdits(show, edited, 0, 'strip')).toEqual({});
  expect(artistPixelRow(edited, 0, row, 'strip', true).surface).toBeUndefined();
  expect(() => applyArtistPixels(show, 0, 'strip', { pixelLevel: 101 }, true)).toThrow(/100/);
  expect(() => applyArtistPixels(show, 0, 'strip', { pixelLevel: 0 }, true)).toThrow(/positive/);
});

it('ignores muted surfaces and resolves inherited dimmer, color and independent cell reservations', () => {
  const show = strip();
  const id = show.fixtures[0].id;
  const first = show.cues[0];
  const candidate = show.cues[1];
  const visible = () => artistPixelRow(show, 1, row, 'strip', false).surface;
  candidate.balance = { pixels: { gain: 0, hue: 0, saturation: 1 } };
  expect(visible()).toBeUndefined();
  delete candidate.balance;
  const level = { value: 0, owner: 'operator', kind: 'move' } as const;
  first.tracking = { [id]: { level } };
  expect(visible()).toBeUndefined();
  candidate.tracking = { [id]: { level: { ...level, value: null } } };
  expect(visible()).toBe('strip');
  candidate.tracking = { [id]: { color: { ...level, value: '#ff3300' } } };
  expect(visible()).toBeUndefined();
  delete first.tracking;
  const cells = Array.from({ length: show.fixtures[0].ledCount }, (_, i) => [
    'cell:' + (i + 1) + ':level',
    level,
  ]);
  candidate.tracking = { [id]: Object.fromEntries(cells) };
  expect(visible()).toBeUndefined();
  candidate.tracking = { [id]: Object.fromEntries(cells.slice(1)) };
  expect(visible()).toBe('strip');
});

it('rejects invalid backing and leaves a matching strip, its overlays and protected neighbors untouched', () => {
  const show = strip();
  const local = show.cues[0].layers[0];
  local.target = 'all';
  local.liveOverlay = true;
  local.program = { pinned: ['colors'] };
  const next = applyArtistPixels(show, 0, 'strip', changes, false);
  expect(next.cues[0].layers[0]).toBe(local);
  expect(applyArtistPixels(next, 0, 'strip', changes, true)).toBe(next);
  expect(() => applyArtistPixels(next, 0, 'strip', { backing: 'unknown' as 'follow' }, true)).toThrow(
    /palette/,
  );
  expect(() => applyArtistPixels(next, 0, 'strip', { backing: undefined }, true)).toThrow(/palette/);
});

it('captures only comparable receivers, independent of patch order and unrelated banks', () => {
  const before = strip();
  before.fixtures.push(fixture('strip', 'rim'), fixture('matrix', 'center'));
  const next = applyArtistPixels(before, 0, 'strip', changes, false);
  const expected = { ...changes, pixelLevel: -14 };
  const after = structuredClone(next);
  after.fixtures.reverse();
  after.fixtures[0].enabled = false;
  expect(artistPixelEdits(before, after, 0, 'strip')).toEqual(expected);
  for (const patch of [
    { id: 'different' },
    { ledCount: 10 },
    { enabled: false },
    { profile: 'rgbw' },
    { pixelFeed: 'strip-ambient' },
  ]) {
    const changed = structuredClone(next);
    Object.assign(changed.fixtures[1], patch);
    expect(artistPixelEdits(before, changed, 0, 'strip')).toEqual({});
  }
  setPixelTrack(after.cues[0], 'strip-rim', { ...pixelDefaults, target: 'strip-rim' });
  expect(artistPixelEdits(before, after, 0, 'strip')).toEqual({});
});

it('respects a dimmer recipe that already controls every emitter on a shared strip', () => {
  const next = buildPlan(
    strip(),
    { cue: 0, layer: 0, fixture: -1 },
    'cue 1 recipe fixtures 1 level 10,90 bpm 120 axis x wings 1 phase 270',
  ).show;
  expect(artistPixelRow(next, 0, row, 'strip', true).surface).toBeUndefined();
  expect(artistPixelRow(next, 1, row, 'strip', true).surface).toBe('strip');
});
