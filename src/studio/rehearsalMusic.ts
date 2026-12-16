import type { StudioAudio } from './audio';
import type { Show } from './model';
import { recordingHash, recordingLength } from './nightfallRecording';
import { matchesRecording } from './songTiming';

type Transport = Pick<StudioAudio, 'source' | 'pickedFile' | 'duration' | 'fileBuffer' | 'silentClock'> & {
  playerTrack?: { bins?: Uint8Array; beatSha256?: string };
};
type Music =
  | { audio: 'measured' | 'clock' | 'nightfall' }
  | { audio: 'recording'; bins: Uint8Array; file?: never }
  | { audio: 'recording'; file: AudioBuffer; bins?: never };

/** Select one source for the lab, the playback monitor and export traces.
 * Stored bins already represent the recorded track. Never mix an unrelated
 * file into the listen path or silently replace a linked score with the demo. */
export function rehearsalMusic(show: Show, transport: Transport, live = false): Music {
  if (show.beatSha256 === recordingHash && Math.abs(show.duration - recordingLength) < 0.001)
    return { audio: 'measured' };
  if (live) return { audio: 'clock' };
  if (Math.abs(transport.duration - show.duration) <= 0.1) {
    const track = transport.playerTrack;
    if (track?.bins?.length && track.beatSha256 === show.beatSha256)
      return { audio: 'recording', bins: track.bins };
    if (transport.fileBuffer && (!show.beatSha256 || matchesRecording(show, transport)))
      return { audio: 'recording', file: transport.fileBuffer };
  }
  const demo = transport.source === 'demo' && !transport.silentClock && !show.beatSha256;
  return { audio: demo ? 'nightfall' : 'clock' };
}
