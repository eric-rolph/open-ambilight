import { unzipSync, zipSync, ZipPassThrough, type Unzipped } from 'fflate';
import { type Fixture, type Venue, type Show, validateRig } from './model';
import { fixture } from './presets';
import { autoPatch } from './patch';

const MiB = 1024 * 1024;
const patch = 'Scene/Patch.json';
const scene = 'Scene/Scene.json';
const library = 'Scene/Fixture.json';
const nested = 'working.a3d';
const invalid = (message: string) => Error('Augment3d · ' + message);
const axis = ['x', 'y', 'z'] as const;
type Point = Record<(typeof axis)[number], number>;
type Mount = { id: string; channel: string; name: string; pos: Point; local: Point };
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

// fflate supports streamed ZIPs where only the central directory carries a CRC.
// Enforce a shared expansion budget across both layers before decompressing.
function archive(bytes: Uint8Array, budget: { remaining: number }) {
  if (bytes.byteLength > 64 * MiB) throw invalid('Choose a file up to 64 MiB.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u16 = (i: number) => view.getUint16(i, true),
    u32 = (i: number) => view.getUint32(i, true);
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && u32(end) !== 0x06054b50) end--;
  if (
    end < Math.max(0, bytes.length - 65557) ||
    end + 22 + u16(end + 20) !== bytes.length ||
    u16(end + 4) ||
    u16(end + 6) ||
    u16(end + 8) !== u16(end + 10) ||
    u16(end + 10) > 4096
  )
    throw invalid('Choose a single ZIP archive with up to 4,096 members.');
  let offset = u32(end + 16);
  if (offset + u32(end + 12) !== end) throw invalid('Invalid ZIP directory.');
  const seen = new Set<string>(),
    entries = new Map<string, { crc: number; size: number }>();
  for (let i = 0; i < u16(end + 10); i++) {
    if (offset + 46 > end || u32(offset) !== 0x02014b50) throw invalid('Corrupt ZIP directory.');
    const flags = u16(offset + 8),
      method = u16(offset + 10),
      packed = u32(offset + 20),
      size = u32(offset + 24);
    const len = u16(offset + 28),
      attrs = u32(offset + 38),
      local = u32(offset + 42);
    if (
      flags & ~0x080e ||
      ![0, 8].includes(method) ||
      attrs & 0x10 ||
      (attrs >>> 28 && attrs >>> 28 !== 8) ||
      (method === 0 && packed !== size) ||
      len > 512 ||
      local + 30 > end ||
      u32(local) !== 0x04034b50 ||
      u16(local + 6) !== flags ||
      u16(local + 8) !== method ||
      u16(local + 26) !== len ||
      local + 30 + len + u16(local + 28) + packed > u32(end + 16)
    )
      throw invalid('Unsupported or incomplete ZIP member.');
    const name = utf8.decode(bytes.subarray(offset + 46, offset + 46 + len));
    // Some Eos 3.0 envelopes store Windows separators on resource files.
    const normalized = name.replaceAll('\\', '/');
    const key = normalized.normalize('NFC').toLowerCase();
    if (
      seen.has(key) ||
      utf8.decode(bytes.subarray(local + 30, local + 30 + len)) !== name ||
      normalized
        .split('/')
        .some(
          (part) =>
            !part ||
            /[. ]$|[\\:*?"<>|\x00-\x1f]/.test(part) ||
            Object.hasOwn(Object.prototype, part) ||
            part === 'prototype',
        )
    )
      throw invalid('Duplicate or unsafe ZIP filename.');
    seen.add(key);
    budget.remaining -= size;
    if (
      budget.remaining < 0 ||
      size > 64 * MiB ||
      ([scene, library, patch, 'version.json'].includes(name) && size > 16 * MiB)
    )
      throw invalid('Archive exceeds the expanded size limit.');
    entries.set(name, { crc: u32(offset + 16), size });
    offset += 46 + len + u16(offset + 30) + u16(offset + 32);
  }
  if (offset !== end) throw invalid('Incomplete ZIP index.');
  const files = unzipSync(bytes);
  for (const [name, { size, crc }] of entries) {
    const data = files[name];
    if (data?.length !== size) throw invalid('Short ZIP member.');
    const digest = new ZipPassThrough(name);
    digest.ondata = () => {};
    digest.push(data, true);
    if (digest.crc >>> 0 !== crc) throw invalid('ZIP checksum failed.');
  }
  return files;
}

function readJson(files: Unzipped, name: string) {
  if (!files[name]) throw invalid('Missing ' + name + '.');
  const text = utf8.decode(files[name]).replace(/^\uFEFF/, '');
  try {
    return JSON.parse(text);
  } catch {
    throw invalid('Invalid JSON in ' + name + '.');
  }
}

function id(value: unknown): string {
  const key = typeof value === 'string' ? value.replace(/^\{(.+)\}$/, '$1').toLowerCase() : '';
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(key) || /^(0|-)+$|^(f|-)+$/.test(key))
    throw invalid('Expected a fixture UUID.');
  return key;
}

