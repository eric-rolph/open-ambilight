import type { Frame } from './engine';
import type { Show } from './model';
import type { AudioAnalysisFrame } from '../types';
import { scoreSampler } from './scoreSample';

export type ScoreRequest = { time: number; audio: AudioAnalysisFrame; setup?: { left: Show; right: Show } };
export type ScoreResponse = { time: number; before: Frame; after: Frame } | { error: string };

type Sampler = ReturnType<typeof scoreSampler>;
let sides: { left: Sampler; right: Sampler } | undefined;

self.onmessage = ({ data: { setup, time, audio } }: MessageEvent<ScoreRequest>) => {
  try {
    if (setup) sides = { left: scoreSampler(setup.left), right: scoreSampler(setup.right) };
    if (!sides) throw Error();
    self.postMessage({
      time,
      before: sides.left(time, audio),
      after: sides.right(time, audio),
    } satisfies ScoreResponse);
  } catch {
    sides = undefined;
    self.postMessage({ error: 'Could not sample the two cue stacks. Check the cues and patch.' });
  }
};
