import { it, expect } from 'vitest';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { readAugment, saveAugment } from '../augmentExchange';
import { createShow } from '../presets';
import { buildPatch } from '../patch';
import { checkReturn } from '../nativeReturn';

const scene = 'Scene/Scene.json',
  patch = 'Scene/Patch.json';
const uid = (n: number) => '{ba97e560-7746-4871-a41b-' + String(n).padStart(12, '0') + '}';
const asJSON = (x: unknown) => strToU8(JSON.stringify(x));
function sample(size = 2) {
  const items = Array.from({ length: size }, (_, i) => {
    const pos = { x: i / 12 - 1.5, y: i / 10 - 3.5, z: i ? 5 : -1.05 };
    return {
      obj: {
        uid: uid(i),
        name: 'Chan ' + (i + 1),
        console_data: String(i + 1),
        fixture_uid: uid(3000),
        world: { pos },
        local: { pos: { ...pos, x: pos.x + 1e-7 } },
        params: [{ notes: 'café, "pos", }{' }],
      },
    };
  });
  return {
    'version.json': asJSON({ version: '1.0.1.9' }),
    [patch]: strToU8(
      JSON.stringify({ items }, null, 2).replace(/"params"/g, '"big": 98765432109876543210,"params"'),
    ),
    [scene]: asJSON({
      items: [{ obj: { tree: { children: items.map(({ obj }) => ({ type: 5, uid: obj.uid })) } } }],
    }),
    'Scene/Fixture.json': asJSON({ items: [{ obj: { uid: uid(3000), name: 'Sample Spot' } }] }),
    'Resources/Scene.fbx': Uint8Array.of(1, 2, 42, 221),
  };
}
function envelope(bytes: Uint8Array) {
  return {
    'version.json': asJSON({ Version: '3.0.0.305' }),
    'working.a3d': bytes,
    'showdat.dat': Uint8Array.of(1, 2, 3, 4, 255),
    'Resources\\Logo.png': Uint8Array.of(81, 82, 83),
  };
}
const toShow = (file: Uint8Array) => ({ ...createShow('blank'), ...readAugment(file) });
it('reads flat fixture transforms and distinct synthetic disabled patch positions', () => {
  const data = sample();
  const original = zipSync(data);
  const s = toShow(original);
  expect(s.venue.mvrFloorMm).toBe(-1050);
  expect(s.fixtures.every((f) => !f.enabled && f.profile === 'dimmer' && f.ledCount === 1)).toBe(true);
  expect(buildPatch(s.fixtures).valid).toBe(true);
  const first = s.fixtures[0];
  expect(first.id).toBe(uid(0).slice(1, -1));
  expect(first.mvr?.fixtureIdNumeric).toBe(1);
  expect(first.name).toContain('Sample Spot');
  expect(first.y).toBe(1);
  expect((first.x - 0.5) * s.venue.width).toBeCloseTo(-1.5);
  expect((first.depth - 0.5) * s.venue.depth).toBeCloseTo(-3.5);
  expect(saveAugment(s, original)).toEqual(original);
  const { 'Scene/Fixture.json': library, ...withoutLibrary } = data;
  expect(library).toBeDefined();
  expect(readAugment(zipSync(withoutLibrary)).fixtures[0].name).toBe('Chan 1');
});

it('moves 400 reordered mounts and preserves opaque Eos files, transforms, nested assets and numbers', () => {
  const data = sample(400);
  const outer = envelope(zipSync(data));
  const original = zipSync(outer);
  const s = toShow(original);
  s.fixtures.reverse();
  const moved = s.fixtures.at(-1)!;
  moved.x += 0.4 / s.venue.width;
  moved.depth -= 0.65 / s.venue.depth;
  moved.y -= 0.13 / s.venue.height;
  const packed = saveAugment(s, original);
  const updated = unzipSync(packed);
  for (const [name, bytes] of Object.entries(outer)) {
    if (name !== 'working.a3d') expect(updated[name]).toEqual(bytes);
  }
  const files = unzipSync(updated['working.a3d']);
  for (const [name, bytes] of Object.entries(data)) {
    if (name !== patch) expect(files[name]).toEqual(bytes);
  }
  expect(strFromU8(files[patch])).toContain('"big": 98765432109876543210');
  const orig = JSON.parse(strFromU8(data[patch])).items;
  const next = JSON.parse(strFromU8(files[patch])).items;
  expect(next.slice(1)).toEqual(orig.slice(1));
  for (const key of ['world', 'local']) {
    const a = orig[0].obj[key].pos,
      b = next[0].obj[key].pos;
    expect(b.x - a.x).toBeCloseTo(0.4, 9);
    expect(b.y - a.y).toBeCloseTo(-0.65, 9);
    expect(b.z - a.z).toBeCloseTo(0.13, 9);
  }
  expect(readAugment(packed).fixtures).toHaveLength(400);
});

