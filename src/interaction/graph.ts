import { clamp01 } from '../engine/math';
import { sources, limit, type Lane, type Source } from './routes';

export const kinds = {
  input: 'Input',
  constant: 'Constant',
  add: 'Add',
  multiply: 'Multiply',
  max: 'Maximum',
  mix: 'Crossfade',
  invert: 'Invert',
  gate: 'Gate',
  envelope: 'Envelope',
};
export type GraphKind = keyof typeof kinds;
export type GraphNode = {
  id: string;
  kind: GraphKind;
  x: number;
  y: number;
  a?: string;
  b?: string;
  source?: Source;
  channel?: number;
  number?: number;
  value?: number;
  attack?: number;
  release?: number;
};
export type Graph = { nodes: GraphNode[]; outputs: (string | null)[] };
export const graphBounds = { nodes: 32, x: 4096, y: 2400 };
export function sockets(kind: GraphKind): readonly ('a' | 'b')[] {
  if (kind === 'input' || kind === 'constant') return [];
  if (kind === 'invert' || kind === 'gate' || kind === 'envelope') return ['a'];
  return ['a', 'b'];
}

export function makeNode(kind: GraphKind, id: string, x: number, y: number): GraphNode {
  const base = { kind, id, x, y };
  switch (kind) {
    case 'input':
      return { ...base, source: 'bass', channel: 1, number: 60 };
    case 'constant':
    case 'mix':
    case 'gate':
      return { ...base, value: 50 };
    case 'envelope':
      return { ...base, attack: 70, release: 480 };
    default:
      return base;
  }
}

export function graphPreset(lanes: Lane[]): Graph {
  const nodes = lanes.map(({ source, channel, number }, i) => ({
    ...makeNode('input', 'n' + (i + 1), 28, 24 + i * 116),
    source,
    channel,
    number,
  }));
  return { nodes, outputs: nodes.map((n) => n.id) };
}

function record(v: unknown): v is Record<string, unknown> {
  return (
    !!v &&
    typeof v === 'object' &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
  );
}
const int = (v: unknown, max: number, min = 0) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-z][a-z0-9_-]{0,23}$/i.test(v);
function ordered(nodes: GraphNode[]) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  if (byId.size !== nodes.length) throw Error('Each node needs a unique ID.');
  const open = new Set<string>(),
    done = new Set<string>(),
    ordered: GraphNode[] = [];
  function visit(key: string) {
    if (done.has(key)) return;
    if (open.has(key)) throw Error('That connection would create a loop. Choose a different input.');
    const n = byId.get(key);
    if (!n) throw Error('A wire has no source node.');
    open.add(key);
    if (n.a) visit(n.a);
    if (n.b) visit(n.b);
    open.delete(key);
    done.add(key);
    ordered.push(n);
  }
  for (const n of nodes) visit(n.id);
  return ordered;
}

/** Only plain data and named, bounded operations. Partial wiring is a valid silent draft. */
export function validateGraph(data: unknown, count: number): Graph {
  if (
    !int(count, limit, 1) ||
    !record(data) ||
    Object.keys(data).some((k) => k !== 'outputs' && k !== 'nodes') ||
    !Array.isArray(data.nodes) ||
    data.nodes.length > graphBounds.nodes ||
    !Array.isArray(data.outputs) ||
    data.outputs.length !== count
  )
    throw Error('Choose up to 32 nodes and one output per route.');
  const nodes = Array.from(data.nodes, (raw: unknown, i): GraphNode => {
    const fail = () => Error('Check the settings on node ' + (i + 1) + '.');
    if (
      !record(raw) ||
      !id(raw.id) ||
      typeof raw.kind !== 'string' ||
      !Object.hasOwn(kinds, raw.kind) ||
      !int(raw.x, graphBounds.x) ||
      !int(raw.y, graphBounds.y)
    )
      throw fail();
    const kind = raw.kind as GraphKind;
    const base = makeNode(kind, raw.id, raw.x as number, raw.y as number);
    const allowed = new Set([...Object.keys(base), ...sockets(kind)]);
    if (
      Object.keys(raw).some((k) => !allowed.has(k)) ||
      sockets(kind).some((key) => Object.hasOwn(raw, key) && !id(raw[key])) ||
      (kind === 'input' &&
        (typeof raw.source !== 'string' ||
          !Object.hasOwn(sources, raw.source) ||
          !int(raw.channel, 16, 1) ||
          !int(raw.number, 127))) ||
      (kind === 'envelope' && (!int(raw.attack, 3000) || !int(raw.release, 5000))) ||
      (base.value !== undefined && !int(raw.value, 100, kind === 'gate' ? 1 : 0))
    )
      throw fail();
    return { ...base, ...raw };
  });
  ordered(nodes);
  const outputs = Array.from(data.outputs, (v: unknown) => {
    if (v === null) return null;
    if (!id(v) || !nodes.some((n) => n.id === v)) throw Error('A route is connected to a missing node.');
    return v;
  });
  return { nodes, outputs };
}

type Read = (source: Source, channel: number, number: number) => number | undefined;
export class GraphEngine {
  private nodes: GraphNode[];
  private outputs: (string | null)[];
  private at?: number;
  private samples = new Map<string, number | undefined>();
  readonly values: ReadonlyMap<string, number | undefined> = this.samples;
  constructor(graph: Graph) {
    const safe = validateGraph(graph, graph.outputs.length);
    this.nodes = ordered(safe.nodes);
    this.outputs = safe.outputs;
  }
  reset() {
    this.samples.clear();
    this.at = undefined;
  }
  input(index: number, direct?: number): number | undefined {
    const id = this.outputs[index];
    return id ? this.samples.get(id) : direct;
  }
  step(now: number, read: Read) {
    if (!Number.isFinite(now)) return this.reset();
    if (this.at !== undefined && now < this.at) this.reset();
    const dt = this.at === undefined ? 16 : now - this.at;
    this.at = now;
    for (const n of this.nodes) {
      const a = n.a ? this.samples.get(n.a) : undefined;
      const b = n.b ? this.samples.get(n.b) : undefined;
      let value: number | undefined;
      switch (n.kind) {
        case 'input': {
          const raw = read(n.source!, n.channel!, n.number!);
          if (Number.isFinite(raw) && !(n.source === 'note' && raw! <= 0)) value = clamp01(raw!);
          break;
        }
        case 'constant':
          value = n.value! / 100;
          break;
        case 'invert':
          if (a !== undefined) value = 1 - a;
          break;
        case 'gate':
          if (a !== undefined) value = Number(a >= n.value! / 100);
          break;
        case 'envelope': {
          const old = this.samples.get(n.id);
          if (old === undefined && a === undefined) break;
          const target = a ?? 0,
            start = old ?? 0;
          const ms = target > start ? n.attack! : n.release!;
          const next = ms ? target + (start - target) * Math.exp((-3 * dt) / ms) : target;
          value = Math.abs(next - target) < 0.0005 ? a : next;
          break;
        }
        default:
          if (!n.a || !n.b) break;
          if (n.kind === 'add' || n.kind === 'max') {
            if (a !== undefined || b !== undefined)
              value = n.kind === 'add' ? Math.min(1, (a ?? 0) + (b ?? 0)) : Math.max(a ?? 0, b ?? 0);
          } else if (a !== undefined && b !== undefined)
            value = n.kind === 'multiply' ? a * b : clamp01(a + ((b - a) * n.value!) / 100);
      }
      this.samples.set(n.id, value);
    }
  }
}
