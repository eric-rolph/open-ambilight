import type { Cue } from './model';
import type { Transition } from './transition';

type Timings = NonNullable<Transition['individual']>;

// A shallow cue copy may still share a transition with history or another
// playback step. Replace the map and transition rather than editing either.
function assign(cue: Cue, timings: Timings) {
  const next = { ...cue.transition };
  if (Object.keys(timings).length) next.individual = timings;
  else delete next.individual;
  if (Object.keys(next).length) cue.transition = next;
  else delete cue.transition;
}

/** Keep the captured patch IDs that survive a rig change. */
export function trimFixtureTiming(cue: Cue, ids: ReadonlySet<string>): Cue {
  const timings = cue.transition?.individual;
  if (timings) assign(cue, Object.fromEntries(Object.entries(timings).filter(([id]) => ids.has(id))));
  return cue;
}

export function removeFixtureTiming(cue: Cue, id: string) {
  const timings = cue.transition?.individual;
  if (!timings || !Object.hasOwn(timings, id)) return;
  const next = { ...timings };
  delete next[id];
  assign(cue, next);
}

export function copyFixtureTiming(cue: Cue, from: string, to: string) {
  const timings = cue.transition?.individual;
  if (!timings || !Object.hasOwn(timings, from) || Object.hasOwn(timings, to)) return;
  // Treat imported IDs as data, including names from Object.prototype.
  assign(cue, { ...timings, [to]: structuredClone(timings[from]) });
}

/** Receivers guarantee one owner per destination. Every clone gets an independent edit. */
export function remapFixtureTiming(
  cue: Cue,
  targets: (id: string) => readonly string[],
  missing?: (id: string) => void,
) {
  const timings = cue.transition?.individual;
  if (!timings) return;
  const assignments: [string, Timings[string]][] = [];
  for (const [id, row] of Object.entries(timings)) {
    const ids = targets(id);
    if (!ids.length) missing?.(id);
    for (const dest of ids) assignments.push([dest, structuredClone(row)]);
  }
  assign(cue, Object.fromEntries(assignments));
}
