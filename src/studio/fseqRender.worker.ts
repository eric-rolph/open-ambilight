import { renderFseq, type FseqRequest } from './fseqFrames';

self.onmessage = ({ data }: MessageEvent<FseqRequest>) => {
  try {
    const file = renderFseq(data, (progress) => self.postMessage({ progress }));
    self.postMessage({ file }, { transfer: [file.buffer] });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'FSEQ rendering failed.' });
  }
};
