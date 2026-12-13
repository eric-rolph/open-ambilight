import { describe, it, expect } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import {
  arcColors,
  arcLevel,
  arcPalettes,
  arcShapes,
  neutralArc,
  validateArc,
  type ArcLook,
  type ArcShape,
  type ArcPalette,
} from '../arcLook';
import { ShowEngine, type Playback } from '../engine';
import { validateShow, type Show, type Layer, type Cue } from '../model';
import { fixture, makeLayer, createShow } from '../presets';
import { linkLayer, makeEntry } from '../library';
import { makeExecutor } from '../executorDesign';
import { auditionExecutor } from '../executorRuntime';
import { exportBundle, parseBundle } from '../bundleData';
import { emptySet, createSetItem, parseSet, serializeSet } from '../setlist';
import { touringModes, zoomRange } from '../touring';

const arc = (opts: Partial<ArcLook> = {}): ArcLook => ({ ...neutralArc(), ...opts });
const solid = (hex: string, opts: Partial<Layer> = {}) =>
  makeLayer({ effect: 'solid', level: 1, signal: 'off', colors: [hex, hex, hex], ...opts });
const look = (hex = '#ff0000', time = 0, opts: Partial<Cue> = {}): Cue => ({
  id: 'look' + time,
  name: 'Test',
  notes: '',
  time,
  fade: 0,
  layers: [solid(hex)],
  focus: {},
  ...opts,
});
function stage(cues: Cue[], fixtures = [fixture('spot', 'center')]) {
  const show: Show = { ...createShow('blank'), cues, fixtures, bpm: 120, duration: 8, master: 1 };
  const engine = new ShowEngine();
  engine.prepare(fixtures);
  const render = (cue: Cue, time: number, options: Partial<Playback> = {}) =>
    engine.render({
      cue,
      show,
      time,
      blackout: false,
      mix: 1,
      audio: EMPTY_AUDIO_ANALYSIS,
      ...options,
    });
  const rgb = (...args: Parameters<typeof render>) => [...render(...args).rgb.get(fixtures[0].id)!];
  const motor = (...args: Parameters<typeof render>) => {
    render(...args);
    return { ...engine.outputAim.get(fixtures[0].id)! };
  };
  return { show, engine, render, rgb, motor };
}

describe('Song arc files', () => {
  it('rejects incomplete, unsafe and unrecognized settings without invoking getters', () => {
    const getter = Object.defineProperty(arc(), 'level', {
      get() {
        throw Error('getter ran');
      },
      enumerable: true,
    });
    for (const bad of [
      null,
      {},
      [],
      getter,
      { ...arc(), extra: 1 },
      arc({ motion: 101 }),
      arc({ width: -1 }),
      arc({ level: 0.1 }),
      arc({ level: NaN }),
      { ...arc(), shape: 'constructor' },
      { ...arc(), locked: 1 },
      { ...arc(), palette: '__proto__' },
      arc({ reason: '' }),
      arc({ reason: ' leading' }),
      arc({ reason: 'a\nb' }),
      arc({ reason: 'x'.repeat(161) }),
    ])
      expect(() => validateArc(bad)).toThrow(/arc/i);
    expect(() => validateArc(arc({ width: 0, locked: false, reason: 'x'.repeat(160) }))).not.toThrow();
  });
  it('retains authored cue colors, library links and executor snapshots in portable shows and set lists', () => {
    const cue = look(),
      { show, render } = stage([cue]);
    const edit = arc({
      level: 61,
      motion: 28,
      width: 83,
      shape: 'swell',
      palette: 'prism',
      locked: true,
      reason: 'Open on the vocal harmony',
    });
    cue.arc = edit;
    const entry = makeEntry(show, 'color', 'Main wash', cue.layers[0]);
    show.library = [entry];
    linkLayer(cue.layers[0], entry);
    show.executors = [makeExecutor(1, [cue])];
    const original = structuredClone(show);
    render(cue, 1);
    expect(show).toEqual(original);
    expect(validateShow(JSON.parse(JSON.stringify(show))).cues[0].arc).toEqual(edit);
    const set = serializeSet({ ...emptySet(), items: [createSetItem(show)] });
    expect(parseSet(set).items[0].show).toEqual(original);
    for (const kind of ['cues', 'show', 'playbacks'] as const) {
      const bundle = parseBundle(exportBundle(show, kind));
      if (bundle.kind === 'cues' || bundle.kind === 'show') expect(bundle.cues[0].arc).toEqual(edit);
      if (bundle.kind === 'playbacks' || bundle.kind === 'show') {
        const step = bundle.executors![0].steps[0];
        expect(step.arc).toEqual(edit);
        step.arc!.motion = 123;
        expect(() => parseBundle(JSON.stringify(bundle))).toThrow(/arc/i);
      }
    }
    cue.arc!.width = -1;
    expect(() => validateShow(show)).toThrow(/arc/i);
    expect(() => createSetItem(show)).toThrow(/arc/i);
  });
});

