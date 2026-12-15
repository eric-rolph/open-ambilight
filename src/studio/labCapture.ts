import { readLightingCapture } from './lightingCapture';
import type { Patch } from './patch';

export type LabCapture = {
  file: ArrayBuffer;
  protocol: 'artnet' | 'sacn';
  firstUniverse: number; // network address of Studio U1
  startMs: number; // time of first matching data packet in show
};

/** Match the captured source and destination before comparing. A second sender
 * or route is ambiguous, never a pool of packets from which to pick a match. */
export function compareCapture(input: LabCapture, frames: number, patch: Patch) {
  const { file, protocol, firstUniverse, startMs } = input;
  const art = protocol === 'artnet';
  if (
    !patch.valid ||
    !patch.universes.length ||
    !Number.isSafeInteger(frames) ||
    frames < 1 ||
    (!art && protocol !== 'sacn') ||
    !Number.isInteger(firstUniverse) ||
    firstUniverse < (art ? 0 : 1) ||
    firstUniverse + Math.max(...patch.universes) - 1 > (art ? 32767 : 63999) ||
    !Number.isInteger(startMs) ||
    startMs < 0 ||
    startMs >= frames * 25
  )
    throw Error('Check capture protocol, first network universe and show time.');
  const ports = new Map(
    patch.universes.map((u, i) => [
      u,
      {
        universe: u,
        offset: 10 + i * 514,
        owner: '',
        count: 0,
        seen: 0,
        first: -1,
        last: -1,
        missing: 0,
        duplicates: 0,
        short: 0,
        ambiguous: 0,
        mismatched: 0,
        compared: 0,
        maxSkewMs: 0,
      },
    ]),
  );
  type Port = typeof ports extends Map<number, infer P> ? P : never;
  const byTick = new Map<number, { p: Port; slots: Uint8Array }[]>();
  let zero: number | undefined,
    outside = 0,
    other = 0;
  const scan = readLightingCapture(file, (event, ms, slots) => {
    const p = ports.get(event.universe - firstUniverse + 1);
    if (event.protocol !== protocol || !p) {
      other++;
      return;
    }
    zero ??= ms;
    const at = ms - zero + startMs,
      tick = Math.round(at / 25);
    if (tick < 0 || tick >= frames) {
      outside++;
      return;
    }
    const key = [event.from, event.id, event.to].join('/');
    if (!p.owner) p.owner = key;
    if (p.owner !== key) {
      p.ambiguous++;
      return;
    }
    if (tick === p.last) {
      p.duplicates++;
      return;
    }
    if (p.first < 0) p.first = tick;
    p.last = tick;
    p.maxSkewMs = Math.max(p.maxSkewMs, Math.abs(tick * 25 - at));
    if (slots.length !== 512) p.short++;
    p.count++;
    if (!byTick.has(tick)) byTick.set(tick, []);
    byTick.get(tick)!.push({ p, slots });
  });
  if (!byTick.size)
    throw Error('No active lighting packets match this patch. Check the protocol and U1 mapping.');
  const samples: {
    tick: number;
    universe: number;
    channel: number;
    fixture: string;
    expected: number;
    observed: number;
  }[] = [];
  const spans = new Map<number, { start: number; end: number; name: string }[]>();
  for (const row of patch.rows)
    for (const s of row.spans) {
      if (!spans.has(s.universe)) spans.set(s.universe, []);
      spans
        .get(s.universe)!
        .push({
          start: s.channel,
          end: s.channel + s.count * (row.custom ? row.channels : row.channels / row.fixture.ledCount),
          name: row.fixture.name,
        });
    }
  return {
    check(tick: number, wire: Uint8Array) {
      const batch = byTick.get(tick);
      if (!batch) return;
      const header = new DataView(wire.buffer, wire.byteOffset, wire.byteLength);
      if (
        wire.length < 8 + patch.universes.length * 514 ||
        ![0x4f414431, 0x4f414432].includes(header.getUint32(0)) ||
        header.getUint16(4) !== patch.universes.length
      )
        throw Error('Expected a complete Studio wire frame.');
      for (const { p, slots } of batch) {
        if (header.getUint16(p.offset - 2) !== p.universe) throw Error('Unexpected Studio wire universe.');
        p.seen++;
        p.compared += slots.length;
        for (let i = 0; i < slots.length; i++) {
          const expected = wire[p.offset + i];
          if (expected === slots[i]) continue;
          p.mismatched++;
          if (samples.length < 24)
            samples.push({
              tick,
              universe: p.universe,
              channel: i + 1,
              fixture:
                spans.get(p.universe)?.find((s) => i + 1 >= s.start && i + 1 < s.end)?.name ?? 'Unpatched',
              expected,
              observed: slots[i],
            });
        }
      }
      byTick.delete(tick);
    },
    finish() {
      const list = [...ports.values()].map(({ owner, offset, ...s }) => s);
      const first = Math.min(...list.filter((p) => p.count).map((p) => p.first)),
        last = Math.max(...list.map((p) => p.last));
      for (const p of list) p.missing = last - first + 1 - p.count;
      const missing = list.reduce((n, x) => n + x.missing, 0),
        compared = list.reduce((n, x) => n + x.compared, 0),
        mismatched = list.reduce((n, x) => n + x.mismatched, 0);
      const selected = scan.streams.filter(
        (s) => s.protocol === protocol && ports.has(s.universe - firstUniverse + 1),
      );
      const gaps = selected.reduce((n, s) => n + s.discontinuities, 0),
        unresolved = selected.reduce((n, s) => n + s.unresolved, 0);
      const extra = scan.streams.some(
        (s) => s.protocol === protocol && !ports.has(s.universe - firstUniverse + 1),
      );
      const review = !!(
        mismatched ||
        !compared ||
        byTick.size ||
        missing ||
        outside ||
        scan.invalid ||
        scan.outOfOrder ||
        unresolved ||
        gaps ||
        extra ||
        (!art && scan.preview) ||
        selected.some((s) => s.stale || s.terminated || s.syncMaxDelay >= 25) ||
        list.some((p) => p.short || p.duplicates || p.ambiguous || p.seen !== p.count)
      );
      return {
        protocol,
        firstUniverse,
        startMs,
        first,
        last,
        missing,
        review,
        compared,
        mismatched,
        other,
        outside,
        gaps,
        unresolved,
        invalid: scan.invalid,
        outOfOrder: scan.outOfOrder,
        ports: list,
        samples,
        scope:
          'Observed slot samples only. Timing assumes a 40 Hz full-universe source. No device or room response established.' +
          (extra ? ' Unexpected network universe.' : '') +
          (!art && scan.preview ? ' Preview packets present.' : '') +
          (selected.some((s) => s.stale || s.terminated) ? ' Stale or terminated stream.' : '') +
          (selected.some((s) => s.syncMaxDelay >= 25) ? ' Sync arrived at least one frame late.' : ''),
      };
    },
  };
}
