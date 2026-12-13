import {
  AudioAnalysisFrame,
  ConcertRigConfig,
  RGB,
  StageFixture,
  StageFixtureKind,
  StageGroupRole,
} from '../types';
import { clamp01, hexToRgb } from './math';
import { CONCERT_PALETTES } from './concertRig';

export interface LedCoord2D {
  x: number; // 0..1
  y: number; // 0..1
}

export interface RenderedStageFixture {
  fixture: StageFixture;
  coords: LedCoord2D[];
  pixels: RGB[];
  beamAngleRad: number; // used by moving_head & spot volumetric cones
}

export const STAGE_GROUP_COLORS: Record<StageGroupRole, string> = {
  center: '#00e5ff',
  wings: '#f43f5e',
  truss: '#fbbf24',
  floor: '#10b981',
  rim: '#a855f7',
  ambient: '#38bdf8',
};

export function createStagePreset(presetKey: string): StageFixture[] {
  const mk = (
    idx: number,
    name: string,
    kind: StageFixtureKind,
    group: StageGroupRole,
    ledCount: number,
    x: number,
    y: number,
    width: number,
    height: number,
    rotation = 0,
    outputTarget: StageFixture['outputTarget'] = 'primary',
    dmxUniverse = 0,
    dmxChannel = 1
  ): StageFixture => ({
    id: `fix-${presetKey}-${idx}`,
    name,
    kind,
    group,
    ledCount,
    x,
    y,
    width,
    height,
    rotation,
    outputTarget,
    dmxUniverse,
    dmxChannel,
    enabled: true,
  });

  if (presetKey === 'red_rocks_stage') {
    return [
      mk(1, 'Canyon Arch', 'arch', 'rim', 36, 0.5, 0.24, 0.72, 0.28, 0, 'artnet', 0, 1),
      mk(2, 'Overhead Truss', 'strip', 'truss', 24, 0.5, 0.34, 0.56, 0.04, 0, 'primary', 0, 109),
      mk(3, 'Left Tower', 'strip', 'wings', 24, 0.14, 0.56, 0.34, 0.04, 90, 'primary', 0, 181),
      mk(4, 'Right Tower', 'strip', 'wings', 24, 0.86, 0.56, 0.34, 0.04, 90, 'primary', 0, 253),
      mk(5, 'Stage Deck Wash', 'strip', 'floor', 24, 0.5, 0.84, 0.68, 0.04, 0, 'primary', 0, 325),
      mk(6, 'Moving Head L', 'moving_head', 'truss', 1, 0.26, 0.36, 0.05, 0.05, 18, 'artnet', 1, 1),
      mk(7, 'Moving Head C', 'moving_head', 'center', 1, 0.5, 0.36, 0.05, 0.05, 0, 'artnet', 1, 17),
      mk(8, 'Moving Head R', 'moving_head', 'truss', 1, 0.74, 0.36, 0.05, 0.05, -18, 'artnet', 1, 33),
    ];
  }

  if (presetKey === 'smart_living_room') {
    return [
      mk(1, 'TV Ambilight Arch', 'arch', 'center', 48, 0.5, 0.44, 0.46, 0.22, 0, 'primary', 0, 1),
      mk(2, 'Ceiling Cove Strip', 'strip', 'truss', 36, 0.5, 0.14, 0.82, 0.04, 0, 'wled', 0, 1),
      mk(3, 'Govee Floor Lamp L', 'spot', 'wings', 12, 0.13, 0.68, 0.08, 0.24, 0, 'govee', 0, 1),
      mk(4, 'LIFX Floor Lamp R', 'spot', 'wings', 12, 0.87, 0.68, 0.08, 0.24, 0, 'lifx', 0, 1),
      mk(5, 'Home Assistant Ambient', 'strip', 'floor', 24, 0.5, 0.86, 0.72, 0.04, 0, 'ha', 0, 1),
    ];
  }

  if (presetKey === 'classic_house') {
    return [
      mk(1, 'Main Roof Gable', 'gable', 'truss', 32, 0.44, 0.28, 0.44, 0.2, 0, 'primary', 0, 1),
      mk(2, 'Garage Roof Peak', 'gable', 'truss', 20, 0.74, 0.44, 0.24, 0.13, 0, 'primary', 0, 97),
      mk(3, 'Main Facade Eaves', 'strip', 'center', 36, 0.44, 0.46, 0.44, 0.03, 0, 'primary', 0, 157),
      mk(4, 'Porch Column Left', 'strip', 'rim', 14, 0.3, 0.65, 0.22, 0.03, 90, 'primary', 0, 265),
      mk(5, 'Porch Column Right', 'strip', 'rim', 14, 0.56, 0.65, 0.22, 0.03, 90, 'primary', 0, 307),
      mk(6, 'Upper Window Trim', 'window', 'wings', 16, 0.44, 0.34, 0.1, 0.11, 0, 'wled', 0, 1),
      mk(7, 'Garage Arch Trim', 'window', 'wings', 24, 0.74, 0.65, 0.2, 0.2, 0, 'wled', 0, 49),
      mk(8, 'Front Lawn Pathway', 'pathway', 'floor', 12, 0.44, 0.87, 0.48, 0.08, 0, 'govee', 0, 1),
      mk(9, 'Front Yard Tree', 'tree', 'ambient', 36, 0.13, 0.63, 0.16, 0.34, 0, 'wled', 1, 1),
    ];
  }

  if (presetKey === 'modern_home') {
    return [
      mk(1, 'Upper Cantilever Roof', 'strip', 'truss', 36, 0.45, 0.22, 0.52, 0.03, 0, 'primary', 0, 1),
      mk(2, 'Main Soffit Eaves', 'strip', 'center', 40, 0.52, 0.48, 0.68, 0.03, 0, 'primary', 0, 109),
      mk(3, 'Panoramic Glass Frame', 'window', 'wings', 28, 0.46, 0.35, 0.34, 0.17, 0, 'wled', 0, 1),
      mk(4, 'Left Architectural Pillar', 'strip', 'rim', 16, 0.22, 0.65, 0.26, 0.03, 90, 'primary', 0, 229),
      mk(5, 'Right Architectural Pillar', 'strip', 'rim', 16, 0.82, 0.65, 0.26, 0.03, 90, 'primary', 0, 277),
      mk(6, 'Patio & Pool Perimeter', 'pathway', 'floor', 24, 0.52, 0.86, 0.7, 0.06, 0, 'govee', 0, 1),
      mk(7, 'Courtyard Accent Tree', 'tree', 'ambient', 28, 0.11, 0.64, 0.14, 0.3, 0, 'ha', 0, 1),
    ];
  }

  if (presetKey === 'holiday_yard') {
    return [
      mk(1, 'Grand Holiday Roofline', 'gable', 'truss', 40, 0.55, 0.27, 0.54, 0.22, 0, 'primary', 0, 1),
      mk(2, 'Lower Porch Eaves', 'strip', 'center', 36, 0.55, 0.47, 0.54, 0.03, 0, 'primary', 0, 121),
      mk(3, 'Giant Lawn Mega-Tree', 'tree', 'ambient', 56, 0.19, 0.59, 0.23, 0.46, 0, 'wled', 0, 1),
      mk(4, 'Front Wreath Ring', 'ring', 'wings', 20, 0.55, 0.62, 0.12, 0.15, 0, 'primary', 0, 229),
      mk(5, 'Holiday Matrix Sign', 'matrix', 'truss', 24, 0.55, 0.36, 0.18, 0.1, 0, 'ddp', 0, 1),
      mk(6, 'Candy-Cane Walkway', 'pathway', 'floor', 16, 0.56, 0.88, 0.62, 0.08, 0, 'govee', 0, 1),
      mk(7, 'Right Yard Accent Tree', 'tree', 'rim', 28, 0.88, 0.66, 0.14, 0.3, 0, 'lifx', 0, 1),
    ];
  }

  if (presetKey === 'dj_booth') {
    return [
      mk(1, 'LED Matrix Wall', 'matrix', 'center', 48, 0.5, 0.34, 0.44, 0.26, 0, 'ddp', 0, 1),
      mk(2, 'Sub Ring Left', 'ring', 'wings', 24, 0.18, 0.54, 0.18, 0.18, 0, 'primary', 0, 1),
      mk(3, 'Sub Ring Right', 'ring', 'wings', 24, 0.82, 0.54, 0.18, 0.18, 0, 'primary', 0, 73),
      mk(4, 'DJ Booth Front', 'strip', 'floor', 24, 0.5, 0.78, 0.54, 0.04, 0, 'primary', 0, 145),
      mk(5, 'Overhead Beam L', 'moving_head', 'truss', 1, 0.3, 0.14, 0.05, 0.05, 20, 'sacn', 1, 1),
      mk(6, 'Overhead Beam R', 'moving_head', 'truss', 1, 0.7, 0.14, 0.05, 0.05, -20, 'sacn', 1, 17),
    ];
  }

  // Default: 5x24_desk (matches user's exact 5x24 = 120 LED hardware chain!)
  return [
    mk(1, 'Strip 1 (Top Truss)', 'strip', 'truss', 24, 0.5, 0.16, 0.72, 0.04, 0, 'primary', 0, 1),
    mk(2, 'Strip 2 (Left Wing)', 'strip', 'wings', 24, 0.16, 0.5, 0.44, 0.04, 90, 'primary', 0, 73),
    mk(3, 'Strip 3 (Center Bar)', 'strip', 'center', 24, 0.5, 0.5, 0.5, 0.04, 0, 'primary', 0, 145),
    mk(4, 'Strip 4 (Right Wing)', 'strip', 'wings', 24, 0.84, 0.5, 0.44, 0.04, 90, 'primary', 0, 217),
    mk(5, 'Strip 5 (Floor Desk)', 'strip', 'floor', 24, 0.5, 0.84, 0.72, 0.04, 0, 'primary', 0, 289),
  ];
}

