import {
  groups,
  roles,
  validateRig,
  validateShow,
  type Cue,
  type Fixture,
  type Layer,
  type Show,
} from './model';
import { mapRig, type TourLink, type TourRules } from './tourMap';
import { protectRecipeClocks, remapDesk } from './deskRig';
import { routeTourPixels, type PixelReview } from './tourPixels';
import { reviewBalance } from './bundleBalance';
import type { BalanceZone } from './balance';
import { remapFixtureTiming } from './fixtureTimingRefs';
import { remapTake } from './executors';
import { serializeNative } from './fixtureStorage';
import { reviewMarks } from './markReports';
import { goboWheels, isWheel, matchingDetent, wheelNames } from './goboSlots';
import { attributeLabel, rowAttributes, trackingIssue } from './tracking';
import { laneBounds } from './timingDesk';
import { lanes, type Transition } from './transition';
import { leafLanes, partOwners } from './partClocks';

export interface TourResult {
  pixels?: PixelReview;
  show: Show;
  links: TourLink[];
  warnings: string[];
  lostFocus: number;
  emptyLayers: number;
  unassigned: string[];
}

const maxShowBytes = 16 * 1024 * 1024;
const encoder = new TextEncoder();
export class TourSizeError extends Error {}

/** Use the same UTF-8 size limit as Studio's single-show reader, including
 * the final exported title. Pretty-printing can add many MiB to large rigs. */
export function serializeTourShow(show: Show): string {
  const text = serializeNative(show);
  if (text.length > maxShowBytes || encoder.encode(text).length > maxShowBytes)
    throw new TourSizeError(
      'This file exceeds the 16 MiB show limit. Split the show, reduce fixture masks or save the Reference score separately.',
    );
  return text;
}

// The same one-to-many assignment may occur in every layer, playback and
// palette. Count its serialized IDs once, then sum by source fixture and role
// before allocating any expanded masks. This is a lower bound, so a transfer
// that fits the actual file limit is never rejected by the estimate.
function transferBudget(source: Show, destination: Show, links: TourLink[], selection: 'roles' | 'fixtures') {
  let room = maxShowBytes;
  const entryBytes = new Map<string, number>();
  for (const f of destination.fixtures) {
    room -= encoder.encode(JSON.stringify(f)).length;
    if (room < 0)
      throw new TourSizeError('Destination fixtures exceed 16 MiB. Choose a smaller rig or split the patch.');
    // The separator also accounts for one bracket on a single-element mask.
    entryBytes.set(f.id, encoder.encode(JSON.stringify(f.id)).length + 1);
  }
  const groups = new Map<Layer['target'], number>();
  const fixture = new Map<string, number>();
  for (const [i, link] of links.entries()) {
    const role = source.fixtures[i].group;
    const size = link.targets.reduce((n, id) => n + entryBytes.get(id)!, 0);
    fixture.set(link.source, size);
    groups.set(role, (groups.get(role) ?? 0) + size);
    groups.set('all', (groups.get('all') ?? 0) + size);
  }
  const sizeOf = (ids: string[]) => ids.reduce((n, id) => n + (fixture.get(id) ?? 0), 0);
  const reserve = (bytes: number) => {
    room -= bytes;
    if (room < 0)
      throw new TourSizeError(
        'Expanding fixture masks would exceed the 16 MiB show limit. ' +
          (selection === 'fixtures'
            ? 'Choose Follow destination groups for unmasked layers, pin fewer destinations or split the show.'
            : 'Explicit masks and shared groups still store individual IDs. Pin fewer destinations or split the show.'),
      );
  };
  for (const group of source.library ?? []) if (group.kind === 'group') reserve(sizeOf(group.values.mask!));
  const copies = new Map(links.map((link) => [link.source, link.targets.length]));
  const reserveTiming = (bytes: number, kind = 'Individual timing') => {
    room -= bytes;
    if (room < 0)
      throw new TourSizeError(
        kind + ' would exceed the 16 MiB show limit. Pin fewer destinations or split the show.',
      );
  };
  for (const cue of [...source.cues, ...(source.executors ?? []).flatMap((x) => x.steps)]) {
    // Charge expanded timing before cloning a long stack onto a large rig.
    // The row itself contains only ASCII field names, easings and numbers.
    for (const [id, row] of Object.entries(cue.transition?.individual ?? {})) {
      reserveTiming(fixture.get(id)! + copies.get(id)! * JSON.stringify(row).length);
    }
    for (const [id, mark] of Object.entries(cue.marks ?? {}))
      reserveTiming(
        fixture.get(id)! + copies.get(id)! * encoder.encode(JSON.stringify(mark)).length,
        'Marks',
      );
    for (const [id, row] of Object.entries(cue.tracking ?? {}))
      reserveTiming(fixture.get(id)! + copies.get(id)! * JSON.stringify(row).length, 'Cue tracking');
    for (const part of cue.transition?.parts ?? []) reserve(sizeOf(part.fixtures));
    for (const layer of cue.layers) {
      if (layer.mask !== undefined) reserve(sizeOf(layer.mask));
      else if (selection === 'fixtures') reserve(groups.get(layer.target) ?? 0);
    }
  }

  // Only charge poses that actually survive the mount/range checks.
  const reserveFocus = (id: string, poseBytes: number) => {
    room -= entryBytes.get(id)! + poseBytes;
    if (room < 0)
      throw new TourSizeError(
        'Stored positions would exceed the 16 MiB show limit. Clear stored angles, pin fewer destinations or split the show.',
      );
  };
  function reserveDerived(id: string, before: unknown, after: unknown) {
    const extra = before ? -JSON.stringify(before).length : entryBytes.get(id)!;
    reserveTiming(extra + JSON.stringify(after).length);
  }
  return { reserveFocus, reserveDerived };
}

