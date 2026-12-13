import { reviseMvr } from './mvrRevision';
import type { Fixture, Venue } from './model';

self.onmessage = async ({ data }: MessageEvent<{ file: File; fixtures: Fixture[]; venue: Venue }>) => {
  try {
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    const result = reviseMvr(bytes, data.fixtures, data.venue);
    self.postMessage({ result }, { transfer: result.bytes ? [result.bytes.buffer] : [] });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : 'Unable to prepare the revised MVR.',
    });
  }
};
