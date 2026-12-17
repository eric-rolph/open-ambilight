import { canLimitZoom,validateRates } from './fixtureRates';
import { fixturePoint } from './hanging';
import type { Fixture, Show } from './model';
import { stableUuid } from './mvr';
import { buildPatch, MAX_UNIVERSE } from './patch';
import { factory } from './patchCommands';
import { applyPersonality, validatePersonality } from './personalities';
import { checkPlotIds } from './portablePlot';
import { fixture } from './presets';

/** Operator intent only. A draft never supplies the receiver's identity, profile or output settings. */
export type CadSpare = { universe: number; start: number; x: number; height: number; depth: number; zoomRate?: number };
type Choices = ReadonlyMap<string, string>;
const fields = ['universe', 'start', 'x', 'height', 'depth'] as const;
const modes = new Map(factory.map((p) => [p.catalog!, p]));

export function spareId(id: string): string {
  return stableUuid('cad-spare/' + id);
}

export function assertSpare(value: unknown): asserts value is CadSpare {
  const s = value as CadSpare;
  if (
    !s ||
    typeof s !== 'object' ||
    (Object.getPrototypeOf(s) !== Object.prototype && Object.getPrototypeOf(s) !== null) ||
    Reflect.ownKeys(s).length !== fields.length + Number(Object.hasOwn(s,'zoomRate')) ||
    !fields.every((k) => {
      const field = Object.getOwnPropertyDescriptor(s, k);
      return field?.enumerable && Number.isFinite(field.value);
    }) ||
    !Number.isInteger(s.universe) ||
    s.universe < 1 ||
    s.universe > MAX_UNIVERSE ||
    !Number.isInteger(s.start) ||
    s.start < 1 ||
    s.start > 512 ||
    ![s.x, s.height, s.depth].every((n) => n >= 0 && n <= 1000)
  )
    throw Error('Check the spare position in metres, universe (1–32768) and start channel (1–512).');
  if (Object.hasOwn(s,'zoomRate')) {
    const field=Object.getOwnPropertyDescriptor(s,'zoomRate');
    if(!field?.enumerable || !Number.isFinite(field.value)) throw Error('Check the spare zoom rate.');
    validateRates({zoomRate:field.value},'Spare');
  }
}

// Use the patch compiler's actual spans to include muted heads, custom modes
// and strip continuations. Keep old factory addresses reserved through review
// even when a replacement would release part of a footprint.
function reservations(show: Show, choices: Choices) {
  const occupied = new Map<number, Uint8Array>();
  function reserve(universe: number, start: number, width: number) {
    let slots = occupied.get(universe);
    if (!slots) occupied.set(universe, (slots = new Uint8Array(512)));
    slots.fill(1, start - 1, start - 1 + width);
  }
  function include(fixtures: Fixture[]) {
    const patch = buildPatch(fixtures);
    if (!patch.valid) throw Error('Resolve the staged patch first. ' + patch.errors[0]);
    for (const row of patch.rows) {
      const width = row.channels / (row.fixture.personality ? 1 : row.fixture.ledCount);
      for (const span of row.spans) reserve(span.universe, span.channel, span.count * width);
    }
    return patch.pixels;
  }
  const generic: Fixture[] = [];
  const pending = new Map(choices);
  const projected = show.fixtures.map((f) => {
    if (!pending.has(f.id)) return f;
    const mode = modes.get(pending.get(f.id)!);
    pending.delete(f.id);
    if (!mode || mode.cells !== f.ledCount) throw Error('Review the staged mode on ' + f.name + '.');
    if (f.personality?.catalog === mode.catalog) return f;
    if (f.personality) reserve(f.dmxUniverse, f.dmxChannel, f.personality.channels.length);
    else generic.push(f);
    return applyPersonality(
      { ...f, panRate: undefined, tiltRate: undefined, zoomRate: undefined, settleSeconds: undefined },
      mode,
    );
  });
  if (pending.size) throw Error('Review the missing fixture in the staged patch.');
  if (generic.length) include(generic);
  return { occupied, reserve, pixels: include(projected) };
}

function source(show: Show, id: string) {
  const f = show.fixtures.find((f) => f.id === id);
  const p = modes.get(f?.personality?.catalog!);
  if (!f?.enabled || !f.personality || !p || p.cells !== 1 || f.ledCount !== 1)
    throw Error('Plan a spare for an active single-cell factory fixture.');
  validatePersonality(f.personality);
  return { f, p };
}

function assertCapacity(show: Show, pixels: number, additional: number) {
  if (show.fixtures.length + additional > 8192 || pixels + additional > 250000)
    throw Error('No room for this spare. A patch supports 8,192 fixtures and 250,000 pixels.');
}

function distance(f: Fixture, venue: Show['venue'], point: Pick<CadSpare, 'x' | 'height' | 'depth'>) {
  const [x, y, z] = fixturePoint(f, venue);
  return Math.hypot(x - point.x, y - point.height, z - point.depth);
}

/** Suggest an adjacent point, favouring the same height and truss line.
 * Distances between centres do not establish clearance or support capacity. */
