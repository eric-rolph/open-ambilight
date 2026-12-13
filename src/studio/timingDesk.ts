import type { StageGroupRole } from '../types';
import { clamp, groups, roles, type Show, type Cue, validateShow } from './model';
import {
  type Transition,
  type Wave,
  type Lane,
  type DetailLane,
  individualWindow,
  detailLanes,
  type Window,
  waveRank,
  validateTransition,
} from './transition';
import { scoreTiming, preset, timingBudget } from './timingPlan';
import { roleFor } from './figures';
import { section } from './revision';
import { motionExample } from './motionEdit';

export const labels = {
  up: 'Fade up',
  down: 'Fade down',
  color: 'Color',
  position: 'Position',
  beam: 'Beam',
} as const;
export const inks: Record<Lane, string> = {
  up: '#7be4cb',
  down: '#fcaa95',
  color: '#e09df7',
  position: '#8eb6ff',
  beam: '#fad583',
};
export const lanes = Object.keys(labels) as Lane[];
export const orders: Record<Wave, string> = {
  together: 'Together',
  left: 'Left to right',
  right: 'Right to left',
  center: 'Center out',
  edges: 'Edges in',
  forward: 'Fixture order',
  reverse: 'Reverse order',
};
export const detailNames = {
  ...labels,
  pan: 'Pan',
  tilt: 'Tilt',
  zoom: 'Zoom',
  iris: 'Iris',
  frost: 'Frost',
  framing: 'Framing',
  gobo: 'Gobo',
} as const;
export type Row = DetailLane | StageGroupRole;
export const isLane = (r: Row): r is DetailLane => Object.hasOwn(detailNames, r);
export const familyOf = (r: DetailLane): Lane =>
  Object.hasOwn(labels, r) ? (r as Lane) : r === 'pan' || r === 'tilt' ? 'position' : 'beam';
export const nameOf = (r: Row) => (isLane(r) ? detailNames[r] : groups[r]);
export const inkOf = (r: Row) =>
  isLane(r)
    ? inks[familyOf(r)]
    : ['#83b3ff', '#dda0fe', '#ffce87', '#9de5aa', '#f798b5', '#9ce0ed'][roles.indexOf(r)];
export const round = (n: number) => Math.round(n * 1e6) / 1e6;
export function readRow(t: Transition | undefined, lane: Row): Window {
  return { start: 0, end: 1, ease: 'linear', ...(isLane(lane) ? t?.[familyOf(lane)] : t?.groups?.[lane]) };
}
export function writeRow(t: Transition | undefined, lane: Row, w?: Window): Transition {
  const next = { ...t };
  if (isLane(lane)) {
    if (familyOf(lane) !== lane) throw Error('Select Fixtures to edit a single attribute.');
    if (w) next[familyOf(lane)] = { ...w };
    else delete next[familyOf(lane)];
  } else {
    const g = { ...next.groups };
    if (w) g[lane] = { start: w.start, end: w.end };
    else delete g[lane];
    if (Object.keys(g).length) next.groups = g;
    else delete next.groups;
  }
  validateTransition(next);
  return next;
}
export type Scope = 'cue' | 'section' | 'phrase' | 'range' | 'song';
export function timingTargets(s: Show, i: number, scope: Scope, first = 1, last = s.cues.length): number[] {
  const c = s.cues[i];
  if (!c) throw Error('Select an incoming cue.');
  if (
    scope === 'range' &&
    (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last > s.cues.length || last < first)
  )
    throw Error('Choose a valid cue range.');
  if (scope === 'phrase' && c.phraseFamily === undefined)
    throw Error('Choose a cue with a recognized phrase first.');
  return s.cues.flatMap((q, j) =>
    (
      scope === 'cue'
        ? j === i
        : scope === 'section'
          ? section(q) === section(c)
          : scope === 'phrase'
            ? q.phraseFamily === c.phraseFamily
            : scope === 'song' || (j >= first - 1 && j < last)
    )
      ? [j]
      : [],
  );
}

