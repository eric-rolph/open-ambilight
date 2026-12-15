import { strToU8 } from 'fflate';
import { writeGLB } from './scenicGltf';
import { zoomRange } from './touring';
import type { EquipmentBody } from './equipment';
import type { Personality } from './personalities';

// Original, brand-independent moving symbols. Sections are in millimetres
// around each part's pivot, in the right-handed GDTF frame, Z up.
type Point = [number, number, number];
type Ring = Point[];
type Solid = Ring[];
const sides = 12;
const round = (radius: number, z: number): Ring =>
  Array.from({ length: sides }, (_, i) => {
    const a = (i * 2 * Math.PI) / sides;
    return [Math.round(radius * Math.cos(a)), Math.round(radius * Math.sin(a)), z];
  });
function bevel(w: number, d: number, z: number, r: number, x = 0): Ring {
  const a = w / 2,
    b = d / 2;
  return [
    [a - r, b],
    [r - a, b],
    [-a, b - r],
    [-a, r - b],
    [r - a, -b],
    [a - r, -b],
    [a, r - b],
    [a, b - r],
  ].map(([u, v]) => [u + x, v, z]);
}
function shell(solids: Solid[], raw?: number[]) {
  const xyz: number[] = [];
  const vertex = ([x, y, z]: Point) =>
    raw ? raw.push(x / 1000, y / 1000, z / 1000) : xyz.push(x / 1000, z / 1000, -y / 1000);
  for (const rings of solids) {
    const first = rings[0],
      last = rings.at(-1)!;
    for (let i = 1; i + 1 < first.length; i++) {
      vertex(first[0]);
      vertex(first[i]);
      vertex(first[i + 1]);
      vertex(last[0]);
      vertex(last[i + 1]);
      vertex(last[i]);
    }
    for (let j = 1; j < rings.length; j++) {
      const a = rings[j - 1],
        b = rings[j];
      for (let i = 0; i < a.length; i++) {
        const next = (i + 1) % a.length;
        vertex(a[i]);
        vertex(b[i]);
        vertex(b[next]);
        vertex(a[i]);
        vertex(b[next]);
        vertex(a[next]);
      }
    }
  }
  if (raw) return new Uint8Array(0);
  return new Uint8Array(writeGLB(new Float32Array(xyz)));
}

// Project each solid separately so that the space between the yoke arms
// stays clear on the front elevation. Use the same points as the GLB.
type Pair = [number, number];
function outline(points: Pair[]) {
  points.sort(([x, y], [u, v]) => x - u || y - v);
  function chain() {
    const path: Pair[] = [];
    for (const p of points) {
      while (path.length >= 2) {
        const [x, y] = path.at(-2)!,
          [a, b] = path.at(-1)!;
        if ((a - x) * (p[1] - y) > (b - y) * (p[0] - x)) break;
        path.pop();
      }
      path.push(p);
    }
    return path.slice(0, -1);
  }
  const bottom = chain();
  points.reverse();
  return bottom.concat(chain());
}
function part(name: string, file: string, solids: Solid[], files: Record<string, Uint8Array>) {
  files['models/gltf/' + file + '.glb'] = shell(solids);
  const all = solids.flat(2);
  const extent = (k: number) => Math.max(...all.map((p) => p[k]));
  const w = extent(0) * 2,
    d = extent(1) * 2,
    top = extent(2),
    h = top - Math.min(...all.map((p) => p[2]));
  for (const [folder, width, height, project] of [
    ['svg', w, d, ([x, y]: Point) => [w / 2 + x, d / 2 - y] as Pair],
    ['svg_front', w, h, ([x, , z]: Point) => [w / 2 + x, top - z] as Pair],
    ['svg_side', d, h, ([, y, z]: Point) => [d / 2 + y, top - z] as Pair],
  ] as const) {
    const paths = solids.map((solid) => {
      const line = outline(solid.flat().map(project))
        .map((p) => p.join(' '))
        .join(' L');
      return '<path fill="#C8C8C8" stroke="#000000" stroke-width="2" d="M' + line + ' Z"/>';
    });
    files['models/' + folder + '/' + file + '.svg'] = strToU8(
      `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}">${paths.join('')}</svg>`,
    );
  }
  return `<Model Name="${name}" Length="${w / 1000}" Width="${d / 1000}" Height="${h / 1000}" PrimitiveType="Cube" File="${file}" SVGOffsetX="${w / 2}" SVGOffsetY="${d / 2}" SVGFrontOffsetX="${w / 2}" SVGFrontOffsetY="${top}" SVGSideOffsetX="${d / 2}" SVGSideOffsetY="${top}"/>`;
}

