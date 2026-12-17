import type { BeamSpot } from './cadBeam';

export type Area = { left: number; front: number; width: number; depth: number };
type Deck = Pick<Area, 'width' | 'depth'>;

// An oblique footprint can be much longer than the beam diameter, with
// its center shifted away from the axis. Keep its outline in the detail
// view even at an edge. A projection outside the deck is not a valid aim.
export function fitBeams(deck: Deck, a: BeamSpot, b: BeamSpot, draft?: BeamSpot): Area {
  const { width, depth } = deck;
  const full = { left: 0, front: 0, width, depth };
  if (!a.hit || !b.hit) return full;
  let x0 = Infinity,
    x1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity;
  function include(x: number, z: number, dx = 0, dz = 0) {
    x0 = Math.min(x0, x - dx);
    x1 = Math.max(x1, x + dx);
    z0 = Math.min(z0, z - dz);
    z1 = Math.max(z1, z + dz);
  }
  for (const spot of [a, b, draft]) {
    if (spot?.hit) include(spot.hit.x, spot.hit.depth);
    const e = spot?.ellipse;
    if (!e) continue;
    const c = Math.cos(e.angle),
      s = Math.sin(e.angle);
    include(
      e.x,
      e.depth,
      Math.hypot(e.length * c, e.width * s) / 2,
      Math.hypot(e.length * s, e.width * c) / 2,
    );
  }
  const scale = Math.max(0.1, (1.22 * (x1 - x0)) / width, (1.22 * (z1 - z0)) / depth);
  // At grazing incidence the extrapolated footprint may dwarf the stage.
  // Keep the deck usable and retain the optical clipping warning.
  if (!Number.isFinite(scale) || scale > 3) return full;
  if (scale >= 1 && x0 >= 0 && x1 <= width && z0 >= 0 && z1 <= depth) return full;
  const w = width * scale,
    h = depth * scale;
  return { left: (x0 + x1 - w) / 2, front: (z0 + z1 - h) / 2, width: w, depth: h };
}

export function deckPoint(deck: Deck, area: Area, u: number, v: number) {
  return {
    x: Math.max(0, Math.min(deck.width, area.left + Math.max(0, Math.min(1, u)) * area.width)),
    depth: Math.max(0, Math.min(deck.depth, area.front + Math.max(0, Math.min(1, v)) * area.depth)),
  };
}

export function outsideDeck(deck: Deck, area: Area) {
  return (
    area.left < -1e-8 ||
    area.front < -1e-8 ||
    area.left + area.width > deck.width + 1e-8 ||
    area.front + area.depth > deck.depth + 1e-8
  );
}
