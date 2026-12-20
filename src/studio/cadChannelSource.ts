import { attributeSource } from './attributeSource';
import { beamByte, beamControls, beamLevel } from './beamControl';
import { accentField, accentLabels, accentValue, isAccentRole } from './cadAccents';
import { callNumber } from './callNumbers';
import { customChannels, wireRoles } from './controlPatch';
import { resolveSequence } from './executors';
import type { Fixture, Show } from './model';
import { buildPatch } from './patch';
import { fieldKept, fieldSource } from './programFields';
import { layerPreserves } from './programming';
import { cook } from './recipeDesk';
import {
  attributeLabel,
  cellAttribute,
  describeMove,
  trackingIssue,
  validAttribute,
  type Attribute,
} from './tracking';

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
      const label =
        channel.state === 'held'
          ? 'Patched value'
          : channel.state === 'off'
            ? 'Off'
            : channel.role === 'shutterOpen'
              ? 'Steady open while emitting'
              : 'Fixed while enabled';
      notes.push(label + ' · ' + (channel.byte ?? 0));
      return { attrs, notes };
    }
    if (channel.control && validAttribute(channel.control)) {
      attr(channel.control);
      return { attrs, notes };
    }
  }
  const role = (channel?.role ?? generic[slot % generic.length]).replace(/Fine$/, '');
  if (isAccentRole(role)) return { attrs, notes, accent: role };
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
  const executor = row.slot === undefined ? undefined : show.executors?.find((x) => x.slot === row.slot);
  const playback = executor && resolveSequence(executor, show.executors!);
  const hasClaims = playback?.trackingPriority !== undefined;
  // Layer playbacks don't run the tracking stack, even when their steps
  // were copied from a main cue with stored instructions.
  const layers = hasClaims ? undefined : playback?.steps.map((step) => ({ ...step, tracking: undefined }));
  const cues = row.slot === undefined ? show.cues : hasClaims ? playback?.steps : layers;
  if (!cues?.[row.index]) return [{ label: 'No corresponding cue', lines: [] }];
  const num = (i: number) =>
    row.slot === undefined ? 'Cue ' + callNumber(cues[i], i) : 'Playback ' + row.slot + ' · Step ' + (i + 1);
  const { attrs, notes, accent } = channelInputs(f, slot);
  const results: ChannelInput[] = [];
  if (!f.enabled) notes.unshift('Muted in this comparison.');
  if (accent) {
    const cue = cues[row.index];
    const field = accentField(accent);
    const lines: string[] = [];
    // targetPose visits enabled layers in reverse UI order. The first
    // active declaration in the list wins, including an explicit stop.
    const active = !playback || (!hasClaims && playback.motion && playback.level > 0);
    const candidates = hasClaims ? [] : cue.layers.filter((l) =>
      l[field] !== undefined && (l.mask ? l.mask.includes(f.id) : l.target === 'all' || l.target === f.group));
    const top = candidates.find((l) => l.enabled && l.level);
    if (!active) lines.push(hasClaims ? 'No claim · step layers inactive' :
      !playback?.motion ? 'Motion off · layer settings inactive' : 'Fader at zero · layer settings inactive');
    if (active && playback && playback.level < 1)
      lines.push('Fader ' + Math.round(playback.level * 100) + '% · ' +
        (accent === 'strobe' || accent === 'strobeDuration' ?
          playback.level < .5 ? 'Underlying shutter' : 'Playback shutter' : 'Blended with underlying look'));
    for (const l of candidates) {
      const author = fieldSource(l, field);
      const kept = layerPreserves(l).has(field) || cue.arc?.locked || fieldKept(cue, 'layers');
      const state = !l.enabled ? 'Disabled' : !l.level ? 'Dark' : !active ? 'Inactive' : l !== top ? 'Overridden' : '';
      lines.push([l.name, accentValue(accent, l), author ? author[0].toUpperCase() + author.slice(1) : 'Author unknown',
        kept && 'Protected', state].filter(Boolean).join(' · '));
    }
    if (!top || !active) lines.push((field === 'strobe' && f.strobe ? 'Fixture default' : 'Default') + ' · ' + accentValue(accent, f));
    results.push({ label: accentLabels[accent] + ' · ' + num(row.index), lines });
  }
  if (notes.length) results.push({ label: 'Patch', lines: notes });
  // The engine cooks compatible members (after world, filter and spread)
  // over the stored look. A cell can also inherit a fixture-wide recipe.
  const recipes = hasClaims ? undefined : cues[row.index].recipes;
  if (show.desk && recipes?.length) {
    const patch = new Map(show.fixtures.map((unit) => [unit.id, unit]));
    const role = f.personality?.channels[slot]?.role.replace(/Fine$/, '');
    for (const recipe of recipes) {
      const { p, members } = cook(show.desk, recipe, patch);
      const hits = members.filter(
        (m) =>
          m.id === f.id &&
          (attrs.some(
            (key) =>
              key === p.attr ||
              key === 'cell:' + m.cell + ':' + p.attr ||
              (!m.cell && key.startsWith('cell:') && key.endsWith(':' + p.attr)),
          ) ||
            (p.attr === 'focusDistance' && role === 'focus')),
      );
      if (!hits.length) continue;
      const target =
        hits.length > 1 ? hits.length + ' cells' : hits[0].cell ? 'Cell ' + hits[0].cell : 'Fixture';
      results.push({
        label: 'Recipe · Preset ' + p.n + ' · ' + p.name,
        lines: [target + ' · ' + p.attr + ' · Group ' + recipe.group + ' · Part ' + recipe.part],
      });
    }
  }
  for (const key of attrs) {
    const data = attributeSource({ cues, library: show.library }, row.index, f, key, hasClaims);
    const { source, parent, fallback, claim, next, nextLane } = data;
    const lines: string[] = [];
    if (source) lines.push(num(source.index) + ' · ' + describeMove(source, key));
    // The same normalized percentage can map to different stops on two
    // heads. Both the coarse and fine bytes belong to this one instruction.
    if (f.personality && (key === 'iris' || key === 'frost') && typeof data.effective?.value === 'number') {
      const map = beamControls(f.personality).find(m => m.key === key && (m.slot === slot || m.fine === slot));
      if (map) {
        const word = beamByte(map, data.effective.value);
        const stop = beamLevel(map, word);
        const role = map.fine === undefined ? 'Byte' : '16-bit word';
        if (stop !== undefined)
          lines.push('Fitted tracking target · ' + +(stop * 100).toFixed(4) + '% · ' + role + ' ' + word);
      }
    }
    if (parent && fallback)
      lines.push('Fixture ' + fallback + ' · ' + num(parent.index) + ' · ' + describeMove(parent, fallback));
    for (const group of data.transfers) {
      lines.push('Transfer history · ' + attributeLabel(group.attribute) + ' · ' + num(group.index));
      for (const step of group.steps) lines.push(step.route, step.detail);
    }
    if (claim?.reclaimed !== undefined) lines.push('Reclaimed at ' + num(claim.reclaimed));
    if (claim && claim.index !== data.effective?.index) lines.push('Playback claim · ' + num(claim.index));
    lines.push(...data.contributions);
    // Tracking playbacks skip the layer mixer, even with no active claim.
    if (hasClaims && !data.effective) lines.push('No claim · step layers inactive');
    if (next !== undefined && nextLane)
      lines.push('Next instruction · ' + num(next) + ' · ' + attributeLabel(nextLane));
    results.push({ label: attributeLabel(key) + ' · ' + data.title, lines });
  }
  return results;
}
