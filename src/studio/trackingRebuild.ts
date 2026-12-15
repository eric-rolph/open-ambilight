import type { Cue } from './model';
import { rowAttributes, instruction } from './tracking';

const sameTime = (a: number, b: number) => Math.abs(a - b) <= 0.01 + 1e-9;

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
function destinations(before: readonly Cue[], after: readonly Cue[]) {
  const byId = new Map(after.map((c, i) => [c.id, i]));
  const oldIds = new Set(before.map((c) => c.id));
  const available = after.flatMap((c, i) => (oldIds.has(c.id) ? [] : [i]));
  return before.map((c) => {
    if (!c.tracking) return -1;
    const stable = byId.get(c.id);
    if (stable !== undefined) return stable;
    const exact = available.find((i) => after[i].time === c.time);
    if (exact !== undefined) return exact;
    const matches = available.filter((i) => sameTime(after[i].time, c.time));
    if (matches.length !== 1) return -1;
    const time = after[matches[0]].time;
    return before.some((other) => other !== c && !byId.has(other.id) && sameTime(other.time, time))
      ? -1
      : matches[0];
  });
}

/** Reattach explicit moves to fresh generated cues without sharing project data.
 * A regeneration may lose a boundary. Keep previewing, and check before committing. */
export function carryTracking(before: readonly Cue[], after: Cue[]): void {
  if (!before.some((c) => c.tracking)) return;
  destinations(before, after).forEach((to, i) => {
    if (to >= 0) after[to].tracking = structuredClone(before[i].tracking);
  });
}

function conflict(cue: Cue, issue: string): never {
  throw Error(
    'Tracking conflict at ' +
      cue.time.toFixed(3) +
      ' s · ' +
      cue.name +
      '. ' +
      issue +
      ' Keep the current cue timings or review the tracking instructions before replacing the score.',
  );
}

/** Check a generated score, never a deliberate manual edit. Explicit records
 * survive intact. A protected move lasts to the next move on the same fixture
 * and lane (even a release), or to the end of the show. */
export function assertTrackingKept(
  before: readonly Cue[],
  after: readonly Cue[],
  beforeDuration?: number,
  afterDuration?: number,
): void {
  if (!before.some((c) => c.tracking)) return;
  const sources = new Map<number, number>();
  destinations(before, after).forEach((to, i) => {
    if (!before[i].tracking) return;
    if (to < 0 || sources.has(to)) conflict(before[i], 'The new score has no unique matching boundary.');
    sources.set(to, i);
  });

  const protectedLanes = new Map<string, Cue>();
  let previous = -1;
  after.forEach((cue, i) => {
    const index = sources.get(i);
    const old = index === undefined ? undefined : before[index];
    if (index !== undefined) {
      if (index <= previous) conflict(before[index], 'The order of tracked cues changed.');
      previous = index;
    }
    for (const [id, attrs] of Object.entries(old?.tracking ?? {})) {
      for (const lane of rowAttributes(attrs)) {
        const move = attrs[lane];
        if (!move) continue;
        const kept = instruction(cue, id, lane);
        if (
          !kept ||
          kept.value !== move.value ||
          kept.kind !== move.kind ||
          kept.owner !== move.owner ||
          kept.protected !== move.protected
        )
          conflict(old!, 'A ' + lane + ' instruction would change or disappear.');
      }
    }
    for (const [id, attrs] of Object.entries(cue.tracking ?? {})) {
      for (const lane of rowAttributes(attrs)) {
        const move = attrs[lane];
        if (!move) continue;
        const key = lane + '/' + id;
        const active = protectedLanes.get(key);
        if (
          (active || move.protected) &&
          (!old || !instruction(old, id, lane) || !sameTime(cue.time, old.time))
        )
          conflict(active ?? old ?? cue, 'A protected ' + lane + ' interval would change.');
        if (move.protected) protectedLanes.set(key, old ?? cue);
        else protectedLanes.delete(key);
      }
    }
  });
  if (
    beforeDuration !== undefined &&
    afterDuration !== undefined &&
    !sameTime(beforeDuration, afterDuration)
  ) {
    for (const start of protectedLanes.values())
      conflict(start, 'The new duration changes a protected interval.');
  }
}
