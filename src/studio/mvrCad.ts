import { children, readMvrDocument, rollBasis, stableUuid } from './mvr';
import { mvrProfileSets } from './mvrProfiles';
import { checkPlotIds, fitsPlotAddress, plotProfiles } from './portablePlot';
import { patchProfile, pastPlanning } from './patchProfile';
import { buildPatch } from './patch';
import { positionUpdate } from './mvrPositions';
import { validFocusId, validateShow, type Show, type Fixture } from './model';
import { fixtureImpacts } from './cadFixtureImpact';
import { hang } from './hanging';
import { describeMount, supportIndex, rehang, sameSupport, withRigging, type SupportChange, type SupportNote } from './cadSupports';
import { serializeTourShow } from './tourShow';
import type { MvrStudy } from './mvrScene';
import { pairedRows, type PairingDecisions } from './cadPairing';
import { adoptPlotFocus, plotFocusConflict, plotFocusEqual, plotFocusLabel } from './cadPlotFocus';
import { cadCandidate, readdressTransfers } from './cadReplacements';
import { factory } from './patchCommands';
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
  plotFocus: 'Plot focus',
  hang: 'Support',
} as const;
export type CadField = keyof typeof cadFields;
export type CadChoice = 'studio' | 'returned';
export type CadOptions = Record<Exclude<CadField, 'plotFocus' | 'hang'>, boolean> & {
  hang?: boolean;
  plotFocus?: boolean;
  excluded?: ReadonlySet<number>;
  base?: MvrStudy;
  decisions?: ReadonlyMap<string, CadChoice>;
  reaim?: boolean;
  pairing?: PairingDecisions;
};
export const defaultCad: CadOptions = {
  xyz: true,
  axes: true,
  name: false,
  patch: false,
  plotFocus: false,
  hang: false,
};
export type CadChange = {
  row: number;
  fixture: string;
  field: CadField;
  before: string;
  after: string;
  summary?: string;
  path?: string[];
  basePath?: string[];
  base?: string;
  branch?: CadChoice | 'conflict' | 'unknown';
  support?: SupportChange;
  selected: boolean;
  unresolved: boolean;
};
// Preserve the field list for a rejected combination. The UI must still be
// able to select a returned address when the new mode cannot fit at the old one.
export class CadPatchError extends Error {
  constructor(
    message: string,
    readonly differences: CadChange[],
  ) {
    super(message);
  }
}

type Revision = NonNullable<MvrStudy['rig']>;

// A verified planning profile describes a model, not a physical unit. Never
// inherit a donor's survey, calibration, focus, accessories, circuit or feed.
function newMounts(show: Show, rig: Revision, additions?: Map<number, number>): Fixture[] {
  if (!additions?.size) return [];
  const units: Fixture[] = [];
  for (const [incoming, template] of additions) {
    const f = rig.fixtures[incoming];
    const id = rig.cadLinks![incoming].uuid;
    if (!validFocusId(id) || stableUuid(f.id).toLowerCase() !== id)
      throw Error('Check the permanent fixture ID before adding ' + f.name + '.');
    const t = show.fixtures[template];
    units.push({
      id,
      name: f.name,
      enabled: false,
      outputTarget: 'primary',
      dmxUniverse: f.dmxUniverse,
      dmxChannel: f.dmxChannel,
      x: f.x,
      y: f.y,
      depth: f.depth,
      rotation: f.rotation,
      ...(f.mvr?.sourceId === f.id ? { mvr: { ...structuredClone(f.mvr), sourceId: id } } : {}),
      kind: t.kind,
      group: t.group,
      width: t.width,
      height: t.height,
      ledCount: t.ledCount,
      profile: t.profile,
      optic: t.optic,
      personality: structuredClone(t.personality),
      watts: t.watts,
      pan: 0,
      tilt: 0,
      circuit: '',
      cable: 0,
      focus: '',
    });
  }
  const ids = new Set(units.map((f) => f.id));
  for (const refs of fixtureImpacts(show, ids).values())
    if (refs.length) throw Error('An incoming UUID already has stored instructions. Review the patch first.');
  const mapped = positionUpdate({ ...show, fixtures: units }, { fixtures: units, venue: rig.venue }, true);
  if (mapped.matched !== units.length) throw Error('Check the new fixture identities.');
  return mapped.show.fixtures;
}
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

