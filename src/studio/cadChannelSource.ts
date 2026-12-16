import { attributeSource } from './attributeSource';
import { callNumber } from './callNumbers';
import { customChannels, wireRoles } from './controlPatch';
import type { Fixture, Show } from './model';
import { buildPatch } from './patch';
import { attributeLabel, cellAttribute, describeMove, trackingIssue, validAttribute, type Attribute } from './tracking';

export type ReviewCue = { index: number; slot?: number };
export type ChannelInput = { label: string; lines: string[] };
const colors = new Set(['red', 'green', 'blue', 'white', 'cyan', 'magenta', 'yellow']);

// Use the same channel map as the patch audit. A descriptive name alone
// never qualifies a drive, wheel or manufacturer-specific programming lane.
export function channelInputs(f: Fixture, slot: number) {
  const declared = f.personality;
  const generic = wireRoles[f.profile];
  const patch = declared ? buildPatch([f]) : undefined;
  const channel = patch?.valid && patch.rows[0].custom ? customChannels(patch.rows[0])[slot] : undefined;
  const attrs: Attribute[] = [];
  const notes: string[] = [];
  if (!Number.isInteger(slot) || slot < 0 || (declared ? !channel : slot >= generic.length * f.ledCount)) {
    return { attrs, notes: ['Unverified channel mapping.'] };
  }
  const attr = (key: Attribute) => {
    const issue = trackingIssue(f, key);
    if (!issue) attrs.push(key);
    else notes.push(issue);
  };
  if (channel) {
    if (channel.state !== 'mapped') {
      const label = channel.state === 'held' ? 'Patched value' : channel.state === 'off' ? 'Off'
        : channel.role === 'shutterOpen' ? 'Steady open while emitting' : 'Fixed while enabled';
      notes.push(label + ' · ' + (channel.byte ?? 0));
      return { attrs, notes };
    }
    if (channel.control && validAttribute(channel.control)) {
      attr(channel.control);
      return { attrs, notes };
    }
  }
  const role = (channel?.role ?? generic[slot % generic.length]).replace(/Fine$/, '');
  if (role === 'pan' || role === 'tilt' || role === 'zoom') attr(role);
  else if (role === 'dimmer' || colors.has(role)) {
    const cell = f.ledCount > 1 ? (channel ? channel.cell : Math.floor(slot / generic.length) + 1) : null;
    const level = cell ? cellAttribute(cell, 'level') : 'level';
    const color = cell ? cellAttribute(cell, 'color') : 'color';
    attr(level);
    if (!trackingIssue(f, color)) attrs.push(color);
    if (!cell && f.ledCount > 1) notes.push('Shared output. Individual cells can also affect this value.');
  } else {
    notes.push('Encoded by the fixture mode. No direct tracking lane for this control.');
  }
  return { attrs, notes };
}

export function cadChannelSource(show: Show, row: ReviewCue, owner: number, slot: number): ChannelInput[] {
  const f = show.fixtures[owner];
  if (!f) return [];
  const playback = row.slot === undefined ? undefined : show.executors?.find(x => x.slot === row.slot);
  const hasClaims = playback?.trackingPriority !== undefined;
  // Layer playbacks don't run the tracking stack, even when their steps
  // were copied from a main cue with stored instructions.
  const layers = playback?.steps.map(step => ({ ...step, tracking: undefined }));
  const cues = row.slot === undefined ? show.cues : hasClaims ? playback?.steps : layers;
  if (!cues?.[row.index]) return [{ label: 'No corresponding cue', lines: [] }];
  const num = (i: number) => row.slot === undefined
    ? 'Cue ' + callNumber(cues[i], i)
    : 'Playback ' + row.slot + ' · Step ' + (i + 1);
  const { attrs, notes } = channelInputs(f, slot);
  const results: ChannelInput[] = [];
  if (!f.enabled) notes.unshift('Muted in this comparison.');
  if (notes.length) results.push({ label: 'Patch', lines: notes });
  for (const key of attrs) {
    const data = attributeSource({ cues, library: show.library }, row.index, f, key, hasClaims);
    const { source, parent, fallback, claim, next, nextLane } = data;
    const lines: string[] = [];
    if (source) lines.push(num(source.index) + ' · ' + describeMove(source, key));
    if (parent && fallback) lines.push('Fixture ' + fallback + ' · ' + num(parent.index) + ' · ' + describeMove(parent, fallback));
    if (claim?.reclaimed !== undefined) lines.push('Reclaimed at ' + num(claim.reclaimed));
    if (claim && claim.index !== data.effective?.index) lines.push('Playback claim · ' + num(claim.index));
    lines.push(...data.contributions);
    if (hasClaims && !data.effective && layers) {
      const mix = attributeSource({ cues: layers, library: show.library }, row.index, f, key);
      lines.push(mix.title, ...mix.contributions);
    }
    if (next !== undefined && nextLane)
      lines.push('Next instruction · ' + num(next) + ' · ' + attributeLabel(nextLane));
    results.push({ label: attributeLabel(key) + ' · ' + data.title, lines });
  }
  return results;
}
