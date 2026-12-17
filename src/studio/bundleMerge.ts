import { projectWall } from './projectWall';
import { nativeShow, references, validateBundle, type FixtureRef, type ProductionBundle } from './bundleData';
import { uid, validateShow, numberIn, type Show, type Cue, type Fixture } from './model';
import { autoPatch, buildPatch } from './patch';
import { maxPages, pageSize, remapTake } from './executors';
import type { SetPiece } from './scenic';
import { mergeLibrary, remapGroups, remapMask } from './bundleLibrary';
import { reviewBalance } from './bundleBalance';
import { remapFixtureTiming } from './fixtureTimingRefs';
import { cueDuration } from './transition';
import { reviewMarks } from './markReports';
import { rowAttributes, trackedSources, settledInstruction, type TrackingRow } from './tracking';

export interface BundleOptions {
  mode?: 'append' | 'replace';
  /** Absolute insertion time in seconds for an appended cue or effects module. */
  at?: number;
  reconcile?: 'strict' | 'omit';
  /** Readdress imported fixtures only. Defaults to true on append. */
  repatch?: boolean;
  /** Receives notes after a successful transaction. */
  warnings?: string[];
}

function matches(source: FixtureRef[], target: Fixture[], omit: boolean, warnings: string[]) {
  const byId = new Map(target.map((f) => [f.id, f]));
  const key = (f: FixtureRef) => f.kind + '/' + f.name.trim().normalize('NFC').toLowerCase();
  // Null means more than one candidate. Repeated labels are common on walls
  // and bars, so do not scan the whole family for every incoming fixture.
  const byName = new Map<string, Fixture | null>();
  const byGroup = new Map<string, Fixture | null>();
  for (const f of target) {
    const name = key(f);
    const grouped = f.group + '/' + name;
    byName.set(name, byName.has(name) ? null : f);
    byGroup.set(grouped, byGroup.has(grouped) ? null : f);
  }
  const map = new Map<string, string>();
  const owners = new Map<string, string>();
  let skipped = 0,
    renamed = 0;
  for (const ref of source) {
    const name = key(ref);
    const dest = byId.get(ref.id) ?? byName.get(name) ?? byGroup.get(ref.group + '/' + name);
    if (!dest) {
      if (!omit)
        throw Error(
          (byName.has(name) ? 'Ambiguous fixture “' : 'Missing fixture “') +
            ref.name +
            '”. Match IDs or provide a unique name and kind.',
        );
      skipped++;
      continue;
    }
    if (owners.has(dest.id))
      throw Error(
        'More than one imported fixture maps to “' + dest.name + '”. Give the fixtures distinct names.',
      );
    owners.set(dest.id, ref.id);
    map.set(ref.id, dest.id);
    if (dest.id !== ref.id) renamed++;
  }
  if (skipped) warnings.push('Omitted references to ' + skipped + ' unmatched fixtures.');
  if (renamed) warnings.push('Matched ' + renamed + ' fixtures by name and kind.');
  return map;
}

function reviewTimingLinks(cues: Cue[], mapping: Map<string, string>, warnings: string[]) {
  let lost = 0;
  let marks = 0;
  let tracking = 0;
  let empty = 0;
  let earlier = 0;
  for (const cue of cues) {
    for (const id of Object.keys(cue.marks ?? {})) if (!mapping.has(id)) marks++;
    for (const id of Object.keys(cue.tracking ?? {})) if (!mapping.has(id)) tracking++;
    if (!cue.transition?.parts) continue;
    let end = cue.fade;
    for (const part of cue.transition.parts) {
      let active = false;
      for (const id of part.fixtures) {
        if (mapping.has(id)) active = true;
        else lost++;
      }
      if (active) end = Math.max(end, part.delay + part.duration);
      else empty++;
    }
    if (end < cueDuration(cue)) earlier++;
  }
  if (marks) warnings.push('Removed marks for unmatched fixtures · ' + marks + '.');
  if (tracking) warnings.push('Removed tracking rows for unmatched fixtures · ' + tracking + '.');
  if (lost)
    warnings.push(
      'Unmatched cue part assignments removed · ' +
        lost +
        (empty ? '. Empty parts removed · ' + empty : '') +
        (earlier ? '. Shorter transitions · ' + earlier + '. Review Follow and chase timing.' : '.'),
    );
}

