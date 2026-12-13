import { describe, expect, it } from 'vitest';
import { createShow } from '../presets';
import { validateShow } from '../model';
import { deskStyles, generatePage, makeExecutor, replacePage, type DeskStyle } from '../executorDesign';
import { auditionExecutor, PlaybackRack, TakeRecorder } from '../executorRuntime';
import { maxTake, scaleTake, validateExecutors, type Executor, type TakeEvent } from '../executors';

const bpm = 120;
function desk(settings: Partial<Executor> = {}) {
  const show = createShow('strip120');
  show.bpm = bpm;
  const x = { ...makeExecutor(1, show.cues.slice(0, 2)), attack: 0, release: 1, ...settings };
  for (const step of x.steps) step.fade = 1;
  const y = { ...makeExecutor(2, show.cues.slice(2, 3)), attack: 0, release: 0 };
  show.executors = [x, y];
  return { show, x, y, rack: new PlaybackRack() };
}

describe('live playback control', () => {
  it('advances manual steps in priority order without restarting the envelope or outgoing age', () => {
    const { rack, x, y } = desk({ attack: 2, level: 0.6 });
    rack.change(x, 'go', 4, bpm);
    expect(rack.advance(5, bpm)[0].level).toBeCloseTo(0.3);
    rack.change(y, 'go', 5, bpm);
    rack.change(x, 'go', 5, bpm);
    const [low, high] = rack.advance(5.5, bpm);
    expect(low.cue).toBe(y.steps[0]);
    expect(high).toMatchObject({
      cue: x.steps[1],
      previous: x.steps[0],
      time: 1.5,
      cueAge: 0.5,
      previousAge: 1.5,
      mix: 0.5,
    });
    expect(high.level).toBeCloseTo(0.45);
    rack.change(x, 'go', 6, bpm);
    expect(rack.advance(6, bpm)[1]).toMatchObject({
      cue: x.steps[0],
      previous: x.steps[1],
      previousAge: 1,
      mix: 0,
    });
  });

  it('restores the override after a held bump and fades a standalone press from full', () => {
    const { rack, x } = desk({ level: 0.25 });
    rack.change(x, 'level', 0, bpm, 0.4);
    rack.change(x, 'go', 0, bpm);
    rack.change(x, 'bump', 1, bpm);
    expect(rack.status(x, 1, bpm)).toMatchObject({ on: true, bump: true, output: 1, level: 0.4 });
    expect(rack.held()).toEqual([x]);
    rack.change(x, 'level', 1, bpm, 0.7);
    rack.change(x, 'release', 1.2, bpm);
    expect(rack.held()).toEqual([]);
    expect(rack.advance(1.2, bpm)[0].level).toBe(0.7);
    expect(x.level).toBe(0.25);
    rack.reset();
    expect(rack.level(x)).toBe(0.25);
    rack.change(x, 'bump', 2, bpm);
    rack.change(x, 'release', 3, bpm);
    expect(rack.active()).toEqual([]);
    expect(rack.status(x, 3.5, bpm)).toMatchObject({ output: 0.5, tail: true, bump: false, on: false });
    expect(rack.advance(4, bpm)).toEqual([]);
    expect(rack.occupied).toBe(false);
  });

  it('restarts from the current release level and never applies a nonfinite override', () => {
    const { rack, x } = desk({ attack: 2 });
    rack.change(x, 'level', 0, bpm, 10);
    rack.change(x, 'level', 0, bpm, NaN);
    expect(rack.level(x)).toBe(1);
    rack.change(x, 'go', 0, bpm);
    rack.change(x, 'off', 1, bpm);
    rack.change(x, 'off', 1.25, bpm);
    expect(rack.advance(1.5, bpm)[0].level).toBe(0.25);
    rack.change(x, 'go', 1.5, bpm);
    expect(rack.advance(1.5, bpm)[0].level).toBe(0.25);
    expect(rack.advance(2.5, bpm)[0].level).toBe(0.625);
  });

  it('orders late queue callbacks by requested beat, supporting cancellation and explicit off', () => {
    const { rack, x, y } = desk();
    expect(rack.queue(x, 2)).toBe(true);
    expect(rack.queue(x, 2)).toBe(false);
    rack.queue(x, 2);
    rack.queue(y, 1);
    expect(rack.queued).toBe(2);
    expect(rack.advance(0.75, bpm)).toEqual([]);
    const fired: [string, number][] = [];
    const result = rack.advance(2.5, bpm, (x, t) => fired.push([x.id, t]));
    expect(fired).toEqual([
      [y.id, 1],
      [x.id, 2],
    ]);
    expect(result.map((f) => f.time)).toEqual([1.5, 0.5]);
    expect(rack.queued).toBe(0);
    rack.queue(x, 3);
    rack.change(x, 'off', 2.5, bpm);
    expect(rack.advance(4, bpm).map((f) => f.cue)).toEqual([y.steps[0]]);
    rack.queue(x, 5);
    rack.cancel();
    expect(rack.status(x, 5, bpm).queued).toBe(false);
  });

  it('cross-releases only other members of the same exclusive group', () => {
    const { rack, x, y, show } = desk({ exclusive: 3 });
    y.exclusive = 3;
    const z = { ...makeExecutor(3, [show.cues[3]]), exclusive: 4 };
    rack.change(z, 'go', 0, bpm);
    rack.change(x, 'go', 0, bpm);
    rack.change(y, 'go', 1, bpm);
    expect(rack.active()).toEqual([z, y]);
    expect(rack.status(x, 1.25, bpm)).toMatchObject({ tail: true, on: false, output: 0.75 });
    expect(rack.advance(2, bpm).map((f) => f.cue)).toEqual([z.steps[0], y.steps[0]]);
  });

  it('wraps loops on beat, caps each fade at the step time and auditions specific steps', () => {
    const { rack, x } = desk({ mode: 'loop', beat: 1 });
    rack.change(x, 'go', 2, bpm);
    expect(rack.advance(3.125, bpm)[0]).toMatchObject({
      cue: x.steps[0],
      previous: x.steps[1],
      mix: 0.25,
      cueAge: 0.125,
      previousAge: 0.625,
    });
    expect(rack.status(x, 3.125, bpm)).toMatchObject({ step: 0, progress: 0.25 });
    expect(auditionExecutor(x, bpm, 0.625)).toMatchObject({ cue: x.steps[1], mix: 0.25 });
    expect(auditionExecutor(x, bpm, 0.625, 1)).toMatchObject({ cue: x.steps[0], mix: 1 });
    expect(auditionExecutor(x, bpm, 1.125)).toEqual(rack.advance(3.125, bpm)[0]);
  });

  it('times out a one-shot at the original deadline even if updates skip the final step', () => {
    const { rack, x } = desk({ mode: 'once', beat: 1 });
    rack.change(x, 'go', 1, bpm);
    expect(rack.advance(2.75, bpm)[0]).toMatchObject({ cue: x.steps[1], level: 0.25 });
    expect(rack.advance(3, bpm)).toEqual([]);
    rack.change(x, 'bump', 4, bpm);
    expect(rack.advance(8, bpm)[0]).toMatchObject({ cue: x.steps[1], level: 1 });
    rack.change(x, 'release', 8, bpm);
    expect(rack.advance(9, bpm)).toEqual([]);
  });
});

