import { expect, it } from 'vitest';
import { nightfallShowcase } from '../nightfallShowcase';
import {
  jointSuggestions,
  parseSections,
  suggestionScope,
  groupSections,
  sectionContext,
  sectionCommand,
  sectionData,
  type Passage,
} from '../sectionScore';
import { recordingMap } from '../nightfallRecording';
import { prepareProduction, chooseProductionCues, productionChanges } from '../cadProduction';
import { buildPlan } from '../showPlan';
import { sectionScreen, wallWindow, wallTokens } from '../sectionWall';
import { wallSource } from '../wallCommands';
import { createShow } from '../presets';
import { sceneAt } from '../../walls/score';

const pos = { cue: 6, layer: 0, fixture: -1 };
const map = recordingMap();
const command = 'rescore sections 6 keep 7 keep/crown 32 keep @040';
function rig() {
  const show = nightfallShowcase();
  const parts = groupSections(map.moments, show.duration);
  return { show, parts, rows: sectionData(show, parts, map) };
}

it('retains all decisions and attributions even at the maximum cue and passage count', () => {
  const parts = Array.from(
    { length: 16 },
    (_, i): Passage => ({
      end: 497 + i,
      style: 'nocturne',
      pinned: true,
      author: 'model',
      wall: wallTokens.at(-1)!,
      wallAuthor: 'local',
    }),
  );
  const dense = sectionCommand(parts, 512);
  expect(dense.length).toBeLessThanOrEqual(240);
  expect(parseSections(dense, 512)).toEqual(parts);
  expect(parseSections(command, 32)?.[1]).toEqual({ end: 7, style: 'keep', wall: 'crown', pinned: true });
  expect(parseSections('rescore sections 7chrome 32keep @d0', 32)?.[0]).toEqual({
    end: 7,
    style: 'chrome',
    pinned: true,
    pixels: true,
    author: 'local',
  });
  for (const invalid of [
    '32 chrome/silk:guest',
    '32 keep/keep',
    '32 keep/crown words',
    '32 chrome/crown @8',
    '32.002 @0',
    '32.0k1 @0',
  ])
    expect(() => parseSections('rescore sections ' + invalid, 32)).toThrow();
});

it('applies a hard selection mask without converting temporary holds to operator pins', () => {
  const { show, parts, rows } = rig();
  parts[2] = { end: 7, style: 'chrome', wall: 'crown', pinned: true };
  const selected = new Set([0, 2, 5]);
  const scope = suggestionScope(parts, selected);
  selected.add(6);
  const prompt = sectionContext(show, scope.request, map, true);
  expect(prompt).toContain('fixed wall crown');
  expect(prompt).toContain('Production sections v2');
  expect(sectionContext(show, scope.request, map)).not.toContain('fixed wall');
  expect(prompt).not.toContain(show.fixtures[0].id);
  const reply = { styles: parts.map(() => 'inferno'), wall: parts.map(() => 'vault') };
  const result = scope.merge(jointSuggestions(show, parts, rows, reply, 'model'));
  expect(result.filter((p) => p.wallAuthor)).toHaveLength(2);
  expect(result[5]).toMatchObject({ style: 'inferno', wall: 'vault', author: 'model', wallAuthor: 'model' });
  for (const [i, p] of parts.entries()) if (i !== 0 && i !== 5) expect(result[i]).toEqual(p);
  expect(() => scope.merge(parts.slice(1))).toThrow(/boundaries/);
  expect(() => suggestionScope(parts, new Set([2]))).toThrow(/unpinned/);
  for (const bad of [
    { ...reply, extra: 1 },
    { ...reply, wall: [] },
    { ...reply, styles: ['keep'] },
    { ...reply, wall: parts.map(() => 'unknown') },
  ]) {
    expect(() => jointSuggestions(show, parts, rows, bad, 'model')).toThrow();
  }
});

it('can change just the picture and return to the old shot at the next cue', () => {
  const { show } = rig();
  const plan = buildPlan(show, pos, command, map, 'cad-score-v1');
  expect(plan.steps[0].sectionWall).toEqual([6]);
  expect(plan.show.cues).toEqual(show.cues);
  expect(plan.show.fixtures).toEqual(show.fixtures);
  const scenes = wallSource(plan.show)!.scenes;
  expect(scenes[sceneAt(scenes, 31)]).toMatchObject({ look: 15, pinned: true });
  expect(scenes[sceneAt(scenes, 42)].look).toBe(13);
  expect(() => buildPlan(plan.show, pos, command.replace('crown', 'silk'), map, 'cad-score-v1')).toThrow(
    /Pinned/,
  );
  expect(show.wallScore).toBeUndefined();
});

it('does not open a dark or matrix-owned section for wall generation during relighting', () => {
  const { show, rows } = rig();
  const cue = show.cues[6];
  cue.layers.forEach((l) => (l.level = 0));
  expect(wallWindow(sectionScreen(show), show, rows[2])).toMatchObject({
    first: undefined,
    reason: 'Dark cue',
  });
  const plan = buildPlan(show, pos, command.replace('keep/crown', 'chrome/crown'), map, 'cad-score-v1');
  expect(plan.show.wallScore).toBeUndefined();
  const other = rig().show;
  other.cues[6].pixels!.target = 'matrix';
  other.cues[7].fade = 1;
  expect(sectionScreen(other).locked.slice(6, 8)).toEqual(['Matrix program', 'Matrix crossfade']);
  other.fixtures.filter((f) => f.kind === 'matrix').forEach((f) => (f.enabled = false));
  expect(sectionScreen(other).reason).toMatch(/No active/);
  const strip = createShow('strip120');
  expect(() =>
    buildPlan(strip, { ...pos, cue: 0 }, 'rescore sections ' + strip.cues.length + ' keep/crown'),
  ).toThrow(/No active/);
});

it('can decline a wall-only CAD change with no residue on the underlying project', () => {
  const { show, parts } = rig();
  parts[2].wall = 'crown';
  const review = prepareProduction(show, new Map(), '', map, undefined, parts);
  expect([...review.changed]).toEqual([6]);
  const restored = chooseProductionCues(review, new Set([6]));
  expect(restored.wallScore).toBeUndefined();
  expect(restored.cues).toEqual(show.cues);
  expect(productionChanges(review, restored)).toEqual([]);
});
