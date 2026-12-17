import { describe, expect, it, vi } from 'vitest';
import { cadAlternatives, cadReplacements } from '../cadReplacements';
import { makeExecutor } from '../executorDesign';
import { previewMode, rehearseMode } from '../modeRehearsal';
import type { Show } from '../model';
import { nightfallShowcase } from '../nightfallShowcase';
import { tracePlayer } from '../outputTrace';
import { factory } from '../patchCommands';
import { applyPersonality } from '../personalities';
import { createShow, fixture } from '../presets';

const clock = { audio: 'clock', sensitivity: 1 } as const;
const move = { kind: 'move', owner: 'operator' } as const;
const head = (id: string, catalog: string, dmxChannel = 1) => ({
  ...applyPersonality(fixture('moving_head', 'truss', .5, .5, .5, { id, dmxChannel }),
    factory.find(p => p.catalog === catalog)!),
  enabled: true,
});
function solo() {
  const s = createShow('blank');
  s.fixtures = [head('fx', 'rivale-65')];
  s.cues[0].tracking = {
    fx: {
      indexedGobo: { ...move, value: 'rivale-65:3@forward35' },
      prism1: { ...move, value: 'rivale-65:1@reverse50' },
      pan: { ...move, value: 24 },
    },
  };
  return s;
}
const swap = (s: Show, key = 'rivale-42') => cadReplacements(s, new Map([[s.fixtures[0].id, key]]));

