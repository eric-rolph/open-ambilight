import type { Fixture, Show, Cue } from './model';
import { attributes } from './attributeList';
import { validateTracking, trackingIssue, cellAttribute, type Attribute, type TrackedLook } from './tracking';
import { distribute, validateGrid, validateSpread, type GridPoint, type Spread } from './selectionGrid';
import type { SpeedMasters } from './speedMasters';
import type { RecipeLane, RecipeTime } from './transition';
import { beamControls } from './beamControl';

export type Lane = (typeof attributes)[number] | 'iris' | 'frost' | 'focusDistance';
export const lanes: readonly Lane[] = [...attributes, 'iris', 'frost', 'focusDistance'];
export type Value = string | number;
export type Step = {
  value?: Value;
  ref?: number;
  width: number;
  transition: number;
  accel: number;
  decel: number;
};
type Named = { n: number; name: string };
/** Ordered references, expanded into ordinary linked recipe lines on recall. */
export type Collection = Named & { presets: number[] };
export type Preset = Named & {
  scope: 'universal' | 'global' | 'selective';
  models?: string[];
  members?: Pick<GridPoint, 'id' | 'cell'>[];
  attr: Lane;
  steps: Step[];
  bpm: number;
  master: number;
};
export type Recipe = {
  group: number;
  preset: number;
  part: number;
  spread: Spread;
  timed: boolean;
  world?: number;
  filter?: number;
};
export type Desk = {
  groups: (Named & { points: GridPoint[] })[];
  worlds: (Named & { ids: string[] })[];
  filters: (Named & { attrs: Lane[] })[];
  presets: Preset[];
  collections?: Collection[];
  masters: number[];
};
export function emptyDesk(): Desk {
  return { groups: [], worlds: [], filters: [], presets: [], masters: Array(8).fill(120) };
}
export const stepValue = (value: Value): Step => ({ value, width: 100, transition: 0, accel: 0, decel: 0 });
export const modelKey = (f: Fixture) =>
  JSON.stringify(
    f.personality
      ? [f.personality.manufacturer, f.personality.name, f.personality.mode]
      : [f.kind, f.profile, f.optic ?? '', f.ledCount],
  );
export const pointKey = (p: Pick<GridPoint, 'id' | 'cell'>) => JSON.stringify([p.id, p.cell ?? 0]);
export function scopeFor(scope: Preset['scope'], points: GridPoint[], fixtures: Fixture[]) {
  const ids = new Set(points.map((p) => p.id));
  return scope === 'selective'
    ? { members: points.map(({ id, cell }) => (cell ? { id, cell } : { id })) }
    : scope === 'global'
      ? { models: [...new Set(fixtures.filter((f) => ids.has(f.id)).map(modelKey))] }
      : {};
}
const inside = (x: number, min: number, max: number) => Number.isFinite(x) && x >= min && x <= max;
const int = (x: number, min = 1, max = 9999) => Number.isInteger(x) && inside(x, min, max);
const list = (a: unknown, max = 256, min = 0) => Array.isArray(a) && inside(a.length, min, max);
export function pool<T extends Named>(items: T[], n: number, kind: string): T {
  const item = items.find((x) => x.n === n);
  if (!item) throw Error('Missing ' + kind + ' ' + n + '.');
  return item;
}
const allowed = (x: object, keys: string) =>
  !!x &&
  typeof x === 'object' &&
  !Array.isArray(x) &&
  Object.keys(x).every((k) => keys.split(' ').includes(k));
