import { describe, expect, it } from 'vitest';
import { type Layer, validateShow } from '../model';
import { createShow, fixture, makeLayer } from '../presets';
import { applyPersonality } from '../personalities';
import { touringModes } from '../touring';
import { fieldKept, setKept, templateSources } from '../programFields';
import { buildPlan } from '../showPlan';
import { makePath } from '../pathDirector';
import { editProgramPath } from '../pathEdit';
import { nightfallShowcase } from '../nightfallShowcase';
import { recordingAnalysis } from '../nightfallRecording';
import { renderScoreSample } from '../scoreSample';
import { ShowEngine } from '../engine';
import { pixelDefaults } from '../pixelLook';
import { guardProgram } from '../programming';
import type { Keyframe } from '../choreography';

const pos = { cue: 1, layer: 0, fixture: 0 };

function studio(lane: Partial<Keyframe>, options: Partial<Layer> = {}) {
  const s = createShow('blank');
  s.duration = 30;
  s.fixtures = [
    applyPersonality(fixture('moving_head', 'truss', .2, .2, .7, { id: 'lead' }),
      touringModes().find(p => p.catalog === 'rivale-42')!, true),
    fixture('moving_head', 'truss', .7, .2, .7, { id: 'other', dmxChannel: 43 }),
    fixture('strip', 'floor', .4, .9, .4, { id: 'rail', dmxChannel: 51, ledCount: 8 }),
  ];
  s.cues = [0, 10, 20].map((time, i) => ({
    ...s.cues[0], id: 'cue' + i, time, focus: {},
    layers: [makeLayer({ target: 'all', name: 'Original', effect: 'solid' })],
  }));
  const layer = makeLayer({
    effect: 'solid', mask: ['lead'], movement: 'sweep', ...options,
    choreography: { beats: 8, loop: true, keys: [
      { at: 0, ease: 'linear' }, { at: 4, ease: 'linear', ...lane }, { at: 8, ease: 'linear' },
    ] },
  });
  setKept(layer, 'choreography', true);
  s.cues[1].layers.unshift(layer);
  return validateShow(s);
}

