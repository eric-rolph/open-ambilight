import { graphBounds, makeNode, validateGraph, type Graph } from './graph';
import {
  route,
  decode,
  encode,
  sources,
  targetsFor,
  limit,
  type Surface,
  type Zone,
  type Source,
  type Target,
  type Lane,
} from './routes';
import type { Routing } from './signalSession';
import { looks } from '../walls/score';

export type Suggestion = Pick<
  Lane,
  'source' | 'target' | 'zone' | 'shape' | 'attack' | 'release' | 'number' | 'low' | 'high'
> & { secondary: Source | 'none' };
type Hint = {
  phrase: string;
  locked: Partial<Suggestion>;
  fallback: Suggestion;
  patterns?: [number, number];
  channel: number;
  recognized: boolean;
};
const triggers: [Source, RegExp][] = [
  ['cc', /\bcc\s*#?\d*|midi controller/],
  ['note', /\b(?:midi )?note\b/],
  ['osc', /\bosc\b|sensor|claps?|applause|crowd|audience|cheer|spectator|dancer|tracking/],
  ['kick', /\bkicks?\b|drum|downbeat|heartbeat|\bbeat\b/],
  ['bass', /bass|low end|subwoofer/],
  ['melody', /melod|midrange|mids?\b|vocal|synth|guitar|piano/],
  ['y', /\by\b|vertica|height|up and down|raising|rais(e|ing) (my |your )?hand/],
  ['x', /\bx\b|horizontal|left to right|swipe/],
  ['down', /tap|press|touch gate|hold/],
];
const results: [Target, RegExp][] = [
  ['composition', /pattern|composition|look blend/],
  ['mix', /media|feed|video|footage/],
  ['hue', /hue|colo[u]?r|chromatic|rainbow/],
  ['frost', /diffus|frost|soften/],
  ['iris', /iris|aperture/],
  ['zoom', /zoom|widen|beam width|spread|narrow/],
  ['pan', /\bpan(s|ning)?\b|sweep/],
  ['tilt', /tilt|aim/],
  ['detail', /detail|density|complex/],
  ['amount', /response|reactiv/],
  ['gain', /intensity|bright|dim|gain|lights? up|level|power|fade/],
];
const groups: [Zone, RegExp][] = [
  ['wings', /wings?|side|tower/],
  ['truss', /overhead|truss|above/],
  ['rim', /rim|backline|rear/],
  ['floor', /floor|footlight/],
  ['center', /cent(er|re)/],
  ['ambient', /ambient|room/],
  ['all', /every|all groups/],
];
function explicitNumber(value: string | undefined, lo: number, hi: number, fallback: number) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < lo || n > hi) throw Error(`Choose a whole value between ${lo} and ${hi}.`);
  return n;
}
export function directions(brief: string, surface: Surface, available: Zone[]): Hint[] {
  const split = brief
    .toLowerCase()
    .split(
      /[;.!?\n]+|,\s*(?:then\s+)?|\s+and\s+(?=(?:let |use |make )?(?:the )?(?:bass|kick|claps?|audience|crowd|midi|osc|touch|hand|melody)\b)/,
    )
    .map((x) => x.trim())
    .filter(Boolean);
  if (!split.length || split.length > limit || brief.length > 800)
    throw Error('Give one to eight directions, one per line.');
  return split.map((phrase) => {
    if (/\b(lasers?|pyro|flames?|dmx|blackout|strobes?|fogger|ignite)\b/.test(phrase))
      throw Error('Only preview lighting and video mappings are available here.');
    const wall = surface === 'wall';
    const found = triggers.filter(([, rx]) => rx.test(phrase)).map(([k]) => k);
    if (!found.length && /hand|movement|gesture|touch/.test(phrase)) found.push('x');
    if (
      found.length > 1 &&
      found.includes('osc') &&
      found.some((s) => s === 'cc' || s === 'note') &&
      !/\bosc\b/.test(phrase)
    )
      found.splice(found.indexOf('osc'), 1);
    if (found.length > 2) throw Error('Split the direction into pairs of inputs, then add more in Nodes.');
    const source = found[0] ?? 'bass',
      secondary = found[1] ?? 'none';
    const intent = results.find(([, rx]) => rx.test(phrase))?.[0];
    if (intent && !targetsFor(surface).includes(intent))
      throw Error('This direction needs the ' + (wall ? 'stage' : 'wall') + ' workspace.');
    const target =
      intent ??
      (source === 'x' || source === 'melody' ? 'hue' : source === 'bass' && wall ? 'detail' : 'gain');
    const zone = wall ? 'all' : (groups.find(([, rx]) => rx.test(phrase))?.[0] ?? 'all');
    if (!available.includes(zone))
      throw Error('This stage does not have the requested group. Try all groups.');
    const pulse = /pulse|hit|burst|one shot|punch/.test(phrase);
    const shape = pulse ? 'pulse' : /gate|threshold|only when/.test(phrase) ? 'gate' : 'follow';
    const movement = ['pan', 'tilt'].includes(target),
      hue = target === 'hue';
    const range = phrase.match(/(-?\d+)\s*(?:[%°]|percent|degrees)?\s*(?:to|through|and|–|-|→)\s*(-?\d+)/);
    const end = phrase.match(/(?:to|up to|at)\s*(-?\d+)\s*(?:[%°]|percent|degrees)/);
    const lo = hue ? -180 : 0,
      hi = hue ? 180 : 100;
    let low = explicitNumber(range?.[1], lo, hi, hue ? -25 : movement ? 41 : target === 'gain' ? 38 : 0);
    let high = explicitNumber(range?.[2] ?? end?.[1], lo, hi, hue ? 110 : movement ? 59 : 100);
    if (!range && !end && /reverse|inver|dim as|decreas/.test(phrase)) [low, high] = [high, low];
    const smooth = /slow|smooth|gentle|soft|gradual/.test(phrase) || movement;
    const number = explicitNumber(
      phrase.match(/\b(?:note|cc)\s*#?(\d+)/)?.[1],
      0,
      127,
      found.includes('note') ? 60 : 1,
    );
    const channel = explicitNumber(phrase.match(/\b(?:channel|ch)\s*(\d+)/)?.[1], 1, 16, 1);
    const fallback: Suggestion = {
      source,
      secondary,
      target,
      zone,
      shape,
      low,
      high,
      number,
      attack: smooth ? 320 : pulse ? 32 : 95,
      release: smooth ? 960 : pulse ? 270 : 460,
    };
    const locked: Partial<Suggestion> = {};
    if (found.length) {
      locked.source = source;
      locked.secondary = secondary;
    }
    if (intent) locked.target = target;
    if (intent && target === 'composition' && !range && !end) {
      locked.low = 0;
      locked.high = 100;
    }
    if (zone !== 'all' || wall || /all groups/.test(phrase)) locked.zone = zone;
    if (pulse || shape === 'gate' || /follow|continuous|smooth|height|movement/.test(phrase))
      locked.shape = shape;
    if (range) locked.low = low;
    // A pulse needs two distinct endpoints and a reach time shorter than the hold.
    if (intent && pulse && !range) {
      locked.low = low;
      locked.high = high;
    }
    if (range && !pulse && shape !== 'gate') locked.shape = 'follow';
    if (range || end) locked.high = high;
    if (found.length) locked.number = number;
    if (intent && !/\b(all|any|group|some|different|choice)\b/.test(phrase)) locked.zone = zone;
    if (pulse && secondary === 'kick') {
      locked.source = secondary;
      locked.secondary = source;
      fallback.source = secondary;
      fallback.secondary = source;
    }
    const indexes = looks
      .map((name, i) => ({ i, at: phrase.indexOf(name.toLowerCase()) }))
      .filter((x) => x.at >= 0)
      .sort((a, b) => a.at - b.at);
    const patterns: [number, number] | undefined = indexes.length
      ? [indexes.length > 1 ? indexes[0].i : -1, indexes.at(-1)!.i]
      : undefined;
    return { phrase, locked, fallback, patterns, channel, recognized: !!found.length };
  });
}
export function readDraft(result: unknown, hints: Hint[], surface: Surface, available: Zone[]): Suggestion[] {
  const rows = (result as { mappings: Suggestion[] })?.mappings;
  if (!Array.isArray(rows) || rows.length !== hints.length)
    throw Error('The number of mappings changed. Try one direction per line.');
  rows.forEach((r, i) => {
    const hint = hints[i];
    if (r && r.low === r.high && hint.locked.low === undefined)
      throw Error('The suggested range has no visible change.');
    if (
      !r ||
      Object.keys(r).length !== Object.keys(hint.fallback).length ||
      Object.keys(hint.fallback).some((k) => !Object.hasOwn(r, k)) ||
      Object.entries(hint.locked).some(([k, v]) => r[k as keyof Suggestion] !== v) ||
      !available.includes(r.zone) ||
      r.secondary === r.source ||
      (r.secondary !== 'none' && (typeof r.secondary !== 'string' || !Object.hasOwn(sources, r.secondary)))
    )
      throw Error('A mapping changed a requested control or used an unavailable input.');
  });
  compileDraft(rows, hints, surface, available);
  // Complete short one-shots inside the default sustain. The user can override afterward.
  return rows.map((r) => (r.shape === 'pulse' ? { ...r, attack: Math.min(r.attack, 140) } : r));
}
export function compileDraft(
  rows: Suggestion[],
  hints: Hint[],
  surface: Surface,
  available: Zone[],
): Routing {
  const graph: Graph = { nodes: [], outputs: [] };
  // Pack compound inputs from the top so a mix on route 3 is immediately visible.
  let wired = 0;
  const list = rows.map(({ secondary, ...spec }, i) => {
    if (!available.includes(spec.zone)) throw Error('Unavailable group.');
    const l = route(spec.source, spec.target, { ...spec, channel: hints[i].channel });
    if (l.target === 'composition' && hints[i].patterns) [l.patternA, l.patternB] = hints[i].patterns!;
    if (secondary === 'none') graph.outputs.push(null);
    else {
      const y = 20 + wired++ * 232;
      const input = (source: Source, suffix: string, offset: number) => {
        const id = 'm' + i + suffix;
        graph.nodes.push({
          ...makeNode('input', id, 24, y + offset),
          source,
          channel: l.channel,
          number: l.number,
        });
        return id;
      };
      const id = 'product' + i;
      graph.nodes.push({
        ...makeNode('multiply', id, 250, Math.min(y + 164, Math.max(y + 58, 24 + i * 116))),
        a: input(l.source, 'a', 0),
        b: input(secondary, 'b', 118),
      });
      graph.outputs.push(id);
    }
    return l;
  });
  const lanes = decode(encode(surface, list), surface);
  return { lanes, graph: graph.nodes.length ? validateGraph(graph, lanes.length) : undefined };
}
/** Preserve existing wiring and avoid name collisions when adding a second design. */
export function appendDesign(current: Routing, added: Routing): Routing {
  const lanes = [...current.lanes, ...added.lanes];
  if (lanes.length > limit)
    throw Error('This would exceed eight routes. Remove mappings or replace the current design.');
  if (!current.graph && !added.graph) return { lanes };
  const nodes = [...(current.graph?.nodes ?? [])];
  const outputs = [...(current.graph?.outputs ?? current.lanes.map(() => null))];
  const incoming = added.graph?.nodes ?? [];
  if (nodes.length + incoming.length > graphBounds.nodes) throw Error('This would exceed 32 nodes.');
  const ids = new Map<string, string>();
  let next = 1;
  for (const n of incoming) {
    while (nodes.some((old) => old.id === 'add' + next)) next++;
    ids.set(n.id, 'add' + next++);
  }
  for (const node of incoming) {
    const n = { ...node, id: ids.get(node.id)! };
    if (n.a) n.a = ids.get(n.a)!;
    if (n.b) n.b = ids.get(n.b)!;
    // Find room for the new cards without rearranging the operator's graph.
    const overlaps = () => nodes.some((old) => Math.abs(n.x - old.x) < 176 && Math.abs(n.y - old.y) < 100);
    if (overlaps()) {
      for (let i = 0; i <= graphBounds.nodes; i++) {
        n.x = 24 + 204 * Math.floor(i / 18);
        n.y = 20 + 116 * (i % 18);
        if (!overlaps()) break;
      }
    }
    nodes.push(n);
  }
  for (const id of added.graph?.outputs ?? added.lanes.map(() => null))
    outputs.push(id ? ids.get(id)! : null);
  return { lanes, graph: validateGraph({ nodes, outputs }, lanes.length) };
}

export function planBody(hints: Hint[], surface: Surface, zones: Zone[]) {
  return {
    task: 'signals',
    surface,
    zones,
    directions: hints.map(({ phrase, locked }) => ({ phrase, locked })),
  };
}
