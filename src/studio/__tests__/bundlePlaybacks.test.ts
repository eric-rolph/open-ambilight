import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import {
  bundleSummary,
  exportBundle,
  parseBundle,
  importBundle,
  productionZip,
  readBundle,
  playbacksCsv,
} from '../bundle';
import { validateShow } from '../model';
import { createShow, fixture } from '../presets';
import { autoPatch } from '../patch';
import type { Executor } from '../executors';

function rig(id = 'a', name = 'Back spot') {
  const show = createShow('arena');
  show.duration = 60;
  show.bpm = 120;
  show.fixtures = autoPatch([fixture('moving_head', 'truss', 0.4, 0.6, 0.8, { id, name })]);
  const first = show.cues[0];
  first.focus = {};
  first.layers = [{ ...first.layers[0], target: 'all', mask: undefined }];
  show.cues = [first];
  delete show.set;
  delete show.effects;
  delete show.executors;
  delete show.take;
  return validateShow(show);
}
function desk(id = 'a', slots = [1, 2], length = 2) {
  const show = rig(id);
  show.executors = slots.map((slot): Executor => ({
    id: 'x' + slot,
    slot,
    name: 'Bank ' + slot,
    mode: 'loop',
    beat: 2,
    attack: 0.4,
    release: 1.2,
    blend: 'htp',
    level: 0.75,
    motion: true,
    exclusive: 2,
    steps: Array.from({ length }, (_, i) => {
      const c = structuredClone(show.cues[0]);
      c.id = 'step' + i;
      c.time = i;
      c.notes = 'Crew note';
      c.focus = { [id]: { pan: 20, tilt: -15 } };
      c.layers[0].mask = i ? [] : [id];
      return c;
    }),
  }));
  const executor = show.executors[0].id;
  show.take = [
    { at: 0, executor, action: 'level', value: 0.6 },
    { at: 0, executor, action: 'go' },
    { at: 45, executor, action: 'off' },
  ];
  return validateShow(show);
}
function bank(show = desk()) {
  const b = parseBundle(exportBundle(show, 'playbacks'));
  if (b.kind !== 'playbacks') throw Error('Expected playback module.');
  return b;
}

