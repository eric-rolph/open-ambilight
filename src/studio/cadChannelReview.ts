import { cadChannel, type CadChannels } from './cadChannels';
import type { Fixture, Show } from './model';
import { channelName, slotAddress } from './outputReview';
import { csv } from './tourData';
import type { ReviewCue } from './cadChannelSource';
import { callNumber } from './callNumbers';
import { battenSign } from './fixtureAxis';
import { isChannelLookup } from './toolSearch';
import { buildPatch, MAX_UNIVERSE } from './patch';
import { customChannels } from './controlPatch';

export const channelFilters = {
  differences: 'All differences',
  bytes: 'Value changed',
  assignment: 'Reassigned or remapped',
  added: 'Added',
  released: 'Released',
  all: 'All patched channels',
};
export type ChannelFilter = keyof typeof channelFilters;
export type ChannelRow = ReturnType<typeof cadChannel>;
export type ReviewFrame = {
  before: Show;
  after: Show;
  packet: CadChannels;
  row: ReviewCue & { name: string };
  /** A rescored timeline can place the same instant in a different cue. */
  beforeIndex?: number;
  sides?: { before: string; after: string; single?: boolean };
  proposal: string;
  age: number;
};
export const channelAddress = (r: ChannelRow) => 'U' + slotAddress(r.universe, r.channel);
export const modeLabel = (f: Fixture) => {
  const p = f.personality;
  return p ? [p.manufacturer, p.name, p.mode].filter(Boolean).join(' · ') : f.profile.toUpperCase();
};