describe('record and replay', () => {
  it('coalesces adjacent fader samples but preserves intervening actions and monotonic timestamps', () => {
    const { x, y } = desk();
    const recorder = new TakeRecorder(80);
    recorder.append(-1, x, 'go');
    recorder.append(NaN, x, 'off');
    recorder.append(0.1, x, 'level', 0.2);
    recorder.append(0.11, x, 'level', 0.4);
    recorder.append(0.111, x, 'go');
    recorder.append(0.112, x, 'level', 0.6);
    recorder.append(0.112, y, 'level', 0.1);
    recorder.append(0.09, y, 'off');
    expect(recorder.events).toEqual([
      { at: 0.1, executor: x.id, action: 'level', value: 0.4 },
      { at: 0.111, executor: x.id, action: 'go' },
      { at: 0.112, executor: x.id, action: 'level', value: 0.6 },
      { at: 0.112, executor: y.id, action: 'level', value: 0.1 },
      { at: 0.112, executor: y.id, action: 'off' },
    ]);
    const fit = scaleTake(recorder.events, 2, 0.222)!;
    expect(fit.map((e) => e.at)).toEqual([0.2, 0.222, 0.222, 0.222, 0.222]);
    expect(recorder.events.at(-1)?.at).toBe(0.112);
  });

  it('retains the first complete take if the event limit is reached', () => {
    const { show, x } = desk();
    const recorder = new TakeRecorder(0);
    for (let i = 0; i < maxTake; i++) recorder.append(i / 1000, x, 'go');
    expect(() => recorder.append(9, x, 'off')).toThrow(/full/);
    expect(recorder.events).toHaveLength(maxTake);
    validateExecutors({ ...show, take: recorder.events });
    expect(() =>
      validateExecutors({ ...show, take: [...recorder.events, recorder.events.at(-1)!] }),
    ).toThrow();
  });

  it('replays live events identically across skips, reverse seeks and same-time changes', () => {
    const { show, x, y, rack } = desk({ mode: 'loop', attack: 0.5 });
    const rec = new TakeRecorder(0);
    const samples: [number, Executor, TakeEvent['action'], number?][] = [
      [0.5, x, 'go'],
      [1, x, 'level', 0.3],
      [1, y, 'go'],
      [1.25, x, 'bump'],
      [1.5, x, 'release'],
      [2, y, 'off'],
      [2, x, 'off'],
    ];
    for (const [at, playback, action, value] of samples) rec.append(at, playback, action, value);
    show.take = rec.events;
    validateExecutors(show);
    for (const t of [0, 0.75, 1, 1.375, 2.375, 4, 1.5, 0.25, 1, 1, 2.25]) {
      const direct = new PlaybackRack();
      for (const [at, p, action, value] of samples) if (at <= t) direct.change(p, action, at, bpm, value);
      expect(rack.read(show, t)).toEqual(direct.advance(t, bpm));
    }
    expect(rack.read(show, 2.25)[0].cueAge).toBe(0.25);
    show.bpm = 60;
    expect(rack.read(show, 2.25)[0].cueAge).toBe(0.75);
    expect(rack.read(show, 2.25)[0].cue).toBe(x.steps[1]);
    const replacement = structuredClone(x);
    show.executors = [replacement, y];
    expect(rack.read(show, 2.25)[0].cue).toBe(replacement.steps[1]);
    show.take = [];
    expect(rack.read(show, 2.25)).toEqual([]);
    expect(rack.level(x)).toBe(x.level);
  });
});

