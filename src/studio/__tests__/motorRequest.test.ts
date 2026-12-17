import { it, expect } from 'vitest';
import { motorRequest } from '../motorRequest';
const parse = (text: string) => motorRequest(text, 8, 2, () => [0, 2, 5, 7]);
it('keeps selection scope for offline and connected rehearsal requests', () => {
  expect(parse('Please check motor timing.')).toEqual({ fit: false, indices: [2, 5, 7] });
  expect(parse('Rehearse moving heads on the selected cues')?.indices).toEqual([2, 5, 7]);
  expect(parse('Fit motors across the whole show')).toEqual({ fit: true, indices: [1, 2, 3, 4, 5, 6, 7] });
  expect(parse('Fix late movers in cues 3–5')).toEqual({ fit: true, indices: [2, 3, 4] });
  expect(parse('Correct motor travel for this cue')).toEqual({ fit: true, indices: [2] });
});
it('routes lens simulation requests without swallowing creative zoom direction', () => {
  expect(parse('Fit zoom timing for cues 2 through 4')).toEqual({ fit: true, indices: [1, 2, 3], axis: 'zoom' });
  expect(parse('Check lens arrivals across the entire show')?.indices).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(parse('Rehearse zoom on this cue')).toEqual({ fit: false, indices: [2], axis: 'zoom' });
  expect(parse('Open zoom to 40 degrees on the drop')).toBeUndefined();
  expect(() => parse('check zoom in cue 1')).toThrow(/opener/);
});
it('keeps timing design on its own planner and rejects invalid motor scopes', () => {
  expect(parse('Move first, then bring up intensity over two seconds.')).toBeUndefined();
  expect(parse('Fix motors and add two beats')).toBeUndefined();
  for (const range of ['cue 1', 'cues 6 to 5', 'cue 9', 'fixtures 1 to 20', 'cues 1-999999999999']) {
    expect(() => parse('fit motors in ' + range)).toThrow();
  }
});
