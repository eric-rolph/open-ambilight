import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { ShowEngine, type Playback } from '../engine';
import { makeExecutor } from '../executorDesign';
import { isolatedBackground } from '../executorRuntime';
import { validateShow, type Cue, type Fixture, type Show } from '../model';
import { productionNightfall } from '../nightfallRig';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { PlayerCore } from '../playerCore';
import { createShow, fixture, makeLayer } from '../presets';
import {
  cook,
  emptyDesk,
  sampleSteps,
  scopeFor,
  stepValue,
  type Desk,
  type Lane,
  type Preset,
  type Recipe,
  type Value,
} from '../recipeDesk';
import { defaultSpread, selectGrid, type Spread } from '../selectionGrid';
import { touringModes } from '../touring';
import { cueDuration } from '../transition';
import { paintConsole } from '../consoleInput';
import { receiveRig } from '../virtualRig';

const bar = (id = 'rail', count = 4) => fixture('strip', 'center', 0.5, 0.5, 0.5, { id, ledCount: count });
const lamp = (id = 'lamp') => fixture('spot', 'center', 0.5, 0.5, 0.5, { id });
const profile = (id = 'head') =>
  applyPersonality(
    fixture('moving_head', 'center', 0.5, 0.5, 0.5, { id }),
    touringModes().find((p) => p.catalog === 'rivale-65')!,
    true,
  );
const table = (fixtures: Fixture[]) => new Map(fixtures.map((f) => [f.id, f]));
function preset(n: number, attr: Lane, ...values: Value[]): Preset {
  return {
    n,
    name: 'Source ' + n,
    scope: 'universal',
    attr,
    steps: values.map(stepValue),
    bpm: 60,
    master: 0,
  };
}
function line(n: number, spread?: Partial<Spread>, group = 1): Recipe {
  return { group, preset: n, part: n, timed: !!spread, spread: { ...defaultSpread, ...spread } };
}
function pool(fixtures: Fixture[], text = 'all'): Desk {
  const d = emptyDesk();
  d.groups.push({ n: 1, name: 'Targets', points: selectGrid(fixtures, text) });
  return d;
}
function stage(fixtures: Fixture[], text = 'all') {
  const show = createShow('blank');
  show.fixtures = autoPatch(fixtures);
  show.bpm = 120;
  show.master = show.levels.center = 1;
  show.duration = 18;
  const d = (show.desk = pool(show.fixtures, text));
  show.cues = [0, 6, 12].map((time, i): Cue => ({
    id: 'q' + i,
    name: 'Cue ' + i,
    time,
    fade: i ? 2 : 0,
    notes: '',
    focus: {},
    layers: [
      makeLayer({
        effect: 'solid',
        signal: 'off',
        level: 1,
        target: 'all',
        colors: ['#ff0000', '#ff0000', '#ff0000'],
      }),
    ],
  }));
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  const render = (i: number, age = 0, opts: Partial<Playback> = {}) => {
    const cue = show.cues[i];
    return engine.render({
      show,
      cue,
      time: cue.time + age,
      cueAge: age,
      audio,
      mix: 1,
      blackout: false,
      ...opts,
    });
  };
  const read = (i: number, age = 0, opts: Partial<Playback> = {}) => [
    ...render(i, age, opts).rgb.get(fixtures[0].id)!,
  ];
  return { show, d, engine, render, read };
}

