import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { sampleChoreography } from '../choreography';
import { directCommercialStage } from '../commercialDirection';
import { ShowEngine } from '../engine';
import { fitGenerated, inventory } from '../equipment';
import { validateShow, type Fixture, type Layer } from '../model';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { builtIn, demoMap, initialDirection, stageMap, type Direction } from '../score';
import type { Scene } from '../songScan';
import { touringModes } from '../touring';

function unit(catalog: string, group: Fixture['group'] = 'truss') {
  return applyPersonality(fixture('spot', group), touringModes().find((p) => p.catalog === catalog)!, true);
}
function lead(props: Partial<Layer> = {}) {
  return makeLayer({ name: 'Lead', effect: 'impact', target: 'truss', movement: 'circle', zoom: 3, ...props });
}
function rehearsal(fixtures: Fixture[], layers: Layer[]) {
  const show = createShow('blank');
  show.bpm = 120;
  show.master = show.levels.truss = 1;
  show.fixtures = autoPatch(fixtures);
  const cue = { ...show.cues[0], layers, focus: {}, time: 0 };
  show.cues = [cue];
  function direct(scene: Scene, direction: Partial<Direction> = {}) {
    const moment = demoMap(120, show.bpm).moments.find((m) => m.scene === scene)!;
    directCommercialStage(show.cues, [moment], show, direction);
  }
  return { show, cue, direct };
}

