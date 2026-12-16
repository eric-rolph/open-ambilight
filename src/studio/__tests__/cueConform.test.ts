import { it, expect } from 'vitest';
import { createShow } from '../presets';
import { validateShow } from '../model';
import { buildPlan } from '../showPlan';
import { attributed } from './attributed';
import { productionNightfall } from '../nightfallRig';
import { conformCues, conformSteps, type Lane } from '../cueConform';
import { makeFx } from '../fx';
import { defaultClock } from '../syncClock';

const here = { cue: 0, layer: 0, fixture: -1 };
function example() {
  const s = createShow();
  s.duration = 30;
  s.cues = s.cues.slice(0, 3).map((c, i) => ({ ...c, time: i * 10 }));
  s.effects = [{ ...makeFx('fog', 8, 14, 120, 6), fadeIn: 3, fadeOut: 2 }];
  s.lyrics = [{ text: 'Lift', time: 10 }, { text: 'Ad lib' }];
  s.timecode = {
    ...defaultClock(),
    markers: [
      { name: 'Clap', at: 15, color: '#abcdef' },
      { name: 'End', at: 30, color: '#ffffff' },
    ],
  };
  s.executors = [
    {
      id: 'p',
      slot: 1,
      name: 'House',
      steps: [s.cues[0]],
      mode: 'manual',
      beat: 1,
      level: 1,
      attack: 0,
      release: 0,
      blend: 'htp',
      motion: false,
      exclusive: 0,
    },
  ];
  s.take = [
    { at: 5, executor: 'p', action: 'go' },
    { at: 5, executor: 'p', action: 'off' },
    { at: 25, executor: 'p', action: 'go' },
  ];
  return validateShow(s);
}
const edits = [{ number: 2, time: 15 }];
const lanes: Lane[] = ['fx', 'lyrics', 'markers', 'take'];
it('maps absolute FX envelope points and preserves simultaneous playback order and external clock origin', () => {
  const s = example(),
    before = structuredClone(s);
  const { show, moves, count } = conformCues(s, edits, lanes);
  expect(count).toBe(1);
  expect(moves).toHaveLength(5);
  expect(show.effects![0]).toMatchObject({ start: 12, duration: 5, fadeIn: 3.5, fadeOut: 1 });
  expect(show.lyrics).toEqual([{ text: 'Lift', time: 15 }, { text: 'Ad lib' }]);
  expect(show.timecode!.origin).toBe(s.timecode!.origin);
  expect(show.timecode!.markers.map((m) => m.at)).toEqual([17.5, 30]);
  expect(show.take!.map((e) => [e.at, e.action])).toEqual([
    [7.5, 'go'],
    [7.5, 'off'],
    [25, 'go'],
  ]);
  expect(validateShow(show)).toBe(show);
  expect(s).toEqual(before);
});
it('keeps unselected lanes, cue fades and pinned starts unchanged, rejects partial conflicts', () => {
  const s = example();
  const { show } = conformCues(s, edits);
  expect(show).toEqual({ ...s, cues: s.cues.map((c, i) => (i === 1 ? { ...c, time: 15 } : c)) });
  for (const bad of [
    [{ number: 2, time: 20 }],
    edits.concat(edits),
    [{ number: 1, time: 0.5 }],
    [{ number: 3, time: 30 }],
    [{ number: 2, time: NaN }],
  ]) {
    expect(() => conformCues(s, bad, lanes)).toThrow();
  }
});
it('reviews exact timings in the Assistant and supports bounded cue shifts', () => {
  const s = example(),
    { show } = conformCues(s, edits, lanes);
  const plan = buildPlan(s, here, conformSteps(s, show, lanes)!);
  expect(plan.show).toEqual(attributed(s, show));
  expect(JSON.stringify(plan.changes)).toContain('Clock marker');
  expect(buildPlan(s, here, 'conform 2-3 shift -80ms with fx').show.cues.map((c) => c.time)).toEqual([
    0, 9.92, 19.92,
  ]);
  for (const line of [
    'conform 1 shift 20ms',
    'conform 2=5 with lights',
    'conform 2=40',
    'conform 2=10 2=12',
    'conform 2-40000 shift 0ms',
    'conform 2=NaN',
  ])
    expect(() => buildPlan(s, here, line)).toThrow();
});
it('splits dense crossing edits into valid ordered Assistant steps on the 400-fixture plot', () => {
  const s = productionNightfall(false, 'redrocks');
  expect(s.fixtures).toHaveLength(400);
  const starts = s.cues.map((c, i) => ({ number: i + 1, time: c.time * (i === 0 ? 1 : 0.6) }));
  const { show } = conformCues(s, starts, lanes);
  for (const [a, b] of [
    [s, show],
    [show, s],
  ]) {
    const steps = conformSteps(a, b, lanes)!;
    expect(steps.split('\n').length).toBeGreaterThan(1);
    const draft = buildPlan(a, here, steps).show;
    expect(draft.cues).toEqual(attributed(a, b).cues);
    expect(draft.fixtures).toEqual(s.fixtures);
    draft.effects!.forEach((fx, i) => {
      for (const key of ['start', 'duration', 'fadeIn', 'fadeOut'] as const)
        expect(fx[key]).toBeCloseTo(b.effects![i][key], 9);
    });
  }
});
