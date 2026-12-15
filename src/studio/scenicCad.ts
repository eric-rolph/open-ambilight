import type { Show, Venue } from './model';
import {
  createPiece,
  maxTriangles,
  origin,
  triangles,
  validateSet,
  type Point3,
  type SetPiece,
} from './scenic';
import { readGLTF, writeGLB } from './scenicGltf';

export const maxCadBytes = 12 * 1024 * 1024;
const readNumber = (s: string) => {
  const n = Number(s);
  if (!s || !Number.isFinite(n) || Math.abs(n) > 1e8) throw Error('Invalid or out-of-range CAD coordinate.');
  return n;
};
type Face = (a: Point3, b: Point3, c: Point3) => void;

function parseObj(text: string, face: Face) {
  const vertices: Point3[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split('#', 1)[0].trim();
    if (!/^[vf]\s/.test(line)) continue;
    if (line.length > 8192) throw Error('Split long OBJ faces before importing.');
    const [op, ...args] = line.split(/\s+/);
    if (op === 'v') {
      if (args.length < 3 || vertices.length >= maxTriangles * 3)
        throw Error('Invalid or oversized OBJ vertex list.');
      const [x, y, z] = args.slice(0, 3).map(readNumber);
      vertices.push([x, y, -z]);
    } else {
      if (args.length < 3 || args.length > 256) throw Error('OBJ faces need 3–256 vertices.');
      const points = args.map((token) => {
        const key = token.split('/', 1)[0];
        const i = Number(key);
        const p = vertices[i < 0 ? vertices.length + i : i - 1];
        if (!/^-?\d+$/.test(key) || !p) throw Error('Invalid OBJ vertex index.');
        return p;
      });
      // OBJ faces are conventionally convex. Refuse concave n-gons instead
      // of silently drawing a fan outside a wall or window cutout.
      if (points.length > 3) {
        let normal: Point3 | undefined;
        for (let i = 0; i < points.length; i++) {
          const a = points[i],
            b = points[(i + 1) % points.length],
            c = points[(i + 2) % points.length];
          const u = b.map((x, j) => x - a[j]),
            v = c.map((x, j) => x - b[j]);
          const n: Point3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
          if (!normal && Math.hypot(...n) > 1e-14) normal = n;
          else if (normal && normal.reduce((s, x, j) => s + x * n[j], 0) < 0)
            throw Error('Triangulate concave OBJ faces before importing.');
        }
      }
      for (let j = 2; j < points.length; j++) face(points[0], points[j], points[j - 1]);
    }
  }
}

function parseDxf(text: string, face: Face) {
  const lines = text.trim().split(/\r?\n/);
  let entities = false,
    section = false;
  let group: Map<number, string> | undefined;
  const finish = () => {
    if (!group) return;
    const g = group;
    const corner = (n: number): Point3 =>
      [10 + n, 30 + n, 20 + n].map((i) => readNumber(g.get(i) ?? '')) as Point3;
    const [a, b, c] = [0, 1, 2].map(corner);
    face(a, c, b);
    if (g.has(13)) {
      const d = corner(3);
      if (d.some((x, i) => x !== c[i])) face(a, d, c);
    }
    group = undefined;
  };
  for (let i = 0; i < lines.length; i += 2) {
    const code = Number(lines[i].trim()),
      value = lines[i + 1]?.trim();
    if (!Number.isInteger(code) || value === undefined) throw Error('Expected ASCII DXF code/value pairs.');
    if (code === 0) {
      finish();
      const type = value.toUpperCase();
      section = type === 'SECTION';
      if (section || type === 'ENDSEC') entities = false;
      if (entities && type === '3DFACE') group = new Map();
    } else if (section && code === 2) {
      entities = value.toUpperCase() === 'ENTITIES';
      section = false;
    } else if (group && code >= 10 && code <= 33) group.set(code, value);
  }
  finish();
}

