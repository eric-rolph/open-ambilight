import { zoomDemand } from './cadBeamPace';
import type { CadAdaptation } from './cadAdapt';
import { beamRig, deckAim, deckZoom } from './cadBeam';
import { solveBeamKeys, type BeamKey } from './cadBeamFollow';
import { solveWidthKeys, type WidthKey } from './cadBeamWidthFollow';
import { equipment as capability } from './equipment';
import { resolveSequence } from './executors';
import { goboWheels } from './goboSlots';
import type { Aim } from './heads';
import { planMarks } from './marks';
import type { Cue, Fixture, Layer, Show } from './model';
import { sampleCadCue } from './mvrCadPreview';
import { nativeLanes } from './nativeFrame';
import { asserted } from './playbackRules';
import { fieldKept } from './programFields';
import { cook } from './recipeDesk';
import { editTrackingBatch, instruction, trackedSource, trackingIssue, type Edit } from './tracking';
import type { TrackingKey } from './trackingKeys';
import { individualWindow, partFor } from './transition';
import type { TransferStep } from './transferHistory';

/** A single main cue, in metres from deck front left. Never persist the
 * derived motor values as replay instructions against a different mount. */
export type AimHold = { index: number; to: string; x: number; depth: number; diameter?: number; path?: BeamKey[]; widths?: WidthKey[] };
type Plans = ReadonlyMap<string, CadAdaptation>;
type Passage = { source: string; to: string; attributes: string[] };
const axes = ['pan', 'tilt'] as const;
const widthLanes = ['zoom', 'iris', 'frost'] as const;
type HoldLane = typeof axes[number] | typeof widthLanes[number];
const optics = [...widthLanes, 'gobo', ...goboWheels, ...nativeLanes] as const;

export function firstBeamCue(equipment: Show, plans: Plans): number | undefined {
  const starts = new Set<number>();
  for (const plan of plans.values()) {
    for (const r of plan.routes) {
      if (r.playback === undefined && optics.some(a => a === r.attribute)) starts.add(r.first - 1);
    }
  }
  return [...starts].sort((a,b) => a-b).find(i => activeBeamTransfers(equipment, plans, i).length);
}

// Reject sparse arrays, getters and extra fields before replaying a review.
// Each lane has its own clock, with both opening marks at GO.
function checkLane<T extends { time: number }>(
  keys: T[] | undefined, fields: string[], valid: (k: T, index: number) => boolean, problem: string,
) {
  if (!Array.isArray(keys) || Object.getPrototypeOf(keys) !== Array.prototype || keys.length < 2 || keys.length > 128 ||
      Reflect.ownKeys(keys).length !== keys.length + 1) throw Error(problem);
  let previous = -1;
  for (let i = 0; i < keys.length; i++) {
    const item = Object.getOwnPropertyDescriptor(keys, i);
    const k = item?.value as T | undefined;
    if (!item?.enumerable || !k || typeof k !== 'object' ||
        ![null, Object.prototype].includes(Object.getPrototypeOf(k)) ||
        Reflect.ownKeys(k).length !== fields.length || !fields.every(name => {
          const d = Object.getOwnPropertyDescriptor(k, name);
          return d?.enumerable && 'value' in d && Number.isFinite(d.value);
        }) || k.time > 3600 || (i ? k.time - previous < 0.01 - 1e-12 : k.time !== 0) ||
        !valid(k, i)) throw Error(problem);
    previous = k.time;
  }
}