describe('Song arc clock', () => {
  it('keeps each shape within the programmed level and holds the endpoint', () => {
    for (const shape of Object.keys(arcShapes) as ArcShape[]) {
      const a = arc({ level: 65, shape });
      for (const length of [0.125, 2, 23.5, 256]) {
        const points = Array.from({ length: 301 }, (_, i) => arcLevel(a, (length * i) / 300, length));
        expect(Math.min(...points)).toBeGreaterThanOrEqual(0);
        expect(Math.max(...points)).toBeLessThanOrEqual(0.65);
        expect(arcLevel(a, -1, length)).toBe(points[0]);
        expect(arcLevel(a, length + 100, length)).toBe(points.at(-1));
      }
    }
    expect(arcLevel(arc({ shape: 'rise' }), 4, 8)).toBeCloseTo(0.59);
    expect(arcLevel(arc({ shape: 'fall' }), 4, 8)).toBeCloseTo(0.59);
    expect(arcLevel(arc({ shape: 'swell' }), 4, 8)).toBe(1);
    expect(arcLevel(arc({ shape: 'breathe' }), 2, 32)).toBe(1);
  });
  it('punctuates the downbeat and sustains a long drop after the rebound', () => {
    const hit = arc({ shape: 'strike' }),
      echo = arc({ shape: 'echo' });
    expect(arcLevel(hit, 0, 64)).toBe(1);
    expect(arcLevel(hit, 0.36, 64)).toBeCloseTo(0.55);
    expect(arcLevel(hit, 2, 64)).toBeCloseTo(0.86);
    expect(arcLevel(hit, 62, 64)).toBeCloseTo(0.86);
    expect(arcLevel(echo, 0, 64)).toBe(1);
    expect(arcLevel(echo, 1, 64)).toBeGreaterThan(arcLevel(echo, 3, 64));
    expect(arcLevel(echo, 54.5, 64)).toBeGreaterThan(0.54);
  });
  it('uses local age, next cue start, song tail and rehearsal tempo independently', () => {
    const a = look('#ff0000', 0, { arc: arc({ shape: 'rise' }) }),
      b = look('#0000ff', 2, { arc: arc({ shape: 'fall' }) });
    const { rgb } = stage([a, b]);
    expect(rgb(a, 111, { cueAge: 1 })).toEqual([150, 0, 0]);
    expect(rgb(b, 5)).toEqual([0, 0, 150]);
    expect(rgb(b, 59, { cueAge: 0 })).toEqual([0, 0, 255]);
    expect(rgb(b, 30)).toEqual([0, 0, 46]);
    b.arc = arc({ shape: 'breathe' });
    expect(rgb(b, 3, { choreographyBpm: 60 })).toEqual([0, 0, 194]);
    expect(rgb(b, 3)).toEqual([0, 0, 255]);
  });
});

