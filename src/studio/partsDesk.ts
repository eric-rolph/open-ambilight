import { clamp, type Show } from './model';
import { modifyTiming, nameOf, round } from './timingDesk';
import { leafLanes } from './partClocks';
import { type CuePart, type DetailLane } from './transition';

export type PartEdge = 'start' | 'move' | 'end';

/** Keep the opposite edge fixed. Snapping is relative to GO, including
 * on a zero-duration hit. Moving a bar preserves its exact duration. */
export function movePart(p: CuePart, edge: PartEdge, delta: number, step: number): CuePart {
  if (!Number.isFinite(delta) || !Number.isFinite(step) || step < 0) throw Error('Invalid timing grid.');
  const snap = (v: number) => round(step ? Math.round(v / step) * step : v);
  const end = p.delay + p.duration;
  if (edge === 'move') return { ...p, delay: clamp(snap(p.delay + delta), 0, 120) };
  if (edge === 'end') return { ...p, duration: clamp(round(snap(end + delta) - p.delay), 0, 120) };
  const delay = clamp(snap(p.delay + delta), Math.max(0, end - 120), Math.min(end, 120));
  return { ...p, delay, duration: clamp(round(end - delay), 0, 120) };
}

export function editPart(s: Show, indices: number[], n: number, fn: (p: CuePart) => CuePart | undefined) {
  let k = 0;
  return modifyTiming(s, indices, (t) => {
    const i = indices[k++];
    const part = t.parts?.find((p) => p.number === n);
    if (!part)
      throw Error(
        'Cue ' + (i + 1) + ' has no part ' + n + '. Choose a smaller range or copy the part first.',
      );
    const changed = fn(part);
    const next = { ...t };
    const parts = t.parts!.filter((p) => p.number !== n);
    if (changed) {
      if (parts.some((other) => other.number === changed.number))
        throw Error('Cue ' + (i + 1) + ' already has part ' + changed.number + '. Choose a free number.');
      const ids = new Set(changed.fixtures);
      const keys = new Set(changed.lanes.flatMap(leafLanes));
      for (const p of parts) {
        const conflict = p.lanes.flatMap(leafLanes).find((key) => keys.has(key));
        if (!conflict) continue;
        const id = p.fixtures.find((id) => ids.has(id));
        if (id)
          throw Error(
            'Cue ' +
              (i + 1) +
              ' · ' +
              nameOf(conflict) +
              ' on fixture ' +
              (1 + s.fixtures.findIndex((f) => f.id === id)) +
              ' belongs to part ' +
              p.number +
              '. Remove it there first.',
          );
      }
      parts.push(changed);
    }
    if (parts.length) next.parts = parts.sort((a, b) => a.number - b.number);
    else delete next.parts;
    return next;
  });
}

function freeNumber(s: Show, indices: number[]) {
  const taken = new Set(indices.flatMap((i) => s.cues[i].transition?.parts?.map((p) => p.number) ?? []));
  for (let n = 1; n <= 99; n++) if (!taken.has(n)) return n;
  throw Error('No free part number across this range. Remove a part or choose fewer cues.');
}

/** Capture only unassigned fixtures. Never silently take over existing data. */
export function addPart(s: Show, indices: number[], split?: number) {
  const n = freeNumber(s, indices);
  const show = modifyTiming(s, indices, (t, q) => {
    let parts = t.parts?.slice() ?? [];
    if (split !== undefined) {
      const p = parts.find((p) => p.number === split);
      if (!p || p.fixtures.length < 2)
        throw Error('Split needs at least two fixtures in part ' + split + ' on every selected cue.');
      const ids = new Set(p.fixtures);
      const list = s.fixtures.filter((f) => ids.has(f.id)).map((f) => f.id);
      const middle = Math.ceil(list.length / 2);
      parts = parts.map((other) => (other === p ? { ...p, fixtures: list.slice(0, middle) } : other));
      parts.push({
        ...p,
        lanes: p.lanes.slice(),
        name: Array.from(p.name).slice(0, 30).join('') + ' · B',
        number: n,
        fixtures: list.slice(middle),
      });
    } else {
      const preferred: DetailLane[] = [
        'color',
        'up',
        'down',
        'position',
        'beam',
        'pan',
        'tilt',
        'iris',
        'zoom',
        'frost',
        'gobo',
        'framing',
      ];
      let added = false;
      for (const lane of preferred) {
        const keys = leafLanes(lane);
        const used = new Set(
          parts
            .filter((p) => p.lanes.flatMap(leafLanes).some((k) => keys.includes(k)))
            .flatMap((p) => p.fixtures),
        );
        const lights = s.fixtures.filter(
          (f) =>
            !used.has(f.id) &&
            (['color', 'up', 'down'].includes(lane) || f.kind === 'moving_head' || f.kind === 'spot'),
        );
        if (!lights.length) continue;
        parts.push({
          number: n,
          name: nameOf(lane),
          fixtures: lights.map((f) => f.id),
          lanes: [lane],
          delay: 0,
          duration: q.fade || Math.min(120, 120 / s.bpm),
          ease: 'smooth',
        });
        added = true;
        break;
      }
      if (!added)
        throw Error('Every available attribute has a part. Split a bank or release an attribute first.');
    }
    return { ...t, parts: parts.sort((a, b) => a.number - b.number) };
  });
  return { show, number: n };
}

/** Release only the selected part's leaves. A shared family override also
 * belongs to siblings in other parts. Preserve their windows explicitly. */
export function releasePartWindows(s: Show, indices: number[], number: number) {
  return modifyTiming(s, indices, (t) => {
    const part = t.parts?.find((p) => p.number === number);
    if (!part) throw Error('Choose cues with a part ' + number + '.');
    const owned = new Set(part.lanes.flatMap(leafLanes));
    const individual = { ...t.individual };
    for (const id of part.fixtures) {
      if (!Object.hasOwn(individual, id)) continue;
      const row = { ...individual[id] };
      for (const family of ['position', 'beam'] as const) {
        const w = row[family],
          children = leafLanes(family);
        if (!w || !children.some((k) => owned.has(k))) continue;
        for (const child of children) if (!owned.has(child) && !row[child]) row[child] = { ...w };
        delete row[family];
      }
      for (const key of owned) delete row[key];
      if (Object.keys(row).length) individual[id] = row;
      else delete individual[id];
    }
    const out = { ...t };
    if (Object.keys(individual).length) out.individual = individual;
    else delete out.individual;
    return out;
  });
}

/** Selecting an entire family supersedes any selected children in this part. */
export function toggleLane(p: CuePart, key: DetailLane): CuePart {
  const selected = p.lanes.includes(key);
  const keys = leafLanes(key);
  const lanes = p.lanes.filter((k) => !leafLanes(k).some((child) => keys.includes(child)));
  if (!selected) lanes.push(key);
  if (!lanes.length) throw Error('Select another attribute before removing this one, or delete the part.');
  return { ...p, lanes };
}
