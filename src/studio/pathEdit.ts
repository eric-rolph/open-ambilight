import { eligible } from './followRoute';
import { isHousePath } from './aerial';
import { clamp, type Fixture, type Show, type Layer, type Cue } from './model';
import { makeLayer } from './presets';
import { fieldKept, recordEdits } from './programFields';
import { keyedMovement, layerPreserves } from './programming';
import { movementPriority } from './heads';
import { pathMover, sampleFocusPath, validateFocusPath, type FocusPath, type FocusKey } from './focusPath';

export type PathAddress = { cue: number; layer: number };
export type PathCapture = { path: FocusPath; ids: string[] };
export const endOf = (p: FocusPath) => p.keys[p.keys.length - 1].time;
export const cueWindow = (s: Show, i: number) => (s.cues[i + 1]?.time ?? s.duration) - s.cues[i].time;
export const rounded = (n: number) => +n.toFixed(5);

export function readFocusFile(text: string) {
  if (text.length > 128 * 1024) throw Error('Choose a focus path file under 128 KB.');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw Error('Choose a valid focus path JSON file.');
  }
  if (data?.format !== 'open-ambilight/focus-path/1')
    throw Error('Choose a Focus paths or Followspot export.');
  validateFocusPath(data.path);
  return data.path as FocusPath;
}
export function editPathKey(path: FocusPath, index: number, patch: Partial<FocusKey>): FocusPath {
  const keys = path.keys.slice();
  if (!keys[index]) throw Error('Select a key first.');
  keys[index] = { ...keys[index], ...patch };
  const next = { ...path, keys };
  validateFocusPath(next);
  return next;
}
export function insertPathKey(path: FocusPath, time: number, point?: { x: number; depth: number }) {
  if (path.keys.length >= 128) throw Error('Remove a key before adding another. A path holds 128 keys.');
  if (!Number.isFinite(time) || time <= 0 || time > 3600)
    throw Error('Choose a time after the first key, up to one hour.');
  const at = rounded(time);
  const keys = path.keys.slice();
  const i = keys.findIndex((k) => k.time >= at);
  const index = i < 0 ? keys.length : i;
  if (keys.some((k) => Math.abs(k.time - at) < 0.01 - 1e-9))
    throw Error('Choose an empty time at least 0.01 s from another key.');
  const { x, y, depth } = sampleFocusPath(path, at);
  keys.splice(index, 0, { time: at, x, y, depth, curve: keys[index - 1].curve, ...point });
  const next = { ...path, keys };
  validateFocusPath(next);
  return { path: next, index };
}
export function removePathKey(path: FocusPath, i: number): FocusPath {
  if (path.keys.length <= 2 || !path.keys[i]) throw Error('A path needs at least two keys.');
  const keys = path.keys.filter((_, j) => i !== j);
  if (!i) keys[0] = { ...keys[0], time: 0 };
  const next = { ...path, keys };
  validateFocusPath(next);
  return next;
}
export function fitPath(path: FocusPath, duration: number): FocusPath {
  if (!Number.isFinite(duration) || duration > 3600 || duration < 0.01)
    throw Error('Choose a duration between 0.01 and 3,600 seconds.');
  const keys = path.keys.map((k) => ({ ...k, time: rounded((k.time / endOf(path)) * duration) }));
  const next = { ...path, keys };
  validateFocusPath(next);
  return next;
}
export function layerHeads(fixtures: Fixture[], layer: Layer) {
  const ids = layer.mask && new Set(layer.mask);
  return fixtures.filter(
    (f) => eligible(f) && (ids ? ids.has(f.id) : layer.target === 'all' || layer.target === f.group),
  );
}
export function pathTargets(s: Show, { cue, layer }: PathAddress) {
  const c = s.cues[cue],
    l = c.layers[layer];
  const heads = layerHeads(s.fixtures, l);
  const overrides = new Set<string>();
  for (const other of c.layers.slice(0, layer)) {
    if (!other.enabled || !other.level || !other.focusPath?.active || isHousePath(other.movement)) continue;
    for (const f of layerHeads(s.fixtures, other)) overrides.add(f.id);
  }
  const pinned = heads.filter((f) => Object.hasOwn(c.focus, f.id));
  const available = heads.filter((f) => !Object.hasOwn(c.focus, f.id) && !overrides.has(f.id));
  return { heads, pinned, available, covered: heads.length - pinned.length - available.length };
}
export function choosePathLayer(s: Show, cue: number, current?: number) {
  const layers = s.cues[cue].layers;
  const valid = (l: Layer) =>
    l.enabled && l.level > 0 && !isHousePath(l.movement) && layerHeads(s.fixtures, l).length > 0;
  if (current != null && layers[current] && (layers[current].focusPath || valid(layers[current])))
    return current;
  const existing = layers.findIndex((l) => l.focusPath);
  const suitable = existing >= 0 ? existing : layers.findIndex(valid);
  return suitable >= 0 ? suitable : 0;
}
export function replacePath(s: Show, where: PathAddress, path: FocusPath | undefined) {
  const c = s.cues[where.cue],
    l = c.layers[where.layer];
  if (path) validateFocusPath(path);
  if (path?.active && isHousePath(l.movement))
    throw Error('Choose a stage layer. Audience movements stay in preview.');
  if (path?.active && (!l.enabled || !l.level)) throw Error('Choose a layer with an enabled light level.');
  if (path?.active && !pathTargets(s, where).available.length)
    throw Error(
      'Choose a layer with available moving heads. Check its mask, individual focus and higher paths.',
    );
  const layers = c.layers.slice();
  const next = { ...l };
  if (path) next.focusPath = path;
  else delete next.focusPath;
  layers[where.layer] = next;
  return replacePathCue(s, where.cue, { ...c, layers });
}
export function replacePathCue(s: Show, i: number, cue: Cue): Show {
  const cues = s.cues.slice();
  cues[i] = cue;
  return { ...s, cues };
}

