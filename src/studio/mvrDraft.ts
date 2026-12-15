import { applyCadRevision, type CadOptions } from './mvrCad';
import { mergeRig, validateShow, type Show, type Venue } from './model';
import { maxTriangles, origin, type SetPiece } from './scenic';
import { alignMvrIds, positionUpdate } from './mvrPositions';
import type { MvrStudy, ObjectStudy } from './mvrScene';

export type MvrMode = 'both' | 'rig' | 'set' | 'xyz' | 'cad';
export const groupKey = (o: ObjectStudy) => JSON.stringify([o.layer, o.category]);
export function sceneGroups(data: MvrStudy) {
  const groups = new Map<string, { layer: string; category: string; count: number }>();
  for (const item of data.items) {
    const key = groupKey(item);
    if (!groups.has(key)) groups.set(key, { layer: item.layer, category: item.category, count: 0 });
    groups.get(key)!.count++;
  }
  return groups;
}

function recenter(p: SetPiece, from: Venue, to: Venue) {
  return { ...p, x: p.x + (to.width - from.width) / 2, z: p.z + (to.depth - from.depth) / 2 };
}

// Replacing fixtures can strand mounts. Preserve the world location of detached
// pieces instead of leaving references to an absent light.
function retainedSet(before: Show, next: Show) {
  const ids = new Set(next.fixtures.map((f) => f.id));
  const old = new Map(before.fixtures.map((f) => [f.id, f]));
  return (before.set ?? []).map((p) => {
    if (p.fixtureId && ids.has(p.fixtureId)) return p;
    const center = origin(p, before.venue, old);
    if (!center) throw Error('Unresolved scenery anchor on ' + p.name + '. Repair or replace the set.');
    const [x, y, z] = center;
    const keep = p.hung?.filter((id) => ids.has(id));
    return recenter(
      { ...p, x, y, z, fixtureId: undefined, hung: keep?.length ? keep : undefined },
      before.venue,
      next.venue,
    );
  });
}

export function mvrDraft(
  show: Show,
  data: MvrStudy,
  mode: MvrMode,
  selected: Set<string>,
  append = false,
  cad?: CadOptions,
) {
  const rig = data.rig;
  if (mode !== 'set' && !rig) throw Error('The source fixture patch is unavailable.');
  if (mode === 'cad') {
    const update = applyCadRevision(show, data, cad);
    return { next: update.show, update, original: 0, drawn: 0, added: 0 };
  }
  if (mode === 'xyz') {
    if ((show.venue.mvrFloorMm ?? 0) !== data.floor)
      throw Error(
        'The source and current deck heights differ. Align their origins before updating positions.',
      );
    const update = { ...positionUpdate(show, rig!), differences: undefined };
    return { next: update.show, update, original: 0, drawn: 0, added: 0 };
  }
  const hasSet = mode !== 'rig';
  const next =
    mode === 'set'
      ? { ...show }
      : mergeRig(
          show,
          alignMvrIds(show.fixtures, rig!.fixtures),
          data.floor ? { ...rig!.venue, mvrFloorMm: data.floor } : rig!.venue,
        );
  let original = 0,
    drawn = 0,
    added = 0;
  const keep = !hasSet || append ? (mode === 'set' ? (show.set ?? []) : retainedSet(show, next)) : [];
  if (hasSet) {
    const items = data.items.filter((item) => selected.has(groupKey(item)));
    if (!items.length) throw Error('Select at least one scenery class.');
    added = items.length;
    original = items.reduce((n, o) => n + o.source.mesh!.indices.length / 3, 0);
    const ids = new Set(keep.map((p) => p.id));
    if (items.some((item) => ids.has(item.source.id)))
      throw Error(
        'This set already contains a selected MVR object. Replace the set or choose other classes.',
      );
    const makeSet = (detail: 'source' | 'preview') => [
      ...keep,
      ...items.map((o) => recenter(o[detail], data.origin, next.venue)),
    ];
    // Retain full detail whenever the selected layers fit, including append.
    const fits = original <= maxTriangles;
    next.set = makeSet(fits ? 'source' : 'preview');
    next.scenic = false;
    if (fits && append) {
      try {
        validateShow(next);
      } catch {
        next.set = makeSet('preview');
      }
    }
    drawn = next.set.slice(keep.length).reduce((n, p) => n + p.mesh!.indices.length / 3, 0);
  } else if (show.set) next.set = keep;
  return { next: validateShow(next), original, drawn, added, update: undefined };
}
