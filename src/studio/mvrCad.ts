import { children, readMvrDocument, rollBasis, stableUuid } from './mvr';
import { mvrProfileSets } from './mvrProfiles';
import { plotProfiles } from './portablePlot';
import { patchProfile, pastPlanning } from './patchProfile';
import { buildPatch } from './patch';
import { positionUpdate } from './mvrPositions';
import { validateShow, type Show, type Fixture } from './model';
import type { MvrStudy } from './mvrScene';
import { reconcileChoreography } from './mvrCadChoreography';

export type CadRig = Pick<Show, 'fixtures' | 'venue'>;
/** A CAD package may rewrite the archive name, the layer, group and numeric
 * labels while retaining the fixture UUID and the entire linked profile. We
 * only reconcile a complete set of proven Studio modes. Strict MVR parsing
 * must have succeeded before this extra check is attempted. */
export function matchesCadRig(
  bytes: Uint8Array,
  doc: ReturnType<typeof readMvrDocument>,
  current: CadRig,
  original = false,
): boolean {
  if (
    !!doc.studio !== original ||
    !current.fixtures.length ||
    doc.fixtureCount !== current.fixtures.length ||
    doc.objects.length !== doc.fixtureCount ||
    doc.fixtures.length !== doc.fixtureCount
  )
    return false;
  try {
    const links = plotProfiles(current.fixtures).links;
    const byId = new Map(
      current.fixtures.map((f, i) => [stableUuid(f.id).toLowerCase(), { f, profile: links[i] }]),
    );
    if (byId.size !== doc.fixtureCount) return false;
    const specs = doc.objects.map(({ node }) => children(node, 'GDTFSpec')[0]?.textContent?.trim() ?? '');
    const resolve = mvrProfileSets(bytes, new Set(specs));
    const verified = new Map<string, string>();
    const previous = new Map<string, ReturnType<typeof patchProfile>[]>();
    for (const [i, { node, breakCount }] of doc.objects.entries()) {
      const uuid = node.getAttribute('uuid')?.toLowerCase();
      const spec = specs[i];
      const mode = children(node, 'GDTFMode')[0]?.textContent?.trim();
      const id = original ? stableUuid(doc.fixtures[i].id) : doc.fixtures[i].id;
      const addr = doc.objects[i].address?.textContent?.trim();
      if (!uuid || !spec || breakCount !== 1 || !addr || addr === '0' || uuid !== id.toLowerCase())
        return false;
      const entry = byId.get(uuid);
      if (!entry || mode !== entry.profile.mode) return false;
      const { profile, f } = entry;
      byId.delete(uuid);
      if (!verified.has(spec)) {
        if (!resolve.matches(spec, profile.bytes)) {
          // Earlier deliveries can retain a previous writer's entire profile,
          // even after a CAD program changes its filename.
          if (!previous.has(profile.file))
            previous.set(
              profile.file,
              pastPlanning.map((version) => patchProfile(f, version)),
            );
          if (
            !previous.get(profile.file)!.some((old) => mode === old.mode && resolve.matches(spec, old.bytes))
          )
            return false;
        }
        verified.set(spec, profile.file);
      }
      if (verified.get(spec) !== profile.file) return false;
    }
    return byId.size === 0;
  } catch {
    // Unknown assignments still use the ordinary external import review.
    return false;
  }
}
export const cadFields = {
  xyz: 'Position',
  axes: 'Orientation',
  name: 'Name',
  patch: 'DMX address',
} as const;
export type CadField = keyof typeof cadFields;
export type CadChoice = 'studio' | 'returned';
export type CadOptions = Record<CadField, boolean> & {
  excluded?: ReadonlySet<number>;
  base?: MvrStudy;
  decisions?: ReadonlyMap<string, CadChoice>;
  reaim?: boolean;
};
export const defaultCad: CadOptions = { xyz: true, axes: true, name: false, patch: false };
export type CadChange = {
  row: number;
  fixture: string;
  field: CadField;
  before: string;
  after: string;
  summary?: string;
  base?: string;
  branch?: CadChoice | 'conflict';
  selected: boolean;
  unresolved: boolean;
};
type Revision = NonNullable<MvrStudy['rig']>;
const address = (f: Fixture) => f.dmxUniverse + '.' + f.dmxChannel;
const sourceId = (f: Fixture) => stableUuid(f.id).toLowerCase();
const vector = (v: number[], precision = 3) => v.map((x) => Number(x.toFixed(precision))).join(', ');

function publicRows(rig: Revision) {
  // An intact Studio export restores private IDs and may carry a different
  // historic sourceId. Only the public UUID links the two drawings.
  return rig.cadBase
    ? rig.fixtures.map((f) => ({ ...f, id: sourceId(f), mvr: f.mvr && { ...f.mvr, sourceId: sourceId(f) } }))
    : rig.fixtures;
}

function originalRows(show: Show, data: MvrStudy) {
  const { rig } = data;
  if (
    !rig ||
    (!rig.cadBase && !rig.cadMatch) ||
    data.fixtureErrors.length ||
    data.floor !== (show.venue.mvrFloorMm ?? 0)
  )
    throw Error('Choose the original exported MVR with matching fixture UUIDs, profiles and deck origin.');
  const fixtures = publicRows(rig);
  const aligned = positionUpdate(show, { fixtures, venue: rig.venue }, true);
  if (aligned.ignored || aligned.unmatched) throw Error('The original fixture identities do not match.');
  const rows = new Map(fixtures.map((f) => [f.id.toLowerCase(), f]));
  return show.fixtures.map((f, i) => ({
    position: aligned.show.fixtures[i],
    row: rows.get(sourceId(f))!,
  }));
}

