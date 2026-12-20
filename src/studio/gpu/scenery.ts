import type { Fixture, Show } from '../model';
import type { Shadows } from './gl';
import { fxSourcePosition } from '../fx';
import { projectionFor, resolveCueProjection } from '../projection';
import { isRedRocksSite, redRocksTerrain } from './redRocksTerrain';
import { rockFace } from '../sandstone';
import { bowlPoint, bowlSegments } from '../redBowl';
import { origin, stairCount, transform, triangles, type SetPiece } from '../scenic';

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
  Terrain = 11, // Receiver is rock after the venue material pass.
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
  // Compact shadow proxies are registered with their visible geometry. Keep
  // the cost of tracing every beam independent of the size of an imported set.
  readonly casters: number[][] = [];
  caster(center: V, size: V) {
    this.casters.push([...center, ...mul(size, 0.5)]);
  }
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

function deck(mesh: Mesh, w: number, h: number, d: number, scenic: boolean, mapped: boolean) {
  mesh.face([0, h, 0], [w, h, 0], [w, h, d], [0, h, d], rgb(0x242834), Surface.Deck);
  if (!scenic) return;
  // Black pit below the touring deck, extending underneath the spectators.
  const scale = Math.min(h, w * 0.55, d * 1.3);
  const pit = h + 0.185 * scale;
  // The mapped wings have their own terrain and a drop to the access road.
  if (!mapped) mesh.face(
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
  mesh.caster([x, start + 4.5 * pitch, z], [width, 9 * pitch, depth]);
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

function rigStructure(mesh: Mesh, w: number, h: number, d: number, s: number) {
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
}

function rigFixtureHardware(mesh: Mesh, fixtures: readonly Fixture[], w: number, h: number, d: number, s: number) {
  const y = 0.028 * h;
  // Hang vertical bars from the actual swept truss lines, including a
  // concave return. The pixel face stays unobstructed in front of the rail.
  const banks = new Map<number, V[]>();
  let units = 0;
  for (const f of fixtures) {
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
  for (const f of fixtures) {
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

function rig(mesh: Mesh, show: Show, w: number, h: number, d: number) {
  const s = Math.min(h, w * 0.55, d * 1.3);
  rigStructure(mesh, w, h, d, s);
  rigFixtureHardware(mesh, show.fixtures, w, h, d, s);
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
  const center: V = [x, (top + h) * 0.5, z], size: V = [width, h - top, depth];
  mesh.box(center, size, rgb(0x1d1f28), m);
  mesh.caster(center, size);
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

// A separate house mesh keeps the studio's fixed front camera clear. All
// distances here are visual estimates. The bench, map and camera share the
// same curved centre lines, including the break at the mix position.
function audienceBowl(mesh: Mesh, w: number, h: number) {
  const seat = (row: number, u: number): V => {
    const { x, rise, z } = bowlPoint(row, u);
    return [w / 2 + x, h - rise, z];
  };
  const concrete = rgb(0x827c7b),
    step = rgb(0x514448),
    plank = rgb(0x9d7254);
  const amber = rgb(0xefaa67),
    foundation = rgb(0x332831);
  const rand = random(76617);
  const rise = bowlPoint(2, 0.5).rise - bowlPoint(1, 0.5).rise;
  // A continuous dark foundation closes hairline seams between the stepped
  // tiers and the wider stairs. It stays below all the occupied levels.
  const base = (row: number, u: number) => add(seat(row, u), [0, 1.4, 0]);
  for (let row = 1; row < 70; row++) {
    // The ends of these curved rows can sit more than five metres closer
    // to the stage than the middle. A flat chord would cut through benches.
    for (let i = 0; i < 8; i++) {
      const a = i / 8,
        b = (i + 1) / 8;
      mesh.face(base(row, a), base(row, b), base(row + 1, b), base(row + 1, a), foundation, Surface.Booth);
    }
    for (const side of [0, 1]) {
      const a = base(row, side),
        b = base(row + 1, side);
      const out: V = [side ? 18 : -18, 1.8, 0];
      mesh.face(a, b, add(b, out), add(a, out), mul(concrete, 0.66), Surface.Rock);
    }
  }
  mesh.box([w / 2, seat(1, 0.5)[1] + 0.12, -3.8], [Math.max(58, w * 1.4), 0.18, 8], step);
  for (let row = 1; row <= 70; row++) {
    const stone = mul(concrete, 0.92 + 0.08 * rand());
    for (const [start, end] of bowlSegments(row)) {
      const n = Math.ceil((end - start) * 18);
      for (let i = 0; i < n; i++) {
        const left = lerp(start, end, i / n),
          right = lerp(start, end, (i + 1) / n);
        const a = seat(row, left),
          b = seat(row, right);
        const strip = (y: number, z: number, y2: number, z2: number, color: V) =>
          mesh.face(
            add(a, [0, y, z]),
            add(b, [0, y, z]),
            add(b, [0, y2, z2]),
            add(a, [0, y2, z2]),
            color,
            Surface.Booth,
          );
        // Tread, riser and continuous wooden bench. No central aisle.
        strip(0, 0.67, 0, -0.74, stone);
        strip(0, 0.67, rise + 0.18, 0.67, step);
        if (row !== 1 && row !== 70) {
          const seatTint = mul(plank, 0.84 + 0.16 * rand());
          strip(-0.43, 0.18, -0.43, -0.14, seatTint);
          strip(-0.43, -0.14, -0.43, -0.21, mul(seatTint, 1.26));
          strip(-0.43, -0.21, -0.43, -0.24, mul(seatTint, 0.48));
          strip(-0.43, 0.18, -0.34, 0.18, mul(seatTint, 0.64));
          strip(-0.43, -0.24, -0.34, -0.24, mul(seatTint, 0.54));
          strip(-0.34, -0.03, 0, -0.03, dark);
        }
      }
    }
  }
  for (const side of [0, 1]) {
    const sign = side ? 1 : -1;
    const aisle = (row: number, offset: number) => add(seat(row, side), [sign * offset, 0, 0]);
    for (let row = 1; row < 70; row++) {
      const a = aisle(row, -0.08),
        b = aisle(row, 5.4);
      const c = aisle(row + 1, -0.08),
        d = aisle(row + 1, 5.4);
      for (let k = 0; k < 3; k++) {
        const p = mix(a, c, k / 3),
          q = mix(b, d, k / 3);
        const r = mix(a, c, (k + 1) / 3),
          s = mix(b, d, (k + 1) / 3);
        const x: V = [r[0], p[1], r[2]],
          y: V = [s[0], q[1], s[2]];
        mesh.face(p, q, y, x, concrete, Surface.Booth);
        mesh.face(x, y, s, r, step, Surface.Booth);
      }
      const foot = aisle(row, 5.1),
        leg = add(foot, [0, -0.93, 0]);
      const next = add(aisle(row + 1, 5.1), [0, -0.93, 0]);
      mesh.rod(leg, next, 0.049, edge, Surface.Hardware, 4);
      if (row % 2 === 1) {
        mesh.rod(foot, leg, 0.061, steel, Surface.Hardware, 4);
        mesh.box(add(foot, [0, -0.19, 0]), [0.13, 0.12, 0.26], amber, Surface.Screen);
      }
    }
  }
  // Low desks and small tilted displays keep the neighbouring seat views
  // open. The rehearsal model intentionally leaves out operators and cases.
  for (const row of [8.8, 11.5, 14.5]) {
    const p = seat(row, 0.5);
    mesh.box(add(p, [0, 0.52, 0]), [6.72, 1.04, 3.72], dark);
    mesh.box(add(p, [0, -0.62, 0.37]), [5.72, 0.2, 1.2], steel);
    for (const side of [-1, 1]) mesh.box(add(p, [1.59 * side, -0.32, 0.4]), [1.9, 0.62, 0.94], dark);
    for (let i = -2; i <= 2; i++) {
      const display = add(p, [i * 1.08, -0.82, 0.68]);
      mesh.box(display, [0.76, 0.4, 0.12], dark, Surface.Hardware, -0.28);
      mesh.box(add(display, [0, -0.02, -0.068]), [0.69, 0.34, 0.012], rgb(0x538eae), Surface.Screen, -0.28);
    }
  }
  // Upper concourse, curved retaining wall and overlook.
  const top = seat(70, 0.5);
  const span = Math.max(Math.abs(seat(69, 1)[0] - w / 2), Math.abs(seat(69, 0)[0] - w / 2)) + 5;
  const terrace = (u: number): V => add(top, [u * span, 0, -10 + 6 * u * u]);
  mesh.box(add(top, [0, 1.5, -3.3]), [2 * span, 2.85, 8.2], step);
  for (let k = 0; k < 22; k++) {
    const a = terrace(k / 11 - 1),
      b = terrace((k + 1) / 11 - 1);
    mesh.face(a, b, add(b, [0, 0, 6]), add(a, [0, 0, 6]), concrete, Surface.Booth);
    mesh.face(a, b, add(b, [0, 11, 0]), add(a, [0, 11, 0]), step, Surface.Rock);
    mesh.face(a, b, add(b, [0, -1.05, 0]), add(a, [0, -1.05, 0]), step, Surface.Rock);
    mesh.rod(add(a, [0, -1.08, 0]), add(b, [0, -1.08, 0]), 0.085, edge);
    if (k % 2) mesh.box(add(a, [0, -1.12, 0]), [0.22, 0.11, 0.22], amber, Surface.Screen);
  }
}

// Registration, elevation provenance and local cut-outs are documented in
// docs/red-rocks-terrain.md. Color is art direction, not satellite imagery.
function surveyedLandscape(mesh: Mesh, w: number, h: number) {
  const { x, z, rise, normals, indices } = redRocksTerrain();
  const start = mesh.count;
  const sandstone = rgb(0xc36d4b), shale = rgb(0x624038), scrub = rgb(0x494538);
  for (let k = 0; k < rise.length; k++) {
    const right = x[k % x.length], up = z[Math.floor(k / x.length)];
    const n: V = [normals[k * 3], normals[k * 3 + 1], normals[k * 3 + 2]];
    const ledge = clamp((0.97 + n[1]) * 3 + (rise[k] - 20) * 0.012);
    const band = noise((right + up) * 0.037, (rise[k] - up * 0.47) * 0.16);
    const stone = mix(shale, sandstone, 0.36 + 0.64 * band);
    mesh.push([w * 0.5 + right, h - rise[k], up], n, mix(scrub, stone, ledge), Surface.Terrain);
  }
  for (const i of indices) mesh.indices.push(start + i);
}

// Carry the terrace into a continuous hillside so a camera above the house
// sees terrain between the seating, cliff faces and upper concourse.
function hillside(mesh: Mesh, w: number, h: number) {
  const shale = rgb(0x48333a),
    soil = rgb(0x79503d);
  const at = (x: number, z: number): V => {
    const slope = Math.max(0, Math.min(95, z - 5)) * 0.354;
    const flank = clamp((Math.abs(x) - 30) / 44);
    const rise =
      slope -
      5.9 +
      3.2 * noise(x / 14, z / 17) +
      flank * (6 + 13 * noise(x / 21, z / 26)) -
      Math.max(0, z - 110) * 0.18;
    return [w / 2 + x, h - rise, -z];
  };
  for (let x = -144; x < 144; x += 8) {
    for (let z = -120; z < 168; z += 8) {
      const stone = mix(shale, soil, noise(x * 0.05, z * 0.075));
      mesh.face(at(x, z), at(x + 8, z), at(x + 8, z + 8), at(x, z + 8), stone, Surface.Rock);
    }
  }
}

// The two tilted sandstone walls have distinct silhouettes. An oblique
// bedding coordinate cuts continuous strata through a softer rolling mass.
function monoliths(mesh: Mesh, w: number, h: number) {
  hillside(mesh, w, h);
  const rand = random(16949);
  const ochre = rgb(0xc07250),
    rust = rgb(0x763129);
  for (const side of [-1, 1]) {
    const phase = side * 83;
    const crest = (z: number) => {
      const hump = (at: number, width: number) => Math.exp(-(((z - at) / width) ** 2));
      const profile =
        side < 0
          ? 9 + 31 * hump(27, 31) + 30 * hump(69, 24) + 8 * hump(94, 14)
          : 7 + 19 * hump(8, 23) + 32 * hump(49, 29) + 13 * hump(86, 22);
      return profile * (0.7 + 0.48 * noise(z * 0.055, phase)) + 3.6 * noise(z * 0.22, phase + 14);
    };
    const bands = [
      0, 0.045, 0.119, 0.17, 0.23, 0.35, 0.375, 0.46, 0.55, 0.63, 0.68, 0.77, 0.82, 0.91, 0.956, 1,
    ];
    let prev: V[] = [];
    for (let i = 0; i <= 98; i++) {
      const dist = -26 + (i + rand() * 0.43) * 1.47;
      const width = Math.max(w / 2 + 3, 29 + 0.25 * dist - Math.max(0, dist - 69) * 0.34);
      const height = crest(dist);
      const foot = h + 7.3 - Math.max(0, Math.min(96, dist - 5)) * 0.335;
      const tilt = side < 0 ? 0.27 : 0.19;
      const points: V[] = [];
      const colors: V[] = [];
      for (const t of bands) {
        const y = height * t;
        const vein = dist + phase - tilt * y;
        const fault = noise(0.23 * vein, 0.04 * y);
        const shelf = noise(0.07 * vein, 0.5 * y);
        const strata = noise(0.7 * vein, 0.105 * y);
        const mass = 6.2 * noise(0.064 * dist + phase, t * 2.1) + 3.6 * fault + 1.6 * shelf + 0.86 * strata;
        const lip = t < 0.92 ? 0 : (t - 0.92) * 24;
        points.push([
          w / 2 + side * (width + tilt * y + mass + lip),
          foot - y - t * 0.8 * strata,
          -dist - 0.1 * y + 0.55 * shelf,
        ]);
        const sun = 0.49 + 0.49 * clamp(t * 1.9) + 0.13 * strata;
        colors.push(mul(mix(rust, ochre, 0.21 * strata + 0.41 * fault + 0.38 * shelf), sun));
      }
      // Weathered cap and a distant shoulder behind the near face.
      const top = points.at(-1)!;
      points.push(
        add(top, [side * (4 + 3 * rand()), 1 + rand(), -1]),
        add(top, [side * 27, height * 0.74, 2]),
      );
      colors.push(ochre, rust);
      if (prev.length) {
        for (let j = 1; j < points.length; j++) {
          mesh.facet(prev[j - 1], points[j - 1], prev[j], colors[j - 1]);
          mesh.facet(points[j - 1], points[j], prev[j], mix(colors[j - 1], colors[j], 0.42));
        }
      }
      prev = points;
    }
  }
}

// A faceted, upswept lip over the open end of the stage, with the back
// above the working envelope so existing rigs keep their highest positions.
function stageRoof(mesh: Mesh, w: number, h: number, d: number) {
  const canopy = (s: number, t: number): V => [
    w * (0.5 + s * lerp(0.565, 0.51, t)),
    h - lerp(Math.max(h + 5.4, 21.3) - 1.5 * s * s, h + 0.94, t),
    d * lerp(0.092 * s * s - 0.058, 1.02, t),
  ];
  const copper = rgb(0x926759),
    trim = rgb(0x936f5a);
  for (let i = 0; i < 14; i++) {
    const s = i / 7 - 1;
    const a = canopy(s, 0),
      b = canopy(s + 1 / 7, 0);
    const c = canopy(s + 1 / 7, 1),
      e = canopy(s, 1);
    mesh.face(a, b, c, e, mul(steel, i % 2 ? 1.16 : 1.03), Surface.Booth);
    mesh.face(a, b, add(b, [0, 0.56, 0]), add(a, [0, 0.56, 0]), copper, Surface.Hardware);
    mesh.rod(add(a, [0, 0.58, 0]), add(b, [0, 0.58, 0]), 0.06, trim);
    mesh.rod(a, e, 0.14, edge, Surface.Hardware, 5);
  }
  for (const s of [-1, 1]) {
    for (const t of [0.13, 0.9]) {
      const p = canopy(s, t);
      const base: V = [p[0], h + 1, p[2]];
      mesh.rod(p, base, 0.34, trim, Surface.Hardware, 8, 0.53);
      mesh.rod(mix(p, base, 0.19), canopy(s, t === 0.13 ? 0.29 : 0.7), 0.17, edge);
    }
  }
}

// An installed bank stays visible between cues, even with the shutter shut.
// Keep mounts shared by multiple cues as one body. Bound only the decorative
// mesh cost for very large imports, never the source counts in the review.
export const projectorHousingLimit = 256;
export function projectorMounts(show: Show) {
  const seen = new Set<string>();
  const mounts: {x:number; y:number; z:number}[] = [];
  function add(x:number, y:number, z:number) {
    const key = [x,y,z].map(t => t.toFixed(6)).join('/');
    if (seen.has(key)) return;
    seen.add(key);
    mounts.push({x,y,z});
  }
  for (const p of show.projection?.projectors ?? []) add(p.x,p.y,p.z);
  const banks = new Set<string>();
  for (const {projection} of show.cues) {
    if (!projection || projection.enabled === false) continue;
    const key = [projection.formation,projection.count].join('/');
    if (banks.has(key)) continue;
    banks.add(key);
    for (const p of resolveCueProjection(show.projection,projection)!.projectors) {
      add(p.x,p.y,p.z);
      if (mounts.length >= projectorHousingLimit) return mounts;
    }
  }
  // Ordinary patterns share the source-placement function with the GPU.
  // A cue-only vector design temporarily takes over the procedural bank.
  for (const f of show.effects ?? []) {
    if (f.kind !== 'laser' || projectionFor(show.projection,f)) continue;
    if (!show.projection && show.cues.length && !show.cues.some((c,i) =>
      !c.projection && c.time < f.start + f.duration && (show.cues[i+1]?.time ?? show.duration) > f.start)) continue;
    for (let i=0; i<f.count; i++) {
      const p = fxSourcePosition(f,i);
      add(p.x,p.y,p.depth);
      if (mounts.length >= projectorHousingLimit) return mounts;
    }
  }
  return mounts;
}

// A generic rehearsal housing, separate from the surveyed rig. The front
// window sits just behind the vector origin to avoid clipping its own rays.
function projectorBodies(mesh: Mesh, show: Show) {
  const { width, height, depth } = show.venue;
  for (const p of projectorMounts(show)) {
    const x = p.x * width, y = p.y * height, z = p.z * depth;
    mesh.box([x, y, z + 0.224], [0.465, 0.25, 0.38], steel);
    mesh.box([x, y, z + 0.027], [0.422, 0.217, 0.024], dark);
    mesh.box([x, y, z + 0.012], [0.128, 0.106, 0.014], rgb(0x27394b));
    const side = y > height * 0.7 ? 1 : -1;
    for (const dx of [-0.247, 0.247]) {
      mesh.box([x + dx, y + side * 0.10, z + 0.227], [0.026, 0.26, 0.074], edge);
      mesh.box([x + dx * 0.61, y, z + 0.013], [0.076, 0.13, 0.014], steel);
    }
    const mount = y + side * 0.23;
    mesh.box([x, mount, z + 0.227], [0.52, 0.026, 0.074], edge);
    const anchor = side === 1 ? height : 0;
    if (Math.abs(anchor - mount) > 0.01)
      mesh.rod([x, mount, z + 0.227], [x, anchor, z + 0.227], 0.024, steel);
  }
}

type ShadowPlatform = { center: V; size: V; volume: number };
type ShadowOriented = { area: number; data: number[] };

export interface StaticScenery {
  vertices: Float32Array;
  indices: Uint32Array;
  shadows: Shadows;
  baseCasters: number[][];
  staticPlatforms: ShadowPlatform[];
  staticOriented: ShadowOriented[];
  hasVenuePieces: boolean;
  kineticHungIds: Set<string>;
}

function appendSetPieces(
  mesh: Mesh,
  show: Show,
  pieces: readonly SetPiece[],
  fixtures: Map<string, Fixture>,
  platforms: ShadowPlatform[],
  oriented: ShadowOriented[],
) {
  const { height: h } = show.venue;
  const world = ([x, y, z]: V): V => [x, h - y, z];
  for (const piece of pieces) {
    const center = origin(piece, show.venue, fixtures);
    if (!center) continue;
    const color = rgb(parseInt(piece.color.slice(1), 16));
    let top = -Infinity;
    triangles(piece, center, (a, b, c, tint) => {
      top = Math.max(top, a[1], b[1], c[1]);
      mesh.facet(world(a), world(c), world(b), mul(color, tint), Surface.Hardware);
    });
    // Real-world overhead chain-hoist suspension cables & chain-motor housings:
    // every suspended kinetic truss or overhead IMAG header truss hangs physically
    // from taut vertical steel hoist lines anchored to the roof bridge grid.
    const isSuspendedTruss =
      (piece.kind === 'truss' || piece.kind === 'arcTruss' || piece.kind === 'ringTruss') &&
      (!!piece.kinetic || piece.id.includes('header'));
    if (isSuspendedTruss) {
      const toWorld = transform(piece, center);
      const roofY = Math.min(h * 0.04, h - top - 0.15);
      const picks: V[] =
        piece.kind === 'ringTruss'
          ? [
              [piece.width * 0.48, piece.height * 0.5, 0],
              [-piece.width * 0.48, piece.height * 0.5, 0],
              [0, piece.height * 0.5, piece.depth * 0.48],
              [0, piece.height * 0.5, -piece.depth * 0.48],
            ]
          : [
              [-piece.width * 0.36, piece.height * 0.5, 0],
              [piece.width * 0.36, piece.height * 0.5, 0],
            ];
      for (const [lx, ly, lz] of picks) {
        const anchor = world(toWorld(lx, ly, lz));
        if (anchor[1] > roofY + 0.12) {
          // Chain-motor housing + chain bag mounted on top chord pick point
          mesh.box([anchor[0], anchor[1] - 0.14, anchor[2]], [0.18, 0.28, 0.18], dark);
          // Taut vertical steel hoist chain straight up to the overhead roof bridge
          mesh.rod([anchor[0], anchor[1] - 0.24, anchor[2]], [anchor[0], roofY, anchor[2]], 0.022, edge, Surface.Hardware, 4);
        }
      }
    }
    // Only exact primitive solids. A truss or an open mesh must never
    // shadow the entire space inside its bounding box.
    if (top <= 0 || piece.mesh || !['box', 'panel', 'stairs'].includes(piece.kind)) continue;
    const { width, height, depth } = piece;
    const steps = piece.kind === 'stairs' ? stairCount(height) : 0;
    if (!steps && !piece.yaw && !piece.pitch && !piece.roll) {
      platforms.push({ center: world(center), size: [width, height, depth], volume: width * height * depth });
      continue;
    }
    // The inverse of an orthogonal basis is its transpose. Pack its three
    // axes in camera coordinates once, including the Y reflection, so the
    // shader can recover local elevation and upstage depth by dot products.
    const rotate = transform(piece, [0, 0, 0]);
    const axis = ([x, y, z]: V, length: number) => [x, -y, z, length / 2];
    oriented.push({
      area: Math.max(width * height, width * depth, height * depth),
      data: [
        ...world(center), steps,
        ...axis(rotate(1, 0, 0), width),
        ...axis(rotate(0, 1, 0), height),
        ...axis(rotate(0, 0, 1), depth),
      ],
    });
  }
}

function finalizeShadows(
  baseCasters: readonly number[][],
  platforms: readonly ShadowPlatform[],
  oriented: readonly ShadowOriented[],
): Shadows {
  const casters = baseCasters.map((c) => [...c]);
  if (platforms.length && casters.length < 6) {
    const sorted = [...platforms].sort((a, b) => b.volume - a.volume);
    for (const p of sorted.slice(0, 6 - casters.length)) {
      casters.push([...p.center, ...mul(p.size, 0.5)]);
    }
  }
  const sortedOriented = oriented.length > 1 ? [...oriented].sort((a, b) => b.area - a.area) : oriented;
  return {
    casters: new Float32Array(casters.flat()),
    oriented: new Float32Array(sortedOriented.slice(0, 6).flatMap((p) => p.data)),
  };
}

function buildEnvironment(
  mesh: Mesh,
  show: Show,
  bowl: boolean,
  hasVenuePieces: boolean,
  kineticHungIds?: ReadonlySet<string>,
) {
  const { width: w, height: h, depth: d, backdrop } = show.venue;
  const scenic = show.scenic && backdrop !== 'black';
  const house = bowl && backdrop === 'rock';
  const mapped = house && isRedRocksSite(show);
  deck(mesh, w, h, d, scenic, mapped);
  if (mapped) surveyedLandscape(mesh, w, h);
  else if (backdrop === 'rock') canyon(mesh, w, h, d);
  else if (scenic) drape(mesh, w, h, d);
  if (house) {
    audienceBowl(mesh, w, h);
    if (!mapped) monoliths(mesh, w, h);
    stageRoof(mesh, w, h, d);
  }
  if (scenic && !hasVenuePieces) {
    if (kineticHungIds?.size) {
      const s = Math.min(h, w * 0.55, d * 1.3);
      rigStructure(mesh, w, h, d, s);
      rigFixtureHardware(mesh, show.fixtures.filter((f) => !kineticHungIds.has(f.id)), w, h, d, s);
    } else {
      rig(mesh, show, w, h, d);
    }
    booth(mesh, w, h, d);
  }
  if (scenic && !house) crowd(mesh, w, h, d);
  projectorBodies(mesh, show);
}

export function buildScenery(show: Show, bowl = false) {
  const mesh = new Mesh();
  const hasVenuePieces = !!show.set?.some((p) => p.id.startsWith('venue-'));
  buildEnvironment(mesh, show, bowl, hasVenuePieces);
  const platforms: ShadowPlatform[] = [];
  const oriented: ShadowOriented[] = [];
  // User geometry remains visible on the bare deck. Convert elevation to
  // the camera's downward Y and flip winding with the reflected axis.
  if (show.set?.length) {
    const fixtures = new Map(show.fixtures.map((f) => [f.id, f]));
    appendSetPieces(mesh, show, show.set, fixtures, platforms, oriented);
  }
  const shadows = finalizeShadows(mesh.casters, platforms, oriented);
  return {
    vertices: mesh.data.subarray(0, mesh.count * 10),
    indices: new Uint32Array(mesh.indices),
    casters: shadows.casters,
    oriented: shadows.oriented,
  };
}

export function buildStaticScenery(show: Show, bowl: boolean, kineticIds: ReadonlySet<string>): StaticScenery {
  const mesh = new Mesh();
  const set = show.set ?? [];
  const hasVenuePieces = set.some((p) => p.id.startsWith('venue-'));
  const kineticHungIds = new Set<string>();
  if (kineticIds.size) {
    for (const p of set) {
      if (kineticIds.has(p.id) && p.hung?.length) {
        for (const id of p.hung) kineticHungIds.add(id);
      }
    }
  }
  buildEnvironment(mesh, show, bowl, hasVenuePieces, kineticHungIds);
  const staticPlatforms: ShadowPlatform[] = [];
  const staticOriented: ShadowOriented[] = [];
  const staticPieces = kineticIds.size
    ? set.filter((p) => !kineticIds.has(p.id) && !(p.fixtureId && kineticHungIds.has(p.fixtureId)))
    : set;
  if (staticPieces.length) {
    const fixtures = new Map(show.fixtures.map((f) => [f.id, f]));
    appendSetPieces(mesh, show, staticPieces, fixtures, staticPlatforms, staticOriented);
  }
  return {
    vertices: mesh.data.subarray(0, mesh.count * 10),
    indices: new Uint32Array(mesh.indices),
    shadows: finalizeShadows(mesh.casters, staticPlatforms, staticOriented),
    baseCasters: mesh.casters,
    staticPlatforms,
    staticOriented,
    hasVenuePieces,
    kineticHungIds,
  };
}

export function buildKineticScenery(show: Show, staticBase: StaticScenery, kineticIds: ReadonlySet<string>) {
  const mesh = new Mesh();
  const set = show.set ?? [];
  const { kineticHungIds, hasVenuePieces } = staticBase;
  const { width: w, height: h, depth: d, backdrop } = show.venue;
  if (show.scenic && backdrop !== 'black' && !hasVenuePieces && kineticHungIds.size) {
    const s = Math.min(h, w * 0.55, d * 1.3);
    rigFixtureHardware(mesh, show.fixtures.filter((f) => kineticHungIds.has(f.id)), w, h, d, s);
  }
  const platforms: ShadowPlatform[] = [];
  const oriented: ShadowOriented[] = [];
  const kineticPieces = set.filter(
    (p) => kineticIds.has(p.id) || (!!p.fixtureId && kineticHungIds.has(p.fixtureId)),
  );
  if (kineticPieces.length) {
    const fixtures = new Map(show.fixtures.map((f) => [f.id, f]));
    appendSetPieces(mesh, show, kineticPieces, fixtures, platforms, oriented);
  }
  const shadows =
    platforms.length || oriented.length
      ? finalizeShadows(
          staticBase.baseCasters,
          [...staticBase.staticPlatforms, ...platforms],
          [...staticBase.staticOriented, ...oriented],
        )
      : staticBase.shadows;
  return {
    vertices: mesh.data.subarray(0, mesh.count * 10),
    indices: new Uint32Array(mesh.indices),
    shadows,
  };
}
