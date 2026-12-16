import { compareMvr } from './mvrCompare';
import type { Show } from './model';

self.onmessage = async ({ data }: MessageEvent<Pick<Show, 'fixtures' | 'venue' | 'set'> & { file: File }>) => {
  try {
    if (data.file.size > 128 * 1024 * 1024) throw Error('Choose an MVR up to 128 MiB.');
    const report = compareMvr(data, new Uint8Array(await data.file.arrayBuffer()));
    self.postMessage({ report });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Could not compare the returned plot.' });
  }
};
