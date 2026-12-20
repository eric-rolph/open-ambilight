import type { Cue, Layer, Show, Fixture } from './model';
import { rowAttributes, trackedSource, settledInstruction, instruction, type TrackingRow, type Attribute } from './tracking';
import { sameTrackedValue } from './trackingRange';
import { isWheel } from './goboSlots';
import { isNative } from './nativeFrame';
import { neutralArc } from './arcLook';
import { attributes as linkedFields, type LibraryKind } from './library';
import { layerKeys, cueKeys, fieldKept, fieldSource, sameField, type Author, type Program } from './programFields';
import { destinations, directorPreviewReason, reviewTrackingRebuild } from './trackingRebuild';
import { isHousePath } from './aerial';
import { pathMover } from './focusPath';
import { isLamp, movementPriority, pathFor } from './heads';
import { pixelInput, pixelKind, pixelOn } from './pixelLook';
import { resolveSequence, type Executor } from './executors';
import { checkAccentPatch } from './cadAccents';

// Earlier show files can contain explicit zeroes and disabled states without
// a field author. Keep them until released. Factory shows have templateSources.
const optionalLayerControls = ['focusPath','strobe','panSpin','tiltSpin'] as const;
const optionalCueControls = ['marks','trigger','balance','videoCall','pixels','pixelTracks',
  'kinetic','twilight','wallMix','projection'] as const;

export function layerPreserves(l: Layer) {
  const keys = new Set<string>(layerKeys.filter(k => fieldKept(l,k)));
  if (l.keepColor && !l.program?.released?.includes('colors')) { keys.add('colors'); keys.add('keepColor'); }
  if (l.links) {
    keys.add('links');
    for (const key of Object.keys(l.links) as LibraryKind[])
      for (const slot of linkedFields[key] ?? []) keys.add(slot);
  }
  for (const k of optionalLayerControls)
    if (l[k] !== undefined && !fieldSource(l,k) && !l.program?.released?.includes(k)) keys.add(k);
  if (l.liveOverlay) for (const k of layerKeys) keys.add(k);
  return keys;
}

export function cuePreserves(c: Cue) {
  const keys = new Set<string>(cueKeys.filter(k => fieldKept(c,k)));
  // Older projects have no edit history. Honor explicit controls without
  // assuming that a generated effect, mask or default fade is a human trim.
  if (Object.keys(c.focus).length && !fieldSource(c,'focus') && !c.program?.released?.includes('focus')) keys.add('focus');
  for (const k of optionalCueControls)
    if (c[k] !== undefined && !fieldSource(c,k) && !c.program?.released?.includes(k)) keys.add(k);
  // A regenerated score does not recreate the existing programmer pools or
  // external cue addresses. Keep adopted links until explicitly released,
  // even when the original author was the assistant.
  for (const k of ['recipes','callNumber'] as const)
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

// The Director appends the current palette to these generated roles.
// An operator name, another target or a second candidate is not an identity.
export function paletteRole(name: string) {
  return /^(Lead|Gather) · /u.exec(name)?.[1];
}

/** Match inside one cue only. Never bind an edit by layer number or silently
 * move it to a different group when the Director trades musical roles. */
export function rebuildLayers(cue: Cue, generated: Layer[], author: Author, resolved?: Map<Layer, Layer>): Layer[] {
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
    const role = author === 'director' && fieldSource(old,'name') === 'director' && paletteRole(old.name);
    const byRole = role && !named.length &&
      cue.layers.filter(l => sameTarget(old,l) && paletteRole(l.name) === role).length === 1
      ? possible.filter(l => paletteRole(l.name) === role) : [];
    const match = fresh.find(l => l.id === old.id) ?? (!old.liveOverlay &&
      (named.length === 1 ? named[0] : byRole.length === 1 ? byRole[0] :
        possible.length === 1 ? possible[0] : undefined));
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
  // A merged layer may have inherited an existing ID. Retain its identity
  // before inserting unmatched protected layers at their original positions.
  if (resolved) generated.forEach((layer, index) => resolved.set(layer, fresh[index]));
  for (const {at,layer} of extras) fresh.splice(at,0,layer);
  return fresh;
}

class LayerLimit extends Error {}
export function protectedDesign(c: Cue) {
  if (!c.program && !c.arc?.locked && !Object.keys(c.focus).length && !c.recipes && !c.callNumber &&
      !optionalCueControls.some(k => c[k] !== undefined) &&
      !c.layers.some(l => l.program || l.links || l.liveOverlay || l.keepColor ||
        optionalLayerControls.some(k => l[k] !== undefined))) return false;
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

export function reviewProgram(before: readonly Cue[], after: readonly Cue[], duration: number, nextDuration: number, fixtures?: readonly Fixture[]) {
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
      const conflict = fixtures && accentConflict(old, target, fixtures);
      if (conflict) problem(conflict);
    }
    for (const m of Object.values(old.marks ?? {})) {
      if (m.from && before.some(q=>q.id===m.from) && !after.slice(0,next).some(q=>q.id===m.from))
        problem('A move-in-black source would disappear.');
    }
    retained.push({index,next,layers,fields,locked:!!old.arc?.locked});
  }
  return { tracking, retained, conflicts, ok:tracking.ok && !conflicts.length };
}

