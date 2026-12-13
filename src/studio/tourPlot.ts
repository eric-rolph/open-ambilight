import type { Fixture, Show } from './model';
import type { TourLink } from './tourMap';

const base = '#101119',
  mint = '#6fe3cc',
  amber = '#f7b778',
  violet = '#b9a2ff';
type Point = { x: number; y: number };
type Mark = Point & {
  left: boolean;
  i: number;
  f: Fixture;
  active: boolean;
  mapped: boolean;
  r: number;
};
type Cluster = Point & { marks: Mark[] };
const cycle = new WeakMap<HTMLCanvasElement, { left: boolean; id: string }>();

/** Front elevation or plan. Depth increases upstage, away from the audience. */
export function drawTourPlot(
  canvas: HTMLCanvasElement,
  source: Show,
  dest: Show,
  links: TourLink[],
  selected: number,
  top: boolean,
  onSource: (i: number) => void,
  onTarget: (i: number) => void,
): void {
  canvas.onclick = canvas.onpointermove = null;
  canvas.title = '';
  canvas.style.cursor = '';
  const ctx = canvas.getContext('2d');
  const { width: w, height: h } = canvas.getBoundingClientRect();
  if (!ctx || w < 60 || h < 36) return;
  const scale = Math.min(globalThis.devicePixelRatio || 1, 3, Math.sqrt(5000000 / (w * h)));
  const width = Math.round(w * scale),
    height = Math.round(h * scale);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const middle = w / 2,
    side = w < 480 ? 8 : 13,
    edge = h < 105 ? 7 : 13;
  const span = middle - side * 2,
    high = h - edge * 2;
  ctx.save();
  ctx.setTransform(width / w, 0, 0, height / h, 0, 0);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const deck = ctx.createLinearGradient(0, edge, 0, h - edge);
  deck.addColorStop(0, '#1c1f30');
  deck.addColorStop(1, '#151824');
  const columns = span > 220 ? 10 : 6;
  const rows = high > 110 ? 4 : 3;
  for (const x of [side, middle + side]) {
    ctx.fillStyle = deck;
    ctx.fillRect(x, edge, span, high);
    ctx.beginPath();
    for (let i = 1; i < columns; i++) {
      const left = x + (i * span) / columns;
      ctx.moveTo(left, edge);
      ctx.lineTo(left, h - edge);
    }
    for (let i = 1; i < rows; i++) {
      const y = edge + (i * high) / rows;
      ctx.moveTo(x, y);
      ctx.lineTo(x + span, y);
    }
    ctx.lineWidth = 0.75;
    ctx.strokeStyle = '#2b3043';
    ctx.stroke();
    ctx.strokeStyle = '#3c435a';
    ctx.strokeRect(x, edge, span, high);
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(x + span / 2, edge);
    ctx.lineTo(x + span / 2, h - edge);
    ctx.strokeStyle = '#5a637e';
    ctx.stroke();
    ctx.setLineDash([]);
    // Deck lip or front of house. Keep the grid aligned on both plots.
    ctx.beginPath();
    ctx.moveTo(x, h - edge);
    ctx.lineTo(x + span, h - edge);
    ctx.moveTo(x + span / 2 - 4, h - edge + 4);
    ctx.lineTo(x + span / 2, h - edge + 1);
    ctx.lineTo(x + span / 2 + 4, h - edge + 4);
    ctx.strokeStyle = '#67718b';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  const mapped = new Set<string>(),
    chosen = new Set(links[selected]?.targets);
  for (const link of links) for (const id of link.targets) mapped.add(id);
  const clusters = new Map<string, Cluster>();
  const marks: Mark[] = [];
  function plot(rig: Show, left: boolean) {
    const r = Math.max(
      1.6,
      Math.min(4.5, Math.sqrt((span * high) / Math.max(rig.fixtures.length, 1)) * 0.23),
    );
    for (const [i, f] of rig.fixtures.entries()) {
      const x = (left ? 0 : middle) + side + f.x * span;
      const y = edge + (top ? 1 - f.depth : f.y) * high;
      const active = left ? i === selected : chosen.has(f.id);
      const mark = {
        x,
        y,
        i,
        f,
        left,
        r,
        active,
        mapped: left ? !!links[i]?.targets.length : mapped.has(f.id),
      };
      marks.push(mark);
      // Stack projections within one screen pixel, without moving real positions.
      const key = Math.round(x) + ':' + Math.round(y);
      let group = clusters.get(key);
      if (!group) clusters.set(key, (group = { x, y, marks: [] }));
      group.marks.push(mark);
    }
  }
  plot(source, true);
  plot(dest, false);
  const origin = selected >= 0 && selected < source.fixtures.length ? marks[selected] : undefined;
  const targets = marks.filter((m) => !m.left && m.active);
  if (origin && targets.length) {
    const port = { x: middle, y: (origin.y + targets.reduce((sum, p) => sum + p.y, 0) / targets.length) / 2 };
    const cable = (a: Point, b: Point) => {
      const length = (b.x - a.x) * 0.46;
      ctx.moveTo(a.x, a.y);
      ctx.bezierCurveTo(a.x + length, a.y, b.x - length, b.y, b.x, b.y);
    };
    ctx.beginPath();
    cable(origin, port);
    for (const t of targets) cable(port, t);
    ctx.strokeStyle = '#0e0f1ab3';
    ctx.lineWidth = 3.4;
    ctx.stroke();
    ctx.strokeStyle = targets.length > 10 ? '#b9a2ff77' : '#b9a2ffd9';
    ctx.lineWidth = targets.length > 10 ? 0.85 : 1.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(middle, port.y, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#30284c';
    ctx.fill();
    ctx.strokeStyle = violet;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(middle - 1.2, port.y - 2.4);
    ctx.lineTo(middle + 1.4, port.y);
    ctx.lineTo(middle - 1.2, port.y + 2.4);
    ctx.stroke();
  }

  const points = Array.from(clusters.values());
  const visible = points.map(
    (p) => p.marks.find((m) => m.active) ?? p.marks.find((m) => !m.mapped) ?? p.marks[0],
  );
  // Each color and shape is batched. Large walls draw a handful of paths.
  for (const active of [false, true]) {
    for (const state of [true, false]) {
      ctx.beginPath();
      let hasMarks = false;
      for (const p of visible) {
        if (p.active !== active || p.mapped !== state) continue;
        hasMarks = true;
        const { x, y, f } = p;
        const r = p.r + (active ? 0.75 : 0);
        if (f.kind === 'strip') {
          const angle = (f.rotation * Math.PI) / 180;
          const dx = Math.cos(angle) * r * 1.55,
            dy = Math.sin(angle) * r * 1.55;
          ctx.moveTo(x - dx + dy * 0.38, y - dy - dx * 0.38);
          ctx.lineTo(x + dx + dy * 0.38, y + dy - dx * 0.38);
          ctx.lineTo(x + dx - dy * 0.38, y + dy + dx * 0.38);
          ctx.lineTo(x - dx - dy * 0.38, y - dy + dx * 0.38);
          ctx.closePath();
        } else if (f.kind === 'matrix') ctx.rect(x - r, y - r, r * 2, r * 2);
        else {
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, Math.PI * 2);
        }
      }
      if (!hasMarks) continue;
      ctx.strokeStyle = base;
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.fillStyle = active ? violet : state ? mint : amber;
      ctx.fill();
    }
  }

  // A second rim distinguishes coincident fixtures and the selected bank.
  for (let i = 0; i < points.length; i++) {
    const p = visible[i];
    if (points[i].marks.length === 1 && !p.active) continue;
    ctx.beginPath();
    const r = p.r + (p.active ? 3 : 1.7);
    if (p.active) ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    else ctx.arc(p.x, p.y, r, Math.PI * 1.1, Math.PI * 1.9);
    ctx.lineWidth = p.active ? 1.4 : 0.9;
    ctx.strokeStyle = p.active ? (p.mapped ? violet : amber) : p.mapped ? mint : amber;
    ctx.stroke();
  }

  // Place one callout per side in the least crowded nearby quadrant.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 10px system-ui, sans-serif';
  for (const p of [origin, targets.find((t) => t.f.id === links[selected]?.targets[0])]) {
    if (!p) continue;
    const text = '#' + (p.i + 1) + (p.left || targets.length < 2 ? '' : ' +' + (targets.length - 1));
    const bw = ctx.measureText(text).width + 10;
    const minX = (p.left ? 0 : middle) + 2,
      maxX = minX + middle - bw - 4;
    if (maxX < minX) continue;
    let best = Infinity,
      bx = 0,
      by = 0;
    for (const direction of [-1, 1]) {
      const y = p.y + direction * 18;
      if (y < 9 || y > h - 9) continue;
      for (const offset of [0, 0.5, -0.5]) {
        const x = Math.min(maxX, Math.max(minX, p.x + bw * (offset - 0.5)));
        let hits = 0;
        for (const q of visible)
          if (Math.abs(q.y - y) < 10 + q.r && q.x > x - q.r - 1 && q.x < x + bw + q.r + 1) hits++;
        if (hits < best) {
          best = hits;
          bx = x;
          by = y;
        }
      }
    }
    if (best > 0) continue;
    ctx.fillStyle = '#302948';
    ctx.strokeStyle = violet;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.roundRect(bx, by - 7.5, bw, 15, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f0eaff';
    ctx.fillText(text, bx + bw / 2, by);
  }
  ctx.restore();

  function hit(e: MouseEvent) {
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) * w) / rect.width,
      y = ((e.clientY - rect.top) * h) / rect.height;
    const touch = 'pointerType' in e && e.pointerType === 'touch';
    let best = (touch ? 15 : 9) ** 2;
    let found: Cluster | undefined;
    for (const group of points) {
      if (x < middle !== group.marks[0].left) continue;
      const d = (x - group.x) ** 2 + (y - group.y) ** 2;
      if (d < best) {
        best = d;
        found = group;
      }
    }
    if (!found) return;
    const group = found.marks;
    const prev = cycle.get(canvas);
    let last = prev && prev.left === group[0].left ? group.findIndex((m) => m.f.id === prev.id) : -1;
    if (last < 0 && group[0].left) last = group.findIndex((m) => m.active);
    const mark = group[(last + 1) % group.length];
    const more = group.length > 1 ? ' · ' + group.length + ' here, click to cycle' : '';
    return {
      mark,
      title: (mark.left ? 'Source' : 'Destination') + ' #' + (mark.i + 1) + ' · ' + mark.f.name + more,
    };
  }
  canvas.onpointermove = (e) => {
    const pick = hit(e);
    canvas.title = pick?.title ?? '';
    canvas.style.cursor = pick ? 'pointer' : '';
  };
  canvas.onclick = (e) => {
    const pick = hit(e);
    if (!pick) return;
    const { mark } = pick;
    cycle.set(canvas, { left: mark.left, id: mark.f.id });
    if (mark.left) onSource(mark.i);
    else onTarget(mark.i);
  };
}
