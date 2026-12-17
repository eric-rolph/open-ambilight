import type { CadRouteNeed } from './cadRoute';
import { callNumber } from './callNumbers';
import { fixturePoint } from './hanging';
import type { Fixture, Show } from './model';
import { inferMoment, sectionMusic } from './sectionScore';
import { sceneNames } from './scoreOrigin';
import type { SongMap } from './songScan';

function displacement(show: Show, from: Fixture, to: Fixture) {
  const xyz = fixturePoint(from, show.venue);
  return fixturePoint(to, show.venue).map((n, i) => n - xyz[i]);
}

export function routeDistance(show: Show, from: Fixture, to: Fixture) {
  return Math.hypot(...displacement(show, from, to)).toFixed(2) + ' m';
}

// One competing attribute must land on one receiver across all of its stacks.
// Editing even a single row manually pins that group for future suggestions.
function assignments(needs: CadRouteNeed[], held: string[]) {
  if (held.length !== needs.length) throw Error('Reopen the fixture comparison.');
  const groups = new Map<string, { rows: number[]; options: string[]; fixed: string }>();
  needs.forEach((n, i) => {
    const key = n.shared ? n.attribute : 'row/' + i;
    const g = groups.get(key) ?? { rows: [], options: n.targets, fixed: '' };
    if (!groups.has(key)) groups.set(key, g);
    else g.options = g.options.filter((v) => n.targets.includes(v));
    g.rows.push(i);
    if (held[i]) {
      if (g.fixed && g.fixed !== held[i])
        throw Error('Choose one fixture for this control across playbacks.');
      g.fixed = held[i];
    }
    if (!g.options.length || (g.fixed && !g.options.includes(g.fixed)))
      throw Error(n.reason ?? 'No compatible fixture can take this passage.');
  });
  return [...groups.values()];
}

export function fillRoutes(needs: CadRouteNeed[], held: string[], trade = false) {
  const last = new Map<string, string>();
  const out = held.slice();
  for (const g of assignments(needs, held)) {
    const attr = needs[g.rows[0]].attribute;
    const target = g.fixed || (trade && g.options.find((v) => v !== last.get(attr))) || g.options[0];
    for (const i of g.rows) out[i] = target;
    last.set(attr, target);
  }
  return out;
}

export function routeBrief(
  show: Show,
  from: Fixture,
  needs: CadRouteNeed[],
  held: string[],
  brief: string,
  music?: SongMap,
) {
  const groups = assignments(needs, held);
  if (!brief.trim() || brief.length > 600) throw Error('Give a direction of up to 600 characters.');
  if (held.every(Boolean)) throw Error('Unpin a destination to request another suggestion.');
  if (needs.length > 48) throw Error('Use the local suggestions for more than 48 passages.');
  const map = sectionMusic(show, music);
  const mounts = new Map(show.fixtures.map((f, i) => [f.id, { f, number: i + 1 }]));
  const positions: Record<number, number[]> = {};
  const selected = held.slice();
  const open = new Map<string, Map<number, string>>();
  // Always include an explicitly requested #number among the nearest alternatives.
  const requested = new Set([...brief.matchAll(/#\s*(\d+)\b/g)].map((m) => Number(m[1])));
  const passages = groups.map((g, j) => {
    const key = 'r' + (j + 1);
    const options = new Map<number, string>();
    const candidates = g.fixed ? [g.fixed] : g.options;
    for (const id of candidates) {
      const { f, number } = mounts.get(id)!;
      if (options.size >= 6 && !requested.has(number)) continue;
      if (options.size >= 12) throw Error('Name fewer fixtures, or select them directly.');
      options.set(number, id);
      positions[number] ??= displacement(show, from, f).map((n) => Number(n.toFixed(2)));
    }
    if (g.fixed) {
      for (const i of g.rows) selected[i] = g.fixed;
    } else open.set(key, options);
    const spans = g.rows.map((i) => {
      const n = needs[i];
      if (n.playback !== undefined) return { playback: n.playback, start: n.first, end: n.last };
      const cue = show.cues[n.first - 1];
      const moment = map?.moments[n.first - 1] ?? inferMoment(cue, n.first - 1, show.cues);
      const pct = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 100);
      return {
        playback: 0,
        start: callNumber(cue, n.first - 1),
        end: callNumber(show.cues[n.last - 1], n.last - 1),
        scene: Object.hasOwn(sceneNames, moment.scene) ? moment.scene : 'groove',
        strength: pct(moment.energy),
      };
    });
    return {
      key,
      control: needs[g.rows[0]].attribute,
      spans,
      fixed: !!g.fixed,
      fixtures: [...options.keys()],
    };
  });
  if (!open.size) throw Error('Use Suggest nearest to complete the linked playbacks.');
  const data = {
    task: 'transfers',
    brief: brief.trim(),
    source: map ? 'analysis' : 'cue levels',
    positions,
    passages,
  };
  function read(reply: unknown) {
    const error = () =>
      Error('Expected one compatible fixture number for each open passage. No choices changed.');
    if (
      !reply ||
      typeof reply !== 'object' ||
      Array.isArray(reply) ||
      Object.keys(reply).length !== open.size
    )
      throw error();
    const result = selected.slice();
    for (const [key, allowed] of open) {
      if (!Object.hasOwn(reply, key)) throw error();
      const chosen = allowed.get((reply as Record<string, number>)[key]);
      if (!chosen) throw error();
      for (const row of groups[Number(key.slice(1)) - 1].rows) result[row] = chosen;
    }
    return result;
  }
  return { data, read };
}

export function transferPrompt(data: ReturnType<typeof routeBrief>['data']) {
  return [
    'Transfer lighting cues according to the brief. Return only a JSON object with one key per non-fixed passage and its chosen fixture number as an integer. Example {"r2":3}.',
    'When one starting cue is specified, apply the instruction only to that entrance. Use only listed fixtures per passage. Fixed rows are context only. Positions are metre offsets from the original lamp [X,height,depth]. Playback 0 is the main cue list. Strength is a percentage at entry. Prefer short moves unless directed otherwise.',
    JSON.stringify(data),
  ].join('\n');
}
