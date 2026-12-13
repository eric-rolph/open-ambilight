import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS } from '../../driver/audioReactive';
import { makeExecutor } from '../executorDesign';
import { validateShow, type Cue, type Fixture } from '../model';
import { createShow, fixture, makeLayer } from '../presets';
import { createStackDemo } from '../stackRecipes';
import { applyTourCommands } from '../tourCommands';
import { freshTransfer } from '../tourData';
import { mapRig } from '../tourMap';
import { compareTours } from '../tourOptions';

function lamp(id: string, group: Fixture['group'], kind: Fixture['kind'] = 'moving_head', ledCount = 1) {
  return fixture(kind, group, 0.5, 0.5, 0.3, { id, name: id, ledCount });
}

function look(id: string, mask?: string[]): Cue {
  return {
    id,
    name: id,
    time: 0,
    fade: 0,
    notes: '',
    focus: {},
    layers: [
      makeLayer({
        signal: 'off',
        level: 1,
        effect: 'solid',
        target: 'all',
        mask,
        colors: ['#ff0000', '#ff0000', '#ff0000'],
      }),
    ],
  };
}

function rig(fixtures: Fixture[], cues: Cue[] = [look('Full')]) {
  const s = createShow('blank');
  s.fixtures = fixtures;
  s.cues = cues.map((c, time) => ({ ...c, time }));
  s.master = 1;
  s.duration = cues.length;
  return validateShow(s);
}

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => queueMicrotask(() => cb(0)));
});
afterEach(() => vi.unstubAllGlobals());

