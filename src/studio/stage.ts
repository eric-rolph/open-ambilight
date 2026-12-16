import { Viewport } from './gpu/viewport';
import { cameraFor } from './gpu/camera';
import type { HouseView } from './redBowl';
import { computeFixtureLedCoords } from '../engine/stageDesigner';
import { clamp, type Fixture, type Show } from './model';
import type { Frame } from './engine';
import { isLamp } from './heads';
import { fixtureGate, lightRig, traceBeam, type Lamp } from './optics';
import { backdropPath, sandstone } from './sandstone';

type Pt = { x: number; y: number };
type Ctx = CanvasRenderingContext2D;
export type View = 'stage' | 'plot' | 'pixels';
const rad = Math.PI / 180;
const line = (g: Ctx, a: Pt, b: Pt, color: string, width = 1) => {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.beginPath();
  g.moveTo(a.x, a.y);
  g.lineTo(b.x, b.y);
  g.stroke();
};
function dot(g: Ctx, p: Pt, r: number, color: string) {
  g.fillStyle = color;
  g.beginPath();
  g.arc(p.x, p.y, r, 0, 2 * Math.PI);
  g.fill();
}
const color = (b: Uint8Array, j = 0, alpha = 1) => `rgba(${b[j]},${b[j + 1]},${b[j + 2]},${alpha})`;
const texture = (w: number, h: number, draw?: (g: Ctx) => void) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw?.(c.getContext('2d')!);
  return c;
};
function rng(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}
const haze = () => {
  const rnd = rng(27);
  return texture(720, 400, (g) => {
    for (let i = 0; i < 400; i++) {
      const x = rnd() * 720,
        y = rnd() * 400,
        r = 5 + rnd() * 110;
      const c = g.createRadialGradient(x, y, 0, x, y, r);
      c.addColorStop(0, '#8d8aff0a');
      c.addColorStop(1, '#433aba00');
      g.fillStyle = c;
      g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    for (let i = 0; i < 3000; i++) {
      dot(g, { x: rnd() * 720, y: rnd() * 400 }, rnd() * 0.9, `rgba(190,184,255,${rnd() * 0.34})`);
    }
  });
};
function glow(g: Ctx, p: Pt, w: number, h: number, c: string, a = 1) {
  g.save();
  g.translate(p.x, p.y);
  g.scale(w, h);
  g.globalAlpha *= a;
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  grad.addColorStop(0, c);
  grad.addColorStop(1, 'transparent');
  g.fillStyle = grad;
  g.fillRect(-1, -1, 2, 2);
  g.restore();
}
function truss(g: Ctx, a: Pt, b: Pt, w: number) {
  g.save();
  const len = Math.hypot(a.x - b.x, a.y - b.y);
  g.translate(a.x, a.y);
  g.rotate(Math.atan2(b.y - a.y, b.x - a.x));
  const n = Math.max(2, Math.ceil(len / w));
  g.fillStyle = '#090b14';
  g.fillRect(0, -w * 0.5, len, w);
  for (let i = 0; i < n; i++) {
    const x = (i * len) / n,
      u = ((i + 1) * len) / n;
    line(g, { x, y: -w * 0.45 }, { x: u, y: w * 0.45 }, '#343449', 1.25);
    line(g, { x, y: w * 0.45 }, { x: u, y: -w * 0.45 }, '#202239', 1.4);
    if (i % 3 === 0) line(g, { x, y: -w * 0.5 }, { x, y: w * 0.5 }, '#474550', 1);
  }
  for (const s of [-0.5, 0.5]) {
    g.fillStyle = '#131623';
    g.fillRect(0, s * w - 1, len, 3);
    g.fillStyle = '#46475b';
    g.fillRect(0, s * w - 1, len, 0.9);
  }
  g.restore();
}
function speaker(g: Ctx, p: Pt, u: number, dir: number) {
  g.save();
  g.translate(p.x, p.y);
  g.scale(dir * u, u);
  for (let i = 0; i < 8; i++) {
    g.translate(0, 10);
    g.rotate(i > 3 ? 0.058 : 0);
    g.fillStyle = '#04060c';
    g.fillRect(-11, 0, 22, 10);
    g.strokeStyle = '#232536';
    g.lineWidth = 0.65;
    g.strokeRect(-11, 0, 22, 10);
    g.fillStyle = '#141725';
    g.fillRect(-9, 2, 1, 5);
    g.fillRect(8, 2, 1, 5);
  }
  g.restore();
}

// Preview a smaller rectangular sample of a large matrix. A straight stride
// through the source buffer aliases rows and reverses alternate scan lines.
export function matrixIndex(f: Fixture, n: number) {
  const columns = (size: number) =>
    Math.max(2, Math.round(Math.sqrt(size * (f.width / Math.max(0.05, f.height)))));
  const src = columns(f.ledCount),
    out = columns(n);
  const rows = Math.ceil(f.ledCount / src),
    lines = Math.ceil(n / out);
  return Uint32Array.from({ length: n }, (_, i) => {
    const row = Math.floor(i / out),
      col = row % 2 ? out - 1 - (i % out) : i % out;
    const x = Math.round((col * (src - 1)) / (out - 1));
    const y = Math.round((row * (rows - 1)) / Math.max(1, lines - 1));
    return Math.min(f.ledCount - 1, y * src + (y % 2 ? src - 1 - x : x));
  });
}

// A magnified illustration of a three-trace addressable ribbon. The pads
// and IC packages are generic, the LED order and colors come from the frame.
function tapeBoard(
  g: Ctx,
  b: Uint8Array,
  start: number,
  n: number,
  width: number,
  y: number,
  haze: boolean,
  step = 1,
) {
  const pitch = width / n,
    scale = Math.min(70, pitch);
  const half = Math.max(3, scale * 0.416);
  const detailed = pitch >= 29;
  g.save();
  g.translate(-width * 0.5, y);
  const body = g.createLinearGradient(0, -half, 0, half);
  body.addColorStop(0, '#475063');
  body.addColorStop(0.08, '#272d3c');
  body.addColorStop(0.68, '#131720');
  body.addColorStop(0.98, '#070910');
  body.addColorStop(1, '#383d4b');
  g.fillStyle = body;
  g.fillRect(0, -half, width, 2 * half);
  if (detailed) {
    g.strokeStyle = '#62687866';
    g.strokeRect(0, -half, width, 2 * half);
    for (const dy of [-0.67, 0, 0.67]) {
      const v = half * dy;
      g.fillStyle = '#171922';
      g.fillRect(0, v - 1, width, 2);
      g.fillStyle = '#404758';
      g.fillRect(0, v, width, 0.7);
    }
  }
  const source = (i: number) => Math.min(b.length - 3, 3 * (start + Math.round(i * step)));
  for (let i = 0; i < n; i++) {
    const x = (i + 0.5) * pitch;
    const c = color(b, source(i));
    if (detailed) {
      const left = i * pitch;
      const r = scale * 0.248;
      if (i > 0) {
        g.fillStyle = '#bc8350';
        for (const v of [-0.67, 0, 0.67]) {
          g.beginPath();
          g.roundRect(
            left - scale * 0.067,
            half * v - scale * 0.058,
            scale * 0.134,
            scale * 0.116,
            scale * 0.04,
          );
          g.fill();
        }
        line(g, { x: left, y: -half }, { x: left, y: half }, '#110f1dcc', 1);
        g.fillStyle = '#8b91a4';
        g.beginPath();
        g.moveTo(left + r * 0.44, -r * 0.16);
        g.lineTo(left + r * 0.74, 0);
        g.lineTo(left + r * 0.44, r * 0.16);
        g.fill();
      }
      for (const dy of [-0.77, 0, 0.77]) {
        g.fillStyle = '#7e8797';
        g.fillRect(x - r * 1.2, dy * r - r * 0.129, 2.4 * r, r * 0.258);
      }
      g.beginPath();
      g.roundRect(x - r, -r, 2 * r, 2 * r, r * 0.17);
      g.fillStyle = '#a3a9b6';
      g.fill();
      dot(g, { x, y: 0 }, r * 0.87, '#303446');
      dot(g, { x, y: 0 }, r * 0.79, c);
      g.fillStyle = '#161927';
      g.fillRect(x + r * 0.72, -r * 0.95, r * 0.26, r * 0.23);
    } else {
      const r = Math.max(1, scale * 0.68);
      g.fillStyle = '#34394a';
      g.fillRect(x - r / 2, -r / 2, r, r);
      g.fillStyle = c;
      g.fillRect(x - r * 0.41, -r * 0.42, r * 0.82, r * 0.84);
    }
  }
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < n; i++) {
    const index = source(i);
    if (!(b[index] + b[index + 1] + b[index + 2])) continue;
    const q = { x: (i + 0.5) * pitch, y: 0 };
    const c = color(b, index);
    const a = Math.min(1, pitch / 4);
    if (haze) glow(g, q, Math.max(9, scale * 1.24), Math.max(25, scale * 1.42), c, 0.46 * a);
    glow(g, q, Math.max(3, scale * 0.43), Math.max(5, scale * 0.57), c, 0.97 * a);
    if (detailed) dot(g, q, scale * 0.086, color(b, index, 0.43));
  }
  g.restore();
}

