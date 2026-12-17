import { expect, it } from 'vitest';
import { neutralArc } from '../arcLook';
import { activeFixtureIds, chooseProductionCues, prepareProduction } from '../cadProduction';
import { leadOf } from '../figures';
import { serializeNative } from '../fixtureStorage';
import { type Cue, validateShow } from '../model';
import { recordingHash, recordingMap } from '../nightfallRecording';
import { bankFixtures, banks } from '../nightfallRig';
import { nightfallShowcase } from '../nightfallShowcase';
import { createShow } from '../presets';
import { fieldKept, fieldSource, recordEdits, setKept } from '../programFields';
import {
  alignedMusic,
  expandSections,
  groupSections,
  parseSections,
  readSectionStyles,
  sectionCommand,
  sectionContext,
  sectionData,
  sectionMusic,
  suggestedStyle,
  type Passage,
} from '../sectionScore';
import { buildPlan, needsConfirmation } from '../showPlan';
import type { SongMap } from '../songScan';

const pos = { cue: 0, layer: 0, fixture: -1 };
const command = 'rescore sections 2 velvet 5 keep 8 prism';
const passages: Passage[] = [
  { end: 2, style: 'velvet' },
  { end: 5, style: 'keep' },
  { end: 8, style: 'prism' },
];
const timing = ({ id, time, fade, transition, trigger, callNumber }: Cue) => ({
  id,
  time,
  fade,
  transition,
  trigger,
  callNumber,
});
const lead = (cue: Cue) => cue.layers[leadOf(cue)];

it.each([
  ['strip120', 1],
  ['theatre', 36],
] as const)(
  'replays the same section edit on the %s cue list using positions even with decimal call numbers',
  (template, units) => {
    const source = createShow(template);
    expect(source.fixtures).toHaveLength(units);
    if (template === 'strip120') expect(source.fixtures[0].ledCount).toBe(120);
    source.cues.push({ ...createShow(template).cues[0], name: 'Encore', time: 116 });
    source.cues.forEach((c, i) => {
      c.callNumber = (i + 1) * 10 + 0.5;
    });
    const before = structuredClone(source);
    expect(parseSections(command, 8)).toEqual(passages);
    expect(sectionCommand(passages, 8)).toBe(command);
    expect(expandSections(passages, 8)).toEqual([
      'velvet',
      'velvet',
      'keep',
      'keep',
      'keep',
      'prism',
      'prism',
      'prism',
    ]);
    const plan = buildPlan(source, pos, command, undefined, 'cad-score-v1');
    expect(needsConfirmation(source, plan)).toBe(true);
    expect(plan.steps[0].detail).toContain('Existing cue structure');
    expect(plan.show.cues.map(timing)).toEqual(before.cues.map(timing));
    expect(plan.show.cues.slice(2, 5)).toEqual(before.cues.slice(2, 5));
    expect(plan.show.fixtures).toEqual(before.fixtures);
    for (const i of [0, 1, 5, 6, 7]) {
      expect(plan.show.cues[i].layers).not.toEqual(before.cues[i].layers);
      expect(fieldSource(plan.show.cues[i], 'layers')).toBe('assistant');
    }
    const revision = prepareProduction(source, new Map(), '', undefined, activeFixtureIds(source), passages);
    expect([...revision.changed]).toEqual([0, 1, 5, 6, 7]);
    expect(revision.show.cues).toEqual(plan.show.cues);
    expect(source).toEqual(before);
  },
);

