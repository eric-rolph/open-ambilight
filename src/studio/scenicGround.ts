import type { Venue } from './model';
import { createPiece, maxPieces, validateSet, type SetPiece } from './scenic';
import { cadScale, readCadText, type CadOptions } from './scenicCad';

export type GroundOptions = CadOptions & {
  height?: number;
  thickness?: number;
  layer?: string;
  existing?: SetPiece[];
};
type XY = [number, number];
type RecordGroup = Map<number, string[]>;
const read = (s: string) => {
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s) || Math.abs(+s) > 1e8)
    throw Error('Check the DXF coordinates and numeric fields.');
  return +s;
};

// Ground plans need repeated vertex fields. Keep the independent 3DFACE
// importer intact, including its behavior for mixed 2D and 3D drawings.
function readEntities(
  text: string,
  units: (code: number) => void,
  emit: (type: string, fields: RecordGroup, overflow: boolean) => void,
) {
  if (text.includes('\0')) throw Error('Export an ASCII DXF ground plan.');
  const lines = text.trim().split(/\r?\n/);
  let entities = false,
    section = false,
    header = false,
    insUnits = false,
    overflow = false,
    type = '',
    fields: RecordGroup = new Map();
  for (let i = 0; i < lines.length; i += 2) {
    const code = lines[i].trim(),
      v = lines[i + 1]?.trim();
    if (!/^\d{1,4}$/.test(code) || v === undefined) throw Error('Expected ASCII DXF code/value pairs.');
    const k = +code;
    if (!k) {
      if (type) emit(type, fields, overflow);
      overflow = header = insUnits = false;
      type = '';
      const tag = v.toUpperCase();
      if (entities) {
        if (tag === 'ENDSEC') entities = false;
        else if (!tag || tag === 'EOF' || tag === 'SECTION') throw Error('Incomplete DXF ENTITIES section.');
        else {
          type = tag;
          fields = new Map();
        }
      }
      section = tag === 'SECTION';
    } else if (section && k === 2) {
      entities = v.toUpperCase() === 'ENTITIES';
      header = v.toUpperCase() === 'HEADER';
      section = false;
    } else if (header && k === 9) {
      insUnits = v.toUpperCase() === '$INSUNITS';
    } else if (header && insUnits && k === 70) {
      units(read(v));
      insUnits = false;
    } else if ((type === 'LINE' || type === 'LWPOLYLINE') && k <= 230) {
      const items = fields.get(k) ?? [];
      if (items.length > maxPieces) {
        overflow = true;
        continue;
      }
      items.push(v);
      fields.set(k, items);
    }
  }
  if (entities) throw Error('Incomplete DXF ENTITIES section.');
}