function decode(bytes: Uint8Array) {
  const budget = { remaining: 128 * MiB };
  const envelope = archive(bytes, budget);
  const outer = envelope[nested] ? envelope : undefined;
  if (
    outer &&
    (!/^3(?:\.\d+){1,3}$/.test(readJson(outer, 'version.json')?.Version) ||
      !outer['showdat.dat']?.length || outer[patch])
  )
    throw invalid('Expected an Eos 3.x show with one embedded scene.');
  const files = outer ? archive(outer[nested], budget) : envelope;
  if (!/^1(?:\.\d+){1,3}$/.test(readJson(files, 'version.json')?.version))
    throw invalid('Expected an Augment3d 1.x scene.');
  const entries = readJson(files, patch)?.items;
  const roots = readJson(files, scene)?.items;
  const children = roots?.[0]?.obj?.tree?.children;
  if (
    !Array.isArray(entries) ||
    !entries.length ||
    entries.length > 8192 ||
    !Array.isArray(roots) ||
    roots.length !== 1 ||
    !Array.isArray(children)
  )
    throw invalid('Use one scene with 1–8,192 root fixtures.');
  const root = new Set<string>();
  for (const child of children) {
    if (child?.type !== 5) continue;
    const key = id(child.uid);
    if (root.has(key)) throw invalid('Duplicate fixture in scene root.');
    root.add(key);
  }
  const types = new Map<string, string>();
  if (files[library]) {
    const list = readJson(files, library)?.items;
    if (!Array.isArray(list) || list.length > 8192) throw invalid('Check the fixture list.');
    for (const row of list) {
      const key = id(row?.obj?.uid);
      if (types.has(key)) throw invalid('Duplicate fixture definition in Scene/Fixture.json.');
      types.set(key, typeof row.obj.name === 'string' ? row.obj.name : '');
    }
  }
  const channels = new Set<number>();
  const units: Mount[] = entries.map(({ obj }: any) => {
    const key = id(obj.uid);
    if (!root.delete(key)) throw invalid('Expected a unique, unparented fixture at the scene root.');
    const channel = obj.console_data;
    if (
      typeof channel !== 'string' ||
      !/^\d{1,9}$/.test(channel) ||
      !Number(channel) ||
      channels.has(Number(channel))
    )
      throw invalid('Expected unique whole channel numbers.');
    channels.add(Number(channel));
    const pos = obj.world?.pos,
      local = obj.local?.pos;
    if (
      !axis.every(
        (k) =>
          Number.isFinite(pos?.[k]) && Number.isFinite(local?.[k]) && Math.abs(pos[k] - local[k]) <= 1e-5,
      )
    )
      throw invalid('The world and local position must agree at the root.');
    const type = types.get(String(obj.fixture_uid).replace(/[{}]/g, '').toLowerCase());
    const name = [(typeof obj.name === 'string' && obj.name.trim()) || 'Chan ' + channel, type]
      .filter(Boolean)
      .join(' · ')
      .replace(/[\x00-\x1f]/g, ' ')
      .slice(0, 240);
    return { id: key, channel, name, pos, local };
  });
  if (root.size) throw invalid('Scene and patch fixture lists differ.');
  return { outer, files, units };
}

