import {
  AudioAnalysisFrame,
  ConcertAccentId,
  ConcertPaletteId,
  ConcertPhaserId,
  ConcertRigConfig,
  ConcertWashId,
  MatricksSymmetryId,
  MusicGenreProfile,
  RGB,
} from '../types';
import { clamp01, hexToRgb, hsvToRgb } from './math';
import { rgbToHsv } from '../driver/postProcess';

export interface ConcertPaletteSpec {
  id: ConcertPaletteId;
  name: string;
  primary: string;
  secondary: string;
  accent: string;
}

export const CONCERT_PALETTES: readonly ConcertPaletteSpec[] = [
  { id: 'red_rocks', name: 'Red Rocks Sandstone', primary: '#ff4d1a', secondary: '#25186b', accent: '#ffcf70' },
  { id: 'cyber_laser', name: 'Cyber Laser', primary: '#00f0ff', secondary: '#7c00ff', accent: '#ffffff' },
  { id: 'odesza_gold', name: 'ODESZA Golden Hour', primary: '#ffb326', secondary: '#1449a8', accent: '#ff5c7c' },
  { id: 'bass_temple', name: 'Bass Temple UV', primary: '#39ff14', secondary: '#6b00d7', accent: '#e8ffff' },
  { id: 'blood_tungsten', name: 'Blood & Tungsten', primary: '#ff1224', secondary: '#ffb86b', accent: '#c7d9ff' },
  { id: 'outrun_neon', name: 'Outrun Midnight', primary: '#ff008c', secondary: '#00d9ff', accent: '#ffd43b' },
  { id: 'arctic_beam', name: 'Arctic Beam', primary: '#66d9ff', secondary: '#1d4ed8', accent: '#ffffff' },
  { id: 'molten_solar', name: 'Molten Solar', primary: '#ff2400', secondary: '#ff9500', accent: '#fff5d6' },
  { id: 'emerald_forest', name: 'Emerald Canyon', primary: '#00e676', secondary: '#0b4f4a', accent: '#ffd166' },
  { id: 'royal_velvet', name: 'Royal Velvet', primary: '#9d4edd', secondary: '#f72585', accent: '#ffe5ec' },
  { id: 'acoustic_hearth', name: 'Acoustic Hearth', primary: '#ff9436', secondary: '#7f3314', accent: '#ffe1b5' },
  { id: 'festival_prism', name: 'Festival Prism', primary: '#00f5d4', secondary: '#ff2e93', accent: '#fee440' },
];

export const CONCERT_WASHES: readonly { id: ConcertWashId; name: string }[] = [
  { id: 'canyon_wash', name: 'Canyon Ambient Wash' },
  { id: 'bass_horizon', name: 'Bass Horizon Swell' },
  { id: 'velvet_void', name: 'Velvet Void (High Contrast)' },
  { id: 'liquid_plasma', name: 'Liquid Bass Plasma' },
  { id: 'eq_5band', name: '5-Band Spectrum Wash' },
  { id: 'dual_stage', name: 'Dual L/R Stage Wash' },
  { id: 'ember_glow', name: 'Warm Tungsten Ember' },
  { id: 'spectrum_curtain', name: 'Sweeping Sky Curtains' },
];

export const CONCERT_PHASERS: readonly { id: ConcertPhaserId; name: string }[] = [
  { id: 'squeeze_fanout', name: 'Red Rocks Squeeze & Fan-Out' },
  { id: 'moving_lasers', name: 'Moving-Head DMX Lasers' },
  { id: 'kick_shockwave', name: 'Kick Shockwave Rings' },
  { id: 'bpm_chase', name: 'BPM Escalating Chase (1/4→1/16)' },
  { id: 'bass_clash', name: 'Bass vs. Treble Clash' },
  { id: 'firework_bursts', name: 'Festival Firework Bursts' },
  { id: 'color_bump', name: 'MA3 Stepped Color Bump' },
  { id: 'vocal_ribbons', name: 'Floating Vocal Ribbons' },
];

export const CONCERT_ACCENTS: readonly { id: ConcertAccentId; name: string }[] = [
  { id: 'none', name: 'Clean (No Strobe)' },
  { id: 'blinders', name: 'Audience Blinders' },
  { id: 'hihat_starlight', name: 'Hi-Hat Starlight' },
  { id: 'snare_strobe', name: 'Snare Shutter Strobe' },
  { id: 'rim_flash', name: 'Canyon Rim Flash' },
  { id: 'strip_hop_strobe', name: '5-Strip Hop Strobe' },
  { id: 'prism_kick', name: 'Prism Hue Kick' },
];

export const CONCERT_SYMMETRIES: readonly { id: MatricksSymmetryId; name: string }[] = [
  { id: 'linear', name: 'Linear (1→N)' },
  { id: 'center_wings', name: 'Center Wings (Mirror)' },
  { id: 'dual_wings', name: 'Dual Wings (4-Way)' },
  { id: 'per_strip', name: 'Per-Strip Sync (×5)' },
  { id: 'odd_even_strips', name: 'Odd/Even Strips Flip' },
  { id: 'strip_cascade', name: '5-Strip Waterfall Cascade' },
];

export interface GenreShowProfile {
  id: MusicGenreProfile;
  name: string;
  shortDesc: string;
  palettes: ConcertPaletteId[];
  washes: ConcertWashId[];
  phasers: ConcertPhaserId[];
  accents: ConcertAccentId[];
  symmetries: MatricksSymmetryId[];
  allowDropVacuum: boolean;
  maxAccentGain: number;
}

