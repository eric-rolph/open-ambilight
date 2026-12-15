import { paintConsole } from './consoleInput';
import type { Fseq } from './fseq';
import type { Frame } from './engine';
import { type Show } from './model';
import { buildPatch } from './patch';
import { channelName } from './outputReview';

export type Packing = 'universe' | 'packed';
export type FseqLayout = Pick<Fseq, 'channels' | 'ranges'>;
type Coverage = {
  fixture: number;
  missing: number;
  disabled: boolean;
  positions: { first: number; last: number; relative: number; universe: number; slot: number }[];
};

// No imported byte reaches the output transport. Studio has no fixture identities
// in a PSEQ file, so a complete address match still needs an operator review.
export function mapSequence(show: Show, source: FseqLayout, packing: Packing = 'universe', first = 1) {
  if (!Number.isSafeInteger(first) || first < 1 || first > source.channels)
    throw Error('Choose a starting file channel in the sequence.');
  if (packing !== 'universe' && packing !== 'packed') throw Error('Choose a supported channel layout.');
  const patch = buildPatch(show.fixtures);
  if (!patch.valid) throw Error(patch.errors[0]);
  const coverage = new Uint8Array(source.channels);
  if (!source.ranges.length) coverage.fill(1);
  else for (const r of source.ranges) coverage.fill(1, r.start - 1, r.start + r.count - 1);
  let next = first;
  const records = new Map<number, { slots: Uint8Array; expires: number }>();
  for (const u of patch.universes) records.set(u, { slots: new Uint8Array(512), expires: Infinity });
  const entries: Coverage[] = patch.rows.map((row, i) => {
    const f = row.fixture;
    const width = f.personality ? row.channels : row.channels / f.ledCount;
    let relative = 0,
      missing = 0;
    const positions = row.spans.map((span) => {
      const start = packing === 'universe' ? first + (span.universe - 1) * 512 + span.channel - 1 : next;
      const count = span.count * width;
      const position = {
        first: start,
        last: start + count - 1,
        relative,
        universe: span.universe,
        slot: span.channel,
      };
      for (let j = start - 1; j < start - 1 + count; j++) if (!coverage[j]) missing++;
      next += count;
      relative += count;
      return position;
    });
    return { fixture: i + 1, missing, disabled: !f.enabled, positions };
  });
  const complete = entries.filter((r) => !r.disabled && !r.missing);
  const draws = complete.flatMap((r) =>
    r.positions.map((p) => ({ ...p, dest: records.get(p.universe)!.slots })),
  );
  const missing = entries.filter((r) => !!r.missing && !r.disabled);
  const frame: Frame = { rgb: new Map(), aim: new Map() };
  const unresolved = new Map<string, string>();
  const rig = {
    ...show,
    master: 1,
    levels: { truss: 1, wings: 1, center: 1, floor: 1, rim: 1, ambient: 1 },
    effects: undefined,
  };
  const omitted = new Set(missing.map((r) => show.fixtures[r.fixture - 1].id));
  // Do not let a partial mode read zeros as wheel positions, motor endpoints or open dimmers.
  const routed = { ...patch, rows: patch.rows.map((r) => (omitted.has(r.id) ? { ...r, spans: [] } : r)) };
  function decode(bytes: Uint8Array) {
    if (bytes.length !== source.channels) throw Error('Frame width changed since patch review.');
    for (const { first, last, dest, slot } of draws) dest.set(bytes.subarray(first - 1, last), slot - 1);
    paintConsole(frame, { records }, 0, routed, rig, false, undefined, unresolved);
    return frame;
  }
  function inspect(number: number) {
    const entry = entries[number - 1];
    if (!entry) throw Error('Choose a fixture in the current patch.');
    const f = show.fixtures[number - 1];
    return {
      fixture: f,
      entry,
      channels: patch.rows[number - 1].channels,
      slot(index: number) {
        if (!Number.isSafeInteger(index)) throw Error('Choose a whole channel within the fixture.');
        const pos = entry.positions.find(
          (p) => index >= p.relative && index - p.relative <= p.last - p.first,
        );
        if (!pos) throw Error('Choose a channel within the fixture.');
        const offset = index - pos.relative;
        const channel = pos.first + offset;
        return {
          channel,
          universe: pos.universe,
          slot: pos.slot + offset,
          stored: !!coverage[channel - 1],
          name: channelName(f, index),
        };
      },
    };
  }
  return { decode, inspect, rig, entries, missing, complete, unresolved, patch, coverage };
}

// A raw strip preview does not assume the loaded rig is wired in RGB order.
export function stripFrame(bytes: Uint8Array, first: number, count: number, order: string) {
  if (
    !/^(RGB|GRB|BGR|RGBW|GRBW)$/.test(order) ||
    !Number.isSafeInteger(first) ||
    first < 1 ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 250000 ||
    first - 1 + count * order.length > bytes.length
  )
    throw Error('The chosen strip does not fit the sequence.');
  const rgb = new Uint8Array(count * 3);
  const indices = [...'RGB'].map((key) => order.indexOf(key));
  for (let i = 0, at = first - 1; i < count; i++, at += order.length) {
    const w = order.length === 4 ? bytes[at + 3] : 0;
    for (let j = 0; j < 3; j++) rgb[i * 3 + j] = Math.min(255, bytes[at + indices[j]] + w);
  }
  return rgb;
}
