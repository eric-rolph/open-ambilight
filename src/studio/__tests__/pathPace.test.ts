import { it, expect } from 'vitest';
import { directPath, makePath } from '../pathDirector';
import { sampleFocusPath } from '../focusPath';
import { deckPeak, fitPace } from '../pathPace';
const venue = { width: 48, depth: 28, height: 17 },
  ctx = { venue, bpm: 128, duration: 7.5 };
const entrance = () =>
  directPath(makePath('arc', ctx), 'trace 15/85 26/49 50/25 50/25 62/14 85/15, key 2 up 0.18 m', ctx);
it('fits a 16 beat entrance without changing its hold, heights, rhythm or center', () => {
  const p = entrance(),
    copy = structuredClone(p);
  expect(deckPeak(p, venue)).toBeCloseTo(12, 0);
  const q = directPath(p, 'Walk at 1.8 m/s', ctx);
  expect(deckPeak(q, venue)).toBeCloseTo(1.8, 7);
  expect(q.keys.map((k) => [k.time, k.curve, k.y])).toEqual(p.keys.map((k) => [k.time, k.curve, k.y]));
  expect(q.keys[0].x + q.keys[5].x).toBeCloseTo(1);
  expect(sampleFocusPath(q, 3)).toEqual(sampleFocusPath(q, 4.5));
  expect(p).toEqual(copy);
  expect(fitPace(q, venue, 2, 'route')).toBe(q);
});
it('preserves every location when stretching time, keeping scale on uneven timing', () => {
  const p = entrance();
  p.keys[1].time = 0.3;
  const next = directPath(p, 'Stretch to 2.5 m/s', ctx);
  expect(next.keys.at(-1)!.time).toBeGreaterThan(ctx.duration);
  const ratio = next.keys[1].time / p.keys[1].time;
  for (const [i, k] of next.keys.entries()) {
    expect(k).toEqual({ ...p.keys[i], time: k.time });
    expect(k.time).toBeCloseTo(p.keys[i].time * ratio, 6);
  }
  expect(deckPeak(next, venue)).toBeCloseTo(2.5, 6);
  expect(() => fitPace(p, venue, 0.0001, 'time')).toThrow(/hour/);
});
it('resolves short hidden speed peaks with unequal hermite slopes', () => {
  const p = entrance();
  p.keys[2].time = 1.511;
  p.keys[3].time = 2.13;
  p.keys[3].depth = 0.22;
  const peak = deckPeak(p, venue);
  let observed = 0;
  for (const [i, b] of p.keys.slice(1).entries()) {
    const a = p.keys[i],
      dt = (b.time - a.time) / 2000;
    let prev = sampleFocusPath(p, a.time);
    for (let j = 1; j <= 2000; j++) {
      const pt = sampleFocusPath(p, a.time + dt * j);
      observed = Math.max(
        observed,
        Math.hypot((pt.x - prev.x) * venue.width, (pt.depth - prev.depth) * venue.depth) / dt,
      );
      prev = pt;
    }
  }
  expect(peak).toBeGreaterThan(1000);
  expect(peak).toBeGreaterThanOrEqual(observed);
  expect(peak).toBeLessThan(observed * 1.0001);
});
it('handles linear travel and rejects cuts, zero pace and nonfinite values', () => {
  const p = makePath('cross', ctx);
  p.keys[0].curve = p.keys[1].curve = 'linear';
  expect(deckPeak(p, venue)).toBeCloseTo((0.68 * 48) / 7.5);
  for (const n of [0, Infinity, NaN, -1]) expect(() => fitPace(p, venue, n, 'time')).toThrow(/positive/);
  p.keys[0].curve = 'hold';
  expect(deckPeak(p, venue)).toBe(Infinity);
  expect(() => fitPace(p, venue, 1.8, 'route')).toThrow(/cut/);
});
