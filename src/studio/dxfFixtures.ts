import { validateRig, type Fixture, type Show } from './model';
import { cadScale, readCadText } from './scenicCad';

// DXF world coordinates are right, upstage, elevation (unlike the preview).
type XYZ = [number, number, number];
type Entity = { kind: string; start: number; end: number };
type Options = {
  tag: string;
  match: 'id' | 'number' | 'mvr';
  unit?: number;
  center?: boolean;
  /** Coordinates of downstage left (or downstage center) in source drawing units. */
  origin?: XYZ;
  plan?: boolean;
  layer?: string;
};
const dxfUnits = new Map([
  [1, 0.0254],
  [2, 0.3048],
  [4, 0.001],
  [5, 0.01],
  [6, 1],
]);
const number = (n: number) => String(+n.toFixed(10));
const epsilon = 1e-7;
function mount(show: Show, f: Fixture, center = false): XYZ {
  return [
    (f.x - (center ? 0.5 : 0)) * show.venue.width,
    f.depth * show.venue.depth,
    (1 - f.y) * show.venue.height,
  ];
}

// Emit an R12 drawing with one marker block. The invisible identity tag
// survives resequencing in Studio, while the visible number aids plotting.
export function fixtureDxf(show: Show) {
  validateRig(show.fixtures, show.venue);
  if (!show.fixtures.length) throw Error('Add fixtures before exporting markers.');
  const lines: (string | number)[] = [];
  const add = (...values: (string | number)[]) => lines.push(...values);
  add(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSUNITS', 70, 6, 0, 'ENDSEC');
  const layer = (f: Fixture) => 'OA_' + f.group.toUpperCase();
  const layers = new Set(['0', ...show.fixtures.map(layer)]);
  add(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, layers.size);
  let color = 0;
  for (const name of layers) add(0, 'LAYER', 2, name, 70, 0, 62, color++ || 7, 6, 'CONTINUOUS');
  add(0, 'ENDTAB', 0, 'ENDSEC');
  add(0, 'SECTION', 2, 'BLOCKS', 0, 'BLOCK', 8, 0, 2, 'OA_FIXTURE', 70, 2);
  add(10, 0, 20, 0, 30, 0, 3, 'OA_FIXTURE');
  add(0, 'CIRCLE', 8, 0, 10, 0, 20, 0, 30, 0, 40, 0.18);
  const tags = ['FIXTURE_ID', 'NUMBER'];
  for (const tag of tags) {
    add(0, 'ATTDEF', 8, 0, 10, 0.2, 20, 0, 30, 0, 40, 0.18);
    add(1, '', 3, tag, 2, tag, 70, tag === 'NUMBER' ? 0 : 1);
  }
  add(0, 'ENDBLK', 8, 0, 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  show.fixtures.forEach((f, i) => {
    if (!/^[ -~]+$/.test(f.id) || f.id.trim() !== f.id)
      throw Error('Use printable ASCII fixture IDs without leading or trailing spaces.');
    const [x, y, z] = mount(show, f);
    add(0, 'INSERT', 8, layer(f), 2, 'OA_FIXTURE', 66, 1);
    add(10, number(x), 20, number(y), 30, number(z));
    for (const tag of tags) {
      add(0, 'ATTRIB', 8, layer(f), 10, number(x + 0.2), 20, number(y), 30, number(z));
      add(40, 0.18, 1, tag === 'NUMBER' ? i + 1 : f.id, 2, tag, 70, tag === 'NUMBER' ? 0 : 1);
    }
    add(0, 'SEQEND', 8, 0);
  });
  add(0, 'ENDSEC', 0, 'EOF');
  return lines.join('\r\n') + '\r\n';
}

// Keep raw lines (including each original terminator) so unknown entities,
// block definitions, handles and extended data are never serialized anew.
function parse(data: ArrayBuffer) {
  const text = readCadText(data);
  if (text.includes('\0')) throw Error('Use ASCII DXF or UTF-8 DXF.');
  const bom =
    new Uint8Array(data)[0] === 0xef && new Uint8Array(data)[1] === 0xbb && new Uint8Array(data)[2] === 0xbf;
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const get = (i: number) => lines[i]?.trim();
  const code = (i: number) => +get(i);
  const entities: Entity[] = [];
  const blocks = new Map<string, boolean>();
  const fail = () => {
    throw Error('Check DXF sections, group codes and EOF.');
  };
  let section = '',
    ended = false,
    model = false,
    unit: number | undefined;
  const starts: number[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    if (!/^\d{1,4}$/.test(get(i)) || i + 1 >= lines.length) fail();
    if (code(i) === 0) starts.push(i);
  }
  function fields(e: Entity, key: number) {
    const result: number[] = [];
    // A 102 group holds application-private codes, which may include point
    // numbers. They are not part of the block transform.
    let application = 0;
    for (let i = e.start + 2; i < e.end; i += 2) {
      if (code(i) === 102) {
        if (get(i + 1).startsWith('{')) application++;
        else if (get(i + 1).endsWith('}')) application--;
        if (application < 0) fail();
      } else if (!application && code(i) === key) result.push(i + 1);
    }
    if (application) fail();
    return result;
  }
  function value(e: Entity, key: number) {
    const entries = fields(e, key);
    if (entries.length > 1) throw Error('Repeated DXF group ' + key + '.');
    return entries.length ? get(entries[0]) : undefined;
  }
  function numeric(e: Entity, key: number, fallback?: number) {
    const field = value(e, key);
    if (field === undefined && fallback !== undefined) return fallback;
    if (
      !field ||
      !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(field) ||
      !Number.isFinite(+field) ||
      Math.abs(+field) > 1e12
    )
      throw Error('Missing or invalid DXF group ' + key + '.');
    return +field;
  }
  for (const [index, start] of starts.entries()) {
    const e = { start, kind: get(start + 1), end: starts[index + 1] ?? lines.length };
    if (ended) fail();
    if (e.kind === 'SECTION') {
      if (section || code(start + 2) !== 2) fail();
      section = get(start + 3);
      if (section === 'ENTITIES') {
        if (model) fail();
        model = true;
      }
      if (section === 'HEADER')
        for (let i = start + 4; i < e.end; i += 2) {
          if (code(i) === 9 && get(i + 1) === '$INSUNITS' && code(i + 2) === 70) {
            if (unit !== undefined) fail();
            unit = code(i + 3);
          }
        }
    } else if (e.kind === 'ENDSEC') {
      if (!section) fail();
      section = '';
    } else if (e.kind === 'EOF') {
      if (section || e.end !== start + 2) fail();
      ended = true;
    } else if (section === 'ENTITIES') entities.push(e);
    else if (section === 'BLOCKS' && e.kind === 'BLOCK') {
      const name = value(e, 2)?.toUpperCase();
      if (name)
        blocks.set(
          name,
          !blocks.has(name) && !name.startsWith('*') && !(numeric(e, 70, 0) & (1 | 4 | 8 | 16 | 32 | 64)),
        );
    }
  }
  if (!model || !ended) fail();
  return { lines, bom, blocks, unit, entities, fields, value, numeric };
}

export function reviewFixtureDxf(data: ArrayBuffer, show: Show, options: Options) {
  const { lines, bom, blocks, unit, entities, fields, value, numeric } = parse(data);
  const declared = unit === undefined ? undefined : dxfUnits.get(unit);
  if (!declared && options.unit === undefined)
    throw Error('No supported DXF units found. Choose source units and review again.');
  const scale = cadScale(options.unit ?? declared);
  const origin = options.origin ?? [0, 0, 0];
  if (origin.length !== 3 || origin.some((x) => !Number.isFinite(x) || Math.abs(x) > 1e12))
    throw Error('Check the drawing origin in source units.');
  const tag = options.tag.trim().toUpperCase();
  if (!tag || /\s/.test(tag)) throw Error('Choose one DXF attribute tag.');
  const layer = options.layer?.trim().toUpperCase();
  const identity = new Map<string, number>();
  function index(f: Fixture, i: number) {
    const id =
      options.match === 'number'
        ? String(i + 1)
        : options.match === 'mvr'
          ? f.mvr?.sourceId === f.id
            ? f.mvr.fixtureId
            : undefined
          : f.id;
    if (id) identity.set(id, identity.has(id) ? -1 : i);
  }
  show.fixtures.forEach(index);
  const rows: {
    id: string;
    name: string;
    layer: string;
    index: number;
    cad: XYZ;
    studio: XYZ;
    fixture: Fixture;
    points: { at: number[]; xyz: XYZ }[];
  }[] = [];
  const issues: string[] = [];
  const seen = new Set<string>();
  let unchanged = 0,
    ignored = 0;
  function point(e: Entity, key: number) {
    const xyz: XYZ = [numeric(e, key), numeric(e, key + 10), numeric(e, key + 20, 0)];
    return { at: [key, key + 10, key + 20].map((k) => fields(e, k)[0]), xyz };
  }
  for (let i = 0; i < entities.length; i++) {
    const insert = entities[i];
    if (insert.kind !== 'INSERT') continue;
    const attrs: Entity[] = [];
    while (entities[i + 1]?.kind === 'ATTRIB') attrs.push(entities[++i]);
    const sourceLayer = value(insert, 8) ?? '0';
    if (
      !attrs.length ||
      (layer && sourceLayer.toUpperCase() !== layer) ||
      numeric(insert, 67, 0) !== 0 ||
      (value(insert, 410) ?? 'Model').toUpperCase() !== 'MODEL'
    ) {
      ignored++;
      continue;
    }
    if (numeric(insert, 66, 0) !== 1 || entities[i + 1]?.kind !== 'SEQEND')
      throw Error('Incomplete DXF attribute sequence.');
    const tagged = attrs.filter((a) => value(a, 2)?.toUpperCase() === tag);
    if (!tagged.length) {
      ignored++;
      continue;
    }
    if (tagged.length !== 1)
      throw Error('Repeated ' + tag + ' tag on one block. Choose another layer or tag.');
    const id = value(tagged[0], 1);
    if (!id) {
      issues.push('Blank ' + tag);
      continue;
    }
    if (seen.has(id)) throw Error('Duplicate ' + tag + ' value ' + id + '. Narrow the source layer.');
    seen.add(id);
    const row = identity.get(id);
    if (row === undefined || row < 0) {
      issues.push(id + (row === undefined ? ' · no match' : ' · ambiguous in show'));
      continue;
    }
    try {
      if (
        !blocks.get(value(insert, 2)?.toUpperCase() ?? '') ||
        numeric(insert, 70, 1) !== 1 ||
        numeric(insert, 71, 1) !== 1
      )
        throw Error('Use a named local block with one insertion.');
      const points = [point(insert, 10)];
      for (const e of [insert, ...attrs]) {
        if (numeric(e, 210, 0) !== 0 || numeric(e, 220, 0) !== 0 || numeric(e, 230, 1) !== 1)
          throw Error('Unsupported extrusion direction.');
        if (e === insert) continue;
        if (fields(e, 101).length || fields(e, 1).length !== 1) throw Error('Use single-line attributes.');
        points.push(point(e, 10));
        if ([11, 21, 31].some((k) => fields(e, k).length) || numeric(e, 72, 0) || numeric(e, 74, 0))
          points.push(point(e, 11));
      }
      const f = show.fixtures[row],
        studio = mount(show, f, options.center);
      const cad = points[0].xyz.map((x, i) => (x - origin[i]) * scale) as XYZ;
      if (options.plan) cad[2] = studio[2];
      if (cad.every((x, i) => Math.abs(x - studio[i]) < epsilon)) {
        unchanged++;
        continue;
      }
      const normalized = [
        cad[0] / show.venue.width + (options.center ? 0.5 : 0),
        cad[1] / show.venue.depth,
        1 - cad[2] / show.venue.height,
      ];
      if (normalized.some((x) => x < -1e-10 || x > 1 + 1e-10))
        throw Error('Outside venue. Check units and origin.');
      const [x, depth, y] = normalized.map((x) => Math.max(0, Math.min(1, x)));
      rows.push({
        id,
        name: f.name,
        layer: sourceLayer,
        index: row,
        cad,
        studio,
        fixture: { ...f, x, depth, y: options.plan ? f.y : y },
        points,
      });
    } catch (err) {
      issues.push(id + ' · ' + (err as Error).message);
    }
  }
  const chosen = (ids: Set<string>) => {
    const result = rows.filter((r) => ids.has(r.id));
    if (!result.length || result.length !== ids.size) throw Error('Select valid fixture changes first.');
    return result;
  };
  return {
    rows,
    issues,
    unchanged,
    ignored,
    scale,
    apply(ids: Set<string>) {
      const fixtures = show.fixtures.slice();
      for (const r of chosen(ids)) fixtures[r.index] = r.fixture;
      validateRig(fixtures, show.venue);
      return fixtures;
    },
    revise(ids: Set<string>) {
      const out = lines.slice();
      for (const r of chosen(ids)) {
        for (const { at, xyz } of r.points)
          for (let axis = 0; axis < 3; axis++) {
            const delta = r.studio[axis] - r.cad[axis];
            if (Math.abs(delta) < epsilon) continue;
            const val = number(xyz[axis] + delta / scale);
            const pos = at[axis];
            if (pos !== undefined) out[pos] = out[pos].replace(/\S+/, val);
            else {
              // Optional Z was absent. Insert it immediately after its Y.
              const y = at[1],
                nl = lines[y].endsWith('\r\n') ? '\r\n' : '\n';
              out[y] += ' ' + (+lines[y - 1].trim() + 10) + nl + val + nl;
            }
          }
      }
      const bytes = new TextEncoder().encode((bom ? '\ufeff' : '') + out.join(''));
      const check = reviewFixtureDxf(bytes.buffer, show, options);
      if (check.unchanged !== unchanged + ids.size || check.rows.length !== rows.length - ids.size)
        throw Error('Revised DXF did not verify.');
      return bytes.buffer;
    },
  };
}
