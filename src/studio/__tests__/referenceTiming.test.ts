import { it, expect } from 'vitest';
import { filmStudy } from '../referenceStudies';
import { compileStudy, frameTimes, readStudy, saveStudy } from '../referenceScore';
import { alignMusic, videoClock, musicEvent, sampleTime, type Alignment } from '../referenceTiming';
import { embedPassage } from '../referencePassages';
import { reviewTrack } from '../referenceTrack';
import { createShow } from '../presets';

const study = filmStudy('cabin');
const place = { start: 0, length: study.length };
const beat: Alignment = { index: 3, kind: 'drop', at: 15.183, confidence: 0.87 };
it('lands the end of the fade on a named drop without moving source observations', () => {
  const revised = alignMusic(study, place, [beat]);
  expect(revised.frames.map((f) => f.time)).toEqual(study.frames.map((f) => f.time));
  expect(revised.frames[3].source).toBe(study.frames[3].source);
  expect(revised.frames[3].music?.kind).toBe('drop');
  const times = frameTimes(revised, place);
  expect(times[3].at).toBe(beat.at);
  expect(times[3].go + times[3].fade).toBeCloseTo(beat.at, 5);
  const native = compileStudy(createShow('strip120'), revised, place);
  for (let j = 1; j < times.length; j++)
    expect(native.cues[j].trigger).toEqual({
      kind: 'time',
      value: +(times[j].go - times[j - 1].go).toFixed(5),
    });
  const score = embedPassage(native, revised, place, 'cabin').referencePassages![0];
  const restored = readStudy(score.score);
  expect(frameTimes(restored, place)).toEqual(times);
  expect(alignMusic(revised, place, [], [3])).toEqual(study);
});
it('retains stable cue IDs and native notes when realigning a saved score', () => {
  const original = embedPassage(compileStudy(createShow('theatre'), study, place), study, place);
  original.cues[3].notes = 'Standby followspot';
  const revised = alignMusic(study, place, [beat]);
  const after = compileStudy(original, revised, place, { study, passage: original.referencePassages![0] });
  expect(after.cues.map((c) => c.id)).toEqual(original.cues.map((c) => c.id));
  expect(after.cues[3].notes).toBe('Standby followspot');
  expect(after.cues[3].time + after.cues[3].fade).toBeCloseTo(beat.at, 5);
});
it('maps every intervening camera sample and seek in both directions after a length change', () => {
  const aligned = alignMusic(study, place, [beat, { ...beat, index: 5, at: 23.4, kind: 'hit' }]);
  const next = { start: 10, length: place.length * 1.5 };
  expect(musicEvent(aligned, next, 3)?.at).toBeCloseTo(10 + beat.at * 1.5, 5);
  const checks = reviewTrack(aligned, next);
  for (const p of checks) {
    const video = videoClock(aligned, next, p.at);
    expect(video.rate).toBeGreaterThan(0);
    expect(video.time).toBeCloseTo(study.frames[0].source + p.point.time, 4);
    if (p.key >= 0) expect(p.at).toBe(frameTimes(aligned, next)[p.key].at);
  }
  expect(sampleTime(aligned, study.frames[3].time)).toBeCloseTo(beat.at);
});
it('respects locked arrivals and rejects a crossed anchor, locked fade or off-stage edit', () => {
  const copy = structuredClone(study);
  copy.frames[2].locked = true;
  const aligned = alignMusic(copy, place, [beat]);
  expect(frameTimes(aligned, place)[2]).toEqual(frameTimes(copy, place)[2]);
  for (const patch of [{ index: 2 }, { at: 3 }, { index: 0 }, { at: place.length }, { at: NaN }]) {
    expect(() => alignMusic(copy, place, [{ ...beat, ...patch }])).toThrow();
  }
  expect(() => alignMusic(copy, place, [beat, { ...beat, index: 5, at: 12 }])).toThrow(/crossed/);
  copy.frames[4].locked = true;
  copy.frames[4].design.fade = 1;
  expect(() => alignMusic(copy, place, [{ ...beat, at: copy.frames[4].time - 0.2 }])).toThrow(/locked fade/);
});
it('rejects corrupt timing, strips extras from music fields and allows old scores', () => {
  const s = alignMusic(study, place, [beat]);
  const read = (patch: object) => {
    const json = JSON.parse(saveStudy(s));
    Object.assign(json.study.frames[3], patch);
    return readStudy(JSON.stringify(json));
  };
  for (const patch of [
    { arrival: 0.01 },
    { arrival: study.length },
    { arrival: null },
    { music: { kind: 'bogus', confidence: 0.3 } },
    { music: { kind: 'drop', confidence: 2 } },
  ])
    expect(() => read(patch)).toThrow();
  expect(read({ music: { kind: 'drop', confidence: 0.5, path: 'private.wav' } }).frames[3].music).toEqual({
    kind: 'drop',
    confidence: 0.5,
  });
  expect(readStudy(saveStudy(study)).frames[3].arrival).toBeUndefined();
});
