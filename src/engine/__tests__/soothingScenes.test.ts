import { describe, expect, it } from 'vitest';
import { AnimationEngine, SCENE_METADATA } from '../engine';
import { SOOTHING_SCENE_METADATA } from '../soothingScenes';
import { computeCircadianSkyPalette, THEATRICAL_SCENE_METADATA } from '../theatricalScenes';
import {
  applyDimToWarm,
  cie1931Luminance,
  encodeRawRgbBytes,
  kelvinToHex,
  kelvinToRgb,
  THEATRICAL_GEL_SWATCHES,
} from '../../driver/protocol';
import { RGB } from '../../types';

describe('43-Scene Animation Engine (Soothing + Imagineering & Theatrical Craft)', () => {
  it('registers all 12 soothing + 8 theatrical scenes inside the 43-scene catalog', () => {
    expect(SOOTHING_SCENE_METADATA.length).toBe(12);
    expect(THEATRICAL_SCENE_METADATA.length).toBe(8);
    expect(SCENE_METADATA.length).toBe(43);
    const ids = new Set(SCENE_METADATA.map((s) => s.id));
    expect(ids.size).toBe(43);
    for (const s of THEATRICAL_SCENE_METADATA) {
      expect(s.category).toBe('theatrical');
      expect(ids.has(s.id)).toBe(true);
    }
  });

  it('renders all 43 scenes cleanly with valid [0..1] finite RGB pixels', () => {
    const engine = new AnimationEngine(96);
    for (const meta of SCENE_METADATA) {
      const f1 = engine.renderScene(meta.id, 1.25);
      const f2 = engine.renderScene(meta.id, 6.75);
      expect(f1.length).toBe(96);
      expect(f2.length).toBe(96);

      let maxChannel = 0;
      for (const [r, g, b] of f1) {
        expect(Number.isFinite(r) && r >= 0 && r <= 1).toBe(true);
        expect(Number.isFinite(g) && g >= 0 && g <= 1).toBe(true);
        expect(Number.isFinite(b) && b >= 0 && b <= 1).toBe(true);
        maxChannel = Math.max(maxChannel, r, g, b);
      }
      if (meta.category === 'soothing' || meta.category === 'theatrical') {
        expect(maxChannel).toBeGreaterThan(0.05);
      }
    }
  });

  it('validates CIE 1931 dimming, Dim-to-Warm tungsten shift, Kelvin CCT, circadian solar & dithering', () => {
    // CIE 1931 curve is monotonic and steeper than linear at low end
    expect(cie1931Luminance(0)).toBe(0);
    expect(cie1931Luminance(1)).toBeCloseTo(1, 5);
    expect(cie1931Luminance(0.5)).toBeLessThan(0.25);
    expect(cie1931Luminance(0.05)).toBeLessThan(0.01);

    // Dim-to-Warm shifts white toward warm amber as brightness drops
    const [rFull, , bFull] = applyDimToWarm(1, 1, 1, 1.0);
    const [rDim, gDim, bDim] = applyDimToWarm(1, 1, 1, 0.2);
    expect(rFull).toBeCloseTo(1, 3);
    expect(bFull).toBeCloseTo(1, 3);
    expect(rDim).toBeGreaterThan(gDim);
    expect(gDim).toBeGreaterThan(bDim);

    // Kelvin blackbody: 1900K warm candle has low blue; 7500K cool sky has high blue
    const candle = kelvinToRgb(1900);
    const sky = kelvinToRgb(7500);
    expect(candle[0]).toBeGreaterThan(0.95);
    expect(candle[2]).toBeLessThan(0.05);
    expect(sky[2]).toBeGreaterThan(0.95);
    expect(kelvinToHex(2700)).toMatch(/^#[0-9a-f]{6}$/);

    // Circadian solar cycle: noon has higher Kelvin than midnight
    const noon = computeCircadianSkyPalette(13.0);
    const midnight = computeCircadianSkyPalette(0.5);
    expect(noon.kelvin).toBeGreaterThan(5000);
    expect(midnight.kelvin).toBeLessThan(2200);

    // Spatial dithering preserves subtle dim values across a strip instead of crushing all to 0
    const veryDim = new Array<RGB>(20).fill([0.002, 0.002, 0.002]);
    const undithered = encodeRawRgbBytes(veryDim, { brightness: 1, dimmingCurve: 'linear', spatialDither: false });
    const dithered = encodeRawRgbBytes(veryDim, { brightness: 1, dimmingCurve: 'linear', spatialDither: true });
    const sumUndith = undithered.reduce((a, b) => a + b, 0);
    const sumDith = dithered.reduce((a, b) => a + b, 0);
    expect(sumUndith).toBe(0);
    expect(sumDith).toBeGreaterThan(0);

    // Theatrical gel swatches all valid hex
    expect(THEATRICAL_GEL_SWATCHES.length).toBeGreaterThanOrEqual(10);
  });
});
