import { canLimitZoom } from './fixtureRates';
import { stackMargins } from './markReports';
import { assessMarks, planMarks, type Mark } from './marks';
import type { Cue, Fixture, Show } from './model';
import { partOwners } from './partClocks';
import { PLAYER_RATE } from './playerPackage';
import { fieldKept } from './programFields';
import { cook } from './recipeDesk';
import { timingBudget } from './timingBudget';
import { preserveTrackingInterval, trackedSource } from './tracking';
import { cueDuration, individualWindow, type CuePart } from './transition';
import { zoomTolerance, type ZoomArrival, type ZoomCheck } from './zoomArrivals';

export type ZoomProposal = {
  show: Show;
  rows: ZoomArrival[];
  changed: number[];
  notes: Map<number, string>;
};

const tick = 1 / PLAYER_RATE;
const epsilon = 1e-5;
const up = (n: number) => Math.ceil(n * 1e5 - 1e-8) / 1e5;
const down = (n: number) => Math.floor(n * 1e5 + 1e-8) / 1e5;
// Estimate the residual lag of a linear ramp using HeadDrive's 11/s lens
// response. Reserve whole packets, then verify the actual frame history.
function damping(angle: number, seconds: number) {
  const lag = (angle * tick) / Math.max(seconds, tick) / Math.expm1(11 * tick);
  return lag > zoomTolerance ? tick * (1 + Math.ceil(Math.log(lag / zoomTolerance) / 11 / tick)) : 0;
}
type Interval = { fixture: number; min: number; max: number };
type Edit = {
  index: number;
  fixture: number;
  part?: { number: number; duration: number };
  move?: { dark: number; start: number; available: number; mark: Mark };
};
type Report = Map<number, Map<number, ZoomCheck>>;

function protections(show: Show) {
  const hasTracking = show.cues.some((q) => q.tracking);
  const existing = planMarks(show);
  const patch = new Map(show.fixtures.map((f) => [f.id, f]));
  const checks = new Map<number, (f: Fixture) => string | undefined>();
  function build(i: number) {
    const q = show.cues[i];
    if (q.arc?.locked) return () => 'Unlock this cue in Song arc first.';
    if (
      show.referencePassages?.some(
        (p) => p.ids.includes(q.id) || (q.time >= p.start && q.time < +(p.start + p.length).toFixed(5)),
      )
    )
      return () => 'Review this saved passage in Reference studio.';
    const t = q.transition;
    if (t?.beam || (t?.stagger && t.order && t.order !== 'together'))
      return () => 'Preserved the beam or stagger timing.';
    const owners = partOwners(t);
    const marked = new Set(
      existing.filter((m) => m.dark >= 0 && m.dark <= i && i < m.target).map((m) => m.id),
    );
    const recipes = new Set<string>();
    for (const r of q.recipes ?? []) {
      const line = cook(show.desk!, r, patch);
      if (line.p.attr === 'zoom') for (const member of line.members) recipes.add(member.id);
    }
    const layers = q.layers.filter(
      (l) =>
        l.enabled &&
        (l.liveOverlay ||
          l.program?.pinned?.includes('zoom') ||
          l.choreography?.keys.some((key) => key.zoom !== undefined)),
    );
    return (f: Fixture) => {
      const id = f.id;
      if (Object.hasOwn(Object.prototype, id) || id === 'prototype' || /[\x7f-\x9f]/.test(id))
        return 'Choose a printable fixture ID for timing.';
      if ((q.marks && Object.hasOwn(q.marks, id)) || marked.has(id))
        return 'Preserved an existing Move in black.';
      if (owners?.get(id)?.zoom || individualWindow(t, id, 'zoom') || t?.groups?.[f.group])
        return 'Preserved individual, part or group timing.';
      const source = hasTracking && trackedSource(show.cues, i, id, 'zoom');
      if (source && (source.keys || preserveTrackingInterval(source, true)))
        return 'Preserved zoom tracking or recorded keys.';
      if (
        recipes.has(id) ||
        layers.some((l) => (l.mask ? l.mask.includes(id) : l.target === 'all' || l.target === f.group))
      )
        return 'Preserved a zoom recipe, live look or choreography.';
    };
  }
  return (index: number, f: Fixture) => {
    let check = checks.get(index);
    if (!check) checks.set(index, (check = build(index)));
    return check(f);
  };
}

