import type { StageGroupRole } from '../types';
import { roles, validateRig, type Fixture } from './model';
import { isPixelBank, physicalBank, type PixelBank, type PixelFeed } from './pixelLook';

export type TourRules = {
  mode: 'identity' | 'spatial' | 'spread' | 'capability';
  roles: Partial<Record<StageGroupRole, StageGroupRole | null>>;
  pins: Record<string, string[]>;
  feeds?: Partial<Record<PixelBank,PixelFeed>>;
};
export type TourLink = {
  source: string;
  targets: string[];
  reason: 'id' | 'name' | 'position' | 'manual' | 'unmapped' | 'skip';
};

const isRole = (x: unknown): x is StageGroupRole => roles.includes(x as StageGroupRole);
const unsafe = (key: string) => key === 'prototype' || Object.hasOwn(Object.prototype, key);

function keys(record: unknown, label: string): string[] {
  if (
    !record ||
    typeof record !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(record))
  )
    throw Error('Use a plain object for ' + label + '.');
  const names = Reflect.ownKeys(record);
  for (const key of names) {
    const field = Object.getOwnPropertyDescriptor(record, key)!;
    if (typeof key !== 'string' || unsafe(key) || !field.enumerable || !('value' in field))
      throw Error('Invalid or unsafe field in ' + label + '.');
  }
  return names as string[];
}

function list(value: unknown, max: number, label: string): asserts value is unknown[] {
  if (
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    value.length > max ||
    Reflect.ownKeys(value).length !== value.length + 1
  )
    throw Error('Use a list of up to ' + max + ' ' + label + '.');
  for (let i = 0; i < value.length; i++) {
    const field = Object.getOwnPropertyDescriptor(value, i);
    if (!field?.enumerable || !('value' in field)) throw Error('Invalid entry in ' + label + '.');
  }
}
function rigIds(fixtures: readonly Fixture[], label: string) {
  list(fixtures, 8192, label + ' fixtures');
  const ids = new Set<string>();
  for (const f of fixtures) {
    if (
      !f ||
      Object.getPrototypeOf(f) !== Object.prototype ||
      !Object.hasOwn(f, 'id') ||
      typeof f.id !== 'string' ||
      unsafe(f.id) ||
      ids.has(f.id)
    )
      throw Error('Missing, unsafe or duplicate ' + label + ' fixture ID.');
    ids.add(f.id);
  }
  validateRig([...fixtures]);
  return ids;
}

/** Reject stale pins before assigning anything. A pin claims its entire target list
 * exclusively, even if it overrides a role redirect or disables that source. */
export function validateRules(
  source: readonly Fixture[],
  destination: readonly Fixture[],
  value: unknown,
): TourRules {
  const fields = keys(value, 'tour rules');
  if (fields.length !== (fields.includes('feeds') ? 4 : 3) || !['mode', 'roles', 'pins'].every((key) => fields.includes(key)))
    throw Error('Supply only mode, roles and pins plus optional pixel feeds for the tour map.');
  const rules = value as TourRules;
  if (!['identity', 'spatial', 'spread', 'capability'].includes(rules.mode))
    throw Error('Choose identity, spatial, spread or capability mapping.');
  for (const group of keys(rules.roles, 'role mappings')) {
    if (!isRole(group) || !(rules.roles[group] === null || isRole(rules.roles[group])))
      throw Error('Unknown source or destination role.');
  }
  const from = rigIds(source, 'source');
  const to = rigIds(destination, 'destination');
  if (fields.includes('feeds')) {
    const outputs = new Set(destination.map(physicalBank));
    for (const bank of keys(rules.feeds, 'pixel feeds')) {
      if (!isPixelBank(bank) || !outputs.has(bank)) throw Error('Unknown destination pixel bank.');
      const value = rules.feeds![bank];
      if (value !== 'layers' && !isPixelBank(value))
        throw Error('Unknown source pixel feed.');
    }
  }
  const claimed = new Set<string>();
  for (const id of keys(rules.pins, 'manual pins')) {
    if (!from.has(id)) throw Error('Unknown source fixture in manual pins. Refresh the map.');
    const targets = rules.pins[id];
    list(targets, 8192, 'pinned destinations per source');
    for (const target of targets) {
      if (!to.has(target)) throw Error('Unknown destination fixture in manual pins. Refresh the map.');
      if (claimed.has(target)) throw Error('Duplicate destination in manual pins. Assign each fixture once.');
      claimed.add(target);
    }
  }
  return rules;
}

