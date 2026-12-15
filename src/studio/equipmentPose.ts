import type { EquipmentBody, Hinge, Vector3 as V } from './equipment';
import type { Fixture, Venue } from './model';
import { rollBasis } from './mvr';

export const unit = (a: V): V => {
  const r = Math.hypot(...a) || 1;
  return [a[0] / r, a[1] / r, a[2] / r];
};
export const cross = (a: V, b: V): V => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const normalTo = (v: V) => unit(cross(Math.abs(v[1]) < 0.94 ? [0, -1, 0] : [0, 0, 1], v));
export const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export type Joint = 'fixed' | 'pan' | 'tilt';
/** Three rows of the affine transform. The fourth column is translation. */
export const rest = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
export function place(m: number[], v: V, point = 1): V {
  const [x, y, z] = v;
  return [
    m[0] * x + m[1] * y + m[2] * z + point * m[3],
    m[4] * x + m[5] * y + m[6] * z + point * m[7],
    m[8] * x + m[9] * y + m[10] * z + point * m[11],
  ];
}
function hinge(m: number[], h: Hinge | undefined, degrees: number) {
  if (!h || !degrees) return m;
  const [x, y, z] = h.axis;
  const r = (degrees * Math.PI) / 180,
    c = Math.cos(r),
    s = Math.sin(r),
    t = 1 - c;
  const out = m.slice(),
    o = h.origin;
  for (let k = 0; k < 12; k += 4) {
    const u = m[k],
      v = m[k + 1],
      w = m[k + 2];
    const along = t * (u * x + v * y + w * z);
    out[k] = u * c + along * x + s * (v * z - w * y);
    out[k + 1] = v * c + along * y + s * (w * x - u * z);
    out[k + 2] = w * c + along * z + s * (u * y - v * x);
    out[k + 3] += (u - out[k]) * o[0] + (v - out[k + 1]) * o[1] + (w - out[k + 2]) * o[2];
  }
  return out;
}
export type BodyPose = Record<Joint, number[]>;
export function articulate(body: EquipmentBody, pan: number, tilt: number, base = rest): BodyPose {
  const yoke = hinge(base, body.pan, pan);
  return { fixed: base, pan: yoke, tilt: hinge(yoke, body.tilt, tilt) };
}
export function fixtureFrame(f: Fixture, v: Venue) {
  const [a, b, c, d, e, g, h, i, j] = rollBasis(f.rotation, f.mvr?.basis);
  // MVR U,V,W columns, Z-up in metres -> Studio X, down, depth.
  return [a, d, h, f.x * v.width, -c, -g, -j, f.y * v.height, b, e, i, f.depth * v.depth];
}
const pt = ([x, y, depth]: V) => ({ x, y, depth });
/** Studio's signed tilt is positive towards the audience, opposite a
 * right-handed GDTF X rotation. The same matrices feed the housing shader. */
export function stageOptics(body: EquipmentBody, pose: BodyPose) {
  const lamp = body.beams.find((b) => !b.glow);
  if (!lamp) return;
  const matrix = pose[lamp.joint],
    dir = lamp.direction;
  const ray = unit(place(matrix, dir, 0));
  // A floor mount reflects the vertical axis. Transform the local up vector
  // too, so gobos and shutters retain their orientation on either mount.
  const axis = lamp.joint === 'tilt' && body.tilt?.axis;
  const side = axis && Math.abs(dot(dir, axis)) < 0.999 ? unit(cross(cross(dir, axis), dir)) : normalTo(dir);
  const tangent = place(matrix, side, 0);
  const normal = unit(cross(ray, tangent));
  const right = unit(cross(normal, ray));
  const up = dot(normal, place(matrix, cross(dir, side), 0)) < 0 ? cross(right, ray) : normal;
  return {
    ray: pt(ray),
    right: pt(right),
    up: pt(up),
    origin: place(matrix, lamp.origin),
    radius: lamp.radius * Math.hypot(...tangent),
    angle: lamp.angle,
  };
}
export function extents(body: EquipmentBody, pose: BodyPose) {
  const min: V = [Infinity, Infinity, Infinity],
    max: V = [-Infinity, -Infinity, -Infinity];
  const include = (p: V, r = 0) => {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p[k] - r);
      max[k] = Math.max(max[k], p[k] + r);
    }
  };
  for (const p of body.parts) {
    const m = pose[p.joint];
    for (let i = 0; i < p.vertices.length; i += 3)
      include(place(m, [p.vertices[i], p.vertices[i + 1], p.vertices[i + 2]]));
  }
  for (const b of body.beams) {
    const m = pose[b.joint],
      point = place(m, b.origin),
      a = normalTo(b.direction),
      t = cross(a, b.direction);
    const u = place(m, a, 0),
      w = place(m, t, 0);
    for (let k = 0; k < 3; k++) {
      const r = b.radius * Math.hypot(u[k], w[k]);
      min[k] = Math.min(min[k], point[k] - r);
      max[k] = Math.max(max[k], point[k] + r);
    }
  }
  const size = min.map((x, j) => max[j] - x) as V;
  return { min, max, size, center: min.map((x, j) => (x + max[j]) / 2) as V, span: Math.max(0.01, ...size) };
}
