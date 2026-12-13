// MIDI RP-004/RP-008, Full and forward Quarter Frame messages.
// Rate code 2 uses 30 nominal frame labels and 30000/1001 actual frames per second.
const rates = ['24', '25', '29.97 DF', '30'];
const nominal = [24, 25, 30, 30];

type Position = { seconds: number; rate: string };

function label(hour: number, m: number, s: number, f: number, delay: 0 | 2): Position | undefined {
  const h = hour & 31;
  const type = (hour >> 5) & 3;
  const fps = nominal[type];
  if (h > 23 || m > 59 || s > 59 || f >= fps) return;
  const minutes = 60 * h + m;
  const drop = type === 2;
  if (drop && m % 10 !== 0 && s === 0 && f < 2) return;
  const skipped = drop ? 2 * (minutes - Math.floor(minutes / 10)) : 0;
  const framesPerDay = 86400 * fps - (drop ? 24 * 6 * 18 : 0);
  // Only a running quarter-frame cycle describes the position two frames earlier.
  const frames = ((minutes * 60 + s) * fps + f - skipped + delay) % framesPerDay;
  return { seconds: drop ? (frames * 1001) / 30000 : frames / fps, rate: rates[type] };
}

/** Feed one complete Web MIDI message at a time, using a monotonic millisecond clock. */
export class MtcReader {
  private fields = new Uint8Array(4);
  private next = 0;
  private firstMs = 0;
  private lastMs = 0;

  /** null disables SysEx; 127 accepts broadcast only; other IDs also accept directed locates. */
  constructor(private readonly locateId: number | null = 0x7f) {
    if (locateId !== null && (!Number.isInteger(locateId) || locateId < 0 || locateId > 0x7f))
      throw Error('Choose an MTC device ID between 0 and 127.');
  }

  reset(): void {
    this.next = 0;
  }

  push(data: Uint8Array, now: number): Position | undefined {
    // Universal Real Time SysEx, MTC Full Message: F0 7F id 01 01 hr mn sc fr F7.
    // A locate interrupts the current quarter-frame cycle, even when the sender
    // stops immediately. Unrelated traffic must not interrupt another sender.
    if (
      this.locateId !== null &&
      data[0] === 0xf0 &&
      data[1] === 0x7f &&
      (data[2] === this.locateId || data[2] === 0x7f) &&
      data[3] === 1 &&
      data[4] === 1
    ) {
      const stale = this.next > 0 && now < this.lastMs;
      this.reset();
      if (
        stale ||
        !Number.isFinite(now) ||
        now < 0 ||
        data.length !== 10 ||
        data[9] !== 0xf7 ||
        data[5] >= 0x80
      )
        return;
      return label(data[5], data[6], data[7], data[8], 0);
    }
    if (data[0] !== 0xf1) return;
    if (data.length !== 2 || data[1] >= 0x80 || !Number.isFinite(now) || now < 0) {
      this.reset();
      return;
    }
    const part = data[1] >> 4;
    if (part === 0) {
      this.reset();
      this.firstMs = now;
    }
    // A cycle normally takes 67–83 ms. Permit batched events and scheduling jitter,
    // but never combine fragments from before and after a transport interruption.
    if (
      part !== this.next ||
      (part && (now < this.lastMs || now - this.lastMs > 100 || now - this.firstMs > 200))
    ) {
      this.reset();
      return;
    }

    this.lastMs = now;
    const index = part >> 1;
    const nibble = data[1] & 15;
    if (part & 1) this.fields[index] |= nibble << 4;
    else this.fields[index] = nibble;
    if (++this.next !== 8) return;
    this.reset();

    // Mask reserved bits as prescribed for receivers.
    return label(this.fields[3], this.fields[2] & 63, this.fields[1] & 63, this.fields[0] & 31, 2);
  }
}
