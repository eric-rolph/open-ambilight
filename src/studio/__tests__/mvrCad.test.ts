import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { productionNightfall } from '../nightfallRig';
import { exportPortablePlot } from '../portablePlot';
import { inspectMvr } from '../mvrScene';
import { mvrDraft } from '../mvrDraft';
import { defaultCad } from '../mvrCad';
import { exportMvr } from '../mvr';
import { patchProfile } from '../patchProfile';
import { compareMvr } from '../mvrCompare';
import { reviseMvr } from '../mvrRevision';
import { buildPatch } from '../patch';
import { writeGLB } from '../scenicGltf';
import { exportGLB, importCAD } from '../scenicCad';
import { glbMesh } from '../mvrMesh';
import { freshTransfer, loadTransfer, serializeTransfer } from '../tourData';
import { exportBundle } from '../bundleData';

const xml = 'GeneralSceneDescription.xml';
const show = productionNightfall(false, 'redrocks');
const source = exportPortablePlot(show.fixtures, show.venue, show.set);
function foreign(edit = (s: string) => s, bytes = source) {
  const archive = unzipSync(bytes);
  let text = strFromU8(archive[xml])
    .replace(/<UserData>.*?<\/UserData>/s, '')
    .replace(/<Function>.*?<\/Function>/g, '')
    .replace(/<FixtureIDNumeric>.*?<\/FixtureIDNumeric>/g, '')
    .replace(/<Fixture uuid="([^"]+)"/g, (s: string) => s.replace(/[a-f0-9-]{36}/, (id) => id.toUpperCase()));
  const profiles = Object.keys(archive).filter((x) => x.endsWith('.gdtf'));
  for (const [i, file] of profiles.entries()) {
    const name = 'renamed-' + i + '.gdtf';
    text = text.replaceAll(file, name);
    archive[name] = archive[file];
    delete archive[file];
  }
  archive[xml] = strToU8(edit(text));
  return zipSync(archive, { level: 1 });
}
const moved = (s: string) =>
  s
    .replace(/(<Matrix>(?:\{[^}]+\}){3}\{)([^,]+),/, (_, before, x) => before + (+x + 250) + ',')
    .replace('{1,0,0}{0,1,0}{0,0,1}', '{0,0,-1}{0,1,0}{1,0,0}')
    .replace('name="Truss 1 1"', 'name="New special"')
    .replace(/<Address break="0">\d+/, '<Address break="0">51713');
const read = (bytes: Uint8Array) => inspectMvr(bytes, show.venue, show);

