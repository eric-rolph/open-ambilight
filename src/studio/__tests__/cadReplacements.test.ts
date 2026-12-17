import { describe, expect, it } from 'vitest';
import { cadAlternatives, cadProgramPreflight, cadProgramReviewer, cadReplacements } from '../cadReplacements';
import { makeExecutor } from '../executorDesign';
import { validateShow } from '../model';
import { productionNightfall } from '../nightfallRig';
import { buildPatch, encodeDmx } from '../patch';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';
import { emptyDesk, modelKey, stepValue } from '../recipeDesk';
import { defaultSpread } from '../selectionGrid';
import { trackingAt } from '../tracking';

const mode = (key: string) => factory.find((p) => p.catalog === key)!;
const one = (key: string) => new Map([['left', key]]);
const lock = { kind: 'block', owner: 'operator', protected: true } as const;

function pair(key = 'rivale-65') {
  const s = createShow('blank');
  s.fixtures = ['left', 'right'].map((id, i) =>
    applyPersonality(fixture('moving_head', 'truss', 0.2 + i * 0.6, 0.2, 0.3,
      { id, name: id, dmxChannel: 1 + i * mode(key).channels.length }), mode(key), true),
  );
  return validateShow(s);
}

describe('individual equipment decisions after CAD reconciliation', () => {
  it('retains the returned position, adjusted focus, home settings and protected playbacks on Nightfall', () => {
    const s = productionNightfall(false, 'redrocks');
    const head = s.fixtures[0], id = head.id;
    const home = (p: typeof head) => p.personality!.channels.find((c) => c.name === 'Color wheel')!;
    head.x = 0.42;
    head.name = 'Returned key';
    head.circuit = 'Stage left 12';
    head.mvr = { sourceId: id, unitNumber: 81 };
    home(head).value = 17;
    const cue = s.cues[0];
    cue.focus[id] = { pan: 15, tilt: -8 };
    const row = cue.tracking![id];
    row.fixedGobo!.protected = true;
    row.blade2a = { ...lock, value: 0 };
    row.zoom = { ...lock, value: 26 };
    const x = { ...makeExecutor(7, [cue]), trackingPriority: 50 };
    x.steps[0].tracking = {
      [id]: {
        prism1: { ...lock, value: 'rivale-65:1@forward50' },
        indexedGobo: { ...lock, value: 'rivale-65:3@reverse35' },
        tilt: { ...lock, kind: 'restore', owner: 'assistant', value: null },
      },
    };
    x.steps[0].assert = { fixtures: { [id]: ['prism1', 'indexedGobo'] } };
    const shared = { ...makeExecutor(8, [cue]), trackingPriority: 30 };
    shared.steps[0].tracking = cue.tracking;
    s.executors = [x, shared];
    s.take = [{ at: 1, executor: x.id, action: 'reclaim', target: { fixture: id, attr: 'prism1' } }];
    const original = JSON.stringify(s);
    expect(cadProgramPreflight(s, id, 'rivale-42', new Map())).toBe('');
    expect(cadAlternatives(head)[0]).toMatchObject({ key: 'rivale-42', label: expect.stringMatching(/Standard/) });
    const next = cadReplacements(s, new Map([[id, 'rivale-42']]));
    expect(next.fixtures).toHaveLength(400);
    const replacement = next.fixtures[0];
    expect(replacement).toEqual({ ...head, enabled: false, personality: replacement.personality });
    expect(replacement.personality?.catalog).toBe('rivale-42');
    expect(home(replacement).value).toBe(17);
    expect(next.fixtures.slice(1)).toEqual(s.fixtures.slice(1));
    const patch = buildPatch(next.fixtures);
    expect(patch).toMatchObject({ valid: true, channels: 40417 });
    const colors = new Map([[id, Uint8Array.of(255, 255, 255)]]);
    const offset = patch.rows[0].spans[0].offset;
    const muted = encodeDmx(patch, colors);
    expect(muted.slice(offset, offset + 65)).toEqual(new Uint8Array(65));
    // Preview a deliberate re-enable only on this isolated encoder input.
    const active = buildPatch([{ ...replacement, enabled: true }]);
    const aim = { ...next.cues[0].focus[id], ...trackingAt(next.cues, next.cues[0])!.get(id)! };
    const frame = encodeDmx(active, colors, false, new Map([[id, aim]]));
    const read = (name: string) => frame[active.rows[0].spans[0].offset +
      replacement.personality!.channels.findIndex((c) => c.name === name)];
    expect(read('Fixed gobo')).toBe(24);
    expect(read('Color wheel')).toBe(17);
    expect(next.cues[0].focus).toEqual(cue.focus);
    expect(next.cues[0].tracking![id]).toEqual({ ...row, fixedGobo: { ...row.fixedGobo, value: 'rivale-42:2' } });
    expect(next.executors![1].steps[0].tracking).toEqual(next.cues[0].tracking);
    const step = next.executors![0].steps[0];
    expect(step.assert).toEqual(x.steps[0].assert);
    expect(next.take).toEqual(s.take);
    expect(step.tracking![id]).toEqual({
      prism1: { ...lock, value: 'rivale-42:1@forward50' },
      indexedGobo: { ...lock, value: 'rivale-42:3@reverse35' },
      tilt: { ...lock, kind: 'restore', owner: 'assistant', value: null },
    });
    const restored = cadReplacements(next, new Map([[id, 'rivale-65']]));
    expect(restored).toEqual({ ...s, fixtures: [{ ...head, enabled: false }, ...s.fixtures.slice(1)] });
    expect(JSON.stringify(s)).toBe(original);
    expect(home(applyPersonality(head, mode('rivale-42'))).value).toBe(0);
  });

  it('resolves generic upgrades by ID even after a local reorder and leaves neighboring addresses alone', () => {
    const s = createShow('blank');
    const key = fixture('moving_head', 'truss', 0.5, 0.3, 0.4, { id: 'left', dmxChannel: 50 });
    s.fixtures = [fixture('moving_head', 'truss'), key];
    const choices = cadAlternatives(key).map((m) => m.key);
    expect(choices).toContain('rivale-42');
    expect(choices).not.toContain('jdc1-easy-11');
    const next = cadReplacements(s, one('rivale-42'));
    expect(next.fixtures[0]).toEqual(s.fixtures[0]);
    expect(next.fixtures[1]).toMatchObject({
      id: 'left', dmxChannel: 50, enabled: false, personality: { catalog: 'rivale-42' },
    });
  });

  it('keeps independent zone programming, including zeros and the last cell, across reordered channels', () => {
    const s = pair('rogue-r2x-wash-54');
    s.cues[0].tracking = { left: {
      'cell:5:level': { ...lock, value: 0 },
      'cell:5:color': { ...lock, value: '#733ffa' },
    } };
    const choices = cadAlternatives(s.fixtures[0]).map((m) => m.key);
    expect(choices).toContain('rogue-r2x-wash-54-ms');
    expect(choices).not.toContain('rogue-r2x-wash-54');
    expect(choices).not.toContain('rogue-r2x-wash-15');
    const next = cadReplacements(s, one('rogue-r2x-wash-54-ms'));
    expect(next.cues).toEqual(s.cues);
    expect(next.fixtures.map((f) => f.enabled)).toEqual([false, true]);
    expect(() => cadReplacements(s, one('rogue-r2x-wash-15'))).toThrow(/cells/);
  });

  it('will not silently lose one member of a model-scoped recipe when the other still works', () => {
    const s = pair();
    const d = s.desk = emptyDesk();
    d.groups = [{ n: 4, name: 'Keys', points: s.fixtures.map(({ id }, x) => ({ id, x, y: 0, z: 0 })) }];
    d.presets = [{
      n: 7, name: 'Width', attr: 'zoom', scope: 'global', models: [modelKey(s.fixtures[0])],
      bpm: 0, master: 0, steps: [stepValue(15)],
    }];
    s.cues[0].recipes = [{ group: 4, preset: 7, part: 0, spread: defaultSpread, timed: true }];
    expect(() => cadReplacements(s, one('rivale-42'))).toThrow(/Cue 1.*group 4.*preset 7/);
    d.presets[0].models!.push(modelKey(applyPersonality(s.fixtures[0], mode('rivale-42'))));
    expect(cadReplacements(s, one('rivale-42')).desk).toEqual(d);
  });

  it('preflights an independent sequence and reports the same model scope conflict as preparation', () => {
    const s = pair();
    const d = s.desk = emptyDesk();
    d.groups = [{ n: 9, name: 'Keys', points: s.fixtures.map(({ id }, x) => ({ id, x, y: 0, z: 0 })) }];
    d.presets = [{
      n: 3, name: 'Angle', attr: 'tilt', scope: 'global', models: [modelKey(s.fixtures[0])],
      bpm: 0, master: 0, steps: [stepValue(-10)],
    }];
    const x = makeExecutor(5, s.cues.slice(0, 2));
    x.steps[1].recipes = [{ group: 9, preset: 3, part: 0, spread: defaultSpread, timed: true }];
    s.executors = [x];
    const before = structuredClone(validateShow(s));
    const staged = one('rivale-42');
    const reason = cadProgramPreflight(s, 'right', 'rivale-42', staged);
    expect(reason).toMatch(/Playback 5 step 2.*group 9.*preset 3.*tilt/);
    expect(() => cadReplacements(s, new Map(staged).set('right', 'rivale-42'))).toThrow(reason);
    expect(s).toEqual(before);
    expect(staged).toEqual(one('rivale-42'));
    d.presets[0].models!.push(modelKey(applyPersonality(s.fixtures[0], mode('rivale-42'))));
    expect(cadProgramPreflight(s, 'right', 'rivale-42', staged)).toBe('');
    expect(cadReplacements(s, new Map(staged).set('right', 'rivale-42')).executors).toEqual(s.executors);
  });

  it('checks home, main and detached world focus against the local motor on a rolled batten', () => {
    const s = pair('x4-bar-20-89'), f = s.fixtures[0];
    f.rotation = -90;
    const key = 'x4-bar-20-88';
    const inspect = () => {
      const reason = cadProgramPreflight(s, 'left', key, new Map());
      expect(() => cadReplacements(s, one(key))).toThrow(reason);
      return reason;
    };
    f.pan = 109;
    expect(inspect()).toMatch(/Home.*left.*Pan.*109.*tilt motor/);
    f.pan = 0;
    s.cues[0].callNumber = 3.5;
    s.cues[0].focus.left = { pan: -120, tilt: 0 };
    expect(inspect()).toMatch(/Cue 3.5 focus.*left.*Pan.*-120/);
    const x = makeExecutor(6, [s.cues[0]]);
    s.executors = [x];
    s.cues[0].focus.left.pan = 90;
    expect(inspect()).toMatch(/Playback 6 step 1 focus.*-120/);
    x.steps[0].focus.left.pan = -90;
    expect(cadProgramPreflight(s, 'left', key, new Map())).toBe('');
    expect(cadReplacements(s, one(key)).executors).toEqual(s.executors);
    // Native tilt tracking is already in motor space and must not be rolled again.
    f.rotation = 90;
    s.cues[0].tracking = { left: { tilt: { ...lock, value: -90 } } };
    expect(cadReplacements(s, one(key)).cues).toEqual(s.cues);
  });

  it('translates shared cue objects once and preserves explicit wheel releases', () => {
    const s = pair();
    const cue = s.cues[0];
    cue.tracking = { left: {
      fixedGobo: { ...lock, value: 'rivale-65:2' },
      prism2: { kind: 'move', owner: 'operator', value: null },
    } };
    s.executors = [{ ...makeExecutor(3, [cue]), trackingPriority: 1, steps: [cue] }];
    const before = structuredClone(validateShow(s));
    const reason = cadProgramPreflight(s, 'left', 'rivale-42', new Map());
    expect(reason).toBe('');
    const next = cadReplacements(s, one('rivale-42'));
    expect(next.executors![0].steps[0].tracking).toEqual(next.cues[0].tracking);
    expect(next.cues[0].tracking!.left).toEqual({
      fixedGobo: { ...lock, value: 'rivale-42:2' },
      prism2: cue.tracking!.left.prism2,
    });
    expect(s).toEqual(before);
  });

  it('blocks a different universe with staged overlaps, even between muted peers', () => {
    const s = pair('rivale-42');
    s.fixtures[1].enabled = false;
    s.fixtures.push({ ...s.fixtures[0], id: 'isolated', dmxUniverse: 2 });
    const staged = one('rivale-65');
    const reason = cadProgramPreflight(s, 'isolated', 'rivale-65', staged);
    expect(reason).toMatch(/patch conflict.*overlap.*1\.43/i);
    expect(() => cadReplacements(s, new Map(staged).set('isolated', 'rivale-65'))).toThrow(reason);
    expect(cadProgramPreflight(s, 'isolated', 'rivale-65', new Map())).toBe('');
    expect(cadProgramPreflight(s, 'left', 'rivale-42', staged)).toBe('');
  });

  it('shares only staged peers across menu choices and never reuses an approval', () => {
    const s = createShow('blank');
    s.fixtures = [1, 44].map((dmxChannel, i) =>
      fixture('moving_head', 'truss', 0.25, 0.2, 0.1, { id: i ? 'right' : 'left', dmxChannel }));
    const staged = one('rivale-65');
    const review = cadProgramReviewer(s, 'left', staged);
    expect(review('rivale-42')).toBe('');
    expect(review('rivale-65')).toMatch(/overlap/i);
    expect(review('other')).toMatch(/unknown factory mode/i);
    expect(review('rivale-42')).toBe('');
    expect(staged).toEqual(one('rivale-65'));
  });

  it('rejects invalid source identities or channel assignments before replacing their evidence', () => {
    const s = pair();
    const review = () => cadProgramPreflight(s, 'left', 'rivale-42', new Map());
    s.fixtures[1].id = 'left';
    expect(review()).toMatch(/duplicate fixture/i);
    s.fixtures[1].id = 'right';
    s.fixtures[0].personality!.channels.find(ch => ch.name === 'Color wheel')!.value = 999;
    expect(review()).toMatch(/left.*slot/);
    expect(() => cadReplacements(s, one('rivale-42'))).toThrow(/slot/);
  });

  it('rejects bad choices atomically and never repacks other fixtures to accommodate a wider mode', () => {
    const s = pair('rivale-42');
    const before = structuredClone(s);
    expect(() => cadReplacements(s, one('rivale-65'))).toThrow(/patch conflict.*overlap.*address/i);
    expect(() => cadReplacements(s, one('x4-bar-20-89'))).toThrow(/cells/);
    expect(() => cadReplacements(s, one('rogue-r2x-wash-15'))).toThrow(/control would be lost/);
    expect(() => cadReplacements(s, one('other'))).toThrow(/unknown factory mode/i);
    expect(() => cadReplacements(s, new Map([['right', 'rivale-65'], ['stale', 'rivale-42']])))
      .toThrow(/unknown fixture.*stale/i);
    expect(cadReplacements(s, one('rivale-42'))).toEqual(before);
    expect(s).toEqual(before);
    s.fixtures[1].dmxChannel = 470;
    expect(() => cadReplacements(s, new Map([['right', 'rivale-65']]))).toThrow(/one universe/);
  });

  it('requires review of edited defaults, custom mappings and mode-specific measurements', () => {
    const s = pair('rogue-r2x-wash-23'), f = s.fixtures[0];
    const channel = f.personality!.channels.find((c) => c.name === 'CTC')!;
    channel.value = 131;
    expect(() => cadReplacements(s, one('rogue-r2x-wash-15'))).toThrow(/edited CTC/);
    channel.value = 96;
    f.panRate = 150;
    expect(() => cadReplacements(s, one('rogue-r2x-wash-15'))).toThrow(/Motor timing/);
    delete f.panRate;
    f.photometry = { mode: 'rogue-r2x-wash-23', distance: 5, source: 'Lab',
      samples: [{ zoom: 10, field: 14, lux: 3400 }] };
    expect(cadAlternatives(f)).toEqual([]);
    expect(() => cadReplacements(s, one('rogue-r2x-wash-15'))).toThrow(/calibration/);
    delete f.photometry;
    f.personality = { manufacturer: 'Lab', name: 'Custom', mode: 'Test', cells: 1,
      panRange: 540, tiltRange: 270, channels: [
        { role: 'pan', name: 'Pan' }, { role: 'dimmer', name: 'Intensity' },
      ] };
    expect(() => cadReplacements(s, one('rivale-42'))).toThrow(/custom channel map/);
  });
});