export function assertAimHold(value: unknown): asserts value is AimHold {
  const p = value as AimHold;
  const fields = ['index', 'to', 'x', 'depth'];
  if (p && Object.hasOwn(p, 'diameter')) fields.push('diameter');
  if (p && Object.hasOwn(p, 'path')) fields.push('path');
  if (p && Object.hasOwn(p, 'widths')) fields.push('widths');
  if (
    !p || typeof p !== 'object' ||
    (Object.getPrototypeOf(p) !== Object.prototype && Object.getPrototypeOf(p) !== null) ||
    Reflect.ownKeys(p).length !== fields.length ||
    !fields.every(k => {
      const d = Object.getOwnPropertyDescriptor(p, k);
      return d?.enumerable && 'value' in d;
    }) ||
    !Number.isSafeInteger(p.index) || p.index < 0 || p.index >= 512 ||
    typeof p.to !== 'string' || !p.to.trim() || p.to.length > 128 ||
    (Object.hasOwn(p, 'diameter') && !(p.diameter !== undefined && Number.isFinite(p.diameter) && p.diameter > 0)) ||
    ![p.x, p.depth].every(n => Number.isFinite(n) && n >= 0 && n <= 1000)
  ) throw Error('Check the cue, receiving fixture and deck point in metres.');
  if (Object.hasOwn(p, 'path')) {
    checkLane(p.path, ['time', 'x', 'depth'], (k, i) =>
      (i > 0 || (k.x === p.x && k.depth === p.depth)) &&
      k.x >= 0 && k.x <= 1000 && k.depth >= 0 && k.depth <= 1000,
    'Use 2 to 128 deck marks starting at the opening mark at zero seconds, at least 0.01 s apart.');
  }
  if (Object.hasOwn(p, 'widths')) {
    if (!Object.hasOwn(p, 'path') || !Object.hasOwn(p, 'diameter'))
      throw Error('Timed diameters need a deck path and an opening beam diameter.');
    checkLane(p.widths, ['time', 'diameter'], (k, i) =>
      k.diameter > 0 && (i > 0 || k.diameter === p.diameter),
    'Use 2 to 128 positive diameters starting at the opening diameter at zero seconds, at least 0.01 s apart.');
  }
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

function supportedWidth(f: Fixture) {
  const { controls } = capability(f);
  return widthLanes.filter(lane => controls[lane]);
}

/** Check the uncorrected, muted revision. Deliberately leave ordinary
 * procedural motion under the new cue-only instruction. */
export function aimHoldIssue(equipment: Show, source: string, index: number, to: string): string | undefined {
  return holdIssue(equipment, source, index, to, false);
}

export function widthHoldIssue(equipment: Show, source: string, index: number, to: string): string | undefined {
  return holdIssue(equipment, source, index, to, true);
}

function holdIssue(equipment: Show, source: string, index: number, to: string, width: boolean): string | undefined {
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
  const lenses = width ? supportedWidth(f) : [];
  if (width && (!lenses.includes('zoom') || f.accessory?.angle !== undefined))
    return 'Choose a head with adjustable zoom and no fixed-angle accessory.';
  const lanes: HoldLane[] = [...axes, ...lenses];
  if (cue.arc?.locked || (next?.arc?.locked && lanes.some(a => !instruction(next, to, a))))
    return 'A locked cue would change. Review the hold and its release in Cues.';
  if (Object.hasOwn(cue.focus, to)) return 'This fixture already has a saved focus in this cue.';
  if (width && fieldKept(cue, 'arc.width')) return 'Review the protected cue width in Song arc.';
  for (const axis of lanes) {
    const prior = trackedSource(cues, index, to, axis);
    if (prior && (prior.index === index || prior.value !== null || prior.protected || prior.kind === 'block'))
      return 'Review existing ' + axis + ' tracking on this fixture first.';
    if ([cue, next].some(q => q && (partFor(q.transition, to, axis) || individualWindow(q.transition, to, axis))))
      return 'Review the individual ' + axis + ' timing or cue part first.';
  }
  for (const l of cue.layers) {
    if (!covers(l, f)) continue;
    if (l.point || l.focusPath?.active || l.links?.move || l.links?.point ||
        ['point', 'movement', 'phase', 'travel', 'focusPath'].some(k => fieldKept(l, k)) ||
        (fieldKept(l, 'choreography') && l.choreography?.keys.some(k =>
          k.travel !== undefined || k.phase !== undefined || k.spread !== undefined)))
      return 'Review the focus point, path or protected movement on “' + l.name + '” first.';
    if (width && (l.links?.beam || lenses.some(k => fieldKept(l, k) ||
        (fieldKept(l, 'choreography') && l.choreography?.keys.some(key => key[k] !== undefined)))))
      return 'Review the linked or protected zoom, iris or frost on “' + l.name + '” first.';
  }
  for (const r of cue.recipes ?? []) {
    const { p, members, steps } = cook(equipment.desk!, r, patch);
    if (!members.some(m => m.id === to)) continue;
    if (lanes.some(a => a === p.attr)) return 'A recipe controls this fixture’s ' + p.attr + '.';
    if (width && optics.some(a => a === p.attr) && steps.some(step => step.value !== steps[0].value))
      return 'A changing optical recipe can obscure or split the beam. Review the preset first.';
  }
  // A future mark can own the whole dark interval and sample the pose of
  // the last lit cue. Plan with this receiver enabled in a virtual copy.
  const marked = (q: Cue) => lanes.some(a => q.marks?.[to]?.lanes?.includes(a));
  if (cues.some(marked)) {
    const virtual = { ...equipment, fixtures: fixtures.map(unit => unit === f ? { ...unit, enabled: true } : unit) };
    if (marked(cue) || planMarks(virtual).some(m => m.id === to && marked(cues[m.target]) &&
        (m.mark.from === cue.id || (m.dark >= 0 && index >= m.dark - 1 && index <= m.target))))
      return 'Review this fixture’s move-in-black mark before changing aim.';
  }
  for (const x of executors) {
    const { steps } = resolveSequence(x, executors);
    if (steps.some(q => lanes.some(a => instruction(q, to, a) || (q.assert !== 'all' && asserted(q, to, a))) ||
        (x.motion && x.trackingPriority === undefined && q.layers.some(l => covers(l, f)))))
      return 'Playback ' + x.slot + ' can claim this fixture’s ' + (width ? 'position or optics.' : 'position.');
  }
  if (equipment.take?.some(({ target: t }) => t?.fixture === to &&
      (t.attr === 'all' || lanes.some(a => a === t.attr))))
    return 'Review the recorded playback claim on this fixture first.';
}

// Recall at GO with the engine's real aperture stops, masks, recipes and
// fixture defaults. Ignore fades, audio and independent playback. Never
// read the parked pose left in the frame when a master is at zero.
function entryFrame(show: Show, index: number, receivers: ReadonlySet<string>) {
  if (!Number.isSafeInteger(index) || !show.cues[index]) throw Error('Choose a main cue for beam width.');
  const fixtures = show.fixtures.map(f => {
    if (!receivers.has(f.id)) return f;
    if (!show.master || !show.levels[f.group]) throw Error('Raise the virtual master to review beam width.');
    return { ...f, enabled: true };
  });
  return sampleCadCue({ ...show, fixtures }, { index }, 0).motor.aim;
}

function opening(frame: ReadonlyMap<string, Aim>, to: string) {
  const aim = frame.get(to);
  if (!aim) throw Error('Review this head’s opening optics in rehearsal.');
  return aim;
}

/** The width hold freezes only mapped iris and frost at their fitted cue
 * entry values. The moving layer and its keys remain untouched for others. */
export function holdOptics(equipment: Show, index: number, to: string): Aim {
  return opening(entryFrame(equipment, index, new Set([to])), to);
}

// Prepare one virtual entry per cue, even for many heads. Keep only the
// current frame. These local snapshots never follow subsequent edits.
function openings(show: Show, holds: AimHold[]) {
  const targets = new Map<number, Set<string>>();
  for (const { index, to, diameter } of holds) {
    if (diameter === undefined) continue;
    const receivers = targets.get(index) ?? new Set<string>();
    receivers.add(to);
    targets.set(index, receivers);
  }
  let previous = -1, frame: ReadonlyMap<string, Aim>;
  return (index: number, to: string) => {
    if (previous !== index) frame = entryFrame(show, index, targets.get(index)!);
    previous = index;
    return opening(frame, to);
  };
}

type Lane = { attr: HoldLane; value: number; keys?: TrackingKey[] };

// Re-solve both the opening and the entire trajectory against this patch.
// Only pan and tilt share a clock. Never quantize a lens event to a deck mark.
function solveHold(show: Show, rig: ReturnType<typeof beamRig>, hold: AimHold, entry: ReturnType<typeof openings>) {
  const { index, to, x, depth, path, diameter, widths } = hold;
  const length = (show.cues[index + 1]?.time ?? show.duration) - show.cues[index].time;
  if (path && path.at(-1)!.time > length) throw Error('Keep every mark within this cue.');
  if (widths && widths.at(-1)!.time > length) throw Error('Keep every timed diameter within this cue.');
  const solved = path && solveBeamKeys(rig, to, path);
  const aim = solved?.[0] ?? deckAim(rig, to, { x, depth });
  const lanes: Lane[] = axes.map(attr => ({
    attr, value: aim[attr],
    keys: path && solved ? path.map(({ time }, i) => ({ time, value: solved[i][attr] })) : undefined,
  }));
  if (diameter !== undefined) {
    const pose = entry(index, to);
    const keys = widths && solveWidthKeys(rig, to, path!, widths, pose);
    const rate = rig.heads.get(to)!.f.zoomRate;
    if(keys && rate!==undefined) {
      const demand=zoomDemand(keys,rate);
      if(demand.over)throw Error('Cue '+(index+1)+' needs '+demand.peak.toFixed(2)+'°/s at +'+keys[demand.index].time.toFixed(3)+' s. Fit the width marks to the '+rate+'°/s zoom limit.');
    }
    const zoom = keys ? keys[0].value : deckZoom(rig, to, { x, depth }, diameter, pose).zoom;
    const values = { zoom, iris: pose.iris ?? 1, frost: pose.frost ?? 0 };
    for (const attr of supportedWidth(rig.heads.get(to)!.f))
      lanes.push({ attr, value: values[attr], keys: attr === 'zoom' ? keys : undefined });
  }
  return lanes;
}

/** After a rescore, a change of masks or optical recipes can invalidate
 * the diameter even if the original tracking is still present. */
export function assertWidthsKept(show: Show, adaptations?: Plans) {
  const holds: AimHold[] = [];
  for (const plan of adaptations?.values() ?? []) {
    for (const hold of plan.holds ?? []) {
      assertAimHold(hold);
      if (hold.diameter !== undefined) holds.push(hold);
    }
  }
  holds.sort((a, b) => a.index - b.index);
  if (!holds.length) return;
  const rig = beamRig(show);
  const entry = openings(show, holds);
  for (const hold of holds) {
    const { index, to } = hold;
    const pose = entry(index, to);
    for (const { attr, value, keys } of solveHold(show, rig, hold, entry)) {
      const move = instruction(show.cues[index], to, attr);
      if (!move?.protected || move.owner !== 'operator' || move.kind !== 'move' ||
          move.value !== value || pose[attr] !== value || move.keys?.length !== keys?.length ||
          keys?.some((k, i) => k.time !== move.keys?.[i]?.time || k.value !== move.keys?.[i]?.value))
        throw Error('The revised optics would change a held beam. Review cue ' + (index + 1) + '.');
    }
  }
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
      holds.push({ source, ...point });
    }
  }
  if (!holds.length) return equipment;
  const rig = beamRig(equipment);
  const entry = openings(equipment, holds);
  const edits: Edit[] = [];
  // Validate every hold against the same original. Adjacent holds share a
  // boundary, so write in cue order regardless of the saved decision order.
  let previous = -1, routes: Passage[] = [];
  for (const hold of holds.sort((a, b) => a.index - b.index)) {
    const { source, index, to, diameter } = hold;
    if (previous !== index) routes = activeBeamTransfers(equipment, adaptations!, index);
    previous = index;
    if (!routes.some(r => r.source === source && r.to === to))
      throw Error('No active optical transfer for this deck correction. Review the receiver and cue.');
    const issue = holdIssue(equipment, source, index, to, diameter !== undefined);
    if (issue) throw Error(issue);
    const f = rig.heads.get(to)!.f;
    for (const { attr, value, keys } of solveHold(equipment, rig, hold, entry)) {
      for (const key of keys ?? [{ value }]) {
        const problem = trackingIssue(f, attr, key.value);
        if (problem) throw Error(problem);
      }
      edits.push({ index, id: to, attr, value, ...(keys ? {keys} : {}), operation: 'only', owner: 'operator', protect: true });
    }
  }
  return { ...equipment, cues: editTrackingBatch(equipment.cues, edits) };
}
