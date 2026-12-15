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
export type Revision = { current: Routing; locked: Set<number> };
export type Hint = {
  phrase: string;
  locked: Partial<Suggestion>;
  fallback: Suggestion;
  patterns?: [number, number];
  channel: number;
  recognized: boolean;
  existing?: number;
  keepWiring?: boolean;
  timing?: Partial<Pick<Lane, 'hold' | 'threshold' | 'reset' | 'cooldown'>>;
  fixedTimes?: Partial<Pick<Lane, 'attack' | 'release'>>;
};
const triggers: [Source, RegExp][] = [
  ['cc', /\bcc\s*#?\d*|midi controller/],
  ['note', /\b(?:midi )?note\b/],
  ['osc', /\bosc\b|sensor|claps?|applause|crowd|audience|cheer|spectator|dancer|tracking/],
  ['kick', /\bkicks?\b|drum|downbeat|heartbeat|\bbeats?\b/],
  ['bass', /bass|low[ -]end|subwoofer|\blows\b/],
  ['melody', /melod|midrange|mids?\b|vocal|synth|guitar|piano/],
  ['y', /\by\b|vertica|height|up and down|raising|rais(e|ing) (my |your )?hand/],
  ['x', /\bx\b|horizontal|left to right|side to side|swipe/],
  ['down', /\btap\b|\bpress\b|touch gate|\bhold(?:ing)? (?:the )?(?:pad|touch|finger)/],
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
  ['gain', /intensity|bright|dim|gain|lights? up|level|power|fade(?! in| out)/],
];
const groups: [Zone, RegExp][] = [
  ['wings', /\bwings?\b|\bsides?\b|tower/],
  ['truss', /overhead|truss|above the stage/],
  ['rim', /\brim\b|backline|rear/],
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
function timeIn(text: string, key: string, max: number, min = 0) {
  const match =
    text.match(
      new RegExp(
        '\\b(?:' +
          key +
          ')\\b(?:\\s*(?:of|over|in|for|=|:))?\\s*(\\d+(?:\\.\\d+)?)\\s*(ms|milliseconds?|s|secs?|seconds?)\\b',
      ),
    ) ??
    text.match(new RegExp('(\\d+(?:\\.\\d+)?)\\s*(ms|milliseconds?|s|secs?|seconds?)\\s+(?:' + key + ')\\b'));
  if (!match) return undefined;
  const ms = Math.round(Number(match[1]) * (match[2].startsWith('s') ? 1000 : 1));
  if (ms < min || ms > max) throw Error('Use ' + min + ' to ' + max + ' ms for ' + key.split('|')[0] + '.');
  return ms;
}
export function directions(brief: string, surface: Surface, available: Zone[], revision?: Revision): Hint[] {
  const parts = brief
    .toLowerCase()
    .replace(/\b(route\s*#?\s*\d+),[ \t]*/g, '$1 ')
    .split(/[;!?\n]+|\.(?!\d)/)
    .map((x) => x.trim())
    .filter(Boolean);
  const split: string[] = [];
  for (const line of parts) {
    const pieces = line.split(
      /(?:,\s*|\s+and\s+)(?=(?:then\s+)?(?:let |use |make )?(?:the )?(?:route|bass|kick|claps?|audience|crowd|midi|osc|touch|hand|melody|cc)\b)/,
    );
    const start = split.length;
    for (const part of pieces) {
      const last = split.at(-1);
      const lead = last?.replace(/^route\s*#?\s*\d+\s*/, '').trim() ?? '';
      if (
        last &&
        split.length > start &&
        !/^route\b/.test(part) &&
        (!lead ||
          (!results.some(([, rx]) => rx.test(lead)) &&
            /^(?:(?:let|use|make|the)\s+)*(?:kick|bass|touch [xy]|hand height|melody|audience|crowd|osc|claps?)$/.test(
              lead,
            )))
      )
        split[split.length - 1] += ' and ' + part;
      else split.push(part);
    }
  }
  if (!split.length || split.length > limit || brief.length > 800)
    throw Error('Give one to eight directions, one per line.');
  const used = new Set<number>();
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
    const indexes = looks
      .map((name, i) => ({ i, at: phrase.indexOf(name.toLowerCase()) }))
      .filter((x) => x.at >= 0)
      .sort((a, b) => a.at - b.at);
    if (indexes.length > 2) throw Error('Choose two wall patterns per direction.');
    const intent = wall && indexes.length ? 'composition' : results.find(([, rx]) => rx.test(phrase))?.[0];
    const group = wall ? 'all' : groups.find(([, rx]) => rx.test(phrase.replace('side to side', '')))?.[0];
    const slot = phrase.match(/\broute\s*#?\s*(\d+)\b/);
    if (slot && !revision) throw Error('Select Revise existing to edit a numbered route.');
    let existing: number | undefined;
    if (revision) {
      const { current, locked } = revision;
      if (slot) existing = Number(slot[1]) - 1;
      else {
        const candidates = current.lanes
          .map((l, i) => ({ l, i }))
          .filter(
            ({ l, i }) =>
              !used.has(i) &&
              (!group || l.zone === group) &&
              (intent ? intent === l.target : found.length ? l.source === found[0] : !!group),
          );
        const same = candidates.filter(({ l }) => l.source === found[0]);
        const possible = same.length ? same : candidates;
        if (possible.length > 1) throw Error('Name a route number to choose between matching controls.');
        existing = possible[0]?.i;
      }
      if (existing !== undefined) {
        if (!current.lanes[existing]) throw Error('Choose a route number in the current design.');
        if (locked.has(existing))
          throw Error('Route ' + (existing + 1) + ' is locked. Unlock it or choose another route.');
        if (used.has(existing)) throw Error('Use one direction per revised route.');
        used.add(existing);
      } else if (!found.length && !intent) throw Error('Name a route to change, such as “Route 2, slower”.');
    }
    const prior = existing === undefined ? undefined : revision!.current.lanes[existing];
    const source = found[0] ?? prior?.source ?? 'bass',
      secondary = found[1] ?? 'none';
    if (intent && !targetsFor(surface).includes(intent))
      throw Error('This direction needs the ' + (wall ? 'stage' : 'wall') + ' workspace.');
    const target =
      intent ??
      prior?.target ??
      (source === 'x' || source === 'melody' ? 'hue' : source === 'bass' && wall ? 'detail' : 'gain');
    const zone = group ?? prior?.zone ?? 'all';
    if (!available.includes(zone))
      throw Error('This stage does not have the requested group. Try all groups.');
    const shot = /pulse|\bhits?\b|burst|one[ -]shot|punch/.test(phrase);
    const gated = /gate|threshold|only when|above\s*\d+%/.test(phrase);
    const shape = shot
      ? 'pulse'
      : gated
        ? 'gate'
        : /follow|continuous/.test(phrase)
          ? 'follow'
          : (prior?.shape ?? 'follow');
    const pulse = shape === 'pulse';
    const movement = ['pan', 'tilt'].includes(target),
      hue = target === 'hue';
    const controls = phrase.replace(
      /\b(?:note|cc|ch|channel|route)\s*#?\s*\d+|\b(?:threshold|above|reset|rearm|below|gate)\s*(?:at\s*)?\d+\s*%?/g,
      '',
    );
    const range = controls.match(
      /(-?\d+)\s*(?:[%°]|percent|degrees)?\s*(?:to|through|and|–|-|→)\s*(-?\d+)(?![\d.]|\s*(?:ms|seconds?)\b)/,
    );
    const end = controls.match(/(?:to|up to|at)\s*(-?\d+)\s*(?:[%°]|percent|degrees)/);
    const lo = hue ? -180 : 0,
      hi = hue ? 180 : 100;
    const sameControl = prior?.target === target;
    let low = explicitNumber(
      range?.[1],
      lo,
      hi,
      sameControl ? prior.low : hue ? -25 : movement ? 41 : target === 'gain' ? 38 : 0,
    );
    let high = explicitNumber(
      range?.[2] ?? end?.[1],
      lo,
      hi,
      sameControl ? prior.high : hue ? 110 : movement ? 59 : 100,
    );
    if (!range && !end && /reverse|inver|dim as|decreas/.test(phrase)) [low, high] = [high, low];
    const smooth = /slow|smooth|gentle|soft|gradual|float/.test(phrase);
    const fast = /fast|snapp|quick|instant|tight/.test(phrase);
    const fixedTimes: Hint['fixedTimes'] = {};
    const attack = timeIn(phrase, 'attack|fade in|rise', 3000),
      release = timeIn(phrase, 'release|fade out|decay', 5000);
    if (attack !== undefined) fixedTimes.attack = attack;
    if (release !== undefined) fixedTimes.release = release;
    const timing: Hint['timing'] = prior
      ? { threshold: prior.threshold, reset: prior.reset, hold: prior.hold, cooldown: prior.cooldown }
      : {};
    const hold = timeIn(phrase, 'hold|sustain', 3000, 10),
      cooldown = timeIn(phrase, 'cooldown|retrigger', 5000);
    if (hold !== undefined) timing.hold = hold;
    if (cooldown !== undefined) timing.cooldown = cooldown;
    const threshold = phrase.match(/(?:gate|threshold|above)\s*(?:at\s*)?(\d+)\s*%/);
    const reset = phrase.match(/(?:reset|rearm|below)\s*(?:at\s*)?(\d+)\s*%/);
    if (threshold || reset) {
      timing.threshold = explicitNumber(threshold?.[1], 1, 100, prior?.threshold ?? 55);
      timing.reset = explicitNumber(
        reset?.[1],
        0,
        timing.threshold - 1,
        Math.min(prior?.reset ?? 32, timing.threshold - 1),
      );
    }
    const number = explicitNumber(
      phrase.match(/\b(?:note|cc)\s*#?(\d+)/)?.[1],
      0,
      127,
      prior?.source === source ? prior.number : found.includes('note') ? 60 : 1,
    );
    const channel = explicitNumber(phrase.match(/\b(?:channel|ch)\s*(\d+)/)?.[1], 1, 16, prior?.channel ?? 1);
    const fallback: Suggestion = {
      source,
      secondary,
      target,
      zone,
      shape,
      low,
      high,
      number,
      attack:
        attack ??
        (fast
          ? 20
          : smooth
            ? Math.min(pulse ? 140 : 3000, Math.max(320, (prior?.attack ?? 0) * 2))
            : shot
              ? 32
              : (prior?.attack ?? (movement ? 320 : 95))),
      release:
        release ??
        (fast
          ? 140
          : smooth
            ? Math.min(5000, Math.max(960, (prior?.release ?? 0) * 2))
            : shot
              ? 270
              : (prior?.release ?? (movement ? 960 : 460))),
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
    if (prior) {
      // Retain the routing contract unless the direction explicitly changes it.
      Object.assign(locked, { ...fallback });
      delete locked.attack;
      delete locked.release;
    }
    const patterns: [number, number] | undefined = indexes.length
      ? [indexes.length > 1 ? indexes[0].i : -1, indexes.at(-1)!.i]
      : sameControl && target === 'composition'
        ? [prior.patternA!, prior.patternB!]
        : undefined;
    return {
      phrase,
      locked,
      fallback,
      patterns,
      channel,
      recognized: !!found.length || !!prior,
      existing,
      keepWiring: !!prior && !found.length,
      timing,
      fixedTimes,
    };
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
  return rows.map((r, i) => ({
    ...r,
    attack: r.shape === 'pulse' ? Math.min(r.attack, 140, hints[i].timing?.hold ?? 180) : r.attack,
    ...hints[i].fixedTimes,
  }));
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
    if (secondary === spec.source) throw Error('Choose a different modifier or set it to None.');
    const l = route(spec.source, spec.target, { ...spec, channel: hints[i].channel, ...hints[i].timing });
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

function connected(graph: Graph, roots: (string | null)[]) {
  const seen = new Set<string>();
  const visit = (id?: string | null) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    const n = graph.nodes.find((n) => n.id === id);
    visit(n?.a);
    visit(n?.b);
  };
  roots.forEach(visit);
  return seen;
}

/** Replace only named slots. A timing-only edit leaves hand-wired graph inputs alone. */
export function reviseDesign({ current, locked }: Revision, added: Routing, hints: Hint[]): Routing {
  const replaced = new Set<number>();
  const base = current.lanes.map((l, i) => {
    const candidates = hints.filter((h) => h.existing === i);
    if (!candidates.length) return i;
    if (locked.has(i) || candidates.length > 1)
      throw Error('Check the locked or repeated route ' + (i + 1) + '.');
    replaced.add(i);
    return -1;
  });
  const keep =
    current.graph?.outputs.map((id, i) =>
      replaced.has(i) && !hints.find((h) => h.existing === i)?.keepWiring ? null : id,
    ) ?? [];
  let graph: Graph | undefined;
  if (current.graph) {
    // Keep shared branches and the operator's unfinished, unattached nodes.
    const old = connected(current.graph, current.graph.outputs);
    const live = connected(current.graph, [
      ...keep,
      ...current.graph.nodes.filter((n) => !old.has(n.id)).map((n) => n.id),
    ]);
    graph = { nodes: current.graph.nodes.filter((n) => live.has(n.id)), outputs: keep };
  }
  const retain = base.filter((i) => i >= 0);
  const merged = appendDesign(
    {
      lanes: retain.map((i) => current.lanes[i]),
      graph: graph && { ...graph, outputs: retain.map((i) => keep[i]) },
    },
    added,
  );
  const lanes = [...current.lanes];
  const outputs = current.lanes.map((_, i) => keep[i] ?? null);
  added.lanes.forEach((lane, i) => {
    const h = hints[i],
      slot = h.existing;
    const feed = merged.graph?.outputs[retain.length + i] ?? null;
    if (slot === undefined) {
      lanes.push(lane);
      outputs.push(feed);
    } else {
      const prior = current.lanes[slot];
      if (!prior) throw Error('The current routes changed. Draft again.');
      lanes[slot] = {
        ...prior,
        ...lane,
        on: prior.on,
        inLow: prior.inLow,
        inHigh: prior.inHigh,
        curve: prior.curve,
        threshold: prior.threshold,
        reset: prior.reset,
        hold: prior.hold,
        cooldown: prior.cooldown,
        ...h.timing,
      };
      if (lane.target !== 'composition') {
        delete lanes[slot].patternA;
        delete lanes[slot].patternB;
      }
      if (!h.keepWiring) outputs[slot] = feed;
    }
  });
  const result = merged.graph
    ? validateGraph({ nodes: merged.graph.nodes, outputs }, lanes.length)
    : undefined;
  return { lanes, graph: result?.nodes.length ? result : undefined };
}

// Only inputs reachable from an enabled destination belong in the monitor.
function connectedInputs(draft: Routing) {
  const bindings = new Map<string, { source: Source; channel: number; number: number }>();
  const include = (source: Source, channel: number, number: number) =>
    bindings.set(bindingKey(source, channel, number), { source, channel, number });
  const roots: (string | null)[] = [];
  draft.lanes.forEach((lane, i) => {
    if (!lane.on) return;
    const root = draft.graph?.outputs[i];
    if (root) roots.push(root);
    else include(lane.source, lane.channel, lane.number);
  });
  if (draft.graph) {
    const live = connected(draft.graph, roots);
    for (const n of draft.graph.nodes)
      if (live.has(n.id) && n.kind === 'input') include(n.source!, n.channel!, n.number!);
  }
  return bindings;
}
export function rehearsalSources(draft: Routing) {
  const inputs = connectedInputs(draft);
  for (const pad of ['x', 'y', 'down']) inputs.delete(pad);
  return inputs;
}
export function bindingKey(source: Source, channel: number, number: number) {
  return source === 'note' || source === 'cc' ? source + '-' + channel + '-' + number : source;
}

export function missingInputs(draft: Routing, available: (source: Source) => boolean): Source[] {
  const sources = new Set(Array.from(connectedInputs(draft).values(), (i) => i.source));
  return [...sources].filter((s) => !available(s));
}

export function planBody(hints: Hint[], surface: Surface, zones: Zone[]) {
  return {
    task: 'signals',
    surface,
    zones,
    directions: hints.map(({ phrase, locked }) => ({ phrase, locked })),
  };
}