describe('Kept keyframes and their active targets', () => {
  it('retains Nightfall’s outer-bank zoom and dark keys against single and carried overrides', () => {
    const s = nightfallShowcase();
    templateSources(s);
    const c = s.cues[6], l = c.layers[0], id = s.fixtures[0].id;
    expect(l.mask).toContain(id);
    expect(l.name).toBe('Release · outer');
    setKept(l, 'choreography', true);
    const before = JSON.stringify(s);
    const plan = (step: string) => buildPlan(s, pos, step).show;
    expect(() => plan('cue 7 fixture 1 zoom 25 track')).toThrow(/Protected choreography.*cue 7.*zoom.*fixture 1/);
    expect(() => plan('cue 7 fixture 1 level 0% only')).toThrow(/Protected choreography.*cue 7.*level/);
    expect(() => plan('cue 6 fixture 1 zoom 25 track')).toThrow(/Protected choreography.*cue 7/);
    expect(() => plan('cue 7 layer 1 level 0%')).toThrow(/Protected choreography/);
    expect(() => plan('cue 7 layer 1 mute')).toThrow(/Protected choreography/);
    const accepted = plan('cue 6 fixture 1 zoom 25 only\ncue 7 fixture 12 zoom 25 only');
    const engine = new ShowEngine();
    engine.prepare(s.fixtures);
    function lens(show: typeof s) {
      const time = c.time + .7;
      renderScoreSample(engine, show, time, recordingAnalysis(time, 1));
      return engine.outputAim.get(id)!.zoom!;
    }
    expect(lens(accepted)).toBeCloseTo(lens(s), 6);
    expect(lens(s)).toBeLessThan(8);
    expect(JSON.stringify(s)).toEqual(before);
    setKept(l, 'choreography', false);
    expect(lens(plan('cue 7 fixture 1 zoom 25 track'))).toBe(25);
  });

  it.each(['travel', 'spread', 'phase'])('keeps %s on its own axis owner and leaves other controls editable', lane => {
    const s = studio({ [lane]: 0 });
    const cmd = (words: string) => buildPlan(s, pos, words);
    expect(() => cmd('cue 1 fixture 1 tilt 5 track')).toThrow(/Protected choreography.*cue 2.*tilt/);
    expect(() => cmd('cue 2 fixture 1 pan 20 track')).toThrow(/Protected choreography.*pan/);
    expect(() => cmd('cue 1 fixture 1 pan 20 only')).not.toThrow();
    expect(() => cmd('cue 2 fixture 2 pan 30 track')).not.toThrow();
    expect(() => cmd('cue 2 fixture 1 color #ff3300 track')).not.toThrow();
    expect(() => cmd('cue 2 fixture 1 level 20% only')).not.toThrow();
    const path = makePath('cross', { venue: s.venue, bpm: s.bpm, duration: 8 });
    expect(() => editProgramPath(s, pos, path, 'assistant')).toThrow(/protected choreography/i);
    expect(() => editProgramPath(s, pos, path, 'operator')).not.toThrow();
    s.cues[1].layers[0].movement = 'hold';
    expect(() => editProgramPath(s, pos, path, 'assistant')).not.toThrow();
  });

  it('respects operator paths, prevents a direct cue focus bypass and permits unrelated lens edits', () => {
    const s = studio({ level: .4 });
    const path = makePath('cross', { venue: s.venue, bpm: s.bpm, duration: 8 });
    const ai = editProgramPath(s, pos, path, 'assistant');
    expect(fieldKept(ai.cues[1].layers[0], 'focusPath')).toBe(false);
    const show = editProgramPath(s, pos, path, 'operator');
    const plan = (line: string) => buildPlan(show, pos, line);
    expect(() => plan('cue 1 fixture 1 tilt 12 track')).toThrow(/Protected focusPath.*cue 2/);
    expect(() => plan('cue 2 focus 1 pan 5 tilt 10')).toThrow(/Protected focusPath/);
    expect(() => plan('cue 2 focus 2 pan 5 tilt 10')).not.toThrow();
    expect(() => plan('cue 2 fixture 1 zoom 18 only')).not.toThrow();
    setKept(show.cues[1].layers[0], 'focusPath', false);
    expect(() => plan('cue 2 focus 1 pan 5 tilt 10')).not.toThrow();
  });

  it.each(['zoom', 'iris', 'frost'])('keeps a %s curve against higher layers on the same heads only', key => {
    const s = studio({ [key]: key === 'zoom' ? 20 : .5 });
    const next = structuredClone(s);
    next.cues[1].layers.unshift(makeLayer({ [key]: key === 'zoom' ? 16 : .25, mask: ['other'] }));
    expect(() => guardProgram(s, next)).not.toThrow();
    next.cues[1].layers[0].mask = ['lead'];
    expect(() => guardProgram(s, next)).toThrow(/Protected choreography/);
    expect(() => buildPlan(next, pos, 'cue 2 fixture 1 zoom 25 only')).not.toThrow();
  });

  it('does not freeze existing overrides, or re-protect a released lane', () => {
    const s = studio({ zoom: 30 });
    const f = s.fixtures[0];
    s.cues[0].tracking = { [f.id]: { zoom: { kind: 'move', owner: 'assistant', value: 18 } } };
    expect(() => buildPlan(s, pos, 'cue 2 fixture 1 zoom release')).not.toThrow();
    expect(() => buildPlan(s, pos, 'cue 2 fixture 2 pan 10 only')).not.toThrow();
    expect(() => buildPlan(s, pos, 'cue 1 fixture 1 zoom 20 track')).toThrow(/Protected choreography/);
    setKept(s.cues[1].layers[0], 'choreography', false);
    expect(() => buildPlan(s, pos, 'cue 1 fixture 1 zoom 20 track')).not.toThrow();
  });

  it('keeps a single-cell hue or intensity at its source, including zero, without claiming the other field', () => {
    for (const lane of ['level', 'hue']) {
      const s = studio({ [lane]: 0 }, { mask: ['rail'] });
      const level = 'cue 1 fixture 3 cell 2 level 0% track', color = 'cue 1 fixture 3 cell 2 color #ffff33 track';
      const block = lane === 'level' ? level : color, allow = lane === 'level' ? color : level;
      expect(() => buildPlan(s, pos, block)).toThrow(/Protected choreography.*cue 2.*cell:2:/);
      expect(() => buildPlan(s, pos, allow)).not.toThrow();
      s.cues[1].pixels = { ...pixelDefaults, target: 'strip' };
      expect(() => buildPlan(s, pos, block)).not.toThrow();
    }
  });
});
