import { leadOf, roleFor } from './figures';
import { timingFan } from './timingFan';
import { scoreWindows } from './individualScoreWindows';
import { scoreParts } from './partScore';
import { leafLanes } from './partClocks';
import { fixtureNumbers, resolveMask, roles, type Cue, type Show } from './model';
import {
  detailLanes,
  individualWindow,
  eases,
  lanes,
  validateTransition,
  waves,
  type CuePart,
  type DetailLane,
  type Lane,
  type Transition,
  type Wave,
  type Window,
} from './transition';
import type { StageGroupRole } from '../types';

export const presets = {
  classic: 'Classic',
  drift: 'Drift',
  sweep: 'Sweep',
  split: 'Split',
  bloom: 'Bloom',
  chase: 'Chase',
  snap: 'Snap',
  settle: 'Settle',
} as const;

type Preset = keyof typeof presets;
const span = (start: number, end: number) => ({ start: start / 100, end: end / 100 });
const lane = (start: number, end: number, ease: Window['ease'] = 'smooth'): Window => ({
  ...span(start, end),
  ease,
});

/** Each call owns its windows. A timing preset never changes cue duration. */
export function preset(id: Preset): Transition {
  switch (id) {
    case 'classic':
      return {};
    case 'drift':
      return {
        color: lane(0, 83),
        position: lane(0, 95),
        beam: lane(12, 100),
        up: lane(16, 100),
        down: lane(0, 87, 'out'),
      };
    case 'sweep':
      return {
        order: 'left',
        stagger: 0.52,
        position: lane(0, 64, 'out'),
        beam: lane(12, 83),
        color: lane(18, 80),
        up: lane(20, 100),
        down: lane(0, 67),
      };
    case 'split':
      return {
        order: 'edges',
        stagger: 0.44,
        color: lane(0, 52),
        position: lane(0, 79),
        beam: lane(27, 100, 'in'),
        up: lane(12, 90, 'in'),
        down: lane(0, 66),
      };
    case 'bloom':
      return {
        order: 'center',
        stagger: 0.32,
        groups: { wings: span(16, 94), rim: span(32, 100), ambient: span(40, 100) },
        position: lane(0, 63),
        color: lane(0, 68),
        beam: lane(14, 100, 'out'),
        up: lane(18, 100),
        down: lane(0, 72),
      };
    case 'chase':
      return {
        order: 'forward',
        stagger: 0.73,
        up: lane(0, 38, 'out'),
        down: lane(12, 100),
        color: lane(0, 25),
        beam: lane(0, 75),
        position: lane(0, 100),
      };
    case 'snap':
      return {
        up: lane(0, 0),
        down: lane(0, 0),
        color: lane(0, 0),
        beam: lane(0, 32, 'out'),
        position: lane(0, 100),
      };
    case 'settle':
      return {
        order: 'edges',
        stagger: 0.23,
        position: lane(0, 100),
        color: lane(18, 100),
        beam: lane(0, 74),
        up: lane(8, 90),
        down: lane(20, 100, 'in'),
      };
    default:
      throw Error('Choose a timing preset.');
  }
}

/** Keep a hook's direction on its return. The lead enters before the response,
 * whether it has been passed to another bank or stays with a single strip. */
export function scoreTiming(c: Cue, i: number): Transition {
  const role = roleFor(c);
  if (role === 'drop' || role === 'finale' || role === 'suspense') return {};
  if (role === 'intro') return preset('bloom');
  if (role === 'breakdown') return preset('drift');
  if (role === 'outro') return preset('settle');
  const lead = c.layers[leadOf(c)];
  const turn = c.phraseFamily ?? i;
  let timing: Transition;
  if (role === 'build') {
    timing = preset('split');
  } else if (turn % 3 === 2 && lead?.signal !== 'mid') {
    timing = preset('chase');
    if (turn % 2) timing.order = 'reverse';
  } else {
    timing = preset('sweep');
    if (turn % 2) timing.order = 'right';
  }
  // A slower melody needs more overlap between fixtures. As the lead
  // accelerates, separate the attacks without extending the fade.
  if (timing.stagger && lead) {
    const separation = 0.58 + 0.28 * Math.min(1.5, lead.speed);
    timing.stagger = Math.round(timing.stagger * separation * 10000) / 10000;
  }
  if (lead?.target && lead.target !== 'all') {
    const groups: Transition['groups'] = {};
    for (const layer of c.layers) {
      const target = layer.target;
      if (target === 'all' || target === lead.target) continue;
      groups[target] = span(layer.signal === 'snareOnset' ? 30 : 14, 100);
    }
    if (Object.keys(groups).length) timing.groups = groups;
  }
  return timing;
}

