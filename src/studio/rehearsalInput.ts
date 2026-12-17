import { SYNTH_STUDY } from './nightfall';
import type { Show } from './model';
import { recordingAnalysis } from './nightfallRecording';
import type { TraceMusic } from './outputPanel';
import { commonRecording } from './pairedFrames';
import { playerSignal } from './playerRenderer';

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
