import {
  AiDirectorConfig,
  AiProviderKind,
  HolidayLightingDesign,
  HolidayMotionStyle,
  HolidayZoneRule,
  RGB,
  StageFixture,
  StageGroupRole,
} from '../types';
import { clamp01, hexToRgb } from './math';
import { computeFixtureLedCoords, LedCoord2D, RenderedStageFixture } from './stageDesigner';

const SAVED_DESIGNS_KEY = 'open-ambilight-saved-holiday-designs-v1';
const PROMPT_DESIGN_CACHE_KEY = 'open-ambilight-prompt-design-cache-v1';

const VALID_MOTIONS = new Set<HolidayMotionStyle>([
  'twinkle',
  'icicle_drip',
  'barber_pole',
  'fireworks',
  'flicker_hearth',
  'aurora_wave',
  'lightning_storm',
  'architectural_pools',
  'parade_chase',
  'lantern_float',
]);

const VALID_GROUPS: readonly StageGroupRole[] = ['center', 'wings', 'truss', 'floor', 'rim', 'ambient'];

export const HOLIDAY_MOTION_LABELS: Record<HolidayMotionStyle, string> = {
  twinkle: '✨ Starlight Twinkle',
  icicle_drip: '🧊 Icicle Melt Drip',
  barber_pole: '🍬 Candy-Cane Glide',
  fireworks: '🎆 Skyburst Fireworks',
  flicker_hearth: '🕯️ Hearth / Diya Flicker',
  aurora_wave: '🌌 Silky Aurora Wave',
  lightning_storm: '⚡ Spooky Lightning Storm',
  architectural_pools: '🏡 Architectural Downlight Pools',
  parade_chase: '🐉 Festive Parade Chase',
  lantern_float: '🏮 Floating Lantern Drift',
};

