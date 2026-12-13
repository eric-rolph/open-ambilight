import { describe, it, expect } from 'vitest';
import { createStagePreset } from '../engine/stageDesigner';
import { createShow, legacyRig } from '../studio/presets';
import schema from './model.schema.json';
import { validateRig } from '../studio/model';
import {
  addLightPath,
  addNode,
  autoLight,
  autoPatch,
  createScene,
  detachNode,
  duplicateNode,
  exportScene,
  fromFixtures,
  importScene,
  ledPoints,
  lightDirection,
  localToWorld,
  pathPoints,
  profiles,
  removeNode,
  snapLight,
  templates,
  toFixtures,
  updateNode,
  validateScene,
  vec,
  worldToLocal,
} from './model';

describe('Classic scene templates', () => {
  it.each(Object.keys(templates))('keeps the complete %s model, light order and patch after storage', (key) => {
    const scene = createScene(key);
    const saved = exportScene(scene);
    const restored = importScene(saved);
    expect(exportScene(restored)).toBe(saved);
    const fixtures = toFixtures(restored);
    expect(() => validateRig(legacyRig(fixtures))).not.toThrow();
    expect(fixtures.length === 0).toBe(key === 'blank');
    if (key === 'festival') expect(fixtures.length).toBe(400);
    for (const n of restored.nodes) {
      const inside = (p: { x: number; y: number; z: number }) =>
        Math.abs(p.x) <= scene.width / 2 && Math.abs(p.z) <= scene.depth / 2 && p.y >= 0 && p.y <= scene.height;
      expect(inside(n), n.name).toBe(true);
      if (!n.light) continue;
      const pixels = ledPoints(n);
      expect(pixels).toHaveLength(n.light.ledCount);
      expect(pixels.every(inside), n.name).toBe(true);
      expect(ledPoints(n, 24).length).toBeLessThanOrEqual(24);
    }
  });

  it('reserves disabled DMX cells and never splits a pixel or head over a boundary', () => {
    const scene = createScene('blank');
    const strip = addNode(scene, 'light');
    updateNode(scene, strip.id, { enabled: false, light: { ledCount: 171 } });
    const head = addNode(scene, 'light', undefined, 'head');
    const tail = addNode(scene, 'light');
    autoPatch(scene);
    expect(head.light).toMatchObject({ dmxUniverse: 1, dmxChannel: 4 });
    expect(tail.light).toMatchObject({ dmxUniverse: 1, dmxChannel: 12 });
  });
  it('keeps manual fixtures and other buildings untouched during targeted regeneration', () => {
    const scene = createScene('house');
    const [main, garage] = scene.nodes;
    const other = scene.nodes.filter((n) => n.parentId === garage.id);
    const manual = addNode(scene, 'light');
    autoLight(scene, 'outline', main.id);
    const size = scene.nodes.length;
    autoLight(scene, 'outline', main.id);
    expect(scene.nodes).toHaveLength(size);
    expect(other.every((n) => scene.nodes.includes(n))).toBe(true);
    expect(scene.nodes).toContain(manual);
    expect(validateScene(scene)).toBe(scene);
  });
});

