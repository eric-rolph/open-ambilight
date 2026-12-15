import { expect, it, vi } from 'vitest';
import { productionNightfall } from '../nightfallRig';
import { callFor, deckContext, planningDeck, withCalls } from '../resolume';
import { scoreVideo, videoDirections, draftVideo } from '../videoDraft';
import { localRequest } from '../directorRequest';
vi.mock('../directorRequest', () => ({ localRequest: vi.fn() }));

const show = productionNightfall(false, 'redrocks');
const file = planningDeck(show);
const deck = file.decks[0];
const palette = deck.columns;
const labels = new Map<string, string>();
const indices = show.cues.map((_, i) => i).slice(1);
const calls = show.cues.map((_, i) => (i === 0 ? callFor(file, deck, palette[1], labels) : undefined));
const plan = { show, file, deck, palette, labels, calls, indices };
const context = deckContext(show, file, deck, palette, labels, calls, indices);
const brief = 'Keep it cool. Use column 6 on all drops. Column 8 for the outro.';
const columns = indices.map(() => 6);

it('protects a manual opening, holds through the tail and marks Nightfall drops despite a repetitive model', async () => {
  vi.mocked(localRequest).mockResolvedValueOnce({ columns });
  const r = await draftVideo(plan, 'phrase', brief);
  expect(r.out[0]).toEqual(calls[0]);
  expect(r.model).toEqual(columns);
  for (const cue of [7, 12, 23]) expect(r.out[cue - 1]?.column).toBe(6);
  expect(r.out.slice(-3).map((v) => v?.column)).toEqual([8, undefined, undefined]);
  expect(new Set(r.numbers).size).toBeGreaterThan(4);
  expect(calls.filter(Boolean)).toHaveLength(1);
  expect(show.cues.some((c) => c.videoCall)).toBe(false);
});
it('retains intentional raw retriggers and leaves the original show unmodified', async () => {
  vi.mocked(localRequest).mockResolvedValueOnce({ columns });
  const result = await draftVideo(plan, 'exact', brief);
  expect(result.numbers).toEqual(columns);
  expect(result.forced.size).toBe(0);
  expect(result.out[0]?.column).toBe(2);
});
it('does not force exclusions or ordinal qualifiers or guess conflicting or unavailable columns', () => {
  for (const term of ["Don't", 'Avoid', 'No', 'Never', 'Skip', 'Do not use', 'Except', 'Ignore'])
    expect(videoDirections(term + ' column 6 on drops.', context).size).toBe(0);
  expect(videoDirections('Column 6 on first drop.', context).size).toBe(0);
  expect(() => videoDirections('Column 6 on drops. Cue 7 use column 2.', context)).toThrow(/one column/);
  expect(() => videoDirections('Column 40 on drops.', context)).toThrow(/outside/);
  expect([...videoDirections('Cue 1 use column 1. Cue 2 use column 7.', context)]).toEqual([[0, 7]]);
});
it('handles disconnected ranges and only selects populated columns by default', () => {
  const ctx =
    'Video deck v1\n' +
    JSON.stringify({
      cues: [
        [1, 'drop', 1, 10, 5, 0],
        [2, 'drop', 1, 10, 5, 0],
        [5, 'drop', 1, 10, 5, 0],
      ],
      columns: [
        [3, 1, []],
        [6, 0, ['drop']],
      ],
      bpm: 125,
    });
  expect(scoreVideo(ctx, 'sparse', [6, 6, 6])).toEqual([3, 0, 3]);
  expect(scoreVideo(ctx, 'sparse', [6, 6, 6], videoDirections('Column 6 for drops', ctx))).toEqual([6, 0, 6]);
});
it('restores operator labels in the Studio planner and refuses to fabricate a composition', () => {
  const edited = calls.slice();
  edited[0] = { ...edited[0]!, label: 'Galaxies' };
  const restored = planningDeck(withCalls(show, edited));
  expect(restored.decks[0].columns[1].name).toBe('Galaxies');
  expect(() => restored.save(new Map())).toThrow(/source AVC/);
});
