import type { Layer, Colors } from './model';
import { shift } from './harmony';

export type Keyframe = {
  at: number;
  ease: 'hold' | 'linear' | 'smooth';
  level?: number;
  hue?: number;
  travel?: number;
  zoom?: number;
  iris?: number;
  frost?: number;
  phase?: number;
  spread?: number;
};
export type Choreography = { beats: number; loop: boolean; keys: Keyframe[] };
export type ChoreographyValues = Required<Omit<Keyframe, 'at' | 'ease'>>;

const limits: Record<keyof ChoreographyValues, readonly [number, number]> = {
  level: [0, 1],
  hue: [-180, 180],
  travel: [0, 1],
  zoom: [2, 60],
  iris: [0, 1],
  frost: [0, 1],
  phase: [0, 1],
  spread: [0, 1],
};
const properties = Object.keys(limits) as (keyof ChoreographyValues)[];
const allowed = new Set(['at', 'ease', ...properties]);
const within = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && n >= min && n <= max;
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;

export function validateChoreography(v: unknown): asserts v is Choreography {
  if (
    !record(v) ||
    Object.keys(v).some((k) => k !== 'beats' && k !== 'loop' && k !== 'keys') ||
    !within(v.beats, 0.125, 1024) ||
    typeof v.loop !== 'boolean' ||
    !Array.isArray(v.keys) ||
    v.keys.length < 2 ||
    v.keys.length > 32
  )
    throw Error('Choreography needs 0.125–1024 beats, a loop setting and 2–32 keys.');
  let prior = -1;
  for (const k of v.keys) {
    if (
      !record(k) ||
      Object.keys(k).some((p) => !allowed.has(p)) ||
      !within(k.at, 0, v.beats) ||
      k.at <= prior ||
      (k.ease !== 'linear' && k.ease !== 'smooth' && k.ease !== 'hold')
    )
      throw Error('Check choreography key fields, beat order and easing.');
    for (const p of properties) {
      const [lo, hi] = limits[p];
      if (k[p] !== undefined && !within(k[p], lo, hi))
        throw Error('Keyframe ' + p + ' must be ' + lo + '–' + hi + '.');
    }
    prior = k.at;
  }
  if (v.keys[0].at !== 0 || prior !== v.beats)
    throw Error('Start choreography on beat 0 and end on the phrase length.');
}

// A recalled look starts at beat zero, regardless of the track position.
// Snap representational noise at beat boundaries, including fractional loops.
function position(c: Choreography, beat: number) {
  if (!Number.isFinite(beat) || beat <= 0) return 0;
  // Age may already have lost precision subtracting two track times near the
  // end of a 24-hour show. A 1e-10-beat floor covers that error up to 240 BPM.
  const tolerance = Math.max(1e-10, Number.EPSILON * 8 * beat);
  if (!c.loop && beat >= c.beats) return c.beats;
  const at = c.loop ? beat % c.beats : beat;
  if (c.loop && c.beats - at <= tolerance) return 0;
  for (const key of c.keys) if (Math.abs(at - key.at) <= tolerance) return key.at;
  return at;
}
function atPosition(layer: Layer, at: number): ChoreographyValues {
  // Intensity is a gain, tint an offset. Other properties are absolute.
  const base: ChoreographyValues = {
    level: 1,
    hue: 0,
    travel: layer.travel ?? 0.65,
    zoom: layer.zoom ?? 12,
    iris: layer.iris ?? 1,
    frost: layer.frost ?? 0,
    spread: layer.spread,
    phase: layer.phase ?? 0.55,
  };
  const keys = layer.choreography?.keys;
  if (!keys) return base;
  let i = 0;
  while (i + 1 < keys.length && keys[i + 1].at <= at + Number.EPSILON * 8 * Math.max(1, at)) i++;
  const a = keys[i],
    b = keys[i + 1] ?? a;
  const t = b === a || a.ease === 'hold' ? 0 : Math.max(0, (at - a.at) / (b.at - a.at));
  const mix = a.ease === 'smooth' ? t * t * (3 - 2 * t) : t;
  for (const p of properties) {
    const from = a[p] ?? base[p],
      to = b[p] ?? base[p];
    base[p] = from + (to - from) * mix;
  }
  return base;
}
export function sampleChoreography(layer: Layer, beat: number): ChoreographyValues {
  return atPosition(layer, layer.choreography ? position(layer.choreography, beat) : 0);
}

// One sample per layer, before preparing pixel tables or walking fixtures.
// Keep positional authority while the intensity multiplier is zero, so a
// fixture can move in the dark. An unkeyed lens retains its fixture default.
export function resolveChoreography(source: Layer, beat: number) {
  const c = source.choreography!;
  const at = position(c, beat);
  const { level, hue, travel, zoom, iris, frost, spread, phase } = atPosition(source, at);
  const turns = (at / c.beats) * (source.speed === 0 ? 0 : Math.max(1, Math.round(source.speed)));
  const layer: Layer = { ...source, travel, spread, phase };
  if (c.keys.some((k) => k.zoom !== undefined)) layer.zoom = zoom;
  // Unkeyed optics must not override fixture defaults or a lower layer's look.
  if (c.keys.some((k) => k.iris !== undefined)) layer.iris = iris;
  if (c.keys.some((k) => k.frost !== undefined)) layer.frost = frost;
  if (hue) layer.colors = source.colors.map((c) => shift(c, hue)) as Colors;
  return { layer, level, turns, progress: at / c.beats };
}