export class Stage {
  view: View = 'stage';
  yaw = 0;
  elevation = 7;
  zoom = 1;
  house?: HouseView;
  fog = true;
  plan = false;
  get viewportSize() {
    return this.w && this.h ? this.w + '×' + this.h : '';
  }
  private w = 0;
  private h = 0;
  private g: Ctx;
  private hits: { p: Pt; f: Fixture }[] = [];
  private fogMap = haze();
  private beamSprite?: Ctx;
  private backdrop?: { camera: string; image: HTMLCanvasElement };
  private spectators?: { camera: string; image: HTMLCanvasElement };
  private probe?: (x: number, y: number) => void;
  private probeIndex?: number;
  private coords = new Map<string, Pt[]>();
  private matrixPixels = new Map<string, Uint32Array>();
  private plot = { x: 0, y: 0, w: 1, h: 1 };
  readonly gpu: Viewport;
  private hitKey = '';
  constructor(
    public canvas: HTMLCanvasElement,
    invalidate: () => void = () => {},
  ) {
    this.gpu = new Viewport(canvas, invalidate);
    this.g = canvas.getContext('2d', { alpha: false })!;
    canvas.addEventListener('pointermove', (e) => {
      if (!e.buttons) this.probe?.(e.offsetX, e.offsetY);
    });
  }
  reset() {
    this.house = undefined;
    this.yaw = 0;
    this.elevation = 7;
    this.zoom = 1;
  }
  prepare(fixtures: Fixture[]) {
    this.gpu.prepare();
    this.hitKey = '';
    this.probeIndex = undefined;
    this.probe = undefined;
    this.coords.clear();
    this.matrixPixels.clear();
    for (const f of fixtures) {
      const points = computeFixtureLedCoords(f);
      this.coords.set(f.id, points);
      if (f.kind === 'matrix' && points.length < f.ledCount)
        this.matrixPixels.set(f.id, matrixIndex(f, points.length));
    }
  }
  pick(x: number, y: number) {
    if (this.view === 'pixels') x = 24;
    let d = this.view === 'pixels' ? 30 : 18,
      hit: Fixture | undefined;
    for (const h of this.hits) {
      const dist = Math.hypot(h.p.x - x, h.p.y - y);
      if (dist < d) {
        d = dist;
        hit = h.f;
      }
    }
    return hit;
  }
  position(x: number, y: number, snap: boolean) {
    const n = (a: number) => clamp(Math.round(a * (snap ? 40 : 1000)) / (snap ? 40 : 1000));
    const u = n((x - this.plot.x) / this.plot.w),
      v = n((y - this.plot.y) / this.plot.h);
    return this.plan ? { x: u, depth: 1 - v } : { x: u, y: v };
  }
  render(show: Show, frame: Frame, selected: string, black: boolean, now = performance.now(), inspectedCell?: number) {
    const g = this.g,
      canvas = this.canvas;
    const w = (this.w = canvas.clientWidth),
      h = (this.h = canvas.clientHeight);
    if (!w || !h) return;
    const detail =
      !show.effects?.length &&
      !show.set?.length &&
      show.fixtures.length === 1 &&
      show.fixtures[0].kind === 'strip' &&
      (!show.scenic || show.venue.backdrop === 'black') &&
      show.venue.backdrop !== 'rock';
    if (
      this.view === 'stage' &&
      !detail &&
      this.gpu.render(
        show,
        frame,
        black || !show.master,
        this,
        w,
        h,
        window.devicePixelRatio || 1,
        this.fog,
        now,
        this.coords,
        this.matrixPixels,
      )
    ) {
      this.probe = undefined;
      const v = show.venue;
      const key = [w, h, this.zoom, this.yaw, this.elevation, JSON.stringify(this.house), v.width, v.height, v.depth, selected].join('/');
      if (this.hitKey !== key) {
        const { project } = cameraFor(v, this, w, h);
        this.hits = [];
        for (const f of show.fixtures) {
          if (isLamp(f)) {
            this.hits.push({ f, p: project(f.x, f.y, f.depth) });
            continue;
          }
          const coords = this.coords.get(f.id)!;
          for (let i = 0; i < coords.length; i += Math.max(1, Math.floor(coords.length / 36))) {
            const pt = coords[i];
            this.hits.push({ f, p: project(pt.x, pt.y, f.depth) });
          }
        }
        this.gpu.outline(selected ? this.hits.filter((h) => h.f.id === selected).map((h) => h.p) : []);
        this.hitKey = key;
      }
      return;
    }
    this.hitKey = '';
    this.gpu.fallback(detail ? 'Strip magnifier · Canvas 2D' : 'Canvas 2D');
    const ratio = Math.min(window.devicePixelRatio || 1, 1.75);
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.fillStyle = '#06070d';
    g.fillRect(0, 0, w, h);
    this.hits = [];
    this.probe = undefined;
    if (this.view === 'pixels') return this.pixels(show, frame, selected);
    if (this.view === 'plot') return this.elevationPlot(show, frame, selected);
    const { width: W, height: H, depth: D } = show.venue;
    const scale = Math.min((w * 0.87) / W, (h * 0.65) / H) * this.zoom;
    const U = Math.max(0.48, Math.min(w / 900, h / 480)) * this.zoom;
    const distance = Math.max(W, H, D) * 1.72;
    const rot = this.yaw * rad,
      pitch = this.elevation * rad;
    const house = this.house && show.venue.backdrop === 'rock' ? this.house : undefined;
    const P = house ? cameraFor(show.venue,this,w,h).project : (x: number, y: number, z: number): Pt => {
      const X = (x - 0.5) * W,
        Y = (y - 0.54) * H,
        Z = (z - 0.5) * D;
      const a = X * Math.cos(rot) + Z * Math.sin(rot),
        b = Z * Math.cos(rot) - X * Math.sin(rot);
      const s =
        (distance * scale) / Math.max(0.05 * distance, distance + b * Math.cos(pitch) + Y * Math.sin(pitch));
      return { x: w * 0.5 + a * s, y: h * 0.484 + (Y * Math.cos(pitch) - b * Math.sin(pitch)) * s };
    };
    const scenic = show.scenic && show.venue.backdrop !== 'black';
    const tape =
      show.fixtures.length === 1 && show.fixtures[0].kind === 'strip' ? show.fixtures[0] : undefined;
    if (tape && !scenic && show.venue.backdrop !== 'rock') {
      const pts = this.coords.get(tape.id)!.map((v) => P(v.x, v.y, tape.depth));
      return this.ribbon(tape, pts, frame.rgb.get(tape.id)!, tape.id === selected, () => {
        this.render(show, frame, selected, black);
      }, inspectedCell);
    }
    const rock = show.venue.backdrop === 'rock';
    const wall = backdropPath(P, rock);
    const camera = [w, h, ratio, this.zoom, this.elevation, this.yaw, JSON.stringify(house), W, H, D].join('/');
    if (rock) {
      if (this.backdrop?.camera !== camera) {
        this.backdrop = {
          camera,
          image: texture(canvas.width, canvas.height, (ctx) => {
            ctx.scale(ratio, ratio);
            sandstone(ctx, P, wall, w, h);
          }),
        };
      }
      g.drawImage(this.backdrop.image, 0, 0, w, h);
    }
    const base = P(0.5, 1, 0.98);
    const floor = g.createLinearGradient(0, base.y, 0, h);
    floor.addColorStop(0, '#19192d');
    floor.addColorStop(0.8, '#080a10');
    g.fillStyle = floor;
    const deck = [P(0, 1, 1), P(1, 1, 1), P(1, 1, 0), P(0, 1, 0)];
    const deckPath = new Path2D();
    deck.forEach((p) => deckPath.lineTo(p.x, p.y));
    deckPath.closePath();
    g.fill(deckPath);
    g.save();
    g.clip(deckPath);
    for (let i = 0; i <= 22; i++) line(g, P(i / 22, 1, 0), P(i / 22, 1, 1), '#38385477', 0.7);
    for (let i = 0; i <= 10; i++) line(g, P(0, 1, i / 10), P(1, 1, i / 10), '#38385477', 0.7);
    g.restore();
    if (scenic && !show.set?.some(p => p.id.startsWith('venue-'))) {
      truss(g, P(0.047, 0.028, 0.32), P(0.953, 0.028, 0.32), U * 17);
      truss(g, P(0.05, 0.024, 0.93), P(0.95, 0.024, 0.93), U * 13);
      for (const side of [0, 1]) {
        const x = 0.03 + 0.94 * side;
        truss(g, P(x, 0.02, 0.51), P(x, 1, 0.51), U * 15);
        truss(g, P(x, 0.02, 0.12), P(x, 0.02, 0.92), U * 13);
        for (const dx of [-0.008, 0.008])
          line(
            g,
            P(0.096 + side * 0.808 + dx, 0.038, 0.17),
            P(0.096 + side * 0.808 + dx, 0.235, 0.17),
            '#2d2b3e',
            1.5,
          );
        speaker(g, P(0.096 + side * 0.808, 0.18, 0.17), U, side === 0 ? 1 : -1);
      }
      for (let i = 0; i < 7; i++) {
        const x = 0.05 + i * 0.15;
        if (!rock) line(g, P(x, 0.016, 0.32), P(x, -0.4, 0.32), '#29293b');
        if (i % 2 === 0) truss(g, P(x, 0.025, 0.32), P(x, 0.025, 0.93), U * 6);
      }
      if (show.fixtures.length >= 100) {
        const rows = new Map<string, Fixture[]>();
        for (const f of show.fixtures) {
          if (!isLamp(f) || (f.group !== 'truss' && f.group !== 'wings')) continue;
          const key = f.group + '/' + f.depth + '/' + (f.group === 'truss' ? f.y : f.x);
          if (!rows.has(key)) rows.set(key, []);
          rows.get(key)!.push(f);
        }
        for (const row of rows.values()) {
          if (row.length < 4) continue;
          const first = row[0];
          const horizontal = first.group === 'truss';
          const values = row.map((f) => (horizontal ? f.x : f.y));
          const lo = Math.min(...values),
            hi = Math.max(...values);
          const mount = (v: number) =>
            horizontal ? P(v, first.y - 0.018, first.depth) : P(first.x, v, first.depth);
          line(g, mount(lo), mount(hi), '#111222', 5 * U);
          line(g, mount(lo), mount(hi), '#37394f', 1 * U);
        }
      }
    }
    const fixtures = show.fixtures;
    const darkness = black || !show.master;
    if (!darkness && this.fog) {
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.34;
      g.drawImage(this.fogMap, 0, 0, w, h);
      g.restore();
    }
    const lamps: Lamp[] = [];
    const budget = Math.max(2, Math.floor(13000 / Math.max(1, fixtures.length)));
    for (const f of fixtures) {
      const b = frame.rgb.get(f.id)!;
      const p = P(f.x, f.y, f.depth);
      if (isLamp(f)) {
        lamps.push({ f, p, b, aim: frame.aim.get(f.id)! });
        this.hits.push({ f, p });
        continue;
      }
      const points = this.coords.get(f.id)!;
      const stride = Math.ceil(points.length / budget);
      const curve = points.filter((_, i) => i % stride === 0).map((v) => P(v.x, v.y, f.depth));
      this.curve(curve, f, b, selected === f.id, U, fixtures.length < 180, stride);
      if (!darkness && f.enabled && scenic && f.y > 0.85 && fixtures.length < 180) {
        // Reflect the actual colour distribution under the source. Sampling
        // only LED 1 placed the same bright patch downstage for every strip.
        const count = Math.min(curve.length, 10);
        g.save();
        g.clip(deckPath);
        g.globalCompositeOperation = 'screen';
        for (let i = 0; i < count; i++) {
          const j = Math.floor((i + 0.5) * curve.length / count);
          const point = points[j * stride];
          const pixel = this.matrixPixels.get(f.id)?.[j * stride] ?? Math.floor((j * f.ledCount) / curve.length);
          glow(g, P(point.x, 1, f.depth), U * 74, U * 11, color(b, 3 * pixel), 0.59 / count);
        }
        g.restore();
      }
    }
    if (this.fog && !darkness && lamps.length && !this.beamSprite)
      this.beamSprite = texture(192, 128).getContext('2d')!;
    lightRig(g, P, show.venue, lamps, U, this.fog, darkness, deckPath, wall, this.beamSprite);
    if (scenic && !house && !show.set?.some(p => p.id.startsWith('venue-'))) {
      this.booth(P, U, frame, fixtures);
      if (this.spectators?.camera !== camera) {
        this.spectators = {
          camera,
          image: texture(canvas.width, canvas.height, (ctx) => {
            ctx.scale(ratio, ratio);
            this.audience(ctx, U);
          }),
        };
      }
      if (!darkness && lamps.length) {
        let red = 0,
          green = 0,
          blue = 0;
        for (const { f, b, aim } of lamps) {
          if (!f.enabled) continue;
          const throughput = clamp(aim.iris ?? 1) ** 2 * (fixtureGate(f, aim)?.area ?? 1)
            * (f.accessory?.transmission ?? 1);
          red += b[0] * throughput;
          green += b[1] * throughput;
          blue += b[2] * throughput;
        }
        const n = lamps.length;
        g.save();
        g.globalCompositeOperation = 'lighter';
        glow(
          g,
          { x: w * 0.5, y: h * 0.938 },
          w * 0.61,
          h * 0.168,
          'rgb(' + red / n + ',' + green / n + ',' + blue / n + ')',
          0.39,
        );
        g.restore();
      }
      g.drawImage(this.spectators.image, 0, 0, w, h);
    }
    this.outline(selected);
  }

