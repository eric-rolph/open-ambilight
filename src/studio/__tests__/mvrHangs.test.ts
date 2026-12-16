import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { lightingLayerId, readMvrDocument, stableUuid } from '../mvr';
import { inspectMvr } from '../mvrScene';
import { productionNightfall } from '../nightfallRig';
import { exportPortablePlot, scenicPieceId } from '../portablePlot';
import { createShow, fixture } from '../presets';
import { createPiece } from '../scenic';

const xml = 'GeneralSceneDescription.xml';
const venue = { ...createShow('blank').venue, mvrFloorMm: -350 };
const fixtures = ['head', stableUuid('second').toUpperCase(), 'free'].map((id, i) =>
  fixture('moving_head', 'truss', 0.2 + i * 0.1, 0.4, 0.3, { id, dmxChannel: 1 + 10 * i }),
);
const pieces = ['a', 'b'].map((id, i) => ({
  ...createPiece('box', venue),
  id,
  name: 'A & B <bridge> "west" 💡',
  x: 2 + i,
  hung: [fixtures[i].id],
}));
const source = exportPortablePlot(fixtures, venue, pieces);
const read = (bytes = source) => readMvrDocument(bytes, venue);
function edit(action: (str: string) => string) {
  const files = unzipSync(source);
  files[xml] = strToU8(action(strFromU8(files[xml])));
  return zipSync(files);
}
function metadata(change: (data: any) => void) {
  return edit((s) =>
    s.replace(/(<Data [^>]*>)(.*?)(<\/Data>)/s, (_, a, json, b) => {
      const d = JSON.parse(json);
      change(d);
      return a + JSON.stringify(d) + b;
    }),
  );
}

