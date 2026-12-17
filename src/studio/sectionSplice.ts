import { endOf, limit, sourceTime, spliceEdges } from '../walls/edl';
import { enterFade, exitFade, type Scene, type Score } from '../walls/score';
import { validateWallData } from '../walls/scoreData';
import { guardWall } from './wallEdit';

const fields = ['look', 'ink', 'flare', 'gain', 'speed', 'amount', 'detail', 'reverse'] as const;
type Paint = Partial<Pick<Scene, (typeof fields)[number]>>;
type Range = { from: number; to: number; paint: (scene: Scene) => Paint; pin?: boolean };
type Fragment = { from: number; to: number; scene: Scene };

function sameImage(a: Scene, b: Scene) {
  const reverse = (s: Scene) => s.reverse ?? s.name === 'Firebreak';
  return !!a.pinned === !!b.pinned && fields.every((k) => {
    if (k === 'reverse') return reverse(a) === reverse(b);
    if (k === 'ink' || k === 'flare') return a[k].toLowerCase() === b[k].toLowerCase();
    return a[k] === b[k];
  });
}

// Each range is [from, to). Build fragments against the unedited reel so two
// neighboring instructions never inherit one another's paint or source time.
export function spliceWall(score: Score, duration: number, ranges: Range[], accepted?: (from: number, to: number) => void) {
  validateWallData(score, duration);
  const ordered = [...ranges].sort((a, b) => a.from - b.from);
  for (const [i, r] of ordered.entries()) {
    if (!Number.isFinite(r.from) || !Number.isFinite(r.to) ||
        r.from < (ordered[i - 1]?.to ?? 0) || r.to <= r.from || r.to > duration)
      throw Error('Choose non-overlapping wall passages within the song.');
    if (r.pin !== undefined && typeof r.pin !== 'boolean')
      throw Error('Choose whether to pin this wall passage.');
  }
  const cuts = score.scenes;
  const scenes: Scene[] = [];
  const skipped: string[] = [];
  let changed = 0;
  for (const [i, shot] of cuts.entries()) {
    const end = endOf(cuts, i, duration);
    const prev = cuts[i - 1], next = cuts[i + 1];
    const edits: Fragment[] = [];
    const skip = (reason: string) => skipped.push('Shot ' + (i + 1) + ' · ' + reason);
    for (const range of ordered) {
      const from = Math.max(range.from, shot.time), to = Math.min(range.to, end);
      if (from >= to) continue;
      // A laser override uses the shot's color and endpoints to build its clip.
      if (shot.pinned || shot.slot || (shot.laser && shot.laser !== 'score' && shot.laser !== 'off')) {
        skip(shot.pinned ? 'Pinned' : shot.slot ? 'Media slot ' + shot.slot : 'Laser override');
        break;
      }
      const patch = range.paint({ ...shot });
      if (Object.keys(patch).some(k => !fields.some(field => field === k)))
        throw Error('Only generator settings can change in a wall passage.');
      const scene = { ...shot, ...patch };
      // Check even an unchanged or unplaceable instruction. A malformed look
      // must not become valid by falling back to the previous shot's fade.
      validateWallData({ ...score, scenes: [{ ...scene, time: 0 }], events: undefined }, duration);
      if (range.pin) scene.pinned = true;
      if (from === shot.time && prev && exitFade(prev, scene) !== exitFade(prev, shot)) {
        scene.look = shot.look;
        skip('Kept generator to preserve the previous fade');
      }
      if (sameImage(scene, shot)) continue;
      const last = edits.at(-1);
      if (last && last.to === from && sameImage(scene, last.scene)) last.to = to;
      else edits.push({ from, to, scene });
    }
    if (!edits.length) {
      scenes.push(shot);
      continue;
    }
    // The renderer caps fades at half a shot. Shortening the first or last
    // fragment past that point would repaint frames outside the requested cut.
    const head = 2 * enterFade(cuts, i, duration);
    const tail = next ? 2 * exitFade(shot, next) : 5; // Final fade lasts up to 2.5 s.
    const split = (time: number, image: Scene): Scene => ({
      ...image, time, inPoint: sourceTime(shot, time), transition: 'cut', generated: false,
    });
    let rest = shot.time;
    const epsilon = 1e-10;
    for (const { from, to, scene } of edits) {
      const edges = [from, to].filter(t => t !== shot.time && t !== end);
      const extra = Number(from > rest) + Number(to < end);
      // Reserve the remaining original shots and any required continuation.
      if (scenes.length + extra + (cuts.length - i) > limit) {
        skip('512 shot limit');
        continue;
      }
      if (edges.length && (to - from < 0.1 - epsilon || (from > rest && from - rest < 0.1 - epsilon) ||
          (to < end && end - to < 0.1 - epsilon))) {
        skip('Leave 0.1 s between cuts');
        continue;
      }
      if (edges.some(t => t - shot.time < head - epsilon || end - t < tail - epsilon)) {
        skip('Kept the original fade');
        continue;
      }
      if (edges.some(t => sourceTime(shot, t) > 86400)) {
        skip('Source in point exceeds 24 hours');
        continue;
      }
      if (from > rest) scenes.push(rest === shot.time ? shot : split(rest, shot));
      scenes.push(from === shot.time ? scene : split(from, scene));
      accepted?.(from, to);
      rest = to;
      changed++;
    }
    if (rest < end) scenes.push(rest === shot.time ? shot : split(rest, shot));
  }
  const after = changed ? { ...score, scenes: spliceEdges(cuts, scenes) } : score;
  guardWall(score, after, duration);
  return { score: after, changed, skipped };
}