describe('physical mounting and editing', () => {
  it('follows nested window frames, roofs, yaw and resizes while preserving hardware counts', () => {
    const scene = createScene('house');
    const house = scene.nodes[0];
    const window = scene.nodes.find((n) => n.kind === 'window' && n.parentId === house.id)!;
    const bulbs = scene.nodes.find((n) => n.parentId === window.id)!;
    const peak = scene.nodes.find((n) => n.parentId === house.id && n.edge === 'front')!;
    const oldCount = peak.light!.ledCount;
    const local = worldToLocal(house, window);
    updateNode(scene, house.id, { x: 4, z: -2, width: house.width * 1.5, roof: 3.65, yaw: 90 });
    const after = worldToLocal(house, window);
    expect(after.x).toBeCloseTo(local.x * 1.5);
    expect(after.z).toBeCloseTo(local.z);
    expect(bulbs.points).toEqual(pathPoints(window, 'outline'));
    expect(peak.points).toEqual(pathPoints(house, 'front'));
    expect(peak.light!.ledCount).toBe(oldCount);
    const detached = structuredClone(peak.points);
    detachNode(scene, peak.id);
    updateNode(scene, house.id, { y: 4 });
    expect(peak.points).toEqual(detached);
  });
  it('copies complete assemblies with independent positions, ancestry and unique addresses', () => {
    const scene = createScene('house');
    const source = scene.nodes[0];
    const copy = duplicateNode(scene, source.id);
    expect(copy.x).toBeGreaterThan(source.x);
    const pane = scene.nodes.find((n) => n.parentId === copy.id && n.kind === 'window')!;
    const lights = scene.nodes.find((n) => n.parentId === pane.id)!;
    expect(lights.points).toEqual(pathPoints(pane, 'outline'));
    expect(lights.generated).toBeUndefined();
    removeNode(scene, copy.id);
    expect(scene.nodes).not.toContain(lights);
    expect(scene.nodes).toContain(source);
    expect(validateScene(scene)).toBe(scene);
  });
  it('edits bends in metres, samples by run length and avoids repeating closed corners', () => {
    const scene = createScene('blank');
    const n = addLightPath(scene, [vec(0, 1, 0), vec(1, 1, 0), vec(1, 1, 3)]);
    updateNode(scene, n.id, { light: { ledCount: 5 } });
    expect(ledPoints(n)[2]).toEqual(vec(1, 1, 1));
    updateNode(scene, n.id, { points: [vec(-2, 2), vec(4, 2)] });
    expect(n.x).toBe(1);
    expect(n.width).toBe(6);
    const box = addNode(scene, 'window');
    snapLight(scene, n.id, box.id);
    expect(ledPoints(n)[0]).not.toEqual(ledPoints(n).at(-1));
  });
  it('keeps mounted beams at their station along a moved truss', () => {
    const scene = createScene('blank');
    const beam = addNode(scene, 'light', vec(1, 3, 0), 'head');
    const truss = addNode(scene, 'truss');
    snapLight(scene, beam.id, truss.id);
    updateNode(scene, truss.id, { width: 16, yaw: 90, x: 4 });
    expect(beam.x).toBeCloseTo(4);
    expect(beam.z).toBeCloseTo(-2);
    expect(lightDirection(beam, 0, 90).x).toBeCloseTo(1);
    expect(lightDirection(beam, 0, 0).y).toBeCloseTo(-1);
  });
  it('preserves both dimensions of a video panel fitted under a truss', () => {
    const scene = createScene('blank');
    const truss = addNode(scene, 'truss');
    const panel = addNode(scene, 'light', vec(0, 3, 0), 'panel');
    snapLight(scene, panel.id, truss.id);
    const positions = ledPoints(panel);
    expect(new Set(positions.map((p) => p.y)).size).toBeGreaterThan(1);
    expect(new Set(positions.map((p) => p.x)).size).toBeGreaterThan(1);
    expect(panel.y + panel.height / 2).toBeCloseTo(pathPoints(truss)[0].y);
  });
  it('renders finite physical coordinates for every profile and repeated drag edits', () => {
    const scene = createScene('blank');
    for (const profile of Object.keys(profiles) as (keyof typeof profiles)[]) {
      const n = addNode(scene, 'light', vec(1, 2, 4), profile);
      updateNode(scene, n.id, { yaw: -45, light: { roll: 33 } });
      const p = localToWorld(n, vec(2, 0, 0));
      expect(worldToLocal(n, p).x).toBeCloseTo(2);
      expect(ledPoints(n).every((q) => Number.isFinite(q.x + q.y + q.z))).toBe(true);
    }
    expect(validateScene(scene)).toBe(scene);
  });
});

