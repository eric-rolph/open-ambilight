import { afterEach, expect, it, vi } from 'vitest';
import type { Frame } from '../engine';
import { MatrixPreview } from '../matrixPreview';
import { createShow, fixture } from '../presets';

afterEach(() => vi.unstubAllGlobals());

function rig() {
  const show = createShow('blank');
  show.master = show.levels.center = 1;
  show.venue.width = show.venue.height = 8;
  const wall = fixture('matrix', 'center', 0.25, 0.5, 0.5, { width: 0.25, height: 0.25, ledCount: 4 });
  const side = { ...wall, id: 'side', x: 0.75, enabled: false };
  const spot = fixture('spot', 'center');
  show.fixtures = [spot, wall, side];
  const frame: Frame = {
    rgb: new Map(show.fixtures.map((f) => [f.id, new Uint8Array(f.ledCount * 3).fill(9)])),
    aim: new Map(),
    fxTime: 1,
  };
  const ctx = {
    canvas: { width: 0, height: 0 },
    drawImage: vi.fn(),
    clearRect: vi.fn(),
    getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; ++i) data.set([i % w, Math.floor(i / w), 200, 255], 4 * i);
      return { data };
    }),
  };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
  const image = { width: 7, height: 7 } as ImageBitmap;
  const preview = new MatrixPreview();
  return {
    preview,
    ctx,
    image,
    show,
    frame,
    spot,
    wall,
    side,
    render: () => preview.apply(frame, show, image),
  };
}

it('samples serpentine rows in wall space, preserving every physical buffer and non-matrix reference', () => {
  const { ctx, show, frame, wall, spot, side, render } = rig();
  const view = render();
  expect(view.matrixImage).toBe(true);
  expect(view.aim).toBe(frame.aim);
  expect(view.rgb.get(spot.id)).toBe(frame.rgb.get(spot.id));
  expect(view.rgb.get(side.id)).toBe(frame.rgb.get(side.id));
  expect([...view.rgb.get(wall.id)!]).toEqual([0, 0, 200, 6, 0, 200, 6, 6, 200, 0, 6, 200]);
  expect(frame.rgb.get(wall.id)!.every((v) => v === 9)).toBe(true);
  expect(frame.matrixImage).toBeUndefined();
  wall.rotation = 180;
  expect([...render().rgb.get(wall.id)!.slice(0, 3)]).toEqual([6, 6, 200]);
  show.master = show.levels.center = 0.5;
  expect(render().rgb.get(wall.id)![2]).toBe(50);
  show.levels.center = 0;
  expect(
    render()
      .rgb.get(wall.id)!
      .every((v) => v === 0),
  ).toBe(true);
  expect(ctx.getImageData).toHaveBeenCalledTimes(1);
});

it('projects one image over separated panels with physical venue aspect', () => {
  const { side, show, wall, render } = rig();
  side.enabled = true;
  const { rgb } = render();
  expect([...rgb.get(wall.id)!.slice(0, 6)]).toEqual([0, 2, 200, 2, 2, 200]);
  expect([...rgb.get(side.id)!.slice(0, 6)]).toEqual([4, 2, 200, 6, 2, 200]);
  show.venue.height *= 3;
  expect(render().rgb.get(wall.id)![1]).toBe(0);
});

it('caps readback, ignores native and disabled walls and gracefully releases failed images', () => {
  const { ctx, show, wall, frame, preview, render } = rig();
  frame.matrixImage = true;
  expect(render()).toBe(frame);
  frame.matrixImage = false;
  wall.enabled = false;
  expect(render()).toBe(frame);
  expect(ctx.drawImage).not.toHaveBeenCalled();
  wall.enabled = true;
  preview.apply(frame, show, { width: 3840, height: 2160 } as ImageBitmap);
  expect(ctx.canvas).toEqual({ width: 640, height: 360 });
  ctx.getImageData.mockImplementationOnce(() => {
    throw new Error('Readback failed');
  });
  expect(render()).toBe(frame);
  expect(render().matrixImage).toBe(true);
  preview.clear();
  expect(render().matrixImage).toBe(true);
  expect(ctx.getImageData).toHaveBeenCalledTimes(4);
});
