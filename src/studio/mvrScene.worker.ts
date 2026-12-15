import { inspectMvr } from './mvrScene';
import type { CadRig } from './mvrCad';
import type { Venue } from './model';

self.onmessage = async ({ data }: MessageEvent<{ file: File; venue: Venue; current?: CadRig }>) => {
  try {
    const study = await inspectMvr(new Uint8Array(await data.file.arrayBuffer()), data.venue, data.current);
    self.postMessage({ study });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Could not inspect the MVR file.' });
  }
};
