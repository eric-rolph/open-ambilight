import { describe, expect, it } from 'vitest';
import { validateShow, type Show } from '../model';
import { createShow } from '../presets';
import {
  available,
  laneBounds,
  modifyTiming,
  readRow,
  readTiming,
  shiftSpan,
  snapshot,
  timingBrief,
  timingCsv,
  timingStudy,
  timingTargets,
  writeRow,
} from '../timingDesk';
import { fixtureTiming, transitionPixels, type Window } from '../transition';

const span: Window = { start: 0.25, end: 0.75, ease: 'smooth' };

// Numeric checks use simple cue names. Check quoted text against the raw CSV separately.
function schedule(s: Show) {
  return timingCsv(s)
    .trimEnd()
    .split('\r\n')
    .slice(1)
    .map((row) => {
      const fields = row.split(',').map((v) => v.replace(/^"|"$/g, ''));
      expect(fields).toHaveLength(13);
      const [cue, , , fade, available, group, lane, ease, order, stagger, delay, duration, end] = fields;
      return {
        cue: +cue,
        fade: +fade,
        available: +available,
        group,
        lane,
        ease,
        order,
        stagger: +stagger,
        delay: +delay,
        duration: +duration,
        end: +end,
      };
    });
}

describe('Timing schedule and fixture traces', () => {
  it('uses occupied positions and keeps muted fixture slots in patch order', () => {
    const s = createShow('arena');
    s.fixtures = s.fixtures.slice(0, 5);
    const x = [0, 0.8, 0.4, 0.6, 1];
    s.fixtures.forEach((f, i) => {
      f.x = x[i];
      f.enabled = i === 1 || i === 2;
      f.group = i === 3 ? 'floor' : 'wings';
    });
    const a = s.cues[1],
      b = s.cues[2];
    a.fade = b.fade = 10;
    a.transition = {
      order: 'forward',
      stagger: 0.5,
      groups: { wings: { start: 0.1, end: 0.9 } },
      color: span,
    };
    b.transition = { ...a.transition, order: 'left' };
    // Group 1–9 s, 50% stagger. Lanes last 2 s. The active fixture ranks
    // are .25 and .5 in the patch but .8 and .4 on stage.
    expect(laneBounds(s, a, 'color', 1).start).toBeCloseTo(0.3);
    expect(laneBounds(s, b, 'color', 1).end).toBeCloseTo(0.72);
    const rows = schedule(s);
    expect(rows).toHaveLength(5 * s.cues.length);
    expect(rows.every((r) => r.group === 'Side towers')).toBe(true);
    const colors = rows.filter((r) => r.lane === 'Color');
    expect(colors[1]).toMatchObject({ ease: 'smooth', delay: 3, duration: 2, end: 6, stagger: 50 });
    expect(colors[2]).toMatchObject({ delay: 3.6, duration: 2, end: 7.2 });
    s.fixtures.forEach((f) => (f.enabled = false));
    expect(schedule(s)).toEqual([]);
  });

  it.each(['center', 'edges'] as const)(
    'finds actual %s extrema on an even strip while the motors stay together',
    (order) => {
      const s = createShow('strip120');
      const q = s.cues[1];
      q.fade = 10;
      q.transition = { order, stagger: 0.6 };
      const n = s.fixtures[0].ledCount;
      expect(n).toBe(120);
      // Pixels 59 and 60 straddle center. Neither has rank exactly zero on
      // a center-out wave. Position and beam share a single motor schedule.
      const timing = fixtureTiming(q.transition, 0.2, s.fixtures[0], 0, 1);
      const pixels = new Float64Array(3 * n);
      transitionPixels(pixels, n, { bytes: new Uint8Array(3 * n).fill(255) }, undefined, timing);
      for (const pixel of [0, 59, 60, 119]) {
        const { start, end } = laneBounds(s, q, 'up', 0, pixel);
        const progress = Math.max(0, Math.min(1, (0.2 - start) / (end - start)));
        expect(pixels[3 * pixel]).toBeCloseTo(255 * progress, 8);
        for (const motor of ['position', 'beam'] as const) {
          expect(laneBounds(s, q, motor, 0, pixel)).toEqual({ start: 0, end: 0.4, ease: 'linear' });
          expect(timing[motor]).toBeCloseTo(0.5);
        }
      }
      const rows = schedule(s).filter((r) => r.cue === 2);
      for (const row of rows) {
        const motor = row.lane === 'Position' || row.lane === 'Beam';
        expect(row.duration).toBe(4);
        expect(row.delay).toBeCloseTo(!motor && order === 'center' ? 6 / 119 : 0, 6);
        expect(row.end).toBeCloseTo(motor ? 4 : order === 'center' ? 10 : 10 - 6 / 119, 6);
      }
    },
  );

  it('reports instantaneous hold and snap times, including interrupted fades and the last cue', () => {
    const s = createShow('strip120');
    const q = s.cues[1];
    q.fade = 10;
    q.transition = {
      order: 'together',
      stagger: 0.35,
      color: { start: 0.2, end: 0.8, ease: 'hold' },
      beam: { start: 0.4, end: 0.4, ease: 'out' },
    };
    s.cues[2].time = q.time + 5;
    const rows = schedule(s);
    const find = (lane: string) => rows.find((r) => r.cue === 2 && r.lane === lane);
    expect(find('Color')).toMatchObject({
      delay: 8,
      duration: 0,
      end: 8,
      available: 5,
      fade: 10,
      stagger: 0,
    });
    expect(find('Beam')).toMatchObject({ delay: 4, duration: 0, end: 4 });
    expect(rows[0]).toMatchObject({ delay: 0, duration: 0, end: 0 });
    expect(rows.at(-1)?.available).toBe(s.duration - s.cues.at(-1)!.time);
    expect(available(s, 1)).toBe(5);
  });

  it('quotes text, protects spreadsheet formulas and writes numeric cells as numbers', () => {
    const s = createShow('strip120');
    s.cues[0].name = '=SUM(1,2) "Cue"';
    s.cues[1].name = '  @voice';
    s.cues[2].name = '＋123';
    s.cues[3].name = "O'Neil, guest";
    const csv = timingCsv(s);
    expect(csv.startsWith('\uFEFFCue,Name,Start s,Fade s,')).toBe(true);
    expect(csv).toContain('\r\n1,"\'=SUM(1,2) ""Cue""",0,0,15,');
    expect(csv).toContain('\r\n2,"\'  @voice",15,2,15,');
    expect(csv).toContain('\r\n3,"\'＋123",30,1,15,');
    expect(csv).toContain('\r\n4,"O\'Neil, guest",45,0.15,30,');
    expect(csv.endsWith('\r\n')).toBe(true);
  });
});

