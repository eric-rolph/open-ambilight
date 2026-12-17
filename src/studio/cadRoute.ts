import { activeBlades } from './bladeCalibration';
import { callNumber } from './callNumbers';
import { equipment } from './equipment';
import { driveWidth, isWheel, matchingDetent, wheelMotion } from './goboSlots';
import { fixturePoint } from './hanging';
import type { Cue, Fixture, Show } from './model';
import { isNative, nativeMap } from './nativeFrame';
import { activeFit } from './prismPreview';
import { addressed, cook } from './recipeDesk';
import {
  attributeLabel,
  describeMove,
  preserveTrackingInterval,
  rowAttributes,
  trackingIssue,
  instructionIssue,
  type Attribute,
  type Instruction,
} from './tracking';
import { individualWindow, partFor, type DetailLane } from './transition';
import { apertureTransferIssue, withTransfer, type TransferStep } from './transferHistory';

export type CadRoute = { playback?: number; first: number; attribute: string; to: string };
export type CadRouteNeed = {
  playback?: number;
  first: number;
  last: number;
  attribute: string;
  label: string;
  detail: string;
  protected: boolean;
  shared?: true;
  targets: string[];
  reason?: string;
  blocked?: { muted: number; staged: number; claimed: number; incompatible: number; linked: number };
};

type Stack = { playback?: number; cues: Cue[]; followers?: number[] };
type Entry = { index: number; move: Instruction };
type Span = {
  stack: Stack;
  attr: Attribute;
  entry: Entry;
  last: number;
  release?: Entry;
  clearSource: boolean;
  shared: boolean;
  mixed: boolean;
};
type Claim = { stack: Stack; first: number };
type Binding = { attr?: string; lanes?: string[]; reason: string };
type Decision = { span: Span; need: CadRouteNeed; values: Map<string, Instruction['value']> };

function mapped(from: Fixture, to: Fixture, attr: Attribute, move?: Instruction) {
  const value = move?.value ?? null;
  if (move?.keys) return instructionIssue(to, attr, move) ? undefined : value;
  if ((attr === 'iris' || attr === 'frost') && (!from.personality || !to.personality ||
    apertureTransferIssue(from.personality, to.personality, attr, value))) return;
  if (
    isNative(attr) &&
    (from.personality?.manufacturer !== to.personality?.manufacturer ||
      from.personality?.name !== to.personality?.name)
  )
    return;
  const next = isWheel(attr) ? matchingDetent(from, to, attr, value as string | null) : value;
  if (next !== undefined && !trackingIssue(to, attr, next)) return next;
}

// An equivalent destination must retain the actual drive, not just be able to
// display a preview of the pattern. A stationary detent needs no motor.
function equivalent(from: Fixture, to: Fixture, attr: Attribute, move: Instruction) {
  const value = move.value;
  if (!to.personality?.catalog || to.kind !== from.kind || to.ledCount !== from.ledCount) return;
  if (attr === 'pan' || attr === 'tilt' || attr === 'zoom') {
    const fine = attr + 'Fine';
    if (
      from.personality?.channels.some((c) => c.role === fine) &&
      !to.personality.channels.some((c) => c.role === fine)
    )
      return;
  }
  if (isNative(attr) && activeBlades(to)) return;
  if ((attr === 'prism1' || attr === 'prism2') && activeFit(to)) return;
  if (
    isWheel(attr) &&
    typeof value === 'string' &&
    wheelMotion(value) &&
    driveWidth(from.personality!, attr) > driveWidth(to.personality, attr)
  )
    return;
  if (isNative(attr) && (nativeMap(from.personality)?.stride ?? 0) > (nativeMap(to.personality)?.stride ?? 0))
    return;
  if ((attr === 'color' || attr.endsWith(':color')) && equipment(from).color !== equipment(to).color) return;
  return mapped(from, to, attr, move);
}

function family(attr: Attribute): DetailLane[] {
  if (attr === 'level' || attr.endsWith(':level')) return ['up', 'down'];
  if (attr === 'color' || attr.endsWith(':color')) return ['color'];
  if (isNative(attr)) return ['framing'];
  if (isWheel(attr)) return ['gobo'];
  return attr === 'pan' || attr === 'tilt' || attr === 'zoom' || attr === 'iris' || attr === 'frost'
    ? [attr] : ['gobo'];
}

