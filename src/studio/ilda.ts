import { projectionLimits, type Dot } from './projection';

// ILDA Image Data Transfer Format, revision 011, sections 3–5. File exchange
// only. The projection editor owns one schematic XY outline per design.
export const ildByteLimit = 4_000_000;
const sizes = [8, 6, 3, 0, 10, 8];
export interface IldStroke {
  art: Dot[];
  closed: boolean;
  vertices: number;
  color?: string;
}
export interface IldFrame {
  name: string;
  projector: number;
  format: number;
  flattened: boolean;
  unknownColors: boolean;
  strokes: IldStroke[];
  isolated: number;
}

function same(a: Dot, b: Dot) {
  return a.x === b.x && a.y === b.y;
}

function distanceSquared(point: Dot, a: Dot, b: Dot) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const norm = dx * dx + dy * dy;
  const t = norm ? Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / norm)) : 0;
  return (point.x - a.x - t * dx) ** 2 + (point.y - a.y - t * dy) ** 2;
}

// Greedily split the segment with greatest error until the node budget is
// exhausted. This keeps both endpoints and sharp corners on unevenly sampled art.
function outline(points: Dot[], closed: boolean) {
  const limit = projectionLimits.points + Number(closed);
  if (points.length <= limit) return points.slice(0, points.length - Number(closed));
  const indices = [0, points.length - 1];
  while (indices.length < limit) {
    let worst = 0,
      candidate = 0,
      insertAt = 0;
    for (let k = 1; k < indices.length; k++) {
      const start = indices[k - 1],
        end = indices[k];
      for (let i = start + 1; i < end; i++) {
        const error = distanceSquared(points[i], points[start], points[end]);
        if (error > worst) {
          worst = error;
          candidate = i;
          insertAt = k;
        }
      }
    }
    if (!candidate) break;
    indices.splice(insertAt, 0, candidate);
  }
  if (closed) indices.pop();
  return indices.map((i) => points[i]);
}

function rgb(red: number, green: number, blue: number) {
  return '#' + ((red << 16) | (green << 8) | blue).toString(16).padStart(6, '0');
}

