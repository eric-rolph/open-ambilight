import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { neutralArc } from '../arcLook';
import { ShowEngine } from '../engine';
import { markStudy } from '../markStudy';
import { validateShow } from '../model';
import { createShow, fixture } from '../presets';
import { validVisual, type Visual } from '../referenceMetrics';
import {
  alternatives,
  compileStudy,
  frameTimes,
  makeStudy,
  paintReference,
  readStudy,
  saveStudy,
  styles,
  type Study,
} from '../referenceScore';
import { filmKey, filmLink, films, filmStudy, type Film } from '../referenceStudies';
import { createStackDemo } from '../stackRecipes';

function signal(override: Partial<Visual> = {}): Visual {
  return {
    colors: ['#3399ff', '#e32282', '#fbeba9'],
    zones: ['#ff0000', '#00ff00', '#0000ff'],
    level: 0.21,
    peak: 0.78,
    coverage: 0.24,
    width: 0.78,
    x: 0.38,
    y: 0.61,
    angle: 30,
    coherence: 0.52,
    grid: Array.from({ length: 24 }, (_, n) => [0.4, 0.4, 0.2, 0.2, 0.05, 0.05][n % 6]),
    ...override,
  };
}
function sample(genre: Study['genre'] = 'concert') {
  return makeStudy(
    [
      { time: 0, visual: signal(), cut: false },
      { time: 2, visual: signal({ x: 0.72 }), cut: false },
      { time: 4, visual: signal({ x: 0.5 }), cut: true },
    ],
    genre,
    'RGB banks',
    6,
    108.125,
  );
}

describe('Reference score transfer', () => {
  it('round-trips editable designs, locks, absolute reference times and measured colors independently', () => {
    const score = sample();
    score.frames[1].colors[0] = '#ffa011';
    score.frames[1].locked = true;
    score.frames[1].design.travel = 0.125;
    const loaded = readStudy(saveStudy(score));
    expect(loaded).toEqual(score);
    expect(loaded.frames.map((f) => f.source)).toEqual([108.125, 110.125, 112.125]);
    expect(loaded.frames[1].visual.colors[0]).toBe('#3399ff');
    expect(loaded.frames[1].colors[0]).toBe('#ffa011');
  });

  it('does not restore object URLs, media contents or extra control fields from an import', () => {
    const data = JSON.parse(saveStudy(sample()));
    data.study.url = 'blob:private';
    data.study.frames[0].media = 'unsafe';
    data.study.frames[0].design.channel = 42;
    const loaded = readStudy(JSON.stringify(data));
    expect(loaded).toEqual(sample());
    expect(saveStudy(loaded)).not.toContain('blob:');
  });

  it('rejects noncanonical schedules, unknown modes, malformed measurements and excessive controls', () => {
    const valid = saveStudy(sample());
    const reject = (mutate: (doc: any) => void) => {
      const doc = JSON.parse(valid);
      mutate(doc);
      expect(() => readStudy(JSON.stringify(doc))).toThrow();
    };
    reject((d) => (d.format = 'reference/2'));
    reject((d) => (d.study.frames = []));
    reject((d) => (d.study.length = 4));
    reject((d) => (d.study.frames[0].time = 0.012));
    reject((d) => (d.study.frames[1].time = 0.007));
    reject((d) => (d.study.frames[2].time = 1));
    reject((d) => (d.study.frames[1].locked = 1));
    reject((d) => (d.study.frames[1].cut = 'false'));
    reject((d) => (d.study.frames[1].source = -1));
    reject((d) => (d.study.frames[1].colors[0] = 'orange'));
    reject((d) => d.study.frames[1].visual.grid.pop());
    reject((d) => (d.study.frames[1].visual.extra = 1));
    for (const [field, bad] of Object.entries({
      style: 'constructor',
      gain: 2.1,
      travel: -0.01,
      fade: 11,
      zoom: 61,
      reason: '',
    }))
      reject((d) => (d.study.frames[1].design[field] = bad));
    expect(() => readStudy(valid.padEnd(150001))).toThrow();
  });

  it('keeps each published reference tied to the correct film, timestamp and shot designation', () => {
    expect(filmKey('__proto__')).toBe('cabin');
    for (const key of Object.keys(films) as Film[]) {
      const study = filmStudy(key);
      const restored = readStudy(saveStudy(study));
      expect(restored.frames).toEqual(study.frames);
      expect(study.frames[0].time).toBe(0);
      expect(study.frames.length).toBeGreaterThan(1);
      const isPlay = key === 'play';
      expect(study.genre).toBe(isPlay ? 'theatre' : 'concert');
      for (const frame of study.frames) {
        expect(validVisual(frame.visual)).toBe(true);
        expect(frame.source - study.frames[0].source).toBeCloseTo(frame.time, 3);
        const link = new URL(filmLink(key, frame.source));
        if (isPlay) expect(link.hash).toBe('#t=' + frame.source);
        else {
          expect(link.searchParams.get('v')).toBe(films[key].id);
          expect(link.searchParams.get('t')).toBe(Math.floor(frame.source) + 's');
        }
      }
      const rig = createShow(isPlay ? 'theatre' : 'amphitheatre');
      const out = compileStudy(rig, restored, { start: 0, length: study.length });
      expect(out.cues[0].id).toBe(rig.cues[0].id);
      for (const [i, f] of study.frames.entries()) {
        const cue = out.cues[i];
        expect(cue.name).toBe(f.label);
        expect(cue.notes).toContain(f.source.toFixed(3));
        expect(cue.time + cue.fade).toBeCloseTo(f.time, 4);
        if (i === 0 || isPlay) expect(cue.trigger).toBeUndefined();
        else expect(cue.trigger?.kind).toBe('time');
      }
    }
  });
});

