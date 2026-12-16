import { clamp, type Layer, type Show, type Cue } from './model';
import { sampleChoreography, validateChoreography, type Choreography } from './choreography';
import {
  boundedLength,
  leadOf,
  roleFor,
  cueBeats,
  axes,
  parameters,
  figures,
  makeFigure,
  scoreFigure,
  type Parameter,
  type Figure,
  type Knot,
} from './figures';
import { section } from './revision';
import { recordEdits, setKept } from './programFields';
import { guardProgram } from './programming';

/** Only changed layers are copied by updateFigures and scoreLooks. Record the
 * accepted edit once, outside pointer movement, before it enters draft history. */
export function motionRevision(before: Show, next: Show, suggested = false) {
  if (before === next) return before;
  if (suggested) guardProgram(before, next);
  recordEdits(before, next, suggested ? 'assistant' : 'operator');
  return next;
}
export function protectMotion(show: Show, { cue, layer }: Index, protect: boolean) {
  const cues = show.cues.slice();
  const layers = cues[cue].layers.slice();
  const target = { ...layers[layer] };
  if (target.program) target.program = structuredClone(target.program);
  setKept(target, 'choreography', protect);
  layers[layer] = target;
  cues[cue] = { ...cues[cue], layers };
  return { ...show, cues };
}
export type Index = { cue: number; layer: number };
export type Group = 'current' | 'same' | 'phrase' | 'song' | 'range';
export type Bank = 'picked' | 'lead' | 'name' | 'position' | 'all';
export type Selection = { group: Group; bank: Bank; first: number; last: number };
export type Change = (l: Layer, cue: Cue, i: number, j: number) => Choreography | undefined;
export const unit = (p: Parameter) => (p === 'hue' || p === 'zoom' ? 1 : 100);
export function scaleValue(axis: Parameter, x: number) {
  const [, min, max] = parameters[axis];
  const v = x / unit(axis);
  if (!Number.isFinite(v) || v < min || v > max)
    throw Error(parameters[axis][0] + ' must be ' + min * unit(axis) + ' to ' + max * unit(axis) + '.');
  return v;
}
export function atBeat(layer: Layer, curve: Choreography, t: number) {
  return sampleChoreography({ ...layer, choreography: { ...curve, loop: false } }, t);
}
export function flat(layer: Layer, length: number): Choreography {
  return {
    beats: boundedLength(length),
    loop: false,
    keys: [
      { at: 0, ease: 'smooth' },
      { at: boundedLength(length), ease: 'smooth' },
    ],
  };
}
export const nextAt = (s: Show, i: number) => s.cues[i + 1]?.time ?? s.duration;
export function selectedLayers(show: Show, at: Index, scope: Selection): Index[] {
  const { group, bank, first, last } = scope;
  if (
    group === 'range' &&
    (!Number.isInteger(first) ||
      !Number.isInteger(last) ||
      first < 1 ||
      last > show.cues.length ||
      first > last)
  )
    throw Error('Choose an ascending cue range.');
  const current = show.cues[at.cue],
    layer = current.layers[at.layer];
  if (group === 'phrase' && current.phraseFamily === undefined)
    throw Error('Choose a cue with a detected phrase.');
  const rows: Index[] = [];
  show.cues.forEach((c, i) => {
    if (
      (group === 'phrase' && c.phraseFamily !== current.phraseFamily) ||
      (group === 'current' && i !== at.cue) ||
      (group === 'same' && section(c) !== section(current)) ||
      (group === 'range' && (i < first - 1 || i > last - 1))
    )
      return;
    const lead = leadOf(c);
    c.layers.forEach((l, j) => {
      if (
        (bank === 'picked' && j !== at.layer) ||
        (bank === 'lead' && j !== lead) ||
        (bank === 'name' && l.name !== layer.name) ||
        (bank === 'position' && l.target !== layer.target)
      )
        return;
      rows.push({ cue: i, layer: j });
    });
  });
  if (!rows.length) throw Error('No layers matched. Change the scope.');
  return rows;
}

/** Copy only changed paths so a drag or a history entry need not duplicate
 * a large 3D scene or its fixture profiles. */
