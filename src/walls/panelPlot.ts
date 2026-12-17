import type { Fixture, Show } from '../studio/model';
import type { Frame } from '../studio/engine';
import type { CueBalance } from '../studio/balance';
import type { WallMapping, WallUV } from '../studio/projectWall';

// One instanced draw with separate geometry and image-space coordinates.
export const panelStride = 14;
export type PanelPlot = {
  /** Centre, depth, fader, two local edge vectors, then a WallUV. */
  instances: Float32Array<ArrayBuffer>;
  /** Centre and inverse size of the shared 2:1 image in normalized plot units. */
  crop: [number, number, number, number];
  /** Keep the demo's continuous face when only its image changes. */
  festival: boolean;
};

const columns = 16, rows = 8;

function available(f: Fixture, frame?: Frame) {
  return f.enabled && !('projection' in f && f.projection) &&
    (!frame || frame.rgb.get(f.id)?.length === 3 * f.ledCount);
}

// Only this exact patch has a continuous scenic face in front of its RGB tiles.
export function festivalScreen(show: Show, output?: Frame) {
  let n = 0;
  for (const f of show.fixtures) {
    if (f.kind !== 'matrix') continue;
    if (!available(f, output) || f.ledCount !== 64 || f.width !== .027 || f.height !== .059 ||
        f.rotation || f.group !== 'center' || Math.abs(f.depth - 0.96) > 0.001 ||
        Math.abs(f.x - (0.285 + ((n % columns) * 0.43) / (columns - 1))) > 0.001 ||
        Math.abs(f.y - (0.35 + Math.floor(n / columns) * 0.064)) > 0.001)
      return false;
    n++;
  }
  return n === columns * rows;
}

function project(show: Show, panels: Fixture[], festival: boolean) {
  const pins = show.wallScore?.mapping;
  const locks = pins?.length ? new Map(pins.map(({ id, uv }) => [id, uv])) : undefined;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const tiles = panels.map(f => {
    // Match the rotated emitter layout in normalized Studio coordinates.
    const rad = f.rotation * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
    // Canonical zero survives a JSON round trip, including a zero-degree roll.
    const ux = c * f.width, uy = s * f.width || 0, vx = -s * f.height || 0, vy = c * f.height;
    const w = (Math.abs(ux) + Math.abs(vx)) / 2, h = (Math.abs(uy) + Math.abs(vy)) / 2;
    x0 = Math.min(x0, f.x - w);
    x1 = Math.max(x1, f.x + w);
    y0 = Math.min(y0, f.y - h);
    y1 = Math.max(y1, f.y + h);
    return { f, ux, uy, vx, vy };
  });
  const { width, height } = show.venue;
  const span = Math.max((x1 - x0) * width, 2 * (y1 - y0) * height);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, sx = width / span, sy = 2 * height / span;
  const crop: PanelPlot['crop'] = [cx, cy, sx, sy];
  function uv(i: number): WallUV {
    const { f, ux, uy, vx, vy } = tiles[i];
    const lock = locks?.get(f.id);
    if (lock) return [...lock];
    if (festival) return [(i % columns + .5) / columns, (Math.floor(i / columns) + .5) / rows,
      1 / columns, 0, 0, 1 / rows];
    return [.5 + (f.x - cx) * sx, .5 + (f.y - cy) * sy, ux * sx, uy * sy, vx * sx, vy * sy];
  }
  return { tiles, crop, uv };
}

/** Effective image coordinates for a drawing comparison. A fader or a dark
 * cue can conceal a panel without changing the projection on its neighbours. */
export function wallLayout(show: Show): WallMapping {
  const panels = show.fixtures.filter(f => f.kind === 'matrix' && available(f));
  if (!panels.length) return [];
  const { uv } = project(show, panels, festivalScreen(show));
  return panels.map((f, i) => ({ id: f.id, uv: uv(i) }));
}

/** Rectangular cabinets only. Arbitrary wiring projections retain their RGB
 * sites. Unlocked panels auto-fit one image including any gaps between them. */
export function panelPlot(show: Show, frame?: Frame, balance?: CueBalance, festival = festivalScreen(show, frame)):
  PanelPlot | undefined {
  const panels = show.fixtures.filter(f => f.kind === 'matrix' && available(f, frame));
  const level = (group: keyof Show['levels']) => balance?.[group]?.gain === 0 ? 0 : show.levels[group];
  if (!panels.some(f => level(f.group))) return;

  const { tiles, crop, uv } = project(show, panels, festival);
  const instances = new Float32Array(panels.length * panelStride);
  for (const [i, { f, ux, uy, vx, vy }] of tiles.entries()) {
    const offset = i * panelStride;
    instances.set([f.x, f.y, f.depth, festival ? 1 : level(f.group), ux, uy, vx, vy], offset);
    instances.set(uv(i), offset + 8);
  }
  return { instances, crop, festival };
}
