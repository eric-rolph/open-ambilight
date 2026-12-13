import type { Cue } from './model';
import type { CuePart, Transition } from './transition';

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

// Parts capture the plot at programming time. A removed membership must never
// broaden to a dynamic group. An empty part also stops extending Follow.
function mapParts(
  cue: Cue,
  targets: (id: string) => readonly string[],
  missing?: (id: string, part: CuePart) => void,
) {
  const parts = cue.transition?.parts;
  if (!parts) return;
  const next = { ...cue.transition };
  const mapped: CuePart[] = [];
  for (const part of parts) {
    const fixtures: string[] = [];
    for (const id of part.fixtures) {
      const ids = targets(id);
      if (!ids.length) missing?.(id, part);
      for (const target of ids) fixtures.push(target);
    }
    if (fixtures.length) mapped.push({ ...part, lanes: [...part.lanes], fixtures });
  }
  if (mapped.length) next.parts = mapped;
  else delete next.parts;
  if (Object.keys(next).length) cue.transition = next;
  else delete cue.transition;
}

/** Keep the captured patch IDs that survive a rig change. */
export function trimFixtureTiming(cue: Cue, ids: ReadonlySet<string>): Cue {
  mapParts(cue, (id) => (ids.has(id) ? [id] : []));
  const timings = cue.transition?.individual;
  if (timings) assign(cue, Object.fromEntries(Object.entries(timings).filter(([id]) => ids.has(id))));
  return cue;
}

export function removeFixtureTiming(cue: Cue, id: string) {
  if (cue.transition?.parts?.some((part) => part.fixtures.includes(id)))
    mapParts(cue, (fixture) => (fixture === id ? [] : [fixture]));
  const timings = cue.transition?.individual;
  if (!timings || !Object.hasOwn(timings, id)) return;
  const next = { ...timings };
  delete next[id];
  assign(cue, next);
}

export function copyFixtureTiming(cue: Cue, from: string, to: string) {
  const parts = cue.transition?.parts;
  if (parts?.some((p) => p.fixtures.includes(from)) && !parts.some((p) => p.fixtures.includes(to)))
    mapParts(cue, (id) => (id === from ? [id, to] : [id]));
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
  missingPart?: (id: string, part: CuePart) => void,
) {
  mapParts(cue, targets, missingPart);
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
