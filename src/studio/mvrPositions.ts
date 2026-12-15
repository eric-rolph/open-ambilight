import { MAX, NIL } from 'uuid';
import { validateRig, type Fixture, type Show, type Venue } from './model';
import { stableUuid } from './mvr';

// MVR exporters also issue identifiers with non-RFC version and variant bits.
const mvrId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function identity(f: Fixture) {
  for (const id of [f.mvr?.sourceId, f.id]) {
    if (id && mvrId.test(id)) {
      const key = id.toLowerCase();
      if (key !== NIL && key !== MAX) return key;
    }
  }
}

/** Preserve the spelling used by masks, focus, timing and scenery anchors. */
export function alignMvrIds(local: Fixture[], incoming: Fixture[]) {
  const names = new Map<string, string>();
  for (const { id } of local) {
    if (!mvrId.test(id)) continue;
    const key = id.toLowerCase();
    if (names.has(key)) throw Error('Ambiguous fixture UUID in the current show: ' + key);
    names.set(key, id);
  }
  return incoming.map((f) => {
    const id = names.get(f.id.toLowerCase());
    if (!id || id === f.id) return f;
    return { ...f, id, mvr: f.mvr && { ...f.mvr, sourceId: id } };
  });
}

function fixtureKeys(fixtures: Fixture[], source: string, exported = false) {
  const seen = new Set<string>();
  return fixtures.map((f) => {
    const key = identity(f) ?? (exported && !mvrId.test(f.id) ? stableUuid(f.id) : undefined);
    if (!key) return undefined;
    if (seen.has(key)) throw Error('Ambiguous fixture UUID in ' + source + ': ' + key);
    seen.add(key);
    return key;
  });
}

/** Apply only matching mount positions. Neither input is mutated or repatched. */
export function positionUpdate(
  show: Show,
  rig: { fixtures: Fixture[]; venue: Venue; exportedIds?: boolean },
  verifiedExport = false,
) {
  const source = new Map<string, Fixture>();
  // Studio restores local IDs when private data survives a CAD edit. Recreate
  // their exact exported UUID only after the reader validated those bindings.
  fixtureKeys(rig.fixtures, 'the imported rig', rig.exportedIds).forEach((key, i) => {
    if (key) source.set(key, rig.fixtures[i]);
  });
  // A verified CAD return refers to our exported IDs. A duplicate fixture
  // can inherit its parent's sourceId but was exported under its own UUID.
  const current = verifiedExport
    ? show.fixtures.map((f) => stableUuid(f.id).toLowerCase())
    : fixtureKeys(show.fixtures, 'the current show', true);
  validateRig([], rig.venue);
  validateRig([], show.venue);
  let matched = 0,
    changed = 0;
  const fixtures = show.fixtures.map((f, i) => {
    const key = current[i];
    const from = key && source.get(key);
    if (!from) return f;
    matched++;

    // MVR X and Y are centered on the deck. Studio measures height down from the grid.
    const coordinate = (axis: 'x' | 'y' | 'depth') => {
      const extent = axis === 'x' ? 'width' : axis === 'y' ? 'height' : 'depth';
      const center = axis === 'y' ? 1 : 0.5;
      const value = from[axis];
      const target = show.venue[extent];
      const result =
        rig.venue[extent] === target ? value : center + ((value - center) * rig.venue[extent]) / target;
      if (!Number.isFinite(value) || value < 0 || value > 1 || result < 0 || result > 1)
        throw Error(
          'Fixture ' +
            f.name +
            ' lies outside the venue on ' +
            extent +
            '. Check the plot dimensions and origin.',
        );
      // importMvr rounds normalized positions to 12 decimal places.
      return Math.abs(result - f[axis]) * target <= 1e-9 ? f[axis] : result;
    };
    const x = coordinate('x'),
      y = coordinate('y'),
      depth = coordinate('depth');
    if (x === f.x && y === f.y && depth === f.depth) return f;
    changed++;
    return { ...f, x, y, depth };
  });
  return {
    show: changed ? { ...show, fixtures } : show,
    matched,
    changed,
    ignored: rig.fixtures.length - matched,
    unmatched: show.fixtures.length - matched,
  };
}
