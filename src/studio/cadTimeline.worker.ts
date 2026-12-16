import { cadTimeline, type CadTimeline } from './cadTimeline';
import type { CadChannels } from './cadChannels';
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
export type CadRequest =
  Start | { kind: 'next' } | { kind: 'locate'; fraction: number } | { kind: 'channels'; request: number };
export type CadResponse =
  { sample: CadTimeline['current'] } | { error: string } | { channels: CadChannels; request: number };

let clock: CadTimeline | undefined;
let source: Start | undefined;
const host = self as unknown as {
  postMessage(m: CadResponse, options?: StructuredSerializeOptions): void;
  onmessage: (event: MessageEvent<CadRequest>) => void;
};
// One requested step at a time. Both sets of poses leave the worker in the
// same message. Slow plots slow the review instead of skipping changes.
host.onmessage = ({ data }) => {
  try {
    if (data.kind === 'start') source = data;
    if (!source) throw Error('Choose a cue before inspecting its playback.');
    if (data.kind === 'start' || data.kind === 'locate') {
      // Fresh players reset both motor clocks and recorded playback history.
      clock = undefined;
      clock = cadTimeline(source.before, source.after, source.index, source.music, data.fraction);
      host.postMessage({ sample: clock.current });
      return;
    }
    if (!clock) throw Error('No current frame.');
    if (data.kind === 'channels') {
      const channels = clock.channels();
      host.postMessage({ channels, request: data.request }, { transfer: [channels.data.buffer] });
    } else host.postMessage({ sample: clock.next() });
  } catch (error) {
    clock = undefined;
    source = undefined;
    host.postMessage({ error: error instanceof Error ? error.message : 'Could not compare this timeline.' });
  }
};
