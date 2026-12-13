import { describe, expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { editedColor, followsArcColor, keepLayerColor, visibleColors } from '../arcColor';
import { swatches } from '../arcGraph';
import { arcColors, neutralArc } from '../arcLook';
import { exportBundle, importBundle, parseBundle, productionZip, readBundle } from '../bundle';
import { ShowEngine, type Playback } from '../engine';
import { makeExecutor } from '../executorDesign';
import { auditionExecutor } from '../executorRuntime';
import { linkLayer, makeEntry } from '../library';
import { validateShow, type Layer, type Show } from '../model';
import { createShow, fixture, makeLayer } from '../presets';
import { createSetItem, emptySet, parseSet, serializeSet } from '../setlist';

vi.mock('../ui', () => ({ pad: vi.fn(), clock: vi.fn() }));

function stage(opts: Partial<Layer> = {}, strip = false) {
  const s = createShow('blank');
  const head = strip
    ? fixture('strip', 'center', 0.1, 0.9, 0.4, { ledCount: 120, rotation: 90 })
    : fixture('moving_head', 'truss');
  const layer = makeLayer({
    enabled: true,
    effect: 'solid',
    level: 1,
    signal: 'off',
    colors: ['#ff0000', '#0000ff', '#00ff00'],
    ...opts,
  });
  const cue = {
    ...s.cues[0],
    time: 0,
    layers: [layer],
    arc: { ...neutralArc(), palette: 'glacier' as const, locked: true },
  };
  const show: Show = { ...s, cues: [cue], fixtures: [head], master: 1, duration: 8, bpm: 120 };
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const render = (time = 0, other: Partial<Playback> = {}) => {
    const frame = engine.render({
      cue,
      show,
      time,
      mix: 1,
      blackout: false,
      audio: EMPTY_AUDIO_ANALYSIS,
      ...other,
    });
    return { rgb: [...frame.rgb.get(head.id)!], aim: { ...frame.aim.get(head.id) } };
  };
  return { layer, cue: show.cues[0], show, render };
}

describe('Independent layer colors under a Song arc palette', () => {
  it('protects explicit edits, including a change to black and subsequent palette changes', () => {
    const { cue, layer } = stage();
    delete cue.arc;
    editedColor(cue, layer);
    expect(layer).not.toHaveProperty('keepColor');
    cue.arc = neutralArc();
    editedColor(cue, layer);
    expect(layer).not.toHaveProperty('keepColor');
    keepLayerColor(cue, layer, true);
    cue.arc = { ...neutralArc(), palette: 'rainbow', locked: true };
    expect(followsArcColor(cue, layer)).toBe(false);
    keepLayerColor(cue, layer, false);
    expect(layer).not.toHaveProperty('keepColor');
    expect(followsArcColor(cue, layer)).toBe(true);
    layer.colors[0] = '#000000';
    editedColor(cue, layer);
    expect(layer.keepColor).toBe(true);
    layer.colors[0] = '#ef1122';
    cue.arc.palette = 'gold';
    expect(visibleColors(cue, layer)).toEqual(layer.colors);
    expect(cue.arc.locked).toBe(true);
  });

  it('keeps layer roles stable across mute and independent colors in the graph and render', () => {
    const { cue, layer, render } = stage({ name: 'Lead · Moon' }, true);
    const other = makeLayer({ name: 'Percussion', enabled: false });
    cue.layers.unshift(other);
    const [a, b, c] = arcColors('glacier')!;
    expect(visibleColors(cue, layer)).toEqual([b, c, a]);
    expect(visibleColors(cue, structuredClone(layer))).toEqual([b, c, a]);
    expect(swatches(cue)).toEqual([b, c, a]);
    const lit = render();
    keepLayerColor(cue, other, true);
    expect(render()).toEqual(lit);
    expect(swatches(cue)).toEqual([b, c, a]);
    keepLayerColor(cue, layer, true);
    expect(swatches(cue)).toEqual(Array(3).fill('#ff0000'));
    for (const palette of ['glacier', 'rainbow', 'source'] as const) {
      cue.arc!.palette = palette;
      expect(render().rgb).toEqual(Array(120).fill([255, 0, 0]).flat());
    }
    const visible = visibleColors(cue, layer);
    visible[0] = '#ff8800';
    expect(layer.colors[0]).toBe('#ff0000');
    keepLayerColor(cue, layer, false);
    cue.arc!.palette = 'rainbow';
    expect(swatches(cue)).toHaveLength(6);
    expect(render().rgb).not.toEqual(lit.rgb);
  });

  it('preserves dark swatches, black first-color rests and multiply masks', () => {
    const { cue, layer } = stage();
    layer.colors[0] = '#000000';
    for (const effect of ['solid', 'rainbow'] as const) {
      layer.effect = effect;
      expect(followsArcColor(cue, layer)).toBe(false);
      expect(swatches(cue)).toEqual(Array(3).fill('#000000'));
    }
    layer.effect = 'wash';
    expect(followsArcColor(cue, layer)).toBe(true);
    const [, b, c] = arcColors('glacier')!;
    expect(visibleColors(cue, layer)).toEqual(['#000000', b, c]);
    layer.blend = 'multiply';
    expect(followsArcColor(cue, layer)).toBe(false);
    expect(visibleColors(cue, layer)).toEqual(layer.colors);
    layer.blend = 'normal';
    layer.colors = ['#000000', '#000000', '#000000'];
    expect(followsArcColor(cue, layer)).toBe(false);
  });

  it('retains dimmer envelope, beam width, motion and blackout while bypassing color', () => {
    const { layer, cue, render } = stage({ movement: 'circle', travel: 0.8, zoom: 44, speed: 1 });
    Object.assign(cue.arc!, { level: 50, shape: 'rise', width: 45, motion: 42 });
    const beam = render(4);
    editedColor(cue, layer);
    expect(render(4).aim).toEqual(beam.aim);
    expect(render(4).rgb).toEqual([75, 0, 0]);
    expect(render(8).rgb).toEqual([128, 0, 0]);
    expect(render(8, { blackout: true }).rgb).toEqual([0, 0, 0]);
    expect(render(4).rgb).not.toEqual(beam.rgb);
    keepLayerColor(cue, layer, false);
    expect(render(4)).toEqual(beam);
  });

  it('separates concurrent layers on the same cue and incoming versus outgoing executor colors', () => {
    const { layer, cue, show, render } = stage();
    cue.arc!.level = 50;
    keepLayerColor(cue, layer, true);
    show.executors = [makeExecutor(1, [cue])];
    keepLayerColor(cue, layer, false);
    const current = render(0);
    const frame = auditionExecutor(show.executors[0], 120, 1);
    expect(render(0, { executors: [{ ...frame, blend: 'replace' }] }).rgb).toEqual([128, 0, 0]);
    expect(render(0, { previous: frame.cue, mix: 0 }).rgb).toEqual([128, 0, 0]);
    expect(render(0, { previous: frame.cue, mix: 1 })).toEqual(current);
    const other = makeLayer({
      effect: 'solid',
      level: 1,
      signal: 'off',
      colors: ['#00ff00', '#00ff00', '#00ff00'],
      blend: 'add',
      keepColor: true,
    });
    cue.layers.unshift(other);
    const mixed = render(0);
    expect(mixed.rgb[1]).toBe(128);
    expect(mixed.rgb[2]).toBeGreaterThan(0);
    expect(followsArcColor(cue, layer)).toBe(true);
  });

  it('keeps local and linked palette choices through archive, playback and set-list exchange', async () => {
    const { cue, layer, show } = stage();
    const entry = makeEntry(show, 'color', 'Solo', layer);
    show.library = [entry];
    linkLayer(layer, entry);
    keepLayerColor(cue, layer, true);
    show.executors = [makeExecutor(1, [cue])];
    const check = (s: Show) => {
      const expected = { keepColor: true, colors: layer.colors, links: layer.links };
      expect(s.cues[0].layers[0]).toMatchObject(expected);
      expect(s.executors![0].steps[0].layers[0]).toMatchObject(expected);
    };
    check(validateShow(JSON.parse(JSON.stringify(show))));
    check(parseSet(serializeSet({ ...emptySet(), items: [createSetItem(show)] })).items[0].show);
    check(importBundle(createShow('blank'), await readBundle(new Blob([productionZip(show)]))));
    const cues = parseBundle(exportBundle(show, 'cues'));
    if (cues.kind !== 'cues') throw Error('Missing cue bundle');
    expect(cues.cues[0].layers[0].keepColor).toBe(true);
    const playbacks = parseBundle(exportBundle(show, 'playbacks'));
    if (playbacks.kind !== 'playbacks') throw Error('Missing playback bundle');
    expect(playbacks.executors![0].steps[0].layers[0].keepColor).toBe(true);
  });

  it('validates optional booleans on shows, playbacks, and imported bundles', () => {
    const { layer, cue, show } = stage();
    show.executors = [makeExecutor(1, [cue])];
    layer.keepColor = false;
    expect(validateShow(show)).toBe(show);
    for (const value of [1, 0, 'false', 'keep', null, [], {}]) {
      const bundle = parseBundle(exportBundle(show, 'show'));
      if (bundle.kind !== 'show') throw Error('Missing show');
      Object.assign(bundle.cues[0].layers[0], { keepColor: value });
      expect(() => parseBundle(JSON.stringify(bundle))).toThrow();
      const malformed = structuredClone(show);
      Object.assign(malformed.executors![0].steps[0].layers[0], { keepColor: value });
      expect(() => validateShow(malformed)).toThrow();
      Object.assign(layer, { keepColor: value });
      expect(() => validateShow(show)).toThrow();
      delete layer.keepColor;
    }
  });
});