type Unit = {
  f: Fixture;
  index: number;
  key: string;
  lamp: boolean;
  axes: number;
  features: number;
  cells: number;
};
function unit(f: Fixture, index: number, capability: boolean): Unit {
  const channels = f.personality?.channels;
  const pan = channels ? channels.some((c) => c.role === 'pan') : f.kind === 'moving_head';
  const tilt = channels
    ? channels.some((c) => c.role === 'tilt')
    : pan || (capability ? f.optic === 'batten' : !!f.optic);
  return {
    f,
    index,
    key: f.kind + '/' + f.name.trim().normalize('NFC').toLowerCase(),
    lamp: f.kind === 'moving_head' || f.kind === 'spot',
    axes: Number(pan) * 2 + Number(tilt),
    features:
      (channels?.some((c) => c.role === 'zoom') ? 1 : 0) |
      (channels?.some((c) => c.role === 'focus') ? 2 : 0) |
      (channels?.some((c) => c.role === 'gobo') ? 4 : 0),
    cells: Math.log2(f.ledCount),
  };
}
function ordered(a: Unit, b: Unit) {
  return a.f.x - b.f.x || a.f.y - b.f.y || a.f.depth - b.f.depth || a.index - b.index;
}
// Rig coordinates are normalized. A change in beam family or motor capability
// costs more than the largest corner-to-corner distance on the stage.
function cost(a: Unit, b: Unit) {
  const x = a.f.x - b.f.x,
    y = a.f.y - b.f.y,
    z = a.f.depth - b.f.depth;
  return (
    x * x +
    y * y +
    z * z +
    (a.lamp === b.lamp ? 0 : 16) +
    (a.axes === b.axes ? 0 : 8) +
    (a.f.kind === b.f.kind ? 0 : 4) +
    (a.f.optic === b.f.optic ? 0 : 4) +
    (a.f.profile === b.f.profile ? 0 : 0.04) +
    0.01 * Math.abs(a.cells - b.cells)
  );
}

type Match = (a: Unit, b: Unit) => void;
type Metric = (a: Unit, b: Unit) => number;
// More expensive than every finite pairing in the largest allowed rig
// combined. The Hungarian solver needs finite potentials even for a row
// with no eligible targets. Such pairs never make it into the result.
const forbidden = 1e6;

/** Rectangular Hungarian assignment. Match the smaller side in full, including
 * when an incoming tour has fewer lamps. The original arrays stay untouched. */