describe('production playback exchange', () => {
  it('recovers the whole show and a reusable independent bank without transport state', async () => {
    const show = desk();
    const archive = productionZip({ ...show, ...{ replay: true, armed: true } });
    const files = unzipSync(archive);
    expect(JSON.parse(strFromU8(files['show.json']))).toEqual(show);
    expect(files['lighting/playbacks.csv']).toEqual(new TextEncoder().encode(playbacksCsv(show)));
    expect(parseBundle(strFromU8(files['modules/playbacks.json']))).toEqual(bank(show));
    const b = await readBundle(new Blob([archive]));
    expect(b).not.toHaveProperty('replay');
    expect(importBundle(rig(), b)).toEqual(show);
    const legacy = rig();
    expect(importBundle(show, parseBundle(exportBundle(legacy, 'show')))).toEqual(legacy);
  });
  it('relinks steps to the new plot, leaving main cues intact and clearing stale events on replace', () => {
    const show = desk('b', [5]);
    const module = bank();
    expect(module.refs.map((f) => f.id)).toEqual(['a']);
    expect(bundleSummary(module)).toMatch(/2 playbacks.*4 steps.*3 recorded/);
    const imported = importBundle(show, { ...module, take: undefined });
    expect(imported.take).toBeUndefined();
    expect(imported.cues).toEqual(show.cues);
    expect(imported.executors?.map((x) => x.slot)).toEqual([1, 2]);
    const c = imported.executors![1].steps[0];
    expect(c.layers[0].mask).toEqual(['b']);
    expect(c.focus).toEqual({ b: { pan: 20, tilt: -15 } });
    expect(importBundle(show, bank(rig())).executors).toEqual([]);
    expect(importBundle(show, bank(rig()), { mode: 'append' })).toEqual(show);
  });
  it('reserves free source slots, remaps recordings, and keeps stable ordering at ties', () => {
    const dest = desk('b', [1]);
    dest.duration = 20;
    dest.take!.pop();
    dest.bpm = 128;
    const incoming = bank();
    const before = structuredClone([dest, incoming]);
    const warnings: string[] = [];
    const next = importBundle(dest, incoming, { mode: 'append', warnings });
    expect(next.bpm).toBe(128);
    expect(next.duration).toBe(45);
    expect(next.executors?.map((x) => x.slot)).toEqual([1, 3, 2]);
    const x = next.executors![1];
    expect(x.id).not.toBe('x1');
    expect(x.steps[0].id).not.toBe(incoming.executors[0].steps[0].id);
    expect(x.steps[0].layers[0].id).not.toBe(incoming.executors[0].steps[0].layers[0].id);
    expect(x.steps[0].layers[0].mask).toEqual(['b']);
    expect(next.take).toEqual([...dest.take!, ...incoming.take!.map((e) => ({ ...e, executor: x.id }))]);
    expect(warnings.join(' ')).toMatch(/1 → 3.*exclusive.*Extended.*128 BPM/);
    expect([dest, incoming]).toEqual(before);
  });
  it('finds references used only in playback steps on rig replacement and never broadens a lost mask', () => {
    const s = desk();
    const linked = importBundle(s, parseBundle(exportBundle(rig('b'), 'rig')));
    expect(linked.executors![0].steps[0].layers[0].mask).toEqual(['b']);
    expect(linked.executors![0].steps[0].focus).toHaveProperty('b');
    expect(linked.take).toEqual(s.take);
    const wrong = rig('c', 'Other');
    const wrongRig = parseBundle(exportBundle(wrong, 'rig'));
    for (const [target, b] of [
      [s, wrongRig],
      [wrong, bank(s)],
    ] as const) {
      expect(() => importBundle(target, b)).toThrow(/Missing fixture/);
      const next = importBundle(target, b, { reconcile: 'omit' });
      const c = next.executors![0].steps[0];
      expect(c.layers[0].mask).toEqual([]);
      expect(c.focus).toEqual({});
    }
    const ambiguous = rig('b');
    ambiguous.fixtures = autoPatch([...ambiguous.fixtures, { ...ambiguous.fixtures[0], id: 'c' }]);
    expect(() => importBundle(ambiguous, bank(s))).toThrow(/Ambiguous/);
  });
  it('guards combined limits without partial changes or stale review warnings', () => {
    const b = bank();
    const full = desk(
      'b',
      Array.from({ length: 64 }, (_, i) => i + 1),
      1,
    );
    const steps = desk('b', [1, 2, 3, 4, 5, 6, 7, 8], 32);
    const events = desk('b');
    events.take = Array.from({ length: 8192 }, () => ({ at: 1, executor: 'x1', action: 'go' }));
    for (const [s, reason] of [
      [full, /slots/],
      [steps, /256/],
      [events, /8,192/],
    ] as const) {
      const before = structuredClone(s);
      const warnings: string[] = [];
      expect(() => importBundle(s, b, { mode: 'append', warnings })).toThrow(reason);
      expect(s).toEqual(before);
      expect(warnings).toEqual([]);
    }
  });
  it('rejects invalid recording, routing, automation and step fields in either wire format', () => {
    for (const kind of ['show', 'playbacks'] as const) {
      const good = JSON.parse(exportBundle(desk(), kind));
      const [x] = good.executors,
        c = x.steps[0];
      const checks = [
        { replay: true },
        { executors: [{ ...x, autostart: true }] },
        { executors: [{ ...x, slot: 65 }] },
        { executors: [x, { ...x, id: 'new' }] },
        { executors: [x, { ...x, slot: 5 }] },
        { executors: [{ ...x, attack: -1 }] },
        { executors: [{ ...x, steps: [] }] },
        { executors: [{ ...x, steps: [c, c] }] },
        { executors: [{ ...x, steps: [{ ...c, focus: { absent: { pan: 0, tilt: 0 } } }] }] },
        { executors: [{ ...x, steps: [{ ...c, layers: [{ ...c.layers[0], mask: ['absent'] }] }] }] },
        { executors: [{ ...x, steps: [{ ...c, layers: [{ ...c.layers[0], runtime: true }] }] }] },
        { take: [{ ...good.take[0], action: 'go' }] },
        { take: [{ ...good.take[1], action: 'level' }] },
        { take: [{ ...good.take[1], executor: 'unknown' }] },
        { take: [{ ...good.take[1], action: 'connect' }] },
        { take: [{ ...good.take[1], at: 61 }] },
        { take: [good.take[2], good.take[0]] },
      ];
      for (const bad of checks) expect(() => parseBundle(JSON.stringify({ ...good, ...bad }))).toThrow();
    }
    const b = bank();
    b.executors[0].slot = 0;
    expect(() => importBundle(rig(), b)).toThrow();
  });
  it('prints in slot order, protects formulas and distinguishes empty masks', () => {
    const show = desk('a', [11, 1]);
    show.executors![1].name = '=SUM(1,2)';
    const csv = playbacksCsv(show);
    expect(csv.split('\r\n')[1]).toContain('1,1,"\'=SUM(1,2)"');
    expect(csv).toContain('2,11,"Bank 11"');
    expect(csv).toContain('→ none');
    expect(csv).toContain('#1 20° / -15°');
    expect(csv).toContain('"Crew note",3');
    expect(csv).not.toContain('"go"');
  });
  it('identifies tracking policy and Assert scope instead of inactive snapshot blends',()=>{
    const s=desk();
    const x=s.executors![0];
    x.trackingPriority=42;x.priorityClass='swap';
    x.steps[0].assert={fixtures:{a:['level']}};
    const csv=playbacksCsv(s);
    expect(csv).toContain('Stored Assert');
    expect(csv.split('\r\n')[1]).toContain('"Swap","Soft LTP","#1 Level"');
    expect(csv.split('\r\n')[1]).not.toContain('Highest (HTP)');
  });
});
