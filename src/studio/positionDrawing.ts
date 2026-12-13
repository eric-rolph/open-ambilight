import type { Show, Fixture } from './model';
import { type Point3, type SetPiece, origin, transform } from './scenic';
import { cameraAngles, cameraFor, type Viewpoint } from './gpu/camera';
import { esc } from './ui';
import { stageDrag } from './pathStage';
import { fixturePoint, localPoint } from './hanging';
import { type Plot, type View } from './scenicPlot';

export type PositionView = { plot: Plot; view: View } | { angle: number | Viewpoint; w: number; h: number };
type Screen = { x: number; y: number };
export function drawingView(s: Show, view: PositionView) {
  const v = s.venue;
  if ('angle' in view) {
    const c = cameraFor(
      v,
      typeof view.angle === 'number' ? cameraAngles[view.angle] : view.angle,
      view.w,
      view.h,
    );
    return ([x, y, z]: Point3) => c.project(x / v.width, 1 - y / v.height, z / v.depth);
  }
  const { left, bottom, scale } = view.plot;
  return ([x, y, z]: Point3) => ({
    x: left + scale * (view.view === 'side' ? z : x),
    y: bottom - scale * (view.view === 'plan' ? z : y),
  });
}
export function pieceDrag(
  s: Show,
  p: SetPiece,
  center: Point3,
  view: PositionView,
  dx: number,
  dy: number,
  flat: boolean,
  snap: number,
) {
  const v = s.venue;
  if (!('angle' in view)) throw Error('Use an audience camera to move the piece in 3D.');
  const [x, y, z] = center;
  const q = stageDrag(
    v,
    view.angle,
    view.w,
    view.h,
    { x: x / v.width, y: 1 - y / v.height, depth: z / v.depth },
    dx,
    dy,
    flat,
  );
  if (!q) throw Error('Choose Balcony for a clearer view along the deck.');
  const round = (a: number) => (snap ? Math.round(a / snap) * snap : a);
  return {
    ...p,
    x: round(p.x + q.x * v.width - x),
    y: q.y == null ? p.y : round(p.y + (1 - q.y) * v.height - y),
    z: q.depth == null ? p.z : round(p.z + q.depth * v.depth - z),
  };
}

