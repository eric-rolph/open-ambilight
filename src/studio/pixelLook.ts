import type { AudioAnalysisFrame, StageGroupRole } from '../types';
import { groups, roles } from './stageGroups';
import type { Colors, Cue, Fixture } from './model';
import { arcColors, arcPalettes, type ArcPalette } from './arcLook';

export const patterns = {
  silk: 'Silk', chevrons: 'Chevrons', orbit: 'Orbit', blades: 'Blades', ripple: 'Ripple', facets: 'Facets',
};
export type PixelPattern = keyof typeof patterns;
export type PixelKind = 'matrix' | 'strip';
export type PixelBank = `${PixelKind}-${StageGroupRole}`;
export type PixelTarget = PixelKind | PixelBank;
export type PixelFeed = PixelBank | 'layers';
export const pixelKinds: PixelKind[] = ['matrix', 'strip'];
export const pixelTargets: PixelTarget[] = [...pixelKinds, ...pixelKinds.flatMap(kind =>
  roles.map(role => `${kind}-${role}` as const))];
export function isPixelTarget(value: unknown): value is PixelTarget {
  return pixelTargets.includes(value as PixelTarget);
}
export function pixelKind(target: PixelTarget): PixelKind {
  return target.startsWith('matrix') ? 'matrix' : 'strip';
}
export function isPixelBank(value: unknown): value is PixelBank {
  return isPixelTarget(value) && value !== pixelKind(value);
}
export function physicalBank(f: Fixture): PixelBank | undefined {
  return f.kind === 'matrix' || f.kind === 'strip' ? `${f.kind}-${f.group}` : undefined;
}
// A transferred fixture can sample a different canvas from its physical
// type. Its real patch, geometry, emitter order and group faders stay local.
export function pixelInput(f: Fixture): PixelBank | undefined {
  return f.pixelFeed === 'layers' ? undefined : f.pixelFeed ?? physicalBank(f);
}
export function pixelTitle(target: PixelTarget) {
  const [kind, group] = target.split('-');
  return group ? groups[group as StageGroupRole] + (kind === 'matrix' ? ' panels' : ' strips')
    : kind === 'matrix' ? 'Matrix wall' : 'All strips';
}
export function feedName(bank: PixelFeed) {
  if (bank === 'layers') return 'Layers only';
  if (bank === 'matrix-center') return 'Center wall';
  return pixelTitle(bank);
}
export type PixelLook = {
  target: PixelTarget;
  pattern: PixelPattern;
  /** Source follows the cue's arc or its enabled color layers. */
  palette: ArcPalette;
  level: number;
  speed: number;
  detail: number;
  response: number;
};
export const pixelLabels = {
  target: 'Surface', pattern: 'Pattern', palette: 'Colors', level: 'Level',
  speed: 'Speed', detail: 'Detail', response: 'Music response',
};
export const pixelDefaults: PixelLook = {
  target: 'matrix', pattern: 'silk', palette: 'source', level: 75, speed: 75, detail: 4, response: 50,
};
export const pixelRanges = { level: [0, 100], speed: [-200, 200], detail: [1, 8], response: [0, 100] } as const;

export function validatePixelLook(value: unknown): asserts value is PixelLook {
  const p = value as PixelLook;
  if (!p || typeof p !== 'object' || Array.isArray(p) ||
      Object.keys(p).some(k => !Object.hasOwn(pixelLabels, k)) ||
      !Object.keys(pixelLabels).every(k => Object.hasOwn(p, k)) ||
      !isPixelTarget(p.target) ||
      typeof p.pattern !== 'string' || !Object.hasOwn(patterns, p.pattern) ||
      typeof p.palette !== 'string' || !Object.hasOwn(arcPalettes, p.palette))
    throw Error('Choose a pixel surface, pattern and palette.');
  for (const k of Object.keys(pixelRanges) as (keyof typeof pixelRanges)[]) {
    const [lo, hi] = pixelRanges[k];
    if (!Number.isInteger(p[k]) || p[k] < lo || p[k] > hi)
      throw Error(`Pixel ${k} must be a whole number from ${lo} to ${hi}.`);
  }
}

