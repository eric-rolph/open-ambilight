import {
  AudioAnalysisFrame,
  ConcertAccentId,
  ConcertPaletteId,
  ConcertPhaserId,
  ConcertRigConfig,
  ConcertTextureId,
  ConcertWashId,
  CueTransitionStyle,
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
  { id: 'melody_comet', name: '🎹 Pitch-Tracking Melody Comet' },
  { id: 'truss_rocket', name: '🚀 5-Truss Rocket Climb' },
  { id: 'daft_matrix', name: '🤖 Daft Punk / Justice Matrix' },
  { id: 'odesza_drumline', name: '🥁 ODESZA Drumline Cadence' },
  { id: 'laser_intersect', name: '✨ Interlocking Laser Fans' },
  { id: 'vocal_followspot', name: '🎤 Vocal Follow-Spot & Halo' },
  { id: 'moving_lasers', name: 'Moving-Head DMX Lasers' },
  { id: 'kick_shockwave', name: 'Kick Shockwave Rings' },
  { id: 'bpm_chase', name: 'BPM Escalating Chase (1/4→1/16)' },
  { id: 'bass_clash', name: 'Bass vs. Treble Clash' },
  { id: 'firework_bursts', name: 'Festival Firework Bursts' },
  { id: 'color_bump', name: 'MA3 Stepped Color Bump' },
  { id: 'vocal_ribbons', name: 'Floating Vocal Ribbons' },
  { id: 'disco_marquee', name: '🪩 Disco / Funk 4-Step Marquee' },
  { id: 'orchestral_swell', name: '🎻 Cinematic Orchestral Swell' },
  { id: 'dnb_razor_scan', name: '🗡️ DnB / Dubstep Razor Scan' },
  { id: 'psychedelic_prism', name: '🌀 Psychedelic Liquid Refraction' },
];

export const CONCERT_TEXTURES: readonly { id: ConcertTextureId; name: string }[] = [
  { id: 'none', name: 'Clean (No Texture)' },
  { id: 'champagne_glitter', name: '✨ Champagne Glitter Cascade' },
  { id: 'fairy_twinkle', name: '🌟 Bioluminescent Fairy Twinkle' },
  { id: 'camera_pop_strobe', name: '📸 Camera-Flash Pop Strobe' },
  { id: 'club_dual_strobe', name: '🚨 Club Dual-Color Strobe' },
  { id: 'hyper_strobe', name: '⚡ Hyper-Strobe Shutter Burst' },
  { id: 'stutter_gate', name: '🔪 PLL 1/8th Stutter Gate' },
  { id: 'plasma_crackle', name: '🌩️ Plasma Lightning Crackle' },
  { id: 'mirror_ball', name: '🪩 Disco Mirror-Ball Glints' },
  { id: 'meteor_rain', name: '☄️ Meteor Shower Trails' },
  { id: 'warm_bokeh', name: '🕯️ Vinyl Warm Bokeh Orbs' },
  { id: 'heartbeat_pulse', name: '💓 Double-Beat Heartbeat Strobe' },
];

export const CONCERT_TRANSITIONS: readonly { id: CueTransitionStyle; name: string }[] = [
  { id: 'snap_cut', name: '⚡ Snap Cut (0ms Drop Hit)' },
  { id: 'blackout_slam', name: '🌑 Blackout Slam (115ms)' },
  { id: 'center_wipe', name: '↔️ Center-Out Curtain Wipe' },
  { id: 'smooth_fade', name: '🎬 Smooth Cinema Dissolve' },
];

export const CONCERT_ACCENTS: readonly { id: ConcertAccentId; name: string }[] = [
  { id: 'none', name: 'Clean (No Strobe)' },
  { id: 'pyro_cannon', name: '🔥 Drop Pyro & Confetti Cannon' },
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
  { id: 'ping_pong', name: '🏓 Stereo Ping-Pong Bounce' },
  { id: 'center_out_strips', name: '💥 Center-Out 5-Strip Bloom' },
];

export interface GenreShowProfile {
  id: MusicGenreProfile;
  name: string;
  shortDesc: string;
  palettes: ConcertPaletteId[];
  washes: ConcertWashId[];
  phasers: ConcertPhaserId[];
  accents: ConcertAccentId[];
  textures: ConcertTextureId[];
  symmetries: MatricksSymmetryId[];
  allowDropVacuum: boolean;
  maxAccentGain: number;
}