describe('local imports', () => {
  it.each(['classic_house', 'red_rocks_stage', 'smart_living_room'])(
    'round trips Classic %s fixtures',
    (key) => {
      const original = createStagePreset(key);
      expect(toFixtures(fromFixtures(original))).toEqual(original);
      expect(toFixtures(importScene({ stageLayout: { fixtures: original } }))).toEqual(original);
    },
  );
  it('converts Studio stage depth and patch numbers without importing credentials or cues', () => {
    const studio = createShow('arena');
    const imported = importScene({ ...studio, secret: 'omitted' });
    expect(imported.nodes[0].z).toBeCloseTo((0.5 - studio.fixtures[0].depth) * studio.venue.depth);
    expect(imported.nodes[0].light!.dmxUniverse).toBe(studio.fixtures[0].dmxUniverse - 1);
    expect(exportScene(imported)).not.toContain('omitted');
  });
  it('reads only the active Classic layout from a version 2 backup', () => {
    const fixtures = createStagePreset('classic_house');
    const settings = { stageLayout: { fixtures, presetName: 'Oak Lane' }, providerKey: 'not-for-export' };
    const scene = importScene(JSON.stringify({ version: 2, settings, profiles: [{ name: 'unrelated' }] }));
    expect(scene.name).toBe('Oak Lane');
    expect(toFixtures(scene)).toEqual(fixtures);
    expect(exportScene(scene)).not.toMatch(/not-for-export|unrelated/);
  });
  it('publishes the current format and profile inventory in its schema', () => {
    expect(schema.properties.format.const).toBe(createScene('blank').format);
    expect(schema.$defs.light.properties.profile.enum).toEqual(Object.keys(profiles));
  });
  it('builds editable local metric footprints and roof lights from GeoJSON polygons', () => {
    const loop = [
      [-105, 40],
      [-104.9999, 40],
      [-104.9999, 40.0001],
      [-105, 40.0001],
      [-105, 40],
    ];
    const scene = importScene({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { name: 'The hall', 'building:levels': '3' },
          geometry: { type: 'MultiPolygon', coordinates: [[loop]] },
        },
      ],
    });
    const n = scene.nodes[0];
    expect(n.width).toBeCloseTo(8.53, 1);
    expect(n.depth).toBeCloseTo(11.13, 1);
    expect(n.height).toBeCloseTo(9.3);
    expect(n.points).toHaveLength(4);
    autoLight(scene, 'outline');
    updateNode(scene, n.id, { height: 14, y: 7, yaw: 36 });
    expect(scene.nodes[1].points.every((p) => Math.abs(p.y - 14.045) < 1e-6)).toBe(true);
    expect(exportScene(scene)).not.toContain('-104.9999');
    expect(() => importScene({ type: 'Polygon', coordinates: [loop.slice(0, -1)] })).toThrow();
  });
  it('rejects invalid versions, hostile labels, cyclic links, duplicate IDs and unsafe values', () => {
    const valid = createScene('house');
    for (const mutate of [
      (s: typeof valid) => {
        s.name = '<b>HTML</b>';
      },
      (s: typeof valid) => {
        s.nodes[0].id = 'constructor';
      },
      (s: typeof valid) => {
        s.nodes[0].id = s.nodes[1].id;
      },
      (s: typeof valid) => {
        s.nodes[0].parentId = s.nodes[0].id;
      },
      (s: typeof valid) => {
        s.nodes[0].y = NaN;
      },
      (s: typeof valid) => {
        s.nodes.find((n) => n.light)!.light!.ledCount = 250001;
      },
    ]) {
      const scene = structuredClone(valid);
      mutate(scene);
      expect(() => validateScene(scene)).toThrow();
    }
    expect(() => importScene({ ...valid, format: 'future' })).toThrow();
    expect(() => importScene({ ...valid, endpoint: 'unrecognised' })).toThrow();
  });
});

it('retains wiring and motion overrides and rejects unknown automation',()=>{
  const scene=createScene('house');
  const lamp=scene.nodes.find(n=>n.light)!;
  updateNode(scene,lamp.id,{light:{playback:'chase',reverse:true}});
  expect(importScene(exportScene(scene))).toEqual(scene);
  expect(()=>importScene(exportScene(scene).replace('"chase"','"invalid"'))).toThrow();
});

it('fits the roofline template to 120 primary RGB addresses in wiring order', () => {
  const lamps = toFixtures(createScene('roof120'));
  expect(lamps.map(f=>f.ledCount)).toEqual([36,32,28,24]);
  expect(lamps.map(f=>f.dmxChannel)).toEqual([1,109,205,289]);
  expect(lamps.every(f=>f.outputTarget==='primary')).toBe(true);
});
