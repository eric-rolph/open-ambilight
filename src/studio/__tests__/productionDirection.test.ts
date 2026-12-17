import { describe, expect, it } from 'vitest';
import { artistReason, neutralArc } from '../arcLook';
import { applyArtist, captureArtist } from '../artistMatch';
import { arcFallback, type ArcEvidence } from '../arcMusic';
import { makeFx } from '../fx';
import { validateShow } from '../model';
import { recordingMap } from '../nightfallRecording';
import { productionNightfall } from '../nightfallRig';
import { autoPatch } from '../patch';
import { applyPersonality } from '../personalities';
import { pixelLooks } from '../pixelLook';
import { createShow, fixture } from '../presets';
import { directStory, draftTargets, exportDirection, importDirection } from '../productionDirection';
import { opticalInventory } from '../productionOptics';
import { compileProduction, productionReview, virtualKit, type Policies, type Sim } from '../productionScore';
import { productionNotes, refineDirection } from '../productionNotes';
import { productionWords } from '../productionWords';
import { learnDirection } from '../productionTaste';
import { productionStory } from '../productionStory';
import { touringModes } from '../touring';
import { trackingAt } from '../tracking';

const policy: Policies = {
  lighting: true,
  optics: true,
  pixels: true,
  replacePixels: true,
  effects: true,
  projection: true,
  match: true,
};
const kit: Sim[] = ['laser', 'fog'];

function club(enabled = true) {
  const s = createShow('blank');
  const mode = touringModes().find((m) => m.catalog === 'rivale-42')!;
  s.fixtures = autoPatch([
    fixture('strip', 'floor'),
    applyPersonality(fixture('moving_head', 'truss'), mode, enabled),
  ]);
  s.bpm = 120;
  s.duration = 48;
  s.cues = ['Opening', 'Build', 'Drop', 'Break', 'Build', 'Drop', 'Outro', 'Outro'].map((name, i) => ({
    ...s.cues[0],
    id: 'cue' + i,
    name,
    time: i * 6,
    notes: '',
  }));
  const meters: ArcEvidence[] = [26, 53, 91, 24, 47, 90, 31, 9].map((energy, i) => ({
    energy,
    bass: energy,
    air: energy,
    attacks: energy,
    tone: 56,
    rise: 0,
    peak: s.cues[i].time + 0.25,
    reason: 'analysis',
    repeat: i === 5 ? 2 : undefined,
  }));
  const story = productionStory(s, meters);
  const ids = draftTargets(s, story, new Set(), undefined, 'song', 0);
  const plan = directStory(
    validateShow(s),
    meters,
    story,
    ids,
    'festival',
    'build',
    'strip',
    kit,
    opticalInventory(s),
  );
  return { s, meters, story, ids, plan };
}

