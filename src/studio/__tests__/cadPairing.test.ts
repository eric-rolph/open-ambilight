import { describe, it, expect } from 'vitest';
import { createShow, fixture } from '../presets';
import { applyPersonality } from '../personalities';
import { factory } from '../patchCommands';
import { stableUuid } from '../mvr';
import { exportPortablePlot } from '../portablePlot';
import { inspectMvr } from '../mvrScene';
import { applyCadRevision, defaultCad, CadPatchError } from '../mvrCad';
import { pairingAvailable, reviewPairs, type PairingDecisions } from '../cadPairing';
import { prepareProduction } from '../cadProduction';
import type { Show } from '../model';

function rig() {
  const show = createShow('arena');
  show.fixtures = ['a', 'b', 'c'].map((id, i) =>
    applyPersonality(
      fixture('moving_head', 'truss', 0.25 + 0.1 * i, 0.3, 0.5, {
        id,
        name: 'Identical label',
        dmxChannel: i * 42 + 1,
      }),
      factory.find((p) => p.catalog === 'rivale-42')!,
      true,
    ),
  );
  return show;
}

function read(original: Show, returned: Show) {
  return inspectMvr(exportPortablePlot(returned.fixtures, returned.venue), original.venue, original);
}

function changedIds(source: Show) {
  const returned = structuredClone(source);
  const [a, b, c] = returned.fixtures;
  a.id = stableUuid('guest-a');
  b.id = stableUuid('guest-b');
  returned.fixtures = [c, b, a];
  return returned;
}
const decide = (pairs: [number, number | 'skip'][] = [], retain = false): PairingDecisions => ({
  picks: new Map(pairs),
  retain,
});

describe('explicit CAD fixture approval', () => {
  it('retains the normal external import when a known UUID has no compatible profile', async () => {
    const show = rig();
    const data = await read(show, changedIds(show));
    for (const row of data.rig!.cadLinks!) row.reason = 'Unsupported planning profile';
    expect(pairingAvailable(show, data)).toBeUndefined();
  });

  it('does not infer an identity from an exact label, DMX address, order, position or mode', async () => {
    const show = rig(),
      returned = changedIds(show);
    const data = await read(show, returned);
    const base = await read(show, show);
    const plan = reviewPairs(show, data, decide());
    expect([...plan.paired]).toEqual([[2, 0]]);
    expect(plan.pending).toBe(2);
    expect(plan.exceptions[0].candidates.map((c) => c.local)).toEqual([0, 1]);
    expect(plan.exceptions[1].candidates).toBe(plan.exceptions[0].candidates);
    const approved = decide([
      [1, 1],
      [2, 0],
    ]);
    expect(() => applyCadRevision(show, data, { ...defaultCad, pairing: approved })).toThrow(
      /original exported MVR/,
    );
    expect(() => applyCadRevision(show, data, { ...defaultCad, pairing: approved, base: data })).toThrow(
      /original exported MVR/,
    );
    expect(() => applyCadRevision(show, data, { ...defaultCad, pairing: decide(), base })).toThrow(
      /Resolve each/,
    );
    expect(() =>
      reviewPairs(
        show,
        data,
        decide([
          [1, 0],
          [2, 0],
        ]),
      ),
    ).toThrow(/different/);
    expect(() => reviewPairs(show, data, decide([[1, 2]]))).toThrow(/verified/);
    expect(() => reviewPairs(show, data, decide([[0, 'skip']]))).toThrow(/different revision/);
    expect(applyCadRevision(show, data, { ...defaultCad, pairing: approved, base }).show).toBe(show);
  });

  it('compares by explicit identity in venue units, preserves retained rows and rejects repeated moves', async () => {
    const show = rig(),
      returned = changedIds(show);
    const base = await read(show, show);
    const local = show.fixtures[0];
    local.x += 0.125 / show.venue.width;
    returned.venue.width *= 2;
    for (const f of returned.fixtures) f.x = 0.5 + (f.x - 0.5) / 2;
    returned.fixtures[2].x += 0.25 / returned.venue.width;
    const data = await read(show, returned);
    const old = structuredClone(data.rig!.fixtures);
    const pairing = decide([
      [1, 'skip'],
      [2, 0],
    ]);
    const options = { ...defaultCad, base, pairing };
    expect(() => applyCadRevision(show, data, options)).toThrow(/Confirm/);
    pairing.retain = true;
    const review = applyCadRevision(show, data, options);
    expect(review.unresolved).toBe(1);
    expect(review.show).toBe(show);
    const take = { ...options, decisions: new Map([['0/xyz', 'returned' as const]]) };
    const result = applyCadRevision(show, data, take);
    expect(result.show.fixtures.map((f) => f.id)).toEqual(['a', 'b', 'c']);
    expect(result.show.fixtures.slice(1)).toEqual(show.fixtures.slice(1));
    expect((result.show.fixtures[0].x - local.x) * show.venue.width).toBeCloseTo(0.125, 7);
    expect(result.show.cues).toEqual(show.cues);
    expect(data.rig!.fixtures).toEqual(old);
    expect(applyCadRevision(result.show, data, take).changed).toBe(0);
  });

  it('prevents a damaged profile on an existing UUID from becoming a candidate for a different row', async () => {
    const show = rig();
    const data = await read(show, changedIds(show));
    const [exact] = data.rig!.cadLinks!;
    exact.reason = 'Profile contents differ';
    const report = reviewPairs(show, data, decide());
    expect(report.exceptions[0].candidates).toHaveLength(0);
    expect(report.exceptions[1].candidates.map((c) => c.local)).toEqual([0, 1]);
    expect(() => reviewPairs(show, data, decide([[0, 2]]))).toThrow(/verified/);
    const amb = data.rig!.cadLinks![1];
    amb.alternatives = [{ row: 0, key: 'other' }];
    expect(() => reviewPairs(show, data, decide([[1, 0]]))).toThrow(/verified/);
  });

  it('keeps address decisions accessible when the incoming larger mode cannot fit the old start', async () => {
    const show = rig(),
      returned = structuredClone(show);
    returned.fixtures[0] = applyPersonality(
      returned.fixtures[0],
      factory.find((p) => p.catalog === 'rivale-65')!,
      true,
    );
    returned.fixtures[0].dmxChannel = 150;
    const data = await read(show, returned);
    const base = await read(show, show);
    const options = { ...defaultCad, base, pairing: decide([[0, 0]]) };
    let rejected: unknown;
    try {
      applyCadRevision(show, data, options);
    } catch (e) {
      rejected = e;
    }
    expect(rejected).toBeInstanceOf(CadPatchError);
    expect((rejected as CadPatchError).differences).toMatchObject([
      { row: 0, field: 'patch', before: '1.1', after: '1.150' },
    ]);
    const keep = applyCadRevision(show, data, { ...options, patch: true, excluded: new Set([0]) });
    expect(keep.requiredModes.size).toBe(0);
    expect(keep.show).toBe(show);
    const result = applyCadRevision(show, data, { ...options, patch: true });
    expect([...result.requiredModes]).toEqual([['a', 'rivale-65']]);
    const approved = prepareProduction(result.show, result.requiredModes, '').show;
    expect(approved.fixtures[0]).toMatchObject({
      dmxChannel: 150,
      enabled: false,
      personality: { catalog: 'rivale-65' },
    });
    expect(approved.fixtures.slice(1)).toEqual(show.fixtures.slice(1));
    expect(show.fixtures[0].dmxChannel).toBe(1);
  });
});
