/**
 * Read one-universe mode drafts without loading thumbnails, meshes or macros.
 * https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md
 * https://github.com/OpenLightingProject/open-fixture-library/blob/master/docs/fixture-format.md
 */
import { DOMParser, onWarningStopParsing, type Element } from '@xmldom/xmldom';
import { unzipSync } from 'fflate';
import { gdtfOptics, incompatibleOptics } from './gdtfOptics';
import { checkDependencies } from './gdtfDependencies';
import { gdtfFrame } from './gdtfFrame';
import { gdtfTravel } from './gdtfTravel';
import { additiveAtZero } from './gdtfAdditive';
import { declarationBudget, modeFidelity } from './fixtureFidelity';
import { validatePersonality, type Channel, type ChannelRole, type Personality } from './personalities';

const MiB = 1024 * 1024;
const MAX_MODES = 128;
// Some commercial OFL profiles enumerate every pixel grouping as its own mode.
export const maxOflModes = 256;
const validCount = (n: number) => Number.isInteger(n) && n >= 1 && n <= 512;
function label(text: unknown, fallback: string): string {
  return (
    (typeof text === 'string'
      ? text
          .replace(/[\x00-\x1f]/g, ' ')
          .trim()
          .slice(0, 128)
      : '') || fallback
  );
}

interface Slot extends Channel {
  /** An unsupported mapping must exclude every mode that actually uses it. */
  unavailable?: string;
  pixel?: string;
  /** Match a fine byte to its exact coarse channel, even with sparse offsets or a shuffled OFL mode. */
  sourceKey?: string;
  fineOf?: string;
  /** Physical range for pan / tilt. */
  travel?: number;
  beamDegrees?: [number, number];
}
const intensity = (role: ChannelRole) => ['red', 'green', 'blue', 'white', 'dimmer'].includes(role);
const fineRole = (role: ChannelRole): ChannelRole =>
  role === 'red' ||
  role === 'green' ||
  role === 'blue' ||
  role === 'white' ||
  role === 'dimmer' ||
  role === 'pan' ||
  role === 'tilt' ||
  role === 'focus' ||
  role === 'zoom' ||
  role === 'cyan' ||
  role === 'magenta' ||
  role === 'yellow'
    ? `${role}Fine`
    : 'off';
const blank = (): Slot => ({ name: 'Unused', role: 'off' });

function draft(manufacturer: string, name: string, mode: string, slots: Slot[]): Personality {
  if (!validCount(slots.length)) throw Error('This mode must have a footprint of 1–512 slots.');
  const counts = new Map<ChannelRole, number>();
  for (const { role } of slots) counts.set(role, (counts.get(role) ?? 0) + 1);
  const repeating = new Set(
    slots.filter((s) => s.pixel && intensity(s.role) && counts.get(s.role)! > 1).map((s) => s.pixel),
  );
  const seen = new Map<ChannelRole, number>();
  const cells = new Map<string, number>();
  let panRange = 540,
    tiltRange = 270;
  const channels: Channel[] = slots.map(({ name, role, pixel, travel, range, value }) => {
    if (travel !== undefined && travel >= 1 && travel <= 2160) {
      if (role === 'pan') panRange = travel;
      if (role === 'tilt') tiltRange = travel;
    }
    const ch: Channel = { name, role };
    if (range) ch.range = range;
    if (value !== undefined) ch.value = value;
    if (intensity(role)) {
      const index = (seen.get(role) ?? 0) + 1;
      seen.set(role, index);
      // Inline bars can list complete RGB cells, or all reds, then greens, then blues.
      const key = pixel && repeating.has(pixel) ? pixel : !pixel && counts.get(role)! > 1 ? '#' + index : '';
      if (key) {
        if (!cells.has(key)) cells.set(key, cells.size + 1);
        ch.cell = cells.get(key);
      }
    }
    return ch;
  });
  // Use the resolved coarse cell rather than numbering fine slots by encounter
  // order. A mode can mix single-byte and coarse/fine emitters.
  const coarse = new Map<string, Channel | undefined>();
  slots.forEach((slot, i) => {
    if (slot.sourceKey && intensity(slot.role)) {
      // Keep legacy repeated channels. An ambiguous fine alias must stay dark.
      coarse.set(slot.sourceKey, coarse.has(slot.sourceKey) ? undefined : channels[i]);
    }
  });
  slots.forEach((slot, i) => {
    if (slot.fineOf && slot.role.endsWith('Fine') && intensity(slot.role.slice(0, -4) as ChannelRole)) {
      const owner = coarse.get(slot.fineOf);
      if (!owner || owner.role + 'Fine' !== slot.role) {
        // An OFL mode can omit a particular alias or its parent. Never
        // attach an unpaired byte to another pixel with the same color.
        channels[i].role = 'off';
      } else if (owner.cell !== undefined) channels[i].cell = owner.cell;
    }
  });
  return { manufacturer, name, mode, cells: Math.max(1, cells.size), panRange, tiltRange, channels };
}

