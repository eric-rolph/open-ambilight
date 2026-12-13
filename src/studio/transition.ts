import type { StageGroupRole } from '../types';
import { groups, type Fixture } from './model';
import type { ExecutorImage } from './executorMix';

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
export type PoseTiming = Record<Exclude<DetailLane, Lane>, number>;
export type Transition = Partial<Record<Lane, Window>> & {
  order?: Wave;
  stagger?: number;
  groups?: Partial<Record<StageGroupRole, Span>>;
  /** Indexed by stable fixture ID. Each window is a fraction of the whole incoming fade. */
  individual?: Record<string, IndividualTiming>;
};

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
  if (!row || row[lane]) return row?.[lane];
  switch (lane) {
    case 'pan':
    case 'tilt':
      return row.position;
    case 'zoom':
    case 'iris':
    case 'frost':
    case 'framing':
    case 'gobo':
      return row.beam;
  }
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

export function validateTransition(
  input: unknown,
  fixtureIds?: ReadonlySet<string>,
): asserts input is Transition {
  for (const [key, value] of Object.entries(data(input))) {
    if (key === 'order') {
      if (!waves.some((wave) => wave === value)) throw Error('Choose a valid transition order.');
    } else if (key === 'stagger') {
      if (!ratio(value) || value > 0.9) throw Error('Transition stagger must be between 0 and 0.9.');
    } else if (key === 'groups') {
      for (const [name, span] of Object.entries(data(value))) {
        if (!Object.hasOwn(groups, name)) throw Error('Choose an existing fixture group for the transition.');
        checkSpan(span, false);
      }
    } else if (key === 'individual') {
      const rows = Object.entries(data(value));
      if (!rows.length || rows.length > 8192)
        throw Error('Select 1–8,192 fixtures for individual transition timing.');
      for (const [id, row] of rows) {
        if (
          !id.trim() ||
          id.length > 128 ||
          /[\x00-\x1f]/.test(id) ||
          Object.hasOwn(Object.prototype, id) ||
          (fixtureIds && !fixtureIds.has(id))
        )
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
export function progress(window: Window | undefined, mix: number): number {
  if (!window) return unit(mix);
  // Decimal group and stagger arithmetic can leave a hard edge a few ulps
  // short. A snap should fire on this frame rather than one frame later.
  if (mix >= window.end - Number.EPSILON * 16) return 1;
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

export function fixtureTiming(plan: Transition, mix: number, f: Fixture, ordinal: number, count: number) {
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
  const position = individual?.position ? progress(individual.position, mix) : progress(plan.position, local);
  const beam = individual?.beam ? progress(individual.beam, mix) : progress(plan.beam, local);
  // Evaluate once per fixture. The same clocks drive preview and output.
  const detail: PoseTiming | undefined = individual && {
    pan: individual.pan ? progress(individual.pan, mix) : position,
    tilt: individual.tilt ? progress(individual.tilt, mix) : position,
    zoom: individual.zoom ? progress(individual.zoom, mix) : beam,
    iris: individual.iris ? progress(individual.iris, mix) : beam,
    frost: individual.frost ? progress(individual.frost, mix) : beam,
    framing: individual.framing ? progress(individual.framing, mix) : beam,
    gobo: individual.gobo ? progress(individual.gobo, mix) : beam,
  };
  return {
    plan,
    mix,
    individual,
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
) {
  if (!current && !previous) {
    dest.fill(0, 0, count * 3);
    return;
  }
  const { plan, pixels, local, order, stagger, individual, mix } = timing;
  const spatial = pixels && local >= 0 && local < 1;
  const up = individual?.up ? progress(individual.up, mix) : progress(plan.up, local),
    down = individual?.down ? progress(individual.down, mix) : progress(plan.down, local),
    hue = individual?.color ? progress(individual.color, mix) : progress(plan.color, local);
  if (!current || !previous) {
    const image = (current ?? previous)!;
    let weight = current ? up : 1 - down;
    const travel = spatial && !(current ? individual?.up : individual?.down);
    for (let i = 0, j = 0; i < count; i++, j += 3) {
      if (travel) {
        const u = i / (count - 1);
        const at = staggered(local, stagger, waveRank(order, u, u));
        weight = current ? progress(plan.up, at) : 1 - progress(plan.down, at);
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
    plan.up ||
    plan.down ||
    plan.color ||
    (!together && (individual?.up || individual?.down || individual?.color))
  );
  const spatialColor = spatial && !individual?.color;
  const spatialUp = spatial && !individual?.up;
  const spatialDown = spatial && !individual?.down;
  const from = previous.bytes,
    to = current.bytes;
  for (let i = 0, j = 0; i < count; i++, j += 3) {
    const u = spatial ? i / (count - 1) : 0;
    const at = spatial ? staggered(local, stagger, waveRank(order, u, u)) : local;
    const color = spatialColor ? progress(plan.color, at) : hue;
    const a = previous.indices ? previous.indices[i] : j;
    const b = current.indices ? current.indices[i] : j;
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
    const level = rising
      ? spatialUp
        ? progress(plan.up, at)
        : up
      : spatialDown
        ? progress(plan.down, at)
        : down;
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