it('rejects partial, reordered, overlong and malformed section instructions before modifying a cue', () => {
  const source = createShow('strip120');
  const before = structuredClone(source);
  expect(parseSections('rescore velvet', 7)).toBeUndefined();
  for (const invalid of [
    '',
    '2 velvet 5 prism',
    '2 velvet 5 keep 8 prism',
    '0 velvet 7 prism',
    '2 velvet 2 prism 7 keep',
    '3 prism 2 chrome 7 velvet',
    '1.5 prism 7 keep',
    '02 prism 7 chrome',
    '7',
    '7 unknown',
    '7 constructor',
    '7 prism master 100%',
    '7 keep',
  ])
    expect(() => buildPlan(source, pos, 'rescore sections ' + invalid)).toThrow();
  expect(() =>
    prepareProduction(source, new Map(), 'ice', undefined, undefined, [{ end: 7, style: 'velvet' }]),
  ).toThrow(/single style/i);
  const tooMany = Array.from({ length: 17 }, (_, i): Passage => ({ end: i + 1, style: 'prism' }));
  expect(() => sectionCommand(tooMany, 17)).toThrow();
  for (const invalid of [
    [],
    [{ end: 7, style: 'velvet\nmaster 100%' }],
    [{ end: 7, style: 'ice', fixture: 8 }],
    [{ end: NaN, style: 'velvet' }],
    [{ end: '7', style: 'velvet' }],
  ])
    expect(() => sectionCommand(invalid as Passage[], 7)).toThrow();
  expect(source).toEqual(before);
});

it('accepts only a complete ordered style vector, with keep distinct from generated styles', () => {
  const styles = ['velvet', 'keep', 'prism'];
  const reply = readSectionStyles({ styles }, 3);
  styles[0] = 'changed';
  expect(reply).toEqual(['velvet', 'keep', 'prism']);
  for (const invalid of [
    null,
    'prism',
    {},
    { styles: 'ice' },
    { styles: Array(3) },
    { styles: reply.slice(1) },
    { styles: [...reply, 'keep'] },
    { styles: ['ice', 'constructor', 'velvet'] },
    { styles: ['ice', 'prism\nmaster 100%', 'velvet'] },
    { styles: reply, commands: ['master 100%'] },
    { styles: ['ice', null, 'keep'] },
    { styles: ['ice', ['prism'], 'keep'] },
  ])
    expect(() => readSectionStyles(invalid, 3)).toThrow();
  for (const count of [0, 17])
    expect(() => readSectionStyles({ styles: Array(count).fill('keep') }, count)).toThrow();
});

it('fits a 512-cue program into the editable section limit while preserving the drop and finale downbeats', () => {
  const source = createShow('strip120');
  const moments: SongMap['moments'] = Array.from({ length: 512 }, (_, i) => ({
    time: i / 5,
    scene: i === 201 ? 'drop' : i === 499 ? 'finale' : i % 2 ? 'build' : 'groove',
    energy: 0.5,
    brightness: 0.5,
    bass: 0.4,
    confidence: 1,
    motif: i,
    reason: 'Synthetic timing',
  }));
  const parts = groupSections(moments, source.duration);
  expect(parts).toHaveLength(16);
  expect(parts.map((p) => p.end)).toEqual(expect.arrayContaining([201, 499, 512]));
  const scored = parts.map(({ end }): Passage => ({ end, style: 'nocturne' }));
  expect(parseSections(sectionCommand(scored, 512), 512)).toEqual(scored);
  source.cues = moments.map(({ time }, i) => ({ ...source.cues[0], id: 'q' + i, time }));
  const context = sectionContext(source, scored, {
    bpm: source.bpm,
    duration: source.duration,
    offset: 0,
    moments,
  });
  expect(context).toContain('Sections 16\n');
  expect(context.length).toBeLessThanOrEqual(6000);
});