describe('rig plan comparisons', () => {
  it('uses real cue and playback light levels, counts a mixed clone once and deduplicates pinned plans', async () => {
    const source = rig(
      [lamp('lead', 'truss'), lamp('gone', 'rim')],
      [look('Solo', ['lead']), look('Backline', ['gone'])],
    );
    source.executors = [makeExecutor(12, [look('Encore', ['lead'])])];
    const destination = rig([
      lamp('head', 'truss'),
      lamp('static', 'wings', 'spot'),
      lamp('spare', 'center', 'strip'),
    ]);
    const t = freshTransfer(source, destination);
    t.rules.pins = { lead: ['head', 'static'], gone: [] };
    const progress = vi.fn();
    const options = await compareTours(source, t, new AbortController().signal, progress);
    expect(options).toEqual([
      {
        title: 'Current',
        commands: '',
        matched: 1,
        assigned: 2,
        types: 1,
        motion: 1,
        changes: 1,
        unused: 1,
        lost: 1,
        looks: 3,
        // Two looks gain 1/6 of full scale, one loses 1/2.
        error: 27.8,
        quiet: 16.7,
      },
    ]);
    expect(progress).toHaveBeenLastCalledWith(3, 3);
  });

  it('measures the quietest quarter on the source and rounds up the number of looks', async () => {
    const source = rig(
      [lamp('lead', 'truss'), lamp('gone', 'rim')],
      [look('Opening'), look('Encore'), look('Lead', ['lead']), look('Dark', []), look('Rim', ['gone'])],
    );
    const t = freshTransfer(
      source,
      rig([lamp('solo', 'truss'), lamp('clone', 'wings'), lamp('spare', 'floor')]),
    );
    t.rules.pins = { lead: ['solo', 'clone'], gone: [] };
    const [current] = await compareTours(source, t, new AbortController().signal, vi.fn());
    // The source picks Dark and Lead (delta 1/6), even though Rim disappears.
    expect(current).toMatchObject({ error: 26.7, quiet: 8.3, looks: 5 });
  });

  it('covers every look of the 88 to 400 fixture demo with a capability and backline alternative', async () => {
    const source = createStackDemo();
    const t = freshTransfer(source, createShow('amphitheatre'));
    t.rules.mode = 'capability';
    const options = await compareTours(source, t, new AbortController().signal, vi.fn());
    expect(options.every((o) => o.looks === 20)).toBe(true);
    expect(options).toContainEqual(
      expect.objectContaining({
        title: 'Capability + Backline',
        commands: 'match capability\nfill all from rim',
        assigned: 400,
      }),
    );
  });

  it('proposes distinct command drafts preserving each manual pin, skip and group redirect', async () => {
    const source = rig([
      lamp('a', 'truss'),
      lamp('b', 'rim'),
      lamp('c', 'wings'),
      lamp('d', 'floor'),
      lamp('e', 'ambient'),
    ]);
    const destination = rig([
      lamp('pinned', 'truss'),
      lamp('free', 'truss'),
      lamp('pixel', 'rim', 'strip'),
      lamp('led', 'center', 'strip'),
      lamp('left', 'wings'),
      lamp('right', 'wings'),
    ]);
    const t = freshTransfer(source, destination);
    t.rules = { mode: 'identity', roles: { floor: 'wings', ambient: null }, pins: { a: ['pinned'], c: [] } };
    const snapshot = structuredClone({ source, t });
    const progress = vi.fn();
    const options = await compareTours(source, t, new AbortController().signal, progress);
    expect(options[0].commands).toBe('');
    expect(options.length).toBeLessThanOrEqual(8);
    expect(options.map((x) => x.commands)).toEqual(
      expect.arrayContaining(['match spread', 'match capability', 'match capability\nfill all from rim']),
    );
    const unique = new Set<string>();
    for (const o of options) {
      const rules = o.commands ? applyTourCommands(source, destination, t.rules, o.commands) : t.rules;
      expect(rules.pins.a).toEqual(['pinned']);
      expect(rules.pins.c).toEqual([]);
      expect(rules.roles).toEqual(t.rules.roles);
      const links = mapRig(source.fixtures, destination.fixtures, rules);
      expect(links[3].targets.every((x) => ['left', 'right'].includes(x))).toBe(true);
      expect(links[4].targets).toEqual([]);
      unique.add(JSON.stringify(links.map((l) => l.targets.sort())));
    }
    expect(unique.size).toBe(options.length);
    expect({ source, t }).toEqual(snapshot);
    const total = options.length;
    expect(progress.mock.calls).toEqual(Array.from({ length: total + 1 }, (_, i) => [i, total]));
  });

  it('respects the difference between fixture assignment and an ordinary dynamic group', async () => {
    const source = rig([lamp('src', 'truss')]);
    const destination = rig([lamp('dst', 'wings')]);
    const t = freshTransfer(source, destination);
    t.rules.pins = { src: [] };
    const signal = new AbortController().signal;
    const [fixed] = await compareTours(source, t, signal, vi.fn());
    const [dynamic] = await compareTours(source, { ...t, selection: 'roles' }, signal, vi.fn());
    expect(fixed).toMatchObject({ matched: 0, assigned: 0, lost: 1, unused: 1, error: 100 });
    expect(dynamic).toMatchObject({ matched: 0, assigned: 0, lost: 0, unused: 0, error: 0 });
  });

  it('bounds large audits, sampling the original first and last cue windows and playback timing', async () => {
    const source = rig(
      [lamp('wall', 'center', 'strip', 24000)],
      Array.from({ length: 100 }, (_, i) => look('Cue ' + i)),
    );
    source.executors = [makeExecutor(64, [look('Last playback')])];
    const t = freshTransfer(source, structuredClone(source));
    const music = vi.fn((_t: number) => EMPTY_AUDIO_ANALYSIS);
    const progress = vi.fn();
    const [plan] = await compareTours(source, t, new AbortController().signal, progress, music);
    expect(plan.looks).toBeLessThan(12);
    expect(plan.error).toBe(0);
    expect(progress).toHaveBeenLastCalledWith(plan.looks, plan.looks);
    expect(music).toHaveBeenCalledWith(0.03);
    expect(music).toHaveBeenCalledWith(99.82);
    expect(music).toHaveBeenCalledWith(0.82 * 4);
    expect(music).toHaveBeenCalledTimes(plan.looks * 3);
  });

  it('stops before setup and after a progress callback without returning partial plans', async () => {
    const source = rig([lamp('only', 'truss')]);
    const t = freshTransfer(source, structuredClone(source));
    const controller = new AbortController();
    const progress = vi.fn(() => controller.abort());
    const music = vi.fn(() => EMPTY_AUDIO_ANALYSIS);
    await expect(compareTours(source, t, controller.signal, progress, music)).rejects.toMatchObject({
      name: 'AbortError',
    });
    await expect(compareTours(source, t, controller.signal, progress, music)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(progress).toHaveBeenCalledOnce();
    expect(music).not.toHaveBeenCalled();
  });
});