export const HOLIDAY_DESIGNS: readonly HolidayLightingDesign[] = [
  {
    id: 'xmas_victorian_hearth',
    name: '🎄 Victorian Christmas Hearth',
    holidayTag: 'Christmas',
    category: 'winter',
    description: 'Warm 2700K incandescent eaves pools, deep evergreen & ruby gables, cozy hearth windows, and jewel-toned twinkling yard tree.',
    palette: ['#ffb85c', '#0e8a3e', '#d91e36', '#ffe4b5'],
    motion: 'twinkle',
    speed: 0.75,
    twinkle: 0.55,
    sparkleColor: '#fff4d6',
    source: 'preset',
    zones: {
      truss: { palette: ['#0e8a3e', '#d91e36', '#ffd166'], motion: 'twinkle', twinkle: 0.65 },
      center: { palette: ['#ffbe6b', '#ffe0a3'], motion: 'architectural_pools', brightness: 0.95 },
      wings: { palette: ['#ff9e3d', '#ffd480'], motion: 'flicker_hearth', brightness: 0.85 },
      rim: { palette: ['#0c7a35', '#ffe0a3'], motion: 'twinkle', twinkle: 0.45 },
      floor: { palette: ['#ffd166', '#d91e36'], motion: 'architectural_pools', brightness: 0.85 },
      ambient: { palette: ['#0e9f47', '#e6223b', '#ffd166', '#2aa4ff'], motion: 'twinkle', twinkle: 0.85 },
    },
  },
  {
    id: 'xmas_candy_cane',
    name: '🍬 Peppermint & Polar Express',
    holidayTag: 'Christmas',
    category: 'winter',
    description: 'Crisp peppermint red and snow-white candy-cane stripes gliding along the eaves with warm golden porch pillars.',
    palette: ['#ff1e38', '#ffffff', '#ff1e38', '#ffe299'],
    motion: 'barber_pole',
    speed: 0.9,
    twinkle: 0.35,
    sparkleColor: '#ffffff',
    source: 'preset',
    zones: {
      truss: { palette: ['#ff1e38', '#ffffff'], motion: 'barber_pole' },
      center: { palette: ['#ff1e38', '#ffffff'], motion: 'barber_pole' },
      wings: { palette: ['#ffd27d', '#fff0cc'], motion: 'flicker_hearth', brightness: 0.8 },
      rim: { palette: ['#ff1e38', '#ffffff'], motion: 'icicle_drip' },
      floor: { palette: ['#ff1e38', '#ffffff'], motion: 'barber_pole' },
      ambient: { palette: ['#12a148', '#ff1e38', '#ffffff'], motion: 'twinkle', twinkle: 0.75 },
    },
  },
  {
    id: 'winter_ice_palace',
    name: '❄️ Ice Palace & Dripping Icicles',
    holidayTag: 'Winter Solstice',
    category: 'winter',
    description: 'Glacial sapphire aurora over roof peaks with animated melting silver-cyan icicles dripping down eaves and columns.',
    palette: ['#0ea5e9', '#67e8f9', '#e0f2fe', '#1d4ed8'],
    motion: 'icicle_drip',
    speed: 1.0,
    twinkle: 0.65,
    sparkleColor: '#ffffff',
    source: 'preset',
    zones: {
      truss: { palette: ['#1d4ed8', '#38bdf8', '#c4f1ff'], motion: 'aurora_wave' },
      center: { palette: ['#38bdf8', '#e0f7ff', '#0284c7'], motion: 'icicle_drip', twinkle: 0.6 },
      rim: { palette: ['#7dd3fc', '#ffffff', '#0284c7'], motion: 'icicle_drip', twinkle: 0.7 },
      wings: { palette: ['#bae6fd', '#38bdf8'], motion: 'twinkle', brightness: 0.75 },
      floor: { palette: ['#0ea5e9', '#e0f2fe'], motion: 'aurora_wave', brightness: 0.8 },
      ambient: { palette: ['#38bdf8', '#ffffff', '#818cf8'], motion: 'twinkle', twinkle: 0.85 },
    },
  },
  {
    id: 'nye_champagne',
    name: '🎆 New Year Champagne & Fireworks',
    holidayTag: "New Year's Eve",
    category: 'winter',
    description: 'Effervescent champagne gold & rose-pearl sparkle on the facade crowned by celebratory midnight fireworks along the roof peaks.',
    palette: ['#ffd700', '#fff4cc', '#f4a261', '#e0aaff'],
    motion: 'fireworks',
    speed: 1.15,
    twinkle: 0.8,
    sparkleColor: '#ffffff',
    source: 'preset',
    zones: {
      truss: { palette: ['#ffd700', '#ffffff', '#ff66c4', '#38bdf8'], motion: 'fireworks' },
      center: { palette: ['#f6c85f', '#fff3c4', '#f4b4a0'], motion: 'twinkle', twinkle: 0.9 },
      wings: { palette: ['#ffd97d', '#fff6dc'], motion: 'lantern_float', brightness: 0.85 },
      rim: { palette: ['#ffe599', '#ffffff'], motion: 'lantern_float' },
      floor: { palette: ['#ffd700', '#f4a261'], motion: 'twinkle', twinkle: 0.7 },
      ambient: { palette: ['#ffd700', '#ffffff', '#c084fc'], motion: 'fireworks' },
    },
  },
  {
    id: 'hanukkah_menorah',
    name: '🕎 Hanukkah Sapphire & Silver',
    holidayTag: 'Hanukkah',
    category: 'winter',
    description: 'Serene royal cobalt blue, celestial sapphire, and glowing silver-white menorah candlelight rising across architectural tiers.',
    palette: ['#1d4ed8', '#3b82f6', '#e2e8f0', '#93c5fd'],
    motion: 'lantern_float',
    speed: 0.7,
    twinkle: 0.55,
    sparkleColor: '#f8fafc',
    source: 'preset',
    zones: {
      truss: { palette: ['#1e40af', '#60a5fa', '#ffffff'], motion: 'twinkle', twinkle: 0.65 },
      center: { palette: ['#1d4ed8', '#ffffff'], motion: 'architectural_pools' },
      wings: { palette: ['#93c5fd', '#ffffff', '#fde68a'], motion: 'flicker_hearth', brightness: 0.9 },
      rim: { palette: ['#2563eb', '#e2e8f0'], motion: 'lantern_float' },
      floor: { palette: ['#1d4ed8', '#93c5fd'], motion: 'architectural_pools' },
      ambient: { palette: ['#3b82f6', '#ffffff'], motion: 'twinkle', twinkle: 0.7 },
    },
  },
  {
    id: 'halloween_manor',
    name: '🎃 Haunted Victorian Manor',
    holidayTag: 'Halloween',
    category: 'autumn',
    description: 'Eerie violet & acid-green mist on the eaves, flickering jack-o-lantern orange windows, and sudden white lightning cracks on the roof!',
    palette: ['#7c3aed', '#ff6b00', '#22c55e', '#4c1d95'],
    motion: 'lightning_storm',
    speed: 1.0,
    twinkle: 0.4,
    sparkleColor: '#e0f2fe',
    source: 'preset',
    zones: {
      truss: { palette: ['#581c87', '#7c3aed', '#3b0764'], motion: 'lightning_storm' },
      center: { palette: ['#6d28d9', '#22c55e', '#ff6b00'], motion: 'aurora_wave' },
      wings: { palette: ['#ff6b00', '#ff9e00', '#cc3300'], motion: 'flicker_hearth', brightness: 1.0 },
      rim: { palette: ['#22c55e', '#6d28d9'], motion: 'icicle_drip' },
      floor: { palette: ['#ff5500', '#7c3aed'], motion: 'flicker_hearth' },
      ambient: { palette: ['#7c3aed', '#22c55e', '#ff6b00'], motion: 'lightning_storm' },
    },
  },
  {
    id: 'autumn_harvest',
    name: '🍂 Autumn Maple & Harvest Hearth',
    holidayTag: 'Thanksgiving / Fall',
    category: 'autumn',
    description: 'Rich maple crimson, burnt pumpkin amber, and golden wheat slowly breathing across eaves like autumn dusk foliage.',
    palette: ['#d95d1e', '#b91c1c', '#f59e0b', '#fbbf24'],
    motion: 'flicker_hearth',
    speed: 0.65,
    twinkle: 0.3,
    sparkleColor: '#fde68a',
    source: 'preset',
    zones: {
      truss: { palette: ['#b91c1c', '#d95d1e', '#f59e0b'], motion: 'aurora_wave' },
      center: { palette: ['#f59e0b', '#ff9f43'], motion: 'architectural_pools', brightness: 0.9 },
      wings: { palette: ['#ffb347', '#ff8c24'], motion: 'flicker_hearth', brightness: 0.9 },
      floor: { palette: ['#d95d1e', '#f59e0b'], motion: 'architectural_pools' },
      ambient: { palette: ['#dc2626', '#ea580c', '#f59e0b', '#eab308'], motion: 'twinkle', twinkle: 0.5 },
    },
  },
  {
    id: 'diwali_diyas',
    name: '🪔 Diwali Festival of Lights',
    holidayTag: 'Diwali',
    category: 'cultural',
    description: 'Warm flickering golden diya oil lamps lining every eave and walkway paired with festive marigold, saffron, and royal magenta gables.',
    palette: ['#ff9f1c', '#ffd166', '#e11d74', '#ff5400'],
    motion: 'flicker_hearth',
    speed: 0.85,
    twinkle: 0.65,
    sparkleColor: '#fff3b0',
    source: 'preset',
    zones: {
      truss: { palette: ['#e11d74', '#ff9f1c', '#ffd166'], motion: 'twinkle', twinkle: 0.7 },
      center: { palette: ['#ffbe0b', '#ff8800', '#fff0a6'], motion: 'flicker_hearth', brightness: 1.0 },
      wings: { palette: ['#ff9f1c', '#e11d74'], motion: 'lantern_float' },
      rim: { palette: ['#ffd166', '#ff5400'], motion: 'lantern_float' },
      floor: { palette: ['#ffbe0b', '#ff6d00'], motion: 'flicker_hearth', brightness: 0.95 },
      ambient: { palette: ['#ff9f1c', '#e11d74', '#ffd166'], motion: 'twinkle', twinkle: 0.8 },
    },
  },
  {
    id: 'lunar_new_year',
    name: '🧧 Lunar New Year Gold Dragon',
    holidayTag: 'Lunar New Year',
    category: 'cultural',
    description: 'Auspicious imperial crimson & molten gold waves sweeping across rooflines like a silk dragon dance with glowing red lantern windows.',
    palette: ['#dc143c', '#ff002b', '#ffd700', '#ff8c00'],
    motion: 'parade_chase',
    speed: 0.95,
    twinkle: 0.5,
    sparkleColor: '#ffe066',
    source: 'preset',
    zones: {
      truss: { palette: ['#dc143c', '#ffd700', '#ff2a2a'], motion: 'parade_chase' },
      center: { palette: ['#dc143c', '#ffd700'], motion: 'parade_chase' },
      wings: { palette: ['#e11d48', '#ff9f1c'], motion: 'lantern_float', brightness: 0.95 },
      rim: { palette: ['#dc143c', '#ffd700'], motion: 'lantern_float' },
      floor: { palette: ['#ff1e38', '#ffd700'], motion: 'architectural_pools' },
      ambient: { palette: ['#dc143c', '#ffd700', '#ff6b00'], motion: 'fireworks' },
    },
  },
  {
    id: 'mardi_gras',
    name: '🎭 Mardi Gras Carnival Parade',
    holidayTag: 'Mardi Gras',
    category: 'cultural',
    description: 'Vibrant Bourbon Street royal purple, gleaming parade gold, and emerald green cascading across the entire home.',
    palette: ['#7e22ce', '#facc15', '#16a34a', '#a855f7'],
    motion: 'parade_chase',
    speed: 1.05,
    twinkle: 0.65,
    sparkleColor: '#fef08a',
    source: 'preset',
  },
  {
    id: 'valentines_rose',
    name: '💘 Velvet Rose & Candlelight',
    holidayTag: "Valentine's Day",
    category: 'spring_summer',
    description: 'Romantic blush rose and deep ruby heartbeat swells accented by warm champagne candlelight sparkles.',
    palette: ['#e11d48', '#fb7185', '#fda4af', '#ffe4b5'],
    motion: 'aurora_wave',
    speed: 0.6,
    twinkle: 0.55,
    sparkleColor: '#fff1f2',
    source: 'preset',
    zones: {
      center: { palette: ['#fb7185', '#ffe4b5'], motion: 'architectural_pools' },
      wings: { palette: ['#e11d48', '#fda4af'], motion: 'flicker_hearth', brightness: 0.85 },
    },
  },
  {
    id: 'st_patricks',
    name: '☘️ Emerald Isle & Liquid Gold',
    holidayTag: "St. Patrick's Day",
    category: 'spring_summer',
    description: 'Lush Irish emerald and shamrock clover aurora waves dotted with lucky glinting gold coin sparkles.',
    palette: ['#047857', '#10b981', '#34d399', '#facc15'],
    motion: 'aurora_wave',
    speed: 0.8,
    twinkle: 0.6,
    sparkleColor: '#fde047',
    source: 'preset',
  },
  {
    id: 'spring_sakura',
    name: '🌸 Spring Sakura & Easter Pastel',
    holidayTag: 'Spring / Easter',
    category: 'spring_summer',
    description: 'Delicate cherry blossom pink petals drifting across soft mint, lilac lavender, and warm morning buttercup.',
    palette: ['#f9a8d4', '#fbcfe8', '#a7f3d0', '#ddd6fe'],
    motion: 'lantern_float',
    speed: 0.65,
    twinkle: 0.45,
    sparkleColor: '#ffffff',
    source: 'preset',
  },
  {
    id: 'july4_fireworks',
    name: '🇺🇸 Independence Day Fireworks',
    holidayTag: '4th of July',
    category: 'spring_summer',
    description: 'Classic red, crisp white, and deep cobalt eaves beneath bursting red-white-and-blue sky fireworks on the peaks and yard.',
    palette: ['#ef233c', '#ffffff', '#1d4ed8'],
    motion: 'fireworks',
    speed: 1.15,
    twinkle: 0.6,
    sparkleColor: '#ffffff',
    source: 'preset',
    zones: {
      truss: { palette: ['#ef233c', '#ffffff', '#2563eb'], motion: 'fireworks' },
      center: { palette: ['#ef233c', '#ffffff', '#1d4ed8'], motion: 'parade_chase' },
      wings: { palette: ['#ffffff', '#2563eb', '#ef233c'], motion: 'twinkle', twinkle: 0.55 },
      rim: { palette: ['#ef233c', '#ffffff', '#1d4ed8'], motion: 'barber_pole' },
      floor: { palette: ['#ef233c', '#ffffff', '#1d4ed8'], motion: 'architectural_pools' },
      ambient: { palette: ['#ef233c', '#ffffff', '#3b82f6'], motion: 'fireworks' },
    },
  },
  {
    id: 'pride_prism',
    name: '🌈 Pride Radiant Prism Wave',
    holidayTag: 'Pride Festival',
    category: 'cultural',
    description: 'Silky high-CRI full-spectrum architectural rainbow ribbon sweeping smoothly across rooflines with diamond-white sparkles.',
    palette: ['#ff2a55', '#ff9500', '#ffd60a', '#22c55e', '#3b82f6', '#a855f7'],
    motion: 'aurora_wave',
    speed: 0.85,
    twinkle: 0.5,
    sparkleColor: '#ffffff',
    source: 'preset',
  },
  {
    id: 'arch_2700k_luxury',
    name: '🏡 2700K Luxury Architectural Eaves',
    holidayTag: 'Everyday Architectural',
    category: 'architectural',
    description: 'Permanent-install Trimlight / JellyFish style: warm 2700K golden downlight pools spaced on peaks and corners with crisp shadow contrast.',
    palette: ['#ffbe76', '#ffd8a8', '#ffaa4c'],
    motion: 'architectural_pools',
    speed: 0.35,
    twinkle: 0.05,
    sparkleColor: '#fff4e0',
    source: 'preset',
    zones: {
      truss: { palette: ['#ffc478', '#ffe3ba'], motion: 'architectural_pools', brightness: 1.0 },
      center: { palette: ['#ffbe76', '#ffe0b2'], motion: 'architectural_pools', brightness: 0.95 },
      wings: { palette: ['#ffbe76'], motion: 'architectural_pools', brightness: 0.65 },
      rim: { palette: ['#ffc985', '#ffaa4c'], motion: 'architectural_pools', brightness: 0.9 },
      floor: { palette: ['#ffbe76', '#ffd8a8'], motion: 'architectural_pools', brightness: 0.85 },
      ambient: { palette: ['#ffbe76', '#22c55e'], motion: 'twinkle', brightness: 0.55, twinkle: 0.2 },
    },
  },
];

