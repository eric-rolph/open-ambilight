import { expect, it, vi } from 'vitest';
import { scanBeams } from '../cadBeamScan';
import { packCadChannels } from '../cadChannels';
import { cueLoop, loopSeek, markLoop } from '../cadLoop';
import { cadTimeline } from '../cadTimeline';
import type { CadRequest, CadResponse } from '../cadTimeline.worker';
import { makeExecutor } from '../executorDesign';
import { tracePlayer } from '../outputTrace';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { touringModes } from '../touring';

const music = { audio: 'measured', sensitivity: 0.93 } as const;

function rig(start = 1, length = 0.42) {
  const s = createShow('blank');
  s.venue = { width: 18, height: 10, depth: 12 };
  s.master = s.levels.truss = 1;
  const head = applyPersonality(
    fixture('moving_head', 'truss', 0.5, 0.2, 0.5, { id: 'head' }),
    touringModes().find((p) => p.catalog === 'rivale-65')!,
    true,
  );
  head.zoomRate = 6;
  s.fixtures = [head];
  s.duration = start + length;
  s.cues = [0, start - 0.137, start].map((time, i) => {
    const color = ['#ff0000', '#00ff00', '#0000ff'][i];
    return {
      id: 'cue' + i,
      name: 'Look ' + i,
      notes: '',
      time,
      fade: 0,
      focus: { head: { pan: i === 1 ? -50 : 0, tilt: i === 1 ? 16 : 0 } },
      layers: [makeLayer({
        target: 'truss', effect: 'solid', signal: 'off', level: 1,
        colors: [color, color, color], zoom: i === 2 ? 36 : 8,
      })],
    };
  });
  return s;
}

function assertProgress(values: number[]) {
  expect(values[0]).toBe(0);
  expect(values.at(-1)).toBe(1);
  expect(values.length).toBeLessThanOrEqual(101);
  expect(values.every((f, i) => !i || values[i - 1] < f)).toBe(true);
}

it('replays prior cues, music and recorded playbacks into both views and every manufacturer channel', () => {
  const before = rig();
  const playback = makeExecutor(2, [before.cues[1]]);
  playback.motion = true;
  playback.steps[0].layers[0].signal = 'bass';
  before.executors = [playback];
  before.take = [{ executor: playback.id, at: 0.35, action: 'go' }, { executor: playback.id, at: 0.9, action: 'off' }];
  const after = structuredClone(before);
  after.executors![0].motion = false;
  after.cues[0].layers[0].zoom = 26;
  after.cues[1].focus.head.tilt = -14;
  const saved = structuredClone({ before, after });
  const progress: number[] = [];
  const run = cadTimeline(before, after, 2, music, 0, true, (f) => progress.push(f));
  assertProgress(progress);
  expect(run.current).toMatchObject({ at: 1, age: 0, fromStart: true, historyFrames: 40 });
  const a = tracePlayer(before, music, 0), b = tracePlayer(after, music, 0);
  for (let i = 0; i < 57; i++) {
    const left = a.read(i * 25), right = b.read(i * 25);
    if (i < 40) continue;
    const s = i === 40 ? run.current : run.next();
    expect(s.at).toBe(i / 40);
    expect(s.before).toEqual(a.player.preview);
    expect(s.after).toEqual(b.player.preview);
    expect(s.motorBefore).toEqual(a.player.motorPreview());
    expect(s.motorAfter).toEqual(b.player.motorPreview());
    expect(run.channels()).toEqual(packCadChannels(a.patch, b.patch, left, right, i / 40));
    if (i === 48) {
      const seek = cadTimeline(before, after, 2, music, s.fraction, true);
      expect(seek.current).toEqual(s);
      expect(seek.channels()).toEqual(run.channels());
    }
  }
  expect(run.current.last).toBe(true);
  expect({ before, after }).toEqual(saved);
});

it('lands exactly on a fractional GO and carries only the elapsed travel into the cue', () => {
  const start = 1.024006;
  expect(start * 1000 / 1000).toBeLessThan(start);
  const show = rig(start, 0.05001);
  const run = cadTimeline(show, show, 2, music, 0, true);
  expect(run.current).toMatchObject({ at: start, age: 0, fraction: 0, historyFrames: 41 });
  expect([...run.current.before.rgb.get('head')!]).toEqual([0, 0, 255]);
  const zoom = () => run.current.motorBefore.aim.get('head')!.zoom!;
  expect(zoom()).toBeCloseTo(8 + 6 * (start - 1), 10);
  expect(run.next().last).toBe(false);
  expect(zoom()).toBeCloseTo(8 + 6 * (start + 0.025 - 1), 10);
  expect(run.next().last).toBe(true);
  expect(run.current.age).toBeCloseTo(0.05, 12);
  const snapped = cadTimeline(show, show, 2, music);
  expect(snapped.current).toMatchObject({ at: start, fromStart: false, historyFrames: 0 });
  expect(snapped.current.motorBefore.aim.get('head')!.zoom).toBe(36);
});

it('keeps fractional marks inside the cue and preserves their phase next to a frame boundary', () => {
  const show = rig(1, 0.133);
  for (const fraction of [1 - 5 * Number.EPSILON, 0.0250000011 / .133, .0249999989 / .133]) {
    const run = cadTimeline(show, show, 2, music, fraction, true);
    for (;;) {
      const point = run.current;
      expect(point.at).toBeLessThan(show.duration);
      expect([...point.before.rgb.get('head')!]).toEqual([0, 0, 255]);
      const reopened = cadTimeline(show, show, 2, music, point.fraction, true);
      expect(reopened.current).toEqual(point);
      expect(reopened.channels()).toEqual(run.channels());
      if (point.last) break;
      expect(run.next().at - point.at).toBeCloseTo(.025, 12);
    }
  }
});

