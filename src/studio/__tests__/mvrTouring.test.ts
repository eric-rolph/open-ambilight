import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { exportMvr, importMvr, importMvrForStudio, readMvrDocument } from '../mvr';
import { mvrDraft } from '../mvrDraft';
import { inspectMvr } from '../mvrScene';
import { productionNightfall } from '../nightfallRig';
import { buildPatch } from '../patch';
import { exportPortablePlot } from '../portablePlot';
import { fixture } from '../presets';

const scene = 'GeneralSceneDescription.xml';
const venue = { width: 20, depth: 10, height: 8 };
const unit = fixture('spot', 'truss', 0.5, 0.5, 0.5, { id: 'local-spot', enabled: true });
const edit = (bytes: Uint8Array, transform: (xml: string) => string) => {
  const files = unzipSync(bytes);
  files[scene] = strToU8(transform(strFromU8(files[scene])));
  return zipSync(files);
};

describe('External plot exchange', () => {
  it.each([
    [false, 101, 40440],
    [true, 93, 37344],
  ] as const)(
    'keeps the complete Red Rocks patch and reconciles external XYZ edits, compact=%s',
    async (compact, universes, slots) => {
      const show = productionNightfall(compact, 'redrocks');
      show.fixtures[0].accessory = { name: 'Diffusion', transmission: 0.74, angle: 42 };
      show.fixtures[0].prismFit = {catalog:show.fixtures[0].personality!.catalog!, circular:6, linear:7, travel:180, rpm:90};
      show.fixtures[192].pixelFeed = 'strip-floor';
      const bytes = exportPortablePlot(show.fixtures, show.venue, show.set);
      const unedited = await inspectMvr(bytes, venue);
      expect(unedited.fixtureErrors).toEqual([]);
      const rig = unedited.rig!;
      expect(rig.fixtureCount).toBe(400);
      expect(rig.venue).toEqual(show.venue);
      const patch = buildPatch(rig.fixtures);
      expect(patch).toMatchObject({ valid: true, pixels: 9600, channels: slots });
      expect(patch.universes).toHaveLength(universes);
      // MVR coordinates are in millimetres. The reader rounds stage ratios to 12 decimals.
      for (const [i, { x, y, depth, ...expected }] of show.fixtures.entries()) {
        const { x: u, y: v, depth: w, ...received } = rig.fixtures[i];
        expect(received).toEqual(expected);
        expect(Math.max(Math.abs(x - u), Math.abs(y - v), Math.abs(depth - w))).toBeLessThan(1e-11);
      }
      expect(mvrDraft(show, unedited, 'xyz', new Set()).update).toMatchObject({ matched: 400, changed: 0 });
      const moved = edit(bytes, (xml) =>
        xml.replace(
          /(<Matrix>(?:\{[^}]+\}){3}\{)([^,]+),/,
          (_, before, x) => before + (Number(x) + 250) + ',',
        ),
      );
      const updated = mvrDraft(show, await inspectMvr(moved, venue), 'xyz', new Set());
      expect(updated.update).toMatchObject({ matched: 400, changed: 1, ignored: 0, unmatched: 0 });
      expect((updated.next.fixtures[0].x - show.fixtures[0].x) * show.venue.width).toBeCloseTo(0.25, 9);
      expect(updated.next.cues).toBe(show.cues);
      expect(updated.next.fixtures[0].personality).toBe(show.fixtures[0].personality);
      // Other applications can rewrite the plot without retaining custom UserData.
      const stripped = edit(moved, (xml) => xml.replace(/<UserData>.*?<\/UserData>/s, ''));
      const external = await inspectMvr(stripped, show.venue);
      expect(external.fixtureErrors).toEqual([]);
      expect(external.sceneryErrors).toEqual([]);
      expect(external.items).toHaveLength(show.set!.length);
      expect(external.rig!.fixtures.every((f) => !f.enabled)).toBe(true);
      const independent = buildPatch(external.rig!.fixtures);
      expect(independent).toMatchObject({ valid: true, channels: slots });
      expect(independent.universes).toHaveLength(universes);
      expect(mvrDraft(show, external, 'xyz', new Set()).update).toMatchObject({ matched: 400, changed: 1 });
    },
    20000,
  );

  it('keeps the original vertical datum after all previously below-deck lamps move up', () => {
    const elevated = { ...venue, mvrFloorMm: -1250 };
    const spot = { ...unit, accessory: { name: 'Frost frame', transmission: 0.8 } };
    const bytes = exportMvr([spot], elevated);
    const rig = readMvrDocument(bytes, venue);
    expect(rig.objects[0].world[11]).toBe(2750);
    expect(rig.floor).toBe(-1250);
    expect(rig.venue).toEqual(elevated);
    expect(rig.fixtures).toEqual([spot]);
    expect(rig.warnings).toEqual([]);
    const corrupt = edit(bytes, (xml) => xml.replace('"datumMm":-1250', '"datumMm":-500'));
    expect(() => importMvrForStudio(corrupt, venue)).toThrow(/deck height/);
  });

  it('treats an externally revised profile as unreviewed even with the same label and footprint', () => {
    const files = unzipSync(exportPortablePlot([unit], venue));
    const name = Object.keys(files).find((n) => n.endsWith('.gdtf'))!;
    const nested = unzipSync(files[name]);
    const document = strFromU8(nested['description.xml']);
    nested['description.xml'] = strToU8(document.replace(/Manufacturer="[^"]+"/, 'Manufacturer="External"'));
    files[name] = zipSync(nested);
    const revised = importMvrForStudio(zipSync(files), venue);
    expect(revised.fixtures[0]).toMatchObject({ enabled: false, personality: { manufacturer: 'External' } });
    expect(revised.warnings.join()).toContain('profile changed');
  });

  it('never restores the saved channel map after links are removed, mismatched or duplicated', () => {
    const bytes = exportPortablePlot([unit], venue);
    const files = unzipSync(bytes);
    const name = Object.keys(files).find((n) => n.endsWith('.gdtf'))!;
    expect(name).toBeTruthy();
    const collision = zipSync({ ...files, [name.toUpperCase()]: files[name] });
    expect(() => importMvrForStudio(collision, venue)).toThrow(/Duplicate GDTF/);
    delete files[name];
    expect(() => importMvrForStudio(zipSync(files), venue)).toThrow(/Missing embedded/);
    const stripped = edit(bytes, (xml) => xml.replace(/<GDTFSpec>.*?<\/GDTFMode>/, ''));
    expect(() => importMvrForStudio(stripped, venue)).toThrow(/No fixture profile/);
    const mismatch = edit(bytes, (xml) =>
      xml.replace(/<GDTFMode>.*?<\/GDTFMode>/, '<GDTFMode>Wrong</GDTFMode>'),
    );
    expect(() => importMvrForStudio(mismatch, venue)).toThrow(/Unknown GDTF mode/);
    const duplicate = edit(bytes, (xml) =>
      xml.replace('</GDTFMode>', '</GDTFMode><GDTFMode>Other</GDTFMode>'),
    );
    expect(() => importMvrForStudio(duplicate, venue)).toThrow(/Multiple GDTF/);
  });

  it('rejects a specialist replacement even if the original mode, file name and private data remain', () => {
    const files = unzipSync(exportPortablePlot([unit], venue));
    const name = Object.keys(files).find((n) => n.endsWith('.gdtf'))!;
    const nested = unzipSync(files[name]);
    const document = strFromU8(nested['description.xml']);
    nested['description.xml'] = strToU8(
      document.replace('<Geometries>', '<Geometries><Laser Name="Invalid"/>'),
    );
    files[name] = zipSync(nested);
    const bytes = zipSync(files);
    for (const read of [importMvrForStudio, importMvr])
      expect(() => read(bytes, venue)).toThrow(/specialist/i);
  });
});
