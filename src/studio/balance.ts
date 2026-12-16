import type { StageGroupRole } from '../types';
import type { Fixture } from './model';
import type { TrackedLook } from './tracking';

export type BalanceZone =
  'all' | StageGroupRole | 'heads' | 'pixels' | 'moving' | 'spots' | 'matrix' | 'strip' | 'other';
export type BalanceGrade = { gain: number; saturation: number; hue: number };
export type CueBalance = Partial<Record<BalanceZone, BalanceGrade>>;

export const balanceZones: Record<BalanceZone, string> = {
  all: 'All fixtures',
  truss: 'Overhead',
  wings: 'Side towers',
  center: 'Center stage',
  floor: 'Footlights',
  rim: 'Backline',
  ambient: 'Ambient',
  heads: 'All heads and spots',
  moving: 'Moving heads',
  spots: 'Static spots',
  pixels: 'All pixel fixtures',
  matrix: 'Matrices',
  strip: 'Strips and battens',
  other: 'Other pixel fixtures',
};
export const neutralGrade: BalanceGrade = Object.freeze({ gain: 1, saturation: 1, hue: 0 });

function subtype(f: Fixture) {
  switch (f.kind) {
    case 'moving_head':
      return 'moving';
    case 'spot':
      return 'spots';
    case 'matrix':
      return 'matrix';
    case 'strip':
      return 'strip';
    default:
      return 'other';
  }
}

export function inZone(f: Fixture, z: BalanceZone): boolean {
  const kind = subtype(f);
  return (
    z === 'all' ||
    z === f.group ||
    z === kind ||
    z === (kind === 'moving' || kind === 'spots' ? 'heads' : 'pixels')
  );
}

function fields(value: unknown): string[] {
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    throw Error('Use an object for cue balance and each zone grade.');
  const keys = Reflect.ownKeys(value);
  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !field?.enumerable || !('value' in field))
      throw Error('Use plain data fields for cue balance.');
  }
  return keys as string[];
}

export function validateBalance(value: unknown): void {
  for (const key of fields(value)) {
    if (!Object.hasOwn(balanceZones, key)) throw Error('Choose a known cue balance zone.');
    const grade = (value as CueBalance)[key as BalanceZone]!;
    const keys = fields(grade);
    if (
      keys.length !== 3 ||
      !keys.includes('gain') ||
      !keys.includes('saturation') ||
      !keys.includes('hue') ||
      !Number.isFinite(grade.gain) ||
      grade.gain < 0 ||
      grade.gain > 2 ||
      !Number.isFinite(grade.saturation) ||
      grade.saturation < 0 ||
      grade.saturation > 2 ||
      !Number.isFinite(grade.hue) ||
      grade.hue < -180 ||
      grade.hue > 180
    )
      throw Error('Cue balance needs gain and saturation from 0 to 2 and hue from −180° to 180°.');
  }
}

// One scratch image per fade endpoint, reused across fixtures and playback
// buses. Unchanged images keep the engine's original byte buffer and map.
export class BalanceImage {
  bytes: Uint8Array | Float64Array = new Uint8Array(0);
  indices?: Uint16Array;
  private scratch = new Float64Array(0);

  set(
    f: Fixture,
    pixels: Uint8Array,
    indices: Uint16Array | undefined,
    balance?: CueBalance,
    track?: TrackedLook,
  ) {
    this.bytes = pixels;
    this.indices = indices;
    if (track && track.level === undefined && !track.color && !track.cells?.size) track = undefined;
    if (!balance && !track) return;
    const kind = subtype(f);
    const all = balance?.all ?? neutralGrade;
    const group = balance?.[f.group] ?? neutralGrade;
    const family = (kind === 'moving' || kind === 'spots' ? balance?.heads : balance?.pixels) ?? neutralGrade;
    const type = balance?.[kind] ?? neutralGrade;
    const gain = all.gain * group.gain * family.gain * type.gain;
    const saturation = all.saturation * group.saturation * family.saturation * type.saturation;
    const hue = ((all.hue + group.hue + family.hue + type.hue) % 360) / 60;
    if (!track && gain === 1 && saturation === 1 && !hue) return;

    // A single-layer video wall can reuse its 512-entry spatial lookup
    // table. For a small fixture, visit only the samples it actually uses.
    const indexed = indices && !track?.cells?.size && pixels.length < f.ledCount * 3;
    const size = indexed ? pixels.length : f.ledCount * 3;
    if (this.scratch.length < size) this.scratch = new Float64Array(size);
    this.bytes = this.scratch;
    if (!indexed) this.indices = undefined;
    gradePixels(
      this.scratch,
      pixels,
      size,
      indexed ? undefined : indices,
      gain,
      saturation,
      hue < 0 ? hue + 6 : hue,
    );
    if (track) applyTracking(this.scratch, size, track);
  }
}

