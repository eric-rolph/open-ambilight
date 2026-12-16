import { DOMParser, onWarningStopParsing, type Element } from '@xmldom/xmldom';
import { validateShow, type Show, type VideoCall } from './model';
import { hue } from './harmony';

type Span = { start: number; end: number; insert?: boolean };
type ClipField = { key: string; name: string; value: string; min?: number; max?: number };
export type VideoColumn = {
  id: string;
  number: number;
  name: string;
  clips: { layer: number; name: string; controls?: ClipField[] }[];
  fields: Span[];
};
export type VideoDeck = { id: string; name: string; columns: VideoColumn[] };
export type Composition = {
  id: string;
  title: string;
  software: string;
  planningOnly?: boolean;
  decks: VideoDeck[];
  active: number;
  save: (labels: ReadonlyMap<string, string>) => Uint8Array;
};
const children = (el: Element, tag: string) =>
  Array.from(el.childNodes).filter((e): e is Element => e.nodeType === 1 && e.nodeName === tag);
const attr = (el: Element, key: string) => el.getAttribute(key) ?? '';
const limit = 32 * 1024 * 1024;
const validLabel = (s: string) =>
  !!s.trim() && s.length <= 256 && !/[\x00-\x1f\ud800-\udfff\ufffe\uffff]/u.test(s);
function idOf(el: Element) {
  const id = attr(el, 'uniqueId');
  if (!/^\d{1,24}$/.test(id) || id === '000000000000000000000000')
    throw Error('A composition, deck or column ID is missing.');
  return id;
}
function index(el: Element, key: string, max = 4096) {
  const id = attr(el, key);
  if (!/^(0|[1-9]\d{0,4})$/.test(id) || Number(id) >= max) throw Error('Invalid Resolume ' + key + '.');
  return Number(id);
}
function nameField(el: Element) {
  const fields = children(el, 'Params')
    .flatMap((params) => children(params, 'Param'))
    .filter((p) => attr(p, 'name') === 'Name');
  if (fields.length > 1) throw Error('Multiple Name parameters on a Resolume object.');
  return fields[0];
}
function label(el: Element, fallback: string) {
  const p = nameField(el);
  const value = p && attr(p, 'value');
  return value && validLabel(value) ? value : fallback;
}
export const videoKey = (deck: VideoDeck, column: VideoColumn) => deck.id + '/' + column.id;
const xmlLabel = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

// Only existing static values on known generators. These conservative edit
// limits are a Studio subset. Never replace a phase source or invent a value.
const ranges = new Map<string, Record<string, [number, number]>>([
  ['Metaballs', { Distance: [0, 1], Radius: [0, 1], Fuzzyness: [0, 1], Speed: [0, 2] }],
  ['Rings', { Size: [0, 1], Gap: [0, 90], 'Line Width': [0, 2] }],
  ['SineWave', { Amplitude: [0, 1], Position: [0, 1], Fuzzyness: [0, 1], 'Line Width': [0, 1] }],
  ['LineScape', { Tilt: [0, 90], Direction: [0, 180], Fuzzyness: [0, 1], Wobble: [0, 1] }],
  ['TextGenerator', { Size: [0, 1] }],
  ['ShaperGenerator', { Scale: [0, 1], Outline: [0, 1] }],
]);
const decimal = /^-?\d+(?:\.\d+)?$/;
function allowed(field: ClipField, value: string) {
  if (field.min === undefined) return validLabel(value) && !/[\\/]/.test(value);
  return (
    value.length <= 32 && decimal.test(value) && Number(value) >= field.min && Number(value) <= field.max!
  );
}
/** Data only. A composition is kept as a UTF-8 template. XML locators restrict
 * writes to approved quoted attributes. No assets or effects are opened. */