describe('Production direction from musical evidence to review', () => {
  it('edits exactly the named musical moments and preserves the authored screen through translation', () => {
    const { s, story, plan, ids } = club();
    const before = structuredClone(plan);
    const result = productionWords(
      s,
      plan,
      story,
      ids,
      'Impacts glacier strike. Impacts wall facets ember 45%. Cue 3 optical halo.',
      policy,
    );
    expect(result.changed).toBe(2);
    expect(plan).toEqual(before);
    expect(result.rows[2].optic).toBe('halo');
    const next = importDirection(JSON.stringify(exportDirection(s, result.rows)), s, plan, ids, 'strip', kit);
    const show = compileProduction(s, next, policy, kit).show;
    for (const i of [2, 5]) {
      expect(show.cues[i].arc?.palette).toBe('glacier');
      expect(pixelLooks(show.cues[i])[0]).toMatchObject({ pattern: 'facets', palette: 'ember', level: 45 });
    }
    expect(result.rows[3]).toBe(plan[3]);
  });
  it('rejects impossible commands atomically, honors pins and rejects unsafe pixel payloads', () => {
    const { s, story, plan, ids } = club(false);
    const before = structuredClone(plan);
    for (const brief of [
      'Impacts blue. Impacts optical halo.',
      'Cue 4 wall 101%.',
      'Cue 3 motion 80.',
      'Current gold.',
      'All wall constructor.',
      'Cue 2 level 12.5.',
    ]) {
      expect(() => productionWords(s, plan, story, ids, brief, policy)).toThrow();
    }
    expect(() => productionWords(s, plan, story, [5], 'Cue 3 wall ripple.', policy)).toThrow();
    expect(() =>
      productionWords(s, plan, story, ids, 'Impacts blue.', { ...policy, lighting: false }),
    ).toThrow();
    expect(plan).toEqual(before);
    for (const bad of [{ backing: 'constructor' }, { pixelLevel: 100.4 }, { pixelLevel: '123' }]) {
      const data = exportDirection(s, plan);
      Object.assign(data.cues[4], bad);
      expect(() => importDirection(JSON.stringify(data), s, plan, ids, 'strip', kit)).toThrow();
    }
  });
  it('learns screen palette and intensity independently of light changes', () => {
    const { s, story, meters, plan } = club();
    const edit = { ...plan[2], backing: 'moon' as const, pixelLevel: plan[2].pixelLevel! + 8 };
    const learned = learnDirection(
      new Map([[2, { before: plan[2], after: edit }]]),
      plan,
      story,
      meters,
      [5],
      s,
    );
    expect(learned.changed).toBe(1);
    expect(learned.rows[5]).toMatchObject({
      backing: 'moon',
      pixelLevel: plan[5].pixelLevel! + 8,
      light: plan[5].light,
    });
  });
  it('audits actual FX and pulled-back levels, only thinning or dimming when editable', () => {
    const { s, plan, story, ids } = club();
    plan[1].light.level = 90;
    plan[2].light.level = 90;
    plan[1].effect = 'fog';
    plan[1].peak = 11;
    const before = structuredClone(plan);
    const compiled = compileProduction(s, plan, policy, kit);
    const held = productionNotes(s, compiled, plan, story, [2], policy);
    expect(held.filter((n) => n.index === 1 && n.fix)).toHaveLength(0);
    const notes = productionNotes(s, compiled, plan, story, ids, policy);
    const next = refineDirection(plan, notes);
    expect(next[1].effect).toBeUndefined();
    expect(next[1].light.level).toBe(70);
    expect(next[2].effect).toBe('laser');
    expect(plan).toEqual(before);
    const result = compileProduction(s, next, policy, kit);
    expect(result.decisions[1].effect).toBeUndefined();
    expect(result.show.effects?.some((c) => c.kind === 'fog' && c.start === 11)).toBe(false);
    // This 96-beat show has room for two new accents, both impacts.
    expect(compiled.decisions[3].effect).toBe('fog');
    expect(result.decisions[3].effect).toBeUndefined();
    expect(result.decisions.flatMap((d, i) => (d.effect ? [i] : []))).toEqual([2, 5]);
    expect(notes.find((n) => n.index === 3)?.reason).toMatch(/48 beats/);
    const scoped = productionNotes(
      s,
      compiled,
      plan,
      story,
      ids.filter((i) => i !== 3),
      policy,
    );
    expect(refineDirection(plan, scoped)[3]).toEqual(before[3]);
    const authored = makeFx('fog', 18.25, 24, s.bpm, 2);
    const original = { ...s, effects: [authored] };
    const draft = compileProduction(original, plan, policy, kit);
    const revised = refineDirection(plan, productionNotes(original, draft, plan, story, ids, policy));
    const final = compileProduction(original, revised, policy, kit).show;
    expect(final.effects?.filter((e) => e.kind === 'fog')).toEqual([authored]);
  });
  it('stages all four Nightfall entrances as a developing theme on the 400-fixture Red Rocks rig', () => {
    const s = productionNightfall(false, 'redrocks');
    const source = JSON.stringify(s);
    const meters = arcFallback(s, recordingMap().moments);
    const story = productionStory(s, meters);
    const ids = draftTargets(s, story, new Set(), undefined, 'song', 0);
    const plan = directStory(
      s,
      meters,
      story,
      ids,
      'festival',
      'build',
      'matrix',
      virtualKit(s),
      opticalInventory(s),
    );
    const compiled = compileProduction(s, plan, policy);
    const review = productionReview(compiled, meters, 'Nightfall');
    expect(review.fixtures).toHaveLength(400);
    expect(review.patch.valid).toBe(true);
    expect(review.cues).toHaveLength(32);
    expect(review.cues[0].decision).toMatchObject({
      origin: 'Score',
      intent: 'texture',
      optics: { applied: 144 },
    });
    const hits = [6, 11, 22, 27].map((i) => review.cues[i]);
    expect(hits.map((x) => x.arc!.width)).toEqual([64, 74, 84, 100]);
    expect(new Set(hits.map((x) => x.arc!.palette)).size).toBe(1);
    expect(hits.map((x) => x.decision.intent)).toEqual(['fan', 'halo', 'fan', 'halo']);
    expect(hits.map((x) => x.decision.optics!.applied)).toEqual([168, 144, 168, 144]);
    expect(new Set(hits.map((x) => x.pixels.find((p) => p.target === 'matrix')!.pattern)).size).toBe(4);
    for (const hit of hits) {
      const lead = review.cues[hit.number - 2];
      expect(hit.arc!.level - lead.arc!.level).toBeGreaterThan(40);
      expect(hit.arc!.shape).toBe('strike');
      expect(lead.arc).toMatchObject({ shape: 'fall', width: 15 });
    }
    expect(review.cues.at(-1)!.arc!.palette).toBe(review.cues[0].arc!.palette);
    expect(JSON.stringify(s)).toBe(source);
  });

  it('toggles optics independently from the pixel feed, measured effect accents and lighting', () => {
    const { s, plan } = club();
    const enabled = compileProduction(s, plan, policy, kit);
    const disabled = compileProduction(s, plan, { ...policy, optics: false }, kit);
    const cues = enabled.show.cues,
      key = s.fixtures[1].id;
    expect(trackingAt(cues, cues[2])?.get(key)?.prism2).toMatch(/^rivale-42:/);
    expect(trackingAt(cues, cues[5])?.get(key)?.prism1).toMatch(/^rivale-42:/);
    expect(trackingAt(cues, cues[3])).toBeUndefined();
    expect(disabled.show.cues.every((c) => !c.tracking)).toBe(true);
    expect(disabled.decisions[2].optics).toBeUndefined();
    for (const { show } of [enabled, disabled]) {
      expect(show.effects?.map((x) => [x.kind, x.start])).toEqual([
        ['laser', 12.25],
        ['fog', 18.25],
        ['laser', 30.25],
      ]);
      expect(show.projection?.clipIds).toHaveLength(2);
      expect(show.cues[2].arc).toEqual(plan[2].light);
      expect(pixelLooks(show.cues[2])[0]).toMatchObject({ target: 'strip', pattern: plan[2].pattern });
    }
    const muted = club(false);
    expect(
      muted.plan.every((x) => x.optic === 'inherit' && x.light.motion === 0 && x.light.width === 100),
    ).toBe(true);
    const repatch = compileProduction(muted.s, plan, policy, kit);
    expect(repatch.decisions[2].optics).toMatchObject({ applied: 0, unavailable: 1 });
    expect(repatch.show.cues.every((c) => !c.tracking)).toBe(true);
  });

  it('constrains a first-pass direction to one cue, including any generated restores', () => {
    const { s, meters, story } = club();
    const ids = draftTargets(s, story, new Set(), undefined, 'cue', 2);
    const plan = directStory(s, meters, story, ids, 'festival', 'rhythm', 'strip', kit, opticalInventory(s));
    expect(plan.flatMap((d, i) => (d.use ? [i] : []))).toEqual([2]);
    expect(plan[2]).toMatchObject({ optic: 'halo', pattern: 'blades' });
    const { show, decisions } = compileProduction(s, plan, policy, kit);
    for (const [i, c] of s.cues.entries()) if (i !== 2) expect(show.cues[i]).toEqual(c);
    expect(decisions[2].optics).toMatchObject({ applied: 0, kept: 1 });
    expect(show.cues[2].arc).toEqual(plan[2].light);
    expect(show.effects?.map((e) => e.start)).toEqual([meters[2].peak]);
  });

  it('redrafts only linked arrivals, retaining pinned human edits, skipped decisions and locked cues', () => {
    const { s, meters, story, plan } = club();
    const pins = new Set([2]);
    plan[2].origin = 'Edited';
    plan[2].light.palette = 'jade';
    plan[4].use = false;
    s.cues[1].arc = { ...neutralArc(), locked: true };
    const targets = draftTargets(s, story, pins, plan, 'family', 5);
    expect(targets).toEqual([5]);
    expect(draftTargets(s, story, pins, plan, 'arrivals', 0)).toEqual([5]);
    expect(draftTargets(s, story, pins, plan, 'cue', 2)).toEqual([]);
    expect(draftTargets(s, story, pins, plan, 'song', 0)).toEqual([0, 3, 5, 6, 7]);
    const before = structuredClone(plan);
    const draft = directStory(
      s,
      meters,
      story,
      targets,
      'noir',
      'space',
      'strip',
      kit,
      opticalInventory(s),
      plan,
    );
    expect(draft[5].light).toMatchObject({ palette: 'jade', shape: 'swell' });
    expect(draft.filter((_, i) => i !== 5)).toEqual(before.filter((_, i) => i !== 5));
    expect(plan).toEqual(before);
    const { show, decisions } = compileProduction(s, draft, policy, kit);
    expect(show.cues[1]).toEqual(s.cues[1]);
    expect(show.cues[4]).toEqual(s.cues[4]);
    expect(decisions[0].optics).toMatchObject({ applied: 0, kept: 1 });
    expect(decisions[2]).toMatchObject({ origin: 'Edited', optics: { applied: 1 } });
    expect(show.cues[2].arc!.palette).toBe('jade');
  });
});