export const PROMPT_DESIGN_EXAMPLES: readonly { label: string; prompt: string }[] = [
  {
    label: '🎄 Victorian Gold & Icicles',
    prompt: 'Cozy Victorian Christmas house with warm gold architectural eaves, twinkling emerald and ruby peaks, and icy blue icicles dripping down the columns',
  },
  {
    label: '🎃 Haunted Lightning Manor',
    prompt: 'Spooky Halloween mansion with purple and toxic green eaves, flickering orange jack-o-lantern windows, and white lightning flashes on the roof',
  },
  {
    label: '🪔 Golden Diwali Diyas',
    prompt: 'Festive Diwali celebration with warm flickering golden diya lamps on the eaves and pathway, and vibrant magenta and saffron gables',
  },
  {
    label: '🎆 Backyard 4th of July',
    prompt: '4th of July backyard party with red white and blue roofline parade chase and crackling fireworks bursting over the roof peaks and yard tree',
  },
  {
    label: '🏡 Modern Warm 2700K',
    prompt: 'Luxury minimalist 2700K warm architectural downlights spaced along the gables and eaves with soft emerald uplighting on the yard tree',
  },
];

function hash01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function samplePaletteHex(palette: readonly string[], u: number): RGB {
  if (palette.length === 0) return [1, 0.8, 0.5];
  if (palette.length === 1) return hexToRgb(palette[0]);
  const wrapped = ((u % 1) + 1) % 1;
  const scaled = wrapped * palette.length;
  const i0 = Math.floor(scaled) % palette.length;
  const i1 = (i0 + 1) % palette.length;
  const f = scaled - Math.floor(scaled);
  const c0 = hexToRgb(palette[i0]);
  const c1 = hexToRgb(palette[i1]);
  return [c0[0] + (c1[0] - c0[0]) * f, c0[1] + (c1[1] - c0[1]) * f, c0[2] + (c1[2] - c0[2]) * f];
}

