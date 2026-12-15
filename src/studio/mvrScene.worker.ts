import { inspectMvr } from './mvrScene';
import type { Venue } from './model';

self.onmessage = async ({ data }: MessageEvent<{ file: File; venue: Venue }>) => {
  try {
    const study = await inspectMvr(new Uint8Array(await data.file.arrayBuffer()), data.venue);
    self.postMessage({ study });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Could not inspect the MVR file.' });
  }
};
