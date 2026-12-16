type Phase = { age: number; speed: number; offset: number };
function phaseOffset(state: Phase | undefined, age: number, speed: number) {
  if (!state || age < state.age) return 0;
  return state.offset + (age * (state.speed - speed)) / 60;
}

// Performance-only tap overrides. Each running loop keeps its phase through
// tempo changes. Offline seeks always use the saved, deterministic clock.
export class SpeedMasters {
  private taps = new Map<number, number[]>();
  private overrides = new Map<number, number>();
  private offsets = new WeakMap<object, Map<number, Phase>>();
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
  /** Read the next sample without advancing the live clock or clearing its
   * accumulated offset when an operator inspects an earlier point. */
  peekCycles(key: object, master: number, age: number, saved: number) {
    const bpm = this.overrides.get(master) ?? saved;
    const state = this.offsets.get(key)?.get(master);
    const offset = phaseOffset(state, age, bpm);
    return { bpm, cycles: (age * bpm) / 60 + offset };
  }
  cycles(key: object, master: number, age: number, saved: number) {
    if (!master) return (age * saved) / 60;
    const speed = this.overrides.get(master) ?? saved;
    let phases = this.offsets.get(key);
    if (!phases) this.offsets.set(key, (phases = new Map()));
    let v = phases.get(master);
    if (!v) phases.set(master, (v = { age, speed, offset: 0 }));
    else if (speed !== v.speed || age < v.age) v.offset = phaseOffset(v, age, speed);
    v.speed = speed;
    v.age = age;
    return (age * speed) / 60 + v.offset;
  }
}
