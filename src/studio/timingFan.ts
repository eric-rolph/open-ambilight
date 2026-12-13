import type { Show } from './model';
import { waveRank, type Wave, type Window } from './transition';

/** Normalize within the selected bank so a center-out fan need not include
 * a lamp precisely on the venue center line, or two opposite edge lamps. */
export function fanRanks(s: Pick<Show, 'fixtures'>, selection: number[], order: Wave) {
  const rank = new Map<number, number>();
  let lo = Infinity,
    hi = -Infinity;
  for (let j = 0; j < selection.length; j++) {
    const i = selection[j];
    const v = waveRank(order, s.fixtures[i].x, j / Math.max(1, selection.length - 1));
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
    rank.set(i, v);
  }
  for (const [k, v] of rank) rank.set(k, hi - lo < 1e-7 ? 0 : (v - lo) / (hi - lo));
  return rank;
}

/** Share the exact same rank, rounding and easing behavior between commands and the desk. */
export function timingFan(
  s: Pick<Show, 'fixtures'>,
  selection: number[],
  order: Wave,
  offset: number,
  curve?: Window['ease'],
) {
  if (!Number.isFinite(offset) || offset < 0 || offset > 1) throw Error('Use 0 to 100% for the spread.');
  const ranks = fanRanks(s, selection, order);
  if (offset > 0 && ![...ranks.values()].some((v) => v > 0))
    throw Error('Select two or more different positions or choose Fixture order.');
  const round = (n: number) => Math.round(n * 1e6) / 1e6;
  return (ordinal: number, ease: Window['ease']): Window => {
    const start = round(ranks.get(ordinal)! * offset);
    return { start, end: Math.min(1, round(start + 1 - offset)), ease: curve ?? ease };
  };
}
