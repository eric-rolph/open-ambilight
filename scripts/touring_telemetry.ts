/** Optional Node-only instrumentation. Both probes run outside RigTiming's
 * interval. Never adjust a measured sample or subtract a pause from a gate. */
import { constants, PerformanceObserver, type PerformanceEntry } from 'node:perf_hooks';
import { setImmediate } from 'node:timers/promises';
import { getHeapStatistics } from 'node:v8';
import { runLab, type LabRequest } from '../src/studio/rigLab';
import { cycleMs } from '../src/studio/rigTiming';
import type { RigInput } from '../src/studio/virtualRig';

type Collection = { startMs: number; endMs: number; kind: string };
const gcKinds = new Map([
  [constants.NODE_PERFORMANCE_GC_MINOR, 'minor'],
  [constants.NODE_PERFORMANCE_GC_MAJOR, 'major'],
  [constants.NODE_PERFORMANCE_GC_INCREMENTAL, 'incremental'],
  [constants.NODE_PERFORMANCE_GC_WEAKCB, 'weak callbacks'],
]);

// Events can cross a phase boundary or overlap. Count a shared interval once.
export function gcOverlap(events: readonly Collection[], from: number, to: number) {
  let covered = from, ms = 0;
  const kinds = new Set<string>();
  for (const event of events) {
    if (event.startMs >= to) break;
    if (event.endMs <= from) continue;
    const start = Math.max(covered, event.startMs);
    const end = Math.min(to, event.endMs);
    if (start < end) ms += end - start;
    covered = Math.max(covered, end);
    kinds.add(event.kind);
  }
  return { ms, kinds: [...kinds] };
}

const threadCpu = process.threadCpuUsage?.bind(process);
const cpuMs = ({ user, system }: NodeJS.CpuUsage) => (user + system) / 1000;
const readThread = () => threadCpu ? cpuMs(threadCpu()) : null;
const limit = 128;

type Trace = {
  tick: number; cue: number; atMs: number; gapBeforeMs: number | null;
  start: number; rendered: number; encoded: number; decoded: number; end: number;
  totalMs: number; readyMs: number; processCpuMs: number; threadCpuMs: number | null;
  wallMinusThreadMs: number | null; cpuBracketExtraMs: number;
  heapBefore: number; heapAfter: number; rssBefore: number; rssAfter: number;
};

function describe(t: Trace, events: Collection[], origin: number) {
  const { start, rendered, encoded, decoded, end, ...sample } = t;
  function phase(a: number, b: number) {
    const overlap = gcOverlap(events, a, b);
    return { ms: b - a, gcMs: overlap.ms, kinds: overlap.kinds };
  }
  return {
    ...sample, elapsedStartMs: start - origin,
    gcMs: gcOverlap(events, start, end).ms,
    render: phase(start, rendered), encode: phase(rendered, encoded),
    decode: phase(encoded, decoded), check: phase(decoded, end),
  };
}

