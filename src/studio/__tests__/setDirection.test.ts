import { afterEach, describe, expect, it, vi } from 'vitest';
import { createShow } from '../presets';
import { buildPlan } from '../showPlan';
import { directSet, setFocus, suggestSet } from '../setDirection';
import { createPiece, origin, triangles, type SetPiece } from '../scenic';
import { localRequest } from '../directorRequest';
import type { Show } from '../model';

vi.mock('../directorRequest', () => ({ localRequest: vi.fn() }));
afterEach(() => vi.resetAllMocks());
const pos = { cue: 0, layer: 0, fixture: 0 };
function setup(...kinds: SetPiece['kind'][]) {
  const show = createShow();
  show.set = kinds.map((kind) => createPiece(kind, show.venue));
  return show;
}
const solve = (show: Show, message: string, index = 0) =>
  buildPlan(show, pos, directSet(show, index, message).join('\n')).show;
function extremes(show: Show, index: number, axis: number) {
  const p = show.set![index];
  const center = origin(p, show.venue, new Map(show.fixtures.map((f) => [f.id, f])))!;
  const v: number[] = [];
  triangles(p, center, (a, b, c) => v.push(a[axis], b[axis], c[axis]));
  return [Math.min(...v), Math.max(...v)];
}

describe('Set directions in the Show assistant', () => {
  it('replays followups against the proposed set, preserving other draft edits and the original show', () => {
    const original = setup('truss');
    const text = ['cue 1 fade 0.75', ...directSet(original, -1, 'Add an 8 m truss named Crossbar')].join(
      '\n',
    );
    const a = buildPlan(original, pos, text).show;
    const initial = a.set![1].y;
    const steps = directSet(a, setFocus(a, text), 'Move that truss up another 0.5m');
    const plan = buildPlan(original, pos, [text, ...steps].join('\n'));
    expect(plan.show.set![1]).toMatchObject({ name: 'Crossbar', y: initial + 0.5, width: 8 });
    expect(plan.show.set![0]).toEqual(original.set![0]);
    expect(plan.changes.some((c) => c.type === 'cue')).toBe(true);
    expect(a.set![1].y).toBe(initial);
    expect(original.set).toHaveLength(1);
    expect(setFocus(plan.show, [text, ...steps].join('\n'))).toBe(1);
  });
  it('keeps a resized deck piece grounded and converts mixed units', () => {
    const s = solve(setup(), 'Add a riser then make it 300 by 75 by 250 cm and make it 3 inches taller');
    const p = s.set![0];
    expect(p.width).toBeCloseTo(3);
    expect(p.height).toBeCloseTo(0.75 + 3 * 0.0254);
    expect(p.depth).toBeCloseTo(2.5);
    expect(extremes(s, 0, 1)[0]).toBeCloseTo(0);
    const moved = solve(s, 'Move it 2 feet left then shift it upstage 30 cm');
    expect(moved.set![0].x).toBeCloseTo(p.x - 0.6096);
    expect(moved.set![0].z).toBeCloseTo(p.z + 0.3);
  });
  it('places a copied, rotated truss using rendered bounds', () => {
    const s = solve(
      setup('truss'),
      'Duplicate it, then rotate it 90 degrees around Z and ground it then align it to the left of the stage',
    );
    expect(s.set![0].roll).toBe(0);
    expect(s.set![1].roll).toBe(90);
    expect(extremes(s, 1, 1)[0]).toBeCloseTo(0);
    expect(extremes(s, 1, 0)[0]).toBeCloseTo(0);
    expect(setFocus(s, 'set 1 duplicate')).toBe(1);
    expect(setFocus(s, 'set 1 remove')).toBe(-1);
  });
  it('sets absolute stage coordinates for attached pieces, then centers along X and Z only', () => {
    const s = setup('panel', 'truss');
    s.set![0].fixtureId = s.fixtures[0].id;
    const placed = solve(s, 'Place it at 4, 5, 6 m');
    for (let axis = 0; axis < 3; axis++) {
      const [lo, hi] = extremes(placed, 0, axis);
      expect((lo + hi) / 2).toBeCloseTo(axis + 4);
    }
    const next = solve(placed, 'Align it with piece 2');
    for (const axis of [0, 2]) {
      const [lo, hi] = extremes(next, 0, axis);
      expect((lo + hi) / 2).toBeCloseTo(axis === 0 ? s.venue.width / 2 : s.venue.depth / 2);
    }
    expect(next.set![0].y).toBe(placed.set![0].y);
  });
  it('aligns with another piece in world space without breaking a fixture anchor', () => {
    const s = setup('panel', 'truss');
    s.set![0].fixtureId = s.fixtures[0].id;
    s.set![0].pitch = 32;
    const next = solve(s, 'Align its top with piece 2 then align it to the back');
    expect(extremes(next, 0, 1)[1]).toBeCloseTo(extremes(next, 1, 1)[1]);
    expect(extremes(next, 0, 2)[1]).toBeCloseTo(s.venue.depth);
    expect(next.set![0].fixtureId).toBe(s.fixtures[0].id);
    expect(next.fixtures).toEqual(s.fixtures);
  });
  it('targets a numbered or named piece, leaves ambiguous directions uncommitted and rejects extra commands', () => {
    const s = setup('box', 'box');
    s.set![1].name = 'Bass deck';
    expect(solve(s, 'Paint "Bass deck" violet').set![1].color).toBe('#9034ff');
    expect(solve(s, 'Make piece 2 1 m wider').set![1].width).toBeCloseTo(s.set![1].width + 1);
    expect(() => directSet(s, 0, 'Raise the platform 1 m')).toThrow('Several');
    expect(() => directSet(s, -1, 'Raise it 1 m')).toThrow('Choose');
    expect(() => directSet(s, 0, 'Duplicate it then align it with piece 99')).toThrow();
    expect(() => directSet(s, 0, 'Add a truss named Test\nset clear')).toThrow();
    expect(() => directSet(s, 0, 'Make it 2000 m tall')).toThrow();
    expect(s.set).toHaveLength(2);
  });
  it('can align and recolor an imported mesh without replacing its triangles', () => {
    const s = setup('mesh');
    s.set![0].name = 'Cabinet.obj';
    s.set![0].mesh = { vertices: [-0.5, -0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5], indices: [0, 1, 2] };
    const next = solve(s, 'Center it and ground it then paint it #abcdef');
    expect(next.set![0].mesh).toEqual(s.set![0].mesh);
    expect(next.set![0].color).toBe('#abcdef');
  });
});
describe('AI direction on one set piece', () => {
  it('retains unrequested dimensions and rejects unrelated motion from a real model response', async () => {
    const s = solve(setup(), 'Add an 8 m truss and move that piece up 50 cm');
    vi.mocked(localRequest).mockResolvedValue({
      commands: [
        'set 1 position 11 8.5 4.5',
        'set 1 size 9 0.76 0.36',
        'set 1 rotation 0 0 0',
        'set 1 color #8c2eae',
      ],
    });
    const generated = vi.fn();
    const changes = await suggestSet(
      s,
      0,
      'Make it violet and widen by one metre for a dance track',
      new AbortController().signal,
      generated,
    );
    expect(changes).toEqual(['set 1 size 9 0.36 0.36', 'set 1 color #8c2eae']);
    expect(generated).toHaveBeenCalledWith(['set 1 color #8c2eae']);
  });
  it('discards unchanged controls and preserves X and Z when only lifting', async () => {
    const s = setup('box');
    vi.mocked(localRequest).mockResolvedValue({ commands: ['set 1 position 3 2 1', 'set 1 size 5 0.6 3'] });
    const changes = await suggestSet(s, 0, 'Raise it to 2 m, keep the size', new AbortController().signal);
    const { x, z } = s.set![0];
    expect(changes).toEqual([`set 1 position ${x} 2 ${z}`]);
  });
  it('sends only geometry and the request, including staged edits outside the first ten pieces', async () => {
    const s = setup(...Array<SetPiece['kind']>(12).fill('panel'));
    s.set![11].name = 'Do not share.obj';
    const next = solve(s, 'Make it 7 m wide', 11);
    const signal = new AbortController().signal;
    vi.mocked(localRequest).mockResolvedValue({ commands: ['set 12 color ice', 'set 12 size 7 4 1'] });
    const changes = await suggestSet(next, 11, 'Help the backdrop feel wintry', signal);
    const [, input, sentSignal] = vi.mocked(localRequest).mock.calls[0];
    expect(sentSignal).toBe(signal);
    expect(input).toMatchObject({
      task: 'plan',
      brief: expect.stringContaining('piece 12'),
      context: expect.stringContaining('size 7 '),
    });
    expect(JSON.stringify(input)).not.toContain('Do not share');
    expect(changes).toEqual(['set 12 color ice', 'set 12 size 7 4 1']);
    expect(next.set![11].height).toBe(s.set![11].height);
  });
  it.each([
    'set clear',
    'set 1 remove',
    'set 1 anchor fixture 1',
    'set 2 color ice',
    'cue 1 fade 1',
    'set 1 position 2 3 4\nset clear',
    'set 1 color blue',
    'set 1 size 1 -2 3',
  ])('rejects an unsafe, off-target or duplicate step %s', async (line) => {
    vi.mocked(localRequest).mockResolvedValue({ commands: ['set 1 color amber', line] });
    await expect(
      suggestSet(setup('box', 'panel'), 0, 'Make it warmer', new AbortController().signal),
    ).rejects.toThrow();
  });
  it('discards a stale answer even if transport returns after cancellation', async () => {
    const task = new AbortController();
    vi.mocked(localRequest).mockImplementation(async () => {
      task.abort();
      return { commands: ['set 1 color amber'] };
    });
    await expect(suggestSet(setup('box'), 0, 'Warmer', task.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});