it('counts only selected-cue beam observations and surfaces an in-flight difference hidden by direct seek', () => {
  const before = rig(1.001), after = structuredClone(before);
  after.cues[0].layers[0].zoom = 22;
  after.cues[1].focus.head.tilt = -16;
  const input = { before, after, index: 2, music, source: 'head', to: 'head' };
  const direct = scanBeams(input);
  expect(direct).toMatchObject({ historyFrames: 0, fromStart: false, frames: 17, meanGap: 0, meanDiameter: 0 });
  const values: number[] = [];
  const report = scanBeams({ ...input, fromStart: true }, (f) => values.push(f));
  assertProgress(values);
  expect(values.length).toBeGreaterThan(report.frames);
  expect(report).toMatchObject({ historyFrames: 41, fromStart: true, frames: 17, clearPairs: 17 });
  expect(report.bins[0]).toMatchObject({ tick: 0, at: 1.001, fraction: 0 });
  expect(report.bins[0].gap).toBeGreaterThan(0.1);
  expect(report.bins[0].diameter).toBeGreaterThan(0.1);
  expect(report.zoomSteps).toBe(16);
  expect(report.peakMotorRate?.value).toBeCloseTo(6, 8);
});

it('keeps the first cue at zero without fabricating history and rejects malformed timelines before replay', () => {
  const show = rig();
  const run = cadTimeline(show, show, 0, music, 0, true);
  expect(run.current).toMatchObject({ at: 0, age: 0, historyFrames: 0 });
  const direct = cadTimeline(show, show, 0, music);
  expect(run.channels()).toEqual(direct.channels());
  for (let i = 0; i < 6; i++) run.next();
  expect(cadTimeline(show, show, 0, music, run.current.fraction, true).current).toEqual(run.current);
  expect(() => cadTimeline(show, show, 2, music, Infinity, true)).toThrow(/matching/);
  expect(() => cadTimeline(show, rig(1.001), 2, music, 0, true)).toThrow(/matching/);
  expect(() => cadTimeline(show, show, 2, { audio: 'recording', sensitivity: 1 }, 0, true)).toThrow(/missing/);
});

it('recreates scan ticks and off-grid loop marks in the worker, with identical transferable channel data', async () => {
  const received: CadResponse[] = [];
  const scope = {
    postMessage: (m: CadResponse, options?: StructuredSerializeOptions) => received.push(structuredClone(m, options)),
    onmessage: undefined as ((event: { data: CadRequest }) => void) | undefined,
  };
  vi.stubGlobal('self', scope);
  try {
    await import('../cadTimeline.worker');
    const send = (data: CadRequest, warming = false) => {
      scope.onmessage!({ data });
      const response = received.pop()!;
      if (warming) assertProgress(received.map((m) => 'progress' in m ? m.progress : NaN));
      else expect(received).toHaveLength(0);
      received.length = 0;
      return response;
    };
    const before = rig(1.024006, 4.137), after = structuredClone(before);
    after.cues[0].layers[0].zoom = 14;
    const start = { kind: 'start', index: 2, music, before, after, fraction: 0, fromStart: true } as const;
    const first = send(start, true);
    expect(send({ kind: 'locate', fraction: 0 }, true)).toEqual(first);
    const scan = cadTimeline(before, after, 2, music, 0, true);
    for (let i = 0; i < 161; i++) scan.next();
    expect(send({ kind: 'replay', tick: 161 }, true)).toEqual({ sample: scan.current });
    expect(send({ kind: 'channels', request: 7 })).toEqual({ channels: scan.channels(), request: 7 });
    expect(send({ kind: 'next' })).toEqual({ sample: scan.next() });
    const loop = markLoop(markLoop(cueLoop(2, 4.137), 'start', 0.133), 'end', 0.208);
    const pass = () => {
      const fraction = loopSeek(loop, 0.183, true)!;
      return [
        send({ kind: 'locate', fraction }, true),
        send({ kind: 'channels', request: 8 }),
        send({ kind: 'next' }),
        send({ kind: 'next' }),
      ];
    };
    const lap = pass();
    expect(lap[0]).toMatchObject({ sample: { age: expect.closeTo(0.133, 10) } });
    expect(lap[3]).toMatchObject({ sample: { age: expect.closeTo(0.183, 10) } });
    const channels = send({ kind: 'channels', request: 9 });
    // Reopening the mark must reconstruct the same physical history, not
    // only land on the same song time with a different motor trajectory.
    expect(send({ kind: 'locate', fraction: 0.183 / 4.137 }, true)).toEqual(lap[3]);
    expect(send({ kind: 'channels', request: 9 })).toEqual(channels);
    expect(pass()).toEqual(lap);
    expect(send({ kind: 'replay', tick: -1 })).toHaveProperty('error');
    expect(send({ kind: 'channels', request: 9 })).toHaveProperty('error');
    expect(send({ ...start, fromStart: false })).toEqual({ sample: cadTimeline(before, after, 2, music).current });
  } finally {
    vi.unstubAllGlobals();
  }
});
