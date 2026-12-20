import { describe, expect, it } from 'vitest';
import { adaptationPlan, adaptedReplacements, type CadAdaptation } from '../cadAdapt';
import { activeFixtureIds, chooseProductionCues, prepareProduction } from '../cadProduction';
import { readProductionSettings, type CadProductionDraft } from '../cadProductionDraft';
import { readCadReview, saveCadReview } from '../cadReviewFile';
import { spareId, withSpare, type CadSpare } from '../cadSpare';
import { makeExecutor } from '../executorDesign';
import { serializeNative } from '../fixtureStorage';
import { fixturePoint } from '../hanging';
import { type Show, validateShow } from '../model';
import { stableUuid } from '../mvr';
import { applyCadRevision, type CadOptions, defaultCad } from '../mvrCad';
import { inspectMvr } from '../mvrScene';
import { recordingMap, recordingHash } from '../nightfallRecording';
import { nightfallShowcase } from '../nightfallShowcase';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { exportPortablePlot } from '../portablePlot';
import { createShow, fixture } from '../presets';

const draft = (patch: Partial<CadProductionDraft> = {}): CadProductionDraft => ({
  choices: new Map(),
  style: '',
  originalLooks: new Set(),
  ...patch,
});
const archive = (show: Show) => exportPortablePlot(show.fixtures, show.venue, show.set);
const inspect = (current: Show, incoming = current) => inspectMvr(archive(incoming), current.venue, current);
const profile = (key: string) => factory.find((p) => p.catalog === key)!;

async function recalculate(data: object) {
  // Keep numeric channel keys in integer order, as JSON does after sorting
  // the remaining property names. A global replacer list would reorder them.
  const sorted = JSON.stringify(data, (_key, value) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    const result = Object.create(null);
    for (const key of Object.keys(value).sort()) result[key] = value[key];
    return result;
  });
  const bytes = new TextEncoder().encode(sorted);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return {
    ...data,
    checksum: Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join(''),
  };
}

function rig() {
  const show = createShow('blank');
  show.fixtures = ['a', 'b', 'c'].map((id, i) =>
    applyPersonality(
      fixture('moving_head', 'truss', 0.2 + i * 0.1, 0.3, 0.5, {
        id,
        name: 'Private lamp ' + id,
        dmxChannel: i * 65 + 1,
      }),
      profile('rivale-42'),
      true,
    ),
  );
  return validateShow(show);
}

const wash = 'rogue-r2x-wash-15';
function adaptedRig(playback?: number) {
  const show = rig();
  show.fixtures[1] = applyPersonality(show.fixtures[1], profile('rivale-65'), true);
  show.cues[0].tracking = {
    a: { fixedGobo: { kind: 'move', value: 'rivale-42:2', owner: 'operator', protected: true } },
  };
  if (playback !== undefined) {
    const desk = makeExecutor(playback, show.cues.slice(0, 2));
    desk.trackingPriority = 40;
    desk.steps[1].tracking = show.cues[0].tracking;
    delete show.cues[0].tracking;
    show.executors = [desk];
  }
  show.cues[0].layers[0].iris = 0.63;
  validateShow(show);
  const choices = new Map([['a', wash]]);
  const plan = adaptationPlan(show, 'a', wash, choices);
  const adaptation: CadAdaptation = {
    key: wash,
    routes: plan.needs.map(({ playback, first, attribute }) => ({
      ...(playback === undefined ? {} : { playback }),
      first,
      attribute,
      to: 'b',
    })),
    acknowledged: plan.groups.map(({ key }) => key),
  };
  const request = draft({
    choices,
    adaptations: new Map([['a', adaptation]]),
    originalLooks: new Set([show.cues[0].id]),
  });
  return { show, request, adaptation };
}