describe('stored recipe assignments', () => {
  it('intersects a referenced model scope, explicit selection, world and filter before spreading', () => {
    const { show, d } = stage([lamp('a'), lamp('b'), lamp('c'), lamp('d'), bar()]);
    const items = show.fixtures;
    d.worlds = [{ n: 1, name: 'Stage right', ids: ['b', 'c', 'd', 'rail'] }];
    d.filters = [{ n: 1, name: 'Brightness', attrs: ['level'] }];
    const global = preset(1, 'level', 0.75);
    Object.assign(global, { scope: 'global' }, scopeFor('global', selectGrid(items, '1'), items));
    const loop = preset(2, 'level', 0.25, 0.75);
    Object.assign(loop, { scope: 'selective' }, scopeFor('selective', selectGrid(items, '1,2,4,5'), items));
    loop.steps[1].ref = 1;
    delete loop.steps[1].value;
    d.presets = [global, loop];
    const r = { ...line(2, { delay: [0, 1] }), world: 1, filter: 1 };
    show.cues[1].recipes = [r];
    validateShow(show);
    const cooked = cook(d, r, table(items));
    expect(cooked.excluded).toBe(3);
    expect(cooked.members.map((m) => [m.id, m.delay])).toEqual([
      ['b', 0],
      ['d', 1],
    ]);
    d.filters[0].attrs = ['pan'];
    expect(() => validateShow(show)).toThrow(/filter/i);
  });

  it('rejects missing and cyclic references, duplicate claims, invalid ranges, forms and incompatible patches', () => {
    const { show, d } = stage([lamp()]);
    d.presets = [preset(1, 'level', 0.25), preset(2, 'level', 0.75)];
    show.cues[0].recipes = [line(1)];
    const check = (change: (s: Show, d: Desk, r: Recipe) => void) => {
      const s = structuredClone(show);
      change(s, s.desk!, s.cues[0].recipes![0]);
      expect(() => validateShow(s)).toThrow();
    };
    check((s) => delete s.desk);
    check((_, d) => (d.groups = []));
    check((_, d) => (d.presets[0].attr = 'iris'));
    check((_, d) => (d.presets[0].steps[0].value = 1.1));
    check((_, d) => (d.presets[0].steps[0].width = 0));
    check((_, d) => (d.presets[0].steps[0].ref = 2));
    check((_, d) => (d.presets[0].master = 9));
    check((_, d) => (d.masters[7] = 0));
    check((_, d) =>
      d.presets.forEach((p) => {
        delete p.steps[0].value;
        p.steps[0].ref = 3 - p.n;
      }),
    );
    check((s) => s.cues[0].recipes!.push(line(2)));
    check((_, __, r) => (r.part = 100));
    check((_, __, r) => (r.spread.offset = 1));
    check((_, __, r) => (r.spread.delay[0] = -1));
    check((_, __, r) => (r.spread.phase[1] = 400));
    check((_, __, r) => (r.spread = { ...defaultSpread, every: 2, offset: 1 }));
  });

  it('recooks a stored group and preset across cues and executor steps after saved edits', () => {
    const { show, d, render } = stage([lamp('a'), lamp('b')], '1');
    d.presets = [preset(1, 'level', 0.25)];
    show.cues[0].recipes = [line(1)];
    show.cues[1].recipes = [line(1)];
    show.executors = [makeExecutor(1, [show.cues[1]])];
    const original = JSON.stringify(validateShow(show));
    const before = render(0);
    expect(before.rgb.get('a')![0]).toBe(64);
    expect(before.rgb.get('b')![0]).toBe(255);
    const next = validateShow(JSON.parse(original));
    next.desk!.groups[0].points = selectGrid(next.fixtures, 'all');
    next.desk!.presets[0].steps[0].value = 0.6;
    validateShow(next);
    for (const cue of next.cues.slice(0, 2)) {
      const frame = render(0, 0, { show: next, cue });
      expect([frame.rgb.get('a')![0], frame.rgb.get('b')![0]]).toEqual([153, 153]);
    }
    const playback = next.executors![0].steps[0];
    const frame = render(2, 0, {
      show: next,
      cue: next.cues[2],
      executors: [{ cue: playback, time: 0, cueAge: 0, mix: 1, level: 1, blend: 'replace', motion: false }],
    });
    expect([frame.rgb.get('a')![0], frame.rgb.get('b')![0]]).toEqual([153, 153]);
    expect(JSON.stringify(show)).toBe(original);
  });
});

