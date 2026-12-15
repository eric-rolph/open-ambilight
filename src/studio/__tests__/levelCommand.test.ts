import { expect, it } from 'vitest';
import { applyCueLevels, levelBlock, levelMode, levelSteps } from '../levelCommand';
import { productionNightfall } from '../nightfallRig';
import { createShow } from '../presets';
import { buildPlan, planContext } from '../showPlan';
import { maxCommand, maxSteps } from '../planSteps';
import { validateCueStack, type Fixture } from '../model';
import type { Channel } from '../personalities';
import { editTracking, editTrackingBatch, traceFixture, trackingAt, type Edit } from '../tracking';

const pos = { cue: 1, fixture: 0, layer: 0 };
const value = (fixture: number, n: number) => ({ fixture, value: n });
const rig = () => createShow('theatre');

it('programs 400 independent Nightfall levels in one draft and restores every following cue', () => {
  const s = productionNightfall(false, 'redrocks');
  const modes = s.fixtures.map(levelMode);
  expect(modes.filter((m) => m === 'Direct')).toHaveLength(240);
  expect(modes.filter((m) => m === 'RGB')).toHaveLength(160);
  const edits = s.fixtures.map((_, i) => value(i + 1, Math.round((i * 1_000_000) / 399) / 1_000_000));
  const lines = levelSteps(11, edits.slice().reverse())!;
  expect(lines.length).toBeLessThanOrEqual(maxSteps);
  expect(lines.every((line) => line.startsWith('cue 12 levels ') && line.length <= maxCommand)).toBe(true);
  const direct = applyCueLevels(s, 11, edits, 'assistant');
  const plan = buildPlan(s, pos, lines.join('\n'));
  expect(plan.position.cue).toBe(11);
  expect(plan.universes).toBe(101);
  expect(plan.pixels).toBe(9600);
  expect(plan.show.cues).toEqual(direct.cues);
  expect(plan.changes.map((c) => c.fields.length)).toEqual([400, 400]);
  expect(planContext(s, { ...pos, cue: 11 })).toContain('Eligible at current cue 12: 1-400');
  const mid = trackingAt(direct.cues, direct.cues[11]),
    after = trackingAt(direct.cues, direct.cues[12]);
  for (const { fixture, value } of edits) {
    const id = s.fixtures[fixture - 1].id;
    expect(mid?.get(id)?.level).toBe(value);
    expect(after?.get(id)?.level).toBeUndefined();
    expect(direct.cues[12].tracking?.[id].level).toEqual({
      owner: 'assistant',
      kind: 'restore',
      value: null,
    });
    expect(s.cues[11].tracking?.[id]?.level).toBeUndefined();
  }
  expect(direct.fixtures).toBe(s.fixtures);
  expect(direct.effects).toBe(s.effects);
  expect(direct.cues[10]).toBe(s.cues[10]);
  expect(direct.cues[13]).toBe(s.cues[13]);
});

it('keeps edits revisable, preserves a future move and honors inherited levels and operator colors', () => {
  const s = rig(),
    [a, b] = s.fixtures;
  a.enabled = false;
  s.cues = editTrackingBatch(s.cues, [
    { index: 0, id: a.id, owner: 'operator', operation: 'track', value: 0.32, attr: 'level', protect: false },
    { index: 0, id: a.id, owner: 'operator', operation: 'track', value: '#ff8200', attr: 'color' },
    { index: 2, id: b.id, owner: 'operator', operation: 'track', value: 0.17, attr: 'level' },
  ]);
  const first = applyCueLevels(s, 1, [value(1, 0.1), value(2, 0.2)], 'operator');
  expect(first.fixtures[0].enabled).toBe(false);
  expect(first.cues[1].tracking?.[a.id].level).toEqual({ kind: 'move', value: 0.1, owner: 'operator' });
  expect(first.cues[2].tracking?.[a.id].level).toEqual({ kind: 'restore', value: 0.32, owner: 'operator' });
  expect(first.cues[2].tracking?.[b.id]).toBe(s.cues[2].tracking?.[b.id]);
  const plan = buildPlan(first, pos, 'cue current levels 1=10.0001% 2=35');
  expect(plan.changes[0].fields[0].after).toContain('10.0001%');
  expect(trackingAt(plan.show.cues, plan.show.cues[1])?.get(a.id)).toMatchObject({
    level: 0.100001,
    color: '#ff8200',
  });
  expect(trackingAt(plan.show.cues, plan.show.cues[2])?.get(a.id)?.level).toBe(0.32);
  const final = applyCueLevels(first, s.cues.length - 1, [value(1, 0.8)], 'assistant');
  expect(final.cues).toHaveLength(s.cues.length);
  expect(final.cues.at(-1)?.tracking?.[a.id].level?.value).toBe(0.8);
});

it.each(['track', 'release'] as const)(
  'respects protected inherited %s instructions, rejecting the whole transaction',
  (operation) => {
    const s = rig(),
      id = s.fixtures[1].id;
    s.cues = editTracking(s.cues, { id, attr: 'level', index: 0, value: 0.3, operation, owner: 'operator' });
    expect(levelBlock(s, 1)(s.fixtures[1])).toMatch(/Protected/);
    for (const owner of ['operator', 'assistant'] as const)
      expect(() => applyCueLevels(s, 1, [value(1, 0), value(2, 1)], owner)).toThrow(/Protected/);
    expect(() => buildPlan(s, pos, 'cue 2 levels 1-3=50')).toThrow(/Protected/);
    expect(planContext(s, pos)).toContain('Eligible at current cue 2: 1, 3-36');
    expect(s.cues[1].tracking).toBeUndefined();
  },
);

