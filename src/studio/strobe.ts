/**
 * Deterministic commercial strobe, shutter, tungsten amber-shift and hybrid
 * strobe-tube modulation shared between ShowEngine, WebGL preview and DMX output.
 *
 * Purely time-addressed (zero frame-history dependence), so scrubbing, looping
 * and offline FSEQ / MP4 renders produce identical flashes at any timestamp.
 */

export const strobeModes = {
  open: 'Open',
  strobe: 'Sync strobe',
  pulse: 'Pulse',
  random: 'Random strobe',
  thunder: 'Thunder burst',
  lightning: 'Lightning',
} as const;

export type StrobeMode = keyof typeof strobeModes;

export interface StrobeSpec {
  mode: StrobeMode;
  /** Flash rate in Hz (0 = steady open, 0.5–25 Hz). */
  rate: number;
  /** Pulse width / duty cycle (0.04–0.95). Default 0.28 for crisp xenon punch. */
  duty?: number;
  /** Optional secondary white strobe-tube intensity (0–1) for hybrid fixtures (JDC1 / Color STRIKE M). */
  tube?: number;
}

const VALID_MODES = new Set<string>(Object.keys(strobeModes));

export function validateStrobe(s: unknown): asserts s is StrobeSpec {
  if (!s || typeof s !== 'object' || Array.isArray(s) || Object.getPrototypeOf(s) !== Object.prototype) {
    throw Error('Choose a valid strobe configuration.');
  }
  const rec = s as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (key !== 'mode' && key !== 'rate' && key !== 'duty' && key !== 'tube') {
      throw Error('Unexpected strobe field: ' + key + '.');
    }
  }
  if (typeof rec.mode !== 'string' || !VALID_MODES.has(rec.mode)) {
    throw Error('Choose a valid strobe mode.');
  }
  if (typeof rec.rate !== 'number' || !Number.isFinite(rec.rate) || rec.rate < 0 || rec.rate > 25) {
    throw Error('Set strobe rate from 0 to 25 Hz.');
  }
  if (rec.duty !== undefined && (typeof rec.duty !== 'number' || !Number.isFinite(rec.duty) || rec.duty < 0.04 || rec.duty > 0.95)) {
    throw Error('Set strobe duty cycle from 4% to 95%.');
  }
  if (rec.tube !== undefined && (typeof rec.tube !== 'number' || !Number.isFinite(rec.tube) || rec.tube < 0 || rec.tube > 1)) {
    throw Error('Set hybrid strobe tube level from 0% to 100%.');
  }
}

