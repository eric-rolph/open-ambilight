import { replaySamples, type PairJob, type PairResponse } from './replayFrames';
import { EvidenceError } from './replayInput';

const send = (data: PairResponse) => self.postMessage(data);
self.onmessage = ({ data }: MessageEvent<PairJob>) => {
  try {
    replaySamples(data.left, data.right, [data.time], data.replay,
      pair => send({ pair }), (done, total) => send({ progress: { done, total } }));
  } catch (e) {
    send({ error: e instanceof EvidenceError ? e.message : 'Could not replay the selected frame. Check the patch and show settings.' });
  }
};
