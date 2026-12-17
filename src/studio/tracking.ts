import { patterns, type Cue, type Fixture } from './model';
import { equipment } from './equipment';
import { nativeLabel, nativeMap, isNative, validNative, type NativeLane, type NativeFrame } from './nativeFrame';
import { panLimit, tiltLimit } from './focusPath';
import { isWheel, catalogGobo, goboSlots, wheelNames, splitWheel, driveWidth } from './goboSlots';
import { validateTransfers, type TransferStep } from './transferHistory';

import { sampleTrackingKeys, trackingKeyIssue, type TrackingKey } from './trackingKeys';
import { attributes } from './attributeList';
export { attributes };
type CellField = 'level' | 'color';
type CellAttribute = `cell:${number}:${CellField}`;
export type Attribute = (typeof attributes)[number] | CellAttribute;
type Gobo = NonNullable<Fixture['gobo']>;
type Move<T> = {
  value: T | null;
  keys?: TrackingKey[];
  owner: 'operator' | 'assistant';
  kind: 'move' | 'restore' | 'block';
  protected?: true;
  transfers?: TransferStep[];
};
export type TrackingRow = {
  level?: Move<number>;
  color?: Move<string>;
  pan?: Move<number>;
  tilt?: Move<number>;
  zoom?: Move<number>;
  iris?: Move<number>;
  frost?: Move<number>;
  gobo?: Move<Gobo>;
  fixedGobo?: Move<string>;
  indexedGobo?: Move<string>;
  secondGobo?: Move<string>;
  prism1?: Move<string>;
  prism2?: Move<string>;
} & Partial<Record<`cell:${number}:level` | NativeLane, Move<number>>> &
  Partial<Record<`cell:${number}:color`, Move<string>>>;
export type Instruction = NonNullable<TrackingRow[Attribute]>;
type CellLook = { level?: number; color?: string };
export type TrackedLook = CellLook & NativeFrame & {
  pan?: number;
  tilt?: number;
  zoom?: number;
  iris?: number;
  frost?: number;
  gobo?: Gobo;
  fixedGobo?: string;
  indexedGobo?: string;
  secondGobo?: string;
  prism1?: string;
  prism2?: string;
  cells?: ReadonlyMap<number, CellLook>;
};
export type Trace = Instruction & { index: number };
export type Operation = 'track' | 'only' | 'release' | 'block' | 'clear';
export function cellAttribute<N extends number, T extends CellField>(n: N, field: T): `cell:${N}:${T}` {
  return `cell:${n}:${field}`;
}
export function rowAttributes(row?: TrackingRow): Attribute[] {
  return row ? (Object.keys(row) as Attribute[]) : [];
}
function cellOf(attr: string) {
  const match = /^cell:([1-9]\d{0,5}):(level|color)$/.exec(attr);
  if (match && +match[1] <= 250000) return { n: +match[1], field: match[2] as CellField };
}
export function validAttribute(key: string): key is Attribute {
  return attributes.some((a) => a === key) || !!cellOf(key);
}
export function attributeLabel(attr: Attribute) {
  if (isNative(attr)) return nativeLabel(attr);
  if (isWheel(attr)) return wheelNames[attr];
  const cell = cellOf(attr);
  return cell ? 'Cell ' + cell.n + ' ' + cell.field : attr[0].toUpperCase() + attr.slice(1);
}
type Angle = 'pan' | 'tilt' | 'zoom';
const limits = { pan: [-180, 180], tilt: [-90, 90], zoom: [2, 60] } as const;
export function trackingBounds(f: Fixture, attr: Angle): readonly [number, number] {
  if (attr === 'zoom') return equipment(f).range ?? limits.zoom;
  const range = attr === 'pan' ? panLimit(f) : tiltLimit(f);
  return [-range, range];
}
function valueIssue(attr: Attribute, v: unknown, f?: Fixture) {
  if (isNative(attr)) {
    if (!validNative(attr, v))
      return attr === 'moduleturn' ? 'Use −100% to 100% module travel.' : 'Use 0% to 100% blade travel.';
    return;
  }
  if (attr === 'pan' || attr === 'tilt' || attr === 'zoom') {
    const [lo, hi] = f ? trackingBounds(f, attr) : limits[attr];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi)
      return `Set ${attr} from ${lo}° to ${hi}°.`;
  } else if (attr === 'gobo') {
    if (typeof v !== 'string' || !Object.hasOwn(patterns, v)) return 'Choose a supported gobo pattern.';
  } else if (isWheel(attr)) {
    if (!catalogGobo(attr, v)) return attr === 'prism1' || attr === 'prism2'
      ? 'Choose a documented prism position and speed.' : 'Choose a documented factory gobo position.';
  } else if (attr === 'iris' || attr === 'frost') {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1)
      return 'Set ' + attr + ' from 0% to 100%.';
  } else if (attr === 'level' || attr.endsWith(':level')) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1)
      return 'Set a tracked level from 0% to 100%.';
  } else if (typeof v !== 'string' || !/^#[a-f0-9]{6}$/i.test(v) || v === '#000000') {
    return 'Choose a nonblack RGB color. Use 0% level for darkness.';
  }
}

