import { afterEach, describe, expect, it, vi } from 'vitest';
import { cameraFor } from '../gpu/camera';
import {
  AdaptiveQuality,
  defaults,
  preferences,
  rayBudget,
  remember,
  resolution,
  statistics,
  tiers,
} from '../gpu/quality';

const venue = { width: 48, height: 17, depth: 28 };

describe('Camera projection and picking', () => {
  it.each([
    [0, 0, 1, 1280, 720],
    [32, 18, 1.7, 1500, 690],
    [-78, -12, 0.65, 420, 900],
  ])(
    'matches clip coordinates and view.glsl inverse rays at yaw %i° and elevation %i°',
    (yaw, elevation, zoom, w, h) => {
      const { vp, eye, right, down, forward, focal, near, far, project } = cameraFor(
        venue,
        { yaw, elevation, zoom },
        w,
        h,
      );
      for (const [x, y, z] of [
        [0.5, 0.54, 0.5],
        [0.08, 0.95, 0.12],
        [0.77, 0.13, 0.92],
        [1, 1, 1],
        [0, 0, 0],
      ]) {
        const world = [x * venue.width, y * venue.height, z * venue.depth];
        const clip = (row: number) =>
          vp[row] * world[0] + vp[4 + row] * world[1] + vp[8 + row] * world[2] + vp[12 + row];
        const u = 0.5 + (0.5 * clip(0)) / clip(3),
          v = 0.5 + (0.5 * clip(1)) / clip(3);
        const picked = project(x, y, z);
        expect(picked.x).toBeCloseTo(u * w, 3);
        expect(picked.y).toBeCloseTo((1 - v) * h, 3);
        const depth = 0.5 + (0.5 * clip(2)) / clip(3);
        expect(depth).toBeGreaterThan(0);
        expect(depth).toBeLessThan(1);
        // Undo the shader's near/far transformation and its off-centre projection.
        const distance = (near * far) / (far - depth * (far - near));
        for (let k = 0; k < 3; k++) {
          const ray =
            forward[k] + (((u - 0.5) * w) / focal) * right[k] - (((v - 0.516) * h) / focal) * down[k];
          expect(eye[k] + distance * ray).toBeCloseTo(world[k], 3);
        }
      }
    },
  );

  it('keeps the audience view upright and preserves the zoom centre', () => {
    for (const zoom of [0.6, 2]) {
      const { project } = cameraFor(venue, { yaw: 0, elevation: 0, zoom }, 1000, 500);
      expect(project(0.5, 0.54, 0.5)).toEqual({ x: 500, y: 242 });
      expect(project(0.1, 0, 0.5).x).toBeLessThan(500);
      expect(project(0.5, 1, 0.5).y).toBeGreaterThan(242);
    }
  });
});

