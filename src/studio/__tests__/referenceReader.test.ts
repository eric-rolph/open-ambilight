import { afterEach, describe, expect, it, vi } from 'vitest';
import { changes, measure, type Sample } from '../referenceMetrics';
import { openReference, readVisual, scanReference, selectMoments } from '../referenceReader';

const crop = { x: 0, y: 0, w: 1, h: 1 };
const clip = () => new File(['test'], 'canvas.webm', { type: 'video/webm;codecs=vp8' });
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function browser() {
  const video = Object.assign(new EventTarget(), {
    videoWidth: 3840,
    videoHeight: 2160,
    duration: 8,
    readyState: 2,
    paused: false,
    muted: false,
    seeking: false,
    load: vi.fn(),
    removeAttribute: vi.fn(),
    pause() {
      this.paused = true;
    },
    position: 0,
    finish() {
      this.seeking = false;
      video.dispatchEvent(new Event('seeked'));
    },
    currentTime: 0,
  });
  Object.defineProperty(video, 'currentTime', {
    get() {
      return this.position;
    },
    set(t: number) {
      this.seeking = true;
      this.position = t;
    },
  });
  const image = Object.assign(new EventTarget(), {
    naturalWidth: 2048,
    naturalHeight: 512,
    removeAttribute: vi.fn(),
  });
  const ctx = {
    canvas: { width: 0, height: 0 },
    drawImage: vi.fn(),
    clearRect: vi.fn(),
    getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4).fill(255),
    })),
  };
  const canvas = { getContext: vi.fn(() => ctx) };
  const create = vi.fn((tag: string) => (tag === 'img' ? image : tag === 'video' ? video : canvas));
  vi.stubGlobal('document', { createElement: create });
  const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:local');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const control = new AbortController(),
    signal = control.signal;
  const movie = () => {
    const opened = openReference(clip(), signal);
    video.dispatchEvent(new Event('loadeddata'));
    return opened;
  };
  return { video, image, ctx, canvas, signal, control, movie, url, revoke };
}

