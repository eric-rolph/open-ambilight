import { expect, it } from 'vitest';
import { neutralArc } from '../arcLook';
import { lightScopes, directLighting, readDirection, lightSteps, type LightScope } from '../lightDirection';
import type { Show } from '../model';
import { nightfallRecordingShow } from '../nightfallRecording';
import { createShow } from '../presets';
import { buildPlan } from '../showPlan';

const here = { cue: 0, layer: 0, fixture: -1 };

function turn(show: Show, request: string, scope = lightScopes(show, 0)[0], previous = '') {
  const draft = previous ? buildPlan(show, here, previous).show : show;
  const edit = readDirection(draft, scope.ids[0], scope, request);
  const delta = lightSteps(draft, directLighting(draft, edit), edit.scope, previous);
  return { ...delta, scope: edit.scope, plan: buildPlan(show, here, delta.text) };
}

it('refines First drop on Nightfall without changing the source or adding another drop', () => {
  const show = nightfallRecordingShow();
  const saved = structuredClone(show);
  const a = turn(show, 'Make the first drop glacier blue with 70% motion');
  expect(a.scope.ids).toEqual([6]);
  expect(a.text).toBe('cue 7 arc glacier motion 70');
  const b = turn(show, 'Give it 20% less motion', a.scope, a.text);
  expect(b.plan.show.cues[6].arc).toMatchObject({ motion: 50, palette: 'glacier' });
  expect(b.plan.changes.map(c => c.cue)).toEqual([6]);
  expect(show).toEqual(saved);
});

function theatre() {
  const show = createShow('arena');
  show.cues.forEach((c, i) => {
    c.name = ['Intro','Drop','Drop','Breakdown','Drop','Groove','Finale'][i];
    c.notes = '';
    c.arc = { ...neutralArc(), level: 60, motion: 70, width: 45 };
  });
  return show;
}

it('distinguishes this contiguous passage from all releases and keeps protected cues unchanged', () => {
  const show = theatre();
  show.cues[1].arc!.locked = true;
  const current = lightScopes(show, 2)[0];
  const a = turn(show, 'Make this drop warmer and wider', current);
  expect(a.scope.ids).toEqual([1,2]);
  expect(a.locked).toBe(1);
  expect(a.plan.show.cues[1]).toEqual(show.cues[1]);
  expect(a.text).toBe('cue 3 arc gold width 60');
  const b = turn(show, 'All drops calmer', current);
  expect(b.plan.changes.map(c => c.cue)).toEqual([2,4,6]);
  expect(b.locked).toBe(1);
  expect(() => turn(show, 'This drop warmer')).toThrow();
  expect(() => turn(show, 'Cue 2 dimmer')).toThrow(/locked/);
});

it('compiles adjacent edits together and respects different starting values and absolute limits', () => {
  const show = theatre();
  expect(turn(show, 'Cues 2–4 amber at 60% light').text).toBe('cue 2-4 arc gold');
  show.cues[2].arc!.width = 4;
  const a = turn(show, 'Make cues 2 through 4 tighter');
  expect(a.plan.show.cues.slice(1,4).map(c => c.arc!.width)).toEqual([30,0,30]);
  expect(turn(show, 'Whole song 95% brighter').text).toBe('cue 1-7 arc level 100');
  expect(turn(show, 'All cues static').text).toBe('cue 1-7 arc motion 0');
  expect(turn(show, 'Glacier, -20 brightness, +10 motion').text).toBe('cue 1 arc glacier level 40 motion 80');
});

it('can refine a human-edited or model-generated draft and never treats explanations as steps', () => {
  const show = theatre();
  const target: LightScope = { label: 'First drop', ids: [1,2] };
  const model = structuredClone(show);
  model.cues[1].arc = { ...neutralArc(), palette: 'rose', reason: 'cue all arc unlock' };
  const { text } = lightSteps(show, model, target, 'cue 6 fade 2');
  expect(text).not.toContain('unlock');
  const follow = turn(show, 'Make them cooler', target, text);
  expect(follow.plan.show.cues[5].fade).toBe(2);
  expect(follow.plan.show.cues.slice(1,3).map(c => c.arc!.palette)).toEqual(['glacier','glacier']);
});

it.each(['Cue 999 rose', 'Cue 2 green. Cue 3 blue', 'Cues 4-1 steady', 'Lock this', '200% dimmer',
  'all cues unlock', 'make it brighter and dimmer', 'it', '20% less motion and motion 80', 'add laser'])(
  'rejects unsupported or conflicting edits without writing to the show (%s)', request => {
    const show=theatre(), original=structuredClone(show);
    expect(() => turn(show, request)).toThrow();
    expect(show).toEqual(original);
  },
);