  private booth(P: (x: number, y: number, z: number) => Pt, u: number, frame: Frame, fs: Fixture[]) {
    const g = this.g;
    const p = P(0.5, 0.815, 0.51);
    g.fillStyle = '#060711';
    g.fillRect(p.x - 41 * u, p.y - u, 82 * u, 52 * u);
    dot(g, { x: p.x, y: p.y - 25 * u }, 6.5 * u, '#05060a');
    g.beginPath();
    g.moveTo(p.x - 18 * u, p.y + 3 * u);
    g.lineTo(p.x - 13 * u, p.y - 14 * u);
    g.lineTo(p.x, p.y - 20 * u);
    g.lineTo(p.x + 14 * u, p.y - 13 * u);
    g.lineTo(p.x + 17 * u, p.y + 4 * u);
    g.fill();
    g.fillStyle = '#0a0a12';
    g.fillRect(p.x + 8 * u, p.y - 8 * u, 19 * u, 12 * u);
    g.fillStyle = '#272536';
    g.fillRect(p.x - 43 * u, p.y, 86 * u, 2 * u);
    const a = P(0.379, 0.832, 0.414),
      b = P(0.621, 0.832, 0.414),
      c = P(0.621, 1, 0.414),
      d = P(0.379, 1, 0.414);
    g.fillStyle = '#070810';
    g.beginPath();
    [a, b, c, d].forEach((v) => g.lineTo(v.x, v.y));
    g.fill();
    line(g, a, b, '#3c3d50', 1);
    const fascia = fs.find((f) => f.name === 'Deck fascia');
    if (fascia)
      this.curve(
        this.coords.get(fascia.id)!.map((v) => P(v.x, v.y, fascia.depth)),
        fascia,
        frame.rgb.get(fascia.id)!,
        false,
        u,
        true,
      );
  }

