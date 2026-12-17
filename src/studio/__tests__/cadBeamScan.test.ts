import { expect, it, vi } from 'vitest';
import { beamRig, beamSpot, deckAxis } from '../cadBeam';
import { solveBeamKeys } from '../cadBeamFollow';
import { scanBeams, type BeamScanInput, type BeamScanMessage } from '../cadBeamScan';
import { cadTimeline } from '../cadTimeline';
import type { Show } from '../model';
import { applyPersonality } from '../personalities';
import { createShow, fixture, makeLayer } from '../presets';
import { createPiece } from '../scenic';
import { touringModes } from '../touring';
import { sampleTrackingKeys } from '../trackingKeys';

const music = { audio: 'clock', sensitivity: 1 } as const;
function plot(id: string, x = 0.5, duration = 1, color = '#ff0000', zoom = 12) {
  const show = createShow('blank');
  show.venue = { width: 18, height: 10, depth: 12 };
  show.master = show.levels.truss = 1;
  show.fixtures = [
    applyPersonality(
      fixture('moving_head', 'truss', x, 0.2, 0.5, { id }),
      touringModes().find((p) => p.catalog === 'rivale-65')!,
      true,
    ),
  ];
  show.duration = duration;
  show.cues = [
    {
      id: 'look0',
      name: 'Opening',
      notes: '',
      time: 0,
      fade: 0,
      focus: { [id]: { pan: 0, tilt: 0 } },
      layers: [
        makeLayer({
          target: 'truss',
          signal: 'off',
          level: 1,
          effect: 'solid',
          colors: [color, color, color],
          zoom,
        }),
      ],
    },
  ];
  return show;
}
function request(before: Show, after: Show, index = 0): BeamScanInput {
  return {
    before,
    after,
    index,
    music,
    source: 'a',
    to: 'b',
    sourceMount: beamRig(before).heads.get('a')!.mount,
    toMount: beamRig(after).heads.get('b')!.mount,
  };
}
function moving() {
  const before = plot('a', 0.5, 2.013),
    after = plot('b', 0.5, 2.013);
  for (const show of [before, after])
    show.cues.push({ ...structuredClone(show.cues[0]), id: 'second', time: 1, fade: 1 });
  after.cues[1].focus.b = { pan: 90, tilt: 30 };
  after.cues[1].layers[0].colors = ['#0000ff', '#0000ff', '#0000ff'];
  return { before, after };
}
const riser = (show: Show) => ({
  ...createPiece('box', show.venue),
  name: 'Riser',
  x: 9,
  y: 0.25,
  z: 6,
  width: 2.5,
  depth: 2.5,
  height: 0.5,
});

it('samples the uninterrupted motor history from GO through the last tick and preserves both inputs', () => {
  const { before, after } = moving();
  const input = request(before, after, 1);
  const saved = structuredClone(input);
  const progress: number[] = [];
  const result = scanBeams(input, (f) => progress.push(f));
  expect(input).toEqual(saved);
  expect(result).toMatchObject({
    rate: 40,
    frames: 41,
    start: 1,
    duration: 1.013,
    clearPairs: 41,
    litMismatch: 0,
  });
  expect(result.peakDrive).toMatchObject({ tick: 40, at: 2, value: 255 });
  expect(result.peakGap).toMatchObject({ tick: 40, at: 2 });
  expect(result.peakDiameter).toMatchObject({ tick: 40, at: 2 });
  expect(result.peakGap!.fraction).toBeCloseTo(1 / 1.013, 10);
  expect(progress[0]).toBe(0);
  expect(progress.at(-1)).toBe(1);
  expect(progress.every((n, i) => !i || n > progress[i - 1])).toBe(true);
  const timeline = cadTimeline(before, after, 1, music, 0);
  const rig = beamRig(after);
  let sum = 0;
  for (let i = 0; i <= 40; i++) {
    const sample = i ? timeline.next() : timeline.current;
    const p = beamSpot(rig, 'b', sample.motorAfter).hit!;
    const distance = Math.hypot(p.x - 9, p.depth - 6);
    expect(result.bins[i].gap).toBeCloseTo(distance, 10);
    sum += distance;
  }
  expect(result.meanGap).toBeCloseTo(sum / 41, 10);
  expect(result.peakGap!.value).toBeCloseTo(result.bins[40].gap!, 10);
  expect(result.peakDiameter!.value).toBeCloseTo(result.bins[40].diameter!, 10);
});