// Permit an address or circuit change without assuming a re-hung or swapped
// fixture can use the old yoke angles. Labels do not establish identity.
function sameMount(a: Fixture, b: Fixture) {
  if (
    a.id !== b.id ||
    a.kind !== b.kind ||
    a.profile !== b.profile ||
    a.optic !== b.optic ||
    a.group !== b.group ||
    a.ledCount !== b.ledCount ||
    a.width !== b.width ||
    a.height !== b.height ||
    a.rotation !== b.rotation ||
    a.x !== b.x ||
    a.y !== b.y ||
    a.depth !== b.depth ||
    a.pan !== b.pan ||
    a.tilt !== b.tilt
  )
    return false;
  const x = a.personality,
    y = b.personality;
  if (!x || !y) return !x && !y;
  return (
    x.catalog === y.catalog &&
    x.manufacturer === y.manufacturer &&
    x.name === y.name &&
    x.mode === y.mode &&
    x.panRange === y.panRange &&
    x.tiltRange === y.tiltRange &&
    x.channels.length === y.channels.length &&
    x.channels.every((ch, i) => ch.role === y.channels[i].role &&
      JSON.stringify(ch.range) === JSON.stringify(y.channels[i].range))
  );
}

function mover(f: Fixture) {
  if (f.kind !== 'moving_head' || (!f.personality && f.profile !== 'head')) return false;
  const p = f.personality;
  return !p || (p.channels.some((c) => c.role === 'pan') && p.channels.some((c) => c.role === 'tilt'));
}

function members(fixtures: Fixture[]) {
  const map = new Map<Layer['target'], string[]>([['all', fixtures.map((f) => f.id)]]);
  for (const role of roles) map.set(role, []);
  for (const f of fixtures) map.get(f.group)!.push(f.id);
  return map;
}

// Keep the review useful on large shows without generating thousands of rows.
function findings() {
  let count = 0;
  const examples: string[] = [];
  return {
    get count() {
      return count;
    },
    add(where: string) {
      count++;
      if (examples.length < 3) examples.push(where);
    },
    report(warnings: string[], label: string) {
      if (count)
        warnings.push(
          label + ' (' + count + ') · ' + examples.join(' · ') + (count > examples.length ? ' …' : ''),
        );
    },
  };
}

/** Apply only the venue and rig from the destination. In roles mode unmasked
 * groups remain live queries, so they can include unassigned fixtures and
 * ignore per-fixture pins. Fixtures mode freezes the mapped source members. */
