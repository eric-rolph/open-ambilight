import { expect, it } from 'vitest';
import { deskObjects } from '../deskObjects';
import { createShow } from '../presets';
import { configureStudy } from '../rockPatch';
import { makeExecutor } from '../executorDesign';

it('reaches the last cell and slot of a 250,000-pixel wall without listing earlier cells', () => {
  const s = createShow('strip120');
  Object.assign(s.fixtures[0], { ledCount: 250000, dmxChannel: 509 });
  const rows = deskObjects(s, '/Fixtures/1/Cells');
  expect(rows).toHaveLength(100);
  expect(rows[99].command).toBe('Fixture 1.100');
  expect(deskObjects(s, 'fixture 1.10')[0].path).toBe('/Fixtures/1/Cells/10');
  expect(deskObjects(s, '/fixtures/1/CELLS/250000')).toEqual([
    expect.objectContaining({ name: 'Cell 250000', command: 'Fixture 1.250000' }),
  ]);
  expect(deskObjects(s, '/Fixtures/1/Cells/250001')).toEqual([]);
  expect(deskObjects(s, '/Fixtures/1/Channels/750000')[0]).toMatchObject({
    name: 'Blue',
    command: 'Fixture 1.250000',
  });
  expect(deskObjects(s, '/Universes/2/Channels/1')[0]).toMatchObject({ name: 'Red', command: 'Fixture 1.2' });
  expect(deskObjects(s, '/Universes/1/Channels/512')).toEqual([]);
  expect(deskObjects(s, '/Universes/1/Channels')).toHaveLength(3);
  expect(deskObjects(s, '/Universes')).toHaveLength(100);
  expect(deskObjects(s, 'cell 250000')[0].command).toBe('Fixture 1.250000');
});
it('distinguishes parameters, physical slots and fixture-wide channels on a real batten mode', () => {
  const s = configureStudy(createShow('waves'), 'waves', 'x4-bar-20-89+jdc1-easy-11');
  expect(deskObjects(s, 'GLP SPixH')).toHaveLength(100);
  expect(deskObjects(s, 'Fixture 1')[0].detail).toContain('89 channels');
  expect(deskObjects(s, '/Fixtures/1/Channels/2')[0]).toMatchObject({
    name: 'Tilt fine',
    command: 'Fixture 1',
  });
  expect(deskObjects(s, '/Fixtures/1/Channels/89')[0]).toMatchObject({
    name: 'Cell 20 white',
    command: 'Fixture 1.20',
  });
  expect(deskObjects(s, '/Universes/1/Channels/89')[0].command).toBe('Fixture 1.20');
});
it('finds numbered sequences, cue parts, recipes and layers and suppresses sparse playback commands', () => {
  const s = createShow('desk');
  const c = s.cues[1];
  c.callNumber = 1.5;
  c.transition = {
    parts: [
      {
        number: 4,
        name: 'Delayed beam',
        delay: 1,
        duration: 2,
        fixtures: [s.fixtures[0].id],
        lanes: ['beam'],
        ease: 'linear',
      },
    ],
  };
  const x = makeExecutor(8, [c]);
  const sparse = { ...makeExecutor(2, [c]), trackingPriority: 50 };
  s.executors = [x, sparse];
  const call = x.steps[0].callNumber ?? 1;
  expect(deskObjects(s, 'Sequence 1 Cue 1.50')[0].path).toBe('/Sequences/1/Cues/1.5');
  expect(deskObjects(s, '/Sequences/1/Cues/1.5/Parts').map((r) => r.name)).toEqual([
    'Base fade',
    'Delayed beam',
  ]);
  expect(deskObjects(s, '/Sequences/1/Cues/1.5/Layers/1')[0].name).toBe(c.layers[0].name);
  expect(deskObjects(s, '/Sequences/9/Cues')[0].command).toBe('Sequence 9 Cue ' + call);
  expect(deskObjects(s, '/Sequences/3/Cues')[0].command).toBeUndefined();
  expect(deskObjects(s, 'Executor 8')[0].name).toBe(x.name);
});
it('searches by stored pool numbers and text independently of storage order', () => {
  const s = createShow('strip120');
  Object.assign(s, {
    desk: {
      groups: [{ n: 22, name: 'Stage pixels', points: [{ id: s.fixtures[0].id, x: 0, y: 0, z: 0 }] }],
      worlds: [{ n: 17, name: 'Front', ids: [s.fixtures[0].id] }],
      filters: [{ n: 4, name: 'Wash', attrs: ['color'] }],
      masters: [144],
      presets: [{ n: 12, name: 'Yellow', scope: 'universal', attr: 'color' }],
    },
  });
  Object.assign(s.cues[0], { recipes: [{ group: 22, preset: 12, part: 0 }] });
  expect(deskObjects(s, 'stage pixels')[0].command).toBe('Group 22');
  expect(deskObjects(s, '/Worlds/17')[0].command).toBe('World 17');
  expect(deskObjects(s, '/Filters/4')[0].command).toBe('Filter 4');
  expect(deskObjects(s, '/Presets/12')[0].command).toBe('Preset 12');
  expect(deskObjects(s, '/Masters/1')[0].detail).toContain('144');
  expect(deskObjects(s, '/Sequences/1/Cues/1/Recipes/1')[0].name).toContain('Preset 12');
});
