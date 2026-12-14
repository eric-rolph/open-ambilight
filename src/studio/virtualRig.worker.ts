import { rehearseRig, type RigInput } from './virtualRig';

// This worker receives a copy of the show and optional spectrum data.
// It has no output session or device transport.
self.onmessage = ({ data }: MessageEvent<RigInput>) => {
  try {
    const report = rehearseRig(data, progress => self.postMessage({ progress }));
    self.postMessage({ report });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