/** A higher path can override a lower one without changing a single key on
 * that layer. Compare only the heads the proposed path could actually take. */
export function checkGeneratedPath(s: Show, where: PathAddress) {
  const cue = s.cues[where.cue];
  const layer = cue.layers[where.layer];
  if (cue.arc?.locked || fieldKept(cue, 'layers') || layerPreserves(layer).has('focusPath'))
    throw Error('Protected focus path or cue. Review Keep in Cues → Sources, or edit the path by hand.');
  // Inspect the current winning layer per affected head, including ties
  // resolved by topmost layer. Masked or pinned heads are left alone.
  const rows = cue.layers.filter(l => l.enabled && l.level).map(l =>
    ({ l, mask: l.mask && new Set(l.mask), keep: layerPreserves(l) }));
  for (const head of pathTargets(s, where).available) {
    if (!pathMover(head)) continue;
    let best = 0, chosen: (typeof rows)[number] | undefined;
    for (const row of rows) {
      const { l, mask } = row;
      if (mask ? !mask.has(head.id) : l.target !== 'all' && l.target !== head.group) continue;
      const score = movementPriority(l);
      if (score > best) { best = score; chosen = row; }
    }
    if (!chosen) continue;
    const { l, keep } = chosen;
    const explicit = l.movement && l.movement !== 'auto';
    const fields = l.focusPath?.active ? ['focusPath'] : [
      ...(l.point && !isHousePath(l.movement) ? ['point'] : []),
      ...(explicit ? ['movement'] : l.point ? [] : ['effect']),
      ...(keyedMovement(l, head) ? ['choreography'] : []),
    ];
    const field = fields.find(k => keep.has(k));
    if (field) throw Error('A protected ' + field + ' on ' + l.name + ' already controls ' + head.name + '.');
  }
}

/** Attribute each draft operation separately so undo, redo and a mix of
 * hand edits and model suggestions retain the author of each final path. */
