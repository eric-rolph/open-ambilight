import type { AudioAnalysisFrame } from '../types';
import { hexToRgb, hsvToRgb } from '../engine/math';
import { rgbToHsv } from '../driver/postProcess';
import type { LedCoord2D } from '../engine/stageDesigner';
import { clamp, type Layer } from './model';

const tau = Math.PI * 2;
const fract = (x: number) => x - Math.floor(x);
const bell = (d: number, width: number) => Math.exp(-((d / width) ** 2));
const wave = (turns: number) => 0.5 + 0.5 * Math.cos(tau * turns);
const slot = (u: number) => 3 * Math.round(clamp(u) * (samples - 1));
export const samples = 512;

const projections = {
  rainbow: 'ribbon',
  aurora: 'veil',
  tunnel: 'radius',
  fan: 'fan',
  cascade: 'diagonal',
  mirror: 'mirror',
  vortex: 'spiral',
  constellation: 'stars',
  impact: 'radius',
} as const;

export type Field = 'stage' | (typeof projections)[keyof typeof projections];
export function effectField(effect: Layer['effect']): Field | undefined {
  return Object.hasOwn(projections, effect) ? projections[effect as keyof typeof projections] : undefined;
}
export function localEffect(effect: Layer['effect']) {
  return ['pixels', 'pulse', 'spark', 'concert', 'radial', 'sound', 'marquee', 'tracer'].includes(effect);
}
export type Maps = Record<Field, Uint16Array>;
export interface Motion {
  /** Whole revolutions since the start of a keyframed figure. */
  turns?: number;
  field: Field;
  fan?: { pan: number; tilt: number };
}

// Compute coordinates once, independently of wiring order. A strip desk uses its full
// length, even on a tiny plot. A venue shares one center, horizon and vanishing point.
export function project(points: LedCoord2D[], stripDesk: boolean, single: boolean): Maps {
  const n = points.length;
  const maps: Maps = {
    stage: new Uint16Array(n),
    ribbon: new Uint16Array(n),
    veil: new Uint16Array(n),
    radius: new Uint16Array(n),
    fan: new Uint16Array(n),
    diagonal: new Uint16Array(n),
    mirror: new Uint16Array(n),
    spiral: new Uint16Array(n),
    stars: new Uint16Array(n),
  };
  const linear = stripDesk && n > 1;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const x = linear ? i / (n - 1) : p.x;
    const y = linear && single ? 0.5 : p.y;
    const dx = x - 0.5,
      dy = y - 0.5;
    const radius = linear ? Math.abs(2 * dx) : Math.hypot(dx, dy) * Math.SQRT2;
    const turn = linear
      ? (dx < 0 ? 0.5 : 0) + radius * (0.62 + 0.45 * radius) + dy * 0.4
      : Math.atan2(dy, dx) / tau + 1.35 * radius;
    maps.stage[i] = slot(p.x * 0.88 + p.y * 0.12);
    maps.ribbon[i] = slot(linear && single ? x : x * 0.84 + y * 0.16);
    maps.veil[i] = slot(0.1 + 0.8 * x + 0.09 * Math.sin(11 * x + 3.2 * y) + 0.12 * dy);
    maps.radius[i] = slot(radius);
    maps.fan[i] = slot(linear ? x : 0.5 + Math.atan2(dx, 1.04 - y) / Math.PI);
    maps.diagonal[i] = slot(linear && single ? x : (y + x * 0.65) / 1.65);
    maps.mirror[i] = slot(linear ? x : 0.5 + dx * (0.82 + 0.18 * Math.cos(y * tau * 2)));
    maps.spiral[i] = slot(fract(turn));
    // Stable phases avoid frame-random flicker. Even a short rail gets well-spaced stars.
    const seed = linear
      ? i * 0.61803399 + dy
      : Math.floor(x * 8191) * 0.75487767 + Math.floor(y * 8191) * 0.56984029;
    maps.stars[i] = slot(fract(seed));
  }
  return maps;
}