type IndividualEdit = {
  ids: string[];
  lane: DetailLane | 'all';
  line: number;
  span?: Window;
  unit?: 's' | 'b' | '%';
  calculate?: (id: string, ease: Window['ease'], cue: Cue, index: number) => Window;
};
/** Keep IDs, addresses and unrelated cue content out of the model's context.
 * Send the fixture count when a sparse patch cannot be described briefly. */
export function partBrief(t: Transition | undefined, fixtures: Show['fixtures']) {
  if (!t?.parts?.length) return;
  return t.parts.slice(0, 12).map((p) => {
    const patch = fixtureNumbers(p.fixtures, fixtures).replace(/ /g, '');
    return {
      number: p.number,
      name: p.name.replace(/[\ud800-\udfff]/gu, '\ufffd'),
      count: p.fixtures.length,
      ...(patch && patch.length <= 96 ? { patch } : {}),
      lanes: p.lanes,
      delay: p.delay,
      duration: p.duration,
      ease: p.ease,
    };
  });
}

type PartEdit = {
  number: number | 'all';
  update?: (prior: CuePart | undefined, index: number) => CuePart;
};
const patchNumbers = /^[1-9]\d*(?:-[1-9]\d*)?(?:,[1-9]\d*(?:-[1-9]\d*)?)*$/;
function parsePart(
  raw: string,
  fixtures: Show['fixtures'],
  bpm: number,
  number: (value: string) => number,
  error: (why: string) => Error,
): PartEdit {
  const fields = raw.trim().split(/\s+/);
  const [, target, action, ...args] = fields.map((word) => word.toLowerCase());
  if (target === 'all' && action === 'clear' && !args.length) return { number: 'all' };
  if (!/^[1-9]\d?$/.test(target)) throw error('Choose part 1–99, or use part all clear.');
  const n = +target;
  if (action === 'clear' && !args.length) return { number: n };
  const existing = (p: CuePart | undefined, i: number) => {
    if (!p) throw error('Cue ' + (i + 1) + ' has no part ' + n + '.');
    return p;
  };
  function label(from: number) {
    const name = fields.slice(from).join(' ');
    if (!name || name.length > 64 || /[;\x00-\x1f]/.test(name))
      throw error('Name the part with 1–64 characters. Put each command on a new line.');
    return name;
  }
  if (action === 'rename') {
    const name = label(3);
    return { number: n, update: (p, i) => ({ ...existing(p, i), name }) };
  }
  if (action === 'stretch') {
    const amount = number(args[0]?.replace(/%$/, '') ?? '');
    const ease = args[1] as Window['ease'] | undefined;
    if (amount <= 0 || amount > 1000 || args.length > 2 || (ease && !eases.includes(ease)))
      throw error('Use a duration above 0% up to 1000%, optionally followed by an easing.');
    return {
      number: n,
      update: (p, i) => {
        const part = existing(p, i);
        const duration = (part.duration * amount) / 100;
        if (!duration || duration > 120)
          throw error('Cue ' + (i + 1) + ' · Set a nonzero part time up to 120 seconds.');
        return { ...part, duration, ...(ease && { ease }) };
      },
    };
  }
  const retime = action === 'time';
  const sec = (token: string) => {
    const value = number(token.replace(/[sb]$/, ''));
    const seconds = token.endsWith('b') ? (value * 60) / bpm : value;
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 120)
      throw error('Keep each part delay and duration within 120 seconds.');
    return seconds;
  };
  const times = retime ? args : args.slice(1);
  if (times.length < 2) throw error('Use part 1 1-6 pan,tilt 0.5s 4s smooth or part 1 time 1b 4b.');
  const delay = sec(times[0]),
    duration = sec(times[1]);
  const curve = times[2] as Window['ease'] | undefined;
  const ease = curve && eases.includes(curve) ? curve : undefined;
  const tail = ease ? 3 : 2;
  if (times.length > tail && (retime || times[tail] !== 'name'))
    throw error('Use linear, smooth, in, out or hold for easing. Put a part label after name.');
  if (retime)
    return { number: n, update: (p, i) => ({ ...existing(p, i), delay, duration, ...(ease && { ease }) }) };
  const name = times.length > tail ? label(5 + tail) : undefined;
  const lanes = args[0].split(',') as DetailLane[];
  if (lanes.some((k) => !detailLanes.includes(k)))
    throw error('Use a comma-separated attribute list, such as pan,tilt or color,up.');
  let ids: string[];
  if (action === 'all' || roles.some((r) => r === action)) {
    ids = fixtures.flatMap((f) => (action === 'all' || f.group === action ? [f.id] : []));
  } else if (patchNumbers.test(action)) {
    ids = resolveMask(action, fixtures);
  } else throw error('Choose all, a group such as truss, or patch numbers such as 1-6,8.');
  if (!ids.length) throw error('No fixtures match this part. Select a populated group or patch numbers.');
  return {
    number: n,
    update: (p) => ({
      number: n,
      name: name ?? p?.name ?? 'Part ' + n,
      fixtures: ids,
      lanes,
      delay,
      duration,
      ease: ease ?? p?.ease ?? 'smooth',
    }),
  };
}

