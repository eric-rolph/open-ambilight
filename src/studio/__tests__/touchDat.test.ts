import { describe, expect, it } from 'vitest';
import { decodeTouchDat, encodeTouchDat } from '../touchDat';
import { exportTable } from '../touchTable';
import { productionNightfall } from '../nightfallRig';

const bytes = (s: string) => new TextEncoder().encode(s);
const minimal = 'cue_id\tcue\tcue_name\tstart_s\nid\t1\t雪\t0\n';
// Independent wire example. The three UTF-8 bytes of 雪 count as three,
// irrespective of the number of code points or UTF-16 code units.
const wire = Uint8Array.of(
  49, 10, 42, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 4, 0, 0, 0, 0,
  0, 0, 0, 2, 0, 0, 0, 6, ...bytes('cue_id'),
  0, 0, 0, 2, 0, 0, 0, 3, ...bytes('cue'),
  0, 0, 0, 2, 0, 0, 0, 8, ...bytes('cue_name'),
  0, 0, 0, 2, 0, 0, 0, 7, ...bytes('start_s'),
  0, 0, 0, 2, 0, 0, 0, 2, 105, 100,
  0, 0, 0, 2, 0, 0, 0, 1, 49,
  0, 0, 0, 2, 0, 0, 0, 3, 233, 155, 170,
  0, 0, 0, 2, 0, 0, 0, 1, 48,
);

describe('TouchDesigner text Table DAT cue files', () => {
  it('matches an independent two-row fixture and normalizes only TSV framing', () => {
    const input = bytes('\ufeff' + minimal.replaceAll('\n', '\r\n').slice(0, -2));
    expect(encodeTouchDat(input)).toEqual(wire);
    const offset = Uint8Array.of(0, 255, ...wire, 43).subarray(2, wire.length + 2);
    expect(decodeTouchDat(offset)).toEqual(bytes(minimal));
    expect(encodeTouchDat(decodeTouchDat(offset))).toEqual(wire);
  });

  it('preserves all Nightfall cues including trailing blank video columns', () => {
    const data = exportTable(productionNightfall(false, 'redrocks'));
    const file = encodeTouchDat(data);
    const view = new DataView(file.buffer, file.byteOffset);
    expect(view.getUint32(7)).toBe(33);
    expect(view.getUint32(11)).toBe(9);
    expect(file.length).toBe(data.length + 19 + 33 * 9 * 7);
    expect(decodeTouchDat(file)).toEqual(data);
  });

  it('preserves optional columns, escaped cue labels, empty cells, custom data and row order', () => {
    const text = 'cue\tcue_name\tcue_id\tstart_s\textra\tempty\n' +
      "2\t'=Call\tbeta\t0.001\t  🌙  \t\n1\t''Echo\t'-id\t0\t\t\n";
    expect(decodeTouchDat(encodeTouchDat(bytes(text)))).toEqual(bytes(text));
  });

  it.each([
    [3, 2], [7, 1], [7, 514], [7, 0xffffffff], [11, 3], [11, 129], [15, 1],
    [19, 0], [19, 1], [19, 3], [23, 0xffffffff], [23, 7], [wire.length - 5, 0],
  ])('refuses unsupported header or cell field at byte %i with value %i', (offset, value) => {
    const changed = wire.slice();
    new DataView(changed.buffer).setUint32(offset, value);
    expect(() => decodeTouchDat(changed)).toThrow();
  });

  it('rejects bad magic, truncated cells, trailing bytes, invalid UTF-8 and hidden delimiters', () => {
    for (const item of [new Uint8Array(), wire.slice(0, 18), wire.slice(0, -1), Uint8Array.of(...wire, 0)]) {
      expect(() => decodeTouchDat(item)).toThrow();
    }
    for (const [offset, value] of [[0, 48], [1, 13], [2, 35], [27, 0], [27, 9], [27, 10], [27, 13],
      [wire.length - 10, 255], [wire.length - 1, 49]]) {
      const data = wire.slice();
      data[offset] = value;
      expect(() => decodeTouchDat(data)).toThrow();
    }
  });

  it('enforces cue-table constraints and size limits in both directions', () => {
    for (const text of ['', 'text', minimal.replace('cue_id', 'column'), minimal.replace('\t1\t', '\t0\t'),
      minimal.replace('雪', '=formula'), minimal.replace('雪', '  ')]) {
      expect(() => encodeTouchDat(bytes(text))).toThrow();
    }
    expect(() => encodeTouchDat(new Uint8Array(4 * 1024 * 1024 + 1))).toThrow(/4 MiB/);
    expect(() => decodeTouchDat(new Uint8Array(5 * 1024 * 1024 + 1))).toThrow(/MiB/);
    const oversized = new Uint8Array(4 * 1024 * 1024 + 19 + 7 * 8 + 1);
    oversized.set(wire);
    expect(() => decodeTouchDat(oversized)).toThrow(/4 MiB/);
  });

  it('rejects an embedded UTF-8 BOM even at the first cell, where TSV would consume it', () => {
    const inserted = Uint8Array.of(...wire.slice(0, 27), 239, 187, 191, ...wire.slice(27));
    new DataView(inserted.buffer).setUint32(23, 9);
    expect(() => decodeTouchDat(inserted)).toThrow(/byte-order/);
  });
});
