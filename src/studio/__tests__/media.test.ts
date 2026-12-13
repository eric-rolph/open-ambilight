import { afterEach, describe, it, expect, vi } from 'vitest';
import { MediaDeck } from '../media';
import { createShow, fixture } from '../presets';
import { type Frame } from '../engine';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const image = () => new File(['image'], 'stage.png', { type: 'image/png' });
const movie = () => new File(['movie'], 'loop.mp4', { type: 'video/mp4' });

function browser() {
  const pixels = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0]);
  const read = vi.fn(() => ({ data: pixels }));
  const context = { clearRect: vi.fn(), drawImage: vi.fn(), getImageData: read };
  const bitmap = { width: 2, height: 2, close: vi.fn() };
  const open = vi.fn(async () => bitmap);
  const video = {
    duration: 8,
    videoWidth: 2,
    videoHeight: 2,
    currentTime: 0,
    readyState: 4,
    paused: true,
    muted: false,
    loop: false,
    seeking: false,
    play: vi.fn(async () => {
      video.paused = false;
    }),
    pause: vi.fn(() => {
      video.paused = true;
    }),
    removeAttribute: vi.fn(),
    load: vi.fn(),
    onloadeddata: undefined as undefined | (() => void),
    onseeked: undefined as undefined | (() => void),
    onerror: undefined as undefined | (() => void),
  };
  vi.stubGlobal('createImageBitmap', open);
  vi.stubGlobal('document', {
    createElement: (tag: string) => (tag === 'video' ? video : { getContext: () => context }),
  });
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  return { open, bitmap, read, video, url, revoke };
}

function build() {
  const invalidate = vi.fn(),
    error = vi.fn();
  const deck = new MediaDeck(error, invalidate);
  deck.opacity = 1;
  const show = createShow('blank');
  show.master = show.levels.center = show.levels.wings = 1;
  show.venue.width = show.venue.height = 10;
  const tile = fixture('matrix', 'center', 0.5, 0.5, 0.5, { width: 1, height: 1, ledCount: 4 });
  const spot = fixture('spot', 'wings', 0, 1, 0.5, { ledCount: 1 });
  show.fixtures = [tile, spot];
  const frame: Frame = {
    rgb: new Map([
      [tile.id, new Uint8Array(12)],
      [spot.id, new Uint8Array(3)],
    ]),
    aim: new Map(),
  };
  const render = (time = 0, playing = false, blackout = false, solo?: 'center' | 'wings') => {
    for (const a of frame.rgb.values()) a.fill(40);
    deck.apply(frame, show, time, playing, blackout, solo);
    return { wall: Array.from(frame.rgb.get(tile.id)!), point: Array.from(frame.rgb.get(spot.id)!) };
  };
  return { deck, show, tile, spot, render, invalidate, error };
}

describe('Session media overlay', () => {
  it('projects a still by true LED coordinates with serpentine rows, source alpha and cache invalidation', async () => {
    const { bitmap, read } = browser();
    const { deck, show, render, spot } = build();
    const before = structuredClone(show);
    await deck.open(image());
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(deck.title).toBe('stage.png');
    expect(deck.video).toBe(false);
    expect(render()).toEqual({ wall: [255, 0, 0, 0, 255, 0, 40, 40, 40, 0, 0, 255], point: [0, 0, 255] });
    expect(show).toEqual(before);
    spot.y = 0;
    expect(render().point).toEqual([255, 0, 0]);
    expect(read).toHaveBeenCalledOnce();
    deck.clear();
    expect(deck.active).toBe(false);
    expect(render().point).toEqual([40, 40, 40]);
  });
  it('respects the master, group dimmer and overlay opacity without dimming the original twice', async () => {
    browser();
    const { deck, show, tile, render } = build();
    await deck.open(image());
    show.master = 0.5;
    show.levels.center = 0.5;
    deck.opacity = 0.5;
    deck.target = 'center';
    expect(render().wall.slice(0, 3)).toEqual([52, 20, 20]);
    expect(render().point).toEqual([40, 40, 40]);
    expect(render(0, false, false, 'wings').wall).toEqual(Array(12).fill(0));
    expect(render(0, false, true).point).toEqual([0, 0, 0]);
    tile.enabled = false;
    expect(render().wall).toEqual(Array(12).fill(0));
    tile.enabled = true;
    show.levels.center = 0;
    expect(render().wall).toEqual(Array(12).fill(0));
    deck.clear();
  });
  it('matches a muted clip to the transport, repaints paused seeks and revokes the blob URL', async () => {
    const { video, revoke, read } = browser();
    const { deck, render, invalidate, error } = build();
    const task = deck.open(movie());
    video.onloadeddata!();
    await task;
    expect(deck.video).toBe(true);
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    render(10, true);
    expect(video.currentTime).toBe(2);
    expect(video.play).toHaveBeenCalledOnce();
    render(10, false);
    expect(video.paused).toBe(true);
    invalidate.mockClear();
    video.onseeked!();
    expect(invalidate).toHaveBeenCalledOnce();
    const reads = read.mock.calls.length;
    render(10, false);
    expect(read.mock.calls.length).toBe(reads + 1);
    deck.restart(10);
    render(12, false);
    expect(video.currentTime).toBe(2);
    deck.clear();
    expect(revoke).toHaveBeenCalledWith('blob:test');
    expect(error).not.toHaveBeenCalled();
  });
  it('retains a good still on a failed video replacement and disposes stale loads', async () => {
    const { video, revoke, open, bitmap, url } = browser();
    const { deck } = build();
    await deck.open(image());
    await expect(deck.open(new File(['bad'], 'bad.svg', { type: 'image/svg+xml' }))).rejects.toThrow(
      /raster/,
    );
    expect(url).not.toHaveBeenCalled();
    const bad = deck.open(movie());
    video.onerror!();
    await expect(bad).rejects.toThrow(/codec/);
    expect(deck.title).toBe('stage.png');
    expect(revoke).toHaveBeenCalledOnce();
    const pending = deck.open(movie());
    deck.clear();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(revoke).toHaveBeenCalledTimes(2);
    let resolve!: (v: typeof bitmap) => void;
    open.mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      }),
    );
    const stale = deck.open(image());
    deck.clear();
    resolve(bitmap);
    await expect(stale).rejects.toMatchObject({ name: 'AbortError' });
    expect(bitmap.close).toHaveBeenCalledTimes(2);
    expect(deck.active).toBe(false);
  });
});
