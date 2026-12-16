import { type Cue, type Show, groups, profiles } from './model';
import { callNumber } from './callNumbers';
import { parameterCount } from './dmxParameters';
import { buildPatch, type PatchRow } from './patch';
import { independent } from './selectionGrid';
import { emptyDesk } from './recipeDesk';

export type DeskObject = { path: string; name: string; detail: string; command?: string };
const limit = 100;
const generic = {
  rgb: ['Red', 'Green', 'Blue'],
  rgbw: ['Red', 'Green', 'Blue', 'White'],
  dimmer: ['Dimmer'],
  head: ['Pan', 'Pan fine', 'Tilt', 'Tilt fine', 'Dimmer', 'Red', 'Green', 'Blue'],
};
const roots: Record<string, string> = {
  fixture: 'Fixtures',
  universe: 'Universes',
  group: 'Groups',
  world: 'Worlds',
  filter: 'Filters',
  preset: 'Presets',
  collection: 'Collections',
  sequence: 'Sequences',
  executor: 'Executors',
  master: 'Masters',
  library: 'Library',
};

// Recognize command addresses as well as the canonical slash paths. In
// particular fixture 1.10 names its tenth cell while cue 1.10 is cue 1.1.
function objectPath(q: string) {
  const m = /^(\w+) (\d+)(?:\.(\d+)| cue (\d+(?:\.\d+)?))?$/.exec(q);
  if (m && Object.hasOwn(roots, m[1])) {
    if ((m[3] && m[1] !== 'fixture') || (m[4] && m[1] !== 'sequence')) return '';
    return (
      '/' +
      roots[m[1]] +
      '/' +
      Number(m[2]) +
      (m[3] ? '/Cells/' + Number(m[3]) : m[4] ? '/Cues/' + Number(m[4]) : '')
    );
  }
  return q.includes('/') ? '/' + q.replace(/^\/+/, '') : '';
}

function cellCommand(row: PatchRow, index: number, cell?: number) {
  const f = row.fixture;
  if (!cell || f.ledCount === 1) return 'Fixture ' + index;
  return independent(f, cell) ? 'Fixture ' + index + '.' + cell : undefined;
}

