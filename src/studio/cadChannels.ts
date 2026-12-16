import type { Patch } from './patch';

/**
 * One isolated instant, ordered by physical address. The snapshot owns its
 * buffer so the worker can transfer it without detaching either player.
 * Four words per assigned address, regardless of gaps between universes.
 */
export type CadChannels = { at: number; count: number; data: Int32Array<ArrayBuffer> };

const stride = 4;
// Physical addresses use 24 bits (32,768 universes of 512 slots).
const reassigned = 1 << 24;

type Span = {
  start: number;
  end: number;
  owner: number;
  local: number;
  offset: number;
  side: 0 | 1;
  index: number;
};

function collect(patch: Patch, packet: Uint8Array, side: 0 | 1, spans: Span[]) {
  if (!patch.valid) throw Error(patch.errors[0]);
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  if (
    packet.length < 8 + patch.universes.length * 514 ||
    view.getUint32(0) !== (patch.holdMask ? 0x4f414432 : 0x4f414431) ||
    view.getUint16(4) !== patch.universes.length ||
    patch.universes.some((u, i) => view.getUint16(8 + 514 * i) !== u)
  )
    throw Error('The DMX frame does not match the patch.');
  patch.rows.forEach((row, owner) => {
    // A manufacturer's whole personality is one span. Generic strips can
    // cross universes, leaving gaps where a whole pixel would not fit.
    const width = row.custom ? row.channels : row.channels / row.fixture.ledCount;
    let local = 0;
    for (const { universe, channel, count, offset } of row.spans) {
      const start = (universe - 1) * 512 + channel - 1;
      const slots = count * width;
      spans.push({ start, end: start + slots, owner, local, offset, side, index: 0 });
      local += slots;
    }
  });
}

/** Read the encoded frame, including dark and muted fixtures. Never infer
 * control levels from simulated stage colors or preview poses. */
export function packCadChannels(
  before: Patch,
  after: Patch,
  left: Uint8Array,
  right: Uint8Array,
  at: number,
): CadChannels {
  const spans: Span[] = [];
  collect(before, left, 0, spans);
  collect(after, right, 1, spans);
  spans.sort((a, b) => a.start - b.start);
  let count = 0,
    end = 0;
  for (const span of spans) {
    // Overlapping intervals share the same indices. Never allocate holes.
    span.index = count - Math.max(0, end - span.start);
    end = Math.max(end, span.end);
    count = Math.max(count, span.index + span.end - span.start);
  }
  const data = new Int32Array(count * stride);
  for (const span of spans) {
    const packet = span.side ? right : left;
    // Each owner occupies one 16-bit half, with zero reserved for absent.
    const owner = (span.owner + 1) << (span.side * 16);
    let i = stride * span.index;
    for (let j = 0; j < span.end - span.start; j++, i += stride) {
      data[i] = span.start + j;
      data[i + 1] |= owner;
      // Up to 1,000,000 local RGBW slots and one physical byte fit one word.
      data[i + 2 + span.side] = ((span.local + j) << 8) | packet[span.offset + j];
      const a = (data[i + 1] & 0xffff) - 1,
        b = (data[i + 1] >>> 16) - 1;
      if (
        a >= 0 &&
        b >= 0 &&
        (before.rows[a].id !== after.rows[b].id || data[i + 2] >>> 8 !== data[i + 3] >>> 8)
      )
        data[i] |= reassigned;
    }
  }
  return { at, count, data };
}

/** One-based physical address, zero-based owner and local slot. A missing
 * side returns -1 for all three fields. Its absence is never a value change. */
export function cadChannel({ count, data }: CadChannels, index: number) {
  if (!Number.isInteger(index) || index < 0 || index >= count || data.length !== count * stride)
    throw RangeError('Choose an assigned channel in this snapshot.');
  const i = index * stride;
  const address = data[i] & (reassigned - 1);
  const beforeOwner = (data[i + 1] & 0xffff) - 1;
  const afterOwner = (data[i + 1] >>> 16) - 1;
  const from = beforeOwner < 0 ? -1 : data[i + 2] & 255;
  const to = afterOwner < 0 ? -1 : data[i + 3] & 255;
  return {
    universe: (address >>> 9) + 1,
    channel: (address & 511) + 1,
    beforeOwner,
    afterOwner,
    beforeSlot: beforeOwner < 0 ? -1 : data[i + 2] >>> 8,
    afterSlot: afterOwner < 0 ? -1 : data[i + 3] >>> 8,
    from,
    to,
    reassigned: !!(data[i] & reassigned),
    changed: from >= 0 && to >= 0 && from !== to,
  };
}
