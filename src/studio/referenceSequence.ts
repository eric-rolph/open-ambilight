import { transitionGap, type Gap, type Visual } from './referenceMetrics';
import type { StudyFrame } from './referenceScore';

export type FitOption = { frame: StudyFrame; visual: Visual; gap: Gap };

/** A row begins with its unchanged draft. Each other candidate has already
 * improved the measured frame. Select a path through each continuous shot
 * that cannot worsen any adjacent endpoint score relative to that draft. */
export function fitContinuousShots(rows: FitOption[][]) {
  const selected: FitOption[] = [];
  const edge = (a: FitOption, b: FitOption) =>
    transitionGap(a.frame.visual, b.frame.visual, a.visual, b.visual).loss;
  for (let start = 0; start < rows.length; ) {
    let end = start + 1;
    while (end < rows.length && !rows[end][0].frame.cut) end++;
    let costs = rows[start].map(o => o.gap.loss);
    const links: number[][] = [];
    for (let j = start + 1; j < end; j++) {
      const prior = rows[j - 1], limit = edge(prior[0], rows[j][0]);
      links[j] = [];
      costs = rows[j].map((option, k) => {
        let best = Infinity;
        for (const [i, from] of prior.entries()) {
          if (!Number.isFinite(costs[i])) continue;
          const transition = edge(from, option);
          if (transition > limit) continue;
          const cost = costs[i] + option.gap.loss + transition;
          if (cost < best) {
            links[j][k] = i;
            best = cost;
          }
        }
        return best;
      });
    }
    // The unchanged path always survives, including runs of locked looks.
    let k = costs.indexOf(Math.min(...costs));
    for (let j = end - 1; j >= start; j--) {
      selected[j] = rows[j][k];
      if (j > start) k = links[j][k];
    }
    start = end;
  }
  return selected;
}