function evalHolidayPixel(
  coord: LedCoord2D,
  ledIndex: number,
  ledCount: number,
  fIdx: number,
  motion: HolidayMotionStyle,
  palette: readonly string[],
  sparkleRgb: RGB,
  speed: number,
  twinkleAmt: number,
  t: number
): RGB {
  const u = ledCount > 1 ? ledIndex / (ledCount - 1) : 0.5;
  const st = t * Math.max(0.15, speed);
  let rgb: RGB;

  switch (motion) {
    case 'architectural_pools': {
      // Spaced architectural downlight cones (like Trimlight/JellyFish): peaks & rhythmic pools!
      const pools = Math.max(2, Math.min(8, Math.round(ledCount / 5)));
      const phase = u * pools;
      const distToPool = Math.abs((phase - Math.floor(phase)) - 0.5) * 2; // 0 at pool center, 1 between
      const cone = Math.exp(-Math.pow(distToPool / 0.36, 2));
      const base = samplePaletteHex(palette, u * 0.5 + st * 0.03);
      const glow = 0.08 + 0.92 * cone;
      rgb = [base[0] * glow, base[1] * glow, base[2] * glow];
      break;
    }

    case 'icicle_drip': {
      // Gravity-accelerated glistening icicle drops sliding downward
      const colSeed = Math.floor(coord.x * 14) + fIdx * 7;
      const dropPhase = (st * (0.65 + hash01(colSeed) * 0.55) + hash01(colSeed + 31)) % 1.35;
      const dripY = dropPhase * 0.95;
      const baseIce = samplePaletteHex(palette, coord.y * 0.8 + st * 0.08);
      const frostBase = 0.25 + 0.35 * (1 - coord.y);
      const distDrop = Math.abs(coord.y - dripY);
      const dropHead = Math.exp(-Math.pow(distDrop / 0.075, 2));
      const tail = coord.y < dripY && dripY - coord.y < 0.22 ? (1 - (dripY - coord.y) / 0.22) * 0.45 : 0;
      const boost = Math.min(1, dropHead + tail);
      rgb = [
        clamp01(baseIce[0] * frostBase + (baseIce[0] * 0.5 + sparkleRgb[0] * 0.5) * boost),
        clamp01(baseIce[1] * frostBase + (baseIce[1] * 0.5 + sparkleRgb[1] * 0.5) * boost),
        clamp01(baseIce[2] * frostBase + (baseIce[2] * 0.5 + sparkleRgb[2] * 0.5) * boost),
      ];
      break;
    }

    case 'barber_pole': {
      // Crisp candy-cane diagonal glide along each architectural segment
      const stripeFreq = Math.max(2, Math.round(ledCount / 6));
      const pos = u * stripeFreq - st * 0.85;
      const idx = Math.floor(((pos % palette.length) + palette.length) % palette.length);
      const frac = pos - Math.floor(pos);
      const nextIdx = (idx + 1) % palette.length;
      const blend = frac > 0.82 ? (frac - 0.82) / 0.18 : 0;
      const c0 = hexToRgb(palette[idx]);
      const c1 = hexToRgb(palette[nextIdx]);
      rgb = [
        c0[0] + (c1[0] - c0[0]) * blend,
        c0[1] + (c1[1] - c0[1]) * blend,
        c0[2] + (c1[2] - c0[2]) * blend,
      ];
      break;
    }

    case 'fireworks': {
      // 3 staggered 2D skyburst firework shells bursting & crackling across the facade!
      const bg = samplePaletteHex(palette, coord.x * 0.6 + st * 0.05);
      let r = bg[0] * 0.14;
      let g = bg[1] * 0.14;
      let b = bg[2] * 0.14;
      for (let s = 0; s < 3; s++) {
        const cycleDur = 2.6 + s * 0.55;
        const cycleNum = Math.floor((st + s * 1.1) / cycleDur);
        const age = ((st + s * 1.1) % cycleDur) / cycleDur; // 0..1
        const cx = 0.18 + hash01(cycleNum * 13 + s * 29) * 0.64;
        const cy = 0.14 + hash01(cycleNum * 19 + s * 41) * 0.36;
        const shellCol = hexToRgb(palette[(cycleNum + s) % palette.length]);

        if (age < 0.22) {
          // Rising rocket trail
          const rocketY = 0.9 - (age / 0.22) * (0.9 - cy);
          const d = Math.hypot(coord.x - cx, coord.y - rocketY);
          const core = Math.exp(-Math.pow(d / 0.05, 2));
          r += (shellCol[0] * 0.5 + 0.5) * core;
          g += (shellCol[1] * 0.5 + 0.5) * core;
          b += (shellCol[2] * 0.5 + 0.5) * core;
        } else {
          // Expanding crackle ring!
          const burstAge = (age - 0.22) / 0.78;
          const radius = burstAge * 0.42;
          const d = Math.hypot(coord.x - cx, coord.y - cy);
          const ring = Math.exp(-Math.pow((d - radius) / 0.065, 2)) * (1 - burstAge);
          const crackle = 0.55 + 0.45 * Math.sin(ledIndex * 11.3 + st * 22 + s * 5);
          const amt = ring * crackle * 1.35;
          r += shellCol[0] * amt + sparkleRgb[0] * ring * (1 - burstAge) * 0.4;
          g += shellCol[1] * amt + sparkleRgb[1] * ring * (1 - burstAge) * 0.4;
          b += shellCol[2] * amt + sparkleRgb[2] * ring * (1 - burstAge) * 0.4;
        }
      }
      rgb = [clamp01(r), clamp01(g), clamp01(b)];
      break;
    }

    case 'flicker_hearth': {
      // Cozy organic diya / candle / fireplace / jack-o-lantern flicker
      const n1 = Math.sin(st * 5.2 + ledIndex * 2.1 + fIdx * 1.7);
      const n2 = Math.sin(st * 11.7 + ledIndex * 4.3);
      const n3 = Math.sin(st * 2.3 + coord.x * 6.0);
      const flicker = clamp01(0.66 + 0.18 * n1 + 0.1 * n2 + 0.08 * n3);
      const base = samplePaletteHex(palette, u * 0.7 + 0.15 * n3 + st * 0.04);
      rgb = [base[0] * flicker, base[1] * flicker, base[2] * flicker];
      break;
    }

    case 'lightning_storm': {
      // Spooky brooding storm fog + sudden realistic double-flash lightning bolts!
      const fog = samplePaletteHex(palette, coord.x * 0.9 + Math.sin(st * 0.4 + coord.y * 3) * 0.25 + st * 0.06);
      const fogAmt = 0.34 + 0.18 * Math.sin(st * 1.2 + coord.x * 5);
      const boltSlot = Math.floor(st * 0.55);
      const boltLocal = (st * 0.55) % 1;
      const shouldStrike = hash01(boltSlot * 37 + 11) > 0.42;
      let flash = 0;
      if (shouldStrike) {
        const boltX = 0.15 + hash01(boltSlot * 71 + 3) * 0.7;
        const spatial = Math.exp(-Math.pow((coord.x - boltX) / 0.28, 2));
        if (boltLocal < 0.06) flash = 1.0 * spatial;
        else if (boltLocal > 0.09 && boltLocal < 0.16) flash = 0.85 * spatial;
      }
      rgb = [
        clamp01(fog[0] * fogAmt + sparkleRgb[0] * flash),
        clamp01(fog[1] * fogAmt + sparkleRgb[1] * flash),
        clamp01(fog[2] * fogAmt + sparkleRgb[2] * flash),
      ];
      break;
    }

    case 'parade_chase': {
      // Directional festive comet/dragon parade wave
      const wavePos = u * 2.5 - st * 0.75;
      const base = samplePaletteHex(palette, wavePos);
      const pulse = 0.55 + 0.45 * Math.pow(0.5 + 0.5 * Math.sin(wavePos * Math.PI * 2), 1.6);
      rgb = [base[0] * pulse, base[1] * pulse, base[2] * pulse];
      break;
    }

    case 'lantern_float': {
      // Gentle warm glowing lanterns drifting upward across the house
      const drift = coord.y * 1.4 + st * 0.22 + Math.sin(coord.x * 5 + st * 0.5) * 0.15;
      const base = samplePaletteHex(palette, drift);
      const pocket = 0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin((coord.x * 8 + coord.y * 4 + st * 0.9) * Math.PI), 2);
      rgb = [base[0] * pocket, base[1] * pocket, base[2] * pocket];
      break;
    }

    case 'aurora_wave': {
      // Smooth 2D architectural color ribbon sweeping across the facade
      const phase = coord.x * 0.85 + coord.y * 0.35 - st * 0.14 + Math.sin(st * 0.5 + coord.x * 4) * 0.12;
      const base = samplePaletteHex(palette, phase);
      const shimmer = 0.72 + 0.28 * Math.sin(st * 1.1 + coord.x * 7 - coord.y * 4);
      rgb = [base[0] * shimmer, base[1] * shimmer, base[2] * shimmer];
      break;
    }

    case 'twinkle':
    default: {
      // Rich jewel-toned ornaments gently breathing across every pixel
      const colorIdx = (ledIndex + fIdx * 3) % palette.length;
      const base = hexToRgb(palette[colorIdx]);
      const breath = 0.52 + 0.48 * Math.sin(st * (1.2 + hash01(ledIndex * 17 + fIdx) * 1.6) + hash01(ledIndex * 31) * 6.28);
      rgb = [base[0] * breath, base[1] * breath, base[2] * breath];
      break;
    }
  }

  // Optional crisp starlight sparkle glints layered on top
  if (twinkleAmt > 0.02) {
    const spPhase = Math.sin(st * (3.1 + hash01(ledIndex * 23 + fIdx * 9) * 3.5) + hash01(ledIndex * 53 + fIdx) * 6.28);
    if (spPhase > 0.92 - twinkleAmt * 0.14) {
      const glint = Math.pow((spPhase - (0.92 - twinkleAmt * 0.14)) / (0.08 + twinkleAmt * 0.14), 2) * twinkleAmt;
      rgb = [
        clamp01(rgb[0] + sparkleRgb[0] * glint * 0.85),
        clamp01(rgb[1] + sparkleRgb[1] * glint * 0.85),
        clamp01(rgb[2] + sparkleRgb[2] * glint * 0.85),
      ];
    }
  }

  return rgb;
}

