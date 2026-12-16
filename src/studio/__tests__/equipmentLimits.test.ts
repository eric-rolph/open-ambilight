import { expect, it } from 'vitest';
import { gaps, inventory, layerLimits } from '../equipment';
import { framePreset } from '../framing';
import { frameRoles } from '../gdtfFrame';
import { validateShow, type Fixture, type Layer } from '../model';
import { autoPatch } from '../patch';
import { applyPersonality, type Channel } from '../personalities';
import { outputFrame, playbackCore } from '../playbackClock';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';

function unit(catalog: string) {
  const mode = touringModes().find((m) => m.catalog === catalog)!;
  return applyPersonality(fixture('spot', 'truss', 0.33, 0.1, 0.65, { id: catalog }), mode, true);
}

function play(fixtures: Fixture[], layer: Layer) {
  const show = createShow('blank');
  show.fixtures = autoPatch(fixtures);
  show.master = show.levels.truss = 1;
  show.bpm = 120;
  show.duration = 12;
  show.cues = [{ id: 'one', name: 'Test', layers: [layer], focus: {}, notes: '', time: 0, fade: 0 }];
  const player = playbackCore({ show: validateShow(show), mode: 'timeline', audio: 'clock', sensitivity: 1, rate: 40 });
  player.command('go', 0);
  return player;
}

const phrase = (a: number, b?: number): Layer['choreography'] => ({
  beats: 4, loop: false,
  keys: [{ at: 0, ease: 'linear', zoom: a }, { at: 4, ease: 'linear', zoom: b }],
});

it('identifies the affected unit once per limit and respects the enabled mask rather than the target group', () => {
  const wash = unit('rogue-r2x-wash-15'), spot = unit('rivale-65'), muted = unit('lucius-68');
  muted.enabled = false;
  const rig = inventory([wash, spot, unit('x4-bar-20-89'), muted]);
  const layer = makeLayer({
    target: 'floor', mask: [spot.id, muted.id, wash.id], movement: 'hold',
    focusDistance: 0.2, choreography: phrase(6, 45),
  });
  layer.choreography!.keys[0].iris = 0.5;
  layer.choreography!.keys[1].frost = 0.7;
  const before = structuredClone(layer);
  const notes = layerLimits(rig, layer);
  expect(notes.map((n) => n.label)).toEqual([
    'Lens focus unavailable · 1/2', 'Iris unavailable · 1/2',
    'Frost unavailable · 1/2', 'Zoom beyond model range · 1/2',
  ]);
  expect(notes.every((n) => n.ids.length === 1 && n.ids[0] === wash.id)).toBe(true);
  expect(gaps(rig, layer)).toEqual(notes.map((n) => n.label));
  expect(layer).toEqual(before);
  expect(layerLimits(rig, { ...layer, mask: [muted.id] })).toEqual([
    { label: 'No enabled fixture in target', ids: [] },
  ]);
});

it('checks the actual keyed lens endpoints, including missing-key defaults and reversed zoom travel', () => {
  const bar = unit('x4-bar-20-89');
  const rig = inventory([bar]);
  const layer = makeLayer({ zoom: 54, choreography: phrase(7, 50), movement: 'hold', signal: 'off' });
  expect(layerLimits(rig, layer)).toEqual([]);
  const player = play([bar], layer);
  const address = player.patch.rows[0].spans[0].offset + 8;
  expect(outputFrame(player, 0)[address]).toBe(255);
  // The angle reaches 50° at 2 s. Let the output drive settle at 40 Hz.
  for (let t = 25; t < 3000; t += 25) outputFrame(player, t);
  expect(outputFrame(player, 3000)[address]).toBe(0);
  layer.choreography = phrase(7);
  expect(gaps(rig, layer)).toEqual(['Zoom beyond model range · 1/1']);
  delete layer.zoom;
  expect(gaps(rig, layer)).toEqual([]);
  const head = unit('rivale-65');
  head.accessory = { name: 'Wide angle', angle: 32, transmission: 0.5 };
  expect(layerLimits(inventory([bar, head]), layer)).toEqual([
    { label: 'Accessory overrides preview zoom · 1/2', ids: [head.id] },
  ]);
});

