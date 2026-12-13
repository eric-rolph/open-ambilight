import { expect, it } from 'vitest';
import { filmStudy } from '../referenceStudies';
import { createShow, fixture } from '../presets';
import { compileStudy, saveStudy, readStudy, frameTimes, type Study } from '../referenceScore';
import { alignMusic } from '../referenceTiming';
import { fixtureTiming, progress, cueDuration } from '../transition';
import { embedPassage } from '../referencePassages';
import { validateShow } from '../model';

const p = { start: 0, length: 26.244 };
function source() {
  const s = createShow('blank');
  s.fixtures = [
    fixture('moving_head', 'truss', 0),
    fixture('moving_head', 'truss', 1),
    fixture('strip', 'rim'),
  ];
  const study = alignMusic(filmStudy('cabin'), p, [{ index: 3, kind: 'drop', confidence: 0.92, at: 15.18 }]);
  study.frames[3].design.fade = 0.06;
  study.frames[3].shape = { curve: 'smooth', wave: 'left', stagger: 0.48 };
  return { study, s };
}
function lead(study: Study) {
  const moved = structuredClone(study);
  moved.frames[3].motor = { duration: 1.1, settle: 0.2 };
  return moved;
}
it('gives pan and tilt a separate native clock while preserving the light wave and all arrivals', () => {
  const { study, s } = source();
  const moved = lead(study);
  const baseline = compileStudy(s, study, p),
    revised = compileStudy(s, moved, p);
  const c = revised.cues[3],
    b = baseline.cues[3];
  expect(c.time).toBeCloseTo(13.88, 6);
  expect(c.time + cueDuration(c)).toBeCloseTo(15.18, 6);
  expect(c.transition!.parts![0].fixtures).toEqual(s.fixtures.slice(0, 2).map((f) => f.id));
  expect(c.transition!.parts![0].lanes).toEqual(['position']);
  for (const [i, f] of s.fixtures.slice(0, 2).entries()) {
    const at = (t: number) => fixtureTiming(c.transition!, (t - c.time) / c.fade, f, i, 3, c.fade);
    expect(at(14.43).position).toBeCloseTo(0.5);
    expect(at(15).position).toBe(1);
    expect(at(15).beam).toBe(0);
    for (const t of [14.52, 15, 15.12, 15.15, 15.17, 15.18]) {
      const old = fixtureTiming(b.transition!, (t - b.time) / b.fade, f, i, 3);
      expect(at(t).beam).toBeCloseTo(old.beam, 8);
      for (const k of ['up', 'color', 'down'] as const)
        expect(progress(c.transition![k], at(t).local)).toBeCloseTo(progress(b.transition![k], old.local), 8);
    }
  }
  expect(frameTimes(study, p).map((t) => t.at)).toEqual(frameTimes(moved, p).map((t) => t.at));
  for (const j of [3, 4])
    expect(revised.cues[j].trigger).toEqual({
      kind: 'time',
      value: +(revised.cues[j].time - revised.cues[j - 1].time).toFixed(5),
    });
});
it('keeps a hard cut dark until arrival, and preserves manual GO', () => {
  const { study, s } = source(),
    moved = lead(study);
  moved.frames[3].design.fade = 0;
  moved.genre = 'theatre';
  const c = compileStudy(s, moved, p).cues[3];
  const at = (t: number) => fixtureTiming(c.transition!, t, s.fixtures[0], 0, 3, c.fade);
  expect(c.trigger).toBeUndefined();
  expect(at(0.999).position).toBe(1);
  expect(progress(c.transition!.color, at(0.999).local)).toBe(0);
  expect(progress(c.transition!.color, at(1).local)).toBe(1);
});
it('reopens a saved score, keeps native IDs and rejects changes to an independently edited timing part', () => {
  const { study, s } = source(),
    moved = lead(study);
  const { url: _source, ...portable } = moved;
  expect(readStudy(saveStudy(moved))).toEqual(portable);
  const saved = embedPassage(compileStudy(s, moved, p), moved, p);
  validateShow(saved);
  const link = { study: moved, passage: saved.referencePassages![0] };
  expect(compileStudy(saved, study, p, link).cues[3].id).toBe(saved.cues[3].id);
  saved.cues[3].transition!.parts![0].duration = 0.7;
  expect(() => compileStudy(saved, study, p, link)).toThrow(/transition/);
});
it('refuses silent shortening after retiming and invalid imported clocks', () => {
  const { study, s } = source(),
    moved = lead(study);
  expect(() => compileStudy(s, moved, { ...p, length: 2 })).toThrow(/no longer fits/);
  expect(() => alignMusic(moved, p, [{ index: 3, kind: 'beat', at: 1, confidence: 1 }])).toThrow(
    /motor move/,
  );
  for (const motor of [
    null,
    { duration: 3 },
    { duration: -1, settle: 0 },
    { duration: 110, settle: 11 },
    { duration: 1, settle: -1 },
  ]) {
    const row = JSON.parse(saveStudy(moved));
    row.study.frames[3].motor = motor;
    expect(() => readStudy(JSON.stringify(row))).toThrow();
  }
});
