/**
 * Fixture exchange subset of DIN SPEC 15801, MVR 1.6.
 * https://github.com/mvrdevelopment/spec/blob/main/mvr-spec.md
 *
 * Exports a fresh rig. Optional links point to generated patch descriptions.
 * No source meshes, GDTFs, or vendor-specific data are copied.
 * Standard XML fields own placement and patch. UserData only supplies controls
 * missing from that model, so another editor can move and repatch fixtures.
 */
import { DOMParser, onWarningStopParsing, type Element } from '@xmldom/xmldom';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { v5 as uuidV5 } from 'uuid';
import { buildPatch } from './patch';
import { applyPersonality, type Personality } from './personalities';
import { directMixWheel } from './gdtfAdditive';
import { mvrProfileSets, type GdtfMatch } from './mvrProfiles';
import { hangManifest, readHangManifest, type HangDrawing } from './mvrHangs';
import { patchProfile, pastPlanning } from './patchProfile';
import { checkSavedLightingMode, SpecialistDeviceError } from './fixtureImport';
import {
  roles,
  validateRig,
  validMvrBasis,
  validFocusId,
  type MvrFocusPoint,
  type Fixture,
  type Venue,
} from './model';

const FILE = 'GeneralSceneDescription.xml';
const PROVIDER = 'Open Ambilight';
const NS = 'bf19c2cd-4161-5d6d-90be-7c3bd26d0fe8';
export const lightingLayerId = uuidV5('layer', NS);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_XML = 32 * 1024 * 1024;
const RAD = Math.PI / 180;
const round = (n: number) => Math.round(n * 1e12) / 1e12 + 0;

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function stableUuid(id: string): string {
  // Maintain vendor UUIDs and give non-UUID local IDs a persistent identity.
  return UUID.test(id) && /[1-9a-f]/i.test(id) ? id : uuidV5('fixture/' + id, NS);
}

type Extra = Omit<
  Fixture,
  'name' | 'group' | 'x' | 'y' | 'depth' | 'rotation' | 'dmxUniverse' | 'dmxChannel' | 'mvr'
> & { generatedNumber?: number; annotatedFocusId?: string };
interface Metadata {
  venue: Venue;
  units: Record<string, Extra>;
  linked?: boolean;
  datumMm?: number;
  deliveredPlot?: string;
  hangs?: unknown;
}

export function rollOf(basis: number[]) {
  // A rotated parent and a rounded local matrix can leave a tiny U
  // projection even when the fixture points straight upstage. Read W
  // in that case so serialization noise cannot flip the roll by 180°.
  const endOn = Math.hypot(basis[0], basis[2]) <= Math.abs(basis[1]) * 1e-11;
  const angle = endOn ? Math.atan2(basis[6], basis[8]) : Math.atan2(-basis[2], basis[0]);
  return round(angle / RAD);
}

export function rollBasis(roll: number, original?: number[]) {
  const delta = original ? roll - rollOf(original) : roll;
  if (original && !delta) return original;
  const c = Math.cos(delta * RAD),
    s = Math.sin(delta * RAD);
  if (!original) return [c, 0, -s, 0, 1, 0, s, 0, c];
  // Rotate the whole world-space frame about +Y without discarding pitch,
  // yaw, scale or reflection. Translation always comes from Studio.
  const basis = original.slice();
  for (const j of [0, 3, 6]) {
    basis[j] = c * original[j] + s * original[j + 2];
    basis[j + 2] = -s * original[j] + c * original[j + 2];
  }
  if (!validMvrBasis(basis)) throw Error('MVR roll edit exceeds the supported transform range.');
  return basis;
}

function plotLabels(f: Fixture) {
  // A copied fixture inherits mount geometry, but never its source's ID.
  const m = f.mvr;
  if (
    m?.sourceId === f.id &&
    (m.fixtureId !== undefined || m.fixtureIdNumeric !== undefined || m.unitNumber !== undefined)
  )
    return m;
}

// A content identifier for lighting revision checks only. Never use it to
// grant trust in the file, authenticate a sender or skip GDTF validation.
type PlotRow = [string, string, number[], number, string, string, MvrFocusPoint | undefined];
export function lightingRevision(rows: PlotRow[], floor: number) {
  const normalized = rows.map(([id, name, world, address, spec, mode, focus]) => [
    id.toLowerCase(), name.replace(/[\t\r\n]/g, ' '), world, address, spec.trim(), mode.trim(),
    focus && [focus.uuid.toLowerCase(), focus.name, focus.world],
  ]);
  // Row order and ZIP packing can change on their own.
  return uuidV5('lighting/v1/' + JSON.stringify([floor,normalized.map(row => JSON.stringify(row)).sort()]), NS);
}

