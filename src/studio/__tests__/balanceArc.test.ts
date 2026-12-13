import { describe, expect, it } from 'vitest';
import { neutralGrade } from '../balance';
import {
  anchors,
  arcContext,
  arcs,
  railTints,
  sceneOrder,
  scoreArc,
  tint,
  type ArcPalette,
} from '../balanceArc';
import { contributingLayers, measureLook } from '../balanceMeter';
import { balancePlan } from '../balancePlan';
import { makeExecutor } from '../executorDesign';
import { hue } from '../harmony';
import { validateShow, type Layer } from '../model';
import { createShow, fixture, makeLayer } from '../presets';
import { createStackDemo } from '../stackRecipes';

const first = { cue: 0 };
function solid(color = '#ff0000', props: Partial<Layer> = {}) {
  return makeLayer({
    effect: 'solid',
    level: 1,
    signal: 'off',
    colors: [color, '#ffff00', '#ff00ff'],
    ...props,
  });
}
function sequence(...names: string[]) {
  const s = createShow('blank');
  s.master = 1;
  s.duration = names.length;
  s.fixtures = [
    fixture('strip', 'rim', 0.5, 0.5, 0.5, { id: 'one' }),
    fixture('strip', 'rim', 0.5, 0.5, 0.5, { id: 'two' }),
    fixture('spot', 'truss', 0.5, 0.5, 0.5, { id: 'key' }),
  ];
  s.cues = names.map((name, i) => ({
    id: 'cue-' + i,
    name,
    time: i,
    notes: '',
    fade: 0,
    focus: {},
    layers: [solid()],
  }));
  return validateShow(s);
}

