import { clamp, type Show } from './model';
import { pointAim, type Point } from './heads';

const width = 600,
  left = 30,
  top = 32,
  bottom = 38;
const floorWidth = width - 2 * left;
const num = (v: number) => Math.round(10 * v) / 10;

export function pointReach(s: Show, point: Point, ids: Set<string>): { aimed: number; unreachable: number } {
  let aimed = 0;
  for (const f of s.fixtures) if (ids.has(f.id) && pointAim(f, s.venue, point)) aimed++;
  return { aimed, unreachable: ids.size - aimed };
}

/** Plot normalized venue coordinates, with the spectators on the near edge.
 * Batch the marks into paths so dragging a touring rig doesn't create a DOM
 * element per fixture. No imported strings or fixture IDs go into markup. */
export function focusPlot(s: Show, point: Point, ids: Set<string>): string {
  const h = Math.round(clamp((floorWidth * s.venue.depth) / s.venue.width, 200, 324));
  const height = top + h + bottom;
  const x = (p: Point) => num(left + floorWidth * p.x);
  const z = (p: Point) => num(top + h * (1 - p.depth));
  const cx = x(point),
    cz = z(point);
  const grid: string[] = [],
    beams: string[] = [],
    idle: string[] = [],
    active: string[] = [],
    lost: string[] = [];
  for (let k = 1; k < 12; k++) grid.push(`M${left + (floorWidth * k) / 12} ${top}v${h}`);
  const rows = Math.round((12 * h) / floorWidth);
  for (let k = 1; k < rows; k++) grid.push(`M${left} ${num(top + (h * k) / rows)}h${floorWidth}`);
  for (const f of s.fixtures) {
    const X = x(f),
      Z = z(f);
    if (!ids.has(f.id)) idle.push(`M${X} ${Z}h.1`);
    else if (pointAim(f, s.venue, point)) {
      active.push(`M${X} ${Z}h.1`);
      beams.push(`M${X} ${Z}L${cx} ${cz}`);
    } else lost.push(`M${X} ${Z}m-2.6 -2.6l5.2 5.2m0 -5.2l-5.2 5.2`);
  }
  const radius = active.length > 160 ? 5 : 7;
  return `<svg xmlns="http://www.w3.org/2000/svg" class="focus-plot" viewBox="0 0 ${width} ${height}"
    role="img" aria-label="Stage seen from above. Audience at bottom. ${active.length} aimed, ${ids.size - active.length} unreachable."
    style="display:block;width:100%;height:auto;touch-action:none;user-select:none;cursor:crosshair;background:#101722;border-radius:9px">
    <rect x="${left}" y="${top}" width="${floorWidth}" height="${h}" rx="3" fill="#151f2c" stroke="#45576a"/>
    <g fill="none" stroke="#293849">
      <path d="${grid.join('')}"/>
      <path d="M300 ${top}v${h}M${left} ${top + h / 2}h${floorWidth}" stroke="#53677d" stroke-dasharray="5 5"/>
      <path d="M${left} ${top + h}h${floorWidth}" stroke="#74899f" stroke-width="2"/>
    </g>
    <g font-family="system-ui,sans-serif" font-size="12" fill="#acbdcf">
      <text x="300" y="20" text-anchor="middle" letter-spacing="2">UPSTAGE</text>
      <text x="300" y="${height - 13}" text-anchor="middle" letter-spacing="2">AUDIENCE</text>
      <text x="${left}" y="20">${num(s.venue.width)} × ${num(s.venue.depth)} m</text>
      <text x="${width - left}" y="20" text-anchor="end">${num((1 - point.y) * s.venue.height)} m above deck</text>
      <text x="${left}" y="${height - 13}" fill="#73e6e2">● ${active.length} aimed</text>
      <text x="${width - left}" y="${height - 13}" text-anchor="end" fill="#ffc083">× ${ids.size - active.length} unavailable</text>
    </g>
    <g fill="none" stroke-linecap="round">
      <path d="${idle.join('')}" stroke="#526479" stroke-width="4"/>
      <path d="${beams.join('')}" stroke="#5de5dd" stroke-opacity="${active.length > 80 ? 0.27 : 0.62}" stroke-width="1.2"/>
      <path d="${lost.join('')}" stroke="#ffb16b" stroke-width="2"/>
      <path d="${active.join('')}" stroke="#11202b" stroke-width="${radius + 2}"/>
      <path d="${active.join('')}" stroke="#76efe0" stroke-width="${radius}"/>
    </g>
    <g transform="translate(${cx} ${cz})" stroke="#fff4bf" stroke-width="2">
      <circle r="11" fill="#101722" fill-opacity=".9"/>
      <path d="M-17 0h10M7 0h10M0 -17v10M0 7v10"/>
      <circle r="3" fill="#ffda55" stroke="none"/>
    </g>
  </svg>`;
}

/** Use the SVG transform, including viewBox letterboxing and CSS scaling. */
export function dragPoint(svg: SVGSVGElement, e: PointerEvent, current: Point): Point {
  const m = svg.getScreenCTM();
  const h = svg.viewBox.baseVal.height - top - bottom;
  if (!m || h <= 0 || !Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return current;
  const det = m.a * m.d - m.b * m.c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return current;
  const dx = e.clientX - m.e,
    dy = e.clientY - m.f;
  const x = (m.d * dx - m.c * dy) / det;
  const z = (m.a * dy - m.b * dx) / det;
  return { x: clamp((x - left) / floorWidth), y: current.y, depth: clamp(1 - (z - top) / h) };
}