export function deliveryEvidence(incoming: MvrStudy, original: MvrStudy) {
  const rig = incoming.rig;
  // A parent-only edit may leave the entire world-space lighting hash unchanged.
  if (
    rig?.hangRevision &&
    !rig.deliveredHangs &&
    original.rig?.deliveredHangs &&
    rig.hangRevision !== original.rig.hangRevision
  )
    return 'mismatch';
  // Fresh exports have their own identifier. Only an edited return still
  // carrying its delivery marker makes a claim about a specific ancestor.
  if (!rig?.deliveredPlot || rig.deliveredPlot === rig.currentPlot || !original.rig?.currentPlot)
    return 'unconfirmed';
  return rig.deliveredPlot === original.rig.currentPlot ? 'matched' : 'mismatch';
}

export function originalRows(show: Show, data: MvrStudy, incoming?: MvrStudy) {
  const { rig } = data;
  if (
    !rig ||
    (!rig.cadBase && !rig.cadMatch) ||
    data.fixtureErrors.length ||
    data.floor !== (show.venue.mvrFloorMm ?? 0)
  )
    throw Error('Choose the original exported MVR with matching fixture UUIDs, profiles and deck origin.');
  if (incoming && deliveryEvidence(incoming, data) === 'mismatch')
    throw Error(
      'This drawing has the right patch but a different lighting revision. Choose the original exported MVR sent for this return.',
    );
  const fixtures = publicRows(rig);
  const aligned = positionUpdate(show, { fixtures, venue: rig.venue }, true);
  if (aligned.ignored || aligned.unmatched || aligned.matched !== show.fixtures.length)
    throw Error('The original fixture identities do not match.');
  const supports = supportIndex(show);
  const rows = new Map(
    fixtures.map((f, index) => {
      const key = f.id.toLowerCase();
      return [key, { row: f, path: rig.cadPaths?.[index], mount: supports.drawing(rig, index, key) }];
    }),
  );
  return show.fixtures.map((f, i) => {
    const row = rows.get(sourceId(f))!;
    return {
      position: aligned.show.fixtures[i],
      ...row,
      localHangEdit: !!row.mount && !row.mount.problem && !sameSupport(row.mount, supports.current(f.id)),
    };
  });
}

/** A missing unit can have local fixture edits even when no cues address it.
 * Only compare Studio-specific settings when the base actually carries them. */
export function localMountEdits(
  f: Fixture,
  original: ReturnType<typeof originalRows>[number],
  native: boolean,
) {
  const baseline = original.row;
  const changed: string[] = [];
  if (original.localHangEdit) changed.push('support');
  if (f.name !== baseline.name) changed.push('name');
  if (f !== original.position) changed.push('position');
  const old = rollBasis(baseline.rotation, baseline.mvr?.basis);
  if (rollBasis(f.rotation, f.mvr?.basis).some((n, i) => Math.abs(n - old[i]) > 1e-6))
    changed.push('orientation');
  if (address(f) !== address(baseline)) changed.push('address');
  if (!plotFocusEqual(f, baseline)) changed.push('plot focus');
  if (native) {
    const groups: [string, (keyof Fixture)[]][] = [
      ['power or cable', ['watts', 'circuit', 'cable']],
      ['routing', ['enabled', 'outputTarget', 'pixelFeed']],
      ['group or body', ['group', 'kind', 'optic', 'width', 'height']],
      [
        'focus or optics',
        ['focus', 'pan', 'tilt', 'zoom', 'iris', 'frost', 'framing', 'focusDistance', 'gobo'],
      ],
      ['accessory', ['accessory']],
      ['calibration', ['panRate', 'tiltRate', 'settleSeconds', 'zoomRate', 'prismFit', 'bladeFit', 'photometry']],
    ];
    for (const [label, keys] of groups)
      if (keys.some((key) => JSON.stringify(f[key]) !== JSON.stringify(baseline[key]))) changed.push(label);
  }
  return changed;
}

/** Plan changes in a single transaction. Position and roll are independent of
 * names and addresses. A readdressed unit must be re-enabled by the operator. */
