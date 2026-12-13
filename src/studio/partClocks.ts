import type { Cue, Show } from './model';
import type { Executor } from './executors';
import { cueDuration, partFor, type CuePart, type DetailLane, type Transition } from './transition';

export function leafLanes(lane: DetailLane): DetailLane[] {
  if (lane === 'position') return ['pan', 'tilt'];
  if (lane === 'beam') return ['zoom', 'iris', 'frost', 'framing', 'gobo'];
  return [lane];
}

type Clock = { part?: CuePart; delay: number; duration: number; lanes: DetailLane[] };
type Owners = Map<string, Partial<Record<DetailLane, CuePart>>>;

/** Build once for a whole-sheet export or a rig transfer. Avoid a search
 * through thousands of fixture IDs for every single attribute. */
export function partOwners(t?: Transition): Owners | undefined {
  if (!t?.parts) return;
  const owners: Owners = new Map();
  for (const part of t.parts) {
    const lanes = part.lanes.flatMap(leafLanes);
    for (const id of part.fixtures) {
      let row = owners.get(id);
      if (!row) owners.set(id, (row = {}));
      for (const lane of lanes) row[lane] = part;
    }
  }
  return owners;
}

/**
 * An authored family window can govern several clocks. For example, pan can
 * belong to a delayed part while tilt follows the base fade. Exclude leaves
 * with their own individual window so no output is reported twice.
 */
export function individualClocks(cue: Cue, id: string, lane: DetailLane, owners?: Owners): Clock[] {
  const result: Clock[] = [];
  for (const child of leafLanes(lane)) {
    if (child !== lane && cue.transition?.individual?.[id]?.[child]) continue;
    const part = owners ? owners.get(id)?.[child] : partFor(cue.transition, id, child);
    const clock = result.find((entry) => entry.part?.number === part?.number);
    if (clock) clock.lanes.push(child);
    else result.push({ part, delay: part?.delay ?? 0, duration: part?.duration ?? cue.fade, lanes: [child] });
  }
  return result;
}

/** Timed steps fit the entire transition, including all offsets, into a single step. */
export function stepScale(cue: Cue, bpm: number, playback?: Executor) {
  if (!playback || playback.mode === 'manual') return 1;
  const span = cueDuration(cue);
  return span ? Math.min(1, (60 * playback.beat) / bpm / span) : 1;
}

/** Avoid rescanning the patch for each sparse part in a long run sheet. */
export function plotNumbers(ids: string[], numbers: Map<string, number>) {
  const ordered = ids.map((id) => numbers.get(id)!).sort((a, b) => a - b);
  const ranges: string[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const first = ordered[i];
    while (ordered[i + 1] === ordered[i] + 1) i++;
    ranges.push(first === ordered[i] ? String(first) : first + '-' + ordered[i]);
  }
  return ranges.join(', ');
}

/** The printed run book and production handoff use the same slot and step numbers. */
export function* partRows(show: Show) {
  const patch = new Map(show.fixtures.map((f, i) => [f.id, i + 1]));
  function* collect(cues: Cue[], playback?: Executor) {
    for (const [i, cue] of cues.entries()) {
      const parts = cue.transition?.parts;
      if (!parts) continue;
      const scale = stepScale(cue, show.bpm, playback);
      for (const part of [...parts].sort((a, b) => a.number - b.number))
        yield {
          number: i + 1,
          slot: playback?.slot,
          cue,
          part,
          scale,
          fixtures: plotNumbers(part.fixtures, patch),
        };
    }
  }
  yield* collect(show.cues);
  for (const playback of [...(show.executors ?? [])].sort((a, b) => a.slot - b.slot))
    yield* collect(playback.steps, playback);
}
