import { describe, expect, it, vi } from 'vitest';
import { Director } from '../director';
import { StudioAudio } from '../audio';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { festivalNightfall } from '../../walls/rig';
import { demoTrack } from '../../walls/demo';
import { createShow, makeLayer } from '../presets';
import { buildPatch, encodeDmx } from '../patch';
import { configureStudy } from '../rockPatch';
import { nightfallAtRedRocks } from '../nightfallRecording';
import {
  banks,
  bankFixtures,
  configureNightfall,
  modePreset,
  productionNightfall,
  releaseSampleWheels,
} from '../nightfallRig';
import { inventory, gaps, fitGenerated, equipmentBrief } from '../equipment';
import { controlPatch, channelReport } from '../controlPatch';
import { exportBundle, parseBundle, validateBundle, nativeShow } from '../bundleData';
import { fitToTrack, validateShow } from '../model';
import { serializeAutosave, serializeNative } from '../fixtureStorage';
import { makeExecutor } from '../executorDesign';
import { ShowEngine } from '../engine';
import { buildPlan } from '../showPlan';
import { blendPose } from '../heads';
import { editTracking } from '../tracking';
import { applyTour } from '../tourShow';

describe('Nightfall touring patch', () => {
  it.each([
    ['sandstone', 'rivale-65', 88, 704, 2, 5720, 13],
    ['waves', 'x4-bar-20-89+jdc1-easy-11', 132, 7632, 15, 10812, 25],
    ['breakup', 'lucius-68', 32, 256, 1, 2176, 5],
  ] as const)('reserves the chart footprint for %s', (id, key, count, before, u, after, v) => {
    const s = createShow(id);
    expect(s.fixtures).toHaveLength(count);
    for (const [show, slots, universes] of [
      [s, before, u],
      [configureStudy(s, id, key), after, v],
    ] as const)
      expect(controlPatch(show)).toMatchObject({ valid: true, slots, universes });
  });
  it('keeps role order, all matrix cells, auditable optical controls and dedicated cable runs', () => {
    const old = festivalNightfall(),
      s = productionNightfall();
    expect(controlPatch(old)).toMatchObject({ generic: 400, slots: 29184, universes: 58 });
    expect(s.fixtures.map((f) => f.id)).toEqual(old.fixtures.map((f) => f.id));
    expect(s.set).toEqual(old.set);
    expect(s.cues.map((c) => c.time)).toEqual(old.cues.map((c) => c.time));
    expect(s.effects).toEqual(old.effects);
    expect(s.duration).toBe(182.72);
    expect(demoTrack(s)).toBe('recording');
    const stats = inventory(s.fixtures);
    expect(stats.counts).toMatchObject({
      pan: 192,
      tilt: 240,
      zoom: 240,
      focus: 168,
      iris: 168,
      frost: 168,
      pixels: 208,
      framing: 0,
    });
    expect(equipmentBrief(stats)).toContain('rivale-65 × 96');
    const p = buildPatch(s.fixtures);
    expect(p).toMatchObject({ valid: true, requiresReview: true, pixels: 9600, channels: 40440 });
    expect(p.universes).toEqual(Array.from({ length: 101 }, (_, i) => i + 1));
    expect(p.rows.every((r) => r.custom && r.spans.length === 1)).toBe(true);
    const report = JSON.parse(channelReport(s));
    expect(report.totals).toMatchObject({
      fixtures: 400,
      mapped: 36528,
      held: 1176,
      fixed: 240,
      off: 2496,
      muted: 0,
    });
    expect(report.fixtures[0].channels).toHaveLength(65);
    expect(banks.map((b) => bankFixtures(s, b)[0].dmxUniverse)).toEqual([1, 15, 21, 22, 26, 36, 100]);
    for (const [bank, perRun, start] of [
      [5, 2, 36],
      [6, 16, 100],
    ] as const) {
      const units = bankFixtures(s, banks[bank]);
      units.forEach((f, i) => {
        expect(f.dmxUniverse).toBe(start + Math.floor(i / perRun));
        expect(f.dmxChannel).toBe(1 + ((i % perRun) * 384) / perRun);
        expect(f.ledCount).toBe(128 / perRun);
      });
    }
  });
  it('retains protected wheel positions on the main stack and independent playbacks, preserving mute states', () => {
    const s = productionNightfall(),
      id = s.fixtures[0].id;
    expect(releaseSampleWheels(s)?.every((q) => !q.tracking)).toBe(true);
    s.cues[0].tracking![id].fixedGobo!.protected = true;
    expect(releaseSampleWheels(s)).toBeUndefined();
    s.executors = [{ ...makeExecutor(1, s.cues.slice(0, 3)), trackingPriority: 50 }];
    s.executors[0].steps[0].tracking = structuredClone(s.cues[0].tracking);
    s.fixtures[1].enabled = false;
    const reduced = configureNightfall(s, modePreset(true));
    expect(controlPatch(reduced)).toMatchObject({
      valid: true,
      slots: 37344,
      universes: 93,
      muted: 1,
      generic: 0,
    });
    for (const q of [reduced.cues[0], reduced.executors![0].steps[0]]) {
      expect(q.tracking![id].fixedGobo).toMatchObject({ protected: true, value: 'rivale-42:2' });
    }
    expect(s.cues[0].tracking![id].fixedGobo!.value).toBe('rivale-65:2');
    expect(configureNightfall(reduced, modePreset()).cues).toEqual(s.cues);
    s.fixtures[193].personality!.channels[0].role = 'off';
    expect(() => configureNightfall(s, modePreset())).toThrow(/edited mapping/);
  });
  it('only omits the unedited demo tracking from new music drafts, with the saved show untouched', () => {
    vi.stubGlobal('location', { origin: 'https://example.github.io' });
    const directors: Director[] = [];
    const show = productionNightfall();
    function draft() {
      const d = new Director(new StudioAudio(), show, () => {});
      directors.push(d);
      return d;
    }
    try {
      expect(draft().freshWheels).toBe(false);
      delete show.beatSha256;
      fitToTrack(show, 52.683);
      const music = draft();
      expect(music.freshWheels).toBe(true);
      expect(music.snapshot.cues.some((c) => c.tracking)).toBe(false);
      expect(show.cues.filter((c) => c.tracking)).toHaveLength(18);
      const original = show.cues[1].time;
      show.cues[1].time += 0.001;
      expect(releaseSampleWheels(show)).toBeUndefined();
      show.cues[1].time = original;
      show.cues[0].tracking![show.fixtures[0].id].fixedGobo!.protected = true;
      expect(draft().freshWheels).toBe(false);
      expect(releaseSampleWheels(show)).toBeUndefined();
    } finally {
      directors.forEach((d) => d.dispose());
      vi.unstubAllGlobals();
    }
  });
  it('does not reset a manual address when editing only the score or the aim preview', () => {
    const s = productionNightfall();
    s.fixtures[0].dmxUniverse = 102;
    s.fixtures[0].dmxChannel = 10;
    s.equipmentPreview = false;
    const preview = configureNightfall(s, modePreset());
    preview.outputAimPreview = true;
    expect(preview.fixtures).toEqual(s.fixtures);
    expect(preview.equipmentPreview).toBe(false);
    expect(s.outputAimPreview).toBeUndefined();
  });
  it('transfers only equivalent wheel positions and refuses to lose protected moves', () => {
    const s = productionNightfall(),
      id = s.fixtures[0].id;
    const target = nightfallAtRedRocks();
    const pins = Object.fromEntries(s.fixtures.map((f) => [f.id, [f.id]]));
    const rules = { mode: 'identity' as const, roles: {}, pins };
    const draft = applyTour(s, target, rules);
    expect(draft.warnings.join()).toContain('Omitted incompatible gobo wheel moves');
    expect(draft.show.cues[0].tracking).toBeUndefined();
    const first = s.cues[0].tracking![id].fixedGobo!;
    expect(first.value).toBe('rivale-65:2');
    first.protected = true;
    const compact = applyTour(s, productionNightfall(true), rules);
    expect(compact.show.cues[0].tracking![id].fixedGobo).toMatchObject({
      protected: true,
      value: 'rivale-42:2',
    });
    expect(() => applyTour(s, target, rules)).toThrow(/protected wheel move/);
    pins[id] = [];
    expect(() => applyTour(s, target, rules)).toThrow(/protected wheel move/);
  });
  it('preserves seat views, order and mode data through local and production file formats', () => {
    const venue = nightfallAtRedRocks();
    venue.fixtures.reverse();
    const profiled = configureNightfall(venue, modePreset());
    expect(profiled.fixtures[0].id).toBe(venue.fixtures[0].id);
    expect(profiled.venue).toEqual(venue.venue);
    const s = productionNightfall();
    s.outputAimPreview = true;
    const local = serializeAutosave(s);
    expect(local.length).toBeLessThan(850000);
    expect(serializeNative(validateShow(JSON.parse(local)))).toEqual(serializeNative(s));
    const pack = parseBundle(exportBundle(s, 'show'));
    if (pack.kind !== 'show') throw Error('Expected a full production');
    const restored = nativeShow(pack, validateBundle(pack));
    expect(restored.outputAimPreview).toBe(true);
    expect(controlPatch(restored)).toMatchObject({ valid: true, universes: 101, generic: 0 });
    const cues = parseBundle(exportBundle(s, 'cues'));
    if (cues.kind !== 'cues') throw Error('Expected the score');
    expect(cues.cues.filter((q) => q.layers.some((l) => l.focusDistance !== undefined))).toHaveLength(29);
  });
  it('lets the assistant set focus and matches output motor targets without changing a slot', () => {
    const s = productionNightfall();
    const edit = buildPlan(s, { cue: 0, layer: 0, fixture: 0 }, 'cue 1 layer 1 lens focus 63%, iris 75%');
    expect(edit.show.cues[0].layers[0]).toMatchObject({ focusDistance: 0.63, iris: 0.75 });
    const f = s.fixtures[0];
    expect(
      blendPose(f, { pan: 0, tilt: 0, focusDistance: 0 }, { pan: 0, tilt: 0, focusDistance: 1 }, 0, 0.33)
        .focusDistance,
    ).toBeCloseTo(0.33);
    const rig = inventory(s.fixtures.filter((f) => f.group === 'rim'));
    expect(gaps(rig, edit.show.cues[0].layers[0]).join()).toContain('Lens focus unavailable');
    fitGenerated(edit.show.cues, rig);
    expect(edit.show.cues[0].layers[0].focusDistance).toBeUndefined();
    const engine = new ShowEngine(),
      p = buildPatch(s.fixtures);
    engine.prepare(s.fixtures);
    const q = s.cues[6];
    function read(wire: boolean) {
      s.outputAimPreview = wire;
      const a = engine.render({ show: s, cue: q, time: q.time + 1, blackout: false, mix: 1, audio });
      const pose = a.aim.get(f.id)!;
      const target = engine.outputAim.get(f.id)!;
      if (wire) expect(pose).toMatchObject({ pan: target.pan, tilt: target.tilt, focusDistance: 0.6 });
      return encodeDmx(p, a.rgb, false, engine.outputAim);
    }
    expect(read(false)).toEqual(read(true));
  });
  it('tracks the mapped JDC1 tilt motor without enabling its white beam', () => {
    const s = configureStudy(createShow('waves'), 'waves', 'x4-bar-20-89+jdc1-easy-11');
    const f = s.fixtures.find((f) => f.optic === 'hybrid')!;
    s.cues[0].layers = [makeLayer({ target: 'all', level: 1 })];
    s.cues = editTracking(s.cues, {
      id: f.id,
      index: 0,
      attr: 'tilt',
      operation: 'track',
      value: 41,
      owner: 'operator',
    });
    s.equipmentPreview = true;
    validateShow(s);
    const e = new ShowEngine();
    e.prepare(s.fixtures);
    const frame = e.render({ show: s, cue: s.cues[0], time: 1, blackout: false, mix: 1, audio });
    expect(frame.aim.get(f.id)!.tilt).toBe(41);
    expect(e.outputAim.get(f.id)!.tilt).toBe(41);
    const p = buildPatch(s.fixtures),
      offset = p.rows.find((r) => r.id === f.id)!.spans[0].offset;
    expect(encodeDmx(p, frame.rgb, false, e.outputAim).slice(offset + 2, offset + 7)).toEqual(
      new Uint8Array(5),
    );
  });
});