describe('Local reference reader', () => {
  it('rejects unsupported files and cancelled opens without creating a URL', async () => {
    const { control, signal, url } = browser();
    await expect(
      openReference(new File(['bad'], 'test.jpg', { type: 'image/svg+xml' }), signal),
    ).rejects.toThrow();
    await expect(openReference(new File([], 'empty.bmp'), signal)).rejects.toThrow();
    control.abort();
    await expect(openReference(clip(), signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(url).not.toHaveBeenCalled();
  });

  it('revokes the URL for corruption, missing video and cancelled loads', async () => {
    const { video, revoke, control, signal, movie } = browser();
    const failed = openReference(clip(), signal);
    video.dispatchEvent(new Event('error'));
    await expect(failed).rejects.toThrow(/decode/);
    video.videoWidth = 0;
    await expect(movie()).rejects.toThrow(/picture/);
    const cancelled = openReference(clip(), signal);
    control.abort();
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
    expect(revoke).toHaveBeenCalledTimes(3);
  });

  it('takes one crop from a still and reuses its small readback surface', async () => {
    const { signal, image, ctx, canvas, revoke } = browser();
    const opened = openReference(new File(['pixels'], 'frame.png'), signal);
    image.dispatchEvent(new Event('load'));
    const reader = await opened;
    expect(reader.duration).toBe(0);
    const progress = vi.fn();
    const samples = await scanReference(reader, { ...crop, x: 0.5, w: 0.5 }, 0, 0, 4, signal, progress);
    expect(samples).toHaveLength(1);
    expect(samples[0].visual.level).toBeCloseTo(1);
    expect(progress.mock.calls).toEqual([
      [0, 1],
      [1, 1],
    ]);
    expect(ctx.drawImage).toHaveBeenCalledWith(image, 1024, 0, 1024, 512, 0, 0, 192, 96);
    readVisual(reader.element, crop);
    expect(ctx.getImageData).toHaveBeenLastCalledWith(0, 0, 192, 48);
    expect(canvas.getContext).toHaveBeenCalledOnce();
    reader.close();
    reader.close();
    expect(revoke).toHaveBeenCalledOnce();
    await expect(reader.seek(0, signal)).rejects.toThrow(/closed/);
  });

  it('ignores stale decoder events, honours only the latest seek and releases pending reads on close', async () => {
    const { movie, video, signal, revoke } = browser();
    const reader = await movie();
    expect(video.muted).toBe(true);
    const first = reader.seek(1.5, signal);
    const second = reader.seek(3.25, signal);
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    expect(video.currentTime).toBe(3.25);
    expect(video.paused).toBe(true);
    const resolved = vi.fn();
    const done = second.then(resolved);
    video.dispatchEvent(new Event('seeked'));
    await Promise.resolve();
    expect(resolved).not.toHaveBeenCalled();
    expect(() => readVisual(reader.element, crop)).toThrow(/ready/);
    video.finish();
    await done;
    expect(resolved).toHaveBeenCalledOnce();
    const pending = reader.seek(6, signal);
    reader.close();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(video.load).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledOnce();
  });

  it('times out a stalled decoder and leaves the reader available for a different seek', async () => {
    vi.useFakeTimers();
    const { movie, video, signal } = browser();
    const reader = await movie();
    const timeout = expect(reader.seek(1, signal)).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(15001);
    await timeout;
    const recovered = reader.seek(5, signal);
    video.finish();
    await recovered;
    expect(vi.getTimerCount()).toBe(0);
    reader.close();
  });

  it('bounds requests before seeking, preserves clip timestamps and stops on cancellation', async () => {
    const { movie, control, signal, ctx } = browser();
    const reader = await movie();
    const seek = vi.spyOn(reader, 'seek').mockResolvedValue(undefined);
    const progress = vi.fn();
    for (const bounds of [
      [0, 8, 115],
      [2, 1, 2],
      [0, 9, 2],
      [0, 1, 0],
      [-1, 0, 1],
      [0, 1, NaN],
    ] as const) {
      await expect(
        scanReference(reader, crop, bounds[0], bounds[1], bounds[2], signal, progress),
      ).rejects.toThrow();
    }
    for (const region of [
      { ...crop, x: 0.2 },
      { ...crop, y: -1 },
      { ...crop, h: 0 },
      { ...crop, w: Infinity },
    ])
      await expect(scanReference(reader, region, 0, 1, 2, signal, progress)).rejects.toThrow(/crop/);
    expect(seek).not.toHaveBeenCalled();
    const samples = await scanReference(reader, crop, 4.25, 5, 4, signal, progress);
    expect(samples.map((s) => s.time)).toEqual([4.25, 4.5, 4.75]);
    expect(progress.mock.calls).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
    await expect(
      scanReference(reader, crop, 1, 8, 4, signal, (n) => {
        if (n === 1) control.abort();
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(ctx.getImageData).toHaveBeenCalledTimes(4);
    reader.close();
  });

  it('samples an intrinsic canvas including portrait content', () => {
    const { ctx } = browser();
    const src = { width: 1440, height: 2560 } as HTMLCanvasElement;
    readVisual(src, crop);
    expect(ctx.drawImage).toHaveBeenCalledWith(src, 0, 0, 1440, 2560, 0, 0, 108, 192);
  });
});

function light(rgb: number[], start = 0, stop = 12) {
  const pixels = new Uint8ClampedArray(12 * 8 * 4);
  for (let j = 0; j < 12 * 8; j++)
    pixels.set([...(j % 12 >= start && j % 12 < stop ? rgb : [0, 0, 0]), 255], 4 * j);
  return measure(pixels, 12, 8);
}
const wash = (n: number) => light([n, n, n]);
describe('Moment selection', () => {
  it('includes the opening and balances a brief highlight, a dip and a chromatic change', () => {
    const samples: Sample[] = Array.from({ length: 48 }, (_, i) => ({
      time: i / 4,
      visual: i === 10 ? wash(255) : i >= 22 && i < 26 ? wash(0) : i >= 36 ? light([250, 18, 80]) : wash(92),
    }));
    const picks = selectMoments(samples, 4, true);
    expect(picks[0]).toBe(0);
    expect(picks).toContain(10);
    expect(picks.some((i) => i >= 22 && i < 26)).toBe(true);
    expect(picks).toContain(36);
    expect(picks).toEqual([...new Set(picks)].sort((a, b) => a - b));
  });
  it('can skip an apparent shot boundary while preserving the settled view', () => {
    const white = [230, 230, 230];
    const samples = Array.from({ length: 16 }, (_, i) => ({
      time: i / 2,
      visual: i < 8 ? light(white, 0, 3) : light(white, 9, 12),
    }));
    expect(changes(samples)[8].cut).toBe(true);
    expect(selectMoments(samples, 2, false)).toEqual([0, 8]);
    const protectedFrames = selectMoments(samples, 3, true);
    expect(protectedFrames).not.toContain(8);
    expect(protectedFrames.some((i) => i > 8)).toBe(true);
  });
  it('spaces steady light across the sample range and handles empty and still inputs', () => {
    const samples = Array.from({ length: 40 }, (_, i) => ({ time: i, visual: wash(120) }));
    expect(selectMoments([], 4, true)).toEqual([]);
    expect(selectMoments(samples.slice(0, 1), 4, false)).toEqual([0]);
    expect(selectMoments(samples, 0, true)).toEqual([]);
    expect(selectMoments(samples, 4, true)).toEqual([0, 10, 20, 30]);
  });
});