// A stored dimmer owns the peak of each emitter. A stored color owns only
// the ratios, so an unlit pixel stays dark under a color change. Operate on
// this endpoint's private image, never the layer LUT shared by other fixtures.
export function applyTracking(rgb: Float64Array, size: number, track: TrackedLook, levelGain = 1) {
  // Resolve a cell from the original graded pixel. In particular, a cell can
  // come up in its original hue even when the parent dimmer is parked at zero.
  if (track.cells?.size) {
    const parent = { level: track.level, color: track.color };
    let start = 0;
    for (const n of [...track.cells.keys()].sort((a, b) => a - b)) {
      const at = (n - 1) * 3;
      if (at >= size) break;
      if (at > start) applyTracking(rgb.subarray(start, at), at - start, parent, levelGain);
      applyTracking(rgb.subarray(at, at + 3), 3, { ...parent, ...track.cells.get(n) }, levelGain);
      start = at + 3;
    }
    if (start < size) applyTracking(rgb.subarray(start), size - start, parent, levelGain);
    return;
  }
  // A post-mix manual hold replaces the dimmer, so only its explicit level
  // still needs the group and master gain. Color-only edits keep the existing peak.
  const level = track.level === undefined ? undefined : track.level * 255 * levelGain;
  if (level === 0) return rgb.fill(0, 0, size);
  if (track.color) {
    const hex = Number.parseInt(track.color.slice(1), 16);
    const red = hex >> 16, green = (hex >> 8) & 255, blue = hex & 255;
    const max = Math.max(red, green, blue);
    const r = red / max, g = green / max, b = blue / max;
    for (let i = 0; i < size; i += 3) {
      const peak = level ?? Math.max(rgb[i], rgb[i + 1], rgb[i + 2]);
      rgb[i] = peak * r;
      rgb[i + 1] = peak * g;
      rgb[i + 2] = peak * b;
    }
  } else if (level !== undefined) {
    for (let i = 0; i < size; i += 3) {
      const peak = Math.max(rgb[i], rgb[i + 1], rgb[i + 2]);
      if (!peak) rgb[i] = rgb[i + 1] = rgb[i + 2] = level;
      else {
        rgb[i] = level * (rgb[i] / peak);
        rgb[i + 1] = level * (rgb[i + 1] / peak);
        rgb[i + 2] = level * (rgb[i + 2] / peak);
      }
    }
  }
}

// Rotate around the HSV hexagon in sextants. Scaling chroma while keeping
// the peak fixed avoids darkening primaries and keeps white and black neutral.
// Leave headroom above 255 for subsequent fades, faders and master gain.
function gradePixels(
  out: Float64Array,
  pixels: Uint8Array,
  size: number,
  indices: Uint16Array | undefined,
  gain: number,
  saturation: number,
  hue: number,
) {
  if (gain === 0) return out.fill(0, 0, size);
  if (!indices && !hue && saturation === 1) {
    for (let j = 0; j < size; j++) out[j] = pixels[j] * gain;
    return;
  }
  for (let j = 0, i = 0; j < size; j += 3, i++) {
    const at = indices ? indices[i] : j;
    const r = pixels[at],
      g = pixels[at + 1],
      b = pixels[at + 2];
    const peak = Math.max(r, g, b);
    const span = peak - Math.min(r, g, b);
    const high = peak * gain;
    if (!span || !saturation) {
      out[j] = out[j + 1] = out[j + 2] = high;
      continue;
    }
    const chroma = Math.min(peak, span * saturation) * gain;
    if (!hue) {
      const scale = chroma / span;
      out[j] = high - (peak - r) * scale;
      out[j + 1] = high - (peak - g) * scale;
      out[j + 2] = high - (peak - b) * scale;
      continue;
    }
    let h = (peak === r ? (g - b) / span : peak === g ? 2 + (b - r) / span : 4 + (r - g) / span) + hue;
    if (h < 0) h += 6;
    if (h >= 6) h -= 6;
    const sector = Math.floor(h);
    const low = high - chroma;
    const middle = sector & 1 ? high - (h - sector) * chroma : low + (h - sector) * chroma;
    out[j] = sector === 0 || sector === 5 ? high : sector === 2 || sector === 3 ? low : middle;
    out[j + 1] = sector === 1 || sector === 2 ? high : sector === 4 || sector === 5 ? low : middle;
    out[j + 2] = sector === 3 || sector === 4 ? high : sector === 0 || sector === 1 ? low : middle;
  }
}
