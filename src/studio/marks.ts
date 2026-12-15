import { inZone, type BalanceZone } from './balance';
import type { Fixture, Show, Cue } from './model';
import { individualWindow, partFor, waveRank } from './transition';
import { timingBudget } from './timingBudget';
import { traceFixture } from './tracking';

export const markLanes = ['pan', 'tilt', 'zoom', 'iris', 'frost', 'framing', 'gobo'] as const;
export type MarkLane = (typeof markLanes)[number];
export type Mark = {
  mode: 'early' | 'late' | 'defined';
  /** Stable source cue ID for an explicit reference. */
  from?: string;
  delay: number;
  duration: number;
  settle: number;
  lanes: MarkLane[];
};

export type MarkPlan = {
  id: string;
  fixture: number;
  target: number;
  dark: number;
  source: number;
  /** All times in seconds on the absolute song timeline. */
  blackAt: number;
  start: number;
  end: number;
  ready: number;
  margin: number;
  status: 'ready' | 'short' | 'blocked';
  reason: string;
  mark: Mark;
};

function fields(value: unknown, array = false) {
  if (
    !value ||
    typeof value !== 'object' ||
    !(array
      ? Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype
      : [Object.prototype, null].includes(Object.getPrototypeOf(value)))
  )
    throw Error('Use plain mark data.');
  const keys = Reflect.ownKeys(value);
  for (const key of keys) {
    if (array && key === 'length') continue;
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !field?.enumerable || !('value' in field))
      throw Error('Use plain mark fields.');
  }
  return keys as string[];
}

function identifier(value: unknown) {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= 128 &&
    !/[\x00-\x1F\x7F-\x9F]/.test(value) &&
    !['__proto__', 'constructor', 'prototype'].includes(value)
  );
}

export function validateMarks(
  value: unknown,
  fixtureIds?: ReadonlySet<string>,
): asserts value is Record<string, Mark> {
  const ids = fields(value);
  if (!ids.length || ids.length > 8192) throw Error('Choose 1 to 8,192 fixtures for marks.');
  for (const id of ids) {
    if (!identifier(id) || (fixtureIds && !fixtureIds.has(id)))
      throw Error('Choose a patched fixture for each mark.');
    const mark = (value as Record<string, Mark>)[id];
    const keys = fields(mark);
    if (
      !['mode', 'delay', 'duration', 'settle', 'lanes'].every((k) => keys.includes(k)) ||
      !['early', 'late', 'defined'].includes(mark.mode) ||
      (mark.mode === 'defined'
        ? keys.length !== 6 || !keys.includes('from') || !identifier(mark.from)
        : keys.length !== 5)
    )
      throw Error('Choose Early, Late or a specific source cue for the mark.');
    for (const n of [mark.delay, mark.duration, mark.settle])
      if (!Number.isFinite(n) || n < 0 || n > 120) throw Error('Use mark times from 0 to 120 seconds.');
    const a = mark.lanes;
    const list = fields(a, true);
    if (
      !a.length ||
      a.length > markLanes.length ||
      list.length !== a.length + 1 ||
      markLanes.slice(0, a.length).some((_, i) => !Object.hasOwn(a, i) || !markLanes.includes(a[i])) ||
      new Set(a).size !== a.length
    )
      throw Error('Choose distinct position or beam attributes for each mark.');
  }
}

export function markable(f: Fixture) {
  return (f.kind === 'moving_head' || f.kind === 'spot') && f.optic !== 'hybrid';
}

/** Invert the dimmer-down lane clock, including a part or individual override. */
function release(q: Cue, f: Fixture, ordinal: number, count: number) {
  const t = q.transition;
  const own = individualWindow(t, f.id, 'down');
  const part = partFor(t, f.id, 'down');
  if (part) return part.delay + part.duration * (own?.end ?? 1);
  if (own) return q.fade * own.end;
  const { start, end } = t?.groups?.[f.group] ?? { start: 0, end: 1 };
  const order = t?.order ?? 'together';
  const stagger = order === 'together' ? 0 : (t?.stagger ?? 0);
  const rank = count === 1 ? 0 : waveRank(order, f.x, ordinal / (count - 1));
  return q.fade * (start + (end - start) * (stagger * rank + (1 - stagger) * (t?.down?.end ?? 1)));
}

/** Use only programmed darkness. Never infer a dark interval from a black frame,
 * grand master, solo/mute state, the current phase of an effect or an audio dip. */
