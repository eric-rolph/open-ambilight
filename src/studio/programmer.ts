import { type Show, type Cue, validateShow } from './model';
import { callIndex } from './callNumbers';
import { type GridPoint, defaultSpread, selectGrid, type Spread, distribute } from './selectionGrid';
import {
  emptyDesk,
  stepValue,
  pool,
  auditionOwners,
  lanes,
  issue,
  pointKey,
  addressed,
  cook,
  type Recipe,
  type Preset,
  type Value,
  type Lane,
} from './recipeDesk';
import { editTrackingBatch, validAttribute, type Edit } from './tracking';
import { deskObjects } from './deskObjects';

type Hold = { member: GridPoint; attr: Lane; value: Value; active: boolean };
export type Session = {
  show: Show;
  sequence: number;
  index: number;
  points: GridPoint[];
  group: number;
  preset: Preset;
  spread: Spread;
  timed: boolean;
  part: number;
  world: number;
  filter: number;
  held: Hold[];
  selectedLine: number;
  clearStage: number;
  audition: boolean;
};
export const nextIndex = (list: { n: number }[]) => {
  const used = new Set(list.map((x) => x.n));
  let n = 1;
  while (used.has(n)) n++;
  return n;
};
export const initialPreset = (n: number, attr: Lane = 'level', value: Value = 0.75): Preset => ({
  n,
  name: 'Preset ' + n,
  attr,
  steps: [stepValue(value)],
  master: 0,
  bpm: 0,
  scope: 'universal',
});
export function beginProgrammer(show: Show, index: number, selected?: string): Session {
  const i = show.fixtures.findIndex((f) => f.id === selected);
  return {
    show: { ...show, desk: show.desk ?? emptyDesk() },
    sequence: 1,
    index,
    points: selectGrid(show.fixtures, i >= 0 ? String(i + 1) : 'all'),
    group: 0,
    preset: initialPreset(nextIndex(show.desk?.presets ?? [])),
    spread: structuredClone(defaultSpread),
    timed: false,
    part: 0,
    world: 0,
    filter: 0,
    held: [],
    selectedLine: -1,
    clearStage: 0,
    audition: false,
  };
}
export function sequenceCues(s: Session): Cue[] {
  if (s.sequence === 1) return s.show.cues;
  const x = s.show.executors?.find((x) => x.slot === s.sequence - 1);
  if (!x || x.trackingPriority !== undefined || x.sequenceSource !== undefined) throw Error('Choose the main stack or a layer playback.');
  return x.steps;
}
export const currentCue = (s: Session) => sequenceCues(s)[s.index];
function changeCue(s: Session, change: (cue: Cue) => Cue) {
  const cues = sequenceCues(s).map((c, i) => (i === s.index ? change(c) : c));
  if (s.sequence === 1) s.show.cues = cues;
  else
    s.show.executors = s.show.executors!.map((x) => (x.slot === s.sequence - 1 ? { ...x, steps: cues } : x));
}
const put = <T extends { n: number }>(list: T[], entry: T) =>
  list.some((x) => x.n === entry.n) ? list.map((x) => (x.n === entry.n ? entry : x)) : [...list, entry];
