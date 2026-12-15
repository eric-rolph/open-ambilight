import type { Executor } from './executors';
import type { Cue, Fixture } from './model';
import { isNative } from './nativeFrame';
import { isWheel } from './goboSlots';
import { partFor, type DetailLane } from './transition';
import { validAttribute, trackingIssue, type Attribute } from './tracking';

export const priorityNames = {
  lowest: 'Lowest',
  low: 'Low',
  normal: 'Normal',
  high: 'High',
  highest: 'Highest',
  htp: 'HTP',
  swap: 'Swap',
  super: 'Super',
};
export type PriorityClass = keyof typeof priorityNames;
const ranks = Object.keys(priorityNames) as PriorityClass[];
export type Assertion =
  | 'all'
  | {
      parts?: number[];
      fixtures?: Record<string, 'all' | Attribute[]>;
    };

export function priorityRank(x: Executor) {
  return ranks.indexOf(x.priorityClass ?? 'normal');
}
export function labelPriority(x: Executor) {
  if (x.priorityClass && ['htp', 'swap', 'super'].includes(x.priorityClass))
    return priorityNames[x.priorityClass];
  return (x.priorityClass ? priorityNames[x.priorityClass] + ' · ' : '') + 'P' + x.trackingPriority;
}
export function validatePolicy(x: Executor) {
  if (
    x.priorityClass !== undefined &&
    (typeof x.priorityClass !== 'string' || !Object.hasOwn(priorityNames, x.priorityClass))
  )
    throw Error('Choose a playback priority class.');
  if (
    (x.assertAll !== undefined && x.assertAll !== true) ||
    (x.hardLtp !== undefined && (x.hardLtp !== true || !x.priorityClass || x.priorityClass === 'htp')) ||
    (x.trackingPriority === undefined &&
      [x.assertAll, x.priorityClass, x.hardLtp].some((v) => v !== undefined))
  )
    throw Error('Check the tracking playback rules. HTP has its own intensity fader.');
}

export function validateAssertion(q: Cue, ids: ReadonlySet<string>, patch: ReadonlyMap<string, Fixture>) {
  const a = q.assert;
  if (a === 'all') return;
  const record = (v: unknown) =>
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    [null, Object.prototype].includes(Object.getPrototypeOf(v));
  if (
    !a ||
    !record(a) ||
    !Object.keys(a).length ||
    Object.keys(a).some((k) => !['parts', 'fixtures'].includes(k))
  )
    throw Error('Choose the step, parts or fixture parameters for Assert.');
  if (Object.hasOwn(a, 'parts')) {
    const parts = a.parts;
    if (
      !Array.isArray(parts) ||
      !parts.length ||
      parts.length > 99 ||
      new Set(parts).size !== parts.length ||
      parts.some((n) => !q.transition?.parts?.some((p) => p.number === n))
    )
      throw Error('Assert references a missing or repeated step part.');
  }
  if (Object.hasOwn(a, 'fixtures')) {
    if (!record(a.fixtures) || !Object.keys(a.fixtures!).length) throw Error('Select fixtures for Assert.');
    for (const [id, attrs] of Object.entries(a.fixtures!)) {
      if (!ids.has(id)) throw Error('Assert references a missing fixture.');
      if (attrs === 'all') continue;
      const f = patch.get(id);
      if (
        !Array.isArray(attrs) ||
        !attrs.length ||
        attrs.length > 8192 ||
        new Set(attrs).size !== attrs.length ||
        attrs.some((k) => typeof k !== 'string' || !validAttribute(k) || (f && trackingIssue(f, k)))
      )
        throw Error('Check Assert parameters against the fixture mode.');
    }
  }
}

// A carried dimmer can fade in either direction when the visible owner changes.
// Both up and down refer to the same intensity parameter.
export function asserted(q: Cue, id: string, attr: Attribute) {
  const a = q.assert;
  if (!a || a === 'all') return !!a;
  const row = a.fixtures && Object.hasOwn(a.fixtures, id) ? a.fixtures[id] : undefined;
  if (row === 'all' || row?.includes(attr)) return true;
  if (!a.parts) return false;
  const match = (lane: DetailLane) => a.parts!.includes(partFor(q.transition, id, lane)?.number ?? -1);
  if (attr === 'level' || attr.endsWith(':level')) return match('up') || match('down');
  if (attr === 'color' || attr.endsWith(':color')) return match('color');
  if (isNative(attr)) return match('framing');
  if (isWheel(attr)) return match('gobo');
  return match(attr as DetailLane);
}

/** Remap sparse references along with the moves. Never widen a removed target. */
export function remapAssertions(
  q: Cue,
  targets: (id: string) => readonly string[],
  missing?: (id: string) => void,
) {
  const a = q.assert;
  if (!a || a === 'all') return;
  const parts = a.parts?.filter((n) => q.transition?.parts?.some((p) => p.number === n));
  const rows = new Map<string, 'all' | Attribute[]>();
  for (const [id, attrs] of Object.entries(a.fixtures ?? {})) {
    const dest = targets(id);
    if (!dest.length) missing?.(id);
    for (const key of dest) {
      if (rows.has(key)) throw Error('Multiple Assert assignments target fixture ' + key + '.');
      rows.set(key, attrs === 'all' ? attrs : [...attrs]);
    }
  }
  if (!parts?.length && !rows.size) delete q.assert;
  else
    q.assert = {
      ...(parts?.length ? { parts } : {}),
      ...(rows.size ? { fixtures: Object.fromEntries(rows) } : {}),
    };
}
