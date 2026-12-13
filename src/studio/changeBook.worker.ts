import { compareRehearsals } from './changeBook';
import { readRehearsal } from './changeBookFile';
import type { Show } from './model';

self.onmessage = async ({ data }: MessageEvent<{ file: File; current: Show }>) => {
  try {
    const baseline = await readRehearsal(data.file);
    self.postMessage({ report: compareRehearsals(baseline, data.current) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Unable to compare these shows.' });
  }
};
