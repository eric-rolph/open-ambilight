import { fixturePoint, localPoint } from './hanging';
import type { Fixture, Show } from './model';
import type { Point3, SetPiece } from './scenic';

type Mount = { support: string; name: string; offset: Point3 };
export type MountChange = {
  id: string;
  name: string;
  before?: Mount;
  after?: Mount;
  transfer: boolean;
};

function supports(show: Show) {
  const links = new Map<string, SetPiece>();
  for (const p of show.set ?? []) for (const id of p.hung ?? []) links.set(id, p);
  return links;
}

function mount(s: Show, f: Fixture, p?: SetPiece): Mount | undefined {
  if (!p) return;
  return { support: p.id, name: p.name, offset: localPoint(p, fixturePoint(f, s.venue)) };
}

// Compare surviving fixtures by stable ID. Never subtract coordinates from
// different supports. A rigid move with the support keeps the same local pose.
export function mountChanges(studio: Show, proposed: Show) {
  const left = supports(studio), right = supports(proposed);
  const fixtures = new Map(proposed.fixtures.map(f => [f.id, f]));
  const rows = new Map<string, MountChange>();
  let transfers = 0;
  for (const f of studio.fixtures) {
    const other = fixtures.get(f.id);
    if (!other || (!left.has(f.id) && !right.has(f.id))) continue;
    const before = mount(studio, f, left.get(f.id)), after = mount(proposed, other, right.get(f.id));
    const transfer = before?.support !== after?.support;
    if (before && after && !transfer &&
        before.offset.every((v, i) => Math.abs(v - after.offset[i]) < 0.0005)) continue;
    if (transfer) transfers++;
    rows.set(f.id, { id: f.id, name: f.name, before, after, transfer });
  }
  const offsets = rows.size - transfers;
  const summary = [
    transfers ? transfers + ' support change' + (transfers === 1 ? '' : 's') : '',
    offsets ? offsets + ' mount offset' + (offsets === 1 ? '' : 's') + ' changed' : '',
  ].filter(Boolean).join(' · ');
  return { rows, summary };
}

export function mountDescription(value?: Mount) {
  if (!value) return 'Unlinked';
  const [x, y, z] = value.offset.map(n => Math.round(n * 1000));
  return value.name + '   /   X ' + x + '   Y ' + y + '   Z ' + z + ' mm';
}