function readModes<T extends {name?: string}>(modes: T[], read: (m: T) => Personality, skipped?: string[]): Personality[] {
  if (!modes.length || modes.length > maxOflModes) throw Error('Choose an OFL fixture with 1–256 modes.');
  const drafts: Personality[] = [];
  let issue = '';
  for (const mode of modes) {
    try {
      drafts.push(read(mode));
    } catch (error) {
      // A multi-break or >512-slot extended mode must not hide a supported basic mode.
      const reason = error instanceof Error ? error.message : 'Unsupported fixture mode.';
      issue ||= reason;
      skipped?.push(label(mode?.name, 'DMX mode') + ' · ' + reason);
    }
  }
  if (!drafts.length) throw Error('No supported single-universe modes. ' + issue);
  return drafts;
}

function children(node: Element | undefined, tag?: string) {
  const result: Element[] = [];
  for (let n = node?.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && (!tag || (n as Element).localName === tag)) result.push(n as Element);
  }
  return result;
}
const child = (node: Element | undefined, tag: string) => children(node, tag)[0];
const attr = (node: Element | undefined, key: string) => node?.getAttribute(key)?.trim() ?? '';

function gdtfRole(attribute: string): ChannelRole {
  switch (attribute) {
    case 'Pan':
      return 'pan';
    case 'Tilt':
      return 'tilt';
    case 'Dimmer':
      return 'dimmer';
    case 'ColorRGB_Red':
    case 'ColorAdd_R':
      return 'red';
    case 'ColorRGB_Green':
    case 'ColorAdd_G':
      return 'green';
    case 'ColorRGB_Blue':
    case 'ColorAdd_B':
      return 'blue';
    case 'ColorAdd_W':
      return 'white';
    case 'ColorSub_C':
      return 'cyan';
    case 'ColorSub_M':
      return 'magenta';
    case 'ColorSub_Y':
      return 'yellow';
    case 'Zoom':
      return 'zoom';
    case 'Focus':
    case 'Focus1':
      return 'focus';
    default:
      if (/^Gobo\d+$/.test(attribute)) return 'gobo';
      if (/^Color\d+$/.test(attribute)) return 'wheel';
      return 'off';
  }
}

// GDTF defaults to 0..1 when the physical endpoints are absent. A mixed
// intensity channel cannot be made dark by relabeling it Off, since the
// encoder still writes zero to every parked slot.
function checkGdtfOutput(logical: Element[], motor?: Channel['range'], additive = false) {
  for (const channel of logical) {
    const parent = attr(channel, 'Attribute');
    const declared = children(channel, 'ChannelFunction');
    const functions = additive ? declared.slice(0, 1) : declared;
    for (const fn of functions) {
      const attribute = attr(fn, 'Attribute') || parent;
      const light = (tag: string) => tag === 'Dimmer' || /^(?:ColorAdd_|ColorRGB_)/.test(tag);
      const emits = light(attribute) || light(parent);
      const travel = ['Pan', 'Tilt', 'Zoom'].includes(attribute);
      if (!emits && !travel) continue;
      const from = Number(fn.hasAttribute('PhysicalFrom') ? attr(fn, 'PhysicalFrom') || 'invalid' : 0);
      const to = Number(fn.hasAttribute('PhysicalTo') ? attr(fn, 'PhysicalTo') || 'invalid' : 1);
      if (emits) {
        if (logical.length !== 1 || functions.length !== 1 || (!additive && attr(fn, 'ModeMaster')) ||
            (parent && parent !== attribute) || !/^0+(?:\/[1-4]s?)?$/.test(attr(fn, 'DMXFrom') || '0') ||
            from !== 0 || !Number.isFinite(to) || to <= 0)
          throw Error('GDTF intensity and additive channels must start dark at DMX zero and increase without switching.' +
            (attr(fn, 'ModeMaster') ? ' Unsupported ModeMaster on ' + label(attribute, 'intensity') + ' · ' +
              label(attr(fn, 'ModeMaster'), 'unknown') + '.' : ''));
      } else if (!Number.isFinite(from) || !Number.isFinite(to) || (from > to && !motor) ||
          (attribute === 'Zoom' ? from < 0 || to > 180 : Math.abs(to - from) > 2160)) {
        throw Error('Reversed or ambiguous GDTF ' + attribute + ' travel is unsupported.');
      }
    }
  }
}

/** One-level geometry references are common for repeated pixels on bars and washes.
 * A referenced geometry can contain the child beam to which channels are assigned. */
