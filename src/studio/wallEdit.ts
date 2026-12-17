import { draft, initialCuts, type Brief } from '../walls/director';
import { cmxRate, endOf, insert, loadList, removeCut, retime } from '../walls/edl';
import { conformEdl, maxTimeline, readTimeline } from '../walls/interchange';
import { arrange, enterFade, exitFade, nightMap, transitionAt, type Scene, type Score } from '../walls/score';
import { validateWallData } from '../walls/scoreData';
import { cueAt, type Show } from './model';
import { recordingHash, recordingLength } from './nightfallRecording';
import { visibleColors } from './arcColor';
import { leadOf } from './figures';
import { inferMoment } from './sectionScore';
import { type SongMap } from './songScan';
import { rates, type Rate } from './timecode';

export function wallMusic(show: Show): SongMap {
  if (show.beatSha256 === recordingHash && show.duration === recordingLength) return nightMap;
  return {
    duration: show.duration,
    bpm: show.bpm,
    offset: show.beatOffset ?? 0,
    moments: show.cues.map(inferMoment),
  };
}

export function initialWall(map: SongMap): Score {
  const measured = map === nightMap;
  const scenes = measured
    ? arrange()
    : initialCuts(map).map((s) => ({
        ...s,
        laser: 'score' as const,
        flash: 0,
        power: 0,
      }));
  return {
    format: 'open-ambilight/walls-1',
    scenes,
    mesh: false,
    mix: 0,
    mask: 0,
    ...(!measured ? { events: [] } : {}),
  };
}

function exit(scenes: Scene[], i: number, duration: number) {
  return scenes[i + 1]
    ? exitFade(scenes[i], scenes[i + 1])
    : Math.min(2.5, Math.max(0.05, (duration - scenes[i].time) / 2));
}
function sameShot(a: Scene, from: number, b: Scene, to: number) {
  // After several splices an auto edge may have become explicit even if the
  // shot is back at its original index. A pinned explicit choice cannot be lost.
  return Object.keys({ ...a, ...b }).every((k) =>
    k === 'transition' && !a.transition
      ? transitionAt(a, from) === transitionAt(b, to)
      : a[k as keyof Scene] === b[k as keyof Scene],
  );
}
export function changedShots(before: Score, after: Score, duration: number) {
  const left = before.scenes,
    right = after.scenes;
  const old = new Map(left.map((s, i) => [s.time, i]));
  const changed = new Set<number>();
  for (const [i, s] of right.entries()) {
    const j = old.get(s.time);
    if (
      j === undefined ||
      !sameShot(left[j], j, s, i) ||
      endOf(left, j, duration) !== endOf(right, i, duration) ||
      exit(left, j, duration) !== exit(right, i, duration) ||
      enterFade(left, j, duration) !== enterFade(right, i, duration)
    )
      changed.add(i);
    old.delete(s.time);
  }
  return { changed, removed: old.size };
}

// A pin holds both boundaries, its complete shot and its exit through the following shot.
// Full file replacements require explicit release, including changes to shared flash/mask controls.
export function guardWall(before: Score, after: Score, duration: number, manual?: number) {
  validateWallData(after, duration);
  if (!before.scenes.some((s) => s.pinned)) return;
  // Imported JSON can reorder object keys. Event order, values and the
  // distinction between automatic (omitted) and muted (empty) still matter.
  const global =
    before.mask !== after.mask ||
    before.mesh !== after.mesh ||
    before.fit !== after.fit ||
    before.blend !== after.blend ||
    before.mix !== after.mix ||
    before.events?.length !== after.events?.length ||
    before.events?.some(({ time, kind, strength }, i) => {
      const other = after.events?.[i];
      return !other || other.time !== time || other.kind !== kind || other.strength !== strength;
    });
  const { changed } = changedShots(before, after, duration);
  for (const [j, shot] of before.scenes.entries()) {
    if (!shot.pinned || (j === manual && !global)) continue;
    const i = after.scenes.findIndex((s) => s.time === shot.time);
    if (global || i < 0 || changed.has(i))
      throw Error(
        'Shot ' + (j + 1) + ' is pinned. Release it before changing its timing, image or transition.',
      );
  }
}
export function editShot(before: Score, i: number, edit: Partial<Scene>, duration: number) {
  const scenes = before.scenes.slice(),
    original = scenes[i];
  if (!original) throw Error('Choose an existing shot.');
  if (edit.time !== undefined && edit.time !== original.time) retime(scenes, i, edit.time, duration);
  scenes[i] = { ...original, pinned: true, ...edit };
  const score = { ...before, scenes };
  guardWall(before, score, duration, i);
  return score;
}
export function splitShot(before: Score, at: number, duration: number) {
  const after = { ...before, scenes: insert(before.scenes, at, duration) };
  guardWall(before, after, duration);
  return after;
}
export function removeShot(before: Score, i: number, duration: number) {
  const after = { ...before, scenes: removeCut(before.scenes, i) };
  guardWall(before, after, duration);
  return after;
}

