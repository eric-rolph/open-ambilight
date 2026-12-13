import { sameFrame, validFraming } from './framing';
import { moves, patterns, signals, uid, numberIn, type Show, type Layer, type Cue } from './model';
import { editedColor } from './arcColor';
import type { Point } from './heads';
import type { Executor } from './executors';

export const libraryKinds = {
  color: 'Color',
  move: 'Movement',
  beam: 'Beam',
  level: 'Intensity',
  group: 'Group',
  point: 'Focus',
};
export type LibraryKind = keyof typeof libraryKinds;
export type LibraryLinks = Partial<Record<LibraryKind, string>>;
export type LibraryEntry = { id: string; name: string; kind: LibraryKind; values: Partial<Layer> };
export type LibrarySource = {
  fixtures: { id: string }[];
  cues: Cue[];
  executors?: Executor[];
  library?: LibraryEntry[];
};
export type Use = { layer: Layer; cue: Cue; index: number; executor?: Executor; step?: number };
export const maxLibrary = 256;
export const attributes = {
  color: ['colors'],
  move: ['movement', 'speed', 'travel', 'phase'],
  level: ['level', 'signal', 'amount'],
  beam: ['zoom', 'gobo', 'iris', 'frost', 'framing'],
  group: ['target', 'mask'],
  point: ['point'],
} as const satisfies Record<LibraryKind, readonly (keyof Layer)[]>;

export function validPoint(p: unknown): p is Point {
  if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).length !== 3) return false;
  return (['x', 'y', 'depth'] as const).every((k) => Object.hasOwn(p, k) && numberIn((p as Point)[k], 0, 1));
}
function validateValues(entry: LibraryEntry, fixtureIds: Set<string>) {
  const v = entry.values;
  if (
    !v ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    Object.keys(v).some((k) => !(attributes[entry.kind] as readonly string[]).includes(k))
  )
    return false;
  const token = (x: unknown, choices: object) => typeof x === 'string' && Object.hasOwn(choices, x);
  switch (entry.kind) {
    case 'color':
      return (
        Array.isArray(v.colors) &&
        v.colors.length === 3 &&
        v.colors.every((c) => typeof c === 'string' && /^#[a-f\d]{6}$/i.test(c))
      );
    case 'move':
      return (
        numberIn(v.speed, 0, 4) &&
        (v.movement === undefined || token(v.movement, moves)) &&
        (v.travel === undefined || numberIn(v.travel, 0, 1)) &&
        (v.phase === undefined || numberIn(v.phase, 0, 1))
      );
    case 'beam':
      return (
        (v.iris === undefined || numberIn(v.iris, 0, 1)) &&
        (v.framing === undefined || validFraming(v.framing)) &&
        (v.frost === undefined || numberIn(v.frost, 0, 1)) &&
        (v.zoom === undefined || numberIn(v.zoom, 2, 60)) &&
        (v.gobo === undefined || token(v.gobo, patterns))
      );
    case 'level':
      return numberIn(v.level, 0, 1) && token(v.signal, signals) && numberIn(v.amount, 0, 1);
    case 'point':
      return validPoint(v.point);
    case 'group':
      return (
        v.target === 'all' &&
        Array.isArray(v.mask) &&
        v.mask.length <= fixtureIds.size &&
        new Set(v.mask).size === v.mask.length &&
        v.mask.every((id) => fixtureIds.has(id))
      );
  }
}
export function* allUses(s: Pick<LibrarySource, 'cues' | 'executors'>): Generator<Use> {
  for (const cue of s.cues) for (const [index, layer] of cue.layers.entries()) yield { cue, layer, index };
  for (const executor of s.executors ?? [])
    for (const [step, cue] of executor.steps.entries())
      for (const [index, layer] of cue.layers.entries()) yield { cue, layer, index, executor, step };
}
export function usesOf(s: Pick<LibrarySource, 'cues' | 'executors'>, id: string): Use[] {
  return Array.from(allUses(s)).filter(({ layer }) => layer.links && Object.values(layer.links).includes(id));
}
function equal(a: unknown, b: unknown) {
  if (a === b) return true;
  if (validFraming(a) && validFraming(b)) return sameFrame(a,b);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => v === b[i]);
  return validPoint(a) && validPoint(b) && a.x === b.x && a.y === b.y && a.depth === b.depth;
}
export function samePalette(l: Partial<Layer>, entry: LibraryEntry) {
  return attributes[entry.kind].every((k) => equal(l[k], entry.values[k]));
}
export function validateLibrary(s: LibrarySource) {
  const list = s.library === undefined ? [] : s.library;
  if (!Array.isArray(list) || list.length > maxLibrary) throw Error('Use up to 256 shared palettes.');
  const ids = new Set(s.fixtures.map((f) => f.id)),
    names = new Set<string>(),
    map = new Map<string, LibraryEntry>();
  const valid = (s: unknown, max: number) =>
    typeof s === 'string' && s.length <= max && s.trim().length > 0 && !/[\x00-\x1f]/.test(s);
  for (const entry of list) {
    if (
      !entry ||
      !valid(entry.id, 128) ||
      map.has(entry.id) ||
      !valid(entry.name, 96) ||
      typeof entry.kind !== 'string' ||
      !Object.hasOwn(libraryKinds, entry.kind)
    )
      throw Error('Check palette IDs, types and names (1–96 characters).');
    const key = entry.kind + ':' + entry.name.trim().toLowerCase();
    if (names.has(key))
      throw Error('Choose a unique ' + libraryKinds[entry.kind].toLowerCase() + ' palette name.');
    if (!validateValues(entry, ids))
      throw Error(
        'Check the ' + libraryKinds[entry.kind].toLowerCase() + ' settings for ' + entry.name + '.',
      );
    names.add(key);
    map.set(entry.id, entry);
  }
  for (const { layer } of allUses(s)) {
    if (layer.point !== undefined && !validPoint(layer.point))
      throw Error('Check the stage focus for ' + layer.name + '.');
    if (layer.links === undefined) continue;
    if (!layer.links || typeof layer.links !== 'object' || Array.isArray(layer.links))
      throw Error('Invalid palette links on ' + layer.name + '.');
    for (const [key, id] of Object.entries(layer.links)) {
      const entry = map.get(id);
      if (!entry || entry.kind !== key)
        throw Error('Missing or mismatched ' + key + ' palette on ' + layer.name + '.');
      if (!samePalette(layer, entry))
        throw Error('Stored values on ' + layer.name + ' differ from the linked ' + entry.name + ' palette.');
    }
  }
}
export function selection(s: Show, l: Layer) {
  return l.mask
    ? [...l.mask]
    : s.fixtures.filter((f) => l.target === 'all' || f.group === l.target).map((f) => f.id);
}
export function makeEntry(s: Show, kind: LibraryKind, name: string, l: Layer): LibraryEntry {
  const values: Partial<Layer> = {};
  for (const k of attributes[kind])
    if (l[k] !== undefined) Object.assign(values, { [k]: structuredClone(l[k]) });
  if (kind === 'group') {
    values.mask = selection(s, l);
    values.target = 'all';
  }
  if (kind === 'point' && !l.point) values.point = { x: 0.5, y: 1, depth: 0.5 };
  return { id: uid(), kind, name: name.trim(), values };
}
/** Keep the resolved fields for rendering, plain JSON and lossless local overrides. */
export function linkLayer(l: Layer, entry: LibraryEntry) {
  for (const k of attributes[entry.kind]) {
    if (entry.values[k] === undefined) delete l[k];
    else Object.assign(l, { [k]: structuredClone(entry.values[k]) });
  }
  l.links = { ...l.links, [entry.kind]: entry.id };
}
/** User-selected links and changes to a linked palette take precedence over
 * the arc. Snapshotting, seeding and collecting identical values use linkLayer. */
