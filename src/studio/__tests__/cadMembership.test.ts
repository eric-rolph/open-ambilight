import { describe, expect, it } from 'vitest';
import { along, axes } from '../heads';
import { stableUuid, lightingLayerId } from '../mvr';
import { createPiece } from '../scenic';
import { createShow, fixture } from '../presets';
import { inspectMvr } from '../mvrScene';
import { exportPortablePlot, sceneryLayerId, scenicPieceId } from '../portablePlot';
import { applyCadRevision, defaultCad, CadPatchError } from '../mvrCad';
import { reviewPairs, type PairingDecisions } from '../cadPairing';
import { saveCadReview, readCadReview } from '../cadReviewFile';
import { moveHung } from '../hanging';
import type { Show } from '../model';

const fixtureId = stableUuid('incoming spotlight');
function source() {
  const show = createShow('blank');
  show.fixtures = ['a', 'b', 'c'].map((id, i) =>
    fixture('moving_head', 'truss', 0.3 + 0.2 * i, 0.15, 0.4, {
      id,
      name: id,
      dmxChannel: 1 + i * 8,
      panRate: 128,
      accessory: { name: 'frost', transmission: 0.2 },
      circuit: 'A',
      outputTarget: 'artnet',
    }),
  );
  show.set = [{ ...createPiece('truss', show.venue), hung: ['a'] }];
  show.cues[0].focus = { b: { pan: 0, tilt: 0 } };
  return show;
}
const study = (s: Show, current: Show) =>
  inspectMvr(exportPortablePlot(s.fixtures, s.venue), current.venue, current);
const add = (index: number): PairingDecisions => ({
  picks: new Map([[index, 'add']]),
  templates: new Map([[index, 0]]),
  retain: false,
});

