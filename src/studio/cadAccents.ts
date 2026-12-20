import { callNumber } from './callNumbers';
import { inventory, layerUnits } from './equipment';
import type { Cue, Fixture, Layer, Show } from './model';
import { slotAddress } from './outputReview';
import type { Channel } from './personalities';
import { encodeSpinByte, encodeStrobeByte, strobeModes } from './strobe';
import { touringChart } from './touring';

export const accentLabels = {
  strobe: 'Strobe shutter',
  strobeDuration: 'Strobe duration',
  beamDimmer: 'Hybrid tube',
  panSpin: 'Pan spin',
  tiltSpin: 'Tilt spin',
} as const;
type Role = keyof typeof accentLabels;
export function isAccentRole(key: string): key is Role {
  return Object.hasOwn(accentLabels, key);
}
export function accentField(role: Role) {
  return role === 'panSpin' || role === 'tiltSpin' ? role : 'strobe';
}
type Instructions = Pick<Layer, 'strobe' | 'panSpin' | 'tiltSpin'>;
type Change = {
  field: keyof Instructions;
  detail: string;
  blocked?: string;
  review?: string;
};

const percent = (v: number) => Number((v * 100).toFixed(2)) + '%';
const levelByte = (v: number) => Math.round(v * 255);

export function accentValue(role: Role, item: Instructions) {
  if (role === 'panSpin' || role === 'tiltSpin') {
    const spin = item[role];
    return spin !== undefined && encodeSpinByte(spin) ? percent(spin) : 'Stop';
  }
  const spec = item.strobe;
  if (role === 'beamDimmer') return percent(spec?.tube ?? 0);
  if (!spec || spec.mode === 'open' || !spec.rate) return role === 'strobe' ? 'Open' : 'Inactive';
  if (role === 'strobeDuration') return percent(spec.duty ?? 0.28) + (spec.duty === undefined ? ' default' : '');
  return strobeModes[spec.mode] + ' ' + spec.rate + ' Hz';
}

function mapping(f: Fixture, role: Role, encode: (c: Channel) => number) {
  const slots: string[] = [];
  let range: Channel['range'];
  let alsoOpen: number | undefined;
  f.personality?.channels.forEach((ch, i) => {
    if (ch.role !== role) return;
    const address = f.dmxChannel + i;
    const at = address > 512 ? 'Beyond U' + f.dmxUniverse : 'U' + slotAddress(f.dmxUniverse, address);
    range = ch.range;
    const byte = encode(ch);
    if (role === 'strobe' && (byte === (ch.value ?? 255) || touringChart(f.personality!)?.open?.(byte)))
      alsoOpen = byte;
    slots.push(at + ' (byte ' + byte + ', ' + ch.name + ')');
  });
  const fallback = role === 'strobe' ? 'Software gate' : 'No DMX slot';
  return { count: slots.length, text: slots.join(', ') || fallback, range, alsoOpen };
}

/** Stored endpoints with output enabled. The engine can still gate the frame,
 * choose another layer or interpolate a transition. Never treat a new live
 * actuator as an automatic upgrade of a software-only instruction. */