/** Pick the latest common finish for lenses with intersecting travel and
 * settling budgets. Recipe references reserve numbers even if no part has
 * yet been assigned to them. Never renumber an operator's existing part. */
function group(q: Cue, index: number, intervals: Interval[], edits: Edit[]) {
  const used = new Set(q.transition?.parts?.map((p) => p.number));
  for (const recipe of q.recipes ?? []) used.add(recipe.part);
  let number = 1;
  let remaining = intervals.sort((a, b) => a.max - b.max);
  while (remaining.length) {
    while (used.has(number)) number++;
    if (number > 99) return 'No free part numbers for another zoom clock.';
    const part = { number: number++, duration: remaining[0].max };
    remaining = remaining.filter(({ fixture, min }) => {
      if (min > part.duration) return true;
      edits.push({ index, fixture, part });
      return false;
    });
  }
}

function draft(show: Show, rows: ZoomArrival[], notes: Map<number, string>) {
  const eligible = protections(show);
  const edits: Edit[] = [];
  const margins = stackMargins(show);
  for (const row of rows) {
    const { index } = row;
    const q = show.cues[index];
    if (
      !index ||
      !q ||
      row.missed ||
      row.interrupted ||
      row.go !== q.time ||
      Math.abs(row.deadline - q.time - q.fade) > epsilon ||
      cueDuration(q) > q.fade + epsilon
    ) {
      notes.set(index, 'Choose an uninterrupted base fade or cut after the opening cue.');
      continue;
    }
    const reasons = new Set<string>();
    const intervals: Interval[] = [];
    const short: ZoomCheck[] = [];
    for (const c of row.checks) {
      if (!c.issue) continue;
      const f = show.fixtures[c.fixture];
      if (!f?.enabled || !f.zoomRate || !canLimitZoom(f) || !c.measured || !c.rangeKnown) {
        reasons.add('Enter a zoom rate on a mapped lens.');
        continue;
      }
      if (c.clipped) {
        reasons.add('Review the clipped zoom range.');
        continue;
      }
      const reason = eligible(index, f);
      if (reason) {
        reasons.add(reason);
        continue;
      }
      // The lens needs consecutive settled packets by the sampled deadline.
      const settle = Math.ceil(c.settle * PLAYER_RATE - 1e-8) * tick;
      const budget = Math.min(q.fade, row.at - row.go - settle);
      let max = down(budget);
      for (let n = 0; n < 3; n++) max = down(budget - damping(Math.abs(c.targetZoom - c.startZoom), max));
      const min = up(Math.max(tick, c.rateSeconds));
      if (min <= max) {
        if (fieldKept(q, 'transition')) reasons.add('Preserved protected transition timing.');
        else intervals.push({ fixture: c.fixture, min, max });
      } else if (fieldKept(q, 'marks')) reasons.add('Preserved protected marks.');
      else short.push(c);
    }
    const full = group(q, index, intervals, edits);
    if (full) reasons.add(full);
    if (short.length) {
      // A single dark frame (or a master at zero) is insufficient. First
      // require programmed darkness, then check actual output in rehearsal.
      const base: Mark = { mode: 'early', delay: tick, duration: 0, settle: 0, lanes: ['zoom'] };
      const plans = assessMarks(
        show,
        index,
        short.map((c) => c.fixture),
        base,
      );
      for (const [k, p] of plans.entries()) {
        const c = short[k];
        const f = show.fixtures[c.fixture];
        const available = Math.min(p.margin, margins(p) ?? Infinity);
        if (p.status !== 'ready' || available < tick + c.settle) {
          reasons.add('Too short for zoom travel and settling. No suitable dark window.');
          continue;
        }
        let blocked = false;
        for (let i = p.dark; i < index; i++) {
          if (eligible(i, f) || fieldKept(show.cues[i], 'marks') || fieldKept(show.cues[i], 'transition')) {
            blocked = true;
            break;
          }
        }
        if (blocked) {
          reasons.add('Preserved programming in the preceding dark cues.');
          continue;
        }
        edits.push({
          index,
          fixture: c.fixture,
          move: { dark: p.dark, start: p.start, available, mark: { ...base, lanes: ['zoom'] } },
        });
      }
    }
    if (reasons.size) notes.set(index, [...reasons].join(' '));
  }
  return edits;
}

/** MarkRuntime holds the preceding look during dimmer-down. Size the move
 * from that angle, not the dark cue's possibly unrelated parked lens.
 * Reserve the dark interval for the mark so no hidden part is added too. */
