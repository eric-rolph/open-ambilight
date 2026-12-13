import type { Fixture } from './model';
import { buildPatch, MAX_UNIVERSE } from './patch';

export type Placement = {
  universe: number;
  channel: number;
  order: 'number' | 'reverse' | 'address' | 'left' | 'snake';
  policy: 'pack' | 'holes' | 'preserve';
  gap: number;
  perUniverse: number;
  separate: boolean;
  lastUniverse?: number;
};
export const defaultPlacement: Placement = {
  universe: 1,
  channel: 1,
  order: 'number',
  policy: 'pack',
  gap: 0,
  perUniverse: 0,
  separate: false,
};
const valid = (n: number, lo: number, hi: number) => Number.isInteger(n) && n >= lo && n <= hi;
const address = (u: number, c: number) => (u - 1) * 512 + c - 1;
const universe = (slot: number) => Math.floor(slot / 512) + 1;
const channel = (slot: number) => (slot % 512) + 1;

function check(spec: Placement) {
  if (!spec || !valid(spec.universe, 1, MAX_UNIVERSE) || !valid(spec.channel, 1, 512))
    throw Error('Choose a starting universe from 1 to ' + MAX_UNIVERSE + ' and a channel from 1 to 512.');
  if (spec.lastUniverse !== undefined && !valid(spec.lastUniverse, spec.universe, MAX_UNIVERSE))
    throw Error('Choose a last universe from ' + spec.universe + ' to ' + MAX_UNIVERSE + '.');
  if (!valid(spec.gap, 0, 511) || !valid(spec.perUniverse, 0, 512))
    throw Error('Use whole numbers for the gap (0–511) and fixture starts per universe (0–512).');
  if (
    !['number', 'reverse', 'address', 'left', 'snake'].includes(spec.order) ||
    !['pack', 'holes', 'preserve'].includes(spec.policy) ||
    typeof spec.separate !== 'boolean'
  )
    throw Error('Check the patch order, placement policy and group separation.');
}

function batches(fixtures: readonly Fixture[], indices: readonly number[], spec: Placement) {
  const ordered = [...indices];
  const left = (a: number, b: number) => fixtures[a].x - fixtures[b].x || a - b;
  if (spec.order === 'snake') {
    // Top to bottom in elevation, then downstage to upstage at equal heights.
    // Ignore floating-point noise in positions created by the layout tools.
    const row = (i: number) => Math.round(fixtures[i].y * 1e6) * 1e7 + Math.round(fixtures[i].depth * 1e6);
    ordered.sort((a, b) => row(a) - row(b) || left(a, b));
    for (let i = 0, reverse = false; i < ordered.length; reverse = !reverse) {
      let j = i + 1;
      while (j < ordered.length && row(ordered[j]) === row(ordered[i])) j++;
      if (reverse) ordered.splice(i, j - i, ...ordered.slice(i, j).reverse());
      i = j;
    }
  } else
    ordered.sort((a, b) => {
      if (spec.order === 'address')
        return (
          fixtures[a].dmxUniverse - fixtures[b].dmxUniverse ||
          fixtures[a].dmxChannel - fixtures[b].dmxChannel ||
          a - b
        );
      if (spec.order === 'left') return left(a, b);
      return spec.order === 'reverse' ? b - a : a - b;
    });
  if (!spec.separate) return [ordered];
  const groups = new Map<Fixture['group'], number[]>();
  for (const index of ordered) {
    const group = fixtures[index].group;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(index);
  }
  return [...groups.values()];
}

// Sparse, sorted, merged half-open intervals. No table sized to every DMX
// slot, and at most 256 disjoint intervals per occupied universe.
type Block = { start: number; end: number };
class Reservations {
  private blocks = new Map<number, Block[]>();

  conflict(u: number, start: number, end: number) {
    const list = this.blocks.get(u);
    if (list)
      for (const b of list) {
        if (end <= b.start) break;
        if (start < b.end) return b;
      }
  }

  add(u: number, start: number, end: number) {
    const list = this.blocks.get(u);
    if (!list) {
      this.blocks.set(u, [{ start, end }]);
      return;
    }
    let i = 0;
    while (i < list.length && list[i].end < start) i++;
    let j = i;
    while (j < list.length && list[j].start <= end) {
      start = Math.min(start, list[j].start);
      end = Math.max(end, list[j++].end);
    }
    list.splice(i, j - i, { start, end });
  }
}

/** Plan only the selection, keeping fixture list order and every fixed patch.
 * Gap separates selected footprints in the same universe. It can cover fixed
 * slots or a universe tail, and never spills into the next universe. Only
 * selected starts count toward the cap, never continuation pixels.
 * Groups use first appearance in the requested order. Each group gets a
 * new range starting after the last occupied universe of the previous one. */