describe('Compiling a reference into a show', () => {
  it('accepts exact ten-millisecond spacings after JSON transfer and placement', () => {
    const score = sample();
    score.frames[1].time = 0.29;
    score.frames[2].time = 0.3;
    for (const f of score.frames) f.design.fade = 0;
    const loaded = readStudy(saveStudy(score));
    const result = compileStudy(createShow(), loaded, { start: 3, length: score.length });
    expect(result.cues.slice(1, 4).map((c) => c.time)).toEqual([3, 3.29, 3.3]);
    expect(result.cues[3].trigger).toBeUndefined();
  });

  it('includes exactly fifty milliseconds in the automatic GO range despite binary rounding', () => {
    const score = sample();
    score.frames[1].time = 1.1;
    score.frames[2].time = 1.15;
    for (const f of score.frames) f.design.fade = 0;
    const result = compileStudy(createShow(), score, { start: 0, length: score.length });
    expect(result.cues[2].trigger).toEqual({ kind: 'time', value: 0.05 });
  });

  it('aligns the end of the fade to the scaled shot and times automatic GO from the previous GO', () => {
    const score = sample(),
      s = createShow();
    const place = { start: 15, length: 9 };
    score.frames[0].design.fade = 4;
    score.frames[1].design.fade = 1.25;
    score.frames[2].design.fade = 9;
    expect(frameTimes(score, place)).toEqual([
      { at: 15, go: 15, fade: 0 },
      { at: 18, go: 16.75, fade: 1.25 },
      { at: 21, go: 18.025, fade: 2.975 },
    ]);
    const before = structuredClone(s);
    const result = compileStudy(s, score, place);
    expect(s).toEqual(before);
    expect(result.cues[0]).toEqual(s.cues[0]);
    expect(result.cues[1].id).toBe(s.cues[1].id);
    expect(result.cues[2].trigger).toEqual({ kind: 'time', value: 1.75 });
    expect(result.cues[3].trigger).toEqual({ kind: 'time', value: 1.275 });
    expect(result.cues[3].notes).toMatch(/camera/i);
    expect(result.cues[4]).toMatchObject({
      time: 24,
      fade: 0,
      layers: s.cues[1].layers,
      focus: s.cues[1].focus,
    });
    expect(result.cues[4].trigger).toBeUndefined();
    expect(result.cues.slice(5)).toEqual(s.cues.slice(2));
    expect(result.fixtures).toEqual(s.fixtures);
  });

  it('resumes the previous cue without tying future edits to the original', () => {
    const s = createShow();
    const show = compileStudy(s, sample(), { start: 2, length: 5 });
    const restored = show.cues.find((c) => c.time === 7)!;
    expect(restored.id).not.toBe(show.cues[0].id);
    expect(restored.layers).toEqual(show.cues[0].layers);
    expect(restored.focus).not.toBe(show.cues[0].focus);
    restored.layers[0].colors[0] = '#010101';
    expect(show.cues[0].layers[0].colors[0]).not.toBe('#010101');
  });

  it('keeps the boundary cue intact and never places a restore at the show end', () => {
    const s = createShow(),
      score = sample('theatre');
    s.cues[1].trigger = { kind: 'beats', value: 3 };
    const partial = compileStudy(s, score, { start: 0, length: 15 });
    expect(partial.cues.slice(3)).toEqual(s.cues.slice(1));
    expect(partial.cues.slice(0, 3).every((c) => !c.trigger)).toBe(true);
    const full = compileStudy(s, score, { start: 0, length: s.duration });
    expect(full.cues).toHaveLength(3);
    expect(full.cues.every((c) => c.time < s.duration)).toBe(true);
  });

  it('rejects locked Song arc cues inside the replaced passage and guards external mark references', () => {
    const s = markStudy(createStackDemo());
    const score = sample();
    s.cues[1].arc = { ...neutralArc(), locked: true };
    expect(() => compileStudy(s, score, { start: 2, length: 4 })).toThrow(/locked/i);
    const from = s.cues[2];
    expect(Object.values(s.cues[3].marks!).some((m) => m.from === from.id)).toBe(true);
    expect(() => compileStudy(s, score, { start: 6, length: 4 })).toThrow(/mark/i);
    const ok = compileStudy(s, score, { start: from.time, length: 3 });
    expect(ok.cues.find((c) => c.time === from.time)?.id).toBe(from.id);
    expect(ok.cues.find((c) => c.id === s.cues[3].id)?.marks).toEqual(s.cues[3].marks);
    expect(ok.cues[1].arc?.locked).toBe(true);
  });

  it('rejects impossible placements, excessive cue density and overflowing the show cue limit', () => {
    const s = createShow(),
      score = sample();
    for (const [start, length] of [
      [-1, 4],
      [0, 0],
      [100, 21],
      [NaN, 2],
      [0, Infinity],
    ])
      expect(() => compileStudy(s, score, { start, length })).toThrow();
    const tight = structuredClone(score);
    tight.frames[1].time = 0.02;
    expect(() => compileStudy(s, tight, { start: 0, length: 0.1 })).toThrow();
    s.cues = Array.from({ length: 512 }, (_, i) => ({ ...s.cues[0], id: 'cue' + i, time: i / 10 }));
    validateShow(s);
    expect(() => compileStudy(s, score, { start: 60, length: 6 })).toThrow(/512/);
  });
});