/**
 * Renders any Holiday, Cultural Festival, Architectural, or AI-Prompted Lighting Design
 * natively in 2D across all House & Stage fixtures, returning both visual preview data
 * and the linear hardware primaryPixels array for physical LED control!
 */
export function renderHolidayDesignOnStage(
  fixtures: readonly StageFixture[],
  design: HolidayLightingDesign,
  t: number
): { rendered: RenderedStageFixture[]; primaryPixels: RGB[] } {
  const sparkleRgb = hexToRgb(design.sparkleColor || '#ffffff');
  const rendered: RenderedStageFixture[] = [];
  const primaryPixels: RGB[] = [];

  for (let fIdx = 0; fIdx < fixtures.length; fIdx++) {
    const fix = fixtures[fIdx];
    const coords = computeFixtureLedCoords(fix);
    const zoneRule = design.zones?.[fix.group];
    const palette = zoneRule?.palette && zoneRule.palette.length > 0 ? zoneRule.palette : design.palette;
    const motion = zoneRule?.motion || design.motion;
    const zBright = zoneRule?.brightness ?? 1.0;
    const zTwinkle = zoneRule?.twinkle ?? design.twinkle;

    const pixels: RGB[] = new Array(coords.length);
    for (let i = 0; i < coords.length; i++) {
      if (!fix.enabled) {
        pixels[i] = [0, 0, 0];
        continue;
      }
      const c = evalHolidayPixel(
        coords[i],
        i,
        coords.length,
        fIdx,
        motion,
        palette,
        sparkleRgb,
        design.speed,
        zTwinkle,
        t
      );
      pixels[i] = [clamp01(c[0] * zBright), clamp01(c[1] * zBright), clamp01(c[2] * zBright)];
    }

    const baseAng = ((fix.rotation + 90) * Math.PI) / 180;
    const sweep = Math.sin(t * 0.65 * Math.max(0.3, design.speed) + fIdx * 1.3) * 0.35;
    rendered.push({
      fixture: fix,
      coords,
      pixels,
      beamAngleRad: baseAng + sweep,
    });

    if (fix.outputTarget === 'primary' && fix.enabled) {
      for (let i = 0; i < pixels.length; i++) {
        primaryPixels.push(pixels[i]);
      }
    }
  }

  return { rendered, primaryPixels };
}

