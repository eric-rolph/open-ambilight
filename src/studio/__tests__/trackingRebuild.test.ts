import { describe, expect, it } from 'vitest';
import { StudioAudio } from '../audio';
import { Director } from '../director';
import { validateShow, type Cue } from '../model';
import { createShow } from '../presets';
import { editTracking, trackingAt } from '../tracking';
import { assertTrackingKept, carryTracking, directorPreviewReason } from '../trackingRebuild';

const base = createShow('four');
const fixture = base.fixtures[0].id;
function cues(times: number[], prefix = 'a'): Cue[] {
  return times.map((time, i) => ({
    ...structuredClone(base.cues[0]),
    time,
    id: prefix + i,
    name: 'Repeated name',
  }));
}
function score() {
  const before = cues([0, 5, 10, 15]);
  before[0].tracking = { [fixture]: { color: { owner: 'assistant', kind: 'move', value: '#f04070' } } };
  before[3].tracking = {
    [fixture]: { color: { owner: 'operator', kind: 'block', value: null, protected: true } },
  };
  return editTracking(before, {
    id: fixture,
    index: 1,
    attr: 'level',
    owner: 'operator',
    operation: 'only',
    value: 0.75,
  });
}

describe('Rebuilding a score with per-fixture tracking', () => {
  it('limits draft direction to preview for either protected lane, including a release', () => {
    const before = score();
    expect(directorPreviewReason(cues([0]))).toBeUndefined();
    expect(directorPreviewReason([before[0]])).toBeUndefined();
    expect(directorPreviewReason([before[1]])).toMatch(/preview only/);
    expect(directorPreviewReason([before[3]])).toMatch(/preview only/);
  });

  it('copies independent assistant moves, operator locks, restores and blocked releases into new cue IDs', () => {
    const before = score(),
      after = cues([0, 3, 5, 7, 10, 15], 'new');
    const original = structuredClone(before);
    carryTracking(before, after);
    assertTrackingKept(before, after, 20, 20);
    expect(after[1].tracking).toBeUndefined();
    expect(after[2].tracking).toEqual(before[1].tracking);
    expect(after[3].tracking).toBeUndefined();
    expect(trackingAt(after, after[3])?.get(fixture)).toEqual({ color: '#f04070', level: 0.75 });
    expect(after[4].tracking![fixture].level).toEqual({ kind: 'restore', owner: 'operator', value: null });
    expect(trackingAt(after, after[5])?.get(fixture)).toBeUndefined();
    after[2].tracking![fixture].level!.value = 0;
    expect(before).toEqual(original);
    expect(() => assertTrackingKept(before, after)).toThrow(/tracking conflict/i);
  });

  it('accepts unique boundaries within ten milliseconds and avoids guessing between two candidates', () => {
    const before = score(),
      jitter = cues([0, 5.01, 9.99, 15], 'new');
    carryTracking(before, jitter);
    assertTrackingKept(before, jitter);
    for (const times of [
      [0, 4.994, 5.005, 10, 15],
      [0, 5.011, 10, 15],
      [0, 5, 15],
    ]) {
      const after = cues(times, 'new');
      expect(() => carryTracking(before, after)).not.toThrow();
      expect(() => assertTrackingKept(before, after)).toThrow(/unique matching boundary/i);
    }
    const dense = cues([0, 4.998, 5.001]);
    dense[1].tracking = before[1].tracking;
    const after = cues([0, 5], 'new');
    carryTracking(dense, after);
    expect(after[1].tracking).toBeUndefined();
    expect(() => assertTrackingKept(dense, after)).toThrow(/unique matching boundary/i);
  });

  it('matches by stable ID before time, but refuses to retime either edge of a protected interval', () => {
    const before = score();
    for (const row of [1, 2]) {
      const after = cues([0, 5, 10, 15]);
      after[row].time += 1;
      carryTracking(before, after);
      expect(after[row].tracking).toEqual(before[row].tracking);
      expect(() => assertTrackingKept(before, after)).toThrow(/protected level interval/i);
    }
    const after = cues([0, 5, 10, 15]);
    after[3].time = 5;
    after[1].time = 15;
    after.sort((a, b) => a.time - b.time);
    carryTracking(before, after);
    expect(after[1].tracking).toEqual(before[3].tracking);
    expect(() => assertTrackingKept(before, after)).toThrow(/tracking conflict/i);
  });

  it('refuses a newly inserted release and tracks open-ended protection up to show end', () => {
    const before = score(),
      after = cues([0, 5, 7, 10, 15], 'new');
    carryTracking(before, after);
    expect(() => assertTrackingKept(before, after, 20, 17)).toThrow(/duration/i);
    after[2].tracking = { [fixture]: { level: { owner: 'assistant', kind: 'move', value: null } } };
    expect(() => assertTrackingKept(before, after)).toThrow(/protected level interval/i);
    after[2].tracking = { [fixture]: { color: { owner: 'assistant', kind: 'move', value: null } } };
    assertTrackingKept(before, after);
  });

  it('previews protected moves in a real Director rebuild and flags an overwritten boundary on keep', async () => {
    const show = validateShow({ ...base, cues: score(), duration: 20 });
    const audio = new StudioAudio();
    await audio.standby('clock', 20, 120, 0);
    const director = new Director(audio, show, () => {});
    try {
      director.rebuild();
      director.seek(1);
      expect(director.cue.tracking).toEqual(show.cues[1].tracking);
      assertTrackingKept(show.cues, director.snapshot.cues);
      director.seconds = 5.08;
      expect(() => director.trigger('drop', false)).not.toThrow();
      expect(() => assertTrackingKept(show.cues, director.snapshot.cues)).toThrow(/tracking conflict/i);
    } finally {
      director.dispose();
      audio.dispose();
    }
  });

  it('carries tracking onto a live snapshot without letting a shorter take truncate a protected hold', () => {
    const show = validateShow({ ...base, cues: score(), duration: 20 });
    const audio = new StudioAudio();
    audio.source = 'mic';
    const director = new Director(audio, show, () => {});
    try {
      for (const cue of show.cues) {
        director.seconds = cue.time;
        director.trigger('drop', false);
      }
      const snapshot = director.snapshot;
      assertTrackingKept(show.cues, snapshot.cues);
      expect(snapshot.cues[1].tracking).toEqual(show.cues[1].tracking);
      expect(() => assertTrackingKept(show.cues, snapshot.cues, show.duration, snapshot.duration)).toThrow(
        /duration/,
      );
    } finally {
      director.dispose();
      audio.dispose();
    }
  });
});
