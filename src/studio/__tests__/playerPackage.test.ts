import { describe, expect, it } from 'vitest';
import { createShow, fixture } from '../presets';
import { packPlayer, PLAYER_RATE, unpackPlayer, type PlayerPlan } from '../playerPackage';
import { playerSignal, previewSamples } from '../playerRenderer';
import { StudioAudio } from '../audio';
import { savedTiming } from '../songTiming';

function example(): PlayerPlan {
  const show = createShow('desk');
  show.name = 'Café · 静';
  show.fixtures = [fixture('spot', 'center', 0.5, 0.5, 0.5, { id: 'test' })];
  show.cues = show.cues.slice(0, 2);
  show.cues[1].time = 2;
  show.duration = 10;
  show.beatOffset = 0.21;
  show.bpm = 121.5;
  return { mode: 'timeline', audio: 'clock', sensitivity: 1, show };
}

describe('player interchange', () => {
  it('round trips a detached UTF-8 show even when callers overwrite the input', async () => {
    const plan = example();
    const { bytes, digest } = await packPlayer(plan);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    const result = unpackPlayer(bytes);
    bytes.fill(0);
    plan.show.name = 'Later edit';
    const loaded = await result;
    expect(loaded.digest).toBe(digest);
    expect(loaded.plan.show.name).toBe('Café · 静');
    expect(loaded.bins.length).toBe(0);
    expect((await packPlayer(loaded.plan)).digest).toBe(digest);
  });

  it('fails closed on unsupported settings, missing fixtures or a conflicting patch', async () => {
    const plan = example();
    await expect(packPlayer({ ...plan, mode: 'test' as 'stack' })).rejects.toThrow(/settings/);
    await expect(packPlayer({ ...plan, sensitivity: NaN })).rejects.toThrow(/settings/);
    await expect(packPlayer({ ...plan, bridge: 'localhost' } as PlayerPlan)).rejects.toThrow(/settings/);
    plan.show.fixtures.push({ ...plan.show.fixtures[0], id: 'other' });
    await expect(packPlayer(plan)).rejects.toThrow(/Overlap/);
    plan.show.fixtures = [];
    await expect(packPlayer(plan)).rejects.toThrow();
  });

  it('rejects damaged headers, truncated data and changed content', async () => {
    const { bytes } = await packPlayer(example());
    await expect(unpackPlayer(bytes.subarray(1, 10))).rejects.toThrow(/size/);
    await expect(unpackPlayer(bytes.subarray(0, -1))).rejects.toThrow(/intact/);
    for (const i of [0, 4, 8, 20, bytes.length - 1]) {
      const changed = bytes.slice();
      changed[i] ^= 1;
      await expect(unpackPlayer(changed)).rejects.toThrow(i < 12 ? /intact/ : /checksum/);
    }
  });

  it('checks mode, audio trigger and spectrum alignment before handoff', async () => {
    const plan = example();
    plan.mode = 'stack';
    plan.show.cues[1].trigger = { kind: 'hit', signal: 'bass', value: 60 };
    await expect(packPlayer(plan)).rejects.toThrow(/Audio triggers/);
    await expect(packPlayer(plan, new Uint8Array(256))).rejects.toThrow(/analysis/);
    plan.audio = 'recording';
    await expect(packPlayer(plan)).rejects.toThrow(/analysis/);
    await expect(packPlayer(plan, new Uint8Array(257))).rejects.toThrow(/analysis/);
    await expect(packPlayer(plan, new Uint8Array(256))).rejects.toThrow(/length/);
    await expect(packPlayer({ ...plan, audio: 'nightfall' })).resolves.toBeTruthy();
  });

  it('reopens with a silent monitor, original pickup, matching analysis and editable cues', async () => {
    const plan = example();
    plan.audio = 'recording';
    plan.mode = 'stack';
    plan.show.beatSha256 = 'a'.repeat(64);
    const bins = new Uint8Array(256 * PLAYER_RATE * plan.show.duration);
    bins.fill(210, 256 * PLAYER_RATE);
    const { bytes, digest } = await packPlayer(plan, bins);
    const loaded = await unpackPlayer(bytes);
    const audio = new StudioAudio();
    audio.usePlayerTrack(loaded.plan, loaded.bins);
    audio.setBpm(plan.show.bpm);
    expect(audio).toMatchObject({ playing: false, muted: true, gridOffset: 0.21, duration: 10, bpm: 121.5 });
    expect(audio.playerTrack?.mode).toBe('stack');
    expect(savedTiming(audio)).toMatchObject({ beatOffset: 0.21, beatSha256: plan.show.beatSha256 });
    expect(audio.tick().overall).toBe(0);
    audio.seek(1.25);
    const sample = audio.tick();
    expect(sample.overall).toBeGreaterThan(0);
    expect(sample).toEqual(playerSignal(plan, bins)(1.25));
    loaded.plan.show.cues[0].name = 'New first scene';
    const revision = await packPlayer(loaded.plan, audio.playerTrack?.bins);
    expect(revision.digest).not.toBe(digest);
    expect((await unpackPlayer(revision.bytes)).bins.every((x, i) => x === bins[i])).toBe(true);
    await audio.select('demo');
    expect(audio.playerTrack).toBeUndefined();
    audio.dispose();
  });
});

describe('desk preview', () => {
  it('preserves colors in patch order and clears the meter while blacked out', () => {
    const rgb = new Map([
      ['a', Uint8Array.of(120, 100, 50)],
      ['b', Uint8Array.of(0, 0, 255)],
    ]);
    const s = previewSamples(rgb, 2);
    expect(s.lit).toBe(2);
    expect(s.monitor).toEqual([...Array(30).fill('#786432'), ...Array(30).fill('#0000ff')]);
    expect(previewSamples(rgb, 0)).toEqual({ lit: 0, monitor: Array(60).fill('#000000') });
  });
  it('uses the brightest real pixel per group and counts each lit fixture once', () => {
    const data = new Uint8Array(120 * 3);
    data.set([10, 6, 20, 40, 23, 9]);
    data.set([255, 200, 100], data.length - 3);
    const s = previewSamples(new Map([['strip', data]]), 120);
    expect(s.lit).toBe(1);
    expect(s.monitor[0]).toBe('#281709');
    expect(s.monitor.at(-1)).toBe('#ffc864');
  });
});
