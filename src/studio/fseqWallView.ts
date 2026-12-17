import { matrixColumn, matrixGrid } from '../engine/matrixWiring';
import { festivalScreen } from '../walls/panelPlot';
import type { Show, Fixture } from './model';
import type { Frame } from './engine';

function redSlot(f: Fixture, cell: number) {
  if (f.personality)
    return f.personality.channels.findIndex((c) => c.role === 'red' && (c.cell ?? 1) === cell + 1);
  return cell * (f.profile === 'rgbw' ? 4 : 3);
}

// A physical front elevation of the installed cabinets. UV crops and flips have
// already been applied by the writer. Only the decoded file supplies color here.
export function cabinetMonitor(
  show: Show,
  canvas: HTMLCanvasElement,
  pick: (no: number, index: number) => void,
) {
  const festival = festivalScreen(show);
  const cabinets: {
    f: Fixture;
    no: number;
    x: number;
    y: number;
    ux: number;
    uy: number;
    vx: number;
    vy: number;
    cols: number;
    rows: number;
  }[] = [];
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  show.fixtures.forEach((f, i) => {
    if (f.kind !== 'matrix' || !f.enabled) return;
    const theta = (f.rotation * Math.PI) / 180,
      c = Math.cos(theta),
      s = Math.sin(theta),
      n = cabinets.length;
    const { width, height } = show.venue;
    const x = festival ? n % 16 : f.x * width,
      y = festival ? Math.floor(n / 16) : f.y * height;
    const ux = festival ? 1 : c * f.width * width,
      uy = festival ? 0 : s * f.width * height;
    const vx = festival ? 0 : -s * f.height * width,
      vy = festival ? 1 : c * f.height * height;
    if (!Number.isFinite(x + y + ux + uy + vx + vy) || Math.abs(ux * vy - uy * vx) < 1e-12) return;
    const dx = (Math.abs(ux) + Math.abs(vx)) / 2,
      dy = (Math.abs(uy) + Math.abs(vy)) / 2;
    x0 = Math.min(x0, x - dx);
    x1 = Math.max(x1, x + dx);
    y0 = Math.min(y0, y - dy);
    y1 = Math.max(y1, y + dy);
    const { columns: cols, rows } = matrixGrid(f);
    cabinets.push({ f, no: i + 1, x, y, ux, uy, vx, vy, cols, rows });
  });
  let zoom = 0,
    left = 0,
    top = 0;
  const covered = new Set<number>();
  const g = canvas.getContext('2d', { alpha: false })!;
  const surface = document.createElement('canvas'),
    p = surface.getContext('2d')!;
  const rasters = new Map<string, ImageData>();
  function draw(frame: Frame, selected: number, index: number) {
    if (!cabinets.length) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = Math.round(canvas.clientWidth * dpr),
      h = Math.round(canvas.clientHeight * dpr);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#08090e';
    g.fillRect(0, 0, w, h);
    zoom = Math.min((w - 30 * dpr) / (x1 - x0), (h - 66 * dpr) / (y1 - y0));
    if (zoom <= 0) return;
    left = (w - (x0 + x1) * zoom) / 2;
    top = (h - (y0 + y1) * zoom) / 2 + 8 * dpr;
    g.imageSmoothingEnabled = false;
    let mark: (() => void) | undefined;
    for (const { f, no, cols, rows, x, y, ux, uy, vx, vy } of cabinets) {
      const rgb = frame.rgb.get(f.id);
      const a = ux * zoom,
        b = uy * zoom,
        c = vx * zoom,
        d = vy * zoom;
      const X = left + x * zoom - (a + c) / 2,
        Y = top + y * zoom - (b + d) / 2;
      g.setTransform(a, b, c, d, X, Y);
      const line = dpr / Math.max(1, Math.hypot(a, b), Math.hypot(c, d));
      if (!rgb || !covered.has(no)) {
        g.fillStyle = '#242333';
        g.fillRect(0, 0, 1, 1);
        g.strokeStyle = '#ba865d';
        g.lineWidth = line;
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(1, 1);
        g.stroke();
        continue;
      }
      const key = cols + 'x' + rows;
      let raster = rasters.get(key);
      if (!raster) {
        raster = p.createImageData(cols, rows);
        rasters.set(key, raster);
      }
      if (surface.width < cols) surface.width = cols;
      if (surface.height < rows) surface.height = rows;
      const data = raster.data;
      data.fill(0);
      for (let i = 0; i < f.ledCount; i++) {
        const k = 4 * (Math.floor(i / cols) * cols + matrixColumn(i, cols));
        data[k] = rgb[i * 3];
        data[k + 1] = rgb[i * 3 + 1];
        data[k + 2] = rgb[i * 3 + 2];
        data[k + 3] = 255;
      }
      p.putImageData(raster, 0, 0);
      g.drawImage(surface, 0, 0, cols, rows, 0, 0, 1, 1);
      g.strokeStyle = '#08091180';
      g.lineWidth = line;
      g.strokeRect(0, 0, 1, 1);
      if (no === selected)
        mark = () => {
          g.setTransform(a, b, c, d, X, Y);
          g.strokeStyle = '#92f5ed';
          g.lineWidth = 1.5 * line;
          g.strokeRect(0, 0, 1, 1);
          const cell = f.personality
            ? (f.personality.channels[index]?.cell ?? 1) - 1
            : Math.floor(index / (f.profile === 'rgbw' ? 4 : 3));
          if (cell < f.ledCount) {
            const px = matrixColumn(cell, cols) / cols,
              py = Math.floor(cell / cols) / rows;
            g.strokeStyle = '#070912';
            g.lineWidth = 3 * line;
            g.strokeRect(px, py, 1 / cols, 1 / rows);
            g.strokeStyle = 'white';
            g.lineWidth = 1.4 * line;
            g.strokeRect(px, py, 1 / cols, 1 / rows);
          }
        };
    }
    mark?.();
  }
  canvas.onclick = (e) => {
    if (!zoom || canvas.hidden) return;
    const rect = canvas.getBoundingClientRect();
    const px = (((e.clientX - rect.left) * canvas.width) / rect.width - left) / zoom,
      py = (((e.clientY - rect.top) * canvas.height) / rect.height - top) / zoom;
    for (let i = cabinets.length - 1; i >= 0; i--) {
      const { x, y, no, f, ux, uy, vx, vy, cols, rows } = cabinets[i];
      const det = ux * vy - uy * vx;
      const u = ((px - x) * vy - (py - y) * vx) / det + 0.5,
        v = ((py - y) * ux - (px - x) * uy) / det + 0.5;
      if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
      const row = Math.floor(v * rows),
        cell = row * cols + matrixColumn(row * cols + Math.floor(u * cols), cols);
      if (cell < f.ledCount && covered.has(no)) pick(no, Math.max(0, redSlot(f, cell)));
      return;
    }
  };
  return {
    draw,
    available: cabinets.length > 0,
    cover(numbers: number[]) {
      covered.clear();
      for (const no of numbers) covered.add(no);
    },
  };
}
