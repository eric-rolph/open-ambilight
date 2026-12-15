import { DOMParser, onWarningStopParsing, type Element } from '@xmldom/xmldom';
import { type Show, type Fixture, type Venue, validateRig } from './model';
import { autoPatch } from './patch';
import { fixture } from './presets';

const ns = 'http://schemas.malighting.de/grandma2/xml/MA';
const maxBytes = 16 * 1024 * 1024;
const invalid = (s: string) => Error('grandMA2 · ' + s);
const axes = ['x', 'y', 'z'] as const;
type Axis = (typeof axes)[number];
type Span = { value: number; start: number; end: number };
type Mount = { id: string; name: string; number: number; label: string; point: Record<Axis, Span> };
const children = (el: Element, tag: string) =>
  Array.from(el.childNodes).filter(
    (x): x is Element => x.nodeType === 1 && x.nodeName === tag && (x as Element).namespaceURI === ns,
  );

function index(el: Element, key: string) {
  const s = el.getAttribute(key);
  if (!s || !/^(0|[1-9]\d{0,8})$/.test(s)) throw invalid('Missing or invalid ' + key + '.');
  return Number(s);
}

// A source discriminator for offline edit matching. Fixture and channel numbers
// can repeat across unrelated shows. Exclude only editable coordinate tokens so
// a previously saved copy can itself be edited or compared against the original.
function fingerprint(text: string, tokens: Span[]) {
  let hash = 2166136261;
  let last = 0;
  function add(end: number) {
    for (let i = last; i < end; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  }
  for (const token of tokens.sort((a, b) => a.start - b.start)) {
    if (token.start < last) throw invalid('Overlapping XML coordinates.');
    add(token.start);
    last = token.end;
  }
  add(text.length);
  return (hash >>> 0).toString(16);
}

function decode(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > maxBytes) throw invalid('Choose a layer XML file up to 16 MiB.');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const bom = text.startsWith('\uFEFF') ? 1 : 0;
  const xml = text.slice(bom);
  const declared = xml.match(/^<\?xml\s+[^?]*encoding\s*=\s*["']([^"']+)["']/i)?.[1];
  if ((declared && !/^utf-?8$/i.test(declared)) || /<!\s*(?:ENTITY|DOCTYPE)|\x00/i.test(xml))
    throw invalid('Use UTF-8 XML without DTDs or custom entities.');
  let tags = 0;
  for (const c of xml) if (c === '<' && ++tags > 400000) throw invalid('XML exceeds the structural limit.');
  const lines = [bom];
  for (const m of xml.matchAll(/\r[\n\u0085]|[\r\n\u0085\u2028\u2029]/g)) {
    if (lines.length > 1000000) throw invalid('Too many XML lines.');
    lines.push(bom + m.index + m[0].length);
  }
  const root = new DOMParser({ locator: true, onError: onWarningStopParsing }).parseFromString(
    xml,
    'application/xml',
  ).documentElement;
  if (!root || root.nodeName !== 'MA' || root.namespaceURI !== ns || root.getAttribute('major_vers') !== '3')
    throw invalid('Choose a grandMA2 3.x layer XML export.');
  const layers = children(root, 'Layer');
  if (!layers.length) throw invalid('Export fixture layers, not a fixture type or console backup.');
  const tokens: Span[] = [];
  function coordinate(location: Element, key: Axis): Span {
    const attr = location.getAttributeNode(key);
    if (
      !attr ||
      attr.value.length > 40 ||
      !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(attr.value) ||
      Math.abs(Number(attr.value)) > 1000
    )
      throw invalid('Check the ' + key + ' coordinate of each Location.');
    // xmldom points to the opening quote after newline normalization. Verify
    // the original literal before constructing any byte-preserving replacement.
    const start = lines[(attr.lineNumber ?? 0) - 1] + (attr.columnNumber ?? 0);
    const end = start + attr.value.length,
      quote = text[start - 1];
    if ((quote !== '"' && quote !== "'") || text[end] !== quote || text.slice(start, end) !== attr.value)
      throw invalid('Use literal numbers for Location attributes.');
    const token = { start, end, value: Number(attr.value) };
    tokens.push(token);
    return token;
  }
  const units: Mount[] = [];
  const ids = new Set<string>(),
    layerIds = new Set<number>();
  let skipped = 0,
    multi = 0,
    copies = 0;
  for (const layer of layers) {
    const li = index(layer, 'index');
    if (layerIds.has(li)) throw invalid('Duplicate layer index.');
    layerIds.add(li);
    for (const f of children(layer, 'Fixture')) {
      const mount = 'L' + li + '-' + index(f, 'index');
      if (ids.has(mount)) throw invalid('Duplicate fixture index within a layer.');
      ids.add(mount);
      if (ids.size > 8192) throw invalid('Choose up to 8,192 fixtures.');
      const sub = children(f, 'SubFixture');
      const absolute = sub.length === 1 ? children(sub[0], 'AbsolutePosition') : [];
      if (sub.length > 1 || children(f, 'AbsolutePosition').length) {
        multi++;
        continue;
      }
      if (!absolute.length) {
        skipped++;
        continue;
      }
      const locations = children(absolute[0], 'Location');
      if (absolute.length !== 1 || locations.length !== 1)
        throw invalid('Ambiguous AbsolutePosition on ' + mount + '.');
      const fid = f.hasAttribute('fixture_id') ? index(f, 'fixture_id') : 0;
      const cid = f.hasAttribute('channel_id') ? index(f, 'channel_id') : 0;
      if (!fid && !cid) throw invalid('Expected a fixture or channel number on ' + mount + '.');
      const label = [fid ? 'F' + fid : '', cid ? 'C' + cid : ''].filter(Boolean).join('/');
      const copy = ['true', '1'].includes(f.getAttribute('is_multipatch') ?? '');
      if (copy) copies++;
      const name = [
        label + (copy ? ' copy ' + mount : ''),
        f.getAttribute('name'),
        layer.getAttribute('name'),
        children(f, 'FixtureType')[0]?.getAttribute('name'),
      ]
        .filter(Boolean)
        .join(' · ')
        .replace(/[\x00-\x1f]/g, ' ')
        .slice(0, 240);
      const loc = locations[0];
      units.push({
        id: mount + '-' + label.replace('/', '-'),
        label,
        number: fid || cid,
        name,
        point: { x: coordinate(loc, 'x'), y: coordinate(loc, 'y'), z: coordinate(loc, 'z') },
      });
    }
  }
  if (!units.length)
    throw invalid(
      'No single-instance fixture positions. Choose a layer with explicit SubFixture absolute XYZ.',
    );
  const key = fingerprint(text, tokens);
  for (const u of units) u.id = 'ma2-' + key + '-' + u.id;
  const warnings = [
    'XYZ reference only. F denotes fixture ID and C denotes channel ID. Studio uses disabled placeholders and synthetic addresses. Verify axis orientation and scale.',
    'Save updates only mount coordinates. Patch, modes, rotations and programming stay in the source XML. Verify a copy offline before use.',
  ];
  if (skipped || multi)
    warnings.push(
      'Preserved in XML only · ' +
        skipped +
        ' without an absolute position, ' +
        multi +
        ' with multiple instances or parent transforms.',
    );
  if (copies)
    warnings.push(
      copies + ' multipatch copies are separate mounts for positioning. No channel links are created.',
    );
  return { units, warnings, text };
}