describe('musical color arcs', () => {
  it('accepts all eight custom section anchors as editable grades, preserving the original palettes', () => {
    expect(sceneOrder).toEqual([
      'intro',
      'groove',
      'build',
      'suspense',
      'drop',
      'breakdown',
      'finale',
      'outro',
    ]);
    const s = sequence(...sceneOrder);
    const custom: ArcPalette = { ...anchors.polar, intro: 359, drop: 0, finale: 123 };
    const { show, steps } = scoreArc(s, first, 'strip', 0, 7, custom, 1);
    expect(steps.map((step) => Math.round(hue(step.color)))).toEqual(sceneOrder.map((name) => custom[name]));
    expect(anchors.polar.intro).toBe(222);
    expect(
      balancePlan(
        s,
        steps.map((step) => step.line),
        0,
      ),
    ).toEqual(show);
    for (const key of Object.keys(arcs)) {
      expect(scoreArc(s, first, 'strip', 0, 7, anchors[key], 0.85)).toEqual(
        scoreArc(s, first, 'strip', 0, 7, key, 0.85),
      );
    }
  });

  it('rejects incomplete, noninteger, out-of-range and unexpected custom palette fields', () => {
    const s = sequence('Build');
    const custom = { ...anchors.prism };
    const accessor = Object.defineProperty({ ...custom }, 'drop', {
      get() {
        throw Error('Getter called');
      },
    });
    for (const bad of [
      null,
      [1],
      { intro: 23 },
      { ...custom, extra: 2 },
      { ...custom, drop: -1 },
      { ...custom, finale: 360 },
      { ...custom, drop: NaN },
      { ...custom, intro: 8.5 },
      { ...custom, groove: '23' },
      accessor,
    ]) {
      expect(() => scoreArc(s, first, 'strip', 0, 0, bad as ArcPalette, 1)).toThrow(/eight sections/);
    }
  });

  it('shares only ordered aggregate hues, counts and rounded tempo for the selected range and zone', () => {
    const s = sequence('Opening', 'Private intro', 'Private intro', 'Opening', 'Build', 'Client', 'Outro');
    s.name = 'Private project';
    s.bpm = 127.6;
    s.cues[1].layers = [solid('#ff0033')];
    s.cues[2].layers = [solid('#ff3300')];
    s.cues[3].layers = [solid('#ffffff')];
    s.cues[4].layers = [solid('#000000')];
    s.cues[5].notes = 'Drop · Private artist';
    s.cues[5].balance = { strip: { ...neutralGrade, hue: -120 } };
    const text = arcContext(s, first, 'strip', 1, 5);
    expect(text).toBe(
      'Color arc v1\n' +
        JSON.stringify({
          zone: 'strip',
          bpm: 128,
          chapters: [
            { scene: 'intro', count: 3, tint: 0 },
            { scene: 'groove', count: 0, tint: null },
            { scene: 'build', count: 1, tint: null },
            { scene: 'suspense', count: 0, tint: null },
            { scene: 'drop', count: 1, tint: 240 },
            { scene: 'breakdown', count: 0, tint: null },
            { scene: 'finale', count: 0, tint: null },
            { scene: 'outro', count: 0, tint: null },
          ],
        }),
    );
    expect(() => arcContext(s, first, 'strip', 0, 7)).toThrow(/range/);
  });

  it('summarizes playback steps independently and does not report a false hue for opposite colors', () => {
    const s = sequence('Drop', 'Drop', 'Breakdown');
    s.executors = [makeExecutor(41, s.cues)];
    s.executors[0].steps[1].layers = [solid('#00ffff')];
    s.executors[0].steps[2].layers = [solid('#00ff00')];
    const key = { cue: 0, slot: 41, step: 1 };
    const report = () => JSON.parse(arcContext(s, key, 'all', 0, 2).split('\n')[1]);
    expect(report().chapters[4]).toEqual({ scene: 'drop', count: 2, tint: null });
    expect(report().chapters[5]).toEqual({ scene: 'breakdown', count: 1, tint: 120 });
    s.executors[0].level = 0;
    expect(report().chapters[5]).toEqual({ scene: 'breakdown', count: 1, tint: null });
  });

  it('follows section tags, phrases repeated builds, and resolves a complementary drop back home', () => {
    const s = sequence(
      'Opening',
      'Build',
      'Build',
      'Build',
      'Suspension',
      'Intro',
      'Piano',
      'Climax',
      'Outro',
    );
    s.cues[5].notes = 'Drop · Keep some light in reserve for the finale';
    s.cues[6].notes = 'Interlude';
    const original = structuredClone(s);
    const { show, steps } = scoreArc(s, first, 'strip', 0, 8, 'polar', 1);
    expect(s).toEqual(original);
    expect(steps.map((step) => step.chapter)).toEqual([
      'Opening',
      'Build',
      'Build',
      'Build',
      'Suspension',
      'Drop',
      'Breakdown',
      'Climax',
      'Afterglow',
    ]);
    const colors = steps.map((step) => Math.round(hue(step.color)));
    expect(colors[0]).toBe(222);
    expect(colors.slice(1, 4)).toEqual([214, 236, 258]);
    expect(colors[5]).toBe(23);
    expect(colors.at(-1)).toBe(colors[0]);
    for (const step of steps) {
      expect(step.line).toMatch(/^balance cue [1-9] strip hue -?\d+ saturation \d+$/);
      expect(step.color).toBe(tint(show, { cue: step.index }, 'strip'));
      // The rail uses floating point swatches. Rendered bytes round at the fader.
      const measured = measureLook(show, { cue: step.index }).zones.strip.color;
      expect(Math.abs(hue(step.color) - hue(measured))).toBeLessThan(0.5);
    }
    expect(
      balancePlan(
        s,
        steps.map((step) => step.line),
        0,
      ),
    ).toEqual(show);
    expect(railTints(show, first, 'strip')).toEqual(steps.map((step) => step.color));
    expect(scoreArc(s, first, 'strip', 2, 5, 'polar', 1).steps).toEqual(steps.slice(2, 6));
  });

  it('uses the shorter hue path around zero, respects overlapping grades and leaves stored gain alone', () => {
    const s = sequence('Drop');
    const base = { ...neutralGrade, hue: -35, gain: 0.475, saturation: 0.8 };
    s.cues[0].balance = { strip: base, rim: { ...neutralGrade, hue: 20 } };
    expect(Math.round(hue(tint(s, first, 'strip')))).toBe(345);
    const { show, steps } = scoreArc(s, first, 'strip', 0, 0, 'polar', 0.5);
    expect(show.cues[0].balance?.strip).toEqual({ gain: 0.475, hue: -16, saturation: 0.87 });
    expect(show.cues[0].balance?.rim).toEqual(s.cues[0].balance?.rim);
    expect(Math.round(hue(steps[0].color))).toBe(4);
    expect(s.cues[0].balance?.strip).toEqual(base);
  });

  it('skips dark, neutral, disabled, empty-mask and covered looks without inventing a base color', () => {
    const s = sequence(...Array.from({ length: 11 }, (_, i) => 'Look ' + i));
    s.cues[0].layers = [solid('#ffffff')];
    s.cues[1].layers = [solid('#000000')];
    s.cues[2].layers = [solid('#00ff00', { target: 'truss' })];
    s.cues[3].layers[0].enabled = false;
    s.cues[4].layers[0].mask = [];
    s.cues[5].layers[0].level = 0;
    s.cues[6].layers[0].blend = 'multiply';
    s.cues[7].layers = [solid('#ffffff'), solid()];
    s.cues[8].balance = { pixels: { ...neutralGrade, gain: 0 } };
    s.cues[9].balance = { strip: { ...neutralGrade, saturation: 0 } };
    s.cues[10].layers = [solid('#ff0000', { target: 'truss', mask: ['one'] })];
    expect(contributingLayers(s, { cue: 10 }, 'strip')).toEqual([0]);
    const { show, steps } = scoreArc(s, first, 'strip', 0, 10, 'prism', 1);
    expect(steps.map((x) => x.index)).toEqual([10]);
    expect(show.cues.slice(0, 10)).toEqual(s.cues.slice(0, 10));
    expect(tint(show, first, 'strip')).toBe('#ffffff');
    expect(tint(show, { cue: 4 }, 'strip')).toBe('#000000');
    s.fixtures[0].enabled = false;
    expect(scoreArc(s, first, 'strip', 0, 10, 'prism', 1).steps).toEqual([]);
  });

  it('keeps disjoint masks separate even on matching fixtures and finds red across the hue boundary', () => {
    const s = sequence('Drop');
    s.cues[0].layers = [solid('#ff0033', { mask: ['one'] }), solid('#ff3300', { mask: ['two'] })];
    expect(tint(s, first, 'strip')).toBe('#ff0000');
    s.cues[0].layers.unshift(solid('#000000', { mask: ['one'] }));
    expect(tint(s, first, 'strip')).toBe('#ff3300');
    const hues = Object.keys(arcs).map((arc) => scoreArc(s, first, 'strip', 0, 0, arc, 1).steps[0].color);
    expect(new Set(hues).size).toBe(4);
  });

  it('targets just the chosen inclusive playback range, even on a long chase', () => {
    const s = sequence(...Array.from({ length: 32 }, (_, i) => 'Step ' + i));
    s.executors = [makeExecutor(11, s.cues), makeExecutor(64, s.cues)];
    const key = { cue: 0, slot: 64, step: 1 };
    const { show, steps } = scoreArc(s, key, 'all', 1, 30, 'orchid', 0.85);
    expect(steps).toHaveLength(30);
    expect(steps[0].line).toMatch(/^balance playback 64 step 2 all /);
    expect(steps.at(-1)?.line).toMatch(/^balance playback 64 step 31 all /);
    expect(show.cues).toEqual(s.cues);
    expect(show.executors![0]).toEqual(s.executors[0]);
    expect(show.executors![1].steps[0]).toEqual(s.executors[1].steps[0]);
    expect(show.executors![1].steps[31]).toEqual(s.executors[1].steps[31]);
    const rail = railTints(show, key, 'all');
    expect(rail).toHaveLength(32);
    expect(rail.slice(1, 31)).toEqual(steps.map((step) => step.color));
    expect(validateShow(show)).toBe(show);
    s.executors[1].level = 0;
    expect(scoreArc(s, key, 'all', 1, 30, 'orchid', 1).steps).toEqual([]);
    expect(railTints(s, key, 'all')).toEqual(Array(32).fill('#000000'));
  });

  it('is deterministic on a real concert stack and handles invalid selections and zero strength', () => {
    const s = createStackDemo();
    const last = s.cues.length - 1;
    const plan = scoreArc(s, first, 'heads', 0, last, 'ember', 0.7);
    expect(plan.steps.length).toBeGreaterThan(10);
    expect(validateShow(plan.show)).toBe(plan.show);
    expect(scoreArc(s, first, 'heads', 0, last, 'ember', 0.7)).toEqual(plan);
    expect(scoreArc(s, first, 'heads', 0, last, 'ember', 0)).toEqual({ show: s, steps: [] });
    expect(() => scoreArc(s, first, 'all', 0, last, 'constructor', 1)).toThrow();
    expect(() => scoreArc(s, first, 'all', 0, last, 'ember', NaN)).toThrow();
    expect(() => scoreArc(s, first, 'all', 2, 1, 'ember', 1)).toThrow();
    expect(() => scoreArc(s, { cue: 0, slot: 72 }, 'all', 0, last, 'prism', 1)).toThrow();
  });
});
