import { expect, it } from 'vitest';
import { allocFseq, fseqHeaderSize, readFseq } from '../fseq';
import { wallProducer, wallSettings } from '../fseqWall';

const spec = { frames: 2, channels: 4, stepMs: 25 };

it('retains the original lighting header with no wall request', () => {
  const original = allocFseq(spec, wallProducer(29.8));
  expect(original.data.byteOffset).toBe(32);
  expect(readFseq(original.file).producer).toBeUndefined();
});

it('round trips the comparison settings without shifting the first channel', () => {
  for (const level of [1, 28, 100]) {
    const producer = wallProducer(31.025, level);
    const { file, data } = allocFseq(spec, producer);
    expect(data.byteOffset).toBe(fseqHeaderSize(producer));
    expect(data.byteOffset % 4).toBe(0);
    data.set([110, 4, 29, 123, 71, 255, 0, 11]);
    const seq = readFseq(file);
    expect(wallSettings(seq.producer)).toEqual({ level, start: 31.025 });
    expect([...seq.frame(0)]).toEqual([110, 4, 29, 123]);
    expect([...seq.frame(1)]).toEqual([71, 255, 0, 11]);
  }
});

it('rejects invalid renders and ignores unrecognized or out-of-bounds comparison hints', () => {
  for (const level of [0, 101, NaN, 2.7]) expect(() => wallProducer(0, level)).toThrow();
  for (const start of [-1, Infinity, 86401]) expect(() => wallProducer(start, 80)).toThrow();
  for (const label of [
    'Other editor',
    'Open Ambilight Wall 2 - 100% - 0s',
    'Open Ambilight Wall 1 - 101% - 5s',
    'Open Ambilight Wall 1 - 10% - -1s',
    'Open Ambilight Wall 1 - 1% - 1e99s',
  ])
    expect(wallSettings(label)).toBeUndefined();
  expect(() => allocFseq(spec, 'Bad\0label')).toThrow();
});
