/**
 * Fixture exchange subset of DIN SPEC 15801, MVR 1.6.
 * https://github.com/mvrdevelopment/spec/blob/main/mvr-spec.md
 *
 * Exports a fresh rig. No meshes, GDTFs, or vendor-specific data are copied.
 * Standard XML fields own placement and patch. UserData only supplies controls
 * missing from that model, so another editor can move and repatch fixtures.
 */
import { DOMParser, onWarningStopParsing, type Element } from '@xmldom/xmldom';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { v5 as uuidV5 } from 'uuid';
import { roles, validateRig, type Fixture, type Venue } from './model';

const FILE = 'GeneralSceneDescription.xml';
const PROVIDER = 'Open Ambilight';
const NS = 'bf19c2cd-4161-5d6d-90be-7c3bd26d0fe8';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_XML = 32 * 1024 * 1024;
const RAD = Math.PI / 180;

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function stableUuid(id: string): string {
  // Maintain vendor UUIDs and give non-UUID local IDs a persistent identity.
  return UUID.test(id) && /[1-9a-f]/i.test(id) ? id : uuidV5('fixture/' + id, NS);
}

type Extra = Omit<Fixture, 'name' | 'group' | 'x' | 'y' | 'depth' | 'rotation' | 'dmxUniverse' | 'dmxChannel'>;
interface Metadata {
  venue: Venue;
  units: Record<string, Extra>;
}

export function exportMvr(fixtures: readonly Fixture[], venue: Venue): Uint8Array<ArrayBuffer> {
  validateRig([...fixtures], venue);
  const units: Record<string, Extra> = {};
  const children = fixtures.map((f, i) => {
    const uuid = stableUuid(f.id);
    if (units[uuid.toLowerCase()]) throw new Error('Two fixture IDs identify the same MVR object.');
    const {
      id,
      kind,
      profile,
      ledCount,
      width,
      height,
      pan,
      tilt,
      enabled,
      watts,
      circuit,
      cable,
      focus,
      outputTarget,
    } = f;
    units[uuid.toLowerCase()] = {
      personality: f.personality,
      optic: f.optic,
      zoom: f.zoom,
      focusDistance: f.focusDistance,
      gobo: f.gobo,
      id,
      kind,
      profile,
      ledCount,
      width,
      height,
      pan,
      tilt,
      enabled,
      watts,
      circuit,
      cable,
      focus,
      outputTarget,
    };

    // Floor center is (0, 0, 0). MVR uses mm with +Y upstage and +Z up.
    const x = (f.x - 0.5) * venue.width * 1000;
    const y = (f.depth - 0.5) * venue.depth * 1000;
    const z = (1 - f.y) * venue.height * 1000;
    const c = Math.cos(f.rotation * RAD),
      s = Math.sin(f.rotation * RAD);
    const matrix = '{' + c + ',0,' + -s + '}{0,1,0}{' + s + ',0,' + c + '}{' + [x, y, z].join(',') + '}';
    const address = (f.dmxUniverse - 1) * 512 + f.dmxChannel;
    const number = i + 1;
    return (
      '<Fixture uuid="' +
      uuid +
      '" name="' +
      escapeXml(f.name).replaceAll('"', '&quot;') +
      '">' +
      '<Matrix>' +
      matrix +
      '</Matrix><Function>' +
      escapeXml(f.group) +
      '</Function>' +
      '<FixtureID>' +
      number +
      '</FixtureID><FixtureIDNumeric>' +
      number +
      '</FixtureIDNumeric>' +
      '<UnitNumber>' +
      number +
      '</UnitNumber><Addresses><Address break="0">' +
      address +
      '</Address></Addresses></Fixture>'
    );
  });

  const metadata = escapeXml(JSON.stringify({ venue, units }));
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<GeneralSceneDescription verMajor="1" verMinor="6" provider="' +
    PROVIDER +
    '" providerVersion="6.0">' +
    '<UserData><Data provider="' +
    PROVIDER +
    '" ver="1">' +
    metadata +
    '</Data></UserData>' +
    '<Scene><Layers><Layer uuid="' +
    uuidV5('layer', NS) +
    '" name="Lighting"><ChildList>' +
    children.join('\n') +
    '</ChildList></Layer></Layers></Scene></GeneralSceneDescription>';
  const data = strToU8(xml);
  if (data.length > MAX_XML) throw new Error('The MVR scene exceeds 32 MiB.');
  return zipSync({ [FILE]: data }, { level: 3 });
}

