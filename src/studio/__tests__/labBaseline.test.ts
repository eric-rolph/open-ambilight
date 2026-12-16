import { expect, it } from 'vitest';
import { compareLab, readBaseline } from '../labCompare';
import { exampleInput, runLab } from '../rigLab';

const input = exampleInput('strip120');
input.plan.show.duration = 1;
input.plan.show.cues = input.plan.show.cues.slice(0, 1);
const report = runLab({ input, faults: [] });
// Exercise comparison independently of machine speed.
report.result.overBudget = 2;
const { overBudget, ...legacy } = report.result;
const baseline = { schema: report.schema, result: legacy, cues: report.cues };

it('compares missed cycles against zero, equal and higher counts even when p99 matches', () => {
  for (const count of [0, overBudget, legacy.frames]) {
    const prior = { ...baseline, result: { ...legacy, overBudget: count } };
    expect(compareLab(report, prior)).toMatchObject({
      changed: [],
      incompatible: [],
      deltaP99: 0,
      deltaOverBudget: overBudget - count,
    });
  }
});

it('retains legacy comparisons without treating missing or impossible counts as zero', () => {
  for (const count of [undefined, -1, 0.5, legacy.frames + 1, null, '2', NaN, Infinity]) {
    const prior = count === undefined ? baseline : { ...baseline, result: { ...legacy, overBudget: count } };
    expect(compareLab(report, readBaseline(prior))).toEqual({ changed: [], incompatible: [], deltaP99: 0 });
    expect(prior.result).toEqual(count === undefined ? legacy : { ...legacy, overBudget: count });
  }
});

it('omits the missed-cycle comparison if the signal differs', () => {
  const prior = { ...baseline, result: { ...legacy, signal: 'other', overBudget: 0 } };
  const diff = compareLab(report, prior);
  expect(diff.incompatible).toEqual(['signal']);
  expect(diff).not.toHaveProperty('deltaOverBudget');
});
