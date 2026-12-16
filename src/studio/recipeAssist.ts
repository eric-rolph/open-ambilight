import type { Show, Cue, Fixture } from './model';
import { callIndex, callNumber } from './callNumbers';
import { cook, emptyDesk, stepValue, type Preset, type Recipe } from './recipeDesk';
import { defaultSpread, selectGrid, type GridPoint } from './selectionGrid';
import { cuePreserves, layerPreserves } from './programming';
import { levelMode } from './levelCommand';
import { rowAttributes, trackedSources, type TrackingRow } from './tracking';

type Attribute = 'level' | 'color' | 'pan' | 'tilt' | 'zoom';
const syntax =
  /^cue (current|[1-9]\d{0,2}|@\d{1,5}(?:\.\d{1,3})?) recipe fixtures (\S+) (level|color|pan|tilt|zoom) (\S+) bpm (\d{1,3}(?:\.\d{1,3})?) axis (order|x|y|z) wings (\d{1,4}) phase (-?\d{1,3}(?:\.\d{1,3})?)$/i;
export const recipeLine = (line: string) => /^cue\s+\S+\s+recipe\b/i.test(line);
const example = 'cue 1 recipe fixtures 1-8 level 10,80,50 bpm 120 axis x wings 2 phase 270';
const nextIndex = (pool: { n: number }[]) => {
  const used = new Set(pool.map((p) => p.n));
  let n = 1;
  while (used.has(n)) n++;
  return n;
};

function guardCue(c: Cue, attr: Attribute) {
  const keys = cuePreserves(c);
  const arc =
    attr === 'color' ? 'palette' : attr === 'level' ? 'level' : attr === 'zoom' ? 'width' : 'motion';
  if (c.arc?.locked || keys.has('layers') || keys.has('recipes') || keys.has('arc.' + arc))
    throw Error('Protected cue, arc or recipe. Review the cue in Sources.');
  if (
    (attr === 'color' || attr === 'level') &&
    (keys.has('balance') || keys.has('pixels') || keys.has('pixelTracks'))
  )
    throw Error('This cue has protected grading or pixel programming.');
  const fields =
    attr === 'level'
      ? ['level', 'signal', 'amount', 'effect']
      : attr === 'color'
        ? ['colors', 'keepColor', 'effect']
        : attr === 'zoom'
          ? ['zoom']
          : ['movement', 'travel', 'phase', 'point', 'speed', 'focusPath'];
  const protectedLayers = c.layers.filter((l) => {
    if (!l.enabled) return false;
    const keep = layerPreserves(l);
    return ['choreography', 'phaser', ...fields].some((k) => keep.has(k));
  });
  return (f: Fixture) => {
    if (
      (attr === 'pan' || attr === 'tilt') &&
      ((keys.has('focus') && Object.hasOwn(c.focus, f.id)) ||
        (keys.has('marks') && c.marks && Object.hasOwn(c.marks, f.id)))
    )
      throw Error('Protected cue focus or mark on ' + f.name + '.');
    if (
      protectedLayers.some((l) =>
        l.mask ? l.mask.includes(f.id) : l.target === 'all' || l.target === f.group,
      )
    )
      throw Error('Protected layer on ' + f.name + ' would be masked by this ' + attr + ' loop.');
  };
}

function guardTracking(row: TrackingRow | undefined, attr: Attribute, p: GridPoint) {
  if (!row) return;
  // An active override and a protected release are both ownership boundaries.
  const live = (key: keyof TrackingRow) =>
    row[key]?.protected || row[key]?.value != null || row[key]?.kind === 'block';
  if (
    live(attr) ||
    ((attr === 'level' || attr === 'color') &&
      (p.cell
        ? live(`cell:${p.cell}:${attr}`)
        : rowAttributes(row).some((k) => k.startsWith('cell:') && k.endsWith(':' + attr) && live(k))))
  )
    throw Error('Tracked ' + attr + ' already owns this fixture or cell. Review its source in Tracking.');
}

/** Only plans made entirely of new, scoped loops enter this branch. Resolve
 * all targets against an unchanged patch, never through a model-supplied ID. */
