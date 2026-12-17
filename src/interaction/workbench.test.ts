import { it, expect } from 'vitest';
import { appendDesign, directions, compileDraft, readDraft, planBody } from './interactionPlan';
import { GraphEngine } from './graph';
import { blankGesture, GestureRecorder, sampleGesture } from './gestures';
import { decodeSession, encodeSession } from './signalSession';
import { morphPreset, checkedMorph, morphValues, capture } from './morph';
import { decode, encode, Envelope, LightPreview, route, wallPreview, type Zone } from './routes';
import { nightfallRecordingShow } from '../studio/nightfallRecording';
import { arrange, looks, wallFrame } from '../walls/score';

const groups: Zone[] = ['all', 'truss', 'wings', 'rim'];
const brief =
  'Bass shifts hue on the side towers from -25 to 90 degrees. Hand height changes overhead zoom from 20 to 65 percent. Audience applause via OSC scales a kick pulse on backline intensity.';
const hints = directions(brief, 'stage', groups);
const rows = hints.map((h) => h.fallback);
const build = () => compileDraft(rows, hints, 'stage', groups);
it('protects explicit controls while leaving room for AI timing and combined inputs', () => {
  const { lanes, graph } = build();
  expect(lanes[0]).toMatchObject({ source: 'bass', target: 'hue', low: -25, high: 90, zone: 'wings' });
  expect(lanes[1]).toMatchObject({ source: 'y', target: 'zoom', low: 20, high: 65, zone: 'truss' });
  expect(lanes[2]).toMatchObject({ source: 'kick', shape: 'pulse', target: 'gain', zone: 'rim' });
  expect(graph!.nodes).toHaveLength(3);
  const engine = new GraphEngine(graph!);
  engine.step(0, (k) => (k === 'osc' ? 0.75 : 0.8));
  expect(engine.input(2)).toBeCloseTo(0.6);
  expect(engine.input(1, 0.25)).toBe(0.25);
  engine.step(20, (k) => (k === 'osc' ? undefined : 0.8));
  expect(engine.input(2, 0.99)).toBeUndefined();
  const plan = planBody(hints, 'stage', groups);
  expect(plan.directions[1].locked).toMatchObject({ low: 20, high: 65, source: 'y' });
  expect(Object.keys(plan)).toEqual(['task', 'surface', 'zones', 'directions']);
  const suggestions = rows.map((r) => ({ ...r, attack: 240 }));
  expect(readDraft({ mappings: suggestions }, hints, 'stage', groups)[2].attack).toBe(140);
  for (const patch of [
    { source: 'x' },
    { high: 55 },
    { target: 'media' },
    { extra: true },
    { attack: 3500 },
    { zone: 'all' },
  ])
    expect(() =>
      readDraft({ mappings: [rows[0], { ...rows[1], ...patch }, rows[2]] }, hints, 'stage', groups),
    ).toThrow();
});
it('appends multiple designs without reusing a graph ID or losing direct inputs', () => {
  const left = build(),
    right = build(),
    merged = appendDesign(left, right);
  expect(merged.lanes).toHaveLength(6);
  expect(merged.graph!.outputs[2]).not.toBe(merged.graph!.outputs[5]);
  expect(merged.graph!.outputs[0]).toBeNull();
  const runtime = new GraphEngine(merged.graph!);
  runtime.step(0, (k) => (k === 'osc' ? 0.8 : 0.5));
  expect(runtime.input(5)).toBe(0.4);
  expect(runtime.input(2)).toBe(0.4);
  expect(() => appendDesign(merged, right)).toThrow('eight routes');
  expect(left.graph!.nodes).toHaveLength(3);
});
it('keeps real MIDI numbers and named pattern pairs and rejects missing groups', () => {
  const list = directions(
    'Touch X blends the Silk and Prism patterns. MIDI CC 11 channel 4 controls media mix from 0 to 100%.',
    'wall',
    ['all'],
  );
  const d = compileDraft(
    list.map((h) => h.fallback),
    list,
    'wall',
    ['all'],
  );
  expect(d.lanes[0]).toMatchObject({ patternA: 6, patternB: 11, target: 'composition' });
  expect(d.lanes[1]).toMatchObject({ source: 'cc', number: 11, channel: 4, target: 'mix' });
  expect(() => directions('Bass opens overhead zoom', 'stage', ['all'])).toThrow();
  expect(() => directions('Kick drives laser', 'stage', groups)).toThrow();
  expect(() => directions('Touch drives pan', 'wall', ['all'])).toThrow();
  expect(() => directions('CC 185 drives pan', 'stage', groups)).toThrow();
});
it('round trips a disconnected performance with the graph, morph and take, including legacy files', () => {
  const p = build();
  const morph = morphPreset('stage', groups, true);
  const take = blankGesture('stage', 180, p.lanes);
  const session = { ...p, morph, take, replay: true };
  const text = encodeSession('stage', session);
  expect(decodeSession(text, 'stage', groups)).toEqual(session);
  expect(decodeSession(encode('stage', p.lanes), 'stage', groups)).toEqual({ lanes: p.lanes });
  expect(() => decodeSession(text, 'wall', ['all'])).toThrow();
  expect(() => decodeSession(text, 'stage', ['all'])).toThrow();
  for (const patch of [
    { token: 'abc' },
    { graph: { nodes: [], outputs: [] } },
    { morph: { ...morph, position: 1.5 } },
    { take: { ...take, duration: 5 } },
    { morph: { ...morph, rows: [route('kick')] } },
  ])
    expect(() => decodeSession(JSON.stringify({ ...JSON.parse(text), ...patch }), 'stage', groups)).toThrow();
});
it('captures a released group and blends by the shortest hue arc, including record and playback', () => {
  const m = morphPreset('stage', groups);
  m.rows = [route('x', 'hue', { low: 170, high: -170, zone: 'truss' })];
  m.enabled = true;
  m.curve = 'linear';
  m.position = 0.5;
  const arc = morphValues(m);
  expect(arc[0].reading.value).toBe(180);
  const original = capture(m, 'high', [
    { lane: route('x', 'gain'), reading: { present: false, raw: 0, value: 80, mix: 0, shaped: 0 } },
    ...arc,
  ]);
  expect(original.rows).toHaveLength(1);
  expect(original.rows[0].high).toBe(180);
  const r = new GestureRecorder('stage', groups);
  for (let i = 0; i <= 20; i++)
    r.push({ duration: 10, time: i / 20, playing: true }, morphValues({ ...m, position: i / 20 }));
  const sample = sampleGesture(r.finish()!, 0.52)[0];
  expect(Math.abs(sample.reading.value)).toBeGreaterThan(178);
});
it('applies optics only to copied enabled lamp poses and keeps hardware data untouched', () => {
  const show = nightfallRecordingShow();
  const [a, b] = show.fixtures.filter((f) => f.kind === 'moving_head' || f.kind === 'spot');
  b.enabled = false;
  const pose = { pan: 15, tilt: 30, iris: 1, zoom: 42 };
  const frame = {
    aim: new Map([
      [a.id, pose],
      [b.id, pose],
    ]),
    rgb: new Map([[a.id, Uint8Array.of(5, 6, 7)]]),
  };
  const rows = (['pan', 'tilt', 'frost', 'iris', 'zoom'] as const).map((t) =>
    route('x', t, { low: 50, high: 50 }),
  );
  const result = new LightPreview().apply(
    show,
    frame,
    morphValues({ ...morphPreset('stage', groups), enabled: true, rows }),
  );
  expect(result.aim.get(a.id)).toMatchObject({ pan: 0, tilt: 0, frost: 0.5, iris: 0.5 });
  expect(result.aim.get(a.id)!.zoom).not.toBe(42);
  expect(result.aim.get(b.id)).toBe(pose);
  expect(frame.aim.get(a.id)).toEqual({ pan: 15, tilt: 30, iris: 1, zoom: 42 });
  expect(result.rgb.get(a.id)).toBe(frame.rgb.get(a.id));
});
it('blends both pattern weights back into the underlying look without duplicating a flash', () => {
  const f = { ...wallFrame(arrange(), 42), mask: 0, mesh: false, mix: 20 };
  const m = { ...morphPreset('wall', ['all']), position: 0.5, enabled: true };
  const set = morphValues(m);
  set[0].reading.mix = 0.5;
  const next = wallPreview(f, set);
  expect(next.patterns).toEqual([0, 11]);
  expect(next.weights).toEqual([0.25, 0.25]);
  expect(next.photo).toBe(f.photo);
  expect(next.mix).toBe(20);
  expect(checkedMorph(m, 'wall', ['all'])).toEqual(m);
  const layers = [route('x', 'composition', { patternA: 12, patternB: 15 })];
  expect(decode(encode('wall', layers), 'wall')).toEqual(layers);
  expect(() => decode(encode('wall', [route('x', 'composition', { patternA: looks.length })]), 'wall')).toThrow();
  expect(() => decode(encode('wall', [route('x', 'gain', { patternA: 3 })]), 'wall')).toThrow();
  const env = new Envelope();
  expect(env.step(route('note', 'gain', { attack: 0 }), 0, 0, false).mix).toBe(1);
});
