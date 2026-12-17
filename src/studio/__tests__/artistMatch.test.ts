import { describe, expect, it } from 'vitest';
import { artistReason } from '../arcLook';
import { arcFallback, type ArcEvidence } from '../arcMusic';
import { artistFile, readArtist, type ArtistSample } from '../artistBook';
import { applyArtist, captureArtist, filterArtistCapture } from '../artistMatch';
import { makeExecutor } from '../executorDesign';
import { productionNightfall } from '../nightfallRig';
import { recordingMap } from '../nightfallRecording';
import { autoPatch } from '../patch';
import { applyPersonality } from '../personalities';
import { pixelLooks } from '../pixelLook';
import { createShow, fixture } from '../presets';
import { compileProduction, directProduction, type Proposal } from '../productionScore';
import { scoreArc } from '../programFields';
import { productionStory, type StoryBeat } from '../productionStory';
import { touringModes } from '../touring';

const all = {
  lighting: true,
  pixels: true,
  optics: true,
  replacePixels: true,
  effects: false,
  projection: false,
  match: false,
};

function studio(count = 4, mixed = false) {
  const show = createShow('blank');
  const strip = fixture('strip', 'center', 0.5, 0.5, 0.5, { ledCount: 120 });
  show.fixtures = autoPatch(
    mixed
      ? [
          strip,
          applyPersonality(
            fixture('moving_head', 'truss', 0.2, 0.1, 0.5, { id: 'rivale' }),
            touringModes().find((m) => m.catalog === 'rivale-42')!,
            true,
          ),
        ]
      : [strip],
  );
  show.cues = Array.from({ length: count }, (_, i) => ({
    ...structuredClone(show.cues[0]),
    id: 'c' + i,
    time: 2 * i,
  }));
  show.duration = count * 2;
  const meters: ArcEvidence[] = show.cues.map(() => ({
    energy: 61,
    bass: 54,
    attacks: 74,
    tone: 30,
    air: 20,
    rise: 14,
    reason: 'private recording',
    repeat: 7,
    peak: 23.5,
  }));
  const story: StoryBeat[] = show.cues.map(() => ({
    role: 'impact',
    target: 80,
    contrast: 55,
    reason: 'private notes',
    accent: 3,
    anchor: 4,
  }));
  const rows: Proposal[] = directProduction(show, meters, show, 'strip').map((p) => ({
    ...p,
    light: {
      ...p.light,
      level: 70,
      motion: mixed ? 20 : 0,
      width: mixed ? 50 : 100,
      shape: 'steady',
      palette: 'gold',
    },
    optic: 'inherit',
    pattern: 'silk',
    pixelLevel: 60,
  }));
  const example = (edits: ArtistSample['edits']): ArtistSample => ({
    role: 'impact',
    target: 80,
    contrast: 55,
    energy: 61,
    bass: 54,
    attacks: 74,
    tone: 30,
    air: 20,
    rise: 14,
    live: false,
    edits,
    ...(edits.pattern || edits.backing || edits.pixelLevel ? { surface: 'strip' as const } : {}),
  });
  return { show, meters, story, rows, example, targets: rows.map((_, i) => i) };
}

