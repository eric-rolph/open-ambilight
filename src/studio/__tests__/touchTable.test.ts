import { it, expect, vi } from 'vitest';
import { unzipSync } from 'fflate';
import { productionNightfall } from '../nightfallRig';
import { inspectTable, exportTable } from '../touchTable';
import { productionZip } from '../bundle';
import { inspectExchange } from '../fileExchange';
vi.mock('../ui', () => ({}));
import { timingProposal } from '../conformPanel';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
const rig = productionNightfall(false, 'redrocks');
const call = {
  compositionId: '13',
  deckId: '9',
  columnId: '121',
  deck: 'Veil',
  column: 11,
  label: 'Écho 雪',
};
const show = { ...rig, cues: rig.cues.map((c, i) => (i % 3 === 0 ? { ...c, videoCall: call } : c)) };
const raw = exportTable(show);
const data = dec(raw);

it('packages the entire cue table including holds and returns it unchanged in Studio', async () => {
  expect(unzipSync(productionZip(show))['video/cues.tsv']).toEqual(raw);
  expect(data.split('\n')).toHaveLength(34);
  expect(data).toContain('night-q1\t1\tFirst light\t0\t0\tTake\tVeil\t11\tÉcho 雪\n');
  expect(data).toContain('\tHold\t\t\t\n');
  const review = await inspectExchange(show, {
    name: 'Nightfall.TSV',
    size: raw.byteLength,
    arrayBuffer: async () => raw.buffer,
  } as File);
  if (typeof review === 'string') throw Error('Expected a review');
  expect(review.table).toBe(true);
  expect(review.compare!()).toMatchObject({ rows: 32, changed: 0, show });
  expect(review.copy!()).toEqual(raw);
});

it('preserves row order, custom text, extra columns, final newline convention and reference columns', () => {
  const rows = data.trimEnd().split('\n').slice(1).reverse();
  const table =
    '\ufeffstart_s\topaque\tcue_id\tcue_name\tcue\tfade_s\r\n' +
    rows
      .map((v, i) => {
        const [id, n, name, t] = v.split('\t');
        return [
          n === '2' ? '8.00000' : t,
          '  雪 ' + i + '  ',
          id,
          n === '2' ? 'New name' : name,
          n,
          'artist value',
        ].join('\t');
      })
      .join('\r\n');
  const r = inspectTable(show, enc(table));
  expect(r.warnings.join(' ')).toContain('32 rows');
  const c = r.compare!();
  expect(c.changed).toBe(1);
  expect(c.preview[1]).toMatchObject({ fileName: 'New name', fileTime: 8 });
  expect(c.show.cues[1]).toEqual({ ...show.cues[1], time: 8, name: 'New name' });
  expect(dec(r.copy!(undefined, c.show))).toEqual(table);
  expect(dec(r.copy!())).toEqual(
    table.replace('8.00000\t', '7.707805\t').replace('New name', 'Glass strings'),
  );
});

it('names can repeat because Table DAT uses IDs and ordinals, even after cue reordering in the file', () => {
  const same = inspectTable(show, enc(data.replace('Glass strings', 'First light'))).compare!();
  const edits = same.preview.map((p) => ({ number: p.number, time: same.show.cues[p.number - 1].time }));
  const names = new Map([[2, 'First light']]);
  expect(timingProposal(show, edits, [], names, false).show?.cues[1].name).toBe('First light');
  expect(() => timingProposal(show, edits, [], names)).toThrow(/share a name/);
});

it('guarded names, apostrophes, unicode and decimal seconds survive both directions', () => {
  const s = {
    ...show,
    cues: show.cues.map((c, i) =>
      !i
        ? { ...c, id: '-guarded', name: '=NOW()', videoCall: { ...call, deck: "'wide", label: '@cue' } }
        : i === 1
          ? { ...c, time: 0.0000005, name: "'echo" }
          : c,
    ),
  };
  const bytes = exportTable(s);
  expect(dec(bytes)).toContain("'-guarded\t1\t'=NOW()\t0\t0\tTake\t''wide\t11\t'@cue");
  expect(dec(bytes)).toContain("''echo\t0.0000005");
  expect(inspectTable(s, bytes).compare!().changed).toBe(0);
});

it.each([
  ['columns', data.replace('cue_id', 'cue')],
  ['extra column', data.replace('Glass strings', 'Glass\tstrings')],
  ['ID', data.replace('night-q2', 'night-q1')],
  ['cue', data.replace('\t2\t', '\t1\t')],
  ['first time', data.replace('\t0\t0\tTake', '\t1\t0\tTake')],
  ['timing order', data.replace('7.707805', '16')],
  ['formula', data.replace('First light', '=link')],
  ['exponent', data.replace('7.707805', '7e0')],
  ['empty', data.replace('First light', ' ')],
  ['embedded newline', data.replace('First light', 'First\nLight')],
  ['too many decimals', data.replace('7.707805', '7.7078050001')],
  ['label length', data.replace('First light', 'x'.repeat(257))],
  ['extra row', data + 'a\tb\n'],
  ['mixed endings', data.replace('\n', '\r\n')],
])('refuses to transfer a malformed %s', (_, s) => {
  expect(() => inspectTable(show, enc(s)).compare!()).toThrow();
});
it('declines invalid UTF-8 and large inputs', () => {
  expect(() => inspectTable(show, new Uint8Array([255, 254]))).toThrow();
  expect(() => inspectTable(show, new Uint8Array(4 * 1024 * 1024 + 1))).toThrow(/4 MiB/);
});
