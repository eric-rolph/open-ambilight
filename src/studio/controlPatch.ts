import { profiles, type Fixture, type Show } from './model';
import { buildPatch, type PatchRow } from './patch';
import { isFrameRole } from './gdtfFrame';
import { holdRoles, type Channel, type Personality } from './personalities';
import { touringChart, zoomRange } from './touring';
import { holdChannel } from './patch';
import { wheelNames, catalogGobo } from './goboSlots';
import { vlNames, vlSelector } from './vlOptics';
import { nativeLanes } from './nativeFrame';
import { pixelDecoder } from './pixelDecoder';

interface ControlGroup {
  name: string;
  note?: string;
  basis: 'Generic' | 'Catalog' | 'Custom';
  count: number;
  muted: number;
  slots: number;
  /** Fixed count in the original coverage text includes held optical settings. */
  fixed: number;
  held: number;
  off: number;
  controls: string[];
  first: number;
}

const genericOutputs: Record<Fixture['profile'], string[]> = {
  rgb: ['RGB'],
  rgbw: ['RGBW'],
  dimmer: ['Dimmer'],
  head: ['Pan 16-bit', 'Tilt 16-bit', 'Dimmer', 'RGB'],
};
const modeNotes: Record<Fixture['profile'],string> = {
  head: 'Preview zoom, gobos, focus and framing have no slots in this mode.',
  rgb: 'Intensity is baked into RGB. No separate dimmer or strobe channel.',
  rgbw: 'Intensity is baked into RGBW. No separate dimmer or strobe channel.',
  dimmer: 'Only brightness reaches the fixture. Preview colors are lost.',
};

// Match mode identity and every wire assignment independently of JSON key order.
// Names alone can hide two revisions with different offsets or fixed values.
function modeKey(mode: Personality) {
  return JSON.stringify(mode, [
    'catalog', 'manufacturer', 'name', 'mode', 'cells', 'panRange', 'tiltRange',
    'channels', 'role', 'cell', 'value', 'range',
  ]);
}

// The two editable decoder segments have no factory catalog id. Only attach
// their reference when both the identity and the wire layout still match.
const decoderModes = new Set([modeKey(pixelDecoder(8)), modeKey(pixelDecoder(64))]);
function references(mode: Personality) {
  const chart = touringChart(mode);
  if (chart) return chart;
  if (decoderModes.has(modeKey(mode))) return {
    manual: 'https://support.enttec.com/user-manuals/pixelator-mini',
    url: 'https://cdn.enttec.com/pdf/assets/70067/70067_PIXELATOR_MINI_USER_MANUAL_REVC.pdf#page=11',
  };
}

type State = 'mapped' | 'held' | 'fixed' | 'off';
// Static optical settings hold their patched byte. The disconnect hold mask
// is a different property and also covers variable pan, tilt and optics.
export function channelState(ch: Channel, variableOptic: boolean): State {
  if (variableOptic) return 'mapped';
  if (ch.role === 'off') return 'off';
  if (ch.role === 'shutterOpen' || ch.role === 'fixed') return 'fixed';
  if (ch.role === 'optic' || ch.role === 'gobo' || ch.role === 'wheel') return 'held';
  return 'mapped';
}

