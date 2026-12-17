import type { Fixture, Venue } from './model';
import { validateKineticConfig, type KineticConfig } from './kineticRig';

// Metres from the front-left deck corner. Y is elevation, Z runs upstage.
export type Point3 = [number, number, number];
export const pieceNames = {
  box: 'Platform',
  panel: 'Wall',
  house: 'House',
  truss: 'Truss',
  arcTruss: 'Arc truss',
  ringTruss: 'Halo ring',
  ladder: 'Torm ladder',
  polyFrame: 'Portal frame',
  cylinder: 'Column',
  stairs: 'Steps',
  mesh: 'Imported mesh',
};
export type SetPiece = {
  id: string;
  name: string;
  kind: keyof typeof pieceNames;
  color: string;
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  depth: number;
  yaw: number;
  pitch: number;
  roll: number;
  fixtureId?: string;
  /** Fixture IDs carried by this venue-relative piece, in hang order. */
  hung?: string[];
  /** Optional automated hoist / kinetic pod choreography (rehearsal simulation). */
  kinetic?: KineticConfig;
  mesh?: { vertices: number[]; indices: number[]; doubleSided?: boolean };
};
export const maxTriangles = 24000;
export const maxPieces = 256;
export function origin(p: SetPiece, venue: Venue, fixtures: Map<string, Fixture>): Point3 | undefined {
  if (p.fixtureId === undefined) return [p.x, p.y, p.z];
  const f = fixtures.get(p.fixtureId);
  if (f) return [p.x + f.x * venue.width, p.y + (1 - f.y) * venue.height, p.z + f.depth * venue.depth];
}

export function createPiece(kind: SetPiece['kind'], venue: Venue): SetPiece {
  const sizes: Record<SetPiece['kind'], Point3> = {
    box: [5, 0.6, 3],
    panel: [4, 3, 0.12],
    house: [7, 5, 5],
    truss: [6, 0.36, 0.36],
    arcTruss: [14, 0.42, 3.2],
    ringTruss: [8, 0.42, 8],
    ladder: [0.6, 4.8, 0.3],
    polyFrame: [5.5, 5.5, 0.25],
    cylinder: [0.5, 3, 0.5],
    stairs: [2, 1.2, 2],
    mesh: [1, 1, 1],
  };
  const [w, h, d] = sizes[kind];
  const scale = Math.min(1, (0.9 * venue.width) / w, (0.9 * venue.height) / h, (0.9 * venue.depth) / d);
  const width = w * scale,
    height = h * scale,
    depth = d * scale;
  return {
    id: crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36),
    kind,
    name: pieceNames[kind],
    x: venue.width / 2,
    y:
      kind === 'truss' || kind === 'arcTruss' || kind === 'ringTruss'
        ? venue.height * 0.8
        : kind === 'ladder' || kind === 'polyFrame'
          ? venue.height * 0.58
          : height / 2,
    z: venue.depth / 2,
    width,
    height,
    depth,
    yaw: 0,
    pitch: 0,
    roll: 0,
    color:
      kind === 'house'
        ? '#b1ab9e'
        : kind === 'truss' || kind === 'arcTruss' || kind === 'ringTruss' || kind === 'ladder'
          ? '#a4afc6'
          : kind === 'polyFrame'
            ? '#d8e3f8'
            : '#777f99',
  };
}

type Emit = (a: Point3, b: Point3, c: Point3, tint: number) => void;

export function stairCount(height: number): number {
  return Math.max(3, Math.min(14, Math.round(height / 0.18)));
}

export function transform(p: SetPiece, center: Point3) {
  const rad = Math.PI / 180;
  const [sy, cy, sx, cx, sz, cz] = [
    Math.sin(p.yaw * rad),
    Math.cos(p.yaw * rad),
    Math.sin(p.pitch * rad),
    Math.cos(p.pitch * rad),
    Math.sin(p.roll * rad),
    Math.cos(p.roll * rad),
  ];
  return (x: number, y: number, z: number): Point3 => {
    const a = cz * x - sz * y,
      b = sz * x + cz * y,
      c = sx * b + cx * z;
    return [center[0] + cy * a + sy * c, center[1] + cx * b - sx * z, center[2] + cy * c - sy * a];
  };
}