export function validatePixelTracks(cue: Cue) {
  if (cue.pixels !== undefined) validatePixelLook(cue.pixels);
  if (cue.pixelTracks === undefined) return;
  if (!cue.pixels || !Array.isArray(cue.pixelTracks) || !cue.pixelTracks.length ||
      cue.pixelTracks.length >= pixelTargets.length) throw Error('Check the additional pixel tracks.');
  const seen = new Set([cue.pixels.target]);
  for (const p of cue.pixelTracks) {
    validatePixelLook(p);
    if (seen.has(p.target)) throw Error('Use one pixel look per surface.');
    seen.add(p.target);
  }
}

export function pixelLooks(cue?: Cue) {
  return cue?.pixels ? [cue.pixels, ...cue.pixelTracks ?? []] : [];
}
export function pixelOn(cue: Cue, target: PixelTarget) {
  return cue.pixels?.target === target ? cue.pixels : cue.pixelTracks?.find(p => p.target === target);
}
export function hasMatrix(cue?: Cue) {
  return !!cue?.pixels && (pixelKind(cue.pixels.target) === 'matrix' ||
    !!cue.pixelTracks?.some(p => pixelKind(p.target) === 'matrix'));
}
export function setPixelTrack(cue: Cue, target: PixelTarget, value?: PixelLook) {
  const tracks = pixelLooks(cue).filter(p => p.target !== target);
  if (value) tracks.push(value);
  tracks.sort((a,b) => pixelTargets.indexOf(a.target) - pixelTargets.indexOf(b.target));
  if (tracks.length) cue.pixels = tracks[0];
  else delete cue.pixels;
  if (tracks.length > 1) cue.pixelTracks = tracks.slice(1);
  else delete cue.pixelTracks;
}

export function pixelColors(cue: Cue, p: PixelLook): Colors {
  const fixed = arcColors(p.palette === 'source' ? (cue.arc?.palette ?? 'source') : p.palette);
  if (fixed) return fixed;
  const layers = cue.layers.filter(l => l.enabled && l.level && !l.liveOverlay && l.blend !== 'multiply');
  const source = layers.find(l => l.target === 'center') ?? layers[0];
  return source?.colors ?? ['#000000', '#000000', '#000000'];
}

export function pixelBrush(cue: Cue, p: PixelLook, clock: number, audio: AudioAnalysisFrame) {
  const inks = pixelColors(cue, p).map(color => parseInt(color.slice(1), 16));
  const pulse = p.response / 100;
  const bass = pulse * audio.bass, hit = pulse * audio.kickOnset;
  return {
    p, phase: clock * p.speed / 400,
    level: p.level * (.85 + .15 * (1 - pulse) + .18 * bass + .22 * hit) / 100,
    bass, hit, air: pulse * audio.treble, inks,
    rainbow: p.palette === 'rainbow' || (p.palette === 'source' && cue.arc?.palette === 'rainbow'),
  };
}
export type PixelBrush = ReturnType<typeof pixelBrush>;

export type PixelMap = { xy: Float32Array; footprint: number };
// Map the assembled surface, not each tile. The point list already accounts
// for rotation, wiring order, and any supplied per-emitter projection.
export function pixelMaps(fixtures: Fixture[], target: PixelTarget,
  coordinates: (fixture: Fixture) => readonly { x: number; y: number }[]) {
  const parts = fixtures.filter(f => {
    const bank = pixelInput(f);
    return bank && (target === bank || target === pixelKind(bank));
  })
    .map(f => ({ f, points: coordinates(f) }));
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity, count = 0;
  for (const { points } of parts) {
    count += points.length;
    for (const pt of points) {
      left = Math.min(left, pt.x);
      right = Math.max(right, pt.x);
      top = Math.min(top, pt.y);
      bottom = Math.max(bottom, pt.y);
    }
  }
  const width = right - left, height = bottom - top;
  const out = new Map<string, PixelMap>();
  for (const { f, points } of parts) {
    const xy = new Float32Array(2 * points.length);
    for (const [i, pt] of points.entries()) {
      xy[2 * i] = width > .00001 ? 2 * (pt.x - left) / width - 1 : 0;
      xy[2 * i + 1] = height > .00001 ? (pt.y - top) / height - .5 : 0;
    }
    const footprint = f.kind === 'strip' ? 1 / count : Math.sqrt(2 / count);
    out.set(f.id, { xy, footprint });
  }
  return out;
}

