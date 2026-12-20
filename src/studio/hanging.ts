import { validMvrBasis, type Fixture, type Show, type Venue } from './model';
import { rollBasis, rollOf } from './mvr';
import { transform, type Point3, type SetPiece } from './scenic';
import { activeFrames, withRigging } from './cadSupports';
import { scenicPieceId } from './mvrHangs';

export function fixturePoint(f: Fixture, venue: Venue): Point3 {
  return [f.x * venue.width, (1 - f.y) * venue.height, f.depth * venue.depth];
}

// The scenic rotation has orthonormal columns. Its transpose maps a world
// vector back to local space, including on a rolled or upside-down support.
function inverse(p: SetPiece) {
  const turn = transform(p, [0, 0, 0]);
  const u = turn(1, 0, 0),
    v = turn(0, 1, 0),
    w = turn(0, 0, 1);
  return (x: number, y: number, z: number): Point3 => [
    x * u[0] + y * u[1] + z * u[2],
    x * v[0] + y * v[1] + z * v[2],
    x * w[0] + y * w[1] + z * w[2],
  ];
}

export function localPoint(p: SetPiece, world: Point3): Point3 {
  return inverse(p)(world[0] - p.x, world[1] - p.y, world[2] - p.z);
}

function support(s: Show, index: number) {
  const p = s.set?.[index];
  if (!p) throw Error('Choose a set piece first.');
  if (p.fixtureId !== undefined) throw Error('Anchor the piece to the venue before hanging fixtures.');
  return p;
}

function member(s: Show, p: SetPiece, id: string) {
  if (!p.hung?.includes(id)) throw Error('Choose a fixture attached to this piece.');
  const f = s.fixtures.find((f) => f.id === id);
  if (!f) throw Error('Detach the missing fixture from ' + p.name + ' first.');
  return f;
}

export function hungOffset(s: Show, index: number, id: string): Point3 {
  const p = support(s, index);
  return localPoint(p, fixturePoint(member(s, p, id), s.venue));
}

// The rig owns the actual positions. Only the support membership is saved,
// so adjusting a fixture anywhere in Studio changes its next local offset.
function position(f: Fixture, v: Venue, point: Point3): Fixture {
  const axis = (value: number, old: number, dimension: string) => {
    // Tolerate round-off at deck and wall boundaries after a rotation.
    if (!Number.isFinite(value) || value < -1e-12 || value > 1 + 1e-12)
      throw Error(f.name + ' would be outside the venue. Check ' + dimension + '.');
    if (Math.abs(old - value) < 1e-14) return old;
    return Math.min(1, Math.max(0, value));
  };
  const x = axis(point[0] / v.width, f.x, 'width');
  const y = axis(1 - point[1] / v.height, f.y, 'height');
  const depth = axis(point[2] / v.depth, f.depth, 'depth');
  return x === f.x && y === f.y && depth === f.depth ? f : { ...f, x, y, depth };
}

export function moveMember(s: Show, index: number, id: string, offset: Point3): Show {
  const p = support(s, index);
  const f = member(s, p, id);
  const next = position(f, s.venue, transform(p, [p.x, p.y, p.z])(...offset));
  return next === f ? s : { ...s, fixtures: s.fixtures.map((row) => (row === f ? next : row)) };
}

function orient(f: Fixture, turn: (x: number, y: number, z: number) => Point3) {
  // The scenic system uses X, elevation, upstage. MVR uses X, upstage,
  // elevation. Rotate each axis rigidly, retaining mount scale and reflection.
  const before = rollBasis(f.rotation, f.mvr?.basis);
  const basis: number[] = [];
  for (const i of [0, 3, 6]) {
    const [x, y, z] = turn(before[i], before[i + 2], before[i + 1]);
    const eps = Math.hypot(x, y, z) * 1e-14;
    for (const n of [x, z, y]) basis.push(Math.abs(n) < eps ? 0 : n);
  }
  if (!validMvrBasis(basis)) throw Error('Invalid mount orientation on ' + f.name + '.');
  const rotation = rollOf(basis);
  return { ...f, rotation, mvr: { sourceId: f.id, ...f.mvr, basis } };
}

function editRig(s: Show, set: SetPiece[], edits: Map<string, (f: Fixture) => Fixture>): Show {
  let fixtures = s.fixtures;
  if (edits.size) {
    for (const [i, f] of s.fixtures.entries()) {
      const update = edits.get(f.id);
      if (!update) continue;
      edits.delete(f.id);
      const next = update(f);
      if (next === f) continue;
      if (fixtures === s.fixtures) fixtures = fixtures.slice();
      fixtures[i] = next;
    }
    if (edits.size) throw Error('Missing fixture. Detach missing fixtures or check the patch first.');
  }
  return fixtures === s.fixtures && set === s.set ? s : { ...s, fixtures, set };
}

/** Carry attached centers through the set edit, rejecting the whole move
 * if any would leave the venue. Resizing affects spacing, never lamp size. */