export function updateFigures(s: Show, indices: Index[], change: Change): Show {
  const cues = s.cues.slice();
  for (const { cue: i, layer: j } of indices) {
    const c = s.cues[i],
      l = c?.layers[j];
    if (!l) throw Error('Choose an existing layer.');
    const curve = change(l, c, i, j);
    if (curve !== undefined) validateChoreography(curve);
    if (JSON.stringify(curve) === JSON.stringify(l.choreography)) continue;
    if (cues[i] === c) cues[i] = { ...c, layers: c.layers.slice() };
    const layer = { ...l };
    if (curve) layer.choreography = structuredClone(curve);
    else delete layer.choreography;
    cues[i].layers[j] = layer;
  }
  return cues.every((c, i) => c === s.cues[i]) ? s : { ...s, cues };
}
export function directPhrase(show: Show, depth = 1): Change {
  return (l, c, i, j) =>
    scoreFigure(l, roleFor(c), cueBeats(show, i), j === leadOf(c), c.phraseFamily ?? i + j, depth);
}
export function motionExample(s: Show): Show {
  const rows = selectedLayers(s, { cue: 0, layer: 0 }, { group: 'song', bank: 'all', first: 1, last: 1 });
  const show = updateFigures(s, rows, directPhrase(s, 0.94));
  return { ...show, name: s.fixtures.length === 1 ? 'Nightfall · Ribbon' : 'Nightfall · Choreography' };
}
export function insertKey(l: Layer, curve: Choreography, beat: number) {
  if (curve.keys.length >= 32) throw Error('Use at most 32 keys in a phrase.');
  if (
    !Number.isFinite(beat) ||
    beat <= 0 ||
    beat >= curve.beats ||
    curve.keys.some((k) => Math.abs(k.at - beat) < 1e-7)
  )
    throw Error('Choose an empty time between the first and last keys.');
  const index = curve.keys.findIndex((k) => k.at > beat);
  const key: Knot = { at: beat, ease: curve.keys[index - 1].ease };
  const value = atBeat(l, curve, beat);
  for (const axis of axes) if (curve.keys.some((k) => k[axis] !== undefined)) key[axis] = value[axis];
  const keys = curve.keys.slice();
  keys.splice(index, 0, key);
  return { index, data: { ...curve, keys } };
}

export function changeKey(curve: Choreography, i: number, props: Partial<Knot>) {
  const keys = curve.keys.slice();
  if (!keys[i]) throw Error('Select an existing key.');
  keys[i] = { ...keys[i], ...props };
  for (const axis of axes) if (keys[i][axis] === undefined) delete keys[i][axis];
  const next = { ...curve, keys };
  validateChoreography(next);
  return next;
}

export function phraseContext(s: Show, where: Index, rows: Index[]) {
  const c = s.cues[where.cue],
    curve = c.layers[where.layer].choreography;
  return (
    'Motion v1\n' +
    JSON.stringify({
      bpm: s.bpm,
      beats: curve?.beats ?? boundedLength(cueBeats(s, where.cue)),
      scene: roleFor(c),
      cueCount: new Set(rows.map((r) => r.cue)).size,
      layerCount: rows.length,
      keys: curve?.keys.length ?? 0,
      loop: !!curve?.loop,
    })
  );
}

/** A proposal can edit individual existing keys or generate a shape and/or
 * five equally spaced samples per named lane. Replay is scoped by the desk. */