export function exportMvr(
  fixtures: readonly Fixture[],
  venue: Venue,
  profiles?: readonly { file: string; mode: string }[],
  supports?: HangDrawing,
): Uint8Array<ArrayBuffer> {
  validateRig([...fixtures], venue);
  if (profiles && profiles.length !== fixtures.length)
    throw Error('Link each MVR fixture to one patch profile.');
  const units: Record<string, Extra> = {};
  const reserved = new Set<number>();
  for (const f of fixtures) {
    const m = plotLabels(f);
    if (!m) continue;
    if (m.fixtureId && /^\d+$/.test(m.fixtureId.trim())) reserved.add(Number(m.fixtureId));
    if (m.fixtureIdNumeric !== undefined) reserved.add(m.fixtureIdNumeric);
    if (m.unitNumber !== undefined) reserved.add(m.unitNumber);
  }
  // A shared target is a distinct object, even if another target has the same label.
  const targets = new Map<string, MvrFocusPoint>();
  const layerId = lightingLayerId;
  const revisionRows: PlotRow[] = [];
  let next = 1;
  const children = fixtures.map((f, i) => {
    const uuid = stableUuid(f.id);
    if (uuid.toLowerCase() === layerId) throw Error('Fixture UUID collides with the lighting layer.');
    if (units[uuid.toLowerCase()]) throw new Error('Two fixture IDs identify the same MVR object.');
    const target = f.mvr?.sourceId === f.id ? f.mvr.focusPoint : undefined;
    if (target) {
      const key = target.uuid.toLowerCase();
      const prior = targets.get(key);
      if (prior && (prior.name !== target.name || prior.world.some((v, j) => v !== target.world[j])))
        throw Error('Conflicting definitions of shared MVR focus point ' + target.uuid + '.');
      targets.set(key, prior ?? target);
    }
    const labels = plotLabels(f);
    next = Math.max(next, i + 1);
    while (reserved.has(next)) next++;
    const generatedNumber = labels ? undefined : next++;
    const fid = labels ? (labels.fixtureId ?? '') : String(generatedNumber);
    const numeric = labels ? labels.fixtureIdNumeric : generatedNumber;
    const unit = labels ? labels.unitNumber : generatedNumber;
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
      generatedNumber,
      accessory: f.accessory,
      prismFit: f.prismFit,
      bladeFit: f.bladeFit,
      photometry: f.photometry,
      pixelFeed: f.pixelFeed,
      personality: f.personality,
      optic: f.optic,
      zoom: f.zoom,
      iris: f.iris,
      frost: f.frost,
      framing: f.framing,
      panRate: f.panRate,
      tiltRate: f.tiltRate,
      settleSeconds: f.settleSeconds,
      zoomRate: f.zoomRate,
      matchedPreview: f.matchedPreview,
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
      annotatedFocusId: target && focus !== target.name ? target.uuid : undefined,
      outputTarget,
    };

    // Floor center is (0, 0, 0). MVR uses mm with +Y upstage and +Z up.
    const x = (f.x - 0.5) * venue.width * 1000;
    const y = (f.depth - 0.5) * venue.depth * 1000;
    const z = (1 - f.y) * venue.height * 1000 + (venue.mvrFloorMm ?? 0);
    const basis = rollBasis(f.rotation, f.mvr?.basis);
    const matrix = [basis.slice(0, 3), basis.slice(3, 6), basis.slice(6), [x, y, z]]
      .map((row) => '{' + row.join(',') + '}')
      .join('');
    const address = (f.dmxUniverse - 1) * 512 + f.dmxChannel;
    const link = profiles?.[i];
    if (profiles && (!link?.file || !link.mode)) throw Error('Incomplete MVR link for ' + f.name + '.');
    if (link) revisionRows.push([uuid,f.name,[...basis,x,y,z],address,link.file,link.mode,target]);
    return (
      '<Fixture uuid="' +
      uuid +
      '" name="' +
      escapeXml(f.name).replaceAll('"', '&quot;') +
      '">' +
      '<Matrix>' +
      matrix +
      '</Matrix>' +
      (link
        ? '<GDTFSpec>' + escapeXml(link.file) + '</GDTFSpec><GDTFMode>' + escapeXml(link.mode) + '</GDTFMode>'
        : '') +
      '<Function>' +
      escapeXml(f.group) +
      '</Function>' +
      (target ? '<Focus>' + target.uuid + '</Focus>' : '') +
      '<FixtureID>' +
      escapeXml(fid) +
      '</FixtureID>' +
      (numeric === undefined ? '' : '<FixtureIDNumeric>' + numeric + '</FixtureIDNumeric>') +
      (unit === undefined ? '' : '<UnitNumber>' + unit + '</UnitNumber>') +
      '<Addresses><Address break="0">' +
      address +
      '</Address></Addresses></Fixture>'
    );
  });

  for (const [key, point] of targets) {
    if (key === layerId || units[key]) throw Error('MVR focus UUID collides with another object.');
    const matrix = [0, 3, 6, 9].map((i) => '{' + point.world.slice(i, i + 3).join(',') + '}').join('');
    const name = escapeXml(point.name)
      .replaceAll('"', '&quot;')
      .replaceAll('\t', '&#9;')
      .replaceAll('\n', '&#10;')
      .replaceAll('\r', '&#13;');
    children.push(
      '<FocusPoint uuid="' +
        point.uuid +
        '" name="' +
        name +
        '"><Matrix>' +
        matrix +
        '</Matrix></FocusPoint>',
    );
  }
  const deliveredPlot = profiles ? lightingRevision(revisionRows, venue.mvrFloorMm ?? 0) : undefined;
  const metadata = escapeXml(
    JSON.stringify({
      venue,
      units,
      linked: profiles ? true : undefined,
      datumMm: venue.mvrFloorMm,
      deliveredPlot,
      hangs: supports && deliveredPlot ? hangManifest(supports, deliveredPlot) : undefined,
    }),
  );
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
    layerId +
    '" name="Lighting"><ChildList>' +
    children.join('\n') +
    '</ChildList></Layer></Layers></Scene></GeneralSceneDescription>';
  const data = strToU8(xml);
  if (data.length > MAX_XML) throw new Error('The MVR scene exceeds 32 MiB.');
  return zipSync({ [FILE]: data }, { level: 3 });
}

