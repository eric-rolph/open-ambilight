import { unpackBlock } from './fseqCompression';

// Field layout and channel packing follow Falcon Player's published spec:
// https://github.com/FalconChristmas/fpp/blob/master/docs/FSEQ_Sequence_File_Format.txt
// FPP stores sparse starts zero-based. Studio exposes one-based channel numbers.
const MiB = 1024 * 1024;
const limit = 512 * MiB;
const blockLimit = 64 * MiB;
type Layout = { frames: number; channels: number; stepMs: number };
type Range = { start: number; count: number };
type Block = { first: number; offset: number; size: number };
function fail(message: string): never {
  throw Error('FSEQ · ' + message);
}
function layout({ frames, channels, stepMs }: Layout) {
  if (!Number.isInteger(frames) || frames < 1 || frames > 500000) fail('Choose 1–500,000 frames.');
  if (!Number.isInteger(channels) || channels < 1 || channels > MiB) fail('Choose 1–1,048,576 channels.');
  if (!Number.isInteger(stepMs) || stepMs < 1 || stepMs > 255)
    fail('Frame time must be 1–255 whole milliseconds.');
}

/** Optional, NUL-terminated sp field, aligned to a four-byte data offset. */
export function fseqHeaderSize(producer?: string) {
  if (producer === undefined) return 32;
  if (!/^[A-Za-z0-9 .%+-]{1,150}$/.test(producer)) fail('Invalid producer label.');
  return 32 + 4 * Math.ceil((5 + producer.length) / 4);
}

/** Allocate once, including the header, for direct render and worker transfer. */
export function allocFseq(spec: Layout, producer?: string) {
  layout(spec);
  const { frames, channels, stepMs } = spec;
  const header = fseqHeaderSize(producer);
  const length = header + frames * channels;
  if (length > limit) fail('The rendered file exceeds 512 MiB.');
  const file = new Uint8Array(length);
  const view = new DataView(file.buffer);
  file.set([80, 83, 69, 81, 32, 0, 0, 2, 32, 0]);
  view.setUint32(10, channels, true);
  view.setUint32(14, frames, true);
  file[18] = stepMs;
  // V2 files use an opaque identifier. Avoid timestamps, paths and show names.
  crypto.getRandomValues(file.subarray(24, 32));
  if (producer) {
    view.setUint16(4, header, true);
    view.setUint16(32, producer.length + 5, true);
    file.set([115, 112], 34);
    file.set(new TextEncoder().encode(producer), 36);
  }
  return { file, data: file.subarray(header) };
}

/** Full, uncompressed PSEQ v2.0. The header is aligned, the frame width is exact. */
export function encodeFseq(spec: Layout, data: Uint8Array): Uint8Array {
  layout(spec);
  if (data.length !== spec.frames * spec.channels)
    fail('Frame data length does not match the channel count and duration.');
  const out = allocFseq(spec);
  out.data.set(data);
  return out.file;
}

export type Fseq = ReturnType<typeof readFseq>;

/** Read-only view of a caller-owned file. Each frame is an independent copy.
 * Compressed payloads are validated on access. Only one decoded block is cached. */