describe('equipment-aware commercial stage direction', () => {
  it('resolves masks before groups and requires every enabled receiver to support each proposed function', () => {
    const cobra = unit('ayrton-cobra-39');
    const wash = unit('robe-spiider-27', 'wings');
    const hybrid = unit('jdc1-normal-23', 'floor');
    const strip = fixture('strip', 'center');
    const disabled = { ...fixture('strip', 'truss'), enabled: false };
    const heads = lead();
    const plates = lead({ mask: [hybrid.id] });
    const shared = lead({ mask: [cobra.id, wash.id] });
    const ineligible = [
      lead({ target: 'center' }), lead({ target: 'all' }), lead({ mask: [] }), lead({ mask: [disabled.id] }),
      lead({ mask: [hybrid.id, strip.id] }), lead({ enabled: false }), lead({ liveOverlay: true }),
    ];
    const before = structuredClone(ineligible);
    const { direct } = rehearsal([cobra, wash, hybrid, strip, disabled], [heads, plates, shared, ...ineligible]);
    direct('finale');
    expect(heads).toMatchObject({ panSpin: 0.32, tiltSpin: 0.12 });
    expect(heads.strobe).toEqual({ mode: 'thunder', rate: 14 });
    expect(plates.strobe).toEqual({ mode: 'thunder', rate: 14, duty: 0.3, tube: 1 });
    expect(shared.strobe).toEqual({ mode: 'thunder', rate: 14 });
    for (const layer of [plates, shared]) {
      expect(layer.panSpin).toBeUndefined();
      expect(layer.tiltSpin).toBeUndefined();
    }
    expect(ineligible).toEqual(before);
  });

  it('honors per-axis mappings, saved focus, preview-only movement, rate limits and operator accent policy', () => {
    const head = unit('ayrton-cobra-39');
    const mode = head.personality!;
    delete mode.catalog;
    mode.channels.find((c) => c.role === 'tiltSpin')!.role = 'off';
    mode.channels.find((c) => c.role === 'strobe')!.range = [21, 95, 1, 10];
    const layer = lead();
    const house = lead({ movement: 'flyout' });
    const { direct } = rehearsal([head], [layer, house]);
    direct('finale');
    expect(layer.panSpin).toBe(0.32);
    expect(layer.tiltSpin).toBeUndefined();
    expect(layer.strobe).toBeUndefined();
    expect(house.panSpin).toBeUndefined();
    for (const accents of ['off', 'detail', 'photographic'] as const) {
      const full = unit('ayrton-cobra-39');
      const saved = lead();
      const run = rehearsal([full], [saved]);
      run.show.cues[0].focus[full.id] = { pan: 0, tilt: 10 };
      run.direct('finale', { accents });
      expect(saved.panSpin).toBeUndefined();
      expect(saved.tiltSpin).toBeUndefined();
      expect(saved.strobe).toBeUndefined();
    }
    const reserved = { ...unit('ayrton-cobra-39'), strobe: { mode: 'open' as const, rate: 0 } };
    const soft = lead();
    rehearsal([reserved], [soft]).direct('build');
    expect(soft.strobe).toBeUndefined();
  });

  it.each([['build', 0.6], ['breakdown', 1.5]] as const)(
    'retains the %s lens through fit, round trip, keyed playback and in-memory DMX encoding',
    (scene, angle) => {
      const head = unit('ayrton-cobra-39');
      const layer = lead({
        effect: 'solid', signal: 'off', level: 1,
        choreography: { beats: 4, loop: false, keys: [
          { at: 0, ease: 'linear', zoom: 12 }, { at: 2, ease: 'linear', zoom: 2, hue: 12 },
          { at: 4, ease: 'smooth', zoom: 8 },
        ] },
      });
      const { show, direct } = rehearsal([head], [layer]);
      direct(scene);
      direct(scene);
      fitGenerated(show.cues, inventory(show.fixtures));
      const copy = validateShow(JSON.parse(JSON.stringify(show)));
      const cue = copy.cues[0];
      const fitted = cue.layers[0];
      expect(fitted.zoom).toBeCloseTo(angle);
      expect(fitted.choreography!.keys[1]).toMatchObject({ at: 2, ease: 'linear', hue: 12 });
      const patch = buildPatch(copy.fixtures);
      const zoom = patch.rows[0].spans[0].offset + head.personality!.channels.findIndex((c) => c.role === 'zoom');
      const engine = new ShowEngine();
      engine.prepare(copy.fixtures);
      for (const [beat, expected] of [[0, 12], [1, (12 + angle) / 2], [2, angle], [4, 8]]) {
        expect(sampleChoreography(fitted, beat).zoom).toBeCloseTo(expected);
        const frame = engine.render({
          show: copy, cue, mix: 1, time: beat / 2, audio: EMPTY_AUDIO_ANALYSIS, blackout: false,
        });
        expect(frame.aim.get(head.id)?.zoom).toBeCloseTo(expected);
        expect(engine.outputAim.get(head.id)?.zoom).toBeCloseTo(expected);
        const bytes = encodeDmx(patch, frame.rgb, false, engine.outputAim);
        expect(bytes[zoom] * 256 + bytes[zoom + 1]).toBe(Math.round(65535 * (expected - 0.6) / (23 - 0.6)));
      }
    },
  );

  it('retains the staged build figure, opens wide and tightens to the mapped lens on the last beat', () => {
    const map = demoMap(120, 128);
    const show = createShow('blank');
    show.fixtures = autoPatch([unit('ayrton-cobra-39'), fixture('strip', 'wings')]);
    const cues = stageMap(map, builtIn('prism'), initialDirection, ['truss', 'wings'], show.fixtures);
    directCommercialStage(cues, map.moments, show, initialDirection);
    fitGenerated(cues, inventory(show.fixtures));
    const build = cues[map.moments.findIndex((m) => m.scene === 'build')];
    const layer = build.layers.find((l) => l.target === 'truss' && l.choreography)!;
    expect(sampleChoreography(layer, 0).zoom).toBeGreaterThan(2);
    expect(sampleChoreography(layer, layer.choreography!.beats).zoom).toBeCloseTo(0.6);
    for (const l of build.layers.filter((l) => l.target === 'wings')) {
      expect(l.zoom).toBeUndefined();
      expect(l.strobe).toBeUndefined();
    }
  });

  it('does not force a razor lens onto mixed, fixed-accessory or uncalibrated targets', () => {
    const head = unit('ayrton-cobra-39');
    const fixed = unit('ayrton-cobra-39');
    fixed.accessory = { name: 'Wide lens', angle: 12, transmission: 0.8 };
    const strip = fixture('strip', 'center');
    const wash = unit('robe-spiider-27', 'wings');
    const layers = [lead(), lead({ mask: [head.id, wash.id] }), lead({ mask: [head.id, strip.id] })];
    const { show, direct } = rehearsal([head, fixed, strip, wash], layers);
    direct('build');
    expect(layers.map((l) => l.zoom)).toEqual([3, 3, 3]);
    for (const l of layers) l.zoom = 0.6;
    fitGenerated(show.cues, inventory(show.fixtures));
    expect(layers[0].zoom).toBe(2);
    expect(layers[1].zoom).toBeGreaterThan(2);
    expect(layers[2].zoom).toBe(2);
  });

  it('keeps operator optics and keyframes when fitting a recording to a replacement profile', () => {
    const layer = lead({
      zoom: 34, gobo: 'dots',
      choreography: { beats: 2, loop: true, keys: [
        { at: 0, ease: 'linear', zoom: 31 }, { at: 2, ease: 'linear', zoom: 3 },
      ] },
      program: { fields: { zoom: 'operator', gobo: 'operator' }, pinned: ['choreography'] },
    });
    const before = structuredClone(layer);
    const { show } = rehearsal([unit('ayrton-cobra-39')], [layer]);
    fitGenerated(show.cues, inventory(show.fixtures));
    expect(layer).toEqual(before);
  });

  it('preserves pinned values, explicit operator removals, locked cues and authored notes', () => {
    const show = createShow('festival_halo_holo');
    const protectedLead = lead({ tiltSpin: -0.35, program: {
      pinned: ['zoom', 'panSpin'], fields: { strobe: 'operator' },
    } });
    const cue = show.cues[0];
    cue.layers = [protectedLead];
    show.fixtures = [unit('ayrton-cobra-39')];
    delete cue.kinetic;
    delete cue.projection;
    delete cue.wallMix;
    delete cue.twilight;
    cue.program = { pinned: ['kinetic', 'wallMix'], fields: { projection: 'operator', twilight: 'operator' } };
    const before = structuredClone(cue);
    const moments = demoMap(120, 128).moments;
    for (const scene of ['build', 'finale']) {
      directCommercialStage([cue], [moments.find((m) => m.scene === scene)!], show);
      fitGenerated([cue], inventory(show.fixtures));
      expect(cue).toEqual(before);
    }
    cue.program = { pinned: ['notes', 'layers'] };
    directCommercialStage([cue], [moments[0]], show);
    expect(cue.kinetic).toBeDefined();
    expect(cue.notes).toBe(before.notes);
    const locked = { ...before, program: undefined, arc: { ...before.arc!, locked: true } };
    const snapshot = structuredClone(locked);
    directCommercialStage([locked], [moments[0]], show);
    fitGenerated([locked], inventory(show.fixtures));
    expect(locked).toEqual(snapshot);
  });
});