describe('isolated fixture mode rehearsal', () => {
  it('reads real selector and rotation bytes, including a recorded override and a narrower prism drive', () => {
    const s = solo();
    const bus = makeExecutor(3, [s.cues[0]]);
    bus.trackingPriority = 80;
    bus.steps[0].tracking = { fx: { indexedGobo: { ...move, value: 'rivale-65:6@reverse40' } } };
    s.executors = [bus];
    s.take = [{ executor: bus.id, at: .2, action: 'go' }];
    const staged = swap(s);
    const originals = structuredClone([s, staged]);
    const first = rehearseMode(s, staged, [0], .1, clock);
    const gobo = first.rows.find(r => r.control === 'indexedGobo')!;
    expect(gobo.change).toBe('translated');
    expect(gobo.before!.detent).toMatchObject({ token: 'rivale-65:3@forward35' });
    expect(gobo.after!.detent).toMatchObject({
      token: 'rivale-42:3@forward35', identity: gobo.before!.detent!.identity,
      label: '3 · Nested triangle · Forward 35%',
    });
    expect(gobo.before!.bytes.map(b => [b.part, b.channel, b.value])).toEqual([
      ['selector', 32, 34], ['drive', 33, 168], ['driveFine', 34, 180],
    ]);
    expect(gobo.after!.bytes.map(b => [b.channel, b.value])).toEqual([[21, 34], [22, 168], [23, 180]]);
    expect(first.rows.find(r => r.control === 'prism1')).toMatchObject({
      change: 'reduced',
      before: { drive: 2, detent: { token: 'rivale-65:1@reverse50' } },
      after: { drive: 1, detent: { token: 'rivale-42:1@reverse50' } },
    });
    const next = rehearseMode(s, staged, [0], .4, clock);
    expect(next.rows.find(r => r.control === 'indexedGobo')!.after!.detent!.token).toBe('rivale-42:6@reverse40');
    expect([s, staged]).toEqual(originals);
  });

  it('matches by stable ID across reordered revisions and never activates a previously muted unit', () => {
    const s = solo();
    s.fixtures.push({ ...head('off', 'rivale-65', 73), enabled: false }, head('same', 'rivale-42', 151));
    const staged = cadReplacements(s, new Map(s.fixtures.map(f => [f.id, 'rivale-42'])));
    staged.fixtures.reverse();
    const indices = [0, 2, 1];
    const detached = previewMode(s, staged, indices);
    expect(detached.fixtures.map(f => [f.id, f.enabled])).toEqual([['fx', true], ['off', false], ['same', true]]);
    detached.fixtures[0].personality!.channels[0].name = 'Detached edit';
    expect(staged.fixtures[2].personality!.channels[0].name).toBe('Pan');
    const report = rehearseMode(s, staged, indices, .1, clock, { fixture: 2, count: 50 });
    expect(report).toMatchObject({ active: 1, muted: 1, fixtures: 2, translated: 4, nextStart: null });
    expect(report.controls).toBe(report.total * 2);
    expect(report.rows.every(r => r.id === 'off' && r.fixture === 2 && !r.after?.detent)).toBe(true);
    expect(report.rows.flatMap(r => [...(r.before?.bytes ?? []), ...(r.after?.bytes ?? [])])
      .every(b => b.value === 0)).toBe(true);
    expect(staged.fixtures.map(f => f.enabled)).toEqual([true, false, false]);
    expect(s.fixtures.map(f => f.enabled)).toEqual([true, false, true]);
  });

  it('identifies missing RGB drives on a CMY substitution and combines generic fine pairs', () => {
    const s = createShow('blank');
    s.fixtures = [fixture('moving_head', 'truss', .5, .5, .5, {
      id: 'my/file.mp3', name: 'https://private.example', enabled: true, dmxChannel: 17, dmxUniverse: 3,
    })];
    const staged = swap(s);
    const r = rehearseMode(s, staged, [0], .4, clock, { count: 50 });
    expect(r.missingDrives).toBe(3);
    expect(r.rows.slice(0, 3).map(x => [x.control, x.change])).toEqual([
      ['red', 'missing'], ['green', 'missing'], ['blue', 'missing'],
    ]);
    expect(r.rows.find(x => x.control === 'pan')!.before!.bytes.map(b => [b.part, b.universe, b.channel]))
      .toEqual([['coarse', 3, 17], ['fine', 3, 18]]);
    expect(JSON.stringify(r)).not.toMatch(/private\.example|file\.mp3/);
    const page = rehearseMode(s, staged, [0], .4, clock, { start: 4, count: 2 });
    expect(page.rows).toEqual(r.rows.slice(3, 5));
    expect(page.nextStart).toBe(6);
  });

  it('joins reordered independent emitters by cell and component, retaining the entire footprint', () => {
    const s = createShow('blank');
    s.fixtures = [head('fx', 'rogue-r2x-wash-54')];
    const staged = swap(s, 'rogue-r2x-wash-54-ms');
    const r = rehearseMode(s, staged, [0], .4, clock, { count: 50 });
    expect(r.rows.filter(x => x.control === 'red').map(x =>
      [x.cell, x.change, x.before!.bytes[0].slot, x.after!.bytes[0].slot])).toEqual([
      [1, 'moved', 9, 15], [2, 'moved', 17, 23], [3, 'moved', 25, 31],
      [4, 'moved', 33, 39], [5, 'moved', 41, 47],
    ]);
    for (const side of ['before', 'after'] as const) {
      const slots = r.rows.flatMap(x => x[side]?.bytes.map(b => b.slot) ?? []).sort((a, b) => a - b);
      expect(slots).toEqual(Array.from({ length: 54 }, (_, i) => i + 1));
    }
  });

  it('pairs single-pixel RGB with an unnumbered fixture color instead of reporting lost emitters', () => {
    const s = createShow('blank');
    const strip = head('strip', 'jdc1-easy-11');
    delete strip.personality;
    strip.profile = 'rgb';
    s.fixtures = [strip];
    const r = rehearseMode(s, swap(s, 'jdc1-easy-11'), [0], .2, clock);
    expect(r.missingDrives).toBe(0);
    for (const control of ['red', 'green', 'blue']) {
      const color = r.rows.filter(row => row.control === control);
      expect(color).toHaveLength(1);
      expect(color[0].before?.bytes[0].role).toBe(control);
      expect(color[0].after?.bytes[0].role).toBe(control);
    }
  });

  it('accounts for every byte exactly once across all eligible factory pairs, including paged bars', () => {
    const s = createShow('blank');
    let pairs = 0;
    for (const source of factory) {
      const f = head('unit', source.catalog!);
      s.fixtures = [f];
      for (const { key } of cadAlternatives(f)) {
        const staged = swap(s, key);
        const rows = [];
        let start: number | null = 1;
        while (start !== null) {
          const report = rehearseMode(s, staged, [0], .025, clock, { start, count: 50 });
          rows.push(...report.rows);
          start = report.nextStart;
        }
        for (const side of ['before', 'after'] as const) {
          const width = (side === 'before' ? f : staged.fixtures[0]).personality!.channels.length;
          const bytes = rows.flatMap(row => row[side]?.bytes ?? []).sort((a, b) => a.slot - b.slot);
          expect(bytes).toHaveLength(width);
          expect(bytes.every((b, i) => b.slot === i + 1 && b.channel === i + 1 && Number.isInteger(b.value))).toBe(true);
        }
        pairs++;
      }
    }
    expect(pairs).toBeGreaterThanOrEqual(50);
  }, 15000);

  it('replays measured Nightfall at cue cadence and agrees with independent, continuous frame encoding', () => {
    const s = nightfallShowcase();
    expect(s.fixtures).toHaveLength(400);
    const staged = swap(s);
    const music = { audio: 'measured', sensitivity: 1.2 } as const;
    const progress = vi.fn();
    const frame = rehearseMode(s, staged, [0], 31.006, music, { progress });
    expect(frame).toMatchObject({
      history: { start: s.cues[6].time, frames: 33, rate: 40 },
      cue: 7, fixtures: 1, active: 1, reduced: 15, translated: 4, missingDrives: 0,
      audio: 'measured', sensitivity: 1.2, start: 1, nextStart: 13,
    });
    expect(frame.time).toBeCloseTo(31.005045);
    expect(progress).toHaveBeenLastCalledWith(33, 33);
    expect(new TextEncoder().encode(JSON.stringify(frame)).length).toBeLessThan(40_000);
    const all = rehearseMode(s, staged, [0], 31.006, music, { count: 50 });
    expect(all.rows.slice(0, 12)).toEqual(frame.rows);
    for (const side of ['before', 'after'] as const) {
      const show = structuredClone(side === 'before' ? s : staged);
      show.fixtures[0].enabled = true;
      const ref = tracePlayer(show, music, s.cues[6].time);
      for (let t = 0; t < 800; t += 25) ref.read(t);
      const wire = ref.read(800);
      const { spans, channels } = ref.patch.rows[0];
      const bytes = all.rows.flatMap(row => row[side]?.bytes ?? []).sort((a, b) => a.slot - b.slot);
      expect(bytes).toHaveLength(channels);
      expect(bytes.map(b => [b.universe, b.channel, b.value])).toEqual(Array.from({ length: channels }, (_, i) =>
        [spans[0].universe, spans[0].channel + i, wire[spans[0].offset + i]]));
    }
    expect(staged.fixtures[0].enabled).toBe(false);
  }, 15000);

  it('snaps inside the requested cue and rejects invalid selections, timelines, and proposals', () => {
    const s = solo();
    const staged = swap(s);
    const at = s.cues[1].time - .0001;
    const r = rehearseMode(s, staged, [0], at, clock);
    expect(r.cue).toBe(1);
    expect(r.time).toBeLessThan(s.cues[1].time);
    for (const indices of [[], [-1], [1], [0, 0]]) expect(() => previewMode(s, staged, indices)).toThrow();
    for (const options of [{ start: 200 }, { count: 0 }, { count: 51 }, { fixture: 2 }]) {
      expect(() => rehearseMode(s, staged, [0], 0, clock, options)).toThrow();
    }
    expect(() => rehearseMode(s, staged, [0], NaN, clock)).toThrow();
    expect(() => rehearseMode(s, staged, [0], 0, { ...clock, audio: 'recording' })).toThrow();
    expect(() => previewMode(s, s, [0])).toThrow(/different/);
    staged.fixtures[0].enabled = true;
    expect(() => previewMode(s, staged, [0])).toThrow(/muted/);
    staged.fixtures[0].id = 'wrong';
    expect(() => previewMode(s, staged, [0])).toThrow(/IDs/);
    staged.duration += 1;
    expect(() => previewMode(s, staged, [0])).toThrow(/timeline/);
  });
});
