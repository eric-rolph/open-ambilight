import { describe, it, expect, afterEach, vi } from 'vitest';
import { createShow } from '../presets';
import { applySetSteps, directSet, suggestSet } from '../setDirection';
import { localRequest } from '../directorRequest';
import { buildPlan, planContext, suggestPlan } from '../showPlan';
import { hungOffset } from '../hanging';

vi.mock('../directorRequest', () => ({ localRequest: vi.fn() }));
afterEach(() => vi.resetAllMocks());
const signal = new AbortController().signal;
const here = { cue: 0, layer: 0, fixture: 0 };
function stage() {
  return applySetSteps(createShow('arena'), [
    'set add box Deck',
    'set add truss Top',
    'set 2 size 10 0.36 0.36',
  ]);
}
function solve(s: ReturnType<typeof stage>, text: string) {
  return applySetSteps(s, directSet(s, 1, text));
}
describe('Directing lighting positions', () => {
  it('uses numbered support positions, mixed units and local offsets through rotation', () => {
    const s = stage(),
      source = structuredClone(s);
    const text =
      'Hang fixtures 3, 1-2 on truss 2 with 30 cm inset and 0.5 m drop then raise truss 2 by 0.5 m';
    const commands = directSet(s, 0, text);
    expect(commands[0]).toBe('set 2 hang 3,1-2 inset 0.3 drop 0.5');
    const plan = buildPlan(s, here, commands.join('\n'));
    const d = plan.show;
    expect(plan.changes.filter((c) => c.type === 'fixture')).toHaveLength(3);
    expect(plan.changes.find((c) => c.type === 'set')?.fields).toContainEqual(
      expect.objectContaining({ label: 'Attached fixtures', after: '3, 1, 2' }),
    );
    expect(d.set![1].y).toBeCloseTo(s.set![1].y + 0.5);
    expect(d.fixtures[2].x * s.venue.width).toBeCloseTo(s.set![1].x - 4.7);
    const id = d.fixtures[0].id;
    const f = solve(d, 'Rotate it by 30 degrees then move fixture 1 left 30 cm');
    const offset = hungOffset(f, 1, id);
    expect(offset[0]).toBeCloseTo(-0.3);
    expect(offset[1]).toBeCloseTo(-0.5);
    expect(offset[2]).toBeCloseTo(0);
    expect(s).toEqual(source);
  });
  it('links in place and leaves fixtures on duplication, removal and release', () => {
    const s = stage(),
      p = buildPlan(s, here, 'set 2 link 1-3');
    expect(p.changes.map((c) => c.type)).toEqual(['set']);
    expect(p.show.fixtures).toEqual(s.fixtures);
    expect(solve(p.show, 'Duplicate it').set!.at(-1)?.hung).toBeUndefined();
    expect(solve(p.show, 'Detach all from it')).toEqual(s);
    expect(buildPlan(p.show, here, 'set 2 remove').show.fixtures).toEqual(s.fixtures);
    const removed = buildPlan(p.show, here, 'fixtures 2 remove').show;
    expect(solve(removed, 'Detach all from it').set![1].hung).toBeUndefined();
    expect(planContext(p.show, here)).toContain('carries 3 fixtures');
    expect(planContext(p.show, here)).not.toContain(s.fixtures[0].id);
  });
  it('produces a replayable line with a typed, quoted or implicitly selected destination', () => {
    const s = stage();
    const d = solve(s, 'Hang fixtures 1-4 on "Top"');
    expect(solve(s, 'Hang fixtures 1-4 on it')).toEqual(d);
    expect(solve(s, 'Hang lights 1-4 on truss 2')).toEqual(d);
    expect(solve(s, 'Space fixtures 1-4 across piece 2')).toEqual(d);
    const moved = solve(d, 'Position fixture 1 at -3, -0.1, 0.2');
    expect(hungOffset(moved, 1, d.fixtures[0].id)[2]).toBeCloseTo(0.2);
    expect(solve(moved, 'Hang all on it')).toEqual(d);
    expect(solve(d, 'Detach fixtures 1-3 from it').set![1].hung).toEqual([d.fixtures[3].id]);
  });
  it('rejects missing, conflicting or off-stage requests before editing a show', () => {
    const s = solve(stage(), 'Hang fixtures 1-3 on it');
    const source = structuredClone(s);
    for (const text of [
      'Hang fixtures 3-1 on it',
      'Hang fixtures 2 on piece 1',
      'Link fixtures 2 to truss 1',
      'Hang fixtures 1-3 on unknown',
      'Link fixtures 99 to it',
      'Raise it 20 m',
      'Hang fixtures 1-3 on it with 6 m inset',
      'Move fixture 2 to the left',
      'Lower fixture 2 to the floor',
      'Move fixture 5 left 1 m',
      'Detach fixtures 1-5 from it',
    ]) {
      expect(() => solve(s, text), text).toThrow();
    }
    expect(() => applySetSteps(s, ['set 2 anchor fixture 3'])).toThrow();
    expect(() => applySetSteps(s, ['set 2 name Test', 'master 100%'])).toThrow();
    expect(s).toEqual(source);
  });
  it('directs a rig from the assistant, appending exact follow-ups locally', async () => {
    const s = createShow('arena');
    const first = await suggestPlan('Build an 8 m truss then hang fixtures 2-7 on it', s, here, '', signal);
    const second = await suggestPlan('Raise truss 1 by 10 cm', s, here, first, signal);
    expect(second.startsWith(first + '\n')).toBe(true);
    expect(buildPlan(s, here, second).show.set![0].hung).toHaveLength(6);
    expect(localRequest).not.toHaveBeenCalled();
  });
  it('keeps model choice to proposed visible layouts without sending fixture IDs or patch data', async () => {
    const s = stage();
    const brief = 'Hang fixtures 1-8 on it for a tight vocal group';
    const model = vi.mocked(localRequest);
    model.mockResolvedValue({ layout: 2 });
    const generated = vi.fn();
    const result = await suggestSet(s, 1, brief, signal, generated);
    expect(result).toEqual(['set 2 hang 1-8 inset 3 drop 0.5']);
    expect(generated).toHaveBeenCalledWith(result);
    const input = model.mock.calls[0][1] as { brief: string; context: string };
    expect(input.brief).toBe('a tight vocal group');
    expect(input.context).toContain('Hanging v1');
    expect(input.context).not.toContain(s.fixtures[0].id);
    expect(JSON.parse(input.context.split('\n')[1]).layouts).toHaveLength(3);
    expect(await suggestSet(s, 1, 'Hang fixtures 1-8 on it for a wide low-hanging group', signal, generated)).toEqual([
      'set 2 hang 1-8 inset 0.4 drop 1',
    ]);
    expect(generated).toHaveBeenCalledTimes(1);
    expect(model).toHaveBeenCalledTimes(1);
    for (const bad of [{ layout: true }, { layout: 10 }, { layout: '1' }, { commands: ['set 2 remove'] }]) {
      model.mockResolvedValue(bad);
      await expect(suggestSet(s, 1, brief, signal)).rejects.toThrow();
    }
    expect(s.set![1].hung).toBeUndefined();
  });
});
