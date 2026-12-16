import { stableUuid } from './mvr';
import type { Show } from './model';
import type { CadLink } from './mvrCadLinks';
import type { MvrStudy } from './mvrScene';
import { fixtureImpacts } from './cadFixtureImpact';

export type PairPick = number | 'skip' | 'add';
export type PairingDecisions = {
  /** Incoming index to Studio index. Skipping never deletes a local fixture. */
  picks: Map<number, PairPick>;
  /** A template supplies a verified profile, never a Studio identity or its programming. */
  templates?: Map<number, number>;
  /** Optional link to an existing venue-relative Studio support, at the returned position. */
  supports?: Map<number, number>;
  /** Only explicitly selected local rows whose UUID is absent from the return. */
  retire?: Set<number>;
  /** Additional operator decision when a missing unit changed locally. */
  discard?: Set<number>;
  retain: boolean;
};

type Option = { local: number; mode?: string };
export type PairException = {
  incoming: number;
  owner?: number;
  candidates: Option[];
  choice?: PairPick;
  canAdd: boolean;
  reason?: string;
};

export function pairingAvailable(show: Show, study: MvrStudy) {
  const rig = study.rig;
  if (!rig?.cadLinks?.length || rig.cadMatch || rig.cadBase || study.fixtureErrors.length) return;
  if (rig.cadLinks.length !== rig.fixtures.length) return;
  const ids = new Set(show.fixtures.map((f) => stableUuid(f.id).toLowerCase()));
  if (ids.size !== show.fixtures.length) return;
  const related = rig.cadLinks.some((l) => ids.has(l.uuid));
  // An external console may preserve every UUID without using Studio
  // planning profiles. Leave the ordinary rig and XYZ tools available
  // without steering the operator into an impossible pairing exercise.
  const reserved = new Set(rig.cadLinks.map((l) => l.uuid));
  const local = new Map([...ids].map((id, i) => [id, i]));
  const publicIds = [...ids];
  const possible = rig.cadLinks.some((l) => {
    if (l.reason) return false;
    const owner = local.get(l.uuid);
    const available = (i: number) => (owner === undefined ? !reserved.has(publicIds[i]) : i === owner);
    return (
      (owner === undefined && l.compatible.length > 0) ||
      l.compatible.some(available) ||
      l.alternatives.some((c) => available(c.row))
    );
  });
  return possible ? { related } : undefined;
}

/** Exact UUIDs are reserved even if their mode needs review. A familiar name,
 * address, order or nearby XYZ is never sufficient to bind a different UUID. */
