import { planMarks, type MarkPlan } from './marks';
import { stackMargins } from './markReports';
import { callNumber } from './callNumbers';
import type { Show } from './model';

type Review = { label: string; before?: string; after?: string; previewTime?: number; warning?: boolean };
type Described = { fixture: number; description: string; previewTime?: number; warning: boolean };
function describe(show: Show, useCalls = false) {
  const byCue = new Map<string, Map<string, Described>>();
  if (!show.cues.some((c) => c.marks)) return byCue;
  const live = stackMargins(show);
  const number = (i: number) => useCalls ? callNumber(show.cues[i], i) : i + 1;
  const numbers = new Map(show.cues.map((c, i) => [c.id, number(i)]));
  const sec = (t: number) => +t.toFixed(6) + ' s';
  for (const plan of planMarks(show)) {
    const { mark, id, fixture, target, status, source } = plan;
    const mode =
      mark.mode === 'defined'
        ? 'From cue ' + (numbers.get(mark.from!) ?? 'missing')
        : (mark.mode === 'early' ? 'Early' : 'Late') + (source >= 0 ? ' from cue ' + number(source) : '');
    const shortfall = -(live(plan) ?? 0);
    const warning = shortfall > 1e-6;
    const description = [
      result(plan) + (warning ? ' · Live GO ' + sec(shortfall) + ' early' : ''),
      mode,
      mark.lanes.join(', '),
      sec(mark.delay) + ' delay',
      sec(mark.duration) + ' move',
      sec(mark.settle) + ' settle',
    ].join(' · ');
    const destination = show.cues[target].id;
    let rows = byCue.get(destination);
    if (!rows) byCue.set(destination, (rows = new Map()));
    rows.set(id, {
      fixture: fixture + 1,
      description,
      warning: warning || status !== 'ready',
      previewTime: status === 'ready' ? (plan.start + plan.end) / 2 : undefined,
    });
  }
  return byCue;
}

function result(plan: MarkPlan) {
  if (plan.status === 'ready')
    return 'Ready at ' + +plan.ready.toFixed(3) + ' s · ' + +plan.margin.toFixed(3) + ' s spare';
  return (plan.status === 'blocked' ? 'Blocked' : 'Short') + ' · skipped · ' + plan.reason;
}

// Group only identical before/after pairs. Recalculate both schedules, since
// other cue edits can change an authored mark's source or make it unusable.
export function markReview(show: Show, previous?: Show, options: { includeWarnings?: boolean; useCalls?: boolean } = {}) {
  const newer = describe(show, options.useCalls);
  const older = previous && describe(previous, options.useCalls);
  const rows = new Map<number, (Review & { count: number })[]>();
  for (const [i, cue] of show.cues.entries()) {
    const before = older?.get(cue.id);
    const after = newer.get(cue.id);
    if (!before && !after) continue;
    const groups = new Map<string, { row: Review; targets: number[] }>();
    for (const id of new Set([...(before?.keys() ?? []), ...(after?.keys() ?? [])])) {
      const a = before?.get(id);
      const b = after?.get(id);
      if (a?.description === b?.description && !(options.includeWarnings && b?.warning)) continue;
      const key = JSON.stringify([a?.description, b?.description]);
      let group = groups.get(key);
      if (!group) {
        group = {
          row: {
            label: '',
            before: a?.description,
            after: b?.description,
            previewTime: b?.previewTime,
            warning: b?.warning,
          },
          targets: [],
        };
        groups.set(key, group);
      }
      group.targets.push((b ?? a)!.fixture);
    }
    if (groups.size)
      rows.set(
        i,
        Array.from(groups.values(), ({ row, targets }) => {
          row.label = 'Mark · ' + (targets.length === 1 ? 'Fixture ' : 'Fixtures ') + rangesOf(targets);
          return { ...row, count: targets.length };
        }),
      );
  }
  return rows;
}

export function rangesOf(targets: number[]) {
  targets.sort((a, b) => a - b);
  const ranges: string[] = [];
  for (let i = 0; i < targets.length; i++) {
    const n = targets[i];
    while (targets[i + 1] === targets[i] + 1) i++;
    ranges.push(targets[i] === n ? String(n) : n + '–' + targets[i]);
  }
  return ranges.join(', ');
}