// A replacement can keep the same fixture ID, address and byte while giving it
// a different function. Compare channel declarations, including cell and range.
function remapped({ before, after }: ReviewFrame, r: ChannelRow) {
  if (r.from < 0 || r.to < 0 || r.reassigned) return false;
  const a = before.fixtures[r.beforeOwner],
    b = after.fixtures[r.afterOwner];
  if (a.profile !== b.profile) return true;
  const x = a.personality,
    y = b.personality;
  if (!x || !y) return x !== y;
  if (x.catalog !== y.catalog || x.manufacturer !== y.manufacturer || x.name !== y.name || x.mode !== y.mode)
    return true;
  const left = x.channels[r.beforeSlot],
    right = y.channels[r.afterSlot];
  return (
    left.role !== right.role ||
    left.cell !== right.cell ||
    left.name !== right.name ||
    left.value !== right.value ||
    left.range?.join() !== right.range?.join() ||
    (left.role.startsWith('pan') && x.panRange !== y.panRange) ||
    (left.role.startsWith('tilt') && (x.tiltRange !== y.tiltRange || battenSign(a) !== battenSign(b)))
  );
}
export function channelStatus(frame: ReviewFrame, r: ChannelRow) {
  if (r.from < 0) return 'Added';
  if (r.to < 0) return 'Released';
  const mapping = r.reassigned ? 'Reassigned' : remapped(frame, r) ? 'Remapped' : '';
  return [mapping, r.changed ? 'Changed' : ''].filter(Boolean).join(' · ') || 'Same';
}
// The packet is sorted, but padding and unassigned universes are absent.
function lowerBound(packet: CadChannels, universe: number, channel: number) {
  let lo = 0,
    hi = packet.count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const r = cadChannel(packet, mid);
    if (r.universe < universe || (r.universe === universe && r.channel < channel)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Combine only verified partners on this side of the snapshot. The
// manufacturer can put a fine byte before, or far away from, its coarse byte.
export function channelWord(frame: ReviewFrame, r: ChannelRow, before: boolean) {
  const owner = before ? r.beforeOwner : r.afterOwner;
  const slot = before ? r.beforeSlot : r.afterSlot;
  const f = (before ? frame.before : frame.after).fixtures[owner];
  if (!f) return;
  let coarse: number, fine: number;
  if (f.personality) {
    const patch = buildPatch([f]);
    if (!patch.valid || !patch.rows[0].custom) return;
    const c = customChannels(patch.rows[0])[slot];
    if (!c || c.state !== 'mapped') return;
    if (c.coarseSlot) {
      coarse = c.coarseSlot - 1;
      fine = slot;
    } else if (c.fineSlot) {
      coarse = slot;
      fine = c.fineSlot - 1;
    } else if (c.bits === 16 && c.part) {
      coarse = c.part === 'fine' ? slot - 1 : slot;
      fine = coarse + 1;
    } else return;
  } else if (f.profile === 'head' && slot < 4) {
    coarse = slot - (slot % 2);
    fine = coarse + 1;
  } else return;
  const byte = (index: number) => {
    const channel = r.channel + index - slot;
    if (channel < 1 || channel > 512) return;
    const i = lowerBound(frame.packet, r.universe, channel);
    if (i === frame.packet.count) return;
    const hit = cadChannel(frame.packet, i);
    if (hit.universe !== r.universe || hit.channel !== channel) return;
    if (before && hit.beforeOwner === owner && hit.beforeSlot === index) return hit.from;
    if (!before && hit.afterOwner === owner && hit.afterSlot === index) return hit.to;
  };
  const high = byte(coarse),
    low = byte(fine);
  if (high !== undefined && low !== undefined)
    return { coarse: coarse + 1, fine: fine + 1, high, low, value: high * 256 + low };
}

// Each side visits a fixture's slots in order. Cache one owner at a time.
// On a generic strip only the LED number varies between successive cells.
function labelMatcher(show: Show, text: string) {
  const numbered = /\d/.test(text);
  let last = -1,
    match = false,
    colors: boolean[] = [];
  return (owner: number, slot: number) => {
    if (owner < 0) return false;
    const f = show.fixtures[owner];
    if (owner !== last) {
      last = owner;
      match = f.name.toLowerCase().includes(text) || f.id.toLowerCase().includes(text);
      const repeat = !match && !numbered && !f.personality && f.ledCount > 1;
      colors = repeat
        ? Array.from({ length: f.profile === 'rgbw' ? 4 : 3 }, (_, i) =>
            channelName(f, i).toLowerCase().includes(text),
          )
        : [];
    }
    return (
      match ||
      (colors.length ? colors[slot % colors.length] : channelName(f, slot).toLowerCase().includes(text))
    );
  };
}
export function channelMatches(frame: ReviewFrame, filter: ChannelFilter, query: string) {
  const text = query.trim().normalize('NFKC').toLowerCase();
  const address = /^(?:dmx(?=[\s:#@])\s*[:@#]?\s*)?u?(\d+)\s*[./:]\s*(\d+)$/.exec(text);
  const universe = /^u(\d+)$/.exec(text);
  const number = /^#(\d+)$/.exec(text);
  const { packet } = frame;
  let start = 0,
    end = packet.count;
  if (address || universe) {
    const u = Number(address?.[1] ?? universe?.[1]),
      c = address ? Number(address[2]) : 1;
    if (u < 1 || u > MAX_UNIVERSE || c < 1 || c > 512) return new Uint32Array();
    start = lowerBound(packet, u, c);
    end = lowerBound(packet, u, address ? c + 1 : 513);
  } else if (isChannelLookup(text)) return new Uint32Array();
  const owner = number ? Number(number[1]) - 1 : undefined;
  if (owner !== undefined && owner < 0) return new Uint32Array();
  const labels = text && !address && !universe && !number;
  const left = labels && labelMatcher(frame.before, text);
  const right = labels && labelMatcher(frame.after, text);
  const indices = new Uint32Array(end - start);
  if (filter === 'all' && !labels && !number) {
    for (let i = start; i < end; i++) indices[i - start] = i;
    return indices;
  }
  let count = 0;
  for (let i = start; i < end; i++) {
    const r = cadChannel(packet, i);
    if (owner !== undefined && r.beforeOwner !== owner && r.afterOwner !== owner) continue;
    if (filter === 'bytes' && !r.changed) continue;
    if (filter === 'assignment' && !r.reassigned && !remapped(frame, r)) continue;
    if (filter === 'added' && r.from !== -1) continue;
    if (filter === 'released' && r.to !== -1) continue;
    if (
      filter === 'differences' &&
      r.from !== -1 &&
      r.to !== -1 &&
      !r.changed &&
      !r.reassigned &&
      !remapped(frame, r)
    )
      continue;
    if (left && right && !left(r.beforeOwner, r.beforeSlot) && !right(r.afterOwner, r.afterSlot)) continue;
    indices[count++] = i;
  }
  return count < indices.length / 4 ? indices.slice(0, count) : indices.subarray(0, count);
}
export const channelExportLimit = 100000;
export function channelCsv(frame: ReviewFrame, indices: Uint32Array) {
  if (indices.length > channelExportLimit) throw Error('Narrow the selection to 100,000 channels or fewer.');
  const { row, packet, age, before, after, proposal } = frame;
  const prior = frame.beforeIndex, original = prior !== undefined && before.cues[prior];
  const context = prior !== undefined && original
    ? [callNumber(original, prior), original.name, packet.at - original.time] : [];
  const fields = ['ID', 'fixture', 'mode', 'slot', 'function', 'enabled', 'byte'];
  const side = (f: Fixture | undefined, slot: number, byte: number) =>
    f
      ? [f.id, f.name, modeLabel(f), slot + 1, channelName(f, slot), f.enabled ? 'Yes' : 'No', byte]
      : fields.map(() => '');
  const cue = row.slot === undefined ? callNumber(after.cues[row.index], row.index) : row.index + 1;
  const rows: (string | number)[][] = [
    [
      'Review',
      'Playback',
      'Cue or step',
      'Name',
      'Show seconds',
      'Elapsed seconds',
      'Proposal',
      'Universe',
      'Channel',
      'Status',
      ...fields.map((f) => 'Before ' + f),
      ...fields.map((f) => 'After ' + f),
      ...(context.length ? ['Before cue', 'Before name', 'Before elapsed seconds'] : []),
    ],
  ];
  for (const i of indices) {
    const r = cadChannel(packet, i);
    rows.push([
      row.slot === undefined ? 'Cue rehearsal' : 'Isolated playback',
      row.slot ?? '',
      cue,
      row.name,
      row.slot === undefined ? packet.at : '',
      age,
      proposal,
      r.universe,
      r.channel,
      channelStatus(frame, r),
      ...side(before.fixtures[r.beforeOwner], r.beforeSlot, r.from),
      ...side(after.fixtures[r.afterOwner], r.afterSlot, r.to),
      ...context,
    ]);
  }
  return csv(rows);
}