const tau = 2 * Math.PI;
const fract = (x: number) => x - Math.floor(x);
const ridge = (x: number) => Math.abs(fract(x + .5) - .5);
const sat = (x: number) => Math.max(0, Math.min(1, x));
function beam(d: number, width: number) {
  const q = d / width;
  return 1 / (1 + q * q);
}

// One evaluator for the preset thumbnails, design rehearsal and output
// player. Widen thin ridges at low resolutions to avoid strobed aliasing.
export function paintPixels(out: Uint8Array, { xy, footprint }: PixelMap, b: PixelBrush) {
  const { phase: t, level, bass, air, hit, inks, p } = b;
  const [a, m, h] = inks;
  const k = 1.2 + p.detail * .55, spin = tau * t;
  const width = Math.min(.24, .048 + .023 * bass + .035 * hit + k * footprint * .54);
  const cos = Math.cos(spin * .25), sin = Math.sin(spin * .25);
  const rainbow = b.rainbow;
  for (let i = 0, j = 0; i < xy.length; i += 2, j += 3) {
    const x = xy[i], y = xy[i + 1], u = Math.abs(x);
    let core: number, fill: number, hue: number;
    switch (p.pattern) {
      case 'silk': {
        const w = y - .18 * Math.sin(k * x + spin) - .065 * Math.sin(9 * x - spin * 2);
        const d = w * (k + .7) + .16 * Math.sin(4 * x + spin);
        core = beam(ridge(d), width) * beam(w, .24 + bass * .1);
        fill = beam(w + .18 * Math.sin(k * x - spin), .055 + footprint);
        hue = x * .38 + t * .25;
        break;
      }
      case 'chevrons': {
        const d = (u + .62 * Math.abs(y) + .16 * y) * k - t;
        core = beam(ridge(d), width);
        fill = beam(ridge(d - .22), width * .46) * .72 + .24 * beam(ridge(d + .13), width * 2);
        hue = (u - y) * .65 - t * .25;
        break;
      }
      case 'orbit': {
        const radius = Math.sqrt(x*x + y*y);
        const q = Math.atan2(y, x) / tau;
        const d = q * p.detail - t + k * radius * .56;
        core = beam(ridge(d), width) * sat(radius * 8);
        fill = beam(ridge(radius * k - t * .5), width) * (.6 + .4 * Math.cos(d * tau));
        hue = q * 2 + t * .25 + radius;
        break;
      }
      case 'blades': {
        const d = k * (u * cos + y * sin) - t;
        const e = k * (u * sin - y * cos) + t * .5;
        core = beam(ridge(d), width) * (.64 + .36 * Math.cos(e * Math.PI));
        fill = beam(ridge(e), width * .64);
        hue = u * .7 + y * .45 + t * .5;
        break;
      }
      case 'ripple': {
        const radius = Math.sqrt(x*x + y*y);
        const d = radius * k - t - bass * .12;
        core = beam(ridge(d), width);
        fill = beam(ridge(d - .19), width * .56) + beam(radius, .18) * hit;
        hue = radius * .6 - t * .25;
        break;
      }
      case 'facets': {
        const v = k * (x + y), w = k * (x - y);
        const q = Math.floor(v) * .31 + Math.floor(w) * .17;
        const distance = Math.max(ridge(v - .5), ridge(w - .5));
        core = beam(ridge(q - t), .17 + .04 * air) * sat((.5 - distance) * 12);
        fill = beam(distance - .42, width * .4) * (.5 + .5 * Math.cos((q + t) * tau));
        hue = q - .24 * t;
        break;
      }
    }
    const white = sat(core * fill * 1.8 + hit * .24 * core);
    const tint = .5 + .5 * Math.sin(tau * hue);
    const low = (.026 + core * (1 - tint) + fill * .12) * level;
    const mid = (.012 + core * tint + fill * .84) * level;
    const high = white * level;
    for (let lane = 0; lane < 3; lane++) {
      const shift = 16 - lane * 8;
      let value = ((a >> shift) & 255) * low + ((m >> shift) & 255) * mid + ((h >> shift) & 255) * high;
      if (rainbow) value = (low + mid) * (135 + 120 * Math.cos(tau * (hue - lane / 3))) + high * 185;
      out[j + lane] = Math.min(255, Math.round(value));
    }
  }
}