describe('GPU visual budgets', () => {
  it('limits scene and lighting targets by DPR, pixel budget and hardware dimensions', () => {
    for (const [width, height, dpr, max] of [
      [1920, 1080, 4, 4096],
      [350, 225, 0.75, 1024],
      [9000, 130, 2, 1024],
      [192, 9050, 2, 512],
      [1, 1, 0.5, 4096],
    ]) {
      tiers.forEach((tier, i) => {
        const { w, h, lw, lh } = resolution(width, height, dpr, i, max);
        expect(w * h).toBeLessThanOrEqual(tier.pixels);
        expect(Math.max(w, h)).toBeLessThanOrEqual(max);
        for (const [actual, css, light] of [
          [w, width, lw],
          [h, height, lh],
        ]) {
          expect(actual).toBeGreaterThanOrEqual(1);
          expect(actual).toBeLessThanOrEqual(Math.max(1, css * Math.min(dpr, tier.dpr)));
          expect(light).toBe(Math.max(1, Math.round(actual * tier.light)));
        }
      });
    }
    expect(resolution(9000, 130, 2, 3, 1024).w).toBe(1024);
    expect(resolution(320, 240, 1, 0)).toEqual({ w: 320, h: 240, lw: 160, lh: 120 });
  });

  it('bounds the light pass on dense shows while fixed quality preserves full detail', () => {
    expect(rayBudget(800, 600, 2, 192, false)).toEqual({ lw: 800, lh: 600, samples: 3 });
    expect(rayBudget(800, 600, 2, 32, true)).toEqual({ lw: 800, lh: 600, samples: 3 });
    const { lw, lh, samples } = rayBudget(800, 600, 2, 192, true);
    expect(lw * lh).toBeLessThan(216000);
    expect(lw / lh).toBeCloseTo(4 / 3, 2);
    expect(samples).toBe(2);
    expect(rayBudget(100, 50, 0, 8192, true)).toEqual({ lw: 100, lh: 50, samples: 1 });
  });

  it('ignores initial timestamps and suspensions without oscillating on 59.94 Hz playback', () => {
    const quality = new AdaptiveQuality();
    let now = 189;
    expect(quality.sample(now, 'auto')).toBe(2);
    for (let i = 0; i < 600; i++) {
      if (i === 240) expect(quality.sample((now += 5000), 'auto')).toBe(2);
      expect(quality.sample((now += 1000 / 59.94), 'auto')).toBe(2);
    }
  });

  it('responds to sustained overload, holds a tested safe tier, and recovers after reset', () => {
    const quality = new AdaptiveQuality();
    let now = 1000;
    const advance = (count: number, dt: number) => {
      for (let i = 0; i < count; i++) quality.sample((now += dt), 'auto');
      return quality.tier;
    };
    quality.sample(now, 'auto');
    expect(advance(20, 17.25)).toBe(2);
    expect(advance(34, 17.25)).toBe(1);
    expect(advance(120, 25)).toBe(0);
    expect(advance(400, 10)).toBe(0);
    quality.reset();
    expect(quality.sample((now += 10), 'auto')).toBe(2);
    expect(advance(270, 10)).toBe(2);
    expect(advance(100, 10)).toBe(3);
    expect(advance(400, 10)).toBe(3);
  });

  it('does not downshift for paused redraws, and recovers after sustained stable 60 Hz playback', () => {
    const quality = new AdaptiveQuality();
    let now = 1000;
    for (let i = 0; i < 75; i++) {
      quality.sample(0, 'auto');
      quality.sample((now += 55), 'auto');
    }
    expect(quality.tier).toBe(2);
    for (let i = 0; i < 40; i++) quality.sample((now += 25), 'auto');
    expect(quality.tier).toBe(1);
    for (let i = 0; i < 1100; i++) quality.sample((now += 1000 / 60), 'auto');
    expect(quality.tier).toBe(2);
  });

  it('reserves frame time when short misses are hidden by a fast mean', () => {
    const quality = new AdaptiveQuality();
    let t = 1000;
    quality.sample(t, 'auto');
    for (let i = 0; i < 110; i++) quality.sample((t += i % 10 === 0 ? 18.5 : 8.2), 'auto');
    expect(quality.tier).toBe(1);
  });

  it('responds to a sharp sustained drop before the usual sample window', () => {
    const quality = new AdaptiveQuality();
    for (const t of [1000, 1040, 1090]) expect(quality.sample(t, 'auto')).toBe(2);
    expect(quality.sample(1130, 'auto')).toBe(1);
    expect(quality.sample(1200, 'auto')).toBe(1);
  });

  it('detects clusters of dropped frames even with a fast mean and respects fixed modes', () => {
    const quality = new AdaptiveQuality();
    let now = 1000;
    quality.sample(now, 'auto');
    for (let i = 0; i < 65; i++) quality.sample((now += i % 10 === 0 ? 25 : 14), 'auto');
    expect(quality.tier).toBe(1);
    for (const [mode, tier] of [
      ['cinema', 3],
      ['high', 2],
      ['low', 0],
    ] as const)
      for (let i = 0; i < 100; i++) expect(quality.sample((now += 40), mode)).toBe(tier);
    expect(quality.sample((now += 16), 'auto')).toBe(2);
  });

  it('reports elapsed-time fps and nearest-rank percentiles without reordering the samples', () => {
    expect(statistics([])).toEqual({
      fps: 0,
      p50: 0,
      p95: 0,
      p99: 0,
      worst: 0,
      overBudget: 0,
      late: 0,
      frames: 0,
    });
    const samples = Array.from({ length: 21 }, (_, i) => 21 - i);
    expect(statistics(samples)).toEqual({
      fps: 1000 / 11,
      p50: 11,
      p95: 20,
      p99: 21,
      worst: 21,
      overBudget: 5,
      late: 1,
      frames: 21,
    });
    expect(samples[0]).toBe(21);
  });
});

describe('Local renderer preferences', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('clamps saved numeric controls and keeps independent defaults for invalid keys', () => {
    let value = '{}';
    vi.stubGlobal('localStorage', {
      getItem: () => value,
      setItem: (_: string, v: string) => {
        value = v;
      },
    });
    remember({ quality: 'cinema', exposure: -9, room: -1, bloom: 1.6, haze: -0.5, reflection: 0.71 });
    expect(preferences()).toEqual({ quality: 'cinema', exposure: -2, room: 0, bloom: 1, haze: 0, reflection: 0.71 });
    value = JSON.stringify({ quality: 'toString', bloom: '1', haze: null, exposure: 8 });
    expect(preferences()).toEqual({ ...defaults, exposure: 2 });
    value = '{bad';
    expect(preferences()).toEqual(defaults);
    expect(preferences()).not.toBe(defaults);
  });
  it('keeps rendering when storage is unavailable', () => {
    const deny = () => {
      throw Error('Blocked');
    };
    vi.stubGlobal('localStorage', { getItem: deny, setItem: deny });
    expect(preferences()).toEqual(defaults);
    expect(() => remember(defaults)).not.toThrow();
  });
});
