import type { Show } from '../studio/model';
import type { Frame } from '../studio/engine';
import type { CueBalance } from '../studio/balance';

export type PanelPlot = {
  /** Cabinet centre, depth and fader, followed by the two local edge vectors. */
  instances: Float32Array<ArrayBuffer>;
  /** Centre and inverse size of the shared 2:1 image in normalized plot units. */
  crop: [number, number, number, number];
};

/** One projection across the installed panels, including the gaps between
 * them. A group fader never moves the image. Arbitrary wiring projections
 * retain their actual RGB sites instead of getting a rectangular cover. */
export function panelPlot(show: Show, frame?: Frame, balance?: CueBalance): PanelPlot | undefined {
  const panels = show.fixtures.filter(f => f.kind === 'matrix' && f.enabled &&
    !('projection' in f && f.projection) && (!frame || frame.rgb.get(f.id)?.length === 3 * f.ledCount));
  const level = (group: keyof Show['levels']) => balance?.[group]?.gain === 0 ? 0 : show.levels[group];
  if (!panels.length || !panels.some(f => level(f.group))) return;

  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const instances = new Float32Array(panels.length * 8);
  let i = 0;
  for (const f of panels) {
    // Match the rotated emitter layout in normalized Studio coordinates.
    const rad = f.rotation * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
    const ux = c * f.width, uy = s * f.width, vx = -s * f.height, vy = c * f.height;
    const w = (Math.abs(ux) + Math.abs(vx)) / 2, h = (Math.abs(uy) + Math.abs(vy)) / 2;
    x0 = Math.min(x0, f.x - w);
    x1 = Math.max(x1, f.x + w);
    y0 = Math.min(y0, f.y - h);
    y1 = Math.max(y1, f.y + h);
    instances[i++] = f.x;
    instances[i++] = f.y;
    instances[i++] = f.depth;
    instances[i++] = level(f.group);
    instances[i++] = ux;
    instances[i++] = uy;
    instances[i++] = vx;
    instances[i++] = vy;
  }
  const { width, height } = show.venue;
  const span = Math.max((x1 - x0) * width, 2 * (y1 - y0) * height);
  return { instances, crop: [(x0 + x1) / 2, (y0 + y1) / 2, width / span, 2 * height / span] };
}
