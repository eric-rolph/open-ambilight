import type { Show } from '../model';
import { rockFace } from '../sandstone';
import { origin, triangles } from '../scenic';

type V = [number, number, number];
const tau = Math.PI * 2;
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V, t: number): V => [a[0] * t, a[1] * t, a[2] * t];
const cross = (a: V, b: V): V => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: V): V => mul(a, 1 / (Math.hypot(...a) || 1));
const rgb = (hex: number): V => [(hex >> 16) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const mix = (a: V, b: V, t: number): V => add(mul(a, 1 - t), mul(b, t));
const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const enum Surface {
  Deck = 1,
  Rock,
  Hardware,
  Drape,
  People,
  Booth,
  Screen,
}
const dark = rgb(0x191b24),
  steel = rgb(0x30333e),
  edge = rgb(0x4a4c57);
const down: V = [0, 1, 0],
  across: V = [1, 0, 0],
  rear: V = [0, 0, 1];

class Mesh {
  // Write directly into uploadable storage to bound peak heap use during
  // large venue changes. Grow only if a custom rig exhausts this capacity.
  data = new Float32Array(10240);
  count = 0;
  indices: number[] = [];
  push(p: V, n: V, c: V, m: Surface) {
    const i = this.count++;
    const off = i * 10;
    if (off + 10 > this.data.length) {
      const more = new Float32Array(this.data.length * 2);
      more.set(this.data);
      this.data = more;
    }
    const data = this.data;
    for (let j = 0; j < 3; j++) {
      data[off + j] = p[j];
      data[off + 3 + j] = n[j];
      data[off + 6 + j] = clamp(c[j]);
    }
    data[off + 9] = m;
    return i;
  }
  face(a: V, b: V, c: V, d: V, color: V, m: Surface) {
    const n = unit(cross(sub(b, a), sub(d, a)));
    const i = this.push(a, n, color, m);
    this.push(b, n, color, m);
    this.push(c, n, color, m);
    this.push(d, n, color, m);
    this.indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  facet(a: V, b: V, c: V, color: V, material: Surface = Surface.Rock) {
    const n = unit(cross(sub(b, a), sub(c, a)));
    const i = this.push(a, n, color, material);
    this.push(b, n, color, material);
    this.push(c, n, color, material);
    this.indices.push(i, i + 1, i + 2);
  }
  box(center: V, size: V, color: V, m: Surface = Surface.Hardware, angle = 0) {
    const cs = Math.cos(angle),
      sn = Math.sin(angle);
    const at = (x: number, y: number, z: number): V =>
      add(center, [
        (size[0] * x) / 2,
        (cs * size[1] * y - sn * size[2] * z) / 2,
        (sn * size[1] * y + cs * size[2] * z) / 2,
      ]);
    const a = at(-1, -1, -1),
      b = at(1, -1, -1),
      c = at(1, 1, -1),
      d = at(-1, 1, -1);
    const e = at(-1, -1, 1),
      f = at(1, -1, 1),
      g = at(1, 1, 1),
      h = at(-1, 1, 1);
    this.face(a, d, c, b, color, m);
    this.face(e, f, g, h, color, m);
    this.face(a, b, f, e, color, m);
    this.face(d, h, g, c, color, m);
    this.face(a, e, h, d, color, m);
    this.face(b, c, g, f, color, m);
  }
  // Shared rings and radial normals avoid visible seams along narrow pipes.
  rod(a: V, b: V, r: number, c: V, m: Surface = Surface.Hardware, sides = 5, r2 = r) {
    const axis = unit(sub(b, a));
    const x = unit(cross(axis, Math.abs(axis[1]) < 0.9 ? down : across)),
      y = cross(axis, x);
    const i = this.count;
    for (let j = 0; j < sides; j++) {
      const angle = (tau * j) / sides;
      const n = add(mul(x, Math.cos(angle)), mul(y, Math.sin(angle)));
      this.push(add(a, mul(n, r)), n, c, m);
      this.push(add(b, mul(n, r2)), n, c, m);
      const u = i + j * 2,
        v = i + ((j + 1) % sides) * 2;
      this.indices.push(u, v, v + 1, u, v + 1, u + 1);
    }
  }
}

function deck(mesh: Mesh, w: number, h: number, d: number, scenic: boolean) {
  mesh.face([0, h, 0], [w, h, 0], [w, h, d], [0, h, d], rgb(0x242834), Surface.Deck);
  if (!scenic) return;
  // Black pit below the touring deck, extending underneath the spectators.
  const scale = Math.min(h, w * 0.55, d * 1.3);
  const pit = h + 0.185 * scale;
  mesh.face(
    [-0.65 * w, pit, -d],
    [1.65 * w, pit, -d],
    [1.65 * w, pit, 1.35 * d],
    [-0.65 * w, pit, 1.35 * d],
    rgb(0x080a10),
    Surface.Hardware,
  );
  mesh.box([0.5 * w, h + 0.118 * scale, -0.042 * d], [1.13 * w, 0.134 * scale, 0.012 * d], rgb(0x0a0b11));
  mesh.box([w / 2, 1.036 * h, d / 2], [w, 0.071 * h, d], dark);
  mesh.box([w / 2, 1.007 * h, -0.003 * d], [w, 0.012 * h, 0.007 * d], steel);
  for (let i = 1; i < 20; i++)
    mesh.box([(w * i) / 20, 1.041 * h, -0.002 * d], [0.003 * h, 0.059 * h, 0.004 * d], steel);
}

function drape(mesh: Mesh, w: number, h: number, d: number) {
  const cloth = rgb(0x101019);
  const at = (i: number, y: number): V => [
    w * (0.014 + (0.972 * i) / 252),
    y * h,
    d * (1.018 + 0.007 * Math.sin(i * 0.88) + 0.003 * Math.sin(i * 0.29 + y * 0.3)),
  ];
  for (let i = 0; i < 252; i++)
    mesh.face(at(i, 0.014), at(i, 1.06), at(i + 1, 1.06), at(i + 1, 0.014), cloth, Surface.Drape);
  // Canopy above the lower chord and a continuous proscenium valance.
  mesh.box([0.5 * w, 0.009 * h, 0.67 * d], [0.97 * w, 0.013 * h, 0.72 * d], cloth);
  mesh.box([0.5 * w, 0.032 * h, 0.999 * d], [0.973 * w, 0.054 * h, 0.02 * d], cloth, Surface.Drape);
}

// Coherent gradients in the bedding plane keep the strata aligned across
// adjacent triangles. Seeded jitter breaks up the silhouette without flicker.
function noise(x: number, y: number) {
  const hash = (a: number, b: number) => {
    let k = Math.imul(a, 1597334677) ^ Math.imul(b, 3812015801);
    k = Math.imul(k ^ (k >>> 16), 2246822519);
    return ((k ^ (k >>> 13)) >>> 0) / 4294967296;
  };
  const u = Math.floor(x),
    v = Math.floor(y);
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const a = smooth(x - u),
    b = smooth(y - v);
  return lerp(lerp(hash(u, v), hash(u + 1, v), a), lerp(hash(u, v + 1), hash(u + 1, v + 1), a), b);
}

function canyon(mesh: Mesh, w: number, h: number, d: number) {
  const rand = random(120179);
  const cols = 280,
    rows = 38;
  const start = mesh.count;
  const normals: V[] = [],
    points: V[] = [];
  const oxide = rgb(0xb76947),
    rust = rgb(0x74322b);
  const step = 2.2 / cols;
  for (let i = 0; i <= cols; i++) {
    const x = -0.6 + (i + (i && i < cols ? (rand() - 0.5) * 0.43 : 0)) * step;
    const crest = rockFace(x) + 0.036 * (rand() - 0.5);
    for (let j = 0; j <= rows; j++) {
      const t = (j + (j && j < rows ? (rand() - 0.5) * 0.48 : 0)) / rows;
      const y = lerp(crest, 1.17, t);
      const a = x + (rand() - 0.5) * step * 0.057;
      const side = a < 0.5 ? -1 : 1;
      const u = 2.55 * (a - 0.5);
      const softness = noise(4 * u, 3 * y);
      const warp = noise(11 * u, 8 * y);
      const bedding = u + 0.25 * side * y + 0.065 * softness + 0.018 * warp;
      const fault = noise(bedding * 12, 2.2 * y);
      const split = clamp((0.39 - fault) * 4.1);
      const sediment = noise(4 * bedding, 29 * y + 5 * u * side + 1.8 * warp);
      const ridge = noise(17 * bedding, 6 * y);
      const grit = noise(61 * u, 33 * y);
      const wing = clamp((Math.abs(a - 0.5) - 0.46) * 3.8);
      const z =
        1.043 +
        0.046 * (1 - t) ** 3 +
        0.054 * split +
        0.039 * ridge +
        0.018 * warp +
        0.01 * grit +
        0.009 * sediment -
        0.34 * wing * wing +
        0.071 * clamp(1 - Math.abs(u));
      const p: V = [a * w, y * h, d * z];
      const tint = mix(rust, oxide, 0.43 * sediment + 0.35 * softness + 0.22 * grit);
      const color = mul(tint, (0.96 + 0.18 * grit - 0.29 * split - 0.23 * t * t) * (0.82 + 0.32 * ridge));
      mesh.push(p, [0, 0, 0], color, Surface.Rock);
      normals.push([0, 0, 0]);
      points.push(p);
    }
  }
  function tri(a: number, b: number, c: number) {
    const n = unit(cross(sub(points[b], points[a]), sub(points[c], points[a])));
    for (const i of [a, b, c]) normals[i] = add(normals[i], n);
    mesh.indices.push(start + a, start + b, start + c);
  }
  const at = (x: number, y: number) => x * (rows + 1) + y;
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const a = at(i, j),
        b = a + 1,
        c = at(i + 1, j + 1),
        e = c - 1;
      if (rand() < 0.5) {
        tri(a, b, c);
        tri(a, c, e);
      } else {
        tri(a, b, e);
        tri(e, b, c);
      }
    }
  for (let i = 0; i < points.length; i++) {
    const n = unit(normals[i]);
    const k = 10 * (i + start) + 3;
    mesh.data[k] = n[0];
    mesh.data[k + 1] = n[1];
    mesh.data[k + 2] = n[2];
  }
  // Roll the crest back into the plateau, exposing a sun-weathered cap when
  // orbiting above the stage. Continue the rear wall below the apron.
  for (let i = 0; i < cols; i++) {
    let a = points[at(i, 0)],
      b = points[at(i + 1, 0)];
    for (const offset of [
      [0, 0.028 * h, 0.04 * d],
      [0, 0.17 * h, 0.17 * d],
    ] as V[]) {
      const e = add(a, offset),
        f = add(b, offset);
      mesh.face(a, b, f, e, oxide, Surface.Rock);
      a = e;
      b = f;
    }
    mesh.face(a, b, [b[0], 1.18 * h, 1.52 * d], [a[0], 1.18 * h, 1.52 * d], rust, Surface.Rock);
  }
  outcrops(mesh, w, h, d, rand);
}

// Overlapping strata dip into the basin. Each slab has an independently
// fractured crown, a wider foot, and a nearly planar weathered front.
function outcrops(mesh: Mesh, w: number, h: number, d: number, rand: () => number) {
  const plan = [
    [-0.98, -0.38],
    [-0.72, -0.85],
    [-0.22, -1],
    [0.51, -0.9],
    [0.87, -0.69],
    [0.98, 0.34],
    [0.59, 0.99],
    [-0.66, 0.94],
    [-1, 0.34],
  ];
  const tiers = [0, 0.035, 0.08, 0.22, 0.41, 0.437, 0.52, 0.73, 0.82, 1];
  for (const sign of [-1, 1])
    for (let i = 0; i < 16; i++) {
      const x = 0.5 + sign * (0.692 - (i + 0.3 * rand()) * 0.033);
      const fall = rockFace(x) + 0.015 + 0.114 * rand();
      const radius = 0.022 + 0.031 * rand();
      const incline = 0.026 + 0.096 * rand();
      const base = 1.05 + 0.076 * rand() - 0.293 * clamp((Math.abs(x - 0.5) - 0.49) * 4);
      const thick = 0.067 + 0.051 * rand();
      const color = mix(rgb(0x7e382b), rgb(0xb46747), rand());
      const bend = rand() - 0.5;
      const marks: V[] = [];
      for (let j = 0; j < plan.length; j++) {
        const u = plan[j][0],
          v = plan[j][1];
        marks.push([u + rand() * 0.089, v + rand() * 0.12, 0.047 * rand() + 0.035 * bend * u]);
      }
      let prev: V[] = [],
        current: V[] = [];
      for (let k = 0; k < tiers.length; k++) {
        const t = tiers[k];
        const y = lerp(fall, 1.19, t);
        const center = x - sign * incline * (y - fall);
        const bulge = 0.61 + 0.43 * clamp(t * 9) + 0.091 * rand() + t * 0.077;
        // Recess the centre bay behind the upstage video wall.
        const offset =
          base - 0.009 * rand() + bend * 0.095 * t + 0.075 * clamp((0.406 - Math.abs(center - 0.5)) * 12);
        for (let j = 0; j < marks.length; j++) {
          const u = marks[j][0],
            v = marks[j][1],
            cut = marks[j][2];
          current[j] = [
            w * (center + radius * (u * bulge + (rand() - 0.5) * 0.086)),
            h * (y + cut * (1 - t) + 0.036 * Math.max(0, v) * (1 - t)),
            d * (offset + thick * (v * bulge + u * 0.4 * bend + (rand() - 0.5) * 0.142)),
          ];
        }
        for (let j = 0; j < plan.length; j++) {
          const next = (j + 1) % plan.length;
          if (k === 0)
            mesh.facet(
              current[j],
              current[next],
              [center * w, (y - 0.019) * h, offset * d],
              mul(color, 1.09),
            );
          else {
            const tint = mul(color, (0.93 + 0.11 * rand() - 0.26 * t * t) * (k === 5 ? 0.79 : 1));
            mesh.facet(prev[j], current[j], current[next], tint);
            mesh.facet(prev[j], current[next], prev[next], tint);
          }
        }
        const swap = prev;
        prev = current;
        current = swap;
      }
    }
}

// Four continuous chords with alternating diagonal braces on every side.
// The end pins line up with the next bay rather than floating beside the truss.
function truss(mesh: Mesh, a: V, b: V, side: V, top: V, size: number) {
  const length = Math.hypot(...sub(b, a));
  const bays = Math.min(44, Math.max(2, Math.ceil(length / (size * 1.55))));
  const point = (k: number, i: number) =>
    add(
      mix(a, b, i / bays),
      add(mul(side, (k === 0 || k === 3 ? -0.5 : 0.5) * size), mul(top, (k < 2 ? -0.5 : 0.5) * size)),
    );
  for (let k = 0; k < 4; k++) {
    const next = (k + 1) % 4;
    const p = point(k, 0),
      q = point(k, bays);
    mesh.rod(p, q, 0.065 * size, steel, Surface.Hardware, 6);
    for (let i = 0; i < bays; i++) {
      const up = i % 2 === 0;
      mesh.rod(
        point(up ? k : next, i),
        point(up ? next : k, i + 1),
        size * 0.043,
        steel,
        Surface.Hardware,
        4,
      );
      if (!i || i % 8 === 0) mesh.rod(point(k, i), point(next, i), size * 0.043, edge, Surface.Hardware, 4);
    }
    mesh.rod(q, point(next, bays), size * 0.043, steel, Surface.Hardware, 4);
  }
}

function speakerArray(mesh: Mesh, x: number, w: number, h: number, d: number, s: number) {
  const width = 0.036 * w,
    depth = 0.058 * d,
    z = 0.14 * d,
    start = 0.185 * h;
  // Bridles meet the hanging frame and the two roof pick points.
  for (const side of [-1, 1]) {
    const u = x + side * 0.35 * width;
    mesh.rod([u, 0.03 * h, z], [u, start, z], 0.002 * s, steel);
    mesh.rod([u, 0.03 * h, 0.32 * d], [u, start, z + depth * 0.31], 0.0013 * s, steel);
  }
  mesh.box([x, start, z], [width * 1.08, 0.009 * h, depth], steel);
  const pitch = 0.028 * h;
  let y0 = start + 0.006 * h,
    z0 = z;
  for (let i = 0; i < 9; i++) {
    const angle = 0.04 + 0.49 * (i / 8) ** 2.4;
    const cs = Math.cos(angle),
      sn = Math.sin(angle);
    const center: V = [x, y0 + pitch * 0.5 * cs, z0 + pitch * 0.5 * sn];
    const part = (dx: number, dz: number, size: V, c: V) => {
      mesh.box(add(center, [dx, -sn * dz, cs * dz]), size, c, Surface.Hardware, angle);
    };
    part(0, 0, [width, pitch * 0.96, depth], dark);
    part(0, -0.505 * depth, [0.94 * width, pitch * 0.84, 0.022 * depth], rgb(0x090b10));
    for (const side of [-1, 1]) {
      part(width * 0.498 * side, 0, [width * 0.033, pitch * 0.71, depth * 0.77], steel);
      part(width * 0.425 * side, -0.525 * depth, [width * 0.014, pitch * 0.77, depth * 0.022], steel);
    }
    part(0, -0.534 * depth, [width * 0.042, pitch * 0.09, depth * 0.022], edge);
    y0 += pitch * cs;
    z0 += pitch * sn;
  }
}

function rig(mesh: Mesh, show: Show, w: number, h: number, d: number) {
  const s = Math.min(h, w * 0.55, d * 1.3);
  const y = 0.028 * h,
    front = 0.32 * d,
    back = 0.91 * d;
  for (const z of [front, back]) {
    truss(mesh, [0.031 * w, y, z], [0.969 * w, y, z], down, rear, 0.045 * s);
    for (const x of [0.031 * w, 0.969 * w]) {
      truss(mesh, [x, y, z], [x, h, z], across, rear, 0.036 * s);
      mesh.box([x, h - 0.008 * s, z], [0.064 * s, 0.016 * s, 0.066 * s], steel);
    }
  }
  for (const x of [0.031, 0.093, 0.29, 0.5, 0.71, 0.907, 0.969]) {
    const outer = x < 0.125 || x > 0.875;
    truss(
      mesh,
      [x * w, y, outer ? 0.105 * d : front],
      [x * w, y, back],
      across,
      down,
      (outer ? 0.033 : 0.024) * s,
    );
  }
  for (const x of [0.093, 0.907]) speakerArray(mesh, x * w, w, h, d, s);

  // Hang vertical bars from the actual swept truss lines, including a
  // concave return. The pixel face stays unobstructed in front of the rail.
  const banks = new Map<number, V[]>();
  let units = 0;
  for (const f of show.fixtures) {
    if (!f.optic || f.kind !== 'strip' || units >= 160) continue;
    units++;
    const rad = (f.rotation * Math.PI) / 180;
    const dx = Math.cos(rad) * f.width * w * 0.5,
      dy = Math.sin(rad) * f.width * h * 0.5;
    const x = f.x * w,
      row = f.y * h,
      z = f.depth * d + 0.009 * s;
    const a: V = [x - dx, row - dy, z],
      b: V = [x + dx, row + dy, z];
    mesh.rod(a, b, (f.optic === 'hybrid' ? 0.008 : 0.005) * s, dark, Surface.Hardware, 5);
    if (!banks.has(f.y)) banks.set(f.y, []);
    banks.get(f.y)!.push([x, row - Math.abs(dy) - 0.006 * s, z]);
  }
  for (const bank of banks.values()) {
    bank.sort((a, b) => a[0] - b[0]);
    for (const [i, p] of bank.entries()) {
      if (i && p[0] - bank[i - 1][0] > 0.002 * s)
        mesh.rod(bank[i - 1], p, 0.0038 * s, steel, Surface.Hardware, 4);
      if ((!i || i === bank.length - 1 || i % 8 === 0) && p[1] > y + 0.006 * s)
        mesh.rod([p[0], y, p[2]], p, 0.0015 * s, steel, Surface.Hardware, 4);
    }
  }

  // Fly bars belong to actual rows of hanging lights. A large imported show
  // cannot produce an unbounded number of decorative rails.
  const groups = new Map<string, { horizontal: boolean; lift: number; pts: V[] }>();
  for (const f of show.fixtures) {
    if (f.kind !== 'spot' && f.kind !== 'moving_head') continue;
    if (f.group === 'floor') continue;
    const horizontal = f.group !== 'wings';
    const lift = 0.375 * Math.max(0.62, Math.min(1.2, f.width * w * 1.45, f.height * h * 2.4));
    const key = [horizontal, horizontal ? f.y : f.x, f.depth].join('/');
    if (!groups.has(key)) groups.set(key, { horizontal, lift, pts: [] });
    groups.get(key)!.pts.push([f.x * w, f.y * h, f.depth * d]);
  }
  const sets = Array.from(groups.values())
    .filter((r) => r.pts.length >= 3)
    .sort((a, b) => b.pts.length - a.pts.length)
    .slice(0, 24);
  for (const { horizontal, lift, pts } of sets) {
    const axis = horizontal ? 0 : 1;
    pts.sort((a, b) => a[axis] - b[axis]);
    const shift: V = horizontal ? [0, -Math.min(lift, pts[0][1]), 0] : [0, 0, 0.025 * s];
    const a = add(pts[0], shift),
      b = add(pts[pts.length - 1], shift);
    if (b[axis] - a[axis] < 0.03 * s) continue;
    mesh.rod(a, b, 0.004 * s, steel);
    if (horizontal) {
      for (const p of [a, b]) {
        const upper: V = [p[0], y, p[2]];
        if (Math.abs(y - p[1]) > 0.006 * s) mesh.rod(upper, p, 0.0019 * s, steel);
      }
    } else {
      for (const p of pts.slice(0, 12)) {
        const base = add(p, [0, -lift, 0]);
        mesh.rod(base, add(base, shift), 0.003 * s, steel, Surface.Hardware, 4);
      }
      if (Math.abs(a[1] - y) > 0.006 * s) mesh.rod([a[0], y, a[2]], a, 0.004 * s, steel);
      if (Math.abs(b[1] - h) > 0.006 * s) mesh.rod(b, [b[0], h, b[2]], 0.004 * s, steel);
    }
  }
}

// Profiles are successive [height, half-width, half-depth] measurements.
// Single vertices at the poles keep closed silhouettes free of zero-area faces.
function profile(
  mesh: Mesh,
  center: V,
  r: number,
  sections: V[],
  sides: number,
  color: V,
  rotate = (p: V) => p,
) {
  let prior = 0;
  for (let j = 0; j < sections.length; j++) {
    const [y, w, d] = sections[j];
    const first = mesh.count;
    const pole = !w;
    if (pole)
      mesh.push(add(center, rotate([0, y * r, 0])), rotate([0, j ? 1 : -1, 0]), color, Surface.People);
    else {
      const prev = sections[Math.max(0, j - 1)],
        next = sections[Math.min(j + 1, sections.length - 1)];
      const slope = (prev[1] - next[1]) / (next[0] - prev[0]);
      for (let i = 0; i < sides; i++) {
        const a = (tau * (i + 0.5)) / sides;
        const x = Math.cos(a),
          z = Math.sin(a);
        const n = unit([x, slope, (z * w) / d]);
        mesh.push(add(center, rotate(mul([w * x, y, d * z], r))), rotate(n), color, Surface.People);
      }
    }
    if (j > 0)
      for (let i = 0; i < sides; i++) {
        const k = (i + 1) % sides;
        if (!sections[j - 1][1]) mesh.indices.push(prior, first + i, first + k);
        else if (pole) mesh.indices.push(prior + i, first, prior + k);
        else mesh.indices.push(prior + i, first + i, first + k, prior + i, first + k, prior + k);
      }
    prior = first;
  }
}

const skull: V[] = [
  [-1.24, 0, 0],
  [-0.81, 0.88, 1.02],
  [0.26, 0.94, 1.15],
  [1.02, 0.64, 0.8],
  [1.26, 0, 0],
];
const torso: V[] = [
  [0.82, 0.54, 0.57],
  [1.39, 0.73, 0.75],
  [1.92, 2.14, 1.18],
  [3.16, 2.37, 1.27],
  [7.4, 1.63, 1.21],
];
function figure(mesh: Mesh, head: V, r: number, color: V, sides: number, lean: number) {
  profile(mesh, head, r, skull, sides, mul(color, 0.91));
  profile(mesh, add(head, [lean * r, 0, 0.24 * r]), r, torso, sides, color);
}

function booth(mesh: Mesh, w: number, h: number, d: number) {
  const m = Surface.Booth;
  const x = 0.5 * w,
    top = 0.835 * h,
    z = 0.4815 * d;
  const width = 0.24 * w,
    depth = 0.117 * d;
  mesh.box([x, (top + h) * 0.5, z], [width, h - top, depth], rgb(0x1d1f28), m);
  mesh.box([x, top, z], [width * 1.024, 0.007 * h, depth * 1.036], steel, m);
  for (const offset of [-0.471, -0.235, 0, 0.235, 0.471]) {
    mesh.box([x + width * offset, 0.918 * h, 0.422 * d], [0.0016 * w, 0.152 * h, 0.002 * d], dark, m);
  }
  mesh.box([x, 0.986 * h, 0.422 * d], [width, 0.005 * h, 0.002 * d], steel, m);
  const s = Math.min(h, w * 0.55, d * 1.3);
  const r = 0.012 * s;
  const head: V = [x - 0.004 * s, top - 6.15 * r, 0.56 * d];
  const black = rgb(0x14141d);
  figure(mesh, head, r, black, 10, 0.22);
  for (const side of [-1, 1]) {
    // Headphones, bent forearms and the two decks on the mixing console.
    const ear = add(head, [r * side, -0.07 * r, 0]);
    mesh.rod(add(ear, [-0.18 * r, 0, 0]), add(ear, [0.18 * r, 0, 0]), 0.53 * r, steel, Surface.People, 8);
    const shoulder = add(head, [1.8 * r * side, 2.25 * r, 0]);
    const elbow = add(head, [3.18 * r * side, 4.5 * r, -1.12 * r]);
    const hand: V = [x + side * 0.021 * s, top - 0.011 * s, 0.506 * d];
    mesh.rod(shoulder, elbow, 0.71 * r, black, Surface.People, 6, 0.52 * r);
    mesh.rod(elbow, hand, 0.53 * r, black, Surface.People, 6, 0.34 * r);
    mesh.box(hand, [r, 0.6 * r, 1.29 * r], black, Surface.People);
    mesh.box([x + side * 0.026 * s, top - 0.007 * s, 0.501 * d], [0.048 * s, 0.009 * s, 0.04 * s], dark, m);
    const platter: V = [x + side * 0.031 * s, top - 0.011 * s, 0.498 * d];
    mesh.rod(platter, add(platter, [0, -0.002 * s, 0]), 0.013 * s, steel, m, 14);
  }
  // Slightly tilted display and hinge sit just behind the front trim.
  mesh.box(
    [x + 0.061 * s, top - 0.023 * s, 0.49 * d],
    [0.033 * s, 0.024 * s, 0.003 * s],
    rgb(0x12141f),
    m,
    0.29,
  );
  mesh.box([x + 0.061 * s, top - 0.009 * s, 0.497 * d], [0.022 * s, 0.014 * s, 0.004 * s], steel, m);
}

const hair: V[][] = [
  skull,
  [
    [-1.4, 0, 0],
    [-0.95, 0.98, 1.06],
    [0.01, 1.14, 1.22],
    [1.75, 1.31, 1.3],
    [2.34, 0, 0],
  ],
  [
    [-1.59, 0, 0],
    [-0.96, 1.19, 1.21],
    [0.12, 1.32, 1.35],
    [0.97, 0.83, 1.07],
    [1.3, 0, 0],
  ],
  [
    [-1.19, 0, 0],
    [-0.83, 0.84, 1.12],
    [0.31, 1.02, 1.12],
    [1.21, 0, 0],
  ],
];
const shoulders: V[] = [
  [0.63, 0.58, 0.69],
  [1.27, 0.75, 0.81],
  [2.03, 2.21, 1.09],
  [3.05, 2.41, 1.32],
  [7.8, 1.72, 1.04],
];
const jacket: V[] = [
  [0.45, 0.93, 1.21],
  [1.57, 2.32, 1.32],
  [2.83, 2.65, 1.42],
  [7.8, 2.17, 1.25],
];
const handShape: V[] = [
  [-0.82, 0, 0],
  [-0.53, 0.46, 0.28],
  [0.23, 0.42, 0.3],
  [0.49, 0, 0],
];

function spectator(mesh: Mesh, head: V, r: number, rand: () => number, front: boolean, pit: number) {
  const yaw = (rand() - 0.5) * 1.76;
  const sway = (rand() - 0.5) * 0.62;
  const a = Math.sin(yaw),
    b = Math.cos(yaw),
    c = Math.sin(sway),
    d = Math.cos(sway);
  const rotate = ([x, y, z]: V): V => [
    b * (d * x - c * y) + a * z,
    c * x + d * y,
    b * z - a * (d * x - c * y),
  ];
  const at = (p: V) => add(head, rotate(mul(p, r)));
  const tint = mul(rgb(0x161725), 0.55 + 0.49 * rand());
  const hairColor = mul(rgb(0x14111a), 0.45 + 0.75 * rand());
  const style = Math.floor(rand() * hair.length);
  const sides = front ? 6 : 5;
  profile(mesh, head, r, hair[style], sides, hairColor, rotate);
  profile(mesh, head, r * (0.87 + 0.23 * rand()), rand() > 0.57 ? jacket : shoulders, sides, tint, rotate);
  if (style === 0 && rand() < 0.44) {
    const knot = at([0, -1.17, -0.63]);
    profile(mesh, knot, r * 0.54, hair[3], 5, hairColor, rotate);
  }
  // A tapered dark lower silhouette joins the pit in gaps between neighbours.
  const hips = at([0, 6.64, 0]);
  mesh.rod(hips, [hips[0] + sway * r, pit, hips[2]], 1.76 * r, tint, Surface.People, 4, 1.34 * r);
  const energy = rand();
  const arms = energy < 0.43 ? 0 : energy < 0.79 ? 1 : 2;
  const first = rand() < 0.5 ? -1 : 1;
  const clap = arms === 2 && rand() < 0.5;
  for (let k = 0; k < arms; k++) {
    const sign = first * (k ? -1 : 1);
    const upper = clap ? 0.096 : 0.09 + rand() * 1.32;
    const fore = clap ? -0.81 : (rand() - 0.61) * 1.66;
    const x = 1.75 + 2.88 * Math.sin(upper),
      y = 2.21 - 2.88 * Math.cos(upper),
      z = 0.42 + rand() * 0.94;
    const shoulder = at([1.74 * sign, 2.26, 0]);
    const elbow = at([sign * x, y, z]);
    const hand = at([sign * (x + 2.63 * Math.sin(fore)), y - 2.63 * Math.cos(fore), z + 0.25 + rand() * 0.6]);
    mesh.rod(shoulder, elbow, 0.66 * r, tint, Surface.People, 5, 0.39 * r);
    mesh.rod(elbow, hand, 0.43 * r, tint, Surface.People, 5, 0.26 * r);
    profile(mesh, hand, r, handShape, 4, tint, rotate);
    if (!k && !clap && rand() < 0.27) {
      const phone = add(hand, [-0.17 * r * sign, -0.73 * r, 0.38 * r]);
      const width = rand() < 0.54 ? 0.9 * r : 1.68 * r,
        height = width > r ? 0.91 * r : 1.68 * r;
      mesh.box(phone, [width, height, 0.15 * r], dark, Surface.People);
      const corner = (u: number, v: number): V => add(phone, [u * width, v * height, -0.092 * r]);
      mesh.face(
        corner(-0.43, -0.43),
        corner(-0.43, 0.43),
        corner(0.43, 0.43),
        corner(0.43, -0.43),
        mix(rgb(0x7f99e4), rgb(0xdeafef), rand()),
        Surface.Screen,
      );
    } else if (!clap && rand() < 0.81) {
      const fingers = rand() > 0.5 ? [-0.25, 0.24] : [0.14];
      for (const dx of fingers)
        mesh.rod(
          add(hand, rotate([dx * r, -0.45 * r, 0])),
          add(hand, rotate([1.82 * dx * r, -r * (1.01 + 0.37 * rand()), 0.12 * r])),
          0.136 * r,
          tint,
          Surface.People,
          3,
        );
    }
  }
}

function crowd(mesh: Mesh, w: number, h: number, d: number) {
  const rand = random(13571);
  const s = Math.min(h, w * 0.55, d * 1.3);
  const pit = h + 0.188 * s;
  const base = h - 0.031 * s * clamp(d / h - 0.9);
  for (let row = 0; row < 6; row++) {
    // The spectators fan outward past the stage wings when seen from the house.
    const span = 1.17 + 0.023 * row;
    const count = Math.min(56, Math.ceil(((1.13 - 0.046 * row) * w) / (0.046 * s)));
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5 + (rand() - 0.5) * 1.13) / count;
      const x = (0.5 + span * (u - 0.5)) * w;
      const lift = 0.069 * (rand() - 0.5) + 0.023 * (noise(u * 13, row * 0.63) - 0.5);
      const focus = clamp(d / h - 0.84);
      const z = 0.105 + 0.127 * row + 0.164 * rand();
      const head: V = [x, base + lift * s, -d * lerp(z, 0.075 + 0.84 * z ** 1.67, focus)];
      const r = (0.0096 + 0.0037 * rand()) * s;
      spectator(mesh, head, r, rand, row > 2, pit);
    }
  }
}

