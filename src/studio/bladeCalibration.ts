import { framePreset, type Framing } from './framing';
import type { Fixture } from './model';
import { nativeLanes, nativeMap, type NativeFrame } from './nativeFrame';

/** Displacement from the open tangent, in millimetres on one reference image.
 * Each motor can have its own nonlinear response and orientation. */
type Travel = { half?: number; full: number };
export type BladeMeasurement = { edge: number; swap: boolean; a: Travel; b: Travel };
export type BladeFit = {
  catalog: string;
  source: string;
  diameter: number;
  zero: number;
  /** Signed angular displacement from neutral at the negative and positive stops. */
  negative: number;
  positive: number;
  blades: BladeMeasurement[];
};

const between = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo && v <= hi;
const record = (v: unknown, keys: string[]) =>
  !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype &&
  Object.keys(v).every(k => keys.includes(k));

/** Shared by show, exchange and the calibration form. No guessed values for missing blades. */
export function bladeIssue(fit: BladeFit): string | undefined {
  if (!record(fit, ['catalog', 'source', 'diameter', 'zero', 'negative', 'positive', 'blades']) ||
      typeof fit.catalog !== 'string' || !/^[a-z0-9-]{1,96}$/.test(fit.catalog))
    return 'Check the blade calibration and mode.';
  if (typeof fit.source !== 'string' || !fit.source.trim() || fit.source.length > 96 || /[\x00-\x1f]/.test(fit.source))
    return 'Name the reference image or measurement set.';
  if (!between(fit.diameter, 1, 100000)) return 'Enter the open diameter in mm (1–100,000).';
  if (![fit.zero, fit.negative, fit.positive].every(v => between(v, -180, 180)) || !(fit.negative * fit.positive < 0))
    return 'Use angles within ±180° and opposite signs for the two stops.';
  if (!Array.isArray(fit.blades) || fit.blades.length !== 4) return 'Enter four blades.';
  const used = new Set<number>();
  for (const [i, blade] of fit.blades.entries()) {
    if (!record(blade, ['edge', 'swap', 'a', 'b']) || typeof blade.swap !== 'boolean' ||
        !Number.isInteger(blade.edge) || !between(blade.edge, 0, 3) || used.has(blade.edge))
      return 'Assign each edge to exactly one blade.';
    used.add(blade.edge);
    for (const key of ['a', 'b'] as const) {
      const m = blade[key];
      const label = 'Blade ' + (i + 1) + key.toUpperCase();
      if (!record(m, ['half', 'full']) || !between(m.full, 0, fit.diameter * 2) || !m.full)
        return label + ' needs positive travel up to twice the diameter.';
      if (m.half !== undefined && !between(m.half, 0, m.full))
        return label + ' needs a midpoint between zero and full travel.';
    }
  }
}

export function activeBlades(f: Fixture) {
  return f.bladeFit && f.bladeFit.catalog === f.personality?.catalog &&
    f.kind === 'moving_head' && nativeMap(f.personality) ? f.bladeFit : undefined;
}

function displacement(m: Travel, n = 0) {
  if (m.half === undefined) return m.full * n;
  return n <= 0.5 ? 2 * n * m.half : m.half + (2 * n - 1) * (m.full - m.half);
}

/** A projected edge joins two measured stations at ±one radius along its
 * clockwise tangent. In unit-disk coordinates its open half-plane is
 * normal + (b-a) * tangent <= 1-a-b. Normalize before combining blades.
 * This transient geometry may exceed the limits of a programmable Framing.
 * Never store it on an Aim, a cue or an output fixture. */
export function projectedBlades(fit: BladeFit, pose: NativeFrame, out: Framing = framePreset('open')) {
  const turn = pose.moduleturn ?? 0;
  out.rotation = fit.zero + Math.abs(turn) * (turn < 0 ? fit.negative : fit.positive);
  for (let i = 0; i < 4; i++) {
    const { edge, swap, a, b } = fit.blades[i];
    const start = displacement(a, pose[nativeLanes[2 * i]]) / fit.diameter;
    const end = displacement(b, pose[nativeLanes[2 * i + 1]]) / fit.diameter;
    const slope = swap ? start - end : end - start;
    const limit = (1 - start - end) / Math.hypot(1, slope);
    out.cuts[edge] = (1 - Math.max(-1, limit)) / 2;
    out.angles[edge] = Math.atan(slope) * 180 / Math.PI;
  }
  return out;
}