function applyParts(next: Transition, parts: PartEdit[], index: number) {
  if (!parts.length) return;
  const rows = new Map(next.parts?.map((p) => [p.number, p]));
  for (const edit of parts) {
    if (edit.number === 'all') rows.clear();
    else if (edit.update) rows.set(edit.number, edit.update(rows.get(edit.number), index));
    else rows.delete(edit.number);
  }
  if (rows.size) next.parts = [...rows.values()].sort((a, b) => a.number - b.number);
  else delete next.parts;
}
type Plan = {
  replace?: Preset | 'score';
  fade?: number;
  patch: Transition;
  edits: IndividualEdit[];
  parts: PartEdit[];
  scoreParts?: boolean;
};
function parseTiming(text: string, { bpm, fixtures }: Show): Plan {
  const plan: Plan = { patch: {}, edits: [], parts: [] };
  const touched = new Map<string, Set<string>>();
  const seen = new Set<string>();
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    if (!raw.trim()) continue;
    const words = raw.trim().toLowerCase().split(/\s+/);
    const [op, target, a, b, ease] = words;
    const error = (why: string) => Error('Timing line ' + (i + 1) + ' · ' + why);
    const number = (s: string) => {
      if (!/^(?:\d+|\d*\.\d{1,4})$/.test(s) || !Number.isFinite(+s))
        throw error('Use a nonnegative number with up to four decimal places.');
      return +s;
    };
    const key = op === 'group' || op === 'lane' || op === 'part' ? op + ' ' + target : op;
    if (op !== 'fixture' && seen.has(key)) throw error('Use ' + key + ' only once.');
    if (op === 'preset') {
      if (seen.size || words.length !== 2 || !(target === 'score' || Object.hasOwn(presets, target)))
        throw error('Start with a named preset or preset score.');
      plan.replace = target as Preset | 'score';
    } else if (op === 'fade') {
      if (words.length !== 3 || (a !== 'seconds' && a !== 'beats'))
        throw error('Give a fade length in seconds or beats.');
      const value = number(target);
      if (a === 'beats' && (!Number.isFinite(bpm) || bpm <= 0)) throw error('Set a valid tempo.');
      const seconds = a === 'beats' ? (value * 60) / bpm : value;
      if (seconds > 120) throw error('Keep the fade within 120 seconds.');
      plan.fade = seconds;
    } else if (op === 'part') {
      if ((target === 'all' || target === 'score') && (plan.parts.length || plan.scoreParts))
        throw error('Start with part score or part all clear before individual part edits.');
      if (target === 'score' && words.length === 2) plan.scoreParts = true;
      else plan.parts.push(parsePart(raw, fixtures, bpm, number, error));
    } else if (op === 'fixture') {
      const field = a as DetailLane;
      const clear = words.length === 4 && b === 'clear';
      if (!detailLanes.includes(field) && !(clear && a === 'all'))
        throw error('Choose an attribute, or use all clear.');
      if (!patchNumbers.test(target)) throw error('Choose patch numbers, for example 1-4,8.');
      let ids: string[];
      try {
        ids = resolveMask(target, fixtures);
      } catch {
        throw error('Choose fixture numbers or ascending ranges from 1 to ' + fixtures.length + '.');
      }
      for (const id of ids) {
        const set = touched.get(id) ?? new Set<string>();
        if (set.has('all') || set.has(a) || (a === 'all' && set.size))
          throw error('Edit a fixture attribute only once per draft.');
        set.add(a);
        touched.set(id, set);
      }
      const change: IndividualEdit = { ids, lane: field, line: i + 1 };
      if (b === 'fan' || b === 'score') {
        const selected = new Set(ids);
        const list = fixtures.flatMap((f, index) => (selected.has(f.id) ? [index] : []));
        const ordinals = new Map(list.map((k) => [fixtures[k].id, k]));
        if (b === 'score') {
          if (words.length !== 4) throw error('Use fixture 1-6 pan score.');
          const window = scoreWindows({ fixtures, bpm }, list, field);
          change.calculate = (id, _, cue, index) => window(cue, index, ordinals.get(id)!);
        } else {
          const order = ease as Wave;
          const curve = words[6] as Window['ease'] | undefined;
          if (
            (words.length !== 6 && words.length !== 7) ||
            !waves.includes(order) ||
            (curve !== undefined && !eases.includes(curve))
          )
            throw error('Use fixture 1-6 pan fan left 45, optionally followed by an easing.');
          const amount = number(words[5].replace(/%$/, '')) / 100;
          const window = timingFan({ fixtures }, list, order, amount, curve);
          change.calculate = (id, base) => window(ordinals.get(id)!, base);
        }
      } else if (!clear) {
        const curve = words[5] as Window['ease'];
        if (words.length !== 6 || !eases.includes(curve))
          throw error('Use fixture 1-4 pan 0 50 smooth or fixture 1-4 pan clear.');
        const unit = (token: string) => (token.endsWith('s') ? 's' : token.endsWith('b') ? 'b' : '%');
        const start = number(b.replace(/[bs%]$/, '')),
          end = number(ease.replace(/[bs%]$/, ''));
        change.unit = unit(b);
        if (change.unit !== unit(ease))
          throw error('Use the same units for both endpoints, such as 0s 1.5s.');
        if (start > end || (change.unit === '%' && end > 100))
          throw error('Use ordered endpoints inside the fade.');
        if (change.unit === 'b' && !(Number.isFinite(bpm) && bpm > 0)) throw error('Set a valid tempo.');
        change.span = { start, end, ease: curve };
      }
      plan.edits.push(change);
    } else if (op === 'wave') {
      const order = target as Wave;
      if (words.length !== 3 || !waves.includes(order) || number(a) > 90)
        throw error('Use a wave order and 0–90% stagger.');
      plan.patch.order = order;
      plan.patch.stagger = +a / 100;
    } else if (op === 'group' || op === 'lane') {
      const start = number(a),
        end = number(b);
      if (start > end || end > 100) throw error('Use an ascending range within 0–100%.');
      if (op === 'group') {
        const role = target as StageGroupRole;
        if (words.length !== 4 || !roles.includes(role)) throw error('Check the group and range.');
        (plan.patch.groups ??= {})[role] = span(start, end);
      } else {
        const name = target as Lane,
          curve = ease as Window['ease'];
        if (words.length !== 5 || !lanes.includes(name) || !eases.includes(curve))
          throw error('Check the lane, range and easing.');
        plan.patch[name] = lane(start, end, curve);
      }
    } else throw error('Use preset, fade, wave, lane, group, fixture or part.');
    seen.add(key);
  }
  if (!seen.size) throw Error('Enter a timing command.');
  return plan;
}