function readScene(bytes: Uint8Array): Element {
  if (bytes.length > 128 * 1024 * 1024) throw new Error('The MVR file exceeds 128 MiB.');
  let found = false;
  const file = unzipSync(bytes, {
    filter: (entry) => {
      if (entry.name !== FILE) return false;
      if (found) throw new Error('The MVR archive contains multiple scene descriptions.');
      if (entry.originalSize > MAX_XML || entry.size > MAX_XML)
        throw new Error('The MVR scene exceeds 32 MiB.');
      found = true;
      return true;
    },
  })[FILE];
  if (!file?.length) throw new Error('No GeneralSceneDescription.xml in the MVR archive.');
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(file);
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(xml))
    throw new Error('MVR scenes cannot include XML document type or entity declarations.');
  // Bound the DOM allocation separately from the compressed and expanded sizes.
  let tags = 0;
  for (let i = xml.indexOf('<'); i !== -1; i = xml.indexOf('<', i + 1)) {
    if (++tags > 320000) throw new Error('The XML contains too many nodes for a fixture import.');
  }
  const parser = new DOMParser({ locator: false, onError: onWarningStopParsing });
  const root = parser.parseFromString(xml, 'application/xml').documentElement;
  if (root?.localName !== 'GeneralSceneDescription' || root.getAttribute('verMajor') !== '1') {
    throw new Error('Choose a valid MVR version 1 file.');
  }
  return root;
}

function children(node: Element | undefined, name?: string): Element[] {
  const result: Element[] = [];
  for (let el = node?.firstChild; el; el = el.nextSibling) {
    if (el.nodeType === 1 && (!name || (el as Element).localName === name)) result.push(el as Element);
  }
  return result;
}

const child = (node: Element | undefined, name: string) => children(node, name)[0];
const content = (node: Element | undefined, name: string) => child(node, name)?.textContent?.trim() ?? '';

function readMetadata(root: Element): Metadata | null {
  const data = children(child(root, 'UserData'), 'Data').find(
    (d) => d.getAttribute('provider') === PROVIDER && d.getAttribute('ver') === '1',
  );
  if (!data) return null;
  const m: Metadata = JSON.parse(data.textContent ?? '');
  if (!m?.venue || !m?.units || typeof m.units !== 'object') throw new Error('Invalid Studio data in MVR.');
  return m;
}

// Basis vectors U, V, W followed by origin O. The parent transforms each
// local vector but only translates the origin.
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function transform(node: Element, parent: number[]): number[] {
  const matrix = content(node, 'Matrix');
  if (!matrix) return parent;
  if (!/^(\{[^{}]+\}\s*){4}$/.test(matrix)) throw new Error('Malformed MVR transform.');
  const local: number[] = [];
  for (const [, triple] of matrix.matchAll(/\{([^{}]+)\}/g)) {
    const values = triple.split(',');
    if (values.length !== 3 || values.some((v) => !v.trim() || !Number.isFinite(Number(v)))) {
      throw new Error('Invalid coordinate in MVR transform.');
    }
    local.push(...values.map(Number));
  }
  const world = local.map((_, i) => {
    const row = i - (i % 3),
      col = i % 3;
    return (
      local[row] * parent[col] +
      local[row + 1] * parent[col + 3] +
      local[row + 2] * parent[col + 6] +
      (row === 9 ? parent[col + 9] : 0)
    );
  });
  if (!world.every(Number.isFinite)) throw new Error('MVR transform exceeds the supported range.');
  return world;
}

function addressOf(node: Element, warnings: Set<string>): [number, number] | undefined {
  const addresses = children(child(node, 'Addresses'), 'Address');
  if (addresses.length > 1)
    warnings.add('Only the primary DMX address was imported for fixtures with multiple breaks.');
  const selected = addresses.find((a) => (a.getAttribute('break') ?? '0') === '0') ?? addresses[0];
  const addr = selected?.textContent?.trim();
  if (!addr || addr === '0') return;
  if (/^\d+\.\d+$/.test(addr)) {
    const [u, c] = addr.split('.').map(Number);
    return [u, c];
  }
  if (!/^\d+$/.test(addr)) throw new Error('Invalid DMX address in the MVR file.');
  const offset = Number(addr) - 1;
  return [1 + Math.floor(offset / 512), 1 + (offset % 512)];
}

function generic(node: Element, id: string): Extra {
  const hint = content(node, 'GDTFSpec') + ' ' + content(node, 'GDTFMode');
  const profile = /moving[ _-]?head/i.test(hint)
    ? 'head'
    : /dimmer/i.test(hint)
      ? 'dimmer'
      : /RGBW/i.test(hint)
        ? 'rgbw'
        : 'rgb';
  return {
    id,
    profile,
    kind: profile === 'head' ? 'moving_head' : 'spot',
    ledCount: 1,
    width: 0.05,
    height: 0.05,
    pan: 0,
    tilt: 0,
    enabled: false,
    watts: 0,
    circuit: '',
    cable: 0,
    focus: '',
    outputTarget: 'primary',
  };
}

