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
  private reverse = false;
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
    this.reverse = this.reader.reverse;
    this.received = now;
    this.time = frame.seconds - this.offset;
    this.rate = frame.rate;
    return true;
  }
  private elapsed(duration: number) {
    if (!this.rate) return this.time;
    // Choose the occurrence nearest the show, as for LTC. A DF day is
    // 2,589,408 actual frames, slightly shorter than a wall-clock day.
    const day = this.rate === '29.97 DF' ? (2589408 * 1001) / 30000 : 86400;
    let t = this.time;
    if (t < 0) t += day;
    return t > (day + duration) / 2 ? t - day : t;
  }
  position(duration: number) {
    return clamp(this.elapsed(duration), 0, duration);
  }
  get userBits() {
    return this.reader.groups ? this.reader.groups + ' · flags ' + this.reader.groupFlags : '';
  }
  label(now: number, duration: number) {
    if (!this.rate) return 'MTC waiting';
    if (!this.located && now - this.received > 250) return 'MTC stopped';
    const time = this.elapsed(duration);
    if (time < 0) return 'MTC pre-roll';
    if (time >= duration) return 'MTC end';
    return (this.located ? 'MTC locate ' : this.reverse ? 'MTC reverse ' : 'MTC ') + this.rate;
  }
}
