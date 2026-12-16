import { explainOutput, type ExplainQuery } from './explainOutput';
import type { Show } from './model';
import type { TraceMusicData } from './outputTrace';

type Request = {show:Show; query:ExplainQuery; music:TraceMusicData; start:number};
self.onmessage = ({data}: MessageEvent<Request>) => {
  try {
    let preview:import('./engine').Frame|undefined;
    const report = explainOutput(data.show,data.query,data.music,{
      start:data.start,
      capture:frame=>{ preview=frame; },
      progress:(done,total) => self.postMessage({done,total}),
    });
    self.postMessage({report,preview});
  } catch (error) {
    self.postMessage({error:error instanceof Error ? error.message : 'Unable to inspect this fixture.'});
  }
};
