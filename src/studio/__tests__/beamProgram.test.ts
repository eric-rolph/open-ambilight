import { describe, expect, it } from 'vitest';
import { validateShow, type Show } from '../model';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { builtIn, demoMap, initialDirection, stageMap } from '../score';
import { exportBundle, parseBundle, nativeShow, validateBundle } from '../bundleData';
import { exportCsv, importCsv, exportMvr, importMvr } from '../exchange';
import { makeEntry, linkLayer } from '../library';
import { buildPlan } from '../showPlan';
import { neutralArc } from '../arcLook';
import { ShowEngine } from '../engine';
import { PlayerRenderer } from '../playerRenderer';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { blendPose } from '../heads';

function setup(): Show {
  const f = applyPersonality(
    fixture('spot', 'truss'),
    {
      manufacturer: 'Sample',
      name: 'Profile',
      mode: '4ch',
      tiltRange: 270,
      panRange: 540,
      cells: 1,
      channels: [
        { name: 'Dimmer', role: 'dimmer' },
        { name: 'Shutter', role: 'shutterOpen', value: 30 },
        { name: 'Diameter', role: 'iris', range: [0, 200, 1, 0.2] },
        { name: 'Diffusion', role: 'frost', range: [0, 255, 0, 1] },
      ],
    },
    true,
  );
  f.iris = 0.95;
  f.frost = 0.2;
  const layer = makeLayer({
    target: 'truss',
    level: 1,
    colors: ['#ffffff', '#ffffff', '#ffffff'],
    effect: 'solid',
    signal: 'off',
    movement: 'hold',
    iris: 0.5,
    frost: 0,
    choreography: {
      beats: 4,
      loop: false,
      keys: [
        { at: 0, ease: 'linear', iris: 1, frost: 0, level: 1 },
        { at: 4, ease: 'linear', iris: 0.2, frost: 1, level: 1 },
      ],
    },
  });
  const show = createShow('blank');
  return validateShow({
    ...show,
    fixtures: [f],
    master: 1,
    bpm: 120,
    duration: 8,
    cues: [{ name: 'Focus', time: 0, fade: 0, notes: '', id: 'cue1', layers: [layer], focus: {} }],
  });
}
describe('Director beam score', () => {
  it('writes editable phrase keys that anticipate the drop, reprise the lead and respect fixture mode', () => {
    const score = (beams: 'sections' | 'phrases' | 'rig') =>
      stageMap(demoMap(120, 128), builtIn('prism'), { ...initialDirection, beams }, [
        'truss',
        'wings',
        'floor',
      ]);
    const [, , , build, pause, drop] = score('phrases');
    const knots = build.layers.find((l) => l.target === 'truss' && l.iris !== undefined)!.choreography!.keys;
    expect(knots[0].iris!).toBeGreaterThan(knots.at(-1)!.iris!);
    expect(knots[0].frost!).toBeGreaterThan(knots.at(-1)!.frost!);
    expect(pause.layers.some((l) => l.iris !== undefined && l.iris < 0.45)).toBe(true);
    expect(drop.layers.find((l) => l.name.startsWith('Lead'))).toMatchObject({ iris: 1, frost: 0 });
    const section = score('sections').flatMap((c) => c.layers);
    expect(section.some((l) => l.iris !== undefined)).toBe(true);
    expect(section.some((l) => l.choreography?.keys.some((k) => k.frost !== undefined))).toBe(false);
    expect(
      score('rig')
        .flatMap((c) => c.layers)
        .some((l) => l.iris !== undefined || l.frost !== undefined),
    ).toBe(false);
  });
  it('keeps optical changes at the scored beat with motion stopped and uses independent beam timing', () => {
    const show = setup(),
      engine = new ShowEngine(),
      f = show.fixtures[0],
      cue = show.cues[0];
    engine.prepare(show.fixtures);
    cue.arc = { ...neutralArc(), motion: 0 };
    const frame = engine.render({ show, cue, mix: 1, time: 1, blackout: false, audio: EMPTY_AUDIO_ANALYSIS });
    expect(frame.aim.get(f.id)?.iris).toBeCloseTo(0.6);
    expect(frame.aim.get(f.id)?.frost).toBeCloseTo(128 / 255);
    expect(engine.outputAim.get(f.id)).toEqual(frame.aim.get(f.id));
    const mixed = blendPose(
      f,
      { pan: 10, tilt: 20, iris: 0.8, frost: 0 },
      { pan: 60, tilt: 40, iris: 0.2, frost: 1 },
      0.1,
      0.75,
    );
    expect(mixed.iris).toBeCloseTo(0.35);
    expect(mixed.frost).toBe(0.75);
    expect(mixed.pan).toBe(15);
  });
  it('replaces only the requested keyed lane even when its static value was already equal', () => {
    const show = setup(),
      source = show.cues[0].layers[0];
    const plan = buildPlan(show, { cue: 0, layer: 0, fixture: -1 }, 'cue current layer 1 iris 50%');
    expect(plan.changes.flatMap((c) => c.fields).some((f) => f.before === 'Motion curve')).toBe(true);
    const edited = plan.show.cues[0].layers[0];
    expect(edited.choreography?.keys.every((k) => k.iris === undefined)).toBe(true);
    expect(edited.choreography?.keys.map((k) => k.frost)).toEqual([0, 1]);
    expect(edited.choreography?.keys.map((k) => k.level)).toEqual([1, 1]);
    expect(source.choreography?.keys[0].iris).toBe(1);
  });
  it('retains ranges and beam settings through the palette library, archives, CSV and MVR', () => {
    const show = setup(),
      l = show.cues[0].layers[0],
      p = makeEntry(show, 'beam', 'Cut glass', l);
    show.library = [p];
    linkLayer(l, p);
    const b = parseBundle(exportBundle(show, 'show'));
    if (b.kind !== 'show') throw Error('Wrong bundle');
    const restored = nativeShow(b, validateBundle(b));
    expect(restored.library?.[0].values).toMatchObject({ iris: 0.5, frost: 0 });
    expect(restored.fixtures).toEqual(show.fixtures);
    expect(restored.cues).toEqual(show.cues);
    expect(importCsv(exportCsv(show.fixtures))[0]).toMatchObject({ iris: 0.95, frost: 0.2 });
    expect(importMvr(exportMvr(show.fixtures, show.venue), show.venue).fixtures[0]).toMatchObject({
      iris: 0.95,
      frost: 0.2,
      personality: show.fixtures[0].personality,
    });
  });
  it('plays the same sweep in the independent player and holds only optical positions on blackout', () => {
    const show = setup();
    const player = new PlayerRenderer(
      { mode: 'timeline', show, audio: 'clock', sensitivity: 1 },
      new Uint8Array(),
    );
    player.sample(0, { action: 'go' });
    const mid = player.sample(1000);
    expect([...mid.packet.slice(11, 14)]).toEqual([30, 100, 128]);
    const dark = player.sample(1000, { action: 'blackout' });
    expect([...dark.packet.slice(10, 14)]).toEqual([0, 0, 100, 128]);
  });
});