export function assertProgramKept(before: readonly Cue[], after: readonly Cue[], duration: number, nextDuration: number, fixtures?: readonly Fixture[]) {
  const review = reviewProgram(before,after,duration,nextDuration,fixtures);
  const issue = review.tracking.conflicts[0] ?? review.conflicts[0];
  if (issue) throw Error(issue.message);
  return review;
}

// Compile masks once per review. A selected bank can include thousands of IDs.
function coverage() {
  const masks = new Map<Layer, Set<string>>();
  return (l: Layer, f: Fixture) => {
    if (!l.enabled) return false;
    if (!l.mask) return l.target === 'all' || l.target === f.group;
    let ids = masks.get(l);
    if (!ids) masks.set(l, ids = new Set(l.mask));
    return ids.has(f.id);
  };
}
type Covers = ReturnType<typeof coverage>;

// Preserving the field on its layer is insufficient when a generated layer
// above it takes control, or a suppressed command becomes the new winner.
// In targetPose the first matching declaration in UI order wins per field.
const accents = ['panSpin', 'tiltSpin', 'strobe'] as const;
type RigChange = { proposed: ReadonlyMap<string, Fixture>; added: readonly Fixture[] };
function accentConflict(cue: Cue, next: Cue | undefined, fixtures: readonly Fixture[],
  rig?: RigChange, playback?: { before: Executor; after?: Executor }) {
  const covers = coverage();
  const locked = cue.arc?.locked || fieldKept(cue, 'layers');
  for (const field of accents) {
    const sources = cue.layers.filter(l => l[field] !== undefined);
    const kept = new Map(sources.filter(l => locked || layerPreserves(l).has(field)).map(l => [l.id, l]));
    if (!kept.size) continue;
    const projected = next?.layers.filter(l => l[field] !== undefined) ?? [];
    // A parked addition can pick up a group instruction as soon as it is
    // enabled. Existing protected layers must not silently gain receivers.
    if (rig) for (const f of rig.added) {
      const winner = projected.find(l => l.level && covers(l, f));
      if (winner && kept.has(winner.id))
        return winner.name + ' · Protected ' + field + ' would extend to ' + f.name +
          '. Choose another group, limit the layer to the existing fixtures or release the field in Sources.';
    }
    for (const f of fixtures) {
      const target = rig ? rig.proposed.get(f.id) : f;
      const before = sources.find(l => l.level && covers(l, f));
      const after = target && projected.find(l => l.level && covers(l, target));
      const owner = (before && kept.get(before.id)) || (after && kept.get(after.id));
      if (!owner) continue;
      const issue = owner.name + ' · Protected ' + field + ' on ' + f.name + ' would change. ';
      if (playback) {
        const weight = (x?: Executor) => x?.motion && x.trackingPriority === undefined ? x.level : 0;
        const from = weight(playback.before), to = weight(playback.after);
        // The discrete shutter switches at halfway. Tube and spin are
        // continuous and a different fader can expose the underlying look.
        const continuous = field !== 'strobe' || f.personality?.channels.some(ch => ch.role === 'beamDimmer') ||
          target?.personality?.channels.some(ch => ch.role === 'beamDimmer') || owner.strobe?.tube !== undefined;
        if (continuous ? from !== to : (from >= .5) !== (to >= .5))
          return issue + 'Check playback motion, level and tracking mode.';
      }
      if (!target) return issue + 'The fixture would be removed.';
      if (before && after && before.id === after.id && retainedField(before, after, field)) continue;
      return issue + (before?.name ?? 'Default') + ' → ' + (after?.name ?? 'Default') +
        '. Check layer order, targets and levels or release the field in Sources.';
    }
  }
}

