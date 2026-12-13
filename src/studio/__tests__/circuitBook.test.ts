import { describe, it, expect } from 'vitest';
import { fixture } from '../presets';
import { buildPatch } from '../patch';
import {
  changeBudget,
  changeCircuits,
  circuitBook,
  circuitRows,
  circuitCsv,
  writeBudgets,
  readBudgets,
  budgetFormat,
  type CircuitEdit,
} from '../circuitBook';

const sample = () => [
  fixture('strip', 'truss', 0.25, 0.2, 0.4, {
    id: 'a',
    name: 'Top wash',
    profile: 'rgb',
    ledCount: 180,
    dmxUniverse: 1,
    dmxChannel: 1,
    circuit: 'Up 2',
    watts: 300,
    cable: 10,
  }),
  fixture('spot', 'wings', 0.33, 0.4, 0.3, {
    id: 'b',
    name: 'Right',
    enabled: false,
    profile: 'rgb',
    ledCount: 1,
    dmxUniverse: 2,
    dmxChannel: 31,
    circuit: 'Up 2',
    watts: 50,
    cable: 0.5,
  }),
  fixture('spot', 'wings', 0.8, 0.45, 0.1, {
    id: 'c',
    name: 'Left',
    profile: 'rgb',
    ledCount: 1,
    dmxUniverse: 3,
    dmxChannel: 1,
    circuit: 'Up 2',
    watts: 0,
    cable: 3,
  }),
  fixture('moving_head', 'rim', 0.52, 0.2, 0.5, {
    id: 'd',
    name: 'Rear',
    profile: 'head',
    ledCount: 1,
    dmxUniverse: 4,
    dmxChannel: 1,
    circuit: '',
    watts: 100,
    cable: 7.25,
  }),
];

describe('Circuit schedule', () => {
  it('counts muted fixtures, all pixel spans, unknown power, and unassigned loads independently', () => {
    const fixtures = sample();
    expect(buildPatch(fixtures).valid).toBe(true);
    const result = circuitBook(fixtures, new Map([['Up 2', 300]]));
    expect(result).toMatchObject({
      missing: 1,
      unassigned: 1,
      watts: 450,
      cable: 20.75,
      conflicts: 0,
      over: 1,
    });
    expect(result.map.get('Up 2')).toMatchObject({
      incomplete: true,
      missing: 1,
      watts: 350,
      cable: 13.5,
      universes: [1, 2, 3],
      over: true,
    });
    expect(result.map.get('')).toMatchObject({ incomplete: true, over: false, watts: 100 });
    expect(result.map.get('')!.budget).toBeUndefined();
  });
  it('preserves both sides of a cross-circuit patch conflict and their real fixture numbers', () => {
    const fixtures = sample();
    fixtures[3].dmxUniverse = 2;
    fixtures[3].dmxChannel = 29;
    const result = circuitBook(fixtures, new Map());
    expect(result.conflicts).toBe(3);
    expect(result.map.get('Up 2')!.conflicts).toEqual(2);
    expect(circuitRows(result, undefined, '', 'patch', fixtures).map((r) => r.index + 1)).toEqual([1, 2, 4]);
    expect(circuitRows(result, 'Up 2', '#2', 'patch', fixtures)[0].errors[0]).toContain('Overlap');
    expect(circuitRows(result, undefined, 'Left', 'incomplete', fixtures)[0].index).toBe(2);
  });
  it('updates the entire draft atomically, retaining mapping, positions and untouched objects', () => {
    const fixtures = sample(),
      prior = structuredClone(fixtures),
      patch = buildPatch(fixtures);
    const next = changeCircuits(fixtures, new Set(['b', 'c']), {
      circuit: 'Right 1',
      watts: 100.25,
      cable: 6.5,
    });
    expect(fixtures).toEqual(prior);
    expect(next[0]).toBe(fixtures[0]);
    expect(next[1]).toEqual({ ...fixtures[1], circuit: 'Right 1', watts: 100.25, cable: 6.5 });
    const budgets = new Map([
      ['Right 1', 200],
      ['Up 2', 300],
    ]);
    const result = circuitBook(next, budgets, patch);
    expect(result.map.get('Right 1')).toMatchObject({
      over: true,
      watts: 200.5,
      cable: 13,
      incomplete: false,
    });
    expect(result.map.get('Up 2')).toMatchObject({ over: false, incomplete: false, watts: 300 });
    expect(circuitRows(result, undefined, '', 'edited', fixtures).map((r) => r.fixture.id)).toEqual([
      'b',
      'c',
    ]);
    expect(circuitRows(result, undefined, '', 'over', fixtures).length).toBe(2);
    expect(changeCircuits(next, new Set(['b']), { watts: 100.25 })).toBe(next);
    expect(() => circuitBook([...next].reverse(), budgets, patch)).toThrow(/patch changed/);
  });
  it('rejects stale selections, invalid values and attempts to modify the DMX patch', () => {
    const fixtures = sample();
    for (const edit of [
      {},
      { watts: -1 },
      { watts: NaN },
      { cable: Infinity },
      { circuit: 'a\nb' },
      { circuit: 'a'.repeat(257) },
      { dmxChannel: 200 },
    ])
      expect(() => changeCircuits(fixtures, new Set(['b']), edit as CircuitEdit)).toThrow();
    expect(() => changeCircuits(fixtures, new Set(['b', 'missing']), { watts: 222 })).toThrow(
      /selection changed/,
    );
    expect(() => changeCircuits(fixtures, new Set(), { watts: 222 })).toThrow(/Select/);
    expect(fixtures[1].watts).toBe(50);
  });
  it('round-trips exact names and rejects duplicates or invalid budget files', () => {
    const budgets = changeBudget(new Map(), '__proto__', 120.5);
    const next = changeBudget(budgets, 'A / 2', 5);
    expect(readBudgets(writeBudgets(next))).toEqual(next);
    expect(changeBudget(next, 'A / 2')).toEqual(budgets);
    expect(() => changeBudget(next, ' ', 1)).toThrow();
    for (const value of [0, -4, NaN, Infinity]) expect(() => changeBudget(next, 'a', value)).toThrow();
    const a = { circuit: 'A', watts: 90 };
    for (const data of [
      {},
      [a, a],
      [null],
      [{ ...a, watts: '90' }],
      [{ ...a, circuit: '' }],
      [{ ...a, watts: 0 }],
    ]) {
      expect(() => readBudgets(JSON.stringify({ format: budgetFormat, budgets: data }))).toThrow();
    }
    expect(() => readBudgets(JSON.stringify({ format: 'wrong', budgets: [a] }))).toThrow();
  });
  it('exports audited summaries and fixture rows, escaping quotes and possible spreadsheet formulas', () => {
    const fixtures = sample();
    fixtures[1].name = ' =X("Test")';
    fixtures[1].id = '+formula';
    fixtures[1].circuit = '@Rack';
    const result = circuitCsv(circuitBook(fixtures, new Map([['@Rack', 49]])));
    expect(result).toContain('Known W,Missing W count,Entered cable m,Planning budget W');
    expect(result).toContain('"' + String.fromCharCode(39) + ' =X(""Test"")"');
    expect(result).toContain('"' + String.fromCharCode(39) + '+formula"');
    expect(result).toContain('"' + String.fromCharCode(39) + '@Rack"');
    const rows = result.trimEnd().split('\r\n');
    expect(rows).toHaveLength(8);
    for (const row of rows) expect(row.split(',')).toHaveLength(18);
  });
});
