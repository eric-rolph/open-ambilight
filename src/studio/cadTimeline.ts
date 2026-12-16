import type { Show } from './model';
import { instantTrace, tracePlayer, type TraceMusicData } from './outputTrace';
import { PLAYER_RATE } from './playerPackage';
import { callNumber } from './callNumbers';
import { packCadChannels } from './cadChannels';

/** Two detached timelines start with the same seek, then advance in identical
 * 25 ms increments. Borrowed stage frames are separate from physical DMX. */
export function cadTimeline(before: Show, after: Show, index: number, music: TraceMusicData, fraction = 0) {
  const start = before.cues[index]?.time;
  const end = before.cues[index + 1]?.time ?? before.duration;
  if (
    start === undefined ||
    !(end > start) ||
    before.duration !== after.duration ||
    before.cues.length !== after.cues.length ||
    before.cues.some((c, i) => c.time !== after.cues[i].time) ||
    !Number.isFinite(fraction)
  )
    throw Error('CAD preview requires matching cue times.');
  const duration = end - start;
  // Exact loop marks can be inside the last 0.001% of a long cue.
  const requested = Math.max(0, fraction) * duration;
  const offset = start + requested < end ? requested : duration - Math.min(duration * 1e-5, 1 / PLAYER_RATE);
  // Keep both views for this exact motor history. Toggling aim is a redraw,
  // never a new seek. The worker clones shared RGB buffers only once per tick.
  const a = tracePlayer({ ...before, outputAimPreview: false }, music, start + offset),
    b = tracePlayer({ ...after, outputAimPreview: false }, music, start + offset);
  const compare = instantTrace(a.patch, b.patch);
  let tick = 0;
  let left: Uint8Array, right: Uint8Array;
  function sample() {
    const ms = (tick * 1000) / PLAYER_RATE;
    left = a.read(ms);
    right = b.read(ms);
    const status = a.player.status();
    const age = status.time - start;
    const last = offset + (tick + 1) / PLAYER_RATE >= duration - 1e-9;
    return {
      before: a.player.preview,
      after: b.player.preview,
      motorBefore: a.player.motorPreview(),
      motorAfter: b.player.motorPreview(),
      at: status.time,
      age,
      fraction: age / duration,
      mix: status.mix,
      last,
      delta: compare(left, right, status.time),
    };
  }
  let current = sample();
  return {
    get current() {
      return current;
    },
    channels() {
      return packCadChannels(a.patch, b.patch, left, right, current.at);
    },
    next() {
      if (!current.last) {
        tick++;
        current = sample();
      }
      return current;
    },
    rate: PLAYER_RATE,
    cue: callNumber(before.cues[index], index),
  };
}
export type CadTimeline = ReturnType<typeof cadTimeline>;