function assign(from: Unit[], to: Unit[], pair: Match, metric: Metric = cost) {
  if (!from.length || !to.length) return;
  const rows = from.length <= to.length ? from : to;
  const cols = rows === from ? to : from;
  const m = rows.length,
    n = cols.length;
  const link: Match = rows === from ? pair : (a, b) => pair(b, a);
  const distanceOf: Metric = rows === from ? metric : (a, b) => metric(b, a);

  // Huge pixel walls must not build a quadratic cost table or run a cubic
  // solver. Use a deterministic nearest free neighbor in stage order instead.
  if (m * m * n > 80000000) {
    const used = new Uint8Array(n);
    for (const a of rows) {
      let best = -1,
        distance = forbidden;
      for (let j = 0; j < n; j++) {
        if (used[j]) continue;
        const d = distanceOf(a, cols[j]);
        if (d < distance) {
          best = j;
          distance = d;
          if (!distance) break;
        }
      }
      if (best < 0) continue;
      used[best] = 1;
      link(a, cols[best]);
    }
    return;
  }

  const values = new Float64Array(m * n);
  for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) values[i * n + j] = distanceOf(rows[i], cols[j]);
  // Column zero holds the next unmatched row. Potentials preserve the cost
  // of a complete assignment while the shortest augmenting path is sought.
  const u = new Float64Array(m + 1),
    v = new Float64Array(n + 1);
  const owner = new Int32Array(n + 1),
    prev = new Int32Array(n + 1);
  const seen = new Uint8Array(n + 1),
    min = new Float64Array(n + 1);
  for (let i = 1; i <= m; i++) {
    owner[0] = i;
    min.fill(Infinity);
    seen.fill(0);
    let j = 0;
    do {
      seen[j] = 1;
      const row = owner[j];
      let delta = Infinity,
        next = 0;
      for (let k = 1; k <= n; k++) {
        if (seen[k]) continue;
        const distance = values[(row - 1) * n + k - 1] - u[row] - v[k];
        if (distance < min[k]) {
          min[k] = distance;
          prev[k] = j;
        }
        // Among tied paths favor a free column. Banks of coincident lights
        // otherwise visit every earlier assignment on each new row.
        if (min[k] < delta || (min[k] === delta && owner[next] && !owner[k])) {
          delta = min[k];
          next = k;
        }
      }
      for (let k = 0; k <= n; k++) {
        if (seen[k]) {
          u[owner[k]] += delta;
          v[k] -= delta;
        } else min[k] -= delta;
      }
      j = next;
    } while (owner[j]);
    do {
      const k = prev[j];
      owner[j] = owner[k];
      j = k;
    } while (j);
  }
  for (let j = 1; j <= n; j++)
    if (owner[j] && values[(owner[j] - 1) * n + j - 1] < forbidden) link(rows[owner[j] - 1], cols[j - 1]);
}

function difference(a: Unit, b: Unit) {
  const axes = a.axes ^ b.axes;
  return (
    (axes & 1 ? 4 : 0) +
    (axes & 2 ? 4 : 0) +
    (a.f.kind === b.f.kind ? 0 : 2) +
    (a.f.optic === b.f.optic ? 0 : 1)
  );
}

/** Let each target keep the best family available on its permitted routes.
 * This check precedes both primary matching and cloning. For example, a
 * second static spot should follow another copy of the only static spot,
 * even when a nearby moving head has not been assigned a primary yet. */
function capabilityMetric(
  from: Unit[],
  to: Unit[],
  links: TourLink[],
  route: (u: Unit) => StageGroupRole | null | undefined,
): Metric {
  const routes = from.map(route);
  function rank(a: Unit, b: Unit) {
    const group = routes[a.index];
    if (a.lamp !== b.lamp || (group !== undefined && group !== b.f.group)) return forbidden;
    return difference(a, b);
  }
  const donors = from.filter((a) => links[a.index].reason === 'unmapped');
  const cache = new Map<string, number>();
  const best = to.map((b) => {
    const key = [b.f.group, b.axes, b.f.kind, b.f.optic].join('/');
    const saved = cache.get(key);
    if (saved !== undefined) return saved;
    let low = forbidden;
    for (const a of donors) {
      low = Math.min(low, rank(a, b));
      if (!low) break;
    }
    cache.set(key, low);
    return low;
  });
  return (a, b) => {
    if (best[b.index] === forbidden || rank(a, b) !== best[b.index]) return forbidden;
    const lost = a.features & ~b.features;
    // A modest group preference lets a physically adjacent lamp win over
    // one on the opposite side of the room. Explicit routes are hard limits.
    return (
      cost(a, b) +
      ((routes[a.index] ?? a.f.group) === b.f.group ? 0 : 0.35) +
      (a.f.personality?.catalog === b.f.personality?.catalog ? 0 : 0.16) +
      (lost & 1 ? 0.18 : 0) +
      (lost & 2 ? 0.12 : 0) +
      (lost & 4 ? 0.18 : 0)
    );
  };
}

function unique(units: Unit[]) {
  const map = new Map<string, Unit | null>();
  for (const u of units) map.set(u.key, map.has(u.key) ? null : u);
  return map;
}