// Repaint only the generator. Reels, specialist simulations, flashes, timing,
// in points and the previous shot's protected trailing edge stay with the edit.
export function directWall(
  show: Show,
  score: Score,
  map: SongMap,
  brief: Brief,
  pass: number,
  match: boolean,
  only?: number,
) {
  const old = score.scenes,
    next = draft(old, map, brief, pass, [], only);
  const scenes = next.map((s, i) => {
    const original = old[i];
    if (original.pinned || (only !== undefined && only !== i)) return original;
    const { look, speed, detail, amount, gain, reverse, transition } = s;
    const c = show.cues[cueAt(show.cues, s.time)];
    const l = c.layers[leadOf(c)] ?? c.layers[0];
    const palette = match && l ? visibleColors(c, l) : undefined;
    const ink = palette?.[0] ?? s.ink;
    const flare = palette ? (palette[2] === ink ? palette[1] : palette[2]) : s.flare;
    return { ...original, look, speed, detail, amount, gain, reverse, transition, ink, flare };
  });
  const after = { ...score, scenes };
  guardWall(score, after, show.duration);
  return after;
}
export async function readWallFile(file: File, show: Show, rate: Rate) {
  if (!show.beatSha256 || !/^[a-f0-9]{64}$/.test(show.beatSha256)) throw Error('Link the recording first.');
  if (!file.size || file.size > maxTimeline) throw Error('Choose a nonempty file up to 4 MiB.');
  // Capture the target before reading. A relink while the file is loading
  // must not let an unbound cuts-only timeline follow a different recording.
  const music = show.beatSha256,
    duration = show.duration;
  const input = await file.text(),
    name = file.name.toLowerCase();
  if (music !== show.beatSha256 || duration !== show.duration)
    throw Error('The recording changed. Open the wall file again.');
  const edl = name.endsWith('.edl');
  if (!edl && !name.endsWith('.otio')) {
    let data;
    try {
      data = JSON.parse(input);
    } catch {
      throw Error('Choose a Wall Studio JSON score, OTIO timeline or CMX EDL.');
    }
    if (
      data?.format === 'open-ambilight/walls-1' &&
      (music !== recordingHash || duration !== recordingLength)
    )
      throw Error('This legacy score uses the original Nightfall timeline.');
    if (data?.OTIO_SCHEMA !== 'Timeline.1')
      return { score: loadList(data, music, duration), note: 'Wall Studio score loaded.' };
  }
  const expected = edl ? cmxRate(input) : undefined;
  const chosen = rates.find((r) => r === expected) ?? rate;
  const r = edl ? conformEdl(input, music, duration, chosen) : readTimeline(input, music, duration);
  const notes = [
    r.native ? 'Wall metadata restored.' : 'Cuts only. Check song alignment and source slots.',
    edl ? 'EDL rate ' + chosen + ' fps.' : '',
    r.origin ? 'Record origin ' + r.origin.toFixed(3) + ' s moved to zero.' : '',
    r.audio ? r.audio + ' audio tracks ignored.' : '',
    ...r.slots.map(({ number, label }) => 'Slot ' + number + ' · ' + label),
  ];
  return { score: r.score, note: notes.filter(Boolean).join(' ') };
}