function references(geometries: Element[], root: string, inspect: (el: Element, instance: string) => void) {
  const byName = new Map(geometries.map((el) => [attr(el, 'Name'), el]));
  if (byName.size !== geometries.length) throw Error('Duplicate root geometry name.');
  const members = new Set<string>();
  const groups = new Map<string, Array<{ base: number; key: string }>>();
  const start = byName.get(root);
  let budget = 8192;
  function visit(el: Element, depth: number, instance?: { base: number; key: string }) {
    if (--budget < 0 || depth > 64) throw Error('Geometry tree too complex.');
    const name = attr(el, 'Name');
    if (el.localName === 'GeometryReference') {
      const target = attr(el, 'Geometry');
      if (instance || !target) throw Error('Unresolved or nested geometry reference.');
      const breaks = children(el, 'Break');
      if (breaks.length > 1 || (attr(breaks[0], 'DMXBreak') || '1') !== '1')
        throw Error('Multiple DMX breaks are not supported.');
      // GDTF DMXAddress permits either an absolute integer or Universe.Address.
      // Only universe one is valid inside the single-break footprint.
      const offset = attr(breaks[0], 'DMXOffset') || '1';
      const base = Number(/^(?:0*1\.)?(\d+)$/.exec(offset)?.[1]);
      if (!validCount(base)) throw Error('Invalid referenced channel offset.');
      const info = { base: base - 1, key: name || '#' + budget };
      inspect(el, info.key);
      const model = byName.get(target);
      if (!model) throw Error('Unknown referenced geometry “' + label(target, 'unnamed') + '”.');
      visit(model, depth + 1, info);
      return;
    }
    inspect(el, instance?.key ?? '');
    if (name) members.add(name);
    if (instance && name) {
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name)!.push(instance);
    }
    for (const part of children(el)) visit(part, depth + 1, instance);
  }
  if (start) visit(start, 0);
  else if (geometries.length) throw Error('The mode does not identify a root geometry.');
  return { groups, members };
}

interface BreakDraft {
  number: number;
  count: number;
  channels: Element[];
}

/** A DMXChannel's offsets are local to its break. For independent modes, split
 * simple independent channels before resolving offsets. References and mode
 * relationships can reassign breaks or bind a channel to a different address. */
function physicalBreaks(mode: Element): BreakDraft[] | undefined {
  const channels = children(child(mode, 'DMXChannels'), 'DMXChannel');
  if (!channels.some((c) => !['', '1', 'Overwrite'].includes(attr(c, 'DMXBreak')))) return;
  const byBreak = new Map<number, Element[]>();
  for (const node of channels) {
    const raw = node.hasAttribute('DMXBreak') ? attr(node, 'DMXBreak') : '1';
    if (!/^[1-9]\d?$/.test(raw) || Number(raw) > 32)
      throw Error('Use explicit DMX breaks 1–32 without Overwrite or geometry references.');
    const key = Number(raw);
    if (!byBreak.has(key)) byBreak.set(key, []);
    byBreak.get(key)!.push(node);
  }
  if (children(mode, 'Relations').some((r) => children(r).length))
    throw Error('DMX breaks with linked channels require the original fixture software.');
  return Array.from({ length: byBreak.size }, (_, i) => {
    const channels = byBreak.get(i + 1);
    if (!channels) throw Error('Missing DMX break ' + (i + 1) + '. Supply consecutive breaks starting at 1.');
    return { number: i + 1, count: byBreak.size, channels };
  });
}

export class SpecialistDeviceError extends Error {
  constructor() {
    super('Specialist effects are simulation-only. Remove this device from the lighting patch.');
  }
}
const specialistMaker = (text: string) =>
  /^(?:laserworld|magicfx|explo|showven|galaxis)(?:$|group|gmbh|ltd|inc|technolog)/i.test(text.replace(/[\s._-]/g, ''));
const specialistIdentity = (text: string) =>
  /(?:^|[^a-z])(?:laser|pyro|flame|hazer|fogger|smoke|sparkular|co2)/i.test(text.replace(/([a-z])([A-Z])/g,'$1 $2'));
const specialistControl = (text: string) =>
  specialistIdentity(text) || /^(?:haze|fog)/i.test(text);

// Check the entire device, even when selecting a simple color-only mode.
// Wheel slots, channel-set captions, notes and user plot labels describe looks.
// They are not evidence of a specialist controller.
function checkGdtfDevice(fixture: Element, modes: Element[]) {
  if (specialistMaker(attr(fixture, 'Manufacturer')) ||
      ['Name','ShortName','LongName','Manufacturer'].some(k => specialistIdentity(attr(fixture,k))) ||
      modes.some(mode => specialistIdentity(attr(mode, 'Name'))))
    throw new SpecialistDeviceError();
  for (const geometries of children(fixture, 'Geometries'))
    if (geometries.getElementsByTagNameNS('*','Laser').length) throw new SpecialistDeviceError();
  for (const mode of modes)
    for (const group of children(mode,'DMXChannels'))
      for (const node of children(group,'DMXChannel'))
        for (const logical of children(node,'LogicalChannel')) {
          if (specialistControl(attr(logical,'Attribute'))) throw new SpecialistDeviceError();
          for (const fn of children(logical,'ChannelFunction')) {
            const wheel = attr(fn,'Wheel') || /^(?:Gobo|Color)\d+/.test(attr(logical,'Attribute'));
            if (specialistControl(attr(fn,'Attribute')) || specialistControl(attr(fn,'OriginalAttribute')))
              throw new SpecialistDeviceError();
            if (!wheel && specialistControl(attr(fn,'Name'))) throw new SpecialistDeviceError();
          }
        }
}

