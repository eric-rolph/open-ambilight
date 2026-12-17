import { describe, expect, it } from 'vitest';
import { frameEvidence } from '../rehearsalEvidence';
import { compareScreenColor, measureScreenColor } from '../screenColor';

type RGB = [number, number, number, number?];
function frame(source: RGB | ((i: number) => RGB), width = 32, height = 16): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[4*i + 3] = 255;
    data.set((typeof source === 'function' ? source(i) : source) as number[], i*4);
  }
  return { width, height, data, colorSpace: 'srgb' };
}
const flat = (rgb: RGB) => measureScreenColor(frame(rgb));

describe('Screen color evidence', () => {
  it('separates thermal direction from luma and reverses both deltas', () => {
    const blue = flat([44,98,222]), orange = flat([146,67,16]);
    expect(orange).toMatchObject({ hex: '#924310', tone: 'warm', confidence: 'high', coveragePct: 100 });
    expect(blue).toMatchObject({ hex: '#2c62de', tone: 'cool', hue: 'blue', confidence: 'high' });
    const forward = compareScreenColor(blue,orange), reverse = compareScreenColor(orange,blue);
    expect(forward.direction).toBe('warmer');
    expect(reverse.direction).toBe('cooler');
    expect(forward.warmthPoints).toBe(-reverse.warmthPoints);
    expect(forward.colorfulnessPoints).toBe(-reverse.colorfulnessPoints);
    expect(compareScreenColor(blue,flat([45,99,221]))).toMatchObject({
      direction: 'similar', colorfulnessDirection: 'similar',
    });
  });

  it('keeps saturated LED primaries, but abstains when the image is washed out', () => {
    const sample = frameEvidence(frame([0,255,255]),frame([255,0,0]));
    expect(sample.before.clippedPct).toBe(100);
    expect(sample.after.clippedPct).toBe(100);
    expect(sample.before.color.hue).toBe('cyan');
    expect(sample.after.color.hue).toBe('red');
    expect(sample.delta.color).toMatchObject({ direction: 'warmer', confidence: 'high' });
    const flash = measureScreenColor(frame(i => i%10 ? [255,255,255] : [255,120,50]));
    expect(flash.reason).toMatch(/clipping/);
    expect(compareScreenColor(flash,sample.before.color)).toMatchObject({
      direction: 'uncertain', colorfulnessDirection: 'uncertain',
    });
  });

  it('measures colorfulness separately when a neutral or mixed look has no reliable warmth', () => {
    const gray = flat([128,128,128]), blue = flat([0,0,255]);
    const split = measureScreenColor(frame(i => i%2 ? [0,0,255] : [255,0,0]));
    expect(gray).toMatchObject({ tone: 'neutral', colorfulness: 0, confidence: 'none' });
    expect(split).toMatchObject({ tone: 'mixed', confidence: 'low', colorfulnessConfidence: 'high' });
    expect(compareScreenColor(gray,split)).toMatchObject({ direction: 'uncertain', colorfulnessDirection: 'richer' });
    expect(compareScreenColor(blue,gray)).toMatchObject({ direction: 'uncertain', colorfulnessDirection: 'softer' });
    expect(compareScreenColor(blue,flat([129,128,128])).direction).toBe('uncertain');
  });

  it('rejects an isolated point, dim spill and transparent color while retaining sparse RGB strips', () => {
    const rail = (rgb: RGB) => measureScreenColor(frame(i => i < 640 ? rgb : [9,12,19],640,360));
    const one = measureScreenColor(frame(i => i === 0 ? [0,120,255] : [0,0,0],640,360));
    const red = rail([255,0,0]), blue = rail([0,0,255]);
    expect(blue.coveragePct).toBeCloseTo(100/360,2);
    expect(compareScreenColor(red,blue)).toMatchObject({ direction: 'cooler', confidence: 'medium' });
    for (const weak of [one, flat([0,0,0]), flat([158,30,16,0]), flat([45,0,0]), flat([0,48,32])]) {
      expect(compareScreenColor(red,weak)).toMatchObject({ direction: 'uncertain', colorfulnessDirection: 'uncertain' });
    }
    expect(flat([255,0,0,128])).toEqual(flat([128,0,0]));
  });

  it('keeps the surrounding color when the center LED wall is much brighter', () => {
    const stage = measureScreenColor(frame(i => i%4 === 0 ? [0,240,255] : [115,45,16]));
    expect(stage.tone).toBe('warm');
    expect(compareScreenColor(flat([26,74,108]),stage).direction).toBe('warmer');
  });

  it('validates direct screen inputs before measuring', () => {
    const a = frame([0,0,255]);
    expect(() => measureScreenColor({...a,width:0})).toThrow(/positive integer/);
    expect(() => measureScreenColor({...a,height:3})).toThrow(/complete RGBA/);
    expect(() => measureScreenColor({...a,colorSpace:'display-p3'})).toThrow(/sRGB/);
  });
});
