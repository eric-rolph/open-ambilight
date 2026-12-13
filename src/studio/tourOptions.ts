import { groups, type Show } from './model';
import { auditTransfer, type CheckRow, type Probe } from './tourAudit';
import { applyTourCommands } from './tourCommands';
import type { Transfer } from './tourData';
import { mapRig, type TourRules } from './tourMap';
import { applyTour, TourSizeError } from './tourShow';

export type TourOption = {
  title: string;
  commands: string;
  matched: number;
  assigned: number;
  types: number;
  motion: number;
  changes: number;
  unused: number;
  lost: number;
  error: number;
  quiet: number;
  looks: number;
};

const modes = {
  capability: 'By capability',
  spread: 'Spread by group',
  spatial: 'One to one',
  identity: 'ID and name',
};
const donors = ['rim', 'truss', 'wings', 'center', 'floor', 'ambient'] as const;
const maxOptions = 8;

// Sample both the score and the playback bank. Keep original indices so cue
// lengths, phase, playback steps and the music under a cue never shift.
function looks(source: Show, destination: Show) {
  const cost = (s: Show) => s.fixtures.reduce((n, f) => n + f.ledCount + 24, 0);
  const capacity = Math.max(3, Math.min(48, Math.floor(480000 / (cost(source) + cost(destination)))));
  const cues = source.cues.length;
  const steps = source.executors?.reduce((n, x) => n + x.steps.length, 0) ?? 0;
  const count = Math.min(capacity, cues + steps);
  const track = Math.min(cues, Math.max(count - steps, Math.round((count * 2) / 3)));
  function spread(n: number, available: number, start: number) {
    return Array.from(
      { length: n },
      (_, i) => start + Math.round((i * (available - 1)) / Math.max(1, n - 1)),
    );
  }
  return [...spread(track, cues, 0), ...spread(count - track, steps, cues)];
}

function meanDifference(rows: CheckRow[]) {
  const delta = rows.reduce((n, r) => n + Math.abs(r.before.light - r.after.light), 0);
  return Math.round((1000 * delta) / rows.length) / 10;
}

/** Compare only reproducible drafts. Each command string applies directly to
 * the original rules, never to the preceding alternative. */
export async function compareTours(
  source: Show,
  transfer: Transfer,
  signal: AbortSignal,
  progress: (done: number, total: number) => void,
  music?: Probe,
): Promise<TourOption[]> {
  signal.throwIfAborted();
  const { destination, rules, aim, selection } = transfer;
  const src = source.fixtures,
    dst = destination.fixtures;
  const sample = looks(source, destination);
  let last = performance.now();
  async function yieldFrame(force = false) {
    signal.throwIfAborted();
    if (force || performance.now() - last >= 8) {
      await new Promise<void>((resolve) => {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
        else setTimeout(resolve, 0);
      });
      signal.throwIfAborted();
      last = performance.now();
    }
  }

  type Plan = { title: string; commands: string; draft: TourRules };
  const plans: Plan[] = [];
  const seen = new Set<string>();
  const fillable = new Set<TourRules['mode']>();
  const huge = src.length * dst.length > 1_000_000;
  function consider(title: string, commands: string) {
    const draft = commands ? applyTourCommands(source, destination, rules, commands) : rules;
    const links = mapRig(src, dst, draft);
    const assigned = links.reduce((n, link) => n + link.targets.length, 0);
    if (!huge && assigned < dst.length && ['capability', 'spread'].includes(draft.mode))
      fillable.add(draft.mode);
    if (!assigned && commands) return;
    // The order of a source's clones does not change which lights receive its look.
    const key = JSON.stringify(links.map((link) => [...link.targets].sort()));
    if (seen.has(key)) return;
    seen.add(key);
    plans.push({ title, commands, draft });
  }
  consider('Current', '');
  await yieldFrame(true);
  for (const mode of Object.keys(modes) as TourRules['mode'][]) {
    if (mode === rules.mode || (huge && mode === 'spatial')) continue;
    consider(modes[mode], 'match ' + mode);
    await yieldFrame();
  }
  // A fill extends the donor's existing targets. Never choose a group where
  // that could expand a manual pin, override a skip or bypass a group route.
  for (const group of donors) {
    if (plans.length >= maxOptions || !fillable.size) break;
    const active = src.filter((f) => f.group === group && f.enabled && rules.pins[f.id]?.length !== 0);
    if (!active.length || rules.roles[group] !== undefined || active.some((f) => rules.pins[f.id])) continue;
    for (const mode of fillable) {
      if (plans.length >= maxOptions) break;
      const label = mode === 'capability' ? 'Capability' : 'Spread';
      consider(label + ' + ' + groups[group], 'match ' + mode + '\nfill all from ' + group);
      await yieldFrame();
    }
  }

  const options: TourOption[] = [];
  const target = new Map(dst.map((f) => [f.id, f.kind]));
  const total = sample.length * plans.length;
  const frames = new Map<number, ReturnType<Probe>>();
  const probe =
    music &&
    ((time: number) => {
      if (!frames.has(time)) frames.set(time, structuredClone(music(time)));
      return frames.get(time)!;
    });
  let done = 0;
  progress(0, total);
  for (const { title, commands, draft } of plans) {
    signal.throwIfAborted();
    let result;
    try {
      result = applyTour(source, destination, draft, aim, selection);
    } catch (e) {
      // Never fall back to a broader selection to make a recommendation fit.
      if (!commands || !(e instanceof TourSizeError)) throw e;
      done += sample.length;
      progress(done, total);
      continue;
    }
    await yieldFrame();
    const { rows, unused } = await auditTransfer(
      source,
      result.show,
      signal,
      (n) => {
        if (n < sample.length) progress(done + n, total);
      },
      probe,
      sample,
    );
    let matched = 0,
      assigned = 0,
      types = 0,
      motion = 0;
    for (const [i, { targets }] of result.links.entries()) {
      if (!targets.length) continue;
      matched++;
      assigned += targets.length;
      const kind = src[i].kind;
      if (targets.some((id) => target.get(id) !== kind)) types++;
      if (kind === 'moving_head' && targets.some((id) => target.get(id) === kind)) motion++;
    }
    const quiet = [...rows]
      .sort((a, b) => a.before.light - b.before.light)
      .slice(0, Math.ceil(rows.length / 4));
    options.push({
      title,
      commands,
      matched,
      assigned,
      types,
      motion,
      changes: rows.filter((r) => r.change).length,
      unused: unused.length,
      lost: rows.filter((r) => r.change === 'Lost light').length,
      error: meanDifference(rows),
      quiet: meanDifference(quiet),
      looks: rows.length,
    });
    done += rows.length;
    progress(done, total);
    await yieldFrame();
  }
  signal.throwIfAborted();
  return options;
}
