import type { Fixture, MvrFocusPoint, Show } from './model';
import { lightingLayerId, stableUuid } from './mvr';
import { sceneryLayerId, scenicPieceId } from './portablePlot';

// Copying a mount can carry its parent's metadata. Use the same ownership
// test as exportMvr so that review and the next drawing agree.
const point = (f: Fixture) => (f.mvr?.sourceId === f.id ? f.mvr.focusPoint : undefined);

/** Compare world-space poses using the same tolerances as MVR comparison. */
export function plotFocusEqual(a: Fixture, b: Fixture): boolean {
  const left = point(a),
    right = point(b);
  if (!left || !right) return left === right;
  if (left.uuid.toLowerCase() !== right.uuid.toLowerCase() || left.name !== right.name) return false;
  const delta = left.world.map((v, i) => v - right.world[i]);
  return Math.hypot(...delta.slice(9)) <= 0.001 && delta.slice(0, 9).every((v) => Math.abs(v) <= 1e-6);
}

export function plotFocusLabel(f: Fixture): string {
  const p = point(f);
  if (!p) return 'No plot target';
  const xyz = p.world
    .slice(9)
    .map((v) => Number(v.toFixed(4)))
    .join(', ');
  const basis = p.world.slice(0, 9);
  const rotation = basis.some((v, i) => v !== (i % 4 === 0 ? 1 : 0))
    ? ' · Basis ' + basis.map((v) => Number(v.toFixed(7))).join(', ')
    : '';
  return (p.name || 'Unnamed target') + ' · XYZ ' + xyz + ' mm' + rotation + ' · ' + p.uuid;
}

/** A plot reference is independent of the fixture's Studio role and cue aims.
 * Preserve prior field edits, including a mount orientation from this draft. */
export function adoptPlotFocus(edited: Fixture, incoming: Fixture): Fixture {
  const next = point(incoming);
  if (!next && !point(edited)) return edited;
  const mvr: NonNullable<Fixture['mvr']> =
    edited.mvr?.sourceId === edited.id ? { ...edited.mvr } : { sourceId: edited.id };
  if (edited.mvr?.basis) mvr.basis = [...edited.mvr.basis];
  if (next) mvr.focusPoint = { ...next, world: [...next.world] };
  else delete mvr.focusPoint;
  const result: Fixture = { ...edited, mvr };
  if (Object.keys(mvr).length === 1) delete result.mvr;
  return result;
}

/** A shared UUID can have only one exact definition in the exported plot.
 * Check the entire draft, including excluded and locally retained fixtures. */
export function plotFocusConflict(show: Show): string | undefined {
  const targets = new Map<string, { target: MvrFocusPoint; owner: string }>();
  for (const f of show.fixtures) {
    const target = point(f);
    if (!target) continue;
    const key = target.uuid.toLowerCase();
    const prior = targets.get(key);
    if (
      prior &&
      (prior.target.name !== target.name || prior.target.world.some((v, i) => v !== target.world[i]))
    )
      return (
        'Shared plot target ' +
        (target.name || key) +
        ' differs on ' +
        prior.owner +
        ' and ' +
        f.name +
        '. Choose the same target definition for every linked fixture or split the target in CAD.'
      );
    if (!prior) targets.set(key, { target, owner: f.name });
  }
  if (!targets.size) return;
  function collision(id: string, label: string) {
    const found = targets.get(id.toLowerCase());
    if (found)
      return (
        'Plot target on ' +
        found.owner +
        ' shares a UUID with ' +
        label +
        '. Keep the original target or assign a unique target UUID in CAD.'
      );
  }
  const layer = collision(lightingLayerId, 'the lighting layer');
  if (layer) return layer;
  for (const f of show.fixtures) {
    const error = collision(stableUuid(f.id), 'fixture ' + f.name);
    if (error) return error;
  }
  if (show.set?.length) {
    const scenery = collision(sceneryLayerId, 'the scenery layer');
    if (scenery) return scenery;
    for (const p of show.set) {
      const error = collision(scenicPieceId(p.id), 'scenery ' + p.name);
      if (error) return error;
    }
  }
}
