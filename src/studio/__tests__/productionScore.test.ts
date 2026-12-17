import { describe, expect, it } from 'vitest';
import { neutralArc, type ArcLook } from '../arcLook';
import type { ArcEvidence } from '../arcMusic';
import {
  equipment,
  equipmentBrief,
  fitGenerated,
  gaps,
  inventory,
  layerUnits,
  matchedPose,
} from '../equipment';
import { makeFx } from '../fx';
import type { Aim } from '../heads';
import { validateShow, type Fixture, type Show } from '../model';
import { autoPatch } from '../patch';
import { applyPersonality, type Personality } from '../personalities';
import { pixelDefaults, pixelOn, setPixelTrack } from '../pixelLook';
import { createShow, fixture } from '../presets';
import {
  availableSurfaces,
  compatibleArc,
  compileProduction,
  directProduction,
  productionReview,
  virtualKit,
  type Policies,
  type Sim,
} from '../productionScore';
import { proposeProjection } from '../projection';
import { touringModes } from '../touring';
import { editTracking } from '../tracking';

function unit(catalog: string, group: Fixture['group'] = 'truss', enabled = true) {
  const p = touringModes().find((p) => p.catalog === catalog)!;
  return applyPersonality(fixture('spot', group), p, enabled);
}
function mixed() {
  return [
    unit('rogue-r2x-wash-15'),
    unit('rivale-42'),
    unit('x4-bar-20-89', 'rim'),
    unit('strike-array-4-4', 'floor'),
    fixture('matrix', 'center'),
    unit('lucius-68', 'wings', false),
  ];
}
function rehearsal(fixtures = mixed()) {
  const s = createShow('four');
  s.bpm = 120;
  s.fixtures = autoPatch(fixtures);
  return validateShow(s);
}
function song(s: Show): ArcEvidence[] {
  return s.cues.map((c, i) => ({
    energy: 50,
    bass: 32,
    air: 32,
    attacks: 42,
    tone: 54,
    rise: 0,
    peak: c.time + 0.5,
    reason: 'Phrase ' + i,
  }));
}
const proposal: ArcLook = { level: 86, width: 48, motion: 82, palette: 'glacier', shape: 'steady' };
function score(s: Show): Show {
  return { ...s, cues: s.cues.map((c) => ({ ...c, arc: { ...proposal } })) };
}
const policies: Policies = {
  lighting: true,
  pixels: true,
  replacePixels: false,
  effects: true,
  projection: true,
  match: true,
};
const kit: Sim[] = ['fog', 'laser', 'confetti'];