export function deskObjects(s: Show, query: string): DeskObject[] {
  const q = query.trim().replace(/\s+/g, ' ').toLowerCase();
  const path = objectPath(q).toLowerCase().replace(/\/+$/, '');
  const route = path.split('/').slice(1);
  const words = q.split(' ');
  const cellQuery = /^cells? (\d+)$/.exec(q);
  const channelQuery = /^channels? (\d+)$/.exec(q);
  const numbered = cellQuery ?? channelQuery;
  if (numbered && !(+numbered[1] >= 1 && +numbered[1] <= 1000000)) return [];
  const result: DeskObject[] = [];
  const root = (key: string) => !path || route[0] === key;
  // A numeric path resolves exactly. A pool path lists its direct children.
  function put(p: string, name: string, detail: string, command?: string) {
    if (result.length >= limit) return;
    if (path) {
      const key = p.toLowerCase();
      if (key !== path && key.slice(0, key.lastIndexOf('/')) !== path) return;
    } else if (numbered) {
      if (!p.endsWith((cellQuery ? '/Cells/' : '/Channels/') + Number(numbered[1]))) return;
    } else if (q) {
      const haystack = (p + ' ' + name + ' ' + detail + ' ' + (command ?? ''))
        .toLowerCase()
        .replaceAll('/', ' ');
      if (!words.every((w) => haystack.includes(w))) return;
    }
    result.push({ path: p, name, detail, ...(command ? { command } : {}) });
  }
  const d = s.desk ?? emptyDesk();
  if (root('groups'))
    for (const g of d?.groups ?? [])
      put('/Groups/' + g.n, g.name, g.points.length + ' grid members', 'Group ' + g.n);
  if (root('presets'))
    for (const p of d?.presets ?? [])
      put('/Presets/' + p.n, p.name, p.scope + ' · ' + p.attr, 'Preset ' + p.n);
  if (root('collections'))
    for (const c of d.collections ?? [])
      put('/Collections/' + c.n, c.name, c.presets.map((n) =>
        'Preset ' + n + ' ' + d.presets.find((p) => p.n === n)?.attr).join(' · '), 'Collection ' + c.n);
  if (root('filters'))
    for (const f of d?.filters ?? []) put('/Filters/' + f.n, f.name, f.attrs.join(' · '), 'Filter ' + f.n);
  if (root('worlds'))
    for (const w of d?.worlds ?? [])
      put('/Worlds/' + w.n, w.name, w.ids.length + ' fixtures', 'World ' + w.n);
  if (root('masters'))
    for (const [i, bpm] of (d?.masters ?? []).entries())
      put('/Masters/' + (i + 1), 'Speed master ' + (i + 1), bpm + ' BPM');
  if (root('library'))
    for (const [i, item] of (s.library ?? []).entries())
      put('/Library/' + (i + 1), item.name, item.kind + ' · ' + item.id);
  if (root('executors'))
    for (const x of s.executors ?? []) {
      const owner = x.sequenceSource && s.executors?.find((p) => p.id === x.sequenceSource);
      put('/Executors/' + x.slot, x.name, x.mode + ' · ' + x.blend + ' · Sequence ' +
        (1 + (owner ? owner.slot : x.slot)) + (owner ? ' · Linked to ' + owner.name : ''));
    }
  if (root('sequences')) {
    const sequence = (n: number, name: string, cues: Cue[], sparse = false) => {
      if (route[1] && +route[1] !== n) return;
      const seq = '/Sequences/' + n;
      put(
        seq,
        name,
        cues.length + ' cues · ' + (sparse ? 'Tracking' : n === 1 ? 'Main stack' : 'Executor ' + (n - 1)),
      );
      for (const [i, cue] of cues.entries()) {
        if (result.length === limit) return;
        const no = callNumber(cue, i);
        if (route[3] && +route[3] !== no) continue;
        const base = seq + '/Cues/' + no;
        const command = sparse ? undefined : 'Sequence ' + n + ' Cue ' + no;
        put(
          base,
          cue.name,
          cue.time + ' s · ' + cue.fade + ' s fade · ' + cue.layers.length + ' layers',
          command,
        );
        put(base + '/Parts/0', 'Base fade', cue.fade + ' s · ' + cue.name);
        for (const part of cue.transition?.parts ?? [])
          put(
            base + '/Parts/' + part.number,
            part.name,
            part.lanes.join(', ') + ' · ' + part.delay + ' s delay · ' + part.duration + ' s fade',
          );
        for (const [j, layer] of cue.layers.entries())
          put(
            base + '/Layers/' + (j + 1),
            layer.name,
            layer.target + ' · ' + layer.effect + ' · ' + cue.name,
          );
        if (!sparse)
          for (const [j, r] of (cue.recipes ?? []).entries())
            put(
              base + '/Recipes/' + (j + 1),
              'Group ' + r.group + ' · Preset ' + r.preset,
              'Part ' + r.part + ' · ' + cue.name,
            );
      }
    };
    sequence(1, s.name, s.cues);
    for (const x of s.executors ?? [])
      if (!x.sequenceSource) sequence(x.slot + 1, x.name, x.steps, x.trackingPriority !== undefined);
  }
  if (result.length === limit || !(root('fixtures') || root('universes'))) return result;

  const patch = buildPatch(s.fixtures);
  if (root('fixtures'))
    for (const [i, row] of patch.rows.entries()) {
      if (result.length === limit) return result;
      if (route[1] && +route[1] !== i + 1) continue;
      const f = row.fixture,
        p = f.personality;
      const model = p ? [p.manufacturer, p.name, p.mode].join(' ') : profiles[f.profile];
      put(
        '/Fixtures/' + (i + 1),
        f.name,
        [
          model,
          groups[f.group],
          'U' + f.dmxUniverse + '.' + f.dmxChannel,
          f.ledCount + ' cells',
          parameterCount(row) + ' parameters',
          row.channels + ' channels',
          ...row.errors,
        ].join(' · '),
        cellCommand(row, i + 1),
      );
    }
  const universes = new Map<number, number>();
  if (root('universes')) {
    for (const row of patch.rows)
      for (const span of row.spans) {
        const width = row.custom ? row.channels : generic[row.fixture.profile].length;
        universes.set(span.universe, (universes.get(span.universe) ?? 0) + width * span.count);
      }
    for (const n of patch.universes) {
      if (result.length === limit) return result;
      put('/Universes/' + n, 'Universe ' + n, universes.get(n) + ' patched slots');
    }
  }
  if ((path && route.length < 3) || !q) return result;
  // Index the selected span directly, including a partially filled first
  // universe. Never allocate one object per channel for a video wall.
  const requested = route[3] ? +route[3] : undefined;
  if (route[3] && (!Number.isInteger(requested) || requested! < 1)) return result;
  for (const [i, row] of patch.rows.entries()) {
    if (result.length === limit) return result;
    if (route[0] === 'fixtures' && +route[1] !== i + 1) continue;
    const f = row.fixture;
    const base = '/Fixtures/' + (i + 1);
    if (f.ledCount > 1 && (path ? route[2] === 'cells' : /\bcells?\b/.test(q))) {
      const num = cellQuery ? +cellQuery[1] : requested;
      for (
        let cell = num ?? 1;
        cell <= f.ledCount && cell <= (num ?? limit) && result.length < limit;
        cell++
      ) {
        const cmd = cellCommand(row, i + 1, cell);
        put(
          base + '/Cells/' + cell,
          'Cell ' + cell,
          f.name + ' · ' + (cmd ? 'Independent' : 'Shared controls'),
          cmd,
        );
      }
    }
    if (cellQuery || (path && route[2] !== 'channels')) continue;
    let offset = 0;
    const byUniverse = route[0] === 'universes';
    const width = row.custom ? row.channels : generic[f.profile].length;
    for (const span of row.spans) {
      const start = offset;
      offset += span.count * width;
      if (byUniverse && +route[1] !== span.universe) continue;
      const num = channelQuery ? +channelQuery[1] : requested;
      const first = num === undefined ? 0 : num - (byUniverse ? span.channel : start + 1);
      if (first < 0 || first >= span.count * width) continue;
      // Generic pixels repeat the same channel names. Probe one pixel for
      // nonmatching text searches instead of scanning up to a million slots.
      const stop = num === undefined ? span.count * width : first + 1;
      const initial = result.length;
      for (let j = first; j < stop && result.length < limit; j++) {
        if (!path && !row.custom && j === width && initial === result.length) break;
        const ch = row.custom?.mode.channels[start + j];
        const cell = ch ? ch.cell : 1 + (start + j - (j % width)) / width;
        const local = start + j + 1;
        const address = span.channel + j;
        const p = byUniverse
          ? '/Universes/' + span.universe + '/Channels/' + address
          : base + '/Channels/' + local;
        const name = ch?.name ?? generic[f.profile][j % width];
        put(
          p,
          name,
          [
            'U' + span.universe + '.' + address,
            f.name,
            'Channel ' + local,
            ch?.role,
            cell && f.ledCount > 1 ? 'Cell ' + cell : '',
          ]
            .filter(Boolean)
            .join(' · '),
          cellCommand(row, i + 1, cell),
        );
      }
    }
  }
  return result;
}