const round = (n: number) => Math.round(n * 1e12) / 1e12 + 0;
const fit = (original: number, size: number) => (size > original + 1e-9 ? Math.ceil(size) : original);

export function importMvr(
  bytes: Uint8Array,
  fallback: Venue,
): { fixtures: Fixture[]; venue: Venue; warnings: string[] } {
  const root = readScene(bytes);
  const metadata = readMetadata(root);
  const warnings = new Set<string>();
  const objects: { node: Element; world: number[] }[] = [];
  const focuses = new Map<string, string>();
  function visit(node: Element, parent: number[], depth: number) {
    if (depth > 64) throw new Error('The MVR scene contains too many nested groups.');
    const world = transform(node, parent);
    if (node.localName === 'Fixture') {
      if (objects.length >= 8192) throw new Error('A rig may contain up to 8,192 fixtures.');
      objects.push({ node, world });
    } else if (node.localName === 'FocusPoint') {
      const ref = node.getAttribute('uuid');
      if (ref) focuses.set(ref.toLowerCase(), node.getAttribute('name') ?? '');
    }
    for (const obj of children(child(node, 'ChildList'))) visit(obj, world, depth + 1);
  }
  for (const layer of children(child(child(root, 'Scene'), 'Layers'), 'Layer')) visit(layer, IDENTITY, 0);
  if (!objects.length) throw new Error('No fixtures found in the MVR scene.');

  // Preserve real distances. Expand the stage if foreign coordinates fall
  // outside it, rather than snapping an entire truss to the same edge.
  const { width, depth, height, backdrop } = metadata?.venue ?? fallback;
  const venue = { width, depth, height, backdrop };
  const floor = Math.min(0, ...objects.map((o) => o.world[11]));
  for (const { world: m } of objects) {
    venue.width = fit(venue.width, Math.abs(m[9]) / 500);
    venue.depth = fit(venue.depth, Math.abs(m[10]) / 500);
    venue.height = fit(venue.height, (m[11] - floor) / 1000);
  }
  if (floor < 0 || width !== venue.width || depth !== venue.depth || height !== venue.height) {
    warnings.add('The venue was fitted to the imported coordinates.');
  }

  const ids = new Set<string>();
  const fixtures = objects.map(({ node, world: m }, i): Fixture => {
    const uuid = node.getAttribute('uuid') ?? '';
    const key = uuid.toLowerCase();
    if (uuid && ids.has(key)) throw new Error('Duplicate fixture UUID in the MVR scene.');
    ids.add(key);
    // A vendor profile assignment invalidates the saved generic personality.
    const saved = UUID.test(uuid) && !content(node, 'GDTFSpec') ? metadata?.units[key] : undefined;
    if (!saved)
      warnings.add(
        'External fixtures are disabled. Check generic profiles and patch before enabling. GDTFs and meshes are omitted.',
      );
    const extra = saved ?? generic(node, uuid || uuidV5('import/' + i, NS));
    const address = addressOf(node, warnings);
    if (!address) warnings.add('Unaddressed fixtures are disabled at 1.1. Repatch them before enabling.');
    const group = content(node, 'Function').toLowerCase() as Fixture['group'];
    const focus = focuses.get(content(node, 'Focus').toLowerCase());
    const { id, profile, kind, ledCount, width, height, pan, tilt, watts, circuit, cable, outputTarget } =
      extra;
    return {
      personality: extra.personality,
      optic: extra.optic,
      zoom: extra.zoom,
      focusDistance: extra.focusDistance,
      gobo: extra.gobo,
      id,
      profile,
      kind,
      ledCount,
      width,
      height,
      pan,
      tilt,
      watts,
      circuit,
      cable,
      outputTarget,
      name: node.getAttribute('name') || 'Fixture ' + (content(node, 'FixtureID') || i + 1),
      group: roles.includes(group) ? group : 'ambient',
      focus: focus ?? extra.focus,
      x: round(0.5 + m[9] / (venue.width * 1000)),
      depth: round(0.5 + m[10] / (venue.depth * 1000)),
      y: round(1 - (m[11] - floor) / (venue.height * 1000)),
      rotation: round(Math.atan2(-m[2], m[0]) / RAD),
      dmxUniverse: address?.[0] ?? 1,
      dmxChannel: address?.[1] ?? 1,
      enabled: address ? extra.enabled : false,
    };
  });
  validateRig(fixtures, venue);
  return { fixtures, venue, warnings: [...warnings] };
}