/** A focus path supersedes the movement figure, but leaves its dimmer,
 * hue and optics available. A hold or inherited move has no keyed travel. */
export function keyedMovement(l: Layer, f: Fixture) {
  if (l.focusPath?.active && pathMover(f) && !isHousePath(l.movement)) return false;
  if (pathFor(l, f) === 'hold' || (l.point && (!l.movement || l.movement === 'auto'))) return false;
  return !!l.choreography?.keys.some(k => k.travel !== undefined || k.phase !== undefined || k.spread !== undefined);
}

// Match targetPose's back-to-front ties without sampling a particular beat.
// A dark key is still part of the move. Only a zero base level removes it.
const optics = ['zoom', 'iris', 'frost'] as const;
function animationOwners(c: Cue, f: Fixture, covers: Covers) {
  let best = 0, move: Layer | undefined;
  const lenses: Partial<Record<typeof optics[number], Layer>> = {};
  if (f.optic !== 'hybrid' && (isLamp(f) || f.optic)) {
    for (const l of c.layers) {
      if (!l.level || !covers(l, f)) continue;
      const score = movementPriority(l, !l.focusPath?.active || pathMover(f));
      if (score > best) { best = score; move = l; }
      for (const key of optics)
        if (!lenses[key] && (l[key] !== undefined || l.choreography?.keys.some(k => k[key] !== undefined)))
          lenses[key] = l;
    }
  }
  const saved = Object.hasOwn(c.focus, f.id);
  const path = move?.focusPath?.active && pathMover(f) && !isHousePath(move.movement);
  const focusPath = path && !saved ? move : undefined;
  const motion = move && !path && keyedMovement(move, f) &&
    !(saved && (move.point || !move.movement || move.movement === 'auto' || isHousePath(move.movement)))
    ? move : undefined;
  return { focusPath, motion, lenses };
}

function usesLayerColor(c: Cue, f: Fixture, l: Layer) {
  const bank = pixelInput(f);
  return l.liveOverlay || !bank || !(pixelOn(c, bank) ?? pixelOn(c, pixelKind(bank)));
}

function protectedInput(c: Cue, f: Fixture, attr: Attribute, covers: Covers) {
  const k = attr.startsWith('cell:') ? attr.split(':')[2] : attr;
  const axis = k === 'pan' || k === 'tilt';
  if (axis && fieldKept(c,'focus') && Object.hasOwn(c.focus,f.id)) return 'focus';
  const keys = axis ? ['point','movement'] : isWheel(attr) ? ['gobo'] :
    isNative(attr) ? ['framing'] : k === 'color' ? ['colors'] : [k];
  for (const l of c.layers) {
    if (!covers(l,f)) continue;
    const key = keys.find(key=>fieldKept(l,key));
    if (key) return key;
    if ((k === 'level' || k === 'color') && l.level && fieldKept(l, 'choreography') &&
        usesLayerColor(c, f, l) && l.choreography?.keys.some(p => p[k === 'level' ? 'level' : 'hue'] !== undefined))
      return 'choreography';
  }
  if (axis || k === 'zoom' || k === 'iris' || k === 'frost') {
    const { focusPath, motion, lenses } = animationOwners(c, f, covers);
    if (axis && focusPath && fieldKept(focusPath, 'focusPath')) return 'focusPath';
    if (axis && motion && fieldKept(motion, 'choreography')) return 'choreography';
    if (!axis) {
      const lens = lenses[k];
      if (lens && fieldKept(lens, 'choreography') &&
          lens.choreography?.keys.some(p => p[k] !== undefined)) return 'choreography';
    }
  }
}

// A new cue focus or a higher-priority layer can suppress a kept path or
// lens curve even if its original keys and mask are byte-for-byte intact.
function guardAnimation(c: Cue, next: Cue, fixtures: Fixture[], blocked: (k: string, l: Layer) => never) {
  const kept = c.layers.filter(l => l.enabled && l.level && (
    (l.focusPath?.active && fieldKept(l, 'focusPath')) || (l.choreography && fieldKept(l, 'choreography'))));
  if (!kept.length) return;
  const covers = coverage();
  for (const f of fixtures) {
    if (!kept.some(l => covers(l, f))) continue;
    const a = animationOwners(c, f, covers), b = animationOwners(next, f, covers);
    if (a.focusPath && fieldKept(a.focusPath, 'focusPath') && a.focusPath.id !== b.focusPath?.id)
      blocked('focusPath', a.focusPath);
    if (a.motion && fieldKept(a.motion, 'choreography') && a.motion.id !== b.motion?.id)
      blocked('choreography', a.motion);
    for (const key of optics) {
      const lens = a.lenses[key];
      if (lens && lens.id !== b.lenses[key]?.id && fieldKept(lens, 'choreography') &&
          lens.choreography?.keys.some(k => k[key] !== undefined)) blocked('choreography', lens);
    }
    for (const l of kept) {
      if (!covers(l, f) || !fieldKept(l, 'choreography') ||
          !l.choreography?.keys.some(k => k.level !== undefined || k.hue !== undefined)) continue;
      const to = next.layers.find(row => row.id === l.id);
      if (usesLayerColor(c, f, l) && (!to?.enabled || !to.level || !usesLayerColor(next, f, to)))
        blocked('choreography', l);
    }
  }
}