/** Match the actual output addresses, independent of the procedural pixel feed.
 * An RGB master and a bank of local dimmers do not imply individual cell colors. */
export function trackingIssue(f: Fixture, attr: Attribute, value?: unknown): string | undefined {
  if (!validAttribute(attr)) return 'Choose a valid tracking attribute or one-based cell.';
  if (isNative(attr) && (!nativeMap(f.personality) || f.kind !== 'moving_head'))
    return 'Select a factory mode with native A/B framing.';
  const cell = cellOf(attr);
  if (cell) {
    if (f.ledCount < 2 || cell.n > f.ledCount)
      return 'Choose a cell on a multi-cell fixture within its patch.';
    if (f.personality) {
      const roles = new Set(f.personality.channels.filter((c) => c.cell === cell.n).map((c) => c.role));
      const rgb = roles.has('red') && roles.has('green') && roles.has('blue');
      if (!rgb && (cell.field === 'color' || !roles.has('dimmer')))
        return `Cell ${cell.n} has no independent ${cell.field} mapping.`;
    } else if (f.profile !== 'rgb' && f.profile !== 'rgbw') return 'No independent cell mapping.';
  } else if (attr === 'gobo') {
    if (f.kind !== 'moving_head' && f.kind !== 'spot') return 'This fixture has no gobo preview.';
  } else if (isWheel(attr)) {
    const slots = goboSlots(f, attr);
    if (!slots.length) return 'No verified ' + wheelNames[attr].toLowerCase() + ' wheel on this mode.';
    if (value != null && (typeof value !== 'string' || !slots.some((s) => s.value === splitWheel(value))))
      return 'Gobo position does not match this factory mode.';
    if (typeof value === 'string' && value.includes('@') && !driveWidth(f.personality!, attr))
      return 'No verified rotation drive for this wheel on the selected profile.';
  } else if (attr === 'color' || attr === 'pan' || attr === 'tilt' || attr === 'zoom' ||
    attr === 'iris' || attr === 'frost') {
    if (!equipment(f).controls[attr]) return 'No ' + (attr === 'color' ? 'full color' : attr) + ' mapping.';
  }
  if (value !== undefined && value !== null) return valueIssue(attr, value, f);
}
const record = (v: unknown): v is Record<string, unknown> =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
function checkValue(attr: Attribute, v: unknown) {
  const issue = valueIssue(attr, v);
  if (issue) throw Error(issue);
}