export const CONCERT_GENRES: readonly GenreShowProfile[] = [
  {
    id: 'auto',
    name: '🧠 Auto Director',
    shortDesc: 'Adapts palettes, energy, textures & symmetries to any Spotify track live',
    palettes: CONCERT_PALETTES.map((p) => p.id),
    washes: CONCERT_WASHES.map((w) => w.id),
    phasers: CONCERT_PHASERS.map((p) => p.id),
    accents: CONCERT_ACCENTS.map((a) => a.id),
    textures: CONCERT_TEXTURES.map((tx) => tx.id),
    symmetries: CONCERT_SYMMETRIES.map((s) => s.id),
    allowDropVacuum: true,
    maxAccentGain: 1.0,
  },
  {
    id: 'edm_redrocks',
    name: '⛰️ Red Rocks EDM',
    shortDesc: 'Squeeze builds, truss rockets, interlocking lasers, pyro drops & glitters',
    palettes: ['red_rocks', 'cyber_laser', 'odesza_gold', 'bass_temple', 'arctic_beam', 'festival_prism'],
    washes: ['velvet_void', 'canyon_wash', 'bass_horizon', 'liquid_plasma', 'eq_5band'],
    phasers: ['squeeze_fanout', 'truss_rocket', 'laser_intersect', 'odesza_drumline', 'melody_comet', 'moving_lasers', 'kick_shockwave', 'bpm_chase', 'firework_bursts'],
    accents: ['pyro_cannon', 'blinders', 'snare_strobe', 'hihat_starlight', 'strip_hop_strobe', 'rim_flash'],
    textures: ['champagne_glitter', 'camera_pop_strobe', 'hyper_strobe', 'plasma_crackle', 'meteor_rain', 'stutter_gate', 'none'],
    symmetries: ['center_wings', 'dual_wings', 'per_strip', 'odd_even_strips', 'strip_cascade', 'center_out_strips', 'ping_pong'],
    allowDropVacuum: true,
    maxAccentGain: 1.0,
  },
  {
    id: 'house_club',
    name: '🎛️ House / Techno / Disco',
    shortDesc: 'Daft Punk matrices, disco mirror-ball, 4-step marquee, club strobes & ping-pong',
    palettes: ['cyber_laser', 'outrun_neon', 'arctic_beam', 'bass_temple', 'royal_velvet', 'festival_prism'],
    washes: ['velvet_void', 'dual_stage', 'spectrum_curtain', 'eq_5band'],
    phasers: ['daft_matrix', 'disco_marquee', 'bpm_chase', 'laser_intersect', 'color_bump', 'moving_lasers', 'kick_shockwave', 'squeeze_fanout'],
    accents: ['strip_hop_strobe', 'hihat_starlight', 'snare_strobe', 'prism_kick', 'rim_flash'],
    textures: ['mirror_ball', 'club_dual_strobe', 'camera_pop_strobe', 'stutter_gate', 'champagne_glitter', 'none'],
    symmetries: ['dual_wings', 'odd_even_strips', 'ping_pong', 'strip_cascade', 'per_strip', 'center_wings'],
    allowDropVacuum: true,
    maxAccentGain: 0.95,
  },
  {
    id: 'dnb_dubstep',
    name: '🔊 DnB / Dubstep',
    shortDesc: 'Razor scans, 1/8th stutter gates, hyper-strobes, plasma crackle & sub-bass slams',
    palettes: ['bass_temple', 'cyber_laser', 'molten_solar', 'blood_tungsten', 'arctic_beam'],
    washes: ['velvet_void', 'bass_horizon', 'eq_5band', 'liquid_plasma'],
    phasers: ['dnb_razor_scan', 'bass_clash', 'truss_rocket', 'laser_intersect', 'daft_matrix', 'bpm_chase'],
    accents: ['snare_strobe', 'strip_hop_strobe', 'pyro_cannon', 'blinders', 'rim_flash'],
    textures: ['stutter_gate', 'hyper_strobe', 'plasma_crackle', 'club_dual_strobe', 'camera_pop_strobe'],
    symmetries: ['dual_wings', 'odd_even_strips', 'center_out_strips', 'ping_pong', 'per_strip'],
    allowDropVacuum: true,
    maxAccentGain: 1.0,
  },
  {
    id: 'rock_metal',
    name: '🎸 Rock / Metal',
    shortDesc: 'Raw tungsten blinders, pyro drops, crimson & steel, lightning crackle & stomps',
    palettes: ['blood_tungsten', 'molten_solar', 'red_rocks', 'arctic_beam'],
    washes: ['ember_glow', 'velvet_void', 'dual_stage', 'bass_horizon'],
    phasers: ['daft_matrix', 'dnb_razor_scan', 'color_bump', 'bass_clash', 'truss_rocket', 'moving_lasers', 'bpm_chase', 'melody_comet'],
    accents: ['pyro_cannon', 'blinders', 'snare_strobe', 'rim_flash', 'strip_hop_strobe'],
    textures: ['plasma_crackle', 'hyper_strobe', 'heartbeat_pulse', 'camera_pop_strobe', 'none'],
    symmetries: ['center_wings', 'odd_even_strips', 'center_out_strips', 'linear', 'per_strip'],
    allowDropVacuum: false,
    maxAccentGain: 1.0,
  },
  {
    id: 'hiphop_trap',
    name: '🎤 Hip-Hop / Trap',
    shortDesc: 'Deep 808 floor booms, moody velvet contrast, camera-pop strobes & heartbeat pulses',
    palettes: ['royal_velvet', 'odesza_gold', 'blood_tungsten', 'cyber_laser', 'red_rocks'],
    washes: ['velvet_void', 'bass_horizon', 'dual_stage', 'canyon_wash'],
    phasers: ['kick_shockwave', 'daft_matrix', 'vocal_followspot', 'color_bump', 'squeeze_fanout', 'bass_clash'],
    accents: ['rim_flash', 'snare_strobe', 'strip_hop_strobe', 'prism_kick', 'hihat_starlight'],
    textures: ['camera_pop_strobe', 'heartbeat_pulse', 'stutter_gate', 'champagne_glitter', 'none'],
    symmetries: ['center_wings', 'ping_pong', 'odd_even_strips', 'center_out_strips', 'per_strip'],
    allowDropVacuum: true,
    maxAccentGain: 0.9,
  },
  {
    id: 'synthwave_pop',
    name: '🌆 Synthwave / Pop',
    shortDesc: 'Pitch-tracking melody comet, mirror-ball sparkle, psychedelic refraction & pyro',
    palettes: ['outrun_neon', 'festival_prism', 'odesza_gold', 'royal_velvet', 'cyber_laser'],
    washes: ['liquid_plasma', 'spectrum_curtain', 'canyon_wash', 'bass_horizon', 'eq_5band'],
    phasers: ['melody_comet', 'psychedelic_prism', 'disco_marquee', 'odesza_drumline', 'vocal_followspot', 'vocal_ribbons', 'firework_bursts'],
    accents: ['pyro_cannon', 'hihat_starlight', 'prism_kick', 'blinders', 'rim_flash', 'none'],
    textures: ['champagne_glitter', 'mirror_ball', 'meteor_rain', 'fairy_twinkle', 'none'],
    symmetries: ['center_wings', 'linear', 'center_out_strips', 'dual_wings', 'strip_cascade', 'ping_pong'],
    allowDropVacuum: false,
    maxAccentGain: 0.85,
  },
  {
    id: 'classical_cinematic',
    name: '🎻 Classical / Cinematic',
    shortDesc: 'Sweeping orchestral swells, meteor trails, fairy-light twinkle & dramatic dissolves',
    palettes: ['odesza_gold', 'arctic_beam', 'royal_velvet', 'acoustic_hearth', 'emerald_forest'],
    washes: ['canyon_wash', 'spectrum_curtain', 'ember_glow', 'liquid_plasma'],
    phasers: ['orchestral_swell', 'vocal_ribbons', 'melody_comet', 'vocal_followspot', 'psychedelic_prism'],
    accents: ['none', 'hihat_starlight', 'blinders'],
    textures: ['fairy_twinkle', 'meteor_rain', 'warm_bokeh', 'champagne_glitter', 'none'],
    symmetries: ['center_wings', 'linear', 'center_out_strips', 'strip_cascade'],
    allowDropVacuum: false,
    maxAccentGain: 0.55,
  },
  {
    id: 'lofi_acoustic',
    name: '🕯️ Lo-Fi / Jazz / Acoustic',
    shortDesc: 'Warm vinyl bokeh orbs, candlelit washes, fairy twinkle—zero harsh strobes',
    palettes: ['acoustic_hearth', 'odesza_gold', 'emerald_forest', 'red_rocks', 'royal_velvet'],
    washes: ['ember_glow', 'canyon_wash', 'liquid_plasma', 'spectrum_curtain'],
    phasers: ['vocal_followspot', 'orchestral_swell', 'vocal_ribbons', 'melody_comet', 'kick_shockwave'],
    accents: ['none', 'hihat_starlight'],
    textures: ['warm_bokeh', 'fairy_twinkle', 'none'],
    symmetries: ['linear', 'center_wings', 'center_out_strips', 'strip_cascade'],
    allowDropVacuum: false,
    maxAccentGain: 0.35,
  },
];