describe('steps and live speed clocks', () => {
  it('respects widths, color interpolation, shaping handles, negative phase and exact wrap', () => {
    const a = { ...stepValue(0), value: 0, width: 25 };
    const b = { ...stepValue(1), value: 1, width: 75, transition: 100 };
    expect(sampleSteps([a, b], 0.2)).toBe(0);
    expect(sampleSteps([a, b], 0.625)).toBe(0.5);
    expect(sampleSteps([a, b], -0.375)).toBe(0.5);
    expect(sampleSteps([a, b], 1)).toBe(0);
    expect(sampleSteps([a, { ...b, accel: 100 }], 0.625)).toBe(0.375);
    expect(sampleSteps([a, { ...b, decel: 100 }], 0.625)).toBe(0.625);
    expect(
      sampleSteps(
        [
          { ...a, value: '#ff0000' },
          { ...b, value: '#0000ff' },
        ],
        0.625,
      ),
    ).toBe('#800080');
  });

  it('tracks a shared tapped master phase across overrides, leaves the saved score reproducible', () => {
    const { show, d, read, engine } = stage([lamp()]);
    const p = preset(1, 'level', 0, 1);
    p.master = 1;
    p.steps[1].transition = 100;
    d.presets = [p];
    d.masters[0] = 60;
    show.cues[0].recipes = [line(1)];
    validateShow(show);
    expect(read(0, 0.625)).toEqual([64, 0, 0]);
    engine.speedMasters.tap(1, 100);
    expect(engine.speedMasters.tap(1, 600)).toBe(120);
    expect(read(0, 0.625)).toEqual([64, 0, 0]);
    expect(read(0, 0.75)).toEqual([191, 0, 0]);
    expect(d.masters[0]).toBe(60);
    engine.prepare(show.fixtures);
    expect(read(0, 0.75)).toEqual([128, 0, 0]);
    expect(read(0, 0.75, { blackout: true })).toEqual([0, 0, 0]);
  });

  it('uses local cue age, phase per physical cell and human tracking on unclaimed lanes', () => {
    const { show, d, read } = stage([bar()], '1.*');
    d.presets = [preset(1, 'level', 0, 1)];
    show.cues[0].tracking = {
      rail: { color: { kind: 'move', value: '#00ff00', owner: 'operator', protected: true } },
    };
    show.cues[1].recipes = [line(1, { phase: [0, 270] })];
    validateShow(show);
    expect(read(1, 0, { time: 81.59 })).toEqual([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 255, 0]);
    expect(read(1, 0.5)).toEqual([0, 255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0]);
    expect(read(2)).toEqual([0, 255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0]);
  });

  it('keeps two executor clocks independent when a shared speed master changes between frames', () => {
    const { show, d, engine, render } = stage([lamp('a'), lamp('b')], '1');
    d.groups.push({ n: 2, name: 'Second', points: selectGrid(show.fixtures, '2') });
    const p = preset(1, 'level', 0, 1);
    p.master = 8;
    p.steps[1].transition = 100;
    d.presets = [p];
    d.masters[7] = 60;
    show.executors = ['a', 'b'].map((id, i) => {
      const e = makeExecutor(i + 1, [show.cues[0]]);
      e.steps[0].layers[0].mask = [id];
      e.steps[0].recipes = [line(1, undefined, i + 1)];
      return e;
    });
    validateShow(show);
    const sample = (t: number) => {
      const f = render(0, t, {
        executors: show.executors!.map((e, i) => ({
          cue: e.steps[0],
          cueAge: t - i * 0.125,
          time: t,
          mix: 1,
          level: 1,
          blend: 'replace',
          motion: false,
        })),
      });
      return [f.rgb.get('a')![0], f.rgb.get('b')![0]];
    };
    expect(sample(0.75)).toEqual([128, 64]);
    engine.speedMasters.tap(8, 100);
    expect(engine.speedMasters.tap(8, 600)).toBe(120);
    expect(sample(0.75)).toEqual([128, 64]);
    expect(sample(0.8125)).toEqual([191, 128]);
    expect(sample(0.875)).toEqual([0, 191]);
    expect(sample(0.25)).toEqual([0, 0]);
    expect(sample(0.375)).toEqual([128, 0]);
  });

  it('re-evaluates referenced values after invalidation and preserves retained instructions under the overlay', () => {
    const { show, d, engine, read } = stage([lamp()]);
    const base = preset(1, 'level', 0.6);
    const sequence = preset(2, 'level', 0, 1);
    delete sequence.steps[1].value;
    sequence.steps[1].ref = 1;
    sequence.bpm = 0;
    d.presets = [base, sequence];
    show.cues[0].tracking = { lamp: { level: { kind: 'move', value: 0.2, owner: 'operator' } } };
    show.cues[1].recipes = [line(2)];
    validateShow(show);
    expect(read(1, 0.3)).toEqual([153, 0, 0]);
    expect(read(1, 0.3, { choreographyBpm: 60 })).toEqual([0, 0, 0]);
    base.steps[0].value = 0.8;
    engine.invalidateMarks();
    expect(read(1, 0.3)).toEqual([204, 0, 0]);
    expect(read(2)).toEqual([51, 0, 0]);
  });
});