function isValidHex(val: unknown): val is string {
  return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim());
}

function sanitizePalette(arr: unknown, fallback: string[]): string[] {
  if (!Array.isArray(arr)) return fallback;
  const clean = arr.filter(isValidHex).map((s) => s.trim().toLowerCase());
  return clean.length > 0 ? clean.slice(0, 6) : fallback;
}

export function normalizePromptedDesign(
  raw: any,
  promptText: string,
  source: AiProviderKind
): HolidayLightingDesign {
  const palette = sanitizePalette(raw?.palette, ['#ffb85c', '#0e8a3e', '#d91e36']);
  const motion: HolidayMotionStyle = VALID_MOTIONS.has(raw?.motion) ? raw.motion : 'twinkle';
  const speed = Math.max(0.2, Math.min(2.5, Number(raw?.speed) || 0.85));
  const twinkle = Math.max(0, Math.min(1, Number(raw?.twinkle ?? 0.5)));
  const sparkleColor = isValidHex(raw?.sparkleColor) ? raw.sparkleColor : '#ffffff';

  const zones: Partial<Record<StageGroupRole, HolidayZoneRule>> = {};
  if (raw?.zones && typeof raw.zones === 'object') {
    for (const grp of VALID_GROUPS) {
      const z = raw.zones[grp];
      if (z && typeof z === 'object') {
        zones[grp] = {
          palette: sanitizePalette(z.palette, palette),
          motion: VALID_MOTIONS.has(z.motion) ? z.motion : undefined,
          brightness: typeof z.brightness === 'number' ? Math.max(0.15, Math.min(1.2, z.brightness)) : undefined,
          twinkle: typeof z.twinkle === 'number' ? Math.max(0, Math.min(1, z.twinkle)) : undefined,
        };
      }
    }
  }

  return {
    id: `ai-design-${Date.now()}`,
    name:
      typeof raw?.name === 'string' && raw.name.trim()
        ? raw.name.trim().slice(0, 48)
        : `✨ ${promptText.trim().slice(0, 34) || 'Custom AI Design'}`,
    holidayTag: typeof raw?.holidayTag === 'string' && raw.holidayTag.trim() ? raw.holidayTag.trim().slice(0, 28) : 'Custom AI',
    category: 'custom',
    description:
      typeof raw?.description === 'string' && raw.description.trim()
        ? raw.description.trim().slice(0, 200)
        : `AI-designed lighting scene for: "${promptText.trim().slice(0, 120)}"`,
    palette,
    motion,
    speed,
    twinkle,
    sparkleColor,
    zones: Object.keys(zones).length > 0 ? zones : undefined,
    source,
    promptUsed: promptText.trim(),
  };
}

/**
 * Smart zero-token natural language design synthesizer (works offline & as instant fallback).
 * Understands holidays, color palettes, motions, speed adjectives, and architectural zones!
 */
