import { returnTable } from './touchTable';

// Observed standalone .table layout in expanded TouchDesigner projects.
// "1\n*" + four big-endian uint32s, followed by row-major text cells.
// A cell stores its tag and UTF-8 byte length instead of a TSV separator.
const magic = Uint8Array.of(49, 10, 42);
const header = 19;
const cellHeader = 8;
const textTag = 2;
const maxTsv = 4 * 1024 * 1024;
const maxDat = header + maxTsv + (cellHeader - 1) * 513 * 128;

/** Write only reviewed cue tables. No network, expressions or DAT callbacks. */
export function encodeTouchDat(tsv: Uint8Array): Uint8Array {
  const rows = returnTable(tsv);
  const encoder = new TextEncoder();
  const lines = rows.map(([, line]) => {
    if (typeof line !== 'string') throw Error('Expected Table DAT text rows.');
    return encoder.encode(line);
  });
  const columns = lines[0].reduce((count, value) => count + Number(value === 9), 1);
  const length = lines.reduce((n, row) => n + row.length + 1, 0);
  if (length > maxTsv) throw Error('The normalized cue table exceeds 4 MiB.');
  const bytes = new Uint8Array(header + length + (cellHeader - 1) * rows.length * columns);
  const view = new DataView(bytes.buffer);
  bytes.set(magic);
  view.setUint32(3, 1);
  view.setUint32(7, rows.length);
  view.setUint32(11, columns);
  view.setUint32(15, 0);
  let offset = header;
  for (const row of lines) {
    let start = 0;
    for (let i = 0; i <= row.length; ++i) {
      if (i !== row.length && row[i] !== 9) continue;
      view.setUint32(offset, textTag);
      view.setUint32(offset + 4, i - start);
      bytes.set(row.subarray(start, i), offset + cellHeader);
      offset += cellHeader + i - start;
      start = i + 1;
    }
  }
  return bytes;
}

/** Recover a canonical UTF-8 TSV. A missing cell, an extra byte or any
 * unrecognized tag invalidates the entire file before it reaches Studio. */
export function decodeTouchDat(bytes: Uint8Array): Uint8Array {
  if (bytes.length > maxDat) throw Error('Choose a .table with up to 4 MiB of cue data.');
  if (bytes.length < header || magic.some((v, i) => bytes[i] !== v))
    throw Error('Expected a TouchDesigner .table file.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(3) !== 1 || view.getUint32(15) !== 0)
    throw Error('Unsupported Table DAT version or flags.');
  const rows = view.getUint32(7);
  const columns = view.getUint32(11);
  if (rows < 2 || rows > 513 || columns < 4 || columns > 128)
    throw Error('Include a header, 1–512 cues and 4–128 columns.');
  const cells = rows * columns;
  const length = bytes.length - header - (cellHeader - 1) * cells;
  if (length > maxTsv) throw Error('The decoded cue table exceeds 4 MiB.');
  if (length < cells) throw Error('Missing Table DAT cells.');
  const tsv = new Uint8Array(length);
  let offset = header, dest = 0;
  for (let i = 0; i < cells; i++) {
    if (offset + cellHeader > bytes.length || view.getUint32(offset) !== textTag)
      throw Error('Use only text cells in the Table DAT.');
    const size = view.getUint32(offset + 4);
    offset += cellHeader;
    // Reserve the remaining headers even when a cell claims the entire file.
    if (size > bytes.length - offset - (cells - i - 1) * cellHeader)
      throw Error('Table DAT cell length exceeds the available data.');
    const cell = bytes.subarray(offset, offset + size);
    if (cell.some((v) => v < 32 || v === 127) ||
        (cell[0] === 239 && cell[1] === 187 && cell[2] === 191))
      throw Error('Remove control characters and byte-order marks from Table DAT cells.');
    tsv.set(cell, dest);
    dest += size;
    tsv[dest++] = (i + 1) % columns ? 9 : 10;
    offset += size;
  }
  if (offset !== bytes.length) throw Error('Unexpected trailing Table DAT bytes.');
  returnTable(tsv);
  return tsv;
}
