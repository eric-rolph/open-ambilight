import { along, axes, lens, type Aim, type Point } from './heads';
import { clamp, type Fixture, type Venue } from './model';
import { rockFace } from './sandstone';
import { frameArea, framePlanes, framePolygon, sameFrame, type Framing } from './framing';
import { activeBlades, projectedBlades, type BladeFit } from './bladeCalibration';
import { beamResponse, beamTangent, referenceCd, stagePhotometry } from './photometry';

type Pt = { x: number; y: number };
type Ctx = CanvasRenderingContext2D;
export type Camera = (x: number, y: number, z: number) => Pt;
export type Lamp = { f: Fixture; p: Pt; b: Uint8Array; aim: Aim };
const tau = Math.PI * 2;

export interface FrameGate {
  polygon: Pt[];
  planes: ReturnType<typeof framePlanes>;
  /** Fraction of the projected disk that remains open. */
  area: number;
}
type CachedGate = { saved: Framing; gate: FrameGate };
const gates = new WeakMap<Framing, CachedGate>();
let lastGate: CachedGate | undefined;

/** Shared by the lens, spill, projected image and shafts. A cue can target
 * hundreds of fixtures. Reuse its shape but detect in-place editor changes. */
export function frameGate(framing?: Framing): FrameGate | undefined {
  if (!framing) return;
  const { cuts, angles, rotation } = framing;
  if (!(cuts[0] || cuts[1] || cuts[2] || cuts[3])) return;
  const cached = gates.get(framing);
  if (cached && sameFrame(framing, cached.saved)) return cached.gate;
  // Beam fades can produce equal but freshly allocated values per head.
  if (lastGate && sameFrame(framing, lastGate.saved)) {
    gates.set(framing, lastGate);
    return lastGate.gate;
  }
  const planes = framePlanes(framing).filter((p) => p.limit < 1);
  const polygon = framePolygon(framing);
  const area = frameArea(framing, polygon);
  const gate = { polygon, planes, area: area < 1e-8 ? 0 : area };
  lastGate = { saved: { cuts: [...cuts], angles: [...angles], rotation }, gate };
  gates.set(framing, lastGate);
  return gate;
}

// Reuse the derived frame for repeated lens, ambient and beam passes. frameGate
// checks the values each time, including edits to a held or incoming pose.
const projections = new WeakMap<BladeFit, Framing>();
export function fixtureGate(f: Fixture, aim: Pick<Aim, 'native' | 'framing'>): FrameGate | undefined {
  if (aim.native && f.bladeFit) {
    const fit = activeBlades(f);
    if (fit) {
      const shape = projectedBlades(fit, aim.native, projections.get(fit));
      projections.set(fit, shape);
      return frameGate(shape);
    }
  }
  return frameGate(aim.framing);
}

/** Store blade planes in the fixed optical basis. The gobo rotates downstream
 * and has its own basis. Missing planes have a positive margin everywhere. */
export function writeFramePlanes(buf: Float32Array, at: number, gate: FrameGate, right: Point, up: Point) {
  for (let i = 0; i < 4; i++) {
    const p = gate.planes[i];
    buf[at++] = p ? p.x * right.x + p.y * up.x : 0;
    buf[at++] = p ? p.x * right.y + p.y * up.y : 0;
    buf[at++] = p ? p.x * right.depth + p.y * up.depth : 0;
    buf[at++] = p ? p.limit : 1;
  }
  return at;
}

/** Common preview model for a variable iris followed by a diffusion filter.
 * The iris crops the image at the gate. Frost scatters it into a wider cone
 * and lowers its peak intensity. The extra spread is an estimate for lamps
 * without measured filter curves. Neither parameter changes lens calibration.
 */
export function beamEnvelope(aim: Aim, zoom: number) {
  const iris = clamp(aim.iris ?? 1);
  const frost = clamp(aim.frost ?? 0);
  const clear = Math.tan((zoom * Math.PI) / 360) * iris;
  const tangent = iris ? clear + frost * 0.065 : 0;
  // Attenuate highly diffused pinspots more than an already broad wash.
  const gain = (iris * (2 - iris)) / (1 + frost * (0.4 + 1.9 / (1 + clear * 20)));
  return { iris, frost, tangent, gain };
}