it.each(['level', 'color'] as const)('blocks inherited cell %s ownership until released', (field) => {
  const s = createShow('strip120'),
    f = s.fixtures[0];
  const base = { id: f.id, owner: 'assistant' } as const;
  const attr = field === 'level' ? 'cell:2:level' : 'cell:2:color';
  s.cues = editTracking(s.cues, {
    ...base,
    attr,
    index: 0,
    operation: 'track',
    value: field === 'color' ? '#112233' : 0,
  });
  expect(() => applyCueLevels(s, 1, [value(1, 1)], 'operator')).toThrow(/cell/);
  expect(() => buildPlan(s, pos, 'cue current levels 1=10')).toThrow(/cell/);
  s.cues = editTracking(s.cues, { ...base, attr, index: 1, operation: 'release' });
  expect(levelBlock(s, 1)(f)).toBeUndefined();
  expect(applyCueLevels(s, 1, [value(1, 1)], 'operator').cues[1].tracking?.[f.id][attr]?.value).toBeNull();
});

it('requires a hardware intensity path or a complete additive mapping', () => {
  const s = rig();
  function mode(roles: Channel['role'][], cells = 1): Fixture {
    return {
      ...s.fixtures[0],
      ledCount: cells,
      personality: {
        manufacturer: 'Studio',
        name: 'Test',
        mode: 'Custom',
        cells,
        panRange: 540,
        tiltRange: 270,
        channels: roles.map((role, i) => ({
          role,
          name: role + i,
          ...(cells > 1 ? { cell: (i % cells) + 1 } : {}),
        })),
      },
    };
  }
  expect(levelMode(mode(['dimmer', 'cyan', 'magenta', 'yellow']))).toBe('Direct');
  expect(levelMode(mode(['white']))).toBe('Direct');
  expect(levelMode(mode(['dimmer', 'dimmer'], 2))).toBe('Direct');
  expect(levelMode(mode(['red', 'red', 'green', 'green', 'blue', 'blue'], 2))).toBe('RGB');
  expect(levelMode(mode(['red', 'red', 'green', 'green', 'blue'], 2))).toBeUndefined();
  expect(levelMode(mode(['cyan', 'magenta', 'yellow']))).toBeUndefined();
  s.fixtures[0] = mode(['red', 'green']);
  expect(() => applyCueLevels(s, 1, [value(1, 1)], 'assistant')).toThrow(/RGB/);
});

it('compresses continuous ranges and never returns an incomplete oversized draft', () => {
  expect(
    levelSteps(11, [value(6, 0.251234), ...Array.from({ length: 5 }, (_, i) => value(i + 1, 0.65))]),
  ).toEqual(['cue 12 levels 1-5=65 6=25.1234']);
  const maximum = Array.from({ length: 8192 }, (_, i) => value(i + 1, 1));
  expect(levelSteps(511, maximum)).toEqual(['cue 512 levels 1-8192=100']);
  expect(
    levelSteps(
      0,
      maximum.map((e) => value(e.fixture, e.fixture % 2)),
    ),
  ).toBeUndefined();
  for (const edits of [
    [],
    [value(1, 1), value(1, 0)],
    [value(0, 1)],
    [value(1, NaN)],
    [value(1, 1.1)],
    [value(1.5, 1)],
  ]) {
    expect(levelSteps(0, edits)).toBeUndefined();
    expect(() => applyCueLevels(rig(), 0, edits, 'operator')).toThrow();
  }
});

it.each([
  '1=101',
  '1=-1',
  '1=0.12345',
  '0=50',
  '2-1=10',
  '1=12 1=15',
  '1-3=10 3-4=15',
  '1-8192=0',
  '1=NaN',
  '1=5e1',
  '1=50+3',
  '1=4.0x',
  '1=30 only',
])('rejects invalid assignment %s', (token) => {
  const s = rig();
  expect(() => buildPlan(s, pos, 'cue current levels ' + token)).toThrow();
  expect(s.cues[1].tracking).toBeUndefined();
});

it('matches sequential tracking for mixed batch edits without changing the source, even on error', () => {
  const s = rig();
  const old = s.cues;
  const edit = (i: number, n: number, operation: Edit['operation'], value?: number): Edit => ({
    index: i,
    id: s.fixtures[n].id,
    attr: 'level',
    operation,
    value,
    owner: 'assistant',
  });
  const edits = [
    edit(0, 1, 'track', 0.2),
    edit(1, 1, 'only', 0.7),
    edit(1, 1, 'block'),
    edit(1, 0, 'track', 1),
    edit(1, 0, 'clear'),
    edit(2, 1, 'clear'),
    edit(2, 1, 'release'),
  ];
  const result = editTrackingBatch(old, edits);
  const separate = edits.reduce((cues, e) => editTracking(cues, e), old);
  expect(result).toEqual(separate);
  validateCueStack({ ...s, cues: result });
  expect(
    traceFixture(result, s.fixtures[1].id, 'level')
      .slice(0, 3)
      .map((t) => t?.value),
  ).toEqual([0.2, 0.7, null]);
  const saved = structuredClone(result);
  expect(() => editTrackingBatch(result, [...edits, edit(1, 0, 'track', -5)])).toThrow();
  expect(old.every((c) => !c.tracking)).toBe(true);
  expect(result).toEqual(saved);
});
