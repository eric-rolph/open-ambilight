import { describe, expect, it, vi } from 'vitest';
import { aiArc } from '../arcPlan';
import { arcFallback } from '../arcMusic';
import { inventory } from '../equipment';
import { localRequest } from '../directorRequest';
import { createShow, fixture } from '../presets';
import { productionBatch } from '../productionModel';
import { neutralArc } from '../arcLook';
import { compileProduction, directProduction } from '../productionScore';

vi.mock('../directorRequest', () => ({ localRequest: vi.fn() }));
const wall = fixture('matrix', 'center', 0.5, 0.5, 0.5, { ledCount: 20 });
const rig = inventory([wall]);
const v = { n: 1, pattern: 'orbit', effect: 'fog', motif: 'diamond', formation: 'line' };

describe('Joint AI production choices', () => {
  it('passes anonymous counts with the selected feed, verifies target scope and uses a shared palette and timing', async () => {
    const show = createShow('four');
    show.fixtures = [wall];
    delete show.effects;
    const batch = productionBatch(rig, 'matrix', ['fog']);
    const meters = arcFallback(show);
    const request = vi.mocked(localRequest);
    request.mockResolvedValueOnce({
      title: 'Midnight',
      story: 'Sweep the wall in time.',
      looks: [
        { n: 1, ...neutralArc(), palette: 'orchid', level: 73, shape: 'swell', reason: 'An open phrase.' },
      ],
      production: [v],
    });
    const result = await aiArc(
      show,
      meters,
      [0],
      'noir',
      'Give the wall a slow orbit.',
      new AbortController().signal,
      () => {},
      batch,
    );
    const data = request.mock.calls[0][1] as { production: object };
    expect(data.production).toEqual({
      surface: 'matrix',
      kit: ['fog'],
      equipment: [expect.objectContaining({ units: 1, pixels: 1, pan: 0 })],
    });
    expect(JSON.stringify(data.production)).not.toContain(wall.name);
    const plan = directProduction(show, meters, result.show, 'matrix', ['fog']);
    for (const [i, row] of plan.entries()) row.use = i === 0;
    Object.assign(plan[0], batch.choices.get(0));
    const { show: next } = compileProduction(
      show,
      plan,
      { lighting: true, pixels: true, replacePixels: false, projection: false, effects: true, match: false },
      ['fog'],
    );
    expect(next.cues[0].pixels).toMatchObject({ pattern: 'orbit', palette: 'orchid', level: 73 });
    expect(next.effects?.[0]).toMatchObject({ kind: 'fog', start: 0 });
    expect(next.cues[0].arc).toMatchObject({ level: 73, motion: 0, width: 100 });
    expect(next.cues[1]).toEqual(show.cues[1]);
  });
  it('rejects stale targets, new devices, missing rows and extra controls before offering a draft', () => {
    for (const bad of [
      { effect: 'laser' },
      { pattern: '__proto__' },
      { formation: 'other' },
      { n: 1 },
      { n: 3 },
      { output: 'go' },
    ]) {
      const batch = productionBatch(rig, 'matrix', ['fog']);
      expect(() => batch.read({ production: [v, { ...v, n: 2, ...bad }] }, [0, 1])).toThrow();
      expect(batch.choices.size).toBe(0);
    }
    const blank = productionBatch(rig, undefined, []);
    expect(() => blank.read({ production: [{ ...v, effect: 'none' }] }, [0])).toThrow();
    expect(() => blank.read({ production: [] }, [0])).toThrow();
    blank.read({ production: [{ ...v, pattern: 'none', effect: 'none' }] }, [0]);
    expect(blank.choices.get(0)?.pattern).toBeUndefined();
  });
});
