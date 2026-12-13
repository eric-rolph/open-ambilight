import { describe, expect, it } from 'vitest';
import { applyCueCommand } from '../cueCommands';
import { validateShow, type Show } from '../model';
import { createShow, makeLayer } from '../presets';
import { assistantExamples } from '../assistantExamples';

function run(show: Show, line: string, active = 0, layer = 0) {
  const result = applyCueCommand(show, line, active, layer);
  expect(result?.title).toBeTruthy();
  expect(result?.detail).toBeTruthy();
  validateShow(show);
  return result!;
}

describe('Assistant cue timeline', () => {
  it('programs incoming stack triggers without shifting cues or sharing rules', () => {
    const s = createShow();
    const original = structuredClone(s);
    expect(run(s, 'cue 2-4 trigger time 3.5').cueIndex).toBe(1);
    expect(s.cues.slice(1, 4).map((c) => c.trigger)).toEqual(Array(3).fill({ kind: 'time', value: 3.5 }));
    expect(s.cues[1].trigger).not.toBe(s.cues[2].trigger);
    run(s, 'cue 3 trigger follow .5');
    expect(s.cues[2].trigger).toEqual({ kind: 'follow', value: 0.5 });
    run(s, 'cue 4 trigger beats 8');
    expect(s.cues[3].trigger).toEqual({ kind: 'beats', value: 8 });
    for (const signal of ['kick', 'snare', 'hat', 'bass']) {
      run(s, 'cue current trigger hit ' + signal + ' 65.5%', 3);
      expect(s.cues[3].trigger).toEqual({ kind: 'hit', signal, value: 65.5 });
    }
    expect(run(s, 'cue 1 trigger follow 0').detail).toContain('manual GO');
    expect(s.cues[0].trigger).toEqual({ kind: 'follow', value: 0 });
    for (const edge of [
      'time 0.05',
      'time 7200',
      'follow 7200',
      'beats 0.125',
      'beats 1024',
      'hit kick 1%',
      'hit bass 100%',
    ])
      run(s, 'cue 2 trigger ' + edge);
    run(s, 'cue all trigger go');
    expect(s.cues.every((cue) => !Object.hasOwn(cue, 'trigger'))).toBe(true);
    expect(s).toEqual(original);
  });

  it('rejects malformed conditions and runtime actions before editing the first selected cue', () => {
    const s = createShow();
    const original = structuredClone(s);
    for (const action of [
      'go',
      'fire',
      'trigger',
      'trigger go now',
      'trigger time 0.049',
      'trigger time 7201',
      'trigger follow -0.5',
      'trigger follow 7200.01',
      'trigger beats .124',
      'trigger beats 1025',
      'trigger hit kick 0%',
      'trigger hit hat 101%',
      'trigger hit snare 65',
      'trigger hit treble 90%',
      'trigger time 1e2',
      'trigger time 10; go',
      'trigger hit kick 65% then launch',
      'trigger time 2 beats',
    ]) {
      expect(() => applyCueCommand(s, 'cue 2-4 ' + action, 0, 0), action).toThrow();
      expect(s).toEqual(original);
    }
  });

  it('uses one-based command values, preserves opening and resolves precise clock/beat positions', () => {
    const s = createShow();
    s.bpm = 120;
    expect(run(s, 'cue 3 rename First drop').cueIndex).toBe(2);
    run(s, 'cue current move 0:24.500', 2);
    run(s, 'cue 2 shift -0.25');
    run(s, 'cue 3 note House');
    run(s, 'cue 3 fade 1 beat');
    expect(s.cues[1].time).toBe(14.75);
    expect(s.cues[2]).toMatchObject({ name: 'First drop', time: 24.5, notes: 'House', fade: 0.5 });
    run(s, 'cue 2-3 shift by +2 beats');
    expect(s.cues.slice(1, 3).map((c) => c.time)).toEqual([15.75, 25.5]);
    run(s, 'cue 3 hold 4 bars');
    expect(s.cues[3].time).toBe(33.5);
    run(s, 'cue 2 move to 20 seconds');
    expect(s.cues[1].time).toBe(20);
    run(s, 'cue 2-4 fade .75');
    expect(s.cues.slice(1, 4).every((c) => c.fade === 0.75)).toBe(true);
    expect(run(s, 'cue 3 remove').cueIndex).toBe(2);
    expect(s.cues[2].time).toBe(33.5);
  });
  it('deep-copies cues and layers including masks, role, focus and independent identities', () => {
    const s = createShow();
    run(s, 'cue 2 layer 1 fixtures 2-4');
    run(s, 'cue 2 focus fixtures 2-4 pan -20 tilt 15');
    const old = s.cues[1];
    const selected = run(s, 'cue 2 duplicate 0:25');
    const copy = s.cues[2];
    expect(selected.cueIndex).toBe(2);
    expect(copy.id).not.toBe(old.id);
    expect(copy.layers.every((l, i) => l.id !== old.layers[i].id)).toBe(true);
    expect(copy.layers[0].mask).toEqual(s.fixtures.slice(1, 4).map((f) => f.id));
    expect(copy.layers[0].mask).not.toBe(old.layers[0].mask);
    expect(copy.focus).toEqual(old.focus);
    expect(copy.focus).not.toBe(old.focus);
    run(s, 'cue 3 clear focus fixtures 2');
    expect(copy.focus[s.fixtures[1].id]).toBeDefined();
    expect(s.cues[2].focus[s.fixtures[1].id]).toBeUndefined();
    expect(s.cues[2].focus[s.fixtures[2].id]).toEqual({ pan: -20, tilt: 15 });
    run(s, 'cue 3 clear focus');
    expect(s.cues[2].focus).toEqual({});
    expect(Object.keys(old.focus)).toHaveLength(3);
    run(s, 'cue 2 note Original notes');
    run(s, 'insert cue at 0:20.125 Lights up');
    const added = s.cues[2];
    expect(added).toMatchObject({ name: 'Lights up', time: 20.125, notes: '', fade: 0 });
    expect(added.layers[0].mask).toEqual(old.layers[0].mask);
    expect(added.layers[0].colors).not.toBe(old.layers[0].colors);
    expect(added.focus).toEqual(old.focus);
  });
  it('subdivides at bar boundaries without overwriting existing cues or shifting an off-grid entrance', () => {
    const s = createShow();
    s.bpm = 120;
    const old = s.cues.slice();
    expect(run(s, 'insert cues every 5 bars').cueIndex).toBe(1);
    expect(s.cues.slice(0, 5).map((c) => c.time)).toEqual([0, 10, 15, 20, 30]);
    expect(s.cues.at(-1)?.time).toBe(110);
    expect(old.every((c) => s.cues.includes(c))).toBe(true);
    expect(s.cues[3].layers[0].speed).toBe(old[1].layers[0].speed);
    expect(() => run(s, 'insert cues every 5 bars')).toThrow();
  });
  it('matches the section label at the start of Director notes, exact cue names and quoted layer names', () => {
    const s = createShow();
    s.cues[0].notes = 'Drop · a first hit\nBuild · Story text';
    s.cues[1].notes = 'Opening · a new motif';
    s.cues[2].name = 'After intro';
    s.cues[0].layers[2].name = 'Lead · Night';
    s.cues[1].layers[0].name = 'Beam sweep';
    run(s, 'cue drop layer lead half speed');
    expect(s.cues[0].layers[2].speed).toBe(0.75);
    expect(s.cues[0].layers[0].speed).toBe(1);
    expect(s.cues[3].layers[0].speed).toBe(0.8);
    run(s, 'cue Intro layer "Beam sweep" mute');
    expect(s.cues.slice(0, 3).map((c) => c.layers[0].enabled)).toEqual([false, false, true]);
    run(s, 'cue "After intro" layer 1 rename Side fill');
    expect(s.cues[2].layers[0].name).toBe('Side fill');
  });
  it('supports group focus and protects special fixture IDs from prototype assignment', () => {
    const s = createShow();
    s.fixtures[0].id = '__proto__';
    const group = s.fixtures[0].group;
    run(s, `cue all focus fixtures ${group} pan -179.5 tilt 90`);
    for (const c of s.cues) {
      expect(Object.keys(c.focus)).toEqual(s.fixtures.filter((f) => f.group === group).map((f) => f.id));
      expect(Object.getPrototypeOf(c.focus)).toBe(Object.prototype);
      expect(c.focus['__proto__']).toEqual({ pan: -179.5, tilt: 90 });
    }
    run(s, 'cue 1 clear focus fixtures all');
    expect(s.cues[0].focus).toEqual({});
  });
});

