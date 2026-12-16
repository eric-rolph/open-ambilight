import type { StageGroupRole } from '../types';
import { groups, type Fixture } from './model';
import type { ExecutorImage } from './executorMix';
import { isNative, type NativeLane } from './nativeFrame';
import type { GoboWheel } from './goboSlots';

export const lanes = ['up', 'down', 'color', 'position', 'beam'] as const;
export const detailLanes = [...lanes, 'pan', 'tilt', 'zoom', 'iris', 'frost', 'framing', 'gobo'] as const;
export const waves = ['together', 'left', 'right', 'center', 'edges', 'forward', 'reverse'] as const;
export const eases = ['linear', 'smooth', 'in', 'out', 'hold'] as const;
export type Lane = (typeof lanes)[number];
export type DetailLane = (typeof detailLanes)[number];
export type Wave = (typeof waves)[number];
type Span = { start: number; end: number };
export type Window = Span & { ease: (typeof eases)[number] };
export type IndividualTiming = Partial<Record<DetailLane, Window>>;
// Fine-grained clocks are internal to recipes. Existing cue parts and the
// timing editor retain their documented framing, gobo and beam families.
type OpticalLane = NativeLane | GoboWheel | 'focusDistance' | 'pattern';
export type RecipeLane = DetailLane | OpticalLane;
export type PoseTiming = Record<Exclude<DetailLane, Lane>, number> & Partial<Record<OpticalLane, number>>;
export type CuePart = {
  number: number;
  name: string;
  fixtures: string[];
  lanes: DetailLane[];
  delay: number;
  duration: number;
  ease: Window['ease'];
};
export type Transition = Partial<Record<Lane, Window>> & {
  order?: Wave;
  stagger?: number;
  groups?: Partial<Record<StageGroupRole, Span>>;
  /** Fractions of the assigned part, or of the base fade for unassigned lanes. */
  individual?: Record<string, IndividualTiming>;
  /** Independently delayed changes, measured from the same GO as the base fade. */
  parts?: CuePart[];
  /** During a main cue fade, point position parts at the path's arrival phase. */
  landPosition?: boolean;
};

export function cueDuration(cue: {
  fade: number;
  transition?: Transition;
  recipes?: import('./recipeDesk').Recipe[];
}): number {
  let duration = cue.fade;
  if (cue.transition?.parts)
    for (const part of cue.transition.parts) duration = Math.max(duration, part.delay + part.duration);
  for (const r of cue.recipes ?? [])
    if (r.timed) {
      // Reserve the authored window even if a smaller replacement group uses
      // only the first rank. Changing the patch must not retime the next GO.
      for (const i of [0, 1]) duration = Math.max(duration, r.spread.delay[i] + r.spread.fade[i]);
    }
  return duration;
}

const families: Partial<Record<DetailLane, 'position' | 'beam'>> = {
  pan: 'position',
  tilt: 'position',
  zoom: 'beam',
  iris: 'beam',
  frost: 'beam',
  framing: 'beam',
  gobo: 'beam',
};

/** For one-off desk and paperwork lookups. Live rendering indexes the patch once per frame. */
export function partFor(t: Transition | undefined, id: string, lane: DetailLane): CuePart | undefined {
  const family = families[lane];
  return t?.parts?.find(
    (p) => (p.lanes.includes(lane) || (family && p.lanes.includes(family))) && p.fixtures.includes(id),
  );
}

function overrides(t: Transition | undefined, id: string) {
  return t?.individual && Object.hasOwn(t.individual, id) ? t.individual[id] : undefined;
}

/** Only explicit overrides. For all other lanes the local group and wave timing still applies. */
export function individualWindow(
  t: Transition | undefined,
  id: string,
  lane: DetailLane,
): Window | undefined {
  const row = overrides(t, id);
  return row?.[lane] ?? (families[lane] && row?.[families[lane]]);
}

