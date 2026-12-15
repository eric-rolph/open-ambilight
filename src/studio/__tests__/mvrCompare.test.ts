import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { compareMvr, mvrComparisonCsv } from '../mvrCompare';
import { stableUuid } from '../mvr';
import { productionNightfall } from '../nightfallRig';
import { exportPortablePlot } from '../portablePlot';
import { fixture } from '../presets';

const scene = 'GeneralSceneDescription.xml';
const venue = { width: 20, depth: 10, height: 8, mvrFloorMm: -350 };
const rig = {
  venue,
  fixtures: ['First', 'Second', 'Third'].map((name, i) =>
    fixture('spot', 'truss', 0.5, 0.5, 0.5, { name, id: name, dmxChannel: 1 + 3 * i }),
  ),
};
function mvr(contents: string) {
  return zipSync({
    [scene]: strToU8(
      '<GeneralSceneDescription verMajor="1"><Scene><Layers><Layer><ChildList>' +
        contents +
        '</ChildList></Layer></Layers></Scene></GeneralSceneDescription>',
    ),
  });
}
function unit(id: string, name: string, num: number, extra = '') {
  return (
    '<Fixture uuid="' +
    stableUuid(id) +
    '" name="' +
    name +
    '"><FixtureID>' +
    num +
    '</FixtureID><Addresses><Address>' +
    Math.max(1, num) +
    '</Address></Addresses>' +
    extra +
    '</Fixture>'
  );
}
describe('MVR return report', () => {
  it('compares 400 Red Rocks fixtures without importing, even after one mode is lost during CAD exchange', () => {
    const show = productionNightfall(false, 'redrocks');
    const data = exportPortablePlot(show.fixtures, show.venue, show.set);
    const ok = compareMvr(show, data);
    expect(ok.totals).toMatchObject({ uuid: 400, changed: 0, issues: 0 });
    const files = unzipSync(data);
    const eight = ok.rows[399].studio!.spec,
      other = ok.rows.find((r) => r.studio!.mode.startsWith('64 pixels'))!.studio!.spec;
    const combined = 'Renamed.gdtf';
    const xml = strFromU8(files[scene])
      .replaceAll(eight, combined)
      .replaceAll(other, combined)
      .replaceAll(/<FixtureIDNumeric>\d+<\/FixtureIDNumeric>/g, '');
    files[scene] = strToU8(xml);
    files[combined] = files[other];
    delete files[eight];
    delete files[other];
    const result = compareMvr(show, zipSync(files));
    expect(result.totals).toMatchObject({ uuid: 400, changed: 400, issues: 32, missing: 0, unexpected: 0 });
    expect(
      result.rows.every(
        (r) =>
          r.changes.includes('Numeric ID') && !r.changes.includes('Position') && !r.changes.includes('DMX'),
      ),
    ).toBe(true);
    expect(result.rows[399].returned!.issues.join(' ')).toMatch(/Unknown GDTF mode/);
    expect(result.rows.filter((r) => r.returned?.profileBytes === 'identical')).toHaveLength(368);
  }, 20000);
  it('uses the actual world matrix and edited patch, refusing stale private data', () => {
    const before = JSON.stringify(rig);
    const files = unzipSync(exportPortablePlot(rig.fixtures, venue));
    const xml = strFromU8(files[scene])
      .replace(
        '<ChildList>',
        '<ChildList><GroupObject><Matrix>{0,1,0}{-1,0,0}{0,0,1}{300,-400,0}</Matrix><ChildList>',
      )
      .replace('</ChildList></Layer>', '</ChildList></GroupObject></ChildList></Layer>')
      .replace('break="0">1<', 'break="0">514<')
      .replace(/<GDTFMode>[^<]*</, '<GDTFMode>Changed<')
      .replace(/<UserData>.*?<\/UserData>/, '<UserData>invalid</UserData>');
    const result = compareMvr(rig, zipSync({ [scene]: strToU8(xml) }));
    expect(result.rows[0]).toMatchObject({
      match: 'uuid',
      deltaMm: [300, -400, 0],
      distanceMm: 500,
      axisDegrees: 90,
      returned: { address: '2.2', mode: 'Changed' },
    });
    expect(result.rows[0].changes).toEqual(
      expect.arrayContaining(['DMX', 'Mode', 'Position', 'Orientation']),
    );
    expect(result.totals.issues).toBe(3);
    expect(JSON.stringify(rig)).toBe(before);
  });
  it('finds overlapping slots and footprints that spill outside the universe', () => {
    const files = unzipSync(exportPortablePlot(rig.fixtures, venue));
    files[scene] = strToU8(
      strFromU8(files[scene])
        .replace('break="0">4<', 'break="0">3<')
        .replace('break="0">7<', 'break="0">511<'),
    );
    const result = compareMvr(rig, zipSync(files));
    expect(result.totals.issues).toBe(3);
    expect(result.rows[0].returned?.issues).toContain('Overlapping DMX footprints.');
    expect(result.rows[2].returned?.issues.join(' ')).toMatch(/beyond universe/);
  });
  it('reserves UUID identities before unique reciprocal number and name candidates', () => {
    const r = compareMvr(
      rig,
      mvr(
        unit('a', 'Different', 2) +
          unit('b', 'Third', 21) +
          unit('First', 'Altered', 1) +
          unit('c', 'Added', 99),
      ),
    );
    expect(r.rows.map((m) => m.match)).toEqual(['uuid', 'number', 'name', 'unexpected']);
    expect(r.rows[1].returned?.row).toBe(1);
    expect(r.rows[2].returned?.row).toBe(2);
    expect(r.rows[3].studio).toBeUndefined();
  });
  it('does not pair conflicting evidence, repeated UUIDs or occupied matches', () => {
    const conflict = compareMvr(rig, mvr(unit('a', 'Second', 1) + unit('b', 'First', 2)));
    expect(conflict.totals).toMatchObject({ ambiguous: 4, missing: 1, number: 0, name: 0 });
    const duplicate = compareMvr(rig, mvr(unit('First', 'First', 1) + unit('First', 'Second', 2)));
    expect(duplicate.totals).toMatchObject({ uuid: 0, ambiguous: 4, missing: 1 });
    const occupied = compareMvr(rig, mvr(unit('First', 'Second', 2) + unit('other', 'First', 1)));
    expect(occupied.totals).toMatchObject({ uuid: 1, ambiguous: 2, missing: 1 });
  });
  it('reports invalid transforms and unpatchable breaks without inventing placement or DMX starts', () => {
    const r = compareMvr(
      rig,
      mvr(
        '<GroupObject><Matrix>bad</Matrix><ChildList>' +
          unit('First', 'First', 1).replace(
            '<Address>1',
            '<Address break="1">4</Address><Address break="0">0',
          ) +
          '</ChildList></GroupObject>' +
          unit('Second', 'Second', 4),
      ),
    );
    expect(r.rows[0].returned?.address).toEqual('');
    expect(r.rows[0].returned?.world).toBeUndefined();
    expect(r.rows[0].distanceMm).toBeUndefined();
    expect(r.rows[0].returned!.issues.join(' ')).toMatch(/Unknown pose/);
    expect(r.rows[1].returned!.issues.join(' ')).toMatch(/Duplicate DMX/);
    expect(r.returnedMounts).toBe(2);
    expect(r.returnedRows).toBe(3);
  });
  it('preserves real labels in JSON and quotes spreadsheet formulas in the CSV', () => {
    const result = compareMvr(rig, mvr(unit('First', '=A1,&quot;Z&quot;', 1)));
    expect(result.rows[0].returned?.name).toBe('=A1,"Z"');
    const csv = mvrComparisonCsv(result);
    expect(csv).toContain('"\'=A1,""Z"""');
    expect(csv).toContain('"Returned Z mm"');
    expect(csv.split('\r\n')).toHaveLength(5);
  });
  it('reports missing rows in geometry-only files and rejects malformed or unsafe scene structures', () => {
    expect(compareMvr(rig, mvr('<SceneObject/>')).totals.missing).toBe(3);
    expect(() => compareMvr(rig, mvr('<Unknown>' + unit('First', 'First', 1) + '</Unknown>'))).toThrow(
      /valid layer/,
    );
    expect(() =>
      compareMvr(rig, mvr('<GroupObject><ChildList>'.repeat(66) + '</ChildList></GroupObject>'.repeat(66))),
    ).toThrow(/nested/);
    expect(() =>
      compareMvr(rig, zipSync({ [scene]: strToU8('<!DOCTYPE root><GeneralSceneDescription/>') })),
    ).toThrow(/entity/);
  });
});