function keyIssue(
  attr: Attribute,
  move: { value?: unknown; keys?: unknown; kind?: unknown },
  f?: Fixture,
  duration?: number,
) {
  if (!Object.hasOwn(move, 'keys')) return;
  if ((attr !== 'pan' && attr !== 'tilt' && attr !== 'zoom') || move.kind !== 'move' || move.value == null)
    return 'Only pan, tilt and zoom moves can have keyframes.';
  return trackingKeyIssue(move.keys, move.value, attr, f ? trackingBounds(f, attr) : limits[attr], duration);
}

/** Check every point against the mapped fixture, including on tour substitutions. */
export function instructionIssue(f: Fixture, attr: Attribute, move: Instruction): string | undefined {
  return trackingIssue(f, attr, move.value) ?? keyIssue(attr, move, f);
}

export function validateTracking(
  data: unknown,
  ids: ReadonlySet<string>,
  patch?: ReadonlyMap<string, Fixture>,
  playback = false,
  duration = Infinity,
) {
  if (!record(data) || !Object.keys(data).length) throw Error('Expected fixture tracking instructions.');
  for (const [id, row] of Object.entries(data)) {
    if (!ids.has(id)) throw Error('Tracked fixture is missing from the patch.');
    const fixture = patch?.get(id);
    if (!record(row) || !Object.keys(row).length) throw Error('Expected a tracking row.');
    for (const attr of Object.keys(row)) {
      if (!validAttribute(attr)) throw Error('Invalid fixture tracking attribute.');
      const v = row[attr];
      if (
        !record(v) ||
        Object.keys(v).some((k) => !['value', 'kind', 'owner', 'protected', 'transfers', 'keys'].includes(k)) ||
        (v.owner !== 'operator' && v.owner !== 'assistant') ||
        (v.kind !== 'move' && v.kind !== 'restore' && v.kind !== 'block') ||
        (Object.hasOwn(v, 'protected') && v.protected !== true)
      )
        throw Error('Invalid tracking instruction.');
      if (v.value !== null) checkValue(attr, v.value);
      if (Object.hasOwn(v, 'keys')) {
        if (playback) throw Error('Move keyframes from the playback step to a main cue.');
        const issue = keyIssue(attr, v, fixture, duration);
        if (issue) throw Error((fixture ? fixture.name + ' · ' : '') + attributeLabel(attr) + ' · ' + issue);
      }
      if (Object.hasOwn(v, 'transfers')) validateTransfers(v.transfers, attr, checkValue);
      if (fixture) {
        const issue = trackingIssue(fixture, attr, v.value);
        if (issue) throw Error(`${fixture.name} · ${attributeLabel(attr)} · ${issue}`);
      }
    }
  }
}

export function instruction(cue: Cue | undefined, id: string, attr: Attribute): Instruction | undefined {
  return cue?.tracking && Object.hasOwn(cue.tracking, id) ? cue.tracking[id][attr] : undefined;
}

/** A path runs once at its source cue. Later cues inherit a static endpoint
 * with the same provenance, protection and transfer history. */
export function settledInstruction(move: Instruction): Instruction {
  if (!move.keys) return move;
  const { keys, ...rest } = move;
  return { ...rest, value: keys.at(-1)!.value } as Instruction;
}

/** The sparse instruction still in force here, including an explicit release. */
export function trackedSource(cues: readonly Cue[], index: number, id: string, attr: Attribute): Trace | undefined {
  for (let i = index; i >= 0; i--) {
    const move = instruction(cues[i], id, attr);
    if (move) return { ...(i === index ? move : settledInstruction(move)), index: i };
  }
}

/** A released emitter inherits its fixture. Keep the release and its author
 * separate from the effective source used for the actual lighting value. */
export function trackingOrigin(cues: readonly Cue[], index: number, id: string, attr: Attribute) {
  const source = trackedSource(cues, index, id, attr);
  const fallback = source?.value == null ? cellOf(attr)?.field : undefined;
  const parent = fallback && trackedSource(cues, index, id, fallback);
  const effective = source?.value != null ? source : parent?.value != null ? parent : undefined;
  return { source, fallback, parent, effective, protected: !!(source?.protected || parent?.protected) };
}

