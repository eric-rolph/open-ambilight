import { it, expect } from 'vitest';
import { createShow, fixture } from '../presets';
import { dropMotion } from '../referenceMotion';
import { filmStudy } from '../referenceStudies';
import { frameTimes, paintReference, compileStudy, readStudy, saveStudy } from '../referenceScore';
import { alignMusic } from '../referenceTiming';

const p = { start: 0, length: 26.244 };
const ids = [0, 1, 2, 3, 4, 5, 6];
function music() {
  const s = filmStudy('cabin');
  return alignMusic(s, p, [
    { index: 3, at: 15.18, confidence: 0.93, kind: 'drop' },
    { index: 5, at: 22, confidence: 1, kind: 'drop' },
  ]);
}
it('transfers a drop to mirror pixels and crossing beams and keeps its musical arrival', () => {
  const s = music(),
    before = structuredClone(s);
  const plan = dropMotion(s, p, ids, 0.5);
  expect(s).toEqual(before);
  expect(plan.get(3)).toMatchObject({ style: 'cross', zoom: 8, fade: 0.0625 });
  expect(plan.get(5)?.style).toBe('wave');
  expect(plan.has(0)).toBe(false);
  for (const [i, d] of plan) s.frames[i].design = d;
  const saved = readStudy(saveStudy(s));
  expect(frameTimes(saved, p).map((t) => t.at)).toEqual(frameTimes(before, p).map((t) => t.at));
  const patch = createShow('blank');
  patch.fixtures = [fixture('strip', 'rim'), fixture('moving_head', 'truss')];
  const show = compileStudy(patch, saved, p);
  const cue = show.cues[3];
  expect(cue.time + cue.fade).toBeCloseTo(15.18, 5);
  expect(cue.layers.some((l) => l.movement === 'cross' && l.zoom === 8)).toBe(true);
  expect(cue.layers.some((l) => l.effect === 'mirror')).toBe(true);
  patch.fixtures = patch.fixtures.slice(0, 1);
  expect(paintReference(patch, saved.frames[5], 'concert').layers[0].effect).toBe('sweep');
});
it('keeps the answer to an earlier return when editing a subset and protects blackouts, specials and locks', () => {
  const s = music();
  s.frames[3].locked = true;
  s.frames[4].design.style = 'blackout';
  s.frames[6].design.style = 'special';
  const plan = dropMotion(s, p, ids, 0.5);
  expect([...plan.keys()]).toEqual([5]);
  expect(plan.get(5)).toEqual(dropMotion(s, p, [5], 0.5).get(5));
  s.frames[5].design.gain = 0;
  expect(() => dropMotion(s, p, ids, 0.5)).toThrow(/lit look/);
});
it('uses a still wash for theatre and scales the pickup to the song clock', () => {
  const s = music();
  s.genre = 'theatre';
  const plan = dropMotion(s, p, ids, 0.5);
  expect(plan.get(4)).toMatchObject({ style: 'hold', fade: 1, travel: 0 });
  expect(plan.get(5)).toMatchObject({ style: 'hold', fade: 0.5, travel: 0 });
});