export function buildOfflinePromptDesign(promptText: string): HolidayLightingDesign {
  const q = promptText.toLowerCase();

  // Extract explicit color mentions
  const colorMap: Array<[RegExp, string]> = [
    [/warm\s*gold|2700k|incandescent|candle|amber|warm\s*white/, '#ffb85c'],
    [/gold|marigold|yellow|champagne/, '#ffd166'],
    [/crimson|ruby|red|peppermint/, '#e11d48'],
    [/emerald|pine|evergreen|shamrock|green|mint/, '#10b981'],
    [/icy|ice|glacier|cyan|frost|arctic/, '#38bdf8'],
    [/sapphire|cobalt|royal\s*blue|blue/, '#2563eb'],
    [/purple|violet|amethyst|haunted/, '#8b5cf6'],
    [/magenta|fuchsia|pink|rose|sakura|blush/, '#ec4899'],
    [/orange|pumpkin|saffron|sunset|copper/, '#ff6b00'],
    [/white|snow|silver|pearl/, '#f8fafc'],
  ];
  const pickedColors: string[] = [];
  for (const [rx, hex] of colorMap) {
    if (rx.test(q) && !pickedColors.includes(hex)) pickedColors.push(hex);
  }

  // Check if prompt aligns with a known holiday base
  let basePreset: HolidayLightingDesign | null = null;
  if (/christmas|xmas|victorian|candy\s*cane|santa|north\s*pole/.test(q)) {
    basePreset = /candy|peppermint/.test(q) ? HOLIDAY_DESIGNS[1] : HOLIDAY_DESIGNS[0];
  } else if (/halloween|spooky|haunted|ghost|pumpkin/.test(q)) {
    basePreset = HOLIDAY_DESIGNS[5];
  } else if (/diwali|diya|saffron/.test(q)) {
    basePreset = HOLIDAY_DESIGNS[7];
  } else if (/lunar|chinese|dragon|lantern/.test(q)) {
    basePreset = HOLIDAY_DESIGNS[8];
  } else if (/july|4th|independence|patriotic|america/.test(q)) {
    basePreset = HOLIDAY_DESIGNS[13];
  } else if (/new\s*year|midnight|champagne/.test(q)) {
    basePreset = HOLIDAY_DESIGNS[3];
  } else if (/hanukkah|menorah/.test(q)) {
    basePreset = HOLIDAY_DESIGNS[4];
  } else if (/winter|ice|icicle|frozen|solstice/.test(q)) {
    basePreset = HOLIDAY_DESIGNS[2];
  } else if (/autumn|fall|thanksgiving|harvest|maple/.test(q)) {
    basePreset = HOLIDAY_DESIGNS[6];
  } else if (/valentine|romantic|love/.test(q)) {
    basePreset = HOLIDAY_DESIGNS[10];
  } else if (/patrick|irish|clover/.test(q)) {
    basePreset = HOLIDAY_DESIGNS[11];
  } else if (/spring|sakura|easter|blossom|pastel/.test(q)) {
    basePreset = HOLIDAY_DESIGNS[12];
  } else if (/pride|rainbow|prism/.test(q)) {
    basePreset = HOLIDAY_DESIGNS[14];
  } else if (/mardi\s*gras|carnival/.test(q)) {
    basePreset = HOLIDAY_DESIGNS[9];
  } else if (/architectural|downlight|minimalist|modern|trimlight|jellyfish|2700k/.test(q)) {
    basePreset = HOLIDAY_DESIGNS[15];
  }

  // Detect explicit motion keywords
  let motion: HolidayMotionStyle = basePreset?.motion || 'twinkle';
  if (/firework|burst|crackle/.test(q)) motion = 'fireworks';
  else if (/icicle|drip|melt/.test(q)) motion = 'icicle_drip';
  else if (/lightning|storm|thunder/.test(q)) motion = 'lightning_storm';
  else if (/candy|barber|stripe/.test(q)) motion = 'barber_pole';
  else if (/downlight|pool|architectural|minimalist/.test(q)) motion = 'architectural_pools';
  else if (/flicker|candle|diya|hearth|fireplace|flame/.test(q)) motion = 'flicker_hearth';
  else if (/parade|chase|dragon/.test(q)) motion = 'parade_chase';
  else if (/lantern|float|petal|drift/.test(q)) motion = 'lantern_float';
  else if (/aurora|wave|ribbon|wash/.test(q)) motion = 'aurora_wave';
  else if (/twinkle|sparkle|starlight/.test(q)) motion = 'twinkle';

  let speed = basePreset?.speed ?? 0.8;
  if (/slow|calm|gentle|cozy|serene|subtle/.test(q)) speed = 0.5;
  else if (/fast|energetic|party|lively|rapid/.test(q)) speed = 1.3;

  const palette =
    pickedColors.length >= 2
      ? pickedColors.slice(0, 5)
      : pickedColors.length === 1
        ? [pickedColors[0], ...(basePreset?.palette.slice(0, 2) || ['#ffe4b5', '#38bdf8'])]
        : basePreset?.palette
          ? [...basePreset.palette]
          : ['#ffb85c', '#38bdf8', '#f43f5e'];

  // Apply smart zone customizations if specific architectural words appear!
  const zones: Partial<Record<StageGroupRole, HolidayZoneRule>> = basePreset?.zones
    ? JSON.parse(JSON.stringify(basePreset.zones))
    : {};
  if (/icicle/.test(q) && /column|pillar|eave/.test(q)) {
    zones.rim = { palette: ['#38bdf8', '#e0f2fe', '#0284c7'], motion: 'icicle_drip', twinkle: 0.7 };
  }
  if (/lightning/.test(q) && /roof|peak|gable/.test(q)) {
    zones.truss = { palette: ['#581c87', '#7c3aed'], motion: 'lightning_storm' };
  }
  if (/firework/.test(q) && /roof|peak|sky|tree/.test(q)) {
    zones.truss = { palette, motion: 'fireworks' };
  }
  if (/warm|gold|2700k/.test(q) && /eave|soffit/.test(q)) {
    zones.center = { palette: ['#ffbe76', '#ffe4b5'], motion: 'architectural_pools', brightness: 0.95 };
  }

  return {
    id: `offline-design-${Date.now()}`,
    name: `✨ ${promptText.trim().slice(0, 34) || 'Custom Architectural Show'}`,
    holidayTag: basePreset?.holidayTag || 'Custom Prompt',
    category: 'custom',
    description: `Synthesized locally (${HOLIDAY_MOTION_LABELS[motion]}) from your prompt: "${promptText.trim().slice(0, 120)}"`,
    palette,
    motion,
    speed,
    twinkle: /sparkle|twinkle|glitter/.test(q) ? 0.75 : basePreset?.twinkle ?? 0.45,
    sparkleColor: '#ffffff',
    zones: Object.keys(zones).length > 0 ? zones : undefined,
    source: 'offline',
    promptUsed: promptText.trim(),
  };
}

export function buildHolidayDesignPrompt(promptText: string, layoutName: string): string {
  return [
    `You are an award-winning architectural & holiday exterior lighting designer (like JellyFish / xLights / Disney Imagineering).`,
    `Design a cohesive multi-zone LED lighting look for a "${layoutName}" layout based on this user prompt: "${promptText.trim()}".`,
    `Zone roles map to: truss (roof peaks/gables), center (main eaves/soffits), wings (windows/garage), rim (porch columns/pillars), floor (pathway/patio), ambient (yard trees/foliage).`,
    `Return ONLY minified single-line valid JSON (no markdown):`,
    `Allowed motion IDs: twinkle|icicle_drip|barber_pole|fireworks|flicker_hearth|aurora_wave|lightning_storm|architectural_pools|parade_chase|lantern_float`,
    `Schema: {"name":"Short Festive Title","holidayTag":"Holiday/Theme","description":"1 vivid sentence explaining how each architectural zone is lit","palette":["#hex1","#hex2","#hex3"],"motion":"...","speed":0.85,"twinkle":0.55,"sparkleColor":"#ffffff","zones":{"truss":{"palette":["#hex"],"motion":"..."},"center":{"palette":["#hex"],"motion":"..."},"wings":{"palette":["#hex"],"motion":"..."},"rim":{"palette":["#hex"],"motion":"..."},"floor":{"palette":["#hex"],"motion":"..."},"ambient":{"palette":["#hex"],"motion":"..."}}}`,
  ].join('\n');
}

