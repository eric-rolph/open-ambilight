import { describe, expect, it, vi } from 'vitest';
import { aiArc, arcContext } from '../arcPlan';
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

  it('carries a verified motif across 16-cue pages and bounds long-song context', async () => {
    const show = createShow('four');
    show.fixtures = [wall];
    show.duration = 512;
    show.cues = Array.from({ length: 512 }, (_, i) => ({
      ...show.cues[0],
      id: 'q' + i,
      time: i,
      name: 'Cue ' + i,
    }));
    const story = show.cues.map((_, i) => ({
      role: i === 399 ? 'return' : 'develop',
      target: 64,
      ...(i === 399 ? { anchor: 13 } : {}),
      accent: i + 0.423,
      reason: 'private observation',
    }));
    const batch = productionBatch(rig, 'matrix', ['fog'], { story, optics: {} });
    const targets = [...Array.from({ length: 16 }, (_, i) => i), 399];
    const request = vi.mocked(localRequest);
    request.mockClear();
    for (const ids of [targets.slice(0, 16), targets.slice(16)])
      request.mockResolvedValueOnce({
        title: 'Northern shore',
        story: 'Recall the blue motif.',
        looks: ids.map((i) => ({
          n: i + 1,
          ...neutralArc(),
          palette: 'glacier',
          level: 68,
          shape: 'echo',
          reason: 'Echo.',
        })),
        production: ids.map((i) => ({ ...v, n: i + 1, optic: 'inherit' })),
      });
    await aiArc(
      show,
      arcFallback(show),
      targets,
      'tide',
      'Bring back the opening motif.',
      new AbortController().signal,
      () => {},
      batch,
    );
    expect(request).toHaveBeenCalledTimes(2);
    const data = request.mock.calls[1][1] as {
      production: { story: unknown[]; reprises: unknown[] };
      cues: { n: number; palette: string }[];
    };
    expect(data.production.story).toHaveLength(48);
    expect(data.production.story).toContainEqual({
      n: 400,
      role: 'return',
      anchor: 14,
      target: 64,
      accent: 399.423,
    });
    expect(data.production.reprises).toEqual([{ n: 14, pattern: 'orbit', optic: 'inherit' }]);
    expect(data.cues.find((c) => c.n === 14)?.palette).toBe('glacier');
    expect(JSON.stringify(data)).not.toContain('private observation');
    expect(JSON.stringify(data).length).toBeLessThan(30000);
    expect(batch.choices.size).toBe(17);
  });

  it('refuses unsupported and malformed optical intent pages without leaking partial choices', () => {
    const story = [0, 1].map(() => ({ role: 'develop', target: 64, accent: 0 }));
    for (const bad of ['fan', 'halo', 'macro1', '1@reverse30', null, {}, [], true, '__proto__']) {
      const batch = productionBatch(rig, 'matrix', ['fog'], { story, optics: {} });
      expect(() =>
        batch.read(
          {
            production: [
              { ...v, optic: 'inherit' },
              { ...v, n: 2, optic: bad },
            ],
          },
          [0, 1],
        ),
      ).toThrow();
      expect(batch.choices.size).toBe(0);
    }
    expect(() => productionBatch(rig, 'matrix', [], { story, optics: { fan: 1 } })).toThrow();
    const show = createShow('four');
    const batch = productionBatch(rig, 'matrix', ['fog'], { story, optics: {} });
    expect(() => batch.contextFor(arcContext(show, arcFallback(show), [0]), [0])).toThrow();
    expect(() => batch.read({ production: [v] }, [0])).toThrow();
    expect(() =>
      productionBatch(rig, 'matrix', ['fog']).read({ production: [{ ...v, optic: 'fan' }] }, [0]),
    ).toThrow();
  });
});