export function buildScenery(show: Show): { vertices: Float32Array; indices: Uint32Array } {
  const mesh = new Mesh();
  const { width: w, height: h, depth: d, backdrop } = show.venue;
  const scenic = show.scenic && backdrop !== 'black';
  deck(mesh, w, h, d, scenic);
  if (backdrop === 'rock') canyon(mesh, w, h, d);
  else if (scenic) drape(mesh, w, h, d);
  if (scenic) {
    rig(mesh, show, w, h, d);
    booth(mesh, w, h, d);
    crowd(mesh, w, h, d);
  }
  // User geometry remains visible on the bare deck. Convert elevation to
  // the camera's downward Y and flip winding with the reflected axis.
  if (show.set?.length) {
    const fixtures = new Map(show.fixtures.map((f) => [f.id, f]));
    const world = ([x, y, z]: V): V => [x, h - y, z];
    for (const piece of show.set) {
      const center = origin(piece, show.venue, fixtures);
      if (!center) continue;
      const color = rgb(parseInt(piece.color.slice(1), 16));
      triangles(piece, center, (a, b, c, tint) => {
        mesh.facet(world(a), world(c), world(b), mul(color, tint), Surface.Hardware);
      });
    }
  }
  return { vertices: mesh.data.subarray(0, mesh.count * 10), indices: new Uint32Array(mesh.indices) };
}