describe('Assistant layer commands', () => {
  it('accepts the bundled creative examples and local planner vocabulary', () => {
    const pos = { cue: 0, layer: 0, fixture: 0 };
    for (const [, recipe] of assistantExamples(createShow(), pos).Looks) {
      const s = createShow();
      for (const line of recipe.split('\n')) run(s, line);
    }
    const show = createShow();
    for (const phrase of [
      'analogous',
      'complementary',
      'split complementary',
      'triadic',
      'jewel tones',
      'pastels',
      'monochromatic',
      'wash',
      'pulse',
      'sweep',
      'pixels',
      'pixel chase',
      'solid',
      'spark',
      'concert',
      'sound',
      'radial',
      'rainbow',
      'aurora',
      'tunnel',
      'cascade',
      'mirror',
      'vortex',
      'constellation',
      'impact',
      'marquee',
      'curtain',
      'blocks',
      'blinders',
      'tracer',
      'hold still',
      'fan',
      'circle',
      'figure eight',
      'ballyhoo',
      'wave',
      'cross',
      'pendulum',
      'diamond',
      'corkscrew',
      'opening fan',
      'scissors',
      'side sweep',
      'zipper',
      'searchlights',
      'tilt wave',
      'fly out',
      'kick',
      'snare',
      'treble',
      'bass',
      'mids',
      'hi hat',
      'volume',
      'audio off',
      'half speed',
      'double speed',
      'half brightness',
      'narrow beams',
      'wide beams',
      'gobo iris',
      'blend screen',
      'level 40%',
      'zoom 12°',
    ])
      run(show, 'cue current layer current ' + phrase);
  });
  it('adds, renames, duplicates, reorders, mutes, routes and removes individual layers', () => {
    const s = createShow();
    const c = () => s.cues[2];
    const added = run(s, 'cue 3 add layer truss Kick');
    expect(added.layerIndex).toBe(0);
    expect(c().layers[0]).toMatchObject({ name: 'Kick', target: 'truss' });
    run(s, 'cue 3 layer 1 rename Side lights');
    run(s, 'cue 3 layer 1 fixtures 2-4, 6');
    const duplicate = run(s, 'cue 3 layer 1 duplicate');
    expect(duplicate.layerIndex).toBe(1);
    const l = c().layers[1];
    expect(l.mask).toEqual([1, 2, 3, 5].map((i) => s.fixtures[i].id));
    expect(l.mask).not.toBe(c().layers[0].mask);
    expect(l.id).not.toBe(c().layers[0].id);
    expect(run(s, 'cue 3 layer 2 up').layerIndex).toBe(0);
    expect(c().layers[0].id).toBe(l.id);
    expect(run(s, 'cue 3 layer 1 down').layerIndex).toBe(1);
    run(s, 'cue current layer current mute', 2, 1);
    expect(c().layers[1].enabled).toBe(false);
    run(s, 'cue 3 layer 2 unmute');
    const route = run(s, 'cue 3 layer 2 target wings');
    expect(route.detail).toContain('fixture mask');
    expect(c().layers[1].enabled).toBe(true);
    expect(c().layers[1].target).toBe('wings');
    expect(c().layers[1].mask).toBeUndefined();
    run(s, 'cue 3 layer 2 remove');
    expect(c().layers[0]).toMatchObject({ name: 'Side lights', mask: l.mask });
    expect(c().layers).toHaveLength(5);
  });
  it('uses the revision parser with full instructions, preserves masked selections and skips them for groups', () => {
    const s = createShow();
    run(s, 'cue 1 layer 1 fixtures 2-3');
    run(s, 'cue all layer truss mute');
    expect(s.cues[0].layers[0].enabled).toBe(true);
    expect(s.cues[1].layers[0].enabled).toBe(false);
    run(s, 'cue 1 layer 1 teal and amber, half speed, opening fan');
    expect(s.cues[0].layers[0]).toMatchObject({
      colors: ['#02d2bc', '#ff970f', '#02d2bc'],
      target: 'truss',
      movement: 'canopy',
      speed: 0.5,
      mask: s.fixtures.slice(1, 3).map((f) => f.id),
    });
    run(s, 'cue 1 layer 1 level 50%, speed 1.25, gobo dots, blend screen, hi hat, pixel chase');
    expect(s.cues[0].layers[0]).toMatchObject({
      level: 0.5,
      speed: 1.25,
      gobo: 'dots',
      blend: 'screen',
      signal: 'hihatOnset',
      effect: 'pixels',
    });
    run(s, 'cue 1 layer 1 12.5% dimmer');
    expect(s.cues[0].layers[0].level).toBeCloseTo(0.4375);
    run(s, 'cue 2-3 layer all cyan and amber, 20% slower, 2 s fade');
    expect(s.cues[2].fade).toBe(2);
    expect(s.cues[1].layers.every((l) => l.colors[0] === '#05edff')).toBe(true);
    expect(s.cues[1].layers[0].speed).toBeCloseTo(0.6);
  });
  it('edits each palette from its own base hue', () => {
    const s = createShow();
    run(s, 'cue all layer 1 triadic');
    expect(s.cues[0].layers[0].colors).not.toEqual(s.cues[1].layers[0].colors);
    run(s, 'cue all layer 1 #00eeff and #001122');
    expect(s.cues.every((c) => c.layers[0].colors[1] === '#001122')).toBe(true);
  });
  it('never partially commits a bad range or overflowing operation', () => {
    const s = createShow();
    s.cues[1].layers = Array.from({ length: 24 }, () => makeLayer());
    s.cues[2].layers = [makeLayer()];
    const original = structuredClone(s);
    for (const line of [
      'cue 1-2 add layer all Crowd',
      'cue 1-2 layer 1 duplicate',
      'cue 1-3 layer 1 remove',
      'cue 1-3 layer 3 mute',
      'cue 2-3 shift 20',
      'insert cues every .01',
    ]) {
      expect(() => applyCueCommand(s, line, 0, 0), line).toThrow();
      expect(s).toEqual(original);
    }
  });
  it('rejects malformed, unsupported and ambiguous requests without changing the show', () => {
    const s = createShow();
    const original = structuredClone(s);
    for (const line of [
      'cue 0 rename Bad',
      'cue 1 shift 1',
      'cue all remove',
      'cue 3-2 shift -2',
      'cue 9 fade 4',
      'cue 7 move 120',
      'cue 3 move 0:61',
      'cue 3 move -1',
      'cue 3 move 0:24.50a',
      'cue 2 shift +1.2.3',
      'cue 3 duplicate 30',
      'cue 2 hold 0',
      'cue 7 hold 1',
      'cue 2 duplicate NaN',
      'cue 1 fade 121',
      'cue 1 fade 10foo',
      'cue 1 fade -2',
      'insert cue at 120',
      'insert cue at 0:60 Light',
      'insert cues every 0 beats',
      'cue 1-2 duplicate 48',
      'cue 2 note',
      'cue 2 rename ""',
      'cue 2 rename "Oops',
      'cue 3 erase',
      'cue 3 remove now',
      'cue Unknown layer 1 mute',
      'cue 2 add layer unknown X',
      'cue 1 layer 1 up',
      'cue 1 layer 4 down',
      'cue 3 layer 1 fixtures 0',
      'cue 3 layer 1 fixtures 1,',
      'cue 1 layer 1 target',
      'cue 1 layer 1 target all now',
      'cue 1 layer 1 mute all',
      'cue 1 layer all remove',
      'cue 2 layer 999 mute',
      'cue current layer 1 red, nonsense',
      'cue 1 layer 1 blue lights delete',
      'cue 1 layer 1 level 0.5watts',
      'cue 1 layer 1 half speed,',
      'cue 1 layer 1 red, speed -1',
      'cue 1 layer 1 not red',
      'cue 1 layer 1 teal and #123',
      'cue 1 focus fixtures 2 pan 200 tilt 3',
      'cue 1 focus fixtures 2 pan 20 tilt -95',
      'cue 1 focus fixtures 2 pan 30 15',
      'cue 1 layer 1 fade 20%',
      'cue 1 layer 1 zoom 500%',
      'cue 1 focus fixtures 2 pan 20 tilt 2 junk',
      'cue 1 rename Bad\ncue 2 remove',
    ])
      expect(() => applyCueCommand(s, line, 0, 0), line).toThrow();
    expect(s).toEqual(original);
    expect(applyCueCommand(s, 'master 80%', 0, 0)).toBeUndefined();
    expect(applyCueCommand(s, 'add 4 moving_head truss', 0, 0)).toBeUndefined();
    expect(applyCueCommand(s, 'fixtures truss tilt 12', 0, 0)).toBeUndefined();
    expect(applyCueCommand(s, 'cueboard', 0, 0)).toBeUndefined();
  });
});
