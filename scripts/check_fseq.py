"""Offline, independent FSEQ rehearsal checks. Python 3.10+, zstandard for Zstd files."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import struct
import zlib


MIB = 1024 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def zstd():
    try:
        import zstandard
        return zstandard
    except ImportError:
        raise ValueError("For Zstd, install zstandard==0.26.0 in a local environment.") from None


def unpack_block(codec, payload, expected):
    require(expected <= 64 * MIB, "Compression block exceeds 64 MiB decoded.")
    if codec == 1:
        z = zstd()
        try:
            params = z.get_frame_parameters(payload)
            require(params.content_size in (expected, z.CONTENTSIZE_UNKNOWN), "Zstd size mismatch.")
            require(params.window_size <= 64 * MIB, "Zstd window exceeds 64 MiB.")
            # libzstd checks frame checksums where supplied. Reject trailing streams.
            raw = z.ZstdDecompressor().decompress(
                payload, max_output_size=expected, allow_extra_data=False)
        except z.ZstdError as exc:
            raise ValueError(f"Invalid Zstd stream: {exc}") from exc
    else:
        stream = zlib.decompressobj(wbits=47)
        raw = stream.decompress(payload, expected + 1)
        require(stream.eof and not stream.unused_data, "Invalid zlib/gzip block boundary.")
    require(len(raw) == expected, "Unexpected decoded block length.")
    return raw


def ranges(table):
    require(len(table) % 6 == 0, "Incomplete sparse entry.")
    return [(int.from_bytes(table[i:i+3], 'little'), int.from_bytes(table[i+3:i+6], 'little'))
            for i in range(0, len(table), 6)]


class Sequence:
    def __init__(self, path):
        require(28 <= path.stat().st_size <= 512 * MIB, "Expected 28 bytes to 512 MiB.")
        b = self.data = path.read_bytes()
        tag, start, minor, major, fixed, width, count, step, flags = struct.unpack_from('<4sHBBHIIBB', b)
        require(tag == b'PSEQ' and (major == 1 and not minor or major == 2 and minor <= 3),
                "Expected PSEQ v1.0 or v2.0–2.3.")
        require(0 < width and 0 < count <= 500000 and step and not flags, "Invalid timing, channels or flags.")
        require(fixed <= start <= len(b), "Invalid header boundary.")
        self.start, self.width, self.count, self.step = start, width, count, step
        self.blocks, self.spans = [], []
        slots = codec = 0
        uid = None
        if major == 1:
            require(fixed == 28, "Unexpected v1 header.")
        else:
            require(fixed >= 32 and not b[23], "Unexpected v2 header.")
            codec = b[20] & 15
            slots = b[21] + ((b[20] >> 4) << 8)
            uid = b[24:32][::-1].hex()
            require(codec in (0, 1, 2) and bool(codec) == bool(slots), "Unknown codec or block table.")
            require(minor >= 1 or slots < 256, "Block count requires v2.1.")
            end = 32 + slots * 8
            require(fixed == end + b[22] * 6, "Bad fixed header length.")
            padding = False
            for frame, size in struct.iter_unpack('<II', b[32:end]):
                if not size:
                    require(not frame, "Invalid padding in block table.")
                    padding = True
                    continue
                require(not padding, "Compression entry after padding.")
                require(frame < count and (frame > self.blocks[-1][0] if self.blocks else frame == 0),
                        "Invalid block start.")
                self.blocks.append((frame, size))
            require(not codec or self.blocks, "Missing compressed data.")
            self.spans = ranges(b[end:fixed])
        self.codec = codec
        data_end = start + (sum(n for _, n in self.blocks) if codec else width * count)
        require(data_end <= len(b), "Truncated sequence payload.")
        metadata = []
        extended = []
        pos = fixed
        while pos < start and any(b[pos:min(pos + 4, start)]):
            require(pos + 4 <= start, "Short variable header.")
            size, code = struct.unpack_from('<H2s', b, pos)
            require(4 <= size <= start - pos, "Invalid variable header length.")
            field = memoryview(b)[pos + 4:pos + size]
            pos += size
            if code == b'ED':
                require(minor >= 2 and size == 18, "Invalid extended metadata.")
                code, off, length = struct.unpack('<2sQI', field)
                require(data_end <= off and off + length <= len(b), "Invalid metadata offset.")
                extended.append((off, off + length))
                field = memoryview(b)[off:off + length]
            # Do not print media paths, commands, embedded projects or other payloads.
            info = {"tag": code.decode('ascii', 'replace'), "bytes": len(field)}
            if code == b'sp' and len(field) <= 160:
                label = bytes(field).rstrip(b'\0').decode('utf-8', 'replace')
                if label.isprintable() and not any(c in label for c in '/\\:'):
                    info["producer"] = label
            if code == b'SR':
                require(minor >= 3 and len(field) <= 65536 * 6, "Unexpected extended sparse table.")
                table = ranges(field)
                require(len(self.spans) == 255 and table[:255] == self.spans, "Sparse table mismatch.")
                self.spans = table
            metadata.append(info)
        require(not any(b[pos:start]), "Invalid header padding.")
        for off, end in sorted(extended):
            require(off == data_end, "Extended data overlaps or has gaps.")
            data_end = end
        require(data_end == len(b), "Unaccounted bytes after the sequence.")
        high = 0
        for first, length in sorted(self.spans or [(0, width)]):
            require(first >= high and length > 0, "Overlapping or empty sparse range.")
            high = first + length
        if self.spans:
            require(sum(n for _, n in self.spans) == width, "Sparse widths do not cover the packed frame.")
        require(high <= 8 * MIB and high * count <= 512 * MIB, "Expanded data exceeds checker limits.")
        self.high = high
        self.info = dict(version=f"{major}.{minor}", uid_hex=uid, file_bytes=len(b),
                         file_sha256=sha256(b).hexdigest(), codec=['raw', 'zstd', 'zlib/gzip'][codec],
                         blocks=len(self.blocks), block_slots=slots, data_offset=start, fields=metadata,
                         frames=count, step_ms=step, duration_ms=count * step, packed_channels=width,
                         channels=high, sparse_ranges=len(self.spans))

    def frames(self):
        """Yield dense absolute channels with gaps zeroed, one frame at a time."""
        blocks = self.blocks or [(0, self.count * self.width)]
        offset = self.start
        for i, (first, size) in enumerate(blocks):
            stop = blocks[i + 1][0] if i + 1 < len(blocks) else self.count
            buf = memoryview(self.data)[offset:offset + size]
            offset += size
            if self.codec:
                buf = memoryview(unpack_block(self.codec, buf, self.width * (stop - first)))
            for pos in range(0, len(buf), self.width):
                frame = buf[pos:pos + self.width]
                if not self.spans:
                    yield frame
                    continue
                dense = bytearray(self.high)
                cursor = 0
                for start, length in self.spans:
                    dense[start:start + length] = frame[cursor:cursor + length]
                    cursor += length
                yield dense


def inspect(source, frames, channels, compare=None, offset=None):
    require(all(0 < c <= source.high for c in channels), "Channels start at 1.")
    require(all(0 <= n < source.count for n in frames), "Frames start at 0.")
    result = dict(source.info)
    digest = sha256()
    selected = {}
    stats = {c: dict(min=255, max=0, nonzero=0, total=0) for c in channels}
    if compare:
        require(source.step == compare.step and source.high == compare.high,
                "Step or absolute channel count changed.")
        if offset is None:
            require(source.count == compare.count, "Frame count changed. For an excerpt provide --offset.")
            offset = 0
        require(0 <= offset <= source.count - compare.count, "Returned interval exceeds source.")
        target = compare.frames()
        matched = sha256()
    for n, frame in enumerate(source.frames()):
        digest.update(frame)
        if n in frames:
            selected[n] = dict(sha256=sha256(frame).hexdigest(), values={c: frame[c-1] for c in stats})
        for c, values in stats.items():
            v = frame[c-1]
            values['min'] = min(v, values['min'])
            values['max'] = max(v, values['max'])
            values['nonzero'] += bool(v)
            values['total'] += v
        if compare and offset <= n < offset + compare.count:
            other = next(target)
            if frame != other:
                k = next(k for k, v in enumerate(frame) if other[k] != v)
                raise ValueError(f"Mismatch at source frame {n}, returned frame {n-offset}, "
                                 f"channel {k+1}: {frame[k]} != {other[k]}.")
            matched.update(other)
    if compare:
        result['comparison'] = dict(compare.info, source_offset=offset, matched_sha256=matched.hexdigest())
    result.update(dense_sha256=digest.hexdigest(), selected_frames=selected, channel_stats=stats)
    return result


def specimens(directory):
    """Synthetic test patterns only. Never route these numbers to physical equipment."""
    directory.mkdir(parents=True, exist_ok=True)
    step = 25

    def write(name, payload, count, codec=0, spans=(), version=2):
        width = len(payload) // count
        blocks = bytearray()
        if codec:
            size = width * 4
            packed = bytearray()
            if codec == 1:
                compressor = zstd().ZstdCompressor(level=3, write_content_size=False, write_checksum=True)
            for i in range(0, len(payload), size):
                piece = payload[i:i+size]
                block = compressor.compress(piece) if codec == 1 else zlib.compress(piece)
                blocks.extend(struct.pack('<II', i // width, len(block)))
                packed.extend(block)
            payload = packed
        slots = len(blocks) // 8
        table = b''.join(n.to_bytes(3, 'little') for span in spans for n in span)
        extension = (b'\0\0\0\0\x01\x02\0\0' if version == 1 else
                     struct.pack('<BBBBQ', codec + ((slots >> 8) << 4), slots & 255, len(spans), 0, 7001))
        fixed = 20 + len(extension) + len(blocks) + len(table)
        producer = b'Open Ambilight offline QA\0'
        meta = struct.pack('<H2s', len(producer) + 4, b'sp') + producer
        start = (fixed + len(meta) + 3) & ~3
        header = struct.pack('<4sHBBHIIBB', b'PSEQ', start, 2 if version == 2 else 0,
                             version, fixed, width, count, step, 0)
        path = directory / name
        with path.open('xb') as out:
            out.write((header + extension + blocks + table + meta).ljust(start, b'\0'))
            out.write(payload)
        print(path.name, path.stat().st_size)

    # Repeated moving RGB ramps at distinct phases. Center and edge pixels differ.
    ramp = bytes(255 - abs(255 - 2*t) for t in range(256))
    def pixels(length, frame):
        pattern = bytearray(3*256)
        for i, phase in enumerate((0, 85, 170)):
            start = (frame*3 + phase) % 256
            pattern[i::3] = ramp[start:] + ramp[:start]
        return (pattern * ((length+255)//256))[:length*3]

    home = b''.join(pixels(120, t) for t in range(240))
    write('home.fseq', home, 240, version=1)
    write('home-zlib.fseq', home, 240, codec=2)
    write('home-dense.fseq', home, 240)
    write('home-cut.fseq', home[17*360:137*360], 120)
    # Nightfall's production bank sizes and offsets, in cable order. Zero-based.
    banks = [(96, 65, 8), (48, 54, 0), (24, 15, 5), (24, 68, 35),
             (48, 89, 3), (128, 192, None), (32, 24, None)]
    spans, dimmers = [], []
    width = 0
    for count, slots, dimmer in banks:
        if dimmer is not None:
            dimmers.extend(width + j*slots + dimmer for j in range(count))
        width += count*slots
        while count:
            n = min(count, 16 if slots == 24 else 512//slots)
            spans.append((len(spans)*512, n*slots))
            count -= n
    require(len(spans) == 101 and width == 40440, "Unexpected rig shape.")
    payload = bytearray()
    for t in range(1200):
        frame = bytearray(width)
        for j, slot in enumerate(dimmers):
            frame[slot] = ramp[(t*5 + j*13) % 256]
        frame[-8448*3:] = pixels(8448, t)
        payload.extend(frame)
    write('arena.fseq', payload, 1200, 1, spans)
    write('arena-packed.fseq', payload, 1200, spans=spans)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('file', type=Path, nargs='?')
    parser.add_argument('--frame', type=int, action='append', default=[], help="Zero based, repeatable")
    parser.add_argument('--channel', type=int, action='append', default=[], help="One based, repeatable")
    parser.add_argument('--compare', type=Path, help="Check a lossless return or a contiguous excerpt")
    parser.add_argument('--offset', type=int, help="First source frame of an excerpt, starting at 0")
    parser.add_argument('--generate', type=Path, help="Write deterministic local test files to a fresh folder")
    args = parser.parse_args()
    try:
        if args.generate:
            if args.file or args.compare or args.offset is not None or args.channel or args.frame:
                parser.error('Use --generate by itself.')
            specimens(args.generate)
            return
        if not args.file or (args.offset is not None and not args.compare):
            parser.error('Supply a source and use --offset only with --compare.')
        source = Sequence(args.file)
        frames = set(args.frame or [0, source.count // 2, source.count - 1])
        compare = Sequence(args.compare) if args.compare else None
        print(json.dumps(inspect(source, frames, args.channel, compare, args.offset), indent=2))
    except (ValueError, OSError, zlib.error, struct.error) as exc:
        parser.exit(1, f'FSEQ check failed: {exc}\n')


if __name__ == '__main__':
    main()