describe('cue transfers in CAD review files', () => {
  it('restores only the editable intent and recomputes the muted result on the reopened show', async () => {
    const { show, request, adaptation } = adaptedRig();
    const study = await inspect(show);
    expect(adaptation.routes).toEqual([{ first: 1, attribute: 'fixedGobo', to: 'b' }]);
    expect(adaptation.acknowledged.length).toBeGreaterThan(0);
    const original = serializeNative(show);
    const expected = structuredClone(request);
    const pending = saveCadReview(show, study, defaultCad, request);
    adaptation.routes[0].to = 'c';
    adaptation.acknowledged.length = 0;
    request.adaptations!.clear();
    const file = await pending;
    expect(JSON.parse(file).format).toBe('open-ambilight/cad-review-3');
    expect(file).not.toMatch(/approved|enabled|virtual|Private lamp|outputTarget|rivale-42:2/);
    const current = validateShow(JSON.parse(original));
    const resumed = await readCadReview(file, current, await inspect(current));
    expect(resumed.production).toEqual(expected);
    const { choices, adaptations } = resumed.production!;
    const restored = adaptedReplacements(current, choices, adaptations);
    expect(restored.fixtures[0]).toMatchObject({ enabled: false, personality: { catalog: wash } });
    expect(restored.fixtures.map((f) => f.enabled)).toEqual([false, false, true]);
    expect(restored.cues[0].tracking!.b.fixedGobo).toEqual({
      ...show.cues[0].tracking!.a.fixedGobo,
      value: 'rivale-65:2',
      transfers: [expect.objectContaining({
        from: expect.objectContaining({ id: 'a', mode: 'rivale-42' }),
        to: expect.objectContaining({ id: 'b', mode: 'rivale-65' }),
        attribute: 'fixedGobo', first: 1, protected: true,
      })],
    });
    expect(restored.cues[0].tracking?.a?.fixedGobo).toBeUndefined();
    expect(serializeNative(restored)).toBe(
      serializeNative(adaptedReplacements(show, expected.choices, expected.adaptations)),
    );
    expect(serializeNative(show)).toBe(original);
    expect(serializeNative(current)).toBe(original);
  });

  it('recomputes a transferred cue against its reconciled 3D mount before scoring a held look', async () => {
    const { show, request } = adaptedRig();
    const incoming = structuredClone(show);
    incoming.fixtures[1].x += 0.08;
    const base = await inspect(show);
    const study = await inspect(show, incoming);
    request.style = 'ice';
    const file = await saveCadReview(show, study, { ...defaultCad, base }, request);
    await expect(readCadReview(file, show, base, base)).rejects.toThrow(/returned MVR/);
    await expect(readCadReview(file, show, study)).rejects.toThrow(/original MVR/);
    const restored = await readCadReview(file, show, study, base);
    const revision = applyCadRevision(show, study, { ...restored, base });
    const { choices, style, sections, adaptations, originalLooks } = restored.production!;
    const review = prepareProduction(
      revision.show,
      choices,
      style,
      undefined,
      activeFixtureIds(show),
      sections,
      adaptations,
    );
    expect(review.equipment.fixtures[1].x).toBeCloseTo(incoming.fixtures[1].x, 4);
    expect(review.auditionIds).toEqual(new Set(['a', 'b']));
    expect(originalLooks.has(review.show.cues[0].id)).toBe(true);
    const held = chooseProductionCues(review, new Set([0]));
    expect(held.cues[0].layers).toEqual(show.cues[0].layers);
    expect(held.cues[0].tracking!.b.fixedGobo).toMatchObject({ value: 'rivale-65:2', protected: true });
    expect(held.fixtures.map((f) => f.enabled)).toEqual([false, false, true]);
  });

  it('resolves a tracked step against its own playback and rejects a plausible but incorrect stack', async () => {
    const { show, request, adaptation } = adaptedRig(7);
    const study = await inspect(show);
    expect(adaptation.routes).toEqual([{ playback: 7, first: 2, attribute: 'fixedGobo', to: 'b' }]);
    const file = await saveCadReview(show, study, defaultCad, request);
    const { production } = await readCadReview(file, show, study);
    expect(production).toEqual(request);
    const restored = adaptedReplacements(show, production!.choices, production!.adaptations);
    expect(restored.executors![0].steps[1].tracking!.b.fixedGobo).toEqual({
      ...show.executors![0].steps[1].tracking!.a.fixedGobo,
      value: 'rivale-65:2',
      transfers: [expect.objectContaining({
        from: expect.objectContaining({ id: 'a', mode: 'rivale-42' }),
        to: expect.objectContaining({ id: 'b', mode: 'rivale-65' }),
        attribute: 'fixedGobo', first: 2, playback: 7, protected: true,
      })],
    });
    expect(restored.cues.every((c) => !c.tracking)).toBe(true);
    adaptation.routes[0].first = 3;
    await expect(saveCadReview(show, study, defaultCad, request)).rejects.toThrow(/Invalid equipment/);
    adaptation.routes[0].first = 2;
    delete adaptation.routes[0].playback;
    await expect(saveCadReview(show, study, defaultCad, request)).rejects.toThrow(/Invalid equipment/);
  });

  it('rejects injected controls, wrong destinations, stale outcomes and incomplete coverage after rehashing', async () => {
    const { show, request, adaptation } = adaptedRig();
    const study = await inspect(show);
    const file = await saveCadReview(show, study, defaultCad, request);
    const { checksum, ...packet } = JSON.parse(file);
    expect((await recalculate(packet)).checksum).toBe(checksum);
    const bad = async (adaptations: unknown, format = packet.format) => {
      const data = await recalculate({
        ...packet,
        format,
        production: { ...packet.production, adaptations },
      });
      return readCadReview(JSON.stringify(data), show, study);
    };
    const entry = (fields: object) => [['a', { ...adaptation, ...fields }]];
    const [route] = adaptation.routes;
    const [key] = adaptation.acknowledged;
    for (const changed of [
      undefined,
      null,
      {},
      [],
      [['a']],
      [['x', adaptation]],
      [
        ['a', adaptation],
        ['a', adaptation],
      ],
      entry({ key: 'rivale-65' }),
      entry({ approved: true }),
      entry({ acknowledged: [] }),
      entry({ acknowledged: [...adaptation.acknowledged, key] }),
      entry({ acknowledged: ['unsupported'] }),
      entry({ routes: [] }),
      entry({ routes: [route, route] }),
      ...[
        { to: 'a' },
        { to: 'missing' },
        { first: 0 },
        { first: 1.25 },
        { first: 2 },
        { first: 8 },
        { playback: null },
        { playback: 1 },
        { attribute: '__proto__' },
        { attribute: 'tilt' },
        { owner: 'assistant' },
        { enabled: true },
        { value: 'rivale-42:4' },
        { virtual: true },
      ].map((patch) => entry({ routes: [{ ...route, ...patch }] })),
    ])
      await expect(bad(changed)).rejects.toThrow();
    await expect(bad(entry({}), 'open-ambilight/cad-review-2')).rejects.toThrow();
    await expect(bad(entry({}), 'open-ambilight/cad-review-4')).rejects.toThrow();
    // A second valid recipient still does not match the result of the original draft.
    await expect(bad(entry({ routes: [{ ...route, to: 'c' }] }))).rejects.toThrow(/cue transfers differ/);
    for (const mode of ['rivale-42', 'rivale-65']) {
      const wheel = profile(mode).channels.find((c) => c.name === 'Color wheel')!;
      const home = wheel.value;
      try {
        wheel.value = 17;
        await expect(readCadReview(file, show, study)).rejects.toThrow();
      } finally {
        wheel.value = home;
      }
    }
    const previous = structuredClone(show);
    previous.cues[0].tracking!.a.fixedGobo!.value = 'rivale-42:4';
    await expect(readCadReview(file, previous, study)).rejects.toThrow(/Studio show/);
    request.choices.clear();
    await expect(saveCadReview(show, study, defaultCad, request)).rejects.toThrow(/Include equipment/);
  });
});