describe('Fixture coverage and preview refinement', () => {
  it('respects measured left, center and right colors until an operator substitutes a palette', () => {
    const s = createShow('blank');
    s.fixtures = [0.1, 0.5, 0.9].map((x) => fixture('moving_head', 'truss', x));
    const frame = sample().frames[0];
    frame.design.style = 'cross';
    const measured = paintReference(s, frame, 'concert').layers;
    expect(measured.map((l) => l.colors[0])).toEqual(frame.visual.zones);
    expect(measured[0].level).toBeGreaterThan(measured[1].level);
    expect(measured[1].level).toBeGreaterThan(measured[2].level);
    frame.colors = ['#ff0088', '#ffcc00', '#1199ff'];
    const edited = paintReference(s, frame, 'concert').layers;
    expect(edited.map((l) => l.colors[0])).toEqual(frame.colors);
    expect(edited.map((l) => l.level)).toEqual(measured.map((l) => l.level));
  });

  it('renders an audience canopy while keeping the output axes on the programmed focus', () => {
    const base = createShow('blank');
    const head = fixture('moving_head', 'truss', 0.32, 0.09, 0.5, { pan: 17, tilt: 12 });
    base.fixtures = [head];
    const score = sample();
    Object.assign(score.frames[0].design, { style: 'canopy', travel: 0.7 });
    const show = compileStudy(base, score, { start: 0, length: score.length });
    const engine = new ShowEngine();
    engine.prepare(show.fixtures);
    const frame = engine.render({
      show,
      cue: show.cues[0],
      time: 0.5,
      mix: 1,
      audio: EMPTY_AUDIO_ANALYSIS,
      blackout: false,
    });
    expect(frame.rgb.get(head.id)?.some(Boolean)).toBe(true);
    const target = { pan: head.pan, tilt: head.tilt };
    expect(engine.outputAim.get(head.id)).toMatchObject(target);
    expect(frame.aim.get(head.id)).not.toMatchObject(target);
  });

  it('keeps movement in mixed banks regardless of whether a strip or moving head is patched first', () => {
    const show = createShow('blank');
    const head = fixture('moving_head', 'truss', 0.49);
    const ribbon = fixture('strip', 'truss', 0.51);
    const frame = sample().frames[0];
    frame.design.style = 'cross';
    for (const order of [
      [head, ribbon],
      [ribbon, head],
    ]) {
      show.fixtures = order;
      const { layers } = paintReference(show, frame, 'concert');
      const motor = layers.find((l) => l.mask?.includes(head.id));
      expect(motor?.movement).toBe('cross');
      expect(motor?.zoom).toBe(frame.design.zoom);
    }
  });

  it('covers each enabled fixture exactly once at festival scale for every movement choice', () => {
    const s = createShow('amphitheatre');
    expect(s.fixtures).toHaveLength(400);
    s.fixtures[2].enabled = false;
    const expected = s.fixtures
      .filter((f) => f.enabled)
      .map((f) => f.id)
      .sort();
    const frame = sample().frames[0];
    for (const style of Object.keys(styles) as (keyof typeof styles)[]) {
      frame.design.style = style;
      const { layers, focus } = paintReference(s, frame, 'concert');
      expect(layers.flatMap((l) => l.mask!).sort()).toEqual(expected);
      expect(layers.every((l) => l.signal === 'off' && l.amount === 0)).toBe(true);
      expect(layers.length).toBeLessThanOrEqual(24);
      if (style === 'blackout') expect(layers.every((l) => l.level === 0)).toBe(true);
      if (style === 'special') expect(Object.keys(focus)).toHaveLength(2);
      if (style === 'canopy') expect(layers.some((l) => l.movement === 'canopy')).toBe(true);
      validateShow({ ...s, cues: [{ ...s.cues[0], layers, focus }] });
    }
    s.fixtures.forEach((f) => (f.enabled = false));
    expect(() => paintReference(s, frame, 'concert')).toThrow(/enable/i);
  });

  it('separates theatre key light from the colored field and respects silhouette composition', () => {
    const s = createShow('theatre');
    const frame = sample('theatre').frames[0];
    frame.design.style = 'special';
    const shot = paintReference(s, frame, 'theatre');
    const keys = shot.layers.filter((l) => l.effect === 'solid');
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.flatMap((l) => l.mask!).sort()).toEqual(Object.keys(shot.focus).sort());
    expect(keys.every((l) => l.colors.every((c) => c === '#ffe0b9') && l.movement === 'hold')).toBe(true);
    frame.design.style = 'silhouette';
    const other = paintReference(s, frame, 'theatre');
    expect(Object.keys(other.focus)).toHaveLength(0);
    expect(other.layers.some((l) => l.effect === 'solid')).toBe(false);
  });

  it('uses one three-color layer for a 120-pixel ribbon without inventing a motor', () => {
    const s = createShow('strip120');
    const score = sample();
    score.frames[0].design.style = 'wave';
    const show = compileStudy(s, score, { start: 0, length: score.length });
    expect(show.fixtures).toHaveLength(1);
    expect(show.fixtures[0].ledCount).toBe(120);
    expect(show.cues[0].layers).toHaveLength(1);
    const layer = show.cues[0].layers[0];
    expect(layer.mask).toEqual([s.fixtures[0].id]);
    expect(layer.colors).toEqual(score.frames[0].colors);
    expect(layer.movement).toBeUndefined();
    expect(layer.zoom).toBeUndefined();
    expect(layer.effect).toBe('sweep');
    expect(show.cues[0].focus).toEqual({});
  });

  it('keeps gain and zoom proposals unique and bounded while respecting user locks and intentional darkness', () => {
    const f = sample().frames[0];
    expect(alternatives(f, f.visual)).toEqual([]);
    const actual = signal({ level: 0.009, coverage: 0.01, peak: 0.09 });
    const before = structuredClone(f);
    const suggestions = alternatives(f, actual);
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions.length).toBeLessThanOrEqual(5);
    expect(new Set(suggestions.map((d) => [d.gain, d.zoom].join(','))).size).toBe(suggestions.length);
    expect(suggestions.some((d) => d.gain > f.design.gain)).toBe(true);
    for (const d of suggestions) {
      expect(d).toMatchObject({
        style: f.design.style,
        travel: f.design.travel,
        fade: f.design.fade,
        reason: f.design.reason,
      });
      expect(d.gain).toBeGreaterThanOrEqual(0);
      expect(d.gain).toBeLessThanOrEqual(2);
      expect(d.zoom).toBeGreaterThanOrEqual(2);
      expect(d.zoom).toBeLessThanOrEqual(60);
    }
    expect(f).toEqual(before);
    f.locked = true;
    expect(alternatives(f, actual)).toEqual([]);
    f.locked = false;
    f.design.style = 'blackout';
    expect(alternatives(f, actual)).toEqual([]);
  });
});

