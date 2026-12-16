import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { stableUuid } from '../mvr';
import { compareMvr, mvrComparisonCsv } from '../mvrCompare';
import { exportPortablePlot, scenicPieceId } from '../portablePlot';
import { createShow, fixture } from '../presets';
import { createPiece } from '../scenic';

const venue = createShow('blank').venue;
const fixtures = ['One', 'Two'].map((name, i) =>
  fixture('spot', 'truss', 0.5, 0.5, 0.5, { id: name, name, dmxChannel: 1 + i * 3 }),
);
const sourceId = stableUuid('source-truss');
const set = [
  { ...createPiece('truss', venue), id: 'mvr-' + sourceId, name: 'LX1', hung: ['One'] },
  { ...createPiece('truss', venue), id: 'other', name: 'LX2' },
];
const show = { fixtures, venue, set };
const original = exportPortablePlot(fixtures, venue);
const scene = 'GeneralSceneDescription.xml';

function returned(id: string, sibling = '', newUnit = false) {
  const files = unzipSync(original);
  const xml = strFromU8(files[scene]).replace(/<UserData>.*?<\/UserData>/s, '');
  files[scene] = strToU8(xml.replace(/<Fixture uuid=.*?<\/Fixture>/s, (f) =>
    `<GroupObject name="Pod"><ChildList>
      <Truss uuid="${stableUuid('outer')}"><ChildList>
        <SceneObject name="LX1" uuid="${id}"><ChildList>
          ${newUnit ? f.replace(stableUuid('One'), stableUuid('guest')) : f}
        </ChildList></SceneObject>
      </ChildList></Truss></ChildList></GroupObject>${sibling}`));
  return zipSync(files);
}

describe('read-only MVR support comparison', () => {
  it('reports a verified parent-only change despite equal labels, profiles and world transforms', () => {
    const id = scenicPieceId('other');
    const report = compareMvr(show, returned(id.toUpperCase()));
    expect(report.totals).toMatchObject({ uuid: 2, changed: 1, issues: 0 });
    expect(report.rows[0]).toMatchObject({
      changes: ['Support'],
      distanceMm: 0,
      studio: { support: { label: 'LX1', uuid: scenicPieceId(set[0].id), verified: true } },
      returned: { support: { label: 'LX1', uuid: id, verified: true } },
    });
    expect(report.rows[1].changes).toEqual([]);
    const csv = mvrComparisonCsv(report).split('\r\n');
    expect(csv[0]).toBe(mvrComparisonCsv(compareMvr(show, original)).split('\r\n')[0]);
    expect(csv[1]).toContain('"uuid","Support"');
  });

  it('recognizes imported aliases and does not infer a detach from flat exports', () => {
    for (const bytes of [returned(sourceId), original]) {
      expect(compareMvr(show, bytes).totals).toMatchObject({ uuid: 2, changed: 0, issues: 0 });
    }
  });

  it('compares verified flat Studio deliveries including explicitly free fixtures', () => {
    const bytes = exportPortablePlot(fixtures, venue, [
      { ...set[0], hung: undefined },
      { ...set[1], hung: ['Two'] },
    ]);
    const report = compareMvr(show, bytes);
    expect(report.totals).toMatchObject({ uuid: 2, changed: 2, issues: 0 });
    expect(report.rows[0]).toMatchObject({
      changes: ['Support'],
      studio: { support: { label: 'LX1', verified: true } },
      returned: { support: { label: 'No support', verified: true } },
    });
    expect(report.rows[0].returned?.support?.uuid).toBeUndefined();
    expect(report.rows[1]).toMatchObject({
      changes: ['Support'],
      studio: { support: { label: 'No support', verified: true } },
      returned: { support: { label: 'LX2', uuid: scenicPieceId('other'), verified: true } },
    });
    expect(compareMvr(show, exportPortablePlot(fixtures, venue, set)).totals.changed).toBe(0);
  });

  it('keeps tolerant comparison available without trusting stale, unreadable or missing ownership', () => {
    const unlinked = exportPortablePlot(fixtures, venue, [set[1]]);
    const stale = unzipSync(unlinked);
    delete stale['set-' + scenicPieceId('other') + '.glb'];
    const broken = unzipSync(unlinked);
    broken[scene] = strToU8(strFromU8(broken[scene]).replace('"hangs":', '"hangs":not-json'));
    for (const bytes of [zipSync(stale), zipSync(broken), original]) {
      const report = compareMvr(show, bytes);
      expect(report.totals).toMatchObject({ uuid: 2, changed: 0, issues: 0 });
      expect(report.rows[0].returned?.support).toBeUndefined();
      if (bytes !== original) expect(report.warnings.join()).toMatch(/support links could not be verified/i);
    }
  });

  it('prefers a new public parent over a retained manifest with the same world transform', () => {
    const files = unzipSync(exportPortablePlot(fixtures, venue, [set[0]]));
    files[scene] = strToU8(strFromU8(files[scene]).replace(/<Fixture uuid=.*?<\/Fixture>/s,
      `<Truss uuid="${scenicPieceId('other')}"><ChildList>$&</ChildList></Truss>`));
    const report = compareMvr(show, zipSync(files));
    expect(report.rows[0].changes).toEqual(['Support']);
    expect(report.rows[0].returned?.support?.label).toBe('LX2');
    expect(report.rows[1].returned?.support).toBeUndefined();
  });

  it('reports unknown or duplicate supports without guessing from names or outer parents', () => {
    const id = scenicPieceId('other');
    for (const bytes of [returned(stableUuid('foreign')), returned(id, `<Truss uuid="${id}"/>`)]) {
      const report = compareMvr(show, bytes);
      expect(report.totals).toMatchObject({ uuid: 2, changed: 0, issues: 1 });
      expect(report.rows[0].returned?.support?.verified).toBe(false);
      expect(report.rows[0].returned?.issues.join(' ')).toContain('Support');
    }
  });

  it('reserves support changes for exact fixture matches', () => {
    const report = compareMvr(show, returned(scenicPieceId('other'), '', true));
    expect(report.rows[0].match).toBe('number');
    expect(report.rows[0].changes).not.toContain('Support');
  });
});
