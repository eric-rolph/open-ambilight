import { uid, type Cue, type Layer } from './model';
import type { Study, Placement } from './referenceScore';
import type { ReferencePassage } from './referencePassages';

export type LinkedPassage = { study: Study; passage: ReferencePassage };
export class ReferenceConflict extends Error {}
function conflict(cue: Cue, field: string): never {
  throw new ReferenceConflict(
    '“' +
      cue.name +
      '” has Studio edits to ' +
      field +
      '. Keep those edits or use Score → Make a copy to rebuild the passage.',
  );
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const withoutIds = (layers: Layer[]) => layers.map(({ id: _, ...l }) => l);
const shape = (layers: Layer[]) => layers.map((l) => [l.target, l.mask]);

/** Apply only the differences made in the score. Native fields that the
 * generator never sets (marks, balance, library links, etc.) stay intact. */
function patch<T extends object>(cue: Cue, live: T, before: T, next: T): T {
  const updated = { ...live };
  for (const key of new Set([...Object.keys(before), ...Object.keys(next)]) as Set<keyof T>) {
    if (key === 'id' || key === 'layers' || same(before[key], next[key])) continue;
    if (!same(live[key], before[key]) && !same(live[key], next[key])) conflict(cue, String(key));
    if (next[key] === undefined) delete updated[key];
    else updated[key] = next[key];
  }
  return updated;
}
function mergeCue(live: Cue, base: Cue, next: Cue): Cue {
  const result = patch(live, live, base, next);
  if (same(withoutIds(base.layers), withoutIds(next.layers))) return result;
  if (same(shape(base.layers), shape(next.layers)) && same(shape(base.layers), shape(live.layers))) {
    result.layers = live.layers.map((l, i) => patch(live, l, base.layers[i], next.layers[i]));
  } else {
    if (!same(withoutIds(live.layers), withoutIds(base.layers))) conflict(live, 'fixture layers');
    result.layers = next.layers.map((l) => {
      const existing = live.layers.find((x) => x.target === l.target && same(x.mask, l.mask));
      return existing ? { ...l, id: existing.id } : l;
    });
  }
  return result;
}
function untouched(live: Cue, base: Cue) {
  const keys = new Set([...Object.keys(live), ...Object.keys(base)]) as Set<keyof Cue>;
  for (const key of keys) if (key !== 'id' && key !== 'layers' && !same(live[key], base[key])) return false;
  return same(withoutIds(live.layers), withoutIds(base.layers));
}

/** Source timestamps identify retained looks even when a fade moves the GO
 * time or an intervening sample is pinned or removed. */
export function mergePassage(
  link: LinkedPassage,
  study: Study,
  place: Placement,
  live: Cue[],
  before: Cue[],
  next: Cue[],
) {
  const { passage: p, study: original } = link;
  if (
    p.start !== place.start ||
    p.length !== place.length ||
    live.length !== p.ids.length ||
    live.some((c, i) => c.id !== p.ids[i] || c.time !== before[i].time)
  )
    throw new ReferenceConflict(
      'The cue list or timing changed in Studio. Use Make a copy to choose a new placement.',
    );
  const kept = new Set(study.frames.map((f) => f.time));
  for (const [i, f] of original.frames.entries()) {
    if (!kept.has(f.time) && !untouched(live[i], before[i])) conflict(live[i], 'this look');
  }
  return next.map((cue, i) => {
    const index = original.frames.findIndex((f) => f.time === study.frames[i].time);
    return index < 0 ? { ...cue, id: uid() } : mergeCue(live[index], before[index], cue);
  });
}