/** Null is an explicit return to the animated layers. An empty cell continues the last instruction. */
export function traceFixture(cues: readonly Cue[], id: string, attr: Attribute) {
  let active: Trace | undefined;
  return cues.map((cue, index) => {
    const move = instruction(cue, id, attr);
    if (move) active = { ...move, index };
    else if (active?.keys) active = { ...settledInstruction(active), index: active.index };
    return active;
  });
}

type Coverage = {
  id: string;
  field: CellField;
  parent?: Trace;
  original: Set<Attribute>;
  draft: Set<Attribute>;
  masked: Set<Attribute>;
};

/** Deliberate commands can edit unlocked lanes. Regeneration also preserves
 * operator values and blocks. A plain, unlocked release ends the hold. */
export function preserveTrackingInterval(move?: Instruction, preserveOperator = false): boolean {
  return !!move?.protected || (preserveOperator && move?.owner === 'operator' && (move.value !== null || move.kind === 'block'));
}

/** Compare sparse cell membership at both stacks' boundaries. A protected
 * fixture value (including a release) still governs every cell which used to
 * inherit it. Existing independent cells can be edited under their own locks.
 * A child can already be carried when the parent starts, so checking only
 * the cue being edited misses conflicts. Never expand a fixture to all LEDs. */
export function emitterCoverageConflict(
  before: readonly Cue[], after: readonly Cue[], playback = false, tolerance = 0,
  preserveOperator = false, matches?: readonly number[],
) {
  const watched = new Map<string, Partial<Record<CellField, Coverage>>>();
  for (const cue of before) {
    for (const [id, row] of Object.entries(cue.tracking ?? {})) {
      for (const field of ['level', 'color'] as const) {
        if (!preserveTrackingInterval(row[field], preserveOperator)) continue;
        const pair = watched.get(id) ?? {};
        pair[field] ??= { id, field, original: new Set(), draft: new Set(), masked: new Set() };
        watched.set(id, pair);
      }
    }
  }
  if (!watched.size) return;
  const dirty = new Set<Coverage>();
  function read(cue: Cue, index: number, side: 'original' | 'draft') {
    for (const [id, row] of Object.entries(cue.tracking ?? {})) {
      const pair = watched.get(id);
      if (!pair) continue;
      for (const attr of rowAttributes(row)) {
        const move = row[attr];
        if (!move) continue;
        if (attr === 'level' || attr === 'color') {
          const lane = pair[attr];
          if (lane && side === 'original') {
            lane.parent = preserveTrackingInterval(move, preserveOperator) ? { ...move, index } : undefined;
            dirty.add(lane);
          }
          continue;
        }
        const cell = cellOf(attr);
        const lane = cell && pair[cell.field];
        if (!lane) continue;
        if (move.value === null) lane[side].delete(attr);
        else lane[side].add(attr);
        if (lane.draft.has(attr) && !lane.original.has(attr)) lane.masked.add(attr);
        else lane.masked.delete(attr);
        dirty.add(lane);
      }
    }
  }
  let old = 0, next = 0;
  while (old < before.length || next < after.length) {
    const dest = matches?.[old];
    const mapped = old < before.length && dest !== undefined && dest >= 0 && after[dest] &&
      Math.abs(before[old].time - after[dest].time) <= tolerance;
    const start = old >= before.length ? Infinity : playback ? old : mapped ? after[dest].time : before[old].time;
    const end = next >= after.length ? Infinity : playback ? next : after[next].time;
    if ((old < before.length && !Number.isFinite(start)) || (next < after.length && !Number.isFinite(end)))
      throw Error('Check the cue times before comparing emitter coverage.');
    dirty.clear();
    if (start <= end) {
      read(before[old], old, 'original');
      old++;
    }
    if (end <= start) {
      read(after[next], next, 'draft');
      next++;
    }
    for (const lane of dirty) {
      if (!lane.parent || !lane.masked.size) continue;
      const attr = lane.masked.values().next().value!;
      const where = playback ? 'step' : 'cue';
      const label = lane.parent.protected ? 'protected' : 'operator';
      const message = attributeLabel(attr) + ' would override the ' + label + ' fixture ' + lane.field +
        ' from ' + where + ' ' + (lane.parent.index + 1) + '.';
      return { beforeIndex: lane.parent.index, afterIndex: next - 1, fixtureId: lane.id, attr, message };
    }
  }
}