function design(wash: boolean) {
  const pan = 108,
    tilt = wash ? 282 : 372,
    lens = wash ? 112 : 265,
    radius = wash ? 146 : 105;
  const base: Solid[] = [
    [bevel(430, 250, 0, 26), bevel(430, 250, -70, 26), bevel(382, 218, -92, 26)],
    [round(97, -92), round(97, -pan)],
  ];
  const fork: Solid[] = [[bevel(425, 142, 0, 24), bevel(425, 142, -52, 24)]];
  for (const sign of [-1, 1]) {
    const x = sign * 194;
    fork.push([bevel(46, 142, -52, 12, x), bevel(46, 104, -tilt - 46, 12, x)]);
    // Bearing along +X. The permutation (X,Y,Z) → (Z,X,Y) preserves winding.
    fork.push([round(57, 33), round(57, -33)].map((r) => r.map(([u, v, w]) => [x + w, u, v - tilt])));
  }

  const barrel = wash
    ? [round(108, 116), round(151, 74), round(161, 0), round(161, -lens)]
    : [
        round(108, 197),
        round(154, 150),
        round(161, 0),
        round(118, -195),
        round(125, -223),
        round(125, -lens),
      ];
  return { pan, tilt, lens, radius, base, fork, barrel };
}

const stock = new Map<boolean, EquipmentBody>();
/** Render the same original solids that travel in the plot. No ZIP parsing on startup. */
export function stockBody(wash: boolean) {
  let model = stock.get(wash);
  if (model) return model;
  const { pan, tilt, lens, radius, base, fork, barrel } = design(wash);
  const parts: EquipmentBody['parts'] = [];
  function append(name: string, joint: 'pan' | 'tilt' | 'fixed', solids: Solid[], shift: number) {
    const vertices: number[] = [];
    shell(solids, vertices);
    for (let i = 2; i < vertices.length; i += 3) vertices[i] -= shift / 1000;
    parts.push({
      name,
      joint,
      source: 'primitive',
      vertices,
      indices: Array.from({ length: vertices.length / 3 }, (_, i) => i),
    });
  }
  append('Base', 'fixed', base, 0);
  append('Yoke', 'pan', fork, pan);
  append('Head', 'tilt', [barrel], pan + tilt);
  model = {
    name: wash ? 'Wash' : 'Profile',
    mode: 'Planning',
    parts,
    warnings: [],
    pan: { origin: [0, 0, -pan / 1000], axis: [0, 0, 1] },
    tilt: { origin: [0, 0, -(pan + tilt) / 1000], axis: [1, 0, 0] },
    beams: [
      {
        name: 'Lens',
        joint: 'tilt',
        origin: [0, 0, -(pan + tilt + lens + 1) / 1000],
        direction: [0, 0, -1],
        radius: radius / 1000,
      },
    ],
  };
  stock.set(wash, model);
  return model;
}
export function movingModel(p: Personality) {
  const wash = p.channels.some((c) => c.role === 'white');
  const files: Record<string, Uint8Array> = {};
  const { pan, tilt, lens, radius, base: plate, fork, barrel } = design(wash);
  const base = part('BaseBody', 'base', plate, files);
  const yoke = part('YokeBody', 'yoke', fork, files);
  const head = part('HeadBody', wash ? 'wash' : 'profile', [barrel], files);
  const aperture = `<Model Name="Aperture" Length="${radius / 500}" Width="${radius / 500}" Height="0.002" PrimitiveType="Cylinder"/>`;
  const offset = (depth: number) => `{1,0,0,0}{0,1,0,0}{0,0,1,${-depth / 1000}}{0,0,0,1}`;
  // Illustrative optical origin, independent of current fixture settings.
  const angle = p.channels.some((c) => c.role === 'zoom') ? Math.min(...zoomRange(p)) : 25;
  const geometry = `<Axis Name="Yoke" Model="YokeBody" Position="${offset(pan)}"><Axis Name="Head" Model="HeadBody" Position="${offset(tilt)}"><Beam Name="Lens" Model="Aperture" Position="${offset(lens + 1)}" BeamType="${wash ? 'Wash' : 'Spot'}" BeamAngle="${angle}" FieldAngle="${angle}" BeamRadius="${radius / 1000}"/></Axis></Axis>`;
  return { model: '<Models>' + base + yoke + head + aperture + '</Models>', files, geometry };
}
