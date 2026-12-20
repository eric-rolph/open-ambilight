import type { Show } from './model';
import { instantTrace, tracePlayer, type TraceMusicData } from './outputTrace';
import { PLAYER_RATE } from './playerPackage';
import { callNumber } from './callNumbers';
import { packCadChannels } from './cadChannels';

const frameMs = 1000 / PLAYER_RATE;
const epsilon = 1e-9;

/** Half-open interval [0, seconds), with the same tolerance as the cue end. */
export function cadFrames(seconds: number) {
  return seconds > 0 ? Math.max(1, Math.ceil((seconds - epsilon) * PLAYER_RATE)) : 0;
}

/** Two detached timelines share a 25 ms clock. Direct inspection snaps
 * to the target. From-start inspection runs both players through the
 * previous cues and the selected cue up to the requested position. */
export function cadTimeline(
  before: Show,
  after: Show,
  index: number,
  music: TraceMusicData,
  fraction = 0,
  fromStart = false,
  progress?: (fraction: number) => void,
) {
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
  const mark = start + requested < end ? requested : duration - Math.min(duration * 1e-5, 1 / PLAYER_RATE);
  // If a mark is between frames, put the partial interval immediately
  // after GO. Every subsequent step shares that phase. Ending the seek
  // with a partial interval would reconstruct a different motor history
  // on returning to a stepped mark. Quantize once to nanoseconds so the
  // fraction round trip cannot add a tiny step or round into the next GO.
  const frameNs = frameMs * 1e6;
  const lastNs = Math.max(0, Math.floor(duration * 1e9) - 1);
  const markNs = fromStart ? Math.min(Math.round(mark * 1e9), lastNs) : 0;
  const whole = Math.floor(markNs / frameNs);
  const phaseMs = (markNs % frameNs) / 1e6;
  const offset = fromStart ? markNs / 1e9 : mark;
  // Keep both views for this exact motor history. Toggling aim is a redraw,
  // never a new seek. The worker clones shared RGB buffers only once per tick.
  const origin = fromStart ? 0 : start + offset;
  const a = tracePlayer({ ...before, outputAimPreview: false }, music, origin),
    b = tracePlayer({ ...after, outputAimPreview: false }, music, origin);
  const historyFrames = fromStart ? cadFrames(start) : 0;
  const goMs = start * 1000;
  const anchorMs = fromStart ? goMs + phaseMs : 0;
  if (fromStart) {
    const local = whole + (phaseMs > 0 ? 1 : 0);
    const total = historyFrames + local;
    let done = 0,
      previous = 0;
    function advance(ms: number) {
      // The encoder is stateless. Only the two players need to consume
      // the music, recorded actions and travel time on undisplayed ticks.
      a.player.tick(ms);
      b.player.tick(ms);
      const percent = Math.floor((++done * 100) / total);
      if (percent > previous) progress?.(percent / 100);
      previous = percent;
    }
    progress?.(0);
    for (let i = 0; i < historyFrames; i++) advance(i * frameMs);
    // A GO can lie between song frames. Align the timeline without
    // resetting the motor clock. In particular (go * 1000) / 1000 can
    // round *below* the cue boundary and select the previous look.
    if (goMs / 1000 !== start) {
      a.player.command('seek', goMs, start);
      b.player.command('seek', goMs, start);
    }
    if (phaseMs > 0) advance(goMs);
    for (let i = 0; i < whole; i++) advance(anchorMs + i * frameMs);
    if (!total) progress?.(1);
  }
  const compare = instantTrace(a.patch, b.patch);
  let tick = 0;
  let left: Uint8Array, right: Uint8Array;
  function sample() {
    const ms = anchorMs + (whole + tick) * frameMs;
    left = a.read(ms);
    right = b.read(ms);
    const status = a.player.status();
    const age = status.time - start;
    const last = fromStart ? markNs + (tick + 1) * frameNs > lastNs
      : offset + (tick + 1) / PLAYER_RATE >= duration - epsilon;
    return {
      fromStart,
      historyFrames,
      before: a.player.preview,
      after: b.player.preview,
      motorBefore: a.player.motorPreview(),
      motorAfter: b.player.motorPreview(),
      at: status.time,
      // Nightfall has its own stems. A beat clock or synthetic demo must
      // never act as measured input for a custom wall on either drawing.
      wallMusic: music.audio === 'recording' && before.beatSha256 && before.beatSha256 === after.beatSha256
        ? a.analysis : undefined,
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
