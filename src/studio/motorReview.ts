import type { Landing, TravelCheck } from './referenceTravel';

export type MotorReview = { improved: number[]; conflicts: number[] };

// Compare the same physical axes, even if the worst mover changes and the
// headline error falls. A different end pose is a different design.
function worse(a: TravelCheck, b: TravelCheck) {
  return (
    (!a.clipped && b.clipped) ||
    (!a.issue && b.issue) ||
    b.late > a.late + 0.00001 ||
    b.panError > a.panError + 0.05 ||
    b.tiltError > a.tiltError + 0.05 ||
    Math.abs(b.targetPan - a.targetPan) > 0.01 ||
    Math.abs(b.targetTilt - a.targetTilt) > 0.01
  );
}

/** Physical fixture ordinals per native cue. An improvement on one yoke
 * cannot excuse drift on another, or drift on its own second axis. */
export function reviewMotors(before: Landing[], after: Landing[]) {
  const rows = new Map(after.map((r) => [r.index, r]));
  if (rows.size !== after.length || before.length !== after.length)
    throw Error('Cue coverage changed. Rehearse the draft again.');
  const details = new Map<number, { improved: Set<number>; conflicts: Set<number> }>();
  for (const a of before) {
    const b = rows.get(a.index);
    if (!b || a.go !== b.go || a.at !== b.at || a.checks.length !== b.checks.length)
      throw Error('Arrival coverage changed. Rehearse the draft again.');
    if (details.has(a.index)) throw Error('Cue coverage changed. Rehearse the draft again.');
    const motors = new Map(b.checks.map((r) => [r.fixture, r]));
    const improved = new Set<number>(),
      conflicts = new Set<number>();
    for (const f of a.checks) {
      const next = motors.get(f.fixture);
      if (!next) throw Error('Motor coverage changed. Rehearse the draft again.');
      motors.delete(f.fixture);
      if (worse(f, next)) conflicts.add(f.fixture);
      else if (f.issue && (!next.issue || next.lag < f.lag - 0.05 || next.late < f.late - 0.00001))
        improved.add(f.fixture);
    }
    details.set(a.index, { improved, conflicts });
  }
  return details;
}

export function reviewMoves(before: Landing[], after: Landing[]): MotorReview {
  const improved: number[] = [],
    conflicts: number[] = [];
  for (const [index, review] of reviewMotors(before, after)) {
    if (review.conflicts.size) conflicts.push(index);
    else if (review.improved.size) improved.push(index);
  }
  return { improved, conflicts };
}
