import { describe, expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { nextRecall } from '../cueStack';
import { ShowEngine, type Playback } from '../engine';
import { makeExecutor } from '../executorDesign';
import {
  focusPathAim,
  sampleFocusPath,
  validateFocusPath,
  type FocusKey,
  type FocusPath,
} from '../focusPath';
import { axes, along, pointAim, type Aim, type Point } from '../heads';
import { validateShow, type Fixture, type Venue } from '../model';
import { buildPatch } from '../patch';
import { PlayerCore } from '../playerCore';
import { preflight } from '../preflight';
import { createShow, fixture, makeLayer } from '../presets';

const room: Venue = { width: 20, height: 10, depth: 10 };
const key = (
  time: number,
  x: number,
  depth = 0.3,
  y = 0.9,
  curve: FocusKey['curve'] = 'smooth',
): FocusKey => ({ time, x, y, depth, curve });
const path = (...keys: FocusKey[]): FocusPath => ({
  active: true,
  keys: keys.length ? keys : [key(0, 0.22), key(2, 0.8)],
});

function rig() {
  const show = createShow('blank');
  show.master = show.levels.truss = 1;
  show.venue = { ...room };
  const head = fixture('moving_head', 'truss', 0.5, 0.1, 0.72, { id: 'lamp', pan: 13, tilt: 23 });
  show.fixtures = [head];
  show.cues = show.cues.slice(0, 4);
  for (const [i, c] of show.cues.entries()) {
    c.time = i * 4;
    c.layers = [makeLayer({ effect: 'solid', level: 1, signal: 'off', movement: 'hold', focusPath: path() })];
    c.fade = 0;
    c.focus = {};
  }
  show.duration = 16;
  validateShow(show);
  const [cue, next, third] = show.cues;
  const engine = new ShowEngine();
  engine.prepare(show.fixtures);
  function run(time: number, opts: Partial<Playback> = {}) {
    const preview = engine.render({
      show,
      cue,
      time,
      mix: 1,
      blackout: false,
      audio: EMPTY_AUDIO_ANALYSIS,
      ...opts,
    });
    return {
      rgb: [...preview.rgb.get(head.id)!],
      pose: preview.aim.get(head.id)!,
      physical: engine.outputAim.get(head.id)!,
    };
  }
  const check = () => preflight(show, buildPatch(show.fixtures));
  return { show, cue, next, third, head, layer: cue.layers[0], run, check };
}

function expectHit(f: Fixture, v: Venue, aim: Aim, target: Point) {
  const length = Math.hypot(
    (target.x - f.x) * v.width,
    (target.y - f.y) * v.height,
    (target.depth - f.depth) * v.depth,
  );
  const p = along(f, v, axes(f, aim).ray, length);
  expect(p.x).toBeCloseTo(target.x, 8);
  expect(p.y).toBeCloseTo(target.y, 8);
  expect(p.depth).toBeCloseTo(target.depth, 8);
}

describe('Stage-relative focus path', () => {
  it('requires complete marks on a strictly ordered local clock, including dormant paths and playback steps', () => {
    for (const bad of [
      null,
      { active: 'yes', keys: path().keys },
      { active: true, keys: [] },
      path(key(0.01, 0.5), key(1, 0.5)),
      path(key(0, 0.2), key(0.009, 0.2)),
      path(key(0, 0.2), key(3601, 0.2)),
      path(key(0, 0.5), key(1, 1.01)),
      path(key(0, 0.5), key(1, 0.6, NaN)),
      path(key(0, 0.5), key(1, 0.6, 0.45, -0.3)),
      path(...Array.from({ length: 129 }, (_, i) => key(i, 0.5))),
      { active: true, keys: [key(0, 0.3), { ...key(2, 0.2), curve: 'bad' }] },
      { active: true, keys: [key(0, 0.3), { ...key(2, 0.2), extra: true }] },
    ])
      expect(() => validateFocusPath(bad)).toThrow();
    validateFocusPath(path(key(0, 0.2), key(3599.99, 0.3), key(3600, 1)));
    const { show, layer, cue } = rig();
    layer.focusPath = { ...path(key(0, 0.5)), active: false };
    expect(() => validateShow(show)).toThrow(/marks/);
    layer.focusPath = path();
    show.executors = [makeExecutor(1, [cue])];
    const copy = validateShow(JSON.parse(JSON.stringify(show)));
    expect(copy.cues[0].layers[0].focusPath).toEqual(layer.focusPath);
    copy.executors![0].steps[0].layers[0].focusPath!.keys[0].time = 1;
    expect(() => validateShow(copy)).toThrow();
  });
  it('interpolates smoothly through uneven timestamps, stops on extrema and never leaves the adjacent marks', () => {
    const p = path(key(0, 0.04, 0.5), key(0.1, 0.32, 0.15), key(2.6, 0.4, 0.86), key(4.5, 0.9, 0.02));
    const derivative = (t: number, d: number) => (sampleFocusPath(p, t + d).x - sampleFocusPath(p, t).x) / d;
    expect(derivative(0.1, -1e-7)).toBeCloseTo(derivative(0.1, 1e-7), 4);
    expect(derivative(0.1, 1e-7)).toBeGreaterThan(0);
    expect(derivative(0, 1e-7)).toBeCloseTo(0, 4);
    for (let i = 1; i < p.keys.length; i++) {
      const a = p.keys[i - 1],
        b = p.keys[i];
      for (let j = 0; j <= 64; j++) {
        const pos = sampleFocusPath(p, a.time + ((b.time - a.time) * j) / 64);
        for (const axis of ['x', 'depth', 'y'] as const) {
          expect(pos[axis]).toBeGreaterThanOrEqual(Math.min(a[axis], b[axis]));
          expect(pos[axis]).toBeLessThanOrEqual(Math.max(a[axis], b[axis]));
        }
      }
    }
  });
  it('uses the leaving mark curve, including precise holds and clamping', () => {
    const p = path(key(0, 0.1, 0.2, 0.9, 'hold'), key(1, 0.5, 0.3, 0.6, 'linear'), key(5, 0.9, 0.7, 0.8));
    expect(sampleFocusPath(p, -4).x).toBe(0.1);
    expect(sampleFocusPath(p, 0.99).x).toBe(0.1);
    expect(sampleFocusPath(p, 1 - 1e-11).x).toBe(0.5);
    expect(sampleFocusPath(p, 2).x).toBeCloseTo(0.6);
    expect(sampleFocusPath(p, 999)).toEqual({ x: 0.9, depth: 0.7, y: 0.8 });
  });
  it.each([
    path(key(0, 0.7, 0.25), key(2, 0.7, 0.7)),
    path(key(0, 0.3, 0.7), key(1, 0.35, 0.5), key(2, 0.3, 0.32)),
    path(key(0, 0.4, 0.5), key(2, 0.6, 0.5)),
    path(key(0, 0.5, 0.25), key(1, 0.5, 0.5), key(2, 0.5, 0.75)),
    path(key(0, 0.35, 0.35), key(2, 0.65, 0.65)),
    path(key(0, 0.54, 0.3), key(1, 0.75, 0.32), key(2, 0.75, 0.78), key(3, 0.44, 0.8)),
  ])('keeps the rays on the path and avoids a pan flip at a depth crossing %#', (p) => {
    const f = fixture('moving_head', 'truss', 0.5, 0.1, 0.5, { pan: 42 });
    let last: Aim | undefined;
    const end = p.keys.at(-1)!.time;
    const final = focusPathAim(f, room, p, end);
    for (let i = 0; i <= 200; i++) {
      const t = (end * i) / 200;
      const aim = focusPathAim(f, room, p, t)!;
      expectHit(f, room, aim, sampleFocusPath(p, t));
      if (last) expect(Math.abs(aim.pan - last.pan)).toBeLessThan(15);
      last = aim;
    }
    expect(last).toEqual(final);
  });
  it('identifies an impossible winding even where each stationary point alone is reachable', () => {
    const f = fixture('moving_head', 'truss', 0.5, 0.1, 0.5);
    const p = path(key(0, 0.3, 0.3), key(1, 0.75, 0.32), key(2, 0.75, 0.78), key(3, 0.44, 0.8));
    expect(p.keys.every((k) => pointAim(f, room, k))).toBe(true);
    expect(p.keys.some((k) => !focusPathAim(f, room, p, k.time))).toBe(true);
  });
  it('re-solves in-place geometry and key edits, including a floor mount', () => {
    const f = fixture('moving_head', 'floor', 0.45, 0.93, 0.5);
    const p = path(key(0, 0.7, 0.22, 0.3), key(2, 0.7, 0.75, 0.4));
    const room2 = { ...room };
    for (const edit of [
      () => {},
      () => {
        p.keys[1].x = 0.25;
      },
      () => {
        f.x = 0.8;
      },
      () => {
        room2.width = 42;
      },
      () => {
        f.depth = 0.95;
      },
    ]) {
      edit();
      const fresh = focusPathAim({ ...f }, room2, structuredClone(p), 1.8)!;
      expect(focusPathAim(f, room2, p, 1.8)).toEqual(fresh);
      expectHit(f, room2, fresh, sampleFocusPath(p, 1.8));
    }
    f.enabled = false;
    expect(focusPathAim(f, room2, p, 1)).toBeUndefined();
  });
});

describe('Cue and player path playback', () => {
  it('preserves cue focus, fixture masks, the house boundary, and top path ownership', () => {
    const { cue, layer, head, run } = rig();
    const start = layer.focusPath!.keys[0];
    const top = makeLayer({ movement: 'hold', mask: [head.id] });
    cue.layers.unshift(top);
    expectHit(head, room, run(0).physical, start);
    top.focusPath = path(key(0, 0.6), key(2, 0.9));
    expectHit(head, room, run(0).physical, top.focusPath.keys[0]);
    top.mask = [];
    expectHit(head, room, run(0).physical, start);
    cue.focus.lamp = { pan: 25, tilt: 12 };
    expect(run(1).physical).toMatchObject(cue.focus.lamp);
    cue.focus = {};
    layer.focusPath!.active = false;
    expect(run(1).physical).toMatchObject({ pan: head.pan, tilt: head.tilt });
    layer.focusPath!.active = true;
    layer.movement = 'canopy';
    expect(run(1).physical).toMatchObject({ pan: head.pan, tilt: head.tilt });
    expect(run(1).pose.pan).not.toBe(head.pan);
  });
  it('runs independently on main, previous and executor clocks, retaining intensity and beam optics', () => {
    const { cue, next, head, run, layer } = rig();
    layer.iris = 0.38;
    const a = run(33, { cueAge: 0.35 });
    expectHit(head, room, a.physical, sampleFocusPath(layer.focusPath!, 0.35));
    expect(a.pose).toEqual(a.physical);
    expect(a.physical.iris).toBe(0.38);
    const b = run(33, { cue: next, cueAge: 1.69 });
    const mixed = run(33, { previous: cue, cue: next, mix: 0.5, previousAge: 0.35, cueAge: 1.69 });
    expect(mixed.physical.pan).toBeCloseTo((a.pose.pan + b.pose.pan) / 2);
    expect(mixed.pose.tilt).toBeCloseTo((a.pose.tilt + b.pose.tilt) / 2);
    const bus = {
      cue: next,
      time: 55,
      cueAge: 1.69,
      mix: 1,
      level: 1,
      blend: 'replace' as const,
      motion: true,
    };
    expect(run(33, { cueAge: 0.35, executors: [bus] }).pose.pan).toBeCloseTo(b.pose.pan);
    expect(run(33, { cueAge: 0.35, executors: [{ ...bus, motion: false }] }).pose.pan).toBeCloseTo(
      a.pose.pan,
    );
    const rgb = a.rgb;
    layer.focusPath = undefined;
    expect(run(33, { cueAge: 0.35 }).rgb).toEqual(rgb);
  });
  it('leaves ordinary motion unchanged on an RGB-only spot when the rig uses a focus path', () => {
    const { head, layer, run, check } = rig();
    head.kind = 'spot';
    head.profile = 'rgb';
    layer.movement = 'wave';
    const active = run(0.7);
    expect(focusPathAim(head, room, layer.focusPath!, 0)).toBeUndefined();
    expect(check().some((i) => i.title === 'Focus path has no available heads')).toBe(true);
    layer.focusPath!.active = false;
    expect(run(0.7)).toEqual(active);
  });
  it('lands a motor timing part at the path position due at the end of the base fade', () => {
    const { cue, next, show, head, run } = rig();
    next.fade = 2;
    next.transition = {
      landPosition: true,
      parts: [
        {
          number: 1,
          name: 'Motor lead',
          fixtures: [head.id],
          lanes: ['position'],
          delay: 0,
          duration: 1,
          ease: 'linear',
        },
      ],
    };
    validateShow(show);
    const early = run(93, { cue: next, previous: cue, mix: 0.6, cueAge: 1.2 });
    expectHit(head, room, early.physical, next.layers[0].focusPath!.keys[1]);
    expect(early.physical).toEqual(early.pose);
  });
  it('starts an interrupted GO from the last blended position on both buses', () => {
    const { cue, next, third, run } = rig();
    const recall = nextRecall(undefined, 0, 1.7);
    next.fade = third.fade = 1;
    const lit = run(8.4, { cue: next, previous: cue, previousAge: 2.1, cueAge: 0.4, mix: 0.4, recall });
    const go = run(8.4, {
      cue: third,
      previous: next,
      cueAge: 0,
      mix: 0,
      recall: nextRecall(recall, 1, 0.4),
    });
    expect(go.pose).toEqual(lit.pose);
    expect(go.physical).toEqual(lit.physical);
  });
  it('prepares the opening path mark in black at the future cue age zero', () => {
    const { show, next, third, head, run } = rig();
    next.layers[0].mask = [];
    third.marks = { lamp: { mode: 'early', duration: 1, settle: 0.2, delay: 0, lanes: ['pan', 'tilt'] } };
    validateShow(show);
    const dark = run(7.7, { cue: next });
    expect(dark.rgb).toEqual([0, 0, 0]);
    expectHit(head, room, dark.physical, third.layers[0].focusPath!.keys[0]);
    expect(run(8, { cue: third }).pose).toEqual(dark.pose);
  });
  it.each(['timeline', 'stack'] as const)('drives detached %s playback without the editor', (mode) => {
    const { show, head, layer } = rig();
    const player = new PlayerCore(show, mode, () => EMPTY_AUDIO_ANALYSIS);
    player.command('go', 0);
    const first = player.tick(0).aim.get(head.id)!;
    expectHit(head, room, first, layer.focusPath!.keys[0]);
    // Give the simulated motor time to settle before comparing to the final mark.
    for (let i = 1; i <= 220; i++) player.tick((i * 1000) / 60);
    expectHit(head, room, player.tick(3700).aim.get(head.id)!, layer.focusPath!.keys[1]);
  });
  it('reports unavailable, overridden, shadowed, interrupted and disarmed focus paths', () => {
    const { show, cue, layer, head, check } = rig();
    layer.focusPath = path(key(0, 0.3), key(5, 0.65, 0.8, 0.01));
    cue.layers.push(makeLayer({ focusPath: path() }));
    show.executors = [makeExecutor(5, [cue])];
    const issues = () => check().map((i) => i.title);
    expect(issues()).toEqual(
      expect.arrayContaining([
        'Unreachable focus path',
        'Overlapping focus paths',
        'Focus path extends past the cue',
        'Playback motion is off',
      ]),
    );
    expect(check().find((i) => i.title === 'Unreachable focus path')).toMatchObject({
      cueIndex: 0,
      fixtureIndex: 0,
    });
    cue.focus[head.id] = { pan: 30, tilt: 14 };
    expect(issues()).toContain('Individual focus takes precedence');
    expect(issues()).not.toContain('Unreachable focus path');
  });
});