export function readMa2(file: Uint8Array): { fixtures: Fixture[]; venue: Venue; warnings: string[] } {
  const { units, warnings } = decode(file);
  const floor = Math.min(0, ...units.map((u) => u.point.z.value));
  const size = (key: 'x' | 'y') => 2 * Math.max(...units.map((u) => Math.abs(u.point[key].value))) + 2;
  const venue: Venue = {
    width: size('x'),
    depth: size('y'),
    height: Math.max(0, ...units.map((u) => u.point.z.value)) - floor + 1,
    ...(floor < 0 ? { mvrFloorMm: floor * 1000 } : {}),
  };
  const fixtures = autoPatch(
    units.map(({ id, label, number, name, point }) =>
      fixture(
        'spot',
        'truss',
        0.5 + point.x.value / venue.width,
        1 - (point.z.value - floor) / venue.height,
        0.5 + point.y.value / venue.depth,
        {
          id,
          name,
          enabled: false,
          watts: 0,
          profile: 'dimmer',
          mvr: { sourceId: id, fixtureId: label, fixtureIdNumeric: number },
        },
      ),
    ),
  );
  validateRig(fixtures, venue);
  return { fixtures, venue, warnings };
}

export function saveMa2(show: Show, template: Uint8Array): Uint8Array<ArrayBuffer> {
  validateRig(show.fixtures, show.venue);
  const { units, text } = decode(template);
  const fixtures = new Map(show.fixtures.map((f) => [f.id, f]));
  const mismatch = () =>
    invalid('Use the same layer XML and the complete, unchanged set of mount identifiers.');
  if (fixtures.size !== units.length) throw mismatch();
  const edits: { span: Span; value: string }[] = [];
  const v = show.venue;
  for (const u of units) {
    const f = fixtures.get(u.id);
    if (!f || f.mvr?.sourceId !== u.id || f.mvr.fixtureIdNumeric !== u.number || f.mvr.fixtureId !== u.label)
      throw mismatch();
    const world = {
      x: (f.x - 0.5) * v.width,
      y: (f.depth - 0.5) * v.depth,
      z: (1 - f.y) * v.height + (v.mvrFloorMm ?? 0) / 1000,
    };
    for (const axis of axes) {
      const span = u.point[axis];
      if (Math.abs(span.value - world[axis]) >= 1e-9)
        edits.push({ span, value: String(Number(world[axis].toFixed(9))) });
    }
  }
  if (!edits.length) return new Uint8Array(template);
  const parts: string[] = [];
  let last = 0;
  for (const { span, value } of edits.sort((a, b) => a.span.start - b.span.start)) {
    parts.push(text.slice(last, span.start), value);
    last = span.end;
  }
  const result = new TextEncoder().encode(parts.join('') + text.slice(last));
  // Re-open, including Studio's size constraints, before returning the copy.
  readMa2(result);
  return result;
}
