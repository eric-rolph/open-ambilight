import { expect, it } from 'vitest';
import { nightfallRecordingShow, recordingHash, recordingLength, recordingMap } from '../nightfallRecording';
import raw from '../nightfallStudy.json';
import { landmarks, scoreDynamics } from '../songDynamics';
import { readStudy, withStudy } from '../stemStudy';
import { sampleChoreography, validateChoreography } from '../choreography';
import { validateShow } from '../model';

it('rejects mismatched edits, broken channels, disordered beats and untrusted section labels', () => {
  expect(() => readStudy(raw, undefined, recordingLength)).toThrow();
  expect(() => readStudy(raw, 'f'.repeat(64), recordingLength)).toThrow();
  expect(() => readStudy(raw, recordingHash, recordingLength + 0.2)).toThrow();
  for (const change of [{ beats: [1, 0] }, { sections: [[1, '<div>']] }, { levels: 'a' }, { hz: 200 }])
    expect(() => readStudy({ ...raw, ...change }, recordingHash, recordingLength)).toThrow();
});

it('uses actual downbeats to anticipate four returns, retaining exact onsets across cue boundaries', () => {
  const map = recordingMap();
  const events = landmarks(map, 'long');
  expect(events.map(e => e.index)).toEqual([6, 11, 22, 27]);
  expect(events[0].start).toBeCloseTo(15.2, 1);
  expect(landmarks(map, 'short')[0].start).toBeCloseTo(22.7, 1);
  expect(events.at(-1)?.strength).toBeGreaterThan(events[0].strength);
  const s = nightfallRecordingShow();
  const part = (i: number) => s.cues[i].layers.find(l => l.name === 'Pickup · cue 7')!;
  expect(part(2).colors[0]).toBe(s.cues[6].layers.find(l => l.name.startsWith('Lead ·'))!.colors[1]);
  const edge = sampleChoreography(part(2), part(2).choreography!.beats);
  expect(edge.level).toBeCloseTo(sampleChoreography(part(3), 0).level, 5);
  expect(s.cues[5].layers.some(l => l.name.startsWith('Pickup'))).toBe(false);
  expect(nightfallRecordingShow('arena', 'concert', false).cues.flatMap(c => c.layers)
    .some(l => l.name.startsWith('Pickup'))).toBe(false);
});

it('keeps instrumental bleed out of the voice lane, allows genuine sustained entries and respects locks', () => {
  const map = recordingMap(false);
  const study = readStudy(raw, recordingHash, recordingLength);
  const s = nightfallRecordingShow('arena', 'concert', false);
  const hasVoice = (i: number) => s.cues[i].layers.some(l => l.name.startsWith('Voice'));
  expect(nightfallRecordingShow().cues.flatMap(c => c.layers).some(l => l.name.startsWith('Voice'))).toBe(false);
  study.vocals.fill(0.45, 20, 1100);
  s.cues[1].arc!.locked = true;
  const locked = structuredClone(s.cues[1]);
  scoreDynamics(s.cues, withStudy(map, study), s.fixtures, 'off', 1, 1);
  expect(hasVoice(0)).toBe(true);
  expect(s.cues[1]).toEqual(locked);
  expect(s.cues.flatMap(c => c.layers).some(l => l.name.startsWith('Space ·'))).toBe(false);
  for (const c of s.cues) for (const l of c.layers) if (l.choreography) validateChoreography(l.choreography);
  validateShow(s);
});

it('stores stable generated pickup and space levels across browser and player math libraries', () => {
  const s = nightfallRecordingShow();
  const envelopes = s.cues.flatMap(c => c.layers).filter(l => /^(Pickup|Space) ·/.test(l.name));
  expect(envelopes.some(l => l.name.startsWith('Pickup'))).toBe(true);
  expect(envelopes.some(l => l.name.startsWith('Space'))).toBe(true);
  for (const layer of envelopes) {
    for (const key of layer.choreography!.keys)
      expect(key.level).toBe(Number(key.level!.toFixed(12)));
  }
});
