import { explainOutput, type ExplainQuery } from './explainOutput';
import type { Show } from './model';
import type { TraceMusicData } from './outputTrace';

type Request = {show:Show; query:ExplainQuery; music:TraceMusicData; start:number};
self.onmessage = ({data}: MessageEvent<Request>) => {
  try {
    const report = explainOutput(data.show,data.query,data.music,{
      start:data.start,
      progress:(done,total) => self.postMessage({done,total}),
    });
    self.postMessage({report});
  } catch (error) {
    self.postMessage({error:error instanceof Error ? error.message : 'Unable to inspect this fixture.'});
  }
};
