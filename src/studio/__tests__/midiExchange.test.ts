import { it, expect } from 'vitest';
import { productionNightfall } from '../nightfallRig';
import { createShow } from '../presets';
import { exportMidi, reviewMidi, saveMidi, scanMidi } from '../midiExchange';

const text = (s: string) => [...new TextEncoder().encode(s)];
const chunk = (tag: string, b: number[]) => [
  ...text(tag),
  b.length >>> 24,
  b.length >>> 16,
  b.length >>> 8,
  b.length,
  ...b,
];
const header = (format: number, count: number, div: number) =>
  chunk('MThd', [0, format, count >> 8, count, div >> 8, div]);
const file = (format: number, div: number, ...tracks: number[][]) =>
  Uint8Array.from([...header(format, tracks.length, div), ...tracks.flatMap((t) => chunk('MTrk', t))]);
const mark = (delta: number, label: string, type = 6) => [
  delta,
  255,
  type,
  text(label).length,
  ...text(label),
];
const end = [0, 255, 47, 0];
function show(...times: number[]) {
  const s = createShow('theatre');
  return { ...s, cues: times.map((time, i) => ({ ...s.cues[i], name: 'Q' + (i + 1), time })) };
}

it('shows the true source time and original label even when both fit one coarse tick', () => {
  const s = show(0, 1.19);
  const review = reviewMidi(s, file(0, 1, [...mark(2, '[OA 2] Old cue'), ...end]));
  expect(review.changed).toBe(0);
  expect(review.preview[0]).toMatchObject({ fileTime: 1, fileName: 'Old cue', name: 'Q2' });
  expect(review.show.cues[1].time).toBe(1.19);
});

it('round trips an entire 400-fixture Red Rocks show at fractional BPM with all original Studio precision', () => {
  const s = productionNightfall(false, 'redrocks');
  expect(s.fixtures.length).toBe(400);
  expect(s.cues.length).toBe(32);
  s.bpm = 127.987;
  s.cues[5].name = 'Façade · 演出';
  const b = exportMidi(s);
  expect(scanMidi(b)).toMatchObject({ format: 0, division: '960 PPQ', count: s.cues.length, warnings: [] });
  const r = reviewMidi(s, b);
  expect(r.changed).toBe(0);
  expect(r.show.cues.every((c, i) => c === s.cues[i])).toBe(true);
  expect(saveMidi(s, b)).toEqual(b);
  const revised = { ...s, cues: s.cues.map((c) => ({ ...c, time: c.time * 0.99 })) };
  const edited = saveMidi(revised, b);
  expect(reviewMidi(s, edited).changed).toBe(s.cues.length - 1);
  expect(reviewMidi(revised, edited).changed).toBe(0);
});

it('converts tempo segments both ways, retaining private chunks and unrelated tracks byte for byte', () => {
  const conductor = [0, 255, 81, 3, 7, 161, 32, 100, 255, 81, 3, 15, 66, 64, ...end];
  const backing = [0, 240, 3, 1, 2, 247, 0, 247, 2, 17, 18, 0, 255, 127, 3, 5, 7, 9, ...end];
  const cues = (a: number, b: number, c: number) => [
    ...mark(0, 'Studio', 3),
    ...mark(0, 'Q1'),
    ...mark(a, 'Q2', 7),
    ...mark(b, 'Q3'),
    ...mark(c, 'Q4'),
    ...mark(200 - a - b - c, 'Outro'),
    ...end,
  ];
  const original = (track: number[]) =>
    Uint8Array.from([
      ...header(1, 3, 100),
      ...chunk('MTrk', conductor),
      ...chunk('XYZ!', [1, 3, 5]),
      ...chunk('MTrk', track),
      ...chunk('MTrk', backing),
    ]);
  const b = original(cues(100, 50, 50));
  const copy = b.slice();
  const s = show(0, 0.375, 0.75, 1.25);
  const r = reviewMidi(s, b);
  expect(r.show.cues.map((c) => c.time)).toEqual([0, 0.5, 1, 1.5]);
  expect(r.warnings.join(' ')).toMatch(/tempo map.*Cue Point.*offline.*Unrelated/);
  expect(saveMidi(s, b)).toEqual(original(cues(75, 50, 50)));
  expect(b).toEqual(copy);
});

it('selects simultaneous timing lanes by track number and appends an isolated track without altering source tracks', () => {
  const first = [...mark(0, 'Band', 3), ...mark(60, 'Q2'), ...end];
  const second = [...mark(0, 'Band', 3), ...mark(90, 'Q2'), ...end];
  const b = file(1, 100, first, second);
  const s = show(0, 0.9);
  const lanes = scanMidi(b).tracks.map((t) => t.name);
  expect(lanes).toEqual(['Track 1 · Band', 'Track 2 · Band', 'New cue track']);
  expect(() => reviewMidi(s, b)).toThrow(/Choose/);
  expect(() => saveMidi(s, b, 'Track 5')).toThrow(/available/);
  expect(() => reviewMidi(s, b, lanes[2])).toThrow(/Save a copy/);
  expect(reviewMidi(s, b, lanes[1]).show.cues[1].time).toBe(0.45);
  const c = saveMidi(s, b, lanes[2]);
  expect(c[11]).toBe(3);
  expect(c.slice(12, b.length)).toEqual(b.slice(12));
  expect(reviewMidi(s, c, 'Track 3 · Studio cues').rows).toBe(2);
});