export function traceBeam(f: Fixture, v: Venue, aim: Aim, level = 1) {
  const { ray, right, up } = axes(f, aim);
  const diagonal = Math.hypot(v.width, v.height, v.depth);
  let distance = Math.min(diagonal, Math.max(v.height * 1.55, v.depth * 0.93));
  let surface: 'y' | 'depth' | undefined;
  // The deck and backdrop are bounded surfaces. Beams leaving the room through
  // the audience side or the sky fade in haze without an artificial end spot.
  if (ray.y > 1e-6) {
    const d = ((1 - f.y) * v.height) / ray.y;
    const p = along(f, v, ray, d);
    if (p.x >= 0 && p.x <= 1 && p.depth >= 0 && p.depth <= 1) {
      distance = d;
      surface = 'y';
    }
  }
  if (ray.depth > 1e-6) {
    const d = ((1 - f.depth) * v.depth) / ray.depth;
    const p = along(f, v, ray, d);
    const rock = v.backdrop === 'rock';
    const inside = rock
      ? p.x >= -0.6 && p.x <= 1.6 && p.y >= rockFace(p.x)
      : p.x >= 0 && p.x <= 1 && p.y >= 0;
    if ((!surface || d < distance) && inside && p.y <= 1) {
      distance = d;
      surface = 'depth';
    }
  }
  const end = along(f, v, ray, distance);
  const zoom = f.accessory?.angle ?? aim.zoom ?? lens(f);
  const { iris, frost, tangent, gain } = beamEnvelope(aim, zoom);
  const defocus =
    aim.focusDistance === undefined ? 0 : clamp(Math.abs(distance / diagonal - aim.focusDistance) * 4);
  const gate = fixtureGate(f, aim);
  const measured = f.photometry && stagePhotometry(f,aim,zoom,level,!!gate);
  const radius = measured ? distance * beamTangent(measured) : 0.055 * iris + distance * tangent;
  const power = measured ? measured.candela / referenceCd : gain;
  return { end, radius, distance, ray, right, up, surface, zoom, defocus, iris, frost, gain:power*(f.accessory?.transmission??1), gate, measured };
}
type Trace = ReturnType<typeof traceBeam>;

/** Approximate the unresolved part of each stacked image by the diffuse
 * transmission in the beam shader. This is not calibrated photometry. */
export function extraTransmission(aim?: Aim) {
  return aim?.extraGobos?.length ? (aim.extraGobos.length === 2 ? .54 * .54 : .54) : 1;
}

// Vector contours of the same unit-pupil patterns as beam.frag. Matching
// the pitch and phase matters when one insert obscures parts of another.
function pattern(g: Ctx, gobo: Aim['gobo'], clip = false) {
  g.beginPath();
  if (gobo === 'iris') {
    for (let i = 1; i <= 5; i++) {
      const r = Math.PI * i / 17;
      g.moveTo(r, 0);
      g.arc(0, 0, r, 0, tau);
    }
  } else if (gobo === 'triangles') {
    // Vertex radius is twice the distance from a side to the centre.
    for (const r of [.12, .27, .435, .585, .75, .9]) {
      g.moveTo(r, 0);
      g.lineTo(-.5*r, Math.sqrt(3)/2*r);
      g.lineTo(-.5*r, -Math.sqrt(3)/2*r);
      g.closePath();
    }
  } else if (gobo === 'squares') {
    for (let i = 0; i < 12; i++) {
      const a = i*tau/12;
      const x = Math.cos(a), y = Math.sin(a);
      g.moveTo(.547*x+.118*y, .547*y-.118*x);
      g.lineTo(.783*x+.118*y, .783*y-.118*x);
      g.lineTo(.783*x-.118*y, .783*y+.118*x);
      g.lineTo(.547*x-.118*y, .547*y+.118*x);
      g.closePath();
    }
  } else if (gobo === 'bars') {
    const pitch = tau / 22;
    for (let i = -3; i <= 3; i++) {
      const h = Math.sqrt(1 - (i * pitch) ** 2);
      g.rect((i - .25) * pitch, -h, .5 * pitch, h * 2);
    }
  } else if (gobo === 'dots') {
    const radius = .21 / 2.65;
    for (let i = -2; i <= 2; i++) {
      for (let j = -2; j <= 2; j++) {
        if (i*i + j*j > 5) continue;
        const x = i / 2.65, y = j / 2.65;
        g.moveTo(x + radius, y);
        g.arc(x, y, radius, 0, tau);
      }
    }
  } else {
    const petals = gobo === 'petals';
    const count = petals ? 8 : 5;
    const r = .345;
    for (let i = 0; i < count; i++) {
      const a = (i * tau) / count;
      const x = .53 * Math.cos(a), y = .53 * Math.sin(a);
      g.moveTo(x + r * Math.cos(a), y + r * Math.sin(a));
      g.ellipse(x, y, r, r / (petals ? 3.1 : 1.1), a, 0, tau);
    }
    g.moveTo(.10, 0);
    g.arc(0, 0, .10, 0, tau);
  }
  if (gobo === 'iris' || gobo === 'triangles') {
    if (clip) g.clip('evenodd');
    else g.fill('evenodd');
  } else if (clip) g.clip();
  else g.fill();
}