export function readFseq(bytes: Uint8Array) {
  if (bytes.length < 28 || bytes.length > limit) fail('Choose a sequence between 28 bytes and 512 MiB.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (i: number) => view.getUint16(i, true);
  const u24 = (i: number) => u16(i) + bytes[i + 2] * 65536;
  const u32 = (i: number) => view.getUint32(i, true);
  const start = u16(4),
    minor = bytes[6],
    major = bytes[7],
    fixed = u16(8);
  if (u32(0) !== 0x51455350 || !((major === 1 && minor === 0) || (major === 2 && minor <= 3)))
    fail('Use a PSEQ file, version 1.0 or 2.0–2.3.');
  const v2 = major === 2;
  if (fixed > start || start > bytes.length || (v2 ? fixed < 32 : fixed !== 28))
    fail('Invalid header boundaries.');
  if (bytes[19] || (v2 && bytes[23])) fail('Unsupported header flags.');
  const storedChannels = u32(10),
    frames = u32(14),
    stepMs = bytes[18];
  layout({ frames, channels: storedChannels, stepMs });
  const codec = v2 ? bytes[20] & 15 : 0;
  const slots = v2 ? bytes[21] + ((bytes[20] & 0xf0) << 4) : 0;
  if (codec > 2 || !!slots !== !!codec || (!minor && slots > 255))
    fail('Invalid compression type or block count.');
  const indexed: Block[] = [];
  let dataEnd = start;
  let ranges: Range[] = [];
  function table(at: number, count: number) {
    if (count > 65536) fail('Too many sparse channel ranges.');
    return Array.from({ length: count }, (_, i) => ({
      start: u24(at + i * 6) + 1,
      count: u24(at + i * 6 + 3),
    }));
  }
  if (v2) {
    const end = 32 + slots * 8;
    const n = (fixed - end) / 6;
    if (!Number.isInteger(n) || n < 0 || (n & 255) !== bytes[22] || (minor >= 3 && n > 255))
      fail('Invalid fixed header or sparse table size.');
    let padding = false;
    for (let pos = 32; pos < end; pos += 8) {
      const first = u32(pos),
        size = u32(pos + 4);
      if (!size && !first) {
        padding = true;
        continue;
      }
      if (
        !size ||
        size > blockLimit ||
        padding ||
        first >= frames ||
        (indexed.length ? first <= indexed.at(-1)!.first : first !== 0)
      )
        fail('Invalid compressed block index or size over 64 MiB.');
      indexed.push({ first, offset: dataEnd, size });
      dataEnd += size;
    }
    if (codec && !indexed.length) fail('Missing compressed blocks.');
    ranges = table(end, n);
  }
  function blockBytes(i: number) {
    return ((indexed[i + 1]?.first ?? frames) - indexed[i].first) * storedChannels;
  }
  if (!codec) dataEnd += frames * storedChannels;
  if (dataEnd > bytes.length) fail('Truncated sequence data.');
  if (indexed.some((_, i) => blockBytes(i) > blockLimit)) fail('A decoded block exceeds 64 MiB.');
  const metadata: { code: string; bytes: number }[] = [];
  const extended: { offset: number; end: number }[] = [];
  let producer: string | undefined, media: string | undefined;
  let pos = fixed;
  const codeAt = (i: number) => String.fromCharCode(bytes[i], bytes[i + 1]);
  let hasTable = false;
  while (pos + 4 <= start && u32(pos)) {
    const size = u16(pos);
    if (size < 4 || pos + size > start) fail('Invalid variable header size.');
    let code = codeAt(pos + 2),
      at = pos + 4,
      length = size - 4;
    pos += size;
    if (code === 'ED') {
      if (minor < 2 || size !== 18) fail('Invalid extended metadata header.');
      code = codeAt(at);
      length = u32(at + 10);
      at = Number(view.getBigUint64(at + 2, true));
      if (at < dataEnd || at + length > bytes.length) fail('Invalid extended metadata offset.');
      extended.push({ offset: at, end: at + length });
    }
    metadata.push({ code, bytes: length });
    if (code === 'SR') {
      if (minor < 3 || hasTable || ranges.length !== 255 || length <= 255 * 6 || length % 6)
        fail('Invalid extended sparse range table.');
      hasTable = true;
      const all = table(at, length / 6);
      if (ranges.some((r, i) => all[i].start !== r.start || all[i].count !== r.count))
        fail('Extended sparse ranges disagree with the fixed header.');
      ranges = all;
    }
    if ((code === 'sp' || code === 'mf') && length <= 4096) {
      const text = new TextDecoder().decode(bytes.subarray(at, at + length)).replace(/\0+$/, '');
      const label = code === 'mf' ? text.split(/[\\/:]/).pop() : text;
      if (label && label.length <= 160 && !/[\x00-\x1f\x7f\\/:]/.test(label)) {
        if (code === 'sp') producer = label;
        else media = label;
      }
    }
  }
  if (bytes.subarray(pos, start).some(Boolean)) fail('Unexpected header padding.');
  for (const part of extended.sort((a, b) => a.offset - b.offset || a.end - b.end)) {
    if (part.offset !== dataEnd) fail('Overlapping or disconnected extended metadata.');
    dataEnd = part.end;
  }
  if (dataEnd !== bytes.length) fail('Unaccounted bytes after the sequence.');
  let channels = storedChannels;
  if (ranges.length) {
    channels = 0;
    let sum = 0;
    for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
      if (!r.count || r.start <= channels) fail('Overlapping or empty sparse channel ranges.');
      channels = r.start + r.count - 1;
      sum += r.count;
    }
    if (sum !== storedChannels) fail('Sparse ranges do not add up to the stored frame size.');
    layout({ frames, channels, stepMs });
  }
  let cached: number | undefined, decoded: Uint8Array | undefined;
  function packed(index: number) {
    if (!codec) return bytes.subarray(start + index * storedChannels, start + (index + 1) * storedChannels);
    let i = 0,
      hi = indexed.length;
    while (i + 1 < hi) {
      const mid = (i + hi) >> 1;
      if (indexed[mid].first <= index) i = mid;
      else hi = mid;
    }
    const block = indexed[i];
    if (cached !== i || !decoded) {
      decoded = undefined;
      cached = undefined;
      decoded = unpackBlock(codec, bytes.subarray(block.offset, block.offset + block.size), blockBytes(i));
      cached = i;
    }
    const begin = (index - block.first) * storedChannels;
    return decoded.subarray(begin, begin + storedChannels);
  }
  function frame(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= frames) fail('Frame index outside the sequence.');
    const source = packed(index);
    if (!ranges.length) return new Uint8Array(source);
    const out = new Uint8Array(channels);
    let from = 0;
    for (const r of ranges) {
      out.set(source.subarray(from, from + r.count), r.start - 1);
      from += r.count;
    }
    return out;
  }
  return {
    version: major + '.' + minor,
    stepMs,
    frames,
    channels,
    storedChannels,
    compression: (['none', 'zstd', 'zlib'] as const)[codec],
    ranges: ranges.map((r) => ({ ...r })),
    blocks: indexed.length,
    metadata,
    producer,
    media,
    frame,
  };
}
