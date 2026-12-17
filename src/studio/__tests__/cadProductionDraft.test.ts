import { describe, expect, it } from 'vitest';
import { activeFixtureIds, chooseProductionCues, prepareProduction } from '../cadProduction';
import type { CadProductionDraft } from '../cadProductionDraft';
import { readCadReview, saveCadReview } from '../cadReviewFile';
import { serializeNative } from '../fixtureStorage';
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
    show.beatSha256 = recordingHash;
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
    async function sign(changes: object) {
      const data = { ...original, production: { ...original.production, ...changes } };
      const keys = new Set<string>();
      JSON.stringify(data, (k, v) => {
        keys.add(k);
        return v;
      });
      const bytes = new TextEncoder().encode(JSON.stringify(data, [...keys].sort()));
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      return {
        ...data,
        checksum: Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join(''),
      };
    }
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
