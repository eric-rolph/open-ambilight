import { hasMotor } from './fixtureRates';
import { planMarks } from './marks';
import { clamp, type Cue, type Show } from './model';
import { partOwners } from './partClocks';
import type { Landing } from './referenceTravel';
import { timingBudget } from './timingBudget';
import { cueDuration, individualWindow, type CuePart } from './transition';

type Checked = Landing & { interrupted?: boolean };
type Skipped = { index: number; reason: string };
type Interval = { id: string; min: number; max: number };
const epsilon = 0.00001;

function protectedCue(show: Show, row: Checked) {
  const q = show.cues[row.index];
  if (!q || !Number.isInteger(row.index)) return 'Run the check on an existing cue.';
  if (!row.index) return 'The opening cue has no preceding move.';
  if (q.arc?.locked) return 'Unlock this cue in Song arc to edit it.';
  if (
    show.referencePassages?.some(
      (p) => p.ids.includes(q.id) || (q.time >= p.start && q.time < +(p.start + p.length).toFixed(5)),
    )
  )
    return 'Adjust this saved passage in Reference studio.';
  if (!q.fade) return 'A cut leaves no fade time for a motor lead.';
  const end = show.cues[row.index + 1]?.time ?? show.duration;
  if (row.interrupted || q.time + cueDuration(q) > end + epsilon)
    return 'The next cue or show end interrupts this fade.';
  if (cueDuration(q) > q.fade + epsilon)
    return 'A part extends past the base fade. Review the position clock in Cue timing.';
  if (!(Math.abs(row.go - q.time) <= epsilon && Math.abs(row.at - q.time - q.fade) <= epsilon))
    return 'Check the current base fade arrival before fitting this cue.';
  if (q.marks) return 'Review this cue in Move in black.';
  const t = q.transition;
  if (t?.position || t?.landPosition === false) return 'This cue already has manual position timing.';
  // The phase switch is shared by every full position part. Turning it on
  // for just one fixture would also phase-shift the other part owners.
  if (!t?.landPosition && t?.parts?.some((p) => p.lanes.includes('position')))
    return 'An existing position part uses the live phase of the path.';
  if (!row.issues) return 'No late or clipped motors at this arrival.';
}

/** A part may serve every head with an overlapping interval. Take heads
 * in order of minimum move time and intersect compatible rate budgets.
 * This avoids spending one of the 99 part numbers on each of hundreds of heads. */
function motorParts(q: Cue, intervals: Interval[]) {
  const used = new Set(q.transition?.parts?.map((p) => p.number));
  const parts: CuePart[] = [];
  let next = 1;
  const byStart = intervals.sort((a, b) => a.min - b.min || a.max - b.max);
  for (let i = 0; i < byStart.length;) {
    while (used.has(next)) next++;
    if (next > 99) return;
    const first = byStart[i++];
    let { min, max } = first;
    const fixtures = [first.id];
    while (i < byStart.length && byStart[i].min <= max) {
      const item = byStart[i++];
      min = item.min;
      max = Math.min(max, item.max);
      fixtures.push(item.id);
    }
    // Leave the simulated yoke up to half a second to settle, while
    // retaining at least half of a short fade for the move itself.
    const preferred = q.fade - Math.min(0.5, q.fade / 2);
    parts.push({
      number: next++,
      name: 'Motor lead',
      fixtures,
      lanes: ['position'],
      delay: 0,
      duration: clamp(+preferred.toFixed(5), min, max),
      ease: 'linear',
    });
  }
  return parts;
}

/** Draft only. The caller re-runs the original audit to check acceleration,
 * changing target poses, and carry-over into neighbouring arrivals. */
export function fitMotorTiming(
  show: Show,
  rows: Checked[],
): { show: Show; changed: number[]; skipped: Skipped[] } {
  const changed: number[] = [],
    skipped: Skipped[] = [];
  const cues = show.cues.slice();
  const selection = new Map(rows.map((row) => [row.index, row]));
  const account = selection.size > 1 ? timingBudget(show, selection.keys()) : undefined;
  const marks = planMarks(show).filter((m) => m.dark >= 0);
  for (const [index, row] of selection) {
    const q = cues[index];
    const skip = (reason: string) => {
      if (q) account?.(q);
      skipped.push({ index, reason });
    };
    const reason = protectedCue(show, row);
    if (reason) {
      skip(reason);
      continue;
    }
    const t = q.transition;
    const owners = partOwners(t);
    const marked = new Set(marks.filter((m) => index >= m.dark && index < m.target).map((m) => m.id));
    const intervals: Interval[] = [];
    const reasons = new Set<string>();
    for (const c of row.checks) {
      if (!c.issue) continue;
      const f = show.fixtures[c.fixture];
      if (!f?.enabled || !hasMotor(f)) continue;
      if (Object.hasOwn(Object.prototype, f.id)) {
        reasons.add('This fixture ID is reserved and cannot own a cue part.');
        continue;
      }
      if (c.clipped) {
        reasons.add('Check clipped travel limits.');
        continue;
      }
      if (marked.has(f.id)) {
        reasons.add('Move in black owns this dark interval.');
        continue;
      }
      const part = owners?.get(f.id);
      if (
        part?.pan ||
        part?.tilt ||
        individualWindow(t, f.id, 'pan') ||
        individualWindow(t, f.id, 'tilt') ||
        t?.groups?.[f.group] ||
        (t?.stagger && t.order && t.order !== 'together')
      ) {
        reasons.add('Preserved manual position or group timing.');
        continue;
      }
      // Speeds can differ across the rig. Charge the slower concurrent axis
      // and honour the operator's settling delay before the original arrival.
      const min = Math.ceil(Math.max(0.05, c.rateSeconds) * 1e5 - 1e-8) / 1e5;
      const max = Math.floor((q.fade - Math.max(0.05, c.settle)) * 1e5 + 1e-8) / 1e5;
      if (!(min <= max)) {
        reasons.add('The fade is too short for travel and settling.');
        continue;
      }
      intervals.push({ id: f.id, min, max });
    }
    if (!intervals.length) {
      skip([...reasons].join(' ') || 'No eligible moving fixtures in the check.');
      continue;
    }
    const parts = motorParts(q, intervals);
    if (!parts) {
      skip('No free part numbers for the required motor timings.');
      continue;
    }
    cues[index] = { ...q, transition: { ...t, landPosition: true, parts: [...(t?.parts ?? []), ...parts] } };
    account?.(cues[index]);
    changed.push(index);
  }
  return { show: changed.length ? { ...show, cues } : show, changed, skipped };
}
