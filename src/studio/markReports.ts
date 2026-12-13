import { planMarks, type MarkPlan } from './marks';
import type { Show } from './model';
import { cueDuration } from './transition';

/** Scheduled GO intervals for a sequential stack at project tempo. Manual and
 * sound triggers leave the interval open. Follow includes all cue parts. */
export function stackMargins(show: Show) {
  const times = [0];
  const runs = [0];
  for (let i = 1; i < show.cues.length; i++) {
    const trigger = show.cues[i].trigger;
    if (!trigger || trigger.kind === 'hit') {
      times.push(0);
      runs.push(i);
      continue;
    }
    const interval =
      trigger.kind === 'beats'
        ? (trigger.value * 60) / show.bpm
        : trigger.value + (trigger.kind === 'follow' ? cueDuration(show.cues[i - 1]) : 0);
    times.push(times[i - 1] + interval);
    runs.push(runs[i - 1]);
  }
  return ({ status, source, target, ready }: MarkPlan) => {
    if (status !== 'ready' || runs[target] > source) return;
    return times[target] - times[source] - (ready - show.cues[source].time);
  };
}

type Conflict = {
  cueIndex: number;
  fixtureIndex: number;
  title: string;
  live: boolean;
  count: number;
  reasons: Map<string, number[]>;
};

/** Keep each destination actionable even when hundreds of heads share a window. */
export function markConflicts(show: Show) {
  const calls = planMarks(show);
  if (!calls.length) return [];
  const margin = stackMargins(show);
  const issues = new Map<string, Conflict>();
  for (const p of calls) {
    const early = -(margin(p) ?? 0);
    const live = p.status === 'ready';
    if (live && early <= 1e-6) continue;
    const key = p.target + '/' + p.status;
    const title = live
      ? 'Live stack calls the cue before the mark settles'
      : p.status === 'short'
        ? 'Short mark window · skipped'
        : 'Blocked mark · skipped';
    const issue = issues.get(key) ?? {
      title,
      cueIndex: p.target,
      fixtureIndex: p.fixture,
      live,
      count: 0,
      reasons: new Map<string, number[]>(),
    };
    const reason = live
      ? Number(early.toFixed(6)) + ' s early at ' + show.bpm + ' BPM from cue ' + (p.source + 1)
      : p.reason;
    if (!issue.reasons.has(reason)) issue.reasons.set(reason, []);
    issue.reasons.get(reason)!.push(p.fixture);
    issue.count++;
    issues.set(key, issue);
  }
  return Array.from(issues.values(), ({ title, cueIndex, fixtureIndex, live, count, reasons }) => {
    const lines = Array.from(reasons)
      .slice(0, 4)
      .map(([reason, ids]) => {
        const fixtures =
          ids.length === 1
            ? '#' + (ids[0] + 1) + ' ' + show.fixtures[ids[0]].name
            : ids
                .slice(0, 4)
                .map((i) => '#' + (i + 1))
                .join(', ') + (ids.length > 4 ? ' and ' + (ids.length - 4) + ' more' : '');
        return fixtures + ' · ' + reason;
      });
    if (reasons.size > 4) lines.push('See Mark calls for all conflicts.');
    const detail = 'Cue ' + (cueIndex + 1) + ' · ' + show.cues[cueIndex].name + ' · ' + lines.join(' / ');
    return { title, cueIndex, fixtureIndex, live, count, detail };
  });
}

export function reviewMarks(show: Show, warnings: string[]) {
  const issues = markConflicts(show);
  if (!issues.length) return;
  let conflicts = 0;
  let early = 0;
  for (const issue of issues) {
    if (issue.live) early += issue.count;
    else conflicts += issue.count;
  }
  warnings.push(
    'Review marks in preflight. Skipped on timeline · ' +
      conflicts +
      '. Early Live stack calls · ' +
      early +
      '. ' +
      issues[0].detail,
  );
}
