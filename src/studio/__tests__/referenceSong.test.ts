import { afterEach, expect, it, vi } from 'vitest';
import { filmStudy } from '../referenceStudies';
import {
  inPassage,
  scanMusic,
  songEvents,
  syncPassage,
  type Landmark,
  type ReferenceSong,
} from '../referenceSong';
import { alignMusic, frameTimes, musicEvent } from '../referenceTiming';
import * as scanner from '../songScan';

const track: ReferenceSong = {
  title: 'Test track',
  demo: false,
  bpm: 128,
  sensitivity: 1,
  offset: 0,
  grid: { offset: 0, step: 60 / 128 },
};
const map: scanner.SongMap = {
  duration: 60,
  bpm: 120,
  offset: 0.125,
  moments: [
    {
      scene: 'finale',
      time: 12,
      energy: 0.9,
      bass: 0.8,
      brightness: 0.7,
      confidence: 0.83,
      reason: 'Final bass return · Sustained drum attack',
      motif: 1,
    },
    {
      scene: 'finale',
      time: 52,
      energy: 0.5,
      bass: 0.1,
      brightness: 0.4,
      confidence: 0.6,
      reason: 'Closing line',
      motif: 2,
    },
  ],
};
afterEach(() => vi.restoreAllMocks());
it('preserves an operator-set grid when analyzing a song', async () => {
  const result = await scanMusic(
    { ...track, map, manualTempo: true },
    120,
    128,
    new AbortController().signal,
  );
  expect(result.grid).toEqual(track.grid);
  expect(result.events[0].at).toBe(24);
});

it('rescales the song clock once and distinguishes bass returns from other finales', async () => {
  const scan = vi.spyOn(scanner, 'scanTrack');
  const result = await scanMusic(
    { ...track, map, buffer: {} as AudioBuffer },
    90,
    100,
    new AbortController().signal,
  );
  expect(scan).not.toHaveBeenCalled();
  expect(result.grid).toEqual({ step: 0.75, offset: 0.1875 });
  expect(result.events).toMatchObject([
    { at: 18, kind: 'drop', confidence: 0.83, bass: 0.8, energy: 0.9 },
    { at: 78, kind: 'finale', confidence: 0.6 },
  ]);
  expect(map.moments[0].scene).toBe('finale');
  expect(() => songEvents({ ...map, duration: 0 }, 90)).toThrow(/duration/);
});

it('honors cancellation before and after the recording scan', async () => {
  const controller = new AbortController();
  const buffer = {} as AudioBuffer;
  const scan = vi.spyOn(scanner, 'scanTrack').mockImplementation(async () => {
    controller.abort();
    return map;
  });
  const read = () => scanMusic({ ...track, buffer }, 60, 120, controller.signal);
  await expect(read()).rejects.toMatchObject({ name: 'AbortError' });
  await expect(read()).rejects.toMatchObject({ name: 'AbortError' });
  expect(scan).toHaveBeenCalledTimes(1);
  expect(scan).toHaveBeenCalledWith(buffer, controller.signal);
});

it('uses Nightfall only for an explicit demo and scales its authored arrivals', async () => {
  const signal = new AbortController().signal;
  await expect(scanMusic(track, 60, 128, signal)).rejects.toThrow(/recording/);
  const { events } = await scanMusic({ ...track, demo: true }, 60, 128, signal);
  expect(events.find((m) => m.kind === 'drop')).toMatchObject({ at: 22.5, confidence: 1 });
  expect(events.find((m) => m.kind === 'finale')?.at).toBe(52.5);
});

const place = { start: 10, length: 10 };
const event = (at: number, kind: Landmark['kind'] = 'drop', confidence = 0.82): Landmark => ({
  at,
  kind,
  confidence,
  reason: 'Test',
  energy: 0.7,
  bass: 0.6,
});

function sequence() {
  const s = filmStudy('cabin');
  const frames = s.frames.slice(0, 5).map((f, i) => ({
    ...f,
    time: 2 * i,
    visual: { ...f.visual, level: 0.4 },
    design: { ...f.design, fade: 0.2, gain: 1 },
  }));
  return { ...s, frames, length: 10, points: undefined };
}

it('prioritizes the strongest return over closer builds, keeping manual and locked arrivals intact', () => {
  const original = sequence();
  original.frames[2].locked = true;
  const s = alignMusic(original, place, [{ ...event(16.2, 'manual', 1), index: 3 }]);
  const saved = structuredClone(s);
  const result = syncPassage(s, place, [
    event(12, 'build', 1),
    event(12.1, 'drop', 0.61),
    event(12.4),
    event(16.22),
    event(18.5, 'breakdown'),
  ]);
  expect(result.used).toEqual([1, 4]);
  expect(musicEvent(result.study, place, 1)).toEqual({ at: 12.4, kind: 'drop', confidence: 0.82 });
  expect(frameTimes(result.study, place)[2]).toEqual(frameTimes(s, place)[2]);
  expect(musicEvent(result.study, place, 3)).toEqual(musicEvent(s, place, 3));
  expect(result.study.frames.map((f) => f.time)).toEqual(saved.frames.map((f) => f.time));
  expect(s).toEqual(saved);
});

it('skips a visually attractive candidate when it would cross a lock', () => {
  const s = sequence();
  s.frames[1].visual.level = 1;
  s.frames[2].locked = true;
  s.frames[3].visual.level = 0.1;
  const result = syncPassage(s, place, [event(14.1)]);
  expect(result.used).toEqual([3]);
  expect(frameTimes(result.study, place)[2]).toEqual(frameTimes(s, place)[2]);
  expect(frameTimes(result.study, place)[3].at).toBe(14.1);
});

it('leaves a passage untouched if releases cannot land on a lit, unlocked look', () => {
  const s = sequence();
  s.frames[1].design.style = 'blackout';
  s.frames[2].design.gain = 0;
  s.frames[3].locked = true;
  const saved = structuredClone(s);
  expect(inPassage(place, 10)).toBe(true);
  expect(inPassage(place, 20)).toBe(false);
  expect(() =>
    syncPassage(s, place, [event(12), event(14), event(18, 'drop', 0.54), event(18, 'groove'), event(20)]),
  ).toThrow(/No new musical landmarks/);
  expect(s).toEqual(saved);
});