// Intersect the pointer's nearest point on a projected bar with its local
// width axis. Adjacent fixtures stay fixed even on pitched or rolled trusses.
export function slideFixture(
  s: Show,
  p: SetPiece,
  f: Fixture,
  view: PositionView,
  dx: number,
  dy: number,
  snap: number,
): Point3 {
  const at = localPoint(p, fixturePoint(f, s.venue));
  const world = transform(p, [p.x, p.y, p.z]);
  const project = drawingView(s, view);
  const sample = (x: number) => project(world(x, at[1], at[2]));
  const a = sample(at[0]),
    b = sample(at[0] + 1);
  const ux = b.x - a.x,
    uy = b.y - a.y;
  if (Math.hypot(ux, uy) < 0.1) throw Error('Change views to see the length of this position.');
  const target = ux * dx + uy * dy;
  const sign = Math.sign(target);
  if (!sign) return at;
  let lo = 0,
    hi = Math.max(p.width, Math.abs(at[0]) + p.width / 2);
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2,
      q = sample(at[0] + mid * sign);
    if (sign * ((q.x - a.x) * ux + (q.y - a.y) * uy - target) < 0) lo = mid;
    else hi = mid;
  }
  const x = at[0] + (sign * (lo + hi)) / 2;
  return [
    Math.max(
      Math.min(-p.width / 2, at[0]),
      Math.min(Math.max(p.width / 2, at[0]), snap ? Math.round(x / snap) * snap : x),
    ),
    at[1],
    at[2],
  ];
}
export function drawMounts(
  svg: SVGSVGElement,
  s: Show,
  index: number,
  view: PositionView,
  member?: string,
  picked?: Set<string>,
) {
  const p = s.set?.[index];
  const w = svg.clientWidth,
    h = svg.clientHeight;
  if (!w || !h || !p) {
    svg.replaceChildren();
    return;
  }
  const stage = 'angle' in view;
  const project = drawingView(s, view);
  const fx = new Map(s.fixtures.map((f) => [f.id, f]));
  const center = origin(p, s.venue, fx);
  if (!center) {
    svg.replaceChildren();
    return;
  }
  const screen = project(center);
  const path = (pt: Screen) => pt.x.toFixed(2) + ' ' + pt.y.toFixed(2);
  const world = transform(p, center);
  const line = (x: number) => project(world(x, 0, 0));
  const axis = [line(-p.width / 2), line(p.width / 2)];
  const n = p.hung?.length || 0;
  const points = new Set(p.hung);
  const controls: string[] = [];
  const strokes: string[] = [];
  if (stage) {
    // Other positions can be picked on the rig without hunting in the list.
    for (const [j, other] of (s.set ?? []).entries()) {
      if (j === index || !other.hung) continue;
      const axis = transform(other, [other.x, other.y, other.z]);
      const a = project(axis(-other.width / 2, 0, 0)),
        b = project(axis(other.width / 2, 0, 0));
      controls.push(
        `<path data-support="${j}" d="M${path(a)}L${path(b)}" fill="none" stroke="transparent" stroke-width="10"><title>${esc(other.name)} · ${other.hung.length} fixtures</title></path>`,
      );
    }
    const corners = Array.from({ length: 8 }, (_, i) =>
      project(
        world(
          p.width * (i & 1 ? 0.5 : -0.5),
          p.height * (i & 2 ? 0.5 : -0.5),
          p.depth * (i & 4 ? 0.5 : -0.5),
        ),
      ),
    );
    for (let i = 0; i < 8; i++)
      for (const d of [1, 2, 4])
        if (!(i & d)) strokes.push('M' + path(corners[i]) + 'L' + path(corners[i + d]));
    controls.push(
      `<path data-position="move" d="M${path(axis[0])}L${path(axis[1])}" fill="none" stroke="transparent" stroke-width="13"/>`,
    );
  }
  let top = '';
  let prev: Screen | undefined;
  for (const [i, f] of s.fixtures.entries()) {
    if (!points.has(f.id)) continue;
    const a = fixturePoint(f, s.venue),
      q = project(a);
    if (q.x < 0 || q.x > w || q.y < 0 || q.y > h) continue;
    const on = member === f.id;
    if (!on && prev && Math.hypot(prev.x - q.x, prev.y - q.y) < 3) continue;
    prev = q;
    const foot = line(localPoint(p, a)[0]);
    strokes.push('M' + path(foot) + 'L' + path(q));
    const label =
      on || (!stage && n <= 36 && Math.hypot(axis[0].x - axis[1].x, axis[0].y - axis[1].y) > n * 23);
    const hit = `<g data-member="${i}" transform="translate(${path(q)})">
    <title>${i + 1} · ${esc(f.name)} · Drag along ${esc(p.name)}</title>
    <circle r="8" fill="transparent"/><circle r="${on ? 5.5 : stage ? 2.8 : 4}" fill="${on ? '#ffcd86' : '#122331'}" stroke="${on ? '#fff3dd' : '#76f2da'}" stroke-width="1.5"/>
    ${label ? `<text y="${q.y > h - 26 ? -11 : 18}" fill="${on ? '#ffd397' : '#b6d7dc'}">${i + 1}</text>` : ''}</g>`;
    if (on) top = hit;
    else controls.push(hit);
  }
  if (n || stage) {
    const cross = `<g data-position="move" transform="translate(${path(screen)})"><title>Move ${esc(p.name)}</title><circle r="${stage ? 9 : 6}" stroke="#9fffe6" fill="#10393e"/><path d="M-4 0h8M0 -4v8" stroke="#b0fff0" stroke-width="1.5"/></g>`;
    // Keep a clear drag handle even when the row projects onto one line.
    if (n % 2 === 0) top += cross;
    else controls.unshift(cross);
  }
  if (picked) {
    const dots: string[] = [];
    for (const [i, f] of s.fixtures.entries()) {
      const q = project(fixturePoint(f, s.venue));
      if (q.x < 0 || q.x > w || q.y < 0 || q.y > h) continue;
      const active = picked.has(f.id);
      dots.push(
        `<circle cx="${q.x}" cy="${q.y}" r="${active ? 5 : 2.6}" fill="${active ? '#ffd28d' : '#b094ee'}" stroke="#0b1021"><title>#${i + 1} · ${esc(f.name)}</title></circle>`,
      );
    }
    top += ' <g class="sc-picks">' + dots.join('') + '</g>';
  }
  svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
  svg.innerHTML = `<path d="${strokes.join('')}" fill="none" stroke="#85f5d9" opacity=".6" stroke-width="1" pointer-events="none"/>${controls.join('')}${top}`;
}

export function targetMark(svg: SVGSVGElement, s: Show, view: PositionView, point: Point3) {
  const q = drawingView(s, view)(point);
  const x = q.x.toFixed(2),
    y = q.y.toFixed(2);
  const shoot = 'angle' in view;
  svg.insertAdjacentHTML(
    'beforeend',
    `<g pointer-events="none" transform="translate(${x} ${y})">
 <g fill="none" stroke="#ffce7a" stroke-width="1.7"><circle r="10" fill="#39271861"/><path d="M-15 0H-5M15 0H5M0 -15V-5M0 15V5"/></g>
 ${shoot ? '' : `<text x="0" y="${q.y > svg.clientHeight - 30 ? -21 : 26}" text-anchor="middle" font-size="11" fill="#ffda9b" stroke="#0c111b" stroke-width="3" paint-order="stroke">${point.map((n) => +n.toFixed(2)).join(' / ')} m</text>`}
 </g>`,
  );
}