describe('Song arc color and position', () => {
  it('is pixel-identical to old looks when neutral, even if locked with a reason', () => {
    for (const template of ['amphitheatre', 'strip120']) {
      const source = createShow(template),
        cue = source.cues[0];
      const { render } = stage([cue], source.fixtures);
      const before = structuredClone(render(cue, 1));
      cue.arc = arc({ locked: true, reason: 'Keep this phrase' });
      expect(render(cue, 1)).toEqual(before);
      cue.arc = arc({ palette: 'prism', motion: 30, width: 60 });
      const edited = render(cue, 1);
      expect([...edited.rgb].some(([id, x]) => x.some((v, i) => v !== before.rgb.get(id)![i]))).toBe(true);
      expect(edited.rgb.size).toBe(template === 'strip120' ? 1 : 400);
      delete cue.arc;
      expect(render(cue, 1)).toEqual(before);
    }
  });
  it('preserves dark rests and mask layers, and keeps color roles stable when unrelated layers mute', () => {
    const cue = look('#000000', 0, { arc: arc({ palette: 'rainbow' }) });
    const { rgb } = stage([cue], [fixture('strip', 'center')]);
    cue.layers[0].colors[1] = '#ffffff';
    expect(rgb(cue, 0).every((x) => !x)).toBe(true);
    cue.arc!.palette = 'ember';
    cue.layers = [solid('#aa0000', { target: 'truss' }), solid('#ffffff')];
    const bright = rgb(cue, 0);
    cue.layers[0].enabled = false;
    expect(rgb(cue, 0)).toEqual(bright);
    cue.layers[0] = solid('#ffffff', { blend: 'multiply' });
    expect(rgb(cue, 0)).toEqual(bright);
    cue.layers[0] = solid('#000000', { blend: 'multiply' });
    expect(rgb(cue, 0).every((x) => !x)).toBe(true);
  });
  it('paints a full 120 pixel spectrum and gives every palette a distinct image', () => {
    const cue = look(),
      strip = fixture('strip', 'center', 0.15, 0.2, 0.5, { ledCount: 120, rotation: 90 });
    const { rgb } = stage([cue], [strip]);
    const images = new Set<string>();
    for (const palette of Object.keys(arcPalettes) as ArcPalette[]) {
      cue.arc = arc({ palette });
      const x = rgb(cue, 0);
      images.add(x.join());
      if (palette === 'source') expect(arcColors(palette)).toBeUndefined();
      else {
        const swatches = arcColors(palette)!;
        expect(new Set(swatches).size).toBe(3);
        swatches[0] = '#000000';
        expect(arcColors(palette)![0]).not.toBe('#000000');
        expect(
          new Set(Array.from({ length: 120 }, (_, i) => x.slice(i * 3, i * 3 + 3).join())).size,
        ).toBeGreaterThan(100);
      }
      if (palette === 'rainbow') {
        for (const k of [0, 1, 2]) expect(Math.max(...x.filter((_, i) => i % 3 === k))).toBeGreaterThan(240);
      }
    }
    expect(images.size).toBe(Object.keys(arcPalettes).length);
  });
  it('uses a centered strip aperture, including tiny bars and the 250k pixel compressed path', () => {
    const cue = look('#ffffff', 0, { arc: arc({ width: 16, level: 50 }) });
    for (const n of [4, 120, 250000]) {
      const strip = fixture('strip', 'center', 0.1, 0.8, 0.5, { ledCount: n, rotation: 90 });
      const { render } = stage([cue], [strip]);
      const x = render(cue, 0).rgb.get(strip.id)!;
      expect(x[0]).toBe(0);
      expect(x.at(-1)).toBe(0);
      expect(x[(n / 2) * 3]).toBe(128);
      expect(x[(n / 2 - 1) * 3]).toBe(128);
    }
  });

  it('retimes programmed movement without retiming dimmer keys or changing motor travel limits', () => {
    const f = fixture('moving_head', 'truss', 0.22, 0.03, 0.8, { pan: 6, tilt: 18 });
    const l = solid('#ff0000', {
      speed: 1,
      movement: 'circle',
      travel: 0.7,
      zoom: 44,
      choreography: {
        loop: true,
        beats: 4,
        keys: [
          { at: 0, ease: 'linear', level: 1, travel: 0.6 },
          { at: 4, ease: 'linear', level: 0, travel: 1 },
        ],
      },
    });
    const cue = look('#ff0000', 0, { layers: [l] });
    const { motor, rgb, render } = stage([cue], [f]);
    const ref = motor(cue, 0.5);
    cue.arc = arc({ motion: 50 });
    const half = motor(cue, 1);
    expect(half.pan).toBeCloseTo(f.pan + (ref.pan - f.pan) / 2);
    expect(half.tilt).toBeCloseTo(f.tilt + (ref.tilt - f.tilt) / 2);
    cue.arc = arc({ motion: 0 });
    expect(motor(cue, 1)).toMatchObject({ pan: 6, tilt: 18, zoom: 44 });
    expect(motor(cue, 6.5)).toEqual(motor(cue, 0));
    expect(rgb(cue, 0)).toEqual([255, 0, 0]);
    expect(rgb(cue, 1)).toEqual([128, 0, 0]);
    f.personality = touringModes().find((x) => x.panRange >= 360)!;
    cue.arc = arc({ width: 0, motion: 0 });
    const low = Math.min(...zoomRange(f.personality));
    expect(motor(cue, 1)).toMatchObject({ pan: 6, tilt: 18, zoom: low });
    expect(render(cue, 1).aim.get(f.id)).toMatchObject({ pan: 6, tilt: 18, zoom: low });
    cue.focus[f.id] = { pan: -22, tilt: 16 };
    expect(motor(cue, 1)).toMatchObject({ pan: -22, tilt: 16 });
  });
  it('does not grant movement to a held or masked fixture and leaves a blackout black', () => {
    const f = fixture('moving_head', 'truss', 0.2, 0.2, 0.8, { pan: -12, tilt: 17, zoom: 20 });
    const off = fixture('moving_head', 'truss', 0.4, 0.2, 0.8, { enabled: false });
    const l = solid('#ff0000', { movement: 'hold' });
    const cue = look('#ff0000', 0, { layers: [l], arc: arc({ width: 50, palette: 'rainbow', motion: 80 }) });
    const { motor, render, rgb } = stage([cue], [f, off]);
    expect(motor(cue, 0)).toMatchObject({ pan: -12, tilt: 17, zoom: 11 });
    expect([...render(cue, 1).rgb.get(off.id)!]).toEqual([0, 0, 0]);
    expect(rgb(cue, 1, { blackout: true })).toEqual([0, 0, 0]);
    l.mask = [off.id];
    expect(rgb(cue, 1)).toEqual([0, 0, 0]);
    expect(motor(cue, 1)).toMatchObject({ pan: -12, tilt: 17, zoom: 20 });
  });
  it('freezes traveling strip effects at motion zero while shape still follows the beat', () => {
    const cue = look('#ffffff', 0, {
      layers: [solid('#ff0000', { effect: 'pixels' })],
      arc: arc({ motion: 0, palette: 'rainbow' }),
    });
    const { rgb } = stage([cue], [fixture('strip', 'center')]);
    expect(rgb(cue, 0)).toEqual(rgb(cue, 1));
    cue.arc!.shape = 'swell';
    expect(rgb(cue, 0)).not.toEqual(rgb(cue, 4));
  });
});