  private audience(g: Ctx, u: number) {
    const w = this.w,
      h = this.h;
    const rnd = rng(528);
    const fade = g.createLinearGradient(0, h * 0.85, 0, h);
    fade.addColorStop(0, '#03040b00');
    fade.addColorStop(1, '#04050aca');
    g.fillStyle = fade;
    g.fillRect(0, h * 0.85, w, h * 0.15);
    g.lineCap = 'round';
    for (let row = 0; row < 3; row++) {
      const n = 130 - 31 * row;
      for (let i = 0; i < n; i++) {
        const x = ((i + rnd()) * w) / n,
          y = h * (0.894 + row * 0.044 + 0.035 * rnd());
        const r = (4 + 2.3 * row + 3 * rnd()) * u;
        const c = ['#0c0b1acc', '#070811', '#03040a'][row];
        g.fillStyle = c;
        g.beginPath();
        g.ellipse(x, y, r * 0.86, r * 1.1, rnd() * 0.4 - 0.2, 0, 2 * Math.PI);
        g.ellipse(x, y + r * 2.36, r * 2.1, r * 1.65, 0, 0, 2 * Math.PI);
        g.fill();
        if (rnd() < 0.71) continue;
        const hand = { x: x + (rnd() - 0.5) * r * 4, y: y - r * (1.3 + 2.75 * rnd()) };
        const elbow = { x: x + (hand.x > x ? 1 : -1) * r * (1.5 + rnd()), y: y - r * 0.61 };
        line(g, { x, y: y + r * 2 }, elbow, c, r * 0.77);
        line(g, elbow, hand, c, r * 0.51);
        dot(g, hand, r * 0.39, c);
        if (rnd() < 0.29) {
          g.save();
          g.translate(hand.x, hand.y);
          g.rotate((rnd() - 0.5) * 0.72);
          g.fillStyle = '#090812';
          g.fillRect(-r * 0.45, -r * 0.85, r * 1.12, r * 0.81);
          g.fillStyle = ['#56a4ef', '#cb9ffc', '#fff1eb', '#9a83c0'][i % 4];
          g.fillRect(-r * 0.32, -r * 0.74, r * 0.86, r * 0.55);
          g.restore();
        } else {
          for (let j = 0; j < 4; j++)
            line(
              g,
              hand,
              { x: hand.x + r * (j - 1.5) * 0.35, y: hand.y - r * (0.64 + rnd() * 0.56) },
              c,
              r * 0.16,
            );
          if (rnd() < 0.28)
            dot(
              g,
              { x: hand.x * 0.82 + elbow.x * 0.18, y: hand.y * 0.82 + elbow.y * 0.18 },
              r * 0.24,
              '#af8ade',
            );
        }
      }
    }
  }
  private curve(
    pts: Pt[],
    f: Fixture,
    b: Uint8Array,
    selected: boolean,
    u: number,
    bloom: boolean,
    stride = 1,
  ) {
    const g = this.g,
      n = pts.length;
    const pointMode = f.kind === 'matrix' || f.kind === 'pathway';
    const steps = Math.max(1, Math.floor(n / 36));
    for (let i = 0; i < n; i += steps) this.hits.push({ p: pts[i], f });
    if (!n) return;
    g.save();
    const matrix = this.matrixPixels.get(f.id);
    const sample = (i: number) => 3 * (matrix?.[i * stride] ?? Math.floor((i * f.ledCount) / n));
    if (f.kind === 'matrix' && (matrix || !bloom)) {
      const size = (selected ? 4.8 : 3.15) * u;
      for (let i = 0; i < n; i++) {
        g.fillStyle = color(b, sample(i));
        g.fillRect(pts[i].x - size * 0.5, pts[i].y - size * 0.5, size, size);
      }
      g.restore();
      return;
    }
    if (bloom && !pointMode && n > 1 && b.some((x) => x > 0)) {
      g.lineJoin = 'round';
      g.lineCap = 'round';
      g.beginPath();
      pts.forEach((p) => g.lineTo(p.x, p.y));
      if (f.kind === 'ring' || f.kind === 'window') g.closePath();
      g.strokeStyle = '#101224';
      g.lineWidth = 4 * u;
      g.stroke();
      g.globalCompositeOperation = 'lighter';
      // Follow the actual pixels around curves and closed loops. Weight by
      // projected pitch so closely spaced diodes do not wash out the core.
      // Average each bucket so a moving chase cannot fall between samples.
      const step = Math.ceil(n / 96);
      for (let i = 0; i < n; i += step) {
        const count = Math.min(n - i, step);
        let red = 0, green = 0, blue = 0;
        for (let k = i; k < i + count; k++) {
          const j = sample(k);
          red += b[j];
          green += b[j + 1];
          blue += b[j + 2];
        }
        if (!red && !green && !blue) continue;
        const p = pts[i], next = pts[i + step] ?? pts[i - step];
        const pitch = Math.hypot(next.x - p.x, next.y - p.y) / u;
        const c = 'rgb(' + red / count + ',' + green / count + ',' + blue / count + ')';
        glow(g, p, 17 * u, 17 * u, c, Math.min(0.19, pitch * 0.013));
        glow(g, p, 5.8 * u, 5.8 * u, c, Math.min(0.48, pitch * 0.10));
      }
    }
    for (let i = 0; i < n; i++) {
      const p = pts[i],
        c = color(b, sample(i));
      if (pointMode || n === 1) dot(g, p, (selected ? 3 : 1.85) * u, c);
      else {
        if (i || f.kind === 'ring' || f.kind === 'window')
          line(g, p, pts[(i + n - 1) % n], c, Math.max(1, 1.9 * u));
        if (bloom) dot(g, p, 1.3 * u, c);
      }
    }
    g.restore();
  }
  private outline(id: string) {
    if (!id) return;
    const pts = this.hits.filter((a) => a.f.id === id).map((a) => a.p);
    if (!pts.length) return;
    const g = this.g,
      xx = pts.map((p) => p.x),
      yy = pts.map((p) => p.y);
    const x = Math.min(...xx) - 12,
      y = Math.min(...yy) - 12;
    g.save();
    g.lineWidth = 1.5;
    g.strokeStyle = '#e4d8ff';
    g.setLineDash([5, 3]);
    g.strokeRect(x, y, Math.max(...xx) - x + 12, Math.max(...yy) - y + 12);
    g.restore();
  }
  private elevationPlot(show: Show, frame: Frame, selected: string) {
    const g = this.g,
      V = show.venue;
    const height = this.plan ? V.depth : V.height;
    const s = Math.min((this.w - 68) / V.width, (this.h - 106) / height);
    const w = V.width * s,
      h = height * s,
      x = (this.w - w) / 2,
      y = (this.h - h) / 2;
    this.plot = { x, y, w, h };
    const project = (p: Pt) => ({ x: x + p.x * w, y: y + p.y * h });
    g.fillStyle = '#11151f';
    g.fillRect(x, y, w, h);
    g.font = '11px Inter Variable, sans-serif';
    g.fillStyle = '#9196ad';
    const step = Math.max(1, Math.ceil(35 / s));
    for (let i = 0; i <= V.width; i += step) {
      line(g, { x: x + i * s, y }, { x: x + i * s, y: y + h }, '#262b39');
      g.fillText(i + 'm', x + i * s - 4, y + h + 19);
    }
    for (let i = 0; i <= height; i += step) {
      line(g, { x, y: y + h - i * s }, { x: x + w, y: y + h - i * s }, '#262b39');
      g.fillText(i + 'm', x - 28, y + h - i * s + 4);
    }
    const labels: Pt[] = [];
    g.textAlign = 'center';
    for (const f of show.fixtures) {
      if (!isLamp(f)) continue;
      const aim = frame.aim.get(f.id)!;
      const { end } = traceBeam(f, V, aim);
      const a = project(this.plan ? { x: f.x, y: 1 - f.depth } : f);
      const b = project(this.plan ? { x: end.x, y: 1 - end.depth } : end);
      const active = selected === f.id;
      g.save();
      g.beginPath();
      g.rect(x, y, w, h);
      g.clip();
      if (active) g.setLineDash([4, 3]);
      line(
        g,
        a,
        b,
        active ? '#f1ddff' : color(frame.rgb.get(f.id)!, 0, show.fixtures.length > 100 ? 0.14 : 0.36),
        active ? 1.65 : 1,
      );
      if (active) dot(g, b, 3.3, '#f1ddff');
      g.restore();
    }
    for (const [i, f] of show.fixtures.entries()) {
      const pos = (v: Pt) => project(this.plan ? { x: v.x, y: 1 - f.depth } : v);
      const pts = this.coords.get(f.id)!.map(pos),
        p = pos(f),
        b = frame.rgb.get(f.id)!;
      if (f.ledCount === 1) {
        dot(g, p, 8, '#373c4a');
        dot(g, p, 5, color(b));
      } else {
        if (f.kind !== 'matrix')
          for (let j = 1; j < pts.length; j++) line(g, pts[j - 1], pts[j], '#40465a', 5);
        this.curve(pts, f, b, selected === f.id, 1.35, false);
      }
      this.hits.push({ f, p });
      if (show.fixtures.length < 64 || selected === f.id) {
        let label = { x: p.x, y: p.y - 16 };
        for (
          let j = 1;
          j <= 12 && labels.some((a) => Math.abs(a.x - label.x) < 20 && Math.abs(a.y - label.y) < 14);
          j++
        ) {
          label = { x: p.x + (j % 2 ? -1 : 1) * Math.ceil(j / 2) * 21, y: p.y - 16 };
        }
        labels.push(label);
        g.fillStyle = selected === f.id ? '#b99bff' : '#0d1222d9';
        g.beginPath();
        g.roundRect(label.x - 9, label.y - 7, 18, 14, 4);
        g.fill();
        g.fillStyle = selected === f.id ? '#181320' : '#d6dae9';
        g.fillText((i + 1).toString(), label.x, label.y + 4);
      }
    }
    g.textAlign = 'start';
    this.outline(selected);
  }
  private ribbon(f: Fixture, points: Pt[], b: Uint8Array, selected: boolean, redraw: () => void, inspectedCell?: number) {
    const g = this.g,
      w = this.w,
      h = this.h,
      n = f.ledCount;
    const inset = n >= 24 && h >= 220 && w >= 310;
    const p = points[0],
      q = points[points.length - 1];
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    const width = Math.max(8, (length * n) / Math.max(1, n - 1));
    const center = { x: (p.x + q.x) * 0.5, y: (p.y + q.y) * 0.5 - (inset ? h * 0.118 : 0) };
    const angle = Math.atan2(q.y - p.y, q.x - p.x);
    const count = Math.min(n, Math.max(1, Math.ceil(width / 2)));
    const step = (n - 1) / Math.max(1, count - 1);
    const point = (i: number) => {
      const t = (i / Math.max(1, n - 1) - 0.5) * length;
      return { x: center.x + Math.cos(angle) * t, y: center.y + Math.sin(angle) * t };
    };
    if (this.fog) {
      g.save();
      g.globalAlpha = 0.31;
      g.drawImage(this.fogMap, 0, 0, w, h);
      g.restore();
    }
    g.save();
    g.translate(center.x, center.y);
    g.rotate(angle);
    if (this.fog) {
      g.save();
      g.globalCompositeOperation = 'lighter';
      const spots = Math.min(count, 76);
      const stride = width / spots;
      for (let i = 0; i < spots; i++) {
        const j = 3 * Math.round(((i + 0.5) * (n - 1)) / spots);
        const x = (i + 0.5) * stride - width * 0.5;
        const r = Math.max(42, stride * 2.8);
        glow(g, { x, y: -h * 0.067 }, r, h * 0.296, color(b, j), (0.68 * stride) / r);
        glow(g, { x, y: h * 0.044 }, r * 1.21, h * 0.154, color(b, j), (0.4 * stride) / r);
      }
      g.restore();
    }
    if (count > 1) {
      for (const [i, c] of ['#8b3444', '#2d7d66', '#3c4357'].entries()) {
        const off = (i - 1) * Math.min(10, Math.max(1.6, (width / count) * 0.25));
        g.beginPath();
        g.moveTo(-width * 0.5, off);
        g.bezierCurveTo(
          -width * 0.5 - 35,
          off * 1.22,
          -width * 0.5 - 53,
          off * 1.94 + 14,
          -width * 0.5 - 195,
          off * 2 + 18,
        );
        g.strokeStyle = c;
        g.lineWidth = Math.min(3, Math.max(1.2, Math.abs(off) * 0.7));
        g.stroke();
      }
    }
    tapeBoard(g, b, 0, count, width, 0, this.fog, step);
    if (selected) {
      const r = Math.min(40, Math.max(10, (width / count) * 0.6));
      g.strokeStyle = '#e0cfff';
      g.lineWidth = 1.2;
      g.setLineDash([5, 3]);
      g.strokeRect(-width * 0.5 - 5, -r, width + 10, 2 * r);
      g.setLineDash([]);
    }
    g.restore();
    const anchors = Math.min(n, Math.ceil(width / 12) + 1);
    for (let i = 0; i < anchors; i++)
      this.hits.push({ f, p: point((i * (n - 1)) / Math.max(1, anchors - 1)) });
    if (!inset) return;
    const size = Math.min(16, Math.max(4, 2 * Math.round(w / 131)));
    const pinned = inspectedCell && inspectedCell <= n ? inspectedCell - 1 : undefined;
    const start = clamp((pinned ?? this.probeIndex ?? Math.floor(n * 0.5)) - size / 2, 0, n - size);
    const first = point(start),
      last = point(start + size - 1);
    const y = h * 0.718,
      zoomWidth = Math.min(w * 0.8, size * 66, h * size * 0.134),
      pitch = zoomWidth / size;
    const left = w * 0.5 - zoomWidth * 0.5;
    g.save();
    g.font = '11px "Inter Variable", sans-serif';
    g.textAlign = 'center';
    g.fillStyle = '#c3cadd';
    const markers = Math.max(1, Math.round(width / 95));
    if (Math.abs(q.y - p.y) < h * 0.14) {
      for (let i = 0; i <= markers; i++) {
        const index = Math.round((i * (n - 1)) / markers),
          v = point(index);
        line(g, { x: v.x, y: v.y - 12 }, { x: v.x, y: v.y - 18 }, '#bfcafa99', 1);
        g.fillText(String(index + 1), v.x, v.y - 25);
      }
    }
    const offset = Math.max(3, (width / n) * 0.47);
    const a = { x: Math.min(first.x, last.x) - offset, y: first.y + 14 };
    const z = { x: Math.max(first.x, last.x) + offset, y: last.y + 14 };
    const upper = y - pitch * 0.58;
    if (Math.max(a.y, z.y) + 15 < upper) {
      const field = g.createLinearGradient(0, a.y, 0, upper);
      field.addColorStop(0, '#bea6ff1f');
      field.addColorStop(1, '#bea6ff03');
      g.fillStyle = field;
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(z.x, z.y);
      g.lineTo(left + zoomWidth, upper);
      g.lineTo(left, upper);
      g.fill();
      line(g, a, z, '#e1daffcc', 1.5);
      line(g, a, { x: left, y: upper }, '#b3a0fb73');
      line(g, z, { x: left + zoomWidth, y: upper }, '#b3a0fb73');
    }
    g.translate(w * 0.5, 0);
    tapeBoard(g, b, start, size, zoomWidth, y, this.fog);
    g.translate(-w * 0.5, 0);
    for (let i = 0; i < size; i++) {
      const x = left + (i + 0.5) * pitch;
      this.hits.push({ f, p: { x, y } });
      if (pinned === i + start) {
        g.strokeStyle = '#efffff';
        g.lineWidth = 2;
        g.strokeRect(x-pitch*.48,y-pitch*.48,pitch*.96,pitch*.96);
        g.fillStyle = '#78f6df';
      } else g.fillStyle = '#cad2e7';
      if (pitch >= String(start + size).length * 7 + 4)
        g.fillText(String(start + i + 1), x, y + pitch * 0.78);
    }
    g.restore();
    if (pinned !== undefined) return;
    this.probe = (x, y) => {
      const dx = x - center.x,
        dy = y - center.y;
      if (Math.abs(dy * Math.cos(angle) - dx * Math.sin(angle)) > 38) return;
      const t = (dx * Math.cos(angle) + dy * Math.sin(angle)) / Math.max(1, length);
      if (Math.abs(t) > 0.54) return;
      const next = Math.round(clamp(t + 0.5) * (n - 1));
      if (this.probeIndex !== next) {
        this.probeIndex = next;
        redraw();
      }
    };
  }