export function placeFixtures(
  fixtures: readonly Fixture[],
  indices: readonly number[],
  spec: Placement,
): Fixture[] {
  check(spec);
  if (!Array.isArray(fixtures) || fixtures.length > 8192) throw Error('Use a patch of up to 8,192 fixtures.');
  if (!Array.isArray(indices) || !indices.length) throw Error('Select fixtures to repatch.');
  const selected = new Set<number>();
  for (const i of indices) {
    if (!valid(i, 0, fixtures.length - 1) || selected.has(i))
      throw Error('Select each existing fixture only once.');
    selected.add(i);
  }
  // The patch compiler owns profile widths and custom personality footprints.
  // Old selected starts may be invalid after a mode change. Their channel
  // counts are still usable, but their old spans are never reserved here.
  const original = buildPatch(fixtures);
  if (original.pixels > 250000) throw Error('A patch supports up to 250,000 pixels.');
  const occupied = new Reservations();
  const rows = original.rows.map((row, i) => {
    const f = row.fixture;
    const count = f.personality ? 1 : f.ledCount;
    const width = row.channels / count;
    if (!valid(width, 1, 512) || !valid(count, 1, 250000))
      throw Error('Fixture ' + (i + 1) + ' · ' + (row.errors[0] || 'Check its channel profile.'));
    if (!selected.has(i)) {
      if (!row.spans.length)
        throw Error('Fixed fixture ' + (i + 1) + ' · ' + row.errors[0] + ' Include it in the selection.');
      for (const span of row.spans) {
        const start = address(span.universe, span.channel),
          end = start + span.count * width;
        const hit = occupied.conflict(span.universe, start, end);
        if (hit)
          throw Error(
            'Fixed fixtures overlap at ' +
              span.universe +
              '.' +
              channel(Math.max(start, hit.start)) +
              '. Include fixture ' +
              (i + 1) +
              ' in the selection.',
          );
        occupied.add(span.universe, start, end);
      }
    }
    return { width, count };
  });

  const last = spec.lastUniverse ?? MAX_UNIVERSE;
  const limit = last * 512;
  const starts = new Uint16Array(last + 1);
  const output = fixtures.slice();
  let lower = address(spec.universe, spec.channel);

  // Return the first address after a successful placement, or the next
  // candidate after a conflict. A long strip is tested atomically, including
  // every continuation. No speculative span enters the occupancy map.
  function attempt(i: number, start: number) {
    const { width, count } = rows[i];
    const first = universe(start);
    if (spec.perUniverse && starts[first] >= spec.perUniverse) return { next: first * 512, placed: false };
    let slot = start,
      remaining = count;
    while (remaining) {
      const u = universe(slot),
        boundary = u * 512;
      if (u > last) return { next: limit, placed: false };
      const cells = Math.min(remaining, Math.floor((boundary - slot) / width));
      if (!cells) return { next: boundary, placed: false };
      const end = slot + cells * width;
      const hit = occupied.conflict(u, slot, end);
      if (hit) {
        // Later starts before a blocked continuation cannot use fewer
        // channels there. A new start in that universe might still fit.
        if (u !== first) return { next: slot, placed: false };
        // Near slot 512, shifting a strip by one or two channels can move
        // its last pixel into the next universe and leave the blocker in
        // the unused tail. Do not jump over this legal first fit.
        const phase = slot + ((boundary - slot) % width) + 1;
        const next = count > 1 && hit.start > boundary - width ? Math.min(phase, hit.end) : hit.end;
        return { next, placed: false };
      }
      remaining -= cells;
      slot = remaining ? boundary : end;
    }
    for (let u = first; u <= universe(slot - 1); u++) {
      const low = (u - 1) * 512,
        high = u * 512;
      const at = Math.max(start, low);
      const end = slot <= high ? slot : high - ((high - at) % width);
      occupied.add(u, Math.max(low, at - spec.gap), Math.min(high, end + spec.gap));
    }
    starts[first]++;
    output[i] = { ...fixtures[i], dmxUniverse: first, dmxChannel: channel(start) };
    return { next: slot, placed: true };
  }

  for (const group of batches(fixtures, indices, spec)) {
    const pending: number[] = [];
    let end = lower;
    for (const i of group) {
      const f = fixtures[i];
      if (spec.policy === 'preserve' && valid(f.dmxUniverse, 1, last) && valid(f.dmxChannel, 1, 512)) {
        const at = address(f.dmxUniverse, f.dmxChannel);
        if (at >= lower) {
          const kept = attempt(i, at);
          if (kept.placed) {
            end = Math.max(end, kept.next);
            continue;
          }
        }
      }
      pending.push(i);
    }
    // Once a footprint failed in a hole, it cannot fit there later.
    const resume = new Map<number, number>();
    for (const i of pending) {
      const { width, count } = rows[i];
      const key = count * 513 + width;
      let at = spec.policy === 'pack' ? end : (resume.get(key) ?? lower);
      let placed = false;
      while (at < limit) {
        const trial = attempt(i, at);
        at = trial.next;
        if (trial.placed) {
          placed = true;
          end = Math.max(end, at);
          resume.set(key, at);
          break;
        }
      }
      if (!placed)
        throw Error(
          'No space for fixture ' +
            (i + 1) +
            ' (' +
            fixtures[i].name +
            ') through universe ' +
            last +
            '. Expand the range, reduce the gap or relax the start cap and group separation.',
        );
    }
    lower = universe(end - 1) * 512;
  }
  const patch = buildPatch(output);
  if (!patch.valid) throw Error(patch.errors[0]);
  return output;
}
