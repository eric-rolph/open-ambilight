import { describe, expect, it } from 'vitest';
import { assistantExamples } from '../assistantExamples';
import { applyBalanceCommand, balancePlan, balanceTarget, cueFor, withBalances } from '../balancePlan';
import { balanceZones } from '../balance';
import { makeExecutor } from '../executorDesign';
import { validateShow } from '../model';
import { createShow } from '../presets';
import { buildPlan, planContext } from '../showPlan';

const pos = { cue: 1, layer: 0, fixture: 0 };
const gain = (gain: number) => ({ gain, saturation: 1, hue: 0 });

function show() {
  const s = createShow('amphitheatre');
  s.cues = s.cues
    .slice(0, 4)
    .map((c, i) => ({ ...c, name: 'Part ' + i, notes: i % 2 ? 'Drop · Hook' : 'Build · Rise' }));
  s.executors = [makeExecutor(17, s.cues), makeExecutor(3, [s.cues[1]])];
  return validateShow(s);
}

describe('Balance draft', () => {
  it('addresses cue and playback examples with zero-based indices and absolute slots', () => {
    const s = show();
    expect(balanceTarget({ cue: 0 })).toBe('cue 1');
    expect(balanceTarget({ cue: 2, slot: 3 })).toBe('playback 3 step 1');
    expect(balanceTarget({ cue: 0, slot: 17, step: 3 })).toBe('playback 17 step 4');
    expect(cueFor(s, { cue: 1 })).toBe(s.cues[1]);
    expect(cueFor(s, { cue: 0, slot: 17, step: 1 })).toBe(s.executors![0].steps[1]);
    for (const look of [{ cue: 0, step: 0 }, { cue: -1 }, { cue: 0, slot: 1 }, { cue: 0, slot: 17, step: 4 }])
      expect(() => cueFor(s, look)).toThrow();
  });

  it('combines zones and preserves unspecified fields without cloning layer, fixture or mesh data', () => {
    const s = show();
    s.cues[1].balance = { truss: gain(0.12) };
    const old = structuredClone(s);
    const d = balancePlan(
      s,
      [
        'balance cue drop truss saturation 200 hue -180',
        'balance cue 1-3 heads gain 80%',
        'balance cue current matrix hue +180 gain 0 saturation 0',
        'balance playback 17 step 2-3 pixels saturation 150 gain 200',
        'balance playback 17 step all all gain 50',
      ],
      1,
    );
    expect(d.fixtures).toBe(s.fixtures);
    expect(d.cues[1].layers).toBe(s.cues[1].layers);
    expect(d.executors![0].steps[1].layers).toBe(s.executors![0].steps[1].layers);
    expect(d.cues[1].balance).toEqual({
      truss: { gain: 0.12, saturation: 2, hue: -180 },
      heads: gain(0.8),
      matrix: { gain: 0, saturation: 0, hue: 180 },
    });
    expect(d.cues[3].balance).toEqual({ truss: { gain: 1, saturation: 2, hue: -180 } });
    expect(d.cues[0].balance).toEqual({ heads: gain(0.8) });
    expect(d.executors![0].steps[1].balance).toEqual({
      all: gain(0.5),
      pixels: { gain: 2, saturation: 1.5, hue: 0 },
    });
    expect(d.executors![0].steps[3].balance).toEqual({ all: gain(0.5) });
    expect(d.executors![1].steps[0].balance).toBeUndefined();
    expect(s).toEqual(old);
    expect(validateShow(d)).toBe(d);
  });

  it('clears only the named adjustment and omits empty balances on reset or neutral input', () => {
    const s = balancePlan(
      show(),
      [
        'balance cue all moving gain 60',
        'balance cue 1 all hue -30',
        'balance cue 1 all reset',
        'balance cue 2 moving gain 100',
        'balance cue 3 moving reset',
        'balance playback 17 step all heads hue -15',
        'balance playback 17 step 1-3 heads hue 0',
      ],
      0,
    );
    expect(s.cues[0].balance).toEqual({ moving: gain(0.6) });
    expect(s.cues[1]).not.toHaveProperty('balance');
    expect(s.cues[2]).not.toHaveProperty('balance');
    expect(s.executors![0].steps.slice(0, 3).every((c) => !Object.hasOwn(c, 'balance'))).toBe(true);
  });

  it('refuses stale scopes, malformed values, unknown zones and all other commands atomically', () => {
    const s = show(),
      prior = structuredClone(s);
    for (const line of [
      'cue 1 layer 1 amber',
      'output arm',
      'playback 17 go',
      'balance cue 0 all reset',
      'balance cue 2-1 all reset',
      'balance cue 3-5 all gain 50',
      'balance cue outro all hue 7',
      'balance cue unknown all gain 30',
      'balance cue all constructor gain 30',
      'balance cue current __proto__ reset',
      'balance cue 3 all reset gain 100',
      'balance cue 2 all gain 10 gain 20',
      'balance cue 1 all gain -1',
      'balance cue 2 all hue 181',
      'balance cue 2 all hue -181',
      'balance cue 1 all gain 201',
      'balance cue 1 all saturation 100.0',
      'balance cue 1 all saturation 201',
      'balance cue 1 all hue 0%',
      'balance cue 1 all gain 1e2',
      'balance cue 1 all gain 80\nbalance cue 2 all reset',
      'balance cue 1 all gain 50; start winter',
      'balance cue 1 all level 10',
      'balance playback 17 step 5 all gain 50',
      'balance playback 4 step 1 all gain 50',
      'balance playback 17 step current all gain 50',
    ])
      expect(() => balancePlan(s, ['balance cue all all gain 70', line], 0), line).toThrow(/Step 2/);
    expect(() => balancePlan(createShow('strip120'), ['balance cue all moving gain 50'], 0)).toThrow(
      /fixtures/i,
    );
    expect(() => balancePlan(s, ['balance cue current all gain 50'], -1)).toThrow();
    expect(() => balancePlan(s, [], 0)).toThrow();
    expect(applyBalanceCommand(s, 'cue current layer lead ice', 0)).toBeUndefined();
    expect(s).toEqual(prior);
  });

  it('copies only grades back from a guest rig and detects stale stacks', () => {
    const source = balancePlan(
      show(),
      ['balance cue 1 heads gain 60', 'balance playback 3 step 1 all hue 10'],
      0,
    );
    const expected = structuredClone(source);
    const edited = structuredClone(source);
    edited.fixtures = createShow('strip120').fixtures;
    edited.cues[0].layers[0].mask = [];
    edited.cues[0].focus = {};
    edited.cues[0].name = 'Tour reset';
    edited.executors![0].level = 0;
    edited.executors![0].steps[0].layers = [];
    delete edited.cues[0].balance;
    delete edited.executors![1].steps[0].balance;
    edited.cues[1].balance = { matrix: gain(1.4) };
    edited.executors![0].steps[0].balance = { heads: gain(0.6) };
    const result = withBalances(source, edited);
    expect(source).toEqual(expected);
    delete expected.cues[0].balance;
    delete expected.executors![1].steps[0].balance;
    expected.cues[1].balance = { matrix: gain(1.4) };
    expected.executors![0].steps[0].balance = { heads: gain(0.6) };
    edited.cues[1].balance.matrix!.gain = 0;
    expect(result).toEqual(expected);
    expect(result.cues[0].layers).toBe(source.cues[0].layers);
    expect(result.fixtures).toBe(source.fixtures);
    edited.executors![0].steps.pop();
    expect(() => withBalances(source, edited)).toThrow();
    edited.cues.pop();
    expect(() => withBalances(source, edited)).toThrow();
  });
});

