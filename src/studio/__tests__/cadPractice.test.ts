import { expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { productionNightfall } from '../nightfallRig';
import { inspectMvr } from '../mvrScene';
import { applyCadRevision, defaultCad } from '../mvrCad';
import { practiceArchive, practiceDrawings } from '../cadPractice';
import { mountChanges } from '../cadMountReview';
import { serializeTourShow } from '../tourShow';

it('reopens the practice drawings via normal three-way MVR reconciliation, with no user data or audio', async () => {
  const show = productionNightfall(false, 'redrocks');
  const initial = serializeTourShow(show);
  const kit = unzipSync(practiceArchive(show, practiceDrawings(show)));
  expect(Object.keys(kit).sort()).toEqual(['01 Original.mvr', '02 Lower 24 heads.mvr', 'Nightfall.show.json', 'Start here.txt']);
  expect(strFromU8(kit['Nightfall.show.json'])).toEqual(initial);
  const base = await inspectMvr(kit['01 Original.mvr'], show.venue, show);
  const incoming = await inspectMvr(kit['02 Lower 24 heads.mvr'], show.venue, show);
  expect(base.rig?.cadBase).toBeTruthy();
  expect(incoming.rig?.cadMatch).toBeTruthy();
  const review = applyCadRevision(show, incoming, { ...defaultCad, base });
  expect(review).toMatchObject({ changed: 24, matched: 400, unresolved: 0, hangEdits: [] });
  expect(review.impact.rows.filter(r => r.slot === undefined)).toHaveLength(32);
  expect(review.differences.every(d => d.field === 'xyz')).toBe(true);
  const changes = mountChanges(show, review.show);
  expect(changes.rows.size).toBe(24);
  for (const c of changes.rows.values()) {
    expect(c.transfer).toBe(false);
    expect(c.after!.offset[1] - c.before!.offset[1]).toBeCloseTo(-3, 6);
  }
  expect(serializeTourShow(show)).toEqual(initial);
}, 15000);
