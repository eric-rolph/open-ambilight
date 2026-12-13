import type { Show } from './model';
import { fitMotorTiming } from './motorTiming';
import type { ShowTravelRow } from './showTravel';
import { reviewMotors } from './motorReview';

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
  signal.throwIfAborted();
  const targets = rows.filter((r) => r.issues && (only === undefined || r.index === only));
  const fit = fitMotorTiming(draft, targets);
  for (const x of fit.skipped) notes.set(x.index, x.reason);
  let { show, changed } = fit;
  const fixtures = new Map(draft.fixtures.map((f, i) => [f.id, i]));
  for (let attempt = 0; attempt < 3 && changed.length; attempt++) {
    signal.throwIfAborted();
    const revised = await sample(show);
    signal.throwIfAborted();
    const checks = reviewMotors(rows, revised);
    const added = (i: number) =>
      show.cues[i].transition!.parts!.slice(draft.cues[i].transition?.parts?.length ?? 0);
    const edited = new Set(changed);
    // A later cue can inherit momentum even if it has no part of its own.
    // Attribute a regression to the most recent edit on that physical motor.
    const last = new Map<number, number>();
    let conflict = false;
    for (const i of [...checks.keys()].sort((a, b) => a - b)) {
      if (edited.has(i))
        for (const part of added(i)) {
          for (const id of part.fixtures) last.set(fixtures.get(id)!, i);
        }
      for (const ordinal of checks.get(i)!.conflicts) {
        conflict = true;
        const owner = last.get(ordinal);
        if (owner !== undefined) {
          checks.get(owner)!.improved.delete(ordinal);
          notes.set(owner, 'Kept the original timing on a mover to protect cue ' + (i + 1) + '.');
        }
      }
    }
    // Keep the tested clocks. Refitting a smaller selection can shift the
    // shared move duration and invalidate the gains on the remaining heads.
    const cues = show.cues.slice();
    const keep: number[] = [];
    let removed = false;
    for (const i of changed) {
      const { improved } = checks.get(i)!;
      const parts = added(i).flatMap((part) => {
        const ids = part.fixtures.filter((id) => improved.has(fixtures.get(id)!));
        if (ids.length !== part.fixtures.length) removed = true;
        return ids.length ? [{ ...part, fixtures: ids }] : [];
      });
      const original = draft.cues[i];
      if (!parts.length) {
        cues[i] = original;
        if (!notes.has(i)) notes.set(i, 'No measured gain in the simulation.');
      } else {
        keep.push(i);
        cues[i] = {
          ...original,
          transition: {
            ...original.transition,
            landPosition: true,
            parts: [...(original.transition?.parts ?? []), ...parts],
          },
        };
      }
    }
    if (!removed && !conflict) return { show, rows: revised, changed, notes };
    if (!removed) break;
    show = { ...draft, cues };
    changed = keep;
  }
  for (const index of changed) notes.set(index, 'Group check failed. Try fitting this cue alone.');
  return { show: draft, rows, changed: [], notes };
}
