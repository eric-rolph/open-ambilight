import { describe, expect, it, vi } from 'vitest';
import { createShow } from '../presets';
import { fitToTrack, validateShow } from '../model';
import { identifyAudio } from '../audioIdentity';
import {
  beatTicks,
  keepBeatOffset,
  matchesRecording,
  restoreSongGrid,
  savedTiming,
  scaledPickup,
  snapBeat,
  songGrid,
} from '../songTiming';

const show = { duration: 120, bpm: 128, beatOffset: 0.187 };
const file = {
  duration: 60,
  bpm: 120,
  source: 'file' as const,
  manualTempo: true,
  gridOffset: 0.187,
  silentClock: false,
  pickedFile: undefined as File | undefined,
};

describe('Song beat grid', () => {
  it('reattaches only the original recording, independent of file name, without saving its metadata', async () => {
    const original = new File(['abc'], 'song.wav');
    const copy = new File(['abc'], 'renamed.wav');
    const other = new File(['abd'], 'song.wav');
    const digest = (await identifyAudio(original)).sha256;
    await identifyAudio(copy);
    await identifyAudio(other);
    expect(digest).toHaveLength(64);
    const saved = savedTiming({ ...file, pickedFile: original });
    expect(JSON.parse(JSON.stringify(saved))).toEqual({ beatOffset: file.gridOffset, beatSha256: digest });
    const project = validateShow({ ...createShow(), ...saved, duration: show.duration, bpm: show.bpm });
    const restoreGrid = vi.fn();
    const reopened = { ...file, pickedFile: copy, duration: project.duration, restoreGrid };
    expect(matchesRecording(project, reopened)).toBe(true);
    expect(restoreSongGrid(project, reopened)).toBe(true);
    expect(restoreGrid).toHaveBeenCalledWith(project.bpm, file.gridOffset);
    const changed = { ...reopened, pickedFile: other, manualTempo: false };
    expect(matchesRecording(project, changed)).toBe(false);
    expect(restoreSongGrid(project, changed)).toBe(false);
    expect(songGrid(project, changed).offset).toBe(0);
    expect(restoreGrid).toHaveBeenCalledOnce();
    expect(savedTiming({ ...file, pickedFile: new File(['abc'], 'song.wav') }).beatSha256).toBeUndefined();
  });
  it('rejects malformed or orphaned recording identifiers', () => {
    const draft = createShow();
    expect(() => validateShow({ ...draft, beatSha256: 'a'.repeat(64) })).toThrow();
    for (const beatSha256 of ['g'.repeat(64), '1'.repeat(63), '0'.repeat(65), false, null]) {
      expect(() => validateShow(Object.assign({ ...draft, beatOffset: 0 }, { beatSha256 }))).toThrow();
    }
  });
  it('retains exact pickups on save and accepts shows made before pickup support', () => {
    const original = createShow();
    expect(validateShow(original).beatOffset).toBeUndefined();
    original.beatOffset = 0.18661947598876305;
    const loaded = validateShow(JSON.parse(JSON.stringify(original)));
    expect(loaded.beatOffset).toBe(original.beatOffset);
    expect(snapBeat(15.16, songGrid({ ...loaded, bpm: 128 }))).toBeCloseTo(15.18661947599, 9);
  });
  it('rejects invalid pickup values without coercion', () => {
    const draft = createShow();
    for (const beatOffset of ['0.187', null, -0.01, 1.5001, Infinity, NaN, false]) {
      expect(() => validateShow(Object.assign(draft, { beatOffset }))).toThrow();
    }
    draft.beatOffset = 1.5;
    expect(validateShow(draft)).toBe(draft);
  });
  it('scales the pickup with cue times and wraps stretched pickups by whole beats', () => {
    const draft = createShow();
    draft.bpm = 120;
    draft.beatOffset = 0.1;
    fitToTrack(draft, draft.duration * 2);
    expect(draft.beatOffset).toBeCloseTo(0.2);
    fitToTrack(draft, draft.duration * 11);
    expect(draft.beatOffset).toBeCloseTo(0.2);
    expect(validateShow(draft)).toBe(draft);
    expect(scaledPickup(0.2, 1, 120)).toBe(0.2);
  });
  it('uses the same project clock for measured file beats, snapping and ruler marks', () => {
    const grid = songGrid(show, file);
    expect(grid).toEqual({ offset: 0.374, step: 1 });
    expect(snapBeat(15.63, grid)).toBeCloseTo(15.374);
    const ticks = beatTicks(grid, 120, 1200);
    expect(ticks).toHaveLength(120);
    expect(ticks[0].x).toBeCloseTo(3.74);
    expect(ticks[4].major).toBe(true);
    expect(ticks[15].x / 10).toBeCloseTo(snapBeat(15.63, grid));
    expect(ticks[15].major).toBe(false);
  });
  it('does not discard an unlinked project pickup under the demo or fluctuating tempo estimate', () => {
    const saved = songGrid(show);
    expect(songGrid(show, { ...file, source: 'demo' })).toEqual(saved);
    expect(songGrid(show, { ...file, manualTempo: false })).toEqual(saved);
    expect(songGrid(show, { ...file, source: 'demo', silentClock: true })).toEqual(songGrid(show, file));
    expect(songGrid({ bpm: 128, duration: 60 }, { ...file, source: 'demo', gridOffset: 0 })).toEqual({
      step: 0.5,
      offset: 0,
    });
  });
  it('uses signed nearest beats, subdivisions and groups without clamping to show bounds', () => {
    const grid = { offset: 0.4, step: 0.5 };
    expect(snapBeat(0.01, grid)).toBeCloseTo(-0.1);
    expect(snapBeat(-0.55, grid)).toBeCloseTo(-0.6);
    expect(snapBeat(0.64, grid, 0.5)).toBeCloseTo(0.65);
    expect(snapBeat(4.6, grid, 4)).toBeCloseTo(4.4);
    expect(snapBeat(120.3, grid)).toBeCloseTo(120.4);
    expect(() => snapBeat(NaN, grid)).toThrow();
    expect(() => snapBeat(1, grid, 0)).toThrow();
  });
  it('keeps an explicit tap over a scan and discards a stale file origin on a new source', () => {
    expect(keepBeatOffset(file, 0.125)).toEqual(file.gridOffset);
    expect(keepBeatOffset({ ...file, manualTempo: false }, 0.125)).toBe(0.125);
    expect(keepBeatOffset({ ...file, source: 'demo' })).toBeUndefined();
    expect(keepBeatOffset({ ...file, manualTempo: false })).toBeUndefined();
  });
  it('restores a saved project grid on a file with a different duration', () => {
    const restoreGrid = vi.fn();
    const audio = { ...file, duration: show.duration * 2, restoreGrid };
    expect(restoreSongGrid(show, audio)).toBe(true);
    expect(restoreGrid).toHaveBeenCalledWith(64, 0.374);
    expect(songGrid(show, { ...audio, bpm: 64, gridOffset: 0.374 })).toEqual(songGrid(show));
    expect(restoreSongGrid(show, { ...audio, source: 'demo' })).toBe(false);
    expect(restoreSongGrid({ ...show, beatOffset: undefined }, audio)).toBe(false);
    expect(restoreSongGrid(show, { ...audio, duration: show.duration * 6 })).toBe(false);
    expect(restoreGrid).toHaveBeenCalledTimes(1);
  });
  it('thins very long shows without shifting the visible beat phase', () => {
    const grid = songGrid(show);
    const ticks = beatTicks(grid, 7200, 380);
    expect(ticks.length).toBeLessThanOrEqual(96);
    expect(ticks[0].x).toBeCloseTo((grid.offset * 380) / 7200);
    for (const tick of ticks) {
      const seconds = (tick.x * 7200) / 380;
      expect(snapBeat(seconds, grid)).toBeCloseTo(seconds, 8);
    }
    expect(beatTicks(grid, 0, 800)).toEqual([]);
    expect(beatTicks(grid, 2, 0)).toEqual([]);
  });
});
