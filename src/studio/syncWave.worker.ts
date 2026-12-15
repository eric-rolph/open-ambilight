import { ltcWav, inspectLtc } from './ltc';
import type { Rate } from './timecode';
type Request =
  | { rate: Rate; start: number; count: number; sampleRate: number; groups: string }
  | { file: Blob; channel: number; rate: Rate };
self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    const result =
      'file' in data
        ? await inspectLtc(data.file, data.rate, data.channel)
        : ltcWav(data.start, data.count, data.rate, data.sampleRate, data.groups);
    self.postMessage({ result });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Cannot process this timecode file.' });
  }
};