// Project the two axes of the beam's cross-section onto the tangent plane at
// the hit point. This gives an elliptical footprint at oblique incidence and
// preserves the gobo orientation as the yoke moves and the camera orbits.
function footprint(
  g: Ctx,
  P: Camera,
  v: Venue,
  q: Pt,
  aim: Aim,
  color: string,
  raycast: Trace,
  clip: Path2D,
  exposure: number,
) {
  const { ray, right, up, radius, surface, end, frost, gain } = raycast;
  const defocus = raycast.measured ? 0 : raycast.defocus + (1 - raycast.defocus) * frost;
  if (!surface) return;
  const axis = (d: Point) => {
    const k = d[surface] / Math.max(0.22, ray[surface]);
    const offset = { x: d.x - k * ray.x, y: d.y - k * ray.y, depth: d.depth - k * ray.depth };
    offset[surface] = 0;
    const p = along(end, v, offset, radius * (1 + 0.21 * defocus));
    const s = P(p.x, p.y, p.depth);
    return { x: s.x - q.x, y: s.y - q.y };
  };
  const a = axis(right),
    b = axis(up);
  if (Math.abs(a.x * b.y - a.y * b.x) < 0.15) return;
  g.save();
  g.clip(clip);
  g.transform(a.x, a.y, b.x, b.y, q.x, q.y);
  if (raycast.gate) {
    const { polygon } = raycast.gate;
    g.beginPath();
    g.moveTo(polygon[0].x, polygon[0].y);
    for (let i = 1; i < polygon.length; i++) g.lineTo(polygon[i].x, polygon[i].y);
    g.closePath();
    g.clip();
  }
  const hasGobo = aim.gobo && aim.gobo !== 'open';
  if (raycast.measured) {
    const curve = raycast.measured;
    const slope = beamTangent(curve);
    const pool = g.createRadialGradient(0,0,0,0,0,1);
    const rgb = color.slice(4,-1);
    for (let i=0;i<=32;i++) {
      const angle = Math.atan(i/32 * slope);
      const response = beamResponse(curve,angle*180/Math.PI);
      pool.addColorStop(i/32, 'rgba(' + rgb + ',' + response * Math.cos(angle)**2 + ')');
    }
    g.fillStyle = pool;
    g.globalAlpha = Math.min(1, exposure * gain * 100 * ray[surface] / Math.max(.01,raycast.distance**2));
    g.fillRect(-1,-1,2,2);
    g.restore();
    return;
  }
  // A broad wash distributes light across a much larger area. Temper its
  // peak before blending overlapping pools on the low dynamic range canvas.
  const spread = 1 / (1 + 0.21 * radius ** 2 + 0.34 * (raycast.distance / v.height) ** 2);
  const strength = Math.min(1, exposure * (hasGobo ? 2.5 : 1)) * Math.sqrt(ray[surface]) * gain * spread;
  const halo = g.createRadialGradient(0, 0, 0, 0, 0, 1.06 + defocus * 0.18);
  halo.addColorStop(0, color);
  halo.addColorStop(0.64 - 0.48 * defocus, color);
  halo.addColorStop(1, 'transparent');
  g.fillStyle = halo;
  g.globalAlpha = strength * extraTransmission(aim) * (hasGobo ? 0.18 + defocus * 0.34 : 0.9 - defocus * 0.37);
  g.fillRect(-1.5, -1.5, 3, 3);
  if (hasGobo) {
    g.fillStyle = color;
    g.globalAlpha = strength * 0.94 * (1 - defocus);
    // Retain the intersection of all inserts in lens space. Restoring
    // the transform with restore() here would remove the clip as well.
    if (aim.extraGobos) for (const image of aim.extraGobos) {
      g.rotate(image.rotation);
      pattern(g, image.gobo, true);
      g.rotate(-image.rotation);
    }
    if (aim.rotation) g.rotate(aim.rotation);
    pattern(g, aim.gobo);
  }
  g.restore();
}

const lampRadius = (u: number, dense: boolean) => u * (dense ? 3.6 : 6.1);