export const CONCERT_GENRES: readonly GenreShowProfile[] = [
  {
    id: 'auto',
    name: '🧠 Auto Director',
    shortDesc: 'Adapts palettes, energy & symmetries to any Spotify track live',
    palettes: CONCERT_PALETTES.map((p) => p.id),
    washes: CONCERT_WASHES.map((w) => w.id),
    phasers: CONCERT_PHASERS.map((p) => p.id),
    accents: CONCERT_ACCENTS.map((a) => a.id),
    symmetries: CONCERT_SYMMETRIES.map((s) => s.id),
    allowDropVacuum: true,
    maxAccentGain: 1.0,
  },
  {
    id: 'edm_redrocks',
    name: '⛰️ Red Rocks EDM',
    shortDesc: 'Squeeze builds, micro-blackout drops, lasers, blinders & wings',
    palettes: ['red_rocks', 'cyber_laser', 'odesza_gold', 'bass_temple', 'arctic_beam', 'festival_prism'],
    washes: ['velvet_void', 'canyon_wash', 'bass_horizon', 'liquid_plasma', 'eq_5band'],
    phasers: ['squeeze_fanout', 'moving_lasers', 'kick_shockwave', 'bpm_chase', 'bass_clash', 'firework_bursts'],
    accents: ['blinders', 'snare_strobe', 'hihat_starlight', 'strip_hop_strobe', 'rim_flash'],
    symmetries: ['center_wings', 'dual_wings', 'per_strip', 'odd_even_strips', 'strip_cascade'],
    allowDropVacuum: true,
    maxAccentGain: 1.0,
  },
  {
    id: 'house_club',
    name: '🎛️ House / Techno',
    shortDesc: 'Hypnotic 4-on-the-floor chases, strip-hops & clean mono bursts',
    palettes: ['cyber_laser', 'outrun_neon', 'arctic_beam', 'bass_temple', 'royal_velvet'],
    washes: ['velvet_void', 'dual_stage', 'spectrum_curtain', 'eq_5band'],
    phasers: ['bpm_chase', 'color_bump', 'moving_lasers', 'kick_shockwave', 'squeeze_fanout'],
    accents: ['strip_hop_strobe', 'hihat_starlight', 'snare_strobe', 'prism_kick', 'rim_flash'],
    symmetries: ['dual_wings', 'odd_even_strips', 'strip_cascade', 'per_strip', 'center_wings'],
    allowDropVacuum: true,
    maxAccentGain: 0.95,
  },
  {
    id: 'rock_metal',
    name: '🎸 Rock / Metal',
    shortDesc: 'Raw tungsten blinders, crimson & steel, aggressive shutter stomps',
    palettes: ['blood_tungsten', 'molten_solar', 'red_rocks', 'arctic_beam'],
    washes: ['ember_glow', 'velvet_void', 'dual_stage', 'bass_horizon'],
    phasers: ['color_bump', 'bass_clash', 'moving_lasers', 'bpm_chase', 'squeeze_fanout'],
    accents: ['blinders', 'snare_strobe', 'rim_flash', 'strip_hop_strobe'],
    symmetries: ['center_wings', 'odd_even_strips', 'linear', 'per_strip'],
    allowDropVacuum: false,
    maxAccentGain: 1.0,
  },
  {
    id: 'hiphop_trap',
    name: '🎤 Hip-Hop / Trap',
    shortDesc: 'Deep 808 floor booms, moody velvet contrast & sharp snare hits',
    palettes: ['royal_velvet', 'odesza_gold', 'blood_tungsten', 'cyber_laser', 'red_rocks'],
    washes: ['velvet_void', 'bass_horizon', 'dual_stage', 'canyon_wash'],
    phasers: ['kick_shockwave', 'color_bump', 'squeeze_fanout', 'bass_clash', 'bpm_chase'],
    accents: ['rim_flash', 'snare_strobe', 'strip_hop_strobe', 'prism_kick', 'hihat_starlight'],
    symmetries: ['center_wings', 'odd_even_strips', 'strip_cascade', 'per_strip'],
    allowDropVacuum: true,
    maxAccentGain: 0.9,
  },
  {
    id: 'synthwave_pop',
    name: '🌆 Synthwave / Pop',
    shortDesc: 'Outrun magenta/cyan horizons, vocal ribbons & joyful fireworks',
    palettes: ['outrun_neon', 'festival_prism', 'odesza_gold', 'royal_velvet', 'cyber_laser'],
    washes: ['liquid_plasma', 'spectrum_curtain', 'canyon_wash', 'bass_horizon', 'eq_5band'],
    phasers: ['vocal_ribbons', 'firework_bursts', 'kick_shockwave', 'moving_lasers', 'color_bump'],
    accents: ['hihat_starlight', 'prism_kick', 'blinders', 'rim_flash', 'none'],
    symmetries: ['center_wings', 'linear', 'dual_wings', 'strip_cascade', 'per_strip'],
    allowDropVacuum: false,
    maxAccentGain: 0.85,
  },
  {
    id: 'lofi_acoustic',
    name: '🕯️ Lo-Fi / Acoustic',
    shortDesc: 'Warm candlelit washes & silky vocal ribbons—zero harsh strobing',
    palettes: ['acoustic_hearth', 'odesza_gold', 'emerald_forest', 'red_rocks', 'royal_velvet'],
    washes: ['ember_glow', 'canyon_wash', 'liquid_plasma', 'spectrum_curtain'],
    phasers: ['vocal_ribbons', 'kick_shockwave', 'firework_bursts'],
    accents: ['none', 'hihat_starlight'],
    symmetries: ['linear', 'center_wings', 'strip_cascade'],
    allowDropVacuum: false,
    maxAccentGain: 0.35,
  },
];