/** Plan changes in a single transaction. Position and roll are independent of
 * names and addresses. A readdressed unit must be re-enabled by the operator. */
export function applyCadRevision(show: Show, data: MvrStudy, options: CadOptions = defaultCad) {
  const rig: Revision | undefined = data.rig;
  if (
    !(rig?.cadMatch || rig?.cadBase) ||
    data.fixtureErrors.length ||
    rig.fixtures.length !== show.fixtures.length
  )
    throw Error('CAD revision requires the same fixture UUIDs and unchanged Studio GDTF profiles.');
  const incomingRows = publicRows(rig);
  const refs = new Map(incomingRows.map((f) => [f.id.toLowerCase(), f]));
  if (refs.size !== show.fixtures.length) throw Error('Duplicate fixture in the returned plot.');
  if ((show.venue.mvrFloorMm ?? 0) !== data.floor)
    throw Error('The source and current deck heights differ. Align the original plot before merging.');
  const revision = positionUpdate(show, { fixtures: incomingRows, venue: rig.venue }, true);
  if (revision.unmatched || revision.ignored)
    throw Error('The fixture identities have changed. Reopen the correct show.');
  const differences: CadChange[] = [];
  const baseline = options.base && originalRows(show, options.base);
  let changed = 0;
  const { width, height, depth } = show.venue;
  const point = (f: Fixture) =>
    vector([
      (f.x - 0.5) * width * 1000,
      (f.depth - 0.5) * depth * 1000,
      (1 - f.y) * height * 1000 + data.floor,
    ]) + ' mm';
  const fixtures = show.fixtures.map((f, i) => {
    let edit = f;
    const incoming = refs.get(sourceId(f));
    if (!incoming) throw Error('No match for ' + f.name + '.');
    const move = revision.show.fixtures[i];
    const original = baseline?.[i];
    const offer = (
      field: CadField,
      before: string,
      after: string,
      base?: string,
      summary?: string,
      localSame = base === before,
      returnSame = base === after,
    ) => {
      const branch =
        base === undefined ? undefined : localSame ? 'returned' : returnSame ? 'studio' : 'conflict';
      const decision = options.decisions?.get(i + '/' + field);
      const permitted = options[field] && !options.excluded?.has(i);
      const unresolved = permitted && branch === 'conflict' && !decision;
      const selected = permitted && (decision ?? branch ?? 'returned') === 'returned';
      differences.push({
        row: i,
        fixture: f.name,
        field,
        before,
        after,
        summary,
        base,
        branch,
        selected,
        unresolved,
      });
      return selected;
    };
    if (move !== f) {
      const offsets = [(move.x - f.x) * width, (move.depth - f.depth) * depth, (f.y - move.y) * height];
      const delta = offsets.flatMap((d, axis) => {
        const mm = Number((d * 1000).toFixed(3));
        return mm ? ['XYZ'[axis] + ' ' + (mm > 0 ? '+' : '') + mm + ' mm'] : [];
      });
      const same = (other: Fixture) =>
        !!original &&
        Math.abs(original.position.x - other.x) * width <= 1e-9 &&
        Math.abs(original.position.depth - other.depth) * depth <= 1e-9 &&
        Math.abs(original.position.y - other.y) * height <= 1e-9;
      if (
        offer(
          'xyz',
          point(f),
          point(move),
          original && point(original.position),
          delta.join(' · '),
          same(f),
          same(move),
        )
      )
        edit = move;
    }
    const was = rollBasis(f.rotation, f.mvr?.basis);
    const now = rollBasis(incoming.rotation, incoming.mvr?.basis);
    if (now.some((v, j) => Math.abs(v - was[j]) > 1e-6)) {
      const describe = (v: number[]) => [0, 3, 6].map((k) => vector(v.slice(k, k + 3), 6)).join(' / ');
      const roll = rollBasis(incoming.rotation, was);
      const degrees = (n: number) => Number(n.toFixed(3)) + '°';
      const label = now.every((v, j) => Math.abs(v - roll[j]) <= 1e-6)
        ? 'Roll ' + degrees(f.rotation) + ' → ' + degrees(incoming.rotation)
        : '3D mount orientation';
      const prior = original && rollBasis(original.row.rotation, original.row.mvr?.basis);
      const same = (axes: number[]) => prior?.every((v, j) => Math.abs(v - axes[j]) <= 1e-6);
      if (
        offer('axes', describe(was), describe(now), prior && describe(prior), label, same(was), same(now))
      ) {
        edit = {
          ...edit,
          rotation: incoming.rotation,
          mvr: { ...(f.mvr?.sourceId === f.id ? f.mvr : {}), sourceId: f.id, basis: now },
        };
      }
    }
    if (f.name !== incoming.name && offer('name', f.name, incoming.name, original?.row.name))
      edit = { ...edit, name: incoming.name };
    if (
      address(f) !== address(incoming) &&
      offer('patch', address(f), address(incoming), original && address(original.row))
    )
      edit = { ...edit, dmxUniverse: incoming.dmxUniverse, dmxChannel: incoming.dmxChannel, enabled: false };
    if (edit !== f) changed++;
    return edit;
  });
  if (changed) {
    const patch = buildPatch(fixtures);
    if (!patch.valid)
      throw Error(patch.errors[0] || 'Resolve address conflicts before applying this revision.');
  }
  const unresolved = differences.filter((d) => d.unresolved).length;
  const { next, impact } = reconcileChoreography(show, fixtures, differences, !!options.reaim);
  const result = changed ? validateShow(next) : show;
  return { ...revision, show: result, changed, differences, unresolved, impact };
}
