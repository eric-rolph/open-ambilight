import { profiles, type Node3D, type Vec } from './modelTypes';

const rad = Math.PI / 180,
  tau = Math.PI * 2;
export const vec = (x = 0, y = 0, z = 0): Vec => ({ x, y, z });
export function localToWorld(n: Node3D, p: Vec): Vec {
  const a = n.yaw * rad,
    c = Math.cos(a),
    s = Math.sin(a);
  return vec(n.x + p.x * c + p.z * s, n.y + p.y, n.z - p.x * s + p.z * c);
}
export function worldToLocal(n: Node3D, p: Vec): Vec {
  const a = n.yaw * rad,
    c = Math.cos(a),
    s = Math.sin(a);
  return vec((p.x - n.x) * c - (p.z - n.z) * s, p.y - n.y, (p.x - n.x) * s + (p.z - n.z) * c);
}
export function lightDirection(n: Node3D, pan = n.light?.pan ?? 0, tilt = n.light?.tilt ?? 0): Vec {
  const a = (n.yaw + pan) * rad,
    b = tilt * rad;
  return vec(Math.sin(a) * Math.sin(b), -Math.cos(b), Math.cos(a) * Math.sin(b));
}
export function hostEdges(n: Node3D): Record<string, string> {
  switch (n.kind) {
    case 'house':
      return {
        front: 'Front gable',
        eaves: 'Front eaves',
        roof: 'Roof perimeter',
        ridge: 'Ridge',
        left: 'Left eaves',
        right: 'Right eaves',
        rear: 'Rear gable',
        outline: 'Front outline',
      };
    case 'block':
      return { roof: 'Roof perimeter', front: 'Front eaves', outline: 'Front outline', base: 'Foundation' };
    case 'stage':
      return {
        front: 'Apron',
        roof: 'Deck perimeter',
        rear: 'Rear edge',
        left: 'Stage left',
        right: 'Stage right',
      };
    case 'door':
    case 'window':
      return { outline: 'Surround', top: 'Lintel', sill: 'Sill' };
    case 'tree':
      return { spiral: 'Spiral wrap', base: 'Base ring' };
    case 'path':
      return { path: 'Centreline', left: 'Left edge', right: 'Right edge' };
    case 'truss':
      return { rail: 'Main rail', top: 'Upper rail' };
    default:
      return {};
  }
}
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const mix = (a: Vec, b: Vec, t: number) =>
  vec(a.x + t * (b.x - a.x), a.y + t * (b.y - a.y), a.z + t * (b.z - a.z));
export function pathLength(points: readonly Vec[]) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += dist(points[i - 1], points[i]);
  return total;
}
function linearSampler(points: Vec[]) {
  const ends = [0];
  for (let i = 1; i < points.length; i++) ends.push(ends[i - 1] + dist(points[i], points[i - 1]));
  let i = 1;
  return (fraction: number) => {
    if (points.length < 2) return { ...(points[0] ?? vec()) };
    const d = Math.min(1, Math.max(0, fraction)) * ends[ends.length - 1];
    if (d < ends[i - 1]) i = 1;
    while (i < ends.length - 1 && d > ends[i]) i++;
    return mix(points[i - 1], points[i], (d - ends[i - 1]) / (ends[i] - ends[i - 1] || 1));
  };
}
export function pointAt(points: Vec[], fraction: number) {
  return linearSampler(points)(fraction);
}
export function nearestAnchor(points: Vec[], p: Vec) {
  let best = Infinity,
    at = 0,
    run = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      length = dist(a, b);
    if (!length) continue;
    const dot = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y) + (p.z - a.z) * (b.z - a.z);
    const t = Math.min(1, Math.max(0, dot / (length * length)));
    const d = dist(p, mix(a, b, t));
    if (d < best) {
      best = d;
      at = run + t * length;
    }
    run += length;
  }
  return run ? at / run : 0;
}
function spiral(n: Node3D, t: number) {
  const theta = 6.5 * t * tau;
  const taper = 1 - 0.96 * t;
  return localToWorld(
    n,
    vec(
      Math.sin(theta) * taper * n.width * 0.505,
      (t * 0.84 - 0.36) * n.height,
      Math.cos(theta) * taper * n.depth * 0.505,
    ),
  );
}