export const TOTAL_COMBINATIONS =
  CONCERT_PALETTES.length *
  CONCERT_WASHES.length *
  CONCERT_PHASERS.length *
  CONCERT_ACCENTS.length *
  CONCERT_SYMMETRIES.length;

function pickDifferent<T>(pool: readonly T[], current: T, rng: () => number): T {
  if (pool.length <= 1) return pool[0];
  const filtered = pool.filter((item) => item !== current);
  const src = filtered.length > 0 ? filtered : pool;
  return src[Math.floor(rng() * src.length) % src.length];
}

export function getGenreProfile(genre: MusicGenreProfile): GenreShowProfile {
  return CONCERT_GENRES.find((g) => g.id === genre) || CONCERT_GENRES[0];
}

/**
 * Generates a fresh, musically cohesive 5-layer concert look strictly within the selected genre's authentic pool.
 */
export function mutateConcertLook(
  current: ConcertRigConfig,
  rng: () => number = Math.random
): ConcertRigConfig {
  const profile = getGenreProfile(current.genre);
  return {
    ...current,
    palette: pickDifferent(profile.palettes, current.palette, rng),
    wash: pickDifferent(profile.washes, current.wash, rng),
    phaser: pickDifferent(profile.phasers, current.phaser, rng),
    accent: pickDifferent(profile.accents, current.accent, rng),
    symmetry: pickDifferent(profile.symmetries, current.symmetry, rng),
  };
}

/**
 * Applies GrandMA3-style MAtricks spatial symmetry & multi-strip transforms to a rendered canvas.
 */
export function applyMatricksSymmetry(
  source: RGB[],
  symmetry: MatricksSymmetryId,
  stripSegments?: number[],
  beatCount = 0
): RGB[] {
  const n = source.length;
  if (n <= 1 || symmetry === 'linear') return source;

  const out: RGB[] = new Array(n);

  if (symmetry === 'center_wings') {
    const half = Math.max(1, Math.floor(n / 2));
    for (let i = 0; i < n; i++) {
      const dist = i < half ? half - 1 - i : i - half;
      const srcIdx = Math.min(n - 1, Math.floor((dist / Math.max(1, half)) * n));
      out[i] = source[srcIdx];
    }
    return out;
  }

  if (symmetry === 'dual_wings') {
    const q = Math.max(1, Math.floor(n / 4));
    for (let i = 0; i < n; i++) {
      const block = Math.floor(i / q);
      const local = i % q;
      const folded = block % 2 === 0 ? local : q - 1 - local;
      const srcIdx = Math.min(n - 1, Math.floor((folded / Math.max(1, q)) * n));
      out[i] = source[srcIdx];
    }
    return out;
  }

  // Multi-strip MAtricks (perfect for 5x24 or any heterogeneous daisy chain!)
  const segs =
    stripSegments && stripSegments.length > 0 && stripSegments.reduce((a, b) => a + b, 0) === n
      ? stripSegments
      : [n];

  if (symmetry === 'per_strip') {
    let offset = 0;
    for (let s = 0; s < segs.length; s++) {
      const len = Math.max(1, segs[s]);
      for (let i = 0; i < len && offset + i < n; i++) {
        const srcIdx = Math.min(n - 1, Math.floor((i / Math.max(1, len - 1)) * (n - 1)));
        out[offset + i] = source[srcIdx];
      }
      offset += len;
    }
    return out;
  }

  if (symmetry === 'odd_even_strips') {
    let offset = 0;
    const phaseFlip = beatCount % 2 === 1;
    for (let s = 0; s < segs.length; s++) {
      const len = Math.max(1, segs[s]);
      const isOdd = (s % 2 === 1) !== phaseFlip;
      for (let i = 0; i < len && offset + i < n; i++) {
        const u = len > 1 ? i / (len - 1) : 0;
        const sampleU = isOdd ? 1 - u : u;
        const srcIdx = Math.min(n - 1, Math.floor(sampleU * (n - 1)));
        const px = source[srcIdx];
        const dim = isOdd ? 0.78 : 1.0;
        out[offset + i] = [px[0] * dim, px[1] * dim, px[2] * dim];
      }
      offset += len;
    }
    return out;
  }

  // strip_cascade: waterfall phase delay from Strip 1 -> Strip 5
  let offset = 0;
  for (let s = 0; s < segs.length; s++) {
    const len = Math.max(1, segs[s]);
    const shift = Math.floor((s * n) / Math.max(1, segs.length * 1.6));
    for (let i = 0; i < len && offset + i < n; i++) {
      const baseIdx = Math.floor((i / Math.max(1, len - 1)) * (n - 1));
      const srcIdx = (baseIdx - shift + n * 2) % n;
      out[offset + i] = source[srcIdx];
    }
    offset += len;
  }
  return out;
}