it('refuses to write to unrelated templates or overwrite altered channel assignments', () => {
  const src = zipSync(sample());
  const s = toShow(src);
  s.fixtures[0].mvr!.fixtureIdNumeric = 20;
  expect(() => saveAugment(s, src)).toThrow(/channel/);
  s.fixtures.pop();
  expect(() => saveAugment(s, src)).toThrow(/same fixtures/);
});

it('rejects unsupported parent transforms, identity mismatches and invalid coordinates', () => {
  const data = sample();
  const p = JSON.parse(strFromU8(data[patch]));
  p.items[0].obj.local.pos.x = 1;
  expect(() => readAugment(zipSync({ ...data, [patch]: asJSON(p) }))).toThrow(/position/);
  p.items[0].obj.world.pos.z = null;
  expect(() => readAugment(zipSync({ ...data, [patch]: asJSON(p) }))).toThrow(/position/);
  const roots = JSON.parse(strFromU8(data[scene]));
  roots.items[0].obj.tree.children[1].type = 7;
  expect(() => readAugment(zipSync({ ...data, [scene]: asJSON(roots) }))).toThrow(/unparented/);
  roots.items[0].obj.tree.children[1].type = 5;
  roots.items[0].obj.tree.children[1].uid = uid(0);
  expect(() => readAugment(zipSync({ ...data, [scene]: asJSON(roots) }))).toThrow(/Duplicate/);
});

it('checks ZIP members, checksums and versions before accepting a show', () => {
  const input = sample();
  expect(() => readAugment(zipSync({ ...input, '../bad': Uint8Array.of(1) }))).toThrow(/unsafe/);
  expect(() => readAugment(zipSync({ ...input, 'Scene\\Patch.json': input[patch] }))).toThrow(/Duplicate/);
  expect(() => readAugment(zipSync({ ...input, 'version.json': asJSON({ version: '4.1.1.5' }) }))).toThrow(
    /1.x/,
  );
  const zip = zipSync(input, { level: 0 });
  zip[30 + 'version.json'.length + 6] ^= 1;
  expect(() => readAugment(zip)).toThrow(/checksum/);
  expect(() => readAugment(zip.subarray(0, -1))).toThrow(/ZIP/);
});

it('detects altered Augment3d metadata, missing models and changes outside a 400-mount edit', () => {
  const data = sample(400);
  const sent = zipSync(envelope(zipSync(data)));
  const compare = (files: Record<string, Uint8Array>) =>
    checkReturn(createShow(), 'esf3d', sent, zipSync(envelope(zipSync(files, { level: 0 }))));
  expect(compare(data).issues).toEqual([]);
  const revised = toShow(sent);
  revised.fixtures[21].x += 0.02;
  const moved = unzipSync(unzipSync(saveAugment(revised, sent))['working.a3d']);
  const edited = strFromU8(moved[patch])
    .replace('"world": {', '"world": {"eulers":{"x":20,"y":0,"z":0},')
    .replace('98765432109876543210', '98765432109876543211');
  const changed: Record<string, Uint8Array> = { ...data, [patch]: strToU8(edited) };
  delete changed['Resources/Scene.fbx'];
  const result = compare(changed);
  expect(result.issues).toHaveLength(3);
  expect(result.issues.join()).toMatch(/Patch.json/);
  expect(result.issues.join()).toMatch(/Scene.fbx.*missing/);
  expect(compare({ ...data, [patch]: strToU8(strFromU8(data[patch])
    .replace('98765432109876543210', '98765432109876543211')) }).issues).toHaveLength(1);
  expect(compare({ ...data, 'Scene/Fixture.json': asJSON({ items: [] }) }).issues.join())
    .toContain('Fixture.json');
});

it('identifies Eos migrations and changed programming separately from a new session log', () => {
  const src = envelope(zipSync(sample()));
  const result = checkReturn(createShow(), 'esf3d', zipSync(src), zipSync({
    ...src,
    'version.json': asJSON({ Version: '3.3.11.29' }),
    'showdat.dat': Uint8Array.of(7, 8),
    'showlog.log': strToU8('private log'),
  }));
  expect(result.issues).toHaveLength(2);
  expect(result.issues.join()).toContain('3.0.0.305 → 3.3.11.29');
  expect(result.notes).toEqual(['Eos / showlog.log · added']);
});

it('rejects an empty Eos database, malformed versions and ambiguous patch data', () => {
  const data = sample();
  const file = envelope(zipSync(data));
  expect(() => readAugment(zipSync({ ...file, 'showdat.dat': new Uint8Array() }))).toThrow(/Eos/);
  expect(() => readAugment(zipSync({ ...file, 'version.json': asJSON({ Version: '3.invalid' }) }))).toThrow(/Eos/);
  const bad = zipSync(envelope(zipSync({
    ...data, [patch]: strToU8(strFromU8(data[patch]).replace('"x":', '"x":0,"x":')),
  })));
  expect(() => checkReturn(createShow(), 'esf3d', bad, bad)).toThrow(/Ambiguous patch/);
});
