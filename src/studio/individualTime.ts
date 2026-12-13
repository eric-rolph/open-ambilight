import { framePreset } from './framing';
import { fixtureNumbers, resolveMask, validateShow, type Show, type Cue } from './model';
import { individualWindow, type DetailLane, type Window, type Transition, type Wave } from './transition';
import { laneBounds, modifyTiming, timingStudy } from './timingDesk';
import { timingFan } from './timingFan';
export { fanRanks } from './timingFan';

export const banks = {
  levels: ['up', 'down', 'color', 'position', 'beam'],
  position: ['position', 'pan', 'tilt'],
  optics: ['beam', 'zoom', 'iris', 'frost', 'framing', 'gobo'],
} as const;
export type Bank = keyof typeof banks;

export function timeSelection(s: Show, input: string) {
  const ids = new Set(resolveMask(input, s.fixtures));
  const list = s.fixtures.flatMap((f, j) => (ids.has(f.id) ? [j] : []));
  if (!list.length) throw Error('Select at least one fixture.');
  return list;
}
export function numberList(s: Show, selection: number[]) {
  return fixtureNumbers(
    selection.map((n) => s.fixtures[n].id),
    s.fixtures,
  ).replaceAll(' ', '');
}

type Change = (base: Window, cue: Cue, ordinal: number) => Window | undefined;
/** Copy on write, one history entry for the entire cue / fixture selection. */
export function editIndividuals(
  s: Show,
  indices: number[],
  selection: number[],
  lane: DetailLane | 'all',
  change?: Change,
) {
  if (!selection.length || selection.some((i) => !Number.isInteger(i) || !s.fixtures[i]))
    throw Error('Check fixture selection.');
  return modifyTiming(s, indices, (t, cue) => {
    const individual = { ...t.individual };
    for (const i of selection) {
      const id = s.fixtures[i].id;
      if (lane === 'all') {
        delete individual[id];
        continue;
      }
      const prev = Object.hasOwn(individual, id) ? individual[id] : undefined;
      const next = change?.(laneBounds(s, cue, lane, i), cue, i);
      const record = { ...prev };
      if (next) record[lane] = { ...next };
      else delete record[lane];
      if (Object.keys(record).length) individual[id] = record;
      else delete individual[id];
    }
    const out: Transition = { ...t };
    if (Object.keys(individual).length) out.individual = individual;
    else delete out.individual;
    return out;
  });
}

export function explicitTime(t: Transition | undefined, id: string, lane: DetailLane) {
  const rows = t?.individual;
  return rows && Object.hasOwn(rows, id) ? rows[id][lane] : undefined;
}
export function timingSource(t: Transition | undefined, id: string, lane: DetailLane) {
  return explicitTime(t, id, lane) ? 'Individual' : individualWindow(t, id, lane) ? 'Family' : 'Inherited';
}

export function fanTime(
  s: Show,
  indices: number[],
  selection: number[],
  lane: DetailLane,
  order: Wave,
  offset: number,
  curve?: Window['ease'],
) {
  const window = timingFan(s, selection, order, offset, curve);
  return editIndividuals(s, indices, selection, lane, (base, _cue, k) => window(k, base.ease));
}

export function individualStudy(base: Show) {
  let s = timingStudy(base);
  const bank = s.fixtures.flatMap((f, i) =>
    f.enabled && f.group === 'truss' && f.kind === 'moving_head' ? [i] : [],
  );
  const targets = bank.length ? bank : [0];
  const strip = s.fixtures.length === 1;
  if (!strip) {
    // Give every optical lane in the demonstration a visible change to time.
    const before = s.cues[2].layers.find((l) => l.target === 'truss');
    const after = s.cues[3].layers.find((l) => l.target === 'truss');
    if (before && after) {
      Object.assign(before, { iris: 0.32, frost: 0.55, framing: framePreset('portrait') });
      Object.assign(after, { iris: 1, frost: 0, framing: framePreset('open') });
    }
  }
  const lanes: [DetailLane, Wave, number, Window['ease']][] = strip
    ? [['color', 'together', 0, 'smooth']]
    : [
        ['pan', 'left', 0.48, 'smooth'],
        ['tilt', 'center', 0.26, 'out'],
        ['iris', 'edges', 0.65, 'smooth'],
        ['color', 'right', 0.41, 'linear'],
      ];
  for (const [lane, order, amount, ease] of lanes) {
    s = fanTime(s, [3], targets, lane, order, amount, ease);
  }
  if (strip) s = editIndividuals(s, [3], [0], 'color', () => ({ start: 0.2, end: 0.78, ease: 'smooth' }));
  return validateShow({ ...s, name: strip ? 'Nightfall · Color hold' : 'Nightfall · Crossing beams' });
}
