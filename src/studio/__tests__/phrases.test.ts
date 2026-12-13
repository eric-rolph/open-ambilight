import { describe, expect, it } from 'vitest';
import { arrangeToMusic } from '../phrases';
import { createShow, fromSheet } from '../presets';
import { buildOfflineCueSheet } from '../../engine/aiShowDirector';
import { validateShow } from '../model';
import { StudioAudio } from '../audio';

const cuesAt = (...times: number[]) => {
  const show = createShow('blank');
  return times.map((time, i) => ({ ...show.cues[i % show.cues.length], id: 'cue-' + i, time }));
};

describe('Local music cue arrangement', () => {
  it('moves cues to sustained increases and decreases on the nearest beat and preserves the original work', () => {
    const peaks = Float32Array.from({ length: 600 }, (_, i) => (i < 142 ? 0.2 : i < 387 ? 0.83 : 0.35));
    const source = cuesAt(0, 12, 42);
    source[1].focus = { front: { pan: 42, tilt: 32 } };
    const copy = structuredClone(source);
    const arranged = arrangeToMusic(source, peaks, 60, 120);
    expect(arranged.map((c) => c.time)).toEqual([0, 14, 38.5]);
    expect(arranged[1]).toEqual({ ...source[1], time: 14 });
    arranged[1].focus.front.pan = 0;
    arranged[1].layers[0].level = 0;
    expect(source).toEqual(copy);
  });

  it('ignores an isolated loud hit beside a real change and falls back to the authored beat on flat audio', () => {
    const peaks = new Float32Array(600).fill(0.12);
    peaks[145] = 1;
    const source = cuesAt(0, 14.16, 37.42);
    expect(arrangeToMusic(source, peaks, 60, 120).map((c) => c.time)).toEqual([0, 14, 37.5]);
    peaks.fill(0.67, 180);
    expect(arrangeToMusic(source, peaks, 60, 120).map((c) => c.time)).toEqual([0, 18, 37.5]);
  });

  it('keeps at least one beat between cues competing for one change, including duplicated nominal starts', () => {
    const peaks = new Float32Array(1024).fill(0.13).fill(0.92, 512);
    const source = cuesAt(0.2, 14, 15.9, 15.9, 16.1, 17);
    const arranged = arrangeToMusic(source, peaks, 32, 128);
    expect(arranged.map((c) => c.id)).toEqual(source.map((c) => c.id));
    expect(arranged[0].time).toBe(0);
    expect(arranged.filter((c) => c.time === (Math.round((16 * 128) / 60) * 60) / 128)).toHaveLength(1);
    for (let i = 1; i < arranged.length; i++) {
      expect(arranged[i].time - arranged[i - 1].time).toBeGreaterThanOrEqual(60 / 128);
      expect(arranged[i].time).toBeLessThan(32);
    }
  });

  it('aligns both fast director accents with Nightfall rises instead of the louder-to-quieter breakdown', () => {
    const audio = new StudioAudio();
    const source = fromSheet(buildOfflineCueSheet('club'), audio.duration);
    const arranged = arrangeToMusic(source, audio.peaks, audio.duration, audio.bpm);
    expect(arranged.slice(3).map((c) => c.time)).toEqual([45, 105]);
    expect(arranged[2].time).toBeGreaterThan(30);
    expect(arranged[2].time).toBeLessThan(45);
    audio.dispose();
  });

  it('retains every cue in dense, short clips and keeps the fallback suitable for the show file', () => {
    expect(arrangeToMusic([], new Float32Array(), 1, 120)).toEqual([]);
    const show = createShow('blank');
    show.duration = 1;
    show.cues = arrangeToMusic(cuesAt(...new Array(40).fill(0)), new Float32Array(4), 1, 60);
    expect(show.cues).toHaveLength(40);
    expect(validateShow(show)).toBe(show);
    expect(show.cues.at(-1)!.time).toBeLessThan(1);
  });

  it('produces a valid full director stack on a live input with no waveform or incorrectly reported tempo', () => {
    const show = createShow('blank');
    const source = fromSheet(buildOfflineCueSheet('club'), show.duration);
    show.cues = arrangeToMusic(source, new Float32Array(), show.duration, NaN);
    expect(validateShow(show)).toBe(show);
    expect(show.cues.map((c) => c.name)).toEqual(source.map((c) => c.name));
    expect(show.cues.map((c) => c.time)).toEqual(source.map((c) => Math.round(c.time * 2) / 2));
  });
});
