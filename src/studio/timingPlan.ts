import { leadOf, roleFor } from './figures';
import { roles, type Cue, type Show } from './model';
import {
  eases,
  lanes,
  validateTransition,
  waves,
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

type Plan = { replace?: Preset | 'score'; fade?: number; patch: Transition };
function parseTiming(text: string, bpm: number): Plan {
  const plan: Plan = { patch: {} };
  const seen = new Set<string>();
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    if (!raw.trim()) continue;
    const words = raw.trim().split(/\s+/);
    const [op, target, a, b, ease] = words;
    const error = (why: string) => Error('Timing line ' + (i + 1) + ' · ' + why);
    const number = (s: string) => {
      if (!/^(?:\d+|\d*\.\d{1,4})$/.test(s) || !Number.isFinite(+s))
        throw error('Use a nonnegative number with up to four decimal places.');
      return +s;
    };
    const key = op === 'group' || op === 'lane' ? op + ' ' + target : op;
    if (seen.has(key)) throw error('Use ' + key + ' only once.');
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
    } else throw error('Use preset, fade, wave, lane or group.');
    seen.add(key);
  }
  if (!seen.size) throw Error('Enter a timing command.');
  return plan;
}

function same(a: Transition, b: Transition) {
  return (
    a.order === b.order &&
    a.stagger === b.stagger &&
    lanes.every((k) => a[k]?.start === b[k]?.start && a[k]?.end === b[k]?.end && a[k]?.ease === b[k]?.ease) &&
    roles.every(
      (k) => a.groups?.[k]?.start === b.groups?.[k]?.start && a.groups?.[k]?.end === b.groups?.[k]?.end,
    )
  );
}

/** Parse once, then copy only affected cues. Preserve explicit cuts and
 * unrelated timing banks unless the operator requested a replacement. */
export function editTiming(show: Show, indices: number[], text: string): Show {
  const { replace, fade, patch } = parseTiming(text, show.bpm);
  if (!indices.length) throw Error('Select a cue to edit.');
  let cues: Cue[] | undefined;
  for (const i of new Set(indices)) {
    const cue = show.cues[i];
    if (!Number.isInteger(i) || !cue) throw Error('Choose an existing cue.');
    const current = cue.transition ?? {};
    const base = replace === 'score' ? scoreTiming(cue, i) : replace ? preset(replace) : current;
    const next = { ...base, ...patch };
    if (patch.groups) next.groups = { ...base.groups, ...patch.groups };
    validateTransition(next);
    const changed = !same(current, next);
    const seconds = fade ?? cue.fade;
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
