import { compareFseq, renderFseq } from './fseqFrames';
import type { FseqTask } from './fseqRender';

self.onmessage = async ({ data }: MessageEvent<FseqTask>) => {
  try {
    const progress = (progress: number) => self.postMessage({ progress });
    if (data.kind === 'compare') {
      if (!(data.file instanceof Blob) || data.file.size < 28 || data.file.size > 512 * 1024 * 1024)
        throw Error('Choose an FSEQ between 28 bytes and 512 MiB.');
      const bytes = new Uint8Array(await data.file.arrayBuffer());
      self.postMessage({ result: compareFseq(data.req, bytes, progress) });
    } else if (data.kind === 'render') {
      let applied: Uint8Array | undefined;
      const result = renderFseq(data.req, progress, (frames) => {
        applied = frames;
      });
      self.postMessage({ result, applied }, { transfer: [result.buffer] });
    } else throw Error('Unknown FSEQ operation.');
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'FSEQ operation failed.' });
  }
};
