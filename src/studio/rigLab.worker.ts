import { LabFrames } from './labFrames';
import { runLab, type LabRequest } from './rigLab';
self.onmessage = ({ data }: MessageEvent<LabRequest>) => {
  try {
    // Only the in-browser review keeps the captured bytes. They never enter
    // a JSON report, the show's saved state or an output worker.
    const samples = new LabFrames();
    const report = runLab(data, (progress) => self.postMessage({ progress }), samples);
    const frames = samples.frames();
    self.postMessage({ report, frames }, { transfer: Array.from(frames.values(), w => w.buffer) });
  } catch (e) {
    self.postMessage({ error: String(e) });
  }
};
