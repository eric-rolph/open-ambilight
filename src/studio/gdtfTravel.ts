import type { Element } from '@xmldom/xmldom';
import type { Channel } from './personalities';

const attr = (el: Element, key: string) => el.getAttribute(key)?.trim() ?? '';
const children = (el: Element, tag: string) => Array.from(el.children).filter((n) => n.localName === tag);
const linked = (el: Element) =>
  ['ModeMaster', 'ModeFrom', 'ModeTo', 'DMXProfile', 'Wheel', 'Filter', 'Emitter'].some((key) => attr(el, key));

// The same bounds as Studio's fixture and layer beam angles. OFL only
// accepts increasing travel, GDTF can carry either direction explicitly.
export function validBeamTravel(a: number, b: number) {
  return Math.min(a, b) >= 0.5 && Math.max(a, b) <= 60 && a !== b;
}

/** Resolve an independent, centered motor or beam angle in wire order.
 * A descending pair is useful only when both the mapping and units are known.
 * Some desk exports declare PhysicalUnit="None" even for pan/tilt/zoom. */
export function gdtfTravel(fixture: Element, mode: Element) {
  const units = new Map<string, string>();
  for (const defs of children(fixture, 'AttributeDefinitions'))
    for (const list of children(defs, 'Attributes'))
      for (const a of children(list, 'Attribute')) {
        const name = attr(a, 'Name');
        units.set(name, units.has(name) ? 'duplicate' : attr(a, 'PhysicalUnit'));
      }
  const conditional = new Set<string>();
  const block = (key: string) => conditional.add(key.split('.', 1)[0]);
  for (const group of children(mode, 'Relations'))
    for (const relation of children(group, 'Relation')) {
      block(attr(relation, 'Master'));
      block(attr(relation, 'Follower'));
    }
  for (const group of children(mode, 'DMXChannels'))
    for (const channel of children(group, 'DMXChannel'))
      for (const logical of children(channel, 'LogicalChannel'))
        for (const fn of children(logical, 'ChannelFunction')) block(attr(fn, 'ModeMaster'));

  return (channel: Element, logical: Element[]): Channel['range'] => {
    if (logical.length !== 1) return;
    const l = logical[0], attribute = attr(l, 'Attribute');
    if (!['Pan', 'Tilt', 'Zoom'].includes(attribute) ||
        !['Angle', 'None'].includes(units.get(attribute) ?? '') ||
        !['', 'No'].includes(attr(l, 'Snap')) || !['', 'None'].includes(attr(l, 'Master'))) return;
    const functions = children(l, 'ChannelFunction');
    if (functions.length !== 1) return;
    const fn = functions[0], geometry = attr(channel, 'Geometry'), key = geometry + '_' + attribute;
    if (!geometry || geometry.includes('.') || !attr(fn, 'Name') || attr(fn, 'Attribute') !== attribute ||
        attr(channel, 'InitialFunction') !== key + '.' + attribute + '.' + attr(fn, 'Name') ||
        linked(fn) || conditional.has(key)) return;
    const width = attr(channel, 'Offset').split(',').length;
    if (width > 2 || attr(fn, 'DMXFrom') !== '0/' + width) return;
    const max = width === 1 ? 255 : 65535;
    let prev = -1;
    for (const set of Array.from(fn.children)) {
      const match = /^(\d{1,5})\/([12])$/.exec(attr(set, 'DMXFrom'));
      // Vision exports can mark one center label with INT_MIN for an unset
      // wheel slot. GDTF only assigns slot meaning on a linked wheel. Limit
      // this exception to the center byte pair of an unlinked angular motor.
      const slot = attr(set, 'WheelSlotIndex');
      const centerLabel = slot === '-2147483648' && attribute !== 'Zoom' && units.get(attribute) === 'Angle' &&
        width === 2 && attr(set, 'DMXFrom') === '32768/2' && fn.children.length === 3 && prev === 0 &&
        attr(fn.children[2], 'DMXFrom') === '32769/2';
      if (set.localName !== 'ChannelSet' || set.children.length || linked(set) ||
          set.hasAttribute('PhysicalFrom') || set.hasAttribute('PhysicalTo') ||
          (slot && slot !== '0' && !centerLabel) || !match || Number(match[2]) !== width ||
          Number(match[1]) <= prev || Number(match[1]) > max || (prev === -1 && Number(match[1]) !== 0)) return;
      prev = Number(match[1]);
    }
    const endpoints = [attr(fn, 'PhysicalFrom'), attr(fn, 'PhysicalTo')];
    if (!endpoints.every((v) => /^-?\d+(?:\.\d+)?$/.test(v))) return;
    const [from, to] = endpoints.map(Number);
    if (attribute === 'Zoom') {
      if (!validBeamTravel(from, to))
        throw Error('Invalid GDTF Zoom endpoints. Require distinct beam angles from 0.5° to 60°.');
    } else if (from !== -to || Math.abs(from) < 0.5 || Math.abs(from) > 1080)
      throw Error('Reversed or invalid GDTF ' + attribute + ' endpoints. Require centered travel from 1° to 2160°.');
    return [0, max, from, to];
  };
}

/** Validation is repeated on saved JSON, independent of the original XML. */
export function validMotorRange(ch: Channel, span: number, fine: boolean) {
  const v = ch.range;
  if (!Array.isArray(v) || v.length !== 4 || v[0] !== 0 || v[1] !== (fine ? 65535 : 255) ||
      !Number.isFinite(v[2]) || !Number.isFinite(v[3]) || v[2] === v[3]) return false;
  if (ch.role === 'zoom') return validBeamTravel(v[2], v[3]);
  return v[2] === -v[3] && Math.abs(v[2]) * 2 === span;
}

export function signedTravel(ch: Channel, span: number) {
  return ch.range ? ch.range[3] - ch.range[2] : span;
}
