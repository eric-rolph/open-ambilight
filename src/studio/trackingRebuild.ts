import type { Cue } from './model';
import {
  attributeLabel, emitterCoverageConflict, instruction, preserveTrackingInterval,
  rowAttributes, type Attribute, type Instruction,
} from './tracking';
import { sameInstruction } from './trackingRange';

const tolerance = 0.01 + 1e-9;
const sameTime = (a: number, b: number) => Math.abs(a - b) <= tolerance;

// Live improvisations have no guaranteed match to a stored cue. Never send a
// Director draft around a protected interval. Only the verified stack may play.
export function directorPreviewReason(cues: readonly Cue[]): string | undefined {
  if (
    cues.some(
      (cue) =>
        cue.tracking &&
        Object.values(cue.tracking).some((row) => rowAttributes(row).some((attr) => row[attr]?.protected)),
    )
  ) {
    return 'Director is preview only while cues are protected. Use Keep cues to check the draft, then play the saved cue list.';
  }
}

// An edit can retain cue IDs, but orchestration produces fresh IDs each time.
// Never use row numbers or cue names. Two close hits need a unique match in
// both directions, unless an exact boundary or a stable ID resolves the tie.
export function destinations(before: readonly Cue[], after: readonly Cue[]): number[] {
  const unique = (cues: readonly Cue[]) => {
    const indices = new Map<string, number>();
    cues.forEach((cue, i) => indices.set(cue.id, indices.has(cue.id) ? -1 : i));
    return indices;
  };
  const byId = unique(after);
  const oldIds = unique(before);
  const available = after.flatMap((c, i) => (oldIds.has(c.id) || byId.get(c.id) === -1 ? [] : [i]));
  const unmatched = before.filter((c) => !byId.has(c.id));
  return before.map((c) => {
    if (oldIds.get(c.id) === -1) return -1;
    const stable = byId.get(c.id);
    if (stable !== undefined) return stable;
    const exact = available.filter((i) => after[i].time === c.time);
    if (exact.length)
      return exact.length === 1 && !unmatched.some((other) => other !== c && other.time === c.time)
        ? exact[0] : -1;
    const matches = available.filter((i) => sameTime(after[i].time, c.time));
    if (matches.length !== 1) return -1;
    const time = after[matches[0]].time;
    return unmatched.some((other) => other !== c && sameTime(other.time, time))
      ? -1
      : matches[0];
  });
}

/** Reattach explicit moves to fresh generated cues without sharing project data.
 * A regeneration may lose a boundary. Keep previewing, and check before committing. */
export function carryTracking(before: readonly Cue[], after: Cue[]): void {
  if (!before.some((c) => c.tracking)) return;
  destinations(before, after).forEach((to, i) => {
    const source = before[i].tracking;
    if (to < 0 || !source) return;
    // A generated cue may already have independent programming on the same
    // fixture. Keep those lanes. Only an exact collision favors the source.
    const generated = after[to].tracking;
    const tracking = structuredClone({ ...generated, ...source });
    if (generated)
      for (const id of Object.keys(source))
        if (Object.hasOwn(generated, id))
          tracking[id] = { ...structuredClone(generated[id]), ...tracking[id] };
    after[to] = { ...after[to], tracking };
  });
}

export interface TrackingConflict {
  code: 'boundary' | 'order' | 'instruction' | 'interval' | 'duration' | 'emitter';
  /** Zero-based cue indices. -1 means that side has no corresponding cue. */
  beforeIndex: number;
  afterIndex: number;
  fixtureId: string;
  attr: Attribute;
  message: string;
}

export interface TrackingRebuildReview {
  ok: boolean;
  total: number;
  carried: number;
  operator: number;
  locked: number;
  restores: number;
  added: number;
  conflicts: TrackingConflict[];
}

function visit(cue: Cue, fn: (id: string, attr: Attribute, move: Instruction) => void) {
  for (const [id, row] of Object.entries(cue.tracking ?? {}))
    for (const attr of rowAttributes(row)) {
      const move = row[attr];
      if (move) fn(id, attr, move);
    }
}

/** Counts are sparse instructions, never fixture or cue totals. A carried
 * instruction can still have an unsafe interval in the new score. */
