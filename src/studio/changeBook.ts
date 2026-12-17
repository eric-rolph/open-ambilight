import { groups, kinds, triggerLabel, type Cue, type Fixture, type Layer, type Show } from './model';
import { buildPatch } from './patch';
import { visibleColors } from './arcColor';
import { origin } from './scenic';
import { formatCode } from './timecode';

export const areas = [
  'Show',
  'Patch',
  'Rig',
  'Set',
  'Cues',
  'Focus',
  'Layers',
  'Song arc',
  'Lyrics',
  'Palettes',
  'Playbacks',
  'Visual FX',
] as const;
type Area = (typeof areas)[number];
export type ChangeKind = 'Added' | 'Removed' | 'Changed' | 'Moved';
export type ChangeRow = {
  area: Area;
  kind: ChangeKind;
  item: string;
  id: string;
  field: string;
  before: string;
  after: string;
};
export type ChangeReport = {
  baseline: string;
  current: string;
  fixtures: number;
  cues: number;
  matchedFixtures: number;
  matchedCues: number;
  issues: string[];
  rows: ChangeRow[];
};

type Ref = { id: string; name: string };
type Item = Pick<ChangeRow, 'area' | 'item' | 'id'>;
type Pair<T> = { before: T; after: T; item: Item; index: number; priorIndex: number };
const number = (n: number) => String(+n.toFixed(5));
const seconds = (n: number) => number(n) + ' s';
const percent = (n: number) => number(n * 100) + '%';
const angle = (n: number) => number(n) + '°';
const label = (key: string) => key.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase());
const readable = (value: unknown): string => {
  if (value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (typeof value === 'string') return value || '(empty)';
  if (Array.isArray(value)) return value.map(readable).join(' / ') || '(empty)';
  return String(value);
};
const meters = (v: number) => number(v) + ' m';
const xyz = (v: number[]) => v.map(meters).join(' / ');
const point = (f: Pick<Fixture, 'x' | 'y' | 'depth'>, s: Show) => [
  f.x * s.venue.width,
  (1 - f.y) * s.venue.height,
  f.depth * s.venue.depth,
];
const record = (v: unknown) => v !== null && typeof v === 'object' && !Array.isArray(v);
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => equal(v, b[i]));
  if (!record(a) || !record(b)) return false;
  const prev = a as Record<string, unknown>,
    next = b as Record<string, unknown>;
  return (
    Object.keys(prev).every((k) => equal(prev[k], Object.hasOwn(next, k) ? next[k] : undefined)) &&
    Object.keys(next).every((k) => Object.hasOwn(prev, k) || next[k] === undefined)
  );
}

function itemSummary(v: Ref) {
  if ('dmxChannel' in v) {
    const f = v as Fixture;
    return `${kinds[f.kind]} · ${groups[f.group]} · ${address(f)}`;
  }
  if ('layers' in v) {
    const cue = v as Cue;
    return `${seconds(cue.time)} · ${cue.layers.length} layers · ${triggerLabel(cue.trigger)}`;
  }
  if ('effect' in v) {
    const l = v as Layer;
    return `${l.effect} · ${percent(l.level)} · ${l.colors.join(' / ')}`;
  }
  if ('slot' in v) return 'Playback ' + v.slot;
  if ('hung' in v && Array.isArray(v.hung) && 'kind' in v)
    return String(v.kind) + ' · ' + v.hung.length + ' hanging fixtures';
  if ('kind' in v) return String(v.kind) + ('start' in v ? ' · ' + seconds(Number(v.start)) : '');
  return v.name;
}
const address = (f: Fixture) => `U${f.dmxUniverse} · ${String(f.dmxChannel).padStart(3, '0')}`;

type Line = NonNullable<Show['lyrics']>[number];

