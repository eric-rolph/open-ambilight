import type { Frame } from './engine';
import type { AudioAnalysisFrame } from '../types';
import type { Show } from './model';
import { PlayerCore } from './playerCore';
import { tracePlayer, traceSignal, type TraceMusicData, type TraceSource } from './outputTrace';
import { PLAYER_RATE } from './playerPackage';
import { checkReplayInput, EvidenceError } from './replayInput';
import { recordedWall } from './replayMusic';

export type Replay = { start?: number; music: TraceMusicData };
export type PlaybackPair = {
  time: number; before: Frame; after: Frame; beforeCue: number; afterCue: number;
  wallMusic?: AudioAnalysisFrame;
  history: {
    start: number; frames: number; rate: number; audio: TraceSource; sensitivity: number;
    beforeTake: boolean; afterTake: boolean;
  };
};
export type PairJob = { left: Show; right: Show; times: number[]; replay: Replay };
export type PairResponse = { pair: PlaybackPair } | { progress: { done: number; total: number } } | { error: string };

function replayStep(time: number, start: number | undefined, end: number) {
  if (!Number.isFinite(time) || time < 0 || time >= end)
    throw new EvidenceError('Choose a time inside both shows.');
  if (start === undefined) return 0;
  if (!Number.isFinite(start) || start < 0 || start > time)
    throw new EvidenceError('Start playback at or before the first sample.');
  const step = Math.round((time - start) * PLAYER_RATE);
  const at = (start * 1000 + step * (1000 / PLAYER_RATE)) / 1000;
  if (Math.abs(at - time) > 1e-7 || at >= end)
    throw new EvidenceError('Choose samples on the 40 Hz grid relative to the playback start.');
  return step;
}

/** A seek alone cannot reset motor inertia. Loop wraps and changed origins
 * restart the timeline players. Unanchored samples start independent histories.
 * Copy the borrowed frame buffers before advancing this cursor. */
export function replayCursor(left: Show, right: Show, music: TraceMusicData) {
  checkReplayInput(music, left, right);
  const shared = recordedWall(left, right, music.audio);
  const end = Math.min(left.duration, right.duration);
  function pairAt(origin: number) {
    const trace = tracePlayer(left, music, origin);
    return { trace, b: right === left ? trace.player : tracePlayer(right, music, origin).player, origin, tick: -1 };
  }
  let players: ReturnType<typeof pairAt> | undefined;
  function pointShow(show: Show) {
    // The recording probe reconstructs its own AGC/onset history on a fresh seek.
    let analysis: AudioAnalysisFrame | undefined;
    const seek = PlayerCore.pointPreview(show, time => analysis = traceSignal(show, music)(time));
    return (time: number) => ({ ...seek(time), analysis });
  }
  let pointA: ReturnType<typeof pointShow> | undefined, pointB: typeof pointA;
  return (time: number, start?: number, progress?: (done: number, total: number) => void): PlaybackPair => {
    const step = replayStep(time, start, end);
    let before: Frame, after: Frame, beforeCue: number, afterCue: number;
    let wallMusic: AudioAnalysisFrame | undefined;
    if (start === undefined) {
      const a = (pointA ??= pointShow(left))(time);
      const b = left === right ? a : (pointB ??= pointShow(right))(time);
      before = a.preview;
      after = b.preview;
      beforeCue = a.cue;
      afterCue = b.cue;
      wallMusic = a.analysis;
      progress?.(1, 1);
    } else {
      if (!players || players.origin !== start || players.tick > step) players = pairAt(start);
      const { trace, b } = players;
      const a = trace.player;
      for (let tick = players.tick + 1; tick <= step; tick++) {
        const ms = tick * (1000 / PLAYER_RATE);
        // Same tick as tracePlayer.read(), without encoding its unused DMX packet.
        a.tick(ms);
        if (b !== a) b.tick(ms);
        players.tick = tick;
        progress?.(tick + 1, step + 1);
      }
      before = a.preview;
      after = b.preview;
      beforeCue = a.status().cue;
      afterCue = b.status().cue;
      // Keep the exact envelope after every intervening tick, even on
      // repeated samples. A new point seek has a shorter detector history.
      wallMusic = trace.analysis;
    }
    return {
      time, before, after, beforeCue, afterCue,
      ...(shared && { wallMusic }),
      history: {
        start: start ?? time, frames: step + 1, rate: PLAYER_RATE,
        audio: music.audio, sensitivity: music.sensitivity,
        beforeTake: !!left.take?.length, afterTake: !!right.take?.length,
      },
    };
  };
}

/** Sample the player previews used by output inspection. Timed runs advance every
 * motor and interaction tick once, even when samples are sparse or out of order.
 * Frames are borrowed only for the duration of visit. Copy before retaining. */
export function replaySamples(left: Show, right: Show, times: number[], { start, music }: Replay,
  visit: (pair: PlaybackPair) => void, progress?: (done: number, total: number) => void) {
  const sample = replayCursor(left, right, music);
  const end = Math.min(left.duration, right.duration);
  const points = [...new Set(times)].sort((a, b) => a - b);
  if (!points.length) throw new EvidenceError('Choose a time inside both shows.');
  // Validate the entire batch before any sample can leave the worker.
  const steps = points.map(time => replayStep(time, start, end));
  const total = start === undefined ? points.length : steps[steps.length - 1] + 1;
  let last = performance.now(), done = 0;
  progress?.(0, total);
  function report() {
    done++;
    if (progress && (done === total || performance.now() - last >= 120)) {
      progress(done, total);
      last = performance.now();
    }
  }
  for (const time of points) visit(sample(time, start, report));
}