describe('recipe timing through the frame renderer and player', () => {
  it('isolates the playback audition background even with a cue recipe covering the whole rig', () => {
    const { show, d, read } = stage([lamp()]);
    d.presets = [preset(1, 'level', 0.9)];
    show.cues[0].recipes = [line(1)];
    validateShow(show);
    const cue = isolatedBackground(show.cues[0]);
    expect(read(0, 0, { cue })).toEqual([0, 0, 0]);
    expect(read(0)).toEqual([230, 0, 0]);
  });

  it('separates blade motors, wheel selectors and focus from sibling channels in both motion buses', () => {
    const { show, d, render } = stage([profile()]);
    const values: [Lane, Value, Value, number | undefined][] = [
      ['blade1a', 0, 1, 0],
      ['blade1b', 0, 1, 2],
      ['moduleturn', -1, 1, 1],
      ['fixedGobo', 'rivale-65:0', 'rivale-65:1', 0],
      ['indexedGobo', 'rivale-65:0', 'rivale-65:2', 2],
      ['prism1', 'rivale-65:0', 'rivale-65:1', 0],
      ['prism2', 'rivale-65:0', 'rivale-65:1', 2],
      ['focusDistance', 0.25, 0.75, 2],
      ['zoom', 10, 30, undefined],
    ];
    d.presets = values.flatMap(([key, from, to], i) => [
      preset(i * 2 + 1, key, from),
      preset(i * 2 + 2, key, to),
    ]);
    const [previous, cue] = show.cues;
    previous.recipes = values.map((_, i) => line(i * 2 + 1));
    cue.recipes = values.map(([, , , wait], i) =>
      line(i * 2 + 2, wait === undefined ? undefined : { delay: [wait, wait], fade: [1, 1] }),
    );
    const e = makeExecutor(1, [previous, cue]);
    e.motion = true;
    show.executors = [e];
    validateShow(show);
    const age = 1.5,
      mix = 0.5;
    const expected = {
      native: { blade1a: 1, blade1b: 0, moduleturn: 0 },
      fixedGobo: 'rivale-65:1',
      indexedGobo: 'rivale-65:0',
      prism1: 'rivale-65:1',
      prism2: 'rivale-65:0',
      focusDistance: 0.25,
      zoom: 25,
    };
    expect(render(1, age, { previous, mix }).aim.get('head')).toMatchObject(expected);
    const frame = render(2, age, {
      executors: [
        {
          cue: e.steps[1],
          previous: e.steps[0],
          time: age,
          cueAge: age,
          mix,
          level: 1,
          blend: 'replace',
          motion: true,
        },
      ],
    });
    expect(frame.aim.get('head')).toMatchObject(expected);
  });
  it('keeps a timed first cell isolated when the whole strip emerges from a masked cue', () => {
    const { show, d, read } = stage([bar('rail', 3)], '1.1');
    d.presets = [preset(1, 'level', 1)];
    show.cues[0].layers[0].mask = [];
    show.cues[1].recipes = [line(1, { delay: [1, 1], fade: [0, 0] })];
    validateShow(show);
    const previous = show.cues[0];
    expect(read(1, 0.5, { previous, mix: 0.25 })).toEqual([0, 0, 0, 64, 0, 0, 64, 0, 0]);
    expect(read(1, 1, { previous, mix: 0.5 })).toEqual([255, 0, 0, 128, 0, 0, 128, 0, 0]);
  });

  it('applies per-cell fade and delay independently of base duration in timeline and on the wire', () => {
    const { show, d, read } = stage([bar('rail', 3)], '1.*');
    d.presets = [preset(1, 'level', 0)];
    show.cues[1].recipes = [line(1, { delay: [0, 2], fade: [2, 2] })];
    validateShow(show);
    expect(cueDuration(show.cues[1])).toBe(4);
    const player = new PlayerCore(show, 'timeline', () => audio);
    player.command('go', 0);
    const expected = [0, 0, 0, 128, 0, 0, 255, 0, 0];
    expect(read(1, 2, { previous: show.cues[0], mix: 0.5 })).toEqual(expected);
    const frame = player.tick(8000);
    expect([...frame.rgb.get('rail')!]).toEqual(expected);
    expect([...encodeDmx(player.patch, frame.rgb, false, frame.aim).subarray(10, 19)]).toEqual(expected);
  });

  it('holds the authored recipe window on a one-member group and uses the same delay in stack playback', () => {
    const { show, d } = stage([lamp()]);
    d.presets = [preset(1, 'level', 0)];
    show.cues[1].recipes = [line(1, { delay: [1, 2], fade: [1, 2] })];
    const player = new PlayerCore(validateShow(show), 'stack', () => audio);
    player.command('go', 0);
    player.tick(250);
    player.command('go', 500);
    expect([...player.tick(1000).rgb.get('lamp')!]).toEqual([255, 0, 0]);
    expect([...player.tick(2000).rgb.get('lamp')!]).toEqual([128, 0, 0]);
    expect(player.status().mix).toBeCloseTo(1.5 / 4);
    expect([...player.tick(3000).rgb.get('lamp')!]).toEqual([0, 0, 0]);
    expect(player.status().mix).toBeCloseTo(2.5 / 4);
  });

  it('combines separate position and intensity recipe clocks without affecting remaining lanes', () => {
    const { show, d, render } = stage([profile()]);
    d.presets = [preset(1, 'pan', 0), preset(2, 'pan', 90), preset(3, 'level', 0)];
    show.cues[0].recipes = [line(1)];
    show.cues[1].recipes = [
      line(2, { delay: [1, 1], fade: [2, 2] }),
      line(3, { delay: [0, 0], fade: [1, 1] }),
    ];
    validateShow(show);
    expect(cueDuration(show.cues[1])).toBe(3);
    const previous = show.cues[0];
    const first = render(1, 0.5, { previous, mix: 1 / 6 });
    expect(first.aim.get('head')?.pan).toBe(0);
    expect(first.rgb.get('head')![0]).toBe(128);
    const next = render(1, 2, { previous, mix: 2 / 3 });
    expect(next.aim.get('head')?.pan).toBeCloseTo(45);
    expect(next.rgb.get('head')![0]).toBe(0);
  });

  it('decodes native blades, wheel, iris, zoom, focus, and pan on a real fixture mode in memory', () => {
    const { show, d, engine, render } = stage([profile()]);
    const values: [Lane, Value][] = [
      ['pan', 72],
      ['zoom', 20],
      ['blade1a', 0.3],
      ['fixedGobo', 'rivale-65:1'],
      ['iris', 0.6],
      ['focusDistance', 0.4],
    ];
    d.presets = values.map(([k, v], i) => preset(i + 1, k, v));
    show.cues[0].recipes = d.presets.map((p) => line(p.n));
    validateShow(show);
    const patch = buildPatch(show.fixtures);
    const frame = render(0);
    const packet = encodeDmx(patch, frame.rgb, false, engine.outputAim);
    const rx = { records: new Map() };
    receiveRig(packet, patch, rx);
    const decoded = paintConsole({ aim: new Map(), rgb: new Map() }, rx, 0, patch, show);
    const target = decoded.aim.get('head')!;
    expect(target.pan).toBeCloseTo(72, 2);
    expect(target.zoom).toBeCloseTo(20, 2);
    expect(target.native?.blade1a).toBeCloseTo(0.3, 4);
    expect(target.fixedGobo).toBe('rivale-65:1');
    expect(target.iris).toBeCloseTo(0.6, 4);
    expect(target.focusDistance).toBeCloseTo(0.4, 4);
  });

  it('renders and re-reads all 101 occupied universes of a 400-fixture Nightfall recipe offline', () => {
    const show = productionNightfall(false, 'redrocks');
    const d = (show.desk = pool(show.fixtures));
    d.presets = [preset(1, 'level', 0, 0.9)];
    const cue = show.cues[0];
    cue.recipes = [line(1, { axis: 'x', wings: 2, phase: [0, 180] })];
    validateShow(show);
    expect(cook(d, cue.recipes[0], table(show.fixtures)).members).toHaveLength(400);
    const player = new PlayerCore(show, 'timeline', () => audio);
    player.command('go', 0);
    const rx = { records: new Map() };
    const frames = [0, 250, 500, 750, 1000].map((t) => {
      const f = player.tick(t);
      const wire = encodeDmx(player.patch, f.rgb, false, f.aim);
      receiveRig(wire, player.patch, rx);
      const count = [...f.rgb.values()].filter((a) => a.some(Boolean)).length;
      expect(f.rgb.size).toBe(400);
      expect(rx.records.size).toBe(101);
      return count;
    });
    expect(frames[0]).toBe(frames[4]);
    expect(frames[0] + frames[2]).toBe(400);
    expect(frames[1] + frames[3]).toBe(400);
    expect(Math.max(...frames)).toBeGreaterThan(Math.min(...frames));
  });
});