describe('Editable transitions from the reference', () => {
  it('lands on the sample with the same shaped timing in the real show and the saved score', () => {
    const study = sample(),
      place = { start: 0, length: 6 };
    const shape = { curve: 'smooth' as const, wave: 'edges' as const, stagger: 0.61 };
    study.frames[1].shape = shape;
    study.frames[1].design.fade = 1.3;
    study.frames[0].shape = shape;
    const restored = readStudy(saveStudy(study));
    expect(restored.frames[1].shape).toEqual(shape);
    const show = compileStudy(createShow('strip120'), restored, place);
    const q = show.cues[1];
    expect(show.cues[0].transition).toBeUndefined();
    expect(q.time + q.fade).toBeCloseTo(2);
    expect(q.transition).toMatchObject({
      order: 'edges',
      stagger: 0.61,
      up: { start: 0, end: 1, ease: 'smooth' },
      color: { ease: 'smooth' },
      position: { ease: 'smooth' },
    });
    expect(show.cues[2].transition).toBeUndefined();
  });
  it('rejects malformed motion plans and keeps linear cues compatible', () => {
    const study = sample();
    study.frames[1].shape = { curve: 'linear', wave: 'together', stagger: 0.4 };
    expect(
      compileStudy(createShow('theatre'), study, { start: 0, length: 6 }).cues[1].transition,
    ).toBeUndefined();
    for (const bad of [
      { curve: 'constructor' },
      { wave: 'toString' },
      { stagger: 1 },
      { wave: ['left'] },
      { curve: 'elastic' },
    ]) {
      const d = JSON.parse(saveStudy(study));
      Object.assign(d.study.frames[1].shape, bad);
      expect(() => readStudy(JSON.stringify(d))).toThrow();
    }
  });
});