function data(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    throw Error('Use an object for transition settings.');
  for (const key of Reflect.ownKeys(value)) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !field?.enumerable || !('value' in field))
      throw Error('Use plain data fields for transition settings.');
  }
  return value as Record<string, unknown>;
}

const ratio = (x: unknown): x is number => typeof x === 'number' && x >= 0 && x <= 1;
function checkSpan(input: unknown, lane: boolean) {
  const span = data(input);
  if (
    Object.keys(span).length !== (lane ? 3 : 2) ||
    !ratio(span.start) ||
    !ratio(span.end) ||
    span.start > span.end ||
    (lane && !eases.some((ease) => ease === span.ease))
  )
    throw Error('Transition windows need ordered start and end values from 0 to 1 and a valid lane easing.');
}

function validFixtureId(id: unknown, fixtureIds?: ReadonlySet<string>): id is string {
  return (
    typeof id === 'string' &&
    !!id.trim() &&
    id.length <= 128 &&
    !/[\x00-\x1f]/.test(id) &&
    !Object.hasOwn(Object.prototype, id) &&
    (!fixtureIds || fixtureIds.has(id))
  );
}

function partList(input: unknown, max: number, field: string): unknown[] {
  if (
    !Array.isArray(input) ||
    Object.getPrototypeOf(input) !== Array.prototype ||
    !input.length ||
    input.length > max ||
    Reflect.ownKeys(input).length !== input.length + 1
  )
    throw Error('A transition needs a list of 1–' + max + ' ' + field + '.');
  for (let j = 0; j < input.length; j++) {
    const item = Object.getOwnPropertyDescriptor(input, j);
    if (!item?.enumerable || !('value' in item))
      throw Error('Use plain entries for transition ' + field + '.');
  }
  return input;
}

// Each set bit represents a concrete attribute. Family assignments own all
// their children, even when one child has a shorter individual window.
const attributes = new Map(
  detailLanes.map((lane) => [
    lane,
    detailLanes.reduce((bits, key, i) => bits | (key === lane || families[key] === lane ? 1 << i : 0), 0),
  ]),
);
const seconds = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 120;
function validateParts(input: unknown, fixtureIds?: ReadonlySet<string>) {
  const numbers = new Set<number>();
  const assigned = new Map<string, number>();
  for (const item of partList(input, 99, 'cue parts')) {
    const p = data(item);
    if (
      Object.keys(p).length !== 7 ||
      !seconds(p.delay) ||
      !seconds(p.duration) ||
      !eases.some((ease) => p.ease === ease)
    )
      throw Error('Use transition part delays and durations of 0–120 seconds and a valid easing.');
    const n = p.number;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 99 || numbers.has(n))
      throw Error('Use a unique transition part number from 1 to 99.');
    numbers.add(n);
    if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 64 || /[\x00-\x1f\x7f]/.test(p.name))
      throw Error('Name transition part ' + n + ' using 1–64 printable characters.');
    let bits = 0;
    for (const key of partList(p.lanes, detailLanes.length, 'part attributes')) {
      const mask = attributes.get(key as DetailLane);
      if (!mask || bits & mask)
        throw Error(
          'Choose distinct transition attributes in part ' + n + '. Families include their children.',
        );
      bits |= mask;
    }
    for (const id of partList(p.fixtures, 8192, 'part fixtures')) {
      if (!validFixtureId(id, fixtureIds))
        throw Error('Transition part ' + n + ' needs existing fixture IDs.');
      const previous = assigned.get(id) ?? 0;
      if (bits & previous)
        throw Error('Transition part ' + n + ' repeats a fixture attribute. Assign each attribute once.');
      assigned.set(id, previous | bits);
    }
  }
}

