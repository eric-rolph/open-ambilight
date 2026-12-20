import { channelAddress, channelMatches, type ChannelRow, type ReviewFrame } from './cadChannelReview';
import { cadChannel } from './cadChannels';
import { customChannels, wireRoles } from './controlPatch';
import type { Fixture } from './model';
import { slotAddress } from './outputReview';
import { buildPatch } from './patch';

type Control = { key: string; fine: boolean; cell: number | null };
function same(a: Control, b: Control) {
  return a.key === b.key && a.fine === b.fine && a.cell === b.cell;
}

function mapped(c: ReturnType<typeof customChannels>[number]): Control | undefined {
  if (c.state !== 'mapped') return;
  // Selectors and their drives share a wheel key. Native blade motors, optics
  // and wheel channels need an audited lane, never a label or a raw role.
  if (!c.control && /^(native|optic|wheel|gobo)/.test(c.role)) return;
  const prefix = c.positions ? 'select/' : c.selectorSlot !== undefined ? 'drive/' : '';
  return {
    key: prefix + (c.control ?? c.role.replace(/Fine$/, '')),
    fine: c.part === 'fine' || c.coarseSlot !== undefined || c.role.endsWith('Fine'),
    cell: c.cell,
  };
}

// Resolve in either direction and require a one-to-one match on both sides.
// Slots here are zero-based, including across padded universe boundaries.
function endpoint(f: Fixture, request: number | Control) {
  const patch = buildPatch([f]);
  if (!patch.valid) return;
  const row = patch.rows[0];
  if (row.custom) {
    const channels = customChannels(row);
    const controls = channels.map(mapped);
    const control = typeof request === 'number' ? controls[request] : request;
    if (!control) return;
    const matches = channels.filter((_, i) => {
      const candidate = controls[i];
      return candidate && same(control, candidate);
    });
    if (matches.length !== 1) return;
    const { slot, universe, channel } = matches[0];
    return { control, slot: slot - 1, address: 'U' + slotAddress(universe, channel) };
  }

  // At most eight roles per emitter. Never expand a strip to per-slot objects.
  const layout = wireRoles[f.profile];
  const width = layout.length;
  const pixels = f.profile === 'rgb' || f.profile === 'rgbw';
  let slot: number;
  if (typeof request === 'number') slot = request;
  else {
    if (pixels !== (request.cell !== null)) return;
    const component = layout.findIndex(role => role === request.key + (request.fine ? 'Fine' : ''));
    if (component < 0) return;
    slot = ((request.cell ?? 1) - 1) * width + component;
  }
  if (!Number.isInteger(slot) || slot < 0 || slot >= row.channels) return;
  const role = layout[slot % width];
  const control = {
    key: role.replace(/Fine$/, ''),
    fine: role.endsWith('Fine'),
    cell: pixels ? Math.floor(slot / width) + 1 : null,
  };
  let local = slot;
  for (const span of row.spans) {
    if (local < span.count * width)
      return { control, slot, address: 'U' + slotAddress(span.universe, span.channel + local) };
    local -= span.count * width;
  }
}

function unique(fixtures: Fixture[], id: string) {
  const i = fixtures.findIndex(f => f.id === id);
  if (i >= 0 && !fixtures.some((f, j) => j !== i && f.id === id)) return i;
}

function sample(frame: ReviewFrame, before: boolean, owner: number, point: { address: string; slot: number }) {
  const indices = channelMatches(frame, 'all', point.address);
  if (indices.length !== 1) return;
  const hit = cadChannel(frame.packet, indices[0]);
  if (before && hit.beforeOwner === owner && hit.beforeSlot === point.slot) return hit.from;
  if (!before && hit.afterOwner === owner && hit.afterSlot === point.slot) return hit.to;
}

/** Navigate to the same mapped control, not the same address. Read the other
 * side's encoded byte, including any mute, without changing the physical row. */
export function channelLink(frame: ReviewFrame, row: ChannelRow, before: boolean) {
  if (frame.sides?.single) return;
  const from = (before ? frame.before : frame.after).fixtures;
  const to = (before ? frame.after : frame.before).fixtures;
  const owner = before ? row.beforeOwner : row.afterOwner;
  const fixture = from[owner];
  if (typeof fixture?.id !== 'string' || !fixture.id.trim() || unique(from, fixture.id) !== owner) return;
  const other = unique(to, fixture.id);
  if (other === undefined) return;
  const source = endpoint(fixture, before ? row.beforeSlot : row.afterSlot);
  if (!source || source.address !== channelAddress(row)) return;
  if (sample(frame, before, owner, source) !== (before ? row.from : row.to)) return;
  const target = endpoint(to[other], source.control);
  if (!target || source.address === target.address) return;
  const byte = sample(frame, !before, other, target);
  if (byte !== undefined) return { address: target.address, byte, muted: !to[other].enabled };
}
