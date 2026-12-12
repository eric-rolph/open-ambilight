import { RGB, SceneMeta } from '../types';
import { clamp01, hexToRgb } from './math';
import { kelvinToRgb, THEATRICAL_GEL_SWATCHES } from '../driver/protocol';

export const THEATRICAL_SCENE_METADATA: SceneMeta[] = [
  {
    id: 'main_street_dusk',
    name: 'Main Street Gaslight Dusk',
    category: 'theatrical',
    defaultDuration: 32,
    description: 'Imagineering-inspired Victorian dusk: deep twilight indigo negative space punctuated by warm 2200K flickering gas lanterns.',
    badge: 'Imagineering',
  },
  {
    id: 'bayou_moonrise',
    name: 'Pirates Bayou Moonrise',
    category: 'theatrical',
    defaultDuration: 32,
    description: 'Deep bayou moonlight with drifting fireflies, warm dock lantern shimmer, and rare soft distant horizon heat-lightning.',
    badge: 'Dark Ride',
  },
  {
    id: 'mccandless_stage',
    name: 'McCandless Stage Wash',
    category: 'theatrical',
    defaultDuration: 30,
    description: 'Classic Broadway warm/cool modeling: Bastard Amber (R02) key paired with Daylight Blue (R65) & Lavender fill gently shifting focus.',
    badge: 'Broadway',
  },
  {
    id: 'circadian_sky',
    name: 'Live Circadian Solar Cycle',
    category: 'theatrical',
    defaultDuration: 34,
    description: 'Syncs to your real local clock time using Planckian Kelvin curves: Dawn -> Midday 5600K -> Golden Hour -> Cozy 2000K Night.',
    badge: 'Circadian',
  },
  {
    id: 'underwater_caustics',
    name: 'Underwater Sunlight Caustics',
    category: 'theatrical',
    defaultDuration: 28,
    description: 'Refracted sunlit caustic webs shimmering organically across deep Living Seas turquoise water.',
    badge: 'Aquarium',
  },
  {
    id: 'tomorrowland_pulse',
    name: 'Tomorrowland Kinetic Architecture',
    category: 'theatrical',
    defaultDuration: 28,
    description: 'Minimalist 6500K architectural white and electric-cyan telemetry pulses inspired by futuristic kinetic facade lighting.',
    badge: 'Kinetic',
  },
  {
    id: 'haunted_parlor',
    name: 'Haunted Parlor Mist & Tapers',
    category: 'theatrical',
    defaultDuration: 30,
    description: 'Theatrical Congo-blue and emerald parlor mist drifting slowly behind cold ghost-blue flickering candle tapers.',
    badge: 'Gothic',
  },
  {
    id: 'cinema_gel_fade',
    name: 'Cinema Gel Crossfade (Rosco / LEE)',
    category: 'theatrical',
    defaultDuration: 32,
    description: 'Museum-grade slow harmonic crossfades across authentic Rosco & LEE stage gel pairings with zero harsh RGB primaries.',
    badge: 'Cinema',
  },
];

