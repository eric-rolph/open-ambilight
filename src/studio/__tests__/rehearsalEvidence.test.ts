import { describe, expect, it } from 'vitest';
import { frameEvidence, lumaEvidence } from '../rehearsalEvidence';
import { measure } from '../referenceMetrics';

function frame(width: number, height: number, pixel: (x: number, y: number) => number[]): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i += 4) {
      data[i + 3] = 255;
      data.set(pixel(x, y), i);
    }
  return { width, height, data, colorSpace: 'srgb' };
}

const black = [0, 0, 0], white = [255, 255, 255], blue = [0, 0, 255];

describe('Rendered rehearsal evidence', () => {
  it('matches reference studies for palette, composition and display luma', () => {
    const scene = frame(12, 6, x => x < 4 ? blue : x < 8 ? [255, 0, 0] : white);
    const reference = measure(scene.data, scene.width, scene.height);
    const { before, after, delta } = frameEvidence(scene, scene);
    expect(before).toEqual(after);
    expect(before.colors).toEqual(reference.colors);
    expect(before.zones).toEqual(['#0000ff', '#ff0000', '#ffffff']);
    expect(before.lumaPct).toBeCloseTo(100 * reference.level, 5);
    expect(before.centerPct?.x).toBeCloseTo(100 * reference.x, 5);
    expect(before).toMatchObject({ coveragePct: 100, peakLumaPct: 100, clippedPct: 100, nearBlack: false });
    expect(before.brightPct).toBeCloseTo(100 / 3, 5);
    expect(delta).toEqual({
      color: expect.objectContaining({ warmthPoints: 0, colorfulnessPoints: 0 }),
      changedPixels: 0, changedPct: 0, meanAbsRGB: 0, lumaPoints: 0,
      coveragePoints: 0, brightPoints: 0, clippedPoints: 0, centerShiftPct: { x: 0, y: 0 },
    });
  });

  it('separates saturated blue coverage, near black, bright area and digital clipping', () => {
    const dark = frame(4, 1, () => black);
    const test = frame(4, 1, x => [[0, 0, 45], [0, 0, 46], [204, 204, 204], blue][x]);
    const { before, after, delta } = frameEvidence(dark, test);
    expect(before).toMatchObject({ nearBlack: true, centerPct: null, widthPct: 0, coveragePct: 0 });
    expect(after).toMatchObject({ nearBlack: false, coveragePct: 75, brightPct: 25, clippedPct: 25 });
    expect(delta).toMatchObject({
      centerShiftPct: null, coveragePoints: 75, brightPoints: 25, clippedPoints: 25,
    });
    expect(frameEvidence(test, dark).delta).toMatchObject({
      centerShiftPct: null, coveragePoints: -75, brightPoints: -25, clippedPoints: -25,
    });
    expect(frameEvidence(dark, frame(4, 1, () => blue)).after).toMatchObject({
      nearBlack: false, lumaPct: 7.22, coveragePct: 100, brightPct: 0, clippedPct: 100,
    });
  });

  it('detects a moving highlight at constant level and reports signed shifts from the top left', () => {
    const left = frame(10, 4, (x, y) => x === 0 && y === 3 ? white : black);
    const right = frame(10, 4, (x, y) => x === 9 && y === 0 ? white : black);
    const { before, after, delta } = frameEvidence(left, right);
    expect(before).toMatchObject({ widthPct: 10, centerPct: { x: 5, y: 87.5 } });
    expect(after.centerPct).toEqual({ x: 95, y: 12.5 });
    expect(delta).toMatchObject({
      changedPixels: 2, changedPct: 5, meanAbsRGB: 12.75,
      centerShiftPct: { x: 90, y: -75 }, lumaPoints: 0, coveragePoints: 0,
    });
  });

  it('catches a palette change even when brightness, coverage and framing stay constant', () => {
    // Equal weighted luma: 2126 × 195 = 7152 × 51 + 722 × 69.
    const red = frame(32, 18, () => [195, 0, 0]);
    const teal = frame(32, 18, () => [0, 51, 69]);
    const { before, after, delta } = frameEvidence(red, teal);
    expect(before.colors[0]).toBe('#c30000');
    expect(after.colors[0]).toBe('#003345');
    expect(delta).toMatchObject({
      changedPct: 100, meanAbsRGB: 105, lumaPoints: 0, coveragePoints: 0, centerShiftPct: { x: 0, y: 0 },
    });
  });

  it('composites alpha over black and ignores small differences only for thresholded counts', () => {
    const source = frame(4, 1, () => black);
    const next = frame(4, 1, x => [[255, 255, 255, 0], [7, 0, 0], [8, 0, 0], [255, 255, 255, 128]][x]);
    const { after, delta } = frameEvidence(source, next);
    expect(after).toMatchObject({ clippedPct: 0, brightPct: 0, coveragePct: 25 });
    expect(delta).toMatchObject({ changedPixels: 2, changedPct: 50, meanAbsRGB: (7 + 8 + 3 * 128) / 12 });
    const transparent = frame(4, 1, () => [128, 64, 200, 0]);
    expect(frameEvidence(transparent, source)).toEqual(frameEvidence(source, source));
  });

  it('keeps sparse differences, stays JSON bounded and leaves source pixels unchanged', () => {
    const source = frame(640, 360, () => black);
    const next = frame(640, 360, (x, y) => x === 0 && y === 0 ? white : black);
    const result = frameEvidence(source, next);
    expect(result.before.nearBlack).toBe(true);
    expect(result.after.nearBlack).toBe(false);
    expect(result.delta.changedPixels).toBe(1);
    expect(result.delta.changedPct).toBeGreaterThan(0);
    expect(result.delta.meanAbsRGB).toBeGreaterThan(0);
    const json = JSON.stringify(result);
    expect(json.length).toBeLessThan(1600);
    expect(JSON.parse(json)).toEqual(result);
    expect(source.data.some((channel, i) => channel !== (i % 4 === 3 ? 255 : 0))).toBe(false);
    expect(frameEvidence(source, next)).toEqual(result);
  });

  it('matches full evidence for luma fits, clipping, alpha, dark guards and tiny changes', () => {
    const inputs = [
      frame(101,97, () => black),
      frame(101,97, () => white),
      frame(101,97, () => [0,0,255,45]),
      frame(101,97, (x,y) => [x, y, (x*y)%256, (x+y)%4 ? 255 : x]),
      frame(101,97, (x,y) => [x+1, y, (x*y)%256, (x+y)%4 ? 255 : x]),
      frame(101,97, (x,y) => !x && !y ? [0,0,46] : black),
    ];
    for (const [i,before] of inputs.entries()) {
      const after = inputs[(i + 1) % inputs.length];
      const expected = frameEvidence(before,after);
      expect(expected).toMatchObject(lumaEvidence(before,after));
    }
  });

  it('rejects misaligned dimensions, malformed storage and incompatible color spaces', () => {
    const a = frame(2, 4, () => white);
    expect(() => frameEvidence(a, frame(4, 2, () => white))).toThrow(/same width/);
    expect(() => frameEvidence(a, { ...a, data: new Uint8ClampedArray(16) })).toThrow(/complete RGBA/);
    expect(() => frameEvidence(a, { ...a, colorSpace: 'display-p3' })).toThrow(/sRGB/);
    const empty = frame(0, 0, () => white);
    expect(() => frameEvidence(empty, empty)).toThrow(/positive integer/);
  });
});
