import { reviseMvr } from './mvrRevision';
import { reviseMvrScenery } from './mvrSceneryRevision';
import type { SetPiece } from './scenic';
import type { Fixture, Venue } from './model';

self.onmessage = async ({
  data,
}: MessageEvent<{ file: File; fixtures: Fixture[]; set?: SetPiece[]; venue: Venue }>) => {
  try {
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    const result = data.set
      ? await reviseMvrScenery(bytes, data.set, data.venue)
      : reviseMvr(bytes, data.fixtures, data.venue);
    self.postMessage({ result }, { transfer: result.bytes ? [result.bytes.buffer] : [] });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : 'Unable to prepare the revised MVR.',
    });
  }
};
