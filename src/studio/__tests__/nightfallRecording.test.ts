import { describe, expect, it } from 'vitest';
import { StudioAudio } from '../audio';
import { Director } from '../director';
import { ShowEngine } from '../engine';
import { cueAt, validateShow } from '../model';
import { NIGHTFALL_LENGTH } from '../nightfall';
import {
  nightfallRecordingShow, recordingAnalysis, recordingHash, recordingLength, recordingMap, recordingPeaks,
} from '../nightfallRecording';
import { snapBeat, songGrid } from '../songTiming';

const events = [30.204, 60.202, 120.196, 150.195];

describe('Nightfall extended recording', () => {
  it('anchors both stages to the recording with recoverable, separately editable layers', () => {
    const arena = nightfallRecordingShow('arena');
    const festival = nightfallRecordingShow();
    expect(arena.fixtures).toHaveLength(48);
    expect(festival.fixtures).toHaveLength(400);
    expect(festival.cues.map(c => c.time)).toEqual(arena.cues.map(c => c.time));
    expect(festival.duration).toBe(182.72);
    expect(festival.beatSha256).toBe(recordingHash);
    expect(festival.effects?.filter(c => c.kind === 'fog')).toHaveLength(1);
    expect(festival.effects?.every(c => c.start + c.duration < recordingLength)).toBe(true);
    expect(festival.cues.slice(0, 27).flatMap(c => c.layers).some(l => l.effect === 'rainbow')).toBe(false);
    expect(festival.cues[27].layers.some(l => l.effect === 'rainbow')).toBe(true);
    expect(validateShow(JSON.parse(JSON.stringify(festival)))).toEqual(festival);
    expect(nightfallRecordingShow()).toEqual(festival);
    expect(NIGHTFALL_LENGTH).toBe(120);
  });

  it('targets the downbeat within 5 ms and leaves the space between kick runs empty', () => {
    const map = recordingMap();
    const show = nightfallRecordingShow();
    const times = map.moments.filter(m => ['drop', 'finale'].includes(m.scene)).map(m => m.time);
    expect(times).toHaveLength(events.length);
    times.forEach((t, i) => {
      expect(Math.abs(events[i] - t)).toBeLessThan(0.005);
      expect(snapBeat(t, songGrid(show))).toBeCloseTo(t, 9);
      const a = recordingAnalysis(t, 1);
      expect(a.dropImpact).toBeGreaterThan(0.99);
      expect(a.kickOnset).toBeGreaterThan(0.99);
      expect(a.barBeat).toBe(0);
      expect(recordingAnalysis(t - 0.1, 1).dropImpact).toBeLessThan(0.01);
    });
    const hits = Array.from({ length: 384 }, (_, n) =>
      recordingAnalysis(map.offset + n * 60 / map.bpm, 1).kickOnset);
    expect(hits.filter(v => v > 0.99)).toHaveLength(202);
    for (const n of [0, 124, 188, 193, 204, 316, 368]) expect(hits[n]).toBe(0);
    expect(recordingAnalysis(91, 1).songSection).toBe('breakdown');
    expect(recordingAnalysis(119.85, 1).buildTension).toBeGreaterThan(0.96);
    expect(recordingPeaks()).toHaveLength(1024);
    expect(recordingAnalysis(182.72, 1).overall).toBeLessThan(0.1);
    expect(recordingAnalysis(120.5, 1).overall).toBeGreaterThan(0.5);
  });

  it('renders lit specials on the pickup and fades the final note completely out', () => {
    const show = nightfallRecordingShow();
    const engine = new ShowEngine();
    engine.prepare(show.fixtures);
    const high = (time: number) => {
      const cue = show.cues[cueAt(show.cues, time)];
      const frame = engine.render({ show, cue, time, cueAge: time - cue.time, mix: 1,
        blackout: false, audio: recordingAnalysis(time, 1) });
      return Math.max(...Array.from(frame.rgb.values(), bytes => Math.max(...bytes)));
    };
    expect(high(0)).toBeGreaterThan(80);
    expect(high(90.8)).toBeGreaterThan(80);
    expect(high(180.6)).toBeGreaterThan(10);
    expect(high(recordingLength - 0.005)).toBe(0);
  });

  it('gives the Director the same measured arrangement before playback is unlocked', () => {
    const show = nightfallRecordingShow();
    const audio = new StudioAudio();
    audio.source = 'file';
    Object.defineProperty(audio, 'recordingHash', { value: recordingHash });
    const director = new Director(audio, show, () => {});
    try {
      expect(director.duration).toBe(recordingLength);
      expect(director.map?.moments.map(m => m.time)).toEqual(show.cues.map(c => c.time));
      expect(director.count).toBe(32);
      audio.setBpm(100);
      director.rebuild();
      const cue = director.cues[6];
      const part = cue.layers.find(l => l.name.startsWith('Call'))!;
      const note = part.choreography!.keys.find(k => k.level! > 0.4)!;
      const time = cue.time + note.at * 60 / director.bpm;
      expect(director.map?.hits?.some(h => Math.abs(h.time - time) < 1e-6)).toBe(true);
      director.direction.accents = 'off';
      director.rebuild();
      expect(director.cues[6].layers.some(l => l.name.startsWith('Call'))).toBe(false);
    } finally {
      director.dispose();
      audio.dispose();
    }
  });
});