export function augmentInventory(file: Uint8Array) {
  const { outer, files, units } = decode(file);
  if (!outer) throw invalid('Choose an Eos show with embedded scene.');
  // Compare every unpacked member except the containers. Account for position
  // changes by UUID separately, retaining the exact bytes of opaque settings
  // and large vendor IDs that cannot safely pass through JSON.stringify.
  const payloads = new Map<string, Uint8Array>();
  for (const [name, bytes] of Object.entries(outer))
    if (name !== nested && name !== 'showdat.dat') payloads.set('Eos / ' + name, bytes);
  const zero = { x: 0, y: 0, z: 0 };
  const mask = new Map(units.map((_, i) => [i, { local: zero, world: zero }]));
  for (const [name, bytes] of Object.entries(files))
    payloads.set('Augment3d / ' + name, name === patch ? rewrite(bytes, mask) : bytes);
  return {
    units, programming: outer['showdat.dat'], payloads,
    eosVersion: String(readJson(outer, 'version.json').Version),
    sceneVersion: String(readJson(files, 'version.json').version),
  };
}

export function augmentChanges(a: ReturnType<typeof augmentInventory>, b: ReturnType<typeof augmentInventory>) {
  const same = (x: Uint8Array, y: Uint8Array) =>
    x === y || (x.length === y.length && x.every((v, i) => v === y[i]));
  const issues: string[] = [], notes: string[] = [];
  if (!same(a.programming, b.programming)) issues.push('showdat.dat changed · review programming in Eos');
  for (const key of new Set([...a.payloads.keys(), ...b.payloads.keys()])) {
    const before = a.payloads.get(key), after = b.payloads.get(key);
    if (before && after && same(before, after)) continue;
    const status = !before ? 'added' : !after ? 'missing' : 'changed';
    if (key === 'Eos / showlog.log') notes.push(key + ' · ' + status);
    else if (key === 'Eos / version.json' && a.eosVersion !== b.eosVersion)
      issues.push('Eos version.json · ' + a.eosVersion + ' → ' + b.eosVersion + ' · review migration');
    else if (key === 'Augment3d / version.json' && a.sceneVersion !== b.sceneVersion)
      issues.push('Augment3d version.json · ' + a.sceneVersion + ' → ' + b.sceneVersion + ' · review migration');
    else if (key === 'Augment3d / ' + patch)
      issues.push(key + ' · review non-position data, record order or formatting');
    else issues.push(key + ' · ' + status);
  }
  return { issues, notes };
}

export function readAugment(file: Uint8Array): { fixtures: Fixture[]; venue: Venue; warnings: string[] } {
  const { units } = decode(file);
  const floor = Math.min(0, ...units.map((u) => u.pos.z));
  const span = (k: 'x' | 'y') => 2 * Math.max(...units.map((u) => Math.abs(u.pos[k]))) + 2;
  const venue: Venue = {
    width: span('x'),
    depth: span('y'),
    height: Math.max(0, ...units.map((u) => u.pos.z)) - floor + 1,
    ...(floor < 0 ? { mvrFloorMm: floor * 1000 } : {}),
  };
  validateRig([], venue);
  const fixtures = autoPatch(
    units.map(({ id, channel, name, pos }) =>
      fixture(
        'spot',
        'truss',
        0.5 + pos.x / venue.width,
        1 - (pos.z - floor) / venue.height,
        0.5 + pos.y / venue.depth,
        {
          id,
          name,
          enabled: false,
          watts: 0,
          profile: 'dimmer',
          mvr: { sourceId: id, fixtureIdNumeric: Number(channel), fixtureId: channel },
        },
      ),
    ),
  );
  validateRig(fixtures, venue);
  const warnings = [
    'Position reference only. Disabled placeholders have synthetic addresses. No Eos patch, programming, scenery, rotations or output modes are imported.',
    'Saved copies update only fixture positions in the 3D scene. Verify in offline Eos before use and keep the original.',
  ];
  if (floor < 0)
    warnings.push(
      'Lowest position is ' + floor.toFixed(3) + ' m. The reference includes this below-zero offset.',
    );
  return { fixtures, venue, warnings };
}