describe('Portable production directions', () => {
  it('restores artist provenance and preserves the original simulated clip independently of the new look', () => {
    const { s, plan, story, meters, ids } = club();
    const i = 2;
    plan[i - 1].light.level = 30;
    plan[i].light = { ...neutralArc(), reason: 'Private notes from rehearsal' };
    s.cues[i].layers.at(-1)!.colors = ['#000000', '#a55aff', '#ffffff'];
    const sample = captureArtist(
      plan[i],
      {
        ...plan[i],
        origin: 'Edited',
        light: { ...plan[i].light, level: 83, palette: 'gold', shape: 'strike' },
      },
      story[i],
      meters[i],
    )!;
    const learned = applyArtist(s, plan, story, meters, [i], [sample], policy).rows;
    const original = compileProduction(s, learned, policy, kit).show;
    const clip = original.effects!.find((c) => c.start === plan[i].peak);
    expect(clip).toMatchObject({ kind: 'laser', color: '#a55aff', intensity: 0.88, phrasing: 'trade' });
    const data = exportDirection(s, learned);
    expect(data.cues[i]).toMatchObject({ personalized: true, effectLight: neutralArc() });
    const text = JSON.stringify(data);
    expect(text).not.toMatch(/Private notes|Artist direction|examples|reason|locked|profile/);
    const rows = importDirection(text, s, plan, ids, 'strip', kit);
    expect(rows[i].light).toMatchObject({
      level: 83,
      palette: 'gold',
      shape: 'strike',
      reason: artistReason,
    });
    expect(exportDirection(s, rows).cues[i]).toEqual(data.cues[i]);
    const compiled = compileProduction(s, rows, policy, kit).show;
    expect(compiled.cues[i].arc?.reason).toBe(artistReason);
    const restored = compiled.effects!.find((c) => c.start === plan[i].peak);
    expect({ ...restored, id: undefined }).toEqual({ ...clip, id: undefined });
    const repeated = applyArtist(s, rows, story, meters, [i], [sample], policy);
    expect(repeated.changes).toEqual([]);
    expect(repeated.rows[i].light.level).toBe(83);
    expect(
      captureArtist(
        rows[i],
        { ...rows[i], origin: 'Edited', light: { ...rows[i].light, level: 70 } },
        story[i],
        meters[i],
      ),
    ).toBeUndefined();
    const noKit = importDirection(text, s, plan, ids, 'strip', []);
    expect(noKit[i].effect).toBeUndefined();
    expect(noKit[i].effectLight).toBeUndefined();
    expect(noKit[i].light.reason).toBe(artistReason);
  });

  it('strictly validates optional effect looks and artist markers even outside the import selection', () => {
    const { s, plan } = club();
    const data = exportDirection(s, plan);
    expect(data.cues[2]).not.toHaveProperty('personalized');
    expect(data.cues[2]).not.toHaveProperty('effectLight');
    const read = (edit: object) => {
      const cues = [...data.cues];
      cues[2] = { ...cues[2], ...edit };
      return importDirection(JSON.stringify({ ...data, cues }), s, plan, [0], 'strip', kit);
    };
    expect(read({ personalized: false, effectLight: neutralArc() })[2]).toBe(plan[2]);
    for (const edit of [
      { personalized: 'true' },
      { personalized: 1 },
      { personalized: null },
      { effectLight: null },
      { effectLight: [] },
      { effectLight: { level: 80 } },
      { effectLight: { ...neutralArc(), level: 101 } },
      { effectLight: { ...neutralArc(), motion: '10' } },
      { effectLight: { ...neutralArc(), shape: 'arbitrary' } },
      { effectLight: { ...neutralArc(), palette: 'constructor' } },
      { effectLight: { ...neutralArc(), reason: artistReason } },
      { effectLight: { ...neutralArc(), locked: true } },
      { effectLight: neutralArc(), effect: undefined },
    ])
      expect(() => read(edit)).toThrow();
  });

  it('round trips only artistic settings, preserving unselected local cues, pins and locks', () => {
    const { s, plan } = club();
    plan[0].use = false;
    plan[2].light.palette = 'jade';
    plan[2].light.reason = 'private request';
    plan[2].reason = 'private request';
    s.cues[3].arc = { ...neutralArc(), locked: true };
    const file = exportDirection(s, plan);
    const text = JSON.stringify(file);
    expect(file.cues[3].use).toBe(false);
    expect(text).not.toContain('private request');
    expect(text).not.toContain(s.fixtures[1].id);
    expect(text).not.toMatch(/tracking|personality|locked|fixture|projection|surface/);
    const dest = club();
    dest.plan[5].use = false;
    dest.s.cues[6].arc = { ...neutralArc(), locked: true };
    const selected = draftTargets(dest.s, dest.story, new Set([4]), dest.plan, 'song', 0);
    const before = structuredClone(dest.plan);
    const rows = importDirection(text, dest.s, dest.plan, selected, 'strip', kit);
    expect(rows.flatMap((p, i) => (p.origin === 'Imported' ? [i] : []))).toEqual([1, 2, 7]);
    for (const i of [0, 3, 4, 5, 6]) expect(rows[i]).toEqual(before[i]);
    expect(rows[2]).toMatchObject({
      origin: 'Imported',
      optic: 'fan',
      effect: 'laser',
      light: { palette: 'jade' },
    });
    expect(exportDirection(dest.s, rows).cues[2]).toEqual(file.cues[2]);
    expect(dest.plan).toEqual(before);
    expect(() => importDirection(text, dest.s, dest.plan, [0, 3, 5, 6], 'strip', kit)).toThrow(
      /No included cues/,
    );
  });

  it('translates missing wheels into strip patterns without replacing explicit art or adding absent effects', () => {
    const { s, plan } = club();
    for (const i of [0, 2, 5]) delete plan[i].pattern;
    const small = club(false);
    const text = JSON.stringify(exportDirection(s, plan));
    const rows = importDirection(text, small.s, small.plan, small.ids, 'strip', []);
    expect([0, 2, 5].map((i) => rows[i].pattern)).toEqual(['facets', 'chevrons', 'orbit']);
    expect(rows.every((p) => p.optic === 'inherit' && !p.effect)).toBe(true);
    expect(rows[2].light).toMatchObject({ motion: 0, width: 100 });
    expect(rows[2].adaptation).toMatch(/motion.*width.*translated.*laser/);
    const { show } = compileProduction(small.s, rows, policy, []);
    expect(pixelLooks(show.cues[5])[0].pattern).toBe('orbit');
    expect(show.cues.every((c) => !c.tracking)).toBe(true);
    expect(show.effects?.length ?? 0).toBe(0);
    expect(show.projection).toBeUndefined();
    plan[2].pattern = 'ripple';
    const authored = JSON.stringify(exportDirection(s, plan));
    expect(importDirection(authored, small.s, rows, [2], 'strip', [])[2].pattern).toBe('ripple');
    const noFeed = importDirection(authored, small.s, rows, [2], undefined, [])[2];
    expect(noFeed.pattern).toBeUndefined();
    expect(noFeed.adaptation).toContain('No pixel feed');
    expect(() => importDirection(text, small.s, rows, [2], 'matrix', [])).toThrow(/surface/);
  });

  it('rejects wrong timelines and peaks outside their own interval, including in unselected rows', () => {
    const { s, plan } = club();
    const data = exportDirection(s, plan);
    const read = (x: unknown) => importDirection(JSON.stringify(x), s, plan, [0], 'strip', kit);
    expect(() => read({ ...data, duration: s.duration + 0.1 })).toThrow(/duration/);
    expect(() => read({ ...data, cues: data.cues.slice(1) })).toThrow(/duration|cue/);
    const cue = data.cues[5];
    for (const edit of [{ time: cue.time + 0.01 }, { peak: cue.time - 0.001 }, { peak: data.cues[6].time }]) {
      const cues = [...data.cues];
      cues[5] = { ...cue, ...edit };
      expect(() => read({ ...data, cues })).toThrow(/timing/);
    }
    data.cues.at(-1)!.peak = s.duration;
    expect(() => read(data)).toThrow(/timing/);
  });

  it('rejects foreign fields, forged protection, unsupported equipment choices and oversized input atomically', () => {
    const { s, plan, ids } = club();
    const snapshot = structuredClone({ s, plan });
    const data = exportDirection(s, plan);
    const read = (text: string) => importDirection(text, s, plan, ids, 'strip', kit);
    const cue = data.cues.at(-1)!;
    const bad = [
      { tracking: {} },
      { effect: 'pyro' },
      { optic: 'macro' },
      { pattern: 'constructor' },
      { use: 1 },
      { formation: 'arbitrary' },
      { light: { ...cue.light, locked: true } },
      { light: { ...cue.light, level: 101 } },
      { light: { ...cue.light, palette: '__proto__' } },
    ];
    for (const edit of bad) {
      const cues = [...data.cues.slice(0, -1), { ...cue, ...edit }];
      expect(() => read(JSON.stringify({ ...data, cues }))).toThrow();
    }
    expect(() => read(JSON.stringify({ ...data, fixtures: [] }))).toThrow();
    expect(() => read(JSON.stringify({ ...data, format: 'unrelated' }))).toThrow();
    expect(() => read(' '.repeat(2_000_001) + JSON.stringify(data))).toThrow(/2 MB/);
    expect(() => read(JSON.stringify({ ...data, notes: '灯'.repeat(670_000) }))).toThrow(/2 MB/);
    expect({ s, plan }).toEqual(snapshot);
  });
});
