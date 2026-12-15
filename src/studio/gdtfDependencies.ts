import type { Element } from '@xmldom/xmldom';
import type { ChannelRole } from './personalities';
import type { BreakDraft } from './gdtfGeometry';

const attr = (e: Element, key: string) => e.getAttribute(key)?.trim() ?? '';
const children = (e: Element, tag: string) =>
  Array.from(e.children).filter((child) => child.localName === tag);
const virtual = (ch: Element) => ['', 'None'].includes(attr(ch, 'Offset'));
const zero = (s: string) => /^0+(?:\/[1-4]s?)?$/.test(s || '0');
const key = (ch: Element) =>
  attr(ch, 'Geometry') + '_' + (children(ch, 'LogicalChannel')[0]?.getAttribute('Attribute')?.trim() ?? '');
const color = /^ColorAdd_[RGBW]$/;

// Listing 1 in the GDTF spec annotates the virtual dimmer's two end
// positions. These are labels on individual samples. Other physical ranges
// could remap the response and cannot be handled as a direct multiplication.
function linearSets(fn: Element, dimmer: boolean) {
  const sets = Array.from(fn.children);
  if (sets.some((s) => s.localName !== 'ChannelSet' || s.children.length)) return false;
  if (sets.every((s) => !s.hasAttribute('PhysicalFrom') && !s.hasAttribute('PhysicalTo'))) return true;
  return dimmer && sets.length === 3 && sets.every((s, i) =>
    attr(s, 'DMXFrom') === ['0/1', '1/1', '255/1'][i] &&
    (!s.hasAttribute('PhysicalFrom') || attr(s, 'PhysicalFrom') === (i === 2 ? '1' : '0')) &&
    (!s.hasAttribute('PhysicalTo') || attr(s, 'PhysicalTo') === (i === 0 ? '0' : '1')) &&
    (i !== 0 || s.hasAttribute('PhysicalTo')) && (i !== 2 || s.hasAttribute('PhysicalFrom')),
  );
}

// https://github.com/mvrdevelopment/spec/blob/main/gdtf-spec.md#relation
// GDTF §Relation example: a virtual dimmer multiplies every physical RGB
// emitter. Studio already sends premultiplied samples when no physical
// dimmer exists. Require a complete, bijective mapping for each instance.
function directRgb(channels: Element[], relations: Element[]) {
  if (channels.length < 4 || channels.length > 5 || relations.length !== channels.length - 1) return false;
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
      // Table 60 derives the name from the attribute and function number.
      name = fn.hasAttribute('Name') ? attr(fn, 'Name') : attribute + ' 1';
    if (
      !name ||
      name.includes('.') ||
      attr(fn, 'Attribute') !== attribute ||
      !zero(attr(fn, 'DMXFrom')) ||
      Number(attr(fn, 'PhysicalFrom') || 0) !== 0 ||
      Number(attr(fn, 'PhysicalTo') || 1) !== 1 ||
      ['ModeMaster', 'ModeFrom', 'ModeTo', 'DMXProfile', 'Wheel', 'Filter'].some((k) => attr(fn, k)) ||
      !linearSets(fn, attribute === 'Dimmer')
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
  if (!dimmer || !['ColorAdd_R', 'ColorAdd_G', 'ColorAdd_B'].every(k => expected.has(k))) return false;
  const unlinked = new Set(expected.values());
  return relations.every(
    (r) =>
      attr(r, 'Master') === master &&
      attr(r, 'Type') === 'Multiply' &&
      !attr(r, 'Slave') &&
      unlinked.delete(attr(r, 'Follower')),
  );
}

// Keep independent position and optics channels alongside a virtual RGB(W)
// group. Every intensity and additive declaration must belong to exactly one
// group. A physical dimmer, incomplete link or cross-geometry follower cannot
// use this shortcut. A repeated geometry uses the same complete group per copy.
function virtualMixes(channels: Element[], relations: Element[]) {
  const groups = new Map<string, { emitters: Element[]; links: Element[] }>();
  for (const ch of channels) {
    if (!children(ch, 'LogicalChannel').some(l =>
      [l, ...children(l, 'ChannelFunction')].some(el => /^(?:Dimmer$|ColorAdd_|ColorRGB_|ColorSub_)/.test(attr(el,'Attribute')))))
      continue;
    const master = attr(ch, 'Geometry') + '_Dimmer';
    if (!groups.has(master)) groups.set(master, { emitters: [], links: [] });
    groups.get(master)!.emitters.push(ch);
  }
  for (const r of relations) {
    const group = groups.get(attr(r, 'Master'));
    if (!group) return;
    group.links.push(r);
  }
  if (groups.size && [...groups.values()].every(({ emitters, links }) => directRgb(emitters, links)))
    return groups;
}

/** Resolve relations before splitting a mode. A virtual dimmer belongs to
 * each physical instance of its geometry. It occupies no address. Every
 * instance on every break must have its own complete set of color channels. */
export function splitDependencies(mode: Element, parts: BreakDraft[]) {
  const lists = children(mode, 'Relations');
  const links = lists.flatMap((l) => Array.from(l.children));
  const masters = new Set<Element>();
  if (!links.length) return masters;
  const error = Error('Split linked channels require a complete virtual dimmer Multiply group per cell and DMX break.');
  if (lists.length !== 1 || links.some((l) => l.localName !== 'Relation')) throw error;
  const channels = children(children(mode, 'DMXChannels')[0], 'DMXChannel');
  const groups = virtualMixes(channels, links);
  if (!groups) throw error;
  const members = parts.map((p) => new Set(p.channels));
  const omitted = parts.map(() => new Set<Element>());
  for (const { emitters } of groups.values()) {
    const master = emitters.find(virtual)!;
    masters.add(master);
    const colors = emitters.filter((ch) => !virtual(ch));
    for (const [i, part] of parts.entries()) {
      const inside = colors.filter((c) => members[i].has(c));
      if (!inside.length) {
        // A virtual channel without an explicit break defaults to 1 during
        // geometry expansion. Only its actual cells own that declaration.
        if (members[i].has(master)) {
          if (master.hasAttribute('DMXBreak')) throw error;
          omitted[i].add(master);
        }
        continue;
      }
      if (inside.length !== colors.length) throw error;
      const expected = part.instances.get(colors[0]);
      for (const c of colors.slice(1)) {
        const refs = part.instances.get(c);
        if (refs?.length !== expected?.length || refs?.some((ref, j) => ref.key !== expected![j].key))
          throw error;
      }
      if (!members[i].has(master)) part.channels.push(master);
    }
  }
  parts.forEach((p, i) => {
    if (omitted[i].size) p.channels = p.channels.filter((ch) => !omitted[i].has(ch));
  });
  return masters;
}

export function checkDependencies(mode: Element, channels: Element[], mapped: Map<Element, ChannelRole>) {
  const relations = children(mode, 'Relations').flatMap((r) => children(r, 'Relation'));
  const active = new Set<string>();
  const physical = new Set(channels.filter((ch) => !virtual(ch)).map(key));
  for (const [node, role] of mapped) if (role !== 'off') active.add(key(node));
  const channel = (ref: string) => ref.split('.', 1)[0];
  if (relations.length && !virtualMixes(channels, relations)) {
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
          '. Only a complete virtual dimmer Multiply group for RGB or RGBW can drive mapped outputs.',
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
