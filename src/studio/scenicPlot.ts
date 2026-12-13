import type { Show } from './model';
import { origin, transform, triangles, type Point3, type SetPiece } from './scenic';

export const views = { front: 'Front', plan: 'Plan', side: 'Side' };
export type View = keyof typeof views;
const axes = { front: [0, 1], plan: [0, 2], side: [2, 1] } as const;
const coord = ['x', 'y', 'z'] as const;
const size = ['width', 'height', 'depth'] as const;
type Handle = { x: number; y: number; dx: number; dy: number; key: (typeof size)[number] };
export type Plot = {
  left: number;
  bottom: number;
  scale: number;
  handles: Handle[];
  bounds: { x: number; y: number; w: number; h: number; index: number }[];
};

export function dragged(
  p: SetPiece,
  view: View,
  scale: number,
  dx: number,
  dy: number,
  snap: number,
  handle?: Handle,
): SetPiece {
  const q = { ...p };
  const round = (value: number) => (snap ? Math.round(value / snap) * snap : value);
  if (handle) {
    const { key, dx: u, dy: v } = handle;
    const projection = (dx * u + dy * v) / (u * u + v * v);
    q[key] = Math.max(0.001, Math.min(1000, round(p[key] + (2 * projection) / scale)));
  } else {
    const [u, v] = axes[view];
    if (dx) q[coord[u]] = round(p[coord[u]] + dx / scale);
    if (dy) q[coord[v]] = round(p[coord[v]] - dy / scale);
  }
  return q;
}

