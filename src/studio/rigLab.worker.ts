import { runLab, type LabRequest } from './rigLab';
self.onmessage = ({ data }: MessageEvent<LabRequest>) => {
  try {
    const report = runLab(data, (progress) => self.postMessage({ progress }));
    self.postMessage({ report });
  } catch (e) {
    self.postMessage({ error: String(e) });
  }
};