export function applyCadRevision(show: Show, data: MvrStudy, options: CadOptions = defaultCad) {
  const rig: Revision | undefined = data.rig;
  const strict = rig?.cadMatch || rig?.cadBase;
  if (
    !rig ||
    data.fixtureErrors.length ||
    (strict ? rig.fixtures.length !== show.fixtures.length : !options.pairing)
  )
    throw Error('CAD revision requires the same fixture UUIDs and unchanged Studio GDTF profiles.');
  if (!strict && !options.base) throw Error('Choose the original exported MVR before pairing a revised rig.');
  const baseline = options.base && originalRows(show, options.base, data);
  const partial = strict ? undefined : pairedRows(show, data, options.pairing!);
  const requiredModes = new Map(partial?.report.needs);
  for (const row of options.excluded ?? []) {
    const fixture = show.fixtures[row];
    if (fixture) requiredModes.delete(fixture.id);
  }
  const incomingRows = partial?.fixtures ?? publicRows(rig);
  const refs = new Map(incomingRows.map((f, index) => [f.id.toLowerCase(), { f, index }]));
  if (refs.size !== incomingRows.length) throw Error('Duplicate fixture in the returned plot.');
  if ((show.venue.mvrFloorMm ?? 0) !== data.floor)
    throw Error('The source and current deck heights differ. Align the original plot before merging.');
  const revision = positionUpdate(show, { fixtures: incomingRows, venue: rig.venue }, true);
  if (revision.unmatched !== (partial?.report.retained.length ?? 0) || revision.ignored)
    throw Error('The fixture identities have changed. Reopen the correct show.');
  const differences: CadChange[] = [];
  const supports = supportIndex(show);
  const hangEdits: SupportChange[] = [];
  const supportNotes: SupportNote[] = [];
  let changed = 0;
  const { width, height, depth } = show.venue;
  const point = (f: Fixture) =>
    vector([
      (f.x - 0.5) * width * 1000,
      (f.depth - 0.5) * depth * 1000,
      (1 - f.y) * height * 1000 + data.floor,
    ]) + ' mm';
  const revised = show.fixtures.map((f, i) => {
    let edit = f;
    const ref = refs.get(sourceId(f));
    if (!ref) {
      if (partial?.report.retained.includes(i)) return f;
      throw Error('No match for ' + f.name + '.');
    }
    const incoming = ref.f;
    const index = partial?.report.paired.get(i) ?? ref.index;
    const path = rig.cadPaths?.[index];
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
      support?: SupportChange,
    ) => {
      const branch =
        base === undefined
          ? support
            ? 'unknown'
            : undefined
          : localSame
            ? 'returned'
            : returnSame
              ? 'studio'
              : 'conflict';
      const decision = options.decisions?.get(i + '/' + field);
      const permitted = !!options[field] && !options.excluded?.has(i);
      const unresolved = permitted && (branch === 'conflict' || branch === 'unknown') && !decision;
      const selected = permitted && (decision ?? branch ?? 'returned') === 'returned';
      differences.push({
        row: i,
        fixture: f.name,
        field,
        before,
        after,
        summary,
        path,
        basePath: original?.path,
        support,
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
    if (
      !plotFocusEqual(f, incoming) &&
      offer(
        'plotFocus',
        plotFocusLabel(f),
        plotFocusLabel(incoming),
        original && plotFocusLabel(original.row),
        'Plot focus · ' +
          (incoming.mvr?.focusPoint?.name || (incoming.mvr?.focusPoint ? 'Unnamed' : 'Remove target')),
        !!original && plotFocusEqual(f, original.row),
        !!original && plotFocusEqual(incoming, original.row),
      )
    )
      edit = adoptPlotFocus(edit, incoming);
    if (f.name !== incoming.name && offer('name', f.name, incoming.name, original?.row.name))
      edit = { ...edit, name: incoming.name };
    if (
      address(f) !== address(incoming) &&
      offer('patch', address(f), address(incoming), original && address(original.row))
    )
      edit = { ...edit, dmxUniverse: incoming.dmxUniverse, dmxChannel: incoming.dmxChannel, enabled: false };
    const local = supports.current(f.id);
    const remote = supports.drawing(rig, index, sourceId(rig.fixtures[index]), sourceId(f));
    let linked = false;
    if (remote?.problem) {
      supportNotes.push({ row: i, text: remote.label + ' · ' + remote.problem });
    } else if (remote && !sameSupport(remote, local)) {
      const prior = original?.mount;
      const change = { id: f.id, from: local.piece, to: remote.piece };
      const sameOwner = local.key === remote.key;
      linked = offer(
        'hang',
        sameOwner ? describeMount(local) : local.label,
        sameOwner ? describeMount(remote) : remote.label,
        prior?.problem || !prior ? undefined : sameOwner ? describeMount(prior) : prior.label,
        sameOwner ? 'Support hierarchy or transform changed · ' + local.label : undefined,
        prior && sameSupport(prior, local),
        prior && sameSupport(prior, remote),
        change,
      );
      if (linked) {
        edit = withRigging(edit, remote.frames);
        hangEdits.push(change);
      }
    } else if (!remote && original?.mount?.piece !== undefined && original.path && original.path.length > 1) {
      supportNotes.push({ row: i, text: 'The drawing no longer identifies a support.' });
    }
    if (edit !== f || linked) changed++;
    return edit;
  });
  if (partial && baseline) {
    for (const i of partial.report.retire) {
      const fields = localMountEdits(show.fixtures[i], baseline[i], !!options.base!.rig?.cadBase);
      if (fields.length && !options.pairing?.discard?.has(i))
        throw new CadPatchError(
          show.fixtures[i].name +
            ' changed locally. Confirm removal of ' +
            fields.join(', ') +
            ' or keep it.',
          differences,
        );
    }
  }
  const added = newMounts(show, rig, partial?.report.additions);
  const removed = new Set([...(partial?.report.retire ?? [])].map((i) => show.fixtures[i].id));
  const fixtures = revised.filter((f) => !removed.has(f.id)).concat(added);
  if (added.length) checkPlotIds(added, show.set ?? []);
  const membership = new Set([...removed, ...added.map((f) => f.id)]);
  changed += membership.size;
  if (changed || requiredModes.size) {
    // Check capacity with the incoming mode's footprint. Its cue mappings and
    // calibrated controls still require the detached production review.
    const patch = buildPatch(
      requiredModes.size
        ? fixtures.map((f) => {
            const key = requiredModes.get(f.id);
            if (!key) return f;
            const p = factory.find((p) => p.catalog === key);
            if (!p) throw Error('The proposed mode is unavailable. Reopen the drawing.');
            return cadCandidate(f, p);
          })
        : fixtures,
    );
    if (!patch.valid) {
      const hint = differences.some((d) => d.field === 'patch')
        ? ' Review the DMX address selection for the proposed modes.'
        : ' Select a different mode or keep the Studio fixture.';
      throw new CadPatchError((patch.errors[0] || 'Resolve address conflicts.') + hint, differences);
    }
    const split = patch.rows.find((row) => !fitsPlotAddress(row));
    if (split)
      throw new CadPatchError(
        split.fixture.name +
          ' spans universes. Keep the Studio address or move the whole unit into one universe in CAD before redelivery.',
        differences,
      );
  }
  const unresolved = differences.filter((d) => d.unresolved).length;
  const { next, impact } = reconcileChoreography(show, fixtures, differences, !!options.reaim, membership);
  if (removed.size && show.set) {
    next.set = show.set.map((piece) => {
      if (!piece.hung?.some((id) => removed.has(id))) return piece;
      const hung = piece.hung.filter((id) => !removed.has(id));
      const edited = { ...piece };
      if (hung.length) edited.hung = hung;
      else delete edited.hung;
      return edited;
    });
  }
  for (const [piece, incoming] of partial?.report.supports ?? []) {
    const ids = incoming.map((i) => rig.cadLinks![i].uuid);
    next.set = hang(next, piece, ids, 'link').set;
    const routes = new Map(incoming.map((i) => {
      const uuid = rig.cadLinks![i].uuid;
      const mount = supports.drawing(rig, i, uuid);
      return [uuid, mount?.piece === piece ? mount.frames : undefined];
    }));
    next.fixtures = next.fixtures.map((f) => routes.has(f.id) ? withRigging(f, routes.get(f.id)) : f);
  }
  rehang(next, hangEdits.filter((edit) => edit.from !== edit.to));
  if ((hangEdits.length || added.length || differences.some((d) => d.selected && d.field === 'plotFocus')) &&
      next.fixtures.some((f) => f.mvr?.rigging)) {
    try {
      checkPlotIds(next.fixtures, next.set ?? []);
    } catch (error) {
      throw new CadPatchError(error instanceof Error ? error.message : 'Check shared CAD groups.', differences);
    }
  }
  const focusConflict =
    added.length || differences.some((d) => d.selected && d.field === 'plotFocus')
      ? plotFocusConflict(next)
      : undefined;
  const moved = !focusConflict && differences.some(d => d.selected && d.field === 'patch') &&
    readdressTransfers(show, next, requiredModes);
  const result = changed && !focusConflict ? validateShow(next) : show;
  if ((membership.size || hangEdits.length || moved) && result !== show && !requiredModes.size)
    serializeTourShow(result);
  return {
    ...revision,
    show: result,
    changed,
    differences,
    unresolved,
    impact,
    focusConflict,
    membership,
    added,
    removed,
    requiredModes,
    supportNotes,
    hangEdits,
  };
}
