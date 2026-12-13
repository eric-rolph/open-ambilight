import { afterEach, describe, expect, it, vi } from 'vitest';
import { auditCsv, auditTransfer, cueChecks } from '../tourAudit';
import { applyTour } from '../tourShow';
import { makeExecutor } from '../executorDesign';
import { type Cue, type Fixture, type Layer, validateShow } from '../model';
import { createShow, fixture, makeLayer } from '../presets';

function strip(id: string, ledCount = 12, enabled = true) {
  return fixture('strip', 'center', 0.5, 0.5, 0.5, { id, name: id, ledCount, enabled });
}
function head(id: string) {
  return fixture('moving_head', 'truss', 0.5, 0.5, 0.3, { id, name: id });
}
function scene(name: string, props: Partial<Layer>): Cue {
  return {
    id: name,
    name,
    time: 0,
    fade: 0,
    notes: '',
    focus: {},
    layers: [
      makeLayer({
        effect: 'solid',
        colors: ['#ff0000', '#ff0000', '#ff0000'],
        level: 1,
        signal: 'off',
        ...props,
      }),
    ],
  };
}
function venue(fixtures: Fixture[], ...cues: Cue[]) {
  const s = createShow('blank');
  s.master = 1;
  s.fixtures = fixtures;
  s.cues = cues.map((cue, i) => ({ ...cue, time: 5 * i }));
  return validateShow(s);
}
function transfer() {
  const source = venue(
    [head('gone'), head('mover'), strip('only-playback')],
    scene('Solo', { mask: ['gone'] }),
    scene('Lit strip', { mask: ['mover'] }),
    scene('Intentionally dark', { mask: [] }),
  );
  source.executors = [
    makeExecutor(47, [
      scene('=Accent', { mask: ['only-playback'] }),
      scene('Last special', { mask: ['gone'] }),
    ]),
  ];
  const dest = venue(
    [strip('main'), strip('encore'), strip('spare'), strip('disabled', 12, false)],
    scene('Ignore this', {}),
  );
  const result = applyTour(
    source,
    dest,
    {
      mode: 'identity',
      roles: {},
      pins: {
        gone: [],
        mover: ['main'],
        'only-playback': ['encore'],
      },
    },
    'same',
    'fixtures',
  );
  return { source, after: result.show };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('rendered tour check', () => {
  it('isolates every exact playback step at its programmed level', () => {
    const { source, after } = transfer();
    after.executors![0].level = 0;
    const row = cueChecks(source, after).run(3);
    expect(row.before.lit).toBe(1);
    expect(row.after.lit).toBe(0);
    expect(row.change).toBe('Lost light');
  });
  it('samples actual masks, reports lost light separately from a head replaced by a strip, and preserves intentionally dark looks', () => {
    const { source, after } = transfer();
    const saved = structuredClone({ source, after });
    const checks = cueChecks(source, after);
    expect(checks.count).toBe(5);
    const gone = checks.run(0);
    expect(gone).toMatchObject({
      cue: 0,
      name: 'Solo',
      at: 0,
      before: { lit: 1, movers: 1, peak: 255 },
      after: { lit: 0, movers: 0, peak: 0, light: 0 },
      change: 'Lost light',
    });
    expect(gone.before.light).toBeCloseTo(1 / 14);
    const converted = checks.run(1);
    expect(converted).toMatchObject({
      cue: 1,
      at: 5,
      before: { lit: 1, movers: 1 },
      after: { lit: 1, movers: 0, peak: 255 },
      change: 'No lit heads',
    });
    expect(converted.after.light).toBeCloseTo(0.25);
    const dark = checks.run(2);
    expect(dark.change).toBe('');
    expect(dark.before.peak).toBe(0);
    expect(dark.after.lit).toBe(0);
    expect(checks.run(1)).toEqual(converted);
    expect({ source, after }).toEqual(saved);
  });
  it('attributes light to playback steps, excluding disabled and playback-only fixtures from the unused report', () => {
    const { source, after } = transfer();
    const checks = cueChecks(source, after);
    for (let i = 0; i < source.cues.length; i++) checks.run(i);
    expect(checks.unused()).toEqual([2, 3]);
    const accent = checks.run(3);
    expect(accent).toMatchObject({
      slot: 47,
      step: 0,
      name: '=Accent',
      before: { lit: 1, movers: 0 },
      after: { lit: 1, movers: 0 },
    });
    expect(checks.run(4)).toMatchObject({ slot: 47, step: 1, name: 'Last special', change: 'Lost light' });
    expect(checks.unused()).toEqual([3]);
  });
  it('flags new light from a dynamic destination group while a frozen group remains empty', () => {
    const source = venue([strip('pixels')], scene('Unassigned truss', { target: 'truss' }));
    const destination = venue([strip('pixels'), head('added')], scene('Destination', {}));
    const policies = ['roles', 'fixtures'] as const;
    const rows = policies.map((mode) =>
      cueChecks(
        source,
        applyTour(source, destination, { mode: 'identity', roles: {}, pins: {} }, 'same', mode).show,
      ).run(0),
    );
    expect(rows[0]).toMatchObject({ before: { lit: 0 }, after: { lit: 1, movers: 1 }, change: 'New light' });
    expect(rows[1]).toMatchObject({ before: { lit: 0 }, after: { lit: 0 }, change: '' });
  });
  it('uses a pixel-weighted light mean and distinguishes level changes from total loss', () => {
    const small = venue([strip('one', 1), strip('many', 9)], scene('Key', { mask: ['one'] }));
    const large = structuredClone(small);
    large.cues[0].layers[0].mask = ['many'];
    const result = cueChecks(small, large).run(0);
    expect(result.before.light).toBeCloseTo(0.1);
    expect(result.after.light).toBeCloseTo(0.9);
    expect(result.change).toBe('Higher level');
    expect(cueChecks(large, small).run(0).change).toBe('Lower level');
    const blank = venue([], scene('Empty', {}));
    expect(cueChecks(blank, blank).run(0).before).toEqual({ lit: 0, movers: 0, peak: 0, light: 0 });
  });
  it('writes track cue numbers and one-based playback steps into separate guarded CSV columns', async () => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => queueMicrotask(() => cb(0)));
    const { source, after } = transfer();
    const report = await auditTransfer(source, after, new AbortController().signal, vi.fn());
    expect(report.unused).toEqual([3]);
    const [header, ...rows] = auditCsv(report).trimEnd().split('\r\n');
    expect(header).toContain('"New mean RGB max (%)"');
    expect(rows).toHaveLength(5);
    expect(rows[0]).toMatch(/^1,"","","Solo",0,1,1,255,7\.143,0,0,0,0,"Lost light"$/);
    expect(rows[3]).toContain('"",47,1,"\'=Accent","",1,0,255');
    expect(rows[4]).toMatch(/^"",47,2,"Last special","".*"Lost light"$/);
  });
  it('honors cancellation both before preparation and while yielding between rows', async () => {
    const { source, after } = transfer();
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 20));
    const controller = new AbortController(),
      progress = vi.fn();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
      queueMicrotask(() => {
        controller.abort();
        cb(now);
      }),
    );
    await expect(auditTransfer(source, after, controller.signal, progress)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(progress).toHaveBeenCalledWith(1, 5);
    expect(progress).toHaveBeenCalledOnce();
    progress.mockClear();
    await expect(auditTransfer(source, after, controller.signal, progress)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(progress).not.toHaveBeenCalled();
  });
});
