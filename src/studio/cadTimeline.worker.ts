import { cadTimeline, type CadTimeline } from './cadTimeline';
import type { Show } from './model';
import type { TraceMusicData } from './outputTrace';

type Start = {
  kind: 'start';
  before: Show;
  after: Show;
  music: TraceMusicData;
  index: number;
  fraction: number;
};
export type CadRequest = Start | { kind: 'next' };
export type CadResponse = { sample: CadTimeline['current'] } | { error: string };

let clock: CadTimeline | undefined;
const host = self as unknown as {
  postMessage(m: CadResponse): void;
  onmessage: (event: MessageEvent<CadRequest>) => void;
};
// One requested step at a time. Both sets of poses leave the worker in the
// same message. Slow plots slow the review instead of skipping changes.
host.onmessage = ({ data }) => {
  try {
    if (data.kind === 'start') {
      clock = cadTimeline(data.before, data.after, data.index, data.music, data.fraction);
      host.postMessage({ sample: clock.current });
    } else if (clock) host.postMessage({ sample: clock.next() });
  } catch (error) {
    clock = undefined;
    host.postMessage({ error: error instanceof Error ? error.message : 'Could not compare this timeline.' });
  }
};
