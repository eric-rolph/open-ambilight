import type { DeclaredChannel, DeclaredFunction, DeclaredSet, FixtureFidelity } from './fixtureFidelity';

// GDTF DMXValue. Keep the wire width separate from the source width.
// Arithmetic rather than bitwise operators preserves unsigned 32-bit values.
export function dmxValue(text: string, width: number) {
  if (!Number.isInteger(width) || width < 1 || width > 4) return;
  const m = /^(\d{1,10})\/([1-4])(s?)$/.exec(text);
  if (!m) return;
  const value = Number(m[1]),
    bytes = Number(m[2]);
  if (value >= 256 ** bytes) return;
  let out = 0;
  for (let i = 0; i < width; ++i) {
    const byte = i >= bytes && m[3] ? 0 : Math.floor(value / 256 ** (bytes - 1 - (i % bytes))) % 256;
    out = out * 256 + byte;
  }
  return out;
}

export type Interval = { from: number; to: number };
type Start = { dmxFrom: string };

function spans<T extends Start>(rows: T[], width: number, bounds: Interval) {
  const result = new Map<T, Interval>();
  const starts = rows.map((row) => dmxValue(row.dmxFrom || '0/1', width));
  if (
    starts.some(
      (n, i) => n === undefined || n < bounds.from || n > bounds.to || (i > 0 && n <= starts[i - 1]!),
    )
  )
    return result;
  rows.forEach((row, i) => result.set(row, { from: starts[i]!, to: (starts[i + 1] ?? bounds.to + 1) - 1 }));
  return result;
}

type Gate = Interval & { offsets: number[]; requires?: DeclaredFunction };

/** Read-only inspector. A channel reference tests the raw master bytes. A
 * qualified reference additionally requires that exact function to be active.
 * Neither case authorizes transmitting the channel. */
