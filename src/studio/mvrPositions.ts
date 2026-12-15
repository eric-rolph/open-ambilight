import { MAX, NIL, validate as validUuid } from 'uuid';
import { validateRig, type Fixture, type Show, type Venue } from './model';

function identity(f: Fixture) {
  for (const id of [f.mvr?.sourceId, f.id]) {
    if (id && validUuid(id)) {
      const key = id.toLowerCase();
      if (key !== NIL && key !== MAX) return key;
    }
  }
}

function fixtureKeys(fixtures: Fixture[], source: string) {
  const seen = new Set<string>();
  return fixtures.map(f => {
    const key = identity(f);
    if (!key) return undefined;
    if (seen.has(key)) throw Error('Ambiguous fixture UUID in ' + source + ': ' + key);
    seen.add(key);
    return key;
  });
}

/** Apply only matching mount positions. Neither input is mutated or repatched. */
export function positionUpdate(show: Show, rig: { fixtures: Fixture[]; venue: Venue }) {
  const source = new Map<string, Fixture>();
  fixtureKeys(rig.fixtures, 'the imported rig').forEach((key, i) => {
    if (key) source.set(key, rig.fixtures[i]);
  });
  const current = fixtureKeys(show.fixtures, 'the current show');
  validateRig([], rig.venue);
  validateRig([], show.venue);
  let matched = 0, changed = 0;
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
      const result = rig.venue[extent] === target ? value : center + (value - center) * rig.venue[extent] / target;
      if (!Number.isFinite(value) || value < 0 || value > 1 || result < 0 || result > 1)
        throw Error('Fixture ' + f.name + ' lies outside the venue on ' + extent + '. Check the plot dimensions and origin.');
      // importMvr rounds normalized positions to 12 decimal places.
      return Math.abs(result - f[axis]) * target <= 1e-9 ? f[axis] : result;
    };
    const x = coordinate('x'), y = coordinate('y'), depth = coordinate('depth');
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
