/**
 * Multi-surface, curved, shaped, and physically transparent (blow-through)
 * LED wall architecture (ROE Vanish V8T, Eric Prydz HOLO gauze, Subtronics
 * curved wall + circular DJ fascia, Deadmau5 90° V-corner + 3D Cube V3,
 * Excision hexagon + 10 diamond pods, flanking IMAG portrait screens, Justice
 * kinetic LED pod faces).
 */
import type { Venue } from './model';
import type { KineticPose } from './kineticRig';

export const wallShapes = {
  flat: 'Flat rectangle',
  curved: 'Curved arc wall',
  vcorner: '90° V-corner wall',
  hexagon: 'Hexagon centerpiece',
  diamond: 'Diamond pod',
  portal: 'Arched portal',
  cube: '3D LED Cube',
  totem: 'Vertical totem',
} as const;

export type WallShape = keyof typeof wallShapes;

export const wallRoles = {
  program: 'Main program',
  imag: 'IMAG camera',
  fascia: 'DJ / riser fascia',
  accent: 'Scenic pod / totem',
  ambient: 'Canopy / architectural',
} as const;

export type WallFeedRole = keyof typeof wallRoles;

/** Per-cue brightness / reveal mix (0..1) keyed by LED surface feed role. */
export type WallSurfaceMix = Partial<Record<WallFeedRole, number>>;

export function validateWallMix(m: unknown): asserts m is WallSurfaceMix {
  if (!m || typeof m !== 'object' || Array.isArray(m) || Object.getPrototypeOf(m) !== Object.prototype) {
    throw Error('Expected a LED wall mix map keyed by surface role.');
  }
  for (const [k, v] of Object.entries(m as Record<string, unknown>)) {
    if (!Object.hasOwn(wallRoles, k)) throw Error(`Unknown LED wall mix role "${k}".`);
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) {
      throw Error(`Set LED wall mix for "${k}" between 0 and 1.`);
    }
  }
}

export const wallSurfacePatterns = {
  inherit: 'Follow cue colors',
  prism: 'Spectral prism',
  radial: 'Radial portal',
  grid: 'V8T architectural grid',
  horizon: 'Canyon horizon',
  monolith: 'Monolith beams',
  imag: 'IMAG live frame',
  strobeBars: 'Strobe bars',
  fractal: 'Symmetrical fractal',
} as const;

export type WallSurfacePattern = keyof typeof wallSurfacePatterns;

export interface WallSurface {
  id: string;
  name: string;
  shape: WallShape;
  role: WallFeedRole;
  /** Center in venue meters (X right, Y elevation up, Z upstage depth). */
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  depth: number;
  yaw?: number;
  pitch?: number;
  roll?: number;
  /** Arc sweep in degrees for curved walls (-180..+180; positive = concave facing audience). */
  curveDegrees?: number;
  /** Blow-through transparency (0 = solid opaque, 0.5 = ROE Vanish V8T, 0.8 = HOLO gauze). */
  transparency: number;
  /** Emissive brightness multiplier (0.1..3.0, default 1.0). */
  brightness?: number;
  /** Optional kinetic parent SetPiece ID so the screen moves with a hoist pod. */
  parentPieceId?: string;
  pattern?: WallSurfacePattern;
  enabled?: boolean;
}

export const maxWallSurfaces = 64;

const numIn = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const validLabel = (v: unknown) =>
  typeof v === 'string' && !!v.trim() && v.length <= 128 && !/[\x00-\x1f]/.test(v);

export function validateWallSurfaces(surfaces: unknown, venue: Venue): asserts surfaces is WallSurface[] {
  if (!Array.isArray(surfaces) || surfaces.length > maxWallSurfaces) {
    throw Error(`Use up to ${maxWallSurfaces} LED wall surfaces per show.`);
  }
  const ids = new Set<string>();
  for (let i = 0; i < surfaces.length; i++) {
    const s = surfaces[i] as Record<string, unknown>;
    if (
      !s ||
      typeof s !== 'object' ||
      Array.isArray(s) ||
      !validLabel(s.id) ||
      ids.has(s.id as string) ||
      !validLabel(s.name) ||
      typeof s.shape !== 'string' ||
      !Object.hasOwn(wallShapes, s.shape) ||
      typeof s.role !== 'string' ||
      !Object.hasOwn(wallRoles, s.role) ||
      !numIn(s.x, -venue.width, venue.width * 2) ||
      !numIn(s.y, -venue.height, venue.height * 2) ||
      !numIn(s.z, -venue.depth, venue.depth * 2) ||
      !numIn(s.width, 0.1, 200) ||
      !numIn(s.height, 0.1, 100) ||
      !numIn(s.depth, 0.01, 100) ||
      (s.yaw !== undefined && !numIn(s.yaw, -360, 360)) ||
      (s.pitch !== undefined && !numIn(s.pitch, -360, 360)) ||
      (s.roll !== undefined && !numIn(s.roll, -360, 360)) ||
      (s.curveDegrees !== undefined && !numIn(s.curveDegrees, -180, 180)) ||
      !numIn(s.transparency, 0, 0.95) ||
      (s.brightness !== undefined && !numIn(s.brightness, 0, 3)) ||
      (s.parentPieceId !== undefined && !validLabel(s.parentPieceId)) ||
      (s.pattern !== undefined && (typeof s.pattern !== 'string' || !Object.hasOwn(wallSurfacePatterns, s.pattern))) ||
      (s.enabled !== undefined && typeof s.enabled !== 'boolean')
    ) {
      throw Error(`Check LED wall surface ${i + 1} geometry, transparency and ID.`);
    }
    ids.add(s.id as string);
  }
}