function checkPool(items: Named[], keys: string) {
  if (
    !list(items) ||
    items.some(
      (v) =>
        !allowed(v, 'n name ' + keys) ||
        !int(v.n) ||
        typeof v.name !== 'string' ||
        !v.name.trim() ||
        v.name.length > 96 ||
        /[\x00-\x1f]/.test(v.name),
    ) ||
    new Set(items.map((x) => x.n)).size !== items.length
  )
    throw Error('Use up to 256 named objects per pool with unique numbers 1–9999.');
}
const extra = (a: Lane) => a === 'iris' || a === 'frost' || a === 'focusDistance';
export function addressed(a: Lane, cell?: number) {
  if (!cell) return a;
  if (a !== 'color' && a !== 'level') throw Error('A cell can own level and color only.');
  return cellAttribute(cell, a);
}
export function issue(f: Fixture, a: Lane, v: Value, cell?: number) {
  const attr = addressed(a, cell);
  if (extra(a)) {
    const key = a === 'focusDistance' ? 'focus' : a;
    const p = f.personality;
    const mapped =
      p &&
      (key === 'focus'
        ? p.channels.some((c) => c.role === 'focus')
        : beamControls(p).some((m) => m.key === key));
    if (!mapped || !inside(v as number, 0, 1))
      return 'Requires a mapped ' + key + ' channel and a value from 0 to 100%.';
    return;
  }
  return trackingIssue(f, attr as Attribute, v);
}
function checkPreset(p: Preset, patch: Map<string, Fixture>) {
  if (!lanes.includes(p.attr) || !list(p.steps, 64, 1) || !inside(p.bpm, 0, 1200) || !int(p.master, 0, 8))
    throw Error('Choose an attribute, 1–64 steps, speed and master 0–8.');
  if (p.scope === 'selective') {
    if (!list(p.members, 8192, 1) || p.models) throw Error('Choose fixtures for a selective preset.');
    validateGrid(
      p.members!.map((m) => ({ ...m, x: 0, y: 0, z: 0 })),
      patch,
    );
  } else if (p.scope === 'global') {
    if (
      !list(p.models, 8192, 1) ||
      p.models!.some((m) => typeof m !== 'string' || !m || m.length > 2048) ||
      p.members
    )
      throw Error('Choose models for a global preset.');
  } else if (p.scope !== 'universal' || p.members || p.models) throw Error('Invalid preset scope.');
  for (const s of p.steps) {
    if (
      !allowed(s, 'value ref width transition accel decel') ||
      !inside(s.width, 0.01, 10000) ||
      ![s.transition, s.accel, s.decel].every((x) => inside(x, 0, 100)) ||
      (s.ref !== undefined ? !int(s.ref) || s.value !== undefined : s.value === undefined)
    )
      throw Error('Each step needs a value or reference, a positive width and 0–100% shaping.');
    if (s.value !== undefined) {
      const v = s.value;
      if (extra(p.attr) ? !inside(v as number, 0, 1) : trackingIssueForValue(p.attr, v))
        throw Error('Invalid ' + p.attr + ' value on preset ' + p.n + '.');
    }
  }
}
function trackingIssueForValue(attr: Lane, value: Value) {
  if (value === null) return true;
  try {
    validateTracking({ member: { [attr]: { value, kind: 'move', owner: 'operator' } } }, new Set(['member']));
    return false;
  } catch {
    return true;
  }
}
function resolve(d: Desk, p: Preset) {
  const scopes = new Set<Preset>([p]);
  const steps = p.steps.map((s) => {
    let node = s;
    const seen = new Set([p.n]);
    while (node.ref !== undefined) {
      if (seen.has(node.ref)) throw Error('Circular preset reference at ' + node.ref + '.');
      const ref = pool(d.presets, node.ref, 'preset');
      if (ref.attr !== p.attr || ref.steps.length !== 1)
        throw Error('Step references need a single value for the same attribute.');
      seen.add(ref.n);
      scopes.add(ref);
      node = ref.steps[0];
    }
    return { ...s, value: node.value! };
  });
  const tests = Array.from(scopes, (x) => {
    const ids = x.members && new Set(x.members.map(pointKey)),
      models = x.models && new Set(x.models);
    return (f: Fixture, g: GridPoint) => (ids ? ids.has(pointKey(g)) : !models || models.has(modelKey(f)));
  });
  return { steps, accepts: (f: Fixture, g: GridPoint) => tests.every((t) => t(f, g)) };
}
type Resolved = ReturnType<typeof resolve>['steps'];
function mix(a: Value, b: Value, t: number) {
  if (t >= 1 || a === b) return b;
  if (t <= 0) return a;
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * t;
  if (typeof a === 'string' && typeof b === 'string' && a.startsWith('#') && b.startsWith('#')) {
    let out = '#';
    for (const at of [1, 3, 5])
      out += Math.round(parseInt(a.slice(at, at + 2), 16) * (1 - t) + parseInt(b.slice(at, at + 2), 16) * t)
        .toString(16)
        .padStart(2, '0');
    return out === '#000000' ? (t < 0.5 ? a : b) : out;
  }
  return t < 0.5 ? a : b;
}
export type StepSample = { from: number; to: number; mix: number };
export function sampleSteps(
  steps: Resolved,
  cycle: number,
  total = steps.reduce((n, s) => n + s.width, 0),
  sample?: StepSample,
): Value {
  if (steps.length === 1) {
    if (sample) {
      sample.from = sample.to = 0;
      sample.mix = 1;
    }
    return steps[0].value;
  }
  let at = (cycle - Math.floor(cycle)) * total;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (at < step.width || i === steps.length - 1) {
      const t = step.transition ? Math.min(1, (100 * at) / (step.width * step.transition)) : 1;
      const u = 1 - t;
      const shaped = u * u * t * (1 - step.accel / 100) + u * t * t * (2 + step.decel / 100) + t * t * t;
      const from = (i + steps.length - 1) % steps.length;
      if (sample) {
        sample.from = from;
        sample.to = i;
        sample.mix = shaped;
      }
      return mix(steps[from].value, step.value, shaped);
    }
    at -= step.width;
  }
  return steps[0].value;
}
function timingLanes(a: Lane): RecipeLane[] {
  if (a === 'level') return ['up', 'down'];
  return [a === 'gobo' ? 'pattern' : a];
}
export function cook(d: Desk, r: Recipe, patch: Map<string, Fixture>) {
  if (
    !allowed(r, 'group preset part spread timed world filter') ||
    !int(r.part, 0, 99) ||
    typeof r.timed !== 'boolean'
  )
    throw Error('Choose a recipe part from 0 to 99.');
  validateSpread(r.spread);
  const group = pool(d.groups, r.group, 'group'),
    p = pool(d.presets, r.preset, 'preset');
  const world = r.world === undefined ? undefined : new Set(pool(d.worlds, r.world, 'world').ids);
  if (r.filter !== undefined && !pool(d.filters, r.filter, 'filter').attrs.includes(p.attr))
    throw Error('Filter excludes ' + p.attr + '.');
  const { steps, accepts } = resolve(d, p);
  const points = group.points.filter((g) => {
    const f = patch.get(g.id)!;
    if (
      !f ||
      (world && !world.has(g.id)) ||
      !accepts(f, g) ||
      (g.cell && p.attr !== 'color' && p.attr !== 'level')
    )
      return false;
    return !steps.some((s) => issue(f, p.attr, s.value, g.cell));
  });
  if (!points.length)
    throw Error(
      'Group ' + r.group + ' has no compatible members for preset ' + r.preset + ' (' + p.attr + ').',
    );
  const members = distribute(points, r.spread);
  if (!members.length) throw Error('The interleave selects no members.');
  const lanes = timingLanes(p.attr);
  return {
    recipe: r,
    p,
    steps,
    total: steps.reduce((n, s) => n + s.width, 0),
    members,
    excluded: group.points.length - points.length,
    times: r.timed
      ? members.map(({ id, cell, delay, fade }): RecipeTime => ({ id, cell, lanes, delay, duration: fade }))
      : [],
  };
}
type Cooked = ReturnType<typeof cook>;
function compile(d: Desk, recipes: Recipe[], patch: Map<string, Fixture>) {
  if (!list(recipes, 64, 1)) throw Error('Use 1–64 recipes on each cue.');
  const owners = new Set<string>();
  let count = 0;
  return recipes.map((r) => {
    const line = cook(d, r, patch);
    if ((count += line.members.length) > 32768) throw Error('A cue can address up to 32,768 recipe values.');
    for (const m of line.members) {
      const k = pointKey(m) + ':' + line.p.attr;
      if (owners.has(k))
        throw Error('Two recipes claim the same ' + line.p.attr + '. Remove or edit the first line.');
      owners.add(k);
    }
    return line;
  });
}
export function validateDesk(show: Show) {
  const d = show.desk;
  const stacks = [show.cues, ...(show.executors ?? []).map((x) => x.steps)];
  if (!d) {
    if (stacks.some((stack) => stack.some((c) => c.recipes !== undefined)))
      throw Error('Missing recipe pools. Open the complete show.');
    return;
  }
  if (
    !allowed(d, 'groups worlds filters presets masters collections') ||
    !list(d.masters, 8, 8) ||
    !d.masters.every((n) => inside(n, 1, 1200))
  )
    throw Error('Set eight speed masters from 1 to 1,200 BPM.');
  checkPool(d.groups, 'points');
  checkPool(d.presets, 'scope models members attr steps bpm master');
  checkPool(d.worlds, 'ids');
  checkPool(d.filters, 'attrs');
  const patch = new Map(show.fixtures.map((f) => [f.id, f]));
  for (const g of d.groups) validateGrid(g.points, patch);
  for (const w of d.worlds)
    if (!list(w.ids, 8192, 1) || w.ids.some((id) => !patch.has(id)) || new Set(w.ids).size !== w.ids.length)
      throw Error('A world needs unique fixture IDs from this patch.');
  for (const f of d.filters)
    if (
      !list(f.attrs, lanes.length, 1) ||
      f.attrs.some((a) => !lanes.includes(a)) ||
      new Set(f.attrs).size !== f.attrs.length
    )
      throw Error('Choose distinct filter attributes.');
  for (const p of d.presets) checkPreset(p, patch);
  for (const p of d.presets) resolve(d, p);
  if (d.collections !== undefined) {
    checkPool(d.collections, 'presets');
    for (const c of d.collections) {
      if (!list(c.presets, lanes.length, 2) || c.presets.some((n) => !int(n)))
        throw Error('Collection ' + c.n + ' needs at least two preset numbers, one per attribute.');
      const attrs = new Set<Lane>();
      for (const n of c.presets) {
        const { attr } = pool(d.presets, n, 'preset');
        if (attrs.has(attr))
          throw Error('Collection ' + c.n + ' includes ' + attr + ' twice. Choose one preset per attribute.');
        attrs.add(attr);
      }
    }
  }
  let budget = 0;
  for (const [i, stack] of stacks.entries())
    for (const c of stack)
      if (c.recipes !== undefined) {
        if (i && show.executors![i - 1].trackingPriority !== undefined)
          throw Error('Use recipes in layer playbacks or the main cue list.');
        if (!list(c.recipes, 64, 1)) throw Error('Choose 1–64 recipe lines.');
        for (const r of c.recipes) {
          budget +=
            pool(d.groups, r.group, 'group').points.length * pool(d.presets, r.preset, 'preset').steps.length;
          if (budget > 2000000) throw Error('Use up to two million recipe step assignments per production.');
        }
        compile(d, c.recipes, patch);
      }
}
export type Look = TrackedLook & { iris?: number; frost?: number; focusDistance?: number };
// Only audition cues produced by the private programmer engine can be
// associated with transient values. This cannot be supplied by a show file.
const scratch = new WeakMap<Cue, Set<string>>();
export function auditionOwners(cue: Cue, keys: Set<string>) {
  scratch.set(cue, keys);
}