// Routes are ordered world-space polylines. Closed routes repeat their
// first corner. Sampling excludes the repeated endpoint to avoid a double LED.
export function pathPoints(n: Node3D, edge = Object.keys(hostEdges(n))[0]): Vec[] {
  const w = n.width / 2,
    h = n.height / 2,
    d = n.depth / 2;
  const local = (x: number, y: number, z: number) => localToWorld(n, vec(x, y, z));
  if (n.kind === 'path' && n.points.length) {
    const side = edge === 'left' ? -1 : edge === 'right' ? 1 : 0;
    return n.points.map((p, i) => {
      if (!side) return vec(p.x, p.y + 0.056, p.z);
      const a = n.points[Math.max(0, i - 1)],
        b = n.points[Math.min(n.points.length - 1, i + 1)];
      const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      return vec(
        p.x + (side * 0.69 * (b.z - a.z)) / length,
        p.y + 0.18,
        p.z - (side * 0.69 * (b.x - a.x)) / length,
      );
    });
  }
  if (n.kind === 'tree') {
    if (edge === 'base')
      return Array.from({ length: 41 }, (_, i) =>
        local(w * Math.sin((i * tau) / 40), 0.12 - h, d * Math.cos((i * tau) / 40)),
      );
    return Array.from({ length: 157 }, (_, i) => spiral(n, i / 156));
  }
  if (n.kind === 'truss') {
    const isRail = edge !== 'top';
    return h > w
      ? [local(0, -h, d + (isRail ? 0.21 : 0.06)), local(0, h, d + (isRail ? 0.21 : 0.06))]
      : [
          local(-w, isRail ? -h - 0.21 : h + 0.04, isRail ? 0 : d),
          local(w, isRail ? -h - 0.21 : h + 0.04, isRail ? 0 : d),
        ];
  }
  if (n.kind === 'light') {
    if (n.points.length) return n.points.map((p) => ({ ...p }));
    return baseRoute(n);
  }
  if (n.kind === 'block' && n.points.length) {
    const p = n.points.map((v) => vec(v.x, v.y + (edge === 'base' ? 0.08 : n.height + 0.045), v.z));
    if (edge === 'front' || edge === 'outline') {
      let index = 0;
      for (let i = 1; i < p.length; i++)
        if (p[i].z + p[(i + 1) % p.length].z > p[index].z + p[(index + 1) % p.length].z) index = i;
      const a = p[index],
        b = p[(index + 1) % p.length];
      return edge === 'front' ? [a, b] : [{ ...a, y: a.y - n.height }, a, b, { ...b, y: b.y - n.height }];
    }
    return [...p, { ...p[0] }];
  }
  const roof = n.kind === 'house';
  const x = w + (roof ? 0.21 : 0),
    z = d + (roof ? 0.285 : n.kind === 'stage' ? 0.048 : 0.155);
  const top =
    n.kind === 'stage' ? h - 0.063 : n.kind === 'block' ? h + 0.12 : roof ? h - (0.21 * n.roof) / w : h + 0.016;
  const bottom = -h + 0.09;
  const a = local(-x, top, z),
    b = local(x, top, z),
    c = local(x, top, -z),
    e = local(-x, top, -z);
  const l = local(-x, bottom, z),
    r = local(x, bottom, z);
  const peak = local(0, h + n.roof, z),
    back = local(0, h + n.roof, -z);
  const front = roof ? [a, peak, b] : [a, b],
    rear = roof ? [c, back, e] : [c, e];
  switch (edge) {
    case 'ridge':
      return [local(0, h + n.roof + 0.17, z), local(0, h + n.roof + 0.17, -z)];
    case 'left':
      return [e, a];
    case 'right':
      return [b, c];
    case 'rear':
      return rear;
    case 'base':
      return [l, r, local(x, bottom, -z), local(-x, bottom, -z), l];
    case 'roof':
      return [...front, ...rear, a];
    case 'front':
      return front;
    case 'eaves':
      return [local(-w, h - 0.05, z), local(w, h - 0.05, z)];
    case 'sill':
      return [l, r];
    case 'outline':
      return n.kind === 'window' ? [a, b, r, l, a] : [l, ...front, r];
    default:
      return [a, b];
  }
}