export interface SurfaceVertexData {
  /** Interleaved [x, y, z, nx, ny, nz, u, v] in WebGL camera-downward Y coordinates. */
  vertices: Float32Array;
  indices: Uint32Array;
}

type V3 = [number, number, number];

function rotateLocal(x: number, y: number, z: number, yaw: number, pitch: number, roll: number): V3 {
  const rad = Math.PI / 180;
  const sy = Math.sin(yaw * rad), cy = Math.cos(yaw * rad);
  const sx = Math.sin(pitch * rad), cx = Math.cos(pitch * rad);
  const sz = Math.sin(roll * rad), cz = Math.cos(roll * rad);
  const a = cz * x - sz * y;
  const b = sz * x + cz * y;
  const c = sx * b + cx * z;
  return [cy * a + sy * c, cx * b - sx * z, cy * c - sy * a];
}

/**
 * Tessellate a WallSurface into world-space triangles (WebGL downward-Y space)
 * with smooth outward normals and [0..1] UVs. Applies any live kinetic delta.
 */
export function tessellateWallSurface(
  surface: WallSurface,
  venue: Venue,
  delta?: Required<KineticPose>,
  parentOrigin?: [number, number, number],
): SurfaceVertexData {
  const verts: number[] = [];
  const indices: number[] = [];
  const baseYaw = surface.yaw ?? 0;
  const basePitch = surface.pitch ?? 0;
  const baseRoll = surface.roll ?? 0;
  const dYaw = delta?.yaw ?? 0;
  const dPitch = delta?.pitch ?? 0;
  const dRoll = delta?.roll ?? 0;
  const dX = delta?.slideX ?? 0;
  const dY = delta?.liftY ?? 0;
  const dZ = delta?.slideZ ?? 0;
  const w = surface.width, h = surface.height, d = surface.depth;

  const push = (lx: number, ly: number, lz: number, nx: number, ny: number, nz: number, u: number, v: number) => {
    // 1. Apply the surface's own local orientation
    let [rx, ry, rz] = rotateLocal(lx, ly, lz, baseYaw, basePitch, baseRoll);
    let [rnx, rny, rnz] = rotateLocal(nx, ny, nz, baseYaw, basePitch, baseRoll);
    let wx: number, wy: number, wz: number;
    if (parentOrigin && delta) {
      // 2. Rigidly orbit around the parent kinetic SetPiece pivot so attached LED faces stay bolted to moving steel
      const [px, py, pz] = parentOrigin;
      const [ox, oy, oz] = rotateLocal(
        surface.x - px + rx,
        surface.y - py + ry,
        surface.z - pz + rz,
        dYaw,
        dPitch,
        dRoll,
      );
      [rnx, rny, rnz] = rotateLocal(rnx, rny, rnz, dYaw, dPitch, dRoll);
      wx = px + dX + ox;
      wy = py + dY + oy;
      wz = pz + dZ + oz;
    } else {
      if (delta) {
        [rx, ry, rz] = rotateLocal(rx, ry, rz, dYaw, dPitch, dRoll);
        [rnx, rny, rnz] = rotateLocal(rnx, rny, rnz, dYaw, dPitch, dRoll);
      }
      wx = surface.x + dX + rx;
      wy = surface.y + dY + ry;
      wz = surface.z + dZ + rz;
    }
    const idx = verts.length / 8;
    // Convert elevation-up Y to WebGL camera-down Y (venue.height - y)
    verts.push(wx, venue.height - wy, wz, rnx, -rny, rnz, u, v);
    return idx;
  };

  const quad = (
    a: [number, number, number, number, number],
    b: [number, number, number, number, number],
    c: [number, number, number, number, number],
    e: [number, number, number, number, number],
    nx: number,
    ny: number,
    nz: number,
  ) => {
    const i0 = push(a[0], a[1], a[2], nx, ny, nz, a[3], a[4]);
    const i1 = push(b[0], b[1], b[2], nx, ny, nz, b[3], b[4]);
    const i2 = push(c[0], c[1], c[2], nx, ny, nz, c[3], c[4]);
    const i3 = push(e[0], e[1], e[2], nx, ny, nz, e[3], e[4]);
    indices.push(i0, i1, i2, i0, i2, i3);
  };

  switch (surface.shape) {
    case 'curved': {
      const segs = 20;
      const sweep = ((surface.curveDegrees ?? 75) * Math.PI) / 180;
      const absSweep = Math.max(0.08, Math.abs(sweep));
      const radius = w / absSweep;
      const sign = sweep >= 0 ? 1 : -1;
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const theta = (u - 0.5) * sweep;
        const lx = radius * Math.sin(theta) * sign;
        // Concave curves edges forward (-Z) toward audience while center stays at +Z
        const lz = -sign * radius * (1 - Math.cos(theta)) + sign * radius * (1 - Math.cos(sweep * 0.5)) * 0.5;
        const nx = -Math.sin(theta) * sign;
        const nz = -Math.cos(theta);
        push(lx, -h * 0.5, lz, nx, 0, nz, u, 1);
        push(lx, h * 0.5, lz, nx, 0, nz, u, 0);
        if (i < segs) {
          const base = i * 2;
          indices.push(base, base + 1, base + 3, base, base + 3, base + 2);
        }
      }
      break;
    }
    case 'vcorner': {
      // 90° folded twin wall meeting at upstage vertical seam (Deadmau5 Red Rocks Cube V3)
      const wing = w * 0.5;
      const diag = Math.SQRT1_2;
      const halfSpan = wing * diag;
      // Left wing: (-halfSpan, z - halfSpan/2) -> (0, z + halfSpan/2)
      quad(
        [-halfSpan, -h * 0.5, -halfSpan * 0.5, 0, 1],
        [-halfSpan, h * 0.5, -halfSpan * 0.5, 0, 0],
        [0, h * 0.5, halfSpan * 0.5, 0.5, 0],
        [0, -h * 0.5, halfSpan * 0.5, 0.5, 1],
        diag, 0, -diag,
      );
      // Right wing: (0, z + halfSpan/2) -> (+halfSpan, z - halfSpan/2)
      quad(
        [0, -h * 0.5, halfSpan * 0.5, 0.5, 1],
        [0, h * 0.5, halfSpan * 0.5, 0.5, 0],
        [halfSpan, h * 0.5, -halfSpan * 0.5, 1, 0],
        [halfSpan, -h * 0.5, -halfSpan * 0.5, 1, 1],
        -diag, 0, -diag,
      );
      break;
    }
    case 'hexagon':
    case 'diamond':
    case 'portal': {
      const pts: Array<[number, number]> =
        surface.shape === 'diamond'
          ? [[0, 0.5], [0.5, 0], [0, -0.5], [-0.5, 0]]
          : surface.shape === 'hexagon'
            ? [[-0.28, 0.5], [0.28, 0.5], [0.5, 0], [0.28, -0.5], [-0.28, -0.5], [-0.5, 0]]
            : Array.from({ length: 16 }, (_, i) => {
                // Arched portal: flat base + semicircular dome top
                if (i === 0) return [-0.5, -0.5];
                if (i === 15) return [0.5, -0.5];
                const a = Math.PI - ((i - 1) / 13) * Math.PI;
                return [0.5 * Math.cos(a), 0.5 * Math.sin(a)];
              });
      const center = push(0, 0, 0, 0, 0, -1, 0.5, 0.5);
      const ring = pts.map(([px, py]) => push(px * w, py * h, 0, 0, 0, -1, px + 0.5, 0.5 - py));
      for (let i = 0; i < ring.length; i++) {
        indices.push(center, ring[i], ring[(i + 1) % ring.length]);
      }
      break;
    }
    case 'cube': {
      // 3D LED Cube centerpiece (front-left, front-right, and top faces facing audience)
      const hw = w * 0.5, hh = h * 0.5, hd = d * 0.5;
      // Front face
      quad([-hw, -hh, -hd, 0, 1], [-hw, hh, -hd, 0, 0], [hw, hh, -hd, 1, 0], [hw, -hh, -hd, 1, 1], 0, 0, -1);
      // Left face
      quad([-hw, -hh, hd, 0, 1], [-hw, hh, hd, 0, 0], [-hw, hh, -hd, 1, 0], [-hw, -hh, -hd, 1, 1], -1, 0, 0);
      // Right face
      quad([hw, -hh, -hd, 0, 1], [hw, hh, -hd, 0, 0], [hw, hh, hd, 1, 0], [hw, -hh, hd, 1, 1], 1, 0, 0);
      // Top face
      quad([-hw, hh, -hd, 0, 1], [-hw, hh, hd, 0, 0], [hw, hh, hd, 1, 0], [hw, hh, -hd, 1, 1], 0, 1, 0);
      break;
    }
    default: {
      // 'flat' & 'totem'
      const hw = w * 0.5, hh = h * 0.5;
      quad([-hw, -hh, 0, 0, 1], [-hw, hh, 0, 0, 0], [hw, hh, 0, 1, 0], [hw, -hh, 0, 1, 1], 0, 0, -1);
      break;
    }
  }

  return {
    vertices: new Float32Array(verts),
    indices: new Uint32Array(indices),
  };
}