export function functionReview(data: FixtureFidelity) {
  const wheels = new Map<string, FixtureFidelity['wheels'][number] | undefined>();
  for (const wheel of data.wheels) wheels.set(wheel.name, wheels.has(wheel.name) ? undefined : wheel);
  const channels = new Map<string, DeclaredChannel[]>();
  for (const ch of data.channels) {
    if (!ch.offsets.length) continue;
    const key = ch.offsets.join(',');
    if (!channels.has(key)) channels.set(key, []);
    channels.get(key)!.push(ch);
  }
  const functions = new Map<DeclaredFunction, Interval>(),
    sets = new Map<DeclaredSet, Interval>(),
    gates = new Map<DeclaredFunction, Gate>(),
    conditions = new Map<DeclaredFunction, string>();
  const names = new Map<string, DeclaredChannel[] | undefined>();
  const key = (ch: DeclaredChannel) => ch.geometry + '_' + ch.attribute;
  for (const rows of channels.values()) {
    const ch = rows[0];
    if (!ch.geometry || !ch.attribute) continue;
    const id = JSON.stringify([ch.instance, key(ch)]);
    names.set(id, names.has(id) ? undefined : rows);
  }
  const reviewed = new Set<DeclaredChannel[]>();
  function resolve(rows: DeclaredChannel[]): boolean {
    if (reviewed.has(rows)) return rows.some((ch) => ch.functions.some((fn) => functions.has(fn)));
    reviewed.add(rows);
    const width = rows[0].offsets.length;
    const candidates = rows.flatMap((ch) => ch.functions);
    const bands = new Map<string, { gate?: Gate; items: DeclaredFunction[] }>();
    let controller: DeclaredChannel[] | undefined;
    if (!candidates.some((fn) => fn.modeMaster || fn.modeFrom || fn.modeTo)) {
      bands.set('', { items: candidates });
    } else for (const fn of candidates) {
      const parts = fn.modeMaster?.split('.');
      if (!parts || ![1, 3].includes(parts.length) || parts.some((s) => !s)) return false;
      const id = JSON.stringify([rows[0].instance, parts[0]]);
      const master = names.get(names.has(id) ? id : JSON.stringify(['', parts[0]]));
      if (!master || (controller && master !== controller) || !resolve(master)) return false;
      controller = master;
      const offsets = master[0].offsets;
      const from = dmxValue(fn.modeFrom || '0/1', offsets.length);
      const to = dmxValue(fn.modeTo || '0/1', offsets.length);
      if (from == null || to == null || from > to) return false;
      let requires: DeclaredFunction | undefined;
      if (parts.length === 3) {
        const matches = master.filter((ch) => ch.attribute === parts[1])
          .flatMap((ch) => ch.functions.filter((f) => f.name === parts[2]));
        if (matches.length !== 1) return false;
        requires = matches[0];
        const bounds = functions.get(requires);
        if (!bounds || from < bounds.from || to > bounds.to) return false;
      }
      const band = from + '-' + to;
      if (!bands.has(band)) bands.set(band, { gate: { offsets, from, to, requires }, items: [] });
      const group = bands.get(band)!;
      if (group.gate!.requires !== requires) return false;
      group.items.push(fn);
    }
    // Each disjoint master band has an independent follower DMX scale.
    const sorted = [...bands.values()].sort((a, b) => a.gate!.from - b.gate!.from);
    const resolved = new Map<DeclaredFunction, { range: Interval; gate?: Gate }>();
    for (const [i, { gate, items }] of sorted.entries()) {
      if (i && sorted[i - 1].gate!.to >= gate!.from) return false;
      const ranges = spans(items, width, { from: 0, to: 256 ** width - 1 });
      if (ranges.size !== items.length) return false;
      for (const [fn, range] of ranges) resolved.set(fn, { range, gate });
    }
    for (const [fn, { range, gate }] of resolved) {
      functions.set(fn, range);
      if (gate) {
        gates.set(fn, gate);
        conditions.set(fn, 'Master ' + gate.offsets.join(',') + ' · ' + showInterval(fn, gate, gate.offsets.length));
      }
      for (const [set, bounds] of spans(
        fn.sets.filter((s) => !s.sub),
        width,
        range,
      ))
        sets.set(set, bounds);
    }
    return resolved.size > 0;
  }
  for (const rows of channels.values()) resolve(rows);
  /** The byte array starts at the fixture's first address. Unknown is distinct from inactive. */
  const owner = new Map<DeclaredFunction, number[]>();
  for (const ch of data.channels) for (const fn of ch.functions) owner.set(fn, ch.offsets);
  function active(fn: DeclaredFunction, bytes: ArrayLike<number>, missing?: Set<number>): boolean | undefined {
    function inside(offsets: number[], range: Interval) {
      let value = 0;
      let incomplete = false;
      for (const offset of offsets) {
        const v = bytes[offset - 1];
        if (!Number.isInteger(v) || v < 0 || v > 255) {
          missing?.add(offset);
          incomplete = true;
        } else value = value * 256 + v;
      }
      if (incomplete) return;
      return range.from <= value && value <= range.to;
    }
    const range = functions.get(fn);
    if (!range) return;
    const selected = inside(owner.get(fn)!, range);
    const gate = gates.get(fn);
    if (!selected || !gate) return selected;
    const enabled = inside(gate.offsets, gate);
    return enabled && gate.requires ? active(gate.requires, bytes, missing) : enabled;
  }
  function detent(fn: DeclaredFunction, set: DeclaredSet) {
    if (!fn.wheel || set.sub || !set.wheelSlotIndex) return '';
    const index = set.wheelSlotIndex;
    if (!/^[1-9]\d*$/.test(index)) return 'Unresolved slot ' + index;
    const slot = wheels.get(fn.wheel)?.slots[Number(index) - 1];
    return slot
      ? ['Slot ' + index, slot.name, slot.filter].filter(Boolean).join(' · ')
      : 'Unresolved slot ' + index;
  }
  return { functions, sets, detent, conditions, active };
}

export function sampleBytes(input: string, footprint: number) {
  const bytes: number[] = [];
  for (const part of input.trim().split(/\s*,\s*|\s+/)) {
    const pair = /^(\d{1,3})=(\d{1,3})$/.exec(part);
    if (!pair) return;
    const slot = Number(pair[1]), value = Number(pair[2]);
    if (slot < 1 || slot > footprint || value > 255 || bytes[slot - 1] !== undefined) return;
    bytes[slot - 1] = value;
  }
  return bytes;
}

export function showInterval(row: Start, range: Interval | undefined, width: number) {
  const source = row.dmxFrom || '0/1';
  if (!width) return 'Virtual · ' + source;
  if (!range) return 'From ' + source + ' · review range';
  const interval = range.from === range.to ? String(range.from) : range.from + '–' + range.to;
  return 'DMX ' + interval + ' · ' + width * 8 + '-bit';
}