export function trackedSources(cues: readonly Cue[], index: number): Map<string, TrackingRow> {
  const rows = new Map<string, TrackingRow>();
  for (let i = 0; i <= index; i++) {
    const data = cues[i]?.tracking;
    if (data)
      for (const [id, row] of Object.entries(data)) {
        const merged = { ...rows.get(id), ...row };
        if (i !== index) {
          for (const axis of ['pan', 'tilt', 'zoom'] as const) {
            const move = row[axis];
            if (move?.keys) merged[axis] = settledInstruction(move) as Move<number>;
          }
        }
        rows.set(id, merged);
      }
  }
  return rows;
}

// Playback can seek or recall out of order. Cache only a handful of complete
// endpoints per stack. Track edits replace their sparse object, as do imports.
type Path = { id: string; attr: Angle; keys: TrackingKey[] };
type Endpoint = { look: Map<string, TrackedLook>; paths: Path[] };
type Cached = {
  ids: string[];
  refs: Cue['tracking'][];
  endpoints: Map<number, Endpoint | undefined>;
};
const states = new WeakMap<readonly Cue[], Cached>();
export function trackingAt(
  cues: readonly Cue[],
  cue: Cue,
  age = 0,
): ReadonlyMap<string, TrackedLook> | undefined {
  let cache = states.get(cues);
  if (
    !cache ||
    cache.ids.length !== cues.length ||
    cues.some((c, i) => c.id !== cache!.ids[i] || c.tracking !== cache!.refs[i])
  ) {
    cache = { ids: cues.map((c) => c.id), refs: cues.map((c) => c.tracking), endpoints: new Map() };
    states.set(cues, cache);
  }
  const i = cache.ids.indexOf(cue.id);
  if (i < 0) return;
  if (!cache.endpoints.has(i)) {
    if (cache.endpoints.size >= 6) cache.endpoints.delete(cache.endpoints.keys().next().value!);
    cache.endpoints.set(i, endpoint(cues, i));
  }
  const state = cache.endpoints.get(i);
  if (!state || !state.paths.length || !(age > 0)) return state?.look;
  // Copy only rows with changing axes. A subsequent seek or outgoing fade
  // can sample a different time without changing already-issued frames.
  const result = new Map(state.look);
  for (const { id, attr, keys } of state.paths) {
    let row = result.get(id)!;
    if (row === state.look.get(id)) result.set(id, (row = { ...row }));
    row[attr] = sampleTrackingKeys(keys, age);
  }
  return result;
}

function endpoint(cues: readonly Cue[], i: number): Endpoint | undefined {
  const look = new Map<string, TrackedLook>();
  const paths: Path[] = [];
  for (const [id, row] of trackedSources(cues, i)) {
    const resolved: TrackedLook = {};
    let cells: Map<number, CellLook> | undefined;
    for (const attr of rowAttributes(row)) {
      const move = row[attr];
      const value = move?.value;
      if (value == null) continue;
      if (move?.keys && (attr === 'pan' || attr === 'tilt' || attr === 'zoom'))
        paths.push({ id, attr, keys: move.keys });
      const cell = cellOf(attr);
      if (!cell) Object.assign(resolved, { [attr]: value });
      else {
        cells ??= new Map();
        cells.set(cell.n, { ...cells.get(cell.n), [cell.field]: value });
      }
    }
    if (cells) resolved.cells = cells;
    if (Object.keys(resolved).length) look.set(id, resolved);
  }
  return look.size ? { look, paths } : undefined;
}

