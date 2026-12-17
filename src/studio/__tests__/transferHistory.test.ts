import { describe, expect, it } from 'vitest';
import { channelCsv, channelMatches } from '../cadChannelReview';
import { cadTimeline } from '../cadTimeline';
import { applyCadRoutes, cadRouteNeeds } from '../cadRoute';
import { cadReplacements } from '../cadReplacements';
import { serializeNative } from '../fixtureStorage';
import { validateShow, type Show } from '../model';
import { applyCadRevision, defaultCad } from '../mvrCad';
import { inspectMvr } from '../mvrScene';
import { productionNightfall } from '../nightfallRig';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { exportPortablePlot } from '../portablePlot';
import { createShow, fixture } from '../presets';
import { buildPlan } from '../showPlan';
import { editTracking, protectInstruction, trackedSource } from '../tracking';
import { guardProtectedTracking } from '../trackingCommands';
import { carryTracking, reviewTrackingRebuild } from '../trackingRebuild';
import { selectorChannel, transferLines } from '../transferHistory';

const mode = (key: string) => factory.find(p => p.catalog === key)!;
const original = { kind: 'move', owner: 'assistant', value: 'rivale-65:2' } as const;
const release = { kind: 'move', owner: 'operator', value: null } as const;
function route(s: Show, from: number, to: number) {
  const f = s.fixtures[from], candidate = applyPersonality(f, mode('rogue-r2x-wash-15'));
  const excluded = new Set([f.id]);
  const plan = cadRouteNeeds(s, f.id, candidate, excluded);
  applyCadRoutes(s, f.id, candidate, excluded, plan.map(n => ({ ...n, to: s.fixtures[to].id })));
  s.fixtures[from] = candidate;
  return validateShow(s);
}
function rig() {
  const show = createShow('blank');
  show.fixtures = ['left', 'mid', 'right'].map((id, i) =>
    applyPersonality(fixture('moving_head', 'truss', 0.2, 0.3, 0.2,
      { id, name: id, dmxChannel: 1 + 65 * i }), mode('rivale-65'), true));
  show.cues[0].tracking = { left: {
    fixedGobo: original, blade1a: { ...original, value: 0.37 },
  } };
  show.cues[5].tracking = { left: { fixedGobo: release } };
  return route(validateShow(show), 0, 1);
}