function shaft(
  g: Ctx,
  P: Camera,
  v: Venue,
  p: Pt,
  q: Pt,
  aim: Aim,
  color: string,
  trace: Trace,
  u: number,
  exposure: number,
  dense: boolean,
  sprite?: Ctx,
) {
  const { right, up, end, radius, zoom, surface } = trace;
  const dx = q.x - p.x,
    dy = q.y - p.y,
    len = Math.hypot(dx, dy);
  if (len < 1) return;
  const cross = (d: Point) => {
    const m = along(end, v, d, Math.min(radius, 1));
    const r = P(m.x, m.y, m.depth);
    return ((r.x - q.x) * dy - (r.y - q.y) * dx) / len;
  };
  const rx = -cross(right),
    ry = -cross(up);
  const projected = Math.hypot(rx, ry);
  const w = Math.max(u, projected * Math.max(1, radius));
  // View each gate edge-on along the camera's line of sight. Its projected
  // support clips the shaft, and its average chord scales scattered light.
  let lo = -Infinity,
    hi = Infinity,
    density = 1;
  if (trace.gate && projected > 1e-8) {
    lo = 1;
    hi = -1;
    for (const p of trace.gate.polygon) {
      const side = (p.x * rx + p.y * ry) / projected;
      lo = Math.min(lo, side);
      hi = Math.max(hi, side);
    }
    density = Math.min(1, (2 * trace.gate.area) / Math.max(1e-8, hi - lo));
  }
  const r = lampRadius(u, dense);
  const aperture = 0.98 * r;
  if (len <= aperture) return;
  const source = Math.min(1, (r * 0.62 * trace.iris) / w);
  g.save();
  g.translate(p.x, p.y);
  g.rotate(Math.atan2(dy, dx));
  g.translate(aperture, 0);
  g.scale(len - aperture, w);
  // Work in normalized coordinates with the visible lens at x=0. Isolate
  // the alpha mask so feathering one shaft never erases its neighbours.
  const ctx = sprite ?? g;
  if (sprite) {
    ctx.save();
    const { width, height } = ctx.canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.translate(0, height / 2);
    ctx.scale(width, height / 2);
  }
  const grad = ctx.createLinearGradient(0, 0, surface ? 1.28 : 1, 0);
  grad.addColorStop(0, color);
  grad.addColorStop(0.08, color);
  grad.addColorStop(1, 'transparent');
  ctx.fillStyle = grad;
  const strength = exposure * clamp(Math.sqrt(10 / zoom), 0.43, 1.12) * trace.gain * density * extraTransmission(aim);
  const draw = (a: number, b: number, opacity: number) => {
    if (trace.gate) {
      a = Math.max(a, lo);
      b = Math.min(b, hi);
      if (a >= b) return;
    }
    ctx.globalAlpha = Math.min(1, opacity * strength);
    ctx.beginPath();
    ctx.moveTo(0, source * a);
    ctx.lineTo(1, a);
    ctx.lineTo(1, b);
    ctx.lineTo(0, source * b);
    ctx.fill();
  };
  draw(-1, 1, 0.79 * (1 - trace.frost * 0.42));
  if (aim.gobo && aim.gobo !== 'open') {
    for (let j = 0; j < 4; j++) {
      const offset = 0.8 * Math.sin((aim.rotation ?? 0) + (j * tau) / 4);
      draw(offset - 0.062, offset + 0.062, 0.23 * (1 - trace.frost));
    }
  }
  if (sprite) {
    // Each ray from the virtual apex has a constant normalized distance
    // from the optical axis. Use that angle for a smooth radial profile.
    const slope = 1 - source;
    const conic = slope > 0.02 && typeof ctx.createConicGradient === 'function';
    const mask = conic
      ? ctx.createConicGradient(Math.PI, -source / slope, 0)
      : ctx.createLinearGradient(0, -1, 0, 1);
    const curve = trace.measured;
    const stops = curve
      ? Array.from({length:13}, (_,i) => {
          const t = 1-i/12;
          return [t,beamResponse(curve,Math.atan(t*beamTangent(curve))*180/Math.PI)];
        })
      : [[1, 0], [0.76, 0.14], [0.48, 0.49], [0.2, 0.88], [0, 1]];
    for (const [v, a] of stops) {
      const offset = conic ? Math.atan(v * slope) / tau : v / 2;
      mask.addColorStop(0.5 - offset, 'rgba(0,0,0,' + a + ')');
      if (offset) mask.addColorStop(0.5 + offset, 'rgba(0,0,0,' + a + ')');
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = mask;
    ctx.fillRect(0, -1, 1, 2);
    ctx.restore();
    g.drawImage(ctx.canvas, 0, -1, 1, 2);
  }
  g.restore();
}

function hardware(g: Ctx, f: Fixture, p: Pt, q: Pt, color: string, lit: boolean, u: number, dense: boolean) {
  const r = lampRadius(u, dense);
  const sign = f.group === 'floor' ? -1 : 1;
  g.save();
  g.translate(p.x, p.y);
  g.fillStyle = '#060710';
  g.strokeStyle = '#40455d';
  g.lineWidth = 0.62;
  if (f.kind === 'moving_head' && !dense) {
    g.fillRect(-1.24 * r, -1.83 * r * sign, 2.48 * r, 0.6 * r * sign);
    g.beginPath();
    g.moveTo(-r, 0);
    g.lineTo(-r, -1.35 * r * sign);
    g.lineTo(r, -1.35 * r * sign);
    g.lineTo(r, 0);
    g.lineWidth = 0.39 * r;
    g.stroke();
    g.lineWidth = 0.68;
  }
  g.rotate(Math.atan2(q.y - p.y, q.x - p.x));
  g.beginPath();
  g.roundRect(-r, -r * 0.94, 2.36 * r, r * 1.88, r * 0.45);
  g.fill();
  g.stroke();
  g.fillStyle = lit ? color : '#212335';
  g.beginPath();
  g.ellipse(r * 0.98, 0, r * 0.53, r * 0.79, 0, 0, tau);
  g.fill();
  if (lit) {
    g.translate(r * 0.98, 0);
    g.globalCompositeOperation = 'lighter';
    const size = (dense ? 3.4 : 5.4) * r;
    const flare = g.createRadialGradient(0, 0, 0, 0, 0, size);
    flare.addColorStop(0, color);
    flare.addColorStop(1, 'transparent');
    g.fillStyle = flare;
    g.globalAlpha = dense ? 0.52 : 0.62;
    g.fillRect(-size, -size, 2 * size, 2 * size);
    if (!dense) {
      g.rotate(-Math.atan2(q.y - p.y, q.x - p.x));
      g.scale(1.55, 0.052);
      g.fillRect(-size, -size, 2 * size, 2 * size);
    }
  }
  g.restore();
}

export function meanLampColor(b: Uint8Array): readonly number[] {
  let r = 0, g = 0, blue = 0;
  for (let i=0;i<b.length;i+=3) {
    r+=b[i];
    g+=b[i+1];
    blue+=b[i+2];
  }
  const cells = Math.max(1,b.length/3);
  return [r/cells,g/cells,blue/cells];
}

export function lightRig(
  g: Ctx,
  P: Camera,
  v: Venue,
  lamps: Lamp[],
  u: number,
  fog: boolean,
  black: boolean,
  deck: Path2D,
  wall: Path2D,
  sprite?: Ctx,
) {
  const dense = lamps.length > 80;
  const exposure = clamp((36 / Math.max(1, lamps.length)) ** 0.86, 0.075, 1);
  const spots = lamps.map(({ f, p, b:raw, aim }) => {
    const b = raw.length > 3 ? meanLampColor(raw) : raw;
    const peak = Math.max(b[0],b[1],b[2])/255;
    const trace = traceBeam(f, v, aim, peak);
    const { end } = trace;
    const q = P(end.x, end.y, end.depth);
    const clear = trace.iris * Math.sqrt((trace.gate?.area ?? 1) * extraTransmission(aim)) * (f.accessory?.transmission ?? 1);
    const lit = !black && f.enabled && clear > 0 && b[0] + b[1] + b[2] > 2;
    const scale = trace.measured && peak ? 1/peak : 1;
    const color = 'rgb(' + b[0]*scale + ',' + b[1]*scale + ',' + b[2]*scale + ')';
    const lensColor =
      clear === 1 && !trace.measured ? color : 'rgb(' + b[0] * clear + ',' + b[1] * clear + ',' + b[2] * clear + ')';
    return { f, p, q, aim, trace, lit, color, lensColor };
  });
  g.save();
  // Screen keeps the hue of overlapping saturated beams in an 8-bit preview.
  g.globalCompositeOperation = 'screen';
  for (const { p, q, aim, trace, lit, color } of spots) {
    if (!lit) continue;
    if (trace.surface)
      footprint(g, P, v, q, aim, color, trace, trace.surface === 'y' ? deck : wall, exposure);
    if (fog) shaft(g, P, v, p, q, aim, color, trace, u, exposure, dense, sprite);
  }
  g.restore();
  for (const { f, p, q, lensColor, lit } of spots) hardware(g, f, p, q, lensColor, lit, u, dense);
}
