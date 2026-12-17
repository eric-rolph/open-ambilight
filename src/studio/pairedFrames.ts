import { cueAt, type Show } from './model';
import { recordingHash, recordingLength } from './nightfallRecording';
import { frameEvidence, lumaEvidence } from './rehearsalEvidence';
import type { RehearsalRenderer, RehearsalCamera } from './rehearsalRender';
import type { PlaybackPair } from './replayFrames';
import type { TraceSource } from './outputTrace';
import type { AudioAnalysisFrame } from '../types';

export const frameViews = {
  front: 'Front view', wide: 'Wide view', side: 'Stage left', audience: 'Audience',
  rear: 'Red Rocks · Row 69', pixels: 'Fixture pixels',
} satisfies Record<RehearsalCamera, string>;

export function commonRecording(left: Show, right: Show) {
  return [left, right].every(s => s.beatSha256 === recordingHash && s.duration === recordingLength);
}

export function readPixels(image: HTMLCanvasElement) {
  return image.getContext('2d')!.getImageData(0, 0, image.width, image.height);
}

function pairReader<T>(read: (before: ImageData, after: ImageData) => T) {
  return function (renderer: RehearsalRenderer, left: Show, right: Show,
    time: number, camera: RehearsalCamera, audio?: AudioAnalysisFrame, wall: 'show' | 'patch' = 'show',
    playback?: PlaybackPair, source?: TraceSource) {
    if (!Number.isFinite(time) || time < 0 || time >= Math.min(left.duration, right.duration))
      throw Error('Choose a time inside both shows.');
    const measured = commonRecording(left, right);
    const pair = renderer.pair(left, right, time, camera, measured, audio, wall, playback, source);
    const { before, after } = pair;
    const evidence = read(readPixels(before), readPixels(after));
    return { before, after, metrics: {
      time, camera, wall, source: pair.source,
      beforeCue: playback?.beforeCue ?? cueAt(left.cues, time) + 1,
      afterCue: playback?.afterCue ?? cueAt(right.cues, time) + 1,
      ...(playback && { history: playback.history }),
      ...evidence,
    } };
  };
}

export const pairedFrame = pairReader(frameEvidence);
export const pairedLuma = pairReader(lumaEvidence);
export type PairedFrame = ReturnType<typeof pairedFrame>;