function describe(row: PatchRow) {
  const { custom, fixture } = row;
  if (!custom) {
    const valid = !fixture.personality && Object.hasOwn(genericOutputs, fixture.profile);
    const controls = valid ? [...genericOutputs[fixture.profile]] : ['Check profile'];
    return { controls, fixed: 0, held: 0, off: 0 };
  }

  const controls = new Set<string>();
  const roles = new Set(custom.mode.channels.map(ch => ch.role));
  const optics = new Map(custom.optics.map(map => [map.slot, map]));
  for (const map of custom.optics) if (map.fine !== undefined) optics.set(map.fine, map);
  let fixed = 0, held = 0, off = 0;
  if (roles.has('dimmer')) controls.add('Dimmer');
  const additive = ['red', 'green', 'blue', 'white'] as const;
  const subtractive = ['cyan', 'magenta', 'yellow'] as const;
  for (const components of [additive, subtractive]) {
    const active = components.filter(role => roles.has(role));
    if (active.length >= 3 && components.slice(0, 3).every(role => roles.has(role))) {
      controls.add(active.map(role => role[0].toUpperCase()).join(''));
    } else {
      for (const role of active) controls.add(role[0].toUpperCase() + role.slice(1));
    }
  }
  for (const axis of ['pan', 'tilt', 'zoom', 'focus'] as const) {
    if (roles.has(axis)) {
      controls.add(axis[0].toUpperCase() + axis.slice(1) + (roles.has(`${axis}Fine`) ? ' 16-bit' : ''));
    }
  }
  custom.mode.channels.forEach((ch, slot) => {
    const { role } = ch;
    const optic = optics.get(slot);
    const wheel = custom.wheels?.get(slot);
    const state = channelState(ch, !!(optic || wheel || custom.drives?.has(slot)));
    if (state === 'held') held++;
    if (state === 'held' || state === 'fixed') fixed++;
    if (state === 'off') off++;
    if (wheel) {
      const label = (wheel.banked ? vlNames : wheelNames)[wheel.key];
      controls.add(label + ' slots');
      if (wheel.macros) controls.add('16 prism/gobo macros');
      if (wheel.banked) controls.add(label + ' index / spin / step');
      else if (wheel.drive && wheel.key !== 'indexedGobo') controls.add(label + ' index / spin');
    }
    else if (role === 'goboMotion') controls.add('Gobo index / spin');
    else if (role === 'nativeMotor') controls.add('Native A/B blades + module');
    else if (optic) {
      const label = optic.key === 'iris' ? 'Iris' : 'Frost';
      controls.add(label + (optic.fine !== undefined ? ' 16-bit' : optic.stops ? ' stops' : ''));
    } else if (role === 'shutterOpen') controls.add('Shutter gate');
    else if (role === 'strobe') controls.add('Strobe / shutter');
    else if (role === 'beamDimmer') controls.add('Hybrid strobe beam');
    else if (role === 'panSpin' || role === 'tiltSpin') controls.add('360° continuous spin');
    else if (isFrameRole(role)) controls.add('Framing');
  });
  if (custom.mode.cells > 1) controls.add(`${custom.mode.cells} cells`);
  return { controls: [...controls], fixed, held, off };
}

/** Report what encodeDmx can map, including allocations retained by muted fixtures. */
export function controlPatch(s: Show) {
  const patch = buildPatch(s.fixtures);
  const groups = new Map<string, ControlGroup>();
  let generic = 0, muted = 0, fixed = 0, held = 0, off = 0;
  patch.rows.forEach((row, index) => {
    const f = row.fixture;
    const mode = f.personality;
    const key = mode ? (row.custom ? 'mode/' : 'invalid/') + modeKey(mode) + '/' + (row.custom?.wheels?.size ?? 0) : 'generic/' + f.profile;
    let group = groups.get(key);
    if (!group) {
      const name = mode ? `${mode.manufacturer} ${mode.name} · ${mode.mode}` :
        Object.hasOwn(profiles, f.profile) ? profiles[f.profile] : 'Unknown profile';
      group = {
        name, basis: !mode ? 'Generic' : row.custom?.mode.catalog ? 'Catalog' : 'Custom',
        note: !mode && Object.hasOwn(modeNotes,f.profile) ? modeNotes[f.profile] : undefined,
        count: 0, muted: 0, slots: 0, first: index + 1, ...describe(row),
      };
      groups.set(key, group);
    }
    if (!mode) generic++;
    if (!f.enabled) {
      muted++;
      group.muted++;
    }
    group.count++;
    group.slots += row.channels;
  });
  for (const group of groups.values()) {
    group.fixed *= group.count;
    group.held *= group.count;
    group.off *= group.count;
    fixed += group.fixed;
    held += group.held;
    off += group.off;
  }
  return {
    valid: patch.valid, errors: patch.errors, universes: patch.universes.length, slots: patch.channels,
    muted, generic, fixed, held, off, groups: [...groups.values()],
  };
}