export function readIld(buffer: ArrayBuffer): IldFrame[] {
  if (buffer.byteLength > ildByteLimit) throw Error('Select an ILDA file up to 4 MB.');
  const bytes = new DataView(buffer);
  const frames: IldFrame[] = [];
  const palettes = new Map<number, string[]>();
  let offset = 0,
    records = 0,
    strokes = 0;
  while (offset + 32 <= bytes.byteLength) {
    if (bytes.getUint32(offset) !== 0x494c4441) throw Error('Missing ILDA file header.');
    const format = bytes.getUint8(offset + 7),
      size = sizes[format];
    if (!size) throw Error('Unsupported ILDA format ' + format + '. Use formats 0, 1, 2, 4 or 5.');
    const count = bytes.getUint16(offset + 24),
      projector = bytes.getUint8(offset + 30);
    const name = String.fromCharCode(...new Uint8Array(buffer, offset + 8, 8))
      .split('\0')[0]
      .replace(/[^\x20-\x7e]/g, '?')
      .trim();
    offset += 32;
    if (!count && format !== 2) {
      if (offset !== bytes.byteLength) throw Error('Unexpected data after the ILDA end marker.');
      if (!strokes) throw Error('No continuous visible stroke with at least two XY positions.');
      return frames;
    }
    records += count;
    if (records > 250_000 || frames.length >= 4096)
      throw Error('Choose a shorter sequence of up to 250,000 records and 4,096 frames.');
    if (offset + size * count > bytes.byteLength) throw Error('Truncated ILDA section.');
    if (format === 2) {
      if (count < 2 || count > 256) throw Error('Expected 2 to 256 ILDA palette entries.');
      const palette = [];
      for (let i = 0; i < count; i++, offset += size)
        palette.push(rgb(bytes.getUint8(offset), bytes.getUint8(offset + 1), bytes.getUint8(offset + 2)));
      palettes.set(projector, palette);
      continue;
    }
    const frame: IldFrame = {
      name,
      projector,
      format,
      flattened: format === 0 || format === 4,
      strokes: [],
      unknownColors: false,
      isolated: 0,
    };
    const palette = palettes.get(projector);
    let path: Dot[] = [],
      color: string | undefined;
    function finish() {
      if (path.length >= 2) {
        if (++strokes > 8192 || frame.strokes.length >= 1024)
          throw Error('Too many ILDA strokes. Split the artwork into smaller files.');
        const closed = path.length > 2 && same(path[0], path.at(-1)!);
        frame.strokes.push({
          art: outline(path, closed),
          closed,
          vertices: path.length - Number(closed),
          color,
        });
      } else if (path.length) frame.isolated++;
      path = [];
      color = undefined;
    }
    for (let i = 0; i < count; i++, offset += size) {
      const status = offset + (frame.flattened ? 6 : 4);
      const flags = bytes.getUint8(status);
      if (Boolean(flags & 0x80) !== (i === count - 1))
        throw Error('Invalid ILDA last-point flag in frame ' + (frames.length + 1) + '.');
      if (flags & 0x40) {
        finish();
        continue;
      }
      const sample =
        format < 2
          ? palette?.[bytes.getUint8(status + 1)]
          : rgb(bytes.getUint8(status + 3), bytes.getUint8(status + 2), bytes.getUint8(status + 1));
      if (!sample) frame.unknownColors = true;
      if (sample === '#000000') {
        finish();
        continue;
      }
      if (!path.length) color = sample;
      const dot = {
        x: (bytes.getInt16(offset) + 32768) / 65535,
        y: (32767 - bytes.getInt16(offset + 2)) / 65535,
      };
      if (!path.length || !same(dot, path.at(-1)!)) path.push(dot);
    }
    finish();
    frames.push(frame);
  }
  throw Error('ILDA file has no complete end marker.');
}

export function writeIld(art: Dot[], closed: boolean, color: string): ArrayBuffer {
  if (
    !Array.isArray(art) ||
    art.length < 2 ||
    art.length > projectionLimits.points ||
    typeof closed !== 'boolean' ||
    !/^#[0-9a-fA-F]{6}$/.test(color) ||
    color === '#000000'
  )
    throw Error('Choose a visible clip color and 2 to 24 outline nodes.');
  const path = art.map((p) => {
    if (![p.x, p.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1))
      throw Error('Outline outside drawing area.');
    return { x: Math.round(p.x * 65535) - 32768, y: 32767 - Math.round(p.y * 65535) };
  });
  if (path.every((p) => same(p, path[0]))) throw Error('The outline needs two distinct positions.');
  if (closed && !same(path[0], path.at(-1)!)) path.push(path[0]);
  const points = [path[0], ...path, path.at(-1)!];
  const buffer = new ArrayBuffer(64 + points.length * 8);
  const bytes = new DataView(buffer);
  for (const offset of [0, buffer.byteLength - 32]) {
    bytes.setUint32(offset, 0x494c4441);
    bytes.setUint8(offset + 7, 5);
  }
  new Uint8Array(buffer, 8, 16).set(new TextEncoder().encode('PREVIEW OPENAMBI'));
  bytes.setUint16(24, points.length);
  bytes.setUint16(28, 1);
  const value = Number.parseInt(color.slice(1), 16);
  points.forEach((p, i) => {
    const offset = 32 + i * 8;
    bytes.setInt16(offset, p.x);
    bytes.setInt16(offset + 2, p.y);
    if (!i || i === points.length - 1) bytes.setUint8(offset + 4, i ? 0xc0 : 0x40);
    else {
      bytes.setUint8(offset + 5, value);
      bytes.setUint8(offset + 6, value >> 8);
      bytes.setUint8(offset + 7, value >> 16);
    }
  });
  return buffer;
}