describe('Capability matching for an actual patch', () => {
  it('counts enabled receiving units and distinguishes variable channels from a mode name', () => {
    const all = mixed(),
      rig = inventory(all);
    expect(rig.enabled).toHaveLength(5);
    expect(rig.counts).toMatchObject({ color: 4, pan: 2, tilt: 3, zoom: 3, focus: 1, pixels: 3 });
    expect(rig.byGroup.find((row) => row.role === 'truss')).toMatchObject({ units: 2, pan: 2, focus: 1 });
    expect(rig.byGroup.some((row) => row.role === 'wings')).toBe(false);
    expect(equipmentBrief(rig, all[5])).toContain('muted');
    expect(equipmentBrief(rig, all[0])).toContain('RGBW');
    expect(equipmentBrief(rig)).not.toContain('wings');
    expect(equipment(all[1])).toMatchObject({ color: 'CMY', controls: { iris: true, frost: true } });
    expect(equipment(all[2])).toMatchObject({
      cells: 20,
      color: 'RGBW',
      controls: { pan: false, tilt: true, pixels: true },
    });
    expect(equipment(all[3])).toMatchObject({ cells: 4, controls: { color: false, pixels: true } });
  });
  it('handles all touring modes, including the muted default when newly assigned', () => {
    for (const p of touringModes()) {
      const f = applyPersonality(fixture('spot', 'truss'), p);
      expect(inventory([f]).enabled).toHaveLength(0);
      const match = equipment(f);
      expect(match.cells).toBe(p.cells);
      if (match.controls.pan) expect(p.channels.some((ch) => ch.role === 'pan')).toBe(true);
      if (match.controls.tilt) expect(p.channels.some((ch) => ch.role === 'tilt')).toBe(true);
      if (match.controls.zoom) {
        expect(match.range![1]).toBeGreaterThan(match.range![0]);
        expect(p.channels.some((ch) => ch.role === 'zoom')).toBe(true);
      }
    }
  });
  it('requires mapped color and motion channels even if reserved slots use convincing labels', () => {
    const mode: Personality = {
      name: 'RGB zoom',
      mode: 'five',
      manufacturer: 'Rehearsal',
      cells: 1,
      panRange: 540,
      tiltRange: 180,
      channels: [
        { name: 'Red', role: 'red' },
        { name: 'Blue', role: 'blue' },
        { name: 'Green', role: 'off' },
        { name: 'Zoom', role: 'off' },
        { name: 'Pan', role: 'off' },
      ],
    };
    const f = applyPersonality(fixture('spot', 'floor'), mode, true);
    expect(equipment(f)).toMatchObject({
      color: 'Partial',
      controls: { color: false, pan: false, tilt: false, zoom: false },
    });
    expect(compatibleArc(proposal, inventory([f]))).toEqual({
      ...proposal,
      palette: 'source',
      motion: 0,
      width: 100,
    });
  });
  it('never assembles full color from unrelated cells or incomplete subtractive channels', () => {
    const base: Personality = {
      name: 'Custom',
      mode: 'Individual emitters',
      manufacturer: 'Rehearsal',
      panRange: 1,
      tiltRange: 1,
      cells: 3,
      channels: [
        { name: 'R1', role: 'red', cell: 1 },
        { name: 'G2', role: 'green', cell: 2 },
        { name: 'B3', role: 'blue', cell: 3 },
      ],
    };
    const spread = applyPersonality(fixture('strip', 'center'), base, true);
    expect(equipment(spread)).toMatchObject({ color: 'Partial', controls: { pixels: true, color: false } });
    const partial = applyPersonality(
      fixture('spot', 'center'),
      {
        ...base,
        cells: 1,
        channels: [
          { name: 'Intensity', role: 'dimmer' },
          { name: 'C', role: 'cyan' },
          { name: 'Y', role: 'yellow' },
        ],
      },
      true,
    );
    expect(equipment(partial)).toMatchObject({ color: 'Partial', controls: { color: false } });
    expect(inventory([spread, partial]).counts.color).toBe(0);
  });
  it('honors fixture masks, suppresses empty targets and removes unsupported keyed moves on generated layers', () => {
    const s = rehearsal(),
      rig = inventory(s.fixtures),
      [wash, , , blinder, , muted] = s.fixtures;
    const next = structuredClone(s.cues),
      l = next[0].layers[0],
      empty = next[1].layers[0];
    l.mask = [blinder.id, muted.id];
    empty.mask = [muted.id];
    l.movement = 'circle';
    l.travel = 0.9;
    l.iris = 0.2;
    l.zoom = 45;
    l.gobo = 'prism';
    l.point = { x: 0.1, y: 0.2, depth: 0.5 };
    l.colors = ['#800010', '#557700', '#000011'];
    l.choreography = {
      beats: 4,
      loop: true,
      keys: [
        { at: 0, ease: 'linear', zoom: 45, frost: 0.7, hue: 45, travel: 0.6 },
        { at: 4, ease: 'smooth', level: 0.42 },
      ],
    };
    expect(layerUnits(rig, l).map((u) => u.f.id)).toEqual([blinder.id]);
    expect(gaps(rig, empty)).toEqual(['No enabled fixture in target']);
    expect(gaps(rig, l)).toEqual(
      expect.arrayContaining([
        'Fixed position · 1/1',
        'Zoom unavailable · 1/1',
        'Full color unavailable · 1/1',
      ]),
    );
    const before = structuredClone(s);
    fitGenerated(next, rig);
    expect(empty.enabled).toBe(false);
    expect(l.movement).toBe('hold');
    for (const k of ['travel', 'point', 'gobo', 'iris', 'zoom']) expect(l).not.toHaveProperty(k);
    expect(l.choreography.keys).toEqual([
      { at: 0, ease: 'linear' },
      { at: 4, ease: 'smooth', level: 0.42 },
    ]);
    expect(l.colors).toEqual(['#808080', '#777777', '#111111']);
    expect(gaps(rig, l)).toEqual([]);
    expect(gaps(rig, { ...l, mask: [blinder.id, wash.id], zoom: 57 })).toEqual(
      expect.arrayContaining(['Zoom unavailable · 1/2', 'Zoom beyond model range · 1/2']),
    );
    expect(s).toEqual(before);
    expect(() => validateShow({ ...s, cues: next })).not.toThrow();
  });
  it('intersects optical travel across mixed heads for static and keyed zoom values', () => {
    const wash = unit('rogue-r2x-wash-15'),
      profile = unit('lucius-43');
    const s = rehearsal([wash, profile]),
      l = s.cues[0].layers[0];
    l.target = 'all';
    l.zoom = 52;
    l.choreography = {
      beats: 4,
      loop: true,
      keys: [
        { at: 0, ease: 'linear', zoom: 3 },
        { at: 4, ease: 'smooth', zoom: 18 },
      ],
    };
    fitGenerated(s.cues, inventory(s.fixtures));
    expect(l.zoom).toBeCloseTo(35.2);
    expect(l.choreography.keys.map((k) => k.zoom)).toEqual([7.3, 18]);
  });
  it('constrains rehearsal poses without changing the output aim or static focus', () => {
    const wash = unit('rogue-r2x-wash-15'),
      profile = unit('rivale-42');
    const parked = { ...unit('strike-array-4-1'), pan: 13, tilt: 24, zoom: 16 };
    const aim: Aim = {
      pan: 450,
      tilt: -200,
      zoom: 55,
      focusDistance: 0.8,
      iris: 0.7,
      frost: 0.3,
      gobo: 'prism',
    };
    const original = structuredClone(aim);
    expect(matchedPose(wash, aim, equipment(wash))).toEqual({ pan: 270, tilt: -115, zoom: 35.2 });
    expect(matchedPose(profile, aim, equipment(profile))).toMatchObject({
      pan: 270,
      tilt: -135,
      focusDistance: 0.8,
      iris: 0.7,
      frost: 0.3,
    });
    expect(matchedPose(parked, aim, equipment(parked))).toEqual({ pan: 13, tilt: 24, zoom: 16 });
    expect(aim).toEqual(original);
  });
});