describe('verified return of a Studio touring plot from CAD', () => {
  it.each(['v3', 'v2', true] as const)(
    'keeps older planning profiles linked in Studio masters and renamed CAD copies, version %s',
    async (version) => {
      const cache = new Map<string, ReturnType<typeof patchProfile>>();
      const links = show.fixtures.map((f) => {
        const key = JSON.stringify(f.personality);
        if (!cache.has(key)) cache.set(key, patchProfile(f, version));
        return cache.get(key)!;
      });
      const archive = unzipSync(exportMvr(show.fixtures, show.venue, links));
      for (const link of links) archive[link.file] = link.bytes;
      const prior = zipSync(archive);
      expect((await read(prior)).rig?.fixtures.map((f) => f.id)).toEqual(show.fixtures.map((f) => f.id));
      const cad = foreign(moved, prior);
      expect((await read(cad)).rig?.cadMatch).toBe(true);
      const report = compareMvr(show, cad);
      expect(report.rows.filter((r) => r.returned?.profileBytes === 'identical')).toHaveLength(400);
      const revised = reviseMvr(cad, show.fixtures, show.venue);
      expect(revised.changes).toHaveLength(1);
      expect(reviseMvr(revised.bytes!, show.fixtures, show.venue).changes).toHaveLength(0);
    },
    20000,
  );
  it('requires an external archive and handles 400 equivalent renames without replacing programming', async () => {
    expect((await read(source)).rig?.cadMatch).toBeFalsy();
    const study = await read(foreign());
    expect(study.rig?.cadMatch).toBe(true);
    const result = mvrDraft(show, study, 'cad', new Set());
    expect(result.next).toBe(show);
    expect(result.update).toMatchObject({ matched: 400, changed: 0, differences: [] });
  });
  it('keeps the original local IDs, groups, cue targets and optics while selecting edits', async () => {
    const bytes = foreign(moved);
    const study = await read(bytes);
    const run = (options = defaultCad) => mvrDraft(show, study, 'cad', new Set(), false, options);
    const a = show.fixtures[0];
    const result = run();
    expect(result.update?.changed).toBe(1);
    expect(result.update?.differences?.map((d) => d.field)).toEqual(['xyz', 'axes', 'name', 'patch']);
    const b = result.next.fixtures[0];
    expect((b.x - a.x) * show.venue.width).toBeCloseTo(0.25, 7);
    expect(b).toMatchObject({
      id: a.id,
      group: a.group,
      rotation: 90,
      dmxUniverse: a.dmxUniverse,
      name: a.name,
      enabled: a.enabled,
    });
    const label = run({ xyz: false, axes: false, name: true, patch: false });
    expect(label.next.fixtures[0]).toEqual({ ...a, name: 'New special' });
    const skipped = run({ ...defaultCad, name: true, patch: true, excluded: new Set([0]) });
    expect(skipped.next).toBe(show);
    expect(skipped.update?.differences?.map((d) => d.summary).slice(0, 2)).toEqual([
      'X +250 mm',
      'Roll 0° → 90°',
    ]);
    const complete = run({ ...defaultCad, name: true, patch: true }).next;
    expect(complete.fixtures[0]).toMatchObject({
      dmxUniverse: 102,
      dmxChannel: 1,
      enabled: false,
      name: 'New special',
    });
    expect(complete.fixtures.slice(1)).toEqual(show.fixtures.slice(1));
    expect(complete.cues).toEqual(show.cues);
    expect(complete.set).toEqual(show.set);
    expect(buildPatch(complete.fixtures).valid).toBe(true);
    expect(mvrDraft(complete, study, 'cad', new Set()).update?.changed).toBe(0);
    expect(show.fixtures[0].dmxUniverse).toBe(1);
    expect(() => mvrDraft(show, { ...study, floor: -200 }, 'cad', new Set())).toThrow(/deck heights/);
  });
  it('matches copied fixtures by their exported UUID even if a parent ID was inherited', async () => {
    const f = show.fixtures[0];
    const copy = {
      ...f,
      mvr: { sourceId: 'c42cbd23-42e2-40d4-af9c-88ef63bcdef4', fixtureId: 'Old' },
    };
    const project = { ...show, fixtures: [copy, ...show.fixtures.slice(1)] };
    const bytes = foreign(moved, exportPortablePlot(project.fixtures, project.venue));
    const study = await inspectMvr(bytes, project.venue, project);
    const result = mvrDraft(project, study, 'cad', new Set());
    expect(result.update?.matched).toBe(400);
    expect(result.next.fixtures[0].mvr?.fixtureId).toBeUndefined();
  });
  it('disallows an incomplete address swap but leaves the pair available', async () => {
    const pair = show.fixtures.slice(0, 2);
    const addresses = pair.map((f) => (f.dmxUniverse - 1) * 512 + f.dmxChannel).reverse();
    const swapped = foreign((text) =>
      text.replace(/<Address break="0">\d+/g, (start) =>
        addresses.length ? '<Address break="0">' + addresses.shift() : start,
      ),
    );
    const study = await read(swapped);
    const edits = { ...defaultCad, patch: true };
    expect(mvrDraft(show, study, 'cad', new Set(), false, edits).update?.changed).toBe(2);
    expect(() =>
      mvrDraft(show, study, 'cad', new Set(), false, { ...edits, excluded: new Set([1]) }),
    ).toThrow();
    expect(show.fixtures[0].dmxChannel).toBe(1);
  });
  it('keeps double-sided scenic geometry visible through MVR and plain GLB exchanges', async () => {
    const glb = writeGLB(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 1]), true);
    const mesh = importCAD('return.glb', glb, show.venue);
    const study = await read(exportPortablePlot(show.fixtures, show.venue, [mesh]));
    const item = study.items[0];
    expect(item.source.mesh?.doubleSided).toBe(true);
    expect(item.preview.mesh?.doubleSided).toBe(true);
    const withMesh = { ...show, set: [item.source] };
    const production = JSON.parse(exportBundle(withMesh, 'show'));
    expect(production.set[0].mesh.doubleSided).toBe(true);
    const map = JSON.parse(serializeTransfer(show, freshTransfer(show, withMesh)));
    expect(loadTransfer(show, map).destination.set?.[0].mesh?.doubleSided).toBe(true);
    map.destination.set[0].mesh.doubleSided = 'false';
    expect(() => loadTransfer(show, map)).toThrow();
    const saved = exportGLB(withMesh);
    expect(glbMesh(new Uint8Array(saved)).doubleSided).toBe(true);
    const plot = unzipSync(exportPortablePlot(show.fixtures, show.venue, [item.source]));
    const file = Object.keys(plot).find((k) => k.endsWith('.glb'))!;
    expect(glbMesh(plot[file]).doubleSided).toBe(true);
  });
  it.each([
    [
      'UUID',
      (s: string) =>
        s.replace(/<Fixture uuid="[^"]+"/, '<Fixture uuid="7afda9d2-f7a7-41b8-b088-7a77d55a38a0"'),
    ],
    ['mode', (s: string) => s.replace('<GDTFMode>', '<GDTFMode>other')],
    ['profile link', (s: string) => s.replace(/renamed-0.gdtf/, 'renamed-1.gdtf')],
    ['overlap', (s: string) => s.replace(/<Address break="0">\d+/, '<Address break="0">66')],
  ] as const)('declines a mismatched %s', async (_, change) => {
    const study = await read(foreign(change));
    expect(study.rig?.cadMatch).toBeFalsy();
    expect(() => mvrDraft(show, study, 'cad', new Set())).toThrow();
  });
});