// LRC has no stable IDs. Align the two sequences to distinguish an inserted
// line from a mass retime. Exact timestamps break ties between repeated words.
// The validated 1,024-line limit caps the alignment table at about 2 MiB.
function alignLyrics(old: Line[], next: Line[]) {
  const cost = (a: Line, b: Line) =>
    a.text === b.text ? (a.time === b.time ? 0 : 1) : a.time === b.time ? 2 : 4;
  const score = Array.from({ length: old.length + 1 }, () => new Uint16Array(next.length + 1));
  for (let i = 0; i <= old.length; i++) score[i][0] = 2 * i;
  for (let j = 0; j <= next.length; j++) score[0][j] = 2 * j;
  for (let i = 1; i <= old.length; i++)
    for (let j = 1; j <= next.length; j++)
      score[i][j] = Math.min(
        score[i - 1][j] + 2,
        score[i][j - 1] + 2,
        score[i - 1][j - 1] + cost(old[i - 1], next[j - 1]),
      );
  const rows: [number, number][] = [];
  let i = old.length,
    j = next.length;
  while (i || j) {
    if (j && score[i][j] === score[i][j - 1] + 2) rows.push([-1, --j]);
    else if (i && score[i][j] === score[i - 1][j] + 2) rows.push([--i, -1]);
    else rows.push([--i, --j]);
  }
  return rows.reverse();
}

function lineSummary({ time, text, accent }: Line) {
  const where = time === undefined ? 'Untimed' : seconds(time);
  const look = accent
    ? [accent.target, accent.shape, accent.color, percent(accent.level), seconds(accent.duration)].join(' ')
    : 'No accent';
  return [where, text, look].join(' · ');
}

/** Compare two validated shows. IDs are scoped to the owning object. List
 * insertions don't cause every item below the insertion to look moved. */
