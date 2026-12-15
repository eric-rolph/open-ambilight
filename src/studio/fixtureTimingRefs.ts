import type { Cue } from './model';
import type { Mark } from './marks';
import type { TrackingRow } from './tracking';
import { remapAssertions } from './playbackRules';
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

function mapMarks(cue: Cue, targets: (id: string) => readonly string[], missing?: (id: string) => void) {
  if (!cue.marks) return;
  const assignments: [string, Mark][] = [];
  for (const [id, mark] of Object.entries(cue.marks)) {
    const ids = targets(id);
    if (!ids.length) missing?.(id);
    for (const dest of ids) assignments.push([dest, structuredClone(mark)]);
  }
  if (assignments.length) cue.marks = Object.fromEntries(assignments);
  else delete cue.marks;
}

// Never share protected moves between clones. Two incoming rows cannot own the
// same destination, even if their current values happen to be identical.
function mapTracking(cue: Cue, targets: (id: string) => readonly string[], missing?: (id: string) => void) {
  if (!cue.tracking) return;
  const assignments = new Map<string, TrackingRow>();
  for (const [id, row] of Object.entries(cue.tracking)) {
    const ids = targets(id);
    if (!ids.length) missing?.(id);
    for (const dest of ids) {
      if (assignments.has(dest)) throw Error('Multiple tracking assignments target fixture ' + dest + '.');
      assignments.set(dest, structuredClone(row));
    }
  }
  if (assignments.size) cue.tracking = Object.fromEntries(assignments);
  else delete cue.tracking;
}

/** Keep the captured patch IDs that survive a rig change. */
export function trimFixtureTiming(cue: Cue, ids: ReadonlySet<string>): Cue {
  mapTracking(cue, (id) => (ids.has(id) ? [id] : []));
  mapMarks(cue, (id) => (ids.has(id) ? [id] : []));
  mapParts(cue, (id) => (ids.has(id) ? [id] : []));
  remapAssertions(cue, id => ids.has(id) ? [id] : []);
  const timings = cue.transition?.individual;
  if (timings) assign(cue, Object.fromEntries(Object.entries(timings).filter(([id]) => ids.has(id))));
  return cue;
}

export function removeFixtureTiming(cue: Cue, id: string) {
  if (cue.tracking && Object.hasOwn(cue.tracking, id)) {
    cue.tracking = { ...cue.tracking };
    delete cue.tracking[id];
    if (!Object.keys(cue.tracking).length) delete cue.tracking;
  }
  if (cue.marks && Object.hasOwn(cue.marks, id)) {
    cue.marks = { ...cue.marks };
    delete cue.marks[id];
    if (!Object.keys(cue.marks).length) delete cue.marks;
  }
  if (cue.transition?.parts?.some((part) => part.fixtures.includes(id)))
    mapParts(cue, (fixture) => (fixture === id ? [] : [fixture]));
  remapAssertions(cue, fixture => fixture === id ? [] : [fixture]);
  const timings = cue.transition?.individual;
  if (!timings || !Object.hasOwn(timings, id)) return;
  const next = { ...timings };
  delete next[id];
  assign(cue, next);
}

export function copyFixtureTiming(cue: Cue, from: string, to: string) {
  if (cue.tracking && Object.hasOwn(cue.tracking, from) && !Object.hasOwn(cue.tracking, to))
    cue.tracking = { ...cue.tracking, [to]: structuredClone(cue.tracking[from]) };
  if (cue.marks && Object.hasOwn(cue.marks, from) && !Object.hasOwn(cue.marks, to))
    cue.marks = { ...cue.marks, [to]: structuredClone(cue.marks[from]) };
  const parts = cue.transition?.parts;
  if (parts?.some((p) => p.fixtures.includes(from)) && !parts.some((p) => p.fixtures.includes(to)))
    mapParts(cue, (id) => (id === from ? [id, to] : [id]));
  if (cue.assert && cue.assert !== 'all' && !Object.hasOwn(cue.assert.fixtures ?? {}, to))
    remapAssertions(cue, id => id === from ? [id,to] : [id]);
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
  missingMark?: (id: string) => void,
  missingTracking?: (id: string) => void,
) {
  mapTracking(cue, targets, missingTracking);
  mapParts(cue, targets, missingPart);
  remapAssertions(cue, targets, missingTracking);
  mapMarks(cue, targets, missingMark);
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
