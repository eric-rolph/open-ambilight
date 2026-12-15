import { afterEach, describe, expect, it, vi } from 'vitest';
import { History } from '../history';
import { validateShow, type Show } from '../model';
import { buildPatch } from '../patch';
import { createShow } from '../presets';
import { applyRigCommand } from '../rigCommands';
import { touringModes } from '../touring';

function plan(...lines: string[]) {
  const show = createShow('blank');
  for (const line of lines) expect(applyRigCommand(show, line), line).toBeDefined();
  validateShow(show);
  if (show.fixtures.length) expect(buildPatch(show.fixtures).valid).toBe(true);
  return show;
}

function reject(show: Show, line: string, pattern?: RegExp) {
  const before = JSON.stringify(show);
  expect(() => applyRigCommand(show, line), line).toThrow(pattern);
  expect(JSON.stringify(show)).toBe(before);
}

describe('reviewable offline rig commands', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('changes fixture defaults independently and rejects mixed unsupported selections atomically', () => {
    const s = plan(
      'add 2 moving_head truss',
      'add 1 strip floor 120',
      'fixtures 1 frame trapezoid',
      'fixtures 2 frame diamond',
      'fixtures 1-2 blade top 0%, blade bottom angle -12',
    );
    expect(s.fixtures[0].framing).toEqual({
      cuts: [0, 0.245, 0.18, 0.245],
      angles: [0, -14, -12, 14],
      rotation: 0,
    });
    expect(s.fixtures[1].framing).toEqual({
      cuts: [0, 0.18, 0.18, 0.18],
      angles: [0, 0, -12, 0],
      rotation: 45,
    });
    for (const command of [
      'fixtures all frame box',
      'fixtures 1 frame box, iris 50%',
      'fixtures 1 frame cuts 1 2 3',
      'fixtures 1 blade left angle -31',
      'fixtures 2 frame rotate 90.1',
      'fixtures 2 frame rotate 20, frame rotate 10',
    ])
      reject(s, command);
  });
  it('supports each catalog mode, keeps factory assignments muted and appends after a padded universe', () => {
    const ids = touringModes().map((p) => p.catalog!);
    const s = plan(
      'venue 34 14 20 rock',
      'add 12 moving_head truss',
      'add 8 rivale-42 wings',
      'add 1 strip center 120',
      ...ids.map((id) => 'add 1 ' + id + ' rim'),
    );
    expect(s.venue).toEqual({ width: 34, height: 14, depth: 20, backdrop: 'rock' });
    expect(s.fixtures.slice(0, 12).every((f) => f.kind === 'moving_head' && f.enabled)).toBe(true);
    expect(s.fixtures[12]).toMatchObject({ dmxUniverse: 1, dmxChannel: 97, enabled: false });
    expect(s.fixtures[20]).toMatchObject({ kind: 'strip', ledCount: 120, dmxChannel: 433 });
    expect(s.fixtures[21].dmxUniverse).toBeGreaterThan(1);
    expect(s.fixtures.slice(21).map((f) => f.personality?.catalog)).toEqual(ids);
    expect(s.fixtures.slice(21).every((f) => !f.enabled)).toBe(true);
    expect(new Set(s.fixtures.map((f) => f.id)).size).toBe(s.fixtures.length);
    const small = plan('add 12 rivale-42 truss', 'add 1 lucius-43 truss');
    expect(small.fixtures[12]).toMatchObject({ dmxUniverse: 2, dmxChannel: 1 });
  });
  it('uses one-based selection, stage percentages and stable IDs across grouped edits', () => {
    const s = plan(
      'add 12 moving_head truss',
      'fixtures 1-12 group wings',
      'fixtures wings spread 10 90',
      'fixtures 2, 4-6 tilt -30',
      'fixtures 2 pan 20',
      'fixtures 2 zoom 12',
      'fixtures 2 focus 35%',
      'fixtures 2 rotation -90',
      'fixtures 2 pattern dots',
      'fixtures 1-12 name Key',
      'fixtures all circuit Front left',
      'fixtures wings watts 400',
      'fixtures all cable 8.5',
    );
    expect(s.fixtures[0]).toMatchObject({ x: 0.1, name: 'Key 1', tilt: 0 });
    expect(s.fixtures[11]).toMatchObject({ x: 0.9, name: 'Key 12' });
    expect(s.fixtures[1]).toMatchObject({
      pan: 20,
      tilt: -30,
      rotation: -90,
      zoom: 12,
      focusDistance: 0.35,
      gobo: 'dots',
      watts: 400,
      cable: 8.5,
      circuit: 'Front left',
    });
    expect(s.fixtures.filter((f) => f.tilt === -30)).toHaveLength(4);
    const before = s.fixtures[0];
    const result = applyRigCommand(s, 'fixtures 1 position 35 25 75');
    expect(result?.fixtureIndex).toBe(0);
    expect(s.fixtures[0]).toMatchObject({
      x: 0.35,
      y: 0.25,
      depth: 0.75,
      id: before.id,
      dmxChannel: before.dmxChannel,
    });
    expect(before.x).toBe(0.1);
  });
  it('places rows and partial grids without altering the other axes or patch', () => {
    const s = plan(
      'add 5 strip floor 12',
      'fixtures floor optic batten',
      'fixtures all size 8 3',
      'fixtures all grid 3 5 15 95 85',
      'fixtures all distribute depth 90 10',
    );
    expect(s.fixtures[0]).toMatchObject({
      x: 0.05,
      y: 0.15,
      depth: 0.9,
      width: 0.08,
      height: 0.03,
      optic: 'batten',
    });
    expect(s.fixtures[4].depth).toBeCloseTo(0.1);
    expect(s.fixtures[4].x).toBeCloseTo(0.5);
    expect(s.fixtures[4].y).toBeCloseTo(0.85);
    expect(s.fixtures[4].dmxChannel).toBe(145);
    applyRigCommand(s, 'fixtures 1 optic none');
    expect(s.fixtures[0].optic).toBeUndefined();
  });
  it('preserves unrelated addresses, skips padding on auto patch and refuses explicit overlaps', () => {
    const s = plan('add 4 moving_head truss', 'fixtures 3-4 patch 19 505');
    expect(s.fixtures.map((f) => [f.dmxUniverse, f.dmxChannel])).toEqual([
      [1, 1],
      [1, 9],
      [19, 505],
      [20, 1],
    ]);
    reject(s, 'fixtures 1 patch 19 505', /Overlap/);
    reject(s, 'fixtures 1 patch 19 506', /does not fit/);
    reject(s, 'fixtures 2-3 patch 32768 505', /32768/);
    reject(s, 'fixtures 1 swap rivale-42', /Overlap/);
    applyRigCommand(s, 'fixtures 1-2 swap rivale-42');
    expect(s.fixtures.slice(0, 2).map((f) => f.dmxChannel)).toEqual([1, 43]);
    expect(s.fixtures.slice(0, 2).every((f) => !f.enabled)).toBe(true);
    applyRigCommand(s, 'fixtures 1-2 patch auto');
    expect(s.fixtures.map((f) => [f.dmxUniverse, f.dmxChannel])).toEqual([
      [20, 9],
      [20, 51],
      [19, 505],
      [20, 1],
    ]);
    expect(s.fixtures[0].enabled).toBe(false);
    const before = s.fixtures[1];
    reject(s, 'fixtures 1 swap lucius-43', /Overlap/);
    expect(s.fixtures[1]).toEqual(before);
  });
  it('applies nominal color temperature only to the wash modes that provide CTC', () => {
    const s = plan('add 1 rogue-r2x-wash-55 truss', 'add 1 rogue-r2x-wash-54-ms truss', 'fixtures 1 ctc 3200K');
    expect(s.fixtures[0].personality!.channels[8].value).toBe(14);
    reject(s, 'fixtures 1 ctc 255', /Choose CTC/);
    reject(s, 'fixtures truss ctc 6500', /supported CTC/);
  });
  it('restricts wheel assignments to documented stationary choices and rejects partial edits', () => {
    const s = plan(
      'add 2 rivale-42 truss',
      'add 1 jdc1-easy-11 floor',
      'fixtures 1 wheel Congo blue',
      'fixtures 2 gobo 2',
      'fixtures truss cto 50%',
      'fixtures 1 gobo Mirror ball',
      'fixtures 1 pattern bars',
    );
    const c = s.fixtures[0].personality!.channels;
    expect(c[13].value).toBe(13);
    expect(c[23].value).toBe(94);
    expect(c[18].value).toBe(128);
    expect(s.fixtures[0].gobo).toBe('bars');
    expect(s.fixtures[1].personality!.channels[23].value).toBe(24);
    expect(s.fixtures[1].personality!.channels[13].value).toBe(0);
    for (const cmd of [
      'fixtures 1 wheel 255',
      'fixtures 1 gobo 190',
      'fixtures 1 gobo shake',
      'fixtures all gobo 4',
      'fixtures 3 pan 20',
      'fixtures 3 optic batten',
      'fixtures all enable',
      'fixtures 1 fixed 1 255',
      'fixtures all strobe on',
      'fixtures 2 reset',
      'fixtures all remove now',
    ])
      reject(s, cmd);
  });
  it('keeps focus and mask links on swaps, prunes them on removal and refuses emptying a mask', () => {
    const s = plan('add 3 moving_head truss');
    const [first, second] = s.fixtures;
    const ids = [first.id, second.id];
    s.cues[0].layers[0].mask = ids;
    s.cues[0].focus[first.id] = { pan: 23, tilt: 9 };
    applyRigCommand(s, 'fixtures all swap rivale-42');
    expect(s.fixtures.map((f) => f.id).slice(0, 2)).toEqual(ids);
    expect(s.cues[0].focus[first.id]).toEqual({ pan: 23, tilt: 9 });
    reject(s, 'fixtures 1-2 remove', /empty/);
    applyRigCommand(s, 'fixtures 1 remove');
    expect(s.cues[0].layers[0].mask).toEqual([second.id]);
    expect(s.cues[0].focus).toEqual({});
    expect(s.fixtures[0]).toMatchObject({ id: second.id, dmxChannel: 43, enabled: false });
    validateShow(s);
    s.cues[0].layers[0].mask!.push('gone');
    reject(s, 'fixtures 1 tilt 10', /mask/);
  });
  it('does not touch the source show while planning and replays a batch as a single undoable step', () => {
    vi.stubGlobal('localStorage', { setItem: vi.fn() });
    const source = plan('add 2 moving_head truss');
    const original = structuredClone(source);
    const history = new History(source);
    const working = structuredClone(source);
    for (const line of ['fixtures all swap rivale-42', 'fixtures all wheel Red', 'fixtures 2 remove'])
      applyRigCommand(working, line);
    expect(source).toEqual(original);
    expect(history.undoable).toBe(false);
    history.show = working;
    history.commit();
    history.move(false);
    expect(history.show).toEqual(original);
    history.move(true);
    expect(history.show).toEqual(working);
  });
  it('distinguishes unrelated commands, rejects invalid syntax and enforces project budgets before allocation', () => {
    const s = plan('add 1 strip truss 3');
    for (const line of ['cue 1 name Intro', 'add cue 5', 'add cues 10', 'layer 1 pulse', ''])
      expect(applyRigCommand(s, line)).toBeUndefined();
    for (const line of [
      'venue 12 0 4',
      'venue 1001 13 4',
      'venue NaN 30 60',
      'venue 1 2 3 constructor',
      'add 0 strip floor',
      'add 2 spot wings 2',
      'add 1 rivale-42 center 2',
      'add 1 moving_head constructor',
      'add 1 __proto__ center',
      'add 8192 strip center 250000',
      'add 1 matrix floor 250000',
      'add 2.5 strip wings',
      'fixtures 0 group floor',
      'fixtures 1-3 remove',
      'fixtures 2-1 name key',
      'fixtures wings watts 2',
      'fixtures all watts -1',
      'fixtures 1 zoom Infinity',
      'fixtures 1 position 40 60 101',
      'fixtures 1 grid 0',
      'fixtures 1 tilt 30 pan 20',
      'fixtures 1 name new\nfixtures 1 remove',
      'fixtures 1 patch 0 0',
      'fixtures 1 patch 1 513',
      'fixtures 1 group constructor',
      'fixtures 1 size 0 50',
    ])
      reject(s, line);
  });
});