describe('playback design and show validation', () => {
  it('stores independent snapshots including focus, colors and fixture masks', () => {
    const { show } = desk();
    const cue = show.cues[0],
      id = show.fixtures[0].id;
    cue.focus[id] = { pan: 30, tilt: 20 };
    cue.layers[0].mask = [id];
    const x = makeExecutor(3, [cue, cue]);
    expect(x.steps.map((c) => c.time)).toEqual([0, 1]);
    expect(new Set([cue, ...x.steps].map((c) => c.id)).size).toBe(3);
    expect(new Set([cue, ...x.steps].map((c) => c.layers[0].id)).size).toBe(3);
    x.steps[0].layers[0].mask!.pop();
    x.steps[0].focus[id].pan = 15;
    x.steps[0].layers[0].colors[0] = '#000000';
    for (const c of [cue, x.steps[1]]) {
      expect(c.layers[0].mask).toEqual([id]);
      expect(c.focus[id].pan).toBe(30);
      expect(c.layers[0].colors[0]).not.toBe('#000000');
    }
    expect(() => makeExecutor(1, [])).toThrow();
    expect(() => makeExecutor(1, Array(33).fill(cue))).toThrow();
  });

  it.each(Object.keys(deskStyles) as DeskStyle[])(
    'builds an editable %s page for a lone strip and a concert rig with muted fixtures',
    (style) => {
      for (const template of ['strip120', 'amphitheatre']) {
        const show = createShow(template);
        if (show.fixtures.length > 1) show.fixtures[1].enabled = false;
        const before = structuredClone(show);
        const entries = generatePage(show, style, 8);
        expect(entries.map((x) => x.slot)).toEqual([57, 58, 59, 60, 61, 62, 63, 64]);
        const next = replacePage(show, entries);
        validateShow(JSON.parse(JSON.stringify(next)));
        expect(show).toEqual(before);
        const active = show.fixtures.filter((f) => f.enabled);
        for (const x of entries)
          for (const step of x.steps)
            for (const l of step.layers) {
              const mask = l.mask;
              expect(
                active.some((f) => (mask ? mask.includes(f.id) : l.target === 'all' || f.group === l.target)),
              ).toBe(true);
              if (mask) expect(mask.every((id) => active.some((f) => f.id === id))).toBe(true);
            }
      }
    },
  );

  it('partitions wings across alternating chase steps and complementary stage looks', () => {
    const show = createShow('arena');
    const ids = show.fixtures.filter((f) => f.enabled && f.group === 'wings').map((f) => f.id);
    expect(ids.length).toBeGreaterThan(1);
    const theatre = generatePage(show, 'theatre', 1);
    const chase = generatePage(show, 'festival', 1)[3].steps;
    for (const [a, b] of [
      [theatre[3].steps[0], theatre[4].steps[0]],
      [chase[0], chase[1]],
    ]) {
      const left = a.layers[0].mask!,
        right = b.layers[0].mask!;
      expect([...left, ...right].sort()).toEqual([...ids].sort());
    }
    expect(chase[2].layers[0].mask).toEqual(chase[0].layers[0].mask);
  });

  it('replaces only requested slots and removes only obsolete take events', () => {
    const { show, x, y } = desk();
    show.take = [x, y].map((p) => ({ action: 'go', executor: p.id, at: 1 }));
    const z = makeExecutor(x.slot, [show.cues[1]]);
    const next = replacePage(show, [z]);
    expect(next.executors).toEqual([z, y]);
    expect(next.take).toEqual([show.take[1]]);
    expect(show.executors).toEqual([x, y]);
    expect(show.take).toHaveLength(2);
    expect(() => generatePage(show, 'club', 9)).toThrow();
    expect(() => generatePage(show, 'constructor' as DeskStyle, 1)).toThrow();
  });

  it('rejects invalid controls, stale fixture references and duplicate playback identities', () => {
    const { show, x, y } = desk();
    for (const bad of [
      { slot: 0 },
      { slot: y.slot },
      { slot: 65 },
      { id: y.id },
      { name: '\x00' },
      { mode: 'constructor' },
      { blend: '__proto__' },
      { exclusive: 9 },
      { level: NaN },
      { level: 1.01 },
      { beat: 0.1 },
      { attack: 31 },
      { release: -0.1 },
      { motion: 1 },
      { steps: [] },
      { steps: Array(33).fill(x.steps[0]) },
    ])
      expect(() => validateExecutors({ ...show, executors: [{ ...x, ...bad } as Executor, y] })).toThrow();
    x.steps[0].focus.missing = { pan: 0, tilt: 0 };
    expect(() => validateExecutors(show)).toThrow(/focus/);
    delete x.steps[0].focus.missing;
    x.steps[0].layers[0].mask = ['missing'];
    expect(() => validateExecutors(show)).toThrow();
  });

  it('checks total step count and recording order, links, level bounds and action payloads', () => {
    const { show, x } = desk();
    const full = Array.from({ length: 8 }, (_, i) => makeExecutor(i + 1, Array(32).fill(show.cues[0])));
    validateExecutors({ ...show, executors: full });
    expect(() =>
      validateExecutors({ ...show, executors: [...full, makeExecutor(9, [show.cues[0]])] }),
    ).toThrow(/256/);
    const start: TakeEvent = { at: 1, executor: x.id, action: 'go' };
    for (const bad of [
      { at: 0.9 },
      { at: show.duration + 1 },
      { executor: 'missing' },
      { action: 'level' },
      { action: 'level', value: 1.1 },
      { value: 0 },
      { action: 'unknown' },
    ])
      expect(() =>
        validateExecutors({ ...show, take: [start, { ...start, ...bad } as TakeEvent] }),
      ).toThrow();
  });
});