describe('delivered fixture supports', () => {
  it('round-trips all fixture IDs, support order and explicit free mounts while leaving both layers flat', () => {
    const doc = read();
    expect(doc.currentPlot).toBe(doc.deliveredPlot);
    expect(doc.hangRevision).toBeTruthy();
    expect(doc.deliveredHangs).toEqual({
      [stableUuid('head')]: scenicPieceId('a'),
      [stableUuid('second')]: scenicPieceId('b'),
      [stableUuid('free')]: null,
    });
    expect(
      doc.objects.every((o) => o.node.parentElement!.parentElement!.getAttribute('uuid') === lightingLayerId),
    ).toBe(true);
    expect(doc.warnings).toEqual([]);
    expect(read(zipSync(unzipSync(source), { level: 0 })).deliveredHangs).toEqual(doc.deliveredHangs);
    const reversed = read(
      exportPortablePlot(fixtures, venue, [{ ...pieces[0], hung: [fixtures[1].id, fixtures[0].id] }]),
    );
    expect(Object.keys(reversed.deliveredHangs!)).toEqual([
      stableUuid('second'),
      stableUuid('head'),
      stableUuid('free'),
    ]);
  });

  it('identifies a different delivery on support change alone and withholds stale ownership even when no fixture moved', () => {
    const doc = read();
    const different = read(
      exportPortablePlot(
        fixtures,
        venue,
        pieces.map((p, i) => ({ ...p, hung: [fixtures[1 - i].id] })),
      ),
    );
    expect(different.deliveredPlot).toBe(doc.deliveredPlot);
    expect(different.hangRevision).not.toBe(doc.hangRevision);
    const incoming = read(
      edit((s) =>
        s.replace(
          /<Fixture uuid=.*?<\/Fixture>/s,
          '<GroupObject uuid="' +
            stableUuid('tour') +
            '"><ChildList><Truss uuid="' +
            stableUuid('other') +
            '"><ChildList>$&</ChildList></Truss></ChildList></GroupObject>',
        ),
      ),
    );
    expect(incoming.currentPlot).toBe(doc.currentPlot);
    expect(incoming.hangRevision).toBe(doc.hangRevision);
    expect(incoming.deliveredHangs).toBeUndefined();
    expect(incoming.warnings.join()).toMatch(/support links/);
  });

  it('keeps the delivery ID but withholds the manifest on changes to public fixtures, layer identity, geometry or scenery', () => {
    const expected = read().hangRevision;
    const damaged = unzipSync(source);
    const file = 'set-' + scenicPieceId('a') + '.glb';
    damaged[file][damaged[file].length - 1] ^= 1;
    const nested = unzipSync(source);
    const profile = Object.keys(nested).find((k) => k.endsWith('.gdtf'))!;
    const gdtf = unzipSync(nested[profile]);
    gdtf['description.xml'] = strToU8(
      strFromU8(gdtf['description.xml']).replace(/Manufacturer="[^"]+"/, 'Manufacturer="Another vendor"'),
    );
    nested[profile] = zipSync(gdtf);
    for (const file of [
      edit((s) => s.replace(/<Fixture uuid="([^"]+)" name="[^"]+"/, '<Fixture uuid="$1" name="Edited"')),
      edit((s) => s.replace('</Fixture>', '<Position>' + scenicPieceId('b') + '</Position></Fixture>')),
      edit((s) =>
        s.replace('<Layer uuid="' + lightingLayerId + '"', '<Layer uuid="' + stableUuid('different') + '"'),
      ),
      edit((s) =>
        s.replace(
          '<SceneObject uuid="' + scenicPieceId('b') + '"',
          '<SceneObject uuid="' + scenicPieceId('a') + '"',
        ),
      ),
      edit((s) => s.replace(/<Layer uuid="[^"]+" name="Scenery">.*?<\/Layer>/s, '')),
      edit((s) =>
        s.replace(/(<SceneObject .*?<Matrix>).*?<\/Matrix>/s, '$1{1,0,0}{0,1,0}{0,0,1}{125,0,0}</Matrix>'),
      ),
      zipSync(damaged),
      zipSync(nested),
    ]) {
      const changed = read(file);
      expect(changed.hangRevision).toBe(expected);
      expect(changed.deliveredHangs).toBeUndefined();
    }
  });

  it('distinguishes missing coverage from an explicit free mount, rejecting corrupt records without discarding the patch', () => {
    const free = read(exportPortablePlot(fixtures, venue, [createPiece('truss', venue)]));
    expect(Object.values(free.deliveredHangs!)).toEqual([null, null, null]);
    const old = read(
      metadata((m) => {
        delete m.hangs;
      }),
    );
    expect(old.warnings).toEqual([]);
    for (const doc of [
      old,
      read(exportPortablePlot(fixtures, venue)),
      read(edit((s) => s.replace(/<UserData>.*?<\/UserData>/s, ''))),
      read(
        metadata((m) => {
          m.hangs.version = 2;
        }),
      ),
      read(
        metadata((m) => {
          m.hangs.owners.pop();
        }),
      ),
      read(
        metadata((m) => {
          m.hangs.owners[0][1] = null;
        }),
      ),
      read(
        metadata((m) => {
          m.hangs.owners[0] = m.hangs.owners[1];
        }),
      ),
      read(
        metadata((m) => {
          m.hangs.owners[0][0] = '__proto__';
        }),
      ),
      read(
        metadata((m) => {
          m.hangs = {};
        }),
      ),
    ]) {
      expect(doc.deliveredHangs).toBeUndefined();
      expect(doc.hangRevision).toBeUndefined();
      expect(doc.fixtureCount).toBe(3);
    }
    expect(() => exportPortablePlot(fixtures, venue, [{ ...pieces[0], hung: ['missing'] }])).toThrow(
      /hanging fixtures/,
    );
  });

  it('accounts for the 400-fixture touring plot with the complete embedded set', async () => {
    const show = productionNightfall(false, 'redrocks');
    const drawing = await inspectMvr(
      exportPortablePlot(show.fixtures, show.venue, show.set),
      show.venue,
      show,
    );
    const expected: Record<string, string | null> = Object.fromEntries(
      show.fixtures.map((f) => [stableUuid(f.id).toLowerCase(), null]),
    );
    for (const piece of show.set!)
      for (const id of piece.hung ?? []) expected[stableUuid(id).toLowerCase()] = scenicPieceId(piece.id);
    expect(Object.keys(expected)).toHaveLength(400);
    expect(drawing.rig?.deliveredHangs).toEqual(expected);
  });
});
