import type { Fixture, Venue } from './model';
import type { SupportChange } from './cadSupports';
import type { Frame } from './engine';
import { axes } from './heads';
import { origin, triangles, type Point3, type SetPiece } from './scenic';

type View = 'plan' | 'front' | 'iso';
type Face = { a: Point3; b: Point3; c: Point3; depth: number; area: number; fill: string };

// Orthographic projected metres, down the page, then toward the viewer.
function project(view: View, x: number, y: number, z: number): Point3 {
  if (view === 'plan') return [x, -z, y];
  if (view === 'front') return [x, -y, -z];
  const cos = Math.sqrt(3) / 2;
  const across = cos * x + 0.5 * z,
    toward = 0.5 * x - cos * z;
  return [across, 0.5 * toward - cos * y, cos * toward + 0.5 * y];
}

/** Review the selected geometry without changing scene cameras or patch state. */
export function drawMvr(
  canvas: HTMLCanvasElement,
  venue: Venue,
  set: SetPiece[],
  fixtures: Fixture[],
  view: View,
  prior?: Fixture[],
  frame?: Frame,
  changed?: ReadonlySet<string>,
  support?: SupportChange,
): void {
  const width = canvas.clientWidth,
    height = canvas.clientHeight;
  if (!width || !height) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
  ctx.fillStyle = '#10131d';
  ctx.fillRect(0, 0, width, height);

  const { width: w, height: h, depth: d } = venue;
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  function include(x: number, y: number, z: number) {
    const p = project(view, x, y, z);
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]);
    maxY = Math.max(maxY, p[1]);
    return p;
  }
  // Frame the actual plot in 3D. Empty overhead space is useful only in elevation.
  for (const x of [0, w])
    for (const y of view === 'front' || frame ? [0, h] : [0]) for (const z of [0, d]) include(x, y, z);
  const byId = new Map(fixtures.map((f) => [f.id, f]));
  const centers = fixtures.map((f) => include(f.x * w, (1 - f.y) * h, f.depth * d));
  if (prior) for (const f of prior) include(f.x * w, (1 - f.y) * h, f.depth * d);
  const faces: Face[] = [];
  for (const piece of set) {
    const center = origin(piece, venue, byId);
    if (!center) continue;
    const rgb = parseInt(piece.color.slice(1), 16);
    const shades: string[] = [];
    triangles(piece, center, (pa, pb, pc, tint) => {
      const a = include(...pa),
        b = include(...pb),
        c = include(...pc);
      const x = b[0] - a[0],
        y = b[1] - a[1],
        z = b[2] - a[2];
      const u = c[0] - a[0],
        v = c[1] - a[1],
        r = c[2] - a[2];
      const nx = y * r - z * v,
        ny = z * u - x * r,
        nz = x * v - y * u;
      if (nz === 0) return;
      // Two-sided shading also preserves open surfaces from CAD exports.
      const light = Math.abs(0.38 * nx + 0.52 * ny - 0.76 * nz) / Math.hypot(nx, ny, nz);
      const tone = Math.round(20 * tint * (0.44 + 0.57 * light));
      const channel = (byte: number) => Math.round(((byte & 255) * tone) / 20);
      const fill = (shades[tone] ??=
        'rgb(' + channel(rgb >> 16) + ',' + channel(rgb >> 8) + ',' + channel(rgb) + ')');
      faces.push({ a, b, c, depth: a[2] + b[2] + c[2], area: Math.abs(nz) / 2, fill });
    });
  }

  const front = view === 'front';
  const left = front ? 43 : 13,
    right = 13,
    pad = front ? 14 : 22;
  const scale = Math.max(
    0.001,
    Math.min((width - left - right) / (maxX - minX), (height - 2 * pad) / (maxY - minY)),
  );
  const ox = (width + left - right - scale * (minX + maxX)) / 2;
  const oy = (height - scale * (minY + maxY)) / 2;
  const sx = (p: Point3) => ox + p[0] * scale,
    sy = (p: Point3) => oy + p[1] * scale;
  const span = front ? h : d;
  const grid = (x: number, t: number) => (front ? project(view, x, t, 0) : project(view, x, 0, t));
  const line = (a: Point3, b: Point3) => {
    ctx.moveTo(sx(a), sy(a));
    ctx.lineTo(sx(b), sy(b));
  };
  // Pick a 1/2/5 metre interval with readable spacing on small screens.
  const unit = Math.max(1, 12 / scale);
  const decade = 10 ** Math.floor(Math.log10(unit));
  const step = decade * (unit <= decade ? 1 : unit <= 2 * decade ? 2 : unit <= 5 * decade ? 5 : 10);
  ctx.beginPath();
  for (let x = step; x < w; x += step) line(grid(x, 0), grid(x, span));
  for (let t = step; t < span; t += step) line(grid(0, t), grid(w, t));
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = '#273045';
  ctx.stroke();
  ctx.beginPath();
  line(grid(0, 0), grid(0, span));
  line(grid(0, span), grid(w, span));
  line(grid(w, span), grid(w, 0));
  ctx.strokeStyle = '#64738d';
  ctx.lineWidth = 1;
  ctx.stroke();

  faces.sort((a, b) => a.depth - b.depth);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 0.55;
  ctx.strokeStyle = '#becce932';
  for (const f of faces) {
    ctx.beginPath();
    line(f.a, f.b);
    ctx.lineTo(sx(f.c), sy(f.c));
    ctx.closePath();
    ctx.fillStyle = f.fill;
    ctx.fill();
    if (f.area * scale * scale >= 2) ctx.stroke();
  }
  ctx.beginPath();
  line(grid(0, 0), grid(w, 0));
  ctx.strokeStyle = '#97a9c7';
  ctx.lineWidth = 1.15;
  ctx.stroke();

  // Plot centres over the models, including hidden fixtures. Batch paths
  // to keep a dense patch legible without one stroke per instrument.
  const radius = Math.max(
    1.05,
    Math.min(3, Math.sqrt((width * height) / Math.max(1, centers.length)) * 0.105),
  );
  ctx.strokeStyle = '#071725';
  ctx.fillStyle = frame ? '#344157' : '#72f9ed';
  ctx.lineWidth = Math.min(2, radius * 0.85);
  for (let i = 0; i < centers.length; i += 256) {
    ctx.beginPath();
    for (let j = i; j < Math.min(i + 256, centers.length); j++) {
      const x = sx(centers[j]),
        y = sy(centers[j]);
      ctx.moveTo(x + radius, y);
      ctx.arc(x, y, radius, 0, Math.PI * 2);
    }
    ctx.stroke();
    ctx.fill();
  }

  if (frame) {
    // Use the brightest emitter of each fixture, and clip the head's
    // centreline to the venue volume without changing either camera.
    fixtures.forEach((f, i) => {
      const pixels = frame.rgb.get(f.id);
      if (!pixels || !f.enabled) return;
      let peak = 0,
        k = 0;
      for (let j = 0; j < pixels.length; j += 3) {
        const v = Math.max(pixels[j], pixels[j + 1], pixels[j + 2]);
        if (v > peak) {
          peak = v;
          k = j;
        }
      }
      const aim = frame.aim.get(f.id);
      const a = centers[i];
      // A fixed gamma curve preserves relative levels across both plots.
      // Additive strokes keep dim rays from blacking out bright neighbours.
      const channel = (i: number) => Math.round(255 * Math.pow(pixels[k + i] / 255, 1 / 2.2));
      const color = peak ? 'rgb(' + channel(0) + ',' + channel(1) + ',' + channel(2) + ')' : '#263147';
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(sx(a), sy(a), radius + 0.75, 0, Math.PI * 2);
      ctx.fill();
      if (!aim || peak < 3) return;
      const { ray } = axes(f, aim);
      const reach = (p: number, v: number, limit: number) =>
        Math.abs(v) < 1e-8 ? Infinity : (((v > 0 ? 1 : 0) - p) * limit) / v;
      const r = Math.min(reach(f.x, ray.x, w), reach(f.y, ray.y, h), reach(f.depth, ray.depth, d));
      const b = project(view, f.x * w + ray.x * r, (1 - f.y) * h - ray.y * r, f.depth * d + ray.depth * r);
      ctx.beginPath();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = changed?.has(f.id) ? 1 : 0.6;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.4;
      line(a, b);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(sx(b), sy(b), 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    });
    if (changed && changed.size <= 64) {
      ctx.strokeStyle = '#ffc784';
      ctx.lineWidth = 1.5;
      fixtures.forEach((f, i) => {
        if (!changed.has(f.id)) return;
        ctx.beginPath();
        ctx.arc(sx(centers[i]), sy(centers[i]), radius + 4, 0, Math.PI * 2);
        ctx.stroke();
      });
    }
  }
  if (prior) {
    const originals = new Map(prior.map(f => [f.id, f]));
    // FocusPoint uses survey coordinates in mm, Z up. A dashed sightline
    // marks the plot annotation only, independent of a moving head's cue aim.
    const target = (f: Fixture) => {
      const m = f.mvr?.sourceId === f.id ? f.mvr.focusPoint?.world : undefined;
      return (
        m &&
        project(view, w / 2 + m[9] / 1000, (m[11] - (venue.mvrFloorMm ?? 0)) / 1000, d / 2 + m[10] / 1000)
      );
    };
    const mark = (p: Point3, color: string) => {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      const x = sx(p),
        y = sy(p);
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.moveTo(x - 8, y);
      ctx.lineTo(x + 8, y);
      ctx.moveTo(x, y - 8);
      ctx.lineTo(x, y + 8);
      ctx.stroke();
    };
    for (let i = 0; i < fixtures.length; i++) {
      const f = fixtures[i];
      if (changed && !changed.has(f.id)) continue;
      const original = originals.get(f.id);
      const old = original && target(original),
        next = target(f);
      if (!old && !next) continue;
      if (old) mark(old, '#aaa5ed');
      if (next) {
        ctx.beginPath();
        ctx.lineWidth = 1;
        ctx.strokeStyle = '#ffcf86b5';
        ctx.setLineDash([3, 4]);
        line(centers[i], next);
        ctx.stroke();
        ctx.setLineDash([]);
        mark(next, '#ffcf86');
      }
    }
    ctx.strokeStyle = '#ffc784';
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    fixtures.forEach((f, i) => {
      const before = originals.get(f.id);
      // Prepared scores are cloned in a worker, so reference identity alone
      // would draw an orange change marker over every light in the rig.
      if (changed ? !changed.has(f.id) : f === before) return;
      const p = centers[i];
      if (!before) return;
      line(project(view, before.x * w, (1 - before.y) * h, before.depth * d), p);
      ctx.moveTo(sx(p) + radius + 3, sy(p));
      ctx.arc(sx(p), sy(p), radius + 3, 0, Math.PI * 2);
    });
    ctx.stroke();
    const markMembership = (f: Fixture, added: boolean) => {
      const p = project(view, f.x * w, (1 - f.y) * h, f.depth * d);
      ctx.save();
      ctx.translate(sx(p), sy(p));
      if (!added) ctx.rotate(Math.PI / 4);
      ctx.lineWidth = 2;
      ctx.strokeStyle = added ? '#72f9ed' : '#ff8892';
      ctx.beginPath();
      ctx.moveTo(-7, 0);
      ctx.lineTo(7, 0);
      ctx.moveTo(0, -7);
      ctx.lineTo(0, 7);
      ctx.stroke();
      ctx.restore();
    };
    for (const f of prior) if (!byId.has(f.id)) markMembership(f, false);
    for (const f of fixtures) if (!originals.has(f.id)) markMembership(f, true);
  }
  // Trace one ownership comparison at a time, even when the fixture
  // centre is identical in both drawings. Lines join symbolic centres.
  if (support) {
    const f = byId.get(support.id);
    if (f) {
      const p = project(view, f.x * w, (1 - f.y) * h, f.depth * d);
      const trace = (index:number|undefined, old:boolean) => {
        if (index === undefined || !set[index]) return;
        const center = origin(set[index],venue,byId);
        if (!center) return;
        const target = project(view,...center);
        const x = sx(target), y = sy(target);
        ctx.save();
        ctx.strokeStyle = ctx.fillStyle = old ? '#bda7ff' : '#ffcd85';
        ctx.lineWidth=2;
        if(old) ctx.setLineDash([5,4]);
        ctx.beginPath();
        line(p,target);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillRect(x-4,y-4,8,8);
        const label = old ? 'Studio' : 'CAD';
        const left = Math.max(3,Math.min(width - 57,x+7));
        const top = Math.max(3, Math.min(height-22,y+(old?-21:3)));
        ctx.fillStyle='#131521';
        ctx.fillRect(left,top,54,19);
        ctx.font='bold 11px system-ui';
        ctx.fillStyle=old?'#d1bcff':'#ffcd85';
        ctx.fillText(label,left+7,top+13);
        ctx.restore();
      };
      trace(support.from,true);
      trace(support.to,false);
      ctx.lineWidth=2;
      ctx.strokeStyle='#fff';
      ctx.beginPath();
      ctx.arc(sx(p),sy(p),radius+5,0,Math.PI*2);
      ctx.stroke();
    }
  }
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = '#adbbd4';
  ctx.textBaseline = 'middle';
  if (front) {
    ctx.textAlign = 'right';
    for (const level of [0, h]) {
      const p = grid(0, level);
      ctx.fillText(+level.toFixed(2) + ' m', sx(p) - 6, sy(p), left - 8);
    }
  } else {
    ctx.textAlign = 'center';
    if (view === 'plan') ctx.fillText('Upstage', sx(grid(w / 2, d)), sy(grid(w / 2, d)) - 11);
    ctx.fillText('Front', sx(grid(w / 2, 0)), sy(grid(w / 2, 0)) + 13);
  }
}
