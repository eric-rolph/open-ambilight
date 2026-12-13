import type { Show } from './model';
import { fitMotorTiming } from './motorTiming';
import type { ShowTravelRow } from './showTravel';
import { reviewMoves } from './motorReview';

export type MotorProposal = {
  show: Show;
  rows: ShowTravelRow[];
  changed: number[];
  notes: Map<number, string>;
};

// Always resample the entire audited range. A clean result on the adjusted
// cue alone could conceal overshoot as the following cue takes over.
export async function rehearseFit(
  draft: Show,
  rows: ShowTravelRow[],
  only: number | undefined,
  sample: (show: Show) => Promise<ShowTravelRow[]>,
  signal: AbortSignal,
): Promise<MotorProposal> {
  const notes = new Map<number, string>();
  let targets = rows.filter((r) => r.issues && (only === undefined || r.index === only));
  for (let attempt = 0; attempt < 2 && targets.length; attempt++) {
    signal.throwIfAborted();
    const { show, changed, skipped } = fitMotorTiming(draft, targets);
    for (const x of skipped) notes.set(x.index, x.reason);
    if (!changed.length) break;
    const revised = await sample(show);
    signal.throwIfAborted();
    const { improved, conflicts } = reviewMoves(rows, revised);
    const retry = new Set(changed);
    for (const index of conflicts) {
      // Protect neighbours too. A prior move can change the simulated
      // starting pose even if the following cue itself was left alone.
      for (const n of [index, index - 1]) {
        if (retry.delete(n))
          notes.set(n, 'Would worsen an axis or change the target in cue ' + (index + 1) + '.');
      }
    }
    for (const index of changed) {
      if (!improved.includes(index) && retry.delete(index))
        notes.set(index, 'No measured gain in the simulation.');
    }
    if (!conflicts.length && retry.size === changed.length) return { show, rows: revised, changed, notes };
    if (retry.size === changed.length) break;
    targets = targets.filter((r) => retry.has(r.index));
  }
  for (const t of targets)
    if (!notes.has(t.index)) notes.set(t.index, 'Group check failed. Try fitting this cue alone.');
  return { show: draft, rows, changed: [], notes };
}