/** Deterministic integer hash to [0, 1) for per-fixture random/lightning strobes. */
function hash01(seed: number, step: number): number {
  let x = Math.imul(seed ^ 0x9e3779b9, 0x45d9f3b) ^ Math.imul(step + 1, 0x27d4eb2d);
  x = Math.imul(x ^ (x >>> 15), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

export function fixtureSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Compute shutter transmission [0, 1] at show time `t` seconds.
 * When `mode === 'open'` or `rate <= 0`, returns 1.
 */
export function sampleStrobe(spec: StrobeSpec | undefined, t: number, seed = 0): number {
  if (!spec || spec.mode === 'open' || spec.rate <= 0) return 1;
  const duty = spec.duty ?? 0.28;
  const cycle = t * spec.rate;
  const step = Math.floor(cycle);
  const phase = cycle - step;

  switch (spec.mode) {
    case 'strobe':
      return phase < duty ? 1 : 0;
    case 'pulse': {
      // Smooth saw/ramp pulse (e.g. closing-in or breathing strobe)
      if (phase < duty) return 1 - (phase / duty) * 0.25;
      const tail = (phase - duty) / Math.max(0.01, 1 - duty);
      return Math.max(0, 0.75 * (1 - tail) ** 2.2);
    }
    case 'random': {
      const trigger = hash01(seed, step);
      const offset = hash01(seed ^ 0x517cc1b7, step) * (1 - duty);
      return trigger > 0.36 && phase >= offset && phase < offset + duty ? 1 : 0;
    }
    case 'thunder': {
      // High-energy double/triple burst followed by brief dark punch (EDM drop signature)
      const burst = Math.floor(cycle * 0.5);
      const sub = (cycle * 0.5) - burst;
      const hit = (sub < 0.14) || (sub >= 0.20 && sub < 0.34) || (sub >= 0.40 && sub < 0.54);
      return hit ? 1 : 0;
    }
    case 'lightning': {
      // Irregular storm clusters with trailing afterglow
      const cell = Math.floor(t * Math.max(2, spec.rate * 1.4));
      const r = hash01(seed, cell);
      if (r > 0.78) return 1;
      if (r > 0.66) return 0.38;
      return 0;
    }
    default:
      return 1;
  }
}

/**
 * Encode a StrobeSpec to a hardware DMX byte for a fixture channel with
 * steady-open byte `openValue` and optional strobe range `[dmxSlow, dmxFast, hzSlow, hzFast]`.
 */
export function encodeStrobeByte(
  spec: StrobeSpec | undefined,
  openValue: number,
  range: readonly [number, number, number, number] | undefined,
  active: boolean,
): number {
  if (!active) return 0;
  if (!spec || spec.mode === 'open' || spec.rate <= 0) return openValue;
  const [lo, hi, hzLo, hzHi] = range ?? [10, 240, 0.5, 25];
  // Validated profiles can span less than 0.01 Hz. Preserve both endpoints.
  const u = hzHi > hzLo ? Math.max(0, Math.min(1, (spec.rate - hzLo) / (hzHi - hzLo))) : 0;
  return Math.round(lo + (hi - lo) * u);
}

/**
 * Apply realistic halogen/tungsten filament amber-shift (Molefay DWE, Portman P1/P2,
 * STRIKE Array amber-shift) to an RGB pixel buffer in place.
 * Full level (~1.0) burns 3100K bright warm white; lower levels shift through 2200K gold
 * down to 1400K deep glowing ember orange with subtle nonlinear filament compression.
 */
export function applyTungstenAmberShift(rgb: Uint8Array): void {
  for (let i = 0; i < rgb.length; i += 3) {
    const peak = Math.max(rgb[i], rgb[i + 1], rgb[i + 2]);
    if (!peak) continue;
    const level = peak / 255;
    // Slight incandescent filament glow curve (warm hold at low levels)
    const glow = Math.pow(level, 0.88);
    // Warmth shift: at level=1 -> (1.0, 0.87, 0.68); at level=0.15 -> (1.0, 0.42, 0.08)
    const rScale = 1.0;
    const gScale = 0.34 + 0.54 * Math.pow(level, 0.62);
    const bScale = 0.04 + 0.64 * Math.pow(level, 1.35);
    // Blend incoming color with tungsten blackbody tint so pure white/warm cues shift naturally
    const sat = 1 - Math.min(rgb[i], rgb[i + 1], rgb[i + 2]) / peak;
    const warmWeight = 1 - sat * 0.45;
    const r = rgb[i] * (1 - warmWeight) + peak * rScale * warmWeight;
    const g = rgb[i + 1] * (1 - warmWeight) + peak * gScale * warmWeight;
    const b = rgb[i + 2] * (1 - warmWeight) + peak * bScale * warmWeight;
    const boost = glow / Math.max(0.001, level);
    rgb[i] = Math.min(255, Math.round(r * boost));
    rgb[i + 1] = Math.min(255, Math.round(g * boost));
    rgb[i + 2] = Math.min(255, Math.round(b * boost));
  }
}

/**
 * Encode continuous infinite 360° pan or tilt rotation speed (`-1..+1`) to a standard
 * commercial DMX spin channel (0 = stopped, 128–189 = CW slow→fast, 194–255 = CCW slow→fast).
 */
export function encodeSpinByte(spin: number | undefined): number {
  if (spin === undefined || !Number.isFinite(spin) || Math.abs(spin) < 0.005) return 0;
  const mag = Math.min(1, Math.abs(spin));
  if (spin > 0) return Math.round(128 + mag * 61); // 128..189 CW
  return Math.round(194 + mag * 61); // 194..255 CCW
}

export function decodeSpinByte(byte: number): number {
  if (byte >= 128 && byte <= 189) return (byte - 128) / 61;
  if (byte >= 194 && byte <= 255) return -((byte - 194) / 61);
  return 0;
}
