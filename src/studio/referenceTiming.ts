import type { Placement, Study, StudyFrame } from './referenceScore';
import type { Scene } from './songScan';

export type MusicKind = Scene | 'hit' | 'beat' | 'manual';
export const musicLabels: Record<MusicKind, string> = {
  intro: 'Intro',
  groove: 'Groove',
  build: 'Build',
  suspense: 'Suspense',
  drop: 'Drop',
  breakdown: 'Breakdown',
  finale: 'Finale',
  outro: 'Outro',
  hit: 'Hit',
  beat: 'Beat',
  manual: 'Marker',
};
export type MusicMark = { kind: MusicKind; confidence: number };
export type MusicEvent = MusicMark & { at: number };
export type Alignment = MusicEvent & { index: number };
const round = (v: number) => +v.toFixed(5);
export const arrival = (f: StudyFrame) => f.arrival ?? f.time;
export const showTime = (study: Study, p: Placement, time: number) =>
  round(p.start + (time * p.length) / study.length);

/** Keep the video observation and its ID on the source clock. Only the
 * destination clock changes. Piecewise interpolation is reversible for
 * intermediate samples, playback, and pinning a new frame. */
function between(study: Study, value: number, inverse: boolean) {
  const frames = study.frames;
  let x = 0,
    y = 0;
  for (let i = 1; i <= frames.length; i++) {
    const src = frames[i]?.time ?? study.length,
      dst = frames[i] ? arrival(frames[i]) : study.length;
    const u = inverse ? dst : src,
      v = inverse ? src : dst;
    if (value < u || i === frames.length) {
      const rate = (v - y) / (u - x);
      return { time: y + (Math.max(x, Math.min(u, value)) - x) * rate, rate };
    }
    x = u;
    y = v;
  }
  throw Error('No frames in the passage.');
}
export function sampleTime(study: Study, source: number) {
  return between(study, source, false).time;
}
export function videoClock(study: Study, p: Placement, at: number) {
  const scale = study.length / p.length;
  const point = between(study, (at - p.start) * scale, true);
  return { time: study.frames[0].source + point.time, rate: point.rate * scale };
}
export function musicEvent(study: Study, p: Placement, index: number): MusicEvent | undefined {
  const f = study.frames[index];
  return f.music
    ? { kind: f.music.kind, confidence: f.music.confidence, at: showTime(study, p, arrival(f)) }
    : undefined;
}

/** Stretch unlocked looks between fixed arrivals. A locked look is a hard
 * boundary, even when the operator locked it after an earlier alignment. */
export function alignMusic(
  study: Study,
  place: Placement,
  edits: Alignment[],
  release: number[] = [],
): Study {
  const frames = study.frames.map((f) => ({ ...f }));
  const scale = place.length / study.length;
  const seen = new Set<number>();
  for (const i of release) {
    if (!frames[i] || frames[i].locked) throw Error('Unlock that look to remove its music marker.');
    delete frames[i].music;
    delete frames[i].arrival;
  }
  for (const { index: i, at, kind, confidence } of edits) {
    const f = frames[i];
    if (!f || f.locked || seen.has(i)) throw Error('Choose one unlocked look per music marker.');
    if (!Number.isFinite(at) || at < place.start || at >= place.start + place.length)
      throw Error('Choose a marker within this passage.');
    if (!i && Math.abs(at - place.start) > 1e-6)
      throw Error('The opening look starts with the passage. Choose a later look or move the passage.');
    if (!Object.hasOwn(musicLabels, kind) || !(confidence >= 0 && confidence <= 1))
      throw Error('Invalid music marker.');
    seen.add(i);
    f.arrival = i ? (at - place.start) / scale : 0;
    f.music = { kind, confidence };
  }
  let left = 0;
  for (let right = 1; right <= frames.length; right++) {
    const end = frames[right],
      start = frames[left];
    if (end && !end.locked && !end.music) continue;
    const target = end ? arrival(end) : study.length;
    const span = target - arrival(start);
    if (span <= 0)
      throw Error('A locked look or another music marker would be crossed. Choose a different look.');
    for (let i = left + 1; i < right; i++) {
      const f = frames[i];
      const ratio = (f.time - start.time) / ((end?.time ?? study.length) - start.time);
      const time = arrival(start) + ratio * span;
      if (Math.abs(time - f.time) < 1e-8) delete f.arrival;
      else f.arrival = time;
    }
    left = right;
  }
  const min = study.genre === 'concert' ? 0.05 : 0.01;
  for (let i = 1; i < frames.length; i++) {
    const gap = (arrival(frames[i]) - arrival(frames[i - 1])) * scale;
    if (gap < min - 1e-7)
      throw Error('Alignment puts two looks too close together. Move the marker or lengthen the passage.');
  }
  const revised = { ...study, frames };
  const old = frameTimes(study, place),
    next = frameTimes(revised, place);
  if (frames.some((f, i) => f.motor && round(f.motor.duration + f.motor.settle) > next[i].fade))
    throw Error('This timing would shorten a motor move. Adjust it in Travel first.');
  if (frames.some((f, i) => f.locked && (old[i].go !== next[i].go || old[i].fade !== next[i].fade)))
    throw Error('This would change a locked fade. Leave more time before it.');
  return revised;
}

/** The reference time is the end of the fade. The first look cuts at the
 * insertion point. The next cue cannot start before the previous sample. */
export function frameTimes(study: Study, place: Placement) {
  const scale = place.length / study.length;
  // Keep adjacent light clocks independent of a motor's earlier GO.
  let priorGo = place.start;
  let priorActual = place.start;
  const timed = study.genre === 'concert' && study.frames.some((f) => f.arrival !== undefined);
  return study.frames.map((f, j) => {
    const at = round(place.start + arrival(f) * scale);
    const gap = j ? (arrival(f) - arrival(study.frames[j - 1])) * scale : 0;
    const bound = timed ? Math.min(gap - 0.025, at - priorGo - 0.05) : gap - 0.025;
    const lightFade = round(Math.min(f.design.fade, Math.max(0, bound)));
    priorGo = round(at - lightFade);
    let fade = lightFade;
    if (f.motor) {
      const minimum = study.genre === 'concert' ? 0.05 : 0.01;
      const room = round(Math.max(0, Math.min(gap - 0.025, at - priorActual - minimum)));
      fade = Math.max(lightFade, Math.min(room, round(f.motor.duration + f.motor.settle)));
    }
    const go = round(at - fade);
    priorActual = go;
    return { at, go, fade, ...(f.motor ? { lightFade } : {}) };
  });
}