it('separates the house animation and gobo artwork from actual stage movement and mapped lens output', () => {
  const head = unit('rivale-65');
  const layer = makeLayer({ signal: 'off', movement: 'canopy', gobo: 'prism', zoom: 28 });
  expect(layerLimits(inventory([head]), layer)).toEqual([
    { label: 'House movement · preview only', ids: [head.id] },
    { label: 'Gobo artwork · preview only', ids: [head.id] },
  ]);
  const player = play([head], layer);
  const wire = outputFrame(player, 1000);
  const start = player.patch.rows[0].spans[0].offset;
  expect([...wire.slice(start, start + 4)]).toEqual([128, 0, 128, 0]);
  expect([...wire.slice(start + 10, start + 12)]).toEqual([128, 0]);
  expect(player.preview.aim.get(head.id)).not.toMatchObject({ pan: 0, tilt: 0 });
});

it('reports hybrid layer limits while a tilting batten still sweeps, and requires two axes for points and paths', () => {
  const hybrid = unit('jdc1-easy-11'), bar = unit('x4-bar-20-89'), head = unit('rivale-65');
  const fixtures = [hybrid, bar, head];
  const rig = inventory(fixtures);
  const layer = makeLayer({ signal: 'off', movement: 'pendulum', travel: 1 });
  expect(rig.counts.tilt).toBe(3);
  expect(layerLimits(rig, layer)).toEqual([
    { label: 'Use tracked tilt for hybrid movement · 1/3', ids: [hybrid.id] },
  ]);
  const player = play(fixtures, layer);
  const steps = [0, 750].map((t) => {
    const wire = outputFrame(player, t);
    return player.patch.rows.map(({ spans }) => new DataView(wire.buffer).getUint16(spans[0].offset));
  });
  expect(steps[0][0]).toBe(steps[1][0]);
  expect(steps[0][1]).not.toBe(steps[1][1]);
  const point = { x: 0.5, y: 0.9, depth: 0.2 };
  const focusPath = { active: true, keys: [0, 1].map((time) => ({ ...point, time, curve: 'linear' as const })) };
  for (const target of [{ point }, { focusPath }])
    expect(layerLimits(rig, { ...layer, ...target })).toContainEqual({
      label: 'Focus needs a pan and tilt head · 2/3', ids: [hybrid.id, bar.id],
    });
});

it('counts explicit travel on automatic sweeps without treating a color-only effect as a motion request', () => {
  const strip = fixture('strip', 'truss');
  const rig = inventory([strip]);
  const layer = makeLayer({ effect: 'sweep' });
  expect(gaps(rig, layer)).toEqual([]);
  const keyed = phrase(12)!;
  for (const k of keyed.keys) delete k.zoom;
  keyed.keys[1].travel = 0.5;
  layer.choreography = keyed;
  expect(gaps(rig, layer)).toEqual(['Fixed position · 1/1']);
  expect(gaps(rig, { ...layer, inheritMotion: true })).toEqual([]);
  expect(gaps(rig, { ...layer, movement: 'hold' })).toEqual([]);
});

it('identifies clamped aperture, frost and framing on a declared mode, matching encoded stationary limits', () => {
  const lamp = applyPersonality(fixture('spot', 'truss'), {
    name: 'Test', manufacturer: 'Studio', mode: 'Cut and angle', cells: 1, panRange: 1, tiltRange: 1,
    channels: [
      { name: 'Dimmer', role: 'dimmer' },
      { name: 'Iris', role: 'iris', range: [6, 180, 0.75, 0.25] },
      { name: 'Frost', role: 'frost', range: [0, 200, 0.1, 0.95] },
      ...frameRoles.map((role): Channel => ({
        name: role, role, range: role.endsWith('Rot') ? [0, 255, 20, -20] : [0, 255, 0, 1],
      })),
    ],
  }, true);
  const layer = makeLayer({
    signal: 'off', movement: 'hold', colors: ['#ffffff', '#ffffff', '#ffffff'],
    iris: 0.8, frost: 1, framing: framePreset('diamond'),
  });
  expect(gaps(inventory([lamp]), layer)).toEqual([
    'Iris beyond model range · 1/1', 'Frost beyond model range · 1/1', 'Framing beyond model range · 1/1',
  ]);
  const player = play([lamp], layer);
  const wire = outputFrame(player, 0);
  const start = player.patch.rows[0].spans[0].offset;
  expect([wire[start + 1], wire[start + 2], wire[start + 11]]).toEqual([6, 200, 0]);
  expect(player.preview.aim.get(lamp.id)).toMatchObject({ iris: 0.75, frost: 0.95, framing: { rotation: 20 } });
  const framing = framePreset('box');
  framing.angles[1] = 21;
  expect(gaps(inventory([lamp]), { ...layer, iris: 0.75, frost: 0.95, framing })).toEqual([
    'Framing beyond model range · 1/1',
  ]);
});
