import { replayMotion, type MotionRequest, type MotionResponse } from './replayMotion';
import { EvidenceError } from './replayInput';

export type { MotionRequest, MotionResponse } from './replayMotion';

let sample: ReturnType<typeof replayMotion> | undefined;
const send = (response: MotionResponse) => self.postMessage(response);

// This worker has no timer or output connection. The caller requests the
// next sample only after painting both halves of the previous one.
self.onmessage = ({ data }: MessageEvent<MotionRequest>) => {
  try {
    if (data.kind === 'start') sample = replayMotion(data);
    else if (!sample || data.kind !== 'sample') throw new EvidenceError('Start a comparison before advancing.');
    let last = performance.now();
    const pair = sample(data.time, (done, total) => {
      if (performance.now() - last < 120) return;
      send({ progress: { done, total } });
      last = performance.now();
    });
    // postMessage clones both mutable player previews in one operation.
    send({ pair });
  } catch (error) {
    sample = undefined;
    send({ error: error instanceof EvidenceError ? error.message : 'Playback stopped. Check the patch and show settings.' });
  }
};