it('restores channel status across inserted markers and preserves noncanonical source deltas', () => {
  const b = file(0, 100, [0, 144, 60, 99, 100, 60, 0, 128, 0, 61, 99, ...end]);
  const c = saveMidi(show(0, 0.25), b);
  expect(c).toEqual(
    file(0, 100, [
      0,
      144,
      60,
      99,
      ...mark(0, '[OA 1] Q1'),
      ...mark(50, '[OA 2] Q2'),
      50,
      144,
      60,
      0,
      128,
      0,
      61,
      99,
      ...end,
    ]),
  );
});

it('uses 30000/1001 for drop frames, independent of tempo and relative to tick zero', () => {
  const b = file(0, 0xe364, [
    0,
    255,
    84,
    5,
    65,
    0,
    0,
    0,
    0,
    0,
    255,
    81,
    3,
    7,
    161,
    32,
    ...mark(0, 'Q1'),
    151,
    ...mark(56, 'Q2'),
    ...end,
  ]);
  const r = reviewMidi(show(0, 0.1), b);
  expect(r.show.cues[1].time).toBe(1.001);
  expect(r.warnings.join(' ')).toMatch(/SMPTE origin.*Frame timing/);
  expect(saveMidi(r.show, b)).toEqual(b);
  expect(scanMidi(b).division).toMatch(/29.97 DF/);
});

it('rounds decimal half ticks forward and rejects collisions on coarse timelines', () => {
  const b = file(0, 10, [...end]);
  expect(saveMidi(show(0, 0.075), b)).toEqual(
    file(0, 10, [...mark(0, '[OA 1] Q1'), ...mark(2, '[OA 2] Q2'), ...end]),
  );
  expect(() => saveMidi(show(0, 0.024), b)).toThrow(/resolution/);
  expect(() => reviewMidi(show(0, 0.024), file(0, 10, [...mark(0, 'Q1'), ...mark(0, 'Q2'), ...end]))).toThrow(
    /tick/,
  );
});

it('keeps legacy cue-point text, port information, SysEx packets and sequencer-private metadata intact', () => {
  const s = show(0, 0.25);
  s.cues[1].name = 'Café';
  const binary = [0, 255, 33, 1, 2, 0, 240, 3, 1, 2, 247, 0, 247, 2, 17, 18, 0, 255, 127, 3, 5, 7, 9];
  const source = (delta: number) =>
    file(0, 100, [...binary, ...mark(0, 'Q1'), delta, 255, 7, 4, 67, 97, 102, 233, 100 - delta, 255, 47, 0]);
  const b = source(100);
  expect(scanMidi(b).warnings.join(' ')).toMatch(/legacy.*Cue Point.*Port.*offline/);
  expect(saveMidi(s, b)).toEqual(source(50));
});

it('exports a full 24-hour show at the Studio tempo limit without an oversized delta', () => {
  const s = { ...show(0, 86399.99), duration: 86400, bpm: 240 };
  const b = exportMidi(s);
  expect(scanMidi(b).division).toBe('480 PPQ');
  expect(reviewMidi(s, b).changed).toBe(0);
});

it('fails closed for duplicate, malformed, unbound and conflicting labels', () => {
  const s = show(0, 1);
  const marker = (...labels: string[]) => file(0, 100, [...labels.flatMap((x) => mark(10, x)), ...end]);
  expect(() => reviewMidi(s, marker('[OA 12] Gone'))).toThrow(/stale/);
  expect(() => reviewMidi(s, marker('[OA 0] Stale'))).toThrow(/Malformed/);
  expect(() => reviewMidi(s, marker('Q2', '[OA 2] Part'))).toThrow(/duplicate/);
  expect(() => reviewMidi(s, marker('Q1'))).toThrow(/cue 1/);
  expect(() => reviewMidi(s, marker('Intro'))).toThrow(/matching/);
  expect(reviewMidi(s, marker('[OA 2] Part')).warnings.join(' ')).toMatch(/differ/);
});

it('rejects truncated, ambiguous, unsupported and corrupt files before applying times', () => {
  const bad = (...track: number[]) => file(0, 100, track);
  for (const b of [
    new Uint8Array(10),
    file(2, 100, end),
    file(0, 100, end, end),
    file(0, 0, end),
    file(0, 0xe200, end),
    file(1, 100, end, [0, 255, 81, 3, 1, 1, 1, ...end]),
    bad(0, 255, 81, 3, 0, 0, 0, ...end),
    bad(0, 240, 9, 0, ...end),
    bad(128, 128, 128, 128, 0, ...end),
    bad(0, 1, 1, ...end),
    bad(0, 128, 1, 128, ...end),
    bad(0, 192, 7),
    bad(...end, ...end),
    bad(...end).slice(0, -1),
  ]) {
    expect(() => scanMidi(b)).toThrow(/^MIDI/);
  }
});
