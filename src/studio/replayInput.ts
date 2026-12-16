import type { Show } from './model';
import { recordingHash, recordingLength } from './nightfallRecording';
import type { TraceMusicData } from './outputTrace';
import { PLAYER_AUDIO_MAX_BYTES } from './playerAudio';
import { PLAYER_AUDIO_BINS, PLAYER_AUDIO_HZ } from './playerAudioSpectrum';

// The worker may send only these fixed diagnostics. Engine errors can contain
// private fixture names, local paths and other project data.
export class EvidenceError extends Error {}
export function check(ok: boolean, reason: string): asserts ok {
  if (!ok) throw new EvidenceError(reason);
}
export function checkReplayInput(music: TraceMusicData, ...shows: Show[]) {
  check(typeof music?.audio === 'string' && ['measured','recording','nightfall','clock'].includes(music.audio) &&
    Number.isFinite(music.sensitivity) && music.sensitivity >= .2 && music.sensitivity <= 3,
    'Choose a shared audio source and a valid sensitivity.');
  for (const s of shows) {
    check(Number.isFinite(s?.duration) && s.duration >= 1 && s.duration <= 86400 && !!s.cues?.length,
      'A valid timeline is required.');
    check(!!s.fixtures?.length, 'Patch at least one fixture on each timeline.');
    if (music.audio === 'measured')
      check(s.beatSha256 === recordingHash && Math.abs(s.duration - recordingLength) < .001,
        'Nightfall analysis must match the timeline.');
    if (music.audio === 'recording') {
      const b = music.bins;
      check(b instanceof Uint8Array && b.length > 0 && b.length <= PLAYER_AUDIO_MAX_BYTES &&
        !(b.length % PLAYER_AUDIO_BINS) && Math.abs(b.length / (PLAYER_AUDIO_BINS * PLAYER_AUDIO_HZ) - s.duration) <= .13,
        'Recording analysis is missing, incomplete or does not match the timeline.');
    } else check(!music.bins?.length, 'Use recorded audio for a supplied spectrum.');
  }
}