export async function diagnoseLab(request: LabRequest) {
  const events: Collection[] = [];
  function collect(entries: PerformanceEntry[]) {
    for (const entry of entries) {
      const { kind } = (entry as PerformanceEntry & { detail: { kind: number } }).detail;
      events.push({ startMs: entry.startTime, endMs: entry.startTime + entry.duration,
        kind: gcKinds.get(kind) ?? 'other' });
    }
  }
  const observer = new PerformanceObserver(list => collect(list.getEntries()));
  const retained = new Map<number, Trace>();
  let slowest: Trace | undefined, slowestReady: Trace | undefined;
  let startCpu = 0, startThread: number | null = null, bracket = 0, heapBefore = 0, rssBefore = 0;
  let first = 0, last = 0, count = 0, late = 0, lateReady = 0, heapPeak = 0, rssPeak = 0;
  let smallestThreadStep = Infinity, maxGapMs = 0, gapBeforeTick = -1;
  const diagnostics: NonNullable<RigInput['diagnostics']> = {
    begin() {
      heapBefore = getHeapStatistics().used_heap_size;
      rssBefore = process.memoryUsage.rss();
      bracket = performance.now();
      startCpu = cpuMs(process.cpuUsage());
      startThread = readThread();
    },
    end(tick, index, start, rendered, encoded, decoded, end) {
      const thread = readThread();
      const processCpuMs = cpuMs(process.cpuUsage()) - startCpu;
      const totalMs = end - start, readyMs = encoded - start;
      const cpuBracketExtraMs = performance.now() - bracket - totalMs;
      const threadCpuMs = thread === null || startThread === null ? null : thread - startThread;
      if (threadCpuMs !== null && threadCpuMs > 0) smallestThreadStep = Math.min(smallestThreadStep, threadCpuMs);
      const heapAfter = getHeapStatistics().used_heap_size, rssAfter = process.memoryUsage.rss();
      heapPeak = Math.max(heapPeak, heapBefore, heapAfter);
      rssPeak = Math.max(rssPeak, rssBefore, rssAfter);
      const gapBeforeMs = tick ? start - last : null;
      if (gapBeforeMs !== null && gapBeforeMs > maxGapMs) {
        maxGapMs = gapBeforeMs;
        gapBeforeTick = tick;
      }
      if (!tick) first = start;
      last = end;
      count++;
      if (totalMs > cycleMs) late++;
      if (readyMs > cycleMs) lateReady++;
      const record = totalMs > cycleMs && retained.size < limit;
      if (!record && slowest && totalMs <= slowest.totalMs && slowestReady && readyMs <= slowestReady.readyMs) return;
      const point = {
        tick, cue: index + 1, atMs: tick * cycleMs, gapBeforeMs, start, rendered, encoded, decoded, end,
        totalMs, readyMs, processCpuMs, threadCpuMs, cpuBracketExtraMs,
        wallMinusThreadMs: threadCpuMs === null ? null : totalMs - threadCpuMs,
        heapBefore, heapAfter, rssBefore, rssAfter,
      };
      if (record) retained.set(tick, point);
      if (!slowest || totalMs > slowest.totalMs) slowest = point;
      if (!slowestReady || readyMs > slowestReady.readyMs) slowestReady = point;
    },
  };

  observer.observe({ entryTypes: ['gc'] });
  try {
    const report = runLab({ ...request, input: { ...request.input, diagnostics } });
    const { result } = report;
    if (!slowest || !slowestReady || result.frames !== count || result.overBudget !== late ||
        result.timing.readyOver !== lateReady || result.timing.slowest.tick !== slowest.tick ||
        result.timing.slowestReady.tick !== slowestReady.tick)
      throw Error('Telemetry disagrees with the original rig timing. Discard the diagnostic report.');
    // GC entries arrive asynchronously after the synchronous render loop.
    await setImmediate();
    await setImmediate();
    collect(observer.takeRecords());
    const gc = events.filter(e => e.endMs > first && e.startMs < last).sort((a, b) => a.startMs - b.startMs);
    retained.set(slowest.tick, slowest);
    retained.set(slowestReady.tick, slowestReady);
    const ticks = [...retained.values()].sort((a, b) => a.tick - b.tick).map(t => describe(t, gc, first));
    const telemetry = {
      node: process.version, platform: process.platform, arch: process.arch,
      ticksObserved: count, late, lateReady, omittedLate: late - ticks.filter(t => t.totalMs > cycleMs).length,
      firstToLastMs: last - first, gcEvents: gc.length, gcIntervalMs: gcOverlap(gc, first, last).ms,
      heapPeak, rssPeak, maxGapMs, gapBeforeTick, threadCpuAvailable: !!threadCpu,
      smallestPositiveTickCpuMs: Number.isFinite(smallestThreadStep) ? smallestThreadStep : null,
      notes: [
        'First 128 late ticks and both peaks. Times in ms. Heap and resident memory are sampled in bytes.',
        'CPU counters bracket each interval and can be coarse. Process CPU includes background threads.',
        'Wall minus main-thread CPU is signed. It can include blocking or descheduling and cannot identify a cause.',
        'GC overlap is timing correlation only. Heap change is net occupancy, not allocation volume.',
        'Synchronous offline loop. Gaps include lab work and probes. Probes may perturb surrounding ticks.',
      ],
      ticks,
    };
    return { ...report, telemetry };
  } finally {
    observer.disconnect();
  }
}
