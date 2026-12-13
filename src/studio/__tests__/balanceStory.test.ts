import { describe, it, expect, vi } from 'vitest';
import { arcLine, readArc, requestStory } from '../balanceStory';
import { anchors, arcContext } from '../balanceArc';
import { createStackDemo } from '../stackRecipes';
import { balancePlan } from '../balancePlan';
import { rotateZone } from '../balanceTools';
import { localRequest } from '../director';

vi.mock('../director', () => ({ localRequest: vi.fn() }));
const request = vi.mocked(localRequest);
const signal = new AbortController().signal;
describe('Story editing', () => {
  it('round trips all chapter colors and rejects truncated, out of range and multiline drafts', () => {
    for (const p of Object.values(anchors)) expect(readArc(arcLine(p))).toEqual(p);
    for (const value of [
      'arc 12 22',
      'arc 0 1 2 3 4 5 6 360',
      'arc 0 1 2 3 4 5 6 -2',
      'arc 0 1 2 3 4 5 6 7\n',
      'arc 0 1 2 3 4 5 6 7\nmaster 90%',
    ])
      expect(() => readArc(value)).toThrow();
  });
  it('accepts one bounded proposal from the local service and rejects unrelated edits', async () => {
    const context = arcContext(createStackDemo(), { cue: 0 }, 'heads', 0, 19);
    const brief = 'Amber build into a violet drop';
    request.mockResolvedValueOnce({ commands: [arcLine(anchors.orchid)] });
    expect(await requestStory(brief, context, signal)).toEqual(anchors.orchid);
    expect(request).toHaveBeenCalledWith('direct', { task: 'plan', brief, context }, signal);
    for (const commands of [['master 90%'], [arcLine(anchors.ember), 'cue 1 remove'], [], [1]]) {
      request.mockResolvedValueOnce({ commands });
      await expect(requestStory(brief, context, signal)).rejects.toThrow();
    }
  });
  it('rotates each cue by the same amount without flattening a prior arc', () => {
    const show = balancePlan(
      createStackDemo(),
      ['balance cue 1 heads hue 160 gain 70', 'balance cue 2 heads hue -145'],
      0,
    );
    const rotated = rotateZone(show, { cue: 0 }, 'heads', 0, 1, 30);
    expect(rotated.cues[0].balance?.heads).toEqual({ hue: -170, gain: 0.7, saturation: 1 });
    expect(rotated.cues[1].balance?.heads?.hue).toBe(-115);
    expect(rotated.cues[2].balance).toBeUndefined();
    expect(show.cues[0].balance?.heads?.hue).toBe(160);
  });
});