export function parseMotion(text: string, s: Show, report?: { clipped: number; skipped: number }): Change {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .map((v) => v.trim())
    .filter(Boolean);
  if (!lines.length || lines.length > 32 || text.length > 3000)
    throw Error('Use 1–32 lines of motion commands.');
  let shape: { id: Figure; beats: number; loop: boolean; depth: number } | undefined;
  const trims = new Map<Parameter, { scale: boolean; value: number }>();
  const curves = new Map<Parameter, number[]>(),
    edits = new Map<number, Partial<Knot>>();
  for (const [index, line] of lines.entries()) {
    const e = () => Error('Check motion command on line ' + (index + 1) + '.');
    const part = line.split(/\s+/);
    if (part[0] === 'scale' || part[0] === 'offset') {
      const lane = part[1] as Parameter;
      if (
        shape ||
        curves.size ||
        edits.size ||
        part.length !== 3 ||
        !Object.hasOwn(parameters, lane) ||
        trims.has(lane) ||
        !/^-?\d{1,3}$/.test(part[2])
      )
        throw e();
      const scale = part[0] === 'scale',
        value = Number(part[2]),
        limit = (parameters[lane][2] - parameters[lane][1]) * unit(lane);
      if (scale ? value < 0 || value > 400 : Math.abs(value) > limit) throw e();
      trims.set(lane, { scale, value });
      continue;
    }
    if (trims.size) throw e();
    if (part[0] === 'shape') {
      if (
        index ||
        part.length !== 5 ||
        !Object.hasOwn(figures, part[1]) ||
        !/^\d{1,4}(\.\d{1,6})?$/.test(part[2]) ||
        +part[2] < 0.125 ||
        +part[2] > 1024 ||
        !['loop', 'once'].includes(part[3]) ||
        !/^\d{1,3}$/.test(part[4]) ||
        +part[4] > 100
      )
        throw e();
      shape = { id: part[1] as Figure, beats: +part[2], loop: part[3] === 'loop', depth: +part[4] / 100 };
    } else if (part[0] === 'curve') {
      const axis = part[1] as Parameter;
      if (
        edits.size ||
        part.length !== 7 ||
        curves.has(axis) ||
        !Object.hasOwn(parameters, axis) ||
        part.slice(2).some((v) => !/^-?\d{1,3}$/.test(v))
      )
        throw e();
      curves.set(
        axis,
        part.slice(2).map((v) => scaleValue(axis, +v)),
      );
    } else if (part[0] === 'key') {
      const axis = part[2] as Parameter,
        n = +part[1] - 1;
      if (
        shape ||
        curves.size ||
        part.length !== 4 ||
        !/^[1-9]\d?$/.test(part[1]) ||
        n > 31 ||
        !Object.hasOwn(parameters, axis) ||
        !/^-?\d{1,3}$/.test(part[3])
      )
        throw e();
      const value = edits.get(n) ?? {};
      if (value[axis] !== undefined) throw e();
      value[axis] = scaleValue(axis, +part[3]);
      edits.set(n, value);
    } else throw e();
  }
  return (l, c, i) => {
    if (trims.size) {
      // Trimming an unkeyed layer would change its animation clock. Leave it alone.
      const curve = l.choreography;
      if (!curve) {
        if (report) report.skipped++;
        return;
      }
      return {
        ...curve,
        keys: curve.keys.map((key) => {
          const next = { ...key },
            start = atBeat(l, curve, key.at);
          for (const [lane, { scale, value }] of trims) {
            const [, min, max] = parameters[lane];
            const target = scale ? start[lane] * (value / 100) : start[lane] + value / unit(lane);
            if (report && (target < min - 1e-9 || target > max + 1e-9)) report.clipped++;
            if (Math.abs(start[lane] - target) > 1e-10) next[lane] = clamp(target, min, max);
          }
          return next;
        }),
      };
    }
    let data: Choreography = shape
      ? { ...makeFigure(l, shape.id, shape.beats, shape.depth), loop: shape.loop }
      : (l.choreography ?? flat(l, cueBeats(s, i)));
    if (edits.size && !l.choreography) throw Error('Add a shape before editing a key on ' + l.name + '.');
    for (const [k, v] of edits) data = changeKey(data, k, v);
    if (curves.size) {
      // Insert sample times, retaining all existing keys and untouched lanes.
      const original = data;
      for (let n = 1; n < 4; n++) {
        const t = (data.beats * n) / 4;
        if (!data.keys.some((k) => Math.abs(k.at - t) < 1e-7)) data = insertKey(l, data, t).data;
      }
      data = {
        ...data,
        keys: data.keys.map((key) => {
          const next = { ...key },
            pos = clamp(key.at / original.beats) * 4,
            k = Math.min(3, Math.floor(pos));
          for (const [axis, samples] of curves)
            next[axis] = samples[k] + (samples[k + 1] - samples[k]) * (pos - k);
          return next;
        }),
      };
    }
    return data;
  };
}