it('explains changes with aligned, anonymized stem and hit evidence across the Nightfall timeline', () => {
  const show = nightfallShowcase();
  const map = recordingMap();
  const parts = groupSections(map.moments, map.duration);
  expect(sectionMusic(show)?.study?.sha256).toBe(recordingHash);
  expect(parts.length).toBeLessThanOrEqual(16);
  expect(expandSections(parts, show.cues.length)).toEqual(Array(32).fill('keep'));
  const rows = sectionData(show, parts, map);
  const drops = rows.filter((r) => r.scenes.includes('drop'));
  expect(drops[0].from).toBeCloseTo(30.205045, 6);
  expect(drops.map((r, i) => suggestedStyle(r, i)).slice(0, 3)).toEqual(['prism', 'chrome', 'inferno']);
  expect(drops[0].stems).toHaveLength(4);
  expect(drops[0].hits).toBeGreaterThan(0);
  expect(rows.reduce((n, r) => n + r.hits!, 0)).toBe(map.hits!.length);
  const context = sectionContext(show, parts, map);
  expect(context.split('\n').slice(0, 2)).toEqual(['Production sections v1', 'Sections ' + rows.length]);
  expect(context.match(/^\d+ \|/gm)).toHaveLength(rows.length);
  expect(context).toContain('stems ' + drops[0].stems!.join(' '));
  expect(context).not.toContain(recordingHash);
  expect(context.length).toBeLessThanOrEqual(6000);
  const secret = 'Private title and filename.wav';
  show.name = show.fixtures[0].name = show.cues[0].name = show.cues[0].notes = secret;
  show.fixtures[0].dmxUniverse = 620;
  map.moments[0].reason = secret;
  expect(sectionContext(show, parts, map)).toBe(context);

  const mismatch = { ...map, study: { ...map.study!, sha256: 'f'.repeat(64) } };
  expect(alignedMusic(show, mismatch)).toBeUndefined();
  expect(sectionContext(show, parts, mismatch)).toContain('No aligned audio');
  expect(sectionData(show, parts, mismatch).every((r) => !r.stems && r.hits === undefined)).toBe(true);
  map.moments[0].time += 0.04;
  expect(sectionMusic(show, map)).toBeUndefined();
});

it('retains a held phrase’s accent and recognizes the next return across a section boundary', () => {
  const source = createShow('arena');
  const ids = [1, 2, 1, 2, 1, 1, 2];
  const map: SongMap = {
    duration: source.duration,
    bpm: source.bpm,
    offset: 0,
    moments: source.cues.map(({ time }, i) => ({
      time,
      scene: 'groove',
      energy: 0.6,
      bass: 0.5,
      brightness: 0.7,
      motif: 2,
      phrase: ids[i],
      confidence: 0.95,
      reason: 'A–B–A',
    })),
  };
  lead(source.cues[0]).colors[1] = '#fea137';
  const result = buildPlan(source, pos, 'rescore sections 1 keep 3 ice 7 inferno', map).show;
  expect(result.cues[0]).toEqual(source.cues[0]);
  const leads = result.cues.map(lead);
  expect(leads[1].colors[1]).not.toBe(leads[0].colors[1]);
  expect(leads[3].colors[1]).toBe(leads[1].colors[1]);
  for (const i of [2, 4, 5]) expect(leads[i].colors[1]).toBe('#fea137');
  const pattern = (i: number) => leads[i].choreography!.keys.map((k) => k.level);
  expect(pattern(2)).toEqual(pattern(4));
  expect(pattern(2)).not.toEqual(pattern(3));
});

it('rejects a stale scan consistently in the Assistant and in CAD even when the demo has cached analysis', () => {
  const show = nightfallShowcase();
  const map = recordingMap();
  map.moments[2].time += 0.08;
  const parts: Passage[] = [
    { end: 3, style: 'nocturne' },
    { end: 32, style: 'keep' },
  ];
  const plan = buildPlan(show, pos, sectionCommand(parts, 32), map, 'cad-score-v1');
  const revision = prepareProduction(show, new Map(), '', map, activeFixtureIds(show), parts);
  expect(plan.steps[0].detail).toContain('Existing cue structure');
  expect(revision.summary).toBe(plan.steps[0].detail);
  expect(revision.show.cues).toEqual(plan.show.cues);
});

