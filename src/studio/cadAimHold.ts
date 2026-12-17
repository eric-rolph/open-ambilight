import type { CadAdaptation } from './cadAdapt';
import { beamRig, deckAim } from './cadBeam';
import { resolveSequence } from './executors';
import { goboWheels } from './goboSlots';
import { planMarks } from './marks';
import type { Cue, Fixture, Layer, Show } from './model';
import { nativeLanes } from './nativeFrame';
import { asserted } from './playbackRules';
import { fieldKept } from './programFields';
import { cook } from './recipeDesk';
import { editTrackingBatch, instruction, trackedSource, trackingIssue, type Edit } from './tracking';
import { individualWindow, partFor } from './transition';
import type { TransferStep } from './transferHistory';

/** A single main cue, in metres from deck front left. Never persist the
 * derived motor values as replay instructions against a different mount. */
export type AimHold = { index: number; to: string; x: number; depth: number };
type Plans = ReadonlyMap<string, CadAdaptation>;
type Passage = { source: string; to: string; attributes: string[] };
const axes = ['pan', 'tilt'] as const;
const optics = ['zoom', 'gobo', ...goboWheels, ...nativeLanes] as const;

export function firstBeamCue(equipment: Show, plans: Plans): number | undefined {
  const starts = new Set<number>();
  for (const plan of plans.values()) {
    for (const r of plan.routes) {
      if (r.playback === undefined && optics.some(a => a === r.attribute)) starts.add(r.first - 1);
    }
  }
  return [...starts].sort((a,b) => a-b).find(i => activeBeamTransfers(equipment, plans, i).length);
}

export function assertAimHold(value: unknown): asserts value is AimHold {
  const p = value as AimHold;
  if (
    !p || typeof p !== 'object' ||
    (Object.getPrototypeOf(p) !== Object.prototype && Object.getPrototypeOf(p) !== null) ||
    Reflect.ownKeys(p).length !== 4 ||
    !['index', 'to', 'x', 'depth'].every(k => {
      const d = Object.getOwnPropertyDescriptor(p, k);
      return d?.enumerable && 'value' in d;
    }) ||
    !Number.isSafeInteger(p.index) || p.index < 0 || p.index >= 512 ||
    typeof p.to !== 'string' || !p.to.trim() || p.to.length > 128 ||
    ![p.x, p.depth].every(n => Number.isFinite(n) && n >= 0 && n <= 1000)
  ) throw Error('Check the cue, receiving fixture and deck point in metres.');
}

// An older route in the history, a copied block or a generated release is
// not permission to repoint this fixture. Match the effective instruction
// to its own last transfer, including the cue and playback that originated it.
function activeOptics(cues: Cue[], index: number, f: Fixture, slot?: number) {
  const transfers: TransferStep[] = [];
  for (const attr of optics) {
    const move = trackedSource(cues, index, f.id, attr);
    const step = move?.transfers?.at(-1);
    if (!move || !step || step.generated || step.playback !== slot || step.attribute !== attr ||
        !move.protected || move.value == null || move.value !== (step.toValue ?? step.value) ||
        move.kind !== step.kind || move.owner !== step.owner ||
        step.first !== move.index + 1 || step.cue !== cues[move.index].id ||
        step.to.id !== f.id || step.to.mode !== f.personality?.catalog ||
        step.to.universe !== f.dmxUniverse || step.to.start !== f.dmxChannel) continue;
    transfers.push(step);
  }
  return transfers;
}

/** Rehearsal can inspect independent playbacks too. Only the main stack
 * accepts a correction. Check the proposed routes, not just their history. */
export function activeBeamTransfers(equipment: Show, plans: Plans, index: number, slot?: number): Passage[] {
  const cues = slot === undefined ? equipment.cues : equipment.executors?.find(x => x.slot === slot)?.steps;
  if (!Number.isSafeInteger(index) || !cues?.[index]) return [];
  const patch = new Map(equipment.fixtures.map(f => [f.id, f]));
  const rows: Passage[] = [];
  for (const [source, plan] of plans) {
    const routes = new Map<string, Set<string>>();
    for (const r of plan.routes) {
      if (r.playback !== slot || r.first > index + 1) continue;
      const keys = routes.get(r.to) ?? new Set<string>();
      keys.add(r.first + '/' + r.attribute);
      routes.set(r.to, keys);
    }
    for (const [to, keys] of routes) {
      const f = patch.get(to);
      if (!f) continue;
      const attributes = activeOptics(cues, index, f, slot)
        .filter(t => t.from.id === source && keys.has(t.first + '/' + t.attribute))
        .map(t => t.attribute);
      if (attributes.length) rows.push({ source, to, attributes });
    }
  }
  return rows;
}

function covers(l: Layer, f: Fixture) {
  return l.enabled && l.level && (l.mask ? l.mask.includes(f.id) : l.target === 'all' || l.target === f.group);
}

function timing(q: Cue, id: string) {
  return axes.some(a => partFor(q.transition, id, a) || individualWindow(q.transition, id, a));
}

/** Check the uncorrected, muted revision. Deliberately leave ordinary
 * procedural motion under the new cue-only instruction. */
