import type { Element } from '@xmldom/xmldom';
import { bladeNames, type Framing } from './framing';
import type { Channel, ChannelRole, Personality } from './personalities';

export const cuts = ['blade1', 'blade2', 'blade3', 'blade4'] as const;
export const angles = ['blade1Rot', 'blade2Rot', 'blade3Rot', 'blade4Rot'] as const;
export const frameRoles = [...cuts, ...angles, 'shaperRot'] as const;
export type FrameRole = (typeof frameRoles)[number];
type Range = NonNullable<Channel['range']>;
export function isFrameRole(role: ChannelRole): role is FrameRole {
  return role.startsWith('blade') || role === 'shaperRot';
}

export function validFrameRange(role: FrameRole, range: Channel['range']) {
  if (!Array.isArray(range) || range.length !== 4 || range[0] !== 0 || range[1] !== 255) return false;
  const [, , a, b] = range;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  if (!role.endsWith('Rot')) return a >= -1 && a <= 0 && b >= 1 && b <= 2;
  return a === -b && a !== 0 && Math.abs(a) <= (role === 'shaperRot' ? 90 : 30);
}

/** A full curtain uses the actual end stops. Intermediate cuts are measured
 * relative to the projected aperture, allowing extra travel beyond its edges. */
export function frameByte(role: FrameRole, range: Range, f?: Framing) {
  const [, , from, to] = range;
  const angle = role.endsWith('Rot');
  if (!f) return angle ? 128 : 0;
  const index = frameRoles.indexOf(role);
  const value = role === 'shaperRot' ? f.rotation : angle ? f.angles[index - 4] : f.cuts[index];
  if (!Number.isFinite(value)) throw Error('Invalid framing target.');
  if (!angle && (value <= 0 || value >= 1)) return value <= 0 ? 0 : 255;
  // Decimal overtravel such as −0.1..1.1 puts 0.5 one floating-point
  // step below 127.5. Keep the documented midpoint at 128.
  return Math.round(255 * Math.max(0, Math.min(1, (value - from) / (to - from))) + 1e-10);
}
export function framePosition(role: FrameRole, range: Range, byte: number) {
  const [, , from, to] = range;
  const position = from + ((to - from) * byte) / 255;
  if (role.endsWith('Rot')) return byte === 127 || byte === 128 ? 0 : position;
  return Math.max(0, Math.min(1, position));
}

const attr = (n: Element, k: string) => n.getAttribute(k)?.trim() ?? '';
const children = (n: Element, tag: string) => Array.from(n.children).filter((c) => c.localName === tag);
const dependent = (n: Element) =>
  ['ModeMaster', 'ModeFrom', 'ModeTo', 'DMXProfile', 'Wheel', 'Filter', 'Emitter'].some((k) => attr(n, k));

/** Qualify the full physical segment. A label alone cannot distinguish
 * continuous movement from a command, spin range, macro or indexed stop. */
function standardChannel(node: Element, attribute: string, from: number, to: number) {
  const angle = attribute.endsWith('Rot');
  const home = angle ? '128/1' : '0/1';
  if (
    node.children.length !== 1 ||
    attr(node, 'Geometry') !== 'Head' ||
    dependent(node) ||
    attr(node, 'InitialFunction') !== 'Head_' + attribute + '.' + attribute + '.' + attribute ||
    (node.hasAttribute('Default') && attr(node, 'Default') !== home)
  )
    return false;
  const logical = node.children[0];
  if (
    logical.localName !== 'LogicalChannel' ||
    logical.children.length !== 1 ||
    attr(logical, 'Attribute') !== attribute ||
    dependent(logical) ||
    !/^(None)?$/.test(attr(logical, 'Master')) ||
    !/^(No)?$/.test(attr(logical, 'Snap'))
  )
    return false;
  const fn = logical.children[0];
  if (
    fn.localName !== 'ChannelFunction' ||
    attr(fn, 'Name') !== attribute ||
    attr(fn, 'Attribute') !== attribute ||
    attr(fn, 'DMXFrom') !== '0/1' ||
    attr(fn, 'Default') !== home ||
    dependent(fn)
  )
    return false;
  for (const [key, expected] of [
    ['PhysicalFrom', from],
    ['PhysicalTo', to],
  ] as const) {
    const text = attr(fn, key);
    if (!/^-?\d+(?:\.\d+)?$/.test(text) || Number(text) !== expected) return false;
  }
  const labels = angle ? ['CCW Max', '', 'Parallel', '', 'CW Max'] : ['Min', '', 'Med', '', 'Max'];
  const bytes = ['0/1', '1/1', '128/1', '129/1', '255/1'];
  return (
    fn.children.length === labels.length &&
    Array.from(fn.children).every(
      (s, i) =>
        s.localName === 'ChannelSet' &&
        !s.children.length &&
        !dependent(s) &&
        !s.hasAttribute('PhysicalFrom') &&
        !s.hasAttribute('PhysicalTo') &&
        /^(0)?$/.test(attr(s, 'WheelSlotIndex')) &&
        attr(s, 'Name') === labels[i] &&
        attr(s, 'DMXFrom') === bytes[i],
    )
  );
}

