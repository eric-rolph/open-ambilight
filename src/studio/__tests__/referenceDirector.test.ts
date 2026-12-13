import { afterEach, describe, expect, it, vi } from 'vitest';
import { directReference, interpret, type Shot } from '../referenceDirector';
import type { Visual } from '../referenceMetrics';

function frame(time: number, overrides: Partial<Visual> = {}, cut = false): Shot {
  return {
    time,
    cut,
    visual: {
      colors: ['#294499', '#cccc55', '#ffffff'],
      zones: ['#222266', '#444466', '#000000'],
      level: 0.18,
      coverage: 0.3,
      peak: 0.9,
      x: 0.5,
      y: 0.5,
      width: 0.81,
      grid: Array(24).fill(0.18),
      angle: 0,
      coherence: 0.08,
      ...overrides,
    },
  };
}

function mock(response: unknown) {
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json(response));
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:5191' });
  return request;
}
afterEach(() => vi.unstubAllGlobals());

describe('Reference direction', () => {
  it('keeps true black, specials, silhouettes, fan and diagonals visually distinct', () => {
    const dark = frame(0, { level: 0, peak: 0.02, coverage: 0 });
    const key = frame(1, { width: 0.25, coverage: 0.04 });
    const sides = frame(2, {
      grid: Array.from({ length: 24 }, (_, k) => ([2, 3].includes(k % 6) ? 0 : 0.18)),
    });
    const shapes = interpret(
      [dark, key, sides, frame(4), frame(6, { coherence: 0.8, angle: 38 })],
      'concert',
    );
    expect(shapes.map((s) => s.style)).toEqual(['blackout', 'special', 'silhouette', 'fan', 'cross']);
    expect(shapes[0]).toMatchObject({ gain: 0, fade: 0, travel: 0 });
    expect(shapes[1].zoom).toBeLessThan(shapes[3].zoom);
    expect(shapes[4].travel).toBeGreaterThan(0);
    expect(shapes[4].zoom).toBeLessThan(shapes[3].zoom);
  });
  it('considers continuity and both neighbors before inferring motion and impact', () => {
    const main = [frame(0), frame(0.3, { x: 0.28 }), frame(1, { level: 0.64, coverage: 0.8 }), frame(4)];
    const a = interpret(main, 'concert');
    expect(a[1].style).toBe('sweep');
    expect(a[1].fade).toBeLessThan(0.3);
    expect(a[2].style).toBe('pulse');
    main[1].cut = true;
    main[3].cut = true;
    const b = interpret(main, 'concert');
    expect(b[1]).toMatchObject({ style: 'hold', travel: 0 });
    expect(b[2].style).not.toBe('pulse');
    expect(interpret(main, 'theatre').every((s) => !s.travel)).toBe(true);
  });
  it('sends only reduced evidence, supplied brief and numeric designs, retaining input and order', async () => {
    const shots = [{ ...frame(0), file: 'private-file.mp4' }, frame(1)];
    const current = interpret(shots, 'concert').map((d) => ({
      ...d,
      reason: 'Private cue notes',
      path: 'not sent',
    }));
    const reply = current.map(({ path, ...d }, i) => ({ ...d, n: i + 1, zoom: 7, reason: 'Fan' }));
    const request = mock({ designs: reply });
    const result = await directReference('zoom 7', shots, current, 'concert', new AbortController().signal);
    expect(result.every((d) => d.zoom === 7)).toBe(true);
    expect(current.every((d) => d.zoom !== 7)).toBe(true);
    const [url, options] = request.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:5193/api/direct');
    const input = String(options.body);
    expect(input).not.toMatch(/private|file|path|grid|zones|reason/i);
    expect(JSON.parse(input)).toMatchObject({
      task: 'reference',
      genre: 'concert',
      brief: 'zoom 7',
      frames: [{ time: 0, color: '#294499', level: 18, area: 30, cut: false }, { time: 1 }],
    });
  });
  it('rejects incomplete, extra or out-of-range output without partial edits', async () => {
    const shots = [frame(0), frame(2)];
    const current = interpret(shots, 'concert');
    const copy = structuredClone(current);
    const [a, b] = current.map((d, i) => ({ ...d, n: i + 1 }));
    for (const designs of [
      [a],
      [b, a],
      [a, a],
      [a, { ...b, zoom: 1 }],
      [a, { ...b, travel: 1.1 }],
      [a, { ...b, gain: -1 }],
      [a, { ...b, fade: 11 }],
      [a, { ...b, style: 'laser' }],
      [a, { ...b, extra: 'field' }],
      [a, { ...b, reason: '<invalid>' }],
    ]) {
      mock({ designs });
      await expect(
        directReference('', shots, current, 'concert', new AbortController().signal),
      ).rejects.toThrow(/invalid reference/);
    }
    expect(current).toEqual(copy);
  });
  it('does not call the service for invalid input or an aborted draft', async () => {
    const m = mock({});
    const s = frame(0),
      current = interpret([s], 'concert');
    await expect(directReference('', [s], current, 'concert', AbortSignal.abort())).rejects.toThrow();
    await expect(
      directReference('', [s, s], [...current, ...current], 'concert', new AbortController().signal),
    ).rejects.toThrow(/order/);
    await expect(
      directReference('', [s], [{ ...current[0], zoom: Infinity }], 'concert', new AbortController().signal),
    ).rejects.toThrow();
    await expect(directReference('', [], [], 'concert', new AbortController().signal)).rejects.toThrow();
    expect(m).not.toHaveBeenCalled();
  });
});