function baseRoute(n: Node3D) {
  const kind = profiles[n.light!.profile].kind,
    w = n.width / 2,
    h = n.height / 2;
  const angle = n.light!.roll * rad,
    c = Math.cos(angle),
    s = Math.sin(angle);
  const at = (x: number, y: number) => localToWorld(n, vec(c * x + s * y, -s * x + c * y, 0));
  if (kind === 'gable') return [at(-w, -h), at(0, h), at(w, -h)];
  if (kind === 'window') return [at(-w, h), at(w, h), at(w, -h), at(-w, -h), at(-w, h)];
  if (kind === 'ring')
    return Array.from({ length: 97 }, (_, i) => at(Math.sin((i * tau) / 96) * w, Math.cos((i * tau) / 96) * h));
  if (kind === 'arch')
    return Array.from({ length: 49 }, (_, i) =>
      at(w * (i / 24 - 1), h * (2 * Math.sin((i * Math.PI) / 48) - 1)),
    );
  if (kind === 'tree') return Array.from({ length: 157 }, (_, i) => spiral(n, i / 156));
  if (kind === 'pathway')
    return Array.from({ length: 25 }, (_, i) => at(w * (i / 12 - 1), -0.9 * h * Math.sin((i * Math.PI) / 24)));
  if (kind === 'moving_head' || kind === 'spot') return [at(0, h), at(0, -h)];
  return [at(-w, 0), at(w, 0)];
}

export function ledPoints(n: Node3D, max = Infinity): Vec[] {
  if (!n.light || max < 1) return [];
  const total = n.light.ledCount,
    count = Math.min(Math.floor(max), total);
  const index = (i: number) =>
    count === 1 ? Math.floor((total - 1) / 2) : Math.round((i * (total - 1)) / (count - 1));
  if (profiles[n.light.profile].kind === 'matrix' && !n.points.length) {
    const columns = Math.min(total, Math.max(1, Math.round(Math.sqrt((total * n.width) / n.height))));
    const rows = Math.ceil(total / columns);
    const roll = n.light.roll * rad,
      c = Math.cos(roll),
      s = Math.sin(roll);
    return Array.from({ length: count }, (_, i) => {
      const j = index(i),
        row = Math.floor(j / columns),
        col = row % 2 ? columns - 1 - (j % columns) : j % columns;
      const x = columns === 1 ? 0 : (col / (columns - 1) - 0.5) * n.width;
      const y = rows === 1 ? 0 : (0.5 - row / (rows - 1)) * n.height;
      return localToWorld(n, vec(c * x + s * y, -s * x + c * y, 0));
    });
  }
  const points = pathPoints(n),
    sample = linearSampler(points);
  const closed = points.length > 2 && dist(points[0], points[points.length - 1]) < 1e-6;
  const icicle = n.light.profile === 'icicle';
  return Array.from({ length: count }, (_, i) => {
    const j = index(i);
    if (icicle) {
      const drop = Math.floor(j / 5),
        drops = Math.ceil(total / 5);
      const point = sample(drops === 1 ? 0.5 : drop / (drops - 1));
      point.y -= (j % 5) * (0.086 + 0.035 * Math.sin(drop * 1.93));
      return point;
    }
    return sample(total === 1 ? 0.5 : j / (closed ? total : total - 1));
  });
}