function fitMarks(show: Show, edits: Edit[], before: Report, notes: Map<number, string>) {
  const reserved = new Map<number, Set<number>>();
  const candidates = edits.filter(({ index, fixture, move }) => {
    if (!move) return true;
    const source = before.get(move.dark)?.get(fixture);
    const target = before.get(index)!.get(fixture)!;
    if (!source) {
      notes.set(index, 'The starting cue has no sampled frame.');
      return false;
    }
    const distance = Math.abs(target.targetZoom - source.startZoom);
    const duration = up(Math.max(tick, distance / show.fixtures[fixture].zoomRate!));
    const settle = up(target.settle + tick + damping(distance, duration));
    if (duration > 120 || move.available + 1e-8 < duration + settle) {
      notes.set(index, 'The dark window is too short for travel and settling.');
      return false;
    }
    for (let i = move.dark; i < index; i++) {
      const lens = before.get(i)?.get(fixture);
      if (!lens || (lens.lastLitAt ?? -Infinity) >= move.start) {
        notes.set(index, 'The preceding window is lit or has missing frames.');
        return false;
      }
    }
    move.mark.duration = duration;
    move.mark.settle = settle;
    for (let i = move.dark; i < index; i++) {
      if (!reserved.has(i)) reserved.set(i, new Set());
      reserved.get(i)!.add(fixture);
    }
    return true;
  });
  return candidates.filter((e) => !e.part || !reserved.get(e.index)?.has(e.fixture));
}

function proposal(show: Show, edits: Edit[]) {
  const cues = show.cues.slice();
  const grouped = new Map<number, Edit[]>();
  for (const e of edits) {
    if (!grouped.has(e.index)) grouped.set(e.index, []);
    grouped.get(e.index)!.push(e);
  }
  const account = timingBudget(show, grouped.keys());
  for (const [i, lenses] of grouped) {
    const q = (cues[i] = { ...cues[i] });
    const parts = new Map<number, CuePart>();
    for (const { fixture, part, move } of lenses) {
      const id = show.fixtures[fixture].id;
      if (part) {
        if (!parts.has(part.number))
          parts.set(part.number, {
            ...part,
            name: 'Zoom lead',
            fixtures: [],
            lanes: ['zoom'],
            delay: 0,
            ease: 'linear',
          });
        parts.get(part.number)!.fixtures.push(id);
      } else if (move) {
        if (!q.marks || q.marks === show.cues[i].marks) q.marks = { ...q.marks };
        q.marks[id] = move.mark;
      }
    }
    if (parts.size)
      q.transition = { ...q.transition, parts: [...(q.transition?.parts ?? []), ...parts.values()] };
    account(q);
  }
  return { show: { ...show, cues }, changed: [...grouped.keys()].sort((a, b) => a - b) };
}

function indexRows(rows: ZoomArrival[], indices: number[]) {
  const checks: Report = new Map();
  for (const row of rows) {
    const lenses = new Map(row.checks.map((c) => [c.fixture, c]));
    if (
      checks.has(row.index) ||
      lenses.size !== row.checks.length ||
      row.checks.some((c) => c.index !== row.index)
    )
      throw Error('Duplicate or misplaced zoom checks. Run rehearsal again.');
    checks.set(row.index, lenses);
  }
  if (checks.size !== indices.length || indices.some((i) => !checks.has(i)))
    throw Error('Zoom cue coverage changed. Run rehearsal again.');
  return checks;
}

/** A mark owns only its programmed dark interval. Even during a fade to
 * black, every lit packet must keep its original requested and driven zoom. */