export function applyPalette(cue: Cue, layer: Layer, entry: LibraryEntry) {
  if (layer.links?.[entry.kind] === entry.id && samePalette(layer, entry)) return;
  linkLayer(layer, entry);
  if (entry.kind === 'color') editedColor(cue, layer);
}
export function unlinkLayer(l: Layer, kind: LibraryKind) {
  if (!l.links) return;
  const links = { ...l.links };
  delete links[kind];
  if (!Object.keys(links).length) delete l.links;
  else l.links = links;
}
export function syncLibrary(s: Show) {
  const map = new Map(s.library?.map((e) => [e.id, e]));
  for (const { cue, layer } of allUses(s)) {
    if (!layer.links) continue;
    for (const [key, id] of Object.entries(layer.links)) {
      const entry = map.get(id);
      if (!entry || entry.kind !== key) throw Error('Missing or mismatched palette on ' + layer.name + '.');
      applyPalette(cue, layer, entry);
    }
  }
}
/** Ordinary layer edits detach only the changed attribute family. Imported data is always checked strictly. */
export function detachEdits(s: Pick<Show, 'cues' | 'executors' | 'library'>) {
  if (!s.library?.length) return 0;
  const map = new Map(s.library.map((e) => [e.id, e]));
  let count = 0;
  for (const { layer } of allUses(s)) {
    if (!layer.links) continue;
    for (const [key, id] of Object.entries(layer.links)) {
      const entry = map.get(id);
      if (entry && entry.kind === key && !samePalette(layer, entry)) {
        unlinkLayer(layer, entry.kind);
        count++;
      }
    }
  }
  return count;
}
export function trimLibrary(list: LibraryEntry[], ids: Set<string>): LibraryEntry[] {
  return list.map((v) =>
    v.kind === 'group'
      ? { ...v, values: { ...v.values, mask: v.values.mask!.filter((id) => ids.has(id)) } }
      : v,
  );
}
