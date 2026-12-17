import { SYNTH_STUDY } from './nightfall';
import type { Show } from './model';
import { EMPTY_AUDIO_ANALYSIS } from '../driver/audioReactive';
import { commonRecording } from './pairedFrames';
import { recordingAnalysis } from './nightfallRecording';
import { rehearsalInput } from './rehearsalInput';
import { rehearsalSignal } from './replayMusic';
import type { PlaybackPair } from './replayFrames';
import { check, checkReplayInput } from './replayInput';
import { tracePlayer, type TraceMusicData } from './outputTrace';
import { PLAYER_RATE } from './playerPackage';
import { compareScoreSample } from './scoreSample';
import { packCadChannels, type CadChannels } from './cadChannels';

export type FrameChannelRequest = {
  before: Show;
  after: Show;
  source: Show;
  time: number;
  music: TraceMusicData;
  playback?: PlaybackPair['history'];
};
export type FrameChannelSample = {
  packet: CadChannels;
  beforeIndex: number;
  afterIndex: number;
  signal: string;
};
export type FrameChannelResult =
  { sample: FrameChannelSample } | { error: string } | { done: number; total: number };

// Replay the selected history into the encoder. Preview poses can aim into
// the audience and must never be interpreted as DMX motor commands.
export function frameChannelSample(
  { before, after, time, music, source, playback }: FrameChannelRequest,
  progress?: (done: number, total: number) => void,
): FrameChannelSample {
  const end = Math.min(before.duration, after.duration);
  check(Number.isFinite(time) && time >= 0 && time < end, 'Choose a time inside both shows.');
  const input = rehearsalSignal(source, before, after, music);
  checkReplayInput(input, before, after);
  if (!playback) {
    const { sample, audio } = rehearsalInput(source, before, after, music);
    // Match the default signal in RehearsalRenderer.capture for score stills.
    const frame =
      sample?.(time) ?? (commonRecording(before, after) ? recordingAnalysis(time, 1) : EMPTY_AUDIO_ANALYSIS);
    const { frame: score } = compareScoreSample(before, after, time, frame, audio);
    return {
      packet: score.packet,
      beforeIndex: score.beforeIndex!,
      afterIndex: score.row.index,
      signal: audio,
    };
  }
  const { start, frames, rate } = playback;
  const tickMs = 1000 / PLAYER_RATE;
  const target = (start * 1000 + (frames - 1) * tickMs) / 1000;
  check(
    Number.isFinite(start) &&
      start >= 0 &&
      start <= time &&
      rate === PLAYER_RATE &&
      Number.isSafeInteger(frames) &&
      frames > 0 &&
      target < end &&
      Math.abs(target - time) <= 1e-7 &&
      input.audio === playback.audio &&
      input.sensitivity === playback.sensitivity &&
      playback.beforeTake === !!before.take?.length &&
      playback.afterTake === !!after.take?.length,
    'Playback history no longer matches the selected frame. Review the frame again.',
  );
  const a = tracePlayer(before, input, start);
  const b = tracePlayer(after, input, start);
  let last = performance.now();
  // Advance all intervening ticks without allocating packets until the
  // requested sample. PlayerCore owns motor history and recorded actions.
  for (let tick = 0; tick < frames - 1; tick++) {
    a.player.tick(tick * tickMs);
    b.player.tick(tick * tickMs);
    if (progress && performance.now() - last >= 150) {
      progress(tick + 1, frames);
      last = performance.now();
    }
  }
  const ms = (frames - 1) * tickMs;
  const left = a.read(ms),
    right = b.read(ms);
  const labels = {
    nightfall: SYNTH_STUDY,
    clock: 'Show clock',
    recording: 'Local recording',
    measured: 'Nightfall analysis',
  };
  return {
    packet: packCadChannels(a.patch, b.patch, left, right, time),
    beforeIndex: a.player.status().cue - 1,
    afterIndex: b.player.status().cue - 1,
    signal: labels[input.audio] + ' · ' + input.sensitivity + '×',
  };
}