export function compareRehearsals(earlier: Show, current: Show): ChangeReport {
  const report: ChangeReport = {
    baseline: earlier.name,
    current: current.name,
    fixtures: earlier.fixtures.length,
    cues: earlier.cues.length,
    matchedFixtures: 0,
    matchedCues: 0,
    issues: [],
    rows: [],
  };
  let totalChars = 0;
  function add(item: Item, kind: ChangeKind, field: string, before: string, after: string) {
    totalChars += item.item.length + field.length + before.length + after.length + item.id.length;
    if (report.rows.length >= 100000 || totalChars > 24000000)
      throw Error(
        'This comparison exceeds 100,000 changes or 24 million characters. Choose a closer snapshot or compare smaller shows.',
      );
    report.rows.push({ ...item, kind, field, before, after });
  }
  function changed<T>(it: Item, field: string, a: T, b: T, show: (v: T) => string = readable) {
    if (equal(a, b)) return;
    const before = show(a),
      after = show(b);
    add(
      it,
      'Changed',
      field,
      before === after ? (JSON.stringify(a) ?? '—') : before,
      before === after ? (JSON.stringify(b) ?? '—') : after,
    );
  }
  // The saved objects may include older optional fields. Report these by
  // path as well. Key order in JSON has no significance.
  function fields(it: Item, a: unknown, b: unknown, skip: string[] = [], prefix = '', depth = 0) {
    if (a === b) return;
    if (depth > 24) throw Error('This snapshot contains an unsupported nested field.');
    const left = (a ?? {}) as Record<string, unknown>,
      right = (b ?? {}) as Record<string, unknown>;
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      if (skip.includes(key)) continue;
      const x = Object.hasOwn(left, key) ? left[key] : undefined;
      const y = Object.hasOwn(right, key) ? right[key] : undefined;
      if (x === y) continue;
      const field = prefix + (Array.isArray(a) || Array.isArray(b) ? Number(key) + 1 : label(key));
      if (Array.isArray(x) || Array.isArray(y) || record(x) || record(y)) {
        if (key === 'vertices' || key === 'indices') {
          const oldValues = Array.isArray(x) ? x : [],
            newValues = Array.isArray(y) ? y : [];
          let changed = 0,
            first = -1;
          for (let i = 0; i < Math.max(oldValues.length, newValues.length); i++)
            if (oldValues[i] !== newValues[i]) {
              changed++;
              if (first < 0) first = i;
            }
          if (changed)
            add(
              it,
              'Changed',
              field + ' · ' + changed + ' differences',
              oldValues.length + ' entries, #' + (first + 1) + ' = ' + readable(oldValues[first]),
              newValues.length + ' entries, #' + (first + 1) + ' = ' + readable(newValues[first]),
            );
        } else if (key === 'colors' || key === 'mask') {
          changed(it, field, x, y);
        } else {
          fields(it, x, y, [], field + ' · ', depth + 1);
        }
      } else {
        const format = (v: unknown) => {
          if (typeof v !== 'number') return readable(v);
          if (it.area === 'Song arc' && ['level', 'motion', 'width'].includes(key)) return v + '%';
          if (
            [
              'level',
              'amount',
              'travel',
              'spread',
              'phase',
              'volume',
              'intensity',
              'focusDistance',
              'iris',
              'frost',
              'saturation',
              'gain',
              'master',
            ].includes(key)
          )
            return percent(v);
          if (
            [
              'pan',
              'tilt',
              'zoom',
              'yaw',
              'pitch',
              'roll',
              'hue',
              'rotation',
              'panRange',
              'tiltRange',
            ].includes(key)
          )
            return angle(v);
          if (
            ['time', 'duration', 'fade', 'fadeIn', 'fadeOut', 'beatOffset', 'release', 'attack'].includes(key)
          )
            return seconds(v);
          if (key === 'watts') return number(v) + ' W';
          if (key === 'panRate' || key === 'tiltRate' || key === 'zoomRate') return number(v) + '°/s';
          if (key === 'settleSeconds') return seconds(v);
          if (
            key === 'cable' ||
            (it.area === 'Set' && ['x', 'y', 'z', 'width', 'height', 'depth'].includes(key))
          )
            return meters(v);
          return String(v);
        };
        changed(it, field, x, y, format);
      }
    }
  }
  function paired<T extends Ref>(
    area: Area,
    what: string,
    old: T[],
    next: T[],
    visit: (p: Pair<T>) => void,
    parent?: Item,
    ordered = true,
  ) {
    const byId = new Map(old.map((v, i) => [v.id, { v, i }]));
    const kept = new Set(next.map((v) => v.id));
    const order = new Map(old.filter((v) => kept.has(v.id)).map((v, i) => [v.id, i]));
    const identify = (v: T, i: number): Item => ({
      area,
      id: parent ? parent.id + ' / ' + v.id : v.id,
      item: (parent ? parent.item + ' › ' : '') + what + ' ' + (i + 1) + ' · ' + v.name,
    });
    let position = 0;
    old.forEach((v, i) => {
      if (!kept.has(v.id)) add(identify(v, i), 'Removed', what, itemSummary(v), '—');
    });
    next.forEach((after, index) => {
      const match = byId.get(after.id),
        item = identify(after, index);
      if (!match) {
        add(item, 'Added', what, '—', itemSummary(after));
        return;
      }
      if (ordered && position++ !== order.get(after.id))
        add(item, 'Moved', 'Order', String(match.i + 1), String(index + 1));
      visit({ before: match.v, after, item, index, priorIndex: match.i });
    });
  }
  const show = { area: 'Show', id: '', item: 'Show settings' } as const;
  fields(show, earlier, current, [
    'format',
    'fixtures',
    'cues',
    'levels',
    'venue',
    'timecode',
    'lyrics',
    'set',
    'library',
    'executors',
    'effects',
    'take',
  ]);
  const venue = { ...show, item: 'Venue' };
  for (const k of ['width', 'height', 'depth'] as const)
    changed(venue, label(k), earlier.venue[k], current.venue[k], meters);
  changed(venue, 'Backdrop', earlier.venue.backdrop, current.venue.backdrop);
  for (const k of Object.keys(groups) as (keyof typeof groups)[])
    changed(show, groups[k] + ' master', earlier.levels[k], current.levels[k], percent);
  const clock = (s: Show) =>
    s.timecode ? formatCode(s.timecode.origin, s.timecode.rate) + ' · ' + s.timecode.rate + ' fps' : 'Off';
  changed(show, 'Timecode origin', clock(earlier), clock(current));
  fields({ ...show, item: 'Timecode markers' }, earlier.timecode?.markers, current.timecode?.markers);
  const oldLines = earlier.lyrics ?? [],
    nextLines = current.lyrics ?? [];
  if (!equal(oldLines, nextLines)) {
    for (const [i, j] of alignLyrics(oldLines, nextLines)) {
      const before = oldLines[i],
        after = nextLines[j];
      const item: Item = {
        area: 'Lyrics',
        id: '',
        item: 'Line ' + ((after ? j : i) + 1) + ' · ' + (after ?? before).text,
      };
      if (!before) add(item, 'Added', 'Lyric', '—', lineSummary(after));
      else if (!after) add(item, 'Removed', 'Lyric', lineSummary(before), '—');
      else fields(item, before, after);
    }
  }
  const oldPatch = buildPatch(earlier.fixtures),
    newPatch = buildPatch(current.fixtures);
  type Position = { id: string; name: string; slot: number };
  const positions = (s: Show) => {
    const map = new Map<string, Position>();
    for (const p of s.set ?? [])
      p.hung?.forEach((id, i) => map.set(id, { id: p.id, name: p.name, slot: i + 1 }));
    return map;
  };
  const oldPositions = positions(earlier),
    newPositions = positions(current);
  const position = (p: Position | undefined) => (p ? p.name + ' · #' + p.slot : 'Detached');
  report.issues = newPatch.errors;
  paired(
    'Rig',
    'Fixture',
    earlier.fixtures,
    current.fixtures,
    ({ before: a, after: b, item, index, priorIndex }) => {
      report.matchedFixtures++;
      const patch: Item = { ...item, area: 'Patch' };
      changed(patch, 'DMX start', address(a), address(b));
      changed(
        patch,
        'Footprint',
        oldPatch.rows[priorIndex].channels,
        newPatch.rows[index].channels,
        (n) => n + ' ch',
      );
      changed(
        patch,
        'Patch checks',
        oldPatch.rows[priorIndex].errors,
        newPatch.rows[index].errors,
        (v) => v.join(' / ') || 'Clear',
      );
      const routing = ['outputTarget', 'profile', 'personality', 'ledCount', 'enabled'];
      fields(
        patch,
        Object.fromEntries(routing.map((k) => [k, a[k as keyof Fixture]])),
        Object.fromEntries(routing.map((k) => [k, b[k as keyof Fixture]])),
      );
      changed(item, 'Position X / elevation / depth', point(a, earlier), point(b, current), xyz);
      changed(item, 'Hanging position', oldPositions.get(a.id), newPositions.get(b.id), position);
      changed(
        item,
        'Size W / H',
        [a.width * earlier.venue.width, a.height * earlier.venue.height],
        [b.width * current.venue.width, b.height * current.venue.height],
        (v) => v.map(meters).join(' / '),
      );
      changed(item, 'Group', groups[a.group], groups[b.group]);
      fields(item, a, b, [
        'id',
        'x',
        'y',
        'depth',
        'width',
        'height',
        'dmxUniverse',
        'dmxChannel',
        'group',
        ...routing,
      ]);
    },
  );
  const rig = (s: Show) => new Map(s.fixtures.map((f) => [f.id, f]));
  const previousRig = rig(earlier),
    nextRig = rig(current);
  paired('Set', 'Piece', earlier.set ?? [], current.set ?? [], ({ before: a, after: b, item }) => {
    fields(item, a, b, ['id', 'hung']);
    changed(item, 'Hanging fixtures', a.hung?.length ?? 0, b.hung?.length ?? 0);
    changed(
      item,
      'Missing hanging fixture IDs',
      (a.hung ?? []).filter((id) => !previousRig.has(id)),
      (b.hung ?? []).filter((id) => !nextRig.has(id)),
    );
    if (a.fixtureId || b.fixtureId) {
      const location = (v: number[] | undefined) => (v ? xyz(v) : 'Unresolved fixture');
      changed(
        item,
        'World position X / elevation / depth',
        origin(a, earlier.venue, previousRig),
        origin(b, current.venue, nextRig),
        location,
      );
    }
  });
  function cues(old: Cue[], next: Cue[], parent?: Item) {
    paired(
      parent ? 'Playbacks' : 'Cues',
      parent ? 'Step' : 'Cue',
      old,
      next,
      ({ before: a, after: b, item }) => {
        if (!parent) report.matchedCues++;
        fields(item, a, b, ['id', 'trigger', 'layers', 'focus', 'arc']);
        changed(item, 'Trigger', triggerLabel(a.trigger), triggerLabel(b.trigger));
        fields({ ...item, area: 'Song arc' }, a.arc, b.arc);
        for (const id of new Set([...Object.keys(a.focus), ...Object.keys(b.focus)])) {
          const f = nextRig.get(id) ?? previousRig.get(id);
          const aim = (v: Cue['focus'][string] | undefined) =>
            v ? angle(v.pan) + ' / ' + angle(v.tilt) : 'Fixture default';
          changed(
            { area: 'Focus', item: item.item + ' › ' + (f?.name ?? id), id: item.id + ' / ' + id },
            'Pan / tilt',
            Object.hasOwn(a.focus, id) ? a.focus[id] : undefined,
            Object.hasOwn(b.focus, id) ? b.focus[id] : undefined,
            aim,
          );
        }
        paired(
          parent ? 'Playbacks' : 'Layers',
          'Layer',
          a.layers,
          b.layers,
          ({ before: l, after: r, item: layer }) => {
            fields(layer, l, r, ['id', 'mask', 'target', 'colors']);
            const target = (v: Layer) =>
              v.mask ? v.mask.length + ' picked' : v.target === 'all' ? 'All fixtures' : groups[v.target];
            changed(layer, 'Target', target(l), target(r));
            if (!equal(l.mask, r.mask)) {
              const selection = (v: string[] | undefined, fixtures: Map<string, Fixture>) =>
                v?.map((id) => (fixtures.get(id)?.name ?? 'Unknown') + ' [' + id + ']').join(' / ') ??
                'By group';
              add(
                layer,
                'Changed',
                'Picked fixtures',
                selection(l.mask, previousRig),
                selection(r.mask, nextRig),
              );
            }
            changed(layer, 'Layer colors', l.colors, r.colors);
            const oldColor = visibleColors(a, l),
              newColor = visibleColors(b, r);
            if (!equal(oldColor, l.colors) || !equal(newColor, r.colors))
              changed(layer, 'Resolved colors', oldColor, newColor);
          },
          item,
        );
      },
      parent,
    );
  }
  cues(earlier.cues, current.cues);
  paired('Palettes', 'Palette', earlier.library ?? [], current.library ?? [], ({ before, after, item }) =>
    fields(item, before, after, ['id']),
  );
  paired(
    'Playbacks',
    'Playback',
    earlier.executors ?? [],
    current.executors ?? [],
    ({ before, after, item }) => {
      fields(item, before, after, ['id', 'steps']);
      cues(before.steps, after.steps, item);
    },
  );
  const previousSlots = new Map(earlier.executors?.map((e) => [e.id, e.slot])),
    nextSlots = new Map(current.executors?.map((e) => [e.id, e.slot]));
  const take = (s: Show, index: number, slots: Map<string, number>) => {
    const event = s.take?.[index];
    if (!event) return '—';
    return (
      seconds(event.at) +
      ' · Playback ' +
      (slots.get(event.executor) ?? event.executor) +
      ' · ' +
      event.action +
      (event.value === undefined ? '' : ' ' + percent(event.value))
    );
  };
  for (let i = 0; i < Math.max(earlier.take?.length ?? 0, current.take?.length ?? 0); i++) {
    const x = earlier.take?.[i],
      y = current.take?.[i];
    if (!equal(x, y))
      add(
        { area: 'Playbacks', item: 'Take event ' + (i + 1), id: (y ?? x)!.executor },
        x && y ? 'Changed' : x ? 'Removed' : 'Added',
        'Recorded action',
        take(earlier, i, previousSlots),
        take(current, i, nextSlots),
      );
  }
  paired('Visual FX', 'Clip', earlier.effects ?? [], current.effects ?? [], ({ before, after, item }) => {
    fields(item, before, after, ['id', 'start']);
    changed(item, 'Start', before.start, after.start, seconds);
  });
  return report;
}

export function filterChanges(rows: ChangeRow[], area: string, kind: string, query: string) {
  const keys = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if ((area && row.area !== area) || (kind && row.kind !== kind)) return false;
    if (!keys.length) return true;
    const haystack = Object.values(row).join(' ').toLowerCase();
    return keys.every((key) => haystack.includes(key));
  });
}

export function rehearsalCsv(report: ChangeReport, rows: ChangeRow[] = report.rows) {
  const quote = (s: string) =>
    '"' + (/^(?:\s*[=+@＝＋－＠-]|\s*[\t\r\n])/u.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"';
  return (
    '\uFEFF' +
    [
      [
        'Earlier show',
        'Current show',
        'Department',
        'Change',
        'Item',
        'Field',
        'Earlier',
        'Current',
        'Stable IDs',
      ],
      ...rows.map((r) => [
        report.baseline,
        report.current,
        r.area,
        r.kind,
        r.item,
        r.field,
        r.before,
        r.after,
        r.id,
      ]),
    ]
      .map((line) => line.map(quote).join(','))
      .join('\r\n') +
    '\r\n'
  );
}