export function readResolume(bytes: Uint8Array, inspect?: (root: Element) => void): Composition {
  if (!bytes.length || bytes.byteLength > limit) throw Error('Choose an AVC up to 32 MiB.');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const bom = Number(text.startsWith('\ufeff'));
  const xml = text.slice(bom);
  const enc = xml.match(/^<\?xml\s+[^?]*encoding\s*=\s*["']([^"']+)["']/i)?.[1];
  if ((enc && !/^utf-?8$/i.test(enc)) || /<!DOCTYPE|<!ENTITY|\x00/i.test(xml))
    throw Error('Use a UTF-8 Resolume composition without a document type or entities.');
  let tags = 0;
  for (let i = 0; i < xml.length; i++)
    if (xml[i] === '<' && ++tags > 500000) throw Error('Export fewer decks together.');
  const root = new DOMParser({ locator: true, onError: onWarningStopParsing }).parseFromString(
    xml,
    'application/xml',
  ).documentElement;
  if (!root || root.nodeName !== 'Composition') throw Error('Choose a Resolume Arena or Avenue AVC.');
  const [ver, ...other] = children(root, 'versionInfo');
  if (
    !ver ||
    other.length ||
    !/^Resolume (Arena|Avenue)$/.test(attr(ver, 'name')) ||
    !['6', '7'].includes(attr(ver, 'majorVersion'))
  )
    throw Error('Choose a supported Resolume 6 or 7 composition.');
  const major = attr(ver, 'majorVersion');
  const software =
    attr(ver, 'name') +
    ' ' +
    [major, attr(ver, 'minorVersion'), attr(ver, 'microVersion')].filter(Boolean).join('.');
  const info = children(root, 'CompositionInfo')[0];
  const active = index(root, 'currentDeckIndex', 256);
  const raw = children(root, 'Deck');
  if (!raw.length || raw.length > 256 || index(root, 'numDecks', 257) !== raw.length || active >= raw.length)
    throw Error('Check the deck count and active deck in Resolume.');
  const lines = [bom];
  for (const m of xml.matchAll(/\r\n?|\n/g)) {
    if (lines.length > 1000000) throw Error('Too many lines in this composition.');
    lines.push(bom + m.index + m[0].length);
  }
  function span(el: Element, key: string): Span {
    const field = el.getAttributeNode(key);
    const offset = lines[(field?.lineNumber ?? 0) - 1] + (field?.columnNumber ?? 0) - 1;
    if (!field || !Number.isSafeInteger(offset) || !['"', "'"].includes(text[offset]))
      throw Error('Cannot locate the original column label.');
    const end = text.indexOf(text[offset], offset + 1);
    if (end < 0 || end - offset > 2048) throw Error('Cannot isolate a column label.');
    return { start: offset + 1, end };
  }
  // Arena 7.29 writes unnamed columns as empty elements. Only expand an
  // unambiguous self-closing column and keep its exact ID and other attributes.
  function emptyColumn(el: Element): Span | undefined {
    const start = lines[(el.lineNumber ?? 0) - 1] + (el.columnNumber ?? 0) - 1;
    if (!Number.isSafeInteger(start) || el.hasChildNodes() || el.hasAttribute('name')) return;
    const tag = text.slice(start, start + 2048).match(/^<Column\b(?:[^"'<>]|"[^"]*"|'[^']*')*?\/>/);
    if (!tag) return;
    const end = start + tag[0].length;
    return { start: end - 2, end, insert: true };
  }
  const sparse =
    !raw.some((d) => children(d, 'Column').length) &&
    (major === '6' || raw.some((d) => children(d, 'ColumnAttributes').length));
  const live = new Map<number, Element>();
  for (const c of children(root, 'Column')) {
    const n = index(c, 'columnIndex');
    if (live.has(n)) throw Error('Duplicate active column.');
    live.set(n, c);
  }
  const fieldsByKey = new Map<string, { control: ClipField; position: Span }>();
  function clipFields(clip: Element, prefix: string, display: string) {
    const result: ClipField[] = [];
    if (major !== '7' || !/^\d{1,24}$/.test(attr(clip, 'uniqueId'))) return result;
    function register(node: Element, control: ClipField) {
      if (!allowed(control, control.value)) return;
      if (fieldsByKey.size >= 32768) throw Error('Choose fewer clip controls in one composition.');
      fieldsByKey.set(control.key, { control, position: span(node, 'value') });
      result.push(control);
    }
    const name = nameField(clip);
    if (name && attr(name, 'T') === 'STRING' && attr(name, 'value') === display && !name.hasChildNodes())
      register(name, { key: prefix + '/name', name: 'Clip name', value: display });
    const sources = children(clip, 'VideoTrack')
      .flatMap((v) => children(v, 'PrimarySource'))
      .flatMap((p) => children(p, 'VideoSource'))
      .flatMap((s) => children(s, 'RenderPass'))
      .filter((e) => attr(e, 'baseType') === 'Generator');
    if (sources.length !== 1) return result;
    const source = sources[0],
      type = attr(source, 'type'),
      limits = ranges.get(type);
    if (!limits) return result;
    const params = children(source, 'Params').flatMap((g) => children(g, 'ParamRange'));
    for (const [key, [min, max]] of Object.entries(limits)) {
      const hits = params.filter((p) => attr(p, 'name') === key);
      if (hits.length !== 1) continue;
      const p = hits[0],
        staticNodes = children(p, 'PhaseSourceStatic');
      if (
        attr(p, 'T') !== 'DOUBLE' ||
        staticNodes.length !== 1 ||
        staticNodes[0].hasChildNodes() ||
        Array.from(p.childNodes).some(
          (n) => n !== staticNodes[0] && (n.nodeType !== 3 || n.nodeValue?.trim()),
        )
      )
        continue;
      register(p, {
        key: prefix + '/' + type + '/' + key,
        name: type + ' · ' + key,
        value: attr(p, 'value'),
        min,
        max,
      });
    }
    return result;
  }
  const deckIds = new Set<string>();
  let cells = 0,
    total = 0;
  const decks = raw.map((d, i) => {
    const id = idOf(d);
    if (deckIds.has(id) || index(d, 'deckIndex', 256) !== i) throw Error('Ambiguous deck order or ID.');
    deckIds.add(id);
    const name = label(d, 'Deck ' + (i + 1));
    const width = index(d, 'numColumns', 4097);
    const height = index(d, 'numLayers', 4097);
    if ((total += width) > 8192) throw Error('Choose at most 8,192 columns across decks.');
    const current = children(d, 'Column'),
      old = children(d, 'ColumnAttributes');
    if (current.length && old.length) throw Error('Ambiguous column storage.');
    const byNumber = new Map<number, VideoColumn>();
    const ids = new Set<string>();
    for (const c of [...current, ...old]) {
      const legacy = c.nodeName === 'ColumnAttributes';
      const n = index(c, legacy ? 'index' : 'columnIndex', width);
      const uid = legacy ? String(n + 1) : idOf(c);
      if (byNumber.has(n) || ids.has(uid)) throw Error('Duplicate Resolume column number or ID.');
      ids.add(uid);
      const param = legacy ? c : nameField(c),
        key = legacy ? 'name' : 'value';
      const value = param ? attr(param, key) : '';
      const fields = param?.hasAttribute(key) ? [span(param, key)] : [];
      if (!legacy && fields.length && c.hasAttribute('name')) {
        if (attr(c, 'name') === value) fields.push(span(c, 'name'));
        else fields.length = 0;
      } else if (!legacy && !param && major === '7' && !live.size) {
        const insert = emptyColumn(c);
        if (insert) fields.push(insert);
      }
      if (i === active && live.size) {
        const alias = live.get(n);
        const linked = alias && nameField(alias);
        if (!linked?.hasAttribute('value') || attr(linked, 'value') !== value) fields.length = 0;
        else if (fields.length) fields.push(span(linked, 'value'));
      }
      if (value && !validLabel(value)) throw Error('Use single-line column names up to 256 characters.');
      byNumber.set(n, { id: uid, number: n + 1, name: value, clips: [], fields });
    }
    // Legacy decks can omit empty labels entirely. Keep positional IDs
    // for planning and prevent accidental writes through a fabricated span.
    if (
      sparse &&
      (!old.length || children(d, 'Clip').some((c) => !byNumber.has(index(c, 'columnIndex', width))))
    )
      for (let n = 0; n < width; n++) {
        if (!byNumber.has(n))
          byNumber.set(n, { id: String(n + 1), number: n + 1, name: '', clips: [], fields: [] });
      }
    for (const c of children(d, 'Clip')) {
      if (++cells > 32768) throw Error('Choose fewer than 32,769 clips.');
      const column = byNumber.get(index(c, 'columnIndex', width));
      if (!column) throw Error('A clip has no explicit column. Save the composition with named columns.');
      const layer = index(c, 'layerIndex', height) + 1;
      if (column.clips.some((x) => x.layer === layer)) throw Error('Multiple clips share one deck cell.');
      // Do not keep file paths, preview data, or media references in inventory.
      const clip =
        label(c, 'Layer ' + layer)
          .split(/[\\/]/)
          .at(-1) || 'Layer ' + layer;
      const controls = clipFields(c, id + '/' + column.id + '/' + layer + '/' + attr(c, 'uniqueId'), clip);
      column.clips.push({ layer, name: clip, ...(controls.length ? { controls } : {}) });
    }
    return { id, name, columns: [...byNumber.values()].sort((a, b) => a.number - b.number) };
  });
  if (!decks.some((d) => d.columns.length)) throw Error('Save at least one named column in Resolume.');
  inspect?.(root);
  function save(labels: ReadonlyMap<string, string>) {
    const edits: { span: Span; value: string }[] = [];
    let found = 0;
    for (const deck of decks)
      for (const c of deck.columns) {
        const value = labels.get(videoKey(deck, c));
        if (value === undefined) continue;
        found++;
        if (value === c.name) continue;
        if (!validLabel(value) || !c.fields.length)
          throw Error('Check the label on ' + deck.name + ' column ' + c.number + '.');
        const escaped = xmlLabel(value);
        for (const s of c.fields)
          edits.push({
            span: s,
            value: s.insert
              ? ` name="${escaped}"><Params name="Params"><Param name="Name" T="STRING" value="${escaped}"/></Params></Column>`
              : escaped,
          });
      }
    for (const [key, { control, position }] of fieldsByKey) {
      const value = labels.get(key);
      if (value === undefined) continue;
      found++;
      if (control.value === value) continue;
      if (!allowed(control, value)) throw Error('Check ' + control.name + ' on the selected clip.');
      edits.push({ span: position, value: xmlLabel(value) });
    }
    if (found !== labels.size) throw Error('A video column changed. Reopen the original composition.');
    if (!edits.length) return bytes.slice();
    let end = 0;
    const out: string[] = [];
    for (const e of edits.sort((a, b) => a.span.start - b.span.start)) {
      if (e.span.start < end) throw Error('Overlapping label edits.');
      out.push(text.slice(end, e.span.start), e.value);
      end = e.span.end;
    }
    out.push(text.slice(end));
    const saved = new TextEncoder().encode(out.join(''));
    const check = readResolume(saved);
    const checked = new Map(
      check.decks.flatMap((d) =>
        d.columns.flatMap((c) =>
          c.clips.flatMap((x) => (x.controls ?? []).map((f) => [f.key, f.value] as const)),
        ),
      ),
    );
    for (const [key, { control }] of fieldsByKey)
      if (checked.get(key) !== (labels.get(key) ?? control.value))
        throw Error('Cannot verify edited clip fields.');
    for (const deck of check.decks)
      for (const col of deck.columns) {
        const intended = labels.get(videoKey(deck, col));
        if (
          intended !== undefined &&
          (col.name !== intended ||
            (!col.fields.length &&
              col.name !== decks.find((d) => d.id === deck.id)?.columns.find((c) => c.id === col.id)?.name))
        )
          throw Error('Cannot verify column labels. No copy was created.');
      }
    return saved;
  }
  return {
    id: idOf(root),
    title: (info && attr(info, 'name')) || label(root, 'Resolume composition'),
    software,
    decks,
    active,
    save,
  };
}
/** A blank planning deck with original visual directions. Its non-canonical
 * zero-padded ID is reserved for Studio. No media or AVC template is implied. */
export function planningDeck(s: Show): Composition {
  const id = '000000000000000000000000';
  const names = [
    'Blue hour · calm intro',
    'Tidal glass · cyan water',
    'Ember rings · amber pulse',
    'Signal loss · dark glitch',
    'Solar climb · gold build',
    'Red shift · impact drop',
    'Orbital flow · purple motion',
    'Afterglow · quiet outro',
  ];
  const columns = names.map((name, i) => {
    const number = i + 1;
    const saved = s.cues.find(
      (c) => c.videoCall?.compositionId === id && c.videoCall.column === number,
    )?.videoCall;
    return { id: String(number), number, name: saved?.label ?? name, clips: [], fields: [] };
  });
  return {
    id,
    title: 'Video call planner',
    software: 'Studio · directions only',
    planningOnly: true,
    active: 0,
    decks: [{ id: '1', name: 'Studio', columns }],
    save() {
      throw Error('Open a source AVC to save a composition copy.');
    },
  };
}
export function callFor(
  file: Composition,
  d: VideoDeck,
  c: VideoColumn,
  labels: ReadonlyMap<string, string>,
): VideoCall {
  return {
    compositionId: file.id,
    deckId: d.id,
    columnId: c.id,
    deck: d.name,
    column: c.number,
    label: labels.get(videoKey(d, c)) ?? (c.name || 'Column ' + c.number),
  };
}
export function withCalls(show: Show, calls: readonly (VideoCall | undefined)[]) {
  if (calls.length !== show.cues.length) throw Error('Cue list changed. Review the file again.');
  return validateShow({
    ...show,
    cues: show.cues.map((cue, i) => {
      const out = { ...cue };
      if (calls[i]) out.videoCall = { ...calls[i]! };
      else delete out.videoCall;
      return out;
    }),
  });
}

const related: Record<string, string> = {
  starfield: 'space',
  nebula: 'space',
  planet: 'space',
  orbit: 'space',
  silence: 'quiet',
  end: 'outro',
  alarm: 'impact',
  alert: 'impact',
  distress: 'impact',
  rise: 'build',
  rising: 'build',
  descent: 'motion',
  wave: 'water',
  grain: 'texture',
  interference: 'glitch',
  pulsar: 'pulse',
  rings: 'motion',
  embers: 'fire',
  ocean: 'water',
  sunset: 'warm',
  snow: 'cool',
  noise: 'texture',
  flow: 'motion',
  cloud: 'calm',
  magenta: 'pink',
  violet: 'purple',
};
const tags = new Set(
  'warm cool red amber gold yellow green cyan blue purple pink white black dark bright calm build pulse impact abstract texture intro outro drop space water fire glitch motion quiet flash'.split(
    ' ',
  ),
);
export function visualTags(c: VideoColumn, name: string, edits?: ReadonlyMap<string, string>) {
  const words =
    [
      name,
      ...c.clips.map((k) => edits?.get(k.controls?.find((f) => f.min === undefined)?.key ?? '') ?? k.name),
    ]
      .join(' ')
      .toLowerCase()
      .match(/[a-z]+/g) ?? [];
  return [
    ...new Set(words.map((w) => (Object.hasOwn(related, w) ? related[w] : w)).filter((w) => tags.has(w))),
  ].slice(0, 5);
}
function chapter(notes: string) {
  const word = notes
    .trim()
    .split(/[\s·:]/)[0]
    .toLowerCase();
  if (word === 'opening') return 'intro';
  if (word === 'suspension') return 'suspense';
  if (word === 'climax') return 'finale';
  if (word === 'afterglow') return 'outro';
  return ['intro', 'groove', 'build', 'suspense', 'drop', 'breakdown', 'finale', 'outro'].includes(word)
    ? word
    : 'unknown';
}
export function deckContext(
  s: Show,
  file: Composition,
  d: VideoDeck,
  columns: VideoColumn[],
  labels: ReadonlyMap<string, string>,
  calls: (VideoCall | undefined)[],
  indices: number[],
) {
  if (!indices.length || indices.length > 32 || !columns.length || columns.length > 32)
    throw Error('Draft 1–32 cues with 1–32 columns at a time.');
  const cues = indices.map((i) => {
    const c = s.cues[i];
    const old = calls[i];
    const previous =
      old?.compositionId === file.id && old.deckId === d.id
        ? d.columns.find((x) => x.id === old.columnId)?.number
        : 0;
    const layers = c.layers.filter((l) => l.enabled);
    const energy = Math.sqrt(layers.reduce((n, l) => n + l.level * l.level, 0) / Math.max(1, layers.length));
    let score = 0,
      tint = -1;
    for (const l of layers)
      for (const color of l.colors) {
        const rgb = [1, 3, 5].map((k) => parseInt(color.slice(k, k + 2), 16));
        const weight = (Math.max(...rgb) - Math.min(...rgb)) * l.level;
        if (weight > score) {
          score = weight;
          tint = Math.round(hue(color)) % 360;
        }
      }
    return [
      i + 1,
      chapter(c.notes),
      Math.max(1, Math.round(((s.cues[i + 1]?.time ?? s.duration) - c.time) * 10)),
      Math.round(Math.min(1, energy) * 100),
      tint,
      previous ?? 0,
    ];
  });
  return (
    'Video deck v1\n' +
    JSON.stringify({
      bpm: Math.round(s.bpm),
      columns: columns.map((c) => [
        c.number,
        c.clips.length,
        visualTags(c, labels.get(videoKey(d, c)) ?? c.name, labels),
      ]),
      cues,
    })
  );
}
export function readChoices(data: unknown, count: number, columns: VideoColumn[]) {
  const choices = new Set([0, ...columns.map((c) => c.number)]);
  if (
    !data ||
    typeof data !== 'object' ||
    Object.keys(data).length !== 1 ||
    !('columns' in data) ||
    !Array.isArray(data.columns) ||
    data.columns.length !== count ||
    !data.columns.every((v) => Number.isInteger(v) && choices.has(v))
  )
    throw Error('The model must return exactly one available column or hold per cue.');
  return data.columns as number[];
}
