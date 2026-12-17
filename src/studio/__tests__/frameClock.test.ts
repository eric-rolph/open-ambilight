import { expect, it } from 'vitest';
import { createShow } from '../presets';
import { cueLoop } from '../cadLoop';
import { motionTime, reviewCue, reviewPoint, reviewRange, scoreTime } from '../frameClock';
import { rehearsalInput } from '../rehearsalInput';
import { playerSignal } from '../playerRenderer';
import { PLAYER_AUDIO_BINS, PLAYER_AUDIO_HZ } from '../playerAudio';

function score() {
  const s = createShow('blank');
  s.duration = 8;
  s.cues = [0, 1.037, 2.001, 2.004, 4.000725].map((time, i) => ({
    time,
    id: 'q' + i,
    name: 'Cue ' + i,
    focus: {},
    notes: '',
    fade: 0.5,
    layers: [],
  }));
  return s;
}

it('keeps every score sample reproducible at the displayed millisecond across hundreds of wraps', () => {
  const range = reviewRange({ ...cueLoop(0, 8), start: 1.33, end: 1.91, enabled: true }, 5);
  expect(range.at).toBe(1.33);
  for (let n = 0; n < 500; n++) {
    const elapsed = (range.end - range.start) * n;
    const sample = (offset: number) =>
      scoreTime(motionTime(range, elapsed + offset).seconds, range.start, range.end);
    expect(sample(0)).toBe(1.33);
    expect(sample(0.57997)).toBe(1.909);
    expect(sample(0.58168)).toBe(1.332);
  }
  expect(motionTime(reviewRange(cueLoop(0, 8), 7.5), 3)).toEqual({ seconds: 7.999, done: true });
});

it('preserves the selected history through off-grid GO times and clips loops to the shared duration', () => {
  const draft = score();
  expect(reviewCue(draft, 1.4, 1.6)).toEqual({
    index: 1,
    start: 1.037,
    end: 1.6,
    duration: 1.6,
    enabled: true,
  });
  expect(reviewPoint(draft, 'start', 1.037, 8)).toEqual({ mode: 'start', anchor: 0, time: 1.05 });
  const pt = reviewPoint(draft, 'cue', 4.029, 8);
  expect(pt).toMatchObject({ mode: 'cue', anchor: 4.000725 });
  expect(pt.time).toBeCloseTo(4.025725, 12);
  draft.cues[1].time = .00142;
  expect(reviewPoint(draft, 'cue', .00142, 8).time).toBe(.00142);
  draft.cues[1].time = 1.037;
  expect(reviewPoint(draft, 'cue', 1.08, 8, undefined, true).time).toBe(1.087);
  expect(reviewPoint(draft, 'cue', 1.08, 8, undefined, false, 1.079).time).toBe(1.087);
  expect(reviewPoint(draft, 'start', 2.002, 8).mode).toBe('take');
  expect(() => reviewCue(draft, 2.002, 8)).toThrow(/25 ms/);
  expect(reviewRange(cueLoop(0, 8), 1, 1.029).at).toBe(1.029);
  expect(reviewPoint(draft, 'report', 1.037, 8, 1.029).time).toBe(1.054);
  expect(reviewPoint(draft, 'report', 1, 8, 1.029).mode).toBe('take');
  expect(() => reviewRange(cueLoop(0, 1), 0.5, 1.029)).toThrow(/report/);
});

it('rebuilds the recording detector for each point so the DMX seek and moving score agree', () => {
  const s = score();
  const bins = Uint8Array.from(
    { length: PLAYER_AUDIO_HZ * PLAYER_AUDIO_BINS * s.duration },
    (_, i) => (i * 31 + Math.floor(i / 7)) % 197,
  );
  const audio = 'recording' as const,
    sensitivity = 1.25;
  const { sample } = rehearsalInput(s, s, s, { audio, sensitivity, bins });
  for (const time of [4, 4.025, 5, 5.5, 5.525, 4.05, 4.025])
    expect(sample!(time)).toEqual(
      playerSignal({ show: s, mode: 'timeline', audio, sensitivity }, bins)(time),
    );
  expect(rehearsalInput(s, s, { ...s, duration: 6 }, { audio, sensitivity, bins }).sample).toBeUndefined();
});
