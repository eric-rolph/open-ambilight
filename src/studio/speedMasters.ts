// Performance-only tap overrides. Each running loop keeps its phase through
// tempo changes. Offline seeks always use the saved, deterministic clock.
export class SpeedMasters {
  private taps = new Map<number, number[]>();
  private overrides = new Map<number, number>();
  private offsets = new WeakMap<object, Map<number, { age: number; speed: number; offset: number }>>();
  clear() {
    this.taps.clear();
    this.overrides.clear();
    this.offsets = new WeakMap();
  }
  set(master: number, bpm: number) {
    if (
      !Number.isInteger(master) ||
      master < 1 ||
      master > 8 ||
      !Number.isFinite(bpm) ||
      bpm < 1 ||
      bpm > 1200
    )
      throw Error('Select a master from 1 to 8 and a tempo from 1 to 1200 BPM.');
    this.overrides.set(master, bpm);
  }
  tap(master: number, now: number) {
    let taps = this.taps.get(master) ?? [];
    if (taps.length && (now - taps.at(-1)! > 3000 || now <= taps.at(-1)!)) taps = [];
    taps.push(now);
    if (taps.length > 5) taps.shift();
    this.taps.set(master, taps);
    if (taps.length < 2) return;
    const bpm = Math.round((60000 * (taps.length - 1)) / (now - taps[0]));
    if (bpm < 20 || bpm > 400) return;
    this.overrides.set(master, bpm);
    return bpm;
  }
  cycles(key: object, master: number, age: number, saved: number) {
    if (!master) return (age * saved) / 60;
    const speed = this.overrides.get(master) ?? saved;
    let phases = this.offsets.get(key);
    if (!phases) this.offsets.set(key, (phases = new Map()));
    let v = phases.get(master);
    if (!v || age < v.age) phases.set(master, (v = { age, speed, offset: 0 }));
    if (speed !== v.speed) v.offset += (age * (v.speed - speed)) / 60;
    v.speed = speed;
    v.age = age;
    return (age * speed) / 60 + v.offset;
  }
}
