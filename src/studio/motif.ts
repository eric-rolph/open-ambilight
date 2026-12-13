import type { SongMap } from './songScan';

export type MotifPart = { family: number; visit: number; total: number; first: number };

/** Keep raw detection separate from the choice of which return to make a finale.
 * Do not move or invent attacks, overwrite explicit finales, or edit the input. */
export function arrangeMap(map: SongMap): SongMap {
  const drops = map.moments.filter((m) => m.scene === 'drop');
  if (drops.length < 2 || map.moments.some((m) => m.scene === 'finale')) return map;
  const last = drops.at(-1)!;
  return {
    ...map,
    moments: map.moments.map((m) =>
      m === last
        ? {
            ...m,
            scene: 'finale',
            reason: 'Final bass return · ' + m.reason,
          }
        : m,
    ),
  };
}

/** Distinguish A–B–A callbacks from a single sustained hook. A phrase can
 * straddle several cues. Count its entrance once, and preserve the same
 * identity on those cues. Silence and interludes separate visits. */
export function motifParts(map: SongMap): (MotifPart | undefined)[] {
  const visits = new Map<number, number[]>();
  let previous: number | undefined;
  const entries = map.moments.map((m, i) => {
    const id = m.phrase;
    if (
      id === undefined ||
      !Number.isSafeInteger(id) ||
      id < 0 ||
      m.scene === 'suspense' ||
      m.scene === 'build' ||
      m.scene === 'outro'
    ) {
      previous = undefined;
      return;
    }
    const starts = visits.get(id) ?? [];
    if (previous !== id || m.scene === 'drop' || m.scene === 'finale') starts.push(i);
    visits.set(id, starts);
    previous = id;
    return { id, starts, visit: starts.length - 1 };
  });
  const callbacks = Array.from(visits.values()).filter((starts) => starts.length > 1);
  const families = new Map<number, number>();
  return entries.map((entry, i) => {
    if (!entry) return;
    const { id, starts, visit } = entry;
    if (starts.length === 1 && !callbacks.some((a) => a[0] < i && i < a.at(-1)!)) return;
    const family = families.get(id) ?? families.size;
    families.set(id, family);
    return { family, visit, total: starts.length, first: starts[0] };
  });
}
