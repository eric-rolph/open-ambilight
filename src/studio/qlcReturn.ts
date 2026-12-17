import type { Element } from '@xmldom/xmldom';
import { readQlc } from './qlcExchange';

export const qlcReturnScope =
  'QLC+ fixture addresses, profiles, scene values, functions, routing and console settings';
type Row = [string, unknown];
const elements = (el: Element) => Array.from(el.childNodes).filter((n): n is Element => n.nodeType === 1);

// Leave unknown XML order intact, especially steps and console stacking order.
// Keep the actual settings only in memory. The native return reporter redacts
// every Settings / record. Never construct an issue label from an XML name.
type State = [string, [string, string][], (State | string)[]];
function state(el: Element, omit?: Set<Element>, depth = 0): State {
  if (depth > 96) throw Error('QLC+ workspace XML is nested too deeply.');
  const attrs = Array.from(el.attributes)
    .map((a): [string, string] => [a.name, a.value])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const values: (State | string)[] = [];
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === 1) {
      if (!omit?.has(node as Element)) values.push(state(node as Element, undefined, depth + 1));
    } else if ((node.nodeType === 3 || node.nodeType === 4) && node.nodeValue?.trim()) {
      values.push(node.nodeValue);
    }
  }
  return [el.nodeName, attrs, values];
}

function idOf(el: Element) {
  const id = el.getAttribute('ID') ?? '';
  if (!/^\d{1,10}$/.test(id) || +id > 0xfffffffe) throw Error('Invalid QLC+ function or scene fixture ID.');
  return +id;
}

function sceneValues(el: Element) {
  if (elements(el).length) throw Error('Unsupported nested QLC+ scene values.');
  const tokens = (el.textContent ?? '').split(',');
  if (tokens.length % 2 || tokens.length > 1024 || tokens.some((t) => !/^\s*\d{1,10}\s*$/.test(t)))
    throw Error('Expected QLC+ channel and level pairs.');
  const values = new Map<number, number>();
  for (let i = 0; i < tokens.length; i += 2) {
    const channel = +tokens[i],
      level = +tokens[i + 1];
    if (channel > 511 || level > 255 || values.has(channel))
      throw Error('Invalid or repeated QLC+ scene channel.');
    values.set(channel, level);
  }
  return Array.from(values).sort(([a], [b]) => a - b);
}

export function qlcInventory(bytes: Uint8Array) {
  const { root, engine, fixtures, rows: patch, overlap, repeated } = readQlc(bytes);
  const rows: Row[] = [],
    guards: Row[] = [];
  const keys = new Set<string>();
  function protect(key: string, value: unknown) {
    if (keys.has(key)) throw Error('Duplicate QLC+ record identity.');
    if (keys.size >= 100000) throw Error('Too many QLC+ records to compare.');
    keys.add(key);
    guards.push(['Settings / ' + key, value]);
  }
  const omit = new Set(fixtures);
  for (const [index, f] of fixtures.entries()) {
    const { id, universe, channel, width } = patch[index];
    const label = 'Fixture ' + id;
    rows.push([label + ' patch', [universe.value + 1, channel.value + 1, width]]);
    const fields = elements(f).filter((x) => ['ID', 'Universe', 'Address', 'Channels'].includes(x.nodeName));
    const data = state(f, new Set(fields));
    data[2].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    protect(label + ' profile and settings', data);
  }
  let functions = 0,
    levels = 0;
  for (const fn of elements(engine)) {
    if (fn.nodeName !== 'Function') continue;
    omit.add(fn);
    const label = 'Function ' + idOf(fn);
    const values = new Set<Element>();
    if (fn.getAttribute('Type') === 'Scene') {
      for (const record of elements(fn)) {
        if (record.nodeName !== 'FixtureVal') continue;
        const pairs = sceneValues(record);
        levels += pairs.length;
        const data = state(record);
        protect(label + ' / fixture ' + idOf(record) + ' levels', [data[1], pairs]);
        values.add(record);
      }
    }
    protect(label, state(fn, values));
    functions++;
  }
  protect('Engine and routing', state(engine, omit));
  const covered = new Set([engine]);
  for (const el of elements(root)) {
    if (['VirtualConsole', 'SimpleDesk', 'InputOutputMap', 'Creator'].includes(el.nodeName)) {
      protect(el.nodeName, state(el));
      covered.add(el);
    }
  }
  protect('Workspace', state(root, covered));
  const notes = [
    functions +
      ' functions and ' +
      levels +
      ' scene levels. Fixture IDs are native. Patch triples show universe, address and footprint.',
  ];
  if (overlap) notes.push('Overlapping addresses need patch review.');
  if (repeated) notes.push('Repeated fixture names prevent address transfer.');
  return { scope: qlcReturnScope, rows, guards, notes };
}
