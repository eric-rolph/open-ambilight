import { expect, it, vi } from 'vitest';
import { exampleInput, runLab } from '../src/studio/rigLab';
import { diagnoseLab, gcOverlap } from './touring_telemetry';

function rehearsal() {
  const input = exampleInput('strip120');
  const s = input.plan.show;
  s.duration = 1;
  s.cues = s.cues.slice(0, 2).map((c, i) => ({ ...c, time: i / 2, fade: .1 }));
  return { input, faults: [] };
}

it('clips GC intervals at phase boundaries and does not double count overlapping events', () => {
  const events = [
    { kind: 'minor', startMs: 1, endMs: 3 },
    { kind: 'major', startMs: 4, endMs: 11 },
    { kind: 'incremental', startMs: 7, endMs: 8 },
    { kind: 'minor', startMs: 10, endMs: 14 },
  ];
  expect(gcOverlap(events, 3, 4)).toEqual({ ms: 0, kinds: [] });
  expect(gcOverlap(events, 3, 10)).toEqual({ ms: 6, kinds: ['major', 'incremental'] });
  expect(gcOverlap(events, 10, 13)).toEqual({ ms: 3, kinds: ['major', 'minor'] });
  expect(gcOverlap(events, 2, 15).ms).toBe(11);
});

it('preserves packet hashes and records complete phases on both independently selected peak ticks', async () => {
  const request = rehearsal();
  const plain = runLab(request);
  const { telemetry: t, result: r, cues } = await diagnoseLab(request);
  expect(request.input.diagnostics).toBeUndefined();
  expect(plain).not.toHaveProperty('telemetry');
  expect(cues.map(c => c.hash)).toEqual(plain.cues.map(c => c.hash));
  expect(t).toMatchObject({ ticksObserved: 40, late: r.overBudget, lateReady: r.timing.readyOver, omittedLate: 0 });
  expect(t.ticks.filter(row => row.totalMs > 25)).toHaveLength(t.late);
  for (const peak of [r.timing.slowest, r.timing.slowestReady]) {
    const tick = t.ticks.find(row => row.tick === peak.tick)!;
    expect(tick).toMatchObject({
      atMs: peak.atMs, cue: peak.cue, readyMs: peak.readyMs, totalMs: peak.totalMs,
      render: { ms: peak.renderMs }, encode: { ms: peak.encodeMs },
      decode: { ms: peak.decodeMs }, check: { ms: peak.checkMs },
    });
    expect(tick.gcMs).toBeCloseTo(tick.render.gcMs + tick.encode.gcMs + tick.decode.gcMs + tick.check.gcMs);
    expect(tick.rssAfter).toBeGreaterThan(0);
    expect(tick.heapAfter).toBeGreaterThan(0);
    if (tick.threadCpuMs !== null) expect(tick.wallMinusThreadMs).toBe(tick.totalMs - tick.threadCpuMs);
  }
});

it('counts every overrun even when a long stall exhausts the diagnostic detail budget', async () => {
  const request = rehearsal();
  request.input.plan.show.duration = 4;
  // Advance the isolated test clock on every read, without sleeping or changing the real threshold.
  let ms = performance.now();
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => ms += 13);
  try {
    const { result: r, telemetry: t } = await diagnoseLab(request);
    expect(r.timing.budgetMs).toBe(25);
    expect(r.overBudget).toBe(160);
    expect(t).toMatchObject({ late: 160, lateReady: 160, omittedLate: 32 });
    expect(t.ticks).toHaveLength(128);
  } finally {
    clock.mockRestore();
  }
});
