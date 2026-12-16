import type { Executor } from './executors';

export const padNames = { go: 'Left', flash: 'Middle', off: 'Right' };
export const onLift = { none: 'None', go: 'Go+', off: 'Off', toggle: 'Toggle', learn: 'Learn speed' };
export const onPress = { ...onLift, bump: 'Flash', temp: 'Temp', swop: 'Swop' };
export const encoderModes = {
  absolute: 'Absolute fader',
  relative: 'Relative · 1 / 127',
  offset: 'Relative · 65 / 63',
};
export type Pad = keyof typeof padNames;
export type Press = keyof typeof onPress;
export type Lift = keyof typeof onLift;
export type Hold = Exclude<Press, Lift>;
type Assignment = { press: Press; release: Lift };
export type ExecutorControls = Partial<Record<Pad, Assignment>> & {
  master?: number;
  encoder?: keyof typeof encoderModes;
  protect?: boolean;
};
const defaults: Record<Pad, Assignment> = {
  go: { press: 'go', release: 'none' },
  flash: { press: 'bump', release: 'none' },
  off: { press: 'off', release: 'none' },
};

export function assignment(x: Executor, pad: Pad): Readonly<Assignment> {
  return x.controls?.[pad] ?? defaults[pad];
}

export function validateControls(c: ExecutorControls | undefined) {
  if (c === undefined) return;
  const record = (v: unknown) =>
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(v));
  const member = (o: object, key: unknown) => typeof key === 'string' && Object.hasOwn(o, key);
  if (
    !record(c) ||
    Object.keys(c).some(
      (k) => !Object.hasOwn(padNames, k) && !['master', 'encoder', 'protect'].includes(k),
    ) ||
    (c.master !== undefined && (!Number.isInteger(c.master) || c.master < 1 || c.master > 8)) ||
    (c.encoder !== undefined && !member(encoderModes, c.encoder)) ||
    (c.protect !== undefined && typeof c.protect !== 'boolean')
  )
    throw Error('Check the playback button assignments, MIDI encoder and speed master (1–8).');
  for (const pad of Object.keys(padNames) as Pad[]) {
    if (!Object.hasOwn(c, pad)) continue;
    const a = c[pad];
    if (
      !a ||
      !record(a) ||
      Object.keys(a).length !== 2 ||
      !member(onPress, a.press) ||
      !member(onLift, a.release)
    )
      throw Error('Choose a valid press and release for each playback button.');
  }
}

export function midiLevel(x: Executor, current: number, cc: number) {
  const mode = x.controls?.encoder;
  if (!Number.isInteger(cc) || cc < 0 || cc > 127) return;
  if (!mode || mode === 'absolute') return cc / 127;
  // Both supported incremental dial formats use 64 as an idle or ambiguous tick.
  if (cc === 0 || cc === 64) return;
  const ticks = mode === 'offset' ? cc - 64 : cc > 64 ? cc - 128 : cc;
  return Math.max(0, Math.min(1, current + ticks / 100));
}

type Grip = { x: Executor; pad: Pad; hold?: Hold; release: Lift };
type Send = (x: Executor, action: Exclude<Press, 'none'> | 'release') => void;
function holdOf(press: Press) {
  return press === 'temp' || press === 'bump' || press === 'swop' ? press : undefined;
}

/** A pad can be down on several surfaces. Aggregate them into one
 * recorded hold per playback, falling back to the next strongest hold. */
export class PadGestures {
  private grips = new Map<string, Grip>();
  constructor(private readonly send: Send) {}
  private hold(x: Executor) {
    let result: Hold | undefined;
    for (const g of this.grips.values()) {
      if (g.x.id !== x.id || !g.hold) continue;
      if (g.hold === 'swop') return g.hold;
      if (!result || g.hold === 'bump') result = g.hold;
    }
    return result;
  }
  down(id: string, x: Executor, pad: Pad) {
    if (this.grips.has(id)) return;
    const { press, release } = assignment(x, pad);
    const hold = holdOf(press);
    if (hold || release !== 'none') {
      const old = this.hold(x);
      this.grips.set(id, { x, pad, hold, release });
      if (hold) {
        const next = this.hold(x)!;
        if (next !== old) this.send(x, next);
        return;
      }
    }
    if (press !== 'none') this.send(x, press);
  }
  up(id: string, cancel = false) {
    const grip = this.grips.get(id);
    if (!grip) return;
    const { x, pad, hold, release } = grip;
    const old = this.hold(x);
    this.grips.delete(id);
    if (hold && old !== this.hold(x)) this.send(x, this.hold(x) ?? 'release');
    if (release === 'none' || (cancel && release !== 'off')) return;
    for (const g of this.grips.values()) if (g.x.id === x.id && g.pad === pad) return;
    this.send(x, release);
  }
  /** Forget a forced stop. A later key-up cannot re-arm the old hold. */
  forget(x: Executor) {
    for (const [id, g] of this.grips) if (g.x.id === x.id && g.hold) this.grips.delete(id);
  }
  reset() {
    this.grips.clear();
  }
  cancel() {
    const held = new Set<Executor>(),
      off = new Set<Executor>();
    for (const { x, hold, release } of this.grips.values()) {
      if (hold) held.add(x);
      if (release === 'off') off.add(x);
    }
    this.reset();
    for (const x of held) if (!off.has(x)) this.send(x, 'release');
    for (const x of off) this.send(x, 'off');
  }
}
