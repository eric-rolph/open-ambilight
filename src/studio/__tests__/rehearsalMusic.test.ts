import { expect, it } from 'vitest';
import { rehearsalMusic } from '../rehearsalMusic';
import { recordingHash, recordingLength } from '../nightfallRecording';
import { identifyAudio } from '../audioIdentity';
import { createShow } from '../presets';

const base = { ...createShow('strip120'), duration: 120 };
const transport = { duration: 120, source: 'demo' as const, silentClock: false, pickedFile: undefined, fileBuffer: undefined };
const hash = 'a'.repeat(64);
const linked = { ...base, beatSha256: hash };

it('uses a digest and duration for the bundled measured data and never demos over linked cues', () => {
  expect(rehearsalMusic(base, transport).audio).toBe('nightfall');
  expect(rehearsalMusic(base, transport, true).audio).toBe('clock');
  expect(rehearsalMusic(base, { ...transport, silentClock: true }).audio).toBe('clock');
  const show = { ...base, beatSha256: recordingHash };
  expect(rehearsalMusic(show, transport).audio).toBe('clock');
  expect(rehearsalMusic({ ...show, duration: recordingLength }, transport).audio).toBe('measured');
});

it('accepts a renamed file and rejects a different equal-duration file even under the same name', async () => {
  const original = new File(['abc'], 'a.wav');
  const renamed = new File(['abc'], 'b.wav');
  const other = new File(['xyz'], 'a.wav');
  const show = { ...base, beatSha256: (await identifyAudio(original)).sha256 };
  await identifyAudio(renamed);
  await identifyAudio(other);
  const fileBuffer = {} as AudioBuffer;
  const local = { ...transport, source: 'file' as const, pickedFile: renamed, fileBuffer };
  expect(rehearsalMusic(show, local)).toEqual({ audio: 'recording', file: fileBuffer });
  expect(rehearsalMusic(show, { ...local, pickedFile: other }).audio).toBe('clock');
  expect(rehearsalMusic(show, { ...local, duration: 121 }).audio).toBe('clock');
  expect(rehearsalMusic(show, local, true).audio).toBe('clock');
  expect(rehearsalMusic(base, local).audio).toBe('recording');
});

it('uses matching player spectra without offering unrelated file audio', () => {
  const bins = new Uint8Array(256);
  const player = { ...transport, playerTrack: { beatSha256: hash, bins }, fileBuffer: {} as AudioBuffer };
  expect(rehearsalMusic(linked, player)).toEqual({ audio: 'recording', bins });
  const other = { ...linked, beatSha256: 'b'.repeat(64) };
  expect(rehearsalMusic(other, player).audio).toBe('clock');
  expect(rehearsalMusic(linked, { ...player, duration: 118 }).audio).toBe('clock');
  expect(rehearsalMusic(linked, { ...player, playerTrack: { beatSha256: hash, bins: new Uint8Array() } }).audio).toBe('clock');
});
