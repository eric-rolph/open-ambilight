import type { Element } from '@xmldom/xmldom';
import { readResolume } from './resolume';

type Row = [string, unknown];
const get = (el: Element, key: string) => el.getAttribute(key) ?? '';
const elements = (parent: Element) =>
  Array.from(parent.childNodes).filter((c): c is Element => c.nodeType === 1);

// Compare exact text and sorted XML attributes locally. No path, thumbnail,
// script or parameter data from the settings records goes into the report.
type RecordData = [string, [string, string][], (RecordData | string)[]];
function attributes(node: Element, omit: Set<string>, playhead?: Element): [string, string][] {
  return Array.from(node.attributes)
    .filter(
      (a) =>
        !omit.has(a.name) &&
        !(
          playhead &&
          ((node === playhead && a.name === 'value') ||
            (node.parentNode === playhead &&
              node.nodeName === 'PhaseSourceTransportTimeline' &&
              a.name === 'phase'))
        ),
    )
    .map((a): [string, string] => [a.name, a.value])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}
function settings(node: Element, omit: Set<string>, depth = 0, playhead?: Element): RecordData {
  if (depth > 96) throw Error('Resolume XML is nested too deeply.');
  return [
    node.nodeName,
    attributes(node, omit, playhead),
    Array.from(node.childNodes).flatMap((c): (RecordData | string)[] => {
      if (c.nodeType === 1) return [settings(c as Element, none, depth + 1, playhead)];
      if ((c.nodeType === 3 || c.nodeType === 4) && c.nodeValue?.trim()) return [c.nodeValue];
      return [];
    }),
  ];
}
const none = new Set<string>();
const blank = new Set(['name']);
const skip = new Set(['versionInfo', 'CompositionInfo', 'Deck', 'CompositionView', 'Column']);
export function resolumeInventory(bytes: Uint8Array) {
  const rows: Row[] = [],
    guards: Row[] = [],
    notes: string[] = [];
  const playheads = new Map<string, string>();
  let clips = 0,
    layers = 0,
    populated = 0;
  const file = readResolume(bytes, (root) => {
    const counters = new Map<string, number>();
    const info = elements(root).find((n) => n.nodeName === 'CompositionInfo');
    guards.push([
      'Settings / Composition',
      [attributes(root, new Set(['name', 'numColumns', 'currentDeckIndex'])), info && settings(info, blank)],
    ]);
    for (const child of elements(root)) {
      const tag = child.nodeName;
      if (tag === 'Deck') {
        const deck = get(child, 'uniqueId');
        let other = 0;
        guards.push([
          'Settings / Deck ' + deck + ' properties',
          attributes(child, new Set(['closed', 'numColumnsWithContent', 'numLayersWithContent'])),
        ]);
        for (const entry of elements(child)) {
          if (entry.nodeName === 'Clip') {
            const at =
              'Deck ' +
              deck +
              ' / column ' +
              (+get(entry, 'columnIndex') + 1) +
              ' / layer ' +
              (+get(entry, 'layerIndex') + 1);
            // Only the currently running transport cursor is advisory. In/out
            // points, duration, cue points and all other phase sources stay strict.
            const position = elements(entry)
              .filter((n) => n.nodeName === 'Transport')
              .flatMap(elements)
              .filter((n) => n.nodeName === 'Params')
              .flatMap(elements)
              .filter((n) => n.nodeName === 'ParamRange' && get(n, 'name') === 'Position');
            const clock =
              position.length === 1
                ? elements(position[0]).filter((n) => n.nodeName === 'PhaseSourceTransportTimeline')
                : [];
            const values = clock.length === 1 ? [get(position[0], 'value'), get(clock[0], 'phase')] : [];
            const duration = clock.length === 1 ? +get(clock[0], 'defaultMillisecondsDuration') : 0;
            const playing =
              values.length === 2 &&
              values.every((v) => v.length <= 48 && /^\d+(\.\d+)?$/.test(v)) &&
              +values[1] <= 1 &&
              Number.isFinite(duration) &&
              duration > 0 &&
              Math.abs(+values[0] - duration * +values[1]) <= Math.max(1e-6, +values[0] * 1e-10);
            if (playing) playheads.set(at, values.join(' / phase '));
            guards.push(['Settings / ' + at, settings(entry, none, 0, playing ? position[0] : undefined)]);
            clips++;
            if (elements(entry).length) populated++;
          } else if (entry.nodeName === 'Column' || entry.nodeName === 'ColumnAttributes') {
            // Human-readable labels are compared separately. Also detect changes
            // to effects or any secondary parameter on the column.
            const ordinal = +(get(entry, 'columnIndex') || get(entry, 'index')) + 1;
            const data = settings(entry, blank);
            const extra = data[2]
              .map((item) => {
                if (!Array.isArray(item) || item[0] !== 'Params') return item;
                const params = item[2].filter(
                  (v) =>
                    !(
                      Array.isArray(v) &&
                      v[0] === 'Param' &&
                      v[1].some(([k, val]) => k === 'name' && val === 'Name')
                    ),
                );
                return params.length ? [item[0], item[1], params] : null;
              })
              .filter(Boolean);
            guards.push(['Settings / Deck ' + deck + ' / column ' + ordinal, [data[0], data[1], extra]]);
          } else {
            guards.push(['Settings / Deck ' + deck + ' / block ' + ++other, settings(entry, none)]);
          }
        }
      } else if (!skip.has(tag)) {
        if (tag === 'Layer') layers++;
        const n = (counters.get(tag) ?? 0) + 1;
        counters.set(tag, n);
        // Save As updates the project name. Suppress only that field.
        const value = settings(child, none);
        if (tag === 'Params' && get(child, 'name') === 'Params') {
          value[2] = value[2].filter(
            (item) =>
              !(
                Array.isArray(item) &&
                item[0] === 'Param' &&
                item[1].some(([k, v]) => k === 'name' && v === 'Name')
              ),
          );
        }
        guards.push(['Settings / ' + tag + ' ' + n, value]);
      }
    }
  });
  for (const [i, deck] of file.decks.entries()) {
    guards.push(['Deck ' + deck.id, [i + 1, deck.name]]);
    for (const col of deck.columns) {
      rows.push([
        'Deck ' + deck.id + ' / column ' + col.number,
        {
          id: col.id,
          label: col.name,
          layers: col.clips.map((c) => c.layer).sort((a, b) => a - b),
          writable: !!col.fields.length,
        },
      ]);
    }
  }
  notes.push(
    file.software +
      ' · ' +
      file.decks.length +
      ' decks · ' +
      layers +
      ' layers · ' +
      populated +
      ' populated / ' +
      clips +
      ' clip cells',
  );
  const readOnly = file.decks.flatMap((d) => d.columns).filter((c) => !c.fields.length).length;
  if (readOnly)
    notes.push(readOnly + ' read-only columns. Review missing labels or conflicting copies in Resolume.');
  notes.push(
    'Save As titles, viewer state and active deck are excluded. Media files, playback and plug-ins need a separate check.',
  );
  return {
    scope: 'Resolume column identities, labels, clip cells, layers and stored settings',
    rows,
    guards,
    notes,
    playheads,
  };
}