/** Older Studio MVRs can contain a saved mode without its original XML. */
export function checkSavedLightingMode(p: Personality) {
  const data = p.fidelity;
  if (specialistMaker(p.manufacturer) || [p.manufacturer, p.name,p.mode].some(specialistIdentity) ||
      p.channels.some(ch => ch.role !== 'wheel' && ch.role !== 'gobo' && specialistControl(ch.name)) ||
      data?.geometry.some(g => g.type === 'Laser') ||
      data?.channels.some(c => specialistControl(c.attribute) || c.functions.some(fn =>
        specialistControl(fn.attribute) || specialistControl(fn.originalAttribute ?? ''))))
    throw new SpecialistDeviceError();
}

function gdtfMode(
  fixture: Element, mode: Element, incompatible: ReadonlySet<string>, part?: BreakDraft,
): Personality {
  const geometry = attr(mode, 'Geometry');
  const details = modeFidelity(fixture, geometry);
  const inspect = (el: Element, instance: string) => {
    if (part && el.localName === 'GeometryReference')
      throw Error('Multiple DMX breaks with geometry references need a reviewed mapping.');
    details.geometry(el, instance);
  };
  const { groups: refs, members } = references(children(child(fixture, 'Geometries')), geometry, inspect);
  const slots = new Map<number, Slot>();
  const channels = part?.channels ?? children(child(mode, 'DMXChannels'), 'DMXChannel');
  const mapped = new Map<Element, ChannelRole>();
  const optics = gdtfOptics(mode, channels, incompatible);
  const motorRange = gdtfTravel(fixture, mode);
  const conditional = part || refs.size ? undefined : additiveAtZero(fixture, mode, channels);
  const framing = part || refs.has('Head') ? undefined : gdtfFrame(fixture, mode, channels, incompatible);
  for (const node of channels) {
    const offset = attr(node, 'Offset');
    const target = attr(node, 'Geometry');
    const logical = children(node, 'LogicalChannel');
    if (part) {
      if (target && target !== geometry && !members.has(target))
        throw Error('Unresolved geometry “' + label(target, 'unnamed') + '” on DMX break ' + part.number + '.');
      for (const channel of logical) {
        if (attr(channel, 'Master') && attr(channel, 'Master') !== 'None')
          throw Error('A master-dependent channel cannot be split across independent DMX breaks.');
        for (const item of [channel, ...children(channel, 'ChannelFunction')]) {
          if (attr(item, 'ModeMaster'))
            throw Error('A mode-dependent function cannot be split across independent DMX breaks.');
        }
      }
    }
    const motor = !part && !refs.has(target) ? motorRange(node, logical) : undefined;
    const additive = conditional?.emitters.has(node);
    if (part || (offset && offset !== 'None')) checkGdtfOutput(logical, motor, additive);
    if (!offset || offset === 'None') {
      // A virtual channel describes the geometry, without one physical
      // address per instance. Store its definition once, even on a video wall.
      details.channel(node, [], '');
      continue;
    }
    const offsets = offset.split(',').map((n) => (/^\d+$/.test(n.trim()) ? Number(n.trim()) : NaN));
    if (offsets.length > 4 || !offsets.every(validCount)) throw Error('Invalid channel offset.');
    if (members.size && target && !members.has(target))
      throw Error(
        'Channel ' + offset + ' references an unknown geometry “' + label(target, 'unnamed') + '”.',
      );
    const instances = refs.get(target);
    const address = attr(node, 'DMXBreak') || '1';
    if (address !== String(part?.number ?? 1) && !(address === 'Overwrite' && instances))
      throw Error('Multiple DMX breaks or unresolved geometry reference.');
    const functions = children(logical[0], 'ChannelFunction');
    const attribute = attr(logical[0], 'Attribute') || attr(functions[0], 'Attribute');
    const fn = functions[0];
    // The ordinary mappings span a whole channel. Only gdtfOptics may
    // restrict a multifunction channel to a verified static range.
    let role = gdtfRole(attribute);
    if (
      logical.length !== 1 ||
      functions.some(
        (f) => attr(f, 'ModeMaster') || (attr(f, 'Attribute') && attr(f, 'Attribute') !== attribute),
      )
    )
      role = 'off';
    if (functions.length > 1 && role !== 'gobo' && role !== 'wheel') role = 'off';
    if (additive) role = gdtfRole(attribute);
    if (node === conditional?.wheel) role = 'off';
    mapped.set(node, (!instances && optics.get(node)?.role) || framing?.get(node)?.role || role);
    const from = attr(fn, 'PhysicalFrom'),
      to = attr(fn, 'PhysicalTo');
    const travel = from && to ? Math.abs(Number(to) - Number(from)) : undefined;
    for (const { base, key } of instances ?? [{ base: 0, key: target === geometry ? '' : target }]) {
      details.channel(node, offsets.map((n) => n + base), instances ? key : '');
      offsets.forEach((offset, i) => {
        const index = offset + base;
        if (!validCount(index) || slots.has(index))
          throw Error('Conflicting offsets or mode larger than one universe.');
        const detail = (i ? (i === 1 ? ' fine' : ' byte ' + (i + 1)) : '') + (key ? ' · ' + key : '');
        const name = label((attribute || attr(fn, 'Name') || 'Reserved') + detail, 'Reserved');
        slots.set(index, {
          name,
          role: i === 0 ? role : i === 1 ? fineRole(role) : 'off',
          ...(i === 0 && motor ? { range: motor } : undefined),
          ...(!instances ? optics.get(node) : undefined),
          ...framing?.get(node),
          pixel: key,
          sourceKey: String(index),
          fineOf: i === 1 ? String(offsets[0] + base) : undefined,
          travel,
        });
      });
    }
  }
  if (!part) checkDependencies(mode, channels, mapped);
  const suffix = part ? ' · Break ' + part.number + ' of ' + part.count : '';
  const profile = draft(
    label(attr(fixture, 'Manufacturer'), 'Unknown'),
    label(attr(fixture, 'Name') || attr(fixture, 'LongName'), 'GDTF fixture'),
    label(attr(mode, 'Name'), 'DMX mode').slice(0, 128 - suffix.length) + suffix,
    Array.from({ length: Math.max(0, ...slots.keys()) }, (_, i) => slots.get(i + 1) ?? blank()),
  );
  profile.fidelity = details.finish(profile.channels.length);
  return profile;
}