function overlaps(a: string, b: string) {
  return a === b || a === 'all' || a.endsWith(':' + b) || b.endsWith(':' + a);
}

function decisions(show: Show, id: string, candidate: Fixture, excluded: ReadonlySet<string>): Decision[] {
  const patch = new Map(show.fixtures.map((f) => [f.id, f]));
  const from = patch.get(id);
  if (!from || candidate.id !== id || patch.size !== show.fixtures.length)
    throw Error('Review the fixture IDs before moving tracking.');
  const stacks: Stack[] = [{ cues: show.cues }];
  for (const x of show.executors ?? [])
    if (x.steps.length)
      stacks.push({
        playback: x.slot,
        cues: x.steps,
        followers: show.executors!.filter((y) => y.sequenceSource === x.id).map((y) => y.slot),
      });
  const sources = new Map<Attribute, Map<Stack, Entry[]>>();
  const claims = new Map<string, Map<Attribute, Claim[]>>();
  const bindings = new Map<string, Binding[]>();
  function bind(f: string, b: Binding) {
    const list = bindings.get(f) ?? [];
    list.push(b);
    bindings.set(f, list);
  }

  // Index all authored references once, including independent playbacks.
  // One early destination instruction can carry through many later cues.
  for (const stack of stacks)
    stack.cues.forEach((cue, index) => {
      for (const [f, row] of Object.entries(cue.tracking ?? {})) {
        for (const attr of rowAttributes(row)) {
          if (f === id) {
            const byStack = sources.get(attr) ?? new Map<Stack, Entry[]>();
            const entries = byStack.get(stack) ?? [];
            entries.push({ index, move: row[attr]! });
            byStack.set(stack, entries);
            sources.set(attr, byStack);
          } else {
            const lanes = claims.get(f) ?? new Map<Attribute, Claim[]>();
            const list = lanes.get(attr) ?? [];
            if (list.at(-1)?.stack !== stack) list.push({ stack, first: index });
            lanes.set(attr, list);
            claims.set(f, lanes);
          }
        }
      }
      for (const f of Object.keys(cue.focus ?? {}))
        bind(f, { lanes: ['pan', 'tilt'], reason: 'a focus position' });
      for (const [f, mark] of Object.entries(cue.marks ?? {}))
        bind(f, { lanes: mark.lanes, reason: 'a movement mark' });
      if (cue.assert && cue.assert !== 'all')
        for (const [f, attrs] of Object.entries(cue.assert.fixtures ?? {}))
          for (const attr of attrs === 'all' ? ['all'] : attrs) bind(f, { attr, reason: 'a fixture Assert' });
      for (const recipe of cue.recipes ?? []) {
        const { members, p } = cook(show.desk!, recipe, patch);
        for (const member of members)
          bind(member.id, { attr: addressed(p.attr, member.cell), reason: 'a recipe' });
      }
      const t = cue.transition;
      if (t?.parts || t?.individual) {
        const ids = new Set([
          ...Object.keys(t.individual ?? {}),
          ...(t.parts?.flatMap((p) => p.fixtures) ?? []),
        ]);
        for (const f of ids)
          for (const lane of ['up', 'down', 'color', 'pan', 'tilt', 'zoom', 'iris', 'frost', 'framing', 'gobo'] as const)
            if (partFor(t, f, lane) || individualWindow(t, f, lane))
              bind(f, { lanes: [lane], reason: 'individual timing or a cue part' });
      }
    });
  for (const e of show.take ?? [])
    if (e.target) bind(e.target.fixture, { attr: e.target.attr, reason: 'a recorded playback claim' });

  const spans: Span[] = [];
  for (const [attr, byStack] of sources) {
    const shared = byStack.size > 1;
    const lost = mapped(from, candidate, attr) === undefined;
    const mixed =
      shared &&
      !lost &&
      [...byStack.values()].some((rows) =>
        rows.some((e) => e.move.value !== null && mapped(from, candidate, attr, e.move) !== undefined),
      );
    for (const [stack, rows] of byStack) {
      let carrying = false;
      for (let i = 0; i < rows.length; i++) {
        const entry = rows[i],
          next = rows[i + 1];
        if (mapped(from, candidate, attr, entry.move) !== undefined) {
          carrying = entry.move.value !== null;
          continue;
        }
        const release = lost && entry.move.value !== null && next?.move.value === null ? next : undefined;
        spans.push({
          stack,
          attr,
          entry,
          last: next?.index ?? stack.cues.length,
          release,
          clearSource: carrying,
          shared,
          mixed,
        });
        carrying = false;
        if (release) i++;
      }
    }
  }
  if (!spans.length) return [];
  const [x, y, z] = fixturePoint(from, show.venue);
  const muted = show.fixtures.filter(f => !f.enabled && f.id !== id).length;
  const nearby = show.fixtures
    .filter((f) => f.enabled && f.id !== id && !excluded.has(f.id))
    .map((f) => {
      const [a, b, c] = fixturePoint(f, show.venue);
      return { f, d: (a - x) ** 2 + (b - y) ** 2 + (c - z) ** 2 };
    })
    .sort((a, b) => a.d - b.d);
  const out: Decision[] = [];
  for (const span of spans) {
    const { stack, attr, entry, last, release, shared, mixed } = span;
    const lanes = family(attr);
    const binding = (f: string) =>
      bindings
        .get(f)
        ?.find((b) => (b.attr ? overlaps(b.attr, attr) : lanes.some((l) => b.lanes?.includes(l))));
    const bound = binding(id);
    const reason = !from.enabled
      ? 'Review the muted source before transferring tracking.'
      : bound
        ? 'Resolve ' + bound.reason + ' on this fixture before transferring.'
        : mixed
          ? 'Review the remaining values on competing playbacks before transferring.'
          : undefined;
    const blocked = { muted, staged: show.fixtures.length - 1 - muted - nearby.length, claimed: 0, incompatible: 0, linked: 0 };
    const values = new Map<string, Instruction['value']>();
    if (!reason)
      scan: for (const { f } of nearby) {
        if (binding(f.id)) { blocked.claimed++; continue; }
        for (const [other, list] of claims.get(f.id) ?? []) {
          if (
            overlaps(other, attr) &&
            list.some((c) => c.stack !== stack || c.first < last || (release && c.first === last))
          ) {
            blocked.claimed++;
            continue scan;
          }
        }
        const value = equivalent(from, f, attr, entry.move);
        if (value !== undefined) values.set(f.id, value);
        else blocked.incompatible++;
      }
    const where = (i: number) =>
      stack.playback === undefined
        ? 'Cue ' + callNumber(stack.cues[i], i)
        : 'Playback ' + stack.playback + ' · Step ' + (i + 1);
    const need: CadRouteNeed = {
      playback: stack.playback,
      first: entry.index + 1,
      last,
      attribute: attr,
      label: where(entry.index) + ' · ' + attributeLabel(attr),
      detail: [
        describeMove(entry.move, attr),
        release
          ? 'Release at ' + where(last)
          : last < stack.cues.length
            ? 'Through ' + where(last - 1)
            : 'Through end',
        stack.followers?.length ? 'Shared with playback ' + stack.followers.join(', ') : '',
        shared ? 'Keep one destination across playbacks.' : '',
      ]
        .filter(Boolean)
        .join(' · '),
      protected: preserveTrackingInterval(entry.move, true) || preserveTrackingInterval(release?.move, true),
      ...(shared ? { shared: true } : {}),
      targets: [...values.keys()],
      ...(!reason && (!values.size || shared) ? { blocked } : {}),
      reason: reason ?? (!values.size ? 'No active, compatible fixture has this channel free.' : undefined),
    };
    out.push({ span, need, values });
  }
  // A playback competes with the main stack on a specific fixture and
  // attribute. Suggest only destinations where that competition survives.
  const common = new Map<Attribute, Set<string>>();
  for (const { span, values } of out)
    if (span.shared) {
      const ids = common.get(span.attr);
      if (!ids) common.set(span.attr, new Set(values.keys()));
      else for (const f of ids) if (!values.has(f)) ids.delete(f);
    }
  for (const { span, need, values } of out)
    if (span.shared) {
      const ids = common.get(span.attr)!;
      for (const f of values.keys()) if (!ids.has(f)) values.delete(f);
      if (need.blocked) {
        if (values.size) delete need.blocked;
        else need.blocked.linked = need.targets.length;
      }
      need.targets = [...values.keys()];
      if (!ids.size) need.reason ??= 'No single destination can preserve this attribute across playbacks.';
    }
  return out;
}