export const wireRoles = {
  head: ['pan', 'panFine', 'tilt', 'tiltFine', 'dimmer', 'red', 'green', 'blue'],
  rgb: ['red', 'green', 'blue'],
  rgbw: ['red', 'green', 'blue', 'white'],
  dimmer: ['dimmer'],
} as const;

function genericChannels(row: PatchRow) {
  const layout = wireRoles[row.fixture.profile];
  let cell = 0, slot = 0;
  const channels = [];
  // Span boundaries come from the encoder's allocator. Never carry a pixel
  // across a 512-slot boundary or count padding as assigned light channels.
  for (const span of row.spans) {
    let channel = span.channel;
    for (let n = 0; n < span.count; n++) {
      cell++;
      for (const role of layout) {
        const name = (role[0].toUpperCase() + role.slice(1)).replace('Fine', ' fine');
        const hold = holdRoles.has(role);
        channels.push({
          slot: ++slot, universe: span.universe, channel: channel++,
          role, name, cell: row.fixture.profile === 'head' || row.fixture.profile === 'dimmer' ? null : cell,
          state: 'mapped', holdOnLoss: hold,
          ...(hold ? role.endsWith('Fine') ? { coarseSlot: slot - 1 } : { fineSlot: slot + 1 } : {}),
        });
      }
    }
  }
  return channels;
}

export function customChannels(row: PatchRow) {
  const custom = row.custom!;
  const { mode, optics, fineOffsets, wheels } = custom;
  const options = touringChart(mode)?.options;
  const coarse = new Map<number, number>();
  fineOffsets.forEach((offset, i) => {
    if (offset) coarse.set(i + offset, i + 1);
  });
  const start = row.spans[0];
  return mode.channels.map((ch, index) => {
    const beam = optics.find(o => o.slot === index || o.fine === index);
    const wheel = wheels?.get(index);
    const rotation = custom.drives?.get(index);
    const motor = ch.role.startsWith('native') && custom.native;
    const state = channelState(ch, !!(beam || wheel || rotation));
    const { name, role, cell, range } = ch;
    const slot = index + 1;
    const chart = options?.[name];
    const byte = ch.value ?? 0;
    return {
      slot, universe: start.universe, channel: start.channel + index,
      name, role: rotation && (role === 'off' || role === 'optic')
        ? (index === rotation.selector + 1 ? 'opticMotion' : 'opticMotionFine')
        : wheel?.banked && role === 'off' ? 'optic' : role,
      cell: cell ?? null, state, holdOnLoss: holdChannel(custom, index),
      coarseSlot: coarse.get(index),
      fineSlot: fineOffsets[index] ? slot + fineOffsets[index] : undefined,
      range,
      ...(motor ? {control: nativeLanes[Math.floor((index - motor.offset) / motor.stride)],
        part: role === 'nativeTrim' ? 'fine' : 'coarse', bits: motor.stride * 8 } : {}),
      ...(rotation ? { control: rotation.key, selectorSlot: rotation.selector + 1, bits: rotation.width * 8,
        part: index === rotation.selector + 1 ? 'coarse' : 'fine', defaultByte: byte } : {}),
      ...(state === 'fixed' ? { byte, gate: role === 'shutterOpen' ? 'emitting' : 'live' } : {}),
      ...(state === 'held' ? { byte, label: chart?.[byte] } : {}),
      ...(state === 'off' ? { byte: 0 } : {}),
      ...(beam?.fine !== undefined ? {
        control: beam.key, defaultByte: byte, bits: 16, range: beam.range,
        ...(index === beam.fine ? { part: 'fine', coarseSlot: beam.slot + 1 } :
          { part: 'coarse', fineSlot: beam.fine + 1 }),
      } : beam ? { control: beam.key, stops: beam.stops, defaultByte: beam.stops ? byte : undefined } : {}),
      ...(wheel ? {
        control: wheel.key, defaultByte: byte,
        positions: [...wheel.positions].map(([token, position]) => ({
          token, byte: position, label: chart?.[position] ?? catalogGobo(wheel.key, token)?.label,
          ...(wheel.banked && position ? {
            spinByte: vlSelector(wheel.key, position, { kind: 'forward', percent: 1 }),
            stepByte: vlSelector(wheel.key, position, { kind: 'forward', percent: 1, stepped: true }),
          } : {}),
        })),
      } : {}),
    };
  });
}

