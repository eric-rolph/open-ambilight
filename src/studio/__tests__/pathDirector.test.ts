import { describe, expect, it, vi, beforeEach } from 'vitest';
import { localRequest } from '../directorRequest';
import { validateFocusPath } from '../focusPath';
import { askPath, directPath, makePath, pathPresets, type PathPreset } from '../pathDirector';

vi.mock('../directorRequest', () => ({ localRequest: vi.fn() }));
const request = vi.mocked(localRequest);
const ctx = { venue: { width: 20, height: 10, depth: 5 }, bpm: 120, duration: 8, selected: 1 };
const cross = makePath('cross', ctx);
const edit = (s: string) => directPath(cross, s, ctx);

describe('Focus path directions', () => {
  it('gives each preset a playable cue-length phrase in a normalized venue', () => {
    for (const preset of Object.keys(pathPresets) as PathPreset[]) {
      const path = makePath(preset, ctx);
      expect(() => validateFocusPath(path)).not.toThrow();
      expect(path.active).toBe(true);
      expect(path.keys.at(-1)?.time).toBe(8);
      expect(edit(pathPresets[preset])).toEqual(path);
      expect(makePath(preset, { ...ctx, duration: 0.001 }).keys.at(-1)?.time).toBe(0.04);
    }
    const round = makePath('return', ctx).keys;
    expect(round[0].x).toEqual(round.at(-1)?.x);
    expect(makePath('refrain', ctx).keys[0].y).toBeGreaterThan(makePath('refrain', ctx).keys.at(-1)!.y);
  });
  it('uses metres, the audience perspective, one-based marks and outgoing curves', () => {
    const p = edit(
      'Move key 2 upstage 1 m, move selected left 0.5 metres then key 2 raise 0.5 m; key 2 hold',
    );
    expect(p.keys[1]).toMatchObject({ time: 4, x: 0.475, curve: 'hold' });
    expect(p.keys[1].depth).toBeCloseTo(0.54);
    expect(p.keys[1].y).toBeCloseTo(0.82);
    expect(p.keys[0]).toEqual(cross.keys[0]);
    expect(edit('key 2 to 4 1 3').keys[1]).toMatchObject({ x: 0.2, y: 0.9, depth: 0.6 });
    expect(edit('Move key 2 0.5 meters downstage').keys[1].depth).toBeCloseTo(0.24);
    expect(edit('Lower 0.3m').keys[0].y).toBeCloseTo(0.9);
  });
  it('preserves ascending times and arithmetically reverses the correct segments', () => {
    const mixed = edit('key 2 at 4 beats, first linear, last hold');
    const p = directPath(mixed, 'Reverse', ctx);
    expect(p.keys.map((k) => k.time)).toEqual([0, 6, 8]);
    expect(p.keys.map((k) => k.curve)).toEqual(['smooth', 'linear', 'hold']);
    expect(directPath(p, 'Reverse', ctx)).toEqual(mixed);
    expect(edit('Key 2 earlier 1.5 s').keys[1].time).toEqual(2.5);
    expect(edit('cross stage over 8 beats').keys.at(-1)?.time).toBe(4);
    expect(edit('Over 6s and then half speed').keys.at(-1)?.time).toBe(12);
    expect(edit('double speed, fit cue')).toEqual(cross);
  });
  it('scales around the current bounds, respects inactive layers and supports editable custom traces', () => {
    const p = directPath({ ...cross, active: false }, 'Trace 10/25 30/80 50/25, widen 20%', ctx);
    expect(p.active).toBe(false);
    expect(p.keys[0].x).toBeCloseTo(0.06);
    expect(p.keys.at(-1)?.x).toBeCloseTo(0.54);
    expect(p.keys.map((k) => k.depth)).toEqual([0.25, 0.8, 0.25]);
    expect(edit('Mirror').keys[0].x).toBeCloseTo(cross.keys.at(-1)!.x);
    expect(edit('Mirror depth').keys[0].depth).toBeCloseTo(0.66);
  });
  it('rejects unrecognized actions, out-of-bounds measurements and invalid times atomically', () => {
    const baseline = structuredClone(cross);
    for (const input of [
      'mirror; key 2 upstage 30 m',
      'over 4000 s',
      'key 3 at 1 s',
      'key 4 left 1 m',
      'first at 1s',
      'widen 200%',
      'trace 100/50 120/40',
      '-1.2',
      'enable output',
      '',
      'Mirror\n'.repeat(25),
    ]) {
      expect(() => edit(input), input).toThrow();
    }
    expect(cross).toEqual(baseline);
  });
});

describe('Focus path model requests', () => {
  beforeEach(() => request.mockReset());
  it('keeps precise local edits and explicit errors away from model providers', async () => {
    expect((await askPath(cross, 'Over 8 beats', ctx)).path.keys[1].time).toBe(2);
    await expect(askPath(cross, 'raise 99 m', ctx)).rejects.toThrow();
    await expect(askPath(cross, 'Make key 4 more central', ctx)).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
  it('sends only a sampled path and applies AI directions through the same parser', async () => {
    const trace = 'trace ' + Array(128).fill('20/60').join(' ');
    const dense = edit(trace);
    request.mockResolvedValueOnce({ commands: ['key 62 raise 0.25 m'] });
    const result = await askPath(dense, 'Make key 62 a little higher', { ...ctx, selected: 68 });
    expect(result.commands).toBe('key 62 raise 0.25 m');
    expect(result.path.keys[61].y).toBeCloseTo(dense.keys[61].y - 0.025);
    expect(result.path.keys[62]).toEqual(dense.keys[62]);
    const [route, input] = request.mock.calls[0];
    expect(route).toBe('direct');
    const context = (input as { context: string }).context;
    expect(context.startsWith('Focus path v1\n')).toBe(true);
    expect(context.length).toBeLessThan(1400);
    const data = JSON.parse(context.split('\n')[1]);
    expect(Object.keys(data).sort()).toEqual(['bpm', 'count', 'duration', 'marks', 'selected', 'size']);
    expect(data.marks.map((m: number[]) => m[0])).toEqual(expect.arrayContaining([1, 62, 69, 128]));
  });
  it('rejects malformed responses and ignores a cancelled generation', async () => {
    for (const commands of [[], ['Mirror\nReverse'], ['Patch fixture 5'], ['Left 500 m'], [null]]) {
      request.mockResolvedValueOnce({ commands });
      await expect(askPath(cross, 'Give the path some character', ctx)).rejects.toThrow();
    }
    const controller = new AbortController();
    request.mockImplementationOnce(async () => {
      controller.abort();
      return { commands: ['mirror'] };
    });
    await expect(askPath(cross, 'Make this contemplative', ctx, controller.signal)).rejects.toThrow();
  });
});
