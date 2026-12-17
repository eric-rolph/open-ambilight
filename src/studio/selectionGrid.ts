import type { Fixture } from './model';
import { computeFixtureLedCoords } from '../engine/stageDesigner';
import { groups, roles } from './stageGroups';

export type GridPoint = { id: string; cell?: number; x: number; y: number; z: number };
export type Spread = {
  axis: 'x' | 'y' | 'z' | 'order' | 'radial';
  every: number;
  offset: number;
  block: number;
  wings: number;
  phase: [number, number];
  delay: [number, number];
  fade: [number, number];
  /** MAtricks distribution shape: linear (default), symmetrical mirror, bounce, or seeded shuffle. */
  style?: 'linear' | 'mirror' | 'bounce' | 'shuffle';
  /** Deterministic shuffle seed (0–65535) used when style === 'shuffle'. */
  seed?: number;
};
export const defaultSpread: Spread = {
  axis: 'order',
  every: 1,
  offset: 0,
  block: 1,
  wings: 1,
  phase: [0, 0],
  delay: [0, 0],
  fade: [0, 0],
};

const maxMembers = 8192;
const sizeError = 'Choose between 1 and 8,192 grid members.';
const validSize = (n: number) => Number.isInteger(n) && n >= 1 && n <= maxMembers;
const axes = ['x', 'y', 'z'] as const;

export function validateSpread(spread: Spread): void {
  if (!spread || ![...axes, 'order', 'radial'].includes(spread.axis)) throw Error('Choose X, Y, Z, radial or selection order.');
  if (spread.style !== undefined && !['linear', 'mirror', 'bounce', 'shuffle'].includes(spread.style))
    throw Error('Choose a valid MAtricks style (linear, mirror, bounce or shuffle).');
  if (spread.seed !== undefined && (!Number.isInteger(spread.seed) || spread.seed < 0 || spread.seed > 65535))
    throw Error('Enter a shuffle seed from 0 to 65535.');
  if (![spread.every, spread.block, spread.wings].every(validSize))
    throw Error('Enter whole-number interleave, block and wing counts from 1 to 8,192.');
  if (!Number.isInteger(spread.offset) || spread.offset < 0 || spread.offset >= spread.every)
    throw Error('Interleave offset starts at zero and must be below the interval.');
  for (const key of ['phase', 'delay', 'fade'] as const) {
    const pair = spread[key];
    const valid = (n: number) =>
      Number.isFinite(n) && (key === 'phase' ? Math.abs(n) <= 360 : n >= 0 && n <= 120);
    if (!Array.isArray(pair) || pair.length !== 2 || !valid(pair[0]) || !valid(pair[1]))
      throw Error(
        key === 'phase'
          ? 'Use phase endpoints from −360° to 360°.'
          : 'Use delay and fade endpoints from 0 to 120 seconds.',
      );
  }
}

/** Match the Tracking editor. A bank of local dimmers supports independent
 * levels. Master RGB alone does not make a partial cell independently editable. */
export function independent(f: Fixture, cell: number) {
  if (!Number.isInteger(cell) || f.ledCount < 2 || cell < 1 || cell > f.ledCount) return false;
  if (!f.personality) return f.profile === 'rgb' || f.profile === 'rgbw';
  if (f.personality.cells !== f.ledCount) return false;
  let rgb = 0;
  for (const ch of f.personality.channels) {
    if (ch.cell !== cell) continue;
    if (ch.role === 'dimmer') return true;
    if (ch.role === 'red') rgb |= 1;
    if (ch.role === 'green') rgb |= 2;
    if (ch.role === 'blue') rgb |= 4;
  }
  return rgb === 7;
}

/** Positions are saved grid coordinates. Moving a fixture later leaves the
 * stored layout intact. Reject overlapping parent/child ownership in a group. */
export function validateGrid(points: GridPoint[], patch: ReadonlyMap<string, Fixture>): void {
  if (!Array.isArray(points) || !validSize(points.length)) throw Error(sizeError);
  const members = new Map<string, Set<number>>();
  for (const p of points) {
    const fixture = p && patch.get(p.id);
    if (!fixture || typeof p.id !== 'string' || !p.id) throw Error('Grid references a missing fixture.');
    if (axes.some((axis) => !Number.isFinite(p[axis]) || Math.abs(p[axis]) > 1e6))
      throw Error('Use finite grid coordinates between −1,000,000 and 1,000,000.');
    if (p.cell !== undefined && !independent(fixture, p.cell))
      throw Error('Choose an independent cell on a multi-cell fixture.');
    const cells = members.get(p.id) ?? new Set<number>();
    if (cells.has(0) || (cells.size && p.cell === undefined) || cells.has(p.cell ?? 0))
      throw Error('Repeated or overlapping grid members. Choose a fixture or its cells once.');
    cells.add(p.cell ?? 0);
    members.set(p.id, cells);
  }
}

/** Resolve one-based patch ordinals immediately. Thereafter selections follow
 * stable IDs across reordering. Dot notation is hierarchical, never fractional. */