describe('change the size of a returned rig', () => {
  it('requires a fresh decision after local edits collide with a deletion, including on resume', async () => {
    const show = source(),
      base = await study(show, show);
    const data = await study({ ...show, fixtures: show.fixtures.slice(1) }, show);
    const pairing: PairingDecisions = { picks: new Map(), retire: new Set([0]), retain: false };
    const current = show.fixtures[0];
    current.name = 'Local special';
    current.x += 0.02;
    current.accessory!.transmission = 0.5;
    const options = { ...defaultCad, base, pairing };
    expect(() => applyCadRevision(show, data, options)).toThrow(/name, position, accessory/);
    pairing.discard = new Set([0]);
    expect(applyCadRevision(show, data, options).removed).toEqual(new Set(['a']));
    const json = await saveCadReview(show, data, options);
    expect(json).not.toContain('discard');
    const restored = await readCadReview(json, show, data, base);
    expect(() => applyCadRevision(show, data, { ...restored, base })).toThrow(/changed locally/);
  });
  it('blocks a 120-pixel spare that would split across universes and prevent redelivery', async () => {
    const show = createShow('blank');
    const strip = fixture('strip', 'truss', 0.5, 0.3, 0.4, { id: 'strip', ledCount: 120 });
    show.fixtures = [strip];
    const spare = { ...strip, id: fixtureId, dmxUniverse: 2 };
    const base = await study(show, show);
    const data = await study({ ...show, fixtures: [strip, spare] }, show);
    const settings = { ...defaultCad, base, pairing: add(1) };
    data.rig!.fixtures[1].dmxChannel = 300;
    expect(() => applyCadRevision(show, data, settings)).toThrow(/spans universes/);
    data.rig!.fixtures[1].dmxChannel = 153;
    const next = applyCadRevision(show, data, settings);
    expect(next.show.fixtures[1]).toMatchObject({ dmxChannel: 153, enabled: false, ledCount: 120 });
    expect((await study(next.show, next.show)).rig?.cadBase).toBe(true);
  });
  it('keeps the correct deck hit after a lower row leaves and clears a last hang in a single edit', async () => {
    const show = source();
    const copy = structuredClone(show);
    const baseline = await study(show, show);
    const revisions = structuredClone(show);
    revisions.fixtures.shift();
    revisions.fixtures[0].x += 0.02;
    revisions.fixtures.reverse();
    const data = await study(revisions, show);
    const pairing: PairingDecisions = { picks: new Map(), retire: new Set([0]), retain: false };
    const update = applyCadRevision(show, data, { ...defaultCad, base: baseline, pairing, reaim: true });
    expect(update.show.fixtures.map((f) => f.id)).toEqual(['b', 'c']);
    expect(update.show.set![0]).not.toHaveProperty('hung');
    expect(update.impact.adjusted).toBe(1);
    const b = update.show.fixtures[0],
      ray = axes(b, update.show.cues[0].focus.b).ray;
    const hit = along(b, show.venue, ray, ((1 - b.y) * show.venue.height) / ray.y);
    expect(hit.x).toBeCloseTo(0.5, 7);
    expect(hit.depth).toBeCloseTo(0.4, 7);
    expect(show).toEqual(copy);
    show.cues[0].layers[0].mask = ['a'];
    expect(() => applyCadRevision(show, data, { ...defaultCad, base: baseline, pairing })).toThrow(
      /stored references/,
    );
  });
  it('uses an explicit profile, preserves world pose, follows an approved support and imports no unit settings', async () => {
    const show = source(),
      returned = structuredClone(show);
    const head = returned.fixtures[0];
    returned.fixtures.push({
      ...head,
      id: fixtureId,
      x: 0.75,
      rotation: 25,
      dmxChannel: 25,
      name: 'New light',
    });
    returned.venue.width *= 2;
    for (const f of returned.fixtures) f.x = 0.5 + (f.x - 0.5) / 2;
    const data = await study(returned, show);
    const base = await study(show, show);
    const pairing = add(3);
    pairing.supports = new Map([[3, 0]]);
    const settings = { ...defaultCad, base, pairing };
    const saved = await saveCadReview(show, data, settings);
    const loaded = await readCadReview(saved, show, data, base);
    const result = applyCadRevision(show, data, { ...loaded, base });
    expect(result.changed).toBe(1);
    expect(result.impact.cues).toBe(show.cues.length);
    expect(result.show.cues).toEqual(show.cues);
    expect(result.show.set![0].hung).toEqual(['a', fixtureId]);
    const f = result.show.fixtures[3];
    expect(f).toMatchObject({
      id: fixtureId,
      name: 'New light',
      x: 0.75,
      enabled: false,
      rotation: 25,
      circuit: '',
      cable: 0,
      outputTarget: 'primary',
    });
    expect(f.panRate).toBeUndefined();
    expect(f.accessory).toBeUndefined();
    const shift = moveHung(result.show, [{ ...result.show.set![0], x: result.show.set![0].x + 0.1 }]);
    expect((shift.fixtures[3].x - 0.75) * show.venue.width).toBeCloseTo(0.1, 8);
    expect(shift.fixtures[2]).toBe(show.fixtures[2]);
    expect(show.set![0].hung).toEqual(['a']);
    expect(() => reviewPairs(show, data, { ...pairing, supports: new Map([[3, 1234]]) })).toThrow(/support/);
    expect(() => reviewPairs(show, data, { ...pairing, templates: new Map([[3, 12]]) })).toThrow(/verified/);
    expect(() => reviewPairs(show, data, { ...pairing, retire: new Set([0]) })).toThrow(/missing/);
    const clash = structuredClone(data);
    clash.rig!.fixtures[3].dmxChannel = 7;
    expect(() => applyCadRevision(show, clash, settings)).toThrow(CadPatchError);
    const outside = structuredClone(data);
    outside.rig!.fixtures[3].x = 0.95;
    expect(() => applyCadRevision(show, outside, settings)).toThrow(/outside/);
  });
  it('can keep an entire local patch and add one verified standalone spare', async () => {
    const show = source();
    const remote = { ...show, fixtures: [{ ...show.fixtures[0], id: fixtureId, dmxChannel: 25 }] };
    const base = await study(show, show),
      data = await study(remote, show);
    const pairing = add(0);
    expect(() => applyCadRevision(show, data, { ...defaultCad, base, pairing })).toThrow(/Confirm/);
    const result = applyCadRevision(show, data, {
      ...defaultCad,
      base,
      pairing: { ...pairing, retain: true },
    });
    expect(result.matched).toBe(0);
    expect(result.show.fixtures.slice(0, 3)).toEqual(show.fixtures);
    expect(result.show.fixtures[3]).toMatchObject({ id: fixtureId, enabled: false });
    expect(result.show.set).toEqual(show.set);
  });
  it('rejects a new UUID that would erase local scenery upon redelivery, including case changes', async () => {
    const show = source();
    const base = await study(show, show);
    for (const uuid of [sceneryLayerId, scenicPieceId(show.set![0].id)]) {
      const returned = structuredClone(show);
      returned.fixtures.push({ ...show.fixtures[0], id: uuid.toUpperCase(), dmxChannel: 25 });
      const data = await study(returned, show);
      expect(() => applyCadRevision(show, data, { ...defaultCad, base, pairing: add(3) })).toThrow(/UUID/);
      expect(() => exportPortablePlot(returned.fixtures, show.venue, show.set)).toThrow(/UUID/);
    }
    expect(() => exportPortablePlot([{ ...show.fixtures[0], id: lightingLayerId }], show.venue)).toThrow(
      /UUID/,
    );
  });
  it('preserves older field choices when a new fixture remains undecided', async () => {
    const show = source(),
      returned = structuredClone(show);
    returned.fixtures[1].name = 'New name';
    returned.fixtures.push({ ...show.fixtures[0], id: fixtureId, dmxChannel: 25 });
    const base = await study(show, show),
      data = await study(returned, show);
    const pairing: PairingDecisions = { picks: new Map(), retain: false };
    const settings = { ...defaultCad, base, pairing, decisions: new Map([['1/name', 'studio' as const]]) };
    const saved = await saveCadReview(show, data, settings);
    const restored = await readCadReview(saved, show, data, base);
    expect(restored.decisions).toEqual(settings.decisions);
    expect(() => applyCadRevision(show, data, { ...restored, base })).toThrow(/Resolve/);
  });
});
