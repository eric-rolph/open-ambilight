import * as T from 'three';
import type { Node3D, Scene, Vec } from './model';

export const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
export const vector = (p: Vec) => V(p.x, p.y, p.z);
export function overDeck(deck: Node3D, x: number, z: number) {
  const a = (deck.yaw * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  x -= deck.x;
  z -= deck.z;
  return Math.abs(c * x - s * z) < deck.width * 0.5 && Math.abs(s * x + c * z) < deck.depth * 0.5;
}
const tau = Math.PI * 2;
const direction = V(0, 1, 0);
const random = (n: number) => () => (n = (n * 16807) % 2147483647) / 2147483647;
const linear = (hex: number | string) => new T.Color(hex);
const shade = (color: T.Color, k: number) => color.clone().multiplyScalar(k);

export function discard(group: T.Object3D) {
  const geometries = new Set<T.BufferGeometry>(),
    materials = new Set<T.Material>();
  group.traverse((obj) => {
    if (obj instanceof T.InstancedMesh) obj.dispose();
    if (obj instanceof T.Mesh || obj instanceof T.Points || obj instanceof T.Line) {
      geometries.add(obj.geometry);
      for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) materials.add(mat);
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  group.removeFromParent();
  group.clear();
}

type Color = number | string | T.Color;
const transform = new T.Matrix4();
const quat = new T.Quaternion();
const turnZ = V(0, 0, 1);
const cube = new T.BoxGeometry();
const pipe = new T.CylinderGeometry(1, 1, 1, 7);
const disc = new T.CylinderGeometry(1, 1, 1, 16);

// Bake each architectural element into one opaque mesh plus a small unlit mesh.
// No scene graph nodes or draw calls for individual planks, panes or truss chords.
export class Parts {
  private xyz: number[] = [];
  private rgb: number[] = [];
  private readonly temp = V();
  private primitive(template: T.BufferGeometry, color: Color) {
    const c = color instanceof T.Color ? color : linear(color);
    const pos = template.getAttribute('position'),
      index = template.index!;
    for (let i = 0; i < index.count; i++) {
      const v = this.temp.fromBufferAttribute(pos, index.getX(i)).applyMatrix4(transform);
      this.xyz.push(v.x, v.y, v.z);
      this.rgb.push(c.r, c.g, c.b);
    }
  }
  face(a: T.Vector3, b: T.Vector3, c: T.Vector3, color: Color, d?: T.Vector3) {
    const k = color instanceof T.Color ? color : linear(color);
    for (const p of d ? [a, b, c, a, c, d] : [a, b, c]) {
      this.xyz.push(p.x, p.y, p.z);
      this.rgb.push(k.r, k.g, k.b);
    }
  }
  box(x: number, y: number, z: number, w: number, h: number, d: number, c: Color, roll = 0) {
    transform.compose(V(x, y, z), quat.setFromAxisAngle(turnZ, roll), V(w, h, d));
    this.primitive(cube, c);
  }
  tube(a: T.Vector3, b: T.Vector3, r: number, c: Color, round = false) {
    const len = a.distanceTo(b);
    if (len < 0.0001) return;
    transform.compose(
      a.clone().lerp(b, 0.5),
      quat.setFromUnitVectors(direction, b.clone().sub(a).normalize()),
      V(r, len, r),
    );
    this.primitive(round ? disc : pipe, c);
  }
  mesh(unlit = false) {
    if (!this.xyz.length) return null;
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.xyz, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(this.rgb, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const opts = { vertexColors: true, side: T.DoubleSide };
    const result = new T.Mesh(g, unlit ? new T.MeshBasicMaterial(opts) : new T.MeshLambertMaterial(opts));
    result.castShadow = !unlit;
    result.receiveShadow = !unlit;
    return result;
  }
}

function building(n: Node3D, p: Parts, lights: Parts) {
  const w = n.width,
    h = n.height,
    d = n.depth,
    x = w / 2,
    y = h / 2,
    z = d / 2;
  const color = linear(n.color);
  const trim = 0xd2dbec,
    charcoal = 0x232d44;
  const gable = n.kind === 'house' && n.roof > 0.005;
  if (n.kind === 'block' && n.points.length >= 3) {
    // Survey footprints use absolute vertices. Triangulate concave roofs once.
    const points = n.points.map((q) => V(q.x - n.x, q.y - n.y, q.z - n.z));
    const up = V(0, h);
    const roof = points.map((a) => a.clone().add(up));
    for (let i = 0; i < points.length; i++) {
      const j = (i + 1) % points.length;
      p.face(points[i], points[j], roof[j], i % 2 ? color : shade(color, 0.9), roof[i]);
    }
    const outline = points.map((a) => new T.Vector2(a.x, a.z));
    for (const [a, b, c] of T.ShapeUtils.triangulateShape(outline, []))
      p.face(roof[a], roof[b], roof[c], shade(color, 0.7));
    return;
  }
  p.box(0, 0, 0, w, h, d, color);
  const e = Math.min(0.12, h * 0.04, w * 0.05, d * 0.05);
  p.box(0, -y + 1.2 * e, 0, w + e * 0.35, 2.4 * e, d + e * 0.35, shade(color, 0.47));
  p.box(0, y - 0.52 * e, 0, w + e * 0.55, e, d + e * 0.55, trim);
  for (const side of [-1, 1]) {
    p.box(side * (x - 0.5 * e), 0, z + 0.02, e, h, 0.045, trim);
    p.box(side * x, 0, -z, e, h, e, shade(color, 0.7));
  }
  if (!gable) {
    p.box(0, y + 0.055, 0, w + 0.25, 0.11, d + 0.25, charcoal);
    p.box(0, y - 0.008, z + 0.065, w + 0.29, 0.12, 0.105, trim);
    // Slatted timber accent at a corner of a contemporary facade.
    for (let i = 0; i < Math.min(11, Math.floor((w * 0.12) / 0.095)); i++)
      p.box(-x + e * 1.7 + 0.094 * i, 0, z + 0.023, 0.064, h - 0.18, 0.046, i % 2 ? 0x9d6d52 : 0x89654e);
    return;
  }
  // Horizontal board laps and seam shadows, wrapped around each elevation.
  const boards = Math.min(34, Math.round(h / 0.192));
  for (let i = 2; i < boards; i++) {
    const height = -y + (i * h) / boards;
    p.box(0, height, z + 0.008, w, 0.016, 0.022, shade(color, 0.61));
    for (const s of [-1, 1]) p.box(s * (x + 0.006), height, 0, 0.014, 0.014, d, shade(color, 0.59));
  }
  const a = Math.atan2(n.roof, x),
    len = Math.hypot(x, n.roof),
    overhang = Math.min(0.2, 0.04 * w);
  p.box(0, y - 0.05, z + 0.052, w + 2 * overhang, 0.125, 0.112, trim);
  for (const s of [-1, 1]) {
    const v = s * z;
    p.face(V(-x, y, v), V(x, y, v), V(0, y + n.roof, v), shade(color, 0.84));
    const dx = x + overhang;
    const height = y + n.roof - 0.5 * dx * Math.tan(a);
    p.box(
      s * dx * 0.5,
      height,
      0,
      len + overhang / Math.cos(a) + 0.04,
      0.17,
      d + overhang * 2,
      charcoal,
      -s * a,
    );
    p.box(
      s * dx * 0.5,
      height,
      z + overhang,
      len + overhang / Math.cos(a) + 0.045,
      0.163,
      0.069,
      trim,
      -s * a,
    );
    p.box(
      s * dx * 0.5,
      height + 0.104,
      z + overhang,
      len + overhang / Math.cos(a) + 0.09,
      0.047,
      0.095,
      0x35435d,
      -s * a,
    );
    const rows = Math.min(34, Math.ceil(len / 0.26));
    for (let i = 1; i <= rows; i++) {
      const u = i / rows;
      p.box(
        s * dx * u,
        y + n.roof - dx * u * Math.tan(a) + 0.09 / Math.cos(a),
        0,
        0.037,
        0.017,
        d + overhang * 2,
        0x394659,
        -s * a,
      );
    }
    p.box(s * dx, y - overhang * Math.tan(a) - 0.06, 0, 0.09, 0.12, d + 0.33, 0x8e9bb4);
    p.tube(V(s * (x - 0.146), -y + 0.09, z + 0.047), V(s * (x - 0.146), y, z + 0.047), 0.044, 0xa1b1bd);
  }
  p.box(0, y + n.roof + 0.08, 0, 0.166, 0.11, d + 0.48, 0x425064);
  // Gable vent and cap. Vertical seams are cut to the sloped roof profile.
  for (let u = -x + 0.12; u <= x - 0.06; u += Math.max(0.14, w / 54)) {
    const tall = (1 - Math.abs(u) / x) * n.roof;
    p.box(u, y + tall * 0.5, z + 0.011, 0.021, tall, 0.02, shade(color, 0.57));
  }
  if (n.roof > 0.92) {
    const cy = y + n.roof * 0.56;
    p.box(0, cy, z + 0.032, 0.55, 0.43, 0.055, trim);
    for (let i = -2; i < 3; i++) p.box(0, cy + i * 0.065, z + 0.069, 0.43, 0.039, 0.037, 0x46536a);
  }
  if (h > 4.7 && w > 4) {
    const top = y + n.roof + 0.34;
    p.box(-0.46 * x, top - 0.92, -d * 0.2, 0.74, 1.84, 0.63, 0x7e534f);
    p.box(-0.46 * x, top, -d * 0.2, 0.94, 0.11, 0.76, 0x44495a);
    for (let i = 1; i <= 8; i++) p.box(-0.46 * x, top - 0.15 * i, -d * 0.2, 0.756, 0.019, 0.641, 0x9c8178);
  }
}

function opening(n: Node3D, p: Parts, lit: Parts) {
  const w = n.width,
    h = n.height,
    z = n.depth * 0.5,
    door = n.kind === 'door',
    garage = door && w > 2;
  const trim = 0xd0d9e4,
    frame = 0x223044,
    warm = 0xffd39b;
  const e = Math.min(0.085, w * 0.075, h * 0.069);
  p.box(0, 0, 0, w, h, n.depth, frame);
  for (const s of [-1, 1]) {
    p.box(s * (w - e) * 0.5, 0, z + 0.055, e, h, 0.095, trim);
    p.box(0, s * (h - e) * 0.5, z + 0.06, w, e, 0.115, trim);
  }
  if (garage) {
    const cols = Math.max(3, Math.min(8, Math.floor(w / 0.78))),
      rows = 5,
      dx = (w - 2 * e) / cols,
      dy = (h - 2 * e) / rows;
    p.box(0, 0, z + 0.023, w - 2 * e, h - 2 * e, 0.04, 0x515f73);
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < cols; j++) {
        const x = (j + 0.5 - cols * 0.5) * dx,
          y = (i + 0.5 - rows * 0.5) * dy;
        p.box(x, y, z + 0.043, dx - 0.018, dy - 0.021, 0.045, n.color);
        if (i === 3) {
          p.box(x, y, z + 0.072, dx * 0.89, dy * 0.79, 0.024, frame);
          lit.box(x, y, z + 0.089, dx * 0.82, dy * 0.65, 0.015, j % 2 ? 0xc88d61 : 0xd49765);
          p.box(x, y, z + 0.11, 0.025, dy * 0.72, 0.027, frame);
        } else p.box(x, y, z + 0.076, dx * 0.77, dy * 0.54, 0.028, shade(linear(n.color), 0.77));
      }
  } else if (door) {
    p.box(0, 0, z + 0.044, w - 2 * e, h - 2 * e, 0.074, n.color);
    for (const s of [-1, 1])
      p.box(s * w * 0.204, -h * 0.205, z + 0.095, 0.31 * w, 0.36 * h, 0.055, shade(linear(n.color), 0.68));
    p.box(0, h * 0.228, z + 0.093, w * 0.72, h * 0.357, 0.043, frame);
    lit.box(0, h * 0.228, z + 0.12, w * 0.63, h * 0.313, 0.022, warm);
    p.box(0, h * 0.228, z + 0.147, 0.033, h * 0.33, 0.034, frame);
    p.box(0, h * 0.228, z + 0.146, w * 0.65, 0.034, 0.036, frame);
    p.box(0.335 * w, -0.04 * h, z + 0.141, 0.049, 0.185, 0.082, 0xc39250);
    p.box(0, -0.5 * h - 0.021, z + 0.286, w + 0.52, 0.145, 0.76, 0x858796);
    p.box(0, 0.5 * h + 0.037, z + 0.2, w + 0.39, 0.128, 0.56, 0x738596);
  } else {
    const cols = Math.max(2, Math.min(9, Math.round(w / 0.68)));
    const ww = (w - 2 * e) / cols;
    for (let i = 0; i < cols; i++) {
      const x = (i + 0.5 - cols * 0.5) * ww;
      lit.box(x, 0, z + 0.025, ww - 0.03, h - 2 * e, 0.04, i % 3 === 1 ? 0xe1a36c : 0xf9c683);
      p.box(x - 0.5 * ww, 0, z + 0.067, 0.042, h - 2 * e, 0.07, frame);
      for (const s of [-1, 1])
        lit.box(x + s * ww * 0.4, 0, z + 0.049, ww * 0.134, h - 2 * e, 0.015, i % 2 ? 0xbc7954 : 0xd49459);
    }
    p.box(0, 0.07 * h, z + 0.073, w - 1.7 * e, 0.057, 0.069, frame);
    p.box(0, -h * 0.5, z + 0.109, w + 0.16, 0.061, 0.198, trim);
    p.box(0, h * 0.5, z + 0.095, w + 0.13, 0.074, 0.142, trim);
  }
  if (door) {
    for (const s of [-1, 1]) {
      const x = s * (w * 0.5 + 0.19),
        y = h * 0.23;
      p.box(x, y, z + 0.061, 0.152, 0.364, 0.122, frame);
      lit.box(x, y, z + 0.13, 0.108, 0.225, 0.09, warm);
      p.box(x, y + 0.14, z + 0.121, 0.2, 0.073, 0.22, frame);
    }
  }
}

function tree(n: Node3D, p: Parts) {
  const h = n.height,
    bottom = -h * 0.5;
  p.tube(V(0, bottom, 0), V(0, 0.27 * h, 0), Math.min(0.123, n.width * 0.12), 0x493832);
  const rnd = random(67273);
  for (let j = 0; j < 10; j++) {
    const u = j / 10,
      y = bottom + h * (0.114 + 0.84 * u),
      r = (1 - u * 0.86) * 0.51;
    const apex = V(0, Math.min(0.5 * h, y + 0.36 * h), 0);
    const leaf = (i: number) => {
      const phi = (i * tau) / 22 + u * 2;
      const scale = r * (1 - 0.12 * rnd() - (i % 2) * 0.185);
      return V(
        n.width * Math.cos(phi) * scale,
        y + h * (0.055 * (i % 2) - 0.04 * rnd()),
        n.depth * Math.sin(phi) * scale,
      );
    };
    let last = leaf(0),
      first = last;
    for (let i = 1; i <= 22; i++) {
      const next = i === 22 ? first : leaf(i);
      p.face(last, next, apex, shade(linear(n.color), 0.58 + rnd() * 0.71));
      p.face(next, last, V(0, y + 0.056 * h, 0), shade(linear(n.color), 0.36));
      last = next;
    }
  }
}

function truss(n: Node3D, p: Parts) {
  const horizontal = n.width >= n.height;
  const span = horizontal ? n.width : n.height;
  const thickness = horizontal ? n.height : n.width;
  const r = Math.min(0.039, Math.max(0.018, thickness * 0.097));
  const count = Math.min(68, Math.max(1, Math.round(span / Math.max(0.174, thickness * 1.54))));
  const at = (i: number, j: number) => {
    const a = (i === 0 || i === 3 ? -0.5 : 0.5) * thickness,
      b = (j / count - 0.5) * span;
    return V(horizontal ? b : a, horizontal ? a : b, i < 2 ? -n.depth * 0.5 : n.depth * 0.5);
  };
  for (let i = 0; i < 4; i++) {
    p.tube(at(i, 0), at(i, count), r, n.color);
    for (let j = 0; j < count; j++) {
      const k = (i + 1) % 4;
      p.tube(at(i, j + (j % 2)), at(k, j + 1 - (j % 2)), r * 0.54, n.color);
      if (j % 3 === 0) p.tube(at(i, j), at(k, j), r * 0.64, 0x556079);
    }
  }
}

function rock(n: Node3D, p: Parts) {
  const rnd = random(57709),
    count = 22;
  const { height: h, width: w, depth: d } = n;
  const contour = Array.from({ length: count }, (_, i) => {
    const a = (i * tau) / count;
    return V(Math.cos(a) * (0.43 + 0.11 * rnd()), rnd() * 0.19, Math.sin(a) * (0.44 + 0.11 * rnd()));
  });
  let last: T.Vector3[] = [];
  for (let i = 0; i <= 19; i++) {
    const u = i / 19,
      inset = 1 - 0.36 * u * u - 0.02 * (i % 3);
    const contourAt = contour.map((q) =>
      V(
        w * (q.x * (inset - 0.064 * rnd()) + 0.072 * u),
        h * (-0.5 + u * (1 - q.y - 0.21 * q.x)),
        d * (q.z * (inset - 0.077 * rnd()) - 0.12 * u),
      ),
    );
    if (i > 0)
      for (let j = 0; j < count; j++) {
        const k = (j + 1) % count;
        const c = shade(linear(n.color), (i % 4 ? 0.86 : 0.51) * (0.8 + 0.5 * rnd()));
        p.face(last[j], last[k], contourAt[k], c, contourAt[j]);
        if (i === 19) p.face(contourAt[j], contourAt[k], V(0, 0.425 * h, -0.1 * d), c);
      }
    last = contourAt;
  }
}

function walkway(n: Node3D, p: Parts) {
  for (let i = 1; i < n.points.length; i++) {
    const a = vector(n.points[i - 1]).sub(n),
      b = vector(n.points[i]).sub(n);
    const left = b.clone().sub(a).cross(direction).normalize().multiplyScalar(0.59);
    const steps = Math.max(1, Math.min(96, Math.round(a.distanceTo(b) / 0.62)));
    for (let j = 0; j < steps; j++) {
      const u = a.clone().lerp(b, j / steps),
        v = a.clone().lerp(b, (j + 0.975) / steps);
      u.y += 0.014;
      v.y += 0.014;
      p.face(
        u.clone().add(left),
        v.clone().add(left),
        v.clone().sub(left),
        shade(linear(n.color), j % 2 ? 0.87 : 1),
        u.clone().sub(left),
      );
    }
  }
}

// Soft grounding keeps geometry readable at dusk. The same shader also
// provides a small falloff of warm light immediately around the glass.
function falloff(w: number, h: number, warm = false, round = false) {
  const mesh = new T.Mesh(
    new T.PlaneGeometry(w, h),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: warm ? T.AdditiveBlending : T.NormalBlending,
      uniforms: { warm: { value: warm ? 1 : 0 }, roundness: { value: round ? 1 : 0 } },
      vertexShader: `varying vec2 q;
      void main(){q=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 q;
      uniform float warm,roundness;
      void main(){
        float d=mix(sqrt(length(q*q)),length(q),roundness);
        float edge=1.-smoothstep(mix(.46,.22,roundness),.99,d);
        gl_FragColor=mix(vec4(.007,.011,.022,edge*mix(.76,.61,roundness)),vec4(1.,.55,.19,edge*.173),warm);
      }`,
    }),
  );
  mesh.renderOrder = -1;
  mesh.raycast = () => {};
  return mesh;
}

export function solid(n: Node3D) {
  const group = new T.Group(),
    p = new Parts(),
    lit = new Parts();
  group.position.copy(n);
  group.rotation.y = n.points.length ? 0 : (n.yaw * Math.PI) / 180;
  group.userData.id = n.id;
  const { width: w, height: h, depth: d } = n;
  switch (n.kind) {
    case 'house':
    case 'block':
      building(n, p, lit);
      break;
    case 'window':
    case 'door':
      opening(n, p, lit);
      break;
    case 'tree':
      tree(n, p);
      break;
    case 'truss':
      truss(n, p);
      break;
    case 'rock':
      rock(n, p);
      break;
    case 'path':
      walkway(n, p);
      break;
    case 'stage':
      p.box(0, 0, 0, w, h, d, n.color);
      p.box(0, h * 0.5 - 0.021, 0, w + 0.04, 0.047, d + 0.04, 0x4c5363);
      for (let x = -w * 0.5 + 0.5; x < w * 0.5; x += 0.8)
        p.box(x, 0, d * 0.5 + 0.006, 0.027, h, 0.023, 0x101521);
      for (let x = -w * 0.5 + 1.5; x < w * 0.5; x += 1.5)
        p.box(x, h * 0.5 + 0.005, 0, 0.018, 0.006, d, 0x222937);
      break;
    case 'speaker': {
      const count = Math.min(12, Math.max(1, Math.round(h / (w * 0.62))));
      for (let i = 0; i < count; i++) {
        const y = ((i + 0.5 - count * 0.5) * h) / count;
        p.box(0, y, 0, w, (h / count) * 0.94, d, n.color);
        p.box(0, y, d * 0.51, w * 0.887, (h / count) * 0.78, d * 0.041, 0x171d2a);
        p.box(0.35 * w, y, d * 0.54, 0.072 * w, (0.04 * h) / count, 0.022, 0xa4aabb);
      }
    }
  }
  if (
    n.kind === 'house' ||
    n.kind === 'stage' ||
    n.kind === 'tree' ||
    n.kind === 'rock' ||
    (n.kind === 'block' && !n.points.length)
  ) {
    const shadow = falloff((w + 1.48) * 1.2, (d + 1.48) * 1.2, false, n.kind === 'tree');
    shadow.position.set(-0.14, -n.y + 0.001, -0.21);
    shadow.rotation.x = -Math.PI * 0.5;
    shadow.userData.contact = true;
    group.add(shadow);
  }
  if (n.kind === 'door' || n.kind === 'window') {
    const light = falloff(w + 0.96, h + 0.92, true);
    light.position.z = d * 0.5 + 0.018;
    group.add(light);
    if (n.kind === 'door' && w > 2 && n.y - h * 0.5 < 0.4) {
      // Driveway slabs lead to the garage threshold, with narrow expansion gaps.
      const run = Math.min(7, w * 1.14);
      for (let i = 0; i < 5; i++)
        for (const s of [-1, 1])
          p.box(
            s * w * 0.25,
            -n.y - 0.025,
            d * 0.5 + (run * (i + 0.5)) / 5,
            w * 0.5 - 0.025,
            0.084,
            run / 5 - 0.029,
            (i + s + 1) % 2 ? 0x474e61 : 0x424b60,
          );
    }
  }
  const mat = p.mesh(),
    glow = lit.mesh(true);
  if (mat) group.add(mat);
  if (glow) group.add(glow);
  return group;
}

const skyFragment = `
varying vec3 vDir;
uniform float canyon;
float hash(vec2 p) {
  vec3 a=fract(vec3(p.xyx)*vec3(.1031,.11369,.13787));
  a+=dot(a,a.yzx+19.19);
  return fract((a.x+a.y)*a.z);
}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
void main(){
  vec3 d=normalize(vDir);
  float h=max(0.,d.y);
  vec3 horizon=mix(vec3(.21,.159,.271),vec3(.38,.142,.095),canyon);
  vec3 c=mix(horizon,vec3(.023,.045,.125),smoothstep(-.045,.23,h));
  c=mix(c,vec3(.003,.008,.039),smoothstep(.1,.57,h));
  vec2 q=d.xz*17.;
  float clouds=noise(q*.8+d.y*vec2(6,30))*.7+.3*noise(q*1.9+d.y*vec2(8,96));
  c+=smoothstep(.56,.94,clouds)*vec3(.108,.054,.061)*exp(-h*6.);
  vec2 stars=vec2(atan(d.x,d.z),d.y)*215.;
  float point=1.-smoothstep(.02,.18,length(fract(stars)-.5));
  c+=step(.981,hash(floor(stars)))*point*.5*smoothstep(.03,.21,h);
  for(int i=0;i<3;i++){
    float t=float(i);
    float line=(.081-.019*t)*noise(q*.32+t*3.2)+.019*noise(q*2.6+t)+.003*noise(q*22.)-.011*t;
    c=mix(c,vec3(.014,.024,.052)*(.99-.28*t),1.-smoothstep(line-.002,line+.002,d.y));
  }
  gl_FragColor=vec4(c,1.);
  #include <colorspace_fragment>
}`;

const groundFragment = `
varying vec3 vPt;
uniform vec2 site;
uniform float stage;
float stroke(vec2 uv) {
  vec2 width=max(fwidth(uv),vec2(.00001));
  vec2 d=abs(fract(uv-.5)-.5)/width;
  return (1.-min(1.,min(d.x,d.y)))*(1.-smoothstep(.25,.7,max(width.x,width.y)));
}
void main(){
  vec2 p=vPt.xz;
  float dist=length(cameraPosition-vPt)/max(site.x,site.y);
  vec3 c=mix(vec3(.010,.026,.029),vec3(.006,.009,.019),stage);
  c*=.95+.065*sin(.7*p.x+1.2*p.y)+.041*sin(3.5*p.y-1.4*p.x);
  float edge=max(abs(p.x)-.5*site.x,abs(p.y)-.5*site.y);
  float lines=stroke(p)+.85*stroke(p*.2);
  c+=vec3(.011,.016,.023)*lines*(1.-smoothstep(0.,3.,edge));
  c+=vec3(.027,.046,.088)*(1.-smoothstep(0.,.044,abs(edge)));
  c=mix(c,vec3(.008,.013,.028),smoothstep(1.45,4.,dist));
  gl_FragColor=vec4(c,1.);
  #include <colorspace_fragment>
}`;

export function environment(scene: Scene) {
  const group = new T.Group();
  const size = Math.max(scene.width, scene.height, scene.depth, 8);
  const sky = new T.Mesh(
    new T.SphereGeometry(1, 32, 18),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: { canyon: { value: +scene.nodes.some((n) => n.kind === 'rock') } },
      vertexShader: `varying vec3 vDir;
      void main(){vDir=position; vec4 v=projectionMatrix*vec4(mat3(viewMatrix)*position,1.); gl_Position=v.xyww;}`,
      fragmentShader: skyFragment,
    }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = -100;
  const ground = new T.Mesh(
    new T.PlaneGeometry(size * 14, size * 14),
    new T.ShaderMaterial({
      uniforms: {
        site: { value: new T.Vector2(scene.width, scene.depth) },
        stage: { value: +(scene.mode === 'stage') },
      },
      vertexShader: `varying vec3 vPt;
      void main(){vec4 p=modelMatrix*vec4(position,1.);vPt=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}`,
      fragmentShader: groundFragment,
    }),
  );
  ground.rotation.x = -Math.PI * 0.5;
  ground.position.y = -0.013;
  const key = new T.DirectionalLight(0xd8e8ff, 1.35);
  key.position.set(-12, 19, 14);
  const rim = new T.DirectionalLight(0xcbb1ff, 0.72);
  rim.position.set(8, 11, -13);
  const hemi = new T.HemisphereLight(0x99bdf9, 0x716578, 1.02);
  group.add(sky, ground, key, rim, hemi);

  // A line of distant firs gives the site depth without interfering with picks.
  const far = new Parts(),
    rnd = random(501);
  for (let i = 0; i < 460; i++) {
    const a = (i / 460) * tau;
    const r = size * (1.8 + 0.81 * rnd()),
      x = r * Math.sin(a),
      z = r * Math.cos(a);
    const h = size * (0.076 + 0.127 * rnd() + 0.055 * Math.sin(a * 8)),
      w = h * (0.12 + rnd() * 0.17);
    const color = shade(linear(0x19293c), 0.43 + rnd() * 0.61);
    for (let j = 0; j < 5; j++) {
      const l = h * 0.156 * j,
        b = w * (1 - 0.185 * j);
      far.face(V(x - b, l, z), V(x + b, l, z), V(x, l + h * 0.49, z), color);
      far.face(V(x, l, z - b), V(x, l, z + b), V(x, l + h * 0.49, z), color);
    }
  }
  group.add(far.mesh()!);
  return group;
}