// One tessellator for preview, GPU scene and CAD files. Normals use the
// numeric cross product here; the GPU and CAD adapters reverse winding.
export function triangles(p: SetPiece, center: Point3, emit: Emit) {
  const pos = transform(p, center);
  const { width: w, height: h, depth: d } = p;
  if (p.mesh) {
    const { vertices: v, indices: i } = p.mesh;
    const points: Point3[] = [];
    for (let j = 0; j < v.length; j += 3) points.push(pos(w * v[j], h * v[j + 1], d * v[j + 2]));
    for (let j = 0; j < i.length; j += 3) emit(points[i[j]], points[i[j + 1]], points[i[j + 2]], 1);
    return;
  }
  const quad = (a: Point3, b: Point3, c: Point3, d: Point3, k = 1) => {
    emit(a, b, c, k);
    emit(a, c, d, k);
  };
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, k = 1, rz = 0, ry = 0) => {
    const co = Math.cos(rz),
      si = Math.sin(rz),
      ca = Math.cos(ry),
      sa = Math.sin(ry);
    const pt = (i: number, j: number, l: number) => {
      const u = (i * w * co - j * h * si) / 2;
      return pos(
        x + u * ca - (l * d * sa) / 2,
        y + (i * w * si + j * h * co) / 2,
        z + u * sa + (l * d * ca) / 2,
      );
    };
    const a = pt(-1, -1, -1),
      b = pt(1, -1, -1),
      c = pt(1, 1, -1),
      e = pt(-1, 1, -1),
      f = pt(-1, -1, 1),
      g = pt(1, -1, 1),
      i = pt(1, 1, 1),
      j = pt(-1, 1, 1);
    quad(a, e, c, b, k);
    quad(f, g, i, j, k);
    quad(a, b, g, f, k);
    quad(e, j, i, c, k);
    quad(a, f, j, e, k);
    quad(b, c, i, g, k);
  };
  switch (p.kind) {
    case 'truss': {
      const t = Math.min(h, d, w) * 0.13,
        len = w - t,
        dh = h - t,
        dd = d - t;
      const n = Math.max(2, Math.min(16, 2 * Math.round(w / (2 * Math.max(h, d)))));
      const dx = len / n;
      for (const s of [-1, 1]) {
        for (const j of [-1, 1]) box(0, (s * dh) / 2, (j * dd) / 2, w, t, t);
        for (let i = 0; i < n; i++) {
          const x = (i + 0.5) * dx - len / 2,
            sign = i % 2 ? -1 : 1;
          box(x, 0, (s * dd) / 2, Math.hypot(dx, dh), t * 0.52, t * 0.52, 0.8, sign * Math.atan2(dh, dx));
          box(x, (s * dh) / 2, 0, Math.hypot(dx, dd), t * 0.52, t * 0.52, 0.8, 0, -sign * Math.atan2(dd, dx));
        }
        for (const e of [-1, 1]) {
          box((e * len) / 2, 0, (s * dd) / 2, t, h, t);
          box((e * len) / 2, (s * dh) / 2, 0, t, t, d);
        }
      }
      break;
    }
    case 'arcTruss': {
      // Curved overhead touring truss arch (Subtronics / Billy Strings / Brandi Carlile)
      const segs = 12;
      const t = Math.min(h, Math.max(0.18, d * 0.14), w * 0.04) * 0.22;
      const chordH = h * 0.45;
      const pt = (i: number) => {
        const u = i / segs;
        const a = (u - 0.5) * Math.PI;
        return [0.5 * w * Math.sin(a), 0.5 * d * (Math.cos(a) - 0.5)] as const;
      };
      for (let i = 0; i < segs; i++) {
        const [x0, z0] = pt(i);
        const [x1, z1] = pt(i + 1);
        const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        const ry = Math.atan2(z1 - z0, x1 - x0);
        for (const s of [-1, 1]) {
          box(mx, s * chordH, mz, segLen + t * 0.5, t, t, 1, 0, ry);
        }
        box(x0, 0, z0, t * 0.8, h, t * 0.8, 0.85);
      }
      const [xe, ze] = pt(segs);
      box(xe, 0, ze, t * 0.8, h, t * 0.8, 0.85);
      break;
    }
    case 'ringTruss': {
      // 360° suspended circular Halo / UFO truss (Tame Impala / Coachella Quasar)
      const segs = 18;
      const t = Math.max(0.03, Math.min(h * 0.26, Math.min(w, d) * 0.04));
      const rx = w * 0.5, rz = d * 0.5;
      for (let i = 0; i < segs; i++) {
        const a0 = (i * Math.PI * 2) / segs;
        const a1 = ((i + 1) * Math.PI * 2) / segs;
        const x0 = rx * Math.cos(a0), z0 = rz * Math.sin(a0);
        const x1 = rx * Math.cos(a1), z1 = rz * Math.sin(a1);
        const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        const ry = Math.atan2(z1 - z0, x1 - x0);
        for (const s of [-1, 1]) {
          box(mx, s * h * 0.42, mz, segLen + t * 0.4, t, t, 1, 0, ry);
        }
        box(x0, 0, z0, t * 0.75, h * 0.9, t * 0.75, 0.82);
      }
      break;
    }
    case 'ladder': {
      // Vertical hanging chandelier / torm dropper truss (Excision / Red Rocks towers)
      const t = Math.max(0.025, Math.min(w, d) * 0.14);
      for (const s of [-1, 1]) {
        box(s * (w * 0.5 - t * 0.5), 0, 0, t, h, t, 1);
      }
      const rungs = Math.max(3, Math.min(10, Math.round(h / 0.75)));
      for (let i = 0; i < rungs; i++) {
        const y = -h * 0.5 + (h * i) / (rungs - 1);
        box(0, y, 0, w, t * 0.85, t * 0.85, 0.88);
      }
      break;
    }
    case 'polyFrame': {
      // Sculptural hexagonal portal frame (ODESZA / Excision / Khruangbin / Dom Dolla)
      const sides = 6;
      const t = Math.max(0.04, Math.min(w, h) * 0.045);
      const rx = w * 0.5, ry = h * 0.5;
      for (let i = 0; i < sides; i++) {
        const a0 = (i * Math.PI * 2) / sides;
        const a1 = ((i + 1) * Math.PI * 2) / sides;
        const x0 = rx * Math.cos(a0), y0 = ry * Math.sin(a0);
        const x1 = rx * Math.cos(a1), y1 = ry * Math.sin(a1);
        const len = Math.hypot(x1 - x0, y1 - y0);
        box((x0 + x1) * 0.5, (y0 + y1) * 0.5, 0, len + t * 0.4, t, Math.max(t, d), 1, Math.atan2(y1 - y0, x1 - x0));
      }
      break;
    }
    case 'house': {
      const eave = 0.16 * h;
      const t = 0.018 * Math.min(h, w, d);
      box(0, -0.17 * h, t * 0.65, w, 0.66 * h, d - t * 1.3);
      const roof = (z: number) => [pos(-w / 2, eave, z), pos(0, h / 2, z), pos(w / 2, eave, z)];
      const [a, b, c] = roof(-d / 2),
        [u, v, q] = roof(d / 2);
      emit(a, b, c, 0.87);
      emit(q, v, u, 0.87);
      quad(a, u, v, b, 0.52);
      quad(b, v, q, c, 0.52);
      box(0, -0.285 * h, -d / 2 + t, 0.15 * w, 0.43 * h, t, 0.36);
      for (const s of [-1, 1]) {
        box(s * 0.29 * w, -0.16 * h, -d / 2 + t, 0.21 * w, 0.245 * h, t, 0.38);
        box(s * 0.29 * w, -0.16 * h, -d / 2 + t / 2, 0.012 * w, 0.245 * h, t, 1);
        box(s * 0.29 * w, -0.16 * h, -d / 2 + t / 2, 0.21 * w, 0.012 * h, t, 1);
      }
      break;
    }
    case 'stairs': {
      const count = stairCount(h);
      for (let i = 1; i <= count; i++) {
        const rise = (h * i) / count;
        box(0, (rise - h) / 2, d * ((i - 0.5) / count - 0.5), w, rise, d / count, i % 2 ? 0.9 : 1);
      }
      break;
    }
    case 'cylinder': {
      const ring = (i: number, y: number) =>
        pos((w / 2) * Math.cos((i * Math.PI) / 16), y, (d / 2) * Math.sin((i * Math.PI) / 16));
      for (let i = 0; i < 32; i++) {
        const a = ring(i, -h / 2),
          b = ring(i, h / 2),
          c = ring(i + 1, h / 2),
          e = ring(i + 1, -h / 2);
        quad(a, b, c, e);
        emit(pos(0, h / 2, 0), c, b, 1);
        emit(pos(0, -h / 2, 0), a, e, 1);
      }
      break;
    }
    default:
      box(0, 0, 0, w, h, d);
  }
}

