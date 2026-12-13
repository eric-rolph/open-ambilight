import { it, expect } from 'vitest';
import { filmStudy } from '../referenceStudies';
import { createShow, fixture } from '../presets';
import { compileStudy, frameTimes, type Study } from '../referenceScore';
import { alignMusic } from '../referenceTiming';
import { dropMotion } from '../referenceMotion';
import { checkTravel, fitTravel, travelCsv, withMotor } from '../referenceTravel';
const p = { start: 0, length: 26.244 };
const signal = new AbortController().signal;
function example(template = 'arena') {
  const s = createShow(template);
  const study = alignMusic(filmStudy('cabin'), p, [{ index: 3, kind: 'drop', at: 15.18, confidence: 0.93 }]);
  for (const [i, d] of dropMotion(study, p, [0, 1, 2, 3, 4, 5, 6], 0.4687)) study.frames[i].design = d;
  const compile = (x: Study) => compileStudy(s, x, p);
  return { s, study, compile };
}
it('rehearses an earlier GO and keeps the draft and light arrivals intact', async () => {
  const { study, compile } = example();
  const original = structuredClone(study);
  const baseline = await checkTravel(compile(study), study, p, signal);
  const next = await fitTravel(baseline, p, [1, 2, 3, 4, 5, 6], compile, signal);
  const a = baseline.landings[3],
    b = next.landings[3];
  expect(a.issues).toBeGreaterThan(0);
  expect(a.measured).toBe(0);
  expect(b.lag).toBeLessThan(a.lag);
  expect(b.issues).toBeLessThan(a.issues);
  expect(next.study.frames[3].motor).toBeDefined();
  expect(study).toEqual(original);
  expect(frameTimes(study, p).map((t) => t.at)).toEqual(frameTimes(next.study, p).map((t) => t.at));
  expect(travelCsv(baseline, next)).toContain('"Proposal"');
  expect(travelCsv(baseline)).not.toContain('"Proposal"');
});
it('honors locks, hand set moves and early cancellation', async () => {
  const { study, compile } = example();
  study.frames[3].locked = true;
  expect(() => withMotor(study, 3)).toThrow();
  expect(() => withMotor(study, 0)).toThrow();
  const edited = withMotor(study, 4, { duration: 0.3, settle: 0.2 });
  const check = await checkTravel(compile(edited), edited, p, signal);
  await expect(fitTravel(check, p, [3, 4], compile, signal)).rejects.toThrow(/No unlocked/);
  expect(withMotor(edited, 4)).toEqual(study);
  const controller = new AbortController();
  controller.abort();
  await expect(fitTravel(check, p, [3], compile, controller.signal)).rejects.toThrow();
});
it('keeps a strip outside motor checks and reports entered timings separately', async () => {
  const { study, compile, s } = example('strip120');
  const empty = await checkTravel(compile(study), study, p, signal);
  expect(empty.landings.every((x) => x.checks.length === 0)).toBe(true);
  s.fixtures.push(
    fixture('moving_head', 'truss', 0.05, 0.1, 0.5, {
      name: '=test',
      panRate: 60,
      tiltRate: 45,
      settleSeconds: 0.25,
    }),
  );
  const a = await checkTravel(compile(study), study, p, signal);
  expect(a.landings[3].measured).toBe(1);
  expect(travelCsv(a)).toContain("'=test");
});
