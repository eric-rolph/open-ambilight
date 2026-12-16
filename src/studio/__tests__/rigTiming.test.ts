import { expect, it } from 'vitest';
import { exampleInput, runLab } from '../rigLab';
import { RigTiming } from '../rigTiming';

it('keeps the earliest tied tick, including a zero-duration sample at the start', () => {
  const meter = new RigTiming(2, 2);
  meter.sample(0, 0, 50, 50, 50, 50, 50);
  meter.sample(1, 1, 51, 51, 51, 51, 51);
  const { timing, p99Ms, overBudget } = meter.finish();
  expect([p99Ms, overBudget, timing.readyP99Ms, timing.readyOver, timing.longestOver]).toEqual([0, 0, 0, 0, 0]);
  expect(timing.slowest).toMatchObject({ tick: 0, atMs: 0, cue: 1, totalMs: 0 });
  expect(timing.slowestReady).toEqual(timing.slowest);
  expect(timing.byCue[1]).toMatchObject({ tick: 1, atMs: 25, cue: 2 });
  expect(() => new RigTiming(0, 1).finish()).toThrow(/No rehearsal frames/);
});

it('counts only cycles strictly above 25 ms and carries a streak across cue boundaries', () => {
  const meter = new RigTiming(6, 2);
  meter.sample(0, 0, 0, 20, 25, 25, 25);
  meter.sample(1, 0, 30, 50, 55, 55, 55.125);
  meter.sample(2, 1, 60, 80, 85.125, 86, 87);
  meter.sample(3, 1, 90, 110, 115, 115, 115);
  meter.sample(4, 1, 120, 140, 145.125, 146, 147);
  meter.sample(5, 1, 150, 151, 152, 153, 154);
  const { timing, overBudget } = meter.finish();
  expect(overBudget).toBe(3);
  expect(timing).toMatchObject({ budgetMs: 25, readyOver: 2, longestOver: 2 });
  expect(timing.slowest.tick).toBe(2);
  expect(timing.slowestReady.tick).toBe(2);
  expect(timing.byCue.map((c) => c?.tick)).toEqual([1, 2]);
});

it('reports each worst cycle from its own tick even when the slowest encode finishes in a shorter cycle', () => {
  const meter = new RigTiming(3, 3);
  expect(meter.sample(0, 0, 100, 108, 111, 127, 130)).toBe(30);
  meter.sample(1, 0, 140, 160, 167, 168, 169);
  meter.sample(2, 2, 180, 181, 183, 185, 186);
  const { timing } = meter.finish();
  expect(timing.slowest).toEqual({
    tick: 0, atMs: 0, cue: 1, renderMs: 8, encodeMs: 3, decodeMs: 16, checkMs: 3, readyMs: 11, totalMs: 30,
  });
  expect(timing.slowestReady).toEqual({
    tick: 1, atMs: 25, cue: 1, renderMs: 20, encodeMs: 7, decodeMs: 1, checkMs: 1, readyMs: 27, totalMs: 29,
  });
  expect(timing.byCue).toEqual([timing.slowest, null, expect.objectContaining({ cue: 3, tick: 2 })]);
});

it('uses the original sorted floor(frames × 0.99) rank for full and ready time', () => {
  const meter = new RigTiming(200, 1);
  for (let tick = 0; tick < 200; tick++) {
    const start = tick * 500;
    const ready = 200 - tick;
    meter.sample(tick, 0, start, start + 1, start + ready, start + ready, start + 2 * ready);
  }
  expect(meter.finish()).toMatchObject({
    p99Ms: 398, overBudget: 188, timing: { readyP99Ms: 199, readyOver: 175 },
  });
});

it('reconciles lab trace, cue calls, missing cues and strict counters without assuming host speed', () => {
  const input = exampleInput('strip120');
  const show = input.plan.show;
  show.duration = 1;
  // Cue 2 starts and ends between the 500 ms and 525 ms samples.
  show.cues = show.cues.slice(0, 3).map((q, i) => ({
    ...q, fade: 0, time: [0, 0.505, 0.515][i], callNumber: [10, 10.1, 11][i],
  }));
  const report = runLab({ input, faults: [] });
  const { result, cues, trace } = report;
  const { timing } = result;
  expect(result.frames).toBe(40);
  expect(result.missingCues).toBe(1);
  expect(report.flags).toContain('Receiver or cue discrepancy');
  expect(cues.map((c) => [c.call, c.frames])).toEqual([[10, 21], [10.1, 0], [11, 19]]);
  expect(timing.byCue[1]).toBeNull();
  for (const index of [0, 2]) {
    const cycle = timing.byCue[index]!;
    expect(cycle.cue).toBe(index + 1);
    expect(cycle.totalMs).toBe(cues[index].maxMs);
    expect(trace[cycle.tick].cpu).toBe(cycle.totalMs);
  }
  expect(report.worst).toBe(Math.max(...trace.map((t) => t.cpu)));
  expect(report.peakMs).toBe(trace.findIndex((t) => t.cpu === report.worst) * 25);
  expect(result.overBudget).toBe(trace.filter((t) => t.cpu > 25).length);
  expect(result.overBudget).toBe(cues.reduce((n, c) => n + c.exceeded, 0));
  expect(timing.readyOver).toBeLessThanOrEqual(result.overBudget);
});
