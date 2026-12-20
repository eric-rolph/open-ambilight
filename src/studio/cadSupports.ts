import type { Fixture, RigFrame, Show } from './model';
import type { MvrStudy } from './mvrScene';
import { localPieceId, scenicPieceId } from './mvrHangs';
import { stableUuid } from './mvr';

type Rig = NonNullable<MvrStudy['rig']>;
export type SupportNote = { row: number; text: string };
export type SupportChange = { id: string; from?: number; to?: number };

type Mount = { key: string | null; label: string; piece?: number; problem?: string; frames?: RigFrame[] };
const free: Mount = { key: null, label: 'No support' };

export function sameFrame(a: RigFrame, b: RigFrame) {
  return a.uuid === b.uuid && a.kind === b.kind &&
    (a.kind !== 'GroupObject' || a.name === b.name) &&
    a.world.every((v, i) => Math.abs(v - b.world[i]) < (i < 9 ? 1e-8 : 1e-6));
}

export function sameSupport(a: Mount, b: Mount) {
  if (a.key !== b.key) return false;
  const x = a.frames, y = b.frames;
  // Even a direct public attachment adds an explicit pivot and basis.
  if (!x || !y) return x === y;
  return x.length === y.length && x.every((f, i) => sameFrame(f, y[i]));
}

/** Distinguish equal labels and compensated changes with zero fixture motion. */
export function describeMount(mount: Mount) {
  if (!mount.frames) return mount.label + ' · Studio link';
  const tuple = (values: number[]) => values.map((v) => Number(v.toFixed(9))).join(', ');
  return mount.frames.map((frame) => {
    const name = frame.kind === 'GroupObject' ? frame.name : mount.label;
    return (name || frame.kind) + ' · ' + frame.uuid.slice(0, 8) + ' · XYZ ' +
      tuple(frame.world.slice(9)) + ' mm · Basis ' + tuple(frame.world.slice(0, 9));
  }).join(' / ');
}

export function withRigging(f: Fixture, frames?: RigFrame[]): Fixture {
  if (!frames && !f.mvr?.rigging) return f;
  const mvr: NonNullable<Fixture['mvr']> = f.mvr?.sourceId === f.id ? { ...f.mvr } : { sourceId: f.id };
  if (f.mvr?.basis) mvr.basis = [...f.mvr.basis];
  if (frames) mvr.rigging = frames.map((frame) => ({ ...frame, world: frame.world.slice() }));
  else delete mvr.rigging;
  return { ...f, mvr };
}

export function activeFrames(f: Fixture, owner: string | null) {
  const path = f.mvr?.sourceId === f.id && f.mvr.rigging;
  return path && path.some((p) => p.kind !== 'GroupObject' && p.uuid === owner) ? path : undefined;
}

/** A layer or group is a coordinate frame, not evidence of fixture ownership.
 * Never use a familiar name, world position, or a more distant ancestor to
 * guess the identity of an unknown support. */
export function supportIndex(show: Pick<Show, 'set'> & Partial<Pick<Show, 'fixtures'>>) {
  const fixtures = new Map(show.fixtures?.map((f) => [f.id, f]));
  const aliases = new Map<string, number | null>();
  const members = new Map<string, number>();
  const pieces = show.set ?? [];
  const names = new Set<string>(),
    repeat = new Set<string>();
  const targets = pieces.map((p, i) => {
    const key = scenicPieceId(p.id);
    const alias = (id: string) => aliases.set(id, aliases.has(id) ? null : i);
    alias(key);
    if (p.id.startsWith('mvr-') && key !== localPieceId(p.id)) alias(localPieceId(p.id));
    if (names.has(p.name)) repeat.add(p.name);
    names.add(p.name);
    for (const id of p.hung ?? []) members.set(id, i);
    return key;
  });
  const protectedRows = new Set<string>();
  for (const f of fixtures.values()) {
    const i = members.get(f.id);
    if (i !== undefined && activeFrames(f, targets[i])) protectedRows.add(stableUuid(f.id).toLowerCase());
  }
  function local(i: number | undefined): Mount {
    if (i === undefined) return free;
    const p = pieces[i];
    return {
      key: targets[i],
      piece: i,
      label: p.name + (repeat.has(p.name) ? ' · set ' + (i + 1) : ''),
      problem:
        p.fixtureId !== undefined ? 'This piece follows a fixture. Anchor it to the venue first.' : undefined,
    };
  }
  function drawing(
    rig: Pick<Rig, 'cadParents' | 'deliveredHangs' | 'rigging'>,
    index: number,
    uuid: string,
    localUuid = uuid,
  ): Mount | undefined {
    const parents = rig.cadParents?.[index] ?? [];
    const parent = parents.findLast((p) => p.kind === 'Truss' || p.kind === 'SceneObject');
    const key = parent ? parent.uuid : rig.deliveredHangs?.[uuid];
    if (key === null) return free;
    if (key === undefined && !parent) return;
    const piece = key ? aliases.get(key) : undefined;
    if (typeof piece === 'number') {
      const mount = local(piece);
      const frames = rig.rigging?.[index];
      if (frames && key === mount.key) mount.frames = frames;
      else if (parent && !mount.problem && protectedRows.has(localUuid)) {
        mount.problem = 'Cannot verify the public support hierarchy. Keep the existing frames and review group IDs.';
      }
      return mount;
    }
    const label = parent?.name || parent?.kind || 'Support';
    return {
      key: key ?? '',
      label: label + (key ? ' · ' + key.slice(0, 8) : ''),
      problem:
        !key || piece === null ? 'Missing or ambiguous support ID.' : 'No matching set piece in Studio.',
    };
  }
  function current(id: string) {
    const mount = local(members.get(id));
    const fixture = fixtures.get(id);
    if (fixture && mount.key) mount.frames = activeFrames(fixture, mount.key);
    return mount;
  }
  return { current, drawing };
}

// Rebuild affected lists once, removing every departure before adding
// arrivals. A swap never has two owners, and the fixture world poses and
// ordering of unrelated members stay untouched.
export function rehang(show: Show, changes: SupportChange[]) {
  if (!changes.length) return;
  const leave = new Set(changes.map((c) => c.id));
  const add = new Map<number, string[]>();
  for (const { id, to } of changes)
    if (to !== undefined) {
      if (!add.has(to)) add.set(to, []);
      add.get(to)!.push(id);
    }
  show.set = show.set!.map((p, i) => {
    const incoming = add.get(i);
    if (!incoming && !p.hung?.some((id) => leave.has(id))) return p;
    const hung = [...(p.hung ?? []).filter((id) => !leave.has(id)), ...(incoming ?? [])];
    const copy = { ...p };
    if (hung.length) copy.hung = hung;
    else delete copy.hung;
    return copy;
  });
}