export function validateTransition(
  input: unknown,
  fixtureIds?: ReadonlySet<string>,
): asserts input is Transition {
  for (const [key, value] of Object.entries(data(input))) {
    if (key === 'order') {
      if (!waves.some((wave) => wave === value)) throw Error('Choose a valid transition order.');
    } else if (key === 'stagger') {
      if (!ratio(value) || value > 0.9) throw Error('Transition stagger must be between 0 and 0.9.');
    } else if (key === 'landPosition') {
      if (typeof value !== 'boolean') throw Error('Choose whether the position path starts at arrival.');
    } else if (key === 'groups') {
      for (const [name, span] of Object.entries(data(value))) {
        if (!Object.hasOwn(groups, name)) throw Error('Choose an existing fixture group for the transition.');
        checkSpan(span, false);
      }
    } else if (key === 'parts') validateParts(value, fixtureIds);
    else if (key === 'individual') {
      const rows = Object.entries(data(value));
      if (!rows.length || rows.length > 8192)
        throw Error('Select 1–8,192 fixtures for individual transition timing.');
      for (const [id, row] of rows) {
        if (!validFixtureId(id, fixtureIds))
          throw Error('Individual transition timing needs an existing fixture ID.');
        const fields = Object.entries(data(row));
        if (!fields.length) throw Error('Choose at least one individual transition lane.');
        for (const [lane, window] of fields) {
          if (!detailLanes.some((name) => name === lane)) throw Error('Unknown individual transition lane.');
          checkSpan(window, true);
        }
      }
    } else if (lanes.some((lane) => lane === key)) checkSpan(value, true);
    else throw Error('Unexpected transition field.');
  }
}

const unit = (value: number) => Math.max(0, Math.min(1, value));
export function progress(window: Window | undefined, mix: number, tolerance = Number.EPSILON * 16): number {
  if (!window) return unit(mix);
  // Decimal group and stagger arithmetic can leave a hard edge a few ulps
  // short. A snap should fire on this frame rather than one frame later.
  if (mix >= window.end - tolerance) return 1;
  if (mix <= window.start || window.ease === 'hold') return 0;
  const t = (mix - window.start) / (window.end - window.start);
  switch (window.ease) {
    case 'smooth':
      return t * t * (3 - 2 * t);
    case 'in':
      return t * t;
    case 'out':
      return t * (2 - t);
    default:
      return t;
  }
}

/** Spatial waves use the stage X axis. Forward and reverse follow fixture list order. */
export function waveRank(order: Wave, x: number, index: number): number {
  switch (order) {
    case 'left':
      return unit(x);
    case 'right':
      return 1 - unit(x);
    case 'center':
      return Math.abs(2 * unit(x) - 1);
    case 'edges':
      return 1 - Math.abs(2 * unit(x) - 1);
    case 'forward':
      return unit(index);
    case 'reverse':
      return 1 - unit(index);
    default:
      return 0;
  }
}

// Preserve negative local time until the final lane. A snap at 0 must
// wait for its fixture's start, including a zero-duration group window.
function staggered(at: number, amount: number, rank: number) {
  if (at >= 1 || !amount) return at;
  return (at - amount * rank) / (1 - amount);
}

type PartClock = { at: number; window: Window; tolerance: number };
type LaneClocks = Partial<Record<DetailLane, PartClock>> & { optics?: Map<OpticalLane, PartClock> };
export type RecipeTime = {
  id: string;
  cell?: number;
  lanes: RecipeLane[];
  delay: number;
  duration: number;
  ease?: Window['ease'];
};
const sharedLane = (lane: RecipeLane): lane is DetailLane =>
  (detailLanes as readonly string[]).includes(lane);
type PartClocks = {
  base: number;
  rows: Map<string, LaneClocks>;
  cells?: Map<string, Map<number, LaneClocks>>;
};

/** Build once per look per frame. The editor can change lists and timing in
 * place, so never reuse assignments from another frame or playback step. */
