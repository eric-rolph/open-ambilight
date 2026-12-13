import { demoMap } from './score';
import { scanTrack, type SongMap } from './songScan';
import { playerMap } from './playerMap';
import type { BeatGrid } from './songTiming';
import { alignMusic, frameTimes, type MusicEvent, type MusicKind } from './referenceTiming';
import type { Study, Placement } from './referenceScore';

export type ReferenceSong = {
  buffer?: AudioBuffer;
  title: string;
  bpm: number;
  offset: number;
  sensitivity: number;
  grid: BeatGrid;
  peaks?: Float32Array;
  manualTempo?: boolean;
  map?: SongMap;
  bins?: Uint8Array;
  demo: boolean;
};
export type Landmark = MusicEvent & { reason: string; energy: number; bass: number };

export function songEvents(map: SongMap, duration: number): Landmark[] {
  if (!(map.duration > 0)) throw Error('The song clock has no duration.');
  return map.moments.map((m) => ({
    at: +((m.time * duration) / map.duration).toFixed(5),
    // The Director calls the last measured bass return a finale. A quiet
    // theatrical ending also called a finale must never be promoted to a drop.
    kind: m.scene === 'finale' && m.reason.startsWith('Final bass return') ? 'drop' : m.scene,
    confidence: m.confidence,
    reason: m.reason,
    energy: m.energy,
    bass: m.bass,
  }));
}

export async function scanMusic(track: ReferenceSong, duration: number, bpm: number, job: AbortSignal) {
  job.throwIfAborted();
  const map =
    track.map ??
    (track.buffer
      ? await scanTrack(track.buffer, job)
      : track.bins
        ? playerMap(track.bins, duration, track.bpm, track.offset)
        : track.demo
          ? demoMap(duration, Math.round(bpm))
          : undefined);
  job.throwIfAborted();
  if (!map) throw Error('Load a recording in Studio to scan the song. You can still place markers by hand.');
  return {
    events: songEvents(map, duration),
    grid: track.manualTempo
      ? track.grid
      : {
          offset: (map.offset * duration) / map.duration,
          step: ((60 / map.bpm) * duration) / map.duration,
        },
  };
}

export function inPassage(p: Placement, t: number) {
  return t >= p.start && t < +(p.start + p.length).toFixed(5);
}
function weight(kind: MusicKind) {
  return kind === 'drop'
    ? 4
    : kind === 'finale'
      ? 3
      : kind === 'build' || kind === 'breakdown'
        ? 2
        : kind === 'suspense'
          ? 1
          : 0;
}

/** Resolve strong returns before taking nearby cues for pickups. Never
 * replace a manual anchor, displace a lock or put a release on a blackout. */
export function syncPassage(study: Study, p: Placement, events: Landmark[]) {
  const choices = events
    .filter((m) => weight(m.kind) && inPassage(p, m.at) && m.confidence >= 0.55)
    .sort((a, b) => weight(b.kind) - weight(a.kind) || b.confidence - a.confidence || a.at - b.at);
  let revised = study;
  const used: number[] = [];
  const initial = frameTimes(study, p);
  for (const m of choices) {
    if (frameTimes(revised, p).some((t, i) => Math.abs(t.at - m.at) < 0.05 && revised.frames[i].music))
      continue;
    const candidates = revised.frames
      .flatMap((f, index) => {
        if (
          index === 0 ||
          f.locked ||
          f.music ||
          (m.kind === 'drop' && (f.design.style === 'blackout' || !f.design.gain))
        )
          return [];
        const distance = Math.abs(initial[index].at - m.at);
        if (distance > Math.max(2, p.length * 0.26)) return [];
        const attraction = m.kind === 'drop' ? -f.visual.level : m.kind === 'suspense' ? f.visual.level : 0;
        return [{ index, cost: distance + attraction * Math.min(3, p.length / 10) }];
      })
      .sort((a, b) => a.cost - b.cost);
    for (const { index } of candidates) {
      try {
        revised = alignMusic(revised, p, [{ ...m, index }]);
        used.push(index);
        break;
      } catch {
        // A closer cue can be on the opposite side of a fixed endpoint.
      }
    }
  }
  if (!used.length)
    throw Error('No new musical landmarks fit. Pick a marker and look to align them manually.');
  return { study: revised, used };
}
