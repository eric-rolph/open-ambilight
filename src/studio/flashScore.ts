import type { MusicHit, SongMap } from './songScan';

export const flashNames = ['Off', 'Director', 'Photographers', 'Split banks', 'Iris', 'Shutter sweep', 'Strobe bars', 'Pixel burst'];
export const shutterSweep = 5;
export type Flash = { time: number; kind: number; strength: number };

// Pick attacks, not a free-running oscillator. One exposure per phrase window,
// with room before the next section for the actual release.
export function scoreFlashes(map: Pick<SongMap, 'moments' | 'hits' | 'duration' | 'bpm'>): Flash[] {
  const out: Flash[] = [];
  const beat = 60 / map.bpm;
  let cursor = 0;
  const hits = map.hits ?? [];
  function add(time: number, kind: number, strength: number) {
    if (time >= (out.at(-1)?.time ?? -10) + 1.3 && time >= 0 && time < map.duration)
      out.push({ time, kind, strength });
  }
  for (const [index, { time, scene }] of map.moments.entries()) {
    const end = map.moments[index + 1]?.time ?? map.duration;
    const drop = scene === 'drop' || scene === 'finale';
    const build = scene === 'build';
    const groove = scene === 'groove';
    if (!drop && !build && !groove) continue;
    if (drop) {
      if (time - (out.at(-1)?.time ?? -10) < 1.3) out.pop();
      add(time, scene === 'finale' ? 4 : 2, 1);
    }
    const width = beat * (build ? 6 : drop ? 8 : 16);
    while (cursor < hits.length && hits[cursor].time < time) cursor++;
    for (let start = time; start < end; start += width) {
      let pick: MusicHit | undefined, best = groove ? .66 : .43;
      const until = Math.min(end, start + width);
      while (cursor < hits.length && hits[cursor].time < until) {
        const hit = hits[cursor++];
        if (hit.time > end - .56 || hit.time < time + (drop ? 2.4 : .42)) continue;
        const weight = hit.band === (build ? 'high' : drop ? 'low' : 'mid') ? 1 : .78;
        const rank = hit.strength * weight;
        if (rank > best) { best = rank; pick = hit; }
      }
      if (pick) add(pick.time, build ? shutterSweep : groove ? 2 : 3, Math.min(.9, .3 + .54 * best));
    }
  }
  return out;
}

export function exposure(hits: Flash[], t: number, mode = 1, level = 100) {
  if (!mode || !level) return;
  const hit = hits.findLast(h => h.time <= t);
  if (!hit || t - hit.time >= .55) return;
  return { age: t - hit.time, seed: Math.round(hit.time * 50) % 997,
    kind: mode === 1 ? hit.kind : mode, power: hit.strength * level / 100 };
}
