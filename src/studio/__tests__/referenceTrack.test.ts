import { describe, it, expect } from 'vitest';
import { filmStudy, films, type Film } from '../referenceStudies';
import { makeStudy, saveStudy, readStudy } from '../referenceScore';
import {
  reviewTrack,
  reviewSelection,
  trackStudy,
  editPoint,
  replaceFrames,
  observations,
  readObservations,
  type Observation,
} from '../referenceTrack';

const placement = { start: 12, length: 10 };
function testStudy(size = 6) {
  const visual = filmStudy('cabin').frames[0].visual;
  const points: Observation[] = Array.from({ length: size }, (_, i) => ({
    time: i * 0.1,
    label: 'Sample ' + i,
    visual,
    cut: false,
    view: 'stage',
  }));
  return trackStudy(
    makeStudy([points[0], points[3], points[size - 1]], 'concert', 'Test clip', size * 0.1, 15),
    points,
  );
}
describe('Camera observations between key frames', () => {
  it('keeps the 42 programmed looks distinct from all 37 additional observations', () => {
    const scores = (Object.keys(films) as Film[]).map(filmStudy);
    const timeline = scores.flatMap((s) => reviewTrack(s, placement));
    expect(timeline).toHaveLength(79);
    expect(timeline.filter((p) => p.key >= 0)).toHaveLength(42);
    expect(timeline.filter((p) => p.point.cut)).toHaveLength(27);
    expect(timeline.filter((p) => p.key < 0 && p.point.view === 'stage')).toHaveLength(18);
    expect(timeline.filter((p) => p.safe && p.point.view !== 'stage')).toEqual([]);
    scores.forEach((s) => expect(readStudy(saveStudy(s)).points).toEqual(s.points));
  });
  it('propagates a camera cut over skipped frames and keeps it after removing a cue', () => {
    const study = testStudy();
    const cut = editPoint(study, 1, { cut: true });
    expect(study.frames[1].cut).toBe(false);
    expect(cut.frames.map((f) => f.cut)).toEqual([false, true, false]);
    expect(reviewTrack(cut, placement).map((p) => p.safe)).toEqual([false, false, false, false, true, false]);
    const merged = replaceFrames(cut, [cut.frames[0], cut.frames[2]]);
    expect(merged.frames[1].cut).toBe(true);
    expect(reviewTrack(merged, placement).some((p) => p.safe)).toBe(false);
    expect(editPoint(merged, 1, { cut: false }).frames[1].cut).toBe(false);
  });
  it('rescales timestamps, ignores nonstage views, and respects both locks', () => {
    const s = testStudy();
    const rows = reviewTrack(s, placement);
    expect(rows[3].at).toBe(17);
    expect(rows[1].safe).toBe(true);
    expect(reviewTrack(editPoint(s, 1, { view: 'crowd' }), placement)[2].safe).toBe(false);
    s.frames[1].locked = true;
    expect(reviewTrack(s, placement).every((p) => !p.safe)).toBe(true);
  });
  it('round-trips a full scan with bounded GPU sampling and no media links', () => {
    const s = testStudy(900);
    const raw = saveStudy(s);
    expect(raw.length).toBeLessThan(2000000);
    const loaded = readStudy(raw);
    expect(observations(loaded).length).toBe(900);
    const chosen = reviewSelection(reviewTrack(loaded, placement));
    expect(chosen).toHaveLength(60);
    expect(new Set(chosen.map((p) => p.incoming))).toEqual(new Set([1, 2]));
    expect(new Set(chosen.map((p) => p.index)).size).toBe(60);
    const base = s.points![0];
    const inject = { ...base, media: 'blob:private' };
    expect(readObservations([inject], 1)).toEqual([base]);
    for (const patch of [
      { view: 'constructor' },
      { reason: {} },
      { time: NaN },
      { confidence: 10 },
      { visual: {} },
      { cut: true },
    ])
      expect(() => readObservations([{ ...base, ...patch } as Observation], 1)).toThrow();
    expect(() => readObservations([base, base], 1)).toThrow();
  });
});