export function reviewPairs(show: Show, study: MvrStudy, decisions: PairingDecisions) {
  const rig = study.rig;
  const links = rig?.cadLinks;
  if (!rig || !links || !pairingAvailable(show, study))
    throw Error('The returned fixture identities are unavailable. Reopen the drawing.');
  const ids = new Map(show.fixtures.map((f, i) => [stableUuid(f.id).toLowerCase(), i]));
  const publicIds = [...ids.keys()];
  const counts = new Map<string, number>();
  for (const l of links) counts.set(l.uuid, (counts.get(l.uuid) ?? 0) + 1);
  const paired = new Map<number, number>();
  const needs = new Map<string, string>();
  const additions = new Map<number, number>();
  const exceptions: PairException[] = [];
  const used = new Set<number>();
  let pending = 0,
    skipped = 0,
    manual = 0;
  // The worker shares profile evidence across rows of the same type. Preserve
  // this sharing when thousands of matching fixtures have regenerated IDs.
  type Candidates = { list: Option[]; byRow: Map<number, Option> };
  const unowned = new Map<number[], Map<CadLink['alternatives'], Candidates>>();
  const verified = new Map<number[], Set<number>>();
  function collect(link: CadLink, owner?: number): Candidates {
    const cached = owner === undefined ? unowned.get(link.compatible)?.get(link.alternatives) : undefined;
    if (cached) return cached;
    const options = new Map<number, Option>();
    const ambiguous = new Set<number>();
    const add = (local: number, mode?: string) => {
      if (owner !== undefined ? local !== owner : !publicIds[local] || counts.has(publicIds[local])) return;
      if (options.has(local)) ambiguous.add(local);
      else options.set(local, { local, mode });
    };
    for (const local of link.compatible) add(local);
    for (const entry of link.alternatives) add(entry.row, entry.key);
    for (const duplicate of ambiguous) options.delete(duplicate);
    const value = { list: [...options.values()], byRow: options };
    if (owner === undefined) {
      if (!unowned.has(link.compatible)) unowned.set(link.compatible, new Map());
      unowned.get(link.compatible)!.set(link.alternatives, value);
    }
    return value;
  }
  for (const [i, link] of links.entries()) {
    const owner = ids.get(link.uuid);
    const reason = counts.get(link.uuid) !== 1 ? 'Multiple rows share this fixture identity.' : link.reason;
    if (!verified.has(link.compatible)) verified.set(link.compatible, new Set(link.compatible));
    if (!reason && owner !== undefined && verified.get(link.compatible)!.has(owner)) {
      paired.set(owner, i);
      continue;
    }
    const matches = !reason && collect(link, owner);
    const candidates = matches ? matches.list : [];
    const choice = decisions.picks.get(i);
    const canAdd = !reason && owner === undefined && link.compatible.length > 0;
    const issue =
      reason ||
      (!candidates.length && !canAdd
        ? 'No available Studio fixture has a verified equivalent profile.'
        : undefined);
    exceptions.push({ incoming: i, owner, candidates, choice, reason: issue, canAdd });
    if (choice === undefined) {
      pending++;
      continue;
    }
    used.add(i);
    if (choice === 'add') {
      const template = decisions.templates?.get(i);
      if (!canAdd) throw Error('Only a new fixture ID with a verified Studio profile can be added.');
      if (template === undefined) pending++;
      else if (!verified.get(link.compatible)!.has(template) || !show.fixtures[template])
        throw Error('Choose a verified profile for the new fixture.');
      else additions.set(i, template);
      continue;
    }
    if (choice === 'skip') {
      skipped++;
      continue;
    }
    const option = matches && matches.byRow.get(choice);
    if (!option || paired.has(choice))
      throw Error('Select a different, verified Studio fixture for each incoming unit.');
    paired.set(choice, i);
    manual++;
    if (option.mode) needs.set(show.fixtures[choice].id, option.mode);
  }
  if (decisions.picks.size !== used.size || (decisions.templates?.size ?? 0) !== additions.size)
    throw Error('The pairing decisions belong to a different revision.');
  const supports = new Map<number, number[]>();
  for (const [incoming, index] of decisions.supports ?? []) {
    const piece = show.set?.[index];
    if (!additions.has(incoming) || !Number.isInteger(index) || !piece || piece.fixtureId !== undefined)
      throw Error('Select a venue support for a new fixture with a verified profile.');
    if (!supports.has(index)) supports.set(index, []);
    supports.get(index)!.push(incoming);
  }
  for (const list of supports.values()) list.sort((a, b) => a - b);
  const retained = show.fixtures.flatMap((_, i) => (paired.has(i) ? [] : [i]));
  const retire = new Set(decisions.retire);
  for (const index of decisions.discard ?? [])
    if (!retire.has(index)) throw Error('Discard applies only to the selected removals.');
  const missing = new Set(retained.filter((i) => !counts.has(publicIds[i])));
  const impacts = fixtureImpacts(show, new Set(retained.map((i) => show.fixtures[i].id)));
  const canRetire = new Set(
    [...missing].filter(
      (i) => !(impacts.get(show.fixtures[i].id) ?? []).some((ref) => ref.release !== 'hung'),
    ),
  );
  for (const i of retire) {
    if (!missing.has(i)) throw Error('Only an unmatched fixture missing from this drawing can be removed.');
    if (!canRetire.has(i))
      throw Error(
        show.fixtures[i].name + ' has stored references. Keep it or pair a compatible replacement.',
      );
  }
  const blocked = pending
    ? 'Resolve each incoming fixture or set it aside before continuing.'
    : !paired.size && !additions.size
      ? 'Pair or add at least one verified fixture to review this drawing.'
      : retained.length > retire.size && !decisions.retain
        ? 'Confirm the Studio fixtures to keep before applying this revision.'
        : '';
  return {
    paired,
    needs,
    exceptions,
    retained,
    manual,
    pending,
    skipped,
    blocked,
    additions,
    retire,
    missing,
    canRetire,
    impacts,
    supports,
  };
}

export type PairReview = ReturnType<typeof reviewPairs>;

export function pairedRows(show: Show, study: MvrStudy, decisions: PairingDecisions) {
  const report = reviewPairs(show, study, decisions);
  if (report.blocked) throw Error(report.blocked);
  const fixtures = [...report.paired].map(([local, incoming]) => {
    const f = study.rig!.fixtures[incoming];
    const id = stableUuid(show.fixtures[local].id).toLowerCase();
    // Only the temporary comparison copy uses Studio's public identity.
    // Never trust a stale sourceId or alter either party's saved document.
    return {
      ...f,
      id,
      mvr: f.mvr?.sourceId === f.id ? { ...f.mvr, sourceId: id } : undefined,
    };
  });
  return { fixtures, report };
}
