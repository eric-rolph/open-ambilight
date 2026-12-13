import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { exportBundle, importBundle, parseBundle, productionZip, readBundle } from '../bundle';
import { alignSetRig } from '../setRig';
import { createSetItem, emptySet, parseSet, serializeSet } from '../setlist';
import { packPlayer, unpackPlayer } from '../playerPackage';
import { makeExecutor } from '../executorDesign';
import { fixture, createShow, makeLayer } from '../presets';
import { mergeRig, validateShow } from '../model';
import { autoPatch } from '../patch';
import { copyFixtureTiming, removeFixtureTiming } from '../fixtureTimingRefs';
import { applyRigCommand } from '../rigCommands';
import { applyTour } from '../tourShow';
import { laneBounds } from '../timingDesk';
import { detailLanes } from '../transition';

const delay = { start: 0.1, end: 0.7, ease: 'smooth' } as const;
const snap = { start: 0.2, end: 0.5, ease: 'hold' } as const;
const sourceRow = () => ({ pan: { ...delay }, iris: { ...snap } });
function program(prefix = 'x') {
  const s = createShow('blank');
  s.fixtures = autoPatch([
    fixture('moving_head', 'truss', 0.15, 0.23, 0.4, { id: prefix + '1', name: '=Key' }),
    fixture('moving_head', 'wings', 0.9, 0.27, 0.4, { id: prefix + '2', name: 'Glow' }),
  ]);
  s.bpm = 120;
  s.duration = 10;
  s.cues = [0, 5].map((time, i) => ({
    id: 'cue' + i,
    name: 'Pass ' + (i + 1),
    time,
    fade: 2,
    notes: '',
    focus: {},
    layers: [makeLayer({ target: 'all' })],
    ...(i === 1 ? { transition: { individual: { [prefix + '1']: sourceRow() } } } : {}),
  }));
  s.executors = [{ ...makeExecutor(3, s.cues), mode: 'loop', beat: 1, motion: true }];
  return validateShow(s);
}