// A single fixture can have thousands of emitters. Copy its row only once,
// then remove empty rows after all writes, including mixed clear/write batches.
function writer(original: readonly Cue[]) {
  const cues = original.slice();
  const cleared = new Map<number, Set<string>>();
  function put(i: number, id: string, attr: Attribute, move?: Instruction) {
    if (cues[i] === original[i]) cues[i] = { ...original[i], tracking: { ...original[i].tracking } };
    const table = cues[i].tracking!;
    let row = Object.hasOwn(table, id) ? table[id] : undefined;
    if (!row || row === original[i].tracking?.[id]) {
      row = { ...row };
      Object.defineProperty(table, id, { value: row, writable: true, enumerable: true, configurable: true });
    }
    if (move) Object.assign(row, { [attr]: move });
    else {
      delete row[attr];
      if (!cleared.has(i)) cleared.set(i, new Set());
      cleared.get(i)!.add(id);
    }
  }
  function finish() {
    for (const [i, ids] of cleared) {
      const table = cues[i].tracking!;
      for (const id of ids) if (!Object.keys(table[id]).length) delete table[id];
      if (!Object.keys(table).length) delete cues[i].tracking;
    }
    return cues;
  }
  return { cues, put, finish };
}

export type Edit = {
  id: string;
  index: number;
  attr: Attribute;
  operation: Operation;
  value?: number | string;
  keys?: TrackingKey[];
  owner: Instruction['owner'];
  protect?: boolean;
};

export function editTracking(cues: readonly Cue[], edit: Edit): Cue[] {
  return editTrackingBatch(cues, [edit]);
}

/** Preserve the human baseline when a batch changes authors. Typical range
 * edits use one author and copy each affected sparse row just once. */
export function editTrackingBatch(cues: readonly Cue[], edits: readonly Edit[]): Cue[] {
  let result: Cue[] | undefined;
  for (let start = 0; start < edits.length;) {
    let end = start + 1;
    while (end < edits.length && edits[end].owner === edits[start].owner) end++;
    const run = start === 0 && end === edits.length ? edits : edits.slice(start, end);
    result = editRun(result ?? cues, run);
    start = end;
  }
  return result ?? cues.slice();
}

function editRun(cues: readonly Cue[], edits: readonly Edit[]) {
  const batch = writer(cues);
  for (const edit of edits) applyEdit(batch, edit);
  const result = batch.finish();
  if (edits.some(e => e.owner === 'assistant' && e.attr.startsWith('cell:'))) {
    // An override can carry into a later locked parent. Compare the complete
    // sparse batch so a cue-only restore is visible alongside its source.
    const conflict = emitterCoverageConflict(cues, result);
    if (conflict) throw Error(conflict.message);
  }
  return result;
}