function adjacent(show: Show, f: Fixture) {
  const { venue } = show;
  const [x, height, depth] = fixturePoint(f, venue);
  const rounded = (v: number, limit: number) => Math.min(limit, Math.round(v * 1000) / 1000);
  let best: Pick<CadSpare, 'x' | 'height' | 'depth'> | undefined;
  let clearance = 0.001;
  for (const d of [1, 2, 0.5, 1.5, 0.25]) {
    const dx = x < venue.width / 2 ? d : -d;
    for (const [a, b] of [
      [dx, 0],
      [-dx, 0],
      [0, d],
      [0, -d],
      [dx, d],
      [-dx, -d],
      [dx, -d],
      [-dx, d],
    ]) {
      if (x + a < 0 || x + a > venue.width || depth + b < 0 || depth + b > venue.depth) continue;
      const point = {
        x: rounded(x + a, venue.width),
        height: rounded(height, venue.height),
        depth: rounded(depth + b, venue.depth),
      };
      const gap = show.fixtures.reduce(
        (min, other) => Math.min(min, distance(other, venue, point)),
        Infinity,
      );
      if (gap >= 0.75) return point;
      if (gap > clearance) {
        best = point;
        clearance = gap;
      }
    }
  }
  if (!best) throw Error('Choose a distinct fixture position for the spare.');
  return best;
}

export function suggestSpare(show: Show, id: string, choices: Choices): CadSpare {
  const { f, p } = source(show, id);
  const { occupied, pixels } = reservations(show, choices);
  assertCapacity(show, pixels, 1);
  const position = adjacent(show, f);
  // Start on the source universe, wrapping once instead of exhausting the
  // address space when the last universe happens to be full.
  for (let i = 0; i < MAX_UNIVERSE; i++) {
    const universe = ((f.dmxUniverse - 1 + i) % MAX_UNIVERSE) + 1;
    const slots = occupied.get(universe);
    let run = 0;
    for (let index = 0; index < 512; index++) {
      run = slots?.[index] ? 0 : run + 1;
      if (run === p.channels.length) return { universe, start: index - run + 2, ...position };
    }
  }
  throw Error('No complete DMX footprint is available for the spare.');
}

/** One immutable preview, one reservation table for all proposed heads.
 * Only the detached transfer simulation uses these active candidates.
 * adaptedReplacements mutes each receiver before returning the new patch. */
export function withSpares(show: Show, spares: ReadonlyMap<string, CadSpare>, choices: Choices): Show {
  if (!spares.size) return show;
  const { occupied, reserve, pixels } = reservations(show, choices);
  assertCapacity(show, pixels, spares.size);
  const { venue } = show;
  const fixtures = show.fixtures.slice();
  const names = new Set(fixtures.map((f) => f.name));
  const ids = new Set<string>();
  for (const f of fixtures) {
    ids.add(stableUuid(f.id).toLowerCase());
    if (f.mvr) ids.add(f.mvr.sourceId.toLowerCase());
    if (f.mvr?.focusPoint) ids.add(f.mvr.focusPoint.uuid.toLowerCase());
  }
  for (const [id, s] of spares) {
    assertSpare(s);
    const { f, p } = source(show, id);
    const uuid = spareId(id);
    if (ids.has(uuid)) throw Error('This spare already has a fixture or plot ID in the drawing.');
    ids.add(uuid);
    if (s.x > venue.width || s.height > venue.height || s.depth > venue.depth)
      throw Error('Place the spare inside the venue dimensions.');
    if (fixtures.some((other) => distance(other, venue, s) < 0.001))
      throw Error('The spare position is occupied. Choose a distinct fixture centre.');
    const width = p.channels.length;
    if (s.start + width > 513) throw Error('The full spare mode needs ' + width + ' slots in one universe.');
    if (
      occupied
        .get(s.universe)
        ?.subarray(s.start - 1, s.start - 1 + width)
        .includes(1)
    )
      throw Error('The spare overlaps a reserved DMX address. Choose ' + width + ' free slots.');
    reserve(s.universe, s.start, width);
    let name = ('Spare · ' + f.name).slice(0, 256);
    for (let i = 2; names.has(name); i++) name = ('Spare ' + i + ' · ' + f.name).slice(0, 256);
    names.add(name);
    const base = fixture(
      f.kind,
      f.group,
      s.x / venue.width,
      1 - s.height / venue.height,
      s.depth / venue.depth,
      {
        id: uuid,
        name,
        dmxUniverse: s.universe,
        dmxChannel: s.start,
        watts: 0,
        cable: 0,
      },
    );
    const spare = applyPersonality(base, p, true);
    if (spare.kind !== f.kind || spare.profile !== f.profile)
      throw Error('Reapply the source factory mode before planning a spare.');
    if(s.zoomRate!==undefined){
      if(!canLimitZoom(spare))throw Error('Choose a mode with a mapped zoom range before setting the spare lens rate.');
      spare.zoomRate=s.zoomRate;
    }
    fixtures.push(spare);
  }
  checkPlotIds(fixtures.slice(show.fixtures.length), show.set ?? []);
  return { ...show, fixtures };
}

export function withSpare(show: Show, id: string, spare: CadSpare, choices: Choices = new Map()): Show {
  return withSpares(show, new Map([[id, spare]]), choices);
}
