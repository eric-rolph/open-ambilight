import type { Element } from '@xmldom/xmldom';

const attr = (e: Element, key: string) => e.getAttribute(key)?.trim() ?? '';
const children = (e: Element, tag?: string) =>
  Array.from(e.children).filter((n) => !tag || n.localName === tag);

interface Instance {
  key: string;
  offsets: Map<number, number>;
  parent?: Instance;
}

export interface BreakDraft {
  number: number;
  channels: Element[];
  /** Concrete origin per referenced DMX channel, in document order. */
  instances: Map<Element, { base: number; key: string }[]>;
}

function breakNumber(raw: string) {
  if (!/^[1-9]\d?$/.test(raw) || Number(raw) > 32) throw Error('Use GDTF break numbers from 1 to 32.');
  return Number(raw);
}

// GDTF tables 48 and 49. A Break's offset is one-based. Address 1.006
// denotes slot 6 on the first universe, not a decimal fraction.
function reference(el: Element, name: string, parent?: Instance): Instance {
  if (!name || name.includes(' / ')) throw Error('Geometry references require distinct names.');
  const key = parent ? parent.key + ' / ' + name : name;
  if (key.length > 512) throw Error('Geometry reference path too long.');
  const offsets = new Map<number, number>();
  for (const part of children(el, 'Break')) {
    const n = breakNumber(part.hasAttribute('DMXBreak') ? attr(part, 'DMXBreak') : '1');
    const raw = part.hasAttribute('DMXOffset') ? attr(part, 'DMXOffset') : '1';
    const base = Number(/^(?:0*1\.)?(\d+)$/.exec(raw)?.[1]);
    if (!Number.isInteger(base) || base < 1 || base > 512 || offsets.has(n))
      throw Error('Invalid or duplicate referenced channel offset on break ' + n + '.');
    offsets.set(n, base - 1);
  }
  return { key, offsets, parent };
}

function resolve(instance: Instance, declared: string) {
  // Overwrite has no source number. Only an unambiguous instance may
  // supply it. Outer references must preserve that break at every level.
  if (declared === 'Overwrite' && instance.offsets.size !== 1)
    throw Error('Overwrite requires one unambiguous break at ' + instance.key + '.');
  const number = declared === 'Overwrite' ? instance.offsets.keys().next().value! : breakNumber(declared);
  let base = 0;
  for (let step: Instance | undefined = instance; step; step = step.parent) {
    const offset = step.offsets.get(number);
    if (offset === undefined)
      throw Error('Missing DMX break ' + number + ' at geometry reference ' + step.key + '.');
    base += offset;
    if (base >= 512) throw Error('Referenced offsets exceed one universe.');
  }
  return { number, base };
}

/** Expand once, before partitioning. One source channel may materialize on
 * many instances, each on a different break or at a different offset. */
export function resolveGdtfGeometry(geometries: Element[], mode: Element) {
  const root = attr(mode, 'Geometry');
  const byName = new Map(geometries.map((el) => [attr(el, 'Name'), el]));
  if (byName.size !== geometries.length) throw Error('Duplicate root geometry name.');
  const nodes: { el: Element; instance: string }[] = [];
  const groups = new Map<string, Instance[]>();
  const members = new Map<string, Element>();
  const ambiguous = new Set<string>();
  const names = new Set<string>();
  const stack = new Set<Element>();
  let budget = 8192;
  function visit(el: Element, depth: number, instance?: Instance) {
    if (--budget < 0 || depth > 64) throw Error('Geometry tree too complex.');
    if (stack.has(el)) throw Error('Cyclic GDTF geometry reference.');
    stack.add(el);
    const name = attr(el, 'Name');
    if (el.localName === 'GeometryReference') {
      const target = attr(el, 'Geometry');
      const model = byName.get(target);
      if (!target || !model) throw Error('Unknown referenced geometry “' + target.slice(0, 128) + '”.');
      const next = reference(el, name, instance);
      if (names.has(next.key)) throw Error('Duplicate geometry references at ' + next.key + '.');
      names.add(next.key);
      nodes.push({ el, instance: next.key });
      visit(model, depth + 1, next);
    } else {
      nodes.push({ el, instance: instance?.key ?? '' });
      if (name) {
        if (members.has(name) && members.get(name) !== el) ambiguous.add(name);
        members.set(name, el);
        if (instance) {
          if (!groups.has(name)) groups.set(name, []);
          groups.get(name)!.push(instance);
        }
      }
      for (const part of children(el)) visit(part, depth + 1, instance);
    }
    stack.delete(el);
  }
  const start = byName.get(root);
  if (start) visit(start, 0);
  else if (geometries.length) throw Error('The mode does not identify a root geometry.');

  const all = children(children(mode, 'DMXChannels')[0], 'DMXChannel');
  const breaks = new Map<number, BreakDraft>();
  function part(number: number) {
    if (!breaks.has(number)) breaks.set(number, { number, channels: [], instances: new Map() });
    return breaks.get(number)!;
  }
  let expansions = 0;
  for (const channel of all) {
    const target = attr(channel, 'Geometry');
    const declared = channel.hasAttribute('DMXBreak') ? attr(channel, 'DMXBreak') : '1';
    const offset = attr(channel, 'Offset');
    const physical = !!offset && offset !== 'None';
    const refs = groups.get(target);
    if (ambiguous.has(target)) throw Error('Ambiguous channel geometry “' + target.slice(0, 128) + '”.');
    if (members.size && target && !members.has(target) && physical)
      throw Error(
        'Channel ' + offset.slice(0, 16) + ' references an unknown geometry “' + target.slice(0, 128) + '”.',
      );
    if (!physical && declared === 'Overwrite')
      throw Error('A virtual channel cannot select a physical break by Overwrite.');
    if (!physical || !refs) {
      if (declared === 'Overwrite') throw Error('Unresolved geometry reference for Overwrite.');
      part(breakNumber(declared)).channels.push(channel);
      continue;
    }
    for (const ref of refs) {
      if (++expansions > 32 * 512) throw Error('Too many referenced DMX channels.');
      const { number, base } = resolve(ref, declared);
      const entry = part(number);
      if (!entry.instances.has(channel)) {
        entry.channels.push(channel);
        entry.instances.set(channel, []);
      }
      entry.instances.get(channel)!.push({ base, key: ref.key });
    }
  }
  if (!breaks.size) throw Error('Missing DMX channels.');
  const parts = Array.from({ length: breaks.size }, (_, i) => {
    const entry = breaks.get(i + 1);
    if (!entry) throw Error('Missing DMX break ' + (i + 1) + '. Supply consecutive breaks starting at 1.');
    return entry;
  });
  if (parts.length > 1 && children(mode, 'Relations').some((r) => r.children.length))
    throw Error('DMX breaks with linked channels require the original fixture software.');
  return { nodes, members, groups, parts };
}
