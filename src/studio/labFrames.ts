import { paintConsole } from './consoleInput';
import type { Frame } from './engine';
import type { Show } from './model';
import type { Patch } from './patch';
import { receiveRig } from './virtualRig';

const limit = 16 * 1024 * 1024;
type Peak = {
  tick: number;
  index: number;
  ms: number;
  readyMs: number;
  wire?: Uint8Array<ArrayBuffer>;
};

/** One rehearsal per worker. Keep timing ties consistent with RigTiming. */
export class LabFrames {
  private readonly cues = new Map<number, Peak>();
  private slowest?: Peak;
  private ready?: Peak;
  private bytes = 0;

  private release(sample?: Peak) {
    if (!sample?.wire || sample === this.slowest || sample === this.ready) return;
    this.bytes -= sample.wire.byteLength;
    sample.wire = undefined;
  }

  capture(tick: number, index: number, wire: Uint8Array, ms: number, readyMs: number) {
    const cue = this.cues.get(index), ready = this.ready;
    const cuePeak = !cue || ms > cue.ms;
    const readyPeak = !ready || readyMs > ready.readyMs;
    if (!cuePeak && !readyPeak) return;

    const point: Peak = { tick, index, ms, readyMs };
    if (!this.slowest || ms > this.slowest.ms) this.slowest = point;
    if (cuePeak) this.cues.set(index, point);
    if (readyPeak) this.ready = point;
    // Both peaks may refer to one sample. Drop only superseded references.
    if (cuePeak) this.release(cue);
    if (readyPeak && ready && this.cues.get(ready.index) !== ready) this.release(ready);

    if (this.bytes + wire.byteLength > limit) {
      if (point !== this.slowest && point !== this.ready) return;
      // On very large patches preserve both global peaks before per-cue
      // coverage. Keep the timing record even when its image is evicted.
      for (const prior of this.cues.values()) {
        this.release(prior);
        if (this.bytes + wire.byteLength <= limit) break;
      }
      if (this.bytes + wire.byteLength > limit) throw Error('Rehearsal peaks exceed the preview memory limit.');
    }
    // The encoder reuses its buffer. The worker transfers each copy once.
    point.wire = new Uint8Array(wire);
    this.bytes += point.wire.byteLength;
  }

  frames(): Map<number, Uint8Array<ArrayBuffer>> {
    const frames = new Map<number, Uint8Array<ArrayBuffer>>();
    for (const cue of this.cues.values()) if (cue.wire) frames.set(cue.tick, cue.wire);
    if (this.ready?.wire) frames.set(this.ready.tick, this.ready.wire);
    return frames;
  }
}

/** Decode the captured fixture bytes in isolation from the running show. */
export function decodeLabFrame(show: Show, patch: Patch, wire: Uint8Array): Frame {
  const receiver: Parameters<typeof receiveRig>[2] = { protocol: 'Art-Net', start: 0, records: new Map() };
  receiveRig(wire, patch, receiver);
  // The player already applied both master and group faders.
  const levels = { ...show.levels };
  for (const { fixture } of patch.rows) levels[fixture.group] = 1;
  const frame: Frame = { rgb: new Map(), aim: new Map(), matrixImage: true, fxTime: -1 };
  return paintConsole(frame, receiver, 0, patch, { ...show, master: 1, levels });
}
