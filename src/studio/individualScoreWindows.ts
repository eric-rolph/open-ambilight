import { leadOf, roleFor } from './figures';
import { partOwners } from './partClocks';
import { fanRanks } from './timingFan';
import { clamp, type Cue, type Show } from './model';

import type { DetailLane, Wave, Window } from './transition';
const round = (v: number) => Math.round(v * 1e6) / 1e6;

// The outgoing light falls first. Focus and beam changes lead the new color
// and intensity. These are target positions inside an existing fade.
const spans: Record<DetailLane, [number, number]> = {
  down: [0, 0.62],
  position: [0, 0.68],
  pan: [0, 0.59],
  tilt: [0.06, 0.72],
  beam: [0.09, 0.74],
  framing: [0.08, 0.58],
  gobo: [0.16, 0.46],
  zoom: [0.1, 0.82],
  iris: [0.2, 0.88],
  frost: [0.3, 1],
  color: [0.14, 0.93],
  up: [0.28, 1],
};

function score(cue: Cue, index: number, bpm: number, lane: DetailLane, seconds = cue.fade) {
  const scene = roleFor(cue),
    live = cue.live;
  const beat = 60 / bpm;
  // Live peaks have original capture coordinates even after a timeline edit.
  const hit =
    live &&
    live.peak !== undefined &&
    live.peak - live.start <= Math.min(0.1, beat / 5) &&
    live.attacks >= 65 &&
    Math.max(live.energy, live.bass) >= 70;
  if (scene === 'drop' || scene === 'finale' || hit)
    return { order: 'together' as Wave, start: 0, end: 0, spread: 0, ease: 'hold' as const };

  const lead = cue.layers[leadOf(cue)];
  const signal = lead?.signal;
  const drums = signal === 'kickOnset' || signal === 'snareOnset' || signal === 'hihatOnset';
  const pulse = live
    ? clamp(
        (0.5 * live.energy +
          0.3 * live.attacks +
          0.2 * (signal === 'treble' || signal === 'hihatOnset' ? live.air : live.bass) +
          0.12 * live.rise) /
          100,
      )
    : clamp(0.35 * (lead?.speed ?? 1) + 0.25 * (lead?.level ?? 1) + (drums ? 0.3 : 0));
  const soft = scene === 'intro' || scene === 'outro' || scene === 'breakdown';
  const build = scene === 'build';
  const hold = scene === 'suspense';
  const turn = cue.phraseFamily ?? index;
  const order: Wave =
    scene === 'intro'
      ? 'center'
      : build || scene === 'outro'
        ? 'edges'
        : hold
          ? 'together'
          : turn % 2
            ? 'right'
            : 'left';
  let [start, end] = spans[lane];
  let ease: Window['ease'] = 'smooth';
  if (hold) {
    [start, end] = lane === 'down' ? [0, 0.2] : [0.7, 1];
    ease = lane === 'down' ? 'out' : 'in';
  } else if (soft) {
    start *= 0.5;
    end += (1 - end) * 0.55;
  } else if (build) {
    ease = 'in';
    if (lane === 'color' || lane === 'iris' || lane === 'up') end = 1;
  } else {
    ease = pulse > 0.55 ? 'out' : 'smooth';
    end -= (end - start) * 0.32 * pulse;
  }
  // Cap the travel between heads in beats. A sustained fade should not
  // separate two sides of a stage by many bars.
  const travel = hold ? 0 : soft ? 0.1 + 0.18 * pulse : build ? 0.38 + 0.27 * pulse : 0.18 + 0.34 * pulse;
  const spread = Math.min((end - start) * travel, seconds > 0 ? ((soft ? 2 : 1) * beat) / seconds : 1);
  return { order, start, end, spread, ease };
}

/** Compile once per selection and lane. The desk and command parser both
 * call this for each receiving cue, with that cue's own musical context. */
export function scoreWindows(s: Pick<Show, 'fixtures' | 'bpm'>, selection: number[], lane: DetailLane) {
  const ranks = new Map<Wave, Map<number, number>>();
  let last: Cue | undefined;
  let owners: ReturnType<typeof partOwners>;
  const clocks = new Map<number, ReturnType<typeof score>>();
  return (cue: Cue, index: number, ordinal: number): Window => {
    if (cue !== last) {
      clocks.clear();
      owners = partOwners(cue.transition);
      last = cue;
    }
    const seconds = owners?.get(s.fixtures[ordinal].id)?.[lane]?.duration ?? cue.fade;
    let part = clocks.get(seconds);
    if (!part) {
      part = score(cue, index, s.bpm, lane, seconds);
      clocks.set(seconds, part);
      if (!ranks.has(part.order)) ranks.set(part.order, fanRanks(s, selection, part.order));
    }
    const delay = ranks.get(part.order)!.get(ordinal)! * part.spread;
    const start = round(part.start + delay);
    if (lane === 'gobo') return { start, end: start, ease: 'hold' };
    return { start, end: round(part.end - part.spread + delay), ease: part.ease };
  };
}
