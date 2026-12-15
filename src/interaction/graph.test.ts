import { expect, it } from 'vitest';
import {
  GraphEngine,
  graphBounds,
  graphPreset,
  makeNode,
  validateGraph,
  type Graph,
  type GraphKind,
} from './graph';
import { Envelope, mapped, route, sources, type Source } from './routes';

const node = (kind: GraphKind, id: string = kind) => makeNode(kind, id, 20, 20);
const source = (s: Source) => ({ ...node('input', s), source: s });
it('copies all source settings into a valid disconnected JSON document and respects direct fallback', () => {
  const all = Object.keys(sources) as Source[];
  for (const batch of [all.slice(0, 8), all.slice(8)]) {
    const lanes = batch.map((s) => route(s, 'gain', { channel: 16, number: 99 }));
    const graph = graphPreset(lanes);
    const decoded = validateGraph(JSON.parse(JSON.stringify(graph)), batch.length);
    expect(decoded).toEqual(graph);
    const engine = new GraphEngine(decoded);
    decoded.nodes[0].source = 'osc';
    decoded.outputs[0] = null;
    const calls: unknown[] = [];
    engine.step(100, (s, ch, n) => {
      calls.push([s, ch, n]);
      return 0.25;
    });
    expect(calls).toEqual(batch.map((s) => [s, 16, 99]));
    expect(engine.input(0, 0.9)).toEqual(0.25);
    expect(new GraphEngine(decoded).input(0, 0.9)).toEqual(0.9);
    expect(new GraphEngine(graph).input(0, 0.9)).toBeUndefined();
  }
});
it('evaluates a branched graph in dependency order and samples each node only once', () => {
  const both = { a: 'x', b: 'y' };
  const engine = new GraphEngine({
    nodes: [
      { ...node('gate'), a: 'mix', value: 65 },
      { ...node('invert'), a: 'multiply' },
      { ...node('add'), ...both },
      { ...node('multiply'), ...both },
      { ...node('mix'), ...both, value: 25 },
      { ...node('max'), ...both },
      source('x'),
      source('y'),
    ],
    outputs: ['gate', 'mix', 'max', 'add', 'multiply', 'invert', 'x', 'x'],
  });
  let read = 0;
  engine.step(0, (s) => {
    read++;
    return s === 'x' ? 0.8 : 0.2;
  });
  expect(read).toBe(2);
  expect(engine.input(0)).toBe(1);
  expect(engine.input(1)).toBeCloseTo(0.65);
  expect(engine.input(2)).toBe(0.8);
  expect(engine.input(3)).toBe(1);
  expect(engine.input(4)).toBeCloseTo(0.16);
  expect(engine.input(5)).toBeCloseTo(0.84);
  expect(engine.input(6)).toBe(engine.input(7));
  engine.step(10, (s) => (s === 'x' ? 1 : 0.9));
  expect(engine.input(3)).toBe(1);
  engine.step(20, (s) => (s === 'x' ? undefined : 0.1));
  expect(engine.input(0)).toBeUndefined();
  expect(engine.input(1)).toBeUndefined();
  expect(engine.input(2)).toBe(0.1);
  expect(engine.input(3)).toBe(0.1);
  expect(engine.input(4)).toBeUndefined();
  expect(engine.input(5)).toBeUndefined();
});
it('silences drafts and disconnected inputs, retaining valid zeros except for note-off', () => {
  const graph: Graph = {
    nodes: [
      source('note'),
      source('cc'),
      source('osc'),
      { ...node('max'), a: 'cc' },
      node('invert'),
      node('gate'),
      node('constant'),
    ],
    outputs: ['note', 'cc', 'osc', 'max', 'invert', 'gate', 'constant'],
  };
  const e = new GraphEngine(graph);
  e.step(10, (s) => (s === 'osc' ? NaN : 0));
  expect(graph.outputs.map((_, i) => e.input(i, 1))).toEqual([
    undefined,
    0,
    undefined,
    undefined,
    undefined,
    undefined,
    0.5,
  ]);
  e.step(20, (s) => (s === 'cc' ? -10 : s === 'note' ? 9 : Infinity));
  expect([e.input(0), e.input(1), e.input(2)]).toEqual([1, 0, undefined]);
  e.step(30, () => undefined);
  expect([e.input(0), e.input(1), e.input(2)]).toEqual([undefined, undefined, undefined]);
});
it('smooths in real milliseconds, lets the underlying look return after a release and resets across seeks', () => {
  const e = new GraphEngine({
    nodes: [
      source('kick'),
      { ...node('envelope'), a: 'kick', attack: 100, release: 500 },
      { ...node('envelope', 'instant'), a: 'kick', attack: 0, release: 0 },
    ],
    outputs: ['envelope', 'instant'],
  });
  e.step(10, () => undefined);
  expect(e.input(0)).toBeUndefined();
  e.step(110, () => 1);
  expect(e.input(0)).toBeCloseTo(1 - Math.exp(-3));
  expect(e.input(1)).toBe(1);
  e.step(610, () => undefined);
  expect(e.input(0)).toBeCloseTo((1 - Math.exp(-3)) * Math.exp(-3));
  expect(e.input(1)).toBeUndefined();
  e.step(3100, () => undefined);
  expect(e.input(0)).toBeUndefined();
  e.step(4000, () => 1);
  expect(e.input(0)).toBe(1);
  e.step(999, () => undefined);
  expect(e.input(0)).toBeUndefined();
  e.step(1200, () => 1);
  e.reset();
  expect(e.values.size).toBe(0);
  e.step(1400, () => 1);
  e.step(NaN, () => 1);
  expect(e.input(0)).toBeUndefined();
});
it('feeds existing zone and wall mapping without treating a wired gate zero as direct MIDI note-off', () => {
  const e = new GraphEngine({
    nodes: [source('kick'), { ...node('gate'), a: 'kick' }],
    outputs: ['gate', 'kick', null],
  });
  const lanes = [
    route('note', 'gain', { zone: 'truss', low: 0, attack: 0 }),
    route('bass', 'composition', { attack: 0 }),
    route('note', 'gain', { low: 0, attack: 0 }),
  ];
  e.step(0, () => 0.49);
  const set = lanes.map((lane, i) => ({
    lane,
    reading: new Envelope().step(lane, 0, e.input(i, 0), i === 2),
  }));
  expect(mapped(set, 'truss', 'gain', 1)).toBe(0);
  expect(mapped(set, 'wings', 'gain', 1)).toBe(1);
  expect(mapped(set, 'all', 'composition', 0)).toBe(49);
});
it('rejects loops including orphan branches, missing wires, duplicate names and oversized payloads', () => {
  const a = source('x'),
    b = { ...node('invert'), a: 'x' };
  const bad: unknown[] = [
    { nodes: [a, a], outputs: [null] },
    { nodes: [b], outputs: [null] },
    { nodes: [a], outputs: ['missing'] },
    { nodes: [a, { ...b, a: b.id }], outputs: ['x'] },
    { nodes: [a, { ...b, a: 'max' }, { ...node('max'), a: 'x', b: b.id }], outputs: ['x'] },
    { nodes: [a], outputs: [null], script: 'anything' },
    { nodes: [a], outputs: [] },
    { nodes: new Array(1), outputs: [null] },
    { nodes: [a], outputs: new Array(1) },
    {
      nodes: Array.from({ length: graphBounds.nodes + 1 }, (_, i) => node('constant', 'n' + i)),
      outputs: [null],
    },
  ];
  for (const payload of bad) expect(() => validateGraph(payload, 1)).toThrow();
  const draft = { nodes: [], outputs: [null] };
  expect(validateGraph(draft, 1)).toEqual(draft);
  expect(() => validateGraph({ nodes: [], outputs: Array(9).fill(null) }, 9)).toThrow();
  expect(() => validateGraph({ nodes: [], outputs: [] }, 0)).toThrow();
});
it('admits named operations only, with bounded coordinates, controls and compatible sockets', () => {
  const input = source('x');
  for (const n of [
    ...[
      { source: 'constructor' },
      { source: 'script' },
      { kind: 'constructor' },
      { id: 'a"b' },
      { a: 'x' },
      { value: 4 },
      { x: -1 },
      { y: graphBounds.y + 1 },
      { x: Infinity },
      { number: 128 },
      { channel: 0 },
      { channel: 1.5 },
      { channel: undefined },
      { armed: true },
    ].map((bad) => ({ ...input, ...bad })),
    { ...node('envelope'), release: 5001 },
    { ...node('envelope'), attack: 3001 },
    { ...node('invert'), b: 'x' },
    { ...node('invert'), a: '' },
    { ...node('gate'), value: 0 },
    { ...node('constant'), value: -1 },
    { ...node('mix'), value: 101 },
  ])
    expect(() => validateGraph({ nodes: [n], outputs: [null] }, 1)).toThrow();
});