export function readScene(bytes: Uint8Array): Element {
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

export function children(node: Element | undefined, name?: string): Element[] {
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
  if (m.linked !== undefined && m.linked !== true) throw Error('Invalid Studio profile links in MVR.');
  if (
    m.datumMm !== undefined &&
    (!Number.isFinite(m.datumMm) ||
      m.datumMm < -1_000_000 ||
      m.datumMm > 0 ||
      m.datumMm !== m.venue.mvrFloorMm)
  )
    throw Error('Invalid MVR deck height.');
  return m;
}

// Basis vectors U, V, W followed by origin O. The parent transforms each
// local vector but only translates the origin.
export const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

export function transform(node: Element, parent: number[]): number[] {
  const fields = children(node, 'Matrix');
  if (!fields.length) return parent; // An omitted optional matrix is identity.
  if (fields.length !== 1 || children(fields[0]).length)
    throw Error('Expected one Matrix with four numeric triples.');
  const matrix = fields[0].textContent?.trim() ?? '';
  if (!/^(\{[^{}]+\}\s*){4}$/.test(matrix)) throw new Error('Malformed MVR transform.');
  const local: number[] = [];
  for (const [, triple] of matrix.matchAll(/\{([^{}]+)\}/g)) {
    const values = triple.split(',');
    if (
      values.length !== 3 ||
      values.some(
        (v) => !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(v.trim()) || !Number.isFinite(Number(v)),
      )
    ) {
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
  if (!validMvrBasis(world.slice(0, 9)))
    throw Error('Singular MVR transform. Check parent scale and basis vectors.');
  return world;
}

function plotFields(node: Element, world: number[], sourceId: string, generated?: number): Fixture['mvr'] {
  function field(name: string) {
    const fields = children(node, name);
    if (!fields.length) return;
    if (fields.length > 1 || children(fields[0]).length) throw Error('Expected a single MVR ' + name + '.');
    return fields[0].textContent ?? '';
  }
  function integer(name: string) {
    const value = field(name)?.trim();
    if (value === undefined) return;
    if (!/^-?\d{1,32}$/.test(value) || !Number.isSafeInteger(Number(value)))
      throw Error('Invalid MVR ' + name + '. Expected a decimal integer.');
    return Number(value);
  }
  const fixtureId = field('FixtureID');
  const fixtureIdNumeric = integer('FixtureIDNumeric');
  const unitNumber = integer('UnitNumber');
  // Never let stale private metadata override standard XML edits by a CAD tool.
  const automatic =
    generated !== undefined &&
    Number.isSafeInteger(generated) &&
    generated > 0 &&
    fixtureId === String(generated) &&
    fixtureIdNumeric === generated &&
    unitNumber === generated;
  const m: NonNullable<Fixture['mvr']> = { sourceId };
  if (!automatic && (fixtureId !== undefined || fixtureIdNumeric !== undefined || unitNumber !== undefined)) {
    m.fixtureId = fixtureId ?? '';
    if (fixtureIdNumeric !== undefined) m.fixtureIdNumeric = fixtureIdNumeric;
    if (unitNumber !== undefined) m.unitNumber = unitNumber;
  }
  if (rollBasis(rollOf(world)).some((v, j) => v !== world[j])) m.basis = world.slice(0, 9);
  if (m.fixtureId !== undefined || m.basis) return m;
}

// Independent Studio rows use the same ordering as the GDTF break array.
// Accept only a complete set of MVR breaks 0..n-1. XML order is immaterial.
function breakAddresses(node: Element, warnings: Set<string>, strict: boolean) {
  const addresses = children(child(node, 'Addresses'), 'Address');
  if (!strict) {
    if (addresses.length > 1)
      warnings.add('Only the primary DMX address was imported for fixtures with multiple breaks.');
    return [addresses.find((a) => (a.getAttribute('break') ?? '0') === '0') ?? addresses[0]];
  }
  if (children(node, 'Addresses').length > 1) throw Error('Multiple address lists.');
  if (child(child(node, 'Addresses'), 'Network'))
    warnings.add('Network addresses remain in the source plot. Configure Studio output routes separately.');
  if (!addresses.length) throw Error('Missing DMX address. Assign an address in the source rig.');
  if (addresses.length > 32) throw Error('Use at most 32 independent DMX breaks per fixture.');
  const sorted: Element[] = [];
  for (const a of addresses) {
    const key = a.getAttribute('break') ?? '0';
    if (!/^\d+$/.test(key) || Number(key) >= 32) throw Error('Use MVR DMX breaks 0–31.');
    if (sorted[+key]) throw Error('Multiple DMX addresses for break ' + key + '.');
    if (children(a).length) throw Error('Expected a simple DMX address on break ' + key + '.');
    sorted[+key] = a;
  }
  if (!sorted[0]) throw Error('Missing primary DMX break 0.');
  if (sorted.length !== addresses.length) throw Error('Use consecutive DMX breaks starting at break 0.');
  return sorted;
}

function addressOf(selected: Element | undefined, strict: boolean): [number, number] | undefined {
  const addr = selected?.textContent?.trim();
  if (!addr || addr === '0') {
    if (strict) throw Error('Missing DMX address. Assign an address in the source rig.');
    return;
  }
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

const fit = (original: number, size: number) => (size > original + 1e-9 ? Math.ceil(size) : original);

export class MvrImportError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(
      'MVR import blocked · ' + issues[0] + (issues.length > 1 ? ' (' + (issues.length - 1) + ' more)' : ''),
    );
    this.issues = issues;
  }
}
// Compatibility reader for inspection tools. External profiles remain
// disabled placeholders here. Production imports must use importMvrForStudio.
export function importMvr(bytes: Uint8Array, fallback: Venue) {
  return parseMvr(bytes, fallback, false);
}
export function importMvrForStudio(bytes: Uint8Array, fallback: Venue) {
  try {
    return parseMvr(bytes, fallback, true);
  } catch (error) {
    if (error instanceof MvrImportError) throw error;
    throw new MvrImportError([error instanceof Error ? error.message : 'Unreadable MVR file.']);
  }
}

interface MvrNode {
  node: Element;
  world: number[];
  parent: number[];
}
interface PatchNode extends MvrNode {
  address: Element;
  breakIndex: number;
  breakCount: number;
}
interface MvrDocument {
  root: Element;
  /** One entry per Studio patch row, sharing a node for multi-break fixtures. */
  objects: PatchNode[];
  fixtureCount: number;
  floor: number;
  studio: boolean;
  deliveredPlot?: string;
  currentPlot?: string;
  /** Delivery identity may survive edits. Only intact originals yield support ownership. */
  hangRevision?: string;
  deliveredHangs?: Record<string, string | null>;
}

/** Use the same validation and world frames for revision as for normal import. */
export function readMvrDocument(bytes: Uint8Array, fallback: Venue) {
  let document!: MvrDocument;
  const rig = parseMvr(bytes, fallback, true, (value) => {
    document = value;
  });
  return { ...rig, ...document };
}

function parseMvr(
  bytes: Uint8Array,
  fallback: Venue,
  strict: boolean,
  capture?: (document: MvrDocument) => void,
): { fixtures: Fixture[]; venue: Venue; warnings: string[] } {
  const root = readScene(bytes);
  const metadata = readMetadata(root);
  const warnings = new Set<string>();
  const issues: string[] = [];
  const issue = (label: string, message: string) => {
    issues.push(label + ' · ' + message.slice(0, 500));
  };
  const describe = (node: Element) =>
    node.localName +
    ' ' +
    (
      node.getAttribute('name') ||
      content(node, 'FixtureID') ||
      node.getAttribute('uuid') ||
      '(unnamed)'
    ).slice(0, 128);
  const mapped = new Set<string>();
  const starts = new Map<string, string>();
  const objects: MvrNode[] = [];
  const focuses = new Map<string, MvrFocusPoint>();
  const objectIds = new Set<string>();
  function visit(node: Element, parent: number[], depth: number) {
    if (depth > 64) throw new Error('The MVR scene contains too many nested groups.');
    let world: number[];
    try {
      if (strict && child(node, 'ChildPosition'))
        throw Error('ChildPosition depends on a parent geometry. Bake this attachment into world space.');
      if (strict && children(node, 'ChildList').length > 1) throw Error('Ambiguous child hierarchy.');
      world = transform(node, parent);
    } catch (error) {
      throw new Error(
        describe(node) + ' · ' + (error instanceof Error ? error.message : 'Invalid MVR transform.'),
      );
    }
    const ref = node.getAttribute('uuid') ?? '';
    const key = ref.toLowerCase();
    if (ref && objectIds.has(key) && (focuses.has(key) || node.localName === 'FocusPoint'))
      issue(describe(node), 'Duplicate FocusPoint UUID.');
    if (ref) objectIds.add(key);
    if (node.localName === 'Fixture') {
      if (objects.length >= 8192) throw new Error('A rig may contain up to 8,192 fixtures.');
      objects.push({ node, world, parent });
    } else if (node.localName === 'FocusPoint') {
      if (!validFocusId(ref)) issue(describe(node), 'Invalid FocusPoint UUID.');
      if (ref) focuses.set(key, { uuid: ref, name: node.getAttribute('name') ?? '', world });
    }
    for (const obj of children(child(node, 'ChildList'))) visit(obj, world, depth + 1);
  }
  for (const layer of children(child(child(root, 'Scene'), 'Layers'), 'Layer')) visit(layer, IDENTITY, 0);
  if (!objects.length) throw new Error('No fixtures found in the MVR scene.');

  if (strict && root.getElementsByTagNameNS('*', 'Fixture').length !== objects.length)
    throw Error('Some fixtures have no valid Layer or ChildList parent. Repair the MVR hierarchy.');
  const specs = new Set(objects.map(({ node }) => content(node, 'GDTFSpec')).filter(Boolean));
  const findMode = mvrProfileSets(bytes, specs);
  // A linked export has both a portable GDTF and an editable Studio personality.
  // Use the latter only when the link and the whole recomputed profile agree.
  // Any replacement must take the normal external profile path, disabled.
  const verified = new Map<string, { file: string; mode: string; match: GdtfMatch }[]>();
  function matchesExport(extra: Extra, spec: string, mode: string) {
    if (!spec || !mode) return;
    const { profile, personality, ledCount } = extra;
    const signature = JSON.stringify([profile, personality, ledCount]);
    if (!verified.has(signature)) {
      if (verified.size >= 256) throw Error('Too many distinct Studio patch profiles.');
      // patchProfile validates the personality and checks the device category.
      // Match old exports byte for byte as well. A filename or a fixture UUID
      // alone cannot establish that another editor left the mapping untouched.
      const profiles = ([false, ...pastPlanning] as const).flatMap((legacy) => {
        const p = patchProfile({ profile, personality, ledCount }, legacy);
        const match = findMode.matches(p.file, p.bytes);
        return match ? [{ file: p.file, mode: p.mode, match }] : [];
      });
      verified.set(signature, profiles);
    }
    return verified.get(signature)!.find((p) => p.file === spec && p.mode === mode)?.match;
  }

  // Preserve real distances. Expand the stage if foreign coordinates fall
  // outside it, rather than snapping an entire truss to the same edge.
  const { width, depth, height, backdrop } = metadata?.venue ?? fallback;
  const venue: Venue = { width, depth, height, backdrop };
  // Old Studio exports normalized the deck to zero even when venue.mvrFloorMm
  // existed. Only files with an explicit datum use the original world height.
  const datum = metadata?.datumMm ?? 0;
  // Matrix inversion through rotated clamps may put a deck fixture a
  // fraction of a nanometre below zero. Keep the exact shared CAD datum.
  const lowest = Math.min(datum, ...objects.map((o) => o.world[11]));
  const floor = lowest < datum - 1e-6 ? lowest : datum;
  if (metadata?.datumMm !== undefined) venue.mvrFloorMm = floor;
  for (const { world: m } of objects) {
    venue.width = fit(venue.width, Math.abs(m[9]) / 500);
    venue.depth = fit(venue.depth, Math.abs(m[10]) / 500);
    venue.height = fit(venue.height, (m[11] - floor) / 1000);
  }
  if (floor < datum || width !== venue.width || depth !== venue.depth || height !== venue.height) {
    warnings.add('The venue was fitted to the imported coordinates.');
  }

  const ids = new Set<string>();
  const rows: PatchNode[] = [];
  let originalProfiles = true;
  const fixtures = objects.flatMap(({ node, world: m, parent }, i): Fixture[] => {
    const uuid = node.getAttribute('uuid') ?? '';
    const key = uuid.toLowerCase();
    if (uuid && ids.has(key)) throw new Error('Duplicate fixture UUID in the MVR scene.');
    ids.add(key);
    // A vendor profile assignment invalidates the saved generic personality.
    const spec = content(node, 'GDTFSpec'),
      mode = content(node, 'GDTFMode');
    const candidate = UUID.test(uuid) ? metadata?.units[key] : undefined;
    const match = metadata?.linked && candidate && typeof candidate.id === 'string' &&
      stableUuid(candidate.id).toLowerCase() === key ? matchesExport(candidate, spec, mode) : undefined;
    const saved = (metadata?.linked ? match : !spec && !mode) ? candidate : undefined;
    if (!saved) originalProfiles = false;
    if (match === 'repacked')
      warnings.add('Repacked GDTF with identical files. Studio controls retained and affected fixtures disabled for review.');
    if (metadata?.linked && candidate && !saved)
      warnings.add('The linked profile changed. Review the replacement as an external fixture.');
    if (saved?.personality && !metadata?.linked) checkSavedLightingMode(saved.personality);
    // Even the legacy inspection path must not turn a known specialist
    // assignment into a generic fixture that could later be enabled.
    if (!strict && spec && !saved) {
      try {
        findMode(spec, mode || '(unassigned)');
      } catch (error) {
        if (error instanceof SpecialistDeviceError) throw error;
      }
    }
    const label = '#' + (i + 1) + ' ' + describe(node);
    if (strict && (!UUID.test(uuid) || !/[1-9a-f]/i.test(uuid) || !/[0-9a-e]/i.test(uuid)))
      issue(label, 'Missing or invalid fixture UUID. Assign a unique identifier in the source plot.');
    if (!saved && !strict)
      warnings.add(
        'External fixtures are disabled. Check generic profiles and patch before enabling. GDTFs and meshes are omitted.',
      );
    const extra = saved ?? generic(node, uuid || uuidV5('import/' + i, NS));
    let addresses: Element[] = [];
    let profiles: Personality[] | undefined;
    try {
      addresses = breakAddresses(node, warnings, strict);
    } catch (error) {
      issue(label, error instanceof Error ? error.message : 'Invalid address list.');
    }
    if (strict && !saved)
      try {
        profiles = findMode!(spec, mode);
      } catch (error) {
        issue(label, error instanceof Error ? error.message : 'Could not map the selected GDTF mode.');
      }
    if (!addresses.length || (strict && !saved && !profiles)) return [];
    if (addresses.length !== (profiles?.length ?? 1)) {
      issue(
        label,
        'DMX break count mismatch. Found ' +
          addresses.length +
          ' addresses for ' +
          (profiles?.length ?? 1) +
          ' required breaks.',
      );
      return [];
    }
    if (rows.length + addresses.length > 8192)
      throw Error('A rig may contain up to 8,192 patch rows, including breaks.');
    if (addresses.length > 1)
      warnings.add(
        'Independent breaks create separate disabled patch rows at one mount. MVR break 0 maps to GDTF break 1. Keep names and placement identical for Update MVR plot. Fresh MVR exports list rows separately.',
      );
    return addresses.map((element, breakIndex): Fixture => {
      rows.push({ node, world: m, parent, address: element, breakIndex, breakCount: addresses.length });
      // Keep the original UUID on the primary row. Other row identities survive
      // reordering, repatching and changes to the spelling of a source UUID.
      const id = breakIndex ? uuidV5('break/' + key + '/' + breakIndex, NS) : extra.id;
      if (breakIndex) {
        if (ids.has(id)) throw Error('Derived break UUID collides with another fixture in the MVR scene.');
        ids.add(id);
      }
      let address: [number, number] | undefined;
      try {
        address = addressOf(element, strict);
        if (
          address &&
          (!Number.isInteger(address[0]) ||
            address[0] < 1 ||
            address[0] > 32768 ||
            address[1] < 1 ||
            address[1] > 512)
        )
          throw Error('DMX address ' + address.join('.') + ' exceeds the patch range.');
      } catch (error) {
        if (!strict) throw error;
        issue(label + ' · break ' + breakIndex, error instanceof Error ? error.message : 'Invalid address.');
        address = undefined;
      }
      if (!address) warnings.add('Unaddressed fixtures are disabled at 1.1. Repatch them before enabling.');
      const group = content(node, 'Function').toLowerCase() as Fixture['group'];
      const refs = children(node, 'Focus');
      if (refs.length > 1 || (refs.length && (!content(node, 'Focus') || children(refs[0]).length)))
        issue(label, 'Expected a single Focus reference.');
      const focus = focuses.get(content(node, 'Focus').toLowerCase());
      const { profile, kind, ledCount, width, height, pan, tilt, watts, circuit, cable, outputTarget } =
        extra;
      const fixture: Fixture = {
        accessory: extra.accessory,
        prismFit: extra.prismFit,
        bladeFit: extra.bladeFit,
        photometry: extra.photometry,
        pixelFeed: extra.pixelFeed,
        personality: extra.personality,
        optic: extra.optic,
        zoom: extra.zoom,
        iris: extra.iris,
        frost: extra.frost,
        framing: extra.framing,
        panRate: extra.panRate,
        tiltRate: extra.tiltRate,
        settleSeconds: extra.settleSeconds,
        zoomRate: extra.zoomRate,
        matchedPreview: extra.matchedPreview,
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
        focus:
          focus && (typeof saved?.annotatedFocusId !== 'string' ||
            focus.uuid.toLowerCase() !== saved.annotatedFocusId.toLowerCase())
            ? focus.name
            : extra.focus,
        x: round(0.5 + m[9] / (venue.width * 1000)),
        depth: round(0.5 + m[10] / (venue.depth * 1000)),
        y: round(1 - Math.max(0, m[11] - floor) / (venue.height * 1000)),
        rotation: rollOf(m),
        dmxUniverse: address?.[0] ?? 1,
        dmxChannel: address?.[1] ?? 1,
        enabled: address && match !== 'repacked' ? extra.enabled : false,
      };
      try {
        const fields = plotFields(node, m, id, saved?.generatedNumber);
        if (fields) fixture.mvr = fields;
        if (focus && validFocusId(focus.uuid))
          fixture.mvr = {
            ...(fields ?? { sourceId: id }),
            focusPoint: { ...focus, world: [...focus.world] },
          };
      } catch (error) {
        if (!strict) throw error;
        issue(label, error instanceof Error ? error.message : 'Invalid MVR identification.');
      }
      if (!strict) return fixture;
      if (node.getAttribute('multipatch'))
        issue(label, 'Multipatch requires a shared fixture identity. Resolve it before import.');
      if (children(node, 'GDTFSpec').length > 1 || children(node, 'GDTFMode').length > 1)
        issue(label, 'Multiple GDTF assignments.');
      if (content(node, 'Focus') && focus === undefined) issue(label, 'Unresolved Focus reference.');
      if (!child(node, 'Matrix')) warnings.add('Fixtures without a Matrix inherit the parent origin.');
      if (fixture.mvr?.basis && rollBasis(fixture.rotation).some((v, j) => Math.abs(v - m[j]) > 1e-7))
        warnings.add(
          'Studio previews planar roll. MVR export preserves the world-space mount axes and applies roll edits.',
        );
      if (address) {
        const at = address.join('.');
        const earlier = starts.get(at);
        if (earlier) issue(label, 'Duplicate DMX address ' + at + ' with ' + earlier + '.');
        else starts.set(at, label);
      }
      if (saved) {
        if (address) mapped.add(id);
        return fixture;
      }
      try {
        const p = profiles![breakIndex];
        const resolved = applyPersonality(fixture, p, false);
        if (address) mapped.add(id);
        warnings.add(
          'Embedded GDTF profiles are disabled. Check each mode and channel against the fixture manual before enabling. Use Update MVR plot to preserve the original models in a revised copy.',
        );
        if (directMixWheel(p) !== undefined)
          warnings.add(p.name + ' · Verify the virtual color wheel stays at zero for direct RGBW mixing.');
        if (p.channels.some((ch) => ch.role === 'shaperRot'))
          warnings.add(
            'MAC Ultra Performance uses the manual’s top, right, bottom, left order. Verify orientation, firmware and STANDARD framing mode. Preview does not model blade collisions.',
          );
        if (
          p.channels.some((ch) => ch.role === 'off' && /^(Blade[1-4](?:A|B|Rot)|ShaperRot)\b/.test(ch.name))
        )
          warnings.add(
            'Unverified framing layout. Blade and rotation channels left Off. Verify zero values on the console.',
          );
        const off = p.channels.flatMap((c, j) => (c.role === 'off' ? [j + 1] : []));
        if (off.length)
          warnings.add(
            p.name +
              ' · ' +
              p.mode +
              ' · ' +
              off.length +
              ' off slots send zero (' +
              off.slice(0, 12).join(', ') +
              (off.length > 12 ? '…' : '') +
              ').',
          );
        return resolved;
      } catch (error) {
        issue(label, error instanceof Error ? error.message : 'Could not map the selected GDTF mode.');
        return fixture;
      }
    });
  });
  if (strict) {
    const patch = buildPatch(fixtures.filter((f) => mapped.has(f.id)));
    for (const row of patch.rows)
      for (const error of row.errors)
        issue(row.fixture.name + ' · ' + row.fixture.dmxUniverse + '.' + row.fixture.dmxChannel, error);
    if (!patch.valid && !issues.length) issues.push(...patch.errors);
    if (issues.length) throw new MvrImportError(issues);
  }
  validateRig(fixtures, venue);
  const nested = (metadata?.hangs as { version?: number } | undefined)?.version === 2;
  if (capture || nested) {
    const deliveredPlot = typeof metadata?.deliveredPlot === 'string' && UUID.test(metadata.deliveredPlot)
      ? metadata.deliveredPlot.toLowerCase() : undefined;
    // Compare public world-space fields, including parent transforms, even
    // when a CAD editor strips private metadata from the supplied original.
    const currentPlot = (strict || nested) && rows.length === fixtures.length && rows.every(row => row.breakCount === 1)
      ? lightingRevision(rows.map(({node,world},i): PlotRow => [
          node.getAttribute('uuid') ?? '', node.getAttribute('name') ?? '', world,
          (fixtures[i].dmxUniverse-1)*512 + fixtures[i].dmxChannel,
          content(node,'GDTFSpec'), content(node,'GDTFMode'), focuses.get(content(node,'Focus').toLowerCase()),
        ]),floor)
      : undefined;
    const hangs = metadata?.linked && metadata.hangs !== undefined
      ? readHangManifest(metadata.hangs, deliveredPlot, originalProfiles ? currentPlot : undefined,
          root, bytes, lightingLayerId, rows)
      : undefined;
    if (hangs && !hangs.deliveredHangs)
      warnings.add('Studio support links could not be verified on this drawing. Review public MVR parents.');
    if (hangs?.order) {
      // XML must group siblings together. Recover console order only after
      // validating every original profile, owner, pose, model and object ID.
      const index = new Map(rows.map(({node}, i) => [node.getAttribute('uuid')!.toLowerCase(), i]));
      const order = hangs.order.map(id => index.get(id)!);
      rows.splice(0, rows.length, ...order.map(i => rows[i]));
      fixtures.splice(0, fixtures.length, ...order.map(i => fixtures[i]));
    }
    capture?.({root,objects:rows,fixtureCount:objects.length,floor,studio:!!metadata,deliveredPlot,currentPlot,...hangs});
  }
  return { fixtures, venue, warnings: [...warnings] };
}
