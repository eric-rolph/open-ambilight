import { cameraFor, cameraAngles, type Viewpoint } from './gpu/camera';
import { clamp, type Venue } from './model';
import { type Point } from './heads';
import { type FocusPath } from './focusPath';
import { pointSeries } from './pathGraphics';

// Keep the dragged mark at its original depth, or keep height with Shift.
// Project the position at pointer-down first to avoid a jump if a user
// grabs the edge of a handle rather than its centre.
export function stageDrag(
  v: Venue,
  angle: number | Viewpoint,
  w: number,
  h: number,
  start: Point,
  dx: number,
  dy: number,
  level: boolean,
) {
  const c = cameraFor(v, typeof angle === 'number' ? cameraAngles[angle] : angle, w, h);
  const a = c.project(start.x, start.y, start.depth);
  if (!level) {
    const moved = c.onDepth(a.x + dx, a.y + dy, start.depth);
    return moved && { x: clamp(moved.x), y: clamp(moved.y) };
  }
  const x = (a.x + dx - w * 0.5) / c.focal,
    y = (a.y + dy - h * 0.484) / c.focal;
  const ray = (i: number) => c.forward[i] + x * c.right[i] + y * c.down[i];
  // When the camera is nearly level with the mark, a one-pixel motion can
  // send it the full depth of the venue. Require an elevated view instead.
  const rise = start.y * v.height - c.eye[1];
  if (Math.abs(rise) < 0.01 * Math.max(v.width, v.depth, v.height)) return;
  const distance = rise / ray(1);
  if (!Number.isFinite(distance) || distance < c.near || distance > c.far) return;
  return {
    x: clamp((c.eye[0] + ray(0) * distance) / v.width),
    depth: clamp((c.eye[2] + ray(2) * distance) / v.depth),
  };
}
export function stageOverlay(el: SVGSVGElement, v: Venue, angle: number, p: FocusPath, pick: number) {
  const w = el.clientWidth,
    h = el.clientHeight;
  if (!w || !h) return;
  const c = cameraFor(v, cameraAngles[angle], w, h);
  const xy = (pt: Point) => {
    const q = c.project(pt.x, pt.y, pt.depth);
    return [q.x.toFixed(2), q.y.toFixed(2)].join(' ');
  };
  const course = pointSeries(p)
    .map(({ p, cut }, i) => (i && !cut ? 'L' : 'M') + xy(p))
    .join('');
  const handles = p.keys.map(
    (
      k,
      i,
    ) => `<g data-fpk="${i}" class="fp-handle" transform="translate(${xy(k)})"><title>Key ${i + 1} · Drag for width and height. Shift-drag to move along the deck.</title>
 <circle r="10" fill="transparent"/><circle r="${pick === i ? 5 : p.keys.length > 18 ? 2 : 3.5}" fill="${pick === i ? '#75fce1' : '#142733'}" stroke="#acffec" stroke-width="1.3"/></g>`,
  );
  el.setAttribute('viewBox', `0 0 ${w} ${h}`);
  el.innerHTML = `<g fill="none" pointer-events="none"><path d="${course}" stroke="#071521" stroke-width="3" opacity=".5"/><path d="${course}" stroke="#79ebd4" stroke-width="1.2" stroke-dasharray="4 4"/></g>
 ${handles.filter((_, i) => i !== pick).join('')}${handles[pick]}
 <g pointer-events="none" stroke="#ffd695" fill="none"><path id="fp-plumb" stroke-dasharray="2 2"/><circle id="fp-pin" r="7" stroke-width="1.6"/></g>`;
  return (pt: Point) => {
    el.querySelector('#fp-pin')?.setAttribute('transform', 'translate(' + xy(pt) + ')');
    el.querySelector('#fp-plumb')?.setAttribute('d', 'M' + xy(pt) + 'L' + xy({ ...pt, y: 1 }));
  };
}