const number = (v: string) => {
  if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(v) || !Number.isFinite(Number(v)))
    throw Error('Enter a finite number.');
  return Number(v);
};
export function pickMembers(s: Session) {
  const d = s.show.desk!;
  const ids = s.world && new Set(pool(d.worlds, s.world, 'world').ids);
  return distribute(
    s.points.filter((p) => !ids || ids.has(p.id)),
    s.spread,
  );
}
function manual(s: Session, a: Lane, v: Value) {
  if (s.sequence !== 1)
    throw Error('Choose the main stack for manual values. Use a preset on a layer playback.');
  const d = s.show.desk!;
  if (s.filter && !pool(d.filters, s.filter, 'filter').attrs.includes(a))
    throw Error('The attribute filter excludes ' + a + '.');
  const members = pickMembers(s),
    map = new Map(s.show.fixtures.map((f) => [f.id, f]));
  if (!members.length) throw Error('Select fixtures or cells first.');
  const moves = members.map(({ id, cell, x, y, z }) => {
    const f = map.get(id)!;
    const why = issue(f, a, v, cell);
    if (why) throw Error(f.name + ' · ' + why);
    return { member: { id, cell, x, y, z }, attr: a, value: v, active: true };
  });
  const keys = new Set(moves.map((h) => pointKey(h.member)));
  s.held = [...s.held.filter((h) => h.attr !== a || !keys.has(pointKey(h.member))), ...moves];
  if (s.held.length > 32768) throw Error('Use up to 32,768 programmer values.');
  s.audition = false;
  s.preset = initialPreset(nextIndex(d.presets), a, v);
}
function storeMoves(s: Session, only: boolean, preview = false) {
  const moves = s.held.filter((h) => preview || h.active);
  if (!moves.length) throw Error('Enter a manual value or choose a preset before storing.');
  if (s.sequence !== 1) throw Error('Use a group and preset to store a layer playback recipe.');
  const edits: Edit[] = moves.map(({ member: m, attr, value }) => {
    const key = addressed(attr, m.cell);
    if (!validAttribute(key)) throw Error('Store this optical control as a preset recipe.');
    return {
      id: m.id,
      attr: key,
      index: s.index,
      owner: 'operator',
      value,
      operation: only ? 'only' : 'track',
    };
  });
  const keys = new Set(moves.map((m) => pointKey(m.member) + ':' + m.attr));
  if (!preview && currentCue(s).recipes) {
    const patch = new Map(s.show.fixtures.map((f) => [f.id, f]));
    for (const r of currentCue(s).recipes!) {
      const { members, p } = cook(s.show.desk!, r, patch);
      if (members.some((m) => keys.has(pointKey(m) + ':' + p.attr)))
        throw Error('A recipe owns this value. Edit or remove its recipe before storing.');
    }
  }
  s.show.cues = editTrackingBatch(s.show.cues, edits);
  if (preview) auditionOwners(currentCue(s), keys);
}
function draftRecipe(s: Session, overwrite: boolean) {
  const d = s.show.desk!;
  if (!s.points.length) throw Error('Select at least one fixture or cell.');
  const n = s.group || nextIndex(d.groups),
    p = s.preset;
  const old = d.groups.find((g) => g.n === n);
  const group = { n, name: old?.name ?? 'Grid ' + n, points: s.points };
  if (old && JSON.stringify(old.points) !== JSON.stringify(s.points) && !overwrite)
    throw Error('Update the shared group first or store a new group.');
  const stored = d.presets.find((x) => x.n === p.n);
  if (stored && JSON.stringify(stored) !== JSON.stringify(p) && !overwrite)
    throw Error('Update the shared preset first or store a new preset.');
  d.groups = put(d.groups, group);
  d.presets = put(d.presets, p);
  s.group = n;
  const r: Recipe = {
    group: n,
    preset: p.n,
    part: s.part,
    spread: s.spread,
    timed: s.timed,
    ...(s.world ? { world: s.world } : {}),
    ...(s.filter ? { filter: s.filter } : {}),
  };
  const cue = currentCue(s);
  const recipes = [...(cue.recipes ?? [])];
  if (s.selectedLine >= 0) {
    if (!recipes[s.selectedLine]) throw Error('Choose an existing recipe line.');
    recipes[s.selectedLine] = r;
  } else recipes.push(r);
  s.selectedLine = s.selectedLine >= 0 ? s.selectedLine : recipes.length - 1;
  changeCue(s, (c) => ({ ...c, recipes }));
  return r;
}
export function limits(s: Session) {
  const d = s.show.desk!;
  const r: Recipe = {
    group: s.group || nextIndex(d.groups),
    preset: s.preset.n,
    part: s.part,
    spread: s.spread,
    timed: s.timed,
    ...(s.world ? { world: s.world } : {}),
    ...(s.filter ? { filter: s.filter } : {}),
  };
  return cook(
    {
      ...d,
      groups: put(d.groups, { n: r.group, name: 'Draft', points: s.points }),
      presets: put(d.presets, s.preset),
    },
    r,
    new Map(s.show.fixtures.map((f) => [f.id, f])),
  );
}
export const fork = (s: Session): Session => ({ ...s, show: { ...s.show, desk: { ...s.show.desk! } } });
export function audition(s: Session) {
  const draft = fork(s);
  if (s.audition && s.points.length) draftRecipe(draft, true);
  if (s.held.length) storeMoves(draft, true, true);
  return validateShow(draft.show);
}
export function recallLine(s: Session, index: number): Session {
  const r = currentCue(s).recipes?.[index];
  if (!r) throw Error('Choose a recipe line.');
  const d = s.show.desk!;
  return {
    ...s,
    selectedLine: index,
    clearStage: 0,
    audition: true,
    part: r.part,
    spread: r.spread,
    timed: r.timed,
    world: r.world ?? 0,
    filter: r.filter ?? 0,
    group: r.group,
    points: pool(d.groups, r.group, 'group').points,
    preset: pool(d.presets, r.preset, 'preset'),
  };
}
// Recall appends to the private command draft. The full cue is validated
// once after expansion, so no lane can commit or overwrite a line alone.
function appendCollection(s: Session, n: number) {
  const d = s.show.desk!;
  const entry = pool(d.collections ?? [], n, 'collection');
  if (s.held.length) throw Error('Store or clear all held values before recalling a collection.');
  const attrs = s.filter ? pool(d.filters, s.filter, 'filter').attrs : undefined;
  const selected = entry.presets.map((id) => pool(d.presets, id, 'preset'))
    .filter((p) => !attrs || attrs.includes(p.attr));
  if (!selected.length) throw Error('The active filter excludes every attribute in collection ' + n + '.');
  if ((currentCue(s).recipes?.length ?? 0) + selected.length > 64)
    throw Error('This collection would exceed 64 recipe lines in the cue.');
  for (const preset of selected) {
    s.preset = preset;
    s.selectedLine = -1;
    draftRecipe(s, false);
  }
  s.selectedLine = -1;
  s.audition = false;
}
export function applyLine(original: Session, input: string): Session {
  const s = fork(original),
    d = s.show.desk!;
  let line = input.trim();
  if (line.startsWith('/')) {
    const obj = deskObjects(s.show, line).find((o) => o.path.toLowerCase() === line.toLowerCase());
    if (!obj?.command) throw Error('Choose a selectable path in Objects.');
    line = obj.command;
  }
  let m: RegExpExecArray | null;
  const previous = s.clearStage;
  s.clearStage = 0;
  if (/^clear(?: all)?$/i.test(line)) {
    if (previous === 2 || / all$/i.test(line)) {
      s.points = [];
      s.group = 0;
      s.held = [];
      s.audition = false;
      s.selectedLine = -1;
      s.world = 0;
      s.filter = 0;
      s.preset = initialPreset(nextIndex(d.presets));
      s.spread = structuredClone(defaultSpread);
      s.part = 0;
      s.timed = false;
    } else if (previous === 1) {
      s.held = s.held.map((h) => ({ ...h, active: false }));
      s.clearStage = 2;
    } else {
      s.points = [];
      s.group = 0;
      s.clearStage = 1;
    }
    return s;
  }
  if ((m = /^(?:sequence\s+(\d+)\s+)?cue\s+(\d+(?:\.\d+)?)$/i.exec(line))) {
    s.sequence = m[1] ? +m[1] : s.sequence;
    s.index = callIndex(sequenceCues(s), +m[2]);
    s.selectedLine = -1;
    s.audition = false;
    if (s.sequence !== 1 && s.held.length)
      throw Error('Clear all manual values before switching to a playback.');
  } else if ((m = /^(?:fixture|group)\s+(.+?)(?:\s+at\s+(.+))?$/i.exec(line))) {
    if (/^fixture/i.test(line)) {
      s.points = selectGrid(s.show.fixtures, m[1]);
      s.group = 0;
    } else {
      s.group = number(m[1]);
      s.points = pool(d.groups, s.group, 'group').points;
    }
    s.selectedLine = -1;
    if (m[2]) return applyLine(s, 'At ' + m[2]);
  } else if ((m = /^at\s+(?:([a-z]+\d?[ab]?)\s+)?(\S+)$/i.exec(line))) {
    const attr = lanes.find((a) => a.toLowerCase() === (m![1] ?? 'level').toLowerCase());
    if (!attr || ['iris', 'frost', 'focusDistance'].includes(attr))
      throw Error('Use a tracking attribute, or design optical steps under Preset.');
    const raw = m[2].replace(/%$/, '');
    const value =
      attr === 'color' || attr === 'gobo' || /gobo|prism/i.test(attr)
        ? raw
        : number(raw) / (['pan', 'tilt', 'zoom'].includes(attr) ? 1 : 100);
    manual(s, attr, value);
  } else if ((m = /^preset\s+(\d+)$/i.exec(line))) {
    s.preset = pool(d.presets, +m[1], 'preset');
    s.audition = true;
  } else if ((m = /^store\s+collection\s+(\d+)\s+(all|presets?\s+\d+(?:\s*,\s*\d+)*)(?:\s+([^\s,/].*?))?(\s+\/overwrite)?$/i.exec(line))) {
    const n = +m[1];
    const old = d.collections?.find((c) => c.n === n);
    if (old && !m[4]) throw Error('Already stored. Add /overwrite to replace the collection for future recalls.');
    const presets = /^all$/i.test(m[2])
      ? d.presets.map((p) => p.n)
      : m[2].replace(/^presets?\s+/i, '').split(',').map(Number);
    const name = m[3]?.trim() || old?.name || 'Collection ' + n;
    d.collections = put(d.collections ?? [], { n, name, presets });
  } else if ((m = /^collection\s+(\d+)(?:\s+at\s+(?:sequence\s+(\d+)\s+)?cue\s+(\d+(?:\.\d+)?))?(?:\s+part\s+(\d+))?$/i.exec(line))) {
    if (m[2]) s.sequence = +m[2];
    if (m[3]) s.index = callIndex(sequenceCues(s), +m[3]);
    if (m[4]) s.part = +m[4];
    appendCollection(s, +m[1]);
  } else if ((m = /^delete\s+collection\s+(\d+)$/i.exec(line))) {
    const entry = pool(d.collections ?? [], +m[1], 'collection');
    d.collections = d.collections!.filter((c) => c !== entry);
    if (!d.collections.length) delete d.collections;
  } else if ((m = /^(world|filter)\s+(\d+)$/i.exec(line))) {
    const n = +m[2];
    if (m[1].toLowerCase() === 'world') {
      if (n) pool(d.worlds, n, 'world');
      s.world = n;
    } else {
      if (n) pool(d.filters, n, 'filter');
      s.filter = n;
    }
  } else if ((m = /^master\s+(\d+)\s+at\s+(\S+)$/i.exec(line))) {
    if (+m[1] < 1 || +m[1] > 8) throw Error('Choose speed master 1–8.');
    d.masters = d.masters.slice();
    d.masters[+m[1] - 1] = number(m[2]);
  } else if (
    (m = /^store\s+(group|world|filter|preset)\s+(\d+)(?:\s+(.+?))?(\s+\/overwrite)?$/i.exec(line))
  ) {
    const kind = m[1].toLowerCase(),
      n = +m[2],
      overwrite = !!m[4] || m[3]?.toLowerCase() === '/overwrite';
    const list =
      kind === 'group' ? d.groups : kind === 'preset' ? d.presets : kind === 'filter' ? d.filters : d.worlds;
    const old = list.find((x) => x.n === n);
    if (old && !overwrite) throw Error('Already stored. Add /overwrite to update every reference.');
    const name = m[3] && m[3].toLowerCase() !== '/overwrite' ? m[3] : (old?.name ?? kind + ' ' + n);
    if (kind === 'group') {
      d.groups = put(d.groups, { n, name, points: s.points });
      s.group = n;
    }
    if (kind === 'world') {
      d.worlds = put(d.worlds, { n, name, ids: [...new Set(s.points.map((p) => p.id))] });
      s.world = n;
    }
    if (kind === 'filter') {
      const text = m[3] && m[3].toLowerCase() !== '/overwrite' ? m[3] : undefined;
      const attrs = text ? text.split(',').map((item) => {
        const lane = lanes.find((a) => a.toLowerCase() === item.trim().toLowerCase());
        if (!lane) throw Error('Unknown filter attribute “' + item.trim() + '”. Use comma-separated attributes such as level,color.');
        return lane;
      }) : [s.preset.attr];
      d.filters = put(d.filters, {
        n,
        name: text ?? attrs.join(','),
        attrs,
      });
      s.filter = n;
    }
    if (kind === 'preset') {
      s.preset = { ...s.preset, n, name };
      d.presets = put(d.presets, s.preset);
    }
  } else if (
    (m =
      /^store\s+(?:sequence\s+(\d+)\s+)?cue\s+(\d+(?:\.\d+)?)(?:\s+part\s+(\d+))?(?:\s+\/(overwrite|only|track))?$/i.exec(
        line,
      ))
  ) {
    s.sequence = m[1] ? +m[1] : s.sequence;
    if (s.sequence !== 1 && s.held.length)
      throw Error('Clear all manual values before switching to a playback.');
    const idx = callIndex(sequenceCues(s), +m[2]);
    if (idx !== s.index || s.sequence !== original.sequence) s.selectedLine = -1;
    s.index = idx;
    if (m[3]) s.part = +m[3];
    if (s.held.some((h) => h.active) && !s.audition) {
      if (m[3]) throw Error('Use a recipe to assign a cue part.');
      storeMoves(s, m[4]?.toLowerCase() === 'only');
      s.held = [];
    } else {
      if (!s.audition) throw Error('No active values. Select a preset or enter a manual value.');
      if (s.clearStage || original.clearStage) throw Error('Select a grid and preset before storing.');
      if (m[4] && m[4].toLowerCase() !== 'overwrite')
        throw Error('Recipes are local to a cue. Use /only or /track with manual values.');
      draftRecipe(s, m[4]?.toLowerCase() === 'overwrite');
      s.audition = false;
    }
  } else if ((m = /^delete\s+recipe\s+(\d+)$/i.exec(line))) {
    const i = +m[1] - 1;
    if (!currentCue(s).recipes?.[i]) throw Error('No recipe at that number.');
    changeCue(s, (c) => {
      const recipes = c.recipes!.filter((_, j) => i !== j);
      const next: Cue = { ...c, recipes };
      if (!recipes.length) delete next.recipes;
      return next;
    });
    s.selectedLine = -1;
    s.audition = false;
  } else if ((m = /^delete\s+(group|preset|world|filter)\s+(\d+)$/i.exec(line))) {
    const kind = m[1].toLowerCase(),
      n = +m[2];
    if (kind === 'group') {
      pool(d.groups, n, kind);
      d.groups = d.groups.filter((g) => g.n !== n);
      if (s.group === n) s.group = 0;
    }
    if (kind === 'preset') {
      pool(d.presets, n, kind);
      const uses = d.collections?.find((c) => c.presets.includes(n));
      if (uses) throw Error('Preset ' + n + ' belongs to collection ' + uses.n + '. Update or remove the collection first.');
      d.presets = d.presets.filter((p) => p.n !== n);
      if (s.preset.n === n) s.preset = initialPreset(nextIndex(d.presets));
    }
    if (kind === 'world') {
      pool(d.worlds, n, kind);
      d.worlds = d.worlds.filter((w) => w.n !== n);
      if (s.world === n) s.world = 0;
    }
    if (kind === 'filter') {
      pool(d.filters, n, kind);
      d.filters = d.filters.filter((f) => f.n !== n);
      if (s.filter === n) s.filter = 0;
    }
    s.audition = false;
  } else throw Error('Try Fixture 1 Thru 8 At 50, Group 1, Preset 1 or Store Sequence 1 Cue 2 /only.');
  validateShow(s.show);
  return s;
}
export function programBatch(original: Session, text: string) {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .filter((x) => x.trim());
  if (!lines.length || lines.length > 64 || lines.some((l) => l.length > 512))
    throw Error('Use 1–64 commands of up to 512 characters.');
  return lines.reduce((s, l, i) => {
    try {
      return applyLine(s, l);
    } catch (e) {
      throw Error('Line ' + (i + 1) + ' · ' + (e as Error).message);
    }
  }, original);
}
