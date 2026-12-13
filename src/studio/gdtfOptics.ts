import type { Element } from '@xmldom/xmldom';
import type { Channel } from './personalities';

type Optic = Pick<Channel, 'role' | 'value' | 'range'>;
const attr = (el: Element, key: string) => el.getAttribute(key)?.trim() ?? '';
const name = (el: Element) => attr(el, 'Name');
const attribute = (el: Element) => attr(el, 'Attribute');
const children = (el: Element, tag: string) => Array.from(el.children).filter((n) => n.localName === tag);

// Treat missing, differently encoded or malformed values as ambiguous. A single
// wrong byte on a multifunction channel can invoke a pulse instead of static light.
function byte(el: Element, field = 'DMXFrom') {
  const match = /^(\d{1,3})\/1$/.exec(attr(el, field));
  return match && Number(match[1]) <= 255 ? Number(match[1]) : NaN;
}
function unit(el: Element, field: string) {
  const text = attr(el, field);
  return /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(text) ? Number(text) : NaN;
}
function ordered(nodes: Element[], first: number, last: number) {
  let prev = first - 1;
  for (const el of nodes) {
    const n = byte(el);
    if (!(n > prev && n <= last)) return false;
    prev = n;
  }
  return !nodes.length || byte(nodes[0]) === first;
}
const unverified = (f: Element) =>
  ['ModeMaster', 'ModeFrom', 'ModeTo', 'DMXProfile', 'Wheel', 'Filter', 'Emitter'].some((k) => attr(f, k));

// A wheel index, sub-channel curve or device-specific extension makes the
// apparent scalar range insufficient to determine what a given byte will do.
function staticSets(fn: Element, last: number) {
  const sets = Array.from(fn.children);
  if (
    !ordered(sets, byte(fn), last) ||
    sets.some(
      (s) =>
        s.localName !== 'ChannelSet' ||
        s.children.length ||
        !/^(?:0)?$/.test(attr(s, 'WheelSlotIndex')) ||
        unverified(s),
    )
  )
    return;
  return sets;
}

function staticShutter(fn: Element, last: number, value: number, state: 0 | 1) {
  if (
    attribute(fn) !== 'Shutter1' ||
    value < byte(fn) ||
    value > last ||
    !/^(?:shutter(?: (?:open|closed?))?|open\/closed|open|closed?)(?: \d+)?$/i.test(name(fn))
  )
    return false;
  const sets = staticSets(fn, last);
  if (!sets) return false;
  const set = sets.findLast((s) => byte(s) <= value);
  const label = (set && name(set)) || name(fn);
  const expected = state
    ? /^(?:(?:shutter )?open(?: \d+)?|led turn on)$/i
    : /^(?:(?:shutter )?closed?|led (?:turn|trun) off)$/i;
  if (!expected.test(label)) return false;
  const a = unit(fn, 'PhysicalFrom'),
    b = unit(fn, 'PhysicalTo');
  if (!Number.isFinite(a) || !Number.isFinite(b) || (a !== state && b !== state)) return false;
  const physical = set && (set.hasAttribute('PhysicalFrom') || set.hasAttribute('PhysicalTo')) ? set : fn;
  return unit(physical, 'PhysicalFrom') === state && unit(physical, 'PhysicalTo') === state;
}

