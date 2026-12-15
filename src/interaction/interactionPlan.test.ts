import { expect, it } from 'vitest';
import {
  directions,
  compileDraft,
  readDraft,
  reviseDesign,
  missingInputs,
  rehearsalSources,
  planBody,
  type Revision,
} from './interactionPlan';
import { route, type Zone } from './routes';
import { GraphEngine, makeNode } from './graph';
const groups: Zone[] = ['all', 'wings', 'truss'];
function revise(brief: string, base: Revision) {
  const h = directions(brief, 'stage', groups, base);
  return reviseDesign(
    base,
    compileDraft(
      h.map((x) => x.fallback),
      h,
      'stage',
      groups,
    ),
    h,
  );
}
const current = {
  lanes: [
    route('x', 'pan', { curve: 'slow', zone: 'wings', on: false }),
    route('kick', 'gain', {
      shape: 'pulse',
      hold: 330,
      threshold: 48,
      attack: 30,
      release: 110,
      zone: 'truss',
    }),
  ],
  graph: {
    nodes: [
      makeNode('constant', 'one', 20, 15),
      { ...makeNode('input', 'two', 20, 115), source: 'osc' as const },
      { ...makeNode('multiply', 'three', 220, 65), a: 'one', b: 'two' },
      makeNode('input', 'draft', 220, 235),
    ],
    outputs: ['one', 'three'],
  },
};
const base = { current, locked: new Set([0]) };
it('keeps separate lines separate even for shorthand input names', () => {
  const hints = directions('Bass\nKick', 'stage', groups);
  expect(hints.map((h) => h.fallback.source)).toEqual(['bass', 'kick']);
});
it('revises only the chosen route and preserves wiring and prior settings', () => {
  const before = structuredClone(current);
  const result = revise('Route 2, slower with a 1.2 second release', base);
  expect(result.graph).toEqual(before.graph);
  expect(result.lanes[1]).toMatchObject({ release: 1200, shape: 'pulse', threshold: 48, hold: 330 });
  expect(result.lanes[0]).toEqual(before.lanes[0]);
  expect(current).toEqual(before);
  expect(() => revise('Route 1, open the iris', base)).toThrow('locked');
  expect(() => revise('Touch X pans the wings', base)).toThrow('locked');
  expect(() => revise('Route 2 faster; Route 2 slower', base)).toThrow('one direction');
});
it('retains shared graph roots and drafts, reclaims unused nodes and rewrites new references', () => {
  const result = revise('Route 2 use bass and hand height for intensity from 30 to 80%', base);
  expect(result.graph?.outputs[0]).toBe('one');
  expect(result.graph?.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(['one', 'draft']));
  expect(result.graph?.nodes.some((n) => n.id === 'two' || n.id === 'three')).toBe(false);
  const engine = new GraphEngine(result.graph!);
  engine.step(50, (s) => (s === 'bass' ? 0.8 : 0.5));
  expect(engine.input(1)).toBeCloseTo(0.4);
  expect(result.lanes[1]).toMatchObject({ low: 30, high: 80, zone: 'truss' });
});
it('rehearses separate MIDI channels and numbers, deduplicates music and leaves the touch pad live', () => {
  const draft = {
    lanes: [
      route('x', 'hue'),
      route('cc', 'pan', { channel: 2, number: 9 }),
      route('cc', 'tilt', { channel: 1, number: 9 }),
      route('note', 'zoom', { channel: 2, number: 9 }),
      route('bass', 'gain'),
      route('bass', 'iris'),
      route('osc', 'frost', { on: false }),
    ],
  };
  expect([...rehearsalSources(draft).keys()]).toEqual(['cc-2-9', 'cc-1-9', 'note-2-9', 'bass']);
  expect([...rehearsalSources(current).keys()]).toEqual(['osc']);
});
it('recognizes sensor dependencies only for enabled and connected routes', () => {
  expect(missingInputs(current, () => false)).toEqual(['osc']);
  expect(missingInputs(current, (s) => s === 'osc')).toEqual([]);
  expect(
    missingInputs(revise('Route 2 use MIDI CC 9 on channel 2 for intensity', base), () => false),
  ).toEqual(['cc']);
});
it('preserves explicit timings without sending new keys to the AI provider', () => {
  const h = directions(
    'Kick pulses intensity at threshold 43%, hold 280ms, cooldown 1.2s, 50 ms attack, release 0.8 seconds',
    'stage',
    groups,
  );
  expect(h).toHaveLength(1);
  const body = planBody(h, 'stage', groups);
  expect(body.directions[0].locked).not.toHaveProperty('attack');
  const rows = readDraft({ mappings: [{ ...h[0].fallback, attack: 125, release: 50 }] }, h, 'stage', groups);
  const lane = compileDraft(rows, h, 'stage', groups).lanes[0];
  expect(lane).toMatchObject({
    shape: 'pulse',
    source: 'kick',
    threshold: 43,
    hold: 280,
    cooldown: 1200,
    attack: 50,
    release: 800,
  });
  expect(() => directions('Bass, 7 second release', 'stage', groups)).toThrow('5000');
});
it('handles named patterns and inverse ranges, retains group scope and defaults', () => {
  const h = directions('Swipe side to side to blend Prism into Gold dust', 'wall', ['all']);
  expect(h[0].patterns).toEqual([11, 2]);
  expect(h[0].fallback.target).toBe('composition');
  expect(directions('OSC gates intensity above 20%, reset at 9%', 'stage', groups)[0].timing).toMatchObject({
    threshold: 20,
    reset: 9,
  });
  const change = revise('Reverse overhead intensity', base);
  expect(change.lanes[1]).toMatchObject({ low: 100, high: 18, zone: 'truss', attack: 30, release: 110 });
  expect(change.graph).toEqual(current.graph);
});
it('allows a full stack to be revised and blocks overflow, ambiguous edits and nonexistent slots', () => {
  const full = {
    current: { lanes: Array.from({ length: 8 }, () => route('x', 'pan')) },
    locked: new Set<number>(),
  };
  expect(revise('Route 7 reverse', full).lanes).toHaveLength(8);
  expect(() => revise('Kick triggers a one shot intensity pulse', full)).toThrow('eight');
  expect(() => revise('Reverse pan', full)).toThrow('route number');
  expect(() => revise('Route 9 faster', full)).toThrow('current design');
});
