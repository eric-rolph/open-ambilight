import { cueAt, type Show } from './model';
import { replayTime } from './playbackPair';
import type { CueLoop } from './cadLoop';
import { PLAYER_RATE } from './playerPackage';

export type ReviewMode = 'score' | 'take' | 'cue' | 'start' | 'report';

export function reviewPoint(
  draft: Show,
  mode: ReviewMode,
  value: number,
  end: number,
  report?: number,
  action = false,
  lower = 0,
) {
  const time = Math.max(lower, Math.min(value, end - 0.000001));
  const i = cueAt(draft.cues, time);
  const anchor =
    mode === 'cue'
      ? draft.cues[i].time
      : mode === 'start'
        ? 0
        : mode === 'report' && report !== undefined && time >= report
          ? report
          : undefined;
  if (anchor === undefined) return { time, anchor, mode: mode === 'report' ? ('take' as const) : mode };
  const snapped = replayTime(
    anchor,
    time,
    Math.max(lower, draft.cues[i].time),
    Math.min(end, draft.cues[i + 1]?.time ?? Infinity),
    action,
  );
  // A short cue may have no samples on the selected history grid.
  if (snapped === undefined) return { time, mode: 'take' as const, anchor: undefined };
  return { time: snapped, mode, anchor };
}

export function reviewRange(loop: CueLoop, at: number, report?: number) {
  const start = Math.max(report ?? 0, loop.enabled ? loop.start : 0);
  const end = loop.enabled ? loop.end : loop.duration;
  if (!(end > start)) throw Error('Choose a loop after the report start.');
  return { start, end, at: at >= start && at < end - 0.000001 ? at : start, repeat: loop.enabled };
}

// Skip display frames when the GPU falls behind. The player worker still
// integrates every motor tick. At the end hold the final visible frame.
export function motionTime(range: ReturnType<typeof reviewRange>, elapsed: number) {
  const { start, end, at, repeat } = range;
  const raw = at + Math.max(0, elapsed);
  const done = !repeat && raw >= end;
  const length = end - start;
  const phase = (raw - start) % length;
  // Do not display Out when an exact wrap lands a fraction of an ulp below it.
  const seconds = repeat && raw >= end - 1e-9 ? start + (length - phase < 1e-9 ? 0 : phase) : raw;
  return { seconds: Math.max(start, Math.min(seconds, end - 0.001)), done };
}

// The scrubber, timecode and deep link share millisecond resolution.
// Cue-anchored player samples instead retain their exact motor tick.
export function scoreTime(seconds: number, start: number, end: number) {
  const last = (Math.ceil(end * 1000 - 1e-9) - 1) / 1000;
  return Math.max(start, Math.min(last, Math.round(seconds * 1000) / 1000));
}

export function reviewCue(draft: Show, time: number, duration: number): CueLoop {
  const index = cueAt(draft.cues, time);
  const start = draft.cues[index].time;
  const end = Math.min(duration, draft.cues[index + 1]?.time ?? Infinity);
  if (end - start < 1 / PLAYER_RATE - 1e-9) throw Error('Choose at least 25 ms for a loop.');
  return { index, start, end, duration, enabled: true };
}