describe('durable transfer history', () => {
  it('records edits made between transfers and keeps historical IDs and addresses on reload', () => {
    const show = rig();
    const edit = { index: 0, id: 'mid', attr: 'fixedGobo', operation: 'track', value: 'rivale-65:1' } as const;
    expect(() => editTracking(show.cues, { ...edit, owner: 'assistant' })).toThrow(/Protected/);
    show.cues = editTracking(show.cues, { ...edit, owner: 'operator' });
    show.fixtures[1].name = 'Moved head';
    show.fixtures[1].dmxUniverse = 2;
    show.fixtures[1].dmxChannel = 200;
    const text = serializeNative(route(show, 1, 2));
    const result = validateShow(JSON.parse(text));
    const move = trackedSource(result.cues, 1, 'right', 'fixedGobo');
    expect(move?.transfers).toMatchObject([
      { ...original, from: { id: 'left' }, to: { id: 'mid' } },
      { owner: 'operator', value: edit.value, protected: true, from: { id: 'mid' }, to: { id: 'right' } },
    ]);
    expect(move?.transfers?.[0]).not.toHaveProperty('protected');
    expect(transferLines(move)).toEqual([
      'left · U1.035 → mid · U1.100', expect.stringMatching(/Smoke rings.*Assistant.*Unlocked/),
      'Moved head · U2.234 → right · U1.165', expect.stringMatching(/Tunnel.*Operator.*Protected/),
    ]);
    expect(trackedSource(result.cues, 6, 'right', 'fixedGobo')?.transfers).toMatchObject([
      { ...release, first: 6 }, { ...release, first: 6, protected: true },
    ]);
    expect(serializeNative(result)).toBe(text);
  });

  it('retains the route through blocks, cue-only restores, protection edits and AI regeneration', () => {
    const { cues } = rig();
    const route = cues[0].tracking!.mid.fixedGobo!.transfers;
    const edit = { id: 'mid', attr: 'fixedGobo', owner: 'operator' } as const;
    const only = editTracking(cues, { ...edit, index: 1, operation: 'only', value: 'rivale-65:3' });
    expect(only[1].tracking!.mid.fixedGobo).not.toHaveProperty('transfers');
    expect(only[2].tracking!.mid.fixedGobo).toMatchObject({ kind: 'restore', transfers: route });
    const blocked = editTracking(only, { ...edit, index: 3, operation: 'block' });
    const unlocked = protectInstruction(blocked, 3, 'mid', 'fixedGobo', false);
    expect(unlocked[3].tracking!.mid.fixedGobo).toEqual({
      kind: 'block', value: original.value, owner: 'operator', transfers: route,
    });
    const generated = unlocked.map(({ tracking: _, ...cue }) => ({ ...cue, id: 'new-' + cue.id })) as typeof cues;
    carryTracking(unlocked, generated);
    expect(reviewTrackingRebuild(unlocked, generated).ok).toBe(true);
    expect(generated[3].tracking!.mid.fixedGobo!.transfers).toEqual(route);
    delete generated[3].tracking!.mid.fixedGobo!.transfers;
    expect(reviewTrackingRebuild(unlocked, generated).ok).toBe(false);
    expect(unlocked[3].tracking!.mid.fixedGobo!.transfers).toEqual(route);
  });

  it('records changed physical selectors, including releases and native blades, with either substitution path', () => {
    const show = rig(), key = 'rivale-42';
    const proposal = cadReplacements(show, new Map([['mid', key]]));
    const command = buildPlan(show, { cue: 0, layer: 0, fixture: 1 }, 'fixtures 2 substitute ' + key);
    expect(command.show.cues).toEqual(proposal.cues);
    const head = proposal.fixtures[1];
    expect(head.enabled).toBe(false);
    const row = proposal.cues[0].tracking!.mid;
    expect(row.fixedGobo!.transfers?.[1]).toMatchObject({
      from: { id: 'mid', mode: 'rivale-65', channel: 100 },
      to: { id: 'mid', mode: key, channel: selectorChannel(head, 'fixedGobo') },
      value: original.value, toValue: 'rivale-42:2',
    });
    expect(row.blade1a!.transfers?.[1]).toMatchObject({
      from: { channel: 112 }, to: { channel: selectorChannel(head, 'blade1a') },
    });
    expect(proposal.cues[5].tracking!.mid.fixedGobo!.transfers?.[1]).toMatchObject({ ...release, first: 6 });
    expect(show.cues[0].tracking!.mid.fixedGobo!.transfers).toHaveLength(1);
    const reviewed = new Map([['mid', key]]);
    expect(() => guardProtectedTracking(show, proposal, reviewed)).not.toThrow();
    row.fixedGobo!.transfers![0].from.name = 'Forged name';
    expect(() => guardProtectedTracking(show, proposal, reviewed)).toThrow(/Protected/);
    const stripped = structuredClone(show);
    delete stripped.cues[0].tracking!.mid.blade1a!.transfers;
    expect(() => guardProtectedTracking(show, stripped)).toThrow(/Protected/);
  });

  it('keeps an accepted MVR address with the old and new selector and leaves the source untouched', async () => {
    const show = rig(), before = serializeNative(show);
    const inspect = (source: Show) =>
      inspectMvr(exportPortablePlot(source.fixtures, source.venue), show.venue, show);
    const base = await inspect(show);
    const returned = structuredClone(show);
    const head = returned.fixtures[1];
    head.dmxUniverse = 3;
    head.dmxChannel = 201;
    head.name = 'Rehung mid';
    const options = { ...defaultCad, base, patch: true, name: true };
    const data = await inspect(returned);
    const declined = applyCadRevision(show, data, { ...options, patch: false });
    expect(declined.show.cues).toBe(show.cues);
    const changed = applyCadRevision(show, data, options);
    const row = changed.show.cues[0].tracking!.mid;
    expect(row.fixedGobo!.transfers?.[1]).toMatchObject({
      from: { id: 'mid', name: 'mid', channel: 100, start: 66 },
      to: { id: 'mid', name: 'Rehung mid', universe: 3, channel: 235, start: 201 },
    });
    expect(changed.show.cues[5].tracking!.mid.fixedGobo!.transfers?.[1]).toMatchObject({ ...release });
    expect(changed.show.cues[1]).toBe(show.cues[1]);
    // Only the new footprint fits this start. Never report the temporary
    // old 65-channel mode as having occupied the incoming address.
    head.dmxChannel = 471;
    returned.fixtures[1] = applyPersonality(head, mode('rivale-42'), true);
    const paired = applyCadRevision(show, await inspect(returned), {
      ...options, pairing: { picks: new Map([[1, 1]]), retain: false },
    });
    const proposal = cadReplacements(paired.show, paired.requiredModes);
    const moves = proposal.cues[0].tracking!.mid.blade1a!.transfers!;
    expect(moves).toHaveLength(2);
    expect(moves[1]).toMatchObject({
      from: { mode: 'rivale-65', start: 66, channel: 112 },
      to: { mode: 'rivale-42', start: 471, universe: 3, channel: selectorChannel(proposal.fixtures[1], 'blade1a') },
    });
    expect(serializeNative(show)).toBe(before);
  });

  it('rejects malformed histories, false wheel translations and tampered selector snapshots on import', () => {
    const show = rig();
    const step = show.cues[0].tracking!.mid.fixedGobo!.transfers![0];
    for (const transfers of [
      null, [], {}, Array(33).fill(step), [null],
      ...[
        { attribute: 'pan' }, { cue: '' }, { playback: 65 }, { first: 0 }, { owner: 'other' },
        { generated: 'release' }, { protected: false }, { kind: 'unknown' }, { notes: 'extra' },
        { toValue: 'rivale-65:3' }, { value: 'rivale-42:2' }, { value: 'bad' },
        { from: { ...step.from, mode: 'unknown' } }, { to: { ...step.to, channel: 101 } },
        { from: { ...step.from, id: '' } }, { from: { ...step.from, start: 513 } },
        { to: { ...step.to, extra: true } }, { to: { ...step.to, universe: 0 } },
      ].map(patch => [{ ...step, ...patch }]),
    ]) {
      const altered = structuredClone(show);
      Object.assign(altered.cues[0].tracking!.mid.fixedGobo!, { transfers });
      expect(() => validateShow(altered)).toThrow();
    }
    expect(transferLines()).toEqual([]);
    expect(transferLines(original)).toEqual([]);
  });

  it('leaves all 455 U1 rows byte-identical to legacy programming, including identifiers and released slots', () => {
    const before = productionNightfall(false, 'redrocks');
    before.cues[0].tracking![before.fixtures[0].id].blade1a = { ...original, value: 0.37 };
    const result = route(structuredClone(before), 0, 1);
    result.fixtures[0].matchedPreview = true;
    expect(result.cues[0].tracking![result.fixtures[1].id].blade1a!.transfers).toHaveLength(1);
    const legacy = validateShow(JSON.parse(JSON.stringify(result, (key, v) => key === 'transfers' ? undefined : v)));
    function csv(after: Show) {
      const run = cadTimeline(before, after, 0, { audio: 'clock', sensitivity: 1 }, 0.5);
      const frame = {
        before, after, packet: run.channels(), row: { index: 0, name: before.cues[0].name },
        proposal: 'Rehearsal', age: run.current.age,
      };
      const channels = channelMatches(frame, 'all', 'U1');
      expect(channels).toHaveLength(455);
      return channelCsv(frame, channels);
    }
    const exported = csv(result);
    expect(exported).toContain('"Released"');
    expect(exported).toBe(csv(legacy));
  }, 15000);
});