// Appended cue IDs change. Bind defined marks only within the copied stack.
// A cue range may exclude a source whose ID exists in the destination show.
// In that case give the missing source a new, still unresolved ID.
function relinkSources(incoming: Cue[], added: Cue[], destination: Cue[], warnings: string[]) {
  const sources = new Map(incoming.map((cue, i) => [cue.id, added[i].id]));
  const used = new Set([...destination, ...added].map((cue) => cue.id));
  let conflicts = 0;
  for (const cue of added) {
    for (const mark of Object.values(cue.marks ?? {})) {
      if (mark.from === undefined) continue;
      if (!sources.has(mark.from) && used.has(mark.from)) {
        sources.set(mark.from, uid());
        conflicts++;
      }
      mark.from = sources.get(mark.from) ?? mark.from;
    }
  }
  if (conflicts)
    warnings.push(
      'Missing mark source IDs also used by this show · ' +
        conflicts +
        '. Kept these marks blocked. Choose a source or import the whole cue range.',
    );
}

// Keep a pasted stack self-contained. At each splice only fill attributes
// that lack an explicit destination move, preserving local blocks and locks.
function isolateTracking(existing: Cue[], added: Cue[], warnings: string[]) {
  const start = added[0].time;
  const after = existing.findIndex(c => c.time > start);
  const before = after === -1 ? existing.length - 1 : after - 1;
  const previous = trackedSources(existing, before);
  const inserted = trackedSources(added, added.length - 1);
  const release = { value: null, owner: 'operator', kind: 'restore' } as const;
  function boundary(cue: Cue, from: Map<string, TrackingRow>, to: Map<string, TrackingRow>) {
    const rows = new Map(Object.entries(cue.tracking ?? {}));
    let changes = 0;
    for (const id of new Set([...from.keys(), ...to.keys()])) {
      const prior = from.get(id);
      const next = to.get(id);
      const row = { ...rows.get(id) };
      for (const attr of new Set([...rowAttributes(prior), ...rowAttributes(next)])) {
        if (row[attr]) continue;
        const previousMove = next?.[attr];
        Object.assign(row, { [attr]: previousMove
          ? { ...settledInstruction(previousMove), kind: 'restore' }
          : release });
        changes++;
      }
      rows.set(id, row);
    }
    if (changes) cue.tracking = Object.fromEntries(rows);
    return changes;
  }
  const cleared = boundary(added[0], previous, new Map());
  const restored = after < 0 ? 0 : boundary(existing[after], inserted, previous);
  if (cleared || restored)
    warnings.push('Tracking at cue boundaries · ' + cleared + ' releases on entry · ' + restored + ' restores on return.');
}

export function remapCue(
  c: Cue,
  map: Map<string, string>,
  copy = false,
  palettes?: Map<string, string>,
): Cue {
  const layers = c.layers.map((layer) => {
    const next = { ...layer, id: copy ? uid() : layer.id };
    // An empty array deliberately selects nothing. Never widen a lost mask to a group.
    if (next.mask !== undefined) next.mask = remapMask(next.mask, map);
    if (next.links && palettes) {
      next.links = Object.fromEntries(
        Object.entries(next.links).map(([kind, id]) => {
          const target = palettes.get(id);
          if (!target) throw Error('Missing linked palette for ' + next.name + '.');
          return [kind, target];
        }),
      );
    }
    return next;
  });
  const focus = Object.fromEntries(
    Object.entries(c.focus).flatMap(([id, aim]) => (map.has(id) ? [[map.get(id)!, aim]] : [])),
  );
  const next = { ...c, id: copy ? uid() : c.id, layers, focus };
  remapFixtureTiming(next, (id) => (map.has(id) ? [map.get(id)!] : []));
  return next;
}

