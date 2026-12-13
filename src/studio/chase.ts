import { MtcReader } from './mtc';
import { clamp } from './model';

/**
 * Run cue playback only from complete external positions. A paused or missing
 * sender must never advance into a new cue on the strength of a local timer.
 */
export class MidiChase {
  private readonly reader: MtcReader;
  private received = -Infinity;
  private rate = '';
  private located = false;
  private time: number;
  constructor(
    readonly offset: number,
    fallback: number,
    readonly locateId?: number,
  ) {
    this.reader = new MtcReader(locateId ?? null);
    this.time = fallback;
  }
  receive(data: Uint8Array, now: number) {
    // An earlier timestamp is stale, even though the sender may legitimately
    // locate to an earlier timecode label.
    if (now < this.received) return false;
    const frame = this.reader.push(data, now);
    if (!frame) return false;
    this.located = data[0] === 0xf0;
    this.received = now;
    this.time = frame.seconds - this.offset;
    this.rate = frame.rate;
    return true;
  }
  position(duration: number) {
    return clamp(this.time, 0, duration);
  }
  label(now: number, duration: number) {
    if (!this.rate) return 'MTC waiting';
    if (!this.located && now - this.received > 250) return 'MTC stopped';
    if (this.time < 0) return 'MTC pre-roll';
    if (this.time >= duration) return 'MTC end';
    return (this.located ? 'MTC locate ' : 'MTC ') + this.rate;
  }
}
