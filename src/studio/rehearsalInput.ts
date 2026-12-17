import { SYNTH_STUDY } from './nightfall';
import type { Show } from './model';
import { recordingAnalysis } from './nightfallRecording';
import type { TraceMusic } from './outputPanel';
import { commonRecording } from './pairedFrames';
import { playerSignal } from './playerRenderer';
import { checkReplayInput } from './replayInput';
import { recordedWall } from './replayMusic';
import type { AudioAnalysisFrame } from '../types';

// Never rehearse a replacement timeline against an unrelated recording.
export function rehearsalInput(original: Show, left: Show, draft: Show, input: Awaited<ReturnType<TraceMusic>>) {
  const { sensitivity, bins } = input;
  const same = [left, draft].every(s => s.beatSha256 === original.beatSha256 && s.duration === original.duration);
  const kind = same ? input.audio : 'clock';
  if (kind === 'measured' && commonRecording(left, draft)) {
    return { sample: (t: number) => recordingAnalysis(t, sensitivity), audio: 'Nightfall analysis' };
  }
  if (kind === 'recording' || kind === 'nightfall') {
    const prepare = () => playerSignal({ show: original, mode: 'timeline', audio: kind, sensitivity }, bins ?? new Uint8Array());
    // Any path to a score still (including DMX inspection) must reconstruct
    // the same short AGC history, independent of the preceding scrub.
    const seek = kind === 'recording' ? (t: number) => prepare()(t) : prepare();
    return { sample: seek, audio: kind === 'nightfall' ? SYNTH_STUDY : 'Local recording' };
  }
  return { sample: undefined, audio: commonRecording(left,draft) ? 'Nightfall analysis' : 'Neutral input' };
}

/** Prepare the same local recording once for the Assistant stage and its
 * comparison tools. Do not run a new detector on every paused animation frame. */
export function assistantRecording(source: Show, load: TraceMusic, signal: AbortSignal, unavailable: () => void) {
  let sample: ((t: number) => AudioAnalysisFrame) | undefined;
  let last: AudioAnalysisFrame | undefined, at = -1;
  const ready = load(signal, () => {}).then(input => {
    if (signal.aborted || !recordedWall(source, source, input.audio)) return;
    checkReplayInput(input, source);
    sample = rehearsalInput(source, source, source, input).sample;
    return input;
  }).catch(() => {
    if (!signal.aborted) unavailable();
  });
  // Freeze the verified spectrum and sensitivity for this rehearsal. A/B
  // can open while decoding without launching a second analysis job.
  const music: TraceMusic = async abort => {
    const input = await ready;
    signal.throwIfAborted();
    abort.throwIfAborted();
    if (!input) throw Error('Recording analysis unavailable. Relink the song and reopen the Assistant.');
    return input;
  };
  music.monitor = load.monitor;
  return {
    music,
    sample(show: Show, time: number) {
      if (!sample || signal.aborted || !recordedWall(source, show, 'recording')) return;
      if (at !== time) {
        last = sample(time);
        at = time;
      }
      return last;
    },
  };
}
