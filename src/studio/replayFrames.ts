import type { Frame } from './engine';
import type { Show } from './model';
import { tracePlayer, type TraceMusicData, type TraceSource } from './outputTrace';
import { PLAYER_RATE } from './playerPackage';
import { checkReplayInput, EvidenceError } from './replayInput';

export type Replay = { start?: number; music: TraceMusicData };
export type PlaybackPair = {
  time: number; before: Frame; after: Frame; beforeCue: number; afterCue: number;
  history: {
    start: number; frames: number; rate: number; audio: TraceSource; sensitivity: number;
    beforeTake: boolean; afterTake: boolean;
  };
};
export type PairJob = { left: Show; right: Show; times: number[]; replay: Replay };
export type PairResponse = { pair: PlaybackPair } | { progress: { done: number; total: number } } | { error: string };

/** Sample the player previews used by output inspection. Timed runs advance every
 * motor and interaction tick once, even when samples are sparse or out of order.
 * Frames are borrowed only for the duration of visit. Copy before retaining. */
export function replaySamples(left: Show, right: Show, times: number[], { start, music }: Replay,
  visit: (pair: PlaybackPair) => void, progress?: (done: number, total: number) => void) {
  checkReplayInput(music, left, right);
  const end = Math.min(left.duration, right.duration);
  const points = [...new Set(times)].sort((a, b) => a - b);
  if (!points.length || points.some(t => !Number.isFinite(t) || t < 0 || t >= end))
    throw new EvidenceError('Choose a time inside both shows.');
  if (start !== undefined && (!Number.isFinite(start) || start < 0 || start > points[0]))
    throw new EvidenceError('Start playback at or before the first sample.');
  const steps = points.map(t => {
    if (start === undefined) return 0;
    const step = Math.round((t - start) * PLAYER_RATE);
    const at = (start * 1000 + step * (1000 / PLAYER_RATE)) / 1000;
    if (Math.abs(at - t) > 1e-7 || at >= end)
      throw new EvidenceError('Choose samples on the 40 Hz grid relative to the playback start.');
    return step;
  });
  const total = start === undefined ? points.length : steps[steps.length - 1] + 1;
  let last = performance.now(), done = 0;
  progress?.(0, total);
  function pairAt(t: number) {
    const a = tracePlayer(left, music, t).player;
    return { a, b: right === left ? a : tracePlayer(right, music, t).player };
  }
  // Independent point seeks get fresh players. A shared origin instead keeps
  // both players advancing from the preceding sample, never starting over.
  const continuous = start === undefined ? undefined : pairAt(start);
  for (const [index, time] of points.entries()) {
    const { a, b } = continuous ?? pairAt(time);
    for (let tick = continuous ? done : 0; tick <= steps[index]; tick++) {
      const ms = tick * (1000 / PLAYER_RATE);
      // Same tick as tracePlayer.read(), without encoding its unused DMX packet.
      a.tick(ms);
      if (b !== a) b.tick(ms);
      done++;
      if (progress && (done === total || performance.now() - last >= 120)) {
        progress(done, total);
        last = performance.now();
      }
    }
    visit({
      time, before: a.preview, after: b.preview,
      beforeCue: a.status().cue, afterCue: b.status().cue,
      history: {
        start: start ?? time, frames: steps[index] + 1, rate: PLAYER_RATE,
        audio: music.audio, sensitivity: music.sensitivity,
        beforeTake: !!left.take?.length, afterTake: !!right.take?.length,
      },
    });
  }
}