export function importGroundPlan(name: string, data: ArrayBuffer, venue: Venue, options: GroundOptions = {}) {
  if (!/\.dxf$/i.test(name)) throw Error('Choose an ASCII DXF ground plan.');
  let scale = cadScale(options.unit);
  let sourceUnits = options.unit === undefined ? 'Assumed metres' : '';
  const setUnits = (code: number) => {
    if (options.unit !== undefined || !code) return;
    const units = new Map<number, [number, string]>([
      [1, [0.0254, 'inches']],
      [2, [0.3048, 'feet']],
      [4, [0.001, 'mm']],
      [5, [0.01, 'cm']],
      [6, [1, 'm']],
    ]);
    const unit = units.get(code);
    if (!unit) throw Error('Unsupported DXF insertion units. Choose source units manually.');
    if (pieces.length) throw Error('DXF units must precede the plan entities.');
    scale = unit[0];
    sourceUnits = 'DXF ' + unit[1];
  };
  const { height = 2.4, thickness = 0.12, existing = [] } = options;
  if (![height, thickness].every((n) => Number.isFinite(n) && n >= 0.001 && n <= 1000))
    throw Error('Set height and thickness between 0.001 and 1,000 metres.');
  const filter = options.layer?.trim().toLowerCase();
  const names = new Set(existing.map((p) => p.name.toLowerCase()));
  const pieces: SetPiece[] = [];
  const counts = new Map<string, number>();
  let skipped = 0;
  const skip = (reason: string) => {
    skipped++;
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  };
  let x0 = Infinity,
    z0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    z1 = -Infinity,
    y1 = -Infinity;
  const segment = (layer: string, [ax, az]: XY, [bx, bz]: XY, elevation: number) => {
    const dx = (bx - ax) * scale,
      dz = (bz - az) * scale;
    const width = Math.hypot(dx, dz);
    if (width < 0.001) return skip('short segments');
    if (width > 1000) throw Error('A segment exceeds 1,000 m. Check source units.');
    if (existing.length + pieces.length >= maxPieces)
      throw Error(`Set limit of ${maxPieces} pieces. Import a single layer or simplify the drawing.`);
    const x = ((ax + bx) * scale) / 2,
      z = ((az + bz) * scale) / 2,
      y = elevation * scale + height / 2;
    let n = 1,
      label = '';
    do {
      label = layer.slice(0, 119) + ' · ' + n++;
    } while (names.has(label.toLowerCase()));
    names.add(label.toLowerCase());
    // The local panel X axis maps to (cos(yaw), -sin(yaw)) in Studio's XZ plane.
    pieces.push({
      ...createPiece('panel', venue),
      name: label,
      x,
      y,
      z,
      width,
      height,
      depth: thickness,
      yaw: (-Math.atan2(dz, dx) * 180) / Math.PI,
    });
    const halfX = (Math.abs(dx) + (Math.abs(dz) * thickness) / width) / 2;
    const halfZ = (Math.abs(dz) + (Math.abs(dx) * thickness) / width) / 2;
    x0 = Math.min(x0, x - halfX);
    x1 = Math.max(x1, x + halfX);
    z0 = Math.min(z0, z - halfZ);
    z1 = Math.max(z1, z + halfZ);
    y0 = Math.min(y0, y - height / 2);
    y1 = Math.max(y1, y + height / 2);
  };
  readEntities(readCadText(data), setUnits, (type, g, overflow) => {
    if (type !== 'LINE' && type !== 'LWPOLYLINE')
      return skip(
        type === 'INSERT'
          ? 'blocks'
          : type === 'ARC' || type === 'CIRCLE'
            ? 'arcs/circles'
            : 'other entities',
      );
    const field = (k: number, def?: number) => {
      const values = g.get(k);
      if (!values && def !== undefined) return def;
      if (values?.length !== 1) throw Error(`Check ${type} group ${k} in the ground plan.`);
      return read(values[0]);
    };
    const layer = (g.get(8)?.[0] ?? '0').replace(/[\x00-\x1f\x7f\u2028\u2029]/g, ' ').trim() || '0';
    if (filter && layer.toLowerCase() !== filter) return skip('other layers');
    if (overflow) throw Error('Simplify the polyline to at most 256 segments.');
    if (field(67, 0) !== 0 || field(60, 0) !== 0 || field(62, 256) < 0) return skip('paper or hidden');
    if (field(210, 0) !== 0 || field(220, 0) !== 0 || field(230, 1) !== 1 || field(39, 0) !== 0)
      return skip('extruded');
    if (type === 'LINE') {
      const elevation = field(30, 0);
      if (elevation !== field(31, 0)) return skip('sloping lines');
      segment(layer, [field(10), field(20)], [field(11), field(21)], elevation);
      return;
    }
    const points = field(90),
      flags = field(70, 0);
    const xs = g.get(10) ?? [],
      zs = g.get(20) ?? [];
    if (points < 2 || points !== xs.length || points !== zs.length)
      throw Error('Check LWPOLYLINE vertex counts.');
    if (![0, 1, 128, 129].includes(flags)) return skip('polyline flags');
    if (g.get(42)?.some((v) => read(v) !== 0)) return skip('curved polylines');
    const vertices = xs.map((v, i): XY => [read(v), read(zs[i])]);
    const elevation = field(38, 0);
    for (let i = 1; i < points; i++) segment(layer, vertices[i - 1], vertices[i], elevation);
    if (flags & 1 && points > 2 && vertices[0].some((v, k) => v !== vertices[points - 1][k]))
      segment(layer, vertices[points - 1], vertices[0], elevation);
  });
  const reasons = [...counts].map(([key, count]) => count + ' ' + key).join(', ');
  if (!pieces.length)
    throw Error(
      'No straight plan segments' +
        (filter ? ' on that layer' : '') +
        '. ' +
        (reasons ? 'Skipped ' + reasons + '. ' : '') +
        'Export LINE or straight LWPOLYLINE in model space.',
    );
  if (Math.max(x1 - x0, z1 - z0, y1 - y0) > 1000.00001)
    throw Error('Ground plan spans over 1,000 m. Check units or import a smaller layer.');
  const dx = options.keepPosition ? 0 : (venue.width - x0 - x1) / 2;
  const dz = options.keepPosition ? 0 : (venue.depth - z0 - z1) / 2;
  const dy = options.keepPosition ? 0 : -y0;
  for (const p of pieces) {
    p.x += dx;
    p.z += dz;
    p.y += dy;
  }
  validateSet([...existing, ...pieces], venue);
  const outside =
    x0 + dx < -1e-7 ||
    z0 + dz < -1e-7 ||
    y0 + dy < -1e-7 ||
    x1 + dx > venue.width + 1e-7 ||
    z1 + dz > venue.depth + 1e-7 ||
    y1 + dy > venue.height + 1e-7;
  return { pieces, skipped, reasons, outside, sourceUnits };
}
