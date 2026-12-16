import { describe, expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { ShowEngine } from '../engine';
import type { GoboWheel } from '../goboSlots';
import { validateShow, type Cue, type Show } from '../model';
import { productionNightfall } from '../nightfallRig';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { emptyDesk, stepValue } from '../recipeDesk';
import { defaultSpread, selectGrid } from '../selectionGrid';
import { buildPlan } from '../showPlan';
import { touringModes } from '../touring';
import { vl3600 } from '../vl3600';
import { compareWheelRange, compareWheels, wheelMenu } from '../wheelEvidence';

const modes = ['rivale-42', 'rivale-65', 'lucius-43', 'lucius-68', 'vl3600-49', 'vl3600-54'];
function rig(mode = 'rivale-65') {
  const show = createShow('blank');
  const f = fixture('moving_head', 'truss', 0.5, 0.5, 0.5, { id: 'solo' });
  show.fixtures = [applyPersonality(f, touringModes().find(p => p.catalog === mode)!, true)];
  show.master = show.levels.truss = 1;
  show.duration = 30;
  show.cues = [0, 10, 20].map((time, i) => ({
    ...show.cues[0], id: 'q' + i, time, fade: i ? 2 : 0,
    layers: [makeLayer({
      effect: 'solid', signal: 'off', movement: 'hold', level: 1, target: 'all',
      colors: ['#ff0000', '#ff0000', '#ff0000'],
    })],
  }));
  return validateShow(show);
}
const plan = (s: Show, ...lines: string[]) =>
  buildPlan(s, { cue: 0, layer: 0, fixture: 0 }, lines.join('\n')).show;
const read = (s: Show, key: GoboWheel, time = 3) =>
  compareWheels(s, s, 'solo', time).after!.wheels.find(w => w.key === key)!;

describe('Optical inspection against encoded score samples', () => {
  it('reads back all 184 positions across all six mapped factory modes, including named macros', () => {
    let count = 0, macros = 0;
    for (const mode of modes) {
      const s = rig(mode);
      const menus = wheelMenu(s.fixtures[0]);
      expect(menus.length).toBe(mode.startsWith('rivale') ? 4 : 5);
      for (const { key, slots, selector, drive, role } of menus) {
        expect(role).not.toBe('off');
        for (const slot of slots) {
          const first: Cue = { ...s.cues[0], tracking: { solo: {} } };
          first.tracking!.solo[key] = { value: slot.value, owner: 'operator', kind: 'move' };
          const w = read({ ...s, cues: [first, ...s.cues.slice(1)] }, key);
          expect(w.status, key + ' ' + slot.value).toBe('matched');
          expect(w.readback).toBe(slot.value);
          expect(w.bytes).toHaveLength(1 + drive);
          expect(w.bytes[0]).toMatchObject({ slot: selector, role, value: slot.byte });
          if (slot.macro) macros++;
          count++;
        }
      }
    }
    expect([count, macros]).toEqual([184, 32]);
  });

  it('distinguishes the Nightfall generic preview from a real change to selector, drive and fine slots', () => {
    const s = productionNightfall();
    expect(s.fixtures).toHaveLength(400);
    const id = s.fixtures[0].id;
    const generic = compareWheels(s, plan(s, 'cue 7 fixture 1 gobo dots only'), id, 31);
    expect(generic.audio).toBe('measured');
    expect(generic.after?.previewOrigin).toMatchObject({ cue: 7, value: 'dots', owner: 'assistant' });
    expect(generic.changes).toContainEqual(expect.objectContaining({ key: 'gobo', status: 'preview' }));
    expect(generic.changes.every(d => d.changedBytes === 0)).toBe(true);
    const spin = plan(s, 'cue 7 fixture 1 indexedgobo 3@forward35 only');
    const review = compareWheels(s, spin, id, 31);
    expect(review.changes.filter(d => d.changedBytes)).toEqual([
      expect.objectContaining({ key: 'indexedGobo', status: 'changed', changedBytes: 3 }),
    ]);
    const w = review.after!.wheels.find(x => x.key === 'indexedGobo')!;
    expect(w.status).toBe('matched');
    expect(w.bytes.map(b => [b.universe, b.channel, b.value])).toEqual([[1,32,34],[1,33,168],[1,34,180]]);
    expect(compareWheels(s, s, id, 31, EMPTY_AUDIO_ANALYSIS).audio).toBe('provided');
  });

  it('shares one render per score for a 256-head selection and preserves the supplied identity order', () => {
    const s = productionNightfall();
    const ids = s.fixtures.slice(0, 256).map(f => f.id).reverse();
    const render = vi.spyOn(ShowEngine.prototype, 'render');
    try {
      const result = compareWheelRange(s, s, ids, 31);
      expect(render).toHaveBeenCalledTimes(1);
      expect(result.map(r => r.before?.id)).toEqual(ids);
      expect(result.every(r => r.before === r.after)).toBe(true);
      const b = compareWheelRange(s, { ...s, fixtures: s.fixtures.slice().reverse() }, ids.slice(0, 2), 31);
      expect(render).toHaveBeenCalledTimes(3);
      expect(b[0].before?.fixture).toBe(256);
      expect(b[0].after?.fixture).toBe(145);
      expect(b.every(r => r.changes.every(d => d.changedBytes === 0))).toBe(true);
      for (const invalid of [[], ids.concat(s.fixtures[256].id), [ids[0], ids[0]]])
        expect(() => compareWheelRange(s, s, invalid, 31)).toThrow(/distinct/);
      expect(render).toHaveBeenCalledTimes(3);
    } finally {
      render.mockRestore();
    }
  });

  it('shows the incoming target during a crossfade, then exposes the cue-only restore', () => {
    const s = rig();
    const draft = plan(s, 'cue 2 fixture 1 fixedgobo 3 only');
    const early = compareWheels(s, draft, 'solo', 10.2);
    expect(early.audio).toBe('neutral');
    expect(early.changes[0]).toMatchObject({ status: 'unchanged', changedBytes: 0 });
    expect(early.after!.wheels[0]).toMatchObject({
      requested: 'rivale-65:3', resolved: 'rivale-65:0', readback: 'rivale-65:0', status: 'different',
      reason: expect.stringMatching(/fading/),
    });
    expect(read(draft, 'fixedGobo', 11.2)).toMatchObject({ status: 'matched', readback: 'rivale-65:3' });
    expect(read(draft, 'fixedGobo', 21.5)).toMatchObject({
      origin: { cue: 3, kind: 'restore', value: null }, status: 'held', readback: 'rivale-65:0',
    });
  });

  it('distinguishes a recipe from its underlying inherited operator source and samples the group phase', () => {
    const s = rig();
    s.cues[0].tracking = { solo: {
      fixedGobo: { value: 'rivale-65:1', owner: 'operator', kind: 'move', protected: true },
      prism1: { value: 'rivale-65:1', owner: 'operator', kind: 'move' },
    }};
    const d = emptyDesk();
    s.desk = d;
    d.groups.push({ n: 1, name: 'Heads', points: selectGrid(s.fixtures, 'all') });
    d.presets.push({
      n: 3, name: 'Swap', scope: 'universal', attr: 'fixedGobo', bpm: 60, master: 0,
      steps: ['rivale-65:3','rivale-65:4'].map(stepValue),
    });
    s.cues[1].recipes = [{ group: 1, preset: 3, part: 2, timed: false, spread: defaultSpread }];
    validateShow(s);
    const a = read(s, 'fixedGobo', 13.1);
    expect(a.origin).toMatchObject({
      cue: 1, inherited: true, owner: 'operator', protected: true, protectedOnRegeneration: true,
      value: 'rivale-65:1',
    });
    expect(a.recipe).toMatchObject({ cue: 2, group: 1, preset: 3, part: 2, value: a.readback });
    expect(a.reason).toMatch(/Recipe preset 3/);
    expect(a.status).toBe('matched');
    expect(read(s, 'fixedGobo', 13.6).readback).not.toBe(a.readback);
    expect(read(s, 'fixedGobo', 23).readback).toBe('rivale-65:1');
    expect(read(s, 'prism1', 13).origin).toMatchObject({ protected: false, protectedOnRegeneration: true });
  });

  it('shows a pre-positioned wheel in the dark cue ahead of its tracked instruction', () => {
    const s = plan(rig(), 'cue 3 fixture 1 fixedgobo 3 track');
    s.cues[1].layers[0].enabled = false;
    s.cues[2].marks = { solo: { mode: 'early', delay: 0.5, duration: 2, settle: 0.5, lanes: ['gobo'] } };
    expect(read(s, 'fixedGobo', 16)).toMatchObject({
      requested: 'rivale-65:0', resolved: 'rivale-65:3', readback: 'rivale-65:3',
      status: 'different', reason: expect.stringMatching(/in black.*cue 3/),
    });
  });

  it('retains all three projected masks and reports dark macro and spin parking separately', () => {
    const s = plan(rig('lucius-43'), 'cue 1 fixture 1 prism1 macro9 track',
      'cue 1 fixture 1 secondgobo 7@reverse35 track', 'cue 1 fixture 1 prism2 1@forward35 track',
      'cue 1 fixture 1 fixedgobo 2 track', 'cue 1 fixture 1 indexedgobo 1@index80 track');
    s.equipmentPreview = true;
    const a = compareWheels(s, s, 'solo', 3).after!;
    expect(a.matchedPreview).toBe(true);
    expect(a.projectedMasks.map(m => m.wheel)).toEqual(['indexedGobo', 'secondGobo', 'fixedGobo']);
    expect(a.projectedMasks[0].rotation).toBeCloseTo(1.6 * Math.PI);
    expect(a.visibleMask).toBe(a.projectedMasks[0].gobo);
    expect(a.wheels.every(w => w.status === 'matched')).toBe(true);
    s.cues[0].layers[0].enabled = false;
    const dark = compareWheels(s, s, 'solo', 3).after!;
    expect(dark.lit).toBe(false);
    expect(dark.wheels.filter(w => w.status === 'different').map(w => w.readback))
      .toEqual(['lucius-43:7', 'lucius-43:0', 'lucius-43:1']);
    expect(dark.wheels.find(w => w.key === 'prism1')?.bytes.map(c => c.value)).toEqual([0,0]);
  });

  it('respects 8-bit aliases and VL stepped selector banks', () => {
    const s = rig('rivale-42');
    const a = plan(s, 'cue 1 fixture 1 prism1 1@forward1 track');
    const b = plan(s, 'cue 1 fixture 1 prism1 1@forward2 track');
    const result = compareWheels(a, b, 'solo', 2);
    expect(result.before!.wheels.find(w => w.key === 'prism1')).toMatchObject({
      requested: 'rivale-42:1@forward1', readback: 'rivale-42:1@forward2', status: 'matched',
      reason: expect.stringMatching(/same drive bytes/),
    });
    expect(result.changes.every(d => d.changedBytes === 0)).toBe(true);
    const vl = plan(rig('vl3600-54'), 'cue 1 fixture 1 secondgobo 3@stepforward35 track');
    const fx = read(vl, 'secondGobo');
    expect(fx).toMatchObject({ stepped: true, status: 'matched', readback: 'vl3600-54:3@stepforward35' });
    expect(fx.bytes.map(c => c.value)).toEqual([228,171,254]);
    expect(fx.bytes[0].value).not.toBe(fx.slots[3].byte);
  });

  it('distinguishes older chart revisions that share a catalog identifier but lack rotation or prism controls', () => {
    const current = rig('vl3600-49');
    const old = structuredClone(current);
    old.fixtures[0] = applyPersonality(old.fixtures[0], vl3600(false, true), true);
    const pair = compareWheels(old, current, 'solo', 3);
    expect(pair.before!.catalog).toBe(pair.after!.catalog);
    expect(pair.before!.wheels.map(w => [w.key, w.drive])).toEqual([['fixedGobo', 0], ['indexedGobo', 0]]);
    expect(pair.changes.filter(c => c.status === 'incompatible').map(c => c.key))
      .toEqual(['indexedGobo', 'secondGobo', 'prism1', 'prism2']);
    expect(pair.changes.every(c => !c.changedBytes)).toBe(true);
  });

  it('follows patch defaults and flags incompatible modes and changed routing without claiming a byte edit', () => {
    const s = rig('rivale-42');
    s.fixtures[0].personality!.channels[23].value = 14;
    const moved = structuredClone(s);
    moved.fixtures[0].dmxUniverse = 5;
    moved.fixtures[0].dmxChannel = 468;
    const review = compareWheels(s, moved, 'solo', 3);
    expect(review.after!.wheels[0]).toMatchObject({
      status: 'held', requested: 'rivale-42:1', resolved: 'rivale-42:1', readback: 'rivale-42:1',
      bytes: [{ slot: 24, universe: 5, channel: 491, role: 'gobo', value: 14 }],
    });
    expect(review.after!.projectedMasks[0].value).toBe('rivale-42:1');
    expect(review.changes.every(d => d.status === 'rerouted' && d.changedBytes === 0)).toBe(true);
    expect(compareWheels(s, rig('lucius-43'), 'solo', 3).changes.every(d => d.status === 'incompatible')).toBe(true);
    const added = compareWheels({ ...s, fixtures: [] }, s, 'solo', 3);
    expect(added.before).toBeNull();
    expect(added.changes[0].status).toBe('added');
    expect(compareWheels(s, { ...s, fixtures: [] }, 'solo', 3).changes[0].status).toBe('removed');
    s.fixtures[0].enabled = false;
    expect(read(s, 'fixedGobo').status).toBe('disabled');
  });

  it('rejects ambiguous, invalid and out-of-range samples, and never invents unsupported selectors', () => {
    const s = rig();
    for (const t of [-1, NaN, Infinity, 30]) expect(() => compareWheels(s, s, 'solo', t)).toThrow(/time/);
    expect(() => compareWheels(s, s, 'missing', 2)).toThrow(/fixture/);
    s.fixtures.push({ ...s.fixtures[0], id: 'duplicate' });
    expect(() => compareWheels(s, s, 'solo', 2)).toThrow(/Overlap/);
    s.fixtures[0].personality!.channels[0].role = 'off';
    expect(wheelMenu(s.fixtures[0])).toEqual([]);
    s.fixtures = [fixture('moving_head', 'truss', 0.5, 0.5, 0.5, { id: 'solo' })];
    expect(compareWheels(s, s, 'solo', 2).after!.wheels).toEqual([]);
  });
});
