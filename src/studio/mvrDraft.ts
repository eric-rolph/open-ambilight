import { applyCadRevision, type CadOptions } from './mvrCad';
import { stableUuid } from './mvr';
import { supportIndex, rehang, withRigging, type SupportChange } from './cadSupports';
import { mergeRig, validateShow, type Show, type Venue } from './model';
import { maxTriangles, origin, type SetPiece } from './scenic';
import { alignMvrIds, positionUpdate } from './mvrPositions';
import { scenicPieceId } from './mvrHangs';
import { pieceModel } from './portablePlot';
import { surfaces } from './mvrReturnScene';
import { glbMesh } from './mvrMesh';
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

// A baked GLB has lost the original local pivot and axes. Keep the editable
// Studio shape only if the complete public geometry still matches it.
function sameMotionBody(local: SetPiece, mesh: SetPiece) {
  const left = glbMesh(pieceModel(local)), right = mesh.mesh!;
  const center = [mesh.x - local.x, mesh.y - local.y, mesh.z - local.z];
  const size = [mesh.width, mesh.height, mesh.depth];
  const vertices = right.vertices.map((v, i) => center[i % 3] + size[i % 3] * v);
  return !surfaces(left, { ...right, vertices }, false).issue;
}

// Preserve local IDs so reopening a drawing cannot claim authorship of
// kinetic cues, change a wall target, or renumber an existing PSN tracker.
function restoreMotion(show: Show, next: Show, setOnly: boolean) {
  const required = new Set<string>();
  const collect = (cue: Show['cues'][number]) => {
    for (const id of Object.keys(cue.kinetic ?? {})) required.add(id);
  };
  next.cues.forEach(collect);
  next.executors?.forEach((x) => x.steps.forEach(collect));
  for (const wall of next.wallSurfaces ?? []) if (wall.parentPieceId) required.add(wall.parentPieceId);
  const pieces = new Map(next.set!.map((p) => [p.id, p]));
  const ordered: SetPiece[] = [];
  const seen = new Set<string>();
  for (const old of show.set ?? []) {
    if (old.kinetic) required.add(old.id);
    const id = 'mvr-' + scenicPieceId(old.id);
    if (seen.has(id)) throw Error('Two local set pieces share the same public MVR identity.');
    seen.add(id);
    const piece = pieces.get(id);
    if (!piece) continue;
    pieces.delete(id);
    if (required.has(old.id)) {
      const local = recenter(old, show.venue, next.venue);
      if (old.fixtureId !== undefined || !sameMotionBody(local, piece))
        throw Error(old.name + ' · Motion or wall geometry changed. Keep the local set and review its pivot and axes.');
      if (!setOnly) delete local.hung;
      ordered.push(local);
    } else {
      if (setOnly && old.hung?.length) piece.hung = old.hung.slice();
      ordered.push(piece);
    }
  }
  if (required.size) {
    const slots = new Map((show.set ?? []).map((p, i) => [p.id, i]));
    for (const id of required) {
      const i = slots.get(id);
      if (i !== undefined && ordered[i]?.id === id) continue;
      if (ordered.some((p) => p.id === id))
        throw Error('The import would renumber motion trackers. Include the preceding scenery or keep the local set.');
      throw Error('Missing motion or video wall parent "' + id + '". Include its scenery or keep the local set.');
    }
    next.set = [...ordered, ...pieces.values()];
  }
  return required.size;
}

export function mvrDraft(
  show: Show,
  data: MvrStudy,
  mode: MvrMode,
  selected: Set<string>,
  append = false,
  cad?: CadOptions,
  linkParents = false,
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
  const motionLinks = hasSet && !append ? restoreMotion(show, next, mode === 'set') : 0;
  if (mode === 'rig' || (mode === 'both' && append)) {
    // Replacing the patch can retain local scenery. Keep only its own
    // approved paths, never an incoming link to an unselected support.
    const local = supportIndex(show);
    const retained = supportIndex(next);
    next.fixtures = next.fixtures.map((f) => {
      const before = local.current(f.id);
      return before.frames && before.key === retained.current(f.id).key ? withRigging(f, before.frames) : f;
    });
  }
  // On a clean replacement only, restore links to the selected meshes.
  // An append must not transfer an existing local mount to an incoming piece.
  let links: { restored: number; missing: number; available: number } | undefined;
  if (mode === 'both' && !append && rig) {
    const index = supportIndex(next);
    const changes: SupportChange[] = [];
    const fixtureRows = new Map(next.fixtures.map((f, i) => [stableUuid(f.id).toLowerCase(), i]));
    const assignments = rig.deliveredHangs ? Object.keys(rig.deliveredHangs) : [...fixtureRows.keys()];
    let missing = 0;
    for (const uuid of assignments) {
      const row = fixtureRows.get(uuid);
      if (row === undefined) continue;
      const target = index.drawing(rig, row, uuid);
      if (!target || target.key === null) continue;
      if (target.problem || target.piece === undefined) missing++;
      else changes.push({ id: next.fixtures[row].id, to: target.piece });
    }
    const restore = linkParents || !!rig.deliveredHangs;
    if (restore) {
      rehang(next, changes);
      const linked = new Set(changes.map((c) => c.id));
      next.fixtures = next.fixtures.map((f, row) => linked.has(f.id)
        ? withRigging(f, index.drawing(rig, row, stableUuid(f.id).toLowerCase())?.frames) : f);
    }
    links = { restored: restore ? changes.length : 0, available: changes.length, missing };
  }
  let detached = 0;
  if (motionLinks && mode === 'both') {
    const prior = new Map(show.set?.map((p) => [p.id, p]));
    for (const piece of next.set ?? []) {
      const before = prior.get(piece.id);
      if (!before?.hung?.length) continue;
      const remaining = new Set(piece.hung?.map((id) => stableUuid(id).toLowerCase()));
      detached += before.hung.filter((id) => !remaining.has(stableUuid(id).toLowerCase())).length;
    }
  }
  return { next: validateShow(next), original, drawn, added, update: undefined, links, motionLinks, detached };
}