export interface GdtfMode {
  name: string;
  profile?: Personality;
  error?: string;
  /** Complete, validated independent profiles in GDTF break order starting at 1. */
  breaks?: Personality[];
}
/** Report every declared mode, including unusable ones. MVR must resolve
 * an exact mode name rather than picking the first usable fallback. */
export function readGdtfModes(bytes: Uint8Array, budget?: { remaining: number }): GdtfMode[] {
  if (bytes.length > 128 * MiB) throw Error('The GDTF file exceeds 128 MiB.');
  let found = false;
  const xml = unzipSync(bytes, {
    filter: (entry) => {
      if (entry.name !== 'description.xml') return false;
      if (found || entry.originalSize > 12 * MiB || entry.size > 12 * MiB)
        throw Error('Choose one GDTF description of at most 12 MiB.');
      if (budget && (budget.remaining -= entry.originalSize) < 0)
        throw Error('The linked GDTF descriptions exceed 32 MiB.');
      return (found = true);
    },
  })['description.xml'];
  if (!xml?.length) throw Error('No description.xml in this GDTF archive.');
  // Some embedded profiles include one C-string terminator
  // after the XML. Count the complete entry against the size budget above.
  const documentBytes = xml.at(-1) === 0 ? xml.subarray(0, -1) : xml;
  if (documentBytes.includes(0)) throw Error('Unexpected null byte in the GDTF description.');
  const source = new TextDecoder('utf-8', { fatal: true }).decode(documentBytes);
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(source))
    throw Error('Document type and entity declarations are not supported.');
  let tags = 0;
  for (let i = source.indexOf('<'); i !== -1; i = source.indexOf('<', i + 1))
    if (++tags > 220000) throw Error('GDTF description too complex.');
  const root = new DOMParser({ locator: false, onError: onWarningStopParsing }).parseFromString(
    source,
    'application/xml',
  ).documentElement;
  const fixture = child(root ?? undefined, 'FixtureType');
  if (root?.localName !== 'GDTF' || !fixture) throw Error('Choose a GDTF fixture description.');
  if (children(root, 'FixtureType').length !== 1 || children(fixture, 'DMXModes').length !== 1)
    throw Error('Expected one fixture type and one DMX mode list.');
  const incompatible = incompatibleOptics(fixture);
  const modes = children(child(fixture, 'DMXModes'), 'DMXMode');
  if (!modes.length || modes.length > MAX_MODES) throw Error('Choose a fixture file with 1–128 modes.');
  checkGdtfDevice(fixture, modes);
  const reserve = declarationBudget();
  let remainingParts = 256;
  return modes.map((mode) => {
    const name = attr(mode, 'Name');
    try {
      if (!name || name.length > 128) throw Error('Supply a DMX mode name of 1–128 characters.');
      if (children(mode, 'DMXChannels').length !== 1) throw Error('Expected one channel list.');
      const parts = physicalBreaks(mode);
      if (parts) {
        if ((remainingParts -= parts.length) < 0) throw Error('Limit split profiles to 256 breaks per file.');
        const breaks = parts.map((part) => {
          try {
            const result = gdtfMode(fixture, mode, incompatible, part);
            validatePersonality(result);
            reserve(result.fidelity);
            return result;
          } catch (error) {
            throw Error('Break ' + part.number + ' · ' + (error instanceof Error ? error.message : 'Invalid mode.'));
          }
        });
        return { name, breaks };
      }
      return { name, profile: gdtfMode(fixture, mode, incompatible) };
    } catch (err) {
      return { name, error: err instanceof Error ? err.message : 'Unsupported fixture mode.' };
    }
  });
}

