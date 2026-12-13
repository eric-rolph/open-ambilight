import { describe, it, expect } from 'vitest';
import { createShow, fixture } from '../presets';
import { validateShow, type Show } from '../model';
import {
  editIndividuals,
  timeSelection,
  numberList,
  timingSource,
  fanTime,
  individualStudy,
} from '../individualTime';
import { laneBounds, timingCsv, readTiming, snapshot, modifyTiming, timingBrief } from '../timingDesk';
import { fixtureTiming, progress } from '../transition';
import { editTiming } from '../timingPlan';

function base() {
  const show = createShow();
  show.fixtures = [0.1, 0.3, 0.5, 0.7, 0.9].map((x, i) => ({
    ...fixture('moving_head', 'truss'),
    x,
    id: 'id-' + i,
    name: 'Test ' + i,
  }));
  show.cues[1].transition = {
    order: 'left',
    stagger: 0.4,
    groups: { truss: { start: 0.2, end: 0.9 } },
    position: { start: 0.2, end: 0.6, ease: 'out' },
  };
  return show;
}
const row = { start: 0.17, end: 0.59, ease: 'in' } as const;
describe('Individual timing desk', () => {
  it('sorts the selection in patch order and rejects partial or missing ranges', () => {
    const s = base();
    const list = timeSelection(s, '3, 1-2,5,3');
    expect(list).toEqual([0, 1, 2, 4]);
    expect(numberList(s, list)).toBe('1-3,5');
    for (const text of ['', '0', '-1', '2-99', '2-1', '8', '2,,4'])
      expect(() => timeSelection(s, text)).toThrow();
    expect(timingBrief(s, 1, [1], '1-3,5')).toContain('"selection":"1-3,5"');
  });
  it('matches programmed target curves on the combined ruler including direct, inherited and family timing', () => {
    let s = editIndividuals(base(), [1], [1, 2, 3], 'pan', () => row);
    s = editIndividuals(s, [1], [1, 2, 3], 'beam', () => ({ ...row, ease: 'hold' }));
    s = editIndividuals(s, [1], [2], 'iris', () => ({ ...row, end: 0.25 }));
    const c = s.cues[1],
      t = c.transition!;
    expect(timingSource(t, 'id-2', 'tilt')).toBe('Inherited');
    expect(timingSource(t, 'id-2', 'frost')).toBe('Family');
    expect(timingSource(t, 'id-2', 'iris')).toBe('Individual');
    for (let i = 0; i < 5; i++)
      for (const key of ['pan', 'tilt', 'iris', 'frost', 'zoom', 'framing', 'gobo'] as const) {
        const w = laneBounds(s, c, key, i);
        for (const at of [0, 0.15, 0.17, 0.2, 0.25, 0.38, 0.59, 0.7, 1]) {
          const sample = fixtureTiming(t, at, s.fixtures[i], i, 5);
          const x = sample.detail?.[key] ?? (key === 'pan' || key === 'tilt' ? sample.position : sample.beam);
          expect(x).toBeCloseTo(progress(w, at), 7);
        }
      }
    const cleared = editIndividuals(s, [1], [2], 'iris');
    expect(laneBounds(cleared, cleared.cues[1], 'iris', 2).ease).toBe('hold');
    const reset = editIndividuals(cleared, [1], [1, 2, 3], 'all');
    expect(reset.cues[1].transition?.individual).toBeUndefined();
    expect(t.individual!['id-2'].iris?.end).toBe(0.25);
  });
  it('keeps different incoming values and performs an atomic batch edit', () => {
    const s = base();
    s.cues[2].transition = { position: { start: 0.2, end: 0.7, ease: 'in' } };
    const d = editIndividuals(s, [1, 2], [1, 2], 'pan', (w) => ({ ...w, start: 0.1 }));
    expect(d.cues[1].transition?.individual?.['id-1'].pan?.ease).toBe('out');
    expect(d.cues[2].transition?.individual?.['id-1'].pan?.ease).toBe('in');
    expect(d.cues[1].layers).toBe(s.cues[1].layers);
    const before = structuredClone(d);
    expect(() =>
      editIndividuals(d, [1, 2], [1, 2], 'pan', (w, q, n) => ({
        ...w,
        start: q === d.cues[2] && n === 2 ? 1 : 0.01,
      })),
    ).toThrow();
    expect(d).toEqual(before);
  });
  it('fans only the chosen row over actual selected positions and supports hard edges', () => {
    const s = base();
    const out = fanTime(s, [1], [1, 2, 3], 'iris', 'right', 0.7, 'smooth');
    expect(out.cues[1].transition?.individual).toEqual({
      'id-1': { iris: { start: 0.7, end: 1, ease: 'smooth' } },
      'id-2': { iris: { start: 0.35, end: 0.65, ease: 'smooth' } },
      'id-3': { iris: { start: 0, end: 0.3, ease: 'smooth' } },
    });
    const snap = fanTime(s, [1], [0, 2, 4], 'pan', 'center', 1);
    expect(laneBounds(s, snap.cues[1], 'pan', 2)).toEqual({ start: 0, end: 0, ease: 'out' });
    expect(laneBounds(s, snap.cues[1], 'pan', 4)).toEqual({ start: 1, end: 1, ease: 'out' });
    expect(() => fanTime(s, [1], [1, 3], 'pan', 'center', 0.5)).toThrow();
    expect(() => fanTime(s, [1], [1], 'pan', 'left', 0.5)).toThrow();
    expect(() => fanTime(s, [1], [0, 1], 'pan', 'left', NaN)).toThrow();
    expect(s.cues[1].transition?.individual).toBeUndefined();
  });
  it('exports explicit timings separately from shared group defaults and rejects a different patch', () => {
    const s = editTiming(
      base(),
      [1],
      'fade 2 seconds\nfixture 1 pan 20 70 smooth\nfixture 2 iris 50 80 hold',
    );
    s.fixtures[0].name = '=BAD()';
    const csv = timingCsv(s);
    expect(csv).toContain(',"Pan","smooth","Individual",0,0.4,1,1.4,"Override",1,"\'=BAD()"');
    expect(csv).toContain(',"Iris","hold","Individual",0,1.6,0,1.6,"Override",2,');
    const file = snapshot(s.cues[1]);
    const ids = new Set(s.fixtures.map((f) => f.id));
    expect(readTiming(JSON.stringify(file), ids)).toEqual(file);
    ids.delete(s.fixtures[0].id);
    expect(() => readTiming(JSON.stringify(file), ids)).toThrow();
    const other = { ...s, fixtures: s.fixtures.slice(1) };
    expect(() => modifyTiming(other, [0, 1], () => file.transition)).toThrow();
  });
  it('retains fixture references in a large timing file while keeping old shared files compatible', () => {
    const source: Show = createShow('amphitheatre');
    const s = fanTime(
      source,
      [1],
      source.fixtures.map((_, i) => i),
      'color',
      'forward',
      0.75,
    );
    const text = JSON.stringify(snapshot(s.cues[1]));
    expect(text.length).toBeGreaterThan(16384);
    const parsed = readTiming(text, new Set(s.fixtures.map((f) => f.id)));
    const draft = modifyTiming(s, [0, 2], () => parsed.transition);
    expect(validateShow(draft)).toBeTruthy();
    const test = individualStudy(createShow('strip120'));
    expect(laneBounds(test, test.cues[3], 'color', 0, 119)).toEqual({
      start: 0.2,
      end: 0.78,
      ease: 'smooth',
    });
  });
});