describe('Timing transfers and edits', () => {
  it('round-trips a detached timing file with seconds and no cue or fixture data', () => {
    const s = createShow();
    const q = s.cues[1];
    q.transition = { color: span, groups: { wings: { start: 0.45, end: 1 } } };
    const exported = snapshot(q);
    expect(exported).toEqual({ format: 'open-ambilight/timing/1', fade: q.fade, transition: q.transition });
    const timing = readTiming(JSON.stringify(exported));
    exported.transition.groups!.wings!.start = 0;
    expect(q.transition.groups!.wings!.start).toBe(0.45);
    const applied = modifyTiming(s, [2, 3], () => timing.transition, timing.fade);
    expect(applied.cues[2].fade).toBe(q.fade);
    expect(applied.cues[2].layers).toBe(s.cues[2].layers);
    expect(applied.cues[1]).toBe(q);
    applied.cues[2].transition!.groups!.wings!.start = 0.5;
    expect(applied.cues[3].transition!.groups!.wings!.start).toBe(0.45);
    expect(timing.transition.groups!.wings!.start).toBe(0.45);
  });

  it('rejects unsupported files, unsafe values and extra fields', () => {
    const file = snapshot(createShow().cues[0]);
    for (const bad of [
      { format: 'open-ambilight/timing/2' },
      { fade: null },
      { fade: '8' },
      { fade: -1 },
      { fade: 120.1 },
      { output: true },
      { transition: [] },
      { transition: null },
      { transition: { order: 'other' } },
      { transition: { stagger: 0.91 } },
      { transition: { beam: { ...span, end: 0 } } },
      { transition: { groups: { floor: span } } },
      { transition: { groups: { unknown: { start: 0, end: 1 } } } },
      { transition: { fixture: 1 } },
    ])
      expect(() => readTiming(JSON.stringify({ ...file, ...bad }))).toThrow();
    const raw = JSON.stringify(file);
    for (const bad of [
      '{',
      'null',
      ' '.repeat(16384) + raw,
      raw.replace('"transition":{}', '"transition":{"__proto__":{}}'),
    ])
      expect(() => readTiming(bad)).toThrow();
  });

  it('targets repeated sections or detected phrases independently, including family zero', () => {
    const s = createShow();
    s.cues[1].notes = 'Drop · first';
    s.cues[1].phraseFamily = s.cues[4].phraseFamily = 0;
    expect(timingTargets(s, 1, 'cue')).toEqual([1]);
    expect(timingTargets(s, 1, 'section')).toEqual([1, 3]);
    expect(timingTargets(s, 1, 'phrase')).toEqual([1, 4]);
    expect(timingTargets(s, 1, 'range', 2, 4)).toEqual([1, 2, 3]);
    expect(timingTargets(s, 1, 'song')).toEqual(s.cues.map((_, i) => i));
    expect(() => timingTargets(s, 0, 'phrase')).toThrow();
    expect(() => timingTargets(s, -1, 'cue')).toThrow();
    for (const [a, b] of [
      [0, 1],
      [2, 1],
      [1, 99],
      [1, 2.5],
    ])
      expect(() => timingTargets(s, 0, 'range', a, b)).toThrow();
    s.cues[1].transition = { order: 'edges', stagger: 0.375 };
    expect(timingBrief(s, 1, [1, 4])).toBe(
      'Timing v1\n' +
        JSON.stringify({
          bpm: s.bpm,
          count: 2,
          fixtures: s.fixtures.length,
          scene: 'drop',
          groups: [...new Set(s.fixtures.map((f) => f.group))],
          fade: s.cues[1].fade,
          order: 'edges',
          stagger: 37.5,
        }),
    );
  });

  it('preserves unedited rows and fails late batch validation without touching the source', () => {
    const s = createShow();
    const t = writeRow(writeRow(undefined, 'beam', span), 'floor', span);
    expect(readRow(t, 'floor')).toEqual({ ...span, ease: 'linear' });
    expect(writeRow(t, 'floor')).toEqual({ beam: span });
    expect(writeRow(t, 'beam')).toEqual({ groups: { floor: { start: 0.25, end: 0.75 } } });
    const before = structuredClone(s);
    expect(modifyTiming(s, [0, 1], (v) => v)).toBe(s);
    expect(() => modifyTiming(s, [1, 2], (_, q) => (q === s.cues[1] ? t : { stagger: 1 }))).toThrow();
    expect(() => modifyTiming(s, [1, 88], () => t)).toThrow();
    for (const fade of [-1, NaN, Infinity, 121]) expect(() => modifyTiming(s, [0], () => t, fade)).toThrow();
    expect(s).toEqual(before);
    const edited = modifyTiming(s, [1, 2], () => t);
    const reset = modifyTiming(edited, [1], () => ({}));
    expect(reset.cues[1]).not.toHaveProperty('transition');
    expect(reset.cues[2]).toBe(edited.cues[2]);
  });

  it('snaps the dragged edge and moves a complete span without stretching or crossing', () => {
    expect(shiftSpan('start', span, 0.11, 0.125)).toEqual({ ...span, start: 0.375 });
    expect(shiftSpan('end', span, -0.12, 0.125)).toEqual({ ...span, end: 0.625 });
    expect(shiftSpan('move', span, 0.11, 0.125)).toEqual({ ...span, start: 0.375, end: 0.875 });
    expect(shiftSpan('move', span, 0.11, 0)).toEqual({ ...span, start: 0.36, end: 0.86 });
    expect(shiftSpan('start', span, 1, 0.1).start).toBe(span.end);
    expect(shiftSpan('end', span, -1, 0.1).end).toBe(span.start);
    expect(shiftSpan('move', span, -2, 0.1)).toEqual({ ...span, start: 0, end: 0.5 });
    expect(shiftSpan('move', span, 2, 0.1)).toEqual({ ...span, start: 0.5, end: 1 });
    expect(shiftSpan('move', { ...span, end: span.start }, 0.24, 0.1)).toEqual({
      ...span,
      start: 0.5,
      end: 0.5,
    });
    expect(() => shiftSpan('move', span, NaN, 0.2)).toThrow();
    expect(() => shiftSpan('end', span, 0.1, -1)).toThrow();
  });

  it.each(['strip120', 'arena'])(
    'keeps the %s study valid and within each available interval',
    (template) => {
      const s = createShow(template);
      const before = structuredClone(s);
      const example = timingStudy(s);
      expect(validateShow(example)).toBe(example);
      expect(example.cues[3].transition).toBeDefined();
      expect(example.cues[3].fade).toBeLessThanOrEqual(available(example, 3));
      expect(s).toEqual(before);
    },
  );
});
