import type { Design } from './referenceDirector';
import type { Study, Placement } from './referenceScore';
import { frameTimes } from './referenceTiming';

/** Suggest a physical gesture on each marked return and, when the score
 * provides nearby looks, a pickup and release. No extra triggers are inserted. */
export function dropMotion(study: Study, place: Placement, selected: number[], beat: number) {
  if (!Number.isFinite(beat) || beat <= 0) throw Error('Choose a valid beat grid.');
  const { frames, genre } = study;
  const theatre = genre === 'theatre';
  const times = frameTimes(study, place);
  const isDrop = (i: number) => frames[i]?.music?.kind === 'drop';
  const editable = (i: number) =>
    selected.includes(i) &&
    !frames[i].locked &&
    frames[i].design.gain > 0 &&
    !['blackout', 'special'].includes(frames[i].design.style);
  const drops = frames.flatMap((_, i) => (isDrop(i) ? [i] : []));
  const targets = drops.filter(editable);
  if (!targets.length)
    throw Error(
      'Align a drop to an unlocked lit look in Music. Dark cues and isolated specials are protected.',
    );
  const result = new Map<number, Design>();
  for (const i of selected) {
    if (!editable(i)) continue;
    const f = frames[i],
      kind = f.music?.kind;
    const gap = i ? times[i].at - times[i - 1].at : 0;
    const fade = (beats: number) => +Math.max(0, Math.min(10, beat * beats, gap - 0.05)).toFixed(4);
    if (isDrop(i)) {
      // Count locked returns when choosing the phrase, so selecting a subset
      // never changes the gesture assigned to a later drop.
      const reverse = drops.indexOf(i) % 2 === 1;
      const gain = theatre ? 1.08 : Math.min(1.85, 1.24 + 0.6 * (1 - f.visual.level));
      result.set(i, {
        style: theatre ? 'hold' : reverse ? 'wave' : 'cross',
        gain: +gain.toFixed(2),
        zoom: theatre ? 24 : reverse ? 13 : 8,
        travel: theatre ? 0 : reverse ? 0.68 : 0.83,
        fade: fade(theatre ? 1 : 0.125),
        reason: theatre
          ? 'Lift the wash on the music cue while keeping the face light still.'
          : reverse
            ? 'Answer the previous drop with a rolling wave through the rig.'
            : 'Cross the beams and mirror the pixels as the bass returns.',
      });
    } else if (
      targets.includes(i + 1) &&
      times[i + 1].at - times[i].at <= beat * 16 &&
      (!kind || kind === 'build' || kind === 'suspense')
    ) {
      result.set(i, {
        style: 'hold',
        gain: theatre ? 0.84 : 0.52,
        travel: 0,
        zoom: theatre ? 24 : 6,
        fade: fade(2),
        reason: 'Still the rig and pull back the wash before the return.',
      });
    } else if (
      targets.includes(i - 1) &&
      gap <= beat * 16 &&
      (!kind || kind === 'groove' || kind === 'breakdown')
    ) {
      result.set(i, {
        style: theatre ? 'hold' : 'wave',
        gain: theatre ? 0.94 : 0.88,
        travel: theatre ? 0 : 0.29,
        zoom: 28,
        fade: fade(2),
        reason: theatre
          ? 'Settle back into the scene over two beats.'
          : 'Widen the beams and let the pixels roll into the next phrase.',
      });
    }
  }
  return result;
}
