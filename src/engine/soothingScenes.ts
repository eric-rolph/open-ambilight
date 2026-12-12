import { RGB, SceneMeta } from '../types';
import { clamp01, hsvToRgb } from './math';

export const SOOTHING_SCENE_METADATA: SceneMeta[] = [
  {
    id: 'pacifica',
    name: 'Pacifica Ocean Swells',
    category: 'soothing',
    defaultDuration: 30,
    description: 'Four layered, counter-drifting ocean swells blending deep navy, serene turquoise, and soft foaming whitecaps (FastLED/WLED classic).',
    badge: 'Soothing',
  },
  {
    id: 'cozy_hearth',
    name: 'Cozy Hearth & Candle Multi',
    category: 'soothing',
    defaultDuration: 30,
    description: 'Warm amber-orange fireplace glow with gently flickering independent candle wicks and a deep glowing ember bed.',
    badge: 'Cozy',
  },
  {
    id: 'twinklefox',
    name: 'TwinkleFox Starlight',
    category: 'soothing',
    defaultDuration: 30,
    description: 'Soft warm-gold and moonlight stars gently breathing in and out against a tranquil midnight indigo sky.',
    badge: 'Starry',
  },
  {
    id: 'fireflies',
    name: 'Twilight Fireflies',
    category: 'soothing',
    defaultDuration: 28,
    description: 'Warm amber-chartreuse fireflies drifting lazily over a deep moss-green forest twilight.',
    badge: 'Nature',
  },
  {
    id: 'moonlit_lake',
    name: 'Moonlit Lake',
    category: 'soothing',
    defaultDuration: 28,
    description: 'Calm, glassy silver-blue and violet ripples undulating lazily across a quiet moonlit pond.',
    badge: 'Calm',
  },
  {
    id: 'golden_sunset',
    name: 'Golden Hour Sunset',
    category: 'soothing',
    defaultDuration: 30,
    description: 'Ultra-slow meditative wash across warm peach, glowing amber, coral rose, and twilight plum.',
    badge: 'Warm',
  },
  {
    id: 'pastel_clouds',
    name: 'Pastel Dream Clouds',
    category: 'soothing',
    defaultDuration: 28,
    description: 'Velvety multi-octave noise clouds of lavender, rose petal, soft sky, and seafoam melting seamlessly together.',
    badge: 'Dreamy',
  },
  {
    id: 'raindrops',
    name: 'Raindrops on Glass',
    category: 'soothing',
    defaultDuration: 28,
    description: 'Soft cool-blue raindrops landing gently along the strip and blooming outward into fading tranquil ripples.',
    badge: 'Rain',
  },
  {
    id: 'sakura_breeze',
    name: 'Sakura Blossom Breeze',
    category: 'soothing',
    defaultDuration: 28,
    description: 'Delicate cherry-blossom blush pink and warm pearl petals drifting slowly along a serene spring dusk.',
    badge: 'Zen',
  },
  {
    id: 'zen_breathing',
    name: '4-7-8 Zen Breathing Guide',
    category: 'soothing',
    defaultDuration: 38,
    description: 'Guided relaxation light: smooth aqua inhale (4s), serene warm glow hold (7s), and deep indigo exhale (8s).',
    badge: 'Meditate',
  },
  {
    id: 'bioluminescent_reef',
    name: 'Bioluminescent Reef',
    category: 'soothing',
    defaultDuration: 28,
    description: 'Abyssal ocean indigo illuminated by slow, hypnotic waves of glowing cyan and emerald marine bioluminescence.',
    badge: 'Ocean',
  },
  {
    id: 'lofi_study',
    name: 'Lo-Fi Study Warmth',
    category: 'soothing',
    defaultDuration: 30,
    description: 'Cozy late-night desk ambiance blending warm tungsten amber, soft terracotta, and muted violet shadows.',
    badge: 'Lo-Fi',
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

function samplePalette(palette: readonly RGB[], u: number): RGB {
  const k = palette.length;
  const clamped = clamp01(u);
  const scaled = clamped * (k - 1);
  const idx = Math.min(k - 2, Math.floor(scaled));
  return mixRgb(palette[idx], palette[idx + 1], scaled - idx);
}

// Fast deterministic hash for organic star/droplet/candle timing without flicker
function hash01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

// Smooth 1D multi-octave value noise (Perlin-style) for velvety clouds & fire
function smoothNoise1D(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const a = hash01(i);
  const b = hash01(i + 1);
  return a + (b - a) * u;
}

function fbm1D(x: number): number {
  return (
    smoothNoise1D(x) * 0.55 +
    smoothNoise1D(x * 2.07 + 17.3) * 0.30 +
    smoothNoise1D(x * 4.13 + 41.9) * 0.15
  );
}

/**
 * Render one of the 12 soothing ambient scenes, or null if sceneId is not a soothing scene.
 */
export function renderSoothingScene(sceneId: string, numLeds: number, t: number): RGB[] | null {
  const n = Math.max(1, numLeds);

  switch (sceneId) {
    // 1. Pacifica Ocean Swells (4 layered counter-drifting ocean wave harmonics + whitecaps)
    case 'pacifica': {
      const pal1: RGB[] = [
        [0.00, 0.02, 0.09],
        [0.00, 0.06, 0.24],
        [0.01, 0.18, 0.45],
        [0.04, 0.42, 0.65],
        [0.12, 0.72, 0.80],
      ];
      const pal2: RGB[] = [
        [0.00, 0.03, 0.12],
        [0.01, 0.14, 0.34],
        [0.02, 0.36, 0.55],
        [0.18, 0.68, 0.75],
        [0.55, 0.90, 0.95],
      ];
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        const w1 = 0.5 + 0.5 * Math.sin(u * 6.5 - t * 0.55);
        const w2 = 0.5 + 0.5 * Math.sin(u * 10.2 + t * 0.42 + 1.3);
        const w3 = 0.5 + 0.5 * Math.sin(u * 15.0 - t * 0.78 + 2.7);
        const w4 = 0.5 + 0.5 * Math.sin(u * 4.0 + t * 0.23);

        let col = mixRgb(samplePalette(pal1, w1 * 0.7 + w4 * 0.3), samplePalette(pal2, w2 * 0.65 + w3 * 0.35), 0.5);
        // Gentle seafoam whitecaps where multiple swells peak together
        const crest = Math.max(0, w1 * w2 * (0.6 + 0.4 * w3) - 0.58) * 2.2;
        if (crest > 0) {
          col = addRgb(col, [0.75, 0.92, 1.0], crest * 0.55);
        }
        out[i] = col;
      }
      return out;
    }

    // 2. Cozy Hearth & Candle Multi (independent warm flickering candle/ember zones)
    case 'cozy_hearth': {
      const emberPal: RGB[] = [
        [0.18, 0.02, 0.00],
        [0.58, 0.10, 0.00],
        [0.95, 0.30, 0.02],
        [1.00, 0.58, 0.10],
        [1.00, 0.82, 0.36],
      ];
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        // Each ~6-LED zone acts as an independent softly flickering candle/flame
        const zone = i / 5.5;
        const slowWave = fbm1D(zone * 0.65 + t * 0.85);
        const gentleFlicker = fbm1D(zone * 1.4 - t * 2.3 + 9.2);
        const warmBreath = 0.5 + 0.5 * Math.sin(u * 5.0 + t * 0.7);
        const heat = clamp01(0.28 + slowWave * 0.44 + gentleFlicker * 0.24 + warmBreath * 0.08);
        out[i] = samplePalette(emberPal, heat);
      }
      return out;
    }

    // 3. TwinkleFox Starlight (smooth breathing stars over midnight indigo)
    case 'twinklefox': {
      const bg: RGB = [0.015, 0.02, 0.075];
      const starColors: RGB[] = [
        [1.0, 0.86, 0.58], // warm champagne gold
        [0.95, 0.94, 0.88], // warm moonlight white
        [0.62, 0.82, 1.0], // pale starlight blue
        [1.0, 0.72, 0.48], // soft amber star
      ];
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const phase = hash01(i * 1.73 + 5.1) * Math.PI * 2;
        const rate = 0.45 + hash01(i * 3.19 + 11.4) * 0.85;
        const wave = Math.sin(t * rate + phase);
        // Only stars above threshold softly swell in and out
        const active = wave > 0.35 ? Math.pow((wave - 0.35) / 0.65, 2.2) : 0;
        const colIdx = Math.floor(hash01(i * 7.13 + Math.floor((t * rate + phase) / (Math.PI * 2))) * starColors.length);
        const starCol = starColors[colIdx % starColors.length];
        out[i] = addRgb(bg, starCol, active * 0.92);
      }
      return out;
    }

    // 4. Twilight Fireflies (drifting warm chartreuse/amber glows over forest dusk)
    case 'fireflies': {
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        const canopy = 0.5 + 0.5 * Math.sin(u * 4.5 + t * 0.22);
        out[i] = [0.01 + 0.01 * canopy, 0.045 + 0.035 * canopy, 0.02 + 0.02 * (1 - canopy)];
      }
      const bugCount = Math.max(6, Math.round(n / 11));
      for (let b = 0; b < bugCount; b++) {
        const seed = b * 19.37 + 3.1;
        const basePos = hash01(seed) * (n - 1);
        const drift = Math.sin(t * (0.28 + hash01(seed + 1) * 0.32) + hash01(seed + 2) * 6.28) * (n * 0.12);
        const pos = ((basePos + drift) % n + n) % n;
        const pulse = Math.pow(Math.max(0, Math.sin(t * (0.8 + hash01(seed + 3) * 0.7) + hash01(seed + 4) * 6.28)), 2.4);
        if (pulse < 0.02) continue;

        const isWarm = hash01(seed + 5) > 0.45;
        const bugCol: RGB = isWarm ? [0.95, 0.86, 0.14] : [0.58, 0.98, 0.18];
        const center = Math.round(pos);
        for (let k = -3; k <= 3; k++) {
          const idx = center + k;
          if (idx >= 0 && idx < n) {
            const dist = Math.abs(idx - pos);
            const falloff = Math.max(0, 1 - dist / 3.2);
            out[idx] = addRgb(out[idx], bugCol, falloff * falloff * pulse);
          }
        }
      }
      return out;
    }

    // 5. Moonlit Lake (WLED Lake inspired — glassy calm silver-blue reflections)
    case 'moonlit_lake': {
      const lakePal: RGB[] = [
        [0.01, 0.03, 0.11],
        [0.03, 0.10, 0.26],
        [0.08, 0.24, 0.44],
        [0.24, 0.44, 0.65],
        [0.62, 0.76, 0.92],
      ];
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        const ripple1 = 0.5 + 0.5 * Math.sin(u * 9.0 + t * 0.35);
        const ripple2 = 0.5 + 0.5 * Math.sin(u * 14.0 - t * 0.27 + 1.9);
        const moonBeam = Math.exp(-Math.pow((u - (0.5 + 0.18 * Math.sin(t * 0.12))) / 0.24, 2));
        const val = clamp01(ripple1 * 0.35 + ripple2 * 0.25 + moonBeam * 0.48);
        out[i] = samplePalette(lakePal, val);
      }
      return out;
    }

    // 6. Golden Hour Sunset (ultra-slow warm peach, amber, coral & twilight plum)
    case 'golden_sunset': {
      const sunsetPal: RGB[] = [
        [0.16, 0.04, 0.22], // twilight plum
        [0.58, 0.12, 0.32], // dusk rose
        [0.95, 0.32, 0.18], // sunset coral
        [1.00, 0.58, 0.20], // golden peach
        [1.00, 0.80, 0.44], // sun horizon glow
      ];
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        const wave = fbm1D(u * 2.2 + t * 0.09);
        const arc = 0.5 + 0.5 * Math.sin(u * Math.PI * 1.4 - t * 0.14);
        out[i] = samplePalette(sunsetPal, clamp01(wave * 0.55 + arc * 0.45));
      }
      return out;
    }

    // 7. Pastel Dream Clouds (velvety smooth lavender, blush, sky & seafoam noise)
    case 'pastel_clouds': {
      const cloudPal: RGB[] = [
        [0.42, 0.30, 0.78], // soft lavender
        [0.84, 0.44, 0.68], // blush rose
        [0.56, 0.72, 0.94], // pastel sky
        [0.36, 0.82, 0.78], // seafoam mist
        [0.72, 0.56, 0.92], // wisteria
      ];
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        const nVal = fbm1D(u * 3.0 - t * 0.13);
        const nVal2 = fbm1D(u * 1.8 + t * 0.08 + 5.7);
        const col = samplePalette(cloudPal, clamp01(nVal * 0.6 + nVal2 * 0.4));
        const softBreath = 0.78 + 0.22 * Math.sin(t * 0.45 + u * 3.0);
        out[i] = [col[0] * softBreath, col[1] * softBreath, col[2] * softBreath];
      }
      return out;
    }

    // 8. Raindrops on Glass (cool droplets landing & blooming into tranquil fading ripples)
    case 'raindrops': {
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        const mist = 0.5 + 0.5 * Math.sin(u * 4.0 + t * 0.2);
        out[i] = [0.015, 0.04 + 0.025 * mist, 0.10 + 0.05 * mist];
      }
      const dropSlots = Math.max(5, Math.round(n / 14));
      for (let d = 0; d < dropSlots; d++) {
        const period = 2.6 + hash01(d * 7.3 + 1.1) * 2.2;
        const offset = hash01(d * 13.7 + 4.9) * period;
        const cycle = Math.floor((t + offset) / period);
        const age = ((t + offset) % period) / period; // 0..1
        const center = hash01(cycle * 91.7 + d * 37.3) * (n - 1);
        const radius = age * 9.5;
        const fade = Math.pow(1 - age, 1.7);
        const dropCol: RGB = [0.32, 0.78, 1.0];

        const minIdx = Math.max(0, Math.floor(center - radius - 2));
        const maxIdx = Math.min(n - 1, Math.ceil(center + radius + 2));
        for (let idx = minIdx; idx <= maxIdx; idx++) {
          const dist = Math.abs(idx - center);
          const ring = Math.exp(-Math.pow((dist - radius) / 1.4, 2));
          const core = age < 0.22 ? Math.exp(-Math.pow(dist / 1.5, 2)) * (1 - age / 0.22) : 0;
          const intensity = (ring * 0.75 + core * 0.85) * fade;
          out[idx] = addRgb(out[idx], dropCol, intensity);
        }
      }
      return out;
    }

    // 9. Sakura Blossom Breeze (soft cherry blossom pink & pearl petals drifting slowly)
    case 'sakura_breeze': {
      const duskBg: RGB = [0.10, 0.03, 0.08];
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        const breeze = 0.5 + 0.5 * Math.sin(u * 5.0 - t * 0.25);
        out[i] = mixRgb(duskBg, [0.22, 0.07, 0.14], breeze * 0.6);
      }
      const petals = Math.max(7, Math.round(n / 10));
      for (let p = 0; p < petals; p++) {
        const speed = 2.8 + hash01(p * 5.1) * 3.4;
        const start = hash01(p * 11.7 + 2.3) * n;
        const pos = ((start + t * speed) % (n + 6)) - 3;
        const isPearl = hash01(p * 17.3) > 0.65;
        const col: RGB = isPearl ? [1.0, 0.88, 0.92] : [1.0, 0.48, 0.68];
        const sway = 0.65 + 0.35 * Math.sin(t * 1.1 + p * 2.1);
        for (let k = -3; k <= 3; k++) {
          const idx = Math.round(pos) + k;
          if (idx >= 0 && idx < n) {
            const dist = Math.abs(idx - pos);
            const falloff = Math.max(0, 1 - dist / 3.0);
            out[idx] = addRgb(out[idx], col, falloff * falloff * sway * 0.85);
          }
        }
      }
      return out;
    }

    // 10. Guided 4-7-8 Zen Breathing (4s inhale -> 7s hold -> 8s exhale = 19s cycle)
    case 'zen_breathing': {
      const cycle = ((t % 19.0) + 19.0) % 19.0;
      let level = 0;
      let tint: RGB;
      if (cycle < 4.0) {
        // 4s smooth cosine inhale (0 -> 1)
        const p = cycle / 4.0;
        level = 0.5 - 0.5 * Math.cos(p * Math.PI);
        tint = mixRgb([0.05, 0.22, 0.55], [0.15, 0.85, 0.88], level);
      } else if (cycle < 11.0) {
        // 7s peaceful warm glow hold
        const p = (cycle - 4.0) / 7.0;
        const shimmer = 0.94 + 0.06 * Math.sin(p * Math.PI * 2);
        level = shimmer;
        tint = mixRgb([0.15, 0.85, 0.88], [0.75, 0.88, 0.98], 0.35 + 0.25 * Math.sin(p * Math.PI));
      } else {
        // 8s slow deep violet exhale (1 -> 0)
        const p = (cycle - 11.0) / 8.0;
        level = 0.5 + 0.5 * Math.cos(p * Math.PI);
        tint = mixRgb([0.08, 0.04, 0.26], [0.22, 0.58, 0.85], level);
      }

      const out: RGB[] = new Array(n);
      const half = (n - 1) / 2;
      for (let i = 0; i < n; i++) {
        const distNorm = half > 0 ? Math.abs(i - half) / half : 0;
        // Soft luminous wave expands gently from center on inhale and recedes on exhale
        const span = 0.25 + 0.85 * level;
        const envelope = clamp01(1 - Math.max(0, distNorm - span * 0.55) / Math.max(0.25, span));
        const lum = 0.14 + 0.86 * (level * 0.65 + envelope * level * 0.35);
        out[i] = [tint[0] * lum, tint[1] * lum, tint[2] * lum];
      }
      return out;
    }

    // 11. Bioluminescent Reef (deep abyssal blue with glowing cyan & emerald marine waves)
    case 'bioluminescent_reef': {
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        const swell = Math.pow(0.5 + 0.5 * Math.sin(u * 7.5 - t * 0.45), 2.0);
        const plankton = Math.pow(fbm1D(u * 5.0 + t * 0.28), 2.2);
        const hue = 0.47 + 0.11 * Math.sin(u * 3.5 + t * 0.18); // emerald-teal -> electric cyan
        const bio = hsvToRgb(hue, 0.92, clamp01(swell * 0.55 + plankton * 0.75));
        const abyss: RGB = [0.005, 0.015, 0.09];
        out[i] = addRgb(abyss, bio, 0.9);
      }
      return out;
    }

    // 12. Lo-Fi Study Warmth (cozy warm amber, terracotta & muted twilight violet)
    case 'lofi_study': {
      const lofiPal: RGB[] = [
        [0.18, 0.07, 0.22], // muted lo-fi violet
        [0.48, 0.18, 0.14], // warm terracotta
        [0.85, 0.38, 0.10], // cozy amber
        [1.00, 0.62, 0.22], // warm study lamp tungsten
        [0.98, 0.74, 0.38], // soft cream glow
      ];
      const out: RGB[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        const drift = fbm1D(u * 1.9 + t * 0.07);
        const warmPool = 0.5 + 0.5 * Math.sin(u * Math.PI + Math.sin(t * 0.11) * 0.6);
        out[i] = samplePalette(lofiPal, clamp01(drift * 0.5 + warmPool * 0.5));
      }
      return out;
    }

    default:
      return null;
  }
}