function same(a: Transition, b: Transition) {
  return (
    (a.parts === b.parts || JSON.stringify(a.parts) === JSON.stringify(b.parts)) &&
    (a.individual === b.individual || JSON.stringify(a.individual) === JSON.stringify(b.individual)) &&
    a.order === b.order &&
    a.stagger === b.stagger &&
    lanes.every((k) => a[k]?.start === b[k]?.start && a[k]?.end === b[k]?.end && a[k]?.ease === b[k]?.ease) &&
    roles.every(
      (k) => a.groups?.[k]?.start === b.groups?.[k]?.start && a.groups?.[k]?.end === b.groups?.[k]?.end,
    )
  );
}

/** Apply absolute times after any change of duration, once per receiving cue.
 * Fixture IDs, never ordinal numbers, are persisted in a transition. */
function applyIndividuals(next: Transition, edits: IndividualEdit[], cue: Cue, bpm: number, index: number) {
  if (!edits.length) return;
  const result = { ...next.individual };
  // Compile affected clocks once for the entire patch. A fan can span
  // multiple parts and the base fade in the same cue.
  const clocks = new Map<string, Partial<Record<DetailLane, CuePart>>>();
  for (const p of next.parts ?? []) {
    for (const id of p.fixtures) {
      const row = clocks.get(id) ?? {};
      for (const lane of p.lanes) {
        row[lane] = p;
        if (lane === 'position' || lane === 'beam') for (const child of leafLanes(lane)) row[child] = p;
      }
      clocks.set(id, row);
    }
  }
  // A following fan inherits any family edit earlier in this same draft.
  const pending = { individual: result };
  for (const edit of edits) {
    for (const id of edit.ids) {
      const row = Object.hasOwn(result, id) ? { ...result[id] } : {};
      if (edit.lane === 'all') delete result[id];
      else {
        const local = clocks.get(id);
        const part = local?.[edit.lane];
        if (edit.calculate) {
          const key = edit.lane;
          const family =
            lanes.find((k) => k === key) ?? (key === 'pan' || key === 'tilt' ? 'position' : 'beam');
          const ease =
            individualWindow(pending, id, key)?.ease ?? part?.ease ?? next[family]?.ease ?? 'linear';
          row[key] = edit.calculate(id, ease, cue, index);
        } else if (edit.span) {
          if (
            edit.unit !== '%' &&
            (edit.lane === 'position' || edit.lane === 'beam') &&
            leafLanes(edit.lane).some((child) => local?.[child] !== part)
          )
            throw Error('This family spans different part clocks. Use percentages or time one attribute.');
          const seconds = part?.duration ?? cue.fade;
          const width = edit.unit === 'b' ? (seconds * bpm) / 60 : edit.unit === 's' ? seconds : 100;
          if (width <= 0 || edit.span.end > width + 1e-10)
            throw Error(
              'Timing line ' +
                edit.line +
                ' · Set both endpoints inside the ' +
                (part ? 'duration of part ' + part.number : 'fade') +
                ' on cue ' +
                (index + 1) +
                '. Use percentages for a cut.',
            );
          row[edit.lane] = {
            start: Math.min(1, edit.span.start / width),
            end: Math.min(1, edit.span.end / width),
            ease: edit.span.ease,
          };
        } else delete row[edit.lane];
        if (Object.keys(row).length)
          Object.defineProperty(result, id, {
            value: row,
            enumerable: true,
            configurable: true,
            writable: true,
          });
        else delete result[id];
      }
    }
  }
  if (Object.keys(result).length) next.individual = result;
  else delete next.individual;
}

