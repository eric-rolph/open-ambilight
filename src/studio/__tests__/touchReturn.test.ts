import { expect, it } from 'vitest';
import { exportTable, inspectTable, returnTable } from '../touchTable';
import { productionNightfall } from '../nightfallRig';
import { createShow } from '../presets';
import { checkReturn } from '../nativeReturn';

const bytes = (value: string) => new TextEncoder().encode(value);
const header = 'notes\tstart_s\tcue\tcue_id\tcue_name\tfade_s';
const first = " snow \t0\t1\t'-opening\t'=Show\t0";
const second = "雪\t3.000000001\t2\tu-2\t''Second\t1.25";
const table = [header, second, first].join('\n');

it('reads a detached, reordered table without changing raw custom fields or escaped labels', () => {
  const expected = [['Columns', header], ['Cue 2', second], ['Cue 1', first]];
  expect(returnTable(bytes(table))).toEqual(expected);
  expect(returnTable(bytes('\ufeff' + table.replaceAll('\n', '\r\n') + '\r\n'))).toEqual(expected);
  const rig = productionNightfall(false, 'redrocks');
  const file = exportTable(rig);
  expect(returnTable(file)).toHaveLength(33);
  expect(() => inspectTable(createShow('blank'), file)).toThrow();
  expect(inspectTable(rig, file).compare!().changed).toBe(0);
});

it('accepts the minimum columns and up to 512 cues', () => {
  const many = ['cue_id\tcue\tcue_name\tstart_s',
    ...Array.from({ length: 512 }, (_, i) => 'id-' + i + '\t' + (i + 1) + '\tScene\t' + i)].join('\n');
  expect(returnTable(bytes(many))).toHaveLength(513);
  expect(() => returnTable(bytes(many + '\nid-extra\t513\tScene\t512'))).toThrow();
});

it('compares a returned table independently of the current Studio cue count, IDs and duration', () => {
  const unrelated = createShow('blank');
  const sent = bytes(table.replace('3.000000001', '86399.999999999'));
  expect(checkReturn(unrelated, 'tsv', sent, sent)).toMatchObject({ expected: 3, returned: 3, issues: [] });
  const changed = bytes(table.replace('u-2', 'another-id'));
  expect(checkReturn(unrelated, 'tsv', bytes(table), changed).issues)
    .toEqual([expect.stringMatching(/^Cue 2 .*another-id/)]);
});

it.each([
  ['', 'empty'], [header, 'header only'], [table + '\n\n', 'blank row'],
  [table.replace('cue_id', 'cue'), 'duplicate header'],
  [table.replace('cue_id', 'external'), 'missing header'],
  [table.replace('u-2', ''), 'empty ID'],
  [table.replace('u-2', 'x'.repeat(129)), 'long ID'],
  [table.replace('u-2', "'-opening"), 'duplicate ID'],
  [table.replace('\t2\t', '\t1\t'), 'duplicate ordinal'],
  [table.replace('\t2\t', '\t3\t'), 'noncontinuous ordinal'],
  [table.replace('\t2\t', '\t02\t'), 'ambiguous ordinal'],
  [table.replace('\t0\t1', '\t1\t1'), 'nonzero first cue'],
  [table.replace('3.000000001', '0'), 'equal cue starts'],
  [table.replace('3.000000001', '86400'), 'outside one day'],
  [table.replace('3.000000001', '3e2'), 'exponent'],
  [table.replace('1.25', '120.1'), 'excessive fade'],
  [table.replace('1.25', '-1'), 'negative fade'],
  [table.replace("'=Show", '=Show'), 'unguarded name'],
  [table.replace('u-2', '-id'), 'unguarded ID'],
  [table.replace('\n', '\r\n'), 'mixed endings'],
  [table.replace('雪', 'snow\tmore'), 'extra cell'],
  [table.replace('雪', 'snow\u0000'), 'control byte'],
].map(([input, reason]) => ({ input, reason })))('refuses $reason', ({ input }) => {
  expect(() => returnTable(bytes(input))).toThrow();
});

it('rejects invalid encoding and files over 4 MiB', () => {
  expect(() => returnTable(Uint8Array.of(255, 254))).toThrow();
  expect(() => returnTable(new Uint8Array(4 * 1024 * 1024 + 1))).toThrow(/4 MiB/);
});