export function importGdtf(bytes: Uint8Array, skipped?: string[]): Personality[] {
  const modes = readGdtfModes(bytes);
  const failures = modes.flatMap((m, i) =>
    m.error ? [label(m.name, 'Mode ' + (i + 1)) + ' · ' + m.error] : [],
  );
  const drafts = modes.flatMap((m) => m.breaks ?? (m.profile ? [m.profile] : []));
  if (!drafts.length) throw Error('No supported single-universe modes. ' + failures.slice(0, 3).join(' '));
  const supported = modes.filter((m) => !m.error);
  if (new Set(drafts.map((p) => p.mode)).size !== drafts.length ||
      new Set(supported.map((m) => m.name)).size !== supported.length)
    throw Error('Duplicate DMX mode names. Give every supported mode a unique name.');
  skipped?.push(...failures);
  return drafts;
}

interface Capability {
  type?: string;
  color?: string;
  wheel?: string;
  angleStart?: string;
  angleEnd?: string;
  angle?: string;
  brightness?: string;
  brightnessStart?: string;
  brightnessEnd?: string;
  dmxRange?: number[];
  switchChannels?: unknown;
}
interface Definition {
  name?: string;
  virtual?: boolean;
  isVirtual?: boolean;
  capability?: Capability;
  capabilities?: Capability[];
  fineChannelAliases?: string[];
}
interface Matrix {
  pixelCount?: number[];
  pixelKeys?: (string | null)[][][];
  pixelGroups?: Record<string, unknown>;
}
interface MatrixInsert {
  insert: 'matrixChannels';
  repeatFor: string | string[];
  channelOrder: 'perPixel' | 'perChannel';
  templateChannels: Array<string | null>;
}
interface Ofl {
  name: string;
  categories?: string[];
  manufacturerKey?: string;
  manufacturer?: { name?: string } | string;
  availableChannels?: Record<string, Definition>;
  templateChannels?: Record<string, Definition>;
  matrix?: Matrix;
  modes: { name: string; channels: (string | null | MatrixInsert)[] }[];
}

const lightClasses = new Set([
  'Color Changer', 'Moving Head', 'Dimmer', 'Strobe', 'Pixel Bar', 'Strip',
  'Blinder', 'Flower', 'Scanner', 'Barrel Scanner', 'Matrix',
]);
function checkOflClass(fixture: Ofl) {
  // Mixed devices also have ordinary color channels. A lighting classification
  // cannot override an additional specialist function on the same unit.
  const categories = fixture.categories;
  if (categories !== undefined && (!Array.isArray(categories) ||
      !categories.some(c => lightClasses.has(c)) ||
      categories.some(c => !lightClasses.has(c) && !['Effect', 'Stand', 'Other'].includes(c))))
    throw Error('This OFL category requires a specialist controller or a dedicated profile.');
  // Older standalone JSON may omit categories.
  if (/\b(?:lasers?|pyro(?:technics)?|flame[r]?|hazer|fogger|smoke|sparkular|co2)\b/i.test(fixture.name) ||
      /^(?:laserworld|magicfx|explo|showven|galaxis)$/i.test(fixture.manufacturerKey ?? ''))
    throw Error('Specialist effects cannot be imported as ordinary lighting fixtures.');
}

// A parked channel transmits zero. Dropping an unsupported dimmer to Off can
// therefore still produce light. Reject the affected mode, including aliases
// and resolved matrix keys, before constructing its editable channel map.
function oflIssue(key: string, name: string, def: Definition): string | undefined {
  const caps = def.capability ? [def.capability] : def.capabilities;
  if (def.capability && def.capabilities) return 'Conflicting OFL capability definitions.';
  if (def.virtual || def.isVirtual || /\bvirtual[\s_-]*(?:dimmer|intensity)\b/i.test(key + ' ' + name))
    return 'Virtual channels cannot be mapped to physical dimmers.';
  if (!Array.isArray(caps)) return;
  for (const cap of caps) {
    if (!cap) continue;
    if (cap.switchChannels !== undefined) return 'Switched OFL assignments need a dedicated mode.';
    if (['Fog', 'FogOutput', 'FogType', 'Pyro', 'Laser'].includes(cap.type ?? ''))
      return 'Specialist effects require a separate controller.';
    const intensity = cap.type === 'Intensity' || cap.type === 'ColorIntensity';
    const angle = cap.type === 'Pan' || cap.type === 'Tilt' || cap.type === 'Zoom';
    if (!intensity && !angle) continue;
    if (cap.type === 'Intensity' && /\b(hue|saturation)\b/i.test(key + ' ' + name))
      return 'Hue and saturation cannot be driven as dimmer channels.';
    if (caps.length !== 1 || cap.dmxRange !== undefined)
      return 'Mixed or partial OFL intensity and travel ranges are unsupported.';
    if (intensity) {
      const { brightnessStart: a, brightnessEnd: b } = cap;
      const implicit = a === undefined && b === undefined;
      if (cap.brightness !== undefined ||
          (!implicit && !((a === 'off' || a === '0%') && (b === 'bright' || b === '100%'))))
        return 'Intensity must run from off to full. Reversed or partial dimmers are unsupported.';
    } else {
      const { angleStart: a, angleEnd: b } = cap;
      if (cap.angle === undefined && a === undefined && b === undefined) continue;
      if (cap.type === 'Zoom' && a === 'narrow' && b === 'wide' && cap.angle === undefined) continue;
      const parse = (value?: string) => typeof value === 'string' && /^(-?\d+(?:\.\d+)?)(deg|%)$/.exec(value);
      const start = parse(a), end = parse(b);
      if (cap.angle !== undefined || !start || !end || start[2] !== end[2] || +start[1] >= +end[1])
        return 'Reversed or ambiguous OFL ' + cap.type + ' travel is unsupported.';
    }
  }
}