/** Count the project once, then check the size of each incoming cue before
 * copying it. Never materialize a full patch × full song expansion to check
 * whether the resulting file will fit the project reader. */
export function timingBudget(show: Show, ids: Iterable<number>) {
  const selected = new Set(ids);
  const encoder = new TextEncoder();
  const bytes = (value: unknown) => {
    const json = JSON.stringify(value);
    // Patch data and timing windows are commonly ASCII. Avoid allocating a
    // second byte buffer for them while accounting for UTF-8 names exactly.
    return /[^\u0000-\u007f]/.test(json) ? encoder.encode(json).length : json.length;
  };
  let remaining = 16 * 1024 * 1024 - bytes({ ...show, cues: [] }) - Math.max(0, show.cues.length - 1);
  const account = (cue: Cue) => {
    remaining -= bytes(cue);
    if (remaining < 0)
      throw Error('This timing edit would exceed the 16 MiB show limit. Select fewer cues or fixtures.');
  };
  show.cues.forEach((cue, i) => {
    if (!selected.has(i)) account(cue);
  });
  return account;
}

/** Parse once, then copy only affected cues. Preserve explicit cuts and
 * unrelated timing banks unless the operator requested a replacement. */
export function editTiming(show: Show, indices: number[], text: string): Show {
  const { replace, fade, patch, edits, parts, scoreParts: score } = parseTiming(text, show);
  if (!indices.length) throw Error('Select a cue to edit.');
  const account =
    parts.length || score || edits.some((edit) => edit.span || edit.calculate)
      ? timingBudget(show, indices)
      : undefined;
  let cues: Cue[] | undefined;
  for (const i of new Set(indices)) {
    const cue = show.cues[i];
    if (!Number.isInteger(i) || !cue) throw Error('Choose an existing cue.');
    const current = cue.transition ?? {};
    const base = replace === 'score' ? scoreTiming(cue, i) : replace ? preset(replace) : current;
    const next = { ...base, ...patch };
    if (replace && replace !== 'classic' && current.individual) next.individual = current.individual;
    if (replace && replace !== 'classic' && current.parts) next.parts = current.parts;
    if (patch.groups) next.groups = { ...base.groups, ...patch.groups };
    const seconds = fade ?? cue.fade;
    if (score) next.parts = scoreParts(show, i);
    applyParts(next, parts, i);
    applyIndividuals(next, edits, { ...cue, fade: seconds, transition: next }, show.bpm, i);
    validateTransition(next);
    account?.({ ...cue, fade: seconds, transition: next });
    const changed = !same(current, next);
    if (!changed && seconds === cue.fade) continue;
    const copy = { ...cue, fade: seconds };
    if (changed) {
      if (Object.keys(next).length) copy.transition = structuredClone(next);
      else delete copy.transition;
    }
    (cues ??= show.cues.slice())[i] = copy;
  }
  return cues ? { ...show, cues } : show;
}