export type TimingFile = { format: 'open-ambilight/timing/1'; fade: number; transition: Transition };
export function snapshot(q: Cue): TimingFile {
  return { format: 'open-ambilight/timing/1', fade: q.fade, transition: structuredClone(q.transition ?? {}) };
}
export const timingFileLimit = 16 * 1024 * 1024;
export function readTiming(raw: string, fixtureIds?: ReadonlySet<string>): TimingFile {
  if (raw.length > timingFileLimit) throw Error('Choose a timing file up to 16 MiB.');
  const obj = JSON.parse(raw);
  if (
    !obj ||
    obj.format !== 'open-ambilight/timing/1' ||
    Object.keys(obj).some((k) => !['format', 'fade', 'transition'].includes(k)) ||
    !Number.isFinite(obj.fade) ||
    obj.fade < 0 ||
    obj.fade > 120
  )
    throw Error('Choose a Studio timing file.');
  validateTransition(obj.transition, fixtureIds);
  if (!obj.transition.individual && raw.length > 16384)
    throw Error('A shared timing file must fit in 16 KiB.');
  return obj;
}
export function modifyTiming(
  show: Show,
  ids: number[],
  fn: (t: Transition, q: Cue) => Transition,
  fade?: number,
) {
  if (fade !== undefined && (!Number.isFinite(fade) || fade < 0 || fade > 120))
    throw Error('Enter a fade of 0 to 120 seconds.');
  const cues = show.cues.slice();
  let fixtureIds: Set<string> | undefined;
  const account = ids.length > 1 ? timingBudget(show, ids) : undefined;
  let changed = false;
  for (const i of ids) {
    const q = show.cues[i];
    if (!q) throw Error('Choose a cue in this show.');
    const next = fn(q.transition ?? {}, q);
    validateTransition(
      next,
      next.individual ? (fixtureIds ??= new Set(show.fixtures.map((f) => f.id))) : undefined,
    );
    const serialized = JSON.stringify(next);
    account?.({ ...q, fade: fade ?? q.fade, transition: Object.keys(next).length ? next : undefined });
    if (JSON.stringify(q.transition ?? {}) === serialized && (fade === undefined || fade === q.fade))
      continue;
    changed = true;
    const out = { ...q, fade: fade ?? q.fade };
    if (Object.keys(next).length) out.transition = structuredClone(next);
    else delete out.transition;
    cues[i] = out;
  }
  return changed ? { ...show, cues } : show;
}
export function shiftSpan(mode: 'start' | 'end' | 'move', base: Window, delta: number, step: number): Window {
  if (!Number.isFinite(step) || step < 0 || !Number.isFinite(delta)) throw Error('Invalid point.');
  const snap = (v: number) => round(step > 0 && v > 0 && v < 1 ? Math.round(v / step) * step : v);
  const { start, end } = base;
  if (mode === 'start') return { ...base, start: clamp(snap(start + delta), 0, end) };
  if (mode === 'end') return { ...base, end: clamp(snap(end + delta), start, 1) };
  const left = clamp(snap(start + delta), 0, Math.max(0, 1 - (end - start)));
  return { ...base, start: left, end: clamp(round(left + (end - start)), left, 1) };
}
export const available = (s: Show, i: number) => (s.cues[i + 1]?.time ?? s.duration) - s.cues[i].time;
export function timingBrief(s: Show, i: number, ids: number[], selection?: string) {
  const q = s.cues[i],
    t = q.transition;
  return (
    'Timing v1\n' +
    JSON.stringify({
      bpm: s.bpm,
      count: ids.length,
      fixtures: s.fixtures.length,
      ...(selection && selection.length <= 160 ? { selection } : {}),
      scene: roleFor(q),
      fade: q.fade,
      order: t?.order ?? 'together',
      stagger: round((t?.stagger ?? 0) * 100),
    })
  );
}
export function timingStudy(s: Show) {
  const show = motionExample(s);
  return validateShow({
    ...show,
    name: s.fixtures.length === 1 ? 'Nightfall · Pixel timing' : 'Nightfall · Cue timing',
    cues: show.cues.map((c, i) => {
      if (!i) return c;
      const custom: Record<number, [Parameters<typeof preset>[0], number]> = {
        3: ['sweep', 8],
        5: ['chase', 4],
        6: ['split', 4],
        9: ['bloom', 4],
        11: ['drift', 6],
        13: ['settle', 8],
        15: ['bloom', 6],
      };
      const entry = custom[i];
      const trans = entry ? preset(entry[0]) : scoreTiming(c, i);
      return {
        ...c,
        ...(entry ? { fade: Math.min((entry[1] * 60) / show.bpm, available(show, i)) } : {}),
        ...(Object.keys(trans).length ? { transition: trans } : {}),
      };
    }),
  });
}
function safe(value: string | number) {
  if (typeof value === 'number') return String(round(value));
  return (
    '"' +
    (/^(?:'|\s*[=+\-@＝＋－＠]|\s*[\t\r\n])/u.test(value) ? "'" : '') +
    value.replaceAll('"', '""') +
    '"'
  );
}
/** A solo strip has one pair of motors. Its diodes use the pixel rank. */
function fixtureRank(show: Show, order: Wave, ordinal: number, lane: Lane, pixel: number) {
  const f = show.fixtures[ordinal];
  if (show.fixtures.length > 1) return waveRank(order, f.x, ordinal / (show.fixtures.length - 1));
  if (f.kind !== 'strip' || f.ledCount < 2 || lane === 'beam' || lane === 'position') return 0;
  const u = pixel / (f.ledCount - 1);
  return waveRank(order, u, u);
}
function schedule(t: Transition | undefined, lane: Lane, group: StageGroupRole, rank: number) {
  const g = readRow(t, group),
    w = readRow(t, lane);
  const offset = !t?.order || t.order === 'together' ? 0 : (t.stagger ?? 0);
  const first = g.start + (g.end - g.start) * offset * rank;
  const factor = (g.end - g.start) * (1 - offset);
  return { ...w, start: first + factor * w.start, end: first + factor * w.end };
}
export function laneBounds(show: Show, q: Cue, key: DetailLane, ordinal: number, pixel = 0): Window {
  const own = individualWindow(q.transition, show.fixtures[ordinal].id, key);
  if (own) return { ...own };
  const lane = familyOf(key);
  const order = q.transition?.order ?? 'together';
  return schedule(
    q.transition,
    lane,
    show.fixtures[ordinal].group,
    fixtureRank(show, order, ordinal, lane, pixel),
  );
}

/** Cache actual occupied extrema by order. Preserve original ordinals across muted fixtures.
 * The only interior extrema of waveRank are at the center of a strip. */
function occupied(show: Show, order: Wave) {
  const found = new Map<StageGroupRole, { min: number; max: number }>();
  show.fixtures.forEach((f, i) => {
    if (!f.enabled) return;
    const r = found.get(f.group) ?? { min: 1, max: 0 };
    const n = f.ledCount - 1;
    for (const pixel of show.fixtures.length === 1 && n > 0 ? [0, Math.floor(n / 2), n] : [0]) {
      const rank = fixtureRank(show, order, i, 'color', pixel);
      r.min = Math.min(r.min, rank);
      r.max = Math.max(r.max, rank);
    }
    found.set(f.group, r);
  });
  return found;
}
export function timingCsv(show: Show) {
  const header =
    'Cue,Name,Start s,Fade s,Before next s,Group,Attribute,Easing,Wave,Stagger %,Earliest delay s,Duration s,Latest end s';
  const ordinal = new Map(show.fixtures.map((f, k) => [f.id, k]));
  const individual = show.cues.some((q) => q.transition?.individual);
  const rows = [header + (individual ? ',Source,Fixture,Fixture name' : '')];
  const cache = new Map<Wave, ReturnType<typeof occupied>>();
  show.cues.forEach((q, i) => {
    const t = q.transition,
      order = t?.order ?? 'together',
      offset = order === 'together' ? 0 : (t?.stagger ?? 0);
    if (!cache.has(order)) cache.set(order, occupied(show, order));
    for (const group of roles) {
      const ranks = cache.get(order)!.get(group);
      if (!ranks) continue;
      for (const lane of lanes) {
        const motor = show.fixtures.length === 1 && (lane === 'beam' || lane === 'position');
        const l = schedule(t, lane, group, motor ? 0 : ranks.min);
        const last = schedule(t, lane, group, motor ? 0 : ranks.max);
        const start = l.ease === 'hold' ? l.end : l.start;
        const delay = start * q.fade,
          length = (l.end - start) * q.fade;
        rows.push(
          [
            i + 1,
            q.name,
            q.time,
            q.fade,
            available(show, i),
            groups[group],
            labels[lane],
            l.ease,
            orders[order],
            offset * 100,
            delay,
            length,
            last.end * q.fade,
            ...(individual ? ['Group default', '', ''] : []),
          ]
            .map(safe)
            .join(','),
        );
      }
    }
    for (const [id, values] of Object.entries(t?.individual ?? {})) {
      const n = ordinal.get(id);
      if (n === undefined) throw Error('Timing fixture missing from this patch.');
      const f = show.fixtures[n];
      for (const key of detailLanes) {
        const v = values[key];
        if (!v) continue;
        const start = v.ease === 'hold' ? v.end : v.start;
        rows.push(
          [
            i + 1,
            q.name,
            q.time,
            q.fade,
            available(show, i),
            groups[f.group],
            detailNames[key],
            v.ease,
            'Individual',
            0,
            start * q.fade,
            (v.end - start) * q.fade,
            v.end * q.fade,
            f.enabled ? 'Override' : 'Override · muted',
            n + 1,
            f.name,
          ]
            .map(safe)
            .join(','),
        );
      }
    }
  });
  return '\uFEFF' + rows.join('\r\n') + '\r\n';
}
