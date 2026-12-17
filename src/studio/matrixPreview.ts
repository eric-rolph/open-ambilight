import { computeFixtureLedCoords } from '../engine/stageDesigner';
import type { ProjectedFixture } from '../types';
import type { Frame } from './engine';
import { clamp, type Fixture, type Show } from './model';

// A projection is shared across panels. Keep dark groups in the plot so a
// fader move cannot accidentally reframe the rest of a tiled wall.
function project(tiles: Fixture[], venue: Show['venue'], width: number, height: number) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  const paths = tiles.map((tile) => computeFixtureLedCoords(tile, tile.ledCount));
  for (const path of paths) {
    for (const { x, y } of path) {
      left = Math.min(x, left);
      right = Math.max(x, right);
      top = Math.min(y, top);
      bottom = Math.max(y, bottom);
    }
  }
  const dx = Math.max(1e-6, right - left),
    dy = Math.max(1e-6, bottom - top);
  const aspect = (dx * Math.max(0.01, venue.width)) / (dy * Math.max(0.01, venue.height));
  // Same centred crop as MediaDeck, but relative to the mounted wall.
  const sx = Math.min(1, (aspect * height) / width) / dx;
  const sy = Math.min(1, width / (height * aspect)) / dy;
  return paths.map((path, i) => ({
    geometry: { ...tiles[i] } as ProjectedFixture,
    output: new Uint8Array(path.length * 3),
    indices: Uint32Array.from(path, ({ x, y }) => {
      const u = Math.round(clamp(0.5 + (x - (left + right) / 2) * sx) * (width - 1));
      const v = Math.round(clamp(0.5 + (y - (top + bottom) / 2) * sy) * (height - 1));
      return (v * width + u) * 4;
    }),
  }));
}

function matches(a: ProjectedFixture, b: ProjectedFixture) {
  return (
    a.id === b.id &&
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.rotation === b.rotation &&
    a.ledCount === b.ledCount &&
    a.projection === b.projection
  );
}

/** Viewport only. The caller owns the bitmap. Like ShowEngine, this reuses
 * output storage between paints. Never forward the result to device output. */
export class MatrixPreview {
  private context?: CanvasRenderingContext2D;
  private pixels?: Uint8ClampedArray;
  private last?: ImageBitmap;
  private maps: ReturnType<typeof project> = [];
  private venueWidth = 0;
  private venueHeight = 0;
  private rgb = new Map<string, Uint8Array>();

  clear() {
    this.context = undefined;
    this.last = undefined;
    this.pixels = undefined;
    this.maps = [];
    this.rgb.clear();
  }

  apply(frame: Frame, show: Show, bitmap: ImageBitmap): Frame {
    if (!bitmap.width || !bitmap.height || frame.matrixImage) return frame;
    const tiles = show.fixtures.filter((f) => f.enabled && f.kind === 'matrix' && frame.rgb.has(f.id));
    if (!tiles.length) return frame;
    const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.floor(bitmap.width * scale));
    const height = Math.max(1, Math.floor(bitmap.height * scale));
    if (!this.context) {
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      if (!ctx) return frame;
      this.context = ctx;
    }
    const ctx = this.context;
    if (ctx.canvas.width !== width || ctx.canvas.height !== height) {
      ctx.canvas.width = width;
      ctx.canvas.height = height;
      this.maps = [];
    }
    if (bitmap !== this.last || !this.pixels) {
      try {
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(bitmap, 0, 0, width, height);
        this.pixels = ctx.getImageData(0, 0, width, height).data;
        this.last = bitmap;
      } catch {
        this.clear();
        return frame;
      }
    }
    const { venue } = show;
    if (
      this.venueWidth !== venue.width ||
      this.venueHeight !== venue.height ||
      this.maps.length !== tiles.length ||
      tiles.some((f, i) => !matches(f, this.maps[i].geometry))
    ) {
      this.maps = project(tiles, venue, width, height);
      this.venueWidth = venue.width;
      this.venueHeight = venue.height;
      this.rgb = new Map(frame.rgb);
    }
    // Worker frames can replace buffers even when the patch is unchanged.
    for (const id of this.rgb.keys()) if (!frame.rgb.has(id)) this.rgb.delete(id);
    frame.rgb.forEach((pixels, id) => this.rgb.set(id, pixels));
    const pixels = this.pixels;
    tiles.forEach((f, i) => {
      const { indices, output } = this.maps[i];
      const level = clamp(show.master * show.levels[f.group]) / 255;
      for (let j = 0, p = 0; j < indices.length; j++) {
        const at = indices[j],
          gain = level * pixels[at + 3];
        output[p++] = Math.round(pixels[at] * gain);
        output[p++] = Math.round(pixels[at + 1] * gain);
        output[p++] = Math.round(pixels[at + 2] * gain);
      }
      this.rgb.set(f.id, output);
    });
    return { ...frame, matrixImage: true, rgb: this.rgb };
  }
}
