import { expect, it } from 'vitest';
import { EMPTY_AUDIO_ANALYSIS as silence } from '../../driver/audioReactive';
import { makeExecutor } from '../executorDesign';
import { tracePlayer } from '../outputTrace';
import { autoPatch } from '../patch';
import { applyPersonality, type Personality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';
import { zoomArrivals, zoomFrame, zoomTolerance } from '../zoomArrivals';

const signal = new AbortController().signal;
const music = { audio: 'clock', sensitivity: 1 } as const;
const rivale = touringModes().find((m) => m.catalog === 'rivale-65')!;
const reverse: Personality = {
  manufacturer: 'Venue', name: 'Reverse', mode: 'Standard', cells: 1, panRange: 360, tiltRange: 180,
  channels: [
    { name: 'Master', role: 'dimmer' },
    { name: 'Zoom', role: 'zoom', range: [0, 255, 50, 5] },
  ],
};

function rig(mode = rivale) {
  const s = createShow('blank');
  s.master = s.levels.truss = 1;
  const f = applyPersonality(fixture('moving_head', 'truss', 0.5, 0.2, 0.5, { id: 'lamp' }), mode, true);
  f.zoomRate = 8;
  f.settleSeconds = 0.2;
  s.fixtures = [f];
  s.duration = 4;
  s.cues = [10, 48, 15].map((zoom, i) => ({
    ...s.cues[i], time: i, fade: 0,
    layers: [makeLayer({ effect: 'solid', target: 'all', level: 1, signal: 'off', movement: 'hold', zoom })],
  }));
  return { s, f };
}

it('matches an independently clocked Rivale player and its encoded lens across off-grid GOs and a long slow move', async () => {
  const { s, f } = rig();
  f.zoomRate = 1;
  s.duration = 13;
  s.cues[1].time = 0.502;
  s.cues[2].time = 12.007;
  s.cues[2].fade = 0.254;
  const saved = structuredClone(s);
  const [row] = await zoomArrivals(s, [2, 2], signal);
  expect(s).toEqual(saved);
  expect(row).toMatchObject({ index: 2, go: 12.007, firstAt: 12.025, at: 12.275, issues: 1 });
  expect(row.deadline).toBeCloseTo(12.261, 10);
  const c = row.checks[0];
  const reference = tracePlayer(s, music, 0);
  const slot = reference.patch.rows[0].spans[0].offset + 10;
  const values = new Map<number, number>();
  for (let ms = 0; ms <= row.at * 1000; ms += 25) {
    const wire = reference.read(ms);
    const angle = 4 + (48 * (wire[slot] * 256 + wire[slot + 1])) / 65535;
    const value = reference.output.aim.get(f.id)!.zoom!;
    expect(Math.abs(value - angle)).toBeLessThanOrEqual(24 / 65535 + 1e-10);
    values.set(ms / 1000, value);
  }
  expect(c.startZoom).toBeCloseTo(21.5);
  expect(c.startZoom).toBe(values.get(12));
  expect(c.goZoom).toBe(values.get(row.firstAt));
  expect(c.actualZoom).toBe(values.get(row.at));
  // Downstream holds must not overwrite the saved landing or leak into a nearby seek.
  expect(zoomFrame(row, row.at)?.aim.get(f.id)?.zoom).toBe(c.actualZoom);
  expect(zoomFrame(row, row.at - 0.025)).toBeUndefined();
  expect(zoomFrame(row, row.deadline)).toBeUndefined();
  expect(c.targetZoom).toBe(15);
  expect(c.late).toBeCloseTo(c.error + 0.2);
  expect(c.rateSeconds).toBeCloseTo(6.5);
  expect(c.required).toBeCloseTo(6.7);
  for (const [at, , actual] of c.trace!) expect(actual).toBe(values.get(at));
  expect(c.trace!.at(-1)).toEqual([row.at, c.targetZoom, c.actualZoom]);
});

it('caps interrupted fades at the last owned packet and flags a GO skipped entirely between packets', async () => {
  const { s } = rig();
  s.cues[1].fade = 2;
  s.cues[2].time = 2.001;
  s.cues.push({ ...s.cues[2], id: 'end', time: 2.024, fade: 3 });
  const [short, missed, last] = await zoomArrivals(s, [3, 2, 1], signal);
  expect(short).toMatchObject({ index: 1, go: 1, deadline: 2.001, at: 2, interrupted: true });
  expect(short.checks[0].targetZoom).toBeCloseTo(29);
  expect(missed).toMatchObject({ missed: true, interrupted: true, checks: [] });
  expect(last).toMatchObject({ go: 2.024, firstAt: 2.025, at: 3.975, deadline: 4, interrupted: true });
  expect(last.checks[0].startZoom).toBe(short.checks[0].actualZoom);
  s.cues[2].time = 2;
  s.cues[1].fade = 1;
  const [full] = await zoomArrivals(s, [1], signal);
  expect(full).toMatchObject({ interrupted: false, at: 1.975, deadline: 2 });
});

it('reports peak error during a delayed zoom part even when the landing is already settled', async () => {
  const { s, f } = rig();
  s.duration = 6;
  s.cues[2].time = 5;
  f.zoomRate = 40;
  s.cues[1].transition = {
    parts: [{ name: 'Lens', number: 1, fixtures: [f.id], lanes: ['zoom'], delay: 0.5, duration: 3, ease: 'linear' }],
    individual: { lamp: { zoom: { start: 0, end: 0.1, ease: 'linear' } } },
  };
  const [row] = await zoomArrivals(s, [1], signal);
  expect(row).toMatchObject({ go: 1, at: 4.5, issues: 0 });
  const c = row.checks[0];
  expect(c.peakAt).toBeCloseTo(1.8);
  expect(c.peakError).toBeGreaterThan(25);
  expect(c.error).toBeLessThan(zoomTolerance);
  expect(c.late).toBe(0);
  expect(c.trace!.length).toBeLessThanOrEqual(50);
  expect(c.trace![0]).toEqual([1, 10, 10]);
  expect(c.trace!.at(-1)![0]).toBe(4.5);
});

it('requires stationary dwell after arrival and carries settled history over GO', async () => {
  const { s, f } = rig();
  f.zoomRate = 3600;
  f.settleSeconds = 0.4;
  s.cues[1].fade = 0.5;
  s.cues[1].layers[0].zoom = 11;
  s.cues[2].layers[0].zoom = 11;
  const [opening, fade, held] = await zoomArrivals(s, [0, 1, 2], signal);
  expect(opening.checks[0].goLate).toBe(0);
  expect(fade.checks[0].error).toBeLessThan(zoomTolerance);
  expect(fade.late).toBeCloseTo(0.4);
  expect(held.checks[0].goLate).toBe(0);
  expect(held.issues).toBe(0);
});

it('distinguishes out-of-range requests, reversed stops, unknown calibration and a released lens', async () => {
  const { s, f } = rig(reverse);
  s.cues[1].layers[0].zoom = 60;
  delete s.cues[2].layers[0].zoom;
  const unknown = structuredClone(reverse);
  delete unknown.channels[1].range;
  s.fixtures.push(applyPersonality(fixture('spot', 'truss', 0.9, 0.2, 0.5, { dmxChannel: 7 }), unknown, true));
  const [cut, released] = await zoomArrivals(s, [1, 2], signal);
  expect(cut).toMatchObject({ clipped: 1, unmeasured: 1, issues: 1 });
  expect(cut.checks[0]).toMatchObject({ measured: true, requestedZoom: 60, targetZoom: 50, clipped: true });
  expect(cut.checks[1]).toMatchObject({ measured: false, rangeKnown: false, settleKnown: false, issue: false });
  expect(released.checks[0].targetZoom).toBe(5);
  const reference = tracePlayer(s, music, 0);
  const slot = reference.patch.rows[0].spans[0].offset + 1;
  for (let ms = 0; ms <= 2000; ms += 25) {
    const channel = reference.read(ms)[slot];
    if (ms !== 1000 && ms !== 2000) continue;
    const angle = (ms === 1000 ? cut : released).checks[0].actualZoom;
    expect(channel).toBe(Math.round((255 * (50 - angle)) / 45));
    expect(angle).toBe(reference.output.aim.get(f.id)!.zoom);
  }
});

it('inspects the recorded take during a dark hold, including its effect on the next arrival', async () => {
  const { s } = rig();
  s.cues[1].layers[0].level = 0;
  const ex = { ...makeExecutor(1, [s.cues[2]]), motion: true, attack: 0, release: 0 };
  s.executors = [ex];
  const [blank, base] = await zoomArrivals(s, [1, 2], signal);
  expect(blank.checks[0].dark).toBe(true);
  s.take = [{ executor: ex.id, action: 'go', at: 1.5 }, { executor: ex.id, action: 'off', at: 1.9 }];
  const [lit, next] = await zoomArrivals(s, [1, 2], signal);
  expect(lit.checks[0].dark).toBe(false);
  expect(lit.checks[0].lastLitAt).toBe(1.875);
  expect(lit.checks[0].litHash).not.toBe(blank.checks[0].litHash);
  expect(next.checks[0].startZoom).not.toBe(base.checks[0].startZoom);
});

it('sees the settled arrival of an early zoom mark even if its dark cue was not selected', async () => {
  const { s, f } = rig();
  f.zoomRate = 40;
  s.cues[1].layers[0].level = 0;
  const [before] = await zoomArrivals(s, [2], signal);
  expect(before.issues).toBe(1);
  s.cues[2].marks = {
    lamp: { mode: 'early', delay: 0, duration: 0.3, settle: 0.2, lanes: ['zoom'] },
  };
  const [after] = await zoomArrivals(s, [2], signal);
  expect(after.checks[0]).toMatchObject({ goTarget: 15, goLate: 0, issue: false });
  expect(after.checks[0].startZoom).toBeCloseTo(15, 2);
});

it('keeps 400 independently patched drives aligned and omits only muted, fixed and unaddressed lenses', async () => {
  const { s, f } = rig();
  s.duration = 1;
  s.cues.length = 2;
  s.cues[1].time = 0.4;
  s.cues[1].fade = 0.4;
  const bank = Array.from({ length: 400 }, (_, i) => ({ ...f, id: 'lens-' + i, zoomRate: 4 + i / 10 }));
  s.fixtures = autoPatch([fixture('moving_head', 'truss'), { ...f, enabled: false }, ...bank]);
  const progress: number[][] = [];
  const [row] = await zoomArrivals(s, [1], signal, (n, total) => progress.push([n, total]));
  expect(progress[0]).toEqual([0, 40]);
  expect(progress.at(-1)).toEqual([40, 40]);
  expect(row.checks).toHaveLength(400);
  expect(row.issues).toBe(400);
  expect(row.checks[0].fixture).toBe(2);
  expect(row.checks.at(-1)!.fixture).toBe(401);
  expect(row.checks.at(-1)!.actualZoom).toBeGreaterThan(row.checks[0].actualZoom);
});

it('schedules a single monotonic timeline, supports cancellation and bounds oversized reports', async () => {
  const { s, f } = rig();
  const ticks: number[] = [];
  await zoomArrivals(s, [1], signal, undefined, (t) => { ticks.push(t); return silence; });
  expect(ticks).toEqual(Array.from({ length: 80 }, (_, i) => i / 40));
  const job = new AbortController();
  await expect(zoomArrivals(s, [2], job.signal, undefined, () => {
    job.abort();
    return silence;
  })).rejects.toMatchObject({ name: 'AbortError' });
  await expect(zoomArrivals(s, [-1], signal)).rejects.toThrow(/existing cues/);
  f.enabled = false;
  expect((await zoomArrivals(s, [1], signal))[0].checks).toEqual([]);
  f.enabled = true;
  s.fixtures = Array.from({ length: 1024 }, (_, i) => ({ ...f, id: 'fixture' + i }));
  s.cues = Array.from({ length: 257 }, (_, i) => ({ ...s.cues[0], id: 'q' + i, time: i }));
  await expect(zoomArrivals(s, s.cues.map((_, i) => i), signal)).rejects.toThrow(/256 cues/);
});