it('fits the original moving beam to another mount from GO through the last partial second', () => {
  const { before, after } = moving();
  before.cues[1].focus.a = { pan: 0, tilt: 16 };
  after.fixtures[0].x = 0.6;
  after.fixtures[0].enabled = false;
  const input = request(before, after, 1);
  const report = scanBeams(input);
  expect(report.clearPairs).toBe(0);
  const motion = structuredClone(report.motion);
  if (!motion || 'issue' in motion) throw Error(motion?.issue ?? 'Missing path');
  const { keys, error } = motion;
  expect(keys.length).toBeGreaterThan(2);
  expect(keys.length).toBeLessThan(report.frames);
  expect(keys[0].time).toBe(0);
  expect(keys.at(-1)!.time).toBe((report.frames - 1) / report.rate);
  const left = beamRig(before), right = beamRig(after);
  const poses = solveBeamKeys(right, 'b', keys);
  const lane = (axis: 'pan' | 'tilt') => keys.map(({ time }, i) => ({ time, value: poses[i][axis] }));
  const pan = lane('pan'), tilt = lane('tilt');
  const timeline = cadTimeline(before, after, 1, music);
  let peak = 0;
  for (let i = 0; i < report.frames; i++) {
    const sample = i ? timeline.next() : timeline.current;
    const target = beamSpot(left, 'a', sample.motorBefore).hit!;
    const axis = deckAxis(right, 'b', {
      pan: sampleTrackingKeys(pan, i / report.rate),
      tilt: sampleTrackingKeys(tilt, i / report.rate),
    })!;
    expect(axis.strike).toBeUndefined();
    peak = Math.max(peak, Math.hypot(target.x - axis.hit.x, target.depth - axis.hit.depth));
  }
  expect(peak).toBe(error);
  expect(error).toBeLessThanOrEqual(0.02);
  expect(after.fixtures[0].enabled).toBe(false);
});

it('withholds truncated paths when one source tick is lost and distinguishes receiver obstruction', () => {
  const { before, after } = moving();
  before.cues[1].focus.a = { pan: 0, tilt: 16 };
  const timeline = cadTimeline(before, after, 1, music);
  const left = beamRig(before);
  for (let i = 0; i < 25; i++) timeline.next();
  const point = beamSpot(left, 'a', timeline.current.motorBefore).hit!;
  const trim = {
    ...riser(before), name: 'Front trim', x: point.x, z: point.depth,
    y: 0.005, height: 0.01, depth: 0.01,
  };
  before.set = [trim];
  const interrupted = scanBeams(request(before, after, 1));
  expect(interrupted.before.strikes).toBe(1);
  expect(interrupted.before.firstStrike?.tick).toBe(25);
  expect(interrupted.motion).toEqual({ issue: expect.stringMatching(/original.*unblocked/i) });
  delete before.set;
  after.set = [trim];
  const blocked = scanBeams(request(before, after, 1));
  expect(blocked.before.clear).toBe(blocked.frames);
  expect(blocked.motion).toEqual({ issue: expect.stringMatching(/Front trim/) });
  delete after.set;
  before.master = 0;
  expect(scanBeams(request(before, after, 1)).motion).toEqual({ issue: expect.stringMatching(/lit/i) });
});

it('counts actual intercepts separately from shaded envelope samples and discards extrapolated gaps', () => {
  const before = plot('a'),
    after = plot('b');
  before.set = [riser(before)];
  after.set = [{ ...riser(after), name: 'Wing', x: 9.52, depth: 0.7, width: 0.55 }];
  const result = scanBeams(request(before, after));
  expect(result.before).toMatchObject({
    lit: 40,
    onDeck: 40,
    clear: 0,
    strikes: 40,
    shaded: 40,
    tested: 2560,
    hits: 2560,
    firstStrike: { tick: 0, at: 0, fraction: 0 },
    objects: [{ name: 'Riser', strikes: 40, hits: 2560 }],
  });
  expect(result.after).toMatchObject({
    lit: 40,
    onDeck: 40,
    clear: 40,
    strikes: 0,
    shaded: 40,
    tested: 2560,
    firstShade: { tick: 0, at: 0, fraction: 0 },
    objects: [{ name: 'Wing', strikes: 0 }],
  });
  expect(result.after.hits).toBeGreaterThan(0);
  expect(result.after.hits).toBeLessThan(result.after.tested);
  expect(result.after.objects[0].hits).toBe(result.after.hits);
  expect(result.bins.every((b) => b.beforeStrike && b.beforeShade && b.afterShade && !b.afterStrike)).toBe(
    true,
  );
  expect(result.clearPairs).toBe(0);
  expect(result.meanGap).toBeUndefined();
  expect(result.peakGap).toBeUndefined();
  expect(result.peakDiameter).toBeUndefined();
  expect(result.peakDrive?.value).toBe(0);
  expect(result.litMismatch).toBe(0);
});

