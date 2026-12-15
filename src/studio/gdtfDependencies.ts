import type { Element } from '@xmldom/xmldom';
import type { ChannelRole } from './personalities';

const attr = (e: Element, key: string) => e.getAttribute(key)?.trim() ?? '';
const children = (e: Element, tag: string) =>
  Array.from(e.children).filter((child) => child.localName === tag);
const virtual = (ch: Element) => ['', 'None'].includes(attr(ch, 'Offset'));
const zero = (s: string) => /^0+(?:\/[1-4]s?)?$/.test(s || '0');
const key = (ch: Element) =>
  attr(ch, 'Geometry') + '_' + (children(ch, 'LogicalChannel')[0]?.getAttribute('Attribute')?.trim() ?? '');
const color = /^ColorAdd_[RGB]$/;

// https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md#relation
// GDTF §Relation example: a virtual dimmer multiplies every physical RGB
// emitter. Studio already sends premultiplied samples when no physical
// dimmer exists. Require a complete, bijective mapping for each instance.
function directRgb(channels: Element[], relations: Element[]) {
  if (channels.length !== 4 || relations.length !== 3) return false;
  const geometry = attr(channels[0], 'Geometry');
  if (!geometry || geometry.includes('.')) return false;
  const master = geometry + '_Dimmer';
  const expected = new Map<string, string>();
  let dimmer = false;
  for (const ch of channels) {
    const logical = children(ch, 'LogicalChannel');
    if (logical.length !== 1 || attr(ch, 'Geometry') !== geometry) return false;
    const attribute = attr(logical[0], 'Attribute');
    const functions = children(logical[0], 'ChannelFunction');
    if (functions.length !== 1) return false;
    const fn = functions[0],
      name = attr(fn, 'Name');
    if (
      !name ||
      name.includes('.') ||
      attr(fn, 'Attribute') !== attribute ||
      !zero(attr(fn, 'DMXFrom')) ||
      Number(attr(fn, 'PhysicalFrom') || 0) !== 0 ||
      Number(attr(fn, 'PhysicalTo') || 1) !== 1 ||
      ['ModeMaster', 'ModeFrom', 'ModeTo', 'DMXProfile', 'Wheel', 'Filter'].some((k) => attr(fn, k)) ||
      Array.from(fn.children).some(
        (s) => s.localName !== 'ChannelSet' || s.hasAttribute('PhysicalFrom') || s.hasAttribute('PhysicalTo'),
      )
    )
      return false;
    const path = key(ch) + '.' + attribute + '.' + name;
    if (attr(ch, 'InitialFunction') && attr(ch, 'InitialFunction') !== path) return false;
    if (attribute === 'Dimmer') {
      if (dimmer || !virtual(ch)) return false;
      dimmer = true;
    } else {
      if (!color.test(attribute) || expected.has(attribute) || !/^\d+(?:,\d+)?$/.test(attr(ch, 'Offset')))
        return false;
      expected.set(attribute, path);
    }
  }
  if (!dimmer || expected.size !== 3) return false;
  const unlinked = new Set(expected.values());
  return relations.every(
    (r) =>
      attr(r, 'Master') === master &&
      attr(r, 'Type') === 'Multiply' &&
      !attr(r, 'Slave') &&
      unlinked.delete(attr(r, 'Follower')),
  );
}

export function checkDependencies(mode: Element, channels: Element[], mapped: Map<Element, ChannelRole>) {
  const relations = children(mode, 'Relations').flatMap((r) => children(r, 'Relation'));
  const active = new Set<string>();
  const physical = new Set(channels.filter((ch) => !virtual(ch)).map(key));
  for (const [node, role] of mapped) if (role !== 'off') active.add(key(node));
  const channel = (ref: string) => ref.split('.', 1)[0];
  if (relations.length && !directRgb(channels, relations)) {
    for (const relation of relations) {
      const target = attr(relation, 'Follower') || attr(relation, 'Slave');
      // Existing optics with no mapped output are still useful for inspection.
      if (target && !active.has(channel(target)) && physical.has(channel(target))) continue;
      if (
        !target &&
        physical.has(channel(attr(relation, 'Master'))) &&
        !active.has(channel(attr(relation, 'Master'))) &&
        !attr(relation, 'Type')
      )
        continue;
      throw Error(
        'Unsupported GDTF Relation ' +
          (attr(relation, 'Type') || 'without type') +
          ' · ' +
          (target || 'missing follower').slice(0, 120) +
          '. Only a complete virtual dimmer Multiply group for RGB can drive mapped outputs.',
      );
    }
  }
  for (const ch of channels) {
    for (const l of children(ch, 'LogicalChannel')) {
      for (const fn of children(l, 'ChannelFunction')) {
        if (
          (fn.hasAttribute('ModeFrom') || fn.hasAttribute('ModeTo')) &&
          !attr(fn, 'ModeMaster') &&
          mapped.get(ch) !== 'off' &&
          !virtual(ch)
        )
          throw Error('GDTF ModeFrom or ModeTo requires a ModeMaster on ' + key(ch).slice(0, 120) + '.');
      }
    }
  }
}