function mergePlaybacks(
  show: Show,
  bank: Extract<ProductionBundle, { kind: 'playbacks' }>,
  append: boolean,
  omit: boolean,
  warnings: string[],
) {
  const existing = append ? (show.executors ?? []) : [];
  const capacity = maxPages * pageSize;
  if (existing.length + bank.executors.length > capacity)
    throw Error(
      'Only ' + (capacity - existing.length) + ' free playback slots. Replace the bank or free more slots.',
    );
  if (!bank.executors.length && append) {
    warnings.push('The imported playback bank is empty. No playbacks will change.');
    return;
  }
  const mapping = matches(bank.refs, show.fixtures, omit, warnings);
  if (mapping.size < bank.refs.length)
    reviewTimingLinks(
      bank.executors.flatMap((x) => x.steps),
      mapping,
      warnings,
    );
  const palettes = mergeLibrary(show, bank.library, mapping, 'attach', warnings);
  const occupied = new Set(existing.map((x) => x.slot));
  // Reserve every available original slot before relocating collisions. Moving
  // slot 1 must not silently displace an incoming playback assigned to slot 2.
  const reserved = new Set(bank.executors.map((x) => x.slot));
  const slots = new Map<number, number>();
  let first = 1;
  for (const slot of [...reserved].sort((a, b) => a - b)) {
    if (!occupied.has(slot)) continue;
    while (occupied.has(first) || reserved.has(first)) first++;
    slots.set(slot, first++);
  }
  if (slots.size)
    warnings.push(
      'Moved playback slots ' + Array.from(slots, ([from, to]) => from + ' → ' + to).join(', ') + '.',
    );
  const groups = new Set(existing.map((x) => x.exclusive).filter(Boolean));
  const shared = new Set(bank.executors.map((x) => x.exclusive).filter((n) => groups.has(n)));
  if (shared.size)
    warnings.push(
      'Shared exclusive groups ' +
        [...shared].join(', ') +
        '. Starting a playback in a group can release another in that group.',
    );
  const ids = new Map(bank.executors.map((x) => [x.id, append ? uid() : x.id]));
  const incoming = bank.executors.map((x) => {
    return {
      ...x,
      id: ids.get(x.id)!,
      ...(x.sequenceSource !== undefined ? { sequenceSource: ids.get(x.sequenceSource)! } : {}),
      slot: slots.get(x.slot) ?? x.slot,
      steps: x.steps.map((step) => remapCue(step, mapping, append, palettes)),
    };
  });
  show.executors = [...existing, ...incoming];
  reviewBalance({ executors: incoming }, show.fixtures, warnings);
  if (!append) delete show.take;
  if (bank.take !== undefined) {
    const added = remapTake(bank.take, (id) => mapping.has(id) ? [mapping.get(id)!] : [])
      .map((event) => ({ ...event, executor: ids.get(event.executor)! }));
    if (added.length < bank.take.length) warnings.push('Skipped recorded Asserts on unmapped fixtures.');
    // Stable order at tied timestamps is significant, e.g. a level then GO.
    show.take = [...(show.take ?? []), ...added].sort((a, b) => a.at - b.at);
    const end = show.take.at(-1)?.at ?? 0;
    if (end > show.duration) {
      show.duration = end;
      warnings.push('Extended the show to ' + Number(end.toFixed(3)) + ' seconds for the recorded take.');
    }
  }
  if (show.bpm !== bank.bpm && incoming.some((x) => x.mode !== 'manual'))
    warnings.push(
      'Chases follow the destination tempo of ' + show.bpm + ' BPM. Recorded times stay in seconds.',
    );
}