describe('Song arc buses', () => {
  it('scales the complete layer composite, combines with cue balance and honors transition holds', () => {
    const a = look('#ff0000', 0, { arc: arc({ level: 50 }) });
    const b = look('#0000ff', 2, {
      arc: arc({ level: 30 }),
      balance: { all: { gain: 2, hue: 0, saturation: 1 } },
    });
    b.layers.push(solid('#00ff00'));
    const { rgb } = stage([a, b]);
    expect(rgb(b, 2)).toEqual([0, 0, 153]);
    expect(rgb(b, 2, { previous: a, mix: 0.5 })).toEqual([64, 0, 77]);
    b.transition = { color: { start: 0, end: 1, ease: 'hold' }, up: { start: 0, end: 1, ease: 'hold' } };
    expect(rgb(b, 2, { previous: a, mix: 0.9 })).toEqual([128, 0, 0]);
    b.arc!.level = 0;
    expect(rgb(b, 2)).toEqual([0, 0, 0]);
  });
  it('samples independent shape clocks for concurrent playbacks and a fading step', () => {
    const main = look('#ff0000', 0, { arc: arc({ level: 20 }) });
    const { rgb, show } = stage([main]);
    const a = makeExecutor(1, [look('#00ff00', 0, { arc: arc({ shape: 'rise' }) })]);
    const b = makeExecutor(2, [look('#0000ff', 0, { arc: arc({ shape: 'fall' }) })]);
    show.executors = [a, b];
    a.beat = 8;
    b.beat = 4;
    a.blend = b.blend = 'add';
    const x = auditionExecutor(a, 120, 2),
      y = auditionExecutor(b, 120, 3);
    expect(rgb(main, 5, { executors: [x, y] })).toEqual([51, 150, 46]);
    const step = { ...y, blend: 'replace' as const, previous: x.cue, previousAge: 2, mix: 0.5 };
    expect(rgb(main, 5, { executors: [step] })).toEqual([0, 75, 23]);
    y.cue.transition = {
      color: { start: 0, end: 1, ease: 'hold' },
      down: { start: 0, end: 1, ease: 'hold' },
    };
    expect(rgb(main, 5, { executors: [step] })).toEqual([0, 150, 0]);
  });
});
