import { it, expect } from 'vitest';
import { stepSources, wheelOptions } from '../stepEditor';
import { type Preset, emptyDesk, stepValue, modelKey } from '../recipeDesk';
import { createShow } from '../presets';
import { configureStudy } from '../rockPatch';

function preset(n: number, ref?: number): Preset {
  const s = stepValue(0.4);
  if (ref !== undefined) {
    delete s.value;
    s.ref = ref;
  }
  return { n, name: 'Study ' + n, attr: 'level', scope: 'universal', master: 0, bpm: 0, steps: [s] };
}

it('resolves nested static steps and excludes cyclic, looping, missing and wrong lane sources', () => {
  const d = emptyDesk(),
    p = preset(1);
  d.presets = [
    p,
    preset(2),
    preset(3, 2),
    preset(4, 1),
    preset(5, 4),
    preset(6, 99),
    preset(7, 8),
    preset(8, 7),
    { ...preset(9), attr: 'pan' },
    { ...preset(10), steps: [stepValue(0), stepValue(1)] },
  ];
  expect([...stepSources(p, d)]).toEqual([
    [2, 0.4],
    [3, 0.4],
  ]);
});

it('offers only mapped factory slots and rotation drives in the preset scope', () => {
  const [rivale] = configureStudy(createShow('sandstone'), 'sandstone', 'rivale-65').fixtures;
  const [lucius] = configureStudy(createShow('breakup'), 'breakup', 'lucius-68').fixtures;
  const list = [rivale, lucius];
  const p: Preset = { ...preset(1), attr: 'prism1', scope: 'selective', members: [{ id: lucius.id }] };
  expect(wheelOptions(p, list).get('lucius-68:macro16')?.spin).toBe(false);
  expect(wheelOptions(p, list).has('rivale-65:1')).toBe(false);
  expect(
    wheelOptions({ ...p, scope: 'global', models: [modelKey(rivale)], members: undefined }, list).get(
      'rivale-65:1',
    )?.spin,
  ).toBe(true);
  expect(wheelOptions({ ...p, attr: 'indexedGobo' }, []).size).toBe(0);
  expect(
    wheelOptions({ ...p, scope: 'universal', attr: 'fixedGobo', members: undefined }, list).get('rivale-65:1')
      ?.spin,
  ).toBe(false);
});