it('keeps missing scenery visible in the report even when no obstruction was observed', () => {
  const before = plot('a'),
    after = plot('b');
  after.set = [{ ...riser(after), fixtureId: 'removed' }];
  const report = scanBeams(request(before, after));
  expect(report.after).toMatchObject({ pieces: 0, triangles: 0, missing: ['Riser'], strikes: 0, tested: 0 });
  expect(report.before.missing).toEqual([]);
  expect(report.motion).toEqual({ issue: expect.stringMatching(/missing scenery/i) });
  before.set = after.set;
  delete after.set;
  expect(scanBeams(request(before, after)).motion).toEqual({issue:expect.stringMatching(/missing scenery in the original/i)});
});

it('locates the first obstruction inside a fade and uses only clear pairs for the mean', () => {
  const { before, after } = moving();
  after.set = [{ ...riser(after), x: 10, z: 4.6, width: 0.6, depth: 0.6 }];
  const result = scanBeams(request(before, after, 1));
  const first = result.bins.find((b) => b.afterStrike)!;
  expect(first.tick).toBeGreaterThan(0);
  expect(first.tick).toBeLessThan(40);
  expect(result.after.firstStrike).toEqual({ tick: first.tick, at: first.at, fraction: first.fraction });
  expect(result.after.firstStrike!.at).toBe(1 + first.tick / 40);
  expect(result.after.strikes + result.clearPairs).toBe(41);
  const sum = result.bins.reduce((n, b) => n + (b.gap ?? 0), 0);
  expect(result.meanGap).toBeCloseTo(sum / result.clearPairs, 10);
});

it('keeps dark frames and single-tick cues, comparing drive independently of visibility', () => {
  const before = plot('a'),
    after = plot('b');
  for (const show of [before, after])
    show.cues.push({ ...structuredClone(show.cues[0]), id: 'second', time: 0.02 });
  after.master = 0;
  const result = scanBeams(request(before, after));
  expect(result).toMatchObject({
    frames: 1,
    litMismatch: 1,
    clearPairs: 0,
    before: { lit: 1, clear: 1 },
    after: { lit: 0, clear: 0 },
    firstMismatch: { tick: 0, at: 0, fraction: 0 },
    peakDrive: { tick: 0, value: 255 },
  });
  expect(result.bins).toMatchObject([{ mismatch: true, frames: 1 }]);
  expect(result.motion).toEqual({ issue: expect.stringMatching(/two ticks/i) });
});

it('honours serialized body overrides including absent geometry and keeps long scans bounded', () => {
  const before = plot('a', 0.5, 26),
    after = plot('b', 0.5, 26);
  const input = structuredClone(request(before, after));
  input.toMount!.base[3] += 1;
  const progress: number[] = [];
  const result = scanBeams(input, (f) => progress.push(f));
  expect(result.frames).toBe(1040);
  expect(result.meanGap).toBeCloseTo(1, 8);
  expect(result.bins).toHaveLength(256);
  expect(result.bins.reduce((n, b) => n + b.frames, 0)).toBe(result.frames);
  expect(result.bins.every((b) => b.gap === 1 && b.clearPairs === b.frames)).toBe(true);
  expect(progress.length).toBeLessThanOrEqual(101);
  const generic = scanBeams({ ...input, toMount: undefined });
  expect(generic.meanGap).toBe(0);
  expect(generic.peakDiameter!.value).toBeGreaterThan(0.001);
});

it('reports bounded progress and structured worker results or errors without retaining the last scan', async () => {
  const messages: BeamScanMessage[] = [];
  const host = {
    postMessage: (m: BeamScanMessage) => messages.push(structuredClone(m)),
    onmessage: undefined as ((e: { data: BeamScanInput }) => void) | undefined,
  };
  vi.stubGlobal('self', host);
  try {
    await import('../cadBeamScan.worker');
    const input = request(plot('a'), plot('b'));
    host.onmessage!({ data: input });
    expect(messages[0]).toEqual({ progress: 0 });
    expect(messages.at(-2)).toEqual({ progress: 1 });
    expect(messages.at(-1)).toMatchObject({ result: { frames: 40, clearPairs: 40 } });
    for (const bad of [
      { ...input, to: 'missing' },
      { ...input, index: 3 },
      { ...input, after: { ...input.after, duration: 2 } },
      { ...input, music: { audio: 'recording' as const, sensitivity: 1 } },
    ]) {
      messages.length = 0;
      host.onmessage!({ data: bad });
      expect(messages.at(-1)).toHaveProperty('error');
      expect(messages.some((m) => 'result' in m)).toBe(false);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
