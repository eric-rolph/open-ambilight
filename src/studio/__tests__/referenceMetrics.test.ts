import { describe, it, expect } from 'vitest';
import {
  transitionGap,
  changes,
  compareVisual,
  measure,
  validVisual,
  type Sample,
  type Visual,
} from '../referenceMetrics';

type RGB = readonly number[];
const black = [0, 0, 0],
  white = [255, 255, 255],
  red = [255, 0, 0],
  blue = [0, 0, 255],
  green = [0, 255, 0];
function frame(fn: (x: number, y: number) => RGB, w = 120, h = 72) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = fn(x, y);
      data.set([r, g, b, a], 4 * (x + w * y));
    }
  return measure(data, w, h);
}
const timeline = (...frames: Visual[]): Sample[] => frames.map((visual, i) => ({ visual, time: i / 5 }));
const dark = frame(() => black),
  wash = frame(() => white),
  left = frame((x) => (x < 40 ? red : black)),
  right = frame((x) => (x >= 80 ? red : black)),
  center = frame((x) => (x >= 40 && x < 80 ? red : black));

describe('Reference frame measurements', () => {
  it('distinguishes a matching change from the same cue played in reverse', () => {
    expect(transitionGap(left, right, left, right).loss).toBe(0);
    expect(transitionGap(left, right, right, left).center).toBeGreaterThan(0.25);
    const inverted = transitionGap(dark, wash, wash, dark);
    expect(inverted.level).toBeCloseTo(1);
    expect(inverted.coverage).toBe(1);
    expect(inverted.loss).toBeGreaterThan(transitionGap(dark, wash, dark, dark).loss);
  });
  it('keeps display luma, highlight peak and lit coverage distinct, including saturated blue', () => {
    const scene = frame((x) => (x < 60 ? blue : white));
    expect(scene.level).toBeCloseTo((1 + 0.0722) / 2);
    expect(scene.coverage).toBe(1);
    expect(scene.peak).toBeCloseTo(1);
    expect(scene.colors[0]).toBe('#0000ff');
    expect(scene.colors[2]).toBe('#ffffff');
    expect(scene.zones[0]).toBe('#0000ff');
    expect(scene.zones[2]).toBe('#ffffff');
    expect(frame(() => [45, 45, 45]).coverage).toBe(0);
    expect(frame(() => [0, 0, 46]).coverage).toBe(1);
  });
  it('uses image coordinates, preserves tiny input samples and keeps a row-major 6 x 4 map', () => {
    const stage = frame((x, y) => (x >= 60 && y < 36 ? green : black));
    expect(stage.x).toBeCloseTo(0.75);
    expect(stage.y).toBeCloseTo(0.25);
    expect(stage.width).toBeCloseTo(0.5);
    expect(stage.coverage).toBe(0.25);
    expect(stage.grid.length).toBe(24);
    stage.grid.forEach((v, i) => expect(v).toBeCloseTo(i < 12 && i % 6 >= 3 ? 0.7152 : 0));
    expect(frame(() => white, 1, 1).grid.every((x) => x > 0.999)).toBe(true);
    expect(
      frame((x) => (x ? white : black), 2, 1)
        .grid.slice(0, 6)
        .map(Math.round),
    ).toEqual([0, 0, 0, 1, 1, 1]);
  });
  it('chooses distinct hues and highlights, and preserves their horizontal order', () => {
    const stage = frame((x) => (x < 50 ? red : x < 90 ? blue : white));
    expect(stage.colors).toEqual(['#ff0000', '#0000ff', '#ffffff']);
    expect(stage.zones).toEqual(['#ff0000', '#0000ff', '#ffffff']);
    const speckle = frame((x, y) => (x === 50 && y === 30 ? white : blue));
    expect(speckle.colors[2]).toBe('#0000ff');
    const flat = frame(() => [192, 24, 111]);
    expect(flat.colors).toEqual(['#c0186f', '#c0186f', '#c0186f']);
  });
  it('uses black under transparent pixels, and refuses invalid dimensions or buffers', () => {
    expect(frame(() => [255, 255, 255, 0])).toEqual(dark);
    expect(frame(() => [255, 255, 255, 128]).level).toBeCloseTo(128 / 255);
    expect(dark).toMatchObject({
      x: 0.5,
      y: 0.5,
      width: 0,
      angle: 0,
      coherence: 0,
      coverage: 0,
      level: 0,
      peak: 0,
    });
    expect(dark.colors).toEqual(['#000000', '#000000', '#000000']);
    expect(() => measure(new Uint8ClampedArray(3), 1, 1)).toThrow();
    expect(() => measure(new Uint8ClampedArray(0), 0, 1)).toThrow();
    expect(() => measure(new Uint8ClampedArray(4), 0.5, 2)).toThrow();
  });
  it('estimates the dominant edge direction but suppresses confidence for opposing diagonals and noise', () => {
    const stripe = (d: number) => frame((x, y) => (Math.abs(x - 60 + d * (y - 36)) < 4 ? white : black));
    for (const slope of [-1, -0.5, 0, 0.5, 1]) {
      const view = stripe(slope);
      expect(view.coherence).toBeGreaterThan(0.8);
      expect(Math.abs(view.angle - (Math.atan(slope) * 180) / Math.PI)).toBeLessThan(3);
    }
    const horizontal = frame((_, y) => (y > 30 && y < 40 ? blue : black));
    expect(Math.abs(horizontal.angle)).toBeCloseTo(90);
    expect(horizontal.coherence).toBeGreaterThan(0.85);
    const cross = frame((x, y) => (Math.abs(Math.abs(x - 60) - Math.abs(y - 36)) < 4 ? white : black));
    expect(cross.coherence).toBeLessThan(0.1);
    expect(frame((x, y) => (x === 10 && y === 10 ? white : black)).coherence).toBeLessThan(0.1);
    expect(frame((x) => (x % 4 < 2 ? [2, 0, 5] : black)).coherence).toBe(0);
  });
  it('validates JSON without triggering accessors or accepting hidden, stale or sparse fields', () => {
    expect(validVisual(JSON.parse(JSON.stringify(left)))).toBe(true);
    let triggered = false;
    const getter = () => {
      triggered = true;
      return 0;
    };
    const grid = [...left.grid];
    Object.defineProperty(grid, '0', { get: getter, enumerable: true });
    for (const item of [
      null,
      [],
      {},
      Object.create(left),
      { ...left, peak: NaN },
      { ...left, coherence: 1.01 },
      { ...left, level: -1 },
      { ...left, angle: 90.01 },
      { ...left, zones: ['#000000'] },
      { ...left, grid: new Array(24) },
      { ...left, grid },
      { ...left, colors: ['#fff', '#000000', '#ffffff'] },
      { ...left, image: 'payload' },
      Object.defineProperty({ ...left }, 'width', { get: getter, enumerable: true }),
    ]) {
      expect(validVisual(item)).toBe(false);
    }
    expect(triggered).toBe(false);
  });
});

