import { describe, it, expect } from 'vitest';
import { createShow } from '../presets';
import { validateShow } from '../model';
import { addPart, editPart, movePart, toggleLane, releasePartWindows } from '../partsDesk';
import { editTiming } from '../timingPlan';
import { laneBounds, wallWindow, readTiming, snapshot, timingCsv, modifyTiming } from '../timingDesk';
import { scoreParts } from '../partScore';
import { partStudy } from '../partStudy';
import { cueDuration, fixtureTiming, progress, validateTransition } from '../transition';
import { createStackDemo } from '../stackRecipes';
import { balanceDemo } from '../balanceTools';
import { packageDemo } from '../patchDesk';

describe('Cue parts desk', () => {
  it('splits a bank in patch order and preserves other parts in one immutable range edit', () => {
    const s = editTiming(
      createShow(),
      [1, 2],
      'part 6 4-6,1-2 pan 1 3 smooth name Sweep\npart 1 all color 1 0 hold',
    );
    const initial = structuredClone(s);
    const { show, number } = addPart(s, [1, 2], 6);
    expect(number).toBe(2);
    const p = show.cues[1].transition!.parts!;
    expect(p.map((r) => r.number)).toEqual([1, 2, 6]);
    expect(p[1].fixtures).toEqual([4, 5].map((i) => s.fixtures[i].id));
    expect(p[2].fixtures).toEqual([0, 1, 3].map((i) => s.fixtures[i].id));
    expect(p[1].lanes).toEqual(['pan']);
    expect(p[1].duration).toBe(3);
    expect(p[1].lanes).not.toBe(p[2].lanes);
    expect(s).toEqual(initial);
    expect(validateShow(show)).toBe(show);
  });
  it('protects existing owners and rejects invalid batches with no partial changes', () => {
    const s = editTiming(createShow(), [1, 2], 'part 2 all position 1 1\npart 3 1 zoom 0 2');
    const snapshot = structuredClone(s);
    expect(() => editPart(s, [1, 2], 3, (p) => toggleLane(p, 'pan'))).toThrow(/fixture 1 belongs to part 2/);
    expect(() => editPart(s, [1, 0], 2, () => undefined)).toThrow(/Cue 1/);
    expect(() => editPart(s, [1], 3, (p) => ({ ...p, number: 2 }))).toThrow(/already/);
    expect(() => addPart(s, [1], 3)).toThrow(/at least two/);
    expect(() =>
      modifyTiming(s, [1], (t) => ({ ...t, parts: [{ ...t.parts![0], fixtures: ['unknown'] }] })),
    ).toThrow(/fixture/i);
    expect(s).toEqual(snapshot);
  });
  it('edits a concrete attribute without losing other members when releasing individual timing', () => {
    const s = editTiming(
      createShow(),
      [1],
      'part 1 1 pan,iris 1 1\nfixture 1 position 10 75 in\nfixture 1 beam 22 68 smooth\nfixture 1 gobo 60 60 hold',
    );
    const id = s.fixtures[0].id;
    const next = releasePartWindows(s, [1], 1);
    const row = next.cues[1].transition!.individual![id];
    expect(row.pan).toBeUndefined();
    expect(row.iris).toBeUndefined();
    expect(row.tilt).toEqual({ start: 0.1, end: 0.75, ease: 'in' });
    expect(row.zoom).toEqual({ start: 0.22, end: 0.68, ease: 'smooth' });
    expect(row.framing).toEqual(row.zoom);
    expect(row.frost).toEqual(row.zoom);
    expect(row.gobo).toEqual({ start: 0.6, end: 0.6, ease: 'hold' });
    expect(s.cues[1].transition!.individual![id].beam).toBeDefined();
    expect(next.cues[1].transition!.parts).toEqual(s.cues[1].transition!.parts);
  });
  it('keeps handles ordered, snaps around GO and preserves fractional duration when moving', () => {
    const s = editTiming(createShow(), [1], 'part 1 1 up 1.5 3 smooth');
    const p = s.cues[1].transition!.parts![0];
    expect(movePart(p, 'start', 1.14, 0.25)).toMatchObject({ delay: 2.75, duration: 1.75 });
    expect(movePart(p, 'end', -5, 0.5).duration).toBe(0);
    expect(movePart(p, 'start', 20, 0)).toMatchObject({ delay: 4.5, duration: 0 });
    expect(movePart({ ...p, duration: 0.1234567 }, 'move', 0.4, 0.5)).toMatchObject({
      delay: 2,
      duration: 0.1234567,
    });
    expect(movePart({ ...p, delay: 120, duration: 120 }, 'start', -20, 1)).toMatchObject({
      delay: 120,
      duration: 120,
    });
    expect(() => movePart(p, 'start', NaN, 1)).toThrow();
  });
  it('fills unassigned fixtures without copying a part over a prior assignment', () => {
    const s = editTiming(createShow(), [2], 'part 2 1-3 color 0 1');
    const { show, number } = addPart(s, [2]);
    expect(number).toBe(1);
    expect(show.cues[2].transition!.parts![0].fixtures).toEqual(s.fixtures.slice(3).map((f) => f.id));
    const part = show.cues[2].transition!.parts![0];
    expect(toggleLane(toggleLane(toggleLane(part, 'pan'), 'tilt'), 'position').lanes).toEqual([
      'color',
      'position',
    ]);
    expect(() => toggleLane(part, 'color')).toThrow();
  });
  it('keeps fixtures on a combined ruler for the whole transition including a zero base', () => {
    const s = editTiming(
      createShow(),
      [1],
      'fade 0 seconds\npart 1 1 position 1 2 in\npart 2 1 iris 3 2 linear\nfixture 1 tilt 0 50 out',
    );
    const c = s.cues[1],
      f = s.fixtures[0];
    for (let i = 0; i <= 100; i++) {
      const timing = fixtureTiming(c.transition!, i / 100, f, 0, s.fixtures.length, c.fade);
      for (const k of ['pan', 'tilt', 'iris', 'zoom'] as const) {
        const w = wallWindow(c, f.id, k, laneBounds(s, c, k, 0));
        expect(progress(w, i / 100)).toBeCloseTo(timing.detail![k], 6);
      }
    }
  });
  it('lets a solo strip travel through pixels inside a delayed part without affecting motors', () => {
    const s = editTiming(createShow('strip120'), [1], 'wave forward 50\npart 1 all up,position 1 2 smooth');
    const c = s.cues[1];
    expect(laneBounds(s, c, 'up', 0, 119)).toEqual({ start: 0.5, end: 1, ease: 'smooth' });
    expect(laneBounds(s, c, 'up', 0, 0)).toEqual({ start: 0, end: 0.5, ease: 'smooth' });
    expect(laneBounds(s, c, 'pan', 0, 119)).toEqual({ start: 0, end: 1, ease: 'smooth' });
  });
  it('uses part timing even across split families in the production timing CSV', () => {
    const s = editTiming(
      createShow(),
      [1],
      'fade 2 seconds\npart 1 1 pan 2 4 smooth name Upper sweep\nfixture 1 position 25 75 smooth',
    );
    const csv = timingCsv(s).split('\r\n');
    expect(csv.some((row) => row.includes('"Pan","smooth","Individual",0,3,2,5,"Override · Part 1"'))).toBe(
      true,
    );
    expect(csv.some((row) => row.includes('"Tilt","smooth","Individual",0,0.5,1,1.5,"Override"'))).toBe(true);
  });
  it('keeps an oversized patch mask in a timing file only with matching IDs', () => {
    const show = packageDemo(balanceDemo().show);
    const s = editTiming(show, [3], 'part 1 all up 1 2\npart 2 all down 0 0');
    const payload = JSON.stringify(snapshot(s.cues[3]));
    expect(payload.length).toBeGreaterThan(16384);
    expect(readTiming(payload, new Set(show.fixtures.map((f) => f.id)))).toEqual(snapshot(s.cues[3]));
    expect(() => readTiming(payload, new Set(['missing']))).toThrow();
  });
  it('uses a hard downbeat and sustained movement in a drop, preserves assigned values and fits short cues', () => {
    const s = createShow('amphitheatre');
    const cue = s.cues[1];
    cue.notes = 'Drop · Bass return';
    s.cues[2].time = cue.time + 0.3;
    const before = structuredClone(s);
    const parts = scoreParts(s, 1);
    expect(parts[0]).toMatchObject({ duration: 0, delay: 0, lanes: ['color', 'up', 'down'] });
    expect(parts.at(-1)!.duration).toBe(0.3);
    expect(s).toEqual(before);
    cue.notes = 'Breakdown';
    expect(scoreParts(s, 1)[0].duration).toBeGreaterThan(0);
    expect(() => validateTransition({ parts: scoreParts(s, 1) })).not.toThrow();
  });
  it.each(['festival', 'strip'])(
    'prepares the %s rehearsal with the ten-beat finish and live Follow',
    (rig) => {
      const base = rig === 'strip' ? createStackDemo('strip120') : packageDemo(balanceDemo().show);
      const s = partStudy(base);
      const c = s.cues[3];
      expect(cueDuration(c)).toBe(4.6875);
      expect(c.fade).toBe(0.9375);
      expect(c.transition!.parts!.length).toBe(rig === 'strip' ? 3 : 4);
      expect(s.cues[4].trigger).toEqual({ kind: 'follow', value: 2.8125 });
      expect(validateShow(s)).toBe(s);
      expect(base.cues[3].transition?.parts).toBeUndefined();
    },
  );
});