export function cadAccentChanges(from: Fixture, to: Fixture, item: Instructions): Change[] {
  const changes: Change[] = [];
  function trace(role: Role, active: boolean, encode: (c: Channel) => number) {
    const a = mapping(from, role, encode);
    const b = mapping(to, role, encode);
    const title = accentLabels[role];
    const field = accentField(role);
    const detail = title + ' · ' + accentValue(role, item) + ' · ' + a.text + ' → ' + b.text;
    let blocked: string | undefined;
    let review: string | undefined;
    if (active) {
      if (a.count && !b.count) blocked = title + ' control would be lost.';
      else if (!a.count && b.count) blocked = title + ' would start driving hardware. Review the instruction first.';
      else if (a.count > 1 || b.count > 1) blocked = title + ' has multiple slots. Review the channel maps.';
      else if (!b.count) review = role === 'strobe' ? 'Software timing only.' : 'No independent output channel.';
      else if (role === 'strobeDuration' && from.personality?.name !== to.personality?.name)
        review = 'Verify which emitters use this duration on the replacement.';
      else if (role === 'strobe') {
        const hz = item.strobe!.rate;
        if (!a.range || !b.range) blocked = 'Missing verified strobe frequency range.';
        else if (hz < b.range[2] || hz > b.range[3])
          blocked = 'Outside the replacement range of ' + b.range[2] + '–' + b.range[3] + ' Hz.';
        else if (hz < a.range[2] || hz > a.range[3])
          blocked = 'The source already limits this frequency. Review the strobe rate.';
        else if (a.alsoOpen !== undefined || b.alsoOpen !== undefined)
          blocked = 'Shutter byte ' + (a.alsoOpen ?? b.alsoOpen) + ' also means Open in the ' +
            (a.alsoOpen !== undefined ? 'source' : 'replacement') + ' chart. Review the rate and mode.';
        else review = 'Shutter encodes rate only. Verify the flash pattern in rehearsal.';
      }
    }
    changes.push({ field, detail, blocked, review });
  }

  const spec = item.strobe;
  if (spec) {
    const flashing = spec.mode !== 'open' && spec.rate > 0;
    trace('strobe', flashing, (ch) => encodeStrobeByte(spec, ch.value ?? 255, ch.range, true));
    if (flashing) {
      const duty = spec.duty ?? 0.28;
      trace('strobeDuration', true, () => levelByte(duty));
    }
    if (spec.tube !== undefined) {
      const tube = levelByte(spec.tube);
      trace('beamDimmer', tube > 0, () => tube);
    }
  }
  for (const axis of ['panSpin', 'tiltSpin'] as const) {
    const spin = item[axis];
    if (spin === undefined) continue;
    const byte = encodeSpinByte(spin);
    trace(axis, byte !== 0, () => byte);
  }
  return changes;
}

/** One policy for CAD, Patch Studio, direct profile edits and rig commands.
 * Check stable IDs only. A parked mode can still be used after approval.
 * Ignore unrelated label, addressing and optical changes to a saved chart. */
export function checkAccentPatch(show: Pick<Show, 'fixtures' | 'cues' | 'executors'>, proposed: ReadonlyMap<string, Fixture>) {
  const map = (unit: Fixture) => unit.personality?.channels
    .flatMap((ch, i) => isAccentRole(ch.role) ? [[i, ch.role, ch.range, ch.value]] : []) ?? [];
  const changed = show.fixtures.filter(f => {
    const to = proposed.get(f.id);
    if (!to || to.personality === f.personality) return false;
    if (to.personality?.catalog !== f.personality?.catalog) return true;
    return JSON.stringify(map(f)) !== JSON.stringify(map(to));
  });
  if (!changed.length) return;
  let receivers: ReturnType<typeof inventory> | undefined;
  function check(f: Fixture, item: Instructions, where: string) {
    const issue = cadAccentChanges(f, proposed.get(f.id)!, item).find(row => row.blocked);
    if (issue) throw Error([where, f.name, issue.detail, issue.blocked].join(' · '));
  }
  for (const f of changed) if (f.strobe) check(f, f, 'Fixture default');
  function review(cue: Cue, where: string) {
    for (const layer of cue.layers) {
      if (!layer.strobe && layer.panSpin === undefined && layer.tiltSpin === undefined) continue;
      receivers ??= inventory(changed.map(f => ({ ...f, enabled: true })));
      for (const { f } of layerUnits(receivers, layer)) check(f, layer, where + ' · ' + layer.name);
    }
  }
  show.cues.forEach((cue, i) => review(cue, 'Cue ' + callNumber(cue, i)));
  for (const x of show.executors ?? [])
    if (x.trackingPriority === undefined)
      x.steps.forEach((cue, i) => review(cue, 'Playback ' + x.slot + ' step ' + (i + 1)));
}