  private ruler(f: Fixture, b: Uint8Array, selected: boolean) {
    const g = this.g,
      n = f.ledCount;
    const rail=this.h>=375&&this.w>260?70:0;
    const width = Math.max(1, this.w * 0.89),
      height = Math.max(1, this.h - 154-rail);
    const budget = Math.min(n, Math.max(1, Math.floor((width * height) / 30)));
    let columns = Math.min(budget, Math.max(1, Math.round(Math.sqrt((budget * width) / height))));
    for (let j = 0; j < 4; j++) {
      if (columns > j && budget % (columns - j) === 0) {
        columns -= j;
        break;
      }
      if (budget % (columns + j) === 0) {
        columns += j;
        break;
      }
    }
    const rows = Math.ceil(budget / columns);
    const pitch = Math.min(78, width / columns, height / rows);
    const start = (this.w - pitch * columns) * 0.5,
      top = (this.h - pitch * rows+rail) * 0.5 + 10;
    const gap = Math.min(4, pitch * 0.075);
    g.save();
    if(rail){
      // Present the physical order as one unbroken run above the address grid.
      const left=(this.w-width)/2,y=top-55,count=Math.min(n,Math.floor(width),512);
      const wash=g.createLinearGradient(left,0,left+width,0);
      for(let i=0;i<count;i++){
        const offset=i/Math.max(1,count-1);
        wash.addColorStop(offset,color(b,Math.round(offset*(n-1))*3));
      }
      g.save();
      g.font='11px "Inter Variable", sans-serif';
      g.fillStyle='#a8b3c7';g.textAlign='left';
      g.fillText('01  →  Strip order',left,y-18);g.textAlign='right';
      g.fillText(String(n),left+width,y-18);
      g.fillStyle=wash;
      for(const [spread,alpha] of [[16,.035],[11,.05],[7,.09],[4,.14],[2,.23]]){
        g.globalAlpha=alpha;
        g.fillRect(left,y-spread,width,spread*2);
      }
      g.globalAlpha=1;
      const dx=width/count;
      if(dx<3)g.fillRect(left,y-3,width,6);
      else for(let i=0;i<count;i++){
        g.fillStyle=color(b,Math.round((i*(n-1))/Math.max(1,count-1))*3);
        g.fillRect(left+i*dx,y-3,dx-1,6)
      }
      this.hits.push({f,p:{x:24,y}});
      g.restore();
    }
    g.fillStyle = selected ? '#d6c3ff' : '#cfd3e3';
    g.font = '12px "Inter Variable", sans-serif';
    g.textAlign = 'left';
    g.fillText(
      f.name + '  ·  ' + n.toLocaleString() + ' pixels' + (n > budget ? '  ·  sampled' : ''),
      Math.max(16, Math.min(start, this.w - 220)),
      top - 16,
    );
    g.font = '11px "Inter Variable", sans-serif';
    g.textAlign = 'center';
    for (let i = 0; i < budget; i++) {
      const index = Math.round((i * (n - 1)) / Math.max(1, budget - 1));
      const j = index * 3,
        x = start + (i % columns) * pitch,
        y = top + Math.floor(i / columns) * pitch;
      g.fillStyle = color(b, j);
      if (pitch < 18) g.fillRect(x + gap, y + gap, pitch - 2 * gap, pitch - 2 * gap);
      else {
        g.beginPath();
        g.roundRect(x + gap, y + gap, pitch - 2 * gap, pitch - 2 * gap, 4);
        g.fill();
        g.strokeStyle = '#f7eaff30';
        g.stroke();
        if (pitch >= String(index + 1).length * 7 + 9) {
          g.fillStyle = 0.2126 * b[j] + 0.7152 * b[j + 1] + 0.0722 * b[j + 2] > 143 ? '#0e1020' : '#ffffff';
          g.fillText(String(index + 1), x + pitch * 0.5, y + pitch * 0.5 + 4);
        }
      }
    }
    for (let y = top; y <= top + rows * pitch; y += 15) this.hits.push({ f, p: { x: 24, y } });
    g.restore();
  }
  private pixels(show: Show, frame: Frame, selected: string) {
    const g = this.g,
      n = show.fixtures.length;
    if (n === 1 && show.fixtures[0].kind === 'strip') {
      const f = show.fixtures[0];
      return this.ruler(f, frame.rgb.get(f.id)!, selected === f.id);
    }
    const row = Math.min(54, (this.h - 48) / Math.max(n, 1)),
      w = this.w - 48;
    const start = (this.h - n * row) / 2;
    g.font = '11px Inter Variable, sans-serif';
    for (const [i, f] of show.fixtures.entries()) {
      const y = start + i * row,
        b = frame.rgb.get(f.id)!;
      const count = Math.min(f.ledCount, Math.floor(w));
      if (row >= 24) {
        g.fillStyle = '#afb2bd';
        g.fillText(`${f.name}  ·  ${f.ledCount}`, 24, y + 12);
      }
      for (let j = 0; j < count; j++) {
        const x = 24 + (w * j) / count;
        g.fillStyle = color(b, Math.floor((j * f.ledCount) / count) * 3);
        g.fillRect(x, y + row * 0.38, Math.max(0.8, w / count - (count < w / 4 ? 1 : 0)), row * 0.56);
      }
      if (selected === f.id) {
        g.strokeStyle = '#e0d2ff';
        g.strokeRect(19, y, w + 10, row);
      }
      this.hits.push({ f, p: { x: 24, y: y + row * 0.65 } });
    }
  }
}
