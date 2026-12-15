import type { Cue } from './model';

export const attributes = ['level', 'color'] as const;
export type Attribute = (typeof attributes)[number];
type Move<T> = {
  value: T | null;
  owner: 'operator' | 'assistant';
  kind: 'move' | 'restore' | 'block';
  protected?: true;
};
export type TrackingRow = { level?: Move<number>; color?: Move<string> };
export type Instruction = NonNullable<TrackingRow[Attribute]>;
export type TrackedLook = { level?: number; color?: string };
export type Trace = Instruction & { index: number };
export type Operation = 'track' | 'only' | 'release' | 'block' | 'clear';
const record = (v: unknown): v is Record<string, unknown> =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
function checkValue(attr: Attribute, v: unknown) {
  if (attr === 'level') {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1)
      throw Error('Set a tracked level from 0% to 100%.');
  } else if (typeof v !== 'string' || !/^#[a-f0-9]{6}$/i.test(v) || v === '#000000') {
    throw Error('Choose a nonblack RGB color. Use 0% level for darkness.');
  }
}

export function validateTracking(data: unknown, ids: ReadonlySet<string>) {
  if (!record(data) || !Object.keys(data).length) throw Error('Expected fixture tracking instructions.');
  for (const [id, row] of Object.entries(data)) {
    if (!ids.has(id)) throw Error('Tracked fixture is missing from the patch.');
    if (
      !record(row) ||
      !Object.keys(row).length ||
      Object.keys(row).some((k) => k !== 'level' && k !== 'color')
    )
      throw Error('Choose level or color for fixture tracking.');
    for (const attr of attributes) {
      if (!Object.hasOwn(row, attr)) continue;
      const v = row[attr];
      if (
        !record(v) ||
        Object.keys(v).some((k) => !['value', 'kind', 'owner', 'protected'].includes(k)) ||
        (v.owner !== 'operator' && v.owner !== 'assistant') ||
        (v.kind !== 'move' && v.kind !== 'restore' && v.kind !== 'block') ||
        (Object.hasOwn(v, 'protected') && v.protected !== true)
      )
        throw Error('Invalid tracking instruction.');
      if (v.value !== null) checkValue(attr, v.value);
    }
  }
}

export function instruction(cue: Cue | undefined, id: string, attr: Attribute): Instruction | undefined {
  return cue?.tracking && Object.hasOwn(cue.tracking, id) ? cue.tracking[id][attr] : undefined;
}

/** Null is an explicit return to the animated layers. An empty cell continues the last instruction. */
export function traceFixture(cues: readonly Cue[], id: string, attr: Attribute) {
  let active: Trace | undefined;
  return cues.map((cue, index) => {
    const move = instruction(cue, id, attr);
    if (move) active = { ...move, index };
    return active;
  });
}

export function trackedSources(cues: readonly Cue[], index: number): Map<string, TrackingRow> {
  const rows = new Map<string, TrackingRow>();
  for (let i = 0; i <= index; i++) {
    const data = cues[i]?.tracking;
    if (data)
      for (const [id, row] of Object.entries(data)) {
        rows.set(id, { ...rows.get(id), ...row });
      }
  }
  return rows;
}

// Playback can seek or recall out of order. Cache only a handful of complete
// endpoints per stack. Track edits replace their sparse object, as do imports.
type Cached = {
  ids: string[];
  refs: Cue['tracking'][];
  endpoints: Map<number, Map<string, TrackedLook> | undefined>;
};
const states = new WeakMap<readonly Cue[], Cached>();
export function trackingAt(cues: readonly Cue[], cue: Cue): ReadonlyMap<string, TrackedLook> | undefined {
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
  if (cache.endpoints.has(i)) return cache.endpoints.get(i);
  const look = new Map<string, TrackedLook>();
  for (const [id, row] of trackedSources(cues, i)) {
    const level = row.level?.value ?? undefined,
      color = row.color?.value ?? undefined;
    if (level !== undefined || color !== undefined) look.set(id, { level, color });
  }
  if (cache.endpoints.size >= 6) cache.endpoints.delete(cache.endpoints.keys().next().value!);
  const result = look.size ? look : undefined;
  cache.endpoints.set(i, result);
  return result;
}

function put(cue: Cue, id: string, attr: Attribute, move: Instruction | undefined) {
  const copy = { ...cue.tracking };
  const row = { ...(Object.hasOwn(copy, id) ? copy[id] : {}) };
  if (move) Object.assign(row, { [attr]: move });
  else delete row[attr];
  if (row.level || row.color)
    Object.defineProperty(copy, id, { value: row, writable: true, enumerable: true, configurable: true });
  else delete copy[id];
  const next = { ...cue };
  if (Object.keys(copy).length) next.tracking = copy;
  else delete next.tracking;
  return next;
}

export type Edit = {
  id: string;
  index: number;
  attr: Attribute;
  operation: Operation;
  value?: number | string;
  owner: Instruction['owner'];
  protect?: boolean;
};

export function editTracking(cues: readonly Cue[], edit: Edit): Cue[] {
  const { id, index, attr, operation, owner } = edit;
  if (!Number.isInteger(index) || !cues[index] || !id) throw Error('Select a fixture and cue.');
  const prior = traceFixture(cues, id, attr)[index];
  if (owner === 'assistant' && prior?.protected)
    throw Error(
      'Protected ' + attr + ' from cue ' + (prior.index + 1) + '. Review the source in Cues → Tracking.',
    );
  const next = cues.slice();
  if (operation === 'clear') {
    if (prior?.index !== index) throw Error('This cue has no stored ' + attr + ' to clear.');
    next[index] = put(cues[index], id, attr, undefined);
    return next;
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
    value: operation === 'release' ? null : operation === 'block' ? prior!.value : value,
    ...(owner === 'operator' && edit.protect !== false ? { protected: true } : {}),
  } as Instruction;
  next[index] = put(cues[index], id, attr, move);
  // Capture the pre-edit value, including a release. An existing next move
  // already forms a boundary, even if it looks numerically identical.
  if (operation === 'only' && cues[index + 1] && !instruction(cues[index + 1], id, attr)) {
    const restore = {
      kind: 'restore',
      owner: prior?.owner ?? owner,
      value: prior?.value ?? null,
      ...(prior?.protected ? { protected: true } : {}),
    } as Instruction;
    next[index + 1] = put(cues[index + 1], id, attr, restore);
  }
  return next;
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
  const next = cues.slice();
  next[index] = put(cues[index], id, attr, updated);
  return next;
}

export function trackLabel(move?: Instruction) {
  if (move?.value == null) return 'Layers';
  return typeof move.value === 'number' ? +(move.value * 100).toFixed(3) + '%' : move.value.toUpperCase();
}

export function describeMove(m?: Instruction) {
  if (!m) return 'Inherit';
  return [
    trackLabel(m),
    m.kind === 'block' ? 'Block' : m.kind === 'restore' ? 'Restore' : m.value === null ? 'Release' : 'Move',
    m.owner === 'assistant' ? 'Assistant' : 'Operator',
    m.protected ? 'Protected' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