export function reviewTrackingRebuild(
  before: readonly Cue[],
  after: readonly Cue[],
  beforeDuration?: number,
  afterDuration?: number,
): TrackingRebuildReview {
  const result: TrackingRebuildReview = {
    ok: true, total: 0, carried: 0, operator: 0, locked: 0, restores: 0, added: 0, conflicts: [],
  };
  function conflict(code: TrackingConflict['code'], beforeIndex: number, afterIndex: number,
    fixtureId: string, attr: Attribute, issue: string) {
    const cue = before[beforeIndex] ?? after[afterIndex];
    const message = `Tracking conflict at ${cue.time.toFixed(3)} s · ${cue.name} · ${fixtureId} · ${attributeLabel(attr)}. ` +
      issue + ' Keep the current cue timings or review the tracking instructions before replacing the score.';
    result.ok = false;
    result.conflicts.push({ code, beforeIndex, afterIndex, fixtureId, attr, message });
  }

  const sources = new Map<number, number>();
  let previous = -1;
  const matches = before.some(c => c.tracking) ? destinations(before, after) : [];
  matches.forEach((to, i) => {
    if (!before[i].tracking) return;
    visit(before[i], (id, attr, move) => {
      result.total++;
      if (move.owner === 'operator') result.operator++;
      if (move.protected) result.locked++;
      if (move.kind === 'restore') result.restores++;
      if (to < 0)
        conflict('boundary', i, -1, id, attr, 'The new score has no unique matching boundary.');
      else if (to <= previous)
        conflict('order', i, to, id, attr, 'The order of tracked cues changed.');
      else if (!sameInstruction(move, instruction(after[to], id, attr)))
        conflict('instruction', i, to, id, attr, 'The instruction would change or disappear.');
      // A new untracked boundary can end a path early without changing
      // either the stored move or the next explicit instruction on its lane.
      else if (move.keys && after[to].time + move.keys.at(-1)!.time >
          (after[to + 1]?.time ?? afterDuration ?? Infinity) + 1e-8)
        conflict('interval', i, to, id, attr, 'The new boundary would cut off the recorded motion.');
      else result.carried++;
    });
    if (to >= 0) {
      sources.set(to, i);
      previous = Math.max(previous, to);
    }
  });

  // Regeneration carries human work more conservatively than an explicit
  // assistant edit. An unlocked release frees the next cue. A protected
  // release or an operator's block still marks a deliberate hold.
  const held = new Map<string, { index: number; id: string; attr: Attribute; locked: boolean }>();
  after.forEach((cue, i) => {
    const source = sources.get(i) ?? -1;
    const old = before[source];
    visit(cue, (id, attr, move) => {
      const prior = instruction(old, id, attr);
      const key = attr + '/' + id;
      const active = held.get(key);
      const pinned = preserveTrackingInterval(prior, true);
      if (!prior) result.added++;
      if ((active || pinned || move.protected) && (!prior || !sameTime(cue.time, old.time))) {
        const who = active?.locked || move.protected ? 'A protected' : 'An operator';
        conflict('interval', active?.index ?? source, i, id, attr, who + ' ' + attr + ' interval would change.');
      }
      if (pinned) held.set(key, { index: source, id, attr, locked: !!prior?.protected });
      else held.delete(key);
    });
  });
  if (beforeDuration !== undefined && afterDuration !== undefined && !sameTime(beforeDuration, afterDuration))
    for (const { index, id, attr, locked } of held.values())
      conflict('duration', index, after.length - 1, id, attr,
        'The new duration changes ' + (locked ? 'a protected' : 'an operator') + ' interval.');
  const emitter = emitterCoverageConflict(before, after, false, tolerance, true, matches);
  if (emitter)
    conflict('emitter', emitter.beforeIndex, emitter.afterIndex, emitter.fixtureId, emitter.attr, emitter.message);
  return result;
}

/** Keep and preview share one check, run again against the current operator score on handoff. */
export function assertTrackingKept(
  before: readonly Cue[],
  after: readonly Cue[],
  beforeDuration?: number,
  afterDuration?: number,
): void {
  const review = reviewTrackingRebuild(before, after, beforeDuration, afterDuration);
  if (!review.ok) throw Error(review.conflicts[0].message);
}