describe('individual fixture timing in transferable shows', () => {
  it('treats timing as an explicit reference in cue, bank and replacement rig imports', () => {
    const a = program(),
      b = program('b');
    const modules = (['cues', 'playbacks'] as const).map((kind) => parseBundle(exportBundle(a, kind)));
    for (const m of modules) expect(m).toMatchObject({ refs: [{ id: 'x1' }] });
    const incoming = importBundle(importBundle(b, modules[0]), modules[1]);
    const swapped = importBundle(a, parseBundle(exportBundle(b, 'rig')));
    for (const next of [incoming, swapped]) {
      expect(next.cues[1].transition?.individual).toEqual({ b1: sourceRow() });
      expect(next.executors![0].steps[1].transition?.individual).toEqual({ b1: sourceRow() });
    }
    expect(a.cues[1].transition?.individual).toEqual({ x1: sourceRow() });
    const absent = createShow('blank');
    for (const m of modules) {
      expect(() => importBundle(absent, m)).toThrow(/Missing fixture/);
      const warnings: string[] = [];
      const omitted = importBundle(absent, m, { reconcile: 'omit', warnings });
      expect(warnings.join(' ')).toContain('unmatched fixtures');
      const cues = m.kind === 'cues' ? omitted.cues : omitted.executors![0].steps;
      expect(cues[1]).not.toHaveProperty('transition');
      expect(() => parseBundle(JSON.stringify({ ...m, refs: [] }))).toThrow(/fixture/i);
    }
  });
  it('keeps independent references on set alignment, storage and both player clocks', async () => {
    const a = program(),
      b = program('b');
    const list = { ...emptySet(), items: [createSetItem(a), createSetItem(b)] };
    const aligned = alignSetRig(parseSet(serializeSet(list)));
    expect(aligned.items[1].show.cues[1].transition?.individual).toEqual({ x1: sourceRow() });
    expect(aligned.items[1].show.executors![0].steps[1].transition?.individual).toEqual({ x1: sourceRow() });
    expect(list.items[1].show.cues[1].transition?.individual).toEqual({ b1: sourceRow() });
    for (const mode of ['timeline', 'stack'] as const) {
      const archive = await packPlayer({ mode, show: a, audio: 'clock', sensitivity: 1 });
      const { plan } = await unpackPlayer(archive.bytes);
      expect(plan.show).toEqual(a);
      expect((await packPlayer(plan)).digest).toBe(archive.digest);
    }
  });
  it('recovers a production ZIP and reports separate cue and beat-limited step delays safely', async () => {
    const s = program();
    const zip = productionZip(s);
    const saved = await readBundle(new Blob([zip]));
    expect(importBundle(createShow('blank'), saved)).toEqual(s);
    const files = unzipSync(zip);
    const rows = strFromU8(files['lighting/individual-timing.csv']).trim().split('\r\n');
    expect(rows).toHaveLength(5);
    expect(rows[1]).toContain(`2,"","","Pass 2",1,"x1","'=Key","pan","smooth",10,70,2,0.2,1.2`);
    expect(rows[2]).toContain('"iris","hold",20,50,2,1,0');
    expect(rows[3]).toContain('"",3,2,"Pass 2"');
    expect(rows[4]).toContain('"iris","hold",20,50,0.5,0.25,0');
    expect(strFromU8(files['README.txt'])).toContain('lighting/individual-timing.csv');
  });
  it('retains IDs on swaps and repatching, removes lost fixtures and copies curves by value', () => {
    const s = program();
    const original = structuredClone(s);
    const copy = { ...s.cues[1] };
    copyFixtureTiming(copy, 'x1', 'x2');
    copy.transition!.individual!.x2.iris!.end = 0.94;
    expect(s).toEqual(original);
    removeFixtureTiming(copy, 'x1');
    expect(copy.transition!.individual!.x2.iris!.end).toBe(0.94);
    removeFixtureTiming(copy, 'x2');
    expect(copy).not.toHaveProperty('transition');
    const merged = mergeRig(s, s.fixtures.slice(1));
    expect(merged.cues[1]).not.toHaveProperty('transition');
    expect(merged.executors![0].steps[1]).not.toHaveProperty('transition');
    expect(s).toEqual(original);
    applyRigCommand(s, 'fixtures all swap rivale-42');
    applyRigCommand(s, 'fixtures all patch auto');
    expect(s.cues[1].transition?.individual).toEqual({ x1: sourceRow() });
    applyRigCommand(s, 'fixtures 1 remove');
    expect(s.cues[1]).not.toHaveProperty('transition');
    expect(s.executors![0].steps[1]).not.toHaveProperty('transition');
    expect(validateShow(s)).toBe(s);
  });
  it('treats fixture IDs as own data properties while copying and removing', () => {
    const cue = program().cues[1];
    copyFixtureTiming(cue, 'constructor', 'x2');
    expect(cue.transition?.individual).toEqual({ x1: sourceRow() });
    copyFixtureTiming(cue, 'x1', '__proto__');
    const rows = cue.transition!.individual!;
    expect(Object.hasOwn(rows, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(rows)).toBe(Object.prototype);
    expect(rows['__proto__']).toEqual(sourceRow());
    removeFixtureTiming(cue, '__proto__');
    expect(cue.transition?.individual).toEqual({ x1: sourceRow() });
  });
  it('bounds the size of large one-to-many assignments before expanding them', () => {
    const a = program(),
      b = program('b');
    b.fixtures = Array.from({ length: 2048 }, (_, i) => ({ ...b.fixtures[0], id: 'lamp-' + i }));
    a.cues = Array.from({ length: 36 }, (_, i) => ({
      ...a.cues[1],
      id: 'cue' + i,
      time: i,
      transition: {
        individual: { x1: Object.fromEntries(detailLanes.map((k) => [k, delay])) },
      },
    }));
    a.duration = 40;
    expect(() =>
      applyTour(a, b, { mode: 'spread', roles: {}, pins: { x1: b.fixtures.map((f) => f.id) } }),
    ).toThrow(/Individual timing.*16 MiB/);
  });
  it('clones timings to all pinned fixtures and reports dropped assignments, including steps', () => {
    const a = program(),
      b = program('b');
    const pins = { x1: ['b1', 'b2'], x2: [] };
    for (const policy of ['roles', 'fixtures'] as const) {
      const { show } = applyTour(a, b, { mode: 'identity', roles: {}, pins }, 'same', policy);
      const rows = show.cues[1].transition!.individual!;
      expect(rows).toEqual({ b1: sourceRow(), b2: sourceRow() });
      rows.b1.iris!.start = 0.31;
      expect(rows.b2).toEqual(sourceRow());
      expect(show.executors![0].steps[1].transition?.individual).toEqual({
        b1: sourceRow(),
        b2: sourceRow(),
      });
      expect(a.cues[1].transition?.individual).toEqual({ x1: sourceRow() });
    }
    const lost = applyTour(a, b, { mode: 'identity', roles: {}, pins: { x1: [] } });
    expect(lost.show.cues[1]).not.toHaveProperty('transition');
    expect(lost.warnings.join(' ')).toContain('Removed individual timing with no destination assignment (2)');
  });
  it('preserves conflicting bank windows against the destination wave and keeps parent and child edits', () => {
    const a = program(),
      b = program('b');
    const q = a.cues[1];
    q.transition = {
      order: 'left',
      stagger: 0.4,
      groups: { truss: { start: 0.2, end: 0.6 }, wings: { start: 0.7, end: 1 } },
      up: { start: 0.25, end: 1, ease: 'in' },
      individual: { x1: { ...sourceRow(), position: { ...snap } } },
    };
    b.fixtures[0].group = 'wings';
    b.fixtures[0].x = 0.5;
    a.executors = [makeExecutor(2, a.cues)];
    const rules = { mode: 'identity' as const, roles: {}, pins: { x1: ['b1'], x2: ['b2'] } };
    const result = applyTour(a, b, rules, 'same', 'fixtures');
    for (const c of [result.show.cues[1], result.show.executors![0].steps[1]]) {
      expect(c.transition?.groups).toEqual({ wings: { start: 0.7, end: 1 } });
      const first = c.transition!.individual!.b1;
      expect(first.up?.start).toBeCloseTo(0.34); // .2 + (.6-.2)*(.4*.5 + .6*.25)
      expect(first.up?.end).toBeCloseTo(0.52);
      expect(first.up?.ease).toBe('in');
      expect(first.beam?.start).toBeCloseTo(0.28);
      expect(first.iris).toEqual(snap);
      expect(first.pan).toEqual(delay);
      expect(laneBounds(result.show, c, 'tilt', 0)).toEqual(snap);
      expect(laneBounds(result.show, c, 'zoom', 0)).toEqual(first.beam);
      expect(laneBounds(result.show, c, 'beam', 1).start).toBeCloseTo(0.808);
      expect(c.transition!.individual!.b2).toBeUndefined();
    }
    expect(result.warnings.join(' ')).toContain('Preserved merged group timing as individual overrides');
    const dynamic = applyTour(a, b, { ...rules, roles: { truss: 'wings' } }, 'same', 'roles');
    expect(dynamic.show.cues[1].transition!.individual!.b1).toEqual({ ...sourceRow(), position: snap });
  });
  it('preserves a solo strip pixel wave when a dormant preset shares its destination group', () => {
    const src = createShow('strip120'),
      dst = createShow('strip120');
    src.fixtures[0].group = 'truss';
    dst.fixtures[0].group = 'wings';
    src.cues[0].transition = { order: 'forward', stagger: 0.6, groups: { wings: { start: 0.4, end: 0.7 } } };
    const rules = {
      mode: 'identity' as const,
      roles: {},
      pins: { [src.fixtures[0].id]: [dst.fixtures[0].id] },
    };
    const { show } = applyTour(src, dst, rules, 'same', 'fixtures');
    expect(laneBounds(show, show.cues[0], 'color', 0, 0).start).toBe(0);
    expect(laneBounds(show, show.cues[0], 'color', 0, 119).start).toBeCloseTo(0.6);
    expect(show.cues[0].transition?.individual).toBeUndefined();
  });
  it('protects the default window of a group merged into a delayed bank', () => {
    const a = program(),
      b = program('b');
    a.cues[0].transition = { groups: { truss: { start: 0.5, end: 1 } } };
    b.fixtures[0].group = 'wings';
    const { show } = applyTour(
      a,
      b,
      { mode: 'identity', roles: {}, pins: { x1: ['b1'], x2: ['b2'] } },
      'same',
      'fixtures',
    );
    expect(laneBounds(show, show.cues[0], 'color', 0)).toEqual({ start: 0.5, end: 1, ease: 'linear' });
    expect(laneBounds(show, show.cues[0], 'color', 1)).toEqual({ start: 0, end: 1, ease: 'linear' });
  });
});
