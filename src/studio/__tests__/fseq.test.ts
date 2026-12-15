import { expect, it } from 'vitest';
import { gzipSync, zlibSync } from 'fflate';
import { allocFseq, encodeFseq, readFseq } from '../fseq';

const u8 = (...bytes: number[]) => new Uint8Array(bytes);
const le = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24];
const le24 = (n: number) => le(n).slice(0, 3);
const data = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i % 23) * 4);
const ascii = (text: string) => [...new TextEncoder().encode(text)];
const meta = (code: string, bytes: number[]) => [
  ...le(bytes.length + 4).slice(0, 2),
  ...ascii(code),
  ...bytes,
];
const layout = { frames: 3, channels: 5, stepMs: 25 };
function source({
  major = 2,
  minor = 0,
  frames = 3,
  width = 5,
  codec = 0,
  step = 25,
  blocks = [] as number[][],
  ranges = [] as number[][],
  tags = [] as number[],
  payload = data(15) as Uint8Array,
  tail = [] as number[],
} = {}) {
  const fields =
    major === 1
      ? [0, 0, 0, 0, 1, 2, 0, 0]
      : [
          codec | ((blocks.length >> 4) & 240),
          blocks.length,
          ranges.length,
          0,
          0,
          1,
          2,
          3,
          4,
          5,
          6,
          7,
          ...blocks.flatMap(([at, size]) => [...le(at), ...le(size)]),
          ...ranges.flatMap(([at, count]) => [...le24(at), ...le24(count)]),
        ];
  const fixed = 20 + fields.length,
    start = (fixed + tags.length + 3) & ~3;
  const bytes = new Uint8Array(start + payload.length + tail.length);
  bytes.set([
    ...ascii('PSEQ'),
    ...le(start).slice(0, 2),
    minor,
    major,
    ...le(fixed).slice(0, 2),
    ...le(width),
    ...le(frames),
    step,
    0,
    ...fields,
    ...tags,
  ]);
  bytes.set(payload, start);
  bytes.set(tail, start + payload.length);
  return bytes;
}

it('writes a 32-byte v2.0 header and exact non-aligned frames with one allocation and no paths', () => {
  const original = data(15),
    file = encodeFseq(layout, original);
  expect(file).toHaveLength(47);
  expect(file.subarray(0, 24)).toEqual(source().subarray(0, 24));
  expect(file.subarray(32)).toEqual(original);
  const output = allocFseq(layout);
  expect(output.file.buffer).toBe(output.data.buffer);
  expect(output.data.byteOffset).toBe(32);
  output.data.set(original);
  const parsed = readFseq(output.file);
  expect(parsed).toMatchObject({
    ...layout,
    storedChannels: 5,
    version: '2.0',
    compression: 'none',
    ranges: [],
    metadata: [],
  });
  expect(parsed.frame(2)).toEqual(original.subarray(10));
  parsed.frame(0).fill(0);
  expect(parsed.frame(0)).toEqual(original.subarray(0, 5));
  for (const index of [-1, 0.4, 3, Infinity, NaN]) expect(() => parsed.frame(index)).toThrow(/index/);
});

it('reads real layouts with offset buffers, reports bounded metadata and excludes private path prefixes', () => {
  const tags = [
    ...meta('sp', ascii('Studio\0')),
    ...meta('mf', ascii('C:\\Users\\Private\\Media\\Show.wav\0')),
    ...meta('eS', [1]),
  ];
  for (const major of [1, 2]) {
    const file = source({ major, tags });
    const padded = new Uint8Array(file.length + 7);
    padded.set(file, 5);
    const parsed = readFseq(padded.subarray(5, -2));
    expect(parsed).toMatchObject({ version: major + '.0', producer: 'Studio', media: 'Show.wav' });
    expect(parsed.metadata.map((m) => m.code)).toEqual(['sp', 'mf', 'eS']);
    expect(JSON.stringify(parsed)).not.toContain('Private');
    expect(parsed.frame(1)).toEqual(data(15).slice(5, 10));
  }
});

it('expands zero-based sparse ranges in file order even when addresses descend', () => {
  const parsed = readFseq(
    source({
      ranges: [
        [9, 2],
        [0, 3],
      ],
    }),
  );
  expect(parsed).toMatchObject({
    channels: 11,
    storedChannels: 5,
    ranges: [
      { start: 10, count: 2 },
      { start: 1, count: 3 },
    ],
  });
  parsed.ranges[0].start = 1;
  expect([...parsed.frame(0)]).toEqual([8, 12, 16, 0, 0, 0, 0, 0, 0, 0, 4]);
  expect([...parsed.frame(1)]).toEqual([28, 32, 36, 0, 0, 0, 0, 0, 0, 20, 24]);
});

it('supports the v2.3 extended sparse table, checks all offsets and rejects mismatched prefixes', () => {
  const ranges = Array.from({ length: 256 }, (_, i) => [i * 2, 1]);
  const table = ranges.flatMap(([start, count]) => [...le24(start), ...le24(count)]);
  const layout = { minor: 3, frames: 1, width: 256, ranges: ranges.slice(0, 255), payload: data(256) };
  const append = (pos: number, tail: number[]) =>
    source({
      ...layout,
      tags: meta('ED', [...ascii('SR'), ...le(pos), 0, 0, 0, 0, ...le(tail.length)]),
      tail,
    });
  const start = append(0, []).length;
  const f = readFseq(append(start, table));
  expect(f.channels).toBe(511);
  expect(f.ranges.length).toBe(256);
  expect(f.frame(0)[510]).toBe(data(256)[255]);
  expect([...f.frame(0)].filter((_, i) => i % 2).every((v) => !v)).toBe(true);
  expect(() => readFseq(append(start - 1, table))).toThrow(/offset/);
  expect(() => readFseq(append(start + 1, table))).toThrow(/offset/);
  table[0] = 1;
  expect(() => readFseq(append(start, table))).toThrow(/disagree/);
});

