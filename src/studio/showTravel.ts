import type { Show } from './model';
import { hasMotor } from './fixtureRates';
import { cueDuration } from './transition';
import { csv } from './tourData';
import { travelBatches } from './travelAudit';
import {
  assessLanding,
  travelColumns,
  travelFields,
  type Landing,
  type TravelProbe,
} from './referenceTravel';

export type ShowTravelRow = Landing & { interrupted: boolean };

function landing(show: Show, index: number) {
  const cue = show.cues[index];
  const go = cue.time,
    end = go + cueDuration(cue);
  const next = show.cues[index + 1]?.time;
  const boundary = next ?? show.duration;
  // The next GO owns its exact timestamp, including on a hard cut. A fade
  // that ends exactly there has its full duration but must sample just before.
  const prior = next === undefined ? boundary : Math.max(go, boundary - 1e-7);
  const at = end >= boundary ? prior : end;
  return { index, go, at, interrupted: end > boundary + 1e-8 };
}

/** Native cue timeline in show seconds. Preserve actual cue ordinals in
 * every fixture check even when the operator picks a noncontiguous subset. */
export async function showTravel(
  show: Show,
  indices: number[],
  signal: AbortSignal,
  probe?: TravelProbe,
  progress?: (done: number, total: number) => void,
): Promise<ShowTravelRow[]> {
  signal.throwIfAborted();
  if (indices.some((i) => !Number.isInteger(i) || !show.cues[i]))
    throw Error('Choose existing cues to rehearse.');
  const selected = [...new Set(indices)].filter((i) => i > 0).sort((a, b) => a - b);
  const motors = show.master
    ? show.fixtures.filter((f) => f.enabled && show.levels[f.group] && hasMotor(f)).length
    : 0;
  // A retained draft and proposal each have one detailed row per axis pair.
  // Unlike a fixed cue limit, this allows all 511 arrivals on a 500-head rig.
  const capacity = Math.floor(262144 / Math.max(1, motors));
  if (selected.length > capacity) throw Error('Rehearse up to ' + capacity + ' cues at a time on this rig.');
  const times = selected.map((index) => landing(show, index));
  const report: ShowTravelRow[] = [];
  let done = 0;
  progress?.(0, times.length);
  await travelBatches(
    show,
    times,
    signal,
    (i, checks) => {
      const t = times[i];
      report[i] = { ...assessLanding(show, t, checks), interrupted: t.interrupted };
      progress?.(++done, times.length);
    },
    probe,
  );
  return report;
}

export function showTravelCsv(show: Show, rows: ShowTravelRow[], proposal?: ShowTravelRow[]) {
  const header = [...travelColumns, 'Cue ID', 'Interrupted'];
  header[1] = 'Cue';
  const chunks = [csv([header])];
  // Encode one landing at a time to avoid a second full report in memory.
  const write = (version: string, items: ShowTravelRow[]) => {
    for (const row of items) {
      const cue = show.cues[row.index];
      if (!row.checks.length) continue;
      const lines = row.checks.map((r) => [
        version,
        row.index + 1,
        cue.name,
        ...travelFields(show, row, r),
        cue.id,
        row.interrupted ? 'Yes' : 'No',
      ]);
      chunks.push(csv(lines).slice(1));
    }
  };
  write('Draft', rows);
  if (proposal) write('Proposal', proposal);
  return chunks.join('');
}