function planner(show: Show) {
  const masks = new Map<string[], Set<string>>();
  const sources = new Map(show.cues.map((q, i) => [q.id, i]));
  const grades = new Map<Cue, BalanceZone[]>();
  const anyTracking = show.cues.some(q=>q.tracking);
  const levels = new Map<string,ReturnType<typeof traceFixture>>();
  function lit(q: Cue, f: Fixture) {
    if (anyTracking) {
      if (!levels.has(f.id)) levels.set(f.id,traceFixture(show.cues,f.id,'level'));
      const tracked=levels.get(f.id)![sources.get(q.id)!]?.value;
      if (typeof tracked==='number') return tracked>0;
    }
    if (q.arc?.level === 0) return false;
    if (q.balance) {
      let dark = grades.get(q);
      if (!dark) {
        const b = q.balance;
        dark = (Object.keys(b) as BalanceZone[]).filter((k) => b[k]?.gain === 0);
        grades.set(q, dark);
      }
      if (dark.some((z) => inZone(f, z))) return false;
    }
    for (const l of q.layers) {
      if (!l.enabled || !l.level || l.blend === 'multiply') continue;
      if (!l.mask) {
        if (l.target === 'all' || l.target === f.group) return true;
      } else {
        let set = masks.get(l.mask);
        if (!set) masks.set(l.mask, (set = new Set(l.mask)));
        if (set.has(f.id)) return true;
      }
    }
    return false;
  }

  return (fixture: number, target: number, mark: Mark): MarkPlan => {
    const f = show.fixtures[fixture],
      q = show.cues[target];
    const block = (reason: string): MarkPlan => ({
      id: f.id,
      fixture,
      target,
      mark,
      dark: -1,
      source: -1,
      blackAt: 0,
      start: 0,
      end: 0,
      ready: 0,
      margin: 0,
      status: 'blocked',
      reason,
    });
    if (!markable(f)) return block('Needs a head or spot');
    if (!f.enabled) return block('Fixture disabled');
    if (!target) return block('No preceding cue');
    if (!lit(q, f)) return block('Dark at destination');
    let dark = target;
    while (dark > 0 && !lit(show.cues[dark - 1], f)) dark--;
    if (dark === target) return block('Still lit in the previous cue');
    const first = show.cues[dark];
    const blackAt = first.time + (dark ? release(first, f, fixture, show.fixtures.length) : 0);
    let source = dark;
    if (mark.mode === 'defined') {
      source = sources.get(mark.from!) ?? -1;
      if (source < 0) return block('Source cue missing');
      if (source < dark || source >= target) return block('Source outside the dark interval');
    }
    let start = Math.max(blackAt, show.cues[source].time) + mark.delay;
    if (mark.mode === 'late') {
      start = Math.max(start, q.time - mark.duration - mark.settle);
      while (source + 1 < target && show.cues[source + 1].time <= start - mark.delay) source++;
    }
    const end = start + mark.duration;
    const ready = end + mark.settle;
    const margin = Math.abs(q.time - ready) < 1e-7 ? 0 : q.time - ready;
    const reason = margin < 0 ? `Needs ${(-margin).toFixed(3)} s more` : 'Fits before GO';
    return {
      id: f.id,
      fixture,
      target,
      mark,
      dark,
      source,
      blackAt,
      start,
      end,
      ready,
      margin,
      status: margin < 0 ? 'short' : 'ready',
      reason,
    };
  };
}

export function planMarks(show: Show): MarkPlan[] {
  if (!show.cues.some((q) => q.marks)) return [];
  const ordinals = new Map(show.fixtures.map((f, i) => [f.id, i]));
  const plan = planner(show);
  const rows: MarkPlan[] = [];
  show.cues.forEach((q, target) => {
    if (!q.marks) return;
    for (const [id, mark] of Object.entries(q.marks)) {
      const fixture = ordinals.get(id);
      if (fixture !== undefined) rows.push(plan(fixture, target, mark));
    }
  });
  return rows;
}

export function assessMarks(show: Show, target: number, fixtures: number[], mark: Mark) {
  const plan = planner(show);
  return fixtures.map((i) => plan(i, target, mark));
}

/** Find the longest whole-beat travel that fits inside a four-beat phrase.
 * Always leave a settling interval and a little room for a slightly early GO.
 * The result is a timing suggestion, never a prediction of motor speed. */
export function autoMarks(show: Show, targets: number[], fixtures: number[]): Show {
  const selected = [...new Set(targets)];
  const heads = [...new Set(fixtures)].filter((i) => show.fixtures[i]?.enabled && markable(show.fixtures[i]));
  if (!heads.length) throw Error('Select enabled moving heads or spots to auto-mark.');
  if (!selected.length || selected.some((i) => !show.cues[i]))
    throw Error('Select destination cues for auto-mark.');
  const account = timingBudget(show, selected);
  const plan = planner(show);
  const cues = [...show.cues];
  const beat = 60 / show.bpm;
  const settle = +Math.min(0.4, Math.max(0.15, beat / 2)).toFixed(3);
  const base: Mark = { mode: 'early', delay: 0, duration: 0, settle, lanes: [...markLanes] };
  let changed = false;
  for (const target of selected) {
    const q = cues[target];
    let next: Record<string, Mark> | undefined;
    for (const fixture of heads) {
      const { id } = show.fixtures[fixture];
      if (q.marks && Object.hasOwn(q.marks, id)) continue;
      const p = plan(fixture, target, base);
      if (p.status !== 'ready') continue;
      const beats = Math.min(4, Math.floor((p.margin - 0.075) / beat));
      const duration = +(beats * beat).toFixed(4);
      if (beats < 1 || duration < 0.35) continue;
      next ??= { ...q.marks };
      if (!identifier(id)) throw Error('Choose a valid fixture ID for auto-mark.');
      next[id] = { ...base, duration, lanes: [...markLanes] };
    }
    if (next) {
      changed = true;
      cues[target] = { ...q, marks: next };
    }
    account(cues[target]);
  }
  if (!changed) throw Error('No new marks fit. Select unmarked heads that come up after a longer dark cue.');
  return { ...show, cues };
}