describe('Reference vs stage', () => {
  it('separates chromaticity and shape from exposure', () => {
    const half = frame((x) => (x < 40 ? [128, 0, 0] : black));
    const gap = compareVisual(left, half);
    expect(gap.level).toBeGreaterThan(0.03);
    expect(gap.coverage).toBe(0);
    expect(gap.color).toBe(0);
    expect(gap.space).toBeCloseTo(0);
    expect(compareVisual(left, right).space).toBeGreaterThan(0.7);
    expect(
      compareVisual(
        left,
        frame((x) => (x < 40 ? blue : black)),
      ).color,
    ).toBeGreaterThan(0.9);
    const split = frame((x) => (x < 60 ? red : blue));
    expect(
      compareVisual(
        split,
        frame((x) => (x < 60 ? blue : red)),
      ).color,
    ).toBeGreaterThan(0.2);
  });
  it('penalizes missing visible structure while suppressing near-black noise', () => {
    const line = frame((x) => (x < 6 ? blue : black));
    const near = frame((x) => (x < 6 ? [20, 0, 200] : black));
    const incomplete = compareVisual(line, dark);
    expect(incomplete.loss).toBeGreaterThan(0.5);
    expect(incomplete.loss).toBeGreaterThan(compareVisual(line, near).loss);
    const barely = frame((x) => (x < 6 ? [15, 1, 14] : black));
    expect(compareVisual(barely, dark).loss).toBeLessThan(0.01);
    expect(compareVisual(wash, dark).loss).toBeCloseTo(1);
  });
  it('produces bounded symmetric distances and zero change for identical captures', () => {
    const frames = [
      dark,
      wash,
      left,
      right,
      frame((x) => (x < 30 ? green : blue)),
      frame(() => [12, 12, 14]),
    ];
    for (const a of frames) {
      expect(compareVisual(a, a)).toEqual({ level: 0, coverage: 0, color: 0, space: 0, loss: 0 });
      for (const b of frames) {
        const gap = compareVisual(a, b);
        expect(gap).toEqual(compareVisual(b, a));
        for (const x of Object.values(gap)) expect(x >= 0 && x <= 1).toBe(true);
      }
    }
  });
  it('flags a sustained layout jump without mistaking fades, flashes or continuing motion for a camera cut', () => {
    expect(changes([])).toEqual([]);
    expect(changes(timeline(left))).toEqual([{ index: 0, strength: 0, cut: false }]);
    const step = changes(timeline(left, left, right, right, right));
    expect(step.map((d) => d.cut)).toEqual([false, false, true, false, false]);
    expect(step[2].strength).toBeGreaterThan(step[1].strength);
    expect(changes(timeline(left, left, right, left, left)).every((d) => !d.cut)).toBe(true);
    expect(changes(timeline(dark, dark, wash, dark)).every((d) => !d.cut)).toBe(true);
    expect(changes(timeline(left, center, right, right)).every((d) => !d.cut)).toBe(true);
    expect(
      changes(timeline(...[0, 25, 50, 75, 100].map((n) => frame(() => [n, n, n])))).every((d) => !d.cut),
    ).toBe(true);
    const gap = timeline(left, left, right, right);
    gap[2].time = 10;
    gap[3].time = 10.2;
    expect(changes(gap).every((d) => !d.cut)).toBe(true);
    gap[2].time = 0.4;
    expect(changes(gap).every((d) => !d.cut)).toBe(true);
  });
});
