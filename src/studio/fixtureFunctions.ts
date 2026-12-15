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

/** Read-only inspector. User-authored DMX values are never synthesized from
 * these declarations. Conditional or conflicting functions keep their source
 * notation instead of implying a unique active function. */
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
    sets = new Map<DeclaredSet, Interval>();
  for (const rows of channels.values()) {
    const width = rows[0].offsets.length;
    const candidates = rows.flatMap((ch) => ch.functions);
    if (candidates.some((fn) => fn.modeMaster || fn.modeFrom || fn.modeTo)) continue;
    const resolved = spans(candidates, width, { from: 0, to: 256 ** width - 1 });
    for (const [fn, range] of resolved) {
      functions.set(fn, range);
      for (const [set, bounds] of spans(
        fn.sets.filter((s) => !s.sub),
        width,
        range,
      ))
        sets.set(set, bounds);
    }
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
  return { functions, sets, detent };
}

export function showInterval(row: Start, range: Interval | undefined, width: number) {
  const source = row.dmxFrom || '0/1';
  if (!width) return 'Virtual · ' + source;
  if (!range) return 'From ' + source + ' · review range';
  const interval = range.from === range.to ? String(range.from) : range.from + '–' + range.to;
  return 'DMX ' + interval + ' · ' + width * 8 + '-bit';
}