function review(before: Report, after: Report, edits: Edit[], notes: Map<number, string>) {
  const rejected = new Set<Edit>();
  const starts = new Map<number, Map<number, Edit>>();
  for (const edit of edits) {
    const i = edit.move?.dark ?? edit.index;
    if (!starts.has(i)) starts.set(i, new Map());
    starts.get(i)!.set(edit.fixture, edit);
  }
  const last = new Map<number, Edit>();
  for (const i of [...before.keys()].sort((a, b) => a - b)) {
    const lenses = before.get(i)!;
    const revised = after.get(i)!;
    if (lenses.size !== revised.size) throw Error('Zoom fixture coverage changed. Run rehearsal again.');
    for (const [f, owner] of starts.get(i) ?? []) last.set(f, owner);
    for (const [f, a] of lenses) {
      const b = revised.get(f);
      if (
        !b ||
        a.measured !== b.measured ||
        a.rangeKnown !== b.rangeKnown ||
        a.settleKnown !== b.settleKnown ||
        a.available !== b.available
      )
        throw Error('Zoom fixture coverage changed. Run rehearsal again.');
      const edit = last.get(f);
      const marking = edit?.move && i < edit.index;
      const arrival = edit?.index === i;
      // An earlier ramp can briefly increase mid-fade lag on the edited
      // lens. Keep every other fixture and downstream peak at least as good.
      const worse =
        (!a.clipped && b.clipped) ||
        (!a.issue && b.issue) ||
        (!edit && a.litHash !== b.litHash) ||
        (!arrival && b.goLate > a.goLate + epsilon) ||
        b.late > a.late + epsilon ||
        b.error > a.error + epsilon ||
        (!arrival && b.peakError > a.peakError + epsilon);
      const drift = marking
        ? a.litHash !== b.litHash || (b.lastLitAt ?? -Infinity) >= edit.move!.start
        : Math.abs(a.targetZoom - b.targetZoom) > epsilon ||
          Math.abs(a.requestedZoom - b.requestedZoom) > epsilon;
      const failed =
        arrival &&
        (b.issue ||
          b.late > epsilon ||
          b.error > zoomTolerance ||
          (edit.move &&
            (b.goLate > epsilon ||
              Math.abs(b.goZoom - a.targetZoom) > zoomTolerance ||
              Math.abs(b.goTarget - a.targetZoom) > epsilon)));
      if (!worse && !drift && !failed) continue;
      if (!edit) {
        for (const e of edits) notes.set(e.index, 'Rehearsal changed another lens at cue ' + (i + 1) + '.');
        return [];
      }
      rejected.add(edit);
      notes.set(
        edit.index,
        arrival
          ? 'The simulated lens did not land cleanly.'
          : marking
            ? 'Move in black would change a visible frame or an earlier arrival.'
            : 'Preserved original timing to protect cue ' + (i + 1) + '.',
      );
    }
  }
  return edits.filter((edit) => !rejected.has(edit));
}

/** Preview only. Rehearse beyond the selection through the end of the show,
 * keeping the original measured clocks when a conflicting lens is removed. */
export async function rehearseZoomFit(
  show: Show,
  rows: ZoomArrival[],
  only: number | undefined,
  sample: (show: Show, indices: number[]) => Promise<ZoomArrival[]>,
  signal: AbortSignal,
): Promise<ZoomProposal> {
  signal.throwIfAborted();
  const notes = new Map<number, string>();
  const original = { show, rows, changed: [], notes };
  const targets = rows.filter((r) => r.issues && (only === undefined || only === r.index));
  let edits = draft(show, targets, notes);
  if (!edits.length) return original;
  const selected = new Set(rows.map((r) => r.index));
  const first = edits.reduce((min, e) => Math.min(min, e.move?.dark ?? e.index), show.cues.length);
  const indices = show.cues.map((_, i) => i).filter((i) => i >= first || selected.has(i));
  const missing = indices.filter((i) => !selected.has(i));
  const baseline = missing.length ? [...rows, ...(await sample(show, missing))] : rows;
  signal.throwIfAborted();
  const before = indexRows(baseline, indices);
  edits = fitMarks(show, edits, before, notes);
  const clocks = new Map(baseline.map((row) => [row.index, row]));
  for (let pass = 0; pass < 3 && edits.length; pass++) {
    const next = proposal(show, edits);
    const revised = await sample(next.show, indices);
    signal.throwIfAborted();
    const after = indexRows(revised, indices);
    for (const r of revised) {
      const a = clocks.get(r.index)!;
      if (
        a.at !== r.at ||
        a.go !== r.go ||
        a.deadline !== r.deadline ||
        a.interrupted !== r.interrupted ||
        a.firstAt !== r.firstAt ||
        a.missed !== r.missed
      )
        throw Error('Zoom arrival timing changed. Run rehearsal again.');
    }
    const keep = review(before, after, edits, notes);
    if (keep.length === edits.length)
      return { ...next, rows: revised.filter((r) => selected.has(r.index)), notes };
    edits = keep;
  }
  for (const r of targets)
    if (!notes.has(r.index)) notes.set(r.index, 'Group rehearsal failed. Try one cue.');
  return original;
}