/** A new override may start long before the layer it obscures. Scan only
 * sparse lanes which are active in the proposal, including cell overrides. */
function guardOverrides(before: Cue[], after: Cue[], fixtures: Fixture[]) {
  if (!after.some(c=>c.tracking) || !before.some(c=>c.program || c.layers.some(l=>l.program))) return;
  const original = new Map(before.map((c,i)=>[c.id,i]));
  const covers = coverage();
  const patch = new Map(fixtures.map((f,i)=>[f.id,{f,n:i+1}]));
  const active = new Map<string,TrackingRow>();
  for (const cue of after) {
    for (const [id,row] of Object.entries(cue.tracking ?? {})) {
      const values=active.get(id) ?? {};
      for (const attr of rowAttributes(row)) {
        if (row[attr]?.value == null) delete values[attr];
        else Object.assign(values,{[attr]:settledInstruction(row[attr]!)});
      }
      if (rowAttributes(values).length) active.set(id,values);
      else active.delete(id);
    }
    const i=original.get(cue.id);
    if (i===undefined) continue;
    const old=before[i];
    if (!old.program?.fields && !old.program?.pinned && old.program?.origin!=='operator' &&
        !old.layers.some(l=>l.program?.fields || l.program?.pinned || l.program?.origin==='operator')) continue;
    for (const [id,row] of active) {
      const unit=patch.get(id);
      if (!unit) continue;
      for (const attr of rowAttributes(row)) {
        const key=protectedInput(old,unit.f,attr,covers);
        // A path plays only in its own cue. Subsequent holds keep its last sample.
        if (key && !sameTrackedValue(trackedSource(before,i,id,attr), instruction(cue,id,attr) ?? row[attr]))
          throw Error('Protected '+key+' in cue '+(i+1)+' would be overridden by '+attr+
            ' on fixture '+unit.n+'. Use a cue-only move or release the field in Sources.');
      }
    }
  }
}

/** Direct assistant commands can intentionally change a legacy swatch or
 * unlink a library, but may never write through an operator's saved fields. */
type ProgramSnapshot = Pick<Show,'cues'|'executors'> & Partial<Pick<Show,'fixtures'>>;
export function guardProgram(before: ProgramSnapshot, after: ProgramSnapshot) {
  let rig: RigChange | undefined;
  if (before.fixtures && after.fixtures && before.fixtures !== after.fixtures) {
    const original = new Set(before.fixtures.map(f => f.id));
    const proposed = new Map(after.fixtures.map(f => [f.id, f]));
    rig = { proposed, added: after.fixtures.filter(f => !original.has(f.id)) };
    // A multi-step draft can move a receiver out of a group, swap its
    // personality and put it back. Check the end result against the source.
    checkAccentPatch({ ...before, fixtures: before.fixtures }, proposed);
  }
  function stack(cues: Cue[], next: Cue[], label: string, playback?: { before: Executor; after?: Executor }) {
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
      if (before.fixtures) {
        if (to) guardAnimation(c, to, before.fixtures, blocked);
        const conflict = playback?.before.trackingPriority === undefined &&
          accentConflict(c, to, before.fixtures, rig, playback);
        if (conflict) throw Error(label + ' ' + (i + 1) + ' · ' + conflict);
      }
    });
  }
  stack(before.cues,after.cues,'Cue');
  if (before.fixtures) guardOverrides(before.cues,after.cues,before.fixtures);
  for (const x of before.executors ?? []) {
    const y = after.executors?.find(y => y.id === x.id);
    const source = resolveSequence(x, before.executors!);
    const target = y && resolveSequence(y, after.executors!);
    stack(source.steps, target?.steps ?? [], 'Playback ' + x.slot + ' · Step', { before:x, after:y });
  }
}
