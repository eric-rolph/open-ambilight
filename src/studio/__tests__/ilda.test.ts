import { describe, expect, it } from 'vitest';
import { readIld, readIldSequence, writeIldRange, visitIldFrame, writeIld, ildByteLimit } from '../ilda';
import { projectionLimits } from '../projection';

function section(format: number, count: number, projector: number, raw: number[]) {
  const header = new Uint8Array(32);
  header.set([73, 76, 68, 65, 0, 0, 0, format]);
  header.set([60, 120, 62, 0, 65], 8);
  header[24] = count >> 8;
  header[25] = count;
  header[30] = projector;
  return [...header, ...raw];
}
const end = section(0, 0, 0, []);
const file = (...parts: number[][]) => new Uint8Array([...parts.flat(), ...end]).buffer;
const three = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
];

describe('ILDA artwork exchange', () => {
  it('cuts a multi-projector sequence with depth, active palettes, hidden travel and multiple colors', () => {
    const palette = section(2, 2, 1, [255, 0, 0, 0, 255, 0]);
    const second = section(2, 2, 1, [0, 0, 255, 1, 2, 3]);
    const frame = section(
      0,
      3,
      1,
      [0, 5, 0, 6, 0, 7, 64, 0, 0, 8, 0, 9, 0, 10, 0, 1, 0, 11, 0, 12, 0, 13, 128, 0],
    );
    const other = section(5, 1, 2, [0, 0, 0, 0, 192, 3, 2, 1]);
    const data = file(palette, frame, other, frame, second, frame);
    const seq = readIldSequence(data);
    const out = writeIldRange(seq, 1, 3);
    const cut = readIldSequence(out);
    expect(cut.frames.map((f) => f.projector)).toEqual([2, 1, 1]);
    expect(cut.frames.map((f) => f.section[27])).toEqual([0, 1, 2]);
    expect(cut.frames.map((f) => f.section[29])).toEqual([3, 3, 3]);
    expect(cut.frames[1].section.slice(32)).toEqual(seq.frames[0].section.slice(32));
    const points: unknown[] = [];
    visitIldFrame(cut.frames[1], 'XZ', (...p) => points.push(p));
    expect(points).toEqual([
      [5, 7, null],
      [8, 10, '#00ff00'],
      [11, 13, '#ff0000'],
    ]);
    expect(cut.frames[2].strokes[0].color).toBe('#010203');
    expect(seq.frames[2].section[27]).toBe(0);
    expect(() => writeIldRange(seq, 1, 0)).toThrow();
    expect(() => writeIldRange(seq, 0, 4)).toThrow();
    expect(() => visitIldFrame(cut.frames[0], 'XZ', () => {})).toThrow();
    expect(readIldSequence(writeIldRange(seq, 1, 1)).frames[0].strokes).toHaveLength(0);
  });
  it('distinguishes legacy zero sector padding, inference and corruption', () => {
    const frame = section(1, 2, 0, [0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 128, 1]);
    const pad = Array(128).fill(0);
    const seq = readIldSequence(new Uint8Array([...frame, ...pad, ...end, ...pad]).buffer);
    expect(seq.padding).toBe(true);
    expect(seq.inferredEnd).toBe(false);
    expect(readIldSequence(new Uint8Array([...frame, ...pad]).buffer).inferredEnd).toBe(true);
    expect(() => readIldSequence(file(frame, pad, [1]))).toThrow();
    expect(() => readIldSequence(new Uint8Array([...frame, ...end, ...pad, 1]).buffer)).toThrow();
  });
  it('writes a single preview frame, big endian coordinates, BGR bytes, blank boundaries and EOF', () => {
    const output = writeIld(three, false, '#129aFe');
    const raw = new Uint8Array(output);
    expect(output.byteLength).toBe(104);
    expect(Array.from(raw.slice(0, 8))).toEqual([73, 76, 68, 65, 0, 0, 0, 5]);
    expect(Array.from(raw.slice(24, 32))).toEqual([0, 5, 0, 0, 0, 1, 0, 0]);
    expect(Array.from(raw.slice(32, 48))).toEqual([
      128, 0, 127, 255, 64, 0, 0, 0, 128, 0, 127, 255, 0, 254, 154, 18,
    ]);
    expect(Array.from(raw.slice(64, 72))).toEqual([127, 255, 128, 0, 192, 0, 0, 0]);
    expect(Array.from(raw.slice(72, 80))).toEqual([73, 76, 68, 65, 0, 0, 0, 5]);
    expect(raw.slice(80).every((v) => v === 0)).toBe(true);
    const frame = readIld(output)[0];
    expect(frame.name).toBe('PREVIEW');
    expect(frame.strokes).toEqual([{ art: three, color: '#129afe', closed: false, vertices: 3 }]);
  });

  it('preserves closed art and does not accumulate an extra closing point', () => {
    const a = writeIld(three, true, '#09e1a0');
    const s = readIld(a)[0].strokes[0];
    expect(s.closed).toBe(true);
    expect(s.art).toEqual(three);
    expect(writeIld(s.art, s.closed, s.color!)).toEqual(a);
  });

  it('isolates strokes from blank records even with RGB, black travel and single points', () => {
    const points = [
      [0, 0],
      [1, 0],
      [2, 64],
      [3, 0],
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 64],
      [8, 128],
    ];
    const b = section(
      5,
      points.length,
      3,
      points.flatMap(([x, flags]) => [0, x, 0, 0, flags, x === 5 ? 0 : 255, 0, 0]),
    );
    const frame = readIld(file(b))[0];
    expect(frame.strokes).toHaveLength(2);
    expect(frame.isolated).toBe(2);
    expect(frame.strokes.map((s) => s.art.map((p) => Math.round(p.x * 65535) - 32768))).toEqual([
      [0, 1],
      [3, 4],
    ]);
    expect(frame.strokes.every((s) => !s.closed)).toBe(true);
  });

  it('tracks palette updates by projector and reads indexed and true-color 3D formats', () => {
    const palette = section(2, 2, 1, [1, 2, 3, 255, 10, 12]);
    const indexed = section(0, 2, 1, [128, 0, 127, 255, 0, 48, 0, 1, 127, 255, 128, 0, 0, 49, 128, 1]);
    const uncolored = section(1, 2, 2, [0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 128, 1]);
    const changed = section(2, 2, 1, [3, 4, 5, 12, 34, 56]);
    const trueColor = section(
      4,
      2,
      1,
      [128, 0, 127, 255, 0, 1, 0, 3, 2, 1, 127, 255, 128, 0, 0, 2, 128, 6, 5, 4],
    );
    const frames = readIld(file(palette, indexed, uncolored, changed, indexed, trueColor));
    expect(frames.map((f) => f.flattened)).toEqual([true, false, true, true]);
    expect(frames.map((f) => f.strokes[0].color)).toEqual(['#ff0a0c', undefined, '#0c2238', '#010203']);
    expect(frames[0].name).toBe('<x>');
    expect(frames[1].unknownColors).toBe(true);
    expect(frames[3].strokes[0].art).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ]);
  });

  it('keeps source frame order, ignores reserved bits and skips blank and repeated samples', () => {
    const empty = section(1, 1, 0, [0, 0, 0, 0, 192, 0]);
    const repeated = section(1, 3, 0, [0, 0, 0, 0, 63, 1, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 128, 1]);
    repeated[4] = 1;
    repeated[31] = 7;
    const frames = readIld(file(empty, repeated));
    expect(frames[0].strokes).toEqual([]);
    expect(frames[1].strokes[0].art).toHaveLength(2);
  });

  it('bounds dense strokes while preserving corners and both ends', () => {
    const points = Array.from({ length: 81 }, (_, i) => [
      0,
      i,
      0,
      i === 17 ? 255 : i % 10,
      i === 80 ? 128 : 0,
      7,
    ]);
    const frame = readIld(file(section(1, 81, 0, points.flat())))[0];
    const stroke = frame.strokes[0];
    expect(stroke.vertices).toBe(81);
    expect(stroke.art.length).toBeLessThanOrEqual(projectionLimits.points);
    const x = stroke.art.map((p) => Math.round(p.x * 65535) - 32768);
    expect(x[0]).toBe(0);
    expect(x.at(-1)).toBe(80);
    expect(x).toContain(17);
  });

  it('rejects malformed headers, truncated sections, overstated counts, missing EOF and bad status', () => {
    const visible = section(1, 2, 0, [0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 128, 1]);
    const early = [...visible];
    early[36] = 128;
    const late = [...visible];
    late[42] = 0;
    const invalid = [...visible];
    invalid[0] = 0;
    for (const raw of [
      file(),
      file(section(2, 0, 0, [])),
      file(section(2, 1, 0, [0, 0, 0])),
      file(section(3, 1, 0, [])),
      file(early),
      file(late),
      file(invalid),
      file(section(1, 1, 0, [0, 0, 0, 0, 128, 1])),
      file(visible, end),
      new Uint8Array(visible).buffer,
      new Uint8Array(visible.slice(0, -1)).buffer,
      new ArrayBuffer(ildByteLimit + 1),
    ])
      expect(() => readIld(raw)).toThrow();
  });

  it('will not write blank, non-finite or degenerate geometry', () => {
    for (const art of [
      [],
      three.slice(0, 1),
      [three[0], three[0]],
      [...three, { x: 0, y: Infinity }],
      [...three, { x: -1, y: 0 }],
      Array.from({ length: 25 }, () => three[1]),
    ])
      expect(() => writeIld(art, false, '#abcd12')).toThrow();
    for (const color of ['#000000', '#fff', 'blue']) expect(() => writeIld(three, false, color)).toThrow();
  });
});
