import type { Show } from './model';
import { recordingHash, recordingLength } from './nightfallRecording';
import type { TraceMusicData, TraceSource } from './outputTrace';

// Custom walls may follow only a spectrum shared by both recordings.
// Nightfall supplies its own stems. Neither a clock nor a synth is a recording.
export function recordedWall(left: Show, right: Show, source?: TraceSource) {
  return source === 'recording' && !!left.beatSha256 && left.beatSha256 === right.beatSha256 &&
    left.duration === right.duration && left.beatSha256 !== recordingHash;
}

// A changed recording or time base invalidates the shared spectrum for both
// decks. Never feed different signal sources to the two sides of one review.
export function rehearsalSignal(source: Show, left: Show, right: Show, shared?: TraceMusicData): TraceMusicData {
  const matches = (s: Show) => s.beatSha256 === source.beatSha256 &&
    (shared?.audio === 'recording' ? s.duration === source.duration : Math.abs(s.duration - source.duration) < 0.001);
  if (shared && matches(left) && matches(right)) return shared;
  const nightfall = (s: Show) => s.beatSha256 === recordingHash &&
    Math.abs(s.duration - recordingLength) < 0.001;
  return {
    audio: !shared && nightfall(left) && nightfall(right) ? 'measured' : 'clock',
    sensitivity: shared?.sensitivity ?? 1,
  };
}
