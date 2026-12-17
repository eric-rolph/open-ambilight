import { agentCue } from '../agentInspect';
import { expect, it } from 'vitest';
import { activeFixtureIds, chooseProductionCues, prepareProduction } from '../cadProduction';
import { serializeNative } from '../fixtureStorage';
import { validateShow } from '../model';
import { recordingMap } from '../nightfallRecording';
import { nightfallShowcase } from '../nightfallShowcase';
import { pixelLooks } from '../pixelLook';
import { createShow } from '../presets';
import { fieldSource, setKept } from '../programFields';
import { scoreLabel } from '../scoreOrigin';
import {
  assignSuggestions,
  parseSections,
  resumeSections,
  sectionCommand,
  sectionContext,
  type Passage,
} from '../sectionScore';
import { buildPlan, changes } from '../showPlan';

const pos = { cue: 0, layer: 0, fixture: -1 };
const parts: Passage[] = [
  { end: 2, style: 'keep', pinned: true },
  { end: 5, style: 'velvet', pixels: true, pinned: true },
  { end: 7, style: 'chrome', author: 'model' },
];

it('preserves handpicked styles and explicit Keep during local and model redrafts', () => {
  const before = structuredClone(parts);
  for (const source of ['local', 'model'] as const) {
    const result = assignSuggestions(parts, ['prism', 'prism', 'ice'], source);
    expect(result.slice(0, 2)).toEqual(parts.slice(0, 2));
    expect(result[2]).toEqual({ end: 7, style: 'ice', author: source });
    expect(assignSuggestions([{ end: 7, style: 'chrome', pixels: true }], ['keep'], source)).toEqual([
      { end: 7, style: 'keep' },
    ]);
  }
  expect(sectionContext(createShow('strip120'), parts)).toContain('fixed style velvet');
  expect(parts).toEqual(before);
  expect(() => assignSuggestions(parts, ['keep'], 'model')).toThrow();
});

it('transfers a dense 512-cue draft within a single command and rejects ambiguous encodings', () => {
  const dense = Array.from(
    { length: 16 },
    (_, i): Passage => ({ end: 497 + i, style: 'nocturne', pinned: true, author: 'model', pixels: true }),
  );
  for (const [score, count] of [
    [dense, 512],
    [parts, 7],
  ] as const) {
    const command = sectionCommand(score, count);
    expect(command.length).toBeLessThanOrEqual(240);
    expect(parseSections(command, count)).toEqual(score);
  }
  for (const entry of [
    '7 keep @8',
    '7 keep @1',
    '7 prism @01',
    '7 prism @',
    '7 prism @3',
    '7 prism @z',
    '7 prism @f',
    '7 prism @1 master 100%',
  ])
    expect(() => parseSections('rescore sections ' + entry, 7)).toThrow();
  for (const patch of [{ pixels: false }, { pinned: 1 }, { author: 'ghost' }, { pixels: 1 }]) {
    expect(() => sectionCommand([{ end: 7, style: 'ice', ...patch } as Passage], 7)).toThrow();
  }
});

it('restores the section boundaries, pins and LED programming across a native reload', () => {
  const source = createShow('strip120');
  const result = buildPlan(source, pos, sectionCommand(parts, 7)).show;
  const saved = validateShow(JSON.parse(serializeNative(result)));
  expect(saved.cues.slice(0, 2)).toEqual(source.cues.slice(0, 2));
  expect(saved.cues[2].scoreOrigin).toEqual({
    section: source.cues[2].id,
    from: source.cues[2].time,
    to: source.cues[5].time,
    style: 'velvet',
    pinned: true,
    author: 'operator',
    scene: expect.any(String),
    analysis: 'estimated',
  });
  expect(scoreLabel(saved.cues[5].scoreOrigin)).toContain('Chrome · AI suggestion');
  expect(JSON.stringify(changes(source, saved))).toContain('Last section direction');
  expect(saved.cues.map((c) => pixelLooks(c).length)).toEqual([0, 0, 1, 1, 1, 0, 0]);
  expect(fieldSource(saved.cues[2], 'pixels')).toBe('assistant');
  const next = resumeSections(saved, [{ end: 7, style: 'keep' }]);
  expect(next).toEqual([
    { end: 2, style: 'keep' },
    { end: 5, style: 'keep', pinned: true },
    { end: 7, style: 'keep' },
  ]);
  const redo = assignSuggestions(next, ['prism', 'candy', 'velvet'], 'local');
  const second = buildPlan(saved, pos, sectionCommand(redo, 7)).show;
  expect(second.cues.slice(2, 5)).toEqual(saved.cues.slice(2, 5));
  expect(second.cues[5].scoreOrigin?.author).toBe('local');
  const bad = structuredClone(saved);
  Object.assign(bad.cues[2].scoreOrigin!, { pinned: false });
  expect(() => validateShow(bad)).toThrow();
});

it('respects existing pixel looks and uses the same stem-aware score for the Assistant and CAD', () => {
  const source = nightfallShowcase(),
    music = recordingMap();
  const score: Passage[] = [{ end: 32, style: 'prism', author: 'model', pixels: true, pinned: true }];
  const plan = buildPlan(source, pos, sectionCommand(score, 32), music, 'cad-score-v1');
  const review = prepareProduction(source, new Map(), '', music, activeFixtureIds(source), score);
  expect(review.show.cues).toEqual(plan.show.cues);
  expect(plan.steps[0].detail).toContain('LED tracks added 9');
  expect(plan.steps[0].sectionPixelTracks).toBe(9);
  expect(agentCue(plan.show, 1)).toMatchObject({
    lastSectionDirection: { style: 'prism', author: 'model', pinnedForSuggestions: true, analysis: 'stems' },
  });
  expect(plan.steps[0].detail).toContain('Existing pixel tracks × 29');
  expect(plan.show.cues[0].scoreOrigin?.analysis).toBe('stems');
  const fresh: number[] = [];
  source.cues.forEach((cue, i) => {
    const tracks = pixelLooks(cue);
    if (tracks.length) expect(pixelLooks(plan.show.cues[i])).toEqual(tracks);
    else fresh.push(i);
  });
  expect(fresh).toHaveLength(3);
  const accepted = chooseProductionCues(review, new Set([fresh[0]]));
  expect(accepted.cues[fresh[0]]).toEqual(source.cues[fresh[0]]);
  expect(pixelLooks(accepted.cues[fresh[1]]).length).toBe(3);
  const fragmented = structuredClone(plan.show);
  fragmented.cues.forEach((c, i) => {
    c.scoreOrigin!.section = c.id;
    if (i !== 16) delete c.scoreOrigin!.pinned;
  });
  expect(
    resumeSections(fragmented, [
      { end: 16, style: 'keep' },
      { end: 32, style: 'keep' },
    ]),
  ).toEqual([
    { end: 16, style: 'keep' },
    { end: 32, style: 'keep', pinned: true },
  ]);
});

it('leaves protected LED attributes and locked stacks alone', () => {
  const source = createShow('strip120');
  setKept(source.cues[3], 'pixels', true);
  setKept(source.cues[4], 'layers', true);
  const plan = buildPlan(source, pos, sectionCommand(parts, 7));
  expect(plan.show.cues[3].pixels).toBeUndefined();
  expect(plan.steps[0].detail).toContain('Protected pixel settings');
  expect(plan.show.cues[4]).toEqual(source.cues[4]);
});