function oflRole(name: string, definition: Definition): ChannelRole {
  const caps = definition.capability ? [definition.capability] : definition.capabilities;
  if (!Array.isArray(caps) || !caps.length || caps.some((c) => !c || c.switchChannels)) return 'off';
  if (caps.every((c) => c.type === 'WheelSlot')) {
    const wheel = name + ' ' + label(caps[0].wheel, '');
    return /gobo/i.test(wheel) ? 'gobo' : /colou?r/i.test(wheel) ? 'wheel' : 'off';
  }
  if (caps.length !== 1) return 'off';
  const cap = caps[0];
  switch (cap.type) {
    case 'Intensity':
      return 'dimmer';
    case 'Pan':
      return 'pan';
    case 'Tilt':
      return 'tilt';
    case 'Zoom':
      return 'zoom';
    case 'Focus':
      return 'focus';
    case 'ColorIntensity':
      return cap.color && ['Red', 'Green', 'Blue', 'White', 'Cyan', 'Magenta', 'Yellow'].includes(cap.color)
        ? (cap.color.toLowerCase() as ChannelRole)
        : 'off';
    default:
      return 'off';
  }
}

function oflTable(channels: Record<string, Definition> = {}) {
  const table = new Map<string, Slot>();
  if (typeof channels !== 'object' || !channels || Array.isArray(channels))
    throw Error('Invalid OFL channel list.');
  for (const [key, def] of Object.entries(channels)) {
    const name = label(def?.name, key);
    const role = oflRole(name, def ?? {});
    const unavailable = oflIssue(key, name, def ?? {});
    const cap = def?.capability ?? def?.capabilities?.[0];
    const angle = (v: unknown) => (typeof v === 'string' && v.endsWith('deg') ? Number(v.slice(0, -3)) : NaN);
    const travel = Math.abs(angle(cap?.angleEnd) - angle(cap?.angleStart));
    if (table.has(key)) throw Error('Ambiguous channel alias.');
    const lo = angle(cap?.angleStart), hi = angle(cap?.angleEnd);
    const beamDegrees: Slot['beamDegrees'] = role === 'zoom' && lo >= 2 && lo < hi && hi <= 60
      ? [lo, hi] : undefined;
    table.set(key, { name: label(name, 'Reserved'), role, travel, unavailable, beamDegrees });
    def?.fineChannelAliases?.forEach((alias, i) => {
      if (table.has(alias)) throw Error('Ambiguous fine channel alias.');
      table.set(alias, { name: label(alias, 'Fine'), role: i === 0 ? fineRole(role) : 'off', fineOf: key, unavailable });
    });
  }
  return table;
}

function pixelOrder(matrix: Matrix, order: MatrixInsert['repeatFor'], lookupOnly = false): string[] {
  if (Array.isArray(order)) {
    if (
      !validCount(order.length) ||
      order.some((k) => typeof k !== 'string' || !k.length) ||
      new Set(order).size !== order.length
    )
      throw Error('Check the pixel order.');
    return order;
  }
  if (order === 'eachPixelGroup') return Object.keys(matrix.pixelGroups ?? {});
  const pixels: { key: string; position: number[] }[] = [];
  if (matrix.pixelKeys) {
    matrix.pixelKeys.forEach((layer, z) =>
      layer.forEach((row, y) =>
        row.forEach((key, x) => {
          if (key !== null) pixels.push({ key, position: [x, y, z] });
        }),
      ),
    );
  } else {
    const dims = matrix.pixelCount;
    if (
      !Array.isArray(dims) ||
      dims.length !== 3 ||
      !dims.every(validCount) ||
      dims[0] * dims[1] * dims[2] > 512
    )
      throw Error('Check the matrix dimensions.');
    for (let z = 1; z <= dims[2]; z++)
      for (let y = 1; y <= dims[1]; y++)
        for (let x = 1; x <= dims[0]; x++) {
          const position = [x, y, z];
          const axes = position.filter((_, i) => dims[i] > 1);
          const key = axes.length > 1 ? '(' + axes.join(', ') + ')' : String(axes[0] ?? 1);
          pixels.push({ key, position });
        }
  }
  if (!validCount(pixels.length) || pixels.some(p => typeof p.key !== 'string' || !p.key))
    throw Error('Check the matrix pixel keys.');
  // A repeated physical key is ambiguous for spatial order, but should not
  // hide modes that explicitly address independent named pixel groups.
  const names = new Set(pixels.map((p) => p.key));
  if (lookupOnly) return [...names];
  if (names.size !== pixels.length)
    throw Error('Check the matrix pixel keys.');
  if (order === 'eachPixelABC') pixels.sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
  else {
    if (!/^eachPixel(XYZ|XZY|YXZ|YZX|ZXY|ZYX)$/.test(order)) throw Error('Unsupported matrix order.');
    const axes = order
      .slice(-3)
      .split('')
      .reverse()
      .map((a) => 'XYZ'.indexOf(a));
    pixels.sort((a, b) => {
      for (const k of axes) if (a.position[k] !== b.position[k]) return a.position[k] - b.position[k];
      return 0;
    });
  }
  return pixels.map((p) => p.key);
}

