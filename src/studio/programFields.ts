import type { Cue, Layer, Show } from './model';
import { clearArcExplanation, neutralArc, type ArcLook } from './arcLook';

export type Author = 'operator' | 'assistant' | 'director' | 'template';
export interface Program {
  /** Default author of a newly created item. Omitted on older and imported material. */
  origin?: Author;
  fields?: Record<string, Author>;
  pinned?: string[];
  released?: string[];
}

export const layerKeys = [
  'name', 'enabled', 'target', 'mask', 'effect', 'colors', 'level', 'speed', 'spread', 'signal', 'amount',
  'blend', 'phaser', 'movement', 'travel', 'phase', 'zoom', 'focusDistance', 'iris', 'frost', 'framing',
  'strobe', 'panSpin', 'tiltSpin', 'gobo', 'point', 'focusPath', 'choreography', 'links', 'inheritMotion',
  'keepColor', 'liveOverlay',
] as const satisfies readonly (keyof Layer)[];
export const arcKeys = ['arc.level','arc.motion','arc.width','arc.palette','arc.shape','arc.locked'] as const;
export const cueKeys = [
  'name', 'notes', 'time', 'fade', 'focus', 'transition', 'trigger', 'marks', 'balance', 'pixels',
  'pixelTracks', 'videoCall', 'callNumber', 'recipes', 'assert', 'kinetic', 'twilight', 'wallMix', 'projection', 'layers', ...arcKeys,
] as const;

type Item = Pick<Cue, 'program'>;
const authors = new Set(['operator','assistant','director','template']);
/** Call only at the factory boundary, never on restored or imported shows. */
export function templateSources(show: Show) {
  for (const stack of [show.cues, ...(show.executors ?? []).map(x=>x.steps)]) for (const cue of stack) {
    for (const item of [cue,...cue.layers]) {
      (item.program ??= {}).origin ??= 'template';
    }
  }
}
export function validateProgram(p: Program | undefined, cue: boolean) {
  if (p === undefined) return;
  const keys = new Set<string>(cue ? cueKeys : layerKeys);
  const valid = (list?: string[]) => list === undefined || (Array.isArray(list) &&
    list.length <= keys.size && new Set(list).size === list.length && list.every(k => keys.has(k)));
  if (!p || typeof p !== 'object' || Object.getPrototypeOf(p) !== Object.prototype ||
      Object.keys(p).some(k => !['origin','fields','pinned','released'].includes(k)) ||
      (p.origin !== undefined && !authors.has(p.origin)) ||
      (p.fields !== undefined && (!p.fields || typeof p.fields !== 'object' ||
        Object.getPrototypeOf(p.fields) !== Object.prototype ||
        Object.entries(p.fields).some(([k,v]) => !keys.has(k) || !authors.has(v)))) ||
      !valid(p.pinned) || !valid(p.released) || p.pinned?.some(k => p.released?.includes(k)))
    throw Error('Invalid programming source or protection policy.');
}
export function fieldSource(item: Item, key: string): Author | undefined {
  const p = item.program;
  if (!p) return;
  if (p.fields && Object.hasOwn(p.fields,key)) return p.fields[key];
  // An untouched, optional control has no author. An intentional removal
  // has an explicit field entry and must survive subsequent regeneration.
  const present = key.startsWith('arc.')
    ? (item as Cue).arc && Object.hasOwn((item as Cue).arc!,key.slice(4))
    : Object.hasOwn(item,key) && Reflect.get(item,key) !== undefined;
  return present ? p.origin : undefined;
}
export function fieldKept(item: Item, key: string) {
  const p = item.program;
  return !!p?.pinned?.includes(key) || (fieldSource(item,key) === 'operator' && !p?.released?.includes(key));
}
export function fieldValue(item: Layer | Cue, k: string) {
  if (k.startsWith('arc.')) return ((item as Cue).arc ?? neutralArc())[k.slice(4) as keyof ArcLook];
  return Reflect.get(item,k);
}
export function scoreArc(cue: Cue, proposal: ArcLook) {
  const result = {...proposal};
  for (const k of arcKeys) if (fieldKept(cue,k)) {
    const v = fieldValue(cue,k), prop = k.slice(4);
    if (v !== Reflect.get(result,prop)) clearArcExplanation(result);
    if (v === undefined) Reflect.deleteProperty(result,prop);
    else Reflect.set(result,prop,v);
  }
  return result;
}
export function sameField(before: Layer | Cue, after: Layer | Cue, key: string) {
  const a = fieldValue(before,key), b = fieldValue(after,key);
  return a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));
}

function removePolicy(item: Item, policy: 'released' | 'pinned', key: string) {
  const p = item.program;
  if (!p?.[policy]?.includes(key)) return;
  p[policy] = p[policy]!.filter(k => k !== key);
  if (!p[policy]!.length) delete p[policy];
}
export function setKept(item: Item, key: string, keep: boolean) {
  const p: Program = item.program ??= {};
  removePolicy(item,'pinned',key);
  removePolicy(item,'released',key);
  if (!keep || fieldSource(item,key) !== 'operator') {
    const list = keep ? 'pinned' : 'released';
    (p[list] ??= []).push(key);
  }
  if (!Object.keys(p).length) delete item.program;
}

function changed(item: Item, key: string, author: Author) {
  // A cloned layer or palette edit may still share the previous policy.
  if (item.program) item.program = structuredClone(item.program);
  const p: Program = item.program ??= {};
  (p.fields ??= {})[key] = author;
  if (author === 'operator') removePolicy(item,'released',key);
}

/** Diff committed values once, outside the frame loop. IDs are scoped to the
 * stack and cue. Undo/redo and imports replay their own metadata verbatim. */
export function recordEdits(before: Pick<Show,'cues'|'executors'>, after: Pick<Show,'cues'|'executors'>, author: Author) {
  function stack(original: Cue[], cues: Cue[]) {
    const byId = new Map(original.map(c => [c.id,c]));
    for (const cue of cues) {
      const old = byId.get(cue.id);
      if (!old) {
        cue.program = { origin: author, ...(author === 'operator' ? { released: ['layers'] } : {}) };
        for (const l of cue.layers) l.program = { origin: author };
        continue;
      }
      for (const k of cueKeys) {
        if (k === 'layers') continue;
        if (!sameField(old,cue,k)) changed(cue,k,author);
      }
      const layers = new Map(old.layers.map(l => [l.id,l]));
      // Removing or reordering a blend stack has meaning even without a
      // surviving field edit. Adding a look by itself leaves its peers open.
      const order = cue.layers.filter(l => layers.has(l.id));
      if (old.layers.some((l,i) => order[i]?.id !== l.id)) changed(cue,'layers',author);
      for (const layer of cue.layers) {
        const prev = layers.get(layer.id);
        if (!prev) layer.program = { origin: author };
        else for (const k of layerKeys) if (!sameField(prev,layer,k)) changed(layer,k,author);
      }
    }
  }
  stack(before.cues,after.cues);
  const slots = new Map(before.executors?.map(x => [x.id,x.steps]));
  for (const x of after.executors ?? []) stack(slots.get(x.id) ?? [], x.steps);
}