/** Follow the same selection, phasing and shaping as RecipeRuntime. Both a
 * fixture and a cell can have a value. The tracking mixer decides which wins. */
export function recipeSamples(show: Show, cue: Cue, id: string, attr: Lane, cell: number | undefined,
  age: number, clock: SpeedMasters) {
  const desk = show.desk;
  if (!desk || !cue.recipes) return [];
  const patch = new Map(show.fixtures.map(f => [f.id, f]));
  const held = scratch.get(cue);
  return cue.recipes.flatMap((recipe, index) => {
    if (pool(desk.presets, recipe.preset, 'preset').attr !== attr) return [];
    const { members, p, steps, total } = cook(desk, recipe, patch);
    const saved = p.master ? desk.masters[p.master - 1] : p.bpm || show.bpm;
    const { cycles, bpm } = clock.peekCycles(recipe, p.master, age, saved);
    const part = !recipe.timed && cue.transition?.parts?.find(q => q.number === recipe.part);
    return members.flatMap(m => {
      if (m.id !== id || (m.cell && m.cell !== cell) || held?.has(pointKey(m) + ':' + p.attr)) return [];
      const step: StepSample = { from: 0, to: 0, mix: 1 };
      const value = sampleSteps(steps, cycles + m.phase / 360, total, step);
      const timing = recipe.timed ? { source: 'spread', delay: m.delay, duration: m.fade, ease: 'linear' }
        : part ? { source: 'part', delay: part.delay, duration: part.duration, ease: part.ease } : undefined;
      return [{
        line: index + 1, cell: m.cell, value, cycles, bpm, saved, phase: m.phase,
        timing, step, recipe, preset: p, steps,
      }];
    });
  });
}

