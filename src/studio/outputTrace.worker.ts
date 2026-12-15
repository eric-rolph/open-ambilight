import { traceOutput, type TraceRequest } from './outputTrace';

self.onmessage = ({data}: MessageEvent<TraceRequest>) => {
  try {
    const report = traceOutput(data, progress => self.postMessage({progress}));
    self.postMessage({report});
  } catch (e) {
    self.postMessage({error:e instanceof Error ? e.message : 'Unable to compare the two patches.'});
  }
};
