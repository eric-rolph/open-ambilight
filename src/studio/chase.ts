import { MtcReader } from './mtc';
import { clamp } from './model';

/**
 * Run cue playback only from complete external positions. A paused or missing
 * sender must never advance into a new cue on the strength of a local timer.
 */
export class MidiChase {
  private readonly reader = new MtcReader();
  private received = -Infinity;
  private rate = '';
  private time: number;
  constructor(
    readonly offset: number,
    fallback: number,
  ) {
    this.time = fallback;
  }
  receive(data: Uint8Array, now: number) {
    const frame = this.reader.push(data, now);
    if (!frame) return false;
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
    if (now - this.received > 250) return 'MTC stopped';
    if (this.time < 0) return 'MTC pre-roll';
    if (this.time >= duration) return 'MTC end';
    return 'MTC ' + this.rate;
  }
}