describe('Balance in Show assistant', () => {
  it('reviews cue and playback grades separately and locates the first revised step', () => {
    const s = show();
    const plan = buildPlan(
      s,
      pos,
      'balance cue drop moving hue 8 gain 70\nbalance playback 17 step 2-4 matrix gain 45',
    );
    expect(plan.changes.map((c) => c.type)).toEqual(['cue', 'cue', 'executor']);
    expect(plan.steps[0].cueIndex).toBe(1);
    expect(plan.steps[1]).toMatchObject({ executor: 17, executorStep: 2 });
    expect(plan.changes[2]).toMatchObject({ executor: 17, executorStep: 2 });
    expect(plan.changes[2].fields).toHaveLength(3);
    expect(plan.changes[2].fields[0].label).toContain('Step 2 / Balance');
    expect(plan.changes[2].fields[0].after).toContain('45%');
    expect(plan.changes[0].fields[0].label).toContain(balanceZones.moving);
    const context = planContext(plan.show, pos);
    expect(context).toContain('moving gain 70 saturation 100 hue 8');
    const reset = buildPlan(plan.show, pos, 'balance cue 2 moving reset');
    expect(reset.changes[0].fields[0].after).toBe('Neutral');
    expect(() => buildPlan(s, pos, 'balance cue all all gain 130\nbalance cue all all reset')).toThrow(
      /unchanged/,
    );
  });

  it('keeps current attached after an insertion and drafts only applicable examples', () => {
    const s = show();
    const plan = buildPlan(s, pos, 'insert cue at 0:00.25 Inset\nbalance cue current heads gain 35');
    expect(plan.show.cues.find((c) => c.id === s.cues[pos.cue].id)?.balance?.heads).toEqual(gain(0.35));
    for (const input of [s, createShow('strip120')]) {
      for (const [name, example] of assistantExamples(input, { ...pos, cue: 0 }).Balance!) {
        expect(buildPlan(input, pos, example).changes.length, name).toBeGreaterThan(0);
      }
    }
    expect(assistantExamples(createShow('blank'), { ...pos, cue: 0 }).Balance).toBeUndefined();
  });
});
