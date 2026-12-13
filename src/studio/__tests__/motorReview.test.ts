import { describe, expect, it } from 'vitest';
import type { Landing, TravelCheck } from '../referenceTravel';
import { reviewMoves } from '../motorReview';

const fixture = (fixture: number, error: number, ed: Partial<TravelCheck> = {}) =>
  ({
    fixture,
    panError: error,
    tiltError: 0,
    lag: error,
    late: 0,
    issue: error > 2,
    targetPan: 1,
    targetTilt: 2,
    clipped: false,
    ...ed,
  }) as TravelCheck;
const arrival = (...checks: TravelCheck[]) => ({ index: 4, go: 2, at: 3, checks }) as Landing;
const earlier = [arrival(fixture(1, 20), fixture(2, 1))];
describe('Motor proposals', () => {
  it('follows physical movers as rows change order', () => {
    expect(reviewMoves(earlier, [arrival(fixture(2, 1), fixture(1, 2))])).toEqual({
      improved: [4],
      conflicts: [],
    });
  });
  it.each([
    { panError: 1.1 },
    { tiltError: 0.1 },
    { late: 0.02 },
    { clipped: true },
    { targetTilt: 3 },
    { targetPan: 0 },
    { issue: true },
  ])('rejects a better headline at the expense of a second fixture %o', (change) => {
    const next = [arrival(fixture(1, 0), fixture(2, 1, change))];
    expect(reviewMoves(earlier, next)).toEqual({ improved: [], conflicts: [4] });
  });
  it('requires meaningful gains on a flagged mover', () => {
    expect(reviewMoves(earlier, [arrival(fixture(1, 19.99), fixture(2, 0))]).improved).toEqual([]);
  });
  it('rejects stale measurements and changes in coverage', () => {
    expect(() => reviewMoves(earlier, [])).toThrow(/Cue coverage/);
    expect(() => reviewMoves(earlier, [{ ...earlier[0], at: 4 }])).toThrow(/Arrival coverage/);
    expect(() => reviewMoves(earlier, [arrival(fixture(1, 1), fixture(3, 1))])).toThrow(/Motor coverage/);
  });
});