// Replace only the six numeric tokens of each edited mount. A JSON stringify
// pass would change formatting and round unrelated vendor data with large IDs.
function rewrite(data: Uint8Array, changes: Map<number, Partial<Record<'local' | 'world', Point>>>) {
  const text = utf8.decode(data);
  const chunks: string[] = [];
  const token = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[\[\]{}:,]/g;
  let last = 0,
    applied = 0;
  function next() {
    const part = token.exec(text);
    if (!part) throw invalid('Unexpected end of patch.');
    return part[0];
  }
  function walk(value: string, keys: (string | number)[]) {
    if (keys.length > 48) throw invalid('Patch nesting exceeds the supported limit.');
    if (value === '{' || value === '[') {
      const array = value === '[',
        seen = new Set<string>();
      let t = next(),
        i = 0;
      while (t !== '}' && t !== ']') {
        if (array) walk(t, [...keys, i++]);
        else {
          const key = JSON.parse(t);
          if (seen.has(key)) throw invalid('Ambiguous patch field.');
          seen.add(key);
          next();
          walk(next(), [...keys, key]);
        }
        t = next();
        if (t === ',') t = next();
      }
      return;
    }
    if (
      keys.length === 6 &&
      keys[0] === 'items' &&
      keys[2] === 'obj' &&
      keys[4] === 'pos' &&
      (keys[3] === 'local' || keys[3] === 'world') &&
      axis.includes(keys[5] as keyof Point)
    ) {
      const target = changes.get(keys[1] as number)?.[keys[3]];
      if (!target) return;
      const n = target[keys[5] as keyof Point];
      applied++;
      if (n !== Number(value)) {
        chunks.push(text.slice(last, token.lastIndex - value.length), String(n));
        last = token.lastIndex;
      }
    }
  }
  walk(next(), []);
  if (applied !== changes.size * 6) throw invalid('Could not locate all position fields.');
  const result = new TextEncoder().encode(chunks.join('') + text.slice(last));
  if (result.length > 16 * MiB) throw invalid('Updated patch exceeds 16 MiB.');
  return result;
}

export function saveAugment(show: Show, template: Uint8Array): Uint8Array<ArrayBuffer> {
  validateRig(show.fixtures, show.venue);
  const { files, outer, units } = decode(template);
  const fixtures = new Map(show.fixtures.map((f) => [f.id, f]));
  if (units.length !== fixtures.size) throw invalid('Use the original file with exactly the same fixtures.');
  const v = show.venue;
  const changes = new Map<number, { world: Point; local: Point }>();
  units.forEach((unit, i) => {
    const f = fixtures.get(unit.id);
    if (!f || f.mvr?.sourceId !== unit.id || f.mvr.fixtureIdNumeric !== Number(unit.channel))
      throw invalid('A fixture UUID or Eos channel differs from the original.');
    const world = {
      x: (f.x - 0.5) * v.width,
      y: (f.depth - 0.5) * v.depth,
      z: (1 - f.y) * v.height + (v.mvrFloorMm ?? 0) / 1000,
    };
    const local = { ...unit.local };
    let moved = false;
    for (const k of axis) {
      const delta = world[k] - unit.pos[k];
      if (Math.abs(delta) < 1e-9) world[k] = unit.pos[k];
      else {
        local[k] += delta;
        moved = true;
      }
    }
    if (moved) changes.set(i, { world, local });
  });
  if (!changes.size) return new Uint8Array(template);
  files[patch] = rewrite(files[patch], changes);
  const packed = zipSync(files, { level: 3 });
  if (outer) outer[nested] = packed;
  const result = outer ? zipSync(outer, { level: 3 }) : packed;
  decode(result);
  return result;
}
