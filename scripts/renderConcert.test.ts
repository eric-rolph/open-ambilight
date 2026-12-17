import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindWall, projectWall } from '../src/studio/projectWall';
import { nightfallRecordingShow, recordingAnalysis, recordingHash, recordingLength } from '../src/studio/nightfallRecording';
import { DemoWallSource } from '../src/walls/demo';
import { arrange } from '../src/walls/score';
import { soundtrack } from './renderConcert';

const mp3 = readFileSync('src/studio/nightfall-extended.mp3');

// Hash the real delivery bytes. A silent decoder makes a fallback to the
// supplied spectrum distinguishable from a measured Nightfall sample.
function recording(bytes: Uint8Array, duration = recordingLength) {
  vi.stubGlobal('fetch', async () => new Response(new Uint8Array(bytes)));
  vi.stubGlobal('OfflineAudioContext', class {
    async decodeAudioData(data: ArrayBuffer) {
      structuredClone(data, { transfer: [data] });
      return {
        numberOfChannels: 1, duration, sampleRate: 48000, length: Math.round(duration * 48000),
        copyFromChannel(out: Float32Array) { out.fill(0); },
      };
    }
  });
}

function production() {
  const show = nightfallRecordingShow();
  const scenes = arrange('patterns');
  scenes[2] = { ...scenes[2], look: 15, pinned: true };
  show.wallScore = bindWall(show, { format: 'open-ambilight/walls-1', mask: 0, mix: 0, mesh: false, scenes });
  return show;
}

afterEach(() => vi.unstubAllGlobals());

describe('concert export recording links', () => {
  it('keeps a saved Crown edit and measured analysis when rendering the real recording', async () => {
    recording(mp3);
    const show = production();
    const audio = await soundtrack(show, true, false);
    expect(audio.at(32)).toEqual(recordingAnalysis(32, 1));
    expect(new DemoWallSource().sample(audio.show, 32, false)?.frame.look).toBe(15);
  });

  it('never trusts a stale fingerprint on an equal-length replacement, including a template', async () => {
    const show = production();
    const changed = new Uint8Array(mp3);
    changed[changed.length - 1] ^= 1;
    recording(changed);
    for (const template of [false, true]) {
      const audio = await soundtrack(show, true, template);
      expect(audio.at(32).bass).toBe(0);
      expect(audio.at(32)).not.toEqual(recordingAnalysis(32, 1));
      expect(projectWall(audio.show)).toBeUndefined();
      expect(new DemoWallSource().sample(audio.show, 32, false)).toBeUndefined();
    }
    expect(show.beatSha256).toBe(recordingHash);
    expect(projectWall(show)?.scenes[2].look).toBe(15);
  });

  it('detaches even a one-sample clock disagreement and still rejects truncated template audio', async () => {
    const show = production();
    recording(mp3, recordingLength - 1 / 48000);
    const audio = await soundtrack(show, true, false);
    expect(audio.at(32).bass).toBe(0);
    expect(projectWall(audio.show)).toBeUndefined();
    recording(mp3, 60);
    await expect(soundtrack(show, true, true)).rejects.toThrow('full 182.720 s recording');
  });

  it('uses the supplied spectrum for a linked custom wall, even at the Nightfall duration', async () => {
    const bytes = Uint8Array.of(1, 2, 3);
    recording(bytes);
    const show = production();
    show.beatSha256 = createHash('sha256').update(bytes).digest('hex');
    show.wallScore = bindWall(show, show.wallScore!.score);
    const audio = await soundtrack(show, true, false);
    const music = audio.at(32);
    expect(music.bass).toBe(0);
    expect(new DemoWallSource().sample(audio.show, 32, false, undefined, undefined, undefined, false, music)?.frame)
      .toMatchObject({ look: 15, stems: [0, 0, 0] });
  });
});