interface RingWave {
  radius: number;
  speed: number;
  intensity: number;
  useSecondary: boolean;
}

interface FireworkParticle {
  pos: number;
  vel: number;
  life: number;
  useAccent: boolean;
}

/**
 * Stateful Red Rocks / GrandMA3 5-Layer Modular Concert Show Engine.
 * Supports automatic phrase & drop evolution with smooth crossfades + live LD punting.
 */
export class ModularConcertEngine {
  private rings: RingWave[] = [];
  private sparks: FireworkParticle[] = [];
  private laserPhase = 0;
  private laserDir = 1;
  private prevKick = 0;
  private prevSnare = 0;
  private prevSection: AudioAnalysisFrame['songSection'] = 'verse';
  private lastEvolveBeat = 0;
  private lastT = 0;
  private preDropVacuumTimer = 0;
  private crossfadeSnapshot: RGB[] | null = null;
  private crossfadeAlpha = 1.0;
  private smoothVocals = 0;
  private smoothBass = 0;

  // Live LD Punting Overrides
  private blinderHeld = false;
  private blackoutHeld = false;
  private blinderEnvelope = 0;

  public setBlinderHeld(held: boolean): void {
    this.blinderHeld = held;
    if (held) this.blinderEnvelope = 1.0;
  }

  public setBlackoutHeld(held: boolean): void {
    this.blackoutHeld = held;
  }

  public triggerCrossfade(prevFrame: RGB[] | null): void {
    if (prevFrame && prevFrame.length > 0) {
      this.crossfadeSnapshot = prevFrame.map((p) => [p[0], p[1], p[2]] as RGB);
      this.crossfadeAlpha = 0.0;
    }
  }