// One smooth lookup table per layer, even for a rig spanning thousands of universes.
// Musical phase bends the travel slightly instead of jumping when tempo estimates drift.
export function motionTable(
  layer: Layer,
  audio: AudioAnalysisFrame,
  time: number,
  age: number,
  lut: Float32Array,
  score?: { turns: number; progress: number },
): Motion | undefined {
  const { effect, speed, spread } = layer;
  const field = effectField(effect);
  if (!field) return;
  const row: Motion = { field };
  // Choreographed layers complete whole cycles. Keep the original free-running
  // periods for unscored looks. Audio still modulates the intensity.
  const turns = score?.turns;
  const colors = layer.colors.map(hexToRgb);
  const response = audio.active && layer.signal !== 'off' ? layer.amount : 0;
  const beat = Math.sin(tau * (audio.beatPhase ?? 0)) * response;
  const air = (audio.treble * 0.75 + audio.hihatOnset * 0.25) * response;
  const kick = audio.kickOnset * response;
  const build = audio.buildTension * response;
  const t = ((time + beat * 0.045 + kick * 0.024) * speed) / (1 + Math.max(0, speed - 1) * 0.24);
  const rise = wave((turns ?? t * 0.18) + 0.5 + build * 0.13);
  if (effect === 'fan') {
    // Give each side a mirrored azimuth. Both sides lift together on the rise.
    row.fan = {
      pan: layer.level * (8 + 30 * spread) * (0.24 + 0.76 * rise + 0.1 * build),
      tilt: layer.level * (3 + 7 * spread) * (2 * rise - 1 + 0.28 * build),
    };
  }
  const [anchor, saturation, value] = rgbToHsv(...colors[0]);
  const fanTint = effect === 'fan' ? 0.16 * Math.sin(turns === undefined ? 1.6 * t : tau * turns) : 0;
  const lead = effect === 'mirror' ? wave(turns === undefined ? 0.32 * t : 2 * turns) : 0;
  const envelopeLeft = effect === 'mirror' ? wave(turns ?? 0.16 * t) : 0;
  for (let i = 0; i < samples; i++) {
    const u = i / (samples - 1);
    let pigment = 0,
      light = 0;
    switch (effect) {
      case 'rainbow': {
        const hue = anchor + u * (1 + 0.7 * spread + 0.12 * build + 0.06 * air) - (turns ?? 0.135 * t);
        const ribbon = wave(u * 2 - (turns === undefined ? t * 0.34 : 2 * turns));
        const rgb = hsvToRgb(hue, Math.max(0.86, saturation), value * (0.78 + 0.22 * ribbon));
        lut[3 * i] = rgb[0];
        lut[3 * i + 1] = rgb[1];
        lut[3 * i + 2] = rgb[2];
        continue;
      }
      case 'aurora': {
        const fold = Math.sin(tau * u * 1.7 + (turns === undefined ? t * 0.67 : tau * turns));
        const silk = wave(u * (1.3 + spread) - (turns ?? 0.13 * t) + fold * 0.15);
        const veil = wave(
          u * 3.45 + (turns === undefined ? 0.19 * t : 2 * turns) - fold * 0.16 + 0.09 * audio.mid * response,
        );
        pigment = 0.55 * wave(1.35 * u + (turns ?? 0.085 * t)) + 0.45 * veil;
        light = 0.13 + 0.49 * silk + 0.38 * veil ** 3;
        break;
      }
      case 'tunnel': {
        const phase = u * (1.9 + spread * 2.5) - (turns === undefined ? 0.61 * t : 2 * turns);
        const ridge = wave(phase);
        const rim = wave(phase - 0.22);
        pigment = wave(phase * (turns === undefined ? 0.48 : 0.5) - u * 0.28);
        light = 0.065 + 0.78 * ridge ** 4 + (0.19 + 0.14 * kick) * rim ** 6;
        break;
      }
      case 'fan': {
        const side = Math.abs(2 * u - 1);
        const bars = wave(side * (2.65 + 1.4 * spread - 1.22 * rise) - rise * 0.34);
        pigment = clamp(0.09 + side * 0.82 + fanTint);
        light = 0.1 + 0.77 * bars ** 2 + 0.13 * rise;
        break;
      }
      case 'cascade': {
        // The narrow leading edge and trailing gradient move down and across the plot.
        const distance = fract((turns ?? 0.71 * t) - u * (1.6 + 1.45 * spread) + 0.5) - 0.5;
        const tail = bell(distance, distance < 0 ? 0.054 : 0.17 + 0.1 * spread);
        pigment = clamp(1 - Math.abs(distance) * 3.9);
        light = 0.045 + 0.955 * tail;
        break;
      }
      case 'mirror': {
        const left = u < 0.5;
        const distance = Math.abs(2 * u - 1);
        const call = left ? lead : 1 - lead;
        const envelope = left ? envelopeLeft : 1 - envelopeLeft;
        const echo = bell(distance - call, 0.12 + spread * 0.23);
        pigment = left ? 0.38 * distance : 1 - 0.38 * distance;
        light = 0.05 + (0.32 + 0.63 * envelope) * echo;
        break;
      }
      case 'vortex': {
        // Integer arm count keeps both ends of the polar seam identical.
        const angle = u - (turns ?? 0.21 * t);
        const arm = wave(3 * angle + Math.sin(tau * angle) * 0.16);
        pigment = wave(angle);
        light = 0.075 + 0.925 * arm ** (1.6 + 3.8 * (1 - spread));
        break;
      }
      case 'constellation': {
        const seed = fract(67.13 * u);
        const twinkle = wave(
          u + (turns === undefined ? (0.24 + seed * 0.19) * t : turns * (1 + Math.floor(seed * 3))),
        );
        pigment = fract(13.3 * u + seed);
        light = 0.022 + (0.54 + 0.43 * air) * twinkle ** (25 - 14 * spread - 4 * air);
        break;
      }
      case 'impact': {
        // One traveling wave per cue. Its tail blends into low-energy kick ripples.
        const progress = score
          ? clamp(score.progress * Math.max(1, layer.choreography!.beats / 2))
          : clamp(age);
        const radius = progress * (1.35 - 0.27 * progress);
        const delta = u - radius;
        const crest = bell(delta, (delta < 0 ? 0.14 : 0.065) + spread * 0.07);
        const front = crest * clamp((1 - progress) * 4);
        const ripples = wave(u * (1.5 + spread) - (turns ?? 0.49 * t));
        pigment = clamp(0.16 + 0.31 * ripples + 0.57 * front);
        light = 0.045 + (0.17 + 0.39 * kick) * ripples ** 3 + 0.95 * front;
        break;
      }
    }
    const at = pigment < 0.5 ? 0 : 1;
    const alpha = pigment * 2 - at;
    light = clamp(light);
    for (let k = 0; k < 3; k++) {
      lut[i * 3 + k] = light * (colors[at][k] * (1 - alpha) + colors[at + 1][k] * alpha);
    }
  }
  return row;
}