function projected(i: number): Channel {
  const blade = i >> 1;
  const rotation = i === 8,
    angle = !!(i % 2) || rotation;
  const max = rotation ? 83 : 30;
  return {
    name: rotation
      ? 'Frame rotation'
      : 'Blade ' + (blade + 1) + (angle ? ' angle' : '') + ' · ' + bladeNames[blade],
    role: rotation ? 'shaperRot' : angle ? angles[blade] : cuts[blade],
    range: angle ? [0, 255, -max, max] : [0, 255, -0.1, 1.1],
  };
}

const maker = 'Martin Professional',
  product = 'MAC Ultra Performance';
// Check the documented wire order again after profile edits, show or CSV load.
export function checkFrameLayout(mode: Personality) {
  if (mode.manufacturer !== maker || mode.name !== product) return;
  if (mode.mode !== 'Basic' || mode.channels.length !== 48)
    throw Error('Check the MAC Ultra Performance Basic 48-channel framing mode.');
  for (let i = 0; i < 9; i++) {
    const expected = projected(i),
      actual = mode.channels[28 + i];
    if (expected.role !== actual.role || !expected.range!.every((v, j) => actual.range?.[j] === v))
      throw Error('Check the MAC Ultra Performance framing assignment at slot ' + (29 + i) + '.');
  }
}

/** Martin MAC Ultra Performance, manual rev. H, pp. 10, 22, 29–30, Basic mode.
 * https://adn.harmanpro.com/site_elements/resources/26375_1772527739/MAC%20Ultra%20Performance%20-%20User%2C%20Safety%20and%20Installation%20Manual_H_original.pdf#page=29
 * This GDTF revision numbers blades 3,4,1,2 in channel order. The manufacturer's
 * projected order is top/right/bottom/left with angles increasing clockwise.
 * Do not generalize that correction to other files, modes or blade geometries.
 */
export function gdtfFrame(
  fixture: Element,
  mode: Element,
  channels: Element[],
  incompatible: ReadonlySet<string>,
) {
  if (
    attr(fixture, 'Manufacturer') !== maker ||
    attr(fixture, 'Name') !== product ||
    attr(fixture, 'FixtureTypeID').toUpperCase() !== 'EB46F8DF-374F-4A1A-9C80-C1FA8C3F61A0' ||
    fixture.ownerDocument?.documentElement?.getAttribute('DataVersion') !== '1.2' ||
    attr(mode, 'Name') !== 'Basic' ||
    attr(mode, 'Geometry') !== 'Base'
  )
    return;
  const revisions = children(fixture, 'Revisions').flatMap((n) => children(n, 'Revision'));
  if (revisions.length !== 1 || attr(revisions[0], 'Date') !== '2023-03-16T20:42:33') return;
  if (children(mode, 'Relations').some((r) => r.children.length)) return;
  const slots = new Map<string, Element>();
  let width = 0;
  for (const node of channels) {
    const offset = attr(node, 'Offset');
    if (!/^\d+(?:,\d+)?$/.test(offset) || slots.has(offset)) return;
    const addresses = offset.split(',').map(Number);
    if (addresses.some((n) => n < 1 || n > 48)) return;
    width += addresses.length;
    slots.set(offset, node);
    for (const logical of children(node, 'LogicalChannel')) {
      if (
        /^(Blade|Shaper)/.test(attr(logical, 'Attribute')) &&
        !(Number(offset) >= 29 && Number(offset) <= 37)
      )
        return;
      for (const fn of children(logical, 'ChannelFunction'))
        if (/^Head_(?:Blade|Shaper)/.test(attr(fn, 'ModeMaster'))) return;
    }
  }
  if (width !== 48) return;
  for (const [address, kind] of [
    ['1', 'Shutter1'],
    ['2,3', 'Dimmer'],
    ['27,28', 'Focus1'],
    ['38,39', 'Pan'],
    ['40,41', 'Tilt'],
    ['42', 'Control1'],
    ['48', 'EffectsSync'],
  ]) {
    const n = slots.get(address);
    if (!n || n.children[0]?.getAttribute('Attribute') !== kind) return;
  }
  const result = new Map<Element, Channel>();
  for (let i = 0; i < 9; i++) {
    const node = slots.get(String(29 + i));
    const blade = i >> 1;
    const rotation = i === 8;
    const angle = !!(i % 2) || rotation;
    const id = rotation ? 'ShaperRot' : 'Blade' + [3, 4, 1, 2][blade] + (angle ? 'Rot' : 'A');
    const max = rotation ? 83 : 30;
    if (!node || incompatible.has(id) || !standardChannel(node, id, angle ? max : -0.1, angle ? -max : 1.1))
      return;
    result.set(node, projected(i));
  }
  return result;
}
