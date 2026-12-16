import { expect, it } from 'vitest';
import { taskGuides } from '../taskGuides';
import { guideMatch } from '../guideSearch';
import { createShow } from '../presets';

it('finds task guides by name and by intent without absorbing direct lookups', () => {
  const show = createShow('strip120');
  const guides = taskGuides(show);
  for (const g of guides) expect(guideMatch(guides, g.name)).toBe(g);
  for (const query of ['Cue 1', 'DMX 1.001', 'REAPER', 'round-trip.mvr', 'AI', 'song', 'CAD revision'])
    expect(guideMatch(guides, query)).toBeUndefined();
  expect(guideMatch(guides, 'How can I sync lights to music?')?.id).toBe('song');
  expect(guideMatch(guides, 'Round-trip')?.id).toBe('handoff');
  for (const query of ['How do I compare stages?', 'Compare sightlines', 'Before-and-after', 'Check mount offsets'])
    expect(guideMatch(guides, query)?.id).toBe('return');
  expect(guideMatch(taskGuides({ ...show, fixtures: [] }), 'program cues')).toBeUndefined();
});