export function selectGrid(fixtures: Fixture[], text: string): GridPoint[] {
  if (typeof text !== 'string' || !text.trim() || text.length > 131072)
    throw Error('Select fixtures, cells, a group or all.');
  const patch = new Map(fixtures.map((f) => [f.id, f]));
  if (patch.size !== fixtures.length) throw Error('Resolve duplicate fixture IDs before selecting.');
  const points: GridPoint[] = [];
  const coords = new Map<string, ReturnType<typeof computeFixtureLedCoords>>();
  function add(f: Fixture, cell?: number) {
    if (points.length >= maxMembers) throw Error(sizeError);
    if (cell === undefined) {
      points.push({ id: f.id, x: f.x, y: f.y, z: f.depth });
      return;
    }
    if (cell < 1 || cell > f.ledCount || f.ledCount > 250000)
      throw Error('Choose a cell within the fixture footprint.');
    let path = coords.get(f.id);
    if (!path) {
      path = computeFixtureLedCoords(f, f.ledCount);
      coords.set(f.id, path);
    }
    const { x, y } = path[cell - 1];
    points.push({ id: f.id, cell, x, y, z: f.depth });
  }
  for (const segment of text.toLowerCase().split(/[,+]/)) {
    const token = segment
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/^fixtures? /, '');
    const role = roles.find((key) => key === token || groups[key].toLowerCase() === token);
    if (role || token === 'all') {
      const start = points.length;
      for (const f of fixtures) if (!role || f.group === role) add(f);
      if (points.length === start) throw Error('No fixtures match that selection.');
      continue;
    }
    const match =
      /^([1-9]\d{0,3})(?:\.([1-9]\d{0,5}|\*))?(?:\s*(?:-|–|thru|through)\s*([1-9]\d{0,3})(?:\.([1-9]\d{0,5}))?)?$/.exec(
        token,
      );
    if (!match) throw Error('Use selections like 1 thru 8, 10.2 thru 10.6, 12.* or truss.');
    const a = Number(match[1]),
      b = Number(match[3] ?? match[1]);
    if (Math.max(a, b) > fixtures.length) throw Error('Choose a fixture number in the current patch.');
    if (match[3] && (Boolean(match[2]) !== Boolean(match[4]) || (match[2] && a !== b) || match[2] === '*'))
      throw Error('Use a fixture range or a cell range within one fixture.');
    const f = fixtures[a - 1];
    const first = match[2] === '*' ? 1 : Number(match[2] ?? a);
    const last = match[2] === '*' ? f.ledCount : Number(match[4] ?? match[2] ?? b);
    if (points.length + Math.abs(last - first) + 1 > maxMembers) throw Error(sizeError);
    for (let n = first; ; n += first <= last ? 1 : -1) {
      if (match[2]) add(f, n);
      else add(fixtures[n - 1]);
      if (n === last) break;
    }
  }
  validateGrid(points, patch);
  return points;
}

/** Work in occupied columns, keeping aligned rows together even when 90°
 * rotations introduce numerical noise. Output keeps the stored selection order.
 * Fold alternating wings before blocking so partial blocks mirror at both edges. */
export function distribute(
  points: GridPoint[],
  spread: Spread,
): Array<
  GridPoint & {
    rank: number;
    phase: number;
    delay: number;
    fade: number;
  }
> {
  validateSpread(spread);
  if (!Array.isArray(points) || points.length > maxMembers) throw Error(sizeError);
  const { axis, every, offset, block, wings, style, seed = 0 } = spread;
  let cx = 0.5, cy = 0.5, cz = 0.5;
  if (axis === 'radial' && points.length) {
    cx = points.reduce((s, p) => s + p.x, 0) / points.length;
    cy = points.reduce((s, p) => s + p.y, 0) / points.length;
    cz = points.reduce((s, p) => s + p.z, 0) / points.length;
  }
  const keys = points.map((p, i) =>
    axis === 'order'
      ? i
      : axis === 'radial'
        ? Math.round(Math.hypot(p.x - cx, p.y - cy, p.z - cz) * 1e8)
        : Math.round(p[axis] * 1e8),
  );
  let columns = [...new Set(keys)].sort((a, b) => a - b).filter((_, i) => i % every === offset);
  if (style === 'shuffle' && columns.length > 1) {
    // Deterministic Fisher-Yates MAtricks shuffle (repeatable across seeks/reloads)
    columns = columns.slice();
    let s = (seed ^ 0x9e3779b9) >>> 0;
    for (let i = columns.length - 1; i > 0; i--) {
      s = Math.imul(s ^ (s >>> 15), 0x85ebca6b) >>> 0;
      s = Math.imul(s ^ (s >>> 13), 0xc2b2ae35) >>> 0;
      const j = (s ^ (s >>> 16)) % (i + 1);
      [columns[i], columns[j]] = [columns[j], columns[i]];
    }
  }
  const n = columns.length;
  if (!n) return [];
  const folds = Math.min(n, wings);
  const bands = new Map<number, number>();
  let highest = 0;
  for (const [i, key] of columns.entries()) {
    // Twice the distance to the nearest outer wing boundary, in integer
    // half-column units. An odd center belongs to the nearest complete block.
    const t = ((2 * i + 1) * folds) % (4 * n);
    const distance = Math.min(t, 4 * n - t);
    let band = Math.max(0, Math.floor((distance - 1) / (2 * folds * block)));
    if (style === 'mirror' && n > 1) {
      const half = (n - 1) / 2;
      band = Math.floor(Math.abs(i - half) / block);
    } else if (style === 'bounce' && n > 1) {
      const period = Math.max(1, Math.floor(n / 2));
      const pos = i % (2 * period);
      band = Math.floor((pos < period ? pos : 2 * period - 1 - pos) / block);
    }
    highest = Math.max(highest, band);
    bands.set(key, band);
  }
  const result = [];
  for (const [i, p] of points.entries()) {
    const band = bands.get(keys[i]);
    if (band === undefined) continue;
    const rank = highest ? band / highest : 0;
    const value = ([a, b]: [number, number]) => (rank === 1 ? b : a + rank * (b - a));
    result.push({
      ...p,
      rank,
      phase: value(spread.phase),
      delay: value(spread.delay),
      fade: value(spread.fade),
    });
  }
  return result;
}