it('treats arc locks and protected stacks alike while retaining individual trims and explicit zero levels', () => {
  const source = createShow('theatre');
  source.cues[0].arc = { ...neutralArc(), locked: true };
  setKept(source.cues[1], 'layers', true);
  const trim = source.cues[2].layers[0];
  const before = structuredClone(source);
  trim.level = 0;
  trim.colors = ['#112233', '#112244', '#112255'];
  recordEdits(before, source, 'operator');
  const sections: Passage[] = [
    { end: 2, style: 'prism' },
    { end: 3, style: 'ice' },
    { end: 7, style: 'keep' },
  ];
  const rows = sectionData(source, sections);
  expect(rows[0].locked).toBe(2);
  expect(rows[0].editable).toBeUndefined();
  expect(suggestedStyle(rows[0], 0)).toBe('keep');
  expect(sectionContext(source, sections)).toContain('fully locked');
  const plan = buildPlan(source, pos, sectionCommand(sections, 7));
  expect(plan.steps[0].cueIndex).toBe(2);
  expect(plan.show.cues.slice(0, 2)).toEqual(source.cues.slice(0, 2));
  expect(plan.show.cues.slice(3)).toEqual(source.cues.slice(3));
  const protectedLayer = plan.show.cues[2].layers.find((l) => l.id === trim.id)!;
  expect(protectedLayer).toMatchObject({ target: trim.target, colors: trim.colors, level: 0 });
  expect(fieldSource(protectedLayer, 'level')).toBe('operator');
  expect(fieldKept(protectedLayer, 'colors')).toBe(true);
  expect(() => buildPlan(source, pos, 'rescore sections 2 prism 7 keep')).toThrow(/unlocked/i);
});

it('prepares a 400-fixture mode change with a pickup into a kept drop and allows rejection of one generated cue', () => {
  const show = nightfallShowcase('redrocks');
  const map = recordingMap();
  const head = bankFixtures(show, banks[0])[0];
  const active = activeFixtureIds(show);
  head.enabled = false; // Simulate a CAD correction that muted the mount before the score was requested.
  head.x = 0.36;
  const before = serializeNative(show);
  const parts: Passage[] = [
    { end: 2, style: 'velvet' },
    { end: 6, style: 'nocturne' },
    { end: 7, style: 'keep' },
    { end: 32, style: 'prism' },
  ];
  const choices = new Map([[head.id, 'rivale-42']]);
  const review = prepareProduction(show, choices, '', map, active, parts);
  expect(review.summary).toContain('Four stems');
  expect(review.show.fixtures).toHaveLength(400);
  expect(review.universes).toBe(101);
  expect(review.auditionIds).toEqual(new Set([head.id]));
  expect(review.show.cues.map(timing)).toEqual(show.cues.map(timing));
  expect(review.show.cues[6]).toEqual(review.equipment.cues[6]);
  expect(review.changed.size).toBe(31);
  expect(review.changed.has(6)).toBe(false);
  const pickups = review.show.cues
    .slice(0, 6)
    .flatMap((c) => c.layers.filter((l) => l.name === 'Pickup · cue 7'));
  expect(pickups.length).toBeGreaterThan(0);
  for (const pickup of pickups) expect(pickup.colors[0]).toBe(lead(show.cues[6]).colors[1]);
  expect(() => chooseProductionCues(review, new Set([6]))).toThrow(/cue/i);
  const approved = chooseProductionCues(review, new Set([0]));
  expect(approved.fixtures.find((f) => f.id === head.id)).toMatchObject({
    x: 0.36,
    enabled: false,
    personality: { catalog: 'rivale-42' },
  });
  expect(approved.cues[0]).toEqual(review.equipment.cues[0]);
  expect(approved.cues[0].tracking?.[head.id]?.fixedGobo?.value).toBe('rivale-42:2');
  expect(approved.cues.slice(1)).toEqual(review.show.cues.slice(1));
  expect(approved.effects).toEqual(show.effects);
  expect(serializeNative(validateShow(JSON.parse(serializeNative(approved))))).toBe(
    serializeNative(approved),
  );
  expect(serializeNative(show)).toBe(before);
});