describe('Equipment-aware production proposals', () => {
  it('does not add programming or enable a muted rig when offered a complete score', () => {
    const s = rehearsal(mixed().map((f) => ({ ...f, enabled: false })));
    const original = structuredClone(s);
    const p = directProduction(s, song(s), score(s));
    expect(p.every((d) => d.light.motion === 0 && d.light.palette === 'source')).toBe(true);
    const result = compileProduction(s, p, policies);
    expect(result.decisions.every((d) => !d.light && !d.pixels && !d.effect)).toBe(true);
    expect(result.show.fixtures).toEqual(original.fixtures);
    expect(result.show.cues).toEqual(original.cues);
  });
  it('follows routed pixel feeds and refuses an unavailable or disabled surface', () => {
    const strip = fixture('strip', 'rim'),
      wall = fixture('matrix', 'center');
    expect(availableSurfaces(inventory([strip, wall]))).toEqual(['matrix', 'strip']);
    wall.enabled = false;
    strip.pixelFeed = 'matrix-center';
    expect(availableSurfaces(inventory([strip, wall]))).toEqual(['matrix']);
    strip.pixelFeed = 'layers';
    expect(availableSurfaces(inventory([strip, wall]))).toEqual([]);
    const s = rehearsal([strip, wall]);
    expect(() => directProduction(s, song(s), score(s), 'matrix')).toThrow(/enabled pixel surface/);
    const p = directProduction(s, song(s), score(s));
    p[0].surface = 'strip';
    p[0].pattern = 'orbit';
    expect(compileProduction(s, p, policies).decisions[0]).toMatchObject({
      pixels: false,
      note: 'No surface',
    });
  });
  it('keeps quiet moments, entrances, repeated hits and simulated accents on the same measured timeline', () => {
    const s = rehearsal(),
      m = song(s);
    m[0].energy = 22;
    m[1].bass = 86;
    m[3].repeat = 0;
    m[3].peak = s.cues[3].time + 1.27;
    m[4].peak = s.cues[5].time;
    const p = directProduction(s, m, score(s), 'matrix', kit);
    expect(p.map((d) => d.pattern)).toEqual([
      'silk',
      'ripple',
      'chevrons',
      'facets',
      'silk',
      'chevrons',
      'blades',
    ]);
    expect(p[2].motif).toBe('diamond');
    expect(p[3]).toMatchObject({
      effect: 'laser',
      peak: m[3].peak,
      motif: 'star',
      formation: 'line',
      reason: 'Phrase 3',
    });
    expect(p[4]).toMatchObject({ effect: 'fog', peak: s.cues[4].time });
    expect(p[6].effect).toBe('confetti');
    const result = compileProduction(s, p, policies, kit);
    expect(result.show.effects?.map((fx) => [fx.kind, fx.start])).toEqual([
      ['laser', m[3].peak],
      ['fog', s.cues[4].time],
      ['confetti', m[6].peak],
    ]);
    expect(result.show.projection?.clipIds).toEqual([result.show.effects![0].id]);
    expect(result.show.equipmentPreview).toBe(true);
    expect(pixelOn(result.show.cues[3], 'matrix')).toMatchObject({
      palette: 'glacier',
      pattern: 'facets',
      level: 86,
    });
  });

  it('rechecks locked and skipped cues at commit and preserves the operator’s instructions in the same cue', () => {
    const s = rehearsal(),
      m = song(s);
    s.cues[3].arc = { ...neutralArc(), palette: 'rose', locked: true };
    s.cues = editTracking(s.cues, {
      index: 1,
      id: s.fixtures[1].id,
      owner: 'operator',
      operation: 'only',
      attr: 'level',
      value: 0.42,
    });
    s.cues[1].layers[0].keepColor = true;
    s.cues[1].notes = 'Operator cue';
    const original = structuredClone(s);
    const p = directProduction(s, m, score(s), 'matrix', kit);
    expect(p[3]).toMatchObject({ use: false, effect: undefined });
    p[3].use = true;
    p[3].effect = 'laser';
    p[4].use = false;
    const result = compileProduction(s, p, policies, kit);
    expect(result.decisions[3]).toEqual({ light: false, pixels: false, note: 'Locked' });
    expect(result.decisions[4]).toEqual({ light: false, pixels: false, note: 'Skipped' });
    expect(result.show.effects?.map((f) => f.kind)).toEqual(['confetti']);
    expect(result.show.projection).toBeUndefined();
    expect(result.show.cues[3]).toEqual(original.cues[3]);
    expect(result.show.cues[4]).toEqual(original.cues[4]);
    expect(result.show.cues[1]).not.toBe(s.cues[1]);
    expect(result.show.cues[1].notes).toBe('Operator cue');
    expect(result.show.cues[1].layers).toEqual(original.cues[1].layers);
    expect(result.show.cues.map((c) => c.tracking)).toEqual(original.cues.map((c) => c.tracking));
    expect(s).toEqual(original);
    expect(() => compileProduction(s, p.slice(1), policies, kit)).toThrow(/current cue list/);
  });
  it('applies an explicit replacement only to the selected surface and leaves rehearsal fixtures untouched', () => {
    const s = rehearsal(),
      c = s.cues[0];
    const wall = { ...pixelDefaults, target: 'matrix-center' as const, level: 44 };
    const strip = { ...pixelDefaults, target: 'strip-rim' as const, level: 32 };
    setPixelTrack(c, wall.target, wall);
    setPixelTrack(c, strip.target, strip);
    const p = directProduction(s, song(s), score(s), 'matrix');
    const original = structuredClone(s);
    const review = compileProduction(s, p, policies);
    expect(review.decisions[0]).toMatchObject({ pixels: false, note: 'Kept pixels' });
    expect(pixelOn(review.show.cues[0], wall.target)).toEqual(wall);
    const edited = compileProduction(s, p, {
      ...policies,
      replacePixels: true,
      lighting: false,
      match: false,
    });
    expect(edited.show.cues[0].arc).toBeUndefined();
    expect(edited.show.equipmentPreview).toBeUndefined();
    expect(pixelOn(edited.show.cues[0], wall.target)).toBeUndefined();
    expect(pixelOn(edited.show.cues[0], strip.target)).toEqual(strip);
    expect(pixelOn(edited.show.cues[0], 'matrix')?.level).toBe(86);
    expect(edited.show.fixtures).toEqual(original.fixtures);

    p[0].origin = 'Learned';
    const learned = compileProduction(s, p, { ...policies, replacePixels: true });
    expect(pixelOn(learned.show.cues[0], wall.target)).toEqual(wall);
    expect(pixelOn(learned.show.cues[0], strip.target)).toEqual(strip);
    expect(pixelOn(learned.show.cues[0], 'matrix')?.level).toBe(86);
    expect(s).toEqual(original);
  });
  it('keeps every disabled content policy independent and protects an operator projection and existing clip', () => {
    const s = rehearsal();
    s.effects = [makeFx('laser', 43, 50, s.bpm, 4), { ...makeFx('fog', 9, 14, s.bpm), enabled: false }];
    s.projection = proposeProjection(s, 'arc', 'wave', 2);
    s.projection.projectors[0].name = 'Original projector';
    expect(virtualKit(s)).toEqual(['laser']);
    const original = structuredClone(s);
    const p = directProduction(s, song(s), score(s), 'matrix');
    expect(p[3].effect).toBeUndefined();
    expect(p[4].effect).toBeUndefined();
    expect(p[6].effect).toBe('laser');
    p[3].effect = 'laser';
    const disabled = compileProduction(s, p, {
      ...policies,
      lighting: false,
      pixels: false,
      effects: false,
      match: false,
    });
    expect(disabled.show).toEqual(original);
    const edited = compileProduction(s, p, policies);
    expect(edited.decisions[3].note).toMatch(/Existing FX/);
    expect(edited.show.effects).toHaveLength(3);
    expect(edited.show.effects).toEqual(expect.arrayContaining(original.effects!));
    expect(edited.show.projection).toEqual(original.projection);
    expect(s).toEqual(original);
  });
  it('never assumes a simulated kit and requires an explicit opt-in before adding effects', () => {
    const s = rehearsal(),
      m = song(s);
    expect(virtualKit(s)).toEqual([]);
    expect(directProduction(s, m, score(s)).every((p) => !p.effect)).toBe(true);
    const p = directProduction(s, m, score(s), undefined, kit);
    expect(() => compileProduction(s, p, policies)).toThrow(/simulated effect/);
    const result = compileProduction(s, p, { ...policies, projection: false }, kit);
    expect(result.show.projection).toBeUndefined();
    expect(virtualKit(result.show)).toEqual(['laser', 'fog', 'confetti']);
    expect(s.effects).toBeUndefined();
  });
  it('does not schedule successive accents within eight beats and does not aim the projection at unrelated clips', () => {
    const s = rehearsal(),
      m = song(s);
    m[2].energy = 92;
    m[2].rise = 42;
    m[2].peak = 44.5;
    s.effects = [makeFx('laser', 1, 3, s.bpm, 1)];
    const p = directProduction(s, m, score(s), undefined, kit);
    expect(p[2].effect).toBe('laser');
    expect(p[3].effect).toBeUndefined();
    const result = compileProduction(s, p, policies, kit);
    expect(result.show.effects?.find((e) => e.start === 44.5)?.duration).toBeCloseTo(0.5);
    expect(result.show.projection?.clipIds).not.toContain(s.effects[0].id);
  });
  it('exports a specialist handoff grounded in the patch, decisions, timing and design review', () => {
    const s = rehearsal(),
      m = song(s);
    s.cues[0].layers[0].target = 'floor';
    s.cues[0].layers[0].movement = 'circle';
    const p = directProduction(s, m, score(s), 'strip', kit);
    const result = compileProduction(s, p, policies, kit);
    const handoff = productionReview(result, m, 'Measured audio');
    expect(handoff.purpose).toContain('specialist review');
    expect(handoff.patch.valid).toBe(true);
    expect(handoff.source).toBe('Measured audio');
    expect(handoff.fixtures[1].mode).toEqual(['Ayrton', 'Rivale Profile', s.fixtures[1].personality!.mode]);
    expect(handoff.fixtures[5].enabled).toBe(false);
    expect(handoff.cues[0].gaps.join(' ')).toContain('Fixed position');
    expect(handoff.cues[3]).toMatchObject({
      number: 4,
      time: 45,
      reading: m[3],
      decision: result.decisions[3],
    });
    expect(handoff.virtualEffects?.map((x) => x.kind)).toEqual(['laser', 'fog', 'confetti']);
    expect(handoff.projection?.missingAreas).toEqual([]);
    expect(handoff.projection?.missing).toEqual([]);
    expect(handoff.projection?.clips.map((c) => c.id)).toEqual(result.show.projection?.clipIds);
    expect(JSON.parse(JSON.stringify(handoff)).project).toBe(s.name);
  });
});
