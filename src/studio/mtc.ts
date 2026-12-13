// MIDI RP-004/RP-008, Quarter Frame Message Implementation.
// Rate code 2 uses 30 nominal frame labels and 30000/1001 actual frames per second.
const rates = ['24', '25', '29.97 DF', '30'];
const nominal = [24, 25, 30, 30];

/** Feed one complete Web MIDI message at a time, using a monotonic millisecond clock. */
export class MtcReader {
  private fields = new Uint8Array(4);
  private next = 0;
  private firstMs = 0;
  private lastMs = 0;

  reset(): void {
    this.next = 0;
  }

  push(data: Uint8Array, now: number): { seconds: number; rate: string } | undefined {
    // Clock, notes and SysEx may share the input. Only F1 participates in this sequence.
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
    const f = this.fields[0] & 31,
      s = this.fields[1] & 63;
    const m = this.fields[2] & 63,
      h = this.fields[3] & 31;
    const type = (this.fields[3] >> 5) & 3;
    const fps = nominal[type];
    if (h > 23 || m > 59 || s > 59 || f >= fps) return;

    const minutes = 60 * h + m;
    const drop = type === 2;
    if (drop && m % 10 !== 0 && s === 0 && f < 2) return;
    const skipped = drop ? 2 * (minutes - Math.floor(minutes / 10)) : 0;
    const framesPerDay = 86400 * fps - (drop ? 24 * 6 * 18 : 0);
    // The label refers to the beginning of the two-frame transmission.
    const frames = ((minutes * 60 + s) * fps + f - skipped + 2) % framesPerDay;
    return { seconds: drop ? (frames * 1001) / 30000 : frames / fps, rate: rates[type] };
  }
}