export const TOTAL_COMBINATIONS =
  CONCERT_PALETTES.length *
  CONCERT_WASHES.length *
  CONCERT_PHASERS.length *
  CONCERT_ACCENTS.length *
  CONCERT_SYMMETRIES.length *
  CONCERT_TEXTURES.length;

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
    customPalette: undefined,
    palette: pickDifferent(profile.palettes, current.palette, rng),
    wash: pickDifferent(profile.washes, current.wash, rng),
    phaser: pickDifferent(profile.phasers, current.phaser, rng),
    accent: pickDifferent(profile.accents, current.accent, rng),
    texture: pickDifferent(profile.textures, current.texture || 'none', rng),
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

  if (symmetry === 'ping_pong') {
    // Stereo antiphonal bounce: center strip anchors groove while outer strips bounce left <-> right on beats!
    const bounceRight = beatCount % 2 === 1;
    const midStrip = Math.floor(segs.length / 2);
    let offset = 0;
    for (let s = 0; s < segs.length; s++) {
      const len = Math.max(1, segs[s]);
      const isLeft = s < midStrip;
      const isRight = s > midStrip;
      const dim =
        s === midStrip ? 0.92 : (bounceRight && isRight) || (!bounceRight && isLeft) ? 1.0 : 0.22;
      for (let i = 0; i < len && offset + i < n; i++) {
        const srcIdx = Math.min(n - 1, Math.floor((i / Math.max(1, len - 1)) * (n - 1)));
        const px = source[srcIdx];
        out[offset + i] = [px[0] * dim, px[1] * dim, px[2] * dim];
      }
      offset += len;
    }
    return out;
  }

  if (symmetry === 'center_out_strips') {
    // Waves bloom outward from center strip (Strip 3) -> Strips 2 & 4 -> outer Strips 1 & 5!
    const midStrip = (segs.length - 1) / 2;
    let offset = 0;
    for (let s = 0; s < segs.length; s++) {
      const len = Math.max(1, segs[s]);
      const distFromCenter = Math.abs(s - midStrip);
      const shift = Math.floor((distFromCenter * n) / Math.max(1, segs.length * 1.4));
      for (let i = 0; i < len && offset + i < n; i++) {
        const baseIdx = Math.floor((i / Math.max(1, len - 1)) * (n - 1));
        const srcIdx = (baseIdx - shift + n * 2) % n;
        out[offset + i] = source[srcIdx];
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

/**
 * Active Strip Scaling (Concert Negative Space):
 * Holds darkness during quiet sections so the Drop / Chorus feels 3x more massive!
 *  - breakdown: Only center strip breathes at full light; outer strips drop to 10% velvet darkness
 *  - verse:     Inner 3 strips active; outer strips subtly frame at 32%
 *  - build:     5-tier rocket launch tower unlocking Strip 1 -> 5 as buildTension climbs
 *  - drop:      ALL strips at 100% arena impact!
 */
export function applyNegativeSpaceScaling(
  pixels: RGB[],
  section: AudioAnalysisFrame['songSection'],
  buildTension: number,
  stripSegments?: number[]
): RGB[] {
  if (section === 'drop') return pixels;
  const n = pixels.length;
  const segs =
    stripSegments && stripSegments.length >= 2 && stripSegments.reduce((a, b) => a + b, 0) === n
      ? stripSegments
      : [n];

  const out: RGB[] = new Array(n);
  const numSegs = segs.length;
  const mid = (numSegs - 1) / 2;

  if (numSegs === 1) {
    // Single continuous strip: focus center window on breakdown/verse
    const halfWin = section === 'breakdown' ? 0.22 : section === 'build' ? 0.25 + buildTension * 0.25 : 0.38;
    for (let i = 0; i < n; i++) {
      const u = n > 1 ? i / (n - 1) : 0.5;
      const d = Math.abs(u - 0.5);
      const mask = d <= halfWin ? 1.0 : section === 'breakdown' ? 0.12 : 0.35;
      out[i] = [pixels[i][0] * mask, pixels[i][1] * mask, pixels[i][2] * mask];
    }
    return out;
  }

  let offset = 0;
  for (let s = 0; s < numSegs; s++) {
    const len = Math.max(1, segs[s]);
    const distCenter = Math.abs(s - mid);
    let mask = 1.0;

    if (section === 'breakdown') {
      mask = distCenter < 0.6 ? 1.0 : distCenter < 1.6 ? 0.24 : 0.09;
    } else if (section === 'verse') {
      mask = distCenter < 1.3 ? 1.0 : 0.34;
    } else if (section === 'build') {
      // Unlock Strip 1 -> Strip 5 sequentially as buildTension rises 0 -> 1!
      const tierFrac = (s + 0.5) / numSegs;
      const unlocked = clamp01((buildTension + 0.22 - tierFrac) * 4.0);
      mask = 0.16 + 0.84 * unlocked;
    }

    for (let i = 0; i < len && offset + i < n; i++) {
      const p = pixels[offset + i];
      out[offset + i] = [p[0] * mask, p[1] * mask, p[2] * mask];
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
  private crossfadeStyle: CueTransitionStyle = 'smooth_fade';
  private blackoutSlamTimer = 0;
  private trailFrame: RGB[] | null = null;
  private smoothVocals = 0;
  private smoothBass = 0;
  private pitchHistory: number[] = [];
  private pyroSparks: FireworkParticle[] = [];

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

  public triggerCrossfade(prevFrame: RGB[] | null, style: CueTransitionStyle = 'smooth_fade'): void {
    this.crossfadeStyle = style;
    if (style === 'snap_cut') {
      // 0ms instantaneous beat-1 cut!
      this.crossfadeSnapshot = null;
      this.crossfadeAlpha = 1.0;
      this.blackoutSlamTimer = 0;
      return;
    }
    if (style === 'blackout_slam') {
      // Signature arena impact: 115ms pitch-black vacuum slam -> instant full-power reveal!
      this.crossfadeSnapshot = null;
      this.crossfadeAlpha = 1.0;
      this.blackoutSlamTimer = 0.115;
      return;
    }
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

    if (phaser === 'melody_comet') {
      // Pitch-Tracking Synesthesia: glowing melodic comet + silky comet trail climbing/falling with real pitch!
      const pitchPos = clamp01(a.dominantPitch);
      const energy = 0.35 + a.mid * 0.55 + a.treble * 0.35;
      const trailLen = this.pitchHistory.length;
      for (let hIdx = 0; hIdx < trailLen; hIdx++) {
        const ageFrac = hIdx / Math.max(1, trailLen);
        const pos = this.pitchHistory[hIdx];
        const center = pos * (n - 1);
        const width = 1.6 + ageFrac * 3.0;
        const fade = Math.pow(1 - ageFrac, 1.7) * energy;
        const lo = Math.max(0, Math.floor(center - width * 2));
        const hi = Math.min(n - 1, Math.ceil(center + width * 2));
        const col = ageFrac < 0.2 ? c3 : ageFrac < 0.6 ? c1 : c2;
        for (let i = lo; i <= hi; i++) {
          const w = Math.exp(-Math.pow((i - center) / width, 2)) * fade;
          pixels[i] = [
            clamp01(pixels[i][0] + col[0] * w),
            clamp01(pixels[i][1] + col[1] * w),
            clamp01(pixels[i][2] + col[2] * w),
          ];
        }
      }
      // Bright diamond head at exact live pitch
      const head = pitchPos * (n - 1);
      for (let i = Math.max(0, Math.floor(head - 3)); i <= Math.min(n - 1, Math.ceil(head + 3)); i++) {
        const w = Math.exp(-Math.pow((i - head) / 1.4, 2)) * clamp01(energy * 1.1);
        pixels[i] = [
          clamp01(pixels[i][0] + c3[0] * w),
          clamp01(pixels[i][1] + c3[1] * w),
          clamp01(pixels[i][2] + c3[2] * w),
        ];
      }
      return;
    }

    if (phaser === 'truss_rocket') {
      // 5-Truss Rocket Climb: fires tiered energy pulses climbing Strip 1 -> 5 synced to BPM & exploding at summit!
      const bps = a.bpmEstimate / 60;
      const climb = (t * bps * 0.5) % 1; // 0..1 climbs full rig every 2 beats
      const summitFlare = climb > 0.85 ? (climb - 0.85) / 0.15 : 0;
      const amp = 0.45 + a.kickOnset * 0.55 + a.buildTension * 0.35;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0;
        const behind = climb - u;
        const tail = behind >= 0 && behind < 0.28 ? Math.pow(1 - behind / 0.28, 1.8) : 0;
        const head = Math.exp(-Math.pow((u - climb) / 0.032, 2));
        const topBoom = summitFlare * Math.exp(-Math.pow((1 - u) / 0.22, 2));
        const v = (tail * 0.65 + head * 1.1) * amp;
        pixels[i] = [
          clamp01(pixels[i][0] + c1[0] * v + c3[0] * (head * 0.5 + topBoom)),
          clamp01(pixels[i][1] + c1[1] * v + c3[1] * (head * 0.5 + topBoom)),
          clamp01(pixels[i][2] + c1[2] * v + c3[2] * (head * 0.5 + topBoom)),
        ];
      }
      return;
    }

    if (phaser === 'daft_matrix') {
      // Daft Punk / Justice crisp geometric block architecture snapping on every quarter-note beat!
      const step = a.beatCount % 4;
      const snap = 0.32 + a.kickOnset * 0.68 + a.snareOnset * 0.45;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0;
        let lit = false;
        let useAccent = false;
        if (step === 0) {
          lit = u < 0.5;
        } else if (step === 1) {
          lit = u >= 0.5;
          useAccent = true;
        } else if (step === 2) {
          lit = Math.floor(u * 6) % 2 === 0;
        } else {
          lit = u > 0.22 && u < 0.78;
          useAccent = Math.abs(u - 0.5) < 0.12;
        }
        if (lit) {
          const col = useAccent ? c3 : c1;
          pixels[i] = [
            clamp01(pixels[i][0] + col[0] * snap),
            clamp01(pixels[i][1] + col[1] * snap),
            clamp01(pixels[i][2] + col[2] * snap),
          ];
        }
      }
      return;
    }

    if (phaser === 'odesza_drumline') {
      // ODESZA Marching Drumline: tight golden/white percussion blocks marching across strips + brass chorus bloom!
      const cadenceStep = a.beatCount % 5;
      const hit = 0.25 + a.kickOnset * 0.8 + a.snareOnset * 0.65;
      const chorusSwell = a.songSection === 'drop' ? 0.55 : a.mid * 0.3;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0;
        const zone = Math.min(4, Math.floor(u * 5));
        const active = zone === cadenceStep || zone === (cadenceStep + 2) % 5;
        const march = active ? hit : 0;
        const brass = Math.sin(u * Math.PI) * chorusSwell;
        pixels[i] = [
          clamp01(pixels[i][0] + c1[0] * march + c3[0] * (march * 0.4 + brass)),
          clamp01(pixels[i][1] + c1[1] * march + c3[1] * (march * 0.4 + brass)),
          clamp01(pixels[i][2] + c1[2] * march + c3[2] * (march * 0.4 + brass)),
        ];
      }
      return;
    }

    if (phaser === 'laser_intersect') {
      // Counter-rotating overhead Red Rocks laser fans that flare blinding white wherever two beams intersect!
      const b1 = 0.5 + 0.45 * Math.sin(this.laserPhase * 0.95);
      const b2 = 0.5 - 0.45 * Math.sin(this.laserPhase * 1.18 + 0.6);
      const b3 = 0.5 + 0.44 * Math.cos(this.laserPhase * 0.72 + 1.9);
      const amp = 0.55 + a.overall * 0.5;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const w1 = Math.exp(-Math.pow((u - b1) / 0.026, 2));
        const w2 = Math.exp(-Math.pow((u - b2) / 0.026, 2));
        const w3 = Math.exp(-Math.pow((u - b3) / 0.026, 2));
        // Intersection flare wherever 2+ beams cross!
        const cross = clamp01((w1 * w2 + w2 * w3 + w1 * w3) * 2.8);
        pixels[i] = [
          clamp01(pixels[i][0] + (c1[0] * w1 + c2[0] * w2 + c1[0] * w3) * amp + c3[0] * cross),
          clamp01(pixels[i][1] + (c1[1] * w1 + c2[1] * w2 + c1[1] * w3) * amp + c3[1] * cross),
          clamp01(pixels[i][2] + (c1[2] * w1 + c2[2] * w2 + c1[2] * w3) * amp + c3[2] * cross),
        ];
      }
      return;
    }

    if (phaser === 'disco_marquee') {
      // Classic 4-step PLL beat-locked disco / funk marquee chaser!
      const bPhase = a.beatPhase ?? ((t * (a.bpmEstimate / 60)) % 1);
      const step4 = ((a.barBeat ?? a.beatCount) + Math.floor(bPhase * 2)) % 4;
      const pulse = 0.55 + 0.45 * Math.exp(-bPhase * 4.5);
      for (let i = 0; i < n; i++) {
        const slot = Math.floor((i / Math.max(1, n)) * 16) % 4;
        if (slot === step4) {
          const col = slot % 2 === 0 ? c1 : c3;
          pixels[i] = [
            clamp01(pixels[i][0] + col[0] * pulse),
            clamp01(pixels[i][1] + col[1] * pulse),
            clamp01(pixels[i][2] + col[2] * pulse),
          ];
        } else if ((slot + 2) % 4 === step4) {
          pixels[i] = [
            clamp01(pixels[i][0] + c2[0] * pulse * 0.45),
            clamp01(pixels[i][1] + c2[1] * pulse * 0.45),
            clamp01(pixels[i][2] + c2[2] * pulse * 0.45),
          ];
        }
      }
      return;
    }

    if (phaser === 'orchestral_swell') {
      // Silky cinematic wave swell that expands smoothly with harmonic loudness & pitch!
      const swellWidth = 0.14 + this.smoothVocals * 0.34 + a.overall * 0.16;
      const center = 0.5 + Math.sin(t * 0.45) * 0.12;
      const amp = 0.42 + a.overall * 0.72;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const env = Math.exp(-Math.pow((u - center) / swellWidth, 2));
        const shimmer = 0.78 + 0.22 * Math.sin(u * 9.0 - t * 1.4);
        const col = u < center ? c1 : c2;
        pixels[i] = [
          clamp01(pixels[i][0] + (col[0] * 0.75 + c3[0] * 0.25) * env * amp * shimmer),
          clamp01(pixels[i][1] + (col[1] * 0.75 + c3[1] * 0.25) * env * amp * shimmer),
          clamp01(pixels[i][2] + (col[2] * 0.75 + c3[2] * 0.25) * env * amp * shimmer),
        ];
      }
      return;
    }

    if (phaser === 'dnb_razor_scan') {
      // High-velocity 1/8th-note PLL blade sweep for DnB, Dubstep & Metal!
      const bPhase = a.beatPhase ?? ((t * (a.bpmEstimate / 60)) % 1);
      const blade1 = (bPhase * 2) % 1;
      const blade2 = 1 - blade1;
      const amp = 0.75 + a.snareOnset * 0.55 + a.kickOnset * 0.45;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const h1 = Math.exp(-Math.pow((u - blade1) / 0.032, 2));
        const h2 = Math.exp(-Math.pow((u - blade2) / 0.032, 2));
        pixels[i] = [
          clamp01(pixels[i][0] + (c1[0] * h1 + c3[0] * h2) * amp),
          clamp01(pixels[i][1] + (c1[1] * h1 + c3[1] * h2) * amp),
          clamp01(pixels[i][2] + (c1[2] * h1 + c3[2] * h2) * amp),
        ];
      }
      return;
    }

    if (phaser === 'psychedelic_prism') {
      // Hypnotic harmonic phase refraction flowing through the spectrum & palette!
      const amp = 0.45 + a.overall * 0.65;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const wave = Math.sin(u * 10.0 - t * 1.6) * 0.5 + Math.cos(u * 6.0 + t * 1.1 + a.dominantPitch * 3.14) * 0.5;
        const [pr, pg, pb] = hsvToRgb(((u * 0.6 + t * 0.14 + wave * 0.18) % 1 + 1) % 1, 0.92, 1.0);
        const w = Math.max(0, wave) * amp;
        pixels[i] = [
          clamp01(pixels[i][0] + (pr * 0.65 + c1[0] * 0.35) * w),
          clamp01(pixels[i][1] + (pg * 0.65 + c1[1] * 0.35) * w),
          clamp01(pixels[i][2] + (pb * 0.65 + c1[2] * 0.35) * w),
        ];
      }
      return;
    }

    if (phaser === 'vocal_followspot') {
      // Intimate moving stage follow-spot tracking singer pitch & voice -> blooms a 5-strip halo on chorus/drop!
      const spotPos = 0.15 + clamp01(a.dominantPitch) * 0.7;
      const spotWidth = a.songSection === 'drop' ? 0.24 : 0.065 + this.smoothVocals * 0.06;
      const spotAmp = 0.45 + this.smoothVocals * 0.65;
      const haloAmp = a.songSection === 'drop' ? 0.55 + a.dropImpact * 0.4 : a.overall * 0.15;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const spot = Math.exp(-Math.pow((u - spotPos) / spotWidth, 2)) * spotAmp;
        const halo = Math.exp(-Math.pow((u - spotPos) / 0.34, 2)) * haloAmp;
        pixels[i] = [
          clamp01(pixels[i][0] + c3[0] * spot + c1[0] * halo),
          clamp01(pixels[i][1] + c3[1] * spot + c1[1] * halo),
          clamp01(pixels[i][2] + c3[2] * spot + c1[2] * halo),
        ];
      }
      return;
    }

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
      // PLL Beat-Grid Locked: escalates 1/4 -> 1/8 -> 1/16 cleanly during build-ups!
      const bPhase = a.beatPhase ?? ((t * (a.bpmEstimate / 60)) % 1);
      const mult = a.songSection === 'build' ? (a.buildTension > 0.65 ? 4 : 2) : a.songSection === 'drop' ? 2 : 1;
      const head = (((a.barBeat ?? 0) + bPhase) * mult * 0.25) % 1;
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

    if (accent === 'pyro_cannon') {
      // Warm-gold pyrotechnic sparks & festival confetti fired on DROP impacts & big kicks!
      for (let s = 0; s < this.pyroSparks.length; s++) {
        const sp = this.pyroSparks[s];
        const center = sp.pos * (n - 1);
        const lo = Math.max(0, Math.floor(center - 2));
        const hi = Math.min(n - 1, Math.ceil(center + 2));
        const col: RGB = sp.useAccent ? c3 : [1.0, 0.72, 0.18]; // molten pyro gold
        const amp = sp.life * maxGain;
        for (let i = lo; i <= hi; i++) {
          const w = Math.exp(-Math.pow((i - center) / 1.15, 2)) * amp;
          pixels[i] = [
            clamp01(pixels[i][0] + col[0] * w),
            clamp01(pixels[i][1] + col[1] * w),
            clamp01(pixels[i][2] + col[2] * w),
          ];
        }
      }
      return;
    }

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

  /**
   * 6th Orthogonal Concert Layer: Dedicated Sparkle, Twinkle, Strobe, Glitter, Gate & Optical Textures!
   * Synchronized tightly to the PLL Beat Grid & continuous AI Lighting DNA knobs.
   */
  private applyTexture(
    pixels: RGB[],
    texture: ConcertTextureId,
    c1: RGB,
    c2: RGB,
    c3: RGB,
    a: AudioAnalysisFrame,
    t: number,
    sparkleDensity: number,
    strobeIntensity: number,
    maxGain: number,
    stripSegments?: number[]
  ): void {
    if (texture === 'none') return;
    const n = pixels.length;
    const bPhase = a.beatPhase ?? ((t * (a.bpmEstimate / 60)) % 1);
    const spAmt = clamp01(sparkleDensity);
    const stAmt = clamp01(strobeIntensity) * maxGain;

    if (texture === 'champagne_glitter') {
      // High-density shimmering champagne/diamond glitter that bursts on hi-hats & chorus energy
      const thresh = 0.94 - spAmt * 0.14 - a.hihatOnset * 0.08;
      for (let i = 0; i < n; i++) {
        const s = Math.sin(i * 19.37 + Math.floor(t * 18) * 11.13);
        if (s > thresh) {
          const glint = ((s - thresh) / Math.max(0.05, 1 - thresh)) * (0.45 + spAmt * 0.55 + a.hihatOnset * 0.35);
          pixels[i] = [
            clamp01(pixels[i][0] + (c3[0] * 0.6 + 0.4) * glint),
            clamp01(pixels[i][1] + (c3[1] * 0.6 + 0.4) * glint),
            clamp01(pixels[i][2] + (c3[2] * 0.6 + 0.4) * glint),
          ];
        }
      }
      return;
    }

    if (texture === 'fairy_twinkle') {
      // Gentle organic bioluminescent starlight twinkle for acoustic, orchestral & breakdowns
      for (let i = 0; i < n; i++) {
        const speed = 1.4 + ((i * 37) % 11) * 0.18;
        const w = Math.pow(0.5 + 0.5 * Math.sin(t * speed + i * 2.13), 5) * (0.35 + spAmt * 0.65);
        if (w > 0.04) {
          pixels[i] = [
            clamp01(pixels[i][0] + c3[0] * w),
            clamp01(pixels[i][1] + c3[1] * w),
            clamp01(pixels[i][2] + c3[2] * w),
          ];
        }
      }
      return;
    }

    if (texture === 'camera_pop_strobe') {
      // Crisp paparazzi / arena white pixel flashes triggered on kicks, snares & hi-hats
      const trigger = Math.max(a.snareOnset, a.kickOnset * 0.85, a.hihatOnset * 0.65);
      if (trigger > 0.22 && stAmt > 0.05) {
        const slot = Math.floor(t * 24);
        const popProb = 0.06 + stAmt * 0.16 * trigger;
        for (let i = 0; i < n; i++) {
          const h = ((Math.sin(i * 91.7 + slot * 31.3) * 43758.5453) % 1 + 1) % 1;
          if (h < popProb) {
            const flash = clamp01(trigger * (0.65 + stAmt * 0.5));
            pixels[i] = [
              clamp01(pixels[i][0] + flash),
              clamp01(pixels[i][1] + flash),
              clamp01(pixels[i][2] + flash),
            ];
          }
        }
      }
      return;
    }

    if (texture === 'club_dual_strobe') {
      // Alternating 1/8th-note dual-color strobe across odd/even strips (pure club/rave energy!)
      const eighth = Math.floor(bPhase * 2) % 2;
      const pulse = Math.exp(-((bPhase * 2) % 1) * 5.0) * stAmt * (0.55 + a.overall * 0.65);
      const segs = stripSegments && stripSegments.length > 1 ? stripSegments : [Math.floor(n / 2), n - Math.floor(n / 2)];
      let off = 0;
      for (let s = 0; s < segs.length && off < n; s++) {
        const len = segs[s];
        const col = s % 2 === eighth ? c1 : c3;
        const boost = s % 2 === eighth ? pulse : pulse * 0.15;
        for (let i = 0; i < len && off + i < n; i++) {
          pixels[off + i] = [
            clamp01(pixels[off + i][0] + col[0] * boost),
            clamp01(pixels[off + i][1] + col[1] * boost),
            clamp01(pixels[off + i][2] + col[2] * boost),
          ];
        }
        off += len;
      }
      return;
    }

    if (texture === 'hyper_strobe') {
      // Intense drop/build shutter strobe locked to 1/16th PLL beat divisions
      const energy = a.songSection === 'drop' ? 1.0 : a.songSection === 'build' ? a.buildTension : a.snareOnset * 0.5;
      if (energy > 0.35 && stAmt > 0.08) {
        const gate = Math.floor(bPhase * 4) % 2 === 0;
        const str = energy * stAmt * 0.85;
        if (gate) {
          for (let i = 0; i < n; i++) {
            pixels[i] = [
              clamp01(pixels[i][0] + c3[0] * str),
              clamp01(pixels[i][1] + c3[1] * str),
              clamp01(pixels[i][2] + c3[2] * str),
            ];
          }
        } else {
          const dim = 1 - str * 0.65;
          for (let i = 0; i < n; i++) {
            pixels[i] = [pixels[i][0] * dim, pixels[i][1] * dim, pixels[i][2] * dim];
          }
        }
      }
      return;
    }

    if (texture === 'stutter_gate') {
      // Rhythmic trance/dubstep optical gate chopping brightness sharply on the PLL 1/8th beat!
      const eighthPhase = (bPhase * 2) % 1;
      const gateOpen = eighthPhase < 0.56 ? 1.0 : Math.max(0.12, 1.0 - stAmt * 0.85);
      for (let i = 0; i < n; i++) {
        pixels[i] = [pixels[i][0] * gateOpen, pixels[i][1] * gateOpen, pixels[i][2] * gateOpen];
      }
      return;
    }

    if (texture === 'plasma_crackle') {
      // Jagged electric lightning arcs leaping across strips on snares & high energy
      const energy = Math.max(a.snareOnset, a.dropImpact, a.treble * 0.65);
      if (energy > 0.25) {
        const arcCenter = ((Math.sin(Math.floor(t * 14) * 17.3) * 0.5 + 0.5) * 0.8) + 0.1;
        const arcW = 0.06 + energy * 0.14;
        const amp = energy * (0.55 + stAmt * 0.65);
        for (let i = 0; i < n; i++) {
          const u = n > 1 ? i / (n - 1) : 0.5;
          const d = Math.abs(u - arcCenter);
          if (d < arcW) {
            const jag = Math.sin(i * 13.7 + t * 48) > 0.1 ? 1.0 : 0.2;
            const w = (1 - d / arcW) * jag * amp;
            pixels[i] = [
              clamp01(pixels[i][0] + (c3[0] * 0.7 + 0.3) * w),
              clamp01(pixels[i][1] + (c3[1] * 0.7 + 0.3) * w),
              clamp01(pixels[i][2] + (c3[2] * 0.7 + 0.3) * w),
            ];
          }
        }
      }
      return;
    }

    if (texture === 'mirror_ball') {
      // Sweeping disco mirror-ball specular facets gliding smoothly in both directions
      const count = 6;
      const amp = 0.5 + spAmt * 0.55 + a.hihatOnset * 0.35;
      for (let k = 0; k < count; k++) {
        const dir = k % 2 === 0 ? 1 : -1;
        const pos = (((t * (0.18 + k * 0.04) * dir + k / count) % 1) + 1) % 1;
        const centerIdx = Math.floor(pos * (n - 1));
        for (let d = -1; d <= 1; d++) {
          const idx = centerIdx + d;
          if (idx >= 0 && idx < n) {
            const w = (d === 0 ? 1.0 : 0.35) * amp;
            pixels[idx] = [
              clamp01(pixels[idx][0] + (0.75 + c3[0] * 0.25) * w),
              clamp01(pixels[idx][1] + (0.75 + c3[1] * 0.25) * w),
              clamp01(pixels[idx][2] + (0.75 + c3[2] * 0.25) * w),
            ];
          }
        }
      }
      return;
    }

    if (texture === 'meteor_rain') {
      // 3 glowing shooting stars streaking cleanly with fading comet tails
      const amp = 0.5 + spAmt * 0.5 + a.overall * 0.3;
      for (let m = 0; m < 3; m++) {
        const head = (t * (0.38 + m * 0.14) + m * 0.33) % 1.2;
        for (let i = 0; i < n; i++) {
          const u = n > 1 ? i / (n - 1) : 0.5;
          const behind = head - u;
          if (behind >= 0 && behind < 0.14) {
            const tail = Math.pow(1 - behind / 0.14, 2.2) * amp;
            const col = m === 1 ? c1 : c3;
            pixels[i] = [
              clamp01(pixels[i][0] + col[0] * tail),
              clamp01(pixels[i][1] + col[1] * tail),
              clamp01(pixels[i][2] + col[2] * tail),
            ];
          }
        }
      }
      return;
    }

    if (texture === 'warm_bokeh') {
      // Dreamy cinema bokeh orbs breathing gently for jazz, lo-fi & acoustic ballads
      const amp = 0.3 + spAmt * 0.45 + a.mid * 0.25;
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const orb1 = Math.exp(-Math.pow((u - (0.25 + 0.12 * Math.sin(t * 0.35))) / 0.09, 2));
        const orb2 = Math.exp(-Math.pow((u - (0.72 + 0.14 * Math.cos(t * 0.28))) / 0.11, 2));
        const w = (orb1 + orb2) * amp;
        pixels[i] = [
          clamp01(pixels[i][0] + (c1[0] * 0.5 + c3[0] * 0.5) * w),
          clamp01(pixels[i][1] + (c1[1] * 0.5 + c3[1] * 0.5) * w),
          clamp01(pixels[i][2] + (c1[2] * 0.5 + c3[2] * 0.5) * w),
        ];
      }
      return;
    }

    if (texture === 'heartbeat_pulse') {
      // Dramatic lub-dub double-pulse locked to the PLL beat grid!
      const lub = Math.exp(-Math.pow((bPhase - 0.05) / 0.06, 2));
      const dub = Math.exp(-Math.pow((bPhase - 0.28) / 0.055, 2)) * 0.72;
      const beat = (lub + dub) * (0.4 + stAmt * 0.6);
      for (let i = 0; i < n; i++) {
        pixels[i] = [
          clamp01(pixels[i][0] + (c1[0] * 0.65 + c2[0] * 0.35) * beat),
          clamp01(pixels[i][1] + (c1[1] * 0.65 + c2[1] * 0.35) * beat),
          clamp01(pixels[i][2] + (c1[2] * 0.65 + c2[2] * 0.35) * beat),
        ];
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

    // 2.5 Track-End Afterglow: between Spotify songs, dissolve gently into warm drifting starlight/embers!
    if (analysis.silenceSec > 0.25) {
      const pal = CONCERT_PALETTES.find((p) => p.id === config.palette) || CONCERT_PALETTES[0];
      const c1 = hexToRgb(pal.primary);
      const c3 = hexToRgb(pal.accent);
      const fadeOut = Math.max(0.18, Math.exp(-Math.max(0, analysis.silenceSec - 0.25) * 0.28));
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = n > 1 ? i / (n - 1) : 0.5;
        const ember = Math.pow(0.5 + 0.5 * Math.sin(u * 11.0 + t * 0.55 + i * 0.37), 4);
        const glow = (0.06 + ember * 0.32) * fadeOut;
        out[i] = [
          clamp01((c1[0] * 0.65 + c3[0] * 0.35) * glow),
          clamp01((c1[1] * 0.65 + c3[1] * 0.35) * glow),
          clamp01((c1[2] * 0.65 + c3[2] * 0.35) * glow),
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

    // Track pitch history for Melody Comet tail
    this.pitchHistory.unshift(clamp01(analysis.dominantPitch));
    if (this.pitchHistory.length > 14) this.pitchHistory.pop();

    // Launch Pyro & Confetti Cannon bursts on DROP impact or big kick accents!
    if ((justDropped || (analysis.dropImpact > 0.72 && kickRising)) && this.pyroSparks.length < 56) {
      const burstCount = justDropped ? 20 : 8;
      for (let k = 0; k < burstCount; k++) {
        const fromLeft = k % 2 === 0;
        this.pyroSparks.push({
          pos: fromLeft ? 0.04 : 0.96,
          vel: (fromLeft ? 1 : -1) * (0.25 + ((k + 1) / burstCount) * 0.65),
          life: 1.0,
          useAccent: k % 3 === 0,
        });
      }
    }
    for (let i = this.pyroSparks.length - 1; i >= 0; i--) {
      const ps = this.pyroSparks[i];
      ps.pos += ps.vel * dt;
      ps.vel *= Math.pow(0.45, dt);
      ps.life -= dt * 0.85;
      if (ps.life <= 0 || ps.pos < -0.05 || ps.pos > 1.05) this.pyroSparks.splice(i, 1);
    }

    // 5. Resolve palette (bespoke AI hex palette OR curated concert palette + Pitch Synesthesia)
    const pal = CONCERT_PALETTES.find((p) => p.id === activeConfig.palette) || CONCERT_PALETTES[0];
    let c1 = hexToRgb(activeConfig.customPalette?.[0] || pal.primary);
    let c2 = hexToRgb(activeConfig.customPalette?.[1] || pal.secondary);
    const c3 = hexToRgb(activeConfig.customPalette?.[2] || pal.accent);
    const motionTime = t * Math.max(0.25, Math.min(2.5, activeConfig.motionSpeed ?? 1.0));
    if (activeConfig.pitchSynesthesia) {
      // Subtle melodic timbre color shift: dark bass pulls cooler/deeper, bright leads lift warmer/radiant
      const shift = (analysis.spectralCentroid - 0.42) * 0.14;
      const bend = (rgb: RGB): RGB => {
        const [h, s, v] = rgbToHsv(rgb[0], rgb[1], rgb[2]);
        const nh = (h + shift + 1) % 1;
        return hsvToRgb(nh, s, v);
      };
      c1 = bend(c1);
      c2 = bend(c2);
    }

    const sectionGain = !activeConfig.useSectionDirector
      ? 1.0
      : analysis.songSection === 'drop'
        ? 1.25
        : analysis.songSection === 'build'
          ? 0.85 + analysis.buildTension * 0.35
          : analysis.songSection === 'breakdown'
            ? 0.58
            : 0.82;

    // 6. Compose 6 Orthogonal Layers: Wash -> Phaser -> MAtricks Symmetry -> Negative Space -> Accent -> Optical Texture/Strobe
    let frame = this.renderWash(activeConfig.wash, n, c1, c2, c3, analysis, motionTime, sectionGain);
    this.applyPhaser(frame, activeConfig.phaser, c1, c2, c3, analysis, motionTime, activeConfig.useSectionDirector);
    frame = applyMatricksSymmetry(frame, activeConfig.symmetry, stripSegments, analysis.beatCount);
    if (activeConfig.negativeSpaceScaling && activeConfig.useSectionDirector) {
      frame = applyNegativeSpaceScaling(frame, analysis.songSection, analysis.buildTension, stripSegments);
    }
    this.applyAccent(frame, activeConfig.accent, c3, analysis, motionTime, genreProfile.maxAccentGain, stripSegments);
    this.applyTexture(
      frame,
      activeConfig.texture || 'none',
      c1,
      c2,
      c3,
      analysis,
      motionTime,
      activeConfig.sparkleDensity ?? 0.5,
      activeConfig.strobeIntensity ?? 0.55,
      genreProfile.maxAccentGain,
      stripSegments
    );

    // 6.5 Continuous Lighting DNA Shaping: Contrast / Negative Space + Phosphor Trail Decay
    const contrast = activeConfig.contrast ?? 0;
    if (contrast > 0.05) {
      const exp = 1.0 + contrast * 0.75;
      for (let i = 0; i < n; i++) {
        frame[i] = [Math.pow(frame[i][0], exp), Math.pow(frame[i][1], exp), Math.pow(frame[i][2], exp)];
      }
    }
    const trailDecay = clamp01(activeConfig.trailDecay ?? 0);
    if (trailDecay > 0.02) {
      if (this.trailFrame && this.trailFrame.length === n) {
        const keep = Math.pow(trailDecay, dt * 16);
        for (let i = 0; i < n; i++) {
          frame[i] = [
            Math.max(frame[i][0], this.trailFrame[i][0] * keep),
            Math.max(frame[i][1], this.trailFrame[i][1] * keep),
            Math.max(frame[i][2], this.trailFrame[i][2] * keep),
          ];
        }
      }
      this.trailFrame = frame.map((p) => [p[0], p[1], p[2]]);
    } else {
      this.trailFrame = null;
    }

    // 7. Pre-Drop Micro-Blackout Vacuum OR Musical Blackout-Slam Transition!
    if (this.blackoutSlamTimer > 0) {
      this.blackoutSlamTimer = Math.max(0, this.blackoutSlamTimer - dt);
      frame = frame.map(([r, g, b]) => [r * 0.04, g * 0.04, b * 0.04] as RGB);
    } else if (this.preDropVacuumTimer > 0) {
      this.preDropVacuumTimer = Math.max(0, this.preDropVacuumTimer - dt);
      frame = frame.map(([r, g, b]) => [r * 0.08, g * 0.08, b * 0.08] as RGB);
    }

    // 8. Musical Cue Transitions (smooth_fade 2.2s cinema dissolve OR center_wipe 0.55s curtain reveal)
    if (this.crossfadeSnapshot && this.crossfadeSnapshot.length === n && this.crossfadeAlpha < 1.0) {
      const rate = this.crossfadeStyle === 'center_wipe' ? 1.85 : 0.48;
      this.crossfadeAlpha = Math.min(1.0, this.crossfadeAlpha + dt * rate);
      const aMix = this.crossfadeAlpha;
      if (this.crossfadeStyle === 'center_wipe') {
        const wipeHalf = aMix * 0.55;
        frame = frame.map((px, i) => {
          const u = n > 1 ? i / (n - 1) : 0.5;
          const distFromCenter = Math.abs(u - 0.5);
          const localMix = clamp01((wipeHalf - distFromCenter) / 0.09 + 0.5);
          return [
            this.crossfadeSnapshot![i][0] * (1 - localMix) + px[0] * localMix,
            this.crossfadeSnapshot![i][1] * (1 - localMix) + px[1] * localMix,
            this.crossfadeSnapshot![i][2] * (1 - localMix) + px[2] * localMix,
          ];
        });
      } else {
        frame = frame.map((px, i) => [
          this.crossfadeSnapshot![i][0] * (1 - aMix) + px[0] * aMix,
          this.crossfadeSnapshot![i][1] * (1 - aMix) + px[1] * aMix,
          this.crossfadeSnapshot![i][2] * (1 - aMix) + px[2] * aMix,
        ]);
      }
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