export function applyTour(
  source: Show,
  destination: Show,
  rules: TourRules,
  aim: 'same' | 'copy' | 'clear' = 'same',
  selection: 'roles' | 'fixtures' = 'roles',
): TourResult {
  if (!['same', 'copy', 'clear'].includes(aim) || !['roles', 'fixtures'].includes(selection))
    throw Error('Choose a focus and layer selection policy.');
  validateShow(source);
  if (!destination?.venue) throw Error('Choose a destination venue.');
  validateRig(destination.fixtures, destination.venue);
  const links: TourLink[] = structuredClone(mapRig(source.fixtures, destination.fixtures, rules));
  const { reserveFocus, reserveDerived } = transferBudget(source, destination, links, selection);
  const mapped = new Map(links.map((l) => [l.source, l.targets]));
  const donorsByTarget = new Map(links.flatMap((l) => l.targets.map((id) => [id, l.source] as const)));
  const assigned = new Set(links.flatMap((l) => l.targets));
  const show: Show = structuredClone({
    ...source,
    fixtures: destination.fixtures,
    venue: destination.venue,
    scenic: destination.scenic,
    set: destination.set,
  });
  if (destination.set === undefined) delete show.set;
  const src = new Map(source.fixtures.map((f) => [f.id, f]));
  const dst = new Map(show.fixtures.map((f) => [f.id, f]));
  const before = members(source.fixtures),
    after = members(show.fixtures);
  const unassigned = after.get('all')!.filter((id) => !assigned.has(id));
  const warnings: string[] = [];
  if (source.desk) {
    show.desk = structuredClone(remapDesk(source, show.fixtures, mapped));
    if (show.desk.groups.length)
      warnings.push('Programmer groups retain their stored grid coordinates and cell numbers. Review position, phase and timing on the destination rig.');
  }
  const pixels = routeTourPixels(source,show,links,rules,selection,warnings);
  const empty = findings(),
    disabled = findings(),
    merged = findings(),
    timingConflicts = findings(),
    timingLost = findings(),
    timingMembership = findings(),
    individualLost = findings(),
    individualDerived = findings(),
    partLost = findings(),
    markLost = findings(),
    trackingLost = findings(),
    incompatibleWheel = findings(),
    levelChanges = findings(),
    emptyGroups = findings(),
    partial = findings(),
    unresolved = findings(),
    missingHangs = findings();
  const sameSize =
    source.venue.width === show.venue.width &&
    source.venue.height === show.venue.height &&
    source.venue.depth === show.venue.depth;
  const unchanged = new Set<string>();
  type Role = Fixture['group'];
  const matchedRoles = new Map(roles.map((r) => [r, new Set<Role>()]));
  const ordinals = new Map(show.fixtures.map((f, i) => [f.id, i]));
  const matches = new Map(roles.map((r) => [r, new Map<Role, number[]>()]));
  for (const [id, f] of src) {
    const other = dst.get(id);
    if (sameSize && other && sameMount(f, other)) unchanged.add(id);
    // The venue supplies fixture enables, but group faders belong to the song.
    // Even a frozen mask can gain or lose light after a change of group.
    const from = f.enabled ? source.levels[f.group] : 0;
    for (const target of mapped.get(id)!) {
      const to = dst.get(target)!;
      matchedRoles.get(f.group)!.add(to.group);
      const route = matches.get(f.group)!;
      if (!route.has(to.group)) route.set(to.group, []);
      route.get(to.group)!.push(ordinals.get(target)!);
      const level = to.enabled ? show.levels[to.group] : 0;
      if (from !== level)
        levelChanges.add(
          f.name + ' → ' + to.name + ' (' + Math.round(from * 100) + '% → ' + Math.round(level * 100) + '%)',
        );
    }
  }

  // Each destination bank has one shared window. When the operator chooses
  // fixture matches, preserve diverging banks as individual fixture windows.
  // Keep unused preset banks unless explicitly skipped. A previously used
  // bank whose members were all skipped must not retime unrelated lights.
  const timingRoutes = roles.map((from) => {
    const occupied = !!before.get(from)!.length;
    const matched = matchedRoles.get(from)!;
    const role = Object.hasOwn(rules.roles, from) ? rules.roles[from] : from;
    const targets = selection === 'fixtures' && occupied ? [...matched] : role ? [role] : [];
    const diverted = selection === 'roles' && [...matched].some((r) => r !== role);
    return { from, targets, occupied, diverted };
  });
  const timingBanks = roles.map((to) => {
    // Prefer an occupied bank over a dormant preset, then a same-name
    // window. Remaining ties follow the stable studio group order.
    const donors = timingRoutes
      .filter((route) => route.targets.includes(to))
      .sort(
        (a, b) => Number(b.occupied) - Number(a.occupied) || Number(b.from === to) - Number(a.from === to),
      );
    return { to, donors };
  });
  function transferTiming(cue: Cue, label: string) {
    // Validate before remapping. The missing callback also handles Assert references
    // after remapping, when a destination ID may equal another source's ID.
    for (const [id, row] of Object.entries(cue.tracking ?? {})) {
      const targets = mapped.get(id)!;
      for (const attr of rowAttributes(row)) {
        const move = row[attr]!;
        if (!move.protected) continue;
        const from = src.get(id)!;
        const what =
          (isWheel(attr) ? 'protected wheel move' : 'protected instruction') + ' · ' + attributeLabel(attr);
        if (!targets.length)
          throw Error(
            label + ' · ' + from.name + ' needs a destination for a ' + what +
            '. Assign a match or unlock the source in Cue tracking before skipping it.',
          );
        // Wheel tokens are translated and checked against physical detents below.
        if (isWheel(attr)) continue;
        for (const target of targets) {
          const to = dst.get(target)!;
          const issue = trackingIssue(to, attr, move.value);
          if (issue)
            throw Error(
              label + ' · ' + from.name + ' → ' + to.name + ' · ' + what + '. ' + issue +
              ' Choose a compatible fixture or revise the source in Cue tracking.',
            );
        }
      }
    }
    remapFixtureTiming(
      cue,
      (id) => mapped.get(id)!,
      (id) => individualLost.add(label + ' · ' + src.get(id)!.name),
      (id, part) =>
        partLost.add(label + ' · Part ' + part.number + ' ' + part.name + ' · ' + src.get(id)!.name),
      (id) => markLost.add(label + ' · ' + src.get(id)!.name),
      (id) => trackingLost.add(label + ' · ' + src.get(id)!.name),
    );
    // A target cannot run another manufacturer's stationary wheel token.
    // Preserve compatible detents. Report incompatible lanes in the transfer
    // draft so the operator must review before applying the new rig.
    for (const [id, row] of Object.entries(cue.tracking ?? {})) {
      const from = src.get(donorsByTarget.get(id)!)!, to = dst.get(id)!;
      for (const wheel of goboWheels) {
        const move = row[wheel];
        if (!move) continue;
        const mappedValue = matchingDetent(from, to, wheel, move.value);
        if (mappedValue !== undefined) move.value = mappedValue;
        else {
          const where = label + ' · ' + to.name + ' · ' + wheelNames[wheel];
          if (move.protected)
            throw Error(
              where + ' has no equivalent for a protected wheel move. Choose a matching mode or unlock the source in Cue tracking.',
            );
          delete row[wheel];
          incompatibleWheel.add(where);
        }
      }
      if (!Object.keys(row).length) delete cue.tracking![id];
    }
    if (cue.tracking && !Object.keys(cue.tracking).length) delete cue.tracking;
    const windows = cue.transition?.groups;
    if (!windows) return;
    const transition: Transition = { ...cue.transition };
    const owners = selection === 'fixtures' ? partOwners(transition) : undefined;
    for (const { from, targets, diverted } of timingRoutes) {
      if (!windows[from]) continue;
      if (!targets.length) timingLost.add(label + ' · ' + groups[from]);
      else if (diverted) timingMembership.add(label + ' · ' + groups[from] + ' follows the group route');
    }
    const next: typeof windows = {};
    for (const { to, donors } of timingBanks) {
      const chosen = donors.find(({ from }) => windows[from]);
      if (!chosen) continue;
      const window = windows[chosen.from]!;
      const where = label + ' · ' + groups[to];
      // A dormant preset must not flatten a pixel wave on an incoming solo
      // strip. If no assigned bank had a window, retain the full fade.
      if (selection === 'fixtures' && !chosen.occupied && donors.some((d) => d.occupied)) {
        timingMembership.add(where + ' keeps the full fade in place of an unused preset');
        continue;
      }
      next[to] = { ...window };
      if (selection === 'fixtures') {
        // Freeze only displaced matches, including a previously undelayed
        // bank. Resolve the wave against destination geometry/patch order.
        for (const { from } of donors) {
          const span = windows[from] ?? { start: 0, end: 1 };
          if (span.start === window.start && span.end === window.end) continue;
          const indices = matches.get(from)!.get(to);
          if (!indices?.length) continue;
          const local = { ...cue, transition: { ...transition, parts: undefined, groups: { [to]: span } } };
          for (const index of indices) {
            const f = show.fixtures[index];
            const rows = transition.individual ?? {};
            const before = Object.hasOwn(rows, f.id) ? rows[f.id] : undefined;
            if (lanes.every((key) => before?.[key])) continue;
            const row = { ...before };
            let derived = false;
            for (const key of lanes) {
              if (row[key]) continue;
              // A parent override would also retime a child in a separate
              // part. In that case freeze only the unassigned siblings.
              const leaves = leafLanes(key);
              const free = leaves.filter((k) => !owners?.get(f.id)?.[k]);
              for (const attr of free.length === leaves.length ? [key] : free) {
                if (row[attr]) continue;
                const lane = laneBounds(show, local, attr, index);
                // Normalize the last ulp in staggered calculations at 100%.
                row[attr] = { ...lane, start: Math.min(1, lane.start), end: Math.min(1, lane.end) };
                derived = true;
              }
            }
            if (!derived) continue;
            reserveDerived(f.id, before, row);
            transition.individual = rows;
            rows[f.id] = row;
            individualDerived.add(where + ' · ' + f.name);
          }
        }
      }
      const conflict = donors.some(({ from }) => {
        const other = windows[from];
        return other && (other.start !== window.start || other.end !== window.end);
      });
      if (conflict) {
        const sources = donors.filter(({ from }) => windows[from]).map(({ from }) => groups[from]);
        timingConflicts.add(
          label +
            ' · ' +
            sources.join(' + ') +
            ' → ' +
            groups[to] +
            ' (kept ' +
            groups[chosen.from] +
            ' timing)',
        );
      }
      if (chosen.occupied && !after.get(to)!.length) timingMembership.add(where + ' has no fixtures');
      else if (
        (window.start !== 0 || window.end !== 1) &&
        donors.some(({ from, occupied }) => occupied && !windows[from])
      )
        timingMembership.add(where + ' includes fixtures with no previous group delay');
    }
    if (Object.keys(next).length) transition.groups = next;
    else delete transition.groups;
    if (Object.keys(transition).length) cue.transition = transition;
    else delete cue.transition;
  }

  function expand(ids: string[], where: string) {
    const mask: string[] = [];
    let missing = false;
    for (const id of ids) {
      const targets = mapped.get(id);
      if (!targets?.length) missing = true;
      else for (const target of targets) mask.push(target);
    }
    if (missing && mask.length) partial.add(where);
    return mask;
  }

  for (const entry of show.library ?? []) {
    if (entry.kind !== 'group') continue;
    const mask = expand(entry.values.mask!, 'Group ' + entry.name);
    entry.values = { target: 'all', mask };
    if (!mask.length) emptyGroups.add(entry.name);
  }

  let lostFocus = 0,
    copied = 0,
    partialFocus = 0,
    dynamic = false,
    hasPoints = false;
  function focus(cue: Cue): Cue['focus'] {
    const out: [string, Cue['focus'][string]][] = [];
    for (const [id, pose] of Object.entries(cue.focus)) {
      const f = src.get(id),
        targets = mapped.get(id) ?? [];
      let kept = 0,
        poseBytes = 0;
      for (const target of targets) {
        const to = dst.get(target)!;
        if (aim === 'clear' || !f) continue;
        if (aim === 'same' && (target !== id || !unchanged.has(id))) continue;
        if (aim === 'copy') {
          if (
            !mover(f) ||
            !mover(to) ||
            Math.abs(pose.pan) * 2 > (to.personality?.panRange ?? 360) ||
            Math.abs(pose.tilt) * 2 > (to.personality?.tiltRange ?? 180)
          )
            continue;
          copied++;
        }
        // Numeric pan/tilt JSON contains only ASCII, including its punctuation.
        poseBytes ||= JSON.stringify({ pan: pose.pan, tilt: pose.tilt }).length;
        reserveFocus(target, poseBytes);
        out.push([target, { pan: pose.pan, tilt: pose.tilt }]);
        kept++;
      }
      if (!kept) lostFocus++;
      else if (kept < targets.length) partialFocus += targets.length - kept;
    }
    // Fixture IDs are imported strings, including potential object keys.
    return Object.fromEntries(out);
  }
  const dynamicGroups = new Map<Fixture['group'], Fixture['group']>();
  const redirected = new Set<BalanceZone>();
  function transform(cue: Cue, label: string): Cue {
    const routes = new Map<Fixture['group'], Set<Fixture['group']>>();
    const layers = cue.layers.map((layer, index) => {
      const l = { ...layer };
      const where = label + ' / layer ' + (index + 1) + ' ' + l.name;
      if (l.mask !== undefined) l.mask = expand(l.mask, where);
      else if (selection === 'fixtures') l.mask = expand(before.get(l.target)!, where);
      else {
        if (l.target !== 'all' && Object.hasOwn(rules.roles, l.target)) {
          const role = rules.roles[l.target];
          // Pins can preserve every fixture route while an unmasked layer
          // changes groups. Its cue's balance remains on the original zone.
          if (l.enabled && role !== undefined && role !== l.target && cue.balance) {
            if (cue.balance[l.target]) redirected.add(l.target);
            if (role && cue.balance[role]) redirected.add(role);
          }
          if (role === null) l.mask = [];
          else if (role !== undefined) l.target = role;
        }
        if (!l.mask) dynamic = true;
      }
      const ids = l.mask ?? after.get(l.target)!;
      if (!ids.length)
        empty.add(
          where + (l.mask ? ' (empty mask)' : ' (' + (l.target === 'all' ? 'all' : groups[l.target]) + ')'),
        );
      else if (l.enabled && !ids.some((id) => dst.get(id)!.enabled)) disabled.add(where);
      // Deliberate repeats within a group and "all" layers already overlapped
      // in the source. Only flag newly merged, active group selectors.
      if (l.enabled && ids.length && !l.mask && layer.target !== 'all' && l.target !== 'all') {
        dynamicGroups.set(layer.target, l.target);
        if (!routes.has(l.target)) routes.set(l.target, new Set());
        routes.get(l.target)!.add(layer.target);
      }
      if (l.point) hasPoints = true;
      return l;
    });
    for (const [to, from] of routes)
      if (from.size > 1)
        merged.add(label + ' · ' + [...from].map((r) => groups[r]).join(' + ') + ' → ' + groups[to]);
    const result = { ...cue, layers, focus: focus(cue) };
    transferTiming(result, label);
    protectRecipeClocks(cue, result);
    return result;
  }
  show.cues = show.cues.map((c, i) => transform(c, 'Cue ' + (i + 1)));
  for (const x of show.executors ?? [])
    x.steps = x.steps.map((c, i) => transform(c, 'Playback ' + x.slot + ' / step ' + (i + 1)));
  if (show.take) show.take = remapTake(show.take, (id) => {
    const targets = mapped.get(id) ?? [];
    if (!targets.length) trackingLost.add('Recorded Assert · ' + src.get(id)!.name);
    return targets;
  });
  for (const piece of show.set ?? []) {
    if (piece.fixtureId !== undefined && !dst.has(piece.fixtureId)) unresolved.add(piece.name);
    if (piece.hung?.some((id) => !dst.has(id))) missingHangs.add(piece.name);
  }

  const unmatched = links.filter((l) => l.reason === 'unmapped').length;
  const skipped = links.filter((l) => l.reason === 'skip').length;
  if (unmatched) warnings.push('Source fixtures with no destination match (' + unmatched + ').');
  if (skipped) warnings.push('Skipped source fixtures (' + skipped + ').');
  if (unassigned.length)
    warnings.push('Destination fixtures with no source assignment (' + unassigned.length + ').');
  reviewBalance(show, show.fixtures, warnings, {
    fixtures: source.fixtures,
    targets: (id) => mapped.get(id)!,
    redirected,
  });
  merged.report(
    warnings,
    'Merged group layers now share the same lights. Choose Follow fixture matches to keep selections separate',
  );
  timingConflicts.report(warnings, 'Conflicting group timing. Only one window fits each destination group');
  timingLost.report(warnings, 'Removed group timing with no destination assignment');
  timingMembership.report(warnings, 'Review timing on changed group assignments');
  individualLost.report(warnings, 'Removed individual timing with no destination assignment');
  markLost.report(warnings, 'Removed marks with no destination assignment');
  trackingLost.report(warnings, 'Removed tracking with no destination assignment');
  incompatibleWheel.report(warnings, 'Omitted incompatible gobo wheel moves. Review and reprogram these wheels');
  partLost.report(
    warnings,
    'Removed cue part members with no destination assignment. Empty parts are dropped. Check Follow timing',
  );
  individualDerived.report(
    warnings,
    'Preserved merged group timing as individual overrides. Recheck after changing groups or stagger',
  );
  // One target belongs to at most one source. Equal counts and membership
  // suffice, even for a spread. Check once per role, never once per cue.
  const different: string[] = [];
  for (const [from, to] of dynamicGroups) {
    const targets = before.get(from)!.flatMap((id) => mapped.get(id)!);
    if (targets.length !== after.get(to)!.length || targets.some((id) => dst.get(id)!.group !== to))
      different.push(groups[from]);
  }
  if (different.length)
    warnings.push(
      'Dynamic group layers select different lights from the fixture matches for ' +
        different.join(', ') +
        '. Choose Follow fixture matches to honor assignments, pins and skips.',
    );
  else if (dynamic && (Object.keys(rules.pins).length || unassigned.length || skipped || unmatched))
    warnings.push(
      'Dynamic group and all-fixture layers follow the destination groups. They can include unassigned fixtures and do not follow individual pins or skips. Choose Follow fixture matches to honor assignments.',
    );
  levelChanges.report(warnings, 'Mapped fixture levels change with group faders or enable states');
  empty.report(warnings, 'Layers with no destination fixtures');
  disabled.report(warnings, 'Layers targeting only disabled fixtures');
  emptyGroups.report(warnings, 'Empty shared groups');
  partial.report(warnings, 'Layers or groups that lost part of their selection');
  unresolved.report(warnings, 'Hidden set pieces with missing fixture anchors');
  missingHangs.report(warnings, 'Destination set pieces with missing hanging fixtures');
  if (lostFocus)
    warnings.push(
      (aim === 'clear' ? 'Cleared recorded pan and tilt' : 'Review removed pan and tilt positions') +
        ' (' +
        lostFocus +
        ').',
    );
  if (partialFocus)
    warnings.push('Recorded focus omitted on additional destinations (' + partialFocus + ').');
  if (copied)
    warnings.push(
      'Copied raw pan and tilt positions (' +
        copied +
        ') without correcting for the new mount. Check each position in preview before use.',
    );
  if (
    hasPoints &&
    (unchanged.size !== src.size ||
      unassigned.length ||
      links.some((l) => l.targets.length !== 1 || l.targets[0] !== l.source))
  )
    warnings.push(
      'Normalized focus points were preserved. Check their reach and alignment in the new venue.',
    );
  validateShow(show);
  serializeTourShow(show);
  reviewMarks(show, warnings);
  return { show, links, warnings, lostFocus, emptyLayers: empty.count, unassigned, pixels };
}