/**
 * Classic and canvas previews sample at most 300 coordinates by default.
 * The Studio output engine requests the full pixel count once during setup.
 */
export function computeFixtureLedCoords(fixture: import('../types').ProjectedFixture, maxPixels = 300): LedCoord2D[] {
  const n = Math.max(1, Math.min(maxPixels, Math.round(fixture.ledCount)));
  const path=fixture.projection;
  if(path?.length===fixture.ledCount){
    return path.length===n?path:Array.from({length:n},(_,i)=>path[Math.round(i*(path.length-1)/Math.max(1,n-1))]);
  }
  const rad = (fixture.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rotatePt = (dx: number, dy: number): LedCoord2D => ({
    x: clamp01(fixture.x + dx * cos - dy * sin),
    y: clamp01(fixture.y + dx * sin + dy * cos),
  });

  if (fixture.kind === 'spot' || fixture.kind === 'moving_head') {
    if (n === 1) return [{ x: clamp01(fixture.x), y: clamp01(fixture.y) }];
    // Vertical bar/column of LEDs inside a floor lamp / spot
    return Array.from({ length: n }, (_, i) => {
      const f = n > 1 ? i / (n - 1) - 0.5 : 0;
      return rotatePt(0, f * fixture.height);
    });
  }

  if (fixture.kind === 'ring') {
    const rx = fixture.width * 0.5;
    const ry = fixture.height * 0.5;
    return Array.from({ length: n }, (_, i) => {
      const ang = (i / n) * Math.PI * 2 + rad - Math.PI / 2;
      return {
        x: clamp01(fixture.x + Math.cos(ang) * rx),
        y: clamp01(fixture.y + Math.sin(ang) * ry),
      };
    });
  }

  if (fixture.kind === 'arch') {
    const rx = fixture.width * 0.5;
    const ry = fixture.height;
    return Array.from({ length: n }, (_, i) => {
      const u = n > 1 ? i / (n - 1) : 0.5;
      const dx = (u - 0.5) * 2 * rx;
      const dy = (0.5 - Math.sin(u * Math.PI)) * ry;
      return rotatePt(dx, dy);
    });
  }

  if (fixture.kind === 'matrix') {
    const cols = Math.max(2, Math.round(Math.sqrt(n * (fixture.width / Math.max(0.05, fixture.height)))));
    const rows = Math.max(1, Math.ceil(n / cols));
    const coords: LedCoord2D[] = [];
    for (let i = 0; i < n; i++) {
      const r = Math.floor(i / cols);
      const cRaw = i % cols;
      const c = r % 2 === 1 ? cols - 1 - cRaw : cRaw; // Serpentine LED matrix wiring
      const dx = cols > 1 ? (c / (cols - 1) - 0.5) * fixture.width : 0;
      const dy = rows > 1 ? (r / (rows - 1) - 0.5) * fixture.height : 0;
      coords.push(rotatePt(dx, dy));
    }
    return coords;
  }

  if (fixture.kind === 'gable') {
    // Inverted-V pitched roof peak: left eave -> ridge apex -> right eave
    const halfW = fixture.width * 0.5;
    const halfH = fixture.height * 0.5;
    return Array.from({ length: n }, (_, i) => {
      const u = n > 1 ? i / (n - 1) : 0.5;
      const dx = (u - 0.5) * 2 * halfW;
      const peakRatio = 1 - Math.abs(u - 0.5) * 2; // 0 at eaves, 1 at center peak
      const dy = halfH - peakRatio * fixture.height;
      return rotatePt(dx, dy);
    });
  }

  if (fixture.kind === 'window') {
    // 4-sided rectangular perimeter frame (top -> right -> bottom -> left)
    const hw = fixture.width * 0.5;
    const hh = fixture.height * 0.5;
    const perim = 2 * (fixture.width + fixture.height);
    return Array.from({ length: n }, (_, i) => {
      let d = (i / Math.max(1, n)) * perim;
      let dx = -hw;
      let dy = -hh;
      if (d < fixture.width) {
        dx = -hw + d;
        dy = -hh;
      } else if ((d -= fixture.width) < fixture.height) {
        dx = hw;
        dy = -hh + d;
      } else if ((d -= fixture.height) < fixture.width) {
        dx = hw - d;
        dy = hh;
      } else {
        d -= fixture.width;
        dx = -hw;
        dy = hh - d;
      }
      return rotatePt(dx, dy);
    });
  }

  if (fixture.kind === 'tree') {
    // Conical spiral holiday tree from wide bottom boughs up to the star topper
    const halfW = fixture.width * 0.5;
    const halfH = fixture.height * 0.5;
    const turns = Math.max(3, Math.min(7, Math.round(n / 8)));
    return Array.from({ length: n }, (_, i) => {
      const u = n > 1 ? i / (n - 1) : 1; // 0 = base, 1 = top star
      const radiusAtH = (1 - u * 0.94) * halfW;
      const sway = Math.sin(u * turns * Math.PI * 2);
      const dx = sway * radiusAtH;
      const dy = halfH - u * fixture.height;
      return rotatePt(dx, dy);
    });
  }

  if (fixture.kind === 'pathway') {
    // Spaced front-walkway lawn stakes following a subtle welcoming curve
    return Array.from({ length: n }, (_, i) => {
      const u = n > 1 ? i / (n - 1) : 0.5;
      const dx = (u - 0.5) * fixture.width;
      const dy = Math.sin(u * Math.PI) * fixture.height * 0.45;
      return rotatePt(dx, dy);
    });
  }

  // Linear strip
  return Array.from({ length: n }, (_, i) => {
    const u = n > 1 ? i / (n - 1) - 0.5 : 0;
    return rotatePt(u * fixture.width, 0);
  });
}

function sampleLinear(pixels: readonly RGB[], u: number): RGB {
  if (pixels.length === 0) return [0, 0, 0];
  const idx = Math.min(pixels.length - 1, Math.max(0, Math.floor(clamp01(u) * (pixels.length - 1))));
  return pixels[idx];
}

/**
 * Evaluates a true 2D spatial lighting field across arbitrary stage fixtures, honoring
 * Fixture Group masks (e.g. from AI Show Cue Sheets) and moving-head beam choreography!
 */
export function renderStageFixtures(
  fixtures: readonly StageFixture[],
  baseLinearPixels: readonly RGB[],
  analysis: AudioAnalysisFrame,
  concertConfig: ConcertRigConfig,
  activeGroups: readonly StageGroupRole[] | null,
  t: number
): { rendered: RenderedStageFixture[]; primaryPixels: RGB[] } {
  const pal = CONCERT_PALETTES.find((p) => p.id === concertConfig.palette) || CONCERT_PALETTES[0];
  const c1 = hexToRgb(pal.primary);
  const c3 = hexToRgb(pal.accent);
  const groupSet = activeGroups && activeGroups.length > 0 ? new Set(activeGroups) : null;

  const rendered: RenderedStageFixture[] = [];
  const primaryPixels: RGB[] = [];

  for (let fIdx = 0; fIdx < fixtures.length; fIdx++) {
    const fix = fixtures[fIdx];
    const coords = computeFixtureLedCoords(fix);
    const groupActive = !groupSet || groupSet.has(fix.group);
    const groupDim = !fix.enabled ? 0 : groupActive ? 1.0 : 0.14;

    const pixels: RGB[] = new Array(coords.length);
    for (let i = 0; i < coords.length; i++) {
      const { x, y } = coords[i];

      // Sample base show using 2D spatial projection (horizontal + vertical + radial wave!)
      let sampleU = x;
      if (concertConfig.symmetry === 'center_wings' || concertConfig.symmetry === 'center_out_strips') {
        sampleU = clamp01(Math.hypot(x - 0.5, (y - 0.5) * 0.85) * 1.45);
      } else if (concertConfig.symmetry === 'strip_cascade' || concertConfig.phaser === 'truss_rocket') {
        sampleU = clamp01(1 - y); // Bottom-to-top vertical climb!
      } else {
        sampleU = clamp01(x * 0.72 + (1 - y) * 0.28);
      }

      const base = sampleLinear(baseLinearPixels, sampleU);
      let r = base[0] * groupDim;
      let g = base[1] * groupDim;
      let b = base[2] * groupDim;

      // Extra 2D spatial drop radial bloom from center stage (0.5, 0.55)
      if (analysis.active && analysis.dropImpact > 0.1 && groupActive && fix.enabled) {
        const dist = Math.hypot(x - 0.5, y - 0.55);
        const waveR = (1 - analysis.dropImpact) * 0.75;
        const ring = Math.exp(-Math.pow((dist - waveR) / 0.12, 2)) * analysis.dropImpact;
        r = clamp01(r + (c1[0] * 0.5 + c3[0] * 0.5) * ring);
        g = clamp01(g + (c1[1] * 0.5 + c3[1] * 0.5) * ring);
        b = clamp01(b + (c1[2] * 0.5 + c3[2] * 0.5) * ring);
      }

      pixels[i] = [clamp01(r), clamp01(g), clamp01(b)];
    }

    // Moving-head beam pan angle reacts smoothly to music pitch, beat & rotation
    const baseAng = ((fix.rotation + 90) * Math.PI) / 180;
    const sweep = analysis.active
      ? Math.sin(t * (1.2 + analysis.overall * 1.6) + fIdx * 1.4) * (0.45 + analysis.kickOnset * 0.25)
      : Math.sin(t * 0.7 + fIdx * 1.4) * 0.35;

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