  private renderWash(
    wash: ConcertWashId,
    n: number,
    c1: RGB,
    c2: RGB,
    c3: RGB,
    a: AudioAnalysisFrame,
    t: number,
    sectionGain: number
  ): RGB[] {
    const out: RGB[] = new Array(n);

    if (wash === 'velvet_void') {
      const floor = 0.04 + a.bass * 0.1 * sectionGain;
      for (let i = 0; i < n; i++) {
        out[i] = [c2[0] * floor, c2[1] * floor, c2[2] * floor];
      }
      return out;
    }

    if (wash === 'canyon_wash') {
      const energy = (0.2 + a.overall * 0.55) * sectionGain;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const mix = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 + t * 0.45);
        const swell = 0.78 + 0.22 * Math.sin(u * 5.0 - t * 0.9);
        out[i] = [
          clamp01((c1[0] * mix + c2[0] * (1 - mix)) * energy * swell),
          clamp01((c1[1] * mix + c2[1] * (1 - mix)) * energy * swell),
          clamp01((c1[2] * mix + c2[2] * (1 - mix)) * energy * swell),
        ];
      }
      return out;
    }

    if (wash === 'bass_horizon') {
      const rad = 0.14 + this.smoothBass * 0.42;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const d = Math.abs(u - 0.5);
        const hill = clamp01(1 - d / Math.max(0.06, rad));
        const bg = 0.12 * sectionGain;
        const fg = Math.pow(hill, 0.85) * (0.35 + a.bass * 0.55) * sectionGain;
        out[i] = [
          clamp01(c2[0] * bg + c1[0] * fg),
          clamp01(c2[1] * bg + c1[1] * fg),
          clamp01(c2[2] * bg + c1[2] * fg),
        ];
      }
      return out;
    }

    if (wash === 'liquid_plasma') {
      const amp = (0.22 + a.overall * 0.52) * sectionGain;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0;
        const w1 = Math.sin(u * 7.5 + t * (0.9 + a.bass * 1.8));
        const w2 = Math.sin(u * 13.0 - t * (0.7 + a.mid * 1.6) + w1);
        const m = 0.5 + 0.5 * w2;
        out[i] = [
          clamp01((c1[0] * m + c2[0] * (1 - m)) * amp),
          clamp01((c1[1] * m + c2[1] * (1 - m)) * amp),
          clamp01((c1[2] * m + c2[2] * (1 - m)) * amp),
        ];
      }
      return out;
    }

    if (wash === 'eq_5band') {
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0;
        const bIdx = Math.min(4, Math.floor(u * 5));
        const lvl = (0.08 + a.bands5[bIdx] * 0.72) * sectionGain;
        const col = bIdx % 2 === 0 ? c1 : c2;
        const blendC3 = bIdx === 4 ? 0.35 : 0;
        out[i] = [
          clamp01((col[0] * (1 - blendC3) + c3[0] * blendC3) * lvl),
          clamp01((col[1] * (1 - blendC3) + c3[1] * blendC3) * lvl),
          clamp01((col[2] * (1 - blendC3) + c3[2] * blendC3) * lvl),
        ];
      }
      return out;
    }

    if (wash === 'dual_stage') {
      const sway = 0.5 + 0.22 * Math.sin(t * 0.8 + a.beatCount * 0.5);
      const lvl = (0.18 + a.overall * 0.55) * sectionGain;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const m = clamp01((u - (sway - 0.12)) / 0.24);
        out[i] = [
          clamp01((c1[0] * (1 - m) + c2[0] * m) * lvl),
          clamp01((c1[1] * (1 - m) + c2[1] * m) * lvl),
          clamp01((c1[2] * (1 - m) + c2[2] * m) * lvl),
        ];
      }
      return out;
    }

    if (wash === 'ember_glow') {
      const warmth = (0.24 + this.smoothVocals * 0.42 + this.smoothBass * 0.22) * sectionGain;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0;
        const flicker = 0.82 + 0.18 * Math.sin(u * 6.5 + t * 1.4) * Math.cos(u * 3.2 - t * 0.7);
        const m = 0.65 + 0.35 * Math.sin(u * Math.PI);
        out[i] = [
          clamp01((c1[0] * m + c2[0] * (1 - m)) * warmth * flicker),
          clamp01((c1[1] * m + c2[1] * (1 - m)) * warmth * flicker),
          clamp01((c1[2] * m + c2[2] * (1 - m)) * warmth * flicker),
        ];
      }
      return out;
    }

    // spectrum_curtain
    const lvl = (0.18 + a.mid * 0.45 + a.treble * 0.25) * sectionGain;
    for (let i = 0; i < n; i++) {
      const u = n > 1 ? i / (n - 1) : 0;
      const curtain = Math.pow(0.5 + 0.5 * Math.sin(u * 12 - t * 1.3), 2);
      out[i] = [
        clamp01((c2[0] * 0.4 + c1[0] * curtain) * lvl),
        clamp01((c2[1] * 0.4 + c1[1] * curtain) * lvl),
        clamp01((c2[2] * 0.4 + c1[2] * curtain) * lvl),
      ];
    }
    return out;
  }

  private applyPhaser(
    pixels: RGB[],
    phaser: ConcertPhaserId,
    c1: RGB,
    c2: RGB,
    c3: RGB,
    a: AudioAnalysisFrame,
    t: number,
    useSectionDirector: boolean
  ): void {
    const n = pixels.length;

    if (phaser === 'squeeze_fanout') {
      // Iconic Red Rocks technique: tighten inward during builds, explode wall-to-wall on drops!
      const tension = useSectionDirector ? a.buildTension : 0;
      const drop = useSectionDirector ? a.dropImpact : a.kickOnset * 0.5;
      const spread = a.songSection === 'build' ? Math.max(0.06, 0.42 * (1 - tension * 0.85)) : 0.16 + 0.34 * Math.max(drop, a.bass);
      const beamCenters = [0.5 - spread, 0.5, 0.5 + spread];
      const beamWidth = a.songSection === 'build' ? 0.032 : 0.055 + drop * 0.06;
      const col = a.songSection === 'drop' ? c3 : c1;
      const intensity = 0.45 + a.kickOnset * 0.5 + drop * 0.45 + tension * 0.35;

      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        let w = 0;
        for (let k = 0; k < beamCenters.length; k++) {
          w += Math.exp(-Math.pow((u - beamCenters[k]) / beamWidth, 2));
        }
        if (w > 0.01) {
          pixels[i] = [
            clamp01(pixels[i][0] + col[0] * w * intensity),
            clamp01(pixels[i][1] + col[1] * w * intensity),
            clamp01(pixels[i][2] + col[2] * w * intensity),
          ];
        }
      }
      return;
    }

    if (phaser === 'moving_lasers') {
      const beams = [
        0.5 + 0.44 * Math.sin(this.laserPhase),
        0.5 + 0.44 * Math.sin(this.laserPhase * 1.32 + 2.09),
        0.5 + 0.44 * Math.cos(this.laserPhase * 0.88 + 4.18),
      ];
      const cols = [c1, c3, c2];
      const wBase = 0.025 + a.mid * 0.025;
      const amp = 0.65 + a.overall * 0.45;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        let [r, g, b] = pixels[i];
        for (let k = 0; k < beams.length; k++) {
          const hit = Math.exp(-Math.pow((u - beams[k]) / wBase, 2)) * amp;
          if (hit > 0.01) {
            r += cols[k][0] * hit;
            g += cols[k][1] * hit;
            b += cols[k][2] * hit;
          }
        }
        pixels[i] = [clamp01(r), clamp01(g), clamp01(b)];
      }
      return;
    }

    if (phaser === 'kick_shockwave') {
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const d = Math.abs(u - 0.5);
        let [r, g, b] = pixels[i];
        for (let k = 0; k < this.rings.length; k++) {
          const ring = this.rings[k];
          const w = Math.exp(-Math.pow((d - ring.radius) / 0.042, 2)) * ring.intensity;
          if (w > 0.01) {
            const col = ring.useSecondary ? c2 : c1;
            r += (col[0] * 0.75 + c3[0] * 0.25) * w;
            g += (col[1] * 0.75 + c3[1] * 0.25) * w;
            b += (col[2] * 0.75 + c3[2] * 0.25) * w;
          }
        }
        pixels[i] = [clamp01(r), clamp01(g), clamp01(b)];
      }
      return;
    }

    if (phaser === 'bpm_chase') {
      // Escalates 1/4 -> 1/8 -> 1/16 speed during build-ups just like a grandMA3 Speed Master!
      const bps = a.bpmEstimate / 60;
      const mult = a.songSection === 'build' ? (a.buildTension > 0.65 ? 4 : 2) : a.songSection === 'drop' ? 2 : 1;
      const head = (t * bps * mult * 0.5) % 1;
      const numHeads = mult >= 2 ? 4 : 2;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0;
        let chase = 0;
        for (let h = 0; h < numHeads; h++) {
          const pos = (head + h / numHeads) % 1;
          const dist = Math.min(Math.abs(u - pos), 1 - Math.abs(u - pos));
          chase = Math.max(chase, Math.exp(-Math.pow(dist / 0.045, 2)));
        }
        const v = chase * (0.55 + a.kickOnset * 0.55);
        pixels[i] = [
          clamp01(pixels[i][0] + c1[0] * v + c3[0] * v * 0.3),
          clamp01(pixels[i][1] + c1[1] * v + c3[1] * v * 0.3),
          clamp01(pixels[i][2] + c1[2] * v + c3[2] * v * 0.3),
        ];
      }
      return;
    }

    if (phaser === 'bass_clash') {
      const split = clamp01(0.5 + (a.bass - a.treble) * 0.35);
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const dist = Math.abs(u - split);
        const spark = Math.exp(-Math.pow(dist / 0.04, 2)) * (0.35 + a.snareOnset * 0.8 + a.kickOnset * 0.5);
        const sideCol = u < split ? c1 : c2;
        const sideAmp = u < split ? a.bass * 0.6 : Math.max(a.treble, a.mid) * 0.6;
        pixels[i] = [
          clamp01(pixels[i][0] + sideCol[0] * sideAmp + c3[0] * spark),
          clamp01(pixels[i][1] + sideCol[1] * sideAmp + c3[1] * spark),
          clamp01(pixels[i][2] + sideCol[2] * sideAmp + c3[2] * spark),
        ];
      }
      return;
    }

    if (phaser === 'firework_bursts') {
      for (let s = 0; s < this.sparks.length; s++) {
        const sp = this.sparks[s];
        const center = sp.pos * (n - 1);
        const lo = Math.max(0, Math.floor(center - 2));
        const hi = Math.min(n - 1, Math.ceil(center + 2));
        const col = sp.useAccent ? c3 : c1;
        for (let i = lo; i <= hi; i++) {
          const w = Math.exp(-Math.pow((i - center) / 1.15, 2)) * sp.life;
          pixels[i] = [
            clamp01(pixels[i][0] + col[0] * w),
            clamp01(pixels[i][1] + col[1] * w),
            clamp01(pixels[i][2] + col[2] * w),
          ];
        }
      }
      return;
    }

    if (phaser === 'color_bump') {
      // Classic MA3 stepped 5-block alternating color bump tied to beat count!
      const blocks = 5;
      const activeBlock = a.beatCount % blocks;
      const punch = 0.25 + a.kickOnset * 0.75 + a.snareOnset * 0.45;
      for (let i = 0; i < n; i++) {
        const blk = Math.min(blocks - 1, Math.floor((i / n) * blocks));
        if (blk === activeBlock || blk === (activeBlock + 2) % blocks) {
          const col = blk === activeBlock ? c1 : c3;
          pixels[i] = [
            clamp01(pixels[i][0] + col[0] * punch * 0.8),
            clamp01(pixels[i][1] + col[1] * punch * 0.8),
            clamp01(pixels[i][2] + col[2] * punch * 0.8),
          ];
        }
      }
      return;
    }

    // vocal_ribbons
    const vocalAmp = 0.25 + this.smoothVocals * 0.75;
    for (let i = 0; i < n; i++) {
      const u = n > 1 ? i / (n - 1) : 0;
      const rib = Math.pow(0.5 + 0.5 * Math.sin(u * 9.0 + t * 1.4), 3);
      const rib2 = Math.pow(0.5 + 0.5 * Math.sin(u * 6.0 - t * 1.1 + 1.5), 3);
      pixels[i] = [
        clamp01(pixels[i][0] + (c1[0] * rib + c3[0] * rib2 * 0.5) * vocalAmp),
        clamp01(pixels[i][1] + (c1[1] * rib + c3[1] * rib2 * 0.5) * vocalAmp),
        clamp01(pixels[i][2] + (c1[2] * rib + c3[2] * rib2 * 0.5) * vocalAmp),
      ];
    }
  }

  private applyAccent(
    pixels: RGB[],
    accent: ConcertAccentId,
    c3: RGB,
    a: AudioAnalysisFrame,
    t: number,
    maxGain: number,
    stripSegments?: number[]
  ): void {
    if (accent === 'none' || maxGain <= 0.01) return;
    const n = pixels.length;

    if (accent === 'blinders') {
      const hit = Math.max(a.dropImpact * 0.95, a.kickOnset > 0.6 ? a.kickOnset * 0.55 : 0) * maxGain;
      if (hit < 0.03) return;
      for (let i = 0; i < n; i++) {
        pixels[i] = [
          clamp01(pixels[i][0] + (0.65 * c3[0] + 0.35) * hit),
          clamp01(pixels[i][1] + (0.65 * c3[1] + 0.32) * hit),
          clamp01(pixels[i][2] + (0.65 * c3[2] + 0.24) * hit),
        ];
      }
      return;
    }

    if (accent === 'hihat_starlight') {
      if (a.hihatOnset < 0.12) return;
      const bucket = Math.floor(t * 24);
      const amp = a.hihatOnset * maxGain;
      for (let i = 0; i < n; i++) {
        const h = Math.abs(Math.sin(i * 17.91 + bucket * 4.37));
        if (h > 0.87) {
          pixels[i] = [
            clamp01(pixels[i][0] + c3[0] * amp),
            clamp01(pixels[i][1] + c3[1] * amp),
            clamp01(pixels[i][2] + c3[2] * amp),
          ];
        }
      }
      return;
    }

    if (accent === 'snare_strobe') {
      if (a.snareOnset < 0.42) return;
      const gate = Math.floor(t * 28) % 2 === 0 ? 1 : 0.25;
      const amp = a.snareOnset * 0.72 * gate * maxGain;
      for (let i = 0; i < n; i++) {
        pixels[i] = [
          clamp01(pixels[i][0] + c3[0] * amp),
          clamp01(pixels[i][1] + c3[1] * amp),
          clamp01(pixels[i][2] + c3[2] * amp),
        ];
      }
      return;
    }

    if (accent === 'rim_flash') {
      const amp = Math.max(a.kickOnset, a.dropImpact) * 0.85 * maxGain;
      if (amp < 0.1) return;
      const edge = Math.max(2, Math.floor(n * 0.14));
      for (let i = 0; i < edge; i++) {
        const w = (1 - i / edge) * amp;
        pixels[i] = [clamp01(pixels[i][0] + c3[0] * w), clamp01(pixels[i][1] + c3[1] * w), clamp01(pixels[i][2] + c3[2] * w)];
        const j = n - 1 - i;
        pixels[j] = [clamp01(pixels[j][0] + c3[0] * w), clamp01(pixels[j][1] + c3[1] * w), clamp01(pixels[j][2] + c3[2] * w)];
      }
      return;
    }

    if (accent === 'strip_hop_strobe') {
      const amp = Math.max(a.kickOnset, a.snareOnset * 0.85) * 0.85 * maxGain;
      if (amp < 0.22) return;
      const segs =
        stripSegments && stripSegments.length > 0 && stripSegments.reduce((s, v) => s + v, 0) === n
          ? stripSegments
          : [n];
      const activeStrip = a.beatCount % segs.length;
      let start = 0;
      for (let s = 0; s < activeStrip; s++) start += segs[s];
      const end = Math.min(n, start + segs[activeStrip]);
      for (let i = start; i < end; i++) {
        pixels[i] = [
          clamp01(pixels[i][0] + c3[0] * amp),
          clamp01(pixels[i][1] + c3[1] * amp),
          clamp01(pixels[i][2] + c3[2] * amp),
        ];
      }
      return;
    }

    // prism_kick: snaps hue cleanly on heavy kick hits
    if (a.kickOnset > 0.35) {
      const shift = a.kickOnset * 0.22 * maxGain;
      for (let i = 0; i < n; i++) {
        const [h, s, v] = rgbToHsv(pixels[i][0], pixels[i][1], pixels[i][2]);
        pixels[i] = hsvToRgb((h + shift) % 1, s, v);
      }
    }
  }

  public render(
    numLeds: number,
    config: ConcertRigConfig,
    analysis: AudioAnalysisFrame,
    t: number,
    stripSegments?: number[]
  ): { pixels: RGB[]; mutatedConfig: ConcertRigConfig | null } {
    const n = Math.max(1, numLeds);
    const dt = Math.max(0.001, Math.min(0.08, t - this.lastT > 0 ? t - this.lastT : 0.016));
    this.lastT = t;

    const genreProfile = getGenreProfile(config.genre);
    let activeConfig = config;
    let mutatedConfig: ConcertRigConfig | null = null;

    // 1. Live LD Blackout Hold (punting button)
    if (this.blackoutHeld) {
      return { pixels: Array.from({ length: n }, () => [0, 0, 0] as RGB), mutatedConfig: null };
    }

    // 2. Standby canyon aurora when audio capture isn't active yet
    if (!analysis.active) {
      const pal = CONCERT_PALETTES.find((p) => p.id === config.palette) || CONCERT_PALETTES[0];
      const c1 = hexToRgb(pal.primary);
      const c2 = hexToRgb(pal.secondary);
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const m = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 - t * 0.9);
        const pulse = 0.14 + 0.12 * Math.sin(t * 1.3 + u * 3.0);
        out[i] = [
          clamp01((c1[0] * m + c2[0] * (1 - m)) * pulse),
          clamp01((c1[1] * m + c2[1] * (1 - m)) * pulse),
          clamp01((c1[2] * m + c2[2] * (1 - m)) * pulse),
        ];
      }
      return { pixels: out, mutatedConfig: null };
    }

    // 3. Auto-Evolve Director: mutate look cleanly on Drops or every N beats!
    const justDropped = analysis.songSection === 'drop' && this.prevSection !== 'drop';
    if (justDropped && config.useSectionDirector && genreProfile.allowDropVacuum) {
      // Brief ~90ms pre-drop vacuum contrast punch before drop blooms!
      this.preDropVacuumTimer = 0.085;
    }

    const beatDelta = analysis.beatCount - this.lastEvolveBeat;
    const evolveThreshold = Math.max(8, config.evolveBeats || 16);
    if (config.autoEvolve && (justDropped || beatDelta >= evolveThreshold)) {
      this.lastEvolveBeat = analysis.beatCount;
      mutatedConfig = mutateConcertLook(config);
      activeConfig = mutatedConfig;
    }
    this.prevSection = analysis.songSection;

    // 4. Step internal physics (rings, fireworks, lasers)
    const kickRising = analysis.kickOnset > 0.32 && analysis.kickOnset > this.prevKick + 0.08;
    const snareRising = analysis.snareOnset > 0.28 && analysis.snareOnset > this.prevSnare + 0.07;
    this.prevKick = analysis.kickOnset;
    this.prevSnare = analysis.snareOnset;
    this.smoothVocals += (analysis.mid - this.smoothVocals) * Math.min(1, dt * 4.0);
    this.smoothBass += (analysis.bass - this.smoothBass) * Math.min(1, dt * 6.0);

    if (kickRising && this.rings.length < 7) {
      this.rings.push({
        radius: 0.01,
        speed: 0.44 + analysis.kickOnset * 0.42,
        intensity: clamp01(0.7 + analysis.kickOnset * 0.35),
        useSecondary: analysis.beatCount % 2 === 1,
      });
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      this.rings[i].radius += this.rings[i].speed * dt;
      this.rings[i].intensity *= Math.pow(0.26, dt);
      if (this.rings[i].radius > 0.65 || this.rings[i].intensity < 0.03) this.rings.splice(i, 1);
    }

    if (snareRising) this.laserDir *= -1;
    this.laserPhase += dt * (1.1 + analysis.overall * 2.5 + analysis.dropImpact * 1.5) * this.laserDir;

    if ((kickRising || snareRising) && this.sparks.length < 44) {
      const origin = 0.12 + Math.abs(Math.sin(t * 7.31 + analysis.bass * 8.0)) * 0.76;
      const count = kickRising ? 9 : 6;
      for (let k = 0; k < count; k++) {
        const dir = k % 2 === 0 ? 1 : -1;
        this.sparks.push({
          pos: origin,
          vel: dir * (0.07 + ((k + 1) / count) * (0.28 + analysis.overall * 0.25)),
          life: 1.0,
          useAccent: k % 3 === 0,
        });
      }
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      this.sparks[i].pos += this.sparks[i].vel * dt;
      this.sparks[i].vel *= Math.pow(0.32, dt);
      this.sparks[i].life -= dt * 1.15;
      if (this.sparks[i].life <= 0) this.sparks.splice(i, 1);
    }

    // 5. Resolve palette & Song-Section dynamics
    const pal = CONCERT_PALETTES.find((p) => p.id === activeConfig.palette) || CONCERT_PALETTES[0];
    const c1 = hexToRgb(pal.primary);
    const c2 = hexToRgb(pal.secondary);
    const c3 = hexToRgb(pal.accent);

    const sectionGain = !activeConfig.useSectionDirector
      ? 1.0
      : analysis.songSection === 'drop'
        ? 1.25
        : analysis.songSection === 'build'
          ? 0.85 + analysis.buildTension * 0.35
          : analysis.songSection === 'breakdown'
            ? 0.58
            : 0.82;

    // 6. Compose 5 Layers: Wash -> Phaser -> MAtricks Symmetry -> Accent
    let frame = this.renderWash(activeConfig.wash, n, c1, c2, c3, analysis, t, sectionGain);
    this.applyPhaser(frame, activeConfig.phaser, c1, c2, c3, analysis, t, activeConfig.useSectionDirector);
    frame = applyMatricksSymmetry(frame, activeConfig.symmetry, stripSegments, analysis.beatCount);
    this.applyAccent(frame, activeConfig.accent, c3, analysis, t, genreProfile.maxAccentGain, stripSegments);

    // 7. Pre-Drop Micro-Blackout Vacuum (signature Red Rocks contrast trick!)
    if (this.preDropVacuumTimer > 0) {
      this.preDropVacuumTimer = Math.max(0, this.preDropVacuumTimer - dt);
      frame = frame.map(([r, g, b]) => [r * 0.08, g * 0.08, b * 0.08] as RGB);
    }

    // 8. Smooth crossfade when Auto-Evolve or Mutate switches looks
    if (this.crossfadeSnapshot && this.crossfadeSnapshot.length === n && this.crossfadeAlpha < 1.0) {
      this.crossfadeAlpha = Math.min(1.0, this.crossfadeAlpha + dt * 1.1);
      const aMix = this.crossfadeAlpha;
      frame = frame.map((px, i) => [
        this.crossfadeSnapshot![i][0] * (1 - aMix) + px[0] * aMix,
        this.crossfadeSnapshot![i][1] * (1 - aMix) + px[1] * aMix,
        this.crossfadeSnapshot![i][2] * (1 - aMix) + px[2] * aMix,
      ]);
      if (this.crossfadeAlpha >= 1.0) this.crossfadeSnapshot = null;
    }

    // 9. Live LD Audience Blinder Punt Override (hold button or press 'B')
    if (this.blinderHeld) {
      this.blinderEnvelope = 1.0;
    } else if (this.blinderEnvelope > 0.01) {
      this.blinderEnvelope *= Math.pow(0.04, dt);
    } else {
      this.blinderEnvelope = 0;
    }
    if (this.blinderEnvelope > 0.01) {
      const bEnv = this.blinderEnvelope;
      frame = frame.map(([r, g, b]) => [
        clamp01(r * (1 - bEnv * 0.6) + 1.0 * bEnv),
        clamp01(g * (1 - bEnv * 0.6) + 0.94 * bEnv),
        clamp01(b * (1 - bEnv * 0.6) + 0.84 * bEnv),
      ]);
    }

    return { pixels: frame, mutatedConfig };
  }
}