export function moveHung(s: Show, nextSet: SetPiece[]): Show {
  if (nextSet === s.set) return s;
  const prior = new Map(s.set?.map((p) => [p.id, p]));
  const edits = new Map<string, (f: Fixture) => Fixture>();
  const linked = new Set<string>();
  for (const p of nextSet) {
    if (!p.hung?.length) continue;
    if (p.fixtureId !== undefined) throw Error('Anchor the piece to the venue before hanging fixtures.');
    for (const id of p.hung) {
      if (linked.has(id)) throw Error('Detach the fixture from its other piece first.');
      linked.add(id);
    }
    const old = prior.get(p.id);
    if (!old?.hung?.length || old === p) continue;
    const rotated = p.yaw !== old.yaw || p.pitch !== old.pitch || p.roll !== old.roll;
    const resized = p.width !== old.width || p.height !== old.height || p.depth !== old.depth;
    if (!rotated && !resized && p.x === old.x && p.y === old.y && p.z === old.z) continue;
    const undo = inverse(old);
    const turn = transform(p, [0, 0, 0]);
    const place = transform(p, [p.x, p.y, p.z]);
    const owner = scenicPieceId(p.id);
    const update = (f: Fixture) => {
      const [x, y, z] = fixturePoint(f, s.venue);
      const [a, b, c] = undo(x - old.x, y - old.y, z - old.z);
      const next = position(
        f,
        s.venue,
        place((a * p.width) / old.width, (b * p.height) / old.height, (c * p.depth) / old.depth),
      );
      const spin = (x: number, y: number, z: number) => turn(...undo(x, y, z));
      const moved = rotated ? orient(next, spin) : next;
      const path = activeFrames(f, owner);
      if (!path) return moved;
      // Move the approved support pivot and its clamps in the same rigid
      // frame as their fixtures. Outer folders remain fixed in the venue.
      const start = path.findIndex((frame) => frame.uuid === owner);
      const dx = s.venue.width / 2, dz = s.venue.depth / 2, floor = s.venue.mvrFloorMm ?? 0;
      return withRigging(moved, path.map((frame, i) => {
        if (i < start) return frame;
        const w = frame.world, world = w.slice();
        if (rotated) for (const j of [0, 3, 6]) {
          const [x, y, z] = spin(w[j], w[j+2], w[j+1]);
          world.splice(j, 3, x, z, y);
        }
        const [a, b, c] = undo(w[9]/1000 + dx - old.x, (w[11]-floor)/1000 - old.y, w[10]/1000 + dz - old.z);
        const [x, y, z] = place(a*p.width/old.width, b*p.height/old.height, c*p.depth/old.depth);
        world.splice(9, 3, (x-dx)*1000, (z-dz)*1000, y*1000 + floor);
        return { ...frame, world };
      }));
    };
    const kept = new Set(old.hung);
    for (const id of p.hung) if (kept.has(id)) edits.set(id, update);
  }
  return editRig(s, nextSet, edits);
}

/** Link at current positions, arrange in selection order, or release in
 * place. Inset is measured from each end. Positive drop is local -Y. */
export function hang(
  s: Show,
  index: number,
  ids: string[],
  mode: 'link' | 'line' | 'detach',
  inset = 0.5,
  drop = 0.5,
): Show {
  const p = support(s, index);
  const selected = new Set(ids);
  if (!selected.size) throw Error('Choose at least one fixture.');
  if (selected.size !== ids.length) throw Error('Choose each fixture only once.');
  const original = p.hung ?? [];
  let hung = original.filter((id) => !selected.has(id));
  const edits = new Map<string, (f: Fixture) => Fixture>();
  if (mode !== 'detach') {
    for (const other of s.set!) {
      if (other !== p && other.hung?.some((id) => selected.has(id)))
        throw Error('Detach fixtures from ' + other.name + ' first.');
    }
    if (mode === 'line') {
      if (!Number.isFinite(inset) || inset < 0 || (ids.length > 1 && inset >= p.width / 2))
        throw Error('Leave space between the two end insets.');
      if (!Number.isFinite(drop) || drop < 0) throw Error('Enter a non-negative drop in metres.');
      const place = transform(p, [p.x, p.y, p.z]);
      const span = p.width - 2 * inset;
      ids.forEach((id, i) => {
        const x = ids.length === 1 ? 0 : span * (i / (ids.length - 1) - 0.5);
        edits.set(id, (f) => position(f, s.venue, place(x, -drop, 0)));
      });
      hung.push(...ids);
    } else if (mode === 'link') {
      hung = Array.from(new Set([...original, ...ids]));
      for (const id of ids) edits.set(id, (f) => f);
    } else throw Error('Choose link, line or detach.');
  }
  if (mode === 'detach') {
    const attached = new Set(s.fixtures.filter((f) => f.mvr?.rigging).map((f) => f.id));
    for (const id of original) if (selected.has(id) && attached.has(id))
      edits.set(id, (f) => withRigging(f));
  }
  let set = s.set!;
  if (original.length !== hung.length || hung.some((id, i) => original[i] !== id)) {
    set = set.slice();
    const next = { ...p };
    if (hung.length) next.hung = hung;
    else delete next.hung;
    set[index] = next;
  }
  return editRig(s, set, edits);
}
