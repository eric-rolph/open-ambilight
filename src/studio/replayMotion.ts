import { cueAt, type Show } from './model';
import type { TraceMusicData } from './outputTrace';
import { replayCursor, type PairResponse } from './replayFrames';
import { check } from './replayInput';

type MotionStart = {
  kind: 'start';
  left: Show;
  right: Show;
  music: TraceMusicData;
  mode: 'take' | 'cue' | 'start' | 'report';
  report?: number;
  time: number;
};
export type MotionRequest = MotionStart | { kind: 'sample'; time: number };
export type MotionResponse = PairResponse;

/** The same anchors as the single-frame inspector. The draft owns the cue
 * boundaries, including off-grid GO times. Never shift a requested instant. */
export function replayMotion({ left, right, music, mode, report }: MotionStart) {
  check(['take', 'cue', 'start', 'report'].includes(mode), 'Choose a playback history.');
  if (mode === 'report') check(Number.isFinite(report), 'Choose a report start time.');
  const sample = replayCursor(left, right, music);
  return (time: number, progress?: (done: number, total: number) => void) => {
    const anchor = mode === 'cue' ? right.cues[cueAt(right.cues, time)].time :
      mode === 'report' ? report : mode === 'start' ? 0 : undefined;
    return sample(time, anchor, progress);
  };
}
