import { uid, type Layer, type Cue, type Show, groups, moves } from './model';
import { section } from './revision';
import {
  allUses,
  attributes,
  makeEntry,
  linkLayer,
  samePalette,
  unlinkLayer,
  libraryKinds,
  maxLibrary,
  type Use,
  type LibraryEntry,
  type LibraryKind,
} from './library';
import { makeLayer, palettes } from './presets';
export const pools = {
  one: 'Selected layer',
  current: 'Current cue or stack',
  range: 'Cue range',
  section: 'Same section',
  timeline: 'Timeline',
  playbacks: 'Playback bank',
  show: 'Entire show',
};
export const matches = {
  exact: 'Same values',
  lead: 'Lead layer',
  name: 'Same name',
  row: 'Same layer number',
  role: 'Same target',
  all: 'All layers',
};
export type PaletteScope = {
  pool: keyof typeof pools;
  match: keyof typeof matches;
  first: number;
  last: number;
};
export function lead(c: Cue) {
  return Math.max(
    0,
    c.layers.findIndex((l) => /^(Lead|Gather) ·/.test(l.name)),
  );
}
export function member(s: Show, slot: number, idx: number, index: number): Use {
  const executor = s.executors?.find((x) => x.slot === slot);
  if (slot && !executor) throw Error('Choose a populated playback slot.');
  const cue = (executor?.steps ?? s.cues)[idx];
  if (!cue?.layers[index]) throw Error('Choose a visible cue and layer.');
  return { executor, step: executor ? idx : undefined, cue, index, layer: cue.layers[index] };
}
export function destinations(s: Show, a: Use, entry: LibraryEntry, scope: PaletteScope) {
  if (scope.pool === 'one') return [a];
  const { pool, match, first, last } = scope;
  const range = pool === 'range' ? new Set(s.cues.slice(first - 1, last)) : undefined;
  if (
    range &&
    (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last > s.cues.length || first > last)
  )
    return [];
  return [...allUses(s)].filter((u) => {
    if (pool === 'section' && (u.executor || section(u.cue) !== section(a.cue))) return false;
    if (pool === 'current' && (a.executor ? a.executor !== u.executor : a.cue !== u.cue)) return false;
    if (
      (pool === 'timeline' && u.executor) ||
      (pool === 'playbacks' && !u.executor) ||
      (range && (u.executor || !range.has(u.cue)))
    )
      return false;
    const l = u.layer,
      r = a.layer;
    switch (match) {
      case 'row':
        return u.index === a.index;
      case 'exact':
        return entry.kind === 'group'
          ? signature('group', l) === signature('group', entry.values)
          : samePalette(l, entry);
      case 'name':
        return l.name.trim().toLowerCase() === r.name.trim().toLowerCase();
      case 'lead':
        return u.index === lead(u.cue);
      case 'role':
        return l.mask || r.mask
          ? !!l.mask &&
              !!r.mask &&
              l.mask.length === r.mask.length &&
              l.mask.every((id, i) => id === r.mask![i])
          : l.target === r.target;
      case 'all':
        return true;
    }
  });
}
export function freshName(s: Show, kind: LibraryKind, seed: string) {
  const used = new Set(s.library?.filter((e) => e.kind === kind).map((e) => e.name.trim().toLowerCase()));
  const stem = (seed.trim() || libraryKinds[kind]).slice(0, 85);
  let candidate = stem;
  for (let i = 2; used.has(candidate.toLowerCase()); i++) candidate = stem + ' ' + i;
  return candidate;
}
export function title(l: Layer, kind: LibraryKind) {
  if (kind === 'color') {
    const found = palettes.find((p) => p.colors.join() === l.colors.join());
    if (found) return found.name;
  }
  if (kind === 'move') return moves[l.movement ?? 'auto'] + ' · ' + Number(l.speed.toFixed(2)) + '×';
  if (kind === 'group' && !l.mask) return l.target === 'all' ? 'Full rig' : groups[l.target];
  return l.name.replace(/^(Lead|Gather) · /, '') + ' · ' + libraryKinds[kind];
}
// Preserve explicit fixture order. A mask supersedes its dormant role, and point key order
// varies between JSON producers. Use the same equivalence for collection and palette reuse.
function signature(kind: LibraryKind, l: Partial<Layer>) {
  if (kind === 'group' && l.mask) return JSON.stringify(l.mask);
  if (kind === 'point' && l.point) return JSON.stringify([l.point.x, l.point.y, l.point.depth]);
  return JSON.stringify(attributes[kind].map((k) => l[k]));
}
export function collect(s: Show, filter: LibraryKind | 'all' = 'all', limit = 36) {
  const uses = [...allUses(s)];
  const buckets: { kind: LibraryKind; layers: Layer[] }[] = [];
  for (const kind of ['color', 'move', 'beam', 'level', 'point', 'group'] as const) {
    if (filter !== 'all' && filter !== kind) continue;
    const by = new Map<string, Layer[]>();
    for (const { layer: l } of uses) {
      if (l.links?.[kind]) continue;
      // Turning a dynamic role into a fixed group would change future patch behavior.
      if (
        (kind === 'group' && !l.mask?.length) ||
        (kind === 'point' && !l.point) ||
        (kind === 'beam' &&
          l.zoom === undefined &&
          !l.gobo &&
          l.iris === undefined &&
          l.frost === undefined &&
          l.framing === undefined) ||
        (kind === 'move' && !l.movement && l.speed === 1 && l.travel === undefined && l.phase === undefined)
      )
        continue;
      const key = signature(kind, l);
      const list = by.get(key);
      if (list) list.push(l);
      else by.set(key, [l]);
    }
    for (const layers of by.values()) if (layers.length > 1) buckets.push({ kind, layers });
  }
  const result: LibraryEntry[] = [];
  buckets.sort((a, b) => b.layers.length - a.layers.length);
  let count = 0;
  for (const { kind, layers } of buckets) {
    if (result.length >= limit) break;
    const key = signature(kind, layers[0]);
    const existing = s.library?.find((e) => e.kind === kind && signature(kind, e.values) === key);
    if (!existing && (s.library?.length ?? 0) >= maxLibrary) continue;
    const entry = existing ?? makeEntry(s, kind, freshName(s, kind, title(layers[0], kind)), layers[0]);
    if (!existing) (s.library ??= []).push(entry);
    for (const l of layers) linkLayer(l, entry);
    count += layers.length;
    result.push(entry);
  }
  return { entries: result, count };
}
export function removeEntry(s: Show, entry: LibraryEntry) {
  for (const { layer } of allUses(s))
    if (layer.links?.[entry.kind] === entry.id) unlinkLayer(layer, entry.kind);
  s.library = s.library?.filter((e) => e.id !== entry.id);
}
export function copyEntry(s: Show, e: LibraryEntry) {
  const next = { ...structuredClone(e), id: uid(), name: freshName(s, e.kind, e.name + ' copy') };
  (s.library ??= []).push(next);
  return next;
}
/** The example starts with a curated practical group on the deck and linked peaks. */
export function seedLibrary(s: Show) {
  const layers = s.cues.map((c) => c.layers[lead(c)]);
  const first = (k: LibraryKind, name: string, l: Layer, others: Layer[] = []) => {
    const entry = makeEntry(s, k, name, l);
    (s.library ??= []).push(entry);
    for (const target of [l, ...others]) linkLayer(target, entry);
    return entry;
  };
  const wings = s.cues[5].layers.find((l) => l.target === 'wings')!;
  const snap = (slot: number) => s.executors!.find((x) => x.slot === slot)!.steps[0].layers[0];
  first('color', 'Electric horizon', layers[5], [wings, layers[10], snap(7), snap(38)]);
  first('color', 'Quiet blue', layers[0], [layers[7], snap(1)]);
  first('color', 'Rising heat', layers[3], [layers[8]]);
  first(
    'move',
    'Roof sweep',
    s.cues[5].layers.find((l) => l.target === 'truss')!,
  );
  first('beam', 'Edge light', wings);
  first('level', 'Bridge level', layers[7]);
  // A fixed selection is deliberate in this template. Dynamic roles remain available.
  first('group', 'Stage towers', wings);
  const truss = s.fixtures
    .filter((f) => f.group === 'truss' && f.enabled && f.kind === 'moving_head')
    .sort((a, b) => a.x - b.x);
  const mask = truss.filter((_, i) => i % Math.max(1, Math.floor(truss.length / 8)) === 0).map((f) => f.id);
  const key = (cue: Cue) => {
    const special = makeLayer({
      name: 'Vocal special',
      mask: [...mask],
      effect: 'solid',
      level: 0.93,
      signal: 'off',
      amount: 0,
      colors: ['#fee9c6', '#ffeac3', '#fef9ef'],
      zoom: 6,
      movement: 'hold',
      point: { x: 0.5, y: 1, depth: 0.36 },
    });
    cue.layers.push(special);
    return special;
  };
  const spots = [key(s.cues[0]), key(s.cues[7])];
  first('point', 'Vocal mark', spots[0], [spots[1]]);
  first('group', 'Vocal specials', spots[0], [spots[1]]);
  first('beam', 'Narrow special', spots[0], [spots[1]]);
  return s;
}
