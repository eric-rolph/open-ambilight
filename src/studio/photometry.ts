import type { Aim } from './heads';
import type { Fixture } from './model';

/** Open-white centre readings, all at the same throw. Beam and field are
 * full included angles through the 50% and 10% intensity points respectively. */
export interface PhotometricSample {
  zoom: number;
  field: number;
  lux: number;
  half?: number;
}
export interface Photometry {
  mode: string;
  source: string;
  distance: number;
  samples: PhotometricSample[];
}

const inRange = (n: unknown, a: number, b: number): n is number => typeof n === 'number' && n >= a && n <= b;
const validText = (s: unknown, length: number) =>
  typeof s === 'string' && s.length <= length && !!s.trim() && !/[\x00-\x1f]/.test(s);
const shape = (v: unknown, keys: string[]) =>
  v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(v)) &&
  Object.keys(v).every((k) => keys.includes(k));
const rad = Math.PI / 180;
export const maxReadings = 24;

export function photometryIssue(value: unknown): string | undefined {
  const p = value as Photometry;
  if (!shape(value, ['mode', 'source', 'distance', 'samples']) || !validText(p.mode, 1024))
    return 'Check the photometry mode and fields.';
  if (!validText(p.source, 160)) return 'Name the photometric measurement source and lens.';
  if (!inRange(p.distance, 0.1, 1000)) return 'Use a measurement distance of 0.1–1,000 m.';
  if (!Array.isArray(p.samples) || !p.samples.length || p.samples.length > maxReadings)
    return 'Use one to ' + maxReadings + ' photometric readings.';
  let last = 0;
  for (const sample of p.samples) {
    if (
      !shape(sample, ['zoom', 'field', 'lux', 'half']) ||
      !inRange(sample.zoom, 0.1, 120) ||
      sample.zoom <= last
    )
      return 'Enter increasing beam angles from 0.1° to 120°.';
    if (!inRange(sample.field, 0.1, 140) || sample.field < sample.zoom + 0.01)
      return 'Field must be at least 0.01° wider than beam, up to 140°.';
    if (!inRange(sample.lux, 0.001, 1e8) || sample.lux * p.distance ** 2 > 1e10)
      return 'Check positive full-level lux, distance and units.';
    if (sample.half !== undefined && !inRange(sample.half, 0, sample.lux))
      return 'The half-level reading must fall between zero and full lux.';
    last = sample.zoom;
  }
}

export function photometryMode(f: Fixture) {
  const p = f.personality;
  if (!p) return [f.kind, f.profile, f.ledCount].join('/');
  return p.catalog ?? JSON.stringify([f.kind, p.manufacturer, p.name, p.mode, p.cells, p.channels.length]);
}

export function activePhotometry(f: Fixture) {
  return f.photometry &&
    (f.kind === 'moving_head' || f.kind === 'spot') &&
    f.ledCount === 1 &&
    f.photometry.mode === photometryMode(f)
    ? f.photometry
    : undefined;
}

/** Ayrton Rivale Profile S specification sheet, Stage mode, p. 9. The
 * manufacturer gives centre readings and nominal openings only. */
export function referencePhotometry(f: Fixture): Photometry | undefined {
  const mode = photometryMode(f);
  if (!['rivale-42', 'rivale-65'].includes(mode)) return;
  return {
    mode,
    source: 'Ayrton Rivale Profile S · Stage p. 9 · nominal beam, field estimated at 1.25×',
    distance: 10,
    samples: [
      { zoom: 4, field: 5, lux: 27625 },
      { zoom: 20, field: 25, lux: 3852 },
      { zoom: 52, field: 65, lux: 434 },
    ],
  };
}

/** Interpolate each measured illuminance independently. The two dimmer
 * segments are monotonic, with no invented overshoot or black leakage. */
function profile(p: Photometry, zoom: number, level: number) {
  const rows = p.samples;
  if (!inRange(level, 0, 1) || !inRange(zoom, rows[0].zoom, rows[rows.length - 1].zoom)) return;
  const i = rows.findIndex((s) => s.zoom >= zoom);
  const lower = rows[Math.max(0, i - 1)],
    upper = rows[i];
  const t = i ? (zoom - lower.zoom) / (upper.zoom - lower.zoom) : 0;
  const mix = (a: number, b: number) => a + (b - a) * t;
  const field = mix(lower.field, upper.field);
  const full = mix(lower.lux, upper.lux);
  const half = mix(lower.half ?? lower.lux / 2, upper.half ?? upper.lux / 2);
  const lux = level <= 0.5 ? 2 * level * half : half + (level * 2 - 1) * (full - half);
  // Gaussian family constrained at both half angles. No absolute prediction
  // beyond the measured field. A short soft fringe is for display only.
  const exponent = Math.log(Math.LN10 / Math.LN2) / Math.log(field / zoom);
  return { zoom, field, exponent, candela: lux * p.distance ** 2, interpolated: zoom !== upper.zoom };
}
export type BeamProfile = NonNullable<ReturnType<typeof profile>>;
export const referenceCd = 100000; // Exposure reference of 1000 lx at 10 m.
export const beamTangent = (p: BeamProfile) => Math.tan(0.6 * p.field * rad);
export function beamResponse(p: BeamProfile, angle: number) {
  if (angle <= 0) return 1;
  const t = Math.max(0, Math.min(1, ((2 * angle) / p.field - 1) * 5));
  return Math.pow(0.5, Math.pow((2 * angle) / p.zoom, p.exponent)) * (1 - t * t * (3 - 2 * t));
}

/** Estimate open-white incident lux. Distance is the source-to-point slant
 * range. Diameters describe a plane normal to the axis at the point's axial depth. */
export function photometricReading(
  p: Photometry,
  zoom: number,
  distance: number,
  level = 1,
  offAxis = 0,
  incidence = 0,
) {
  if (
    photometryIssue(p) ||
    !inRange(distance, 0.1, 10000) ||
    !inRange(incidence, 0, 90) ||
    !inRange(offAxis, 0, 90)
  )
    return;
  const fit = profile(p, zoom, level);
  if (!fit || offAxis > fit.field / 2) return;
  const candela = fit.candela * beamResponse(fit, offAxis);
  const lux = incidence === 90 ? 0 : (candela * Math.cos(incidence * rad)) / distance ** 2;
  const depth = distance * Math.cos(offAxis * rad);
  return {
    lux,
    candela,
    beamDiameter: 2 * depth * Math.tan((zoom * rad) / 2),
    fieldDiameter: 2 * depth * Math.tan((fit.field * rad) / 2),
    field: fit.field,
    profile: fit,
    interpolated: fit.interpolated,
    closerThanReference: distance < p.distance,
  };
}

// The active show has already passed validateRig. Keep validation out of
// render loops and use the legacy renderer for unmeasured beam modifiers.
export function stagePhotometry(f: Fixture, aim: Aim, zoom: number, level: number, masked = false) {
  const p = activePhotometry(f);
  if (
    !p ||
    masked ||
    f.accessory?.angle !== undefined ||
    (aim.iris ?? 1) < 1 ||
    aim.frost ||
    (aim.gobo && aim.gobo !== 'open') ||
    aim.prism1 ||
    aim.prism2 ||
    aim.fixedGobo ||
    aim.indexedGobo ||
    aim.secondGobo
  )
    return;
  return profile(p, zoom, level);
}