export function addRecipe(show: Show, original: Show, line: string, current: number) {
  const m = syntax.exec(line.toLowerCase());
  if (!m) throw Error('Use ' + example + '.');
  const [, target, selection, lane, sequence, tempo, axis, wings, phase] = m;
  const index =
    target === 'current'
      ? current
      : target.startsWith('@')
        ? callIndex(show.cues, +target.slice(1))
        : +target - 1;
  const c = show.cues[index];
  if (!c) throw Error('Choose an existing cue for the recipe.');
  if (original.cues[index]?.recipes?.length)
    throw Error('This cue already has recipes. Edit them in the programmer.');
  const attr = lane as Attribute;
  const bpm = +tempo;
  if (bpm < 1 || bpm > 400) throw Error('Use a loop tempo from 1 to 400 BPM.');
  const steps = sequence.split(',').map((token) => {
    if (attr === 'color' ? !/^#[0-9a-f]{6}$/.test(token) : !/^-?\d{1,3}(?:\.\d{1,3})?$/.test(token))
      throw Error('Use comma-separated percentages, degrees or #RRGGBB colors.');
    const value = attr === 'color' ? token : attr === 'level' ? +token / 100 : +token;
    return { ...stepValue(value), transition: 100, accel: 65, decel: 65 };
  });
  if (steps.length < 2 || steps.length > 16 || new Set(steps.map((s) => s.value)).size < 2)
    throw Error('Use 2–16 steps with at least two distinct values.');
  const points = selectGrid(show.fixtures, selection);
  const patch = new Map(show.fixtures.map((f) => [f.id, f]));
  const tracking = trackedSources(show.cues, index);
  // A prior line in this draft may have added its own recipe. Evaluate
  // protection against the show the operator actually committed.
  const check = guardCue(original.cues[index], attr);
  const checked = new Set<string>();
  const d = show.desk ?? emptyDesk();
  const occupied = new Map<string, Set<number>>();
  for (const recipe of c.recipes ?? []) {
    const prior = cook(d, recipe, patch);
    if (prior.p.attr !== attr) continue;
    for (const p of prior.members) {
      const cells = occupied.get(p.id) ?? new Set<number>();
      cells.add(p.cell ?? 0);
      occupied.set(p.id, cells);
    }
  }
  for (const p of points) {
    const f = patch.get(p.id)!;
    if (!checked.has(f.id)) {
      if (!f.enabled) throw Error('Enable ' + f.name + ' before adding a loop.');
      if (attr === 'level' && !p.cell && !levelMode(f)) throw Error('No mapped intensity on ' + f.name + '.');
      check(f);
      checked.add(f.id);
    }
    guardTracking(tracking.get(f.id), attr, p);
    const cells = occupied.get(p.id);
    if (cells && (!p.cell || cells.has(0) || cells.has(p.cell)))
      throw Error('Two recipes would claim overlapping ' + attr + ' values.');
  }
  const n = nextIndex(d.groups),
    a = nextIndex(d.presets);
  const name = 'Cue ' + callNumber(c, index) + ' · ' + attr;
  const preset: Preset = {
    n: a,
    name: name + ' loop ' + a,
    scope: 'selective',
    members: points.map(({ id, cell }) => (cell ? { id, cell } : { id })),
    attr,
    bpm,
    steps,
    master: 0,
  };
  const r: Recipe = {
    group: n,
    preset: a,
    part: 0,
    timed: false,
    spread: {
      ...structuredClone(defaultSpread),
      axis: axis as Recipe['spread']['axis'],
      wings: +wings,
      phase: [0, +phase],
    },
  };
  const next = {
    ...d,
    groups: [...d.groups, { n, name: name + ' selection ' + n, points }],
    presets: [...d.presets, preset],
  };
  const cooked = cook(next, r, patch);
  if (cooked.excluded)
    throw Error(cooked.excluded + ' members lack the requested ' + attr + ' capability or range.');
  show.desk = next;
  c.recipes = [...(c.recipes ?? []), r];
  return {
    title: 'Add ' + attr + ' recipe',
    detail: recipeSummary(show, r),
    cueIndex: index,
    previewTime: Math.min((show.cues[index + 1]?.time ?? show.duration) - 0.001, c.time + 30 / bpm),
  };
}

export function recipeSummary(show: Show, r: Recipe) {
  const p = show.desk?.presets.find((v) => v.n === r.preset);
  const g = show.desk?.groups.find((v) => v.n === r.group);
  if (!p || !g) return 'Missing recipe pool';
  const ordinals = new Map(show.fixtures.map((f, i) => [f.id, i + 1]));
  const targets = g.points.slice(0, 12).map((m) => String(ordinals.get(m.id)) + (m.cell ? '.' + m.cell : ''));
  const values = p.steps.map((s) =>
    s.ref
      ? 'P' + s.ref
      : p.attr === 'level'
        ? Number((Number(s.value) * 100).toFixed(3)) + '%'
        : String(s.value),
  );
  return (
    'Group ' +
    r.group +
    ' · ' +
    g.points.length +
    ' members (' +
    targets.join(', ') +
    (g.points.length > 12 ? ', …' : '') +
    ') · Preset ' +
    p.n +
    ' · ' +
    p.attr +
    ' ' +
    values.join(' → ') +
    ' · ' +
    p.bpm +
    ' BPM · ' +
    r.spread.axis.toUpperCase() +
    ' · ' +
    r.spread.wings +
    ' wings · ' +
    r.spread.phase.join('→') +
    '°'
  );
}

export function recipeContext(show: Show, i: number) {
  const c = show.cues[i];
  if (c.recipes?.length)
    return (
      'Current cue already contains ' +
      c.recipes.length +
      ' recipes. Choose an unprogrammed cue for new loops.'
    );
  return (
    'New cue loops only, separate draft. Sample: ' +
    example +
    '. Use level %, pan/tilt/zoom degrees or color #RRGGBB. No protected targets.'
  );
}
