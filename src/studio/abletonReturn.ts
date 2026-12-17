import type { Element, Node } from '@xmldom/xmldom';
import { parseAbleton } from './abletonExchange';

export const abletonScope = 'Arrangement tempo, locator IDs, beats and seconds, plus Live Set XML guards';
type Row = [string, unknown];

// Preserve hierarchy, sibling order and text including opaque device payloads.
// Attribute ordering, indentation, XML comments and gzip headers have no
// bearing on this comparison. Only direct arrangement locators match by ID.
function tree(node: Node, omit: Set<Node>, depth = 0): unknown {
  if (depth > 128) throw Error('Live Set XML nesting exceeds 128 levels.');
  if (omit.has(node) || node.nodeType === 8) return;
  if (node.nodeType !== 1) {
    if (node.nodeType === 3 && !node.nodeValue?.trim()) return;
    return [node.nodeType, node.nodeName, node.nodeValue];
  }
  const el = node as Element;
  const attributes = Array.from(el.attributes, (a) => [a.name, a.value]).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const result: unknown[] = [el.nodeName, attributes];
  for (let child = el.firstChild; child; child = child.nextSibling) {
    const item = tree(child, omit, depth + 1);
    if (item !== undefined) result.push(item);
  }
  return result;
}

// Only numeric identities and timing are public. Send all project text via
// redacted Settings guards, including device names, file paths and cue labels.
export function abletonInventory(bytes: Uint8Array) {
  const { root, live, entries, bpm, block } = parseAbleton(bytes);
  const rows: Row[] = [['Arrangement tempo (BPM)', bpm]];
  const guards: Row[] = [];
  const omit = new Set<Node>();
  for (const { node, id, time } of entries) {
    const marker = node.parentNode!;
    rows.push(['Locator ' + id, [Number(node.getAttribute('Value')), time]]);
    // Keep unknown fields on Time, normalizing only the numeric spelling.
    const key = 'Settings / Locator ' + id;
    const name = Array.from(marker.childNodes).find(
      (child) => child.nodeName === 'Name' && child.nodeType === 1,
    )!;
    guards.push([key + ' name', tree(name, omit)]);
    omit.add(name);
    node.removeAttribute('Value');
    guards.push([key + ' metadata', tree(marker, omit)]);
    omit.add(marker);
  }
  const lists = Array.from(live.childNodes).filter((n) => n.nodeType === 1 && n.nodeName === 'Tracks');
  if (lists.length !== 1) throw Error('Expected one track list in this Live Set.');
  let tracks = 0;
  for (let track = lists[0].firstChild; track; track = track.nextSibling) {
    if (track.nodeType !== 1) continue;
    if (++tracks > 8192) throw Error('Choose a set with up to 8,192 tracks.');
    guards.push(['Settings / Track ' + tracks, tree(track, omit)]);
    omit.add(track);
  }
  for (let node = live.firstChild; node; node = node.nextSibling) {
    if (node.nodeType !== 1 || !['MainTrack', 'MasterTrack'].includes(node.nodeName)) continue;
    guards.push(['Settings / Main track and automation', tree(node, omit)]);
    omit.add(node);
  }
  for (let node = block.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 1 && !omit.has(node)) throw Error('Unexpected arrangement locator entry.');
  }
  guards.push(['Settings / Remaining Live Set XML', tree(root, omit)]);
  return {
    scope: abletonScope,
    rows,
    guards,
    notes: [
      bpm +
        ' BPM · ' +
        entries.length +
        ' locators · ' +
        tracks +
        ' tracks. Track numbers follow XML order. Private settings are compared locally.',
    ],
  };
}
