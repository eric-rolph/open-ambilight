import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as audio } from '../../driver/audioReactive';
import { ShowEngine, type Playback } from '../engine';
import { makeExecutor } from '../executorDesign';
import { PlaybackRack, TakeRecorder } from '../executorRuntime';
import { type Executor, validateExecutors } from '../executors';
import { type Cue, validateShow } from '../model';
import { autoPatch, buildPatch, encodeDmx } from '../patch';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';
import { rehearseRig } from '../virtualRig';
import { playbackClaims } from '../playbackTracking';
import { priorityNames, type PriorityClass } from '../playbackRules';
import { remapFixtureTiming, removeFixtureTiming } from '../fixtureTimingRefs';
import { parseBundle, exportBundle } from '../bundleData';
import { buildPlan } from '../showPlan';

const move = <T extends number | string | null>(value: T) =>
  ({ kind: 'move', owner: 'operator', value }) as const;
function setup(count = 4) {
  const s = createShow('blank');
  const mode = touringModes().find((m) => m.catalog === 'rivale-42')!;
  const head = applyPersonality(fixture('moving_head', 'truss'), mode, true);
  const bar = fixture('strip', 'truss');
  s.fixtures = autoPatch([
    { ...head, id: 'h' },
    { ...bar, id: 'b', ledCount: count },
  ]);
  s.duration = 6;
  s.bpm = 120;
  s.levels.truss = s.master = 1;
  s.cues = Array.from({ length: 3 }, (_, i): Cue => ({
    name: 'Cue ' + i,
    id: 'q' + i,
    notes: '',
    time: i * 2,
    fade: 0,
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
  s.cues[0].tracking = { h: { pan: move(-24), tilt: move(6), zoom: move(10), gobo: move('bars') } };
  const slot = (n: number): Executor => ({
    ...makeExecutor(n, s.cues),
    trackingPriority: 50,
    attack: 0,
    release: 0,
    motion: true,
  });
  const a = slot(1),
    b = slot(2);
  s.executors = [a, b];
  const rack = new PlaybackRack(),
    engine = new ShowEngine();
  engine.prepare(s.fixtures);
  const render = (t: number, overrides: Partial<Playback> = {}) => {
    const frame = engine.render({
      show: s,
      cue: s.cues[0],
      time: t,
      mix: 1,
      audio,
      blackout: false,
      executors: rack.advance(t, s.bpm),
      ...overrides,
    });
    return {
      preview: frame.aim.get('h')!,
      output: engine.outputAim.get('h')!,
      bar: Array.from(frame.rgb.get('b')!),
      head: Array.from(frame.rgb.get('h')!),
    };
  };
  const go = (x: Executor, t: number) => rack.change(x, 'go', t, s.bpm);
  return { s, a, b, rack, render, go, engine };
}

it('previews ownership edits against carried values and rejects expansion of protected spans', () => {
  const { s, a } = setup();
  a.steps[0].tracking = { h: { pan: move(5) }, b: { 'cell:2:level': move(0.76) } };
  const draft = (command: string) => buildPlan(s, { cue: 0, layer: 0, fixture: 0 }, command);
  const pan = 'executor 1 step 2 assert fixture 1 pan';
  const plan = draft(
    [pan, 'executor 1 step 2 assert fixture 2 cell 2 level', 'executor 1 priority high hard'].join('\n'),
  );
  expect(a.steps[1].assert).toBeUndefined();
  expect(plan.show.executors![0]).toMatchObject({ priorityClass: 'high', hardLtp: true });
  expect(plan.show.executors![0].steps[1].assert).toEqual({ fixtures: { h: ['pan'], b: ['cell:2:level'] } });
  expect(draft(pan).changes[0]).toMatchObject({ executor: 1, executorStep: 2 });
  expect(JSON.stringify(plan.changes)).toContain('Step 2 / Assert');
  expect(draft('executor 1 assert all').show.executors![0].assertAll).toBe(true);
  expect(draft('executor 1 priority htp').show.executors![0].priorityClass).toBe('htp');
  for (const command of [
    'executor 1 priority htp hard',
    'executor 1 step 3 assert part 9',
    'executor 1 step 2 assert fixture 2 cell 4 level',
  ])
    expect(() => draft(command)).toThrow();
  a.steps[0].tracking.h.pan!.protected = true;
  for (const command of [pan, 'executor 1 priority high soft', 'executor 1 assert all'])
    expect(() => draft(command)).toThrow(/protected/i);
});

describe('Independent tracked playbacks', () => {
  it('returns an HTP cell color to the intervening owner without losing the intensity maximum', () => {
    const { a, b, go, render } = setup();
    a.priorityClass = b.priorityClass = 'htp';
    a.steps[0].tracking = { b: { color: move('#00ff00'), level: move(0.8) } };
    b.steps[0].tracking = { b: { color: move('#0000ff'), level: move(0.4) } };
    a.steps[1].tracking = { b: { 'cell:2:color': move('#ff0000') } };
    a.steps[2].tracking = { b: { 'cell:2:color': move(null) } };
    a.steps[2].fade = 2;
    go(a, 0);
    go(b, 1);
    go(a, 2);
    go(a, 3);
    expect([3, 4, 5].map((t) => render(t).bar.slice(0, 6))).toEqual([
      [0, 0, 204, 204, 0, 0],
      [0, 0, 204, 204, 0, 204],
      [0, 0, 204, 0, 0, 204],
    ]);
  });
  it('preserves the already visible emitter when a broad Assert wins back only its siblings', () => {
    const { a, b, go, render } = setup();
    b.steps[0].tracking = { b: { 'cell:2:level': move(0.2), 'cell:2:color': move('#0000ff') } };
    a.steps[0].tracking = { b: { level: move(0.8), color: move('#ff0000') } };
    b.steps[1].tracking = { b: { level: move(0.4), color: move('#00ff00') } };
    a.steps[1].assert = 'all';
    a.steps[1].fade = 2;
    go(b, 0);
    go(a, 1);
    go(b, 2);
    expect(render(2.9).bar.slice(0, 6)).toEqual([0, 102, 0, 204, 0, 0]);
    go(a, 3);
    expect([3, 4, 5].map((t) => render(t).bar.slice(0, 6))).toEqual([
      [0, 102, 0, 204, 0, 0],
      [153, 153, 0, 204, 0, 0],
      [204, 0, 0, 204, 0, 0],
    ]);
  });
  it('freezes a staggered strip by emitter across interrupted GO, override, release and seek', () => {
    const { a, rack, s, render } = setup(120);
    s.fixtures = [s.fixtures[1]];
    delete s.cues[0].tracking;
    a.steps[0].tracking = { b: { level: move(0.2), color: move('#ff0000') } };
    a.steps[1].tracking = { b: { level: move(1), color: move('#0000ff') } };
    a.steps[1].transition = { order: 'left', stagger: 0.6 };
    a.steps[2].tracking = {
      b: { level: move(0.5), color: move('#00ff00'), 'cell:120:level': move(1), 'cell:120:color': move('#ffff00') },
    };
    for (const step of a.steps) step.fade = 2;
    s.take = [0, 1].map((at) => ({ at, action: 'go', executor: a.id }));
    validateShow(s);
    const sample = (t: number) => render(t, { executors: rack.read(s, t) }).bar;
    const wave = sample(2);
    expect(wave.slice(0, 3)).toEqual([0, 0, 255]);
    expect(wave.slice(-3)).toEqual([51, 0, 0]);
    s.take = [...s.take, { at: 2, action: 'go', executor: a.id }];
    expect(sample(2)).toEqual(wave);
    const handover = sample(3);
    s.take = [...s.take, { at: 3, action: 'go', executor: a.id }];
    expect(sample(3)).toEqual(handover);
    expect(sample(5).slice(-3)).toEqual([51, 0, 0]);
    expect(sample(2)).toEqual(wave);
  });
  it('starts the next wheel clock at the visible detent even after an interrupted takeover', () => {
    for (const elapsed of [0.25, 0.75]) {
      const { s, a, b, go, render, engine } = setup();
      a.steps[0].tracking = { h: { fixedGobo: move('rivale-42:1'), gobo: move('iris') } };
      b.steps[0].tracking = { h: { fixedGobo: move('rivale-42:2'), gobo: move('dots') } };
      a.steps[1].tracking = { h: { fixedGobo: move('rivale-42:3'), gobo: move('bars') } };
      a.steps[2].tracking = { h: { fixedGobo: move('rivale-42:4'), gobo: move('petals') } };
      a.steps[1].fade = a.steps[2].fade = 1;
      validateShow(s);
      const patch = buildPatch(s.fixtures);
      const sample = (t: number) => {
        const { preview } = render(t);
        return [preview.gobo, encodeDmx(patch, engine.frame.rgb, false, engine.outputAim)[10 + 23]];
      };
      go(a, 0);
      go(b, 0.5);
      go(a, 1);
      const next = 1 + elapsed;
      const visible = elapsed < 0.5 ? ['dots', 24] : ['bars', 34];
      expect(sample(next)).toEqual(visible);
      go(a, next);
      expect(sample(next + 0.49)).toEqual(visible);
      expect(sample(next + 0.5)).toEqual(['petals', 44]);
    }
  });
  it('holds the exact chromaticity through a rapid GO with a half-level crossfader', () => {
    const { a, go, render } = setup();
    a.level = 0.5;
    a.steps[0].tracking = { b: { color: move('#00ff00') } };
    a.steps[1].tracking = { b: { color: move('#0000ff') } };
    a.steps[2].tracking = { b: { color: move('#ffff00') } };
    a.steps[1].fade = a.steps[2].fade = 2;
    go(a, 0);
    go(a, 1);
    const held = render(2).bar;
    expect(held.slice(0, 3)).toEqual([255, 128, 128]);
    go(a, 2);
    expect(render(2).bar).toEqual(held);
    expect(render(4).bar.slice(0, 3)).toEqual([255, 128, 0]);
  });
  it('crossfades a released override into an intervening owner before returning to the parent', () => {
    const { a, b, go, render } = setup();
    a.steps[0].tracking = { b: { level: move(0.8) } };
    a.steps[1].tracking = { b: { 'cell:2:level': move(0.5) } };
    a.steps[2].tracking = { b: { 'cell:2:level': move(null) } };
    a.steps[2].fade = 2;
    b.steps[0].tracking = { b: { level: move(0.2) } };
    go(a, 0);
    go(b, 1);
    go(a, 2);
    go(a, 3);
    expect([3, 4, 5].map((t) => render(t).bar[3])).toEqual([128, 89, 51]);
  });
  it('preserves an excluded cell during a delayed interrupted blanket handover', () => {
    const { a, b, go, render } = setup();
    a.steps[0].tracking = { b: { level: move(0.8) } };
    a.steps[1].assert = 'all';
    a.steps[1].fade = a.steps[2].fade = 2;
    a.steps[1].transition = { up: { start: 0.5, end: 1, ease: 'linear' } };
    b.steps[0].tracking = { b: { 'cell:2:level': move(0.2) } };
    go(a, 0);
    go(b, 1);
    go(a, 2);
    expect(render(2.5).bar[3]).toBe(51);
    go(a, 2.5);
    expect(render(2.5).bar[3]).toBe(51);
    expect(render(4.5).bar[3]).toBe(204);
  });
  it('uses the incoming HTP level clock independently of other masters and GO order', () => {
    for (const late of [true, false]) {
      const { a, b, go, render } = setup();
      a.priorityClass = b.priorityClass = 'htp';
      a.steps[0].tracking = { b: { level: move(0.2) } };
      b.steps[1].tracking = { b: { level: move(0.8) } };
      b.steps[1].fade = 2;
      b.steps[1].transition = {
        up: { start: 0.5, end: 1, ease: 'linear' },
        down: { start: 0, end: 0.5, ease: 'linear' },
      };
      go(b, 0);
      if (!late) go(a, 1);
      go(b, 2);
      if (late) go(a, 2.1);
      expect(render(3).bar[0]).toBe(51);
    }
  });
  it('preserves a delayed downward takeover when another GO interrupts the delay', () => {
    const { a, b, go, render } = setup();
    a.steps[0].tracking = { b: { level: move(0.2) } };
    a.steps[1].assert = 'all';
    a.steps[1].fade = a.steps[2].fade = 2;
    a.steps[1].transition = {
      down: { start: 0.5, end: 1, ease: 'linear' },
      up: { start: 0, end: 0.5, ease: 'linear' },
    };
    b.steps[0].tracking = { b: { level: move(0.8) } };
    go(a, 0);
    go(b, 1);
    go(a, 2);
    expect(render(2.5).bar[0]).toBe(204);
    go(a, 2.5);
    expect(render(2.5).bar[0]).toBe(204);
    expect(render(4.5).bar[0]).toBe(51);
  });
  it('reclaims only the stored axis through a block, then carries the original source after a seek', () => {
    const { a, b, rack, s, render } = setup();
    a.steps[0].tracking = { h: { pan: move(24), tilt: move(11) } };
    b.steps[0].tracking = { h: { pan: move(-10), tilt: move(-5) } };
    a.steps[1].tracking = { h: { pan: { ...move(24), kind: 'block' } } };
    a.steps[1].assert = { fixtures: { h: ['pan'] } };
    s.take = [a, b, a, a].map((x, at) => ({ executor: x.id, at, action: 'go' }));
    validateShow(s);
    for (const t of [3, 1, 2, 3, 1]) {
      const executors = rack.read(s, t);
      expect(render(t, { executors }).output).toMatchObject({ pan: t === 1 ? -10 : 24, tilt: -5 });
      if (t === 3)
        expect(playbackClaims(executors).get('h')!.at(-1)).toMatchObject({ source: 0, reclaimed: 1 });
    }
    const bank = parseBundle(exportBundle(s, 'playbacks'));
    expect(bank.kind === 'playbacks' && bank.executors[0].steps[1].assert).toEqual(a.steps[1].assert);
  });
  it('reclaims the delayed position part over the visible owner and leaves the other lanes alone', () => {
    const { a, b, go, render, s } = setup();
    a.steps[0].tracking = { h: { pan: move(30), zoom: move(12), tilt: move(5) } };
    b.steps[0].tracking = { h: { pan: move(-10), zoom: move(30), tilt: move(15) } };
    a.steps[1].transition = {
      parts: [
        {
          number: 7,
          name: 'Turn',
          fixtures: ['h'],
          lanes: ['position'],
          delay: 1,
          duration: 2,
          ease: 'linear',
        },
      ],
    };
    a.steps[1].assert = { parts: [7] };
    validateShow(s);
    go(a, 0);
    go(b, 0.25);
    go(a, 1);
    expect(render(1.5).output).toMatchObject({ pan: -10, tilt: 15, zoom: 30 });
    expect(render(3).output).toMatchObject({ pan: 10, tilt: 10, zoom: 30 });
    expect(render(4).output).toMatchObject({ pan: 30, tilt: 5, zoom: 30 });
  });
  it('supports fixture, entire step and list asserts in a timed chase without reviving a released axis', () => {
    for (const scope of ['fixture', 'step', 'list']) {
      const { a, b, go, render, s } = setup();
      a.mode = 'loop';
      a.steps[0].tracking = { h: { pan: move(20), tilt: move(10) }, b: { level: move(1) } };
      b.steps[0].tracking = { h: { pan: move(4), tilt: move(5) }, b: { level: move(0) } };
      a.steps[1].tracking = { h: { tilt: move(null) } };
      if (scope === 'list') a.assertAll = true;
      else a.steps[1].assert = scope === 'step' ? 'all' : { fixtures: { h: 'all' } };
      validateShow(s);
      go(a, 0);
      go(b, 0.1);
      expect(render(0.2).output.pan).toBe(4);
      expect(render(0.75).output).toMatchObject({ pan: 20, tilt: 5 });
      expect(render(0.75).bar[0]).toBe(scope === 'fixture' ? 0 : 255);
    }
  });
  it('retargets stored Assert references and prunes them on fixture removal', () => {
    const { a, s } = setup();
    const q = a.steps[1];
    q.assert = { fixtures: { b: ['cell:2:level'] } };
    validateShow(s);
    remapFixtureTiming(q, (id) => [id + '1', id + '2']);
    expect(q.assert).toEqual({ fixtures: { b1: ['cell:2:level'], b2: ['cell:2:level'] } });
    removeFixtureTiming(q, 'b1');
    removeFixtureTiming(q, 'b2');
    expect(q.assert).toBeUndefined();
    for (const invalid of [
      { fixtures: { b: ['cell:5:level'] } },
      { parts: [99] },
      { fixtures: { gone: 'all' } },
      { parts: [] },
      { fixtures: {} },
      'yes',
    ]) {
      q.assert = invalid as Cue['assert'];
      expect(() => validateShow(s)).toThrow(/Assert/);
    }
    delete q.assert;
    s.cues[0].assert = 'all';
    expect(() => validateShow(s)).toThrow(/Assert/);
  });
  it('uses all eight ordered classes, while protecting blackout and fixture levels', () => {
    const modes = Object.keys(priorityNames) as PriorityClass[];
    for (const [i, mode] of modes.slice(1).entries()) {
      const { a, b, go, s, render } = setup();
      a.priorityClass = mode;
      a.trackingPriority = 0;
      b.priorityClass = modes[i];
      b.trackingPriority = 100;
      a.steps[0].tracking = { h: { pan: move(12) }, b: { level: move(0.2) } };
      b.steps[0].tracking = { h: { pan: move(4) }, b: { level: move(0.8) } };
      validateShow(s);
      go(a, 0);
      go(b, 1);
      expect(render(1).output.pan).toBe(12);
      expect(render(1).bar[0]).toBe(51);
      expect(render(1, { blackout: true }).bar.every((v) => !v)).toBe(true);
    }
  });
  it('maxes intensity per cell after HTP masters and arbitrates color by latest move', () => {
    const { a, b, rack, render, s, go } = setup();
    a.priorityClass = b.priorityClass = 'htp';
    a.trackingPriority = 99;
    a.steps[0].tracking = { b: { level: move(0.8), color: move('#00ff00') } };
    b.steps[0].tracking = { b: { 'cell:2:level': move(0.6), color: move('#0000ff') } };
    go(a, 0);
    go(b, 1);
    expect(render(1).bar.slice(0, 6)).toEqual([0, 0, 204, 0, 0, 204]);
    rack.change(a, 'level', 2, s.bpm, 0.5);
    expect(render(2).bar.slice(0, 6)).toEqual([0, 0, 102, 0, 0, 153]);
    rack.change(b, 'off', 3, s.bpm);
    expect(render(3).bar.slice(0, 6)).toEqual([0, 102, 0, 0, 102, 0]);
  });
  it('does not drop a stronger HTP source at the start of its fade after a weaker source starts', () => {
    const { a, b, go, render } = setup();
    a.priorityClass = b.priorityClass = 'htp';
    a.steps[0].tracking = { b: { level: move(0.8) } };
    a.steps[1].tracking = { b: { level: move(0.9) } };
    a.steps[1].fade = 2;
    b.steps[0].tracking = { b: { level: move(0.6) } };
    go(a, 0);
    go(b, 1);
    go(a, 2);
    expect([2, 3, 4].map((t) => render(t).bar[0])).toEqual([204, 217, 230]);
  });
  it('crossfades only contested pixels on a fixture-wide Assert and freezes a partial takeover', () => {
    const { a, b, go, render } = setup();
    a.steps[0].tracking = { b: { level: move(0.8) } };
    a.steps[1].assert = 'all';
    a.steps[1].fade = 2;
    a.steps[2].fade = 1;
    b.steps[0].tracking = { b: { 'cell:2:level': move(0.2) } };
    go(a, 0);
    go(b, 1);
    go(a, 2);
    expect(render(2).bar.slice(0, 6)).toEqual([204, 0, 0, 51, 0, 0]);
    expect(render(3).bar.slice(0, 6)).toEqual([204, 0, 0, 128, 0, 0]);
    go(a, 3);
    expect(render(3).bar[3]).toBe(128);
    expect(render(4).bar[3]).toBe(204);
  });
  it('preserves ownership at fast recorded zero crossings and reverses accurately on seek', () => {
    const { a, b, rack, s, render } = setup();
    a.priorityClass = b.priorityClass = 'normal';
    a.steps[0].tracking = { b: { level: move(0.8) } };
    b.steps[0].tracking = { b: { level: move(0.2) } };
    const rec = new TakeRecorder(0);
    a.steps[1].fade = 2;
    a.steps[1].tracking = { b: { color: move('#FF0000') } };
    rec.append(0, a, 'go');
    rec.append(1, b, 'go');
    rec.append(2, a, 'level', 0);
    rec.append(2.01, a, 'level', 0.5);
    rec.append(3, a, 'go');
    s.take = rec.events;
    const at = (t: number) => render(t, { executors: rack.read(s, t) }).bar[0];
    expect([at(2), at(2.01), at(1.5), at(2.01)]).toEqual([51, 128, 51, 128]);
    expect([at(3), at(4), at(5)]).toEqual([128, 128, 128]);
  });
  it('fades soft masters over the existing level and scales hard masters absolutely, including seek', () => {
    for (const hard of [false, true]) {
      const { s, a, b, rack, render } = setup();
      a.priorityClass = b.priorityClass = 'normal';
      if (hard) a.hardLtp = true;
      a.steps[0].tracking = { b: { level: move(1) } };
      b.steps[0].tracking = { b: { level: move(0.5) } };
      a.level = 0;
      s.take = [
        { at: 0, executor: a.id, action: 'go' },
        { at: 0.2, executor: b.id, action: 'go' },
        { at: 1, executor: a.id, action: 'level', value: 0.5 },
        { at: 2, executor: a.id, action: 'level', value: 0 },
      ];
      validateShow(s);
      const at = (t: number) => render(t, { executors: rack.read(s, t) }).bar[0];
      expect([at(0.5), at(1), at(2), at(1)]).toEqual([128, hard ? 128 : 191, 128, hard ? 128 : 191]);
    }
  });
  it('snaps a factory wheel at the gobo clock, carries and releases independently of artwork', () => {
    const { s, a, rack, render, go, engine } = setup();
    const [first, next, last] = s.cues;
    first.tracking = { h: { fixedGobo: move('rivale-42:2'), gobo: move('dots') } };
    next.tracking = { h: { fixedGobo: move('rivale-42:5') } };
    next.fade = 1;
    next.transition = { individual: { h: { gobo: { start: 0.8, end: 0.8, ease: 'hold' } } } };
    a.steps[0].tracking = { h: { fixedGobo: move('rivale-42:9') } };
    validateShow(s);
    const patch = buildPatch(s.fixtures);
    const slot = () => encodeDmx(patch, engine.frame.rgb, false, engine.outputAim)[10 + 23];
    render(0);
    expect(slot()).toBe(24);
    render(1, { previous: first, cue: next, mix: 0.79 });
    expect(slot()).toBe(24);
    render(1, { previous: first, cue: next, mix: 0.8 });
    expect(slot()).toBe(54);
    go(a, 2);
    expect(render(2, { cue: last }).preview.gobo).toBe('dots');
    expect(slot()).toBe(94);
    rack.change(a, 'off', 3, s.bpm);
    render(3, { cue: last });
    expect(slot()).toBe(54);
    last.tracking = { h: { fixedGobo: move(null) } };
    render(3, { cue: last });
    expect(slot()).toBe(0);
    for (const token of ['rivale-65:9', 'rivale-42:255', '94']) {
      engine.outputAim.get('h')!.fixedGobo = token;
      expect(slot()).toBe(0);
    }
  });
  it('takes over at the visible pan and preserves the intermediate value across another GO and replay', () => {
    const { s, a, b, rack, render } = setup();
    a.steps[0].tracking = { h: { pan: move(30) } };
    b.steps[0].tracking = { h: { pan: move(-10) } };
    a.steps[1].tracking = { h: { pan: move(80) } };
    a.steps[2].tracking = { h: { pan: move(-25) } };
    a.steps[1].fade = a.steps[2].fade = 1;
    s.take = [
      { executor: a.id, action: 'go', at: 0 },
      { executor: b.id, action: 'go', at: 0.1 },
      { executor: a.id, action: 'go', at: 1 },
      { executor: a.id, action: 'go', at: 1.5 },
    ];
    const sample = (t: number) => render(t, { executors: rack.read(s, t) }).output.pan;
    expect([0.9, 1, 1.25, 1.5, 2, 2.5, 1.5].map(sample)).toEqual([-10, -10, 12.5, 35, 5, -25, 35]);
    a.steps[1].transition = { individual: { h: { pan: { start: 0.5, end: 1, ease: 'linear' } } } };
    expect([1, 1.49, 1.5, 2, 2.5, 1.5].map(sample)).toEqual([-10, -10, -10, -17.5, -25, -10]);
  });
  it('reserves each carried cell independently even after moving the parent or asserting', () => {
    const { s, a, b, rack, render, go } = setup();
    a.steps[0].tracking = { b: { 'cell:2:level': move(0.3), 'cell:2:color': move('#00ff00') } };
    a.steps[1].tracking = { b: { level: move(0.5), color: move('#0000ff') } };
    a.steps[2].tracking = { b: { 'cell:2:level': move(null), 'cell:2:color': move(null) } };
    b.steps[0].tracking = { b: { 'cell:2:level': move(0.8) } };
    go(a, 0);
    go(a, 1);
    expect(render(1).bar.slice(0, 6)).toEqual([0, 0, 128, 0, 77, 0]);
    go(b, 1.2);
    expect(render(1.2).bar.slice(3, 6)).toEqual([0, 204, 0]);
    rack.change(a, 'assert', 1.3, s.bpm);
    expect(render(1.3).bar.slice(3, 6)).toEqual([0, 77, 0]);
    go(a, 2);
    expect(render(2).bar.slice(3, 6)).toEqual([0, 0, 128]);
  });
  it('holds pan, tilt, zoom and wheel art across main cue recalls, with individual clocks', () => {
    const { s, render } = setup();
    const [q, next, last] = s.cues;
    expect(render(0, { cue: last }).preview).toMatchObject({ pan: -24, tilt: 6, zoom: 10, gobo: 'bars' });
    next.tracking = { h: { pan: move(48), zoom: move(30), gobo: move('dots') } };
    next.fade = 2;
    next.transition = {
      individual: {
        h: { pan: { start: 0, end: 0.5, ease: 'linear' }, zoom: { start: 0.5, end: 1, ease: 'linear' } },
      },
    };
    const mid = render(1, { cue: next, previous: q, mix: 0.5 });
    expect(mid.preview).toMatchObject({ pan: 48, tilt: 6, zoom: 10, gobo: 'dots' });
    expect(mid.output).toMatchObject({ pan: 48, tilt: 6, zoom: 10 });
    expect(render(4, { cue: last }).output).toMatchObject({ pan: 48, tilt: 6, zoom: 30 });
  });
  it('does not let a GO on another axis, a block or a recalled layer steal pan', () => {
    const { a, b, render, go, rack, s } = setup();
    a.steps[0].tracking = { h: { pan: move(30), gobo: move('petals') } };
    a.steps[1].tracking = { h: { tilt: move(-15), pan: { ...move(30), kind: 'block' } } };
    a.steps[2].tracking = { h: { pan: move(null) } };
    b.steps[0].tracking = { h: { pan: move(-10), zoom: move(23) } };
    validateShow(s);
    go(a, 0);
    go(b, 0);
    go(a, 0.2);
    expect(render(0.2).preview).toMatchObject({ pan: -10, tilt: -15, zoom: 23, gobo: 'petals' });
    rack.change(a, 'assert', 0.2, s.bpm);
    expect(render(0.2).output).toMatchObject({ pan: 30, tilt: -15, zoom: 23 });
    go(a, 0.3);
    expect(render(0.3).preview.pan).toBe(-10);
    rack.change(b, 'off', 1, s.bpm);
    expect(render(1).preview).toMatchObject({ pan: -24, tilt: -15, zoom: 10, gobo: 'petals' });
    rack.change(a, 'off', 2, s.bpm);
    expect(render(2).preview).toMatchObject({ pan: -24, tilt: 6, zoom: 10, gobo: 'bars' });
  });
  it('blends a higher priority owner on release and replays Assert deterministically after a seek', () => {
    const { a, b, render, rack, s } = setup();
    a.steps[0].tracking = { h: { pan: move(20) } };
    b.steps[0].tracking = { h: { pan: move(40) } };
    a.trackingPriority = 90;
    a.release = 1;
    s.take = [
      { executor: a.id, action: 'go', at: 0 },
      { executor: b.id, action: 'go', at: 0.1 },
      { executor: b.id, action: 'assert', at: 0.2 },
      { executor: a.id, action: 'off', at: 1 },
    ];
    const sample = (t: number) => render(t, { executors: rack.read(s, t) }).output.pan;
    validateShow(s);
    expect([sample(0.3), sample(1.5), sample(2), sample(0.3)]).toEqual([20, 30, 40, 20]);
    a.trackingPriority = 50;
    expect(sample(0.15)).toBe(40);
    s.take = [...s.take, { executor: a.id, action: 'assert' as const, at: 0.4 }].sort((u, v) => u.at - v.at);
    expect([sample(0.5), sample(0.15), sample(0.5)]).toEqual([20, 40, 20]);
  });
  it('does not leak a cell through the shared lookup table, with and without a stack', () => {
    const { s, render } = setup(20000);
    for (const stacked of [false, true]) {
      if (stacked) s.cues[0].layers.push(makeLayer({ blend: 'add' }));
      s.cues[0].tracking = {
        b: {
          level: move(0),
          color: move('#FF0000'),
          'cell:999:level': move(0.4),
          'cell:1000:level': move(0.8),
          'cell:1000:color': move('#008080'),
        },
      };
      const { bar } = render(1);
      expect(bar.slice(997 * 3, 1001 * 3)).toEqual([0, 0, 0, 102, 0, 0, 0, 204, 204, 0, 0, 0]);
      expect(bar.filter(Boolean)).toHaveLength(3);
    }
  });
  it('separates emitter owners on black, preserves sibling cells, and honors faders and blackout', () => {
    const { a, b, s, render, rack, go } = setup();
    s.cues[0].tracking = { b: { level: move(0), color: move('#00ff00') } };
    a.steps[0].tracking = { b: { 'cell:2:color': move('#0000ff') } };
    b.steps[0].tracking = { b: { 'cell:2:level': move(0.8), 'cell:3:level': move(0.4) } };
    go(a, 0);
    expect(render(0).bar.some(Boolean)).toBe(false);
    go(b, 0.1);
    expect(render(0.1).bar).toEqual([0, 0, 0, 0, 0, 204, 0, 102, 0, 0, 0, 0]);
    rack.change(b, 'level', 0.2, s.bpm, 0.5);
    expect(render(0.2).bar.slice(3, 9)).toEqual([0, 0, 102, 0, 51, 0]);
    expect(render(0.3, { blackout: true }).bar.some(Boolean)).toBe(false);
  });
  it('timestamps a chase by its source step, returning control on a timed release', () => {
    const { a, b, go, render } = setup();
    a.mode = 'loop';
    a.steps[0].tracking = { h: { pan: move(16) } };
    a.steps[1].tracking = { h: { zoom: move(30) } };
    a.steps[2].tracking = { h: { pan: move(60) } };
    a.steps[2].fade = 0.5;
    b.steps[0].tracking = { h: { pan: move(8) } };
    go(a, 0);
    go(b, 0.25);
    expect(render(0.8).preview).toMatchObject({ pan: 8, zoom: 30 });
    expect(render(1.5).preview).toMatchObject({ pan: 16, zoom: 10 });
  });
  it('rejects invalid priorities and assertions targeting legacy snapshots', () => {
    const { a, s } = setup();
    a.trackingPriority = 101;
    expect(() => validateExecutors(s)).toThrow();
    delete a.trackingPriority;
    s.take = [{ at: 0, action: 'assert', executor: a.id }];
    expect(() => validateExecutors(s)).toThrow();
  });
  it('round trips a recorded take through the standalone player, DMX and virtual receiver at 40 Hz', () => {
    const { s, a, b } = setup(120);
    a.steps[0].tracking = {
      h: {
        pan: move(32),
        tilt: move(22),
        zoom: move(15),
        gobo: move('dots'),
        fixedGobo: move('rivale-42:4'),
      },
    };
    b.steps[0].tracking = { b: { 'cell:111:level': move(0.4), 'cell:111:color': move('#0000ff') } };
    s.take = [
      { at: 0, action: 'go', executor: a.id },
      { at: 1, action: 'go', executor: b.id },
      { at: 3, action: 'assert', executor: a.id },
      { at: 4, action: 'off', executor: b.id },
    ];
    const images: number[][] = [];
    const report = rehearseRig(
      { plan: { show: s, audio: 'clock', mode: 'timeline', sensitivity: 1 } },
      undefined,
      (bytes, tick) => {
        if ([0, 80, 200].includes(tick)) images.push(Array.from(bytes.slice(382, 385)));
      },
    );
    expect(images).toEqual([
      [255, 0, 0],
      [0, 0, 102],
      [255, 0, 0],
    ]);
    expect(report).toMatchObject({
      frames: 240,
      wheelSamples: 240,
      zoomSamples: 240,
      mismatches: [],
      darkErrors: 0,
      positionErrors: 0,
      lostFrames: 6,
    });
  });
});