/** A local patch audit, independent of current playback, network routes or
 * connected devices. No new channel assignments are inferred from names. */
export function channelReport(show: Show): string {
  const patch = buildPatch(show.fixtures);
  const totals = { fixtures: patch.rows.length, slots: patch.channels, mapped: 0, held: 0, fixed: 0, off: 0, unassigned: 0, muted: 0 };
  const fixtures = patch.rows.map((row, i) => {
    const f = row.fixture;
    const mode = row.custom?.mode;
    const declared = f.personality;
    const chart = mode && references(mode);
    if (!f.enabled) totals.muted++;
    if (!row.spans.length) totals.unassigned += row.channels;
    else if (row.custom) {
      const summary = describe(row);
      totals.fixed += summary.fixed - summary.held;
      totals.held += summary.held;
      totals.off += summary.off;
      totals.mapped += row.channels - summary.fixed - summary.off;
    } else totals.mapped += row.channels;
    // Materialize a single fixture's rows at a time during serialization.
    return { toJSON() {
      return {
        number: i + 1, id: f.id, name: f.name, unitNumber: f.mvr?.unitNumber,
        fixtureId: f.mvr?.fixtureId, group: f.group, kind: f.kind, enabled: f.enabled,
        outputTarget: f.outputTarget, profile: f.profile, cells: f.ledCount,
        basis: declared ? mode ? mode.catalog ? 'Catalog' : 'Custom' : 'Invalid' : 'Generic',
        manufacturer: declared?.manufacturer ?? null, model: declared?.name ?? null,
        mode: declared?.mode ?? profiles[f.profile], catalog: mode?.catalog,
        manual: chart?.manual, chart: chart?.url,
        panRange: mode?.channels.some(c => c.role === 'pan') ? mode.panRange : f.profile === 'head' && !declared ? 360 : undefined,
        tiltRange: mode?.channels.some(c => c.role === 'tilt') ? mode.tiltRange : f.profile === 'head' && !declared ? 180 : undefined,
        zoomRange: mode?.channels.some(c => c.role === 'zoom') ? zoomRange(mode) : undefined,
        address: f.dmxUniverse + '.' + f.dmxChannel,
        endAddress: row.spans.length ? row.endUniverse + '.' + row.endChannel : null,
        slots: row.channels, errors: row.errors,
        channels: !row.spans.length ? [] : mode ? customChannels(row) : genericChannels(row),
      };
    } };
  });
  return JSON.stringify({
    schema: 'open-ambilight/channel-audit/1', show: show.name,
    valid: patch.valid, errors: patch.errors, universes: patch.universes, totals,
    notes: [
      'Software patch only. Hardware, firmware, physical addresses and network routes are unverified.',
      'Slots, universe numbers, channels and cells start at one. Null cell denotes a master control.',
      'Mapped includes continuous controls and selectable stops. Held uses a stationary patch setting.',
      'Fixed uses the specified byte while its gate is active. Live requires active color data. Emitting additionally requires nonzero intensity.',
      'Off and unused slots in each transmitted universe send zero. Muted fixtures retain their allocation.',
      'holdOnLoss refers to the bridge disconnect mask. This is independent of the programmed byte.',
      'Range lists DMX endpoints followed by physical endpoints. Coarse and fine references are local slot numbers.',
      'Unassigned slots have no valid address span. Overlapping spans are listed with patch errors.',
    ],
    fixtures,
  });
}