function spareRig(playback?: number) {
  const { show, request, adaptation } = adaptedRig(playback);
  const spare: CadSpare = { universe: 12, start: 200, x: 5.45, height: 6.5, depth: 3.25 };
  const preview = withSpare(show, 'a', spare, request.choices);
  const { groups } = adaptationPlan(preview, 'a', wash, request.choices, spare);
  adaptation.acknowledged = groups.map((g) => g.key);
  adaptation.spare = spare;
  adaptation.routes[0].to = spareId('a');
  return { show, request, adaptation, spare };
}

describe('planned receivers in CAD review files', () => {
  it('requires a width-aware reader and rejects impossible optics even with a fresh checksum', async () => {
    const { show, request, adaptation } = spareRig();
    const to = adaptation.routes[0].to;
    adaptation.holds = [{ index: 0, to, x: 5.34, depth: 2.18, diameter: 2.08 }];
    const study = await inspect(show);
    const file = await saveCadReview(show, study, defaultCad, request);
    const data = JSON.parse(file);
    expect(data.format).toBe('open-ambilight/cad-review-6');
    const { production } = await readCadReview(file, show, study);
    expect(production).toEqual(request);
    const ready = adaptedReplacements(show, production!.choices, production!.adaptations);
    expect(ready.cues[0].tracking?.[to].zoom).toMatchObject({ protected: true, owner: 'operator' });
    expect(ready.cues[1].tracking?.[to].zoom?.value).toBeNull();
    delete data.checksum;
    const downgrade = { ...data, format: 'open-ambilight/cad-review-5' };
    await expect(readCadReview(JSON.stringify(await recalculate(downgrade)), show, study)).rejects.toThrow();
    for (const diameter of [undefined, 0, -1, '2.08', null, 0.0001, 500]) {
      data.production.adaptations[0][1].holds[0].diameter = diameter;
      await expect(readCadReview(JSON.stringify(await recalculate(data)), show, study)).rejects.toThrow();
    }
  });
  it.each([false, true])('binds a cue target to its receiver, route and original drawing (new unit %s)', async (extra) => {
    const { show, request, adaptation } = extra ? spareRig() : adaptedRig();
    const to = adaptation.routes[0].to;
    const point = { index: 0, to, x: 5.34, depth: 2.18 };
    adaptation.holds = [point];
    const study = await inspect(show);
    const original = serializeNative(show);
    const file = await saveCadReview(show, study, defaultCad, request);
    const data = JSON.parse(file);
    expect(data.format).toBe('open-ambilight/cad-review-5');
    const { production } = await readCadReview(file, show, study);
    expect(production).toEqual(request);
    const ready = adaptedReplacements(show, production!.choices, production!.adaptations);
    expect(ready.cues[0].tracking?.[to].pan).toMatchObject({ protected: true, owner: 'operator' });
    expect(ready.cues[1].tracking?.[to].tilt?.value).toBeNull();
    expect(ready.fixtures.find(f => f.id === to)?.enabled).toBe(false);
    delete data.checksum;
    const invalid = structuredClone(data);
    invalid.format = 'open-ambilight/cad-review-' + (extra ? '4' : '3');
    await expect(readCadReview(JSON.stringify(await recalculate(invalid)), show, study)).rejects.toThrow();
    for (const holds of [[], [point, point], [{...point, pan: -5}], [{...point, x: 600}],
      [{...point, to: 'a'}], [{...point, index: show.cues.length}], [{...point, depth: null}]]) {
      data.production.adaptations[0][1].holds = holds;
      await expect(readCadReview(JSON.stringify(await recalculate(data)), show, study)).rejects.toThrow();
    }
    expect(serializeNative(show)).toBe(original);
  });
  it.each([undefined, 7])(
    'rebuilds a muted receiver and its protected move on playback %s',
    async (slot) => {
      const { show, request, spare } = spareRig(slot);
      // No existing compatible destination at the venue.
      show.fixtures.splice(1);
      const original = serializeNative(show);
      const expected = structuredClone(request);
      const pending = saveCadReview(show, await inspect(show), defaultCad, request);
      spare.x = 0;
      const file = await pending;
      const data = JSON.parse(file);
      expect(data.format).toBe('open-ambilight/cad-review-4');
      expect(file).not.toMatch(/approved|enabled|Private lamp|outputTarget|rivale-42:2/);
      const current = validateShow(JSON.parse(original));
      const { production } = await readCadReview(file, current, await inspect(current));
      expect(production).toEqual(expected);
      const result = adaptedReplacements(current, production!.choices, production!.adaptations);
      const id = spareId('a');
      expect(result.fixtures).toHaveLength(2);
      expect(result.fixtures[0]).toMatchObject({ enabled: false, personality: { catalog: wash } });
      expect(result.fixtures[1]).toMatchObject({
        id,
        enabled: false,
        personality: { catalog: 'rivale-42' },
        dmxUniverse: 12,
        dmxChannel: 200,
      });
      const point = fixturePoint(result.fixtures[1], result.venue);
      [5.45, 6.5, 3.25].forEach((v, i) => expect(point[i]).toBeCloseTo(v, 4));
      const stack = slot === undefined ? result.cues[0] : result.executors![0].steps[1];
      expect(stack.tracking?.a?.fixedGobo).toBeUndefined();
      expect(stack.tracking![id].fixedGobo).toMatchObject({
        owner: 'operator',
        protected: true,
        value: 'rivale-42:2',
        transfers: [{ from: { id: 'a' }, to: { id, mode: 'rivale-42' } }],
      });
      expect(serializeNative(current)).toBe(original);
      expect(serializeNative(show)).toBe(original);
    },
  );

  it('rehearses both installed and planned receivers from the same saved review', async () => {
    const { show, request } = spareRig();
    show.cues[0].tracking!.c = structuredClone(show.cues[0].tracking!.a);
    request.choices.set('c', wash);
    request.adaptations!.set('c', adaptedRig().adaptation);
    const study = await inspect(show);
    const file = await saveCadReview(show, study, defaultCad, request);
    const resumed = await readCadReview(file, show, study);
    expect(resumed.production).toEqual(request);
    const { choices, adaptations } = resumed.production!;
    const revision = applyCadRevision(show, study, resumed);
    const review = prepareProduction(
      revision.show,
      choices,
      'ice',
      undefined,
      activeFixtureIds(show),
      undefined,
      adaptations,
    );
    const id = spareId('a');
    expect(review.planned).toEqual(new Set([id]));
    expect(review.receivers).toEqual(new Set(['b', id]));
    expect(review.auditionIds).toEqual(new Set(['a', 'b', 'c', id]));
    expect(review.show.fixtures.every((f) => !f.enabled)).toBe(true);
    expect(review.show.cues[0].tracking![id].fixedGobo).toMatchObject({
      value: 'rivale-42:2',
      protected: true,
    });
    expect(review.show.cues[0].tracking!.b.fixedGobo).toMatchObject({
      value: 'rivale-65:2',
      protected: true,
    });
  });

  it('accepts reviews predating transfer history only for existing v3 receivers', async () => {
    for (const { show, request, adaptation } of [adaptedRig(), spareRig()]) {
      const study = await inspect(show);
      const file = await saveCadReview(show, study, defaultCad, request);
      const { checksum, ...body } = JSON.parse(file);
      expect((await recalculate(body)).checksum).toBe(checksum);
      const revision = applyCadRevision(show, study, defaultCad);
      const { profiles } = readProductionSettings(body.production, revision);
      if (!profiles || !('equipment' in profiles)) throw Error('Missing transfer evidence');
      expect((await recalculate(profiles)).checksum).toBe(body.production.profiles);
      const legacy = JSON.parse(
        JSON.stringify(profiles, (key, value) => (key === 'transfers' ? undefined : value)),
      );
      body.production.profiles = (await recalculate(legacy)).checksum;
      const legacyFile = JSON.stringify(await recalculate(body));
      const read = readCadReview(legacyFile, show, study);
      if (adaptation.spare) await expect(read).rejects.toThrow(/cue transfers differ/);
      else expect((await read).production).toEqual(request);
    }
  });

  it('rejects injected fields, stale spare positions, arbitrary receivers and format downgrades', async () => {
    const { show, request, adaptation, spare } = spareRig();
    const study = await inspect(show);
    const file = await saveCadReview(show, study, defaultCad, request);
    const { checksum, ...body } = JSON.parse(file);
    expect((await recalculate(body)).checksum).toBe(checksum);
    const edit = async (fields: object, format = body.format, id = 'a') => {
      const data = await recalculate({
        ...body,
        format,
        production: { ...body.production, adaptations: [[id, { ...adaptation, ...fields }]] },
      });
      return readCadReview(JSON.stringify(data), show, study);
    };
    await expect(edit({}, 'open-ambilight/cad-review-3')).rejects.toThrow();
    for (const source of ['unknown', 'b', spareId('a')])
      await expect(edit({}, body.format, source)).rejects.toThrow(/Invalid equipment/);
    const collision = structuredClone(show);
    collision.fixtures[2].id = spareId('a');
    await expect(saveCadReview(collision, await inspect(collision), defaultCad, request)).rejects.toThrow(
      /Invalid equipment/,
    );
    expect(adaptation.acknowledged).toContain('spare');
    const acknowledged = adaptation.acknowledged.filter((key) => key !== 'spare');
    await expect(edit({ acknowledged })).rejects.toThrow();
    for (const to of [spareId('b'), 'a', 'b', 'unknown'])
      await expect(edit({ routes: [{ ...adaptation.routes[0], to }] })).rejects.toThrow(
        /Invalid equipment/,
      );
    for (const payload of [
      null,
      [],
      'a',
      { ...spare, height: undefined },
      { ...spare, universe: '12' },
      { ...spare, id: 'x' },
      { ...spare, enabled: true },
      { ...spare, armed: true },
      { ...spare, personality: profile('rivale-65') },
      { ...spare, ['__proto__']: {} },
      { ...spare, start: 472 },
      { ...spare, start: 1, universe: 1 },
      { ...spare, x: show.venue.width + 1 },
    ]) {
      const unsafe = structuredClone(request);
      unsafe.adaptations!.get('a')!.spare = payload as CadSpare;
      await expect(saveCadReview(show, study, defaultCad, unsafe)).rejects.toThrow(/Include equipment/);
      await expect(edit({ spare: payload })).rejects.toThrow();
    }
    // Even a valid, free new allocation must match the outcome in the saved proposal.
    for (const changed of [{ x: 4.55 }, { start: 250 }])
      await expect(edit({ spare: { ...spare, ...changed } })).rejects.toThrow(/cue transfers differ/);
    const changed = structuredClone(show);
    changed.fixtures[1].x += 0.02;
    await expect(readCadReview(file, changed, study)).rejects.toThrow(/Studio show/);
    await expect(readCadReview(file, show, await inspect(show, changed))).rejects.toThrow(/returned MVR/);
    spare.x = NaN;
    await expect(saveCadReview(show, study, defaultCad, request)).rejects.toThrow(/Include equipment/);
  });
});