export function editProgramPath(
  s: Show, where: PathAddress, path: FocusPath | undefined, author: 'operator' | 'assistant' | 'template',
) {
  if (author === 'assistant') checkGeneratedPath(s, where);
  const next = replacePath(s, where, path);
  recordEdits({ cues: [s.cues[where.cue]] }, { cues: [next.cues[where.cue]] }, author);
  return next;
}
export function capturedPathLayer(s: Show, i: number, { ids, path }: PathCapture) {
  validateFocusPath(path);
  const cue = s.cues[i];
  if (cue.layers.length >= 24)
    throw Error('Make room for a Followspot layer or import the path onto an existing layer.');
  const selected = new Set(ids);
  const mask = s.fixtures.filter((f) => selected.has(f.id) && eligible(f)).map((f) => f.id);
  if (!mask.length || mask.length !== selected.size)
    throw Error('The assigned heads have changed. Check Followspot routing.');
  // Above the black base, the existing layers paint exactly their original values.
  // Append to keep Song arc palette slots stable. No fixture assignment is removed.
  const layer = makeLayer({
    name: 'Followspot path',
    program: { origin: 'operator' },
    mask,
    effect: 'solid',
    blend: 'add',
    colors: ['#000000', '#000000', '#000000'],
    keepColor: true,
    inheritMotion: true,
    level: 1,
    amount: 0,
    signal: 'off',
    focusPath: path,
  });
  return replacePathCue(s, i, { ...cue, layers: [...cue.layers, layer] });
}

// A path takes the time of its own cue. Prevent an imported beat or a
// near-coincident key from pushing another key out of chronological order.
export function dragKeyTime(path: FocusPath, index: number, seconds: number) {
  if (!index) return 0;
  const a = path.keys[index - 1].time + 0.010001;
  const b = index + 1 === path.keys.length ? 3600 : path.keys[index + 1].time - 0.010001;
  return b > a ? clamp(rounded(seconds), a, b) : path.keys[index].time;
}

// The festival opening puts six widely spaced specials on the crossing.
// The rest of the truss carries the musical look so it stays visible during
// a path edit. Isolated to the built-in 400-fixture example.
export function festivalPaths(rig: Show) {
  const truss = rig.fixtures.filter((f) => f.group === 'truss' && eligible(f));
  if (truss.length !== 96) throw Error('Choose the festival patch for this study.');
  const mask = [3, 11, 20, 75, 84, 92].map((i) => truss[i].id);
  rig.name = 'Nightfall · The crossing';
  const c = rig.cues[0];
  c.name = 'Walk on';
  // The generic festival opening fades up from darkness. This cue is a
  // rehearsal for the full crossing, including the first entrance.
  delete c.arc;
  delete c.balance;
  c.fade = 0;
  c.layers = [
    makeLayer({
      name: 'Vocal special',
      mask,
      target: 'truss',
      movement: 'hold',
      effect: 'solid',
      signal: 'off',
      zoom: 7,
      level: 1,
      colors: ['#ffecbc', '#f6c082', '#fff9df'],
    }),
    makeLayer({
      name: 'Indigo fan',
      target: 'truss',
      effect: 'wash',
      amount: 0.12,
      movement: 'fan',
      travel: 0.72,
      level: 0.83,
      speed: 0.48,
      zoom: 4.5,
      colors: ['#6375fc', '#ac6cf4', '#5075ff'],
    }),
    makeLayer({
      name: 'Copper wings',
      target: 'wings',
      effect: 'wash',
      movement: 'wave',
      travel: 0.48,
      speed: 0.48,
      zoom: 6,
      amount: 0.13,
      level: 0.98,
      colors: ['#f78b44', '#fa4275', '#ffd48b'],
    }),
    makeLayer({
      name: 'Rim light',
      target: 'rim',
      effect: 'cascade',
      signal: 'treble',
      amount: 0.1,
      level: 0.92,
      colors: ['#63c6ff', '#3150dd', '#bb76ff'],
    }),
    makeLayer({
      name: 'Embers',
      target: 'center',
      effect: 'constellation',
      signal: 'off',
      speed: 0.46,
      level: 0.77,
      colors: ['#ffb476', '#d34832', '#7755d5'],
    }),
    makeLayer({
      name: 'Sandstone',
      target: 'floor',
      effect: 'wash',
      movement: 'hold',
      amount: 0.1,
      level: 0.85,
      speed: 0.44,
      colors: ['#7854fa', '#3648ff', '#c351ff'],
    }),
  ];
  return rig;
}