function appendSet(
  show: Show,
  pieces: SetPiece[],
  mapping: Map<string, string>,
  append: boolean,
  warnings: string[],
) {
  const result = append ? (show.set ?? []) : [];
  const used = new Set(result.map((p) => p.id));
  const owners = new Map(result.flatMap((p) => (p.hung ?? []).map((id) => [id, p.name] as const)));
  let omitted = 0;
  for (const piece of pieces) {
    if (piece.fixtureId !== undefined) {
      const id = mapping.get(piece.fixtureId);
      if (!id) {
        omitted++;
        continue;
      }
      piece.fixtureId = id;
    }
    if (piece.hung) {
      const ids = remapMask(piece.hung, mapping);
      for (const id of ids)
        if (owners.has(id))
          throw Error(
            '“' +
              piece.name +
              '” includes a fixture already hanging on “' +
              owners.get(id) +
              '”. Detach it first or replace the set.',
          );
      if (ids.length) piece.hung = ids;
      else delete piece.hung;
    }
    if (used.has(piece.id)) piece.id = uid();
    used.add(piece.id);
    result.push(piece);
  }
  if (omitted) warnings.push('Skipped ' + omitted + ' pieces with no matching fixture anchor.');
  show.set = result;
}

function checkPatch(fixtures: Fixture[]) {
  const patch = buildPatch(fixtures);
  if (!patch.valid) throw Error(patch.errors[0] + ' Check addresses or repatch the imported fixtures.');
  return patch;
}