export function drawPlot(
  canvas: HTMLCanvasElement,
  show: Show,
  selected: number,
  view: View,
  detail: boolean,
  hold?: Plot,
): Plot {
  const ctx = canvas.getContext('2d')!;
  const w = canvas.clientWidth,
    h = canvas.clientHeight,
    r = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * r);
  canvas.height = Math.round(h * r);
  ctx.scale(r, r);
  const fx = new Map(show.fixtures.map((f) => [f.id, f]));
  const dims = [show.venue.width, show.venue.height, show.venue.depth];
  const [u, v] = axes[view];
  const pieces = show.set ?? [],
    p = pieces[selected],
    c = p && origin(p, show.venue, fx);
  const focus = detail && c;
  // Fit the selected local box in this projection. Include the lamps, even
  // when an imported line was linked in place outside its support's bounds.
  let spanX = dims[u],
    spanY = dims[v];
  if (focus && !hold) {
    const axis = transform(p, focus);
    spanX = spanY = 0.1;
    const include = (q: Point3) => {
      spanX = Math.max(spanX, Math.abs(q[u] - focus[u]) * 2);
      spanY = Math.max(spanY, Math.abs(q[v] - focus[v]) * 2);
    };
    for (const a of [-0.5, 0.5])
      for (const b of [-0.5, 0.5])
        for (const r of [-0.5, 0.5]) include(axis(a * p.width, b * p.height, r * p.depth));
    for (const id of p.hung ?? []) {
      const f = fx.get(id);
      if (f) include([f.x * dims[0], (1 - f.y) * dims[1], f.depth * dims[2]]);
    }
  }
  const scale = hold?.scale ?? Math.max(0.001, Math.min((w - 50) / spanX, (h - 54) / spanY));
  const left = hold?.left ?? w / 2 - scale * (focus ? focus[u] : dims[u] / 2);
  const bottom = hold?.bottom ?? h / 2 + scale * (focus ? focus[v] : dims[v] / 2);
  const plot: Plot = { left, bottom, scale, handles: [], bounds: [] };
  const x = (q: Point3) => left + q[u] * scale,
    y = (q: Point3) => bottom - q[v] * scale;
  const base = 10 ** Math.floor(Math.log10(22 / scale));
  const step = +(base * ([1, 2, 5, 10].find((f) => base * f * scale >= 22) ?? 10)).toPrecision(5);
  ctx.strokeStyle = '#202631';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = left % (scale * step); i < w; i += scale * step) {
    ctx.moveTo(i, 0);
    ctx.lineTo(i, h);
  }
  for (let i = bottom % (scale * step); i < h; i += scale * step) {
    ctx.moveTo(0, i);
    ctx.lineTo(w, i);
  }
  ctx.stroke();
  ctx.fillStyle = '#44506b30';
  ctx.strokeStyle = '#60708a';
  ctx.fillRect(left, bottom, dims[u] * scale, -dims[v] * scale);
  ctx.strokeRect(left, bottom, dims[u] * scale, -dims[v] * scale);
  ctx.fillStyle = '#867aad';
  for (const f of show.fixtures) {
    const q: Point3 = [f.x * dims[0], (1 - f.y) * dims[1], f.depth * dims[2]];
    ctx.fillRect(x(q) - 1, y(q) - 1, 2, 2);
  }
  const order = pieces.map((_, i) => i).filter((i) => i !== selected);
  if (p) order.push(selected);
  for (const index of order) {
    const piece = pieces[index],
      center = origin(piece, show.venue, fx);
    if (!center) continue;
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    ctx.beginPath();
    triangles(piece, center, (a, b, c) => {
      const ax = x(a),
        ay = y(a),
        bx = x(b),
        by = y(b),
        cx = x(c),
        cy = y(c);
      minX = Math.min(minX, ax, bx, cx);
      maxX = Math.max(maxX, ax, bx, cx);
      minY = Math.min(minY, ay, by, cy);
      maxY = Math.max(maxY, ay, by, cy);
      // Same winding for every projected face keeps the silhouette filled.
      ctx.moveTo(ax, ay);
      if ((bx - ax) * (cy - ay) > (by - ay) * (cx - ax)) {
        ctx.lineTo(bx, by);
        ctx.lineTo(cx, cy);
      } else {
        ctx.lineTo(cx, cy);
        ctx.lineTo(bx, by);
      }
      ctx.closePath();
    });
    ctx.fillStyle = piece.color + (index === selected ? 'de' : '94');
    ctx.fill();
    const width = Math.max(maxX - minX, 1),
      height = Math.max(maxY - minY, 1);
    ctx.strokeStyle = index === selected ? '#78ede0' : '#95a4c373';
    if (index === selected || width < 2 || height < 2) ctx.strokeRect(minX, minY, width, height);
    plot.bounds.unshift({ x: minX, y: minY, w: width, h: height, index });
  }
  if (!focus && left > 123) {
    let lastY = -Infinity;
    const bars = plot.bounds
      .filter((b) => pieces[b.index].hung?.length && b.w > b.h && b.y > 4 && b.y < h - 24)
      .sort((a, b) => a.y - b.y);
    for (const b of bars) {
      const y = b.y + b.h / 2;
      if (y - lastY < 17) continue;
      lastY = y;
      const name = pieces[b.index].name;
      ctx.strokeStyle = b.index === selected ? '#61b5a3' : '#475166';
      ctx.beginPath();
      ctx.moveTo(left - 10, y);
      ctx.lineTo(b.x - 12, y);
      ctx.stroke();
      ctx.fillStyle = b.index === selected ? '#79edda' : '#a7b7ce';
      ctx.font = '12px "Segoe UI",sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(name, left - 17, y + 4, Math.min(160, left - 24));
      plot.bounds.push({
        x: left - Math.min(172, left - 6),
        y: y - 6,
        w: Math.min(172, left - 6) - 10,
        h: 12,
        index: b.index,
      });
    }
    ctx.textAlign = 'left';
  }
  if (c) {
    const axis = transform(p, c);
    const px = x(c),
      py = y(c);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(px, py, 2.5, 0, Math.PI * 2);
    ctx.fill();
    size.forEach((key, i) => {
      const endpoint = axis(+(i === 0), +(i === 1), +(i === 2));
      const dx = endpoint[u] - c[u],
        dy = c[v] - endpoint[v],
        len = Math.hypot(dx, dy);
      if (len < 0.22) return;
      const extent = Math.max((p[key] * scale) / 2 + 9 / len, 19 / len);
      const hx = px + extent * dx,
        hy = py + extent * dy;
      ctx.strokeStyle = ctx.fillStyle = ['#70e3dd', '#ffba79', '#bfa8ff'][i];
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      ctx.fillRect(hx - 4, hy - 4, 8, 8);
      ctx.fillStyle = '#0c131d';
      ctx.fillRect(hx - 2, hy - 2, 4, 4);
      plot.handles.push({ x: hx, y: hy, dx, dy, key });
    });
  }
  ctx.font = '11px "Segoe UI",sans-serif';
  ctx.fillStyle = '#acbacf';
  ctx.fillText(`${coord[u].toUpperCase()} →   ${coord[v].toUpperCase()} ↑     ${step} m grid`, 9, h - 7);
  return plot;
}