export function compilePartClocks(
  plan: Transition,
  mix: number,
  fade: number,
  times?: RecipeTime[],
  duration?: number,
): PartClocks | undefined {
  if (!plan.parts && !times?.length) return;
  const elapsed = mix * (duration ?? cueDuration({ fade, transition: plan }));
  const rows = new Map<string, LaneClocks>();
  // Subtracting cue times near the end of a long timeline loses a few ps.
  // Keep pre-delay negative to hold even an individual snap at 0%.
  const epsilon = 1e-10;
  for (const p of plan.parts ?? []) {
    const age = elapsed - p.delay;
    const clock = {
      at: age < -epsilon ? -1 : age >= p.duration - epsilon ? 1 : Math.max(0, age / p.duration),
      // Carry the same time tolerance through normalization for snaps inside a part.
      tolerance: p.duration ? Math.min(1e-7, epsilon / p.duration) : 0,
      window: { start: 0, end: 1, ease: p.ease },
    };
    for (const id of p.fixtures) {
      let row = rows.get(id);
      if (!row) rows.set(id, (row = {}));
      for (const lane of p.lanes) row[lane] = clock;
    }
  }
  let cells: PartClocks['cells'];
  for (const p of times ?? []) {
    const age = elapsed - p.delay;
    const clock: PartClock = {
      at: age < -epsilon ? -1 : age >= p.duration - epsilon ? 1 : Math.max(0, age / p.duration),
      window: { start: 0, end: 1, ease: p.ease ?? 'linear' },
      tolerance: epsilon,
    };
    let row;
    if (p.cell) {
      cells ??= new Map();
      let members = cells.get(p.id);
      if (!members) cells.set(p.id, (members = new Map()));
      row = members.get(p.cell);
      if (!row) members.set(p.cell, (row = {}));
    } else {
      row = rows.get(p.id);
      if (!row) rows.set(p.id, (row = {}));
    }
    for (const lane of p.lanes) {
      if (sharedLane(lane)) row[lane] = clock;
      else (row.optics ??= new Map()).set(lane, clock);
    }
  }
  return { base: elapsed >= fade - epsilon ? 1 : unit(elapsed / fade), rows, cells };
}

function partProgress(clock: PartClock, window?: Window) {
  return progress(window ?? clock.window, clock.at, clock.tolerance);
}

export function fixtureTiming(
  plan: Transition,
  mix: number,
  f: Pick<Fixture, 'id' | 'group' | 'kind' | 'ledCount' | 'x'>,
  ordinal: number,
  count: number,
  clocks?: PartClocks | number,
) {
  const parts = typeof clocks === 'number' ? compilePartClocks(plan, mix, clocks) : clocks;
  if (plan.parts && !parts) throw Error('Include the base fade when sampling multipart transitions.');
  if (parts) mix = parts.base;
  const row = parts?.rows.get(f.id);
  const span = plan.groups?.[f.group];
  const group = !span
    ? mix
    : mix < span.start
      ? -1
      : mix >= span.end
        ? 1
        : (mix - span.start) / (span.end - span.start);
  const order = plan.order ?? 'together';
  const stagger = order === 'together' ? 0 : (plan.stagger ?? 0);
  const pixels = stagger > 0 && count === 1 && f.kind === 'strip' && f.ledCount > 1;
  const rank = count === 1 ? 0 : waveRank(order, f.x, ordinal / (count - 1));
  const local = staggered(group, stagger, rank);
  const individual = overrides(plan, f.id);
  const position = row?.position
    ? partProgress(row.position, individual?.position)
    : individual?.position
      ? progress(individual.position, mix)
      : progress(plan.position, local);
  const beam = row?.beam
    ? partProgress(row.beam, individual?.beam)
    : individual?.beam
      ? progress(individual.beam, mix)
      : progress(plan.beam, local);
  // A child in a part may inherit a more specific individual family timing.
  // A child with its own individual window runs it inside the parent's part.
  const axis = (key: Exclude<DetailLane, Lane>, family: 'position' | 'beam', fallback: number) => {
    const own = individual?.[key];
    if (row?.[key]) return partProgress(row[key], own ?? individual?.[family]);
    if (!own) return fallback;
    return row?.[family] ? partProgress(row[family], own) : progress(own, mix);
  };
  const detail: PoseTiming | undefined = (individual || row) && {
    pan: axis('pan', 'position', position),
    tilt: axis('tilt', 'position', position),
    zoom: axis('zoom', 'beam', beam),
    iris: axis('iris', 'beam', beam),
    frost: axis('frost', 'beam', beam),
    framing: axis('framing', 'beam', beam),
    gobo: axis('gobo', 'beam', beam),
  };
  if (detail && row?.optics) {
    for (const [key, clock] of row.optics) {
      const family = key === 'focusDistance' ? 'beam' : isNative(key) ? 'framing' : 'gobo';
      detail[key] = partProgress(clock, individual?.[family] ?? individual?.beam);
    }
  }
  return {
    plan,
    cells: parts?.cells?.get(f.id),
    mix,
    individual,
    row,
    detail,
    order,
    stagger,
    pixels,
    // A batten has one motor but many diodes. Time the physical axes once
    // at the fixture's rank and delay individual LEDs from the group start.
    local: pixels ? group : local,
    position,
    beam,
  };
}