describe('equipment and scoring in CAD review files', () => {
  it('reopens the 400-unit show and regenerates the same muted patch, cue holds, pins and LEDs', async () => {
    const show = nightfallShowcase();
    const home = show.fixtures.find((f) => f.personality?.catalog === 'rivale-65')!;
    const incoming = structuredClone(show);
    incoming.fixtures.find((f) => f.id === home.id)!.x += 0.005;
    const delivered = archive(show),
      revised = archive(incoming);
    const base = await inspectMvr(delivered, show.venue, show);
    const study = await inspectMvr(revised, show.venue, show);
    const settings = { ...defaultCad, base };
    const music = recordingMap();
    const recipe = draft({
      choices: new Map([[home.id, 'rivale-42']]),
      sections: [
        { end: 2, style: 'keep', pinned: true },
        { end: 6, style: 'nocturne', pixels: true, author: 'model' },
        { end: 7, style: 'chrome', author: 'local' },
        { end: 32, style: 'prism', pinned: true },
      ],
      originalLooks: new Set([show.cues[6].id]),
    });
    const before = serializeNative(show);
    const edits = structuredClone(recipe);
    const job = saveCadReview(
      show,
      study,
      settings,
      { ...edits, brief: 'private request', approved: true } as CadProductionDraft,
      music,
    );
    edits.choices.clear();
    edits.sections![3].style = 'velvet';
    edits.originalLooks.clear();
    const text = await job;
    expect(text.length).toBeLessThan(2400);
    expect(text).not.toMatch(
      /private request|approved|discard|enabled|outputTarget|brief|virtual|\.gdtf|drums|hits|vocals/,
    );
    expect(text).not.toContain(music.study!.sha256);
    expect(JSON.parse(text).format).toBe('open-ambilight/cad-review-2');
    const source = validateShow(JSON.parse(before));
    const original = await inspectMvr(delivered, source.venue, source);
    const returned = await inspectMvr(revised, source.venue, source);
    // On reopen the Nightfall analysis can also be obtained implicitly.
    const resumed = await readCadReview(text, source, returned, original);
    expect(resumed.production).toEqual(recipe);
    const run = (current: Show, options: CadOptions, proposal: CadProductionDraft, data: typeof study) => {
      const cad = applyCadRevision(current, data, options);
      const review = prepareProduction(
        cad.show,
        proposal.choices,
        proposal.style,
        music,
        activeFixtureIds(current),
        proposal.sections,
      );
      const kept = new Set(
        [...review.changed].filter((i) => proposal.originalLooks.has(review.show.cues[i].id)),
      );
      expect(kept).toEqual(new Set([6]));
      expect(review.summary).toContain('LED tracks added 3');
      const result = chooseProductionCues(review, kept);
      expect(result.cues[6]).toEqual(review.equipment.cues[6]);
      expect(result.fixtures.find((f) => f.id === home.id)).toMatchObject({
        enabled: false,
        personality: { catalog: 'rivale-42' },
      });
      return serializeNative(result);
    };
    expect(run(source, { ...resumed, base: original }, resumed.production!, returned)).toBe(
      run(show, settings, recipe, study),
    );
    expect(serializeNative(show)).toBe(before);
    expect(serializeNative(source)).toBe(before);
  }, 20000);

  it('accepts choices by the UUID of an added mount and rechecks required and retired modes', async () => {
    const show = rig(),
      incoming = structuredClone(show);
    const [a, b, c] = incoming.fixtures;
    const newId = stableUuid('new fixture');
    incoming.fixtures = [applyPersonality(a, profile('rivale-65'), true), b, { ...c, id: newId }];
    const base = await inspect(show),
      study = await inspect(show, incoming);
    const options: CadOptions = {
      ...defaultCad,
      base,
      pairing: {
        picks: new Map<number, number | 'add'>([
          [0, 0],
          [2, 'add'],
        ]),
        templates: new Map([[2, 2]]),
        retire: new Set([2]),
        retain: false,
      },
    };
    const cad = applyCadRevision(show, study, options);
    expect([...cad.requiredModes]).toEqual([['a', 'rivale-65']]);
    const manual = draft({ choices: new Map([[newId, 'rivale-65']]) });
    const file = await saveCadReview(show, study, options, manual);
    const resumed = await readCadReview(file, show, study, base);
    expect(resumed.production).toEqual(manual);
    expect(JSON.parse(file).production.choices).toEqual([[newId, 'rivale-65']]);
    expect(JSON.parse(file).production.analysis).toBeNull();
    for (const id of ['a', 'c', 'absent']) {
      const request = draft({ choices: new Map([[id, 'rivale-65']]) });
      await expect(saveCadReview(show, study, options, request)).rejects.toThrow(
        /Include equipment and score/,
      );
    }
  });

  it('binds the actual replacement template even when its identifier and footprint remain unchanged', async () => {
    const show = rig();
    const study = await inspect(show);
    const production = draft({ choices: new Map([['a', 'rivale-65']]) });
    const packet = await saveCadReview(show, study, defaultCad, production);
    const wheel = profile('rivale-65').channels.find((c) => c.name === 'Color wheel')!;
    const home = wheel.value;
    try {
      wheel.value = 17; // another documented home, still a valid profile
      await expect(readCadReview(packet, show, study)).rejects.toThrow(/factory profiles changed/);
    } finally {
      wheel.value = home;
    }
    expect((await readCadReview(packet, show, study)).production).toEqual(production);
  });

  it('requires the correct analysis for both rescore routes, preserving CAD-only and held-only files', async () => {
    const show = rig(),
      map = recordingMap();
    const study = await inspect(show);
    const simple = await saveCadReview(show, study, defaultCad);
    expect(JSON.parse(simple).format).toBe('open-ambilight/cad-review-1');
    expect(await saveCadReview(show, study, defaultCad, draft(), map)).toBe(simple);
    expect((await readCadReview(simple, show, study)).production).toBeUndefined();
    const held = draft({ originalLooks: new Set([show.cues[0].id]) });
    const file = await saveCadReview(show, study, defaultCad, held, map);
    expect((await readCadReview(file, show, study)).production).toEqual(held);
    const style = draft({ style: 'prism' });
    const estimated = await saveCadReview(show, study, defaultCad, style);
    expect((await readCadReview(estimated, show, study)).production).toEqual(style);
    await expect(readCadReview(estimated, show, study, undefined, map)).rejects.toThrow(/music analysis/);
    for (const request of [style, draft({ sections: [{ end: show.cues.length, style: 'ice' }] })]) {
      const text = await saveCadReview(show, study, defaultCad, request, map);
      expect((await readCadReview(text, show, study, undefined, map)).production).toEqual(request);
      const changed = structuredClone(map);
      changed.hits![0].time += 0.02;
      await expect(readCadReview(text, show, study, undefined, changed)).rejects.toThrow(/music analysis/);
      const shifted = structuredClone(map);
      shifted.study!.drums[1] += 0.1;
      await expect(readCadReview(text, show, study, undefined, shifted)).rejects.toThrow(/music analysis/);
    }
  });

  it('binds a single-style CAD handoff to the same implicit Nightfall analysis used to generate its cues', async () => {
    const show = rig();
    const map = recordingMap();
    show.beatSha256 = recordingHash;
    show.duration = map.duration;
    show.cues = map.moments.map((m, i) => ({
      ...structuredClone(show.cues[0]), time: m.time, id: 'cue-' + i,
    }));
    const study = await inspect(show);
    const request = draft({ style: 'velvet' });
    const saved = await saveCadReview(show, study, defaultCad, request);
    expect(await saveCadReview(show, study, defaultCad, request, map)).toBe(saved);
    expect((await readCadReview(saved, show, study, undefined, map)).production).toEqual(request);
    const removed = { ...map, hits: undefined, study: undefined };
    await expect(readCadReview(saved, show, study, undefined, removed)).rejects.toThrow(/music analysis/);
    const changed = structuredClone(map);
    changed.study!.bass[1] += .1;
    await expect(readCadReview(saved, show, study, undefined, changed)).rejects.toThrow(/music analysis/);
    const mix = await saveCadReview(show, study, defaultCad, request, removed);
    await expect(readCadReview(mix, show, study)).rejects.toThrow(/music analysis/);
    // An older implicit review fingerprinted no music at all.
    const { checksum: _, ...legacy } = JSON.parse(saved);
    const { scoreFingerprint } = await import('../assistantVersions');
    legacy.production.analysis = await scoreFingerprint({ ...show, beatSha256: undefined });
    const old = JSON.stringify(await recalculate(legacy));
    await expect(readCadReview(old, show, study)).rejects.toThrow(/music analysis/);
  });

  it('restores incomplete drawing decisions separately, never persisting discard consent', async () => {
    const show = rig();
    const base = await inspect(show);
    const incoming = structuredClone(show);
    incoming.fixtures.pop();
    show.fixtures[2].name = 'changed elsewhere';
    const study = await inspect(show, incoming);
    const options = {
      ...defaultCad,
      base,
      pairing: { picks: new Map(), retire: new Set([2]), retain: false, discard: new Set([2]) },
    };
    const style = draft({ style: 'velvet' });
    expect(applyCadRevision(show, study, options).removed).toEqual(new Set(['c']));
    await expect(saveCadReview(show, study, options, style)).rejects.toThrow(/Include equipment and score/);
    const partial = await saveCadReview(show, study, options);
    expect(partial).not.toContain('discard');
    const restored = await readCadReview(partial, show, study, base);
    expect(() => applyCadRevision(show, study, { ...restored, base })).toThrow(/changed locally/);
    const local = rig(),
      remote = structuredClone(local),
      common = await inspect(local);
    local.fixtures[0].x = 0.45;
    remote.fixtures[0].x = 0.55;
    const conflict = await inspect(local, remote);
    const settings = { ...defaultCad, base: common };
    await expect(saveCadReview(local, conflict, settings, style)).rejects.toThrow(/conflicts/);
    const onlyDrawing = await saveCadReview(local, conflict, settings);
    expect((await readCadReview(onlyDrawing, local, conflict, common)).production).toBeUndefined();
  });

  it('checks every entry even with a new checksum and refuses unsafe modes or orphaned instructions', async () => {
    const show = rig();
    show.fixtures[1].dmxChannel = 43;
    const study = await inspect(show);
    const recipe = draft({ style: 'ice', choices: new Map([['c', 'rivale-65']]) });
    const text = await saveCadReview(show, study, defaultCad, recipe);
    const { checksum, ...original } = JSON.parse(text);
    const sign = (changes: object) =>
      recalculate({ ...original, production: { ...original.production, ...changes } });
    expect((await sign({})).checksum).toBe(checksum);
    const cue = show.cues[0].id;
    for (const forged of [
      { profiles: null },
      { profiles: '0'.repeat(64) },
      { approved: true },
      { brief: 'secret' },
      { virtual: true },
      { analysis: null },
      { analysis: '000' },
      { analysis: '0'.repeat(64) },
      { originalLooks: [cue, cue] },
      { originalLooks: [0] },
      { originalLooks: ['missing'] },
      {
        choices: [
          ['c', 'rivale-65'],
          ['c', 'rivale-65'],
        ],
      },
      { choices: [['a', 'rivale-65']] },
      { choices: [['b', 'rivale-42']] },
      { choices: [['0', 'rivale-65']] },
      { choices: [['a', 'fake']] },
      { style: 'constructor' },
      { style: 0 },
      { sections: [{ end: 1, style: 'prism' }] },
      { style: '', sections: [] },
      { style: '', sections: [{ end: 1, style: 'keep' }] },
      { style: '', sections: [{ end: 1, style: 'prism', pinned: false }] },
      { style: '', sections: [{ end: 1, style: 'prism', dmx: true }] },
      { style: '', sections: [{ end: 1, style: 'keep', pixels: true }] },
    ]) {
      await expect(readCadReview(JSON.stringify(await sign(forged)), show, study)).rejects.toThrow();
    }
    for (const bad of [null, [], false, 0, {}])
      await expect(
        readCadReview(JSON.stringify({ ...original, production: bad, checksum }), show, study),
      ).rejects.toThrow();
    const wrong = { ...original, production: { ...original.production, style: 'velvet' }, checksum };
    await expect(readCadReview(JSON.stringify(wrong), show, study)).rejects.toThrow(/damaged/);
  });
});
