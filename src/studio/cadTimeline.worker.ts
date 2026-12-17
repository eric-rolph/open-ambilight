import { cadFrames, cadTimeline, type CadTimeline } from './cadTimeline';
import type { CadChannels } from './cadChannels';
import type { Show } from './model';
import type { TraceMusicData } from './outputTrace';
import { PLAYER_RATE } from './playerPackage';

type Start = {
  kind: 'start';
  before: Show;
  after: Show;
  music: TraceMusicData;
  index: number;
  fraction: number;
  fromStart?: boolean;
};
export type CadRequest =
  | Start
  | { kind: 'replay'; tick: number }
  | { kind: 'next' }
  | { kind: 'locate'; fraction: number }
  | { kind: 'channels'; request: number };
export type CadResponse =
  | { sample: CadTimeline['current'] }
  | { progress: number }
  | { error: string }
  | { channels: CadChannels; request: number };

let clock: CadTimeline | undefined;
let source: Start | undefined;
const host = self as unknown as {
  postMessage(m: CadResponse, options?: StructuredSerializeOptions): void;
  onmessage: (event: MessageEvent<CadRequest>) => void;
};
function locate({ before, after, index, music, fromStart }: Start, fraction: number) {
  return cadTimeline(before, after, index, music, fraction, fromStart, (progress) =>
    host.postMessage({ progress }),
  );
}
// One requested step at a time. Both sets of poses leave the worker in the
// same message. Slow plots slow the review instead of skipping changes.
host.onmessage = ({ data }) => {
  try {
    if (data.kind === 'start') source = data;
    if (!source) throw Error('Choose a cue before inspecting its playback.');
    if (data.kind === 'start' || data.kind === 'locate') {
      // Always reconstruct both clocks, including on a loop back to In.
      clock = undefined;
      clock = locate(source, data.fraction);
      host.postMessage({ sample: clock.current });
      return;
    }
    if (!clock) throw Error('No current frame.');
    if (data.kind === 'replay') {
      // Recreate the same history as the scan. An ordinary seek would snap
      // both yokes to the target and could hide a mid-fade intersection.
      if (!Number.isSafeInteger(data.tick) || data.tick < 0) throw Error('Choose a valid scan frame.');
      if (source.fromStart) {
        const { before, index } = source;
        const duration = (before.cues[index + 1]?.time ?? before.duration) - before.cues[index].time;
        const tick = Math.min(data.tick, cadFrames(duration) - 1);
        clock = locate(source, tick / PLAYER_RATE / duration);
      } else {
        clock = locate(source, 0);
        for (let n = 0; n < data.tick && !clock.current.last; n++) clock.next();
      }
      host.postMessage({ sample: clock.current });
      return;
    }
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