function verified(node: Element, logical: Element, key: string): Optic | undefined {
  const functions = children(logical, 'ChannelFunction');
  if (!functions.length || !ordered(functions, 0, 255) || functions.some(unverified)) return;
  const kind = attribute(logical);
  const initial = attr(node, 'InitialFunction');
  const selected = functions.filter((fn) => name(fn) && initial === key + '.' + kind + '.' + name(fn));
  if (selected.length !== 1 || attribute(selected[0]) !== kind) return;
  const fn = selected[0];
  function last(f: Element) {
    const next = functions[functions.indexOf(f) + 1];
    return next ? byte(next) - 1 : 255;
  }
  const value = byte(fn, 'Default');
  if (!Number.isFinite(value) || (node.hasAttribute('Default') && byte(node, 'Default') !== value)) return;

  // Only the explicit open default is available, never an interpolated value
  // across adjacent strobe, random or pulse functions.
  if (kind === 'Shutter1') {
    if (
      value > 0 &&
      staticShutter(functions[0], last(functions[0]), 0, 0) &&
      staticShutter(fn, last(fn), value, 1)
    )
      return { role: 'shutterOpen', value };
    return;
  }

  // Keep zero in the continuous segment. Reaching blackout can never cross an
  // effect range. Exclude channel sets with their own curves or step commands.
  const iris = kind === 'Iris';
  const end = last(fn);
  if (fn !== functions[0] || end < 1 || !(iris ? /^iris(?: \d+)?$/i : /^frost(?: \d+)?$/i).test(name(fn)))
    return;
  const from = unit(fn, 'PhysicalFrom'),
    to = unit(fn, 'PhysicalTo');
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) return;
  const neutral = iris ? 1 : 0;
  if (!((value === 0 && from === neutral) || (value === end && to === neutral))) return;
  const sets = staticSets(fn, end);
  if (!sets || attr(logical, 'Snap') === 'Yes') return;
  for (const s of sets) {
    const label = name(s);
    if (
      s.hasAttribute('PhysicalFrom') ||
      s.hasAttribute('PhysicalTo') ||
      !/^(?:open|closed?|min|max|full|\d{1,3}%)?$/i.test(label)
    )
      return;
    if (/^open$/i.test(label) && byte(s) !== value) return;
    if (/^closed?$/i.test(label) && (!iris || byte(s) !== end - value)) return;
    if (/^(full|max)$/i.test(label) && byte(s) !== (from > to ? 0 : end)) return;
    if (/^min$/i.test(label) && byte(s) !== (from > to ? end : 0)) return;
    if (label.endsWith('%')) {
      const percent = Number(label.slice(0, -1));
      if (percent > 100 || Math.abs((percent * end) / 100 - byte(s)) > 1) return;
    }
  }
  return { role: iris ? 'iris' : 'frost', range: [0, end, from, to] };
}

/** Read the units once for all modes. The physical range 0–1 is not a
 * normalized amount when it actually denotes angles, frequencies or times. */
export function incompatibleOptics(fixture: Element) {
  const blocked = new Set<string>();
  for (const defs of children(fixture, 'AttributeDefinitions'))
    for (const list of children(defs, 'Attributes'))
      for (const a of children(list, 'Attribute'))
        if ((attr(a, 'PhysicalUnit') || 'None') !== 'None') blocked.add(name(a));
  return blocked;
}

/** Draft only independent one-byte master optics. A channel governing another
 * function is conditional too, even when its own ModeMaster field is empty. */
export function gdtfOptics(mode: Element, channels: Element[], incompatible: ReadonlySet<string>) {
  const result = new Map<Element, Optic>();
  const linked = new Set<string>();
  const candidates = new Map<string, Element | undefined>();
  const block = (target: string) => linked.add(target.split('.', 1)[0]);
  for (const r of children(mode, 'Relations').flatMap((group) => children(group, 'Relation'))) {
    block(attr(r, 'Master'));
    block(attr(r, 'Follower'));
  }
  for (const channel of channels) {
    const logical = children(channel, 'LogicalChannel');
    for (const l of logical) {
      for (const f of children(l, 'ChannelFunction')) {
        const master = attr(f, 'ModeMaster');
        if (master) block(master);
      }
      const kind = attribute(l);
      if (kind === 'Iris' || kind === 'Frost1' || kind === 'Shutter1')
        candidates.set(kind, logical.length === 1 && !candidates.has(kind) ? channel : undefined);
    }
  }
  for (const [kind, node] of candidates) {
    if (!node || incompatible.has(kind) || !/^\d+$/.test(attr(node, 'Offset'))) continue;
    const geom = attr(node, 'Geometry');
    const key = geom + '_' + kind;
    const logical = children(node, 'LogicalChannel')[0];
    if (!geom || geom.includes('.') || linked.has(key) || !/^(?:None)?$/.test(attr(logical, 'Master')))
      continue;
    const draft = verified(node, logical, key);
    if (draft) result.set(node, draft);
  }
  return result;
}