export class RecipeRuntime {
  private plans = new WeakMap<
    Recipe[],
    { d: Desk; fixtures: Fixture[]; lines: Cooked[]; times: RecipeTime[] }
  >();
  clear() {
    this.plans = new WeakMap();
  }
  sample(
    show: Show,
    cue: Cue,
    age: number,
    bpm: number,
    clock: SpeedMasters,
    base?: ReadonlyMap<string, TrackedLook>,
  ) {
    const d = show.desk,
      recipes = cue.recipes;
    if (!d || !recipes) return { tracking: base as ReadonlyMap<string, Look> | undefined, times: undefined };
    let plan = this.plans.get(recipes);
    if (!plan || plan.d !== d || plan.fixtures !== show.fixtures) {
      const lines = compile(d, recipes, new Map(show.fixtures.map((f) => [f.id, f])));
      this.plans.set(
        recipes,
        (plan = { d, fixtures: show.fixtures, lines, times: lines.flatMap((l) => l.times) }),
      );
    }
    const tracking = new Map<string, Look>(base);
    const held = scratch.get(cue);
    const own = new Set<string>();
    const copied = new Set<string>();
    for (const { recipe, p, steps, total, members } of plan.lines) {
      const cycles = clock.cycles(recipe, p.master, age, p.master ? d.masters[p.master - 1] : p.bpm || bpm);
      for (const m of members) {
        if (held?.has(pointKey(m) + ':' + p.attr)) continue;
        let row = tracking.get(m.id);
        if (!row || !own.has(m.id)) {
          tracking.set(m.id, (row = { ...row }));
          own.add(m.id);
        }
        const value = sampleSteps(steps, cycles + m.phase / 360, total);
        if (m.cell) {
          if (!copied.has(m.id)) {
            row.cells = new Map(row.cells);
            copied.add(m.id);
          }
          const cells = row.cells as Map<number, { level?: number; color?: string }>;
          cells.set(m.cell, { ...cells.get(m.cell), [p.attr]: value });
        } else Object.assign(row, { [p.attr]: value });
      }
    }
    // A recipe assigned to an existing part follows its clock, including
    // on fixtures added after the original part mask was recorded. An
    // explicit spread replaces that clock for this line alone.
    const parts = cue.transition?.parts;
    if (!parts) return { tracking, times: plan.times };
    let times = plan.times;
    for (const line of plan.lines) {
      const part = !line.recipe.timed && parts.find((p) => p.number === line.recipe.part);
      if (!part) continue;
      if (times === plan.times) times = times.slice();
      const lanes = timingLanes(line.p.attr);
      for (const { id, cell } of line.members)
        times.push({ id, cell, lanes, delay: part.delay, duration: part.duration, ease: part.ease });
    }
    return { tracking, times };
  }
}
