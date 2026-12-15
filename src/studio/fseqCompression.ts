import { Gunzip, Unzlib, ZipPassThrough } from 'fflate';
import { Decompress } from 'fzstd';

function fail(reason: string): never {
  throw Error('FSEQ · ' + reason);
}

// Zstandard's optional content checksum is the low 32 bits of XXH64, seed 0.
// https://github.com/Cyan4973/xxHash/blob/dev/doc/xxhash_spec.md
function contentChecksum(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const p1 = 0x9e3779b185ebca87n,
    p2 = 0xc2b2ae3d27d4eb4fn,
    p3 = 0x165667b19e3779f9n,
    p4 = 0x85ebca77c2b2ae63n,
    p5 = 0x27d4eb2f165667c5n;
  const u = (v: bigint) => BigInt.asUintN(64, v);
  const rotate = (v: bigint, k: bigint) => u((v << k) | (v >> (64n - k)));
  const round = (acc: bigint, lane: bigint) => u(rotate(u(acc + lane * p2), 31n) * p1);
  let i = 0,
    h = p5;
  if (bytes.length >= 32) {
    const a = [u(p1 + p2), p2, 0n, u(-p1)];
    while (i + 32 <= bytes.length)
      for (let j = 0; j < 4; j++, i += 8) a[j] = round(a[j], view.getBigUint64(i, true));
    h = u(rotate(a[0], 1n) + rotate(a[1], 7n) + rotate(a[2], 12n) + rotate(a[3], 18n));
    for (const lane of a) h = u((h ^ round(0n, lane)) * p1 + p4);
  }
  h = u(h + BigInt(bytes.length));
  while (i + 8 <= bytes.length) {
    h = u(rotate(h ^ round(0n, view.getBigUint64(i, true)), 27n) * p1 + p4);
    i += 8;
  }
  if (i + 4 <= bytes.length) {
    h = u(rotate(h ^ u(BigInt(view.getUint32(i, true)) * p1), 23n) * p2 + p3);
    i += 4;
  }
  while (i < bytes.length) h = u(rotate(h ^ u(BigInt(bytes[i++]) * p5), 11n) * p1);
  h = u((h ^ (h >> 33n)) * p2);
  h = u((h ^ (h >> 29n)) * p3);
  return Number((h ^ (h >> 32n)) & 0xffffffffn);
}

// Parse each frame envelope before fzstd sees the window or content size.
// FPP can concatenate Zstandard streams within a single indexed block.
// https://github.com/facebook/zstd/blob/dev/doc/zstd_compression_format.md
function zstd(bytes: Uint8Array, out: Uint8Array, view: DataView) {
  let at = 0,
    written = 0;
  while (at < bytes.length) {
    const start = at,
      base = written;
    if (at + 5 > bytes.length || view.getUint32(at, true) !== 0xfd2fb528) fail('Expected a Zstandard frame.');
    const flags = bytes[at + 4];
    if (flags & 0x1b) fail('Unsupported Zstandard flags or dictionary.');
    at += 5;
    const single = !!(flags & 32),
      field = flags >> 6;
    const width = field ? 1 << field : +single;
    const wd = single ? 0 : bytes[at++];
    if (at + width > bytes.length) fail('Truncated Zstandard header.');
    const size =
      width === 1
        ? bytes[at]
        : width === 2
          ? view.getUint16(at, true) + 256
          : width === 4
            ? view.getUint32(at, true)
            : width === 8
              ? Number(view.getBigUint64(at, true))
              : undefined;
    at += width;
    const window = single ? size! : 2 ** (10 + (wd >> 3)) * (1 + (wd & 7) / 8);
    if (window > 32 * 1024 * 1024) fail('Zstandard window exceeds 32 MiB.');
    if (size !== undefined && size > out.length - written) fail('Unexpected Zstandard content size.');
    let last = false;
    while (!last) {
      if (at + 3 > bytes.length) fail('Truncated Zstandard block.');
      const h = view.getUint16(at, true) + bytes[at + 2] * 65536;
      const kind = (h >> 1) & 3,
        n = h >> 3;
      if (kind === 3 || n > Math.min(131072, window)) fail('Invalid Zstandard block.');
      last = !!(h & 1);
      at += 3 + (kind === 1 ? 1 : n);
    }
    if (flags & 4) at += 4;
    if (at > bytes.length) fail('Incomplete Zstandard frame.');
    const stream = new Decompress((chunk) => {
      if (written + chunk.length > out.length) fail('Zstandard output exceeds its block.');
      out.set(chunk, written);
      written += chunk.length;
    });
    stream.push(bytes.subarray(start, at), true);
    if (size !== undefined && size !== written - base) fail('Zstandard content length mismatch.');
    if (flags & 4 && view.getUint32(at - 4, true) !== contentChecksum(out.subarray(base, written)))
      fail('Zstandard checksum mismatch.');
  }
  if (written !== out.length) fail('Unexpected Zstandard block length.');
}

function zlib(bytes: Uint8Array, out: Uint8Array, view: DataView) {
  const gzip = bytes[0] === 31 && bytes[1] === 139;
  if (bytes.length < (gzip ? 18 : 6)) fail('Truncated compressed stream.');
  let written = 0;
  function write(chunk: Uint8Array) {
    if (written + chunk.length > out.length) fail('Deflate output exceeds its block.');
    out.set(chunk, written);
    written += chunk.length;
  }
  const stream = gzip ? new Gunzip(write) : new Unzlib(write);
  if (stream instanceof Gunzip) stream.onmember = () => fail('Expected one gzip member per block.');
  // Bound decompressor output between callbacks. Keep the checksum trailer
  // together for the final push, even for exact multiples of the chunk size.
  let i = 0;
  while (i + 4104 < bytes.length) {
    stream.push(bytes.subarray(i, i + 4096));
    i += 4096;
  }
  stream.push(bytes.subarray(i), true);
  if (written !== out.length) fail('Unexpected deflate block length.');
  if (gzip) {
    const crc = new ZipPassThrough('block');
    crc.ondata = () => {};
    crc.push(out, true);
    if (
      view.getUint32(bytes.length - 8, true) !== crc.crc >>> 0 ||
      view.getUint32(bytes.length - 4, true) !== written
    )
      fail('gzip checksum or length mismatch.');
  } else {
    let a = 1,
      b = 0;
    for (let i = 0; i < written; i++) {
      a = (a + out[i]) % 65521;
      b = (b + a) % 65521;
    }
    if (view.getUint32(bytes.length - 4, false) !== b * 65536 + a) fail('zlib checksum mismatch.');
  }
}

export function unpackBlock(codec: number, bytes: Uint8Array, length: number): Uint8Array {
  if (length <= 0 || length > 64 * 1024 * 1024) fail('Invalid decoded block length.');
  const out = new Uint8Array(length);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  try {
    if (codec === 1) zstd(bytes, out, view);
    else if (codec === 2) zlib(bytes, out, view);
    else fail('Unknown compression.');
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('FSEQ ·')) throw e;
    fail('Corrupt or unsupported compressed block.');
  }
  return out;
}