it.each([
  ['zlib', zlibSync],
  ['gzip', gzipSync],
] as const)(
  'seeks forward and backward in %s blocks, verifies trailer checksums on access',
  (_, compress) => {
    const raw = data(200000);
    const first = compress(raw.subarray(0, 80000)),
      second = compress(raw.subarray(80000));
    const payload = new Uint8Array(first.length + second.length);
    payload.set(first);
    payload.set(second, first.length);
    const bytes = source({
      minor: 1,
      codec: 2,
      frames: 5,
      width: 40000,
      blocks: [[0, first.length], [2, second.length], ...Array.from({ length: 255 }, () => [0, 0])],
      payload,
    });
    const f = readFseq(bytes);
    expect(f.blocks).toBe(2);
    for (const i of [4, 3, 1, 0, 2, 1])
      expect(f.frame(i).every((v, j) => v === raw[i * 40000 + j])).toBe(true);
    bytes[bytes.length - 4] ^= 1;
    const corrupt = readFseq(bytes);
    expect(corrupt.frame(0)[1]).toBe(4);
    expect(() => corrupt.frame(3)).toThrow(/checksum/);
    expect(corrupt.frame(1)[0]).toBe(raw[40000]);
  },
);

it('handles high-entropy streams across incremental inflate boundaries and enforces the exact output budget', () => {
  let state = 42;
  const raw = Uint8Array.from({ length: 65000 }, () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state >>> 24;
  });
  for (const payload of [zlibSync(raw), gzipSync(raw)]) {
    const file = (width: number) =>
      readFseq(source({ codec: 2, width, frames: 1, blocks: [[0, payload.length]], payload })).frame(0);
    expect(file(65000).every((v, i) => v === raw[i])).toBe(true);
    expect(() => file(64999)).toThrow();
    expect(() => file(65001)).toThrow();
  }
});

// Node's libzstd compressor with checksumFlag=1, encoding data(1200) and
// data(3). These samples exercise compressed and literal frames independently.
const zstd = '28b52ffd64b003fd0000b80004080c1014181c2024282c3034383c4044484c50545801002dd17f36014fdbb9d2';
const short = '28b52ffd2403190000000408c66b6076';
const hex = (s: string) => new Uint8Array(s.match(/../g)!.map((x) => parseInt(x, 16)));
const zseq = (payload: Uint8Array, width = 1200) =>
  readFseq(source({ codec: 1, width, frames: 1, payload, blocks: [[0, payload.length]] }));
it('decodes concatenated Zstandard streams and independently verifies each XXH64 trailer', () => {
  const f = zseq(hex(zstd + short), 1203);
  expect(f.compression).toBe('zstd');
  expect(f.frame(0)).toEqual(u8(...data(1200), ...data(3)));
  const corrupt = hex(zstd + short);
  corrupt[hex(zstd).length - 1] ^= 1;
  expect(() => zseq(corrupt, 1203).frame(0)).toThrow(/checksum/);
  expect(() => zseq(hex(zstd), 1199).frame(0)).toThrow(/size/);
  expect(() => zseq(hex(zstd), 1201).frame(0)).toThrow(/length/);
  expect(() => zseq(hex(zstd).slice(0, -2)).frame(0)).toThrow(/Incomplete/);
  expect(() => zseq(hex('28b52ffd0088010000')).frame(0)).toThrow(/window/);
});

it('validates frame counts and allocation boundaries before writing a large file', () => {
  for (const change of [
    { stepMs: 0 },
    { stepMs: 25.5 },
    { stepMs: 256 },
    { frames: 500001 },
    { frames: NaN },
    { channels: 0 },
    { channels: 1048577 },
    { frames: 512, channels: 1048576 },
  ]) {
    expect(() => allocFseq({ ...layout, ...change })).toThrow(/FSEQ/);
  }
  expect(() => encodeFseq(layout, data(14))).toThrow(/length/);
  expect(() => encodeFseq(layout, data(16))).toThrow(/length/);
});

it('rejects unsupported versions, ambiguous tables, impossible dimensions and oversized blocks', () => {
  for (const bytes of [
    data(24),
    source({ major: 3 }),
    source({ major: 1, minor: 1 }),
    source({ minor: 4 }),
    source({ step: 0 }),
    source({ width: 0 }),
    source({ frames: 0 }),
    source({
      ranges: [
        [1, 2],
        [2, 3],
      ],
    }),
    source({
      ranges: [
        [1, 0],
        [2, 5],
      ],
    }),
    source({ ranges: [[0, 4]] }),
    source({ ranges: [[1048575, 5]] }),
    source({ codec: 2 }),
    source({ codec: 3, blocks: [[0, 15]] }),
    source({ blocks: [[0, 15]] }),
    source({
      codec: 1,
      blocks: [
        [0, 6],
        [0, 9],
      ],
    }),
    source({
      codec: 1,
      blocks: [
        [0, 0],
        [1, 15],
      ],
    }),
    source({ codec: 1, blocks: [[1, 15]] }),
    source({
      codec: 1,
      blocks: [
        [0, 15],
        [3, 1],
      ],
    }),
    source({ codec: 1, blocks: [[0, 15]], frames: 65, width: 1048576 }),
    source({ tags: [1, 0, 77, 70] }),
    source({ tags: [0, 0, 1] }),
    source({ tail: [0] }),
    source().subarray(0, -1),
  ])
    expect(() => readFseq(bytes)).toThrow(/FSEQ/);
});