export type CadOptions = { unit?: number; keepPosition?: boolean };
export function cadScale(unit = 1) {
  if (![1, 0.001, 0.01, 0.3048, 0.0254].includes(unit))
    throw Error('Choose metres, millimetres, centimetres, feet or inches.');
  return unit;
}
export function readCadText(data: ArrayBuffer) {
  if (!data.byteLength || data.byteLength > maxCadBytes)
    throw Error('Choose a nonempty CAD file up to 12 MiB.');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  let records = 0;
  for (let i = 0; i < text.length; i++)
    if (text.charCodeAt(i) === 10 && ++records > 720000) throw Error('Too many CAD records.');
  return text;
}
export function importCAD(name: string, data: ArrayBuffer, venue: Venue, options: CadOptions = {}): SetPiece {
  if (!data.byteLength || data.byteLength > maxCadBytes)
    throw Error('Choose a nonempty CAD file up to 12 MiB.');
  const ext = name.split('.').at(-1)?.toLowerCase();
  const gltf = ext === 'glb' || ext === 'gltf';
  const scale = gltf ? 1 : cadScale(options.unit);
  const min = [Infinity, Infinity, Infinity],
    max = min.map((n) => -n);
  const vertices: number[] = [],
    indices: number[] = [];
  const ids = new Map<string, number>();
  let faceCount = 0;
  const face: Face = (a, b, c) => {
    if (++faceCount > maxTriangles) throw Error('Simplify the mesh to 24,000 triangles before importing.');
    // Ignore padding facets and collinear triples that have no surface normal.
    const u = b.map((x, i) => x - a[i]),
      v = c.map((x, i) => x - a[i]);
    if (Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) === 0)
      return;
    for (const point of [a, b, c]) {
      const key = point.join(',');
      let id = ids.get(key);
      if (id === undefined) {
        id = ids.size;
        ids.set(key, id);
        point.forEach((x, i) => {
          const m = x * scale;
          if (!Number.isFinite(m) || Math.abs(m) > 1e8) throw Error('Invalid mesh coordinates.');
          min[i] = Math.min(min[i], m);
          max[i] = Math.max(max[i], m);
          vertices.push(m);
        });
      }
      indices.push(id);
    }
  };
  let doubleSided = false;
  if (gltf) doubleSided = readGLTF(data, ext === 'glb', face);
  else {
    const text = readCadText(data);
    if (ext === 'obj') parseObj(text, face);
    else if (ext === 'dxf') parseDxf(text, face);
    else throw Error('Choose an OBJ, ASCII DXF, GLB or embedded glTF file.');
  }
  if (!indices.length || vertices.length < 9)
    throw Error('No usable surfaces. Export faces, or 3DFACE entities for DXF.');
  const size = max.map((x, i) => Math.max(0.001, x - min[i]));
  if (size.some((n) => n > 1000.00001)) throw Error('Mesh exceeds 1,000 m. Check the source units.');
  const center = max.map((x, i) => (x + min[i]) / 2);
  for (let i = 0; i < vertices.length; i++) vertices[i] = (vertices[i] - center[i % 3]) / size[i % 3];
  const [width, height, depth] = size.map((n) => Math.min(n, 1000));
  const [x, y, z] = options.keepPosition ? center : [venue.width / 2, (max[1] - min[1]) / 2, venue.depth / 2];
  const piece = {
    ...createPiece('mesh', venue),
    x,
    y,
    z,
    width,
    height,
    depth,
    mesh: doubleSided ? { vertices, indices, doubleSided } : { vertices, indices },
    name:
      name
        .replace(/\.[^.]+$/, '')
        .replace(/[\x00-\x1f\x7f]/g, ' ')
        .trim()
        .slice(0, 128) || 'Imported mesh',
  };
  validateSet([piece], venue);
  return piece;
}

function faces(show: Show, emit: Face) {
  const fixtures = new Map(show.fixtures.map((f) => [f.id, f]));
  validateSet(show.set ?? [], show.venue);
  if (!show.set?.length) throw Error('Add at least one set piece before exporting.');
  for (const p of show.set) {
    const c = origin(p, show.venue, fixtures);
    if (!c) throw Error('Relink or detach ' + p.name + ' before exporting.');
    triangles(p, c, (a, b, c) => emit(a, c, b));
  }
}
const num = (v: number) => String(+v.toFixed(7));
export function exportOBJ(show: Show): string {
  const lines = ['# Open Ambilight scenery, metres, Y up'];
  let i = 1;
  faces(show, (...points) => {
    for (const [x, y, z] of points) lines.push('v ' + [x, y, -z].map(num).join(' '));
    lines.push(`f ${i} ${i + 1} ${i + 2}`);
    i += 3;
  });
  return lines.join('\n') + '\n';
}

export function exportDXF(show: Show): string {
  const lines = [
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$ACADVER',
    '1',
    'AC1009',
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES',
  ];
  faces(show, (a, b, c) => {
    lines.push('0', '3DFACE', '8', '0');
    [a, b, c, c].forEach(([x, y, z], i) =>
      lines.push(String(10 + i), num(x), String(20 + i), num(z), String(30 + i), num(y)),
    );
  });
  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\r\n') + '\r\n';
}

export function exportGLB(show: Show): ArrayBuffer {
  const positions: number[] = [];
  faces(show, (...points) => {
    for (const [x, y, z] of points) positions.push(x, y, -z);
  });
  return writeGLB(new Float32Array(positions), show.set?.some((p) => p.mesh?.doubleSided));
}