/** Resolve only fixture identity. The adapter owns cue structure and focus.
 * A primary target always comes first. Added copies follow stage order. */
export function mapRig(
  source: readonly Fixture[],
  destination: readonly Fixture[],
  rules: TourRules,
): TourLink[] {
  validateRules(source, destination, rules);
  const capability = rules.mode === 'capability';
  const from = source.map((f, i) => unit(f, i, capability)),
    to = destination.map((f, i) => unit(f, i, capability));
  const byId = new Map(to.map((d) => [d.f.id, d]));
  const taken = new Set<string>();
  const links: TourLink[] = from.map(({ f }) => {
    if (Object.hasOwn(rules.pins, f.id)) {
      const targets = rules.pins[f.id].slice();
      for (const id of targets) taken.add(id);
      return { source: f.id, targets, reason: targets.length ? 'manual' : 'skip' };
    }
    const skip = Object.hasOwn(rules.roles, f.group) && rules.roles[f.group] === null;
    return { source: f.id, targets: [], reason: skip ? 'skip' : 'unmapped' };
  });

  const redirect = (a: Unit) => (Object.hasOwn(rules.roles, a.f.group) ? rules.roles[a.f.group] : undefined);
  const metric = capability ? capabilityMetric(from, to, links, redirect) : cost;
  function claim(a: Unit, b: Unit | undefined | null, reason: TourLink['reason']) {
    const row = links[a.index];
    if (!b || row.reason !== 'unmapped' || taken.has(b.f.id)) return;
    const role = redirect(a);
    if ((role !== undefined && role !== b.f.group) || metric(a, b) === forbidden) return;
    // A reused label on different equipment must not steal the primary
    // match from an available unit that still has the requested axes.
    if (capability && reason !== 'position' && difference(a, b)) return;
    row.reason = reason;
    row.targets.push(b.f.id);
    taken.add(b.f.id);
  }
  // Reserve every ID before considering any name. Duplicated labels are
  // ambiguous, even when a previous ID match happened to consume one copy.
  for (const a of from) claim(a, byId.get(a.f.id), 'id');
  const names = unique(to),
    sources = unique(from);
  const namedByRole = new Map(roles.map((role) => [role, unique(to.filter((b) => b.f.group === role))]));
  for (const a of from) {
    if (sources.get(a.key) !== a) continue;
    const role = redirect(a);
    claim(a, (role ? namedByRole.get(role)! : names).get(a.key), 'name');
  }
  if (rules.mode === 'identity') return links;

  const eligible = from.filter((a) => !['skip', 'manual'].includes(links[a.index].reason)).sort(ordered);
  const available = to.filter((b) => !taken.has(b.f.id)).sort(ordered);
  function match(candidates: Unit[], free: Unit[]) {
    if (!candidates.length || !free.length) return;
    assign(
      candidates.filter((a) => links[a.index].reason === 'unmapped'),
      free,
      (a, b) => claim(a, b, 'position'),
      metric,
    );
    if (rules.mode === 'spatial') return;

    // Only extras are cloned. Prefer equivalent, nearby sources. Break
    // ties across coincident fixtures by the number of copies already made.
    for (const b of free) {
      if (taken.has(b.f.id)) continue;
      let distance = forbidden;
      let best: Unit | undefined;
      for (const a of candidates) {
        const d = metric(a, b);
        if (
          d < distance ||
          (d === distance && best && links[a.index].targets.length < links[best.index].targets.length)
        ) {
          best = a;
          distance = d;
        }
      }
      if (!best) continue;
      const link = links[best.index];
      if (link.reason === 'unmapped') link.reason = 'position';
      link.targets.push(b.f.id);
      taken.add(b.f.id);
    }
  }
  if (capability) {
    for (const lamp of [true, false])
      match(
        eligible.filter((a) => a.lamp === lamp),
        available.filter((b) => b.lamp === lamp),
      );
  } else {
    for (const role of roles)
      match(
        eligible.filter((a) => (redirect(a) ?? a.f.group) === role),
        available.filter((b) => b.f.group === role),
      );
  }
  return links;
}
