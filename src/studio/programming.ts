import type { Cue, Layer, Show } from './model';
import { neutralArc } from './arcLook';
import { attributes as linkedFields, type LibraryKind } from './library';
import { layerKeys, cueKeys, fieldKept, fieldSource, sameField, type Author, type Program } from './programFields';
import { destinations, directorPreviewReason, reviewTrackingRebuild } from './trackingRebuild';

export function layerPreserves(l: Layer) {
  const keys = new Set<string>(layerKeys.filter(k => fieldKept(l,k)));
  if (l.keepColor && !l.program?.released?.includes('colors')) { keys.add('colors'); keys.add('keepColor'); }
  if (l.links) {
    keys.add('links');
    for (const key of Object.keys(l.links) as LibraryKind[])
      for (const slot of linkedFields[key] ?? []) keys.add(slot);
  }
  if (l.focusPath && !l.program?.released?.includes('focusPath')) keys.add('focusPath');
  if (l.liveOverlay) for (const k of layerKeys) keys.add(k);
  return keys;
}

export function cuePreserves(c: Cue) {
  const keys = new Set<string>(cueKeys.filter(k => fieldKept(c,k)));
  // Older projects have no edit history. Honor explicit controls without
  // assuming that a generated effect, mask or default fade is a human trim.
  if (Object.keys(c.focus).length && !c.program?.released?.includes('focus')) keys.add('focus');
  for (const k of ['marks','trigger','balance','videoCall','pixels','pixelTracks'] as const)
    if (c[k] !== undefined && !c.program?.released?.includes(k)) keys.add(k);
  if (c.arc?.locked) keys.add('layers');
  return keys;
}

function mergeFields<T extends Layer | Cue>(old: T, next: T, keep: Set<string>, author: Author) {
  // Leave fields of unknown origin uncredited when the layer has mixed authors.
  const p: Program = {};
  if (old.program?.released) p.released = [...old.program.released];
  for (const key of ('layers' in old ? cueKeys : layerKeys)) {
    if (!keep.has(key) && key !== 'layers' && (Object.hasOwn(next,key) ||
      (key.startsWith('arc.') && (next as Cue).arc))) (p.fields ??= {})[key] = author;
  }
  for (const key of keep) {
    if (key.startsWith('arc.')) {
      const arc = (next as Cue).arc ??= neutralArc();
      const part = key.slice(4);
      const value = Reflect.get((old as Cue).arc ?? neutralArc(), part);
      if (value === undefined) Reflect.deleteProperty(arc,part);
      else Reflect.set(arc,part,value);
      delete arc.reason;
    } else if (Object.hasOwn(old,key)) Reflect.set(next,key,structuredClone(Reflect.get(old,key)));
    else Reflect.deleteProperty(next,key);
    const source = fieldSource(old,key);
    if (source) (p.fields ??= {})[key] = source;
    if (old.program?.pinned?.includes(key)) (p.pinned ??= []).push(key);
  }
  next.program = p;
  return next;
}

function sameTarget(a: Layer, b: Layer) {
  if (a.mask || b.mask) return !!a.mask && !!b.mask && sameField(a,b,'mask');
  return a.target === b.target;
}

/** Match inside one cue only. Never bind an edit by layer number or silently
 * move it to a different group when the Director trades musical roles. */
export function rebuildLayers(cue: Cue, generated: Layer[], author: Author): Layer[] {
  if (cue.arc?.locked || fieldKept(cue,'layers')) return structuredClone(cue.layers);
  const fresh = generated.map(l => ({...structuredClone(l),program:{origin:author}} as Layer));
  const used = new Set<string>();
  const extras: {at:number; layer:Layer}[] = [];
  cue.layers.forEach((old,at) => {
    const keep = layerPreserves(old);
    if (!keep.size) return;
    const possible = fresh.filter(l => !used.has(l.id) && sameTarget(old,l) &&
      !cue.layers.some(other=>other!==old && other.id===l.id));
    const named = possible.filter(l => l.name === old.name);
    const match = fresh.find(l => l.id === old.id) ?? (!old.liveOverlay &&
      (named.length === 1 ? named[0] : possible.length === 1 ? possible[0] : undefined));
    const ownColors = fieldKept(old,'colors') && !old.links?.color && !old.liveOverlay &&
      !old.program?.released?.includes('keepColor') && !fieldKept(old,'keepColor');
    if (!match) {
      const copy = structuredClone(old);
      if (ownColors) copy.keepColor = true;
      extras.push({at,layer:copy});
      return;
    }
    used.add(old.id);
    if (old.liveOverlay) {
      fresh[fresh.indexOf(match)] = structuredClone(old);
      return;
    }
    // Target is part of the decision even when its author is unknown.
    keep.add('target');
    keep.add('mask');
    const result = mergeFields(old,match,keep,author);
    result.id = old.id;
    if (ownColors) result.keepColor = true;
  });
  if (extras.length + fresh.length > 24)
    throw new LayerLimit('Cannot preserve edits in ' + cue.name + '. The combined look exceeds 24 layers.');
  for (const {at,layer} of extras) fresh.splice(at,0,layer);
  return fresh;
}

class LayerLimit extends Error {}
export function protectedDesign(c: Cue) {
  if (!c.program && !c.arc?.locked && !Object.keys(c.focus).length && !c.marks && !c.trigger &&
      !c.balance && !c.videoCall && !c.pixels && !c.pixelTracks &&
      !c.layers.some(l => l.program || l.links || l.focusPath || l.liveOverlay || l.keepColor)) return false;
  return !!c.arc?.locked || !!cuePreserves(c).size || c.layers.some(l => layerPreserves(l).size > 0);
}
export function programPreviewReason(cues: readonly Cue[]) {
  return directorPreviewReason(cues) ?? (cues.some(protectedDesign)
    ? 'Preview only · Review preserved edits and keep the score before connecting output.' : undefined);
}