const validText = (s: unknown, n: number) =>
  typeof s === 'string' && s.length <= n && s.trim() && !/[\x00-\x1f\x7f]/.test(s);
export function fitPiece(p: SetPiece, venue: Venue): SetPiece {
  const min = [Infinity, Infinity, Infinity],
    max = min.map((n) => -n);
  triangles(p, [0, 0, 0], (a, b, c) => {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], a[i], b[i], c[i]);
      max[i] = Math.max(max[i], a[i], b[i], c[i]);
    }
  });
  const s = Math.min(
    1,
    ...[venue.width, venue.height, venue.depth].map((d, i) => (0.9 * d) / Math.max(0.001, max[i] - min[i])),
  );
  const q = {
    ...p,
    x: (venue.width - (max[0] + min[0]) * s) / 2,
    y: -min[1] * s,
    z: (venue.depth - (max[2] + min[2]) * s) / 2,
    width: Math.max(0.001, p.width * s),
    height: Math.max(0.001, p.height * s),
    depth: Math.max(0.001, p.depth * s),
  };
  delete q.fixtureId;
  return q;
}
const range = (x: number, min: number, max: number) => Number.isFinite(x) && x >= min && x <= max;
export function validateSet(pieces: SetPiece[], venue: Venue): void {
  if (!Array.isArray(pieces) || pieces.length > maxPieces)
    throw Error(`Use at most ${maxPieces} set pieces.`);
  const seen = new Set<string>();
  const hung = new Set<string>();
  let count = 0,
    vertices = 0;
  for (const p of pieces) {
    if (
      !p ||
      !validText(p.id, 128) ||
      seen.has(p.id) ||
      !validText(p.name, 128) ||
      typeof p.kind !== 'string' ||
      !Object.hasOwn(pieceNames, p.kind) ||
      typeof p.color !== 'string' ||
      !/^#[\da-f]{6}$/i.test(p.color) ||
      (p.fixtureId !== undefined && !validText(p.fixtureId, 128))
    )
      throw Error('Check set piece names, colors and unique IDs.');
    seen.add(p.id);
    if (p.kinetic !== undefined) {
      if (p.fixtureId !== undefined) throw Error('A fixture-relative piece cannot run kinetic automation.');
      validateKineticConfig(p.kinetic);
    }
    if (p.hung !== undefined) {
      if (p.fixtureId !== undefined) throw Error('A fixture-relative piece cannot carry fixtures.');
      if (!Array.isArray(p.hung) || !p.hung.length || p.hung.length + hung.size > 8192)
        throw Error('Use a nonempty list of up to 8,192 hanging fixtures across the set.');
      for (const id of p.hung) {
        if (!validText(id, 128) || hung.has(id))
          throw Error('Use each hanging fixture ID only once across the set.');
        hung.add(id);
      }
    }
    if (
      ![p.x, p.y, p.z].every(
        (x, i) => Math.abs(x) <= 1000 + [venue.width, venue.height, venue.depth][i] && Number.isFinite(x),
      ) ||
      ![p.width, p.height, p.depth].every((x) => range(x, 0.001, 1000)) ||
      ![p.yaw, p.pitch, p.roll].every((x) => range(x, -360, 360))
    )
      throw Error('Check position, dimensions (0.001–1,000 m) and angles (±360°) for ' + p.name + '.');
    if (p.kind === 'mesh') {
      const v = p.mesh?.vertices,
        i = p.mesh?.indices;
      if (
        (p.mesh?.doubleSided !== undefined && typeof p.mesh.doubleSided !== 'boolean') ||
        !Array.isArray(v) ||
        !Array.isArray(i) ||
        v.length < 9 ||
        v.length % 3 ||
        i.length < 3 ||
        i.length % 3 ||
        (vertices += v.length / 3) > maxTriangles * 3 ||
        (count += i.length / 3) > maxTriangles ||
        !v.every((x) => range(x, -0.500001, 0.500001)) ||
        !i.every((x) => Number.isInteger(x) && x >= 0 && x < v.length / 3)
      )
        throw Error('Invalid mesh or geometry exceeds 24,000 triangles.');
    } else {
      if (p.mesh !== undefined) throw Error('Only an imported mesh can carry custom vertices.');
      triangles(p, [0, 0, 0], () => {
        count++;
      });
    }
    if (count > maxTriangles) throw Error('Reduce the set to 24,000 triangles.');
  }
}