export function aimHoldIssue(equipment: Show, source: string, index: number, to: string): string | undefined {
  const { cues, fixtures, executors = [] } = equipment;
  const cue = cues[index], next = cues[index + 1];
  const patch = new Map(fixtures.map(f => [f.id, f]));
  const f = patch.get(to), from = patch.get(source);
  if (!Number.isSafeInteger(index) || !cue || !f || !from || source === to ||
      f.enabled || from.enabled || patch.size !== fixtures.length)
    return 'Choose a main cue and a muted transfer in the staged patch.';
  const transfers = activeOptics(cues, index, f);
  if (!transfers.some(t => t.from.id === source))
    return 'No active optical transfer to this fixture in this cue.';
  if (transfers.some(t => t.from.id !== source))
    return 'This head also carries optics from another source. Choose separate receivers.';
  if (cue.arc?.locked || (next?.arc?.locked && axes.some(a => !instruction(next, to, a))))
    return 'A locked cue would change. Review the hold and its release in Cues.';
  if (Object.hasOwn(cue.focus, to)) return 'This fixture already has a saved focus in this cue.';
  for (const axis of axes) {
    const prior = trackedSource(cues, index, to, axis);
    if (prior && (prior.index === index || prior.value !== null || prior.protected || prior.kind === 'block'))
      return 'Review existing ' + axis + ' tracking on this fixture first.';
  }
  if (timing(cue, to) || (next && timing(next, to)))
    return 'Review the individual position timing or cue part before changing aim.';
  for (const l of cue.layers) {
    if (!covers(l, f)) continue;
    if (l.point || l.focusPath?.active || l.links?.move || l.links?.point ||
        ['point', 'movement', 'phase', 'travel', 'focusPath'].some(k => fieldKept(l, k)) ||
        (fieldKept(l, 'choreography') && l.choreography?.keys.some(k =>
          k.travel !== undefined || k.phase !== undefined || k.spread !== undefined)))
      return 'Review the focus point, path or protected movement on “' + l.name + '” first.';
  }
  for (const r of cue.recipes ?? []) {
    const { p, members } = cook(equipment.desk!, r, patch);
    if ((p.attr === 'pan' || p.attr === 'tilt') && members.some(m => m.id === to))
      return 'A recipe controls this fixture’s position.';
  }
  // A future mark can own the whole dark interval and sample the pose of
  // the last lit cue. Plan with this receiver enabled in a virtual copy.
  const marked = (q: Cue) => axes.some(a => q.marks?.[to]?.lanes?.includes(a));
  if (cues.some(marked)) {
    const virtual = { ...equipment, fixtures: fixtures.map(unit => unit === f ? { ...unit, enabled: true } : unit) };
    if (marked(cue) || planMarks(virtual).some(m => m.id === to && marked(cues[m.target]) &&
        (m.mark.from === cue.id || (m.dark >= 0 && index >= m.dark - 1 && index <= m.target))))
      return 'Review this fixture’s move-in-black mark before changing aim.';
  }
  for (const x of executors) {
    const { steps } = resolveSequence(x, executors);
    if (steps.some(q => axes.some(a => instruction(q, to, a) || (q.assert !== 'all' && asserted(q, to, a))) ||
        (x.motion && x.trackingPriority === undefined && q.layers.some(l => covers(l, f)))))
      return 'Playback ' + x.slot + ' can claim this fixture’s position.';
  }
  if (equipment.take?.some(({ target: t }) => t?.fixture === to &&
      (t.attr === 'all' || t.attr === 'pan' || t.attr === 'tilt')))
    return 'Review the recorded position claim on this fixture first.';
}

export function applyAimHolds(equipment: Show, adaptations?: Plans): Show {
  const holds: (AimHold & { source: string })[] = [];
  const seen = new Set<string>();
  for (const [source, plan] of adaptations ?? []) {
    if (!Object.hasOwn(plan, 'holds')) continue;
    const points = plan.holds;
    if (!Array.isArray(points) || !points.length || points.length > plan.routes.length * equipment.cues.length)
      throw Error('Review the cue-only deck corrections for this transfer.');
    for (const point of points) {
      assertAimHold(point);
      const { index, to, x, depth } = point;
      if (!equipment.cues[index] || x > equipment.venue.width || depth > equipment.venue.depth)
        throw Error('Choose a main cue and a point inside the deck.');
      const key = index + '/' + to;
      if (seen.has(key)) throw Error('Choose only one deck point per receiver and cue.');
      seen.add(key);
      holds.push({ source, index, to, x, depth });
    }
  }
  if (!holds.length) return equipment;
  const rig = beamRig(equipment);
  const edits: Edit[] = [];
  // Validate every hold against the same original. Adjacent holds share a
  // boundary, so write in cue order regardless of the saved decision order.
  let previous = -1, routes: Passage[] = [];
  for (const { source, index, to, x, depth } of holds.sort((a, b) => a.index - b.index)) {
    if (previous !== index) routes = activeBeamTransfers(equipment, adaptations!, index);
    previous = index;
    if (!routes.some(r => r.source === source && r.to === to))
      throw Error('No active optical transfer for this deck correction. Review the receiver and cue.');
    const issue = aimHoldIssue(equipment, source, index, to);
    if (issue) throw Error(issue);
    const aim = deckAim(rig, to, { x, depth });
    for (const attr of axes) {
      const value = aim[attr];
      const problem = trackingIssue(rig.heads.get(to)!.f, attr, value);
      if (problem) throw Error(problem);
      edits.push({ index, id: to, attr, value, operation: 'only', owner: 'operator', protect: true });
    }
  }
  return { ...equipment, cues: editTrackingBatch(equipment.cues, edits) };
}