function mixRgb(a: RGB, b: RGB, f: number): RGB {
  const k = clamp01(f);
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

function addRgb(a: RGB, b: RGB, scale = 1.0): RGB {
  return [
    clamp01(a[0] + b[0] * scale),
    clamp01(a[1] + b[1] * scale),
    clamp01(a[2] + b[2] * scale),
  ];
}

function hash01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function smoothNoise1D(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash01(i) + (hash01(i + 1) - hash01(i)) * u;
}

/**
 * Compute real local-clock circadian sky colors from hour [0..24) using blackbody Kelvin curves.
 */
export function computeCircadianSkyPalette(hourFloat: number): { key: RGB; fill: RGB; kelvin: number } {
  const h = ((hourFloat % 24) + 24) % 24;
  // Keyframes: [hour, kelvin, fillRgb, intensityScale]
  const stops: Array<{ h: number; k: number; fill: RGB; scale: number }> = [
    { h: 0, k: 1950, fill: [0.03, 0.05, 0.16], scale: 0.48 },   // Midnight cozy amber + deep sky
    { h: 5.5, k: 2100, fill: [0.07, 0.07, 0.24], scale: 0.55 }, // Pre-dawn twilight
    { h: 7.0, k: 3100, fill: [0.38, 0.22, 0.36], scale: 0.80 }, // Sunrise peach/rose
    { h: 10.0, k: 4800, fill: [0.35, 0.58, 0.88], scale: 0.95 },// Crisp morning sky
    { h: 13.5, k: 5800, fill: [0.46, 0.72, 1.00], scale: 1.00 },// Midday solar peak
    { h: 17.5, k: 3600, fill: [0.45, 0.35, 0.55], scale: 0.90 },// Late afternoon
    { h: 19.5, k: 2400, fill: [0.28, 0.12, 0.32], scale: 0.76 },// Golden hour / dusk
    { h: 21.5, k: 2050, fill: [0.05, 0.06, 0.20], scale: 0.58 },// Evening wind-down
    { h: 24.0, k: 1950, fill: [0.03, 0.05, 0.16], scale: 0.48 },// Midnight wrap
  ];

  let a = stops[0];
  let b = stops[stops.length - 1];
  for (let i = 0; i < stops.length - 1; i++) {
    if (h >= stops[i].h && h <= stops[i + 1].h) {
      a = stops[i];
      b = stops[i + 1];
      break;
    }
  }
  const f = b.h > a.h ? (h - a.h) / (b.h - a.h) : 0;
  const k = a.k + (b.k - a.k) * f;
  const scale = a.scale + (b.scale - a.scale) * f;
  const rawKey = kelvinToRgb(k);
  const key: RGB = [rawKey[0] * scale, rawKey[1] * scale, rawKey[2] * scale];
  const fill = mixRgb(a.fill, b.fill, f);
  return { key, fill, kelvin: Math.round(k) };
}

/**
 * Render one of the 8 Imagineering & Theatrical lighting scenes, or null if not matched.
 */
export function renderTheatricalScene(sceneId: string, numLeds: number, t: number): RGB[] | null {
  const n = Math.max(1, numLeds);

  switch (sceneId) {
    // 1. Main Street Gaslight Dusk (deep twilight negative space + warm 2200K flickering lanterns)
    case 'main_street_dusk': {
      const twilightDeep: RGB = [0.025, 0.03, 0.13];
      const twilightHorizon: RGB = [0.08, 0.05, 0.19];
      const gasLamp = kelvinToRgb(2150);
      const out: RGB[] = new Array(n);

      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        const sky = 0.5 + 0.5 * Math.sin(u * Math.PI + t * 0.08);
        out[i] = mixRgb(twilightDeep, twilightHorizon, sky * 0.55);
      }

      // Place evenly spaced Victorian gas lanterns (typically 4 to 6 pools of warm light)
      const lampCount = Math.max(3, Math.min(8, Math.round(n / 18)));
      for (let l = 0; l < lampCount; l++) {
        const center = ((l + 0.5) / lampCount) * (n - 1);
        const flicker =
          0.76 +
          0.16 * smoothNoise1D(t * 2.4 + l * 13.7) +
          0.08 * smoothNoise1D(t * 6.3 + l * 29.1);
        const radius = Math.max(3.0, n / (lampCount * 3.1));
        const lo = Math.max(0, Math.floor(center - radius * 2.2));
        const hi = Math.min(n - 1, Math.ceil(center + radius * 2.2));
        for (let idx = lo; idx <= hi; idx++) {
          const dist = Math.abs(idx - center);
          const halo = Math.exp(-Math.pow(dist / radius, 2));
          out[idx] = addRgb(out[idx], gasLamp, halo * flicker * 0.95);
        }
      }
      return out;
    }

    // 2. Pirates Bayou Moonrise (deep blue moonlight + drifting fireflies + dock lanterns + rare distant sheet lightning)
    case 'bayou_moonrise': {
      const out: RGB[] = new Array(n);
      const moonBlue: RGB = [0.015, 0.05, 0.18];
      const waterSheen: RGB = [0.04, 0.14, 0.30];

      // Occasional soft distant horizon lightning (~every 14s)
      const stormCycle = t % 14.0;
      const lightning =
        stormCycle > 12.6 && stormCycle < 13.3
          ? Math.pow(Math.sin(((stormCycle - 12.6) / 0.7) * Math.PI), 3) * (0.45 + 0.55 * Math.abs(Math.sin(t * 28)))
          : 0;

      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        const ripple = 0.5 + 0.5 * Math.sin(u * 10.0 - t * 0.35);
        let col = mixRgb(moonBlue, waterSheen, ripple * 0.45);
        if (lightning > 0.01) {
          const horizonMask = Math.exp(-Math.pow((u - 0.82) / 0.22, 2));
          col = addRgb(col, [0.55, 0.72, 1.0], lightning * horizonMask * 0.65);
        }
        out[i] = col;
      }

      // Two warm distant dock lanterns on the left bank
      const lanternPos = [n * 0.14, n * 0.32];
      const lanternCol = kelvinToRgb(2050);
      for (let l = 0; l < lanternPos.length; l++) {
        const c = lanternPos[l];
        const fl = 0.65 + 0.35 * smoothNoise1D(t * 2.8 + l * 9.3);
        for (let k = -5; k <= 5; k++) {
          const idx = Math.round(c) + k;
          if (idx >= 0 && idx < n) {
            const g = Math.exp(-Math.pow(k / 2.6, 2));
            out[idx] = addRgb(out[idx], lanternCol, g * fl * 0.58);
          }
        }
      }

      // Lazy bayou fireflies
      const bugs = Math.max(5, Math.round(n / 15));
      for (let b = 0; b < bugs; b++) {
        const seed = b * 17.1 + 2.3;
        const pos = ((hash01(seed) * n + Math.sin(t * 0.35 + b) * 6) % n + n) % n;
        const glow = Math.pow(Math.max(0, Math.sin(t * (0.75 + hash01(seed + 1) * 0.6) + b * 2.7)), 3.0);
        if (glow < 0.02) continue;
        for (let k = -2; k <= 2; k++) {
          const idx = Math.round(pos) + k;
          if (idx >= 0 && idx < n) {
            const falloff = Math.max(0, 1 - Math.abs(idx - pos) / 2.4);
            out[idx] = addRgb(out[idx], [0.85, 0.96, 0.22], falloff * falloff * glow);
          }
        }
      }
      return out;
    }

    // 3. McCandless Stage Wash (Warm Bastard Amber Key vs Cool Daylight Blue / Special Lavender Fill)
    case 'mccandless_stage': {
      const warmKey = hexToRgb('#FFB870'); // R02 Bastard Amber
      const warmAccent = hexToRgb('#FFD88A'); // L152 Pale Gold
      const coolFill = hexToRgb('#5EB6FF'); // R65 Daylight Blue
      const coolLavender = hexToRgb('#B4A7FF'); // R54 Special Lavender
      const out: RGB[] = new Array(n);

      // Slowly shift theatrical key/fill balance across the stage
      const pivot = 0.5 + 0.18 * Math.sin(t * 0.16);
      const warmShift = 0.5 + 0.5 * Math.sin(t * 0.24);
      const coolShift = 0.5 + 0.5 * Math.cos(t * 0.21);
      const activeWarm = mixRgb(warmKey, warmAccent, warmShift * 0.5);
      const activeCool = mixRgb(coolFill, coolLavender, coolShift * 0.55);

      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        // Smooth S-curve crossfade from Warm Key (left) to Cool Fill (right)
        const blend = clamp01((u - (pivot - 0.35)) / 0.70);
        const smooth = blend * blend * (3 - 2 * blend);
        const col = mixRgb(activeWarm, activeCool, smooth);
        // Subtle theatrical modeling spotlight swell
        const modeling = 0.72 + 0.28 * Math.sin(u * Math.PI * 2 + t * 0.35);
        out[i] = [col[0] * modeling, col[1] * modeling, col[2] * modeling];
      }
      return out;
    }

    // 4. Live Circadian Solar Cycle (real local clock time -> Planckian Kelvin + horizon sky)
    case 'circadian_sky': {
      const now = new Date();
      const hourFloat = now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
      const { key, fill } = computeCircadianSkyPalette(hourFloat);
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        // Subtle horizon-to-zenith arc with gentle solar cloud breathing
        const arc = Math.sin(u * Math.PI);
        const breeze = 0.5 + 0.5 * Math.sin(u * 3.5 + t * 0.12);
        const blend = clamp01(arc * 0.7 + breeze * 0.25);
        out[i] = mixRgb(fill, key, blend);
      }
      return out;
    }

    // 5. Underwater Sunlight Caustics (Living Seas refracted light webs)
    case 'underwater_caustics': {
      const deepWater: RGB = [0.005, 0.08, 0.16];
      const midTeal: RGB = [0.02, 0.32, 0.44];
      const causticGold: RGB = [0.52, 0.96, 1.0];
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        const w1 = Math.sin(u * 14.0 - t * 0.95);
        const w2 = Math.sin(u * 21.5 + t * 0.72 + 1.1);
        const w3 = Math.sin(u * 9.0 + t * 0.42 + 2.4);
        // Sharp bright caustic intersections where wave slopes focus light
        const focus = Math.pow(clamp01(1 - Math.abs(w1 + w2 * 0.75) * 0.75), 3.6);
        const base = mixRgb(deepWater, midTeal, 0.5 + 0.5 * w3);
        out[i] = addRgb(base, causticGold, focus * 0.85);
      }
      return out;
    }

    // 6. Tomorrowland Kinetic Architecture (cool 6500K white + sleek cyan telemetry sweeps)
    case 'tomorrowland_pulse': {
      const baseSlate: RGB = [0.02, 0.04, 0.09];
      const archWhite = kelvinToRgb(6800);
      const tronCyan: RGB = [0.0, 0.85, 1.0];
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        out[i] = [...baseSlate];
      }
      // Two slow counter-gliding sleek architectural light ribbons
      const p1 = ((t * 0.16) % 1.0) * (n - 1);
      const p2 = (1 - ((t * 0.11 + 0.4) % 1.0)) * (n - 1);
      const width = Math.max(4, n * 0.09);
      for (let i = 0; i < n; i++) {
        const d1 = Math.min(Math.abs(i - p1), n - Math.abs(i - p1));
        const d2 = Math.min(Math.abs(i - p2), n - Math.abs(i - p2));
        const g1 = Math.exp(-Math.pow(d1 / width, 2));
        const g2 = Math.exp(-Math.pow(d2 / (width * 1.2), 2));
        out[i] = addRgb(out[i], tronCyan, g1 * 0.85);
        out[i] = addRgb(out[i], archWhite, g2 * 0.65);
      }
      return out;
    }

    // 7. Haunted Parlor Mist & Tapers (theatrical Congo Blue + emerald mist + cold ghost-blue tapers)
    case 'haunted_parlor': {
      const congo = hexToRgb('#28148C');
      const mistGreen: RGB = [0.03, 0.24, 0.16];
      const ghostFlame: RGB = [0.45, 0.85, 1.0];
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        const fog = smoothNoise1D(u * 4.2 - t * 0.28);
        const pulse = 0.55 + 0.45 * Math.sin(t * 0.35 + u * 3.0);
        const base = mixRgb(congo, mistGreen, fog * 0.72);
        out[i] = [base[0] * 0.48 * pulse, base[1] * 0.48 * pulse, base[2] * 0.48 * pulse];
      }
      const tapers = Math.max(3, Math.min(6, Math.round(n / 20)));
      for (let c = 0; c < tapers; c++) {
        const center = ((c + 0.5) / tapers) * (n - 1);
        const fl = 0.55 + 0.45 * smoothNoise1D(t * 3.6 + c * 11.1);
        for (let k = -4; k <= 4; k++) {
          const idx = Math.round(center) + k;
          if (idx >= 0 && idx < n) {
            const g = Math.exp(-Math.pow(k / 1.9, 2));
            out[idx] = addRgb(out[idx], ghostFlame, g * fl * 0.85);
          }
        }
      }
      return out;
    }

    // 8. Cinema Gel Crossfade (museum-grade slow fades across Rosco & LEE stage gels)
    case 'cinema_gel_fade': {
      const gels = [
        hexToRgb(THEATRICAL_GEL_SWATCHES[0].hex), // Bastard Amber
        hexToRgb(THEATRICAL_GEL_SWATCHES[4].hex), // Surprise Pink
        hexToRgb(THEATRICAL_GEL_SWATCHES[5].hex), // Special Lavender
        hexToRgb(THEATRICAL_GEL_SWATCHES[7].hex), // Daylight Blue
        hexToRgb(THEATRICAL_GEL_SWATCHES[8].hex), // Peacock Blue
        hexToRgb(THEATRICAL_GEL_SWATCHES[2].hex), // Pale Gold
      ];
      const cyclePos = (t * 0.085) % gels.length;
      const idxA = Math.floor(cyclePos) % gels.length;
      const idxB = (idxA + 1) % gels.length;
      const idxC = (idxA + 2) % gels.length;
      const f = cyclePos - Math.floor(cyclePos);
      const smoothF = f * f * (3 - 2 * f);

      const leftGel = mixRgb(gels[idxA], gels[idxB], smoothF);
      const rightGel = mixRgb(gels[idxB], gels[idxC], smoothF);
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        const s = u * u * (3 - 2 * u);
        out[i] = mixRgb(leftGel, rightGel, s);
      }
      return out;
    }

    default:
      return null;
  }
}