function extractJsonSafe(rawText: string): any {
  const cleaned = String(rawText || '').replace(/```json|```/gi, '').trim();
  const s = cleaned.indexOf('{');
  const e = cleaned.lastIndexOf('}');
  if (s === -1 || e <= s) throw new Error('AI response did not contain JSON');
  return JSON.parse(cleaned.slice(s, e + 1));
}

function readCachedPromptDesign(key: string): HolidayLightingDesign | null {
  try {
    const raw = localStorage.getItem(PROMPT_DESIGN_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw)[key] || null;
  } catch {
    return null;
  }
}

function writeCachedPromptDesign(key: string, design: HolidayLightingDesign): void {
  try {
    const raw = localStorage.getItem(PROMPT_DESIGN_CACHE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[key] = design;
    const keys = Object.keys(map);
    if (keys.length > 30) delete map[keys[0]];
    localStorage.setItem(PROMPT_DESIGN_CACHE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function loadSavedHolidayDesigns(): HolidayLightingDesign[] {
  try {
    const raw = localStorage.getItem(SAVED_DESIGNS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function saveHolidayDesignList(list: HolidayLightingDesign[]): void {
  try {
    localStorage.setItem(SAVED_DESIGNS_KEY, JSON.stringify(list.slice(0, 30)));
  } catch {
    // ignore
  }
}

export async function generatePromptedLightingDesign(
  promptText: string,
  layoutName: string,
  config: AiDirectorConfig
): Promise<{ design: HolidayLightingDesign; statusNote: string }> {
  const cleanPrompt = promptText.trim() || 'Cozy warm 2700K architectural Christmas eaves with twinkling tree';
  const cacheKey = `${config.provider}::${layoutName}::${cleanPrompt.toLowerCase().slice(0, 140)}`;

  const cached = readCachedPromptDesign(cacheKey);
  if (cached) {
    return { design: cached, statusNote: '⚡ Loaded prompted design from browser cache (0 tokens!)' };
  }

  if (config.provider === 'offline') {
    const design = buildOfflinePromptDesign(cleanPrompt);
    writeCachedPromptDesign(cacheKey, design);
    return { design, statusNote: '✨ Synthesized locally (Offline Smart Designer, 0 tokens)' };
  }

  const aiPrompt = buildHolidayDesignPrompt(cleanPrompt, layoutName);

  try {
    if (config.provider === 'cloudflare') {
      const url = config.cloudflareUrl.trim().replace(/\/+$/, '');
      if (!url) throw new Error('Configure your Cloudflare Worker URL in Music Reactive -> AI Director (or use Offline mode)');
      const res = await fetch(`${url}/api/design`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: cleanPrompt,
          layoutName,
          model: config.cloudflareModel || '@cf/meta/llama-3.1-8b-instruct-fast',
        }),
      });
      if (!res.ok) throw new Error(`Cloudflare Worker HTTP ${res.status}`);
      const data = await res.json();
      const design = normalizePromptedDesign(data.design || data, cleanPrompt, 'cloudflare');
      writeCachedPromptDesign(cacheKey, design);
      return {
        design,
        statusNote: data.cached
          ? '☁️ Cloudflare KV Cache HIT (0 Neurons!)'
          : `☁️ Pre-visualized via Cloudflare Workers AI (${data.model || 'Llama-3.1-8B'})`,
      };
    }

    if (config.provider === 'gemini') {
      const key = config.apiKey.trim();
      if (!key) throw new Error('Add your free Gemini API key in AI Director first');
      const model = (config.customModel || 'gemini-2.0-flash-lite').trim();
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: aiPrompt }] }],
          generationConfig: { maxOutputTokens: 700, temperature: 0.5, responseMimeType: 'application/json' },
        }),
      });
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const design = normalizePromptedDesign(extractJsonSafe(text), cleanPrompt, 'gemini');
      writeCachedPromptDesign(cacheKey, design);
      return { design, statusNote: `💎 Pre-visualized via Google ${model}` };
    }

    if (config.provider === 'groq' || config.provider === 'openai_compat') {
      const key = config.apiKey.trim();
      if (!key) throw new Error(`Add your ${config.provider.toUpperCase()} API key first`);
      const baseUrl =
        config.provider === 'groq'
          ? 'https://api.groq.com/openai/v1'
          : (config.customBaseUrl || 'https://openrouter.ai/api/v1').trim().replace(/\/+$/, '');
      const model =
        config.customModel.trim() ||
        (config.provider === 'groq' ? 'llama-3.1-8b-instant' : 'meta-llama/llama-3.3-70b-instruct:free');
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: 'Output strictly valid minified JSON matching the requested architectural lighting schema.' },
            { role: 'user', content: aiPrompt },
          ],
          max_tokens: 720,
          temperature: 0.5,
        }),
      });
      if (!res.ok) throw new Error(`${config.provider} HTTP ${res.status}`);
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content || '';
      const design = normalizePromptedDesign(extractJsonSafe(text), cleanPrompt, config.provider);
      writeCachedPromptDesign(cacheKey, design);
      return { design, statusNote: `⚡ Pre-visualized via ${model}` };
    }

    if (config.provider === 'ollama') {
      const base = (config.ollamaUrl || 'http://localhost:11434').trim().replace(/\/+$/, '');
      const model = (config.ollamaModel || 'llama3.2').trim();
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          format: 'json',
          messages: [{ role: 'user', content: aiPrompt }],
        }),
      });
      if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
      const data = await res.json();
      const text = data?.message?.content || '';
      const design = normalizePromptedDesign(extractJsonSafe(text), cleanPrompt, 'ollama');
      writeCachedPromptDesign(cacheKey, design);
      return { design, statusNote: `🖥️ Pre-visualized locally via Ollama (${model})` };
    }
  } catch (err: any) {
    const fallback = buildOfflinePromptDesign(cleanPrompt);
    return {
      design: fallback,
      statusNote: `⚠️ ${err?.message || 'AI request failed'} — smoothly previewed with Offline Smart Designer`,
    };
  }

  const fallback = buildOfflinePromptDesign(cleanPrompt);
  return { design: fallback, statusNote: '✨ Offline Smart Designer' };
}
