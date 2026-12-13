/** Lens-local framing gate, viewed on the projected surface. Coordinates
 * run right and down. The four blades start at top, right, bottom and left. */
export type BladeValues = [number, number, number, number];
export type Framing = { cuts: BladeValues; angles: BladeValues; rotation: number };
export const framePresets = {
  open: 'Open',
  box: 'Box',
  portrait: 'Portrait',
  letterbox: 'Letterbox',
  diamond: 'Diamond',
  slit: 'Slit',
  trapezoid: 'Trapezoid',
};
export type FramePreset = keyof typeof framePresets;
export const bladeNames = ['Top', 'Right', 'Bottom', 'Left'] as const;
const defaults: Record<FramePreset, Framing> = {
  open: { cuts: [0, 0, 0, 0], angles: [0, 0, 0, 0], rotation: 0 },
  box: { cuts: [0.17, 0.17, 0.17, 0.17], angles: [0, 0, 0, 0], rotation: 0 },
  portrait: { cuts: [0.09, 0.31, 0.09, 0.31], angles: [0, 0, 0, 0], rotation: 0 },
  letterbox: { cuts: [0.32, 0.075, 0.32, 0.075], angles: [0, 0, 0, 0], rotation: 0 },
  diamond: { cuts: [0.18, 0.18, 0.18, 0.18], angles: [0, 0, 0, 0], rotation: 45 },
  slit: { cuts: [0.46, 0.035, 0.46, 0.035], angles: [0, 0, 0, 0], rotation: 0 },
  trapezoid: { cuts: [0.18, 0.245, 0.18, 0.245], angles: [0, -14, 0, 14], rotation: 0 },
};
export function framePreset(name: FramePreset): Framing {
  if (!Object.hasOwn(defaults, name)) throw Error('Choose a framing preset.');
  const { cuts, angles, rotation } = defaults[name];
  return { cuts: [...cuts], angles: [...angles], rotation };
}
export function frameSettings(f?: Framing) {
  const current = frameName(f);
  const key = (Object.keys(framePresets) as FramePreset[]).find((k) => framePresets[k] === current);
  const options: Record<string, string> = { inherit: 'Use fixture framing', ...framePresets };
  if (current === 'Custom') options.custom = 'Custom cut';
  return { key: key ?? (f ? 'custom' : 'inherit'), options };
}
export function chooseFraming(target: { framing?: Framing }, value: string) {
  if (value === 'inherit') delete target.framing;
  else if (value !== 'custom') target.framing = framePreset(value as FramePreset);
}
function values(v: unknown, min: number, max: number): v is BladeValues {
  if (!Array.isArray(v) || v.length !== 4) return false;
  for (let i = 0; i < 4; i++) if (!Number.isFinite(v[i]) || v[i] < min || v[i] > max) return false;
  return true;
}
export function validFraming(v: unknown): v is Framing {
  if (!v || typeof v !== 'object' || Object.getPrototypeOf(v) !== Object.prototype) return false;
  const f = v as Framing;
  return (
    Object.keys(f).length === 3 &&
    Object.hasOwn(f, 'rotation') &&
    Object.hasOwn(f, 'cuts') &&
    Object.hasOwn(f, 'angles') &&
    Number.isFinite(f.rotation) &&
    Math.abs(f.rotation) <= 90 &&
    values(f.cuts, 0, 1) &&
    values(f.angles, -30, 30)
  );
}
export function validateFraming(v: unknown): asserts v is Framing {
  if (!validFraming(v))
    throw Error('Check four cuts from 0–100%, four blade angles within ±30° and frame rotation within ±90°.');
}
export function sameFrame(a: Framing | undefined, b: Framing | undefined) {
  return (
    a === b ||
    !!(
      a &&
      b &&
      a.rotation === b.rotation &&
      a.cuts.every((v, i) => v === b.cuts[i] && a.angles[i] === b.angles[i])
    )
  );
}
export function frameName(f: Framing | undefined) {
  if (!f) return 'Inherit';
  for (const name of Object.keys(defaults) as FramePreset[])
    if (sameFrame(f, defaults[name])) return framePresets[name];
  return 'Custom';
}
export function frameDescription(f: Framing) {
  return (
    frameName(f) +
    ' · ' +
    f.cuts.map((n) => +(n * 100).toFixed(1) + '%').join(' / ') +
    ' · ' +
    f.angles.map((n) => +n.toFixed(1) + '°').join(' / ') +
    ' · ' +
    +f.rotation.toFixed(1) +
    '°'
  );
}
export function blendFraming(a: Framing | undefined, b: Framing | undefined, t: number) {
  if (a === b || t <= 0) return a;
  if (t >= 1) return b;
  const x = a ?? defaults.open,
    y = b ?? defaults.open;
  const v = (u: number, w: number) => u + (w - u) * t;
  const mix = (u: BladeValues, w: BladeValues): BladeValues => [
    v(u[0], w[0]),
    v(u[1], w[1]),
    v(u[2], w[2]),
    v(u[3], w[3]),
  ];
  return { cuts: mix(x.cuts, y.cuts), angles: mix(x.angles, y.angles), rotation: v(x.rotation, y.rotation) };
}
export function framePlanes(f: Framing) {
  return f.cuts.map((cut, i) => {
    const r = ((i * 90 + f.angles[i] + f.rotation) * Math.PI) / 180;
    return { x: Math.sin(r), y: -Math.cos(r), limit: 1 - cut * 2 };
  });
}
type XY = { x: number; y: number };
const circle: XY[] = Array.from({ length: 96 }, (_, i) => ({
  x: Math.cos((i * Math.PI) / 48),
  y: Math.sin((i * Math.PI) / 48),
}));
/** Sutherland–Hodgman clipping of the lens disk, including crossed shutters. */
export function framePolygon(f: Framing): XY[] {
  let points = circle.slice();
  for (const plane of framePlanes(f)) {
    if (plane.limit >= 1) continue;
    if (plane.limit <= -1 || points.length < 3) return [];
    const output: XY[] = [];
    const d = (p: XY) => p.x * plane.x + p.y * plane.y - plane.limit;
    let a = points[points.length - 1],
      da = d(a);
    for (const b of points) {
      const db = d(b);
      if (da <= 0 !== db <= 0) {
        const t = da / (da - db);
        output.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      }
      if (db <= 0) output.push(b);
      a = b;
      da = db;
    }
    points = output;
  }
  return points;
}
export function frameArea(frame: Framing, p = framePolygon(frame)) {
  const a = p.reduce((sum, v, i) => {
    const w = p[(i + 1) % p.length];
    return sum + v.x * w.y - v.y * w.x;
  }, 0);
  return Math.min(1, Math.abs(a) / (96 * Math.sin(Math.PI / 48)));
}