function sameWindow(a: Window, b: Window | undefined) {
  return a === b || !!(b && a.start === b.start && a.end === b.end && a.ease === b.ease);
}

/**
 * Mix graded endpoints into reusable floating-point space before bus fades,
 * group and master. Missing endpoints are black on the main stack. An executor
 * uses the neutral image for its blend mode (underlay, white or black).
 */
export function transitionPixels(
  dest: Float64Array,
  count: number,
  current: ExecutorImage | undefined,
  previous: ExecutorImage | undefined,
  timing: ReturnType<typeof fixtureTiming>,
  neutral: Float64Array | number = 0,
  probe?: import('./renderProbe').FadeProbe,
) {
  if (!current && !previous) {
    dest.fill(0, 0, count * 3);
    return;
  }
  const { plan, pixels, local, order, stagger, individual, mix, row } = timing;
  const upAt = row?.up?.at ?? (individual?.up ? mix : local);
  const downAt = row?.down?.at ?? (individual?.down ? mix : local);
  const colorAt = row?.color?.at ?? (individual?.color ? mix : local);
  const upWindow = individual?.up ?? row?.up?.window ?? plan.up;
  const downWindow = individual?.down ?? row?.down?.window ?? plan.down;
  const colorWindow = individual?.color ?? row?.color?.window ?? plan.color;
  const spatialUp = pixels && !individual?.up && upAt >= 0 && upAt < 1;
  const spatialDown = pixels && !individual?.down && downAt >= 0 && downAt < 1;
  const spatialColor = pixels && !individual?.color && colorAt >= 0 && colorAt < 1;
  const up = progress(upWindow, upAt, row?.up?.tolerance),
    down = progress(downWindow, downAt, row?.down?.tolerance),
    hue = progress(colorWindow, colorAt, row?.color?.tolerance);
  const upEdge = spatialUp && row?.up ? row.up.tolerance / (1 - stagger) : undefined;
  const downEdge = spatialDown && row?.down ? row.down.tolerance / (1 - stagger) : undefined;
  const colorEdge = spatialColor && row?.color ? row.color.tolerance / (1 - stagger) : undefined;
  if (!current || !previous) {
    const image = (current ?? previous)!;
    const travel = current ? spatialUp : spatialDown;
    for (let i = 0, j = 0; i < count; i++, j += 3) {
      let weight = current ? up : 1 - down;
      if (travel) {
        const u = i / (count - 1);
        const at = staggered(current ? upAt : downAt, stagger, waveRank(order, u, u));
        weight = current ? progress(upWindow, at, upEdge) : 1 - progress(downWindow, at, downEdge);
      }
      const cell = timing.cells?.get(i + 1);
      const clock = current ? cell?.up : cell?.down;
      if (clock) weight = current ? partProgress(clock) : 1 - partProgress(clock);
      if (probe?.cell === i + 1) {
        probe.level = current ? weight : 1 - weight;
        probe.lane = current ? 'up' : 'down';
      }
      const k = image.indices ? image.indices[i] : j;
      for (let c = 0; c < 3; c++) {
        const base = typeof neutral === 'number' ? neutral : neutral[j + c];
        dest[j + c] = image.bytes[k + c] * weight + base * (1 - weight);
      }
    }
    return;
  }
  // A transfer can express one formerly shared group window as three
  // equal absolute windows. Preserve its original RGB crossfade in that case.
  const together =
    individual?.color &&
    sameWindow(individual.color, individual.up) &&
    sameWindow(individual.color, individual.down);
  const split = !!(
    timing.cells ||
    plan.up ||
    plan.down ||
    plan.color ||
    row?.color ||
    row?.up ||
    row?.down ||
    (!together && (individual?.up || individual?.down || individual?.color))
  );
  const spatial = spatialColor || spatialUp || spatialDown;
  const from = previous.bytes,
    to = current.bytes;
  for (let i = 0, j = 0; i < count; i++, j += 3) {
    const u = spatial ? i / (count - 1) : 0;
    const rank = spatial ? waveRank(order, u, u) : 0;
    const cell = timing.cells?.get(i + 1);
    const color = cell?.color
      ? partProgress(cell.color)
      : spatialColor
        ? progress(colorWindow, staggered(colorAt, stagger, rank), colorEdge)
        : hue;
    const a = previous.indices ? previous.indices[i] : j;
    const b = current.indices ? current.indices[i] : j;
    if (probe?.cell === i + 1) {
      probe.color = color;
      probe.level = color;
      probe.lane = 'together';
    }
    if (!split) {
      for (let c = 0; c < 3; c++) dest[j + c] = from[a + c] * (1 - color) + to[b + c] * color;
      continue;
    }
    // Separate the dimmer from chromaticity. A fade through black inherits
    // the lit endpoint's hue. Renormalize between saturated colors so the
    // programmed peak stays constant during a color-only change.
    const oldPeak = Math.max(from[a], from[a + 1], from[a + 2]);
    const newPeak = Math.max(to[b], to[b + 1], to[b + 2]);
    const rising = newPeak > oldPeak;
    const clock = rising ? cell?.up : cell?.down;
    const level = clock
      ? partProgress(clock)
      : rising
        ? spatialUp
          ? progress(upWindow, staggered(upAt, stagger, rank), upEdge)
          : up
        : spatialDown
          ? progress(downWindow, staggered(downAt, stagger, rank), downEdge)
          : down;
    if (probe?.cell === i + 1) {
      probe.level = level;
      probe.lane = rising ? 'up' : 'down';
    }
    if (level === color && (level === 0 || level === 1)) {
      const image = level ? to : from;
      const k = level ? b : a;
      dest[j] = image[k];
      dest[j + 1] = image[k + 1];
      dest[j + 2] = image[k + 2];
      continue;
    }
    const peak = oldPeak * (1 - level) + newPeak * level;
    // Cross-multiply the two peak-normalized colors to avoid two divisions
    // for every LED. The common denominator cancels in the final gain.
    const w0 = newPeak ? (1 - color) * newPeak : 1;
    const w1 = oldPeak ? color * oldPeak : 1;
    const r = from[a] * w0 + to[b] * w1;
    const g = from[a + 1] * w0 + to[b + 1] * w1;
    const blue = from[a + 2] * w0 + to[b + 2] * w1;
    const gain = peak ? peak / Math.max(r, g, blue) : 0;
    dest[j] = r * gain;
    dest[j + 1] = g * gain;
    dest[j + 2] = blue * gain;
  }
}
