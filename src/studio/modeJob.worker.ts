import { runMode, type ModeJob } from './modeJob';
import { EvidenceError } from './replayInput';

self.onmessage = ({data}: MessageEvent<ModeJob>) => {
  try {
    const result = runMode(data,(done,total) => self.postMessage({progress:{done,total}}));
    self.postMessage({result});
  } catch (e) {
    self.postMessage({error:e instanceof EvidenceError ? e.message : 'Check the selection, patch and cue timing.'});
  }
};