export function importOfl(json: string, registryName?: string, skipped?: string[]): Personality[] {
  if (json.length > 8 * MiB) throw Error('The OFL JSON exceeds 8 MiB.');
  const fixture: Ofl = JSON.parse(json.replace(/^\uFEFF/, ''));
  if (!Array.isArray(fixture?.modes) || (!fixture.availableChannels && !fixture.templateChannels))
    throw Error('Choose one Open Fixture Library fixture JSON file.');
  checkOflClass(fixture);
  const manufacturer = label(
    registryName ?? (typeof fixture.manufacturer === 'string' ? fixture.manufacturer : fixture.manufacturer?.name),
    label(fixture.manufacturerKey, 'OFL'),
  );
  const available = oflTable(fixture.availableChannels);
  const templates = oflTable(fixture.templateChannels);
  // OFL also permits a mode to spell out individual resolved keys alongside
  // regular channels. Explicit available-channel overrides have precedence.
  const resolved = new Map<string, Slot>();
  if (templates.size && fixture.matrix) {
    const pixels = [
      ...pixelOrder(fixture.matrix, 'eachPixelXYZ', true),
      ...Object.keys(fixture.matrix.pixelGroups ?? {}),
    ];
    if (pixels.length * templates.size > 65536) throw Error('The OFL template table is too large.');
    for (const [template, spec] of templates) {
      if (!template.includes('$pixelKey')) continue;
      for (const pixel of pixels) {
        if (typeof pixel !== 'string' || !pixel.length || pixel.length > 128 || template.length > 256)
          throw Error('Check OFL template and pixel names.');
        const key = template.replaceAll('$pixelKey', () => pixel);
        const ch = available.get(key) ?? spec;
        resolved.set(key, {
          ...ch,
          name: label(
            ch.name.replaceAll('$pixelKey', () => pixel),
            'Reserved',
          ),
          pixel,
        });
      }
    }
  }
  return readModes(fixture.modes, (mode) => {
    if (!Array.isArray(mode?.channels) || !validCount(mode.channels.length))
      throw Error('Invalid OFL mode length.');
    const slots: Slot[] = [];
    const add = (key: string | null, pixel?: string) => {
      if (slots.length >= 512) throw Error('This mode exceeds 512 slots.');
      if (key === null) return slots.push(blank());
      if (typeof key !== 'string') throw Error('Invalid channel key.');
      const fullKey = pixel ? key.replaceAll('$pixelKey', () => pixel) : key;
      const spec = resolved.get(fullKey) ?? available.get(fullKey) ?? (pixel ? templates.get(key) : undefined);
      if (!spec) throw Error('Unresolved OFL channel. Review switched or virtual mappings.');
      if (spec.unavailable) throw Error(spec.unavailable);
      const name = pixel ? spec.name.replaceAll('$pixelKey', () => pixel) : spec.name;
      const cell = pixel || spec.pixel;
      slots.push({
        ...spec,
        name: label(name, 'Reserved'),
        pixel: cell,
        sourceKey: fullKey,
        fineOf: cell ? spec.fineOf?.replaceAll('$pixelKey', () => cell) : spec.fineOf,
      });
    };
    for (const key of mode.channels) {
      if (key === null || typeof key === 'string') {
        add(key as string | null);
        continue;
      }
      if (
        !key ||
        key.insert !== 'matrixChannels' ||
        !Array.isArray(key.templateChannels) ||
        !validCount(key.templateChannels.length)
      )
        throw Error('Unknown matrix insert.');
      const pixels = pixelOrder(fixture.matrix ?? {}, key.repeatFor);
      if (!validCount(pixels.length) || pixels.length * key.templateChannels.length + slots.length > 512)
        throw Error('The matrix mode must fit in 1–512 slots.');
      if (key.channelOrder === 'perPixel') {
        for (const pixel of pixels) for (const ch of key.templateChannels) add(ch, pixel);
      } else if (key.channelOrder === 'perChannel') {
        for (const ch of key.templateChannels) for (const pixel of pixels) add(ch, pixel);
      } else throw Error('Unknown matrix channel order.');
    }
    // Determine resolution from the selected mode. Aliases in the library
    // alone do not mean this mode actually carries a second byte.
    const fineZoom = slots.find(s => s.role === 'zoomFine');
    const zoom = slots.find(s => s.role === 'zoom');
    if (fineZoom && (!zoom || fineZoom.fineOf !== zoom.sourceKey))
      throw Error('Zoom fine byte has no matching coarse channel.');
    if (zoom?.beamDegrees) zoom.range = [0, fineZoom ? 65535 : 255, ...zoom.beamDegrees];
    return draft(manufacturer, label(fixture.name, 'OFL fixture'), label(mode.name, 'DMX mode'), slots);
  }, skipped);
}