function retainedField(old: Layer | Cue, next: Layer | Cue, k: string) {
  return sameField(old,next,k) && (!fieldKept(old,k) ||
    (fieldKept(next,k) && fieldSource(old,k) === fieldSource(next,k)));
}

/** Keep stable IDs for move-in-black references. Incompatible boundaries
 * can still be previewed, but reviewProgram blocks the save. */
export function rebuildProgram(before: readonly Cue[], draft: Cue[], author: Author = 'director') {
  const matches = destinations(before,draft);
  const origins = new Map(matches.flatMap((to,i) => to < 0 ? [] : [[to,before[i]] as const]));
  return draft.map((generated,i) => {
    const old = origins.get(i);
    if (old?.arc?.locked) return structuredClone(old);
    const cue: Cue = {...generated, program:{origin:author}};
    if (old) cue.id = old.id;
    if (old && protectedDesign(old)) {
      const keep = cuePreserves(old);
      if (cue.arc) cue.arc = {...cue.arc};
      mergeFields(old,cue,keep,author);
      try {
        cue.layers = rebuildLayers(old, generated.layers, author);
      } catch (e) {
        if (!(e instanceof LayerLimit)) throw e;
        // If another look cannot fit, keep the original blend stack intact.
        cue.layers = structuredClone(old.layers);
      }
    } else cue.layers = generated.layers.map(l => ({...l,program:{origin:author}}));
    return cue;
  });
}

export function reviewProgram(before: readonly Cue[], after: readonly Cue[], duration: number, nextDuration: number) {
  const tracking = reviewTrackingRebuild(before,after,duration,nextDuration);
  const matches = destinations(before,after);
  const conflicts: {index:number; message:string}[] = [];
  const retained: {index:number; next:number; layers:number; fields:number; locked:boolean}[] = [];
  for (const [index,old] of before.entries()) {
    if (!protectedDesign(old)) continue;
    const next = matches[index], target = after[next];
    const problem = (reason: string) => conflicts.push({index,message:
      'Cue ' + (index+1) + ' · ' + old.name + ' at ' + old.time.toFixed(3) + ' s. ' + reason});
    if (!target || Math.abs(target.time-old.time) > .010000001) {
      problem('No matching cue at this time. Keep the original timing or review the protected fields.');
      continue;
    }
    const keys = cuePreserves(old);
    let fields = keys.size, layers = 0;
    if (old.arc?.locked) {
      if (JSON.stringify(old) !== JSON.stringify(target)) problem('The locked cue changed.');
      layers = old.layers.length;
    } else {
      for (const k of keys) if (!retainedField(old,target,k)) problem('The saved ' + k + ' would change.');
      for (const l of old.layers) {
        const saved = layerPreserves(l);
        if (!saved.size) continue;
        const out = target.layers.find(n => n.id === l.id);
        if (!out || !sameTarget(l,out)) problem('Missing target for ' + l.name + '.');
        else for (const k of saved)
          if (!retainedField(l,out,k)) problem(l.name + ' · ' + k + ' would change.');
        layers++;
        fields += saved.size;
      }
    }
    for (const m of Object.values(old.marks ?? {})) {
      if (m.from && before.some(q=>q.id===m.from) && !after.slice(0,next).some(q=>q.id===m.from))
        problem('A move-in-black source would disappear.');
    }
    retained.push({index,next,layers,fields,locked:!!old.arc?.locked});
  }
  return { tracking, retained, conflicts, ok:tracking.ok && !conflicts.length };
}

export function assertProgramKept(before: readonly Cue[], after: readonly Cue[], duration: number, nextDuration: number) {
  const review = reviewProgram(before,after,duration,nextDuration);
  const issue = review.tracking.conflicts[0] ?? review.conflicts[0];
  if (issue) throw Error(issue.message);
  return review;
}

/** Direct assistant commands can intentionally change a legacy swatch or
 * unlink a library, but may never write through an operator's saved fields. */
export function guardProgram(before: Show, after: Show) {
  function stack(cues: Cue[], next: Cue[], label: string) {
    const ids = new Map(next.map(c=>[c.id,c]));
    cues.forEach((c,i) => {
      const to = ids.get(c.id);
      function blocked(key: string, layer?: Layer): never {
        throw Error(label + ' ' + (i+1) + (layer ? ' · ' + layer.name : '') +
          ' · Protected ' + key + '. Review Sources in Cues to release it before asking the assistant.');
      }
      if (c.program) for (const k of cueKeys) {
        if (!fieldKept(c,k)) continue;
        if (!to) blocked(k);
        if (k === 'layers') {
          if (c.layers.map(l=>l.id).some((id,j)=>to.layers[j]?.id!==id) ||
              to.layers.length!==c.layers.length) blocked('layer order');
        } else if (!retainedField(c,to,k)) blocked(k);
      }
      for (const l of c.layers) {
        if (!l.program) continue;
        const kept = layerKeys.filter(k=>fieldKept(l,k));
        if (!kept.length) continue;
        const layer = to?.layers.find(x=>x.id===l.id);
        if (!layer || !sameTarget(l,layer)) blocked(kept[0],l);
        for (const k of kept) if (!retainedField(l,layer,k)) blocked(k,l);
      }
    });
  }
  stack(before.cues,after.cues,'Cue');
  for (const x of before.executors ?? [])
    stack(x.steps, after.executors?.find(y=>y.id===x.id)?.steps ?? [],'Playback ' + x.slot + ' · Step');
}