export function cadRouteNeeds(
  show: Show,
  id: string,
  candidate: Fixture,
  excluded: ReadonlySet<string>,
): CadRouteNeed[] {
  return decisions(show, id, candidate, excluded).map((d) => d.need);
}

function key(r: Pick<CadRoute, 'playback' | 'first' | 'attribute'>) {
  return JSON.stringify([r.playback, r.first, r.attribute]);
}

export function applyCadRoutes(
  show: Show,
  id: string,
  candidate: Fixture,
  excluded: ReadonlySet<string>,
  routes: readonly CadRoute[],
): void {
  const plan = decisions(show, id, candidate, excluded);
  const assigned = new Map<string, string>();
  for (const r of routes) {
    if (
      !r ||
      typeof r.to !== 'string' ||
      typeof r.attribute !== 'string' ||
      !Number.isSafeInteger(r.first) ||
      r.first < 1 ||
      (r.playback !== undefined && (!Number.isSafeInteger(r.playback) || r.playback < 1)) ||
      assigned.has(key(r))
    )
      throw Error('Review duplicate or invalid tracking transfers.');
    assigned.set(key(r), r.to);
  }
  if (assigned.size !== plan.length)
    throw Error('Choose exactly one destination for every tracking transfer.');
  const shared = new Map<Attribute, string>();
  for (const { span, need, values } of plan) {
    const to = assigned.get(key(need));
    if (!to || !values.has(to))
      throw Error(
        need.label +
          ' · ' +
          (need.reason ?? 'Choose an active compatible destination with no competing tracking.'),
      );
    if (span.shared) {
      if (shared.has(span.attr) && shared.get(span.attr) !== to)
        throw Error('Keep one destination for ' + attributeLabel(span.attr) + ' across playbacks.');
      shared.set(span.attr, to);
    }
  }

  // Stage sparse cue copies. Nothing in the input changes until every
  // destination and every boundary has passed review.
  const edits = new Map<Stack, Map<number, Cue>>();
  function write(stack: Stack, index: number, fixture: string, attr: Attribute, move?: Instruction) {
    const changes = edits.get(stack) ?? new Map<number, Cue>();
    const cue = changes.get(index) ?? { ...stack.cues[index], tracking: { ...stack.cues[index].tracking } };
    const tracking = (cue.tracking ??= {});
    const row = Object.hasOwn(tracking, fixture) ? { ...tracking[fixture] } : {};
    if (move) Object.assign(row, { [attr]: { ...move, protected: true } });
    else delete row[attr];
    // Imported IDs can also be object property names such as "__proto__".
    if (rowAttributes(row).length)
      Object.defineProperty(tracking, fixture, {
        value: row,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    else delete tracking[fixture];
    if (!Object.keys(tracking).length) delete cue.tracking;
    changes.set(index, cue);
    edits.set(stack, changes);
  }
  const patch = new Map(show.fixtures.map(f => [f.id, f]));
  const source = patch.get(id)!;
  for (const { span, need, values } of plan) {
    const { stack, attr, entry, last, release, clearSource } = span;
    const to = assigned.get(key(need))!;
    const transfer = (original: Entry, generated?: TransferStep['generated']) =>
      withTransfer(original.move, source, patch.get(to)!, attr, stack.cues[original.index],
        original.index, stack.playback, original.move.value === null ? null : values.get(to)!, generated);
    write(stack, entry.index, id, attr, clearSource ? transfer(entry, 'source') : undefined);
    write(stack, entry.index, to, attr, transfer(entry));
    if (release) {
      write(stack, last, id, attr);
      write(stack, last, to, attr, transfer(release));
    } else if (entry.move.value !== null && last < stack.cues.length) {
      // A following instruction on this same destination already closes the
      // interval. Never replace it with a synthetic release.
      const next = assigned.get(key({ ...need, first: last + 1 }));
      if (next !== to && !stack.cues[last].tracking?.[to]?.[attr])
        write(stack, last, to, attr, transfer(entry, 'destination'));
    }
  }
  for (const [stack, changes] of edits) for (const [index, cue] of changes) stack.cues[index] = cue;
}