describe('Portable artist preferences', () => {
  it('shares only changed fields and aggregate musical evidence, with bounded relative adjustments', () => {
    const { story, meters, rows, example } = studio(2, true);
    const before = rows[0];
    const after: Proposal = {
      ...before,
      origin: 'Edited',
      light: {
        ...before.light,
        level: 30,
        width: 62,
        motion: 90,
        shape: 'strike',
        palette: 'orchid',
        reason: 'venue',
      },
      optic: 'halo',
      backing: 'contrast',
      pixelLevel: 57,
      pattern: 'facets',
      effect: 'laser',
      peak: 71,
      motif: 'star',
      formation: 'line',
      reason: 'private show title',
    };
    const sample = captureArtist(before, after, story[0], meters[0])!;
    expect(sample).toEqual(
      example({
        level: -20,
        width: 12,
        motion: 20,
        shape: 'strike',
        palette: 'orchid',
        optic: 'halo',
        backing: 'contrast',
        pixelLevel: -3,
        pattern: 'facets',
      }),
    );
    expect(readArtist(JSON.parse(artistFile([sample]))).samples).toEqual([sample]);
    const implicit = { ...before, pixelLevel: undefined };
    expect(
      captureArtist(
        implicit,
        { ...implicit, origin: 'Edited', light: { ...before.light, level: 64 } },
        story[0],
        meters[0],
      ),
    ).toEqual(example({ level: -6 }));
  });

  it('declines generated, unrelated, excluded, locked, blackout or unmeasured examples', () => {
    const { story, meters, rows } = studio();
    const before = rows[0],
      after: Proposal = { ...before, origin: 'Edited', light: { ...before.light, palette: 'jade' } };
    const capture = (a = before, b = after) => captureArtist(a, b, story[0], meters[0]);
    for (const origin of ['AI', 'Score', 'Learned', 'Refined', 'Imported'] as const)
      expect(capture(before, { ...after, origin })).toBeUndefined();
    expect(capture({ ...before, origin: 'Learned' })).toBeUndefined();
    expect(capture({ ...before, light: { ...before.light, reason: artistReason } })).toBeUndefined();
    expect(capture({ ...before, use: false })).toBeUndefined();
    expect(capture(before, { ...after, light: { ...after.light, locked: true } })).toBeUndefined();
    expect(capture(before, { ...after, light: { ...after.light, level: 0 } })).toBeUndefined();
    expect(
      capture(before, {
        ...before,
        origin: 'Edited',
        effect: 'laser',
        peak: 1,
        motif: 'diamond',
        formation: 'arc',
      }),
    ).toBeUndefined();
    expect(
      capture(before, { ...before, origin: 'Edited', surface: 'matrix', pattern: 'ripple' }),
    ).toBeUndefined();
    expect(captureArtist(before, after, story[0], { ...meters[0], energy: 0 })).toBeUndefined();
    expect(captureArtist(before, after, story[0], { ...meters[0], rise: NaN })).toBeUndefined();
  });

  it('recognizes Nightfall entrances in the 400-fixture rig and transfers their color to a separate strip project', () => {
    const show = productionNightfall(false, 'redrocks');
    const meters = arcFallback(show, recordingMap().moments),
      story = productionStory(show, meters);
    const rows = directProduction(show, meters, show);
    const before = rows[6],
      after: Proposal = {
        ...before,
        origin: 'Edited',
        light: { ...before.light, palette: 'jade', level: before.light.level - 9 },
      };
    const sample = captureArtist(before, after, story[6], meters[6])!;
    rows[6] = after;
    const snapshot = structuredClone(rows);
    const targets = rows.map((_, i) => i);
    const next = applyArtist(show, rows, story, meters, targets, [sample]);
    expect(show.fixtures).toHaveLength(400);
    expect(next.changes.filter((c) => c.field === 'palette').map((c) => c.cue)).toEqual([12, 23, 28]);
    expect(next.rows[6]).toBe(after);
    expect(next.rows[22].light.level).toBe(rows[22].light.level - 9);
    for (const c of next.changes) {
      expect(c.examples).toEqual([1]);
      expect(c.strength).toBeGreaterThan(0);
      expect(c.strength).toBeLessThan(100);
      const original = rows[c.cue - 1];
      const learned = next.rows[c.cue - 1];
      expect([learned.effect, learned.peak, learned.motif, learned.formation]).toEqual([
        original.effect,
        original.peak,
        original.motif,
        original.formation,
      ]);
    }
    expect(rows).toEqual(snapshot);
    expect(applyArtist(show, next.rows, story, meters, targets, [sample]).changes).toEqual([]);
    const strip = studio(1);
    const transferred = applyArtist(
      strip.show,
      strip.rows,
      [{ ...story[6], accent: 0, anchor: undefined }],
      [{ ...meters[6], peak: 0, repeat: undefined }],
      [0, 0],
      [sample],
    );
    expect(transferred.changes).toEqual([
      { cue: 1, field: 'level', before: 70, after: 61, examples: [1], strength: 100 },
      { cue: 1, field: 'palette', before: 'gold', after: 'jade', examples: [1], strength: 100 },
    ]);
    const saved = compileProduction(strip.show, transferred.rows, all).show;
    expect(saved.cues[0].arc).toMatchObject({ level: 61, palette: 'jade', reason: artistReason });
    expect(pixelLooks(saved.cues[0])[0].palette).toBe('jade');
    const reloaded = directProduction(saved, strip.meters, saved, 'strip');
    expect(applyArtist(saved, reloaded, [story[6]], [meters[6]], [0], [sample]).changes).toEqual([]);
  });

  it('applies each channel only to enabled equipment and compiles a mixed rig with real wheel controls', () => {
    const { show, meters, rows, story, example } = studio(3, true);
    const sample = example({
      level: 5,
      motion: 14,
      width: -9,
      palette: 'lagoon',
      shape: 'breathe',
      pattern: 'orbit',
      backing: 'ember',
      pixelLevel: 8,
      optic: 'fan',
    });
    const before = structuredClone(show);
    const changed = applyArtist(show, rows, story, meters, [0], [sample], all);
    expect(changed.changes).toHaveLength(9);
    const compiled = compileProduction(show, changed.rows, all);
    expect(compiled.show.cues[0].arc).toMatchObject({
      level: 75,
      motion: 34,
      width: 41,
      palette: 'lagoon',
      shape: 'breathe',
    });
    expect(compiled.show.cues[0].tracking?.rivale?.prism2?.value).toMatch(/^rivale-42:/);
    expect(pixelLooks(compiled.show.cues[0])[0]).toMatchObject({
      target: 'strip',
      pattern: 'orbit',
      palette: 'ember',
      level: 68,
    });
    expect(compiled.show.cues[1].tracking?.rivale?.prism2?.kind).toBe('restore');
    expect(show).toEqual(before);
    show.fixtures[1].enabled = false;
    const strip = applyArtist(show, rows, story, meters, [0], [sample]);
    expect(strip.changes.map((c) => c.field)).toEqual([
      'level',
      'shape',
      'palette',
      'pattern',
      'backing',
      'pixelLevel',
    ]);
    expect(
      applyArtist(show, rows, story, meters, [0], [{ ...sample, surface: 'matrix' }]).changes.map(
        (c) => c.field,
      ),
    ).toEqual(['level', 'shape', 'palette']);
    show.fixtures[0].enabled = false;
    expect(applyArtist(show, rows, story, meters, [0], [sample]).changes).toEqual([]);
  });

  it('leaves a simulated effect on its original intensity, color, position and phrasing', () => {
    const { show, rows, meters, story, example } = studio();
    rows[0].effect = 'laser';
    const policy = { ...all, effects: true };
    const clips = (plan: Proposal[]) =>
      compileProduction(show, plan, policy, ['laser']).show.effects!.map(({ id, ...rest }) => rest);
    const sample = example({ level: -18, palette: 'jade', shape: 'strike' });
    const next = applyArtist(show, rows, story, meters, [0], [sample], policy);
    expect(next.changes).toHaveLength(3);
    expect(clips(rows)).toHaveLength(1);
    expect(clips(next.rows)).toEqual(clips(rows));
  });

  it('keeps operator fields, pins, disabled score channels and existing tracks', () => {
    const { show, meters, rows, story, example } = studio(3, true);
    const sample = example({ palette: 'orchid', shape: 'echo', level: 5, optic: 'fan', pattern: 'chevrons' });
    show.cues[0].arc = { ...rows[0].light, palette: 'jade' };
    show.cues[0].program = { fields: { 'arc.palette': 'operator' }, pinned: ['arc.level', 'pixelTracks'] };
    const partial = applyArtist(show, rows, story, meters, [0], [sample], { ...all, optics: false });
    expect(partial.changes.map((c) => c.field)).toEqual(['shape']);
    expect(partial.rows[0].light).toMatchObject({ palette: 'jade', shape: 'echo', level: 70 });
    const compiled = compileProduction(show, rows, all).show;
    const pixelsOnly = { lighting: false, optics: false, pixels: true };
    expect(applyArtist(compiled, rows, story, meters, [1], [sample], pixelsOnly).changes).toEqual([]);
    expect(
      applyArtist(compiled, rows, story, meters, [1], [sample], {
        ...pixelsOnly,
        replacePixels: true,
      }).changes.map((c) => c.field),
    ).toEqual(['pattern']);
    expect(
      applyArtist(show, rows, story, meters, [1], [sample], { ...pixelsOnly, pixels: false }).changes,
    ).toEqual([]);
  });

  it('keeps the applied marker while restoring an independent manual field', () => {
    const { show, rows } = studio(2, true);
    const cue = show.cues[0];
    cue.arc = { ...rows[0].light, level: 44 };
    cue.program = { pinned: ['arc.level'] };
    const other = { ...rows[0].light, level: 72 };
    expect(scoreArc(cue, { ...other, reason: artistReason })).toMatchObject({ level: 44, reason: artistReason });
    expect(scoreArc(cue, { ...other, reason: 'Old description' }).reason).toBeUndefined();
  });

  it('filters protected, disabled and unavailable fields before they reach the artist library', () => {
    const { show, rows, example } = studio(2, true);
    const original = example({
      motion: 12,
      level: -4,
      palette: 'jade',
      optic: 'fan',
      pattern: 'orbit',
      pixelLevel: 15,
    });
    const snapshot = structuredClone(original);
    expect(filterArtistCapture(show, 0, original, all)).toEqual(original);
    show.cues[0].arc = rows[0].light;
    show.cues[0].program = { fields: { 'arc.palette': 'operator' }, pinned: ['arc.level', 'pixels'] };
    expect(filterArtistCapture(show, 0, original, all)).toEqual(example({ motion: 12, optic: 'fan' }));
    show.cues[1].arc = { ...rows[1].light, locked: true };
    expect(filterArtistCapture(show, 0, original, all)).toEqual(example({ motion: 12 }));
    expect(filterArtistCapture(show, 1, original, all)).toBeUndefined();
    expect(filterArtistCapture(show, 0, original, { lighting: false })).toBeUndefined();
    show.fixtures[1].enabled = false;
    expect(filterArtistCapture(show, 0, original, all)).toBeUndefined();
    expect(filterArtistCapture(show, 0, undefined, all)).toBeUndefined();
    expect(original).toEqual(snapshot);
  });

  it('asks the optical compiler about playback reservations and restore boundaries', () => {
    const { show, meters, rows, story, example } = studio(3, true);
    const sample = example({ optic: 'halo' });
    const bus = makeExecutor(1, show.cues);
    bus.steps[1].tracking = { rivale: { prism2: { kind: 'move', owner: 'operator', value: 'rivale-42:1' } } };
    show.executors = [bus];
    const kept = applyArtist(show, rows, story, meters, [0], [sample]);
    expect(kept.rows[0]).toBe(rows[0]);
    expect(kept.changes).toEqual([]);
    expect(kept.skipped[0].reason).toContain('reserved');
    show.executors = [];
    rows[1].use = false;
    const blocked = applyArtist(show, rows, story, meters, [0], [sample]);
    expect(blocked.changes).toEqual([]);
    expect(blocked.skipped[0].reason).toContain('restore');
    const other = applyArtist(show, rows, story, meters, [0], [example({ optic: 'halo', level: -5 })]);
    expect(other.changes.map((c) => c.field)).toEqual(['level']);
    expect(other.rows[0].optic).toBe('inherit');
  });

  it('keeps excluded, edited, personalized, blacked out and incompatible musical targets intact', () => {
    const { show, meters, rows, story, example, targets } = studio(14);
    const sample = example({ level: 10, palette: 'moon', pixelLevel: 10 });
    rows[0].use = false;
    rows[1].origin = 'Edited';
    rows[2].origin = 'Learned';
    rows[3].light.locked = true;
    rows[4].light.level = 0;
    show.cues[5].arc = { ...rows[5].light, locked: true };
    show.cues[6].arc = { ...rows[6].light, level: 0 };
    rows[7].light.reason = artistReason;
    meters[8].source = 'Live input';
    meters[9].energy = 0;
    meters[10].bass = 2;
    meters[11].attacks = NaN;
    story[12].role = 'return';
    story[13].target = 40;
    const next = applyArtist(show, rows, story, meters, targets, [sample]);
    expect(next.changes).toEqual([]);
    expect(next.skipped.map((k) => k.cue)).toEqual(targets.map((i) => i + 1));
    expect(next.rows.every((r, i) => r === rows[i])).toBe(true);
    expect(applyArtist(show, rows, story, meters.slice(1), targets, [sample]).changes).toEqual([]);
  });

  it('abstains on ties regardless of order, with separate neighbors for each field', () => {
    const { show, meters, rows, story, example } = studio(1);
    const samples = [
      example({ palette: 'jade', level: -4 }),
      example({ palette: 'jade', level: -8 }),
      example({ palette: 'ember', level: 4 }),
      example({ palette: 'ember', level: 8 }),
    ];
    for (const input of [samples, samples.toReversed()]) {
      const result = applyArtist(show, rows, story, meters, [0], input);
      expect(result.rows[0]).toBe(rows[0]);
      expect(result.skipped[0].reason).toContain('disagree');
    }
    const voted = applyArtist(
      show,
      rows,
      story,
      meters,
      [0],
      [...samples.slice(0, 3), example({ shape: 'echo' })],
    );
    expect(voted.changes).toEqual([
      { cue: 1, field: 'level', before: 70, after: 64, examples: [1, 2], strength: 67 },
      { cue: 1, field: 'shape', before: 'steady', after: 'echo', examples: [4], strength: 100 },
      { cue: 1, field: 'palette', before: 'gold', after: 'jade', examples: [1, 2], strength: 67 },
    ]);
  });

  it('preserves impact contrast, clamps relative moves and keeps pixel blackouts', () => {
    const { show, meters, rows, story, example } = studio();
    const hit = example({ level: -20, pixelLevel: -20 }),
      pullback: ArtistSample = { ...example({ level: 20 }), role: 'withhold' };
    story[0].role = 'withhold';
    rows[0].light.level = 44;
    rows[1].pixelLevel = 0;
    rows[2].light.level = 2;
    rows[2].pixelLevel = 3;
    const result = applyArtist(show, rows, story, meters, [2, 1, 0], [hit, pullback]);
    expect(result.rows[1].light.level - result.rows[0].light.level).toBe(20);
    expect(result.rows[1].pixelLevel).toBe(0);
    expect(result.rows[2].light.level).toBe(1);
    expect(result.rows[2].pixelLevel).toBe(1);
    // Deselecting the preference for the pullback cannot erode contrast.
    const both = applyArtist(
      show,
      rows,
      story,
      meters,
      [0, 1],
      [hit, { ...pullback, edits: { level: -15 } }],
    );
    expect(both.rows[1].light.level - rows[0].light.level).toBe(20);
    show.cues[0].arc = { ...rows[0].light, level: 53, locked: true };
    const protectedCue = applyArtist(show, rows, story, meters, [1], [hit]);
    expect(protectedCue.rows[1].light.level).toBe(rows[1].light.level);
  });
});