/** Pure transaction. Recheck the in-memory package, even when it came from readBundle(). */
export function importBundle(show: Show, source: ProductionBundle, options: BundleOptions = {}): Show {
  const { mode = 'replace', at, reconcile = 'strict', repatch } = options;
  if (
    !['replace', 'append'].includes(mode) ||
    !['strict', 'omit'].includes(reconcile) ||
    (repatch !== undefined && typeof repatch !== 'boolean')
  )
    throw Error('Check the production import options.');
  const b = structuredClone(source);
  const fixtures = validateBundle(b);
  const warnings: string[] = [];
  const omit = reconcile === 'omit',
    append = mode === 'append';
  if (at !== undefined && (!numberIn(at, 0, 86400) || !append || !['cues', 'effects'].includes(b.kind)))
    throw Error('Use an insertion time when appending a cue stack or effects timeline.');
  if (append && b.kind === 'show')
    throw Error('A whole production replaces the show. Choose an individual module to append.');
  const next = b.kind === 'show' ? nativeShow(b, fixtures) : structuredClone(show);
  switch (b.kind) {
    case 'show':
    case 'rig': {
      // Profiles are normalized in the file. Editing a wheel on one imported
      // fixture must never affect another that used the same profile.
      for (const f of fixtures) if (f.personality) f.personality = structuredClone(f.personality);
      const destination = append ? next.fixtures : [];
      const used = new Set(destination.map((f) => f.id));
      const links = new Map<string, string>();
      for (const f of fixtures) {
        const old = f.id;
        if (used.has(old)) f.id = uid();
        used.add(f.id);
        links.set(old, f.id);
      }
      let incoming = fixtures;
      if ((repatch ?? append) && fixtures.length) {
        const first = destination.length ? checkPatch(destination).universes.at(-1)! + 1 : 1;
        incoming = autoPatch(fixtures, first);
        warnings.push('Assigned imported fixtures starting at universe ' + first + '.');
      }
      let routes: Map<string, string> | undefined;
      if (!append && b.kind === 'rig') {
        const steps = next.executors?.flatMap((x) => x.steps) ?? [];
        const refs = references(next.fixtures, [...next.cues, ...steps], [], next.library, next.take);
        const mapping = matches(refs, incoming, omit, warnings);
        if (mapping.size < refs.length) reviewTimingLinks([...next.cues, ...steps], mapping, warnings);
        routes = mapping;
        if (next.library) next.library = remapGroups(next.library, mapping);
        if (next.take) next.take = remapTake(next.take, (id) => mapping.has(id) ? [mapping.get(id)!] : []);
        next.cues = next.cues.map((c) => remapCue(c, mapping));
        for (const x of next.executors ?? []) x.steps = x.steps.map((step) => remapCue(step, mapping));
        next.venue = b.venue;
        next.scenic = b.scenic;
        if (b.set === undefined) delete next.set;
      }
      next.fixtures = [...destination, ...incoming];
      if (b.kind === 'rig') {
        reviewBalance(next, next.fixtures, warnings, {
          fixtures: show.fixtures,
          targets: (id) => [routes?.get(id) ?? id],
        });
      }
      if (b.set !== undefined) appendSet(next, b.set, links, append, warnings);
      if (next.fixtures.length) checkPatch(next.fixtures);
      break;
    }
    case 'playbacks':
      mergePlaybacks(next, b, append, omit, warnings);
      break;
    case 'library':
      mergeLibrary(
        next,
        b.library,
        matches(b.refs, next.fixtures, omit, warnings),
        append ? 'copy' : 'update',
        warnings,
      );
      break;
    case 'power': {
      const mapping = matches(b.rows, next.fixtures, omit, warnings);
      const targets = new Map(next.fixtures.map((f) => [f.id, f]));
      let skipped = 0;
      for (const row of b.rows) {
        const f = targets.get(mapping.get(row.id) ?? '');
        if (!f) continue;
        if (append && f.circuit.trim()) {
          skipped++;
          continue;
        }
        f.circuit = row.circuit;
        f.watts = row.watts;
        f.cable = row.cable;
      }
      if (skipped) warnings.push('Kept ' + skipped + ' fixtures with existing circuit assignments.');
      break;
    }
    case 'set':
      appendSet(next, b.set, matches(b.refs, next.fixtures, omit, warnings), append, warnings);
      if (b.set.some((p) => p.hung))
        warnings.push(
          'Kept fixture positions in this rig. Check offsets on the imported set or import the rig to use its fixture positions.',
        );
      break;
    case 'cues':
    case 'effects': {
      if (b.kind === 'effects' && !b.effects.length) {
        if (!append) next.effects = [];
        else warnings.push('The effects package is empty. The existing timeline remains unchanged.');
        break;
      }
      const offset = append ? (at ?? next.duration) : 0;
      const end = offset + b.duration;
      if (end > 86400) throw Error('This insertion would extend the show beyond 24 hours.');
      if (b.kind === 'cues') {
        if (append && next.cues.some((c) => c.time >= offset && c.time < end))
          throw Error('An existing cue starts in this range. Choose an empty interval or append at the end.');
        const mapping = matches(b.refs, next.fixtures, omit, warnings);
        if (mapping.size < b.refs.length) reviewTimingLinks(b.cues, mapping, warnings);
        const palettes = mergeLibrary(next, b.library, mapping, 'attach', warnings);
        const added = b.cues.map((c) => ({
          ...remapCue(c, mapping, append, palettes),
          time: c.time + offset,
        }));
        if (append) {
          relinkSources(b.cues, added, next.cues, warnings);
          isolateTracking(next.cues, added, warnings);
        }
        next.cues = append ? [...next.cues, ...added].sort((a, b) => a.time - b.time) : added;
        reviewBalance({ cues: added }, next.fixtures, warnings);
      } else {
        const added = b.effects.map((c) => ({ ...c, id: append ? uid() : c.id, start: c.start + offset }));
        next.effects = append ? [...(next.effects ?? []), ...added] : added;
      }
      if (end > next.duration) warnings.push('Extended the show to ' + Number(end.toFixed(3)) + ' seconds.');
      next.duration = Math.max(next.duration, end);
      if (b.bpm !== next.bpm)
        warnings.push('Kept the destination tempo. All imported times remain in seconds.');
      break;
    }
  }
  validateShow(next);
  if (next.wallScore && !projectWall(next) && (b.kind === 'show' || projectWall(show)))
    warnings.push('Saved wall cuts remain offline until the original recording and duration match.');
  if (
    options.warnings &&
    (b.kind === 'show' || b.kind === 'rig' || b.kind === 'cues' || b.kind === 'library')
  )
    reviewMarks(next, warnings);
  options.warnings?.push(...warnings);
  return next;
}
