import { validFocusId, type Show } from './model';
import type { MvrStudy } from './mvrScene';
import { scenicPieceId } from './portablePlot';

type Rig = NonNullable<MvrStudy['rig']>;
export type SupportNote = { row: number; text: string };
export type SupportChange = { id: string; from?: number; to?: number };

type Mount = { key: string | null; label: string; piece?: number; problem?: string };
const free: Mount = { key: null, label: 'No support' };

/** A layer or group is a coordinate frame, not evidence of fixture ownership.
 * Never use a familiar name, world position, or a more distant ancestor to
 * guess the identity of an unknown support. */
export function supportIndex(show: Pick<Show, 'set'>) {
  const aliases = new Map<string, number | null>();
  const members = new Map<string, number>();
  const pieces = show.set ?? [];
  const names = new Set<string>(),
    repeat = new Set<string>();
  const targets = pieces.map((p, i) => {
    const key = scenicPieceId(p.id);
    const alias = (id: string) => aliases.set(id, aliases.has(id) ? null : i);
    alias(key);
    if (p.id.startsWith('mvr-') && validFocusId(p.id.slice(4))) alias(p.id.slice(4).toLowerCase());
    if (names.has(p.name)) repeat.add(p.name);
    names.add(p.name);
    for (const id of p.hung ?? []) members.set(id, i);
    return key;
  });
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
    rig: Pick<Rig, 'cadParents' | 'deliveredHangs'>,
    index: number,
    uuid: string,
  ): Mount | undefined {
    const parents = rig.cadParents?.[index] ?? [];
    const parent = parents.findLast((p) => p.kind === 'Truss' || p.kind === 'SceneObject');
    const key = parent ? parent.uuid : rig.deliveredHangs?.[uuid];
    if (key === null) return free;
    if (key === undefined && !parent) return;
    const piece = key ? aliases.get(key) : undefined;
    if (typeof piece === 'number') return local(piece);
    const label = parent?.name || parent?.kind || 'Support';
    return {
      key: key ?? '',
      label: label + (key ? ' · ' + key.slice(0, 8) : ''),
      problem:
        !key || piece === null ? 'Missing or ambiguous support ID.' : 'No matching set piece in Studio.',
    };
  }
  return { current: (id: string) => local(members.get(id)), drawing };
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