function applyEdit({ cues, put }: ReturnType<typeof writer>, edit: Edit) {
  const { id, index, attr, operation, owner } = edit;
  if (owner !== 'operator' && owner !== 'assistant') throw Error('Choose a valid tracking owner.');
  if (!validAttribute(attr)) throw Error('Invalid fixture tracking attribute.');
  if (!Number.isInteger(index) || !cues[index] || !id) throw Error('Select a fixture and cue.');
  if (edit.keys !== undefined) {
    if (operation !== 'track' && operation !== 'only') throw Error('Use Track or Only for keyframes.');
    const issue = keyIssue(attr, { kind: 'move', value: edit.value, keys: edit.keys });
    if (issue) throw Error(issue);
  }
  const prior = trackedSource(cues, index, id, attr);
  const settled = prior && settledInstruction(prior);
  // Clearing a later unlocked change can silently extend a protected hold
  // (or protected release). Replacing that boundary explicitly is still valid.
  const lock = operation === 'clear' && prior?.index === index && !prior.protected
    ? trackedSource(cues, index - 1, id, attr)
    : prior;
  if (owner === 'assistant' && lock?.protected)
    throw Error(
      'Protected ' + attr + ' from cue ' + (lock.index + 1) + '. Review the source in Cues → Tracking.',
    );
  const write = (i: number, move?: Instruction) => {
    put(i, id, attr, move);
  };
  if (operation === 'clear') {
    if (prior?.index !== index) throw Error('This cue has no stored ' + attr + ' to clear.');
    write(index);
    return;
  }
  let value = edit.value;
  if (operation === 'block') {
    if (!prior) throw Error('Track a value first, then block it at the desired cue.');
  } else if (operation !== 'release') {
    checkValue(attr, value);
    if (typeof value === 'string') value = value.toLowerCase();
  }
  const move = {
    kind: operation === 'block' ? 'block' : 'move',
    owner,
    value: operation === 'release' ? null : operation === 'block' ? settled!.value : value,
    ...(edit.keys ? { keys: edit.keys.map(({ time, value }) => ({ time, value })) } : {}),
    // Editing a stored instruction preserves its route. A new cue starts
    // fresh unless it explicitly snapshots the carried instruction.
    ...(prior?.transfers && (operation === 'block' || index === prior.index)
      ? { transfers: structuredClone(prior.transfers) } : {}),
    ...(owner === 'operator' && edit.protect !== false ? { protected: true } : {}),
  } as Instruction;
  write(index, move);
  // Capture the pre-edit value, including a release. An existing next move
  // already forms a boundary, even if it looks numerically identical.
  if (operation === 'only' && cues[index + 1] && !instruction(cues[index + 1], id, attr)) {
    const restore = {
      kind: 'restore',
      owner: prior?.owner ?? owner,
      value: settled?.value ?? null,
      ...(prior?.transfers ? { transfers: structuredClone(prior.transfers) } : {}),
      ...(prior?.protected ? { protected: true } : {}),
    } as Instruction;
    write(index + 1, restore);
  }
}

/** Changing protection must never convert a release, block or restore into a move. */
export function protectInstruction(
  cues: readonly Cue[],
  index: number,
  id: string,
  attr: Attribute,
  protect: boolean,
) {
  const stored = instruction(cues[index], id, attr);
  if (!stored) throw Error('Select the source cue to change its protection.');
  const updated = { ...stored };
  if (protect) updated.protected = true;
  else delete updated.protected;
  const batch = writer(cues);
  batch.put(index, id, attr, updated);
  return batch.finish();
}

export function trackLabel(move?: Instruction, attr?: Attribute) {
  if (attr && isNative(attr) && move?.value == null) return attr === 'moduleturn' ? 'Center' : 'Open';
  if (isWheel(attr))
    return move?.value == null ? 'Patch' : (catalogGobo(attr, move.value)?.label ?? 'Unknown slot');
  if (move?.value == null) return 'Layers';
  if (attr === 'pan' || attr === 'tilt' || attr === 'zoom') {
    if (move.keys) {
      const last = move.keys.at(-1)!;
      return +move.keys[0].value.toFixed(2) + '° → ' + +last.value.toFixed(2) + '° · ' +
        move.keys.length + ' keys / ' + +last.time.toFixed(3) + 's';
    }
    return move.value + '°';
  }
  if (attr === 'gobo') return patterns[move.value as Gobo];
  return typeof move.value === 'number'
    ? +(move.value * 100).toFixed(4) + '%'
    : move.value.toUpperCase();
}

export function describeMove(m?: Instruction, attr?: Attribute) {
  if (!m) return 'Inherit';
  return [
    trackLabel(m, attr),
    m.kind === 'block' ? 'Block' : m.kind === 'restore' ? 'Restore' : m.value === null ? 'Release' : 'Move',
    m.owner === 'assistant' ? 'Assistant' : 'Operator',
    m.protected ? 'Protected' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
