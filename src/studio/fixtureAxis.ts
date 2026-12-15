import type { Aim } from './heads';
import type { Fixture } from './model';

/** A quarter-turned batten's local tilt motor steers world pan instead. */
export function battenSign(f: Fixture): number {
  if (f.optic !== 'batten') return 0;
  const roll = Math.sin((f.rotation * Math.PI) / 180);
  return Math.abs(roll) > 0.707 ? Math.sign(roll) : 0;
}

type Axis = 'pan' | 'tilt' | 'zoom';

/** Convert fixture-native tracking to the world axis before mixing poses. */
export function trackedAxis(f: Fixture, axis: Axis, value: number): [Axis, number] {
  const sign = axis === 'tilt' ? battenSign(f) : 0;
  return sign ? ['pan', sign * value] : [axis, value];
}

/** Inverse transform at the output boundary, after all world-space fades. */
export function motorPose(f: Fixture, aim: Aim): Aim {
  const sign = battenSign(f);
  return sign ? { ...aim, pan: 0, tilt: Math.max(-90, Math.min(90, sign * aim.pan)) } : aim;
}
